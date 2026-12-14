'use strict';

// The kernel's start path (WP-1) module by module: the persisted node scoreboard (contract C2),
// which nodes the start and the media ranges go to (K3), the staggered start-up race, one
// request for the headers (K2), the warm start's byte cap (K1), the start-up budget and the
// short-visit ramp. The real range-core, cdn-resolver, sidx, idm-downloader and
// native-mse-player run against a fake fetch that answers byte ranges of the synthetic
// fixtures (tests/fixtures) after a round trip that depends on the node.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, 'src', file), 'utf8');
const FIXTURE = {video: fs.readFileSync(path.join(__dirname, 'fixtures/video.mp4')), audio: fs.readFileSync(path.join(__dirname, 'fixtures/audio.mp4'))};

function storage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key), map};
}

// A context with the kernel modules; now() and Date follow the test's clock where one is given.
function kernel({files = ['range-core.js', 'cdn-resolver.js'], localStorage = storage(), rtt = {}, now = null} = {}) {
  const requests = [];
  const t0 = Date.now();
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const name = url.pathname.includes('30280') ? 'audio' : 'video';
    const bytes = FIXTURE[name];
    const match = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers).get('range') || '');
    const start = match ? Number(match[1]) : 0, end = Math.min(bytes.length - 1, match ? Number(match[2]) : bytes.length - 1);
    const entry = {host: url.hostname, name, start, end, at: Date.now() - t0};
    requests.push(entry);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { entry.done = true; resolve(); }, rtt[url.hostname] ?? rtt['*'] ?? 5);
      init.signal?.addEventListener('abort', () => { if (entry.done) return; clearTimeout(timer); entry.aborted = true; reject(init.signal.reason || new DOMException('aborted', 'AbortError')); }, {once: true});
    });
    return new Response(bytes.subarray(start, end + 1), {status: 206, headers: {'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': String(end - start + 1)}});
  };
  const FakeDate = now ? class extends Date { constructor(...args) { super(...(args.length ? args : [now()])); } static now() { return now(); } } : Date;
  const sandbox = {
    console, URL, URLSearchParams, Headers, Request, Response, AbortController, AbortSignal, DOMException, Event, EventTarget,
    Uint8Array, ArrayBuffer, DataView, WeakRef, queueMicrotask, performance, setTimeout, clearTimeout, setInterval, clearInterval,
    Date: FakeDate, localStorage, fetch, navigator: {}, addEventListener() {}, MediaSource: class { static isTypeSupported() { return true; } },
    location: {href: 'https://www.bilibili.com/video/BV1fixture001/', hostname: 'www.bilibili.com'},
    document: {querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: null, addEventListener() {}}
  };
  const context = vm.createContext(sandbox);
  for (const file of files) vm.runInContext(read(file), context, {filename: file});
  return {sandbox, requests, fetch, context};
}

const PATH = id => `/upgcxcode/00/00/1/1-1-${id}.m4s`;
function boxes(bytes) {
  let at = 0, init = 0, index = null;
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8);
    if (type === 'moov') init = at + size - 1;
    if (type === 'sidx') { index = `${at}-${at + size - 1}`; break; }
    at += size;
  }
  return {Initialization: `0-${init}`, indexRange: index};
}
test('playback indexes keep the same ranges, times and seek boundaries as the audio export array', () => {
  const {parseSidx, segmentIndexAt} = kernel({files: ['sidx.js']}).sandbox.__BILI_SIDX__;
  for (const bytes of Object.values(FIXTURE)) {
    const [start, end] = boxes(bytes).indexRange.split('-').map(Number);
    const box = bytes.subarray(start, end + 1);
    const list = parseSidx(box, start).segments;
    const table = parseSidx(box, start, true).segments;
    assert(Array.isArray(list));
    assert(!Array.isArray(table));
    assert.equal(table.length, list.length);
    assert.deepEqual(table.at(-1), list.at(-1));
    assert.equal(table.at(list.length), undefined);
    for (const segment of list) {
      assert.deepEqual(table.at(segment.index), segment);
      for (const at of [segment.startTime, segment.endTime - 0.001, segment.endTime]) {
        const next = list.findIndex(item => item.endTime > at);
        const expected = next < 0 ? list.length - 1 : next;
        assert.equal(segmentIndexAt(table, at), expected);
        assert.equal(segmentIndexAt(list, at), expected);
      }
    }
  }
});

