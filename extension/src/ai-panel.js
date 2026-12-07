/* BiliThrottle AI 助手 — the panel on B 站 video pages (isolated world).
 *
 * A button next to the player's toolbar opens a panel with six tabs: 速览, 大纲, 导图, 评论, 追问, 字幕.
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
  const core = globalThis.__BTR_AI_CORE__, ui = globalThis.__BTR_UI__;
  if (!core || !ui || window.top !== window || globalThis.__BTR_AI__) return;

  const GONE = '扩展刚更新过，刷新一下页面再用。';
  const KIND_INFO = {
    brief: {go: '生成速览', idle: d => `值不值得花这 ${d}、讲了什么、哪几段值得看，一次给全。`, idleMeta: '这个视频没有字幕，只能根据标题和简介粗略判断。'},
    outline: {go: '生成大纲', idle: () => '按内容分成几个章节，点时间直接跳过去。', idleMeta: '这个视频没有字幕，没法分段。'},
    mindmap: {go: '生成导图', idle: () => '把内容整理成一张思维导图，可以折叠、放大、导出成图片。', idleMeta: '这个视频没有字幕，导图只能根据标题和简介画个大概。'},
    comments: {go: '总结评论区', idle: () => '读热门评论：大家怎么看、在争什么、有没有人纠错。', idleMeta: ''}
  };
  const SUGGEST = ['这个视频的核心观点是什么？', '里面有哪些具体的数据或例子？', '评论区对这个视频怎么看？'];
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  let s = core.settings({}), status = null, asrSt = null, route = '', vid = null, gen = 0;
  let data = null, dataError = null, dataLoading = null;
  let open = false, tab = 'brief', query = '', paramsOpen = false, menuOpen = false;
  let results = freshResults(), chat = [], chatJob = null, chatUsage = null;
  let host = null, rootEl = null, els = null, stopTheme = null, dark = false;
  let entryHost = null, entryRoot = null, stopEntryTheme = null, badge = null;
  let port = null, autoTimer = 0, paintQueued = false, lastLine = -1, lastChapter = -1;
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
    try { r = await fetch(url, {credentials: 'include'}); } catch (_) { throw new LoadError('network', '没连上 B 站，检查一下网络。'); }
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
      const r = await fetch(pick.url, {credentials: 'omit'});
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
  async function fetchRange(urls, from, to) {
    let last = null;
    for (const url of urls) {
      try {
        const r = await fetch(url, {headers: {Range: `bytes=${from}-${to}`}, credentials: 'omit'});
        if (r.status === 206 || r.ok) return new Uint8Array(await r.arrayBuffer());
        last = new LoadError('audio', `下载音轨失败（${r.status}）。`);
      } catch (_) { last = new LoadError('audio', '下载音轨失败，检查一下网络。'); }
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
    const stage = text => { d.asr = {state: 'running', stage: text, error: ''}; repaint(); };
    d.asrJob = (async () => {
      const st = await send({type: 'ai-asr-status'});
      if (!st?.configured) throw new LoadError('no-asr', st?.problem || '还没有设置语音识别。');
      if (!st.granted) throw new LoadError('no-asr', `还没有授权访问 ${st.host}，到设置里点「保存并授权」。`);
      const sidx = globalThis.__BILI_SIDX__;
      if (!sidx) throw new LoadError('audio', '扩展的组件没有加载完整，刷新页面再试。');
      stage('正在找音轨…');
      const pu = await api(await signed('https://api.bilibili.com/x/player/wbi/playurl', {bvid: d.bvid, cid: d.cid, fnval: 16, fnver: 0, fourk: 0}));
      const audios = Array.isArray(pu?.data?.dash?.audio) ? pu.data.dash.audio : [];
      const a = [...audios].filter(x => x?.segment_base?.index_range).sort((x, y) => (x.bandwidth || 0) - (y.bandwidth || 0))[0];
      if (!a) throw new LoadError('audio', pu?.code && pu.code !== 0 ? `拿不到音轨：${pu.message || pu.code}` : '这个视频没有单独的音轨，没法听写。');
      const urls = [a.base_url || a.baseUrl, ...(a.backup_url || a.backupUrl || [])].filter(u => /^https:\/\//.test(String(u)));
      const [, initEnd] = String(a.segment_base.initialization).split('-').map(Number), [, idxEnd] = String(a.segment_base.index_range).split('-').map(Number);
      const head = await fetchRange(urls, 0, idxEnd);
      const index = sidx.parseSidx(head.subarray(initEnd + 1), initEnd + 1);
      if (!index?.segments?.length) throw new LoadError('audio', '音轨的索引读不出来。');
      const init = head.slice(0, initEnd + 1), wav = st.format === 'gemini';
      const chunks = core.asrChunks(index.segments, {seconds: st.chunk || 600});
      const lines = [];
      let next = 0, done = 0, failed = null;
      stage(`正在听写 0/${chunks.length}…`);
      const lane = async () => {
        while (next < chunks.length && !failed) {
          const c = chunks[next++];
          const body = await fetchRange(urls, c.byteStart, c.byteEnd);
          let file = new Uint8Array(init.length + body.length); file.set(init); file.set(body, init.length);
          let mime = 'audio/mp4';
          if (wav) { file = await toWav(file); mime = 'audio/wav'; }
          const msg = {type: 'ai-asr-chunk', mime, offset: c.startTime, duration: c.endTime - c.startTime, title: d.meta.title};
          let r = await send({...msg, b64: core.toBase64(file)});
          if (!r?.ok && r?.code === 'format' && !wav) r = await send({...msg, mime: 'audio/wav', b64: core.toBase64(await toWav(file))});
          if (!r?.ok) throw new LoadError(r?.code || 'asr', r?.error || '语音识别失败了。');
          lines.push(...r.lines);
          stage(`正在听写 ${++done}/${chunks.length}…`);
        }
      };
      try { await Promise.all(Array.from({length: Math.min(3, chunks.length)}, lane)); }
      catch (e) { failed = e; throw e; }
      const sorted = core.subtitleLines(lines);
      if (!sorted.length) throw new LoadError('asr', '没听出内容，这个视频可能只有音乐。');
      const packed = core.packLines(sorted);
      useAsr(d, packed, st.model);
      send({type: 'ai-asr-put', bvid: d.bvid, cid: d.cid, lines: packed, model: st.model});
    })().catch(e => {
      d.asr = {state: 'error', stage: '', error: e?.message || '语音识别失败了。'};
      throw e;
    }).finally(() => { d.asrJob = null; repaint(); });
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
  const CSS = `
:host{all:initial}
:host([hidden]){display:none!important}
${ui.scoped('.root')}
*{box-sizing:border-box;margin:0}
.root{font:13px/1.65 var(--btr-font);color:var(--btr-text1);-webkit-font-smoothing:antialiased}
.panel{position:fixed;z-index:1000;top:76px;right:16px;width:400px;max-width:calc(100vw - 24px);height:min(700px,calc(100vh - 96px));display:flex;flex-direction:column;
  background:var(--btr-bg);border:1px solid var(--btr-line);border-radius:14px;box-shadow:var(--btr-shadow);overflow:hidden}
header{display:flex;align-items:center;gap:4px;padding:10px 8px 6px 14px;flex:none}
header b{font-size:14px;font-weight:600;white-space:nowrap;margin-right:4px}
.model{flex:1;min-width:0;padding:2px 6px;border:0;border-radius:6px;background:none;font-size:12px;color:var(--btr-text3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
.model:hover{background:var(--btr-soft);color:var(--btr-text2)}
button{font:inherit;color:inherit;cursor:pointer}
button:focus-visible,textarea:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--btr-brand-ring);outline-offset:1px}
.icon{flex:none;width:28px;height:28px;display:grid;place-items:center;border:0;border-radius:8px;background:transparent;color:var(--btr-text2);transition:background-color var(--btr-fast) ease,color var(--btr-fast) ease}
.icon:hover,.icon[aria-expanded=true]{background:var(--btr-soft);color:var(--btr-text1)}
.icon svg{width:16px;height:16px;display:block}
.params{flex:none;display:grid;grid-template-columns:auto 1fr;gap:8px 12px;align-items:center;margin:2px 12px 8px;padding:10px 12px;border-radius:12px;background:var(--btr-bg2);font-size:12px}
.params>span{color:var(--btr-text2);white-space:nowrap}
.params select{height:28px;min-width:0;max-width:100%;padding:0 8px;border:1px solid var(--btr-line);border-radius:8px;background:var(--btr-bg);color:var(--btr-text1);font:inherit}
.params small{grid-column:1/-1;color:var(--btr-text3);line-height:1.5}
.params label{display:inline-flex;align-items:center;gap:6px;color:var(--btr-text1)}
.seg{display:inline-flex;flex-wrap:wrap;gap:2px;padding:2px;border-radius:9px;background:var(--btr-soft)}
.seg button{border:0;padding:3px 9px;border-radius:7px;background:transparent;color:var(--btr-text2);font-size:12px;white-space:nowrap}
.seg button[aria-pressed=true]{background:var(--btr-bg);color:var(--btr-brand-text);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08)}
.tabs{display:flex;padding:0 6px;border-bottom:1px solid var(--btr-line);flex:none}
.tabs button{flex:1 1 auto;position:relative;padding:7px 2px 9px;border:0;background:none;color:var(--btr-text2);white-space:nowrap;transition:color var(--btr-fast) ease}
.tabs button:hover{color:var(--btr-text1)}
.tabs button[aria-selected=true]{color:var(--btr-brand-text);font-weight:600}
.tabs button[aria-selected=true]::after{content:"";position:absolute;left:22%;right:22%;bottom:-1px;height:2px;border-radius:2px;background:var(--btr-brand)}
.tabs button[data-busy]::before{content:"";position:absolute;top:6px;right:calc(50% - 18px);width:5px;height:5px;border-radius:50%;background:var(--btr-brand);animation:pulse 1.1s ease-in-out infinite}
.notice{flex:none;margin:10px 12px 0;padding:7px 10px;border-radius:10px;background:var(--btr-warn-bg);color:var(--btr-warn-fg);font-size:12px;line-height:1.55}
.notice button{border:0;padding:0;background:none;color:inherit;font-weight:600;text-decoration:underline;text-underline-offset:2px}
.body{flex:1;min-height:0;overflow:auto;padding:12px 14px 14px;overscroll-behavior:contain;scrollbar-width:thin}
.foot{flex:none;position:relative;display:flex;align-items:center;gap:6px;padding:7px 10px 7px 14px;border-top:1px solid var(--btr-line);font-size:12px;color:var(--btr-text3);min-height:40px}
.foot .meta{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.btn{flex:none;padding:4px 11px;border-radius:999px;border:1px solid var(--btr-line);background:transparent;font-size:12px;color:var(--btr-text2);white-space:nowrap;transition:border-color var(--btr-fast) ease,color var(--btr-fast) ease,background-color var(--btr-fast) ease}
.btn:hover,.btn[aria-expanded=true]{border-color:var(--btr-brand);color:var(--btr-brand-text)}
.btn.primary{background:var(--btr-brand-fill);border-color:var(--btr-brand-fill);color:var(--btr-on-brand);font-size:13px;font-weight:600;padding:6px 16px}
.btn.primary:hover{background:var(--btr-brand-fill-hover);border-color:var(--btr-brand-fill-hover);color:var(--btr-on-brand)}
.btn:disabled{opacity:.5;cursor:default}
.menu{position:absolute;right:10px;bottom:calc(100% + 6px);z-index:3;min-width:188px;padding:5px;border:1px solid var(--btr-line);border-radius:12px;background:var(--btr-bg);box-shadow:var(--btr-shadow)}
.menu button{display:flex;justify-content:space-between;gap:16px;width:100%;padding:7px 10px;border:0;border-radius:8px;background:none;color:var(--btr-text1);font-size:12.5px;text-align:left}
.menu button:hover{background:var(--btr-soft)}
.menu button small{color:var(--btr-text3)}
.menu hr{border:0;border-top:1px solid var(--btr-line);margin:4px 6px}
.empty{display:flex;flex-direction:column;align-items:flex-start;gap:10px;padding:6px 0}
.empty p{color:var(--btr-text2)}
.empty small{color:var(--btr-text3);font-size:12px;line-height:1.55}
.row{display:flex;gap:8px;flex-wrap:wrap}
.err{color:var(--btr-danger)}
.stage{display:flex;align-items:center;gap:8px;color:var(--btr-text3);font-size:12px;padding:2px 0 8px}
.dots{display:inline-flex;gap:3px}.dots i{width:4px;height:4px;border-radius:50%;background:var(--btr-brand);animation:pulse 1.1s ease-in-out infinite}.dots i:nth-child(2){animation-delay:.15s}.dots i:nth-child(3){animation-delay:.3s}
@keyframes pulse{0%,80%,100%{opacity:.25}40%{opacity:1}}
.rich>*+*{margin-top:6px}
.rich .h{font-weight:600;font-size:13px;margin-top:12px}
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
.chaps{display:flex;flex-direction:column;gap:2px;margin:0 -6px}
.chap{display:flex;gap:10px;align-items:baseline;width:100%;padding:7px 6px;border:0;border-radius:10px;background:transparent;text-align:left;transition:background-color var(--btr-fast) ease}
.chap:hover{background:var(--btr-soft)}
.chap[aria-current=true]{background:var(--btr-brand-soft)}
.chap .ts{flex:none;min-width:3.4em;text-align:center}
.chap b{display:block;font-weight:600}
.chap small{display:block;color:var(--btr-text2);font-size:12px;line-height:1.5}
.sub{font-size:12px;font-weight:600;color:var(--btr-text3);margin:14px 0 4px}
.map{margin:0 -14px;padding:0 6px;overflow:auto;scrollbar-width:thin}
.map svg{display:block;max-width:none}
.map [data-t]:hover text,.zoom [data-t]:hover text{text-decoration:underline}
.maptools{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}
.zoom{position:fixed;inset:0;z-index:2;display:flex;flex-direction:column;background:color-mix(in srgb,var(--btr-bg) 96%,transparent);backdrop-filter:blur(6px)}
.zoom header{padding:12px 16px;border-bottom:1px solid var(--btr-line)}
.zoom header b{flex:1}
.zoom .canvas{flex:1;overflow:auto;padding:24px;display:flex}
.zoom .canvas svg{margin:auto;flex:none}
.chat{display:flex;flex-direction:column;gap:10px}
.msg.user{align-self:flex-end;max-width:86%;padding:6px 11px;border-radius:12px 12px 3px 12px;background:var(--btr-brand-soft);white-space:pre-wrap;word-break:break-word}
.msg.bot{align-self:stretch}
.sugs{display:flex;flex-direction:column;align-items:flex-start;gap:6px;margin-top:10px}
.sugs .btn{font-size:12px;text-align:left;white-space:normal}
.ask{flex:none;display:flex;gap:8px;align-items:flex-end;padding:8px 10px;border-top:1px solid var(--btr-line)}
.ask textarea{flex:1;min-width:0;resize:none;height:34px;max-height:96px;padding:6px 10px;border:1px solid var(--btr-line);border-radius:10px;background:var(--btr-bg2);color:var(--btr-text1);font:inherit;line-height:1.5}
.ask textarea::placeholder,.tools input::placeholder{color:var(--btr-text3)}
.tools{flex:none;display:flex;gap:6px;align-items:center;padding:10px 12px 0;flex-wrap:wrap}
.tools input,.tools select{min-width:0;height:28px;padding:0 9px;border:1px solid var(--btr-line);border-radius:8px;background:var(--btr-bg2);color:var(--btr-text1);font:inherit;font-size:12px}
.tools input{flex:1 1 120px}
.lines{margin:0 -6px}
.line{display:flex;gap:10px;align-items:baseline;width:100%;padding:3px 6px;border:0;border-radius:8px;background:transparent;text-align:left;content-visibility:auto;contain-intrinsic-size:auto 26px}
.line:hover{background:var(--btr-soft)}
.line[aria-current=true]{background:var(--btr-brand-soft)}
.line .t{flex:none;width:3.6em;color:var(--btr-text3);font-size:12px;font-variant-numeric:tabular-nums;text-align:right}
.line span:last-child{flex:1;min-width:0;word-break:break-word}
[hidden]{display:none!important}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}`;
  const ENTRY_CSS = `
:host{all:initial;display:inline-flex;align-items:center;margin-right:16px;vertical-align:middle}
:host(.floating){position:fixed;right:22px;top:50%;z-index:1000;margin:0}
${ui.scoped('.root')}
.root{display:inline-flex;font:13px/1 var(--btr-font)}
button{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px 0 10px;border:1px solid var(--btr-line);border-radius:999px;background:var(--btr-bg);color:var(--btr-text2);font:inherit;cursor:pointer;white-space:nowrap;
  transition:border-color var(--btr-fast) ease,color var(--btr-fast) ease,background-color var(--btr-fast) ease}
button:hover,button[aria-expanded=true]{border-color:var(--btr-brand);color:var(--btr-brand-text)}
button:focus-visible{outline:2px solid var(--btr-brand-ring);outline-offset:2px}
svg{width:15px;height:15px;color:var(--btr-brand)}
em{font-style:normal;font-size:12px;padding:2px 7px;border-radius:999px;background:var(--btr-soft);color:var(--btr-text1)}
em.full{background:color-mix(in srgb,var(--btr-ok) 16%,transparent);color:var(--btr-ok)}em.partial{background:var(--btr-brand-soft);color:var(--btr-brand-text)}em.skip{background:var(--btr-soft2);color:var(--btr-text2)}
em[hidden]{display:none}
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
    close: 'M6 6l12 12|M18 6L6 18'
  };
  function inline(parent, text) {
    for (const k of core.tokenize(text, data?.meta.duration || 0)) {
      if (k.type === 'time') { const b = h('button', 'ts', k.text); b.type = 'button'; b.dataset.t = String(k.t); b.title = `跳到 ${core.fmtTime(k.t)}`; parent.append(b); }
      else if (k.type === 'bold') parent.append(h('b', null, k.text));
      else parent.append(k.text);
    }
    return parent;
  }
  /** A model reply as nodes: labelled rows, bullets, numbered lines, clickable times. Text only, no innerHTML. */
  function rich(text) {
    const box = h('div', 'rich');
    for (const b of core.parseBlocks(text)) {
      if (b.type === 'h') box.append(h('div', 'h', b.text));
      else if (b.type === 'li') { const r = h('div', 'li'); r.append(inline(h('span'), b.text)); box.append(r); }
      else if (b.type === 'ol') { const r = h('div', 'ol'); r.append(h('span', 'n', String(b.n)), inline(h('span'), b.text)); box.append(r); }
      else if (b.type === 'kv') {
        const r = h('div', b.text ? 'kv' : 'kv head'); r.append(h('span', 'k', b.key));
        if (b.key === '结论') {
          // The verdict word gets its colour; anything the model added after it stays as plain text.
          const found = Object.entries(core.VERDICTS).find(([, label]) => b.text.includes(label));
          const v = h('span', 'v');
          if (found) { v.append(h('span', `chip ${found[0]}`, found[1])); const rest = b.text.replace(found[1], '').replace(/^[\s，,。:：]+/, ''); if (rest) v.append(' ', rest); }
          else v.append(h('span', 'chip', b.text));
          r.append(v);
        } else if (b.text) r.append(inline(h('span', 'v'), b.text));
        box.append(r);
      }
      else box.append(inline(h('p'), b.text));
    }
    return box;
  }
  function chapterList(chapters, cls = 'chaps') {
    const list = h('div', cls);
    for (const c of chapters) {
      const b = h('button', 'chap'); b.type = 'button'; b.dataset.t = String(c.t);
      const txt = h('span'); txt.append(h('b', null, c.title)); if (c.note) txt.append(h('small', null, c.note));
      b.append(h('span', 'ts', core.fmtTime(c.t)), txt); list.append(b);
    }
    return list;
  }
  /** Our own escaped SVG string (core.mindmapSvg) as nodes. */
  function svgNode(markup) {
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
    const svg = doc.documentElement;
    return svg?.nodeName === 'svg' ? document.importNode(svg, true) : h('p', 'err', '导图画不出来。');
  }
  const stages = () => { const d = h('span', 'dots'); d.append(h('i'), h('i'), h('i')); return d; };
  const stageRow = text => { const st = h('div', 'stage'); st.append(stages(), text); return st; };
  const num = n => Number(n || 0).toLocaleString('en-US');
  const spend = sec => (sec < 90 ? `${Math.round(sec)} 秒` : sec < 3600 ? `${Math.round(sec / 60)} 分钟` : `${Math.floor(sec / 3600)} 小时 ${Math.round(sec % 3600 / 60)} 分钟`);
  const when = at => { const d = Date.now() - at; return d < 90000 ? '刚刚' : d < 3600000 ? `${Math.round(d / 60000)} 分钟前` : d < 86400000 ? `${Math.round(d / 3600000)} 小时前` : `${Math.round(d / 86400000)} 天前`; };
  function usageText(r) {
    const bits = [];
    if (r.usage && (r.usage.input || r.usage.output)) bits.push(`${r.usage.estimated ? '估算 ' : '约 '}${num(r.usage.input + r.usage.output)} tokens`);
    if (r.model) bits.push(r.model);
    if (r.cached && r.at) bits.push(`${when(r.at)}生成`);
    else if (r.ms) bits.push(`${(r.ms / 1000).toFixed(1)} 秒`);
    return bits.join(' · ');
  }
  async function copy(text, b) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
      try { const ta = h('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0'; rootEl.append(ta); ta.select(); ok = document.execCommand('copy'); ta.remove(); } catch (_) { ok = false; }
    }
    if (b) { const old = b.dataset.label || b.textContent; b.dataset.label = old; b.textContent = ok ? '已复制' : '复制失败'; setTimeout(() => { if (b.isConnected) b.textContent = old; }, 1400); }
  }
  function download(name, content, type) {
    try {
      const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], {type}));
      const a = h('a'); a.href = url; a.download = name; rootEl.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (_) {}
  }

  /* ---------- panel ---------- */
  function ensurePanel() {
    if (host?.isConnected) return;
    host?.remove(); stopTheme?.();
    host = document.createElement('div'); host.id = 'btr-ai'; host.dataset.btrFlowOwned = '';
    const sh = host.attachShadow({mode: 'open'}), st = document.createElement('style'); st.textContent = CSS;
    rootEl = h('div', 'root');
    const panel = h('section', 'panel'); panel.setAttribute('role', 'complementary'); panel.setAttribute('aria-label', 'AI 助手'); panel.tabIndex = -1;
    const head = h('header'), model = h('button', 'model'); model.type = 'button'; model.dataset.act = 'params'; model.title = '换模型、调思考和详细程度';
    const tune = h('button', 'icon'); tune.type = 'button'; tune.dataset.act = 'params'; tune.title = '参数：模型、思考、详细程度、上下文'; tune.setAttribute('aria-label', '参数'); tune.append(icon(ICON.sliders));
    const gear = h('button', 'icon'); gear.type = 'button'; gear.dataset.act = 'settings'; gear.title = 'AI 助手设置'; gear.setAttribute('aria-label', 'AI 助手设置'); gear.append(icon(ICON.gear));
    const x = h('button', 'icon'); x.type = 'button'; x.title = '收起（Esc）'; x.setAttribute('aria-label', '收起'); x.append(icon(ICON.close));
    head.append(h('b', null, 'AI 助手'), model, tune, gear, x);
    const params = h('div', 'params'); params.hidden = true;
    const tabs = h('nav', 'tabs'); tabs.setAttribute('role', 'tablist');
    for (const t of core.TABS) { const b = h('button', null, core.TAB_LABEL[t]); b.type = 'button'; b.dataset.tab = t; b.setAttribute('role', 'tab'); tabs.append(b); }
    const notice = h('div', 'notice'), tools = h('div', 'tools'), body = h('div', 'body'), ask = h('form', 'ask'), foot = h('div', 'foot');
    body.setAttribute('role', 'tabpanel');
    const input = h('textarea'); input.rows = 1; input.placeholder = '问问这个视频…（Enter 发送）'; input.setAttribute('aria-label', '向 AI 提问');
    const sendBtn = h('button', 'btn primary', '发送'); sendBtn.type = 'submit';
    ask.append(input, sendBtn);
    panel.append(head, params, tabs, notice, tools, body, ask, foot); rootEl.append(panel); sh.append(st, rootEl);
    document.documentElement.append(host);
    els = {panel, model, tune, params, tabs, notice, tools, body, ask, input, sendBtn, foot};
    stopTheme = ui.onTheme(d => { dark = d; rootEl.classList.toggle('dark', d); if (open && tab === 'mindmap') repaint(); });

    x.addEventListener('click', () => closePanel());
    tabs.addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) setTab(b.dataset.tab); });
    // Keys typed in the panel must not reach the player's shortcuts (space, arrows, f, m…).
    for (const type of ['keydown', 'keyup', 'keypress']) sh.addEventListener(type, e => {
      if (type === 'keydown' && e.key === 'Escape') { e.preventDefault(); if (zoomEl) closeZoom(); else if (menuOpen) { menuOpen = false; paint(); } else closePanel(); }
      e.stopPropagation();
    });
    rootEl.addEventListener('click', e => {
      const tg = e.target.closest('[data-toggle]');
      if (tg) { const id = tg.getAttribute('data-toggle'); if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id); paint(); if (zoomEl) openZoom(); return; }
      const t = e.target.closest('[data-t]');
      if (t) { seek(Number(t.getAttribute('data-t'))); return; }
      const a = e.target.closest('[data-act]');
      if (a) { act(a.dataset.act, a); return; }
      if (menuOpen && !e.target.closest('.menu')) { menuOpen = false; paint(); }
    });
    params.addEventListener('change', e => { const n = e.target; if (n.dataset.key) setPref(n.dataset.key, n.type === 'checkbox' ? n.checked : n.dataset.num ? Number(n.value) : n.value); });
    ask.addEventListener('submit', e => { e.preventDefault(); if (chatJob) stopChat(); else askNow(input.value); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!chatJob) askNow(input.value); } });
    input.addEventListener('input', () => { input.style.height = '34px'; input.style.height = `${Math.min(96, input.scrollHeight + 2)}px`; });
  }
  function place() {
    if (!els) return;
    // Sit over the page's right column when there is one, so the video itself stays uncovered.
    const col = document.querySelector('.right-container'), r = col?.getBoundingClientRect();
    const p = els.panel.style;
    if (r && r.width >= 300 && r.left > 400 && r.left + 340 <= innerWidth) { p.left = `${Math.round(r.left)}px`; p.right = 'auto'; p.width = `${Math.round(Math.min(Math.max(r.width, 380), innerWidth - r.left - 8))}px`; }
    else { p.left = ''; p.right = ''; p.width = ''; }
    // The quick panel's floating button (and its first-run tip) sit above everything at the right edge:
    // end the panel above them so the footer buttons stay reachable.
    p.height = '';
    const box = els.panel.getBoundingClientRect();
    let limit = box.bottom;
    for (const n of document.getElementById('btr-quick')?.shadowRoot?.querySelectorAll('.fab,.tip') || []) {
      const f = n.getBoundingClientRect();
      if (f.width && f.right > box.left && f.left < box.right && f.top < limit && f.bottom > box.top) limit = f.top - 10;
    }
    if (limit < box.bottom && limit - box.top >= 380) p.height = `${Math.round(limit - box.top)}px`;
  }
  function openPanel(want) {
    if (!vid) return false;
    ensurePanel();
    if (core.TABS.includes(want)) tab = want;
    else if (want === 'verdict' || want === 'summary') tab = 'brief';
    else if (!open) tab = results[tab]?.state !== 'idle' || tab === 'ask' || tab === 'transcript' ? tab : s.aiDefaultTab;
    const was = open;
    open = true; host.hidden = false; place();
    entryRoot?.querySelector('button')?.setAttribute('aria-expanded', 'true');
    if (!was) ui.animate(els.panel, [{opacity: 0, transform: 'translateY(-6px)'}, {opacity: 1, transform: 'none'}], {duration: ui.MOTION.mid});
    paint();
    refreshStatus().then(() => { if (open) { paint(); oneClick(tab); } });
    ensureData().then(() => { if (open) paint(); }, () => { if (open) paint(); });
    return true;
  }
  function closePanel() {
    if (!open) return;
    open = false; menuOpen = false; closeZoom();
    if (host) host.hidden = true;
    entryRoot?.querySelector('button')?.setAttribute('aria-expanded', 'false');
  }
  /** One click: a result tab with nothing yet starts as soon as it is shown. */
  function oneClick(kind) {
    if (!s.aiOneClick || !core.RESULT_KINDS.includes(kind) || results[kind].state !== 'idle' || !usable()) return;
    if (kind === 'outline' && data && !data.lines.length && !(asrUsable() && s.aiAsrAuto)) return;
    run(kind, false);
  }
  function setTab(t) {
    if (!core.TABS.includes(t)) return;
    menuOpen = false;
    if (t !== tab) { tab = t; query = ''; lastLine = lastChapter = -1; paint(); if (t === 'ask') els.input.focus({preventScroll: true}); }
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
    if (asrSt?.configured) {
      const l = h('label'), c = h('input'); c.type = 'checkbox'; c.dataset.key = 'aiAsrAuto'; c.checked = s.aiAsrAuto;
      l.append(c, `没有字幕时自动用 ${asrSt.providerName} 听写`); p.append(h('span', null, '听写'), l);
    }
    p.append(h('small', null, '「不思考」最快，适合总结；难的追问可以调高。上下文是每次最多送多少字幕，超过就分段读。改完点「重新生成」生效。'));
  }

  const settingsButton = (label, hash) => btn(label, 'settings', 'btn primary', hash ? {hash} : undefined);
  /** What stands between the user and a model call, as an "empty state" node; null when ready. */
  function gate() {
    const box = h('div', 'empty');
    if (!status) { box.append(h('p', null, '正在检查设置…')); return box; }
    if (status.gone) { box.append(h('p', 'err', GONE)); return box; }
    if (!status.enabled) { box.append(h('p', null, 'AI 助手还没有开启。打开后选一家模型、粘贴你自己的 API Key 就能用。'), settingsButton('去开启')); return box; }
    if (!status.configured) { box.append(h('p', null, status.problem || '还没有配置模型。'), h('small', null, '选一家（比如 DeepSeek）、粘贴 Key 就能用，内容只会发给你选的那一家。'), settingsButton('去设置')); return box; }
    if (!status.granted) { box.append(h('p', null, `还没有授权扩展访问 ${status.host}。`), h('small', null, '浏览器要你点一下同意，扩展才能把请求发到这个地址。'), settingsButton('去授权')); return box; }
    return null;
  }
  function loadState() {
    const box = h('div', 'empty');
    if (dataError) { box.append(h('p', 'err', dataError.message || '读取视频信息时出错了。'), btn('重试', 'reload')); return box; }
    if (!data) { box.append(stageRow('正在读取视频信息和字幕…')); return box; }
    return null;
  }
  // Who receives the request, in the user's words: the vendor's name, or the host of a custom endpoint.
  const dest = () => (status.provider === 'custom' ? status.host : status.providerName);
  const noSubText = () => (data?.needLogin ? '这个视频的字幕要登录 B 站才能拿到。' : '这个视频没有字幕。');

  function paint() {
    if (!open || !els) return;
    paintQueued = false;
    const {model, tabs, notice, tools, body, ask, foot} = els;
    model.textContent = status?.configured ? `${status.providerName} · ${status.model}` : '';
    for (const b of tabs.children) {
      const t = b.dataset.tab, on = t === tab, busy = results[t] && ['loading', 'streaming'].includes(results[t].state);
      b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; b.toggleAttribute('data-busy', !!busy && !on);
    }
    paintParams();
    const keepScroll = body.dataset.tab === tab ? body.scrollTop : 0, keepX = body.querySelector('.map')?.scrollLeft || 0, atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    body.dataset.tab = tab;
    body.replaceChildren(); foot.replaceChildren(); tools.replaceChildren(); notice.replaceChildren();
    notice.hidden = true; tools.hidden = true; ask.hidden = true; foot.hidden = true;
    if (tab === 'transcript') paintTranscript();
    else if (tab === 'ask') paintAsk();
    else paintResult(tab);
    if (menuOpen) foot.append(exportMenu());
    const streaming = tab === 'ask' ? !!chatJob : results[tab]?.state === 'streaming';
    body.scrollTop = streaming && atEnd && tab !== 'mindmap' ? body.scrollHeight : keepScroll;
    const map = body.querySelector('.map'); if (map) map.scrollLeft = keepX;
    lastLine = lastChapter = -1; follow();
  }
  const repaint = () => { if (open && !paintQueued) { paintQueued = true; requestAnimationFrame(paint); } };

  function noticeText(text, action) {
    const {notice} = els;
    notice.hidden = false; notice.replaceChildren(text);
    if (action) notice.append(' ', action);
  }
  /** The banner for a video without subtitles: offer speech recognition where it can help. */
  function metaNotice() {
    const a = data?.asr;
    if (a?.state === 'error') { noticeText(`语音识别没成功：${a.error}`, btn('重试听写', 'asr')); return; }
    if (asrUsable()) { noticeText(`${noSubText()}下面的内容只基于标题和简介。`, btn(`用 ${asrSt.providerName} 听写音轨`, 'asr')); return; }
    noticeText(`${noSubText()}下面的内容只基于标题和简介。`, btn('设置语音识别', 'settings', 'btn', {hash: 'asr'}));
  }
  function paintResult(kind) {
    const {body, foot} = els, r = results[kind], info = KIND_INFO[kind];
    const blocked = gate() || loadState();
    if (r.state === 'idle' || r.state === 'loading' && blocked) {
      if (blocked) { body.append(blocked); return; }
      const hasSub = data.lines.length > 0, box = h('div', 'empty');
      if (kind === 'comments') {
        box.append(h('p', null, info.idle()), btn(info.go, 'run', 'btn primary'));
        box.append(h('small', null, `会读最多 60 条热门评论（不含用户名），连同标题发给 ${dest()}。${loggedIn() ? '' : '没登录 B 站时只能读到 3 条。'}`));
        body.append(box); return;
      }
      if (!hasSub) metaNotice(kind);
      box.append(h('p', null, hasSub ? info.idle(spend(data.meta.duration)) : info.idleMeta));
      if (kind !== 'outline' || hasSub) {
        box.append(btn(info.go, 'run', 'btn primary'));
        box.append(h('small', null, hasSub
          ? `会把标题、简介和${data.sub?.asr ? '听写的' : ''}字幕（约 ${num(data.tokens)} tokens${data.tokens > s.aiBudget ? '，视频很长，会分几段同时读' : ''}）发给 ${dest()}。`
          : `会把标题、简介和标签发给 ${dest()}。`));
      } else if (asrUsable()) box.append(btn(`先用 ${asrSt.providerName} 听写，再分段`, 'asr', 'btn primary'));
      body.append(box);
      if (kind === 'outline' && data.meta.chapters.length) { body.append(h('div', 'sub', 'UP 主自己分的章节')); body.append(chapterList(data.meta.chapters)); }
      return;
    }
    if (r.basis === 'meta') metaNotice(kind);
    if (kind === 'comments' && data?.comments) {
      const c = data.comments;
      noticeText(`读了 ${c.list.length} 条热门评论${c.total > c.list.length ? `（共 ${num(c.total)} 条）` : ''}。${c.limited ? '没登录 B 站时只给 3 条，登录后能读更多。' : ''}`);
      els.notice.style.cssText = c.limited ? '' : 'background:var(--btr-bg2);color:var(--btr-text2)';
    } else els.notice.style.cssText = '';
    if (r.state === 'error') {
      const box = h('div', 'empty'); box.append(h('p', 'err', r.error || '出错了。'));
      const row = h('div', 'row'); row.append(btn('重试', 'run'));
      if (['no-permission', 'no-config', 'disabled'].includes(r.code) || r.status === 401) row.append(btn('去设置', 'settings'));
      box.append(row); body.append(box);
      return;
    }
    const live = r.state === 'loading' || r.state === 'streaming';
    const stageText = r.stage || (data?.asr?.state === 'running' ? data.asr.stage : '');
    if (live && (stageText || !r.text)) body.append(stageRow(stageText || '正在请求…'));
    if (r.text) {
      if (kind === 'outline') { const chapters = core.parseOutline(r.text, data?.meta.duration || 0); body.append(chapters.length ? chapterList(chapters) : rich(r.text)); }
      else if (kind === 'mindmap') paintMindmap(r, live);
      else body.append(rich(r.text));
      if (r.truncated) body.append(h('p', 'err', '输出被模型的长度上限截断了，可能不完整。'));
    }
    foot.hidden = false;
    foot.append(h('span', 'meta', live ? '' : usageText(r)));
    if (live) foot.append(btn('停止', 'stop'));
    else {
      foot.append(btn('复制', 'copy'));
      const ex = btn('导出', 'menu'); ex.setAttribute('aria-expanded', String(menuOpen)); ex.setAttribute('aria-haspopup', 'menu'); foot.append(ex);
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
    if (!layout) { if (!live) els.body.append(rich(r.text)); return; }
    if (!live) {
      const bar = h('div', 'maptools');
      bar.append(btn('放大查看', 'zoom'), btn('全部展开', 'expand-all'), btn('只看一级', 'collapse-all'));
      els.body.append(bar);
    }
    const box = h('div', 'map'), svg = svgNode(core.mindmapSvg(layout, {dark, interactive: true, pad: 12}));
    // A map a little wider than the panel is shrunk to fit; a much wider one keeps its size and scrolls sideways.
    const room = els.body.clientWidth + 12, need = layout.width + 24;
    if (need > room && room / need >= 0.7) { svg.setAttribute('width', String(room)); svg.setAttribute('height', String(Math.round((layout.height + 24) * room / need))); }
    box.append(svg);
    els.body.append(box);
  }
  function openZoom() {
    const r = results.mindmap, layout = r.text ? mindmapLayout(r) : null;
    if (!layout || !rootEl) return;
    closeZoom();
    zoomEl = h('div', 'zoom'); zoomEl.setAttribute('role', 'dialog'); zoomEl.setAttribute('aria-label', '思维导图');
    const head = h('header'), x = h('button', 'icon'); x.type = 'button'; x.dataset.act = 'unzoom'; x.setAttribute('aria-label', '关闭'); x.append(icon(ICON.close));
    head.append(h('b', null, data?.meta.title || '思维导图'), btn('下载 PNG', 'png'), btn('下载 SVG', 'svg'), x);
    const canvas = h('div', 'canvas'); canvas.append(svgNode(core.mindmapSvg(layout, {dark, interactive: true})));
    zoomEl.append(head, canvas); rootEl.append(zoomEl);
    x.focus({preventScroll: true}); // Esc closes it from here
    ui.animate(zoomEl, [{opacity: 0}, {opacity: 1}], {duration: ui.MOTION.fast});
  }
  function closeZoom() { if (!zoomEl) return; zoomEl.remove(); zoomEl = null; els?.body.querySelector('.maptools button')?.focus({preventScroll: true}); }

  function paintAsk() {
    const {body, ask, foot, input, sendBtn} = els;
    const blocked = gate() || loadState();
    if (blocked) { body.append(blocked); return; }
    if (!data.lines.length) metaNotice('ask');
    ask.hidden = false;
    sendBtn.textContent = chatJob ? '停止' : '发送';
    input.disabled = false;
    if (!chat.length) {
      const box = h('div', 'empty');
      box.append(h('p', null, data.lines.length ? '围绕这个视频的字幕提问，回答里的时间点可以直接点。问到评论区时会先读热门评论。' : '没有字幕，只能就标题和简介回答。'));
      const sugs = h('div', 'sugs');
      for (const q of SUGGEST) sugs.append(btn(q, 'suggest', 'btn', {q}));
      if (data.lines.length) box.append(sugs);
      body.append(box);
      return;
    }
    const list = h('div', 'chat');
    for (const m of chat) {
      if (m.role === 'user') { list.append(h('div', 'msg user', m.content)); continue; }
      const b = h('div', 'msg bot');
      if (m.pending && (m.stage || !m.content)) b.append(stageRow(m.stage || '正在请求…'));
      if (m.content) b.append(rich(m.content));
      if (m.error) b.append(h('p', 'err', m.error));
      list.append(b);
    }
    body.append(list);
    if (chatUsage && !chatJob) { foot.hidden = false; foot.append(h('span', 'meta', usageText(chatUsage)), btn('清空对话', 'clear-chat')); }
  }
  function paintTranscript() {
    const {body, tools, foot} = els;
    const blocked = loadState();
    if (blocked) { body.append(blocked); return; }
    if (!data.lines.length) {
      const box = h('div', 'empty'), a = data.asr;
      if (a.state === 'running') box.append(stageRow(a.stage || '正在听写…'), h('small', null, '音轨按几分钟一段切开，几段同时识别。一小时的视频通常一两分钟内听完。'));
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
      const list = h('div', 'lines');
      for (const l of data.lines) {
        const b = h('button', 'line'); b.type = 'button'; b.dataset.t = String(l.from);
        b.append(h('span', 't', core.fmtTime(l.from)), h('span', null, l.text)); list.append(b);
      }
      body.append(list);
      const count = h('span', 'meta');
      const filter = () => {
        const k = query.trim().toLowerCase(); let n = 0;
        for (let i = 0; i < list.children.length; i++) { const hit = !k || data.lines[i].text.toLowerCase().includes(k); list.children[i].hidden = !hit; if (hit) n++; }
        count.textContent = k ? `找到 ${n} 句` : `${data.sub?.label || '字幕'} · ${data.lines.length} 句`;
      };
      q.addEventListener('input', () => { query = q.value; filter(); });
      filter();
      foot.hidden = false; foot.append(count, btn('复制字幕', 'copy-transcript'));
      if (data.sub?.asr) noticeText('这是语音识别出来的字幕，会有错别字和同音字。');
      else if (data.sub?.ai) noticeText('这是 B 站自动生成的字幕，会有错别字。');
    }
    if (!foot.children.length) foot.append(h('span', 'meta', ''));
    foot.hidden = false;
    const ex = btn('导出', 'menu'); ex.setAttribute('aria-expanded', String(menuOpen)); foot.append(ex);
  }
  function exportMenu() {
    const m = h('div', 'menu'); m.setAttribute('role', 'menu');
    const item = (label, act, hint) => { const b = btn('', act, ''); b.setAttribute('role', 'menuitem'); b.append(h('span', null, label)); if (hint) b.append(h('small', null, hint)); return b; };
    m.append(item('网页笔记', 'html', '.html'), item('Markdown 笔记', 'md', '.md'), item('复制 Markdown', 'copy-notes'));
    if (results.mindmap.state === 'done' && mindmapLayout(results.mindmap)) m.append(h('hr'), item('思维导图图片', 'png', '.png'), item('思维导图矢量图', 'svg', '.svg'), item('导图大纲', 'mm-md', '.md'));
    return m;
  }
  /** Highlight the subtitle line / chapter being played. */
  function follow() {
    if (!open || !els || !data) return;
    const v = videoEl(); if (!v) return;
    const t = v.currentTime;
    if (tab === 'transcript' && data.lines.length) {
      let lo = 0, hi = data.lines.length - 1, at = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (data.lines[mid].from <= t) { at = mid; lo = mid + 1; } else hi = mid - 1; }
      if (at === lastLine) return;
      const list = els.body.querySelector('.lines'); if (!list) return;
      list.children[lastLine]?.removeAttribute('aria-current'); list.children[at]?.setAttribute('aria-current', 'true'); lastLine = at;
    } else if (tab === 'outline') {
      const rows = [...(els.body.querySelector('.chaps')?.children || [])];
      let at = -1; rows.forEach((r, i) => { if (Number(r.dataset.t) <= t) at = i; });
      if (at === lastChapter) return;
      rows[lastChapter]?.removeAttribute('aria-current'); rows[at]?.setAttribute('aria-current', 'true'); lastChapter = at;
    }
  }

  /* ---------- export ---------- */
  const doneText = k => (results[k]?.state === 'done' ? results[k].text : '');
  const today = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };
  const usedModel = () => core.RESULT_KINDS.map(k => results[k].model).find(Boolean) || '';
  const sections = () => ({brief: doneText('brief'), outline: doneText('outline'), mindmap: doneText('mindmap'), comments: doneText('comments')});
  function notes() { return core.buildNotes({meta: data.meta, bvid: data.bvid, p: data.p, sections: sections(), model: usedModel(), date: today()}); }
  function fullLayout() {
    const tree = core.parseMindmap(results.mindmap.text, data?.meta.duration || 0);
    if (!tree.text) tree.text = (data?.meta.title || '视频').slice(0, 24);
    return tree.children.length ? core.layoutMindmap(tree) : null;
  }
  function htmlNotes() {
    const layout = results.mindmap.state === 'done' ? fullLayout() : null;
    return core.buildHtmlNotes({meta: data.meta, bvid: data.bvid, p: data.p, sections: sections(), model: usedModel(), date: today(),
      svgLight: layout ? core.mindmapSvg(layout, {dark: false}) : '', svgDark: layout ? core.mindmapSvg(layout, {dark: true}) : ''});
  }
  async function exportPng() {
    const layout = fullLayout(); if (!layout) return;
    const markup = core.mindmapSvg(layout, {dark}), url = URL.createObjectURL(new Blob([markup], {type: 'image/svg+xml'}));
    try {
      const img = new Image(); img.src = url; await img.decode();
      const scale = 2, c = document.createElement('canvas'); c.width = img.width * scale; c.height = img.height * scale;
      const g = c.getContext('2d'); g.scale(scale, scale); g.drawImage(img, 0, 0);
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      if (blob) download(`${core.fileName(data.meta.title)} 思维导图.png`, blob);
    } catch (_) { /* fall back to SVG */ download(`${core.fileName(data.meta.title)} 思维导图.svg`, markup, 'image/svg+xml'); }
    finally { URL.revokeObjectURL(url); }
  }

  /* ---------- actions ---------- */
  function act(name, el) {
    const closeMenu = () => { if (menuOpen) { menuOpen = false; paint(); } };
    if (name === 'settings') send({type: 'ai-open-settings', hash: el?.dataset.hash || ''});
    else if (name === 'params') { paramsOpen = !paramsOpen; paint(); }
    else if (name === 'pref') setPref(el.dataset.key, el.dataset.value);
    else if (name === 'reload') { dataError = null; dataCache.delete(route); paint(); ensureData().then(paint, paint); }
    else if (name === 'run') run(tab, false);
    else if (name === 'regen') run(tab, true);
    else if (name === 'stop') stop(tab);
    else if (name === 'copy') copy(results[tab]?.text || '', el);
    else if (name === 'menu') { menuOpen = !menuOpen; paint(); }
    else if (name === 'asr') startAsr();
    else if (name === 'suggest') askNow(el.dataset.q);
    else if (name === 'clear-chat') { chat = []; chatUsage = null; paint(); }
    else if (name === 'zoom') openZoom();
    else if (name === 'unzoom') closeZoom();
    else if (name === 'expand-all') { collapsed = new Set(); paint(); }
    else if (name === 'collapse-all') { const l = fullLayout(); collapsed = new Set((l?.nodes || []).filter(n => n.depth === 1 && n.count).map(n => n.id)); paint(); }
    else if (!data) return;
    else if (name === 'copy-transcript') copy(`${data.meta.title}\n${core.videoUrl(data.bvid, data.p)}\n\n${core.transcriptText(data.lines)}`, el);
    else if (name === 'copy-notes') { copy(notes(), el); setTimeout(closeMenu, 900); }
    else if (name === 'md') { download(`${core.fileName(data.meta.title)}.md`, notes(), 'text/markdown;charset=utf-8'); closeMenu(); }
    else if (name === 'html') { download(`${core.fileName(data.meta.title)}.html`, htmlNotes(), 'text/html;charset=utf-8'); closeMenu(); }
    else if (name === 'svg') { const l = fullLayout(); if (l) download(`${core.fileName(data.meta.title)} 思维导图.svg`, core.mindmapSvg(l, {dark}), 'image/svg+xml'); closeMenu(); }
    else if (name === 'png') { exportPng(); closeMenu(); }
    else if (name === 'mm-md') { download(`${core.fileName(data.meta.title)} 思维导图.md`, core.mindmapMarkdown(core.parseMindmap(results.mindmap.text, data.meta.duration)), 'text/markdown;charset=utf-8'); closeMenu(); }
  }
  function resetResults() { for (const k of Object.keys(results)) { cancelJob(results[k].job); } results = freshResults(); stopChat(); chat = []; chatUsage = null; collapsed = new Set(); setBadge(null); }
  const payload = d => ({bvid: d.bvid, cid: d.cid, meta: d.meta, lan: d.sub?.lan || '', lines: core.packLines(d.lines), asr: !!d.sub?.asr});

  /** Listen to the audio track, then redo whatever was generated from the title alone. */
  async function startAsr() {
    let d; try { d = await ensureData(); } catch (_) { return; }
    if (d.lines.length) return;
    await refreshStatus();
    if (!asrUsable()) { send({type: 'ai-open-settings', hash: 'asr'}); return; }
    const mine = gen;
    try { await transcribe(d); } catch (_) { repaint(); return; }
    if (mine !== gen || d !== data) return;
    for (const k of ['brief', 'outline', 'mindmap']) if (results[k].state === 'done' && results[k].basis === 'meta' || k === tab && results[k].state === 'idle') run(k, true);
    paint();
  }

  /** Start (or restart) 速览 / 大纲 / 导图 / 评论 for the current video. */
  async function run(kind, force) {
    if (!KIND_INFO[kind]) return;
    const mine = gen, t0 = Date.now();
    cancelJob(results[kind].job);
    const r = results[kind] = {state: 'loading', text: '', stage: '', job: null};
    if (kind === 'mindmap') collapsed = new Set();
    repaint();
    const alive = () => mine === gen && results[kind] === r;
    const fail = (message, code, extra) => { if (!alive()) return; Object.assign(r, {state: 'error', error: message, code, job: null}, extra); repaint(); };
    let d;
    try { d = await ensureData(); } catch (e) { if (e?.code !== 'stale') fail(e?.message || '读取视频信息时出错了。', e?.code); return; }
    if (!alive()) return;
    if (!status) await refreshStatus();
    let comments = '';
    if (kind === 'comments') {
      r.stage = '正在读热门评论…'; repaint();
      try { comments = (await loadComments(d)).text; } catch (e) { fail(e?.message || '没读到评论。', e?.code); return; }
      if (!alive()) return;
      if (!comments) { fail('这个视频还没有评论。', 'no-comments'); return; }
      r.stage = '';
    } else if (!d.lines.length && asrUsable() && s.aiAsrAuto && d.asr.state !== 'error') {
      // No subtitles: listen to the audio first, so the result is about what is said, not just the title.
      try { await transcribe(d); } catch (_) { /* fall back to the title and description; the banner says why */ }
      if (!alive()) return;
    }
    if (kind === 'outline' && !d.lines.length) { results[kind] = {state: 'idle', text: '', stage: '', job: null}; repaint(); return; }
    if (d.comments && kind !== 'comments') comments = d.comments.text;
    r.job = startJob({...payload(d), kind, force: !!force, comments: kind === 'comments' ? comments : ''}, m => {
      if (!alive()) return;
      if (m.type === 'start') { r.model = m.model; r.basis = m.basis; }
      else if (m.type === 'stage') r.stage = m.text;
      else if (m.type === 'delta') { r.state = 'streaming'; r.stage = ''; r.text += m.text; }
      else if (m.type === 'done') {
        Object.assign(r, {state: 'done', text: m.text, usage: m.usage, cached: m.cached, at: m.at, model: m.model, basis: m.basis, truncated: m.truncated, stage: '', job: null, ms: Date.now() - t0});
        if (kind === 'brief') setBadge(core.parseVerdict(m.text).verdict);
      }
      else if (m.type === 'error') { fail(m.message, m.code); if (['no-permission', 'no-config', 'disabled', 'gone'].includes(m.code)) refreshStatus().then(repaint); return; }
      repaint();
    });
  }
  function stop(kind) {
    const r = results[kind]; if (!r?.job) return;
    cancelJob(r.job); r.job = null;
    if (r.text) Object.assign(r, {state: 'done', stage: '', usage: null, cached: false, truncated: false}); else results[kind] = {state: 'idle', text: '', stage: '', job: null};
    paint();
  }
  const ABOUT_COMMENTS = /评论|弹幕|观众|网友|大家.{0,4}(怎么|如何)?(看|说|评价)|口碑|争议|吐槽/;
  async function askNow(question) {
    const q = String(question || '').trim();
    if (!q || chatJob || !usable()) return;
    const mine = gen;
    let d; try { d = await ensureData(); } catch (_) { paint(); return; }
    if (mine !== gen) return;
    const history = chat.filter(m => m.content && !m.error && !m.pending).map(m => ({role: m.role, content: m.content}));
    const answer = {role: 'assistant', content: '', pending: true, stage: ''};
    chat.push({role: 'user', content: q}, answer);
    if (els) { els.input.value = ''; els.input.style.height = '34px'; }
    chatUsage = null;
    chatJob = 'pending';
    paint();
    if (els) els.body.scrollTop = els.body.scrollHeight;
    // A question about the audience reads the hot comments first (once per video).
    if (!d.comments && ABOUT_COMMENTS.test(q)) { answer.stage = '正在读热门评论…'; repaint(); try { await loadComments(d); } catch (_) {} answer.stage = ''; }
    if (mine !== gen) return;
    chatJob = startJob({...payload(d), kind: 'ask', question: q, history, comments: d.comments?.text || ''}, m => {
      if (mine !== gen) return;
      if (m.type === 'start') chatUsage = {model: m.model};
      else if (m.type === 'stage') answer.stage = m.text;
      else if (m.type === 'delta') { answer.stage = ''; answer.content += m.text; }
      else if (m.type === 'done') { answer.content = m.text; answer.pending = false; chatJob = null; chatUsage = {usage: m.usage, model: m.model}; }
      else if (m.type === 'error') { answer.pending = false; answer.error = m.message; chatJob = null; }
      repaint();
    });
    repaint();
  }
  function stopChat() {
    if (!chatJob) return;
    if (chatJob !== 'pending') cancelJob(chatJob);
    chatJob = null;
    const last = chat.at(-1);
    if (last?.pending) { last.pending = false; if (!last.content) chat.splice(-2, 2); }
    if (open) paint();
  }

  /* ---------- entry button next to the player toolbar ---------- */
  const hydrated = () => document.documentElement.hasAttribute('data-btr-hydrated');
  const started = Date.now();
  function setBadge(v) {
    if (!badge) return;
    badge.hidden = !v; badge.className = v || ''; badge.textContent = v ? core.VERDICTS[v] : '';
  }
  function mountEntry() {
    const want = !!vid && s.aiEnabled && s.aiButton;
    if (!want) { entryHost?.remove(); return; }
    // Never touch Vue's tree before it has hydrated (see hydration-signal.js); give up waiting after 8 s.
    if (!hydrated() && Date.now() - started < 8000) return;
    const bar = document.querySelector('.video-toolbar-right');
    if (!entryHost) {
      entryHost = document.createElement('div'); entryHost.id = 'btr-ai-entry'; entryHost.dataset.btrFlowOwned = '';
      const sh = entryHost.attachShadow({mode: 'open'}), st = document.createElement('style'); st.textContent = ENTRY_CSS;
      entryRoot = h('div', 'root');
      const b = h('button'); b.type = 'button'; b.title = 'AI 助手：速览、大纲、思维导图、评论区、追问'; b.setAttribute('aria-expanded', String(open));
      badge = h('em'); badge.hidden = true;
      b.append(icon(ICON.spark), h('span', null, 'AI 助手'), badge);
      b.addEventListener('click', () => (open ? closePanel() : openPanel()));
      // Reading the video's data costs B 站 three small requests and no tokens: start it while the pointer is on the way.
      b.addEventListener('pointerenter', () => { if (!data && !dataLoading && vid) ensureData().catch(() => {}); if (!status) refreshStatus(); });
      entryRoot.append(b); sh.append(st, entryRoot);
      stopEntryTheme?.(); stopEntryTheme = ui.onTheme(d => entryRoot.classList.toggle('dark', d));
    }
    if (bar) { if (entryHost.parentElement !== bar) { entryHost.classList.remove('floating'); bar.prepend(entryHost); } }
    else if (Date.now() - started > 5000 && entryHost.parentElement !== document.documentElement) { entryHost.classList.add('floating'); document.documentElement.append(entryHost); }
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
    cancelAll();
    data = null; dataError = null; dataLoading = null; query = ''; lastLine = lastChapter = -1; menuOpen = false; closeZoom();
    results = freshResults(); chat = []; chatJob = null; chatUsage = null; collapsed = new Set(); setBadge(null);
    if (!v) { closePanel(); mountEntry(); return; }
    mountEntry();
    if (open) { paint(); ensureData().then(() => { paint(); oneClick(tab); }, paint); }
    scheduleAuto();
  }
  function tick() {
    if (!alive()) { clearInterval(timer); return; }
    syncRoute(); mountEntry();
    if (open) { place(); follow(); }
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
        mountEntry(); scheduleAuto();
        if (open) refreshStatus().then(paint);
      } else if (area === 'local' && (ch.aiConfig || ch.aiAsrConfig) && open) refreshStatus().then(paint);
    });
    chrome.storage.sync.get(core.defaults).then(v => { s = core.settings(v); syncRoute(); mountEntry(); scheduleAuto(); }).catch(() => {});
  } catch (_) { /* extension context already gone */ }
  if (window.navigation) navigation.addEventListener('currententrychange', () => setTimeout(syncRoute, 0));
  else window.addEventListener('popstate', syncRoute);
  window.addEventListener('resize', () => { if (open) place(); });
  const timer = setInterval(tick, 1000);

  // Other BiliThrottle content scripts share this isolated world: the quick panel can open the assistant directly.
  globalThis.__BTR_AI__ = Object.freeze({open: openPanel, close: closePanel, toggle: () => (open ? (closePanel(), false) : openPanel()), isOpen: () => open});
})();
