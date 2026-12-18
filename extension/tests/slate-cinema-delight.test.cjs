'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ambi = require('../src/slate-ambilight.js');
const mom = require('../src/slate-moments.js');

function makeBuffer(w, h, fillFn) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fillFn(x, y);
      const p = (y * w + x) * 4;
      buf[p] = r; buf[p + 1] = g; buf[p + 2] = b; buf[p + 3] = a;
    }
  }
  return buf;
}

/* ---------- Live Ambilight tests ---------- */
test('ambilight: sampleCorners separates 4 distinct quadrants with saturation lift', () => {
  const w = 16, h = 9;
  const buf = makeBuffer(w, h, (x, y) => {
    if (x < 8 && y < 4) return [220, 60, 60];   // TL red
    if (x >= 8 && y < 4) return [60, 200, 80];  // TR green
    if (x < 8 && y >= 4) return [60, 90, 230];  // BL blue
    return [230, 200, 50];                      // BR gold
  });
  const c = ambi.sampleCorners(buf, w, h);
  assert.ok(c.tl.r > c.tl.g && c.tl.r > c.tl.b, 'TL dominant red');
  assert.ok(c.tr.g > c.tr.r && c.tr.g > c.tr.b, 'TR dominant green');
  assert.ok(c.bl.b > c.bl.r && c.bl.b > c.bl.g, 'BL dominant blue');
  assert.ok(c.br.r > 200 && c.br.g > 180 && c.br.b < 60, 'BR dominant gold');
  assert.ok(c.tl.a > 0.5 && c.tr.a > 0.5 && c.bl.a > 0.5 && c.br.a > 0.5);
});

test('ambilight: detectLetterbox skips symmetric black bars and fades pure black scenes', () => {
  const w = 16, h = 9;
  // Top 2 rows and bottom 2 rows are pure black; middle rows are bright cyan.
  const letterboxed = makeBuffer(w, h, (_x, y) => (y < 2 || y >= 7) ? [0, 0, 0] : [40, 200, 220]);
  const pad = ambi.detectLetterbox(letterboxed, w, h);
  assert.equal(pad.padY, 2);
  assert.equal(pad.padX, 0);
  const sampled = ambi.sampleCorners(letterboxed, w, h);
  assert.ok(sampled.tl.b > 180 && sampled.br.g > 180, 'sampled inside active picture, not black bars');

  // Uniformly black frame should produce alpha 0 (no muddy grey halo).
  const black = makeBuffer(w, h, () => [2, 2, 2]);
  const dark = ambi.sampleCorners(black, w, h);
  assert.equal(dark.tl.a, 0);
  assert.equal(dark.br.a, 0);
});

test('ambilight: smoothCorners interpolates smoothly and handles null previous state', () => {
  const a = {
    tl: {r: 0, g: 0, b: 0, a: 0},
    tr: {r: 100, g: 100, b: 100, a: 0.5},
    bl: {r: 200, g: 0, b: 0, a: 0.8},
    br: {r: 0, g: 200, b: 0, a: 0.8}
  };
  const b = {
    tl: {r: 100, g: 200, b: 50, a: 1},
    tr: {r: 200, g: 0, b: 100, a: 1},
    bl: {r: 0, g: 100, b: 200, a: 0.2},
    br: {r: 100, g: 100, b: 100, a: 0.4}
  };
  const first = ambi.smoothCorners(null, b, 0.2);
  assert.deepEqual(first, b);
  assert.notEqual(first.tl, b.tl, 'clones corner objects');

  const mid = ambi.smoothCorners(a, b, 0.25);
  assert.equal(mid.tl.r, 25);
  assert.equal(mid.tl.g, 50);
  assert.equal(mid.tl.a, 0.25);
  assert.equal(mid.tr.r, 125);
});

test('ambilight: rgbToCss, parseCoverColor, buildStaticFallback and isSampleable', () => {
  assert.equal(ambi.rgbToCss({r: 255.4, g: -5, b: 128.2, a: 0.5}, 1), 'rgb(255 0 128 / 0.500)');
  assert.equal(ambi.rgbToCss({r: 100, g: 150, b: 200, a: 0.8}, 0.5), 'rgb(100 150 200 / 0.400)');

  assert.deepEqual(ambi.parseCoverColor('#f69', {r: 0, g: 0, b: 0, a: 0.5}), {r: 255, g: 102, b: 153, a: 0.5});
  assert.deepEqual(ambi.parseCoverColor('#1a2b3c', {r: 0, g: 0, b: 0, a: 0.4}), {r: 26, g: 43, b: 60, a: 0.4});
  assert.deepEqual(ambi.parseCoverColor('rgb(12, 34, 56)', {r: 0, g: 0, b: 0, a: 0.6}), {r: 12, g: 34, b: 56, a: 0.6});
  assert.deepEqual(ambi.parseCoverColor('invalid', {r: 9, g: 8, b: 7, a: 0.3}), {r: 9, g: 8, b: 7, a: 0.3});

  const fb = ambi.buildStaticFallback('#ff6699', '#7b6ef6');
  assert.equal(fb.tl.r, 255);
  assert.equal(fb.br.b, 246);
  assert.ok(fb.tr.r > 120 && fb.tr.r < 255);

  assert.equal(ambi.isSampleable(null), false);
  assert.equal(ambi.isSampleable({readyState: 1, videoWidth: 1920, videoHeight: 1080, paused: false, ended: false}), false);
  assert.equal(ambi.isSampleable({readyState: 4, videoWidth: 1920, videoHeight: 1080, paused: true, ended: false}), false);
  assert.equal(ambi.isSampleable({readyState: 4, videoWidth: 1920, videoHeight: 1080, paused: false, ended: false}), true);
});

