'use strict';
// 标签页省内存 — the popup row (#tsPop) and the options section (#tabs). Settings live in one sync key, `tabSaver`;
// the worker (src/tab-saver.js) watches it and starts or clears its alarm.
(() => {
  const core = globalThis.__BTR_TAB_SAVER_CORE__, ui = globalThis.__BTR_UI__;
  const $ = id => document.getElementById(id);
  const KEY = 'tabSaver';
  const get = async () => core.normalize((await chrome.storage.sync.get({[KEY]: {}}))[KEY]);
  const put = async patch => { const s = core.normalize({...(await get()), ...patch}); await chrome.storage.sync.set({[KEY]: s}); return s; };
  const asleep = async () => (await chrome.tabs.query({discarded: true})).length;
  const hasTabs = () => chrome.permissions.contains({permissions: ['tabs']}).catch(() => false);
  const say = (el, t, k) => { if (!el) return; if (ui?.flash) ui.flash(el, t, k); else el.textContent = t; };

  async function sleepNow(out) {
    try {
      const win = await chrome.windows.getCurrent().catch(() => null);
      const r = await chrome.runtime.sendMessage({type: 'tab-saver-sleep-now', windowId: win?.type === 'normal' ? win.id : (await chrome.windows.getLastFocused({windowTypes: ['normal']}).catch(() => null))?.id});
      if (!r?.ok) throw new Error(r?.error || '没有回应');
      say(out, r.slept ? `已让 ${r.slept} 个标签页休眠。` : '没有可以休眠的标签页（固定、正在出声和当前页都会跳过）。', 'ok');
    } catch (e) { say(out, e.message, 'error'); }
    return refresh();
  }

  // Needs the "tabs" permission to read the address; it is asked for here, from the click.
  async function neverSleepHere(out) {
    try {
      if (!await chrome.permissions.request({permissions: ['tabs']})) { say(out, '没有授权，无法知道当前网站的地址。', 'error'); return; }
      const [t] = await chrome.tabs.query({active: true, lastFocusedWindow: true});
      const host = core.hostOf(t?.url);
      if (!host) { say(out, '这个页面不是普通网站，本来就不会休眠。', 'ok'); return; }
      await put(core.addHost(await get(), host));
      say(out, `${host} 不会再休眠。`, 'ok');
    } catch (e) { say(out, e.message, 'error'); }
    return refresh();
  }

  async function refresh() {
    const s = await get(), n = await asleep().catch(() => 0);
    const pop = $('tsPop');
    if (pop) {
      $('tsEnabled').checked = s.enabled;
      $('tsHint').textContent = `${n} 个标签页在休眠 · ${s.enabled ? `闲置 ${s.idleMin} 分钟后自动休眠` : '自动休眠已关闭'}`;
    }
    if ($('tabs')) {
      $('tsOptEnabled').checked = s.enabled;
      $('tsIdle').value = String(s.idleMin);
      $('tsPressure').checked = s.pressure;
      $('tsPressurePct').value = String(s.pressurePct);
      $('tsPressurePct').disabled = !s.pressure;
      $('tsGuard').checked = s.guardForms;
      $('tsCount').textContent = `${n} 个标签页在休眠`;
      const ul = $('tsList'); ul.replaceChildren();
      for (const h of s.whitelist) {
        const li = document.createElement('li'), b = document.createElement('button');
        li.append(h); b.type = 'button'; b.textContent = '×'; b.setAttribute('aria-label', `移除 ${h}`);
        b.onclick = async () => { await put(core.removeHost(await get(), h)); refresh(); };
        li.append(b); ul.append(li);
      }
      $('tsListRow').hidden = !s.whitelist.length;
      const tabs = await hasTabs();
      $('tsWarn').hidden = !(s.whitelist.length && !tabs);
    }
  }

  if ($('tsPop')) {
    $('tsEnabled').addEventListener('change', async () => { try { await put({enabled: $('tsEnabled').checked}); } catch (e) { say($('message'), e.message, 'error'); } refresh(); });
    $('tsNow').onclick = () => sleepNow($('message'));
    $('tsSite').onclick = () => neverSleepHere($('message'));
  }
  if ($('tabs')) {
    const out = $('tsStatus');
    $('tsOptEnabled').addEventListener('change', async () => { await put({enabled: $('tsOptEnabled').checked}); say(out, $('tsOptEnabled').checked ? '已开启。' : '已关闭，后台不再有任何定时任务。', 'ok'); refresh(); });
    $('tsIdle').addEventListener('change', async () => { await put({idleMin: Number($('tsIdle').value)}); refresh(); });
    $('tsPressure').addEventListener('change', async () => { await put({pressure: $('tsPressure').checked}); refresh(); });
    $('tsPressurePct').addEventListener('change', async () => { await put({pressurePct: Number($('tsPressurePct').value)}); refresh(); });
    $('tsGuard').addEventListener('change', async () => {
      if ($('tsGuard').checked) {
        const ok = await chrome.permissions.request({permissions: ['scripting'], origins: ['https://*/*']}).catch(() => false);
        if (!ok) { $('tsGuard').checked = false; say(out, '没有授权，未提交的输入无法检测。', 'error'); return; }
      }
      await put({guardForms: $('tsGuard').checked}); refresh();
    });
    $('tsNowOpt').onclick = () => sleepNow(out);
    const add = async () => {
      const h = core.cleanHost($('tsHost').value);
      if (!h) return;
      if (!await chrome.permissions.request({permissions: ['tabs']}).catch(() => false)) { say(out, '没有授权，白名单没法知道标签页的网址。', 'error'); return; }
      await put(core.addHost(await get(), h)); $('tsHost').value = ''; refresh();
    };
    $('tsAdd').onclick = add;
    $('tsHost').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); } });
  }
  refresh();
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'sync' && c[KEY]) refresh(); });
})();
