'use strict';
// The playback kernel's 2.9.0 guards: where it is injected, how often it reports, when it gives
// up retrying, the 预缓冲时长 setting, the codec choice and the played part of the buffer.
// Everything runs the shipped source in a vm context with stubs; nothing touches the network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, 'src', file), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const CHANNEL = '__BILI_RANGE_ACCELERATOR_V1__';

/* ---------- manifest ---------- */

// Chrome match patterns for one scheme and host: "*" in the path matches any run of characters.
function matches(pattern, url) {
  const source = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${source}$`).test(url);
}
const injected = url => manifest.content_scripts.filter(entry =>
  entry.matches.some(pattern => matches(pattern, url)) && !(entry.exclude_matches || []).some(pattern => matches(pattern, url)));
const mainFiles = url => injected(url).filter(entry => entry.world === 'MAIN' && entry.run_at === 'document_start').flatMap(entry => entry.js);
const KERNEL = ['src/page-hook.js', 'src/native-mse-player.js', 'src/native-range-transport.js', 'src/idm-downloader.js', 'src/flow-policy.js', 'src/sidx.js', 'src/stats-panel.js', 'src/runtime-notices.js'];

test('the playback kernel is injected on player routes only, with or without a language prefix', () => {
  for (const url of [
    'https://www.bilibili.com/video/BV1SVkHzwEPF', 'https://www.bilibili.com/video/BV1SVkHzwEPF/?p=2', 'https://www.bilibili.com/zh-Hans/video/BV1SVkHzwEPF/',
    'https://www.bilibili.com/video/av170001', 'https://www.bilibili.com/bangumi/play/ep123', 'https://www.bilibili.com/en/bangumi/play/ss456',
    'https://www.bilibili.com/list/watchlater?bvid=BV1SVkHzwEPF', 'https://www.bilibili.com/zh-Hant/list/ml123?bvid=BV1SVkHzwEPF',
    'https://www.bilibili.com/medialist/play/ml123', 'https://m.bilibili.com/video/BV1SVkHzwEPF', 'https://m.bilibili.com/zh-Hans/bangumi/play/ep1'
  ]) {
    const files = mainFiles(url);
    for (const file of KERNEL) assert(files.includes(file), `${file} on ${url}`);
    assert.equal(new Set(files).size, files.length, `no file twice on ${url}`);
    // Everything the kernel needs comes before it, in one entry.
    const entry = injected(url).find(item => item.js.includes('src/page-hook.js'));
    assert.equal(entry.js.at(-1), 'src/page-hook.js');
    for (const need of ['src/bilibili-site.js', 'src/range-core.js', 'src/cdn-resolver.js', 'src/settings-panel.js', 'src/hydration-signal.js']) assert(entry.js.includes(need), need);
  }
});

test('pages without a player get the light group: no fetch, XHR, Storage or history hooks', () => {
  for (const url of [
    'https://www.bilibili.com/', 'https://www.bilibili.com/zh-Hans', 'https://www.bilibili.com/?spm_id_from=333.1007', 'https://www.bilibili.com/v/popular/all',
    'https://www.bilibili.com/read/cv1', 'https://www.bilibili.com/history', 'https://www.bilibili.com/festival/2025bnj?bvid=BV1SVkHzwEPF',
    'https://m.bilibili.com/', 'https://m.bilibili.com/space/1'
  ]) {
    const files = mainFiles(url);
    for (const file of KERNEL) assert(!files.includes(file), `${file} on ${url}`);
    // The homepage waits for the hydration mark; the quick panel opens the settings panel.
    assert.deepEqual(files, ['src/hydration-signal.js', 'src/range-core.js', 'src/cdn-resolver.js', 'src/diagnostics-core.js', 'src/settings-panel.js'], url);
  }
  const kernel = manifest.content_scripts.find(entry => entry.js.includes('src/page-hook.js'));
  const light = manifest.content_scripts.find(entry => entry.js.includes('src/hydration-signal.js') && !entry.js.includes('src/page-hook.js'));
  assert.deepEqual(light.exclude_matches, kernel.matches, 'the two groups are exact complements');
  assert.equal(manifest.content_scripts.filter(entry => entry.js.includes('src/page-hook.js')).length, 1);
  assert.deepEqual(manifest.permissions, ['storage']);
});

test('the live site: frames get the live module only, the settings panel stays in the top frame, replay only on /web-cut', () => {
  const entries = url => injected(url).filter(entry => entry.world === 'MAIN' && entry.run_at === 'document_start');
  const frames = url => entries(url).filter(entry => entry.all_frames).flatMap(entry => entry.js);
  const top = url => entries(url).flatMap(entry => entry.js);
  assert.deepEqual(frames('https://live.bilibili.com/1234'), ['src/range-core.js', 'src/live-core.js', 'src/live-hook.js']);
  assert.deepEqual(frames('https://live.bilibili.com/blanc/1234?liteVersion=true'), ['src/range-core.js', 'src/live-core.js', 'src/live-hook.js']);
  assert.deepEqual(frames('https://live.bilibili.com/web-cut/quick-publish.html'), ['src/range-core.js', 'src/live-core.js', 'src/replay-hook.js']);
  assert.deepEqual(frames('https://live.bilibili.com/web-cut'), ['src/range-core.js', 'src/live-core.js', 'src/replay-hook.js']);
  for (const url of ['https://live.bilibili.com/1234', 'https://live.bilibili.com/web-cut/quick-publish.html']) {
    const files = top(url);
    for (const file of ['src/cdn-resolver.js', 'src/diagnostics-core.js', 'src/settings-panel.js']) assert.equal(files.filter(item => item === file).length, 1, file);
    assert(!files.includes('src/page-hook.js') && !files.includes('src/runtime-notices.js'));
  }
  // range-core is listed for the frames and for the top frame; running twice keeps one object.
  const context = vm.createContext({URL, console});
  vm.runInContext(read('range-core.js'), context);
  const first = context.__BILI_RANGE_CORE__;
  vm.runInContext(read('range-core.js'), context);
  assert.equal(context.__BILI_RANGE_CORE__, first);
});

/* ---------- 预缓冲时长 ---------- */

function coreContext() {
  const context = vm.createContext({URL, console});
  for (const file of ['range-core.js', 'flow-policy.js']) vm.runInContext(read(file), context);
  return context;
}

test('预缓冲时长: 自动 follows the viewing policy, a length picked by hand is used as it is', () => {
  const normalize = coreContext().__BILI_RANGE_CORE__.normalizeSettings;
  const pick = input => { const settings = normalize(input); return [settings.bufferAheadAuto, settings.bufferAheadSeconds]; };
  assert.deepEqual(pick({}), [true, 35]);
  assert.deepEqual(pick({bufferAheadAuto: true, bufferAheadSeconds: 180}), [true, 35]);
  for (const seconds of [30, 45, 90, 180]) assert.deepEqual(pick({bufferAheadAuto: false, bufferAheadSeconds: seconds}), [false, seconds]);
  assert.deepEqual(pick({bufferAheadAuto: false, bufferAheadSeconds: 7}), [false, 45]);
  // The policy keeps everything else it sets.
  const chosen = normalize({bufferAheadAuto: false, bufferAheadSeconds: 180, strategy: 'economy'});
  assert.equal(chosen.bufferAheadSeconds, 180);
  assert.equal(chosen.autoThreadCap, 4);
  // 自动 without the viewing policy is the old default, whatever length was stored before.
  assert.deepEqual(pick({smartPolicy: false}), [true, 45]);
  assert.deepEqual(pick({smartPolicy: false, bufferAheadAuto: true, bufferAheadSeconds: 90}), [true, 45]);
  assert.deepEqual(pick({smartPolicy: false, bufferAheadAuto: false, bufferAheadSeconds: 90}), [false, 90]);
});

test('预缓冲时长: settings saved before 自动 existed keep a length that was picked by hand', () => {
  const normalize = coreContext().__BILI_RANGE_CORE__.normalizeSettings;
  // 45 was the default every installation had stored: it becomes 自动.
  assert.equal(normalize({bufferAheadSeconds: 45}).bufferAheadAuto, true);
  for (const seconds of [30, 90, 180]) {
    const settings = normalize({bufferAheadSeconds: seconds});
    assert.deepEqual([settings.bufferAheadAuto, settings.bufferAheadSeconds], [false, seconds]);
  }
});

/* ---------- codec choice and the played part of the buffer ---------- */

// decodingInfo answers from `answers` (codec prefix -> powerEfficient), on the next microtask.
function playerContext(answers) {
  const asked = [];
  class Source extends EventTarget { static isTypeSupported(mime) { return !mime.includes('unsupported'); } }
  class LocalStorage { constructor() { this.items = new Map(); } getItem(key) { return this.items.has(key) ? this.items.get(key) : null; } setItem(key, value) { this.items.set(key, String(value)); } removeItem(key) { this.items.delete(key); } }
  const navigator = answers ? {mediaCapabilities: {decodingInfo(config) {
    asked.push(config);
    const codec = /codecs="([a-z0-9]+)/i.exec(config.video.contentType)?.[1] || '';
    if (!(codec in answers)) return Promise.reject(new TypeError('unknown codec'));
    return Promise.resolve(answers[codec] === null ? {supported: false, smooth: false, powerEfficient: false} : {supported: true, smooth: true, powerEfficient: answers[codec]});
  }}} : {};
  const context = vm.createContext({console, URL, MediaSource: Source, Storage: LocalStorage, localStorage: new LocalStorage(), sessionStorage: new LocalStorage(), navigator,
    document: {querySelector: () => null}, setTimeout, clearTimeout, performance, DOMException,
    __BILI_RANGE_CORE__: {}, __BILI_SIDX__: {}, __BILI_CDN_RESOLVER_FACTORY__: {}, __BILI_IDM_DOWNLOADER_FACTORY__: {}});
  vm.runInContext(read('native-mse-player.js'), context);
  return {factory: context.__BILI_NATIVE_MSE_PLAYER_FACTORY__, asked};
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const video = (id, codecs, width, height, bandwidth, frameRate = '30') => ({id, codecs, width, height, bandwidth, frameRate, mimeType: 'video/mp4'});
const playinfo = (...videos) => ({data: {quality: videos[0].id, dash: {video: videos, audio: [{id: 30280, codecs: 'mp4a.40.2', bandwidth: 128000}]}}});
const FOUR_K = playinfo(
  video(120, 'avc1.640034', 3840, 2160, 18000000), video(120, 'hev1.1.6.L153.90', 3840, 2160, 9000000), video(120, 'av01.0.12M.08.0.110.01.01.01.0', 3840, 2160, 7000000),
  video(80, 'avc1.640032', 1920, 1080, 3000000), video(80, 'hev1.1.6.L120.90', 1920, 1080, 1500000), video(80, 'av01.0.08M.08.0.110.01.01.01.0', 1920, 1080, 1200000));
const family = representation => ({av01: 'av1', hev1: 'hevc', hvc1: 'hevc', avc1: 'avc'})[representation.codecs.slice(0, 4)];

test('默认 prefers a codec the machine decodes in hardware: no AV1 in software at 4K', async () => {
  // An M2: HEVC and AVC in hardware, AV1 in software.
  const {factory, asked} = playerContext({av01: false, hev1: true, hvc1: true, avc1: true});
  await settle();
  assert(asked.length >= 16, 'the samples are asked when the file loads');
  assert(asked.every(config => config.type === 'media-source' && config.video.width > 0 && config.video.framerate > 0));
  const efficient = factory.decodeEfficiency();
  const selection = factory.selectRepresentations(FOUR_K, 120, '', 0, 0, 0, efficient);
  assert.equal(family(selection.preferred), 'hevc');
  assert.deepEqual(Array.from(selection.videos, family), ['hevc', 'hevc']);
  assert.equal(efficient(selection.preferred), true);
  // A codec picked in Bilibili's 播放策略 menu is the viewer's, whatever it costs.
  assert.equal(family(factory.selectRepresentations(FOUR_K, 120, 'av1', 0, 0, 0, efficient).preferred), 'av1');
  assert.equal(family(factory.selectRepresentations(FOUR_K, 120, 'avc', 0, 0, 0, efficient).preferred), 'avc');
  // A quality without the picked codec falls back to the hardware order.
  const noAv1 = playinfo(video(80, 'avc1.640032', 1920, 1080, 3000000), video(80, 'hev1.1.6.L120.90', 1920, 1080, 1500000));
  assert.equal(family(factory.selectRepresentations(noAv1, 80, 'av1', 0, 0, 0, efficient).preferred), 'hevc');
});

test('默认 keeps AV1 > HEVC > AVC where the browser has not answered, and where every codec is in hardware or none is', async () => {
  const unknown = playerContext(null).factory;
  assert.equal(family(unknown.selectRepresentations(FOUR_K, 120, '', 0, 0, 0, unknown.decodeEfficiency()).preferred), 'av1');
  assert.equal(family(unknown.selectRepresentations(FOUR_K, 120).preferred), 'av1', 'without the argument, as before');
  assert.equal(unknown.codecPriority(FOUR_K.data.dash.video[0], 'avc') > unknown.codecPriority(FOUR_K.data.dash.video[2], 'avc'), true);

  // Chosen before the answers arrive: the plain order, and that player keeps it.
  const late = playerContext({av01: false, hev1: true, hvc1: true, avc1: true});
  const early = late.factory.decodeEfficiency();
  await settle();
  assert.equal(family(late.factory.selectRepresentations(FOUR_K, 120, '', 0, 0, 0, early).preferred), 'av1');
  assert.equal(early(FOUR_K.data.dash.video[2]), undefined);

  for (const answers of [{av01: true, hev1: true, hvc1: true, avc1: true}, {av01: false, hev1: false, hvc1: false, avc1: false}]) {
    const {factory} = playerContext(answers);
    await settle();
    assert.equal(family(factory.selectRepresentations(FOUR_K, 120, '', 0, 0, 0, factory.decodeEfficiency()).preferred), 'av1');
  }
  // Only AVC in hardware (an old graphics chip): AVC, although it comes last otherwise.
  const old = playerContext({av01: false, hev1: false, hvc1: false, avc1: true});
  await settle();
  assert.equal(family(old.factory.selectRepresentations(FOUR_K, 80, '', 0, 0, 0, old.factory.decodeEfficiency()).preferred), 'avc');
});

test('the answer for a real stream replaces the sample of its size, and each stream is asked once', async () => {
  const answers = {av01: false, hev1: true, hvc1: true, avc1: true};
  const {factory, asked} = playerContext(answers);
  await settle();
  const samples = asked.length;
  // This machine's HEVC decoder turns out not to take the real 4K stream.
  answers.hev1 = false;
  factory.warmDecodeInfo(FOUR_K);
  factory.warmDecodeInfo(FOUR_K);
  await settle();
  assert.equal(asked.length, samples + 6);
  const efficient = factory.decodeEfficiency();
  assert.equal(efficient(FOUR_K.data.dash.video[1]), false);
  assert.equal(family(factory.selectRepresentations(FOUR_K, 120, '', 0, 0, 0, efficient).preferred), 'avc');
  // A stream the browser does not play at all leaves the sample's answer in place.
  const other = playerContext({av01: null, hev1: true, hvc1: true, avc1: true});
  await settle();
  assert.equal(other.factory.decodeEfficiency()(FOUR_K.data.dash.video[2]), undefined);
  // A portrait 1080p video is in the 1080p tier, 60 frames apart from 30.
  const portrait = playerContext({av01: false, hev1: true, hvc1: true, avc1: true});
  await settle();
  assert.equal(portrait.factory.decodeEfficiency()(video(80, 'av01.0.08M.08', 1080, 1920, 1, '60')), false);
});

test('the played part of the buffer follows the memory budget and the bitrate', () => {
  const {backBufferSeconds} = playerContext(null).factory;
  const mbps = value => value * 1000000 / 8;
  // 1080p keeps the thirty seconds it always kept.
  assert.equal(backBufferSeconds({memoryBudgetMB: 64}, mbps(3)), 30);
  // 4K at 20 Mbit/s: thirty seconds would be 75 MB, more than the whole budget.
  assert.equal(backBufferSeconds({memoryBudgetMB: 64}, mbps(20)), 10);
  assert.equal(backBufferSeconds({memoryBudgetMB: 64}, mbps(8)), 16);
  assert.equal(backBufferSeconds({memoryBudgetMB: 128}, mbps(8)), 30);
  assert.equal(backBufferSeconds({memoryBudgetMB: 32}, mbps(8)), 10);
  for (const [budget, rate] of [[32, 1], [64, 6], [96, 12], [128, 40]]) {
    const seconds = backBufferSeconds({memoryBudgetMB: budget}, mbps(rate));
    assert(seconds >= 10 && seconds <= 30);
    assert(seconds === 10 || seconds * mbps(rate) <= budget * 1024 * 1024 * 0.25);
  }
  // The viewing policy switched off, or a bitrate that is not known: as before.
  assert.equal(backBufferSeconds({smartPolicy: false, memoryBudgetMB: 32}, mbps(40)), 30);
  assert.equal(backBufferSeconds({memoryBudgetMB: 64}, 0), 30);
});

/* ---------- a clock the tests move by hand ---------- */

function fakeClock(start = 1700000000000) {
  let now = start, sequence = 0;
  const timers = new Map();
  const add = (fn, delay, every) => { const id = ++sequence; timers.set(id, {at: now + Math.max(0, Number(delay) || 0), fn, every}); return id; };
  const flush = async () => { for (let index = 0; index < 8; index += 1) await new Promise(resolve => setImmediate(resolve)); };
  class FakeDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  return {
    Date: FakeDate,
    performance: {now: () => now - start, timeOrigin: start},
    setTimeout: (fn, delay) => add(fn, delay, 0),
    setInterval: (fn, delay) => add(fn, delay, Math.max(1, Number(delay) || 1)),
    clearTimeout: id => { timers.delete(id); },
    clearInterval: id => { timers.delete(id); },
    now: () => now,
    // Runs every timer that falls due, in order, letting promises settle after each.
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, timer] of timers) if (timer.at <= end && (!next || timer.at < next.timer.at)) next = {id, timer};
        if (!next) break;
        now = Math.max(now, next.timer.at);
        if (next.timer.every) next.timer.at = now + next.timer.every; else timers.delete(next.id);
        next.timer.fn();
        await flush();
      }
      now = end;
      await flush();
    }
  };
}

/* ---------- bridge.js ---------- */

function bridgeContext(stored = {}) {
  const clock = fakeClock();
  const sent = [], writes = [], posted = [];
  let onMessage = null;
  const window = {top: null, postMessage(data) { posted.push(data); }, addEventListener(type, handler) { if (type === 'message') onMessage = handler; }};
  window.top = window;
  const chrome = {
    storage: {
      sync: {get(_keys, callback) { callback({...stored}); }, set(values) { writes.push(values); return Promise.resolve(); }, remove() { return Promise.resolve(); }},
      onChanged: {addListener() {}}
    },
    runtime: {sendMessage(message) { sent.push(message); return Promise.resolve(); }}
  };
  const context = vm.createContext({console, chrome, window, document: {getElementById: () => null, addEventListener() {}}, location: {href: 'https://www.bilibili.com/video/BV1fixture0001'},
    Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout});
  vm.runInContext(read('bridge.js'), context);
  const send = (type, payload) => onMessage({source: window, data: {channel: CHANNEL, type, payload}});
  return {clock, sent, writes, posted, send};
}

test('bridge: new installations and old settings get 预缓冲时长「自动」; a hand-picked length is kept', () => {
  const fresh = bridgeContext({});
  assert.equal(fresh.writes[0].bufferAheadAuto, true);
  assert.equal(fresh.writes[0].bufferAheadSeconds, 45);
  assert.equal(fresh.posted.at(-1).payload.bufferAheadAuto, true);
  const old = bridgeContext({bufferAheadSeconds: 45, enabled: true});
  assert.equal(old.writes[0].bufferAheadAuto, true);
  assert(!('bufferAheadSeconds' in old.writes[0]), 'an unchanged value is not written again');
  const picked = bridgeContext({bufferAheadSeconds: 180});
  assert.equal(picked.writes[0].bufferAheadAuto, false);
  assert.deepEqual([picked.posted.at(-1).payload.bufferAheadAuto, picked.posted.at(-1).payload.bufferAheadSeconds], [false, 180]);
  // The page's choice goes to storage as it is.
  picked.send('settings-update', {bufferAheadAuto: true});
  return picked.clock.advance(300).then(() => assert.deepEqual({...picked.writes.at(-1)}, {bufferAheadAuto: true}));
});

test('bridge: the badge follows the thread count at most once a second', async () => {
  const bridge = bridgeContext({});
  await bridge.clock.advance(1500);
  const before = bridge.sent.length;
  // Eight stats a second for ten seconds, a different count every time.
  for (let tick = 0; tick < 80; tick += 1) {
    bridge.send('stats', {activeThreads: 1 + tick % 13, playerState: 'ready'});
    await bridge.clock.advance(125);
  }
  const badges = bridge.sent.slice(before).filter(message => message.type === 'setThreadBadge');
  assert(badges.length >= 8 && badges.length <= 11, `${badges.length} badge messages in ten seconds`);
  // The count that stays is the one shown.
  bridge.send('stats', {activeThreads: 5, playerState: 'ready'});
  await bridge.clock.advance(2000);
  assert.equal(bridge.sent.at(-1).activeThreads, 5);
  const settled = bridge.sent.length;
  for (let tick = 0; tick < 20; tick += 1) { bridge.send('stats', {activeThreads: 5, playerState: 'ready'}); await bridge.clock.advance(1000); }
  assert.equal(bridge.sent.length, settled, 'an unchanged count sends nothing');
  // The counters alone are enough: no thread list is needed.
  bridge.send('stats', {activeThreads: 2});
  await bridge.clock.advance(1100);
  assert.equal(bridge.sent.at(-1).activeThreads, 2);
});

test('bridge: a page cannot use up the storage quota with settings-update', async () => {
  const bridge = bridgeContext({});
  const initial = bridge.writes.length;
  // A script on the page sends a different value every 300 ms for three minutes.
  for (let tick = 0; tick < 600; tick += 1) {
    bridge.send('settings-update', {concurrency: [4, 8, 16, 32][tick % 4]});
    await bridge.clock.advance(300);
  }
  const writes = bridge.writes.length - initial;
  assert(writes <= 20 * 3 + 1, `${writes} writes in three minutes`);
  assert(writes >= 20, 'ordinary changes still get through');
  // What was held back is not lost: the last value arrives once the minute has passed.
  bridge.send('settings-update', {concurrency: 64});
  await bridge.clock.advance(61000);
  assert.equal(bridge.writes.at(-1).concurrency, 64);
  // A person changing a few settings is never delayed.
  const calm = bridgeContext({});
  for (const update of [{mode: 'overseas'}, {takeover: 'compat'}, {enabled: false}]) {
    const count = calm.writes.length;
    calm.send('settings-update', update);
    await calm.clock.advance(300);
    assert.equal(calm.writes.length, count + 1);
  }
  // Values are still normalised, and keys the extension does not know are dropped.
  calm.send('settings-update', {concurrency: 7, homeTheme: 'evil'});
  await calm.clock.advance(300);
  assert.deepEqual({...calm.writes.at(-1)}, {concurrency: 8});
});

/* ---------- page-hook.js ---------- */

const BVID = 'BV1fixture001';
const dashInfo = deadline => ({code: 0, data: {dash: {duration: 600,
  video: [{id: 80, codecs: 'avc1.640032', baseUrl: `https://upos-sz-mirrorcos.bilivideo.com/v.m4s?deadline=${deadline}`}],
  audio: [{id: 30280, codecs: 'mp4a.40.2', baseUrl: `https://upos-sz-mirrorcos.bilivideo.com/a.m4s?deadline=${deadline}`}]}}});

