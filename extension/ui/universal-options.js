'use strict';
// Keep each site's controls (and keyboard focus) in place when a different tab changes a flag.
// Only an expanded site needs a group of switches. The popup shares the defaults and labels.
(function universalOptions() {
  const core = globalThis.__BTR_UNIVERSAL_CORE__, site = globalThis.__BTR_SITE__;
  const $ = id => document.getElementById(id);
  if (!core || !site || !$('uniSites')) return;
  const list = $('uniSites'), find = $('uniQuery'), rows = new Map(), empty = $('uniEmpty');
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const button = (text, label, click) => {
    const b = el('button', 'small', text); b.type = 'button'; b.setAttribute('aria-label', label); b.addEventListener('click', click); return b;
  };
  const DARK = [['off', '网页原样'], ['on', '深色'], ['auto', '跟随系统']];
  const SHORT = {accel: '加速', player: '播放器', save: '保存', reader: '自动阅读', readerButton: '阅读入口', copy: '允许复制', links: '链接直达', dark: '深色'};
  let revision = 0, serial = 0;
  function status(text, bad = false) { $('uniStatus').textContent = text; $('uniStatus').classList.toggle('field-error', bad); }
  async function apply(fn) {
    status('');
    try { await fn(); }
    catch (e) { status(e.message || '没能保存，请重试。', true); }
    await paint();
  }
  function makeRow(origin) {
    const host = new URL(origin).host, node = el('div', 'set uni-item'), header = el('div', 'uni-head'), text = el('div', 'set-text'), hint = el('p', 'hint');
    const panel = el('div', 'uni-controls'), controls = el('div', 'uni-tools');
    const features = site.FEATURES.filter(f => !f.only || f.only(origin));
    const edit = patch => apply(() => site.update(origin, patch));
    const inputs = new Map();
    let have = false, full = false, flags;
    const grant = button('授权', '授权 ' + host, () => apply(async () => {
      const origins = core.isX(origin) && flags.save !== false ? core.sitePatterns(origin) : [core.sitePattern(origin)];
      if (!(await chrome.permissions.request({origins}))) throw new Error('没有获得访问权限。');
    }));
    const remove = button('移除', '移除 ' + host, () => apply(() => site.disable(origin)));
    remove.dataset.action = 'remove';
    function build() {
      const presets = el('div', 'uni-preset'), grid = el('div', 'uni-flags');
      presets.append(el('span', 'hint', '只调整视频和阅读功能'),
        button('看视频', host + ' 视频预设', () => edit({player: true, accel: true, reader: false})),
        button('读文章', host + ' 阅读预设', () => edit({player: false, accel: false, readerButton: true, reader: true})));
      for (const f of features) {
        const label = el('label', 'uni-tool', f.label), dark = f.flag === 'dark';
        const input = el(dark ? 'select' : 'input');
        input.dataset.flag = f.flag;
        input.setAttribute('aria-label', host + ' ' + f.label);
        if (dark) {
          for (const [v, t] of DARK) { const o = el('option', null, t); o.value = v; input.append(o); }
          label.append(input);
        } else {
          const sw = el('span', 'switch');
          input.type = 'checkbox'; input.setAttribute('role', 'switch');
          sw.append(input, el('span')); label.append(sw);
        }
        input.addEventListener('change', () => {
          const value = dark ? input.value : input.checked;
          apply(async () => {
            if (f.only && value && !full && !(await chrome.permissions.request({origins: core.sitePatterns(origin)}))) throw new Error('没有获得推特图片和视频的访问权限。');
            await site.update(origin, {[f.flag]: value});
          });
        });
        inputs.set(f.flag, input); grid.append(label);
      }
      panel.append(presets, grid);
    }
    function paintInputs() {
      for (const f of features) {
        const input = inputs.get(f.flag);
        if (!input) continue;
        if (f.flag === 'dark') input.value = DARK.some(d => d[0] === flags.dark) ? flags.dark : 'off';
        else input.checked = site.flagOn(f, flags) && (!f.only || full);
        input.disabled = !have;
      }
      for (const b of panel.querySelectorAll('button')) b.disabled = !have;
    }
    const manage = button('管理', '管理 ' + host, () => {
      if (!inputs.size) build();
      panel.hidden = !panel.hidden;
      manage.setAttribute('aria-expanded', String(!panel.hidden)); manage.textContent = panel.hidden ? '管理' : '收起';
      paintInputs();
    });
    panel.hidden = true; panel.id = 'uni-flags-' + (++serial);
    manage.dataset.action = 'manage'; manage.setAttribute('aria-controls', panel.id); manage.setAttribute('aria-expanded', 'false');
    const title = el('span', 'lbl uni-origin', host); title.title = origin;
    text.append(title, hint); controls.append(grant, manage, remove); header.append(text, controls); node.append(header, panel);
    node.dataset.kw = '其他网站 ' + host + ' ' + features.map(f => f.label).join(' ');
    return {node, render(saved, access, all) {
      flags = site.state(origin, saved); have = access; full = all;
      grant.hidden = have && (!core.isX(origin) || !flags.save || full);
      const active = features.filter(f => site.flagOn(f, flags) && (!f.only || full)).map(f => SHORT[f.flag]);
      hint.textContent = !have ? '当前浏览器尚未授权' : !grant.hidden ? '保存按钮还需要媒体访问权限' : active.join(' · ') || '所有功能已关闭';
      if (!panel.hidden) paintInputs();
    }};
  }
  const none = el('div', 'uni-noresult', '没有匹配的网站');
  function search() {
    const q = find.value.trim().toLowerCase();
    let matches = 0;
    for (const [origin, row] of rows) { row.node.hidden = !origin.includes(q); if (!row.node.hidden) matches++; }
    $('uniCount').textContent = q ? matches + ' / ' + rows.size + ' 个网站' : rows.size + ' 个网站';
    none.hidden = !rows.size || !!matches;
  }
  async function paint() {
    const seq = ++revision;
    const [s, {sites, flags}] = await Promise.all([chrome.storage.sync.get({universalAccelThreads: 0, universalMoreBuffer: true}), site.read()]);
    const access = new Map();
    for (let i = 0; i < sites.length; i += 8) {
      if (seq !== revision) return;
      await Promise.all(sites.slice(i, i + 8).map(async origin => {
        const full = await site.allowed(origin).catch(() => false);
        const have = full || (core.isX(origin) && await chrome.permissions.contains({origins: [core.sitePattern(origin)]}).catch(() => false));
        access.set(origin, [have, full]);
      }));
    }
    if (seq !== revision) return;
    $('uniThreads').value = String(core.normalizeThreads(s.universalAccelThreads));
    $('uniMoreBuffer').checked = s.universalMoreBuffer !== false;
    for (const [origin, row] of rows) if (!access.has(origin)) { row.node.remove(); rows.delete(origin); }
    $('uniFind').hidden = !sites.length;
    if (!sites.length) { list.replaceChildren(empty); find.value = ''; return; }
    empty.remove();
    if (!none.isConnected) list.append(none);
    for (const origin of sites) {
      if (!rows.has(origin)) {
        const row = makeRow(origin);
        rows.set(origin, row); none.before(row.node);
      }
      rows.get(origin).render(flags[origin], ...access.get(origin));
    }
    search();
  }
  find.addEventListener('input', search);
  $('uniMoreBuffer').addEventListener('change', () => apply(() => chrome.storage.sync.set({universalMoreBuffer: $('uniMoreBuffer').checked})));
  $('uniThreads').addEventListener('change', () => apply(() => chrome.storage.sync.set({universalAccelThreads: core.normalizeThreads($('uniThreads').value)})));
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === 'sync' && (c.universalSites || c.universalSiteFlags || c.universalMoreBuffer || c.universalAccelThreads)) paint();
  });
  chrome.permissions.onAdded.addListener(paint);
  chrome.permissions.onRemoved.addListener(paint);
  const hint = $('saveXHint'), usual = hint?.textContent;
  site.xButton($('saveXOn'), text => { hint.textContent = text; setTimeout(() => { hint.textContent = usual; }, 8000); });
  paint();
})();