test('a long SIDX retains 64-bit offsets and time across an indirect reference', () => {
  const {parseSidx, segmentIndexAt} = kernel({files: ['sidx.js']}).sandbox.__BILI_SIDX__;
  const count = 7200;
  const box = Buffer.alloc(40 + count * 12);
  box.writeUInt32BE(box.length, 0);
  box.write('sidx', 4);
  box[8] = 1;
  box.writeUInt32BE(90000, 16);
  box.writeBigUInt64BE(4294967297n, 20);
  box.writeBigUInt64BE(4294967299n, 28);
  box.writeUInt16BE(count, 38);
  for (let i = 0; i < count; i++) {
    box.writeUInt32BE(i === 1 ? 0x80000040 : 1000000, 40 + 12 * i);
    box.writeUInt32BE(180000, 44 + 12 * i);
  }
  const table = parseSidx(box, 1030, true).segments;
  assert.equal(table.length, count - 1);
  assert.equal(table.positions.byteLength + table.sizes.byteLength, 24 * count);
  assert.equal(table.at(-1).start, 1030 + box.length + 4294967299 + (count - 2) * 1000000 + 64);
  assert.equal(table.at(-1).time, 4294967297 + (count - 1) * 180000);
  assert.equal(segmentIndexAt(table, table.at(0).endTime + 1), 1);
  assert.equal(segmentIndexAt(table, table.at(-1).endTime), count - 2);
  assert.equal(parseSidx(box.subarray(0, -1), 1030, true), null);
});

function rep(kind, hosts) {
  const id = kind === 'video' ? 100023 : 30280;
  const [first, ...backup] = hosts.map(host => `https://${host}${PATH(id)}?deadline=4102444800`);
  return {id: kind === 'video' ? 80 : 30280, baseUrl: first, backupUrl: backup, mimeType: `${kind}/mp4`,
    codecs: kind === 'video' ? 'avc1.42c01e' : 'mp4a.40.2', codecid: 7, width: 480, height: 270, bandwidth: kind === 'video' ? 620000 : 64000,
    frameRate: '24', SegmentBase: boxes(FIXTURE[kind])};
}
const ORIGINAL = ['cn-fixture-01.bilivideo.com', 'upos-sz-mirrorcos.bilivideo.com', 'upos-sz-mirrorhw.bilivideo.com'];
const playinfoOf = hosts => ({code: 0, data: {quality: 80, timelength: 24000, dash: {duration: 24, video: [rep('video', hosts)], audio: [rep('audio', hosts)]}}});

/* ---------- C2: the scoreboard ---------- */

test('C2 scoreboard: mirror names and speeds only, top 8, a day long; the thread level for 30 minutes', () => {
  let now = 1700000000000;
  const store = storage();
  const {sandbox} = kernel({localStorage: store, now: () => now});
  const board = sandbox.__BILI_CDN_RESOLVER_FACTORY__.createScoreboard(() => store);
  board.record('cn-sh-ct-01-12.bilivideo.com', {bps: 9e6, ok: true});
  board.record('upos-sz-mirrorcos.bilivideo.com', {bps: 4e6, ok: true});
  board.record('upos-sz-mirrorhw.bilivideo.com', {bps: 8e6, ok: true});
  board.record('upos-sz-mirrorali.bilivideo.com', {failed: true});
  for (let index = 0; index < 10; index += 1) board.record(`upos-sz-mirror${index}x.bilivideo.com`, {bps: 1e6 + index, ok: true});
  board.setLevel(24);
  board.flush();
  const saved = JSON.parse(store.getItem('BTR.cdnScore'));
  assert.equal(saved.v, 1);
  assert.equal(saved.hosts.length, 8);
  assert(saved.hosts.every(item => /^upos-/.test(item.h) && Object.keys(item).sort().join() === 'bps,failAt,h,okAt'), 'nothing but a mirror name and its numbers');
  assert(!JSON.stringify(saved).includes('cn-sh'), 'per-request ISP edges are not kept');
  assert.deepEqual(Array.from(board.top(2)), ['upos-sz-mirrorhw.bilivideo.com', 'upos-sz-mirrorcos.bilivideo.com']);
  // The mode decides which of them may be used.
  const allows = sandbox.__BILI_CDN_RESOLVER_FACTORY__.modeAllows('custom', ['upos-sz-mirrorcos.bilivideo.com']);
  assert.deepEqual(Array.from(board.top(2, allows)), ['upos-sz-mirrorcos.bilivideo.com']);
  // Another page of the same browser reads it.
  const next = sandbox.__BILI_CDN_RESOLVER_FACTORY__.createScoreboard(() => store);
  assert.equal(next.top(1)[0], 'upos-sz-mirrorhw.bilivideo.com');
  assert.equal(next.level(), 24);
  now += 31 * 60 * 1000;
  assert.equal(sandbox.__BILI_CDN_RESOLVER_FACTORY__.createScoreboard(() => store).level(), 0, 'the thread level is forgotten after 30 minutes');
  now += 24 * 3600 * 1000;
  assert.equal(sandbox.__BILI_CDN_RESOLVER_FACTORY__.createScoreboard(() => store).top(8).length, 0, 'nodes are forgotten after a day');
  // A broken value is ignored, not trusted.
  store.setItem('BTR.cdnScore', '{"v":1,"hosts":[{"h":"evil.example.com","bps":1e12,"okAt":1}]}');
  assert.equal(sandbox.__BILI_CDN_RESOLVER_FACTORY__.createScoreboard(() => store).top(8).length, 0);
});

