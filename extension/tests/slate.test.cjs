'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const core = require('../src/slate-core.js');
const bfcache = require('../src/slate-bfcache.js');
const studioCore = require('../src/studio-core.js');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('near-identical poster colours keep the first palette, different artwork replaces it', () => {
  let stored = '', writes = 0;
  const storage = {
    getItem: () => stored,
    setItem: (_, v) => { writes++; stored = v; }
  };
  const src = read('src', 'slate-core.js');
  const palette = src.slice(src.indexOf('const AMB ='), src.indexOf('const api = Object.freeze('));
  const api = new Function('localStorage', palette + '; return {ambRemember,ambRecall,ambPalette};')(storage);
  const url = '/video/BV1SVkHzwEPF';
  const tone = (c, h) => ({c, h});
  const a = api.ambRemember(url, tone(.0716, 229.2), tone(.071, 228), tone(.074, 231));
  const b = api.ambRemember(url, tone(.076, 232), tone(.075, 230), tone(.077, 234));
  assert.deepEqual(a, b, 'thumbnail compression has no visible effect');
  assert.equal(writes, 1);
  for (const dark of [true, false]) {
    assert.deepEqual(api.ambPalette(api.ambRecall(url), dark), api.ambPalette(b, dark));
  }
  const changed = api.ambRemember(url, tone(.076, 232), tone(.08, 359), tone(.077, 234));
  assert.notDeepEqual(changed, b, 'a genuine change on just the right side is enough');
  assert.deepEqual(api.ambRemember(url, tone(.076, 232), tone(.08, 1), tone(.077, 234)), changed);
  assert.equal(writes, 2, '359 and 1 degree are neighbors across the hue boundary');
  assert.equal(api.ambPalette(api.ambRemember(url, null), false), null);
  assert.ok(api.ambPalette(api.ambRemember('/video/av123', tone(.1, 42)), true));
  assert.equal(writes, 3, 'a decoded grey cover clears its previous palette');
  assert.equal(api.ambRecall(url), null);
  storage.getItem = () => { throw new Error('storage disabled'); };
  assert.ok(api.ambPalette(api.ambRemember(url, tone(.1, 42)), false), 'storage is optional');
});

test('the player, author and comments settle independently without forcing layout per animation', () => {
  const src = read('src', 'slate-boot.js');
  const code = src.slice(src.indexOf('const SETTLED ='), src.indexOf('/* A blank leaves once'));
  let listener, flying = true, active = true, shown = false, reads = 0;
  const attr = new Set(), pending = new Set(), jobs = new Map();
  const deps = {
    RAIL: '.rail', RAIL_SHOWN: 'shown', html: {hasAttribute: () => shown},
    document: {
      addEventListener: (name, fn) => { assert.equal(name, 'animationend'); listener = fn; },
      querySelector: sel => { assert.equal(sel, '.rail'); return {getAnimations: options => {
        assert.deepEqual(options, {subtree: true});
        reads++;
        return [{animationName: 'sl-rail-in', playState: active ? 'running' : 'finished'},
          {animationName: 'another-animation', playState: 'running'}];
      }}; }
    },
    FRAME: {request: (key, job) => jobs.set(key, job)},
    rootWrite: obj => attr.add(Object.keys(obj)[0]), revealing: () => true, railShown: () => { shown = true; },
    afterFlight: fn => { if (flying) pending.add(fn); return flying; }
  };
  new Function(...Object.keys(deps), code)(...Object.values(deps));
  const end = (name, sel) => listener({animationName: name, target: {matches: x => x === sel}});
  const flush = () => { for (const job of jobs.values()) job.write(job.read()); jobs.clear(); };
  end('unrelated', '#commentapp');
  end('sl-rail-in', '.bpx-player-sending-area');
  end('sl-rail-in', '#arc_toolbar_report');
  assert.deepEqual([...attr], ['data-btr-sl-sendshown', 'data-btr-sl-upshown']);
  assert.deepEqual([pending.size, jobs.size, reads], [1, 0, 0]);
  flying = false;
  for (const fn of pending) fn();
  flush();
  assert.equal(shown, false);
  active = false;
  for (let i = 0; i < 8; ++i) end('sl-rail-in', '.tile');
  flush();
  assert.ok(shown);
  end('sl-rail-in', '#commentapp');
  flush();
  assert.ok(attr.has('data-btr-sl-cmtshown'));
  assert.equal(reads, 2, 'no read for a region that arrives after the rail');
});

test('settings keep booleans only and default to the redesign on', () => {
  assert.equal(core.settings({}).slateEnabled, true);
  assert.equal(core.settings({slateEnabled: false, slateHero: 'no'}).slateEnabled, false);
  assert.equal(core.settings({slateHero: 'no'}).slateHero, true);
});

test('page kind from a path without the language prefix', () => {
  assert.equal(core.page('/'), 'home');
  assert.equal(core.page('/index.html'), 'home');
  assert.equal(core.page('/video/BV1xK4y1Z7q9'), 'watch');
  assert.equal(core.page('/video/av170001'), 'watch');
  assert.equal(core.page('/list/watchlater'), 'other', 'the playlist player keeps B 站\'s own look');
  assert.equal(core.page('/list/ml123456'), 'other');
  assert.equal(core.page('/v/popular/all'), 'other');
});

test('flag lists the page kind and the parts that are on', () => {
  assert.equal(core.flag(core.settings({}), 'home'), 'home hero motion glass');
  assert.equal(core.flag(core.settings({slateHero: false, slateMotion: false}), 'watch'), 'watch glass');
  assert.equal(core.flag(core.settings({slateEnabled: false}), 'home'), '');
});

test('counts with 万 and 亿', () => {
  assert.equal(core.count('77.8万'), 778000);
  assert.equal(core.count('1.2亿'), 120000000);
  assert.equal(core.count('8139'), 8139);
  assert.equal(core.count(42), 42);
  assert.ok(Number.isNaN(core.count('--')));
});

test('age from every date shape a card shows', () => {
  const now = new Date(2026, 11, 9, 14, 32);
  assert.equal(core.ageHours('· 5小时前', now), 5);
  assert.equal(core.ageHours('30分钟前', now), 0.5);
  assert.equal(core.ageHours('3天前', now), 72);
  assert.ok(Math.abs(core.ageHours('昨天 15:02', now) - 23.5) < 0.01, 'yesterday with a time is not zero');
  assert.ok(Math.abs(core.ageHours('12月4日', now) - (5 * 24 + 2.53)) < 0.1);
  assert.ok(core.ageHours('12-20', now) > 300, 'a future month-day means last year');
  assert.ok(core.ageHours('2024-03-02', now) > 10000);
  assert.ok(Number.isNaN(core.ageHours('', now)));
});

test('an age is exact only to the hour or the minute', () => {
  for (const t of ['5小时前', '· 30分钟前', '刚刚', '昨天 15:02']) assert.equal(core.ageExact(t), true, t);
  for (const t of ['昨天', '前天', '3天前', '12月4日', '2024-03-02', '']) assert.equal(core.ageExact(t), false, t);
});

test('lead card: a card dated only to the day neither wins nor loses on speed', () => {
  const base = [{views: 2e5, danmaku: 900, hours: 30}, {views: 1.8e5, danmaku: 800, hours: 28}, {views: 1.9e5, danmaku: 850, hours: 26}, {views: 2.1e5, danmaku: 950, hours: 31}];
  const day = {views: 5e5, danmaku: 1500, hours: 29, exact: false}; // 「昨天」 read as noon: its rate is a guess
  assert.notEqual(core.pickHero([...base, day]).index, 4);
  assert.equal(core.pickHero([...base, {...day, exact: true}]).index, 4);
});

test('lead card: the fresh clear leader wins on views', () => {
  const cards = [
    {views: 9e5, danmaku: 3000, hours: 10}, {views: 1e5, danmaku: 300, hours: 20},
    {views: 1.2e5, danmaku: 500, hours: 30}, {views: 8e4, danmaku: 100, hours: 5}
  ];
  const r = core.pickHero(cards);
  assert.equal(r.index, 0); assert.equal(r.why, 'views');
});

test('lead card: an old most-watched video loses to the one moving now', () => {
  const cards = [
    {views: 7.9e6, danmaku: 4132, hours: 430}, {views: 7.8e5, danmaku: 8139, hours: 5},
    {views: 2.5e6, danmaku: 7611, hours: 122}, {views: 1.4e5, danmaku: 1996, hours: 5}, {views: 6e4, danmaku: 101, hours: 22}
  ];
  const r = core.pickHero(cards);
  assert.equal(r.index, 1); assert.equal(r.why, 'topic');
});

test('lead card: ads, shorts, unknown numbers and tiny batches never lead', () => {
  const ok = {views: 5e4, danmaku: 100, hours: 10};
  assert.equal(core.pickHero([ok, ok]).index, -1);
  const cards = [{views: 9e6, danmaku: 9e4, hours: 1, skip: true}, {views: 8e6, danmaku: 9e4, hours: 1, seconds: 30},
    {views: NaN, danmaku: 0, hours: 1}, ok, {...ok, views: 6e4}, {...ok, views: 7e4}];
  assert.ok(core.pickHero(cards).index >= 3);
});

test('hero facts compare the lead with its own batch', () => {
  const cards = [{views: 7.8e5, danmaku: 8139, hours: 5}, {views: 2.5e6, danmaku: 7611, hours: 122}, {views: 1.4e5, danmaku: 1996, hours: 5}];
  const f = core.heroFacts(cards, 0);
  assert.equal(f.speedRank, 1);
  assert.equal(Math.round(f.perHour), 156000);
  assert.ok(Math.abs(f.density - 1) < 1e-9, "the median card is ×1");
  assert.ok(core.heroFacts(cards, 2).density > 1.3);
  assert.deepEqual(core.short(f.perHour), ['16', '万']);
  assert.deepEqual(core.ago(5), ['5', '小时']);
  assert.deepEqual(core.ago(24 * 5), ['5', '天']);
});

test('a full batch: columns × rows minus the three extra cells of a 2×2 lead', () => {
  assert.equal(core.batchSize(5, 3), 12);
  assert.equal(core.batchSize(4, 3), 9);
  assert.equal(core.batchSize(5, 3, false), 15);
});

test('chapters fill the strip, start at zero and know where the playhead is', () => {
  const c = core.chapters([{from: 252, title: '日本'}, {from: 625, title: '英国'}, {from: 970, title: '美国'}], 1329, 372);
  assert.equal(c.length, 4); assert.equal(c[0].title, '开头');
  assert.ok(Math.abs(c.reduce((a, x) => a + x.share, 0) - 1) < 1e-9);
  assert.deepEqual(c.map(x => x.state), ['done', 'on', '', '']);
  assert.ok(c[1].progress > 0.3 && c[1].progress < 0.35);
  assert.deepEqual(core.chapters([], 100), []);
  assert.equal(core.clock(125), '02:05'); assert.equal(core.clock(3725), '1:02:05');
});

test('back button: back while the previous entry is a B 站 page, else home', () => {
  const origin = 'https://www.bilibili.com';
  assert.equal(core.backAction({prev: true, length: 2, referrer: '', origin}), 'back');
  assert.equal(core.backAction({prev: false, length: 5, referrer: 'https://www.bilibili.com/', origin}), 'home', 'the Navigation API knows best');
  assert.equal(core.backAction({length: 3, referrer: 'https://www.bilibili.com/', origin}), 'back');
  assert.equal(core.backAction({length: 3, referrer: 'https://www.google.com/', origin}), 'home');
  assert.equal(core.backAction({length: 1, referrer: 'https://www.bilibili.com/', origin}), 'home');
  assert.equal(core.backAction({length: 2, referrer: 'not a url', origin}), 'home');
});

test('a landed cover follows a box of another shape with one scale, clipped, never stretched', () => {
  const from = {left: 24, top: 88, width: 1600, height: 900};
  const f = core.fitCover(from, {left: 262, top: 173, width: 1205, height: 734}, 18);
  // Covers the box: the scaled picture is at least as wide and as tall.
  assert.ok(f.k * from.width >= 1205 - 1e-6 && f.k * from.height >= 734 - 1e-6);
  // The clip, scaled, is exactly the box.
  const visL = from.left + f.x + f.k * f.clip.left, visT = from.top + f.y + f.k * f.clip.top;
  const visW = f.k * (from.width - f.clip.left - f.clip.right), visH = f.k * (from.height - f.clip.top - f.clip.bottom);
  for (const [a, b] of [[visL, 262], [visT, 173], [visW, 1205], [visH, 734]]) assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
  assert.ok(Math.abs(f.clip.radius * f.k - 18) < 1e-9, 'corners stay 18px on screen');
  // Same shape: no clip at all.
  const g = core.fitCover({left: 0, top: 0, width: 160, height: 90}, {left: 10, top: 20, width: 320, height: 180});
  assert.deepEqual([g.k, g.x, g.y, g.clip.left, g.clip.top], [2, 10, 20, 0, 0]);
  assert.equal(core.fitCover(from, {left: 0, top: 0, width: 0, height: 0}), null);
});

test('broadcast shim: channels let go while the page is cached and come back with their listeners', async () => {
  const g = new EventTarget();
  Object.assign(g, {BroadcastChannel, MessageEvent, EventTarget, DOMException});
  assert.equal(bfcache.broadcastShim(g), true);
  assert.equal(bfcache.broadcastShim(g), false, 'installed once');
  const name = 'btr-test-' + Math.random();
  const ch = new g.BroadcastChannel(name), other = new BroadcastChannel(name);
  assert.equal(ch.name, name);
  assert.equal(g.BroadcastChannel.name, 'BroadcastChannel');
  const got = [], viaProp = [];
  ch.addEventListener('message', e => got.push(e.data));
  ch.onmessage = e => viaProp.push(e.data);
  // BroadcastChannel delivers through the event loop of another task; under a full parallel test run 30ms was not
  // always enough for a message to arrive.
  const tick = () => new Promise(r => setTimeout(r, 150));
  const pageEvent = (type, persisted) => Object.assign(new Event(type), {persisted});
  try {
    other.postMessage('a'); await tick();
    assert.deepEqual(got, ['a']); assert.deepEqual(viaProp, ['a']);
    g.dispatchEvent(pageEvent('pagehide', true));
    other.postMessage('while cached'); await tick();
    assert.deepEqual(got, ['a'], 'no message reaches a cached page');
    g.dispatchEvent(pageEvent('pageshow', true));
    other.postMessage('b'); await tick();
    assert.deepEqual(got, ['a', 'b']); assert.deepEqual(viaProp, ['a', 'b']);
    // A page that is only unloading (not cached) keeps its channel.
    g.dispatchEvent(pageEvent('pagehide', false));
    other.postMessage('c'); await tick();
    assert.deepEqual(got, ['a', 'b', 'c']);
    // Sending works both ways; a closed channel stays closed after a restore.
    const back = [];
    other.onmessage = e => back.push(e.data);
    ch.postMessage('from page'); await tick();
    assert.deepEqual(back, ['from page']);
    ch.close();
    g.dispatchEvent(pageEvent('pageshow', true));
    other.postMessage('d'); await tick();
    assert.deepEqual(got, ['a', 'b', 'c']);
    assert.throws(() => ch.postMessage('x'), /closed/);
  } finally { ch.close(); other.close(); }
});

test('IndexedDB park: work started as the page goes into the cache is let go before it is frozen', async () => {
  const g = new EventTarget(), doc = new EventTarget();
  class Tx extends EventTarget { constructor(stores) { super(); this.stores = stores; this.aborted = false; this.done = false; }
    abort() { if (this.aborted || this.done) throw new Error('InvalidStateError'); this.aborted = true; this.dispatchEvent(new Event('abort')); }
    finish() { this.done = true; this.dispatchEvent(new Event('complete')); } }
  class IDBDatabase { transaction(stores) { return new Tx(stores); } }
  Object.assign(g, {IDBDatabase, setTimeout, document: doc});
  assert.equal(bfcache.idbPark(g), true);
  assert.equal(bfcache.idbPark(g), false, 'installed once');
  const db = new IDBDatabase(), tick = () => new Promise(r => setTimeout(r, 5));
  const pageEvent = (type, persisted) => Object.assign(new Event(type), {persisted});
  // Shown: nothing is touched, finished or not.
  const shown = db.transaction('log'), running = db.transaction('log');
  assert.equal(shown.stores, 'log', 'the real transaction, with its arguments');
  shown.finish(); await tick();
  assert.equal(shown.aborted, false);
  // A page only unloading (not cached) keeps its work.
  g.dispatchEvent(pageEvent('pagehide', false));
  const unloading = db.transaction('log'); await tick();
  assert.equal(unloading.aborted, false);
  // Going into the cache: what still runs is let go at once; a transaction started now after the task that made it.
  g.dispatchEvent(pageEvent('pagehide', true));
  assert.equal(running.aborted, true, 'still waiting as the page goes: let go at pagehide, not at the freeze');
  assert.equal(unloading.aborted, true);
  const late = db.transaction('log');
  assert.equal(late.aborted, false, 'its requests can still be placed in this task');
  await tick();
  assert.equal(late.aborted, true);
  // Frozen: whatever still runs is let go.
  doc.dispatchEvent(new Event('freeze'));
  assert.equal(running.aborted, true); assert.equal(unloading.aborted, true);
  // Back from the cache: work goes on as before.
  g.dispatchEvent(pageEvent('pageshow', true));
  const again = db.transaction('log'); await tick();
  doc.dispatchEvent(new Event('freeze'));
  assert.equal(again.aborted, false, 'a page frozen while shown (a background tab) keeps its work');
});

test('bfcache helper: the hover preview\'s video segments in flight are let go as the homepage goes into the cache', async () => {
  // A stand-in for nav-gate's hook chain (C9): one hook, as nav-gate would call it for each XMLHttpRequest send.
  let hook = null;
  const g = Object.assign(new EventTarget(), {__BTR_NET__: {use: h => { hook = h; return () => {}; }}});
  assert.equal(bfcache.mediaPark(g), true);
  assert.equal(bfcache.mediaPark(Object.assign(new EventTarget(), {})), false, 'nothing without nav-gate');
  assert.equal(hook.name, 'slate-bfcache-media');
  const xhr = () => Object.assign(new EventTarget(), {aborted: 0, abort() { this.aborted += 1; }});
  const req = (url, x = xhr(), kind = 'xhr') => ({kind, url, xhr: x});
  for (const u of ['https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/1/2/3/3-1-30032.m4s?e=1', 'https://xy1x2x3x4xy.mcdn.bilivideo.cn:4483/upgcxcode/a.m4s', 'https://upos-hz-mirrorakam.akamaized.net/upgcxcode/x-1-100022.m4s?x=1'])
    assert.equal(hook.match(req(u)), true, u);
  for (const u of ['https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?ps=12', 'https://i0.hdslb.com/bfs/archive/a.jpg', 'https://data.bilibili.com/log/web?x'])
    assert.equal(hook.match(req(u)), false, u);
  assert.equal(hook.match(req('https://upos-sz-mirrorcos.bilivideo.com/a.m4s', null, 'fetch')), false, 'XMLHttpRequest only (what the preview uses)');
  const a = xhr(), b = xhr();
  assert.equal(hook.before(req('https://upos-sz-mirrorcos.bilivideo.com/a.m4s', a)), undefined, 'a shown page sends at once');
  hook.before(req('https://upos-sz-mirrorcos.bilivideo.com/b.m4s', b));
  b.dispatchEvent(new Event('loadend'));
  g.dispatchEvent(Object.assign(new Event('pagehide'), {persisted: false}));
  assert.equal(a.aborted, 0, 'a page that is unloaded is left alone');
  g.dispatchEvent(Object.assign(new Event('pagehide'), {persisted: true}));
  assert.equal(a.aborted, 1, 'in flight as the page goes into the cache: aborted');
  assert.equal(b.aborted, 0, 'a finished one is not touched');
  // Made while the page goes or sits in the cache: held, and sent when it is shown again.
  const c = xhr(), held = hook.before(req('https://upos-sz-mirrorcos.bilivideo.com/c.m4s', c));
  assert.equal(typeof held?.then, 'function');
  let sent = false; held.then(() => { sent = true; });
  await new Promise(r => setImmediate(r));
  assert.equal(sent, false);
  g.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: true}));
  await new Promise(r => setImmediate(r));
  assert.equal(sent, true, 'released on the way back');
  assert.equal(hook.before(req('https://upos-sz-mirrorcos.bilivideo.com/d.m4s')), undefined, 'shown again: no hold');
});

test('bfcache helper: the video page holds a media request made as it goes, and never aborts one in flight', async () => {
  let hook = null;
  const g = Object.assign(new EventTarget(), {__BTR_NET__: {use: h => { hook = h; return () => {}; }}});
  assert.equal(bfcache.mediaPark(g, {cut: false}), true);
  const xhr = () => Object.assign(new EventTarget(), {aborted: 0, abort() { this.aborted += 1; }});
  const req = (url, x = xhr()) => ({kind: 'xhr', url, xhr: x});
  const playing = xhr();
  assert.equal(hook.before(req('https://upos-sz-mirrorcosov.bilivideo.com/upgcxcode/a-1-30080.m4s', playing)), undefined);
  g.dispatchEvent(Object.assign(new Event('pagehide'), {persisted: true}));
  assert.equal(playing.aborted, 0, 'B 站\'s player keeps the segment it is waiting for');
  // B 站's core.js asks for an index range from its own pagehide work (2026-12): held until the page is shown.
  const late = hook.before(req('https://upos-sz-mirrorcosov.bilivideo.com/upgcxcode/a-1-30080.m4s'));
  assert.equal(typeof late?.then, 'function');
  let sent = false; late.then(() => { sent = true; });
  await new Promise(r => setImmediate(r));
  assert.equal(sent, false);
  g.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: true}));
  await new Promise(r => setImmediate(r));
  assert.equal(sent, true);
});

test('bfcache helper: the homepage and the video page, and only while videos open in this tab', () => {
  // The video page (Forward) gets both: its channels and its database work cost it its place as the homepage's did.
  for (const p of ['/video/BV1xK4y1Z7q9', '/zh-Hans/video/BV1xK4y1Z7q9', '/list/watchlater', '/list/ml123?bvid=BV1']) assert.equal(bfcache.isWatch(p), true, p);
  for (const p of ['/', '/v/popular/all', '/videos/x', '/bangumi/play/ep1', '/zh-Hansx/video/BV1']) assert.equal(bfcache.isWatch(p), false, p);
  const src = read('src', 'slate-bfcache.js');
  assert.match(src, /if \(root\.top !== root \|\| !\(home \|\| isWatch\(root\.location\?\.pathname\)\)\) return;/);
  // Media: cut and held on the homepage, only held on the video page (B 站's player must not lose a segment it waits for).
  assert.match(src, /if \(wanted\(raw\)\) \{ broadcastShim\(root\); idbPark\(root\); mediaPark\(root, \{cut: home\}\); \}/);
  class IDBDatabase { transaction(stores) { return stores; } }
  const g = Object.assign(new EventTarget(), {IDBDatabase, setTimeout, document: new EventTarget()});
  bfcache.idbPark(g);
  assert.equal(g.IDBDatabase.prototype.transaction.length, 1, 'sized as the real one');
  assert.equal(g.IDBDatabase.prototype.transaction.name, 'transaction');
  for (const p of ['/', '/index.html', '/zh-Hans/', '/zh-Hans', '/zh-Hant', '/en', '/zh-hant/index.html', '/en/']) assert.equal(bfcache.isHome(p), true, p);
  for (const p of ['/video/BV1xK4y1Z7q9', '/zh-Hans/video/BV1xK4y1Z7q9', '/v/popular/all', '/list/watchlater', '/anime/', '/bgm', '/tv', '/zh-Hansx']) assert.equal(bfcache.isHome(p), false, p);
  assert.equal(bfcache.wanted(null), true, 'nothing mirrored yet: the defaults, both on');
  assert.equal(bfcache.wanted('{"slateEnabled":true,"slateSameTab":true}'), true);
  assert.equal(bfcache.wanted('{"slateEnabled":false,"slateSameTab":true}'), false);
  assert.equal(bfcache.wanted('{"slateEnabled":true,"slateSameTab":false}'), false);
  assert.equal(bfcache.wanted('not json'), true);
});

