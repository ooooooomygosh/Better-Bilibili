/* BiliThrottle 场记 (Slate) — 「脉络」, the video's outline at the top of the rail: the pure part. No DOM, no chrome.*:
 * loaded by slate-boot.js (document_start), slate-watch.js (document_idle) and the node tests.
 *
 * The block holds the UP主's own chapters (B 站's view_points, read off its player API by slate-early.js), else an AI
 * outline already made for this video (cached on this computer), else, while AI is set up, a one-line offer to make
 * one; or nothing at all. Its height has to be known before the rail is drawn, so every row type has a fixed height
 * and plan() turns what is known into the block's kind and exact height: slate-boot.js reserves that height from the
 * first frame and slate-watch.js draws into it with the same plan. AI never runs by itself: the offer runs it on a
 * click only, and the result is cached, so the next visit shows it at once.
 *
 * The outline index (localStorage btr-slate-outline-idx, written by slate-watch.js from the AI cache) lets the plan be
 * made synchronously at document_start: {<bvid>: {n, notes, t}} — how many rows the cached outline has (after
 * normalise()), how many of them carry a note, and when it was last made or used. The chapter index (localStorage
 * btr-slate-vp-idx, written by slate-boot.js whenever the player API's chapters are captured) does the same for the
 * UP主's chapters on a later visit: {<page>: n}, n rows after normalise() (0 = none), newest 400.
 *
 * The block never takes more than a fixed share of the rail's first screen: on a window shorter than 1000px it lists
 * fewer rows. The window height is the one known at document_start (slate-boot.js passes it and slate-watch.js draws
 * from that same plan), so a resize later never changes the block's height under the reader. */
