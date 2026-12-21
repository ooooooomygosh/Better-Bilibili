'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/vp-multi-core.js');

const W = 1600, H = 900, G = 8;
const inside = (r, w, h) => r.x >= 0 && r.y >= 0 && r.x + r.w <= w + 1 && r.y + r.h <= h + 1;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function noOverlap(rs) { for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) if (overlap(rs[i], rs[j])) return false; return true; }

test('exports onto globalThis and module', () => {
  assert.strictEqual(globalThis.__BTR_VP_MULTI_CORE__, C);
  assert.deepStrictEqual(C.KINDS, ['2x2', '1+3', '3x3', 'auto', '1x2']);
});

test('2x2: four equal quadrants, gap respected, fills the stage', () => {
  const r = C.layout('2x2', 4, W, H, G);
  assert.strictEqual(r.length, 4);
  assert.deepStrictEqual(r[0], {x: 0, y: 0, w: 796, h: 446});
  assert.deepStrictEqual(r[3], {x: 804, y: 454, w: 796, h: 446});
  assert.ok(noOverlap(r) && r.every(c => inside(c, W, H)));
});

test('fixed kinds cap at their capacity; fewer videos fill slots in order', () => {
  assert.strictEqual(C.layout('2x2', 7, W, H, G).length, 4);
  assert.strictEqual(C.layout('1+3', 9, W, H, G).length, 4);
  assert.strictEqual(C.layout('3x3', 12, W, H, G).length, 9);
  assert.strictEqual(C.layout('1x2', 3, W, H, G).length, 2);
  assert.deepStrictEqual(C.layout('2x2', 2, W, H, G), C.layout('2x2', 4, W, H, G).slice(0, 2));
  assert.strictEqual(C.capacity('auto'), Infinity);
});

test('1+3: big cell on the left spans full height, three stacked on the right', () => {
  const r = C.layout('1+3', 4, W, H, G);
  assert.strictEqual(r[0].h, H);
  assert.ok(r[0].w > r[1].w * 1.9);
  assert.ok(r.slice(1).every(c => c.x === r[1].x && c.w === r[1].w));
  assert.strictEqual(r[3].y + r[3].h, H);
  assert.strictEqual(r[1].x - (r[0].x + r[0].w), G);
  assert.ok(noOverlap(r));
  assert.deepStrictEqual(C.layout('1+3', 1, W, H, G), [{x: 0, y: 0, w: W, h: H}]);
});

test('3x3 and 1x2 grids', () => {
  const r = C.layout('3x3', 9, 920, 560, 10);
  assert.deepStrictEqual(r[4], {x: 310, y: 190, w: 300, h: 180});
  const s = C.layout('1x2', 2, 1000, 400, 0);
  assert.deepStrictEqual(s, [{x: 0, y: 0, w: 500, h: 400}, {x: 500, y: 0, w: 500, h: 400}]);
});

test('auto: picks the rows×cols that shows the most 16:9 picture', () => {
  assert.deepStrictEqual(C.bestGrid(4, W, H, G), Object.assign({rows: 2, cols: 2}, {area: C.bestGrid(4, W, H, G).area}));
  assert.strictEqual(C.bestGrid(2, W, H, G).rows, 1, 'landscape stage: side by side');
  assert.strictEqual(C.bestGrid(2, 600, 1200, G).rows, 2, 'portrait stage: stacked');
  assert.strictEqual(C.bestGrid(9, W, H, G).cols, 3);
  assert.strictEqual(C.layout('auto', 1, W, H, G)[0].w, W);
  // brute-force check against every grid
  for (let n = 1; n <= 12; n++) {
    const b = C.bestGrid(n, 1280, 720, G);
    for (let rows = 1; rows <= n; rows++) {
      const cols = Math.ceil(n / rows), cw = (1280 - G * (cols - 1)) / cols, ch = (720 - G * (rows - 1)) / rows;
      const a = n * (cw / ch > 16 / 9 ? ch * ch * 16 / 9 : cw * cw * 9 / 16);
      assert.ok(a <= b.area + 1e-6, `n=${n} ${rows}x${cols} beats chosen ${b.rows}x${b.cols}`);
    }
  }
});

