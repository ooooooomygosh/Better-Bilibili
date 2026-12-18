/* 真·动态流光背光 (Live Ambilight) + 番剧影院模式 (Bangumi Cinema Mode)
 * Low-frequency (~6 fps, 16x9) 4-corner video color sampler driving --bb-ambi-{tl,tr,bl,br}
 * on a dedicated backdrop layer (never on <html>). Graceful static-cover fallback when paused,
 * cross-origin/DRM tainted, reduced-motion, or disabled. Zero leaks across SPA navigation. */
(function (root) {
  'use strict';

  const SAMPLE_W = 16;
  const SAMPLE_H = 9;
  const SAMPLE_INTERVAL_MS = 165; // ~6 fps
  const SMOOTH_FACTOR = 0.2;
  const STORAGE_KEY = 'btr_ambilight_enabled';
  const DEFAULT_ACCENT_A = {r: 255, g: 102, b: 153, a: 0.55};
  const DEFAULT_ACCENT_B = {r: 123, g: 110, b: 246, a: 0.50};

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  /** Detect symmetric black letterbox/pillarbox bars in a small RGBA buffer. */
  function detectLetterbox(pixels, w, h) {
    const isDarkLine = (start, step, count) => {
      let lit = 0;
      for (let i = 0; i < count; i++) {
        const idx = (start + i * step) * 4;
        if (pixels[idx] + pixels[idx + 1] + pixels[idx + 2] > 42) lit++;
      }
      return lit <= count * 0.1;
    };
    let padX = 0;
    let padY = 0;
    const maxX = Math.min(3, Math.floor(w / 4));
    const maxY = Math.min(2, Math.floor(h / 4));
    while (padX < maxX && isDarkLine(padX, w, h) && isDarkLine(w - 1 - padX, w, h)) padX++;
    while (padY < maxY && isDarkLine(padY * w, 1, w) && isDarkLine((h - 1 - padY) * w, 1, w)) padY++;
    return {padX, padY};
  }

  /** Sample 4 quadrants (tl, tr, bl, br) from an RGBA pixel buffer with gentle saturation boost. */
  function sampleCorners(pixels, w, h) {
    const {padX, padY} = detectLetterbox(pixels, w, h);
    const x0 = padX;
    const x1 = Math.max(x0 + 1, w - padX);
    const y0 = padY;
    const y1 = Math.max(y0 + 1, h - padY);
    const midX = x0 + ((x1 - x0) >> 1);
    const midY = y0 + ((y1 - y0) >> 1);

    const avgRegion = (rx0, rx1, ry0, ry1) => {
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = ry0; y < ry1; y++) {
        for (let x = rx0; x < rx1; x++) {
          const p = (y * w + x) * 4;
          r += pixels[p];
          g += pixels[p + 1];
          b += pixels[p + 2];
          n++;
        }
      }
      if (!n) return {r: 0, g: 0, b: 0, a: 0};
      r /= n;
      g /= n;
      b /= n;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      // Gentle saturation lift around Rec.709 luminance for lush visionOS ambient light.
      const boost = 1.42;
      const sr = clamp(luma + (r - luma) * boost, 0, 255);
      const sg = clamp(luma + (g - luma) * boost, 0, 255);
      const sb = clamp(luma + (b - luma) * boost, 0, 255);
      // Fade to transparent on pure black scenes instead of emitting a muddy grey halo.
      const alpha = clamp((luma - 8) / 115, 0, 0.92);
      return {r: sr, g: sg, b: sb, a: alpha};
    };

    return {
      tl: avgRegion(x0, Math.max(x0 + 1, midX), y0, Math.max(y0 + 1, midY)),
      tr: avgRegion(Math.min(x1 - 1, midX), x1, y0, Math.max(y0 + 1, midY)),
      bl: avgRegion(x0, Math.max(x0 + 1, midX), Math.min(y1 - 1, midY), y1),
      br: avgRegion(Math.min(x1 - 1, midX), x1, Math.min(y1 - 1, midY), y1)
    };
  }

  function lerpColor(a, b, t) {
    const k = clamp(t, 0, 1);
    return {
      r: a.r + (b.r - a.r) * k,
      g: a.g + (b.g - a.g) * k,
      b: a.b + (b.b - a.b) * k,
      a: a.a + (b.a - a.a) * k
    };
  }

  function smoothCorners(prev, next, factor) {
    if (!prev) return {
      tl: {...next.tl},
      tr: {...next.tr},
      bl: {...next.bl},
      br: {...next.br}
    };
    return {
      tl: lerpColor(prev.tl, next.tl, factor),
      tr: lerpColor(prev.tr, next.tr, factor),
      bl: lerpColor(prev.bl, next.bl, factor),
      br: lerpColor(prev.br, next.br, factor)
    };
  }

  function rgbToCss(c, alphaScale) {
    const scale = alphaScale == null ? 1 : alphaScale;
    const r = Math.round(clamp(c.r, 0, 255));
    const g = Math.round(clamp(c.g, 0, 255));
    const b = Math.round(clamp(c.b, 0, 255));
    const a = clamp(c.a * scale, 0, 1);
    return `rgb(${r} ${g} ${b} / ${a.toFixed(3)})`;
  }

  function parseCoverColor(raw, fallback) {
    const fb = fallback || DEFAULT_ACCENT_A;
    if (!raw || typeof raw !== 'string') return {...fb};
    const s = raw.trim();
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: fb.a
      };
    }
    const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)/i.exec(s);
    if (rgb) {
      return {
        r: clamp(Number(rgb[1]), 0, 255),
        g: clamp(Number(rgb[2]), 0, 255),
        b: clamp(Number(rgb[3]), 0, 255),
        a: fb.a
      };
    }
    return {...fb};
  }

  function isSampleable(video) {
    return !!(video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 &&
      !video.paused && !video.ended);
  }

  function buildStaticFallback(c1Raw, c2Raw) {
    const c1 = parseCoverColor(c1Raw, DEFAULT_ACCENT_A);
    const c2 = parseCoverColor(c2Raw, DEFAULT_ACCENT_B);
    const mix = lerpColor(c1, c2, 0.5);
    return {
      tl: {...c1, a: 0.42},
      tr: {...mix, a: 0.36},
      bl: {...mix, a: 0.36},
      br: {...c2, a: 0.42}
    };
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {
      SAMPLE_W,
      SAMPLE_H,
      SAMPLE_INTERVAL_MS,
      SMOOTH_FACTOR,
      clamp,
      detectLetterbox,
      sampleCorners,
      lerpColor,
      smoothCorners,
      rgbToCss,
      parseCoverColor,
      isSampleable,
      buildStaticFallback
    };
    return;
  }

  if (root.top !== root || root.__BTR_AMBILIGHT__) return;

  const html = document.documentElement;
  const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : {matches: false};
  const VIDEO_SEL = '#bilibili-player video, .bpx-player-video-wrap video, .plp-player video';
  const HOST_SEL = '#playerWrap, .plp-player, #bilibili-player';

  const isBangumiPage = () => /^\/(?:[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?\/)?(?:bangumi|cheese)\/play\//i.test(location.pathname);
  const isWatchOrBangumi = () => /^\/(?:[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?\/)?(?:video|bangumi\/play|cheese\/play|list|medialist)\//i.test(location.pathname);

  let enabled = true;
  let glowEl = null;
  let hostEl = null;
  let videoEl = null;
  let canvas = null;
  let ctx = null;
  let smoothed = null;
  let lastSampleAt = 0;
  let rvfcId = 0;
  let timerId = 0;
  let taintedSrc = '';
  let inViewport = true;
  let lastHref = location.href;
  let io = null;
  let domWatch = null;
  const listeners = new Set();

  function emitState() {
    const state = {enabled, live: isLiveActive(), tainted: !!taintedSrc && taintedSrc === currentSrc()};
    for (const fn of listeners) {
      try { fn(state); } catch { /* ignore */ }
    }
  }

  function currentSrc() {
    return videoEl ? (videoEl.currentSrc || videoEl.src || 'media') : '';
  }

  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function isLiveActive() {
    return enabled && !reducedMotion.matches && !document.hidden && inViewport &&
      !isFullscreen() && isSampleable(videoEl) && (!taintedSrc || taintedSrc !== currentSrc());
  }

  function readCoverFallback() {
    const cs = getComputedStyle(html);
    const c1 = cs.getPropertyValue('--sl-amb-c1') || cs.getPropertyValue('--sl-amb-accent') || cs.getPropertyValue('--btr-page-tint');
    const c2 = cs.getPropertyValue('--sl-amb-c2') || cs.getPropertyValue('--sl-amb-accent') || cs.getPropertyValue('--btr-page-tint');
    return buildStaticFallback(c1, c2);
  }

  function applyCorners(corners, mode) {
    if (!glowEl) return;
    glowEl.style.setProperty('--bb-ambi-tl', rgbToCss(corners.tl));
    glowEl.style.setProperty('--bb-ambi-tr', rgbToCss(corners.tr));
    glowEl.style.setProperty('--bb-ambi-bl', rgbToCss(corners.bl));
    glowEl.style.setProperty('--bb-ambi-br', rgbToCss(corners.br));
    glowEl.dataset.mode = mode;
  }

  function ensureGlow() {
    const host = document.querySelector(HOST_SEL);
    if (!host) return null;
    if (!glowEl) {
      glowEl = document.createElement('div');
      glowEl.id = 'btr-ambi-glow';
      glowEl.dataset.btrFlowOwned = '';
      glowEl.setAttribute('aria-hidden', 'true');
    }
    if (hostEl !== host || glowEl.parentNode !== host) {
      hostEl = host;
      host.classList.add('btr-ambi-host');
      host.prepend(glowEl);
      if (io) io.disconnect();
      if (typeof IntersectionObserver === 'function') {
        io = new IntersectionObserver(entries => {
          inViewport = entries.some(e => e.isIntersecting);
          syncLoop();
        }, {threshold: 0.05});
        io.observe(host);
      }
    }
    return glowEl;
  }

  function stopSampling() {
    if (timerId) {
      clearTimeout(timerId);
      timerId = 0;
    }
    if (rvfcId && videoEl && typeof videoEl.cancelVideoFrameCallback === 'function') {
      try { videoEl.cancelVideoFrameCallback(rvfcId); } catch { /* ignore */ }
    }
    rvfcId = 0;
  }

  function sampleOnce(now) {
    if (!isLiveActive()) {
      syncLoop();
      return;
    }
    if (now - lastSampleAt >= SAMPLE_INTERVAL_MS) {
      lastSampleAt = now;
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = SAMPLE_W;
        canvas.height = SAMPLE_H;
        ctx = canvas.getContext('2d', {willReadFrequently: true});
      }
      if (ctx) {
        try {
          ctx.drawImage(videoEl, 0, 0, SAMPLE_W, SAMPLE_H);
          const data = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
          const raw = sampleCorners(data, SAMPLE_W, SAMPLE_H);
          smoothed = smoothCorners(smoothed, raw, SMOOTH_FACTOR);
          applyCorners(smoothed, 'live');
        } catch {
          // Cross-origin / DRM protected media: gracefully fall back to static cover accent.
          taintedSrc = currentSrc() || 'tainted';
          smoothed = null;
          applyCorners(readCoverFallback(), 'static');
          stopSampling();
          emitState();
          return;
        }
      }
    }
    scheduleNext();
  }

  function scheduleNext() {
    stopSampling();
    if (!isLiveActive()) return;
    if (videoEl && typeof videoEl.requestVideoFrameCallback === 'function') {
      rvfcId = videoEl.requestVideoFrameCallback(now => {
        rvfcId = 0;
        sampleOnce(now || performance.now());
      });
    } else {
      timerId = setTimeout(() => {
        timerId = 0;
        sampleOnce(performance.now());
      }, SAMPLE_INTERVAL_MS);
    }
  }

  function syncLoop() {
    if (!isWatchOrBangumi()) {
      stopSampling();
      if (glowEl) glowEl.hidden = true;
      return;
    }
    const g = ensureGlow();
    if (!g) return;
    if (!enabled) {
      stopSampling();
      g.hidden = true;
      g.dataset.mode = 'off';
      emitState();
      return;
    }
    g.hidden = false;
    if (isLiveActive()) {
      if (!smoothed) applyCorners(readCoverFallback(), 'static');
      scheduleNext();
    } else {
      stopSampling();
      const mode = (videoEl && videoEl.paused) ? 'paused' : 'static';
      applyCorners(smoothed || readCoverFallback(), mode);
    }
    emitState();
  }

  function onVideoEvent() {
    syncLoop();
  }

  function bindVideo() {
    const found = document.querySelector(VIDEO_SEL);
    if (found === videoEl) return;
    if (videoEl) {
      stopSampling();
      for (const ev of ['play', 'playing', 'pause', 'ended', 'loadeddata', 'emptied']) {
        videoEl.removeEventListener(ev, onVideoEvent);
      }
    }
    videoEl = found;
    smoothed = null;
    taintedSrc = '';
    if (videoEl) {
      for (const ev of ['play', 'playing', 'pause', 'ended', 'loadeddata', 'emptied']) {
        videoEl.addEventListener(ev, onVideoEvent, {passive: true});
      }
    }
    syncLoop();
  }

  function setEnabled(next) {
    enabled = !!next;
    try { chrome.storage?.local?.set({[STORAGE_KEY]: enabled}).catch?.(() => {}); } catch { /* ignore */ }
    syncLoop();
    return enabled;
  }

  /* ---------- Bangumi Cinema Mode (www.bilibili.com/bangumi/play/*) ---------- */
  let bgCinemaOn = false;
  let bgVeil = null;
  let bgPill = null;
  const bgListeners = new Set();

  function emitBgCinema() {
    for (const fn of bgListeners) {
      try { fn(bgCinemaOn); } catch { /* ignore */ }
    }
  }

  function syncBgPill() {
    if (!bgPill) return;
    bgPill.setAttribute('aria-pressed', String(bgCinemaOn));
    bgPill.dataset.active = bgCinemaOn ? '1' : '0';
    const label = bgPill.querySelector('.btr-bg-cin-label');
    if (label) label.textContent = bgCinemaOn ? '退出影院' : '影院模式';
  }

  function setBangumiCinema(next) {
    if (!isBangumiPage()) next = false;
    const target = !!next;
    if (bgCinemaOn === target) return bgCinemaOn;
    bgCinemaOn = target;
    html.toggleAttribute('data-btr-bg-cinema', bgCinemaOn);
    if (bgCinemaOn) {
      if (!bgVeil) {
        bgVeil = document.createElement('div');
        bgVeil.id = 'btr-bg-cinema-veil';
        bgVeil.dataset.btrFlowOwned = '';
        bgVeil.setAttribute('aria-hidden', 'true');
        bgVeil.addEventListener('click', () => setBangumiCinema(false));
      }
      if (!bgVeil.isConnected && document.body) document.body.prepend(bgVeil);
      bgVeil.hidden = false;
    } else if (bgVeil) {
      bgVeil.hidden = true;
    }
    syncBgPill();
    syncLoop();
    emitBgCinema();
    return bgCinemaOn;
  }

  function ensureBangumiPill() {
    if (!isBangumiPage()) {
      if (bgPill) bgPill.remove();
      bgPill = null;
      if (bgCinemaOn) setBangumiCinema(false);
      return;
    }
    const host = document.querySelector('.plp-player');
    if (!host) return;
    if (!bgPill) {
      bgPill = document.createElement('button');
      bgPill.id = 'btr-bg-cinema-pill';
      bgPill.type = 'button';
      bgPill.dataset.btrFlowOwned = '';
      bgPill.setAttribute('aria-label', '切换番剧影院模式');
      bgPill.innerHTML =
        '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect x="2.5" y="4.5" width="15" height="11" rx="2.5"/>' +
        '<path d="M6.5 15.5v1.5M13.5 15.5v1.5"/>' +
        '</svg><span class="btr-bg-cin-label">影院模式</span>';
      bgPill.addEventListener('click', e => {
        e.stopPropagation();
        setBangumiCinema(!bgCinemaOn);
      });
    }
    if (bgPill.parentNode !== host) host.append(bgPill);
    syncBgPill();
  }

  function onKeyDown(e) {
    if (!bgCinemaOn || e.key !== 'Escape' || e.defaultPrevented || e.isComposing || isFullscreen()) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    setBangumiCinema(false);
  }

  function onRouteCheck() {
    if (location.href !== lastHref) {
      lastHref = location.href;
      smoothed = null;
      taintedSrc = '';
      if (!isBangumiPage() && bgCinemaOn) setBangumiCinema(false);
    }
    bindVideo();
    ensureBangumiPill();
  }

  function cleanup() {
    stopSampling();
    if (io) { io.disconnect(); io = null; }
    if (domWatch) { domWatch.disconnect(); domWatch = null; }
    if (bgCinemaOn) setBangumiCinema(false);
  }

  /* ---------- Init ---------- */
  chrome.storage?.local?.get({[STORAGE_KEY]: true}).then(res => {
    enabled = res[STORAGE_KEY] !== false;
    syncLoop();
  }).catch(() => {});

  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY]) {
      enabled = changes[STORAGE_KEY].newValue !== false;
      syncLoop();
    }
  });

  document.addEventListener('visibilitychange', syncLoop, {passive: true});
  document.addEventListener('fullscreenchange', syncLoop, {passive: true});
  document.addEventListener('btr-surface-ready', onRouteCheck, {passive: true});
  addEventListener('popstate', onRouteCheck, {passive: true});
  addEventListener('keydown', onKeyDown, true);
  addEventListener('pagehide', cleanup);
  reducedMotion.addEventListener?.('change', syncLoop);

  if (typeof MutationObserver === 'function' && document.body) {
    let scheduled = 0;
    domWatch = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = setTimeout(() => {
        scheduled = 0;
        onRouteCheck();
      }, 280);
    });
    domWatch.observe(document.body, {childList: true, subtree: true});
  }

  onRouteCheck();

  root.__BTR_AMBILIGHT__ = Object.freeze({
    isEnabled: () => enabled,
    setEnabled,
    toggle: () => setEnabled(!enabled),
    onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    getState: () => ({enabled, live: isLiveActive(), tainted: !!taintedSrc && taintedSrc === currentSrc()})
  });

  root.__BTR_BG_CINEMA__ = Object.freeze({
    isAvailable: isBangumiPage,
    isActive: () => bgCinemaOn,
    setActive: setBangumiCinema,
    toggle: () => setBangumiCinema(!bgCinemaOn),
    onChange: fn => { bgListeners.add(fn); return () => bgListeners.delete(fn); }
  });
})(globalThis);