/* ---------- K3: which nodes ---------- */

test('K3: the start races the playinfo\'s own nodes and the best known one; ranges go to known nodes, exploring only when asked', () => {
  const store = storage({'BTR.cdnScore': JSON.stringify({v: 1, hosts: [{h: 'upos-sz-mirrorbd.bilivideo.com', bps: 9e6, okAt: Date.now(), failAt: 0}], level: 0, at: 0})});
  const {sandbox} = kernel({localStorage: store});
  const factory = sandbox.__BILI_CDN_RESOLVER_FACTORY__;
  const board = factory.createScoreboard(() => store);
  const resolver = factory.createResolver(rep('video', ORIGINAL), () => 'auto', null, () => [], board);
  const start = resolver.startupCandidates().map(url => new URL(url).hostname);
  assert(start.length <= 6, `${start.length} start candidates`);
  assert.deepEqual(Array.from(start.slice(0, 3)), ['cn-fixture-01.bilivideo.com', 'upos-sz-mirrorcos.bilivideo.com', 'upos-sz-mirrorbd.bilivideo.com'],
    'the playinfo\'s first nodes, then the scoreboard\'s best, before any other mirror');
  // Before anything answered: no more than the start's three nodes when the player asks for three.
  assert(resolver.rangeCandidates({explore: false, maxHosts: 3}).length <= 3);
  resolver.success(resolver.urls().find(url => url.includes('mirrorcos')), 5e6);
  resolver.success(resolver.urls().find(url => url.includes('cn-fixture-01')), 8e6);
  const steady = resolver.rangeCandidates({explore: false}).map(url => new URL(url).hostname);
  assert(steady.every(host => ['cn-fixture-01.bilivideo.com', 'upos-sz-mirrorcos.bilivideo.com', 'upos-sz-mirrorbd.bilivideo.com'].includes(host)), steady.join());
  const exploring = resolver.rangeCandidates({explore: true}).map(url => new URL(url).hostname);
  assert(exploring.length <= 4, `${exploring.length} nodes for one range`);
  assert.equal(exploring.filter(host => !steady.includes(host)).length, 1, 'one unknown node rides along while exploring');
  // The custom mode keeps to the picked servers, at the start too.
  const custom = factory.createResolver(rep('video', ORIGINAL), () => 'custom', null, () => ['upos-sz-mirrorhw.bilivideo.com'], board);
  assert.deepEqual(Array.from(new Set(custom.startupCandidates().map(url => new URL(url).hostname))), ['upos-sz-mirrorhw.bilivideo.com']);
});

