'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/vp-sr-core.js');

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('EASU constants match FsrEasuCon for 1080p → 1440p', () => {
  const c = C.easuCon(1920, 1080, 1920, 1080, 2560, 1440);
  assert.ok(near(c.con0[0], 0.75) && near(c.con0[1], 0.75));
  assert.ok(near(c.con0[2], 0.5 * 0.75 - 0.5) && near(c.con0[3], 0.5 * 0.75 - 0.5));
  assert.deepStrictEqual(c.con1, [1 / 1920, 1 / 1080, 1 / 1920, -1 / 1080]);
  assert.deepStrictEqual(c.con2, [-1 / 1920, 2 / 1080, 1 / 1920, 2 / 1080]);
  assert.deepStrictEqual(c.con3, [0, 4 / 1080, 0, 0]);
});

test('EASU maps output pixel centres onto input pixel centres', () => {
  // ip * con0.xy + con0.zw is the input position (pixel-centre convention) of output pixel ip.
  const c = C.easuCon(960, 540, 960, 540, 2560, 1440);
  for (const ip of [0, 1, 100, 2559]) {
    const pp = ip * c.con0[0] + c.con0[2];
    assert.ok(near(pp + 0.5, (ip + 0.5) * 960 / 2560, 1e-9), String(ip));
  }
});

test('EASU crop offset shifts the source window (object-fit: cover)', () => {
  const a = C.easuCon(1000, 500, 1920, 1080, 2000, 1000, 0, 0);
  const b = C.easuCon(1000, 500, 1920, 1080, 2000, 1000, 460, 290);
  assert.ok(near(b.con0[2] - a.con0[2], 460) && near(b.con0[3] - a.con0[3], 290));
  assert.deepStrictEqual(a.con1, b.con1);
});

test('RCAS sharpness: stops → exp2(-stops), levels map as specified', () => {
  assert.strictEqual(C.rcasCon(0), 1);
  assert.ok(near(C.rcasCon(1), 0.5));
  assert.ok(near(C.rcasCon(0.25), Math.pow(2, -0.25)));
  assert.strictEqual(C.rcasCon(-3), 1, 'negative stops clamp to max sharpness');
  assert.strictEqual(C.rcasCon(NaN), 1);
  assert.strictEqual(C.levelStops('soft'), 0.6);
  assert.strictEqual(C.levelStops('std'), 0.25);
  assert.strictEqual(C.levelStops('sharp'), 0);
  assert.strictEqual(C.levelStops('fast'), 0.25);
  assert.strictEqual(C.levelStops('bogus'), 0.25);
  assert.ok(C.rcasCon(C.levelStops('soft')) < C.rcasCon(C.levelStops('std')));
});

test('contentRect: contain letterboxes and pillarboxes', () => {
  assert.deepStrictEqual(C.contentRect('contain', 1920, 1080, 1000, 1000, '50% 50%'), {x: 0, y: 218.75, w: 1000, h: 562.5});
  assert.deepStrictEqual(C.contentRect('contain', 1080, 1920, 1600, 900, '50% 50%'), {x: 546.875, y: 0, w: 506.25, h: 900});
  assert.deepStrictEqual(C.contentRect('', 1920, 1080, 1280, 720), {x: 0, y: 0, w: 1280, h: 720}, 'default is contain');
});

test('contentRect: cover overflows, fill stretches, none and scale-down keep intrinsic size', () => {
  const cv = C.contentRect('cover', 1920, 1080, 1000, 1000, '50% 50%');
  assert.ok(near(cv.h, 1000) && near(cv.w, 1000 * 16 / 9) && near(cv.x, (1000 - cv.w) / 2) && cv.y === 0);
  assert.deepStrictEqual(C.contentRect('fill', 1920, 1080, 800, 800), {x: 0, y: 0, w: 800, h: 800});
  assert.deepStrictEqual(C.contentRect('none', 640, 360, 1280, 720, '50% 50%'), {x: 320, y: 180, w: 640, h: 360});
  assert.deepStrictEqual(C.contentRect('scale-down', 640, 360, 1280, 720, '50% 50%'), {x: 320, y: 180, w: 640, h: 360});
  assert.deepStrictEqual(C.contentRect('scale-down', 3840, 2160, 1280, 720, '50% 50%'), {x: 0, y: 0, w: 1280, h: 720});
});

test('contentRect: object-position percentages, px and keywords', () => {
  assert.strictEqual(C.contentRect('contain', 1920, 1080, 1000, 1000, '0% 0%').y, 0);
  assert.strictEqual(C.contentRect('contain', 1920, 1080, 1000, 1000, '100% 100%').y, 437.5);
  assert.strictEqual(C.contentRect('contain', 1920, 1080, 1000, 1000, '0px 10px').y, 10);
  assert.strictEqual(C.contentRect('contain', 1080, 1920, 1600, 900, 'left top').x, 0);
  assert.strictEqual(C.contentRect('contain', 1080, 1920, 1600, 900, 'right').x, 1600 - 506.25);
});

