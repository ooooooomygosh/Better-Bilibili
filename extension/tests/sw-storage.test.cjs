'use strict';
// How the service worker uses chrome.storage for the quota and the 观看周报: one small write per tick, reads only
// once per worker life, the 2.8 blob moved to per-day keys, a hard size bound, and a quota that keeps working
// when storage does not.
const {test} = require('node:test'), assert = require('node:assert/strict');
const {boot} = require('./sw-harness.cjs');
const st = require('../src/stats-core.js'), focus = require('../src/focus-core.js');
const bytes = v => Buffer.byteLength(JSON.stringify(v));
const UPS = ['芝士焗饭研究所', '阿蓝的电路板', '猫头鹰读书会', '山间小厨老周', '宇宙尽头的地铁站', '数学不难君', '偷懒的程序员', '周末骑行记'];

// Ten weeks of an ordinary viewer in the 2.8 shape: 8 uploaders a day, four busy hours.
function tenWeeks(now) {
  const days = {};
  st.dayKeys(now, st.detailFrom(now)).slice(0, -1).forEach((k, i) => {
    const h = Array(24).fill(0); let s = 0;
    for (const hr of [12, 20, 21, 22]) { const x = 600 + (i * 37 + hr * 11) % 900; h[hr] = x; s += x; }
    days[k] = {s, n: 5 + i % 12, h, up: Object.fromEntries(UPS.map((name, j) => [String(100000 + i * 10 + j), [name, 60 + (i + j) * 7]])), b: i % 3};
  });
  return {v: 1, days, brake: '', noticed: st.weekKey(now)};
}

test('one minute of playback: one small write per report, no reads once warm, and only this worker\'s keys', async () => {
  let now = new Date(2026, 9, 14, 20, 0).getTime();
  const legacy = tenWeeks(now), tick = () => { now += 15000; return sw.send({type: 'focus-tick', seconds: 15, id: 'BV1aa411c7mD', up: {mid: '3546101', name: UPS[0]}}); };
  const sw = boot({now: () => now, data: {sync: {focusEnabled: true, focusWindowMinutes: 300, focusWeeklyHours: 0, focusSessionMinutes: 0}, local: {watchStats: legacy}}});
  await sw.send({type: 'focus-check', id: 'BV1aa411c7mD'}); // First request of this worker life: one read, and the old blob moves.
  assert.equal(sw.ops.local.get, 2, 'cold start: one read of everything, one look at the day keys while moving the blob');
  assert.equal(sw.ops.sync.get, 1);
  await tick(); // The first report of a day also tidies up (one read, one write, once a day).
  sw.resetOps();
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(sw.ops.local.get, 0, 'a warm worker does not read local storage for a tick');
  assert.equal(sw.ops.sync.get, 0, 'settings come from memory');
  assert.equal(sw.ops.local.set, 4, 'four reports in a minute, one write each');
  assert.deepEqual([...new Set(sw.ops.local.keys)].sort(), ['focusUsage', st.storageKey(st.dayKey(now))].sort());
  assert.ok(sw.ops.local.bytes < 2048, `wrote ${sw.ops.local.bytes} bytes in a minute`);
  // What 2.8 did in the same minute: 12 ticks, each rewriting the whole blob (plus focusUsage).
  assert.ok(12 * bytes(legacy) > 150 * sw.ops.local.bytes, `2.8 rewrote ${12 * bytes(legacy)} bytes of statistics alone`);
  assert.equal(sw.data.local.focusUsage.window.seconds, 75);
  assert.equal(st.assemble(sw.data.local, now).days[st.dayKey(now)].s, 75);
});

test('the worker listens to the sync area only; no tabs.onUpdated', () => {
  const sw = boot();
  assert.deepEqual(sw.listeners(), {generic: 0, sync: 2, local: 0}, 'the second sync listener is the tab saver\'s (tab-saver.js, watches its own key); a local write by any script must not reach the worker');
  assert.equal(sw.ops.tabsOnUpdated, 0, 'no wake-up for page loads in unrelated tabs');
});

