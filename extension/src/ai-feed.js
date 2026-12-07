/* BiliThrottle AI 换推荐 — the homepage bar (isolated world).
 *
 * Say what you feel like watching ("下饭的", "悬疑破案"). The model turns it into a B 站 search plan (several search
 * words, newest or most played, a time window, a length), the page searches B 站 with the user's own session, the
 * model picks the candidates that really fit and writes a short reason for each, and the homepage feed becomes that
 * theme: same cards, batches, recycling and block rules as 无限下滑 (home-infinite.js renders them). Scrolling on
 * keeps searching; when the words run dry the model proposes new ones.
 *
 * B 站 is asked gently: one search at a time per lane, two lanes, a pause between pages, at most three pages per
 * word, and everything stops on a risk-control answer (412 / -352 / -412).
 */
(function () {
  'use strict';
  const core = globalThis.__BTR_AI_CORE__, ui = globalThis.__BTR_UI__, feed = globalThis.__BTR_FEED_CORE__;
  if (!core || !ui || !feed || window.top !== window || globalThis.__BTR_AI_FEED__) return;

  const CHIPS = [
    ['下饭', '吃饭时看的下饭视频，轻松好笑'], ['悬疑破案', '悬疑、破案、真实案件解说'], ['硬核知识', '讲得透的硬核科普和知识'],
    ['解压助眠', '解压、助眠、白噪音、慢节奏'], ['爆笑', '真的好笑的搞笑视频'], ['纪录片', '高分纪录片和纪实内容'],
    ['游戏实况', '好看的游戏实况和解说'], ['美食探店', '美食制作和探店']
  ];
  const RECENT_KEY = 'aiFeedRecent', PAGES_PER_WORD = 3, GAP_MS = 450, RANK_SIZE = 36;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let s = core.settings({}), status = null, hostEl = null, rootEl = null, els = null, stopThemeWatch = null;
  let state = 'idle', query = '', plan = null, active = null, message = '', recent = [], gen = 0;

  /* ---------- messaging ---------- */
  const alive = () => { try { return !!chrome.runtime?.id; } catch (_) { return false; } };
  async function send(msg) {
    if (!alive()) return {ok: false, code: 'gone', error: '扩展刚更新过，刷新一下页面再用。'};
    try { return (await chrome.runtime.sendMessage(msg)) || {ok: false, code: 'gone', error: '扩展刚更新过，刷新一下页面再用。'}; }
    catch (_) { return {ok: false, code: 'gone', error: '扩展刚更新过，刷新一下页面再用。'}; }
  }
  const usable = () => !!(status?.ok && status.enabled && status.configured && status.granted);
  const home = () => globalThis.__BTR_HOME_FEED__;

  /* ---------- B 站 search, with the page's own session ---------- */
  class FeedError extends Error { constructor(code, message) { super(message); this.code = code; } }
  let keys = null;
  async function wbiKeys() {
    if (keys) return keys;
    try {
      const {flowWbiKeys: c} = await chrome.storage.local.get('flowWbiKeys');
      if (c && Date.now() - c.at < 12 * 3600000 && /^[0-9a-f]{32}$/.test(c.img) && /^[0-9a-f]{32}$/.test(c.sub)) return (keys = {img: c.img, sub: c.sub});
    } catch (_) {}
    const k = feed.keysFromNav(await getJSON(feed.NAV));
    if (!k) throw new FeedError('wbi', '没拿到 B 站的签名密钥，过一会儿再试。');
    chrome.storage.local.set({flowWbiKeys: {...k, at: Date.now()}}).catch(() => {});
    return (keys = k);
  }
  async function getJSON(url) {
    let r;
    try { r = await fetch(url, {credentials: 'include', signal: AbortSignal.timeout(10000)}); } catch (_) { throw new FeedError('network', '没连上 B 站，检查一下网络。'); }
    if (r.status === 412 || r.status === 429) throw new FeedError('blocked', 'B 站暂时拒绝了搜索请求，过几分钟再试。');
    let j; try { j = await r.json(); } catch (_) { throw new FeedError('bad', 'B 站返回的内容看不懂。'); }
    if (feed.classify(j) === 'risk') throw new FeedError('blocked', 'B 站暂时拒绝了搜索请求，过几分钟再试。');
    return j;
  }
  async function search(word, page, p) {
    const params = feed.searchParams({keyword: word, page, order: p.order, days: p.days, duration: p.duration});
    const j = await getJSON(`${feed.SEARCH}?${feed.signWbi(params, await wbiKeys())}`);
    if (j?.code !== 0) throw new FeedError('search', j?.message ? `搜索失败：${j.message}` : '搜索失败了。');
    return {items: Array.isArray(j.data?.result) ? j.data.result : [], pages: Number(j.data?.numPages) || 0};
  }

  /* ---------- the theme feed: a source for home-infinite ---------- */
  function makeSource(q, firstPlan) {
    const st = {plan: firstPlan, words: firstPlan.keywords.map(w => ({w, page: 1, out: false})), used: [...firstPlan.keywords], cursor: 0,
      seen: new Set(), pool: [], replans: 0, stage: '', more: false, stopped: false};
    const avoid = () => st.plan.avoid.map(w => w.toLowerCase());
    const src = {
      label: firstPlan.label, query: q,
      get plan() { return st.plan; },
      stage: () => st.stage,
      onStage: null,
      words: () => st.words.map(x => ({word: x.w, out: x.out})),
      more() { st.more = true; },
      exit() { stopTheme(); },
      stop() { st.stopped = true; },
      async next(n) {
        if (st.more) { st.more = false; await replan(); }
        for (let round = 0; round < 4 && !st.pool.length && !st.stopped; round++) {
          const cands = await gather(RANK_SIZE);
          if (st.stopped) break;
          if (!cands.length) { if (!(await replan())) break; continue; }
          stage(`AI 正在从 ${cands.length} 个视频里挑…`);
          st.pool.push(...await rank(cands));
        }
        stage('');
        if (!st.pool.length) return {cards: [], done: true};
        return {cards: st.pool.splice(0, n)};
      }
    };
    const stage = t => { st.stage = t; try { src.onStage?.(); } catch (_) {} paint(); };
    const nextWord = () => {
      const open = st.words.filter(x => !x.out && !x.busy);
      if (!open.length) return null;
      const x = open[st.cursor++ % open.length];
      x.busy = true;
      return x;
    };
    async function gather(want) {
      const out = [];
      const lane = async i => {
        await sleep(i * 300);
        for (let tries = 0; out.length < want && tries < 3 && !st.stopped; tries++) {
          const x = nextWord(); if (!x) return;
          stage(`正在搜「${x.w}」…`);
          try {
            const r = await search(x.w, x.page, st.plan);
            x.page++;
            if (!r.items.length || x.page > PAGES_PER_WORD || (r.pages && x.page > r.pages)) x.out = true;
            const bad = avoid();
            for (const c of feed.searchCards(r.items, st.seen)) if (!bad.some(w => w && c.title.toLowerCase().includes(w))) out.push(c);
          } catch (e) {
            x.out = true;
            if (e.code === 'blocked') { st.stopped = true; throw e; }
          } finally { x.busy = false; }
          await sleep(GAP_MS);
        }
      };
      await Promise.all([lane(0), lane(1)]);
      return out;
    }
    async function rank(cands) {
      const list = cands.slice(0, 60);
      const r = await send({type: 'ai-feed-rank', query: q, plan: {intent: st.plan.intent},
        cards: list.map(c => ({title: c.title, author: c.author, duration: c.duration, views: c.views, date: c.date, tags: c.tags}))});
      if (!r?.ok) {
        if (['no-config', 'disabled', 'no-permission', 'gone'].includes(r?.code)) throw new FeedError(r.code, r.error || 'AI 助手还没设置好。');
        // The model stumbled on this batch: show the search results as they are rather than nothing.
        return list.sort((a, b) => b.viewCount - a.viewCount);
      }
      return r.picks.map(([i, p]) => ({...list[i], why: p.why, score: p.score})).filter(c => c.bvid).sort((a, b) => b.score - a.score);
    }
    async function replan() {
      if (st.replans >= 3 || st.stopped) return false;
      st.replans++;
      stage('AI 在想新的搜索词…');
      const r = await send({type: 'ai-feed-plan', query: q, used: st.used});
      if (!r?.ok || !r.plan) return false;
      const fresh = r.plan.keywords.filter(w => !st.used.includes(w));
      if (!fresh.length) return false;
      st.used.push(...fresh);
      st.words.push(...fresh.map(w => ({w, page: 1, out: false})));
      st.plan = {...st.plan, avoid: [...new Set([...st.plan.avoid, ...r.plan.avoid])]};
      paint();
      return true;
    }
    return src;
  }

  async function startTheme(q) {
    q = String(q || '').trim().slice(0, 100);
    if (!q || state === 'planning') return;
    const h = home();
    if (!h?.available()) return;
    await refreshStatus();
    if (!usable()) { state = 'setup'; paint(); return; }
    const mine = ++gen;
    state = 'planning'; query = q; message = ''; paint();
    const r = await send({type: 'ai-feed-plan', query: q, used: []});
    if (mine !== gen) return;
    if (!r?.ok || !r.plan) { state = 'error'; message = r?.error || 'AI 没给出搜索计划。'; paint(); return; }
    plan = r.plan;
    active?.stop(); active = makeSource(q, plan);
    state = 'active'; paint();
    remember(q);
    h.setSource(active);
    // Bring the new feed into view under the sticky header.
    const top = hostEl.getBoundingClientRect().top + scrollY - 72;
    if (Math.abs(scrollY - top) > 40) scrollTo({top, behavior: ui.reduced?.matches ? 'auto' : 'smooth'});
  }
  function stopTheme() {
    gen++;
    active?.stop(); active = null; plan = null; state = 'idle'; message = '';
    if (home()?.source()) home().setSource(null);
    paint();
  }
  async function remember(q) {
    recent = [q, ...recent.filter(x => x !== q)].slice(0, 6);
    try { await chrome.storage.local.set({[RECENT_KEY]: recent}); } catch (_) {}
  }
  async function refreshStatus() {
    const r = await send({type: 'ai-status'});
    status = r?.ok ? r : {ok: false};
    return status;
  }

  /* ---------- the bar ---------- */
  const CSS = `
:host{all:initial;display:block;margin:12px 0 14px}
:host([hidden]){display:none!important}
${ui.scoped('.root')}
*{box-sizing:border-box;margin:0}
.root{font:13px/1.5 var(--btr-font);color:var(--btr-text1);-webkit-font-smoothing:antialiased}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;padding:8px 10px 8px 14px;border:1px solid var(--btr-line);border-radius:14px;background:var(--btr-bg)}
.bar.on{border-color:var(--btr-brand);background:linear-gradient(90deg,var(--btr-brand-soft),var(--btr-bg) 60%)}
.spark{flex:none;display:grid;place-items:center;width:22px;height:22px;color:var(--btr-brand)}
.spark svg{width:18px;height:18px}
form{flex:1 1 320px;display:flex;gap:8px;min-width:0}
input{flex:1;min-width:0;height:32px;padding:0 12px;border:1px solid var(--btr-line);border-radius:999px;background:var(--btr-bg2);color:var(--btr-text1);font:inherit;font-size:13.5px}
input::placeholder{color:var(--btr-text3)}
input:focus{outline:none;border-color:var(--btr-brand)}
button{font:inherit;color:inherit;cursor:pointer}
button:focus-visible{outline:2px solid var(--btr-brand-ring);outline-offset:1px}
.go{flex:none;height:32px;padding:0 16px;border:0;border-radius:999px;background:var(--btr-brand-fill);color:var(--btr-on-brand);font-weight:600}
.go:hover{background:var(--btr-brand-fill-hover)}
.go:disabled{opacity:.55;cursor:default}
.chips{display:flex;flex-wrap:wrap;gap:6px;flex:1 1 100%}
.chip{height:26px;padding:0 11px;border:1px solid var(--btr-line);border-radius:999px;background:transparent;color:var(--btr-text2);font-size:12.5px;transition:border-color var(--btr-fast) ease,color var(--btr-fast) ease,background-color var(--btr-fast) ease}
.chip:hover{border-color:var(--btr-brand);color:var(--btr-brand-text)}
.chip.recent{border-style:dashed}
.swap{flex:0 1 200px}
.swap input{height:30px;font-size:12.5px}
.now{flex:1 1 320px;display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;min-width:0}
.now b{font-size:15px;font-weight:700;color:var(--btr-brand-text)}
.now span{color:var(--btr-text2)}
.words{flex:1 1 100%;display:flex;flex-wrap:wrap;gap:4px 6px;font-size:12px;color:var(--btr-text3)}
.words i{font-style:normal;padding:0 8px;border-radius:999px;background:var(--btr-soft);color:var(--btr-text2)}
.words i.out{opacity:.5;text-decoration:line-through}
.btn{flex:none;height:30px;padding:0 13px;border:1px solid var(--btr-line);border-radius:999px;background:var(--btr-bg);color:var(--btr-text2);font-size:12.5px;white-space:nowrap}
.btn:hover{border-color:var(--btr-brand);color:var(--btr-brand-text)}
.msg{flex:1 1 100%;font-size:12.5px;color:var(--btr-text2)}
.msg.err{color:var(--btr-danger)}
.msg .btn{margin-left:8px;height:26px}
.dots{display:inline-flex;gap:3px;margin-right:6px;vertical-align:middle}.dots i{width:5px;height:5px;border-radius:50%;background:var(--btr-brand);animation:pulse 1.1s ease-in-out infinite}.dots i:nth-child(2){animation-delay:.15s}.dots i:nth-child(3){animation-delay:.3s}
@keyframes pulse{0%,80%,100%{opacity:.25}40%{opacity:1}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}`;
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (label, act, cls = 'btn', extra) => { const b = h('button', cls, label); b.type = 'button'; b.dataset.act = act; if (extra) Object.assign(b.dataset, extra); return b; };
  function spark() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'currentColor'); svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5l-2.2-6.3L3.5 10l6.3-1.7L12 2zm7 12l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1 1-2.6z');
    svg.append(p); return svg;
  }
  function ensure() {
    if (hostEl) return;
    hostEl = document.createElement('div'); hostEl.id = 'btr-ai-feed'; hostEl.dataset.btrFlowOwned = '';
    const sh = hostEl.attachShadow({mode: 'open'}), st = document.createElement('style'); st.textContent = CSS;
    rootEl = h('div', 'root');
    const bar = h('div', 'bar');
    rootEl.append(bar); sh.append(st, rootEl);
    els = {bar};
    stopThemeWatch?.();
    stopThemeWatch = ui.onTheme(d => rootEl.classList.toggle('dark', d));
    rootEl.addEventListener('click', e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const a = b.dataset.act;
      if (a === 'chip') startTheme(b.dataset.q);
      else if (a === 'more') { active?.more(); home()?.kick(); }
      else if (a === 'exit') stopTheme();
      else if (a === 'settings') send({type: 'ai-open-settings'});
      else if (a === 'dismiss') { state = 'idle'; message = ''; paint(); }
    });
    rootEl.addEventListener('submit', e => { e.preventDefault(); startTheme(els.input?.value); });
    // Typing here must not trigger the page's own shortcuts.
    for (const t of ['keydown', 'keyup', 'keypress']) sh.addEventListener(t, e => e.stopPropagation());
  }

  function paint() {
    if (!els) return;
    const {bar} = els;
    // The bar is rebuilt as the feed reports progress: whatever is being typed keeps its text and focus.
    const prev = els.input, focused = !!prev && rootEl.getRootNode().activeElement === prev, typed = prev?.value || '', caret = prev?.selectionStart ?? typed.length;
    const keep = input => { if (!focused) return; input.focus({preventScroll: true}); try { input.setSelectionRange(caret, caret); } catch (_) {} };
    bar.replaceChildren(); bar.classList.toggle('on', state === 'active');
    const icon = h('span', 'spark'); icon.append(spark()); bar.append(icon);
    if (state === 'active' && active) {
      const now = h('div', 'now');
      now.append(h('span', null, '正在看'), h('b', null, `「${active.label}」`));
      if (active.plan.intent) now.append(h('span', null, active.plan.intent));
      const swap = h('form', 'swap'), input = h('input');
      input.placeholder = '换个想看的…'; input.setAttribute('aria-label', '换一个主题'); input.maxLength = 100; input.enterKeyHint = 'go';
      if (prev?.closest('.swap')) input.value = typed;
      swap.append(input); els.input = input;
      bar.append(now, swap, btn('换一批搜索词', 'more'), btn('回到推荐', 'exit'));
      keep(input);
      const words = h('div', 'words'); words.append('AI 在 B 站搜：');
      for (const x of active.words()) words.append(h('i', x.out ? 'out' : '', x.word));
      const stg = active.stage();
      if (stg) { const m = h('span'); m.append(' · ', stg); words.append(m); }
      bar.append(words);
      return;
    }
    const form = h('form'), input = h('input');
    input.placeholder = '想看点什么？比如：下饭的、悬疑破案、睡前听的历史'; input.setAttribute('aria-label', '告诉 AI 想看什么，推荐流会换成这个主题');
    input.maxLength = 100; input.value = state === 'planning' || state === 'error' ? query : typed;
    input.enterKeyHint = 'go';
    const go = h('button', 'go', state === 'planning' ? '正在想…' : '换推荐'); go.type = 'submit'; go.disabled = state === 'planning';
    form.append(input, go); bar.append(form); els.input = input; keep(input);
    if (state === 'planning') { const m = h('p', 'msg'), d = h('span', 'dots'); d.append(h('i'), h('i'), h('i')); m.append(d, `AI 在想「${query}」该怎么搜…`); bar.append(m); return; }
    if (state === 'setup') {
      const m = h('p', 'msg');
      m.append(status?.enabled === false ? 'AI 助手还没有开启。' : status?.configured ? `还没有授权访问 ${status.host}。` : '还没有配置模型，选一家、粘贴 Key 就能用。');
      m.append(btn('去设置', 'settings'), btn('算了', 'dismiss')); bar.append(m); return;
    }
    if (state === 'error') { const m = h('p', 'msg err', message); m.append(btn('知道了', 'dismiss')); bar.append(m); }
    const chips = h('div', 'chips');
    for (const q of recent.filter(q => !CHIPS.some(([l]) => l === q)).slice(0, 3)) chips.append(btn(q, 'chip', 'chip recent', {q}));
    for (const [label, q] of CHIPS) { const b = btn(label, 'chip', 'chip', {q: label}); b.title = q; chips.append(b); }
    bar.append(chips);
  }

  /* ---------- mounting ---------- */
  function sync() {
    if (!alive()) { clearInterval(timer); return; }
    const hf = home(), want = !!hf?.available() && s.aiEnabled && s.aiFeed;
    if (!want) {
      if (hostEl?.isConnected) hostEl.remove();
      if (active && !hf?.available()) { active.stop(); active = null; state = 'idle'; }
      return;
    }
    ensure();
    const ref = hf.place();
    if (ref && (hostEl.nextElementSibling !== ref || !hostEl.isConnected)) { ref.before(hostEl); paint(); }
    // The feed was switched off elsewhere (left the homepage, settings): the bar follows.
    if (active && hf.source() !== active) { active.stop(); active = null; plan = null; state = 'idle'; paint(); }
    else if (active) paint();
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'sync' && (ch.aiEnabled || ch.aiFeed)) {
        s = core.settings({...s, ...Object.fromEntries(['aiEnabled', 'aiFeed'].filter(k => ch[k]).map(k => [k, ch[k].newValue]))});
        if (!s.aiEnabled || !s.aiFeed) stopTheme();
        sync();
      }
    });
    Promise.all([chrome.storage.sync.get(core.defaults), chrome.storage.local.get(RECENT_KEY)]).then(([v, l]) => {
      s = core.settings(v);
      recent = (Array.isArray(l?.[RECENT_KEY]) ? l[RECENT_KEY] : []).filter(x => typeof x === 'string').slice(0, 6);
      sync();
    }).catch(() => {});
  } catch (_) { /* extension context already gone */ }
  const timer = setInterval(sync, 1000);

  globalThis.__BTR_AI_FEED__ = Object.freeze({start: startTheme, stop: stopTheme, get state() { return state; }, get label() { return active?.label || ''; }});
})();
