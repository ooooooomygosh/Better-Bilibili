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
    ['美食探店', '想看实地试吃、有菜品和价格参考的美食探店'], ['悬疑破案', '想看悬疑推理和真实案件解说'],
    ['硬核科普', '想看有清晰讲解的硬核科普'], ['轻松下饭', '想看轻松好笑、吃饭时可以随时停下的视频']
  ];
  const client = globalThis.__BTR_AI_CLIENT__, adaptive = globalThis.__BTR_ADAPTIVE__;
  if (!client || !adaptive) return;
  const RECENT_KEY = 'aiFeedRecent', COOLDOWN = 'aiFeedSearchUntil';
  // A theme asked for in AI 模式 (ai-mode.js) on another page: it opens the homepage and leaves the words here.
  const PENDING_KEY = 'btr-ai-feed-pending';
  let pendingChecked = false;
  const PAGES_PER_WORD = 3, GAP_MS = 500, RANK_SIZE = 36, MAX_WORDS = 48;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let s = core.settings({}), status = null, hostEl = null, rootEl = null, els = null;
  let state = 'idle', active = null, pending = null, message = '', recent = [], draft = '';
  let openPanel = '', prefs, searchUntil = 0;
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
  async function checkSearch(signal, withKeys = false) {
    const saved = await chrome.storage.local.get(withKeys ? ['flowWbiKeys', COOLDOWN, 'flowAdaptive'] : [COOLDOWN, 'flowAdaptive']).catch(() => ({}));
    signal.throwIfAborted();
    searchUntil = Math.max(searchUntil, Number(saved[COOLDOWN]) || 0);
    if (Date.now() < searchUntil) throw blocked();
    if (Date.now() < Number(saved.flowAdaptive?.openUntil)) throw new FeedError('blocked', '首页推荐仍在冷却，请稍后再搜。');
    return saved;
  }
  async function searchKeys(signal) {
    const saved = await checkSearch(signal, true);
    const cached = keys || saved.flowWbiKeys;
    if (cached && Date.now() - cached.at < 12 * 3600000 && [cached.img, cached.sub].every(v => /^[0-9a-f]{32}$/.test(v))) return (keys = cached);
    const k = feed.keysFromNav(await getJSON(feed.NAV, signal));
    if (!k) throw new FeedError('wbi', '没拿到 B 站的搜索签名，请重试。');
    keys = {...k, at: Date.now()};
    chrome.storage.local.set({flowWbiKeys: keys}).catch(() => {});
    return keys;
  }

  function makeSource(q, modelQuery, chosen, firstPlan, controller) {
    const signal = controller.signal;
    const st = {plan: firstPlan, words: [], used: [], searched: new Set(), cursor: 0, seen: new Set(), candidates: [], pool: [],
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
      label: firstPlan.label, query: q, chosen, key: requestKey(q, chosen), signal,
      get plan() { return st.plan; },
      stage: () => st.stage,
      note: () => st.note,
      onStage: null,
      words: () => [...st.searched],
      suggest(title) { if (active === src) suggestTopic(title); },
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
      const bad = [...avoid.map(wordKey), ...excludeTerms(chosen.exclude)];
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
          st.searched.add(x.w);
          stage('正在 B 站搜索…');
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
      await checkSearch(signal);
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
    {key: 'order', label: '排序', options: [['', '随主题'], ['totalrank', '综合'], ['click', '播放最多'], ['pubdate', '最新发布']]},
    {key: 'days', label: '发布时间', options: [['', '随主题'], ['0', '不限'], ['7', '近 7 天'], ['30', '近 30 天'], ['90', '近 90 天'], ['180', '近半年'], ['365', '近一年']]},
    {key: 'duration', label: '时长', options: [['', '随主题'], ['0', '不限'], ['1', '10 分钟内'], ['2', '10–30 分钟'], ['3', '30–60 分钟'], ['4', '1 小时以上']]}
  ];
  const fieldName = (descriptor, value) => descriptor.options.find(([v]) => v === String(value))?.[1];
  const topicText = value => typeof value === 'string' ? value.trim().slice(0, 100) : '';
  const excludeTerms = value => [...new Set(String(value || '').split(/[,，、\n]+/).map(wordKey).filter(Boolean))].slice(0, 12);
  function normalizePrefs(input) {
    const value = Object.fromEntries(FILTERS.map(f => [f.key, fieldName(f, input?.[f.key]) ? String(input[f.key]) : '']));
    value.exclude = typeof input?.exclude === 'string' ? input.exclude.slice(0, 120).trim() : '';
    return value;
  }
  function normalizeHistory(entries) {
    return (Array.isArray(entries) ? entries : []).flatMap(entry => {
      const query = topicText(typeof entry === 'string' ? entry : entry?.query);
      return query ? [{query, chosen: normalizePrefs(entry?.chosen)}] : [];
    }).slice(0, 6);
  }
  const requestKey = (q, chosen) => JSON.stringify([wordKey(q), ...FILTERS.map(({key}) => chosen[key]), excludeTerms(chosen.exclude).sort()]);
  prefs = normalizePrefs();

  function suggestTopic(title) {
    if (!title || !els) return;
    closeDisclosure();
    draft = topicText(`想看类似《${title.slice(0, 80)}》的视频`);
    paint();
    els.input.scrollIntoView({block: 'center'});
    focusEntry(draft);
    els.input.setSelectionRange(draft.length, draft.length);
  }

  async function startTheme(q) {
    q = topicText(q);
    const h = home();
    if (!q || !h?.available() || !s.aiEnabled || !s.aiFeed) return;
    const chosen = normalizePrefs(prefs), key = requestKey(q, chosen);
    if (pending?.key === key) return;
    if (active?.key === key) {
      cancelPending(); state = 'active'; draft = ''; message = ''; paint();
      return;
    }
    pending?.controller.abort();
    const controller = new AbortController(), signal = controller.signal;
    const job = {controller, q, key, source: null};
    pending = job; state = 'planning'; draft = q; message = ''; paint();
    const clauses = FILTERS.filter(f => chosen[f.key]).map(f => f.label + '：' + fieldName(f, chosen[f.key]));
    const modelQuery = [q, ...clauses].join('，');
    try {
      const checked = await send({type: 'ai-status'});
      signal.throwIfAborted();
      status = checked;
      if (!status?.ok) throw new FeedError('gone', '扩展后台暂时没有回应，请重试。');
      if (!status.enabled || !status.configured || !status.granted) { state = 'setup'; return; }
      await checkSearch(signal);
      const r = await client.request({type: 'ai-feed-plan', query: modelQuery, used: []}, signal, 60000);
      signal.throwIfAborted();
      if (!r?.ok || !r.plan) throw new FeedError(r?.code || 'plan', r?.error || 'AI 没有给出搜索计划。');
      const plan = {...r.plan};
      for (const {key} of FILTERS) if (chosen[key]) plan[key] = key === 'order' ? chosen[key] : Number(chosen[key]);
      const src = makeSource(q, modelQuery, chosen, plan, controller);
      job.source = src;
      const first = await h.prepare(src);
      signal.throwIfAborted();
      if (!first.cards.length) throw new FeedError('empty', first.blocked ? '搜到的视频被你的屏蔽规则过滤了。' : '没有找到符合这个主题和筛选条件的视频。');
      if (!h.setSource(src, first)) return;
      active = src; state = 'active'; remember(q, chosen);
      if (draft === q) draft = '';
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
    active?.stop(); active = null; state = 'idle'; message = ''; draft = ''; openPanel = ''; prefs = normalizePrefs();
    if (home()?.source()) home().setSource(null);
    paint();
  }
  function remember(query, chosen) {
    const key = requestKey(query, chosen);
    recent = [{query, chosen}, ...recent.filter(entry => requestKey(entry.query, entry.chosen) !== key)].slice(0, 6);
    chrome.storage.local.set({[RECENT_KEY]: recent}).catch(() => {});
  }

  /* ---------- the topic workspace ---------- */
  const CSS = `
:host{all:initial;display:block;min-width:0;margin:12px 0 16px}
${ui.scoped('.root')}
*{box-sizing:border-box;margin:0}[hidden]{display:none!important}
.root{--accent:var(--btr-brand);--tint:var(--btr-brand-soft);--ink:var(--btr-brand-text);--muted:var(--btr-text2);--line:var(--btr-line);
  font:14px/1.45 var(--btr-font);color:var(--btr-text1);-webkit-font-smoothing:antialiased;container-type:inline-size}
.surface{max-width:1480px;background:var(--btr-bg);border:1px solid var(--line);border-radius:var(--btr-r-lg);padding:12px 14px 12px 16px;box-shadow:0 1px 2px rgba(0,0,0,.03);transition:border-color var(--btr-mid) ease}
.surface[data-active]{border-color:var(--btr-brand-ring);background:linear-gradient(100deg,var(--tint) 0%,var(--btr-bg) 42%)}
.top,.context,.disclosure,.notice{width:100%}
.top{display:grid;grid-template-columns:minmax(150px,.62fr) minmax(290px,2.4fr) auto;align-items:center;gap:10px 16px}
.identity{display:flex;align-items:center;gap:10px;min-width:0}
.mark{width:36px;height:36px;display:grid;place-items:center;flex:none;border-radius:12px;background:linear-gradient(135deg,#ff8cb0,var(--btr-brand-fill));color:#fff;box-shadow:0 4px 12px -4px color-mix(in srgb,var(--btr-brand) 70%,transparent)}
.mark svg{width:18px;height:18px}
svg{width:17px;height:17px;flex:none}
.identity-text{display:grid;min-width:0}
.identity-text h2{font-size:15px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.surface[data-active] h2{color:var(--ink)}
.identity-text small{font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
form{min-width:0;display:flex;align-items:center;gap:6px;height:44px;padding:4px 4px 4px 4px;border:1px solid var(--line);border-radius:999px;background:var(--btr-bg2);transition:border-color var(--btr-fast) ease,box-shadow var(--btr-fast) ease}
form:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px var(--btr-brand-soft);background:var(--btr-bg)}
input,select{min-width:0;background:var(--btr-bg2);color:var(--btr-text1);font:inherit;border:1px solid var(--line);border-radius:8px;padding:0 10px}
form input{flex:1;height:34px;padding-inline:14px 6px;border:0;border-radius:999px;background:transparent;font-size:14.5px}
form input:focus-visible{outline:0}
input::placeholder{color:var(--btr-text3)}
select{height:38px;width:100%;padding-inline:9px}
button,.link{min-height:35px;display:inline-flex;align-items:center;justify-content:center;gap:6px;border:0;border-radius:8px;padding:0 10px;font:inherit;font-weight:560;color:var(--muted);background:transparent;white-space:nowrap;cursor:pointer;text-decoration:none}
button:hover,.link:hover,button[aria-expanded=true]{color:var(--ink);background:var(--tint)}
button:focus-visible,.link:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button:disabled{opacity:.52;cursor:default}
.primary{min-height:36px;padding-inline:18px;border-radius:999px;background:var(--btr-brand-fill);color:var(--btr-on-brand);font-weight:650}
.primary:hover{background:var(--btr-brand-fill-hover);color:var(--btr-on-brand)}
.primary:disabled,.primary:disabled:hover{opacity:1;background:var(--btr-soft2);color:var(--btr-text3)}
form .primary{min-height:34px;flex:none}
.outline{border:1px solid var(--line);min-height:44px;padding-inline:14px;border-radius:999px;color:var(--btr-text1);background:var(--btr-bg)}
.context{display:flex;align-items:center;gap:4px 8px;flex-wrap:wrap;margin-top:10px;color:var(--muted);font-size:12px}
.context button{min-height:28px;font-size:12px}
.context .aside::before{content:"试试";margin-right:2px;color:var(--btr-text3)}
.context .sample{background:var(--btr-bg);border:1px solid var(--line);border-radius:999px;padding-inline:12px;color:var(--btr-text1);font-weight:500}
.context .sample:hover{background:var(--tint);border-color:var(--btr-brand-ring);color:var(--ink)}
.context .active-meta>span{display:inline-flex;align-items:center;min-height:24px;padding:0 9px;border-radius:999px;background:var(--btr-soft);color:var(--btr-text2)}
.context .active-meta>span:empty{display:none}
.context .active-meta{display:flex;align-items:center;gap:2px 8px;flex-wrap:wrap;min-width:0;flex:1}
.context .filters-summary{overflow-wrap:anywhere}
.context .return{margin-inline-start:auto;border:1px solid var(--line);border-radius:999px;padding-inline:12px;color:var(--btr-text1)}
.context .return::before{content:"×" / "";font-size:15px;line-height:1;margin-right:1px;color:var(--btr-text3)}
.context .aside{display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px;max-width:100%;min-width:0}
.notice{margin-top:9px;font-size:13px;color:var(--muted)}
.progress,.problem{display:flex;align-items:center;gap:5px 9px;flex-wrap:wrap}
.progress .tick{width:9px;height:9px;border:2px solid var(--accent);border-right-color:transparent;border-radius:50%;animation:spin .8s linear infinite}
.progress[data-busy] .stage{color:var(--ink)}
.problem{border-inline-start:2px solid var(--accent);padding-inline-start:8px;margin-top:4px}
.problem p{overflow-wrap:anywhere}
.problem .link,.problem button{min-height:28px}
.disclosure{margin-top:12px;border-top:1px solid var(--line);padding-top:12px;color:var(--muted);font-size:13px}
.criteria{display:grid;grid-template-columns:repeat(3,minmax(86px,160px)) minmax(170px,1fr) auto;align-items:end;gap:10px 12px}
.criteria label{display:grid;min-width:0;gap:4px}
.criteria input{height:38px}
.criteria .actions{display:flex;align-items:center;gap:4px}
.disclosure h3{font-size:13px;font-weight:620;color:var(--btr-text1);margin-bottom:5px}
.disclosure p{overflow-wrap:anywhere}
.terms{display:flex;align-items:center;gap:3px 6px;flex-wrap:wrap;margin:5px 0}
.terms a{min-height:27px;padding-inline:8px;background:var(--btr-bg2)}
.recent-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,155px),1fr));gap:5px}
.recent-list button{display:grid;justify-content:start;justify-items:start;gap:1px;min-width:0;padding:6px 9px;border:1px solid var(--line);color:var(--btr-text1);text-align:left}
.recent-list button span,.recent-list button small{max-width:100%;overflow:hidden;text-overflow:ellipsis}
.recent-list button small{color:var(--muted);font-size:12px;font-weight:400}
.recent-head{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:5px}
.recent-head h3{margin:0}
@container(max-width:960px){.criteria{grid-template-columns:repeat(3,minmax(0,1fr))}.criteria .exclude{grid-column:span 2}.criteria .actions{flex-wrap:wrap;justify-content:flex-end}}
@container(max-width:640px){.surface{padding:11px 12px}.outline{min-height:40px}.top{grid-template-columns:minmax(0,1fr) auto;gap:9px 8px}.top form{grid-row:2;grid-column:1/-1}.top .filter{grid-column:2;grid-row:1}.context{gap:3px 6px}.context .return{margin-inline-start:0}.context .active-meta{flex-basis:100%}.criteria .exclude,.criteria .actions{grid-column:1/-1}.criteria .actions{justify-content:flex-start}}
@container(max-width:420px){.criteria{grid-template-columns:repeat(2,minmax(0,1fr))}.criteria .exclude{grid-column:auto}}
@media(pointer:coarse){button,.link,input,select,.context button,.problem button,.problem .link,.terms a{min-height:44px}}
@media(prefers-reduced-motion:reduce){.progress .tick{animation:none}}
.lead{display:none}
/* ---------- 场记 (:host([data-slate])): one quiet strip under the masthead ----------
 * The masthead's field is the one place to ask (home-enhancer.js); this strip only reports: the theme (a pink dot is
 * the only accent), its filters, progress or a problem, and the few controls that act on it. No card, no gradient, no
 * second input; the panels it opens are wells, not surfaces. It arrives in place (opacity only). */
:host([data-slate]){margin:0 0 8px}
:host([data-slate]) .root{--accent:var(--sl-ink);--tint:var(--sl-state-hover);--ink:var(--sl-ink);--muted:var(--sl-ink-3);--line:var(--sl-rule);
  font:400 13px/20px var(--sl-sans,var(--btr-font));color:var(--sl-ink-2)}
:host([data-slate]) .surface,:host([data-slate]) .surface[data-active]{max-width:none;display:flex;flex-wrap:wrap;align-items:center;gap:8px 4px;min-height:48px;padding:8px 0;
  border:0;border-radius:0;background:none;box-shadow:none;animation:btr-in var(--sl-dur-2,180ms) var(--sl-ease-out,ease) both}
:host([data-slate]) :is(.top,.context){display:contents}
:host([data-slate]) :is(.identity,.aside){display:none!important}
/* The field: only while a theme is on, when the masthead (and its field) has stepped aside; asking again starts here. */
:host([data-slate]) .surface:not([data-active]) form{display:none}
:host([data-slate]) form{order:2;width:240px;height:32px;gap:0;padding:0 2px 0 12px;border:0;border-radius:var(--sl-r-full,999px);background:var(--sl-fill-well);box-shadow:none;
  transition:width var(--sl-dur-2,180ms) var(--sl-ease-out,ease)}
:host([data-slate]) form:focus-within{width:340px;border:0;background:var(--sl-fill-well);box-shadow:inset 0 0 0 1px color-mix(in oklab,var(--sl-ink) 28%,transparent)}
:host([data-slate]) form input{height:32px;padding:0;border:0;background:none;box-shadow:none;font-size:13px}
:host([data-slate]) form input:focus-visible{outline:0!important}
:host([data-slate]) form .primary{height:28px;min-height:28px;padding:0 10px;border-radius:var(--sl-r-full,999px);background:transparent;color:var(--sl-ink-2);font-size:12px}
:host([data-slate]) form .primary:hover{background:var(--sl-state-hover);color:var(--sl-ink)}
:host([data-slate]) form .primary:disabled,:host([data-slate]) form .primary:disabled:hover{background:transparent;color:var(--sl-ink-4)}
:host([data-slate]) .context .active-meta{order:1;flex:0 1 auto;gap:4px 12px;margin-inline-end:8px}
:host([data-slate]) .lead{display:inline-flex;align-items:center;gap:8px;min-width:0;max-width:24em;font:600 15px/24px var(--sl-sans,var(--btr-font));color:var(--sl-ink);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
:host([data-slate]) .lead::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--sl-pink)}
:host([data-slate]) .context .active-meta>span.filters-summary{min-height:0;padding:0;background:none;color:var(--sl-ink-3)}
:host([data-slate]) .notice{order:3;flex:1 1 220px;margin:0;font-size:13px;color:var(--sl-ink-3)}
:host([data-slate]) .filter{order:4}
:host([data-slate]) .history{order:5}
:host([data-slate]) .context .return{order:6;margin-inline-start:0}
:host([data-slate]) :is(button,.link){min-height:32px;height:32px;padding:0 12px;border:0;border-radius:var(--sl-r-full,999px);font:500 13px/20px var(--sl-sans,var(--btr-font));color:var(--sl-ink-2);background:transparent;
  transition:background-color var(--sl-dur-1,100ms) var(--sl-ease-out,ease),color var(--sl-dur-1,100ms) var(--sl-ease-out,ease)}
:host([data-slate]) :is(button,.link):hover{background:var(--sl-state-hover);color:var(--sl-ink)}
:host([data-slate]) :is(button,.link):active{background:var(--sl-state-press)}
:host([data-slate]) button[aria-expanded=true]{background:var(--sl-state-selected);color:var(--sl-ink)}
:host([data-slate]) :is(button,.link,input,select):focus-visible{outline:var(--sl-focus-ring,2px solid);outline-offset:var(--sl-focus-offset,2px)}
:host([data-slate]) .outline{min-height:32px;border:0;background:transparent;color:var(--sl-ink-2)}
:host([data-slate]) .filter svg{width:16px;height:16px}
:host([data-slate]) .context .return{border:0;padding-inline:8px 10px;color:var(--sl-ink-2)}
:host([data-slate]) .context .return::before{color:var(--sl-ink-3)}
:host([data-slate]) .primary{background:var(--sl-ink);color:var(--sl-paper)}
:host([data-slate]) .primary:hover{background:color-mix(in oklab,var(--sl-ink) 86%,var(--sl-paper));color:var(--sl-paper)}
:host([data-slate]) .primary:disabled,:host([data-slate]) .primary:disabled:hover{background:var(--sl-fill-well);color:var(--sl-ink-4)}
:host([data-slate]) .progress{gap:4px 10px}
:host([data-slate]) .progress .tick{width:12px;height:12px;border:1.5px solid var(--sl-ink-3);border-right-color:transparent}
:host([data-slate]) .progress[data-busy] .stage{color:var(--sl-ink-2)}
:host([data-slate]) .problem{margin:0;padding:0;border:0;color:var(--sl-ink-2)}
:host([data-slate]) .problem::before{content:"";display:inline-block;width:6px;height:6px;flex:none;border-radius:50%;background:var(--sl-pink)}
:host([data-slate]) .disclosure{order:10;flex:1 0 100%;margin:0 0 4px;padding:16px;border:0;border-radius:var(--sl-r-l,12px);background:var(--sl-fill-well);color:var(--sl-ink-2);
  animation:btr-in var(--sl-dur-2,180ms) var(--sl-ease-out,ease) both}
:host([data-slate]) .disclosure h3{font:600 13px/20px var(--sl-sans,var(--btr-font));color:var(--sl-ink)}
:host([data-slate]) :is(input,select){height:32px;border:0;border-radius:var(--sl-r-m,8px);background:var(--sl-card);color:var(--sl-ink);box-shadow:var(--sl-shadow-raise)}
:host([data-slate]) input::placeholder{color:var(--sl-ink-4)}
:host([data-slate]) .criteria{gap:12px 16px}
:host([data-slate]) .criteria label{font-size:12px;line-height:16px;color:var(--sl-ink-3);gap:6px}
:host([data-slate]) .terms a{background:var(--sl-card)}
:host([data-slate]) .recent-list{gap:8px}
:host([data-slate]) .recent-list button{height:auto;min-height:48px;padding:6px 12px;border:0;border-radius:var(--sl-r-m,8px);background:var(--sl-card);color:var(--sl-ink);box-shadow:var(--sl-shadow-raise)}
:host([data-slate]) .recent-list button:hover{background:color-mix(in oklab,var(--sl-card) 94%,var(--sl-ink))}
:host([data-slate]) .recent-list button small{color:var(--sl-ink-3)}
@keyframes btr-in{from{opacity:0}}
@container(max-width:760px){:host([data-slate]) form,:host([data-slate]) form:focus-within{order:9;width:100%}}
@media(prefers-reduced-motion:reduce){:host([data-slate]) :is(.surface,.disclosure){animation:none}:host([data-slate]) :is(button,.link,form){transition:none}}
@keyframes spin{to{transform:rotate(360deg)}}`;
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  function button(label, act, cls, value) {
    const b = h('button', cls, label); b.type = 'button'; b.dataset.act = act;
    if (value != null) b.dataset.value = value;
    return b;
  }
  function glyph(kind) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
    for (const [key, value] of Object.entries({viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'})) svg.setAttribute(key, value);
    p.setAttribute('d', kind === 'filters' ? 'M4 8h16M4 16h16M8 6v4m8 4v4' : 'M12 3v6m-3-3h6m3 8v4m-2-2h4M6 13v4m-2-2h4');
    svg.append(p); return svg;
  }
  function searchLink(label) {
    const a = h('a', 'link', label); a.target = '_blank'; a.rel = 'noopener noreferrer'; return a;
  }
  function detailsToggle(label, name, cls) {
    const b = button(label, 'disclose', cls, name);
    b.setAttribute('aria-controls', `topic-${name}`);
    return b;
  }
  function subsection(name) {
    const section = h('div', 'disclosure'); section.id = `topic-${name}`; section.hidden = true; return section;
  }
  const searchQuery = () => topicText(draft) || active?.query || '';
  const filtersLabel = (chosen, defaults = false) => FILTERS.flatMap(f => {
    const value = chosen[f.key];
    return value !== '' && (defaults || String(value) !== '0') ? [fieldName(f, value)] : [];
  }).filter(Boolean).concat(excludeTerms(chosen.exclude).length ? [`排除 ${excludeTerms(chosen.exclude).length} 个标题词`] : []).join(' · ');
  function ensure() {
    if (hostEl) return;
    hostEl = document.createElement('btr-ai-topics'); hostEl.id = 'btr-ai-feed'; hostEl.dataset.btrFlowOwned = '';
    const sh = hostEl.attachShadow({mode: 'open'}), st = h('style', '', CSS);
    rootEl = h('div', 'root');
    const surface = h('section', 'surface'); surface.setAttribute('aria-label', 'AI 找视频');
    const top = h('div', 'top'), identity = h('div', 'identity'), mark = h('span', 'mark'), identityText = h('div', 'identity-text');
    const title = h('h2'), caption = h('small');
    mark.append(glyph()); identityText.append(title, caption); identity.append(mark, identityText);
    const form = h('form'), input = h('input'), go = h('button', 'primary', '找视频');
    input.setAttribute('aria-label', '想看的视频主题'); input.maxLength = 100; input.enterKeyHint = 'search';
    go.type = 'submit'; form.append(input, go);
    const filter = detailsToggle('筛选', 'filters', 'outline filter'); filter.prepend(glyph('filters'));
    top.append(identity, form, filter);

    const context = h('div', 'context'), examples = h('div', 'aside'), meta = h('div', 'active-meta');
    const summary = h('span', 'filters-summary'), detail = detailsToggle('搜索详情', 'details'), history = detailsToggle('最近专题', 'recent', 'history');
    // The theme's name on the 场记 strip (the card's title does that job in the classic look).
    const lead = h('strong', 'lead');
    const exit = button('回到推荐', 'exit', 'return');
    for (const [label, q] of CHIPS) { const sample = button(label, 'chip', 'sample', q); sample.title = q; examples.append(sample); }
    meta.append(lead, summary, detail); context.append(examples, meta, history, exit);

    const filterPane = subsection('filters'), criteria = h('div', 'criteria'), fields = {};
    for (const {key, label, options} of FILTERS) {
      const field = h('label', '', label), select = h('select');
      for (const [value, name] of options) { const opt = h('option', '', name); opt.value = value; select.append(opt); }
      select.addEventListener('change', () => { prefs[key] = select.value; paintDraft(); });
      fields[key] = select; field.append(select); criteria.append(field);
    }
    const excludeField = h('label', 'exclude', '屏蔽标题词'), exclude = h('input');
    exclude.placeholder = '例如 带货、预告'; exclude.maxLength = 120;
    exclude.addEventListener('input', () => { prefs.exclude = exclude.value; paintDraft(); });
    fields.exclude = exclude; excludeField.append(exclude);
    const actions = h('div', 'actions'), reset = button('重置', 'reset'), apply = button('应用筛选', 'apply', 'primary');
    actions.append(reset, apply); criteria.append(excludeField, actions); filterPane.append(criteria);

    const info = subsection('details'), intent = h('p'), words = h('div', 'terms'), more = button('换搜索词', 'more');
    words.setAttribute('aria-label', 'B 站搜索词');
    const openNative = searchLink('在 B 站直接搜');
    info.append(h('h3', '', '这批结果是怎么找到的'), intent, words, openNative, more);
    const saved = subsection('recent'), recentHead = h('div', 'recent-head'), topics = h('div', 'recent-list');
    recentHead.append(h('h3', '', '最近打开'), button('清除最近专题', 'clear-recent')); saved.append(recentHead, topics);

    const notice = h('div', 'notice'), progress = h('div', 'progress'), tick = h('span', 'tick'), stage = h('span', 'stage');
    tick.setAttribute('aria-hidden', 'true'); stage.setAttribute('role', 'status');
    const cancel = button('取消搜索', 'cancel'); progress.append(tick, stage, cancel);
    const problem = h('div', 'problem'), error = h('p'), setup = button('去设置', 'settings'), fallback = searchLink('在 B 站直接搜');
    error.setAttribute('role', 'alert'); problem.append(error, setup, fallback); notice.append(progress, problem);
    surface.append(top, context, notice, filterPane, info, saved); rootEl.append(surface); sh.append(st, rootEl);
    els = {surface, title, caption, lead, input, go, filter, context, examples, meta, summary, detail, history, exit,
      filterPane, fields, apply, reset, info, intent, words, openNative, more, saved, topics, notice, progress, tick, stage, cancel, problem, error, setup, fallback};
    ui.onTheme(d => rootEl.classList.toggle('dark', d));
    rootEl.addEventListener('click', click);
    form.addEventListener('submit', e => { e.preventDefault(); startTheme(searchQuery()); });
    input.addEventListener('input', () => { draft = input.value; paintDraft(); });
    sh.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !e.isComposing) {
        if (openPanel) closeDisclosure(true);
        else if (pending) { cancelPending(); focusEntry(); }
        else return;
        e.preventDefault();
      }
      e.stopPropagation();
    });
    paint();
  }

  /** Where focus goes when a control it was on goes away: the strip's own field, or under 场记 the masthead's. */
  function focusEntry(text) {
    if (hostEl?.hasAttribute('data-slate')) document.dispatchEvent(new CustomEvent('btr-ai-ask-focus', {detail: {text: typeof text === 'string' ? text : ''}}));
    else els?.input.focus({preventScroll: true});
  }
  function closeDisclosure(focus = false) {
    const toggle = {filters: els.filter, details: els.detail, recent: els.history}[openPanel];
    openPanel = ''; paintDisclosures();
    if (focus) toggle?.focus({preventScroll: true});
  }
  function click(e) {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const {act, value} = b.dataset;
    if (act === 'chip') { startTheme(value); focusEntry(); }
    else if (act === 'more') home()?.kick(true);
    else if (act === 'exit') { stopTheme(); focusEntry(); }
    else if (act === 'cancel') { cancelPending(); focusEntry(); }
    else if (act === 'settings') send({type: 'ai-open-settings'});
    else if (act === 'apply') { closeDisclosure(true); startTheme(searchQuery()); }
    else if (act === 'reset') { prefs = normalizePrefs(); paintDraft(); els.fields.order.focus(); }
    else if (act === 'disclose') { openPanel = openPanel === value ? '' : value; paintDisclosures(); }
    else if (act === 'clear-recent') {
      recent = []; closeDisclosure(); paint(); focusEntry();
      chrome.storage.local.set({[RECENT_KEY]: []}).catch(() => {});
    }
    else if (act === 'recent') {
      const saved = recent[Number(value)];
      if (saved) { prefs = normalizePrefs(saved.chosen); closeDisclosure(true); startTheme(saved.query); }
    }
  }
  function paintDisclosures() {
    for (const [name, region, tab] of [['filters', els.filterPane, els.filter], ['details', els.info, els.detail], ['recent', els.saved, els.history]]) {
      region.hidden = openPanel !== name; tab.setAttribute('aria-expanded', String(!region.hidden));
    }
    if (openPanel === 'details') paintWords();
  }
  function paintDraft() {
    const q = searchQuery(), changed = !!q && requestKey(q, normalizePrefs(prefs)) !== active?.key;
    els.go.disabled = !topicText(draft);
    els.apply.disabled = !changed;
    els.reset.disabled = !Object.values(prefs).some(Boolean);
    els.fallback.href = searchUrl(q);
    els.filter.setAttribute('title', filtersLabel(prefs, true) || '调整搜索条件');
    for (const [key, field] of Object.entries(els.fields)) if (field.value !== prefs[key]) field.value = prefs[key];
  }
  function paintWords() {
    const {words} = els, entries = active?.words() || [], key = JSON.stringify(entries);
    if (words.dataset.key === key) return;
    words.dataset.key = key;
    words.replaceChildren(...entries.map(word => {
      const link = searchLink(word); link.href = searchUrl(word); link.title = `在 B 站搜索「${word}」`;
      return link;
    }));
  }
  function paintProgress() {
    if (!els) return;
    const {notice, progress, stage, tick, more, cancel} = els, src = pending?.source || active;
    const running = !!pending || !!active?.stage();
    const text = pending ? (src?.stage() || '正在理解你的主题…') : (active?.stage() || active?.note() || '');
    const label = pending && active ? `${text} 当前仍显示「${active.label}」。` : text;
    if (stage.textContent !== label) stage.textContent = label;
    progress.hidden = !label; tick.hidden = !running; cancel.hidden = !pending;
    progress.toggleAttribute('data-busy', running);
    notice.hidden = progress.hidden && els.problem.hidden;
    more.disabled = running;
    if (openPanel === 'details') paintWords();
  }
  function paintRecent() {
    const key = JSON.stringify(recent);
    if (els.topics.dataset.key === key) return;
    els.topics.dataset.key = key;
    els.topics.replaceChildren(...recent.map((entry, index) => {
      const b = button('', 'recent', '', index), description = filtersLabel(entry.chosen, true);
      b.append(h('span', '', entry.query));
      if (description) b.append(h('small', '', description));
      return b;
    }));
  }
  function paint() {
    if (!els) return;
    const {title, caption, input, examples, meta, summary, history, exit, intent, openNative, problem, error, setup, fallback, detail, cancel} = els;
    const focus = rootEl.getRootNode().activeElement;
    const hasTopic = !!active;
    els.surface.toggleAttribute('data-active', hasTopic);
    title.textContent = active?.label || 'AI 找视频';
    els.lead.textContent = active?.label || ''; els.lead.title = active?.query || '';
    // 场记: the strip is there only while something runs, a theme is on, or there is a problem to read.
    hostEl.toggleAttribute('data-show', !!active || !!pending || state === 'error' || state === 'setup');
    title.title = active?.query || '';
    caption.textContent = hasTopic ? '当前专题' : ''; caption.hidden = !hasTopic;
    const slate = hostEl.hasAttribute('data-slate');
    input.placeholder = slate ? '换个主题' : hasTopic ? '输入新主题' : '例如：10 分钟内的城市探店';
    if (els.go.textContent !== (slate ? '找一批' : '找视频')) els.go.textContent = slate ? '找一批' : '找视频';
    if (input.value !== draft) input.value = draft;
    meta.hidden = !hasTopic; examples.hidden = hasTopic || !!pending;
    history.hidden = !recent.length; exit.hidden = !hasTopic;
    summary.textContent = hasTopic ? filtersLabel({...active.plan, exclude: active.chosen.exclude}) : '';
    intent.textContent = hasTopic ? `模型根据标题、标签等搜索信息判断相关性${active.plan.intent ? `。理解为「${active.plan.intent}」` : '。'}` : '';
    openNative.href = searchUrl(active?.query || '');
    problem.hidden = state !== 'setup' && state !== 'error'; setup.hidden = state !== 'setup';
    fallback.hidden = problem.hidden;
    const problemText = state === 'setup'
      ? (status?.problem || `请先在 AI 设置里${status?.configured ? '授权模型接口' : '配置对话模型'}。`)
      : state === 'error'
        ? `${message}${hasTopic ? ` 当前仍显示「${active.label}」。` : ''}` : '';
    if (error.textContent !== problemText) error.textContent = problemText;
    if (!hasTopic && openPanel === 'details') openPanel = '';
    paintDraft(); paintRecent(); paintDisclosures(); paintProgress();
    if ((focus === exit && exit.hidden) || (focus === cancel && cancel.hidden) || (focus === detail && !hasTopic) || (focus === els.go && els.go.disabled)) {
      focusEntry();
    }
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
    hostEl.toggleAttribute('data-slate', /(?:^|\s)home(?:\s|$)/.test(document.documentElement.getAttribute('data-btr-slate') || ''));
    if (!pendingChecked) {
      pendingChecked = true;
      let asked = null;
      try { asked = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null'); sessionStorage.removeItem(PENDING_KEY); } catch (_) {}
      if (asked && typeof asked.q === 'string' && Date.now() - Number(asked.at) < 60000) queueMicrotask(() => startTheme(asked.q));
    }
    if (active && hf.source() !== active) { active.stop(); active = null; state = pending ? 'planning' : 'idle'; paint(); }
    const ref = hf.place();
    // 场记: under the masthead (asking from its field moves nothing above the cards; while a theme is on the masthead
    // steps aside and the strip is the first line). The classic card keeps its place above the toolbar.
    const under = hostEl.hasAttribute('data-slate') && ref?.id === 'btr-flow-toolbar';
    if (ref && (under ? hostEl.previousElementSibling !== ref : hostEl.nextElementSibling !== ref)) { if (under) ref.after(hostEl); else ref.before(hostEl); if (!els.input) paint(); }
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ch[COOLDOWN]) searchUntil = Math.max(searchUntil, Number(ch[COOLDOWN].newValue) || 0);
      if (area === 'local' && ch[RECENT_KEY]) {
        recent = normalizeHistory(ch[RECENT_KEY].newValue);
        if (!recent.length && openPanel === 'recent') {
          const focused = rootEl.getRootNode().activeElement;
          const inHistory = els.saved.contains(focused) || focused === els.history;
          closeDisclosure();
          if (inHistory) focusEntry();
        }
        paint();
      }
      if (area === 'sync' && (ch.aiEnabled || ch.aiFeed)) {
        s = core.settings({...s, ...Object.fromEntries(['aiEnabled', 'aiFeed'].filter(k => ch[k]).map(k => [k, ch[k].newValue]))});
        sync();
      }
    });
    Promise.all([chrome.storage.sync.get(core.defaults), chrome.storage.local.get([RECENT_KEY, COOLDOWN])]).then(([v, l]) => {
      s = core.settings(v);
      searchUntil = Math.max(searchUntil, Number(l[COOLDOWN]) || 0);
      recent = normalizeHistory(l[RECENT_KEY]);
      sync();
    }).catch(() => {});
  } catch (_) { /* extension context already gone */ }
  const timer = setInterval(sync, 1000);
  addEventListener('pagehide', stopTheme);
  globalThis.__BTR_AI_FEED__ = Object.freeze({start: startTheme, stop: stopTheme, get state() { return state; }, get label() { return active?.label || ''; }});
})();