test('a changed setting is picked up without polling: the cache is dropped by the sync event', async () => {
  const sw = boot({data: {sync: {focusEnabled: true, focusWindowMinutes: 1, focusSessionMinutes: 0, focusWeeklyHours: 0}, local: {}}});
  for (let i = 0; i < 2; i++) await sw.send({type: 'focus-tick', seconds: 30, id: 'BV1'});
  assert.equal((await sw.send({type: 'focus-check', id: 'BV1'})).block.kind, 'window');
  await sw.chrome.storage.sync.set({focusWindowMinutes: 5}); await sw.settle();
  const r = await sw.send({type: 'focus-check', id: 'BV1'});
  assert.equal(r.block, null); assert.equal(r.window.limit, 300);
  sw.resetOps();
  await sw.chrome.storage.sync.set({homeInfinite: true}); await sw.settle();
  await sw.send({type: 'focus-check', id: 'BV1'});
  assert.equal(sw.ops.sync.get, 0, 'an unrelated setting does not cost a read');
});

test('2.8 statistics move to per-day keys once and read back identically', async () => {
  const now = Date.now(), legacy = tenWeeks(now), before = st.normalize(legacy, now);
  const sw = boot({data: {sync: {}, local: {watchStats: structuredClone(legacy)}}});
  sw.startup(); await sw.settle(50);
  assert.equal(sw.data.local.watchStats, undefined, 'the blob is gone');
  assert.equal(Object.keys(sw.data.local).filter(k => k.startsWith(st.DAY_PREFIX)).length, Object.keys(before.days).length);
  assert.deepEqual(st.assemble(sw.data.local, now), before);
  assert.deepEqual(sw.data.local[st.META_KEY], {v: 2, brake: '', noticed: st.weekKey(now), tidy: ''});
  // The report page and the CSV export see the same week either way.
  const wk = st.addDays(st.weekKey(now), -7);
  assert.equal(st.toCSV(st.period(st.assemble(sw.data.local, now), 'week', wk, now)), st.toCSV(st.period(before, 'week', wk, now)));
  assert.deepEqual(st.assemble({watchStats: legacy}, now), before, 'a page opened before the move reads the blob');
});

test('an interrupted move is repeated safely: the copy with more seconds wins', async () => {
  const now = Date.now(), today = st.dayKey(now), yesterday = st.addDays(today, -1);
  const sw = boot({data: {sync: {}, local: {
    watchStats: {v: 1, days: {[today]: {s: 100, n: 1}, [yesterday]: {s: 900, n: 4}}, noticed: ''},
    [st.storageKey(today)]: {s: 160, n: 2}, [st.META_KEY]: {v: 2, brake: 'window:1', noticed: st.weekKey(now)}}}});
  await sw.send({type: 'focus-tick', seconds: 15, id: 'BV1'});
  const days = st.assemble(sw.data.local, now).days;
  assert.equal(days[today].s, 175, 'today kept its newer per-day copy');
  assert.equal(days[yesterday].s, 900);
  assert.equal(sw.data.local.watchStats, undefined);
  assert.equal(sw.data.local[st.META_KEY].brake, 'window:1');
});

test('storage failing: the quota keeps counting and still blocks; pages are told; the next good write catches up', async () => {
  const sw = boot({quiet: true, data: {sync: {focusEnabled: true, focusWindowMinutes: 1, focusSessionMinutes: 0, focusWeeklyHours: 0}, local: {}}});
  const a = await sw.send({type: 'focus-tick', seconds: 30, id: 'BV1'});
  assert.equal(a.saveError, false); assert.equal(a.window.seconds, 30);
  sw.failLocalSet('QUOTA_BYTES quota exceeded');
  const b = await sw.send({type: 'focus-tick', seconds: 20, id: 'BV1'});
  assert.equal(b.error, undefined, 'never an {error} in place of the state');
  assert.equal(b.saveError, true); assert.equal(b.window.seconds, 50); assert.equal(b.block, null);
  const c = await sw.send({type: 'focus-tick', seconds: 10, id: 'BV1'});
  assert.equal(c.block.kind, 'window', 'the limit is enforced from memory'); assert.equal(c.saveError, true);
  assert.equal((await sw.send({type: 'focus-check', id: 'BV1'})).saveError, true, 'popup / options see it through focus-check');
  assert.equal(sw.data.local.focusUsage.window.seconds, 30, 'storage still has the last good write');
  sw.failLocalSet(false);
  const d = await sw.send({type: 'focus-tick', seconds: 5, id: 'BV1'});
  assert.equal(d.saveError, false);
  assert.equal(sw.data.local.focusUsage.window.seconds, 65, 'everything counted meanwhile is saved');
  assert.equal(Object.values(st.assemble(sw.data.local, Date.now()).days)[0].s, 65);
  assert.equal((await sw.restart().send({type: 'focus-check', id: 'BV1'})).block.kind, 'window');
});

