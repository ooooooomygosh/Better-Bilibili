'use strict';
// 其他网站 section of the options page: the sites the viewer switched on, what each one has, and the two settings they
// share. The X row of 保存与动图 is here too.
(function universalOptions() {
  const core = globalThis.__BTR_UNIVERSAL_CORE__, site = globalThis.__BTR_SITE__;
  const $ = id => document.getElementById(id);
  if (!core || !site || !$('uniSites')) return;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const DARK = [['off', '网页原样'], ['on', '深色'], ['auto', '跟随系统']];
  const has = (f, origin, all) => [f.accel !== false && '加速', f.player !== false && '播放器', core.isX(origin) && all && f.save !== false && '保存按钮', f.copy === true && '允许复制', f.links === true && '链接直达'].filter(Boolean).join(' · ');

  async function paint() {
    const [s, {sites, flags}] = await Promise.all([chrome.storage.sync.get({universalAccelThreads: 0, universalMoreBuffer: true}), site.read()]);
    const full = new Set();     // all the access the site needs: X's button also reads from the servers its files are on
    for (const o of sites) if (await site.allowed(o).catch(() => false)) full.add(o);
    $('uniThreads').value = String(core.normalizeThreads(s.universalAccelThreads));
    $('uniMoreBuffer').checked = s.universalMoreBuffer !== false;
    const row = (title, hint, ...controls) => {
      const set = el('div', 'set'), t = el('div', 'set-text');
      t.append(el('span', 'lbl uni-origin', title)); if (hint) t.append(el('p', 'hint', hint)); set.append(t);
      if (controls.length) { const c = el('div', 'set-ctl'); c.append(...controls); set.append(c); }
      return set;
    };
    if (!sites.length) {
      const empty = row('还没有启用任何网站。', '打开想用的网站，点浏览器右上角的图标，再点「在这个网站启用」。');
      empty.id = 'uniEmpty'; empty.dataset.kw = '其他网站 未启用';
      $('uniSites').replaceChildren(empty);
      return;
    }
    $('uniSites').replaceChildren(...sites.map(origin => {
      const host = new URL(origin).host, f = {...core.siteDefaults(origin), ...flags[origin]}, remove = el('button', 'small', '移除'), dark = el('select');
      for (const [v, text] of DARK) { const o = el('option', null, text); o.value = v; dark.append(o); }
      dark.value = DARK.some(d => d[0] === f.dark) ? f.dark : 'off'; dark.setAttribute('aria-label', `${host} 的深浅色`);
      dark.addEventListener('change', async () => {
        const now = (await chrome.storage.sync.get({universalSiteFlags: {}})).universalSiteFlags;
        chrome.storage.sync.set({universalSiteFlags: {...now, [origin]: {...now[origin], dark: dark.value}}}).catch(() => {});
      });
      remove.type = 'button'; remove.setAttribute('aria-label', `移除 ${host}`);
      remove.addEventListener('click', async () => { remove.disabled = true; try { await site.disable(origin); } finally { paint(); } });
      const set = row(host, has(f, origin, full.has(origin)), dark, remove);
      set.dataset.kw = `其他网站 视频加速 深色 ${host}`;
      return set;
    }));
  }
  $('uniMoreBuffer').addEventListener('change', () => chrome.storage.sync.set({universalMoreBuffer: $('uniMoreBuffer').checked}).catch(() => {}));
  $('uniThreads').addEventListener('change', () => chrome.storage.sync.set({universalAccelThreads: core.normalizeThreads($('uniThreads').value)}).catch(() => {}));
  chrome.storage.onChanged.addListener((_c, area) => { if (area === 'sync') paint(); });
  const hint = $('saveXHint'), usual = hint?.textContent;
  site.xButton($('saveXOn'), text => { hint.textContent = text; setTimeout(() => { hint.textContent = usual; }, 8000); });
  paint();
})();
