"use strict";
importScripts('ai-background.js');

importScripts("focus-core.js", "lock-core.js", "stats-core.js");
importScripts("filter-core.js");
importScripts('commands-background.js');
importScripts('tab-saver-core.js', 'tab-saver.js');
importScripts('universal-background.js');
importScripts('vp-background.js');
importScripts('web-core.js', 'web-background.js');
importScripts('save-core.js', 'save-background.js');
importScripts('reader-core.js', 'reader-background.js');

// One writer for rule edits made from feed cards, the panel and settings.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  const filters = globalThis.__BTR_FILTER_CORE__;
  if (message?.type === 'filter-preview') filters.quickLists(chrome.storage).then(reply, () => reply(null));
  else if (message?.type === 'filter-edit') filters.change(chrome.storage, message.op).then(reply);
  else return false;
  return true;
});

const BADGE_COLOR = "#fb7299";

function setThreadBadge(tabId, enabled, activeThreads) {
  if (!Number.isInteger(tabId)) return Promise.resolve();
  const count = Math.max(0, Math.min(512, Math.trunc(Number(activeThreads) || 0)));
  const text = enabled ? String(count) : "";
  return Promise.all([
    chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR }),
    chrome.action.setBadgeText({ tabId, text })
  ]).catch((error) => console.error("无法更新线程徽标", error));
}

async function prepareExtension(reason) {
  const defaults = {liveEnabled: false, episodeEnabled: true, mode:"auto", smartPolicy:true, strategy:"auto", memoryBudgetMB:64, maxAutoThreads:32};
  const s = await chrome.storage.sync.get([...Object.keys(defaults), 'flowHomeSchema', 'homeTheme',
    'homeHideCarousel', 'homeHideBanner', 'homeHideAds', 'homeInfinite', 'homeModeChosen']);
  // The old "海外访问" proxy section was removed in 2.3.0 (Chrome never allowed `proxy` as an
  // optional permission, so it could not be granted); drop its saved address, if any.
  chrome.storage.local.remove("flowProxy").catch(() => {});
  // One-time schema migration: preserve playback settings, remove the old forced theme.
  if (s.flowHomeSchema !== 2) {
    await chrome.storage.sync.set({flowHomeSchema:2,homeTheme:["native","oled"].includes(s.homeTheme)?s.homeTheme:"native",
      homeHideCarousel:s.homeHideCarousel !== false,homeHideBanner:s.homeHideBanner === true,homeHideAds:s.homeHideAds !== false});
  }
  // 2.5.0: the homepage has two separate modes. Someone already on 无限下滑 has made that choice;
  // "不想看此 UP 主" from the feed menu (kept locally until now) joins the synced uploader block list.
  if (s.homeInfinite === true && s.homeModeChosen === undefined) await chrome.storage.sync.set({homeModeChosen: true});
  try {
    const {flowHiddenUps} = await chrome.storage.local.get("flowHiddenUps");
    if (Array.isArray(flowHiddenUps) && flowHiddenUps.length) {
      // The block lists may be split over several sync keys; filter-core reads and writes them whole.
      const filt = globalThis.__BTR_FILTER_CORE__;
      const filterUps = flowHiddenUps.map(mid => String(mid).replace(/\D/g, '')).filter(Boolean).map(mid => 'uid:' + mid);
      const saved = await filt.change(chrome.storage, {action: 'import', data: {filterUps}});
      if (saved?.ok !== false) await chrome.storage.local.remove("flowHiddenUps");
    }
  } catch (_) {}
  const missing = Object.fromEntries(Object.entries(defaults).filter(([k]) => !(k in s)));
  if (Object.keys(missing).length) await chrome.storage.sync.set(missing);
}

// A failed migration must not surface as an unhandled rejection; it runs again on the next startup.
const prepareSafely = ({reason} = {}) => prepareExtension(reason).catch(e => console.warn("BiliThrottle: prepare failed", e));
chrome.runtime.onInstalled.addListener(prepareSafely);
// New users get a short tour of what the extension does and where its switches live.
chrome.runtime.onInstalled.addListener(({reason, previousVersion}) => {
  if (reason === "install") chrome.tabs.create({url: chrome.runtime.getURL("ui/welcome.html")}).catch(() => {});
  // An update to a new minor version leaves a note: the next B 站 page shows it once (slate-entry.js), and
  // ui/whatsnew.html marks it read. Patch updates stay quiet.
  if (reason === "update") {
    const minor = v => String(v || "").split(".").slice(0, 2).join(".");
    const now = minor(chrome.runtime.getManifest().version);
    if (previousVersion && minor(previousVersion) !== now) chrome.storage.local.set({btrNews: {v: now, at: Date.now()}}).catch(() => {});
  }
});
chrome.runtime.onStartup.addListener(prepareSafely);

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === "setThreadBadge") setThreadBadge(sender.tab?.id, message.enabled === true, message.activeThreads);
  return false;
});