// page-hook.js against a stub player factory, a stub page and the clock above.
// options.embedded: the page carries its own playinfo. options.fetch(url): the API's answer.
function pageHook(options = {}) {
  const clock = fakeClock();
  const players = [], requests = [], stats = [];
  const listeners = {message: [], popstate: []};
  const documentListeners = {};
  const element = {isConnected: true, paused: false, currentTime: 0, currentSrc: ''};
  const container = {isConnected: true, clientWidth: 640, dataset: {}, querySelector: selector => (selector === 'video' ? element : selector === '.bpx-player-ctrl-btn' ? {} : null)};
  const document = {
    visibilityState: 'visible', scripts: [], head: null, documentElement: null, body: null,
    addEventListener(type, handler) { (documentListeners[type] ||= []).push(handler); },
    querySelector: selector => (/ video/.test(selector) ? element : /bpx-player-container|bilibili-player/.test(selector) ? container : null),
    querySelectorAll: () => [], getElementById: () => null
  };
  const sandbox = {
    console, URL, URLSearchParams, AbortController, DOMException, Response, queueMicrotask, WeakSet, WeakMap,
    Date: clock.Date, performance: clock.performance, setTimeout: clock.setTimeout, setInterval: clock.setInterval, clearTimeout: clock.clearTimeout, clearInterval: clock.clearInterval,
    MutationObserver: class { observe() {} disconnect() {} },
    Element: class {}, HTMLElement: class {}, HTMLInputElement: class {},
    location: {hostname: 'www.bilibili.com', pathname: `/video/${BVID}/`, search: '', href: `https://www.bilibili.com/video/${BVID}/`, origin: 'https://www.bilibili.com'},
    history: {pushState() {}, replaceState() {}},
    document,
    fetch: async input => {
      const url = String(input);
      requests.push({url, at: clock.now()});
      return options.fetch ? options.fetch(url) : new Response('{}', {status: 500});
    },
    __BILI_NATIVE_MSE_PLAYER_FACTORY__: {
      warmDecodeInfo() {},
      createNativePlayer(created) {
        const player = {
          options: created, video: element, destroyed: null, updates: [], playing: true,
          destroy(how) { player.destroyed = how; }, getDebug: () => ({timeline: []}), wantsToPlay: () => player.playing, playbackPosition: () => 12,
          applySettings() {}, updatePlayinfo: async info => { player.updates.push(info); }
        };
        if (options.deadline) player.urlDeadlineSeconds = () => options.deadline(clock.now(), player);
        players.push(player);
        return player;
      }
    }
  };
  if (options.embedded) {
    sandbox.__INITIAL_STATE__ = {videoData: {bvid: BVID, aid: 7, cid: 101, pages: [{cid: 101}]}};
    sandbox.__playinfo__ = dashInfo(Math.round(clock.now() / 1000) + 7200);
  }
  const context = vm.createContext(sandbox);
  const self = vm.runInContext('globalThis', context);
  const deliver = data => { for (const handler of listeners.message) handler({source: self, data}); };
  sandbox.addEventListener = (type, handler) => { (listeners[type] ||= []).push(handler); };
  sandbox.postMessage = data => { if (data?.type === 'stats') stats.push({at: clock.now(), payload: data.payload}); else deliver(data); };
  for (const file of ['range-core.js', 'flow-policy.js', 'page-hook.js']) vm.runInContext(read(file), context, {filename: file});
  const send = (type, payload) => deliver({channel: CHANNEL, type, payload});
  const debug = sandbox.__biliThreadRipperDebug;
  return {clock, players, requests, stats, send, debug, document, element,
    pageFetch: url => sandbox.fetch(url),
    fire(type) { for (const handler of documentListeners[type] || []) handler({}); },
    report: () => JSON.parse(debug.report()),
    async start() {
      send('settings', {enabled: true, mode: 'mainland'});
      await clock.advance(1200);
      // A first segment: the slow-start guard has nothing to say about these takeovers.
      players.at(-1)?.options.onSegment({kind: 'video', bytes: 1024, pieces: 1});
    }};
}

