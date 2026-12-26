'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const f=require('../src/filter-core.js'),c=require('../src/clean-core.js'),home=require('../src/home-core.js');

test('filters default on with empty lists; lists are cleaned, deduped and capped',()=>{const s=f.settings({});assert.equal(s.filterEnabled,true);assert.deepEqual(s.filterKeywords,[]);
 const t=f.settings({filterKeywords:[' 原神 ','原神','ＡＢＣ','abc','',null,'​'],filterTags:['#游戏','游戏'],filterUps:['123456','uid:123456:张三','某某']});
 assert.deepEqual(t.filterKeywords,['原神','ＡＢＣ']);assert.deepEqual(t.filterTags,['游戏']);assert.deepEqual(t.filterUps,['uid:123456','uid:123456:张三','某某'].slice(0,3));
 assert.equal(f.settings({filterKeywords:Array.from({length:500},(_,i)=>'k'+i)}).filterKeywords.length,f.MAX_ITEMS);});
test('keywords match titles case- and width-insensitively; /regex/ works; bad regex never matches',()=>{const m=f.compile({filterKeywords:['原神','abc','/第\\d+集/','/[/']});
 assert.equal(m.match({title:'【原神】新角色'}).type,'keyword');assert.equal(m.match({title:'ＡＢＣ教程'}).value,'abc');assert.equal(m.match({title:'动画 第12集'}).value,'/第\\d+集/');assert.equal(m.match({title:'普通视频'}),null);assert.equal(m.match({title:'[test'}),null);});
test('uploaders match by UID or by exact name, not by substring',()=>{const m=f.compile({filterUps:['uid:42:老番茄','某科学']});
 assert.equal(m.match({title:'x',author:'改名了',mid:42}).type,'up');assert.equal(m.match({title:'x',author:'某科学',mid:7}).type,'up');assert.equal(m.match({title:'x',author:'某科学的超电磁炮',mid:8}),null);});
test('tags match exactly once known; needsTags only when a tag rule exists',()=>{const m=f.compile({filterTags:['Minecraft']});assert.equal(m.needsTags,true);
 assert.equal(m.match({title:'x',tags:['我的世界','minecraft']}).type,'tag');assert.equal(m.match({title:'x',tags:['mine']}),null);assert.equal(m.match({title:'x'}),null);
 assert.equal(f.compile({filterKeywords:['a']}).needsTags,false);});
test('master switch off disables every rule',()=>{const m=f.compile({filterEnabled:false,filterKeywords:['a']});assert.equal(m.on,false);assert.equal(m.match({title:'abc'}),null);});
test('add / remove / labels for list editing',()=>{assert.deepEqual(f.add(['a'],'A','keywords'),null);assert.deepEqual(f.add(['a'],'b','keywords'),['a','b']);
 assert.deepEqual(f.add(['uid:1:甲'],'uid:1','ups'),null);assert.deepEqual(f.add([],f.upEntry(99,'乙'),'ups'),['uid:99:乙']);assert.equal(f.upLabel('uid:99:乙'),'乙');assert.equal(f.upLabel('uid:99'),'UID 99');
 assert.deepEqual(f.remove(['a','b'],'a'),['b']);assert.deepEqual(f.add([],'#音乐','tags'),['音乐']);});
test('clean rules: unique keys, valid attributes, page scoping, ads on by default and annoyances opt-in',()=>{assert.equal(new Set(c.KEYS).size,c.KEYS.length);
 // A rule without CSS is a switch another script reads from its attribute (cleanShareLink → share-clean.js).
 for(const r of c.RULES){assert.match(c.attr(r.key),/^data-btr-clean-[a-z-]+$/);assert(r.css.length||r.key==='cleanShareLink',r.key);}
 const keys=w=>c.forPage(w).map(r=>r.key);
 assert(keys('www.bilibili.com/').includes('cleanHomeLive'));assert(!keys('www.bilibili.com/video/BV1xx411c7mD/').includes('cleanHomeLive'));assert(keys('www.bilibili.com/video/BV1xx411c7mD/').includes('cleanVideoAds'));
 assert(keys('search.bilibili.com/all').includes('cleanSearchAds'));assert(keys('t.bilibili.com/').includes('cleanDynAds'));
 assert.equal(c.defaults.cleanVideoAds,true);assert.equal(c.defaults.cleanHomeLive,false);assert.equal(c.defaults.cleanLoginTips,false);
 assert.deepEqual(c.settings({cleanVideoAds:false,junk:1}).cleanVideoAds,false);});
