'use strict';
// 通用站点 row of the popup: one switch for the site (shared by 通用视频加速 and 通用播放器) and,
// under it, the switch for the acceleration. Shown only on ordinary web pages that are not Bilibili.
(function universalPopup() {
  const core = globalThis.__BTR_UNIVERSAL_CORE__, site = globalThis.__BTR_SITE__;
  const $ = id => document.getElementById(id);
  if (!core || !$('uni')) return;
  let tab = null, origin = '';
  /* What an enabled site can have. `def`: on as soon as the site is enabled. `live`: takes effect without a reload. */
  const FEATURES = [
    {flag: 'accel', id: 'uniAccel', label: '视频加速', def: true},
    {flag: 'player', id: 'uniPlayer', label: '播放器增强', def: true},
    {flag: 'save', id: 'uniSave', label: '推文下面的保存按钮', def: true, only: core.isX},
    {flag: 'reader', id: 'uniReader', label: '自动进入阅读模式', def: false, live: true},
    {flag: 'dark', id: 'uniDark', label: '深色模式', def: false, live: true, on: 'on', off: 'off'},
    {flag: 'copy', id: 'uniCopy', label: '允许选中和复制', def: false, live: true},
    {flag: 'links', id: 'uniLinks', label: '跳过中转、去掉跟踪参数', def: false, live: true}
  ];
  const note = (text, bad) => { $('uniNote').textContent = text || ''; $('uniNote').classList.toggle('field-error', !!bad); };
  const read = () => chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}});
  const flagOn = (f, flags) => f.def ? flags[f.flag] !== false : flags[f.flag] === true || (!!f.on && !!flags[f.flag] && flags[f.flag] !== f.off);
  let acts = null;
  for (const f of FEATURES) {
    const row = document.createElement('label'), t = document.createElement('span'), sw = document.createElement('span'), box = document.createElement('input');
    row.className = 'p-sub'; row.htmlFor = f.id; t.className = 't'; t.textContent = f.label;
    sw.className = 'switch'; box.type = 'checkbox'; box.id = f.id; box.setAttribute('role', 'switch'); sw.append(box, document.createElement('span'));
    row.append(t);
    if (f.flag === 'accel') { const h = document.createElement('span'); h.className = 'hint'; h.id = 'uniStats'; row.append(h); }
    row.append(sw); $('uniSubs').append(row);
    box.addEventListener('change', async () => {
      try {
        // X: 3.6.0 asked only for the page itself. The browser asks for the rest here, and only if it is missing.
        if (f.only && box.checked && !(await chrome.permissions.request({origins: core.sitePatterns(origin)}))) { box.checked = false; note('没有获得推特图片和视频的访问权限。', true); return; }
        const s = await read(), flags = {...s.universalSiteFlags, [origin]: {...(s.universalSiteFlags[origin] || {}), [f.flag]: box.checked ? f.on ?? true : f.off ?? false}};
        await chrome.storage.sync.set({universalSiteFlags: flags});
        if (!f.live) needsReload();
      } catch (e) { note(e.message, true); }
    });
  }
  /** 改动要刷新网页才生效: say so once, with the button that does it. */
  function needsReload() {
    note('');
    if (!acts) {
      acts = document.createElement('button'); acts.type = 'button'; acts.className = 'small'; acts.textContent = '刷新网页';
      acts.onclick = async () => { await chrome.tabs.reload(tab.id).catch(() => {}); window.close(); };
    }
    $('uniNote').replaceChildren('刷新这个网页后生效。', acts);
  }

  async function paint() {
    const s = await read(), on = core.normalizeSites(s.universalSites).includes(origin), flags = s.universalSiteFlags[origin] || {};
    $('uniOn').checked = on; $('uniSubs').hidden = !on;
    const all = !on || await site.allowed(origin);
    for (const f of FEATURES) { $(f.id).checked = flagOn(f, flags) && (all || !f.only); $(f.id).closest('.p-sub').hidden = !!f.only && !f.only(origin); }
    if (on) stats();
  }

  async function stats() {
    if (!tab?.id || $('uniSubs').hidden) return;
    chrome.tabs.sendMessage(tab.id, {type: 'universal-stats-ping'}).catch(() => {});
    const key = `uaStats:${tab.id}`;
    const frames = Object.values((await chrome.storage.session.get(key))[key] || {});
    const total = frames.reduce((n, f) => ({bytes: n.bytes + (f.bytes || 0), requests: n.requests + (f.requests || 0), parallel: Math.max(n.parallel, f.parallel || 0),
      ahead: Math.max(n.ahead, f.aheadSeconds || 0), served: n.served + (f.hits || 0) + (f.joins || 0)}), {bytes: 0, requests: 0, parallel: 0, ahead: 0, served: 0});
    $('uniStats').textContent = !$('uniAccel').checked ? '' : total.ahead >= 1 || total.served ? `提前缓冲了 ${Math.round(total.ahead)} 秒`
      : total.requests ? `已下载 ${(total.bytes / 1048576).toFixed(1)} MB` : '';
  }

  $('uniOn').addEventListener('change', async () => {
    const on = $('uniOn').checked;
    try {
      if (!on) await site.disable(origin);
      else if (!(await site.enable(origin))) { $('uniOn').checked = false; note('没有获得这个网站的访问权限。', true); return; }
      await paint();
      needsReload();
    } catch (e) { $('uniOn').checked = !on; note(e.message, true); }
  });
  (async () => {
    [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    origin = core.siteOrigin(tab?.url || '');
    if (!origin) return;                       // not a web page, or Bilibili: the rest of the popup is for it
    $('uni').hidden = false;
    // On another site this card is what the popup is for: it goes first, and B 站's status line steps aside.
    document.body.dataset.site = 'other';
    $('profile')?.before($('uni'));
    $('uniHost').textContent = new URL(origin).host;
    await paint();
    setInterval(() => { if (!document.hidden) stats(); }, 1500);
  })().catch(() => {});
})();