test('page-hook: stats go out once a second, counters only; get-stats is answered at once and in full', async () => {
  const page = pageHook({embedded: true});
  await page.start();
  assert.equal(page.players.length, 1);
  const {onTransfer} = page.players[0].options;
  await page.clock.advance(2000);
  page.stats.length = 0;
  // Twelve threads reporting bytes every 40 ms for ten seconds.
  const ids = Array.from({length: 12}, () => onTransfer({phase: 'start', url: 'https://upos-sz-mirrorcos.bilivideo.com/v.m4s', kind: 'video', totalBytes: 4000000}));
  for (let tick = 0; tick < 250; tick += 1) {
    for (const id of ids) onTransfer({phase: 'progress', id, bytes: 16000});
    await page.clock.advance(40);
  }
  assert(page.stats.length >= 9 && page.stats.length <= 11, `${page.stats.length} messages in ten seconds`);
  for (const message of page.stats) {
    assert(!('threadSpeeds' in message.payload) && !('cdnHosts' in message.payload));
    assert.equal(message.payload.activeThreads, 12);
    assert(message.payload.totalSpeedBps > 0);
    assert(JSON.stringify(message.payload).length < 700);
  }
  // What the popup, the badge and the error notice read is all there.
  for (const key of ['activeThreads', 'totalSpeedBps', 'bufferedAhead', 'quality', 'playerState', 'lastError', 'takeoverError', 'version', 'mode']) assert(key in page.stats.at(-1).payload, key);
  const before = page.stats.length;
  page.send('get-stats');
  assert.equal(page.stats.length, before + 1);
  assert.equal(page.stats.at(-1).payload.threadSpeeds.length, 12);
  assert(Array.isArray(page.stats.at(-1).payload.cdnHosts));
  assert.equal(page.debug.getStats().threadSpeeds.length, 12);
  // The last transfer ending is reported, so the badge does not stay at twelve.
  for (const id of ids) onTransfer({phase: 'done', id});
  await page.clock.advance(1100);
  assert.equal(page.stats.at(-1).payload.activeThreads, 0);
  // A change of state does not wait for the second to pass.
  const count = page.stats.length;
  page.players[0].options.onFatal(new Error('boom'));
  assert(page.stats.length > count);
  assert.equal(page.stats.at(-1).payload.playerState, 'error');
});