/* ---------- Moments, Snap Frame & A-B Loop tests ---------- */
test('moments: formatTime, extractMediaKey and buildSnapFilename', () => {
  assert.equal(mom.formatTime(0), '00:00');
  assert.equal(mom.formatTime(-12), '00:00');
  assert.equal(mom.formatTime(NaN), '00:00');
  assert.equal(mom.formatTime(72.9), '01:12');
  assert.equal(mom.formatTime(3725), '1:02:05');

  assert.equal(mom.extractMediaKey('https://www.bilibili.com/video/BV17nytzBEL9/?p=2'), 'BV17nytzBEL9');
  assert.equal(mom.extractMediaKey('https://www.bilibili.com/bangumi/play/ep832114?spm=1'), 'ep832114');
  assert.equal(mom.extractMediaKey('https://www.bilibili.com/bangumi/play/ss44201'), 'ss44201');
  assert.equal(mom.extractMediaKey('https://www.bilibili.com/list/watchlater?bvid=BV1SVkHzwEPF'), 'BV1SVkHzwEPF');
  assert.equal(mom.extractMediaKey('https://www.bilibili.com/video/av170001/'), 'av170001');
  assert.equal(mom.extractMediaKey('https://www.bilibili.com/'), 'bili-video');

  assert.equal(mom.buildSnapFilename('BV17nytzBEL9', 83.4), 'BV17nytzBEL9_01-23.png');
  assert.equal(mom.buildSnapFilename('ep12345', 3725), 'ep12345_1-02-05.png');
  assert.equal(mom.buildSnapFilename('../bad/key!', 5), 'badkey_00-05.png');
});

test('moments: A-B loop state machine cycles, swaps inverted bounds and detects loop trigger', () => {
  let s = mom.createABLoopState();
  assert.equal(s.status, 'idle');
  assert.equal(mom.abShouldLoop(s, 10), false);

  s = mom.abNextAction(s, 72);
  assert.deepEqual(s, {status: 'hasA', a: 72, b: null});
  assert.equal(mom.abShouldLoop(s, 80), false);

  s = mom.abNextAction(s, 105);
  assert.deepEqual(s, {status: 'active', a: 72, b: 105});
  assert.equal(mom.abShouldLoop(s, 90), false);
  assert.equal(mom.abShouldLoop(s, 104.95), true);
  assert.equal(mom.abShouldLoop(s, 105.2), true);

  s = mom.abNextAction(s, 80);
  assert.deepEqual(s, {status: 'idle', a: null, b: null});

  // Inverted B < A swaps cleanly
  const inv = mom.abSetB(mom.abSetA(50), 20);
  assert.deepEqual(inv, {status: 'active', a: 20, b: 50});

  // Identical A == B enforces MIN_AB_SPAN
  const tiny = mom.abSetB(mom.abSetA(10), 10.1);
  assert.equal(tiny.status, 'active');
  assert.equal(tiny.a, 10);
  assert.equal(tiny.b, 10 + mom.MIN_AB_SPAN);
});

test('moments: addMoment, removeMoment, normalizeMoments and pruneMomentStore', () => {
  let list = [];
  list = mom.addMoment(list, {id: 'b', time: 120.44, note: '  高燃瞬间  ', createdAt: 200});
  list = mom.addMoment(list, {id: 'a', time: 15.2, note: '开场', createdAt: 100});
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 'a');
  assert.equal(list[1].id, 'b');
  assert.equal(list[1].time, 120.4);
  assert.equal(list[1].note, '高燃瞬间');

  // Long note is truncated to 80 chars
  list = mom.addMoment(list, {id: 'c', time: 30, note: 'x'.repeat(120), createdAt: 300});
  assert.equal(list.find(m => m.id === 'c').note.length, 80);

  // Remove works cleanly
  list = mom.removeMoment(list, 'a');
  assert.equal(list.length, 2);
  assert.ok(!list.some(m => m.id === 'a'));

  // Prune keeps newest videos
  const store = {
    v1: [{id: '1', time: 1, note: '', createdAt: 10}],
    v2: [{id: '2', time: 2, note: '', createdAt: 30}],
    v3: [{id: '3', time: 3, note: '', createdAt: 20}]
  };
  const pruned = mom.pruneMomentStore(store, 2);
  assert.deepEqual(Object.keys(pruned).sort(), ['v2', 'v3']);
});

test('cinema delight CSS: exposes 4-corner ambilight vars, bangumi cinema, reduced motion and dark theme', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src/slate-moments.css'), 'utf8');
  for (const token of ['--bb-ambi-tl', '--bb-ambi-tr', '--bb-ambi-bl', '--bb-ambi-br', 'data-btr-bg-cinema', '#btr-moments-dock', '#btr-snap-island', 'prefers-reduced-motion', 'prefers-reduced-transparency', 'data-btr-slate-dark']) {
    assert.ok(css.includes(token), `CSS includes ${token}`);
  }
  const ambiJs = fs.readFileSync(path.join(__dirname, '../src/slate-ambilight.js'), 'utf8');
  assert.ok(!/(?:documentElement|\bhtml|\broot\(\))\.style\.setProperty\(/.test(ambiJs), 'never writes custom properties to <html>');
});
