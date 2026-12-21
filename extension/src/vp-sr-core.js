// Pure helpers for the player's super-resolution renderer (vp-sr.js). No DOM, so node:test can cover them.
(function (root) {
  'use strict';
  if (root.__BTR_VP_SR_CORE__) return;

  // Largest backing store we allocate; beyond 4K the passes stop fitting a 60 fps budget.
  const MAX_PIXELS = 3840 * 2160;
  const MAX_SIDE = 4096;

  // Sharpness in "stops" (0 = strongest) per level; fast reuses std at dpr 1.
  const LEVELS = {soft: 0.6, std: 0.25, sharp: 0.0, fast: 0.25};
  // Anime4K push strengths per level: [colour push, gradient push].
  const ANIME = {soft: [0.18, 0.55], std: [0.28, 0.8], sharp: [0.38, 1.0], fast: [0.28, 0.8]};

  function normLevel(l) { return Object.prototype.hasOwnProperty.call(LEVELS, l) ? l : 'std'; }
  function normMode(m) { return m === 'anime' ? 'anime' : 'fsr'; }

  // FSR1 RCAS: stops of sharpness reduction → linear lobe scale.
  function rcasCon(stops) {
    const s = Number(stops);
    return Math.pow(2, -(Number.isFinite(s) && s > 0 ? s : 0));
  }
  function levelStops(level) { return LEVELS[normLevel(level)]; }

  // FSR1 FsrEasuCon. inVp* = region of the source being upscaled, in* = full texture size,
  // off* = top-left of that region in source pixels (object-fit: cover crops), out* = target size.
  function easuCon(inVpW, inVpH, inW, inH, outW, outH, offX, offY) {
    const sx = inVpW / outW, sy = inVpH / outH;
    return {
      con0: [sx, sy, 0.5 * sx - 0.5 + (offX || 0), 0.5 * sy - 0.5 + (offY || 0)],
      con1: [1 / inW, 1 / inH, 1 / inW, -1 / inH],
      con2: [-1 / inW, 2 / inH, 1 / inW, 2 / inH],
      con3: [0, 4 / inH, 0, 0]
    };
  }

  function parsePos(token, free) {
    // object-position component: percentage of the free space or an absolute px offset.
    if (typeof token !== 'string' || !token) return free / 2;
    const t = token.trim();
    if (t === 'left' || t === 'top') return 0;
    if (t === 'right' || t === 'bottom') return free;
    if (t === 'center') return free / 2;
    const m = /^(-?[\d.]+)(%|px)?$/.exec(t);
    if (!m) return free / 2;
    const v = parseFloat(m[1]);
    return m[2] === 'px' ? v : free * v / 100;
  }

  // Where the video picture lands inside its content box, per CSS object-fit / object-position.
  // Result may extend past the box (cover / none); visibleRegion() clips it.
  function contentRect(fit, vw, vh, bw, bh, position) {
    if (!(vw > 0 && vh > 0 && bw > 0 && bh > 0)) return {x: 0, y: 0, w: 0, h: 0};
    let w = bw, h = bh;
    const ar = vw / vh;
    const contain = () => { if (bw / bh > ar) { h = bh; w = bh * ar; } else { w = bw; h = bw / ar; } };
    switch (fit) {
      case 'fill': break;
      case 'cover': if (bw / bh > ar) { w = bw; h = bw / ar; } else { h = bh; w = bh * ar; } break;
      case 'none': w = vw; h = vh; break;
      case 'scale-down': contain(); if (vw < w) { w = vw; h = vh; } break;
      default: contain();
    }
    const parts = typeof position === 'string' ? position.trim().split(/\s+/) : [];
    const x = parsePos(parts[0], bw - w), y = parsePos(parts.length > 1 ? parts[1] : 'center', bh - h);
    return {x, y, w, h};
  }

  // Clip the content rect to the box and map the visible part back to source pixels.
  function visibleRegion(rect, bw, bh, vw, vh) {
    const x0 = Math.max(0, rect.x), y0 = Math.max(0, rect.y);
    const x1 = Math.min(bw, rect.x + rect.w), y1 = Math.min(bh, rect.y + rect.h);
    if (!(x1 > x0 && y1 > y0 && rect.w > 0 && rect.h > 0)) return null;
    const kx = vw / rect.w, ky = vh / rect.h;
    return {
      dst: {x: x0, y: y0, w: x1 - x0, h: y1 - y0},
      src: {x: (x0 - rect.x) * kx, y: (y0 - rect.y) * ky, w: (x1 - x0) * kx, h: (y1 - y0) * ky}
    };
  }

  // Backing-store size for a CSS-size region: device pixels, capped, 'fast' ignores dpr.
  function outputSize(cssW, cssH, dpr, level) {
    if (!(cssW > 0 && cssH > 0)) return {w: 0, h: 0, scale: 0};
    const d = level === 'fast' ? 1 : (dpr > 0 && Number.isFinite(dpr) ? dpr : 1);
    let w = cssW * d, h = cssH * d;
    let k = 1;
    if (w * h > MAX_PIXELS) k = Math.sqrt(MAX_PIXELS / (w * h));
    k = Math.min(k, MAX_SIDE / w, MAX_SIDE / h);
    w = Math.max(1, Math.floor(w * k + 1e-6));
    h = Math.max(1, Math.floor(h * k + 1e-6));
    return {w, h, scale: w / cssW};
  }

  // EASU only pays off when it actually enlarges; otherwise bilinear + RCAS.
  function needsEasu(srcW, srcH, outW, outH) { return outW > srcW + 0.5 || outH > srcH + 0.5; }

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function normSplit(x) {
    if (x === null || x === undefined || x === false) return null;
    const n = Number(x);
    return Number.isFinite(n) ? clamp01(n) : null;
  }

  // Mean luma gradient magnitude over RGBA8 pixels (0..255 scale); a crude sharpness score for tests.
  // It equals total variation, so it rewards restored contrast and overshoot, not steepness alone;
  // edgeRms (root-mean-square gradient) also rewards steeper edges.
  function edgeEnergy(data, w, h, region) { return gradStat(data, w, h, region, false); }
  function edgeRms(data, w, h, region) { return gradStat(data, w, h, region, true); }
  function gradStat(data, w, h, region, squared) {
    const r = region || {x: 0, y: 0, w, h};
    const xa = Math.max(0, r.x | 0), ya = Math.max(0, r.y | 0);
    const xb = Math.min(w - 1, (r.x + r.w) | 0) - 1, yb = Math.min(h - 1, (r.y + r.h) | 0) - 1;
    let sum = 0, n = 0;
    const lum = i => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) {
        const i = (y * w + x) * 4;
        const c = lum(i), gx = lum(i + 4) - c, gy = lum(i + w * 4) - c;
        const g2 = gx * gx + gy * gy;
        sum += squared ? g2 : Math.sqrt(g2); n++;
      }
    }
    if (!n) return 0;
    return squared ? Math.sqrt(sum / n) : sum / n;
  }

  const api = {MAX_PIXELS, MAX_SIDE, LEVELS, ANIME, normLevel, normMode, rcasCon, levelStops, easuCon,
    contentRect, visibleRegion, outputSize, needsEasu, normSplit, edgeEnergy, edgeRms};
  root.__BTR_VP_SR_CORE__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