test('clean stylesheet parses as CSS selectors in a browser-like check (balanced, every rule gated)',()=>{const css=c.css();assert.equal((css.match(/\{display:none!important\}/g)||[]).length,c.RULES.filter(r=>r.css.length).length);
 for(const line of css.split('\n'))assert(/^html\[data-btr-clean-/.test(line.trim()),line);});
test('home mode choice flag defaults to unchosen; manifest loads the new scripts in order',()=>{assert.equal(home.defaults.homeModeChosen,false);
 const m=JSON.parse(fs.readFileSync(path.join(__dirname,'../manifest.json'),'utf8'));const all=m.content_scripts.map(e=>e.js);
 const cl=m.content_scripts.find(e=>e.js.includes('src/cleaner.js'));assert.deepEqual(cl.js,['src/bilibili-site.js','src/clean-core.js','src/cleaner.js']);assert.equal(cl.run_at,'document_start');
 const h=all.find(j=>j.includes('src/home-enhancer.js'));assert(h.indexOf('src/filter-core.js')<h.indexOf('src/home-infinite.js')&&h.indexOf('src/tag-source.js')<h.indexOf('src/home-infinite.js'));
 // clean-core runs once, in the cleaner entry above; filter-core eagerly on the homepage and lazily elsewhere (manifest.test.cjs checks per-URL order).
 const q=all.find(j=>j.includes('src/quick-panel.js'));assert(q);});
test('regex rules that can backtrack exponentially are refused, with a reason for the UI', () => {
  const f = require('../src/filter-core.js');
  for (const r of ['(a+)+$', '(a|aa)*', '(x{2,})+', '(.*)\\1']) { assert.equal(f.safePattern(r), false, r); assert.ok(f.regexProblem(`/${r}/`), r); }
  for (const r of ['抽奖|开箱', '(抽奖|开箱)', '^【.*切片】', '第\\d+集']) assert.equal(f.regexProblem(`/${r}/`), null, r);
  assert.equal(f.regexProblem('普通关键词'), null); assert.match(f.regexProblem('/(/'), /正则写法有误/);
  const c = f.compile({filterKeywords: ['/(a+)+$/', '开箱']});
  assert.equal(c.match({title: 'a'.repeat(40) + '!'}), null);
});

/* ---------- 2.9.0: more rule kinds, the allow list, lists split over several sync items ---------- */
// A stand-in for chrome.storage.sync that enforces the real per-item limit (key + JSON value ≤ 8192 bytes).
function area(initial = {}) {
  const data = JSON.parse(JSON.stringify(initial)), log = {sets: 0, removes: 0};
  const size = (k, v) => k.length + new TextEncoder().encode(JSON.stringify(v).replace(/</g, '\\u003C')).length;
  return {data, log,
    async get(keys) { const names = keys == null ? Object.keys(data) : typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys); return Object.fromEntries(names.filter(k => k in data).map(k => [k, JSON.parse(JSON.stringify(data[k]))])); },
    async set(obj) { for (const [k, v] of Object.entries(obj)) if (size(k, v) > 8192) throw new Error('QUOTA_BYTES_PER_ITEM quota exceeded'); log.sets++; Object.assign(data, JSON.parse(JSON.stringify(obj))); },
    async remove(keys) { log.removes++; for (const k of [].concat(keys)) delete data[k]; }};
}
const DAY = 86400, NOW = 1_800_000_000_000;

