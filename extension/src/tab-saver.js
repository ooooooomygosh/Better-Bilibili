/* 标签页省内存 — service-worker side. Loaded by service-worker.js with one importScripts line; rules live in tab-saver-core.js.
 *
 * No tab event is listened to. A one-minute alarm exists only while the feature is on; each alarm reads the tab list
 * once, asks the core which tabs may sleep and calls chrome.tabs.discard on them. With the feature off nothing runs.
 */
(() => {
  'use strict';
  const core = globalThis.__BTR_TAB_SAVER_CORE__;
  const ALARM = 'btr-tab-saver';
  const KEY = 'tabSaver';
  let running = null;

  const load = async () => core.normalize((await chrome.storage.sync.get({[KEY]: {}}))[KEY]);

  async function syncAlarm() {
    const s = await load();
    const has = await chrome.alarms.get(ALARM);
    if (!s.enabled) { if (has) await chrome.alarms.clear(ALARM); return s; }
    if (!has) await chrome.alarms.create(ALARM, {delayInMinutes: 1, periodInMinutes: 1});
    return s;
  }

  // Only used on Chrome older than 121, where tabs have no lastAccessed; kept in storage.session so a worker restart
  // does not make every tab look brand new.
  async function trackedMap(tabs, now) {
    if (tabs.every(t => Number.isFinite(t.lastAccessed) && t.lastAccessed > 0)) return {};
    const old = (await chrome.storage.session.get({tabSaverSeen: {}})).tabSaverSeen;
    const next = core.noteActive(tabs, old, now);
    await chrome.storage.session.set({tabSaverSeen: next});
    return next;
  }

  async function holdsUnsavedInput(id) {
    try {
      const [r] = await chrome.scripting.executeScript({target: {tabId: id}, func: core.pageHasUnsavedInput});
      return r?.result !== false;     // unreadable page → keep it awake
    } catch (_) { return true; }
  }

  async function sleep(ids, guard) {
    let n = 0;
    for (const id of ids) {
      if (guard && await holdsUnsavedInput(id)) continue;
      try { const t = await chrome.tabs.discard(id); if (t?.discarded) n++; } catch (_) { /* closed or refused meanwhile */ }
    }
    return n;
  }
  const mayGuard = async s => s.guardForms && !!chrome.scripting && await chrome.permissions.contains({permissions: ['scripting'], origins: ['https://*/*']}).catch(() => false);

  async function memory() { try { return await chrome.system.memory.getInfo(); } catch (_) { return null; } }

  async function record(n) {
    if (!n) return;
    const cur = (await chrome.storage.session.get({tabSaverStats: {total: 0}})).tabSaverStats;
    await chrome.storage.session.set({tabSaverStats: {total: (cur.total || 0) + n, last: n, at: Date.now()}});
  }

  // opts.now / opts.memory exist for the browser test; the alarm calls sweep() bare.
  function sweep(opts = {}) {
    if (running) return running;
    running = (async () => {
      const s = await load();
      if (!s.enabled) return {slept: 0, ids: []};
      const now = opts.now || Date.now();
      const tabs = await chrome.tabs.query({});
      const p = core.plan({tabs, now, settings: s, memory: opts.memory || (s.pressure ? await memory() : null), tracked: await trackedMap(tabs, now)});
      const slept = await sleep(p.ids, await mayGuard(s));
      await record(slept);
      return {slept, ids: p.ids, pressured: p.pressured};
    })().finally(() => { running = null; });
    return running;
  }

  async function sleepOthers(windowId) {
    const s = await load();
    const tabs = await chrome.tabs.query({});
    const ids = core.sleepOthers({tabs, windowId, settings: s, tracked: await trackedMap(tabs, Date.now()), now: Date.now()});
    const slept = await sleep(ids, await mayGuard(s));
    await record(slept);
    return slept;
  }

  chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) sweep().catch(e => console.warn('BiliThrottle: tab saver sweep failed', e)); });
  chrome.runtime.onInstalled.addListener(() => syncAlarm().catch(() => {}));
  chrome.runtime.onStartup.addListener(() => syncAlarm().catch(() => {}));
  chrome.storage.sync.onChanged.addListener(changes => { if (changes[KEY]) syncAlarm().catch(() => {}); });
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab || message?.type !== 'tab-saver-sleep-now') return false;
    sleepOthers(Number.isInteger(message.windowId) ? message.windowId : null).then(n => sendResponse({ok: true, slept: n}), e => sendResponse({ok: false, error: String(e?.message || e)}));
    return true;
  });

  globalThis.__BTR_TAB_SAVER__ = {sweep, sleepOthers, syncAlarm, load};
})();
