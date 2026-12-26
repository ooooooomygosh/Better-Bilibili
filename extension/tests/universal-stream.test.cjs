'use strict';
// 提前缓冲 (read-ahead) and 让播放器多缓冲一些: manifest parsing, the byte store, scheduling,
// the split decision, buffer-goal hooks, and the read-ahead engine against a fake network.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
require('../src/universal-core.js');
require('../src/universal-stream-core.js');
require('../src/universal-readahead.js');
const core = globalThis.__BTR_UNIVERSAL_CORE__;
const st = globalThis.__BTR_UNIVERSAL_STREAM__;
const RA = globalThis.__BTR_UNIVERSAL_READAHEAD__;
const MIB = 1048576;

// ---- HLS ----------------------------------------------------------------------------------
test('m3u8 master: variants and audio renditions, relative URLs resolved', () => {
  const text = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="en",URI="audio/en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",NAME="en",URI="subs/en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aud"
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720
https://cdn.example.com/hi/index.m3u8?t=1
`;
  const m = st.parseM3u8(text, 'https://a.example.com/v/master.m3u8');
  assert.equal(m.kind, 'master');
  assert.deepEqual(m.variants.map(v => [v.url, v.bandwidth, v.audio]), [
    ['https://a.example.com/v/low/index.m3u8', 800000, 'aud'], ['https://cdn.example.com/hi/index.m3u8?t=1', 3000000, '']]);
  assert.deepEqual(m.renditions.map(r => [r.type, r.groupId, r.url]), [
    ['AUDIO', 'aud', 'https://a.example.com/v/audio/en.m3u8'], ['SUBTITLES', 'sub', 'https://a.example.com/v/subs/en.m3u8']]);
});

test('m3u8 media: durations, start times, sequence numbers, ENDLIST', () => {
  const text = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:100\n#EXTINF:6.0,\nseg100.ts\n#EXTINF:5.5,title\n../x/seg101.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:4,\nhttps://o.example.com/seg102.ts\n#EXT-X-ENDLIST\n';
  const p = st.parseM3u8(text, 'https://a.example.com/v/low/index.m3u8');
  assert.equal(p.kind, 'media');
  assert.equal(p.endList, true); assert.equal(p.live, false); assert.equal(p.targetDuration, 6);
  assert.deepEqual(p.segments.map(s => [s.url, s.duration, s.start, s.sn, s.range]), [
    ['https://a.example.com/v/low/seg100.ts', 6, 0, 100, null],
    ['https://a.example.com/v/x/seg101.ts', 5.5, 6, 101, null],
    ['https://o.example.com/seg102.ts', 4, 11.5, 102, null]]);
  assert.equal(p.segments[2].discontinuity, true);
  const live = st.parseM3u8('#EXTM3U\n#EXTINF:2,\na.ts\n', 'https://a.example.com/l.m3u8');
  assert.equal(live.live, true);
  assert.equal(st.parseM3u8('not a playlist', 'https://a.example.com/'), null);
});

test('m3u8 media: EXT-X-BYTERANGE with and without offset, EXT-X-MAP with BYTERANGE', () => {
  const text = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-MAP:URI="main.mp4",BYTERANGE="720@0"
#EXTINF:4,
#EXT-X-BYTERANGE:1000@720
main.mp4
#EXTINF:4,
#EXT-X-BYTERANGE:2000
main.mp4
#EXTINF:4,
#EXT-X-BYTERANGE:500@5000
other.mp4
#EXTINF:4,
#EXT-X-BYTERANGE:300
main.mp4
#EXT-X-ENDLIST`;
  const p = st.parseM3u8(text, 'https://a.example.com/v/p.m3u8');
  assert.deepEqual(p.segments.map(s => [s.url.split('/').pop(), s.range]), [
    ['main.mp4', { start: 720, end: 1719 }], ['main.mp4', { start: 1720, end: 3719 }],
    ['other.mp4', { start: 5000, end: 5499 }], ['main.mp4', { start: 3720, end: 4019 }]]);
  assert.deepEqual(p.segments[0].map, { url: 'https://a.example.com/v/main.mp4', range: { start: 0, end: 719 } });
});

// ---- DASH ---------------------------------------------------------------------------------
test('ISO durations and template filling', () => {
  assert.equal(st.parseIsoDuration('PT1H2M3.5S'), 3723.5);
  assert.equal(st.parseIsoDuration('P1DT1S'), 86401);
  assert.equal(st.parseIsoDuration('PT0S'), 0);
  assert.equal(st.parseIsoDuration('bogus'), null);
  assert.equal(st.fillTemplate('$RepresentationID$/seg-$Number%05d$-$Time$-$Bandwidth$$$.m4s', { RepresentationID: 'v1', Number: 7, Time: 9000, Bandwidth: 5 }), 'v1/seg-00007-9000-5$.m4s');
});

