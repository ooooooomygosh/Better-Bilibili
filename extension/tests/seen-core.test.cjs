const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/seen-core.js');

test('card links: only BV video links count', () => {
  assert.equal(core.bvidOf('https://www.bilibili.com/video/BV1xx411c7mD/?spm_id_from=1'), 'BV1xx411c7mD');
  assert.equal(core.bvidOf('//www.bilibili.com/video/BV1xx411c7mD'), 'BV1xx411c7mD');
  assert.equal(core.bvidOf('/video/BV1xx411c7mD/?p=2'), 'BV1xx411c7mD');
  assert.equal(core.bvidOf('/zh-Hans/video/BV1xx411c7mD'), 'BV1xx411c7mD');
  assert.equal(core.bvidOf('/video/av170001'), '');
  assert.equal(core.bvidOf('/bangumi/play/ep1'), '');
  assert.equal(core.bvidOf('/video/BV1short'), '');
  assert.equal(core.bvidOf(''), '');
  assert.equal(core.bvidOf(null), '');
});

test('login cookie', () => {
  assert.equal(core.loggedIn('a=1; DedeUserID=123; b=2'), true);
  assert.equal(core.loggedIn('DedeUserID=123'), true);
  assert.equal(core.loggedIn('xDedeUserID=123'), false);
  assert.equal(core.loggedIn('DedeUserID__ckMd5=ab'), false);
  assert.equal(core.loggedIn(''), false);
  assert.equal(core.userOf('a=1; DedeUserID=123; b=2'), '123');
});

const item = (bvid, progress, duration, extra = {}) => ({history: {bvid}, progress, duration, view_at: 1700000000, videos: 1, ...extra});

test('history items: progress to fraction, -1 is finished, multi-part and empty ones are dropped', () => {
  assert.deepEqual(core.entryOf(item('BV1xx411c7mD', 50, 200)), ['BV1xx411c7mD', 0.25, 1700000000]);
  assert.deepEqual(core.entryOf(item('BV1xx411c7mD', -1, 200)), ['BV1xx411c7mD', 1, 1700000000]);
  assert.deepEqual(core.entryOf(item('BV1xx411c7mD', 900, 200)), ['BV1xx411c7mD', 1, 1700000000], 'past the end is full');
  assert.equal(core.entryOf(item('BV1xx411c7mD', 0, 200)), null);
  assert.equal(core.entryOf(item('BV1xx411c7mD', 1, 2055)), null, 'under 1 % is not a line');
  assert.equal(core.entryOf(item('BV1xx411c7mD', 10, 0)), null);
  assert.equal(core.entryOf(item('BV1xx411c7mD', 10, 100, {videos: 3})), null);
  assert.equal(core.entryOf(item('nope', 10, 100)), null);
  assert.equal(core.entryOf(null), null);
});

test('a history page and its cursor', () => {
  const json = {code: 0, data: {cursor: {max: 117765788664064, view_at: 1797571629}, list: [item('BV1xx411c7mD', 20, 100), item('BV1yy411c7mD', 0, 100)]}};
  const got = core.parsePage(json);
  assert.equal(got.entries.length, 1);
  assert.equal(got.next, '&max=117765788664064&view_at=1797571629');
  assert.equal(core.parsePage({code: 0, data: {cursor: {max: 0, view_at: 0}, list: []}}).next, '');
  assert.equal(core.parsePage({code: -101}), null);
  assert.equal(core.parsePage({code: 0, data: {}}), null);
  assert.equal(core.parsePage(null), null);
  assert.match(core.pageUrl(got.next), /^https:\/\/api\.bilibili\.com\/x\/web-interface\/history\/cursor\?ps=30&type=archive&max=117765788664064&view_at=1797571629$/);
});

test('the newest record of a video wins; the map is bounded', () => {
  const m = core.toMap([['BV1xx411c7mD', 0.5, 20], ['BV1xx411c7mD', 0.1, 10]]);
  assert.deepEqual(m, {BV1xx411c7mD: [0.5, 20]});
  const many = Array.from({length: 500}, (_, i) => ['BV' + String(i).padStart(10, '0'), 0.5, i]);
  assert.equal(Object.keys(core.toMap(many)).length, core.MAX_ENTRIES);
});

