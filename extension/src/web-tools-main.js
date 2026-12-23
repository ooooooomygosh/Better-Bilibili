/* 链接直达, the part in the page's own world (MAIN, every frame; runs after web-core.js).
 * Registered at document_end, not document_start: Chrome runs a file once per frame and stage, whatever the world, and
 * the isolated scripts already run web-core.js at document_start.
 * Some sites show the real address in the link and open the "you are leaving" page from a click handler with
 * window.open, where web-tools.js cannot see it. The address is cleaned on its way through; everything else about the
 * call stays as it was. */
(function () {
  'use strict';
  const core = globalThis.__BTR_WEB_CORE__, native = window.open;
  if (!core || typeof native !== 'function' || native.__btrWeb) return;
  const clean = url => { try { return core.cleanLink(new URL(String(url), document.baseURI).href) || url; } catch (_) { return url; } };
  const {open} = {open(...args) { return Reflect.apply(native, this ?? window, args[0] ? [clean(args[0]), ...args.slice(1)] : args); }};
  Object.defineProperty(open, '__btrWeb', {value: true});
  window.open = open;
})();
