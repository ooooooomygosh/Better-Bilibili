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
      const site = {...core.siteDefaults(origin), ...flags[origin]};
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

  // A permission event, a sync notification and the caller may all ask about one edit.
  // Repeat only when an edit has overtaken an in-flight pass.
  let pending, dirty, force, last, permissionEpoch = 0;
  function reconcile(refresh) {
    dirty = true;
    force ||= !!refresh;
    if (!pending) pending = Promise.resolve().then(async () => {
      try {
        while (dirty) {
          const replace = force;
          dirty = force = false;
          await register(replace);
        }
      } finally { pending = null; }
    });
    return pending;
  }
  const background = refresh => reconcile(refresh).catch(e => console.warn('BiliThrottle: universal sites', e));
  async function register(refresh) {
    const epoch = permissionEpoch, {sites, flags} = await load();
    const fingerprint = JSON.stringify([epoch, sites, flags]);
    if (!refresh && fingerprint === last) return;
    last = null;
    const granted = [], full = new Set(), may = origins => chrome.permissions.contains({origins}).catch(() => false);
    const checks = new Map();
    const check = pattern => {
      if (!checks.has(pattern)) checks.set(pattern, may([pattern]));
      return checks.get(pattern);
    };
    for (let i = 0; i < sites.length; i += 8) {
      const group = sites.slice(i, i + 8);
      const access = await Promise.all(group.map(o => check(core.sitePattern(o))));
      for (const [j, origin] of group.entries()) {
        if (!access[j]) continue;
        granted.push(origin);
        if (!core.isX(origin) || (await Promise.all(core.sitePatterns(origin).map(check))).every(Boolean)) full.add(origin);
      }
    }
    const want = wanted(granted, flags, full);
    const have = (await chrome.scripting.getRegisteredContentScripts()).filter(s => s.id.startsWith(PREFIX));
    const stale = new Set(have.filter(s => refresh || !want.has(s.id)).map(s => s.id));
    if (stale.size) await chrome.scripting.unregisterContentScripts({ids: [...stale]});
    const present = new Set(have.map(s => s.id).filter(id => !stale.has(id)));
    const add = [...want.values()].filter(s => !present.has(s.id));
    if (!add.length) { last = fingerprint; return; }
    try { await chrome.scripting.registerContentScripts(add); } catch (_) {
      // Chrome before 119 refuses the whole list over an option it does not know.
      await chrome.scripting.registerContentScripts(add.map(({matchOriginAsFallback, ...rest}) => rest));
    }
    // After an update, what was running stays as it is; a site switched on in that moment still starts at once.
    await runNow(add.filter(s => !stale.has(s.id)));
    last = fingerprint;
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

  // Serialize only the read/modify/write. Registration may run alongside later edits.
  // Default settings for hundreds of sites can exceed the per-item sync limit.
  // Keep the existing schema. Near the limit, omit only values reproduced by
  // the defaults used both at registration and in the per-site UI.
  async function storeSites(sites, flags) {
    if (JSON.stringify(flags).length > 7200) {
      const compact = {};
      for (const origin of sites) {
        // The acceleration bridge already running on X must see an explicit false.
        if (core.isX(origin)) { compact[origin] = {...core.siteDefaults(origin), ...flags[origin]}; continue; }
        const defaults = {reader: false, readerButton: true, dark: 'off', copy: false, links: false, ...core.siteDefaults(origin)};
        const overrides = Object.entries(flags[origin] || {}).filter(([k, v]) => v !== defaults[k]);
        if (overrides.length) compact[origin] = Object.fromEntries(overrides);
      }
      flags = compact;
    }
    try { await chrome.storage.sync.set({universalSites: sites, universalSiteFlags: flags}); }
    catch (e) {
      if (/QUOTA_BYTES_PER_ITEM/i.test(e.message)) throw new Error('网站列表或单站设置超过同步上限，请先移除不用的网站。');
      if (/QUOTA_BYTES/i.test(e.message)) throw new Error('浏览器同步空间不足，未保存本次网站设置。');
      throw e;
    }
  }

  let writes = Promise.resolve();
  function mutate(change) {
    const task = writes.then(async () => {
      const {sites, flags} = await load();
      if (change(sites, flags)) await storeSites(sites, flags);
      return {sites};
    });
    writes = task.catch(() => {});
    return task.then(async r => { await reconcile(false); return r; });
  }
  function setSite(origin, on, patch, mode) {
    return mutate((sites, flags) => {
      const site = core.siteOrigin(origin);
      if (!site) throw new Error('这个网站不能启用。');
      const index = sites.indexOf(site);
      if (mode === 'edit' && index < 0) throw new Error('这个网站已移除。');
      if (!on) {
        if (index < 0) return false;
        sites.splice(index, 1);
        delete flags[site];
        return true;
      }
      if (index < 0) {
        if (mode === 'reader' && !Object.values(patch).some(Boolean)) return false;
        if (sites.length >= 200) throw new Error('最多可启用 200 个网站。请先移除不再使用的网站。');
        sites.push(site);
        flags[site] = mode === 'reader' ? {accel: false, player: false, save: false} : {};
      }
      const f = {...core.siteDefaults(site), ...flags[site]};
      for (const key of ['accel', 'player', 'save', 'reader', 'readerButton', 'copy', 'links']) {
        if (typeof patch?.[key] === 'boolean') f[key] = patch[key];
      }
      if (['off', 'on', 'auto'].includes(patch?.dark)) f.dark = patch.dark;
      flags[site] = f;
      return true;
    });
  }

  /** For the features that are switched on from inside a page (reader-background.js). */
  globalThis.BTR_SITES = Object.freeze({
    origin: core.siteOrigin, pattern: core.sitePattern,
    /** Sets one feature of a site. A site that comes in for it gets that feature alone. */
    flag(origin, name, on) { return setSite(origin, true, {[name]: on}, 'reader'); }
  });

  chrome.runtime.onInstalled.addListener(() => background(true));
  chrome.runtime.onStartup.addListener(() => background(false));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && (changes.universalSites || changes.universalSiteFlags)) background(false);
  });
  chrome.permissions.onAdded.addListener(() => { permissionEpoch++; return background(false); });
  chrome.permissions.onRemoved.addListener(removed => {
    permissionEpoch++;
    const gone = new Set(removed.origins || []);
    return mutate((sites, flags) => {
      let changed = false;
      for (let i = sites.length - 1; i >= 0; i--) {
        if (!gone.has(core.sitePattern(sites[i]))) continue;
        delete flags[sites[i]];
        sites.splice(i, 1);
        changed = true;
      }
      return changed;
    }).catch(e => console.warn('BiliThrottle: site permissions', e));
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !String(sender.url || '').startsWith(chrome.runtime.getURL('')) || message?.type !== 'universal-set') return false;
    setSite(message.origin, message.on === true, message.patch, message.edit ? 'edit' : 'set').then(r => reply({ok: true, ...r}), e => reply({ok: false, error: String(e?.message || e)}));
    return true;
  });
})();
