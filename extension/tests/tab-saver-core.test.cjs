'use strict';
// 标签页省内存 rules: who may sleep, when, and in what order under memory pressure.
const {test} = require('node:test'), assert = require('node:assert/strict');
const c = require('../src/tab-saver-core.js');
const MIN = 60000, NOW = 10_000_000_000;
const tab = (id, o = {}) => ({id, windowId: 1, active: false, pinned: false, audible: false, discarded: false, autoDiscardable: true, highlighted: false,
  status: 'complete', lastAccessed: NOW - 40 * MIN, url: `https://site${id}.test/`, ...o});
const on = (o = {}) => ({enabled: true, idleMin: 30, pressure: true, pressurePct: 12, ...o});

test('normalize: off by default, idle choices only, whitelist cleaned and deduplicated', () => {
  const d = c.normalize(undefined);
  assert.equal(d.enabled, false); assert.equal(d.idleMin, 30); assert.equal(d.guardForms, false); assert.deepEqual(d.whitelist, []);
  assert.equal(c.normalize({idleMin: 7}).idleMin, 30);
  assert.equal(c.normalize({idleMin: 120}).idleMin, 120);
  assert.equal(c.normalize({pressurePct: 99}).pressurePct, 40);
  assert.deepEqual(c.normalize({whitelist: ['https://WWW.Example.com/a?b', 'example.com', '', 'a b', 5]}).whitelist, ['example.com', '5']);
});

test('only the allowed idle times are choices', () => assert.deepEqual([...c.IDLE_CHOICES], [15, 30, 60, 120]));

test('nothing sleeps while the feature is off', () => {
  assert.deepEqual(c.plan({tabs: [tab(1)], now: NOW, settings: {enabled: false}, memory: null}).ids, []);
});

test('an idle tab sleeps once it has been left alone long enough, not before', () => {
  const t = [tab(1, {lastAccessed: NOW - 29 * MIN}), tab(2, {lastAccessed: NOW - 30 * MIN}), tab(3, {lastAccessed: NOW - 31 * MIN})];
  assert.deepEqual(c.plan({tabs: t, now: NOW, settings: on(), memory: null}).ids, [3, 2]);
  assert.deepEqual(c.plan({tabs: t, now: NOW, settings: on({idleMin: 15}), memory: null}).ids, [3, 2, 1]);
  assert.deepEqual(c.plan({tabs: t, now: NOW, settings: on({idleMin: 60}), memory: null}).ids, []);
});

test('never: the active tab (of any window), pinned, audible, selected, protected, loading, already asleep', () => {
  const t = [tab(1, {active: true}), tab(2, {active: true, windowId: 2}), tab(3, {pinned: true}), tab(4, {audible: true}), tab(5, {highlighted: true}),
    tab(6, {autoDiscardable: false}), tab(7, {status: 'loading'}), tab(8, {discarded: true}), tab(9)];
  assert.deepEqual(c.plan({tabs: t, now: NOW, settings: on(), memory: null}).ids, [9]);
});

test('browser-internal and extension pages stay awake when addresses are visible', () => {
  const t = [tab(1, {url: 'chrome://settings/'}), tab(2, {url: 'edge://flags/'}), tab(3, {url: 'chrome-extension://abc/ui/options.html'}), tab(4, {url: 'about:blank'}),
    tab(5, {url: 'view-source:https://a.test/'}), tab(6, {url: 'http://127.0.0.1:8000/'}), tab(7, {url: 'file:///tmp/a.html'})];
  assert.deepEqual(c.plan({tabs: t, now: NOW, settings: on(), memory: null}).ids.sort(), [6, 7]);
});

test('whitelist: the host and its subdomains, www ignored; a lookalike host is not covered', () => {
  const t = [tab(1, {url: 'https://www.keep.test/a'}), tab(2, {url: 'https://docs.keep.test/'}), tab(3, {url: 'https://notkeep.test/'}), tab(4, {url: 'https://keep.test.evil.com/'})];
  assert.deepEqual(c.plan({tabs: t, now: NOW, settings: on({whitelist: ['keep.test']}), memory: null}).ids.sort(), [3, 4]);
});

test('a whitelist that cannot be checked (no addresses) sleeps nothing instead of guessing', () => {
  const t = [tab(1, {url: undefined}), tab(2, {url: undefined})];
  assert.deepEqual(c.plan({tabs: t, now: NOW, settings: on({whitelist: ['keep.test']}), memory: null}).ids, []);
  assert.deepEqual(c.plan({tabs: t, now: NOW, settings: on(), memory: null}).ids.sort(), [1, 2], 'without a whitelist the core works with no addresses at all');
});

test('lastAccessed missing (Chrome < 121): the tracked time stands in; unknown time never sleeps automatically', () => {
  const t = [tab(1, {lastAccessed: undefined}), tab(2, {lastAccessed: undefined})];
  assert.deepEqual(c.plan({tabs: t, now: NOW, settings: on(), memory: null, tracked: {1: NOW - 45 * MIN}}).ids, [1]);
  const seen = c.noteActive([tab(1, {active: true}), tab(2)], {1: 5, 2: 7, 99: 1}, NOW);
  assert.deepEqual(seen, {1: NOW, 2: 7});
  assert.deepEqual(c.noteActive([tab(3)], {}, NOW), {3: NOW}, 'first sight counts as now');
});