test('new rules are all off by default and change nothing for existing users', () => {
  const s = f.settings({});
  assert.deepEqual([s.filterDurationMin, s.filterDurationMax, s.filterViewsMin, s.filterMaxAgeDays, s.filterHideVertical], [0, 0, 0, 0, false]);
  assert.deepEqual([s.filterAllowUps, s.filterAllowKeywords], [[], []]);
  const m = f.compile({filterKeywords: ['原神']});
  assert.equal(m.size, 1); assert.equal(m.needsShape, false);
  assert.equal(m.match({title: '普通视频', seconds: 5, viewCount: 0, pubdate: 1, vertical: true}, NOW), null);
  assert.equal(f.compile({}).on, false);
  assert.deepEqual(f.KEYS.slice(0, 5), ['filterEnabled', 'filterKeywords', 'filterUps', 'filterTags', 'filterDedupe']);
});
test('duration limits: shorter than the minimum or longer than the maximum; unknown durations are kept', () => {
  const m = f.compile({filterDurationMin: 60, filterDurationMax: 1800});
  assert.equal(m.on, true); assert.equal(m.size, 2);
  assert.deepEqual(m.match({title: 'a', seconds: 59}), {type: 'duration', value: 60, label: '时长不到 1 分钟'});
  assert.equal(m.match({title: 'a', seconds: 60}), null); assert.equal(m.match({title: 'a', seconds: 1800}), null);
  assert.equal(m.match({title: 'a', seconds: 1801}).label, '时长超过 30 分钟');
  assert.equal(m.match({title: 'a', seconds: 0}), null); assert.equal(m.match({title: 'a'}), null);
  assert.equal(f.spell(45), '45 秒'); assert.equal(f.spell(90), '1 分钟 30 秒'); assert.equal(f.spell(5400), '1 小时 30 分钟');
  // A maximum below the minimum would hide everything: it is ignored.
  const odd = f.settings({filterDurationMin: 600, filterDurationMax: 60}); assert.deepEqual([odd.filterDurationMin, odd.filterDurationMax], [600, 0]);
  assert.deepEqual([f.settings({filterDurationMin: -5}).filterDurationMin, f.settings({filterDurationMin: 'x'}).filterDurationMin, f.settings({filterDurationMin: 9e9}).filterDurationMin], [0, 0, 86400]);
});
test('play count, portrait videos and age each hide only what is known to break them', () => {
  const m = f.compile({filterViewsMin: 1000, filterHideVertical: true, filterMaxAgeDays: 30});
  assert.equal(m.needsShape, true); assert.equal(m.needsTags, false); assert.equal(m.size, 3);
  assert.equal(m.match({title: 'a', viewCount: 999}, NOW).label, '播放量不到 1000');
  assert.equal(m.match({title: 'a', viewCount: 1000}, NOW), null);
  assert.equal(m.match({title: 'a', viewCount: -1}, NOW), null); assert.equal(m.match({title: 'a'}, NOW), null);
  assert.deepEqual(m.match({title: 'a', vertical: true}, NOW), {type: 'vertical', value: true, label: '竖屏视频'});
  assert.equal(m.match({title: 'a', vertical: false}, NOW), null); assert.equal(m.match({title: 'a', vertical: null}, NOW), null);
  assert.equal(m.match({title: 'a', pubdate: NOW / 1000 - 31 * DAY}, NOW).label, '发布超过 30 天');
  assert.equal(m.match({title: 'a', pubdate: NOW / 1000 - 29 * DAY}, NOW), null); assert.equal(m.match({title: 'a', pubdate: 0}, NOW), null);
  assert.equal(f.compile({filterEnabled: false, filterViewsMin: 1000}).match({title: 'a', viewCount: 1}), null);
});
test('the allow list beats every rule: by UID, by exact name, by keyword or /regex/', () => {
  const m = f.compile({filterKeywords: ['原神'], filterUps: ['uid:42'], filterTags: ['游戏'], filterDurationMin: 60, filterViewsMin: 1000, filterHideVertical: true, filterMaxAgeDays: 7,
    filterAllowUps: ['uid:42:老番茄', '某科学'], filterAllowKeywords: ['公开课', '/第\\d+讲/']});
  const bad = {title: '【原神】新角色', tags: ['游戏'], seconds: 10, viewCount: 1, vertical: true, pubdate: 1};
  assert.equal(m.match({...bad, mid: 7, author: '别人'}, NOW).type, 'keyword');
  assert.equal(m.match({...bad, mid: 42, author: '改名了'}, NOW), null);
  assert.equal(m.match({...bad, mid: 8, author: '某科学'}, NOW), null);
  assert.equal(m.match({...bad, mid: 9, author: '某科学的超电磁炮'}, NOW).type, 'keyword');
  assert.equal(m.match({title: 'MIT 公开课 原神', mid: 9, seconds: 10}, NOW), null);
  assert.equal(m.match({title: '线性代数 第12讲', mid: 9, seconds: 10}, NOW), null);
  assert.equal(m.allows({title: 'x', mid: 42}), true); assert.equal(m.allows({title: 'x', mid: 1}), false);
  // The allow list alone is not a rule: nothing is filtered, nothing needs looking up.
  const only = f.compile({filterAllowUps: ['uid:1']}); assert.deepEqual([only.on, only.size], [false, 0]);
});
test('a short list is stored exactly as before: one plain array under its own key', async () => {
  const a = area({filterUps: ['uid:1:甲', '某某'], other: 1});
  assert.deepEqual((await f.load(a)).filterUps, ['uid:1:甲', '某某']);
  const r = await f.save(a, {filterUps: f.add(['uid:1:甲', '某某'], f.upEntry(2, '乙'), 'ups')});
  assert.deepEqual(r, {ok: true, values: {filterUps: ['uid:1:甲', '某某', 'uid:2:乙']}, localCount: 0});
  assert.deepEqual(a.data, {filterUps: ['uid:1:甲', '某某', 'uid:2:乙'], other: 1});
  assert.deepEqual([a.log.sets, a.log.removes], [1, 0]);
});
test('a long list is split over several items instead of losing its oldest rules (2.8 dropped them past 7.9 KB)', async () => {
  // 2.8 started dropping at roughly 200 named uploaders. Here are 450.
  let ups = []; for (let i = 0; i < 450; i++) ups = f.add(ups, f.upEntry(100000000 + i, `一个名字比较长的UP主${i}`), 'ups');
  assert.equal(ups.length, 450);
  assert.ok(new TextEncoder().encode(JSON.stringify(ups)).length > 8192 * 2);
  const a = area();
  const r = await f.save(a, {filterUps: ups});
  assert.equal(r.ok, true); assert.equal(r.localCount, 0); assert.equal(r.values.filterUps.length, 450);
  const stored = Object.keys(a.data).sort(); assert.ok(stored.length >= 3 && stored.length <= f.MAX_SHARDS, stored.join());
  assert.deepEqual(stored, ['filterUps', 'filterUps~1', 'filterUps~2', 'filterUps~3'].slice(0, stored.length));
  assert.ok(Array.isArray(a.data.filterUps) && a.data.filterUps[0] === ups[0]); // The first part is still a plain array under the old key.
  assert.deepEqual((await f.load(a)).filterUps, ups);
  assert.deepEqual(f.unpack(a.data).filterUps, ups);
  assert.equal(f.compile(a.data).match({title: 'x', mid: 100000449}).type, 'up'); // compile / settings accept stored items as they are
  // Removing entries shrinks the list back into fewer items; the emptied ones are cleared in the same write, then removed.
  const few = ups.slice(0, 10), r2 = await f.save(a, {filterUps: few});
  assert.equal(r2.ok, true); assert.deepEqual(Object.keys(a.data), ['filterUps']); assert.deepEqual((await f.load(a)).filterUps, few);
});
function localArea(data = {}) {
  return {data, async get(keys) { return Object.fromEntries(keys.filter(k => k in data).map(k => [k, data[k].slice()])); },
    async set(obj) { Object.assign(data, structuredClone(obj)); }};
}
test('over the sync limit preserves priority and stores the exact tail locally, without ever promoting local-only entries', async () => {
  const kws = Array.from({length: f.MAX_LIST}, (_, i) => '电影幕后花絮' + i + '集');
  const a = area(), local = localArea();
  const r = await f.save(a, {filterKeywords: kws}, local);
  assert.equal(r.ok, true); assert.equal(r.localCount, f.MAX_LIST - 500);
  assert.deepEqual((await f.load(a)).filterKeywords, kws.slice(0, 500));
  assert.deepEqual((await f.load(a, local)).filterKeywords, kws);
  const last = kws.at(-1);
  assert.equal(f.compile(await f.read(a, local)).match({title: last}).value, last);
  assert.equal(f.exportData(await f.read(a, local)).filterKeywords.length, f.MAX_LIST);
  const fail = await f.save(a, {filterKeywords: [...kws, '新词']}, local);
  assert.equal(fail.ok, false); assert.deepEqual((await f.load(a, local)).filterKeywords, kws);
  const shrink = await f.save(a, {filterKeywords: kws.slice(499)}, local);
  assert.equal(shrink.ok, true);
  assert.deepEqual((await f.load(a)).filterKeywords, [kws[499]]);
  assert.deepEqual((await f.load(a,local)).filterKeywords, kws.slice(499));
  const cleared = await f.save(a, {filterKeywords: []}, local);
  assert.equal(cleared.ok, true); assert.deepEqual((await f.load(a, local)).filterKeywords, []);
});
test('a slow storage failure rolls back the local tail and competing tabs rebase rule edits in order', async () => {
  const sync = area(), local = localArea();
  const filterKeywords = Array.from({length: 500}, (_, i) => '每周选集' + i);
  assert.equal((await f.save(sync, {filterKeywords}, local)).ok, true);
  const storage = {sync,local};
  const edits = ['甲', '乙', '甲', '丙'].map(entry => f.change(storage, {action: 'add', key: 'filterKeywords', entry}));
  const done = await Promise.all(edits);
  assert.deepEqual(done.map(x => x.changed), [true, true, false, true]);
  assert.equal(sync.log.sets, 1, 'local-only changes do not spend sync writes');
  const merged = [...filterKeywords, '甲', '乙', '丙'];
  assert.deepEqual((await f.load(sync,local)).filterKeywords, merged);
  const broken = {...sync, set: async () => { throw Error('write failed'); }};
  assert.equal((await f.save(broken, {filterKeywords: ['另一个']}, local)).ok, false);
  assert.deepEqual((await f.load(sync,local)).filterKeywords, merged);
  assert.equal((await f.save(sync, {filterKeywords: merged.concat('新词')}, {...local, set: async () => {throw Error('full');}})).ok, false);
  assert.deepEqual((await f.load(sync,local)).filterKeywords, merged);
  assert.equal((await f.save(sync, {filterKeywords: merged})).ok, false);
});
test('byte limits include CJK entries, less-than signs and all six lists; errors are reported', async () => {
  const long = Array.from({length: 300}, (_, i) => String(i).padStart(4, '0')+'屏'.repeat(76));
  const p = f.pack('filterKeywords', long);
  assert.ok(p.extra.length > 0); assert.deepEqual([...p.list, ...p.extra], long);
  for (const [k, part] of Object.entries(p.items)) assert.ok(k.length + new TextEncoder().encode(JSON.stringify(part)).length <= 8192, k);
  const sync = area(), local = localArea();
  const every = Object.fromEntries(f.LIST_KEYS.map(key => [key,long]));
  const r = await f.save(sync,every,local); assert.equal(r.ok,true);
  const rules = await f.load(sync,local);
  for (const key of f.LIST_KEYS) assert.deepEqual(rules[key], long);
  const angle = Array.from({length: 400}, (_, i) => i + '<'.repeat(70)), r3 = await f.save(area(), {filterKeywords: angle}, localArea());
  assert.equal(r3.ok, true);
  // A storage failure is reported, never thrown.
  const broken = {get: async () => ({}), set: async () => { throw new Error('MAX_WRITE_OPERATIONS_PER_MINUTE'); }, remove: async () => {}};
  const r4 = await f.save(broken, {filterTags: ['a']}); assert.equal(r4.ok, false); assert.match(r4.error, /MAX_WRITE/);
});
test('save() normalises scalars, ignores foreign keys, and touches() sees every part of a split list', async () => {
  const a = area();
  const r = await f.save(a, {filterDurationMin: '90', filterHideVertical: true, filterViewsMin: -4, filterEnabled: false, homeInfinite: true, filterAllowUps: ['123456', 'uid:123456:甲', '乙']});
  assert.deepEqual(r.values, {filterAllowUps: ['uid:123456', 'uid:123456:甲', '乙'], filterEnabled: false, filterDurationMin: 90, filterViewsMin: 0, filterHideVertical: true});
  assert.equal('homeInfinite' in a.data, false);
  assert.equal(f.touches({'filterUps~2': {}}), true); assert.equal(f.touches({filterMaxAgeDays: {}}), true); assert.equal(f.touches({homeInfinite: {}}), false);
  assert.equal(f.SYNC_KEYS.length, f.KEYS.length + f.LIST_KEYS.length * (f.MAX_SHARDS - 1));
});
test('export carries every rule; import merges lists, takes over switched-on rules, and reads 2.8 exports', () => {
  const mine = {filterKeywords: ['原神'], filterUps: ['uid:1:甲'], filterDurationMin: 30};
  const out = f.exportData({...mine, filterAllowKeywords: ['公开课'], filterHideVertical: true, filterEnabled: false});
  assert.equal(out.bilithrottleFilters, 2);
  assert.deepEqual(Object.keys(out).sort(), ['bilithrottleFilters', 'filterAllowKeywords', 'filterAllowUps', 'filterDurationMax', 'filterDurationMin', 'filterHideVertical', 'filterKeywords', 'filterMaxAgeDays', 'filterTags', 'filterUps', 'filterViewsMin', 'filterZones']);
  const round = f.importData({}, JSON.parse(JSON.stringify(out)));
  assert.deepEqual(round.changes, {filterKeywords: ['原神'], filterUps: ['uid:1:甲'], filterAllowKeywords: ['公开课'], filterDurationMin: 30, filterHideVertical: true});
  assert.equal(round.added, 3);
  // Merge: nothing already there is removed; a rule that is off in the import does not switch mine off.
  const merged = f.importData({...mine, filterViewsMin: 500}, {bilithrottleFilters: 2, filterKeywords: ['原神', '开箱', '/(a+)+$/'], filterUps: ['uid:1', 'uid:2:乙'], filterDurationMin: 0, filterViewsMin: 0, filterMaxAgeDays: 90});
  assert.deepEqual(merged.changes, {filterKeywords: ['原神', '开箱'], filterUps: ['uid:1:甲', 'uid:2:乙'], filterMaxAgeDays: 90});
  assert.equal(merged.added, 2); assert.equal(merged.skipped.length, 1); assert.equal(merged.skipped[0].entry, '/(a+)+$/');
  // A 2.8 export has the three lists only.
  const old = f.importData(mine, {bilithrottleFilters: 1, filterKeywords: ['抽奖'], filterUps: [], filterTags: ['游戏']});
  assert.deepEqual(old.changes, {filterKeywords: ['原神', '抽奖'], filterTags: ['游戏']});
  for (const junk of [null, 'x', [], {hello: 1}]) assert.equal(f.importData(mine, junk), null);
});

