/* BiliThrottle AI 助手 — service worker side.
 *
 * The only place that talks to the model vendor: it reads the user's own endpoint and key from
 * chrome.storage.local (`aiConfig`), sends the request there and nowhere else, and streams the reply
 * back to the video page over a runtime port. Handles messages whose type starts with `ai-` and ports
 * named `ai-stream`; everything else is left to the other listeners.
 *
 * Privacy: the API key is never written to storage.sync, logs or error text. A request goes out only when
 * the user asked for it (a click, or the opt-in 打开视频时自动分析), and only to the origin the user granted.
 */
(function () {
  'use strict';
  if (self.__BTR_AI_BG__) return;
  self.__BTR_AI_BG__ = true;
  if (!self.__BTR_AI_CORE__) { try { importScripts('ai-core.js'); } catch (e) { console.warn('BiliThrottle AI: core failed to load', e); } }
  const core = self.__BTR_AI_CORE__;
  if (!core || !self.chrome?.runtime?.onMessage) return;

  const IDLE_MS = 120000;
  class AiError extends Error {
    constructor(code, message, extra) { super(message); this.code = code; Object.assign(this, extra); }
  }
  const fail = e => ({ok: false, code: e?.code || 'error', error: String(e?.message || e || '出错了'), ...(e?.origin ? {origin: e.origin} : {})});
  const own = sender => sender?.id === chrome.runtime.id;
  // Extension pages (settings, popup) as opposed to content scripts running inside a web page.
  const fromPage = sender => own(sender) && (sender.origin ? sender.origin === self.location?.origin : !sender.tab);

  /* ---------- config ---------- */
  async function loadConfig() { return core.normalizeConfig((await chrome.storage.local.get('aiConfig')).aiConfig); }
  async function loadSettings() { return core.settings(await chrome.storage.sync.get(core.defaults)); }
  async function granted(cfg) {
    const origin = core.originPattern(cfg.baseUrl);
    if (!origin) return false;
    try { return await chrome.permissions.contains({origins: [origin]}); } catch (_) { return false; }
  }
  async function searchGranted() { try { return await chrome.permissions.contains({origins: [core.SEARCH.origin]}); } catch (_) { return false; } }
  /** Config that may be used right now, or an AiError saying what is missing. */
  async function ready(override) {
    const cfg = override ? core.normalizeConfig(override) : await loadConfig();
    const s = await loadSettings();
    if (!override && !s.aiEnabled) throw new AiError('disabled', 'AI 助手还没有开启。');
    const problem = core.configError(cfg);
    if (problem) throw new AiError('no-config', problem);
    if (!(await granted(cfg))) throw new AiError('no-permission', `还没有授权访问 ${core.hostOf(cfg.baseUrl)}，到 AI 助手设置里点一下「保存并授权」。`, {origin: core.originPattern(cfg.baseUrl)});
    return {cfg, s};
  }
  async function status() {
    const [cfg, s] = await Promise.all([loadConfig(), loadSettings()]);
    const problem = core.configError(cfg);
    const web = core.webSearchTool(cfg) ? 'model' : await searchGranted() ? 'keenable' : '';
    return {ok: true, enabled: s.aiEnabled, configured: !problem, problem, granted: problem ? false : await granted(cfg),
      provider: cfg.provider, providerName: core.PROVIDER_BY_ID[cfg.provider]?.name || '自定义', model: cfg.model, host: core.hostOf(cfg.baseUrl),
      web, webSupported: !!web, settings: s};
  }

  /* ---------- keep the worker alive while a request is in flight ---------- */
  let holds = 0, holdTimer = 0;
  function hold() {
    if (++holds === 1) holdTimer = setInterval(() => { chrome.runtime.getPlatformInfo?.().catch(() => {}); }, 20000);
    let released = false;
    return () => { if (released) return; released = true; if (--holds === 0) clearInterval(holdTimer); };
  }

  /* ---------- one model call ---------- */
  async function send(req, signal, cfg) {
    try {
      return await fetch(req.url, {method: req.method, headers: req.headers, body: typeof FormData !== 'undefined' && req.body instanceof FormData ? req.body : req.body ? JSON.stringify(req.body) : undefined,
        signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer'});
    } catch (e) {
      if (signal?.aborted) throw e;
      const local = core.isLocal(cfg.baseUrl);
      throw new AiError('network', local ? `连不上 ${core.hostOf(cfg.baseUrl)}：本地模型服务启动了吗？` : `连不上 ${core.hostOf(cfg.baseUrl)}：检查网络和接口地址。`);
    }
  }
  function httpError(res, body, cfg) {
    let msg = core.redact(core.errorMessage(res.status, body), cfg.apiKey);
    if (res.status === 403 && core.isLocal(cfg.baseUrl)) msg += '（Ollama 需要设置 OLLAMA_ORIGINS=chrome-extension://* 后重启）';
    return new AiError('http', msg, {status: res.status});
  }
  /** Send one prompt and collect the reply. onText gets each streamed piece; onThinking fires while a
   * reasoning model is still thinking. Resolves {text, usage:{input, output, estimated}, reason}. */
  async function callModel(cfg, prompt, {signal, onText, onThinking, onSearch, maxTokens = 0, thinking = 'auto', web = false} = {}) {
    const ctl = new AbortController();
    const onAbort = () => ctl.abort(signal.reason);
    if (signal) { if (signal.aborted) throw new AiError('aborted', '已取消'); signal.addEventListener('abort', onAbort, {once: true}); }
    let timedOut = false, timer = 0;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; ctl.abort(); }, IDLE_MS); };
    const release = hold();
    try {
      arm();
      let req = core.buildRequest(cfg, {...prompt, stream: true, maxTokens, thinking, web});
      let res = await send(req, ctl.signal, cfg);
      // A strict server may reject the optional extras (usage in the stream, refusal fallback, the thinking
      // switch): retry once without them.
      if ((res.status === 400 || res.status === 422) && req.optional.length) {
        res.body?.cancel().catch(() => {});
        req = core.withoutOptional(req);
        arm();
        res = await send(req, ctl.signal, cfg);
      }
      if (!res.ok) {
        const e = httpError(res, await res.text().catch(() => ''), cfg);
        if (web && [400, 403, 404, 422].includes(res.status)) throw new AiError('web', `联网请求失败：${e.message}`);
        throw e;
      }
      let text = '', reason = null, usage = null, sources = [];
      const take = evs => {
        for (const e of evs) {
          if (e.type === 'text') { text += e.text; onText?.(e.text); }
          else if (e.type === 'thinking') onThinking?.();
          else if (e.type === 'search' && web) onSearch?.();
          else if (e.type === 'sources' && web) sources = core.sourcesOf([...sources, ...e.sources]);
          else if (e.type === 'usage') usage = {input: e.input, output: e.output};
          else if (e.type === 'done') reason = e.reason;
          else if (e.type === 'error') throw new AiError('api', core.redact(e.message || '接口返回了错误', cfg.apiKey));
        }
      };
      const type = res.headers.get('content-type') || '';
      if (/json/i.test(type) && !/event-stream/i.test(type)) {
        // The server ignored `stream` and answered in one piece.
        const raw = await res.text();
        let json; try { json = JSON.parse(raw); } catch (_) { throw new AiError('api', '接口返回的不是有效的 JSON'); }
        const whole = cfg.format === 'gemini' && Array.isArray(json) ? json : [json];
        for (const j of whole) {
          const r = core.parseResponse(cfg.format, j);
          if (r.error) throw new AiError('api', core.redact(r.error, cfg.apiKey));
          if (r.text) { text += r.text; onText?.(r.text); }
          if (r.usage) usage = r.usage;
          if (r.reason) reason = r.reason;
          if (web && r.sources) sources = core.sourcesOf([...sources, ...r.sources]);
        }
      } else {
        const reader = res.body.getReader(), dec = new TextDecoder(), parser = core.createStreamParser(cfg.format);
        for (;;) {
          const {done, value} = await reader.read();
          if (done) break;
          arm();
          take(parser.push(dec.decode(value, {stream: true})));
        }
        take(parser.push(dec.decode()));
        take(parser.end());
      }
      // A refusal can arrive after partial output; that text is not a finished answer.
      if (reason === 'refusal') throw new AiError('refusal', '模型拒绝了这次请求（内容被它的安全策略拦下了）。可以换一个模型再试。');
      const real = usage && (usage.input || usage.output);
      const promptText = (prompt.system || '') + prompt.messages.map(m => m.content).join('');
      return {text, reason, sources, usage: real ? {...usage, estimated: false} : {input: core.estimateTokens(promptText), output: core.estimateTokens(text), estimated: true}};
    } catch (e) {
      if (timedOut) throw new AiError('timeout', `等了 ${IDLE_MS / 1000} 秒没有回应，先停下了。`);
      if (ctl.signal.aborted || e?.name === 'AbortError') throw new AiError('aborted', '已取消');
      throw e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      release();
    }
  }

  /* ---------- storage: result cache and usage totals (one writer at a time) ---------- */
  let chain = Promise.resolve();
  const serial = job => { const run = chain.then(job); chain = run.catch(() => {}); return run; };
  const readCache = async () => (await chrome.storage.local.get('aiCache')).aiCache;
  async function cacheGet(key) {
    const hit = core.cacheGet(await readCache(), key);
    if (hit) serial(async () => { const raw = await readCache(); if (raw?.items?.[key]) { raw.items[key].used = Date.now(); await chrome.storage.local.set({aiCache: raw}); } }).catch(() => {});
    return hit;
  }
  const cachePut = (key, value) => serial(async () => {
    try { await chrome.storage.local.set({aiCache: core.cachePut(await readCache(), key, value, Date.now())}); }
    catch (_) { await chrome.storage.local.remove('aiCache').catch(() => {}); } // over quota: start again rather than fail every write
  }).catch(() => {});
  const addUsage = u => serial(async () => {
    const {aiUsage} = await chrome.storage.local.get('aiUsage');
    const cur = aiUsage && typeof aiUsage === 'object' ? aiUsage : {input: 0, output: 0, requests: 0, since: Date.now()};
    await chrome.storage.local.set({aiUsage: {input: (cur.input || 0) + u.input, output: (cur.output || 0) + u.output, requests: (cur.requests || 0) + u.requests, since: cur.since || Date.now()}});
  }).catch(() => {});

  /* ---------- jobs ---------- */
  const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  function cleanMeta(m) {
    const r = m && typeof m === 'object' ? m : {};
    return {
      title: text(r.title, 300), owner: text(r.owner, 80), zone: text(r.zone, 60), desc: text(r.desc, 3000),
      duration: Number.isFinite(Number(r.duration)) ? Math.max(0, Number(r.duration)) : 0,
      part: Number.isInteger(r.part) ? r.part : 1,
      tags: (Array.isArray(r.tags) ? r.tags : []).slice(0, 30).map(t => text(t, 40)).filter(Boolean),
      parts: (Array.isArray(r.parts) ? r.parts : []).slice(0, 200).map(p => ({page: Number(p?.page) || 0, title: text(p?.title, 80), duration: Number(p?.duration) || 0})),
      chapters: (Array.isArray(r.chapters) ? r.chapters : []).slice(0, 80).map(c => ({t: Number(c?.t) || 0, title: text(c?.title, 60)})).filter(c => c.title)
    };
  }
  const idOk = (bvid, cid) => typeof bvid === 'string' && /^BV1[0-9A-Za-z]{9}$/.test(bvid) && /^\d{1,20}$/.test(String(cid ?? ''));
  const sumUsage = () => {
    const t = {input: 0, output: 0, estimated: false, requests: 0};
    return {t, add(u) { t.input += u.input; t.output += u.output; t.estimated = t.estimated || u.estimated; t.requests++; }};
  };

  /** Notes for a video too long to send whole: each chunk is condensed once and the result is cached per model. */
  async function longNotes(cfg, job, blocks, budget, usage, emit, signal) {
    const key = core.cacheKey({bvid: job.bvid, cid: job.cid, kind: 'notes', model: cfg.model, basis: `${budget}:${job.lan}:${job.asr}:${core.hostOf(cfg.baseUrl)}`});
    const hit = job.force ? null : await cacheGet(key);
    if (hit) return hit.text;
    const chunks = core.chunkBlocks(blocks, Math.max(1500, Math.floor(budget * 0.8)));
    // Up to three chunks at once: a long video is read in a third of the time; the order of the notes is kept.
    const notes = new Array(chunks.length).fill('');
    let next = 0, done = 0;
    emit({type: 'stage', text: `视频很长，分 ${chunks.length} 段同时读…`});
    const lane = async () => {
      while (next < chunks.length) {
        const i = next++;
        const r = await callModel(cfg, core.buildPrompt('map', {meta: job.meta, transcript: core.renderBlocks(chunks[i]), index: i + 1, total: chunks.length, asr: job.asr}), {signal, thinking: job.thinking});
        usage.add(r.usage);
        notes[i] = r.text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        emit({type: 'stage', text: `视频很长，已读完 ${++done}/${chunks.length} 段…`});
      }
    };
    await Promise.all(Array.from({length: Math.min(3, chunks.length)}, lane));
    if (!notes.some(Boolean)) throw new AiError('empty', '模型没有返回内容。');
    const joined = notes.filter(Boolean).join('\n');
    cachePut(key, {text: joined, model: cfg.model});
    return joined;
  }

  /* ---------- 追问联网: pages from Keenable for a model without a web search of its own ---------- */
  async function searchWeb(words, key, signal) {
    const ctl = new AbortController(), stop = () => ctl.abort(), timer = setTimeout(stop, 15000);
    signal?.addEventListener('abort', stop, {once: true});
    try {
      const res = await send(core.buildSearch(words, key), ctl.signal, {baseUrl: `https://${core.SEARCH.host}`});
      if (!res.ok) { res.body?.cancel().catch(() => {}); return {status: res.status}; }
      return {pages: core.parseSearch(await res.json())};
    } catch (_) { return {status: 0}; }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
  }
  /** {pages, status}: status is '' when there are pages or the question needs none, else a key of core.WEB_NOTE. */
  async function lookUp(cfg, {meta, lines, question, history}, usage, signal) {
    const excerpt = lines.length ? core.renderBlocks(core.selectRelevant(core.toBlocks(lines, 30), question, 1500)) : '';
    const before = history.filter(m => m.role === 'user').at(-1)?.content || '';
    const plan = await callModel(cfg, core.searchPlanPrompt({meta, excerpt, question, before, date: today()}), {signal, thinking: 'off', maxTokens: cfg.format === 'anthropic' ? 4096 : 0});
    usage.add(plan.usage);
    const words = core.parseSearchPlan(plan.text);
    if (!words) return {pages: [], status: 'failed'};
    if (!words.length) return {pages: [], status: ''};
    const {aiSearchKey} = await chrome.storage.local.get('aiSearchKey');
    const got = await Promise.all(words.map(w => searchWeb(w, aiSearchKey, signal)));
    if (signal?.aborted) throw new AiError('aborted', '已取消');
    const pages = core.mergePages(got.map(r => r.pages || []));
    if (pages.length) return {pages, status: ''};
    const code = got.find(r => !r.pages)?.status;
    return {pages, status: code === undefined ? 'no-results' : {401: 'key', 402: 'quota', 403: 'key', 429: 'busy'}[code] || 'failed'};
  }

  /** 值不值得看 / 总结 / 大纲 / 追问 for one video. `emit` receives the port protocol messages (without the id). */
  async function runJob(raw, emit, signal) {
    const kind = raw?.kind;
    if (!core.KINDS.includes(kind)) throw new AiError('bad-request', '不认识的任务。');
    if (!idOk(raw.bvid, raw.cid)) throw new AiError('bad-request', '没拿到视频信息。');
    const {cfg, s} = await ready();
    const lan = /^[\w-]{1,20}$/.test(raw.lan || '') ? raw.lan : '';
    const job = {kind, bvid: raw.bvid, cid: String(raw.cid), force: raw.force === true, meta: cleanMeta(raw.meta), thinking: s.aiThinking, asr: raw.asr === true, lan};
    const lines = core.subtitleLines(Array.isArray(raw.lines) ? raw.lines.slice(0, 20000) : []);
    const comments = text(raw.comments, 60000).trim();
    const basis = kind === 'comments' ? 'comments' : lines.length ? 'subtitle' : 'meta';
    const question = text(raw.question, 2000).trim();
    if (kind === 'ask' && !question) throw new AiError('bad-request', '问题是空的。');
    if (kind === 'outline' && basis === 'meta') throw new AiError('no-subtitle', '这个视频没有字幕，没法分段。');
    if (kind === 'comments' && !comments) throw new AiError('no-comments', '没读到评论。');
    // Results differ per subtitle language and per detail level, so both are part of the cache key.
    const wantWeb = s.aiWeb && raw.web !== false && ['brief', 'summary', 'verdict', 'ask'].includes(kind);
    const web = wantWeb && !!core.webSearchTool(cfg);
    // Without a search of its own the model still gets web pages for a question, once the user has let Keenable in.
    const outside = wantWeb && !web && await searchGranted();
    let webStatus = wantWeb && !web && !outside ? 'unsupported' : '';
    const detail = ['brief', 'mindmap', 'summary'].includes(kind) && s.aiDetail !== 'normal' ? `:${s.aiDetail}` : '';
    const key = core.cacheKey({bvid: job.bvid, cid: job.cid, kind, model: cfg.model, basis: `${lan && basis !== 'comments' ? `${basis}:${lan}` : basis}${detail}`});
    if (kind !== 'ask' && !job.force && !web) {
      const hit = await cacheGet(key);
      if (hit) {
        emit({type: 'start', model: hit.model || cfg.model, basis, cached: true});
        emit({type: 'done', text: hit.text, usage: hit.usage || null, cached: true, at: hit.at, model: hit.model || cfg.model, basis, truncated: !!hit.truncated, webStatus});
        return;
      }
    }
    emit({type: 'start', model: cfg.model, basis, cached: false});
    const usage = sumUsage(), ctx = {meta: job.meta, detail: s.aiDetail, asr: job.asr, comments: kind === 'comments' || kind === 'ask' ? comments : ''};
    if (lines.length && kind !== 'comments') {
      const blocks = core.toBlocks(lines, kind === 'outline' ? 20 : 30), whole = core.renderBlocks(blocks);
      if (core.estimateTokens(whole) <= s.aiBudget) ctx.transcript = whole;
      else if (kind === 'ask') { ctx.transcript = core.renderBlocks(core.selectRelevant(blocks, question, s.aiBudget)); ctx.partial = true; }
      else { ctx.notes = await longNotes(cfg, job, blocks, s.aiBudget, usage, emit, signal); emit({type: 'stage', text: '正在汇总…'}); }
    }
    const history = (Array.isArray(raw.history) ? raw.history : []).slice(-8).map(m => ({role: m?.role === 'assistant' ? 'assistant' : 'user', content: text(m?.content, 6000)}));
    let pages = [];
    if (outside && kind === 'ask') {
      emit({type: 'stage', text: '正在联网核查…'});
      ({pages, status: webStatus} = await lookUp(cfg, {meta: job.meta, lines, question, history}, usage, signal));
      emit({type: 'stage', text: pages.length ? `找到 ${pages.length} 个网页，正在回答…` : '正在回答…'});
    }
    let thinking = false;
    const r = await callModel(cfg, core.buildPrompt(kind, {...ctx, question, history, web, pages}), {signal, thinking: s.aiThinking, web,
      onText: t => emit({type: 'delta', text: t}),
      onSearch: () => emit({type: 'stage', text: '正在联网核查…'}),
      onThinking: () => { if (!thinking) { thinking = true; emit({type: 'stage', text: '模型正在思考…'}); } }});
    usage.add(r.usage);
    addUsage(usage.t);
    const out = r.text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (!out) throw new AiError('empty', r.reason === 'length' ? '模型把输出额度都用在思考上了，没有给出回答。换一个模型，或再试一次。' : '模型没有返回内容。');
    const cited = pages.length ? core.cite(out, pages) : {text: out, sources: r.sources};
    if (web || pages.length) webStatus = cited.sources.length ? 'cited' : 'no-sources';
    const done = {text: cited.text, usage: usage.t, model: cfg.model, basis, truncated: r.reason === 'length'};
    if (kind !== 'ask' && !web && !done.truncated) cachePut(key, done);
    emit({type: 'done', ...done, sources: cited.sources, webStatus, cached: false, at: Date.now()});
  }

  /** 找广告: [{start, end, category, reason, confidence}] in seconds, from the subtitles of one video. */
  const detecting = new Map();
  async function sponsorDetect(msg, sender) {
    if (!idOk(msg.bvid, msg.cid)) throw new AiError('bad-request', '缺少 bvid 或 cid。');
    const {cfg, s} = await ready();
    let duration = Number(msg.duration) > 0 ? Number(msg.duration) : 0;
    let lines = core.subtitleLines(Array.isArray(msg.lines) ? msg.lines.slice(0, 20000) : []);
    let title = text(msg.title, 300);
    if (!lines.length) {
      // The subtitles need the page's own login state, so the video page's panel script fetches them for us.
      if (!Number.isInteger(sender?.tab?.id)) throw new AiError('no-subtitle', '需要从视频页发起，或者把字幕一起传过来。');
      let r = null;
      try { r = await chrome.tabs.sendMessage(sender.tab.id, {type: 'ai-get-transcript', bvid: msg.bvid, cid: String(msg.cid)}, {frameId: 0}); } catch (_) { r = null; }
      if (!r?.ok) throw new AiError(r?.code || 'no-subtitle', r?.error || '没拿到这个视频的字幕。');
      lines = core.subtitleLines(Array.isArray(r.lines) ? r.lines.slice(0, 20000) : []);
      duration = duration || Number(r.meta?.duration) || 0;
      title = title || text(r.meta?.title, 300);
    }
    if (!lines.length) throw new AiError('no-subtitle', '这个视频没有字幕，AI 没法找广告段。');
    const key = `${msg.bvid}:${msg.cid}:${cfg.model}`;
    if (detecting.has(key)) return detecting.get(key);
    const run = (async () => {
      const usage = sumUsage(), ctl = new AbortController();
      // Fine-grained blocks: the edges of an ad matter here, so one timestamp every ten seconds.
      const chunks = core.chunkBlocks(core.toBlocks(lines, 10), Math.max(1500, Math.floor(s.aiBudget * 0.8)));
      const found = [];
      let parsed = 0;
      for (const chunk of chunks) {
        const r = await callModel(cfg, core.buildPrompt('sponsor', {meta: {title, duration}, transcript: core.renderBlocks(chunk)}), {signal: ctl.signal, thinking: s.aiThinking});
        usage.add(r.usage);
        const segs = core.parseSponsor(r.text, {duration, lines});
        if (segs) { parsed++; found.push(...segs); }
      }
      addUsage(usage.t);
      if (!parsed) throw new AiError('parse', '模型没有按要求的 JSON 格式回答，换一个模型可能会好。');
      return {ok: true, segments: core.mergeSegments(found), model: cfg.model, usage: usage.t};
    })();
    detecting.set(key, run);
    try { return await run; } finally { detecting.delete(key); }
  }

  async function testConnection(config) {
    const {cfg} = await ready(config || await loadConfig());
    const t0 = Date.now();
    // Thinking models spend part of the allowance before the first visible token, so leave them room.
    const r = await callModel(cfg, {system: '', messages: [{role: 'user', content: '只回复两个字：可以'}]}, {maxTokens: cfg.format === 'anthropic' ? 2048 : 0});
    return {ok: true, text: r.text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim().slice(0, 120), ms: Date.now() - t0, model: cfg.model, usage: r.usage};
  }
  async function listModels(config) {
    const cfg = core.normalizeConfig(config || await loadConfig());
    if (!core.originPattern(cfg.baseUrl)) throw new AiError('no-config', '先填接口地址。');
    if (!(await granted(cfg))) throw new AiError('no-permission', `还没有授权访问 ${core.hostOf(cfg.baseUrl)}。`, {origin: core.originPattern(cfg.baseUrl)});
    const req = core.buildModelsRequest(cfg), release = hold();
    try {
      const res = await send({...req, body: null}, AbortSignal.timeout(20000), cfg);
      const body = await res.text().catch(() => '');
      if (!res.ok) throw httpError(res, body, cfg);
      let json; try { json = JSON.parse(body); } catch (_) { throw new AiError('api', '这个接口没有返回模型列表，直接手填模型名就行。'); }
      const models = core.parseModels(cfg.format, json);
      if (!models.length) throw new AiError('api', '这个接口没有返回模型列表，直接手填模型名就行。');
      return {ok: true, models};
    } catch (e) {
      if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new AiError('timeout', '拉取模型列表超时了。');
      throw e;
    } finally { release(); }
  }

  /* ---------- AI 心情流 (homepage): a search plan from a sentence, then a pick from the results ---------- */
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  async function quick(cfg, prompt, signal) {
    const r = await callModel(cfg, prompt, {signal, thinking: 'off', maxTokens: cfg.format === 'anthropic' ? 4096 : 0});
    addUsage({...r.usage, requests: 1});
    return r.text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  }
  // 通用播放器 (vp-background.js) translates subtitles with the same model, settings and usage count.
  self.__BTR_AI_QUICK__ = async (prompt, signal) => { const {cfg} = await ready(); return quick(cfg, prompt, signal); };
  async function feedPlan(msg, signal = AbortSignal.timeout(60000)) {
    const query = text(msg.query, 200).trim();
    if (!query) throw new AiError('bad-request', '先说说想看什么。');
    const {cfg, s} = await ready();
    if (!s.aiFeed) throw new AiError('disabled', '首页 AI 换推荐已关闭。');
    const used = (Array.isArray(msg.used) ? msg.used : []).slice(-40).map(w => text(w, 30)).filter(Boolean);
    const plan = core.parseFeedPlan(await quick(cfg, core.feedPlanPrompt(query, {used, date: today()}), signal));
    if (!plan) throw new AiError('parse', '模型没有按要求给出搜索计划，换个说法或换个模型再试。');
    return {ok: true, plan, model: cfg.model};
  }
  async function feedRank(msg, signal = AbortSignal.timeout(90000)) {
    const query = text(msg.query, 200).trim();
    const cards = (Array.isArray(msg.cards) ? msg.cards : []).slice(0, 60).map(c => ({title: text(c?.title, 120), author: text(c?.author, 40), duration: text(c?.duration, 12),
      views: text(c?.views, 12), date: text(c?.date, 16), tags: text(c?.tags, 80)}));
    if (!query || !cards.length) throw new AiError('bad-request', '没有候选视频。');
    const {cfg, s} = await ready();
    if (!s.aiFeed) throw new AiError('disabled', '首页 AI 换推荐已关闭。');
    const plan = msg.plan && typeof msg.plan === 'object' ? {intent: text(msg.plan.intent, 80)} : null;
    const picks = core.parseFeedRank(await quick(cfg, core.feedRankPrompt(query, plan, cards), signal), cards.length);
    if (!picks) throw new AiError('parse', '模型没有返回有效的排序。');
    return {ok: true, picks: [...picks]};
  }

  /* ---------- 语音识别: audio slices from the video page -> timed lines ---------- */
  async function loadAsr() { return core.normalizeAsrConfig((await chrome.storage.local.get('aiAsrConfig')).aiAsrConfig); }
  async function asrReady(override) {
    const [asr, main] = await Promise.all([override ? core.normalizeAsrConfig(override) : loadAsr(), loadConfig()]);
    const problem = core.asrConfigError(asr, main);
    if (problem) throw new AiError('no-asr', problem);
    if (!(await granted(asr))) throw new AiError('no-permission', `还没有授权访问 ${core.hostOf(asr.baseUrl)}，到 AI 助手设置的「语音识别」里点「保存并授权」。`, {origin: core.originPattern(asr.baseUrl)});
    return {asr, key: core.asrKey(asr, main)};
  }
  async function asrStatus() {
    const [asr, main, s] = await Promise.all([loadAsr(), loadConfig(), loadSettings()]);
    const problem = core.asrConfigError(asr, main), p = core.ASR_BY_ID[asr.provider];
    const {aiAsrConfig} = await chrome.storage.local.get('aiAsrConfig');
    return {ok: true, set: !!aiAsrConfig, configured: !problem, problem, granted: problem ? false : await granted(asr), provider: asr.provider, providerName: p?.name || '自定义',
      model: asr.model || p?.name || '语音识别', host: core.hostOf(asr.baseUrl), format: asr.format, chunk: p?.chunk || 600, auto: s.aiAsrAuto};
  }
  const asrHttpError = (res, body, key) => {
    const msg = core.redact(core.errorMessage(res.status, body), key);
    const format = (res.status === 400 || res.status === 415 || res.status === 422) && /format|decode|codec|invalid.*(file|audio)|unsupported|格式|mime/i.test(body);
    return new AiError(format ? 'format' : 'http', msg, {status: res.status});
  };
  async function asrChunk(msg, override, signal = AbortSignal.timeout(240000)) {
    const {asr, key} = await asrReady(override);
    if (typeof msg.b64 !== 'string' || !msg.b64 || msg.b64.length > 40 * 1024 * 1024) throw new AiError('bad-request', '音频片段不对。');
    const mime = msg.mime === 'audio/wav' ? 'audio/wav' : 'audio/mp4';
    const offset = Math.max(0, Number(msg.offset) || 0), duration = Math.max(0, Number(msg.duration) || 0);
    signal.throwIfAborted();
    const release = hold();
    try {
      if (asr.format === 'deepseek') {
        const bytes = core.fromBase64(msg.b64);
        if (mime !== 'audio/wav' || duration > 120 || bytes.length > 8 * 1024 * 1024) {
          throw new AiError('format', 'DeepSeek 听写需要不超过 120 秒、8 MiB 的 WAV 分段。');
        }
        const body = new FormData();
        body.append('file', new Blob([bytes], {type: mime}), 'audio.wav');
        const res = await send({url: `${asr.baseUrl}/v1/tools/asr`, method: 'POST', headers: {authorization: `Bearer ${key}`}, body}, signal, asr);
        const raw = await res.text();
        if (!res.ok) throw asrHttpError(res, raw, key);
        const json = core.parseJsonLoose(raw);
        if (typeof json?.text !== 'string') throw new AiError('api', 'DeepSeek 没有返回有效的听写结果。');
        const seconds = Number(json.duration_ms) / 1000;
        const length = seconds > 0 ? Math.min(seconds, duration || seconds) : duration;
        return {ok: true, lines: core.packLines(core.parseAsr(json, {offset, duration: length}))};
      }
      if (asr.format === 'gemini') {
        const model = encodeURIComponent(asr.model.replace(/^models\//, ''));
        const body = {contents: [{role: 'user', parts: [{inlineData: {mimeType: mime, data: msg.b64}}, {text: core.ASR_PROMPT}]}]};
        const res = await send({url: `${asr.baseUrl}/models/${model}:generateContent`, method: 'POST', headers: {'content-type': 'application/json', 'x-goog-api-key': key}, body}, signal, asr);
        const raw = await res.text().catch(() => '');
        if (!res.ok) throw asrHttpError(res, raw, key);
        let json; try { json = JSON.parse(raw); } catch (_) { throw new AiError('api', '接口返回的不是有效的 JSON'); }
        const r = core.parseResponse('gemini', json);
        if (r.error) throw new AiError('api', core.redact(r.error, key));
        return {ok: true, lines: core.packLines(core.parseTimedTranscript(r.text, {offset, duration}))};
      }
      const bytes = core.fromBase64(msg.b64);
      const verbose = /whisper/i.test(asr.model);
      const post = async rich => {
        const form = new FormData();
        form.append('file', new Blob([bytes], {type: mime}), mime === 'audio/wav' ? 'audio.wav' : 'audio.m4a');
        form.append('model', asr.model);
        form.append('response_format', rich ? 'verbose_json' : 'json');
        if (rich) form.append('timestamp_granularities[]', 'segment');
        // A short Chinese prompt with the title steers Whisper towards simplified characters and the video's own names.
        const title = text(msg.title, 120);
        if (/whisper/i.test(asr.model)) form.append('prompt', `${title ? `${title}。` : ''}以下是普通话的句子。`);
        return send({url: `${asr.baseUrl}/audio/transcriptions`, method: 'POST', headers: key ? {authorization: `Bearer ${key}`} : {}, body: form}, signal, asr);
      };
      let res = await post(verbose), raw = await res.text().catch(() => '');
      if (!res.ok && verbose && (res.status === 400 || res.status === 422) && /response_format|timestamp|verbose/i.test(raw)) { res = await post(false); raw = await res.text().catch(() => ''); }
      if (!res.ok) throw asrHttpError(res, raw, key);
      let json; try { json = JSON.parse(raw); } catch (_) { json = raw; }
      return {ok: true, lines: core.packLines(core.parseAsr(json, {offset, duration}))};
    } catch (e) {
      if (e?.name === 'TimeoutError') throw new AiError('timeout', '语音识别超时了。');
      throw e;
    } finally { release(); }
  }
  const ASR_CACHE_MAX = 30;
  const asrKeyOf = (bvid, cid) => `${bvid}:${cid}`;
  async function asrGet(msg) {
    if (!idOk(msg.bvid, msg.cid)) return {ok: false};
    const {aiAsrCache} = await chrome.storage.local.get('aiAsrCache');
    const hit = aiAsrCache?.items?.[asrKeyOf(msg.bvid, msg.cid)];
    return hit && Array.isArray(hit.lines) ? {ok: true, lines: hit.lines, model: hit.model, at: hit.at} : {ok: false};
  }
  const asrPut = msg => serial(async () => {
    if (!idOk(msg.bvid, msg.cid) || !Array.isArray(msg.lines) || !msg.lines.length) return {ok: false};
    const lines = core.packLines(core.subtitleLines(msg.lines.slice(0, 20000)));
    const {aiAsrCache} = await chrome.storage.local.get('aiAsrCache');
    const raw = aiAsrCache && aiAsrCache.v === 1 ? aiAsrCache : {v: 1, items: {}};
    const next = core.cachePut(raw, asrKeyOf(msg.bvid, msg.cid), {text: '', lines, model: text(msg.model, 120)}, Date.now(), ASR_CACHE_MAX);
    try { await chrome.storage.local.set({aiAsrCache: next}); } catch (_) { await chrome.storage.local.remove('aiAsrCache').catch(() => {}); }
    return {ok: true};
  });
  /** One second of silence: enough to prove the endpoint, key and permission work. */
  async function asrTest(config) {
    const t0 = Date.now();
    const cfg = config ? core.normalizeAsrConfig(config) : await loadAsr();
    const wav = core.wavBytes(new Float32Array(16000), 16000);
    await asrChunk({b64: core.toBase64(wav), mime: 'audio/wav', offset: 0, duration: 1}, cfg);
    return {ok: true, ms: Date.now() - t0, model: cfg.model || core.ASR_BY_ID[cfg.provider]?.name || '语音识别'};
  }

  /** The panel's model picker: only the model name of the saved configuration changes. */
  async function setModel(msg) {
    const model = text(msg.model, 200).trim();
    if (!/^[\w./:@+\-]{1,200}$/.test(model)) throw new AiError('bad-request', '模型名不对。');
    const cfg = await loadConfig();
    if (!cfg.baseUrl) throw new AiError('no-config', '还没有配置模型。');
    await chrome.storage.local.set({aiConfig: {...cfg, model}});
    return {ok: true, model};
  }

  async function openSettings(hash) {
    const base = chrome.runtime.getURL('ui/ai.html'), url = hash ? `${base}#${hash}` : base;
    try {
      const open = (await chrome.runtime.getContexts?.({contextTypes: ['TAB']}) || []).find(c => c.tabId >= 0 && c.documentUrl && c.documentUrl.split('#')[0] === base);
      if (open) {
        await chrome.tabs.update(open.tabId, hash ? {active: true, url} : {active: true});
        if (open.windowId >= 0) await chrome.windows.update(open.windowId, {focused: true}).catch(() => {});
        return {ok: true, reused: true};
      }
    } catch (_) { /* open a new tab instead */ }
    await chrome.tabs.create({url});
    return {ok: true};
  }
  /** Ask the video page in a tab to show its panel. From a content script: its own tab; from the popup: the active tab. */
  async function openPanel(msg, sender) {
    let tabId = Number.isInteger(sender?.tab?.id) ? sender.tab.id : Number.isInteger(msg.tabId) ? msg.tabId : null;
    if (tabId == null) tabId = (await chrome.tabs.query({active: true, lastFocusedWindow: true}))[0]?.id ?? null;
    if (tabId == null) throw new AiError('no-tab', '没找到视频页。');
    try { return (await chrome.tabs.sendMessage(tabId, {type: 'ai-open-panel', tab: text(msg.tab, 20), relayed: true}, {frameId: 0})) || {ok: true}; }
    catch (_) { throw new AiError('no-tab', '这个页面上没有 AI 助手，先打开一个 B 站视频。'); }
  }

  /* ---------- messages ---------- */
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (typeof msg?.type !== 'string' || !msg.type.startsWith('ai-') || !own(sender)) return false;
    let job;
    switch (msg.type) {
      case 'ai-status': job = status(); break;
      case 'ai-sponsor-detect': job = sponsorDetect(msg, sender); break;
      case 'ai-open-settings': job = openSettings(/^[a-z-]{1,20}$/.test(msg.hash || '') ? msg.hash : ''); break;
      case 'ai-open-panel': if (msg.relayed) return false; job = openPanel(msg, sender); break;
      case 'ai-feed-plan': job = feedPlan(msg); break;
      case 'ai-feed-rank': job = feedRank(msg); break;
      case 'ai-asr-status': job = asrStatus(); break;
      case 'ai-asr-chunk': job = asrChunk(msg); break;
      case 'ai-asr-get': job = asrGet(msg); break;
      case 'ai-asr-put': job = asrPut(msg); break;
      case 'ai-set-model': job = setModel(msg); break;
      case 'ai-asr-test': if (!fromPage(sender)) return false; job = asrTest(msg.config); break;
      // The rest carry or change the user's configuration: extension pages only, never a web page's content script.
      case 'ai-test': if (!fromPage(sender)) return false; job = testConnection(msg.config); break;
      case 'ai-models': if (!fromPage(sender)) return false; job = listModels(msg.config); break;
      case 'ai-cache-clear': if (!fromPage(sender)) return false; job = serial(() => chrome.storage.local.remove(['aiCache', 'aiAsrCache'])).then(() => ({ok: true})); break;
      case 'ai-usage-reset': if (!fromPage(sender)) return false; job = serial(() => chrome.storage.local.remove('aiUsage')).then(() => ({ok: true})); break;
      default: return false;
    }
    Promise.resolve(job).then(reply, e => reply(fail(e)));
    return true;
  });

  /* ---------- streaming port ----------
     page -> worker: {type:'run', id, kind, bvid, cid, meta, lines, question?, history?, force?} | {type:'cancel', id}
                  | {type:'request', id, request:{type:'ai-feed-plan'|'ai-feed-rank'|'ai-asr-chunk', …}}
     worker -> page: {type:'start'|'stage'|'delta'|'done'|'error', id, …} */
  async function oneShot(msg, signal) {
    switch (msg?.type) {
      case 'ai-feed-plan': return feedPlan(msg, signal);
      case 'ai-feed-rank': return feedRank(msg, signal);
      case 'ai-asr-chunk': return asrChunk(msg, undefined, signal);
      default: throw new AiError('bad-request', '不认识的任务。');
    }
  }
  // Optional chaining: a host without ports (unit-test harnesses) still gets the message API above.
  chrome.runtime.onConnect?.addListener(port => {
    if (port.name !== 'ai-stream' || !own(port.sender)) return;
    const jobs = new Map();
    let open = true;
    const post = m => { if (!open) return; try { port.postMessage(m); } catch (_) { open = false; } };
    port.onMessage.addListener(msg => {
      const id = typeof msg?.id === 'string' ? msg.id.slice(0, 64) : '';
      if (!id) return;
      if (msg.type === 'cancel') { jobs.get(id)?.abort(); jobs.delete(id); return; }
      if (!['run', 'request'].includes(msg.type) || jobs.has(id)) return;
      const ctl = new AbortController();
      jobs.set(id, ctl);
      const emit = m => { if (!ctl.signal.aborted) post({...m, id}); };
      const job = msg.type === 'request'
        ? oneShot(msg.request, ctl.signal).then(result => emit({type: 'done', result}))
        : runJob(msg, emit, ctl.signal);
      job.catch(e => emit({type: 'error', code: e?.code || 'error', message: String(e?.message || e), origin: e?.origin}))
        .finally(() => { if (jobs.get(id) === ctl) jobs.delete(id); });
    });
    port.onDisconnect.addListener(() => {
      open = false;
      void chrome.runtime.lastError;
      for (const c of jobs.values()) c.abort();
      jobs.clear();
    });
  });
})();
