/* Shared rules. Use load/save for lists split across sync storage items. */
(function (root) {
  'use strict';
  const MAX_ITEMS = 500, MAX_LIST = 5000, MAX_LEN = 80, CHUNK_BYTES = 7600, MAX_SHARDS = 4, TOTAL_BYTES = 80000;
  const LIST_KIND = Object.freeze({filterKeywords: 'keywords', filterUps: 'ups', filterTags: 'tags', filterZones: 'zones', filterAllowUps: 'ups', filterAllowKeywords: 'keywords'});
  const LIST_KEYS = Object.freeze(Object.keys(LIST_KIND));
  // Seconds, plays and days; 0 switches a rule off.
  const NUMBERS = Object.freeze({filterDurationMin: 86400, filterDurationMax: 86400, filterViewsMin: 1e9, filterMaxAgeDays: 36500});
  const defaults = Object.freeze({filterEnabled: true, filterKeywords: [], filterUps: [], filterTags: [], filterDedupe: true, filterZones: [],
    filterDurationMin: 0, filterDurationMax: 0, filterViewsMin: 0, filterHideVertical: false, filterMaxAgeDays: 0,
    filterAllowUps: [], filterAllowKeywords: []});
  const KEYS = Object.freeze(Object.keys(defaults));
  const shardKey = (key, i) => i ? `${key}~${i}` : key;
  const SHARD_KEYS = Object.freeze(LIST_KEYS.flatMap(k => Array.from({length: MAX_SHARDS - 1}, (_, i) => shardKey(k, i + 1))));
  const extraKey = k => 'flowFilterExtra:' + k;
  const LOCAL_KEYS = Object.freeze(LIST_KEYS.map(extraKey));
  const SCALAR_KEYS = Object.freeze(KEYS.filter(k => !LIST_KEYS.includes(k)));
  const QUICK_KEYS = LIST_KEYS.filter(k => !k.startsWith('filterAllow'));
  const SYNC_KEYS = Object.freeze([...KEYS, ...SHARD_KEYS]);

  const clean = s => String(s ?? '').replace(/[\u0000-\u001f​-‏⁠﻿]/g, '').trim();
  const fold = s => s.normalize('NFKC').toLowerCase();
  const norm = s => fold(clean(s));

  function list(raw, fix = clean, max = MAX_ITEMS, collect) {
    const out = [], seen = new Set();
    for (const v of Array.isArray(raw) ? raw : []) {
      const t = capped(fix(v));
      const k = fold(t); // fixers have already trimmed the text
      if (!t || seen.has(k)) continue;
      seen.add(k); out.push(t);
      collect?.(t, k);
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
  const fixTag = v => clean(v).replace(/^(?:#\s*)+/, '');
  const capped = text => {
    const s = text.slice(0, MAX_LEN).trimEnd();
    return /[\ud800-\udbff]$/.test(s) ? s.slice(0, -1).trimEnd() : s;
  };
  const fixer = kind => kind === 'ups' ? fixUp : kind === 'tags' ? fixTag : clean;
  const number = (v, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : 0; };

  function unpack(raw = {}) {
    const out = {};
    for (const k of Object.keys(raw || {})) if (!SHARD_KEYS.includes(k) && !LOCAL_KEYS.includes(k)) out[k] = raw[k];
    for (const k of LIST_KEYS) {
      const all = Array.isArray(raw?.[k]) ? raw[k].slice() : [];
      for (let i = 1; i < MAX_SHARDS; i++) { const part = raw?.[shardKey(k, i)]; if (Array.isArray(part)) all.push(...part); }
      const extra = raw?.[extraKey(k)];
      if (Array.isArray(extra)) all.push(...extra.slice(0, MAX_LIST));
      out[k] = all;
    }
    return out;
  }

  const settings = raw => parse(raw);
  function parse(raw = {}, rules) {
    const r = unpack(raw), out = {filterEnabled: r.filterEnabled !== false, filterDedupe: r.filterDedupe !== false};
    for (const k of LIST_KEYS) out[k] = list(r[k], fixer(LIST_KIND[k]), MAX_LIST, rules?.[k]);
    for (const k of Object.keys(NUMBERS)) out[k] = number(r[k], NUMBERS[k]);
    if (out.filterDurationMax && out.filterDurationMax < out.filterDurationMin) out.filterDurationMax = 0; // An empty range would hide everything.
    out.filterHideVertical = r.filterHideVertical === true;
    return out;
  }

  // Avoid nested repetitions, repeated alternatives and backreferences in imported patterns.
  function safePattern(src) {
    if (src.length > MAX_LEN || /\\[1-9]|\\k</.test(src)) return false;
    const stack = [], starts = [];
    let risk = false, bracket = false, repeats = 0, atom = 0, lastEnd = -1, last = '', adjacent = 0;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (c === '\\') { if (!bracket) atom = i; i++; continue; }
      if (bracket) { if (c === ']') bracket = false; continue; }
      if (c === '[') { atom = i; bracket = true; continue; }
      if (c === '(') { starts.push(i); stack.push(risk); risk = false; if (src[i + 1] === '?') i++; continue; }
      if (c === ')') {
        atom = starts.pop() ?? i;
        if (risk && /^(?:[*+]|\{\d+,?|\{,)/.test(src.slice(i + 1))) return false;
        risk = stack.pop() || risk;
      } else if (c === '|') risk = true;
      else if (c === '*' || c === '+' || c === '?' || c === '{') {
        const unit = src.slice(atom, i);
        let unbounded = c === '+' || c === '*';
        if (c === '{') {
          const bounds = /^\{(\d+)(?:,(\d*))?\}/.exec(src.slice(i));
          if (!bounds) continue;
          if (+bounds[1] > 512 || +bounds[2] > 512) return false;
          i += bounds[0].length - 1;
          if (bounds[2] === undefined) continue;
          unbounded = !bounds[2] || +bounds[2] - +bounds[1] > 8;
        }
        risk = true;
        if (++repeats > 4) return false;
        if (unbounded) {
          // Multiple ways to divide the same run of text can stall a page
          // even when every quantifier is at the top level.
          adjacent = lastEnd === atom ? adjacent + 1 : 1;
          if (adjacent > 2 || (adjacent > 1 && last === unit)) return false;
          last = unit;
          lastEnd = i + (src[i + 1] === '?' ? 2 : 1);
        }
        if (src[i + 1] === '?') i++;
      } else atom = i;
    }
    return true;
  }
  function regexProblem(k) {
    const m = /^\/(.+)\/([imsu]*)$/.exec(String(k ?? '').trim());
    if (!m) return null;
    if (m[0].length > MAX_LEN) return '整条正则最多 80 个字符，请缩短后再试。';
    if (!safePattern(m[1])) return '这条正则有嵌套、回引或过多重复，可能让页面卡顿。请简化，例如把 (抽奖|开箱)+ 写成 抽奖|开箱';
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
    const patterns = [];
    // Only subdivide crowded prefixes. Small leaves use startsWith directly,
    // so sparse dictionaries need no node per character. A terminal can
    // lose to a longer word with an earlier rule number.
    function index(items, depth) {
      const next = new Map();
      let end = rules.length;
      for (const k of items) {
        if (!k.text) { patterns.push(k); continue; }
        if (depth === k.text.length) { end = k.index; continue; }
        const c = k.text.charCodeAt(depth);
        if (!next.has(c)) next.set(c, []);
        next.get(c).push(k);
      }
      for (const [c, group] of next) if (group.length > 12) next.set(c, index(group, depth + 1));
      return {end, next};
    }
    rules.forEach((k, i) => { k.index = i; });
    const first = index(rules, 0).next;
    return t => {
      let best = rules.length;
      for (let p = 0; best && p < t.length; p++) {
        let group = first.get(t.charCodeAt(p)), i = p;
        while (group?.next) {
          if (group.end < best) best = group.end;
          group = group.next.get(t.charCodeAt(++i));
        }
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
  function upIndex() {
    const mids = new Map(), names = new Map();
    return {mids, names, collect(entry, key) {
      // fixUp already converted UID spellings to the same form.
      const mid = /^uid:(\d{1,20})(?::|$)/.exec(entry)?.[1];
      if (mid) mids.set(mid, entry); else names.set(key, entry);
    }};
  }
  const collectKeywords = out => (label, text) => { const rule = keyword(label, text); if (rule) out.push(rule); };
  function spell(sec) {
    const s = Math.max(0, Math.round(sec)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60;
    return [h && `${h} 小时`, m && `${m} 分钟`, (r || !s) && !h && `${r} 秒`].filter(Boolean).join(' ');
  }

  function compile(raw) {
    if (raw?.filterEnabled === false) return {
      on: false, enabled: false, dedupe: raw.filterDedupe !== false, size: 0, needsTags: false, needsZones: false, needsShape: false,
      allows: () => false, match: () => null
    };
    const kws = [], allowKws = [], blocked = upIndex(), allow = upIndex();
    const {mids, names} = blocked, tags = new Map(), zones = new Map();
    // The home navigation shortens the name of channel 1016.
    const zoneKey = key => key === '户外' ? '户外潮流' : key;
    // Reuse normalized text from deduplication to populate the indexes.
    const s = parse(raw, {
      filterKeywords: collectKeywords(kws), filterAllowKeywords: collectKeywords(allowKws),
      filterUps: blocked.collect, filterAllowUps: allow.collect,
      filterTags: (label, key) => tags.set(key, label),
      filterZones: (label, key) => zones.set(zoneKey(key), label)
    });
    const min = s.filterDurationMin, max = s.filterDurationMax, views = s.filterViewsMin, days = s.filterMaxAgeDays, vertical = s.filterHideVertical;
    const size = kws.length + mids.size + names.size + tags.size + zones.size + (min > 0) + (max > 0) + (views > 0) + (days > 0) + (vertical ? 1 : 0);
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
      on, enabled: s.filterEnabled, needsTags: on && tags.size > 0, needsZones: on && zones.size > 0, needsShape: on && vertical, dedupe: s.filterDedupe, size, allows: card => allows(card),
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
        if (zones.size && Array.isArray(card.zones)) for (const z of card.zones) {
          const name = zoneKey(norm(z));
          if (zones.has(name)) return {type: 'zone', value: zones.get(name), label: `分区「${z}」`};
        }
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

  function appender(raw, kind) {
    const fix = fixer(kind), key = e => kind === 'ups' ? (parseUp(e).mid || norm(e)) : norm(e);
    let entries = raw, seen, texts;
    return entry => {
      const fixed = capped(fix(entry));
      if (!fixed) return null;
      if (!seen) {
        entries = list(entries, fix, Infinity);
        seen = new Set(entries.map(key));
        texts = kind === 'ups' ? new Set(entries.map(norm)) : null;
      }
      const id = key(fixed);
      if (seen.has(id)) return null;
      const normalized = texts && norm(fixed);
      if (texts?.has(normalized)) return null;
      seen.add(id); texts?.add(normalized);
      entries.push(fixed);
      return entries;
    };
  }
  const add = (raw, entry, kind) => appender(raw, kind)(entry);
  const remove = (listRaw, entry) => (Array.isArray(listRaw) ? listRaw : []).filter(e => e !== entry);
  const upLabel = e => { const p = parseUp(e); return p.mid ? (p.name || `UID ${p.mid}`) : p.name; };

  // What chrome.storage.sync charges for an item: the key plus the value as JSON ("<" is written as <).
  const encoder = new TextEncoder();
  const cost = e => { const j = JSON.stringify(e); return encoder.encode(j).length + 5 * (j.split('<').length - 1) + 1; };
  const sizeOf = (key, value) => key.length + 2 + (value || []).reduce((n, e) => n + cost(e), 0);

  // Preserve the oldest (already synced) prefix. Extra rules live in
  // storage.local and never get uploaded just because a sync slot opens.
  function pack(key, raw, room = MAX_SHARDS * CHUNK_BYTES, limit = MAX_ITEMS) {
    const all = list(raw, fixer(LIST_KIND[key]), MAX_LIST + 1);
    if (all.length > MAX_LIST) throw Error('每组最多 ' + MAX_LIST + ' 条规则，请先清理这一组。');
    if (LIST_KIND[key] === 'keywords' && all.filter(k => /^\/.+\/[imsu]*$/.test(k)).length > MAX_ITEMS)
      throw Error('每组最多 ' + MAX_ITEMS + ' 条正则，请把一些规则改成普通词。');
    const items = {[key]: []};
    let i = 0, part = 0, name = key, used = key.length + 2, bytes = used;
    for (; i < Math.min(limit, MAX_ITEMS, all.length); i++) {
      const n = cost(all[i]);
      if (used + n > CHUNK_BYTES) {
        if (++part === MAX_SHARDS) break;
        name = shardKey(key, part);
        if (bytes + name.length + 2 + n > room) break;
        items[name] = []; used = name.length + 2; bytes += used;
      }
      if (bytes + n > room) break;
      items[name].push(all[i]); used += n; bytes += n;
    }
    return {items, list: all.slice(0, i), extra: all.slice(i), bytes};
  }

  const touches = changes => !!changes && SYNC_KEYS.some(k => k in changes);
  const localChange = changes => !!changes && LOCAL_KEYS.some(k => k in changes);
  async function read(area, local) {
    const [sync, extra] = await Promise.all([area.get([...SYNC_KEYS]), local?.get([...LOCAL_KEYS])]);
    return {...sync, ...extra};
  }
  const load = async (area, local) => settings(await read(area, local));
  const same = (a, b) => a?.length === b.length && b.every((v, i) => a[i] === v);

  async function save(area, changes = {}, local, previous) {
    const values = {}, set = {}, stale = [], extra = {}, rollback = {};
    let localCount = 0;
    try {
      const lists = LIST_KEYS.filter(k => k in changes);
      const cur = lists.length ? previous || await read(area, local) : {};
      const costs = new Map();
      let used = 0;
      for (const k of LIST_KEYS) {
        let n = 0;
        for (let i = 0; i < MAX_SHARDS; i++) {
          const id = shardKey(k, i);
          if (Array.isArray(cur[id])) n += sizeOf(id, cur[id]);
        }
        costs.set(k, n); used += n;
      }
      // Other settings share the same sync quota. Account for them without
      // fetching their values. Reserve room for scalar switches and clearing
      // stale shards. Never displace existing synced entries to gain space.
      let budget = TOTAL_BYTES;
      if (lists.length && local && typeof area.getBytesInUse === 'function') {
        try {
          const consumed = await area.getBytesInUse(null);
          const capacity = area.QUOTA_BYTES || 102400;
          if (Number.isFinite(consumed)) budget = Math.min(budget, used + Math.max(0, capacity - consumed - 2048));
        } catch (_) { /* quota estimate unavailable in an older browser */ }
      }
      for (const k of lists) {
        const id = extraKey(k), old = Array.isArray(cur[id]) ? cur[id] : [];
        const keptLocal = old.length && new Set(old);
        const first = keptLocal ? changes[k].findIndex(e => keptLocal.has(e)) : -1;
        used -= costs.get(k);
        const p = pack(k, changes[k], budget - used, first < 0 ? MAX_ITEMS : first);
        used += p.bytes;
        values[k] = p.list.concat(p.extra);
        localCount += p.extra.length;
        if (!same(old, p.extra)) { extra[id] = p.extra; rollback[id] = old; }
        for (let i = 0; i < MAX_SHARDS; i++) {
          const sk = shardKey(k, i), part = p.items[sk];
          if (part) {
            if (!part.length && cur[sk] === undefined && p.extra.length) continue;
            if (!same(cur[sk], part)) set[sk] = part;
          }
          else if (cur[sk] !== undefined) { set[sk] = []; stale.push(sk); }
        }
      }
      const scalars = Object.fromEntries(KEYS.filter(k => k in changes && !LIST_KEYS.includes(k)).map(k => [k, changes[k]]));
      const fixed = settings(scalars);
      for (const k of Object.keys(scalars)) set[k] = values[k] = fixed[k];
      const split = Object.keys(extra).length > 0;
      if (split) {
        if (!local) throw Error('同步空间不足，本机存储不可用。');
        await local.set(extra);
      }
      try { if (Object.keys(set).length) await area.set(set); }
      catch (e) { if (split) await local.set(rollback); throw e; }
      if (stale.length) await Promise.resolve(area.remove(stale)).catch(() => {});
      return {ok: true, values, localCount};
    } catch (e) {
      return {ok: false, values: {}, error: String(e?.message || e)};
    }
  }

  // Rebase an individual edit on the latest snapshot in the worker. This
  // keeps two tabs from overwriting each other's adds or resurrecting shards.
  let queue = Promise.resolve();
  // The panel uses the four block list counts and their most recent chips.
  // Read and normalise in the worker, so no tab needs a second complete dictionary.
  function preview(data) {
    const out = {};
    for (const key of QUICK_KEYS) {
      const list = data[key];
      if (Array.isArray(list)) out[key] = {count: list.length, tail: list.slice(-24)};
    }
    return out;
  }
  async function quickLists(storage) {
    await queue;
    const keys = QUICK_KEYS.flatMap(key => Array.from({length: MAX_SHARDS}, (_, i) => shardKey(key, i)));
    const [sync, local] = await Promise.all([storage.sync.get(keys), storage.local.get(QUICK_KEYS.map(extraKey))]);
    return preview(settings({...sync, ...local}));
  }
  const quick = api => api.runtime?.getURL ? api.runtime.sendMessage({type: 'filter-preview'}) : quickLists(api.storage);
  function change(storage, op) {
    const run = async () => {
      const {sync, local} = storage;
      if (op.action === 'set') return save(sync, op.changes, local);
      const raw = await read(sync, local);
      if (op.action === 'import') {
        const m = importData(raw, op.data);
        if (!m) throw Error('请粘贴导出的完整规则。');
        return {...await save(sync, m.changes, local, raw), added: m.added, skipped: m.skipped.length};
      }
      const {key, entry} = op;
      if (!LIST_KEYS.includes(key) || typeof entry !== 'string' || !['add', 'remove'].includes(op.action)) throw Error('无法识别这条规则。');
      const adding = op.action === 'add';
      if (adding && LIST_KIND[key] === 'keywords' && regexProblem(entry)) throw Error(regexProblem(entry));
      const cur = settings(raw);
      const next = adding ? add(cur[key], entry, LIST_KIND[key]) : remove(cur[key], entry);
      const changed = !!next && next.length !== cur[key].length;
      const changes = changed ? {[key]: next} : {};
      if (adding && op.enable && !cur.filterEnabled) changes.filterEnabled = true;
      const result = await save(sync, changes, local, raw);
      if (!changed) result.values[key] = cur[key];
      if (op.quick && result.ok) {
        result.preview = preview(result.values);
        delete result.values[key];
      }
      return {...result, changed};
    };
    const result = queue.then(run).catch(e => ({ok: false, values: {}, error: String(e?.message || e)}));
    queue = result.then(() => {}); // Do not pin the last full import in the worker.
    return result;
  }
  // Non-extension embedders can supply the two storage areas directly.
  const edit = (api, op) => api.runtime?.getURL ? api.runtime.sendMessage({type: 'filter-edit', op}) : change(api.storage, op);

  function exportData(raw) {
    const s = settings(raw), out = {bilithrottleFilters: 2};
    for (const k of KEYS) if (k !== 'filterEnabled' && k !== 'filterDedupe') out[k] = s[k];
    return out;
  }
  function importData(currentRaw, data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) || !KEYS.some(k => k in data)) return null;
    const cur = settings(currentRaw), changes = {}, skipped = [];
    let added = 0;
    for (const k of LIST_KEYS) {
      if (!Array.isArray(data[k])) continue;
      const append = appender(cur[k], LIST_KIND[k]);
      let next = cur[k];
      for (const e of data[k]) {
        if (typeof e !== 'string' && typeof e !== 'number') { skipped.push({key: k, entry: '', why: '规则需要文字或数字'}); continue; }
        const why = LIST_KIND[k] === 'keywords' ? regexProblem(e) : null;
        if (why) { skipped.push({key: k, entry: String(e).slice(0, MAX_LEN), why}); continue; }
        const n = append(e);
        if (!n) continue;
        if (n.length > MAX_LIST) throw Error('每组最多 ' + MAX_LIST + ' 条规则，请先清理这一组。');
        next = n; added++;
      }
      if (next !== cur[k]) changes[k] = next;
    }
    const incoming = settings(data);
    for (const k of Object.keys(NUMBERS)) if (incoming[k] > 0 && incoming[k] !== cur[k]) changes[k] = incoming[k];
    if (incoming.filterHideVertical && !cur.filterHideVertical) changes.filterHideVertical = true;
    return {changes, added, skipped};
  }

  const api = Object.freeze({defaults, KEYS, SCALAR_KEYS, quick, quickLists, LIST_KEYS, LIST_KIND, SYNC_KEYS, settings, compile, parseUp, upEntry, upLabel, add, remove, norm, spell,
    MAX_ITEMS, MAX_LIST, MAX_SHARDS, LOCAL_KEYS, CHUNK_BYTES, safePattern, regexProblem, unpack, pack, read, load, save, touches, localChange, change, edit, exportData, importData});
  root.__BTR_FILTER_CORE__ = api;
  if (typeof module === 'object') module.exports = api;
})(globalThis);