const MPD_TEMPLATE = `<?xml version="1.0" encoding="UTF-8"?>
<!-- a comment <with> markup -->
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT0H0M10.0S" minBufferTime="PT2S">
  <BaseURL>https://cdn.example.com/content/</BaseURL>
  <Period id="p0">
    <AdaptationSet contentType="video" mimeType="video/mp4" id="1">
      <SegmentTemplate timescale="1000" duration="4000" startNumber="1" media="$RepresentationID$/seg-$Number%03d$.m4s" initialization="$RepresentationID$/init.mp4"/>
      <Representation id="v720" bandwidth="3000000" width="1280" height="720"/>
      <Representation id="v360" bandwidth="800000" width="640" height="360"><BaseURL>low/</BaseURL></Representation>
    </AdaptationSet>
    <AdaptationSet contentType="audio" mimeType="audio/mp4" id="2" lang="en">
      <SegmentTemplate timescale="48000" media="a/$Time$.m4s" initialization="a/init.mp4">
        <SegmentTimeline><S t="0" d="96000" r="2"/><S d="48000"/></SegmentTimeline>
      </SegmentTemplate>
      <Representation id="a1" bandwidth="128000"/>
    </AdaptationSet>
    <AdaptationSet contentType="text" mimeType="text/vtt"><Representation id="t" bandwidth="1"><BaseURL>sub.vtt</BaseURL></Representation></AdaptationSet>
  </Period>
</MPD>`;

test('MPD SegmentTemplate: $Number$ with duration, $Time$ with SegmentTimeline, BaseURL chain', () => {
  const m = st.parseMpd(MPD_TEMPLATE, 'https://www.example.com/watch/manifest.mpd');
  assert.equal(m.kind, 'mpd'); assert.equal(m.live, false);
  const [v720, v360, a1, text] = m.tracks;
  assert.equal(v720.group, '0:video:1'); assert.equal(v360.group, v720.group); assert.equal(a1.group, '0:audio:2'); assert.equal(text.type, 'text');
  assert.equal(v720.init.url, 'https://cdn.example.com/content/v720/init.mp4');
  assert.deepEqual(v720.segments.map(s => [s.url, s.start, s.duration]), [
    ['https://cdn.example.com/content/v720/seg-001.m4s', 0, 4], ['https://cdn.example.com/content/v720/seg-002.m4s', 4, 4], ['https://cdn.example.com/content/v720/seg-003.m4s', 8, 4]]);
  assert.equal(v360.segments[0].url, 'https://cdn.example.com/content/low/v360/seg-001.m4s');
  assert.deepEqual(a1.segments.map(s => [s.url.split('/').pop(), s.start, s.duration]), [
    ['0.m4s', 0, 2], ['96000.m4s', 2, 2], ['192000.m4s', 4, 2], ['288000.m4s', 6, 1]]);
});

test('MPD SegmentList with mediaRange, SegmentBase with indexRange', () => {
  const mpd = `<MPD type="static" mediaPresentationDuration="PT8S"><Period>
  <AdaptationSet mimeType="video/mp4">
    <Representation id="list" bandwidth="1000">
      <SegmentList timescale="10" duration="40"><Initialization sourceURL="init.mp4" range="0-99"/>
        <SegmentURL media="all.mp4" mediaRange="100-599"/><SegmentURL media="all.mp4" mediaRange="600-999"/></SegmentList>
    </Representation>
    <Representation id="base" bandwidth="2000"><BaseURL>file-2000.mp4</BaseURL>
      <SegmentBase indexRange="700-899"><Initialization range="0-699"/></SegmentBase></Representation>
  </AdaptationSet></Period></MPD>`;
  const m = st.parseMpd(mpd, 'https://h.example.com/a/b.mpd');
  const [list, base] = m.tracks;
  assert.deepEqual(list.init, { url: 'https://h.example.com/a/init.mp4', range: { start: 0, end: 99 } });
  assert.deepEqual(list.segments.map(s => [s.url, s.range, s.start, s.duration]), [
    ['https://h.example.com/a/all.mp4', { start: 100, end: 599 }, 0, 4], ['https://h.example.com/a/all.mp4', { start: 600, end: 999 }, 4, 4]]);
  assert.equal(base.file, 'https://h.example.com/a/file-2000.mp4');
  assert.deepEqual(base.indexRange, { start: 700, end: 899 });
  assert.deepEqual(base.init.range, { start: 0, end: 699 });
  assert.equal(base.duration, 8);
});