test('once a day: finished days drop their per-video lists, older days keep fewer uploaders, and days past five years go', async () => {
  let clock = new Date(2026, 9, 14, 23, 50).getTime();
  const old = '2021-10-10', manyUps = Object.fromEntries(Array.from({length: 20}, (_, i) => [String(500 + i), ['UP' + i, 10 + i]])), sw = boot({now: () => clock, data: {sync: {}, local: {
    [st.storageKey(old)]: {s: 500, n: 2}, [st.storageKey('2026-08-03')]: {s: 700, n: 3, up: manyUps}, [st.storageKey('2026-08-10')]: {s: 800, n: 4, up: manyUps}, [st.META_KEY]: {v: 2, tidy: '2026-10-09'}}}});
  for (let i = 0; i < 3; i++) { clock += 15000; await sw.send({type: 'focus-tick', seconds: 15, id: 'BV' + i}); }
  const wed = sw.data.local[st.storageKey('2026-10-14')];
  assert.equal(wed.s, 45); assert.equal(wed.n, 3); assert.equal(wed.ids.length, 3, 'today keeps the list that makes a video count once');
  assert.equal(sw.data.local[st.storageKey(old)], undefined, 'outside the five years since the week rolled over');
  assert.equal(sw.data.local[st.META_KEY].tidy, '2026-10-14');
  // Across midnight: the flush that straddles it is split, and yesterday is compacted on the first tidy of the new day.
  clock = new Date(2026, 9, 15, 0, 0, 10).getTime(); await sw.send({type: 'focus-tick', seconds: 15, id: 'BV2'});
  assert.equal(sw.data.local[st.storageKey('2026-10-14')].s, 50); assert.equal(sw.data.local[st.storageKey('2026-10-15')].s, 10);
  assert.equal(sw.data.local[st.storageKey('2026-10-14')].n, 3, 'BV2 was already counted yesterday');
  assert.equal(sw.data.local[st.storageKey('2026-10-14')].ids.length, 3, 'yesterday keeps its list while a late flush can still reach it');
  clock += 60000; await sw.send({type: 'focus-tick', seconds: 15, id: 'BV9'});
  assert.equal(sw.data.local[st.storageKey('2026-10-14')].ids, undefined, 'finished day: totals only');
  assert.equal(sw.data.local[st.storageKey('2026-10-14')].n, 3);
  const week11 = sw.data.local[st.storageKey('2026-08-03')], week10 = sw.data.local[st.storageKey('2026-08-10')];
  assert.equal(week11.s, 700, 'past ten weeks: the day itself stays'); assert.equal(Object.keys(week11.up).length, st.OLD_UPS); assert.equal(week11.up[519][1], 29, 'the biggest ones');
  assert.equal(Object.keys(week10.up).length, 20, 'inside the ten weeks: untouched');
  assert.equal(sw.data.local[st.META_KEY].tidy, '2026-10-15');
  sw.resetOps(); clock += 15000; await sw.send({type: 'focus-tick', seconds: 15, id: 'BV9'});
  assert.equal(sw.ops.local.get, 0); assert.equal(sw.ops.local.set, 1, 'tidy runs once a day');
});

test('everything this worker keeps in storage.local stays far below the 10 MB quota, whatever is thrown at it', () => {
  const now = Date.now(), name = '顶'.repeat(60), id = i => ('BV' + String(i).padStart(6, '0')).padEnd(120, 'x');
  const fat = keep => ({s: 9e9, n: 9e9, h: Array(24).fill(9e9), b: 9e9,
    up: Object.fromEntries(Array.from({length: 500}, (_, i) => [String(10 ** 19 + i), [name, 9e9]])),
    ids: Array.from({length: 5000}, (_, i) => id(i)), p: Object.fromEntries(Array.from({length: 500}, (_, i) => [id(9000 + i), 9]))});
  const all = st.normalize({days: Object.fromEntries(st.dayKeys(now).map(k => [k, fat()])), brake: 'x'.repeat(999), noticed: st.weekKey(now)}, now);
  // As the daily housekeeping leaves them.
  for (const k of Object.keys(all.days)) if (k !== st.dayKey(now)) all.days[k] = st.compactDay(all.days[k], k < st.detailFrom(now));
  let total = bytes(st.meta({brake: 'x'.repeat(999), noticed: st.weekKey(now), tidy: st.dayKey(now)}));
  for (const [k, d] of Object.entries(all.days)) total += st.storageKey(k).length + bytes(d);
  const usage = focus.usage({window: {start: now, seconds: 9e9, videos: Array.from({length: 5000}, (_, i) => id(i)), pending: Object.fromEntries(Array.from({length: 500}, (_, i) => [id(i), 9]))},
    week: {start: now, seconds: 9e9}}, now);
  total += bytes(usage);
  assert.ok(Object.keys(all.days).length <= 366 * 5 + 8);
  assert.equal(usage.window.videos.length, focus.MAX_VIDEOS);
  assert.ok(total < 3 * 1024 * 1024, `worst case ${Math.round(total / 1024)} KB`);
  // An ordinary heavy user is two orders of magnitude below that.
  const typical = st.normalize(tenWeeks(now), now);
  const usual = Object.values(typical.days).reduce((n, d) => n + bytes(d), 0);
  assert.ok(usual < 64 * 1024, `typical ${Math.round(usual / 1024)} KB`);
});

