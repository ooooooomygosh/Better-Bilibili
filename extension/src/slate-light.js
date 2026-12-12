/* The normal light is the video cover in slate-watch.js. Playback needs
 * no video reads, sampling timers or extra layers unless explicitly requested.
 * Optional frame light yields to navigation, interaction and decoding. */
(function (root) {
  'use strict';
  const W = 32, H = 18, COLS = 10, ROWS = 6;
  const clamp = x => Math.max(0, Math.min(1, x));

  // Ignore encoded black mattes, in pairs only. A uniformly dark scene must stay dark.
  function activeEdges(pixels) {
    const black = (start, step, count) => {
      let bright = 0;
      for (let i = 0; i < count; i++) {
        const p = (start + i * step) * 4;
        if (pixels[p] + pixels[p + 1] + pixels[p + 2] > 44) bright++;
      }
      return bright <= count * .09;
    };
    let x = 0, y = 0;
    while (x < 6 && black(x, W, H) && black(W - x - 1, W, H)) x++;
    while (y < 4 && black(y * W, 1, W) && black((H - y - 1) * W, 1, W)) y++;
    return {x, y};
  }

  /** Downsample in overlapping windows, gently saturate and low-pass the light.
   * Return the luminance behind the controls, separately from the coloured halo. */
  function project(pixels, out, mix) {
    const {x, y} = activeEdges(pixels);
    let bottom = 0;
    for (let row = 0; row < ROWS; row++) {
      const cy = y + Math.round((H - 1 - y * 2) * row / (ROWS - 1));
      for (let col = 0; col < COLS; col++) {
        const cx = x + Math.round((W - 1 - x * 2) * col / (COLS - 1));
        let r = 0, g = 0, b = 0, n = 0;
        for (let j = Math.max(y, cy - 3); j <= Math.min(H - 1 - y, cy + 3); j++) {
          for (let i = Math.max(x, cx - 4); i <= Math.min(W - 1 - x, cx + 4); i++) {
            const p = (j * W + i) * 4;
            r += pixels[p]; g += pixels[p + 1]; b += pixels[p + 2]; n++;
          }
        }
        const light = (.2126 * r + .7152 * g + .0722 * b) / n;
        if (row === ROWS - 1) bottom += light;
        const index = 4 * (row * COLS + col);
        const base = -.52 * light;
        out[index] += (1.52 * r / n + base - out[index]) * mix;
        out[index + 1] += (1.52 * g / n + base - out[index + 1]) * mix;
        out[index + 2] += (1.52 * b / n + base - out[index + 2]) * mix;
        // In a fade to black the light switches off; no grey rectangle around the picture.
        out[index + 3] += (255 * clamp((light - 6) / 118) - out[index + 3]) * mix;
      }
    }
    return bottom / (255 * COLS);
  }

  // Keep a little overlap between neighbouring bands. Tiny exposure
  // changes and compression noise must not switch the veil every frame.
  function glassBand(luminance, last) {
    const value = clamp(luminance) * 5;
    return last >= 0 && Math.abs(value - last) < .66 ? last : Math.round(value);
  }

  // A tiny output canvas can still synchronise the whole decoder surface.
  // Keep 4K and uninitialised sources out of drawImage, even on an ABR switch.
  function eligible(width, height) {
    return width > 0 && height > 0 && width * height <= 1920 * 1080;
  }
  function overBudget(cost, previous) {
    return cost >= 4 || (cost >= 2 && previous >= 2);
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = {project, activeEdges, glassBand, eligible, overBudget};
    return;
  }
  const slate = root.__BTR_SLATE__, watch = root.__BTR_SLATE_WATCH__, ui = root.__BTR_UI__;
  if (!slate || !watch?.observeMedia || !ui) return;
  const html = document.documentElement;
  const contrast = matchMedia('(prefers-contrast: more), (forced-colors: active), (prefers-reduced-transparency: reduce)');
  let sample, glow, reader, writer, image;
  let lastCost = 0, lastDropped, heldUntil = 0, hasPlayed = false;
  const INTERVAL = 280;
  function surfaces() {
    if (glow) return !!(reader && writer);
    sample = document.createElement('canvas');
    sample.width = W; sample.height = H;
    reader = sample.getContext('2d', {willReadFrequently: true, alpha: false});
    glow = document.createElement('canvas');
    glow.width = COLS; glow.height = ROWS;
    glow.className = 'btr-sl-light';
    glow.setAttribute('aria-hidden', 'true');
    writer = glow.getContext('2d');
    image = writer?.createImageData(COLS, ROWS);
    return !!(reader && writer);
  }
  function release() {
    glow?.remove();
    sample = reader = glow = writer = image = null;
    lastCost = 0; lastDropped = undefined;
  }
  let video = null, layer = null, key = '', controller = null, controls = null;
  let visible = false, waiting = false, blocked = false, lightOn = false, following = false;
  let callback = 0, timer = 0, idleTimer = 0, sampledAt = 0, density = -1, lastInput = 0;
  const playing = () => video && !video.paused && !video.ended && !video.seeking && video.readyState >= 2 && !waiting;
  const active = () => !!video?.isConnected && visible && !document.hidden && !document.prerendering &&
    !document.fullscreenElement && !document.pictureInPictureElement && slate.active() && slate.kind === 'watch';

  function cancelSample() {
    if (callback) video?.cancelVideoFrameCallback?.(callback);
    callback = 0;
    clearTimeout(timer);
    timer = 0;
  }

  const laidOut = () => html.hasAttribute('data-btr-studio') || html.hasAttribute('data-btr-cinema');
  function mayFollow() {
    if (!active() || !laidOut() || !layer?.isConnected || layer.hidden || blocked) return false;
    const prefs = slate.settings;
    return prefs.slateLight && prefs.slateLiveLight && slate.moving() && !contrast.matches &&
      eligible(video.videoWidth, video.videoHeight);
  }
  function yielding() {
    const delay = heldUntil - performance.now();
    if (delay <= 0 && !html.hasAttribute('data-btr-vt') && !html.hasAttribute('data-btr-backing') &&
        !document.getElementById('btr-slate-poster') && !document.getElementById('btr-sl-poster')) return false;
    timer = setTimeout(next, Math.max(delay, INTERVAL));
    return true;
  }
  function next() {
    timer = 0;
    if (!following || !mayFollow() || !playing()) return;
    if (yielding()) return;
    // One presented frame at a time, with no polling while paused.
    if (video.requestVideoFrameCallback) callback = video.requestVideoFrameCallback(paint);
    else paint(performance.now());
  }
  function fallBack() {
    blocked = true;
    following = false;
    cancelSample();
    clearLight();
    sourceChanged();
  }
  function paint(now) {
    callback = 0;
    if (!following || !mayFollow() || !playing() || yielding()) return;
    try {
      const dropped = video.getVideoPlaybackQuality?.().droppedVideoFrames;
      if (dropped > lastDropped) return fallBack();
      lastDropped = dropped;
      if (!surfaces()) return fallBack();
      const before = performance.now();
      reader.drawImage(video, 0, 0, W, H);
      const pixels = reader.getImageData(0, 0, W, H).data;
      const cost = performance.now() - before;
      if (overBudget(cost, lastCost)) return fallBack();
      lastCost = cost;
      const mix = sampledAt ? 1 - Math.exp(-Math.min(440, now - sampledAt) / 460) : 1;
      const luminance = project(pixels, image.data, mix);
      sampledAt = now;
      writer.putImageData(image, 0, 0);
      if (!lightOn) {
        layer.append(glow);
        layer.querySelector('img')?.setAttribute('data-light-seen', '');
        lightOn = true;
        sourceChanged();
        tint(true);
        layer.dataset.frameLight = 'playing';
      }
      // Only change the glass when the picture crosses a brightness band.
      const band = glassBand(luminance, density);
      if (controls && band !== density) {
        density = band;
        controls.style.setProperty('--btr-light-veil', (.4 + .065 * band).toFixed(3));
      }
    } catch (_) {
      // Protected or cross-origin media stays on the static cover.
      return fallBack();
    }
    timer = setTimeout(next, INTERVAL);
  }
  function clearLight() {
    if (lightOn) {
      tint(false);
      layer?.removeAttribute('data-frame-light');
      controls?.style.removeProperty('--btr-light-veil');
    }
    lightOn = false;
    sampledAt = 0; density = -1;
    if (glow) release();
  }

  function tint(on) {
    const player = video?.closest('.bpx-player-container');
    if (player?.hasAttribute('data-btr-lit') !== on) player?.toggleAttribute('data-btr-lit', on);
  }
  let pressed = false, pointerUsed = false, pointerX, pointerY;
  function wake() {
    clearTimeout(idleTimer);
    idleTimer = 0;
    if (html.hasAttribute('data-btr-quiet')) html.removeAttribute('data-btr-quiet');
    if (!pressed && active() && laidOut() && playing() && slate.settings.slateImmersive) idleTimer = setTimeout(rest, 2900);
  }
  function rest(attempt = 0) {
    idleTimer = 0;
    if (pressed || !active() || !playing() || !slate.settings.slateImmersive || !laidOut() || scrollY > 110) return;
    // Cross-document covers and the load placeholder stay in viewport
    // coordinates. Do not recenter the destination underneath either one.
    if (document.getElementById('btr-slate-poster') || html.hasAttribute('data-btr-vt') ||
        html.hasAttribute('data-btr-backing') || document.getElementById('btr-sl-poster')) {
      if (attempt < 24) idleTimer = setTimeout(() => rest(attempt + 1), 250);
      return;
    }
    const focus = document.activeElement;
    // Escape can leave :focus-visible on the native wide key indefinitely.
    // Once the pointer moves away, keep its tab stop but let playback rest.
    const wideKey = pointerUsed && focus?.matches('.bpx-player-ctrl-wide,#btr-cinema-compose');
    const focused = (!wideKey && focus?.matches('input,textarea,select,[contenteditable=true],:focus-visible')) ||
      focus?.shadowRoot?.activeElement?.matches('input,textarea,select,:focus-visible');
    const busy = focused || ui.effects.palette?.isOpen() || ui.effects.popover || root.__BTR_AI__?.isOpen?.() ||
      document.querySelector('.bpx-player-sending-area[data-btr-writing], .bpx-player-control-wrap:hover, .bpx-player-sending-area:hover, .bili-header__bar:hover, .right-container [aria-expanded=true]:hover, #btr-quick-slot:hover') ||
      [...document.querySelectorAll('dialog[open],[aria-modal=true],.bili-mini-mask')].some(node =>
        node.getClientRects().length && (!node.checkVisibility || node.checkVisibility({visibilityProperty: true, opacityProperty: true})));
    if (busy) {
      // A native popover can disappear without user input or a focus event.
      // Recheck visible obstructions infrequently while the media is playing.
      if (!focused) idleTimer = setTimeout(rest, 2900);
      return;
    }
    const scroll = Math.round(scrollY) + 'px';
    for (const el of [layer, document.getElementById('playerWrap')]) {
      if (el && el.style.getPropertyValue('--btr-rest-scroll') !== scroll) el.style.setProperty('--btr-rest-scroll', scroll);
    }
    html.setAttribute('data-btr-quiet', '');
  }
  function input(e) {
    // Ignore the rail following the current chapter and synthetic hover
    // events generated when a layer moves underneath a stationary pointer.
    if (e.type === 'scroll' && e.target !== document && e.target !== root) return;
    if (e.type === 'pointermove') {
      if (e.clientX != null && e.clientX === pointerX && e.clientY === pointerY) return;
      pointerX = e.clientX; pointerY = e.clientY;
    }
    if (e.type === 'pointermove' || e.type === 'pointerdown') pointerUsed = true;
    if (e.type === 'keydown') pointerUsed = false;
    if (e.type === 'pointerdown') pressed = true;
    if (e.type === 'pointerup' || e.type === 'pointercancel' || e.type === 'blur') pressed = false;
    // Do not query layout or reschedule timers for every event in a 1 kHz mouse stream.
    if (idleTimer && (e.type === 'pointermove' || e.type === 'wheel' || e.type === 'scroll') &&
        e.timeStamp - lastInput < 100) return;
    lastInput = e.timeStamp;
    if (following) heldUntil = performance.now() + 520;
    wake();
  }

  function sync() {
    const running = !!playing();
    if (running) hasPlayed = true;
    const canShow = !!mayFollow();
    if (layer) {
      layer.toggleAttribute('data-disabled', !slate.settings.slateLight);
      layer.toggleAttribute('data-cover-paused', !!(hasPlayed && video && (video.paused || video.ended) && !(lightOn && canShow)));
    }
    const animate = canShow && running;
    if (animate !== following) {
      following = animate;
      cancelSample();
      if (animate) {
        if (lightOn) layer.dataset.frameLight = 'playing';
        // Never compete with the first frame, Vue hydration or a seek.
        lastDropped = video.getVideoPlaybackQuality?.().droppedVideoFrames;
        timer = setTimeout(next, sampledAt ? 540 : 2100);
      }
    }
    if (!canShow) clearLight();
    else if (!animate && lightOn) layer.dataset.frameLight = 'paused';
    // Quality changes and a window resize can announce the same playing
    // video repeatedly. Preserve the current idle deadline and the pose.
    const quiet = html.hasAttribute('data-btr-quiet');
    // A short rebuffer or ABR change stops sampling, not cinema. Real
    // pause, minimisation and user input still return immediately.
    if (!active() || !laidOut() || !slate.settings.slateImmersive || video.paused || video.ended ||
        (!quiet && (!running || !idleTimer))) wake();
    sourceChanged();
  }
  function reset() {
    blocked = waiting = following = hasPlayed = pressed = false;
    heldUntil = 0;
    cancelSample();
    clearLight();
    sync();
  }
  const observer = new IntersectionObserver(entries => {
    const current = entries.find(entry => entry.target === video);
    if (current) { visible = current.isIntersecting; sync(); }
  });

  function bind(v, ambient, id) {
    const strip = v ? document.querySelector('.bpx-player-control-wrap') : null;
    if (strip !== controls) {
      controls?.style.removeProperty('--btr-light-veil');
      controls = strip;
      density = -1;
    }
    if (v === video && layer === ambient && key === id) return;
    cancelSample();
    observer.disconnect();
    controller?.abort();
    clearLight();
    layer?.removeAttribute('data-cover-paused');
    video = v; layer = ambient; key = id;
    visible = false;
    reset();
    if (!video) return;
    controller = new AbortController();
    const opts = {signal: controller.signal, passive: true};
    observer.observe(video);
    for (const type of ['pause', 'play', 'ended', 'seeking', 'seeked', 'resize', 'enterpictureinpicture', 'leavepictureinpicture']) video.addEventListener(type, sync, opts);
    for (const type of ['playing', 'canplay']) video.addEventListener(type, () => { waiting = false; sync(); }, opts);
    video.addEventListener('waiting', () => { waiting = true; sync(); }, opts);
    video.addEventListener('emptied', reset, opts);
    video.addEventListener('loadeddata', reset, opts);
    addEventListener('blur', input, opts);
    for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'keydown', 'focusin', 'focusout', 'wheel', 'scroll', 'touchstart']) {
      addEventListener(type, input, {...opts, capture: true});
    }
    document.addEventListener('btr-slate-palette', wake, opts);
    document.addEventListener('visibilitychange', sync, opts);
    document.addEventListener('fullscreenchange', sync, opts);
    addEventListener('resize', sync, opts);
    addEventListener('btr-studio-change', sync, opts);
    addEventListener('pagehide', () => { visible = false; sync(); }, opts);
    addEventListener('pageshow', () => { observer.disconnect(); observer.observe(video); }, opts);
  }
  contrast.addEventListener('change', sync);
  ui.reduced.addEventListener('change', sync);
  // An explicit switch back to cover allows one fresh attempt if the
  // viewer opts in again. Ordinary play/pause never restarts a blocked read.
  slate.on(() => { if (!slate.settings.slateLiveLight) blocked = false; sync(); });
  ui.effects.lightSource = () => {
    if (!laidOut()) return 'layout';
    if (video?.videoWidth && !eligible(video.videoWidth, video.videoHeight)) return 'large';
    if (blocked || contrast.matches) return 'cover';
    return lightOn ? 'live' : 'waiting';
  };
  let lastSource;
  function sourceChanged() {
    if (!ui.effects.lightUpdate) return;
    const source = ui.effects.lightSource();
    if (source !== lastSource) { lastSource = source; ui.effects.lightUpdate(); }
  }
  watch.observeMedia(bind);
})(globalThis);