test('memory pressure: below the threshold, idle ≥ 3 min, oldest first, three at a time, on top of the idle rule', () => {
  const t = [tab(1, {lastAccessed: NOW - 10 * MIN}), tab(2, {lastAccessed: NOW - 5 * MIN}), tab(3, {lastAccessed: NOW - 2 * MIN}), tab(4, {lastAccessed: NOW - 20 * MIN}),
    tab(5, {lastAccessed: NOW - 90 * MIN}), tab(6, {lastAccessed: NOW - 8 * MIN}), tab(7, {lastAccessed: NOW - 12 * MIN})];
  const low = {capacity: 16e9, availableCapacity: 1e9}, fine = {capacity: 16e9, availableCapacity: 8e9};
  const calm = c.plan({tabs: t, now: NOW, settings: on(), memory: fine});
  assert.deepEqual(calm.ids, [5]); assert.equal(calm.pressured, false);
  const hot = c.plan({tabs: t, now: NOW, settings: on(), memory: low});
  assert.equal(hot.pressured, true);
  assert.deepEqual(hot.idle, [5]);
  assert.deepEqual(hot.pressure, [4, 7, 1], 'oldest first, at most three, tab 3 (2 min) untouched');
  assert.deepEqual(c.plan({tabs: t, now: NOW, settings: on({pressure: false}), memory: low}).ids, [5]);
  assert.equal(c.underPressure({capacity: 100, availableCapacity: 12}, 12), false, 'exactly at the threshold is not below');
  assert.equal(c.underPressure({capacity: 100, availableCapacity: 11}, 12), true);
  assert.equal(c.underPressure(null, 12), false); assert.equal(c.underPressure({capacity: 0, availableCapacity: 0}, 12), false);
});

test('pressure never touches the protected tabs either', () => {
  const t = [tab(1, {pinned: true}), tab(2, {audible: true}), tab(3, {active: true}), tab(4, {url: 'https://keep.test/'}), tab(5, {lastAccessed: NOW - 4 * MIN})];
  const p = c.plan({tabs: t, now: NOW, settings: on({whitelist: ['keep.test']}), memory: {capacity: 100, availableCapacity: 1}});
  assert.deepEqual(p.ids, [5]);
});

test('a sweep is capped', () => {
  const t = Array.from({length: 60}, (_, i) => tab(i + 1, {lastAccessed: NOW - (100 + i) * MIN}));
  assert.equal(c.plan({tabs: t, now: NOW, settings: on(), memory: null}).ids.length, c.SWEEP_CAP);
});

test('现在让其他标签页休眠: one window, no idle time needed, same protections', () => {
  const t = [tab(1, {lastAccessed: NOW - MIN}), tab(2, {active: true}), tab(3, {pinned: true}), tab(4, {windowId: 2}), tab(5, {audible: true}), tab(6, {url: 'https://keep.test/'}),
    tab(7, {lastAccessed: undefined})];
  assert.deepEqual(c.sleepOthers({tabs: t, windowId: 1, settings: on({enabled: false, whitelist: ['keep.test']}), now: NOW}).sort(), [1, 7]);
  assert.deepEqual(c.sleepOthers({tabs: t, windowId: 2, settings: on(), now: NOW}), [4]);
});

test('这个网站永不休眠: add and remove, no duplicates', () => {
  let s = c.addHost(on(), 'https://www.Example.com/path');
  assert.deepEqual(s.whitelist, ['example.com']);
  assert.deepEqual(c.addHost(s, 'example.com').whitelist, ['example.com']);
  assert.deepEqual(c.removeHost(s, 'example.com').whitelist, []);
  assert.equal(c.hostOf('chrome://settings'), ''); assert.equal(c.hostOf('https://www.a.test/x'), 'a.test'); assert.equal(c.hostOf('nonsense'), '');
});

test('pageHasUnsavedInput: typed text, ticked boxes, picked options and rich text count; untouched fields do not', () => {
  const mk = list => ({querySelectorAll: () => list});
  const run = list => { globalThis.document = mk(list); try { return c.pageHasUnsavedInput(); } finally { delete globalThis.document; } };
  assert.equal(run([{tagName: 'INPUT', type: 'text', value: 'abc', defaultValue: ''}]), true);
  assert.equal(run([{tagName: 'INPUT', type: 'text', value: '', defaultValue: ''}]), false);
  assert.equal(run([{tagName: 'INPUT', type: 'checkbox', checked: true, defaultChecked: false}]), true);
  assert.equal(run([{tagName: 'INPUT', type: 'hidden', value: 'x', defaultValue: ''}]), false);
  assert.equal(run([{tagName: 'TEXTAREA', value: 'hi', defaultValue: ''}]), true);
  assert.equal(run([{tagName: 'SELECT', options: [{selected: true, defaultSelected: false}]}]), true);
  assert.equal(run([{tagName: 'DIV', textContent: ' \n '}]), false);
  assert.equal(run([{tagName: 'DIV', textContent: 'draft'}]), true);
});
