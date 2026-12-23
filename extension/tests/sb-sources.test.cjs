'use strict';
// 空降助手 without the retired upstream: server list, local marks, chapters, danmaku pointers, AI answers, merging.
const {test} = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
const root = path.join(__dirname, '..'); const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const sb = require('../src/sb-core.js'), src = require('../src/sb-sources.js');
const S = sb.settings({});
const BVID = 'BV1xx411c7mD';

test('settings: every source has a switch and an action; bad values fall back', () => {
  assert.deepEqual(sb.SOURCES.map(x => x.name), ['local', 'server', 'chapter', 'ai', 'danmaku'], 'priority order');
  assert.equal(S.sbSrc_local, true); assert.equal(S.sbSrc_server, true); assert.equal(S.sbSrc_chapter, true); assert.equal(S.sbSrc_danmaku, true);
  assert.equal(S.sbSrc_ai, false, 'AI costs money: off until the user turns it on');
  assert.equal(S.sbAct_local, 'auto'); assert.equal(S.sbAct_server, 'category'); assert.equal(S.sbAct_chapter, 'category');
  assert.equal(S.sbAct_ai, 'manual'); assert.equal(S.sbAct_danmaku, 'manual');
  assert.equal(S.sbSubmit, false); assert.equal(S.sbUseDefaultServers, true); assert.deepEqual(S.sbServers, []); assert.equal(S.sbDanmakuVotes, 3);
  const bad = sb.settings({sbAct_ai: 'off', sbSrc_ai: 'yes', sbDanmakuVotes: 1, sbServers: 'https://x.example', sbToastSeconds: ''});
  assert.equal(bad.sbAct_ai, 'manual'); assert.equal(bad.sbSrc_ai, false); assert.equal(bad.sbDanmakuVotes, 3); assert.deepEqual(bad.sbServers, []); assert.equal(bad.sbToastSeconds, 4);
  assert.equal(sb.settings({sbDanmakuVotes: 12}).sbDanmakuVotes, 12);
  for (const k of Object.keys(sb.defaults)) assert.match(k, /^sb[A-Z]/, `${k} keeps the sb prefix`);
  for (const x of sb.SOURCES) { assert(sb.sourceLabel(x.name)); assert(sb.SOURCE_ACTIONS.includes(x.act)); }
  for (const a of sb.SOURCE_ACTIONS) assert(sb.SOURCE_ACTION_LABEL[a]);
});

test('server addresses: https only (or this machine), normalised, deduplicated, capped', () => {
  assert.equal(sb.normalizeServer(' bsb.example.com/ '), 'https://bsb.example.com');
  assert.equal(sb.normalizeServer('https://bsb.example.com/community/api/'), 'https://bsb.example.com/community');
  assert.equal(sb.normalizeServer('http://localhost:9876'), 'http://localhost:9876');
  assert.equal(sb.normalizeServer('http://127.0.0.1:9876/'), 'http://127.0.0.1:9876');
  for (const x of ['http://bsb.example.com', 'ftp://x.example', 'https://user:pw@x.example', 'https://x.example/?a=1', 'javascript:alert(1)', '', null, 'not a url at all'])
    assert.equal(sb.normalizeServer(x), '', String(x));
  const r = sb.parseServers('https://a.example\nb.example, https://a.example/\nhttp://plain.example\n');
  assert.deepEqual(r.servers, ['https://a.example', 'https://b.example']); assert.deepEqual(r.invalid, ['http://plain.example']);
  assert.equal(sb.settings({sbServers: Array.from({length: 20}, (_, i) => `https://s${i}.example`)}).sbServers.length, sb.MAX_SERVERS);
  const own = sb.settings({sbServers: ['https://mine.example', sb.DEFAULT_SERVERS[0] || 'https://mine.example']});
  assert.deepEqual(sb.serverList(own), [...new Set(['https://mine.example', ...sb.DEFAULT_SERVERS])], 'own servers first, built-ins after, no duplicates');
  assert.deepEqual(sb.serverList(sb.settings({sbUseDefaultServers: false})), [], 'built-ins off and no own server: empty');
  assert.deepEqual(sb.serverList(sb.settings({sbUseDefaultServers: false, sbServers: ['https://mine.example']})), ['https://mine.example']);
});

