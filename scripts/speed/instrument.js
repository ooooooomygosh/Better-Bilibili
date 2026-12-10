/* BiliThrottle speed harness: page-side probes (read-only measurement).
 *
 * Injected two ways:
 *  - by run.py through CDP Page.addScriptToEvaluateOnNewDocument (normal runs);
 *  - in variant builds as a MAIN-world document_start content script (variant.py --flag probe). Then
 *    globalThis.__SPD_CFG__.persist is set and the milestones are also written to localStorage["BTR.speedProbe"],
 *    so a prerendered page can be measured without any DevTools session attached to it (Chrome refuses to
 *    prerender while DevTools controls the page). The stored values are timings and the page URL only.
 *
 * Everything lives on window.__spd. Nothing here changes what the page does: observers, one wrapper around
 * MediaSource.prototype.addSourceBuffer (to tell B站's player mount from our kernel's attach), and a 16 ms poll that
 * stops after 30 s or once every milestone of the page kind is seen.
 */
(() => {
  const CFG = globalThis.__SPD_CFG__ || {};
  // Both injections can meet in one page (CDP first, then the variant's content script): the second only switches
  // persistence on.
  if (window.top !== window) return;
  if (window.__spd) { if (CFG.persist && window.__spd.enablePersist) window.__spd.enablePersist(); return; }
  try { performance.setResourceTimingBufferSize(5000); } catch (e) {}
  const now = () => Math.round(performance.now());
  const S = window.__spd = {v: 2, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), marks: {}, loaf: [], lcp: [], fcp: null,
    cls: [], ev: [], ms: [], pageshow: [], pagehide: [], root: {all: {btr: 0, style: 0, vars: 0, other: 0}, pre: {btr: 0, style: 0, vars: 0, other: 0, tasks: 0}, names: {}},
    prerenderingAtStart: !!document.prerendering, url: location.href, errors: []};
  const LS_KEY = 'BTR.speedProbe';
  const PERSIST = new Set(['prerenderingchange', 'playerMount', 'btrAttach', 'rvfcFirstFrame', 'videoRS2', 'btrHydratedAttr', 'vue2Hydrated', 'vue3App', 'fcp', 'dcl']);
  let persistOn = !!CFG.persist;
  const persist = () => {
    if (!persistOn) return;
    try {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const rec = {id: S.id, url: location.href.slice(0, 200), at: Math.round(performance.timeOrigin), prerenderingAtStart: S.prerenderingAtStart,
        prerendering: !!document.prerendering, activationStart: Math.round(nav.activationStart || 0), marks: S.marks, fcp: S.fcp};
      const list = JSON.parse(localStorage.getItem(LS_KEY) || '[]').filter(r => r && r.id !== S.id).slice(-19);
      list.push(rec); localStorage.setItem(LS_KEY, JSON.stringify(list));
    } catch (e) {}
  };
  S.enablePersist = () => { persistOn = true; persist(); };
  const mark = (k, t) => {
    if (S.marks[k] != null) return;
    S.marks[k] = t == null ? now() : Math.round(t);
    if (k === 'btrHydratedAttr' || k === 'vue2Hydrated' || k === 'vue3App') S.hyd = S.hyd == null ? S.marks[k] : S.hyd;
    if (PERSIST.has(k)) persist();
  };
  S.mark = mark;
  const desc = t => {
    try {
      if (!t) return '';
      if (t.nodeType === 3) t = t.parentElement;
      if (!t || !t.tagName) return String(t);
      let s = t.tagName.toLowerCase(); if (t.id) s += '#' + t.id;
      if (t.className && typeof t.className === 'string') s += '.' + t.className.trim().split(/\s+/).slice(0, 2).join('.');
      return s.slice(0, 80);
    } catch (e) { return '?'; }
  };
  // "Ours" = a node the extension created or owns: btr ids/classes/tags, data-btr-flow-owned, or inside one of
  // our shadow hosts. Used for CLS attribution.
  const ours = n => {
    try {
      let e = n && n.nodeType === 3 ? n.parentElement : n;
      for (let i = 0; e && i < 40; i++) {
        if (e.nodeType === 1) {
          if ((e.id && /^btr/i.test(e.id)) || /^BTR-/.test(e.tagName) || e.hasAttribute('data-btr-flow-owned') ||
              (typeof e.className === 'string' && /(^|\s)btr-/.test(e.className))) return true;
        }
        e = e.parentElement || (e.getRootNode && e.getRootNode().host) || null;
      }
    } catch (e) {}
    return false;
  };
  S.ours = ours; S.desc = desc;

  const po = (type, fn, extra) => { try { new PerformanceObserver(l => { for (const e of l.getEntries()) fn(e); }).observe({type, buffered: true, ...(extra || {})}); } catch (e) { S.errors.push(type + ': ' + e); } };
  po('long-animation-frame', e => {
    if (S.loaf.length >= 800) return;
    S.loaf.push({start: Math.round(e.startTime), dur: Math.round(e.duration), block: Math.round(e.blockingDuration),
      render: Math.round(e.renderStart || 0), style: Math.round(e.styleAndLayoutStart || 0),
      scripts: e.scripts.map(s => ({src: s.sourceURL, fn: s.sourceFunctionName, inv: s.invoker, type: s.invokerType,
        dur: Math.round(s.duration), forced: Math.round(s.forcedStyleAndLayoutDuration), start: Math.round(s.startTime)}))});
  });
  po('paint', e => { if (e.name === 'first-contentful-paint') { S.fcp = Math.round(e.startTime); persist(); } });
  po('largest-contentful-paint', e => { S.lcp.push([Math.round(e.startTime), e.element ? desc(e.element) : '', e.size, e.url ? e.url.slice(0, 120) : '']); });
  /* CLS attribution. A shift lists the nodes that MOVED, not what pushed them. So besides "the moved node is ours",
     a shift counts as pushed by us when one of our elements that takes up room in the flow was inserted within 150 ms
     before it, above the moved node: in <body>, not a STYLE/LINK/SCRIPT/TEMPLATE/META, a non-empty box, not
     position fixed/absolute, and its top at or above the moved node's previous top. (A <style> in <head> precedes
     every body node in document order but pushes nothing by being inserted.) Our insertions are logged by a childList
     observer that looks only at the added nodes themselves; the box checks run only for candidates at shift time. */
  const ourIns = S.ourIns = [];
  const NO_BOX = new Set(['STYLE', 'LINK', 'SCRIPT', 'TEMPLATE', 'META', 'NOSCRIPT', 'TITLE', 'BASE']);
  const insObs = new MutationObserver(recs => {
    for (const r of recs) for (const n of r.addedNodes) {
      if (n.nodeType !== 1 || NO_BOX.has(n.tagName) || ourIns.length >= 2000) continue;
      if (document.head && document.head.contains(n)) continue;
      if (ours(n)) ourIns.push([performance.now(), n]);
    }
  });
  insObs.observe(document, {childList: true, subtree: true});
  setTimeout(() => insObs.disconnect(), 30000);
  const takesRoom = n => {
    try {
      const r = n.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0)) return null;
      const p = getComputedStyle(n).position; if (p === 'fixed' || p === 'absolute') return null;
      return r;
    } catch (e) { return null; }
  };
  const pushedByOurs = (node, t, prev) => {
    if (!node || node.nodeType !== 1) return '';
    for (let i = ourIns.length - 1; i >= 0; i--) {
      const [ti, n] = ourIns[i];
      if (ti < t - 150) break;
      if (!(ti <= t + 16 && n.isConnected && (n.compareDocumentPosition(node) & (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY)))) continue;
      const r = takesRoom(n);
      if (r && (!prev || r.top <= prev.top + 1)) return desc(n); // both in viewport coordinates
    }
    return '';
  };
  po('layout-shift', e => {
    if (S.cls.length >= 400) return;
    // pushed = the node of ours that is blamed (kept in the record so the attribution can be checked)
    const src = (e.sources || []).map(s => ({node: desc(s.node), ours: ours(s.node), pushed: pushedByOurs(s.node, e.startTime, s.previousRect)}));
    const by = src.some(s => s.ours) ? 'ours' : src.some(s => s.pushed) ? 'pushed' : 'bili';
    S.cls.push({t: Math.round(e.startTime), v: e.value, input: e.hadRecentInput, by, src: src.slice(0, 5)});
  });
  po('event', e => {
    if (S.ev.length >= 600) return;
    S.ev.push({n: e.name, t: Math.round(e.startTime), d: Math.round(e.duration), id: e.interactionId || 0,
      delay: Math.round(e.processingStart - e.startTime), proc: Math.round(e.processingEnd - e.processingStart),
      pres: Math.round(e.startTime + e.duration - e.processingEnd), target: desc(e.target)});
  }, {durationThreshold: 16});
  po('first-input', e => { S.firstInput = {n: e.name, t: Math.round(e.startTime), d: Math.round(e.duration)}; });

  if (document.prerendering) document.addEventListener('prerenderingchange', () => mark('prerenderingchange'), {once: true});
  document.addEventListener('DOMContentLoaded', () => mark('dcl'));
  addEventListener('load', () => mark('load'));
  addEventListener('pageshow', e => { S.pageshow.push({t: now(), persisted: e.persisted}); });
  addEventListener('pagehide', e => { S.pagehide.push({t: now(), persisted: e.persisted}); persist(); });
  document.addEventListener('loadeddata', e => { if (e.target && e.target.tagName === 'VIDEO') mark('videoLoadeddata'); }, true);
  document.addEventListener('playing', e => { if (e.target && e.target.tagName === 'VIDEO') mark('videoPlaying'); }, true);

  /* Root writes: every <html> attribute or inline-style (custom property) write, split before/after hydration.
     Before <html> exists the observer watches the document subtree; the first callback narrows it to <html>. */
  const vars = s => { const m = new Map(); for (const part of String(s || '').split(';')) { const i = part.indexOf(':'); const k = part.slice(0, i).trim(); if (k.startsWith('--')) m.set(k, part.slice(i + 1).trim()); } return m; };
  const onRoot = recs => {
    const html = document.documentElement; let pre = false;
    // A style record's new value is the next style record's old value (or the current attribute for the last one).
    const mine = recs.filter(r => r.type === 'attributes' && r.target === html);
    const styles = mine.filter(r => r.attributeName === 'style');
    for (const r of mine) {
      const n = r.attributeName, before = S.hyd == null; let kind;
      if (n === 'style') {
        const next = styles[styles.indexOf(r) + 1];
        const a = vars(r.oldValue), b = vars(next ? next.oldValue : html.getAttribute('style'));
        let d = 0; for (const [k, v] of b) if (a.get(k) !== v) d++; for (const k of a.keys()) if (!b.has(k)) d++;
        S.root.all.vars += d; if (before) S.root.pre.vars += d;
        kind = 'style';
      } else kind = n.startsWith('data-btr') ? 'btr' : 'other';
      S.root.all[kind]++; if (before) { S.root.pre[kind]++; pre = true; }
      S.root.names[n] = (S.root.names[n] || 0) + 1;
      if (n === 'data-btr-hydrated' && html.hasAttribute(n)) mark('btrHydratedAttr');
      if (n === 'data-btr-slate') mark('btrSlate');
      if (n === 'data-btr-home-ui') mark('btrHomeUi');
      if (n === 'data-btr-rail-tab') mark('btrRailTab');
    }
    if (pre) S.root.pre.tasks++;
  };
  let narrowed = false;
  const mo = new MutationObserver(recs => {
    onRoot(recs);
    if (!narrowed && document.documentElement) { narrowed = true; mo.disconnect(); mo.observe(document.documentElement, {attributes: true, attributeOldValue: true}); }
  });
  if (document.documentElement) { narrowed = true; mo.observe(document.documentElement, {attributes: true, attributeOldValue: true}); }
  else mo.observe(document, {attributes: true, attributeOldValue: true, subtree: true, childList: true});

  /* Player mount vs our attach. B站's core creates a MediaSource with two SourceBuffers once its player mounts;
     the kernel (native-mse-player.js) creates its own afterwards. The caller's script URL tells them apart. */
  const fromExt = () => {
    // Variant shims (src/speed-*.js) may wrap addSourceBuffer around this wrapper: they are not the kernel.
    const st = (new Error().stack || '').split('\n').slice(2, 12);
    return st.some(l => l.includes('chrome-extension://') && !/\/speed-[\w-]+\.js/.test(l));
  };
  const player = () => document.querySelector('.bpx-player-container video, #bilibili-player video, .bpx-player-video-wrap video');
  // playerVideo: B站's <video> is in its player container (what the kernel waits for); playerMount additionally needs
  // B站's MediaSource with both SourceBuffers. When the kernel attaches first, B站 never creates one: then only
  // playerVideo exists and metrics.py falls back to it.
  const checkMount = () => {
    const v = player();
    if (v && v.isConnected) { mark('playerVideo'); if (S.bMs2 != null) mark('playerMount'); }
  };
  try {
    const MS = window.MediaSource, orig = MS && MS.prototype.addSourceBuffer;
    if (orig) {
      MS.prototype.addSourceBuffer = {addSourceBuffer(type) {
        const sb = orig.apply(this, arguments);
        try {
          const n = this.__spdN = (this.__spdN || 0) + 1, ext = fromExt();
          if (S.ms.length < 40) S.ms.push({t: now(), n, ext, type: String(type).slice(0, 60)});
          if (n === 2) { if (ext) mark('btrAttach'); else { if (S.bMs2 == null) S.bMs2 = now(); checkMount(); } }
        } catch (e) {}
        return sb;
      }}.addSourceBuffer;
    }
  } catch (e) { S.errors.push('ms: ' + e); }

  const hooked = new WeakSet();
  const hookVideo = v => {
    if (hooked.has(v) || !v.requestVideoFrameCallback) return; hooked.add(v);
    v.requestVideoFrameCallback((t, meta) => mark('rvfcFirstFrame', (meta && meta.presentationTime) || t));
  };
  S.videoState = () => {
    const v = player() || document.querySelector('video'); if (!v) return null;
    const b = []; for (let i = 0; i < v.buffered.length; i++) b.push([+v.buffered.start(i).toFixed(2), +v.buffered.end(i).toFixed(2)]);
    const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
    return {t: +v.currentTime.toFixed(2), dur: isFinite(v.duration) ? +v.duration.toFixed(1) : null, paused: v.paused, rs: v.readyState, rate: v.playbackRate, buffered: b,
      w: v.videoWidth, h: v.videoHeight, q: q ? {dropped: q.droppedVideoFrames, total: q.totalVideoFrames} : null};
  };
  // rAF interval sampler for interaction windows (scroll, playback): started and stopped by the harness only.
  S.frames = {on: false, list: [], start() { this.on = true; this.list = []; let last = performance.now();
    const tick = t => { if (!this.on) return; this.list.push(Math.round((t - last) * 10) / 10); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick); },
    stop() { this.on = false; return this.list; }};

  const t0 = performance.now();
  const poll = () => {
    try {
      const app = document.getElementById('app');
      if (app && app.__vue__ && !app.hasAttribute('data-server-rendered')) mark('vue2Hydrated');
      if (app && app.__vue_app__) mark('vue3App');
      if (document.getElementById('btr-sl-tabs')) mark('btrTabs');
      if (document.querySelector('.center-search-container input')) mark('searchInput');
      const html = document.documentElement; // attributes written before the observer existed
      if (html) { if (html.hasAttribute('data-btr-hydrated')) mark('btrHydratedAttr'); if (html.hasAttribute('data-btr-slate')) mark('btrSlate');
        if (html.hasAttribute('data-btr-home-ui')) mark('btrHomeUi'); if (html.hasAttribute('data-btr-rail-tab')) mark('btrRailTab'); }
      for (const v of document.querySelectorAll('video')) { mark('videoEl'); hookVideo(v); if (v.readyState >= 2) mark('videoRS2'); }
      checkMount();
      if (document.querySelector('#commentapp')) mark('commentapp');
      const bc = document.querySelector('bili-comments');
      if (bc) { mark('biliComments'); if (bc.shadowRoot && bc.shadowRoot.querySelector('bili-comment-thread-renderer')) mark('commentThread'); }
      if (S.marks.firstCardVisible == null) {
        for (const im of document.querySelectorAll('.bili-video-card img, .feed-card img')) {
          if (im.complete && im.naturalWidth > 0) { const r = im.getBoundingClientRect();
            if (r.width > 50 && r.bottom > 0 && r.top < innerHeight) { mark('firstCardVisible'); break; } }
        }
      }
      const M = S.marks;
      if (M.vue2Hydrated != null && M.btrTabs != null && M.commentThread != null && M.rvfcFirstFrame != null && M.searchInput != null && M.playerMount != null) return;
      if (M.vue3App != null && M.firstCardVisible != null && M.searchInput != null && performance.now() - t0 > 12000) return;
    } catch (e) {}
    if (performance.now() - t0 < 30000) setTimeout(poll, 16);
  };
  poll();
})();
