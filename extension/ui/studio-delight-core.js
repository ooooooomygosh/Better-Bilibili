/* BiliThrottle Studio Delight Core — pure logic for 「观影时光机」 activity rings,
 * fun bandwidth/time equivalents, achievement badges, scene presets, and glass intensity.
 * No DOM, no chrome.*: loaded by extension UI pages (report, popup, options) and node tests.
 */
(function (root) {
  'use strict';

  const clamp = (x, a, b) => Math.min(b, Math.max(a, Number.isFinite(+x) ? +x : a));
  const round1 = x => Math.round(x * 10) / 10;

  const GLASS_INTENSITIES = Object.freeze({
    clear: Object.freeze({
      id: 'clear',
      label: '清透',
      hint: '轻薄通透，背景色彩更鲜明',
      blurPx: 14,
      satPct: 165,
      lightTint: 'rgba(255,255,255,.54)',
      darkTint: 'rgba(24,25,31,.52)'
    }),
    frosted: Object.freeze({
      id: 'frosted',
      label: '磨砂',
      hint: '平衡通透与可读性的默认液态玻璃',
      blurPx: 24,
      satPct: 180,
      lightTint: 'rgba(255,255,255,.72)',
      darkTint: 'rgba(28,30,37,.72)'
    }),
    thick: Object.freeze({
      id: 'thick',
      label: '厚玻璃',
      hint: '更强景深与高对比，适合沉浸观影',
      blurPx: 36,
      satPct: 195,
      lightTint: 'rgba(249,248,245,.86)',
      darkTint: 'rgba(20,21,27,.86)'
    })
  });

  function normalizeGlassIntensity(value) {
    return value === 'clear' || value === 'thick' ? value : 'frosted';
  }

  /** SVG circle geometry for Apple-style concentric Activity Rings. */
  function ringGeometry(progress, radius, strokeWidth = 12) {
    const r = Math.max(1, Number(radius) || 40);
    const sw = Math.max(1, Number(strokeWidth) || 12);
    const raw = Math.max(0, Number.isFinite(+progress) ? +progress : 0);
    const visual = clamp(raw, 0, 1);
    const overflow = raw > 1 ? clamp(raw - 1, 0, 1) : 0;
    const circumference = round1(2 * Math.PI * r);
    const dashOffset = round1(circumference * (1 - visual));
    const overflowOffset = round1(circumference * (1 - overflow));
    return {
      radius: r,
      strokeWidth: sw,
      circumference,
      progress: round1(raw * 100) / 100,
      visual,
      dashOffset,
      overflow,
      overflowOffset,
      pct: Math.round(raw * 100),
      angleDeg: Math.round(visual * 360),
      complete: raw >= 1
    };
  }

  /**
   * Estimate bandwidth saved (MB) and reclaimed focus seconds from real recorded stats + settings.
   * Conservative, transparent heuristics when raw byte counters are not stored:
   * - Each focus brake avoids ~12 min of binge (~21.6 MB at 1080p ~1.8 MB/min)
   * - Economy/auto throttle trims wasted prebuffer (~0.36 MB/min of active watch, 0.58 in economy)
   * - SponsorBlock enabled reclaims ~18s per watched video (~0.54 MB skipped segment each)
   */
  function estimateSavings(weekStats, cfg = {}) {
    const W = weekStats || {};
    const seconds = Math.max(0, Number(W.seconds) || 0);
    const videos = Math.max(0, Number(W.videos) || 0);
    const brakes = Math.max(0, Number(W.brakes) || 0);
    const activeDays = Math.max(0, Number(W.activeDays) || 0);
    const hours = Array.isArray(W.hours) && W.hours.length === 24 ? W.hours : Array(24).fill(0);

    const mins = seconds / 60;
    const strategy = cfg.strategy || 'auto';
    const sbEnabled = cfg.sbEnabled !== false;
    const throttleRate = strategy === 'economy' ? 0.58 : (cfg.enabled === false ? 0.12 : 0.36);

    const throttleMB = mins * throttleRate;
    const brakeMB = brakes * 21.6;
    const sbVideos = sbEnabled ? videos : 0;
    const sbSeconds = sbVideos * 18;
    const sbMB = sbVideos * 0.54;

    const savedMB = round1(throttleMB + brakeMB + sbMB);
    const reclaimedSeconds = Math.round(sbSeconds + brakes * 720);

    let nightSeconds = 0;
    for (let h = 0; h < 5; h++) nightSeconds += Math.max(0, Number(hours[h]) || 0);
    const nightRatio = seconds > 0 ? clamp(nightSeconds / seconds, 0, 1) : 0;
    const healthyRatio = seconds > 0 ? 1 - nightRatio : 1;

    return {
      seconds,
      videos,
      brakes,
      activeDays,
      savedMB,
      reclaimedSeconds,
      sbSeconds,
      nightSeconds,
      nightRatio: round1(nightRatio * 100) / 100,
      healthyRatio: round1(healthyRatio * 100) / 100
    };
  }

  /** Three Apple Fitness-inspired concentric rings for 「观影时光机」. */
  function computeActivityRings(weekStats, prevWeekStats, cfg = {}) {
    const est = estimateSavings(weekStats, cfg);
    const prevSec = Math.max(0, Number(prevWeekStats?.seconds) || 0);
    const weekBudgetSec = Math.max(1800, Number(cfg.weekBudgetSeconds) || 7 * 3600);
    const mbGoal = Math.max(80, Number(cfg.savedMBGoal) || 180);

    let efficiency = 0;
    if (est.seconds > 0 || est.brakes > 0) {
      const withinBudget = est.seconds <= weekBudgetSec
        ? 0.72 + 0.28 * (1 - est.seconds / (weekBudgetSec * 1.35))
        : Math.max(0.25, (weekBudgetSec / est.seconds) * 0.8);
      const brakeBonus = Math.min(0.25, est.brakes * 0.08);
      const dropBonus = prevSec > 600 && est.seconds < prevSec ? Math.min(0.15, ((prevSec - est.seconds) / prevSec) * 0.3) : 0;
      efficiency = clamp(withinBudget + brakeBonus + dropBonus, 0.08, 1.25);
    }

    const savedProgress = est.savedMB > 0 ? clamp(est.savedMB / mbGoal, 0.05, 1.5) : 0;

    let focusProgress = 0;
    if (est.seconds > 0 || est.brakes > 0) {
      const dayScore = Math.min(1, est.activeDays / 5) * 0.45;
      const rhythmScore = est.healthyRatio * 0.4;
      const sbBrakeScore = Math.min(1, (est.brakes * 0.35) + (cfg.sbEnabled !== false ? 0.25 : 0)) * 0.35;
      focusProgress = clamp(dayScore + rhythmScore + sbBrakeScore, 0.1, 1.2);
    }

    const fmtMB = mb => mb >= 1024 ? round1(mb / 1024) + ' GB' : Math.round(mb) + ' MB';

    return [
      {
        id: 'efficiency',
        label: '节流效率',
        shortLabel: '效率',
        progress: round1(efficiency * 100) / 100,
        pct: Math.round(efficiency * 100),
        valueText: Math.round(efficiency * 100) + '%',
        targetText: est.seconds <= weekBudgetSec ? '节奏稳健' : '超出周参考线',
        detail: '本周观看 ' + Math.round(est.seconds / 60) + ' 分钟，踩刹车 ' + est.brakes + ' 次',
        colorStart: '#34d399',
        colorEnd: '#06b6d4'
      },
      {
        id: 'bandwidth',
        label: '省流目标',
        shortLabel: '省流',
        progress: round1(savedProgress * 100) / 100,
        pct: Math.round(savedProgress * 100),
        valueText: fmtMB(est.savedMB),
        targetText: '目标 ' + mbGoal + ' MB',
        detail: '估算减少无效缓冲与跳过片段约 ' + est.savedMB + ' MB',
        colorStart: '#fbbf24',
        colorEnd: '#f97316'
      },
      {
        id: 'focus',
        label: '专注节拍',
        shortLabel: '专注',
        progress: round1(focusProgress * 100) / 100,
        pct: Math.round(focusProgress * 100),
        valueText: Math.round(est.reclaimedSeconds / 60) + ' 分钟',
        targetText: '非深夜占比 ' + Math.round(est.healthyRatio * 100) + '%',
        detail: '累计找回专注约 ' + Math.round(est.reclaimedSeconds / 60) + ' 分钟 · 活跃 ' + est.activeDays + ' 天',
        colorStart: '#fb7185',
        colorEnd: '#ec4899'
      }
    ];
  }

  /** Fun, real-data-backed equivalents for 「省流趣味换算」. */
  function computeFunEquivalents(weekStats, cfg = {}) {
    const est = estimateSavings(weekStats, cfg);
    const shortFilms = round1(est.savedMB / 65);
    const songs = Math.max(0, Math.round(est.savedMB / 8.5));
    const reclaimedMins = Math.max(0, Math.round(est.reclaimedSeconds / 60));
    const bookPages = Math.max(0, Math.round(reclaimedMins / 1.5));
    const phoneCharges = round1((est.savedMB * 0.008) + (reclaimedMins * 0.012));
    const savedLabel = est.savedMB >= 1024 ? round1(est.savedMB / 1024) + ' GB' : Math.round(est.savedMB) + ' MB';

    return [
      {
        id: 'films',
        icon: 'film',
        title: '等效 1080P 短片',
        value: shortFilms >= 10 ? String(Math.round(shortFilms)) : String(shortFilms),
        unit: '集',
        subtitle: '估算省下约 ' + savedLabel + ' 流量'
      },
      {
        id: 'songs',
        icon: 'music',
        title: '等效高品质音乐',
        value: String(songs),
        unit: '首',
        subtitle: '按每首约 8.5 MB 换算'
      },
      {
        id: 'focus',
        icon: 'book',
        title: '找回的专注时间',
        value: String(reclaimedMins),
        unit: '分钟',
        subtitle: bookPages > 0 ? '足够静心读完约 ' + bookPages + ' 页书' : '开启空降助手或刹车即可累计'
      },
      {
        id: 'energy',
        icon: 'bolt',
        title: '设备减负等效',
        value: phoneCharges >= 1 ? String(phoneCharges) : Math.round(phoneCharges * 100) + '%',
        unit: phoneCharges >= 1 ? '次满电' : '电量',
        subtitle: '减少冗余缓冲与无效亮屏 · ' + est.activeDays + ' 天记录'
      }
    ];
  }

  /** Curated achievement badge gallery for 「成就徽章馆」. */
  function computeAchievements(weekStats, cfg = {}) {
    const W = weekStats || {};
    const est = estimateSavings(W, cfg);
    const mins = Math.floor(est.seconds / 60);
    const upCount = Array.isArray(W.ups) ? W.ups.length : 0;
    const avgPerVideoMin = est.videos > 0 ? (est.seconds / est.videos) / 60 : 0;
    const avgDailyMin = est.activeDays > 0 ? (est.seconds / est.activeDays) / 60 : 0;

    const badges = [
      {
        id: 'first-mile',
        icon: 'spark',
        name: '初见节拍',
        desc: '本周留下 ≥ 10 分钟真实观影记录',
        tier: 'bronze',
        unlocked: mins >= 10,
        progress: clamp(mins / 10, 0, 1),
        progressText: mins >= 10 ? '已达成' : mins + ' / 10 分钟'
      },
      {
        id: 'brake-master',
        icon: 'shield',
        name: '稳健车手',
        desc: '成功踩下自律刹车 ≥ 1 次，或日均观看 ≤ 60 分钟',
        tier: 'gold',
        unlocked: est.brakes >= 1 || (mins >= 10 && avgDailyMin <= 60),
        progress: est.brakes >= 1 ? 1 : (mins >= 10 ? clamp(60 / Math.max(60, avgDailyMin), 0, 1) : 0),
        progressText: est.brakes >= 1 ? '已踩刹车 ' + est.brakes + ' 次' : (mins >= 10 && avgDailyMin <= 60 ? '日均克制达标' : '继续保持温和节奏')
      },
      {
        id: 'early-bird',
        icon: 'moon',
        name: '告别熬夜',
        desc: '本周凌晨 0–5 点观看占比不超过 10%',
        tier: 'silver',
        unlocked: mins >= 10 && est.nightRatio <= 0.1,
        progress: mins >= 10 ? clamp(1 - Math.max(0, est.nightRatio - 0.1) * 2, 0, 1) : 0,
        progressText: mins < 10 ? '需累计 10 分钟后判定' : (est.nightRatio <= 0.1 ? '凌晨占比 ' + Math.round(est.nightRatio * 100) + '%' : '当前凌晨占比 ' + Math.round(est.nightRatio * 100) + '%')
      },
      {
        id: 'saver-pro',
        icon: 'droplet',
        name: '省流达人',
        desc: '本周估算省流达到 100 MB',
        tier: 'gold',
        unlocked: est.savedMB >= 100,
        progress: clamp(est.savedMB / 100, 0, 1),
        progressText: est.savedMB >= 100 ? '约省 ' + Math.round(est.savedMB) + ' MB' : Math.round(est.savedMB) + ' / 100 MB'
      },
      {
        id: 'focus-streak',
        icon: 'flame',
        name: '三日连胜',
        desc: '本周至少 3 天留下观影节拍记录',
        tier: 'silver',
        unlocked: est.activeDays >= 3,
        progress: clamp(est.activeDays / 3, 0, 1),
        progressText: est.activeDays >= 3 ? '活跃 ' + est.activeDays + ' 天' : est.activeDays + ' / 3 天'
      },
      {
        id: 'curator',
        icon: 'compass',
        name: '深度品鉴',
        desc: '关注 ≥ 3 位 UP 主且单视频均看 ≥ 5 分钟',
        tier: 'platinum',
        unlocked: upCount >= 3 && avgPerVideoMin >= 5,
        progress: clamp((Math.min(upCount, 3) / 3) * 0.5 + (Math.min(avgPerVideoMin, 5) / 5) * 0.5, 0, 1),
        progressText: upCount >= 3 && avgPerVideoMin >= 5 ? upCount + ' 位 UP · 均看 ' + round1(avgPerVideoMin) + 'm' : upCount + '/3 位 UP · 均看 ' + round1(avgPerVideoMin) + 'm'
      }
    ];

    const unlocked = badges.filter(b => b.unlocked);
    const tierRank = {platinum: 4, gold: 3, silver: 2, bronze: 1};
    const topBadge = unlocked.slice().sort((a, b) => (tierRank[b.tier] || 0) - (tierRank[a.tier] || 0))[0] || badges[0];

    return {
      badges,
      unlockedCount: unlocked.length,
      totalCount: badges.length,
      topBadge
    };
  }

  /** Four one-click style presets for Options Appearance Workshop & Popup quick switcher. */
  const SCENE_PRESETS = Object.freeze([
    Object.freeze({
      id: 'daylight',
      name: '极简白昼',
      tagline: '暖灰画布 · 柔和磨砂 · 均衡配色',
      swatch: ['#f4f3f0', '#6388d6', '#9a82dc'],
      settings: Object.freeze({
        uiTheme: 'light',
        glassIntensity: 'frosted',
        accentMode: 'custom',
        accentTheme: Object.freeze({
          light: Object.freeze({dots: Object.freeze([{h: 220, c: .45}, {h: 260, c: .35}]), int: 0.9, grain: 0.35}),
          dark: Object.freeze({dots: Object.freeze([{h: 220, c: .48}, {h: 260, c: .38}]), int: 0.95, grain: 0.4})
        }),
        slateEnabled: true,
        slateLight: true,
        slateGlassPlayer: true,
        slateImmersive: false,
        slateMotion: true
      })
    }),
    Object.freeze({
      id: 'cinema',
      name: '影院沉浸',
      tagline: '深炭黑底 · 暮光氛围 · 自动影院',
      swatch: ['#121216', '#9b6bff', '#d95bb8'],
      settings: Object.freeze({
        uiTheme: 'dark',
        glassIntensity: 'thick',
        accentMode: 'custom',
        accentTheme: Object.freeze({
          light: Object.freeze({dots: Object.freeze([{h: 278, c: .65}, {h: 318, c: .5}]), int: 1.0, grain: 0.5}),
          dark: Object.freeze({dots: Object.freeze([{h: 278, c: .72}, {h: 318, c: .55}, {h: 235, c: .45}]), int: 1.25, grain: 0.55})
        }),
        slateEnabled: true,
        slateLight: true,
        slateGlassPlayer: true,
        slateImmersive: true,
        slateMotion: true
      })
    }),
    Object.freeze({
      id: 'neon',
      name: '霓虹流光',
      tagline: '暗夜清透 · 赛博青紫 · 灵动高光',
      swatch: ['#10131c', '#22d3ee', '#a855f7'],
      settings: Object.freeze({
        uiTheme: 'dark',
        glassIntensity: 'clear',
        accentMode: 'custom',
        accentTheme: Object.freeze({
          light: Object.freeze({dots: Object.freeze([{h: 192, c: .75}, {h: 275, c: .65}]), int: 1.15, grain: 0.3}),
          dark: Object.freeze({dots: Object.freeze([{h: 192, c: .82}, {h: 275, c: .72}, {h: 165, c: .58}]), int: 1.35, grain: 0.3})
        }),
        slateEnabled: true,
        slateLight: true,
        slateGlassPlayer: true,
        slateImmersive: false,
        slateMotion: true
      })
    }),
    Object.freeze({
      id: 'study',
      name: '专注学习',
      tagline: '温润低扰 · 抹茶雾绿 · 静心阅读',
      swatch: ['#f4f3f0', '#4f9a6b', '#5da399'],
      settings: Object.freeze({
        uiTheme: 'light',
        glassIntensity: 'frosted',
        accentMode: 'custom',
        accentTheme: Object.freeze({
          light: Object.freeze({dots: Object.freeze([{h: 138, c: .42}, {h: 168, c: .32}]), int: 0.7, grain: 0.2}),
          dark: Object.freeze({dots: Object.freeze([{h: 138, c: .48}, {h: 168, c: .38}]), int: 0.8, grain: 0.25})
        }),
        slateEnabled: true,
        slateLight: false,
        slateGlassPlayer: true,
        slateImmersive: false,
        slateMotion: false,
        sceneMode: 'study'
      })
    })
  ]);

  function resolveScenePreset(id) {
    const found = SCENE_PRESETS.find(p => p.id === id);
    if (!found) return null;
    return {
      ...found,
      settings: {
        ...found.settings,
        accentTheme: {
          light: {dots: found.settings.accentTheme.light.dots.map(d => ({...d})), int: found.settings.accentTheme.light.int, grain: found.settings.accentTheme.light.grain},
          dark: {dots: found.settings.accentTheme.dark.dots.map(d => ({...d})), int: found.settings.accentTheme.dark.int, grain: found.settings.accentTheme.dark.grain}
        }
      }
    };
  }

  function matchScenePreset(state) {
    if (!state || typeof state !== 'object') return null;
    const glass = normalizeGlassIntensity(state.glassIntensity);
    for (const p of SCENE_PRESETS) {
      const s = p.settings;
      if (state.uiTheme !== s.uiTheme) continue;
      if (glass !== s.glassIntensity) continue;
      if (state.accentMode !== s.accentMode) continue;
      if (Boolean(state.slateLight) !== Boolean(s.slateLight)) continue;
      if (Boolean(state.slateImmersive) !== Boolean(s.slateImmersive)) continue;
      const side = s.uiTheme === 'dark' ? 'dark' : 'light';
      const curDot = state.accentTheme?.[side]?.dots?.[0];
      const refDot = s.accentTheme[side].dots[0];
      if (!curDot || Math.abs(curDot.h - refDot.h) > 6 || Math.abs(curDot.c - refDot.c) > 0.08) continue;
      return p.id;
    }
    return null;
  }

  /** Build a 7-point normalized sparkline path for the popup mini dashboard. */
  function sparklinePoints(daySeconds, width = 108, height = 28, padY = 3) {
    const arr = Array.isArray(daySeconds) && daySeconds.length ? daySeconds.map(v => Math.max(0, Number(v) || 0)) : [0, 0, 0, 0, 0, 0, 0];
    const max = Math.max(600, ...arr);
    const n = arr.length;
    const step = n > 1 ? width / (n - 1) : 0;
    const usableH = Math.max(4, height - padY * 2);
    const pts = arr.map((v, i) => ({
      x: round1(i * step),
      y: round1(height - padY - (v / max) * usableH),
      seconds: v
    }));
    const linePath = pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x + ',' + p.y).join(' ');
    const areaPath = linePath + ' L' + pts[pts.length - 1].x + ',' + height + ' L' + pts[0].x + ',' + height + ' Z';
    return {points: pts, linePath, areaPath, max};
  }

  const api = Object.freeze({
    GLASS_INTENSITIES,
    SCENE_PRESETS,
    normalizeGlassIntensity,
    ringGeometry,
    estimateSavings,
    computeActivityRings,
    computeFunEquivalents,
    computeAchievements,
    resolveScenePreset,
    matchScenePreset,
    sparklinePoints
  });

  root.__BTR_STUDIO_DELIGHT__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