test('lookup: empty list sends nothing; only the hash prefix leaves; dead servers rest longer each time', async () => {
  const calls = [], reply = body => ({status: 200, json: async () => body});
  const net = handler => async (u, init) => { calls.push([u, init]); return handler(u); };
  assert.deepEqual(await sb.lookup(BVID, {servers: [], fetchImpl: net(() => reply([]))}), {ok: false, reason: 'no-server', changed: false});
  assert.equal(calls.length, 0);
  const prefix = await sb.hashPrefix(BVID), health = {};
  let r = await sb.lookup(BVID, {servers: ['https://a.example', 'https://b.example'], health, now: 1000, fetchImpl: net(u => u.startsWith('https://a.') ? {status: 404, json: async () => { throw new SyntaxError('html'); }} : reply([{videoID: BVID, segments: []}]))});
  assert.equal(r.ok, true); assert.equal(r.server, 'https://b.example'); assert.equal(r.changed, true);
  assert.deepEqual(calls.map(c => c[0]), [`https://a.example/api/skipSegments/${prefix}`, `https://b.example/api/skipSegments/${prefix}`]);
  for (const [u, init] of calls) { assert(!u.includes(BVID), 'the BV id itself is never sent'); assert.equal(init.credentials, 'omit'); }
  assert.deepEqual(health['https://a.example'], {fails: 1, until: 1000 + 10 * 60e3}, 'a parked domain answering 404 with a web page counts as down');
  calls.length = 0;
  r = await sb.lookup(BVID, {servers: ['https://a.example', 'https://b.example'], health, now: 2000, fetchImpl: net(() => reply([]))});
  assert.deepEqual(calls.map(c => c[0]), [`https://b.example/api/skipSegments/${prefix}`], 'the resting server is not asked');
  calls.length = 0;
  r = await sb.lookup(BVID, {servers: ['https://a.example'], health, now: 3000, fetchImpl: net(() => reply([]))});
  assert.deepEqual(r, {ok: false, reason: 'resting', changed: false}); assert.equal(calls.length, 0, 'all servers resting: no request at all');
  const down = async () => { throw new TypeError('Failed to fetch'); };
  let now = 1000 + 10 * 60e3 + 1; const waits = [];
  for (let i = 0; i < 4; i++) { r = await sb.lookup(BVID, {servers: ['https://a.example'], health, now, fetchImpl: down}); assert.equal(r.reason, 'unreachable'); waits.push(health['https://a.example'].until - now); now = health['https://a.example'].until + 1; }
  assert.deepEqual(waits, [60 * 60e3, 6 * 3600e3, 24 * 3600e3, 24 * 3600e3]);
  r = await sb.lookup(BVID, {servers: ['https://a.example'], health, now, fetchImpl: async () => ({status: 404, json: async () => []})});
  assert.equal(r.ok, true); assert.deepEqual(r.data, []); assert.equal(health['https://a.example'], undefined, 'an API 404 with a JSON body means "no segments" and clears the record');
  const controller = new AbortController();
  await assert.rejects(sb.lookup(BVID, {servers: ['https://a.example', 'https://b.example'], signal: controller.signal, health: {}, fetchImpl: async (_u, {signal}) => { controller.abort(); signal.throwIfAborted(); }}), {name: 'AbortError'});
});

const server = [{videoID: BVID, segments: [
  {cid: '11', category: 'sponsor', actionType: 'skip', segment: [30, 46], UUID: 'srv-ad'},
  {cid: '11', category: 'intro', actionType: 'skip', segment: [0, 8], UUID: 'srv-intro'},
  {cid: '11', category: 'poi_highlight', actionType: 'poi', segment: [200, 200], UUID: 'srv-poi'}]}];
const merge = (lists, raw = {}) => sb.mergeSources(lists, sb.settings(raw), {bvid: BVID, cid: 11});

test('merge: local > server > chapter > AI > danmaku for the same stretch; each result names its source', () => {
  const lists = {
    local: [{id: 'm1', start: 31, end: 45, category: 'selfpromo'}],
    server,
    chapter: [{start: 29, end: 47, category: 'sponsor', title: '广告'}, {start: 300, end: 330, category: 'outro', title: '片尾'}],
    ai: [{start: 32, end: 44, category: 'sponsor'}, {start: 120, end: 150, category: 'sponsor', reason: '口播'}],
    danmaku: [{start: 33, end: 46, category: 'sponsor', votes: 9}, {start: 118, end: 150, category: 'sponsor', votes: 7}, {start: 400, end: 430, category: 'sponsor', votes: 6}]
  };
  const got = merge(lists, {sbSrc_ai: true});
  assert.deepEqual(got.map(g => [g.source, g.start, g.end]), [['server', 0, 8], ['local', 31, 45], ['ai', 120, 150], ['server', 200, 200], ['chapter', 300, 330], ['danmaku', 400, 430]]);
  assert.equal(got.find(g => g.source === 'local').UUID, 'local:m1');
  assert.equal(new Set(got.map(g => g.UUID)).size, got.length, 'ids stay unique so undo and "done" work per segment');
  // Without the local mark the server wins the ad; without the server too, the chapter does.
  assert.equal(merge({...lists, local: []}, {sbSrc_ai: true}).find(g => g.start < 40 && g.end > 40).source, 'server');
  assert.equal(merge({...lists, local: []}, {sbSrc_ai: true, sbSrc_server: false}).find(g => g.start < 40 && g.end > 40).source, 'chapter');
  assert.equal(merge({...lists, local: []}, {sbSrc_server: false, sbSrc_chapter: false}).find(g => g.start < 40 && g.end > 40).source, 'danmaku', 'AI is off by default');
  assert.deepEqual(merge(lists, {sbSrc_local: false, sbSrc_server: false, sbSrc_chapter: false, sbSrc_danmaku: false}), []);
  // Touching edges are different stretches: a chapter that ends where the ad starts stays.
  const edge = merge({server, chapter: [{start: 46, end: 60, category: 'sponsor'}, {start: 8, end: 31, category: 'preview'}]});
  assert.deepEqual(edge.filter(g => g.source === 'chapter').map(g => g.start), [8, 46]);
});