// No tabs.onUpdated listener: Chrome clears a tab's own badge text on every reload and cross-document
// navigation by itself (checked in Chrome 14x), and without the "tabs" permission that event would wake this
// worker for every page load in every tab of the browser.

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id === chrome.runtime.id && message?.type === 'flow-open-options') {
    const hash = typeof message.hash === "string" && /^[a-z-]{1,20}$/.test(message.hash) ? message.hash : "";
    openExtensionPage("ui/options.html", hash).then(sendResponse, e => sendResponse({ok: false, error: String(e?.message || e)}));
    return true;
  }
  if (sender.id === chrome.runtime.id && message?.type === 'flow-open-report') {
    const requested = typeof message.week === 'string' ? message.week : '', now = Date.now();
    const week = stats.weekKey(requested) === requested && requested <= stats.dayKey(now) && requested >= stats.oldestDay(now) ? requested : '';
    openExtensionPage("ui/report.html", week).then(sendResponse, e => sendResponse({ok: false, error: String(e?.message || e)}));
    return true;
  }
  if (sender.id === chrome.runtime.id && message?.type === 'flow-open-news') {
    openExtensionPage("ui/whatsnew.html", "").then(sendResponse, e => sendResponse({ok: false, error: String(e?.message || e)}));
    return true;
  }
  if (sender.id === chrome.runtime.id && message?.type === 'flow-open-welcome') {
    openExtensionPage("ui/welcome.html", "guide").then(sendResponse, e => sendResponse({ok: false, error: String(e?.message || e)}));
    return true;
  }
  return false;
});

/** Focus an already open copy of one of our pages, else open a new tab. Always answers, so the
 * caller can retry when a just-woken service worker dropped the first request. No "tabs" permission needed. */
async function openExtensionPage(path, hash) {
  const base = chrome.runtime.getURL(path), url = hash ? `${base}#${hash}` : base;
  try {
    const open = (await chrome.runtime.getContexts?.({contextTypes: ["TAB"]}) || [])
      .find(c => c.tabId >= 0 && c.documentUrl && c.documentUrl.split("#")[0] === base);
    if (open) {
      await chrome.tabs.update(open.tabId, hash ? {active: true, url} : {active: true});
      if (open.windowId >= 0) await chrome.windows.update(open.windowId, {focused: true}).catch(() => {});
      return {ok: true, reused: true};
    }
  } catch (_) { /* fall through to a new tab */ }
  try { await chrome.tabs.create({url}); return {ok: true}; }
  catch (e) {
    if (path === "ui/options.html") { await chrome.runtime.openOptionsPage(); return {ok: true, fallback: true}; }
    throw e;
  }
}

// Focus mode: the service worker is the only writer of today's usage, so several B 站 tabs
// cannot overwrite each other's counts. Requests are applied strictly one after another.
// The same queue also owns the self-discipline lock, so a settings change, a guard revert and a
// usage tick can never interleave.
const focus = self.__BTR_FOCUS_CORE__;
const lockCore = self.__BTR_LOCK_CORE__;
const stats = self.__BTR_STATS_CORE__;
let focusChain = Promise.resolve();
function serial(job) {
  const run = focusChain.then(job);
  focusChain = run.catch(() => {});
  return run;
}

/* ---------- settings (storage.sync): read once, kept until one of them changes ---------- */
const SYNC_DEFAULTS = {...focus.defaults, ...stats.defaults, updateCheck: true};
const SYNC_KEYS = Object.keys(SYNC_DEFAULTS);
let syncCache = null, syncGen = 0;
function dropSync() { syncCache = null; syncGen++; }
async function syncSettings() {
  if (syncCache) return syncCache;
  const gen = syncGen, raw = await chrome.storage.sync.get(SYNC_DEFAULTS);
  if (gen === syncGen) syncCache = raw; // A change that arrived while reading wins; the next call reads again.
  return raw;
}
async function syncSet(changes) {
  try { await chrome.storage.sync.set(changes); } finally { dropSync(); }
}

