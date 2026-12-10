/* BiliThrottle nav-gate — MAIN world, document_start, every www.bilibili.com page. Listed before every other
 * BiliThrottle MAIN script, so it sees the page's own fetch, XMLHttpRequest and sendBeacon first.
 *
 * 1. window.__BTR_NET__ (contract C9, plan/contracts/C9.md): the one wrapper around fetch, XMLHttpRequest open/send
 *    (and abort, which only forgets a held send) and navigator.sendBeacon. Scripts that need to see B 站's requests (page-hook.js) register a hook with
 *    __BTR_NET__.use({name, match, before, after}) instead of wrapping the globals again. The wrappers go in only when
 *    something needs them (the first use(), or a prerendered document), so a page nobody hooks keeps the browser's own
 *    functions. A request no hook matches goes straight to the function underneath, in the same call.
 * 2. window.__BTR_ACTIVE__ (contract C3, MAIN): {prerendering, whenActive(fn)}. whenActive runs fn at once in a
 *    normal page, and on activation in a prerendered one.
 * 3. The activation gate. A page Chrome prerenders on a hovered card may never be shown. In a prerendered document
 *    the requests that count a view or write history (click/web/h5, heartbeat, history/report, click/now), the ad
 *    request that bills an ad shown (cm.bilibili.com/cm/api/fees/pc) and B 站's telemetry (data.bilibili.com/log/web,
 *    /v2/log/web) are held in the order they were made, fetch, XMLHttpRequest,
 *    sendBeacon (which answers true while held) and <img> pixels alike, and sent on prerenderingchange. A prerender
 *    that is thrown away sends none of them. A long-lived prerender cannot pile up a burst: on activation B 站's log
 *    sends older than 60 s, and all but the newest 64, are dropped (a held fetch of those fails as a network error
 *    would); view, history and heartbeat always go. A held XMLHttpRequest the page aborts or opens again is not sent.
 *    Nothing is changed or dropped on a page that is shown.
 * 4. Comments early lives in comments-early.js (video and playlist pages only), which reads __BTR_ACTIVE__.
 */
