/* Segmented controls (.seg) on the extension pages: the chosen item's fill is one thumb that slides to the new choice on
 * the snappy spring (ui-kit's ui.motion.spring; common.css draws [data-thumb] and .seg-thumb). Controls a page builds
 * later are picked up by one childList observer; a box is wired once. */
(function () {
  'use strict';
  const motion = globalThis.__BTR_UI__?.motion;
  if (!motion?.spring) return;
  const SEG = '.seg', SELECTED = '[aria-checked=true],[aria-pressed=true],[aria-selected=true]';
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