/* ---------- local state: one read per worker life ----------
 * This worker is the only writer of focusLock, focusUsage, the watch statistics and updateInfo. It reads them once,
 * works from memory and still writes every change before it answers, so nothing is lost when Chrome stops it.
 * There is deliberately no storage.local.onChanged listener: other scripts' local writes (首页历史, AI 缓存 …)
 * must neither wake this worker nor ship their old and new values here. */
let mem = null;
const FIXED_KEYS = ['focusLock', 'focusUsage', stats.META_KEY, stats.LEGACY_KEY, 'updateInfo', 'updateCheckAt', 'updateCheckFailed'];
// A flush just after midnight still belongs partly to yesterday, so two days can be live.
const liveDays = now => [...new Set([stats.dayKey(now - stats.MAX_TICK * 1000), stats.dayKey(now)])];

/** Call inside serial() only. */
async function local(now = Date.now()) {
  if (!mem) {
    const days = liveDays(now), got = await chrome.storage.local.get([...FIXED_KEYS, ...days.map(stats.storageKey)]);
    const m = {lock: lockCore.normalize(got.focusLock), usage: got.focusUsage, meta: stats.meta(got[stats.META_KEY]), days: {}, loaded: new Set(days),
      updateInfo: cleanUpdate(got.updateInfo), updateCheckAt: Number(got.updateCheckAt) || 0, updateFailed: got.updateCheckFailed === true, dirty: new Set(), saveError: false};
    for (const k of days) if (got[stats.storageKey(k)]) m.days[k] = got[stats.storageKey(k)];
    if (got[stats.LEGACY_KEY]) await migrateStats(m, got[stats.LEGACY_KEY], now);
    // After the user installed the new version, the old notice has nothing left to say.
    if (m.updateInfo && !newerVersion(m.updateInfo.version, manifest().version)) { m.updateInfo = null; chrome.storage.local.remove('updateInfo').catch(() => {}); }
    mem = m;
  }
  const m = mem, need = liveDays(now), missing = need.filter(k => !m.loaded.has(k));
  if (missing.length) {
    const got = await chrome.storage.local.get(missing.map(stats.storageKey));
    for (const k of missing) { m.loaded.add(k); if (got[stats.storageKey(k)]) m.days[k] = got[stats.storageKey(k)]; }
  }
  for (const k of [...m.loaded]) if (!need.includes(k) && !m.dirty.has(stats.storageKey(k))) { m.loaded.delete(k); delete m.days[k]; }
  return m;
}

/** Write what changed, in one call. A failed write keeps the change in memory (the quota goes on counting) and
 * is retried with the next one; `saveError` tells the pages. */
async function persist(m) {
  if (!m.dirty.size) return;
  const patch = {};
  for (const key of m.dirty) {
    const v = key === 'focusUsage' ? m.usage : key === stats.META_KEY ? m.meta : m.days[key.slice(stats.DAY_PREFIX.length)];
    if (v !== undefined) patch[key] = v;
  }
  try { await chrome.storage.local.set(patch); m.dirty.clear(); m.saveError = false; }
  catch (e) { if (!m.saveError) console.warn("BiliThrottle: 用量没能写入存储，先记在内存里", e); m.saveError = true; }
}

async function readLock() { return (await local()).lock; }
// Lock first, then sync: the guard below compares sync with lock.approved, so the order keeps
// our own writes from looking like a bypass.
async function writeLock(lock, syncChanges) {
  const m = await local();
  if (lock) await chrome.storage.local.set({focusLock: lock});
  else await chrome.storage.local.remove("focusLock");
  m.lock = lock || null;
  if (syncChanges && Object.keys(syncChanges).length) await syncSet(syncChanges);
}
// Apply pending changes whose cool-down has passed. Runs on every tick/check, so no alarm of its own is needed (the alarm in tab-saver.js exists only for 标签页省内存).
async function settleLock(now) {
  const lock = await readLock();
  if (!lock) return null;
  const r = lockCore.settle(lock, now);
  if (!r.changed) return lock;
  await writeLock(r.lock, r.lock ? r.applied : null);
  return r.lock;
}
// While locked, the approved values are what counts, whatever sync storage says.
async function effectiveSettings(lock) {
  const sync = await syncSettings();
  return focus.settings(lock ? {...sync, ...lock.approved} : sync);
}