test('MPD live: only segments published by now', () => {
  const ast = Date.parse('2026-01-01T00:00:00Z');
  const mpd = `<MPD type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z" timeShiftBufferDepth="PT20S"><Period start="PT0S">
    <AdaptationSet mimeType="video/mp4"><SegmentTemplate timescale="1" duration="2" startNumber="0" media="s$Number$.m4s"/>
    <Representation id="v" bandwidth="1"/></AdaptationSet></Period></MPD>`;
  const m = st.parseMpd(mpd, 'https://l.example.com/live.mpd', { now: ast + 100500 });
  const segs = m.tracks[0].segments;
  assert.equal(m.live, true);
  // 100.5 s in, 2 s segments: 0..49 have ended, the last two are held back, 20 s of depth.
  assert.equal(segs[segs.length - 1].url, 'https://l.example.com/s48.m4s');
  assert.equal(segs[0].url, 'https://l.example.com/s38.m4s');
});

// ---- byte store -------------------------------------------------------------------------------
const bytes = (start, n) => Uint8Array.from({ length: n }, (_, i) => (start + i) & 255);

test('byte store: pieces never overlap; a read needs every byte; sub-ranges slice across pieces', () => {
  const s = st.createByteStore(1000);
  assert.equal(s.put('f', 0, bytes(0, 100), { total: 500 }), true);
  s.put('f', 50, bytes(50, 100));
  assert.equal(s.size, 150);
  assert.equal(s.covers('f', 0, 149), true); assert.equal(s.covers('f', 0, 150), false);
  assert.deepEqual([...s.read('f', 90, 120)], [...bytes(90, 31)]);
  assert.equal(s.read('f', 140, 160), null);
  assert.equal(s.reach('f', 10, 400), 149);
  assert.equal(s.file('f').total, 500);
});

test('byte store: release keeps what sticks out; eviction follows rank; limit holds', () => {
  const s = st.createByteStore(300);
  s.put('a', 0, bytes(0, 200));
  s.release('a', 50, 99);
  assert.equal(s.size, 150);
  assert.equal(s.covers('a', 0, 49), true); assert.equal(s.covers('a', 100, 199), true); assert.equal(s.covers('a', 50, 50), false);
  assert.deepEqual([...s.read('a', 100, 105)], [...bytes(100, 6)]);
  s.rank = (key, piece) => (key === 'keep' ? 1 : -piece.start);
  s.put('keep', 0, bytes(0, 100));
  s.put('b', 0, bytes(0, 100));
  assert.ok(s.size <= 300, String(s.size));
  assert.equal(s.covers('keep', 0, 99), true);   // ranked highest: kept
  assert.equal(s.put('huge', 0, bytes(0, 400)), false);
  s.clear(); assert.equal(s.size, 0);
});

test('memory budget follows device memory, capped at 256 MB', () => {
  assert.equal(st.memoryBudget(8), 256 * MIB);
  assert.equal(st.memoryBudget(4), 128 * MIB);
  assert.equal(st.memoryBudget(0.5), 32 * MIB);
  assert.equal(st.memoryBudget(undefined), 128 * MIB);
});

// ---- scheduling -------------------------------------------------------------------------------
test('planSegments: nearest first, up to the time target, within the byte budget, skipping held', () => {
  const segs = Array.from({ length: 50 }, () => ({ duration: 4 }));
  assert.deepEqual(st.planSegments(segs, 9, 20, Infinity, () => 1, () => false), [10, 11, 12, 13, 14]);
  assert.deepEqual(st.planSegments(segs, 9, 20, Infinity, () => 1, i => i === 11), [10, 12, 13, 14]);
  assert.deepEqual(st.planSegments(segs, 9, 90, 3, () => 1, () => false), [10, 11, 12]);
  assert.deepEqual(st.planSegments(segs, 47, 90, Infinity, () => 1, () => false), [48, 49]);
  assert.deepEqual(st.planSegments(segs, 9, 90, 0, () => 1, () => false), []);
});

