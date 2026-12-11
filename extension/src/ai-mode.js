/* BiliThrottle 场记 — AI 模式: what the capsule's AI button (ui-kit.js, the trailing slot) opens.
 * Asked for through need.js ('ai-mode') when the button is hovered, focused or pressed; nothing here runs before.
 *
 * One popover under the capsule, hung like the quick panel (its right edge on the slot's, 8px under the capsule): the
 * second glass surface on the page, so the quick panel closes when it opens and it closes when the quick panel opens.
 * It only offers what the extension can do with the reader's own model settings (AI 设置; nothing paid, no key of ours):
 * - 找视频 (every page): one sentence becomes a homepage feed (ai-feed.js: plan, B 站 search with the reader's own
 *   session, re-rank). On the homepage it starts at once; elsewhere it opens the homepage with the words waiting.
 *   Four starting points and the recent themes; on the homepage, the theme now on and 回到推荐.
 * - 这个视频 (video pages): 速览, 分段大纲, 评论在聊什么, 问这个视频, which open the AI panel (ai-panel.js) on that tab.
 * - With AI off, not set up or not allowed to reach its endpoint: one line saying so and 去设置; nothing else is shown.
 * It arrives in place (opacity only, none with less motion); Esc or a click outside closes it and focus goes back to the
 * button. Light and dark come from the 场记 tokens.
 */
