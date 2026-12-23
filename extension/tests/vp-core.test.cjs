'use strict';
// 通用播放器 pure logic (src/vp-core.js), the service-worker loader (src/vp-background.js) and the boot script's guards.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const core = require('../src/vp-core.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('speed ladder: steps up and down, clamps to 0.25–16, fine steps scale with speed', () => {
  assert.equal(core.stepSpeed(1, 1), 1.1);
  assert.equal(core.stepSpeed(1, -1), 0.75);
  assert.equal(core.stepSpeed(1.3, 1), 1.5, 'between rungs moves to the next rung up');
  assert.equal(core.stepSpeed(1.3, -1), 1.25);
  assert.equal(core.stepSpeed(16, 1), 16);
  assert.equal(core.stepSpeed(0.25, -1), 0.25);
  assert.equal(core.clampSpeed(40), 16);
  assert.equal(core.clampSpeed('x'), 1);
  assert.equal(core.fineSpeed(1, 1), 1.05);
  assert.equal(core.fineSpeed(2, 1), 2.1);
  assert.equal(core.fineSpeed(2, -1), 1.95);
  assert.equal(core.fineSpeed(4, 1), 4.5);
  assert.equal(core.fineSpeed(4, -1), 3.9);
  assert.equal(core.speedLabel(1.5), '1.5×');
  assert.deepEqual([...core.SPEEDS].sort((a, b) => a - b), [...core.SPEEDS]);
});

test('time formatting', () => {
  assert.equal(core.formatTime(0), '00:00');
  assert.equal(core.formatTime(65.9), '01:05');
  assert.equal(core.formatTime(3725), '1:02:05');
  assert.equal(core.formatTime(5, true), '0:00:05');
  assert.equal(core.formatTime(NaN), '00:00');
  assert.equal(core.formatDelta(32), '+0:32');
  assert.equal(core.formatDelta(-65), '−1:05');
  assert.equal(core.formatDelta(3725), '+1:02:05');
  assert.equal(core.formatDelta(-600), '−10:00');
});

test('gestures: axis lock after the dead zone, seek span, level drag, wheel', () => {
  assert.equal(core.dragAxis(4, 3), null);
  assert.equal(core.dragAxis(30, 5), 'h');
  assert.equal(core.dragAxis(5, -30), 'v');
  // A full-width swipe on a long film moves 120 s; on a 60 s clip, the whole clip.
  assert.equal(core.seekTarget(800, 800, 3600, 100), 220);
  assert.equal(core.seekTarget(-800, 800, 60, 30), 0);
  assert.equal(core.seekTarget(400, 800, 60, 30), 60);
  assert.equal(core.seekTarget(400, 800, 3600, 3590), 3600, 'clamped to the end');
  assert.equal(core.seekTarget(10, 0, 100, 5), 5);
  // Up raises; 0.8 × height is the whole range.
  assert.equal(core.dragLevel(-200, 500, 0.5), 1);
  assert.equal(core.dragLevel(100, 500, 0.5), 0.25);
  assert.equal(core.dragLevel(-80, 500, 1, 0.4, 1.6), 1.24);
  assert.equal(core.sideOf(100, 800), 'left');
  assert.equal(core.sideOf(500, 800), 'right');
  assert.equal(core.wheelVolume(0.5, -100), 0.55);
  assert.equal(core.wheelVolume(0.5, 1000), 0.35, 'a big flick moves at most three notches');
  assert.equal(core.wheelVolume(0.02, 100), 0);
  assert.equal(core.wheelVolume(0.5, -60), 0.55, 'one wheel click is one notch');
  assert.equal(core.wheelVolume(0.5, -10), 0.51, 'trackpad deltas add up');
});

test('which video: the largest visible, playing ones first, decorative loops last', () => {
  assert.equal(core.pickVideo([]), -1);
  assert.equal(core.pickVideo([{visibleArea: 100 * 50}]), -1, 'too small');
  assert.equal(core.pickVideo([{visibleArea: 640 * 360}, {visibleArea: 1280 * 720}]), 1);
  assert.equal(core.pickVideo([{visibleArea: 960 * 540, playing: true}, {visibleArea: 1280 * 720}]), 0);
  assert.equal(core.pickVideo([{visibleArea: 1280 * 720, muted: true, loop: true}, {visibleArea: 800 * 450, duration: 600}]), 1);
  assert.ok(core.isBilibili('www.bilibili.com') && core.isBilibili('upos-sz.bilivideo.com') && !core.isBilibili('example.com') && !core.isBilibili('notbilibili.com'));
});

