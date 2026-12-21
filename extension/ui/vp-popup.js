'use strict';
// 通用播放器 row of the popup: turn the player on for the current site (the same per-site opt-in as 通用视频加速:
// storage.sync universalSites + universalSiteFlags[origin].player) and open the 多画面 page.
(function vpPopup() {
  const $ = id => document.getElementById(id);
  if (!$('vpPop')) return;
  let origin = '', pattern = '';
  const note = (t, bad) => { $('vpNote').textContent = t || ''; $('vpNote').classList.toggle('field-error', !!bad); };
  const read = () => chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}});
  async function paint() {
    const s = await read();
    const on = Array.isArray(s.universalSites) && s.universalSites.includes(origin) && (s.universalSiteFlags?.[origin] || {}).player !== false;
    $('vpOn').checked = on;
  }
  $('vpOn').addEventListener('change', async () => {
    const on = $('vpOn').checked;
    try {
      // Asked inside the click, before anything is awaited.
      if (on && !(await chrome.permissions.request({origins: [pattern]}))) { $('vpOn').checked = false; note('没有获得这个网站的访问权限。', true); return; }
      const s = await read();
      let sites = (Array.isArray(s.universalSites) ? s.universalSites : []).filter(o => o !== origin);
      const flags = {...(s.universalSiteFlags || {})};
      const mine = {accel: true, ...(flags[origin] || {}), player: on};
      // Off: the site stays only if 通用视频加速 still wants it.
      if (on || (s.universalSites || []).includes(origin) && mine.accel !== false) { sites.push(origin); flags[origin] = mine; }
      else delete flags[origin];
      sites = [...new Set(sites)];
      await chrome.storage.sync.set({universalSites: sites, universalSiteFlags: flags});
      await chrome.runtime.sendMessage({type: 'vp-reconcile'}).catch(() => {});
      note(on ? '已开启。刷新页面后生效。' : '已关闭。刷新页面后恢复原样。');
    } catch (e) { $('vpOn').checked = !on; note(e.message, true); }
  });
  $('vpMulti').addEventListener('click', () => { chrome.tabs.create({url: chrome.runtime.getURL('ui/multiview.html')}); window.close(); });
  (async () => {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    let u = null;
    try { u = new URL(tab?.url || ''); } catch (_) {}
    if (!u || !/^https?:$/.test(u.protocol) || /(^|\.)bilibili\.com$/i.test(u.hostname)) return;
    origin = u.origin; pattern = `${origin}/*`;
    $('vpSite').textContent = u.hostname;
    $('vpPop').hidden = false;
    await paint();
  })().catch(() => {});
})();
