'use strict';
// 其他网站 section of the options page: the sites 通用视频加速 / 通用播放器 are switched on for.
(function universalOptions() {
  const core = globalThis.__BTR_UNIVERSAL_CORE__;
  const $ = id => document.getElementById(id);
  if (!core || !$('uniSites')) return;
  async function paint() {
    const s = await chrome.storage.sync.get({universalSites: [], universalAccelThreads: 0, universalMoreBuffer: true});
    const sites = core.normalizeSites(s.universalSites);
    $('uniThreads').value = String(core.normalizeThreads(s.universalAccelThreads));
    $('uniMoreBuffer').checked = s.universalMoreBuffer !== false;
    const row = (text, button) => {
      const set = document.createElement('div'), t = document.createElement('div'), lbl = document.createElement('span');
      set.className = 'set'; t.className = 'set-text'; lbl.className = 'lbl uni-origin'; lbl.textContent = text; t.append(lbl); set.append(t);
      if (button) { const c = document.createElement('div'); c.className = 'set-ctl'; c.append(button); set.append(c); }
      return set;
    };
    if (!sites.length) {
      const empty = row('还没有启用任何网站。');
      empty.id = 'uniEmpty'; empty.dataset.kw = '其他网站 未启用';
      $('uniSites').replaceChildren(empty);
      return;
    }
    $('uniSites').replaceChildren(...sites.map(origin => {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'small'; btn.textContent = '移除';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await chrome.runtime.sendMessage({type: 'universal-set', origin, on: false});
          const ai = await chrome.storage.local.get(['aiConfig', 'aiAsrConfig']);
          const host = new URL(origin).hostname;
          const used = [ai.aiConfig, ai.aiAsrConfig].some(c => { try { return c?.baseUrl && new URL(c.baseUrl).hostname === host; } catch (_) { return false; } });
          if (!used) chrome.permissions.remove({origins: [core.sitePattern(origin)]}).catch(() => {});
        } finally { paint(); }
      });
      const set = row(new URL(origin).host, btn);
      set.dataset.kw = '其他网站 视频加速 ' + new URL(origin).host;
      return set;
    }));
  }
  $('uniMoreBuffer').addEventListener('change', () => chrome.storage.sync.set({universalMoreBuffer: $('uniMoreBuffer').checked}).catch(() => {}));
  $('uniThreads').addEventListener('change', () => chrome.storage.sync.set({universalAccelThreads: core.normalizeThreads($('uniThreads').value)}).catch(() => {}));
  chrome.storage.onChanged.addListener((_c, area) => { if (area === 'sync') paint(); });
  paint();
})();
