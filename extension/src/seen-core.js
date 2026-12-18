/* 看过的进度 (watched-progress lines): the pure parts, shared by seen.js and the unit tests.
 * - the owner's watch history (history/cursor, type=archive) reduced to {bvid: [fraction, viewAt]};
 * - fraction to a mark level: 1..99 (percent) or 'done' (finished, or within the last 3 %);
 * - which element of a card carries the line: the outermost positioned box that has the cover's size;
 * - the cache in chrome.storage.local and when it is stale;
 * - the stylesheet text: one rule per percent, so a mark is a data attribute and no inline style is written. */
(function (root) {
  'use strict';

  const KEY = 'btrSeen', TTL = 10 * 60 * 1000, PAGE_SIZE = 30, MAX_PAGES = 4, MAX_ENTRIES = 400;
  const DONE = 'done', MIN_FRACTION = 0.01, DONE_FRACTION = 0.97;
  const BVID = /^BV[0-9A-Za-z]{10}$/;

  /** The BV id a card link points at, or '' (other links, av ids, bangumi). */
  function bvidOf(href) {
    if (typeof href !== 'string' || !href) return '';
    let path;
    try { path = new URL(href, 'https://www.bilibili.com').pathname; } catch { return ''; }
    const m = /^\/(?:[a-z]{2,3}(?:-[a-z]{4})?\/)?video\/(BV[0-9A-Za-z]{10})(?:\/|$)/i.exec(path);
    return m && BVID.test(m[1]) ? m[1] : '';
  }

  /** Whether the document cookie string carries a logged-in session. */
  const loggedIn = cookie => /(?:^|;\s*)DedeUserID=\d+/.test(String(cookie || ''));
  const userOf = cookie => (/(?:^|;\s*)DedeUserID=(\d+)/.exec(String(cookie || '')) || [])[1] || '';

  /** One history item to [bvid, fraction, viewAt], or null when it says nothing about progress.
   * progress -1 is finished (fraction 1). Multi-part videos are skipped: B 站 reports the part's progress against
   * a duration that may belong to the whole video. */
  function entryOf(item) {
    const h = item && item.history;
    if (!h || typeof h.bvid !== 'string' || !BVID.test(h.bvid)) return null;
    if (Number(item.videos) > 1) return null;
    const viewAt = Number(item.view_at) > 0 ? Math.floor(Number(item.view_at)) : 0;
    const p = Number(item.progress), d = Number(item.duration);
    if (p === -1) return [h.bvid, 1, viewAt];
    if (!(p > 0) || !(d > 0)) return null;
    const f = Math.min(1, p / d);
    return f < MIN_FRACTION ? null : [h.bvid, Math.round(f * 1000) / 1000, viewAt];
  }

  /** A history/cursor response to {entries, next}; next is the query tail for the following page, or '' at the end. */
  function parsePage(json) {
    if (!json || json.code !== 0 || !json.data || !Array.isArray(json.data.list)) return null;
    const entries = [];
    for (const it of json.data.list) { const e = entryOf(it); if (e) entries.push(e); }
    const c = json.data.cursor;
    const next = json.data.list.length && c && Number(c.max) > 0 && Number(c.view_at) > 0
      ? `&max=${Math.floor(Number(c.max))}&view_at=${Math.floor(Number(c.view_at))}` : '';
    return {entries, next};
  }
  const pageUrl = (tail = '') => `https://api.bilibili.com/x/web-interface/history/cursor?ps=${PAGE_SIZE}&type=archive${tail}`;

  /** Entries (newest first) to the cache map; the newest record of a video wins. */
  function toMap(entries) {
    const m = {};
    let n = 0;
    for (const [id, f, at] of entries) {
      if (n >= MAX_ENTRIES) break;
      if (!(id in m)) { m[id] = [f, at]; n++; }
    }
    return m;
  }

  /** A stored cache back to {t, u, m}, or null when it is not one. */
  function cleanCache(raw) {
    if (!raw || typeof raw !== 'object' || !(raw.t > 0) || !raw.m || typeof raw.m !== 'object') return null;
    const m = {};
    let n = 0;
    for (const id of Object.keys(raw.m)) {
      const v = raw.m[id];
      if (!BVID.test(id) || !Array.isArray(v) || !(v[0] > 0 && v[0] <= 1)) continue;
      m[id] = [v[0], Number(v[1]) || 0];
      if (++n >= MAX_ENTRIES) break;
    }
    return {t: Number(raw.t), u: String(raw.u || ''), p: Number(raw.p) || 0, m};
  }
  const stale = (cache, now, user) => !cache || cache.u !== String(user || '') || now - cache.t >= TTL || cache.t > now + 60000;
  /** Another tab started a refresh a moment ago: leave it to that tab. */
  const pending = (cache, now) => !!cache && cache.p > 0 && now - cache.p < 20000;

  /** A fraction to the mark: 'done' for a finished video, else 1..99. */
  function level(f) {
    if (!(f > 0)) return '';
    if (f >= DONE_FRACTION) return DONE;
    return String(Math.max(1, Math.min(99, Math.round(f * 100))));
  }
  const levelOf = (map, id) => (map && Object.prototype.hasOwnProperty.call(map, id) ? level(map[id][0]) : '');

  /** Whether a box is the size of a video cover (16:9, a little either way; not a banner or an avatar). */
  function isCover(w, h) {
    if (!(w >= 100 && h >= 56)) return false;
    const r = w / h;
    return r >= 1.45 && r <= 2.05;
  }

  /** Which box of a card carries the line. boxes[0] is the cover image, the rest are its ancestors outward; each is
   * {w, h, pos, tag, r} (r: the bottom corner radius in px). The host is the outermost ancestor, in an unbroken run
   * from the image, that has the image's size (within 2 px) and is positioned, preferring one with rounded corners
   * (the line inherits them, so it stays inside the cover's corners). -1: none. */
  function pickHost(boxes) {
    if (!boxes.length) return -1;
    const img = boxes[0];
    let best = -1, round = -1;
    for (let i = 1; i < boxes.length; i++) {
      const b = boxes[i];
      if (Math.abs(b.w - img.w) > 2 || Math.abs(b.h - img.h) > 2) break;
      if (!b.pos || b.pos === 'static' || /^(?:IMG|PICTURE|VIDEO|SOURCE)$/.test(b.tag)) continue;
      best = i;
      if (b.r > 0) round = i;
    }
    return round >= 0 ? round : best;
  }

  /** The stylesheet: one rule per percent so the mark is data-btr-seen="42" and nothing is written inline. The line is
   * the host's ::after, or its ::before (data-btr-seen-via="before") when B 站 or another script already draws on ::after. */
  function sheet() {
    const rules = [];
    for (let p = 1; p <= 99; p++) rules.push(`[data-btr-seen="${p}"]{--btr-seen:${p}%}`);
    const line = 'content:\'\';position:absolute;inset:0;z-index:5;pointer-events:none;border-radius:inherit;' +
      'background:linear-gradient(var(--btr-seen-on),var(--btr-seen-on)) left bottom/var(--btr-seen) 3px no-repeat,linear-gradient(rgba(14,14,16,.5),rgba(14,14,16,.5)) left bottom/100% 3px no-repeat';
    const anim = 'animation:btr-seen-in .45s cubic-bezier(.2,.7,.2,1) both';
    return `[data-btr-seen]{isolation:isolate;--btr-seen-on:color-mix(in srgb,var(--sl-accent,var(--btr-page-tint,#fb7299)) 80%,#fff)}
[data-btr-seen="${DONE}"]{--btr-seen:100%;--btr-seen-on:color-mix(in srgb,var(--sl-accent,var(--btr-page-tint,#fb7299)) 56%,transparent)}
${rules.join('')}
[data-btr-seen]:not([data-btr-seen-via])::after,[data-btr-seen][data-btr-seen-via="before"]::before{${line}}
@media (prefers-reduced-motion:no-preference){@keyframes btr-seen-in{from{background-size:0 3px,100% 3px}}[data-btr-seen]:not([data-btr-seen-via])::after,[data-btr-seen][data-btr-seen-via="before"]::before{${anim}}}`;
  }

  const api = Object.freeze({KEY, TTL, PAGE_SIZE, MAX_PAGES, MAX_ENTRIES, DONE, bvidOf, loggedIn, userOf, entryOf, parsePage, pageUrl,
    toMap, cleanCache, stale, pending, level, levelOf, isCover, pickHost, sheet});
  root.__BTR_SEEN_CORE__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
