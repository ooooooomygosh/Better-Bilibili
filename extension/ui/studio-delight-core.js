/* BiliThrottle 观影时光机 core — pure logic for the weekly rings, the 本周记录 lines and the 外观工坊 presets.
 * Every number is a direct readout of what stats-core.js records (seconds per day and hour, uploader seconds, brakes)
 * or a plain unit conversion of it. No invented rates, weights or floors: with no data a ring has no fill and reads "—".
 * No DOM, no chrome.*: loaded by the extension pages and by node tests.
 */
(function (root) {
  'use strict';

  const clamp = (x, a, b) => Math.min(b, Math.max(a, Number.isFinite(+x) ? +x : a));
  const round1 = x => Math.round(x * 10) / 10;
  const num = v => Math.max(0, Number(v) || 0);

  /** Duration as people say it: "6 小时 40 分", "38 分钟". Zero stays "0 分钟". */
  function fmtDuration(sec) {
    const m = Math.floor(num(sec) / 60);
    if (m >= 60) return Math.floor(m / 60) + ' 小时' + (m % 60 ? ' ' + (m % 60) + ' 分' : '');
    return m + ' 分钟';
  }

  /** SVG circle geometry for a concentric ring. progress is a plain ratio; above 1 the ring is full and overflow says by how much. */
  function ringGeometry(progress, radius, strokeWidth = 12) {
    const r = Math.max(1, Number(radius) || 40);
    const sw = Math.max(1, Number(strokeWidth) || 12);
    const raw = Math.max(0, Number.isFinite(+progress) ? +progress : 0);
    const visual = clamp(raw, 0, 1);
    const overflow = raw > 1 ? clamp(raw - 1, 0, 1) : 0;
    const circumference = round1(2 * Math.PI * r);
    return {
      radius: r,
      strokeWidth: sw,
      circumference,
      progress: round1(raw * 100) / 100,
      visual,
      dashOffset: round1(circumference * (1 - visual)),
      overflow,
      overflowOffset: round1(circumference * (1 - overflow)),
      pct: Math.round(raw * 100),
      angleDeg: Math.round(visual * 360),
      complete: raw >= 1
    };
  }

  /** Seconds between 23:00 and 05:00 (hours 23, 0, 1, 2, 3, 4) in a 24-slot hour array. */
  function nightSeconds(hours) {
    const h = Array.isArray(hours) ? hours : [];
    let s = num(h[23]);
    for (let i = 0; i < 5; i++) s += num(h[i]);
    return s;
  }

  /**
   * What the week's 「本周观看」 ring is measured against.
   * The 额度 is the weekly allowance of focus mode (focusEnabled && focusWeeklyHours > 0), else last week's seconds.
   * Returns {kind: 'quota' | 'prev' | 'none', seconds, label}.
   */
  function weekTarget(prevSeconds, cfg = {}) {
    const hours = num(cfg.focusWeeklyHours);
    if (cfg.focusEnabled === true && hours > 0) return {kind: 'quota', seconds: hours * 3600, label: '对比额度'};
    const prev = num(prevSeconds);
    if (prev > 0) return {kind: 'prev', seconds: prev, label: '对比上周'};
    return {kind: 'none', seconds: 0, label: '对比上周'};
  }

  /** Daily comparison base for the popup: the weekly allowance spread over 7 days, else the mean of the 7 days before today. */
  function dayTarget(prevSevenDays, cfg = {}) {
    const hours = num(cfg.focusWeeklyHours);
    if (cfg.focusEnabled === true && hours > 0) return {kind: 'quota', seconds: hours * 3600 / 7, label: '额度均摊到每天'};
    const arr = Array.isArray(prevSevenDays) ? prevSevenDays.map(num) : [];
    const sum = arr.reduce((a, b) => a + b, 0);
    if (sum > 0) return {kind: 'avg', seconds: sum / arr.length, label: '对比前 ' + arr.length + ' 天日均'};
    return {kind: 'none', seconds: 0, label: '对比前 7 天日均'};
  }

  /**
   * The week's rings and number tiles.
   *   week: {seconds, hours[24], brakes}   prevSeconds: last week's seconds   cfg: {focusEnabled, focusWeeklyHours}
   * Ring 1 「本周观看」: seconds ÷ target. Ring 2 「深夜」: seconds in 23:00–05:00 ÷ week seconds (lower is better).
   * A ring with nothing to measure has hasFill false and valueText "—".
   */
  function computeWeekSummary(week, prevSeconds, cfg = {}) {
    const W = week || {};
    const seconds = num(W.seconds);
    const brakes = Math.round(num(W.brakes));
    const target = weekTarget(prevSeconds, cfg);

    const watchHas = seconds > 0 && target.seconds > 0;
    const watchProgress = watchHas ? seconds / target.seconds : 0;
    const night = nightSeconds(W.hours);
    const nightHas = seconds > 0;
    const nightProgress = nightHas ? clamp(night / seconds, 0, 1) : 0;

    const rings = [
      {
        id: 'watch',
        label: '本周观看',
        shortLabel: target.label,
        progress: watchProgress,
        hasFill: watchHas,
        pct: watchHas ? Math.round(watchProgress * 100) : null,
        valueText: seconds > 0 ? fmtDuration(seconds) : '—',
        targetText: target.kind === 'none' ? '—' : target.label + ' ' + fmtDuration(target.seconds),
        detail: watchHas ? '已达 ' + target.label.replace('对比', '') + '的 ' + Math.round(watchProgress * 100) + '%' : '暂无可对比的数据'
      },
      {
        id: 'night',
        label: '深夜占比',
        shortLabel: '23:00–05:00',
        progress: nightProgress,
        hasFill: nightHas,
        pct: nightHas ? Math.round(nightProgress * 100) : null,
        valueText: nightHas ? Math.round(nightProgress * 100) + '%' : '—',
        targetText: nightHas ? '23:00–05:00 共 ' + fmtDuration(night) + ' · 越小越好' : '23:00–05:00 · 越小越好',
        detail: nightHas ? '本周 ' + fmtDuration(seconds) + '，其中 23:00–05:00 为 ' + fmtDuration(night) : '暂无记录'
      }
    ];

    const tiles = [{id: 'brakes', label: '踩刹车', value: String(brakes), unit: '次', basis: '本周触发的限额或休息提醒'}];
    const films = round1(seconds / 7200), eps = round1(seconds / 1440);
    if (films > 0) tiles.push({id: 'films', label: '相当于电影', value: String(films), unit: '部', basis: '按每部 2 小时折算'});
    if (eps > 0) tiles.push({id: 'episodes', label: '相当于番剧', value: String(eps), unit: '集', basis: '按每集 24 分钟折算'});

    return {
      seconds,
      target,
      rings,
      tiles,
      center: {value: seconds > 0 ? fmtDuration(seconds) : '—', label: '本周观看'}
    };
  }

  const LATE_ORDER = h => (h < 5 ? h + 24 : h);
  const WD = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const md = key => { const [, mo, d] = String(key).split('-').map(Number); return mo + '月' + d + '日'; };
  const hourText = h => h + ':00–' + (h + 1) + ':00';

  /**
   * 「本周记录」: up to five plain lines, each only when its data exists.
   *   rec: {days: [{key, seconds, hours[24]}], hours[24], ups: [{name, seconds}], brakes}
   * Lines: {id, label, value, detail}. The 'up' line carries ups:true so a share card can leave it out.
   */
  function computeWeekNotes(rec) {
    const R = rec || {};
    const days = Array.isArray(R.days) ? R.days : [];
    const out = [];

    let longest = null;
    days.forEach((d, i) => {
      const s = num(d && d.seconds);
      if (s > 0 && (!longest || s > longest.seconds)) longest = {key: d.key, seconds: s, i};
    });
    if (longest) out.push({id: 'longest', label: '最长一天', value: Math.floor(longest.seconds / 60) + ' 分钟', detail: (WD[longest.i] || '') + ' · ' + md(longest.key)});

    const up = Array.isArray(R.ups) ? R.ups.find(u => u && num(u.seconds) > 0 && u.name) : null;
    if (up) out.push({id: 'up', label: '最常看的 UP', value: up.name, detail: Math.floor(num(up.seconds) / 60) + ' 分钟', ups: true});

    const hours = Array.isArray(R.hours) ? R.hours : [];
    let late = -1;
    for (let h = 0; h < 24; h++) if (num(hours[h]) > 0 && (late < 0 || LATE_ORDER(h) > LATE_ORDER(late))) late = h;
    if (late >= 0) out.push({id: 'late', label: '最晚还在看', value: hourText(late), detail: '这个钟点本周共 ' + Math.max(1, Math.floor(num(hours[late]) / 60)) + ' 分钟'});

    const watched = days.filter(d => num(d && d.seconds) > 0 && Array.isArray(d.hours));
    if (watched.length) {
      const early = watched.filter(d => num(d.hours[23]) === 0).length;
      out.push({id: 'early', label: '23 点后没再看', value: early + ' / ' + watched.length + ' 天', detail: '有观看记录的天数里，23:00 之后没有记录的'});
    }

    const brakes = Math.round(num(R.brakes));
    if (brakes > 0) out.push({id: 'brakes', label: '踩刹车', value: brakes + ' 次', detail: '限额或休息提醒触发'});
    return out;
  }

  /** Today vs a daily target, for the popup's compact ring. */
  function computeDaySummary(todaySeconds, prevSevenDays, cfg = {}) {
    const seconds = num(todaySeconds);
    const target = dayTarget(prevSevenDays, cfg);
    const has = seconds > 0 && target.seconds > 0;
    return {
      seconds,
      minutes: Math.floor(seconds / 60),
      target,
      hasFill: has,
      progress: has ? seconds / target.seconds : 0,
      pct: has ? Math.round(seconds / target.seconds * 100) : null,
      targetText: target.kind === 'none' ? '—' : target.label + ' ' + Math.floor(target.seconds / 60) + ' 分钟'
    };
  }

  /* 外观工坊 presets. They write uiTheme, accentMode and accentTheme and nothing else. Dots match accent.js PRESETS. */
  const dotsOf = (...d) => Object.freeze(d.map(x => Object.freeze({...x})));
  const sideOf = dots => Object.freeze({dots, int: 1, grain: 0.5});
  const SCENE_PRESETS = Object.freeze([
    Object.freeze({
      id: 'daylight', name: '白昼', tagline: '浅色 · 晨雾',
      swatch: ['#f4f3f0', '#6388d6'],
      settings: Object.freeze({
        uiTheme: 'light', accentMode: 'custom',
        accentTheme: Object.freeze({light: sideOf(dotsOf({h: 220, c: .45}, {h: 260, c: .35})), dark: sideOf(dotsOf({h: 220, c: .45}, {h: 260, c: .35}))})
      })
    }),
    Object.freeze({
      id: 'cinema', name: '影院', tagline: '深色 · 落日琥珀',
      swatch: ['#121216', '#d9983a'],
      settings: Object.freeze({
        uiTheme: 'dark', accentMode: 'custom',
        accentTheme: Object.freeze({light: sideOf(dotsOf({h: 48, c: .78}, {h: 24, c: .68}, {h: 350, c: .48})), dark: sideOf(dotsOf({h: 48, c: .78}, {h: 24, c: .68}, {h: 350, c: .48}))})
      })
    }),
    Object.freeze({
      id: 'system', name: '跟随系统', tagline: '深浅随系统 · 配色跟随视频',
      swatch: ['#f4f3f0', '#121216'],
      settings: Object.freeze({uiTheme: 'system', accentMode: 'auto'})
    })
  ]);

  function resolveScenePreset(id) {
    const found = SCENE_PRESETS.find(p => p.id === id);
    if (!found) return null;
    const s = found.settings, settings = {uiTheme: s.uiTheme, accentMode: s.accentMode};
    if (s.accentTheme) {
      const copy = side => ({dots: side.dots.map(d => ({...d})), int: side.int, grain: side.grain});
      settings.accentTheme = {light: copy(s.accentTheme.light), dark: copy(s.accentTheme.dark)};
    }
    return {id: found.id, name: found.name, tagline: found.tagline, swatch: found.swatch.slice(), settings};
  }

  /** The preset whose three keys the current state equals (accent dots within a small tolerance), or null. */
  function matchScenePreset(state) {
    if (!state || typeof state !== 'object') return null;
    const mode = state.accentMode === 'custom' ? 'custom' : 'auto';
    const theme = state.uiTheme === 'light' || state.uiTheme === 'dark' ? state.uiTheme : 'system';
    for (const p of SCENE_PRESETS) {
      const s = p.settings;
      if (theme !== s.uiTheme || mode !== s.accentMode) continue;
      if (s.accentTheme) {
        let same = true;
        for (const side of ['light', 'dark']) {
          const cur = state.accentTheme && state.accentTheme[side] && state.accentTheme[side].dots, ref = s.accentTheme[side].dots;
          if (!Array.isArray(cur) || cur.length !== ref.length) { same = false; break; }
          if (ref.some((r, i) => Math.abs(cur[i].h - r.h) > 6 || Math.abs(cur[i].c - r.c) > 0.08)) { same = false; break; }
        }
        if (!same) continue;
      }
      return p.id;
    }
    return null;
  }

  /** A 7-point sparkline path for the popup (seconds per day, oldest first). The scale is the largest day; no floor. */
  function sparklinePoints(daySeconds, width = 108, height = 28, padY = 3) {
    const arr = Array.isArray(daySeconds) && daySeconds.length ? daySeconds.map(num) : [0, 0, 0, 0, 0, 0, 0];
    const max = Math.max(1, ...arr);
    const n = arr.length;
    const step = n > 1 ? width / (n - 1) : 0;
    const usableH = Math.max(4, height - padY * 2);
    const pts = arr.map((v, i) => ({x: round1(i * step), y: round1(height - padY - (v / max) * usableH), seconds: v}));
    const linePath = pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x + ',' + p.y).join(' ');
    const areaPath = linePath + ' L' + pts[pts.length - 1].x + ',' + height + ' L' + pts[0].x + ',' + height + ' Z';
    return {points: pts, linePath, areaPath, max: arr.some(v => v > 0) ? max : 0};
  }

  const api = Object.freeze({
    SCENE_PRESETS,
    fmtDuration,
    ringGeometry,
    nightSeconds,
    weekTarget,
    dayTarget,
    computeWeekSummary,
    computeWeekNotes,
    computeDaySummary,
    resolveScenePreset,
    matchScenePreset,
    sparklinePoints
  });

  root.__BTR_STUDIO_DELIGHT__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