test('indexed literals preserve rule priority, normalization and allow-list precedence', () => {
  const tail = Array.from({length: 495}, (_, i) => '频道' + i + '限定');
  const filterKeywords = ['Ｂ站', '/第\\d+期/', '摄影', '影', '👩‍🎨', ...tail];
  const rules = f.compile({filterKeywords, filterAllowKeywords: [...tail.slice(50, 90), '保留', '/白名单\\d+/']});
  assert.equal(rules.size, 500);
  assert.equal(rules.match({title:'摄影 第24期 b站'}).value, 'Ｂ站');
  assert.equal(rules.match({title:'摄影 第24期'}).value, '/第\\d+期/');
  assert.equal(rules.match({title:'影像摄影'}).value, '摄影');
  assert.equal(rules.match({title:'电影'}).value, '影');
  assert.equal(rules.match({title:'👩🎨'}).value, f.settings({filterKeywords}).filterKeywords[4]);
  assert.equal(rules.match({title:'测试频道494限定'}).value, tail.at(-1));
  assert.equal(rules.match({title:'摄影 第24期 保留'}), null);
  assert.equal(rules.match({title:'摄影 白名单5'}), null);
  assert.equal(rules.match({title:'频道53限定'}), null);
  assert.equal(rules.match({title:'其他节目'}), null);
  const patterns = f.compile({filterKeywords: tail.slice(0, 40).map(k => '/' + k + '/')});
  assert.equal(patterns.match({title:'频道27限定'}).value, '/频道27限定/');
});

