/* BiliThrottle 全站净化 — isolated world, every B 站 page, document_start.
 * Injects one stylesheet (inert until its attributes are set) and switches rules on per page.
 * The last state is mirrored in this origin's localStorage so the rules apply before chrome.storage
 * answers: ads never flash in and then disappear.
 * The document_start pass, which the parser waits on, does only what the first frame needs: the mirrored switches and
 * the text of the rules they turn on for this kind of page (others are added when a setting or a same-document move
 * turns them on). The chrome.storage read and the listeners start in a task of their own right after it.
 */
(function () {
  'use strict';
  const core = globalThis.__BTR_CLEAN_CORE__;
  if (!core || globalThis.__BTR_CLEANER__ || window.top !== window) return;
  globalThis.__BTR_CLEANER__ = true;
  const FLAGS = 'btr-clean-flags';
  const html = () => document.documentElement;
  const where = () => location.hostname + (globalThis.__BTR_BILIBILI_SITE__?.withoutLanguage(location.pathname) || location.pathname);
  let settings = null;

  const style = document.createElement('style');
  style.id = 'btr-clean-style'; style.dataset.btrFlowOwned = '';
  const mount = () => { if (html() && !style.isConnected) html().append(style); };
  // The sheet holds the rules switched on for the pages seen so far in this document; a rule's text is added once,
  // the first time it is on (its attribute still gates it, so switching it off later needs no rebuild).
  const built = new Set();
  function build(rules) {
    const add = rules.filter(rule => !built.has(rule.key));
    if (!add.length) return;
    for (const rule of add) built.add(rule.key);
    style.textContent += (style.textContent ? '\n' : '') + core.css(add);
  }

  function apply(s) {
    const r = html(); if (!r) return;
    const here = core.forPage(where()).filter(rule => s[rule.key]);
    build(here);
    const on = new Set(here.map(rule => rule.key));
    for (const rule of core.RULES) { const a = core.attr(rule.key); if (r.hasAttribute(a) !== on.has(rule.key)) r.toggleAttribute(a, on.has(rule.key)); }
    watchKinds(on.has('cleanHomeLive') || on.has('cleanHomeFloor'));
  }
  function mirror(s) { try { localStorage.setItem(FLAGS, JSON.stringify(core.settings(s))); } catch (_) {} }

  // Floor cards say what they are only in their title text; tag them so 直播 and other floors can be told apart.
  function markKinds() {
    for (const n of document.querySelectorAll('.floor-single-card:not([data-btr-kind])')) {
      const t = (n.querySelector('.floor-title,.title,[class*="title"]')?.textContent || '').trim();
      if (!t && !n.querySelector('a[href]')) continue; // still empty: it is told apart once its content is there
      n.dataset.btrKind = /直播/.test(t) || n.querySelector('a[href*="live.bilibili.com"]') ? 'live' : 'floor';
    }
  }
  let kindFrame = 0, watching = false;
  function scheduleKinds() {
    if (!kindFrame) kindFrame = requestAnimationFrame(() => { kindFrame = 0; markKinds(); });
  }
  const kinds = new MutationObserver(scheduleKinds);
  function watchKinds(on) {
    if (watching === on) return;
    watching = on;
    if (on) {
      kinds.observe(document.documentElement, {childList: true, subtree: true});
      scheduleKinds();
    } else {
      kinds.disconnect();
      cancelAnimationFrame(kindFrame);
      kindFrame = 0;
    }
  }

  mount();
  try { const early = JSON.parse(localStorage.getItem(FLAGS) || 'null'); if (early) apply(core.settings(early)); } catch (_) {}
  if (!html()) document.addEventListener('DOMContentLoaded', () => { mount(); if (settings) apply(settings); }, {once: true});

  // Keep route-specific rules in sync with same-document navigation (lifecycle.js's route bus).
  let last = where();
  function routeChanged() {
    const path = where();
    if (path === last) return;
    last = path;
    if (settings) apply(settings);
  }
  function listen() {
    chrome.storage.sync.get(core.defaults).then(s => { settings = core.settings(s); mount(); apply(settings); mirror(settings); }).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync' || !core.KEYS.some(k => changes[k])) return;
      const next = {...(settings || core.defaults)};
      for (const k of core.KEYS) if (changes[k]) next[k] = changes[k].newValue;
      settings = core.settings(next); apply(settings); mirror(settings);
    });
    const lc = globalThis.__BTR_LIFECYCLE__;
    if (lc) lc.onRoute(routeChanged);
    else if (window.navigation) navigation.addEventListener('currententrychange', routeChanged);
    else window.addEventListener('popstate', routeChanged);
  }
  // The settings answer is a task away anyway. A plain timer: the first scheduler.postTask in this world costs more
  // (0.2 ms, measured) than the call it would move.
  setTimeout(listen, 0);
})();
