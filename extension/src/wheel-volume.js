/*
 * Two-finger scroll or mouse wheel over the picture changes the volume (video, bangumi and list players on www.bilibili.com).
 *
 * B 站's player has no wheel-to-volume of its own (checked 2026-12-11 with no extension at all: the wheel scrolls the page, the arrow
 * keys change it by 10% and show its own hint), so this is a feature of ours, and it is deliberately narrow:
 *  - only while the pointer is over the picture: the control bar, the danmaku bar, menus, dialogs, inputs, any panel that can scroll
 *    itself, our own capsule and the mini player are left to the page;
 *  - up (fingers or wheel moving up) is louder, as the wheel on a mouse always was; macOS's natural scrolling flips deltaY, so
 *    webkitDirectionInvertedFromDevice puts it back to the direction of the hand;
 *  - a horizontal-dominant swipe and a pinch (ctrlKey wheel) are not ours;
 *  - deltas are summed: 40 px of travel is a 2% step, the remainder carried (a mouse notch of 100 px is 4-6%), so a trackpad glides and a wheel clicks;
 *  - preventDefault only on a wheel that was used, so the page scrolls as before everywhere else;
 *  - muted: scrolling up unmutes and raises, scrolling down leaves it muted;
 *  - the level shows in a small glass pill at the top of the picture (the capsule tooltip's glass; B 站's own hint only follows keys).
 */