test('cache: shape, user, age, pending refresh', () => {
  assert.equal(core.cleanCache(null), null);
  assert.equal(core.cleanCache({t: 0, m: {}}), null);
  const c = core.cleanCache({t: 1000, u: '7', m: {BV1xx411c7mD: [0.4, 5], bad: [0.4, 1], BV1yy411c7mD: [0, 1], BV1zz411c7mD: 'x'}});
  assert.deepEqual(Object.keys(c.m), ['BV1xx411c7mD']);
  assert.equal(core.stale(c, 1000 + core.TTL - 1, '7'), false);
  assert.equal(core.stale(c, 1000 + core.TTL, '7'), true);
  assert.equal(core.stale(c, 1000, '8'), true, 'another account');
  assert.equal(core.stale(null, 1000, '7'), true);
  assert.equal(core.stale({...c, t: 5e6}, 1000, '7'), true, 'a clock that moved back');
  assert.equal(core.pending({...c, p: 1000}, 15000), true);
  assert.equal(core.pending({...c, p: 1000}, 25000), false);
  assert.equal(core.pending(c, 1000), false);
});

test('levels: percent, finished, none', () => {
  assert.equal(core.level(0.42), '42');
  assert.equal(core.level(0.004), '1');
  assert.equal(core.level(0.969), '97');
  assert.equal(core.level(0.97), core.DONE);
  assert.equal(core.level(1), core.DONE);
  assert.equal(core.level(0), '');
  assert.equal(core.levelOf({BV1xx411c7mD: [0.5, 1]}, 'BV1xx411c7mD'), '50');
  assert.equal(core.levelOf({BV1xx411c7mD: [0.5, 1]}, 'BV1yy411c7mD'), '');
  assert.equal(core.levelOf({}, 'constructor'), '');
});

test('cover size: 16:9 cards yes, banners and avatars no', () => {
  assert.equal(core.isCover(282, 158), true);
  assert.equal(core.isCover(144, 81), true);
  assert.equal(core.isCover(516, 152), false);
  assert.equal(core.isCover(48, 48), false);
  assert.equal(core.isCover(0, 0), false);
});

test('host: the outermost positioned box with the cover size', () => {
  const b = (w, h, pos, tag = 'DIV') => ({w, h, pos, tag});
  // home: picture (absolute) > wrap (static) > image (relative, rounded) > link (relative, square) > card wrap (taller)
  const r = (box, radius) => ({...box, r: radius});
  assert.equal(core.pickHost([b(282, 158, 'static', 'IMG'), r(b(282, 158, 'absolute', 'PICTURE'), 16), b(282, 158, 'static'), r(b(282, 158, 'relative'), 16), b(282, 158, 'relative'), b(282, 237, 'static')]), 3, 'rounded corners win over a square outer box');
  assert.equal(core.pickHost([b(282, 158, 'static', 'IMG'), b(282, 158, 'relative'), b(282, 158, 'relative'), b(282, 237, 'static')]), 2, 'otherwise the outermost');
  // popular: img, link (static), content (relative)
  assert.equal(core.pickHost([b(283, 159, 'static', 'IMG'), b(283, 159, 'static', 'A'), b(283, 159, 'relative')]), 2);
  // no positioned box of that size
  assert.equal(core.pickHost([b(283, 159, 'static', 'IMG'), b(283, 159, 'static', 'A'), b(300, 266, 'relative')]), -1);
  // a picture alone is not a host
  assert.equal(core.pickHost([b(100, 56, 'static', 'IMG'), b(100, 56, 'absolute', 'PICTURE')]), -1);
  assert.equal(core.pickHost([]), -1);
});

test('stylesheet: one rule per percent, no :has(), reduced motion respected', () => {
  const css = core.sheet();
  assert.equal((css.match(/\[data-btr-seen="\d+"\]\{--btr-seen:\d+%\}/g) || []).length, 99);
  assert.match(css, /\[data-btr-seen="done"\]\{--btr-seen:100%/);
  assert.doesNotMatch(css, /:has\(/);
  assert.match(css, /@media \(prefers-reduced-motion:no-preference\)\{@keyframes/);
  assert.match(css, /pointer-events:none/);
  assert.match(css, /\[data-btr-seen\]\[data-btr-seen-via="before"\]::before/);
});

test('the global is frozen', () => {
  assert.equal(Object.isFrozen(core), true);
  assert.equal(globalThis.__BTR_SEEN_CORE__, core);
});
