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
  const client = globalThis.__BTR_AI_CLIENT__, adaptive = globalThis.__BTR_ADAPTIVE__;
  if (!client || !adaptive) return;
  const RECENT_KEY = 'aiFeedRecent', COOLDOWN = 'aiFeedSearchUntil';
  const PAGES_PER_WORD = 3, GAP_MS = 500, RANK_SIZE = 36, MAX_WORDS = 48;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let s = core.settings({}), status = null, hostEl = null, rootEl = null, els = null;
  let state = 'idle', active = null, pending = null, message = '', recent = [], draft = '';
  let filtersOpen = false, prefs = {order: '', days: '', duration: ''}, searchUntil = 0;
  const home = () => globalThis.__BTR_HOME_FEED__;
  const alive = () => { try { return !!chrome.runtime?.id; } catch (_) { return false; } };
  const searchUrl = q => 'https://search.bilibili.com/all?keyword=' + encodeURIComponent(q);
  const wordKey = word => word.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

  async function send(msg) {
    try { return (await chrome.runtime.sendMessage(msg)) || {ok: false, code: 'gone'}; }
    catch (_) { return {ok: false, code: 'gone'}; }
  }

  class FeedError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  const blocked = () => new FeedError('blocked', `B 站暂时限制了搜索，请在约 ${Math.max(1, Math.ceil((searchUntil - Date.now()) / 60000))} 分钟后重试。`);
  function coolDown(retryAfter) {
    searchUntil = Math.max(searchUntil, Date.now() + Math.max(120000, retryAfter));
    chrome.storage.local.set({[COOLDOWN]: searchUntil}).catch(() => {});
    return blocked();
  }

  async function getJSON(url, signal) {
    signal.throwIfAborted();
    const ctl = new AbortController(), onAbort = () => ctl.abort(signal.reason);
    const timer = setTimeout(() => ctl.abort(), 10000);
    signal.addEventListener('abort', onAbort, {once: true});
    try {
      const r = await fetch(url, {credentials: 'include', signal: ctl.signal});
      const wait = adaptive.retryAfter(r.headers.get('retry-after'));
      if (r.status === 412 || r.status === 429) throw coolDown(wait);
      if (!r.ok) throw new FeedError('search', `B 站搜索返回 HTTP ${r.status}，请稍后重试。`);
      const j = await r.json().catch(() => null);
      ctl.signal.throwIfAborted();
      if (feed.classify(j) === 'risk') throw coolDown(wait);
      if (!j) throw new FeedError('search', 'B 站搜索返回了无法读取的内容，请重试。');
      return j;
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof FeedError) throw e;
      throw new FeedError('network', ctl.signal.aborted ? 'B 站搜索超时，请重试。' : '暂时连不上 B 站搜索，请检查网络。');
    } finally {
      clearTimeout(timer); signal.removeEventListener('abort', onAbort);
    }
  }

  let keys = null;
  async function searchKeys(signal) {
    const saved = await chrome.storage.local.get(['flowWbiKeys', COOLDOWN, 'flowAdaptive']).catch(() => ({}));
    signal.throwIfAborted();
    searchUntil = Math.max(searchUntil, Number(saved[COOLDOWN]) || 0);
    if (Date.now() < searchUntil) throw blocked();
    if (Date.now() < Number(saved.flowAdaptive?.openUntil)) throw new FeedError('blocked', '首页推荐仍在冷却，请稍后再搜。');
    const cached = keys || saved.flowWbiKeys;
    if (cached && Date.now() - cached.at < 12 * 3600000 && [cached.img, cached.sub].every(v => /^[0-9a-f]{32}$/.test(v))) return (keys = cached);
    const k = feed.keysFromNav(await getJSON(feed.NAV, signal));
    if (!k) throw new FeedError('wbi', '没拿到 B 站的搜索签名，请重试。');
    keys = {...k, at: Date.now()};
    chrome.storage.local.set({flowWbiKeys: keys}).catch(() => {});
    return keys;
  }

  function makeSource(q, modelQuery, firstPlan, controller) {
    const signal = controller.signal;
    const st = {plan: firstPlan, words: [], used: [], cursor: 0, seen: new Set(), candidates: [], pool: [],
      replans: 0, stage: '', note: '', rankFallback: false, more: false};
    const addWords = words => {
      const known = new Set(st.used.map(wordKey));
      const fresh = [];
      for (const w of words) {
        const key = wordKey(w);
        if (!key || known.has(key) || st.used.length >= MAX_WORDS) continue;
        known.add(key); st.used.push(w); fresh.push({w, page: 1, out: false});
      }
      return fresh;
    };
    st.words = addWords(firstPlan.keywords);
    const stage = t => { st.stage = t; src.onStage?.(); paintProgress(); };
    const src = {
      label: firstPlan.label, query: q, signal,
      get plan() { return st.plan; },
      stage: () => st.stage,
      note: () => st.note,
      onStage: null,
      words: () => st.words.slice(-8).map(x => ({word: x.w, out: x.out})),
      more() { st.more = true; },
      exit() { stopTheme(); },
      stop() { controller.abort(); },
      async next(n) {
        st.note = st.rankFallback ? 'AI 排序暂不可用，部分结果按 B 站搜索顺序展示。' : '';
        try {
          if (st.more) {
            st.more = false;
            if (!(await replan(true))) throw new FeedError('words', '暂时想不到更多搜索词，试试换个说法。');
          }
          for (let round = 0; round < 3 && !st.pool.length; round++) {
            signal.throwIfAborted();
            if (!st.candidates.length) {
              if (!st.words.some(x => !x.out) && !(await replan(false))) break;
              await gather();
            }
            if (!st.candidates.length) continue;
            const cands = st.candidates.slice(0, RANK_SIZE);
            stage(`正在筛选 ${cands.length} 个视频…`);
            st.pool.push(...await rank(cands));
            st.candidates.splice(0, cands.length);
          }
          return {cards: st.pool.splice(0, n), done: !st.pool.length && !st.candidates.length &&
            !st.words.some(x => !x.out) && (st.replans >= 2 || st.used.length >= MAX_WORDS)};
        } catch (error) {
          if (!signal.aborted) st.note = error.message || '专题暂时无法继续加载。';
          throw error;
        } finally { stage(''); }
      }
    };

    async function gather() {
      stage('正在连接 B 站搜索…');
      const ctl = new AbortController(), cancel = () => ctl.abort(signal.reason);
      const signed = await searchKeys(signal);
      const {order, days, duration, avoid} = st.plan;
      const ranges = [[0, Infinity], [0, 600], [600, 1800], [1800, 3600], [3600, Infinity]];
      const [min, max] = ranges[duration] || ranges[0];
      const bad = avoid.map(wordKey);
      let failure;
      const nextWord = () => {
        for (let i = 0; i < st.words.length; i++) {
          const x = st.words[st.cursor++ % st.words.length];
          if (!x.out && !x.busy) { x.busy = true; return x; }
        }
        return null;
      };
      const lane = async i => {
        if (i) await sleep(350);
        for (let tries = 0; tries < 2 && st.candidates.length < RANK_SIZE && !failure && !ctl.signal.aborted; tries++) {
          const x = nextWord();
          if (!x) return;
          stage(`正在搜「${x.w}」…`);
          try {
            const params = feed.searchParams({keyword: x.w, page: x.page, order, days, duration});
            const j = await getJSON(`${feed.SEARCH}?${feed.signWbi(params, signed)}`, ctl.signal);
            if (j.code !== 0 || !j.data || !Array.isArray(j.data.result) && Number(j.data.numResults) !== 0) {
              throw new FeedError('search', '这次 B 站搜索未成功，请重试。');
            }
            const items = Array.isArray(j.data.result) ? j.data.result : [], pages = Number(j.data.numPages);
            x.page++;
            x.out = !items.length || x.page > PAGES_PER_WORD || pages > 0 && x.page > pages;
            for (const c of feed.searchCards(items.slice(0, 60), st.seen)) {
              if (c.seconds < min || c.seconds > max || duration && !c.seconds) continue;
              if (days && (!c.pubdate || Date.now() - c.pubdate * 1000 > days * 86400000)) continue;
              if (!bad.some(w => w && wordKey(c.title).includes(w))) st.candidates.push(c);
            }
          } catch (e) {
            if (ctl.signal.aborted) return;
            if (!failure || e.code === 'blocked') failure = e;
            if (e.code === 'blocked') ctl.abort();
          } finally { x.busy = false; }
          if (!failure && st.candidates.length < RANK_SIZE && st.words.some(w => !w.out)) await sleep(GAP_MS);
        }
      };
      signal.addEventListener('abort', cancel, {once: true});
      try {
        await Promise.all([lane(0), lane(1)]);
        signal.throwIfAborted();
        if (failure && (!st.candidates.length || failure.code === 'blocked')) throw failure;
      } finally { signal.removeEventListener('abort', cancel); }
    }

    async function rank(list) {
      const r = await client.request({type: 'ai-feed-rank', query: modelQuery, plan: {intent: st.plan.intent},
        cards: list.map(c => ({title: c.title, author: c.author, duration: c.duration, views: c.views, date: c.date, tags: c.tags}))}, signal);
      signal.throwIfAborted();
      if (!r?.ok || !Array.isArray(r.picks)) {
        if (['no-config', 'disabled', 'no-permission', 'gone'].includes(r?.code)) throw new FeedError(r.code, r.error || 'AI 助手暂时不可用。');
        st.rankFallback = true;
        st.note = 'AI 排序暂不可用，部分结果按 B 站搜索顺序展示。';
        return list;
      }
      return r.picks.map(([i, p]) => list[i] && {...list[i], why: p.why, score: p.score}).filter(Boolean).sort((a, b) => b.score - a.score);
    }

    async function replan(manual) {
      if (st.used.length >= MAX_WORDS || !manual && st.replans >= 2) return false;
      if (!manual) st.replans++;
      stage('正在生成新搜索词…');
      const r = await client.request({type: 'ai-feed-plan', query: modelQuery, used: st.used}, signal, 60000);
      signal.throwIfAborted();
      if (!r?.ok || !r.plan) throw new FeedError(r?.code || 'plan', r?.error || '没能生成新搜索词，请重试。');
      const fresh = addWords(r.plan.keywords);
      if (!fresh.length) { st.replans = 2; return false; }
      if (manual) { st.words = fresh; st.cursor = 0; st.pool = []; st.candidates = []; st.replans = 0; }
      else st.words.push(...fresh);
      st.plan = {...st.plan, avoid: [...new Set([...st.plan.avoid, ...r.plan.avoid])]};
      return true;
    }
    return src;
  }

  const FILTERS = [
    {key: 'order', label: '排序', options: [['', 'AI 决定'], ['totalrank', '综合'], ['click', '播放最多'], ['pubdate', '最新发布']]},
    {key: 'days', label: '发布时间', options: [['', 'AI 决定'], ['0', '不限'], ['7', '近 7 天'], ['30', '近 30 天'], ['90', '近 90 天'], ['365', '近一年']]},
    {key: 'duration', label: '时长', options: [['', 'AI 决定'], ['0', '不限'], ['1', '10 分钟内'], ['2', '10–30 分钟'], ['3', '30–60 分钟'], ['4', '1 小时以上']]}
  ];

  async function startTheme(q) {
    q = String(q || '').trim().slice(0, 100);
    const h = home();
    if (!q || !h?.available() || !s.aiEnabled || !s.aiFeed) return;
    pending?.controller.abort();
    const controller = new AbortController(), signal = controller.signal;
    const job = {controller, q, source: null};
    pending = job; state = 'planning'; draft = q; message = ''; paint();
    const chosen = {...prefs};
    const clauses = FILTERS.filter(f => chosen[f.key]).map(f => f.label + '：' + f.options.find(([v]) => v === chosen[f.key])[1]);
    const modelQuery = [q, ...clauses].join('，');
    try {
      status = await send({type: 'ai-status'});
      signal.throwIfAborted();
      if (!status?.ok) throw new FeedError('gone', '扩展后台暂时没有回应，请重试。');
      if (!status.enabled || !status.configured || !status.granted) { state = 'setup'; return; }
      if (Date.now() < searchUntil) throw blocked();
      const r = await client.request({type: 'ai-feed-plan', query: modelQuery, used: []}, signal, 60000);
      signal.throwIfAborted();
      if (!r?.ok || !r.plan) throw new FeedError(r?.code || 'plan', r?.error || 'AI 没有给出搜索计划。');
      const plan = {...r.plan};
      for (const {key} of FILTERS) if (chosen[key]) plan[key] = key === 'order' ? chosen[key] : Number(chosen[key]);
      const src = makeSource(q, modelQuery, plan, controller);
      job.source = src;
      const first = await h.prepare(src);
      signal.throwIfAborted();
      if (!first.cards.length) throw new FeedError('empty', first.blocked ? '搜到的视频被你的屏蔽规则过滤了。' : '没有找到符合这个主题和筛选条件的视频。');
      if (!h.setSource(src, first)) return;
      active = src; state = 'active'; draft = ''; remember(q);
      const top = hostEl.getBoundingClientRect().top + scrollY - 72;
      if (Math.abs(scrollY - top) > 40) scrollTo({top, behavior: ui.reduced?.matches ? 'auto' : 'smooth'});
    } catch (e) {
      if (!signal.aborted) { state = 'error'; message = e.message || '没能加载这个主题，请重试。'; }
    } finally {
      if (pending === job) {
        pending = null;
        if (!job.source || active !== job.source) controller.abort();
        if (state === 'planning') state = active ? 'active' : 'idle';
        paint();
      }
    }
  }
  function cancelPending() {
    if (!pending) return;
    const {controller} = pending;
    pending = null; controller.abort();
    state = active ? 'active' : 'idle'; message = '';
    paint();
  }
  function stopTheme() {
    cancelPending();
    active?.stop(); active = null; state = 'idle'; message = ''; draft = '';
    if (home()?.source()) home().setSource(null);
    paint();
  }
  function remember(q) {
    recent = [q, ...recent.filter(x => x !== q)].slice(0, 6);
    chrome.storage.local.set({[RECENT_KEY]: recent}).catch(() => {});
  }

  /* ---------- the bar ---------- */
  const CSS = `
:host{all:initial;display:block;margin:12px 0 14px}
:host([hidden]){display:none!important}
${ui.scoped('.root')}
*{box-sizing:border-box;margin:0}[hidden]{display:none!important}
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
.now{flex:1 1 100%;display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;min-width:0}
.now b{font-size:16px;font-weight:700;color:var(--btr-brand-text)}
.now span{color:var(--btr-text2)}
.words{flex:1 1 100%;display:flex;flex-wrap:wrap;gap:4px 6px;font-size:12px}
.words a{padding:1px 8px;border-radius:999px;background:var(--btr-soft);color:var(--btr-text2);text-decoration:none}
.words a:hover,.words a:focus-visible{color:var(--btr-brand-text);text-decoration:underline}
.words a.out{opacity:.65}
.btn{flex:none;display:inline-flex;align-items:center;height:30px;padding:0 13px;border:1px solid var(--btr-line);border-radius:999px;background:var(--btr-bg);color:var(--btr-text2);font:inherit;font-size:12.5px;white-space:nowrap;text-decoration:none}
.btn:hover{border-color:var(--btr-brand);color:var(--btr-brand-text)}
.btn:disabled{opacity:.55;cursor:default}
.filter-pane{flex:1 1 100%;display:flex;flex-wrap:wrap;gap:8px 14px;padding:4px 0}
.filter-pane label{display:flex;align-items:center;gap:6px;color:var(--btr-text2);font-size:12px}
select{max-width:100%;height:28px;border:1px solid var(--btr-line);border-radius:7px;background:var(--btr-bg2);color:var(--btr-text1);font:inherit}
.msg{flex:1 1 100%;font-size:12.5px;color:var(--btr-text2)}
.msg.err{color:var(--btr-danger)}
.msg .btn{margin-left:8px;height:26px}
@media(max-width:700px){form{flex-basis:calc(100% - 36px)}.bar{padding:10px}.bar.on form{flex-basis:100%}}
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
    hostEl = document.createElement('btr-ai-topics'); hostEl.id = 'btr-ai-feed'; hostEl.dataset.btrFlowOwned = '';
    const sh = hostEl.attachShadow({mode: 'open'}), st = document.createElement('style'); st.textContent = CSS;
    rootEl = h('div', 'root');
    const bar = h('div', 'bar');
    rootEl.append(bar); sh.append(st, rootEl);
    els = {bar};
    ui.onTheme(d => rootEl.classList.toggle('dark', d));
    rootEl.addEventListener('click', e => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const a = b.dataset.act;
      if (a === 'chip') startTheme(b.dataset.q);
      else if (a === 'more') home()?.kick(true);
      else if (a === 'exit') stopTheme();
      else if (a === 'cancel') cancelPending();
      else if (a === 'settings') send({type: 'ai-open-settings'});
      else if (a === 'filters') {
        filtersOpen = !filtersOpen;
        els.filterPane.hidden = !filtersOpen; b.setAttribute('aria-expanded', String(filtersOpen));
      }
    });
    rootEl.addEventListener('submit', e => {
      e.preventDefault();
      startTheme(draft || active?.query);
    });
    for (const t of ['keydown', 'keyup', 'keypress']) sh.addEventListener(t, e => e.stopPropagation());
  }

  function paintProgress() {
    if (!els?.progress) return;
    const {progress, words, more} = els;
    const src = pending?.source || active;
    const text = pending ? src?.stage() || '正在生成搜索词…' : active?.stage() || active?.note() || '';
    if (progress.textContent !== text) progress.textContent = text;
    progress.hidden = !text;
    if (more) more.disabled = !!pending || !!active?.stage();
    if (!words) return;
    const entries = active?.words() || [], key = JSON.stringify(entries);
    if (words.dataset.key === key) return;
    words.dataset.key = key;
    words.replaceChildren();
    for (const entry of entries) {
      const link = h('a', entry.out ? 'out' : '', entry.word);
      link.href = searchUrl(entry.word); link.target = '_blank'; link.rel = 'noopener noreferrer';
      link.title = '在 B 站搜索：' + entry.word;
      words.append(link);
    }
  }

  function paint() {
    if (!els) return;
    const {bar} = els, prev = els.input;
    const focused = !!prev && rootEl.getRootNode().activeElement === prev;
    const caret = prev?.selectionStart;
    bar.replaceChildren(); bar.classList.toggle('on', !!active);
    const icon = h('span', 'spark'); icon.append(spark()); bar.append(icon);
    if (active) {
      const now = h('div', 'now');
      now.append(h('b', null, active.label));
      if (active.plan.intent) now.append(h('span', null, active.plan.intent));
      bar.append(now);
    }

    const form = h('form'), input = h('input');
    input.placeholder = active ? '换个想看的…' : '想看点什么？试试「悬疑破案」';
    input.setAttribute('aria-label', '想看的视频主题');
    input.maxLength = 100; input.value = draft; input.enterKeyHint = 'search';
    input.addEventListener('input', () => { draft = input.value; go.disabled = !draft.trim() && !active; });
    const go = h('button', 'go', active ? '换主题' : '找视频');
    go.type = 'submit'; go.disabled = !draft.trim() && !active;
    const filters = btn('筛选', 'filters');
    filters.setAttribute('aria-expanded', String(filtersOpen)); filters.setAttribute('aria-controls', 'topic-filters');
    els.input = input; els.more = null; els.words = null;
    form.append(input, go);
    bar.append(form, filters);
    if (active) {
      els.more = btn('换搜索词', 'more');
      bar.append(els.more, btn('回到推荐', 'exit'));
    }
    if (pending) bar.append(btn('取消', 'cancel'));
    els.filterPane = h('div', 'filter-pane'); els.filterPane.id = 'topic-filters'; els.filterPane.hidden = !filtersOpen;
    for (const {key, label, options} of FILTERS) {
      const field = h('label', null, label), select = h('select');
      for (const [value, name] of options) { const opt = h('option', null, name); opt.value = value; select.append(opt); }
      select.value = prefs[key];
      select.addEventListener('change', () => { prefs[key] = select.value; go.textContent = active ? '应用' : '找视频'; });
      field.append(select); els.filterPane.append(field);
    }
    bar.append(els.filterPane);
    if (active) { els.words = h('div', 'words'); els.words.setAttribute('aria-label', 'B 站搜索词'); bar.append(els.words); }
    els.progress = h('p', 'msg'); els.progress.setAttribute('role', 'status'); bar.append(els.progress);

    if (state === 'setup') {
      const m = h('div', 'msg', status?.problem || (status?.enabled === false ? '请先开启 AI 助手。' : `请先授权访问 ${status?.host || '模型接口'}。`));
      m.append(btn('去设置', 'settings')); bar.append(m);
    }
    if (state === 'error') {
      const m = h('div', 'msg err', message); m.setAttribute('role', 'alert');
      const search = h('a', 'btn', '在 B 站直接搜');
      search.href = searchUrl(draft || active?.query || ''); search.target = '_blank'; search.rel = 'noopener noreferrer';
      m.append(search); bar.append(m);
    }
    if (!active && !pending) {
      const chips = h('div', 'chips');
      for (const q of recent.filter(q => !CHIPS.some(([l]) => l === q)).slice(0, 3)) chips.append(btn(q, 'chip', 'chip recent', {q}));
      for (const [label, q] of CHIPS) { const b = btn(label, 'chip', 'chip', {q: label}); b.title = q; chips.append(b); }
      bar.append(chips);
    }
    paintProgress();
    if (focused) { input.focus({preventScroll: true}); if (caret != null) input.setSelectionRange(caret, caret); }
  }

  function sync() {
    if (!alive()) { clearInterval(timer); return; }
    const hf = home(), want = !!hf?.available() && s.aiEnabled && s.aiFeed;
    if (!want) {
      if (active || pending) stopTheme();
      hostEl?.remove();
      return;
    }
    ensure();
    if (active && hf.source() !== active) { active.stop(); active = null; state = pending ? 'planning' : 'idle'; paint(); }
    const ref = hf.place();
    if (ref && hostEl.nextElementSibling !== ref) { ref.before(hostEl); if (!els.input) paint(); }
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ch[COOLDOWN]) searchUntil = Math.max(searchUntil, Number(ch[COOLDOWN].newValue) || 0);
      if (area === 'sync' && (ch.aiEnabled || ch.aiFeed)) {
        s = core.settings({...s, ...Object.fromEntries(['aiEnabled', 'aiFeed'].filter(k => ch[k]).map(k => [k, ch[k].newValue]))});
        sync();
      }
    });
    Promise.all([chrome.storage.sync.get(core.defaults), chrome.storage.local.get([RECENT_KEY, COOLDOWN])]).then(([v, l]) => {
      s = core.settings(v);
      searchUntil = Math.max(searchUntil, Number(l[COOLDOWN]) || 0);
      recent = (Array.isArray(l[RECENT_KEY]) ? l[RECENT_KEY] : []).filter(x => typeof x === 'string').slice(0, 6);
      sync();
    }).catch(() => {});
  } catch (_) { /* extension context already gone */ }
  const timer = setInterval(sync, 1000);
  addEventListener('pagehide', stopTheme);
  globalThis.__BTR_AI_FEED__ = Object.freeze({start: startTheme, stop: stopTheme, get state() { return state; }, get label() { return active?.label || ''; }});
})();