test('duration-only checks skip unused fields and a changed card is never stale', () => {
  const never = () => { throw Error('unused field'); };
  const c = Object.defineProperties({seconds: 12}, {title: {get: never}, author: {get: never}, tags: {get: never}});
  const rules = f.compile({filterDurationMin: 30});
  assert.equal(rules.match(c).type, 'duration');
  c.seconds = 40;
  assert.equal(rules.match(c), null);
  assert.equal(rules.allows(c), false);
});

test('bulk import equals one-at-a-time edits at normalization and truncation boundaries', () => {
  const lists = {
    filterKeywords: ['原神', '原神', 'ＡＢＣ', 'aBc', '好'.repeat(79) + ' 游戏', '开箱'],
    filterUps: ['ｕｉｄ：１', 'uid:1', 'uid:1:甲', 'uid:2:乙', 'uid:2', '300', 'uid:300:甲'],
    filterTags: ['## #旅行', '数码', '# 旅行', '#摄影'],
    filterAllowKeywords: ['音乐', '音乐', '旅行'],
    filterAllowUps: ['某某', 'uid:40:同学', 'uid:40']
  };
  const expected = {};
  let total = 0;
  for (const [key, entries] of Object.entries(lists)) {
    let next = [];
    for (const e of entries) {
      const more = f.add(next, e, f.LIST_KIND[key]);
      if (more) { next = more; total++; }
    }
    expected[key] = next;
  }
  const result = f.importData({}, lists);
  assert.deepEqual(result.changes, expected);
  assert.equal(result.added, total);
});