test('page-hook: a playlist request that keeps failing is given up after six tries', async () => {
  const page = pageHook({fetch: () => new Response('{}', {status: 412})});
  page.send('settings', {enabled: true});
  await page.clock.advance(10 * 60 * 1000);
  assert.equal(page.requests.length, 6);
  assert(page.requests.at(-1).at - page.requests[0].at < 60000, 'the tries take under a minute');
  assert.equal(page.players.length, 0);
  let report = page.report();
  assert.equal(report.state, 'native-fallback');
  assert(report.page.some(event => event.what === 'playinfo given up'));
  const shown = page.stats.at(-1).payload.takeoverError;
  assert.equal(shown.stage, 'playinfo');
  assert.match(shown.message, /412/);
  // Nothing more for the rest of the hour.
  await page.clock.advance(20 * 60 * 1000);
  assert.equal(page.requests.length, 6);
  // 重新接管 starts a new round.
  page.send('retry-takeover');
  await page.clock.advance(10 * 60 * 1000);
  assert.equal(page.requests.length, 12);
});

test('page-hook: after giving up, the playlist of Bilibili\'s own request still starts the takeover', async () => {
  let fail = true;
  const answer = url => (fail ? new Response('{}', {status: 412})
    : new Response(JSON.stringify(/web-interface\/view/.test(url) ? {code: 0, data: {bvid: BVID, aid: 7, cid: 101, pages: [{cid: 101}]}} : dashInfo(1900000000))));
  const page = pageHook({fetch: answer});
  page.send('settings', {enabled: true});
  await page.clock.advance(5 * 60 * 1000);
  assert.equal(page.report().state, 'native-fallback');
  // The page's own player asks for the playlist through the hooked fetch.
  fail = false;
  await page.pageFetch(`https://api.bilibili.com/x/player/wbi/playurl?bvid=${BVID}&cid=101&qn=80`);
  // The response body is read on real I/O turns, not on the test clock.
  await new Promise(resolve => setImmediate(resolve));
  await page.clock.advance(500);
  assert.equal(page.players.length, 1);
  assert.equal(page.report().actualTakeover, 'full');
});

