/* MAIN world. Render the region Bilibili includes in the comment data.
 * Runs only on pages that have a comment area (comment-core.hasComments). The page itself is watched with a
 * callback that does no per-node work, and only until a comment root is found; from then on only the comment
 * container and the comment components' own trees are observed. The shadow roots of B 站's Lit components are watched
 * for added and removed nodes only: a renderer that re-renders in place goes through its own update(), which is hooked
 * below, so text and attribute records would only repeat what that hook already reports (with comments loaded early
 * they arrive during playback). Old-style replies (.reply-item, Vue) have no such hook: Vue patches a reply in place
 * (sort, page change) and shows its own location by toggling class or style, so those are watched for text and
 * class/hidden/style changes too.
 * A badge is painted only for comments within about a screen of the viewport (IntersectionObserver); the rest wait
 * until they come near.
 */
(function () {
  'use strict';
  const core = globalThis.__BTR_COMMENT_CORE__;
  if (!core || globalThis.__BTR_COMMENT_LOCATION__) return;
  globalThis.__BTR_COMMENT_LOCATION__ = true;

  const ACTIONS = 'bili-comment-action-buttons-renderer';
  const LEGACY = '.reply-item,.sub-reply-item';
  const RENDERERS = `bili-comment-renderer,bili-comment-reply-renderer,${ACTIONS},${LEGACY}`;
  const HOSTS = `${RENDERERS},bili-comments,bili-comment-thread-renderer,bili-comment-replies-renderer`;
  const LOCATION = '#location,.reply-location,.reply-ip-location,.ip-location';
  const ATTR = 'data-btr-comment-location';
  const ROOT = 'bili-comments';
  const observers = new Map(), badges = new Map(), dirty = new Set(), pending = new Map(), containers = new Map();
  const far = new Set(); // renderers with a change to paint, waiting to come near the viewport
  let enabled = false, frame = 0, retry = 0, prune = false, scanTimer = 0, watchdog = 0, pageObserver = null;
  let attempted = new WeakSet(), scanned = new WeakSet(), near = new WeakSet(), watched = new WeakSet();
  const site = globalThis.__BTR_BILIBILI_SITE__;
  const routeHasComments = () => core.hasComments(location.hostname, site?.withoutLanguage(location.pathname) || location.pathname);

  function clearBadge(node) {
    badges.get(node)?.remove();
    badges.delete(node);
  }

  // Resolve every visible reply before inserting or removing a badge. Otherwise
  // measuring the next native location forces layout after every previous write.
  function readBadge(node) {
    const scope = node.shadowRoot || node;
    const belongsHere = el => {
      const owner = el?.closest(RENDERERS);
      return owner === node || (!owner && scope !== node);
    };
    const own = selector => Array.from(scope.querySelectorAll(selector)).find(belongsHere);
    const actions = node.localName === ACTIONS;
    // Modern pages put their dates and public data in the actions component.
    if (!actions && Array.from(scope.querySelectorAll(ACTIONS)).some(el => belongsHere(el.parentElement))) {
      return null;
    }
    const vue = node.__vue__;
    const props = vue?.vnode?.props || vue?.$props;
    const reply = (actions ? node.data : node.__data) || props?.subReply || props?.reply || vue?.reply;
    const native = own(LOCATION);
    const nativeLabel = core.locationLabel(native?.textContent);
    const label = core.locationLabel(reply?.reply_control?.location) || nativeLabel;
    const date = actions ? own('#pubdate') : null;
    // On the live site #pubdate sits directly in the action bar's shadow root, so its parent is not an element.
    const target = date?.parentNode || own('#info,.reply-info,.sub-reply-info,.info');
    if (!label || !target || (nativeLabel && native.getClientRects().length && getComputedStyle(native).visibility === 'visible')) {
      return null;
    }
    return {target, date, label};
  }

  function paint(node, plan) {
    if (!plan) { clearBadge(node); return; }
    const {target, date, label} = plan;
    let badge = badges.get(node);
    if (badge?.parentNode !== target) {
      clearBadge(node);
      badge = document.createElement('span');
      badge.className = 'btr-comment-location';
      badge.style.cssText = 'display:inline-block;margin-inline-start:8px;color:var(--text3,#9499a0);font-size:12px;font-weight:400;white-space:normal';
      badge.title = 'B 站公开的评论 IP 属地';
      if (date) date.after(badge);
      else target.append(badge);
      badges.set(node, badge);
    }
    if (badge.textContent !== label) badge.textContent = label;
  }

  // Near = intersecting the viewport grown by 800px, or without a box to measure (display: contents, not laid out
  // yet), which keeps the earlier paint-everything behaviour for those.
  const nearby = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      const node = entry.target, box = entry.boundingClientRect;
      if (entry.isIntersecting || (!box.width && !box.height)) {
        near.add(node);
        if (far.delete(node)) dirty.add(node);
      } else near.delete(node);
    }
    queuePaint();
  }, {rootMargin: '800px 0px'}) : null;
  function watchNear(node) {
    if (!nearby || watched.has(node)) return;
    watched.add(node);
    nearby.observe(node);
  }

  function queuePaint() {
    if (!enabled || frame || (!dirty.size && !prune)) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (prune) {
        prune = false;
        for (const [scope, observer] of observers) {
          if (!(scope.host || scope).isConnected) {
            observer.disconnect();
            observers.delete(scope);
          }
        }
        for (const node of badges.keys()) if (!node.isConnected) clearBadge(node);
        for (const node of far) if (!node.isConnected) { far.delete(node); nearby?.unobserve(node); }
      }
      const queue = [];
      for (const node of dirty) if (node.isConnected) {
        if (nearby && !near.has(node)) { far.add(node); continue; }
        let plan = null;
        try { plan = readBadge(node); } catch (_) {}
        queue.push({node, plan});
      }
      dirty.clear();
      for (const {node, plan} of queue) {
        try { paint(node, plan); } catch (_) { clearBadge(node); }
      }
    });
  }

  function retryShadows() {
    if (retry || !pending.size) return;
    retry = setTimeout(() => {
      retry = 0;
      const now = performance.now();
      for (const [node, until] of pending) {
        if (node.isConnected && node.shadowRoot) register(node);
        else if (!node.isConnected || now >= until) pending.delete(node);
      }
      queuePaint();
      retryShadows();
    }, 120);
  }

  function register(node) {
    if (node.matches(RENDERERS)) { dirty.add(node); watchNear(node); }
    if (node.shadowRoot) {
      pending.delete(node);
      observe(node.shadowRoot);
    } else if (node.matches(LEGACY)) {
      observe(node);
    } else if (!attempted.has(node) && pending.size < 200) {
      attempted.add(node);
      pending.set(node, performance.now() + 1200);
      retryShadows();
    }
  }

  function discover(node) {
    if (node.matches?.(HOSTS)) register(node);
    for (const el of node.querySelectorAll?.(HOSTS) || []) register(el);
  }

  function observe(scope) {
    if (observers.has(scope)) return;
    const observer = new MutationObserver(records => {
      for (const record of records) {
        const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
        if (target?.closest('.btr-comment-location')) continue;
        if (!record.removedNodes.length && record.addedNodes.length &&
            Array.from(record.addedNodes).every(node => node.matches?.('.btr-comment-location'))) continue;
        const owner = target?.closest(RENDERERS) || scope.host;
        if (owner?.matches(RENDERERS)) dirty.add(owner);
        for (const node of record.addedNodes) discover(node);
        for (const node of record.removedNodes) {
          if (node.matches?.(HOSTS) || node.querySelector?.(HOSTS)) prune = true;
        }
      }
      queuePaint();
    });
    observers.set(scope, observer);
    const legacy = scope.nodeType === Node.ELEMENT_NODE && scope.matches(LEGACY);
    observer.observe(scope, legacy
      ? {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'style']}
      : {childList: true, subtree: true});
    for (const node of scope.querySelectorAll(HOSTS)) register(node);
  }

  // ----- finding the comment area -----
  function scheduleScan(records) {
    if (!enabled || scanTimer) return;
    // Before the comment host mounts, danmaku alone can keep the document
    // scanner awake. A mixed mutation batch may still include the host.
    if (records?.length && records.every(r => r.target.closest?.('.bpx-player-container'))) return;
    scanTimer = setTimeout(scan, 150);
  }
  // Light DOM around a comment root: catches the root being replaced and old-style replies added beside it.
  function watchContainer(box) {
    if (!box || containers.has(box)) return;
    const observer = new MutationObserver(scheduleScan);
    observer.observe(box, {childList: true, subtree: box !== document.body && box !== document.documentElement});
    containers.set(box, observer);
  }
  // The whole page is watched only while no comment root is known, and only to arm the next scan.
  function watchPage(on) {
    if (on === !!pageObserver) return;
    if (on) {
      pageObserver = new MutationObserver(scheduleScan);
      pageObserver.observe(document, {childList: true, subtree: true});
    } else {
      pageObserver.disconnect();
      pageObserver = null;
    }
  }
  function scan() {
    clearTimeout(scanTimer);
    scanTimer = 0;
    if (!enabled) return;
    let rooted = false;
    for (const node of document.querySelectorAll(HOSTS)) {
      if (node.localName === ROOT) {
        rooted = true;
        watchContainer(node.parentElement);
        register(node);
      } else if (!scanned.has(node)) {
        // Renderers and old-style replies watch themselves once registered; again would only repaint them.
        scanned.add(node);
        register(node);
      }
    }
    for (const [box, observer] of containers) {
      if (!box.isConnected) { observer.disconnect(); containers.delete(box); }
    }
    for (const scope of observers.keys()) if (!(scope.host || scope).isConnected) { prune = true; break; }
    if (!prune) for (const node of badges.keys()) if (!node.isConnected) { prune = true; break; }
    watchPage(!rooted);
    queuePaint();
  }

  // Lit can update the reply data without changing the DOM (for example after sorting).
  // Watch only the known comment components and preserve their original update methods.
  for (const name of ['bili-comment-renderer', 'bili-comment-reply-renderer', ACTIONS]) {
    customElements.whenDefined(name).then(({prototype}) => {
      const update = prototype.update;
      if (typeof update !== 'function') return;
      prototype.update = function (...args) {
        const result = Reflect.apply(update, this, args);
        if (enabled && this.isConnected) {
          try { register(this); queuePaint(); } catch (_) {}
        }
        return result;
      };
    }).catch(() => {});
  }

  function sync() {
    const on = document.documentElement.getAttribute(ATTR) === 'on' && routeHasComments();
    if (on === enabled) return;
    enabled = on;
    if (enabled) {
      scan();
      // A narrowed observer cannot see its own container being thrown away; look again now and then.
      watchdog = setInterval(() => {
        if (!pageObserver && !document.hidden && !Array.from(containers.keys()).some(box => box.isConnected && box.querySelector(ROOT))) scan();
      }, 2500);
    } else {
      cancelAnimationFrame(frame);
      clearTimeout(retry);
      clearTimeout(scanTimer);
      clearInterval(watchdog);
      frame = retry = scanTimer = watchdog = 0;
      prune = false;
      watchPage(false);
      for (const observer of containers.values()) observer.disconnect();
      containers.clear();
      for (const observer of observers.values()) observer.disconnect();
      observers.clear();
      for (const node of badges.keys()) clearBadge(node);
      dirty.clear();
      pending.clear();
      far.clear();
      nearby?.disconnect();
      attempted = new WeakSet();
      scanned = new WeakSet();
      near = new WeakSet();
      watched = new WeakSet();
    }
  }
  new MutationObserver(sync).observe(document.documentElement, {attributes: true, attributeFilter: [ATTR]});
  // B 站 changes pages without reloading: a video can lead to a page without comments and back.
  const routeChanged = () => { sync(); scheduleScan(); };
  if (window.navigation) navigation.addEventListener('currententrychange', routeChanged);
  else window.addEventListener('popstate', routeChanged);
  sync();
})();