// `change` may return null to leave the quota untouched (a tick while only the weekly report is on).
// `played` ({seconds, up}) is real playback for the 观看记录, recorded in the same queue.
function focusRun(change, id, played) {
  return serial(async () => {
    const now = Date.now(), m = await local(now);
    let lock = m.lock, lockUnsaved = false;
    // A due change that cannot be saved simply stays pending: stricter, never looser.
    try { lock = await settleLock(now); } catch (e) { lockUnsaved = true; console.warn("BiliThrottle: 自律锁没能写入存储", e); }
    const sync = await syncSettings(), s = focus.settings(lock ? {...sync, ...lock.approved} : sync);
    const inBreak = s.focusEnabled && focus.usage(m.usage, now).breakUntil > now;
    const changed = change ? change(m.usage, now, s) : null;
    const next = changed || focus.usage(m.usage, now, s);
    if (changed) { m.usage = next; m.dirty.add("focusUsage"); }
    const result = focus.evaluate(next, now, s, id), st = stats.settings(sync);
    recordStats(m, st, now, played && !inBreak ? played : null, id, s.focusEnabled ? result.block : null);
    await persist(m);
    if (played && st.statsEnabled) await tidyStats(m, now);
    return {...result, enabled: s.focusEnabled, strict: s.focusStrict,
      locked: !!lock, lockHasPassword: lockCore.hasPassword(lock), saveError: m.saveError || lockUnsaved};
  });
}

