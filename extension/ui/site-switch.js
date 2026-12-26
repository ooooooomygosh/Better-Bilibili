'use strict';
// Switching the extension on and off for one site: the browser's permission and our own list, always together.
// Used by the popup, the options page, 指南 and 新东西.
(function siteSwitch(root) {
  const core = root.__BTR_UNIVERSAL_CORE__;
  if (!core) return;
  /* What an enabled site can have. `def`: on as soon as the site is enabled. `live`: takes effect without a reload. */
  const FEATURES = [
    {flag: 'accel', id: 'uniAccel', label: '视频加速', def: true},
    {flag: 'player', id: 'uniPlayer', label: '播放器增强', def: true},
    {flag: 'save', id: 'uniSave', label: '推文下面的保存按钮', def: true, only: core.isX},
    {flag: 'readerButton', id: 'uniReaderButton', label: '阅读模式悬浮按钮', def: true, live: true},
    {flag: 'reader', id: 'uniReader', label: '自动进入阅读模式', def: false, live: true},
    {flag: 'dark', id: 'uniDark', label: '深色模式', def: false, live: true, on: 'on', off: 'off'},
    {flag: 'copy', id: 'uniCopy', label: '允许选中和复制', def: false, live: true},
    {flag: 'links', id: 'uniLinks', label: '跳过中转、去掉跟踪参数', def: false, live: true}
  ];
  const flagOn = (f, flags) => f.def ? flags[f.flag] !== false : flags[f.flag] === true || (!!f.on && !!flags[f.flag] && flags[f.flag] !== f.off);
  const state = (origin, flags) => ({readerButton: !core.isX(origin), ...core.siteDefaults(origin), ...flags});
  const X = 'https://x.com';
  const read = async () => { const s = await chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}}); return {sites: core.normalizeSites(s.universalSites), flags: s.universalSiteFlags || {}}; };
  /** Access to every address the site needs. 3.6.0 asked for x.com alone, without the servers its videos are on. */
  const allowed = origin => chrome.permissions.contains({origins: core.sitePatterns(origin)});
  const isOn = async origin => (await read()).sites.includes(origin) && await allowed(origin);
  async function set(origin, on, patch, edit = false) {
    const r = await chrome.runtime.sendMessage({type: 'universal-set', origin, on, patch, edit});
    if (!r?.ok) throw new Error(r?.error || '没能保存。');
    return r.sites;
  }
  const update = (origin, patch) => set(origin, true, patch, true);
  // A storage change from a different control can arrive while a click is still
  // on its way to the worker. Only overlay the keys that are still being edited.
  function editor(origin) {
    const pending = new Map();
    function view(saved) {
      const flags = state(origin, saved);
      for (const [key, patch] of pending) flags[key] = patch[key];
      return flags;
    }
    async function save(patch, requestMedia = false) {
      const keys = Object.keys(patch);
      for (const key of keys) pending.set(key, patch);
      try {
        if (requestMedia) {
          const granted = await chrome.permissions.request({origins: core.sitePatterns(origin)});
          if (pending.get('save') !== patch) return; // Switched off during the prompt.
          if (!granted) throw new Error('没有获得推特图片和视频的访问权限。');
        }
        await update(origin, patch);
      } finally {
        for (const key of keys) if (pending.get(key) === patch) pending.delete(key);
      }
    }
    return {view, save};
  }
  /** Call it straight from a click: the browser only asks then. False when the viewer says no. */
  async function enable(origin) {
    if (!(await chrome.permissions.request({origins: core.sitePatterns(origin)}))) return false;
    await set(origin, true, core.isX(origin) ? {save: true} : undefined);
    return true;
  }
  async function disable(origin) {
    await release(origin, await set(origin, false));
  }
  async function release(origin, remaining) {
    // A second site, a configured model or a translation service can share a host grant.
    const used = new Set(remaining.flatMap(core.sitePatterns));
    const ai = await chrome.storage.local.get(['aiConfig', 'aiAsrConfig']);
    for (const cfg of [ai.aiConfig, ai.aiAsrConfig]) {
      try { if (cfg?.baseUrl) used.add(core.sitePattern(cfg.baseUrl)); } catch (_) { /* unconfigured */ }
    }
    const translator = 'https://api.cognitive.microsofttranslator.com/*';
    if (core.sitePattern(origin) === translator) {
      const [temp, local] = await Promise.all([chrome.storage.session.get('readerAzure'), chrome.storage.local.get('readerAzure')]);
      if (temp.readerAzure || local.readerAzure) used.add(translator);
    }
    const origins = core.sitePatterns(origin).filter(o => !used.has(o));
    if (origins.length) await chrome.permissions.remove({origins}).catch(() => {});
  }
  async function disableSave() {
    const flags = state(X, (await read()).flags[X]);
    if (FEATURES.some(f => f.flag !== 'save' && flagOn(f, flags))) await update(X, {save: false});
    else await disable(X);
  }
  /** A button that switches X on, and says so. `note` hears what happened. */
  function xButton(button, note = () => {}) {
    if (!button) return;
    const xOn = async () => await isOn(X) && (await read()).flags[X]?.save !== false;
    const paint = async () => { const on = await xOn(); button.textContent = on ? '停用' : button.dataset.on || '启用'; button.classList.toggle('primary', !on && button.hasAttribute('data-primary')); };
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        if (await isOnNow) { await disableSave(); note('已停用，刷新推特后生效。'); }
        else if (await enable(X)) note('已启用。刷新推特，推文下面就有保存按钮。');
        else note('没有获得推特的访问权限。');
      } catch (e) { note(e.message); } finally { button.disabled = false; isOnNow = xOn(); paint(); }
    });
    // Known before the click: asking the browser for access has to come first in it.
    let isOnNow = xOn();
    chrome.storage.onChanged.addListener((c, area) => { if (area === 'sync' && (c.universalSites || c.universalSiteFlags)) { isOnNow = xOn(); paint(); } });
    paint();
  }
  root.__BTR_SITE__ = Object.freeze({X, read, isOn, allowed, enable, disable, release, update, editor, xButton, state, FEATURES, flagOn});
})(globalThis);