test('manifest: the bfcache helper runs in the page\'s own world before B 站\'s scripts', () => {
  const m = JSON.parse(read('manifest.json'));
  const entry = m.content_scripts.find(c => c.js.includes('src/slate-bfcache.js'));
  assert.ok(entry, 'listed in the manifest');
  assert.equal(entry.world, 'MAIN'); assert.equal(entry.run_at, 'document_start');
  assert.ok(entry.matches.includes('https://www.bilibili.com/*'));
  assert.ok(!(entry.exclude_matches || []).some(x => x === 'https://www.bilibili.com/*'));
  // On the video page too (Forward): without it the cached video page was evicted on 3 of 3 Forwards in one run
  // (IgnoreEventAndEvict with kIndexedDBTransactionIsAcquiringLocks, BroadcastChannelOnMessage), 2 of 3 hit with it.
  const glob = (p, u) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(u);
  for (const u of ['https://www.bilibili.com/', 'https://www.bilibili.com/video/BV1xK4y1Z7q9/', 'https://www.bilibili.com/zh-Hans/video/BV1xK4y1Z7q9', 'https://www.bilibili.com/list/watchlater']) {
    assert.ok(entry.matches.some(p => glob(p, u)) && !(entry.exclude_matches || []).some(p => glob(p, u)), u);
  }
  // mediaPark registers on nav-gate's hook chain, which must exist by then.
  const gate = m.content_scripts.findIndex(c => c.js.includes('src/nav-gate.js'));
  assert.ok(gate >= 0 && gate < m.content_scripts.indexOf(entry), 'nav-gate.js runs first');
});

test('slate-boot: the way back flies the player\'s whole picture box, not the picture inside it (JY-3)', () => {
  const src = read('src', 'slate-boot.js'), swap = src.slice(src.indexOf("addEventListener('pageswap'"), src.indexOf('function handoff()'));
  const pic = swap.slice(swap.indexOf('const pic ='), swap.indexOf('\n', swap.indexOf('const pic =')));
  assert.ok(pic.indexOf('.bpx-player-video-area') > 0 && pic.indexOf('.bpx-player-video-area') < pic.indexOf('.bpx-player-video-wrap'), 'the black rounded box goes with the picture');
  assert.ok(pic.indexOf("getElementById('btr-slate-poster')") > 0 && pic.indexOf("getElementById('btr-slate-poster')") < pic.indexOf('.bpx-player-video-area'), 'the cover first while it is still up');
  // B 站's black stand-in under the player leaves the still as well, and is given back when the page is shown again.
  const back = swap.slice(swap.indexOf("kindOf(to) === 'home'"));
  assert.match(back, /const stand = document\.getElementById\('bilibili-player-placeholder-top'\);/);
  assert.match(back, /stand\.style\.setProperty\('visibility', 'hidden', 'important'\);/);
  assert.match(back, /addEventListener\('pageshow', \(\) => \{ if \(was\[0\]\) stand\.style\.setProperty\('visibility', \.\.\.was\); else stand\.style\.removeProperty\('visibility'\); \}, \{once: true\}\);/);
  assert.ok(back.indexOf('const stand') < back.indexOf('return;'), 'only on the way home, before the still is taken');
});