test('K3: the start-up race is staggered over three nodes, and widens only when none answers within a second', async () => {
  const fast = kernel({files: ['range-core.js', 'flow-policy.js', 'cdn-resolver.js', 'idm-downloader.js'], rtt: {'*': 30}});
  const factory = fast.sandbox.__BILI_CDN_RESOLVER_FACTORY__;
  const downloader = fast.sandbox.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({nativeFetch: fast.fetch, getSettings: () => ({autoConcurrency: true, mode: 'auto'})});
  const resolver = factory.createResolver(rep('video', ORIGINAL), () => 'auto', null, () => [], factory.createScoreboard(() => null));
  await downloader.downloadRange({start: 0, end: 999, length: 1000}, resolver, {kind: 'meta'});
  const hosts = fast.requests.map(entry => entry.host);
  assert(hosts.length <= 2, `a node answering in 30 ms leaves room for at most one more copy (${hosts.join()})`);
  assert.equal(hosts[0], 'cn-fixture-01.bilivideo.com');

  const slow = kernel({files: ['range-core.js', 'flow-policy.js', 'cdn-resolver.js', 'idm-downloader.js'], rtt: {'*': 1500}});
  const slowFactory = slow.sandbox.__BILI_CDN_RESOLVER_FACTORY__;
  const slowDownloader = slow.sandbox.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({nativeFetch: slow.fetch, getSettings: () => ({autoConcurrency: true, mode: 'auto'})});
  const slowResolver = slowFactory.createResolver(rep('video', ORIGINAL), () => 'auto', null, () => [], slowFactory.createScoreboard(() => null));
  await slowDownloader.downloadRange({start: 0, end: 999, length: 1000}, slowResolver, {kind: 'meta'});
  const first = slow.requests.filter(entry => entry.at < 900);
  assert.equal(first.length, 3, `three copies in the first second (${first.map(entry => `${entry.host}@${entry.at}`).join()})`);
  assert(first[1].at >= 60 && first[2].at >= 180, 'staggered 0 / 80 / 200 ms');
  assert(slow.requests.some(entry => entry.at >= 950), 'more nodes only after a second without an answer');
  assert(slow.requests.length <= 6);
});

/* ---------- K2, K1, the budget and the ramp: native-mse-player.js ---------- */

function player(options = {}) {
  const k = kernel({files: ['range-core.js', 'flow-policy.js', 'cdn-resolver.js', 'sidx.js', 'idm-downloader.js', 'native-mse-player.js'], ...options});
  const factory = k.sandbox.__BILI_NATIVE_MSE_PLAYER_FACTORY__;
  const downloader = k.sandbox.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({nativeFetch: k.fetch, getSettings: () => ({autoConcurrency: true, mode: 'auto'}), connectionCap: factory.startupBudget.connections});
  return {...k, factory, downloader};
}

test('K2 + K1: the warm start asks once per track for both headers and the first bytes, then the first seconds, under its byte cap', async () => {
  const page = player();
  const warm = page.factory.warmStart({playinfo: playinfoOf(ORIGINAL), downloader: page.downloader, getSettings: () => ({mode: 'auto'}), limitBytes: 4 * 1024 * 1024, startTime: 0});
  const bytes = await warm.done;
  const headerRequests = page.requests.filter(entry => entry.start === 0);
  assert.equal(new Set(headerRequests.map(entry => entry.name)).size, 2);
  const winners = headerRequests.filter(entry => !entry.aborted);
  assert.equal(winners.length, 2, 'one header answer per track (init, index and the first bytes together)');
  const index = boxes(FIXTURE.video).indexRange.split('-').map(Number);
  assert(winners.find(entry => entry.name === 'video').end >= index[1] + 64 * 1024, 'the header request reaches 64 KiB or more past the index');
  assert(bytes > 0 && bytes <= 4 * 1024 * 1024);
  assert(page.factory.pageCache.size() > 0, 'the first seconds are in memory');
  // A small cap is kept to: the audio first, the video gets what is left.
  const tight = player();
  const capped = await tight.factory.warmStart({playinfo: playinfoOf(ORIGINAL), downloader: tight.downloader, getSettings: () => ({mode: 'auto'}), limitBytes: 200 * 1024, startTime: 0}).done;
  assert(capped <= 200 * 1024 + 4096, `${capped} bytes for a 200 KiB cap`);
  const media = tight.requests.filter(entry => entry.start > 0 && !entry.aborted).reduce((sum, entry) => sum + entry.end - entry.start + 1, 0);
  assert(media <= 200 * 1024, `${media} media bytes fetched`);
  // A cancelled warm start stops.
  const stopped = player({rtt: {'*': 200}});
  const controller = new AbortController();
  const cancelled = stopped.factory.warmStart({playinfo: playinfoOf(ORIGINAL), downloader: stopped.downloader, getSettings: () => ({mode: 'auto'}), signal: controller.signal, startTime: 0});
  setTimeout(() => controller.abort(new DOMException('off', 'AbortError')), 50);
  await assert.rejects(cancelled.done);
  const count = stopped.requests.length;
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(stopped.requests.length, count, 'no request after the cancel');
});