// 观看记录: local per-day totals, changed only here (inside the serial queue), whether or not the quota is on.
// The change lands in memory; persist() writes the one or two day keys it touched.
function recordStats(m, s, now, played, id, block) {
  const tag = stats.brakeTag(block), braked = !!tag && m.meta.brake !== tag;
  if (!s.statsEnabled || (!played && !braked)) return;
  let st = {v: 1, days: m.days, brake: m.meta.brake, noticed: m.meta.noticed};
  const touched = new Set();
  if (played) { st = stats.tick(st, now, played.seconds, id, played.up); touched.add(stats.dayKey(now)).add(stats.dayKey(now - played.seconds * 1000)); }
  if (braked) { st = stats.brake(st, now, tag); touched.add(stats.dayKey(now)); m.meta = {...m.meta, brake: st.brake}; m.dirty.add(stats.META_KEY); }
  m.days = st.days;
  for (const k of touched) if (st.days[k]) { m.loaded.add(k); m.dirty.add(stats.storageKey(k)); }
}
// Once a day: finished days drop their per-video lists, days past the ten detailed weeks keep their top uploaders
// only, and days older than five years are removed.
async function tidyStats(m, now) {
  const today = stats.dayKey(now);
  if (m.meta.tidy === today || stats.dayKey(now - stats.MAX_TICK * 1000) !== today) return;
  try {
    const keys = stats.recentDays(now).filter(k => k !== today), items = await chrome.storage.local.get(keys.map(stats.storageKey)), patch = {}, detail = stats.detailFrom(now);
    for (const k of keys) {
      const d = items[stats.storageKey(k)], old = k < detail;
      if (d && (d.ids || d.p || old && Object.keys(d.up || {}).length > stats.OLD_UPS)) patch[stats.storageKey(k)] = stats.compactDay(d, old);
    }
    const stale = stats.staleKeys(m.meta.tidy, now).map(stats.storageKey);
    if (stale.length) await chrome.storage.local.remove(stale);
    const meta = {...m.meta, tidy: today};
    await chrome.storage.local.set({...patch, [stats.META_KEY]: meta});
    m.meta = meta;
  } catch (e) { console.warn("BiliThrottle: 观看统计整理失败，明天再试", e); }
}
// 2.9.0: the single `watchStats` blob becomes one key per day. A day that already has its own key keeps whichever
// copy holds more seconds, so an interrupted run can be repeated without losing anything.
async function migrateStats(m, legacy, now) {
  const st = stats.normalize(legacy, now), names = Object.keys(st.days);
  try {
    const have = names.length ? await chrome.storage.local.get(names.map(stats.storageKey)) : {}, patch = {};
    for (const k of names) {
      const cur = have[stats.storageKey(k)];
      if (cur && Number(cur.s) >= st.days[k].s) continue;
      patch[stats.storageKey(k)] = st.days[k];
      if (m.loaded.has(k)) m.days[k] = st.days[k];
    }
    m.meta = {...m.meta, brake: m.meta.brake || st.brake, noticed: [m.meta.noticed, st.noticed].sort().pop()};
    await chrome.storage.local.set({...patch, [stats.META_KEY]: m.meta});
    await chrome.storage.local.remove(stats.LEGACY_KEY);
  } catch (e) { m.saveError = true; console.warn("BiliThrottle: 观看统计迁移失败，下次启动再试", e); }
}
async function statsNotice() {
  const now = Date.now(), m = await local(now), s = stats.settings(await syncSettings());
  if (!s.statsEnabled || !s.statsWeeklyNotice) return {show: false};
  const wk = stats.weekKey(now);
  if (m.meta.noticed === wk) return {show: false}; // The usual case: answered from memory.
  const last = stats.addDays(wk, -7), names = stats.weekDays(last), items = await chrome.storage.local.get(names.map(stats.storageKey)), days = {};
  for (const k of names) if (items[stats.storageKey(k)]) days[k] = items[stats.storageKey(k)];
  const w = stats.week({days}, last);
  m.meta = {...m.meta, noticed: wk}; m.dirty.add(stats.META_KEY); // Marked first, so only one tab shows it.
  await persist(m);
  return w.seconds >= 60 ? {show: true, seconds: w.seconds, total: stats.fmt(w.seconds), week: last, range: stats.range(last)} : {show: false};
}
// 补上以前的记录: days the records page estimated from the reader's B 站 history. A day that was measured is never
// touched; importing again replaces the earlier estimate. `undo` takes every estimated day out.
async function statsImport(days, undo) {
  const now = Date.now(), m = await local(now), today = stats.dayKey(now);
  const clean = undo ? {} : stats.normalize({days}, now).days;
  const all = undo ? (chrome.storage.local.getKeys ? await chrome.storage.local.getKeys() : Object.keys(await chrome.storage.local.get(null))).filter(k => k.startsWith(stats.DAY_PREFIX)) : Object.keys(clean).map(stats.storageKey);
  const have = await chrome.storage.local.get(all), patch = {}, drop = [], detail = stats.detailFrom(now);
  for (const key of all) {
    const k = key.slice(stats.DAY_PREFIX.length), old = have[key];
    if (k === today || m.loaded.has(k) && m.days[k]?.s && !m.days[k].e) continue;
    if (undo) { if (old?.e) drop.push(key); continue; }
    if (clean[k].s && (!old || !Number(old.s) || old.e)) patch[key] = {...stats.compactDay(clean[k], k < detail), e: 1};
  }
  if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  if (drop.length) await chrome.storage.local.remove(drop);
  for (const key of [...Object.keys(patch), ...drop]) { const k = key.slice(stats.DAY_PREFIX.length); m.loaded.delete(k); delete m.days[k]; }
  return {ok: true, days: undo ? drop.length : Object.keys(patch).length};
}
async function statsClear() {
  const now = Date.now(), m = await local(now);
  // "清空" means every day ever recorded, also ones a wrong clock put outside the kept years: list the keys.
  const all = chrome.storage.local.getKeys ? await chrome.storage.local.getKeys() : Object.keys(await chrome.storage.local.get(null));
  await chrome.storage.local.remove([stats.LEGACY_KEY, stats.META_KEY, ...all.filter((k) => k.startsWith(stats.DAY_PREFIX))]);
  m.meta = stats.meta(null); m.days = {}; m.loaded = new Set(liveDays(now));
  for (const key of [...m.dirty]) if (key !== "focusUsage") m.dirty.delete(key);
  return {ok: true};
}

// Settings requests from the popup, options page, welcome page and quick panel.
async function focusSet(changes, password) {
  const now = Date.now();
  const clean = {};
  const norm = focus.settings({...focus.defaults, ...changes});
  for (const k of lockCore.KEYS) if (changes && k in changes) clean[k] = norm[k];
  let lock = await settleLock(now);
  if (!lock) { await syncSet(clean); return {applied: clean, deferred: {}, lock: lockCore.view(null)}; }
  let authorized = false;
  if (password) {
    const v = await lockCore.verify(lock, password, now);
    lock = v.lock;
    if (!v.ok) { await writeLock(lock); return {error: v.error, lock: lockCore.view(lock, now)}; }
    authorized = true;
  }
  const r = lockCore.request(lock, clean, now, authorized);
  await writeLock(r.lock, {...r.lock.approved});
  return {applied: r.applied, deferred: r.deferred, lock: lockCore.view(r.lock, now)};
}

