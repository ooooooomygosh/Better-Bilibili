/* Speed variant `hold-telemetry[=MS]` (causal check 3: does B站's telemetry contend with its API calls?).
 * MAIN world, document_start, first content script on www.bilibili.com. Sends to data.bilibili.com (log/web,
 * v2/log/web) made through sendBeacon, fetch, XHR or an Image pixel are queued until B站 has hydrated
 * (<html data-btr-hydrated>) or MS ms (default 4000) have passed, whichever comes first, then replayed in order in
 * idle slices of at most 6. Payloads are untouched; nothing is dropped; on pagehide the queue is flushed with
 * sendBeacon. sendBeacon returns true while queued. This is WP-2 step 3 as a build flag, for measurement only. */
(() => {
  const CAP = Number(globalThis.__SPD_HOLD_TELEMETRY_MS__) || 4000;
  const HOLD = /^https?:\/\/data\.bilibili\.com\/(v2\/)?log\/web/;
  const q = [];
  let open = false;
  const stats = globalThis.__spdHoldTelemetry = {held: 0, released: null};
  const abs = u => { try { return new URL(String(u && u.url || u), location.href).href; } catch (e) { return ''; } };
  const flush = (urgent) => {
    if (open && !q.length) return;
    open = true; if (stats.released == null) stats.released = Math.round(performance.now());
    const step = () => {
      for (let i = 0; i < 6 && q.length; i++) { const job = q.shift(); try { urgent ? job.beacon() : job.run(); } catch (e) {} }
      if (q.length) (urgent ? step() : (window.requestIdleCallback || setTimeout)(step, {timeout: 200}));
    };
    step();
  };
  const holding = () => !open;
  setTimeout(() => flush(false), CAP);
  const watch = new MutationObserver(() => { if (document.documentElement && document.documentElement.hasAttribute('data-btr-hydrated')) { watch.disconnect(); flush(false); } });
  watch.observe(document, {attributes: true, subtree: true, attributeFilter: ['data-btr-hydrated']});
  addEventListener('pagehide', () => flush(true));

  const beacon = navigator.sendBeacon && navigator.sendBeacon.bind(navigator);
  if (beacon) navigator.sendBeacon = {sendBeacon(url, data) {
    if (holding() && HOLD.test(abs(url))) { stats.held++; q.push({run: () => beacon(url, data), beacon: () => beacon(url, data)}); return true; }
    return beacon(url, data);
  }}.sendBeacon;
  const f0 = window.fetch;
  if (f0) window.fetch = {fetch(input, init) {
    if (holding() && HOLD.test(abs(input))) {
      stats.held++;
      return new Promise((res, rej) => q.push({run: () => f0.call(window, input, init).then(res, rej),
        beacon: () => { const ok = beacon && beacon(abs(input), init && init.body); res(new Response(null, {status: ok ? 204 : 599})); }}));
    }
    return f0.apply(this, arguments);
  }}.fetch;
  const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = {open(m, u) { this.__spdUrl = abs(u); return XO.apply(this, arguments); }}.open;
  XMLHttpRequest.prototype.send = {send(body) {
    if (holding() && HOLD.test(this.__spdUrl || '')) { stats.held++; const x = this; q.push({run: () => XS.call(x, body), beacon: () => beacon && beacon(x.__spdUrl, body)}); return; }
    return XS.apply(this, arguments);
  }}.send;
  const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  if (d && d.set) {
    const set = Object.getOwnPropertyDescriptor({set src(v) {
      if (holding() && HOLD.test(abs(v))) { stats.held++; const img = this; q.push({run: () => d.set.call(img, v), beacon: () => beacon && beacon(abs(v))}); return; }
      d.set.call(this, v);
    }}, 'src').set;
    Object.defineProperty(HTMLImageElement.prototype, 'src', {configurable: true, enumerable: d.enumerable, get: d.get, set});
  }
})();
