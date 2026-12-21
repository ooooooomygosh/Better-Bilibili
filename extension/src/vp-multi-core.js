// 同屏多看：纯逻辑（版式、等比缩放、焦点轮换、同步播放计划）。无 DOM，可在 node 里测。
(function (root) {
  'use strict';

  const KINDS = ['2x2', '1+3', '3x3', 'auto', '1x2'];
  const CAPACITY = {'2x2': 4, '1+3': 4, '3x3': 9, '1x2': 2, auto: Infinity};
  const RATIO = 16 / 9;

  function num(v, d) { v = Number(v); return Number.isFinite(v) ? v : d; }
  function rect(x, y, w, h) { return {x: Math.round(x), y: Math.round(y), w: Math.max(0, Math.round(w)), h: Math.max(0, Math.round(h))}; }

  function capacity(kind) { return CAPACITY[KINDS.includes(kind) ? kind : 'auto']; }

  // rows × cols grid; cells listed row-major. `center` centres an incomplete last row.
  function grid(rows, cols, n, W, H, gap, center) {
    const cw = (W - gap * (cols - 1)) / cols, ch = (H - gap * (rows - 1)) / rows;
    const out = [];
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / cols), c = i % cols;
      let x0 = 0;
      if (center && r === rows - 1) {
        const inRow = n - r * cols;
        if (inRow < cols) x0 = (cols - inRow) * (cw + gap) / 2;
      }
      out.push(rect(x0 + c * (cw + gap), r * (ch + gap), cw, ch));
    }
    return out;
  }

  // Area a 16:9 frame covers inside a w×h box.
  function fitArea(w, h, ratio) {
    if (w <= 0 || h <= 0) return 0;
    return w / h > ratio ? h * h * ratio : w * w / ratio;
  }

  // rows × cols for n cells that maximises the summed visible video area (ties: fewer rows).
  function bestGrid(n, W, H, gap, ratio) {
    ratio = ratio || RATIO;
    let best = {rows: 1, cols: Math.max(1, n), area: -1};
    for (let rows = 1; rows <= Math.max(1, n); rows++) {
      const cols = Math.ceil(n / rows);
      if ((rows - 1) * cols >= n) continue; // an empty last row is never better
      const cw = (W - gap * (cols - 1)) / cols, ch = (H - gap * (rows - 1)) / rows;
      const area = n * fitArea(cw, ch, ratio);
      if (area > best.area + 1e-6) best = {rows, cols, area};
    }
    return best;
  }

  function layout(kind, n, W, H, gap) {
    n = Math.max(0, Math.floor(num(n, 0)));
    W = Math.max(0, num(W, 0)); H = Math.max(0, num(H, 0)); gap = Math.max(0, num(gap, 8));
    if (!KINDS.includes(kind)) kind = 'auto';
    const m = Math.min(n, capacity(kind));
    if (!m) return [];
    if (kind === '2x2') return grid(2, 2, m, W, H, gap, false);
    if (kind === '3x3') return grid(3, 3, m, W, H, gap, false);
    if (kind === '1x2') return grid(1, 2, m, W, H, gap, false);
    if (kind === '1+3') {
      if (m === 1) return [rect(0, 0, W, H)];
      const bw = (W - gap) * 2 / 3, sw = W - gap - bw, sh = (H - gap * 2) / 3;
      const out = [rect(0, 0, bw, H)];
      for (let i = 1; i < m; i++) out.push(rect(bw + gap, (i - 1) * (sh + gap), sw, sh));
      return out;
    }
    const g = bestGrid(m, W, H, gap);
    return grid(g.rows, g.cols, m, W, H, gap, true);
  }

  // Largest vw:vh box inside `cell`, centred (object-fit: contain).
  function fitContain(vw, vh, cell) {
    vw = num(vw, 0); vh = num(vh, 0);
    if (!cell) return null;
    if (vw <= 0 || vh <= 0 || cell.w <= 0 || cell.h <= 0) return {x: cell.x, y: cell.y, w: cell.w, h: cell.h};
    const s = Math.min(cell.w / vw, cell.h / vh), w = vw * s, h = vh * s;
    return {x: cell.x + (cell.w - w) / 2, y: cell.y + (cell.h - h) / 2, w, h};
  }

  // Wrapping step through `list`. dir: 1 | -1 | 'next' | 'prev'. Unknown current → first.
  function nextFocus(list, current, dir) {
    if (!list || !list.length) return null;
    const i = list.indexOf(current);
    if (i < 0) return list[0];
    const step = dir === 'prev' || dir < 0 ? -1 : 1;
    return list[(i + step + list.length) % list.length];
  }

  // One button for everyone: anything playing → pause all, otherwise play all.
  function syncPlan(states) {
    const list = Array.from(states || []);
    const anyPlaying = list.some(s => s && !s.paused && !s.ended);
    return {action: anyPlaying ? 'pause' : 'play', targets: list.map((s, i) => i).filter(i => list[i] && (anyPlaying ? !list[i].paused : list[i].paused))};
  }

  // Display order after a double-click: put `index` in slot 0 by swapping with the current occupant.
  function swapToFront(order, index) {
    const out = order.slice(), at = out.indexOf(index);
    if (at > 0) { out[at] = out[0]; out[0] = index; }
    return out;
  }

  function formatTime(sec) {
    sec = num(sec, NaN);
    if (!Number.isFinite(sec) || sec < 0) return '--:--';
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
    const pad = v => String(v).padStart(2, '0');
    return h ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
  }

  // Wheel up = louder. 5 % per notch, clamped to [0, 1], rounded to the step.
  function wheelVolume(vol, deltaY) {
    vol = Math.min(1, Math.max(0, num(vol, 1)));
    if (!deltaY) return vol;
    const next = vol + (deltaY < 0 ? 0.05 : -0.05);
    return Math.min(1, Math.max(0, Math.round(next * 20) / 20));
  }

  function mediaKind(src) {
    let path = String(src || '');
    try { path = new URL(path).pathname; } catch (_) { /* keep raw */ }
    const m = /\.([a-z0-9]{2,5})$/i.exec(path);
    const ext = m ? m[1].toLowerCase() : '';
    if (ext === 'm3u8') return 'm3u8';
    if (ext === 'mp4' || ext === 'm4v' || ext === 'mov') return 'mp4';
    if (ext === 'webm') return 'webm';
    return 'other';
  }

  // Pasted text → unique http(s) URLs, one per line; anything else is reported back as rejected.
  function parseUrlLines(text) {
    const ok = [], bad = [], seen = new Set();
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      let u = null;
      try { u = new URL(line); } catch (_) { /* rejected below */ }
      if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) { bad.push(line); continue; }
      if (seen.has(u.href)) continue;
      seen.add(u.href);
      ok.push({src: u.href, kind: mediaKind(u.href)});
    }
    return {ok, bad};
  }

  const api = {KINDS, capacity, layout, bestGrid, fitContain, nextFocus, syncPlan, swapToFront, formatTime, wheelVolume, mediaKind, parseUrlLines};
  root.__BTR_VP_MULTI_CORE__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