test('actions: a source follows the category setting or its own; switched-off categories stay off except for your marks', () => {
  const lists = {local: [{id: 'a', start: 10, end: 20, category: 'filler'}, {id: 'b', start: 50, end: 60, category: 'selfpromo'}, {id: 'c', start: 90, end: 90, category: 'poi_highlight'}],
    chapter: [{start: 100, end: 110, category: 'sponsor'}, {start: 0, end: 5, category: 'intro'}, {start: 300, end: 310, category: 'filler'}],
    danmaku: [{start: 200, end: 230, category: 'sponsor', votes: 8}]};
  const by = (list, source) => Object.fromEntries(list.filter(g => g.source === source).map(g => [g.start, g.option]));
  let got = merge(lists);
  assert.deepEqual(by(got, 'local'), {10: 'auto', 50: 'auto', 90: 'manual'}, 'your own marks skip on their own, even in a category that is off; a highlight never auto-jumps');
  assert.deepEqual(by(got, 'chapter'), {0: 'manual', 100: 'auto'}, 'chapters follow the category; filler is off');
  assert.deepEqual(by(got, 'danmaku'), {200: 'manual'}, 'danmaku pointers ask first');
  got = merge(lists, {sbAct_local: 'category', sbAct_chapter: 'show', sbAct_danmaku: 'auto', sbCat_sponsor: 'manual'});
  assert.deepEqual(by(got, 'local'), {10: 'show', 50: 'manual', 90: 'manual'});
  assert.deepEqual(by(got, 'chapter'), {0: 'show', 100: 'show'});
  assert.deepEqual(by(got, 'danmaku'), {200: 'auto'});
  assert.deepEqual(by(merge(lists, {sbCat_sponsor: 'off'}), 'danmaku'), {}, 'category off silences other sources');
  assert.equal(merge({server}, {sbAct_server: 'manual'}).find(g => g.UUID === 'srv-ad').option, 'manual');
  assert.equal(merge({chapter: [{start: 1, end: 3, category: 'sponsor'}]}, {sbMinDuration: 5}).length, 0, 'minimum length applies to found segments');
  assert.equal(merge({local: [{id: 'x', start: 1, end: 3, category: 'sponsor'}]}, {sbMinDuration: 5}).length, 1, 'but not to your own marks');
  assert.equal(merge({local: [{id: 'j', start: 1, end: 9, category: 'jumpscare', actionType: 'mute'}]}, {sbMute: false}).length, 0);
  assert.equal(merge({ai: [{start: 5, end: 1, category: 'sponsor'}, {start: 1, end: 9, category: 'nonsense'}, null]}, {sbSrc_ai: true}).length, 0, 'malformed candidates are dropped');
});

test('merged segments drive the existing decisions; nextBoundary says when to wake up', () => {
  const segs = merge({server, danmaku: [{start: 100, end: 130, category: 'sponsor', votes: 8}]}), done = new Set();
  assert.equal(sb.decide(segs, 31, done).type, 'skip'); assert.equal(sb.decide(segs, 101, done).type, 'prompt'); assert.equal(sb.decide(segs, 101, done).seg.source, 'danmaku');
  assert.equal(sb.nextBoundary(segs, 0), 8); assert.equal(sb.nextBoundary(segs, 8), 30); assert.equal(sb.nextBoundary(segs, 46), 100);
  assert.equal(sb.nextBoundary(segs, 130), Infinity, 'nothing ahead (a highlight is not a boundary): no timer');
  assert.equal(sb.nextBoundary([], 0), Infinity);
});

