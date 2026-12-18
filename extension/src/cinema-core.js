/* 观影工具 (cinema tools): the pure parts, shared by cinema-tools.js and the unit tests.
 * - media keys per part (BV1xx#p2, ep123), snap file names, time formats;
 * - the A-B loop state machine and the per-video moments list;
 * - danmaku for the mini window: the public XML list parsed with mode, size and colour, thinned to a readable
 *   density, and laid out in lanes against the video clock (positions are a function of currentTime, so pause,
 *   seek and playback rate need no bookkeeping);
 * - zoom and pan for 画面放大: zoom about a point, pan clamped so the picture always covers the frame. */
(function (root) {
  'use strict';

  const MAX_MOMENTS = 50, MAX_VIDEOS = 200, MIN_AB_SPAN = 0.5;

  /* ---------- time, keys, names ---------- */
  function formatTime(sec) {
    const s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60;
    const mm = String(m).padStart(2, '0'), ss = String(r).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  const LANG = /^\/[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?(?=\/)/i;
  /** One key per playable part: BV1xx (part 1), BV1xx#p2, av170001#p3, ep123 or ss456 (bangumi), or '' elsewhere. */
  function mediaKey(href) {
    let u;
    try { u = new URL(href, 'https://www.bilibili.com'); } catch { return ''; }
    const path = u.pathname.replace(LANG, '');
    const p = Math.max(1, Math.floor(Number(u.searchParams.get('p')) || 1));
    const part = id => (p > 1 ? `${id}#p${p}` : id);
    const qbv = u.searchParams.get('bvid');
    if (/^\/(?:list|medialist)\//.test(path) && qbv && /^BV[0-9A-Za-z]{10}$/.test(qbv)) return part(qbv);
    let m = /^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/.exec(path);
    if (m) return part(m[1]);
    m = /^\/video\/av(\d{1,20})(?:\/|$)/i.exec(path);
    if (m) return part('av' + m[1]);
    m = /^\/bangumi\/play\/(ep|ss)(\d{1,12})(?:\/|$)/i.exec(path);
    if (m) return m[1].toLowerCase() + m[2];
    return '';
  }
  function snapName(key, sec, suffix = '') {
    const safe = String(key || 'bilibili').replace('#', '_').replace(/[^0-9A-Za-z_-]/g, '') || 'bilibili';
    return `${safe}_${formatTime(sec).replace(/:/g, '-')}${suffix}.png`;
  }

  /* ---------- A-B loop ---------- */
  const abIdle = () => ({status: 'idle', a: null, b: null});
  function abNext(state, t) {
    const at = Number.isFinite(t) && t >= 0 ? t : 0;
    if (!state || state.status === 'idle') return {status: 'hasA', a: at, b: null};
    if (state.status === 'hasA') {
      let a = state.a, b = at;
      if (b < a) [a, b] = [b, a];
      if (b - a < MIN_AB_SPAN) b = a + MIN_AB_SPAN;
      return {status: 'active', a, b};
    }
    return abIdle();
  }
  /** Where to jump, or -1: past B (a frame early, so B itself is never shown twice) or before A. */
  function abJump(state, t) {
    if (!state || state.status !== 'active' || !Number.isFinite(t)) return -1;
    return t >= state.b - 0.05 || t < state.a - 0.5 ? state.a : -1;
  }

  /* ---------- moments ---------- */
  function cleanMoments(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    return list.filter(m => m && Number.isFinite(Number(m.t)) && Number(m.t) >= 0)
      .map(m => ({t: Math.round(Number(m.t) * 10) / 10, note: String(m.note || '').trim().slice(0, 60), at: Number(m.at) || 0}))
      .filter(m => { const k = m.t + '|' + m.note; if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => a.t - b.t).slice(0, MAX_MOMENTS);
  }
  function addMoment(list, t, note = '', at = Date.now()) {
    const base = cleanMoments(list);
    const time = Math.round(Math.max(0, Number(t) || 0) * 10) / 10;
    // A second mark within a second of an existing one replaces it (a double press is one moment).
    const rest = base.filter(m => Math.abs(m.t - time) >= 1);
    const next = cleanMoments([...rest, {t: time, note, at}]);
    return next.length > MAX_MOMENTS ? next.slice(-MAX_MOMENTS) : next;
  }
  const removeMoment = (list, t) => cleanMoments(list).filter(m => m.t !== t);
  /** Keep the most recently touched videos only. */
  function pruneStore(store, limit = MAX_VIDEOS) {
    const out = {};
    const keys = Object.keys(store || {}).filter(k => Array.isArray(store[k]) && store[k].length);
    keys.map(k => [k, store[k].reduce((a, m) => Math.max(a, Number(m?.at) || 0), 0)])
      .sort((a, b) => b[1] - a[1]).slice(0, limit).forEach(([k]) => { out[k] = cleanMoments(store[k]); });
    return out;
  }

  /* ---------- danmaku ---------- */
  const ENTITY = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
  const unescape = s => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (all, e) => {
    if (e[0] !== '#') return ENTITY[e.toLowerCase()] ?? all;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
  });
  /** The public list (x/v1/dm/list.so): <d p="time,mode,size,colour,sent,pool,user,id,weight">text</d>.
   * Keeps rolling (1-3), bottom (4) and top (5); reverse, positioned, code and BAS danmaku need B 站's own engine. */
  function parseDanmaku(xml) {
    const out = [];
    for (const m of String(xml || '').matchAll(/<d p="([^"]*)">([^<]*)<\/d>/g)) {
      const p = m[1].split(','), t = Number(p[0]), mode = Number(p[1]) || 1;
      if (!Number.isFinite(t) || t < 0 || mode > 5) continue;
      const text = unescape(m[2]).replace(/[\r\n]+/g, ' ').trim();
      if (!text || text.length > 60) continue;
      const colour = Number(p[3]) >>> 0;
      out.push({t, mode: mode <= 3 ? 1 : mode, size: Number(p[2]) || 25, color: '#' + (colour & 0xffffff).toString(16).padStart(6, '0'), text});
    }
    return out.sort((a, b) => a.t - b.t);
  }
  /** At most `perSecond` in any one-second window; exact repeats within 8 s fold into one. */
  function thin(list, perSecond = 6) {
    const out = [], recent = new Map();
    let windowStart = -1, inWindow = 0;
    for (const d of list) {
      const last = recent.get(d.text);
      if (last !== undefined && d.t - last < 8) continue;
      const sec = Math.floor(d.t);
      if (sec !== windowStart) { windowStart = sec; inWindow = 0; }
      if (inWindow >= perSecond) continue;
      inWindow++;
      recent.set(d.text, d.t);
      out.push(d);
    }
    return out;
  }
  /** Lanes for one stage size. A rolling item crosses in `roll` seconds of video time at speed (W + w) / roll. */
  function stage(width, height, {lineHeight = 26, roll = 8, fixed = 4, area = 0.75} = {}) {
    const count = Math.max(1, Math.floor(height * area / lineHeight));
    return {width, height, lineHeight, roll, fixed, count, rollLanes: Array(count).fill(null), topLanes: Array(count).fill(null), bottomLanes: Array(count).fill(null)};
  }
  const rollX = (st, it, now) => st.width - (now - it.start) * (st.width + it.w) / st.roll;
  /** Place an item that starts at `now` (video seconds) with measured width `w`; returns its lane or -1 (dropped). */
  function place(st, it, now) {
    it.start = now;
    if (it.mode === 1) {
      const speed = (st.width + it.w) / st.roll;
      for (let i = 0; i < st.count; i++) {
        const prev = st.rollLanes[i];
        if (prev && now - prev.start < st.roll) {
          const prevSpeed = (st.width + prev.w) / st.roll, tail = rollX(st, prev, now) + prev.w;
          if (tail > st.width - 12) continue;                      // still entering
          // The new head must not reach the old tail before the old item has left the screen.
          const leaves = (tail) / prevSpeed;
          if (speed > prevSpeed && (st.width - tail) / (speed - prevSpeed) < leaves) continue;
        }
        st.rollLanes[i] = it; it.lane = i; return i;
      }
      return -1;
    }
    const lanes = it.mode === 5 ? st.topLanes : st.bottomLanes;
    for (let i = 0; i < st.count; i++) {
      const prev = lanes[i];
      if (prev && now - prev.start < st.fixed) continue;
      lanes[i] = it; it.lane = i; return i;
    }
    return -1;
  }
  /** Screen position of a placed item at `now`, or null once it is gone. */
  function position(st, it, now) {
    const age = now - it.start;
    if (age < 0) return null;
    if (it.mode === 1) {
      if (age > st.roll) return null;
      return {x: rollX(st, it, now), y: it.lane * st.lineHeight};
    }
    if (age > st.fixed) return null;
    const y = it.mode === 5 ? it.lane * st.lineHeight : st.height - (it.lane + 1) * st.lineHeight;
    return {x: (st.width - it.w) / 2, y};
  }
  /** First index with t > after (binary search on the sorted list). */
  function after(list, t) {
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].t <= t) lo = mid + 1; else hi = mid; }
    return lo;
  }

  /* ---------- zoom and pan ---------- */
  const ZMIN = 1, ZMAX = 6;
  /** Pan so the scaled picture (w × h at scale z, origin top-left) always covers the w × h frame. */
  function clampView(v, w, h) {
    const z = Math.min(ZMAX, Math.max(ZMIN, Number(v.z) || 1));
    return {z, x: Math.min(0, Math.max(w - w * z, Number(v.x) || 0)), y: Math.min(0, Math.max(h - h * z, Number(v.y) || 0))};
  }
  /** Zoom by `factor` keeping the frame point (cx, cy) fixed on screen. */
  function zoomAt(v, factor, cx, cy, w, h) {
    const z = Math.min(ZMAX, Math.max(ZMIN, v.z * factor)), k = z / v.z;
    return clampView({z, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k}, w, h);
  }
  const panBy = (v, dx, dy, w, h) => clampView({z: v.z, x: v.x + dx, y: v.y + dy}, w, h);

  /* ---------- 台词拼图 ---------- */
  // The classic subtitle stitch: the first frame whole, then only the bottom band of each later frame, where the line
  // sits. band: that band's share of the frame height.
  const STITCH_MAX = 12, BAND_MIN = 0.08, BAND_MAX = 0.4, BAND_DEFAULT = 0.18;
  const num = v => (v !== null && v !== '' && Number.isFinite(+v) ? +v : NaN);
  const clampBand = f => (Number.isNaN(num(f)) ? BAND_DEFAULT : Math.min(BAND_MAX, Math.max(BAND_MIN, num(f))));
  /** Where the band's bottom edge sits, as a share of the frame height: 1 is the bottom (landscape subtitles); a
   * portrait video's line usually sits higher. */
  const AT_MIN = 0.3;
  const clampAt = (at, band = BAND_DEFAULT) => (Number.isNaN(num(at)) ? 1 : Math.min(1, Math.max(Math.max(AT_MIN, clampBand(band)), num(at))));
  const defaultAt = (w, h) => (h > w ? 0.82 : 1);
  /** frames: [{w, h}] source sizes. Every frame is scaled to one width (the first frame's, at most maxWidth).
   * Returns {width, height, parts: [{sy, sh, dy, dh}]}: source rows sy..sy+sh drawn at dy, dh tall. */
  function stitchPlan(frames, band = BAND_DEFAULT, maxWidth = 1920, at = 1) {
    const list = (frames || []).filter(f => f && f.w > 0 && f.h > 0);
    if (!list.length) return {width: 0, height: 0, parts: []};
    const width = Math.round(Math.min(maxWidth, list[0].w)), b = clampBand(band), a = clampAt(at, b);
    let y = 0;
    const parts = list.map((f, i) => {
      const bottom = Math.round(f.h * a), sy = i ? Math.max(0, bottom - Math.round(f.h * b)) : 0, sh = (i ? bottom : f.h) - sy;
      const dh = Math.max(1, Math.round(sh * width / f.w));
      const part = {sy, sh, dy: y, dh};
      y += dh;
      return part;
    });
    return {width, height: y, parts};
  }
  /** The line to draw for a frame whose subtitle is B 站's own overlay (CC), not burnt into the picture. */
  const cleanLine = text => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80);

  const api = Object.freeze({MAX_MOMENTS, MAX_VIDEOS, MIN_AB_SPAN, STITCH_MAX, BAND_MIN, BAND_MAX, BAND_DEFAULT, AT_MIN, clampBand, clampAt, defaultAt, stitchPlan, cleanLine,
    formatTime, mediaKey, snapName, abIdle, abNext, abJump,
    cleanMoments, addMoment, removeMoment, pruneStore, parseDanmaku, thin, stage, place, position, after, ZMIN, ZMAX, clampView, zoomAt, panBy});
  root.__BTR_CINEMA_CORE__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