(function (root) {
  'use strict';

  if (root.__BTR_NET__ || root.top !== root) return;
  const doc = root.document;

  /* ---------------- what is held ---------------- */
  // View, history and heartbeat reports, the ad billing request, and B 站's log endpoints. Exact paths from the
  // network logs of real video loads and of real prerendered ones (2026-12-10); the older /x/report/ names are kept
  // since parts of the site still use them.
  const HELD = [
    /^https?:\/\/api\.bilibili\.com\/x\/click-interface\/(?:click\/(?:web\/h5|now)|web\/heartbeat)(?:[/?#]|$)/,
    /^https?:\/\/api\.bilibili\.com\/x\/report\/(?:web\/heartbeat|click\/(?:h5|now|web\/h5))(?:[/?#]|$)/,
    /^https?:\/\/api\.bilibili\.com\/x\/v2\/history\/report(?:[/?#]|$)/,
    /^https?:\/\/cm\.bilibili\.com\/cm\/api\/fees\/pc(?:[/?#]|$)/,
    /^https?:\/\/data\.bilibili\.com\/(?:v2\/)?log\/web(?:[/?#]|$)/
  ];
  const LOGS = /^https?:\/\/data\.bilibili\.com\/(?:v2\/)?log\/web(?:[/?#]|$)/;
  const STALE_LOG_MS = 60000, MAX_HELD_LOGS = 64;
  const isHeld = url => HELD.some(re => re.test(url));

  function absolute(value) {
    try { return new URL(String(value), root.location?.href).href; } catch (_) { return ''; }
  }

  /* ---------------- toString / name / length of the wrappers ---------------- */
  // Some page scripts check that fetch still prints as native code. Each wrapper reports the function it replaced;
  // Function.prototype.toString itself is replaced once, and reports itself as native too.
  const disguised = new WeakMap();
  let toStringPatched = false;
  function disguise(wrapper, original) {
    try {
      Object.defineProperty(wrapper, 'name', {value: original.name, configurable: true});
      Object.defineProperty(wrapper, 'length', {value: original.length, configurable: true});
    } catch (_) {}
    disguised.set(wrapper, original);
    if (toStringPatched) return wrapper;
    toStringPatched = true;
    const proto = root.Function.prototype;
    const nativeToString = proto.toString;
    const toString = {toString() { return nativeToString.call(disguised.get(this) || this); }}.toString;
    disguise(toString, nativeToString);
    const d = Object.getOwnPropertyDescriptor(proto, 'toString');
    Object.defineProperty(proto, 'toString', {...d, value: toString});
    return wrapper;
  }

  /* ---------------- C9: the hook chain ---------------- */
  let hooks = [];                // registration order
  let installed = false;
  let nativeFetch = typeof root.fetch === 'function' ? root.fetch.bind(root) : null;
  const xhrInfo = new WeakMap(); // XMLHttpRequest -> {method, url} from open()
  const xhrHeld = new WeakMap(); // XMLHttpRequest -> its held send; open() or abort() by the page cancels it

  function matching(list, req) {
    let found = null;
    for (const h of list) {
      let m = false;
      try { m = h.match(req) === true; } catch (_) {}
      if (m) (found || (found = [])).push(h);
    }
    return found;
  }
  function runBefore(list, req) {
    let holds = null;
    for (const h of list) {
      if (typeof h.before !== 'function') continue;
      try {
        const r = h.before(req);
        if (r && typeof r.then === 'function') (holds || (holds = [])).push(r);
      } catch (_) {}
    }
    return holds;
  }
  function runAfter(list, req, result) {
    for (const h of list) {
      if (typeof h.after !== 'function') continue;
      try { h.after(req, result); } catch (_) {}
    }
  }
  // One held thenable is followed directly, so held requests of every kind leave in the order they were held.
  function whenSettled(holds, go) {
    const wait = holds.length === 1 ? holds[0] : Promise.all(holds.map(h => Promise.resolve(h).catch(() => {})));
    wait.then(go, go);
  }

  function install() {
    if (installed) return;
    installed = true;

    const prevFetch = root.fetch;
    if (typeof prevFetch === 'function') {
      const fetch = function (input, init) {
        const list = hooks;
        if (!list.length) return prevFetch.apply(this, arguments);
        let req = null;
        try {
          const request = typeof Request === 'function' && input instanceof Request ? input : null;
          req = {
            kind: 'fetch',
            url: absolute(request ? request.url : input),
            method: String(init?.method || request?.method || 'GET').toUpperCase(),
            body: init?.body, init, state: {}
          };
        } catch (_) { return prevFetch.apply(this, arguments); }
        const found = matching(list, req);
        if (!found) return prevFetch.apply(this, arguments);
        const self = this, args = arguments, after = found.some(h => typeof h.after === 'function');
        const holds = runBefore(found, req);
        if (!holds) {
          const pending = prevFetch.apply(self, args);
          if (after) pending.then(r => runAfter(found, req, r), () => {});
          return pending;
        }
        return new Promise((resolve, reject) => whenSettled(holds, () => {
          if (req.state.dropped) return reject(new TypeError('Failed to fetch'));
          // Telemetry pacing's pagehide flush: keepalive, so the send outlives the page (within the quota).
          const a = req.state.pace?.keepalive ? [args[0], {...(args[1] || {}), keepalive: true}] : args;
          try {
            const pending = prevFetch.apply(self, a);
            if (after) pending.then(r => runAfter(found, req, r), () => {});
            pending.then(resolve, reject);
          } catch (e) { reject(e); }
        }));
      };
      root.fetch = disguise(fetch, prevFetch);
    }

    const xhrProto = root.XMLHttpRequest?.prototype;
    if (xhrProto && typeof xhrProto.open === 'function' && typeof xhrProto.send === 'function') {
      const prevOpen = xhrProto.open, prevSend = xhrProto.send, prevAbort = xhrProto.abort;
      const open = function (method, url) {
        try { xhrInfo.set(this, {method, url}); xhrHeld.delete(this); } catch (_) {}
        return prevOpen.apply(this, arguments);
      };
      const send = function (body) {
        const list = hooks;
        if (!list.length) return prevSend.apply(this, arguments);
        const info = xhrInfo.get(this);
        const req = {kind: 'xhr', url: absolute(info?.url ?? ''), method: String(info?.method || 'GET').toUpperCase(), body, xhr: this, state: {}};
        const found = matching(list, req);
        if (!found) return prevSend.apply(this, arguments);
        const xhr = this, args = arguments;
        if (found.some(h => typeof h.after === 'function')) {
          xhr.addEventListener('load', () => runAfter(found, req, xhr), {once: true});
        }
        const holds = runBefore(found, req);
        if (!holds) return prevSend.apply(xhr, args);
        // The page already returned from send(); it sees the request start when the hold ends, unless it aborted or
        // reopened the request meanwhile (the native object was never sent, so abort() alone would not stop it).
        const token = {};
        xhrHeld.set(xhr, token);
        whenSettled(holds, () => {
          if (xhrHeld.get(xhr) !== token) return;
          xhrHeld.delete(xhr);
          if (!req.state.dropped) try { prevSend.apply(xhr, args); } catch (_) {}
        });
      };
      xhrProto.open = disguise(open, prevOpen);
      xhrProto.send = disguise(send, prevSend);
      if (typeof prevAbort === 'function') {
        const abort = function () {
          xhrHeld.delete(this);
          return prevAbort.apply(this, arguments);
        };
        xhrProto.abort = disguise(abort, prevAbort);
      }
    }

    const navProto = root.Navigator?.prototype;
    const prevBeacon = navProto?.sendBeacon;
    if (typeof prevBeacon === 'function') {
      const sendBeacon = function (url, data) {
        const list = hooks;
        if (!list.length) return prevBeacon.apply(this, arguments);
        const req = {kind: 'beacon', url: absolute(url), method: 'POST', body: data, state: {}};
        const found = matching(list, req);
        if (!found) return prevBeacon.apply(this, arguments);
        const nav = this, args = arguments;
        const holds = runBefore(found, req);
        if (!holds) return prevBeacon.apply(nav, args);
        whenSettled(holds, () => { if (!req.state.dropped) try { prevBeacon.apply(nav, args); } catch (_) {} });
        return true; // queued, as the browser answers for a beacon it accepted
      };
      const d = Object.getOwnPropertyDescriptor(navProto, 'sendBeacon');
      Object.defineProperty(navProto, 'sendBeacon', {...d, value: disguise(sendBeacon, prevBeacon)});
    }
  }

  function use(hook) {
    if (!hook || typeof hook.name !== 'string' || !hook.name || typeof hook.match !== 'function') {
      throw new TypeError('__BTR_NET__.use: {name, match} required');
    }
    install();
    // The same name registered again (a script injected twice) replaces the first: one hook per name.
    hooks = hooks.filter(h => h.name !== hook.name).concat(hook);
    return () => { hooks = hooks.filter(h => h !== hook); };
  }

  const net = Object.freeze({
    version: 1,
    get nativeFetch() { return nativeFetch; },
    use
  });
  Object.defineProperty(root, '__BTR_NET__', {value: net, configurable: false, writable: false, enumerable: false});

  /* ---------------- C3 + the activation gate ---------------- */
  let prerendering = doc?.prerendering === true;
  const queue = [];        // held sends, in order: {go, req, at, log}
  const waiting = [];      // whenActive callbacks
  // A bare thenable, not a Promise: on activation every held send leaves synchronously, in the order it was made,
  // before B 站's own prerenderingchange listeners (registered after this one) send anything new.
  const held = req => ({then(go) { queue.push({go, req, at: performance.now(), log: LOGS.test(req.url)}); }});
  // On activation: everything in order, except B 站 log sends that are stale or beyond the newest MAX_HELD_LOGS.
  function flush() {
    const now = performance.now();
    let extra = queue.filter(q => q.log).length - MAX_HELD_LOGS;
    for (const q of queue.splice(0)) {
      const drop = q.log && (extra-- > 0 || now - q.at > STALE_LOG_MS);
      if (drop && !q.req) continue; // a pixel: nothing waits for it
      if (drop) q.req.state.dropped = true;
      try { q.go(); } catch (_) {}
    }
  }

  const active = Object.freeze({
    get prerendering() { return prerendering; },
    whenActive(fn) {
      if (typeof fn !== 'function') return;
      if (!prerendering) fn();
      else waiting.push(fn);
    }
  });
  Object.defineProperty(root, '__BTR_ACTIVE__', {value: active, configurable: false, writable: false, enumerable: false});

  if (prerendering) {
    use({name: 'gate', match: req => prerendering && isHeld(req.url), before: held});
    // <img> pixels: the src setter, only while prerendering; the browser's own one is put back on activation.
    const imgProto = root.HTMLImageElement?.prototype;
    const srcDesc = imgProto && Object.getOwnPropertyDescriptor(imgProto, 'src');
    let srcSetter = null;
    if (srcDesc?.set) {
      srcSetter = function (value) {
        const img = this;
        const url = absolute(value);
        if (prerendering && isHeld(url)) { queue.push({go: () => srcDesc.set.call(img, value), req: null, at: performance.now(), log: LOGS.test(url)}); return; }
        srcDesc.set.call(img, value);
      };
      Object.defineProperty(imgProto, 'src', {...srcDesc, set: disguise(srcSetter, srcDesc.set)});
    }
    doc.addEventListener('prerenderingchange', () => {
      prerendering = false;
      if (srcSetter && Object.getOwnPropertyDescriptor(imgProto, 'src')?.set === srcSetter) Object.defineProperty(imgProto, 'src', srcDesc);
      // Held sends first, in order, then the scripts that waited.
      flush();
      for (const fn of waiting.splice(0)) { try { fn(); } catch (e) { setTimeout(() => { throw e; }); } }
    }, {once: true});
  }

  if (typeof module === 'object' && module) module.exports = Object.assign(module.exports || {}, {isHeld, LOGS, absolute});
})(globalThis);