test('local marks: add, match by cid or part, edit, delete, list', () => {
  let map = {};
  let r = sb.localAdd(map, BVID, {cid: 11, p: 1, start: 30.1234, end: 46, category: 'sponsor'}, '标题'); map = r.map;
  const first = r.seg;
  assert.match(first.id, /^[0-9a-f]{12}$/); assert.equal(first.start, 30.123); assert.equal(first.cid, '11'); assert.equal(first.actionType, 'skip'); assert(first.at > 0);
  r = sb.localAdd(map, BVID, {cid: 22, p: 2, start: 5, end: 9, category: 'intro'}); map = r.map;
  r = sb.localAdd(map, BVID, {cid: null, p: 2, start: 70, category: 'poi_highlight'}); map = r.map;
  assert.equal(r.seg.end, 70); assert.equal(r.seg.actionType, 'poi');
  assert.equal(sb.localAdd(map, BVID, {start: 9, end: 9.2, category: 'sponsor'}).seg, null, 'too short');
  assert.equal(sb.localAdd(map, BVID, {start: 9, end: 20, category: 'nope'}).seg, null);
  assert.equal(sb.localAdd(map, 'not-a-bv', {start: 9, end: 20, category: 'sponsor'}).seg, null);
  assert.equal(map[BVID].title, '标题'); assert.equal(sb.localCount(map), 3);
  assert.deepEqual(sb.localFor(map, BVID, 11, 1).map(g => g.start), [30.123]);
  assert.deepEqual(sb.localFor(map, BVID, 22, 2).map(g => g.start), [5, 70], 'a mark saved without a cid matches by part number');
  assert.deepEqual(sb.localFor(map, BVID, null, 2).map(g => g.start), [5, 70], 'when the cid is unknown, part numbers decide');
  assert.deepEqual(sb.localFor(map, 'BV1other00000', 11, 1), []);
  map = sb.localUpdate(map, BVID, first.id, {end: 50, category: 'selfpromo', submitted: true});
  const edited = map[BVID].segs.find(g => g.id === first.id);
  assert.equal(edited.end, 50); assert.equal(edited.category, 'selfpromo'); assert.equal(edited.at, first.at); assert.equal(edited.submitted, true);
  assert.equal(sb.localUpdate(map, BVID, first.id, {end: 1}).BV1xx411c7mD.segs.find(g => g.id === first.id).end, 50, 'an invalid edit is ignored');
  const list = sb.localList(map); assert.equal(list.length, 3); assert.equal(list[0].bvid, BVID); assert.equal(list[0].title, '标题');
  map = sb.localRemove(map, BVID, first.id); assert.equal(sb.localCount(map), 2);
  for (const g of [...map[BVID].segs]) map = sb.localRemove(map, BVID, g.id);
  assert.deepEqual(map, {}, 'a video with no marks left is dropped');
  assert.deepEqual(sb.cleanLocal({[BVID]: {segs: [{start: 'x'}]}, junk: 1, BV1yy411c7mD: {title: 't', segs: [{start: 1, end: 5, category: 'sponsor'}]}}).BV1yy411c7mD.segs.length, 1);
});

test('local marks: export and import round-trip; duplicates skipped; community API dumps accepted', () => {
  let map = sb.localAdd({}, BVID, {cid: 11, start: 30, end: 46, category: 'sponsor'}, 'A').map;
  map = sb.localAdd(map, 'BV1yy411c7mD', {cid: 5, start: 1, end: 9, category: 'intro'}, 'B').map;
  const file = sb.localExport(map, Date.UTC(2026, 11, 7));
  assert.equal(file.kind, sb.EXPORT_KIND); assert.equal(file.version, 1); assert.equal(file.count, 2); assert.equal(file.exportedAt, '2026-12-07T00:00:00.000Z');
  const text = JSON.stringify(file);
  let r = sb.localImport({}, JSON.parse(text));
  assert.deepEqual([r.added, r.skipped, r.total], [2, 0, 2]); assert.deepEqual(r.map, sb.cleanLocal(map)); assert.equal(r.map[BVID].title, 'A');
  r = sb.localImport(map, JSON.parse(text));
  assert.deepEqual([r.added, r.skipped], [0, 2], 'importing the same file twice adds nothing');
  const extra = JSON.parse(text); extra.videos[BVID].segs.push({start: 100, end: 120, category: 'outro', cid: '11'}, {start: 5, end: 1, category: 'sponsor'});
  r = sb.localImport(map, extra);
  assert.deepEqual([r.added, r.skipped, r.total], [1, 3, 4]); assert.equal(sb.localCount(r.map), 3);
  r = sb.localImport(map, extra, {replace: true}); assert.equal(sb.localCount(r.map), 3); assert.equal(r.added, 3);
  // A saved response of the community API (what /api/skipSegments/<prefix> returns) can be imported as-is.
  r = sb.localImport({}, [{videoID: BVID, segments: [{cid: '11', category: 'sponsor', actionType: 'skip', segment: [30, 45.979], UUID: 'u'}, {cid: '11', category: 'poi_highlight', segment: [90, 90]}]}, {videoID: 'bad', segments: [{segment: [1, 9], category: 'sponsor'}]}]);
  assert.deepEqual([r.added, r.skipped], [2, 1]); assert.equal(r.map[BVID].segs[0].end, 45.979); assert.equal(r.map[BVID].segs[1].actionType, 'poi');
  assert.throws(() => sb.localImport({}, {hello: 'world'}), /标注文件/); assert.throws(() => sb.localImport({}, 'text'), /标注文件/);
  const many = Array.from({length: 401}, (_, v) => ({videoID: `BV1${String(v).padStart(9, '0')}`, segments: Array.from({length: 50}, (_, i) => ({segment: [i * 10, i * 10 + 5], category: 'sponsor'}))}));
  r = sb.localImport({}, many); assert.equal(r.added, sb.LOCAL_MAX, 'capped so chrome.storage.local cannot overflow'); assert.equal(r.skipped, 50);
});