test('planFileChunks: chunks after the request, bounded by length and file end', () => {
  const plan = st.planFileChunks(MIB - 1, 3 * MIB, MIB, 3.5 * MIB, () => false);
  assert.deepEqual(plan, [{ start: MIB, end: 2 * MIB - 1 }, { start: 2 * MIB, end: 3 * MIB - 1 }, { start: 3 * MIB, end: 3.5 * MIB - 1 }]);
  // A chunk under the minimum is rounded up to 512 KiB; one already held is skipped.
  const K = 512 * 1024;
  assert.deepEqual(st.planFileChunks(99, 2 * MIB, 100, null, a => a === 100), [{ start: 100 + K, end: 99 + 2 * K }, { start: 100 + 2 * K, end: 99 + 3 * K }, { start: 100 + 3 * K, end: 99 + 4 * K }]);
});

test('governor: the player first, read-ahead nearest first, read-ahead never takes the last slot', async () => {
  const g = core.createGovernor({ perHost: 3, global: 16, fixed: true });
  const order = [];
  const take = (name, opts) => g.acquire('h', null, opts).then(release => { order.push(name); return release; });
  const r1 = await take('pf-a', { prefetch: true, priority: -1 });
  const r2 = await take('pf-b', { prefetch: true, priority: -2 });
  assert.equal(g.active('h'), 2);
  const p3 = take('pf-far', { prefetch: true, priority: -9 });
  const p4 = take('pf-near', { prefetch: true, priority: -3 });
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(order, ['pf-a', 'pf-b']);   // 3rd slot held back for the player
  const r5 = await take('player', {});
  assert.deepEqual(order, ['pf-a', 'pf-b', 'player']);
  r5(); r1();
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(order.slice(3), ['pf-near']);
  r2();
  await p3; await p4;
  assert.deepEqual(order.slice(3), ['pf-near', 'pf-far']);
});

// ---- split decision ---------------------------------------------------------------------------
test('shouldSplit: a fast connection is never split; a slow one with much left is', () => {
  // 40 MiB/s on one connection, 30 MiB left: < 1 s, stays one connection.
  assert.equal(st.shouldSplit({ bytes: 12 * MIB, ms: 300, remaining: 30 * MIB }), false);
  // Above fastBps: never.
  assert.equal(st.shouldSplit({ bytes: 30 * MIB, ms: 300, remaining: 500 * MIB }), false);
  // 2 MiB/s with 20 MiB left: split.
  assert.equal(st.shouldSplit({ bytes: 0.6 * MIB, ms: 300, remaining: 20 * MIB }), true);
  // Little left: not worth a round trip.
  assert.equal(st.shouldSplit({ bytes: 0.3 * MIB, ms: 300, remaining: MIB }), false);
  // Four times what playback needs and done within 4 s: leave it.
  assert.equal(st.shouldSplit({ bytes: 3 * MIB, ms: 300, remaining: 25 * MIB, needBps: 2 * MIB }), false);
  assert.equal(st.cutPoint(MIB, 9 * MIB, 4), 3 * MIB);
});

// ---- buffer goals -----------------------------------------------------------------------------
test('raise*: goals go up, a higher value of the site stays', () => {
  const h = st.raiseHlsConfig({ maxBufferLength: 10, maxMaxBufferLength: 600, debug: true });
  assert.equal(h.maxBufferLength, 90); assert.equal(h.maxMaxBufferLength, 600); assert.equal(h.maxBufferSize, undefined); assert.equal(h.debug, true);
  assert.equal(st.raiseHlsConfig(undefined).maxBufferLength, 90);
  const d = st.raiseDashSettings({ streaming: { buffer: { bufferTimeAtTopQuality: 200 }, abr: { x: 1 } } });
  assert.equal(d.streaming.buffer.bufferTimeAtTopQuality, 200); assert.equal(d.streaming.buffer.bufferTimeAtTopQualityLongForm, 180); assert.deepEqual(d.streaming.abr, { x: 1 });
  assert.equal(st.raiseShakaConfig({ streaming: { bufferingGoal: 5, rebufferingGoal: 2 } }).streaming.bufferingGoal, 90);
  assert.deepEqual(st.raiseVhs({ GOAL_BUFFER_LENGTH: 30, MAX_GOAL_BUFFER_LENGTH: 600 }), { GOAL_BUFFER_LENGTH: 60, MAX_GOAL_BUFFER_LENGTH: 600 });
  const small = st.scaledGoals(64 * MIB);
  assert.ok(small.hls.maxBufferLength < 90 && small.hls.maxBufferLength >= 30, JSON.stringify(small));
});

