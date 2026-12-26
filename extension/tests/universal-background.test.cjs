'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

// The service worker's two files for other sites, in the order service-worker.js loads them.
async function register({chromeKnows, initial, site = 'https://video.example.com', flags = {accel: true, player: true}, messages, allowed = () => true}) {
  const registered = [], installed = [], heard = [], ran = [];
  const ev = () => ({addListener() {}}), store = initial || {sites: [site], flags: {[site]: flags}};
  const get = async defaults => ({...defaults, universalSites: store.sites, universalSiteFlags: store.flags});
  const chrome = {
    runtime: {id: 'x', onInstalled: {addListener: f => installed.push(f)}, onStartup: ev(), onMessage: {addListener: f => heard.push(f)}, getURL: p => `chrome-extension://x/${p}`},
    storage: {sync: {get, set: async o => { if (o.universalSites) store.sites = o.universalSites; if (o.universalSiteFlags) store.flags = o.universalSiteFlags; }}, session: {get: async () => ({}), set: async () => {}}, onChanged: ev()},
    permissions: {contains: async ({origins}) => origins.every(allowed), onAdded: ev(), onRemoved: ev()}, tabs: {onRemoved: ev(), query: async () => [{id: 5}, {id: 6, discarded: true}]},
    scripting: {
      executeScript: async o => { ran.push(o); },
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
  if (messages) { registered.length = 0; for (const m of messages) await new Promise(r => heard.some(f => f(m, {id: 'x', url: 'chrome-extension://x/ui/popup.html'}, r) === true) || r()); }
  return Object.assign(registered, {ran, store});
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

const ids = list => list.map(s => s.id.split(':')[1]).sort();
test('X switched on in 3.6.0 has access to x.com alone: no save button until the rest is granted', async () => {
  const x = {chromeKnows: true, site: 'https://x.com', flags: {accel: true, player: false}};
  assert.deepEqual(ids(await register({...x, allowed: o => o === 'https://x.com/*'})), ['accel', 'accel-bridge']);
  assert.deepEqual(ids(await register(x)), ['accel', 'accel-bridge', 'x-hook', 'x-save']);
});
test('X gets the save button and nothing else; its scripts wait for each other', async () => {
  const list = await register({chromeKnows: true, site: 'https://news.example.com', messages: [{type: 'universal-set', origin: 'https://news.example.com', on: false}, {type: 'universal-set', origin: 'https://x.com', on: true}]});
  assert.deepEqual(ids(list), ['x-hook', 'x-save']);
  assert.deepEqual({...list.store.flags['https://x.com']}, {accel: false, player: false, save: true});
  const [hook, save] = ['x-hook', 'x-save'].map(n => list.find(s => s.id.includes(`:${n}:`)));
  assert.equal(hook.world, 'MAIN'); assert.equal(hook.runAt, 'document_start');
  assert.equal(save.runAt, 'document_end', 'the same file in both worlds must not share a stage'); assert.equal(save.allFrames, false);
});
test('dark pages and page tools are registered only where they were asked for', async () => {
  assert.deepEqual(ids(await register({chromeKnows: true, flags: {accel: false, player: false}})), []);
  assert.deepEqual(ids(await register({chromeKnows: true, flags: {accel: false, player: false, dark: 'auto'}})), ['web-dark']);
  assert.deepEqual(ids(await register({chromeKnows: true, flags: {accel: false, player: false, dark: 'off', copy: true}})), ['web-tools']);
  assert.deepEqual(ids(await register({chromeKnows: true, flags: {accel: false, player: false, links: true}})), ['web-links', 'web-tools']);
});
test('switching a page tool on reaches the pages already open; the player waits for a reload', async () => {
  const site = 'https://news.example.com', list = await register({chromeKnows: true, site: 'https://a.example.com', messages: [{type: 'universal-set', origin: site, on: true, patch: {dark: 'on'}}]});
  assert.ok(list.ran.length > 0 && list.ran.every(r => r.target.tabId === 5 && r.files.includes('src/web-dark.js')));
});

test('a large collection of sites drops redundant defaults and preserves individual feature choices', async () => {
  const sites = Array.from({length: 199}, (_, i) => 'https://video' + i + '.example.com');
  const flags = Object.fromEntries(sites.slice(0, 130).map(site => [site, {accel:true, player:true}]));
  flags[sites[1]].player = false;
  flags[sites[2]].dark = 'auto';
  flags[sites[3]].readerButton = false;
  flags[sites[4]].reader = true;
  flags[sites[5]].copy = true;
  assert.ok(JSON.stringify(flags).length > 7200 && JSON.stringify(flags).length < 8192);
  const list = await register({chromeKnows: true, initial:{sites, flags}, allowed: () => false,
    messages: [{type:'universal-set', origin:'https://x.com', on:true, patch:{save:false, player:true}}]});
  assert.equal(list.store.sites.length, 200);
  assert.ok(JSON.stringify(list.store.flags).length < 500);
  assert.equal(list.store.flags[sites[1]].player, false);
  assert.equal(list.store.flags[sites[2]].dark, 'auto');
  assert.equal(list.store.flags[sites[3]].readerButton, false);
  assert.equal(list.store.flags[sites[4]].reader, true);
  assert.equal(list.store.flags[sites[5]].copy, true);
  assert.deepEqual({...list.store.flags['https://x.com']}, {save:false, player:true, accel:false});
});
