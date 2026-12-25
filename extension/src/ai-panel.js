/* BiliThrottle AI 助手 — the panel on B 站 video pages (isolated world).
 *
 * The video workbench opens a panel with seven tabs: 速览, 大纲, 导图, 自测, 评论, 追问, 字幕.
 * One click is enough: opening the panel (or switching to a tab that has nothing yet) starts that tab's request.
 * This script fetches the video's metadata, subtitles, hot comments and, for videos without subtitles, its audio
 * track in the page (with the user's own B 站 login state), hands them to the service worker, and renders the reply
 * as it streams in. It never sees the API key. Nothing reaches a model before the user opens the panel or clicks,
 * unless 打开视频时自动分析 is on.
 *
 * Subtitles (checked on the live site, 2026-12): the list comes from x/player/v2 (no wbi signature needed;
 * it leaves out AI subtitles when logged out) merged with x/v2/dm/view (JSON, lists the AI subtitle even
 * when logged out). The subtitle file itself is public JSON on an hdslb.com host and must be fetched
 * without credentials. Comments come from x/v2/reply/wbi/main (logged out, B 站 returns only three);
 * the audio from x/player/wbi/playurl, cut along its sidx index into slices of a few minutes.
 */
(function () {
  'use strict';
  const core = globalThis.__BTR_AI_CORE__, ui = globalThis.__BTR_UI__, client = globalThis.__BTR_AI_CLIENT__;
  if (!core || !ui || !client || window.top !== window || globalThis.__BTR_AI__) return;

  const GONE = '扩展刚更新过，刷新一下页面再用。';
  const KIND_INFO = {
    brief: {go: '生成速览', idle: d => `视频长 ${d}。先看要点，再挑感兴趣的片段。`, idleMeta: '这个视频没有字幕，只能根据标题和简介粗略判断。'},
    outline: {go: '生成大纲', idle: () => '按内容分成几个章节，点时间直接跳过去。', idleMeta: '这个视频没有字幕，没法分段。'},
    mindmap: {go: '生成导图', idle: () => '把内容整理成一张思维导图，可以折叠、放大、导出成图片。', idleMeta: '这个视频没有字幕，导图只能根据标题和简介画个大概。'},
    quiz: {go: '出几道题', idle: () => '看完考考自己：按视频内容出题，翻开答案能跳回讲到的地方。', idleMeta: '这个视频没有字幕，只能根据标题和简介出几道粗略的题。'},
    comments: {go: '总结评论区', idle: () => '读热门评论：大家怎么看、在争什么、有没有人纠错。', idleMeta: ''}
  };
  // One click sends: the label is what the user sees, q is what the model gets.
  const SUGGEST = [
    {label: '最有用的三点', q: '这个视频最有用的三点是什么？每点给出时间。'},
    {label: '大白话讲一遍', q: '用初中生也能听懂的大白话，把这个视频的核心内容讲一遍，200 字以内。'},
    {label: '提到的资源', q: '列出视频里提到的书、工具、网站、产品和人名，每项一行，附时间和一句用途说明。没有就直说。'},
    {label: '哪里可能说错', q: '视频里有没有不准确、过时或有争议的说法？逐条写出时间、原话大意和问题所在；没有就直说。'},
    {label: '照着做的步骤', q: '如果我想照着视频去做，给我一份按顺序的行动清单，每一步附上视频里的时间。'},
    {label: '英文要点', q: 'Summarize this video in English: five bullet points, each with its timestamp.'}
  ];
  const SUGGEST_META = [{label: '这个视频大概讲什么', q: '根据标题和简介，这个视频大概讲什么？适合什么人看？'}];
  const COMMENT_SUGGEST = {label: '评论区怎么看', q: '评论区有哪些主流看法、补充或纠错？'};
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  let s = core.settings({}), status = null, asrSt = null, route = '', vid = null, gen = 0;
  let data = null, dataError = null, dataLoading = null;
  let open = false, readerRequested = false, tab = 'brief', query = '', paramsOpen = false, menuOpen = false;
  let results = freshResults(), chat = [], chatJob = null, chatUsage = null;
  let askClip = null, clipMessage = '', briefDetails = false, quizMarks = new Map();
  let host = null, rootEl = null, els = null, dark = false;
  let entryHost = null, entryRoot = null, badge = null, verdict = null, panelSize = null;
  let port = null, autoTimer = 0, paintQueued = false, lastLine = -1, lastChapter = -1;
  let transcript = null, followVideo = null, curve = null, chapters = null, pendingReply = null, errorTab = '';
  const searchable = new WeakMap();
  let collapsed = new Set(), zoomEl = null;
  const jobs = new Map(), dataCache = new Map();

  function freshResults() { const o = {}; for (const k of core.RESULT_KINDS) o[k] = {state: 'idle', text: '', stage: '', job: null}; return o; }

  /* ---------- talking to the service worker (never throws, also after an extension update) ---------- */
  const alive = () => { try { return !!chrome.runtime?.id; } catch (_) { return false; } };
  async function send(msg) {
    if (!alive()) return {ok: false, code: 'gone', error: GONE};
    try { return (await chrome.runtime.sendMessage(msg)) || {ok: false, code: 'gone', error: GONE}; }
    catch (_) { return {ok: false, code: 'gone', error: GONE}; }
  }
  function getPort() {
    if (port) return port;
    if (!alive()) return null;
    try { port = chrome.runtime.connect({name: 'ai-stream'}); } catch (_) { return null; }
    port.onMessage.addListener(m => { const fn = jobs.get(m?.id); if (!fn) return; if (m.type === 'done' || m.type === 'error') jobs.delete(m.id); fn(m); });
    port.onDisconnect.addListener(() => {
      try { void chrome.runtime.lastError; } catch (_) {}
      port = null;
      const waiting = [...jobs.values()]; jobs.clear();
      for (const fn of waiting) fn({type: 'error', code: 'disconnected', message: alive() ? '和扩展后台的连接断了，再试一次。' : GONE});
    });
    return port;
  }
  function startJob(payload, fn) {
    const p = getPort(), id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    if (!p) { fn({type: 'error', code: 'gone', message: GONE}); return null; }
    jobs.set(id, fn);
    try { p.postMessage({...payload, type: 'run', id}); } catch (_) { jobs.delete(id); fn({type: 'error', code: 'gone', message: GONE}); return null; }
    return id;
  }
  function cancelJob(id) {
    if (!id || !jobs.has(id)) return;
    jobs.delete(id);
    try { port?.postMessage({type: 'cancel', id}); } catch (_) {}
  }
  function cancelAll() { for (const id of [...jobs.keys()]) cancelJob(id); }
  async function refreshStatus() {
    const [r, a] = await Promise.all([send({type: 'ai-status'}), send({type: 'ai-asr-status'})]);
    status = r?.ok ? r : {ok: false, enabled: s.aiEnabled, configured: false, granted: false, gone: r?.code === 'gone'};
    asrSt = a?.ok ? a : null;
    return status;
  }
  const usable = () => !!(status?.ok && status.enabled && status.configured && status.granted);
  const asrUsable = () => !!(asrSt?.configured && asrSt.granted);

  /* ---------- video data, fetched in the page with the user's own login ---------- */
  class LoadError extends Error { constructor(code, message) { super(message); this.code = code; } }
  async function api(url) {
    let r;
    try { r = await fetch(url, {credentials: 'include', signal: AbortSignal.timeout(12000)}); } catch (_) { throw new LoadError('network', '没连上 B 站，检查一下网络。'); }
    // Risk control: stop here, no retries and no workarounds.
    if (r.status === 412 || r.status === 429) throw new LoadError('blocked', 'B 站暂时拒绝了请求，过一会儿再试。');
    let j; try { j = await r.json(); } catch (_) { throw new LoadError('bad', 'B 站返回的内容看不懂。'); }
    if (j?.code === -352 || j?.code === -412) throw new LoadError('blocked', 'B 站暂时拒绝了请求，过一会儿再试。');
    return j;
  }
  // WBI keys (for comments and the audio track) are shared with the homepage feed through chrome.storage.local.
  let wbi = null;
  async function wbiKeys() {
    const feed = globalThis.__BTR_FEED_CORE__;
    if (!feed) throw new LoadError('wbi', '扩展的组件没有加载完整，刷新页面再试。');
    if (wbi) return wbi;
    try {
      const {flowWbiKeys: c} = await chrome.storage.local.get('flowWbiKeys');
      if (c && Date.now() - c.at < 12 * 3600000 && /^[0-9a-f]{32}$/.test(c.img) && /^[0-9a-f]{32}$/.test(c.sub)) return (wbi = {img: c.img, sub: c.sub});
    } catch (_) {}
    const k = feed.keysFromNav(await api(feed.NAV));
    if (!k) throw new LoadError('wbi', '没拿到 B 站的签名密钥，过一会儿再试。');
    chrome.storage.local.set({flowWbiKeys: {...k, at: Date.now()}}).catch(() => {});
    return (wbi = k);
  }
  const signed = async (base, params) => `${base}?${globalThis.__BTR_FEED_CORE__.signWbi(params, await wbiKeys())}`;
  const loggedIn = () => /(?:^|;\s*)DedeUserID=\d+/.test(document.cookie);

  async function loadVideo(v) {
    const view = await api(`https://api.bilibili.com/x/web-interface/view?${v.bvid ? `bvid=${v.bvid}` : `aid=${v.aid}`}`);
    const d = view?.data;
    if (view?.code !== 0 || !d?.bvid) throw new LoadError('view', view?.message ? `没拿到视频信息：${view.message}` : '没拿到视频信息。');
    const pages = Array.isArray(d.pages) ? d.pages : [], page = pages[v.p - 1] || pages[0] || null, cid = page?.cid ?? d.cid;
    const soft = url => api(url).catch(() => null);
    const [tags, player, dm] = await Promise.all([
      soft(`https://api.bilibili.com/x/tag/archive/tags?bvid=${d.bvid}`),
      soft(`https://api.bilibili.com/x/player/v2?bvid=${d.bvid}&cid=${cid}`),
      soft(`https://api.bilibili.com/x/v2/dm/view?aid=${d.aid}&oid=${cid}&type=1`)
    ]);
    return {
      bvid: d.bvid, aid: d.aid, cid: String(cid), p: page?.page || 1, replies: Number(d.stat?.reply) || 0,
      meta: {
        title: String(d.title || ''), owner: String(d.owner?.name || ''), zone: String(d.tname_v2 || d.tname || ''), desc: String(d.desc || ''),
        duration: Number(page?.duration || d.duration) || 0, part: page?.page || 1,
        tags: (Array.isArray(tags?.data) ? tags.data : []).map(t => String(t?.tag_name || '')).filter(Boolean),
        parts: pages.map(p => ({page: p.page, title: String(p.part || ''), duration: Number(p.duration) || 0})),
        chapters: (Array.isArray(player?.data?.view_points) ? player.data.view_points : []).map(c => ({t: Number(c?.from) || 0, title: String(c?.content || '')})).filter(c => c.title)
      },
      subs: core.subtitleList([player?.data?.subtitle?.subtitles, dm?.data?.subtitle?.subtitles], d.aid, cid),
      needLogin: player?.data?.need_login_subtitle === true, sub: null, lines: [], blocks: [], tokens: 0,
      comments: null, cmJob: null, cmError: null, asrJob: null, asr: {state: 'idle', stage: '', error: ''}
    };
  }
  function setLines(d, lines) {
    d.lines = lines; d.blocks = core.toBlocks(lines, 30);
    d.tokens = core.estimateTokens(core.renderBlocks(d.blocks));
  }
  async function loadSubtitle(d, lan) {
    const pick = core.pickSubtitle(d.subs, lan);
    d.sub = pick; setLines(d, []);
    if (!pick) {
      // A transcript made earlier by speech recognition stands in for missing subtitles.
      const hit = await send({type: 'ai-asr-get', bvid: d.bvid, cid: d.cid});
      if (hit?.ok) useAsr(d, hit.lines, hit.model);
      return;
    }
    let lines = [];
    try {
      const r = await fetch(pick.url, {credentials: 'omit', signal: AbortSignal.timeout(12000)});
      if (r.ok) lines = core.subtitleLines(await r.json());
    } catch (_) { /* treated as "no subtitles" below */ }
    setLines(d, lines);
  }
  function useAsr(d, packed, model) {
    d.sub = {id: 'asr', lan: 'asr', label: `语音识别${model ? ` · ${model}` : ''}`, url: '', ai: true, asr: true};
    setLines(d, core.subtitleLines(packed));
    d.asr = {state: 'done', stage: '', error: ''};
  }
  /** The current video's data (cached per video and part). Rejects with a LoadError. */
  function ensureData() {
    if (data) return Promise.resolve(data);
    if (dataLoading) return dataLoading;
    const mine = gen, v = vid, key = route;
    if (!v) return Promise.reject(new LoadError('no-video', '这不是视频页。'));
    const cached = dataCache.get(key);
    const job = (cached ? Promise.resolve(cached) : loadVideo(v).then(async d => { await loadSubtitle(d); return d; }))
      .then(d => {
        if (mine !== gen) throw new LoadError('stale', '');
        dataCache.set(key, d);
        if (dataCache.size > 4) dataCache.delete(dataCache.keys().next().value);
        data = d; dataError = null;
        return d;
      })
      .catch(e => { if (mine === gen) dataError = e instanceof LoadError ? e : new LoadError('error', '读取视频信息时出错了。'); throw e; })
      .finally(() => { if (dataLoading === job) dataLoading = null; });
    dataLoading = job;
    return job;
  }

  /* ---------- comments ---------- */
  function loadComments(d) {
    if (d.comments) return Promise.resolve(d.comments);
    if (d.cmJob) return d.cmJob;
    d.cmJob = (async () => {
      const pages = [];
      let offset = '';
      for (let i = 0; i < 3; i++) {
        const j = await api(await signed('https://api.bilibili.com/x/v2/reply/wbi/main', {oid: d.aid, type: 1, mode: 3, pagination_str: JSON.stringify({offset}), plat: 1, web_location: 1315875}));
        if (j?.code !== 0) { if (!i) throw new LoadError('comments', j?.code === 12061 ? 'UP 主关闭了评论区。' : j?.message ? `没读到评论：${j.message}` : '没读到评论。'); break; }
        const pg = core.parseReplies(j); pages.push(pg);
        if (pg.end || !pg.next) break;
        offset = pg.next;
        await sleep(350); // a person scrolling, not a crawler
      }
      const list = core.mergeComments(pages);
      d.comments = {list, total: Math.max(pages[0]?.total || 0, d.replies || 0, list.length), text: core.commentsText(list, 7000), limited: !loggedIn() && list.length <= 3};
      d.cmError = null;
      return d.comments;
    })().catch(e => { d.cmError = e; throw e; }).finally(() => { d.cmJob = null; });
    return d.cmJob;
  }

  /* ---------- speech recognition: the audio track, cut along its sidx index, sent slice by slice ---------- */
  function byteRange(raw) {
    const m = /^(\d+)-(\d+)$/.exec(String(raw || ''));
    if (!m) return null;
    const start = Number(m[1]), end = Number(m[2]);
    return Number.isSafeInteger(end) && start <= end ? {start, end} : null;
  }
  function audioTrack(a) {
    const base = a?.segment_base || a?.segmentBase || a?.SegmentBase;
    const init = byteRange(base?.initialization || base?.Initialization);
    const index = byteRange(base?.index_range || base?.indexRange || base?.IndexRange);
    if (!init || !index || init.end >= index.start || index.end > 2 * 1024 * 1024) return null;
    const backup = a.backup_url || a.backupUrl;
    const urls = [a.base_url || a.baseUrl, ...(Array.isArray(backup) ? backup : [])]
      .filter(u => typeof u === 'string').map(u => u.replace(/^\/\//, 'https://')).filter(u => /^https:\/\//.test(u));
    return urls.length ? {init, index, urls: [...new Set(urls)].slice(0, 3), bandwidth: Number(a.bandwidth) || Infinity} : null;
  }
  async function fetchRange(urls, from, to, signal) {
    let last = null;
    for (const url of urls) {
      signal.throwIfAborted();
      const ctl = new AbortController(), abort = () => ctl.abort(signal.reason);
      const timer = setTimeout(() => ctl.abort(), 15000);
      signal.addEventListener('abort', abort, {once: true});
      try {
        const r = await fetch(url, {headers: {Range: `bytes=${from}-${to}`}, credentials: 'omit', signal: ctl.signal});
        const range = r.headers.get('content-range');
        if (r.status !== 206 || range && !range.startsWith(`bytes ${from}-${to}/`)) {
          r.body?.cancel().catch(() => {});
          throw new LoadError('audio', `音轨服务器未返回指定分段（HTTP ${r.status}）。`);
        }
        const bytes = new Uint8Array(await r.arrayBuffer());
        if (bytes.length !== to - from + 1) throw new LoadError('audio', '下载的音轨分段不完整。');
        return bytes;
      } catch (error) {
        signal.throwIfAborted();
        last = error instanceof LoadError ? error : new LoadError('audio', '音轨下载失败，请检查网络后重试。');
      } finally { clearTimeout(timer); signal.removeEventListener('abort', abort); }
    }
    throw last || new LoadError('audio', '下载音轨失败。');
  }
  /** 16 kHz mono WAV for services that cannot read the m4a slices (and for Gemini, which wants WAV). */
  async function toWav(bytes) {
    const ac = new OfflineAudioContext(1, 16000, 16000);
    const buf = await ac.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const n = buf.length, mono = new Float32Array(n);
    for (let c = 0; c < buf.numberOfChannels; c++) { const ch = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += ch[i] / buf.numberOfChannels; }
    return core.wavBytes(mono, buf.sampleRate);
  }
  function transcribe(d) {
    if (d.asrJob) return d.asrJob;
    const ctl = d.asrController = new AbortController(), {signal} = ctl;
    const stage = text => { d.asr = {state: 'running', stage: text, error: ''}; repaint(); };
    stage('正在检查听写服务…');
    d.asrJob = (async () => {
      const st = await send({type: 'ai-asr-status'});
      signal.throwIfAborted();
      if (!st?.configured) throw new LoadError('no-asr', st?.problem || '还没有设置语音识别。');
      if (!st.granted) throw new LoadError('no-asr', `还没有授权访问 ${st.host}，到设置里点「保存并授权」。`);
      const sidx = globalThis.__BILI_SIDX__;
      if (!sidx) throw new LoadError('audio', '扩展的组件没有加载完整，刷新页面再试。');
      stage('正在找音轨…');
      const pu = await api(await signed('https://api.bilibili.com/x/player/wbi/playurl', {bvid: d.bvid, cid: d.cid, fnval: 16, fnver: 0, fourk: 0}));
      const audios = Array.isArray(pu?.data?.dash?.audio) ? pu.data.dash.audio : [];
      const a = audios.map(audioTrack).filter(Boolean).sort((x, y) => x.bandwidth - y.bandwidth)[0];
      if (!a) throw new LoadError('audio', pu?.code && pu.code !== 0 ? `拿不到音轨：${pu.message || pu.code}` : '这个视频没有单独的音轨，没法听写。');
      const {urls, init: initRange, index: indexRange} = a;
      const head = await fetchRange(urls, initRange.start, indexRange.end, signal);
      const index = sidx.parseSidx(head.subarray(indexRange.start - initRange.start), indexRange.start);
      if (!index?.segments?.length) throw new LoadError('audio', '音轨的索引读不出来。');
      const init = head.slice(0, initRange.end - initRange.start + 1), wav = ['gemini', 'deepseek'].includes(st.format);
      const chunks = core.asrChunks(index.segments, {seconds: st.chunk || 600});
      const lines = [];
      let next = 0, done = 0;
      stage(`正在听写 0/${chunks.length}…`);
      const lane = async () => {
        while (next < chunks.length && !signal.aborted) {
          const c = chunks[next++];
          const body = await fetchRange(urls, c.byteStart, c.byteEnd, signal);
          let file = new Uint8Array(init.length + body.length); file.set(init); file.set(body, init.length);
          let mime = 'audio/mp4';
          if (wav) { file = await toWav(file); mime = 'audio/wav'; }
          const msg = {type: 'ai-asr-chunk', mime, offset: c.startTime, duration: c.endTime - c.startTime, title: d.meta.title};
          signal.throwIfAborted();
          let r = await client.request({...msg, b64: core.toBase64(file)}, signal, 240000);
          if (!r?.ok && r?.code === 'format' && !wav) r = await client.request({...msg, mime: 'audio/wav', b64: core.toBase64(await toWav(file))}, signal, 240000);
          signal.throwIfAborted();
          if (!r?.ok) throw new LoadError(r?.code || 'asr', r?.error || '语音识别失败了。');
          lines.push(...r.lines);
          stage(`正在听写 ${++done}/${chunks.length}…`);
        }
      };
      await Promise.all(Array.from({length: Math.min(3, chunks.length)}, lane));
      signal.throwIfAborted();
      const sorted = core.subtitleLines(lines);
      if (!sorted.length) throw new LoadError('asr', '没听出内容，这个视频可能只有音乐。');
      const packed = core.packLines(sorted);
      useAsr(d, packed, st.model);
      send({type: 'ai-asr-put', bvid: d.bvid, cid: d.cid, lines: packed, model: st.model});
    })().catch(e => {
      const cancelled = signal.aborted;
      ctl.abort();
      d.asr = {state: cancelled ? 'idle' : 'error', stage: '', error: cancelled ? '' : e?.message || '语音识别失败了。'};
      throw e;
    }).finally(() => { d.asrJob = null; d.asrController = null; repaint(); });
    return d.asrJob;
  }

  /* ---------- player ---------- */
  const videoEl = () => document.querySelector('.bpx-player-video-wrap video, .bpx-player-video-area video, .bpx-player-container video') || document.querySelector('video');
  function seek(t) {
    const v = videoEl();
    if (!v || !Number.isFinite(t)) return;
    try { v.currentTime = Math.max(0, t); if (v.paused) v.play?.()?.catch?.(() => {}); } catch (_) {}
  }

  /* ---------- styles ---------- */
  const PANEL_CSS = `
:host{all:initial}
:host([data-docked]){display:block;min-width:0}
:host([hidden]){display:none!important}
${ui.scoped('.root')}
*{box-sizing:border-box;margin:0}
.root{font:14px/1.58 var(--btr-font);font-optical-sizing:auto;color:var(--btr-text1);-webkit-font-smoothing:antialiased;
  --ai-page:#f4f3f0;--ai-base:#fefefd;--ai-dim:rgb(20 20 22/.055);--ai-hover:rgb(20 20 22/.07);--ai-select:#19191b;
  --ai-on:#fefefd;--ai-edge:rgb(20 20 22/.09);--ai-sub:#4a4a4f;--ai-note:#5f5f65;--ai-ink:var(--sl-amb-ink,var(--sl-pink-ink,#ad2354));
  --ai-text:#19191b;--ai-shadow:0 0 0 .5px rgb(20 20 22/.08),0 1px 2px rgb(20 20 22/.04);--shine:#ffffff75}
.root.dark{--ai-page:#161617;--ai-base:#232326;--ai-dim:rgb(238 235 229/.075);--ai-hover:rgb(238 235 229/.085);--ai-select:#f5f4f2;--ai-on:#19191b;
  --ai-edge:rgb(238 235 229/.1);--ai-sub:#cbcacc;--ai-note:#a5a4aa;--ai-ink:var(--sl-amb-ink,var(--sl-pink-ink,#ff9bb8));--ai-text:#f5f4f2;--ai-shadow:0 0 0 .5px rgb(238 235 229/.08);--shine:#ffffff18}
.root.slate{--ai-text:var(--btr-text1);--ai-sub:var(--btr-text2);--ai-note:var(--btr-text3);--ai-select:var(--btr-text1);--ai-on:var(--btr-on-brand)}
.panel{display:flex;flex-direction:column;min-height:0;min-width:0;color:var(--ai-text);container:ai / inline-size}
.panel:focus{outline:none}
/* Keep keyboard focus on the section without outlining the whole workbench. */
.panel:focus-visible .grip b{text-decoration:underline;text-decoration-color:var(--ai-ink);text-underline-offset:4px;text-decoration-thickness:1px}
.grip{display:flex;align-items:center;min-width:0;gap:7px;flex:1}
.reader .grip{cursor:grab;user-select:none;touch-action:none;padding-block:5px}
.reader .grip:active{cursor:grabbing}
:host([data-docked]) .panel{max-height:clamp(365px,67dvh,720px);border-top:1px solid var(--ai-edge);margin-top:4px}
.reader{inset:0;margin:auto;padding:0;width:min(740px,calc(100vw - 24px));height:min(680px,calc(100dvh - 28px));max-width:calc(100vw - 24px);max-height:calc(100dvh - 28px);
  overflow:auto;overscroll-behavior:contain;background-color:var(--ai-page);color:inherit;border:0;border-radius:26px;box-shadow:0 0 0 .5px rgb(20 20 22/.12),0 24px 64px -20px rgb(20 20 22/.34)}
:host([data-docked]) .slate .panel{border:0;margin:2px 0 0;padding:0 4px 3px;background:color-mix(in srgb,var(--ai-page) 80%,transparent);border-radius:20px}
.slate .reader{background:radial-gradient(ellipse 240px 140px at var(--btr-ray,-380px -180px),var(--shine),transparent),color-mix(in srgb,var(--ai-page) 57%,var(--btr-g3-tint));
  border:var(--btr-g-border);-webkit-backdrop-filter:var(--btr-g3-filter);backdrop-filter:var(--btr-g3-filter);box-shadow:var(--btr-g-edge),var(--btr-g-shadow-3)}
.reader.leaving{pointer-events:none}
.reader.leaving::backdrop{background:transparent}
@starting-style{.reader[open]::backdrop{background:transparent}}
.reader::backdrop{background:rgb(16 16 18/.32);transition:background-color .23s ease}
.reader .panel{height:100%}
header{display:flex;align-items:center;gap:2px;padding:8px 5px 6px;flex:none;min-width:0}
header b{font-size:15px;font-weight:600;white-space:nowrap;margin-right:7px}
.panel>header b{display:inline-flex;align-items:center;gap:6px;font-size:14px;letter-spacing:-.01em;padding-left:4px;margin-right:0}
header b svg{width:16px;height:16px;color:var(--ai-ink)}
.reader header b svg{width:18px;height:18px}
.reader .panel>header{padding:16px 17px 12px 22px;gap:5px}
.reader .panel>header b{font-size:15px;padding-left:0;margin-right:5px}
.model{flex:0 1 auto;min-width:0;margin-right:auto;font-size:11.5px;line-height:1.6;color:var(--ai-note);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.model:empty{display:none}
:host([data-docked]) .panel .configure{display:none}
button{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}
button:focus-visible,textarea:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--ai-ink);outline-offset:1px}
.icon{flex:none;width:31px;height:31px;display:grid;place-items:center;border:0;border-radius:50%;background:transparent;color:var(--ai-sub);transition:background-color .18s ease,color .18s ease}
.icon:hover,.icon[aria-expanded=true]{background:var(--ai-hover);color:var(--ai-text)}
.icon svg{width:16px;height:16px;display:block}
.params{flex:none;display:grid;grid-template-columns:auto minmax(0,1fr);gap:9px 12px;align-items:center;margin:2px 6px 10px;padding:12px 14px;border-radius:16px;background:var(--ai-base);box-shadow:var(--ai-shadow);font-size:12.5px;max-height:min(320px,38dvh);overflow:auto;overscroll-behavior:contain}
.params>span{color:var(--btr-text2);white-space:nowrap}
.params select{height:30px;min-width:0;max-width:100%;padding:0 9px;border:0;border-radius:9px;background:var(--ai-dim);color:inherit;font:inherit;cursor:pointer}
.params small{grid-column:1/-1;color:var(--btr-text3);line-height:1.5}
.params>.more-settings{grid-column:1/-1;justify-self:start;padding-inline:0;color:var(--btr-brand-text)}
.params label{display:inline-flex;align-items:center;gap:8px;color:inherit;cursor:pointer}
.seg{display:inline-flex;flex-wrap:wrap;gap:2px;padding:3px;border-radius:10px;background:var(--ai-dim)}
.seg button{flex:1;border:0;padding:3px 4px;border-radius:7px;background:transparent;color:var(--ai-sub);font-size:12px;white-space:nowrap}
.seg button[aria-pressed=true]{background:var(--ai-base);color:var(--ai-text);font-weight:600;box-shadow:var(--ai-shadow)}
.icon.close{background:var(--ai-dim)}
.icon.close:hover,.icon:active{background:color-mix(in srgb,var(--ai-text) 13%,transparent)}
.params input{accent-color:var(--ai-ink);width:16px;height:16px}
.params option,.tools option{background:var(--ai-base);color:var(--ai-text)}
.tabs{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(35px,1fr);margin:1px 5px 0;padding:3px;border-radius:999px;background:var(--ai-dim);flex:none;overflow-x:auto;scrollbar-width:none}
.reader :is(.tabs,.params){margin-inline:20px}
.tabs::before{content:"";grid-area:1/1;border-radius:inherit;background:var(--ai-select);box-shadow:0 1px 3px rgb(20 20 22/.14);transform:translateX(var(--tab,0%));transition:transform 320ms var(--sl-ease-glass,var(--btr-ease));pointer-events:none}
.tabs button:first-child{grid-area:1/1}
.tabs button{position:relative;min-height:30px;line-height:1.4;padding:4px 2px;border:0;border-radius:inherit;background:none;color:var(--ai-sub);font-size:13px;font-weight:500;white-space:nowrap;transition:color .18s ease,background-color .16s ease}
.tabs button:focus-visible{outline-offset:-2px}
.tabs button:hover{color:var(--ai-text);background:var(--ai-dim)}
.tabs button[aria-selected=true]{color:var(--ai-on);font-weight:600;background:transparent}
.tabs button[data-busy]::before{content:"";position:absolute;top:4px;right:4px;width:5px;height:5px;border-radius:50%;background:var(--btr-brand);animation:pulse 1.1s ease-in-out infinite}
.notice{flex:none;display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px;margin:10px 4px 0;padding:7px 10px;border-radius:9px;background:var(--btr-warn-bg);color:var(--btr-warn-fg);font-size:12px;line-height:1.55}
.notice.quiet{align-items:center;gap:4px 8px;margin-top:8px;padding:0 4px;background:none;color:var(--ai-note)}
.notice.quiet::before{content:"";flex:none;align-self:center;width:5px;height:5px;border-radius:50%;background:var(--btr-ok)}
.notice button{border:0;padding:0;background:none;color:inherit;font-weight:600;text-decoration:underline;text-underline-offset:2px}
.notice.quiet button{color:var(--ai-ink);font-weight:500;text-decoration:none;min-height:23px}
.notice.quiet button:hover{text-decoration:underline}
.body{position:relative;flex:1;min-height:0;overflow:auto;padding:11px 7px 12px;scrollbar-width:thin;scrollbar-color:transparent transparent;overflow-wrap:anywhere;overscroll-behavior:contain}
.reader .body{min-height:64px;padding:17px 22px 20px}
.reader .notice{margin-inline:20px}
.foot{flex:none;position:relative;display:flex;align-items:center;gap:1px;padding:7px 4px;border-top:1px solid var(--ai-edge);font-size:12px;color:var(--ai-sub);min-height:41px}
.foot .meta{color:var(--ai-note);font-size:11.5px;padding-left:3px;font-variant-numeric:tabular-nums}
.reader .foot{padding-inline:18px 30px}
.foot .meta{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.btn{flex:none;padding:4px 9px;min-height:30px;border-radius:10px;border:1px solid transparent;background:transparent;font-size:12.5px;font-weight:500;color:var(--ai-sub);white-space:nowrap;transition:color var(--btr-fast) ease,background-color var(--btr-fast) ease}
.btn:hover,.btn[aria-expanded=true]{background:var(--ai-hover);color:var(--ai-text)}
.btn.primary{background:var(--ai-select);border-color:transparent;color:var(--ai-on);font-size:13px;font-weight:600;padding:6px 16px;border-radius:999px}
.btn.primary:hover{background:color-mix(in srgb,var(--ai-select) 88%,var(--ai-on));border-color:transparent;color:var(--ai-on)}
.btn:disabled{opacity:.5;cursor:default}
.menu{position:absolute;right:8px;bottom:calc(100% + 3px);z-index:3;min-width:190px;padding:6px;border:1px solid var(--ai-edge);border-radius:16px;background:var(--ai-base);box-shadow:var(--btr-shadow)}
.menu button{display:flex;justify-content:space-between;gap:16px;width:100%;padding:7px 10px;border:0;border-radius:8px;background:none;color:var(--btr-text1);font-size:12.5px;text-align:left}
.menu button:hover{background:var(--btr-soft)}
.menu button small{color:var(--btr-text3)}
.menu hr{border:0;border-top:1px solid var(--btr-line);margin:4px 6px}
.empty{display:flex;flex-direction:column;align-items:flex-start;gap:10px;padding:6px 0}
.empty p{color:var(--btr-text2)}
.empty.hero{align-items:center;text-align:center;gap:8px;padding:20px 12px 17px}
.empty.hero p{color:var(--ai-sub);font-size:13.5px;line-height:1.55;max-width:30em;text-wrap:pretty}
.empty.hero small{max-width:30em}
.empty.hero .btn.primary{padding:8px 22px}
.badge{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:color-mix(in srgb,var(--ai-ink) 9%,transparent);color:var(--ai-ink);margin-bottom:4px}
.badge svg{width:21px;height:21px}
.empty small{color:var(--ai-note);font-size:12px;line-height:1.55}
.row{display:flex;gap:8px;flex-wrap:wrap}
.err{color:var(--btr-danger)}
.refresh-error{display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding:10px 12px;margin-bottom:12px;border-radius:12px;background:var(--btr-warn-bg);color:var(--btr-warn-fg);font-size:12.5px}
.stage{display:flex;align-items:center;gap:9px;color:var(--ai-note);font-size:13px;padding:12px 4px 10px}
.dots{display:inline-flex;gap:3px}.dots i{width:4px;height:4px;border-radius:50%;background:var(--btr-brand);animation:pulse 1.1s ease-in-out infinite}.dots i:nth-child(2){animation-delay:.15s}.dots i:nth-child(3){animation-delay:.3s}
@keyframes pulse{0%,80%,100%{opacity:.25}40%{opacity:1}}
.rich>*+*{margin-top:8px}
.rich .h{font-weight:600;font-size:14px;margin-top:14px}
.rich .kv{display:flex;gap:8px;align-items:baseline}
.rich .kv .k{flex:none;min-width:4.2em;color:var(--btr-text3);font-size:12px}
.rich .kv .v{flex:1;min-width:0}
.rich .kv.head{display:block;margin-top:12px}.rich .kv.head .k{font-size:12px;font-weight:600;color:var(--btr-text2)}
.rich .li,.rich .ol{display:flex;gap:8px;align-items:baseline}
.rich .li::before{content:"";flex:none;width:4px;height:4px;border-radius:50%;background:var(--btr-text3);transform:translateY(-3px)}
.rich .ol .n{flex:none;width:1.3em;color:var(--btr-brand-text);font-weight:600;font-variant-numeric:tabular-nums}
.rich .li>span,.rich .ol>span:last-child{flex:1;min-width:0}
.chip{display:inline-block;padding:1px 10px;border-radius:999px;font-weight:600;font-size:13px;background:var(--btr-soft);color:var(--btr-text1)}
.chip.full{background:color-mix(in srgb,var(--btr-ok) 16%,transparent);color:var(--btr-ok)}
.chip.partial{background:var(--btr-brand-soft);color:var(--btr-brand-text)}
.chip.skip{background:var(--btr-soft2);color:var(--btr-text2)}
.ts{display:inline-block;padding:0 6px;margin:0 1px;border:0;border-radius:6px;background:var(--btr-brand-soft);color:var(--btr-brand-text);font-size:12px;line-height:1.6;font-variant-numeric:tabular-nums;white-space:nowrap;vertical-align:baseline;transition:background-color var(--btr-fast) ease,color var(--btr-fast) ease}
button.ts:hover{background:var(--btr-brand-fill);color:var(--btr-on-brand)}
.chaps{display:flex;flex-direction:column;gap:3px}
.chap{display:flex;gap:10px;align-items:baseline;width:100%;padding:9px;border:0;border-radius:12px;background:transparent;text-align:left;transition:background-color var(--btr-fast) ease}
.chap:hover{background:var(--btr-soft)}
.chap[aria-current=true]{background:color-mix(in srgb,var(--ai-ink) 8%,transparent);color:var(--ai-ink)}
.chap .ts{flex:none;min-width:3.4em;text-align:center}
.chap b{display:block;font-weight:600}
.chap small{display:block;color:var(--btr-text2);font-size:12px;line-height:1.5}
.sub{font-size:12px;font-weight:600;color:var(--btr-text3);margin:14px 0 4px}
.map{margin:0 -6px;padding:8px;overflow:auto;scrollbar-width:thin;border:1px solid var(--btr-line);border-radius:10px;background:var(--btr-bg2)}
.map svg{display:block;max-width:none}
.map [data-t]:hover text,.zoom [data-t]:hover text{text-decoration:underline}
.maptools,.zoom-actions{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.maptools{margin-bottom:8px}
.resize{display:none;position:absolute;bottom:2px;right:2px;width:26px;height:26px;border:0;border-radius:6px;background:transparent;color:var(--btr-text2);cursor:nwse-resize;touch-action:none}
.reader .resize{display:grid;place-items:center}
.resize:hover{background:var(--btr-soft);color:var(--btr-brand-text)}
.resize svg{width:16px;height:16px}
.sources{margin-top:14px;padding:9px 0 0;border-top:1px solid var(--btr-line);font-size:12px;color:var(--btr-text2)}
.sources b{display:block;margin-bottom:4px;color:var(--btr-text1)}
.sources ol{margin:0;padding-left:20px}.sources li+li{margin-top:6px}
.sources a{color:var(--btr-brand-text);overflow-wrap:anywhere;text-underline-offset:2px}
.sources small{display:block;color:var(--btr-text3);line-height:1.35;overflow-wrap:anywhere}
.zoom{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;padding:0;border:0;margin:0;background:var(--btr-bg);color:inherit}
.zoom[open]{display:flex;flex-direction:column}
.zoom header{padding:12px 16px;gap:8px 16px;flex-wrap:wrap;border-bottom:1px solid var(--btr-line)}
.zoom header b{flex:1 1 210px;overflow:hidden;text-overflow:ellipsis}
.zoom-actions output{min-width:44px;text-align:center;font-variant-numeric:tabular-nums;color:var(--btr-text2)}
.zoom .canvas{flex:1;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;cursor:grab;background:var(--btr-bg2)}
.zoom .canvas.dragging{cursor:grabbing;user-select:none}
.zoom .paper{width:max-content;height:max-content;min-width:100%;min-height:100%;padding:24px;display:grid;place-items:center}
.zoom svg{display:block;max-width:none}
.chat{display:flex;flex-direction:column;gap:15px;padding:2px}
.msg.user{align-self:flex-end;max-width:86%;padding:9px 13px;border-radius:17px 17px 5px 17px;background:var(--ai-dim);font-size:13.5px;white-space:pre-wrap;word-break:break-word}
.msg.bot{align-self:stretch;line-height:1.7}
.sugs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;gap:6px;margin-top:8px}
.sugs .btn{min-height:34px;padding:6px 8px;border:0;border-radius:12px;background:var(--ai-base);box-shadow:var(--ai-shadow);color:var(--ai-text);font-size:13px;white-space:normal;text-wrap:balance}
.sugs .btn:hover{background:color-mix(in srgb,var(--ai-ink) 7%,var(--ai-base));color:var(--ai-ink)}
.reader .sugs{max-width:520px}
.ask-tools{justify-content:space-between;gap:2px;padding-inline:4px}
.ask-tools .btn,.tools .btn{color:var(--ai-ink);padding-inline:7px}
.clip-action{display:inline-flex;align-items:center;gap:5px;font-weight:600}
.clip-action svg{width:15px;height:15px}
.clip-preview{padding:13px 14px;background:var(--ai-base);border-radius:15px;box-shadow:var(--ai-shadow)}
.clip-preview h3{font-size:13px;color:var(--ai-note);margin-bottom:6px}
.clip-preview .line{line-height:1.5}
.ask-context{display:flex;align-items:center;gap:4px;margin:0 7px 4px;padding:5px 7px 5px 12px;border-radius:12px;background:color-mix(in srgb,var(--ai-ink) 8%,transparent);color:var(--ai-ink);font-size:12.5px}
.ask-context>span{flex:1;display:flex;align-items:baseline;gap:1px 8px;flex-wrap:wrap;text-wrap:balance}
.ask-context b{font-weight:600;font-variant-numeric:tabular-nums}
.ask-context .btn{line-height:1;min-height:24px}
.clip-message{color:var(--btr-text3);font-size:12px}
.reader .ask-tools{padding-inline:16px}
.ask{flex:none;display:flex;gap:5px;align-items:flex-end;padding:5px;margin:3px 7px 10px;border-radius:20px;box-shadow:0 0 0 1px var(--ai-edge),var(--ai-shadow);background:var(--ai-base)}
.ask textarea{flex:1;min-width:0;resize:none;height:34px;max-height:96px;padding:6px 9px;border:none;border-radius:16px;background:transparent;color:var(--ai-text);font:inherit;line-height:1.52}
@supports(field-sizing:content){.ask textarea{height:auto;min-height:34px;field-sizing:content}}
.ask textarea::placeholder,.tools input::placeholder{color:var(--ai-note)}
.tools{flex:none;display:flex;gap:6px;align-items:center;padding:10px 7px 0;flex-wrap:wrap}
.tools input,.tools select{min-width:0;height:32px;padding:0 11px;border:0;border-radius:11px;background:var(--ai-dim);color:var(--ai-text);font:inherit;font-size:12.5px}
.tools input{flex:1 1 92px}
.lines{margin:0}
.line{display:flex;gap:10px;align-items:baseline;width:100%;padding:8px 9px;border:0;border-radius:12px;background:transparent;text-align:left;line-height:1.56}
.line:hover{background:var(--ai-hover)}
.line[aria-current=true]{background:color-mix(in srgb,var(--ai-ink) 9%,transparent)}
.line .t{flex:none;min-width:3.2em;color:var(--ai-note);font-size:12px;font-variant-numeric:tabular-nums;text-align:right}
.line span:last-child{flex:1;min-width:0;word-break:break-word}
.verdict{position:relative;margin:0 0 13px;padding:14px 15px 13px;border-radius:17px;background:var(--ai-base);box-shadow:var(--ai-shadow)}
.verdict.full{--mark:var(--btr-ok)}
.verdict.partial{--mark:var(--ai-ink)}
.verdict.skip{--mark:var(--ai-sub)}
.verdict .top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.pill{display:inline-flex;align-items:center;gap:6px;color:var(--mark,var(--ai-text));font-weight:600;font-size:13px;white-space:nowrap}
.pill::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.meter{display:inline-flex;align-items:center;gap:6px;color:var(--ai-note);font-size:12px;white-space:nowrap}
.meter i{display:inline-flex;gap:2px}.meter i b{width:4px;height:11px;border-radius:2px;background:var(--btr-soft2)}
.meter i b.on{background:var(--mark,var(--btr-brand))}
.verdict .lead{font-size:17px;line-height:1.45;font-weight:600;letter-spacing:-.012em;text-wrap:balance}
.facts{display:grid;grid-template-columns:auto 1fr;gap:5px 11px;margin-top:10px;padding-top:10px;border-top:1px solid var(--ai-edge);font-size:12.5px;line-height:1.55}
.facts dt{color:var(--ai-note)}
.facts dd{margin:0;min-width:0;color:var(--ai-sub)}
.tag{display:inline-block;margin-right:6px;padding:0 7px;border-radius:6px;font-size:11.5px;font-weight:600;background:var(--btr-soft);color:var(--btr-text1)}
.tag.ok{background:color-mix(in srgb,var(--btr-ok) 15%,transparent);color:var(--btr-ok)}
.tag.warn{background:var(--btr-brand-soft);color:var(--btr-brand-text)}
.tag.bad{background:color-mix(in srgb,var(--btr-danger) 14%,transparent);color:var(--btr-danger)}
.section-title{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:15px 2px 7px;font-size:13.5px;font-weight:600;color:var(--ai-text);letter-spacing:-.012em}
.section-title small{font-weight:400;font-size:12px;color:var(--ai-note)}
.timeline{position:relative;margin:2px 0 4px}
.track{position:relative;height:32px;border-radius:9px;background:var(--ai-dim);overflow:hidden;cursor:pointer}
.heat{position:absolute;inset:6px 0 0;display:flex;align-items:flex-end;gap:1px;padding:0 2px;pointer-events:none}
.heat i{flex:1;min-height:1px;border-radius:2px 2px 0 0;background:color-mix(in srgb,var(--btr-brand) 32%,transparent)}
.span{position:absolute;top:0;bottom:0;border-radius:6px;background:color-mix(in srgb,var(--btr-brand) 20%,transparent);box-shadow:inset 0 0 0 1.5px var(--btr-brand);pointer-events:none}
.tick{position:absolute;top:0;bottom:0;width:1px;background:var(--btr-line2);pointer-events:none}
.head-line{position:absolute;inset:0;pointer-events:none;transition:transform .23s linear}
.head-line::before{content:"";position:absolute;inset:0 auto 0 0;width:2px;background:var(--btr-text1)}
.track:focus-visible{outline:2px solid var(--btr-brand);outline-offset:2px}
.track[data-tip]::after{content:attr(data-tip);position:absolute;left:clamp(33px,var(--tip),100% - 33px);bottom:2px;transform:translateX(-50%);font:600 11px/1.7 var(--btr-font);font-variant-numeric:tabular-nums;letter-spacing:.01em;color:var(--btr-bg);background:var(--btr-text1);padding:1px 6px;border-radius:7px;pointer-events:none}
.icon.follow[aria-pressed=true]{color:var(--ai-ink);background:color-mix(in srgb,var(--ai-ink) 10%,transparent)}
.btn.page{width:100%;color:var(--btr-brand-text);justify-content:center}
.line mark{padding:1px 0;color:inherit;background:#ffcd417d;border-radius:3px}
.scale{display:flex;justify-content:space-between;margin-top:4px;font-size:11.5px;color:var(--ai-note);font-variant-numeric:tabular-nums}
.legend{display:flex;flex-wrap:wrap;align-items:center;gap:5px 10px;margin:3px 0 8px;font-size:12px;color:var(--ai-note)}
.legend .key{display:inline-flex;align-items:center;gap:4px}
.legend .key::before{content:"";width:10px;height:8px;border-radius:2px;background:color-mix(in srgb,var(--btr-brand) 32%,transparent)}
.legend .key.spot::before{background:color-mix(in srgb,var(--btr-brand) 20%,transparent);box-shadow:inset 0 0 0 1.5px var(--btr-brand)}
.picks{display:grid;gap:2px;border-radius:14px;padding:4px;background:var(--ai-base);box-shadow:var(--ai-shadow)}
.pick{display:flex;align-items:center;gap:11px;width:100%;padding:7px 8px;border:0;border-radius:11px;background:transparent;text-align:left;transition:background-color var(--btr-fast) ease}
.pick:hover{background:var(--ai-hover)}
.pick .ts{flex:none}
.pick span:last-child{flex:1;min-width:0;line-height:1.45}
.points{display:grid;gap:7px}
.point{display:grid;grid-template-columns:3.6em 1fr;gap:8px;align-items:baseline;line-height:1.6}
.point.plain{grid-template-columns:8px 1fr}
.point.plain::before{content:"";width:5px;height:5px;margin-top:.62em;border-radius:50%;background:var(--btr-brand);align-self:start}
.point .ts{justify-self:start}
.quiz-head{display:flex;align-items:center;gap:10px;margin:0 0 10px}
.progress{flex:1;height:6px;border-radius:3px;background:var(--btr-soft);overflow:hidden}
.progress i{display:block;height:100%;border-radius:3px;background:var(--btr-ok);transition:width var(--btr-mid) var(--btr-ease)}
.quiz-head small{color:var(--btr-text2);font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}
.cards{display:grid;gap:8px}
.card{padding:14px 15px;box-shadow:var(--ai-shadow);border:1px solid transparent;border-radius:16px;background:var(--ai-base)}
.card[data-mark=know]{border-color:color-mix(in srgb,var(--btr-ok) 45%,var(--btr-line))}
.card[data-mark=miss]{border-color:var(--btr-brand-ring)}
.card .q{display:flex;gap:8px;font-weight:600;line-height:1.55}
.card .q .n{flex:none;display:grid;place-items:center;width:20px;height:20px;margin-top:1px;border-radius:7px;background:var(--btr-brand-soft);color:var(--btr-brand-text);font-size:11.5px;font-variant-numeric:tabular-nums}
.card .hint{margin:6px 0 0 28px;color:var(--btr-text3);font-size:12px}
.card .a{margin:8px 0 0 28px;padding:8px 10px;border-radius:9px;background:var(--btr-bg2);line-height:1.6}
.card .row{margin:8px 0 0 28px;gap:4px}
.card .row .btn{border:1px solid var(--btr-line);border-radius:999px;padding:2px 11px;min-height:28px}
.card .row .btn[aria-pressed=true]{border-color:transparent;background:var(--btr-brand-soft);color:var(--btr-brand-text);font-weight:600}
.card .row .btn.know[aria-pressed=true]{background:color-mix(in srgb,var(--btr-ok) 15%,transparent);color:var(--btr-ok)}
.recap{margin-top:12px;padding:10px 12px;border-radius:12px;background:var(--btr-bg2);font-size:12.5px;color:var(--btr-text2)}
.recap b{color:var(--btr-text1)}
.empty.hero h3{font-size:16px;font-weight:600;letter-spacing:-.012em;text-wrap:balance;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.empty.hero .row{align-items:center;justify-content:center;margin-top:7px}
.empty.hero.failed .badge{color:var(--btr-danger);background:color-mix(in srgb,currentColor 9%,transparent)}
.notice.quiet .clip-action{margin-left:auto;font-size:12px}
.refresh-error .btn{min-height:26px;padding:3px 8px;background:var(--ai-hover);color:inherit}
.reply-error{display:flex;align-items:center;flex-wrap:wrap;gap:5px 10px;padding:8px 11px;border-radius:13px;background:color-mix(in srgb,var(--btr-danger) 7%,transparent);font-size:13px}
.reply-error .btn{background:var(--ai-base);color:var(--ai-text)}
.line[aria-current=true] .t{font-weight:600;color:var(--ai-ink)}
.line[aria-current=true] span:last-child{font-weight:500}
.ask:focus-within{box-shadow:0 0 0 1px var(--ai-ink),0 0 0 4px color-mix(in srgb,var(--ai-ink) 10%,transparent)}
.ask textarea:focus{outline:none}
.ask .btn{min-height:34px}
.pick::after{content:"";width:6px;height:6px;border:solid var(--ai-note);border-width:1.5px 1.5px 0 0;transform:rotate(45deg);margin-right:4px}
.pick .ts,.panel .ts{background:color-mix(in srgb,var(--ai-ink) 8%,transparent);color:var(--ai-ink);font-weight:500}
.panel button.ts:hover,.panel button:hover>.ts{background:color-mix(in srgb,var(--ai-ink) 14%,transparent)}
.body:hover{scrollbar-color:color-mix(in srgb,var(--ai-note) 36%,transparent) transparent}
.reader :is(.ask,.ask-context){margin-inline:21px}
.reader .tools{padding-inline:21px}
.reader .foot{padding-block:10px}
.panel button:not(.line,.pick,.chap,.resize,.ts){transition-property:scale,color,background-color,box-shadow;transition-duration:.16s;transition-timing-function:var(--btr-ease)}
.panel button:active:not(:disabled,.line,.pick,.chap,.resize,.ts){scale:.965;transition-duration:70ms}
.panel :is(.line,.pick,.chap):active{background:var(--ai-dim)}
@container ai (min-width:500px){
  .tabs button{font-size:14px;min-height:34px}
  .verdict{padding:18px 20px}
  .verdict .lead{font-size:20px;line-height:1.43}
  .facts{font-size:13.5px}
  .body{font-size:15px}
  .picks{grid-template-columns:1fr 1fr}
  .pick:only-child{grid-column:1/-1}
  .line,.chap{padding:10px 13px;gap:16px}
  .reader .sugs{grid-template-columns:repeat(3,minmax(0,1fr))}
  .empty.hero{padding:32px 20px}
  .empty.hero h3{font-size:18px}
}
@container ai (max-width:315px){
  .tabs button{font-size:12px}
  .foot .btn{padding-inline:6px}
  .notice.quiet{gap:4px 6px}
  .notice.quiet .clip-action svg{display:none}
  .panel>header b{gap:4px}
  .verdict{padding:12px}
  .verdict .lead{font-size:16px}
  .facts{gap:4px 8px}
  .icon{width:29px;height:29px}
}
@media(prefers-contrast:more),(forced-colors:active){
  .panel :is(button,input,textarea,.track,.card){border:1px solid currentColor}
  .tabs button[aria-selected=true]{background:Highlight;color:HighlightText}
  .tabs::before{display:none}
}
@media(pointer:coarse){.icon,.tabs button,.btn{min-height:44px}.icon{min-width:44px}.tabs{grid-auto-columns:minmax(44px,1fr)}}
[hidden]{display:none!important}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important;scale:none!important}}`;
  const ENTRY_CSS = `
:host{all:initial;display:block;margin:6px 0 10px}
${ui.scoped('.root')}
.root{display:flex;font:13px/1.4 var(--btr-font)}
button{display:inline-flex;align-items:center;gap:8px;min-height:36px;padding:4px 9px;border:1px solid var(--btr-line);border-radius:7px;background:var(--btr-bg);color:var(--btr-text1);font:inherit;cursor:pointer;white-space:nowrap;text-align:left;
  transition:border-color var(--btr-fast) ease,color var(--btr-fast) ease,background-color var(--btr-fast) ease}
button:hover,button[aria-expanded=true]{border-color:var(--btr-brand-ring);background:var(--btr-bg2)}
button:focus-visible{outline:2px solid var(--btr-brand-ring);outline-offset:2px}
svg{width:16px;height:16px}
em{font-style:normal;font-size:12px;padding:2px 7px;border-radius:999px;background:var(--btr-soft);color:var(--btr-text1)}
em.full{background:color-mix(in srgb,var(--btr-ok) 16%,transparent);color:var(--btr-ok)}em.partial{background:var(--btr-brand-soft);color:var(--btr-brand-text)}em.skip{background:var(--btr-soft2);color:var(--btr-text2)}
em[hidden]{display:none}
.root.slate button{padding:5px 13px;border:0;background:var(--btr-state-hover);border-radius:999px;transition:scale .16s var(--btr-ease),background-color .16s}
.root.slate button:hover,.root.slate button[aria-expanded=true]{background:var(--btr-state-selected)}
.root.slate button:active{scale:.97}
.root.slate svg{color:var(--sl-amb-ink,var(--sl-pink-ink))}
.root.slate em{font-weight:500;border-radius:999px}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}`;

  /* ---------- small DOM helpers ---------- */
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (label, act, cls = 'btn', extra) => { const b = h('button', cls, label); b.type = 'button'; if (act) b.dataset.act = act; if (extra) Object.assign(b.dataset, extra); return b; };
  const NS = 'http://www.w3.org/2000/svg';
  function icon(d) {
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
    for (const seg of d.split('|')) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', seg); svg.append(p); }
    return svg;
  }
  const ICON = {
    spark: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z|M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z',
    gear: 'M12 15a3 3 0 100-6 3 3 0 000 6z|M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-2.8 1.2V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-2.9-1.2l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00-1.2-2.8H3a2 2 0 110-4h.1a1.7 1.7 0 001.2-2.9l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 002.8-1.2V3a2 2 0 114 0v.1a1.7 1.7 0 002.9 1.2l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 001.2 2.8H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
    sliders: 'M4 21v-7|M4 10V3|M12 21v-9|M12 8V3|M20 21v-5|M20 12V3|M1 14h6|M9 8h6|M17 16h6',
    close: 'M6 6l12 12|M18 6L6 18', resize: 'M6 18L18 6|M11 18l7-7|M16 18l2-2',
    clip: 'M3 9V5h4M17 5h4v4M21 15v4h-4M7 19H3v-4M10 9l5 3-5 3z',
    expand: 'M14 4h6v6|M10 20H4v-6|M20 4l-7 7|M4 20l7-7', dock: 'M20 4l-7 7|M7 17h6v-6|M4 20l6-6',
    brief: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z|M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z',
    outline: 'M9 6h11|M9 12h11|M9 18h11|M4 6h.01|M4 12h.01|M4 18h.01',
    mindmap: 'M12 12m-2.5 0a2.5 2.5 0 105 0a2.5 2.5 0 10-5 0|M5 5m-2 0a2 2 0 104 0a2 2 0 10-4 0|M19 5m-2 0a2 2 0 104 0a2 2 0 10-4 0|M19 19m-2 0a2 2 0 104 0a2 2 0 10-4 0|M6.5 6.5l3.7 3.7|M17.5 6.5l-3.7 3.7|M17.5 17.5l-3.7-3.7',
    quiz: 'M9.1 9a3 3 0 015.8 1c0 2-3 3-3 3|M12 17h.01|M12 22a10 10 0 100-20 10 10 0 000 20z',
    comments: 'M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z',
    lock: 'M5 10h14a1 1 0 011 1v9a1 1 0 01-1 1H5a1 1 0 01-1-1v-9a1 1 0 011-1z|M7 10V7a5 5 0 0110 0v3M12 14v3',
    offline: 'M2 2l20 20M3 9a15 15 0 012-1.6m4-1.7A15 15 0 0122 9M5 13a10 10 0 014-2m6 0a10 10 0 014 2M8 17a6 6 0 016-1.2M12 20h.01',
    alert: 'M21 12a9 9 0 11-18 0 9 9 0 0118 0M12 7v6M12 16.5h.01',
    ask: 'M21 11.5a8.4 8.4 0 01-9 8.4 8.5 8.5 0 01-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 01-.9-3.8 8.5 8.5 0 018.4-8.5h.5a8.5 8.5 0 018 8z'
  };
  function inline(parent, text, times = true) {
    for (const k of core.tokenize(text, data?.meta.duration || 0)) {
      if (k.type === 'time' && times) { const b = h('button', 'ts', k.text); b.type = 'button'; b.dataset.t = String(k.t); b.title = `跳到 ${core.fmtTime(k.t)}`; parent.append(b); }
      else if (k.type === 'bold') parent.append(h('b', null, k.text));
      else parent.append(k.text);
    }
    return parent;
  }
  /** A model reply as nodes: labelled rows, bullets, numbered lines, clickable times. Text only, no innerHTML. */
  function rich(text, times = true) {
    const box = h('div', 'rich');
    appendBlocks(box, core.parseBlocks(text), times);
    return box;
  }
  function appendBlocks(box, blocks, times) {
    for (const b of blocks) {
      if (b.type === 'h') box.append(h('div', 'h', b.text));
      else if (b.type === 'li') { const r = h('div', 'li'); r.append(inline(h('span'), b.text, times)); box.append(r); }
      else if (b.type === 'ol') { const r = h('div', 'ol'); r.append(h('span', 'n', String(b.n)), inline(h('span'), b.text, times)); box.append(r); }
      else if (b.type === 'kv') {
        const r = h('div', b.text ? 'kv' : 'kv head'); r.append(h('span', 'k', b.key));
        if (b.key === '结论') {
          // The verdict word gets its colour; anything the model added after it stays as plain text.
          const found = Object.entries(core.VERDICTS).find(([, label]) => b.text.includes(label));
          const v = h('span', 'v');
          if (found) { v.append(h('span', `chip ${found[0]}`, found[1])); const rest = b.text.replace(found[1], '').replace(/^[\s，,。:：]+/, ''); if (rest) v.append(' ', rest); }
          else v.append(h('span', 'chip', b.text));
          r.append(v);
        } else if (b.text) r.append(inline(h('span', 'v'), b.text, times));
        box.append(r);
      }
      else box.append(inline(h('p'), b.text, times));
    }
  }
  function chapterList(chapters, cls = 'chaps') {
    const list = h('div', cls);
    for (const c of chapters) {
      const b = h('button', 'chap'); b.type = 'button'; b.dataset.t = String(c.t);
      const txt = h('span'); txt.append(h('b', null, c.title)); if (c.note) txt.append(h('small', null, c.note));
      b.append(h('span', 'ts', c.end ? `${core.fmtTime(c.t)}–${core.fmtTime(c.end)}` : core.fmtTime(c.t)), txt); list.append(b);
    }
    return list;
  }
  /* ---------- 速览: verdict card, timeline, worth-watching parts, points ---------- */
  const FIELD = /^(?:[-*•]\s*)?(结论|一句话|信息密度|标题|适合|只看这几段|值得看的片段)\s*[:：]/;
  /** The brief minus the fields the verdict card and the parts list already show. */
  function briefRest(text) {
    const out = [];
    let skipping = false;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.replace(/\*\*/g, '').trim();
      const field = line.match(FIELD);
      if (field) { skipping = /只看|片段/.test(field[1]); continue; }
      if (skipping && (!line || /^(?:[-*•]|\d+[.、)])?\s*[\[【(（]?\s*\d{1,3}:\d{2}/.test(line))) continue;
      skipping = false;
      out.push(raw);
    }
    return out.join('\n');
  }
  const levelOf = text => (/^\s*高/.test(text) ? 3 : /^\s*中/.test(text) ? 2 : /^\s*低/.test(text) ? 1 : 0);
  const reasonOf = text => String(text || '').replace(/^\s*(高|中|低|属实|略有夸大|标题党)\s*[，,、:：。]?\s*/, '');
  function verdictCard(v) {
    const card = h('section', `verdict ${v.verdict || ''}`); card.setAttribute('aria-label', '值不值得看');
    const top = h('div', 'top');
    top.append(h('span', 'pill', v.verdict ? core.VERDICTS[v.verdict] : '速览'));
    const level = levelOf(v.density);
    if (level) {
      const meter = h('span', 'meter'), bars = h('i');
      for (let i = 1; i <= 3; i++) bars.append(h('b', i <= level ? 'on' : ''));
      meter.append('信息密度', bars, ['', '低', '中', '高'][level]); meter.title = v.density; top.append(meter);
    }
    card.append(top);
    if (v.oneLine) card.append(inline(h('p', 'lead'), v.oneLine, false));
    const facts = h('dl', 'facts');
    if (v.title) {
      const dd = h('dd'), kind = /标题党/.test(v.title) ? 'bad' : /夸大/.test(v.title) ? 'warn' : /属实|相符/.test(v.title) ? 'ok' : '';
      const word = (v.title.match(/标题党|略有夸大|属实/) || [])[0];
      if (word) dd.append(h('span', `tag ${kind}`, word));
      dd.append(reasonOf(v.title)); facts.append(h('dt', null, '标题'), dd);
    }
    if (level && reasonOf(v.density)) facts.append(h('dt', null, '密度'), h('dd', null, reasonOf(v.density)));
    if (v.audience) facts.append(h('dt', null, '适合'), h('dd', null, v.audience));
    if (facts.children.length) card.append(facts);
    return card;
  }
  /** A strip as long as the video: danmaku heat, the parts worth watching, chapter ticks and the playhead. Click to seek. */
  function timeline({spans = [], ticks = [], heat = null}) {
    const duration = data?.meta.duration || 0;
    if (!duration || !spans.length && !ticks.length && !heat) return null;
    const box = h('div', 'timeline'), track = h('div', 'track');
    track.tabIndex = 0;
    track.setAttribute('role', 'slider'); track.setAttribute('aria-label', '视频进度');
    track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', String(Math.round(duration)));
    const pct = t => `${Math.max(0, Math.min(100, t / duration * 100)).toFixed(2)}%`;
    if (heat) { const bars = h('div', 'heat'); for (const v of heat.bins) { const b = h('i'); b.style.height = `${Math.round(v * 100)}%`; bars.append(b); } track.append(bars); }
    for (const t of ticks) { if (t <= 0) continue; const k = h('i', 'tick'); k.style.left = pct(t); track.append(k); }
    for (const sp of spans) {
      const e = h('i', 'span'), end = sp.end || Math.min(duration, sp.t + Math.max(20, duration / 40));
      e.style.left = pct(sp.t); e.style.width = `max(4px, calc(${pct(end)} - ${pct(sp.t)}))`; track.append(e);
    }
    const playhead = h('i', 'head-line');
    track.append(playhead);
    const timeAt = e => {
      const r = track.getBoundingClientRect();
      return clamp((e.clientX - r.left) / r.width * duration, 0, duration);
    };
    track.addEventListener('pointermove', e => {
      const t = timeAt(e);
      track.dataset.tip = core.fmtTime(t); track.style.setProperty('--tip', pct(t));
    });
    track.addEventListener('pointerleave', () => { delete track.dataset.tip; });
    track.addEventListener('click', e => seek(timeAt(e)));
    track.addEventListener('keydown', e => {
      const now = videoEl()?.currentTime || 0;
      const to = {ArrowLeft: now - 5, ArrowRight: now + 5, ArrowDown: now - 5, ArrowUp: now + 5, Home: 0, End: duration}[e.key];
      if (to == null) return;
      e.preventDefault(); seek(clamp(to, 0, duration));
    });
    const scale = h('div', 'scale'); scale.append(h('span', null, '0:00'), h('span', null, core.fmtTime(duration)));
    box.append(track, scale);
    const legend = h('div', 'legend');
    if (spans.length) legend.append(h('span', 'key spot', '值得看'));
    if (heat) {
      legend.append(h('span', 'key', '弹幕热度'));
      if (heat.peaks.length) legend.append(h('span', null, '高能'));
      for (const p of heat.peaks) { const b = h('button', 'ts', core.fmtTime(p.t)); b.type = 'button'; b.dataset.t = String(p.t); b.title = `弹幕高峰：${p.n} 条`; legend.append(b); }
    }
    if (legend.children.length) box.append(legend);
    return box;
  }
  function pickList(picks) {
    const list = h('section', 'picks'); list.setAttribute('aria-label', '值得看的片段');
    for (const p of picks) {
      const b = h('button', 'pick'); b.type = 'button'; b.dataset.t = String(p.t);
      b.append(h('span', 'ts', p.end ? `${core.fmtTime(p.t)}–${core.fmtTime(p.end)}` : core.fmtTime(p.t)), h('span', null, p.title));
      list.append(b);
    }
    return list;
  }
  /** Points as a list with the time in its own column, so the eye can run down either. */
  function pointList(text, times) {
    const blocks = core.parseBlocks(text), list = h('div', 'points');
    let other = false;
    for (const b of blocks) {
      if (b.type === 'kv' && !b.text) continue;
      if (b.type !== 'li' && b.type !== 'ol') { other = true; break; }
      const tokens = core.tokenize(b.text, data?.meta.duration || 0), first = tokens.find(k => k.text.trim());
      const row = h('div', 'point');
      if (times && first?.type === 'time') {
        const ts = h('button', 'ts', first.text); ts.type = 'button'; ts.dataset.t = String(first.t);
        row.append(ts, inline(h('span'), b.text.replace(/^\s*[\[【(（]?\s*\d{1,3}:\d{2}(?::\d{2})?\s*[\]】)）]?\s*[:：-]?\s*/, ''), times));
      } else { row.classList.add('plain'); row.append(inline(h('span'), b.text, times)); }
      list.append(row);
    }
    return other || !list.children.length ? rich(text, times) : list;
  }
  function briefView(r) {
    const times = r.basis === 'subtitle', duration = data?.meta.duration || 0, v = core.parseVerdict(r.text, duration);
    const box = h('div', 'brief');
    if (!v.verdict && !v.oneLine) { box.append(rich(r.text, times)); return box; }
    box.append(verdictCard(v));
    const unique = new Map();
    if (times) for (const {start, end, text: title} of v.picks) {
      if (duration && start >= duration || unique.has(start)) continue;
      unique.set(start, {t: start, end: end && (!duration || end <= duration) ? end : null, title: title || '查看这段'});
    }
    const picks = [...unique.values()].slice(0, 6), heat = data?.heat?.bins ? data.heat : null;
    const strip = times || heat ? timeline({spans: picks, heat}) : null;
    if (strip) {
      const note = picks.length && picks.every(p => p.end)
        ? `共 ${spend(picks.reduce((n, p) => n + p.end - p.t, 0))}` : picks.length ? `共 ${picks.length} 段` : '';
      box.append(sectionTitle(picks.length ? '只看这几段' : '时间轴', note), strip);
    }
    if (picks.length) box.append(pickList(picks));
    const rest = briefRest(r.text).replace(/^\s*要点\s*[:：]\s*$/m, '').trim();
    if (rest) box.append(sectionTitle('要点'), pointList(rest, times));
    return box;
  }
  function sectionTitle(text, note) { const t = h('h3', 'section-title', text); if (note) t.append(h('small', null, note)); return t; }

  /* ---------- 自测 ---------- */
  function quizView(r, live) {
    const cards = core.parseQuiz(r.text, data?.meta.duration || 0), times = r.basis === 'subtitle';
    if (!cards.length) return rich(r.text, times);
    const box = h('div', 'quiz');
    const marked = [...quizMarks.values()].filter(m => m.mark).length, known = [...quizMarks.values()].filter(m => m.mark === 'know').length;
    if (!live) {
      const head = h('div', 'quiz-head'), bar = h('div', 'progress'), fill = h('i');
      fill.style.width = `${Math.round(known / cards.length * 100)}%`; bar.append(fill);
      head.append(bar, h('small', null, `记住 ${known}/${cards.length}`), btn(quizMarks.size ? '重来' : '全部翻开', quizMarks.size ? 'quiz-reset' : 'quiz-all'));
      box.append(head);
    }
    const list = h('div', 'cards');
    cards.forEach((c, i) => {
      const st = quizMarks.get(i) || {}, card = h('article', 'card');
      if (st.mark) card.dataset.mark = st.mark;
      const q = h('div', 'q'); q.append(h('span', 'n', String(i + 1)), h('span', null, c.q)); card.append(q);
      if (st.hint && c.hint && !st.shown) card.append(h('p', 'hint', `提示：${c.hint}`));
      if (st.shown && c.a) {
        const a = h('div', 'a'); a.append(c.a);
        if (times && c.t != null) { const ts = h('button', 'ts', core.fmtTime(c.t)); ts.type = 'button'; ts.dataset.t = String(c.t); ts.title = '回看讲到这里的地方'; a.append(' ', ts); }
        card.append(a);
      }
      if (!live && c.a) {
        const row = h('div', 'row');
        if (!st.shown) {
          row.append(btn('看答案', 'quiz-show', 'btn', {i: String(i)}));
          if (c.hint && !st.hint) row.append(btn('给个提示', 'quiz-hint', 'btn', {i: String(i)}));
        } else {
          const know = btn('记住了', 'quiz-mark', 'btn know', {i: String(i), mark: 'know'}), miss = btn('没记住', 'quiz-mark', 'btn', {i: String(i), mark: 'miss'});
          know.setAttribute('aria-pressed', String(st.mark === 'know')); miss.setAttribute('aria-pressed', String(st.mark === 'miss'));
          row.append(know, miss);
        }
        card.append(row);
      }
      list.append(card);
    });
    box.append(list);
    if (!live && marked === cards.length) {
      const misses = cards.map((c, i) => ({c, i})).filter(({i}) => quizMarks.get(i)?.mark === 'miss');
      const recap = h('div', 'recap');
      if (!misses.length) recap.append(h('b', null, '全部记住了。'), ' 可以换个视频了。');
      else {
        recap.append(h('b', null, `有 ${misses.length} 道没记住。`), times && misses.some(m => m.c.t != null) ? ' 回看：' : '');
        if (times) for (const {c} of misses) if (c.t != null) { const ts = h('button', 'ts', core.fmtTime(c.t)); ts.type = 'button'; ts.dataset.t = String(c.t); recap.append(' ', ts); }
      }
      box.append(recap);
    }
    return box;
  }

  /* ---------- danmaku heat: one public request per video, nothing sent to a model ---------- */
  function loadHeat(d) {
    if (!d || d.heat || !d.meta.duration) return;
    const src = globalThis.__BTR_SB_SOURCES__;
    if (!src?.fetchDanmaku) { d.heat = {state: 'none'}; return; }
    d.heat = {state: 'loading'};
    src.fetchDanmaku(d.cid).then(list => {
      d.heat = Array.isArray(list) ? {state: 'done', ...(core.danmakuHeat(list.map(x => x.t), d.meta.duration) || {})} : {state: 'none'};
    }, () => { d.heat = {state: 'none'}; }).finally(() => { if (d === data && open && ['brief', 'outline'].includes(tab)) repaint(); });
  }

  /** Our own escaped SVG string (core.mindmapSvg) as nodes. */
  function svgNode(markup) {
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
    const svg = doc.documentElement;
    return svg?.nodeName === 'svg' ? document.importNode(svg, true) : h('p', 'err', '导图画不出来。');
  }
  const stages = () => { const d = h('span', 'dots'); d.append(h('i'), h('i'), h('i')); return d; };
  const stageRow = text => { const st = h('div', 'stage'); st.setAttribute('role', 'status'); st.append(stages(), text); return st; };
  const num = n => Number(n || 0).toLocaleString('en-US');
  const spend = sec => {
    const time = Math.round(sec), h = Math.floor(time / 3600), m = Math.floor(time % 3600 / 60);
    if (h) return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
    if (!m) return `${time} 秒`;
    return time % 60 ? `${m} 分 ${time % 60} 秒` : `${m} 分钟`;
  };
  const when = at => { const d = Date.now() - at; return d < 90000 ? '刚刚' : d < 3600000 ? `${Math.round(d / 60000)} 分钟前` : d < 86400000 ? `${Math.round(d / 3600000)} 小时前` : `${Math.round(d / 86400000)} 天前`; };
  function usageText(r) {
    const bits = [];
    if (r.usage && (r.usage.input || r.usage.output)) bits.push(`${r.usage.estimated ? '估算 ' : '约 '}${num(r.usage.input + r.usage.output)} tokens`);
    if (!bits.length && r.model) bits.push(r.model);
    if (r.cached && r.at) bits.push(`${when(r.at)}生成`);
    else if (r.ms >= 100) bits.push(`${(r.ms / 1000).toFixed(1)} 秒`);
    return bits.join(' · ');
  }
  function shake(node) {
    if (node) ui.animate(node, [0, -2.7, 2, -1, 0].map(x => ({translate: `${x}px 0`})), {duration: 245, easing: 'ease-out'});
  }
  async function copy(text, b) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
      try {
        const ta = h('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
        modalContent().append(ta); ta.select(); ok = document.execCommand('copy'); ta.remove();
        if (b?.isConnected) b.focus({preventScroll: true});
      } catch (_) { ok = false; }
    }
    if (b?.isConnected) {
      const old = b.dataset.label || b.textContent;
      b.dataset.label = old; b.textContent = ok ? '已复制' : '复制失败';
      if (ok) ui.animate(b, [{backgroundColor: 'color-mix(in srgb, var(--btr-ok) 20%, transparent)'}, {backgroundColor: 'transparent'}], {duration: 540});
      else shake(b);
      setTimeout(() => { if (b.isConnected) b.textContent = old; }, 1400);
    }
  }
  const modalContent = () => zoomEl?.open ? zoomEl : els?.reader.open ? els.reader : rootEl;
  function download(name, content, type) {
    try {
      const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], {type}));
      const a = h('a'); a.href = url; a.download = name; modalContent().append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (_) {}
  }

  /* ---------- panel ---------- */
  function ensurePanel() {
    if (host) return;
    host = document.createElement('btr-ai-panel'); host.id = 'btr-ai'; host.dataset.btrFlowOwned = ''; host.hidden = true;
    const sh = host.attachShadow({mode: 'open'}), st = document.createElement('style'); st.textContent = PANEL_CSS;
    rootEl = h('div', 'root');
    const reader = h('dialog', 'reader btr-sheet'); reader.setAttribute('aria-label', 'AI 阅读窗口');
    const panel = h('section', 'panel'); panel.setAttribute('role', 'complementary'); panel.setAttribute('aria-label', 'AI 助手'); panel.tabIndex = -1;
    const head = h('header'), model = h('span', 'model');
    const tune = h('button', 'icon'); tune.type = 'button'; tune.dataset.act = 'params'; tune.title = '参数：模型、思考、详细程度、上下文'; tune.setAttribute('aria-label', '参数'); tune.append(icon(ICON.sliders));
    const gear = h('button', 'icon configure'); gear.type = 'button'; gear.dataset.act = 'settings'; gear.title = 'AI 助手设置'; gear.setAttribute('aria-label', 'AI 助手设置'); gear.append(icon(ICON.gear));
    const view = btn('', 'reader', 'icon');
    const x = h('button', 'icon close'); x.type = 'button'; x.title = '收起（Esc）'; x.setAttribute('aria-label', '收起'); x.append(icon(ICON.close));
    const title = h('b'); title.append(icon(ICON.spark), 'AI 助手');
    const grip = h('div', 'grip');
    grip.append(title, model); head.append(grip, tune, gear, view, x);
    grip.addEventListener('pointerdown', e => { if (!reader.open) e.stopImmediatePropagation(); });
    ui.effects?.gesture?.(grip, reader, closeReader);
    const params = h('div', 'params'); params.hidden = true;
    const tabs = h('nav', 'tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '视频内容');
    for (const t of core.TABS) {
      const b = h('button', null, core.TAB_LABEL[t]); b.type = 'button'; b.id = `btr-ai-tab-${t}`;
      b.dataset.tab = t; b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', 'btr-ai-content'); tabs.append(b);
    }
    const notice = h('div', 'notice'), tools = h('div', 'tools'), body = h('div', 'body'), ask = h('form', 'ask'), foot = h('div', 'foot');
    const context = h('div', 'ask-context'), contextText = h('span');
    context.append(contextText, btn('移除', 'remove-clip'));
    // Once the user browses independently, don't pull the list away from them.
    const unlock = () => { if (!query.trim()) transcript?.setFollow(false); };
    body.addEventListener('wheel', e => { if (e.deltaY) unlock(); }, {passive: true});
    body.addEventListener('touchmove', unlock, {passive: true});
    body.addEventListener('pointerdown', e => { if (e.target === body) unlock(); });
    body.addEventListener('keydown', e => {
      if (['Tab', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown'].includes(e.key)) unlock();
    });
    body.id = 'btr-ai-content'; body.setAttribute('role', 'tabpanel'); body.tabIndex = 0;
    const input = h('textarea'); input.rows = 1; input.maxLength = 2000; input.placeholder = '围绕这个视频提问…'; input.setAttribute('aria-label', '向 AI 提问');
    const sendBtn = h('button', 'btn primary', '发送'); sendBtn.type = 'submit';
    ask.append(input, sendBtn);
    const resize = btn('', null, 'resize'); resize.append(icon(ICON.resize));
    resize.title = '拖动或按方向键调整窗口大小，双击恢复'; resize.setAttribute('aria-label', resize.title);
    wireResize(resize, panel);
    panel.append(head, params, tabs, notice, tools, body, context, ask, foot, resize); rootEl.append(panel, reader); sh.append(st, rootEl);
    document.documentElement.append(host);
    els = {panel, reader, view, model, tune, params, tabs, notice, tools, body, ask, input, sendBtn, foot, context, contextText};
    ui.onSlate?.(on => rootEl.classList.toggle('slate', on));
    ui.onTheme(d => { dark = d; rootEl.classList.toggle('dark', d); if (open && tab === 'mindmap') { repaint(); refreshZoom(); } });

    x.addEventListener('click', () => leaveReader(closePanel));
    reader.addEventListener('cancel', e => { e.preventDefault(); closeReader(); });
    tabs.addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) setTab(b.dataset.tab); });
    tabs.addEventListener('keydown', e => {
      const i = core.TABS.indexOf(e.target?.dataset.tab), count = core.TABS.length;
      if (i < 0) return;
      const next = {ArrowLeft: (i + count - 1) % count, ArrowRight: (i + 1) % count, Home: 0, End: count - 1}[e.key];
      if (next == null) return;
      e.preventDefault();
      tabs.children[next].focus({preventScroll: true});
      tabs.children[next].scrollIntoView({block: 'nearest', inline: 'nearest'});
    });
    // Keys typed in the panel must not reach the player's shortcuts (space, arrows, f, m…).
    for (const type of ['keydown', 'keyup', 'keypress']) sh.addEventListener(type, e => {
      if (e.isComposing || e.keyCode === 229) { e.stopPropagation(); return; }
      if (type === 'keydown' && tab === 'transcript' && (e.metaKey || e.ctrlKey) && !e.altKey && e.key?.toLowerCase() === 'f') {
        const field = tools.querySelector('input[type=search]');
        if (field) { e.preventDefault(); field.focus({preventScroll: true}); field.select(); }
      }
      if (type === 'keydown' && e.key === 'Escape') {
        e.preventDefault();
        if (zoomEl) closeZoom();
        else if (menuOpen) closeExport();
        else if (paramsOpen) { paramsOpen = false; paintParams(); tune.focus({preventScroll: true}); }
        else if (e.target.type === 'search' && e.target.value) {
          e.target.value = ''; e.target.dispatchEvent(new Event('input'));
        }
        else closeReader();
      }
      if (type === 'keydown' && ['Enter', ' '].includes(e.key) && e.target.matches?.('svg [tabindex]')) {
        e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', {bubbles: true}));
      }
      e.stopPropagation();
    });
    rootEl.addEventListener('click', e => {
      const tg = e.target.closest('[data-toggle]');
      if (tg) { const id = tg.getAttribute('data-toggle'); if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id); paint(); refreshZoom(); return; }
      const t = e.target.closest('[data-t]');
      if (t) {
        seek(Number(t.getAttribute('data-t')));
        if (tab === 'transcript') follow();
        if (zoomEl?.contains(t)) closeZoom();
        if (reader.open) closeReader();
        return;
      }
      const a = e.target.closest('[data-act]');
      if (a) { act(a.dataset.act, a); return; }
      if (menuOpen && !e.target.closest('.menu')) { menuOpen = false; paint(); }
    });
    params.addEventListener('change', e => { const n = e.target; if (n.dataset.key) setPref(n.dataset.key, n.type === 'checkbox' ? n.checked : n.dataset.num ? Number(n.value) : n.value); });
    ask.addEventListener('submit', e => { e.preventDefault(); if (chatJob) stopChat(); else askNow(input.value); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!chatJob) askNow(input.value); } });
    if (!CSS.supports('field-sizing: content')) input.addEventListener('input', () => {
      input.style.height = '34px'; input.style.height = `${Math.min(96, input.scrollHeight + 2)}px`;
    });
  }
  const workspace = () => globalThis.__BTR_WATCH__;
  const clamp = (n, lo, hi) => Math.min(Math.max(lo, n), hi);
  const saveSize = () => chrome.storage.local.set({aiPanelSize: panelSize}).catch(() => {});
  function wireResize(grip, panel) {
    let drag = null;
    grip.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const {width, height} = panel.getBoundingClientRect();
      drag = {id: e.pointerId, x: e.clientX, y: e.clientY, width, height};
      grip.setPointerCapture(e.pointerId); e.preventDefault();
    });
    const resizeTo = (width, height) => {
      panelSize = {width: Math.round(clamp(width, 280, 960)), height: Math.round(clamp(height, 280, 1200))};
      sizeReader();
    };
    grip.addEventListener('pointermove', e => {
      if (drag?.id !== e.pointerId) return;
      // A centered dialog moves each edge by half of its size change.
      resizeTo(drag.width + 2 * (e.clientX - drag.x), drag.height + 2 * (e.clientY - drag.y));
    });
    grip.addEventListener('lostpointercapture', () => { if (drag) { drag = null; saveSize(); } });
    grip.addEventListener('dblclick', () => { panelSize = null; sizeReader(); saveSize(); });
    grip.addEventListener('keydown', e => {
      if (e.key === 'Home') { e.preventDefault(); panelSize = null; sizeReader(); saveSize(); return; }
      const delta = {ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24]}[e.key];
      if (!delta) return;
      e.preventDefault();
      const {width, height} = panel.getBoundingClientRect();
      resizeTo(width + delta[0], height + delta[1]); saveSize();
    });
  }
  function sizeReader() {
    if (!els) return;
    const p = els.reader.style;
    p.width = panelSize ? `${panelSize.width}px` : '';
    p.height = panelSize ? `${panelSize.height}px` : '';
  }
  function place() {
    if (!els || !open) return false;
    const watch = workspace(), slot = watch?.assistantSlot(), {panel, reader, view} = els;
    const immersive = watch?.isImmersive();
    if (immersive || !slot && !readerRequested) {
      if (immersive) readerRequested = false;
      closeZoom();
      releaseReader();
      host.hidden = true;
      unbindPlayback();
      watch?.setAssistantOpen(false);
      return false;
    }
    const docked = !!slot && !readerRequested;
    const target = docked ? slot : document.documentElement;
    if (host.parentNode !== target) {
      closeZoom();
      releaseReader();
      target.append(host);
    }
    host.toggleAttribute('data-docked', docked);
    host.hidden = false;
    watch?.setAssistantOpen(docked);
    if (docked) {
      if (reader.open) releaseReader();
      if (panel.parentNode !== rootEl) rootEl.prepend(panel);
    } else {
      if (panel.parentNode !== reader) reader.append(panel);
      if (!reader.open) {
        sizeReader();
        reader.showModal();
        if (ui.effects) ui.effects.popover = reader;
        if (ui.effects?.sheet) ui.effects.sheet(reader, true);
        else ui.animate(reader, [{opacity: 0, transform: 'translateY(8px) scale(.99)'}, {opacity: 1, transform: 'none'}], {duration: ui.MOTION.mid});
      }
    }
    view.hidden = !slot;
    const label = docked ? '展开阅读' : '返回工作台';
    if (view.title !== label) {
      view.title = label; view.setAttribute('aria-label', label);
      view.replaceChildren(icon(docked ? ICON.expand : ICON.dock));
    }
    return true;
  }
  function releaseReader() {
    const {reader} = els;
    if (ui.effects?.popover === reader) ui.effects.popover = null;
    if (reader.open) { reader.classList.remove('leaving'); reader.close(); }
  }
  function leaveReader(finish, start) {
    const {reader} = els;
    if (!reader.open || !ui.effects?.sheet || ui.reduced.matches) { finish(); return; }
    if (reader.classList.contains('leaving')) return;
    reader.classList.add('leaving');
    ui.effects.sheet(reader, false, start).then(done => {
      if (done && reader.classList.contains('leaving')) finish();
    });
  }
  function toggleReader() {
    if (els.reader.open) { closeReader(); return; }
    if (!workspace()?.assistantSlot()) return;
    readerRequested = true; menuOpen = false;
    if (place()) { paint(); els.view.focus({preventScroll: true}); }
  }
  function closeReader(start) {
    leaveReader(() => {
      if (!els.reader.open || !workspace()?.assistantSlot()) { closePanel(); return; }
      readerRequested = false; menuOpen = false;
      if (place()) { paint(); els.view.focus({preventScroll: true}); }
    }, start);
  }
  function openPanel(want) {
    if (!vid || workspace()?.isImmersive()) return false;
    ensurePanel();
    if (core.TABS.includes(want)) tab = want;
    else if (want === 'verdict' || want === 'summary') tab = 'brief';
    else if (!open) tab = results[tab]?.state !== 'idle' || tab === 'ask' || tab === 'transcript' ? tab : s.aiDefaultTab;
    const was = open;
    if (els.reader.classList.contains('leaving')) {
      els.reader.classList.remove('leaving'); ui.effects?.sheet?.(els.reader, true);
    }
    if (!was) readerRequested = !workspace()?.assistantSlot();
    open = true;
    if (!place()) return false;
    entryRoot?.querySelector('button')?.setAttribute('aria-expanded', 'true');
    if (!was) {
      if (!els.reader.open) ui.animate(els.panel, [{opacity: .55, transform: 'translateY(4px)'}, {opacity: 1, transform: 'none'}], {duration: ui.MOTION.mid});
      els.panel.focus({preventScroll: true});
    }
    paint();
    refreshStatus().then(() => { if (open) { paint(); oneClick(tab); } });
    ensureData().then(() => { if (open) { paint(); oneClick(tab); } }, () => { if (open) paint(); });
    return true;
  }
  function closePanel() {
    if (!open) return;
    open = false; readerRequested = false; paramsOpen = false; menuOpen = false; closeZoom();
    clearTimeout(paintQueued); paintQueued = 0;
    unbindPlayback();
    if (host) host.hidden = true;
    if (els) releaseReader();
    workspace()?.setAssistantOpen(false);
    entryRoot?.querySelector('button')?.setAttribute('aria-expanded', 'false');
    if (entryHost?.isConnected) entryRoot.querySelector('button')?.focus({preventScroll: true});
    else workspace()?.focusAssistantTrigger();
  }
  /** One click: a result tab with nothing yet starts as soon as it is shown. */
  function oneClick(kind) {
    if (host?.hidden || !s.aiOneClick || !core.RESULT_KINDS.includes(kind) || results[kind].state !== 'idle' || !usable()) return;
    if (kind === 'outline' && (!data || data.meta.chapters.length || !data.lines.length && !(asrUsable() && s.aiAsrAuto))) return;
    run(kind, false);
  }
  function setTab(t) {
    if (!core.TABS.includes(t)) return;
    menuOpen = false;
    if (t !== tab) {
      tab = t; query = ''; lastLine = lastChapter = -1; paint();
      if (t === 'ask') els.input.focus({preventScroll: true});
    }
    oneClick(t);
  }

  /* ---------- preferences, changed from the panel ---------- */
  async function setPref(key, value) {
    if (key === 'model') {
      const r = await send({type: 'ai-set-model', model: value});
      if (r?.ok) { await refreshStatus(); paint(); }
      return;
    }
    if (!(key in core.defaults)) return;
    s = core.settings({...s, [key]: value});
    try { await chrome.storage.sync.set({[key]: s[key]}); } catch (_) {}
    paint();
  }
  function segmented(key, values, labels) {
    const box = h('div', 'seg'); box.setAttribute('role', 'group');
    for (const v of values) { const b = btn(labels[v], 'pref', 'seg-b', {key, value: String(v)}); b.className = ''; b.setAttribute('aria-pressed', String(s[key] === v)); box.append(b); }
    return box;
  }
  function paintParams() {
    const p = els.params;
    p.hidden = !paramsOpen; els.tune.setAttribute('aria-expanded', String(paramsOpen));
    if (!paramsOpen) return;
    const key = JSON.stringify([status?.provider, status?.model, status?.web, s.aiThinking, s.aiDetail, s.aiBudget, s.aiWeb, s.aiAsrAuto, asrSt?.model]);
    if (p.dataset.key === key) return;
    p.dataset.key = key;
    p.replaceChildren();
    if (status?.configured) {
      const models = [...new Set([status.model, ...(core.PROVIDER_BY_ID[status.provider]?.models || [])].filter(Boolean))];
      const sel = h('select'); sel.dataset.key = 'model'; sel.setAttribute('aria-label', '模型');
      for (const m of models) { const o = h('option', null, m); o.value = m; o.selected = m === status.model; sel.append(o); }
      p.append(h('span', null, '模型'), sel);
    }
    p.append(h('span', null, '思考'), segmented('aiThinking', core.THINKING, core.THINKING_LABEL));
    p.append(h('span', null, '详细'), segmented('aiDetail', core.DETAILS, core.DETAIL_LABEL));
    const ctx = h('select'); ctx.dataset.key = 'aiBudget'; ctx.dataset.num = '1'; ctx.setAttribute('aria-label', '每次送多少字幕');
    for (const n of [...new Set([...core.BUDGETS, s.aiBudget])].sort((a, b) => a - b)) { const o = h('option', null, `${n >= 1000 ? `${Math.round(n / 1000)}K` : n} tokens${n === 24000 ? '（默认）' : ''}`); o.value = String(n); o.selected = n === s.aiBudget; ctx.append(o); }
    p.append(h('span', null, '上下文'), ctx);
    const web = h('label'), online = h('input'); online.type = 'checkbox'; online.dataset.key = 'aiWeb'; online.checked = s.aiWeb;
    online.disabled = !status?.webSupported && !s.aiWeb;
    web.append(online, status?.web === 'model' ? '速览和追问可联网' : status?.web ? '追问可联网' : '先到 AI 设置里打开'); p.append(h('span', null, '联网'), web);
    if (asrSt?.configured) {
      const l = h('label'), c = h('input'); c.type = 'checkbox'; c.dataset.key = 'aiAsrAuto'; c.checked = s.aiAsrAuto;
      l.append(c, `没有字幕时自动用 ${asrSt.providerName} 听写`); p.append(h('span', null, '听写'), l);
    }
    p.append(h('small', null, '重新生成时会使用这里的设置。'), btn('打开 AI 设置', 'settings', 'btn more-settings'));
  }

  const settingsButton = (label, hash) => btn(label, 'settings', 'btn primary', hash ? {hash} : undefined);
  function messageBox(symbol, heading, detail, actions = [], local = true) {
    const box = h('div', 'empty hero state'), mark = h('span', 'badge');
    mark.append(icon(ICON[symbol]));
    if (symbol === 'alert' || symbol === 'offline') { box.classList.add('failed'); box.setAttribute('role', 'alert'); }
    box.append(mark, h('h3', null, heading), h('p', null, detail));
    if (local && data?.lines.length && tab !== 'transcript') actions.push(btn('查看字幕', 'transcript'));
    if (actions.length) { const row = h('div', 'row'); row.append(...actions); box.append(row); }
    return box;
  }
  /** What stands between the user and a model call, as an "empty state" node; null when ready. */
  function gate() {
    if (!status) return stageRow('正在检查设置…');
    if (status.gone) return messageBox('alert', '请刷新视频页面', GONE);
    if (!status.ok) return messageBox('alert', '助手暂时无法连接', '请稍后重新打开助手，或检查扩展是否正常运行。', [btn('重试', 'check-status', 'btn primary')]);
    if (!status.enabled) return messageBox('spark', '开启 AI 助手', '使用自己的模型整理视频、提炼章节，也可以只问正在播放的片段。', [settingsButton('去开启')]);
    if (!status.configured) return messageBox('sliders', '连接你的模型', status.problem || '在 AI 设置里选择服务并填写 API Key。视频资料只会发给你选择的服务。', [settingsButton('去设置')]);
    if (!status.granted) return messageBox('lock', '需要你的授权', `请在设置里允许扩展访问 ${status.host || status.providerName || '模型服务'}。授权后才能生成回答。`, [settingsButton('去授权')]);
    return null;
  }
  function loadState() {
    if (dataError) return messageBox(navigator.onLine ? 'alert' : 'offline', navigator.onLine ? '暂时读不到视频信息' : '网络已断开',
      navigator.onLine ? dataError.message || '请稍后重试。' : '重新连接网络后，再试一次。', [btn('重试', 'reload', 'btn primary')], false);
    if (!data) return stageRow('正在读取视频信息和字幕…');
    return null;
  }
  // Who receives the request, in the user's words: the vendor's name, or the host of a custom endpoint.
  const dest = () => (status.provider === 'custom' ? status.host : status.providerName);
  const noSubText = () => (data?.needLogin ? '这个视频的字幕要登录 B 站才能拿到。' : '这个视频没有字幕。');

  function focusSelector(active) {
    if (!active) return '';
    return ['data-act', 'data-key', 'data-value', 'data-toggle', 'data-t']
      .filter(name => active.hasAttribute(name))
      .map(name => `[${name}="${CSS.escape(active.getAttribute(name))}"]`).join('');
  }

  function paintTabs() {
    const position = `${core.TABS.indexOf(tab) * 100}%`;
    if (els.tabs.style.getPropertyValue('--tab') !== position) els.tabs.style.setProperty('--tab', position);
    for (const b of els.tabs.children) {
      const t = b.dataset.tab, on = t === tab, busy = t === 'ask' ? !!chatJob : ['loading', 'streaming'].includes(results[t]?.state);
      if (b.getAttribute('aria-selected') !== String(on)) {
        b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
      }
      b.toggleAttribute('data-busy', !!busy && !on);
    }
  }

  function paint() {
    clearTimeout(paintQueued); paintQueued = 0;
    if (!open || !els || host.hidden) return;
    const {model, notice, tools, body, ask, foot, params} = els;
    const active = host.shadowRoot.activeElement;
    const region = [body, foot, params, notice, tools].find(node => node !== active && node.contains(active));
    const restore = region && focusSelector(active);
    const paramScroll = params.scrollTop;
    const modelName = status?.configured ? status.model || status.providerName : '';
    if (model.textContent !== modelName) model.textContent = modelName;
    model.title = status?.configured ? `${status.providerName} · ${status.model}` : '';
    paintTabs();
    body.setAttribute('aria-labelledby', `btr-ai-tab-${tab}`);
    paintParams();
    const same = body.dataset.tab === tab;
    const keepScroll = same ? body.scrollTop : 0, keepX = body.querySelector('.map')?.scrollLeft || 0;
    const atEnd = !same || body.scrollHeight - keepScroll - body.clientHeight < 40;
    body.dataset.tab = tab;
    // A settings, permissions or export update must not destroy the query, IME or scrolled list.
    if (tab === 'transcript' && transcript && transcript.source === data?.lines && transcript.allowClip === !!(usable() && videoEl())) {
      if (menuOpen && !foot.querySelector('.menu')) foot.append(exportMenu());
      if (!menuOpen) foot.querySelector('.menu')?.remove();
      const trigger = foot.querySelector('[data-act="menu"]');
      if (trigger) {
        trigger.setAttribute('aria-expanded', String(menuOpen));
        if (menuOpen) trigger.setAttribute('aria-controls', 'btr-ai-export'); else trigger.removeAttribute('aria-controls');
      }
      bindPlayback();
      return;
    }
    transcript?.disconnect();
    transcript = pendingReply = null;
    body.replaceChildren(); foot.replaceChildren(); tools.replaceChildren(); notice.replaceChildren();
    notice.hidden = true; notice.removeAttribute('style'); notice.className = 'notice'; tools.hidden = true; tools.classList.remove('ask-tools'); ask.hidden = true; foot.hidden = true; els.context.hidden = true;
    if (tab === 'transcript') paintTranscript();
    else if (tab === 'ask') paintAsk();
    else paintResult(tab);
    if (menuOpen) foot.append(exportMenu());
    if (errorTab === tab) shake(body.querySelector('.state.failed,.refresh-error,.msg:last-child .reply-error'));
    errorTab = '';
    const streaming = tab === 'ask' ? !!chatJob : results[tab]?.state === 'streaming';
    if (!transcript) body.scrollTop = atEnd && ((streaming && tab !== 'mindmap') || (tab === 'ask' && chat.length)) ? body.scrollHeight : keepScroll;
    const map = body.querySelector('.map'); if (map) map.scrollLeft = keepX;
    params.scrollTop = paramScroll;
    if (restore && !active.isConnected) region.querySelector(restore)?.focus({preventScroll: true});
    const track = body.querySelector('.track');
    curve = track ? {track, head: track.querySelector('.head-line')} : null;
    chapters = tab === 'outline' ? Array.from(body.querySelector('.chaps')?.children || [], node => ({node, from: Number(node.dataset.t)})) : null;
    lastLine = lastChapter = -1; bindPlayback();
  }
  // The stream changes only the unfinished answer. Preserve previous messages, text
  // selections and scroll position; even within this answer, reuse completed blocks.
  function updateReply() {
    paintQueued = 0;
    const live = pendingReply;
    if (!live || !live.message.pending || !live.node.isConnected || tab !== 'ask' || !open || host.hidden) { paint(); return; }
    const {message, node} = live, {body} = els;
    const stick = body.scrollHeight - body.clientHeight - body.scrollTop < 40;
    const text = message.stage || (message.content ? '' : '正在请求…');
    if (text !== live.stage) {
      live.stage = text;
      node.querySelector('.stage')?.remove();
      if (text) node.prepend(stageRow(text));
    }
    const blocks = core.parseBlocks(message.content);
    let i = 0;
    for (; i < blocks.length && i < live.blocks.length; i++) {
      const a = live.blocks[i], b = blocks[i];
      if (a.type !== b.type || a.text !== b.text || a.key !== b.key || a.n !== b.n) break;
    }
    while (live.rich.children.length > i) live.rich.lastElementChild.remove();
    appendBlocks(live.rich, blocks.slice(i), false);
    live.blocks = blocks;
    if (stick) body.scrollTop = body.scrollHeight;
  }
  function repaint(changedTab) {
    if (!open || host.hidden) return;
    if (changedTab && changedTab !== tab) paintTabs();
    else if (!paintQueued) paintQueued = setTimeout(changedTab === 'ask' && pendingReply?.message.pending ? updateReply : paint, 65);
  }

  function noticeText(text, action) {
    const {notice} = els;
    notice.hidden = false; notice.replaceChildren(text);
    if (action) notice.append(' ', action);
  }
  function showSources(target, result) {
    const sources = core.sourcesOf(result.sources);
    if (!sources.length && !result.webStatus) return;
    const region = h('aside', 'sources');
    if (!sources.length) {
      region.textContent = core.WEB_NOTE[result.webStatus] || core.WEB_NOTE['no-sources'];
    } else {
      const list = h('ol');
      for (const source of sources) {
        const li = h('li'), link = h('a', null, source.title);
        link.href = source.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        li.append(link, h('small', null, new URL(source.url).hostname)); list.append(li);
      }
      region.append(h('b', null, '网页来源'), list);
    }
    target.append(region);
  }
  /** The banner for a video without subtitles: offer speech recognition where it can help. */
  function metaNotice() {
    const a = data?.asr;
    if (a?.state === 'error') { noticeText(`语音识别没成功：${a.error}`, btn('重试听写', 'asr')); return; }
    if (asrUsable()) { noticeText(`${noSubText()}下面的内容只基于标题和简介。`, btn(`用 ${asrSt.providerName} 听写音轨`, 'asr')); return; }
    noticeText(`${noSubText()}下面的内容只基于标题和简介。`, btn('设置语音识别', 'settings', 'btn', {hash: 'asr'}));
  }
  function appendNativeChapters(body) {
    if (!data?.meta.chapters.length) return;
    body.append(h('h3', 'sub', 'UP 主章节'), chapterList(data.meta.chapters));
  }
  function paintResult(kind) {
    const {body, foot} = els, r = results[kind], info = KIND_INFO[kind];
    if ((kind === 'brief' || kind === 'outline') && r.state === 'done') loadHeat(data);
    const blocked = gate() || loadState();
    if (r.state === 'idle' || r.state === 'loading' && blocked) {
      if (kind === 'outline') appendNativeChapters(body);
      if (blocked) { body.append(blocked); return; }
      const hasSub = data.lines.length > 0, box = h('div', 'empty hero'), mark = h('span', 'badge');
      mark.append(icon(ICON[kind] || ICON.spark)); box.append(mark, h('h3', null, data.meta.title || core.TAB_LABEL[kind]));
      if (kind === 'comments') {
        box.append(h('p', null, info.idle()), btn(info.go, 'run', 'btn primary'));
        box.append(h('small', null, `会读最多 60 条热门评论（不含用户名），连同标题发给 ${dest()}。${loggedIn() ? '' : '没登录 B 站时只能读到 3 条。'}`));
        body.append(box); return;
      }
      if (!hasSub && kind !== 'outline') metaNotice();
      if (hasSub || kind !== 'outline' || !data.meta.chapters.length) box.append(h('p', null, hasSub ? info.idle(spend(data.meta.duration)) : info.idleMeta));
      if (kind !== 'outline' || hasSub) {
        box.append(btn(info.go, 'run', 'btn primary'));
        box.append(h('small', null, hasSub
          ? `会把标题、简介和${data.sub?.asr ? '听写的' : ''}字幕（约 ${num(data.tokens)} tokens${data.tokens > s.aiBudget ? '，视频很长，会分几段同时读' : ''}）发给 ${dest()}。`
          : `会把标题、简介和标签发给 ${dest()}。`));
      } else if (asrUsable()) box.append(btn(`用 ${asrSt.providerName} 听写音轨`, 'asr', 'btn'));
      else if (!data.meta.chapters.length) box.append(settingsButton('设置语音识别', 'asr'));
      body.append(box);
      return;
    }
    if (r.basis === 'meta') {
      if (data?.lines.length) noticeText('这份内容生成于字幕可用之前。', btn('用字幕重新生成', 'regen'));
      else metaNotice();
    } else if (r.basis === 'subtitle' && r.state === 'done') {
      const label = data?.sub?.asr ? '依据听写字幕' : data?.sub?.ai ? '依据 B 站自动字幕' : '依据视频字幕';
      noticeText(label, btn('查看字幕', 'transcript'));
      els.notice.classList.add('quiet');
      if (kind === 'brief' && data?.lines.length && usable() && videoEl()) els.notice.append(clipButton());
    }
    if (kind === 'comments' && data?.comments) {
      const c = data.comments;
      noticeText(`读了 ${c.list.length} 条热门评论${c.total > c.list.length ? `（共 ${num(c.total)} 条）` : ''}。${c.limited ? '没登录 B 站时只给 3 条，登录后能读更多。' : ''}`);
      els.notice.style.cssText = c.limited ? '' : 'background:var(--btr-bg2);color:var(--btr-text2)';
    } else els.notice.style.cssText = '';
    if (r.state === 'error') {
      if (kind === 'outline') appendNativeChapters(body);
      const setup = ['no-permission', 'no-config', 'disabled'].includes(r.code) || r.status === 401;
      const actions = [btn('重试', 'run', setup ? 'btn' : 'btn primary')];
      if (r.code === 'web') actions.push(btn('用视频资料生成', 'offline'));
      if (setup) actions.unshift(settingsButton('去设置'));
      const title = !navigator.onLine ? '网络已断开' : setup ? '检查模型或授权' : r.code === 'web' ? '网页核查未完成' : `暂时无法生成${core.TAB_LABEL[kind]}`;
      const detail = !navigator.onLine
        ? data?.lines.length ? '仍然可以查看已有字幕。恢复连接后再试一次。' : '请检查网络连接，稍后再试。'
        : r.error || '请稍后重试。';
      body.append(messageBox(!navigator.onLine ? 'offline' : setup ? 'lock' : 'alert', title, detail, actions));
      return;
    }
    const live = r.state === 'loading' || r.state === 'streaming';
    const stageText = r.stage || (data?.asr?.state === 'running' ? data.asr.stage : '');
    if (live && (stageText || !r.text)) body.append(stageRow(stageText || '正在请求…'));
    if (r.refreshError) {
      const warning = h('div', 'refresh-error', `已保留上一份结果。${r.refreshError.message}`);
      warning.setAttribute('role', 'status');
      warning.append(btn('重试', 'regen'));
      if (r.refreshError.code === 'web') warning.append(btn('用视频资料生成', 'offline'));
      body.append(warning);
    }
    if (r.text) {
      if (kind === 'outline') {
        const chapters = core.parseOutline(r.text, data?.meta.duration || 0);
        const strip = !live && chapters.length ? timeline({ticks: chapters.map(c => c.t), heat: data?.heat?.bins ? data.heat : null}) : null;
        if (strip) body.append(strip);
        body.append(chapters.length ? chapterList(chapters) : rich(r.text));
      }
      else if (kind === 'mindmap') paintMindmap(r, live);
      else if (kind === 'brief') body.append(briefView(r));
      else if (kind === 'quiz') body.append(quizView(r, live));
      else body.append(rich(r.text, kind === 'brief' ? r.basis === 'subtitle' : true));
      if (!live) showSources(body, r);
      if (r.truncated) body.append(h('p', 'err', '输出被模型的长度上限截断了，可能不完整。'));
    }
    foot.hidden = false;
    const usage = h('span', 'meta', live ? (r.state === 'streaming' ? '正在生成' : '') : usageText(r));
    usage.title = !live && r.model && !usage.textContent.includes(r.model) ? `${r.model} · ${usage.textContent}` : usage.textContent;
    foot.append(usage);
    if (live) foot.append(btn('停止', 'stop'));
    else {
      foot.append(btn('复制', 'copy'));
      foot.append(exportButton());
      foot.append(btn('重新生成', 'regen'));
    }
  }
  function mindmapLayout(r) {
    const tree = core.parseMindmap(r.text, data?.meta.duration || 0);
    if (!tree.text) tree.text = (data?.meta.title || '视频').slice(0, 24);
    return tree.children.length ? core.layoutMindmap(tree, {collapsed}) : null;
  }
  function paintMindmap(r, live) {
    const layout = mindmapLayout(r);
    if (!layout) { els.body.append(rich(r.text)); return; }
    if (!live) {
      const bar = h('div', 'maptools');
      bar.append(btn('放大查看', 'zoom', 'btn primary'), btn('全部展开', 'expand-all'), btn('只看一级', 'collapse-all'));
      els.body.append(bar);
    }
    const box = h('div', 'map'), svg = svgNode(core.mindmapSvg(layout, {dark, interactive: true, pad: 12}));
    box.tabIndex = 0; box.setAttribute('aria-label', '思维导图预览，可横向滚动');
    const room = els.body.clientWidth - 18, need = layout.width + 24;
    if (need > room && room / need >= 0.75) {
      svg.setAttribute('width', String(room)); svg.setAttribute('height', String(Math.round((layout.height + 24) * room / need)));
    }
    box.append(svg); els.body.append(box);
  }

  let viewer = null;
  function setZoom(value, point) {
    if (!viewer?.svg) return;
    const {canvas, svg, width, height, level} = viewer;
    const before = svg.getBoundingClientRect(), next = clamp(value, 0.1, 3);
    svg.setAttribute('width', String(Math.round(width * next)));
    svg.setAttribute('height', String(Math.round(height * next)));
    viewer.scale = next;
    level.textContent = Math.round(next * 100) + '%';
    if (point && before.width && before.height) {
      const after = svg.getBoundingClientRect();
      canvas.scrollLeft += after.left + (point.x - before.left) * (after.width / before.width) - point.x;
      canvas.scrollTop += after.top + (point.y - before.top) * (after.height / before.height) - point.y;
    }
  }

  function fitZoom() {
    if (!viewer?.svg) return;
    const {canvas, width, height} = viewer;
    viewer.fit = true;
    setZoom(Math.min(1.4, (canvas.clientWidth - 48) / width, (canvas.clientHeight - 48) / height));
    canvas.scrollLeft = canvas.scrollTop = 0;
  }

  function zoomAround(factor, point) {
    if (!viewer) return;
    const rect = viewer.canvas.getBoundingClientRect();
    viewer.fit = false;
    setZoom(viewer.scale * factor, point || {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2});
  }

  function refreshZoom() {
    if (!viewer) return;
    const layout = mindmapLayout(results.mindmap);
    if (!layout) return;
    const {canvas, paper} = viewer, x = canvas.scrollLeft, y = canvas.scrollTop;
    const active = host.shadowRoot.activeElement;
    const restore = paper.contains(active) && focusSelector(active);
    const svg = svgNode(core.mindmapSvg(layout, {dark, interactive: true}));
    Object.assign(viewer, {svg, width: Number(svg.getAttribute('width')), height: Number(svg.getAttribute('height'))});
    paper.replaceChildren(svg);
    if (viewer.fit) fitZoom();
    else { setZoom(viewer.scale); canvas.scrollLeft = x; canvas.scrollTop = y; }
    if (restore) (paper.querySelector(restore) || canvas).focus({preventScroll: true});
  }

  function openZoom() {
    if (!mindmapLayout(results.mindmap) || !rootEl) return;
    if (zoomEl) { refreshZoom(); return; }
    zoomEl = h('dialog', 'zoom'); zoomEl.setAttribute('aria-label', '思维导图大视图');
    const head = h('header'), actions = h('div', 'zoom-actions'), x = h('button', 'icon'); x.type = 'button'; x.dataset.act = 'unzoom'; x.setAttribute('aria-label', '关闭大视图'); x.append(icon(ICON.close));
    const fit = btn('适应窗口', null, 'btn primary'), less = btn('−'), level = h('output'), more = btn('+'), reset = btn('100%');
    less.setAttribute('aria-label', '缩小导图'); more.setAttribute('aria-label', '放大导图');
    fit.addEventListener('click', fitZoom); less.addEventListener('click', () => zoomAround(1 / 1.25)); more.addEventListener('click', () => zoomAround(1.25));
    reset.addEventListener('click', () => zoomAround(1 / viewer.scale));
    actions.append(fit, less, level, more, reset, btn('只看一级', 'collapse-all'), btn('全部展开', 'expand-all'), btn('下载 PNG', 'png'), x);
    head.append(h('b', null, data?.meta.title || '思维导图'), actions);
    const canvas = h('div', 'canvas'), paper = h('div', 'paper');
    canvas.tabIndex = 0; canvas.setAttribute('aria-label', '拖动平移，按住 Ctrl 或 Command 滚动缩放');
    canvas.append(paper); zoomEl.append(head, canvas); rootEl.append(zoomEl);
    const observer = new ResizeObserver(() => { if (viewer?.fit) fitZoom(); });
    viewer = {canvas, paper, level, observer, fit: true, scale: 1};
    zoomEl.addEventListener('cancel', e => { e.preventDefault(); closeZoom(); });
    zoomEl.showModal(); refreshZoom(); observer.observe(canvas);
    canvas.addEventListener('wheel', e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault(); zoomAround(e.deltaY > 0 ? 1 / 1.12 : 1.12, {x: e.clientX, y: e.clientY});
    }, {passive: false});
    let drag = null;
    canvas.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('[data-toggle],[data-t]')) return;
      drag = {x: e.clientX, y: e.clientY, left: canvas.scrollLeft, top: canvas.scrollTop};
      canvas.setPointerCapture(e.pointerId); canvas.classList.add('dragging'); e.preventDefault();
    });
    canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      canvas.scrollLeft = drag.left + drag.x - e.clientX; canvas.scrollTop = drag.top + drag.y - e.clientY;
    });
    canvas.addEventListener('lostpointercapture', () => { drag = null; canvas.classList.remove('dragging'); });
    fit.focus({preventScroll: true});
  }
  function closeZoom() {
    if (!zoomEl) return;
    viewer?.observer.disconnect(); viewer = null;
    zoomEl.close(); zoomEl.remove(); zoomEl = null;
    if (open) els?.body.querySelector('.maptools button')?.focus({preventScroll: true});
  }

  const clipRange = clip => `${core.fmtTime(clip.start)}–${core.fmtTime(clip.end)}`;
  function clipButton() {
    const b = btn('问当前片段', 'attach-clip', 'btn clip-action');
    b.prepend(icon(ICON.clip)); b.disabled = !!chatJob;
    return b;
  }
  function captionLine(line, match = '') {
    const b = h('button', 'line'); b.type = 'button'; b.dataset.t = String(line.from);
    const text = h('span'), i = match ? line.text.toLowerCase().indexOf(match) : -1;
    if (i < 0) text.textContent = line.text;
    else text.append(line.text.slice(0, i), h('mark', null, line.text.slice(i, i + match.length)), line.text.slice(i + match.length));
    b.append(h('span', 't', core.fmtTime(line.from)), text);
    return b;
  }
  function attachPlayingClip() {
    if (!data?.lines.length || chatJob) return;
    const t = videoEl()?.currentTime;
    if (!Number.isFinite(t)) return;
    const lines = data.lines.filter(line => line.to >= t - 18 && line.from <= t + 18);
    if (tab !== 'ask') setTab('ask');
    clipMessage = lines.length ? '' : '附近没有字幕。可以跳到有对白的地方再试。';
    askClip = lines.length ? {lines, start: lines[0].from, end: lines.at(-1).to} : null;
    if (askClip && !els.input.value.trim()) els.input.value = '这段讲了什么？把重点和依据说清楚。';
    paint();
    els.input.dispatchEvent(new Event('input'));
    if (askClip) els.input.focus({preventScroll: true});
  }

  function paintAsk() {
    const {body, ask, foot, input, sendBtn, tools, context, contextText} = els;
    const blocked = gate() || loadState();
    if (blocked) { body.append(blocked); return; }
    if (!data.lines.length) metaNotice();
    ask.hidden = false;
    sendBtn.textContent = chatJob ? '停止' : '发送';
    input.disabled = false;
    if (data.lines.length) {
      tools.hidden = false; tools.classList.add('ask-tools');
      tools.append(clipButton());
      if (clipMessage) { const info = h('span', 'clip-message', clipMessage); info.setAttribute('role', 'status'); tools.append(info); }
    }
    context.hidden = !askClip;
    if (askClip) contextText.replaceChildren(h('b', null, clipRange(askClip)), h('span', null,
      `仅发送这段字幕${s.aiWeb && status?.webSupported ? ' · 不搜网页' : ''}`));
    if (askClip && !chat.length) {
      const preview = h('section', 'clip-preview');
      preview.append(h('h3', null, '片段字幕'), ...askClip.lines.slice(0, 2).map(l => captionLine(l)));
      body.append(preview);
      return;
    }
    if (!chat.length) {
      const box = h('div', 'empty hero ask-intro'), mark = h('span', 'badge');
      mark.append(icon(ICON.ask)); box.append(mark, h('h3', null, '想了解视频里的哪一点？'));
      box.append(h('p', null, data.lines.length ? '输入问题，或点选下方问题直接发送。' : '可以根据标题和简介提问，也可以先听写音轨。'));
      const sugs = h('div', 'sugs');
      for (const {label, q} of [...(data.lines.length ? SUGGEST : SUGGEST_META), COMMENT_SUGGEST]) { const b = btn(label, 'suggest', 'btn', {q}); b.title = q; sugs.append(b); }
      if (s.aiWeb && status?.webSupported) sugs.append(btn('联网核查', 'suggest', 'btn', {q: '请联网核查视频中与近期事件有关的说法，并标明事实的日期和来源。'}));
      box.append(sugs);
      body.append(box);
      return;
    }
    const list = h('div', 'chat'); list.setAttribute('role', 'log'); list.setAttribute('aria-label', '本视频的问答');
    for (const m of chat) {
      if (m.role === 'user') { list.append(h('div', 'msg user', m.clip ? `${m.clip}\n${m.content}` : m.content)); continue; }
      const b = h('div', 'msg bot');
      if (m.pending) {
        const stage = m.stage || (m.content ? '' : '正在请求…');
        const blocks = core.parseBlocks(m.content), content = h('div', 'rich');
        if (stage) b.append(stageRow(stage));
        appendBlocks(content, blocks, false); b.append(content);
        pendingReply = {message: m, node: b, rich: content, stage, blocks};
      } else {
        if (m.content) b.append(rich(m.content, m.basis === 'subtitle'));
        showSources(b, m);
      }
      if (m.error) {
        const error = h('div', 'reply-error'), notice = h('p', 'err', m.error);
        notice.setAttribute('role', 'alert'); error.append(notice);
        if (m.retry && !chatJob) {
          const retry = btn('编辑后重试', null, 'btn');
          retry.addEventListener('click', () => {
            // Restore a failed question as a draft. Keep the original clip scope,
            // and never submit, overwrite another draft or expand to the full video.
            if (input.value.trim() || askClip) {
              retry.textContent = '请先处理当前草稿';
              setTimeout(() => { retry.textContent = '编辑后重试'; }, 1800);
            } else {
              askClip = m.retry.clip; clipMessage = ''; input.value = m.retry.q;
              paint(); input.dispatchEvent(new Event('input'));
            }
            input.focus({preventScroll: true});
          });
          error.append(retry);
        }
        b.append(error);
      }
      list.append(b);
    }
    body.append(list);
    if (!chatJob) { foot.hidden = false; foot.append(h('span', 'meta', chatUsage ? usageText(chatUsage) : ''), btn('清空对话', 'clear-chat')); }
  }
  // Search the full subtitle text. Only create buttons around the current line, adding a page
  // at either edge on demand. Native scroll anchoring keeps the user's place on prepends.
  function captionBrowser(source, q) {
    const {body, tools, foot} = els, page = 48, allowClip = !!(usable() && videoEl());
    const followButton = btn('', null, 'icon follow'), count = h('span', 'meta');
    followButton.append(icon('M2 12h4m12 0h4M12 2v4m0 12v4|M20 12a8 8 0 11-16 0 8 8 0 0116 0|M15 12a3 3 0 11-6 0 3 3 0 016 0'));
    followButton.setAttribute('aria-label', '跟随播放');
    followButton.hidden = !videoEl();
    tools.append(followButton);
    if (allowClip) tools.append(clipButton());
    const list = h('div', 'lines'), before = btn('显示更早的字幕', null, 'btn page'), after = btn('显示更多字幕', null, 'btn page');
    const noMatches = h('div', 'empty'), feedback = h('p', null, '没有匹配的字幕。');
    const clear = btn('清空搜索');
    feedback.setAttribute('role', 'status');
    noMatches.append(feedback, clear); body.append(before, list, after, noMatches);
    count.id = 'btr-caption-count'; q.setAttribute('aria-describedby', count.id);
    q.title = '搜索整段视频的字幕，按回车跳转或用方向键浏览';
    q.setAttribute('aria-keyshortcuts', 'Control+f Meta+f');
    foot.hidden = false; foot.append(count, btn('复制字幕', 'copy-transcript'));
    const rows = new Map();
    let start = 0, end = 0, hits = null, term = '', locked = false, current = -1;
    const setFollow = on => {
      if (locked === (!term && on) && followButton.title && !on && !term) return;
      locked = !term && on;
      followButton.setAttribute('aria-pressed', String(locked));
      followButton.title = locked ? '暂停跟随播放' : term ? '清空搜索并定位到当前字幕' : '定位到当前字幕并跟随播放';
    };
    const sourceIndex = at => hits ? hits[at] : at;
    const append = earlier => {
      const n = hits ? hits.length : source.length;
      const lo = earlier ? Math.max(0, start - page) : end, hi = earlier ? start : Math.min(end + page, n);
      if (lo === hi) return;
      // Keep three pages near the viewport, even after hours of playback.
      // Never evict a focused caption while the user navigates by keyboard.
      const trim = end - start >= 3 * page && !list.contains(host.shadowRoot.activeElement);
      const anchor = earlier ? list.firstElementChild : trim ? list.children[page] : null;
      const position = anchor?.getBoundingClientRect().top;
      const group = document.createDocumentFragment();
      for (let at = lo; at < hi; at++) {
        const i = sourceIndex(at), row = captionLine(source[i], term);
        if (i === current) row.setAttribute('aria-current', 'true');
        rows.set(i, row); group.append(row);
      }
      if (earlier) { list.prepend(group); start = lo; }
      else { list.append(group); end = hi; }
      if (trim) {
        for (let i = 0; i < page; i++) {
          const id = sourceIndex(earlier ? --end : start++);
          rows.get(id).remove(); rows.delete(id);
        }
      }
      before.hidden = start === 0; after.hidden = end === n;
      if (anchor) {
        const delta = anchor.getBoundingClientRect().top - position;
        if (Math.abs(delta) > .5) body.scrollTop += delta;
      }
    };
    const observer = typeof IntersectionObserver === 'function' && source.length > page ? new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || !entry.target.isConnected || entry.target.hidden || host.hidden) continue;
        append(entry.target === before);
      }
    }, {root: body, rootMargin: '180px 0px'}) : null;
    const render = center => {
      observer?.disconnect(); observer?.takeRecords(); rows.clear(); list.replaceChildren();
      start = end = clamp(center - (page >> 1), 0, Math.max(0, (hits ? hits.length : source.length) - page));
      before.hidden = after.hidden = true;
      append(false);
      if ((hits ? hits.length : source.length) > page) { observer?.observe(before); observer?.observe(after); }
    };
    const visit = (at, jump = false) => {
      rows.get(current)?.removeAttribute('aria-current'); current = at;
      if (locked && at >= 0 && !rows.has(at)) { render(at); jump = true; }
      const row = rows.get(at);
      if (!row) return;
      row.setAttribute('aria-current', 'true');
      if (!locked || !body.clientHeight) return;
      // Scroll the panel alone. scrollIntoView would also move the player on the page.
      const rect = row.getBoundingClientRect(), frame = body.getBoundingClientRect();
      if (rect.top >= frame.top && rect.bottom <= frame.bottom) return;
      const target = body.scrollTop + rect.top - frame.top - Math.max(0, (frame.height - rect.height) * .4);
      body.scrollTo({top: target, behavior: jump || ui.reduced.matches ? 'instant' : 'smooth'});
    };
    const filter = () => {
      query = q.value; term = query.trim().toLowerCase();
      hits = null;
      if (term) {
        let index = searchable.get(source);
        if (!index) { index = source.map(l => l.text.toLowerCase()); searchable.set(source, index); }
        hits = [];
        for (let i = 0; i < index.length; i++) if (index[i].includes(term)) hits.push(i);
      }
      count.textContent = hits ? `找到 ${hits.length} 句` : `${data.sub?.label || '字幕'} · ${source.length} 句`;
      noMatches.hidden = hits?.length !== 0;
      setFollow(!term);
      const at = indexAt(source, videoEl()?.currentTime || 0);
      render(term ? 0 : at);
      body.scrollTop = 0;
      if (at >= 0) visit(at, true);
    };
    before.addEventListener('click', () => { const next = start - 1; append(true); list.children[next - start]?.focus(); });
    after.addEventListener('click', () => { const next = end; append(false); list.children[next - start]?.focus(); });
    followButton.addEventListener('click', () => {
      if (term) { q.value = ''; filter(); }
      else { setFollow(!locked); if (locked) visit(indexAt(source, videoEl()?.currentTime || 0), true); }
    });
    clear.addEventListener('click', () => { q.value = ''; filter(); q.focus({preventScroll: true}); });
    q.addEventListener('input', e => { if (!e.isComposing && q.value !== query) filter(); });
    q.addEventListener('compositionend', () => { if (q.value !== query) filter(); });
    q.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'ArrowDown' && list.firstElementChild) {
        e.preventDefault(); setFollow(false);
        (term ? list.firstElementChild : rows.get(current) || list.firstElementChild).focus();
      } else if (term && e.key === 'Enter') {
        e.preventDefault(); list.firstElementChild?.click();
      }
    });
    list.addEventListener('keydown', e => {
      if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.isComposing || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault(); setFollow(false);
      const row = e.target.closest('.line'), up = e.key === 'ArrowUp';
      if (up ? !row.previousElementSibling : !row.nextElementSibling) append(up);
      const next = up ? row.previousElementSibling : row.nextElementSibling;
      if (next) next.focus();
      else if (up) q.focus({preventScroll: true});
    });
    filter();
    return {source, allowClip, visit, setFollow, disconnect: () => observer?.disconnect()};
  }
  function paintTranscript() {
    const {body, tools, foot} = els;
    const blocked = loadState();
    if (blocked) { body.append(blocked); return; }
    if (!data.lines.length) {
      const box = h('div', 'empty'), a = data.asr;
      if (a.state === 'running') box.append(stageRow(a.stage || '正在听写…'), btn('停止听写', 'asr-stop'));
      else {
        box.append(h('p', null, noSubText()));
        if (a.state === 'error') box.append(h('p', 'err', a.error));
        if (asrUsable()) box.append(btn(`用 ${asrSt.providerName} 听写音轨`, 'asr', 'btn primary'), h('small', null, `会下载这个视频最低码率的音轨，切成几段发给 ${asrSt.providerName}（${asrSt.model}）。识别结果保存在本机，下次打开直接用。`));
        else box.append(h('small', null, data.needLogin ? '登录后刷新页面再打开这里。也可以设置语音识别，直接听音轨生成字幕。' : 'UP 主没有上传字幕，B 站也没有生成 AI 字幕。设置一个语音识别服务（Groq、OpenAI、硅基流动等），就能直接听音轨生成字幕。'), settingsButton('设置语音识别', 'asr'));
      }
      body.append(box);
    } else {
      tools.hidden = false;
      const q = h('input'); q.type = 'search'; q.placeholder = '搜索字幕'; q.value = query; q.setAttribute('aria-label', '搜索字幕');
      tools.append(q);
      if (data.subs.length > 1) {
        const sel = h('select'); sel.setAttribute('aria-label', '字幕语言');
        for (const o of data.subs) { const op = h('option', null, o.label); op.value = o.lan; op.selected = o.lan === data.sub?.lan; sel.append(op); }
        sel.addEventListener('change', async () => { const d = data; await loadSubtitle(d, sel.value); if (d === data) { resetResults(); paint(); } });
        tools.append(sel);
      }
      transcript = captionBrowser(data.lines, q);
      if (data.sub?.asr) noticeText(data.sub.label.endsWith('· DeepSeek') ? 'DeepSeek 听写字幕，时间点按音频分段估算。' : '这是语音识别出来的字幕，会有错别字和同音字。');
      else if (data.sub?.ai) noticeText('这是 B 站自动生成的字幕，会有错别字。');
    }
    if (core.RESULT_KINDS.some(kind => doneText(kind))) {
      if (!foot.children.length) foot.append(h('span', 'meta', ''));
      foot.hidden = false;
      foot.append(exportButton());
    }
  }
  function exportButton() {
    const trigger = btn('导出', 'menu'); trigger.setAttribute('aria-expanded', String(menuOpen));
    if (menuOpen) trigger.setAttribute('aria-controls', 'btr-ai-export');
    return trigger;
  }
  function exportMenu() {
    const m = h('div', 'menu'); m.id = 'btr-ai-export'; m.setAttribute('role', 'group'); m.setAttribute('aria-label', '导出选项');
    const item = (label, act, hint) => { const b = btn('', act, ''); b.append(h('span', null, label)); if (hint) b.append(h('small', null, hint)); return b; };
    m.append(item('网页笔记', 'html', '.html'), item('Markdown 笔记', 'md', '.md'), item('复制 Markdown', 'copy-notes'));
    if (results.mindmap.state === 'done' && mindmapLayout(results.mindmap)) m.append(h('hr'), item('思维导图图片', 'png', '.png'), item('思维导图矢量图', 'svg', '.svg'), item('导图大纲', 'mm-md', '.md'));
    return m;
  }
  function closeExport() {
    if (!menuOpen) return;
    const fromMenu = host.shadowRoot.activeElement?.closest('.menu');
    menuOpen = false; paint();
    if (fromMenu) els.foot.querySelector('[data-act="menu"]')?.focus({preventScroll: true});
  }
  function indexAt(lines, t) {
    let lo = 0, hi = lines.length - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].from <= t) lo = mid + 1; else hi = mid - 1; }
    return hi;
  }
  function unbindPlayback() {
    followVideo?.removeEventListener('timeupdate', follow);
    followVideo = null;
    transcript?.disconnect(); transcript = null;
    curve = chapters = pendingReply = null;
  }
  function bindPlayback() {
    const video = (transcript || chapters?.length || curve) ? videoEl() : null;
    if (video !== followVideo) {
      followVideo?.removeEventListener('timeupdate', follow);
      followVideo = video;
      video?.addEventListener('timeupdate', follow);
    }
    if (video) follow();
  }
  function follow() {
    if (!open || host.hidden || !data || !followVideo) return;
    const t = followVideo.currentTime;
    if (curve && data.meta.duration) {
      const pct = clamp(t / data.meta.duration * 100, 0, 100).toFixed(3);
      if (curve.pct !== pct) {
        curve.pct = pct;
        curve.head.style.transform = `translateX(${pct}%)`;
        curve.track.setAttribute('aria-valuenow', String(Math.round(t)));
        curve.track.setAttribute('aria-valuetext', core.fmtTime(t));
      }
    }
    if (transcript) {
      const at = indexAt(transcript.source, t);
      if (at !== lastLine) { transcript.visit(at, lastLine < 0 || Math.abs(at - lastLine) > 3); lastLine = at; }
    } else if (chapters?.length) {
      const at = indexAt(chapters, t);
      if (at === lastChapter) return;
      chapters[lastChapter]?.node.removeAttribute('aria-current'); chapters[at]?.node.setAttribute('aria-current', 'true'); lastChapter = at;
    }
  }

  /* ---------- export ---------- */
  const doneText = k => (results[k]?.state === 'done' ? results[k].text : '');
  const today = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };
  const usedModel = () => core.RESULT_KINDS.map(k => results[k].model).find(Boolean) || '';
  const sections = () => ({brief: doneText('brief'), outline: doneText('outline'), mindmap: doneText('mindmap'), quiz: doneText('quiz'), comments: doneText('comments')});
  function notes() { return core.buildNotes({meta: data.meta, bvid: data.bvid, p: data.p, sections: sections(), sources: results.brief.sources, model: usedModel(), date: today()}); }
  function fullLayout() {
    const tree = core.parseMindmap(results.mindmap.text, data?.meta.duration || 0);
    if (!tree.text) tree.text = (data?.meta.title || '视频').slice(0, 24);
    return tree.children.length ? core.layoutMindmap(tree) : null;
  }
  function htmlNotes() {
    const layout = results.mindmap.state === 'done' ? fullLayout() : null;
    return core.buildHtmlNotes({meta: data.meta, bvid: data.bvid, p: data.p, sections: sections(), sources: results.brief.sources, model: usedModel(), date: today(),
      svgLight: layout ? core.mindmapSvg(layout, {dark: false}) : '', svgDark: layout ? core.mindmapSvg(layout, {dark: true}) : '', theme: dark ? 'dark' : 'light'});
  }
  async function exportPng() {
    const layout = fullLayout(); if (!layout) return;
    const markup = core.mindmapSvg(layout, {dark}), url = URL.createObjectURL(new Blob([markup], {type: 'image/svg+xml'}));
    try {
      const img = new Image(); img.src = url; await img.decode();
      const scale = 2, c = document.createElement('canvas'); c.width = img.width * scale; c.height = img.height * scale;
      const g = c.getContext('2d'); g.scale(scale, scale); g.drawImage(img, 0, 0);
      const blob = await new Promise(resolve => {
        // toBlob takes a snapshot. Releasing the canvas on the next frame also gives
        // Chromium an idle period for encoding when the video is paused.
        const release = requestAnimationFrame(() => { c.width = 0; });
        c.toBlob(result => { cancelAnimationFrame(release); resolve(result); }, 'image/png');
      });
      if (blob) download(`${core.fileName(data.meta.title)} 思维导图.png`, blob);
    } catch (_) { /* fall back to SVG */ download(`${core.fileName(data.meta.title)} 思维导图.svg`, markup, 'image/svg+xml'); }
    finally { URL.revokeObjectURL(url); }
  }

  /* ---------- actions ---------- */
  function act(name, el) {
    if (name === 'settings') send({type: 'ai-open-settings', hash: el?.dataset.hash || ''});
    else if (name === 'reader') toggleReader();
    else if (name === 'params') { paramsOpen = !paramsOpen; paint(); }
    else if (name === 'pref') setPref(el.dataset.key, el.dataset.value);
    else if (name === 'check-status') refreshStatus().then(paint);
    else if (name === 'reload') { dataError = null; dataCache.delete(route); paint(); ensureData().then(paint, paint); }
    else if (name === 'run') run(tab, false);
    else if (name === 'regen') run(tab, true);
    else if (name === 'offline') run(tab, true, false);
    else if (name === 'stop') stop(tab);
    else if (name === 'copy') copy(results[tab]?.text || '', el);
    else if (name === 'menu') {
      if (menuOpen) closeExport();
      else { menuOpen = true; paint(); els.foot.querySelector('.menu button')?.focus({preventScroll: true}); }
    }
    else if (name === 'asr') startAsr();
    else if (name === 'asr-stop') data?.asrController?.abort();
    else if (name === 'transcript') { setTab('transcript'); els.tools.querySelector('input')?.focus({preventScroll: true}); }
    else if (name === 'attach-clip') attachPlayingClip();
    else if (name === 'remove-clip') { askClip = null; clipMessage = ''; paint(); els.input.focus({preventScroll: true}); }
    else if (name === 'suggest') askNow(el.dataset.q);
    else if (name.startsWith('quiz-')) {
      const i = Number(el.dataset.i), st = {...(quizMarks.get(i) || {})};
      if (name === 'quiz-reset') quizMarks = new Map();
      else if (name === 'quiz-all') core.parseQuiz(results.quiz.text).forEach((c, n) => quizMarks.set(n, {...(quizMarks.get(n) || {}), shown: true}));
      else if (name === 'quiz-show') quizMarks.set(i, {...st, shown: true});
      else if (name === 'quiz-hint') quizMarks.set(i, {...st, hint: true});
      else if (name === 'quiz-mark') quizMarks.set(i, {...st, shown: true, mark: st.mark === el.dataset.mark ? '' : el.dataset.mark});
      paint();
    }
    else if (name === 'clear-chat') { chat = []; chatUsage = null; paint(); }
    else if (name === 'zoom') openZoom();
    else if (name === 'unzoom') closeZoom();
    else if (name === 'expand-all') { collapsed = new Set(); paint(); refreshZoom(); }
    else if (name === 'collapse-all') { const l = fullLayout(); collapsed = new Set((l?.nodes || []).filter(n => n.depth === 1 && n.count).map(n => n.id)); paint(); refreshZoom(); }
    else if (!data) return;
    else if (name === 'copy-transcript') copy(`${data.meta.title}\n${core.videoUrl(data.bvid, data.p)}\n\n${core.transcriptText(data.lines)}`, el);
    else if (name === 'copy-notes') { copy(notes(), el); setTimeout(closeExport, 900); }
    else if (name === 'md') { download(`${core.fileName(data.meta.title)}.md`, notes(), 'text/markdown;charset=utf-8'); closeExport(); }
    else if (name === 'html') { download(`${core.fileName(data.meta.title)}.html`, htmlNotes(), 'text/html;charset=utf-8'); closeExport(); }
    else if (name === 'svg') { const l = fullLayout(); if (l) download(`${core.fileName(data.meta.title)} 思维导图.svg`, core.mindmapSvg(l, {dark}), 'image/svg+xml'); closeExport(); }
    else if (name === 'png') { exportPng(); closeExport(); }
    else if (name === 'mm-md') { download(`${core.fileName(data.meta.title)} 思维导图.md`, core.mindmapMarkdown(core.parseMindmap(results.mindmap.text, data.meta.duration)), 'text/markdown;charset=utf-8'); closeExport(); }
  }
  function resetResults() { for (const k of Object.keys(results)) { cancelJob(results[k].job); } results = freshResults(); stopChat(); chat = []; chatUsage = null; askClip = null; clipMessage = ''; briefDetails = false; quizMarks = new Map(); collapsed = new Set(); setBadge(null); }
  const payload = d => ({bvid: d.bvid, cid: d.cid, meta: d.meta, lan: d.sub?.lan || '', lines: core.packLines(d.lines), asr: !!d.sub?.asr});

  /** Listen only; the user can decide which AI results to refresh with the new transcript. */
  async function startAsr() {
    const mine = gen;
    let d; try { d = await ensureData(); } catch (_) { return; }
    if (d.lines.length) return;
    await refreshStatus();
    if (mine !== gen) return;
    if (!asrUsable()) { send({type: 'ai-open-settings', hash: 'asr'}); return; }
    try { await transcribe(d); } catch (_) { repaint(); return; }
    if (mine !== gen || d !== data) return;
    paint();
  }

  /** Start (or restart) 速览 / 大纲 / 导图 / 评论 for the current video. */
  async function run(kind, force, web) {
    if (!KIND_INFO[kind]) return;
    const mine = gen, t0 = Date.now();
    const current = results[kind], previous = current.state === 'done' && current.text ? current : current.previous;
    cancelJob(current.job);
    const r = results[kind] = {state: 'loading', text: '', stage: '', job: null, previous};
    repaint(kind);
    const alive = () => mine === gen && results[kind] === r;
    const fail = (message, code) => {
      if (!alive()) return;
      if (tab === kind && open) errorTab = kind;
      if (previous) results[kind] = {...previous, refreshError: {message, code}};
      else Object.assign(r, {state: 'error', error: message, code, job: null});
      repaint(kind);
    };
    let d;
    try { d = await ensureData(); } catch (e) { if (e?.code !== 'stale') fail(e?.message || '读取视频信息时出错了。', e?.code); return; }
    if (!alive()) return;
    if (!status) await refreshStatus();
    if (!alive()) return;
    let comments = '';
    if (kind === 'comments') {
      r.stage = '正在读热门评论…'; repaint(kind);
      try { comments = (await loadComments(d)).text; } catch (e) { fail(e?.message || '没读到评论。', e?.code); return; }
      if (!alive()) return;
      if (!comments) { fail('这个视频还没有评论。', 'no-comments'); return; }
      r.stage = '';
    } else if (!d.lines.length && asrUsable() && s.aiAsrAuto && d.asr.state !== 'error') {
      // No subtitles: listen to the audio first, so the result is about what is said, not just the title.
      try { await transcribe(d); } catch (_) { /* fall back to the title and description; the banner says why */ }
      if (!alive()) return;
    }
    if (kind === 'outline' && !d.lines.length) { results[kind] = {state: 'idle', text: '', stage: '', job: null}; repaint(kind); return; }
    if (d.comments && kind !== 'comments') comments = d.comments.text;
    r.job = startJob({...payload(d), kind, web, force: !!force, comments: kind === 'comments' ? comments : ''}, m => {
      if (!alive()) return;
      if (m.type === 'start') { r.model = m.model; r.basis = m.basis; }
      else if (m.type === 'stage') r.stage = m.text;
      else if (m.type === 'delta') { r.state = 'streaming'; r.stage = ''; r.text += m.text; }
      else if (m.type === 'done') {
        Object.assign(r, {state: 'done', text: m.text, usage: m.usage, cached: m.cached, at: m.at, model: m.model, basis: m.basis, truncated: m.truncated,
          sources: m.sources, webStatus: m.webStatus, stage: '', job: null, previous: null, ms: Date.now() - t0});
        if (kind === 'brief') { briefDetails = false; setBadge(m.basis === 'subtitle' ? core.parseVerdict(m.text).verdict : null); }
        if (kind === 'mindmap') collapsed = new Set();
        if (kind === 'quiz') quizMarks = new Map();
      }
      else if (m.type === 'error') { fail(m.message, m.code); if (['no-permission', 'no-config', 'disabled', 'gone'].includes(m.code)) refreshStatus().then(repaint); return; }
      repaint(kind);
    });
  }
  function stop(kind) {
    const r = results[kind]; if (!r || !['loading', 'streaming'].includes(r.state)) return;
    if (!r.job) data?.asrController?.abort();
    cancelJob(r.job); r.job = null;
    if (r.previous) results[kind] = r.previous;
    else if (r.text) Object.assign(r, {state: 'done', stage: '', usage: null, cached: false, truncated: false});
    else results[kind] = {state: 'idle', text: '', stage: '', job: null};
    paint();
  }
  const ABOUT_COMMENTS = /评论|弹幕|观众|网友|大家.{0,4}(怎么|如何)?(看|说|评价)|口碑|争议|吐槽/;
  async function askNow(question) {
    const q = String(question || '').trim();
    if (!q || chatJob || !usable()) return;
    const mine = gen, pending = {}, clip = askClip;
    chatJob = pending;
    let d; try { d = await ensureData(); } catch (_) { if (chatJob === pending) { chatJob = null; paint(); } return; }
    if (mine !== gen || chatJob !== pending) return;
    const history = chat.filter(m => m.content && !m.error && !m.pending)
      .map(m => ({role: m.role, content: m.clip ? `${m.clip} ${m.content}` : m.content}));
    const answer = {role: 'assistant', content: '', pending: true, stage: ''};
    chat.push({role: 'user', content: q, clip: clip ? clipRange(clip) : ''}, answer);
    askClip = null; clipMessage = '';
    if (els) { els.input.value = ''; els.input.style.height = ''; }
    chatUsage = null;
    paint();
    if (els) els.body.scrollTop = els.body.scrollHeight;
    // A question about the audience reads the hot comments first (once per video).
    if (!clip && !d.comments && ABOUT_COMMENTS.test(q)) { answer.stage = '正在读热门评论…'; repaint('ask'); try { await loadComments(d); } catch (_) {} answer.stage = ''; }
    if (!d.lines.length && asrUsable() && s.aiAsrAuto && d.asr.state !== 'error' && chatJob === pending) {
      try { await transcribe(d); } catch (_) { /* title and description remain available */ }
    }
    if (mine !== gen || chatJob !== pending) return;
    const args = clip
      ? {lines: core.packLines(clip.lines), question: `请只依据 ${clipRange(clip)} 的这段字幕回答。${q}`, comments: '', history: [], web: false}
      : {question: q, comments: d.comments?.text || '', history};
    chatJob = startJob({...payload(d), kind: 'ask', ...args}, m => {
      if (mine !== gen) return;
      if (m.type === 'start') chatUsage = {model: m.model};
      else if (m.type === 'stage') answer.stage = m.text;
      else if (m.type === 'delta') { answer.stage = ''; answer.content += m.text; }
      else if (m.type === 'done') {
        Object.assign(answer, {content: m.text, basis: m.basis, pending: false, sources: m.sources, webStatus: m.webStatus});
        chatJob = null; chatUsage = {usage: m.usage, model: m.model};
      }
      else if (m.type === 'error') {
        answer.pending = false; answer.error = m.message || '未收到回答，请稍后重试。';
        answer.retry = {q, clip}; chatJob = null;
        if (tab === 'ask' && open) errorTab = 'ask';
      }
      repaint('ask');
    });
    repaint('ask');
  }
  function stopChat() {
    if (!chatJob) return;
    if (typeof chatJob === 'string') cancelJob(chatJob); else data?.asrController?.abort();
    chatJob = null;
    const last = chat.at(-1);
    if (last?.pending) { last.pending = false; if (!last.content) chat.splice(-2, 2); }
    if (open) paint();
  }

  /* ---------- compact fallback for pages without a workbench anchor ---------- */
  const hydrated = () => document.documentElement.hasAttribute('data-btr-hydrated');
  const started = Date.now();
  function setBadge(v) {
    verdict = v;
    workspace()?.setAssistantVerdict?.(v);
    if (!badge) return;
    badge.hidden = !v; badge.className = v || ''; badge.textContent = v ? core.VERDICTS[v] : '';
  }
  function mountEntry() {
    const want = !!vid && s.aiEnabled && s.aiButton && !workspace()?.ownsEntry();
    if (!want) { entryHost?.remove(); return; }
    // Never touch Vue's tree before it has hydrated (see hydration-signal.js); give up waiting after 8 s.
    if (!hydrated() && Date.now() - started < 8000) return;
    const bar = document.querySelector('.video-toolbar-container');
    if (!bar) { entryHost?.remove(); return; }
    if (!entryHost) {
      entryHost = document.createElement('btr-ai-entry'); entryHost.id = 'btr-ai-entry'; entryHost.dataset.btrFlowOwned = '';
      const sh = entryHost.attachShadow({mode: 'open'}), st = document.createElement('style'); st.textContent = ENTRY_CSS;
      entryRoot = h('div', 'root');
      const b = h('button'); b.type = 'button'; b.title = 'AI 助手：速览、大纲、思维导图、自测、评论区、追问'; b.setAttribute('aria-expanded', String(open));
      b.setAttribute('aria-label', 'AI 助手');
      badge = h('em'); setBadge(verdict);
      b.append(icon(ICON.spark), h('b', null, 'AI 助手'), badge);
      b.addEventListener('click', () => (open ? closePanel() : openPanel()));
      entryRoot.append(b); sh.append(st, entryRoot);
      ui.skin(entryRoot);
    }
    if (bar.nextElementSibling !== entryHost) bar.after(entryHost);
  }

  /* ---------- route ---------- */
  function scheduleAuto() {
    clearTimeout(autoTimer);
    if (!vid || !s.aiEnabled || !s.aiAutoRun) return;
    const mine = gen;
    // Wait a moment so skipping through videos costs nothing, and never spend tokens in a background tab.
    autoTimer = setTimeout(async function go() {
      if (mine !== gen || !s.aiEnabled || !s.aiAutoRun) return;
      if (document.visibilityState !== 'visible') { document.addEventListener('visibilitychange', go, {once: true}); return; }
      await refreshStatus();
      if (mine !== gen || !usable()) return;
      const kind = s.aiDefaultTab;
      if (results[kind].state !== 'idle') return;
      try { const d = await ensureData(); if (kind === 'outline' && !d.lines.length) return; } catch (_) { return; }
      if (mine === gen && results[kind].state === 'idle') run(kind, false);
    }, 1800);
  }
  function syncRoute() {
    const v = core.parseVideoUrl(location.href), next = v ? `${v.bvid || `av${v.aid}`}:${v.p}` : '';
    if (next === route) return;
    route = next; vid = v; gen++;
    data?.asrController?.abort();
    cancelAll();
    data = null; dataError = null; dataLoading = null; query = errorTab = ''; lastLine = lastChapter = -1; menuOpen = false; closeZoom();
    results = freshResults(); chat = []; chatJob = null; chatUsage = null; collapsed = new Set(); setBadge(null);
    askClip = null; clipMessage = ''; briefDetails = false; quizMarks = new Map();
    if (els) { els.input.value = ''; els.input.style.height = ''; }
    if (!v) { closePanel(); mountEntry(); return; }
    mountEntry();
    if (open) { paint(); ensureData().then(() => { paint(); oneClick(tab); }, paint); }
    scheduleAuto();
  }
  function tick() {
    if (!alive()) { clearInterval(timer); return; }
    syncRoute(); mountEntry();
    if (open && place() && (curve || chapters?.length || transcript)) {
      const current = videoEl();
      if (current !== followVideo) {
        if (transcript && (!!current !== !!followVideo)) {
          transcript.disconnect(); transcript = null; paint();
        } else bindPlayback();
      }
    }
  }

  function layoutChanged() {
    mountEntry();
    if (!open) return;
    const hidden = host.hidden;
    if (place() && hidden) paint();
  }

  /* ---------- wiring ---------- */
  async function transcriptFor(m) {
    if (!vid) return {ok: false, code: 'no-video', error: '这不是视频页。'};
    let d;
    try { d = await ensureData(); } catch (e) { return {ok: false, code: e?.code || 'error', error: e?.message || '读取视频信息时出错了。'}; }
    if (m.bvid && m.bvid !== d.bvid || m.cid && String(m.cid) !== d.cid) return {ok: false, code: 'stale', error: '页面已经换了视频。'};
    if (!d.lines.length) return {ok: false, code: 'no-subtitle', error: noSubText()};
    return {ok: true, bvid: d.bvid, cid: d.cid, lines: core.packLines(d.lines), meta: {title: d.meta.title, duration: d.meta.duration}};
  }
  try {
    chrome.runtime.onMessage.addListener((m, sender, reply) => {
      if (m?.type === 'ai-open-panel') { reply({ok: openPanel(m.tab)}); return false; }
      if (m?.type === 'ai-get-transcript') { transcriptFor(m).then(reply, () => reply({ok: false, code: 'error', error: '读取字幕时出错了。'})); return true; }
      return false;
    });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'sync' && Object.keys(ch).some(k => k in core.defaults)) {
        s = core.settings({...s, ...Object.fromEntries(Object.keys(core.defaults).filter(k => ch[k]).map(k => [k, ch[k].newValue]))});
        if (!s.aiEnabled) closePanel();
        mountEntry(); scheduleAuto();
        if (open) refreshStatus().then(paint);
      } else if (area === 'local' && (ch.aiConfig || ch.aiAsrConfig) && open) refreshStatus().then(paint);
    });
    chrome.storage.sync.get(core.defaults).then(v => { s = core.settings(v); syncRoute(); mountEntry(); scheduleAuto(); }).catch(() => {});
    chrome.storage.local.get('aiPanelSize').then(({aiPanelSize: size}) => {
      if (!panelSize && Number.isFinite(size?.width) && Number.isFinite(size?.height)) {
        panelSize = {width: clamp(size.width, 280, 960), height: clamp(size.height, 280, 1200)};
        if (open) { sizeReader(); place(); }
      }
    }).catch(() => {});
  } catch (_) { /* extension context already gone */ }
  if (window.navigation) navigation.addEventListener('currententrychange', () => setTimeout(syncRoute, 0));
  else window.addEventListener('popstate', syncRoute);
  window.addEventListener('btr-watch-layout', layoutChanged);
  window.addEventListener('resize', layoutChanged, {passive: true});
  window.addEventListener('pagehide', () => { data?.asrController?.abort(); cancelAll(); });
  const timer = setInterval(() => { if (!document.hidden) tick(); }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  // Other BiliThrottle content scripts share this isolated world: the quick panel can open the assistant directly.
  globalThis.__BTR_AI__ = Object.freeze({open: openPanel, close: closePanel, toggle: () => (open ? (closePanel(), false) : openPanel()), isOpen: () => open});
})();