test('zones are independent of tags, use exact names, honour the allowlist and survive export', () => {
  const stored = {filterZones: ['游戏', '游戏', '数码'], filterAllowUps: ['uid:12']};
  const rules = f.compile(f.importData({}, f.exportData(stored)).changes);
  assert.equal(rules.needsZones, true);
  assert.equal(f.compile({filterZones:['户外']}).match({zones:['露营','户外潮流']}).type, 'zone');
  assert.equal(f.compile({filterZones:['AI影视']}).match({zones:['影视解读','影视']}), null);
  assert.equal(f.compile({filterZones:['影视']}).match({zones:['影视解读','影视']}).type, 'zone');
  assert.equal(rules.needsTags, false);
  assert.equal(rules.size, 2);
  assert.equal(rules.match({tags: ['游戏'], zones: ['游戏杂谈']}), null);
  assert.equal(rules.match({zones: ['单机游戏','游戏']}).type, 'zone');
  assert.equal(rules.match({mid: 12, zones: ['游戏']}), null);
  assert.equal(f.compile({...stored, filterEnabled: false}).needsZones, false);
});

test('native recommendations use a validated local video ID without an extra lookup', () => {
  const {avToBv, bvToAv} = require('../src/bilibili-site.js');
  assert.equal(bvToAv('BV1BBCEz3E5z'), 117762198345109);
  for (const n of [1, 170001, 455017605, 117762198345109, 2**51-1]) assert.equal(bvToAv(avToBv(n)), n);
  assert.equal(bvToAv('BV1AAAAAAAA0'), 0);
});

