/* tag-source.js: per-video facts (tags, portrait or not) for the filter rules — batched writes into a ring of
 * small pages, 2.8's single item migrated, failures never remembered, risk control respected. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = n => fs.readFileSync(path.join(__dirname, '../src', n), 'utf8');
const SRC = read('tag-source.js'), ADAPTIVE = read('adaptive-core.js');
const bv = n => 'BV1' + String(n).padStart(9, 'x');
const plain = v => JSON.parse(JSON.stringify(v));
const tick = () => new Promise(r => setImmediate(r));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

/** One page's worth of the script: its own globals, a shared storage object, scripted answers. */
function boot(store = {}, answer = url => ({code: 0, data: url.includes('pagelist') ? [{dimension: {width: 1920, height: 1080, rotate: 0}}] : [{tag_name: '游戏'}, {tag_name: ' 日常 '}, {}]})) {
  const log = {gets: 0, sets: [], removes: [], urls: [], running: 0, peak: 0, timers: [], page: {}};
  const local = {
    async get(keys) { log.gets++; const out = {}; for (const k of [].concat(keys)) if (k in store) out[k] = plain(store[k]); return out; },
    async set(obj) { if (log.failWrites) throw new Error('quota'); log.sets.push(plain(obj)); Object.assign(store, plain(obj)); },
    async remove(keys) { for (const k of [].concat(keys)) { log.removes.push(k); delete store[k]; } }
  };
  const fetch = async url => {
    if (url === 'chrome-extension://fixture/src/zones.json') {
      log.tableReads = (log.tableReads || 0) + 1;
      return {ok:true, json: async () => JSON.parse(read('zones.json'))};
    }
    log.urls.push(url); log.running++; log.peak = Math.max(log.peak, log.running);
    try {
      await tick();
      const a = await answer(url, log.urls.length);
      if (a instanceof Error) throw a;
      if (typeof a === 'number') return {ok: false, status: a, headers: {get: () => null}, json: async () => ({})};
      return {ok: true, status: 200, headers: {get: () => null}, json: async () => a};
    } finally { log.running--; }
  };
  const ctx = vm.createContext({
    chrome: {storage: {local}, runtime: {getURL: file => 'chrome-extension://fixture/'+file}}, fetch, AbortSignal, console,
    setTimeout: (fn, ms) => { log.timers.push({fn, ms}); return log.timers.length; },
    clearTimeout: id => { if (log.timers[id - 1]) log.timers[id - 1].fn = null; },
    addEventListener: (t, fn) => { log.page[t] = fn; },
    document: {hidden: false, addEventListener: (t, fn) => { log.page[t] = fn; }}
  });
  vm.runInContext(ADAPTIVE, ctx); vm.runInContext(SRC, ctx);
  /** Run the timers that are due (the write timer). */
  log.fire = async () => { for (const t of log.timers.splice(0)) t.fn?.(); await settle(); };
  return {api: ctx.__BTR_TAGS__, log, store, ctx};
}

test('tags are asked for once, trimmed, and written a few seconds later into one small page', async () => {
  const {api, log, store} = boot();
  assert.deepEqual(plain(await api.get(bv(1))), ['游戏', '日常']);
  assert.deepEqual(plain(await api.get(bv(1))), ['游戏', '日常']);
  assert.equal(log.urls.length, 1); assert.match(log.urls[0], /\/x\/web-interface\/view\/detail\/tag\?bvid=BV1xxxxxxxx1$/);
  assert.equal(log.tableReads, undefined);
  assert.equal(log.sets.length, 0); // nothing written yet
  assert.deepEqual(log.timers.map(t => t.ms), [4000]);
  await log.fire();
  assert.deepEqual(log.sets, [{'flowFacts:0': {[bv(1)]: ['游戏', '日常']}, flowFactsHead: 0}]);
  assert.equal(await api.get('not-a-bvid'), null); assert.equal(await api.get(''), null); assert.equal(log.urls.length, 1);
  // The next page load reads the pages back: no request.
  const again = boot(store);
  assert.deepEqual(plain(await again.api.get(bv(1))), ['游戏', '日常']); assert.equal(again.log.urls.length, 0);
});

