'use strict';
// 通用站点 row of the popup: one switch for the site (shared by 通用视频加速 and 通用播放器) and,
// under it, the switch for the acceleration. Shown only on ordinary web pages that are not Bilibili.
(function universalPopup() {
  const core = globalThis.__BTR_UNIVERSAL_CORE__, site = globalThis.__BTR_SITE__;
  const $ = id => document.getElementById(id);
  if (!core || !$('uni')) return;
  let tab = null, origin = '';
  const {FEATURES, flagOn} = site;
  const note = (text, bad) => { $('uniNote').textContent = text || ''; $('uniNote').classList.toggle('field-error', !!bad); };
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
        await site.update(origin, {[f.flag]: box.checked ? f.on ?? true : f.off ?? false});
        if (f.flag === 'accel') stats();
        if (!f.live) needsReload();
      } catch (e) { await paint(); note(e.message, true); }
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

  let render = 0;
  async function paint() {
    const version = ++render;
    const s = await site.read(), on = s.sites.includes(origin), flags = site.state(origin, s.flags[origin]);
    const all = !on || await site.allowed(origin);
    if (version !== render) return;
    $('uniOn').checked = on; $('uniSubs').hidden = !on;
    for (const f of FEATURES) { $(f.id).checked = flagOn(f, flags) && (all || !f.only); $(f.id).closest('.p-sub').hidden = !!f.only && !f.only(origin); }
    stats();
  }

  // Each matching frame sends one snapshot. A fresh port also picks up frames created meanwhile.
  let current = null, timer = 0;
  function stats() {
    clearTimeout(timer);
    current?.disconnect(); current = null;
    if (!tab?.id || document.hidden || $('uniSubs').hidden || !$('uniAccel').checked) {
      $('uniStats').textContent = '';
      return;
    }
    timer = setTimeout(stats, 1500);
    const port = current = chrome.tabs.connect(tab.id, {name: 'btr-ua-popup'});
    let bytes = 0, requests = 0, ahead = 0, served = 0;
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; });
    port.onMessage.addListener(f => {
      if (current !== port) return;
      bytes += f.bytes; requests += f.requests; ahead = Math.max(ahead, f.ahead); served += f.served;
      $('uniStats').textContent = ahead >= 1 ? `提前缓冲了 ${Math.round(ahead)} 秒`
        : requests || served ? `已下载 ${(bytes / 1048576).toFixed(1)} MB` : '';
    });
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
    document.addEventListener('visibilitychange', stats);
    chrome.storage.onChanged.addListener((c, area) => { if (area === 'sync' && (c.universalSites || c.universalSiteFlags)) paint().catch(() => {}); });
  })().catch(() => {});
})();