test('large shared prefixes, emoji and mixed regex keep the first matching rule and all allow-list entries', () => {
  const base = '🎥专题连载家庭版';
  const seq = Array.from({length: 4996}, (_, i) => base + String(i).padStart(4, '0') + '集');
  const words = [seq.at(-1), '/第\\d+期/', base + '4', base, ...seq];
  const m = f.compile({filterKeywords:words, filterAllowKeywords:seq.slice(0, 4500)});
  assert.equal(m.match({title: base + ' 第3期 ' + seq.at(-1)}).value, seq.at(-1));
  assert.equal(m.match({title: base + ' 第3期'}).value, '/第\\d+期/');
  assert.equal(m.match({title: seq[4500]}).value, base + '4');
  assert.equal(m.match({title: seq[4300]}), null);
  assert.equal(m.match({title: base + '外传'}).value, base);
  assert.equal(m.match({title: '其他'}), null);
  for (const src of ['(((x+)))+', '(a(b|d)e)*', '(a?)+', '(?:ab.*)+', '.*a.*b.*c.*d.*']) assert.equal(f.safePattern(src), false, src);
  for (const src of ['[()+]+', '(?:你好)+', '开箱.*测评', '第\\d+季\\s*第\\d+集']) assert.equal(f.safePattern(src),true,src);
});

