/* BiliThrottle 播放小功能: pure rules for autoplay, playback speed and the default player size.
 * Shared by player-tweaks.js, the settings UI and the tests. Nothing here touches the page.
 */
(function (root) {
  'use strict';
  const MIN_RATE = 0.25, MAX_RATE = 4, STEP = 0.25;
  // Holding → fast-forwards. B 站 clamps every speed to 0.25–4, so 4 is the top everywhere.
  const HOLD_LADDER = Object.freeze([1.5, 2, 2.5, 3, 4]);  // what ↑ ↓ step through while → is held
  const HOLD_SPEEDS = Object.freeze([2, 2.5, 3, 4, 0]);    // the setting; 0 is 跟随 B 站
  const MENU_SPEEDS = Object.freeze([4, 3, 2.5]);          // added above B 站's own 2.0x … 0.5x
  const defaults = Object.freeze({
    autoplayMode: 'native', autoplayStopAtListEnd: false,
    speedRemember: false, speedSteps: false, speedHold: 3, sceneStudySpeed: 0,
    playerDefaultMode: 'normal'
  });
  // Labels and hints for the settings UI, in display order.
  const AUTOPLAY = Object.freeze({
    native: {label: '跟随 B 站', hint: '不干预，B 站自己的「自动连播」开关说了算。'},
    listOnly: {label: '只连播合集', hint: '分 P 和合集照常往下播，播完不再自动跳到推荐视频。'},
    off: {label: '播完就停', hint: '每个视频播完都停下，分 P 和合集也不自动播下一个。'}
  });
  const SCREEN = Object.freeze({
    normal: {label: '默认'}, wide: {label: '宽屏'}, webfull: {label: '网页全屏'}
  });
  const STUDY_SPEEDS = Object.freeze([0, 1, 1.25, 1.5, 1.75, 2, 2.5, 3]);

  /** A usable playback rate (0.25–4, two decimals), or 0 for anything else. */
  function rate(value) {
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(Math.min(MAX_RATE, Math.max(MIN_RATE, n)) * 100) / 100;
  }
  const pick = (table, value, fallback) => Object.hasOwn(table, value) ? value : fallback;
  function settings(raw = {}) {
    return {
      autoplayMode: pick(AUTOPLAY, raw.autoplayMode, 'native'),
      autoplayStopAtListEnd: raw.autoplayStopAtListEnd === true,
      speedRemember: raw.speedRemember === true,
      speedSteps: raw.speedSteps === true,
      speedHold: HOLD_SPEEDS.includes(Number(raw.speedHold ?? NaN)) ? Number(raw.speedHold) : defaults.speedHold,
      sceneStudySpeed: rate(raw.sceneStudySpeed),
      playerDefaultMode: pick(SCREEN, raw.playerDefaultMode, 'normal')
    };
  }
  /** The next rate on the 0.25 grid above (dir > 0) or below the current one, kept inside 0.25–4. */
  function step(current, dir) {
    const now = rate(current) || 1, cells = now / STEP;
    const next = dir > 0 ? Math.floor(cells + 1e-6) + 1 : Math.ceil(cells - 1e-6) - 1;
    return rate(next * STEP) || MIN_RATE;
  }
  /** The speed a held → plays at: what the viewer chose (or B 站's own), but always faster than the speed it started from. */
  function holdRate(want, base) {
    const from = rate(base) || 1, to = rate(want) || 2;
    return to > from ? to : HOLD_LADDER.find(v => v > from) || MAX_RATE;
  }
  /** One step up (dir > 0) or down on the hold ladder; stays put at the ends. */
  function holdStep(current, dir) {
    const now = rate(current) || 1;
    return (dir > 0 ? HOLD_LADDER.find(v => v > now) : HOLD_LADDER.findLast(v => v < now)) || now;
  }
  const label = value => `${Number((rate(value) || 1).toFixed(2))}x`;
  /** +1 for Shift+>, -1 for Shift+<, 0 for every other key. Works on layouts where the symbols sit elsewhere. */
  function stepKey(event) {
    if (!event || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return 0;
    if (event.key === '>' || (event.key !== '<' && event.code === 'Period')) return 1;
    if (event.key === '<' || event.code === 'Comma') return -1;
    return 0;
  }
  /** The rate a newly loaded video should get: the study-mode default first, then the remembered one. */
  function wanted(cfg, sceneMode, last) {
    if (sceneMode === 'study' && rate(cfg.sceneStudySpeed)) return {rate: rate(cfg.sceneStudySpeed), why: 'study'};
    if (cfg.speedRemember && rate(last)) return {rate: rate(last), why: 'remember'};
    return null;
  }
  /** Whether B 站's end-of-video countdown ("取消连播") should be cancelled. Inside a list B 站 switches
   *  parts without a countdown, so a countdown always means "jump to a recommended video". */
  function cancels(cfg, hasList) {
    if (cfg.autoplayMode === 'off' || cfg.autoplayMode === 'listOnly') return true;
    return cfg.autoplayStopAtListEnd === true && hasList === true;
  }
  /** `path` is the pathname without a language prefix. */
  const playerPage = path => /^\/(?:video|bangumi\/play|list|medialist|festival)\//i.test(String(path || ''));
  const listPage = path => /^\/(?:bangumi\/play|list|medialist)\//i.test(String(path || ''));

  const api = Object.freeze({MIN_RATE, MAX_RATE, STEP, defaults, AUTOPLAY, SCREEN, STUDY_SPEEDS, HOLD_LADDER, HOLD_SPEEDS, MENU_SPEEDS, KEYS: Object.freeze(Object.keys(defaults)),
    rate, settings, step, holdRate, holdStep, label, stepKey, wanted, cancels, playerPage, listPage});
  root.__BTR_PLAYER_TWEAKS_CORE__ = api;
  if (typeof module === 'object') module.exports = api;
})(globalThis);
