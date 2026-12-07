/* BiliThrottle 空降助手 — segment sources that need no community server:
 * uploader chapters, danmaku pointers ("空降 2:30") and the optional AI detector's answers.
 * Everything here is original to BiliThrottle; it only produces candidates, sb-core.js merges them.
 *
 * Privacy: chapters and danmaku are read from Bilibili's own public endpoints without cookies; nothing goes anywhere else.
 *
 * This file is part of BiliThrottle and is licensed under the GNU General Public License v3.0
 * or later; see LICENSE.
 */
(function (root) {
  'use strict';
  if (root.__BTR_SB_SOURCES__) return;
  const core = root.__BTR_SB_CORE__ || (typeof require === 'function' ? require('./sb-core.js') : null);
  const round = n => Math.round(n * 1000) / 1000;

  /* ---------- uploader chapters ---------- */
  // Titles are matched after dropping numbering, brackets and punctuation. A keyword only counts in a short title
  // ("广告", "恰饭时间") or as the leading label of a longer one ("广告：某某手机"); "广告学简史" is content, not an ad.
  const CHAPTER_RULES = [
    ['sponsor', /广告|恰饭|赞助|商务|商单|推广|金主|口播|带货|sponsor/i, /^(?:广告|恰饭|赞助|商务|商单|推广|金主|口播)(?:时间|环节|部分|时刻|合作)?$/],
    ['preview', /前情回顾|前情提要|上[期集]回顾|往期回顾|下[期集]预告|预告/, /^(?:前情回顾|前情提要|上[期集]回顾|下[期集]预告)$/],
    ['intro', /片头|开场动画|开头动画|片头曲/, /^(?:片头|片头曲|开场动画|op|opening|intro)$/i],
    ['outro', /片尾|片尾曲|结束画面|鸣谢|致谢|制作人员|staff/i, /^(?:片尾|片尾曲|鸣谢|致谢|ed|ending|outro)$/i],
    ['interaction', /一键三连|求三连|三连/, /^(?:一键三连|求三连|三连)$/]
  ];
  const NOT_AD = /[无没非不免零0](?:有)?(?:广告|恰饭|赞助|推广|商务)|(?:广告|推广)(?:法|学|史|业|行业|公司|人|位|牌|商|设计|创意|策划|投放|费|收入|模式|员)|商务(?:车|舱|座|英语|部|区|楼|本)/;
  const SHORT_TITLE = 10;
  function chapterTitle(text) {
    return String(text ?? '').normalize('NFKC').toLowerCase()
      .replace(/^\s*(?:(?:part|p|ep|chapter|第)\s*)?[0-9一二三四五六七八九十]+\s*(?:部分|[章节集话、.:)\]】-]|\s)+/i, '')
      .replace(/[\s【】\[\]「」『』()《》<>·•|~!?,。.…"'“”‘’#*_:;/\\—–-]+/g, ' ').trim();
  }
  /** Category for a chapter title, or null when the chapter is ordinary content. */
  function classifyChapter(text) {
    const title = chapterTitle(text);
    if (!title || NOT_AD.test(title)) return null;
    const compact = title.replace(/ /g, '');
    for (const [category, contains, exact] of CHAPTER_RULES) {
      if (exact.test(compact)) return category;
      if (!contains.test(title)) continue;
      if (compact.length <= SHORT_TITLE) return category;
      // Longer titles count only when the keyword is the leading label: "广告 某某手机", "片尾 彩蛋".
      const head = title.split(' ')[0];
      if (head.length <= 6 && contains.test(head)) return category;
    }
    return null;
  }
  /** `view_points` from Bilibili's player API → candidates. A chapter that covers most of the video is not a segment. */
  function chapterSegments(viewPoints, {duration = 0} = {}) {
    const out = [];
    for (const v of Array.isArray(viewPoints) ? viewPoints : []) {
      const start = Number(v?.from), end = Number(v?.to), category = classifyChapter(v?.content);
      if (!category || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 1) continue;
      if (duration > 0 && end - start > duration * 0.6) continue;
      out.push({id: `${start}-${end}`, start, end, category, title: String(v.content).trim().slice(0, 40)});
    }
    return out;
  }

  /* ---------- danmaku pointers ---------- */
  const half = text => text.replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
  // Clock times, dates and viewer counts look like timestamps ("现在是 23:23", "15:10 2.1w"); these words give them away.
  const NOISE = /现在|此刻|今[天晚日]|昨[天晚日]|明[天早]|打卡|留影|留念|签到|\d{2,4}\s*年|\d{1,2}\s*月\s*\d{1,2}|\d{1,2}[./]\d{1,2}\s+\d|[早晚]上|凌晨|半夜|中午|[上下]午|北京时间|[0-9.]+\s*[wW万kK]|有人吗|还有人|在线|同接|人在看|倍速|比分|[胜负赢输]/;
  const NEGATION = /(?:别|不要|勿|不能|不用|不许|不建议|不想|没必要|舍不得|不准|不可以|谁).{0,4}(?:跳|快进|空降)/;
  const QUESTION = /[吗么呢?]\s*$|怎么|为什么|为啥/;
  // Pointers at a highlight, or announcements that an ad is starting, are not "skip to here".
  const NOT_SKIP = /高能|名场面|泪目|笑点|精彩|经典|(?:广告|恰饭).{0,3}(?:开始|来了|预警|警告|要来)|(?:开始|有|插)(?:广告|恰饭)|开始恰/;
  const KEYWORD = /空降|传送|降落|指路|坐标|跳[到至过]|快进|直达|省流|正片|广告|恰饭|赞助|进度条|拖到|拉到|→|->|➡|=>|电梯|航班|国道|高速|列车|号线|飞船|公交|巴士|下车/;
  const FILLER = /谢谢|感谢|多谢|不谢|不客气|指挥官|好人|一生平安|兄弟们?|家人们?|各位|大家|君|[\s,.!~…\-—:;、。，！～：；'"“”()（）]/g;
  const CLOCK = /(?<!\d)(?<!\d[:.])(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?![\d:])/g;
  const SPOKEN = /(?<!\d)(?:(\d{1,2})\s*(?:小时|时)\s*)?(\d{1,3})\s*分(?:钟)?\s*(?:([0-5]?\d)\s*秒?|(半))?(?![\d字个人块元币])/g;
  // Danmaku slang packs the time into a number: "航班612", "612 国道", "G612 高速" all mean 6:12.
  const CODE = /(?:航班|飞船|列车|公交|巴士|国道|高速|电梯)\s*[A-Za-z]?(\d{3,5})(?!\d)|(?<![\d.])[A-Za-z]?(\d{3,5})\s*(?:号|次|路)?\s*(?:航班|飞船|列车|公交|巴士|国道|高速|号线|电梯)/;
  function findTimes(s) {
    const out = [];
    for (const m of s.matchAll(CLOCK)) {
      const h = m[1] == null ? 0 : Number(m[1]), min = Number(m[2]);
      if (m[1] != null && min >= 60) continue;
      out.push({at: m.index, len: m[0].length, v: h * 3600 + min * 60 + Number(m[3])});
    }
    for (const m of s.matchAll(SPOKEN)) {
      if (m[3] == null && !m[4] && !/分钟/.test(m[0])) continue; // a bare "10分" is usually a score
      if (out.some(x => m.index < x.at + x.len && x.at < m.index + m[0].length)) continue;
      out.push({at: m.index, len: m[0].length, v: (m[1] == null ? 0 : Number(m[1])) * 3600 + Number(m[2]) * 60 + (m[4] ? 30 : Number(m[3] || 0))});
    }
    return out.sort((a, b) => a.at - b.at);
  }
  function codeTime(s) {
    const m = s.match(CODE), digits = m && (m[1] || m[2]);
    if (!digits) return null;
    const sec = Number(digits.slice(-2)), min = Number(digits.slice(-4, -2)), hour = digits.length === 5 ? Number(digits[0]) : 0;
    return sec < 60 && (hour === 0 || min < 60) ? hour * 3600 + min * 60 + sec : null;
  }
  /** Read one danmaku. Returns {target, from, strong} when it tells viewers to jump to a time, else null.
   * `strong` = it says so in words ("空降 2:30"); a bare "2:30" must be the whole danmaku to count.
   * `from` is set for "1:20-2:30" style ranges. */
  function parsePointer(text) {
    if (typeof text !== 'string') return null;
    const s = half(text).trim();
    if (!s || s.length > 40 || NOISE.test(s) || NEGATION.test(s) || QUESTION.test(s) || NOT_SKIP.test(s)) return null;
    const strong = KEYWORD.test(s), found = findTimes(s);
    if (!found.length) {
      const target = strong ? codeTime(s) : null;
      return target == null ? null : {target, from: null, strong: true};
    }
    if (found.length > 2) return null;
    if (found.length === 2) {
      const [a, b] = found, between = s.slice(a.at + a.len, b.at);
      return b.v > a.v && between.length <= 4 && (strong || /^[\s\-~—–到至→>]+$/.test(between)) ? {target: b.v, from: a.v, strong: true} : null;
    }
    const [one] = found, rest = (s.slice(0, one.at) + s.slice(one.at + one.len)).replace(FILLER, '');
    if (strong) return {target: one.v, from: null, strong: true};
    return rest ? null : {target: one.v, from: null, strong: false};
  }
  const xmlText = s => s.replace(/&(amp|lt|gt|quot|apos|#39|#x27);/g, (_, e) => ({amp: '&', lt: '<', gt: '>', quot: '"'})[e] || "'");
  /** Bilibili's danmaku XML → [{t, text, user}] (t = seconds into the video, user = the sender hash the XML carries). */
  function parseDanmakuXml(xml) {
    const out = [];
    for (const m of String(xml || '').matchAll(/<d p="([^"]*)">([^<]*)<\/d>/g)) {
      const p = m[1].split(','), t = Number(p[0]);
      if (Number.isFinite(t) && t >= 0) out.push({t, text: xmlText(m[2]), user: p[6] || ''});
    }
    return out;
  }
  /** Keep only the danmaku that point somewhere: [{t, target, from, strong, user}]. Small enough to hold per video. */
  function danmakuPointers(list) {
    const out = [];
    (Array.isArray(list) ? list : []).forEach((d, i) => {
      const p = parsePointer(d?.text), t = Number(d?.t);
      if (p && Number.isFinite(t)) out.push({t, target: p.target, from: p.from, strong: p.strong, user: d.user || `#${i}`});
    });
    return out;
  }
  const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; };
  const TOLERANCE = 3, START_WINDOW = 15;
  /** Vote. Pointers aimed at the same time (± 3 s) from at least `minVotes` different senders make a segment: it starts
   * where those danmaku bunch up (or at the start they name) and ends at the time they point to.
   * Real videos carry few of these (the public danmaku list is a sample of about 3000), so the default bar is low;
   * what keeps clock times out is that the senders must agree on the target and stand close together in the video. */
  function danmakuSegments(pointers, {duration = 0, minVotes = 3, max = 4} = {}) {
    const maxSpan = duration > 0 ? Math.min(900, Math.max(60, duration * 0.6)) : 900;
    let pool = (Array.isArray(pointers) ? pointers : []).filter(p => {
      const begin = p.from != null && p.from < p.target ? p.from : p.t;
      return p.target > p.t + 5 && (!duration || p.target <= duration + 1) && p.target - begin <= maxSpan && p.target - begin >= 5;
    });
    const out = [];
    while (pool.length && out.length < max) {
      let best = null;
      for (const centre of new Set(pool.map(p => p.target))) {
        const byUser = new Map();
        for (const p of pool) {
          if (Math.abs(p.target - centre) > TOLERANCE) continue;
          const seen = byUser.get(p.user);
          if (!seen || (p.strong && !seen.strong) || (p.strong === seen.strong && p.t < seen.t)) byUser.set(p.user, p);
        }
        const exact = pool.filter(p => p.target === centre).length;
        if (!best || byUser.size > best.votes || (byUser.size === best.votes && exact > best.exact)) best = {centre, votes: byUser.size, exact, members: [...byUser.values()]};
      }
      if (!best || best.votes < minVotes) break;
      pool = pool.filter(p => Math.abs(p.target - best.centre) > TOLERANCE);
      const strong = best.members.filter(p => p.strong).length;
      const end = best.centre;
      const named = best.members.filter(p => p.from != null && p.from < end).map(p => p.from);
      let start = null;
      if (named.length >= 2 && named.length >= best.votes * 0.3) start = median(named);
      else {
        const times = best.members.filter(p => p.from == null).map(p => p.t).sort((a, b) => a - b), need = Math.max(2, Math.ceil(times.length * 0.3));
        for (let i = 0; i + need - 1 < times.length; i++) if (times[i + need - 1] - times[i] <= START_WINDOW) { start = times[i]; break; }
      }
      if (start == null || end - start < 5 || end - start > maxSpan) continue;
      start = round(Math.max(0, start));
      if (out.some(x => Math.min(x.end, end) - Math.max(x.start, start) > 0)) continue;
      out.push({id: `${start}-${end}`, start, end, category: 'sponsor', votes: best.votes, strong});
    }
    return out.sort((a, b) => a.start - b.start);
  }

  /* ---------- AI detector answers ---------- */
  /** Sanitise the AI module's reply ({ok, segments: [{start, end, category, reason, confidence}]}) into candidates. */
  function aiSegments(reply, {duration = 0} = {}) {
    const out = [];
    for (const x of reply?.ok && Array.isArray(reply.segments) ? reply.segments : []) {
      const start = Number(x?.start), end = Number(x?.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 3 || (duration > 0 && end > duration + 1)) continue;
      const category = core && Object.hasOwn(core.BY_NAME, x.category) && x.category !== 'poi_highlight' ? x.category : 'sponsor';
      const confidence = Number(x.confidence);
      out.push({id: `${round(start)}-${round(end)}`, start: round(start), end: round(end), category,
        reason: typeof x.reason === 'string' ? x.reason.slice(0, 80) : '', ...(Number.isFinite(confidence) ? {confidence} : {})});
      if (out.length >= 12) break;
    }
    return out;
  }
  // Answers are kept per bvid:cid so the same video is never paid for twice; least recently used entries drop out.
  const AI_CACHE_KEY = 'sbAiCache', AI_CACHE_MAX = 500, DAY = 86400e3;
  /** Returns {hit, segments, touched}: `touched` is the cache to store back when the entry's timestamp was refreshed. */
  function aiCacheGet(cache, id, now = Date.now()) {
    const entry = cache && typeof cache === 'object' ? cache[id] : null;
    if (!entry || !Array.isArray(entry.segments)) return {hit: false, segments: [], touched: null};
    return {hit: true, segments: entry.segments, touched: now - (entry.t || 0) > DAY ? {...cache, [id]: {...entry, t: now}} : null};
  }
  function aiCachePut(cache, id, segments, now = Date.now(), max = AI_CACHE_MAX) {
    const next = {...(cache && typeof cache === 'object' ? cache : {}), [id]: {t: now, segments}};
    const ids = Object.keys(next);
    if (ids.length > max) for (const old of ids.sort((a, b) => (next[a].t || 0) - (next[b].t || 0)).slice(0, ids.length - max)) delete next[old];
    return next;
  }

  /* ---------- fetching (Bilibili's own public endpoints, no cookies, no wbi signature needed) ---------- */
  const signalFor = (signal, timeout) => core?.timedSignal ? core.timedSignal(signal, timeout) : signal;
  // Returned instead of data when Bilibili's rate limiter (HTTP 412 / 403) answers: the caller backs off, it does not try another door.
  const LIMITED = 'limited';
  /** Chapters of one part: the `view_points` array, [] when the video has none, null when the request failed, LIMITED when rate-limited. */
  async function fetchChapters(bvid, cid, {signal, fetchImpl = root.fetch, timeout = 8000} = {}) {
    for (const path of ['x/player/v2', 'x/player/wbi/v2']) {
      try {
        const r = await fetchImpl(`https://api.bilibili.com/${path}?bvid=${bvid}&cid=${cid}`, {credentials: 'omit', signal: signalFor(signal, timeout)});
        if (!r.ok) { if (r.status === 412 || r.status === 403) return LIMITED; continue; }
        const j = await r.json();
        if (j?.code === 0) return Array.isArray(j.data?.view_points) ? j.data.view_points : [];
      } catch (error) { if (signal?.aborted) throw error; }
    }
    return null;
  }
  /** Danmaku of one part as [{t, text, user}], null when it could not be fetched, LIMITED when rate-limited. */
  async function fetchDanmaku(cid, {signal, fetchImpl = root.fetch, timeout = 12000} = {}) {
    for (const url of [`https://api.bilibili.com/x/v1/dm/list.so?oid=${cid}`, `https://comment.bilibili.com/${cid}.xml`]) {
      try {
        const r = await fetchImpl(url, {credentials: 'omit', signal: signalFor(signal, timeout)});
        if (r.ok) return parseDanmakuXml(await r.text());
        if (r.status === 412 || r.status === 403) return LIMITED;
      } catch (error) { if (signal?.aborted) throw error; }
    }
    return null;
  }

  const api = Object.freeze({classifyChapter, chapterSegments, parsePointer, parseDanmakuXml, danmakuPointers, danmakuSegments, aiSegments,
    AI_CACHE_KEY, AI_CACHE_MAX, aiCacheGet, aiCachePut, LIMITED, fetchChapters, fetchDanmaku});
  root.__BTR_SB_SOURCES__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
