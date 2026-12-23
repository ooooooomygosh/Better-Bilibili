/* 通用播放器 — pure logic shared by the overlay (vp-ui.js), subtitles (vp-asr.js) and the frame strip (vp-strip.js).
 * No DOM here, so node tests cover every rule: the speed ladder, gesture maths, which video to take over, time
 * formatting, the wall-clock → media-time map that keeps recorded speech aligned when the viewer changes speed or
 * pauses, cue lookup and merging, frame sampling and the contact-sheet grid. */
(function (root) {
  'use strict';
  if (root.__BTR_VP_CORE__) return;

  /* ---------- speed ---------- */
  const SPEEDS = Object.freeze([0.25, 0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 8, 16]);
  const MIN_SPEED = 0.25, MAX_SPEED = 16;
  const round2 = x => Math.round(x * 100) / 100;
  const clampSpeed = x => {
    const v = Number(x);
    return Number.isFinite(v) ? round2(Math.min(MAX_SPEED, Math.max(MIN_SPEED, v))) : 1;
  };
  /** Next rung of the ladder up (dir > 0) or down; a value between rungs moves to the nearest rung in that direction. */
  function stepSpeed(cur, dir) {
    const c = clampSpeed(cur);
    if (dir > 0) return SPEEDS.find(s => s > c + 1e-6) ?? MAX_SPEED;
    for (let i = SPEEDS.length - 1; i >= 0; i--) if (SPEEDS[i] < c - 1e-6) return SPEEDS[i];
    return MIN_SPEED;
  }
  /** Fine step (Shift+[ / ]): 0.05 below 2×, 0.1 up to 4×, then 0.5. */
  function fineSpeed(cur, dir) {
    const c = clampSpeed(cur);
    const step = (dir > 0 ? c >= 4 : c > 4) ? 0.5 : (dir > 0 ? c >= 2 : c > 2) ? 0.1 : 0.05;
    return clampSpeed(c + (dir > 0 ? step : -step));
  }
  const speedLabel = s => `${String(round2(s)).replace(/^0\./, '0.')}×`;

  /* ---------- time ---------- */
  function formatTime(sec, withHours) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const s = Math.floor(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    const pad = n => String(n).padStart(2, '0');
    return h || withHours ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }
  /** "+0:32" / "−1:05" / "+1:02:05" for a seek preview. */
  function formatDelta(d) {
    const sign = d < 0 ? '−' : '+', a = Math.abs(Math.round(d));
    return sign + (a < 600 ? formatTime(a).slice(1) : formatTime(a));
  }

  /* ---------- gestures ---------- */
  const DEAD_ZONE = 10;
  /** Lock a drag to one axis once it leaves the dead zone; null while undecided. */
  function dragAxis(dx, dy, dead = DEAD_ZONE) {
    if (Math.hypot(dx, dy) < dead) return null;
    return Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v';
  }
  /** Horizontal drag → target time. The full width spans min(duration, 120 s) (90 s minimum), so short clips are
   * precise and long films still move a minute or two per swipe; the result stays inside [0, duration]. */
  function seekTarget(dx, width, duration, from) {
    if (!(duration > 0) || !(width > 0)) return from || 0;
    const span = Math.min(duration, Math.max(90, Math.min(120, duration)));
    const t = from + (dx / width) * span;
    return Math.min(duration, Math.max(0, t));
  }
  /** Vertical drag → new level (volume 0…1 or brightness 0.4…1.6). Up raises; the video's height × 0.8 is the full range. */
  function dragLevel(dy, height, from, min = 0, max = 1) {
    const h = Math.max(80, height * 0.8);
    const v = from + (-dy / h) * (max - min);
    return Math.round(Math.min(max, Math.max(min, v)) * 100) / 100;
  }
  /** Which side of the video a gesture belongs to: left = brightness, right = volume. */
  const sideOf = (x, width) => (x < width / 2 ? 'left' : 'right');
  /** Wheel delta → volume step (one notch ≈ 5 %). */
  function wheelVolume(vol, deltaY) {
    // A mouse wheel click (|delta| ≥ 40, scaled differently per platform) is at least one notch; a trackpad's small
    // deltas add up smoothly.
    const a = Math.abs(deltaY), n = a >= 40 ? Math.max(1, a / 100) : a / 100;
    const notch = Math.max(-3, Math.min(3, -Math.sign(deltaY) * n));
    return Math.round(Math.min(1, Math.max(0, vol + notch * 0.05)) * 100) / 100;
  }

  /* ---------- which video ---------- */
  /** Score candidates {area, visibleArea, playing, duration, muted, hasAudio}; the largest visible one wins, a playing
   * one gets a strong bonus, tiny or decorative loops (muted, no duration or < 3 s) lose. Returns the index or -1. */
  function pickVideo(list) {
    let best = -1, bestScore = 0;
    list.forEach((v, i) => {
      if (!v || v.visibleArea < 200 * 112) return;
      let score = v.visibleArea;
      if (v.playing) score *= 3;
      if (v.duration > 0 && v.duration < 3) score *= 0.2;
      if (v.muted && v.loop) score *= 0.3;
      if (score > bestScore) { best = i; bestScore = score; }
    });
    return best;
  }
  /** Is this host part of Bilibili (which has its own stack, so the universal player never runs there)? */
  const isBilibili = host => /(^|\.)(bilibili\.com|bilivideo\.com|bilivideo\.cn|hdslb\.com|biligame\.com)$/i.test(String(host || ''));

  /* ---------- time map: recorded audio samples → media time ---------- */
  /** Built while recording: mark(sampleIndex, mediaTime) at every audio buffer. mediaAt(sample) interpolates between
   * marks and, past the last mark, extrapolates at the last known rate, so speech recorded at 2× or across a pause
   * lands on the right media time. */
  function timeMap() {
    const marks = [];
    return {
      mark(sample, media) {
        const last = marks[marks.length - 1];
        if (last && sample <= last[0]) { last[1] = media; return; }
        marks.push([sample, media]);
      },
      mediaAt(sample, rate = 16000, speed = 1) {
        if (!marks.length) return sample / rate;
        let lo = 0, hi = marks.length - 1;
        if (sample <= marks[0][0]) return marks[0][1] - (marks[0][0] - sample) / rate * speed;
        if (sample >= marks[hi][0]) {
          const [s1, m1] = marks[hi], prev = marks[hi - 1];
          const k = prev && s1 > prev[0] ? (m1 - prev[1]) / (s1 - prev[0]) : speed / rate;
          return m1 + (sample - s1) * (k > 0 && k < 64 / rate ? k : speed / rate);
        }
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (marks[mid][0] <= sample) lo = mid; else hi = mid; }
        const [s0, m0] = marks[lo], [s1, m1] = marks[hi];
        return m0 + (m1 - m0) * (sample - s0) / (s1 - s0);
      },
      get size() { return marks.length; }
    };
  }
  /** Lines [[from, to, text]] timed in seconds of the recorded clip → media time through the map. */
  function alignLines(lines, map, rate = 16000) {
    const out = [];
    for (const l of lines || []) {
      const from = map.mediaAt(Math.round((Number(l[0]) || 0) * rate), rate), to = map.mediaAt(Math.round((Number(l[1]) || Number(l[0]) || 0) * rate), rate);
      const text = String(l[2] || '').trim();
      if (text && Number.isFinite(from)) out.push([round2(from), round2(Math.max(from + 0.4, to)), text]);
    }
    return out;
  }

  /* ---------- cues ---------- */
  /** Cue on screen at time t: the last cue that started at or before t and has not ended (cues sorted by start). */
  function cueAt(cues, t) {
    let lo = 0, hi = cues.length - 1, idx = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (cues[mid][0] <= t + 1e-3) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    if (idx < 0) return -1;
    return t <= cues[idx][1] + 0.25 ? idx : -1;
  }
  /** Add new cues; a new cue replaces old ones it overlaps by more than half (re-recorded after a seek back). */
  function mergeCues(cues, add) {
    const out = cues.slice();
    for (const c of add || []) {
      const len = Math.max(0.1, c[1] - c[0]);
      for (let i = out.length - 1; i >= 0; i--) {
        const o = out[i], overlap = Math.min(o[1], c[1]) - Math.max(o[0], c[0]);
        if (overlap > 0.5 * Math.min(len, Math.max(0.1, o[1] - o[0]))) out.splice(i, 1);
      }
      out.push(c);
    }
    return out.sort((a, b) => a[0] - b[0]);
  }
  /** Media ranges already covered by recorded chunks: [[from, to]], merged. Used to skip re-recording. */
  function addRange(ranges, from, to) {
    const all = [...ranges, [from, to]].filter(r => r[1] > r[0]).sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const r of all) {
      const last = out[out.length - 1];
      if (last && r[0] <= last[1] + 0.5) last[1] = Math.max(last[1], r[1]); else out.push([r[0], r[1]]);
    }
    return out;
  }
  const covered = (ranges, t) => ranges.some(r => t >= r[0] && t < r[1] - 1);

  /** Parse WebVTT or SRT text into cues [[from, to, text]]. */
  function parseSubtitles(text) {
    const out = [];
    const ts = s => { const m = String(s).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/); return m ? (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000 : NaN; };
    for (const block of String(text || '').replace(/\r/g, '').split(/\n{2,}/)) {
      const lines = block.split('\n');
      const at = lines.findIndex(l => l.includes('-->'));
      if (at < 0) continue;
      const [a, b] = lines[at].split('-->');
      const from = ts(a), to = ts(b);
      const body = lines.slice(at + 1).join('\n').replace(/<[^>]+>/g, '').trim();
      if (Number.isFinite(from) && Number.isFinite(to) && body) out.push([from, to, body]);
    }
    return out.sort((x, y) => x[0] - y[0]);
  }

  /* ---------- frame strip ---------- */
  /** n evenly spaced sample times, each in the middle of its slice, never on the very first or last frame. */
  function frameTimes(duration, n) {
    if (!(duration > 0) || !(n > 0)) return [];
    return Array.from({length: n}, (_, i) => round2((i + 0.5) * duration / n));
  }
  /** Scene mode: from dense samples' difference scores pick the n most distinct cut points, at least `gap` s apart,
   * returned in time order. diffs: [{t, d}] where d is the change from the previous sample. */
  function pickScenes(diffs, n, gap = 2) {
    const chosen = [];
    for (const s of [...diffs].sort((a, b) => b.d - a.d)) {
      if (chosen.length >= n) break;
      if (chosen.every(c => Math.abs(c.t - s.t) >= gap)) chosen.push(s);
    }
    return chosen.map(c => c.t).sort((a, b) => a - b);
  }
  /** Contact sheet grid for n frames of aspect `ratio` (w/h): columns chosen so the sheet is close to 16:10. */
  function sheetGrid(n, ratio = 16 / 9, width = 1600) {
    if (!(n > 0)) return {cols: 0, rows: 0, cellW: 0, cellH: 0, width: 0, height: 0};
    let cols = 1, bestErr = Infinity;
    for (let c = 1; c <= Math.min(8, n); c++) {
      const r = Math.ceil(n / c), sheet = (c * ratio) / r, err = Math.abs(Math.log(sheet / 1.6)) + (r * c - n) * 0.05;
      if (err < bestErr) { bestErr = err; cols = c; }
    }
    const rows = Math.ceil(n / cols), pad = 12, label = 22;
    const cellW = Math.floor((width - pad * (cols + 1)) / cols), cellH = Math.round(cellW / ratio);
    return {cols, rows, cellW, cellH, pad, label, width, height: pad + rows * (cellH + label + pad)};
  }

  /* ---------- per-site memory ---------- */
  const SITE_DEFAULTS = Object.freeze({speed: 1, mode: '', holdSpeed: 3, sr: '', srLevel: 'std'});
  function siteSettings(all, origin) {
    const s = all && typeof all === 'object' && all[origin] && typeof all[origin] === 'object' ? all[origin] : {};
    return {
      speed: clampSpeed(s.speed ?? 1),
      // '' = decide per video (full takeover for the browser's own controls, lite where the site draws its own).
      mode: ['full', 'lite'].includes(s.mode) ? s.mode : '',
      holdSpeed: [2, 3, 4].includes(s.holdSpeed) ? s.holdSpeed : 3,
      sr: ['', 'fsr', 'anime'].includes(s.sr) ? s.sr : '',
      srLevel: ['soft', 'std', 'sharp', 'fast'].includes(s.srLevel) ? s.srLevel : 'std'
    };
  }

  /** Linear-interpolating resampler for mono Float32 audio (good enough for speech at 16 kHz). */
  function resample(input, fromRate, toRate) {
    if (fromRate === toRate) return Float32Array.from(input);
    const ratio = fromRate / toRate, n = Math.floor(input.length / ratio), out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i * ratio, j = Math.floor(x), f = x - j;
      out[i] = input[j] * (1 - f) + (input[j + 1] ?? input[j]) * f;
    }
    return out;
  }
  /** Root-mean-square level of a buffer: tells silence (a muted capture or a cross-origin source) from speech. */
  function rms(buf) {
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return buf.length ? Math.sqrt(s / buf.length) : 0;
  }

  const api = {SPEEDS, MIN_SPEED, MAX_SPEED, clampSpeed, stepSpeed, fineSpeed, speedLabel, formatTime, formatDelta, DEAD_ZONE, dragAxis,
    seekTarget, dragLevel, sideOf, wheelVolume, pickVideo, isBilibili, timeMap, alignLines, cueAt, mergeCues, addRange, covered,
    parseSubtitles, frameTimes, pickScenes, sheetGrid, SITE_DEFAULTS, siteSettings, resample, rms};
  root.__BTR_VP_CORE__ = Object.freeze(api);
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