test('K2: a start later in the video asks for the headers alone', async () => {
  const page = player();
  await page.factory.warmStart({playinfo: playinfoOf(ORIGINAL), downloader: page.downloader, getSettings: () => ({mode: 'auto'}), limitBytes: 1024 * 1024, startTime: 12}).done;
  const index = boxes(FIXTURE.video).indexRange.split('-').map(Number);
  const header = page.requests.find(entry => entry.name === 'video' && entry.start === 0 && !entry.aborted);
  assert.equal(header.end, index[1]);
});

test('start-up budget: 4 connections and 3 nodes until the first frame, 10 s ahead until a second after hydration (or 6 s)', async () => {
  const listeners = [];
  const element = {attributes: new Set(), hasAttribute(name) { return this.attributes.has(name); }};
  const page = player();
  page.sandbox.document.documentElement = element;
  page.sandbox.MutationObserver = class { constructor(fn) { this.fn = fn; listeners.push(this); } observe() {} disconnect() { this.fn = null; } };
  // The budget is made when the module loads, so load it again with the observer in place.
  vm.runInContext(read('native-mse-player.js'), page.context);
  const budget = page.sandbox.__BILI_NATIVE_MSE_PLAYER_FACTORY__.startupBudget;
  assert.equal(budget.phase(), 'startup');
  assert.equal(budget.connections(), 4);
  assert.equal(budget.hosts(), 3);
  assert.equal(budget.aheadCap(1.5), 4);
  budget.firstFrame();
  assert.equal(budget.phase(), 'early');
  assert.equal(budget.connections(), 4);
  assert.equal(budget.hosts(), undefined);
  assert.equal(budget.aheadCap(1.5), 10);
  element.attributes.add('data-btr-hydrated');
  for (const observer of listeners) observer.fn?.();
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal(budget.phase(), 'normal');
  assert.equal(budget.connections(), Infinity);
  assert.equal(budget.aheadCap(1.5), Infinity);
  // The downloader follows it: 4 connections at most while it holds.
  const fresh = player();
  assert.equal(fresh.downloader.getConcurrency() <= 4, true, `${fresh.downloader.getConcurrency()} connections during the start`);
  fresh.factory.startupBudget.lift('stall');
  fresh.downloader.applySettings();
  assert(fresh.downloader.getConcurrency() > 4);
});

/* ---------- Review fixes ---------- */

test('K3: a node that answered on this page stays in the start\'s ranges, ahead of faster nodes only the scoreboard knows', () => {
  const hourAgo = Date.now() - 3600e3;
  const store = storage({'BTR.cdnScore': JSON.stringify({v: 1, hosts: [
    {h: 'upos-sz-mirrorali.bilivideo.com', bps: 8e6, okAt: hourAgo, failAt: 0},
    {h: 'upos-sz-mirrorbos.bilivideo.com', bps: 7e6, okAt: hourAgo, failAt: 0},
    {h: 'upos-sz-mirror08c.bilivideo.com', bps: 6e6, okAt: hourAgo, failAt: 0}], level: 0, at: 0})});
  const {sandbox} = kernel({localStorage: store});
  const factory = sandbox.__BILI_CDN_RESOLVER_FACTORY__;
  const resolver = factory.createResolver(rep('video', ['upos-sz-mirrorcos.bilivideo.com', 'upos-sz-mirrorhw.bilivideo.com']), () => 'auto', null, () => [], factory.createScoreboard(() => store));
  // The header race's winner, measured slow (a short, round-trip-bound transfer).
  const winner = resolver.urls().find(url => url.includes('mirrorcos'));
  resolver.success(winner, 1.2e6);
  const range = resolver.rangeCandidates({explore: false, maxHosts: 3});
  assert.equal(range[0], winner, range.map(url => new URL(url).hostname).join());
  assert(range.filter(url => resolver.proven(url)).length >= 1);
  // The seeded nodes keep their own order behind it.
  assert.deepEqual(Array.from(range.slice(1).map(url => new URL(url).hostname)), ['upos-sz-mirrorali.bilivideo.com', 'upos-sz-mirrorbos.bilivideo.com']);
});