test('page-hook: Bilibili replacing the source three times within a minute hands the video back', async () => {
  const page = pageHook({embedded: true});
  await page.start();
  for (let round = 1; round <= 2; round += 1) {
    page.players.at(-1).options.onNativeSourceChange();
    await page.clock.advance(5000);
    assert.equal(page.players.length, round + 1, 'taken over again');
    page.players.at(-1).options.onSegment({kind: 'video', bytes: 1024, pieces: 1});
  }
  page.players.at(-1).options.onNativeSourceChange();
  await page.clock.advance(60000);
  assert.equal(page.players.length, 3, 'no fourth takeover');
  assert.deepEqual({...page.players.at(-1).destroyed, handBack: undefined}, {resumeNative: false, handBack: undefined}, 'its new source is left in place');
  let report = page.report();
  assert.equal(report.state, 'native-fallback');
  assert.equal(report.actualTakeover, 'native');
  assert(report.page.some(event => event.what === 'retake loop'));
  assert.equal(page.stats.at(-1).payload.takeoverError.stage, 'source-loop');
  await page.clock.advance(10 * 60 * 1000);
  assert.equal(page.players.length, 3);
  // 重新接管 takes it over again, with a clean count.
  page.send('retry-takeover');
  await page.clock.advance(3000);
  assert.equal(page.players.length, 4);
  assert.equal(page.report().actualTakeover, 'full');
});

