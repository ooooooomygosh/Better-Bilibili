'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

// The service worker's two files for other sites, in the order service-worker.js loads them.
async function register({chromeKnows}) {
  const registered = [], installed = [];
  const ev = () => ({addListener() {}});
  const get = async defaults => ({...defaults, universalSites: ['https://video.example.com'], universalSiteFlags: {'https://video.example.com': {accel: true, player: true}}});
  const chrome = {
    runtime: {id: 'x', onInstalled: {addListener: f => installed.push(f)}, onStartup: ev(), onMessage: ev(), getURL: p => `chrome-extension://x/${p}`},
    storage: {sync: {get, set: async () => {}}, session: {get: async () => ({}), set: async () => {}}, onChanged: ev()},
    permissions: {contains: async () => true, onAdded: ev(), onRemoved: ev()}, tabs: {onRemoved: ev()},
    scripting: {
      getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {},
      registerContentScripts: async list => {
        if (!chromeKnows && list.some(s => 'matchOriginAsFallback' in s)) throw new TypeError("Unexpected property: 'matchOriginAsFallback'.");
        registered.push(...list);
      }
    }
  };
  const ctx = {chrome, console: {...console, warn() {}}, URL, AbortSignal, importScripts: f => vm.runInContext(read(f), ctx)};
  ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ['universal-background.js', 'vp-background.js']) vm.runInContext(read(f), ctx, {filename: f});
  for (const f of installed) await f();
  return registered;
}

test('the player also reaches srcdoc and blob frames of an enabled site', async () => {
  const list = await register({chromeKnows: true});
  assert.deepEqual(list.map(s => s.id.split(':')[1]).sort(), ['accel', 'accel-bridge', 'player']);
  assert.equal(list.find(s => s.id.startsWith('btr-u:player:')).matchOriginAsFallback, true);
  assert.ok(list.filter(s => !s.id.startsWith('btr-u:player:')).every(s => !('matchOriginAsFallback' in s)));
});
test('Chrome before 119 does not know that option: the site is registered without it', async () => {
  const list = await register({chromeKnows: false});
  assert.deepEqual(list.map(s => s.id.split(':')[1]).sort(), ['accel', 'accel-bridge', 'player']);
});