function goalsSandbox(deviceMemory) {
  const sandbox = { navigator: { deviceMemory }, location: { hostname: 'video.example.com' }, Proxy, Reflect, WeakSet, Object, JSON, Math, Number, String, Symbol };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const f of ['universal-core.js', 'universal-stream-core.js', 'universal-goals.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../src', f), 'utf8'), sandbox);
  return sandbox;
}

test('goals hook: hls.js assigned later, subclass, statics and instanceof intact', () => {
  const w = goalsSandbox(8);
  vm.runInContext(`
    const DEF = { maxBufferLength: 30, maxMaxBufferLength: 600, maxBufferSize: 60e6 };
    class Hls { constructor(c = {}) { this.config = { ...DEF, ...c }; } static isSupported() { return true; } static get DefaultConfig() { return DEF; } }
    Hls.Events = { X: 'x' };
    globalThis.Hls = Hls;   // what the UMD build does
    globalThis.a = new globalThis.Hls();
    globalThis.b = new globalThis.Hls({ maxBufferLength: 300, startLevel: 2 });
    class P2P extends globalThis.Hls { }
    globalThis.c = new P2P({ maxBufferLength: 5 });
    globalThis.ok = [globalThis.Hls.isSupported(), globalThis.Hls.Events.X, a instanceof Hls, a instanceof globalThis.Hls, c instanceof globalThis.Hls];
  `, w);
  assert.equal(w.a.config.maxBufferLength, 90); assert.notEqual(w.a.config.maxBufferSize, 200e6); assert.equal(w.a.config.maxMaxBufferLength, 600);
  assert.equal(w.b.config.maxBufferLength, 300); assert.equal(w.b.config.startLevel, 2);
  assert.equal(w.c.config.maxBufferLength, 90);
  assert.deepEqual([...w.ok], [true, 'x', true, true, true]);
});

test('goals hook: dash.js, shaka and video.js; switched off leaves them alone', () => {
  const w = goalsSandbox(8);
  vm.runInContext(`
    function makePlayer() { const s = { streaming: { buffer: { bufferTimeAtTopQuality: 30, bufferTimeAtTopQualityLongForm: 60 } } };
      return { getSettings: () => s, updateSettings(n) { Object.assign(s.streaming.buffer, (n.streaming || {}).buffer || {}); } }; }
    globalThis.dashjs = { MediaPlayer: function MediaPlayer() { return { create: makePlayer }; } };
    globalThis.dp = dashjs.MediaPlayer().create();
    dp.updateSettings({ streaming: { buffer: { bufferTimeAtTopQuality: 12 } } });
    class Player { constructor() { this.cfg = { streaming: { bufferingGoal: 10 } }; } getConfiguration() { return this.cfg; } configure(c, v) { if (typeof c === 'string') this.cfg.streaming.bufferingGoal = v; else Object.assign(this.cfg.streaming, c.streaming || {}); return true; } }
    globalThis.shaka = { Player };
    globalThis.sp = new shaka.Player();
    globalThis.afterPlain = sp.cfg.streaming.bufferingGoal;
    sp.configure('streaming.bufferingGoal', 5); globalThis.afterString = sp.cfg.streaming.bufferingGoal;
    const Config = { GOAL_BUFFER_LENGTH: 30, MAX_GOAL_BUFFER_LENGTH: 60 };
    const Vhs = {}; for (const k of Object.keys(Config)) Object.defineProperty(Vhs, k, { get: () => Config[k], set: v => { Config[k] = v; } });
    globalThis.videojs = { Vhs, log: { warn() {} } };
    globalThis.vhsConfig = Config;
  `, w);
  assert.deepEqual({ ...w.dp.getSettings().streaming.buffer }, { bufferTimeAtTopQuality: 90, bufferTimeAtTopQualityLongForm: 180 });
  assert.equal(w.afterPlain, 90); assert.equal(w.afterString, 90);
  assert.deepEqual({ ...w.vhsConfig }, { GOAL_BUFFER_LENGTH: 60, MAX_GOAL_BUFFER_LENGTH: 120 });

  const off = goalsSandbox(8);
  off.document = undefined;
  vm.runInContext(`globalThis[Symbol.for('btr.universal-goals')].on = false;
    class Hls { constructor(c = {}) { this.config = { maxBufferLength: 30, ...c }; } }
    globalThis.Hls = Hls; globalThis.h = new globalThis.Hls();`, off);
  assert.equal(off.h.config.maxBufferLength, 30);
});

