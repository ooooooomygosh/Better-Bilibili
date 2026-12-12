/* BiliThrottle 场记 (Slate) — the pure parts of the video page: B 站's danmaku heat curve (高能进度条) read from its
 * SVG path, smoothed and searched for peaks; the right column's tabs; cached AI results. No DOM, no chrome.*:
 * loaded by slate-watch.js and by the node tests. */
(function (root) {
  'use strict';

  /* ---------- the heat curve ---------- */

  /**
   * End points of every segment of an SVG path, in absolute coordinates: [{x, y}].
   * Control points are skipped; B 站's pbp path puts one sample at the end of each curve segment.
   */
  function pathPoints(d) {
    const tokens = String(d || '').match(/[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
    const ARGS = {M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0};
    const out = [];
    let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0;
    while (i < tokens.length) {
      if (/^[A-Za-z]$/.test(tokens[i])) cmd = tokens[i++];
      else if (!cmd) { i++; continue; }
      const up = cmd.toUpperCase(), rel = cmd !== up, n = ARGS[up];
      if (n == null) { cmd = ''; continue; }
      if (up === 'Z') { x = sx; y = sy; cmd = ''; continue; }
      const args = tokens.slice(i, i + n).map(Number);
      if (args.length < n || args.some(v => !Number.isFinite(v))) break;
      i += n;
      if (up === 'H') x = rel ? x + args[0] : args[0];
      else if (up === 'V') y = rel ? y + args[0] : args[0];
      else { const ex = args[n - 2], ey = args[n - 1]; x = rel ? x + ex : ex; y = rel ? y + ey : ey; }
      if (up === 'M') { sx = x; sy = y; cmd = rel ? 'l' : 'L'; } // further pairs after M are line-tos
      out.push({x, y});
    }
    return out;
  }

  /**
   * Danmaku density along the timeline from B 站's pbp path (viewBox 0 0 1000 100, the curve hanging from y = 0
   * down to a baseline, closed along y = 100). Returns [{t, v}] with t in 0..1 and v ≥ 0 relative to the baseline
   * (0 = no danmaku, 1 = the top of the box), or [] when there is no usable curve.
   */
  function pbpSamples(d, {width = 1000, height = 100} = {}) {
    const pts = pathPoints(d).filter(p => p.y < height - 1e-6 && p.x >= 0 && p.x <= width);
    if (pts.length < 8) return [];
    pts.sort((a, b) => a.x - b.x);
    const uniq = pts.filter((p, i) => i === 0 || p.x > pts[i - 1].x);
    const base = Math.max(...uniq.map(p => p.y));
    if (!(base > 0)) return [];
    const out = uniq.map(p => ({t: p.x / width, v: Math.max(0, (base - p.y) / base)}));
    return out.some(s => s.v > 0) ? out : [];
  }

  /** Linear resampling of [{t, v}] to n evenly spaced values over 0..1. */
  function resample(samples, n = 160) {
    if (!samples.length || n < 2) return [];
    const out = new Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      while (j < samples.length - 2 && samples[j + 1].t < t) j++;
      const a = samples[j], b = samples[Math.min(j + 1, samples.length - 1)];
      if (t <= a.t || b.t === a.t) out[i] = t <= a.t ? a.v : b.v;
      else if (t >= b.t) out[i] = b.v;
      else out[i] = a.v + (b.v - a.v) * (t - a.t) / (b.t - a.t);
    }
    return out;
  }

  /** Binomial smoothing (weights 1·2·1, applied `passes` times); the ends keep their weight. */
  function smooth(values, passes = 1) {
    let v = values.slice();
    for (let p = 0; p < passes; p++) {
      v = v.map((x, i) => {
        const a = v[i - 1] ?? x, b = v[i + 1] ?? x;
        return (a + 2 * x + b) / 4;
      });
    }
    return v;
  }

  /** Values scaled so the largest is 1 (all zeros stay zeros). */
  function normalise(values) {
    const max = Math.max(0, ...values);
    return max > 0 ? values.map(x => x / max) : values.map(() => 0);
  }

  const r2 = n => Math.round(n * 100) / 100;
  /**
   * A smooth SVG path through values (0..1) across a w × h box: Catmull-Rom turned into cubic Béziers.
   * `fill` is the share of the height the tallest value reaches. closed = an area down to the bottom edge.
   */
  function curvePath(values, w, h, {closed = false, fill = 0.92} = {}) {
    const n = values.length;
    if (n < 2) return '';
    const pts = values.map((v, i) => [i / (n - 1) * w, h - Math.max(0, Math.min(1, v)) * h * fill]);
    let d = `M${r2(pts[0][0])},${r2(pts[0][1])}`;
    for (let i = 0; i < n - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      // Control points clamped to the box so the curve never overshoots below the baseline.
      const c1y = Math.min(h, p1[1] + (p2[1] - p0[1]) / 6), c2y = Math.min(h, p2[1] - (p3[1] - p1[1]) / 6);
      d += ` C${r2(p1[0] + (p2[0] - p0[0]) / 6)},${r2(c1y)} ${r2(p2[0] - (p3[0] - p1[0]) / 6)},${r2(c2y)} ${r2(p2[0])},${r2(p2[1])}`;
    }
    return closed ? `${d} L${r2(w)},${r2(h)} L0,${r2(h)} Z` : d;
  }

  /**
   * The highest local maxima, at least `minGap` (share of the timeline) apart and clearly above the average:
   * [{i, t, v, ratio}] in time order, where ratio = value / mean.
   */
  function peaks(values, {count = 3, minGap = 0.08, minRatio = 1.5} = {}) {
    const n = values.length;
    if (n < 3) return [];
    const mean = values.reduce((a, b) => a + b, 0) / n;
    if (!(mean > 0)) return [];
    const cand = [];
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v < (values[i - 1] ?? -Infinity) || v < (values[i + 1] ?? -Infinity)) continue;
      if (v / mean < minRatio) continue;
      cand.push({i, t: i / (n - 1), v, ratio: v / mean});
    }
    cand.sort((a, b) => b.v - a.v || a.i - b.i);
    const out = [];
    for (const c of cand) {
      if (out.length >= count) break;
      if (out.some(o => Math.abs(o.t - c.t) < minGap)) continue;
      out.push(c);
    }
    return out.sort((a, b) => a.t - b.t);
  }

  /**
   * Everything the heat views need from one pbp path: display values (0..1, smoothed), the peaks with their
   * density against the video's average, or null when the path holds no curve.
   */
  function heat(d, {width = 1000, height = 100, points = 160, passes = 2, count = 3} = {}) {
    const samples = pbpSamples(d, {width, height});
    if (!samples.length) return null;
    const raw = smooth(resample(samples, points), passes);
    const values = normalise(raw);
    return {values, peaks: peaks(raw, {count}), samples: samples.length};
  }

  /* ---------- small readers ---------- */

  /** "14:20" → 860, "1:02:05" → 3725; anything else → NaN. */
  function parseClock(text) {
    const m = String(text ?? '').trim().match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return NaN;
    return m[3] != null ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[1]) * 60 + (+m[2]);
  }

  /** B 站's chapter menu items [{time, title}] → [{from, title}], valid and in order. */
  function viewpoints(items) {
    const out = (Array.isArray(items) ? items : [])
      .map(c => ({from: Number(c?.time), title: String(c?.title ?? '').replace(/\s+/g, ' ').trim()}))
      .filter(c => Number.isFinite(c.from) && c.from >= 0 && c.title)
      .sort((a, b) => a.from - b.from);
    return out.filter((c, i) => i === 0 || c.from > out[i - 1].from);
  }

  /** "×2.4" for a density ratio. */
  const ratioText = r => `×${(Math.round(r * 10) / 10).toFixed(1)}`;

  /* ---------- the AI result cache (read only) ---------- */

  /**
   * The newest cached AI result of one of `kinds` for a video. Keys are `${bvid}:${cid}:${kind}:${model}:${basis}`.
   * Without `cid`, a video whose parts were cached separately has no single answer, so it gives null.
   */
  function pickCached(cache, bvid, kinds, cid = '') {
    const items = cache && cache.v === 1 && cache.items && typeof cache.items === 'object' ? cache.items : {};
    const hits = [];
    for (const [key, value] of Object.entries(items)) {
      const [b, c, kind] = key.split(':');
      if (b !== bvid || !kinds.includes(kind) || typeof value?.text !== 'string' || !value.text.trim()) continue;
      if (cid && c !== String(cid)) continue;
      hits.push({cid: c, kind, ...value});
    }
    if (!hits.length) return null;
    if (!cid && new Set(hits.map(h => h.cid)).size > 1) return null;
    return hits.sort((a, b) => (b.at || 0) - (a.at || 0))[0];
  }

  /**
   * Which videos would show the 速览 line: {<bvid>: t} for every video whose cached 速览 (read as pickCached reads it
   * without a part) points at timecodes (`pointsAt(text)`), the newest `max`. Mirrored into localStorage so the line's
   * row is held from the first pass, before the cache itself can be read.
   */
  function briefIndex(cache, pointsAt, {max = 400} = {}) {
    const items = cache && cache.v === 1 && cache.items && typeof cache.items === 'object' ? cache.items : {};
    const ids = new Set();
    for (const key of Object.keys(items)) {
      const [b, , kind] = key.split(':');
      if ((kind === 'brief' || kind === 'verdict') && /^BV[0-9A-Za-z]{10}$/.test(b || '')) ids.add(b);
    }
    const out = [];
    for (const b of ids) {
      const hit = pickCached(cache, b, ['brief', 'verdict']);
      let yes = false;
      try { yes = !!hit && !!pointsAt(hit.text); } catch (_) { yes = false; }
      if (yes) out.push([b, Math.max(Number(hit.used) || 0, Number(hit.at) || 0)]);
    }
    out.sort((a, b) => b[1] - a[1]);
    return Object.fromEntries(out.slice(0, Math.max(0, max)));
  }

  /**
   * The 速览 line under the title says only where to look: up to three ranges from a parsed 速览 reply
   * ({picks}), else the times the one-liner names (`times`, [{t, end}] from ai-core's tokenizer). No verdict words.
   * Returns [{start, end}] (end may be null), or [] when there is nothing to point at.
   */
  function focusTimes(parsed, times = []) {
    const fromPicks = (Array.isArray(parsed?.picks) ? parsed.picks : []).map(p => ({start: p?.start, end: p?.end}));
    const fromText = (Array.isArray(times) ? times : []).map(t => ({start: t?.t, end: t?.end}));
    const list = (fromPicks.some(p => Number.isFinite(p.start)) ? fromPicks : fromText)
      .filter(p => Number.isFinite(p.start) && p.start >= 0)
      .map(p => ({start: p.start, end: Number.isFinite(p.end) && p.end > p.start ? p.end : null}))
      .sort((a, b) => a.start - b.start);
    return list.filter((p, i) => i === 0 || p.start !== list[i - 1].start).slice(0, 3);
  }

  /** ['A'] → 'A', ['A', 'B'] → 'A 和 B', ['A', 'B', 'C'] → 'A、B 和 C': the separators between n items. */
  function joiners(n) {
    return Array.from({length: Math.max(0, n - 1)}, (_, i) => (i === n - 2 ? ' 和 ' : '、'));
  }

  /**
   * B 站's publish time ("2026-12-04 20:00:00") the short way the design writes it: "12月4日 20:00" this year,
   * "2024年12月4日" before. Anything else → ''.
   */
  function shortDate(text, year = new Date().getFullYear()) {
    const m = String(text ?? '').match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (!m) return '';
    const [, y, mo, d, h, mi] = m;
    if (+y !== +year) return `${+y}年${+mo}月${+d}日`;
    return `${+mo}月${+d}日${h != null ? ` ${h.padStart(2, '0')}:${mi}` : ''}`;
  }

  /**
   * The publish time as B 站 shows it once its page script runs: in the reader's own time zone. The server writes it in
   * China time (UTC+8) and the page script rewrites it in local time when it re-renders, so the text alone changes
   * under the reader (18:00 → 21:00 in UTC+11). Every source here gives the final value from the start:
   *   epoch — the pubdate in seconds (the page's initial state), the surest;
   *   text  — B 站's own string: from the server (ssr: true) it is China time, after a client render local time.
   * `now` (ms) only decides whether the year is written. Returns the short form, or ''.
   */
  function pubDate({text = '', epoch = NaN, ssr = false, now = Date.now()} = {}) {
    let at = Number(epoch) > 0 ? Number(epoch) * 1000 : NaN;
    if (!Number.isFinite(at)) {
      const m = String(text ?? '').match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
      if (!m) return '';
      const [, y, mo, d, h = '0', mi = '0', sec = '0'] = m;
      if (!ssr) return shortDate(text, new Date(now).getFullYear());
      at = Date.UTC(+y, +mo - 1, +d, +h - 8, +mi, +sec);
      // Only a date (no time of day) stays a date: a time zone cannot move it.
      if (m[4] == null) return shortDate(`${y}-${mo}-${d}`, new Date(now).getFullYear());
    }
    const t = new Date(at), pad = n => String(n).padStart(2, '0');
    return shortDate(`${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()} ${pad(t.getHours())}:${pad(t.getMinutes())}`, new Date(now).getFullYear());
  }

  /**
   * The current video's pubdate (seconds) from the text of B 站's initial-state script ("window.__INITIAL_STATE__=…"),
   * when that state is for `bvid`; else NaN. Only the videoData object's own keys are read (its title, description and
   * so on come after the pubdate, and a quote inside them is escaped, so they cannot fake a key).
   */
  function statePubdate(script, bvid) {
    return stateField(script, bvid, /"pubdate":(\d{9,11})[,}]/);
  }
  /** The video's length in seconds from the same initial state (videoData's own duration, before its parts list). */
  function stateDuration(script, bvid) {
    return stateField(script, bvid, /"duration":(\d{1,6})[,}]/);
  }
  function stateField(script, bvid, re) {
    const s = String(script ?? ''), i = s.indexOf('"videoData":{');
    if (i < 0 || !bvid) return NaN;
    const head = s.slice(i, i + 4000);
    const id = head.match(/"bvid":"(BV[0-9A-Za-z]{10})"/), at = head.match(re);
    return id && at && id[1].toLowerCase() === String(bvid).toLowerCase() ? Number(at[1]) : NaN;
  }

  /* ---------- chapters above the progress bar ---------- */

  /** Chapter names above the progress bar: every name when they fit (≤ 6, each at least `min` px), else one at the pointer. */
  function laneMode(chapters, width, {max = 6, min = 96} = {}) {
    if (!Array.isArray(chapters) || !chapters.length || !(width > 0)) return 'none';
    return chapters.length <= max && chapters.every(c => c.share * width >= min) ? 'all' : 'one';
  }

  /** Index of the chapter at share x (0..1) of the timeline, or -1. */
  function chapterAt(chapters, x) {
    if (!Array.isArray(chapters) || !chapters.length) return -1;
    let acc = 0;
    for (let i = 0; i < chapters.length; i++) {
      acc += chapters[i].share;
      if (x < acc - 1e-9) return i;
    }
    return chapters.length - 1;
  }

  /* ---------- the right column's tabs ---------- */

  // No 工作台 tab: its shortcuts live in the quick panel and the capsule, 调整布局 at the strip's right end, and the AI
  // panel docks under 速览 (the workbench card under the strip is only that dock, watch-layout.js).
  const TABS = Object.freeze(['pod', 'next', 'brief', 'danmaku']);
  const TAB_LABEL = Object.freeze({pod: '选集', next: '接下来', brief: '速览', danmaku: '弹幕'});

  /**
   * Which tabs this video gets, in order. have: {pod, podItems, related, ai, danmaku} where each is whether that block
   * exists on the page and is not hidden by the user (podItems = number of episodes; ai: AI is set up, or its panel is
   * open). 选集 only when there is more than one episode; 接下来 holds a single-entry pod and the recommendations.
   * podShort: the 选集 list ends above the column's bottom, so the recommendations already follow it under 选集
   * (railShow); a 接下来 tab would then show the same cards a second time, so there is none, as long as the strip
   * keeps a second tab (with one tab there is no strip, and 脉络 sits on the strip's place).
   */
  function railTabs(have = {}) {
    const podTab = !!have.pod && have.podItems > 1;
    const out = [];
    if (podTab) out.push('pod');
    if (have.related || (have.pod && !podTab)) out.push('next');
    if (have.ai) out.push('brief');
    if (have.danmaku) out.push('danmaku');
    return podTab && have.podShort && have.related && out.length > 2 ? out.filter(t => t !== 'next') : out;
  }

  /**
   * Blocks shown under a tab: ids of the layout's modules ('workspace' is the AI panel's dock), plus 'empty' for our
   * own 速览 starter. A short 选集 list
   * (podShort: it ends above the column's bottom) has the recommendations under it, as on B 站's own page, so the
   * column is never mostly blank paper; a long list fills the column on its own.
   */
  function railShow(tab, {podTab = false, aiOpen = false, podShort = false, related = true} = {}) {
    switch (tab) {
      case 'pod': return podShort && related ? ['pod', 'related'] : ['pod'];
      case 'next': return podTab ? ['related'] : ['pod', 'related'];
      case 'brief': return aiOpen ? ['workspace'] : ['empty'];
      case 'danmaku': return ['danmaku'];
      default: return ['workspace', 'danmaku', 'pod', 'related'];
    }
  }

  /** The tab to show: the remembered one when this video has it, else 选集 for episodes, else the first. */
  function pickTab(tabs, remembered) {
    if (remembered && tabs.includes(remembered)) return remembered;
    return tabs[0] || '';
  }

  /* ---------- measured layout decisions ---------- */

  /**
   * Whether the UP card fits on the byline next to the toolbar's own buttons, and how wide it may grow.
   * bar: the toolbar row's width; used: the width its buttons take (三连, 分享, 举报, 笔记, 更多 and their gaps);
   * card: the narrowest the card can be (avatar, a short name and its buttons). The card keeps `gap` from the buttons.
   */
  function bylineRoom({bar = 0, used = 0, card = 0, gap = 24} = {}) {
    const max = Math.floor(bar - used - gap);
    return {fits: bar > 0 && card > 0 && max >= card, max: Math.max(0, max)};
  }

  /**
   * The height the 选集 list may take so it ends at the bottom of the column: rail = the column's visible height,
   * top = where the list starts inside the column's content, reserve = what stays below it (padding, margins).
   * Never less than `min`; when that much does not fit, the column scrolls.
   */
  function podHeight({rail = 0, top = 0, reserve = 56, min = 240, row = 0, pad = 0} = {}) {
    const h = Math.max(min, Math.floor(rail - top - reserve));
    // Rounded down to whole rows (plus the list's padding), so the last row is never cut in half at the bottom.
    return row > 0 ? pad + Math.max(1, Math.floor((h - pad) / row)) * row : h;
  }

  /**
   * The room the 选集 list has under the tab with 脉络 left out (rail = the column's visible height, top = where the list
   * starts in the column's content, outline = how tall 脉络 is above it right now): slate-watch.css takes the decided
   * 脉络 height off it (--btr-sl-pod-room minus --btr-sl-outline-h), so the list is final the moment 脉络 is decided,
   * whichever comes first, and nothing has to be measured again.
   */
  function podRoom({rail = 0, top = 0, outline = 0, reserve = 56} = {}) {
    return Math.floor(rail - (top - outline) - reserve);
  }

  /**
   * The list's height from that room, as slate-watch.css computes it: room less 脉络, never under `min`; a scrolled
   * list in whole rows (plus its padding). Kept in step with the stylesheet's max-height formula.
   */
  function podFit({room = 0, outline = 0, min = 240, row = 0, pad = 0} = {}) {
    const free = Math.max(min, room - outline);
    return row > 0 ? pad + Math.max(row, Math.floor((free - pad) / row) * row) : free;
  }

  /**
   * Whether the whole list fits the height podFit gives it, so it does not scroll (the recommendations follow it):
   * content = its rows' height, pad = its padding (8px at both ends). The padding is inside that height, so a list a
   * few pixels taller than the room left for its rows is a scrolled one (in whole rows, its first row never cut under
   * the header).
   */
  function podShort({content = 0, pad = 16, room = 0, outline = 0, min = 240} = {}) {
    return content + pad <= podFit({room, outline, min});
  }

  /**
   * Where a scrolled 选集 list starts: the current row near the middle, on the row grid (so the top row is whole).
   * rowTop / rowH: the current row inside the list's content; view: the list's visible height; max: its scroll range.
   */
  function podScroll({rowTop = 0, rowH = 40, view = 0, max = 0, row = 40} = {}) {
    if (!(view > 0) || !(max > 0)) return 0;
    const centred = rowTop - (view - rowH) / 2;
    const snapped = row > 0 ? Math.round(centred / row) * row : Math.round(centred);
    return Math.max(0, Math.min(max, snapped));
  }

  /**
   * The number of the first row shown, less one: a 合集 in sections lists only the current section, and B 站 counts
   * the current video in the whole 合集 ("（11/34）"), so the rows count on from the sections before (11 − 4 = 7).
   * local = the current row's place in the list (1-based). 0 when that cannot be known.
   */
  function podFrom(amt, local) {
    const m = String(amt ?? '').match(/(\d+)\s*\/\s*(\d+)/);
    const at = m ? Number(m[1]) : NaN;
    return Number.isFinite(at) && local >= 1 && at >= local ? at - local : 0;
  }

  /**
   * Whether every title of a list already starts with its own number (row i, counted on from `from`): "1- 入门",
   * "01. 前言", "P2 …", "第3集 …", "(4) …". Many 分P uploads are named so; the list then needs no number column of its
   * own. The number must stand apart from the title (a separator, a space, 集/话/期/…, a closing bracket, or nothing
   * after it), so "3D 建模" or "2077 年" as the second and third rows do not count. Fewer than two titles: false.
   */
  function ownNumbers(titles, from = 0) {
    const list = Array.isArray(titles) ? titles : [];
    if (list.length < 2) return false;
    return list.every((raw, i) => {
      const n = String(from + i + 1), t = String(raw ?? '').trim();
      const num = `0*${n}(?![0-9])`;
      return new RegExp(`^(?:第\\s*${num}\\s*[集话期讲课节章回篇部P]|[Pp]\\s*${num}(?![A-Za-z])|[（(\\[【]\\s*${num}\\s*[)）\\]】]|${num}(?:\\s*[-.、:：_·|)）]|\\s+|$))`).test(t);
    });
  }

  /** B 站 writes "-" (or 无, a dash, dots) for a video without a description: that is no description. */
  function blankDesc(text) {
    const t = String(text ?? '').replace(/\s+/g, '');
    return !t || /^[-－—–_~～·.。…、,，]+$/.test(t) || /^(无|暂无|暂无简介|无简介|none|null)$/i.test(t);
  }

  /**
   * B 站's scroll mini player at its own spot, the window's bottom-right corner (inline right/bottom only, both
   * small). Once the viewer drags it, B 站 writes other values and it stays where it was put.
   */
  function miniAtDefault(style) {
    const s = String(style || '');
    if (/(^|;)\s*(left|top)\s*:/.test(s)) return false;
    const px = name => { const m = s.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*(-?[\\d.]+)px`)); return m ? Number(m[1]) : NaN; };
    const r = px('right'), b = px('bottom');
    return (Number.isNaN(r) || (r >= 0 && r <= 160)) && (Number.isNaN(b) || (b >= 0 && b <= 160));
  }

  /**
   * One target for idle and pinned cinema. Dimensions come from decoded
   * metadata, never from the enclosing 16:9 player or a sampled video frame.
   * Fractional CSS pixels preserve the aspect ratio on high-DPI displays.
   */
  function cinemaFrame(vw, vh, width, height, size) {
    if (![vw, vh].every(n => Number.isFinite(n) && n > 0)) return null;
    const aspect = [width, height].every(n => Number.isFinite(n) && n > 0) ? width / height : 16 / 9;
    const ratio = size === '80' ? .8 : size === '90' ? .9 : 1;
    const edge = Math.min(16, Math.round(Math.min(vw, vh) / 80));
    const h = Math.min((vw - 2 * edge) / aspect, vh - 2 * edge) * ratio;
    const w = h * aspect;
    return {x: (vw - w) / 2, y: (vh - h) / 2, w, h, edge};
  }

  // The native video uses object-fit:contain. Only the decoded picture
  // travels to the target; its matte and the separate chat row stay behind.
  function cinemaPose(frame, w, h) {
    if (!frame || !(w > 0 && h > 0)) return null;
    const zoom = Math.max(frame.w / w, frame.h / h);
    const x = (w - frame.w / zoom) / 2, y = (h - frame.h / zoom) / 2;
    return {zoom, trimX: x * zoom > .5 ? x : 0, trimY: y * zoom > .5 ? y : 0};
  }

  const api = Object.freeze({cinemaFrame, cinemaPose, pathPoints, pbpSamples, resample, smooth, normalise, curvePath, peaks, heat,
    parseClock, viewpoints, ratioText, pickCached, briefIndex, focusTimes, joiners, shortDate, pubDate, statePubdate, stateDuration, laneMode, chapterAt, TABS, TAB_LABEL, railTabs, railShow, pickTab,
    bylineRoom, podHeight, podRoom, podFit, podShort, podScroll, podFrom, ownNumbers, blankDesc, miniAtDefault});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.__BTR_SLATE_WATCH_CORE__ = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