test('local marks: storage wrappers write chrome.storage.local only and merged marks take effect at once', async () => {
  const store = {}, writes = [];
  globalThis.chrome = {storage: {local: {
    get: async k => (typeof k === 'string' ? {[k]: store[k]} : Object.fromEntries(k.map(x => [x, store[x]]))),
    set: async o => { writes.push(Object.keys(o)); Object.assign(store, JSON.parse(JSON.stringify(o))); },
    remove: async k => { delete store[k]; }}}};
  try {
    const seg = await sb.local.add(BVID, {cid: 11, start: 30, end: 46, category: 'sponsor'}, '视频');
    assert(seg.id); assert.deepEqual(writes, [[sb.LOCAL_KEY]]); assert.equal(sb.LOCAL_KEY, 'sbLocalSegments');
    assert.equal(merge({local: sb.localFor(await sb.local.load(), BVID, 11, 1)})[0].option, 'auto');
    await sb.local.update(BVID, seg.id, {start: 28});
    assert.equal((await sb.local.list())[0].start, 28);
    const text = await sb.local.exportText();
    await sb.local.remove(BVID, seg.id); assert.deepEqual(await sb.local.load(), {});
    assert.deepEqual(await sb.local.importText(text), {added: 1, skipped: 0, total: 1});
    await assert.rejects(sb.local.importText('{oops'), /JSON/);
    await sb.local.clear(); assert.deepEqual(await sb.local.list(), []);
  } finally { delete globalThis.chrome; }
});

test('time fields: m:ss(.s), h:mm:ss and plain seconds', () => {
  assert.equal(sb.parseTime('2:30'), 150); assert.equal(sb.parseTime('2：30.5'), 150.5); assert.equal(sb.parseTime('1:02:03'), 3723); assert.equal(sb.parseTime(' 95 '), 95);
  for (const x of ['2:75', 'abc', '', '1:2:3:4', '-5']) assert(Number.isNaN(sb.parseTime(x)), x);
  for (const [t, text, exact] of [[0, '0:00', '0:00'], [65, '1:05', '1:05'], [179.97, '3:00', '3:00'], [3599, '59:59', '59:59'], [3725, '1:02:05', '1:02:05'], [3725.4, '1:02:05', '1:02:05.4']]) {
    assert.equal(sb.fmt(t), text); assert.equal(sb.fmt(t, true), exact);
    assert.equal(sb.parseTime(sb.fmt(t, true)), Math.round(t * 10) / 10);
  }
});

test('chapters: ad / intro / outro / recap titles become segments; ordinary chapters do not', () => {
  const yes = {'广告': 'sponsor', '恰饭': 'sponsor', '01 恰饭时间': 'sponsor', '【广告】': 'sponsor', '赞助商': 'sponsor', '商务合作': 'sponsor', '推广': 'sponsor', '广告：某某手机 Pro 上手体验': 'sponsor',
    'Part 2 赞助': 'sponsor', '片头': 'intro', 'OP': 'intro', 'op': 'intro', '片头曲': 'intro', '片尾': 'outro', 'ED': 'outro', '片尾曲': 'outro', '鸣谢': 'outro',
    '前情回顾': 'preview', '上期回顾': 'preview', '下集预告': 'preview', '一键三连': 'interaction'};
  for (const [title, category] of Object.entries(yes)) assert.equal(src.classifyChapter(title), category, title);
  for (const title of ['引言', '新闻', '磕头', '正片', '开场', '总结', '广告学简史', '无广告纯享版', '聊聊广告行业的那些事', '广告法到底管什么', '没有恰饭', 'open source', 'education', '彩蛋', '', null, '3分钟看完', '推广员的一天到底在做什么呢'])
    assert.equal(src.classifyChapter(title), null, String(title));
  const points = [{type: 2, from: 0, to: 12, content: '片头'}, {type: 2, from: 12, to: 300, content: '正片'}, {type: 2, from: 300, to: 345, content: '广告'}, {type: 2, from: 345, to: 580, content: '下半场'}, {type: 2, from: 580, to: 600, content: 'ED'}];
  assert.deepEqual(src.chapterSegments(points, {duration: 600}).map(g => [g.start, g.end, g.category, g.title]), [[0, 12, 'intro', '片头'], [300, 345, 'sponsor', '广告'], [580, 600, 'outro', 'ED']]);
  assert.deepEqual(src.chapterSegments([{from: 0, to: 500, content: '广告'}], {duration: 600}), [], 'a "chapter" that is most of the video is not a segment');
  assert.deepEqual(src.chapterSegments([{from: 'a', to: 5, content: '广告'}, null, {from: 5, to: 5, content: '广告'}]), []);
  assert.deepEqual(src.chapterSegments(undefined), []);
  const merged = merge({chapter: src.chapterSegments(points, {duration: 600})});
  assert.deepEqual(merged.map(g => [g.source, g.option]), [['chapter', 'manual'], ['chapter', 'auto'], ['chapter', 'manual']]);
});