test('page-hook: source changes spread over more than a minute are followed as before', async () => {
  const page = pageHook({embedded: true});
  await page.start();
  for (let round = 1; round <= 6; round += 1) {
    await page.clock.advance(31000);
    page.players.at(-1).options.onNativeSourceChange();
    await page.clock.advance(3000);
    assert.equal(page.players.length, round + 1);
    page.players.at(-1).options.onSegment({kind: 'video', bytes: 1024, pieces: 1});
  }
  assert.equal(page.report().actualTakeover, 'full');
});

test('page-hook: expiring addresses are renewed a bounded number of times, and not for a paused background tab', async () => {
  // Addresses about to expire, and an API that keeps handing out the same ones.
  const expiry = 1700000000; // the moment the test clock starts at
  const deadline = () => expiry;
  const page = pageHook({embedded: true, deadline, fetch: () => new Response(JSON.stringify(dashInfo(1)))});
  await page.start();
  await page.clock.advance(60 * 60 * 1000);
  assert.equal(page.requests.length, 6, 'six tries, then none for the rest of the hour');
  assert(page.requests.every(request => /playurl/.test(request.url)));
  assert(page.report().page.some(event => event.what === 'playinfo refresh given up'));
  // Coming back to the tab allows another round.
  page.fire('visibilitychange');
  await page.clock.advance(60 * 60 * 1000);
  assert.equal(page.requests.length, 12);

  const hidden = pageHook({embedded: true, deadline, fetch: () => new Response(JSON.stringify(dashInfo(1)))});
  await hidden.start();
  hidden.document.visibilityState = 'hidden';
  hidden.players[0].playing = false;
  const before = hidden.requests.length;
  await hidden.clock.advance(20 * 60 * 1000);
  assert.equal(hidden.requests.length, before, 'paused and hidden: nothing is asked');
  // Playing in the background (music) still needs its addresses.
  hidden.players[0].playing = true;
  await hidden.clock.advance(5000);
  assert(hidden.requests.length > before);
  // Back in front and paused: asked at once.
  const paused = pageHook({embedded: true, deadline, fetch: () => new Response(JSON.stringify(dashInfo(1)))});
  await paused.start();
  paused.document.visibilityState = 'hidden';
  paused.players[0].playing = false;
  await paused.clock.advance(10 * 60 * 1000);
  const quiet = paused.requests.length;
  paused.document.visibilityState = 'visible';
  paused.fire('visibilitychange');
  await paused.clock.advance(100);
  assert.equal(paused.requests.length, quiet + 1);
});