test('auto: an incomplete last row is centred', () => {
  const r = C.layout('auto', 5, 1600, 700, 0); // 2 rows × 3 cols
  assert.strictEqual(r.length, 5);
  assert.strictEqual(r[3].x, 267);
  assert.strictEqual(r[4].x, 800);
  assert.strictEqual(C.layout('auto', 5, 1200, 700, 0)[4].x, 300, 'narrower stage: 3 rows × 2, lone cell centred');
  assert.ok(noOverlap(r));
});

test('layout is defensive about bad input', () => {
  assert.deepStrictEqual(C.layout('2x2', 0, W, H, G), []);
  assert.deepStrictEqual(C.layout('nope', 1, W, H, G), C.layout('auto', 1, W, H, G));
  assert.deepStrictEqual(C.layout('2x2', 4, -5, NaN, G).every(c => c.w === 0 && c.h === 0), true);
});

test('fitContain letterboxes and pillarboxes, centred', () => {
  assert.deepStrictEqual(C.fitContain(1920, 1080, {x: 0, y: 0, w: 800, h: 800}), {x: 0, y: 175, w: 800, h: 450});
  assert.deepStrictEqual(C.fitContain(1080, 1920, {x: 100, y: 0, w: 900, h: 400}), {x: 437.5, y: 0, w: 225, h: 400});
  assert.deepStrictEqual(C.fitContain(0, 0, {x: 1, y: 2, w: 3, h: 4}), {x: 1, y: 2, w: 3, h: 4});
  assert.strictEqual(C.fitContain(1, 1, null), null);
});

test('nextFocus wraps both ways and recovers from a stale current', () => {
  const l = ['a', 'b', 'c'];
  assert.strictEqual(C.nextFocus(l, 'c', 1), 'a');
  assert.strictEqual(C.nextFocus(l, 'a', 'prev'), 'c');
  assert.strictEqual(C.nextFocus(l, 'b', 'next'), 'c');
  assert.strictEqual(C.nextFocus(l, 'zzz', 1), 'a');
  assert.strictEqual(C.nextFocus([], 'a', 1), null);
});

test('syncPlan: any playing → pause those; all paused → play all', () => {
  assert.deepStrictEqual(C.syncPlan([{paused: true}, {paused: false}, {paused: true}]), {action: 'pause', targets: [1]});
  assert.deepStrictEqual(C.syncPlan([{paused: true}, {paused: true}]), {action: 'play', targets: [0, 1]});
  assert.strictEqual(C.syncPlan([{paused: false, ended: true}]).action, 'play');
  assert.strictEqual(C.syncPlan([]).action, 'play');
});

test('swapToFront swaps the chosen index into slot 0', () => {
  assert.deepStrictEqual(C.swapToFront([0, 1, 2, 3], 2), [2, 1, 0, 3]);
  assert.deepStrictEqual(C.swapToFront([2, 1, 0, 3], 2), [2, 1, 0, 3]);
  assert.deepStrictEqual(C.swapToFront([0, 1], 7), [0, 1]);
});

test('formatTime, wheelVolume', () => {
  assert.strictEqual(C.formatTime(65.9), '1:05');
  assert.strictEqual(C.formatTime(3723), '1:02:03');
  assert.strictEqual(C.formatTime(NaN), '--:--');
  assert.strictEqual(C.formatTime(Infinity), '--:--');
  assert.strictEqual(C.wheelVolume(0.5, -100), 0.55);
  assert.strictEqual(C.wheelVolume(0.02, 100), 0);
  assert.strictEqual(C.wheelVolume(1, -1), 1);
  assert.strictEqual(C.wheelVolume(0.3, 0), 0.3);
});

test('parseUrlLines keeps unique http(s) lines and tags the media kind', () => {
  const r = C.parseUrlLines(' https://a.test/v.mp4 \n\nhttp://b.test/live/index.m3u8?t=1\nftp://x/y.mp4\nnot a url\nhttps://a.test/v.mp4\nhttps://c.test/clip.webm\nhttps://d.test/play');
  assert.deepStrictEqual(r.ok.map(o => o.kind), ['mp4', 'm3u8', 'webm', 'other']);
  assert.deepStrictEqual(r.bad, ['ftp://x/y.mp4', 'not a url']);
});
