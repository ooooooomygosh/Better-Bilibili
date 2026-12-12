/* BiliThrottle homepage filters, shared with the quick panel and options.
 * Lists split across sync items (filterUps, filterUps~1, …) past 8 KB.
 * Use load/unpack and save to include all shards and clear stale tails. */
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
  const SYNC_KEYS = Object.freeze([...KEYS, ...SHARD_KEYS]);

  const clean = s => String(s ?? '').replace(/[\u0000-\u001f​-‏⁠﻿]/g, '').trim();
  /** Comparable text: full-width → half-width (NFKC), case-folded, invisible characters removed. */
  const norm = s => clean(s).normalize('NFKC').toLowerCase();

  function list(raw, fix = clean, max = MAX_ITEMS, rules) {
    const out = [], seen = new Set();
    for (const v of Array.isArray(raw) ? raw : []) {
      const t = fix(v).slice(0, MAX_LEN);
      const k = norm(t);
      if (!t || seen.has(k)) continue;
      seen.add(k); out.push(t);
      if (rules) { const rule = keyword(t, k); if (rule) rules.push(rule); }
      if (out.length >= max) break;
    }
    return out;
  }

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
  const settings = raw => parse(raw);
  function parse(raw = {}, rules) {
    const r = unpack(raw), out = {filterEnabled: r.filterEnabled !== false, filterDedupe: r.filterDedupe !== false};
    for (const k of LIST_KEYS) out[k] = list(r[k], fixer(LIST_KIND[k]), MAX_ITEMS, rules?.[k]);
    for (const k of Object.keys(NUMBERS)) out[k] = number(r[k], NUMBERS[k]);
    if (out.filterDurationMax && out.filterDurationMax < out.filterDurationMin) out.filterDurationMax = 0; // An empty range would hide everything.
    out.filterHideVertical = r.filterHideVertical === true;
    return out;
  }

  /** "/正则/i" is a regular expression; anything else is a plain, case-insensitive substring. */
  // Avoid nested repetitions, repeated alternatives and backreferences in imported patterns.
  const RISKY = /\((?:\\.|[^()\\])*(?:[*+}]|\|)(?:\\.|[^()\\])*\)\s*(?:[*+]|\{\d*,)/;
  const safePattern = src => !RISKY.test(src) && !/\\[1-9]/.test(src);
  function regexProblem(k) {
    const m = /^\/(.+)\/([imsu]*)$/.exec(String(k ?? '').trim());
    if (!m) return null;
    if (!safePattern(m[1])) return '这条正则可能让页面卡死（重复的分组里又有重复或「|」），请简化，例如把 (抽奖|开箱)+ 写成 抽奖|开箱';
    try { new RegExp(m[1], m[2]); return null; } catch (e) { return '正则写法有误：' + String(e.message || e).slice(0, 60); }
  }
  function keyword(k, text) {
    const m = /^\/(.+)\/([imsu]*)$/.exec(k);
    if (m) {
      if (!safePattern(m[1])) return null;
      try { const re = new RegExp(m[1], m[2].includes('i') ? m[2] : m[2] + 'i'); return {label: k, re}; }
      catch (_) { return null; } // An invalid expression simply never matches.
    }
    return text ? {label: k, text} : null;
  }
  // Large dictionaries: probe literal prefixes in the title, then test only
  // earlier regexes. Order is the user's list order, not the first word in a title.
  function lookup(rules) {
    if (rules.length < 32 || rules.every(k => k.re)) return t => { for (const k of rules) if (k.re ? k.re.test(t) : t.includes(k.text)) return k; };
    const byFirst = new Map(), patterns = [];
    rules.forEach((k, i) => {
      k.index = i;
      if (!k.text) { patterns.push(k); return; }
      const c = k.text.charCodeAt(0);
      if (!byFirst.has(c)) byFirst.set(c, []);
      byFirst.get(c).push(k);
    });
    return t => {
      let best = rules.length;
      for (let p = 0; best && p < t.length; p++) {
        const group = byFirst.get(t.charCodeAt(p));
        if (group) for (const k of group) {
          if (k.index >= best) break;
          if (t.startsWith(k.text, p)) { best = k.index; break; }
        }
      }
      for (const k of patterns) {
        if (k.index >= best) break;
        if (k.re.test(t)) return k;
      }
      return rules[best];
    };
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
    const kws = [], allowKws = [];
    const s = parse(raw, {filterKeywords: kws, filterAllowKeywords: allowKws});
    const {mids, names} = upMaps(s.filterUps);
    const tags = new Map(s.filterTags.map(t => [norm(t), t]));
    const allow = upMaps(s.filterAllowUps);
    const min = s.filterDurationMin, max = s.filterDurationMax, views = s.filterViewsMin, days = s.filterMaxAgeDays, vertical = s.filterHideVertical;
    const size = kws.length + mids.size + names.size + tags.size + (min > 0) + (max > 0) + (views > 0) + (days > 0) + (vertical ? 1 : 0);
    const on = s.filterEnabled && size > 0;
    const blockedTitle = lookup(kws), allowedTitle = lookup(allowKws);
    const hasAllow = allow.mids.size || allow.names.size || allowKws.length;
    function allows(card, normalized) {
      if (!hasAllow || !card) return false;
      if (allow.mids.size && allow.mids.has(String(card.mid || ''))) return true;
      if (allow.names.size && allow.names.has(norm(card.author))) return true;
      const title = allowKws.length && (normalized ?? norm(card.title));
      return !!title && !!allowedTitle(title);
    }
    return {
      on, needsTags: on && tags.size > 0, needsShape: on && vertical, dedupe: s.filterDedupe, size, allows: card => allows(card),
      // Only inspect fields used by enabled rules. Missing facts never reject a card.
      match(card, now) {
        if (!on || !card) return null;
        const shared = allowKws.length && kws.length ? norm(card.title) : null;
        if (hasAllow && allows(card, shared)) return null;
        const mid = mids.size && String(card.mid || '');
        if (mid && mids.has(mid)) return {type: 'up', value: mids.get(mid), label: `UP 主「${card.author || mid}」`};
        const au = names.size && norm(card.author);
        if (au && names.has(au)) return {type: 'up', value: names.get(au), label: `UP 主「${card.author}」`};
        const title = kws.length && (shared ?? norm(card.title));
        const k = title && blockedTitle(title);
        if (k) return {type: 'keyword', value: k.label, label: `关键词「${k.label}」`};
        if (tags.size && Array.isArray(card.tags)) for (const t of card.tags) { const n = norm(t); if (tags.has(n)) return {type: 'tag', value: tags.get(n), label: `标签「${t}」`}; }
        const sec = (min || max) && Number(card.seconds);
        if (sec > 0) {
          if (min && sec < min) return {type: 'duration', value: min, label: `时长不到 ${spell(min)}`};
          if (max && sec > max) return {type: 'duration', value: max, label: `时长超过 ${spell(max)}`};
        }
        if (views && typeof card.viewCount === 'number' && card.viewCount >= 0 && card.viewCount < views) return {type: 'views', value: views, label: `播放量不到 ${views}`};
        if (vertical && card.vertical === true) return {type: 'vertical', value: true, label: '竖屏视频'};
        if (days && Number(card.pubdate) > 0 && (now === undefined ? Date.now() : now) - Number(card.pubdate) * 1000 > days * 86400000) return {type: 'age', value: days, label: `发布超过 ${days} 天`};
        return null;
      }
    };
  }

  // The import path and the quick panel use exactly the same duplicate keys.
  function appender(raw, kind) {
    const fix = fixer(kind), key = e => kind === 'ups' ? (parseUp(e).mid || norm(e)) : norm(e);
    let entries = raw, seen, texts, stable;
    return entry => {
      const fixed = fix(entry).slice(0, MAX_LEN);
      if (!fixed) return null;
      if (!seen) {
        entries = list(entries, fix, Infinity);
        seen = new Set(entries.map(key));
        texts = kind === 'ups' ? new Set(entries.map(norm)) : null;
        stable = entries.every(e => fix(e) === e);
      }
      const id = key(fixed);
      if (seen.has(id)) return null;
      // Rebuild on a non-canonical tail (trailing space at the length limit,
      // nested tag prefixes, or a full-width name colliding with a UID).
      if (!stable || fix(fixed) !== fixed || texts?.has(norm(fixed))) seen = null;
      else { seen.add(id); texts?.add(norm(fixed)); }
      entries.push(fixed);
      return entries;
    };
  }
  const add = (raw, entry, kind) => appender(raw, kind)(entry);
  const remove = (listRaw, entry) => (Array.isArray(listRaw) ? listRaw : []).filter(e => e !== entry);
  /** Text for chips: "名字" for uid entries that carry one, "UID 123" otherwise. */
  const upLabel = e => { const p = parseUp(e); return p.mid ? (p.name || `UID ${p.mid}`) : p.name; };

  /* ---------- storage: lists split over several sync items ---------- */
  // What chrome.storage.sync charges for an item: the key plus the value as JSON ("<" is written as <).
  const encoder = new TextEncoder();
  const cost = e => { const j = JSON.stringify(e); return encoder.encode(j).length + 5 * (j.split('<').length - 1) + 1; };
  const sizeOf = (key, value) => key.length + 2 + (value || []).reduce((n, e) => n + cost(e), 0);

  // Trim oldest entries until all shards and their key names fit.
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

  async function load(area) { return settings(await area.get([...SYNC_KEYS])); }

  // Save only specified keys. Report dropped entries so the UI can warn the reader.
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
  const touches = changes => !!changes && SYNC_KEYS.some(k => k in changes);

  /* ---------- import / export ---------- */
  function exportData(raw) {
    const s = settings(raw), out = {bilithrottleFilters: 2};
    for (const k of KEYS) if (k !== 'filterEnabled' && k !== 'filterDedupe') out[k] = s[k];
    return out;
  }
  // Merge 2.8+ lists and enabled numeric rules. The caller passes changes to save().
  function importData(currentRaw, data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) || !KEYS.some(k => k in data)) return null;
    const cur = settings(currentRaw), changes = {}, skipped = [];
    let added = 0;
    for (const k of LIST_KEYS) {
      if (!Array.isArray(data[k])) continue;
      const append = appender(cur[k], LIST_KIND[k]);
      let next = cur[k];
      for (const e of data[k]) {
        const why = LIST_KIND[k] === 'keywords' ? regexProblem(e) : null;
        if (why) { skipped.push({key: k, entry: String(e).slice(0, MAX_LEN), why}); continue; }
        const n = append(e); if (n) { next = n; added++; }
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
