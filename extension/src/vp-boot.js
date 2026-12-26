/* 通用播放器 on opted-in sites. Discover media without retaining the page's shadow trees.
 * Only ask for the full player when a video is large enough or playing. */
(function () {
  'use strict';
  if (globalThis.__BTR_VP_BOOT__) return;
  globalThis.__BTR_VP_BOOT__ = true;
  if (/(^|\.)bilibili\.com$/i.test(location.hostname)) return;

  const events = ['loadedmetadata', 'play', 'playing', 'pause', 'resize'];
  const resume = [];
  const seen = new WeakSet(), jobs = new Set(), life = new AbortController();
  let state = 'idle', retries = 0, idle = 0, retry = 0, soon = 0, active = null;
  let receive = null, removed = null;
  async function launch(video) {
    state = 'loading';
    try {
      const r = await chrome.runtime.sendMessage({type: 'vp-load', part: 'ui'});
      if (life.signal.aborted) return;
      if (!r?.ok || !globalThis.__BTR_VP__) throw new Error('vp-load');
      await globalThis.__BTR_VP__.start(video);
      state = 'ready';
    } catch (_) {
      if (life.signal.aborted) return;
      // A worker may have restarted between discovery and injection. Retry once, then stay quiet.
      state = 'failed';
      if (!retries++) retry = setTimeout(() => {
        state = 'idle';
        if (video.isConnected) consider(video);
        else enqueue(document);
      }, 900);
    }
  }
  function consider(v, type) {
    if (!(v instanceof HTMLVideoElement) || !v.isConnected) return;
    if (receive) return receive(v, type);
    if (state !== 'idle') return;
    if (v.paused) {
      const r = v.getBoundingClientRect();
      if (r.width < 200 || r.height < 112) return;
    }
    launch(v);
  }
  const shadowOf = el => {
    if (!(el instanceof HTMLElement) || el.tagName.startsWith('BTR-')) return null;
    try { return el.shadowRoot || chrome.dom?.openOrClosedShadowRoot?.(el); } catch (_) { return null; }
  };
  function onMedia(e) { consider(e.target, e.type); }
  function watch(root) {
    if (seen.has(root)) return;
    seen.add(root);
    for (const e of events) root.addEventListener(e, onMedia, {capture: true, signal: life.signal});
    observer.observe(root, {childList: true, subtree: true});
  }

  // The observer holds weak targets. A bounded queue only owns pending work. Slice big
  // subtrees over idle periods so the initial walk cannot block page input or a transition.
  function schedule() {
    if (!idle && !document.hidden && (active || jobs.size)) idle = requestIdleCallback(walk, {timeout: 400});
  }
  function enqueue(root) {
    if (document.hidden || life.signal.aborted || !root.isConnected || jobs.has(document)) return;
    if (root instanceof HTMLVideoElement) { consider(root); return; }
    if (root === document || jobs.size >= 64) { jobs.clear(); jobs.add(document); }
    else jobs.add(root);
    schedule();
  }
  function walk(deadline) {
    idle = 0;
    if (document.hidden) return;
    const end = performance.now() + 3;
    let n = 0;
    do {
      if (!active) {
        const root = jobs.values().next().value;
        if (!root) return;
        jobs.delete(root);
        if (!root.isConnected) continue;
        active = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      }
      const el = active.currentNode;
      if (!el.isConnected) { active = resume.pop(); continue; }
      if (el instanceof HTMLVideoElement) consider(el);
      const shadow = shadowOf(el);
      if (shadow) {
        watch(shadow);
        if (active.nextNode()) resume.push(active);
        active = document.createTreeWalker(shadow, NodeFilter.SHOW_ELEMENT);
      } else if (!active.nextNode()) active = resume.pop();
    } while (++n % 24 || (performance.now() < end && deadline.timeRemaining() > 0));
    schedule();
  }
  const observer = new MutationObserver(records => {
    let detached = false;
    for (const r of records) {
      if (r.removedNodes.length) detached = true;
      if (document.hidden || jobs.has(document)) continue;
      for (const n of r.addedNodes) {
        if (n.nodeType === 1 && !n.tagName.startsWith('BTR-')) enqueue(n);
        if (jobs.has(document)) break;
      }
    }
    if (detached) removed?.();
  });
  watch(document);
  for (const v of document.querySelectorAll('video')) consider(v);
  enqueue(document);
  // A click can attach a shadow root to an existing host without a light DOM mutation.
  document.addEventListener('pointerdown', e => {
    const path = e.composedPath().filter(x => x instanceof HTMLElement).slice(0, 8);
    clearTimeout(soon);
    soon = setTimeout(() => {
      for (const el of path) if (el.isConnected) {
        const shadow = shadowOf(el);
        if (shadow) { watch(shadow); enqueue(shadow); }
        if (el instanceof HTMLVideoElement) consider(el);
      }
    }, 450);
  }, {capture: true, passive: true, signal: life.signal});
  function clearJobs() {
    cancelIdleCallback(idle); idle = 0; active = null; resume.length = 0; jobs.clear(); clearTimeout(soon);
  }
  document.addEventListener('visibilitychange', () => {
    clearJobs();
    if (!document.hidden) enqueue(document);
  }, {signal: life.signal});
  globalThis.__BTR_VP_DISCOVERY__ = {
    listen(onVideo, onRemove) { receive = onVideo; removed = onRemove; enqueue(document); },
    stop() { life.abort(); observer.disconnect(); clearJobs(); clearTimeout(retry); receive = removed = null; }
  };
  // A complete synchronous snapshot only for the viewer's explicit multi-view request.
  function allVideos() {
    const roots = [document], videos = [];
    for (let root; (root = roots.pop());) {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      for (let el = w.nextNode(); el; el = w.nextNode()) {
        if (el instanceof HTMLVideoElement) videos.push(el);
        const shadow = shadowOf(el);
        if (shadow) roots.push(shadow);
      }
    }
    return videos;
  }
  globalThis.__BTR_VP_DEEP__ = allVideos;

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
