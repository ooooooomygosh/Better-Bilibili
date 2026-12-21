/* 通用播放器 — the only script registered on opted-in sites (every frame, document_idle).
 * It costs one querySelector, four capture listeners and a few walks for players inside shadow roots (archive.org's
 * player, other web components), whose media events never reach the document: nothing else runs until a video big enough to watch
 * shows up (or starts playing), and then the service worker injects the player (vp-load → vp-ui.js and friends).
 * Never on Bilibili, which has its own player stack. Also answers the multi-view page's 「从标签页添加」. */
(function () {
  'use strict';
  if (globalThis.__BTR_VP_BOOT__) return;
  globalThis.__BTR_VP_BOOT__ = true;
  if (/(^|\.)bilibili\.com$/i.test(location.hostname)) return;

  let state = 'idle'; // idle → loading → ready | failed
  const big = v => { const r = v.getBoundingClientRect(); return r.width >= 200 && r.height >= 112; };
  function consider(v) {
    if (state !== 'idle' || !(v instanceof HTMLVideoElement) || !v.isConnected) return;
    if (!big(v) && v.paused) return;
    state = 'loading';
    chrome.runtime.sendMessage({type: 'vp-load', part: 'ui'}).then(r => {
      if (!r?.ok || !globalThis.__BTR_VP__) { state = 'failed'; return; }
      state = 'ready';
      for (const e of events) document.removeEventListener(e, onMedia, true);
      for (const r of roots) for (const e of events) r.removeEventListener(e, onMedia, true);
      for (const t of walks) clearTimeout(t);
      document.removeEventListener('pointerdown', soon, true);
      globalThis.__BTR_VP__.start();
    }, () => { state = 'failed'; });
  }
  const events = ['loadedmetadata', 'play', 'playing', 'resize'];
  const onMedia = e => consider(e.target);
  for (const e of events) document.addEventListener(e, onMedia, true);
  for (const v of document.querySelectorAll('video')) consider(v);

  // Shadow roots: find the ones holding a video, listen there too. A page walk is a few ms, so it runs at load, twice
  // more while the page settles, and once after a click (players built on first play).
  const roots = new Set();
  const shadowOf = el => {
    if (!(el instanceof HTMLElement) || el.tagName.startsWith('BTR-')) return null;
    try { return chrome.dom?.openOrClosedShadowRoot?.(el) || el.shadowRoot; } catch (_) { return el.shadowRoot; }
  };
  function deep(r = document, out = []) {
    const tw = document.createTreeWalker(r, NodeFilter.SHOW_ELEMENT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const sr = shadowOf(n);
      if (!sr) continue;
      const vs = sr.querySelectorAll('video');
      if (vs.length && !roots.has(sr)) { roots.add(sr); if (state === 'idle') for (const e of events) sr.addEventListener(e, onMedia, true); }
      out.push(...vs);
      deep(sr, out);
    }
    return out;
  }
  globalThis.__BTR_VP_DEEP__ = () => [...document.querySelectorAll('video'), ...deep()];
  const scan = () => { if (state === 'idle') for (const v of deep()) consider(v); };
  const walks = [setTimeout(scan, 0), setTimeout(scan, 2500), setTimeout(scan, 8000)];
  let soonT = 0;
  const soon = () => { clearTimeout(soonT); soonT = setTimeout(scan, 1200); };
  document.addEventListener('pointerdown', soon, true);

  // 多画面 page: which direct (http/https) videos this frame plays. Frames without one stay silent so another frame's
  // answer wins.
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type !== 'vp-list') return false;
    const videos = globalThis.__BTR_VP_DEEP__().map(v => ({src: v.currentSrc || v.src, title: document.title.slice(0, 120),
      poster: /^https?:/.test(v.poster) ? v.poster : '', time: Math.floor(v.currentTime || 0), duration: Number.isFinite(v.duration) ? Math.round(v.duration) : 0}))
      .filter(v => /^https?:\/\//.test(v.src));
    if (!videos.length) return false;
    reply({videos});
    return false;
  });
})();
