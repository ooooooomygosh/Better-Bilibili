/* BiliThrottle 观看记录: pure bookkeeping for how much was watched, by day, week, month and year. Local only
 * (chrome.storage.local), written by the service worker alone; the records page, the popup and the content scripts read.
 *  - days are local calendar dates "YYYY-MM-DD" (built with new Date(y, m, d + n), so DST never shifts a day);
 *  - weeks start on Monday 00:00 local time and are named after that Monday's date;
 *  - a video counts once per day after 10 s of real playback (the same rule as the quota).
 * In memory: {v:1, days:{"2026-10-12":{s,n,h:[24],up:{mid:[name,s]},b,e?,ids?:[...],p?:{id:s}}}, brake:"tag", noticed:"weekKey"}
 * In storage, one small key per day, so a tick rewrites a few hundred bytes:
 *   "watchDay:2026-10-12" -> {s,n,h,up,b,e?,ids?,p?}      "watchStatsMeta" -> {v:2, brake, noticed, tidy}
 * Days are kept for five years. The last ten weeks keep up to 30 uploaders a day, older days their top 8.
 * `e: 1` marks a day that was not measured but estimated from the reader's own B 站 history (see fromHistory).
 * The single `watchStats` blob of 2.6–2.8 is still read, and moved over once by the service worker.
 */
