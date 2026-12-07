/* AI 助手 settings page: pick a provider, paste a key, grant the one origin, test it.
 * The key is written to chrome.storage.local only (`aiConfig`, plus `aiProfiles` so switching providers
 * keeps each one's key). The speech-recognition service has its own form (`aiAsrConfig`, local too).
 * Switches below the forms save on change to chrome.storage.sync. */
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
    paintWebSupport();
  }
  function paintWebSupport() {
    const supported = saved && core.webSearchTool(saved);
    $('webSupport').textContent = supported ? '当前模型可联网。联网结果会在下次生成时重新查询。' : '可用于 DeepSeek 官方 deepseek-flash 和 Claude 官方接口。';
    $('aiWeb').disabled = !supported && !$('aiWeb').checked;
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
      if (before && before !== now && before !== core.originPattern(asrSaved?.baseUrl)) chrome.permissions.remove({origins: [before]}).catch(() => {});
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
    if (wasActive) { await chrome.storage.local.remove('aiConfig'); saved = null; if (origin && origin !== core.originPattern(asrSaved?.baseUrl)) chrome.permissions.remove({origins: [origin]}).catch(() => {}); }
    await chrome.storage.local.set({aiProfiles: profiles});
    paintProvider(); await paintGrant();
    say(wasActive ? '这个 Key 已经从本机删除，访问授权也收回了。' : '这个 Key 已经从本机删除。', 'ok');
  }

  /* ---------- speech recognition ---------- */
  let asrSaved = null, asrProvider = 'groq', asrProfiles = {};
  const asrPreset = () => core.ASR_BY_ID[asrProvider] || core.ASR_BY_ID.custom;
  const asrForm = () => core.normalizeAsrConfig({provider: asrProvider, baseUrl: $('asrBase').value, model: $('asrModel').value, apiKey: $('asrKey').value});
  const asrSay = (text, kind) => ui.flash($('asrResult'), text, kind);
  const asrErr = text => { const n = $('asrError'); n.textContent = text || ''; n.hidden = !text; };
  function paintAsr() {
    const box = $('asrPresets'), p = asrPreset();
    $('asrModelRow').hidden = p.format === 'deepseek';
    $('asrBase').readOnly = p.format === 'deepseek';
    $('asrUrlHint').textContent = p.format === 'deepseek' ? '官方转写接口 /v1/tools/asr。' : p.format === 'gemini' ? '填到 /v1beta 这一级。' : 'OpenAI 兼容接口填到 /v1 这一级。';
    box.replaceChildren();
    for (const x of core.ASR_PROVIDERS) {
      const b = el('button', null, x.name); b.type = 'button'; b.dataset.id = x.id; b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(x.id === asrProvider)); b.tabIndex = x.id === asrProvider ? 0 : -1;
      if (asrSaved && asrSaved.provider === x.id && !core.asrConfigError(asrSaved, saved)) { const d = el('i', 'dot'); d.title = '正在使用'; b.append(d); }
      box.append(b);
    }
    $('asrNote').textContent = p.note || '';
    const link = $('asrKeyLink');
    if (p.keyUrl) { link.href = p.keyUrl; link.textContent = `去 ${p.name} 拿 Key ↗`; } else { link.removeAttribute('href'); link.textContent = ''; }
    const shared = saved && core.originPattern(saved.baseUrl) && core.originPattern(saved.baseUrl) === core.originPattern($('asrBase').value.trim());
    $('asrKey').placeholder = shared ? '留空就用上面模型的 Key' : p.id === 'custom' ? '不需要可以留空' : '粘贴到这里';
    $('asrKeyHint').textContent = shared ? '和上面的模型是同一家，留空会直接用那边的 Key。' : '只存在这台电脑的浏览器里，不会同步。';
    const models = $('asrModels'), cur = $('asrModel').value.trim();
    models.replaceChildren();
    for (const id of p.models) { const b = el('button', null, id); b.type = 'button'; b.dataset.model = id; b.setAttribute('aria-pressed', String(id === cur)); models.append(b); }
    $('asrForget').hidden = !(asrSaved || $('asrKey').value);
    const dirty = JSON.stringify(asrForm()) !== JSON.stringify(asrSaved);
    $('asrSave').textContent = dirty || !asrSaved ? '保存并授权' : '已保存';
  }
  function asrFill(c) { $('asrBase').value = c.baseUrl; $('asrModel').value = c.model; $('asrKey').value = c.apiKey; }
  function asrSelect(id) {
    if (!core.ASR_BY_ID[id]) return;
    asrProfiles[asrProvider] = (({baseUrl, model, apiKey}) => ({baseUrl, model, apiKey}))(asrForm());
    asrProvider = id;
    const p = core.ASR_BY_ID[id], kept = asrProfiles[id];
    asrFill(core.normalizeAsrConfig({provider: id, baseUrl: kept?.baseUrl || p.baseUrl, model: kept?.model || p.model, apiKey: kept?.apiKey || ''}));
    asrErr(''); asrSay(''); paintAsr(); paintAsrGrant();
  }
  async function paintAsrGrant() {
    const pill = $('asrGrant');
    if (!asrSaved || core.asrConfigError(asrSaved, saved)) { pill.textContent = ''; return; }
    const ok = await has(asrSaved), host = core.hostOf(asrSaved.baseUrl);
    pill.textContent = ok ? `已授权 ${host}` : `未授权 ${host}`; pill.classList.toggle('ok', ok);
  }
  function asrChecked() { const c = asrForm(), problem = core.asrConfigError(c, saved); asrErr(problem); return problem ? null : c; }
  async function asrSave() {
    const c = asrChecked(); if (!c) return;
    const asked = request(c);
    await lock($('asrSave'), '正在保存…', async () => {
      const before = asrSaved && core.originPattern(asrSaved.baseUrl), main = saved && core.originPattern(saved.baseUrl);
      asrProfiles[c.provider] = {baseUrl: c.baseUrl, model: c.model, apiKey: c.apiKey};
      await chrome.storage.local.set({aiAsrConfig: c, aiAsrProfiles: asrProfiles});
      asrSaved = c;
      asrProvider = c.provider; asrFill(c);
      const ok = await asked, now = core.originPattern(c.baseUrl);
      if (before && before !== now && before !== main) chrome.permissions.remove({origins: [before]}).catch(() => {});
      paintAsr(); await paintAsrGrant();
      asrSay(ok ? '已保存。去一个没字幕的视频试试。' : `已保存，但还没有授权访问 ${core.hostOf(c.baseUrl)}，再点一次「保存并授权」。`, ok ? 'ok' : 'error');
    });
  }
  async function asrTest() {
    const c = asrChecked(); if (!c) return;
    const asked = request(c);
    await lock($('asrTest'), '正在测试…', async () => {
      if (!(await asked)) { asrSay(`需要先允许扩展访问 ${core.hostOf(c.baseUrl)}。`, 'error'); return; }
      let r; try { r = await chrome.runtime.sendMessage({type: 'ai-asr-test', config: {...c, apiKey: core.asrKey(c, saved)}}); } catch (_) { r = {ok: false, error: '扩展后台没有回应，刷新这个页面再试。'}; }
      if (r?.ok) asrSay(`连上了，${(r.ms / 1000).toFixed(1)} 秒，${r.model} 能用。${JSON.stringify(c) === JSON.stringify(asrSaved) ? '' : '　别忘了点「保存并授权」。'}`, 'ok');
      else asrSay(`没连上：${r?.error || '未知错误'}`, 'error');
      paintAsrGrant();
    });
  }
  async function asrForgetIt() {
    const origin = asrSaved && core.originPattern(asrSaved.baseUrl), main = saved && core.originPattern(saved.baseUrl);
    delete asrProfiles[asrProvider];
    await chrome.storage.local.remove('aiAsrConfig'); await chrome.storage.local.set({aiAsrProfiles: asrProfiles});
    if (origin && origin !== main) chrome.permissions.remove({origins: [origin]}).catch(() => {});
    asrSaved = null; $('asrKey').value = '';
    paintAsr(); paintAsrGrant(); asrSay('语音识别的设置已经删除。', 'ok');
  }

  /* ---------- switches (saved on change) ---------- */
  const SWITCHES = ['aiEnabled', 'aiButton', 'aiAutoRun', 'aiOneClick', 'aiAsrAuto', 'aiFeed', 'aiWeb'];
  function paintSettings(s) {
    for (const k of SWITCHES) $(k).checked = s[k];
    paintWebSupport();
    $('aiDefaultTab').value = s.aiDefaultTab; $('aiBudget').value = s.aiBudget;
    $('aiThinking').value = s.aiThinking; $('aiDetail').value = s.aiDetail;
  }
  async function paintData() {
    const {aiUsage, aiCache, aiAsrCache} = await chrome.storage.local.get(['aiUsage', 'aiCache', 'aiAsrCache']);
    const u = aiUsage && typeof aiUsage === 'object' ? aiUsage : null;
    $('usage').textContent = u && u.requests ? `${num(u.requests)} 次请求，输入 ${num(u.input)}、输出 ${num(u.output)} tokens${u.since ? `（从 ${new Date(u.since).toLocaleDateString('zh-CN')} 算起）` : ''}` : '还没有用过。';
    const n = Object.keys(aiCache?.items || {}).length, a = Object.keys(aiAsrCache?.items || {}).length;
    $('cache').textContent = `${n || a ? `已缓存 ${n} 条结果${a ? `、${a} 个视频的听写字幕` : ''}。` : ''}同一个视频、同一项、同一个模型只算一次，再打开直接显示。`;
    $('resetUsage').disabled = !(u && u.requests); $('clearCache').disabled = !(n || a);
  }

  /* ---------- wiring ---------- */
  async function init() {
    for (const f of core.FORMATS) { const o = el('option', null, core.FORMAT_LABEL[f]); o.value = f; $('format').append(o); }
    for (const t of core.THINKING) { const o = el('option', null, core.THINKING_LABEL[t]); o.value = t; $('aiThinking').append(o); }
    for (const d of core.DETAILS) { const o = el('option', null, core.DETAIL_LABEL[d]); o.value = d; $('aiDetail').append(o); }
    for (const b of core.BUDGETS) { const o = el('option'); o.value = String(b); $('budgets').append(o); }
    const [{aiConfig, aiProfiles, aiAsrConfig, aiAsrProfiles}, sync] = await Promise.all([chrome.storage.local.get(['aiConfig', 'aiProfiles', 'aiAsrConfig', 'aiAsrProfiles']), chrome.storage.sync.get(core.defaults)]);
    asrProfiles = aiAsrProfiles && typeof aiAsrProfiles === 'object' ? {...aiAsrProfiles} : {};
    asrSaved = aiAsrConfig ? core.normalizeAsrConfig(aiAsrConfig) : null;
    if (asrSaved) { asrProvider = asrSaved.provider; asrFill(asrSaved); }
    else { const p = core.ASR_BY_ID[asrProvider]; asrFill(core.normalizeAsrConfig({provider: asrProvider, baseUrl: p.baseUrl, model: p.model, ...(asrProfiles[asrProvider] || {})})); }
    profiles = aiProfiles && typeof aiProfiles === 'object' ? {...aiProfiles} : {};
    saved = aiConfig ? core.normalizeConfig(aiConfig) : null;
    if (saved) { provider = saved.provider; fill(saved); }
    else { const p = core.PROVIDER_BY_ID[provider]; fill(core.normalizeConfig({provider, ...(profiles[provider] || {}), format: p.format, baseUrl: profiles[provider]?.baseUrl || p.baseUrl, model: profiles[provider]?.model || p.model})); }
    paintProvider(); paintSettings(core.settings(sync)); paintGrant(); paintData(); paintAsr(); paintAsrGrant();
    // Opened from the video page's "设置语音识别": go straight there.
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({block: 'start'});
    window.addEventListener('hashchange', () => document.getElementById(location.hash.slice(1))?.scrollIntoView({block: 'start', behavior: 'smooth'}));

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
    for (const k of SWITCHES) $(k).addEventListener('change', () => chrome.storage.sync.set({[k]: $(k).checked}));
    for (const k of ['aiDefaultTab', 'aiThinking', 'aiDetail']) $(k).addEventListener('change', () => chrome.storage.sync.set({[k]: $(k).value}));
    $('asrPresets').addEventListener('click', e => { const b = e.target.closest('button[data-id]'); if (b) asrSelect(b.dataset.id); });
    $('asrPresets').addEventListener('keydown', e => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      const list = core.ASR_PROVIDERS, i = list.findIndex(p => p.id === asrProvider), step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
      asrSelect(list[(i + step + list.length) % list.length].id);
      $('asrPresets').querySelector('[aria-checked=true]')?.focus();
    });
    $('asrModels').addEventListener('click', e => { const b = e.target.closest('button[data-model]'); if (b) { $('asrModel').value = b.dataset.model; paintAsr(); } });
    for (const id of ['asrKey', 'asrModel', 'asrBase']) $(id).addEventListener('input', () => { asrErr(''); paintAsr(); });
    $('asrReveal').addEventListener('click', () => { const show = $('asrKey').type === 'password'; $('asrKey').type = show ? 'text' : 'password'; $('asrReveal').textContent = show ? '隐藏' : '显示'; $('asrReveal').setAttribute('aria-pressed', String(show)); });
    $('asrSave').addEventListener('click', asrSave);
    $('asrTest').addEventListener('click', asrTest);
    $('asrForget').addEventListener('click', asrForgetIt);
    $('aiBudget').addEventListener('change', () => {
      const v = Math.round(Number($('aiBudget').value)), ok = Number.isFinite(v) && v >= core.BUDGET_MIN && v <= core.BUDGET_MAX;
      const next = ok ? v : core.defaults.aiBudget;
      $('aiBudget').value = next; chrome.storage.sync.set({aiBudget: next});
    });
    $('resetUsage').addEventListener('click', async () => { await chrome.runtime.sendMessage({type: 'ai-usage-reset'}).catch(() => {}); paintData(); });
    $('clearCache').addEventListener('click', async () => { await chrome.runtime.sendMessage({type: 'ai-cache-clear'}).catch(() => {}); paintData(); });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && (ch.aiUsage || ch.aiCache || ch.aiAsrCache)) paintData();
      if (area === 'sync' && Object.keys(ch).some(k => k in core.defaults)) chrome.storage.sync.get(core.defaults).then(v => paintSettings(core.settings(v)));
    });
    const grants = () => { paintGrant(); paintAsrGrant(); };
    chrome.permissions.onAdded?.addListener(grants); chrome.permissions.onRemoved?.addListener(grants);
  }
  init().catch(e => { formError(`设置页没能读到存储：${e?.message || e}`); });
})();
