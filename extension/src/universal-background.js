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
 *   when    optional: (flags of the site, origin) → registered or not, for what has to be asked for
 *   full    optional: only with access to every address the site needs (core.sitePatterns), not just the page's own
 *   live    optional: also run in the site's open pages the moment it is switched on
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
    {id: 'accel-bridge', js: ['src/universal-bridge.js'], world: 'ISOLATED', allFrames: true, runAt: 'document_start', flag: 'accel'},
    // 保存 on X. save-x-core.js runs in both worlds, and Chrome runs a file once per frame and run_at: hence document_end.
    {id: 'x-hook', js: ['src/save-x-core.js', 'src/save-x-hook.js'], world: 'MAIN', allFrames: false, runAt: 'document_start', flag: 'save', full: true, when: (_f, origin) => core.isX(origin)},
    {id: 'x-save', js: ['src/save-core.js', 'src/save-client.js', 'src/save-x-core.js', 'src/save-x.js'], world: 'ISOLATED', allFrames: false, runAt: 'document_end', flag: 'save', full: true, when: (_f, origin) => core.isX(origin)},
    // 网页深色 and 网页小工具: off until asked for.
    {id: 'web-dark', js: ['src/web-core.js', 'src/vendor-darkreader.js', 'src/web-dark.js'], world: 'ISOLATED', allFrames: true, runAt: 'document_start', matchOriginAsFallback: true, live: true, when: f => f.dark === 'on' || f.dark === 'auto'},
    {id: 'web-tools', js: ['src/web-core.js', 'src/web-tools.js'], world: 'ISOLATED', allFrames: true, runAt: 'document_start', matchOriginAsFallback: true, live: true, when: f => f.copy === true || f.links === true},
    {id: 'web-links', js: ['src/web-core.js', 'src/web-tools-main.js'], world: 'MAIN', allFrames: true, runAt: 'document_end', live: true, when: f => f.links === true}
  ];
  globalThis.UNIVERSAL_SCRIPTS = UNIVERSAL_SCRIPTS;

  async function load() {
    const s = await chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}});
    return {sites: core.normalizeSites(s.universalSites), flags: s.universalSiteFlags && typeof s.universalSiteFlags === 'object' ? s.universalSiteFlags : {}};
  }

  function wanted(sites, flags, full) {
    const out = new Map();
    for (const origin of sites) {
      const site = flags[origin] || {};
      for (const script of globalThis.UNIVERSAL_SCRIPTS) {
        if (script.flag && site[script.flag] === false || script.when && !script.when(site, origin) || script.full && !full.has(origin)) continue;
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
      const granted = [], full = new Set(), may = origins => chrome.permissions.contains({origins}).catch(() => false);
      for (const origin of sites) {
        if (await may([core.sitePattern(origin)])) granted.push(origin);
        if (await may(core.sitePatterns(origin))) full.add(origin);
      }
      const want = wanted(granted, flags, full);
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
      // After an update, what was running stays as it is; a site switched on in that moment still starts at once.
      await runNow(add.filter(s => !stale.includes(s.id)));
    }).catch(e => console.warn('BiliThrottle: universal sites', e));
    return chain;
  }

  /** What was just switched on and can start in the middle of a page, in the pages already open. */
  async function runNow(added) {
    for (const s of added) {
      const script = globalThis.UNIVERSAL_SCRIPTS.find(x => s.id.startsWith(`${PREFIX}${x.id}:`));
      if (!script?.live) continue;
      for (const tab of await chrome.tabs.query({url: s.matches}).catch(() => [])) {
        if (!tab.discarded) chrome.scripting.executeScript({target: {tabId: tab.id, allFrames: s.allFrames}, files: s.js, world: s.world, injectImmediately: true}).catch(() => {});
      }
    }
  }

  async function setSite(origin, on, patch) {
    const site = core.siteOrigin(origin);
    if (!site) throw new Error('这个网站不能启用。');
    const s = await chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}});
    const sites = core.normalizeSites(s.universalSites).filter(o => o !== site);
    const flags = {...s.universalSiteFlags};
    if (on) {
      sites.push(site);
      flags[site] = {...core.siteDefaults(site), ...flags[site], ...(patch || {})};
    } else delete flags[site];
    await chrome.storage.sync.set({universalSites: sites, universalSiteFlags: flags});
    await reconcile(false);
    return {sites};
  }

  /** For the features that are switched on from inside a page (reader-background.js). */
  globalThis.BTR_SITES = Object.freeze({
    origin: core.siteOrigin, pattern: core.sitePattern,
    /** Sets one feature of a site. A site that comes in for it gets that feature alone. */
    async flag(origin, name, on) {
      const s = await chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}}), known = core.normalizeSites(s.universalSites).includes(origin);
      if (!known && !on) return;
      await setSite(origin, true, {...(known ? {} : {accel: false, player: false}), [name]: on});
    }
  });

  chrome.runtime.onInstalled.addListener(() => reconcile(true));
  chrome.runtime.onStartup.addListener(() => reconcile(false));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && (changes.universalSites || changes.universalSiteFlags)) reconcile(false);
  });
  chrome.permissions.onAdded.addListener(() => reconcile(false));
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