async function lockAction(message) {
  const now = Date.now();
  let lock = await settleLock(now);
  const auth = async () => {
    if (!message.password) return false;
    const v = await lockCore.verify(lock, message.password, now);
    lock = v.lock;
    if (!v.ok) { await writeLock(lock); throw new Error(v.error); }
    return true;
  };
  switch (message.type) {
    case "lock-state": return lockCore.view(lock, now);
    case "lock-create": {
      if (lock) throw new Error("自律锁已经开启。");
      const pw = typeof message.newPassword === "string" ? message.newPassword : "";
      if (pw && pw.length < 4) throw new Error("密码至少 4 位。");
      const current = await effectiveSettings(null);
      const approved = {...current, focusEnabled: true};
      lock = await lockCore.create(approved, {password: pw, cooldownHours: message.cooldownHours}, now);
      await writeLock(lock, {focusEnabled: true});
      return lockCore.view(lock, now);
    }
    case "lock-cooldown": {
      if (!lock) throw new Error("自律锁未开启。");
      const authorized = await auth();
      const r = lockCore.setCooldown(lock, message.cooldownHours, now, authorized);
      await writeLock(r.lock);
      return {...lockCore.view(r.lock, now), deferredAt: r.deferredAt};
    }
    case "lock-password": {
      if (!lock) throw new Error("自律锁未开启。");
      const pw = typeof message.newPassword === "string" ? message.newPassword : "";
      if (pw && pw.length < 4) throw new Error("密码至少 4 位。");
      // Adding a password where there was none only makes the lock stricter.
      if (lockCore.hasPassword(lock) && !(await auth())) throw new Error("修改密码需要输入当前密码；忘记密码时只能等冷却期解除自律锁。");
      if (!pw && lockCore.hasPassword(lock)) throw new Error("不能直接删除密码；可以解除自律锁后重新开启。");
      lock = await lockCore.setPassword(lock, pw);
      await writeLock(lock);
      return lockCore.view(lock, now);
    }
    case "lock-remove": {
      if (!lock) return lockCore.view(null);
      const authorized = await auth();
      const r = lockCore.remove(lock, now, authorized);
      await writeLock(r.lock);
      return {...lockCore.view(r.lock, now), deferredAt: r.deferredAt};
    }
    case "lock-cancel": {
      if (!lock) return lockCore.view(null);
      lock = lockCore.cancel(lock, typeof message.key === "string" ? message.key : null);
      await writeLock(lock);
      return lockCore.view(lock, now);
    }
  }
  throw new Error("unknown");
}

// Guard: any write that loosens limits while locked (an old UI, a stale tab, another device's sync,
// a hand-edited storage call from an extension page) is reverted and queued behind the cool-down.
// Listening on the sync area only: local writes never reach this worker.
chrome.storage.sync.onChanged.addListener((changes) => {
  if (!SYNC_KEYS.some((k) => k in changes)) return;
  dropSync();
  if (!lockCore.KEYS.some((k) => changes[k])) return;
  serial(async () => {
    const now = Date.now();
    const lock = await settleLock(now);
    if (!lock) return;
    const sync = focus.settings(await syncSettings());
    const candidate = {};
    for (const k of lockCore.KEYS) if (sync[k] !== lock.approved[k]) candidate[k] = sync[k];
    if (!Object.keys(candidate).length) return;
    const r = lockCore.request(lock, candidate, now, false);
    await writeLock(r.lock, {...r.lock.approved});
  }).catch((e) => console.error("自律锁校验失败", e));
});

