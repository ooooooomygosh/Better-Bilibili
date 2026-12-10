/* BiliThrottle lifecycle — isolated world, document_start, the first of our scripts on every B 站 page (contract C3).
 * The page-lifecycle facts several content scripts need, answered once instead of once per script:
 *   prerendering / whenActive(fn)  a prerendered page (speculate.js) runs nothing that costs B 站 a request or the
 *                                  reader quota until it is shown; fn runs at once on a normal page. The page's own
 *                                  world has the same gate as window.__BTR_ACTIVE__ (nav-gate.js).
 *   onShown(fn)                    fn({reason}) when a prerender is activated ('activated') or the page is back
 *                                  from the back/forward cache ('restored'), inside that event and before the first
 *                                  frame shown: what was decided while hidden (theme, unread, quota) is decided again.
 *   onRoute(fn)                    one Navigation API listener for every same-document move (B 站's router: 分P,
 *                                  合集, list → video); fn({href, path, prev}) where path is pathname + search. Content
 *                                  scripts are not injected again on such a move, so this is how a script hears it.
 *   hydrated() / whenHydrated(fn)  B 站's Vue tree is safe to touch (<html data-btr-hydrated>, hydration-signal.js).
 *   afterIdle(fn)                  every document_idle script of ours has run (Chrome runs them 200 ms after
 *                                  DOMContentLoaded or in a task posted at the load event, whichever is first), so
 *                                  code loaded later through need.js finds the globals it reads.
 * Callbacks that throw are isolated from each other.
 */
(function (root) {
  'use strict';
  if (root.__BTR_LIFECYCLE__) return;
  const doc = root.document;
  const call = fn => { try { fn(); } catch (_) {} };

  /* ---------- C3: prerendering ---------- */
  let waiting = null;
  const prerendering = () => !!doc?.prerendering;
  function whenActive(fn) {
    if (!prerendering()) return call(fn);
    if (!waiting) {
      waiting = [];
      doc.addEventListener('prerenderingchange', () => { const list = waiting; waiting = null; for (const f of list) call(f); }, {once: true});
    }
    waiting.push(fn);
  }

  /* ---------- shown again ---------- */
  // One listener per event for every subscriber.
  let shownFns = null;
  const shown = reason => { for (const f of [...shownFns]) call(() => f({reason})); };
  function onShown(fn) {
    if (!shownFns) {
      shownFns = new Set();
      if (prerendering()) doc.addEventListener('prerenderingchange', () => shown('activated'), {once: true});
      root.addEventListener('pageshow', e => { if (e.persisted) shown('restored'); });
    }
    shownFns.add(fn);
    return () => shownFns.delete(fn);
  }

  /* ---------- the route bus ---------- */
  const here = () => root.location ? root.location.pathname + root.location.search : '';
  let last = here(), routeFns = null;
  function routeChanged() {
    const path = here();
    if (path === last) return;
    const info = {href: root.location.href, path, prev: last};
    last = path;
    for (const f of [...routeFns]) call(() => f(info));
  }
  function onRoute(fn) {
    if (!routeFns) {
      routeFns = new Set();
      // The Navigation API is in every Chrome this extension supports (102+); popstate is the fallback for the rest.
      if (root.navigation) root.navigation.addEventListener('currententrychange', routeChanged);
      else root.addEventListener('popstate', routeChanged);
    }
    routeFns.add(fn);
    return () => routeFns.delete(fn);
  }

  /* ---------- hydration ---------- */
  const MARK = 'data-btr-hydrated';
  let hydrationFns = null;
  const hydrated = () => !!doc?.documentElement?.hasAttribute(MARK);
  function whenHydrated(fn) {
    if (hydrated()) return call(fn);
    if (!hydrationFns) {
      hydrationFns = [];
      const watch = new MutationObserver(() => {
        if (!hydrated()) return;
        watch.disconnect();
        const list = hydrationFns; hydrationFns = null;
        for (const f of list) call(f);
      });
      watch.observe(doc.documentElement, {attributes: true, attributeFilter: [MARK]});
    }
    hydrationFns.push(fn);
  }

  /* ---------- after our document_idle scripts ---------- */
  // Chrome's idle injection: a task 200 ms after DOMContentLoaded, or one posted when the load event has been
  // dispatched, whichever comes first. A timer of 250 ms after DOMContentLoaded and one of 100 ms after load both fall
  // after it; the first of them settles this.
  let idleFns = null, idleDone = false;
  function idleNow() {
    if (idleDone) return;
    idleDone = true;
    const list = idleFns || []; idleFns = null;
    for (const f of list) call(f);
  }
  function afterIdle(fn) {
    if (idleDone) return call(fn);
    if (!idleFns) {
      idleFns = [];
      const later = ms => () => setTimeout(idleNow, ms);
      if (doc.readyState === 'complete') later(100)();
      else {
        root.addEventListener('load', later(100), {once: true});
        if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', later(250), {once: true});
        else later(250)();
      }
    }
    idleFns.push(fn);
  }

  const api = Object.freeze({get prerendering() { return prerendering(); }, whenActive, onShown, onRoute, hydrated, whenHydrated, afterIdle});
  root.__BTR_LIFECYCLE__ = api;
  if (typeof module === 'object') module.exports = api;
})(globalThis);