test('danmaku: reads pointers the way viewers write them, ignores clock times and chatter', () => {
  const at = text => src.parsePointer(text);
  for (const [text, target] of [['空降 2:30', 150], ['空降坐标 02:30', 150], ['空降坐标：２：３０', 150], ['感谢指路 2:30', 150], ['跳到1:02:30', 3750], ['省流：3:45', 225], ['→ 5:07', 307],
    ['空降2分30秒', 150], ['空降2分半', 150], ['正片 2分30', 150], ['广告结束 2:30', 150], ['航班612', 372], ['G612高速', 372], ['612号电梯直达', 372], ['乘坐1230次列车', 750]])
    assert.deepEqual(at(text), {target, from: null, strong: true}, text);
  for (const [text, target] of [['2:30', 150], ['2分30秒', 150], ['2：30！', 150], ['谢谢 2:30', 150]]) assert.deepEqual(at(text), {target, from: null, strong: false}, text);
  assert.deepEqual(at('广告 1:30-2:30'), {target: 150, from: 90, strong: true}); assert.deepEqual(at('1:30~2:30'), {target: 150, from: 90, strong: true});
  for (const text of ['现在是23:23', '15:10 2.1w', '晚上12:16了都还有五千＋', '2026/12/06/14:43', '12.7 0:23', '有人吗，现在是26年12月6日13:13', '12月7号早上6:21打卡', '头身比1：4 所以蓝鲸其实是小萝莉', '细节4:3',
    '文科一般1分30字 差不多', '给10分', '别跳 2:30', '不要空降 2:30', '空降 2:30 是真的吗', '2:30 广告开始', '前方高能 3:20', '名场面 3:20', '感谢指路', '空降成功', '这电梯这样用的', '洛圣都下车方式', '还能跳过',
    '我在 2:30 这里笑了好久真的', '2:30 3:30 4:30', '', null, 42, 'x'.repeat(60) + ' 空降 2:30'])
    assert.equal(at(text), null, String(text));
  const xml = '<?xml version="1.0" encoding="UTF-8"?><i><chatserver>chat.bilibili.com</chatserver><maxlimit>3000</maxlimit><d p="95.33700,5,25,16765698,1796378902,0,2550e53c,2258948975510036480,10">空降 2:30 &amp; 谢谢</d><d p="1.5,1,25,16777215,1796378903,0,abcd1234,1,10">&lt;3</d><d p="bad,1">x</d></i>';
  assert.deepEqual(src.parseDanmakuXml(xml), [{t: 95.337, text: '空降 2:30 & 谢谢', user: '2550e53c'}, {t: 1.5, text: '<3', user: 'abcd1234'}]);
  assert.deepEqual(src.parseDanmakuXml(''), []);
  assert.deepEqual(src.danmakuPointers(src.parseDanmakuXml(xml)), [{t: 95.337, target: 150, from: null, strong: true, user: '2550e53c'}]);
});

