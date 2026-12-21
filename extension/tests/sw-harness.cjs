'use strict';
// Boots src/service-worker.js in a vm with chrome.* mocked. Shared by the sw-*.test.cjs and stats tests.
// The storage mock behaves like Chrome where it matters here: values are JSON copies, a set() that changes
// nothing fires no event, events are delivered asynchronously and per area (plus the generic storage.onChanged),
// and every call is counted so tests can assert how much the worker reads and writes.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const SRC = path.join(__dirname, '../src');
const copy = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** boot({data, fetch, manifest, now}) -> {data, send, settle, restart, chrome, ops, relayed, resetOps, failLocalSet} */
function boot(opts = {}) {
  const data = opts.data || {sync: {}, local: {}};
  const ops = {sync: {get: 0, set: 0, remove: 0, bytes: 0}, local: {get: 0, set: 0, remove: 0, bytes: 0, keys: []}, tabsOnUpdated: 0};
  const generic = [], perArea = {sync: [], local: []}, messages = [], relayed = [], started = [], installed = [], alarmed = [];
  const fail = {localSet: null};
  const fire = (name, ch) => {
    if (!Object.keys(ch).length) return;
    setTimeout(() => { perArea[name].forEach(f => f(ch)); generic.forEach(f => f(ch, name)); }, 0);
  };
  const area = name => ({
    async get(keys) {
      ops[name].get++;
      const all = copy(data[name]);
      if (keys == null) return all;
      if (typeof keys === 'string') return keys in all ? {[keys]: all[keys]} : {};
      if (Array.isArray(keys)) return Object.fromEntries(keys.filter(k => k in all).map(k => [k, all[k]]));
      return {...keys, ...Object.fromEntries(Object.keys(keys).filter(k => k in all).map(k => [k, all[k]]))};
    },
    async set(obj) {
      ops[name].set++;
      if (name === 'local') {
        if (fail.localSet) throw new Error(typeof fail.localSet === 'string' ? fail.localSet : 'QUOTA_BYTES quota exceeded');
        ops.local.keys.push(...Object.keys(obj));
      }
      if (opts.slow) await new Promise(r => setTimeout(r, Math.random() * 3));
      const ch = {};
      for (const [k, v] of Object.entries(obj)) {
        ops[name].bytes += k.length + JSON.stringify(v).length;
        if (same(data[name][k], v)) continue;
        ch[k] = {oldValue: data[name][k], newValue: copy(v)}; data[name][k] = copy(v);
      }
      fire(name, ch);
    },
    async remove(keys) {
      ops[name].remove++;
      const ch = {};
      for (const k of [].concat(keys)) if (k in data[name]) { ch[k] = {oldValue: data[name][k]}; delete data[name][k]; }
      fire(name, ch);
    },
    onChanged: {addListener: f => perArea[name].push(f)}
  });
  const ev = list => ({addListener: f => list && list.push(f)});
  const chrome = {
    storage: {sync: area('sync'), local: area('local'), onChanged: {addListener: f => generic.push(f)}},
    runtime: {id: 'ext', onInstalled: ev(installed), onStartup: ev(started), onMessage: {addListener: f => messages.push(f)}, getURL: p => p, openOptionsPage() {},
      getContexts: async () => [], getManifest: () => opts.manifest || {version: '2.9.0'}},
    alarms: {onAlarm: {addListener: f => alarmed.push(f)}, get: async () => undefined, create: async () => {}, clear: async () => true},
    action: {onClicked: ev(), setBadgeBackgroundColor: async () => {}, setBadgeText: async () => {}},
    tabs: {onUpdated: {addListener() { ops.tabsOnUpdated++; }},
      create: async () => {}, remove: async () => {}, sendMessage: async (tabId, msg, o) => { relayed.push({tabId, msg: copy(msg), frameId: o?.frameId}); }}
  };
  const now = opts.now;
  const FakeDate = now ? class extends Date { constructor(...a) { super(...(a.length ? a : [now()])); } static now() { return now(); } } : Date;
  const ctx = {chrome, console: opts.quiet ? {log() {}, warn() {}, error() {}} : console, crypto: globalThis.crypto, TextEncoder, btoa, atob, setTimeout, clearTimeout,
    structuredClone, Promise, Date: FakeDate, AbortSignal, URL};
  if (opts.fetch) ctx.fetch = opts.fetch;
  ctx.self = ctx; ctx.globalThis = ctx;
  ctx.importScripts = (...files) => files.forEach(f => vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, {filename: f}));
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, 'service-worker.js'), 'utf8'), ctx, {filename: 'service-worker.js'});
  const send = (msg, sender = {id: 'ext'}) => new Promise(resolve => {
    for (const f of messages) if (f(msg, sender, resolve) === true) return;
    resolve(undefined);
  });
  const settle = (ms = 30) => new Promise(r => setTimeout(r, ms));
  const resetOps = () => { for (const a of ['sync', 'local']) for (const k of Object.keys(ops[a])) ops[a][k] = Array.isArray(ops[a][k]) ? [] : 0; };
  // The worker must be reachable through the area events alone; the generic one would deliver every local write.
  const listeners = () => ({generic: generic.length, sync: perArea.sync.length, local: perArea.local.length});
  return {data, send, settle, fireAlarm: a => alarmed.forEach(f => f(a)), chrome, ops, relayed, resetOps, listeners, ctx,
    failLocalSet(v = true) { fail.localSet = v; },
    startup() { started.forEach(f => f()); }, install(details = {reason: 'update'}) { installed.forEach(f => f(details)); },
    /** A new worker over the same storage, as after Chrome stopped the idle one. */
    restart(more = {}) { return boot({...opts, ...more, data}); }};
}

module.exports = {boot, SRC};