// ---- the read-ahead engine against a fake network -------------------------------------------
function fakeNet({ segBytes = 300000, delayMs = 15, fail = () => false } = {}) {
  const log = [];
  const content = new Map();
  const fetch = async (url, init) => {
    const range = init.headers.get('range');
    log.push({ url, range, credentials: init.credentials, hdr: init.headers.get('x-token') });
    await new Promise(r => setTimeout(r, delayMs));
    if (init.signal && init.signal.aborted) throw init.signal.reason;
    if (fail(url, range)) return new Response('', { status: 503 });
    let body = content.get(url);
    if (!body) { body = bytes(url.length * 7, url.includes('file') ? 64 * MIB : segBytes); content.set(url, body); }
    if (!range) return new Response(body, { status: 200, headers: { 'content-type': 'video/mp2t', 'content-length': String(body.byteLength) } });
    const m = /bytes=(\d+)-(\d+)/.exec(range);
    const a = Number(m[1]), b = Math.min(Number(m[2]), body.byteLength - 1);
    return new Response(body.slice(a, b + 1), { status: 206, headers: { 'content-type': 'video/mp4', 'content-length': String(b - a + 1), 'content-range': `bytes ${a}-${b}/${body.byteLength}` } });
  };
  return { fetch, log, content };
}
const settle = ms => new Promise(r => setTimeout(r, ms));
async function until(cond, ms = 3000) { for (let t = 0; t < ms && !cond(); t += 25) await settle(25); await settle(60); }
function playlist(base, n, dur = 4) {
  let t = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n';
  for (let i = 0; i < n; i += 1) t += `#EXTINF:${dur},\n${base}${i}.ts\n`;
  return t + '#EXT-X-ENDLIST\n';
}
function engine(net, extra) {
  const governor = core.createGovernor({ perHost: 6, global: 16, fixed: true });
  return RA.create({ nativeFetch: net.fetch, governor, core, stream: st, ...extra });
}
const hdrs = (o = {}) => new Headers(o);

test('engine: HLS segments ahead are fetched in parallel, mirrored, and served byte-identical', async () => {
  const net = fakeNet();
  const ra = engine(net);
  ra.observeManifest('https://cdn.example.com/v/low.m3u8', playlist('seg', 60));
  const tpl = { credentials: 'include', mode: 'cors', referrerPolicy: 'no-referrer' };
  assert.equal(ra.request({ url: 'https://cdn.example.com/v/seg0.ts', headers: hdrs({ 'X-Token': 'abc' }), template: tpl }), null);   // nothing held yet: the player fetches it
  for (let i = 0; i < 100 && ra.snapshot().prefetched < 8; i++) await settle(50);
  const pre = net.log.filter(e => /seg\d+\.ts/.test(e.url));
  // 90 s target at 4 s segments: 1..22 planned; at most 4 per track at a time, all mirrored.
  assert.ok(pre.length >= 8, String(pre.length));
  assert.ok(pre.every(e => e.credentials === 'include' && e.hdr === 'abc' && e.range === null));
  assert.equal(pre[0].url, 'https://cdn.example.com/v/seg1.ts');
  const hit = await ra.request({ url: 'https://cdn.example.com/v/seg1.ts', headers: hdrs(), template: tpl });
  assert.equal(hit.status, 200);
  assert.deepEqual(Buffer.from(hit.bytes), Buffer.from(net.content.get('https://cdn.example.com/v/seg1.ts')));
  assert.equal(new Headers(hit.headers).get('content-length'), String(hit.bytes.byteLength));
  assert.equal(hit.pace, 0);   // one rendition: served at once
  const snap = ra.snapshot();
  assert.ok(snap.hits >= 1 && snap.prefetched >= 8 && snap.cacheBytes > 0, JSON.stringify(snap));
  ra.setEnabled(false);
});

