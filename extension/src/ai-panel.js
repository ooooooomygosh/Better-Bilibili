/* BiliThrottle AI 助手 — the panel on B 站 video pages (isolated world).
 *
 * A small button next to the player's toolbar opens a panel with five tabs: 值不值得看, 总结, 大纲, 追问, 字幕.
 * This script fetches the video's metadata and subtitles in the page (with the user's own B 站 login state),
 * hands them to the service worker, and renders the reply as it streams in. It never sees the API key.
 * Nothing is sent to a model until the user clicks, unless 打开视频时自动分析 is on.
 *
 * Subtitles (checked on the live site, 2026-12): the list comes from x/player/v2 (no wbi signature needed;
 * it leaves out AI subtitles when logged out) merged with x/v2/dm/view (JSON, lists the AI subtitle even
 * when logged out). The subtitle file itself is public JSON on an hdslb.com host and must be fetched
 * without credentials.
 */
(function () {
  'use strict';
  const core = globalThis.__BTR_AI_CORE__, ui = globalThis.__BTR_UI__;
  if (!core || !ui || window.top !== window || globalThis.__BTR_AI__) return;

  const GONE = '扩展刚更新过，刷新一下页面再用。';
  const KIND_INFO = {
    verdict: {go: '帮我判断', idle: d => `先让 AI 把字幕看一遍，告诉你值不值得花这 ${d}。`, idleMeta: '这个视频没有字幕，AI 只能看标题和简介，判断会比较粗。'},
    summary: {go: '生成总结', idle: () => '三句话结论，加上带时间点的要点。', idleMeta: '这个视频没有字幕，只能根据标题和简介粗略概括。'},
    outline: {go: '生成大纲', idle: () => '按内容分成几个章节，点时间直接跳过去。', idleMeta: '这个视频没有字幕，没法分段。'}
  };
  const SUGGEST = ['这个视频的核心观点是什么？', '里面有哪些具体的数据或例子？', '作者的结论站得住吗？'];

  let s = core.settings({}), status = null, route = '', vid = null, gen = 0;
  let data = null, dataError = null, dataLoading = null;
  let open = false, tab = 'verdict', query = '';
  let results = freshResults(), chat = [], chatJob = null, chatUsage = null;
  let host = null, rootEl = null, els = null, stopTheme = null;
  let entryHost = null, entryRoot = null, stopEntryTheme = null, badge = null;
  let port = null, autoTimer = 0, paintQueued = false, lastLine = -1, lastChapter = -1;
  const jobs = new Map(), dataCache = new Map();

  function freshResults() { const o = {}; for (const k of ['verdict', 'summary', 'outline']) o[k] = {state: 'idle', text: '', stage: '', job: null}; return o; }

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
  async function refreshStatus() { const r = await send({type: 'ai-status'}); status = r?.ok ? r : {ok: false, enabled: s.aiEnabled, configured: false, granted: false, gone: r?.code === 'gone'}; return status; }
  const usable = () => !!(status?.ok && status.enabled && status.configured && status.granted);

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
      bvid: d.bvid, aid: d.aid, cid: String(cid), p: page?.page || 1,
      meta: {
        title: String(d.title || ''), owner: String(d.owner?.name || ''), zone: String(d.tname_v2 || d.tname || ''), desc: String(d.desc || ''),
        duration: Number(page?.duration || d.duration) || 0, part: page?.page || 1,
        tags: (Array.isArray(tags?.data) ? tags.data : []).map(t => String(t?.tag_name || '')).filter(Boolean),
        parts: pages.map(p => ({page: p.page, title: String(p.part || ''), duration: Number(p.duration) || 0})),
        chapters: (Array.isArray(player?.data?.view_points) ? player.data.view_points : []).map(c => ({t: Number(c?.from) || 0, title: String(c?.content || '')})).filter(c => c.title)
      },
      subs: core.subtitleList([player?.data?.subtitle?.subtitles, dm?.data?.subtitle?.subtitles], d.aid, cid),
      needLogin: player?.data?.need_login_subtitle === true, sub: null, lines: [], blocks: [], tokens: 0
    };
  }
  async function loadSubtitle(d, lan) {
    const pick = core.pickSubtitle(d.subs, lan);
    d.sub = pick; d.lines = []; d.blocks = []; d.tokens = 0;
    if (!pick) return;
    try {
      const r = await fetch(pick.url, {credentials: 'omit'});
      if (r.ok) d.lines = core.subtitleLines(await r.json());
    } catch (_) { /* treated as "no subtitles" below */ }
    d.blocks = core.toBlocks(d.lines, 30);
    d.tokens = core.estimateTokens(core.renderBlocks(d.blocks));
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
.panel{position:fixed;z-index:1000;top:76px;right:16px;width:384px;max-width:calc(100vw - 24px);height:min(680px,calc(100vh - 96px));display:flex;flex-direction:column;
  background:var(--btr-bg);border:1px solid var(--btr-line);border-radius:14px;box-shadow:var(--btr-shadow);overflow:hidden}
header{display:flex;align-items:center;gap:8px;padding:10px 8px 6px 14px;flex:none}
header b{font-size:14px;font-weight:600;white-space:nowrap}
.model{flex:1;min-width:0;font-size:12px;color:var(--btr-text3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
button{font:inherit;color:inherit;cursor:pointer}
button:focus-visible,textarea:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--btr-brand-ring);outline-offset:1px}
.icon{flex:none;width:28px;height:28px;display:grid;place-items:center;border:0;border-radius:8px;background:transparent;color:var(--btr-text2);transition:background-color var(--btr-fast) ease,color var(--btr-fast) ease}
.icon:hover{background:var(--btr-soft);color:var(--btr-text1)}
.icon svg{width:16px;height:16px;display:block}
.tabs{display:flex;padding:0 8px;border-bottom:1px solid var(--btr-line);flex:none}
.tabs button{flex:1 1 auto;position:relative;padding:7px 4px 9px;border:0;background:none;color:var(--btr-text2);white-space:nowrap;transition:color var(--btr-fast) ease}
.tabs button:hover{color:var(--btr-text1)}
.tabs button[aria-selected=true]{color:var(--btr-brand-text);font-weight:600}
.tabs button[aria-selected=true]::after{content:"";position:absolute;left:25%;right:25%;bottom:-1px;height:2px;border-radius:2px;background:var(--btr-brand)}
.notice{flex:none;margin:10px 12px 0;padding:7px 10px;border-radius:10px;background:var(--btr-warn-bg);color:var(--btr-warn-fg);font-size:12px;line-height:1.55}
.body{flex:1;min-height:0;overflow:auto;padding:12px 14px 14px;overscroll-behavior:contain;scrollbar-width:thin}
.foot{flex:none;display:flex;align-items:center;gap:6px;padding:7px 10px 7px 14px;border-top:1px solid var(--btr-line);font-size:12px;color:var(--btr-text3);min-height:40px}
.foot .meta{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.btn{flex:none;padding:4px 11px;border-radius:999px;border:1px solid var(--btr-line);background:transparent;font-size:12px;color:var(--btr-text2);white-space:nowrap;transition:border-color var(--btr-fast) ease,color var(--btr-fast) ease,background-color var(--btr-fast) ease}
.btn:hover{border-color:var(--btr-brand);color:var(--btr-brand-text)}
.btn.primary{background:var(--btr-brand-fill);border-color:var(--btr-brand-fill);color:var(--btr-on-brand);font-size:13px;font-weight:600;padding:6px 16px}
.btn.primary:hover{background:var(--btr-brand-fill-hover);border-color:var(--btr-brand-fill-hover);color:var(--btr-on-brand)}
.btn:disabled{opacity:.5;cursor:default}
.empty{display:flex;flex-direction:column;align-items:flex-start;gap:10px;padding:6px 0}
.empty p{color:var(--btr-text2)}
.empty small{color:var(--btr-text3);font-size:12px;line-height:1.55}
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
  const num = n => Number(n || 0).toLocaleString('en-US');
  const spend = sec => (sec < 90 ? `${Math.round(sec)} 秒` : sec < 3600 ? `${Math.round(sec / 60)} 分钟` : `${Math.floor(sec / 3600)} 小时 ${Math.round(sec % 3600 / 60)} 分钟`);
  const when = at => { const d = Date.now() - at; return d < 90000 ? '刚刚' : d < 3600000 ? `${Math.round(d / 60000)} 分钟前` : d < 86400000 ? `${Math.round(d / 3600000)} 小时前` : `${Math.round(d / 86400000)} 天前`; };
  function usageText(r) {
    const bits = [];
    if (r.usage && (r.usage.input || r.usage.output)) bits.push(`${r.usage.estimated ? '估算 ' : '约 '}${num(r.usage.input + r.usage.output)} tokens`);
    if (r.model) bits.push(r.model);
    if (r.cached && r.at) bits.push(`${when(r.at)}生成`);
    return bits.join(' · ');
  }
  async function copy(text, btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
      try { const ta = h('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0'; rootEl.append(ta); ta.select(); ok = document.execCommand('copy'); ta.remove(); } catch (_) { ok = false; }
    }
    if (btn) { const old = btn.dataset.label || btn.textContent; btn.dataset.label = old; btn.textContent = ok ? '已复制' : '复制失败'; setTimeout(() => { if (btn.isConnected) btn.textContent = old; }, 1400); }
  }
  function download(name, text) {
    try {
      const url = URL.createObjectURL(new Blob([text], {type: 'text/markdown;charset=utf-8'}));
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
    const head = h('header'), model = h('span', 'model');
    const gear = h('button', 'icon'); gear.type = 'button'; gear.title = 'AI 助手设置'; gear.setAttribute('aria-label', 'AI 助手设置'); gear.append(icon(ICON.gear));
    const x = h('button', 'icon'); x.type = 'button'; x.title = '收起（Esc）'; x.setAttribute('aria-label', '收起'); x.append(icon(ICON.close));
    head.append(h('b', null, 'AI 助手'), model, gear, x);
    const tabs = h('nav', 'tabs'); tabs.setAttribute('role', 'tablist');
    for (const t of core.TABS) { const b = h('button', null, core.TAB_LABEL[t]); b.type = 'button'; b.dataset.tab = t; b.setAttribute('role', 'tab'); tabs.append(b); }
    const notice = h('div', 'notice'), tools = h('div', 'tools'), body = h('div', 'body'), ask = h('form', 'ask'), foot = h('div', 'foot');
    body.setAttribute('role', 'tabpanel');
    const input = h('textarea'); input.rows = 1; input.placeholder = '问问这个视频…（Enter 发送）'; input.setAttribute('aria-label', '向 AI 提问');
    const sendBtn = h('button', 'btn primary', '发送'); sendBtn.type = 'submit';
    ask.append(input, sendBtn);
    panel.append(head, tabs, notice, tools, body, ask, foot); rootEl.append(panel); sh.append(st, rootEl);
    document.documentElement.append(host);
    els = {panel, model, tabs, notice, tools, body, ask, input, sendBtn, foot};
    stopTheme = ui.onTheme(dark => rootEl.classList.toggle('dark', dark));

    gear.addEventListener('click', () => send({type: 'ai-open-settings'}));
    x.addEventListener('click', () => closePanel());
    tabs.addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) setTab(b.dataset.tab); });
    // Keys typed in the panel must not reach the player's shortcuts (space, arrows, f, m…).
    for (const type of ['keydown', 'keyup', 'keypress']) sh.addEventListener(type, e => {
      if (type === 'keydown' && e.key === 'Escape') { e.preventDefault(); closePanel(); }
      e.stopPropagation();
    });
    panel.addEventListener('click', e => {
      const t = e.target.closest('[data-t]');
      if (t) { seek(Number(t.dataset.t)); return; }
      const a = e.target.closest('[data-act]');
      if (a) act(a.dataset.act, a);
    });
    ask.addEventListener('submit', e => { e.preventDefault(); if (chatJob) stopChat(); else askNow(input.value); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!chatJob) askNow(input.value); } });
    input.addEventListener('input', () => { input.style.height = '34px'; input.style.height = `${Math.min(96, input.scrollHeight + 2)}px`; });
  }
  function place() {
    if (!els) return;
    // Sit over the page's right column when there is one, so the video itself stays uncovered.
    const col = document.querySelector('.right-container'), r = col?.getBoundingClientRect();
    const p = els.panel.style;
    if (r && r.width >= 300 && r.left > 400 && r.left + 340 <= innerWidth) { p.left = `${Math.round(r.left)}px`; p.right = 'auto'; p.width = `${Math.round(Math.min(Math.max(r.width, 360), innerWidth - r.left - 8))}px`; }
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
    else if (!open) tab = results[tab]?.state !== 'idle' || tab === 'ask' || tab === 'transcript' ? tab : s.aiDefaultTab;
    const was = open;
    open = true; host.hidden = false; place();
    entryRoot?.querySelector('button')?.setAttribute('aria-expanded', 'true');
    if (!was) ui.animate(els.panel, [{opacity: 0, transform: 'translateY(-6px)'}, {opacity: 1, transform: 'none'}], {duration: ui.MOTION.mid});
    paint();
    refreshStatus().then(() => { if (open) paint(); });
    ensureData().then(() => { if (open) paint(); }, () => { if (open) paint(); });
    return true;
  }
  function closePanel() {
    if (!open) return;
    open = false;
    if (host) host.hidden = true;
    entryRoot?.querySelector('button')?.setAttribute('aria-expanded', 'false');
  }
  function setTab(t) { if (!core.TABS.includes(t) || t === tab) return; tab = t; query = ''; lastLine = lastChapter = -1; paint(); if (t === 'ask') els.input.focus({preventScroll: true}); }

  const settingsButton = label => { const b = h('button', 'btn primary', label); b.type = 'button'; b.dataset.act = 'settings'; return b; };
  /** What stands between the user and a model call, as an "empty state" node; null when ready. */
  function gate() {
    const box = h('div', 'empty');
    if (!status) { box.append(h('p', null, '正在检查设置…')); return box; }
    if (status.gone) { box.append(h('p', 'err', GONE)); return box; }
    if (!status.enabled) { box.append(h('p', null, 'AI 助手还没有开启。打开后选一家模型、粘贴你自己的 API Key 就能用。'), settingsButton('去开启')); return box; }
    if (!status.configured) { box.append(h('p', null, status.problem || '还没有配置模型。'), h('small', null, '选一家（比如 DeepSeek）、粘贴 Key 就能用，字幕只会发给你选的那一家。'), settingsButton('去设置')); return box; }
    if (!status.granted) { box.append(h('p', null, `还没有授权扩展访问 ${status.host}。`), h('small', null, '浏览器要你点一下同意，扩展才能把请求发到这个地址。'), settingsButton('去授权')); return box; }
    return null;
  }
  function loadState() {
    const box = h('div', 'empty');
    if (dataError) { box.append(h('p', 'err', dataError.message || '读取视频信息时出错了。')); const b = h('button', 'btn', '重试'); b.type = 'button'; b.dataset.act = 'reload'; box.append(b); return box; }
    if (!data) { const st = h('div', 'stage'); const d = h('span', 'dots'); d.append(h('i'), h('i'), h('i')); st.append(d, '正在读取视频信息和字幕…'); box.append(st); return box; }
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
    for (const b of tabs.children) { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
    const keepScroll = body.dataset.tab === tab ? body.scrollTop : 0, atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    body.dataset.tab = tab;
    body.replaceChildren(); foot.replaceChildren(); tools.replaceChildren();
    notice.hidden = true; tools.hidden = true; ask.hidden = true; foot.hidden = true;
    if (tab === 'transcript') paintTranscript();
    else if (tab === 'ask') paintAsk();
    else paintResult(tab);
    const streaming = tab === 'ask' ? !!chatJob : results[tab]?.state === 'streaming';
    body.scrollTop = streaming && atEnd ? body.scrollHeight : keepScroll;
    lastLine = lastChapter = -1; follow();
  }
  const repaint = () => { if (open && !paintQueued) { paintQueued = true; requestAnimationFrame(paint); } };

  function metaNotice() {
    els.notice.hidden = false;
    els.notice.textContent = `${noSubText()}下面的判断只基于标题和简介。`;
  }
  function paintResult(kind) {
    const {body, foot} = els, r = results[kind], info = KIND_INFO[kind];
    const blocked = gate() || loadState();
    if (r.state === 'idle' || r.state === 'loading' && blocked) {
      if (blocked) { body.append(blocked); return; }
      const hasSub = data.lines.length > 0, box = h('div', 'empty');
      if (!hasSub && kind !== 'outline') metaNotice();
      box.append(h('p', null, hasSub ? info.idle(spend(data.meta.duration)) : info.idleMeta));
      if (kind !== 'outline' || hasSub) {
        const go = h('button', 'btn primary', info.go); go.type = 'button'; go.dataset.act = 'run'; box.append(go);
        box.append(h('small', null, hasSub
          ? `会把标题、简介和字幕（约 ${num(data.tokens)} tokens${data.tokens > s.aiBudget ? '，视频很长，会分几段读' : ''}）发给 ${dest()}。`
          : `会把标题、简介和标签发给 ${dest()}。`));
      }
      body.append(box);
      if (kind === 'outline' && data.meta.chapters.length) { body.append(h('div', 'sub', 'UP 主自己分的章节')); body.append(chapterList(data.meta.chapters)); }
      return;
    }
    if (r.basis === 'meta') metaNotice();
    if (r.state === 'error') {
      const box = h('div', 'empty'); box.append(h('p', 'err', r.error || '出错了。'));
      const row = h('div'); row.style.cssText = 'display:flex;gap:8px';
      const again = h('button', 'btn', '重试'); again.type = 'button'; again.dataset.act = 'run'; row.append(again);
      if (['no-permission', 'no-config', 'disabled'].includes(r.code) || r.status === 401) { const b = h('button', 'btn', '去设置'); b.type = 'button'; b.dataset.act = 'settings'; row.append(b); }
      box.append(row); body.append(box);
      return;
    }
    const live = r.state === 'loading' || r.state === 'streaming';
    if (live && (r.stage || !r.text)) { const st = h('div', 'stage'); const d = h('span', 'dots'); d.append(h('i'), h('i'), h('i')); st.append(d, r.stage || '正在请求…'); body.append(st); }
    if (r.text) {
      const chapters = kind === 'outline' ? core.parseOutline(r.text, data?.meta.duration || 0) : [];
      body.append(chapters.length ? chapterList(chapters) : rich(r.text));
      if (r.truncated) body.append(h('p', 'err', '输出被模型的长度上限截断了，可能不完整。'));
    }
    foot.hidden = false;
    foot.append(h('span', 'meta', live ? '' : usageText(r)));
    if (live) { const b = h('button', 'btn', '停止'); b.type = 'button'; b.dataset.act = 'stop'; foot.append(b); }
    else {
      const c = h('button', 'btn', '复制'); c.type = 'button'; c.dataset.act = 'copy';
      const g = h('button', 'btn', '重新生成'); g.type = 'button'; g.dataset.act = 'regen';
      foot.append(c, g);
    }
  }
  function paintAsk() {
    const {body, ask, foot, input, sendBtn} = els;
    const blocked = gate() || loadState();
    if (blocked) { body.append(blocked); return; }
    if (!data.lines.length) metaNotice();
    ask.hidden = false;
    sendBtn.textContent = chatJob ? '停止' : '发送';
    input.disabled = false;
    if (!chat.length) {
      const box = h('div', 'empty');
      box.append(h('p', null, data.lines.length ? '围绕这个视频的字幕提问，回答里的时间点可以直接点。' : '没有字幕，只能就标题和简介回答。'));
      const sugs = h('div', 'sugs');
      for (const q of SUGGEST) { const b = h('button', 'btn', q); b.type = 'button'; b.dataset.act = 'suggest'; b.dataset.q = q; sugs.append(b); }
      if (data.lines.length) box.append(sugs);
      body.append(box);
      return;
    }
    const list = h('div', 'chat');
    for (const m of chat) {
      if (m.role === 'user') { list.append(h('div', 'msg user', m.content)); continue; }
      const b = h('div', 'msg bot');
      if (m.pending && (m.stage || !m.content)) { const st = h('div', 'stage'); const d = h('span', 'dots'); d.append(h('i'), h('i'), h('i')); st.append(d, m.stage || '正在请求…'); b.append(st); }
      if (m.content) b.append(rich(m.content));
      if (m.error) b.append(h('p', 'err', m.error));
      list.append(b);
    }
    body.append(list);
    if (chatUsage && !chatJob) { foot.hidden = false; foot.append(h('span', 'meta', usageText(chatUsage))); const c = h('button', 'btn', '清空对话'); c.type = 'button'; c.dataset.act = 'clear-chat'; foot.append(c); }
  }
  function paintTranscript() {
    const {body, tools, foot, notice} = els;
    const blocked = loadState();
    if (blocked) { body.append(blocked); return; }
    if (!data.lines.length) {
      const box = h('div', 'empty');
      box.append(h('p', null, noSubText()), h('small', null, data.needLogin ? '登录后刷新页面再打开这里。没有字幕时，「值不值得看」和「总结」仍然可以根据标题和简介粗略判断。' : 'UP 主没有上传字幕，B 站也没有为它生成 AI 字幕。「值不值得看」和「总结」仍然可以根据标题和简介粗略判断。'));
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
      foot.hidden = false; foot.append(count);
      const c = h('button', 'btn', '复制字幕'); c.type = 'button'; c.dataset.act = 'copy-transcript'; foot.append(c);
      if (data.sub?.ai) { notice.hidden = false; notice.textContent = '这是 B 站自动生成的字幕，会有错别字。'; }
    }
    if (!foot.children.length) foot.append(h('span', 'meta', ''));
    foot.hidden = false;
    const n = h('button', 'btn', '导出笔记'); n.type = 'button'; n.dataset.act = 'export'; n.title = '下载 Markdown：标题、链接、已生成的结论、总结和大纲';
    const m = h('button', 'btn', '复制笔记'); m.type = 'button'; m.dataset.act = 'copy-notes';
    foot.append(m, n);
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

  /* ---------- actions ---------- */
  function notes() {
    const done = k => (results[k].state === 'done' ? results[k].text : '');
    const now = new Date(), date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return core.buildNotes({meta: data.meta, bvid: data.bvid, p: data.p, sections: {verdict: done('verdict'), summary: done('summary'), outline: done('outline')},
      model: results.summary.model || results.verdict.model || results.outline.model || '', date});
  }
  function act(name, el) {
    if (name === 'settings') send({type: 'ai-open-settings'});
    else if (name === 'reload') { dataError = null; dataCache.delete(route); paint(); ensureData().then(paint, paint); }
    else if (name === 'run') run(tab, false);
    else if (name === 'regen') run(tab, true);
    else if (name === 'stop') stop(tab);
    else if (name === 'copy') copy(results[tab]?.text || '', el);
    else if (name === 'suggest') askNow(el.dataset.q);
    else if (name === 'clear-chat') { chat = []; chatUsage = null; paint(); }
    else if (name === 'copy-transcript' && data) copy(`${data.meta.title}\n${core.videoUrl(data.bvid, data.p)}\n\n${core.transcriptText(data.lines)}`, el);
    else if (name === 'copy-notes' && data) copy(notes(), el);
    else if (name === 'export' && data) download(`${core.fileName(data.meta.title)}.md`, notes());
  }
  function resetResults() { for (const k of Object.keys(results)) { cancelJob(results[k].job); } results = freshResults(); stopChat(); chat = []; chatUsage = null; setBadge(null); }
  const payload = d => ({bvid: d.bvid, cid: d.cid, meta: d.meta, lan: d.sub?.lan || '', lines: core.packLines(d.lines)});

  /** Start (or restart) one of 值不值得看 / 总结 / 大纲 for the current video. */
  async function run(kind, force) {
    if (!KIND_INFO[kind]) return;
    const mine = gen;
    cancelJob(results[kind].job);
    const r = results[kind] = {state: 'loading', text: '', stage: '', job: null};
    repaint();
    const fail = (message, code, extra) => { if (mine !== gen || results[kind] !== r) return; Object.assign(r, {state: 'error', error: message, code, job: null}, extra); repaint(); };
    let d;
    try { d = await ensureData(); } catch (e) { if (e?.code !== 'stale') fail(e?.message || '读取视频信息时出错了。', e?.code); return; }
    if (mine !== gen || results[kind] !== r) return;
    r.job = startJob({...payload(d), kind, force: !!force}, m => {
      if (mine !== gen || results[kind] !== r) return;
      if (m.type === 'start') { r.model = m.model; r.basis = m.basis; }
      else if (m.type === 'stage') r.stage = m.text;
      else if (m.type === 'delta') { r.state = 'streaming'; r.stage = ''; r.text += m.text; }
      else if (m.type === 'done') {
        Object.assign(r, {state: 'done', text: m.text, usage: m.usage, cached: m.cached, at: m.at, model: m.model, basis: m.basis, truncated: m.truncated, stage: '', job: null});
        if (kind === 'verdict') setBadge(core.parseVerdict(m.text).verdict);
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
    chatJob = startJob({...payload(d), kind: 'ask', question: q, history}, m => {
      if (mine !== gen) return;
      if (m.type === 'start') chatUsage = {model: m.model};
      else if (m.type === 'stage') answer.stage = m.text;
      else if (m.type === 'delta') { answer.stage = ''; answer.content += m.text; }
      else if (m.type === 'done') { answer.content = m.text; answer.pending = false; chatJob = null; chatUsage = {usage: m.usage, model: m.model}; }
      else if (m.type === 'error') { answer.pending = false; answer.error = m.message; chatJob = null; }
      repaint();
    });
    paint();
    if (els) els.body.scrollTop = els.body.scrollHeight;
  }
  function stopChat() {
    if (!chatJob) return;
    cancelJob(chatJob); chatJob = null;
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
      const b = h('button'); b.type = 'button'; b.title = 'AI 助手：值不值得看、总结、大纲、追问'; b.setAttribute('aria-expanded', String(open));
      badge = h('em'); badge.hidden = true;
      b.append(icon(ICON.spark), h('span', null, 'AI 助手'), badge);
      b.addEventListener('click', () => (open ? closePanel() : openPanel()));
      entryRoot.append(b); sh.append(st, entryRoot);
      stopEntryTheme?.(); stopEntryTheme = ui.onTheme(dark => entryRoot.classList.toggle('dark', dark));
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
    data = null; dataError = null; dataLoading = null; query = ''; lastLine = lastChapter = -1;
    results = freshResults(); chat = []; chatJob = null; chatUsage = null; setBadge(null);
    if (!v) { closePanel(); mountEntry(); return; }
    mountEntry();
    if (open) { paint(); ensureData().then(paint, paint); }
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
      } else if (area === 'local' && ch.aiConfig && open) refreshStatus().then(paint);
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