// A fetch whose 206 comes after rtt and whose body takes bodyMs more; status per host.
function slowBody(k, {rtt = 100, bodyMs = 400, status = {}} = {}) {
  return async (input, init = {}) => {
    const url = new URL(String(input));
    const bytes = FIXTURE.video;
    const match = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers).get('range') || '');
    const start = Number(match[1]), end = Number(match[2]);
    const entry = {host: url.hostname, start, end, at: Date.now() - k.t0};
    k.requests.push(entry);
    const wait = ms => new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      init.signal?.addEventListener('abort', () => { clearTimeout(timer); entry.aborted = true; reject(init.signal.reason); }, {once: true});
    });
    await wait(status[url.hostname] ? 10 : rtt);
    if (status[url.hostname]) return new Response('', {status: status[url.hostname]});
    let sent = false;
    const body = new ReadableStream({
      async pull(controller) {
        if (sent) return;
        try { await wait(bodyMs); } catch (error) { controller.error(error); return; }
        sent = true;
        entry.done = true;
        controller.enqueue(new Uint8Array(bytes.subarray(start, end + 1)));
        controller.close();
      }
    });
    return new Response(body, {status: 206, headers: {'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': String(end - start + 1)}});
  };
}
function downloaderKernel() {
  const k = kernel({files: ['range-core.js', 'flow-policy.js', 'cdn-resolver.js', 'idm-downloader.js']});
  k.sandbox.ReadableStream = ReadableStream;
  k.t0 = Date.now();
  k.requests.length = 0;
  return k;
}

test('K2: the header race is decided by the first node to answer; the others do not download the head as well', async () => {
  const k = downloaderKernel();
  const fetch = slowBody(k, {rtt: 100, bodyMs: 400});
  const factory = k.sandbox.__BILI_CDN_RESOLVER_FACTORY__;
  const downloader = k.sandbox.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({nativeFetch: fetch, getSettings: () => ({autoConcurrency: true, mode: 'auto'})});
  const resolver = factory.createResolver(rep('video', ORIGINAL), () => 'auto', null, () => [], factory.createScoreboard(() => null));
  const result = await downloader.downloadRange({start: 0, end: 256 * 1024 - 1, length: 256 * 1024}, resolver, {kind: 'meta'});
  assert.equal(result.bytes.byteLength, 256 * 1024);
  const bodies = k.requests.filter(entry => entry.done);
  assert.equal(bodies.length, 1, `one body downloaded (${k.requests.map(entry => `${entry.host}@${entry.at}${entry.aborted ? ' aborted' : ''}`).join(', ')})`);
  assert(k.requests.length <= 2, 'the copy due at 200 ms never starts once a node has answered at 100 ms');
});

test('K3: the widened copies start as soon as the first three have failed, not after a fixed second', async () => {
  const k = downloaderKernel();
  const fetch = slowBody(k, {rtt: 30, bodyMs: 0, status: {'cn-fixture-01.bilivideo.com': 503, 'upos-sz-mirrorcos.bilivideo.com': 503, 'upos-sz-mirrorhw.bilivideo.com': 503}});
  const factory = k.sandbox.__BILI_CDN_RESOLVER_FACTORY__;
  const downloader = k.sandbox.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({nativeFetch: fetch, getSettings: () => ({autoConcurrency: true, mode: 'auto'})});
  const resolver = factory.createResolver(rep('video', ORIGINAL), () => 'auto', null, () => [], factory.createScoreboard(() => null));
  const started = Date.now();
  await downloader.downloadRange({start: 0, end: 999, length: 1000}, resolver, {kind: 'meta'});
  const elapsed = Date.now() - started;
  const widened = k.requests.filter(entry => !['cn-fixture-01.bilivideo.com', 'upos-sz-mirrorcos.bilivideo.com', 'upos-sz-mirrorhw.bilivideo.com'].includes(entry.host));
  assert(widened.length >= 1);
  assert(widened[0].at < 600, `the next node started at ${widened[0].at} ms`);
  assert(elapsed < 800, `answered after ${elapsed} ms`);
});

