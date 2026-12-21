/* Local optics for the capsule and transport. Rebuild the lens only when its
 * dimensions change. A pointer moves a reflection, never the underlying layout. */
(function (root) {
  'use strict';

  function displacement(data, width, height, ratio, radius) {
    const cx = width / 2, cy = height / 2;
    const r = Math.min(radius * ratio, cx, cy);
    const depth = Math.min(9 * ratio, r * .75);
    // Only a rounded corner has a changing normal. The two long edges
    // repeat one pixel per row, and the other end mirrors the first.
    const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
    const side = Math.ceil(r - .5);
    for (let y = 0; y < height; ++y) {
      const dy = y + .5 - cy, edgeY = Math.max(0, Math.abs(dy) - cy + r);
      const row = y * width;
      for (let x = 0; x <= side && x < width - side; ++x) {
        const edgeX = Math.max(0, r - (x + .5));
        const distance = Math.sqrt(edgeX * edgeX + edgeY * edgeY);
        const i = (row + x) * 4;
        let bend = 0, rim = 0;
        if (distance > r - depth && distance > 0) {
          // sin(asin(slope) - asin(slope / 1.48)), from Snell's law.
          const slope = Math.min(1, (distance - r + depth) / depth);
          const through = slope / 1.48;
          bend = 124 * (slope * Math.sqrt(1 - through * through) - through * Math.sqrt(1 - slope * slope)) / distance;
          rim = 220 * slope * slope * (3 - 2 * slope);
        }
        data[i] = 128 + edgeX * bend;
        data[i + 1] = 128 - Math.sign(dy) * edgeY * bend;
        data[i + 2] = rim;
        data[i + 3] = 255;
        if (x === side) pixels.fill(pixels[row + x], row + x + 1, row + width - x);
        else {
          const opposite = row + width - x - 1;
          pixels[opposite] = pixels[row + x];
          data[opposite * 4] = 128 - edgeX * bend;
        }
      }
    }
  }

  // Analytic damped oscillator in seconds. Re-targeting reads displacement AND
  // velocity from the running curve, including a release from a drag.
  function spring(x, v, target, t) {
    const decay = 19, frequency = 13;
    const a = x - target, b = (v + decay * a) / frequency;
    const envelope = Math.exp(-decay * t);
    const cos = Math.cos(frequency * t), sin = Math.sin(frequency * t);
    const offset = envelope * (a * cos + b * sin);
    return {x: target + offset, v: envelope * frequency * (b * cos - a * sin) - decay * offset};
  }
  function rubber(delta, limit) {
    return Math.sign(delta) * limit * (1 - 1 / (1 + Math.abs(delta) / limit));
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = {spring, displacement, rubber};
    return;
  }

  const ui = root.__BTR_UI__, slate = root.__BTR_SLATE__ || ui?.effects?.secondary;
  if (!slate || !ui || !document.body) return;
  const html = document.documentElement;
  const solid = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const namespace = 'http://www.w3.org/2000/svg';
  const active = () => slate.active() && (html.hasAttribute('data-btr-surface') || ['home', 'watch'].includes(slate.kind));
  const moving = () => slate.moving() && !ui.reduced.matches;
  function svg(tag, attrs, parent) {
    const node = document.createElementNS(namespace, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    parent.append(node);
    return node;
  }

  // The blue channel of the displacement map is also the rim mask. The blur
  // comes from the same backdrop as the clear refracted edge, even during scroll.
  function lens(node, id, radius) {
    const holder = svg('svg', {width: 0, height: 0, 'aria-hidden': true, 'data-btr-flow-owned': ''}, document.body);
    holder.style.cssText = 'position:absolute;inset:0 auto auto 0;pointer-events:none';
    const filter = svg('filter', {id, x: 0, y: 0, width: '100%', height: '100%', 'color-interpolation-filters': 'sRGB'}, holder);
    const map = svg('feImage', {preserveAspectRatio: 'none', width: '100%', height: '100%', result: 'map'}, filter);
    svg('feGaussianBlur', {in: 'SourceGraphic', stdDeviation: 12, result: 'mist'}, filter);
    svg('feDisplacementMap', {in: 'SourceGraphic', in2: 'map', xChannelSelector: 'R', yChannelSelector: 'G', scale: 32, result: 'edge'}, filter);
    svg('feColorMatrix', {in: 'map', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0', result: 'rim'}, filter);
    svg('feComposite', {in: 'edge', in2: 'rim', operator: 'in', result: 'bend'}, filter);
    // Tone map the blurred backdrop on the compositor. Bright pixels add
    // a thicker layer of the current glass colour. No page readback needed.
    const capsule = id === 'btr-dock-lens';
    let untint;
    if (capsule) {
      const tint = svg('feColorMatrix', {in: 'mist', type: 'matrix', result: 'veil'}, filter);
      untint = ui.onTheme(dark => {
        const rgb = dark ? [.09, .105, .137] : [.987, .99, 1];
        tint.setAttribute('values', rgb.map(c => '0 0 0 0 ' + c).join(' ') + ' .0893 .3004 .0303 0 0');
      });
    }
    const merge = svg('feMerge', {}, filter);
    svg('feMergeNode', {in: 'mist'}, merge);
    if (capsule) svg('feMergeNode', {in: 'veil'}, merge);
    svg('feMergeNode', {in: 'bend'}, merge);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', {willReadFrequently: true, alpha: false});
    let last = '', frame = 0;
    const measure = new ResizeObserver(([entry]) => {
      const {inlineSize, blockSize} = entry.borderBoxSize[0];
      if (inlineSize < 60 || blockSize < 12 || !ctx) return;
      const ratio = Math.min(1, 900 / inlineSize, 110 / blockSize);
      const w = Math.max(1, Math.round(inlineSize * ratio)), h = Math.max(1, Math.round(blockSize * ratio));
      const size = w + '/' + h + '/' + ratio.toFixed(2);
      if (size === last) return;
      last = size;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        canvas.width = w; canvas.height = h;
        const target = ctx.createImageData(w, h);
        displacement(target.data, w, h, ratio, radius);
        ctx.putImageData(target, 0, 0);
        map.setAttribute('href', canvas.toDataURL());
        node.style.setProperty('--btr-optics', 'url("#' + id + '") saturate(155%)');
      });
    });
    measure.observe(node, {box: 'border-box'});
    return () => {
      measure.disconnect();
      untint?.();
      cancelAnimationFrame(frame);
      holder.remove();
      node.style.removeProperty('--btr-optics');
    };
  }

  let dock = null, transport = null, dropDock = null, dropTransport = null;
  let illuminated = null, frame = 0, pointerX = 0, pointerY = 0;
  function reflect() {
    frame = 0;
    if (!illuminated?.isConnected || !moving() || solid.matches) return;
    const r = illuminated.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x = Math.round((pointerX - r.x) * 1000 / r.width) / 10;
    const y = Math.round((pointerY - r.y) * 1000 / r.height) / 10;
    const value = x + '% ' + y + '%';
    if (illuminated.style.getPropertyValue('--btr-ray') !== value) illuminated.style.setProperty('--btr-ray', value);
  }
  function clearReflection() {
    illuminated?.style.removeProperty('--btr-ray');
    illuminated = previousTarget = null;
    cancelAnimationFrame(frame);
    frame = 0;
  }
  let previousTarget;
  function pointer(e) {
    if (!moving() || solid.matches || e.pointerType === 'touch') return;
    let node = illuminated;
    if (e.target !== previousTarget || e.target.shadowRoot || (node && !node.isConnected)) {
      const target = e.target;
      if (dock?.contains(target) || target.id === 'btr-quick-slot' || target.id === 'btr-slate-back') node = dock;
      else if (transport?.contains(target)) node = transport;
      else if (target.shadowRoot) node = e.composedPath().find(n => n.classList?.contains('btr-sheet'));
      else node = slate.kind === 'home' ? target.closest?.('.bili-video-card__image')
        : slate.kind === 'watch' ? target.closest?.('.video-page-card-small .pic-box') : null;
      if (node !== illuminated) clearReflection();
      previousTarget = target;
    }
    if (!node) return;
    illuminated = node;
    pointerX = e.clientX; pointerY = e.clientY;
    if (!frame) frame = requestAnimationFrame(reflect);
  }

  // Observe live counters in place. A shadow overlay keeps its digits out of textContent:
  // the page owns them and accessibility always reads the current value.
  const countObserver = new MutationObserver(changes => {
    for (const {target} of changes) {
      const node = target.nodeType === Node.TEXT_NODE ? target.parentElement : target;
      if (!node || !counts.has(node)) continue;
      const value = node.textContent.trim(), old = counts.get(node);
      counts.set(node, value);
      if (!old || !value || old === value || !moving() || document.hidden) continue;
      if (node.matches(audience)) {
        if (!node.closest('.bpx-player-container:is([data-screen=normal],[data-screen=wide])')) continue;
      } else if (node.closest('[data-ctrl-hidden=true]')) continue;
      if (onScreen.get(node) ?? node.getClientRects().length) roll(node, old, value);
    }
  });
  const counts = new Map(), onScreen = new WeakMap();
  let visibility;
  const audience = '.bpx-player-video-info-online-num';
  const clocks = '.bpx-player-ctrl-time-current,.video-like-info,.video-coin-info,.video-fav-info,' + audience;
  let clockParent = null;
  function watchCounts(parent) {
    // The clock, send bar and toolbar can mount on different ticks. Discover
    // the late arrivals during existing syncs, never on every clock update.
    if (!parent && !clockParent) return;
    const current = parent ? [...document.querySelectorAll(clocks)].filter(n => !n.childElementCount || rolls.has(n)) : [];
    if (parent === clockParent && current.length === counts.size && current.every(n => counts.has(n))) return;
    clockParent = parent;
    countObserver.disconnect();
    visibility?.disconnect();
    for (const node of counts.keys()) if (!current.includes(node)) {
      rolls.get(node)?.remove();
      onScreen.delete(node);
    }
    counts.clear();
    // A time update often follows a player DOM write. Avoid a synchronous
    // layout on every tick, and never animate counters below the fold.
    if (current.length && !visibility && typeof IntersectionObserver === 'function') {
      visibility = new IntersectionObserver(entries => {
        for (const e of entries) if (counts.has(e.target)) {
          const visible = e.isIntersecting && e.intersectionRect.width > 0 && e.intersectionRect.height > 0;
          onScreen.set(e.target, visible);
          if (!visible) rolls.get(e.target)?.remove();
        }
      });
    }
    for (const node of current) {
      visibility?.observe(node);
      counts.set(node, node.textContent.trim());
      countObserver.observe(node, {characterData: true, subtree: true, childList: true});
    }
  }
  const rolls = new WeakMap();
  function roll(node, from, to) {
    if (!node?.isConnected || !moving() || from === to || !from || !to || !node.animate ||
        !/\d/.test(from + to) || from.length + to.length > 38) return;
    const old = rolls.get(node);
    old?.remove();
    const overlay = document.createElement('span');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.dataset.btrFlowOwned = '';
    overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;display:block;color:inherit;font:inherit';
    const rail = document.createElement('span');
    overlay.attachShadow({mode: 'closed'}).append(rail);
    rail.setAttribute('aria-hidden', 'true');
    rail.dataset.btrFlowOwned = '';
    rail.style.cssText = 'font:inherit;letter-spacing:inherit;position:absolute;inset:0;display:flex;align-items:center;justify-content:center;overflow:hidden;pointer-events:none;white-space:pre;-webkit-text-fill-color:currentColor;font-variant-numeric:tabular-nums';
    const watching = node.matches(audience);
    if (watching) rail.style.justifyContent = 'flex-end';
    const original = node.style.webkitTextFillColor;
    const pos = node.style.position;
    const rise = parseInt(to.replace(/\D/g, ''), 10) >= parseInt(from.replace(/\D/g, ''), 10) ? 1 : -1;
    const digits = Array.from(to);
    // Keep the unchanged suffix anchored while leading places leave.
    // For example 19 → 9 otherwise has no changed digit to animate.
    if (watching && from.length > to.length) digits.unshift(...Array(from.length - to.length).fill(''));
    const animations = [];
    for (const [i, char] of digits.entries()) {
      const cell = document.createElement('span');
      cell.style.cssText = 'position:relative;display:inline-block;font:inherit;font-variant-numeric:inherit;color:inherit';
      cell.textContent = char;
      rail.append(cell);
      const was = from[i - digits.length + from.length] || '';
      if (was === char) continue;
      if (!char) {
        cell.textContent = was;
        animations.push(cell.animate([{transform: 'none', opacity: 1}, {transform: 'translateY(100%)', opacity: 0}],
          {duration: 180, easing: 'cubic-bezier(.34,0,.45,1)', fill: 'both'}));
        continue;
      }
      const before = document.createElement('span');
      before.textContent = was;
      before.style.cssText = 'position:absolute;left:0;top:' + (-rise * 100) + '%;font:inherit;font-variant-numeric:inherit;color:inherit';
      cell.append(before);
      animations.push(cell.animate([{transform: 'translateY(' + (rise * 100) + '%)'}, {transform: 'none'}],
        {duration: 225, delay: (digits.length - i - 1) * 9, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'both'}));
    }
    if (!animations.length) return;
    const finish = () => {
      if (rolls.get(node)?.remove !== finish) return;
      overlay.remove(); node.style.webkitTextFillColor = original; node.style.position = pos;
      rolls.delete(node);
    };
    rolls.set(node, {remove: finish});
    if (!watching && getComputedStyle(node).position === 'static') node.style.position = 'relative';
    node.style.webkitTextFillColor = 'transparent';
    node.append(overlay);
    Promise.allSettled(animations.map(a => a.finished)).then(finish);
  }

  // One spring per sheet. Frames are handed to the compositor in a batch, so a
  // busy script or a throttled main thread cannot integrate the next step late.
  const running = new WeakMap();
  function move(node, target, render, start) {
    const previous = running.get(node);
    const at = Number.isFinite(start?.x) && Number.isFinite(start.v) ? start : previous?.read() || {x: 1 - target, v: 0};
    previous?.stop();
    if (!moving() || !node.animate) return Promise.resolve(true);
    const duration = target ? 385 : 275;
    const frames = Array.from({length: 33}, (_, i) => {
      const x = i === 32 ? target : spring(at.x, at.v, target, duration * i / 32000).x;
      return render(x);
    });
    const animation = node.animate(frames, {duration, fill: 'both'});
    return new Promise(resolve => {
      const finish = completed => {
        if (running.get(node)?.animation !== animation) return;
        document.removeEventListener('visibilitychange', whenHidden);
        running.delete(node);
        animation.cancel();
        resolve(completed);
      };
      // A wall-clock timeout would cut an animation short when DevTools or
      // the caller slows the timeline. Only finish early off screen.
      const whenHidden = () => { if (document.hidden) finish(true); };
      running.set(node, {
        target, animation, stop: () => finish(false),
        read: () => spring(at.x, at.v, target, Math.max(0, animation.currentTime || 0) / 1000)
      });
      document.addEventListener('visibilitychange', whenHidden);
      animation.finished.then(() => finish(true), () => finish(false));
      whenHidden();
    });
  }
  function pose(x) {
    return {
      opacity: Math.max(0, Math.min(1, x * 1.2)),
      transform: 'translateY(' + ((1 - x) * 44) + 'px) scale(' + (.944 + .056 * x) + ')'
    };
  }
  const dragging = new WeakMap();
  function sheet(node, show, start) {
    const grabbed = dragging.get(node)?.(performance.now());
    return move(node, show ? 1 : 0, pose, start || grabbed);
  }
  // Keep the notification centred by animating its aperture independently
  // of translateX(-50%). Reveal the text only once the opening is wide enough.
  function aperture(x) {
    const t = Math.min(1, Math.max(0, x));
    const open = Math.min(1, t * 1.23);
    const cut = (1 - open) * 50, pad = (1 - open) * 6 + Math.max(0, (t - .81) * 320);
    return {
      clipPath: `inset(calc(${cut}% - ${pad}px) round 25px)`,
      opacity: Math.min(1, t * 7),
      translate: '0 ' + ((x - 1) * 14) + 'px',
      scale: String(.82 + x * .18)
    };
  }
  function island(node, show, update = false) {
    if (!moving()) { running.get(node)?.stop(); return Promise.resolve(true); }
    if (show) {
      const delay = update ? 0 : 68;
      for (const el of node.querySelectorAll('.body,.acts')) {
        el.animate([{opacity: 0, translate: '0 4px'}, {opacity: 1, translate: '0 0'}],
          {duration: 185, delay, easing: 'cubic-bezier(.2,.74,.3,1)', fill: 'backwards'});
      }
      if (node.classList.contains('error')) {
        node.querySelector('.body').animate([0, -3, 2.2, -1.5, .6, 0].map(x => ({transform: 'translateX(' + x + 'px)'})),
          {duration: 310, delay: delay + 60, easing: 'ease-out'});
      } else if (node.classList.contains('ok')) {
        node.querySelector('.dot').animate([{scale: .6}, {scale: 1.35, boxShadow: '0 0 16px 3px var(--btr-ok)'}, {scale: 1}],
          {duration: 530, delay, easing: 'ease-out'});
      }
    }
    return update ? Promise.resolve(true) : move(node, show ? 1 : 0, aperture);
  }
  const handles = new WeakSet();
  function gesture(handle, panel, dismiss, canStart = () => true) {
    if (!handle || handles.has(handle)) return;
    handles.add(handle);
    let drag = null;
    handle.addEventListener('pointerdown', e => {
      if (!moving() || !canStart() || !e.isPrimary || e.button !== 0 || e.target.closest('input,button,a,[role=button]')) return;
      const runningPanel = running.get(panel);
      if (runningPanel?.target === 0 || drag) return;
      const now = runningPanel?.read() || {x: 1, v: 0};
      runningPanel?.stop();
      drag = {id: e.pointerId, y: e.clientY, at: e.timeStamp, initial: now.x, x: now.x, v: now.v};
      dragging.set(panel, release);
      Object.assign(panel.style, pose(now.x));
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', e => {
      if (!drag || drag.id !== e.pointerId) return;
      const delta = e.clientY - drag.y;
      const offset = delta < 0 ? rubber(delta, 16) : rubber(delta, 58);
      const x = drag.initial - offset / 44;
      const dt = Math.max(1, e.timeStamp - drag.at);
      drag.v = .4 * drag.v + .6 * (x - drag.x) * 1000 / dt;
      drag.x = x; drag.at = e.timeStamp;
      Object.assign(panel.style, pose(x));
    });
    function release(time) {
      const {x, v, at, id} = drag;
      dragging.delete(panel);
      drag = null;
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
      panel.style.transform = ''; panel.style.opacity = '';
      return {x, v: Math.max(-6, Math.min(6, v * Math.exp(-Math.max(0, time - at) / 80)))};
    }
    const end = e => {
      if (!drag || drag.id !== e.pointerId) return;
      const from = release(e.timeStamp);
      if (e.type === 'pointerup' && from.x + .065 * from.v < .44) dismiss(from);
      else sheet(panel, true, from);
    };
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(name, end);
  }

  // Only the content plane moves. The fixed header and the dialog stay in
  // viewport coordinates even when the user opens the palette halfway down a feed.
  let depth = null, returning = false;
  const receding = new Set();
  // Several sheets can ask at once (the palette over a sheet that is closing): the page comes back with the last one.
  function recede(show, owner = 'sheet') {
    if (show) receding.add(owner); else receding.delete(owner);
    if (!show && receding.size) return;
    if (!show && depth) {
      const a = depth;
      if (returning) return;
      if (!moving() || !(a.currentTime > 0)) { a.cancel(); depth = null; return; }
      returning = true;
      a.reverse();
      a.finished.then(() => { if (a === depth && returning) { a.cancel(); depth = null; } }, () => {});
      return;
    }
    if (!show || !moving()) return;
    if (depth) {
      if (returning) { returning = false; depth.reverse(); }
      return;
    }
    returning = false;
    const plane = document.querySelector('.bili-feed4-layout,#btr-flow-feed,.video-container-v1');
    if (!plane?.animate || !plane.isConnected) return;
    const top = innerHeight / 2 - plane.getBoundingClientRect().top;
    const transformOrigin = '50% ' + Math.round(top) + 'px';
    depth = plane.animate([{scale: 1, transformOrigin}, {scale: .984, transformOrigin}],
      {duration: 280, easing: 'cubic-bezier(.25,.76,.25,1)', fill: 'both'});
  }
  // Edge animates the box dimensions and eases each keyframe a second time.
  // Keep the live texture at its final size and ease a single transform.
  function scalePicture(effect) {
    if (!effect.setKeyframes || effect.pseudoElement !== '::view-transition-group(btr-wide-picture)') return;
    try {
      const frames = effect.getKeyframes();
      if (frames.length !== 2) return;
      const [start, end] = frames;
      const x = parseFloat(start.width) / parseFloat(end.width);
      const y = parseFloat(start.height) / parseFloat(end.height);
      if (!(x > 0 && y > 0 && Number.isFinite(x + y) && start.transform && end.transform)) return;
      effect.setKeyframes([
        {transformOrigin: '0 0', transform: start.transform + ' scale(' + x + ',' + y + ')'},
        {transformOrigin: '0 0', transform: end.transform}
      ]);
    } catch (_) { /* Read-only browser keyframes keep the native motion. */ }
  }
  // The first raster of an entirely new colour scheme or a resized video
  // can take longer than several display ticks. Keep the captured old frame
  // while both textures become available, then start the clocks together.
  function stageView(turn) {
    turn.ready.then(() => {
      if (document.hidden || !moving()) { turn.skipTransition(); return; }
      const tracks = document.getAnimations().filter(a => a.effect?.pseudoElement?.startsWith('::view-transition-'));
      if (!tracks.length) return;
      for (const a of tracks) {
        a.pause();
        scalePicture(a.effect);
        a.effect.updateTiming({duration: 330, easing: 'cubic-bezier(.34,.03,.22,1)'});
        a.currentTime = 0;
      }
      const hidden = () => { if (document.hidden) turn.skipTransition(); };
      const release = () => document.removeEventListener('visibilitychange', hidden);
      document.addEventListener('visibilitychange', hidden);
      turn.finished.then(release, release);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        for (const a of tracks) if (a.playState === 'paused') a.play();
      }));
    }, () => {});
  }
  let listening = false;
  function sync() {
    const enabled = active();
    // The captured glass stays visible in transit. Build the final lenses
    // after landing, once their host elements stop changing size.
    if (enabled && !dock && !transport && slate.afterFlight?.(sync)) return;
    const isGlass = enabled && !solid.matches && CSS.supports('backdrop-filter', 'url("#btr-lens")');
    const bar = isGlass ? document.querySelector('.bili-header__bar') ||
      document.querySelector('.link-navbar-wrap .link-navbar') : null;
    const controls = enabled && slate.kind === 'watch' ? document.querySelector('.bpx-player-control-wrap') : null;
    const strip = isGlass && slate.settings.slateGlassPlayer ? controls : null;
    if (bar !== dock) {
      dropDock?.();
      dock = bar;
      dropDock = bar ? lens(bar, 'btr-dock-lens', 28) : null;
    }
    if (strip !== transport) {
      dropTransport?.();
      transport = strip;
      dropTransport = strip ? lens(strip, 'btr-transport-lens', 16) : null;
    }
    const hasPlayer = slate.kind === 'watch' || ['playlist', 'episode'].includes(html.dataset.btrSurface);
    watchCounts(enabled && hasPlayer && moving() ? controls || document.querySelector('.bpx-player-sending-area') : null);
    if (!moving() || solid.matches) clearReflection();
    touch(enabled && moving());
    if (listening === enabled) return;
    listening = enabled;
    if (enabled) {
      document.addEventListener('pointermove', pointer, {passive: true, capture: true});
      document.addEventListener('pointerleave', clearReflection);
    } else {
      clearReflection();
      document.removeEventListener('pointermove', pointer, true);
      document.removeEventListener('pointerleave', clearReflection);
    }
  }
  /* ---------- r15 · touch: press, success, the rail's light ----------
   * Native controls sink under the pointer by an amount that shrinks with their size (a 36px button .95, a rail card
   * .99) and come back on the glass spring from wherever the press left them, so a quick tap never snaps. A like, coin
   * or favourite the person just pressed answers with one bloom of the accent from its icon. Script-only
   * (Web Animations on the independent scale property: B 站's own transforms and transitions are left alone), loaded at
   * idle with this file, nothing at all under reduced motion. */
  // The shared snappy spring (ui-kit.js ui.motion; slate.css --sl-spring-snappy): presses come back on it everywhere.
  const SPRING = ui.motion?.CURVE.snappy || 'linear(0,.05,.166,.31,.457,.593,.709,.804,.877,.931,.968,.993,1.008,1.016,1.02,1.02,1.018,1.015,1.012,1.009,1.007,1.005,1.003,1.002,1)';
  const RELEASE_MS = ui.motion?.SPRINGS.snappy.ms + 60 || 420, PRESS_MS = ui.motion?.PRESS_MS || 110;
  const PRESSABLE = [
    '#arc_toolbar_report .video-toolbar-left-item', '.bpx-player-ctrl-btn', '.right-container .video-page-card-small',
    '.bili-header .right-entry-item', '.bili-header .channel-link',
    '.feed-roll-btn', '.roll-btn', '#btr-slate-back'
  ].join(',');
  const TOOLBAR = '#arc_toolbar_report :is(.video-like,.video-coin,.video-fav)';
  let pressing = null;
  function press(e) {
    if (!moving() || !e.isPrimary || e.button !== 0 || e.pointerType === 'touch' || !active()) return;
    const node = e.target.closest?.(PRESSABLE);
    if (!node || node.closest('.bpx-player-ctrl-progress,[data-btr-pressing]')) return;
    // A press inside a control's own pop-up (the volume slider, the quality menu) moves that, not the button.
    const inner = e.target.closest('[class*=panel],[class*=popup],[class*=menu],[class*=slider],[class*=volume]');
    if (inner && inner !== node && node.contains(inner)) return;
    letGo();
    const r = node.getBoundingClientRect(), big = Math.max(r.width, r.height);
    if (!big) return;
    const depth = 1 - Math.min(.06, 2.2 / big);
    pressing = {node, animation: node.animate([{scale: 1}, {scale: depth}], {duration: PRESS_MS, easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'forwards'})};
    if (node.closest(TOOLBAR)) armSuccess();
  }
  function letGo() {
    const p = pressing;
    pressing = null;
    if (!p?.node.isConnected) return p?.animation.cancel();
    const from = parseFloat(getComputedStyle(p.node).scale) || 1;
    p.animation.cancel();
    if (from < 1) p.node.animate([{scale: from}, {scale: 1}], {duration: RELEASE_MS, easing: SPRING});
  }
  // The state flips when B 站 has heard back (a coin only after its dialog): watched for a while after the press.
  const armed = new Map();
  let disarm = 0;
  const success = new MutationObserver(changes => {
    for (const {target} of changes) {
      const was = armed.get(target);
      if (was === undefined) continue;
      const on = target.classList.contains('on');
      if (on && !was) { armed.delete(target); bloom(target); } else armed.set(target, on);
    }
    if (!armed.size) success.disconnect();
  });
  function armSuccess() {
    // 三连 (a long press on 点赞) turns all three on: every one of them is watched.
    for (const n of document.querySelectorAll(TOOLBAR)) if (!armed.has(n)) {
      armed.set(n, n.classList.contains('on'));
      success.observe(n, {attributes: true, attributeFilter: ['class']});
    }
    clearTimeout(disarm);
    disarm = setTimeout(() => { armed.clear(); success.disconnect(); }, 12000);
  }
  function bloom(node) {
    if (!moving() || document.hidden) return;
    const icon = node.querySelector(':scope > svg,[class$="-icon"]') || node;
    const r = icon.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > innerHeight) return;
    icon.animate([{scale: 1}, {scale: 1.32, offset: .28}, {scale: .93, offset: .58}, {scale: 1.03, offset: .8}, {scale: 1}],
      {duration: 560, easing: 'cubic-bezier(.3,.6,.35,1)'});
    const d = Math.max(r.width, r.height) * 2.6, ring = document.createElement('i');
    ring.setAttribute('aria-hidden', 'true'); ring.dataset.btrFlowOwned = '';
    ring.style.cssText = 'position:fixed;z-index:2147482000;pointer-events:none;border-radius:50%;contain:strict;' +
      'left:' + (r.left + r.width / 2 - d / 2) + 'px;top:' + (r.top + r.height / 2 - d / 2) + 'px;width:' + d + 'px;height:' + d + 'px;' +
      'background:radial-gradient(closest-side,color-mix(in srgb,var(--sl-amb-accent,var(--sl-pink,#fb7299)) 34%,transparent),transparent);' +
      'box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--sl-amb-accent,var(--sl-pink,#fb7299)) 55%,transparent)';
    document.body.append(ring);
    ring.animate([{opacity: .9, scale: .35}, {opacity: 0, scale: 1}], {duration: 620, easing: 'cubic-bezier(.2,.7,.3,1)'}).finished
      .finally(() => ring.remove()).catch(() => {});
  }
  let touching = false;
  function touch(on) {
    if (touching === on) return;
    touching = on;
    const how = on ? 'addEventListener' : 'removeEventListener';
    document[how]('pointerdown', press, {capture: true, passive: true});
    for (const t of ['pointerup', 'pointercancel', 'dragstart']) document[how](t, letGo, {capture: true, passive: true});
  }
  /* Rules that only matter once someone points or clicks, adopted with this file (at idle) rather than injected with
   * every page: the rail covers' reflection (pointer above: the homepage's covers carry the same light), and the
   * list pages' hand-over to the player (slate-boot.js flies): the homepage's sheet, travelling copy and press
   * (slate.css), whose selectors name the homepage, repeated for 热门, 排行, 分区, 历史 … Reduced motion: the sheet fades
   * in and the cover stays where it was (data-btr-leaving=still). slate-boot.js hands over on those pages only once
   * this sheet is in (ui.effects.listFlight). */
  const later = new CSSStyleSheet();
  const list = 'html[data-btr-slate~=other][data-btr-leaving]';
  later.replaceSync(
    '@media (prefers-reduced-motion:no-preference){html[data-btr-slate~=watch][data-btr-slate~=motion] .right-container .video-page-card-small .pic-box{position:relative}' +
    'html[data-btr-slate~=watch][data-btr-slate~=motion] .right-container .video-page-card-small .pic-box::after{content:"";position:absolute;inset:0;z-index:3;border-radius:inherit;pointer-events:none;' +
    'background:radial-gradient(ellipse 96px 64px at var(--btr-ray,-300px -300px),rgb(255 255 255 / .16),transparent)}' +
    'html[data-btr-slate~=other][data-btr-slate~=motion] [data-btr-pressing] img:not([data-btr-lifted]){scale:var(--sl-m-press,.985);transition:scale var(--sl-m-d-press,100ms) var(--sl-ease-out)}}' +
    list + ' #btr-slate-scrim{display:block;position:fixed;inset:0;z-index:1001;pointer-events:none;background:var(--sl-paper);animation:sl-vt-in 250ms cubic-bezier(.24,.01,.4,1) both}' +
    list + ' #btr-slate-held{display:block;visibility:hidden;position:fixed;z-index:1001;margin:0;overflow:hidden;pointer-events:none;border-radius:var(--sl-r-cover);' +
    'background:transparent;box-shadow:var(--sl-shadow-lift);animation:sl-held-lift var(--sl-dur-3) var(--sl-ease-out) both}' +
    list + ' #btr-slate-held[data-btr-ready]{visibility:visible}' +
    'html[data-btr-slate~=other][data-btr-leaving=still] #btr-slate-held{animation:none}' +
    'html[data-btr-slate~=other][data-btr-leaving=still] #btr-slate-scrim{animation:sl-vt-in var(--sl-dur-2) linear both}' +
    'html[data-btr-slate~=other] img[data-btr-lifted]{visibility:hidden!important}' +
    '@media (forced-colors:active){' + list + ' #btr-slate-scrim{background:Canvas}}');
  // Adopted only while the 场记 look is on, and again when it comes back, so turning it off leaves no adopted sheet.
  let laterOn = null;
  const adoptLater = () => {
    const on = ui.isSlate();
    if (on === laterOn) return;
    laterOn = on;
    if (on && !document.adoptedStyleSheets.includes(later)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, later];
    if (!on) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== later);
    ui.effects.listFlight = on;
  };
  ui.onSlate(adoptLater);
  adoptLater();

  Object.assign(ui.effects, {sheet, gesture, roll, recede, spring, rubber, island, stageView, sync, bloom});
  solid.addEventListener('change', sync);
  ui.reduced.addEventListener('change', sync);
  slate.on(sync);
  addEventListener('pageshow', sync);
  addEventListener('pagehide', clearReflection);
  addEventListener('btr-studio-change', sync);
  sync();
  // The final header and the native player's controls arrive after hydration.
  const pending = new MutationObserver(() => {
    if (html.hasAttribute('data-btr-hydrated')) { pending.disconnect(); sync(); }
  });
  if (!html.hasAttribute('data-btr-hydrated')) pending.observe(html, {attributes: true, attributeFilter: ['data-btr-hydrated']});
  for (const ms of [450, 1500, 4500, 10000]) setTimeout(sync, ms);
  if (location.hostname === 'live.bilibili.com') setTimeout(sync, 15000);
})(globalThis);