test('page-hook: stopping the player lets go of it', async () => {
  const page = pageHook({embedded: true});
  await page.start();
  page.send('settings', {enabled: false});
  await page.clock.advance(1500);
  assert.equal(page.debug.getPlayer(), null);
  assert.equal(page.players[0].destroyed.resumeNative, true);
  const source = read('page-hook.js');
  const stop = source.slice(source.indexOf('function stopPlayer('), source.indexOf('function preparePodSwitch('));
  assert.match(stop, /qualityPlayer = null;/);
  assert.match(stop, /codecPlayer = null;/);
  // A disposed session drops the segments it downloaded and never wrote.
  const player = read('native-mse-player.js');
  const dispose = player.slice(player.indexOf('function disposeSession('), player.indexOf('function fatal('));
  assert.match(dispose, /track\.prefetches\.clear\(\);/);
});

test('the kernel defines every name it reads at the top level of its closures', () => {
  // KIND_LABELS was once used without being defined, which ended the takeover at the first
  // finished segment. These are the constants the new guards read.
  const source = read('page-hook.js');
  for (const name of ['KIND_LABELS', 'PLAYINFO_MAX_TRIES', 'DEADLINE_REFRESH_MAX_FAILURES', 'SOURCE_LOOP_LIMIT', 'SOURCE_LOOP_WINDOW_MS', 'PUBLISH_INTERVAL_MS']) {
    assert.match(source, new RegExp(`\\bconst ${name} = `), name);
  }
});
