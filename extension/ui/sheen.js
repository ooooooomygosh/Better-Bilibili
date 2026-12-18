/* BiliThrottle extension pages (options, popup, welcome, report): the light on a raised surface follows the pointer,
 * as the in-page sheets' --btr-ray does (slate-material.js). One frame's work at most per pointer move, written only on
 * the surface under the pointer (common.css draws it from --ui-ray); nothing under reduced motion, reduced transparency,
 * more contrast or forced colours, or for touch. */
(function () {
  'use strict';
  const quiet = matchMedia('(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const SURFACE = '.group,.card,.p-list,.w-steps,.w-feature,.mode-card,.ai-overview a,.setup-sheet,.badge-card,.fun-tile,.p-hero-card,.scene-preset,.studio-stage-card';
  let lit = null, frame = 0, x = 0, y = 0;
  function off() {
    cancelAnimationFrame(frame); frame = 0;
    lit?.removeAttribute('data-lit');
    lit = null;
  }
  function paint() {
    frame = 0;
    if (!lit?.isConnected) return off();
    const r = lit.getBoundingClientRect();
    lit.style.setProperty('--ui-ray', Math.round(x - r.left) + 'px ' + Math.round(y - r.top) + 'px');
    lit.setAttribute('data-lit', '');
  }
  addEventListener('pointermove', e => {
    if (quiet.matches || e.pointerType === 'touch') return off();
    const node = e.target.closest?.(SURFACE) || null;
    if (node !== lit) { off(); lit = node; }
    if (!lit) return;
    x = e.clientX; y = e.clientY;
    if (!frame) frame = requestAnimationFrame(paint);
  }, {passive: true});
  document.documentElement.addEventListener('pointerleave', off);
  addEventListener('blur', off);
})();