test('a long scroll costs a handful of small writes, not one rewrite of everything per video', async () => {
  const {api, log, store} = boot();
  const ids = Array.from({length: 200}, (_, i) => bv(i));
  const got = await api.many(ids); await settle();
  assert.equal(Object.keys(got).length, 200); assert.equal(log.urls.length, 200); assert.ok(log.peak <= 3, `at most three lookups at once, saw ${log.peak}`);
  await log.fire();
  assert.ok(log.sets.length >= 2 && log.sets.length <= 4, `${log.sets.length} writes`); // 2.8: 200 writes, each of the whole cache
  for (const s of log.sets) assert.ok(Object.keys(s).length <= 2, 'one page and the pointer');
  assert.equal(Object.keys(store['flowFacts:0']).length, 200); assert.equal(store.flowFactsHead, 0);
  // Page 0 holds 250; the next answers spill into page 1 and page 0 is not touched again.
  await api.many(Array.from({length: 60}, (_, i) => bv(1000 + i))); await log.fire();
  assert.equal(Object.keys(store['flowFacts:0']).length, 250); assert.equal(Object.keys(store['flowFacts:1']).length, 10); assert.equal(store.flowFactsHead, 1);
  log.sets.length = 0;
  await api.get(bv(5000)); await log.fire();
  assert.deepEqual(log.sets.map(s => Object.keys(s).sort()), [['flowFacts:1', 'flowFactsHead']]);
});

test('the ring reuses its oldest page; the newest answers are the last to be forgotten', async () => {
  const store = {flowFactsHead: 15};
  for (let p = 0; p < 16; p++) store[`flowFacts:${p}`] = Object.fromEntries(Array.from({length: 250}, (_, i) => [bv(p * 1000 + i), ['t' + p]]));
  const {api, log} = boot(store);
  assert.deepEqual(plain(await api.get(bv(0))), ['t0']); assert.deepEqual(plain(await api.get(bv(15249))), ['t15']); assert.equal(log.urls.length, 0);
  await api.get(bv(99999)); await log.fire();
  assert.equal(store.flowFactsHead, 0); assert.deepEqual(store['flowFacts:0'], {[bv(99999)]: ['游戏', '日常']}); // page 0 (the oldest) started over
  assert.equal(Object.keys(store['flowFacts:15']).length, 250); assert.equal(Object.keys(store).filter(k => k.startsWith('flowFacts:')).length, 16);
});

test("2.8's single flowTagCache item moves into the pages with the next write and is then removed", async () => {
  const store = {flowTagCache: {[bv(1)]: ['旧'], [bv(2)]: [], junk: 'x', [bv(3)]: 'not a list'}};
  const {api, log} = boot(store);
  assert.deepEqual(plain(await api.get(bv(1))), ['旧']); assert.deepEqual(plain(await api.get(bv(2))), ['游戏', '日常']); assert.equal(log.urls.length, 1); // re-read formerly cached empty arrays
  await log.fire();
  assert.deepEqual(store['flowFacts:0'], {[bv(1)]: ['旧'], [bv(2)]: ['游戏', '日常']}); assert.equal('flowTagCache' in store, false); assert.deepEqual(log.removes, ['flowTagCache']);
  assert.deepEqual(plain(await api.get(bv(3))), ['游戏', '日常']); assert.equal(log.urls.length, 2); // the broken entry is asked again
});