test('engine: rendition switch stops the old one (short tail kept); seek far away resets', async () => {
  const net = fakeNet({ delayMs: 5 });
  const ra = engine(net);
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=3000000\nhigh.m3u8\n';
  ra.observeManifest('https://c.example.com/m.m3u8', master);
  ra.observeManifest('https://c.example.com/low.m3u8', playlist('low', 100));
  ra.observeManifest('https://c.example.com/high.m3u8', playlist('high', 100));
  const tpl = { credentials: 'same-origin' };
  ra.request({ url: 'https://c.example.com/low0.ts', headers: hdrs(), template: tpl });
  const { store } = ra._debug;
  const held = prefix => store.keys().filter(k => k.includes(prefix)).length;
  await until(() => held('/low') >= 5);
  // A ladder of two: the first request on a rendition fetches about 28 s ahead (ramp), not 90.
  const first = held('/low');
  assert.ok(first >= 5 && first <= 9, String(first));
  ra.request({ url: 'https://c.example.com/high1.ts', headers: hdrs(), template: tpl });
  await until(() => held('/high') >= 5);
  assert.ok(held('/low') <= 2, `old rendition kept ${held('/low')}`);   // tail: low1, low2
  assert.ok(held('/high') >= 5, String(held('/high')));
  for (let k = 2; k <= 7; k += 1) ra.request({ url: `https://c.example.com/high${k}.ts`, headers: hdrs(), template: tpl });
  await until(() => held('/high') >= 18);
  assert.ok(held('/high') >= 18, `lead grows while the player stays: ${held('/high')}`);
  const before = net.log.length;
  ra.request({ url: 'https://c.example.com/high60.ts', headers: hdrs(), template: tpl });
  await settle(300);
  const keys = store.keys().filter(k => k.includes('/high')).map(k => Number(/high(\d+)/.exec(k)[1]));
  assert.ok(keys.every(i => i > 60), keys.join(','));
  assert.ok(net.log.slice(before).some(e => e.url.endsWith('high61.ts')));
  assert.ok(ra.snapshot().hitRate >= 0);
  ra.setEnabled(false);
});

test('engine: the store stays within its budget', async () => {
  const net = fakeNet({ segBytes: 3 * MIB, delayMs: 2 });
  const ra = engine(net, { budgetBytes: 20 * MIB });
  ra.observeManifest('https://c.example.com/v.m3u8', playlist('big', 200, 4));
  ra.request({ url: 'https://c.example.com/big0.ts', headers: hdrs(), template: {} });
  for (let k = 0; k < 20; k += 1) { await settle(20); ra.request({ url: 'https://c.example.com/big0.ts', headers: hdrs(), template: {} }); }
  await settle(200);
  assert.ok(ra._debug.store.size <= 20 * MIB, String(ra._debug.store.size));
  assert.ok(ra._debug.store.size >= 12 * MIB, String(ra._debug.store.size));
  ra.setEnabled(false);
});

test('engine: a plain file read by ranges is read ahead; later ranges are cut from memory', async () => {
  const net = fakeNet({ delayMs: 5 });
  const ra = engine(net);
  const url = 'https://c.example.com/file.mp4';
  const tpl = { credentials: 'omit' };
  assert.equal(ra.request({ url, headers: hdrs({ Range: `bytes=0-${MIB - 1}` }), template: tpl }), null);
  // The first chunk goes alone (its speed tells a shared link from per-connection limits), the
  // next ones follow. (The fake server spends a while making its 64 MiB file.)
  for (let t = 0; t < 100 && ra._debug.store.size < 2 * MIB; t += 1) await settle(50);
  const ranges = net.log.filter(e => e.url === url).map(e => e.range);
  assert.equal(ranges[0], `bytes=${MIB}-${2 * MIB - 1}`);
  // A request that does not line up with the chunks is answered across two of them.
  const hit = await ra.request({ url, headers: hdrs({ Range: `bytes=${MIB}-${2.5 * MIB - 1}` }), template: tpl });
  assert.equal(hit.status, 206);
  assert.equal(new Headers(hit.headers).get('content-range'), `bytes ${MIB}-${2.5 * MIB - 1}/${64 * MIB}`);
  assert.deepEqual(Buffer.from(hit.bytes), Buffer.from(net.content.get(url).subarray(MIB, 2.5 * MIB)));
  ra.setEnabled(false);
});

test('engine: a failing prefetch is not served; a stalled one the player waits for gives way', async () => {
  const net = fakeNet({ delayMs: 5, fail: u => u.endsWith('seg2.ts') });
  const ra = engine(net);
  ra.observeManifest('https://c.example.com/p.m3u8', playlist('seg', 30));
  ra.request({ url: 'https://c.example.com/seg0.ts', headers: hdrs(), template: {} });
  await settle(150);
  assert.equal(ra.request({ url: 'https://c.example.com/seg2.ts', headers: hdrs(), template: {} }), null);
  // A prefetch that hangs: the player's wait ends after the stall limit with null.
  let release;
  const hang = { fetch: (url, init) => new Promise((resolve, reject) => { release = resolve; init.signal.addEventListener('abort', () => reject(init.signal.reason)); }) };
  const ra2 = engine(hang);
  ra2.observeManifest('https://c.example.com/p.m3u8', playlist('seg', 30));
  ra2.request({ url: 'https://c.example.com/seg0.ts', headers: hdrs(), template: {} });
  await settle(20);
  const t0 = Date.now();
  const answer = await ra2.request({ url: 'https://c.example.com/seg1.ts', headers: hdrs(), template: {} });
  assert.equal(answer, null);
  assert.ok(Date.now() - t0 >= 2900, String(Date.now() - t0));
  assert.ok(typeof release === 'function');
  ra.setEnabled(false); ra2.setEnabled(false);
});