test('per-node cap: a single node may use every connection; several nodes share them four each', async () => {
  const k = downloaderKernel();
  let inflight = 0, most = 0;
  const base = async (input, init) => {
    inflight += 1; most = Math.max(most, inflight);
    try { return await k.fetch(input, init); } finally { inflight -= 1; }
  };
  const factory = k.sandbox.__BILI_CDN_RESOLVER_FACTORY__;
  const settings = {autoConcurrency: true, mode: 'custom', customHosts: ['upos-sz-mirrorhw.bilivideo.com'], minChunkBytes: 65536};
  const downloader = k.sandbox.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({nativeFetch: base, getSettings: () => settings});
  const resolver = factory.createResolver(rep('video', ['upos-sz-mirrorhw.bilivideo.com']), () => 'custom', null, () => ['upos-sz-mirrorhw.bilivideo.com'], factory.createScoreboard(() => null));
  assert.equal(new Set(resolver.urls().map(url => new URL(url).hostname)).size, 1);
  await downloader.downloadRange({start: 0, end: 1024 * 1024 - 1, length: 1024 * 1024}, resolver, {kind: 'video', parallel: true});
  assert(most > 4, `${most} connections to the only node`);
});

test('自动线程数 stops at the connections that can really run, and does not resume above them', () => {
  const {sandbox} = kernel({files: ['range-core.js', 'flow-policy.js', 'cdn-resolver.js', 'idm-downloader.js']});
  let time = 5000;
  const factory = sandbox.__BILI_IDM_DOWNLOADER_FACTORY__;
  const auto = factory.createAutoConcurrency({now: () => time, maxThreads: 16});
  for (let step = 0; step < 8; step += 1) { time += 3000; auto.stall(); }
  assert.equal(auto.threads(), 16);
  assert.equal(factory.createAutoConcurrency({now: () => time, initialThreads: 64, maxThreads: 16}).threads(), 16);
  // Without a ceiling the ladder is the upstream one.
  const open = factory.createAutoConcurrency({now: () => time});
  for (let step = 0; step < 8; step += 1) { time += 3000; open.stall(); }
  assert.equal(open.threads(), 64);
});

test('K1: the warm start fetches no media before the bridge confirms, leaves a connection free, and stops what the player did not choose', async () => {
  const page = player({rtt: {'*': 150}});
  let confirm;
  const confirmed = new Promise(resolve => { confirm = resolve; });
  let inflight = 0, most = 0;
  const counted = page.fetch;
  const fetch = async (input, init) => {
    const media = !/bytes=0-/.test(new Headers(init.headers).get('range') || '');
    if (media) { inflight += 1; most = Math.max(most, inflight); }
    try { return await counted(input, init); } finally { if (media) inflight -= 1; }
  };
  const downloader = page.sandbox.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({nativeFetch: fetch, getSettings: () => ({autoConcurrency: true, mode: 'auto'}), connectionCap: page.factory.startupBudget.connections});
  const playinfo = playinfoOf(ORIGINAL);
  // A second, higher quality the player will pick instead.
  const other = {...rep('video', ORIGINAL), id: 112, bandwidth: 900000, baseUrl: rep('video', ORIGINAL).baseUrl.replace('100023', '100024'), backupUrl: []};
  playinfo.data.dash.video.push(other);
  const warm = page.factory.warmStart({playinfo, downloader, getSettings: () => ({mode: 'auto'}), limitBytes: 4 * 1024 * 1024, startTime: 0, confirmed});
  await new Promise(resolve => setTimeout(resolve, 900));
  assert(page.requests.every(entry => entry.start === 0), 'only the headers before the bridge has answered');
  confirm();
  await new Promise(resolve => setTimeout(resolve, 60));
  const chosen = warm.video.id === 112 ? rep('video', ORIGINAL) : other;
  page.factory.releaseWarm([chosen, warm.audio], 0);
  const bytes = await warm.done;
  assert(most <= 3, `${most} media connections at once: one of the four is always left for the real start`);
  const wasted = page.requests.filter(entry => entry.name === 'video' && entry.start > 0 && entry.done);
  assert.equal(wasted.length, 0, 'the quality the player did not pick stopped before it arrived');
  assert(bytes < 1024 * 1024, `${bytes} bytes counted`);
});
