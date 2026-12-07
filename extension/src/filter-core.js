/* BiliThrottle filters: the user's own rules for the homepage — block lists (title keywords, uploaders,
 * B 站 tags), numeric rules (duration, play count, age, portrait videos) and an allow list that beats them all.
 * Pure functions, shared by the home page, the infinite feed, the quick panel and the options page.
 * Everything lives in chrome.storage.sync, so it follows the user to other browsers.
 *
 * Storage layout. A list is one array under its own key ("filterUps") while it fits in one sync item
 * (8 KB each). A longer list continues in "filterUps~1", "filterUps~2", …; the first part stays a plain
 * array under the old key, so the 2.8 format is simply a list with one part and needs no conversion.
 * Read with load() / unpack(), write with save(): writing a list straight to its key would leave the
 * other parts behind.
 */
(function (root) {
  'use strict';
  const MAX_ITEMS = 500, MAX_LEN = 80, CHUNK_BYTES = 7600, MAX_SHARDS = 4, TOTAL_BYTES = 80000;
  const LIST_KIND = Object.freeze({filterKeywords: 'keywords', filterUps: 'ups', filterTags: 'tags', filterAllowUps: 'ups', filterAllowKeywords: 'keywords'});
  const LIST_KEYS = Object.freeze(Object.keys(LIST_KIND));
  // Seconds, plays and days; 0 switches a rule off.
  const NUMBERS = Object.freeze({filterDurationMin: 86400, filterDurationMax: 86400, filterViewsMin: 1e9, filterMaxAgeDays: 36500});
  const defaults = Object.freeze({filterEnabled: true, filterKeywords: [], filterUps: [], filterTags: [], filterDedupe: true,
    filterDurationMin: 0, filterDurationMax: 0, filterViewsMin: 0, filterHideVertical: false, filterMaxAgeDays: 0,
    filterAllowUps: [], filterAllowKeywords: []});
  const KEYS = Object.freeze(Object.keys(defaults));
  const shardKey = (key, i) => i ? `${key}~${i}` : key;
  const SHARD_KEYS = Object.freeze(LIST_KEYS.flatMap(k => Array.from({length: MAX_SHARDS - 1}, (_, i) => shardKey(k, i + 1))));
  /** Every storage key a filter setting can live under (pass to chrome.storage.sync.get). */
  const SYNC_KEYS = Object.freeze([...KEYS, ...SHARD_KEYS]);

  const clean = s => String(s ?? '').replace(/[\u0000-\u001f​-‏⁠﻿]/g, '').trim();
  /** Comparable text: full-width → half-width (NFKC), case-folded, invisible characters removed. */
  const norm = s => clean(s).normalize('NFKC').toLowerCase();

  function list(raw, fix = clean, max = MAX_ITEMS) {
    const out = [], seen = new Set();
    for (const v of Array.isArray(raw) ? raw : []) {
      const t = fix(v).slice(0, MAX_LEN);
      const k = norm(t);
      if (!t || seen.has(k)) continue;
      seen.add(k); out.push(t);
      if (out.length >= max) break;
    }
    return out;
  }

  /** An uploader entry is either "uid:123" / "uid:123:名字" (blocked by account) or a plain name. */
  function parseUp(entry) {
    const t = clean(entry);
    const m = /^uid[:：]\s*(\d{1,20})(?:[:：](.*))?$/i.exec(t) || /^(\d{3,20})$/.exec(t);
    return m ? {mid: m[1], name: clean(m[2] || '')} : {mid: '', name: t};
  }
  const upEntry = (mid, name) => `uid:${String(mid).replace(/\D/g, '')}${name ? ':' + clean(name).slice(0, 40) : ''}`;
  const fixUp = v => { const p = parseUp(v); return p.mid ? upEntry(p.mid, p.name) : p.name; };
  const fixTag = v => clean(v).replace(/^#+/, '');
  const fixer = kind => kind === 'ups' ? fixUp : kind === 'tags' ? fixTag : clean;
  const number = (v, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : 0; };

  /** Stored items → one object with whole lists: the parts of a split list are joined in order. */
  function unpack(raw = {}) {
    const out = {};
    for (const k of Object.keys(raw || {})) if (!SHARD_KEYS.includes(k)) out[k] = raw[k];
    for (const k of LIST_KEYS) {
      const all = Array.isArray(raw?.[k]) ? raw[k].slice() : [];
      for (let i = 1; i < MAX_SHARDS; i++) { const part = raw?.[shardKey(k, i)]; if (Array.isArray(part)) all.push(...part); }
      out[k] = all;
    }
    return out;
  }

  /** Clean values for every filter setting. Accepts stored items as they are (split lists included). */
  function settings(raw = {}) {
    const r = unpack(raw), out = {filterEnabled: r.filterEnabled !== false, filterDedupe: r.filterDedupe !== false};
    for (const k of LIST_KEYS) out[k] = list(r[k], fixer(LIST_KIND[k]));
    for (const k of Object.keys(NUMBERS)) out[k] = number(r[k], NUMBERS[k]);
    if (out.filterDurationMax && out.filterDurationMax < out.filterDurationMin) out.filterDurationMax = 0; // An empty range would hide everything.
    out.filterHideVertical = r.filterHideVertical === true;
    return out;
  }

  /** "/正则/i" is a regular expression; anything else is a plain, case-insensitive substring. */
  // A quantified group that itself contains a quantifier or an alternation ("(a+)+", "(a|aa)*", "(x{2,})+") can backtrack
  // exponentially; such a rule (easily pasted in via 导入) would freeze every homepage tab, so it is refused.
  const RISKY = /\((?:\\.|[^()\\])*(?:[*+}]|\|)(?:\\.|[^()\\])*\)\s*(?:[*+]|\{\d*,)/;
  const safePattern = src => !RISKY.test(src) && !/\\[1-9]/.test(src);
  /** Why a "/正则/" keyword cannot be used (shown when adding it), or null for a usable rule / plain keyword. */
  function regexProblem(k) {
    const m = /^\/(.+)\/([imsu]*)$/.exec(String(k ?? '').trim());
    if (!m) return null;
    if (!safePattern(m[1])) return '这条正则可能让页面卡死（重复的分组里又有重复或「|」），请简化，例如把 (抽奖|开箱)+ 写成 抽奖|开箱';
    try { new RegExp(m[1], m[2]); return null; } catch (e) { return '正则写法有误：' + String(e.message || e).slice(0, 60); }
  }
  function keyword(k) {
    const m = /^\/(.+)\/([imsu]*)$/.exec(k);
    if (m) {
      if (!safePattern(m[1])) return null;
      try { const re = new RegExp(m[1], m[2].includes('i') ? m[2] : m[2] + 'i'); return {label: k, test: t => re.test(t)}; }
      catch (_) { return null; } // An invalid expression simply never matches.
    }
    const n = norm(k);
    return n ? {label: k, test: t => t.includes(n)} : null;
  }
  function upMaps(entries) {
    const mids = new Map(), names = new Map();
    for (const e of entries) { const p = parseUp(e); if (p.mid) mids.set(p.mid, e); else names.set(norm(p.name), e); }
    return {mids, names};
  }
  /** "45 秒" / "3 分钟" / "1 小时 30 分钟", for the reasons shown to the user. */
  function spell(sec) {
    const s = Math.max(0, Math.round(sec)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60;
    return [h && `${h} 小时`, m && `${m} 分钟`, (r || !s) && !h && `${r} 秒`].filter(Boolean).join(' ');
  }

  /** Precompile the rules once; `match` then runs per card. */
  function compile(raw) {
    const s = settings(raw);
    const kws = s.filterKeywords.map(keyword).filter(Boolean);
    const {mids, names} = upMaps(s.filterUps);
    const tags = new Map(s.filterTags.map(t => [norm(t), t]));
    const allowKws = s.filterAllowKeywords.map(keyword).filter(Boolean), allow = upMaps(s.filterAllowUps);
    const min = s.filterDurationMin, max = s.filterDurationMax, views = s.filterViewsMin, days = s.filterMaxAgeDays, vertical = s.filterHideVertical;
    const size = kws.length + mids.size + names.size + tags.size + (min > 0) + (max > 0) + (views > 0) + (days > 0) + (vertical ? 1 : 0);
    const on = s.filterEnabled && size > 0;
    /** Allow list: this uploader or this title is never filtered, whatever the other rules say. */
    function allows(card) {
      if (!card) return false;
      const mid = String(card.mid || ''), au = norm(card.author), title = norm(card.title);
      return !!(mid && allow.mids.has(mid)) || !!(au && allow.names.has(au)) || (!!title && allowKws.some(k => k.test(title)));
    }
    return {
      on, needsTags: on && tags.size > 0, needsShape: on && vertical, dedupe: s.filterDedupe, size, allows,
      /** First rule a card breaks: {type, value, label} or null. A fact the card does not carry (no duration,
       * tags not looked up yet, …) never counts against it.
       * card: {title, author, mid, tags?, seconds?, viewCount?, pubdate?, vertical?} */
      match(card, now = Date.now()) {
        if (!on || !card || allows(card)) return null;
        const mid = String(card.mid || '');
        if (mid && mids.has(mid)) return {type: 'up', value: mids.get(mid), label: `UP 主「${card.author || mid}」`};
        const au = norm(card.author);
        if (au && names.has(au)) return {type: 'up', value: names.get(au), label: `UP 主「${card.author}」`};
        const title = norm(card.title);
        if (title) for (const k of kws) if (k.test(title)) return {type: 'keyword', value: k.label, label: `关键词「${k.label}」`};
        if (Array.isArray(card.tags)) for (const t of card.tags) { const n = norm(t); if (tags.has(n)) return {type: 'tag', value: tags.get(n), label: `标签「${t}」`}; }
        const sec = Number(card.seconds);
        if (sec > 0) {
          if (min && sec < min) return {type: 'duration', value: min, label: `时长不到 ${spell(min)}`};
          if (max && sec > max) return {type: 'duration', value: max, label: `时长超过 ${spell(max)}`};
        }
        if (views && typeof card.viewCount === 'number' && card.viewCount >= 0 && card.viewCount < views) return {type: 'views', value: views, label: `播放量不到 ${views}`};
        if (vertical && card.vertical === true) return {type: 'vertical', value: true, label: '竖屏视频'};
        if (days && Number(card.pubdate) > 0 && now - Number(card.pubdate) * 1000 > days * 86400000) return {type: 'age', value: days, label: `发布超过 ${days} 天`};
        return null;
      }
    };
  }

  /** Add one entry to a list (cleaned, no duplicates); returns the new list or null if nothing changed.
   * Limits are applied when the list is saved (see save), which also reports what did not fit. */
  function add(listRaw, entry, kind) {
    const fix = fixer(kind), before = list(listRaw, fix, Infinity), fixed = fix(entry).slice(0, MAX_LEN);
    if (!fixed) return null;
    const key = e => kind === 'ups' ? (parseUp(e).mid || norm(e)) : norm(e);
    if (before.some(e => key(e) === key(fixed))) return null;
    return [...before, fixed];
  }
  const remove = (listRaw, entry) => (Array.isArray(listRaw) ? listRaw : []).filter(e => e !== entry);
  /** Text for chips: "名字" for uid entries that carry one, "UID 123" otherwise. */
  const upLabel = e => { const p = parseUp(e); return p.mid ? (p.name || `UID ${p.mid}`) : p.name; };

  /* ---------- storage: lists split over several sync items ---------- */
  // What chrome.storage.sync charges for an item: the key plus the value as JSON ("<" is written as <).
  const encoder = new TextEncoder();
  const cost = e => { const j = JSON.stringify(e); return encoder.encode(j).length + 5 * (j.split('<').length - 1) + 1; };
  const sizeOf = (key, value) => key.length + 2 + (value || []).reduce((n, e) => n + cost(e), 0);

  /** Lay a list out over its storage items. Oldest entries go first when it is over a limit (entry count,
   * MAX_SHARDS items, or `room` bytes); they come back in `dropped` so the caller can say so.
   * → {items: {key: part, …} for all MAX_SHARDS keys, list, dropped, bytes} */
  function pack(key, raw, room = MAX_SHARDS * CHUNK_BYTES) {
    const all = list(raw, fixer(LIST_KIND[key]), Infinity), dropped = all.splice(0, Math.max(0, all.length - MAX_ITEMS));
    const costs = all.map(cost);
    let start = 0, parts, bytes;
    for (;;) {
      parts = [[]]; bytes = 0;
      let used = shardKey(key, 0).length + 2;
      for (let i = start; i < all.length; i++) {
        if (used + costs[i] > CHUNK_BYTES && parts.at(-1).length) { bytes += used; parts.push([]); used = shardKey(key, parts.length - 1).length + 2; }
        parts.at(-1).push(all[i]); used += costs[i];
      }
      bytes += used;
      if ((parts.length <= MAX_SHARDS && bytes <= room) || start >= all.length) break;
      dropped.push(all[start++]);
    }
    const items = {};
    for (let i = 0; i < MAX_SHARDS; i++) items[shardKey(key, i)] = parts[i] || [];
    return {items, list: all.slice(start), dropped, bytes};
  }

  /** All filter settings from a storage area (chrome.storage.sync), lists whole, values clean. */
  async function load(area) { return settings(await area.get([...SYNC_KEYS])); }

  /** Write filter settings. `changes` holds whole values under their plain names, e.g. {filterUps: [...]} or
   * {filterDurationMin: 60}; other keys are ignored. Lists are cleaned, split over as many items as they need
   * and capped; entries that had to go (oldest first) are reported per list.
   * → {ok, values, dropped: {filterUps: [...]}, error?} — `values` is what was stored; show `dropped` to the user. */
  async function save(area, changes = {}) {
    const values = {}, dropped = {}, set = {}, stale = [];
    try {
      const lists = LIST_KEYS.filter(k => k in changes);
      const cur = lists.length ? await area.get([...LIST_KEYS, ...SHARD_KEYS]) : {};
      // Bytes the lists that are not being written already hold; together the lists stay under TOTAL_BYTES.
      let others = 0;
      for (const k of LIST_KEYS) if (!lists.includes(k)) for (let i = 0; i < MAX_SHARDS; i++) { const v = cur[shardKey(k, i)]; if (Array.isArray(v)) others += sizeOf(shardKey(k, i), v); }
      for (const k of lists) {
        const p = pack(k, changes[k], Math.max(0, Math.min(MAX_SHARDS * CHUNK_BYTES, TOTAL_BYTES - others)));
        others += p.bytes; values[k] = p.list; if (p.dropped.length) dropped[k] = p.dropped;
        for (let i = 0; i < MAX_SHARDS; i++) {
          const sk = shardKey(k, i), part = p.items[sk];
          if (!i || part.length) set[sk] = part;
          else if (cur[sk] !== undefined) { set[sk] = []; stale.push(sk); } // Emptied in the same write, removed after it.
        }
      }
      const fixed = settings({...defaults, ...changes});
      for (const k of KEYS) if (k in changes && !LIST_KEYS.includes(k)) set[k] = values[k] = fixed[k];
      if (Object.keys(set).length) await area.set(set);
      if (stale.length) await Promise.resolve(area.remove(stale)).catch(() => {});
      return {ok: true, values, dropped};
    } catch (e) {
      return {ok: false, values: {}, dropped: {}, error: String(e?.message || e)};
    }
  }
  /** True when a chrome.storage.onChanged record touches any filter setting (a split list's other parts included). */
  const touches = changes => !!changes && SYNC_KEYS.some(k => k in changes);

  /* ---------- import / export ---------- */
  /** Everything worth carrying to another browser, as a plain object for JSON. */
  function exportData(raw) {
    const s = settings(raw), out = {bilithrottleFilters: 2};
    for (const k of KEYS) if (k !== 'filterEnabled' && k !== 'filterDedupe') out[k] = s[k];
    return out;
  }
  /** Merge exported rules into the current ones: lists are joined (nothing already there is removed), a numeric
   * rule or switch is taken over only when the import has it switched on. Works for 2.8 exports (lists only).
   * → {changes, added, skipped: [{key, entry, why}]} or null when `data` is not an export; pass `changes` to save(). */
  function importData(currentRaw, data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) || !KEYS.some(k => k in data)) return null;
    const cur = settings(currentRaw), changes = {}, skipped = [];
    let added = 0;
    for (const k of LIST_KEYS) {
      if (!Array.isArray(data[k])) continue;
      let next = cur[k];
      for (const e of data[k]) {
        const why = LIST_KIND[k] === 'keywords' ? regexProblem(e) : null;
        if (why) { skipped.push({key: k, entry: String(e).slice(0, MAX_LEN), why}); continue; }
        const n = add(next, e, LIST_KIND[k]); if (n) { next = n; added++; }
      }
      if (next !== cur[k]) changes[k] = next;
    }
    const incoming = settings(data);
    for (const k of Object.keys(NUMBERS)) if (incoming[k] > 0 && incoming[k] !== cur[k]) changes[k] = incoming[k];
    if (incoming.filterHideVertical && !cur.filterHideVertical) changes.filterHideVertical = true;
    return {changes, added, skipped};
  }

  const api = Object.freeze({defaults, KEYS, LIST_KEYS, LIST_KIND, SYNC_KEYS, settings, compile, parseUp, upEntry, upLabel, add, remove, norm, spell,
    MAX_ITEMS, MAX_SHARDS, CHUNK_BYTES, safePattern, regexProblem, unpack, pack, load, save, touches, exportData, importData});
  root.__BTR_FILTER_CORE__ = api;
  if (typeof module === 'object') module.exports = api;
})(globalThis);