test('slate-boot: no inline script, no prefetch, no per-tab new-tab fallback', () => {
  const src = read('src', 'slate-boot.js').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  // The extension's CSP refuses inline scripts a content script inserts: the shim lives in slate-bfcache.js.
  assert.ok(!/createElement\('script'\)/.test(src), 'no <script> elements from the isolated world');
  assert.ok(!/speculationrules/.test(src), 'a hover never downloads a video page');
  assert.ok(!/MISS_LIMIT|btr-slate-misses'\)\)/.test(src) && !/sessionStorage\.setItem\(MISSES/.test(src), 'Back never switches a tab to new tabs');
});

test('travel: laid out at the player, scaled back onto the pressed card, corners and strip counter-scaled', () => {
  const at = {l: 100, t: 300, w: 320, h: 180}, to = {left: 24, top: 88, width: 1280, height: 720};
  const t = core.travel(at, to, {from: .985, rc: 12, rp: 18});
  // FLIP: the copy is the player's size; the first frame puts it over the card (pressed to .985 about its centre).
  assert.equal(t.frames[0].transform, 'translate(78.4px,213.35px) scale(0.24625,0.24625)');
  assert.equal(t.frames[0].transformOrigin, '0 0');
  assert.equal(t.frames[0].borderRadius, '48.731px / 48.731px', 'the card\'s 12px corners at a quarter of the size');
  assert.equal(t.frames[1].transform, 'none', 'it lands at its own box: nothing scaled up, nothing blurred');
  assert.equal(t.frames[1].borderRadius, '18px');
  assert.deepEqual(t.strip, [{transform: 'scaleY(4.060914)'}, {transform: 'none'}]);
  // The slate-boot side: laid out at the player's box in the task that starts the animation.
  const src = read('src', 'slate-boot.js'), go = src.slice(src.indexOf('function startTravel('), src.indexOf('function unhold('));
  assert.ok(go.indexOf("Object.assign(el.style, {left: dest.left + 'px'") > 0 && go.indexOf("Object.assign(el.style, {left: dest.left + 'px'") < go.indexOf('el.animate(t.frames'));
  // Only transform, radius and shadow move: nothing that needs layout.
  for (const f of t.frames) for (const k of Object.keys(f)) assert.ok(['transform', 'transformOrigin', 'borderRadius', 'boxShadow'].includes(k), k);
  assert.equal(core.travel({l: 0, t: 0, w: 0, h: 0}, to), null);
  assert.equal(core.travel(at, null), null);
});

test('slate.css: the held cover shows only once decoded, with nothing painted behind it', () => {
  const css = read('src', 'slate.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = sel => { const i = css.indexOf(sel + '{'); assert.ok(i >= 0, `no rule ${sel}`); return css.slice(i, css.indexOf('}', i)); };
  const base = rule('html[data-btr-slate~=home][data-btr-leaving] #btr-slate-held');
  assert.match(base, /visibility:hidden/); assert.match(base, /background:transparent/); assert.doesNotMatch(base, /--sl-sunk/);
  assert.match(rule('html[data-btr-slate~=home][data-btr-leaving] #btr-slate-held[data-btr-ready]'), /visibility:visible/);
  // Less motion: a still acknowledgement, nothing scales or runs.
  assert.match(rule('html[data-btr-slate~=home][data-btr-leaving=still] #btr-slate-held'), /animation:none/);
  // The pink running strip on the cover is gone for good: the sheet under it is the loading state.
  assert.doesNotMatch(css, /#btr-slate-held i(?![a-z])|sl-held-load|sl-held-glow|--sl-pink\);\s*transform:translateX/);
});

test('slate.css: the first frame of a video page uses only the sizes slate-boot.js sets, under html[data-btr-studio-early]', () => {
  const css = read('src', 'slate.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const boot = read('src', 'slate-boot.js');
  const set = JSON.parse(boot.match(/STUDIO_VARS = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
  const early = css.split('}').filter(b => b.includes('[data-btr-studio-early]'));
  assert.ok(early.length >= 8, 'the core rules are there');
  for (const b of early) for (const [, v] of b.matchAll(/var\(--btr-st-([\w-]+)/g)) assert.ok(set.includes(v), `--btr-st-${v} is set before studio.js runs`);
  // studio.js writes the same variables (studio.js VARS), and the 宽屏 sizes, which only B 站's player switches on later.
  const studioVars = JSON.parse(read('src', 'studio.js').match(/const VARS = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
  assert.deepEqual([...set].sort(), studioVars.filter(v => !['full', 'full-height', 'lead'].includes(v)).sort());
  // The prediction is the studio geometry itself: a 1728×1000 window gets a player that fits under the capsule.
  const g = studioCore.geometry({vw: 1728, vh: 1000, top: 88, title: 92, rail: 0, gutter: 58});
  assert.ok(g.player > 1000 && g.player + g.rail + g.gap + g.pad + g.padRight === 1728);
});

/** Specificity of one complex selector as [ids, classes/attributes/pseudo-classes, types] (enough for slate.css). */
function specificity(sel) {
  const spec = [0, 0, 0];
  let s = sel.replace(/::[\w-]+(\([^)]*\))?/g, () => { spec[2]++; return ' '; });
  // :not()/:is()/:has() count as their most specific argument.
  s = s.replace(/:(?:not|is|has)\(((?:[^()]|\([^()]*\))*)\)/g, (_, inner) => {
    const best = inner.split(',').map(x => specificity(x.trim())).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0];
    for (let i = 0; i < 3; i++) spec[i] += best[i];
    return ' ';
  });
  spec[0] += (s.match(/#[\w-]+/g) || []).length;
  spec[1] += (s.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g) || []).length;
  spec[2] += (s.replace(/\[[^\]]+\]/g, '').match(/(?:^|[\s>+~])[a-z][\w-]*/gi) || []).length;
  return spec;
}
const outranks = (a, b) => { const x = specificity(a), y = specificity(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

test('slate.css: the video page capsule rules outrank the general capsule rules', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'slate.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = css.split('}').map(b => b.split('{')[0].trim());
  const find = re => { const r = rules.find(x => re.test(x)); assert.ok(r, `no rule ${re}`); return r; };
  const general = find(/^html\[data-btr-slate\]:not\(\[data-btr-slate~=other\]\) \.bili-header__bar:not\(#btr-none\)$/);
  const watch = find(/~=watch\].* \.bili-header__bar:not\(#btr-none\)$/);
  assert.ok(outranks(watch, general) > 0, `${watch} must outrank ${general}`);
  const search = find(/^html\[data-btr-slate\]:not\(\[data-btr-slate~=other\]\) \.bili-header__bar :is\(\.center-search-container,\.menu-center\)$/);
  const watchSearch = find(/~=watch\].* \.bili-header__bar :is\(\.center-search-container,\.menu-center\)$/);
  assert.ok(outranks(watchSearch, search) > 0, `${watchSearch} must outrank ${search}`);
  assert.deepEqual(specificity('html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar:not(#btr-none)'), [1, 3, 1]);
});

test('slate-boot: the handoff is written only when the video opens in this tab; no lasting new-tab switch', () => {
  // The capture point (pageswap) records where the cover really is, so the video page goes on from there.
  const swap = fs.readFileSync(path.join(__dirname, '..', 'src', 'slate-boot.js'), 'utf8');
  assert.match(swap.slice(swap.indexOf("addEventListener('pageswap'")), /placed/);
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'slate-boot.js'), 'utf8');
  const click = src.slice(src.indexOf("addEventListener('click'"));
  assert.ok(click.indexOf('sameTab()') > 0 && click.indexOf('sameTab()') < click.indexOf('sessionStorage.setItem(HANDOFF'));
  // The anchor's own navigation, in this tab (a prerendered page can be activated; location.assign would not do that):
  // its target is set to _self for this click and given back afterwards.
  const handler = click.slice(0, click.indexOf("addEventListener('pageshow'"));
  assert.doesNotMatch(handler, /location\.assign|location\.href\s*=/);
  assert.match(handler, /a\.setAttribute\('target', '_self'\);\n\s*setTimeout\(\(\) => \{ if \(a\.getAttribute\('target'\) === '_self'\) a\.setAttribute\('target', target\); \}\);/);
  // A second click while the page is being left is swallowed (no second navigation, no second flight).
  assert.match(handler, /if \(leavingTo && held\) \{ e\.preventDefault\(\); return; \}/);
  assert.ok(handler.indexOf('if (leavingTo && held)') < handler.indexOf('sessionStorage.setItem(HANDOFF'));
  // Middle, ⌘, Ctrl, Shift and Alt clicks are the browser's: a new tab, no flight.
  assert.match(handler, /e\.button !== 0 \|\| e\.metaKey \|\| e\.ctrlKey \|\| e\.shiftKey \|\| e\.altKey\) return release\(\);/);
  assert.ok(!/localStorage\.setItem\([^)]*(NO_BFCACHE|no-bfcache)/.test(src), 'a missed cache never switches every tab to new tabs');
});

test('manifest: the redesign switches on at document_start, its styles are scoped, no new permissions', () => {
  const root = path.join(__dirname, '..');
  const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const boot = m.content_scripts.find(c => c.js.includes('src/slate-boot.js'));
  assert.equal(boot.run_at, 'document_start'); assert.equal(boot.world, 'ISOLATED');
  assert.ok(boot.js.indexOf('src/slate-core.js') < boot.js.indexOf('src/slate-boot.js'));
  // Every stylesheet the manifest injects (slate.css with slate-boot.js; slate-watch.css and slate-home.css with their
  // page kinds' entries).
  const sheets = [...new Set(m.content_scripts.flatMap(c => c.css || []))];
  assert.ok(['src/slate.css', 'src/slate-watch.css', 'src/slate-home.css'].every(c => sheets.includes(c)), sheets.join());
  for (const css of sheets) {
    let text = fs.readFileSync(path.join(root, css), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // Validate each complete @scope block, including nested CSS and media.
    // Selectors before AND after its matching closing brace must pass the
    // regular per-selector gate. An unclosed block must not hide a rule.
    const scopes = new Set([
      '@scope (html[data-btr-slate~=home])',
      '@scope (html[data-btr-slate~=watch])',
      '@scope (html[data-btr-slate~=watch][data-btr-cinema])',
      '@scope (html[data-btr-slate~=watch][data-btr-cinema=wide])',
      '@scope (html:is([data-btr-slate~=home],[data-btr-slate~=watch],[data-btr-surface=playlist],[data-btr-surface=episode]))',
      '@scope (html[data-btr-slate~=watch],html[data-btr-surface=playlist],html[data-btr-surface=episode])',
      // 消息中心 (slate-message.css): only once slate-surface.js names the route, never with the redesign off.
      '@scope (html[data-btr-surface=message])'
    ]);
    while (text.includes('@scope')) {
      const start = text.indexOf('@scope'), brace = text.indexOf('{', start);
      assert.ok(brace > start && scopes.has(text.slice(start, brace).trim()), css + ': invalid scope');
      let end = brace + 1, depth = 1;
      for (; end < text.length && depth; end++) {
        if (text[end] === '{') depth++;
        if (text[end] === '}') depth--;
      }
      assert.equal(depth, 0, css + ': unclosed @scope');
      text = text.slice(0, start) + text.slice(end);
    }
    // Resolve one level of explicit & nesting only under a validated home
    // selector. Stray &, other ancestors and sibling escapes still fail.
    text = text.replace(/^(html\[data-btr-slate~=home\][^{},\n]* :is\([^\n{}]+\)) \{\n((?:[^{}]*\{[^{}]*\}\s*)+)\}/gm,
      (_, parent, body) => {
        assert.ok(parent.endsWith(',#btr-flow-feed)'), parent);
        return body.replace(/^\s*& (?=[.:\[])/gm, parent + ' ');
      });
    // Every rule that targets B 站's page must sit behind the redesign's own attribute.
    for (const block of text.split('}')) {
      const sel = block.split('{')[0].trim();
      if (!sel || sel.startsWith('@') || /^(from|to|\d+%)/.test(sel) || !block.includes('{')) continue;
      const parts = []; let depth = 0, cur = '';
      for (const ch of sel) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur.trim()); cur = ''; } else cur += ch; }
      parts.push(cur.trim());
      for (const p of parts) assert.ok(/^(html\[data-btr-slate|::view-transition|#btr-[\w-]+|\.btr-[\w-]+|@property)/.test(p) || /^(--|[a-z-]+:)/.test(p), `${css}: unscoped selector "${p}"`);
    }
  }
  assert.deepEqual(m.permissions, ['storage','alarms','system.memory','scripting','activeTab']);
});

test('slate-boot: the flight lands on the player studio.js lays out, a long title counted as one line', () => {
  const src = read('src', 'slate-boot.js');
  const geometry = src.slice(src.indexOf('function geometry()'), src.indexOf('function titleGuess('));
  assert.match(geometry, /studioCore\.titleRoom\(info\)/, 'the parsed title block is measured as studio.js measures it');
  const guess = src.slice(src.indexOf('function titleGuess('), src.indexOf('function target()'));
  assert.doesNotMatch(guess, /measureText|lines/, 'before the title is parsed: one line, whatever the card said');
  assert.match(guess, /32 \+ \(vw >= 1600 \? 40 : 36\) \+ 28/);
});

test('slate-boot: a Back that reloads the homepage flies home only while the feed is put back', () => {
  const src = read('src', 'slate-boot.js');
  const click = src.slice(src.indexOf("addEventListener('click'"));
  assert.ok(click.indexOf('sessionStorage.setItem(RETURN') > click.indexOf('if (!m || !sameTab()) return release();'), 'the card\'s place is kept only for a video opened in this tab');
  const back = src.slice(src.indexOf('function backHome('), src.indexOf('function cardFor('));
  assert.ok(back.indexOf('returnTo(vt') >= 0 && back.indexOf('returnTo(vt') < back.indexOf("'late'"));
  const ret = src.slice(src.indexOf('function returnTo('));
  assert.match(ret.slice(0, 400), /hasAttribute\('data-btr-feed-restore'\)/, 'never into a feed that was rebuilt with other cards');
  assert.match(ret, /> 3000/, 'the copy gives way after three seconds at most');
});

test('slate.css: the captured homepage shows a settled strip; the video page changes its top once', () => {
  const css = read('src', 'slate.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = css.split('}').map(b => b.split('{'));
  const body = re => { const r = rules.find(([sel]) => re.test(sel.trim())); assert.ok(r, `no rule ${re}`); return r[1] || ''; };
  // pageswap: the sheet's meter is a complete, quiet one in the still the browser shows until the video page is drawn:
  // it steps to 2 without a transition and stops breathing.
  assert.match(body(/^#btr-slate-scrim\[data-btr-swapped\] \.bk-meter$/), /--btr-ld-n0:2/);
  assert.match(body(/^#btr-slate-scrim\[data-btr-swapped\] \.bk-meter b$/), /transition:none/);
  // The capsule's entries wait for the full header (its search field), with a limit.
  assert.match(body(/\.bili-header__bar:not\(:has\(\.center-search-container input\)\)>\*$/), /animation:sl-dock-late [^;]* [1-9]\d*(\.\d+)?s both/);
  // B 站's own entries replace the remembered face in place, in one frame: no second fade (K2).
  assert.match(body(/\.bili-header__bar:has\(\.center-search-container input\)>\*$/), /^animation:none$/);
  assert.match(css, /@keyframes sl-dock-late\{from\{opacity:0\}to\{opacity:1\}\}/);
  // Until the header is complete the remembered width is the capsule's maximum as well as its minimum: a header still
  // filling in does not widen it and shrink back.
  const hold = rules.find(([sel]) => /\.bili-header__bar:not\(#btr-none\):not\(:has\(:is\(\.header-avatar-wrap,\.header-avatar-unlogin-wrap\)\)\)$/.test(sel.trim()));
  assert.ok(hold, 'a hold until the avatar is in');
  assert.match(hold[1], /^max-width:var\(--sl-dock-min,calc\(100vw - 48px\)\)!important$/);
  assert.match(hold[0], /~=watch\]/);
  const general = rules.find(([sel]) => sel.trim() === 'html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar:not(#btr-none)');
  assert.ok(outranks(hold[0].trim(), general[0].trim()) > 0, 'outranks the general max-width');
  // slate-boot.js measures the complete header only, once per header, in the shared pass (after the frame's layout),
  // and watches the bar until it is complete.
  const src = read('src', 'slate-boot.js');
  const measure = src.slice(src.indexOf('function dockSize('), src.indexOf('let dockMin'));
  assert.match(measure, /if \(!fullBar\(bar\)\) return null;/);
  assert.match(src, /const fullBar = bar => !!bar\.querySelector\(':is\(\.header-avatar-wrap,\.header-avatar-unlogin-wrap\)'\)/);
  const sync = src.slice(src.indexOf('function syncDock('), src.indexOf('const fullBar'));
  assert.match(sync, /measureSoon\(\)/);
  assert.doesNotMatch(sync, /dockSize\(|getBoundingClientRect/, 'no layout read inside the task that changed the header');
  const soon = src.slice(src.indexOf('function measureSoon('), src.indexOf('function dockSize('));
  assert.match(soon, /bar === measured \|\| !fullBar\(bar\) \|\| !capsulePage\(\)\) return;/);
  assert.match(soon, /FRAME\.request\('slate-boot-dock', \{read: \(\) => \{[\s\S]*dockSize\(b\)[\s\S]*\}, write: keepDock\}\)/);
});

test('slate-boot: a move inside the page is followed up at the next frame, not inside B 站\'s task', () => {
  const src = read('src', 'slate-boot.js');
  // lifecycle.js's route bus (one Navigation API listener for every script); its own listeners only without it.
  assert.match(src, /if \(LC\?\.onRoute\) LC\.onRoute\(applySoon\);/);
  assert.match(src, /navigation\.addEventListener\('navigatesuccess', applySoon\)/);
  assert.match(src, /addEventListener\('popstate', applySoon\)/);
  assert.doesNotMatch(src, /addEventListener\('(?:navigatesuccess|popstate)', apply\)/);
  const soon = src.slice(src.indexOf('function applySoon('), src.indexOf('if (LC?.onRoute)'));
  assert.match(soon, /requestAnimationFrame\(run\)/); assert.match(soon, /setTimeout\(run, \d+\)/, 'a hidden tab still catches up');
});

test('slate.css: the rail is held by a plain rule until 「脉络」 is decided and the rail is ready, then fades in once', () => {
  const css = read('src', 'slate.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const RAIL = '.video-container-v1>.right-container .right-container-inner';
  // Selector lists split at their own commas, not those inside :not(…) / :is(…).
  const list = sel => { const out = []; let depth = 0, cur = ''; for (const c of sel) { if (c === ',' && !depth) { out.push(cur.trim()); cur = ''; continue; } depth += c === '(' ? 1 : c === ')' ? -1 : 0; cur += c; } return [...out, cur.trim()]; };
  const rules = [];
  for (const b of css.split('}')) {
    const [sel, body] = b.split('{').map(x => (x || '').trim());
    if (!sel || !body) continue;
    for (const one of list(sel)) if (one.includes(RAIL)) rules.push([one, body]);
  }
  // Nothing holds the rail with an animation's delay: Chrome paints the rail anyway while the delay runs.
  assert.doesNotMatch(css, /sl-rail-late/);
  for (const [sel, body] of rules) assert.doesNotMatch(body, /animation:[^;]*\d+m?s\s+\d/, `${sel}: no delayed animation`);
  // Held until both are there: the decision (slate-boot.js) and every part slate-watch.js draws or sizes final
  // (html[data-btr-sl-railready]), so the rail comes in as one even when the decision comes first (a revisit).
  assert.doesNotMatch(css, /:not\(\[data-btr-sl-outline\]\)/, 'never held on the decision alone');
  const held = rules.filter(([sel]) => /:not\(\[data-btr-sl-outline\]\[data-btr-sl-railready\]\)/.test(sel));
  const fade = rules.filter(([, b]) => /animation:sl-rail-in/.test(b));
  const shown = rules.filter(([sel]) => /\[data-btr-sl-railshown\]/.test(sel));
  for (const [, body] of shown) assert.equal(body, 'animation:none!important');
  for (const [sel, body] of fade) {
    assert.match(body, /^animation:sl-rail-in var\(--sl-dur-2\) var\(--sl-ease-out\) both$/, 'no delay: it starts as the decision is written');
    // The attribute's presence only: a later change of plan or a move to another video never restarts it.
    assert.match(sel, /\[data-btr-sl-outline\]\[data-btr-sl-railready\]/); assert.doesNotMatch(sel, /data-btr-sl-outline=/);
  }
  for (const [sel] of [...held, ...fade]) {
    assert.match(sel, /\[data-btr-studio\]:not\(\[data-btr-studio-edit\]\)/, 'only while the layout arranges the rail');
    assert.doesNotMatch(sel, /hydrated|server-rendered|rail-tab/, `${sel}: the hold waits for nothing else`);
  }
  // Without the byline: the rail as a whole, hidden (no click reaches it) and transparent where the fade starts.
  const whole = held.find(([sel]) => sel.endsWith(RAIL) && /:not\(\[data-btr-sl-byline\]\)/.test(sel));
  assert.equal(whole?.[1], 'visibility:hidden;opacity:0');
  assert.ok(fade.some(([sel]) => sel.endsWith(RAIL) && /:not\(\[data-btr-sl-byline\]\)\[data-btr-sl-outline\]\[data-btr-sl-railready\]/.test(sel)));
  // With the byline: everything under the rail is hidden by visibility, which reaches through display:contents and
  // whatever else B 站 puts in between, except the UP card, whose place on the byline is final from the first frame.
  const by = held.filter(([sel]) => /\[data-btr-sl-byline\]:not/.test(sel));
  assert.ok(by.some(([sel, body]) => sel.endsWith(RAIL) && body === 'visibility:hidden'));
  assert.ok(by.some(([sel, body]) => sel.endsWith(`${RAIL}>.up-panel-container`) && body === 'visibility:visible'));
  // The boxes that paint fade, and start from 0: the rail's own children and the held place, and the children of every
  // wrapper studio.js flattens (an opacity on a display:contents box reaches nothing; that hid nothing before).
  const zero = by.filter(([, body]) => body === 'opacity:0').map(([sel]) => sel.slice(sel.indexOf(RAIL) + RAIL.length));
  const fadeBy = fade.filter(([sel]) => /\[data-btr-sl-byline\]\[data-btr-sl-outline\]\[data-btr-sl-railready\]/.test(sel)).map(([sel]) => sel.slice(sel.indexOf(RAIL) + RAIL.length));
  assert.deepEqual(fadeBy, zero, 'the fade starts on exactly the boxes held at 0');
  const studio = read('src', 'studio.js');
  const flat = studio.match(/\$\{INNER\} :is\(([^)]*)\)\{display:contents!important\}/)[1].split(',');
  assert.deepEqual(flat.sort(), ['.rcmd-tab', '.video-pod-above-modules', '.video-pod-above-modules__inner']);
  assert.ok(zero.includes('::before'));
  const direct = zero.find(t => t.startsWith('>:not('));
  for (const w of ['.up-panel-container', '.video-pod-above-modules', '.rcmd-tab']) assert.ok(direct.includes(w), `${w} is not faded as a box`);
  assert.ok(zero.includes('>:is(.video-pod-above-modules,.rcmd-tab)>:not(.video-pod-above-modules__inner)'));
  assert.ok(zero.includes('>.video-pod-above-modules>.video-pod-above-modules__inner>*'));
  // Once shown, nothing replays on any of them (#btr-sl-outline keeps its own fade).
  for (const t of ['', '::before', '>:is(.video-pod-above-modules,.rcmd-tab)>:not(.video-pod-above-modules__inner)', '>.video-pod-above-modules>.video-pod-above-modules__inner>*'])
    assert.ok(shown.some(([sel]) => sel.endsWith(RAIL + t)), `nothing replays on ${t || 'the rail'}`);
  assert.match(css, /@keyframes sl-rail-in\{from\{opacity:0\}to\{opacity:1\}\}/);
  // slate-boot.js marks the end of the fade, and only on a video page with a decision.
  const src = read('src', 'slate-boot.js');
  // J-04: the mark waits until no part of the rail is still fading; each region gets its own mark when its fade ends.
  const settle = src.slice(src.indexOf('const railFading ='), src.indexOf('/* A blank leaves once'));
  assert.match(settle, /document\.querySelector\(RAIL\)\?\.getAnimations\?\.\(\{subtree: true\}\)/);
  assert.doesNotMatch(settle, /document\.getAnimations/);
  assert.match(settle, /a\.animationName === 'sl-rail-in' && a\.playState === 'running'/);
  assert.match(settle, /if \(mark\) rootWrite\(\{\[mark\[1\]\]: ''\}\);/);
  assert.match(settle, /FRAME\.request\('slate-rail-end', \{read: railFading,/);
  assert.match(src.slice(src.indexOf('function railShown(')), /^function railShown\(\) \{ if \(revealing\(\)\) put\(\{\[RAIL_SHOWN\]: ''\}\); \}/);
  assert.match(src, /const revealing = \(\) => kind === 'watch' && html\.hasAttribute\(OUTLINE\) && html\.hasAttribute\(RAIL_READY\);/);
  // The 800ms fallback for railshown starts only once the fade can have started (decided and ready), never before.
  const soon = src.slice(src.indexOf('function railSoon('), src.indexOf('function railCap('));
  assert.match(soon, /!revealing\(\)\) return;/);
  // A script that never says ready cannot hold the rail: slate-boot.js says it itself at slate-core railReadyAt.
  const cap = src.slice(src.indexOf('function railCap('), src.indexOf("document.addEventListener('animationend'"));
  assert.match(cap, /core\.railReadyAt\(\{decidedAt, loadedAt\}\)/);
  assert.match(cap, /put\(\{\[RAIL_READY\]: ''\}\)/);
  assert.match(cap, /addEventListener\('DOMContentLoaded', \(\) => \{ loadedAt = performance\.now\(\); railCap\(\); \}/);
  // A decision kept from then on is one the reader has seen: the rail is up only once it is decided and ready.
  assert.match(src, /const railUp = \(\) => revealing\(\) && /);
  assert.match(src, /if \(railUp\(\)\) shownPage = page;/);
});

test('slate-core railReadyAt: slate-boot gives up on slate-watch a while after the decision and after parsing', () => {
  const at = core.railReadyAt;
  assert.equal(at({decidedAt: 500, loadedAt: -1}), -1, 'still parsing: slate-watch.js has not run yet');
  assert.equal(at({decidedAt: 500}), -1);
  assert.equal(at({decidedAt: 500, loadedAt: 900}), 900 + core.RAIL_READY_AFTER_LOAD);
  assert.equal(at({decidedAt: 6000, loadedAt: 900}), 6000 + core.RAIL_READY_AFTER_DECISION);
  assert.ok(core.RAIL_READY_AFTER_DECISION >= 1000 && core.RAIL_READY_AFTER_LOAD >= 2000);
});

test('slate.css + slate-boot: the byline row waits for its UP card to be parsed', () => {
  const css = read('src', 'slate.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /html\[data-btr-slate~=watch\]\[data-btr-sl-byline\]:not\(\[data-btr-sl-upin\]\) #arc_toolbar_report\{visibility:hidden\}/);
  const src = read('src', 'slate-boot.js'), pw = src.slice(src.indexOf('function parseWatch('), src.indexOf('parseWatch();'));
  // Set when the card has been parsed, at DOMContentLoaded at the latest, and at once when nothing is parsed here.
  assert.match(pw, /\{ if \(kind === 'watch'\) upIn\(\); return; \}/);
  // Another kind of page gets the mark only when a move inside it leads to a video page (C10: no write on the homepage).
  assert.match(src, /if \(kind === 'watch' && document\.readyState !== 'loading'\) upIn\(\);/);
  // A single UP's card only once its buttons are in too (a stalled stream once showed the avatar alone for 3.6s).
  assert.match(pw, /const n = document\.querySelector\(UP_CARD\); if \(n && \(parsed\(n\) \|\| \(n\.querySelector\(UP_NAME\) && \(n\.matches\('\.members-info-container'\) \|\| n\.querySelector\(UP_REST\)\)\)\)\) up = true;/);
  assert.match(src, /UP_REST = '\.upinfo-btn-panel'/);
  // Written with the frame's other <html> writes (C10), once.
  assert.match(src, /const upIn = \(\) => \{ if \(!upSent && !html\.hasAttribute\(UP_IN\)\) \{ upSent = true; rootWrite\(\{\[UP_IN\]: ''\}\); \} \};/);
  assert.match(pw, /'DOMContentLoaded', \(\) => \{ look\(\); upIn\(\); watcher\.disconnect\(\); \}/);
  assert.match(src, /UP_CARD = '\.video-container-v1>\.right-container \.right-container-inner>:is\(\.up-panel-container,\.members-info-container\)'/);
});

test('「脉络」 waits for the player\'s answer: about 1.5s past hydration, never past 6s from the response (K1)', () => {
  const w = core.outlineWait;
  assert.equal(w({known: true, waited: 100, first: true}), 0, 'known: decide now');
  assert.equal(core.VP_LAST, 6000); assert.equal(core.VP_GRACE, 1500); assert.equal(core.VP_ASK, 2000); assert.equal(core.VP_WAIT, 2400); assert.equal(core.VP_CAP, 5000);
  // First video of the document, before hydration: nothing says there will be no request; a request is waited for.
  assert.equal(w({waited: 2400, first: true}), 3600);
  // Before hydration a request gets its usual 2s to answer (F5: the rail is not held for a late hydration as well).
  assert.equal(w({waited: 2400, first: true, pending: true, askedFor: 300}), 1700);
  assert.equal(w({waited: 2400, first: true, askedFor: 1900}), 100, 'answered or not, 2s after it went out');
  assert.equal(w({waited: 5900, first: true, pending: true, askedFor: 300}), 100, 'never past the cap');
  // Hydrated: the wait ends at hydration + 1.5s, or the request + 2s when that is later, whichever way the request is.
  assert.equal(w({waited: 3000, first: true, hydratedFor: 100}), 1400, 'hydrated, nothing asked: 1.5s');
  assert.equal(w({waited: 3700, first: true, pending: true, hydratedFor: 500, askedFor: 200}), 1800, 'a request just sent gets 2s');
  assert.equal(w({waited: 3700, first: true, pending: true, hydratedFor: 500, askedFor: 1900}), 1000, 'an old request: hydration + 1.5s');
  assert.equal(w({waited: 4500, first: true, pending: true, hydratedFor: 1600, askedFor: 2100}), 0, 'a slow player API no longer holds the rail for seconds');
  // Seen: hydrated at 2392, the request at 3004 (+612); logged out, hydrated at 1567, the request at 2996 (+1429).
  assert.ok(w({waited: 2853, first: true, hydratedFor: 461}) > 612 - 461);
  assert.ok(w({waited: 2595, first: true, hydratedFor: 1028}) > 0, 'still waiting 1028ms after hydration');
  assert.equal(w({waited: 4100, first: true, hydratedFor: 1500}), 0);
  assert.equal(w({waited: 5500, first: true, hydratedFor: 100}), 500, 'the grace never runs past the cap');
  assert.equal(w({waited: 3400, first: true, ended: true, hydratedFor: 200}), 0, 'a request that ended without an answer: none is coming');
  assert.equal(w({waited: 3400, first: true, ended: true}), 0);
  assert.equal(w({waited: 3400, first: true, ended: true, pending: true}), 2600, 'another one still on its way');
  // The hard cap, from the document's response: the rail must be seen.
  assert.equal(w({waited: 5900, first: true, pending: true}), 100);
  assert.equal(w({waited: core.VP_LAST, first: true, pending: true}), 0);
  assert.equal(w({waited: 7000, first: true}), 0);
  // A move inside the page: B 站 asks ahead, so the answer is usually there; else 2.4s, or as long as one is coming.
  assert.equal(w({waited: 0}), 2400);
  assert.equal(w({waited: 2400}), 0);
  assert.equal(w({waited: 2400, pending: true}), 2600);
  assert.equal(w({waited: 1000, ended: true}), 1400, 'an ended request counts on the first video only (B 站 asks ahead for other parts)');
});

test('chapter index: a part seen with chapters is marked as having none only on two answers in a row (R42F-4)', () => {
  const l = core.vpLearn;
  assert.deepEqual(l({had: null, n: 0, cid: '9'}), {write: true, mark: null}, 'a new part: taken as it is');
  assert.deepEqual(l({had: 1, n: 0, cid: '9'}), {write: true, mark: null});
  assert.deepEqual(l({had: 10, n: 12, cid: '9', marked: '9'}), {write: true, mark: null}, 'chapters again: the mark goes');
  assert.deepEqual(l({had: 10, n: 0, cid: '9'}), {write: false, mark: '9'}, 'one answer without view_points: kept, marked');
  assert.deepEqual(l({had: 10, n: 0, cid: '9', marked: '9'}), {write: true, mark: null}, 'the same cid again: taken');
  assert.deepEqual(l({had: 10, n: 1, cid: '7', marked: '9'}), {write: false, mark: '7'}, 'another cid starts over');
  // The marks: a few, newest last, nothing but cids.
  let raw = null;
  for (let i = 0; i < 25; i++) raw = core.vpMarkSet(core.vpMarks(raw), `BV${i}`, String(i));
  const m = core.vpMarks(raw);
  assert.equal(Object.keys(m).length, 20); assert.equal(m.BV24, '24'); assert.equal(m.BV0, undefined);
  assert.equal(core.vpMarkSet(m, 'BV24', '24'), null, 'unchanged: nothing written');
  assert.equal(JSON.parse(core.vpMarkSet(m, 'BV24', null)).BV24, undefined);
  assert.deepEqual(core.vpMarks('{"a":{"x":1},"b":"12"}'), {b: '12'});
  // slate-boot.js asks before it writes the count, out of the page's way.
  const src = read('src', 'slate-boot.js'), learn = src.slice(src.indexOf('function remember('), src.indexOf('let learnt'));
  assert.match(learn, /FRAME\.later\(/);
  assert.match(learn, /core\.vpLearn\(\{had: out\.recall\(raw, key\), n, cid,/);
  assert.ok(learn.indexOf('if (!learn.write) return;') < learn.indexOf('out.remember(raw, key, n)'));
  assert.match(src, /VP_DROP = 'btr-slate-vp-drop'/);
});

test('「脉络」 on screen: only what the reader asked for, or what was foretold, may change it', () => {
  const k = core.outlineKeep;
  const up = (h, vp = null) => ({kind: 'up', height: h, vp}), none = {kind: 'none', height: 0}, ask = {kind: 'ask', height: 56}, ai = h => ({kind: 'ai', height: h});
  assert.equal(k(null, up(272), true), 'next', 'the first decision');
  assert.equal(k(none, up(272), false), 'next', 'not drawn yet: anything goes');
  assert.equal(k(none, up(272), true), 'prev', 'chapters that came too late never push the rail down');
  assert.equal(k(up(176), none, true), 'prev', 'nor take it away');
  assert.equal(k(up(272), up(272, [{from: 0, content: 'a'}]), true), 'next', 'the answer confirms what the index foretold: titles come in');
  assert.equal(k(up(176), up(240), true), 'prev', 'chapters changed since the index kept them: the block drawn stays, the new ones show next time');
  assert.equal(k(ask, ai(272), true), 'next', 'an outline made from the offer');
  assert.equal(k(none, ai(272), true), 'next', 'an outline made from the AI panel');
  assert.equal(k(up(272), ai(176), true), 'prev', 'the UP主\'s chapters win');
  assert.equal(k(none, ask, true), 'prev', 'AI switched on elsewhere: next time');
  assert.equal(k(ask, none, true), 'prev');
});

test('chapter index: a part opened before is decided at once, from its kept titles', () => {
  const OUT = require('../src/slate-outline-core.js');
  assert.equal(core.vpKey('BV1TmsS6DEwP', '1'), 'BV1TmsS6DEwP'); assert.equal(core.vpKey('BV1TmsS6DEwP', null), 'BV1TmsS6DEwP');
  assert.equal(core.vpKey('BV1TmsS6DEwP', '5'), 'BV1TmsS6DEwP/p5'); assert.equal(core.vpKey('', '1'), '');
  const vp = [{from: 0, content: '片头'}, {from: 90, content: '正片'}];
  let rows = core.vpRowsRemember(null, 'BV1a', vp);
  assert.deepEqual(core.vpRowsRecall(rows, 'BV1a'), vp);
  assert.equal(core.vpRowsRemember(rows, 'BV1a', vp), null, 'nothing new: nothing written');
  assert.equal(core.vpRowsRemember(rows, 'BV1b', [vp[0]]), null, 'a part without chapters keeps no titles');
  assert.equal(core.vpRowsRecall(rows, 'BV1b'), null); assert.equal(core.vpRowsRecall('[1]', 'BV1a'), null);
  rows = core.vpRowsRemember(rows, 'BV1b', vp);
  rows = core.vpRowsRemember(rows, 'BV1a', vp);
  assert.deepEqual(Object.keys(JSON.parse(rows)), ['BV1b', 'BV1a'], 'the newest last');
  // As many parts as the index keeps counts for, so a count is very rarely left without its titles.
  assert.equal(core.VP_ROWS_MAX, OUT.INDEX_MAX);
  for (let i = 0; i < core.VP_ROWS_MAX; i++) rows = core.vpRowsRemember(rows, `BVr${i}`, vp);
  assert.equal(Object.keys(JSON.parse(rows)).length, core.VP_ROWS_MAX);
  assert.equal(core.vpRowsRecall(rows, 'BV1a'), null, 'the oldest titles go first');
  // And never more than a bounded share of the page's storage, however long the titles.
  const long = Array.from({length: 40}, (_, i) => ({from: i * 60, content: '很长的章节标题'.repeat(6)}));
  let big = null;
  for (let i = 0; i < 60; i++) big = core.vpRowsRemember(big, `BVl${i}`, long, {chars: 50000});
  assert.ok(big.length <= 50000, String(big.length));
  assert.deepEqual(core.vpRowsRecall(big, 'BVl59'), long, 'the newest is always kept');
  assert.equal(core.vpRowsRecall(big, 'BVl0'), null);
  // Foretold: [] for a part with none (decided at once), its titles when they still count n, else nothing.
  const f = (n, r) => core.vpForetell(n, r, OUT.vpCount);
  assert.deepEqual(f(0, null), []); assert.deepEqual(f(1, null), []);
  assert.deepEqual(f(2, vp), vp);
  assert.equal(f(2, null), null, 'a count alone: wait for the player as on a first visit');
  assert.equal(f(3, vp), null, 'titles that no longer agree with the count');
  assert.equal(f(null, vp), null); assert.equal(f(-1, vp), null);
  // The counts are slate-outline-core's index, under the same keys.
  let idx = JSON.stringify(OUT.remember(null, 'BV1a/p2', OUT.vpCount(vp)));
  assert.equal(OUT.recall(idx, 'BV1a/p2'), 2); assert.equal(OUT.recall(idx, 'BV1a'), null);
  idx = JSON.stringify(OUT.remember(idx, 'BV1c', OUT.vpCount([])));
  assert.deepEqual(f(OUT.recall(idx, 'BV1c'), null), [], 'known to have none');
});

test('slate-boot: 「脉络」 waits for the player as slate-core says, plans with the window height, and keeps what is on screen', () => {
  const src = read('src', 'slate-boot.js');
  const fn = src.slice(src.indexOf('function planOutline('), src.indexOf('new MutationObserver(planOutline)'));
  assert.match(fn, /core\.outlineWait\(\{known: known !== null, waited: now - outlineFrom, pending, ended: outlineFirst && asked && !pending, first: outlineFirst,/);
  assert.match(fn, /askedFor: askedAt < 0 \? -1 : now - askedAt\}\)/);
  assert.match(fn, /outlineFrom = outlineFirst \? docAt : now;/, 'the first video counts from the response');
  assert.match(src, /let docAt = Math\.max\(0, Number\(navEntry\?\.responseStart\) \|\| 0\);/);
  assert.match(fn, /if \(wait > 0\) \{ outlineTimer = setTimeout\(planOutline, wait \+ 20\); return; \}/);
  // The planner is optional and gets the window's height at document_start, the same number for every plan.
  assert.match(src, /const VH = innerHeight;/);
  assert.match(fn, /const input = \{vp: known, vpn: null, idx, ai, vh: VH\};/);
  assert.match(fn, /OUT\(\)\?\.plan\?\.\(input\)/);
  assert.match(fn, /bvid, \.\.\.input, plan,/, 'slate-watch.js gets the same input with the decision');
  // What is on screen stays (outlineKeep), and the chapter index foretells a part opened before.
  assert.match(fn, /if \(core\.outlineKeep\(prev, next, shownPage === page\) === 'prev'\) return;/);
  assert.match(fn, /foretold = foretell\(store\)/);
  assert.match(fn, /const known = vp \|\| foretold;/);
  assert.match(src, /VP_IDX = 'btr-slate-vp-idx', VP_ROWS = 'btr-slate-vp-rows'/);
  const tell = src.slice(src.indexOf('function foretell('), src.indexOf('function remember('));
  assert.match(tell, /const n = out\.recall\(localStorage\.getItem\(VP_IDX\), key\);/);
  // The titles (the larger store) are parsed only for a part the index says had chapters.
  assert.match(tell, /core\.vpForetell\(n, n >= 2 \? core\.vpRowsRecall\(localStorage\.getItem\(VP_ROWS\), key\) : null, out\.vpCount\)/);
  const learn = src.slice(src.indexOf('function remember('), src.indexOf('let learnt'));
  assert.match(learn, /FRAME\.later\(/, 'learnt out of the way of the page');
  assert.match(learn, /out\.remember\(raw, key, n\)/);
  // A request that came and went between two calls counts as asked.
  assert.match(fn, /records\.some\(r => r\.attributeName === VP_PENDING\)\)\) \{ if \(!asked\) askedAt = now; asked = true; \}/);
  // Written now, in one call that sets the variable before the attribute that reveals the rail (put: vars first).
  assert.match(fn, /put\(\{\[OUTLINE\]: next\.kind\}, \{\[OUTLINE_H\]: `\$\{next\.height\}px`\}\);/);
  // The event goes out when the titles change too (the index foretold them, the player confirms).
  assert.match(fn, /JSON\.stringify\(outline\.vp\) !== JSON\.stringify\(next\.vp\)/);
  assert.match(src, /attributeFilter: \[VP, VP_KEY, VP_PENDING, HYDRATED\]/, 'decided again when the chapters arrive or change, a request goes or ends, Vue hydrates');
  assert.match(src, /OUTLINE_IDX = 'btr-slate-outline-idx', AI_FLAG = 'btr-slate-ai'/);
  // A move keeps the old decision on screen: the attribute goes only when this is no longer a video page.
  assert.equal((fn.match(/\[OUTLINE\]: null/g) || []).length, 1);
  assert.ok(fn.indexOf('[OUTLINE]: null') < fn.indexOf('const page ='));
  // The hard limit is a timer of slate-boot.js's own, not a stylesheet's: it writes a decision whatever happened.
  const cap = src.slice(src.indexOf('function armCap('), src.indexOf("/* ---------- video page: B 站's server text"));
  assert.match(cap, /put\(\{\[OUTLINE\]: 'none'\}, \{\[OUTLINE_H\]: '0px'\}\)/);
  assert.match(cap, /core\.VP_LAST \+ 250 \+ docAt - performance\.now\(\)/);
  assert.match(cap, /if \(bootPage\) armCap\(\);/);
  // A prerendered page counts from its activation.
  assert.match(cap, /function activated\(\) \{\n\s*docAt = Math\.max\(docAt, Number\(performance\.getEntriesByType\?\.\('navigation'\)\?\.\[0\]\?\.activationStart\)/);
  // The remembered tabs are mirrored under the names slate-watch.js stores them by.
  const watch = read('src', 'slate-watch.js');
  for (const key of ['btr-slate-rail-tab', 'btr-slate-rail-tab-pod']) { assert.ok(src.includes(`'${key}'`), key); assert.ok(watch.includes(`'${key}'`), `slate-watch.js stores ${key}`); }
});

test('slate-boot: the byline is decided once, before the first frame, and given back when the layout does not apply', () => {
  const src = read('src', 'slate-boot.js');
  assert.match(src, /LAYOUT_KEYS = \[[^\]]*'studioHidden'/, 'the hidden blocks are mirrored');
  const pre = src.slice(src.indexOf('function preLayout('), src.indexOf('function endEarly('));
  assert.match(pre, /if \(!bylineTried\)/);
  assert.match(pre, /core\.bylineEarly\(\{anchors: ANCHORS, player: g\.player, hidden: layout\.studioHidden\}\)/);
  const end = src.slice(src.indexOf('function endEarly('), src.indexOf('preLayout(true);\n'));
  assert.ok(end.indexOf('attrs[BYLINE] = null') > end.indexOf('if (studioActive()) return'), 'kept while the layout is on');
});

test('early decisions: chapters, outline index, remembered tab, byline', () => {
  const key = 'BV1TmsS6DEwP:43712447669', vp = '[{"from":0,"content":"片头"},{"from":90,"content":"正片"}]';
  assert.deepEqual(core.vpFor(vp, key, 'BV1TmsS6DEwP'), [{from: 0, content: '片头'}, {from: 90, content: '正片'}]);
  assert.deepEqual(core.vpFor('[]', key, 'BV1TmsS6DEwP'), [], 'known: none');
  assert.equal(core.vpFor(null, null, 'BV1TmsS6DEwP'), null, 'not known yet');
  assert.equal(core.vpFor(vp, 'BV1xK4y1Z7q9:1', 'BV1TmsS6DEwP'), null, 'another video\'s chapters');
  assert.deepEqual(core.vpFor(vp, key, 'av170001'), [{from: 0, content: '片头'}, {from: 90, content: '正片'}], 'an av address cannot be checked');
  assert.equal(core.vpFor('not json', key, 'BV1TmsS6DEwP'), null);
  assert.deepEqual(core.vpFor('[{"from":"x","content":"a"},{"from":3,"content":""},{"from":4,"content":"b"}]', key, 'BV1TmsS6DEwP'), [{from: 4, content: 'b'}]);
  const idx = JSON.stringify({BV1TmsS6DEwP: {n: 5, notes: 3, t: 1}, BV1xK4y1Z7q9: {notes: 1}});
  assert.deepEqual(core.outlineEntry(idx, 'BV1TmsS6DEwP'), {n: 5, notes: 3, t: 1});
  assert.equal(core.outlineEntry(idx, 'BV1xK4y1Z7q9'), null, 'an entry without a count');
  assert.equal(core.outlineEntry(idx, 'toString'), null);
  assert.equal(core.outlineEntry(null, 'BV1TmsS6DEwP'), null); assert.equal(core.outlineEntry('{', 'BV1TmsS6DEwP'), null); assert.equal(core.outlineEntry(idx, ''), null);
  for (const tab of ['pod', 'next', 'brief', 'danmaku']) assert.equal(core.memTab(tab), tab);
  assert.deepEqual([...core.RAIL_TABS], ['pod', 'next', 'brief', 'danmaku']);
  // The 工作台 tab is gone: remembered from before, it reads as no memory (选集 or 接下来 applies).
  for (const bad of ['work', 'ai', '', null, undefined, '"><x', 'a b', 'x'.repeat(30), 'Pod']) assert.equal(core.memTab(bad), '', String(bad));
  assert.equal(core.bylineEarly({anchors: true, player: 974}), true);
  assert.equal(core.bylineEarly({anchors: true, player: 814}), false, 'too narrow for the card beside the buttons');
  assert.equal(core.bylineEarly({anchors: false, player: 1262}), false);
  assert.equal(core.bylineEarly({anchors: true, player: 1262, hidden: ['up']}), false);
  assert.equal(core.bylineEarly({anchors: true, player: 1262, hidden: ['toolbar']}), false);
  assert.equal(core.bylineEarly({anchors: true, player: core.BYLINE_MIN_PLAYER, hidden: ['pod']}), true);
});

/** Whether `core` is loaded in the isolated world on video pages at document_start, no later than `script` (in the same
 * entry before it, or in an earlier document_start entry that matches the video pages): the entries may be split by
 * page kind. */
function loadedBefore(m, core, script) {
  const list = m.content_scripts, at = list.findIndex(c => c.js.includes(script));
  if (at < 0) return false;
  const e = list[at];
  if (e.js.includes(core)) return e.js.indexOf(core) < e.js.indexOf(script);
  return list.slice(0, at).some(c => c.world !== 'MAIN' && c.run_at === 'document_start' && c.js.includes(core) &&
    c.matches.some(x => x === 'https://www.bilibili.com/video/*' || x === 'https://www.bilibili.com/*'));
}

test('manifest: 「脉络」 is planned by the same core at document_start and at document_idle', () => {
  const m = JSON.parse(read('manifest.json'));
  for (const script of ['src/slate-boot.js', 'src/slate-watch.js']) assert.ok(loadedBefore(m, 'src/slate-outline-core.js', script), `the planner before ${script}`);
});

test('slate-boot: the date, a placeholder description and the 速览 row are written as the page is parsed', () => {
  const src = read('src', 'slate-boot.js');
  const fn = src.slice(src.indexOf('function parseWatch('), src.indexOf('parseWatch();\n'));
  assert.ok(fn.length > 0 && src.indexOf('parseWatch();\n') > src.indexOf('setTimeout(planOutline, 0);\n'), 'started after 「脉络」\'s own state is set up');
  // The first document only, while it is being parsed; the observer lets go at DOMContentLoaded at the latest.
  assert.match(fn, /document\.readyState !== 'loading'\) \{ if \(kind === 'watch'\) upIn\(\); return; \}/);
  assert.match(fn, /addEventListener\('DOMContentLoaded', \(\) => \{ look\(\); upIn\(\); watcher\.disconnect\(\); \}, \{once: true\}\)/);
  assert.match(fn, /watcher\.observe\(html, \{childList: true, subtree: true\}\)/);
  // The same functions slate-watch.js uses on the same text, so its later pass writes the same values.
  assert.match(fn, /wcore\.pubDate\(\{text: n\.textContent, ssr: true\}\)/);
  assert.match(fn, /if \(t\) rootWrite\(\{'data-btr-sl-date': ''\}, \{'--btr-sl-date': JSON\.stringify\(t\)\}\);/);
  assert.match(fn, /wcore\.blankDesc\(\(d\.querySelector\('\.basic-desc-info'\) \|\| d\)\.textContent\)\) rootWrite\(\{'data-btr-sl-nodesc': ''\}\)/);
  // C10: these writes go out with the frame pass's other root writes; put(), the one write site, sets the variable
  // before the attribute that shows it.
  const putFn = src.slice(src.indexOf('function put('), src.indexOf('function rootFlush('));
  assert.ok(putFn.indexOf('html.style.setProperty') > 0 && putFn.indexOf('html.style.setProperty') < putFn.indexOf('html.setAttribute'));
  assert.match(src, /if \(typeof FRAME\.root === 'function' && FRAME\.rootKeepsEmpty\) \{ FRAME\.root\(attrs, vars\); return; \}/);
  assert.match(src, /rootQueued \|\|= \{f: requestAnimationFrame\(rootFlush\), t: setTimeout\(rootFlush, 100\)\};/);
  assert.equal((src.match(/html\.style\.setProperty\(/g) || []).length, 1, 'one root custom-property write site (put)');
  assert.equal((src.match(/html\.setAttribute\(/g) || []).length, 3, 'put (its attributes, and several variables as one style write), and the layout\'s own attributes lent for one measurement');
  // The capsule's own parts go in as soon as B 站's bar is parsed, not at DOMContentLoaded (M42-1).
  assert.match(fn, /if \(!bar && document\.querySelector\('\.bili-header__bar'\)\) \{ bar = true; queueMicrotask\(syncDock\); \}/);
  // Read only once the parser is past the node (a text node can arrive in pieces).
  assert.match(fn, /if \(n && parsed\(n\)\)/); assert.match(fn, /if \(d && parsed\(d\)\)/);
  const watch = read('src', 'slate-watch.js');
  assert.match(watch, /core\.pubDate\(\{text: raw, epoch, ssr:/); assert.match(watch, /core\.blankDesc\(\(text \|\| desc\)\.textContent\)/);
  assert.match(read('src', 'slate-watch.css'), /\[data-btr-sl-date\] \.video-info-detail-list \.pubdate-ip-text::after\{content:var\(--btr-sl-date\)/, 'the node slate-watch.css draws over');
  // The 速览 row: the brief index slate-watch.js keeps, by the same key.
  // Looked up as text in the document_start task (K6): the index is a JSON object keyed by BV id.
  assert.match(fn, /\(localStorage\.getItem\(BRIEF_IDX\) \|\| ''\)\.includes\(`"\$\{id\}":`\)\) put\(\{'data-btr-sl-vwait': ''\}\)/);
  const idx = JSON.stringify({BV1aaaaaaaaaa: 3, BV1bbbbbbbbbb: 9});
  assert.ok(idx.includes('"BV1bbbbbbbbbb":') && !idx.includes('"BV1ccccccccc0":'));
  assert.match(src, /BRIEF_IDX = 'btr-slate-brief-idx'/); assert.match(watch, /BRIEF_IDX = 'btr-slate-brief-idx'/);
  // The rail's first appearance: a decision made before it (the chapter index) is on screen from then on.
  assert.match(fn, /if \(railAt < 0 && document\.querySelector\(RAIL\)\) railSeen\(\);/);
  assert.match(src, /function railSeen\(\) \{ railAt = performance\.now\(\); if \(railUp\(\) && outline\?\.page === outlinePage && outlinePage\) shownPage = outlinePage; railSoon\(\); \}/);
  // A decision made before the rail existed (a revisit, at document_start) still gets railshown when no fade ends,
  // counted from when the rail can be revealed (decided and ready).
  const soon = src.slice(src.indexOf('function railSoon('), src.indexOf('function railCap('));
  assert.match(soon, /if \(railTimer \|\| html\.hasAttribute\(RAIL_SHOWN\) \|\| !revealing\(\)\) return;/);
  // A server text read as China time gives the reader's zone, whatever it is.
  const wcore = require('../src/slate-watch-core.js');
  const t = wcore.pubDate({text: '2026-11-12 16:30:00', ssr: true, now: Date.UTC(2026, 11, 1)});
  const at = new Date(Date.UTC(2026, 10, 12, 8, 30));
  assert.equal(t, `${at.getMonth() + 1}月${at.getDate()}日 ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`);
  assert.equal(t, wcore.pubDate({epoch: at.getTime() / 1000, now: Date.UTC(2026, 11, 1)}), 'the value slate-watch.js writes from the page state');
  for (const blank of ['-', ' 无 ', '暂无简介']) assert.ok(wcore.blankDesc(blank), blank);
});

test('manifest: slate-boot.js has the video page core at document_start', () => {
  const m = JSON.parse(read('manifest.json'));
  const e = m.content_scripts.find(c => c.js.includes('src/slate-boot.js'));
  assert.equal(e.run_at, 'document_start');
  assert.ok(loadedBefore(m, 'src/slate-watch-core.js', 'src/slate-boot.js'));
  const code = read('src', 'slate-watch-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\b(?:document|window|chrome|localStorage)\./, 'pure: nothing but functions at document_start');
});

test('slate-boot: the cover always lands with its own transform-only flight, never the browser\'s size animation', () => {
  const src = read('src', 'slate-boot.js');
  const rev = src.slice(src.indexOf("addEventListener('pagereveal'"), src.indexOf('function fly('));
  assert.match(rev, /const st = h\.w \? fly\(h, r, placed\) : null;/, 'placed too: the captured copy carries a scale on a small box');
  const fly = src.slice(src.indexOf('function fly('), src.indexOf('function land('));
  const st = f => f.slice(f.indexOf('st.textContent'), f.indexOf('(document.head || html).append(st)'));
  assert.match(fly, /::view-transition-group\(btr-hero\)\{animation-name:sl-vt-fly;transform-origin:0 0;border-radius:var\(--sl-m-r-player\);box-shadow:var\(--sl-shadow-lift\)\}/);
  // A cover already in place does not move whatever box the capture recorded (J1: no size jump on arrival).
  assert.match(fly, /placed \? 'html\[data-btr-slate\]\[data-btr-vt=open\]::view-transition-group\(btr-hero\)\{animation-name:none\}'/);
  assert.doesNotMatch(st(fly), /width|height/, 'moves and scales only');
});

test('slate-boot: a flight the browser cut short is finished on the poster; less motion keeps the cover in the player box (JY2-1, JY2-5)', () => {
  const src = read('src', 'slate-boot.js');
  const rev = src.slice(src.indexOf('function reveal('), src.indexOf('function dockRide('));
  // JY2-1: after the transition ends, a flight that had not run its course (a viewport change on activation skips it)
  // is finished on the poster; land() follows the player only once that is over.
  assert.match(rev, /flight = vt\.finished\.catch\(\(\) => \{\}\)\.then\(\(\) => \{/);
  assert.match(rev, /if \(!placed && h\.w && img\.isConnected\) return rescue\(img, h, r, performance\.now\(\) - began\);/);
  assert.match(rev, /land\(img, flight, r, cover\);/);
  const land = src.slice(src.indexOf('function land('), src.indexOf('/* ---------- homepage again'));
  assert.match(land, /let gone = false, flying = !!flight,/);
  assert.match(land, /flight\?\.finally\(\(\) => \{ flying = false; \}\);/);
  // The rescue: from the captured box on the flight's curve, joined where the transition was; nothing when it had run.
  const body = src.slice(src.indexOf('function rescue('), src.indexOf('/* The way back, the same way'));
  const anims = [];
  const img = {animate(frames, opts) { const a = {frames, opts, currentTime: 0, finished: Promise.resolve()}; anims.push(a); return a; }};
  const rescue = new Function('ms', 'getComputedStyle', 'html', `${body}; return rescue;`)(
    (n, f) => f, () => ({getPropertyValue: () => 'cubic-bezier(.3,.1,.1,1)'}), {});
  const from = {l: 100, t: 400, w: 320, h: 180}, to = {left: 24, top: 88, width: 1280, height: 720};
  assert.ok(rescue(img, from, to, 60));
  assert.equal(anims.length, 1);
  assert.deepEqual(anims[0].frames, [{transformOrigin: '0 0', transform: 'matrix(0.25,0,0,0.25,76,312)'}, {transformOrigin: '0 0', transform: 'none'}]);
  assert.deepEqual(anims[0].opts, {duration: 520, easing: 'cubic-bezier(.3,.1,.1,1)'});
  assert.equal(anims[0].currentTime, 60, 'joined where the transition had got to');
  assert.equal(rescue(img, from, to, 560), null, 'a flight that ran its course is left alone');
  assert.equal(rescue(img, from, to, 470), null, 'nor one in its last 100ms');
  assert.doesNotMatch(body, /\b(?:width|height)\s*:/, 'transform only');
  // The real cause of the cuts: a captured element stopped being rendered mid-flight. B 站's header mounted over the
  // named capsule: the removed subtree is put back (out of the flow) until the transition ends, its replacement waits
  // hidden; our own named parts are not taken away before then.
  assert.match(rev, /guardFlight\(vt\);/);
  const guard = src.slice(src.indexOf('function guardFlight('), src.indexOf('/* The browser\'s own flight animates'));
  assert.match(guard, /if \(n\.nodeType !== 1 \|\| n\.isConnected \|\| !\(n === bar \|\| n\.contains\(bar\)\)\) continue;/);
  assert.match(guard, /r\.target\.insertBefore\(n, r\.nextSibling\?\.parentNode === r\.target \? r\.nextSibling : null\);/);
  assert.match(guard, /b\.style\.setProperty\('visibility', 'hidden', 'important'\)/, 'hidden, never display:none: that would end it too');
  assert.match(guard, /mo\.observe\(host, \{childList: true, subtree: true\}\);/, 'only the header is watched');
  assert.match(guard, /for \(const n of kept\) n\.remove\(\);\n      for \(const b of waiting\) b\.style\.removeProperty\('visibility'\);/);
  assert.match(src, /function syncGhost\(bar\) \{\n    \/\/ [^\n]*\n    if \(afterFlight\(ghostLater\)\) return;/);
  assert.match(src, /const end = \(\) => \{\n      if \(afterFlight\(end\)\) return;/);
  // JY2-5: less motion skips the flight but still stands the cover where the player will be, without the develop.
  assert.match(rev, /const still = !moving\(\);\n    if \(still\) skip\(vt\);/);
  assert.match(rev, /if \(still\) img\.style\.animation = 'none';/);
  assert.match(rev, /if \(still\) flight = new Promise\(r => setTimeout\(r, ms\('--sl-m-d-fly', 520\)\)\);/, 'follows the player only once its box has settled');
  assert.doesNotMatch(rev, /if \(!moving\(\)\) \{ skip\(vt\); return; \}/);
  // No attribute that nothing reads: data-btr-slate-arrive went (two root writes on every arrival, C10).
  assert.doesNotMatch(src, /slate-arrive/);
  assert.match(rev, /once\(\(\) => \{ unname\(\); put\(\{'data-btr-vt-placed': null\}\); \}\);/, 'the end of the flight is one root write');
});

test('slate-boot: the homepage goes into the cache at rest, so its restored first frame is never the leaving state (JY2-2)', () => {
  const src = read('src', 'slate-boot.js');
  const at = src.indexOf("addEventListener('pagehide', e => {\n    if (!e.persisted || kind !== 'home'");
  assert.ok(at > 0);
  const hide = src.slice(at, src.indexOf('\n  });', at));
  assert.match(hide, /once\(\(\) => \{ unhold\(\); release\(\); \}\);/);
  assert.doesNotMatch(hide, /unname|HANDOFF/, 'the names stay for pageshow; HANDOFF is the video page\'s');
  // After pageswap (the capture) in the file as in time: it is registered after the click and pageshow handlers.
  assert.ok(at > src.indexOf("addEventListener('pageshow', e => {\n    if (!e.persisted) return;\n    once("));
});

test('slate-boot: the capsule shows its search well from the start, where the full header puts it', () => {
  const src = read('src', 'slate-boot.js');
  // Measured on a complete header only, from the capsule's left edge, and remembered for the next video page.
  const m = src.slice(src.indexOf('function dockSize('), src.indexOf("let dockMin = ''"));
  assert.match(m, /if \(!fullBar\(bar\)\) return null;/);
  assert.match(m, /bar\.querySelector\('#nav-searchform'\)\?\.getBoundingClientRect\(\), x = f\?\.width \? Math\.round\(\(f\.left - b\.left\) \/ k\) : 0/);
  assert.match(m, /localStorage\.setItem\(DOCK_SEARCH, dockSearch\)/);
  assert.match(src, /DOCK_SEARCH = 'btr-slate-dock-search'/);
  // Our own node beside the back button, never inside B 站's header; gone once B 站's field is there.
  const g = src.slice(src.indexOf('function syncGhost('), src.indexOf('/** Whether B 站\'s header is complete'));
  assert.match(g, /const want = kind === 'watch' && on && !!bar && !!dockSearch && !hasSearch\(bar\)/, 'only with a remembered place, and only until the real field');
  assert.match(g, /backBtn \? backBtn\.after\(ghost\) : document\.body\.prepend\(ghost\)/);
  assert.match(src, /if \(hasSearch\(watchedBar\)\) \{ lendHint\(watchedBar\); if \(ghost\) syncGhost\(watchedBar\); \}/, 'noticed inside the bar as it fills in');
  const css = read('src', 'slate.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = css.slice(css.indexOf('html[data-btr-slate~=watch][data-btr-slate-back]:not([data-btr-slate~=other]) #btr-slate-ghost{'));
  // The capsule's left edge (slate.css watch rule) plus the remembered offset; the same 44px well and width as the field.
  assert.match(rule, /^[^}]*left:calc\(var\(--btr-st-pad,24px\) \+ var\(--sl-dock-search-x,0px\)\);width:300px;height:var\(--sl-dock-item\)/);
  assert.match(rule, /^[^}]*background:var\(--sl-fill-well\)/);
  assert.match(css, /\.bili-header__bar:not\(#btr-none\)\{left:var\(--btr-st-pad,24px\)!important;transform:none!important\}/);
  assert.match(css, /\.bili-header__bar :is\(\.center-search-container,\.menu-center\)\{width:300px!important\}/);
});

test('slate-boot: the early layout is set in this task at document_start, later only in the shared frame pass', () => {
  const src = read('src', 'slate-boot.js');
  const pre = src.slice(src.indexOf('function preLayout('), src.indexOf('function layEarly('));
  assert.match(pre, /if \(now\) layEarly\(measureEarly\(\), true\);/);
  assert.match(pre, /else FRAME\.request\('slate-boot', \{read: measureEarly, write: layEarly\}\);/);
  assert.match(pre, /const g = earlyWanted\(\) \? geometry\(\) : null;/);
  assert.equal((src.match(/preLayout\(true\)/g) || []).length, 1, 'once, before the first frame');
  assert.match(src, /if \(document\.body\) syncDock\(\);\n    preLayout\(\); syncMemTab\(\); planOutline\(\);/, 'the settings and moves: in the pass');
  // The write half measures nothing.
  const lay = src.slice(src.indexOf('function layEarly('), src.indexOf('function endEarly('));
  assert.doesNotMatch(lay, /getBoundingClientRect|geometry\(\)|clientWidth|getComputedStyle|px\(/);
  // Now at document_start; in the pass, staged with the pass's other root writes (an echo of the same settings writes
  // nothing either way: put and FRAME.root skip unchanged values).
  assert.match(lay, /\(now \? put : rootWrite\)\(attrs, vars\);/);
  // The first frame decides the byline with the toolbar's fixed right slot counted in.
  assert.equal(core.BYLINE_MIN_PLAYER, 964);
  assert.equal(core.bylineEarly({anchors: true, player: 974}), true, '1440 wide');
  assert.equal(core.bylineEarly({anchors: true, player: 940}), false);
});

test('slate-boot: motion tokens are read once, never inside B 站\'s header task', () => {
  const src = read('src', 'slate-boot.js');
  const fn = src.slice(src.indexOf('function ms('), src.indexOf('const dock = () =>'));
  assert.match(fn, /if \(tokens\.has\(name\)\) return tokens\.get\(name\);/);
  const ghost = src.slice(src.indexOf('function syncGhost('), src.indexOf('const fullBar ='));
  assert.doesNotMatch(ghost, /ms\(|getComputedStyle/);
  // B 站's field and header entries replace ours in the same frame (slate.css hides them at once): no fade to time.
  assert.match(ghost, /ghost\.remove\(\); ghost = null;/); assert.match(ghost, /face\?\.remove\(\); face = null;/);
});

test('slate-core faceParts / svgData: the remembered capsule face is shapes and numbers only', () => {
  const el = (localName, attrs = {}, children = []) => ({localName, attributes: Object.entries(attrs).map(([name, value]) => ({name, value})), children});
  const icon = el('svg', {viewBox: '0 0 20 20', fill: 'none', class: 'trigger-icon', 'data-v-1': '', onload: 'alert(1)', 'clip-path': 'url(#c)'}, [
    el('path', {d: 'M1 1h18', fill: 'currentColor', style: 'x'}), el('script', {}, []), el('a', {href: 'javascript:1'}, [el('path', {d: 'M0 0'})]),
    el('g', {transform: 'translate(1 1)'}, [el('circle', {cx: '5', cy: '5', r: '2'})])]);
  const svg = core.svgData(icon);
  assert.deepEqual(svg, ['svg', {viewBox: '0 0 20 20', fill: 'none'}, [['path', {d: 'M1 1h18', fill: 'currentColor'}, []], ['g', {transform: 'translate(1 1)'}, [['circle', {cx: '5', cy: '5', r: '2'}, []]]]]]);
  assert.equal(core.svgData(el('div')), null);
  const good = [{k: 'glyph', x: 62, y: 16, w: 24, h: 24}, {k: 'text', x: 94, y: 18, w: 30, h: 20, t: '首页'}, {k: 'svg', x: 469, y: 18, w: 20, h: 20, svg}, {k: 'login', x: 701, y: 12, w: 52, h: 32, t: '登录'}];
  assert.deepEqual(core.faceParts(JSON.stringify(good)), good);
  // Anything else read back from the page's storage is dropped.
  const bad = [{k: 'html', x: 0, y: 0, w: 1, h: 1}, {k: 'svg', x: 0, y: 0, w: 20, h: 20, svg: ['svg', {onload: 'x'}, []]}, {k: 'svg', x: 0, y: 0, w: 20, h: 20, svg: ['svg', {}, [['foreignObject', {}, []]]]},
    {k: 'svg', x: 0, y: 0, w: 20, h: 20, svg: ['svg', {fill: 'url(https://x)'}, []]}, {k: 'text', x: 0, y: 0, w: 1, h: 1, t: '<img src=x onerror=1>'}, {k: 'glyph', x: 'a', y: 0, w: 1, h: 1}, {k: 'avatar', x: 0, y: 0, w: 0, h: 36}];
  assert.deepEqual(core.faceParts(JSON.stringify(bad)), []);
  assert.deepEqual(core.faceParts('not json'), []); assert.deepEqual(core.faceParts('{"k":"svg"}'), []);
  // K2: the avatar's public picture, the search field's placeholder and the unread marks, checked as tightly.
  const face = 'https://i0.hdslb.com/bfs/face/0a1b2c3d.jpg@96w_96h_1c_1s_!web-avatar-nav.avif';
  const more = [{k: 'avatar', x: 700, y: 10, w: 36, h: 36, src: face}, {k: 'search', x: 120, y: 6, w: 300, h: 44, t: '今日热搜的一句话'}, {k: 'dot', x: 560, y: 8, w: 8, h: 8}];
  assert.deepEqual(core.faceParts(JSON.stringify(more)), more);
  for (const src of ['https://evil.example/bfs/face/a.jpg', 'http://i0.hdslb.com/bfs/face/a.jpg', 'https://i0.hdslb.com/bfs/archive/a.jpg', 'https://i0.hdslb.com/bfs/face/a.jpg?token=1', 'javascript:alert(1)']) {
    assert.deepEqual(core.faceParts(JSON.stringify([{k: 'avatar', x: 0, y: 0, w: 36, h: 36, src}])), [], src);
    assert.equal(core.faceSrc(src), false, src);
  }
  assert.deepEqual(core.faceParts(JSON.stringify([{k: 'svg', x: 0, y: 0, w: 20, h: 20, svg: ['svg', {}, []], src: face}])), [], 'a picture on anything but the avatar');
  assert.deepEqual(core.faceParts(JSON.stringify([{k: 'search', x: 0, y: 0, w: 1, h: 1, t: 'x'.repeat(41)}])), []);
  assert.deepEqual(core.faceParts(JSON.stringify([{k: 'text', x: 0, y: 0, w: 1, h: 1, t: '一二三四五六七八九'}])), [], 'labels stay short');
  // An unread mark keeps B 站's count (so the first frame's badge reads as it was left), and nothing but a count.
  const counted = [{k: 'dot', x: 560, y: 8, w: 19, h: 14, t: '10'}, {k: 'dot', x: 600, y: 8, w: 24, h: 14, t: '99+'}];
  assert.deepEqual(core.faceParts(JSON.stringify(counted)), counted);
  for (const t of ['', '1000', 'new', '<b>', '1 2', '+9']) {
    assert.equal(core.faceCount(t), false, t);
    assert.deepEqual(core.faceParts(JSON.stringify([{k: 'dot', x: 0, y: 0, w: 8, h: 8, t}])), [], `dot text ${JSON.stringify(t)}`);
  }
  assert.equal(core.faceCount('7'), true);
  // slate-boot.js draws it with DOM calls only (no markup), until the header is complete, and remembers it from the
  // complete header in the shared frame pass.
  const src = read('src', 'slate-boot.js');
  const make = src.slice(src.indexOf('function makeFace('), src.indexOf('Whether B 站\'s header is complete'));
  assert.doesNotMatch(make, /innerHTML|insertAdjacentHTML/);
  assert.match(src, /const all = on && !!bar && !fullBar\(bar\) && parts\.length > 0;/);
  assert.match(src, /return \{w, x, face: faceOf\(bar, b, k\)\};/);
  assert.match(src, /DOCK_FACE = 'btr-slate-dock-face'/);
  const css = read('src', 'slate.css');
  // B 站's 动态 and 收藏 are stroke-only paths: the svg's fill stays none and each path draws with its own attributes
  // (svgData keeps them), as in the capsule (D1-15).
  assert.match(css, /#btr-slate-face>svg\{fill:none\}/, 'the icons are painted as the capsule paints B 站\'s');
});

test('slate-boot: the capsule arrives with its contents (K2, M42-6) and the cover is ready in a prerendered page', () => {
  const src = read('src', 'slate-boot.js');
  // Drawn from the snapshot: the avatar's picture, the remembered placeholder, the unread dots; no markup.
  const make = src.slice(src.indexOf('function makeFace('), src.indexOf('function makeFace(') + 1400);
  assert.match(make, /else if \(p\.k === 'avatar' && p\.src\) \{/);
  assert.match(make, /n = document\.createElement\('img'\); n\.alt = ''; n\.decoding = 'sync'; n\.src = p\.src;/);
  assert.match(make, /else \{ n = document\.createElement\('span'\); if \(p\.t\) n\.textContent = p\.t; \}/, 'words and counts as text, never markup');
  const well = src.slice(src.indexOf('function fillWell('), src.indexOf('function syncGhost('));
  assert.match(well, /if \(well\?\.t\) \{ const span = document\.createElement\('span'\); span\.textContent = well\.t; el\.append\(span\); \}/);
  const of = src.slice(src.indexOf('function faceOf('), src.indexOf('function keepDock('));
  assert.match(of, /at\('avatar', pic, core\.faceSrc\?\.\(src\) \? \{src\} : \{\}\);/, 'a picture only from B 站\'s image host');
  assert.match(of, /const t = mark\.textContent\.trim\(\); at\('dot', mark, core\.faceCount\?\.\(t\) \? \{t\} : \{\}\);/, 'a count only as B 站 printed it'); assert.match(of, /at\('search', form, t \? \{t\} : \{\}\)/);
  assert.doesNotMatch(of, /cookie|token/i);
  // On the flight from the homepage the parts ride with the capsule (slate.css names them under html[data-btr-vt-dock]).
  const swap = src.slice(src.indexOf("addEventListener('pageswap'"), src.indexOf('/* ---------- video page: the cover lands'));
  assert.match(swap, /dock: at\}/);
  const ride = src.slice(src.indexOf('function dockRide('), src.indexOf('function fly('));
  assert.match(ride, /put\(\{'data-btr-vt-dock': ''\}, \{'--sl-m-dock-dx': Math\.round\(from\.l - left\) \+ 'px', '--sl-m-dock-dy': Math\.round\(from\.t - top\) \+ 'px'\}\);/);
  const un = src.slice(src.indexOf('function unname('), src.indexOf('function skip('));
  assert.match(un, /'data-btr-vt-dock': null/);
  // WP-6 R11: with little memory the outgoing frame blur is dropped (slate.css html[data-btr-vt-lite]).
  assert.match(src, /const vtMark = v => put\(\{'data-btr-vt': v, 'data-btr-vt-lite': LITE \? '' : null\}\);/);
  assert.match(src, /const LITE = Number\(navigator\.deviceMemory\) > 0 && Number\(navigator\.deviceMemory\) < 8;/);
  assert.match(un, /'data-btr-vt-lite': null/);
  assert.doesNotMatch(src, /setAttribute\('data-btr-vt'/, 'every direction goes through vtMark');
  // The wordmark variant's 首页 is drawn by slate.css (::before): the remembered face reads it from there.
  assert.match(of, /getComputedStyle\(word, '::before'\)\.content\.match\(\/\^"\(\.\*\)"\$\/\)/);
  const css = read('src', 'slate.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const n of ['back', 'ghost', 'face']) assert.match(css, new RegExp(`\\[data-btr-vt-dock\\] #btr-slate-${n}\\{view-transition-name:btr-dock-${n}\\}`), n);
  assert.match(css, /@keyframes sl-vt-follow\{from\{translate:var\(--sl-m-dock-dx,0px\) var\(--sl-m-dock-dy,0px\)\}\}/);
  // A prerendered video page looks for the handoff again when it is activated (lifecycle.js C3, or its own listener).
  assert.match(src, /if \(LC\?\.whenActive\) LC\.whenActive\(preloadCover\);/);
  assert.match(src, /if \(document\.prerendering\) document\.addEventListener\('prerenderingchange', preloadCover, \{once: true\}\);/);
  // A press on a hover preview's own controls (mute) does not count as a press on the card.
  assert.match(src, /NOT_PRESS = `\$\{NOT_OPEN\},\.v-inline-player button,\.v-inline-player \[class\*="mute"\],\.btr-inline-mute`/);
  const down = src.slice(src.indexOf("document.addEventListener('pointerdown'"), src.indexOf("document.addEventListener('pointercancel'"));
  assert.match(down, /e\.target\.closest\(NOT_PRESS\)\) return;/);
});

test('slate-core: the capsule snapshot keeps the field\'s magnifier, keycap, divider and its last placeholder (K2)', () => {
  const parts = [{k: 'search', x: 120, y: 6, w: 300, h: 44}, {k: 'svg', x: 134, y: 20, w: 17, h: 16, svg: ['svg', {viewBox: '0 0 17 16'}, [['path', {d: 'M1 1h2'}, []]]]},
    {k: 'key', x: 392, y: 18, w: 20, h: 20, t: '/'}, {k: 'rule', x: 428, y: 18, w: 1, h: 20}];
  assert.deepEqual(core.faceParts(JSON.stringify(parts)), parts);
  assert.deepEqual(core.faceParts(JSON.stringify([{k: 'key', x: 0, y: 0, w: 20, h: 20, t: '<b>'}])), [], 'labels are plain words');
  // A header measured before B 站 asked for its trending search keeps the last placeholder (MO1-2).
  const was = JSON.stringify([{k: 'search', x: 120, y: 6, w: 300, h: 44, t: '原神'}]);
  assert.equal(core.faceKeep(was, [{k: 'search', x: 120, y: 6, w: 300, h: 44}]).find(p => p.k === 'search').t, '原神');
  assert.equal(core.faceKeep(was, [{k: 'search', x: 120, y: 6, w: 300, h: 44, t: '影视飓风'}]).find(p => p.k === 'search').t, '影视飓风', 'a new one replaces it');
  assert.deepEqual(core.faceKeep('not json', parts), parts);
  // A sharper copy of the flown cover, sized to the player box, on B 站's image host only (JR-7).
  const card = 'https://i0.hdslb.com/bfs/archive/abc123.jpg@672w_378h_1c_!web-home-common-cover.avif';
  assert.equal(core.coverAt(card, 1262 * 2), 'https://i0.hdslb.com/bfs/archive/abc123.jpg@1600w_900h_1c.webp', 'at most 1600 wide');
  assert.equal(core.coverAt(card, 1262), 'https://i0.hdslb.com/bfs/archive/abc123.jpg@1280w_720h_1c.webp');
  assert.equal(core.coverAt('//i2.hdslb.com/bfs/archive/x.png', 900), 'https://i2.hdslb.com/bfs/archive/x.png@960w_540h_1c.webp');
  assert.equal(core.coverAt(card, 600), '', 'the card\'s copy is sharp enough');
  for (const u of ['https://evil.example/bfs/archive/a.jpg', 'https://i0.hdslb.com/bfs/face/a.jpg', 'blob:https://www.bilibili.com/x', '']) assert.equal(core.coverAt(u, 2000), '', u);
});

test('slate-boot: the capsule is complete on its first frame on the video page and the homepage (K2, D1-1, MO1-2, MO1-3)', () => {
  const src = read('src', 'slate-boot.js');
  // One snapshot per kind of page; read in the task that draws the first frame, before anything measures.
  assert.match(src, /const dockKey = \(key, k = kind\) => k === 'home' \? `\$\{key\}-home` : key;/);
  assert.match(src, /faceRead = core\.faceParts\?\.\(localStorage\.getItem\(dockKey\(DOCK_FACE\)\)\) \|\| \[\];/);
  assert.match(src, /if \(capsulePage\(\)\) put\(\{\}, dockVars\(\)\); else dockKind = kind;/);
  const vars = src.slice(src.indexOf('function dockVars('), src.indexOf('if (capsulePage()) put({}, dockVars()); else'));
  assert.match(vars, /localStorage\.getItem\(dockKey\(DOCK_W\)\)/);
  assert.match(vars, /facePic = new Image\(\); facePic\.decoding = 'async'; facePic\.src = a\.src;/, 'the avatar is fetched before the face is drawn');
  // The homepage's face goes in with its server-rendered bar.
  assert.match(src, /if \(kind === 'home' && s\.slateEnabled && document\.readyState === 'loading'\) \{\n    const seen = new MutationObserver\(\(\) => \{ if \(document\.querySelector\('\.bili-header__bar'\)\) \{ seen\.disconnect\(\); queueMicrotask\(syncDock\); \} \}\);/);
  // The back button never stands alone on a page whose header is not parsed yet (JR-5).
  assert.match(src, /put\(\{'data-btr-slate-back': bar \|\| standIn \|\| \(standInTimer && barSeen\) \? '' : null\}\);/);
  // Kept per kind; the placeholder merged (slate-core faceKeep); measured again once the late parts are in.
  const keep = src.slice(src.indexOf('function keepDock('), src.indexOf('function dockVars('));
  assert.match(keep, /const key = dockKey\(DOCK_FACE, k\), was = localStorage\.getItem\(key\);/);
  assert.match(keep, /core\.faceKeep \? core\.faceKeep\(was, m\.face\) : m\.face/);
  assert.match(keep, /if \(!again\) \{ again = true; setTimeout\(\(\) => \{ measured = null; measureSoon\(\); \}, 4000\); \}/);
  assert.match(keep, /localStorage\.setItem\(dockKey\(DOCK_W, k\), dockMin\)/);
  // The homepage capsule's settle scale is taken out of every offset.
  assert.match(src, /k = bar\.offsetWidth > 0 \? b\.width \/ bar\.offsetWidth : 1;/);
  // The magnifier at B 站's own size, the palette's keycap and the divider are in the snapshot.
  const of = src.slice(src.indexOf('function faceOf('), src.indexOf('function keepDock('));
  assert.match(of, /form\?\.querySelector\('\.nav-search-btn svg'\)/); assert.match(of, /at\('key', key,/); assert.match(of, /\{k: 'rule', x:/);
  // The face is replaced in place: the avatar waits for B 站's picture to decode, an unread dot for B 站's mark.
  const drop = src.slice(src.indexOf('function dropFace('), src.indexOf("document.addEventListener('focusin'"));
  assert.match(drop, /pic\.decode\(\)\.then\(go, go\);/); assert.match(drop, /faceHold = setTimeout\(go, 1500\);/);
  assert.match(drop, /face\.replaceChildren\(\.\.\.dots\)/); assert.match(drop, /faceHold = setTimeout\(end, 4000\);/);
  // Each badge stays until B 站's own is in at its place (one entry's count came 0.9s after another's): matched by
  // position in the shared frame pass, never by layout reads in B 站's task.
  assert.match(drop, /FRAME\.request\('slate-boot-dots', \{read: \(\) => face \? landed\(bar\) : null, write: done => \{/);
  assert.match(src.slice(src.indexOf('function landed('), src.indexOf('function landed(') + 400), /Math\.abs\(m\.left - r\.left\) < 6 && Math\.abs\(m\.top - r\.top\) < 6/);
  assert.match(drop, /for \(const d of done\) d\.remove\(\);\n\s+if \(!face\.children\.length\) end\(\);/);
  assert.doesNotMatch(drop, /if \(!bar\.isConnected \|\| bar\.querySelector\(MARK\)\) end\(\)/, 'the first mark in does not take every badge with it');
  assert.doesNotMatch(drop, /animate\(|transition/, 'no fade as a second step');
  // B 站's field shows the last placeholder until it has its own: an attribute, never a node in its header.
  const lend = src.slice(src.indexOf('function lendHint('), src.indexOf('function keepHint('));
  assert.match(lend, /if \(!input \|\| lent\.has\(input\) \|\| input\.getAttribute\('placeholder'\)\) return;/);
  assert.match(lend, /input\.setAttribute\('placeholder', t\);/);
  assert.doesNotMatch(lend, /append|insert|innerHTML/);
  // J-04: the homepage's text is pinned on the field against B 站's own writes, until the reader is in it or 12 s are over.
  assert.match(lend, /attributeFilter: \['placeholder'\]/);
  assert.match(lend, /document\.activeElement !== input && input\.getAttribute\('placeholder'\) !== pinned/);
  assert.match(lend, /Date\.now\(\) < pinUntil/);
  assert.match(src, /pinned = t\.slice\(0, 40\); pinUntil = Date\.now\(\) \+ PIN_MS;/);
  // Going into the field shows B 站's own at once.
  assert.match(src, /document\.addEventListener\('focusin', e => \{ if \(face && e\.target\?\.closest\?\.\('\.bili-header__bar'\)\) dropFace\(true\); \}, true\);/);
  assert.match(src, /put\(\{'data-btr-slate-face': kind === 'home' && face && faceAll \? '' : null\}\);/);
  // The words the homepage capsule showed as the card was opened ride into the video page's well (JR-6).
  assert.match(src, /sessionStorage\.setItem\(HANDOFF, JSON\.stringify\(\{id: m\[1\], cover: sharp\?\.ready \? sharp\.url : cover, at: Date\.now\(\), ph, \.\.\.at\}\)\);/);
  assert.match(src, /if \(!h\) \{ skip\(vt\); directWell\(\); return; \}\n    keepHint\(h\.ph\);/);
  const hint = src.slice(src.indexOf('function keepHint('), src.indexOf('function dropFace('));
  assert.match(hint, /if \(typeof t !== 'string' \|\| !t \|\| \/\[<>\]\/\.test\(t\)\) return;/); assert.match(hint, /span\.textContent = t\.slice\(0, 40\)/);
  assert.doesNotMatch(hint, /innerHTML/);
});

test('slate-boot: the way back flies on the compositor from the player\'s recorded box, the capsule with it (JR-3)', () => {
  const src = read('src', 'slate-boot.js');
  const swap = src.slice(src.indexOf("addEventListener('pageswap'"), src.indexOf('/* ---------- video page: the cover lands'));
  assert.match(swap, /sessionStorage\.setItem\(BACK, JSON\.stringify\(\{id: here\[1\], at: Date\.now\(\), l: r\.left, t: r\.top, w: r\.width, h: r\.height, progress: r\.progress, poster: pic\.id === 'btr-slate-poster', dock: at\}\)\)/);
  assert.match(src, /sessionStorage\.setItem\(RETURN, JSON\.stringify\(\{[^}]*dock: d\?\.width \? \{l: Math\.round\(d\.left\), t: Math\.round\(d\.top\)\} : null\}\)\)/);
  const fb = src.slice(src.indexOf('function flyBack('), src.indexOf('function dockBack('));
  assert.match(fb, /::view-transition-group\(btr-hero\)\{animation-name:sl-vt-fly-back;transform-origin:0 0\}/);
  const css = fb.slice(fb.indexOf('st.textContent'), fb.indexOf('(document.head || html).append(st)'));
  assert.doesNotMatch(css.replace(/border-radius/g, ''), /width|height/, 'moves and scales only');
  assert.match(css, /box-shadow:none/, 'no shadow blown up by the start scale');
  const home = src.slice(src.indexOf('function backHome('), src.indexOf('function cardFor('));
  assert.match(home, /vtMark\('back'\); dockBack\(b\);\n    const st = flyBack\(b, r, null, labelTop\);/);
  assert.match(home, /vt\.finished\.finally\(\(\) => \{ unname\(\); st\?\.remove\(\); \}\);/);
  const ret = src.slice(src.indexOf('function returnTo('), src.indexOf('/* ---------- the capsule:'));
  assert.match(ret, /vtMark\('back'\); dockBack\(b\);\n    const st = flyBack\(b, \{width: r\.w, height: r\.h\}\);/);
  const db = src.slice(src.indexOf('function dockBack('), src.indexOf('function sharpen('));
  assert.match(db, /put\(\{'data-btr-vt-dock': ''\}, \{'--sl-m-dock-dx': Math\.round\(from\.l - to\.l\) \+ 'px', '--sl-m-dock-dy': Math\.round\(from\.t - to\.t\) \+ 'px'\}\);/);
  // The poster sharpens in place (JR-7): a low-priority image, swapped only once decoded.
  const sh = src.slice(src.indexOf('function sharpen('), src.indexOf('function land('));
  assert.match(sh, /core\.coverAt\?\.\(cover, box\.width \* Math\.min\(2, devicePixelRatio \|\| 1\)\)/);
  assert.match(sh, /pic\.fetchPriority = 'low'/); assert.match(sh, /pic\.decode\(\)\.then\(\(\) => \{ if \(img\.isConnected\) img\.src = url; \}/);
  assert.match(src, /land\(img, flight, r, cover\);\n    sharpen\(cover, h\.cover, r\);/);
});

/* ---------- glass (WP-6): tokens, tiers, the capsule, popovers, accessibility ---------- */
const glassCss = () => read('src', 'slate.css').replace(/\/\*[\s\S]*?\*\//g, '');
const glassRules = css => css.split('}').map(b => b.split('{').map(x => x.trim()));

test('slate.css glass tokens (C6): four tiers, a hard blur ceiling, dark values, old names kept as aliases', () => {
  const css = glassCss();
  const light = css.slice(css.indexOf('html[data-btr-slate][data-btr-slate]{'), css.indexOf('html[data-btr-slate][data-btr-slate][data-btr-slate-dark]{'));
  const dark = css.slice(css.indexOf('html[data-btr-slate][data-btr-slate][data-btr-slate-dark]{'), css.indexOf('html[data-btr-slate][data-btr-slate][data-btr-slate-dark][data-btr-oled]'));
  const tok = (block, name) => { const m = block.match(new RegExp(`(?:^|[;{\\s])${name}:([^;]+);`)); return m && m[1].trim(); };
  const blurs = {'--sl-g-blur-1': '32px', '--sl-g-blur-1-lens': '8px', '--sl-g-blur-2': '20px', '--sl-g-blur-3': '36px', '--sl-g-blur-4': '16px'}; // round 11: deeper glass
  for (const [k, v] of Object.entries(blurs)) assert.equal(tok(light, k), v, k);
  for (const k of ['--sl-g-filter-1', '--sl-g-filter-2', '--sl-g-filter-3', '--sl-g-filter-4', '--sl-g-tint-1', '--sl-g-tint-1-settled', '--sl-g-settle', '--sl-g-tint-3', '--sl-g-tint-4',
    '--sl-g-media-tint', '--sl-g-dark-tint', '--sl-g-edge', '--sl-g-edge-dark', '--sl-g-shadow-1', '--sl-g-shadow-2', '--sl-g-shadow-3', '--sl-g-shadow-4', '--sl-g-press-light', '--sl-g-scrim',
    '--sl-ease-quint', '--sl-ease-glass', '--sl-glass-from', '--sl-glass-dark-tint', '--sl-glass-dark-filter'])
    assert.ok(tok(light, k), `${k} is defined`);
  for (const k of ['--sl-g-tint-1', '--sl-g-tint-1-settled', '--sl-g-settle', '--sl-g-tint-3', '--sl-g-tint-4', '--sl-g-edge', '--sl-g-sat', '--sl-g-bright']) assert.ok(tok(dark, k), `${k} has a dark value`);
  // Old names point at the canonical tokens.
  assert.equal(tok(light, '--sl-glass-tint'), 'var(--sl-g-tint-1)');
  assert.equal(tok(light, '--sl-glass-filter'), 'var(--sl-g-filter-1)');
  assert.equal(tok(light, '--sl-scrim'), 'var(--sl-g-scrim)');
  // Rest + settle = the settled tint, light and dark: (1 - rest)(1 - settle) = 1 - settled.
  const alpha = v => Number(v.match(/,\s*([\d.]+)\)$/)[1]);
  for (const b of [light, dark]) {
    const rest = alpha(tok(b, '--sl-g-tint-1')), settle = alpha(tok(b, '--sl-g-settle')), settled = alpha(tok(b, '--sl-g-tint-1-settled'));
    assert.ok(Math.abs((1 - rest) * (1 - settle) - (1 - settled)) < .005, `${rest} + ${settle} gives ${settled}`);
  }
  // The spring is a linear() that ends at rest and overshoots a little, never more than 5%.
  const spring = tok(light, '--sl-ease-glass').match(/^linear\((.*)\)$/)[1].split(',').map(Number);
  assert.equal(spring[0], 0); assert.equal(spring.at(-1), 1); assert.ok(Math.max(...spring) > 1 && Math.max(...spring) <= 1.05);
  // The largest blur in this sheet is 28px; no surface filters at a tint of .9 or more.
  const px = [...css.matchAll(/blur\((\d+(?:\.\d+)?)px\)/g)].map(m => Number(m[1]));
  assert.ok(Math.max(...px) <= 28, `largest blur ${Math.max(...px)}px`);
  for (const [k, v] of Object.entries({'--sl-g-tint-1': 0, '--sl-g-tint-3': 0, '--sl-g-tint-4': 0})) assert.ok(alpha(tok(light, k)) < .9, `${k} is glass, not paint`);
});

test('slate.css capsule (T1): the filter on ::before, the settle on the compositor, centred without a transform', () => {
  const css = glassCss(), rules = glassRules(css);
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  const P = 'html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar';
  const bar = body(P + ':not(#btr-none)');
  // The bar is no backdrop root (B 站's popovers inside it blur the page) and its layout box is where it is drawn.
  assert.match(bar, /backdrop-filter:none!important/); assert.match(bar, /background:none!important/);
  assert.match(bar, /transform:none!important/); assert.match(bar, /left:0!important;right:0!important;margin:0 auto!important/); assert.match(bar, /width:fit-content!important/);
  assert.match(bar, /anchor-name:--btr-capsule/);
  const before = body(P + '::before'), after = body(P + '::after');
  assert.match(before, /backdrop-filter:var\(--sl-g-filter-1\)/); assert.match(before, /backdrop-filter:var\(--btr-optics,var\(--sl-g-filter-1\)\)/); assert.match(before, /background:radial-gradient\([^;]*var\(--btr-ray,[^;]*var\(--sl-grain\) 0 0\/64px 64px,var\(--sl-g-sheen\),var\(--sl-g-tint-1\)/); assert.match(before, /box-shadow:var\(--sl-g-edge\)/);
  assert.match(before, /z-index:-1/); assert.match(after, /z-index:-2/); assert.match(after, /opacity:0/); assert.doesNotMatch(after, /backdrop-filter/);
  // Settle: scale and ::after opacity on the same scroll timeline; no custom-property animation anywhere in the sheet.
  assert.doesNotMatch(css, /@property/);
  assert.match(css, /@keyframes sl-dock-settle\{to\{scale:\.96\}\}/);
  assert.match(css, /@keyframes sl-dock-tint\{to\{opacity:1\}\}/);
  assert.match(body('html[data-btr-slate~=motion][data-btr-slate~=home] .bili-header__bar::after'), /animation:sl-dock-tint linear both;animation-timeline:scroll\(root\);animation-range:0 96px/);
  for (const [, kf] of css.matchAll(/@keyframes [\w-]+\{((?:[^{}]|\{[^{}]*\})*)\}/g)) assert.doesNotMatch(kf, /--sl-[\w-]+:/, 'keyframes animate real properties');
  // The video page capsule starts at the page's left edge, with no auto margins.
  assert.match(body('html[data-btr-slate~=watch][data-btr-slate][data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar:not(#btr-none)'), /right:auto!important;margin:0!important/);
  // The brand is the glyph and 首页 in both of B 站's variants.
  assert.match(body(P + ' .home-page-panel-entry .trigger-text:empty::before'), /content:"首页"/);
  // C4: both anchor names exist.
  assert.match(css, /\.bpx-player-video-area\{anchor-name:--btr-player\}/);
});

test('slate.css: B 站\'s header popovers are T3 sheets that fade themselves, not through their wrapper', () => {
  const css = glassCss(), rules = glassRules(css);
  const P = 'html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar';
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  const wrap = body(P + ' .v-popover');
  // An opacity on the wrapper would make it a backdrop root: the panel's blur would show only once the fade ended.
  assert.match(wrap, /opacity:1!important/); assert.match(wrap, /transition:scale var\(--sl-dur-2\) var\(--sl-ease-quint\)!important/);
  assert.match(wrap, /padding-top:14px!important/, '8px under the capsule');
  assert.match(body(P + ' .v-popover:is(.v-popover_bottom-enter-from,.v-popover_bottom-leave-to)'), /^scale:var\(--sl-glass-from\)$/);
  const panel = body(P + ' .v-popover-content');
  assert.match(panel, /border-radius:var\(--sl-r-xl\)!important/); assert.match(panel, /background:var\(--sl-g-tint-3\)!important/);
  assert.match(panel, /backdrop-filter:var\(--sl-g-filter-3\)/); assert.match(panel, /animation:sl-pop-in /);
  assert.match(body(P + ' .v-popover.v-popover_bottom-leave-active .v-popover-content'), /animation:sl-pop-out /);
});

test('slate.css: more contrast and forced colours reach every glass tier', () => {
  const raw = read('src', 'slate.css');
  const block = q => { const i = raw.indexOf(q); assert.ok(i >= 0, q); let d = 0, j = raw.indexOf('{', i); for (let k = j; k < raw.length; k++) { if (raw[k] === '{') d++; if (raw[k] === '}' && !--d) return raw.slice(j, k); } };
  // Less transparency and more contrast: solid tints, no filter; more contrast also draws the edges in ink.
  const solid = block('@media (prefers-reduced-transparency:reduce),(prefers-contrast:more){');
  for (const k of ['--sl-g-tint-1', '--sl-g-tint-1-settled', '--sl-g-tint-3', '--sl-g-tint-4', '--sl-g-media-tint', '--sl-g-dark-tint']) assert.match(solid, new RegExp(`${k}:[^;]*(solid|#[0-9a-f]{6})`), k);
  for (const k of ['--sl-g-filter-1', '--sl-g-filter-2', '--sl-g-filter-3', '--sl-g-filter-4']) assert.match(solid, new RegExp(`${k}:none`), k);
  assert.match(block('@media (prefers-contrast:more){'), /--sl-g-edge:inset 0 0 0 1px var\(--sl-ink-2\)/);
  // Forced colours: every tint is Canvas and nothing filters (tokens), and every surface has a real border.
  const forcedTokens = block('@media (forced-colors:active){');
  for (const k of ['--sl-g-tint-1', '--sl-g-tint-3', '--sl-g-tint-4', '--sl-g-media-tint', '--sl-g-dark-tint']) assert.match(forcedTokens, new RegExp(`${k}:Canvas`), k);
  for (const k of ['--sl-g-filter-1', '--sl-g-filter-2', '--sl-g-filter-3', '--sl-g-filter-4']) assert.match(forcedTokens, new RegExp(`${k}:none`), k);
  assert.match(forcedTokens, /--sl-g-border:1px solid CanvasText/);
  const css = glassCss(), rules = glassRules(css);
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  assert.match(body('html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar:not(#btr-none)'), /border:var\(--sl-g-border\)!important/);
  assert.match(body('html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar .v-popover-content'), /border:var\(--sl-g-border\)!important/);
  assert.match(body('.btr-sl-glass'), /border:var\(--sl-g-border\)/);
  assert.match(css, /#btr-slate-dock\{[^}]*border:var\(--sl-g-border\)/);
});

test('slate.css: the capsule is replaced in place (K2); its parts may fly with it from the homepage (M42-6)', () => {
  const css = glassCss(), rules = glassRules(css);
  const W = 'html[data-btr-slate~=watch][data-btr-slate-back]:not([data-btr-slate~=other])';
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  assert.match(body('#btr-slate-ghost[data-btr-gone],#btr-slate-face[data-btr-gone]'), /^transition:none$/);
  assert.doesNotMatch(css, /\.bili-header__bar :is\(\.center-search-container,\.right-entry\)>\*\{animation/, 'no entrance of the entries as a second step');
  assert.match(body('#btr-slate-ghost>span,#btr-slate-face>.btr-sl-face-search>span'), /left:44px/);
  assert.match(body('#btr-slate-face>.btr-sl-face-dot'), /background:var\(--sl-pink-badge\)/);
  // Our capsule nodes are switched on by html rules (back and face share one); their looks are plain id rules (no html
  // attribute to re-match), and the back button's states outrank its look.
  assert.equal(body(`${W} :is(#btr-slate-back,#btr-slate-face)`), 'display:flex');
  assert.match(body('#btr-slate-back'), /align-items:center;justify-content:center/);
  assert.ok(rules.some(([s]) => s === '#btr-slate-back:hover'));
  // Without the flight's offsets the parts stay out of the transition, as before.
  assert.equal(body('html[data-btr-slate~=watch][data-btr-vt]:not([data-btr-vt-dock]) :is(#btr-slate-back,#btr-slate-ghost,#btr-slate-face)'), 'opacity:0;transition:none');
  // Named on the arriving page of either flight (slate-boot.js sets data-btr-vt-dock only there).
  for (const id of ['back', 'ghost', 'face']) {
    assert.equal(body(`html[data-btr-slate][data-btr-vt-dock] #btr-slate-${id}`), `view-transition-name:btr-dock-${id}`);
  }
  assert.match(css, /@keyframes sl-vt-follow\{from\{translate:var\(--sl-m-dock-dx,0px\) var\(--sl-m-dock-dy,0px\)\}\}/);
  // Colour restoration ends after the flight and before the first frame fades in.
  const timing = name => Number(css.match(new RegExp('--sl-m-' + name + ':(\\d+)ms'))[1]);
  const develop = timing('d-develop');
  assert.ok(.62 * develop < timing('d-fly') && develop > timing('d-fly'), 'return to the cover colour spans the landing');
  assert.ok(timing('t-land') + timing('t-handover') <= 650, 'a ready player starts the handover by 650ms');
  assert.ok(develop < timing('t-land') + timing('t-handover'));
  assert.match(css, /animation:sl-develop var\(--sl-m-d-develop\) linear backwards;will-change:opacity/);
  assert.match(css, /62%\{filter:saturate\(var\(--sl-m-sat-fly\)\) brightness\(var\(--sl-m-dim-fly\)\);/);
  assert.match(body('html[data-btr-slate][data-btr-vt-lite]'), /--sl-m-frame-blur:0px/);
});

test('slate.css: the pill and its parts fly as one compositor motion; the face box has the capsule\'s width', () => {
  const css = glassCss(), rules = glassRules(css);
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  // A 0-wide face box was captured as nothing: the flight showed only the chevron and the search well.
  const face = body('#btr-slate-face');
  assert.match(face, /width:var\(--sl-dock-min,0px\)/);
  assert.doesNotMatch(face, /width:0[;}]/);
  // The pill's group moves like its parts (translate only), never through the browser's width/height animation.
  const D = 'html[data-btr-slate][data-btr-vt=open][data-btr-vt-dock]';
  const follow = 'animation:sl-vt-follow var(--sl-m-d-fly) var(--sl-m-ease-fly) both';
  assert.equal(body('html[data-btr-slate][data-btr-vt][data-btr-vt-dock]::view-transition-group(btr-dock)'), 'animation:sl-vt-follow var(--sl-m-d-flight) var(--sl-m-ease-fly) both');
  assert.equal(body(`${D}::view-transition-group(*.btr-dock-part)`), follow);
  // The leaving pill keeps its own width in every flight (it fades out; stretched, its round ends would squash).
  assert.match(body('html[data-btr-slate][data-btr-vt]::view-transition-old(btr-dock)'), /^width:auto;height:100%/);
  assert.doesNotMatch(css.match(/@keyframes sl-vt-follow\{[^]*?\}\}/)[0], /width|height|left|top/);
});

test('slate.css: the UP card laid onto the byline is held with its row until it is parsed (M42-8)', () => {
  const css = glassCss(), rules = glassRules(css);
  // The card (single UP or 联合投稿) is held on the same condition as its row (#arc_toolbar_report, tested above).
  const hold = rules.find(([s]) => s === 'html[data-btr-slate~=watch][data-btr-sl-byline]:not([data-btr-sl-upin]) .video-container-v1>.right-container .right-container-inner>:is(.up-panel-container,.members-info-container)');
  assert.ok(hold, 'card hold rule');
  // It must outrank the rail hold's "the card stays visible" rule, which has no !important.
  assert.equal(hold[1], 'visibility:hidden!important');
  assert.ok(rules.some(([s, b]) => /:not\(\[data-btr-sl-outline\]\[data-btr-sl-railready\]\) .*>\.up-panel-container$/.test(s) && b === 'visibility:visible'));
});

test('slate.css: outline entry icons stay outlines in the capsule and in its remembered face (D1-15)', () => {
  const css = glassCss(), rules = glassRules(css);
  const P = 'html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar';
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  // 动态 and 收藏 are stroke paths that inherit the svg's fill: a fill on the svg would pour into them.
  assert.doesNotMatch(body(P + ' :is(svg,.right-entry-icon)'), /fill/);
  assert.match(body(P + ' .right-entry :is(.trigger-icon,.right-entry-icon)'), /fill:none/);
  assert.ok(!rules.some(([s, b]) => /\.bili-header__bar/.test(s) && /svg/.test(s) && /fill:currentColor/.test(b || '')), 'no svg in the capsule is filled');
  assert.match(body('#btr-slate-face>svg'), /^fill:none$/);
});

test('slate.css: one rule where one will do (fewer rules keyed on <html>, same cascade)', () => {
  const raw = read('src', 'slate.css'), css = glassCss(), rules = glassRules(css);
  // The accessibility token blocks carry the dark theme's specificity in one selector, so they win in light and dark.
  const A = 'html[data-btr-slate][data-btr-slate][data-btr-slate]';
  assert.deepEqual(specificity(A), specificity('html[data-btr-slate][data-btr-slate][data-btr-slate-dark]'));
  for (const q of ['@media (prefers-reduced-transparency:reduce),(prefers-contrast:more){', '@media (prefers-contrast:more){', '@media (forced-colors:active){'])
    assert.ok(raw.includes(q + '\n  ' + A + '{'), q);
  assert.ok(raw.indexOf('html[data-btr-slate][data-btr-slate][data-btr-slate-dark]{') < raw.indexOf(A + '{'), 'after the dark block');
  // The colour scheme is a token: one html rule for light and dark.
  assert.match(css, /--sl-scheme:light;/); assert.match(css, /--sl-scheme:dark;/);
  assert.match(rules.find(([s]) => s === 'html[data-btr-slate]:not([data-btr-slate~=other])')[1], /color-scheme:var\(--sl-scheme\)/);
  // The settle runs only where motion is wanted; nothing has to undo it.
  assert.match(raw, /@supports \(animation-timeline:scroll\(\)\)\{@media \(prefers-reduced-motion:no-preference\)\{\s*html\[data-btr-slate~=motion\]\[data-btr-slate~=home\] :is\(\.bili-header__bar:not\(#btr-none\),#btr-slate-face\)\{animation:sl-dock-settle/);
  assert.doesNotMatch(css, /\.bili-header__bar(:not\(#btr-none\))?,html\[[^{]*\.bili-header__bar::after\{animation:none!important\}/);
  // The keycap: switched on by one html rule (display only); its looks, hover and the typing state are plain rules.
  assert.equal(rules.find(([s]) => s === 'html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar #nav-searchform .btr-sl-kbd')[1], 'display:inline-grid');
  assert.match(rules.find(([s]) => s === '.btr-sl-kbd')[1], /^display:none;place-items:center/);
  // While typing the trigger occupies no space. It must still be a tab stop
  // and recover its visible outline as soon as it takes keyboard focus.
  const tucked = rules.find(([s]) => s === '.btr-sl-kbd[data-editing]:not(:focus)')[1];
  assert.match(tucked, /position:absolute;width:0;height:0/);
  assert.match(tucked, /pointer-events:none/);
  assert.doesNotMatch(tucked, /display:none|visibility:hidden/);
  assert.match(rules.find(([s]) => s === '.btr-sl-kbd:focus-visible')[1], /outline:var\(--sl-focus-ring/);
  // Less motion from the OS: no press, no develop, no landing spring, and no hold on the player.
  const reduce = raw.slice(raw.lastIndexOf('@media (prefers-reduced-motion:reduce){'));
  assert.match(reduce, /#btr-slate-poster\{animation:none!important\}/);
  assert.match(reduce, /\.bili-video-card:is\(\[data-btr-landing\],\[data-btr-pressing\]\) :is\(\.bili-video-card__image,\.bili-video-card__cover img\)\{animation:none!important;transform:none!important\}/);
  assert.match(raw, /@media \(prefers-reduced-motion:no-preference\)\{html\[data-btr-slate\]\[data-btr-vt=open\] #playerWrap\{animation:sl-pad /);
  assert.match(raw, /@media \(prefers-reduced-motion:no-preference\)\{\nhtml\[data-btr-slate~=home\]\[data-btr-slate~=motion\] \.bili-video-card\[data-btr-pressing\] \.bili-video-card__image\{transform:scale\(var\(--sl-m-press\)\)/);
  // The sheet's share of rules keyed on <html> (perf-budget htmlBtrSelectors). 163 -> 182 with the loading state's five
  // signals, the back wait and the open swap; our own nodes' rules are plain, so the rest did not grow.
  assert.ok((raw.match(/html\[data-btr/g) || []).length <= 184, 'slate.css html[data-btr selectors'); // round 11b: +2, the bloom and its swap
});

test('slate.css: the homepage capsule is complete on its first frame and glides home with the pill (K2, J3)', () => {
  const raw = read('src', 'slate.css'), css = glassCss(), rules = glassRules(css);
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  const general = 'html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar:not(#btr-none)';
  // Held at the last complete header's width until B 站's is complete, then its own width.
  const hold = 'html[data-btr-slate~=home][data-btr-slate] .bili-header__bar:not(#btr-none):not(:has(:is(.header-avatar-wrap,.header-avatar-unlogin-wrap)))';
  assert.equal(body(hold), 'min-width:var(--sl-dock-min,0px)!important;max-width:var(--sl-dock-min,calc(100vw - 48px))!important');
  assert.ok(outranks(hold, general) > 0, 'outranks the general min/max width');
  // B 站's server-rendered entries are held under the whole face, and only then.
  assert.equal(body('html[data-btr-slate~=home][data-btr-slate-face] .bili-header__bar:not(#btr-none)>*'), 'opacity:0!important');
  // The face is shown while it exists (an unread dot can outlive the whole face) and centred as the capsule is.
  const show = body('html[data-btr-slate~=home] #btr-slate-face');
  assert.equal(show, 'display:block;left:0;right:0;margin:0 auto');
  assert.ok(outranks('html[data-btr-slate~=home] #btr-slate-face', '#btr-slate-face') > 0);
  assert.match(body('#btr-slate-face'), /top:var\(--sl-dock-top\);[^}]*width:var\(--sl-dock-min,0px\);height:var\(--sl-dock-h\)/, 'the capsule\'s box');
  // It settles with the capsule on the same scroll timeline, under no-preference only.
  assert.match(raw, /@media \(prefers-reduced-motion:no-preference\)\{\s*html\[data-btr-slate~=motion\]\[data-btr-slate~=home\] :is\(\.bili-header__bar:not\(#btr-none\),#btr-slate-face\)\{animation:sl-dock-settle linear both!important;animation-timeline:scroll\(root\)!important/);
  // Its parts as the capsule draws them: the well (with the ghost's placeholder and magnifier), the keycap, the divider.
  assert.match(body('#btr-slate-face>.btr-sl-face-search'), /border-radius:var\(--sl-r-full\);background:var\(--sl-fill-well\)/);
  assert.match(body('#btr-slate-ghost svg,#btr-slate-face>.btr-sl-face-search>svg'), /left:14px;top:14px;width:16px;height:16px/);
  assert.match(body('#btr-slate-face>.btr-sl-face-key'), /box-shadow:inset 0 0 0 1px var\(--sl-rule-2\)/);
  assert.equal(body('#btr-slate-face>.btr-sl-face-rule'), 'background:var(--sl-rule-2)');
  // The way back: the pill and the parts follow the same path home, on the way-back duration.
  assert.equal(body('html[data-btr-slate][data-btr-vt=back][data-btr-vt-dock]::view-transition-group(*.btr-dock-part)'), 'animation:sl-vt-follow var(--sl-m-d-fly-back) var(--sl-m-ease-fly) both');
  assert.equal(body('html[data-btr-slate][data-btr-vt][data-btr-vt-dock]::view-transition-new(*.btr-dock-part)'), 'animation:sl-vt-in var(--sl-m-d-swap) var(--sl-m-d-swap) var(--sl-ease) both');
  assert.equal(body('html[data-btr-slate][data-btr-vt=back]::view-transition'), '--sl-m-d-flight:var(--sl-m-d-fly-back)');
  assert.match(body('html[data-btr-slate]'), /--sl-m-d-flight:var\(--sl-m-d-fly\);/);
  for (const n of ['btr-hero', 'btr-dock']) assert.match(body(`html[data-btr-slate][data-btr-vt]::view-transition-group(${n})`), /^animation-duration:var\(--sl-m-d-flight\)/, n);
  assert.doesNotMatch(css, /\[data-btr-vt=back\]::view-transition-group\((btr-hero|btr-dock)\)/, 'one duration rule per group');
  // Kit's slot and boot's flight keep their keyframes.
  for (const k of ['sl-vt-out', 'sl-vt-in', 'sl-vt-follow']) assert.match(css, new RegExp(`@keyframes ${k}\\{`), k);
  // Hover before press on the brand, so the press fill wins while both match.
  const P = 'html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar';
  assert.ok(raw.indexOf(P + ' :is(.left-entry__item-trigger,.header-avatar-unlogin-entry):hover{') < raw.indexOf(P + ' .left-entry__item-trigger:active{'));
  assert.ok(rules.some(([s]) => s === P + ' :is(.right-entry__item-trigger,.right-entry__outside,.default-entry,.entry-title,.nav-search-btn):hover'));
});

test('slate.css: one theme (T1): one dark token set on the one attribute, nothing follows the OS, the change is one frame', () => {
  const raw = read('src', 'slate.css'), css = glassCss(), rules = glassRules(css);
  // Every dark value hangs off <html data-btr-slate-dark> (slate-boot.js writes ui-kit's resolved answer there).
  const dark = rules.filter(([s]) => /data-btr-slate-dark/.test(s || '')).map(([s]) => s);
  assert.deepEqual(dark, ['html[data-btr-slate][data-btr-slate][data-btr-slate-dark]', 'html[data-btr-slate][data-btr-slate][data-btr-slate-dark][data-btr-oled]']);
  // Nothing on Slate pages follows the OS or B 站's own theme markers on its own.
  assert.doesNotMatch(css, /prefers-color-scheme|bili_dark|\[data-theme/);
  // <html>'s colour scheme is the token, so scrollbars and form controls go with the theme.
  assert.match(rules.find(([s]) => s === 'html[data-btr-slate]:not([data-btr-slate~=other])')[1], /color-scheme:var\(--sl-scheme\)/);
  // The comment no longer claims the theme is read from <html>'s painted colour (our paper is painted there).
  assert.doesNotMatch(raw, /never sees its own paper/);
  // A page already drawn changes theme in one frame: no transition starts while <html data-btr-theme-flip> is set.
  const flip = 'html[data-btr-slate][data-btr-theme-flip] :not(#btr-n#btr-n#btr-n)';
  assert.equal(rules.find(([s]) => s === flip)[1], 'transition:none!important');
  // It outranks every !important transition in the Slate sheets (the capsule's search well, its entries, the toolbar).
  for (const f of ['slate.css', 'slate-watch.css', 'slate-home.css']) {
    for (const [sel, body] of glassRules(read('src', f).replace(/\/\*[\s\S]*?\*\//g, ''))) {
      if (!/transition[^;]*!important/.test(body || '') || /@/.test(sel) || sel === flip) continue;
      for (const one of sel.split(/,(?![^(]*\))/)) assert.ok(outranks(flip, one.trim()) > 0, `${f}: ${one.trim()}`);
    }
  }
});

test('slate.css: blocks hidden in the layout are not drawn on the video page\'s first frame (studioHidden)', () => {
  const css = glassCss(), rules = glassRules(css);
  const hide = rules.find(([s]) => /\[data-btr-studio-hide~=/.test(s || ''));
  assert.ok(hide, 'the early hide rule');
  assert.equal(hide[1], 'display:none!important');
  const sels = hide[0].split(/,\n?(?![^(]*\))/).map(x => x.trim());
  // One selector per block the editor can hide, matching studio.js's own rule for it (scope + catalogue selector).
  const scope = m => (m.zone === 'rail' ? '.right-container' : '.left-container');
  assert.deepEqual(sels, studioCore.HIDEABLE.map(id =>
    `html[data-btr-slate~=watch][data-btr-studio-early][data-btr-studio-hide~=${id}] ${scope(studioCore.BY_ID[id])} ${studioCore.BY_ID[id].sel}`));
  const studio = read('src', 'studio.js');
  assert.match(studio, /html\[data-btr-studio-hide~="\$\{id\}"\] \$\{scope\(core\.BY_ID\[id\]\)\} \$\{core\.BY_ID\[id\]\.sel\}\{display:none!important\}/);
  assert.match(studio, /const CONTAINER = '\.video-container-v1', LEFT = '\.left-container', RIGHT = '\.right-container';/);
});

test('slate.css: leaves html::after to the homepage row boxes, and never picks the header bar by its place', () => {
  const css = glassCss(), rules = glassRules(css);
  const sels = rules.flatMap(([s]) => (s || '').split(/,(?![^(]*\))/).map(x => x.trim())).filter(Boolean);
  // slate-home.css's held rows are <html>'s ::after (outside <body>, so B 站's feed filler does not measure them).
  const rootAfter = sels.filter(s => /^(?:html|:root)(?:\[[^\]]*\]|:not\([^)]*\)|:is\([^)]*\))*::?after$/.test(s));
  assert.deepEqual(rootAfter, [], 'no html::after or :root::after here');
  // For about half a second B 站's freshly mounted header sits beside the one that is flying (slate-boot.js): the
  // capsule's rules must hold for either, whatever their order.
  const placed = sels.filter(s => /\.bili-header__bar(?:\[[^\]]*\]|:not\([^)]*\))*:(?:first|last|nth|only)-(?:child|of-type)|\.bili-header__bar\S*\s*[+~]|[+~]\s*\S*\.bili-header__bar/.test(s));
  assert.deepEqual(placed, []);
});

test('slate-boot (P1): a prerendered page decides its first frame again on activation, from what is true then', () => {
  const src = read('src', 'slate-boot.js');
  const at = src.indexOf('  function activated() {');
  assert.ok(at > 0);
  const act = src.slice(at, src.indexOf('  if (document.prerendering) {', at));
  assert.match(act, /const next = core\.settings\(\{\.\.\.s, \.\.\.read\(\)\}\), lay = readLayout\(\);/);
  assert.match(act, /if \(moved\) \{ s = next; apply\(\); \} else \{ syncMemTab\(\); if \(laid\) preLayout\(\); \}/);
  assert.match(act, /armCap\(\); planOutline\(\);/);
  // The capsule's snapshot is read again; its avatar is fetched only now.
  assert.match(act, /if \(capsulePage\(\)\) put\(\{\}, dockVars\(\)\);/);
  assert.doesNotMatch(act, /once\(\(\)/, 'the outline\'s planning reads back what it writes');
  // Through lifecycle.js's shown-again bus (activation only), else the event itself.
  const wire = src.slice(src.indexOf('  if (document.prerendering) {', at), src.indexOf('/* ---------- video page: B 站\'s server text'));
  assert.match(wire, /LC\.onShown\(\(\{reason\}\) => \{ if \(reason !== 'activated'\) return; off\(\); activated\(\); \}\)/);
  assert.match(wire, /else document\.addEventListener\('prerenderingchange', activated, \{once: true\}\);/);
  const vars = src.slice(src.indexOf('function dockVars('), src.indexOf('if (capsulePage()) put({}, dockVars()); else'));
  assert.match(vars, /const a = !document\.prerendering && faceParts\(\)/, 'no avatar fetch for a page not shown yet');
});

test('slate-boot (C10): a reveal and a page back from the cache write <html> once; the settings echo only acts on a change', () => {
  const src = read('src', 'slate-boot.js');
  assert.match(src, /addEventListener\('pagereveal', e => once\(\(\) => reveal\(e\)\)\);/);
  assert.match(src, /once\(\(\) => \{ leavingTo = ''; unhold\(\); unname\(\); release\(\); \}\);/);
  // once() gathers put()s and writes each name once, the last value winning.
  const body = src.slice(src.indexOf('  let gather = null;'), src.indexOf('  // Without the shared pass'));
  const writes = [];
  const html = {style: {props: {}, getPropertyValue(k) { return this.props[k] || ''; }, setProperty(k, v) { writes.push(['var', k, v]); this.props[k] = v; }, removeProperty(k) { writes.push(['var', k, null]); delete this.props[k]; }},
    attrs: {}, hasAttribute(k) { return k in this.attrs; }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    setAttribute(k, v) { writes.push(['attr', k, v]); this.attrs[k] = v; }, removeAttribute(k) { writes.push(['attr', k, null]); delete this.attrs[k]; }};
  // A detached declaration as the browser's: "k: v;" pairs, kept in order.
  const decl = () => ({map: new Map(), get cssText() { return [...this.map].map(([k, v]) => `${k}: ${v};`).join(' '); },
    set cssText(t) { this.map = new Map(String(t).split(';').map(x => x.split(':').map(y => y.trim())).filter(([k]) => k)); },
    setProperty(k, v) { this.map.set(k, v); }, removeProperty(k) { this.map.delete(k); }});
  const document = {createElement: () => ({style: decl()})};
  html.style.cssText = '';
  const set = html.setAttribute.bind(html);
  html.setAttribute = (k, v) => { if (k === 'style') { const d = decl(); d.cssText = v; html.style.props = Object.fromEntries(d.map); } set(k, v); };
  Object.defineProperty(html.style, 'cssText', {get() { return Object.entries(this.props).map(([k, v]) => `${k}: ${v};`).join(' '); }, set() {}});
  const markers = [], sheets = [];
  document.head = {append(el) { sheets.push(el); el.isConnected = true; el.remove = () => { el.isConnected = false; sheets.splice(sheets.indexOf(el), 1); }; }};
  const named = new Map(['btr-hero', 'btr-dock', 'btr-dock-slot'].map(n =>
    [{style: {viewTransitionName: n}, setAttribute: (k, v) => markers.push([n, k, v])}, '']));
  const {put, once} = new Function('html', 'document', 'named', `${body}; return {put, once};`)(html, document, named);
  html.style.props = {'--b-own': '4px'};
  once(() => { put({'data-btr-vt': 'back'}, {'--btr-st-pad': '1px'}); put({'data-btr-vt-dock': ''}, {'--btr-st-gap': '3px'}); put({'data-btr-vt': 'late'}); });
  assert.deepEqual(writes, [['attr', 'style', '--b-own: 4px; --btr-st-pad: 1px; --btr-st-gap: 3px;'], ['attr', 'data-btr-vt', 'late'], ['attr', 'data-btr-vt-dock', '']],
    'the variables in one style write, B 站\'s own inline property kept; then the attributes');
  writes.length = 0;
  put({}, {'--btr-st-pad': '2px'});
  assert.deepEqual(writes, [['var', '--btr-st-pad', '2px']], 'a single variable is set on its own');
  writes.length = 0;
  once(() => { put({'data-btr-vt': null}); put({'data-btr-vt': 'late'}); });
  assert.deepEqual(writes, [], 'a name taken off and put back as it was is not written');
  assert.deepEqual(markers, [['btr-dock', 'data-btr-slate-vt', 'ride']]);
  once(() => { put({}, {'--sl-m-ox':'1px'}); put({}, {'--sl-m-dock-dx':'3px'}); });
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].textContent, 'html[data-btr-vt]::view-transition{--sl-m-ox:1px;--sl-m-dock-dx:3px}');
  put({}, {'--sl-m-ox':'2px'});
  assert.equal(sheets[0].textContent, 'html[data-btr-vt]::view-transition{--sl-m-ox:2px;--sl-m-dock-dx:3px}');
  put({}, {'--sl-m-ox':null, '--sl-m-dock-dx':null});
  assert.equal(sheets.length, 0);
  assert.deepEqual(writes, [], 'flight offsets never cascade through the grid');
  // The stored settings confirm the mirror a task after document_start, and run the settings pass only if they differ.
  const store = src.slice(src.indexOf('  const fromStorage = v => {'), src.indexOf('chrome.storage.onChanged.addListener'));
  assert.match(store, /if \(moved\) apply\(\); else if \(JSON\.stringify\(layout\) !== was\) preLayout\(\);/);
  assert.match(store, /setTimeout\(\(\) => \{ try \{\n\s+chrome\.storage\.sync\.get/);
  assert.match(src, /function mirror\(\) \{ const t = JSON\.stringify\(s\); if \(t === mirrored\) return;/);
  assert.ok(src.indexOf('let mirrored = null, laidOut = null;') < src.indexOf('let s = core.settings(read())'), 'declared before the first read');
});

test('slate-boot (K6): the first frame\'s capsule sizes are slate.css\'s tokens, not read from the page\'s style', () => {
  const src = read('src', 'slate-boot.js');
  const [, top, h] = src.match(/const DOCK_TOP = (\d+), DOCK_H = (\d+);/);
  const css = read('src', 'slate.css');
  assert.match(css, new RegExp(`--sl-dock-top:${top}px;--sl-dock-h:${h}px;`));
  assert.equal((css.match(/--sl-dock-top:/g) || []).length, 1, 'one definition, no media query to follow');
  assert.equal((css.match(/--sl-dock-h:/g) || []).length, 1);
  assert.doesNotMatch(src, /px\('--sl-dock-(?:top|h)'\)/);
  assert.match(src, /\n {2}setTimeout\(\(\) => \{ try \{ localStorage\.removeItem\('btr-slate-no-bfcache'\);/, 'no idle callback set up in the document_start task');
});

test('slate-boot (T1): the theme is ui-kit\'s answer; a change on a drawn page flips in one frame (data-btr-theme-flip)', async () => {
  const src = read('src', 'slate-boot.js');
  assert.match(src, /if \(ui\?\.onTheme\) ui\.onTheme\(dark => put\(\{'data-btr-slate-dark': dark \? '' : null, \.\.\.flip\(dark\)\}\)\);/);
  const cb = src.slice(src.indexOf('function flip(dark) {'), src.indexOf('if (ui?.onTheme)'));
  // The first answer (document_start) is written plainly; a later change carries the flip in the same write.
  assert.match(cb, /if \(!themed \|\| html\.hasAttribute\('data-btr-slate-dark'\) === !!dark\) \{ themed = true; return \{\}; \}/);
  assert.match(cb, /return \{'data-btr-theme-flip': ''\};/);
  // Taken off at the frame after the one that drew the new theme (two frames: rAF runs before that frame's style), and
  // on a page drawn by B 站's bili-theme sheet not before the swapped sheet has loaded (600 ms at most).
  const decl = src.slice(src.indexOf('let themed = false'), src.indexOf('if (ui?.onTheme)'));
  const run = sheets => {
    const frames = [], timers = [], writes = [], attrs = new Set();
    const html = {hasAttribute: k => attrs.has(k)};
    const document = {querySelectorAll: () => sheets};
    const put = a => { writes.push(a); for (const [k, v] of Object.entries(a)) if (v == null) attrs.delete(k); else attrs.add(k); };
    const flip = new Function('html', 'document', 'put', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', `${decl}; return flip;`)(
      html, document, put, f => frames.push(f), () => {}, (f, ms) => timers.push({f, ms}));
    const set = dark => put({'data-btr-slate-dark': dark ? '' : null, ...flip(dark)});
    return {set, frames, timers, writes, attrs, tick: () => frames.splice(0).forEach(f => f())};
  };
  const tick = () => new Promise(r => setImmediate(r));
  {
    const p = run([]);
    p.set(false);
    assert.equal(p.attrs.has('data-btr-theme-flip'), false, 'the first answer is written plainly');
    p.set(true);
    assert.equal(p.attrs.has('data-btr-theme-flip'), true, 'a change carries the flip in the same write');
    p.tick(); assert.equal(p.attrs.has('data-btr-theme-flip'), true, 'still on at the frame that draws the new theme');
    p.tick(); assert.equal(p.attrs.has('data-btr-theme-flip'), false, 'off the frame after');
  }
  {
    const handlers = {};
    const sheet = {getAttribute: () => '//s1.hdslb.com/bfs/static/stone-free/dyn/css/bili-theme/dark.css', addEventListener: (t, f) => { (handlers[t] ||= []).push(f); }};
    const p = run([sheet]);
    p.set(false); p.set(true);
    p.tick(); p.tick(); await tick();
    assert.equal(p.attrs.has('data-btr-theme-flip'), true, 'held while B 站\'s swapped sheet loads');
    assert.equal(p.timers.at(-1).ms, 600, 'never past 600 ms');
    handlers.load[0](); await tick();
    assert.equal(p.attrs.has('data-btr-theme-flip'), false, 'let go once it has loaded');
    // A second change while the first is held: only the latest one lets go.
    p.set(false); const first = handlers.load.at(-1);
    p.set(true); p.tick(); p.tick();
    first(); await tick();
    assert.equal(p.attrs.has('data-btr-theme-flip'), true, 'an older change does not end a newer one');
    handlers.load.at(-1)(); await tick();
    assert.equal(p.attrs.has('data-btr-theme-flip'), false);
  }
  // The only writer of the dark attribute; no theme logic of its own (no OS query, no cookie, no B 站 class).
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'src')).filter(f => f.endsWith('.js') && f !== 'slate-boot.js')) {
    assert.doesNotMatch(read('src', f), /(?:setAttribute|put|root)\(\{?['"]data-btr-slate-dark/, f);
  }
  assert.doesNotMatch(src, /prefers-color-scheme|theme_style|bili_dark|document\.cookie/);
});

test('slate-boot: blocks hidden in the editor are left out of the first frame (data-btr-studio-hide with the early layout)', () => {
  const src = read('src', 'slate-boot.js');
  const lay = src.slice(src.indexOf('function layEarly('), src.indexOf('function endEarly('));
  assert.match(lay, /const hide = Array\.isArray\(layout\.studioHidden\) && layout\.studioHidden\.length \? layout\.studioHidden\.join\(' '\) : null;/);
  assert.match(lay, /'data-btr-studio-hide': hide\}/);
  const end = src.slice(src.indexOf('function endEarly('), src.indexOf('preLayout(true);'));
  assert.match(end, /'data-btr-studio-hide': null\}/, 'given back with the layout when studio.js never takes over');
  // The same words studio.js writes (studio-core HIDEABLE ids, space-separated), so its take-over changes nothing.
  assert.match(read('src', 'studio.js'), /setAttr\('data-btr-studio-hide', !editing && s\.studioHidden\.length \? s\.studioHidden\.join\(' '\) : null\);/);
  const css = read('src', 'slate.css');
  for (const id of studioCore.HIDEABLE) assert.match(css, new RegExp(`\\[data-btr-studio-early\\]\\[data-btr-studio-hide~=${id}\\]`), id);
});

test('slate-boot (C10, K6): the document_start task writes <html> once after the redesign flag, and plans 「脉络」 a task later', () => {
  const src = read('src', 'slate-boot.js');
  // data-btr-slate goes first and alone: geometry() measures under it. Everything after it in this task is gathered
  // and written by one microtask, which also ends the gathering if the script throws on the way.
  // The flush is queued before the flag is written: it runs before the observers waiting for the flag hear of it
  // (ui-kit.js's capsule slot reads --sl-dock-min there).
  assert.match(src, /\n  queueMicrotask\(\(\) => \{ const g = gather; gather = null; if \(g\) put\(g\.attrs, g\.vars\); \}\);\n  apply\(\);\n  gather = \{attrs: \{\}, vars: \{\}\};\n/);
  assert.ok(src.indexOf('  gather = {attrs: {}, vars: {}};\n') < src.indexOf('ui.onTheme(dark =>'), 'the theme is in the one write');
  assert.ok(src.indexOf('queueMicrotask(() => { const g = gather') < src.indexOf('preLayout(true);'), 'so is the early layout');
  // Run the gathering as written: three put()s in the task, one style write and each attribute once.
  const body = src.slice(src.indexOf('  let gather = null;'), src.indexOf('  // Without the shared pass'));
  const writes = [];
  const html = {style: {props: {}, getPropertyValue(k) { return this.props[k] || ''; }, setProperty(k, v) { writes.push(['var', k]); this.props[k] = v; }, removeProperty(k) { delete this.props[k]; }, get cssText() { return ''; }},
    attrs: {}, hasAttribute(k) { return k in this.attrs; }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    setAttribute(k, v) { writes.push(['attr', k]); this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }};
  const document = {createElement: () => ({style: {cssText: '', setProperty() {}, removeProperty() {}}})};
  const run = new Function('html', 'document', 'queueMicrotask', `${body};
    gather = {attrs: {}, vars: {}};
    queueMicrotask(() => { const g = gather; gather = null; if (g) put(g.attrs, g.vars); });
    put({'data-btr-slate-dark': ''}); put({'data-btr-studio': 'left'}, {'--btr-st-pad': '24px', '--btr-st-gap': '20px'}); put({}, {'--sl-dock-min': '777px'});
    return () => gather;`);
  const q = [];
  const open = run(html, document, fn => q.push(fn));
  assert.deepEqual(writes, [], 'nothing written inside the task');
  assert.ok(open());
  q.forEach(f => f());
  assert.equal(open(), null);
  assert.deepEqual(writes.filter(w => w[0] === 'attr').map(w => w[1]), ['style', 'data-btr-slate-dark', 'data-btr-studio']);
  // The first plan of 「脉络」 waits for the next task (the chapter index's titles are parsed there).
  assert.match(src, /new MutationObserver\(planOutline\)\.observe\(html, [^\n]+\n(?:\s*\/\/[^\n]*\n)*\s*setTimeout\(planOutline, 0\);/);
});

test('slate-boot (B1): the way back flies into the card that is drawn, not a hidden one for the same video', () => {
  const src = read('src', 'slate-boot.js');
  const fn = src.slice(src.indexOf('  function cardFor('), src.indexOf('  /* A Back that reloaded the homepage'));
  const mk = (rects) => {
    const c = {id: rects, querySelector: () => null};
    const img = {closest: sel => (sel === '.bili-video-card__image' ? {img: rects} : null)};
    const a = {getClientRects: () => ({length: rects}), closest: sel => (sel === '.bili-video-card' ? c : null)};
    c.querySelector = () => img;
    return {a, c};
  };
  const hidden = mk(0), shown = mk(1);
  const document = {querySelectorAll: () => [hidden.a, shown.a]};
  const coverOf = a => a.closest('.bili-video-card').querySelector();
  const cardFor = new Function('document', 'coverOf', `${fn}; return cardFor;`)(document, coverOf);
  assert.equal(cardFor('BV1xxxxxxxxxx').card, shown.c);
  assert.equal(new Function('document', 'coverOf', `${fn}; return cardFor;`)({querySelectorAll: () => [hidden.a]}, coverOf)('BV1xxxxxxxxxx'), null);
});

test('slate.css: the capsule\'s contents change hands once on the flight, and the glass body never thins (JY-5)', () => {
  const css = glassCss(), rules = glassRules(css);
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  // B 站's entries in the arriving capsule are parts of their own (browser-made unique names), only in the bar boot named.
  assert.equal(body('html[data-btr-slate] .bili-header__bar[data-btr-slate-vt=ride]>*'), 'view-transition-name:match-element;view-transition-class:btr-dock-part');
  // The leaving pill (contents and all) is out over the swap; the parts come in only after it, never both at once.
  const old = body('html[data-btr-slate][data-btr-vt]::view-transition-old(btr-dock)'), neu = body('html[data-btr-slate][data-btr-vt]::view-transition-new(btr-dock)');
  assert.match(old, /animation:sl-vt-out var\(--sl-m-d-swap\) linear both$/);
  assert.match(neu, /animation:sl-vt-in var\(--sl-m-d-swap\) linear both$/, 'the empty arriving pill on the same curve and time');
  assert.match(body('html[data-btr-slate][data-btr-vt][data-btr-vt-dock]::view-transition-new(*.btr-dock-part)'), /^animation:sl-vt-in var\(--sl-m-d-swap\) var\(--sl-m-d-swap\) /, 'parts wait the whole swap');
  // The two pills add up (the browser's isolation and plus-lighter): nothing turns them back to a plain crossfade.
  assert.doesNotMatch(old + neu, /mix-blend-mode/);
  assert.ok(!rules.some(([s]) => /image-pair\(btr-dock\)/.test(s || '')), 'no isolation:auto on the pill pair');
});

test('slate.css: B 站\'s header panels wrap as B 站 draws them and carry no B 站 blue (DS-POP-1, DS-POP-2)', () => {
  const css = glassCss(), rules = glassRules(css);
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  const P = 'html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar';
  // The capsule is nowrap (it must stay one row); its panels are not, so 收藏 and 历史 clamp titles to two lines.
  assert.match(body(P + ':not(#btr-none)'), /white-space:nowrap!important/);
  assert.match(body(P + ' .v-popover'), /white-space:normal!important/);
  // B 站's blue is one variable: ink inside the panels; the current folder is the selected state layer, not a fill.
  assert.match(body(P + ' .v-popover-content'), /--brand_blue:var\(--sl-ink\)$/);
  assert.equal(body(P + ' .v-popover-content .tab-item--active'), 'background:var(--sl-state-selected)!important;color:var(--sl-ink)!important');
  assert.equal(body(P + ' .v-popover-content .tab-item--active .tab-item__num'), 'color:var(--sl-ink-3)!important', 'B 站 paints the count white');
});

test('slate.css: the page padding steps 48 / 40 / 32 at 1600 and 1200 wide, from one token', () => {
  const css = glassCss();
  const m = css.match(/--sl-page-pad:calc\(32px \+ clamp\(0px, \(100vw - 1199\.5px\) \* 100, 8px\) \+ clamp\(0px, \(100vw - 1599\.5px\) \* 100, 8px\)\);/);
  assert.ok(m, 'the stepped token');
  const pad = vw => 32 + Math.min(8, Math.max(0, (vw - 1199.5) * 100)) + Math.min(8, Math.max(0, (vw - 1599.5) * 100));
  for (const [vw, want] of [[1024, 32], [1199, 32], [1200, 40], [1599, 40], [1600, 48], [1728, 48], [2560, 48]]) assert.equal(pad(vw), want, String(vw));
  assert.doesNotMatch(css, /--sl-page-pad:40px|--sl-page-pad:32px/, 'no per-width rule left');
});

test('slate.css: on Back, dissolve the rail separately and ease the change in focus as the cover arrives', () => {
  const css = glassCss(), rules = glassRules(css);
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  // The first frame hands over to the cover after a short lead. The title arrives later.
  const back = 'html[data-btr-slate][data-btr-vt=back]';
  for (const w of ['old', 'new']) assert.match(body(`${back}::view-transition-${w}(root)`), /mix-blend-mode:normal/);
  assert.match(body(`${back}::view-transition-new(root)`), /,sl-vt-in 212ms 50ms cubic-bezier\(\.3,0,\.46,1\)/);
  assert.match(body('html[data-btr-slate][data-btr-vt=back]::view-transition-old(root)'), /sl-vt-out 148ms/);
  assert.match(body('html[data-btr-slate][data-btr-vt=back]::view-transition-image-pair(root)'), /background:color-mix/);
  assert.equal(body('html[data-btr-slate][data-btr-vt=back]::view-transition-old(btr-hero)'), 'animation:sl-old-focus 91ms cubic-bezier(.2,.4,.34,1) both');
  assert.equal(body('html[data-btr-slate][data-btr-vt=back]::view-transition-new(btr-hero)'), 'animation:sl-vt-in calc(var(--sl-m-d-fly-back) * .24) 19ms cubic-bezier(.4,0,.56,1) both');
  // The old picture stays opaque under it, so the flight never shows a hole.
  assert.match(body('html[data-btr-slate][data-btr-vt]::view-transition-old(btr-hero),html[data-btr-slate][data-btr-vt]::view-transition-new(btr-hero)'), /mix-blend-mode:normal;animation:none$/);
});

test('slate.css: an unread mark has one look, from the face\'s stand-in to B 站\'s own badge (one fill, both themes)', () => {
  const raw = read('src', 'slate.css'), css = glassCss(), rules = glassRules(css);
  const body = sel => { const r = rules.find(([s]) => s === sel); assert.ok(r, `no rule ${sel}`); return r[1]; };
  // B 站's mark is .red-num today (it was .red-num--message and the like): matched by name part, as slate-boot.js does.
  const mark = body('html[data-btr-slate]:not([data-btr-slate~=other]) .bili-header__bar :is([class*=red-num],[class*=red-point])');
  assert.match(mark, /background:var\(--sl-pink-badge\)!important;color:#fff!important;box-shadow:0 0 0 2px var\(--sl-glass-solid\)!important/);
  // The stand-in dot drawn before B 站's header is up has the same fill and ring.
  assert.match(body('#btr-slate-face>.btr-sl-face-dot'), /background:var\(--sl-pink-badge\);box-shadow:0 0 0 2px var\(--sl-glass-solid\)/);
  // One value for both themes: the dark set does not move it.
  assert.match(body('html[data-btr-slate][data-btr-slate]'), /--sl-pink-badge:#d6336c;/);
  assert.doesNotMatch(body('html[data-btr-slate][data-btr-slate][data-btr-slate-dark]'), /--sl-pink-badge/);
  assert.doesNotMatch(raw, /red-num--message,\.red-num--dynamic/, 'no rule left on the old class names only');
});

test('slate.css (LD): the loading state is one blank sheet and one meter; no fog, no recede, no blur, no running strip on the way out', () => {
  const css = read('src', 'slate.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = css.split('}').map(b => b.split('{')).filter(r => r.length === 2).map(([a, b]) => [a.trim(), b]);
  const body = sel => { const r = rules.find(([s]) => s === sel || s.split(',').includes(sel)); assert.ok(r, `no rule ${sel}`); return r[1]; };
  // Avoid a flash on warm navigations. The scrim is fully laid at 250ms.
  const scrim = body('html[data-btr-slate~=home][data-btr-leaving] #btr-slate-scrim');
  assert.match(scrim, /background:var\(--sl-paper\)/); assert.match(scrim, /animation:sl-vt-in 250ms cubic-bezier\(\.24,\.01,\.4,1\) both/);
  assert.doesNotMatch(css, /55%,transparent|sl-vt-recede|--sl-m-recede-(scale|dim)|--sl-m-d-recede|--sl-m-ease-recede/);
  // The root swap forward: normal blend on both images (the default plus-lighter adds two opaque papers into a white flash).
  const O = 'html[data-btr-slate][data-btr-vt=open]';
  assert.match(body(`${O}::view-transition-old(root)`), /^animation:none;mix-blend-mode:normal$/);
  assert.match(body(`${O}[data-btr-vt-set]::view-transition-new(root)`), /mix-blend-mode:normal/);
  assert.doesNotMatch(body(O + ':not([data-btr-vt-set])::view-transition-new(root)'), /scale|blur|brightness|filter/);
  assert.doesNotMatch(css, /\[data-btr-vt=open\].+?\[data-btr-vt-set\]\)?::view-transition-old\(root\)/, 'one outgoing image rule on warm and cold starts');
  assert.match(body(O + ':not([data-btr-vt-set])::view-transition-new(root)'), /var\(--sl-dur-3\) cubic-bezier\([^)]+\) both;mix-blend-mode:normal$/);
  // The four marks and nothing else is drawn on a blank; the one moving thing is the breathing stripe, opacity only.
  assert.match(body('#btr-sl-blank .l'), /height:10px;margin-top:-10px;border-radius:6px;background:var\(--sl-ld-line\)/);
  assert.match(body('#btr-sl-blank .w'), /background:var\(--sl-ld-well\)/); assert.match(body('#btr-sl-blank .c'), /background:var\(--sl-ld-cover\)/);
  assert.match(body('#btr-sl-blank .r'), /background:var\(--sl-rule\)/);
  // A calm pill filled by six steps; --n is counted from attributes that exist, no script writes it.
  assert.match(body('#btr-sl-blank .bk-meter'), /--n:calc\(var\(--btr-ld-n0,2\) \+ var\(--btr-ld-a,0\) \+ var\(--btr-ld-b,0\) \+ var\(--btr-ld-c,0\) \+ var\(--btr-ld-d,0\)\)/);
  for (const [attr, v] of [['data-btr-sl-upin', 'a'], ['data-btr-sl-sendin', 'b'], ['data-btr-hydrated', 'c'], ['data-btr-sl-outline', 'd']]) {
    assert.equal(body(`html[data-btr-slate][${attr}] #btr-sl-blank .bk-meter`), `--btr-ld-${v}:1`);
  }
  // The pill grows by transform on the spring; the sheen is a single transform loop (tested in the Round 13 test below).
  // More contrast: the lines and the stripes at rule-2. Forced colours: outlines in GrayText, CanvasText fills, no breath.
  assert.match(css, /@media \(prefers-contrast:more\)\{html\[data-btr-slate\]\[data-btr-slate\]\[data-btr-slate\]\{--sl-ld-line:var\(--sl-rule-2\);--sl-ld-tick-off:var\(--sl-rule-2\)\}\}/);
  const forced = css.slice(css.indexOf('@media (forced-colors:active){\n  html[data-btr-slate~=home][data-btr-leaving] #btr-slate-scrim'));
  assert.match(forced, /#btr-slate-scrim\{background:Canvas\}/); assert.match(forced, /#btr-sl-blank :is\(\.l,\.r\)\{background:GrayText\}/);
  assert.match(forced, /#btr-sl-blank \.bk-meter b\{background:CanvasText\}/);
  // Colours are tokens only (the dark and OLED themes need no rule of their own here).
  for (const [s, b] of rules.filter(([s]) => s.startsWith('#btr-sl-blank') || s.startsWith('#btr-slate-backing'))) assert.doesNotMatch(b.replace(/mask-image:[^;]*;?/g, ''), /#[0-9a-f]{3,8}\b|rgba?\(/i, s);
  // Only one place draws a blank on the homepage: inside the scrim.
  assert.equal(body('#btr-slate-scrim>#btr-sl-blank'), 'display:block');
});

test('slate.css (BK): the transition waits paused, the back press answers at once, a restored page holds its height', () => {
  const css = read('src', 'slate.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = css.split('}').map(b => b.split('{')).filter(r => r.length === 2).map(([a, b]) => [a.trim(), b]);
  // Every pseudo of the transition stands at its first frame while <html data-btr-vt-wait> is set: old page whole, new
  // page and capsule not started. !important because the dock parts' animations are shorthands of equal specificity.
  const wait = rules.find(([s]) => s.includes('[data-btr-vt-wait]::view-transition-group(*)'));
  assert.ok(wait, 'a paused rule');
  for (const k of ['group', 'image-pair', 'old', 'new']) assert.ok(wait[0].includes(`html[data-btr-slate][data-btr-vt][data-btr-vt-wait]::view-transition-${k}(*)`), k);
  assert.equal(wait[1], 'animation-play-state:paused!important');
  // The back press: paper over the video page after 200ms (a cache hit never shows it), under the capsule (1002), a
  // meter standing at its first stripe, not breathing.
  assert.equal(rules.find(([s]) => s === '#btr-slate-backing')[1], 'display:none');
  const on = rules.find(([s]) => s === 'html[data-btr-slate~=watch][data-btr-backing] #btr-slate-backing')[1];
  assert.match(on, /position:fixed;inset:0;z-index:1001;pointer-events:none;background:var\(--sl-paper\)/);
  assert.match(on, /animation:sl-vt-in var\(--sl-dur-3\) var\(--sl-ease-out\) 200ms both/);
  assert.equal(rules.find(([s]) => s === '#btr-slate-backing .bk-meter')[1], '--n:1');
  assert.match(rules.filter(([s]) => s === '#btr-slate-backing .bk-meter')[1][1], /left:50%;right:auto;[^}]*animation:none/);
  assert.match(css, /html\[data-btr-slate~=watch\]\[data-btr-backing\] #btr-slate-backing\{background:Canvas\}/);
  // The restored homepage keeps the height it had.
  assert.equal(rules.find(([s]) => s === 'html[data-btr-slate~=home][data-btr-feed-restore]')[1], 'min-height:var(--btr-restore-h,0px)');
});

test('slate-core (LD): the rail blank\'s list kind and the homepage sheet\'s boxes', () => {
  // Both remembered tabs lead to one list, or the first frame waits for the rail's server text.
  assert.equal(core.blankKind({tab: 'danmaku', pod: false}), 'rows');
  assert.equal(core.blankKind({tab: 'brief', pod: true}), 'rows');
  assert.equal(core.blankKind({tab: 'next', pod: true}), 'next');
  assert.equal(core.blankKind({tab: 'pod', pod: true}), 'pod');
  assert.equal(core.blankKind({tab: 'pod', pod: false}), 'next', 'a remembered 选集 on a video without a list');
  assert.equal(core.blankKind({tab: '', pod: true}), 'pod');
  assert.equal(core.blankKind({tab: '', pod: false}), 'next');
  assert.equal(core.blankKind({tab: '', pod: null}), '', 'the default depends on the rail');
  assert.equal(core.blankKind({tab: 'pod', pod: null}), 'pod');
  assert.equal(core.blankKind({tab: 'work', pod: false}), 'next', 'a tab that no longer exists reads as none');
  // 1728×1000, the studio layout: player 24..1320 × 88..817, bar 56, gap 24, rail 360.
  const dest = {left: 24, top: 88, width: 1296, height: 729};
  const b = core.sheetBoxes({dest, bar: 56, gap: 24, rail: 360, side: 'left', vh: 1000});
  assert.deepEqual(b.send, {left: 24, top: 817, width: 1296, height: 56});
  assert.deepEqual(b.title, {left: 24, top: 905, width: 1296});
  assert.deepEqual(b.rail, {left: 1344, top: 88, width: 360, height: 896});
  assert.equal(core.sheetBoxes({dest: {left: 384, top: 88, width: 1296, height: 729}, bar: 56, gap: 24, rail: 360, side: 'right', vh: 1000}).rail.left, 0, 'mirrored: the rail is on the left');
  assert.equal(core.sheetBoxes({dest: null, bar: 56, gap: 24, rail: 360, vh: 1000}), null);
  assert.equal(core.sheetBoxes({dest, bar: 0, gap: 24, rail: 360, vh: 1000}), null);
});

test('slate-boot (LD): the sheet on the click, the sharp cover, the blanks and signals of the video page', () => {
  const src = read('src', 'slate-boot.js');
  // The sheet: paper (CSS), the clicked card's title and the two blanks on the studio geometry; no strip on the cover.
  assert.match(src, /dest = target\(\);\n    const boxes = dest && core\.sheetBoxes\(\{dest, bar: dest\.bar, gap: dest\.gap, rail: dest\.rail, side: layout\.studioSide, vh: innerHeight\}\);/);
  assert.match(src, /btrBlank\(\{kind: 'next', parts: \['send', 'rail'\]\}\)/);
  assert.match(src, /h\.className = 'btr-sl-sheet-title'; h\.textContent = title;/);
  assert.doesNotMatch(src, /held\.append\(pic, document\.createElement\('i'\)\)|el\.querySelector\('i'\)\?\.animate/);
  // pageswap: the meter steps to 2 (on the scrim), the sheet counts as laid after a 250ms fade, and it travels in HANDOFF.
  assert.match(src, /const set = !!scrim && performance\.now\(\) - heldAt >= 250;/);
  // Do not interleave scrim writes with the last reads of the live frame on exit.
  const swap = src.slice(src.indexOf('feedPosition = {y:'), src.indexOf('// Video → homepage: the picture'));
  assert.match(swap, /h: Math\.round\(html\.scrollHeight\)/);
  assert.match(swap, /const cs = getComputedStyle\(held\)[\s\S]*scrim\?\.setAttribute\('data-btr-swapped', ''\);\s+unname\(\)/);
  assert.match(src, /placed, set, dock: at\}/);
  // reveal: data-btr-vt-set goes in with the direction, in the reveal's one write; unname takes it off with the rest.
  assert.match(src, /if \(h\.set\) put\(\{'data-btr-vt-set': ''\}\);/);
  assert.match(src, /'data-btr-vt-set': null, 'data-btr-vt-wait': null\}/);
  // The sharp cover: hover intent (140ms on one card) or the press, one request per URL, the very URL sharpen() asks for.
  assert.match(src, /const INTENT_MS = 140, intents = new Map\(\);/);
  assert.match(src, /core\.coverAt\?\.\(img\.currentSrc \|\| img\.src, place\.width \* Math\.min\(2, devicePixelRatio \|\| 1\)\)/);
  assert.match(src, /if \(intents\.size > 4\) intents\.delete\(intents\.keys\(\)\.next\(\)\.value\);/);
  assert.match(src, /pic\.src = sharp\?\.ready \? sharp\.url : src;/);
  assert.match(src, /if \(sharp && !sharp\.ready\) sharp\.pic\.decode\(\)\.then\(\(\) => \{ if \(held === mine && pic\.isConnected\) pic\.src = sharp\.url; \}/);
  // The video page's blank: a child of <body> from the first frame, where anchors and the studio layout are.
  assert.match(src, /if \(!ANCHORS \|\| !layout\.studioEnabled \|\| !\/\\\/video\\\/\(\?:BV\|av\)\/i\.test\(location\.pathname\)\) \{ blank = false; return; \}/);
  assert.match(src, /blank = btrBlank\(\{kind: a && a === b \? a : ''\}\);\n\s+document\.body\.append\(blank\);/);
  assert.match(src, /blankKindLate\(blank, core\.blankKind\(\{tab: pod \? memTabs\.pod : memTabs\.plain, pod\}\)\);/);
  // The signals: the real danmaku bar and the comments' height, each with a limit after load, staged into the shared pass.
  assert.match(src, /querySelector\('#playerWrap \.bpx-player-container\[data-screen\] \.bpx-player-sending-area \.bpx-player-dm-input'\)/);
  assert.match(src, /if \(box && app\?\.contains\(box\)\) return;/);
  assert.match(src, /const el = app\?\.querySelector\('bili-comments'\);/);
  assert.match(src, /ro\.observe\(el, \{box: 'border-box'\}\)/);
  assert.match(src, /item\.target === box && \(item\.borderBoxSize\?\.\[0\]\?\.blockSize \?\? item\.contentRect\.height\) > 300\) cmtOut\(\)/);
  // Compact field geometry on the home scrim AND the watch placeholder.
  const bar = read('src', 'slate.css');
  assert.match(bar, /--sl-dm-limit:clamp\(416px,36vw,640px\);--sl-dm-offset:12px/);
  assert.match(bar, /--sl-dm-span:min\(calc\(100% - 179px\),var\(--sl-dm-limit\)\);translate:0 var\(--sl-dm-offset\)/);
  assert.match(src, /bmark\(s, 'w o', 93, [^\n]*bmark\(s, 'w o', 129, /);
  assert.match(src, /bmark\(s, 'w', 'calc\(100% - 2px - var\(--sl-dm-span\)\)', 'calc\(50% - 18px\)', 'var\(--sl-dm-span\)', 36\)/);
  assert.match(src, /bmark\(s, 'w w2', 'calc\(100% - 67px\)', 'calc\(50% - 15px\)', 62, 30\)/);
  assert.match(src, /afterLoad\(6000, sendOut\); afterLoad\(8000, cmtOut\);/);
  assert.match(src, /rootWrite\(\{\[SEND_IN\]: ''\}\)/); assert.match(src, /rootWrite\(\{\[CMT_IN\]: ''\}\)/);
  assert.match(src, /if \(kind === 'watch' && s\.slateEnabled\) armSignals\(\);/);
});

test('slate-boot (BK): the transition waits for the restored feed, and the back press answers at once', () => {
  const src = read('src', 'slate-boot.js');
  const wait = src.slice(src.indexOf('function waitFeed('), src.indexOf('function backHome('));
  assert.match(wait, /if \(!vt \|\| !html\.hasAttribute\(FEED\) \|\| stagedFor\(id\)\) return;/);
  assert.match(wait, /put\(\{'data-btr-vt-wait': ''\}\);/);
  assert.match(wait, /attributeFilter: \[FEED, STAGE\]/); assert.match(wait, /const ready = \(\) => !html\.hasAttribute\(FEED\) \|\| stagedFor\(id\);/);
  assert.match(src, /const FEED_WAIT = 1500, FEED = 'data-btr-feed-restore', STAGE = 'data-btr-back-stage';/);
  assert.match(wait, /cap = setTimeout\(go, FEED_WAIT\);/); assert.match(wait, /vt\.finished\.then\(go, go\);/);
  assert.match(wait, /requestAnimationFrame\(release\); setTimeout\(release, 120\)/);
  // The wait is also lifted synchronously inside the observer (a hydration long task starves the rAF and timer writes).
  assert.match(wait, /if \(ready\(\)\) \{ put\(\{'data-btr-vt-wait': null\}\); go\(\); \}/);
  // LD-4: the cover does not follow a player box that is not the laid-out one while the studio layout is on.
  const landSrc = src.slice(src.indexOf('function land('), src.indexOf('function waitFeed(') );
  assert.match(landSrc, /data-btr-studio'\) && !html\.hasAttribute\('data-btr-studio-wide'\)/);
  assert.match(landSrc, /Math\.abs\(box\.width - g\.width\) > 8 \|\| Math\.abs\(box\.left - g\.left\) > 24\)\) return null;/);
  assert.match(src, /if \(!vt\) return;\n    if \(loaded\) waitFeed\(vt, b\?\.id\);/);
  // The back press: the paper and the meter (slate.css), a second press ignored, gone with the page.
  const back = src.slice(src.indexOf('function backStart('), src.indexOf('function makeBack('));
  assert.match(back, /if \(backing\) return false;/); assert.match(back, /backing\.append\(blankMeter\(\)\);/);
  assert.match(back, /put\(\{'data-btr-backing': ''\}\);/); assert.match(back, /put\(\{'data-btr-backing': null\}\);/);
  assert.match(back, /addEventListener\('pagehide', backStop\);\n\s+addEventListener\('pageshow', backStop\);/);
  assert.match(back, /if \(!backStart\(\)\) return;/);
  // Back from a video B 站 reached with pushState (the right rail) is a same-document traversal: no pagehide or pageshow
  // follows, so popstate must take the paper down, else it covers the video for good and a second press is ignored.
  assert.match(back, /addEventListener\('popstate', backStop\);/);
});

test('slate.css (Round 13): one quiet fill tinted by the video (sunk in light, lifted in dark), never black; one sheen layer; the way home blurs the old page by 3px at most', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src/slate.css'), 'utf8');
  assert.match(css, /--sl-sk:color-mix\(in oklab,var\(--sl-paper\),var\(--sl-amb-ink,var\(--sl-ink\)\) 9%\)/);
  assert.match(css, /--sl-ld-well:var\(--sl-sk\);\s*--sl-ld-cover:var\(--sl-sk\)/);
  assert.doesNotMatch(css, /--sl-ld-\w+:[^;]*(#000\b|black)/);
  // one sheen for the whole rail: a single ::after on .bk-rail, transform only, none under reduced motion (inside no-preference)
  assert.equal((css.match(/#btr-sl-blank \.bk-rail::after\{/g) || []).length, 1);
  assert.match(css, /@keyframes sl-sk-sheen\{0%\{transform:translateX\(-100%\)\}60%,100%\{transform:translateX\(100%\)\}\}/);
  assert.match(css, /@media \(prefers-reduced-motion:no-preference\)\{\s*html\[data-btr-slate~=motion\] #btr-sl-blank :is\(\.bk-list>\*[^)]*\)\{animation:sl-sk-in/);
  // rows come in with a 30ms stagger after a 150ms head start (no skeleton flash for a region that arrives sooner)
  const boot = fs.readFileSync(path.join(__dirname, '../src/slate-boot.js'), 'utf8');
  assert.match(boot, /150 \+ Math\.min\(k, 9\) \* 30/);
  // the real card's box: cover 128x72, info 140px in, 12px title bars on 20px lines
  assert.match(boot, /bmark\(c, 'c', 0, 8 \+ t, 128, 72\)/);
  assert.match(boot, /bar\(c, 140, 8 \+ t \+ 4, [^\n]*, 12\);\s*bar\(c, 140, 8 \+ t \+ 24, [^\n]*, 12\);\s*bar\(c, 140, 8 \+ t \+ 47, [^\n]*, 10\)/);
  for (const k of ['leave', 'return']) {
    const motion = css.match(new RegExp('@keyframes sl-vt-' + k + '\\{(?:from|to)\\{([^}]+)'));
    assert.ok(motion && !/filter|blur/.test(motion[1]), 'never blur a full screen on Back');
  }
  assert.match(css, /--sl-m-frame-blur:clamp\(9px,1\.43vw,24px\)/);
});

test('slate-boot: a click on a card whose prerender is still loading waits for it; the prerender says when it is ready (J-01)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'slate-boot.js'), 'utf8');
  assert.match(src, /if \(preState\(m\[1\]\) === 'wait'\) \{ e\.preventDefault\(\); clickWait\(m\[1\], a\.href\); \}/);
  assert.match(src, /document\.prerendering && kind === 'watch'/);
  assert.match(src, /DOMContentLoaded', settle/);
  assert.match(src, /if \(proceeding\) return;/);
  assert.match(src, /clearTimeout\(waitTimer\)/);
});
test('slate-boot: the cover is handed over on a painted frame, a direct open gets a paper well (LD-1), the back press stays on the button (BK-2)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'slate-boot.js'), 'utf8');
  assert.match(src, /requestVideoFrameCallback\(painted\)/);
  assert.match(src, /const FRAME_LIMIT = 8000;/);
  assert.match(src, /function directWell\(\)/);
  assert.match(src, /backBtn\.style\.setProperty\('background', 'var\(--sl-state-press\)'\)/);
});

test('J-12 chapters read ahead: trimmed like the player answer, kept fresh and few, taken as foretold', () => {
  const ans = {code: 0, data: {bvid: 'BV1rpWjevEip', cid: 36010, page_no: 2, view_points: [{from: 90.4, content: ' 二  '}, {from: 0, content: '一'}, {from: 5, content: ''}]}};
  const info = core.vpPrePoints(ans);
  assert.deepEqual(info, {bvid: 'BV1rpWjevEip', cid: '36010', page: 2, vp: [{from: 0, content: '一'}, {from: 90, content: '二'}]});
  assert.equal(core.vpPrePoints({code: -404}), null);
  assert.deepEqual(core.vpPrePoints({code: 0, data: {bvid: 'BV1a', cid: 1, page_no: 1}}).vp, [], 'no chapters is an answer too');
  const now = 1e12;
  let raw = core.vpPreKeep(null, 'BV1rpWjevEip/p2', info.vp, now);
  assert.deepEqual(core.vpPreRecall(raw, 'BV1rpWjevEip/p2', now + 1000), info.vp);
  assert.equal(core.vpPreRecall(raw, 'BV1rpWjevEip/p2', now + core.VP_PRE_TTL), null, 'stale');
  assert.equal(core.vpPreRecall(raw, 'BV1x', now), null);
  raw = core.vpPreKeep(raw, 'BV1none', [], now);
  assert.deepEqual(core.vpPreRecall(raw, 'BV1none', now), []);
  for (let i = 0; i < 20; i++) raw = core.vpPreKeep(raw, 'BV' + i, [], now);
  assert.equal(Object.keys(JSON.parse(raw)).length, core.VP_PRE_MAX);
  assert.equal(core.vpPreRecall(raw, 'BV19', now)?.length, 0, 'the newest stay');
  const boot = read('src', 'slate-boot.js');
  assert.match(boot, /foretold = foretell\(store\);\n\s+if \(foretold === null\) foretold = preRecall\(store\);/);
  assert.match(boot, /PRE_DWELL = 150, PRE_PER_MIN = 12/);
  assert.match(boot, /navigator\.connection\?\.saveData/);
});

test('round 14: a home card lifts and grows on the glass spring with an accent-tinted shadow; a view transition never shows a horizontal scrollbar', () => {
  const css = read('src', 'slate.css'), home = read('src', 'slate-home.css');
  assert.match(css, /--sl-move-lift:-6px/);
  assert.match(css, /--sl-scale-grow:1\.025/);
  assert.match(css, /--sl-shadow-lift-card:[^;]*var\(--sl-amb-accent/);
  assert.match(css, /--sl-scale-grow:1;/, 'reduced motion and no-motion switch the growth off');
  assert.match(home, /scale\(var\(--sl-cover-grow,1\)\);transition:transform var\(--sl-dur-3\) var\(--sl-ease-glass\)/);
  assert.match(home, /\.bili-video-card:hover\{--sl-cover-lift:var\(--sl-move-lift\);--sl-cover-grow:var\(--sl-scale-grow\)\}/);
  assert.match(home, /filter:brightness\(var\(--sl-hover-bright\)\)/);
  // the hover moves the cover and its shadow layer, never the card the pointer rests on: no flicker under a still pointer
  assert.doesNotMatch(home, /\.bili-video-card:hover\{[^}]*transform/);
  assert.match(css, /html\[data-btr-slate\]\[data-btr-theme-vt\],html\[data-btr-slate\]\[data-btr-vt\]\{overflow-x:clip\}/);
});

test('motion tokens: slate.css carries the springs ui-kit generates, and reduced motion shortens them', () => {
  const ui = require('../src/ui-kit.js');
  const css = read('src', 'slate.css');
  for (const [name, kind] of [['--sl-spring-snappy', 'snappy'], ['--sl-spring-soft', 'soft'], ['--sl-ease-fade', 'fade']]) {
    const m = new RegExp(name + ':(linear\\([^)]*\\))').exec(css);
    assert.ok(m, name);
    assert.equal(m[1], ui.motion.CURVE[kind], name + ' matches ui-kit springCurve');
  }
  assert.match(css, /--sl-ease-exit:cubic-bezier\(\.3,0,\.8,\.15\)/);
  assert.equal(ui.motion.EASE_EXIT, 'cubic-bezier(.3,0,.8,.15)');
  assert.match(css, new RegExp(`--sl-dur-snappy:${ui.motion.SPRINGS.snappy.ms}ms;--sl-dur-soft:${ui.motion.SPRINGS.soft.ms}ms;--sl-dur-fade:${ui.motion.SPRINGS.fade.ms}ms;--sl-dur-exit:${ui.motion.EXIT_MS}ms`));
  assert.equal((css.match(/--sl-dur-snappy:150ms;--sl-dur-soft:180ms\}/g) || []).length, 2, 'both reduced-motion blocks');
  // every curve starts at 0, ends at 1 and stays monotone up to its peak
  for (const c of Object.values(ui.motion.CURVE)) {
    const pts = c.slice(7, -1).split(',').map(Number);
    assert.equal(pts[0], 0); assert.equal(pts.at(-1), 1);
    const peak = pts.indexOf(Math.max(...pts));
    for (let i = 1; i <= peak; i++) assert.ok(pts[i] >= pts[i - 1]);
  }
  // shadow roots and extension pages get the same names
  for (const t of ['--btr-spring-snappy', '--btr-spring-soft', '--btr-ease-fade', '--btr-ease-exit', '--btr-d-snappy', '--btr-d-soft', '--btr-d-exit', '--btr-press'])
    assert.ok(ui.scoped().includes(t + ':') && ui.page().includes(t + ':'), t);
  assert.match(ui.scoped(), /@media \(prefers-reduced-motion:reduce\)\{\.root,\.root\.slate\.slate\.slate\{--btr-press:1/);
});
