/* BiliThrottle 空降助手 core — settings, segment sources, merging and skip decisions.
 *
 * Categories, the hash-prefix lookup, the skip timing and the submission body are ported to plain JS from
 * BilibiliSponsorBlock (https://github.com/hanydd/BilibiliSponsorBlock), Copyright (C) hanydd and
 * BilibiliSponsorBlock contributors, which is itself a port of SponsorBlock
 * (https://github.com/ajayyy/SponsorBlock), Copyright (C) Ajay Ramachandran and contributors.
 * Sources: src/requests/background/segmentRequest.ts, src/utils/hash.ts, src/config.ts (categories,
 * default skip options, bar colours), src/content/skipScheduler.ts (skip timing).
 * This file is part of BiliThrottle and is licensed under the GNU General Public License v3.0
 * or later; see LICENSE and THIRD_PARTY_NOTICES.md.
 *
 * Since 2.9.0 a community server is one source among five (your own marks, community servers, uploader
 * chapters, AI, danmaku pointers); the feature works with no server at all.
 */
(function (root) {
  'use strict';
  if (root.__BTR_SB_CORE__) return;

  // Community servers that speak the BilibiliSponsorBlock API and answered with CORS headers when this was
  // written (checked 2026-12-07). The original bsbsb.top went offline on 2026-12-04 and is no longer listed.
  // An empty list is fine: nothing is requested and the other sources keep working.
  const DEFAULT_SERVERS = Object.freeze(['https://bsb.prts.cc', 'https://bsb.wuyuan.dev']);
  const MAX_SERVERS = 6;
  // name, Chinese label (from their zh_CN locale), bar colour, default option (their defaults).
  const CATEGORIES = [
    ['sponsor', '赞助/恰饭', '#00d400', 'auto'],
    ['selfpromo', '无偿/自我推广', '#ffff00', 'manual'],
    ['exclusive_access', '独家访问/抢先体验', '#008a5c', 'show'],
    ['interaction', '三连/互动提醒', '#cc00ff', 'manual'],
    ['poi_highlight', '精彩时刻/重点', '#ff1684', 'manual'],
    ['intro', '过场/开场动画', '#00ffff', 'manual'],
    ['outro', '鸣谢/结束画面', '#0202ed', 'manual'],
    ['preview', '回顾/概要', '#008fd6', 'show'],
    ['padding', '填充内容/前黑/后黑', '#222222', 'auto'],
    ['filler', '离题闲聊/玩笑', '#7300ff', 'off'],
    ['music_offtopic', '音乐:非音乐部分', '#ff9900', 'auto'],
    ['jumpscare', '惊吓片段', '#e53935', 'auto']
  ].map(([name, label, color, def]) => Object.freeze({name, label, color, def}));
  const BY_NAME = Object.fromEntries(CATEGORIES.map(c => [c.name, c]));
  const OPTIONS = ['auto', 'manual', 'show', 'off'];
  const TOAST_SCOPES = ['never', 'handled', 'all'];
  const OPTION_LABEL = {auto: '自动跳过', manual: '手动跳过', show: '仅显示', off: '关闭'};
  const key = name => `sbCat_${name}`;

  // Where segments come from, in priority order: when two sources mark the same stretch, the earlier one wins.
  // `on` = enabled by default; `act` = default action ('category' follows the per-category setting above).
  const SOURCES = [
    ['local', '你的标注', true, 'auto', '你自己按 ; 键标的片段，只存在这台电脑上'],
    ['server', '社区', true, 'category', '社区服务器上大家提交的片段'],
    ['chapter', '章节', true, 'category', 'UP 主给视频分的章节里，标题是广告、片头、片尾这类的'],
    ['ai', 'AI', false, 'manual', '用你填的 AI 接口看字幕找恰饭片段，每个视频只问一次'],
    ['danmaku', '弹幕指路', true, 'manual', '有几条弹幕都指向同一个时间（比如「空降 2:30」）时，提示你跳过去']
  ].map(([name, label, on, act, hint]) => Object.freeze({name, label, on, act, hint}));
  const SOURCE_BY_NAME = Object.fromEntries(SOURCES.map(x => [x.name, x]));
  const SOURCE_ACTIONS = ['category', 'auto', 'manual', 'show'];
  const SOURCE_ACTION_LABEL = {category: '按分类设置', auto: '自动跳过', manual: '手动跳过', show: '仅标记'};
  const srcKey = name => `sbSrc_${name}`;
  const actKey = name => `sbAct_${name}`;
  const sourceLabel = name => SOURCE_BY_NAME[name]?.label || '';

  const NUMBER_RANGE = {sbDanmakuVotes: [2, 50]};
  const defaults = Object.freeze({
    sbEnabled: true, sbShowBar: true, sbMute: true, sbToastSeconds: 4, sbMinDuration: 0,
    sbToastCompact: 'never', sbToastFade: 'never',
    ...Object.fromEntries(CATEGORIES.map(c => [key(c.name), c.def])),
    sbUseDefaultServers: true, sbServers: Object.freeze([]), sbSubmit: false, sbDanmakuVotes: 3,
    ...Object.fromEntries(SOURCES.map(x => [srcKey(x.name), x.on])),
    ...Object.fromEntries(SOURCES.map(x => [actKey(x.name), x.act]))
  });

  /** One server address, normalised; '' when it cannot be used from an https page.
   * https only, except a server on this machine (http://localhost / 127.0.0.1) for self-hosted mirrors. */
  function normalizeServer(value) {
    if (typeof value !== 'string') return '';
    let text = value.trim();
    if (!text) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = 'https://' + text;
    let u;
    try { u = new URL(text); } catch (_) { return ''; }
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return '';
    // A bare word ("服务器", "abc") parses as a host name; a real server has a dot in it.
    if (!local && !u.hostname.includes('.')) return '';
    if (u.username || u.password || u.search || u.hash) return '';
    return u.origin + u.pathname.replace(/\/+$/, '').replace(/\/api$/, '');
  }
  function cleanServers(list) {
    const out = [];
    for (const x of Array.isArray(list) ? list : []) {
      const n = normalizeServer(x);
      if (n && !out.includes(n) && out.length < MAX_SERVERS) out.push(n);
    }
    return out;
  }
  /** Parse a textarea (one address per line, commas also split) into {servers, invalid}. For the settings page. */
  function parseServers(text) {
    const servers = [], invalid = [];
    for (const line of String(text || '').split(/[\n,，;；\s]+/)) {
      if (!line) continue;
      const n = normalizeServer(line);
      if (!n) invalid.push(line);
      else if (!servers.includes(n) && servers.length < MAX_SERVERS) servers.push(n);
    }
    return {servers, invalid};
  }
  /** Servers to ask, in order: the user's own first, then the built-in ones unless switched off. */
  function serverList(s) {
    const out = cleanServers(s?.sbServers);
    if (s?.sbUseDefaultServers !== false) for (const x of DEFAULT_SERVERS) if (!out.includes(x)) out.push(x);
    return out;
  }

  function settings(raw = {}) {
    const o = {};
    for (const [k, v] of Object.entries(defaults)) {
      const x = raw[k];
      if (k === 'sbServers') o[k] = cleanServers(x);
      else if (typeof v === 'boolean') o[k] = typeof x === 'boolean' ? x : v;
      else if (typeof v === 'number') { const n = Number(x), [lo, hi] = NUMBER_RANGE[k] || [0, 60]; o[k] = x != null && x !== '' && Number.isFinite(n) && n >= lo && n <= hi ? n : v; }
      else o[k] = (k.startsWith('sbCat_') ? OPTIONS : k.startsWith('sbAct_') ? SOURCE_ACTIONS : TOAST_SCOPES).includes(x) ? x : v;
    }
    return o;
  }
  const optionFor = (s, cat) => (s[key(cat)] || BY_NAME[cat]?.def || 'off');
  /** What a segment of this source and category does: the source's own action, or the category's when it says 'category'.
   * A category the user switched off stays off for everything except their own marks. */
  function optionForSource(s, source, cat) {
    const byCategory = optionFor(s, cat);
    const act = s[actKey(source)] || SOURCE_BY_NAME[source]?.act || 'category';
    if (act === 'category') return source === 'local' && byCategory === 'off' ? 'show' : byCategory;
    if (byCategory === 'off' && source !== 'local') return 'off';
    return act === 'auto' && cat === 'poi_highlight' ? 'manual' : act;
  }

  /** SHA-256 hex, as in their getHash(value, 1). */
  async function sha256(text) {
    const buf = await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  }
  /** k-anonymity lookup: only the first 4 hex chars of sha256(BV) leave the browser. */
  async function hashPrefix(bvid) { return (await sha256(bvid)).slice(0, 4); }

  const BV = /\b(BV1[0-9A-Za-z]{9})\b/;
  function parseBvid(url) {
    try {
      const u = new URL(url);
      const match = u.pathname.match(BV) || (u.searchParams.get('bvid') || '').match(BV);
      if (match) return match[1];
      const aid = u.pathname.match(/\/video\/av(\d+)(?:\/|$)/i)?.[1];
      return aid && root.__BTR_BILIBILI_SITE__?.avToBv(aid) || null;
    } catch (_) { return null; }
  }
  function parsePage(url) { try { const p = Number(new URL(url).searchParams.get('p')); return Number.isInteger(p) && p > 0 ? p : 1; } catch (_) { return 1; }}

  /** From the hash-bucket response, keep this video's (and this part's) segments that the user enabled. */
  function pickSegments(response, bvid, cid, s) {
    const entry = (Array.isArray(response) ? response : []).find(v => v && v.videoID === bvid);
    if (!entry || !Array.isArray(entry.segments)) return [];
    const actions = new Set(['skip', 'poi']);
    if (s.sbMute) actions.add('mute');
    return entry.segments
      .filter(x => x && Array.isArray(x.segment) && x.segment.length === 2 && Object.hasOwn(BY_NAME, x.category) && typeof x.UUID === 'string' && x.UUID)
      .filter(x => x.cid == null || (cid != null && String(x.cid) === String(cid)))
      .filter(x => actions.has(x.actionType || 'skip') && optionFor(s, x.category) !== 'off')
      .filter(x => x.actionType === 'poi' || (x.segment[1] - x.segment[0]) >= (s.sbMinDuration || 0))
      .map(x => ({UUID: x.UUID, category: x.category, actionType: x.actionType || 'skip', start: Number(x.segment[0]), end: Number(x.segment[1]),
        locked: !!x.locked, votes: x.votes | 0, option: optionFor(s, x.category)}))
      .filter(x => Number.isFinite(x.start) && Number.isFinite(x.end) && x.start >= 0 && x.end >= x.start)
      .sort((a, b) => a.start - b.start);
  }

  /* ---------- merging the sources ---------- */
  /** Do two segments mark the same stretch? Highlights: within 3 s. Ranges: the overlap covers at least half of the shorter one. */
  function sameStretch(a, b) {
    const poiA = a.actionType === 'poi', poiB = b.actionType === 'poi';
    if (poiA || poiB) return poiA && poiB && Math.abs(a.start - b.start) <= 3;
    const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
    return overlap > 0 && overlap >= Math.min(a.end - a.start, b.end - b.start) / 2;
  }
  /** Turn per-source candidates into the list the player acts on.
   * `lists` = {local, server, chapter, ai, danmaku}; `server` is the raw hash-bucket response, the others are arrays of
   * {start, end, category, actionType?, id?, ...}. Sources that are switched off are ignored; where sources overlap,
   * the order local > server > chapter > AI > danmaku decides. Every result carries `source` and `option`. */
  function mergeSources(lists = {}, s, {bvid = null, cid = null} = {}) {
    const kept = [];
    for (const {name} of SOURCES) {
      if (s[srcKey(name)] === false) continue;
      let items;
      if (name === 'server') {
        // The category filter runs inside pickSegments; the source action is applied on top.
        items = pickSegments(lists.server, bvid, cid, s).map(x => ({...x, option: optionForSource(s, 'server', x.category)}));
      } else {
        items = [];
        for (const x of Array.isArray(lists[name]) ? lists[name] : []) {
          if (!x || !Object.hasOwn(BY_NAME, x.category)) continue;
          const start = Number(x.start), actionType = x.actionType || (x.category === 'poi_highlight' ? 'poi' : 'skip');
          const end = actionType === 'poi' ? start : Number(x.end);
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) continue;
          if (actionType === 'mute' && !s.sbMute) continue;
          if (!['skip', 'poi', 'mute'].includes(actionType)) continue;
          if (name !== 'local' && actionType !== 'poi' && end - start < (s.sbMinDuration || 0)) continue;
          items.push({...x, UUID: `${name}:${x.id ?? `${start}-${end}`}`, category: x.category, actionType, start, end,
            locked: false, votes: x.votes | 0, option: optionForSource(s, name, x.category)});
        }
      }
      const earlier = kept.length;
      for (const x of items) {
        if (x.option === 'off') continue;
        let taken = false;
        for (let i = 0; i < earlier && !taken; i++) taken = sameStretch(kept[i], x);
        if (!taken) kept.push({...x, source: name});
      }
    }
    return kept.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  /** What to do at playback time t. `done` = set of UUIDs already skipped or undone (never re-skip those).
   * Returns {type:'skip'|'prompt'|'mute'|null, seg}. Auto skip fires inside [start, end - 0.3);
   * like their scheduler, a seek that lands inside a segment also skips it. */
  function decide(segs, t, done) {
    let mute = null, prompt = null;
    for (const g of segs) {
      if (g.actionType === 'poi') continue;
      if (t < g.start || t >= g.end) continue;
      if (g.actionType === 'mute') {
        if (!done.has(g.UUID) && g.option === 'auto') mute = g;
        else if (!done.has(g.UUID) && g.option === 'manual' && !prompt) prompt = g;
        continue;
      }
      if (done.has(g.UUID)) continue;
      if (g.option === 'auto' && t < g.end - 0.3) return {type: 'skip', seg: g};
      if (g.option === 'manual' && !prompt) prompt = g;
    }
    if (mute) return {type: 'mute', seg: mute};
    if (prompt) return {type: 'prompt', seg: prompt};
    return {type: null, seg: null};
  }
  /** Chain overlapping/adjacent auto segments so one skip clears all of them. */
  function skipTarget(segs, seg, done) {
    let end = seg.end;
    for (let changed = true; changed;) {
      changed = false;
      for (const g of segs) if (g.actionType === 'skip' && g.option === 'auto' && !done.has(g.UUID) && g.start <= end + 0.05 && g.end > end) { end = g.end; changed = true; }
    }
    return end;
  }
  /** The next moment after t at which decide() can change its answer; Infinity when nothing lies ahead.
   * The player wakes up then instead of polling. */
  function nextBoundary(segs, t) {
    let next = Infinity;
    for (const g of segs) {
      if (g.actionType === 'poi') continue;
      for (const b of [g.start, g.end]) if (b > t + 0.01 && b < next) next = b;
    }
    return next;
  }

  /** Anonymous submitter id like theirs (random, local only). */
  function newUserId() {
    const a = new Uint8Array(18); root.crypto.getRandomValues(a);
    return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
  }
  function submission({bvid, cid, userID, duration, start, end, category, version}) {
    const poi = category === 'poi_highlight';
    return {videoID: bvid, cid: String(cid), userID, videoDuration: duration, userAgent: `BiliThrottle/v${version}`,
      segments: [{segment: [start, poi ? start : end], category, actionType: poi ? 'poi' : category === 'jumpscare' ? 'mute' : 'skip'}]};
  }

  function timedSignal(parent, timeout) {
    const deadline = AbortSignal.timeout(timeout);
    if (!parent) return deadline;
    if (AbortSignal.any) return AbortSignal.any([parent, deadline]);
    const controller = new AbortController();
    const abort = ({target}) => {
      parent.removeEventListener('abort', abort);
      deadline.removeEventListener('abort', abort);
      controller.abort(target.reason);
    };
    if (parent.aborted) controller.abort(parent.reason);
    else {
      parent.addEventListener('abort', abort, {once: true});
      deadline.addEventListener('abort', abort, {once: true});
    }
    return controller.signal;
  }

  /* ---------- community servers ---------- */
  // A server that stops answering is left alone for a while, longer after each failure in a row
  // (10 min, 1 h, 6 h, then a day), so a dead address costs at most one request a day.
  const BACKOFF_MS = [10 * 60e3, 60 * 60e3, 6 * 3600e3, 24 * 3600e3];
  const HEALTH_KEY = 'sbServerHealth';
  const usable = (health, base, now) => !(health?.[base]?.until > now);
  function markFailed(health, base, now) {
    const fails = Math.min((health[base]?.fails | 0) + 1, BACKOFF_MS.length);
    health[base] = {fails, until: now + BACKOFF_MS[fails - 1]};
  }
  let submissionServer = '';
  /** Ask the servers in order for the hash bucket of this BV id.
   * Returns {ok: true, data, server} or {ok: false, reason: 'no-server' | 'resting' | 'unreachable'}.
   * With an empty list nothing is requested. `health` ({base: {fails, until}}) is updated in place; `changed` says whether to store it. */
  async function lookup(bvid, {servers = DEFAULT_SERVERS, signal, fetchImpl = root.fetch, timeout = 8000, health = {}, now = Date.now()} = {}) {
    if (!servers.length) return {ok: false, reason: 'no-server', changed: false};
    const live = servers.filter(base => usable(health, base, now));
    if (!live.length) return {ok: false, reason: 'resting', changed: false};
    const prefix = await hashPrefix(bvid);
    let changed = false;
    for (const base of live) {
      signal?.throwIfAborted();
      try {
        const response = await fetchImpl(`${base}/api/skipSegments/${prefix}`, {credentials: 'omit', signal: timedSignal(signal, timeout)});
        // 404 means "nothing in this bucket" only when the body is the API's JSON; a parked domain's 404 page is a failure.
        if (response.status === 200 || response.status === 404) {
          const data = await response.json().catch(() => null);
          if (Array.isArray(data)) {
            if (health[base]) { delete health[base]; changed = true; }
            submissionServer = base;
            return {ok: true, data, server: base, changed};
          }
        } else response.body?.cancel?.().catch(() => {});
      } catch (error) {
        if (signal?.aborted) throw error;
      }
      markFailed(health, base, now); changed = true;
    }
    return {ok: false, reason: 'unreachable', changed};
  }
  /** Low-level request against a server list. Lookups can fail over; a submission gets one attempt, on the server
   * that last answered a lookup (or the first of the list). Resolves to null when the list is empty. */
  async function request(path, init = {}, {fetchImpl = root.fetch, timeout = 8000, servers = DEFAULT_SERVERS} = {}) {
    if (!servers.length) return null;
    const get = (init.method || 'GET').toUpperCase() === 'GET';
    const targets = get ? servers : [servers.includes(submissionServer) ? submissionServer : servers[0]];
    let lastError;
    for (const base of targets) {
      init.signal?.throwIfAborted();
      try {
        const response = await fetchImpl(base + path, {...init, credentials: 'omit', signal: timedSignal(init.signal, timeout)});
        if (get && (response.ok || response.status === 404)) submissionServer = base;
        if (response.status < 500 || base === targets.at(-1)) return response;
        response.body?.cancel?.().catch(() => {});
      } catch (error) { lastError = error; }
    }
    throw lastError;
  }

  /* ---------- your own marks (chrome.storage.local, never synced, never sent anywhere unless you opt in) ---------- */
  // Stored as {[bvid]: {title, segs: [{id, cid, p, start, end, category, actionType, at, submitted?}]}}.
  const LOCAL_KEY = 'sbLocalSegments', LOCAL_MAX = 20000;
  const EXPORT_KIND = 'bilithrottle-sb-segments';
  const round = n => Math.round(n * 1000) / 1000;
  const newId = () => newUserId().slice(0, 12);
  const actionOf = category => category === 'poi_highlight' ? 'poi' : category === 'jumpscare' ? 'mute' : 'skip';
  function cleanLocalSeg(x) {
    if (!x || typeof x !== 'object' || !Object.hasOwn(BY_NAME, x.category)) return null;
    const start = Number(x.start), poi = x.category === 'poi_highlight', end = poi ? start : Number(x.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || (!poi && end - start < 0.5) || end > 86400 * 2) return null;
    const p = Number(x.p);
    return {id: typeof x.id === 'string' && /^[\w-]{4,64}$/.test(x.id) ? x.id : newId(), cid: x.cid == null || x.cid === '' ? null : String(x.cid),
      p: Number.isInteger(p) && p > 0 ? p : 1, start: round(start), end: round(end), category: x.category, actionType: actionOf(x.category),
      at: Number.isFinite(Number(x.at)) && Number(x.at) > 0 ? Number(x.at) : Date.now(), ...(x.submitted ? {submitted: true} : {})};
  }
  function cleanLocal(map) {
    const out = {};
    if (!map || typeof map !== 'object' || Array.isArray(map)) return out;
    for (const [bvid, entry] of Object.entries(map)) {
      if (!/^BV1[0-9A-Za-z]{9}$/.test(bvid) || !entry || !Array.isArray(entry.segs)) continue;
      const segs = entry.segs.map(cleanLocalSeg).filter(Boolean);
      if (segs.length) out[bvid] = {title: typeof entry.title === 'string' ? entry.title.slice(0, 120) : '', segs};
    }
    return out;
  }
  const localCount = map => Object.values(map || {}).reduce((n, e) => n + (e?.segs?.length | 0), 0);
  /** Every mark as one flat list (newest first), for a settings table. */
  function localList(map) {
    const out = [];
    for (const [bvid, entry] of Object.entries(map || {})) for (const g of entry?.segs || []) out.push({bvid, title: entry.title || '', ...g});
    return out.sort((a, b) => b.at - a.at);
  }
  /** Marks for one part of one video. Matched by cid when both sides know it, by part number otherwise. */
  function localFor(map, bvid, cid, page = 1) {
    return (map?.[bvid]?.segs || []).filter(g => g.cid != null && cid != null ? String(g.cid) === String(cid) : (g.p || 1) === page);
  }
  /** Add one mark; returns {map, seg} (seg is null when the input is invalid or the store is full). */
  function localAdd(map, bvid, seg, title = '') {
    const g = cleanLocalSeg(seg);
    if (!g || !/^BV1[0-9A-Za-z]{9}$/.test(String(bvid)) || localCount(map) >= LOCAL_MAX) return {map, seg: null};
    const entry = map?.[bvid] || {title: '', segs: []};
    return {map: {...map, [bvid]: {title: String(title || entry.title || '').slice(0, 120), segs: [...entry.segs, g]}}, seg: g};
  }
  function localUpdate(map, bvid, id, patch) {
    const entry = map?.[bvid];
    if (!entry) return map;
    const segs = entry.segs.map(g => g.id === id ? cleanLocalSeg({...g, ...patch, id: g.id, at: g.at}) || g : g);
    return {...map, [bvid]: {...entry, segs}};
  }
  function localRemove(map, bvid, id) {
    const entry = map?.[bvid];
    if (!entry) return map;
    const segs = entry.segs.filter(g => g.id !== id), next = {...map};
    if (segs.length) next[bvid] = {...entry, segs}; else delete next[bvid];
    return next;
  }
  function localExport(map, now = Date.now()) {
    return {kind: EXPORT_KIND, version: 1, app: 'BiliThrottle', exportedAt: new Date(now).toISOString(), count: localCount(map), videos: cleanLocal(map)};
  }
  /** Merge an export back in. Accepts this extension's own export, or the community API's response shape
   * ([{videoID, segments: [{cid, category, segment: [start, end]}]}]) so saved lookups can be reused.
   * Returns {map, added, skipped, total}; duplicates and invalid rows count as skipped. `replace` starts from empty. */
  function localImport(map, data, {replace = false} = {}) {
    const next = replace ? {} : {...cleanLocal(map)}, touched = new Map();
    let added = 0, total = 0, room = LOCAL_MAX - localCount(next);
    const sign = g => `${g.cid ?? ''}|${g.category}|${Math.round(g.start)}|${Math.round(g.end)}`;
    const put = (bvid, raw, title) => {
      total++;
      const g = cleanLocalSeg(raw);
      if (!g || !/^BV1[0-9A-Za-z]{9}$/.test(String(bvid)) || room <= 0) return;
      let seen = touched.get(bvid);
      if (!seen) {
        const entry = next[bvid] || {title: '', segs: []};
        next[bvid] = {title: entry.title || String(title || '').slice(0, 120), segs: [...entry.segs]};
        touched.set(bvid, seen = {signs: new Set(entry.segs.map(sign)), ids: new Set(entry.segs.map(x => x.id))});
      }
      if (seen.signs.has(sign(g))) return;
      if (seen.ids.has(g.id)) g.id = newId();
      seen.signs.add(sign(g)); seen.ids.add(g.id);
      next[bvid].segs.push(g);
      added++; room--;
    };
    if (data && !Array.isArray(data) && data.kind === EXPORT_KIND && data.videos && typeof data.videos === 'object') {
      for (const [bvid, entry] of Object.entries(data.videos)) for (const g of Array.isArray(entry?.segs) ? entry.segs : []) put(bvid, g, entry.title);
    } else if (Array.isArray(data)) {
      for (const v of data) for (const g of Array.isArray(v?.segments) ? v.segments : []) {
        const [start, end] = Array.isArray(g?.segment) ? g.segment : [];
        put(v?.videoID, {cid: g?.cid, start, end, category: g?.category, at: g?.timeSubmitted}, v?.title);
      }
    } else throw new Error('这不是空降助手的标注文件');
    for (const bvid of touched.keys()) if (!next[bvid].segs.length) delete next[bvid];
    return {map: next, added, skipped: total - added, total};
  }
  const area = () => root.chrome?.storage?.local;
  /** Storage-backed versions of the above, for the player and the settings page. All resolve after the write. */
  const local = Object.freeze({
    key: LOCAL_KEY,
    async load() { return cleanLocal((await area().get(LOCAL_KEY))[LOCAL_KEY]); },
    async save(map) { await area().set({[LOCAL_KEY]: map}); return map; },
    async list() { return localList(await local.load()); },
    async add(bvid, seg, title) { const r = localAdd(await local.load(), bvid, seg, title); if (r.seg) await local.save(r.map); return r.seg; },
    async update(bvid, id, patch) { return local.save(localUpdate(await local.load(), bvid, id, patch)); },
    async remove(bvid, id) { return local.save(localRemove(await local.load(), bvid, id)); },
    async clear() { await area().remove(LOCAL_KEY); },
    async exportText() { return JSON.stringify(localExport(await local.load()), null, 1); },
    async importText(text, options) {
      let data;
      try { data = JSON.parse(text); } catch (_) { throw new Error('文件不是有效的 JSON'); }
      const r = localImport(await local.load(), data, options);
      await local.save(r.map);
      return {added: r.added, skipped: r.skipped, total: r.total};
    }
  });

  /** 125 → "2:05", 3725 → "1:02:05"; with tenths for editing a mark by hand: 3725.5 → "1:02:05.5" (parseTime reads it back). */
  function fmt(t, tenths) {
    const unit = tenths ? 10 : 1, n = Math.round(Math.max(0, t) * unit) / unit, h = Math.floor(n / 3600), m = Math.floor(n % 3600 / 60);
    const s = Math.round((n % 60) * unit) / unit, two = v => `${v < 10 ? '0' : ''}${v}`;
    return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
  }
  /** "1:02:03", "2:30", "2:30.5" or plain seconds → seconds; NaN when it is not a time. For editing a mark by hand. */
  function parseTime(text) {
    const m = String(text ?? '').trim().replace(/：/g, ':').match(/^(?:(\d+):)?(?:(\d+):)?(\d+(?:\.\d+)?)$/);
    if (!m) return NaN;
    const parts = [m[1], m[2], m[3]].filter(x => x != null).map(Number);
    if (parts.length > 1 && parts.slice(1).some(n => n >= 60)) return NaN;
    return parts.reduce((a, n) => a * 60 + n, 0);
  }

  const api = Object.freeze({SERVER: DEFAULT_SERVERS[0] || '', SERVERS: DEFAULT_SERVERS, DEFAULT_SERVERS, MAX_SERVERS, normalizeServer, parseServers, serverList,
    lookup, request, timedSignal, HEALTH_KEY, CATEGORIES, BY_NAME, OPTIONS, OPTION_LABEL, key, SOURCES, SOURCE_BY_NAME, SOURCE_ACTIONS, SOURCE_ACTION_LABEL,
    srcKey, actKey, sourceLabel, defaults, settings, optionFor, optionForSource, sha256, hashPrefix, parseBvid, parsePage, pickSegments, sameStretch, mergeSources,
    decide, skipTarget, nextBoundary, newUserId, submission, LOCAL_KEY, LOCAL_MAX, EXPORT_KIND, cleanLocal, localCount, localList, localFor, localAdd, localUpdate,
    localRemove, localExport, localImport, local, fmt, parseTime});
  root.__BTR_SB_CORE__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