test('time map: recorded samples map back to media time across speed changes and pauses', () => {
  const m = core.timeMap();
  // 4 s recorded at 1× from 10 s, then 4 s at 2× (8 s of media), then a pause (no samples), then 2 s at 1× from 40 s.
  m.mark(0, 10); m.mark(4 * 16000, 14); m.mark(8 * 16000, 22);
  assert.equal(m.mediaAt(2 * 16000), 12);
  assert.equal(m.mediaAt(6 * 16000), 18);
  assert.equal(m.mediaAt(9 * 16000), 24, 'extrapolated at the last rate (2×)');
  const lines = core.alignLines([[1, 3, ' 你好 '], [5, 6, '世界'], [7, 7, '']], m);
  assert.deepEqual(lines, [[11, 13, '你好'], [16, 18, '世界']]);
  const empty = core.timeMap();
  assert.equal(empty.mediaAt(16000), 1);
});

test('cues: lookup, merge replacing re-recorded lines, covered ranges, SRT/VTT parsing', () => {
  const cues = [[0, 2, 'a'], [2.5, 4, 'b'], [10, 12, 'c']];
  assert.equal(core.cueAt(cues, 1), 0);
  assert.equal(core.cueAt(cues, 2.2), 0, 'a short tail keeps the line up across a tiny gap');
  assert.equal(core.cueAt(cues, 3), 1);
  assert.equal(core.cueAt(cues, 6), -1);
  assert.equal(core.cueAt(cues, -1), -1);
  const merged = core.mergeCues(cues, [[2.6, 4.1, 'B'], [5, 6, 'd']]);
  assert.deepEqual(merged.map(c => c[2]), ['a', 'B', 'd', 'c']);
  let r = core.addRange([], 10, 20);
  r = core.addRange(r, 30, 40);
  r = core.addRange(r, 20.2, 31);
  assert.deepEqual(r, [[10, 40]]);
  assert.ok(core.covered(r, 15) && !core.covered(r, 39.5) && !core.covered(r, 50));
  const srt = '1\n00:00:01,000 --> 00:00:02,500\n<i>你好</i>\n\n2\n00:00:03,000 --> 00:00:04,000\n第二行\n多一行\n';
  assert.deepEqual(core.parseSubtitles(srt), [[1, 2.5, '你好'], [3, 4, '第二行\n多一行']]);
  const vtt = 'WEBVTT\n\n00:01.000 --> 00:02.000 align:center\nHello\n\n01:00:00.5 --> 01:00:01.000\nLate';
  assert.deepEqual(core.parseSubtitles(vtt), [[1, 2, 'Hello'], [3600.5, 3601, 'Late']]);
});

test('frame strip: even times, scene picks, contact sheet grid', () => {
  assert.deepEqual(core.frameTimes(100, 4), [12.5, 37.5, 62.5, 87.5]);
  assert.deepEqual(core.frameTimes(0, 4), []);
  const diffs = [{t: 1, d: 5}, {t: 2, d: 90}, {t: 2.5, d: 80}, {t: 8, d: 70}, {t: 12, d: 1}];
  assert.deepEqual(core.pickScenes(diffs, 2, 2), [2, 8], 'cuts closer than the gap count once');
  for (const n of [1, 8, 16, 24, 36]) {
    const g = core.sheetGrid(n, 16 / 9, 1600);
    assert.ok(g.cols * g.rows >= n && g.cols <= 8, `${n}`);
    assert.ok(g.cellW > 100 && g.height > 0);
  }
  assert.equal(core.sheetGrid(16).cols, 4);
});

test('site memory: defaults and validation', () => {
  assert.deepEqual(core.siteSettings(null, 'https://a.com'), {speed: 1, mode: '', holdSpeed: 3, sr: '', srLevel: 'std'});
  assert.deepEqual(core.siteSettings({'https://a.com': {speed: 99, mode: 'lite', holdSpeed: 2, sr: 'anime', srLevel: 'x'}}, 'https://a.com'),
    {speed: 16, mode: 'lite', holdSpeed: 2, sr: 'anime', srLevel: 'std'});
});

