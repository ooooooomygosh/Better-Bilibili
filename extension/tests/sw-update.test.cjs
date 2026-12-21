'use strict';
// New-version notice: asked from GitHub at most once a day, only by an install that did not come from a store,
// only while `updateCheck` is on, and without anything that identifies the user.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {boot} = require('./sw-harness.cjs');
const API = 'https://api.github.com/repos/ooooooomygosh/Better-Bilibili/releases/latest';
const DAY = 86400000, HOUR = 3600000;

function github(release, status = 200) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({url: String(url), init});
    if (status === 0) throw new TypeError('Failed to fetch');
    return {ok: status >= 200 && status < 300, status, json: async () => (typeof release === 'function' ? release() : release)};
  };
  return {fetch, calls};
}
const release = (tag, more = {}) => ({tag_name: tag, html_url: `https://github.com/ooooooomygosh/Better-Bilibili/releases/tag/${tag}`, draft: false, prerelease: false,
  body: '## 2.9.1\r\n\r\n- **修复** 直播间在 iframe 里不计时\r\n- 观看周报按天存储，[详情](https://example.com/x)\r\n* <b>新增</b> 存到稍后再看\r\n- 第四条\r\n- 第五条', ...more});

test('a store install never asks GitHub', async () => {
  const gh = github(release('v9.9.9'));
  const sw = boot({fetch: gh.fetch, manifest: {version: '2.9.0', update_url: 'https://clients2.google.com/service/update2/crx'}});
  sw.startup(); sw.install();
  await sw.send({type: 'focus-check'});
  const forced = await sw.send({type: 'update-check'});
  const state = await sw.send({type: 'update-state'}); await sw.settle();
  assert.equal(gh.calls.length, 0);
  assert.deepEqual({...state}, {supported: false, enabled: true, current: '2.9.0', update: null, checkedAt: 0, failed: false});
  assert.equal(forced.supported, false);
  assert.equal(sw.data.local.updateCheckAt, undefined);
});

