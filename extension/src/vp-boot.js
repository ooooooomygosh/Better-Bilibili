/* 通用播放器 — the only script registered on opted-in sites (every frame, document_idle).
 * It costs one querySelector and four capture listeners: nothing else runs until a video big enough to watch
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
      globalThis.__BTR_VP__.start();
    }, () => { state = 'failed'; });
  }
  const events = ['loadedmetadata', 'play', 'playing', 'resize'];
  const onMedia = e => consider(e.target);
  for (const e of events) document.addEventListener(e, onMedia, true);
  for (const v of document.querySelectorAll('video')) consider(v);

  // 多画面 page: which direct (http/https) videos this frame plays. Frames without one stay silent so another frame's
  // answer wins.
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type !== 'vp-list') return false;
    const videos = [...document.querySelectorAll('video')].map(v => ({src: v.currentSrc || v.src, title: document.title.slice(0, 120),
      poster: /^https?:/.test(v.poster) ? v.poster : '', time: Math.floor(v.currentTime || 0), duration: Number.isFinite(v.duration) ? Math.round(v.duration) : 0}))
      .filter(v => /^https?:\/\//.test(v.src));
    if (!videos.length) return false;
    reply({videos});
    return false;
  });
})();
