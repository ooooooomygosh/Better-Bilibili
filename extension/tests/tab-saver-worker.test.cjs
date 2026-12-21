'use strict';
// 标签页省内存 in the service worker: the alarm exists only while the feature is on, a sweep discards what the core
// picks, and nothing listens to tab events.
const {test} = require('node:test'), assert = require('node:assert/strict');
const {boot} = require('./sw-harness.cjs');
const MIN = 60000, NOW = 10_000_000_000;
const tab = (id, o = {}) => ({id, windowId: 1, active: false, pinned: false, audible: false, discarded: false, autoDiscardable: true, highlighted: false,
  status: 'complete', lastAccessed: NOW - 60 * MIN, url: `https://s${id}.test/`, ...o});

function rig(tabs, {mem = null} = {}) {
  const alarms = new Map(), discarded = [], session = {}, calls = {query: 0};
  const sw = boot({quiet: true});
  Object.assign(sw.chrome, {
    alarms: {onAlarm: sw.chrome.alarms.onAlarm, get: async n => alarms.get(n), create: async (n, i) => { alarms.set(n, i); }, clear: async n => alarms.delete(n)},
    system: {memory: {getInfo: async () => mem}},
    storage: {...sw.chrome.storage, session: {get: async d => ({...d, ...session}), set: async o => Object.assign(session, JSON.parse(JSON.stringify(o)))}},
    permissions: {contains: async () => false}
  });
  sw.chrome.tabs.query = async () => { calls.query++; return tabs.filter(t => !discarded.includes(t.id)); };
  sw.chrome.tabs.discard = async id => { discarded.push(id); return {id, discarded: true}; };
  return {sw, alarms, discarded, session, calls, fire: () => sw.fireAlarm({name: 'btr-tab-saver'})};
}

test('off by default: no alarm, a sweep does nothing', async () => {
  const r = rig([tab(1)]);
  assert.equal((await r.sw.ctx.__BTR_TAB_SAVER__.sweep({now: NOW})).slept, 0);
  assert.equal(r.alarms.size, 0); assert.deepEqual(r.discarded, []);
});

test('turning it on creates a one-minute alarm, turning it off removes it', async () => {
  const r = rig([]);
  await r.sw.chrome.storage.sync.set({tabSaver: {enabled: true}}); await r.sw.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(r.alarms.get('btr-tab-saver'))), {delayInMinutes: 1, periodInMinutes: 1});
  await r.sw.chrome.storage.sync.set({tabSaver: {enabled: false}}); await r.sw.settle();
  assert.equal(r.alarms.size, 0);
});

test('startup re-creates the alarm (alarms do not survive a browser restart)', async () => {
  const r = rig([]);
  r.sw.data.sync.tabSaver = {enabled: true};
  r.sw.startup(); await r.sw.settle();
  assert.equal(r.alarms.size, 1);
});

test('a sweep sleeps the idle tabs and spares the rest; the count is kept for the session', async () => {
  const r = rig([tab(1), tab(2, {pinned: true}), tab(3, {audible: true}), tab(4, {active: true}), tab(5, {lastAccessed: NOW - MIN}), tab(6, {url: 'https://keep.test/'}), tab(7)]);
  await r.sw.chrome.storage.sync.set({tabSaver: {enabled: true, idleMin: 30, whitelist: ['keep.test']}}); await r.sw.settle();
  const out = await r.sw.ctx.__BTR_TAB_SAVER__.sweep({now: NOW});
  assert.deepEqual(r.discarded.sort(), [1, 7]); assert.equal(out.slept, 2);
  assert.equal(r.session.tabSaverStats.total, 2);
});

test('the alarm runs a sweep; memory pressure adds recent-but-idle tabs, oldest first', async () => {
  const tabs = [tab(1, {lastAccessed: NOW - 5 * MIN}), tab(2, {lastAccessed: NOW - 9 * MIN}), tab(3, {lastAccessed: NOW - 1 * MIN})];
  const r = rig(tabs, {mem: {capacity: 100, availableCapacity: 3}});
  await r.sw.chrome.storage.sync.set({tabSaver: {enabled: true}}); await r.sw.settle();
  const realNow = Date.now; Date.now = () => NOW;
  try { r.fire(); await r.sw.settle(60); } finally { Date.now = realNow; }
  assert.deepEqual(r.discarded, [2, 1]);
});

test('sleep-now answers only extension pages, and only for the asked window', async () => {
  const r = rig([tab(1, {lastAccessed: NOW - MIN}), tab(2, {windowId: 2}), tab(3, {active: true})]);
  assert.equal(await r.sw.send({type: 'tab-saver-sleep-now', windowId: 1}, {id: 'ext', tab: {id: 9}}), undefined, 'a content script cannot trigger it');
  assert.equal(await r.sw.send({type: 'tab-saver-sleep-now', windowId: 1}, {id: 'other'}), undefined);
  const a = await r.sw.send({type: 'tab-saver-sleep-now', windowId: 1}, {id: 'ext'});
  assert.deepEqual(JSON.parse(JSON.stringify(a)), {ok: true, slept: 1}); assert.deepEqual(r.discarded, [1]);
});

test('no tab event is listened to', () => {
  const r = rig([]);
  assert.equal(r.sw.ops.tabsOnUpdated, 0);
  assert.equal(r.sw.chrome.tabs.onActivated, undefined);
});

test('a refused discard (tab closed meanwhile) does not stop the rest', async () => {
  const r = rig([tab(1), tab(2)]);
  let n = 0; r.sw.chrome.tabs.discard = async id => { if (n++ === 0) throw new Error('No tab'); r.discarded.push(id); return {id, discarded: true}; };
  await r.sw.chrome.storage.sync.set({tabSaver: {enabled: true}}); await r.sw.settle();
  assert.equal((await r.sw.ctx.__BTR_TAB_SAVER__.sweep({now: NOW})).slept, 1);
});