// 活动直播间 keep the player in an iframe: that frame meters and pauses, the top page owns the overlay.
// Every answer to a frame is passed on to the top frame of the same tab.
function relayToTop(sender, id, state) {
  if (!sender.frameId || !Number.isInteger(sender.tab?.id)) return;
  chrome.tabs.sendMessage(sender.tab.id, {type: "focus-frame", id, state}, {frameId: 0}).catch(() => {});
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || typeof message?.type !== "string") return false;
  const fail = (error) => reply({error: String(error?.message || error)});
  if (message.type.startsWith("lock-")) {
    serial(() => lockAction(message)).then(reply, fail);
    return true;
  }
  if (message.type === "focus-set") {
    const changes = message.changes && typeof message.changes === "object" ? message.changes : {};
    serial(() => focusSet(changes, typeof message.password === "string" ? message.password : "")).then(reply, fail);
    return true;
  }
  if (message.type === "stats-notice" || message.type === "stats-clear" || message.type === "stats-import") {
    serial(() => message.type === "stats-clear" ? statsClear() : message.type === "stats-import" ? statsImport(message.days, message.undo === true) : statsNotice()).then(reply, fail);
    return true;
  }
  if (message.type === "update-state" || message.type === "update-check") {
    // update-state answers at once (a due check runs behind it); update-check waits for GitHub.
    const checked = message.type === "update-check" ? checkUpdate(true) : (checkUpdate(false), Promise.resolve());
    checked.then(() => serial(async () => updateView(await local()))).then(reply, fail);
    return true;
  }
  if (!message.type.startsWith("focus-")) return false;
  const id = typeof message.id === "string" ? message.id.slice(0, 120) : null;
  let job;
  if (message.type === "focus-tick") {
    const seconds = Math.max(0, Math.min(focus.MAX_TICK, Math.round(Number(message.seconds) || 0)));
    const up = message.up && typeof message.up === "object" ? {mid: String(message.up.mid ?? "").slice(0, 24), name: String(message.up.name ?? "").slice(0, 60)} : null;
    // The quota only meters while it is on; the weekly report records either way (if statsEnabled).
    job = seconds ? focusRun((u, now, s) => s.focusEnabled ? focus.tick(u, now, s, seconds, id) : null, id, {seconds, up}) : focusRun(null, id);
  }
  else if (message.type === "focus-check") job = focusRun(null, id);
  else if (message.type === "focus-snooze") job = snooze(message, id).then((res) => {
    // Frames that paused themselves must hear that the limit moved.
    if (!res?.error && Number.isInteger(sender.tab?.id)) chrome.tabs.sendMessage(sender.tab.id, {type: "focus-refresh"}).catch(() => {});
    return res;
  });
  else if (message.type === "focus-close-tab" && Number.isInteger(sender.tab?.id)) { chrome.tabs.remove(sender.tab.id).catch(() => {}); return false; }
  // The top page put its overlay up: tell the player frames of that tab to ask again, so they pause now.
  else if (message.type === "focus-frames" && Number.isInteger(sender.tab?.id)) { chrome.tabs.sendMessage(sender.tab.id, {type: "focus-refresh"}).catch(() => {}); return false; }
  else return false;
  job.then((res) => { reply(res); relayToTop(sender, id, res); }, fail);
  checkUpdate(false); // The worker is awake anyway; this is a timestamp comparison except once a day.
  return true;
});

// "Watch 5 more minutes" loosens the limit, so a lock asks for the password (no cool-down makes
// sense for a snooze). Without a password on the lock, snoozing is off while locked.
async function snooze(message, id) {
  const gate = await serial(async () => {
    const now = Date.now(), lock = await settleLock(now);
    if (!lock) return null;
    if (!lockCore.hasPassword(lock)) return "自律锁开启中，不能再看。";
    const v = await lockCore.verify(lock, message.password, now);
    await writeLock(v.lock);
    return v.ok ? null : v.error;
  });
  if (gate) return {error: gate};
  return focusRun((u, now, s) => focus.snooze(u, now, s, message.kind), id);
}

/* ---------- new-version notice for installs from a zip ----------
 * The stores update their own installs, so a store build (its manifest carries update_url) never asks anyone.
 * A sideloaded build asks GitHub's public releases API at most once a day: no cookies, no referrer and no
 * parameters, so nothing about the user or their viewing leaves the browser. `updateCheck` (sync) turns it off. */