test('portrait or landscape comes from the first page of the video and is stored as one digit', async () => {
  const shapes = {[bv(1)]: {width: 1080, height: 1920, rotate: 0}, [bv(2)]: {width: 1920, height: 1080, rotate: 0}, [bv(3)]: {width: 1920, height: 1080, rotate: 1}, [bv(4)]: {width: 1080, height: 1920, rotate: 1}, [bv(5)]: {width: 1080, height: 1080, rotate: 0}};
  const {api, log, store} = boot({}, url => { const d = shapes[url.split('bvid=')[1]]; return {code: 0, data: d ? [{cid: 1, dimension: d}] : [{cid: 1}]}; });
  assert.deepEqual(plain(await api.verticals([1, 2, 3, 4, 5, 6].map(bv))), {[bv(1)]: true, [bv(2)]: false, [bv(3)]: true, [bv(4)]: false, [bv(5)]: false, [bv(6)]: null});
  assert.ok(log.urls.every(u => u.includes('/x/player/pagelist?bvid=')));
  await log.fire();
  assert.deepEqual(store['flowFacts:0'], {[`${bv(1)}/v`]: 1, [`${bv(2)}/v`]: 0, [`${bv(3)}/v`]: 1, [`${bv(4)}/v`]: 0, [`${bv(5)}/v`]: 0}); // no size given: not remembered
  // Tags and shape of one video are two entries and two endpoints.
  assert.equal(await api.get(bv(1)), null); assert.equal(await api.vertical(bv(1)), true); assert.equal(log.urls.length, 7);
});

test('a failure is never remembered: the video is asked about again next time', async () => {
  const script = [{code: -404, message: '啥都木有'}, 500, new TypeError('Failed to fetch'), {code: 0, data: [{tag_name: '好了'}]}];
  const {api, log, store} = boot({}, () => script.shift());
  for (let i = 0; i < 3; i++) assert.equal(await api.get(bv(1)), null);
  assert.deepEqual(plain(await api.get(bv(1))), ['好了']); assert.equal(log.urls.length, 4);
  await log.fire(); assert.deepEqual(store['flowFacts:0'], {[bv(1)]: ['好了']});
});

test('risk control stops the lookups: nothing is sent during the cooldown and cards are kept (null)', async () => {
  let risk = true;
  const {api, log} = boot({}, () => risk ? 412 : {code: 0, data: [{tag_name: 'ok'}]});
  assert.deepEqual(plain(await api.many([1, 2, 3, 4, 5, 6, 7, 8].map(bv))), Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map(n => [bv(n), null])));
  const sent = log.urls.length; assert.ok(sent <= 3, `${sent} requests reached B 站 before the breaker opened`);
  assert.equal(await api.get(bv(9)), null); assert.equal(await api.vertical(bv(9)), null); assert.equal(log.urls.length, sent);
  const code = boot({}, () => ({code: -352, message: '风控校验失败'}));
  assert.equal(await code.api.get(bv(1)), null); assert.equal(await code.api.get(bv(2)), null); assert.equal(code.log.urls.length, 1);
});

test('a write that fails is kept for the next one; leaving the page writes at once', async () => {
  const {api, log, store} = boot();
  await api.get(bv(1)); log.failWrites = true; await log.fire();
  assert.equal(log.sets.length, 0); assert.equal(log.timers.length, 0, 'no retry loop on a full disk');
  log.failWrites = false; await api.get(bv(2));
  log.page.pagehide(); await settle();
  assert.deepEqual(store['flowFacts:0'], {[bv(1)]: ['游戏', '日常'], [bv(2)]: ['游戏', '日常']});
  await api.get(bv(3)); log.page.visibilitychange(); await settle(); // tab still in front: the timer will do it
  assert.equal(bv(3) in store['flowFacts:0'], false);
});

test('stored junk is ignored and a bad pointer falls back to page 0', async () => {
  const store = {flowFactsHead: 99, 'flowFacts:0': {[bv(1)]: 'x', [`${bv(2)}/v`]: 7, 'BVshort': ['a'], [bv(3)]: ['ok'], [`${bv(4)}/v`]: 1}, 'flowFacts:1': 'nope'};
  const {api, log} = boot(store);
  assert.deepEqual(plain(await api.get(bv(3))), ['ok']); assert.equal(await api.vertical(bv(4)), true); assert.equal(log.urls.length, 0);
  await api.get(bv(1)); await api.vertical(bv(2)); assert.equal(log.urls.length, 2);
  await log.fire(); assert.equal(store.flowFactsHead, 0); assert.deepEqual(store['flowFacts:0'][bv(1)], ['游戏', '日常']);
});

