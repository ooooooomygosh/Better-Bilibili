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

  /* Segmented controls (.seg, the popup's 深浅 pills): the chosen item's fill is one thumb that slides to the new choice
   * on the snappy spring (ui-kit's ui.motion.spring; common.css draws [data-thumb] and .seg-thumb). Controls a page
   * builds later are picked up by one childList observer; a box is wired once. */
  const motion = globalThis.__BTR_UI__?.motion;
  if (!motion?.spring) return;
  const SEG = '.seg,.p-pill-group', SELECTED = '[aria-checked=true],[aria-pressed=true],[aria-selected=true]';
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  function segmented(box) {
    if (box.__btrThumb) return;
    const thumb = document.createElement('span');
    thumb.className = 'seg-thumb'; thumb.setAttribute('aria-hidden', 'true');
    box.prepend(thumb); box.setAttribute('data-thumb', '');
    let shown = null;
    const place = glide => {
      if (thumb.parentNode !== box) box.prepend(thumb); // the box's items were rebuilt
      const on = [...box.querySelectorAll(':scope > button')].find(b => b.matches(SELECTED));
      if (!on || !on.offsetWidth) { thumb.style.opacity = '0'; shown = null; return; }
      const was = glide && shown && shown !== on ? thumb.getBoundingClientRect() : null;
      thumb.style.cssText = `left:${on.offsetLeft}px;top:${on.offsetTop}px;width:${on.offsetWidth}px;height:${on.offsetHeight}px`;
      shown = on;
      if (!was || still.matches) return;
      // FLIP: drawn at the new item at once, then carried there from the old one (translate and a horizontal scale).
      const now = thumb.getBoundingClientRect(), dx = was.left - now.left, sx = was.width / (now.width || 1);
      motion.spring(thumb, 1, x => ({transformOrigin: '0 50%', translate: `${(dx * (1 - x)).toFixed(2)}px 0`, scale: `${(sx + (1 - sx) * x).toFixed(4)} 1`}),
        {kind: 'snappy', key: 'slide', start: {x: 0, v: 0}});
    };
    box.__btrThumb = {place};
    new MutationObserver(() => place(true)).observe(box, {subtree: true, childList: true, attributes: true, attributeFilter: ['aria-checked', 'aria-pressed', 'aria-selected']});
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => place(false)).observe(box);
    place(false);
  }
  const wire = node => {
    if (node.nodeType !== 1) return;
    if (node.matches(SEG)) segmented(node);
    for (const box of node.querySelectorAll(SEG)) segmented(box);
  };
  const start = () => {
    wire(document.body);
    new MutationObserver(records => { for (const r of records) for (const n of r.addedNodes) wire(n); })
      .observe(document.body, {childList: true, subtree: true});
  };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start, {once: true});
})();