test('untrusted bulk input: canonical prefixes, length boundaries and disabled filters', () => {
  const tags = Array.from({length: 5000}, (_, i) => '## # # 旅行' + i);
  const {changes} = f.importData({}, {filterTags: tags.concat(['#旅行99'])});
  assert.equal(changes.filterTags.length, 5000);
  assert.equal(changes.filterTags[4999], '旅行4999');
  assert.throws(() => f.importData({}, {filterTags: tags.concat('多余')}), /5000/);
  assert.equal(f.settings({filterKeywords: ['字'.repeat(79) + '💡']}).filterKeywords[0].length, 79);
  for (const p of ['(a|aa){32}', '(a?){20}', 'a?a?a?a?a?aaaaa', 'a{40000}']) assert.equal(f.safePattern(p), false, p);
  assert.ok(f.regexProblem('/' + 'x'.repeat(79) + '/'));
  const rules = f.compile({filterEnabled: false, filterDedupe: false, get filterKeywords() { throw new Error('unused'); }});
  assert.equal(rules.match({title: 'a'}), null);
  assert.equal(rules.dedupe, false);
});


test('nearly full sync storage leaves the new rules local and never evicts other settings', async () => {
  const local = localArea(), sync = area({filterKeywords: ['已有'], uiTheme: 'dark'});
  sync.QUOTA_BYTES = 102400;
  sync.getBytesInUse = async () => 102395;
  sync.set = async () => { throw new Error('sync quota already full'); };
  const changes = {filterKeywords: ['已有', '新词'], filterUps: ['uid:2211']};
  const saved = await f.save(sync, changes, local);
  assert.equal(saved.ok, true);
  assert.equal(saved.localCount, 2);
  assert.deepEqual(sync.data, {filterKeywords: ['已有'], uiTheme: 'dark'});
  const loaded = await f.load(sync, local);
  assert.deepEqual(loaded.filterKeywords, changes.filterKeywords);
  assert.deepEqual(loaded.filterUps, changes.filterUps);
});

test('partial sync capacity respects the other tools on this device and the global list budget', async () => {
  const local = localArea(), sync = area();
  sync.getBytesInUse = async key => { assert.equal(key, null); return 96000; };
  const filterKeywords = Array.from({length: 500}, (_, i) => '资源有限应当保留'+i);
  const saved = await f.save(sync, {filterKeywords}, local);
  assert.equal(saved.ok, true);
  assert.ok(saved.localCount > 0 && saved.localCount < filterKeywords.length);
  assert.ok(Buffer.byteLength(JSON.stringify(sync.data)) < 4500);
  assert.deepEqual((await f.load(sync, local)).filterKeywords, filterKeywords);
});

test('quick panel previews only request block lists, wait for concurrent changes and keep the last 24 entries', async () => {
  const sync = area(), local = localArea();
  const storage = {sync, local}, key = 'filterKeywords';
  const entries = Array.from({length: 4900}, (_, i) => '关键词 ' + i);
  await f.save(sync, {[key]:entries, filterAllowKeywords:['不该出现'], filterUps:['uid:201']}, local);
  const pending = f.change(storage, {action: 'add', key, entry: '最后一条', quick: true});
  const preview = await f.quick({storage});
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.values[key], undefined);
  assert.equal(preview[key].count, 4901);
  assert.deepEqual(preview[key], result.preview[key]);
  assert.deepEqual(preview[key].tail, [...entries.slice(-23), '最后一条']);
  assert.deepEqual(preview.filterUps, {count:1, tail:['uid:201']});
  assert.equal(preview.filterAllowKeywords, undefined);
  assert.ok(JSON.stringify(preview).length < 1000);
  assert.deepEqual(f.SCALAR_KEYS, f.KEYS.filter(k=>!f.LIST_KEYS.includes(k)));
});

test('adjacent repeated expressions do not cause unbounded title matching', () => {
  for(const r of ['a+a+a+!', '.*.*否', '[A-Z]+[A-Z]+$', '(?:ab)*(?:ab)*!', '\\d{1,}\\d+!', 'a*?a*$', '.*\\w+.*!']) {
    assert.equal(f.safePattern(r),false,r);
    assert.ok(f.regexProblem('/' + r + '/'),r);
  }
  for(const r of ['^测试\\s+\\d+$', '第\\d+季\\s*第\\d+集', 'a*b+尾', 'A.{0,3}B.{1,4}C', '【.*?】.+']) {
    assert.equal(f.regexProblem('/' + r + '/'),null,r);
  }
});