test('a zip install asks once a day, with no cookies, referrer or parameters, and stores what it found', async () => {
  let clock = new Date(2026, 11, 7, 9, 0).getTime();
  const gh = github(release('v2.9.1'));
  const sw = boot({now: () => clock, fetch: gh.fetch, manifest: {version: '2.9.0'}});
  const first = await sw.send({type: 'update-state'});
  assert.equal(first.update, null, 'update-state answers at once; the check runs behind it');
  await sw.settle();
  assert.equal(gh.calls.length, 1);
  assert.equal(gh.calls[0].url, API);
  const {signal, ...init} = gh.calls[0].init;
  assert.deepEqual(JSON.parse(JSON.stringify(init)), {credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', headers: {Accept: 'application/vnd.github+json'}});
  assert.ok(signal, 'the request has a timeout');
  assert.deepEqual(JSON.parse(JSON.stringify(sw.data.local.updateInfo)), {version: '2.9.1', url: 'https://github.com/ooooooomygosh/Better-Bilibili/releases/tag/v2.9.1',
    notes: '2.9.1 · 修复 直播间在 iframe 里不计时 · 观看周报按天存储，详情 · 新增 存到稍后再看', foundAt: clock});
  assert.equal(sw.data.local.updateCheckAt, clock);
  const state = await sw.send({type: 'update-state'});
  assert.equal(state.supported, true); assert.equal(state.current, '2.9.0'); assert.equal(state.update.version, '2.9.1'); assert.equal(state.checkedAt, clock); assert.equal(state.failed, false);
  // The rest of the day: page loads, ticks, browser restarts and new worker lives ask nobody.
  for (let i = 0; i < 20; i++) { clock += HOUR; await sw.send({type: 'focus-tick', seconds: 15, id: 'BV1'}); await sw.send({type: 'update-state'}); }
  const again = sw.restart(); again.startup(); await again.send({type: 'update-state'}); await again.settle();
  assert.equal(gh.calls.length, 1, 'one request in 20 hours');
  clock += 5 * HOUR; await again.send({type: 'focus-check'}); await again.settle();
  assert.equal(gh.calls.length, 2, 'the next one a day later');
});

test('updateCheck off: nothing is requested and nothing is offered', async () => {
  const gh = github(release('v2.9.1'));
  const sw = boot({fetch: gh.fetch, manifest: {version: '2.9.0'}, data: {sync: {updateCheck: false}, local: {updateInfo: {version: '2.9.1', url: 'x', notes: ''}}}});
  sw.startup(); await sw.send({type: 'update-check'});
  const state = await sw.send({type: 'update-state'}); await sw.settle();
  assert.equal(gh.calls.length, 0);
  assert.equal(state.enabled, false); assert.equal(state.update, null);
  // Switched back on: the next wake-up checks.
  await sw.chrome.storage.sync.set({updateCheck: true}); await sw.settle();
  await sw.send({type: 'update-check'});
  assert.equal(gh.calls.length, 1);
  assert.equal((await sw.send({type: 'update-state'})).update.version, '2.9.1');
});

test('nothing newer: no notice; an old notice goes away after updating', async () => {
  const gh = github(release('v2.9.0'));
  const sw = boot({fetch: gh.fetch, manifest: {version: '2.9.0'}, data: {sync: {}, local: {updateInfo: {version: '2.9.0', url: 'x', notes: 'old'}}}});
  const state = await sw.send({type: 'update-check'});
  assert.equal(gh.calls.length, 1); assert.equal(state.update, null);
  await sw.settle();
  assert.equal(sw.data.local.updateInfo, undefined);
  for (const tag of ['v2.8.9', 'nightly', '', null]) {
    const g = github(release(tag)), s = boot({fetch: g.fetch, manifest: {version: '2.9.0'}});
    assert.equal((await s.send({type: 'update-check'})).update, null, String(tag));
  }
  for (const more of [{draft: true}, {prerelease: true}]) {
    const g = github(release('v3.0.0', more)), s = boot({fetch: g.fetch, manifest: {version: '2.9.0'}});
    assert.equal((await s.send({type: 'update-check'})).update, null);
  }
  const ten = boot({fetch: github(release('v2.10.0')).fetch, manifest: {version: '2.9.3'}});
  assert.equal((await ten.send({type: 'update-check'})).update.version, '2.10.0', 'numbers, not strings');
});

test('what GitHub returns is treated as text: foreign links are replaced, notes are cut', async () => {
  const gh = github(release('v3.0.0', {html_url: 'https://evil.example/Better-Bilibili/releases', body: '<img src=x onerror=alert(1)>' + '很长'.repeat(400)}));
  const sw = boot({fetch: gh.fetch, manifest: {version: '2.9.0'}});
  const {update} = await sw.send({type: 'update-check'});
  assert.equal(update.url, 'https://github.com/ooooooomygosh/Better-Bilibili/releases/latest');
  assert.equal(update.notes.length, 240); assert.ok(!/[<>]/.test(update.notes));
});

test('offline or rate-limited: try again in an hour, not on every wake-up; the manual check has its own minimum gap', async () => {
  let clock = new Date(2026, 11, 7, 9, 0).getTime();
  for (const status of [0, 403, 500]) {
    const gh = github(release('v2.9.1'), status);
    const sw = boot({now: () => clock, fetch: gh.fetch, manifest: {version: '2.9.0'}, data: {sync: {}, local: {updateInfo: {version: '2.9.1', url: 'x', notes: 'kept'}}}});
    sw.startup(); await sw.settle();
    assert.equal(gh.calls.length, 1);
    const failed = await sw.send({type: 'update-state'});
    assert.equal(failed.update.notes, 'kept', 'a failed check does not erase what is known');
    assert.equal(failed.failed, true); assert.equal(failed.checkedAt, clock, 'the time of the attempt, as it happened');
    clock += 50 * 60000; await sw.send({type: 'focus-check'}); await sw.settle();
    assert.equal(gh.calls.length, 1, `status ${status}: still waiting`);
    clock += 11 * 60000; await sw.send({type: 'focus-check'}); await sw.settle();
    assert.equal(gh.calls.length, 2, `status ${status}: retried after an hour`);
  }
  const gh = github(release('v2.9.1')), sw = boot({now: () => clock, fetch: gh.fetch, manifest: {version: '2.9.0'}});
  await sw.send({type: 'update-check'}); await sw.send({type: 'update-check'}); await sw.send({type: 'update-check'});
  assert.equal(gh.calls.length, 1, 'pressing 检查更新 repeatedly is one request');
  clock += 61000; await sw.send({type: 'update-check'});
  assert.equal(gh.calls.length, 2);
});

test('检查更新 pressed while the start-up check is still out: it waits for that answer instead of reporting too early', async () => {
  const gh = github(release('v2.9.1'));
  const slow = async (url, init) => { await new Promise(r => setTimeout(r, 30)); return gh.fetch(url, init); };
  const sw = boot({fetch: slow, manifest: {version: '2.9.0'}});
  sw.startup();
  const state = await sw.send({type: 'update-check'});
  assert.equal(gh.calls.length, 1);
  assert.equal(state.update?.version, '2.9.1'); assert.equal(state.failed, false);
  const limited = github(release('v2.9.1'), 403), down = boot({fetch: async (u, i) => { await new Promise(r => setTimeout(r, 30)); return limited.fetch(u, i); }, manifest: {version: '2.9.0'}});
  down.startup();
  assert.equal((await down.send({type: 'update-check'})).failed, true);
  assert.equal(down.data.local.updateCheckFailed, true);
});

test('no new permission is needed for the check, and other extensions cannot ask', async () => {
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8'));
  assert.deepEqual(m.permissions, ['storage','alarms','system.memory','scripting','activeTab']);
  assert.equal(m.host_permissions, undefined);
  assert.ok(!m.update_url, 'the repository build is the zip build; the stores add update_url themselves');
  const sw = boot({fetch: github(release('v2.9.1')).fetch, manifest: {version: '2.9.0'}});
  assert.equal(await sw.send({type: 'update-state'}, {id: 'other'}), undefined);
});

test('a minor or major update leaves one 新东西 note; a patch update and a fresh install stay quiet', async () => {
  const note = async (manifest, details) => {
    const sw = boot({quiet: true, manifest});
    sw.install(details); await sw.settle();
    return sw.data.local.btrNews;
  };
  const n = await note({version: '3.5.0'}, {reason: 'update', previousVersion: '3.4.0'});
  assert.equal(n.v, '3.5');
  assert.ok(Math.abs(n.at - Date.now()) < 5000);
  assert.equal(n.shown, undefined, 'not shown yet: the next B 站 page shows it');
  assert.equal((await note({version: '4.0.0'}, {reason: 'update', previousVersion: '3.5.2'})).v, '4.0');
  assert.equal(await note({version: '3.5.1'}, {reason: 'update', previousVersion: '3.5.0'}), undefined);
  assert.equal(await note({version: '3.5.0'}, {reason: 'install'}), undefined);
  // The note's button opens the guide page through the worker.
  const opened = [];
  const sw = boot({quiet: true, manifest: {version: '3.5.0'}});
  sw.chrome.tabs.create = async o => { opened.push(o.url); };
  const r = await sw.send({type: 'flow-open-news'});
  assert.deepEqual(opened, ['ui/whatsnew.html']);
  assert.equal(r.ok, true);
  assert.equal(await sw.send({type: 'flow-open-news'}, {id: 'someone-else'}), undefined, 'only the extension itself');
});