test('engine: segment lists from an MPD; several renditions: answers are paced', async () => {
  const net = fakeNet({ delayMs: 120 });
  const ra = engine(net);
  ra.observeManifest('https://www.example.com/watch/manifest.mpd', MPD_TEMPLATE.replace('PT0H0M10.0S', 'PT0H2M0S'));
  ra.request({ url: 'https://cdn.example.com/content/v720/seg-001.m4s', headers: hdrs(), template: {} });
  await settle(500);
  const hit = await ra.request({ url: 'https://cdn.example.com/content/v720/seg-002.m4s', headers: hdrs(), template: {} });
  assert.ok(hit && hit.status === 200);
  assert.ok(hit.pace > 0, String(hit.pace));
  ra.setEnabled(false);
});

test('engine: a live playlist refresh keeps the position and only fetches what it lists', async () => {
  const net = fakeNet({ delayMs: 5 });
  const ra = engine(net);
  const live = (first, n) => `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:${first}\n` + Array.from({ length: n }, (_, k) => `#EXTINF:2,\nlive${first + k}.ts\n`).join('');
  ra.observeManifest('https://c.example.com/live.m3u8', live(100, 6));
  ra.request({ url: 'https://c.example.com/live102.ts', headers: hdrs(), template: {} });
  await settle(120);
  const asked = () => net.log.map(e => Number(/live(\d+)/.exec(e.url)[1]));
  assert.deepEqual(asked().sort(), [103, 104, 105]);
  ra.observeManifest('https://c.example.com/live.m3u8', live(103, 6));   // the window slid: 103..108
  await settle(120);
  assert.deepEqual(asked().sort(), [103, 104, 105, 106, 107, 108]);
  const hit = await ra.request({ url: 'https://c.example.com/live103.ts', headers: hdrs(), template: {} });
  assert.ok(hit && hit.status === 200);
  ra.setEnabled(false);
});

test('engine: navigating a video SPA bounds old manifests and URLs, switching off drops every active source', () => {
  const ra = engine({fetch: async () => { throw new Error('unexpected fetch'); }});
  for (let i = 0; i < 128; i++) {
    ra.observeManifest('https://a.example/v' + i + '.m3u8', playlist('p' + i + '-', 12));
    ra.request({url: 'https://a.example/movie' + i + '.mp4', headers: hdrs({Range: 'bytes=0-10'}), template: {}});
  }
  const {tracks, segIndex, files, active, jobs} = ra._debug;
  assert.equal(tracks.size, 32);
  assert.equal(segIndex.size, 32 * 12);
  assert.equal(files.size, 32);
  assert.ok([...tracks.keys()].some(k => k.endsWith('v127.m3u8')));
  assert.ok(![...segIndex.keys()].some(k => k.includes('/p0-')));
  ra.request({url: 'https://a.example/p127-11.ts', headers: hdrs(), template: {}});
  assert.equal(active.size, 1);
  ra.setEnabled(false);
  for (const map of [tracks, segIndex, files, active, jobs]) assert.equal(map.size, 0);
});

test('oversized bodies with or without a declared length stop before they enter the cache', async () => {
  for (const declared of [true, false]) {
    let passes = 0, stopped = 0;
    const ra = engine({fetch: async (_url, opt) => {
      opt.signal.addEventListener('abort', () => { stopped++; });
      return {
        status: 200,
        headers: hdrs(declared ? {'content-length': String(4 * MIB)} : {}),
        body: {getReader: () => ({read: async () => ++passes > 5 ? {done: true} : {value: new Uint8Array(MIB)}})}
      };
    }}, {budgetBytes: 3 * MIB});
    ra.observeManifest('https://c.example.com/v.m3u8', playlist('oversize', 2));
    ra.request({url: 'https://c.example.com/oversize0.ts', headers: hdrs(), template: {}});
    await until(() => ra._debug.jobs.size === 0);
    assert.equal(stopped, 1);
    assert.equal(passes, declared ? 0 : 4);
    assert.equal(ra.snapshot().cacheBytes, 0);
    assert.equal(ra.request({url: 'https://c.example.com/oversize1.ts', headers: hdrs(), template: {}}), null);
    ra.setEnabled(false);
  }
});