test('danmaku: votes for the same time (±3 s) make a segment; noise and thin support do not', () => {
  const dm = (t, text, user) => ({t, text, user});
  const ad = [dm(92, '空降 2:30', 'u1'), dm(93.5, '空降坐标 2:30', 'u2'), dm(95, '2:30', 'u3'), dm(96, '2:31', 'u4'), dm(99, '指路 2:29', 'u5'), dm(120, '谢谢 2:30', 'u6'), dm(40, '空降 2:30', 'u7')];
  const noise = [dm(10, '现在是23:23', 'n1'), dm(500, '15:10 2.1w', 'n2'), dm(300, '2:30', 'n3'), dm(20, '哈哈哈哈', 'n4'), dm(700, '12:00', 'n5'), dm(701, '12:00', 'n6'), dm(900, '空降 1:00', 'n7')];
  const segs = src.danmakuSegments(src.danmakuPointers([...ad, ...noise]), {duration: 1300});
  assert.equal(segs.length, 1);
  assert.deepEqual([segs[0].start, segs[0].end, segs[0].votes, segs[0].category], [92, 150, 7, 'sponsor'], 'starts where the pointers bunch up (the lone early one is not the start), ends where they point');
  assert.equal(src.danmakuSegments(src.danmakuPointers(ad), {duration: 1300, minVotes: 8}).length, 0, 'below the threshold nothing happens');
  assert.equal(src.danmakuSegments(src.danmakuPointers(ad.map(d => ({...d, user: 'same'}))), {duration: 1300}).length, 0, 'one person repeating themselves is one vote');
  const bare = [1, 2, 3].map(i => dm(18 + i, '1分37秒', `b${i}`));
  assert.deepEqual(src.danmakuSegments(src.danmakuPointers(bare), {duration: 741}).map(g => [g.start, g.end, g.votes, g.strong]), [[19, 97, 3, 0]], 'three viewers posting the same bare time side by side is a pointer too');
  assert.equal(src.danmakuSegments(src.danmakuPointers(bare.slice(0, 2)), {duration: 741}).length, 0, 'two are not enough by default');
  assert.equal(src.danmakuSegments(src.danmakuPointers(bare.slice(0, 2)), {duration: 741, minVotes: 2}).length, 1);
  const clocks = [dm(2295, '21:48', 'c1'), dm(2302, '21:50', 'c2'), dm(2364, '21:54', 'c3'), dm(3381, '23:00', 'c4'), dm(3409, '00:17', 'c5'), dm(2563, '42:30', 'c6'), dm(3380, '1:07', 'c7'), dm(752, '23:23', 'c8'), dm(760, '23:25', 'c9')];
  assert.equal(src.danmakuSegments(src.danmakuPointers(clocks), {duration: 4313}).length, 0, 'clock times people post while watching do not line up into a pointer');
  const scattered = [5, 200, 400, 600, 800, 1000].map((t, i) => dm(t, '空降 20:00', `s${i}`));
  assert.equal(src.danmakuSegments(src.danmakuPointers(scattered), {duration: 3000}).length, 0, 'no bunch of senders, no start, no segment');
  const backwards = [1, 2, 3, 4, 5, 6].map(i => dm(400 + i, '空降 2:30', `k${i}`));
  assert.equal(src.danmakuSegments(src.danmakuPointers(backwards), {duration: 1300}).length, 0, 'pointing back in time is not a skip');
  const beyond = [1, 2, 3, 4, 5, 6].map(i => dm(10 + i, '空降 59:00', `e${i}`));
  assert.equal(src.danmakuSegments(src.danmakuPointers(beyond), {duration: 1300}).length, 0, 'past the end of the video');
  const ranged = [dm(3, '广告 1:30-2:30', 'r1'), dm(4, '广告1:31到2:30', 'r2'), dm(95, '空降 2:30', 'r3'), dm(96, '2:30', 'r4'), dm(110, '空降2:30', 'r5')];
  const named = src.danmakuSegments(src.danmakuPointers(ranged), {duration: 1300});
  assert.deepEqual([named[0].start, named[0].end, named[0].votes], [90, 150, 5], 'when viewers name the start, that start is used');
  const two = src.danmakuSegments(src.danmakuPointers([...ad, ...[1, 2, 3, 4, 5].map(i => dm(600 + i, `空降 11:${10 + (i % 2)}`, `t${i}`))]), {duration: 1300});
  assert.deepEqual(two.map(g => [g.start, g.end]), [[92, 150], [601, 671]], 'several ad breaks in one video');
  const merged = merge({danmaku: segs});
  assert.equal(merged[0].option, 'manual'); assert.equal(merged[0].source, 'danmaku'); assert.equal(merged[0].votes, 7);
  assert.deepEqual(src.danmakuSegments(null), []); assert.deepEqual(src.danmakuSegments([]), []);
});

test('AI: answers are sanitised, cached per bvid:cid, least recently used dropped', () => {
  const reply = {ok: true, segments: [{start: 30, end: 46, category: 'sponsor', reason: '口播某某 App', confidence: 0.9}, {start: 100, end: 101, category: 'sponsor'}, {start: 200, end: 260, category: 'made-up'},
    {start: 'x', end: 5}, {start: 590, end: 700, category: 'outro'}, null]};
  assert.deepEqual(src.aiSegments(reply, {duration: 600}), [{id: '30-46', start: 30, end: 46, category: 'sponsor', reason: '口播某某 App', confidence: 0.9}, {id: '200-260', start: 200, end: 260, category: 'sponsor', reason: ''}]);
  assert.deepEqual(src.aiSegments({ok: false, error: 'no key'}), []); assert.deepEqual(src.aiSegments(undefined), []); assert.deepEqual(src.aiSegments({ok: true}), []);
  let cache = {};
  for (let i = 0; i < 5; i++) cache = src.aiCachePut(cache, `BV${i}:1`, [{start: i, end: i + 10, category: 'sponsor'}], 1000 + i, 3);
  assert.deepEqual(Object.keys(cache).sort(), ['BV2:1', 'BV3:1', 'BV4:1'], 'oldest entries leave first');
  assert.equal(src.aiCacheGet(cache, 'BV0:1').hit, false);
  const hit = src.aiCacheGet(cache, 'BV3:1', 2000); assert.equal(hit.hit, true); assert.equal(hit.segments[0].start, 3); assert.equal(hit.touched, null, 'a recent entry is not rewritten');
  const old = src.aiCacheGet(cache, 'BV3:1', 1003 + 2 * 86400e3); assert.equal(old.touched['BV3:1'].t, 1003 + 2 * 86400e3, 'using an old entry keeps it alive');
  const empty = src.aiCachePut({}, 'BVx:9', [], 5); assert.equal(src.aiCacheGet(empty, 'BVx:9').hit, true, '"found nothing" is remembered too, so the video is not paid for twice');
  assert.equal(src.AI_CACHE_MAX, 500); assert.equal(src.AI_CACHE_KEY, 'sbAiCache');
});

