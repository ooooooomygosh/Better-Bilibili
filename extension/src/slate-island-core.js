/* BiliThrottle r16 · island — pure logic shared by the player HUD (slate-hud.js), the focus timer (slate-timer.js),
 * the card tilt (slate-tilt.js) and the node tests: HUD labels and seek deltas, the timer state machine and its
 * clock text, the tilt angles, and the Spotlight time-jump parser. No DOM, no chrome.*
 */
(function (root) {
  'use strict';

  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const pad = n => String(n).padStart(2, '0');

  /* ---------- clocks ---------- */
  /** Seconds → "0:05" / "12:30" / "1:02:15". */
  function clock(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return h ? h + ':' + pad(m) + ':' + pad(s % 60) : m + ':' + pad(s % 60);
  }
  /** Milliseconds left → "24:59" / "1:00:00"; rounds up, so a fresh 25 minutes reads 25:00 and 0 only at the end. */
  function countdown(ms) {
    const s = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return (h ? h + ':' + pad(m) : pad(m)) + ':' + pad(s % 60);
  }

  /* ---------- player HUD ---------- */
  /** "+5 秒" / "−1:30" / "+1:02:15". */
  function seekDelta(delta) {
    const d = Math.round(Number(delta) || 0), a = Math.abs(d);
    return (d < 0 ? '\u2212' : '+') + (a < 60 ? a + ' 秒' : clock(a));
  }
  /** 1.5 → "1.5×", 2 → "2.0×", 1.25 → "1.25×". */
  function rateLabel(rate) {
    const r = Math.round((Number(rate) || 1) * 100) / 100;
    const s = String(r);
    return (s.includes('.') ? s : s + '.0') + '\u00d7';
  }
  /** Where the speed gauge's needle points, in degrees from straight up: 1× up, 4× far right, 0.25× far left. */
  const gaugeTurn = rate => Math.round(clamp(Math.log2(Number(rate) || 1), -2, 2) * 55);
  /** Volume level 0–100 and the muted flag → what the HUD shows. */
  function volumeView(volume, muted) {
    const level = muted ? 0 : clamp(Math.round((Number(volume) || 0) * 100), 0, 100);
    return {level, muted: !!muted || level === 0, text: muted || level === 0 ? '静音' : String(level),
      icon: muted || level === 0 ? 'mute' : level < 50 ? 'low' : 'high'};
  }
  /**
   * Is a jump of the playback position a seek worth showing? Not the first sample, not a new video (duration changed),
   * not the drift of normal playback, and not a jump backwards to the start when the next video or part begins.
   */
  function seekWorth(prev, next) {
    if (!prev || !next || !(prev.duration > 0) || Math.abs(prev.duration - next.duration) > 0.5) return false;
    const moved = next.time - prev.time, wall = Math.max(0, next.at - prev.at) / 1000;
    const expected = prev.paused ? 0 : wall * (prev.rate || 1);
    if (Math.abs(moved - expected) < 1.2) return false;
    if (next.time < 1 && moved < 0 && prev.time > 5) return false;
    return true;
  }

  /**
   * Is this input a viewer's player gesture (so a volume / speed / seek change right after it may show the HUD)?
   * e: {type, key, inPlayer, editable}. Keys count anywhere on the page unless focus is in an editable field (typing
   * a comment never does); a wheel or press counts only inside the player.
   */
  const PLAYER_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', '[', ']', '<', '>', ',', '.', 'm', 'M', '!', '@']); // ! @: B 站's Shift+1 and Shift+2
  function playerGesture(e) {
    if (!e || e.editable) return false;
    if (e.type === 'keydown') return PLAYER_KEYS.has(e.key);
    return (e.type === 'pointerdown' || e.type === 'wheel') && !!e.inPlayer;
  }
  /** A seek the kernel or 跳过 made on purpose stamps video.dataset.btrSilentSeek = Date.now(): no HUD for ~800 ms. */
  const SILENT_MS = 800;
  const silentSeek = (stamp, now = Date.now()) => { const t = Number(stamp); return t > 0 && now - t >= -50 && now - t < SILENT_MS; };

  /* ---------- focus timer ---------- */
  const TIMER_KEY = 'slateFocusTimer';
  const PRESETS = Object.freeze([15, 25, 45]);
  const MIN_MINUTES = 1, MAX_MINUTES = 180;
  const IDLE = Object.freeze({status: 'idle', minutes: 25, total: 0, end: 0, left: 0, startedAt: 0});
  const minutesOf = m => clamp(Math.round(Number(m) || 0), MIN_MINUTES, MAX_MINUTES);

  /** A stored timer, made safe: unknown shapes become idle; a running one whose end has passed is done. */
  function normalizeTimer(raw, now = Date.now()) {
    if (!raw || typeof raw !== 'object') return {...IDLE};
    const status = ['running', 'paused', 'done'].includes(raw.status) ? raw.status : 'idle';
    const t = {status, minutes: minutesOf(raw.minutes || 25), total: Math.max(0, Number(raw.total) || 0),
      end: Math.max(0, Number(raw.end) || 0), left: Math.max(0, Number(raw.left) || 0), startedAt: Math.max(0, Number(raw.startedAt) || 0), announced: raw.announced === true};
    if (status === 'running' && !(t.end > 0)) return {...IDLE, minutes: t.minutes};
    if (status === 'running' && t.end <= now) t.status = 'done';
    if (status === 'paused' && !(t.left > 0)) return {...IDLE, minutes: t.minutes};
    return t;
  }
  function startTimer(minutes, now = Date.now()) {
    const m = minutesOf(minutes), total = m * 60000;
    return {status: 'running', minutes: m, total, end: now + total, left: total, startedAt: now};
  }
  function pauseTimer(t, now = Date.now()) {
    t = normalizeTimer(t, now);
    if (t.status !== 'running') return t;
    return {...t, status: 'paused', left: Math.max(0, t.end - now), end: 0};
  }
  function resumeTimer(t, now = Date.now()) {
    t = normalizeTimer(t, now);
    if (t.status !== 'paused') return t;
    return {...t, status: 'running', end: now + t.left};
  }
  /** Back to the beginning of the same length, paused: a reset never starts counting by itself. */
  function resetTimer(t, now = Date.now()) {
    t = normalizeTimer(t, now);
    if (t.status === 'idle') return t;
    const total = t.minutes * 60000;
    return {...t, status: 'paused', total, left: total, end: 0};
  }
  const stopTimer = t => ({...IDLE, minutes: normalizeTimer(t).minutes});
  /** 「再看 5 分钟」: a fresh short run. */
  const extendTimer = (minutes = 5, now = Date.now()) => startTimer(minutes, now);
  /** Milliseconds left to show. */
  function timerLeft(t, now = Date.now()) {
    t = normalizeTimer(t, now);
    if (t.status === 'running') return Math.max(0, t.end - now);
    if (t.status === 'paused') return t.left;
    return 0;
  }
  /** 0 at the start → 1 at the end. */
  function timerProgress(t, now = Date.now()) {
    t = normalizeTimer(t, now);
    if (!t.total || t.status === 'idle') return 0;
    if (t.status === 'done') return 1;
    return clamp(1 - timerLeft(t, now) / t.total, 0, 1);
  }
  /** What a click on the capsule pill does: running → pause, paused → resume. */
  function timerClick(t, now = Date.now()) {
    t = normalizeTimer(t, now);
    return t.status === 'running' ? pauseTimer(t, now) : t.status === 'paused' ? resumeTimer(t, now) : t;
  }

  /* ---------- card tilt ---------- */
  const TILT_MAX = 2.5;
  /**
   * Pointer at (x, y) over a card box {left, top, width, height} → {rx, ry, px, py}: rotation in degrees, at most
   * ±TILT_MAX, and the pointer as percentages for the sheen. The card leans away from the pointer, like a card
   * pressed where the finger is. Outside the box the angles stop at the edge.
   */
  function tiltAngles(x, y, box, max = TILT_MAX) {
    const w = Math.max(1, box?.width || 0), h = Math.max(1, box?.height || 0);
    const px = clamp(((Number(x) || 0) - (box?.left || 0)) / w, 0, 1), py = clamp(((Number(y) || 0) - (box?.top || 0)) / h, 0, 1);
    const r = v => Math.round(v * 100) / 100 + 0;
    return {rx: r((0.5 - py) * -2 * max), ry: r((px - 0.5) * 2 * max), px: r(px * 100), py: r(py * 100)};
  }
  /** The transform for those angles. */
  const tiltTransform = a => 'perspective(900px) rotateX(' + a.rx + 'deg) rotateY(' + a.ry + 'deg)';

  /* ---------- Spotlight: time jumps ---------- */
  /**
   * "12:30" / "1:02:15" / "90:00" / "12：30" → {kind: 'at', seconds}; "+30s" / "+30" / "+1:30" / "＋30秒" / "-15s" /
   * "快进 30 秒" / "后退 15 秒" → {kind: 'by', seconds}; otherwise null. A bare number is never a time (it may be a search).
   */
  function parseTimeJump(query) {
    const q = String(query ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!q) return null;
    let m = /^(\d{1,2}):([0-5]?\d)(?::([0-5]?\d))?$/.exec(q);
    if (m) {
      if (m[3] != null) return {kind: 'at', seconds: +m[1] * 3600 + +m[2] * 60 + +m[3]};
      return {kind: 'at', seconds: +m[1] * 60 + +m[2]};
    }
    m = /^(?:(\+|-|快进|前进|后退|倒退|往后|往前)\s*)?(\d{1,4})(?:\s*(s|秒|m|分钟|分))?$/.exec(q);
    if (m && (m[1] || m[3])) {
      if (!m[1] && !/^\d/.test(q)) return null;
      const unit = m[3] === 'm' || m[3] === '分钟' || m[3] === '分' ? 60 : 1;
      const back = m[1] === '-' || m[1] === '后退' || m[1] === '倒退' || m[1] === '往前';
      const n = +m[2] * unit;
      if (!n) return null;
      return {kind: 'by', seconds: back ? -n : n};
    }
    m = /^(\+|-)(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)$/.exec(q);
    if (m) {
      const n = (+(m[2] || 0)) * 3600 + +m[3] * 60 + +m[4];
      return n ? {kind: 'by', seconds: m[1] === '-' ? -n : n} : null;
    }
    return null;
  }
  /** Where a jump lands, clamped to the video: {target, delta}. */
  function jumpTarget(jump, current, duration) {
    const cur = Math.max(0, Number(current) || 0), dur = Number(duration) > 0 ? Number(duration) : Infinity;
    const want = jump.kind === 'at' ? jump.seconds : cur + jump.seconds;
    const target = clamp(want, 0, Math.max(0, dur - 0.25));
    return {target, delta: target - cur};
  }

  /* ---------- Spotlight: focus timer commands ---------- */
  /**
   * "番茄钟" / "番茄钟 25" / "番茄钟 25 分钟" / "专注 45 分钟" / "计时 15" → {minutes|null}; "番茄钟 暂停|继续|结束|重置" →
   * {action}; otherwise null. minutes null = offer the presets.
   */
  function parseTimerCommand(query) {
    const q = String(query ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '');
    if (!q) return null;
    let m = /^(?:番茄钟|专注|专注计时|观影计时|计时器|计时|pomodoro|focus|timer)(?:钟)?(暂停|继续|结束|停止|取消|重置|reset|pause|resume|stop)?(\d{1,3})?(?:分钟|分|min|m)?$/.exec(q);
    if (m) {
      const words = {暂停: 'pause', pause: 'pause', 继续: 'resume', resume: 'resume', 结束: 'stop', 停止: 'stop', 取消: 'stop', stop: 'stop', 重置: 'reset', reset: 'reset'};
      if (m[1]) return {action: words[m[1]]};
      if (m[2]) { const n = +m[2]; return n >= MIN_MINUTES && n <= MAX_MINUTES ? {minutes: n} : null; }
      return {minutes: null};
    }
    m = /^(?:专注|看|观影)?(\d{1,3})分钟(?:番茄钟|专注)?$/.exec(q);
    if (m && /番茄钟|专注/.test(q)) { const n = +m[1]; return n >= MIN_MINUTES && n <= MAX_MINUTES ? {minutes: n} : null; }
    return null;
  }

  const api = Object.freeze({clamp, clock, countdown, seekDelta, rateLabel, gaugeTurn, volumeView, seekWorth, playerGesture, silentSeek, SILENT_MS,
    TIMER_KEY, PRESETS, IDLE, MIN_MINUTES, MAX_MINUTES, normalizeTimer, startTimer, pauseTimer, resumeTimer, resetTimer, stopTimer,
    extendTimer, timerLeft, timerProgress, timerClick, TILT_MAX, tiltAngles, tiltTransform, parseTimeJump, jumpTarget, parseTimerCommand});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.__BTR_ISLAND_CORE__ = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