test('contentRect: zero sizes give an empty rect', () => {
  assert.deepStrictEqual(C.contentRect('contain', 0, 0, 100, 100), {x: 0, y: 0, w: 0, h: 0});
  assert.deepStrictEqual(C.contentRect('contain', 1920, 1080, 0, 100), {x: 0, y: 0, w: 0, h: 0});
});

test('visibleRegion clips cover to the box and maps back to source pixels', () => {
  const rect = C.contentRect('cover', 1920, 1080, 1000, 1000, '50% 50%');
  const v = C.visibleRegion(rect, 1000, 1000, 1920, 1080);
  assert.deepStrictEqual(v.dst, {x: 0, y: 0, w: 1000, h: 1000});
  assert.ok(near(v.src.w, 1080, 1e-6) && near(v.src.h, 1080, 1e-6) && near(v.src.x, 420, 1e-6) && v.src.y === 0);
  const full = C.visibleRegion(C.contentRect('contain', 1920, 1080, 1280, 1280), 1280, 1280, 1920, 1080);
  assert.deepStrictEqual(full.src, {x: 0, y: 0, w: 1920, h: 1080});
  assert.strictEqual(C.visibleRegion({x: 0, y: 0, w: 0, h: 0}, 10, 10, 10, 10), null);
});

test('outputSize: device pixels, 4K pixel cap, fast ignores dpr', () => {
  assert.deepStrictEqual(C.outputSize(1280, 720, 2, 'std'), {w: 2560, h: 1440, scale: 2});
  assert.deepStrictEqual(C.outputSize(1280, 720, 2, 'fast'), {w: 1280, h: 720, scale: 1});
  const big = C.outputSize(2560, 1440, 2, 'sharp');
  assert.ok(big.w * big.h <= C.MAX_PIXELS, 'capped at 3840×2160 pixels');
  assert.ok(near(big.w / big.h, 16 / 9, 0.01), 'aspect kept');
  assert.strictEqual(big.w, 3840);
  const tall = C.outputSize(1000, 3000, 2, 'std');
  assert.ok(tall.h <= C.MAX_SIDE && tall.w * tall.h <= C.MAX_PIXELS);
  assert.deepStrictEqual(C.outputSize(0, 720, 2, 'std'), {w: 0, h: 0, scale: 0});
  assert.strictEqual(C.outputSize(100, 100, NaN, 'std').w, 100, 'bad dpr falls back to 1');
});

test('needsEasu only when the output is larger than the source region', () => {
  assert.strictEqual(C.needsEasu(1920, 1080, 2560, 1440), true);
  assert.strictEqual(C.needsEasu(1920, 1080, 1920, 1080), false);
  assert.strictEqual(C.needsEasu(3840, 2160, 2560, 1440), false);
});

test('normSplit / normMode / normLevel', () => {
  assert.strictEqual(C.normSplit(null), null);
  assert.strictEqual(C.normSplit(undefined), null);
  assert.strictEqual(C.normSplit(0.3), 0.3);
  assert.strictEqual(C.normSplit(2), 1);
  assert.strictEqual(C.normSplit(-1), 0);
  assert.strictEqual(C.normSplit('x'), null);
  assert.strictEqual(C.normMode('anime'), 'anime');
  assert.strictEqual(C.normMode('x'), 'fsr');
  assert.strictEqual(C.normLevel('sharp'), 'sharp');
  assert.strictEqual(C.normLevel('toString'), 'std');
});

function rgba(w, h, f) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = f(x, y), i = (y * w + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  return d;
}

test('edgeEnergy: flat is zero, hard edges beat soft edges', () => {
  const w = 64, h = 32;
  assert.strictEqual(C.edgeEnergy(rgba(w, h, () => 128), w, h), 0);
  const hard = C.edgeEnergy(rgba(w, h, x => (x >> 3) & 1 ? 255 : 0), w, h);
  // Fine detail that lost contrast to a blur (what a bilinear upscale does) scores lower.
  const fine = C.edgeEnergy(rgba(w, h, x => x & 1 ? 255 : 0), w, h);
  const blurred = C.edgeEnergy(rgba(w, h, x => x & 1 ? 191 : 64), w, h);
  assert.ok(fine > blurred * 1.5, fine + ' vs ' + blurred);
  // Same total variation, steeper edges: only the RMS variant separates these.
  const soft = rgba(w, h, x => 127.5 - 127.5 * Math.cos(((x % 16) < 8 ? x % 8 : 8 - x % 8) / 8 * Math.PI));
  assert.ok(C.edgeRms(rgba(w, h, x => (x >> 3) & 1 ? 255 : 0), w, h) > C.edgeRms(soft, w, h) * 1.5);
  const half = C.edgeEnergy(rgba(w, h, x => (x >> 3) & 1 ? 128 : 0), w, h);
  assert.ok(near(half * 255 / 128, hard, 1e-6), 'linear in contrast');
  const reg = C.edgeEnergy(rgba(w, h, x => x < 32 ? 0 : (x >> 1) & 1 ? 255 : 0), w, h, {x: 0, y: 0, w: 30, h});
  assert.strictEqual(reg, 0, 'region restricts the measurement');
});