(function () {
  'use strict';
  if (window.top !== window || globalThis.__BTR_AI_MODE__) return;

  const RECENT_KEY = 'aiFeedRecent', PENDING_KEY = 'btr-ai-feed-pending';
  const CHIPS = [
    ['美食探店', '想看实地试吃、有菜品和价格参考的美食探店'], ['悬疑破案', '想看悬疑推理和真实案件解说'],
    ['硬核科普', '想看有清晰讲解的硬核科普'], ['轻松下饭', '想看轻松好笑、吃饭时可以随时停下的视频']
  ];
  const VIDEO_ACTS = [
    ['brief', '速览', '值不值得看，要点和时间点'],
    ['outline', '分段大纲', '按字幕分段，点时间就跳过去'],
    ['comments', '评论在聊什么', '把热评归成几种看法'],
    ['ask', '问这个视频', '照着字幕回答你的问题']
  ];
  const WIDTH = 360;
  const LANG = /^\/[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?(?=\/|$)/i;
  const path = () => location.pathname.replace(LANG, '') || '/';
  const isHome = () => location.hostname === 'www.bilibili.com' && /^\/(?:index\.html)?$/.test(path());
  const isVideo = () => location.hostname === 'www.bilibili.com' && /^\/(?:video|list|medialist)\//.test(path());
  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : {matches: false};

  const CSS = [
    ':host{all:initial;position:fixed;z-index:1001;top:0;right:0;width:' + WIDTH + 'px;max-width:calc(100vw - 16px);display:block}',
    ':host([hidden]){display:none}',
    '*{box-sizing:border-box;margin:0}[hidden]{display:none!important}',
    '.pop{max-height:inherit;overflow:auto;overscroll-behavior:contain;padding:12px;border-radius:var(--sl-r-panel,24px);',
    '  font:400 13px/20px var(--sl-sans,system-ui,sans-serif);color:var(--sl-ink-2,#46484f);-webkit-font-smoothing:antialiased;',
    '  background:var(--sl-g-tint-3,rgba(250,248,244,.72));-webkit-backdrop-filter:var(--sl-g-filter-3,blur(28px));backdrop-filter:var(--sl-g-filter-3,blur(28px));',
    '  border:var(--sl-g-border,0 solid transparent);box-shadow:var(--sl-g-edge,none),var(--sl-g-glow,0 0 transparent),var(--sl-g-shadow-3,0 24px 48px -20px rgba(20,20,22,.3));',
    '  isolation:isolate;contain:layout style;transform-origin:top right;animation:in var(--sl-dur-pop,340ms) var(--sl-ease-glass,ease-out) both}',
    '.pop.again{animation:none}',
    ':host([data-leaving]) .pop{animation:out var(--sl-dur-dismiss,150ms) var(--sl-ease-in,ease-in) both}',
    '@keyframes in{from{opacity:0;transform:scale(var(--sl-pop-scale,.96))}}@keyframes out{to{opacity:0;transform:scale(var(--sl-pop-out-scale,.98))}}',
    'header{display:flex;align-items:center;gap:8px;padding-left:8px;margin-bottom:8px}',
    'h2{flex:1;min-width:0;font:600 15px/24px var(--sl-sans,system-ui,sans-serif);color:var(--sl-ink,#141416)}',
    'h3{font:600 12px/16px var(--sl-sans,system-ui,sans-serif);color:var(--sl-ink-3,#5f6168);margin:0 0 8px;padding-left:8px}',
    'section+section{margin-top:16px}',
    'svg{width:16px;height:16px;flex:none}',
    'button{all:unset;box-sizing:border-box;cursor:pointer;-webkit-tap-highlight-color:transparent;border-radius:var(--sl-r-m,8px);color:var(--sl-ink-2,#46484f);',
    '  transition:background-color var(--sl-dur-1,100ms) var(--sl-ease-out,ease),color var(--sl-dur-1,100ms) var(--sl-ease-out,ease)}',
    'button:hover{background:var(--sl-state-hover);color:var(--sl-ink,#141416)}',
    'button:active{background:var(--sl-state-press)}',
    'button:focus-visible{outline:none;box-shadow:0 0 0 1.5px var(--sl-paper,#efeeeb),0 0 0 3px color-mix(in oklab,var(--sl-ink,#141416) 42%,transparent)}',
    '.icon-btn{display:grid;place-items:center;width:32px;height:32px;flex:none;border-radius:var(--sl-r-l,12px)}',
    'form{display:flex;align-items:center;gap:4px;height:44px;padding:4px 4px 4px 12px;border-radius:var(--sl-r-l,12px);background:var(--sl-card,#f8f7f5);box-shadow:var(--sl-shadow-raise)}',
    'form:focus-within{box-shadow:var(--sl-shadow-raise),0 0 0 1px color-mix(in oklab,var(--sl-ink,#141416) 28%,transparent)}',
    'input{all:unset;flex:1;min-width:0;height:36px;font:400 14px/20px var(--sl-sans,system-ui,sans-serif);color:var(--sl-ink,#141416)}',
    'input::placeholder{color:var(--sl-ink-4,#7f8085)}',
    'input:focus-visible{outline:0}',
    '.go{display:grid;place-items:center;width:36px;height:36px;border-radius:var(--sl-r-m,8px);background:var(--sl-ink,#141416);color:var(--sl-paper,#efeeeb)}',
    '.go:hover{background:color-mix(in oklab,var(--sl-ink,#141416) 86%,var(--sl-paper,#efeeeb));color:var(--sl-paper,#efeeeb)}',
    '.go:disabled,.go[aria-disabled=true]{background:var(--sl-fill-well);color:var(--sl-ink-4,#7f8085);cursor:default}',
    '.chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px}',
    '.chip{height:28px;padding:0 12px;display:inline-flex;align-items:center;border-radius:var(--sl-r-full,999px);font:500 12px/16px var(--sl-sans,system-ui,sans-serif);',
    '  color:var(--sl-ink-2,#46484f);box-shadow:inset 0 0 0 .5px var(--sl-rule,rgba(20,20,22,.12))}',
    '.list{display:grid;gap:2px}',
    '.row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:2px 12px;min-height:44px;padding:6px 8px;border-radius:var(--sl-r-l,12px)}',
    '.row b{font:500 14px/20px var(--sl-sans,system-ui,sans-serif);color:var(--sl-ink,#141416);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
    '.row small{grid-column:1;font-size:12px;line-height:16px;color:var(--sl-ink-3,#5f6168);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
    '.row svg{grid-row:1/span 2;grid-column:2;color:var(--sl-ink-4,#7f8085)}',
    '.row:hover svg{color:var(--sl-ink-2,#46484f)}',
    '.now{display:flex;align-items:center;gap:8px;min-height:36px;margin-top:8px;padding:4px 4px 4px 12px;border-radius:var(--sl-r-l,12px);background:var(--sl-fill-well)}',
    '.now span{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--sl-ink,#141416)}',
    '.now span::before{content:"";display:inline-block;width:6px;height:6px;margin-right:8px;border-radius:50%;background:var(--sl-pink,#fb7299);vertical-align:2px}',
    '.now button{height:28px;padding:0 12px;display:inline-flex;align-items:center;font:500 12px/16px var(--sl-sans,system-ui,sans-serif)}',
    ':host([data-compact]){width:auto}',
    '.line{display:flex;align-items:center;gap:16px;min-height:32px;padding-left:8px}',
    '.line p{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font:500 14px/20px var(--sl-sans,system-ui,sans-serif);color:var(--sl-ink,#141416)}',
    '.line p span{margin-left:8px;font-weight:400;font-size:13px;color:var(--sl-ink-3,#5f6168)}',
    '.primary{flex:none;height:32px;padding:0 14px;display:inline-flex;align-items:center;border-radius:var(--sl-r-full,999px);background:var(--sl-ink,#141416);color:var(--sl-paper,#efeeeb);font:500 13px/20px var(--sl-sans,system-ui,sans-serif)}',
    '.primary:hover{background:color-mix(in oklab,var(--sl-ink,#141416) 86%,var(--sl-paper,#efeeeb));color:var(--sl-paper,#efeeeb)}',
    'footer{display:flex;align-items:center;gap:8px;margin:12px 0 0;padding:8px 0 0 8px;border-top:.5px solid var(--sl-rule,rgba(20,20,22,.12));font-size:12px;line-height:16px;color:var(--sl-ink-3,#5f6168)}',
    'footer span{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
    'footer button{height:28px;padding:0 8px;display:inline-flex;align-items:center;font:500 12px/16px var(--sl-sans,system-ui,sans-serif)}',
    '@media (prefers-reduced-motion:reduce){.pop,:host([data-leaving]) .pop{animation:none}button{transition:none}}',
    '@media (forced-colors:active){.pop{border:1px solid CanvasText}}'
  ].join('\n');

  const NS = 'http://www.w3.org/2000/svg';
  function glyph(d) {
    const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'})) svg.setAttribute(k, v);
    for (const one of [].concat(d)) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', one); svg.append(p); }
    return svg;
  }
  const G = {
    arrow: 'M5 12h14M13 6l6 6-6 6',
    chevron: 'm9 6 6 6-6 6',
    gear: ['M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z', 'M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.6 7.6 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.6 7.6 0 0 0 2.6-1.5l2.4 1 2-3.4Z']
  };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  function btn(cls, text, onClick, label) {
    const b = el('button', cls, text); b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    return b;
  }
  const send = msg => { try { return chrome.runtime.sendMessage(msg); } catch (_) { return Promise.reject(new Error('gone')); } };

  let host = null, root = null, opener = null, open = false, leaveTimer = 0, quickWatch = null, status = null;
  // Read ahead: this file loads when the pointer reaches the button, so the state is usually in hand by the click and
  // the sheet is drawn in the same frame; it is read again on every open and redrawn only if it changed.
  let last = null, reading = null;
  const prime = () => (reading ||= readState().then(s => { last = s; reading = null; return s; }));
  const sig = s => JSON.stringify([verdict(s?.st), s?.st?.settings?.aiFeed !== false, s?.st?.providerName, s?.st?.model, s?.recent]);

  const within = (p, ms, fallback) => Promise.race([Promise.resolve(p).catch(() => fallback), new Promise(r => setTimeout(() => r(fallback), ms))]);
  async function readState() {
    const [st, local] = await Promise.all([
      within(send({type: 'ai-status'}), 1500, null),
      within(chrome.storage.local.get({[RECENT_KEY]: []}), 600, {})
    ]);
    const recent = (Array.isArray(local?.[RECENT_KEY]) ? local[RECENT_KEY] : []).map(e => (typeof e === 'string' ? e : e?.query)).filter(q => typeof q === 'string' && q.trim()).slice(0, 3);
    return {st, recent};
  }

  /** {ready} or {problem, action} from ai-status. */
  function verdict(st) {
    if (!st || !st.ok) return {problem: '读不到 AI 设置', hint: '刷新页面后再试', action: false};
    if (!st.enabled) return {problem: 'AI 还没打开', hint: '用你自己的模型，不收费'};
    if (!st.configured) return {problem: '还没选对话模型'};
    if (!st.granted) return {problem: '还没允许访问模型接口', hint: st.host || ''};
    return {ready: true};
  }

  function startTheme(q) {
    q = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!q) return;
    close(false);
    if (isHome()) {
      const run = () => globalThis.__BTR_AI_FEED__?.start(q);
      if (globalThis.__BTR_AI_FEED__) run(); else globalThis.__BTR_NEED__?.('ai-feed').then(run, () => {});
      if (scrollY > 0) scrollTo({top: 0, behavior: reduced.matches ? 'auto' : 'smooth'});
      return;
    }
    try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({q, at: Date.now()})); } catch (_) { return; }
    location.assign('https://www.bilibili.com/');
  }

  function findSection(feedOn, recent) {
    const sec = el('section', 'find');
    sec.append(el('h3', '', '找视频'));
    const form = el('form'), input = el('input'), go = el('button', 'go');
    input.placeholder = '一句话说说想看什么';
    input.maxLength = 100; input.enterKeyHint = 'search'; input.setAttribute('aria-label', '想看什么，用一句话说');
    go.type = 'submit'; go.setAttribute('aria-label', isHome() ? '在首页找一批' : '去首页找一批'); go.append(glyph(G.arrow));
    const paintGo = () => go.setAttribute('aria-disabled', String(!input.value.trim()));
    input.addEventListener('input', paintGo); paintGo();
    form.addEventListener('submit', e => { e.preventDefault(); if (input.value.trim()) startTheme(input.value); else input.focus(); });
    form.append(input, go);
    sec.append(form);
    if (!feedOn) {
      input.disabled = true; go.setAttribute('aria-disabled', 'true');
      input.placeholder = '「AI 换推荐」在 AI 设置里关着';
      return sec;
    }
    const chips = el('div', 'chips');
    for (const [label, q] of CHIPS) { const c = btn('chip', label, () => startTheme(q)); c.title = q; chips.append(c); }
    sec.append(chips);
    const feed = isHome() ? globalThis.__BTR_AI_FEED__ : null;
    if (feed && feed.label) {
      const now = el('div', 'now'), name = el('span', '', '正在看「' + feed.label + '」');
      now.append(name, btn('', '回到推荐', () => { feed.stop(); close(true); }));
      sec.append(now);
    } else if (recent.length) {
      const list = el('div', 'list');
      list.setAttribute('aria-label', '最近的主题');
      for (const q of recent) { const r = btn('row', '', () => startTheme(q)); r.append(el('b', '', q), glyph(G.chevron)); list.append(r); }
      const h = el('h3', '', '最近'); h.style.marginTop = '16px';
      sec.append(h, list);
    }
    return sec;
  }

  function videoSection() {
    const ai = globalThis.__BTR_AI__;
    if (!isVideo() || !ai) return null;
    const sec = el('section', 'video'), list = el('div', 'list');
    sec.append(el('h3', '', '这个视频'));
    for (const [tab, title, sub] of VIDEO_ACTS) {
      const r = btn('row', '', () => { close(false); globalThis.__BTR_AI__?.open(tab); });
      r.append(el('b', '', title), el('small', '', sub), glyph(G.chevron));
      list.append(r);
    }
    sec.append(list);
    return sec;
  }

  function draw(state, again) {
    const {st, recent} = state;
    status = st;
    const pop = el('div', again ? 'pop again' : 'pop');
    pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'AI 模式');
    const v = verdict(st);
    host.toggleAttribute('data-compact', !v.ready);
    if (!v.ready) {
      // AI off, not set up or not allowed: one line and 去设置, nothing else.
      const line = el('div', 'line'), p = el('p', '', v.problem);
      if (v.hint) p.append(el('span', '', v.hint));
      p.title = v.problem + (v.hint ? '，' + v.hint : '');
      line.append(p);
      if (v.action !== false) line.append(btn('primary', '去设置', () => { send({type: 'ai-open-settings'}).catch(() => {}); close(false); }));
      pop.append(line);
    } else {
      const head = el('header');
      head.append(el('h2', '', 'AI 模式'), btn('icon-btn', '', () => { send({type: 'ai-open-settings'}).catch(() => {}); close(false); }, 'AI 设置'));
      head.lastChild.append(glyph(G.gear)); head.lastChild.title = 'AI 设置';
      pop.append(head);
      const video = videoSection();
      if (video) pop.append(video);
      pop.append(findSection(st.settings?.aiFeed !== false, recent));
      const foot = el('footer'), model = el('span', '', [st.providerName, st.model].filter(Boolean).join(' · '));
      model.title = '用的是你在 AI 设置里选的模型';
      foot.append(model);
      pop.append(foot);
    }
    root.replaceChildren(pop);
  }

  function focusFirst() {
    const first = root.querySelector('input:not([disabled])') || root.querySelector('.primary') || root.querySelector('.row') || root.querySelector('button');
    first?.focus({preventScroll: true});
  }

  function place() {
    if (!host || !opener) return;
    const slot = opener.getRootNode()?.host || opener;
    const s = slot.getBoundingClientRect(), bar = document.querySelector('.bili-header__bar')?.getBoundingClientRect();
    const bottom = bar && bar.height ? bar.bottom : opener.getBoundingClientRect().bottom + 6;
    const vw = document.documentElement.clientWidth || innerWidth, top = Math.round(bottom + 8);
    let right = Math.round(vw - s.right);
    if (vw - right - WIDTH < 8) right = Math.max(8, Math.round(vw - WIDTH - 8));
    host.style.top = top + 'px'; host.style.right = Math.max(8, right) + 'px';
    host.style.maxHeight = Math.max(200, Math.min(640, innerHeight - top - 16)) + 'px';
  }

  function ensureHost() {
    if (host?.isConnected) return;
    host = document.createElement('btr-ai-mode'); host.id = 'btr-ai-mode'; host.dataset.btrFlowOwned = ''; host.hidden = true;
    const sh = host.attachShadow({mode: 'open'}), st = document.createElement('style');
    st.textContent = CSS; root = el('div'); sh.append(st, root);
    sh.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); close(true); }
      e.stopPropagation(); // B 站's player and our palette keep their keys off while typing here.
    });
    document.documentElement.append(host);
  }

  function onOutside(e) {
    if (!open) return;
    const path = e.composedPath();
    if (path.includes(host) || path.includes(opener)) return;
    close(false);
  }
  function onResize() { if (open) place(); }

  async function show(button) {
    opener = button;
    ensureHost();
    clearTimeout(leaveTimer); host.removeAttribute('data-leaving');
    // Two glass surfaces at most: the capsule and one sheet.
    try { globalThis.__BTR_QUICK__?.close?.(); } catch (_) {}
    open = true;
    opener.setAttribute('aria-expanded', 'true');
    const had = last;
    const state = had || await prime();
    if (!open || opener !== button) return;
    draw(state);
    if (had) prime().then(s => {
      const typing = root.querySelector('input')?.value;
      if (open && opener === button && !typing && sig(s) !== sig(had)) { const inside = root.contains(root.getRootNode().activeElement); draw(s, true); place(); if (inside) focusFirst(); }
    });
    place();
    host.hidden = false;
    focusFirst();
    document.addEventListener('pointerdown', onOutside, true);
    addEventListener('resize', onResize);
    // The quick panel opening takes this one away (its entry says so with aria-expanded).
    const slotRoot = opener.getRootNode();
    const quick = slotRoot?.querySelector?.('.entry');
    if (quick && !quickWatch) {
      quickWatch = new MutationObserver(() => { if (quick.getAttribute('aria-expanded') === 'true') close(false); });
      quickWatch.observe(quick, {attributes: true, attributeFilter: ['aria-expanded']});
    }
  }

  function close(refocus) {
    if (!open) return;
    open = false;
    opener?.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    removeEventListener('resize', onResize);
    quickWatch?.disconnect(); quickWatch = null;
    if (host && !host.hidden) {
      if (reduced.matches || !document.documentElement.matches('[data-btr-slate~=motion]')) host.hidden = true;
      else { host.setAttribute('data-leaving', ''); leaveTimer = setTimeout(() => { host.hidden = true; host.removeAttribute('data-leaving'); }, 170); }
    }
    // Back on the button: its ring only when the sheet was opened from the keyboard.
    if (refocus) opener?.focus({preventScroll: true, focusVisible: opener.dataset.via === 'key'});
  }

  // Warm the sheet once, off the click path: this file loads when the pointer reaches the capsule, and the first style
  // and font pass of a new shadow tree (CJK glyph runs, the glass) cost ~30 ms that the click used to pay. One hidden
  // layout at idle; nothing is shown and focus does not move.
  function warm(st) {
    if (open || host?.isConnected) return;
    ensureHost(); draw(st);
    host.style.visibility = 'hidden'; host.hidden = false;
    void host.getBoundingClientRect();
    host.hidden = true; host.style.visibility = '';
  }
  const idle = globalThis.requestIdleCallback || (f => setTimeout(f, 200));
  prime().then(st => idle(() => { try { warm(st); } catch (_) {} }, {timeout: 1500}), () => {});
  globalThis.__BTR_AI_MODE__ = Object.freeze({
    toggle(button) { if (open) close(true); else show(button); },
    open: show,
    close: () => close(false),
    get isOpen() { return open; },
    get status() { return status; }
  });
})();
