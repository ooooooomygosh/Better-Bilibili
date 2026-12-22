'use strict';
// Switching the extension on and off for one site: the browser's permission and our own list, always together.
// Used by the popup, the options page, 指南 and 新东西.
(function siteSwitch(root) {
  const core = root.__BTR_UNIVERSAL_CORE__;
  if (!core) return;
  const X = 'https://x.com';
  const read = async () => { const s = await chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}}); return {sites: core.normalizeSites(s.universalSites), flags: s.universalSiteFlags || {}}; };
  /** Access to every address the site needs. 3.6.0 asked for x.com alone, without the servers its videos are on. */
  const allowed = origin => chrome.permissions.contains({origins: core.sitePatterns(origin)});
  const isOn = async origin => (await read()).sites.includes(origin) && await allowed(origin);
  async function set(origin, on) {
    const r = await chrome.runtime.sendMessage({type: 'universal-set', origin, on, ...(on && core.isX(origin) ? {patch: {save: true}} : {})});
    if (!r?.ok) throw new Error(r?.error || '没能保存。');
  }
  /** Call it straight from a click: the browser only asks then. False when the viewer says no. */
  async function enable(origin) {
    if (!(await chrome.permissions.request({origins: core.sitePatterns(origin)}))) return false;
    await set(origin, true);
    return true;
  }
  async function disable(origin) {
    await set(origin, false);
    // The AI settings may hold access to the same site; keep it then.
    const ai = await chrome.storage.local.get(['aiConfig', 'aiAsrConfig']);
    const used = [ai.aiConfig, ai.aiAsrConfig].some(c => { try { return c?.baseUrl && new URL(c.baseUrl).hostname === new URL(origin).hostname; } catch (_) { return false; } });
    if (!used) chrome.permissions.remove({origins: core.sitePatterns(origin)}).catch(() => {});
  }
  /** A button that switches X on, and says so. `note` hears what happened. */
  function xButton(button, note = () => {}) {
    if (!button) return;
    const xOn = async () => await isOn(X) && (await read()).flags[X]?.save !== false;
    const paint = async () => { const on = await xOn(); button.textContent = on ? '停用' : button.dataset.on || '启用'; button.classList.toggle('primary', !on && button.hasAttribute('data-primary')); };
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        if (await isOnNow) { await disable(X); note('已停用，刷新推特后生效。'); }
        else if (await enable(X)) note('已启用。刷新推特，推文下面就有保存按钮。');
        else note('没有获得推特的访问权限。');
      } catch (e) { note(e.message); } finally { button.disabled = false; isOnNow = xOn(); paint(); }
    });
    // Known before the click: asking the browser for access has to come first in it.
    let isOnNow = xOn();
    chrome.storage.onChanged.addListener((c, area) => { if (area === 'sync' && (c.universalSites || c.universalSiteFlags)) { isOnNow = xOn(); paint(); } });
    paint();
  }
  root.__BTR_SITE__ = Object.freeze({X, read, isOn, allowed, enable, disable, xButton});
})(globalThis);
