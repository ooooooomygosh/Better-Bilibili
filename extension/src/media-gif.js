/*
 * GIF encoder for short video clips (worker, extension page or, one frame at a time, a page's main thread).
 *
 * GIF has 256 colours a frame and no motion compensation, so all quality and size come from three choices made here:
 *   which colours     a palette learned from the picture and kept until it no longer fits, so shades do not jump from frame to frame;
 *   how they are mixed  each colour is a blend of two palette entries, and a blue-noise mask fixed to the screen decides which one a
 *                     pixel gets. Nothing depends on neighbouring pixels, so the grain stands still while the picture moves;
 *   what is redrawn   a pixel stays transparent until its source colour has left the one it was last drawn from by more than a small
 *                     tolerance. The comparison is never with the previous frame, so slow fades cannot drift away unnoticed.
 * Frames are encoded as they arrive; only the finished bytes and a few frame-sized buffers are held. Alpha is ignored (video has none).
 */
(function (root) {
  'use strict';
  const NOISE = 32;          // side of the blue-noise mask, a power of two
  const CELLS = 1 << 18;     // colours are looked up by their top 6 bits per channel
  const NEAR = 16;           // palette neighbours tried as the second colour of a blend
  // Per kind of 8x8 block, [smooth, busy]: texture hides what a clear sky does not.
  const BUSY = 3;            // mean step between neighbouring pixels (green, both directions) from which a block counts as busy
  const KEEP = [4, 8];       // a pixel may differ this much from its drawn colour before it is redrawn …
  const DRIFT = [1, 2];      // … less once the whole block has moved this far the same way: that is a fade, not noise
  const CONTRAST = [1.4, 8]; // 1 mixes blends in full; higher rounds them towards the nearer colour, which is quieter and smaller
  const CLOSE = [.1, .15];   // the mask may be overruled this close to its threshold when that helps compression …
  const SWAP = [1.5, 7];     // … and so may the palette entry, for another one within this distance of the true colour
  const GRAIN = .3;          // how much visible grain weighs against a wrong average colour when a blend is chosen
  const CUT = .4;            // share of the picture that must have changed colour to count as a new scene
  const LZW_MAX = 4096;

  // Colour distance is Euclidean in this linear space: luma first, then red and blue difference at a lower weight. Its first axis
  // also orders the palette, which lets nearest() stop early.
  const S = Math.sqrt(3), SA = S * .5, SB = S * .4;
  const toL = (r, g, b) => S * (.299 * r + .587 * g + .114 * b);
  const toA = (r, g, b) => SA * (.701 * r - .587 * g - .114 * b);
  const toB = (r, g, b) => SB * (-.299 * r - .587 * g + .886 * b);
  const L_STEP = 512 / 442;  // toL() stays under 442
  const cellOf = c => (c & 0xfc) << 10 | (c & 0xfc00) >> 4 | c >> 18 & 63;
  // Cheaper distance for the per-pixel tests, in units of one level on all channels at once.
  const gap = (r, g, b) => (3 * r * r + 5 * g * g + 2 * b * b) / 10;
  const byte = v => v < 0 ? 0 : v > 255 ? 255 : Math.round(v);

  let masks = null;
  /** Void-and-cluster ranks (Ulichney 1993) as thresholds, one table per CONTRAST. */
  function noiseMasks() {
    if (masks) return masks;
    const n = NOISE, N = n * n, on = new Uint8Array(N), heat = new Float64Array(N), bell = new Float64Array(N), rank = new Uint16Array(N);
    for (let i = 0; i < N; i++) {
      const x = Math.min(i % n, n - i % n), y = Math.min(i / n | 0, n - (i / n | 0));
      bell[i] = Math.exp(-(x * x + y * y) / 4.5);
    }
    const flip = p => {
      const sign = on[p] ? -1 : 1, px = p % n, py = p / n | 0;
      on[p] ^= 1;
      for (let y = 0, i = 0; y < n; y++) {
        for (let x = 0, row = (y - py & n - 1) * n; x < n; x++, i++) heat[i] += sign * bell[row + (x - px & n - 1)];
      }
      return p;
    };
    const extreme = set => { // the tightest cluster of set points, or the largest void
      let best = -1;
      for (let i = 0; i < N; i++) if (on[i] === set && (best < 0 || (set ? heat[i] > heat[best] : heat[i] < heat[best]))) best = i;
      return best;
    };
    const seeds = N >> 3;
    for (let i = 0, s = 1; i < seeds;) {
      s = Math.imul(s, 48271) >>> 0;
      if (!on[(s >>> 12) % N]) { flip((s >>> 12) % N); i++; }
    }
    for (let i = 0; i < N && flip(extreme(1)) !== flip(extreme(0)); i++);
    const on0 = on.slice(), heat0 = heat.slice();
    for (let r = seeds - 1; r >= 0; r--) rank[flip(extreme(1))] = r;
    on.set(on0); heat.set(heat0);
    for (let r = seeds; r < N; r++) rank[flip(extreme(0))] = r;
    masks = CONTRAST.map(k => Float32Array.from(rank, r => .5 + ((r + .5) / N - .5) / k));
    return masks;
  }

  /** loop: 0 for ever, n > 0 repeats, anything below 0 plays once. colors counts the transparent entry too. */
  function create({width: W, height: H, loop = 0, colors = 256, dither = true, blob = false}) {
    if (!(W > 0 && H > 0 && W < 65536 && H < 65536 && Number.isInteger(W) && Number.isInteger(H))) throw new RangeError('bad GIF size');
    const P = W * H, limit = Math.max(2, Math.min(256, colors | 0 || 256) - 1), [smoothMask, busyMask] = noiseMasks();

    // --- the picture on screen
    const origin = new Uint32Array(P);   // source colour each pixel was last drawn from
    const shown = new Uint32Array(P);    // palette colour it got
    const state = new Uint8Array(P);     // this frame: 0 redraw, 1 may stay, 2 stays
    const BW = W + 7 >> 3, BH = H + 7 >> 3, blocks = BW * BH;
    const busy = new Uint8Array(blocks), edges = new Uint32Array(blocks), moved = new Int32Array(blocks * 3), keep = new Float32Array(blocks);
    let x0 = 0, y0 = 0, x1 = 0, y1 = 0;  // box of the redrawn pixels

    // --- the palette, ordered by luma
    let mix = new Int32Array(512), learnedMix = new Int32Array(512); // coarse colour counts: this frame's, and those of the frame last learned from
    let pn = 0, tableId = 0, globalId = 0, freshMisfit = 0, nearD = 0;
    const pal = new Uint32Array(256), pL = new Float64Array(256), pA = new Float64Array(256), pB = new Float64Array(256);
    const firstAt = new Uint16Array(513), indexOf = new Map();
    const blend = new Uint32Array(CELLS);          // cell -> 1<<16 | darker entry << 8 | lighter entry, 0 = not solved yet
    const ramp = new Float32Array(4 << 16), rampOk = new Uint8Array(1 << 16); // per pair: share of the lighter entry as a linear function of r, g, b
    const beside = new Uint8Array(256 * NEAR), besideN = new Uint8Array(256), besideD = new Float64Array(NEAR);
    const hist = new Uint32Array(CELLS * 4), cells = new Uint32Array(Math.min(P, CELLS));

    // --- the frame being packed
    const pick = new Uint8Array(P), other = new Uint8Array(P), want = new Uint32Array(P);
    const codeKey = new Int32Array(1 << 14), codeVal = new Uint16Array(1 << 14);
    const out = new Uint8Array(Math.ceil(P * 1.52) + 2048); // 12 bits a pixel plus block lengths is the worst case
    let p = 0, slot = 0;

    // --- the file
    // Only the most recent delay may still change. Once a block is immutable,
    // hand it to the browser without building a second full-size JS array.
    const parts = [], chunks = [];
    let sealed = 0;
    let size = 1, clock = 0, sent = 0, last = null, lastAt = 0, lastDelay = 0, file = null;

    /* ---------- what changed ---------- */

    function measureBlocks(src) {
      edges.fill(0);
      for (let y = 1; y < H; y++) {
        for (let x = 1, i = y * W + 1, row = (y >> 3) * BW; x < W; x++, i++) {
          const g = src[i] >> 8 & 255;
          edges[row + (x >> 3)] += Math.abs(g - (src[i - 1] >> 8 & 255)) + Math.abs(g - (src[i - W] >> 8 & 255));
        }
      }
      for (let b = 0; b < blocks; b++) busy[b] = edges[b] > BUSY * 128 ? 1 : 0;
      if (!last) return;
      moved.fill(0);
      for (let y = 0, i = 0; y < H; y++) {
        for (let x = 0, row = (y >> 3) * BW; x < W; x++, i++) {
          const a = src[i], b = origin[i], o = (row + (x >> 3)) * 3;
          moved[o] += (a & 255) - (b & 255);
          moved[o + 1] += (a >> 8 & 255) - (b >> 8 & 255);
          moved[o + 2] += (a >> 16 & 255) - (b >> 16 & 255);
        }
      }
      for (let b = 0; b < blocks; b++) {
        const n = Math.min(8, W - b % BW * 8) * Math.min(8, H - (b / BW | 0) * 8), k = busy[b];
        const drift = gap(moved[b * 3] / n, moved[b * 3 + 1] / n, moved[b * 3 + 2] / n) / (DRIFT[k] * DRIFT[k]);
        keep[b] = KEEP[k] * KEEP[k] / Math.max(1, drift * drift);
      }
    }

    /** Fills state and the box; false when the frame can stay as it is. */
    function compare(src, exact) {
      const was = exact ? shown : origin;
      x0 = W; y0 = H; x1 = y1 = 0;
      for (let y = 0, i = 0; y < H; y++) {
        for (let x = 0, row = (y >> 3) * BW; x < W; x++, i++) {
          if (last) {
            const a = src[i], b = was[i];
            if (!((a ^ b) & 0xffffff)) { state[i] = 2; continue; }
            if (!exact && gap((a & 255) - (b & 255), (a >> 8 & 255) - (b >> 8 & 255), (a >> 16 & 255) - (b >> 16 & 255)) <= keep[row + (x >> 3)]) {
              state[i] = 1; continue;
            }
          }
          state[i] = 0;
          if (x < x0) x0 = x;
          if (x >= x1) x1 = x + 1;
          if (y < y0) y0 = y;
          y1 = y + 1;
        }
      }
      return x1 > 0;
    }

    /* ---------- the palette ---------- */

    /** Every colour of the frame, or null when there are more than a palette holds (a photo gives up after a few hundred pixels). */
    function fewColours(src) {
      const seen = new Set();
      for (let i = 0, prev = -1; i < P; i++) {
        const c = src[i] & 0xffffff;
        if (c === prev) continue;
        prev = c; seen.add(c);
        if (seen.size > limit) return null;
      }
      return seen;
    }

    /** Index of the palette colour nearest to a point; its squared distance goes to nearD. */
    function nearest(l, a, b) {
      let hi = firstAt[l * L_STEP | 0], lo = hi - 1, best = 0, bd = Infinity;
      for (let up = hi < pn, down = lo >= 0; up || down;) {
        if (up) {
          const x = pL[hi] - l, y = pA[hi] - a, z = pB[hi] - b, d = x * x + y * y + z * z;
          if (d < bd) { bd = d; best = hi; }
          if (x > 0 && x * x >= bd || ++hi === pn) up = false;
        }
        if (down) {
          const x = l - pL[lo], y = pA[lo] - a, z = pB[lo] - b, d = x * x + y * y + z * z;
          if (d < bd) { bd = d; best = lo; }
          if (x > 0 && x * x >= bd || --lo < 0) down = false;
        }
      }
      nearD = bd;
      return best;
    }

    function setPoints(points) { // [[L, A, B], …]
      points.sort((a, b) => a[0] - b[0]);
      pn = points.length;
      for (let i = 0; i < pn; i++) [pL[i], pA[i], pB[i]] = points[i];
      for (let k = 0, j = 0; k <= 512; k++) { while (j < pn && pL[j] * L_STEP < k) j++; firstAt[k] = j; }
    }

    function setPalette(list) { // distinct packed colours
      const points = list.map(c => { const r = c & 255, g = c >> 8 & 255, b = c >> 16; return [toL(r, g, b), toA(r, g, b), toB(r, g, b), c]; });
      setPoints(points);
      indexOf.clear();
      points.forEach((q, i) => { pal[i] = q[3]; indexOf.set(q[3], i); });
      blend.fill(0); besideN.fill(0); rampOk.fill(0);
      tableId++;
    }

    /** Learns a palette from the whole frame: greedy variance splitting of its colour cells, then k-means. */
    function learn(src) {
      let n = 0;
      for (let i = 0, y = 0; y < H; y++) {
        for (let x = 0; x < W; x++, i++) {
          const c = src[i], q = cellOf(c), h = q * 4, k = state[i] ? 1 : 2; // what is redrawn now matters more than what already stands
          if (!hist[h]) cells[n++] = q;
          hist[h] += k; hist[h + 1] += k * (c & 255); hist[h + 2] += k * (c >> 8 & 255); hist[h + 3] += k * (c >> 16 & 255);
        }
      }
      const weight = new Float64Array(n), axes = [new Float64Array(n), new Float64Array(n), new Float64Array(n)], [cL, cA, cB] = axes;
      const order = new Uint32Array(n), owner = new Uint8Array(n), binW = new Float64Array(64), binV = new Float64Array(64);
      for (let i = 0; i < n; i++) {
        const h = cells[i] * 4, k = weight[i] = hist[h], r = hist[h + 1] / k, g = hist[h + 2] / k, b = hist[h + 3] / k;
        cL[i] = toL(r, g, b); cA[i] = toA(r, g, b); cB[i] = toB(r, g, b); order[i] = i;
        hist[h] = hist[h + 1] = hist[h + 2] = hist[h + 3] = 0;
      }
      // The best place to cut order[lo..hi) in two, and how much variance that removes.
      const plan = (lo, hi) => {
        const box = {lo, hi, gain: 0, v: cL, cut: 0, min: 0, k: 0};
        for (const v of axes) {
          let min = Infinity, max = -Infinity, all = 0, sum = 0, n0 = 0, v0 = 0;
          for (let j = lo; j < hi; j++) { const x = v[order[j]]; if (x < min) min = x; if (x > max) max = x; }
          if (max - min < .5) continue;
          const k = 63.99 / (max - min);
          binW.fill(0); binV.fill(0);
          for (let j = lo; j < hi; j++) {
            const i = order[j], x = v[i], w = weight[i], b = (x - min) * k | 0;
            binW[b] += w; binV[b] += w * x; all += w; sum += w * x;
          }
          for (let b = 0; b < 63; b++) {
            if (!binW[b]) continue;
            n0 += binW[b]; v0 += binV[b];
            const d = v0 / n0 - (sum - v0) / (all - n0), gain = d * d * n0 * (all - n0) / all;
            if (gain > box.gain) { box.gain = gain; box.v = v; box.cut = b; box.min = min; box.k = k; }
          }
        }
        return box;
      };
      const boxes = [plan(0, n)];
      while (boxes.length < limit) {
        let at = 0;
        for (let i = 1; i < boxes.length; i++) if (boxes[i].gain > boxes[at].gain) at = i;
        const {lo, hi, gain, v, cut, min, k} = boxes[at];
        if (!gain) break;
        let i = lo, j = hi - 1;
        while (i <= j) {
          const t = order[i];
          if (((v[t] - min) * k | 0) <= cut) i++; else { order[i] = order[j]; order[j--] = t; }
        }
        boxes[at] = plan(lo, i); boxes.push(plan(i, hi));
      }
      boxes.forEach((box, k) => { for (let j = box.lo; j < box.hi; j++) owner[order[j]] = k; });
      const sum = new Float64Array(1024);
      for (let round = 0; ; round++) {
        sum.fill(0);
        for (let i = 0; i < n; i++) {
          const o = owner[i] * 4, w = weight[i];
          sum[o] += w; sum[o + 1] += w * cL[i]; sum[o + 2] += w * cA[i]; sum[o + 3] += w * cB[i];
        }
        const points = [];
        for (let o = 0; o < 1024; o += 4) if (sum[o]) points.push([sum[o + 1] / sum[o], sum[o + 2] / sum[o], sum[o + 3] / sum[o]]);
        setPoints(points);
        if (round === 3) break;
        for (let i = 0; i < n; i++) owner[i] = nearest(cL[i], cA[i], cB[i]);
      }
      const list = new Set();
      for (let i = 0; i < pn; i++) {
        const y = pL[i] / S, r = y + pA[i] / SA, b = y + pB[i] / SB;
        list.add(byte(r) | byte((y - .299 * r - .114 * b) / .587) << 8 | byte(b) << 16);
      }
      setPalette([...list]);
    }

    /** Mean squared distance between a sample of the redrawn pixels and the palette. */
    function misfit(src) {
      let sum = 0, n = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0 + (y & 6), i = y * W + x; x < x1; x += 8, i += 8) {
          if (state[i]) continue;
          const c = src[i], r = c & 255, g = c >> 8 & 255, b = c >> 16 & 255;
          nearest(toL(r, g, b), toA(r, g, b), toB(r, g, b));
          sum += Math.min(nearD, 200); n++; // capped: a few odd pixels are no reason for new colours
        }
      }
      return n ? sum / n : 0;
    }

    /** Whether the frame's colours are mostly other ones than those the palette was learned from. */
    function newScene(src) {
      let n = 0, apart = 0;
      mix.fill(0);
      for (let y = 0; y < H; y += 3) {
        for (let i = y * W + y % 5, end = (y + 1) * W; i < end; i += 5, n++) {
          const c = src[i];
          mix[(c & 0xe0) << 1 | (c & 0xe000) >> 10 | c >> 21 & 7]++;
        }
      }
      for (let k = 0; k < 512; k++) apart += Math.abs(mix[k] - learnedMix[k]);
      return apart > n * CUT * 2;
    }

    /* ---------- colours to indices ---------- */

    /** Fills beside with the entries closest to k, nearest first. */
    function neighbours(k) {
      const at = k * NEAR;
      let n = 0;
      for (let q = 0; q < pn; q++) {
        if (q === k) continue;
        const x = pL[q] - pL[k], y = pA[q] - pA[k], z = pB[q] - pB[k], d = x * x + y * y + z * z;
        if (n === NEAR && d >= besideD[NEAR - 1]) continue;
        let i = n < NEAR ? n++ : NEAR - 1;
        for (; i > 0 && besideD[i - 1] > d; i--) { besideD[i] = besideD[i - 1]; beside[at + i] = beside[at + i - 1]; }
        besideD[i] = d; beside[at + i] = q;
      }
      besideN[k] = n;
    }

    /** The two entries whose mixture gives a cell's colour with the least error and grain. */
    function solve(cell) {
      const r = (cell >> 12) * 4 + 1.5, g = (cell >> 6 & 63) * 4 + 1.5, b = (cell & 63) * 4 + 1.5;
      const l = toL(r, g, b), a = toA(r, g, b), c = toB(r, g, b), one = nearest(l, a, c), d1 = nearD;
      let two = one, cost = d1;
      if (dither) {
        if (!besideN[one]) neighbours(one);
        for (let i = one * NEAR, end = i + besideN[one]; i < end; i++) {
          const q = beside[i], x = pL[q] - pL[one], y = pA[q] - pA[one], z = pB[q] - pB[one], len = x * x + y * y + z * z;
          const dot = x * (l - pL[one]) + y * (a - pA[one]) + z * (c - pB[one]);
          if (dot <= 0) continue;
          const t = Math.min(.5, dot / len), d = d1 - 2 * t * dot + t * t * len + GRAIN * t * (1 - t) * len;
          if (d < cost) { cost = d; two = q; }
        }
      }
      const lo = Math.min(one, two), hi = Math.max(one, two), id = lo << 8 | hi, o = id * 4;
      if (!rampOk[id]) {
        // Projection onto the line lo -> hi, taken back to r, g, b so that a pixel costs three multiplications. Fixed order: the same
        // pixels turn light first on both sides of a half-and-half blend, and the pattern runs through without a seam.
        const x = pL[hi] - pL[lo], y = pA[hi] - pA[lo], z = pB[hi] - pB[lo], len = x * x + y * y + z * z || 1, c0 = pal[lo];
        ramp[o] = (x * toL(1, 0, 0) + y * toA(1, 0, 0) + z * toB(1, 0, 0)) / len;
        ramp[o + 1] = (x * toL(0, 1, 0) + y * toA(0, 1, 0) + z * toB(0, 1, 0)) / len;
        ramp[o + 2] = (x * toL(0, 0, 1) + y * toA(0, 0, 1) + z * toB(0, 0, 1)) / len;
        ramp[o + 3] = -(ramp[o] * (c0 & 255) + ramp[o + 1] * (c0 >> 8 & 255) + ramp[o + 2] * (c0 >> 16));
        rampOk[id] = 1;
      }
      return blend[cell] = 1 << 16 | id;
    }

    /** pick = the index each pixel of the box should get, other = one that would do as well if it compresses better. */
    function paint(src) {
      const clear = pn, stay = !!last;
      let o = 0;
      for (let y = y0; y < y1; y++) {
        const row = (y >> 3) * BW, line = (y & NOISE - 1) * NOISE;
        for (let x = x0, i = y * W + x; x < x1; x++, i++, o++) {
          const s = state[i];
          if (s === 2) { pick[o] = other[o] = clear; continue; }
          const c = src[i] & 0xffffff, cell = cellOf(c), id = (blend[cell] || solve(cell)) & 0xffff, k = busy[row + (x >> 3)], e = id * 4;
          const lo = id >> 8, hi = id & 255, at = line + (x & NOISE - 1);
          const share = ramp[e] * (c & 255) + ramp[e + 1] * (c >> 8 & 255) + ramp[e + 2] * (c >> 16) + ramp[e + 3];
          const over = share - (k ? busyMask[at] : smoothMask[at]), q = over > 0 ? hi : lo;
          want[o] = c | k << 24;
          if (stay && (s || pal[q] === shown[i])) { pick[o] = clear; other[o] = q; } // the screen is close enough, or already right
          else { pick[o] = q; other[o] = Math.abs(over) < (k ? CLOSE[1] : CLOSE[0]) ? lo + hi - q : q; }
        }
      }
    }

    function paintExact(src) {
      let o = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0, i = y * W + x, prev = -1, q = 0; x < x1; x++, i++, o++) {
          const c = src[i] & 0xffffff;
          if (c !== prev) { prev = c; q = indexOf.get(c); }
          other[o] = q; pick[o] = state[i] ? pn : q;
        }
      }
    }

    /* ---------- LZW ---------- */

    /** The code of (prefix, index), or 0 with slot at the place to put it. */
    function find(key) {
      for (let h = Math.imul(key, 0x9E3779B1) >>> 18; ; h = h + 1 & 16383) {
        const k = codeKey[h];
        if (k === key) return codeVal[h];
        if (!k) { slot = h; return 0; }
      }
    }

    /** Another entry near the true colour that continues the current string: index << 16 | code, or 0. */
    function similar(cur, k, c) {
      const rough = c >>> 24, most = SWAP[rough] * SWAP[rough];
      if (!rough && pal[k] === c) return 0; // flat areas keep their exact colour
      if (!besideN[k]) neighbours(k);
      for (let i = k * NEAR, end = i + Math.min(6, besideN[k]); i < end; i++) {
        const q = beside[i], d = pal[q];
        if (gap((d & 255) - (c & 255), (d >> 8 & 255) - (c >> 8 & 255), (d >> 16) - (c >> 16 & 255)) > most) continue;
        const v = find((cur << 8 | q) + 1);
        if (v) return q << 16 | v;
      }
      return 0;
    }

    /** Packs pick[0..n) at out[p]. Wherever a string would end, an equally good pixel value that continues it is taken and noted in pick. */
    function lzw(n, minBits, swap) {
      const CLEAR = 1 << minBits, END = CLEAR + 1;
      let bits = minBits + 1, next = END + 1, acc = 0, have = 0, block = p++, cur = pick[0];
      const flushByte = () => {
        if (p - block === 256) { out[block] = 255; block = p++; }
        out[p++] = acc & 255; acc >>>= 8; have -= 8;
      };
      const put = code => { acc |= code << have; have += bits; while (have >= 8) flushByte(); };
      codeKey.fill(0);
      put(CLEAR);
      for (let i = 1; i < n; i++) {
        const k = pick[i], key = (cur << 8 | k) + 1;
        let v = find(key);
        if (v) { cur = v; continue; }
        const free = slot, alt = other[i];
        if (alt !== k && (v = find((cur << 8 | alt) + 1))) { pick[i] = alt; cur = v; continue; }
        if (swap && k !== pn && (v = similar(cur, k, want[i]))) { pick[i] = v >> 16; cur = v & 0xffff; continue; }
        put(cur);
        if (next < LZW_MAX) {
          codeKey[free] = key; codeVal[free] = next;
          if (next++ === 1 << bits) bits++;
        } else {
          put(CLEAR);
          codeKey.fill(0); bits = minBits + 1; next = END + 1;
        }
        cur = k;
      }
      put(cur);
      if (next < LZW_MAX && next === 1 << bits) bits++; // the reader adds one more code before it meets END
      put(END);
      if (have > 0) flushByte();
      out[block] = p - block - 1;
      out[p++] = 0;
    }

    /* ---------- the file ---------- */

    const write = (...bytes) => { for (const b of bytes) out[p++] = b; };
    const write16 = (...words) => { for (const w of words) write(w & 255, w >> 8); };
    const writeColours = (list, bits) => {
      for (let i = 0; i < 1 << bits; i++) { const c = i < list.length ? list[i] : 0; write(c & 255, c >> 8 & 255, c >> 16); }
    };
    const bitsFor = n => { let b = 2; while (1 << b < n) b++; return b; };

    /** Writes the box as one image; pick and other hold its pixels. Its delay is left to hold(). */
    function emit(swap) {
      const n = (x1 - x0) * (y1 - y0);
      let colours = pal.subarray(0, pn), clear = pn, bits = bitsFor(pn + 1);
      p = 0;
      if (!last) {
        globalId = tableId;
        write(71, 73, 70, 56, 57, 97); write16(W, H); write(0xF0 | bits - 1, 0, 0);
        writeColours(colours, bits);
        if (loop >= 0) { write(0x21, 0xFF, 11, ...Array.from('NETSCAPE2.0', c => c.charCodeAt(0)), 3, 1); write16(Math.min(65535, loop)); write(0); }
      } else if (tableId !== globalId) {
        // This frame has to bring its own table, so a small change brings only the colours it uses (the index of each goes to `to`).
        const to = new Int16Array(256).fill(-1), used = [];
        for (let i = 0; i < n; i++) { to[pick[i]] = 0; to[other[i]] = 0; }
        for (let k = 0; k < pn; k++) if (!to[k]) { to[k] = used.length; used.push(pal[k]); }
        if (bitsFor(used.length + 1) < bits) {
          to[pn] = clear = used.length; bits = bitsFor(clear + 1); colours = used; swap = false;
          for (let i = 0; i < n; i++) { pick[i] = to[pick[i]]; other[i] = to[other[i]]; }
        }
      }
      write(0x21, 0xF9, 4, 5); // leave the picture in place, one transparent index
      const at = p;
      write16(0); write(clear, 0);
      write(0x2C); write16(x0, y0, x1 - x0, y1 - y0);
      if (last && tableId !== globalId) { write(0x80 | bits - 1); writeColours(colours, bits); } else write(0);
      write(bits);
      lzw(n, bits, swap);
      if (blob && size - sealed >= 2 << 20) {
        chunks.push(new Blob(parts)); parts.length = 0; sealed = size;
      }
      last = out.slice(0, p); lastAt = at; lastDelay = 0;
      parts.push(last); size += p;
      return {colours, clear};
    }

    /** Keeps the current picture for another cs hundredths of a second. */
    function hold(cs) {
      while (cs > 0) {
        let more = Math.min(cs, 65535 - lastDelay);
        if (cs - more === 1) more--; // the next image would last a single one
        cs -= more; lastDelay += more;
        last[lastAt] = lastDelay & 255; last[lastAt + 1] = lastDelay >> 8;
        if (!cs) return;
        x0 = y0 = 0; x1 = y1 = 1; pick[0] = other[0] = pn; // the delay field is full: go on with an empty 1x1 image
        emit(false);
      }
    }

    function add(rgba, delayMs) {
      if (file) throw new Error('GIF already finished');
      if (rgba.length < P * 4) throw new RangeError('frame too small');
      // Delays are whole hundredths. Rounding the running clock instead of each delay keeps the total length right.
      clock += Math.max(0, +delayMs || 0);
      let cs = Math.round(clock / 10) - sent;
      if (cs < 2) {
        if (last) return; // browsers slow anything under 2 cs down to 10, so this frame is dropped and its time goes to the next one
        cs = 2;
      }
      sent += cs;
      const src = rgba.byteOffset & 3 ? new Uint32Array(rgba.slice(0, P * 4).buffer) : new Uint32Array(rgba.buffer, rgba.byteOffset, P);
      const few = fewColours(src);
      if (!few) measureBlocks(src);
      if (!compare(src, !!few)) { hold(cs); return; }
      if (few) {
        for (const c of few) if (!indexOf.has(c)) { setPalette([...few]); break; }
        freshMisfit = 0;
        paintExact(src);
      } else {
        // A new object or a slow change of light shows up as a palette that fits worse than when it was new. That alone would miss a cut
        // from a noisy scene, which nothing fits well, to a calm one.
        if (newScene(src) || !pn || misfit(src) > freshMisfit * 1.08 + .25) {
          learn(src);
          freshMisfit = misfit(src);
          [mix, learnedMix] = [learnedMix, mix];
        }
        paint(src);
      }
      const {colours, clear} = emit(!few);
      for (let y = y0, o = 0; y < y1; y++) {
        for (let x = x0, i = y * W + x; x < x1; x++, i++, o++) {
          const k = pick[o];
          if (k !== clear) shown[i] = colours[k]; else if (state[i]) continue;
          origin[i] = src[i] & 0xffffff;
        }
      }
      hold(cs);
    }

    /** The whole file. A dropped last frame leaves its time to the one before it. */
    function finish() {
      if (file) return file;
      if (!last) throw new Error('GIF without frames');
      hold(Math.round(clock / 10) - sent);
      if (blob) {
        file = new Blob([...chunks, ...parts, Uint8Array.of(0x3B)], {type: 'image/gif'});
        chunks.length = parts.length = 0;
        last = null;
        return file;
      }
      file = new Uint8Array(size);
      let at = 0;
      for (const part of parts) { file.set(part, at); at += part.length; }
      file[at] = 0x3B;
      parts.length = 0;
      return file;
    }

    return {add, finish, get size() { return size; }};
  }

  const api = Object.freeze({create});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (!root.__BTR_GIF__) Object.defineProperty(root, '__BTR_GIF__', {value: api});
})(globalThis);