(function (root) {
  'use strict';
  const PX_PER_STEP = 40, STEP = 0.02, MAX_DELTA = 240, IDLE_MS = 400, UNMUTE_STEPS = 3;

  /** One wheel's travel in pixels (lines and pages are converted), clamped so a single event never jumps the level. */
  function pixels(d, mode, page) {
    const px = mode === 1 ? d * 16 : mode === 2 ? d * (page || 800) : d;
    return Math.max(-MAX_DELTA, Math.min(MAX_DELTA, px));
  }

  /** True when the hand moved up: deltaY < 0, or > 0 when the system inverts the wheel (natural scrolling). */
  function handUp(dy, inverted) { return inverted ? dy > 0 : dy < 0; }

  function createState() {
    let acc = 0, last = 0;
    /**
     * Feed one wheel: {deltaX, deltaY, deltaMode, ctrlKey, metaKey, altKey, shiftKey, inverted, now, page} and the player's
     * {volume, muted}. Returns null when the wheel is not ours, else {volume, muted, changed} (the wheel is consumed either way).
     */
    function feed(w, p) {
      if (w.ctrlKey || w.metaKey || w.altKey || w.shiftKey) return null;
      const dy = pixels(w.deltaY, w.deltaMode, w.page), dx = pixels(w.deltaX, w.deltaMode, w.page);
      if (!dy || Math.abs(dx) > Math.abs(dy)) return null;
      const now = w.now == null ? 0 : w.now;
      if (now - last > IDLE_MS) acc = 0;
      last = now;
      const up = handUp(dy, !!w.inverted), travel = Math.abs(dy);
      // A change of direction starts the count again, so a flick back is not eaten by the remainder of the first.
      if (acc && (acc > 0) !== up) acc = 0;
      acc += up ? travel : -travel;
      let steps = Math.trunc(Math.abs(acc) / PX_PER_STEP);
      let volume = p.volume, muted = !!p.muted;
      if (!steps) return {volume, muted, changed: false};
      acc -= Math.sign(acc) * steps * PX_PER_STEP;
      if (muted && !up) return {volume, muted, changed: false};
      if (muted) {
        muted = false;
        // Coming out of mute lands on at least one mouse notch (6%), so a 100 px notch (4%) or a trackpad's first 2% step
        // does not leave the sound barely audible; a bigger gesture keeps its own, larger, change.
        steps = Math.max(steps, UNMUTE_STEPS);
      }
      volume = Math.max(0, Math.min(1, Math.round((volume + (up ? 1 : -1) * steps * STEP) * 100) / 100));
      return {volume, muted, changed: true};
    }
    return {feed};
  }

  const api = Object.freeze({createState, pixels, handUp, PX_PER_STEP, STEP, UNMUTE_STEPS});
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  if (root.__BTR_WHEEL_VOLUME__ || root.top !== root || root.location.hostname !== 'www.bilibili.com') return;
  Object.defineProperty(root, '__BTR_WHEEL_VOLUME__', {value: api});

  const doc = root.document;
  // Not ours: B 站's bars, menus and dialogs, anything typed into, and our own surfaces (the capsule's hosts are #btr-*).
  const LEAVE = '.bpx-player-control-wrap,.bpx-player-sending-area,.bpx-player-ctrl-setting-box,.bpx-player-context-menu-container,' +
    '.bpx-player-dialog-wrap,.bpx-player-ending-panel,.bpx-player-popup,.bpx-player-toast-wrap,.bpx-player-volume-hint,' +
    'input,textarea,select,[contenteditable],[role=dialog],[role=menu],[role=listbox],[id^=btr-],btr-wheel-volume';
  const state = createState();
  let host = null, hud = null, hideT = 0;

  /** The player the wheel is over, its video, and nothing between them that wants the wheel. */
  function target(e) {
    const t = e.target;
    if (!(t instanceof root.Element) || t.closest(LEAVE)) return null;
    const box = t.closest('.bpx-player-container');
    if (!box || box.getAttribute('data-screen') === 'mini') return null;
    for (let n = t; n && n !== box; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 1 && /^(?:auto|scroll|overlay)$/.test(root.getComputedStyle(n).overflowY)) return null;
    }
    const video = box.querySelector('.bpx-player-video-wrap video, video');
    return video ? {box, video} : null;
  }

  const ICON = {
    mute: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    low: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 9.5a3.6 3.6 0 010 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    high: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 9.5a3.6 3.6 0 010 5M18.6 6.9a7.2 7.2 0 010 10.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'
  };
  const CSS = ':host{all:initial;position:absolute;z-index:2147483000;top:14%;left:50%;translate:-50% 0;pointer-events:none;display:block}' +
    '.pill{display:flex;align-items:center;gap:10px;padding:8px 14px 8px 12px;border-radius:var(--sl-r-full,999px);font:500 13px/16px var(--sl-sans,system-ui,sans-serif);' +
    'font-variant-numeric:tabular-nums;color:var(--sl-g-tip-ink,#fff);' +
    'background:var(--sl-g-tip-tint,linear-gradient(180deg,rgba(255,255,255,.18),rgba(255,255,255,.02) 60%),rgba(44,44,54,.5));' +
    '-webkit-backdrop-filter:var(--sl-g-tip-filter,blur(20px) saturate(200%) brightness(.94));backdrop-filter:var(--sl-g-tip-filter,blur(20px) saturate(200%) brightness(.94));' +
    'box-shadow:var(--sl-g-rim,inset 0 .5px 0 rgba(255,255,255,.42),inset 0 -.5px 0 rgba(0,0,0,.4)),var(--sl-g-glow,0 0 transparent),var(--sl-g-tip-lift,0 0 0 .5px rgba(0,0,0,.5),0 8px 22px -8px rgba(0,0,0,.6));' +
    'opacity:0;transform:scale(var(--sl-pop-scale,.96));transition:opacity var(--sl-dur-2,180ms) var(--sl-ease-out,ease),transform var(--sl-dur-2,180ms) var(--sl-ease-out,ease)}' +
    ':host([data-on]) .pill{opacity:1;transform:none}' +
    'svg{width:18px;height:18px;flex:none;fill:currentColor}' +
    '.track{position:relative;width:96px;height:4px;border-radius:2px;background:rgba(255,255,255,.28);overflow:hidden}' +
    '.fill{position:absolute;inset:0 auto 0 0;width:var(--v,0%);border-radius:2px;background:currentColor}' +
    '.n{min-width:3ch;text-align:right}' +
    '@media (prefers-reduced-motion:reduce){.pill{transition:opacity var(--sl-dur-2,180ms) linear;transform:none}}' +
    '@media (prefers-contrast:more),(forced-colors:active){.pill{border:1px solid CanvasText;background:Canvas;color:CanvasText}.track{background:GrayText}.fill{background:CanvasText}}';

  function show(box, volume, muted) {
    if (!host || !host.isConnected || host.parentNode !== box) {
      host = doc.createElement('btr-wheel-volume'); host.setAttribute('aria-hidden', 'true');
      const sr = host.attachShadow({mode: 'closed'});
      const style = doc.createElement('style'); style.textContent = CSS;
      hud = doc.createElement('div'); hud.className = 'pill';
      hud.innerHTML = '<svg viewBox="0 0 24 24"></svg><span class="track"><span class="fill"></span></span><span class="n"></span>';
      sr.append(style, hud);
      box.append(host);
    }
    const shown = muted || !volume ? 0 : Math.round(volume * 100);
    hud.querySelector('svg').innerHTML = ICON[muted || !volume ? 'mute' : volume < 0.5 ? 'low' : 'high'];
    hud.querySelector('.fill').style.setProperty('--v', shown + '%');
    const number = hud.querySelector('.n'), was = number.textContent;
    const value = muted ? '静音' : String(shown);
    if (value !== was) {
      number.textContent = value;
      if (host.hasAttribute('data-on')) root.__BTR_UI__?.effects?.roll?.(number, was, value);
    }
    host.setAttribute('data-on', '');
    clearTimeout(hideT);
    hideT = setTimeout(() => host && host.removeAttribute('data-on'), 1100);
  }

  function onWheel(e) {
    if (e.defaultPrevented || e.ctrlKey) return;
    const t = target(e);
    if (!t) return;
    const out = state.feed({deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey,
      shiftKey: e.shiftKey, inverted: e.webkitDirectionInvertedFromDevice === true, now: e.timeStamp, page: root.innerHeight},
    {volume: t.video.volume, muted: t.video.muted});
    if (!out) return;
    e.preventDefault();
    if (out.changed) { if (t.video.muted !== out.muted) t.video.muted = out.muted; if (t.video.volume !== out.volume) t.video.volume = out.volume; }
    show(t.box, out.volume, out.muted);
  }

  // The non-passive listener sits on the player, not the document: a document-wide one would hold every scroll of the page for
  // the main thread, and a video page's main thread is busy while it loads. The player is found once it exists (a few polls
  // while the page builds it) and again whenever the pointer moves onto one (B 站 may replace it between videos).
  const bound = new WeakSet();
  function bind() {
    const box = doc.querySelector('.bpx-player-container');
    if (box && !bound.has(box)) { bound.add(box); box.addEventListener('wheel', onWheel, {capture: true, passive: false}); }
    return !!box;
  }
  let polls = 0;
  const poll = setInterval(() => { if ((bind() && polls > 3) || ++polls > 30) clearInterval(poll); }, 1000);
  doc.addEventListener('pointerover', e => { if (e.target instanceof root.Element && e.target.closest('.bpx-player-container')) bind(); }, {capture: true, passive: true});
})(typeof globalThis === 'object' ? globalThis : this);