(function (root) {
  'use strict';

  /**
   * Rows the folded block lists; past that a 「全部 N 段」 row opens the rest. Rows with a note are half as tall again,
   * so fewer of them: four note rows and six plain ones take the same height (272px with 「全部」), and 脉络 never
   * takes more than that of the rail above the fold.
   */
  const MAX_ROWS = 6, MAX_NOTE_ROWS = 4;
  /** On a window shorter than SHORT_VH: four plain rows, or three with notes (about the same height, 128 / 144px). */
  const SHORT_VH = 1000, SHORT_ROWS = 4, SHORT_NOTE_ROWS = 3;
  /**
   * Fixed heights (px): the caption row (label line and the space under it), a chapter row, an AI row with its note
   * as a second line, the 「全部 N 段」 / 「收起」 row, the 「用 AI 梳理」 line, and the space the block keeps above the
   * tab strip. On the 4px grid.
   */
  const H = Object.freeze({cap: 24, row: 32, note: 48, more: 32, ask: 32, gap: 24});
  /** Index entries kept (newest first). */
  const INDEX_MAX = 400;

  const text = v => String(v ?? '').replace(/\s+/g, ' ').trim();

  /**
   * Chapters [{from, title, note}] from any list of {from | t | time, content | title, note}: valid, in time order, one
   * per start time; a first chapter after 0:00 gets an 「开头」 row before it (as the progress bar reads it). Both the
   * plan and the drawn rows count from this, so the reserved height and the rows always agree.
   */
  function normalise(list) {
    const rows = (Array.isArray(list) ? list : [])
      .map(c => ({from: Number(c?.from ?? c?.t ?? c?.time), title: text(c?.content ?? c?.title), note: text(c?.note)}))
      .filter(c => Number.isFinite(c.from) && c.from >= 0 && c.title)
      .sort((a, b) => a.from - b.from)
      .filter((c, i, a) => i === 0 || c.from > a[i - 1].from);
    if (rows.length && rows[0].from > 0) rows.unshift({from: 0, title: '开头', note: ''});
    return rows;
  }

  /** An index entry fit to plan from: a whole number of rows (at least two) and its note count, else null. */
  function entry(e) {
    const n = Number(e?.n), notes = Number(e?.notes) || 0;
    return Number.isInteger(n) && n >= 2 ? {n, notes: Math.max(0, Math.min(n, Math.floor(notes))), t: Number(e?.t) || 0} : null;
  }

  /** AI rows show their notes as a second line when at least half of them have one; every row is then that tall. */
  const withNotes = e => e.notes > 0 && e.notes * 2 >= e.n;

  /** Height of a block listing `rows` rows of one type, with a 「全部 / 收起」 row when `more`. */
  const listHeight = (rows, notes, more) => H.cap + rows * (notes ? H.note : H.row) + (more ? H.more : 0) + H.gap;

  /** Rows listed while folded for a window `vh` px tall (the height at document_start; unknown counts as tall). */
  function rowsFor(vh, notes) {
    const short = Number(vh) > 0 && Number(vh) < SHORT_VH;
    return notes ? (short ? SHORT_NOTE_ROWS : MAX_NOTE_ROWS) : (short ? SHORT_ROWS : MAX_ROWS);
  }

  /**
   * What the block holds and how tall it is, from:
   *   vp  — the UP主's chapters from the player API ([{from, content}]; [] = known to have none; null = not known yet)
   *   vpn — while vp is not known yet: the UP主's chapter count remembered from an earlier visit (the chapter index), or
   *         null; a count of two or more plans their rows at once, and the answer confirms it
   *   idx — this video's entry in the outline index ({n, notes, t}) or null
   *   ai  — whether AI is set up and usable
   *   vh  — the window's height at document_start (px): under 1000, fewer rows (rowsFor)
   * The UP主's chapters win over an AI outline; the offer only while AI is usable. Returns
   * {kind: 'up'|'ai'|'ask'|'none', n, rows, more, notes, height}: n chapters, `rows` listed while folded (at most
   * rowsFor(vh)), `more` = n when a 「全部 N 段」 row follows them (else 0), `notes` = AI rows with a second line,
   * `height` in px including the gap kept above the tab strip (0 for 'none').
   */
  function plan({vp = null, vpn = null, idx = null, ai = false, vh = 0} = {}) {
    const up = Array.isArray(vp) ? normalise(vp) : [];
    const make = (kind, n, notes) => {
      const max = rowsFor(vh, notes), rows = Math.min(n, max), more = n > max ? n : 0;
      return {kind, n, rows, more, notes, height: listHeight(rows, notes, more)};
    };
    if (up.length >= 2) return make('up', up.length, false);
    if (!Array.isArray(vp) && Number.isInteger(vpn) && vpn >= 2) return make('up', vpn, false);
    const e = entry(idx);
    if (e) return make('ai', e.n, withNotes(e));
    if (ai) return {kind: 'ask', n: 0, rows: 0, more: 0, notes: false, height: H.ask + H.gap};
    return {kind: 'none', n: 0, rows: 0, more: 0, notes: false, height: 0};
  }

  /** The block's height with every row listed (after 「全部 N 段」; the last row then folds it again). */
  function openHeight(p) {
    return p && (p.kind === 'up' || p.kind === 'ai') && p.more ? listHeight(p.n, p.notes, true) : (p?.height || 0);
  }

  /** Index of the chapter playing at `now` (s), or -1 before playback has a position. */
  function current(chapters, now) {
    if (!Array.isArray(chapters) || !chapters.length || !(now >= 0)) return -1;
    let on = 0;
    for (let i = 0; i < chapters.length; i++) if (chapters[i].from <= now) on = i;
    return on;
  }

  /**
   * Which rows a folded block lists: `max` consecutive chapters that keep the current one in view. Returns [start, end)
   * indexes.
   * The window stays where it was (`from`, the start shown now) for as long as the current chapter is inside it and
   * is not its last row (or the window already ends with the last chapter): playing on into the next chapter moves only
   * the mark, not the rows. Once the current chapter reaches the window's last row or leaves it, the window turns a page
   * so the current chapter is its second row (one row of what came before stays in view). `hold` keeps the window where
   * it is whatever the current chapter: the reader is pointing at its rows (a click on the last row must not slide
   * another chapter under the pointer).
   */
  function span(n, on, max = MAX_ROWS, {from = null, hold = false} = {}) {
    if (n <= max) return [0, n];
    const last = n - max;
    const kept = Number.isInteger(from) && from >= 0 && from <= last ? from : null;
    if (kept != null && (hold || on < 0 || (on >= kept && (on < kept + max - 1 || kept === last)))) return [kept, kept + max];
    const start = Math.max(0, Math.min(last, (on < 0 ? 0 : on) - 1));
    return [start, start + max];
  }

  /** Each chapter's state at `now`: 'done' (played), 'on' (playing) or ''. */
  function states(chapters, now) {
    const on = current(chapters, now);
    return (Array.isArray(chapters) ? chapters : []).map((_, i) => (on < 0 ? '' : i < on ? 'done' : i === on ? 'on' : ''));
  }

  /**
   * The outline index from the AI result cache (ai-core's {v: 1, items: {"<bvid>:<cid>:<kind>:<model>:<basis>": {text,
   * at, used}}}): {<bvid>: {n, notes, t}} for every video with a cached outline of at least two rows, the newest
   * `max`. `parse` is ai-core's parseOutline (text → [{t, title, note}]). A video whose parts were cached separately has
   * no single outline (as slate-watch-core pickCached reads it without a part) and is left out.
   */
  function index(cache, parse, {max = INDEX_MAX} = {}) {
    const items = cache && cache.v === 1 && cache.items && typeof cache.items === 'object' ? cache.items : {};
    const by = new Map();
    for (const [key, value] of Object.entries(items)) {
      const [bvid, cid, kind] = key.split(':');
      if (kind !== 'outline' || !/^BV[0-9A-Za-z]{10}$/.test(bvid || '') || typeof value?.text !== 'string' || !value.text.trim()) continue;
      const list = by.get(bvid) || [];
      list.push({cid, ...value});
      by.set(bvid, list);
    }
    const out = [];
    for (const [bvid, hits] of by) {
      if (new Set(hits.map(h => h.cid)).size > 1) continue;
      const hit = hits.sort((a, b) => (b.at || 0) - (a.at || 0))[0];
      let rows = [];
      try { rows = normalise(typeof parse === 'function' ? parse(hit.text) : []); } catch (_) { rows = []; }
      if (rows.length < 2) continue;
      out.push([bvid, {n: rows.length, notes: rows.filter(r => r.note).length, t: Math.max(Number(hit.used) || 0, Number(hit.at) || 0)}]);
    }
    out.sort((a, b) => b[1].t - a[1].t);
    return Object.fromEntries(out.slice(0, Math.max(0, max)));
  }

  /**
   * The chapter index (localStorage btr-slate-vp-idx): {<page>: n}. `recall` reads one page's count (a whole number,
   * 0 = the UP主 set none) or null; `remember` returns the index with that page's count put first, the newest `max`
   * kept. Both take the raw JSON string or an object; anything unreadable counts as empty.
   */
  const readIdx = raw => {
    let v = raw;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  };
  function recall(raw, page) {
    const n = page ? readIdx(raw)[page] : undefined;
    return Number.isInteger(n) && n >= 0 ? n : null;
  }
  function remember(raw, page, n, {max = INDEX_MAX} = {}) {
    const old = readIdx(raw);
    if (!page || !Number.isInteger(n) || n < 0) return old;
    // Insertion order is the age: the page just seen goes first, the oldest fall off the end.
    const out = {[page]: n};
    for (const [k, v] of Object.entries(old)) {
      if (Object.keys(out).length >= Math.max(1, max)) break;
      if (k !== page && Number.isInteger(v) && v >= 0) out[k] = v;
    }
    return out;
  }
  /** The count the chapter index keeps for a player API answer: rows after normalise(), 0 below two. */
  const vpCount = vp => { const n = normalise(vp).length; return n >= 2 ? n : 0; };

  const api = Object.freeze({MAX_ROWS, MAX_NOTE_ROWS, SHORT_VH, SHORT_ROWS, SHORT_NOTE_ROWS, H, INDEX_MAX, normalise, entry, rowsFor, plan, openHeight,
    current, span, states, index, recall, remember, vpCount});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.__BTR_SLATE_OUTLINE__ = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
