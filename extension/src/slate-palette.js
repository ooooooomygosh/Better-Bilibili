/* BiliThrottle 场记 (Slate) command palette — isolated world, document_idle, top frame of www.bilibili.com.
 * "/" (outside text fields) or ⌘K / Ctrl+K opens one panel that searches B 站, reopens recently watched videos,
 * starts 找一批 on the homepage and runs the extension's commands. Only while the redesign is on and slatePalette is.
 *
 * Data stays local: recently watched videos are read off the video page itself (title, og:image, the UP's link) into
 * chrome.storage.local 'slateRecent'; recent queries into 'slateQueries'. No B 站 API calls; the only requests are
 * the navigations people choose and the cover thumbnails of their own recent videos. A prerendered page records
 * nothing until it is shown. Light or dark comes from the page (slate.css tokens); the palette keeps no theme state.
 */
(function () {
  'use strict';
  const core = globalThis.__BTR_SLATE_PALETTE_CORE__, ui = globalThis.__BTR_UI__, slate = globalThis.__BTR_SLATE__;
  if (!core || !ui || !slate || window.top !== window || globalThis.__BTR_SLATE_PALETTE__) return;

  const RECENT = 'slateRecent', QUERIES = 'slateQueries';
  // 深浅色 settings (ui-kit themeMode) that are the extension's own choice, not B 站's (see toggleTheme).
  const OWN_THEME = ['light', 'dark', 'system'];
  const html = document.documentElement;
  const MAC = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || '');
  const MOD = MAC ? '⌘' : 'Ctrl';
  // slate.css --sl-ease-glass (the glass spring: 3% over, at rest by the end) and --sl-glass-from, for the script
  // animation; slate-palette.test.cjs keeps them equal.
  const SPRING = 'linear(0,0.05,0.166,0.31,0.457,0.593,0.709,0.804,0.877,0.931,0.968,0.993,1.008,1.016,1.02,1.02,1.018,1.015,1.012,1.009,1.007,1.005,1.003,1.002,1)';
  const GLASS_FROM = .96;

  const P = (d, extra = '') => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>${extra}</svg>`;
  const ICONS = {
    search: P('m20 20-4.2-4.2M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z'),
    ask: P('M4 19.5 5.2 15A8 8 0 1 1 9 18.8ZM9 11h6'),
    moon: P('M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z'),
    later: P('M6 5h12a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 18 18H6a2.5 2.5 0 0 1-2.5-2.5v-8A2.5 2.5 0 0 1 6 5Z', '<path fill="currentColor" d="M10 9v5l4-2.5z"/>'),
    star: P('m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.6 9.7l5.8-.8z'),
    clock: P('M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z'),
    history: P('M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4M12 8v4l2.5 1.5'),
    panel: P('M5 7h9m4 0h1M5 17h3m4 0h7M16 5v4M10 15v4'),
    layout: P('M4 5h16v14H4zM14 5v14'),
    doc: P('M7 3.5h7l4 4v13H7zM14 3.5v4h4M10 12h5M10 16h5'),
    undo: P('M9 7 4.5 11.5 9 16M5 11.5h9a5 5 0 0 1 0 10h-2'),
    user: P('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7.5 8a7.5 7.5 0 0 1 15 0'),
    play: P('M7 4.5v15L19 12z')
  };

  // Every value from the token table (slate.css, inherited from <html> into this shadow root): 720 wide, radius 24,
  // a T3 glass sheet (tint .72, blur 28, rim and lens as inset shadows) over a 40% paper scrim with no blur of its own;
  // the input 20px in a 56px well with radius 16; rows 52 high with radius 12, the selected one ink 8%; keycaps 20
  // high in SF Pro 12px; focus ring 2px pink-ink, 2px off. More contrast and less transparency arrive as solid
  // tokens; forced colours get a real border (shadows are dropped there). Light or dark is the page's one answer
  // (<html data-btr-slate-dark>, from ui-kit's resolver): the tokens and --sl-scheme arrive with it, so the sheet has
  // no theme logic of its own.
  const CSS = `
:host{all:initial}
*{box-sizing:border-box;margin:0}
dialog{position:fixed;inset:0;margin:14vh auto auto;width:min(720px,calc(100vw - 32px));height:fit-content;max-height:min(76vh,720px);padding:var(--sl-s-2,8px);
  display:none;flex-direction:column;overflow:hidden;border:0;border-radius:var(--sl-r-panel,24px);outline:none;
  background:var(--sl-g-tint-3,rgba(250,248,244,.72));-webkit-backdrop-filter:var(--sl-g-filter-3,blur(28px) saturate(180%));backdrop-filter:var(--sl-g-filter-3,blur(28px) saturate(180%));
  box-shadow:var(--sl-g-edge,inset 0 1px 0 rgba(255,255,255,.8)),var(--sl-g-shadow-3,0 24px 48px -20px rgba(20,20,22,.3));color:var(--sl-ink,#141416);color-scheme:var(--sl-scheme,light);
  font:var(--sl-t-body,400 14px/22px system-ui,sans-serif);-webkit-font-smoothing:antialiased}
dialog[open]{display:flex}
dialog::backdrop{background:var(--sl-g-scrim,rgba(243,240,234,.4))}
.in{display:flex;align-items:center;gap:var(--sl-s-3,12px);height:56px;flex:none;padding:0 var(--sl-s-2,8px) 0 var(--sl-s-4,16px);border-radius:var(--sl-r-xl,16px);background:var(--sl-fill-well,rgba(20,20,22,.05))}
.in>svg{width:20px;height:20px;flex:none;color:var(--sl-ink-3,#5f6168)}
input{flex:1;min-width:0;height:100%;padding:0;border:0;outline:0;background:none;color:inherit;font:500 20px/28px var(--sl-display,system-ui,sans-serif);letter-spacing:-.01em;caret-color:var(--sl-pink,#fb7299)}
input::placeholder{color:var(--sl-ink-3,#5f6168);font-weight:400}
.scope{display:flex;gap:2px;flex:none}
.scope button{height:32px;padding:0 var(--sl-s-3,12px);border:0;border-radius:var(--sl-r-m,8px);background:none;cursor:pointer;font:var(--sl-t-meta,400 13px/20px system-ui,sans-serif);color:var(--sl-ink-3,#5f6168)}
.scope button:hover{color:var(--sl-ink,#141416);background:var(--sl-state-hover,rgba(20,20,22,.06))}
.scope button[aria-checked=true]{color:var(--sl-ink,#141416);font-weight:500;background:var(--sl-state-selected,rgba(20,20,22,.08))}
:is(.scope button,.row):focus-visible{outline:var(--sl-focus-ring,2px solid #b8265c);outline-offset:var(--sl-focus-offset,2px)}
.list{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.grp{padding:var(--sl-s-3,12px) var(--sl-s-1,4px) 0}
.label{display:flex;align-items:center;height:24px;padding:0 var(--sl-s-3,12px) var(--sl-s-1,4px);font:var(--sl-t-label,500 12px/16px system-ui,sans-serif);color:var(--sl-ink-3,#5f6168)}
.row{display:flex;align-items:center;gap:var(--sl-s-3,12px);min-height:52px;padding:var(--sl-s-2,8px) var(--sl-s-3,12px);border-radius:var(--sl-r-l,12px);cursor:pointer;user-select:none}
.row:not([aria-selected=true]):hover{background:var(--sl-state-hover,rgba(20,20,22,.06))}
.row[aria-selected=true]{background:var(--sl-state-selected,rgba(20,20,22,.08))}
.thumb{width:80px;aspect-ratio:16/9;flex:none;overflow:hidden;border-radius:var(--sl-r-s,6px);background:var(--sl-sunk,#e6e1d7);box-shadow:inset 0 0 0 1px var(--sl-cover-edge,rgba(20,20,22,.07))}
.thumb img{display:block;width:100%;height:100%;object-fit:cover}
.thumb.none{display:grid;place-items:center;color:var(--sl-ink-3,#5f6168)}
.thumb.none svg{width:22px;height:22px}
.ic{width:36px;height:36px;flex:none;display:grid;place-items:center;border-radius:var(--sl-r-m,8px);background:var(--sl-fill-tag,rgba(20,20,22,.08));color:var(--sl-ink-2,#46484f)}
.ic svg{width:18px;height:18px}
.t{flex:1;min-width:0}
.t b,.t span{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.t b{font-weight:500}
.t span{font:var(--sl-t-label,500 12px/16px system-ui,sans-serif);font-weight:400;color:var(--sl-ink-3,#5f6168);font-variant-numeric:tabular-nums}
.hint{flex:none;display:flex;gap:4px;font:var(--sl-t-label,500 12px/16px system-ui,sans-serif);color:var(--sl-ink-3,#5f6168)}
.row[aria-selected=true] .hint:empty::after{content:"↵";display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:var(--sl-r-xs,4px);box-shadow:inset 0 0 0 1px var(--sl-rule-2,rgba(20,20,22,.18));font:500 12px/16px var(--sl-sans,system-ui,sans-serif)}
.empty{padding:var(--sl-s-5,20px) var(--sl-s-4,16px) var(--sl-s-3,12px);font:var(--sl-t-meta,400 13px/20px system-ui,sans-serif);color:var(--sl-ink-3,#5f6168)}
.foot{display:flex;align-items:center;gap:var(--sl-s-5,20px);height:40px;flex:none;margin-top:var(--sl-s-2,8px);padding:0 var(--sl-s-4,16px);border-top:var(--sl-hair,1px) solid var(--sl-rule,rgba(20,20,22,.1));
  font:var(--sl-t-label,500 12px/16px system-ui,sans-serif);font-weight:400;color:var(--sl-ink-3,#5f6168)}
.foot span{display:flex;gap:6px;align-items:center}
.foot .end{margin-left:auto}
/* Keycaps in the sans face: ⇧ ⌘ ↵ are too small in SF Mono. */
kbd{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:var(--sl-r-xs,4px);box-shadow:inset 0 0 0 1px var(--sl-rule-2,rgba(20,20,22,.18));
  font:500 12px/16px var(--sl-sans,system-ui,sans-serif);color:var(--sl-ink-3,#5f6168);background:transparent}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (max-width:640px){.scope,.foot{display:none}}
@media (forced-colors:active){dialog{border:1px solid CanvasText;-webkit-backdrop-filter:none;backdrop-filter:none}}`;

  let host = null, dlg = null, input = null, list = null, live = null, scopeBox = null;
  let open = false, closing = null, scope = 'all', asking = false, returnTo = null, liveTimer = 0;
  let model = {groups: [], rows: [], active: -1, empty: ''}, active = -1;
  let recent = [], queries = [], aiOn = false, quickKey = null;

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const enabled = () => { try { return slate.active() && slate.settings.slatePalette !== false; } catch (_) { return false; } };
  const moving = () => !ui.reduced.matches && (typeof slate.moving === 'function' ? slate.moving() : true);
  // The theme as the page shows it: slate-boot.js writes ui-kit's resolved answer there and nowhere else.
  const isDark = () => html.hasAttribute('data-btr-slate-dark');
  // The 深浅色 setting as ui-kit's resolver goes by it (its synchronous mirror, kept current across tabs).
  const ownTheme = () => OWN_THEME.includes(ui.themeMode?.());
  const alive = () => { try { return !!chrome.runtime?.id; } catch (_) { return false; } };
  function deepActive() {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }
  const typing = e => core.isTypingTarget(e.composedPath()) || core.isTypingTarget([deepActive()]);
  const emit = () => document.dispatchEvent(new CustomEvent('btr-slate-palette', {detail: {open}}));
  const LC = globalThis.__BTR_LIFECYCLE__;
  let activeWait = false;
  function whenActive(fn) {
    if (activeWait) return;
    activeWait = true;
    const go = () => { activeWait = false; fn(); };
    if (LC?.whenActive) LC.whenActive(go); else document.addEventListener('prerenderingchange', go, {once: true});
  }

  /* ---------- the panel ---------- */
  function mount() {
    if (host?.isConnected) return;
    host = el('div'); host.id = 'btr-slate-palette'; host.dataset.btrFlowOwned = '';
    const sh = host.attachShadow({mode: 'open'});
    dlg = el('dialog'); dlg.setAttribute('aria-label', '命令面板'); dlg.setAttribute('aria-modal', 'true');
    const bar = el('div', 'in');
    bar.insertAdjacentHTML('afterbegin', ICONS.search);
    input = el('input');
    Object.assign(input, {type: 'text', spellcheck: false, autocomplete: 'off', enterKeyHint: 'go'});
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-expanded', 'true'); input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', 'btr-pal-list'); input.setAttribute('aria-label', '搜索或输入命令');
    scopeBox = el('div', 'scope'); scopeBox.setAttribute('role', 'radiogroup'); scopeBox.setAttribute('aria-label', '范围');
    for (const [id, label] of Object.entries(core.SCOPES)) {
      const b = el('button', '', label); b.type = 'button'; b.dataset.scope = id; b.setAttribute('role', 'radio');
      b.addEventListener('click', () => { setScope(id); input.focus(); });
      scopeBox.append(b);
    }
    bar.append(input, scopeBox);
    list = el('div', 'list'); list.id = 'btr-pal-list'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', '结果');
    live = el('div', 'sr'); live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
    const foot = el('div', 'foot');
    foot.innerHTML = `<span><kbd>↑</kbd><kbd>↓</kbd>选择</span><span><kbd>↵</kbd>打开</span><span><kbd>${MOD} ↵</kbd>新标签打开</span><span class="end"><kbd>esc</kbd>关闭</span>`;
    foot.setAttribute('aria-hidden', 'true');
    dlg.append(bar, list, foot, live);
    const style = el('style', '', CSS);
    sh.append(style, dlg);
    // Keys typed here must not reach B 站's player shortcuts (f, d, space, arrows) on the document.
    for (const type of ['keydown', 'keyup', 'keypress']) sh.addEventListener(type, e => e.stopPropagation());
    html.append(host);

    input.addEventListener('input', update);
    input.addEventListener('keydown', onInputKey);
    scopeBox.addEventListener('keydown', e => {
      const ids = Object.keys(core.SCOPES), step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = ids[(ids.indexOf(scope) + step + ids.length) % ids.length];
      setScope(next); scopeBox.querySelector(`[data-scope="${next}"]`).focus();
    });
    let lastXY = '';
    list.addEventListener('pointermove', e => {
      // Scrolling the list under a resting pointer fires moves too: only a real move picks a row.
      const xy = e.screenX + ',' + e.screenY;
      if (xy === lastXY) return;
      lastXY = xy;
      const r = e.target.closest?.('.row');
      if (r && +r.dataset.i !== active) select(+r.dataset.i, false);
    });
    list.addEventListener('click', e => {
      const r = e.target.closest?.('.row');
      if (r) run(model.rows[+r.dataset.i], e.metaKey || e.ctrlKey);
    });
    list.addEventListener('auxclick', e => {
      const r = e.target.closest?.('.row');
      if (r && e.button === 1) { e.preventDefault(); run(model.rows[+r.dataset.i], true); }
    });
    // Clicks and wheels on the scrim land on the dialog itself, outside its box.
    dlg.addEventListener('click', e => {
      if (e.target !== dlg) return;
      const r = dlg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
    });
    dlg.addEventListener('wheel', e => { if (e.target === dlg) e.preventDefault(); }, {passive: false});
    dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
    dlg.addEventListener('close', finish);
  }

  function paintScope() {
    for (const b of scopeBox.children) {
      const on = b.dataset.scope === scope;
      b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1;
    }
    input.placeholder = asking ? '想看什么？比如：来点下饭的美食探店'
      : scope === 'cmd' ? '输入命令' : scope === 'up' ? '搜 UP 主' : scope === 'video' ? '搜视频'
        : canAsk() ? '搜视频、UP 主，或者说说想看什么' : '搜视频、UP 主，或者输入命令';
  }
  function setScope(id) {
    if (!core.SCOPES[id] || id === scope) return;
    scope = id; paintScope(); update();
  }

  const canAsk = () => slate.kind === 'home' && aiOn && !!globalThis.__BTR_AI_FEED__ && (globalThis.__BTR_HOME_FEED__?.available?.() ?? true);
  function context() {
    const mid = /space\.bilibili\.com\/(\d{1,20})/.exec(document.querySelector(
      '.header-avatar-wrap a[href*="space.bilibili.com/"],.bili-header .header-entry-avatar[href*="space.bilibili.com/"],.bili-header__bar .right-entry a[href*="space.bilibili.com/"]')?.getAttribute('href') || '')?.[1] || '';
    return {query: input.value, scope, kind: slate.kind, recent, queries, asking, now: Date.now(),
      has: {aiFeed: canAsk(), quick: !!globalThis.__BTR_QUICK__, studio: !!globalThis.__BTR_STUDIO__?.active?.(), ai: !!globalThis.__BTR_AI__,
        dark: isDark(), ownTheme: ownTheme(), mid, quickKey: quickKey || ''}};
  }

  function update() {
    if (!dlg) return;
    model = core.build(context());
    render();
    select(model.active, true);
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { live.textContent = model.rows.length ? `${model.rows.length} 个结果` : model.empty || '没有结果'; }, 350);
  }

  function render() {
    list.replaceChildren();
    let i = 0;
    model.groups.forEach((g, gi) => {
      const box = el('div', 'grp'); box.setAttribute('role', 'group');
      const label = el('div', 'label', g.label); label.id = `btr-pal-g${gi}`;
      box.setAttribute('aria-labelledby', label.id);
      box.append(label);
      for (const row of g.rows) {
        const r = el('div', 'row'); r.id = `btr-pal-${i}`; r.dataset.i = String(i++); r.setAttribute('role', 'option'); r.setAttribute('aria-selected', 'false');
        if (row.thumb != null) {
          const th = el('span', 'thumb');
          // A cover that is missing or fails to load shows a neutral play glyph, never a bare beige well. Eager, not
          // lazy: a palette holds a handful of rows, and a lazy image under the fold of the list can stay unloaded.
          const noCover = () => { th.replaceChildren(); th.classList.add('none'); th.innerHTML = ICONS.later; };
          if (row.thumb) { const img = el('img'); img.alt = ''; img.decoding = 'async'; img.addEventListener('error', noCover, {once: true}); img.src = row.thumb; th.append(img); }
          else noCover();
          r.append(th);
        } else {
          const ic = el('span', 'ic'); ic.innerHTML = ICONS[row.icon] || ICONS.search; r.append(ic);
        }
        const t = el('div', 't'); t.append(el('b', '', row.title));
        if (row.sub) t.append(el('span', '', row.sub));
        r.append(t, el('span', 'hint', row.hint || ''));
        box.append(r);
      }
      list.append(box);
    });
    if (!model.rows.length && model.empty) list.append(el('div', 'empty', model.empty));
  }

  function select(i, scroll) {
    const n = model.rows.length;
    active = n ? ((i % n) + n) % n : -1;
    for (const r of list.querySelectorAll('.row')) r.setAttribute('aria-selected', String(+r.dataset.i === active));
    const cur = active >= 0 ? list.querySelector(`#btr-pal-${active}`) : null;
    if (cur) {
      input.setAttribute('aria-activedescendant', cur.id);
      if (scroll) {
        if (active === 0) list.scrollTop = 0; else cur.scrollIntoView({block: 'nearest'});
      }
    } else input.removeAttribute('aria-activedescendant');
  }

  function onInputKey(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      select(active + (e.key === 'ArrowDown' ? 1 : -1), true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0) run(model.rows[active], e.metaKey || e.ctrlKey);
    } else if (e.key === 'Backspace' && !input.value && asking) {
      asking = false; paintScope(); update();
    }
  }

  /* ---------- open / close ---------- */
  async function load() {
    if (!alive()) return;
    try {
      const [loc, sync] = await Promise.all([chrome.storage.local.get({[RECENT]: [], [QUERIES]: []}), chrome.storage.sync.get({aiEnabled: false, aiFeed: true})]);
      recent = core.visit(loc[RECENT], null); queries = core.remember(loc[QUERIES], '');
      aiOn = sync.aiEnabled === true && sync.aiFeed !== false;
    } catch (_) {}
    if (quickKey == null) {
      quickKey = '';
      try { quickKey = (await chrome.runtime.sendMessage({type: 'flow-shortcut'}))?.shortcut || ''; } catch (_) {}
    }
  }

  function openPalette(opts = {}) {
    if (open) { input.focus(); return true; }
    if (!enabled()) return false;
    mount();
    returnTo = deepActive();
    open = true; closing = null; asking = false;
    scope = core.SCOPES[opts.scope] ? opts.scope : 'all';
    input.value = typeof opts.text === 'string' ? opts.text : '';
    paintScope();
    try { dlg.showModal(); } catch (_) { open = false; return false; }
    input.focus({preventScroll: true});
    update();
    if (moving()) {
      // The sheet grows into place on the glass spring; its fade and the scrim's are plain eases (a spring past 1 means
      // nothing for opacity).
      dlg.animate([{transform: `translateY(8px) scale(${GLASS_FROM})`}, {transform: 'none'}], {duration: 360, easing: SPRING});
      dlg.animate([{opacity: 0}, {opacity: 1}], {duration: 180, easing: ui.EASE});
      try { dlg.animate([{opacity: 0}, {opacity: 1}], {duration: 240, easing: ui.EASE, pseudoElement: '::backdrop'}); } catch (_) {}
    }
    load().then(() => { if (open && !closing) { paintScope(); update(); } });
    emit();
    return true;
  }

  /** Animate out, then close the dialog. Resolves once focus is back where it was. */
  function close() {
    if (!open) return Promise.resolve();
    if (closing) return closing;
    const anims = [];
    if (moving()) {
      anims.push(dlg.animate([{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'translateY(4px) scale(.98)'}], {duration: 140, easing: ui.EASE_IN, fill: 'forwards'}));
      try { anims.push(dlg.animate([{opacity: 1}, {opacity: 0}], {duration: 140, easing: ui.EASE_IN, fill: 'forwards', pseudoElement: '::backdrop'})); } catch (_) {}
    }
    // Background tabs may never tick an animation: a timer finishes the close as well.
    const done = anims.length ? Promise.race([Promise.all(anims.map(a => a.finished)).catch(() => {}), new Promise(r => setTimeout(r, 260))]) : Promise.resolve();
    closing = done.then(() => { if (dlg.open) dlg.close(); finish(); anims.forEach(a => a.cancel()); });
    return closing;
  }

  function finish() {
    if (!open) return;
    open = false; closing = null; asking = false;
    clearTimeout(liveTimer);
    const back = returnTo; returnTo = null;
    if (back?.isConnected && back !== document.body && typeof back.focus === 'function') { try { back.focus({preventScroll: true}); } catch (_) {} }
    emit();
  }

  /* ---------- running a row ---------- */
  function rememberQuery(text) {
    queries = core.remember(queries, text);
    if (alive()) chrome.storage.local.set({[QUERIES]: queries}).catch(() => {});
  }
  function go(url, newTab) {
    if (newTab) window.open(url, '_blank', 'noopener');
    else location.assign(url);
    close();
  }

  function run(row, newTab) {
    if (!row) return;
    if (row.type === 'ask') {
      const text = row.text;
      rememberQuery(text);
      close().then(() => globalThis.__BTR_AI_FEED__?.start(text));
    } else if (row.type === 'link') {
      if (row.remember) rememberQuery(row.remember);
      go(row.url, newTab);
    } else if (row.type === 'query') {
      input.value = row.text; update(); input.focus();
    } else if (row.type === 'cmd') command(row, newTab);
  }

  function command(row, newTab) {
    switch (row.cmd) {
      case 'ask':
        asking = true; input.value = ''; paintScope(); update(); input.focus(); return;
      case 'dark': close().then(toggleTheme); return;
      case 'quick': close().then(() => globalThis.__BTR_QUICK__?.open()); return;
      case 'layout': close().then(() => globalThis.__BTR_STUDIO__?.edit(true, true)); return;
      case 'brief': close().then(() => globalThis.__BTR_AI__?.open()); return;
      case 'classic': close().then(classic); return;
      default: if (row.url) go(row.url, newTab);
    }
  }

  // B 站 moves its theme switch around; look for it by what it says, then by its class.
  const THEME_TEXT = /^(?:深色模式|浅色模式|夜间模式|日间模式|深色|浅色|切换主题|主题切换)$/;
  function themeSwitch() {
    for (const n of document.querySelectorAll('[aria-label],[title]')) {
      if (THEME_TEXT.test((n.getAttribute('aria-label') || n.getAttribute('title') || '').trim())) return n;
    }
    if (document.body) {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {acceptNode: n => (THEME_TEXT.test(n.nodeValue.trim()) ? 1 : 3)});
      const t = walk.nextNode();
      if (t?.parentElement) return t.parentElement.closest('a,button,[role=button],[role=switch],[role=menuitem],li') || t.parentElement;
    }
    return document.querySelector('[class*="theme-switch"],[class*="theme-toggle"],[class*="dark-switch"],[class*="dark-mode"],[class*="darkmode"]');
  }
  /* The extension's 深浅色 setting decides first (ui-kit's resolver): set to 跟随系统, 浅色 or 深色, the command sets it
   * to the other side of what is shown, and B 站's own preference stays as it is (ui-kit undoes a click on B 站's switch
   * then). Following B 站 (the default), it is B 站's own switch, and every page follows B 站. */
  function toggleTheme() {
    const before = isDark();
    if (ownTheme()) {
      if (alive()) Promise.resolve(ui.setThemeMode(before ? 'light' : 'dark')).catch(() => {});
      return;
    }
    const sw = themeSwitch();
    const miss = () => ui.toast({title: '没找到 B 站的深色开关', text: '这一页上没认出主题开关，B 站的头像菜单或设置里可以切换', timeout: 6000, key: 'slate-palette'});
    if (!sw) return miss();
    sw.click();
    setTimeout(() => { if (isDark() === before) miss(); }, 1200);
  }
  function classic() {
    if (!alive()) return;
    chrome.storage.sync.set({slateEnabled: false}).then(() => ui.toast({
      title: '已用回原版', text: '想换回场记，在设置里打开就行', timeout: 8000, key: 'slate-palette',
      actions: [{label: '撤销', primary: true, fn: () => { if (alive()) chrome.storage.sync.set({slateEnabled: true}).catch(() => {}); }}]
    })).catch(() => {});
  }

  /* ---------- recently watched, read off the page ---------- */
  const meta = name => document.querySelector(`meta[property="${name}"],meta[itemprop="${name}"],meta[name="${name}"]`)?.getAttribute('content') || '';
  const pageTitle = () => core.cleanTitle(document.querySelector('h1.video-title,.video-info-title h1')?.textContent || meta('og:title') || document.title);
  let recordTimers = [], lastHref = '', staleTitle = '';
  function scheduleRecord() {
    // A prerendered video page (speculate.js) may never be opened: it is recorded once it is shown (lifecycle.js C3).
    if (document.prerendering) { whenActive(scheduleRecord); return; }
    if (location.href === lastHref) return;
    // A move inside the page (lastHref set): whatever title shows right now may still be the previous video's.
    staleTitle = lastHref ? pageTitle() : '';
    lastHref = location.href;
    recordTimers.forEach(clearTimeout);
    recordTimers = slate.kind === 'watch' ? [setTimeout(record, 1500), setTimeout(record, 5000)] : [];
  }
  async function record() {
    if (!enabled() || !alive()) return;
    const bvid = core.bvidOf(location.href);
    // After a move inside B 站's router the <meta> tags, and for a moment the title, can still describe the previous
    // video. The title counts when the page is about this video (og:url) or has changed since the move.
    const fresh = (meta('og:url') + ' ' + meta('url')).includes(bvid);
    const shown = pageTitle(), title = fresh || shown !== staleTitle ? shown : '';
    if (!bvid) return;
    const upLink = document.querySelector('.up-detail-top a.up-name,.up-info--right a.up-name,a.up-name,.up-name');
    const up = (upLink?.textContent || '').trim();
    const mid = /space\.bilibili\.com\/(\d{1,20})/.exec(upLink?.getAttribute('href') || upLink?.closest('a')?.getAttribute('href') || '')?.[1] || '';
    try {
      const got = await chrome.storage.local.get({[RECENT]: []});
      const prev = (Array.isArray(got[RECENT]) ? got[RECENT] : []).find(v => v?.bvid === bvid);
      // No trustworthy title yet and none from an earlier visit: the later record fills it in.
      if (!title && !prev?.title) return;
      const entry = {bvid, title: title || prev.title, cover: (fresh && core.cover(meta('og:image') || meta('image'))) || prev?.cover || '', up: up || prev?.up || '', mid: mid || prev?.mid || '', at: Date.now()};
      const next = core.visit(got[RECENT], entry);
      await chrome.storage.local.set({[RECENT]: next});
      if (open) recent = next;
    } catch (_) {}
  }

  /* ---------- the way in: a "/" keycap at the end of B 站's search well ---------- */
  // Our own node, added as the last child of the search form once Vue has hydrated the header (hydration-signal.js),
  // and put back if B 站 re-renders the form. Shown by slate.css on the homepage and the video page; hidden while
  // the field is being typed in. A click opens the palette.
  let keycap = null, formWatch = null, keyForm = null;
  const hydrated = () => html.hasAttribute('data-btr-hydrated');
  function placeKey() {
    const form = enabled() && hydrated() ? document.querySelector('.bili-header__bar #nav-searchform') : null;
    if (!form) { keycap?.remove(); formWatch?.disconnect(); keyForm = null; return; }
    if (!keycap) {
      keycap = el('kbd', 'btr-sl-kbd', '/');
      keycap.dataset.btrFlowOwned = '';
      keycap.title = `命令面板（/ 或 ${MOD}K）`;
      keycap.setAttribute('aria-hidden', 'true');
      keycap.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
      keycap.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); openPalette(); });
    }
    if (keycap.parentNode !== form || form.lastElementChild !== keycap) form.append(keycap);
    if (keyForm !== form) {
      formWatch?.disconnect(); keyForm = form;
      formWatch = new MutationObserver(() => { if (keycap.parentNode !== form || !form.isConnected) queueMicrotask(placeKey); });
      formWatch.observe(form, {childList: true});
      if (form.parentNode) formWatch.observe(form.parentNode, {childList: true});
    }
  }
  if (!hydrated()) {
    const wait = new MutationObserver(() => { if (hydrated()) { wait.disconnect(); placeKey(); } });
    wait.observe(html, {attributes: true, attributeFilter: ['data-btr-hydrated']});
  }

  /* ---------- wiring ---------- */
  addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    const k = e.key;
    const own = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const other = MAC ? e.ctrlKey && !e.metaKey : e.metaKey && !e.ctrlKey;
    const combo = (k === 'k' || k === 'K') && !e.altKey && !e.shiftKey && (own || other);
    const slash = k === '/' && !e.metaKey && !e.ctrlKey && !e.altKey;
    if (!combo && !slash) return;
    if (open) {
      if (combo) { e.preventDefault(); e.stopPropagation(); close(); }
      return;
    }
    if (!enabled()) return;
    // Ctrl+K on a Mac deletes to the end of the line in a text field: only ⌘K opens from there.
    if ((slash || other) && typing(e)) return;
    if (slash && e.repeat) return;
    e.preventDefault(); e.stopPropagation();
    openPalette();
  }, true);

  slate.on(() => {
    scheduleRecord();
    placeKey();
    if (open && !enabled()) close();
  });
  scheduleRecord();
  placeKey();
  // The header may be built after document_idle (or rebuilt): look for the form a few more times.
  let keyTries = 0;
  const keyPoll = setInterval(() => { placeKey(); if (keyForm?.isConnected || ++keyTries > 20) clearInterval(keyPoll); }, 500);

  globalThis.__BTR_SLATE_PALETTE__ = Object.freeze({
    open: (opts = {}) => openPalette(opts), close, toggle: () => (open ? (close(), false) : openPalette()), isOpen: () => open
  });
})();
