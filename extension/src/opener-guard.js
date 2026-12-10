/*
 * Opener guard (page world, document_start, top frame). B 站 opens tabs with a bare window.open(url) (header search, ads, 预约 links).
 * Such a tab keeps the opener in its browsing context group, and while it lives the opener cannot enter the back/forward cache
 * (RelatedActiveContentsExist): after one search every Back to the homepage reloads it. A plain new-tab open becomes noopener.
 * Left alone: popups with features (share to Weibo/QQ), named windows (the cashier reads the returned window), empty URLs and
 * login/payment hosts. A noopener open returns null, as the platform does; no plain new-tab call site reads it (checked 2026-12-10).
 */
(function (root) {
  'use strict';
  const KEEP_HOSTS = /^(?:passport|pay|account|member|cashier|mall)\./i;
  const NEW_TAB = new Set(['', '_blank', '__blank']);

  /** The URL to open with noopener, or null to keep the original call. */
  function plainNewTab(url, target, features, base) {
    if (typeof url !== 'string' && !(url && typeof url === 'object' && typeof url.href === 'string')) return null;
    const raw = String(url).trim();
    if (!raw) return null;
    if (target != null && !NEW_TAB.has(String(target))) return null;
    if (features != null && String(features).trim()) return null;
    let u;
    try { u = new URL(raw, base); } catch (_) { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (KEEP_HOSTS.test(u.hostname)) return null;
    return u.href;
  }

  const api = Object.freeze({plainNewTab});
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  if (root.__BTR_OPENER_GUARD__ || root.top !== root || typeof root.open !== 'function') return;
  Object.defineProperty(root, '__BTR_OPENER_GUARD__', {value: api});

  const real = root.open;
  const open = {open(url, target, features) {
    try {
      const href = plainNewTab(url, target, features, root.location.href);
      if (href) { real.call(this, href, '_blank', 'noopener'); return null; }
    } catch (_) { /* fall through to the original call */ }
    return real.apply(this, arguments);
  }}.open;
  Object.defineProperty(root, 'open', {value: open, writable: true, configurable: true, enumerable: true});
})(globalThis);
