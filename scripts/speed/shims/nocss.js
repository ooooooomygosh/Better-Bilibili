/* Speed variant `nocss` (causal check 2: is our CSS the style-recalc cost?). The variant's manifest drops every
 * content_scripts `css` file; this MAIN-world document_start script also switches off the document-level <style>/<link>
 * elements our scripts add, by setting media="not all" as they arrive in <html> or <head> (where our scripts put
 * them), with sweeps at DOMContentLoaded, load and a few times in the first 10 s (a <style> whose text is filled in
 * after insertion is caught by the next sweep). Ours = an id our scripts use (btr*, __btr*, __bilibili_thread_ripper*),
 * data-btr-flow-owned, a chrome-extension:// stylesheet, or an id-less <style> whose rules name our hooks
 * (`data-btr`, `.btr-`, `#btr`), e.g. scene.js's html[data-btr-scene-*] rules. B站 uses none of these. It watches
 * only those two child lists: a subtree observer would itself add work during B站's hydration. Styles inside our
 * shadow roots stay; they are scoped to our widgets. The html[data-btr-*] attribute writes still happen, so this
 * isolates the cost of our selectors, not of our attribute writes. globalThis.__spdNoCss() returns how many were
 * switched off (run.py records it). Test build only; never shipped. */
(() => {
  const ID = /^(btr|__btr|__bilibili_thread_ripper)/i;
  const RULES = /data-btr|\.btr-|#btr/;
  const ours = n => n.nodeType === 1 && (n.tagName === 'STYLE' || n.tagName === 'LINK') &&
    ((n.id && ID.test(n.id)) || n.hasAttribute('data-btr-flow-owned') || /^chrome-extension:/.test(n.getAttribute('href') || '') ||
     (n.tagName === 'STYLE' && RULES.test(n.textContent || '')));
  let count = 0;
  const off = n => { if (ours(n) && n.media !== 'not all') { n.media = 'not all'; count++; } };
  const sweep = () => { for (const n of document.querySelectorAll('html > style, head > style, html > link[rel~=stylesheet], head > link[rel~=stylesheet]')) off(n); };
  const watched = new WeakSet();
  const mo = new MutationObserver(recs => {
    for (const r of recs) for (const n of r.addedNodes) { off(n); if (n === document.head || n === document.documentElement) watch(n); }
  });
  const watch = n => { if (n && !watched.has(n)) { watched.add(n); mo.observe(n, {childList: true}); for (const c of n.children) off(c); } };
  mo.observe(document, {childList: true});
  watch(document.documentElement); watch(document.head);
  document.addEventListener('DOMContentLoaded', () => { watch(document.head); sweep(); });
  addEventListener('load', sweep);
  for (const t of [1000, 2500, 5000, 10000]) setTimeout(sweep, t);
  globalThis.__spdNoCss = () => count;
})();