(function (root) {
  'use strict';
  const defaults = Object.freeze({statsEnabled: true, statsWeeklyNotice: true});
  const YEARS_KEPT = 5, DETAIL_WEEKS = 10, OLD_UPS = 8, MAX_UPS = 30, MAX_IDS = 400, MAX_PENDING = 20, COUNT_AFTER = 10, MAX_TICK = 30, DAY_MAX = 86400;
  const int = (v, lo, hi, d = 0) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  const pad = n => String(n).padStart(2, '0');
  const KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

  const settings = (raw = {}) => ({statsEnabled: raw.statsEnabled !== false, statsWeeklyNotice: raw.statsWeeklyNotice !== false});
  const dayKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const parse = key => {
    const m = KEY.exec(key || '');
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return dayKey(d.getTime()) === key ? d : null;
  };
  const validId = id => typeof id === 'string' && /^[\w:/.\-]{1,120}$/.test(id) && !['__proto__', 'constructor', 'prototype'].includes(id);
  const addDays = (key, n) => { const d = parse(key); return d ? dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime()) : null; };
  /** Monday of the week containing ts (or a day key), as a day key. */
  function weekKey(at) {
    const d = typeof at === 'string' ? parse(at) : new Date(at);
    if (!d || !Number.isFinite(d.getTime())) return null;
    return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7).getTime());
  }
  const weekDays = wk => Array.from({length: 7}, (_, i) => addDays(wk, i));

  function cleanDay(raw, keepIds, maxUps = MAX_UPS) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const d = {s: int(r.s, 0, DAY_MAX), n: int(r.n, 0, 5000), h: Array.from({length: 24}, (_, i) => int(Array.isArray(r.h) ? r.h[i] : 0, 0, DAY_MAX)), up: {}, b: int(r.b, 0, 1000)};
    const ups = Object.entries(r.up && typeof r.up === 'object' ? r.up : {})
      .filter(([mid, v]) => /^\d{1,20}$/.test(mid) && Array.isArray(v))
      .map(([mid, v]) => [mid, [String(v[0] || '').slice(0, 40), int(v[1], 0, DAY_MAX)]])
      .sort((a, b) => b[1][1] - a[1][1]).slice(0, maxUps);
    for (const [mid, v] of ups) d.up[mid] = v;
    if (r.e) d.e = 1;
    if (keepIds) {
      d.ids = Array.isArray(r.ids) ? [...new Set(r.ids.filter(validId))].slice(-MAX_IDS) : [];
      d.p = {}; for (const [id, s] of Object.entries(r.p && typeof r.p === 'object' ? r.p : {}).filter(([id]) => validId(id)).slice(-MAX_PENDING)) d.p[id] = int(s, 0, DAY_MAX);
    }
    return d;
  }

  /** The first day still kept: the Monday of the week five years ago. */
  function oldestDay(now) {
    const d = new Date(now);
    return weekKey(new Date(d.getFullYear() - YEARS_KEPT, d.getMonth(), d.getDate()).getTime());
  }

  /** Normalise storage: drop days outside the kept years (and future days), keep the per-video lists only for
   * today (older days only need their count). */
  function normalize(raw, now) {
    const r = raw && typeof raw === 'object' ? raw : {}, days = r.days && typeof r.days === 'object' ? r.days : {};
    const today = dayKey(now), oldest = oldestDay(now);
    const out = {v: 1, days: {}, brake: typeof r.brake === 'string' ? r.brake.slice(0, 60) : '', noticed: KEY.test(r.noticed || '') ? r.noticed : ''};
    // A flush may cover the last few seconds of yesterday. Retain its dedupe state for
    // one maximum tick past midnight, so that final flush cannot count a video twice.
    const recent = dayKey(now - MAX_TICK * 1000);
    for (const k of Object.keys(days).filter(k => parse(k) && k >= oldest && k <= today).sort()) out.days[k] = cleanDay(days[k], k === today || k === recent);
    return out;
  }

  const cleanUp = up => {
    const mid = String(up?.mid ?? ''), name = String(up?.name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return /^\d{1,20}$/.test(mid) && name ? {mid, name} : null;
  };

  /** Record the playback interval ENDING at `now`. Split a flush across local hours / days
   * instead of putting all its seconds into the arrival time's bucket. At most 30 iterations,
   * using real timestamps so DST jumps and repeated hours retain the elapsed seconds. */
  function tick(raw, now, seconds, id, up) {
    const st = normalize(raw, now), total = int(seconds, 0, MAX_TICK), u = cleanUp(up);
    const buckets = new Map();
    for (let i = 0; i < total; i++) {
      const at = now - (total - i) * 1000, k = dayKey(at), h = new Date(at).getHours(), key = `${k}:${h}`;
      const b = buckets.get(key) || {k, h, add: 0}; b.add++; buckets.set(key, b);
    }
    for (const {k, h, add: requested} of buckets.values()) {
      const d = st.days[k] || (st.days[k] = cleanDay(null, true));
      // Real playback on an estimated day: the measured part starts from zero.
      if (d.e) { Object.assign(d, cleanDay(null, true)); delete d.e; }
      // Concurrent tabs and a repeated DST hour can exceed 3600 seconds in one bucket.
      const add = Math.min(requested, DAY_MAX - d.s);
      if (add <= 0) continue;
      d.s += add; d.h[h] += add;
      if (validId(id) && !d.ids.includes(id)) {
        const total = (d.p[id] || 0) + add;
        if (total >= COUNT_AFTER) { delete d.p[id]; d.ids = [...d.ids, id].slice(-MAX_IDS); d.n++; }
        else { d.p[id] = total; const ks = Object.keys(d.p); if (ks.length > MAX_PENDING) delete d.p[ks[0]]; }
      }
      if (u) {
        const prev = d.up[u.mid];
        if (prev) { prev[0] = u.name; prev[1] = Math.min(DAY_MAX, prev[1] + add); }
        else {
          const mids = Object.keys(d.up);
          // Bounded per-day uploader detail; weekly totals always retain all seconds.
          if (mids.length >= MAX_UPS) {
            const low = mids.reduce((a, b) => d.up[a][1] <= d.up[b][1] ? a : b);
            if (d.up[low][1] <= add) { delete d.up[low]; d.up[u.mid] = [u.name, add]; }
          } else d.up[u.mid] = [u.name, add];
        }
      }
    }
    return st;
  }

  /** Count one "踩刹车" (limit reached / Pomodoro break). `tag` identifies the event so several tabs, or
   * repeated checks of the same block, count it once. */
  function brake(raw, now, tag) {
    const st = normalize(raw, now);
    if (!tag || st.brake === tag) return st;
    const k = dayKey(now), d = st.days[k] || (st.days[k] = cleanDay(null, true));
    d.b++; st.brake = String(tag).slice(0, 60);
    return st;
  }
  /** Stable tag of a focus-core block, or '' for none. */
  const brakeTag = block => !block ? '' : `${block.kind}:${block.kind === 'break' ? block.until : block.resetAt}`;

  /** Add up the given days. `upto` (an index into `keys`) limits the totals to the first days, for a fair
   * "same span" comparison with a period still in progress; `days` always lists every day. */
  function sum(raw, keys, upto = keys.length - 1) {
    const days = raw && raw.days || {}, ups = new Map();
    const out = {days: [], seconds: 0, videos: 0, brakes: 0, hours: Array(24).fill(0), ups: [], longest: null, activeDays: 0, lateDays: 0, estimated: 0};
    keys.forEach((k, i) => {
      const d = cleanDay(days[k] || null);
      out.days.push({key: k, seconds: d.s, videos: d.n, brakes: d.b, ...(d.e ? {estimated: true} : {})});
      if (i > upto) return;
      out.seconds += d.s; out.videos += d.n; out.brakes += d.b;
      if (d.s >= 60) out.activeDays++;
      if (d.e) out.estimated++;
      if (d.h[23] || d.h[0] || d.h[1] || d.h[2] || d.h[3] || d.h[4]) out.lateDays++;
      d.h.forEach((v, h) => { out.hours[h] += v; });
      for (const [mid, [name, s]] of Object.entries(d.up)) { const u = ups.get(mid) || {mid, name, seconds: 0}; u.seconds += s; u.name = name || u.name; ups.set(mid, u); }
      if (d.s > 0 && (!out.longest || d.s > out.longest.seconds)) out.longest = {key: k, seconds: d.s};
    });
    out.ups = [...ups.values()].sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name)).slice(0, 5);
    out.peakHour = out.hours.some(s => s > 0) ? out.hours.indexOf(Math.max(...out.hours)) : -1;
    return out;
  }
  /** The week starting at Monday `wk`. */
  const week = (raw, wk, upto = 6) => ({week: wk, ...sum(raw, weekDays(wk), upto)});

  /* ---------- day / week / month / year ----------
     A period is {kind, key}; its key is its first day: 2026-12-21 (day, week), 2026-12-01 (month), 2026-01-01 (year). */
  const KINDS = Object.freeze(['day', 'week', 'month', 'year']);
  function periodKey(kind, at) {
    const k = typeof at === 'string' ? at : dayKey(at);
    if (!parse(k)) return null;
    return kind === 'day' ? k : kind === 'week' ? weekKey(k) : kind === 'month' ? k.slice(0, 8) + '01' : kind === 'year' ? k.slice(0, 5) + '01-01' : null;
  }
  function stepPeriod(kind, key, n) {
    const d = parse(key);
    if (!d) return null;
    if (kind === 'day' || kind === 'week') return addDays(key, n * (kind === 'week' ? 7 : 1));
    return dayKey(new Date(kind === 'year' ? d.getFullYear() + n : d.getFullYear(), kind === 'year' ? 0 : d.getMonth() + n, 1).getTime());
  }
  function periodDays(kind, key) {
    const out = [], end = stepPeriod(kind, key, 1);
    for (let k = key; k && k < end; k = addDays(k, 1)) out.push(k);
    return out;
  }
  /** "2026年12月23日 周三", "12月21日 – 12月27日", "2026年12月", "2026年" */
  function periodName(kind, key) {
    const d = parse(key);
    if (!d) return '';
    if (kind === 'week') return range(key);
    return `${d.getFullYear()}年${kind === 'year' ? '' : `${d.getMonth() + 1}月`}${kind === 'day' ? `${d.getDate()}日 ${WEEKDAY[(d.getDay() + 6) % 7]}` : ''}`;
  }
  const NOW_NAME = {day: '今天', week: '本周', month: '本月', year: '今年'}, LAST_NAME = {day: '前一天', week: '上周', month: '上个月', year: '去年'};
  /** The first day with any record, or ''. */
  const firstDay = raw => Object.keys(raw?.days || {}).filter(k => Number(raw.days[k]?.s) > 0).sort()[0] || '';

  /** Everything the records page shows for one period, with a comparison that is fair: a period still in progress
   * is compared without today, against the same number of days of the one before, and only if that one was
   * recorded from its start. */
  function period(raw, kind, key, now) {
    const today = dayKey(now), keys = periodDays(kind, key), current = periodKey(kind, now) === key, at = current ? keys.indexOf(today) : keys.length - 1;
    const prevKey = stepPeriod(kind, key, -1), prevKeys = periodDays(kind, prevKey);
    const cur = sum(raw, keys, at), before = sum(raw, prevKeys);
    const upto = current ? at - 1 : at, first = firstDay(raw);
    let cmp = {delta: 0, pct: 0, mood: 'none', text: ''}, base = 0;
    if (first && first <= prevKey && before.seconds && upto >= 0) {
      const a = current ? sum(raw, keys, upto) : cur, b = current ? sum(raw, prevKeys, Math.min(upto, prevKeys.length - 1)) : before;
      base = b.seconds; cmp = compare(a, b, `${LAST_NAME[kind]}${current ? '同期' : ''}`);
      if (current && cmp.text) cmp = {...cmp, text: `截至昨天，${cmp.text}`};
    }
    return {kind, key, name: periodName(kind, key), current, elapsed: at + 1, nowName: NOW_NAME[kind], lastName: LAST_NAME[kind], prevKey, prev: before, cmp, base, ...cur};
  }

  /** The bars of a period: hours of a day, days of a week or month, months of a year. */
  function bars(raw, p, now) {
    const today = dayKey(now);
    if (p.kind === 'day') return p.hours.map((s, h) => ({key: String(h), label: String(h), seconds: s, now: p.current && h === new Date(now).getHours(), later: p.current && h > new Date(now).getHours()}));
    if (p.kind !== 'year') return p.days.map((d, i) => ({key: d.key, label: p.kind === 'week' ? WEEKDAY[i] : String(i + 1), seconds: d.seconds, videos: d.videos, estimated: d.estimated, before: p.kind === 'week' ? p.prev.days[i]?.seconds || 0 : 0, now: d.key === today, later: d.key > today, open: 'day'}));
    const months = m => Array.from({length: 12}, (_, i) => m.reduce((n, d) => n + (+d.key.slice(5, 7) === i + 1 ? d.seconds : 0), 0)), cur = months(p.days), old = months(p.prev.days);
    return cur.map((s, i) => { const key = `${p.key.slice(0, 4)}-${pad(i + 1)}-01`; return {key, label: `${i + 1}月`, seconds: s, before: old[i], now: periodKey('month', now) === key, later: key > today, open: 'month'}; });
  }

  /* ---------- the year at a glance ---------- */
  const NICE = [5, 10, 15, 20, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480, 600, 720].map(m => m * 60);
  /** Three rising limits (seconds) that split the days with viewing into four shades, near this reader's own quarters. */
  function shades(raw) {
    const v = Object.values(raw?.days || {}).map(d => Number(d?.s) || 0).filter(s => s >= 60).sort((a, b) => a - b);
    if (v.length < 8) return [1800, 3600, 7200];
    const out = [];
    for (const q of [.25, .5, .75]) {
      const x = v[Math.floor((v.length - 1) * q)];
      out.push(NICE.find(n => n >= x && n > (out.at(-1) || 0)) || (out.at(-1) || 0) + 3600);
    }
    return out;
  }
  const shade = (s, limits) => s < 60 ? 0 : 1 + limits.filter(l => s >= l).length;
  /** Week columns from the week of `from` to the week of `to`: {weeks:[[7 cells]], months:[{at, label}]}. A cell outside
   * [from, to] is null. */
  function calendar(raw, from, to, limits = shades(raw)) {
    const weeks = [], months = [], days = raw?.days || {};
    for (let wk = weekKey(from); wk && wk <= to; wk = addDays(wk, 7)) {
      const keys = weekDays(wk), first = keys.find(k => k >= from && k.endsWith('-01') && k <= to);
      if (first || !weeks.length) months.push({at: weeks.length, label: `${+(first || from).slice(5, 7)}月`, year: +(first || from).slice(0, 4)});
      weeks.push(keys.map(k => k < from || k > to ? null : {key: k, seconds: Number(days[k]?.s) || 0, videos: Number(days[k]?.n) || 0, level: shade(Number(days[k]?.s) || 0, limits), ...(days[k]?.e ? {estimated: true} : {})}));
    }
    // The first label gives way when the next month starts right after it.
    if (months.length > 1 && months[1].at - months[0].at < 3) months.shift();
    return {weeks, months, limits};
  }

  /** Days estimated from B 站's own history list ({view_at, progress, duration, author_mid, author_name, history}): each
   * video on the day it was last opened, for as long as it had been played. Rough by nature: watching the same video
   * twice counts once, and skipping ahead counts as watched. */
  function fromHistory(list, now) {
    const days = {}, oldest = oldestDay(now), today = dayKey(now);
    for (const it of Array.isArray(list) ? list : []) {
      const at = Number(it?.view_at) * 1000, k = Number.isFinite(at) && at > 0 ? dayKey(at) : '', length = int(it?.duration, 0, DAY_MAX);
      if (!k || k < oldest || k >= today || !length || !['archive', 'pgc', 'cheese'].includes(it.history?.business || 'archive')) continue;
      const got = Number(it.progress) < 0 ? length : int(it.progress, 0, length);
      if (got < COUNT_AFTER) continue;
      const d = days[k] || (days[k] = {...cleanDay(null), e: 1}), h = new Date(at).getHours(), add = Math.min(got, DAY_MAX - d.s);
      d.s += add; d.n++; d.h[h] += add;
      const u = cleanUp({mid: it.author_mid, name: it.author_name});
      if (u) d.up[u.mid] = [u.name, (d.up[u.mid]?.[1] || 0) + add];
    }
    return days;
  }
  const hasData = raw => Object.values(raw?.days || {}).some(d => Number(d?.s) > 0);

  /** Duration as people say it: "6 小时 40 分", "38 分钟", "不到 1 分钟". */
  function fmt(sec) {
    const m = Math.floor(Math.max(0, Number(sec) || 0) / 60);
    if (!m) return sec > 0 ? '不到 1 分钟' : '0 分钟';
    return m >= 60 ? `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}` : `${m} 分钟`;
  }
  /** "10月12日 – 10月18日" */
  function range(wk) {
    const a = parse(wk), b = parse(addDays(wk, 6));
    if (!a || !b) return '';
    return `${a.getMonth() + 1}月${a.getDate()}日 – ${b.getMonth() + 1}月${b.getDate()}日`;
  }
  const WEEKDAY = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

  /** One period against the one before: {delta (s), pct (signed, rounded), mood: 'down'|'up'|'flat'|'first'|'none', text}. */
  function compare(cur, prev, name = '上周') {
    const a = cur.seconds, b = prev.seconds, delta = a - b;
    if (!a && !b) return {delta: 0, pct: 0, mood: 'none', text: ''};
    if (!b) return {delta, pct: 0, mood: 'first', text: `${name}没有记录`};
    const pct = Math.round(delta / b * 100);
    if (Math.abs(pct) < 5) return {delta, pct, mood: 'flat', text: `和${name}差不多`};
    if (delta < 0) return {delta, pct, mood: 'down', text: `比${name}少看 ${fmt(-delta)}`};
    return {delta, pct, mood: 'up', text: pct < 200 ? `比${name}多看 ${fmt(delta)}` : `是${name}的 ${Math.round(a / b * 10) / 10} 倍`};
  }

  /** Once a week, on the first B 站 visit after the week rolls over: should last week's total be shown?
   * Returns {show, seconds, week, next} where `next` is the storage to write (marks this week as noticed). */
  function notice(raw, now) {
    const st = normalize(raw, now), wk = weekKey(now);
    if (st.noticed === wk) return {show: false, next: null};
    const last = addDays(wk, -7), w = week(st, last);
    st.noticed = wk;
    return {show: w.seconds >= 60, seconds: w.seconds, week: last, next: st};
  }

  function shareText(p, {hideUps = true} = {}) {
    const lines = [`我的 B 站观看记录 · ${p.name}`, `看了 ${fmt(p.seconds)}，${p.videos} 个视频`];
    if (p.cmp?.text) lines.push(p.cmp.text);
    if (!hideUps && p.ups[0]) lines.push(`看得最多的 UP：${p.ups[0].name}，${fmt(p.ups[0].seconds)}`);
    lines.push('哔哩节流阀 https://github.com/ooooooomygosh/Better-Bilibili');
    return lines.join('\n');
  }
  // Deliberately excludes uploader names, ids and watch history. The date is generated by the period functions and all
  // remaining cells are numeric (the last one a fixed word), so spreadsheet formulas cannot enter it.
  function toCSV(p) {
    return '\ufeff日期,观看秒数,视频数,踩刹车次数,来源\r\n' + p.days.slice(0, p.elapsed ?? p.days.length)
      .map(d => `${d.key},${d.seconds},${d.videos},${d.brakes},${d.estimated ? '估算' : '记录'}`).join('\r\n') + '\r\n';
  }

  /* ---------- storage layout ---------- */
  const DAY_PREFIX = 'watchDay:', META_KEY = 'watchStatsMeta', LEGACY_KEY = 'watchStats';
  const storageKey = day => DAY_PREFIX + day;
  /** The keys of the days from `from` (default: the oldest kept day) to today, oldest first. */
  function dayKeys(now, from = oldestDay(now)) {
    const out = [], today = dayKey(now);
    for (let k = from; k && k <= today; k = addDays(k, 1)) out.push(k);
    return out;
  }
  /** Every chrome.storage.local key that holds records, or only those of the last `days` days. */
  const storageKeys = (now, days) => [LEGACY_KEY, META_KEY, ...dayKeys(now, days ? addDays(dayKey(now), 1 - days) : undefined).map(storageKey)];
  const meta = raw => {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {v: 2, brake: typeof r.brake === 'string' ? r.brake.slice(0, 60) : '', noticed: KEY.test(r.noticed || '') ? r.noticed : '', tidy: parse(r.tidy) ? r.tidy : ''};
  };
  /** The in-memory shape from whatever storage.local returned for storageKeys(now). A legacy blob that has not
   * been moved yet is merged in; for a day present in both, the copy with more seconds wins. */
  function assemble(items, now) {
    const it = items && typeof items === 'object' ? items : {}, legacy = it[LEGACY_KEY] && typeof it[LEGACY_KEY] === 'object' ? it[LEGACY_KEY] : null;
    const m = it[META_KEY] && typeof it[META_KEY] === 'object' ? it[META_KEY] : null;
    const days = {...(legacy && legacy.days && typeof legacy.days === 'object' ? legacy.days : {})};
    for (const key of Object.keys(it)) {
      if (!key.startsWith(DAY_PREFIX)) continue;
      const k = key.slice(DAY_PREFIX.length), d = it[key];
      if (d && typeof d === 'object' && !(Number(days[k]?.s) > Number(d.s))) days[k] = d;
    }
    return normalize({days, brake: m ? m.brake : legacy?.brake, noticed: [m?.noticed, legacy?.noticed].filter(v => KEY.test(v || '')).sort().pop()}, now);
  }
  /** Day keys that were inside the kept range on `tidy` (the last housekeeping day) and are outside it now. */
  function staleKeys(tidy, now) {
    const out = [], end = oldestDay(now);
    for (let k = parse(tidy) ? oldestDay(parse(tidy).getTime()) : null; k && k < end && out.length < 800; k = addDays(k, 1)) out.push(k);
    return out;
  }
  /** A stored day without its per-video lists: all that a finished day needs. Past the detail weeks, fewer uploaders. */
  const compactDay = (raw, old) => cleanDay(raw, false, old ? OLD_UPS : MAX_UPS);
  /** Days worth a look in the daily housekeeping (one more week than keeps the detail), and where the detail begins. */
  const recentDays = now => dayKeys(now, addDays(weekKey(now), -7 * DETAIL_WEEKS));
  const detailFrom = now => addDays(weekKey(now), -7 * (DETAIL_WEEKS - 1));

  const api = Object.freeze({defaults, settings, dayKey, addDays, weekKey, weekDays, normalize, tick, brake, brakeTag, sum, week, hasData,
    KINDS, periodKey, stepPeriod, periodDays, periodName, period, bars, firstDay, shades, shade, calendar, fromHistory,
    compare, notice, fmt, range, shareText, toCSV, WEEKDAY, YEARS_KEPT, DETAIL_WEEKS, OLD_UPS, MAX_UPS, MAX_IDS, MAX_PENDING, MAX_TICK, COUNT_AFTER,
    DAY_PREFIX, META_KEY, LEGACY_KEY, storageKey, oldestDay, dayKeys, recentDays, detailFrom, storageKeys, meta, assemble, staleKeys, compactDay});
  root.__BTR_STATS_CORE__ = api;
  if (typeof module === 'object') module.exports = api;
})(globalThis);