test('a player frame is answered and its answer is passed to the top frame of the same tab', async () => {
  const sw = boot({data: {sync: {focusEnabled: true, focusWindowMinutes: 1, focusSessionMinutes: 0, focusWeeklyHours: 0}, local: {}}});
  const frame = {id: 'ext', tab: {id: 9}, frameId: 3}, top = {id: 'ext', tab: {id: 9}, frameId: 0};
  await sw.send({type: 'focus-tick', seconds: 30, id: 'live7734200'}, top);
  assert.equal(sw.relayed.length, 0, 'the top frame needs no relay');
  const r = await sw.send({type: 'focus-tick', seconds: 30, id: 'live7734200'}, frame); await sw.settle(5);
  assert.equal(r.block.kind, 'window');
  assert.equal(sw.relayed.length, 1);
  assert.equal(sw.relayed[0].tabId, 9); assert.equal(sw.relayed[0].frameId, 0);
  assert.equal(sw.relayed[0].msg.type, 'focus-frame'); assert.equal(sw.relayed[0].msg.id, 'live7734200'); assert.equal(sw.relayed[0].msg.state.block.kind, 'window');
  // The top page lifts the limit, or shows its overlay: every frame of the tab is asked to check again.
  await sw.send({type: 'focus-snooze', kind: 'window'}, top); await sw.settle(5);
  const all = r => [r.tabId, r.msg.type, r.frameId];
  assert.deepEqual(all(sw.relayed[1]), [9, 'focus-refresh', undefined], 'no frameId: every frame of the tab');
  await sw.send({type: 'focus-frames'}, top);
  assert.deepEqual(all(sw.relayed[2]), [9, 'focus-refresh', undefined]);
  assert.equal(await sw.send({type: 'focus-frames'}, {id: 'other', tab: {id: 9}}), undefined);
});

test('a tick of zero or junk seconds writes nothing', async () => {
  const sw = boot({data: {sync: {focusEnabled: true}, local: {}}});
  await sw.send({type: 'focus-check'}); sw.resetOps();
  for (const seconds of [0, -5, 'x', null]) await sw.send({type: 'focus-tick', seconds, id: 'BV1'});
  assert.equal(sw.ops.local.set, 0);
  assert.equal((await sw.send({type: 'focus-tick', seconds: 9999, id: 'BV1'})).window.seconds, 30, 'and a huge one is capped');
});

test('estimated days from the history list: added once, never over a measured day, and removable', async () => {
  const now = Date.now(), today = st.dayKey(now), d1 = st.addDays(today, -3), d2 = st.addDays(today, -400);
  const sw = boot({data: {sync: {}, local: {[st.storageKey(d1)]: {s: 900, n: 2}}}});
  const days = {[d1]: {s: 5000, n: 9, e: 1}, [d2]: {s: 3600, n: 4, e: 1, ids: ['x']}, [today]: {s: 60, n: 1, e: 1}, '1999-01-01': {s: 60, n: 1, e: 1}, junk: {s: 1}};
  const r = await sw.send({type: 'stats-import', days});
  assert.equal(r.ok, true);
  assert.equal(sw.data.local[st.storageKey(d1)].s, 900, 'a measured day is never replaced');
  assert.equal(sw.data.local[st.storageKey(d2)].s, 3600); assert.equal(sw.data.local[st.storageKey(d2)].e, 1); assert.equal(sw.data.local[st.storageKey(d2)].ids, undefined);
  assert.equal(sw.data.local[st.storageKey('1999-01-01')], undefined);
  assert.equal((await sw.send({type: 'stats-import', undo: true})).ok, true);
  assert.equal(sw.data.local[st.storageKey(d2)], undefined); assert.equal(sw.data.local[st.storageKey(d1)].s, 900);
});