const RELEASE_API = "https://api.github.com/repos/ooooooomygosh/Better-Bilibili/releases/latest";
const RELEASE_PAGE = "https://github.com/ooooooomygosh/Better-Bilibili/releases";
const DAY_MS = 86400000, UPDATE_RETRY_MS = 3600000, UPDATE_MANUAL_GAP_MS = 60000;
function manifest() { try { return chrome.runtime.getManifest() || {}; } catch (_) { return {}; } }
const sideloaded = () => !manifest().update_url;
const versionText = (v) => (/\d+(?:\.\d+){1,3}/.exec(String(v ?? "")) || [""])[0];
function newerVersion(a, b) {
  const x = versionText(a).split(".").map(Number), y = versionText(b).split(".").map(Number);
  if (!versionText(a) || !versionText(b)) return false;
  for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
function cleanUpdate(raw) {
  const version = versionText(raw?.version);
  if (!version) return null;
  const url = typeof raw.url === "string" && raw.url.startsWith(RELEASE_PAGE + "/") ? raw.url.slice(0, 200) : RELEASE_PAGE + "/latest";
  return {version, url, notes: typeof raw.notes === "string" ? raw.notes.slice(0, 240) : "", foundAt: Number(raw.foundAt) || 0};
}
/** The first lines of a release body as one plain sentence: no markdown, links or HTML. */
function releaseNotes(body) {
  return String(body ?? "").replace(/\r/g, "").split("\n")
    .map((l) => l.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]*>/g, "").replace(/^[\s#>*+-]+/, "").replace(/[*_`]/g, "").trim())
    .filter(Boolean).slice(0, 4).join(" · ").slice(0, 240);
}
async function updateView(m) {
  const s = await syncSettings(), enabled = s.updateCheck !== false, current = versionText(manifest().version);
  const update = sideloaded() && enabled && m.updateInfo && newerVersion(m.updateInfo.version, current) ? m.updateInfo : null;
  return {supported: sideloaded(), enabled, current, update, checkedAt: m.updateCheckAt, failed: m.updateFailed};
}
let updateLookAt = 0, updateJob = null;
/** Resolves when the check (if one was due) has finished. A check already on its way is joined, not repeated. */
function checkUpdate(force) {
  const now = Date.now();
  if (updateJob) return updateJob;
  if (!sideloaded() || typeof fetch !== "function" || (!force && now < updateLookAt)) return Promise.resolve();
  updateLookAt = now + 10 * 60000;
  return updateJob = lookForUpdate(force, now).finally(() => { updateJob = null; });
}
async function lookForUpdate(force, now) {
  try {
    const due = await serial(async () => {
      const m = await local(now), s = await syncSettings(), age = now - m.updateCheckAt;
      // A failed check (offline, rate limit) is repeated after an hour instead of a day.
      if (s.updateCheck === false || (age >= 0 && age < (force ? UPDATE_MANUAL_GAP_MS : m.updateFailed ? UPDATE_RETRY_MS : DAY_MS))) return false;
      m.updateCheckAt = now; // Claimed before the request goes out, so parallel wake-ups ask once.
      await chrome.storage.local.set({updateCheckAt: now});
      return true;
    });
    if (!due) return;
    let found = null, ok = false;
    try {
      const r = await fetch(RELEASE_API, {credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
        headers: {Accept: "application/vnd.github+json"}, signal: AbortSignal.timeout(15000)});
      if (r.ok) {
        const j = await r.json(); ok = true;
        if (j && !j.draft && !j.prerelease) found = cleanUpdate({version: j.tag_name, url: j.html_url, notes: releaseNotes(j.body), foundAt: now});
      }
    } catch (_) { /* offline or rate-limited */ }
    await serial(async () => {
      const m = await local(now);
      if (!ok) { m.updateFailed = true; await chrome.storage.local.set({updateCheckFailed: true}); return; }
      if (m.updateFailed) { m.updateFailed = false; await chrome.storage.local.remove("updateCheckFailed"); }
      const next = found && newerVersion(found.version, manifest().version) ? found : null;
      if (next && (m.updateInfo?.version !== next.version || m.updateInfo.notes !== next.notes || m.updateInfo.url !== next.url)) {
        m.updateInfo = next; await chrome.storage.local.set({updateInfo: next});
      } else if (!next && m.updateInfo) { m.updateInfo = null; await chrome.storage.local.remove("updateInfo"); }
    });
  } catch (e) { console.warn("BiliThrottle: 检查新版本失败", e); }
}

// Browser start and install / update: settle the lock, move old statistics over, look for a new version.
function wakeUp() {
  serial(() => settleLock(Date.now())).catch(() => {});
  checkUpdate(false);
}
chrome.runtime.onStartup.addListener(wakeUp);
chrome.runtime.onInstalled.addListener(wakeUp);
