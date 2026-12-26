'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Just enough DOM for vp-strip.js.
class El extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.dataset = {}; this.style = {}; this.kids = {}; this.list = []; }
  setAttribute() {} removeAttribute() {} append(...n) { this.list.push(...n); } remove() {} load() {} click() {}
  replaceChildren(...n) { this.list = n; }
  set textContent(v) { this.text = v; this.list = []; } get textContent() { return this.text; }
  querySelector(q) { return this.kids[q] ||= new El(q); } querySelectorAll() { return []; }
  getContext() { return {drawImage() {}, getImageData: () => ({data: new Uint8ClampedArray(48 * 27 * 4)})}; }
}
class Video extends El {
  constructor() { super('video'); Object.assign(this, {_t: 600, isConnected: true, paused: false, duration: 3600, videoWidth: 1280, videoHeight: 720, currentSrc: 'blob:https://x/1', src: '', readyState: 4}); }
  get currentTime() { return this._t; }
  set currentTime(v) { this._t = v; setTimeout(() => this.dispatchEvent(new Event('seeked')), 5); }
  pause() { this.paused = true; }
  play() { this.paused = false; return Promise.resolve(); }
}
function open() {
  const g = {document: {createElement: t => new El(t), title: 't'}, AbortController, location: {hostname: 'x'}, requestAnimationFrame: f => setTimeout(f, 1), setTimeout, clearTimeout, Event, console, URL};
  g.window = g; g.globalThis = g;
  const ctx = vm.createContext(g);
  for (const f of ['vp-core.js', 'vp-strip.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'), ctx, {filename: f});
  const video = new Video(), destroy = [];
  const sheet = g.__BTR_VP_STRIP__.open({video, core: g.__BTR_VP_CORE__, root: new El('root'), onDestroy: f => destroy.push(f), poke() {}});
  const press = dataset => { sheet.el.closest = () => ({dataset}); sheet.el.dispatchEvent(new Event('click')); };
  return {video, sheet, press, destroy: () => destroy.forEach(f => f())};
}
const state = v => ({t: v.currentTime, paused: v.paused});

test('a stream-only video goes back to where it was after sampling', async () => {
  const {video, sheet} = open();
  await sleep(400);
  assert.equal(sheet.frames.length, 16);
  assert.deepEqual(state(video), {t: 600, paused: false});
});
test('closing the sheet midway puts the video back and lets it play on', async () => {
  const {video, sheet, press} = open();
  await sleep(25);
  const first = sheet.frames[0].canvas;
  assert.notEqual(video.currentTime, 600);
  press({x: 'close'});
  assert.equal(sheet.abort.signal.aborted, true);
  assert.equal(sheet.el.querySelector('.frames').list.length, 0);
  assert.equal(sheet.frames.length, 0);
  assert.deepEqual([first.width, first.height], [0, 0]);
  await sleep(200);
  assert.deepEqual(state(video), {t: 600, paused: false});
});
test('another frame count midway starts over without taking a sampling position for the viewer’s', async () => {
  const {video, sheet, press} = open();
  await sleep(25);
  press({n: '8'});
  await sleep(400);
  assert.deepEqual(state(video), {t: 600, paused: false});
  assert.equal(sheet.frames.length, 8);
  assert.equal(sheet.el.querySelector('.frames').list.length, 8);
});
test('a frame clicked while the rest are still coming is where the video plays on', async () => {
  const {video, press} = open();
  await sleep(40);
  press({t: '1234'});
  await sleep(200);
  assert.deepEqual(state(video), {t: 1234, paused: false});
});
test('the player going away midway puts the video back; a new source is left alone', async () => {
  const a = open();
  await sleep(25);
  a.destroy();
  await sleep(200);
  assert.deepEqual(state(a.video), {t: 600, paused: false});
  const b = open();
  await sleep(25);
  b.video.currentSrc = 'blob:https://x/2';
  b.video._t = 0;
  b.destroy();
  await sleep(200);
  assert.notEqual(b.video.currentTime, 600);
});

test('a detached player never starts playing again on teardown', async () => {
  const a = open();
  await sleep(20);
  a.video.isConnected = false;
  a.destroy();
  await sleep(40);
  assert.equal(a.video.paused, true);
  assert.equal(a.sheet.frames.length, 0);
});
