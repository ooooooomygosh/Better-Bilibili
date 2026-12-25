/* AI setup: model and speech credentials stay in local storage. Only feature preferences sync. */
'use strict';
(function () {
  const core = globalThis.__BTR_AI_CORE__, ui = globalThis.__BTR_UI__;
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const num = n => Number(n || 0).toLocaleString('en-US');
  const SWITCHES = ['aiEnabled', 'aiButton', 'aiAutoRun', 'aiOneClick', 'aiAsrAuto', 'aiFeed', 'aiWeb'];
  const SELECTS = ['aiDefaultTab', 'aiThinking', 'aiDetail'];
  const ENDPOINT_ERROR = /接口地址|网址|https/;
  let settings = core.settings(), busy = false;
  let saved = null, profiles = {}, provider = 'deepseek', fetched = null, modelAccess = false;
  let asrSaved = null, asrProfiles = {}, asrProvider = 'groq', asrAccess = false;
  let searchKey = '', searchAccess = false;
  const drafts = {}, audioDrafts = {};

  const same = (a, b) => !!a && !!b && ['provider', 'format', 'baseUrl', 'model', 'apiKey'].every(k => a[k] === b[k]);
  const formConfig = () => core.normalizeConfig({provider, format: $('format').value, baseUrl: $('baseUrl').value, model: $('modelName').value, apiKey: $('apiKey').value});
  const asrForm = () => core.normalizeAsrConfig({provider: asrProvider, baseUrl: $('asrBase').value, model: $('asrModel').value, apiKey: $('asrKey').value});
  const preset = () => core.PROVIDER_BY_ID[provider];
  const asrPreset = () => core.ASR_BY_ID[asrProvider];
  const say = (text, kind) => ui.flash($('result'), text, kind);
  const asrSay = (text, kind) => ui.flash($('asrResult'), text, kind);
  function problemAt(id, text) {
    $(id).textContent = text || '';
    $(id).hidden = !text;
  }
  const formError = text => problemAt('formError', text);
  const asrErr = text => problemAt('asrError', text);

  function choices(box, all, current, active) {
    const focused = box.contains(document.activeElement);
    box.replaceChildren();
    for (const p of all) {
      const b = el('button', null, p.name);
      b.type = 'button';
      b.dataset.id = p.id;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(p.id === current));
      b.tabIndex = p.id === current ? 0 : -1;
      if (p.id === active) {
        const d = el('i', 'dot');
        d.title = '当前生效';
        d.setAttribute('aria-hidden', 'true');
        b.setAttribute('aria-description', '当前生效的服务商');
        b.append(d);
      }
      box.append(b);
    }
    if (focused) box.querySelector('[aria-checked=true]')?.focus({preventScroll: true});
  }

  function modelChoices(box, models, current) {
    const focused = box.contains(document.activeElement);
    box.replaceChildren();
    for (const id of models) {
      const b = el('button', null, id);
      b.type = 'button';
      b.dataset.model = id;
      b.setAttribute('aria-pressed', String(id === current));
      box.append(b);
    }
    if (focused) box.querySelector('[aria-pressed=true]')?.focus({preventScroll: true});
  }

  function keyLink(id, p) {
    const link = $(id);
    if (!p.keyUrl) { link.removeAttribute('href'); link.textContent = ''; return; }
    link.href = p.keyUrl;
    link.textContent = p.id === 'ollama' ? 'Ollama 放行说明 ↗' : '获取 API Key ↗';
    link.setAttribute('aria-label', p.id === 'ollama' ? '打开 Ollama 放行说明' : `在 ${p.name} 获取 API Key（打开新标签）`);
  }

  function keyVisibility(input, button, show, purpose) {
    $(input).type = show ? 'text' : 'password';
    const label = show ? '隐藏' : '显示';
    $(button).textContent = label;
    $(button).setAttribute('aria-label', `${label}${purpose} API Key`);
    $(button).setAttribute('aria-pressed', String(show));
  }
  const reveal = show => keyVisibility('apiKey', 'reveal', show, '对话');
  const asrReveal = show => keyVisibility('asrKey', 'asrReveal', show, '听写');
  const searchReveal = show => keyVisibility('searchKey', 'searchReveal', show, 'Keenable');

  const paintModels = () => modelChoices($('models'), fetched || preset().models, $('modelName').value.trim());
  const paintAsrModels = () => modelChoices($('asrModels'), asrPreset().models, $('asrModel').value.trim());
  function paintProvider() {
    const p = preset();
    $('presetNote').textContent = p.note || '';
    $('apiKey').placeholder = p.needsKey ? '填入服务商提供的密钥' : '可留空';
    $('urlHint').textContent = {openai: '填写服务的基础地址，省略 /chat/completions。', anthropic: '填写域名，扩展会加上 /v1/messages。', gemini: '地址写到 /v1beta。'}[$('format').value] || '';
    keyLink('keyLink', p);
    choices($('presets'), core.PROVIDERS, provider, saved?.provider);
    paintModels();
    paintState();
  }

  function paintAsr() {
    const p = asrPreset();
    $('asrModelRow').hidden = p.format === 'deepseek';
    $('asrBase').readOnly = p.format === 'deepseek';
    $('asrUrlHint').textContent = p.format === 'deepseek' ? '固定使用 DeepSeek 官方 /v1/tools/asr 转写接口。'
      : p.format === 'gemini' ? '地址写到 /v1beta。' : '填写 OpenAI 兼容服务的基础地址，省略 /audio/transcriptions。';
    $('asrNote').textContent = {
      deepseek: '使用 DeepSeek 的语音转写接口。若对话模型也接入 DeepSeek 官方地址，可复用 Key。字幕时间按音频分段估算。',
      groq: '使用 Whisper 听写。服务可返回分段时间，方便跳转。',
      openai: '选 whisper-1 可保留分段时间。未返回时间的模型使用音频分段估算。',
      siliconflow: '使用 SenseVoice 或 TeleSpeech。字幕时间按音频分段估算。',
      gemini: '由 Gemini 根据音频生成带时间的逐字稿。',
      custom: '填写支持 /audio/transcriptions 的服务。可接入本机的 Whisper 服务。'
    }[p.id] || '';
    keyLink('asrKeyLink', p);
    choices($('asrPresets'), core.ASR_PROVIDERS, asrProvider, asrSaved?.provider);
    paintAsrModels();
    paintState();
  }

  function fill(cfg) {
    $('format').value = cfg.format;
    $('baseUrl').value = cfg.baseUrl;
    $('modelName').value = cfg.model;
    $('apiKey').value = cfg.apiKey;
  }
  function asrFill(cfg) {
    $('asrBase').value = cfg.baseUrl;
    $('asrModel').value = cfg.model;
    $('asrKey').value = cfg.apiKey;
  }
  const mainProfile = ({format, baseUrl, model, apiKey}) => ({format, baseUrl, model, apiKey});
  const audioProfile = ({baseUrl, model, apiKey}) => ({baseUrl, model, apiKey});
  function selectProvider(id) {
    if (busy || !core.PROVIDER_BY_ID[id] || provider === id) return;
    drafts[provider] = mainProfile(formConfig());
    provider = id;
    fetched = null;
    const p = preset();
    fill(core.normalizeConfig({provider, format: p.format, baseUrl: p.baseUrl, model: p.model, ...profiles[provider], ...drafts[provider]}));
    reveal(false);
    $('modelAdvanced').open = id === 'custom';
    formError('');
    say('');
    paintProvider();
  }

  function selectAsr(id) {
    if (busy || !core.ASR_BY_ID[id] || asrProvider === id) return;
    audioDrafts[asrProvider] = audioProfile(asrForm());
    asrProvider = id;
    const p = asrPreset();
    asrFill(core.normalizeAsrConfig({provider: asrProvider, baseUrl: p.baseUrl, model: p.model, ...asrProfiles[asrProvider], ...audioDrafts[asrProvider]}));
    asrReveal(false);
    $('asrAdvanced').open = id === 'custom';
    asrErr('');
    asrSay('');
    paintAsr();
  }

  const modelLabel = cfg => `${core.PROVIDER_BY_ID[cfg.provider]?.name || '自定义'} · ${cfg.model}`;
  const asrLabel = cfg => core.ASR_BY_ID[cfg.provider]?.name || '自定义';
  function capability(id, label, ready) {
    $(id).textContent = label;
    $(id).toggleAttribute('data-ready', ready);
  }

  function paintState() {
    const main = formConfig(), audio = asrForm();
    const mainReady = !!(saved && core.configured(saved)), audioReady = !!(asrSaved && !core.asrConfigError(asrSaved, saved));
    const modelChanged = !same(main, saved), audioChanged = !same(audio, asrSaved);
    const sameKey = !audio.apiKey && !!core.asrKey(audio, saved);
    const ownSearch = !!(mainReady && core.webSearchTool(saved)), viaSearch = mainReady && !ownSearch;
    $('overviewState').textContent = settings.aiEnabled
      ? mainReady && modelAccess ? '在视频页打开助手，或在首页按主题找视频。' : 'AI 开关已开启。对话模型可在保存并授权后使用。'
      : '先配置服务，再开启视频助手和首页 AI 推荐。';
    capability('overviewModel', mainReady ? modelAccess ? modelLabel(saved) : '待授权' : '待配置', mainReady && modelAccess);
    capability('overviewAsr', audioReady ? asrAccess ? asrLabel(asrSaved) : '待授权' : asrSaved ? '请检查配置' : '可选', audioReady && asrAccess);
    const webReady = settings.aiWeb && (ownSearch || viaSearch && searchAccess);
    capability('overviewWeb', !mainReady ? '待配置' : !settings.aiWeb ? '可启用' : webReady ? '已允许' : '待授权', webReady);
    $('webSupport').textContent = ownSearch ? `${saved.model} 自带网页搜索，速览和追问都能用。`
      : viaSearch ? `${saved.model} 没有自带搜索，追问时改用 Keenable 搜网页。` : '先配置对话模型。';
    $('webFoot').textContent = viaSearch ? '搜索词由你的模型写好再发给 Keenable，字幕和视频地址不会发过去。Keenable 会记录搜索词。'
      : '开启后，服务商可能用视频信息或你的问题生成搜索词。你可以打开回答中的来源检查原文。';
    $('aiWeb').disabled = !mainReady && !settings.aiWeb;
    $('searchRow').hidden = !viaSearch || !settings.aiWeb;
    $('webNotice').hidden = !viaSearch || !settings.aiWeb || searchAccess;
    const typed = $('searchKey').value.trim();
    $('searchSave').textContent = typed === searchKey ? searchKey ? '已保存' : '保存' : typed ? '保存' : '清除';
    $('searchSave').disabled = typed === searchKey;
    $('modelDraft').textContent = saved
      ? modelChanged ? `当前仍使用 ${modelLabel(saved)}，修改保存后生效。` : `生效配置 · ${modelLabel(saved)}`
      : '保存前，可先测试这份配置。';
    $('asrDraft').textContent = asrSaved
      ? audioChanged ? `当前听写服务仍是 ${asrLabel(asrSaved)}，修改保存后生效。` : `生效配置 · ${asrLabel(asrSaved)}`
      : '按需接入，与对话模型分别设置。';
    $('asrKey').placeholder = sameKey ? '留空复用对话模型的 Key' : audio.provider === 'custom' ? '可留空' : '填入听写服务的密钥';
    const sharesOrigin = saved && core.originPattern(saved.baseUrl) && core.originPattern(saved.baseUrl) === core.originPattern(audio.baseUrl);
    $('asrKeyHint').textContent = sharesOrigin
      ? audio.apiKey ? '已填写独立的听写 Key。清空可复用已保存的对话 Key。'
        : sameKey ? '将使用已保存的对话 Key。也可以单独填入这个服务的 Key。' : '同一接口可以复用对话 Key。请先保存对话模型的 Key。'
      : '听写 Key 保存在此浏览器，与对话模型分开。';

    if (!busy) {
      $('save').textContent = modelChanged || !modelAccess ? '保存并授权' : '已保存';
      $('asrSave').textContent = audioChanged || !asrAccess ? '保存并授权' : '已保存';
      $('save').disabled = !modelChanged && modelAccess;
      $('asrSave').disabled = !audioChanged && asrAccess;
    }
    $('forget').hidden = !(profiles[provider]?.apiKey || main.apiKey || (saved?.provider === provider && saved.apiKey));
    $('asrForget').hidden = !(asrProfiles[asrProvider] || audio.apiKey || asrSaved?.provider === asrProvider);
  }

  /* Request only the currently selected service's host, and only in the button handler. */
  const permission = cfg => ({origins: [core.originPattern(cfg.baseUrl)]});
  const has = cfg => chrome.permissions.contains(permission(cfg)).catch(() => false);
  const request = cfg => chrome.permissions.request(permission(cfg)).catch(() => false);
  function paintGrant(pillId, noticeId, textId, cfg, authorized) {
    const host = cfg && core.hostOf(cfg.baseUrl);
    $(pillId).textContent = host ? (authorized ? `已授权 · ${host}` : `待授权 · ${host}`) : '';
    $(pillId).classList.toggle('ok', !!host && authorized);
    $(noticeId).hidden = !host || authorized;
    $(textId).textContent = host ? `允许扩展访问 ${host} 后，此服务才能接收请求。` : '';
  }

  let grantRun = 0;
  async function paintGrants() {
    const run = ++grantRun;
    const main = saved && core.configured(saved) ? saved : null;
    const audio = asrSaved && !core.asrConfigError(asrSaved, saved) ? asrSaved : null;
    const [canChat, canHear, canSearch] = await Promise.all([main ? has(main) : false, audio ? has(audio) : false,
      chrome.permissions.contains({origins: [core.SEARCH.origin]}).catch(() => false)]);
    if (run !== grantRun) return;
    modelAccess = canChat;
    asrAccess = canHear;
    searchAccess = canSearch;
    paintGrant('grant', 'grantNotice', 'grantText', main, modelAccess);
    paintGrant('asrGrant', 'asrGrantNotice', 'asrGrantText', audio, asrAccess);
    paintState();
  }

  function releaseOld(before, after, other) {
    const prev = before && core.originPattern(before.baseUrl);
    if (prev && prev !== core.originPattern(after?.baseUrl) && prev !== core.originPattern(other?.baseUrl)) {
      chrome.permissions.remove({origins: [prev]}).catch(() => {});
    }
  }

  const LOCK_BUTTONS = ['save', 'test', 'forget', 'grantBtn', 'asrSave', 'asrTest', 'asrForget', 'asrGrantBtn'];
  async function lock(btn, label, report, job) {
    if (busy) return;
    busy = true;
    const old = btn.textContent, focus = document.activeElement === btn;
    for (const id of LOCK_BUTTONS) $(id).disabled = true;
    $('modelFields').disabled = $('asrFields').disabled = true;
    btn.textContent = label;
    try { await job(); }
    catch (_) { report('操作未完成。请重试。如果问题持续，请刷新设置页。', 'error'); }
    finally {
      busy = false;
      btn.textContent = old;
      $('modelFields').disabled = $('asrFields').disabled = false;
      for (const id of LOCK_BUTTONS) $(id).disabled = false;
      paintState();
      if (focus && document.activeElement === document.body) {
        const alt = btn.closest('#asr') ? $('asrTest') : $('test');
        (btn.disabled || btn.hidden || !btn.getClientRects().length ? alt : btn).focus({preventScroll: true});
      }
    }
  }

  function validate(cfg, error, advanced) {
    const isAudio = advanced === 'asrAdvanced';
    const problem = isAudio ? core.asrConfigError(cfg, saved) : core.configError(cfg);
    error(problem);
    if (ENDPOINT_ERROR.test(problem)) $(advanced).open = true;
    return !problem;
  }

  async function send(msg) {
    try { return await chrome.runtime.sendMessage(msg); }
    catch (_) { return {ok: false, error: '扩展后台没有回应。请刷新设置页后重试。'}; }
  }

  function testError(result, key) {
    const raw = core.redact(result?.error || '服务商没有返回错误详情。', key).slice(0, 500);
    if (/\b401\b/.test(raw)) return `Key 未通过验证。请检查 Key 是否有效、是否属于这个服务商。\n${raw}`;
    if (/\b403\b/.test(raw)) return `服务拒绝访问。请检查模型权限、账号状态或本地服务限制。\n${raw}`;
    if (/\b404\b/.test(raw)) return `找不到接口或模型。请核对接口地址、格式和模型名。\n${raw}`;
    if (/\b429\b/.test(raw)) return `请求受限。请检查服务商额度、余额或频率限制。\n${raw}`;
    return raw;
  }

  async function save() {
    const cfg = formConfig();
    if (!validate(cfg, formError, 'modelAdvanced')) return;
    await lock($('save'), '正在保存…', say, async () => {
      const asked = request(cfg);
      const next = {...profiles, [cfg.provider]: mainProfile(cfg)};
      await chrome.storage.local.set({aiConfig: cfg, aiProfiles: next});
      const before = saved;
      saved = cfg;
      profiles = next;
      delete drafts[cfg.provider];
      const authorized = await asked;
      releaseOld(before, cfg, asrSaved);
      paintProvider();
      paintAsr();
      await paintGrants();
      say(authorized || modelAccess ? '对话配置已保存。' : '配置已保存，仍需授权访问接口。', authorized || modelAccess ? 'ok' : 'error');
    });
  }

  async function test() {
    const cfg = formConfig();
    if (!validate(cfg, formError, 'modelAdvanced')) return;
    await lock($('test'), '正在测试…', say, async () => {
      if (!(await request(cfg))) { say('扩展还没有接口访问权限。允许后再测试。', 'error'); return; }
      say('正在等待服务商回复…');
      const r = await send({type: 'ai-test', config: cfg});
      const model = core.redact(r?.model || cfg.model, cfg.apiKey);
      if (r?.ok) say(`连接成功 · ${model} · ${(r.ms / 1000).toFixed(1)} 秒。${same(cfg, saved) ? '' : ' 保存后视频助手与首页推荐才会使用这份配置。'}`, 'ok');
      else say(testError(r, cfg.apiKey), 'error');
      await paintGrants();
    });
  }

  async function fetchModels() {
    const cfg = formConfig(), problem = core.configError(cfg);
    if (ENDPOINT_ERROR.test(problem)) { formError(problem); $('modelAdvanced').open = true; return; }
    formError('');
    await lock($('fetchModels'), '正在获取…', say, async () => {
      if (!(await request(cfg))) { say('扩展还没有接口访问权限。允许后再获取模型。', 'error'); return; }
      const r = await send({type: 'ai-models', config: cfg});
      if (!r?.ok) { say(testError(r, cfg.apiKey), 'error'); return; }
      fetched = r.models;
      if (!$('modelName').value.trim() && fetched[0]) $('modelName').value = fetched[0];
      paintModels();
      say(`已获取 ${fetched.length} 个模型。选择列表中的模型，或直接输入模型名。`, 'ok');
    });
  }

  async function forget() {
    await lock($('forget'), '正在清除…', say, async () => {
      const old = saved?.provider === provider ? saved : null;
      const next = {...profiles};
      delete next[provider];
      await chrome.storage.local.set({aiProfiles: next, ...(old ? {aiConfig: null} : {})});
      profiles = next;
      delete drafts[provider];
      if (old) { saved = null; releaseOld(old, null, asrSaved); }
      $('apiKey').value = '';
      reveal(false);
      paintProvider(); paintAsr();
      await paintGrants();
      say('已清除所选服务商的对话 Key。', 'ok');
    });
  }

  async function asrSave() {
    const cfg = asrForm();
    if (!validate(cfg, asrErr, 'asrAdvanced')) return;
    await lock($('asrSave'), '正在保存…', asrSay, async () => {
      const asked = request(cfg);
      const next = {...asrProfiles, [cfg.provider]: audioProfile(cfg)};
      await chrome.storage.local.set({aiAsrConfig: cfg, aiAsrProfiles: next});
      const before = asrSaved;
      asrSaved = cfg;
      asrProfiles = next;
      delete audioDrafts[asrProvider];
      asrProvider = cfg.provider;
      asrFill(cfg);
      const authorized = await asked;
      releaseOld(before, cfg, saved);
      paintAsr();
      await paintGrants();
      asrSay(authorized || asrAccess ? '听写配置已保存。' : '配置已保存，仍需授权访问接口。', authorized || asrAccess ? 'ok' : 'error');
    });
  }

  async function asrTest() {
    const cfg = asrForm();
    if (!validate(cfg, asrErr, 'asrAdvanced')) return;
    await lock($('asrTest'), '正在测试…', asrSay, async () => {
      if (!(await request(cfg))) { asrSay('扩展还没有接口访问权限。允许后再测试。', 'error'); return; }
      asrSay('正在发送一秒静音样本…');
      const key = core.asrKey(cfg, saved);
      const r = await send({type: 'ai-asr-test', config: {...cfg, apiKey: key}});
      if (r?.ok) asrSay(`听写接口已响应 · ${(r.ms / 1000).toFixed(1)} 秒。${same(cfg, asrSaved) ? '' : ' 保存后才能用它听写视频。'}`, 'ok');
      else asrSay(testError(r, key), 'error');
      await paintGrants();
    });
  }

  async function asrForget() {
    await lock($('asrForget'), '正在清除…', asrSay, async () => {
      const old = asrSaved?.provider === asrProvider ? asrSaved : null;
      const next = {...asrProfiles};
      delete next[asrProvider];
      await chrome.storage.local.set({aiAsrProfiles: next, ...(old ? {aiAsrConfig: null} : {})});
      asrProfiles = next;
      delete audioDrafts[asrProvider];
      if (old) { asrSaved = null; releaseOld(old, null, saved); }
      const p = asrPreset();
      asrFill(core.normalizeAsrConfig({provider: asrProvider, baseUrl: p.baseUrl, model: p.model}));
      asrReveal(false);
      paintAsr();
      await paintGrants();
      asrSay('已清除所选服务商的听写配置。', 'ok');
    });
  }

  async function reauthorize(cfg, id, report) {
    if (!cfg) return;
    await lock($(id), '等待授权…', report, async () => {
      const ok = await request(cfg);
      await paintGrants();
      report(ok ? '已允许访问接口。' : '浏览器未授予访问权限。可再次点击「重新授权」。', ok ? 'ok' : 'error');
    });
  }

  function paintSettings(sync) {
    settings = core.settings(sync);
    for (const key of SWITCHES) $(key).checked = settings[key];
    for (const key of SELECTS) $(key).value = settings[key];
    $('aiBudget').value = settings.aiBudget;
    paintState();
  }

  async function setSetting(key, value) {
    const prev = settings;
    paintSettings({...settings, [key]: value});
    try { await chrome.storage.sync.set({[key]: value}); }
    catch (_) {
      if (settings[key] === value) paintSettings({...settings, [key]: prev[key]});
      ui.flash($('storageResult'), '未能保存设置，请重试。', 'error');
      $(key).setAttribute('aria-invalid', 'true');
      return;
    }
    $(key).removeAttribute('aria-invalid');
  }

  /* 联网: a model with its own search needs nothing more; any other searches through Keenable, which is asked for in the click. */
  async function setWeb(on) {
    ui.flash($('webResult'), '');
    if (on && saved && !core.webSearchTool(saved) && !(await allowSearch())) { paintSettings(settings); return; }
    await setSetting('aiWeb', on);
    if (!on) { await chrome.permissions.remove({origins: [core.SEARCH.origin]}).catch(() => {}); await paintGrants(); }
  }
  async function allowSearch() {
    const ok = await chrome.permissions.request({origins: [core.SEARCH.origin]}).catch(() => false);
    await paintGrants();
    if (!ok) ui.flash($('webResult'), '浏览器没有给访问权限，可以再点一次。', 'error');
    return ok;
  }
  async function saveSearchKey() {
    const typed = $('searchKey').value.trim();
    if (typed && !core.searchKey(typed)) { ui.flash($('webResult'), '这不像一个密钥，检查有没有多余的字。', 'error'); $('searchKey').focus(); return; }
    try { await (typed ? chrome.storage.local.set({aiSearchKey: typed}) : chrome.storage.local.remove('aiSearchKey')); }
    catch (_) { ui.flash($('webResult'), '未能保存，请重试。', 'error'); return; }
    searchKey = typed; $('searchKey').value = typed; searchReveal(false); paintState();
    ui.flash($('webResult'), typed ? '已保存在这个浏览器里。' : '已清除，之后用公共额度。', 'ok');
  }

  async function paintData() {
    const {aiUsage, aiCache, aiAsrCache} = await chrome.storage.local.get(['aiUsage', 'aiCache', 'aiAsrCache']);
    const u = aiUsage && typeof aiUsage === 'object' ? aiUsage : null;
    $('usage').textContent = u?.requests ? `${num(u.requests)} 次请求 · 输入 ${num(u.input)} · 输出 ${num(u.output)} tokens${u.since ? `（自 ${new Date(u.since).toLocaleDateString('zh-CN')}）` : ''}` : '还没有用过。';
    const results = Object.keys(aiCache?.items || {}).length, subtitles = Object.keys(aiAsrCache?.items || {}).length;
    $('cache').textContent = results || subtitles ? `${results} 条生成结果 · ${subtitles} 个视频的听写字幕` : '还没有缓存。';
    $('resetUsage').disabled = !u?.requests;
    $('clearCache').disabled = !results && !subtitles;
  }
  async function clearData(id, type, good) {
    const b = $(id);
    b.disabled = true;
    const r = await send({type});
    ui.flash($('storageResult'), r?.ok ? good : '未能完成清理，请重试。', r?.ok ? 'ok' : 'error');
    await paintData();
  }

  function bindChoices(box, providers, select) {
    box.addEventListener('click', e => {
      const b = e.target.closest('button[data-id]');
      if (b) select(b.dataset.id);
    });
    box.addEventListener('keydown', e => {
      const b = e.target.closest('button[data-id]');
      if (!b || busy) return;
      const i = providers.findIndex(p => p.id === b.dataset.id);
      const step = {ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1}[e.key];
      const next = step ? (i + step + providers.length) % providers.length
        : e.key === 'Home' ? 0 : e.key === 'End' ? providers.length - 1 : -1;
      if (next < 0) return;
      e.preventDefault();
      select(providers[next].id);
    });
  }
  function bindModels(id, input) {
    $(id).addEventListener('click', e => {
      const b = e.target.closest('button[data-model]');
      if (!b) return;
      $(input).value = b.dataset.model;
      $(input).dispatchEvent(new Event('input'));
    });
  }

  function paintNavigation() {
    const id = location.hash || '#intro';
    for (const link of document.querySelectorAll('.ai-nav a')) {
      if (link.getAttribute('href') === id || link.getAttribute('href') === '#data' && id === '#privacy') link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    if (id === '#privacy') $('privacy').open = true;
  }

  async function init() {
    function options(id, values, labels) {
      for (const value of values) {
        const option = el('option', null, labels?.[value]);
        option.value = String(value);
        $(id).append(option);
      }
    }
    options('format', core.FORMATS, core.FORMAT_LABEL);
    options('aiThinking', core.THINKING, core.THINKING_LABEL);
    options('aiDetail', core.DETAILS, core.DETAIL_LABEL);
    options('budgets', core.BUDGETS);
    const [{aiConfig, aiProfiles, aiAsrConfig, aiAsrProfiles, aiSearchKey}, sync] = await Promise.all([
      chrome.storage.local.get(['aiConfig', 'aiProfiles', 'aiAsrConfig', 'aiAsrProfiles', 'aiSearchKey']), chrome.storage.sync.get(core.defaults)
    ]);
    profiles = aiProfiles && typeof aiProfiles === 'object' ? {...aiProfiles} : {};
    asrProfiles = aiAsrProfiles && typeof aiAsrProfiles === 'object' ? {...aiAsrProfiles} : {};
    saved = aiConfig ? core.normalizeConfig(aiConfig) : null;
    asrSaved = aiAsrConfig ? core.normalizeAsrConfig(aiAsrConfig) : null;
    provider = saved?.provider || provider;
    asrProvider = asrSaved?.provider || asrProvider;
    searchKey = core.searchKey(aiSearchKey); $('searchKey').value = searchKey; $('searchKeyLink').href = core.SEARCH.keyUrl;
    const main = preset(), audio = asrPreset();
    fill(saved || core.normalizeConfig({provider, format: main.format, baseUrl: main.baseUrl, model: main.model, ...profiles[provider]}));
    asrFill(asrSaved || core.normalizeAsrConfig({provider: asrProvider, baseUrl: audio.baseUrl, model: audio.model, ...asrProfiles[asrProvider]}));
    $('modelAdvanced').open = provider === 'custom';
    $('asrAdvanced').open = asrProvider === 'custom';
    paintSettings(sync); paintProvider(); paintAsr();
    await Promise.all([paintGrants(), paintData()]);
    paintNavigation();
    if (location.hash) $(location.hash.slice(1))?.scrollIntoView({block: 'start'});
    window.addEventListener('hashchange', paintNavigation);

    bindChoices($('presets'), core.PROVIDERS, selectProvider);
    bindChoices($('asrPresets'), core.ASR_PROVIDERS, selectAsr);
    bindModels('models', 'modelName');
    bindModels('asrModels', 'asrModel');
    for (const id of ['apiKey', 'modelName', 'baseUrl']) $(id).addEventListener('input', () => {
      formError(''); say('');
      if (id === 'modelName') paintModels();
      if (id === 'baseUrl' && fetched) { fetched = null; paintModels(); }
      paintState();
    });
    for (const id of ['asrKey', 'asrModel', 'asrBase']) $(id).addEventListener('input', () => {
      asrErr(''); asrSay('');
      if (id === 'asrModel') paintAsrModels();
      paintState();
    });
    $('searchKey').addEventListener('input', () => { ui.flash($('webResult'), ''); paintState(); });
    $('format').addEventListener('change', () => { fetched = null; formError(''); say(''); paintProvider(); });
    const actions = {save, test, forget, fetchModels, asrSave, asrTest, asrForget,
      reveal: () => reveal($('apiKey').type === 'password'),
      asrReveal: () => asrReveal($('asrKey').type === 'password'),
      searchReveal: () => searchReveal($('searchKey').type === 'password'), searchSave: saveSearchKey, webGrantBtn: allowSearch,
      grantBtn: () => reauthorize(saved, 'grantBtn', say),
      asrGrantBtn: () => reauthorize(asrSaved, 'asrGrantBtn', asrSay),
      resetUsage: () => clearData('resetUsage', 'ai-usage-reset', '本机用量已清零。'),
      clearCache: () => clearData('clearCache', 'ai-cache-clear', '本机结果和听写缓存已清空。')
    };
    for (const [id, action] of Object.entries(actions)) $(id).addEventListener('click', action);
    for (const key of SWITCHES) $(key).addEventListener('change', () => (key === 'aiWeb' ? setWeb : on => setSetting(key, on))($(key).checked));
    for (const key of SELECTS) $(key).addEventListener('change', () => setSetting(key, $(key).value));
    $('aiBudget').addEventListener('change', () => {
      const value = Number($('aiBudget').value);
      setSetting('aiBudget', Number.isFinite(value) && value >= core.BUDGET_MIN && value <= core.BUDGET_MAX ? Math.round(value) : settings.aiBudget);
    });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && (ch.aiUsage || ch.aiCache || ch.aiAsrCache)) paintData();
      if (area === 'sync' && Object.keys(ch).some(k => k in core.defaults)) {
        const updates = Object.fromEntries(Object.entries(ch).map(([k, q]) => [k, q.newValue]));
        paintSettings({...settings, ...updates});
      }
    });
    chrome.permissions.onAdded?.addListener(paintGrants);
    chrome.permissions.onRemoved?.addListener(paintGrants);
  }
  init().catch(() => { $('overviewState').textContent = '无法读取扩展设置。请刷新页面后重试。'; });
})();
