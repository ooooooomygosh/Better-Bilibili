/* 通用站点 (service worker side, loaded with importScripts).
 * One opt-in per site, shared by every third-party-site feature (通用视频加速 now, the 通用播放器
 * next to it). The sites are origins in chrome.storage.sync `universalSites`; per-site feature
 * switches are `universalSiteFlags[origin] = {accel, player}`. A site is registered as dynamic
 * content scripts from UNIVERSAL_SCRIPTS: other features add their own entries to that list
 * (globalThis.UNIVERSAL_SCRIPTS.push before the first reconcile, or edit it here).
 *   id      short name, part of the registration id
 *   js      files, relative to the extension root
 *   world   'MAIN' | 'ISOLATED'
 *   flag    optional: only registered while universalSiteFlags[origin][flag] !== false
 *   matchOriginAsFallback  optional: also in the site's about:srcdoc, blob: and data: frames (Chrome 119)
 * Needs the `scripting` permission (no install warning) and the host permission the viewer
 * grants for the site in the popup.
 */
(function () {
  'use strict';
  if (typeof chrome === 'undefined' || !chrome.scripting?.registerContentScripts) return;
  const core = (importScripts('universal-core.js'), globalThis.__BTR_UNIVERSAL_CORE__);
  const PREFIX = 'btr-u:';

  const UNIVERSAL_SCRIPTS = [
    {id: 'accel', js: ['src/universal-core.js', 'src/universal-stream-core.js', 'src/universal-goals.js', 'src/universal-readahead.js', 'src/universal-accel.js'], world: 'MAIN', allFrames: true, runAt: 'document_start', flag: 'accel'},
    {id: 'accel-bridge', js: ['src/universal-bridge.js'], world: 'ISOLATED', allFrames: true, runAt: 'document_start', flag: 'accel'}
  ];
  globalThis.UNIVERSAL_SCRIPTS = UNIVERSAL_SCRIPTS;

  async function load() {
    const s = await chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}});
    return {sites: core.normalizeSites(s.universalSites), flags: s.universalSiteFlags && typeof s.universalSiteFlags === 'object' ? s.universalSiteFlags : {}};
  }

  function wanted(sites, flags) {
    const out = new Map();
    for (const origin of sites) {
      const site = flags[origin] || {};
      for (const script of globalThis.UNIVERSAL_SCRIPTS) {
        if (script.flag && site[script.flag] === false) continue;
        out.set(`${PREFIX}${script.id}:${origin}`, {
          id: `${PREFIX}${script.id}:${origin}`, matches: [core.sitePattern(origin)], js: script.js, world: script.world || 'ISOLATED',
          allFrames: script.allFrames !== false, runAt: script.runAt || 'document_start', persistAcrossSessions: true,
          ...(script.matchOriginAsFallback ? {matchOriginAsFallback: true} : {})
        });
      }
    }
    return out;
  }

  let chain = Promise.resolve();
  // `refresh`: drop every registration and make them again (after an update, scripts may have changed).
  function reconcile(refresh) {
    chain = chain.then(async () => {
      const {sites, flags} = await load();
      const granted = [];
      for (const origin of sites) {
        try { if (await chrome.permissions.contains({origins: [core.sitePattern(origin)]})) granted.push(origin); } catch (_) {}
      }
      const want = wanted(granted, flags);
      const have = (await chrome.scripting.getRegisteredContentScripts()).filter(s => s.id.startsWith(PREFIX));
      const stale = have.filter(s => refresh || !want.has(s.id)).map(s => s.id);
      if (stale.length) await chrome.scripting.unregisterContentScripts({ids: stale});
      const present = new Set(have.map(s => s.id).filter(id => !stale.includes(id)));
      const add = [...want.values()].filter(s => !present.has(s.id));
      if (!add.length) return;
      try { await chrome.scripting.registerContentScripts(add); } catch (_) {
        // Chrome before 119 refuses the whole list over an option it does not know.
        await chrome.scripting.registerContentScripts(add.map(({matchOriginAsFallback, ...rest}) => rest));
      }
    }).catch(e => console.warn('BiliThrottle: universal sites', e));
    return chain;
  }

  async function setSite(origin, on, patch) {
    const site = core.siteOrigin(origin);
    if (!site) throw new Error('这个网站不能启用。');
    const s = await chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}});
    const sites = core.normalizeSites(s.universalSites).filter(o => o !== site);
    const flags = {...s.universalSiteFlags};
    if (on) {
      sites.push(site);
      flags[site] = {accel: true, player: true, ...flags[site], ...(patch || {})};
    } else delete flags[site];
    await chrome.storage.sync.set({universalSites: sites, universalSiteFlags: flags});
    await reconcile(false);
    return {sites};
  }

  chrome.runtime.onInstalled.addListener(() => reconcile(true));
  chrome.runtime.onStartup.addListener(() => reconcile(false));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && (changes.universalSites || changes.universalSiteFlags)) reconcile(false);
  });
  // A site whose access the viewer withdrew (browser's extension settings) leaves the list.
  chrome.permissions.onRemoved.addListener(async removed => {
    try {
      const gone = (removed.origins || []).map(p => p.replace(/\/\*$/, ''));
      const {sites, flags} = await load();
      const keep = sites.filter(o => !gone.some(g => g === core.sitePattern(o).replace(/\/\*$/, '')));
      if (keep.length !== sites.length) {
        const nextFlags = Object.fromEntries(Object.entries(flags).filter(([o]) => keep.includes(o)));
        await chrome.storage.sync.set({universalSites: keep, universalSiteFlags: nextFlags});
      }
    } catch (_) {}
    reconcile(false);
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === 'universal-stats' && sender.tab?.id != null && sender.id === chrome.runtime.id) {
      const key = `uaStats:${sender.tab.id}`;
      chrome.storage.session.get(key).then(r => chrome.storage.session.set({[key]: {...(r[key] || {}), [sender.frameId || 0]: message.stats}})).catch(() => {});
      return false;
    }
    if (sender.id !== chrome.runtime.id || !String(sender.url || '').startsWith(chrome.runtime.getURL('')) || message?.type !== 'universal-set') return false;
    setSite(message.origin, message.on === true, message.patch).then(r => reply({ok: true, ...r}), e => reply({ok: false, error: String(e?.message || e)}));
    return true;
  });
})();
