'use strict';
// 通用站点 row of the popup: one switch for the site (shared by 通用视频加速 and 通用播放器) and,
// under it, the switch for the acceleration. Shown only on ordinary web pages that are not Bilibili.
(function universalPopup() {
  const core = globalThis.__BTR_UNIVERSAL_CORE__;
  const $ = id => document.getElementById(id);
  if (!core || !$('uni')) return;
  let tab = null, origin = '', pattern = '';
  const note = (text, bad) => { $('uniNote').textContent = text || ''; $('uniNote').classList.toggle('field-error', !!bad); };
  const read = () => chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}});

  async function paint() {
    const s = await read();
    const on = core.normalizeSites(s.universalSites).includes(origin);
    $('uniOn').checked = on;
    const flags = s.universalSiteFlags[origin] || {};
    $('uniAccelRow').hidden = $('uniPlayerRow').hidden = $('uniActs').hidden = !on;
    $('uniAccel').checked = flags.accel !== false;
    $('uniPlayer').checked = flags.player !== false;
    if (on) stats();
  }

  async function stats() {
    if (!tab?.id || $('uniAccelRow').hidden) return;
    chrome.tabs.sendMessage(tab.id, {type: 'universal-stats-ping'}).catch(() => {});
    const key = `uaStats:${tab.id}`;
    const frames = Object.values((await chrome.storage.session.get(key))[key] || {});
    const total = frames.reduce((n, f) => ({bytes: n.bytes + (f.bytes || 0), requests: n.requests + (f.requests || 0), parallel: Math.max(n.parallel, f.parallel || 0),
      ahead: Math.max(n.ahead, f.aheadSeconds || 0), served: n.served + (f.hits || 0) + (f.joins || 0)}), {bytes: 0, requests: 0, parallel: 0, ahead: 0, served: 0});
    $('uniStats').textContent = total.ahead >= 1 || total.served
      ? `已提前缓冲 ${Math.round(total.ahead)} 秒${total.served ? ` · ${total.served} 段直接从内存取` : ''}`
      : total.requests ? `已加速 ${(total.bytes / 1048576).toFixed(1)} MB · 平均 ${total.parallel} 路并发`
      : $('uniAccel').checked ? '刷新页面后生效，播放视频时这里显示数据' : '已关闭';
  }

  async function sameAsAiHost() {
    // The AI settings may hold access to the same site; keep it then.
    const s = await chrome.storage.local.get(['aiConfig', 'aiAsrConfig']);
    return [s.aiConfig, s.aiAsrConfig].some(c => { try { return c?.baseUrl && new URL(c.baseUrl).hostname === new URL(origin).hostname; } catch (_) { return false; } });
  }

  $('uniOn').addEventListener('change', async () => {
    const on = $('uniOn').checked;
    try {
      // Must be asked for inside the click, before anything is awaited.
      if (on && !(await chrome.permissions.request({origins: [pattern]}))) { $('uniOn').checked = false; note('没有获得这个网站的访问权限。', true); return; }
      const r = await chrome.runtime.sendMessage({type: 'universal-set', origin, on});
      if (!r?.ok) throw new Error(r?.error || '没能保存。');
      if (!on && !(await sameAsAiHost())) chrome.permissions.remove({origins: [pattern]}).catch(() => {});
      note(on ? '已启用。刷新这个页面后生效。' : '已关闭。刷新这个页面后恢复原样。');
      await paint();
    } catch (e) { $('uniOn').checked = !on; note(e.message, true); }
  });
  // The two features under the site switch: each its own flag in universalSiteFlags[origin].
  const flagSwitch = (id, flag, name) => $(id).addEventListener('change', async () => {
    try {
      const s = await read();
      const flags = {...s.universalSiteFlags, [origin]: {...(s.universalSiteFlags[origin] || {}), [flag]: $(id).checked}};
      await chrome.storage.sync.set({universalSiteFlags: flags});
      note(`${name}已${$(id).checked ? '开启' : '关闭'}。刷新页面后生效。`);
    } catch (e) { note(e.message, true); }
  });
  flagSwitch('uniAccel', 'accel', '视频加速');
  flagSwitch('uniPlayer', 'player', '通用播放器');
  $('uniMulti').addEventListener('click', () => { chrome.tabs.create({url: chrome.runtime.getURL('ui/multiview.html')}); window.close(); });

  (async () => {
    [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    origin = core.siteOrigin(tab?.url || '');
    if (!origin) return;                       // not a web page, or Bilibili: the rest of the popup is for it
    pattern = core.sitePattern(origin);
    $('uni').hidden = false;
    // On another site this card is what the popup is for: it goes first, and B 站's status line steps aside.
    document.body.dataset.site = 'other';
    $('profile')?.before($('uni'));
    $('uniHost').textContent = new URL(origin).host;
    await paint();
    setInterval(() => { if (!document.hidden) stats(); }, 1500);
  })().catch(() => {});
})();