test('concurrent filters share the small endpoints by type, storing only tags, categories and shape', async () => {
  const id = bv(5), answer = {code: 0, data: {
    View: {aid: 130, bvid: id, tid: 172, tname_v2: '', tname: '', owner: {name: ' UP ', mid: 7},
      dimension: {width: 1080, height: 1920}},
    Tags: [{tag_name: '赛车'}, {tag_name: '赛车 '}, {tag_name: '竞速'}, {}, {tag_name: 127}]
  }};
  const {api, log, store} = boot({}, url => ({code:0, data: url.includes('/tag?') ? answer.data.Tags : answer.data.View}));
  const results = await Promise.all([api.zones(id), api.get(id), api.identity(id), api.get(id, {interactive:true})]);
  assert.deepEqual(plain(results), [['手机游戏','游戏'],['赛车','竞速'],{aid:130, mid:7, author:'UP'},['赛车','竞速']]);
  assert.equal(await api.vertical(id), true);
  assert.equal(log.urls.length, 2);
  assert.ok(log.urls.some(u => u.endsWith('/x/web-interface/view?bvid='+id)));
  assert.ok(log.urls.some(u => u.endsWith('/x/web-interface/view/detail/tag?bvid='+id)));
  await log.fire();
  assert.deepEqual(store['flowFacts:0'], {[id]: ['赛车','竞速'], [id+'/z2']:['手机游戏','游戏'], [id+'/v']:1});
  const again = boot(store);
  assert.deepEqual(plain(await again.api.zonesMany([id])), {[id]:['手机游戏','游戏']});
  assert.equal(again.log.urls.length, 0);
});

test('a zone lookup can supply identity later and will not invent a name or recycle another BV', async () => {
  const id = bv(8), store = {};
  const {api,log} = boot(store, () => ({code:0, data:{aid:24, bvid:id, owner:{mid:34,name:'作者'}, tnamev2:'游戏', tname:'游戏'}}));
  assert.deepEqual(plain(await api.zones(id)), ['游戏']);
  assert.deepEqual(plain(await api.identity(id)), {aid:24, mid:34, author:'作者'});
  assert.equal(log.urls.length,1);
  assert.ok(log.urls[0].endsWith('/x/web-interface/view?bvid='+id));
  assert.equal(await api.identity(bv(2)),null);
  assert.equal(await api.zones(bv(3)),null);
  assert.equal(await api.zones('BV!'),null);
  assert.equal(log.urls.length,3);
});

test('empty or malformed tags cannot poison the cache; refresh replaces stale answers on disk', async () => {
  const id = bv(5);
  const store = {flowFactsHead:1,'flowFacts:0':{[id]:[]},'flowFacts:1':{[id]:['']}};
  const answers = [[],[{}],[{tag_name:'新'}],[{tag_name:'修改'}]];
  const {api,log} = boot(store, () => ({code:0,data:answers.shift()}));
  assert.deepEqual(plain(await api.get(id)),[]);
  assert.equal(await api.get(id),null);
  assert.deepEqual(plain(await api.get(id)),['新']);
  assert.deepEqual(plain(await api.get(id,{refresh:true})),['修改']);
  await log.fire();
  store['flowFacts:0'][id]=['更旧'];
  assert.deepEqual(plain(await boot(store).api.get(id)), ['修改']);
  assert.equal(log.urls.length,4);
});