test('audio helpers: resample length and level', () => {
  const x = new Float32Array(48000).map((_, i) => Math.sin(i / 10));
  const y = core.resample(x, 48000, 16000);
  assert.equal(y.length, 16000);
  assert.ok(Math.abs(y[100] - x[300]) < 1e-6);
  assert.ok(core.rms(new Float32Array(100)) === 0 && core.rms(x) > 0.6);
});

test('service worker: VP_SCRIPTS matches the shared universal-site shape, parts are a fixed list, never on Bilibili', () => {
  const listeners = [];
  const ev = () => ({addListener: fn => listeners.push(fn)});
  const ctx = {self: {}, chrome: {runtime: {id: 'x', onMessage: ev(), onInstalled: ev(), onStartup: ev(), getURL: p => `chrome-extension://x/${p}`},
    storage: {onChanged: ev()}, permissions: {onAdded: ev(), onRemoved: ev()}, scripting: {registerContentScripts() {}}}, console, URL, AbortSignal};
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('src/vp-background.js'), ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.VP_SCRIPTS)), [{id: 'player', js: ['src/vp-boot.js'], world: 'ISOLATED', allFrames: true, runAt: 'document_idle', flag: 'player', matchOriginAsFallback: true}]);
  for (const files of Object.values(ctx.VP_PARTS)) for (const f of files) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f);
  // universal-background.js, loaded first, owns the list and registers it.
  const shared = {...ctx, __BTR_VP_BG__: false, UNIVERSAL_SCRIPTS: [{id: 'accel'}]};
  shared.self = shared;
  vm.createContext(shared);
  vm.runInContext(read('src/vp-background.js'), shared);
  assert.deepEqual(shared.UNIVERSAL_SCRIPTS.map(s => s.id), ['accel', 'player']);
  assert.match(read('src/vp-boot.js'), /bilibili\\\.com\$\/i\.test\(location\.hostname\)\) return;/);
  assert.match(read('src/service-worker.js'), /importScripts\('universal-background\.js'\);\nimportScripts\('vp-background\.js'\);/);
});

test('injected parts are plain scripts that guard against running twice', () => {
  for (const f of ['vp-core.js', 'vp-style.js', 'vp-ui.js', 'vp-asr.js', 'vp-strip.js', 'vp-boot.js']) {
    const s = read(`src/${f}`);
    assert.doesNotMatch(s, /^\s*(import|export)\s/m, f);
    assert.match(s, /if \((?:globalThis|root)\.__BTR_VP[A-Z_]*__\) return;/, f);
    assert.doesNotThrow(() => new Function('"use strict";' + s), f);
  }
});

test('the overlay uses ui-kit motion tokens: the same springs, durations and exit curve', () => {
  const ui = require('../src/ui-kit.js');
  const g = {};
  vm.runInNewContext(read('src/vp-style.js'), {globalThis: g});
  const m = g.__BTR_VP_MOTION__;
  assert.equal(m.snappy, ui.motion.CURVE.snappy);
  assert.equal(m.soft, ui.motion.CURVE.soft);
  assert.equal(m.fade, ui.motion.CURVE.fade);
  assert.equal(m.exit, ui.motion.EASE_EXIT);
  assert.deepEqual({...m.ms}, {snappy: ui.motion.SPRINGS.snappy.ms, soft: ui.motion.SPRINGS.soft.ms, fade: ui.motion.SPRINGS.fade.ms, exit: ui.motion.EXIT_MS});
  const css = g.__BTR_VP_STYLE__;
  for (const k of ['snappy', 'soft', 'fade', 'exit']) assert.match(css, new RegExp(`--d-${k}:${m.ms[k]}ms`), k);
  // Only transform and opacity (and visibility flips) move: no transition on layout or paint properties.
  for (const [, list] of css.matchAll(/transition:([^;}]+)/g)) {
    for (const part of list.split(/,(?![^(]*\))/)) {
      const prop = part.trim().split(/\s+/)[0];
      assert.ok(['opacity', 'transform', 'translate', 'scale', 'visibility'].includes(prop) || prop === 'transform', `transition on ${prop}: ${list}`);
    }
  }
});