test('fetchers use Bilibili public endpoints without cookies and stop at the rate limiter', async () => {
  const calls = [], json = (status, body) => ({ok: status === 200, status, json: async () => body, text: async () => body});
  const net = answers => async (u, init) => { calls.push([u, init.credentials]); return answers.shift(); };
  assert.deepEqual(await src.fetchChapters(BVID, 11, {fetchImpl: net([json(200, {code: 0, data: {view_points: [{from: 0, to: 5, content: '片头'}]}})])}), [{from: 0, to: 5, content: '片头'}]);
  assert.deepEqual(calls, [[`https://api.bilibili.com/x/player/v2?bvid=${BVID}&cid=11`, 'omit']]);
  assert.deepEqual(await src.fetchChapters(BVID, 11, {fetchImpl: net([json(200, {code: 0, data: {}})])}), [], 'no chapters is an answer');
  calls.length = 0;
  assert.equal(await src.fetchChapters(BVID, 11, {fetchImpl: net([json(412, {}), json(200, {code: 0, data: {}})])}), src.LIMITED); assert.equal(calls.length, 1, '412: do not try the other endpoint');
  calls.length = 0;
  assert.equal(await src.fetchChapters(BVID, 11, {fetchImpl: net([json(500, {}), json(502, {})])}), null); assert.equal(calls.length, 2);
  calls.length = 0;
  assert.deepEqual(await src.fetchChapters(BVID, 11, {fetchImpl: net([json(200, {code: -400}), json(200, {code: 0, data: {view_points: []}})])}), []); assert.equal(calls.length, 2);
  calls.length = 0;
  const xml = '<i><d p="5,1,25,1,1,0,aa,1,10">空降 2:30</d></i>';
  assert.deepEqual(await src.fetchDanmaku(11, {fetchImpl: net([json(200, xml)])}), [{t: 5, text: '空降 2:30', user: 'aa'}]);
  assert.deepEqual(calls, [['https://api.bilibili.com/x/v1/dm/list.so?oid=11', 'omit']]);
  calls.length = 0;
  assert.equal(await src.fetchDanmaku(11, {fetchImpl: net([json(412, '')])}), src.LIMITED); assert.equal(calls.length, 1, 'rate-limited: the fallback address is not tried');
  calls.length = 0;
  assert.deepEqual(await src.fetchDanmaku(11, {fetchImpl: async u => { calls.push(u); if (calls.length === 1) throw new TypeError('net'); return json(200, xml); }}), [{t: 5, text: '空降 2:30', user: 'aa'}]);
  assert.equal(calls[1], 'https://comment.bilibili.com/11.xml');
});

test('player script: no always-on timer, sources wired as agreed, no data bundled', () => {
  const js = read('src/sponsorblock.js'), code = js.slice(js.indexOf('*/') + 2);
  assert(!/setInterval\([^)]*,\s*1[0-9]{2}\)/.test(code), 'the 120 ms poll is gone');
  assert.match(code, /'timeupdate'/); assert.match(code, /sb\.nextBoundary/);
  assert.match(code, /const active = s\.sbEnabled && segs\.length > 0;/, 'timers and listeners exist only while there are segments');
  assert.match(code, /type: 'ai-sponsor-detect', bvid: id, cid: partCid, duration: length/);
  assert.match(code, /if \(!got\.aiConfig\?\.apiKey\) return;/); assert.match(code, /s\.sbSrc_ai/);
  assert.match(code, /visibilityState/);
  assert.match(code, /answer === src\.LIMITED/); assert.match(code, /resting\('danmaku'\)/); assert.match(code, /resting\('chapter'\)/);
  assert(!/bsbsb\.top/.test(code) && !/bsbsb\.top/.test(read('src/sb-sources.js')));
  const core = read('src/sb-core.js');
  assert(!/['"]https?:\/\/(?:www\.)?bsbsb\.top/.test(core), 'the retired server is not requested');
  for (const f of ['src/sb-core.js', 'src/sb-sources.js', 'src/sponsorblock.js']) assert(fs.statSync(path.join(root, f)).size < 60000, `${f} carries code, not a database`);
  assert.match(read('src/sb-sources.js').slice(0, 900), /General Public License v3/);
});