test('a manual lookup jumps the background queue without duplicating the same request', async () => {
  const {api, log} = boot();
  const keys = [1,2,3,4,5,6,7,8].map(bv);
  await Promise.all([api.many(keys),api.get(keys[7], {interactive:true})]);
  assert.equal(log.urls.length,8);
  assert.ok(log.urls[0].endsWith(keys[7]));
  assert.ok(log.peak<=3);
});

test('a delayed response for another card cannot clear a 412 cooldown or start a retry storm', async () => {
  const {api,log} = boot({}, url => url.endsWith(bv(1)) ? 412 : {code:0,data:[{tag_name:'正常'}]});
  const result=await api.many([1,2,3,4,5,6].map(bv));
  assert.equal(result[bv(1)],null);
  assert.deepEqual(plain(result[bv(2)]),['正常']);
  assert.ok(api.retryAfter()>0);
  assert.equal(await api.get(bv(9),{interactive:true}),null);
  assert.equal(log.urls.length,3);
});

test('empty names use mainland channel IDs, modern before legacy, with a distinct cache revision', async () => {
  const id = bv(7);
  const store = {'flowFacts:0': {[id+'/z']: ['音乐']}};
  const replies = [
    {tid:28, tid_v2:2006, tname:'', tname_v2:''},
    {tidv2:'1001'}, {tid:28}, {tid_v2:9999, tid:28, tname_v2:'新分区'},
    {tid_v2:9999, tid:28}, {tid:999}, {tid_v2:2205}, {tid_v2:2189}
  ];
  const {api,log} = boot(store, () => ({code:0, data:replies.shift()}));
  assert.deepEqual(plain(await api.zones(id)), ['AI影视','影视']);
  await log.fire();
  assert.deepEqual(plain(await boot(store).api.zones(id)), ['AI影视','影视']);
  for (const expected of [['影视'], ['原创音乐','音乐'], ['新分区'], null, null, ['婚嫁','生活经验'], ['塔罗占卜','神秘学']])
    assert.deepEqual(plain(await api.zones(id, {refresh:true})), expected);
  assert.equal(log.tableReads, 1);
});

test('a missing tag response cannot discard a valid category from the same card', async () => {
  const {api,log} = boot({}, url => url.includes('/tag?') ? {code:-400} : {code:0,data:{tid_v2:2006}});
  const id = bv(8);
  assert.deepEqual(plain(await Promise.all([api.get(id),api.zones(id)])), [null,['AI影视','影视']]);
  assert.equal(log.urls.length, 2);
  assert.ok(log.peak <= 3);
});

test('simultaneous shape and category rules use one View request and fall back only for missing dimensions', async () => {
  const {api, log} = boot({}, url => ({code: 0, data: url.includes('pagelist') ? [{dimension:{width:320,height:640}}] :
    {tname:'随拍', dimension:url.includes(bv(1)) ? {width:640,height:320} : null}}));
  assert.deepEqual(plain(await Promise.all([api.vertical(bv(1)), api.zones(bv(1))])), [false,['随拍']]);
  assert.equal(log.urls.length, 1);
  assert.deepEqual(plain(await Promise.all([api.zones(bv(2)), api.vertical(bv(2))])), [['随拍'],true]);
  assert.equal(log.urls.length, 3);
});

test('changing filters discards queued lookups, but a menu sharing the same lookup still gets its answer', async () => {
  let keep = true, unlock;
  const blocker = new Promise(r => { unlock = r; });
  const {api, log} = boot({}, async () => { await blocker; return {code: 0, data: [{tag_name: '旅行'}]}; });
  const ids = Array.from({length: 30}, (_, i) => bv(i + 100));
  const batch = api.many(ids, {needed: () => keep});
  await settle();
  const menu = api.get(ids[20], {interactive: true});
  await settle();
  keep = false; unlock();
  assert.deepEqual(plain(await menu), ['旅行']);
  const data = await batch;
  assert.deepEqual(plain(data[ids[20]]), ['旅行']);
  assert.equal(data[ids[29]], null);
  assert.ok(log.urls.length <= 4 && log.peak <= 3);
});
