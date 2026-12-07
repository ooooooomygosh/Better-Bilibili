/* AI 助手 settings page: pick a provider, paste a key, grant the one origin, test it.
 * The key is written to chrome.storage.local only (`aiConfig`, plus `aiProfiles` so switching providers
 * keeps each one's key). Switches below the form save on change to chrome.storage.sync. */
'use strict';
(function () {
  const core = globalThis.__BTR_AI_CORE__, ui = globalThis.__BTR_UI__;
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const num = n => Number(n || 0).toLocaleString('en-US');

  let saved = null, profiles = {}, provider = 'deepseek', fetched = null, busy = false;

  /* ---------- form ---------- */
  const preset = () => core.PROVIDER_BY_ID[provider] || core.PROVIDER_BY_ID.custom;
  const formConfig = () => core.normalizeConfig({provider, format: $('format').value, baseUrl: $('baseUrl').value, model: $('modelName').value, apiKey: $('apiKey').value});
  const same = (a, b) => !!a && !!b && ['provider', 'format', 'baseUrl', 'model', 'apiKey'].every(k => a[k] === b[k]);
  function say(text, kind) { ui.flash($('result'), text, kind); }
  function formError(text) { const n = $('formError'); n.textContent = text || ''; n.hidden = !text; }

  function paintPresets() {
    const box = $('presets');
    box.replaceChildren();
    for (const p of core.PROVIDERS) {
      const b = el('button', null, p.name); b.type = 'button'; b.dataset.id = p.id; b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(p.id === provider)); b.tabIndex = p.id === provider ? 0 : -1;
      // A dot marks the provider whose configuration is the saved, active one.
      if (saved && saved.provider === p.id && core.configured(saved)) { const d = el('i', 'dot'); d.title = '正在使用'; b.append(d); }
      box.append(b);
    }
  }
  function paintModels() {
    const box = $('models'), list = fetched || preset().models, cur = $('modelName').value.trim();
    box.replaceChildren();
    for (const id of list) { const b = el('button', null, id); b.type = 'button'; b.dataset.model = id; b.setAttribute('aria-pressed', String(id === cur)); box.append(b); }
  }
  function paintProvider() {
    const p = preset();
    $('presetNote').textContent = p.note || '';
    const link = $('keyLink');
    if (p.keyUrl) { link.href = p.keyUrl; link.textContent = p.id === 'ollama' ? '怎么放行扩展 ↗' : `去 ${p.name} 拿 Key ↗`; } else { link.removeAttribute('href'); link.textContent = ''; }
    $('apiKey').placeholder = p.needsKey ? '粘贴到这里' : '不需要可以留空';
    $('urlHint').textContent = {openai: '填到 /v1 这一级，不要带 /chat/completions。', anthropic: '填到域名这一级，扩展会自己加 /v1/messages。', gemini: '填到 /v1beta 这一级。'}[$('format').value] || '';
    paintPresets(); paintModels(); paintDirty();
  }
  function fill(cfg) {
    $('format').value = cfg.format; $('baseUrl').value = cfg.baseUrl; $('modelName').value = cfg.model; $('apiKey').value = cfg.apiKey;
  }
  function selectProvider(id) {
    if (!core.PROVIDER_BY_ID[id]) return;
    // Keep what was typed for the provider we are leaving, so coming back does not lose a pasted key.
    profiles[provider] = (({format, baseUrl, model, apiKey}) => ({format, baseUrl, model, apiKey}))(formConfig());
    provider = id; fetched = null;
    const p = core.PROVIDER_BY_ID[id], kept = profiles[id];
    fill(core.normalizeConfig({provider: id, format: kept?.format || p.format, baseUrl: kept?.baseUrl || p.baseUrl, model: kept?.model || p.model, apiKey: kept?.apiKey || ''}));
    formError(''); say('');
    paintProvider(); paintGrant();
    if (p.needsKey && !$('apiKey').value) $('apiKey').focus({preventScroll: true});
  }
  function paintDirty() {
    const dirty = !same(formConfig(), saved);
    $('save').textContent = dirty || !saved ? '保存并授权' : '已保存';
    $('forget').hidden = !(saved?.apiKey || $('apiKey').value);
  }

  /* ---------- permission for the chosen origin only ---------- */
  async function has(cfg) { const o = core.originPattern(cfg.baseUrl); if (!o) return false; try { return await chrome.permissions.contains({origins: [o]}); } catch (_) { return false; } }
  /** Must be called straight from a click: Chrome only shows the prompt during a user gesture. */
  async function request(cfg) {
    const o = core.originPattern(cfg.baseUrl);
    if (!o) return false;
    try { return await chrome.permissions.request({origins: [o]}); } catch (_) { return false; }
  }
  async function paintGrant() {
    const cfg = saved && core.configured(saved) ? saved : null, pill = $('grant'), notice = $('grantNotice');
    if (!cfg) { pill.textContent = ''; notice.hidden = true; return; }
    const ok = await has(cfg), host = core.hostOf(cfg.baseUrl);
    pill.textContent = ok ? `已授权 ${host}` : `未授权 ${host}`;
    pill.classList.toggle('ok', ok);
    notice.hidden = ok;
    $('grantText').textContent = `还没有授权访问 ${host}，所以请求发不出去。浏览器会弹出一个确认框，点「允许」就行。`;
  }

  /* ---------- actions ---------- */
  function checked() {
    const cfg = formConfig(), problem = core.configError(cfg);
    formError(problem);
    return problem ? null : cfg;
  }
  async function lock(btn, label, job) {
    if (busy) return;
    busy = true;
    const old = btn.textContent; btn.disabled = true; btn.textContent = label;
    try { await job(); } finally { busy = false; btn.disabled = false; btn.textContent = old; paintDirty(); }
  }
  async function save() {
    const cfg = checked();
    if (!cfg) return;
    const asked = request(cfg); // first, while the click still counts as a user gesture
    await lock($('save'), '正在保存…', async () => {
      const previous = saved;
      profiles[cfg.provider] = {format: cfg.format, baseUrl: cfg.baseUrl, model: cfg.model, apiKey: cfg.apiKey};
      // Store first: the configuration must not depend on how (or whether) the browser's prompt gets answered.
      await chrome.storage.local.set({aiConfig: cfg, aiProfiles: profiles});
      saved = cfg;
      if (!(await has(cfg))) say(`已保存。浏览器会问你是否允许访问 ${core.hostOf(cfg.baseUrl)}，点「允许」。`);
      const ok = await asked;
      // Give back the previous endpoint's permission once nothing uses it.
      const before = previous && core.originPattern(previous.baseUrl), now = core.originPattern(cfg.baseUrl);
      if (before && before !== now) chrome.permissions.remove({origins: [before]}).catch(() => {});
      paintPresets(); await paintGrant();
      if (!ok) say(`已保存，但还没有授权访问 ${core.hostOf(cfg.baseUrl)}。点下面的「重新授权」。`, 'error');
      else {
        const {aiEnabled} = await chrome.storage.sync.get({aiEnabled: false});
        say(aiEnabled ? '已保存。去 B 站打开一个视频试试。' : '已保存。记得打开最上面的「开启 AI 助手」。', 'ok');
      }
    });
  }
  async function test() {
    const cfg = checked();
    if (!cfg) return;
    const asked = request(cfg);
    await lock($('test'), '正在测试…', async () => {
      if (!(await asked)) { say(`需要先允许扩展访问 ${core.hostOf(cfg.baseUrl)}，才能发测试请求。`, 'error'); return; }
      say('正在请求…');
      let r; try { r = await chrome.runtime.sendMessage({type: 'ai-test', config: cfg}); } catch (e) { r = {ok: false, error: '扩展后台没有回应，刷新这个页面再试。'}; }
      if (r?.ok) say(`连上了，${(r.ms / 1000).toFixed(1)} 秒。${r.model} 回答：${r.text || '（空）'}${same(cfg, saved) ? '' : '　别忘了点「保存并授权」。'}`, 'ok');
      else say(`没连上：${r?.error || '未知错误'}`, 'error');
      paintGrant();
    });
  }
  async function fetchModels() {
    const cfg = formConfig(), origin = core.originPattern(cfg.baseUrl);
    if (!origin) { formError('先填接口地址。'); return; }
    formError('');
    const asked = request(cfg);
    await lock($('fetchModels'), '正在拉取…', async () => {
      if (!(await asked)) { say(`需要先允许扩展访问 ${core.hostOf(cfg.baseUrl)}。`, 'error'); return; }
      let r; try { r = await chrome.runtime.sendMessage({type: 'ai-models', config: cfg}); } catch (e) { r = {ok: false, error: '扩展后台没有回应，刷新这个页面再试。'}; }
      if (!r?.ok) { say(`没拉到：${r?.error || '未知错误'}`, 'error'); return; }
      fetched = r.models;
      if (!$('modelName').value.trim() && fetched[0]) $('modelName').value = fetched[0];
      paintModels();
      say(`拉到 ${fetched.length} 个模型，点一个就填上。`, 'ok');
    });
  }
  async function forget() {
    const origin = saved && core.originPattern(saved.baseUrl), wasActive = saved?.provider === provider;
    delete profiles[provider];
    $('apiKey').value = '';
    if (wasActive) { await chrome.storage.local.remove('aiConfig'); saved = null; if (origin) chrome.permissions.remove({origins: [origin]}).catch(() => {}); }
    await chrome.storage.local.set({aiProfiles: profiles});
    paintProvider(); await paintGrant();
    say(wasActive ? '这个 Key 已经从本机删除，访问授权也收回了。' : '这个 Key 已经从本机删除。', 'ok');
  }

  /* ---------- switches (saved on change) ---------- */
  function paintSettings(s) {
    for (const k of ['aiEnabled', 'aiButton', 'aiAutoRun']) $(k).checked = s[k];
    $('aiDefaultTab').value = s.aiDefaultTab; $('aiBudget').value = s.aiBudget;
  }
  async function paintData() {
    const {aiUsage, aiCache} = await chrome.storage.local.get(['aiUsage', 'aiCache']);
    const u = aiUsage && typeof aiUsage === 'object' ? aiUsage : null;
    $('usage').textContent = u && u.requests ? `${num(u.requests)} 次请求，输入 ${num(u.input)}、输出 ${num(u.output)} tokens${u.since ? `（从 ${new Date(u.since).toLocaleDateString('zh-CN')} 算起）` : ''}` : '还没有用过。';
    const n = Object.keys(aiCache?.items || {}).length;
    $('cache').textContent = n ? `已缓存 ${n} 条结果。同一个视频、同一项、同一个模型只算一次，再打开直接显示。` : '同一个视频、同一项、同一个模型只算一次，再打开直接显示。';
    $('resetUsage').disabled = !(u && u.requests); $('clearCache').disabled = !n;
  }

  /* ---------- wiring ---------- */
  async function init() {
    for (const f of core.FORMATS) { const o = el('option', null, core.FORMAT_LABEL[f]); o.value = f; $('format').append(o); }
    const [{aiConfig, aiProfiles}, sync] = await Promise.all([chrome.storage.local.get(['aiConfig', 'aiProfiles']), chrome.storage.sync.get(core.defaults)]);
    profiles = aiProfiles && typeof aiProfiles === 'object' ? {...aiProfiles} : {};
    saved = aiConfig ? core.normalizeConfig(aiConfig) : null;
    if (saved) { provider = saved.provider; fill(saved); }
    else { const p = core.PROVIDER_BY_ID[provider]; fill(core.normalizeConfig({provider, ...(profiles[provider] || {}), format: p.format, baseUrl: profiles[provider]?.baseUrl || p.baseUrl, model: profiles[provider]?.model || p.model})); }
    paintProvider(); paintSettings(core.settings(sync)); paintGrant(); paintData();

    $('presets').addEventListener('click', e => { const b = e.target.closest('button[data-id]'); if (b) selectProvider(b.dataset.id); });
    $('presets').addEventListener('keydown', e => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      const i = core.PROVIDERS.findIndex(p => p.id === provider), step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
      selectProvider(core.PROVIDERS[(i + step + core.PROVIDERS.length) % core.PROVIDERS.length].id);
      $('presets').querySelector('[aria-checked=true]')?.focus();
    });
    $('models').addEventListener('click', e => { const b = e.target.closest('button[data-model]'); if (b) { $('modelName').value = b.dataset.model; paintModels(); paintDirty(); } });
    for (const id of ['apiKey', 'modelName', 'baseUrl']) $(id).addEventListener('input', () => { formError(''); paintDirty(); if (id === 'modelName') paintModels(); });
    $('format').addEventListener('change', paintProvider);
    $('reveal').addEventListener('click', () => { const show = $('apiKey').type === 'password'; $('apiKey').type = show ? 'text' : 'password'; $('reveal').textContent = show ? '隐藏' : '显示'; $('reveal').setAttribute('aria-pressed', String(show)); });
    $('save').addEventListener('click', save);
    $('test').addEventListener('click', test);
    $('fetchModels').addEventListener('click', fetchModels);
    $('forget').addEventListener('click', forget);
    $('grantBtn').addEventListener('click', async () => { if (saved && await request(saved)) say('授权好了。', 'ok'); paintGrant(); });
    for (const k of ['aiEnabled', 'aiButton', 'aiAutoRun']) $(k).addEventListener('change', () => chrome.storage.sync.set({[k]: $(k).checked}));
    $('aiDefaultTab').addEventListener('change', () => chrome.storage.sync.set({aiDefaultTab: $('aiDefaultTab').value}));
    $('aiBudget').addEventListener('change', () => {
      const v = Math.round(Number($('aiBudget').value)), ok = Number.isFinite(v) && v >= core.BUDGET_MIN && v <= core.BUDGET_MAX;
      const next = ok ? v : core.defaults.aiBudget;
      $('aiBudget').value = next; chrome.storage.sync.set({aiBudget: next});
    });
    $('resetUsage').addEventListener('click', async () => { await chrome.runtime.sendMessage({type: 'ai-usage-reset'}).catch(() => {}); paintData(); });
    $('clearCache').addEventListener('click', async () => { await chrome.runtime.sendMessage({type: 'ai-cache-clear'}).catch(() => {}); paintData(); });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && (ch.aiUsage || ch.aiCache)) paintData();
      if (area === 'sync' && Object.keys(ch).some(k => k in core.defaults)) chrome.storage.sync.get(core.defaults).then(v => paintSettings(core.settings(v)));
    });
    chrome.permissions.onAdded?.addListener(paintGrant); chrome.permissions.onRemoved?.addListener(paintGrant);
  }
  init().catch(e => { formError(`设置页没能读到存储：${e?.message || e}`); });
})();
