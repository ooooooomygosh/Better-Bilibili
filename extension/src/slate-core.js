/* BiliThrottle 场记 (Slate) — pure logic for the redesign: settings, which page this is, the numbers on a card,
 * which card leads a batch, chapter widths, and what slate-boot.js decides for the video page before its first frame.
 * No DOM, no chrome.*: loaded by content scripts and by node tests.
 */
(function (root) {
  'use strict';

  const defaults = Object.freeze({
    slateEnabled: true,     // the whole redesign; off = B 站's own look (plus whatever else is switched on)
    slateHero: true,        // first card of each batch spans 2×2 and shows why it leads
    slateSameTab: true,     // open videos from the homepage in this tab, so the cover can fly into the player
    slateMotion: true,      // entrances, the transition, colour coming in; the OS "reduce motion" setting always wins
    slateGlassPlayer: true, // the player's control bar as a floating glass strip (normal and wide screen only)
    slateLight: true,       // static wash from the 64 × 36 cover, never the decoded film
    slateLiveLight: false,  // opt in to bounded frame samples on lower-resolution streams
    slateImmersive: true,   // quiet surroundings after a pause in input, never over a focused control
    slateCinemaSize: 'auto', // proportion of the largest uncropped frame that fits the current viewport
    slatePalette: true      // "/" and Ctrl/⌘+K open the command palette
  });
  const BOOL = Object.keys(defaults).filter(key => typeof defaults[key] === 'boolean');

  function settings(raw) {
    const s = {...defaults};
    for (const k of BOOL) if (typeof raw?.[k] === 'boolean') s[k] = raw[k];
    if (['80', '90'].includes(raw?.slateCinemaSize)) s.slateCinemaSize = raw.slateCinemaSize;
    return s;
  }

  /** "home" | "watch" | "other" for a www.bilibili.com path (language prefix already removed). Only /video/ pages
   * use the studio controller. Playlist and episode players use the separate theatre stylesheet. */
  function page(path) {
    const p = String(path || '/');
    if (/^\/(?:index\.html)?$/.test(p)) return 'home';
    if (/^\/video\/(?:BV|av)/i.test(p)) return 'watch';
    return 'other';
  }

  /** The value written to <html data-btr-slate>: empty string = off. */
  function flag(s, kind) {
    if (!s.slateEnabled) return '';
    return [kind, s.slateHero ? 'hero' : '', s.slateMotion ? 'motion' : '', s.slateGlassPlayer ? 'glass' : ''].filter(Boolean).join(' ');
  }

  /** "77.8万" → 778000, "1.2亿" → 120000000, "8139" → 8139; anything else → NaN. */
  function count(text) {
    if (typeof text === 'number') return Number.isFinite(text) ? text : NaN;
    const m = String(text ?? '').replace(/[,\s]/g, '').match(/(\d+(?:\.\d+)?)(万|亿)?/);
    if (!m) return NaN;
    return Math.round(Number(m[1]) * (m[2] === '亿' ? 1e8 : m[2] === '万' ? 1e4 : 1));
  }

  /**
   * Whether a card's date text pins the upload time to the hour: "5小时前", "30分钟前", "昨天 15:02" do; a bare day
   * ("昨天", "前天", "3天前", "12月4日") can be off by most of a day, so a rate per hour read from it is not a fact.
   */
  function ageExact(text) {
    const s = String(text ?? '').replace(/^[·\s]+/, '').trim();
    return /^(?:刚刚|\d+\s*分钟前|\d+\s*小时前|昨天\s*\d{1,2}:\d{2})/.test(s);
  }

  /** Hours since publication from a card's date text ("5小时前", "昨天 15:02", "12月4日", "2024-03-02", "03-02"). */
  function ageHours(text, now = new Date()) {
    const s = String(text ?? '').replace(/^[·\s]+/, '').trim();
    let m;
    if (!s) return NaN;
    if (/^刚刚/.test(s)) return 0.1;
    if ((m = s.match(/^(\d+)\s*分钟前/))) return Number(m[1]) / 60;
    if ((m = s.match(/^(\d+)\s*小时前/))) return Number(m[1]);
    if ((m = s.match(/^(\d+)\s*天前/))) return Number(m[1]) * 24;
    const at = (y, mo, d, hh = 12, mm = 0) => Math.max(0.1, (now - new Date(y, mo - 1, d, hh, mm)) / 36e5);
    if ((m = s.match(/^昨天(?:\s*(\d{1,2}):(\d{2}))?/))) {
      const y = new Date(now); y.setDate(y.getDate() - 1);
      return at(y.getFullYear(), y.getMonth() + 1, y.getDate(), m[1] ? +m[1] : 12, m[2] ? +m[2] : 0);
    }
    if (/^前天/.test(s)) return 48;
    if ((m = s.match(/^(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})/))) return at(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[-月/](\d{1,2})/))) {
      const y = new Date(now.getFullYear(), +m[1] - 1, +m[2]) > now ? now.getFullYear() - 1 : now.getFullYear();
      return at(y, +m[1], +m[2]);
    }
    return NaN;
  }

  /** Hours since a unix timestamp in seconds. */
  const hoursSince = (pubdate, now = Date.now()) => pubdate > 0 ? Math.max(0.1, (now - pubdate * 1000) / 36e5) : NaN;

  function median(list) {
    const a = list.filter(Number.isFinite).sort((x, y) => x - y);
    if (!a.length) return NaN;
    const i = a.length >> 1;
    return a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2;
  }

  /**
   * Which card leads a batch. The most watched one if it is fresh and clearly ahead of the rest; otherwise the one
   * people are talking about right now: views per hour, danmaku per view and freshness, each against the batch.
   * cards: [{views, danmaku, hours, seconds?, skip?}] → {index, why: 'views'|'topic'|'', score[]}; index -1 = none.
   */
  function pickHero(cards, opts = {}) {
    const fresh = opts.freshHours ?? 72, ahead = opts.ahead ?? 3, min = opts.min ?? 3;
    const ok = cards.map(c => !!c && !c.skip && Number.isFinite(c.views) && c.views >= 2000 &&
      Number.isFinite(c.hours) && !(c.seconds > 0 && c.seconds < 60));
    const idx = cards.map((_, i) => i).filter(i => ok[i]);
    if (idx.length < min) return {index: -1, why: '', score: []};
    // A card whose age is only known to the day (c.exact === false) neither wins nor loses on speed.
    const vel = c => Math.log10(c.views / (c.hours + 2));
    const dens = c => ((Number.isFinite(c.danmaku) ? c.danmaku : 0) + 20) / (c.views + 5000);
    const mVel = median(idx.filter(i => cards[i].exact !== false).map(i => vel(cards[i]))), mDens = median(idx.map(i => dens(cards[i])));
    const mViews = median(idx.map(i => cards[i].views));
    const speed = c => c.exact === false || !Number.isFinite(mVel) ? 0 : vel(c) - mVel;
    const score = cards.map((c, i) => ok[i]
      ? speed(c) + 0.5 * Math.log2(dens(c) / mDens) + 0.5 * Math.exp(-c.hours / 48) + (Number(opts.bonus?.[i]) || 0)
      : -Infinity);
    const top = idx.reduce((a, b) => cards[b].views > cards[a].views ? b : a);
    if (cards[top].hours <= fresh && cards[top].views >= ahead * mViews) return {index: top, why: 'views', score};
    const best = idx.reduce((a, b) => score[b] > score[a] ? b : a);
    return {index: best, why: 'topic', score};
  }

  /** How the lead card compares with its batch, for the three readouts under its title. */
  function heroFacts(cards, index) {
    const c = cards[index];
    if (!c || !Number.isFinite(c.views) || !Number.isFinite(c.hours)) return null;
    const live = cards.filter(x => x && !x.skip && Number.isFinite(x.views) && Number.isFinite(x.hours));
    const perHour = x => x.views / Math.max(1, x.hours);
    const dens = x => (Number.isFinite(x.danmaku) ? x.danmaku : 0) / Math.max(1, x.views);
    const md = median(live.map(dens));
    return {perHour: perHour(c), speedRank: 1 + live.filter(x => perHour(x) > perHour(c)).length,
      density: md > 0 ? dens(c) / md : NaN, hours: c.hours, views: c.views};
  }

  /** "15.6万" style for readouts; returns [number, unit]. */
  function short(n) {
    if (!Number.isFinite(n)) return ['—', ''];
    if (n >= 1e8) return [(n / 1e8).toFixed(n >= 1e9 ? 0 : 1).replace(/\.0$/, ''), '亿'];
    if (n >= 1e4) return [(n / 1e4).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, ''), '万'];
    return [String(Math.round(n)), ''];
  }

  /** "1小时" / "5天" / "3周" from hours. */
  function ago(hours) {
    if (!Number.isFinite(hours)) return ['—', ''];
    if (hours < 1) return [String(Math.max(1, Math.round(hours * 60))), '分钟'];
    if (hours < 48) return [String(Math.round(hours)), '小时'];
    if (hours < 24 * 14) return [String(Math.round(hours / 24)), '天'];
    return [String(Math.round(hours / 168)), '周'];
  }

  /** Cards to show so that every row is full: columns × rows, minus the three extra cells a 2×2 lead takes. */
  const batchSize = (columns, rows, hero = true) => Math.max(1, columns * rows - (hero ? 3 : 0));

  /**
   * Chapter strip: [{from, title}] (seconds) + duration → [{from, to, title, share, state}] where share sums to 1
   * and state is 'done' | 'on' | '' for the playhead at `now`.
   */
  function chapters(list, duration, now = -1) {
    const d = Number(duration);
    if (!Array.isArray(list) || !(d > 0)) return [];
    const sorted = list.map(c => ({from: Math.max(0, Number(c.from) || 0), title: String(c.title || '').trim()}))
      .filter(c => c.from < d && c.title).sort((a, b) => a.from - b.from)
      .filter((c, i, a) => i === 0 || c.from > a[i - 1].from);
    if (!sorted.length) return [];
    if (sorted[0].from > 0) sorted.unshift({from: 0, title: '开头'});
    return sorted.map((c, i) => {
      const to = i + 1 < sorted.length ? sorted[i + 1].from : d;
      const state = now < 0 ? '' : now >= to ? 'done' : now >= c.from ? 'on' : '';
      return {from: c.from, to, title: c.title, share: (to - c.from) / d, state, progress: state === 'on' ? (now - c.from) / (to - c.from) : state === 'done' ? 1 : 0};
    });
  }

  /** 125 → "02:05", 3725 → "1:02:05". */
  function clock(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, r = s % 60;
    const pad = n => String(n).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  /**
   * What the video page's back button does: 'back' when the entry before this one is a B 站 page (the Navigation API
   * lists same-origin entries only), else 'home'. Without the Navigation API: back when there is history and the
   * page was reached from this origin.
   * {prev: boolean|undefined, length, referrer, origin}
   */
  function backAction(o) {
    if (typeof o?.prev === 'boolean') return o.prev ? 'back' : 'home';
    let same = false;
    try { same = !!o?.referrer && new URL(o.referrer).origin === o.origin; } catch (_) {}
    return (o?.length || 0) > 1 && same ? 'back' : 'home';
  }

  /**
   * Fit a picture laid out at `from` over the box `to` without stretching it: one scale that covers the box, centred,
   * and an inset (in the picture's own pixels, before the scale) that clips it to the box with corners of `radius`.
   * → {k, x, y, clip}: transform translate(x, y) scale(k) with transform-origin 0 0.
   */
  function fitCover(from, to, radius = 0) {
    if (!(from?.width > 0 && from?.height > 0 && to?.width > 0 && to?.height > 0)) return null;
    const k = Math.max(to.width / from.width, to.height / from.height);
    const x = to.left - from.left + (to.width - k * from.width) / 2, y = to.top - from.top + (to.height - k * from.height) / 2;
    const dx = Math.max(0, (from.width - to.width / k) / 2), dy = Math.max(0, (from.height - to.height / k) / 2);
    return {k, x, y, clip: {top: dy, right: dx, bottom: dy, left: dx, radius: radius / k}};
  }

  /**
   * The held cover's travel from its card to the player, as two keyframes for element.animate (transform-origin 0 0,
   * so the compositor runs it). The copy is laid out at the player's box `to` ({left, top, width, height}) for the whole
   * flight and starts scaled down onto the pressed card (the box `at` = {l, t, w, h}, shrunk by `from` about its
   * centre): it is drawn at full size and scaled down, never a card-sized picture blown up, so it stays sharp in the air
   * and the page Chrome captures for the transition holds it at the player's size. The card's corners (rc) are
   * counter-scaled at the start and the player's (rp) are plain at the end, where the transform is gone. strip: the
   * loading strip's counter-scale, so it stays 3px tall. null when a box is empty.
   */
  function travel(at, to, {from = 1, rc = 12, rp = 18} = {}) {
    if (!(at?.w > 0 && at?.h > 0 && to?.width > 0 && to?.height > 0)) return null;
    const f = Math.min(1, Math.max(.9, Number(from) || 1)), n = v => Math.round(v * 1e3) / 1e3;
    // A scale error is magnified by the player's full width. Retain subpixel
    // precision at 4K while lengths in CSS pixels still use three decimals.
    const ratio = v => Math.round(v * 1e6) / 1e6;
    const sx = at.w * f / to.width, sy = at.h * f / to.height;
    const x = at.l + at.w * (1 - f) / 2 - to.left, y = at.t + at.h * (1 - f) / 2 - to.top;
    return {
      frames: [
        {transformOrigin: '0 0', transform: `translate(${n(x)}px,${n(y)}px) scale(${ratio(sx)},${ratio(sy)})`, borderRadius: `${n(rc / sx)}px / ${n(rc / sy)}px`},
        {transformOrigin: '0 0', transform: 'none', borderRadius: `${n(rp)}px`, boxShadow: '0 24px 64px -24px rgba(0,0,0,.5)'}
      ],
      strip: [{transform: `scaleY(${ratio(1 / sy)})`}, {transform: 'none'}]
    };
  }

  /* ---------- the video page before slate-watch.js: what slate-boot.js decides at document_start ---------- */

  /**
   * The UP主's chapters slate-early.js wrote (<html data-btr-sl-vp>, key "<bvid>:<cid>") for the video at `id` (BV… or
   * av…): [{from, content}] ([] = the video has none), or null while they are not known for this video.
   */
  function vpFor(value, key, id) {
    if (value == null || !key) return null;
    const bvid = String(key).split(':')[0];
    if (/^BV/i.test(String(id || '')) && bvid !== id) return null;
    let list;
    try { list = JSON.parse(value); } catch (_) { return null; }
    if (!Array.isArray(list)) return null;
    return list.filter(p => p && Number.isFinite(p.from) && typeof p.content === 'string' && p.content);
  }

  /**
   * How long slate-boot.js still waits for the UP主's chapters before it decides 「脉络」 without them, in ms (0: decide
   * now). The rail is not drawn while it waits, so waiting costs a later first sight of the rail; deciding too early
   * costs the chapters themselves, because once the rail is on screen a late answer never grows the block (they stay on
   * the player's progress bar for this view, and the next view decides at once from the chapter index). On cold loads
   * B 站's player asks for them 1.5 to 4 seconds in, usually before Vue has hydrated, now and then up to 1.5 seconds
   * after it (measured 2026-12: +0.6s logged in, +1.4s logged out).
   *   known       the chapters of the part on screen are known ([] counts: it has none)
   *   waited      ms since the document's response (its own first video) or since the move to this one
   *   pending     a player API request is on its way (slate-early.js, <html data-btr-sl-vp-pending>): its answer is waited for
   *   ended       first video only: a request was seen and has ended without an answer for this page (an error, a
   *               failed request): no answer is coming
   *   first       the document's own first video; else a move inside the page (B 站 asks ahead there: VP_WAIT)
   *   hydratedFor ms since <html data-btr-hydrated> was seen, -1 before: on the first video the wait then ends at
   *               hydration + VP_GRACE, or the first request + VP_ASK when that is later (pending or not)
   * Never past VP_LAST from the response on the first video (a hard cap: the rail must be seen), VP_CAP from a move.
   */
  /* Once Vue has hydrated on the first video, the rail has waited long enough: VP_GRACE after hydration, or VP_ASK after
   * the player's request went out when that is later (its answer usually comes 0.3–1.5s after it is sent); before
   * hydration, VP_ASK after the request. Measured
   * 2026-12 on real loads: the rail stood blank 0.8s on a typical cold load and 4.5s with a slow player API, while the
   * left column was painted; this bounds the wait to about 1.5s after hydration. */
  const VP_WAIT = 2400, VP_CAP = 5000, VP_GRACE = 1500, VP_ASK = 2000, VP_LAST = 6000;
  /**
   *   askedFor    first video: ms since the first player API request for this page went out, -1 when none was seen
   * The first video's `waited` counts from the document's response (responseStart, or the activation of a prerendered
   * page), not from the navigation: a slow server must not use up the wait before the page exists.
   */
  function outlineWait({known = false, waited = 0, pending = false, ended = false, first = false, hydratedFor = -1, askedFor = -1} = {}) {
    if (known) return 0;
    const left = (first ? VP_LAST : VP_CAP) - waited;
    if (!(left > 0)) return 0;
    if (!first) return pending ? left : Math.max(0, Math.min(left, VP_WAIT - waited));
    if (ended && !pending) return 0;
    // Before Vue has hydrated, a request that went out VP_ASK ago has had its usual time to answer: the rail is not
    // held for a late hydration as well (a cold load stood blank 3.3s with hydration at 4.1s, 2026-12).
    if (hydratedFor < 0) return askedFor >= 0 ? Math.max(0, Math.min(left, VP_ASK - askedFor)) : left;
    const grace = Math.max(VP_GRACE - hydratedFor, askedFor >= 0 ? VP_ASK - askedFor : -Infinity);
    return Math.max(0, Math.min(left, grace));
  }

  /**
   * Whether the chapter index takes a new count for a part (slate-boot.js remember), and the mark kept for the next
   * view. A part once seen with chapters (had ≥ 2) is not marked as having none on a single answer: B 站 now and then
   * answers the player API without view_points (seen 2026-12: a chapter video decided 「none」 at document_start once
   * after such an answer). Only the same cid answering without chapters on two views in a row takes the count down.
   *   had     the index's count for the part (null: not known)   n: the new answer's count
   *   cid     the answer's cid    marked: the cid marked on an earlier view, or null
   * → {write: boolean, mark: cid to keep | null (clear)}
   */
  function vpLearn({had = null, n = 0, cid = '', marked = null} = {}) {
    if (!(had >= 2) || n >= 2) return {write: true, mark: null};
    if (cid && marked === cid) return {write: true, mark: null};
    return {write: false, mark: cid || null};
  }
  /** The marks themselves (localStorage btr-slate-vp-drop): {<vpKey>: cid}, a few at most. */
  const VP_MARKS_MAX = 20;
  function vpMarks(raw) {
    const m = parseMap(raw), out = {};
    for (const [k, v] of Object.entries(m)) if (typeof v === 'string' && v.length <= 24) out[k] = v;
    return out;
  }
  /** → the marks' new JSON ('{}' when none is left), or null when nothing changes. The newest mark goes last. */
  function vpMarkSet(marks, key, mark) {
    const had = Object.hasOwn(marks, key) ? marks[key] : null;
    if (!key || had === (mark ?? null)) return null;
    const m = {...marks};
    delete m[key];
    if (mark) m[key] = String(mark);
    const keys = Object.keys(m);
    for (const k of keys.slice(0, Math.max(0, keys.length - VP_MARKS_MAX))) delete m[k];
    return JSON.stringify(m);
  }

  /**
   * Once 「脉络」 is on screen for a page, which decision stands when a new one comes (the chapters arrived late, the
   * index or the AI flag changed): nothing on the rail may move that the reader did not ask for.
   *   prev   the decision shown ({kind, height}) or null; next: the new one
   *   shown  whether the rail has been drawn with prev for this very page (a move to another page decides afresh)
   * → 'next' (take it) or 'prev' (keep what is shown). Taken: anything before the rail is drawn; the same kind and
   * height (the player's answer confirming chapters drawn from the index, now with its own titles); an AI outline where
   * the UP主 has none (the reader just made one from the AI panel). Kept: everything else, chapters that came too late
   * above all, and chapters the UP主 changed since the index kept them (a different count would no longer fit the
   * block drawn for the old one: those show from the next view on).
   */
  function outlineKeep(prev, next, shown) {
    if (!prev || !next || !shown) return 'next';
    if (prev.kind === next.kind && prev.height === next.height) return 'next';
    if (next.kind === 'ai' && prev.kind !== 'up') return 'next';
    return 'prev';
  }

  /**
   * The chapter titles kept beside the chapter index (slate-boot.js; the counts themselves are
   * slate-outline-core remember/recall, localStorage btr-slate-vp-idx): {<key>: [[from, content], …]} for the newest
   * VP_ROWS_MAX parts that have two chapters or more (localStorage btr-slate-vp-rows), newest last, and never more than
   * VP_ROWS_CHARS of JSON however long their titles are. A part opened again whose titles are here is decided and drawn
   * before its player has asked. key: vpKey(id, p).
   */
  const VP_ROWS_MAX = 400, VP_ROWS_CHARS = 200000;
  /** "BV…" for the first part, "BV…/p3" for another; '' without a video. */
  const vpKey = (id, p) => !id ? '' : !p || String(p) === '1' ? String(id) : `${id}/p${p}`;
  /**
   * Chapters read ahead (slate-boot.js readAhead): the player API's answer for a part the reader is about to open,
   * asked on a card's hover or press, so the page it opens decides 「脉络」 at once instead of waiting for its own
   * player to ask (about 0.9s after the video plays). localStorage btr-slate-vp-pre: {<vpKey>: [savedAt, [[from,
   * content], …]]}, the newest VP_PRE_MAX, newest last, each good for VP_PRE_TTL. The answer is trimmed as
   * slate-early.js viewPoints trims B 站's own.
   */
  const VP_PRE_MAX = 12, VP_PRE_TTL = 20 * 60 * 1000, VP_PRE_ROWS = 60, VP_PRE_TEXT = 60;
  /** {bvid, cid, page, vp} from a player API answer, or null when it is not a good one. */
  function vpPrePoints(payload) {
    const d = payload && payload.code === 0 ? payload.data : null;
    if (!d || typeof d !== 'object') return null;
    const list = Array.isArray(d.view_points) ? d.view_points : [];
    const vp = list.map(p => ({from: Math.max(0, Math.round(Number(p?.from))), content: String(p?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, VP_PRE_TEXT)}))
      .filter(p => Number.isFinite(p.from) && p.content).sort((a, b) => a.from - b.from).slice(0, VP_PRE_ROWS);
    const page = Number(d.page_no);
    return {bvid: String(d.bvid || ''), cid: d.cid != null ? String(d.cid) : '', page: Number.isInteger(page) && page > 0 ? page : 0, vp};
  }
  /** → the store's new JSON with this part's chapters newest, stale and surplus ones dropped. */
  function vpPreKeep(raw, key, vp, now) {
    const m = parseMap(raw), out = {};
    for (const [k, v] of Object.entries(m)) if (k !== key && Array.isArray(v) && now - Number(v[0]) < VP_PRE_TTL) out[k] = v;
    if (key && Array.isArray(vp)) out[key] = [now, vp.map(p => [p.from, p.content])];
    const keys = Object.keys(out);
    for (const k of keys.slice(0, Math.max(0, keys.length - VP_PRE_MAX))) delete out[k];
    return JSON.stringify(out);
  }
  /** What was read ahead for a part, as the player would say it ([] for no chapters), or null (none, or stale). */
  function vpPreRecall(raw, key, now) {
    const m = parseMap(raw), v = key && Object.hasOwn(m, key) ? m[key] : null;
    if (!Array.isArray(v) || !Array.isArray(v[1]) || !(now - Number(v[0]) < VP_PRE_TTL) || Number(v[0]) > now + 60000) return null;
    return v[1].filter(r => Array.isArray(r) && Number.isFinite(r[0]) && typeof r[1] === 'string' && r[1]).map(([from, content]) => ({from, content}));
  }
  function parseMap(raw) {
    try { const m = JSON.parse(raw || '{}'); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; } catch (_) { return {}; }
  }
  /** → the new titles JSON for a part with two or more chapters ([{from, content}]), null when nothing changes. */
  function vpRowsRemember(raw, key, vp, {max = VP_ROWS_MAX, chars = VP_ROWS_CHARS} = {}) {
    if (!key || !Array.isArray(vp) || vp.length < 2) return null;
    const rows = vp.map(p => [p.from, p.content]), m = parseMap(raw), keys = Object.keys(m);
    if (keys[keys.length - 1] === key && JSON.stringify(m[key]) === JSON.stringify(rows)) return null;
    delete m[key];
    m[key] = rows;
    // The part just read goes to the newest end; the oldest go first, by count and then by size.
    const order = Object.keys(m);
    for (const k of order.slice(0, Math.max(0, order.length - max))) delete m[k];
    let out = JSON.stringify(m);
    for (const k of Object.keys(m)) {
      if (out.length <= chars || k === key) break;
      delete m[k];
      out = JSON.stringify(m);
    }
    return out;
  }
  /** The titles kept for a part as [{from, content}], or null. */
  function vpRowsRecall(raw, key) {
    const m = parseMap(raw), rows = key && Object.hasOwn(m, key) ? m[key] : null;
    if (!Array.isArray(rows)) return null;
    const vp = rows.filter(r => Array.isArray(r) && Number.isFinite(r[0]) && typeof r[1] === 'string' && r[1]).map(([from, content]) => ({from, content}));
    return vp.length >= 2 ? vp : null;
  }

  /**
   * What the chapter index foretells of a part, as the player API would say it: [] when it had fewer than two chapters
   * (n, slate-outline-core recall), its kept titles (rows, vpRowsRecall) when they still count n rows (count:
   * slate-outline-core vpCount), else null. A count without its titles foretells nothing: an 「up」 block with nothing
   * to draw would be revealed, and would stay empty if the player never answers on that view.
   */
  function vpForetell(n, rows, count) {
    if (!Number.isInteger(n) || n < 0) return null;
    if (n < 2) return [];
    return Array.isArray(rows) && typeof count === 'function' && count(rows) === n ? rows : null;
  }

  /**
   * When slate-boot.js stops waiting for <html data-btr-sl-railready> (slate-watch.js: everything it draws into the rail
   * is final) and sets it itself, so the rail held by slate.css is never kept from the reader by a script that failed.
   * slate-watch.js runs at document_idle and needs studio.js to have taken over from the early layout, so the limit
   * counts from both the decision and the end of parsing:
   *   decidedAt  performance.now() when 「脉络」 was decided for this page
   *   loadedAt   performance.now() at DOMContentLoaded, -1 while the page is still being parsed
   * → the performance.now() to give up at, or -1: wait for DOMContentLoaded first (slate-watch.js has not run yet).
   */
  const RAIL_READY_AFTER_DECISION = 1200, RAIL_READY_AFTER_LOAD = 2500;
  function railReadyAt({decidedAt = 0, loadedAt = -1} = {}) {
    if (!(loadedAt >= 0)) return -1;
    return Math.max(decidedAt + RAIL_READY_AFTER_DECISION, loadedAt + RAIL_READY_AFTER_LOAD);
  }

  /**
   * The capsule's face (slate-boot.js): where the full header's brand, entry icons and avatar sit once B 站 has mounted
   * it, remembered (localStorage btr-slate-dock-face) and drawn from the first frame of the next video page until B 站's
   * own come in on top. Kept as plain data and checked again when read: shapes only, no links, styles, handlers or
   * references, so nothing from the page's storage can become anything but an icon.
   *   svgData(node) → [tag, {attr: value}, [children]] for an SVG icon, or null
   *   faceParts(raw) → [{k: glyph|text|svg|avatar|login|search|dot|key|rule, x, y, w, h, t?, svg?, src?}], px from the
   *   capsule's top left corner. search: the field's well, t its placeholder. dot: an unread mark on an entry, t its
   *   count when B 站 printed one (faceCount). avatar:
   *   src is the public face picture (https, B 站's image host, /bfs/face/ only), else an empty circle. key: the
   *   palette's keycap in the well (t: its label). rule: the hairline between the well and the entries. The field's
   *   magnifier is an svg part like the entry icons, so it is drawn at B 站's own size and stroke.
   *   faceSrc(url) → whether an avatar picture may be kept
   *   faceCount(text) → whether an unread mark's text is a count to keep (1–999, 99+)
   *   faceKeep(prev, next) → next, keeping prev's placeholder when next was measured before B 站 had filled one in
   */
  const FACE_TAGS = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon']);
  const FACE_ATTRS = new Set(['viewBox', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'points', 'fill', 'fill-rule',
    'clip-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'transform', 'opacity', 'fill-opacity', 'stroke-opacity']);
  const FACE_KINDS = ['glyph', 'text', 'svg', 'avatar', 'login', 'search', 'dot', 'key', 'rule'];
  /* The avatar is the account's public face picture on B 站's image host (what the header itself shows to anyone who
   * opens the profile); nothing else is ever kept or loaded from the snapshot. */
  const FACE_SRC = /^https:\/\/i[0-9]\.hdslb\.com\/bfs\/face\/[\w./-]+?(?:@[\w.!-]+)?$/;
  const faceSrc = v => typeof v === 'string' && v.length <= 300 && FACE_SRC.test(v);
  // Words: a short label (首页, 登录) or the search field's placeholder (B 站 puts a trending search there); on an
  // unread mark, its count as B 站 printed it (digits, 99+), nothing else.
  const FACE_COUNT = /^\d{1,3}\+?$/;
  const faceCount = t => typeof t === 'string' && FACE_COUNT.test(t);
  const faceText = (k, t) => t === undefined || (typeof t === 'string' && (k === 'dot' ? faceCount(t) : t.length <= (k === 'search' ? 40 : 8) && !/[<>]/.test(t)));
  const faceValue = (k, v) => FACE_ATTRS.has(k) && typeof v === 'string' && v.length <= 4000 && !/url\(|javascript:|[<>]/i.test(v);
  function svgData(node, depth = 0) {
    const tag = String(node?.localName || node?.tagName || '').toLowerCase();
    if (!FACE_TAGS.has(tag) || depth > 6) return null;
    const attrs = {};
    for (const a of node.attributes || []) if (faceValue(a.name, String(a.value))) attrs[a.name] = String(a.value);
    const kids = [];
    for (const c of node.children || []) { const k = svgData(c, depth + 1); if (k) kids.push(k); }
    return [tag, attrs, kids];
  }
  function faceSvgOk(svg, depth = 0) {
    return Array.isArray(svg) && svg.length === 3 && FACE_TAGS.has(svg[0]) && depth <= 6 && !!svg[1] && typeof svg[1] === 'object' && !Array.isArray(svg[1]) &&
      Object.entries(svg[1]).every(([k, v]) => faceValue(k, v)) && Array.isArray(svg[2]) && svg[2].every(c => faceSvgOk(c, depth + 1));
  }
  function faceParts(raw) {
    let list;
    try { list = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw; } catch (_) { return []; }
    if (!Array.isArray(list)) return [];
    const num = v => Number.isFinite(v) && Math.abs(v) < 4000;
    return list.filter(p => p && typeof p === 'object' && FACE_KINDS.includes(p.k) && ['x', 'y', 'w', 'h'].every(k => num(p[k])) && p.w > 0 && p.h > 0 &&
      (p.k !== 'svg' || (faceSvgOk(p.svg) && p.svg[0] === 'svg')) && faceText(p.k, p.t) && (p.src === undefined || (p.k === 'avatar' && faceSrc(p.src)))).slice(0, 24);
  }
  /* The header is measured once it is complete, which can be before B 站 has asked for its trending search (the field's
   * placeholder came 1.4–4.8s later, 2026-12): a snapshot taken then would forget the placeholder, and the next page
   * would draw an empty well. The last one known is kept until a new one is measured. */
  function faceKeep(prev, next) {
    const p = faceParts(prev), n = faceParts(next);
    const was = p.find(x => x.k === 'search')?.t, i = n.findIndex(x => x.k === 'search');
    if (!was || i < 0 || n[i].t) return n;
    n[i] = {...n[i], t: was};
    return n;
  }

  /**
   * A sharper picture of a video's cover for a box `px` device pixels wide: B 站's image service scales its covers to
   * any size (…/bfs/archive/<file>@<w>w_<h>h_1c.webp). The homepage card's 672px copy is what flies; once the video
   * page is drawn the poster swaps to this one in place. Only covers on B 站's image host; '' otherwise, or when the
   * card's own copy is already at least as wide.
   */
  const COVER = /^(?:https?:)?\/\/i[0-9]\.hdslb\.com\/bfs\/archive\/[\w./-]+?\.(?:jpe?g|png|webp|avif)(?=@|$)/i;
  function coverAt(url, px, have = 672) {
    const base = COVER.exec(String(url || ''))?.[0];
    if (!base || !(px > 0)) return '';
    const w = Math.min(1600, Math.ceil(px / 80) * 80);
    if (w <= have) return '';
    return `${base.startsWith('//') ? 'https:' + base : base}@${w}w_${Math.round(w * 9 / 16)}h_1c.webp`;
  }

  /** This video's entry in the AI outline index (localStorage btr-slate-outline-idx, slate-watch.js), or null. */
  function outlineEntry(raw, bvid) {
    if (!bvid || !raw) return null;
    let idx;
    try { idx = JSON.parse(raw); } catch (_) { return null; }
    const e = idx && typeof idx === 'object' && Object.hasOwn(idx, bvid) ? idx[bvid] : null;
    return e && typeof e === 'object' && Number.isFinite(e.n) ? e : null;
  }

  /** The rail's tabs (slate-watch.js): 选集, 接下来, 速览, 弹幕. A remembered tab (sessionStorage) is one of them, or ''
   * (none: 选集 or 接下来 applies). The 工作台 tab ('work') is gone; a tab remembered from before reads as none. */
  const RAIL_TABS = Object.freeze(['pod', 'next', 'brief', 'danmaku']);
  const memTab = v => RAIL_TABS.includes(String(v ?? '')) ? String(v) : '';

  /* ---------- the loading state (slate-boot.js: blanks for what is not the picture) ---------- */

  /**
   * Which list the rail's blank draws, from the remembered tab for this kind of video and whether the rail's server text
   * holds a list of two or more (选集): 'pod' (a collection's rows under its header), 'next' (接下来: cover wells) or
   * 'rows' (速览 / 弹幕: plain rows). pod: true / false when known, null before the rail is parsed. '' = not known yet
   * (a remembered tab does not say which of the two defaults applies, so the first frame waits for the rail's text).
   */
  function blankKind({tab = '', pod = null} = {}) {
    const t = RAIL_TABS.includes(tab) ? tab : '';
    if (t === 'brief' || t === 'danmaku') return 'rows';
    if (t === 'next') return 'next';
    if (t === 'pod') return pod === false ? 'next' : 'pod';
    if (pod === null) return '';
    return pod ? 'pod' : 'next';
  }

  /**
   * Where the homepage's sheet lays its marks: the danmaku bar under the player's box `dest` {left, top, width, height}, the
   * clicked card's title under the bar, the rail beside the player down to the window's foot. Numbers from the studio
   * layout (studio-core geometry): bar = the strip under the picture, gap = between the columns, rail = the rail's width,
   * side = 'left' | 'right' (the reader's side for the rail), vh = the window's height. null without a destination.
   */
  function sheetBoxes({dest, bar, gap, rail, side = 'left', vh} = {}) {
    if (!(dest?.width > 0 && dest?.height > 0 && bar > 0 && rail > 0 && vh > 0)) return null;
    const sendTop = dest.top + dest.height;
    return {
      send: {left: dest.left, top: sendTop, width: dest.width, height: bar},
      title: {left: dest.left, top: sendTop + bar + 32, width: dest.width},
      rail: {left: side === 'right' ? dest.left - gap - rail : dest.left + dest.width + gap, top: dest.top, width: rail, height: Math.max(0, vh - dest.top - 16)}
    };
  }

  /**
   * The narrowest player (= the toolbar row) on which the UP card is expected to fit onto the byline. slate-watch.js
   * measures the real room (slate-watch-core bylineRoom: row − its buttons − 24 ≥ the card's minimum) and takes the
   * attribute off when it does not fit; this only decides the first frame. Measured 2026-12 on eight videos: the
   * buttons take 450–640px and the card 260–370px; at 974px every one fitted, at 814px none. The toolbar's right group
   * is a fixed 172px slot (slate-watch.css: B 站's late icons fill it without moving the like group), 44px more than
   * the 128px these were measured with, hence 920 + 44.
   */
  const BYLINE_MIN_PLAYER = 964;
  /** Whether <html data-btr-sl-byline> is set before the first frame. */
  function bylineEarly({anchors = false, player = 0, hidden = []} = {}) {
    const h = new Set(hidden || []);
    return !!anchors && player >= BYLINE_MIN_PLAYER && !h.has('up') && !h.has('toolbar');
  }

  /** Pixels (RGBA) -> {c, h} in OKLCH: chroma-weighted mean of the mid-lit pixels, chroma clamped .06-.16; null for a grey cover. */
  function accentOf(px) {
    const lin = v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
    let a = 0, b = 0, w = 0;
    for (let i = 0; i < px.length; i += 4) {
      const r = lin(px[i]), g = lin(px[i + 1]), bl = lin(px[i + 2]);
      const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * bl), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * bl), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * bl);
      const L = .2104542553 * l + .793617785 * m - .0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, B = .0259040371 * l + .7827717662 * m - .808675766 * s;
      const C = Math.hypot(A, B);
      if (L < .18 || L > .95 || C < .03) continue;
      const k = C * (1 - Math.abs(L - .62));
      a += A * k; b += B * k; w += k;
    }
    if (w <= 0) return null;
    const c = Math.hypot(a / w, b / w);
    if (c < .025) return null;
    return {c: Math.max(.06, Math.min(.16, c * 1.2)), h: (Math.atan2(b / w, a / w) * 180 / Math.PI + 360) % 360};
  }
  /* The cover's colours per video ({c, h} x3: whole, right half, left half), kept in localStorage (the last 80) so the
   * video page paints them on its first frame: from the homepage's hover (slate-boot.js) or the last visit (slate-watch.js).
   * ambPalette turns them into the five --sl-amb-* values for a theme, with the same lightness clamps as the cover path. */
  const AMB = 'btr-amb', AMB_MAX = 80, bvOf = s => (/\/video\/(BV\w{10})/.exec(s || '') || [])[1] || '';
  const ch = a => a ? [Math.round(a.c * 1000) / 1000, Math.round(a.h)] : 0;
  // Thumbnail encoders can tint the same cover slightly differently.
  // Compare the chroma vectors at fixed lightness, including hue wrap.
  function closeTint(a, b) {
    if (!a || !b) return a === b;
    if (!Array.isArray(b) || b.length !== 2 || !b.every(Number.isFinite) || b[0] < 0) return false;
    const angle = (a[1] - b[1]) * Math.PI / 180;
    return (a[0] - b[0]) ** 2 + 2 * a[0] * b[0] * (1 - Math.cos(angle)) < .008 ** 2;
  }
  function ambRemember(where, a, r, l) {
    const id = bvOf(where);
    const colours = a && [ch(a), ch(r), ch(l)];
    if (!id) return colours;
    try {
      const m = JSON.parse(localStorage.getItem(AMB) || '{}');
      const old = m[id];
      if (!colours) {
        if (old) { delete m[id]; localStorage.setItem(AMB, JSON.stringify(m)); }
        return null;
      }
      if (Array.isArray(old) && colours.every((tone, i) => closeTint(tone, old[i]))) return old;
      delete m[id]; m[id] = colours;
      const keys = Object.keys(m); for (let k = 0; k < keys.length - AMB_MAX; k++) delete m[keys[k]];
      localStorage.setItem(AMB, JSON.stringify(m));
    } catch (_) {}
    return colours;
  }
  function ambRecall(where) { try { return JSON.parse(localStorage.getItem(AMB) || '{}')[bvOf(where)] || null; } catch (_) { return null; } }
  function ambPalette(e, dark) {
    if (!e || !e[0]) return null;
    const ok = (x, L) => 'oklch(' + L + ' ' + x[0] + ' ' + x[1] + ')', a = e[0];
    return {'--sl-amb-accent': ok(a, dark ? .74 : .64), '--sl-amb-ink': ok([Math.min(a[0], .14), a[1]], dark ? .8 : .48),
      '--sl-amb-c1': ok(a, .7), '--sl-amb-c2': ok(e[1] || a, .72), '--sl-amb-c3': ok(e[2] || a, .66)};
  }
  const api = Object.freeze({defaults, settings, page, flag, count, ageExact, ageHours, hoursSince, median, pickHero, heroFacts, short, ago, batchSize, chapters, clock,
    backAction, fitCover, travel, vpFor, VP_WAIT, VP_CAP, VP_GRACE, VP_ASK, VP_LAST, outlineWait, vpLearn, vpMarks, vpMarkSet, outlineKeep, VP_ROWS_MAX, VP_ROWS_CHARS, vpKey, VP_PRE_MAX, VP_PRE_TTL, vpPrePoints, vpPreKeep, vpPreRecall,
    vpRowsRemember, vpForetell, vpRowsRecall, RAIL_READY_AFTER_DECISION, RAIL_READY_AFTER_LOAD, railReadyAt, svgData, faceParts, faceSrc, faceCount, faceKeep, coverAt, outlineEntry, RAIL_TABS, memTab, accentOf, ambRemember, ambRecall, ambPalette, bvOf, blankKind, sheetBoxes, BYLINE_MIN_PLAYER, bylineEarly});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.__BTR_SLATE_CORE__ = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
