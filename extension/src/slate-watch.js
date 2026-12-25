/* BiliThrottle 场记 (Slate) — the video page. Isolated world, document_idle, after studio.js and watch-layout.js
 * slate-boot.js and slate-watch.css reserve the final geometry. Before
 * hydration, read the server markup and keep our layers outside #app. Move
 * the rail labels and 脉络 into their real slots once Vue owns the tree.
 * Set data-btr-sl-railready after the visible covers are ready to paint.
 *
 * - 脉络, 选集, 接下来, 速览 and 弹幕 share the rail. Hold the reader's
 *   selection and scroll anchor during part changes. AI text is read from
 *   the local index. Only an explicit request starts analysis.
 * - The byline shares the toolbar when it fits. Keep the short date, the
 *   description cut and the expansion control aligned with that row.
 * - Reuse B 站's SVG for the heat curve and the small poster for the wash.
 *   Camera geometry comes from video metadata. The optional low-rate
 *   sampler and the idle timer live in slate-light.js.
 * - The native player keeps its controls, wide mode, fullscreen and mini
 *   player. Cinema fits the decoded picture, excluding the sending row.
 *
 * Use the shared read/write pass with studio.js and slate-boot.js. Leave
 * nonessential work (comment styles, heat data) for idle time.
 */
(function () {
  'use strict';
  const core = globalThis.__BTR_SLATE_WATCH_CORE__, slate = globalThis.__BTR_SLATE_CORE__, OUT = globalThis.__BTR_SLATE_OUTLINE__;
  if (!core || !slate || window.top !== window || globalThis.__BTR_SLATE_WATCH__) return;

  const html = document.documentElement;
  const CONTAINER = '.video-container-v1', LEFT = '.left-container', RIGHT = '.right-container', INNER = '.right-container-inner';
  const UP = '.up-panel-container, .members-info-container';
  const POD = '.video-pod, .base-video-sections-v1, .multi-page-v1';
  const RELATED = '.recommend-list-v1, .recommend-list-pr';
  const AUTOPLAY = '.next-play .switch-btn';
  const VIDEO = '#bilibili-player video, .bpx-player-video-wrap video, #bilibili-player bwp-video, .bpx-player-video-wrap bwp-video';
  // data-btr-sl-byline is slate-boot.js's from the first frame; this script takes it off (and puts it back) only.
  const ATTRS = ['data-btr-cinema-peek', 'data-btr-cinema-rest', 'data-btr-cinema', 'data-btr-rail-tab', 'data-btr-rail-show', 'data-btr-sl-heat', 'data-btr-sl-notabs',
    'data-btr-sl-byline', 'data-btr-sl-nodesc', 'data-btr-sl-descopen', 'data-btr-sl-date', 'data-btr-sl-vwait', 'data-btr-sl-auto',
    'data-btr-sl-scrub', 'data-btr-sl-webscreen', 'data-btr-sl-minidock', 'data-btr-sl-podcount', 'data-btr-sl-podscroll', 'data-btr-sl-podready',
    'data-btr-sl-podnum', 'data-btr-sl-lead', 'data-btr-sl-railready', 'data-btr-sl-podshort', 'data-btr-sl-tbdone', 'data-btr-sl-cmcv', 'data-btr-sl-upw'];
  const VARS = ['--btr-sl-up-order', '--btr-sl-up-max', '--btr-sl-up-w', '--btr-sl-pod-room', '--btr-sl-pod-from', '--btr-sl-date', '--btr-sl-mini-lift'];
  const TAB_KEY = 'btr-slate-rail-tab', TAB_KEY_POD = 'btr-slate-rail-tab-pod';
  // Mirrors slate-boot.js reads synchronously at document_start (slate-outline-core.js explains the index).
  const OUTLINE_IDX = 'btr-slate-outline-idx', AI_FLAG = 'btr-slate-ai', BRIEF_IDX = 'btr-slate-brief-idx';
  const RELATED_KEY = 'cleanVideoRelated';
  const ANCHORS = typeof CSS !== 'undefined' && CSS.supports?.('anchor-name: --btr-a') && CSS.supports?.('top: anchor(top)');

  let on = false, loaded = false, frame = 0, videoKey = '', bvid = '', seenVideo = false, ready = false;
  let studioPrefs = globalThis.__BTR_STUDIO_CORE__?.settings?.({}) || {studioHidden: []}, relatedOff = false;
  // Until this tab's own ai-status answer, the last one mirrored: the tabs and the 脉络 plan then agree with what
  // slate-boot.js and slate-watch.css decided before the first frame.
  let aiUsable = readFlag(), aiChecked = false, aiOpen = false, slotWatched = null;
  let tabs = [], tab = '', shownTab = '', tabMode = false, podTab = false, podShort = false, relatedHere = false;
  let host = null, refs = null, verdictEl = null, outlineEl = null, moreEl = null, ambient = null, heatEl = null, railTop = null;
  let video = null, lastTick = 0, duration = 0;
  let chapters = [], chapterSig = '', staleChapters = {sig: '', until: 0};
  let heatData = null, heatD = '', staleHeatD = '', heatDur = 0, verdictSig = '', cover = '';
  let aiHits = {key: '', brief: null, outline: null};
  let sized = null, scrubbed = null, progress = '', scrubRects = null;
  let picked = null, poster = null, posterWait = null, hydratedAt = 0;
  const started = performance.now();
  function readFlag() { try { return localStorage.getItem(AI_FLAG) === '1'; } catch (_) { return false; } }
  /** This page as slate-boot.js names it for the 脉络 decision: "<BV…|av…>|<part>". */
  function pageKey() {
    const m = location.pathname.match(/\/video\/(BV[0-9A-Za-z]{10}|av\d+)/i);
    return m ? `${m[1]}|${new URLSearchParams(location.search).get('p') || '1'}` : '';
  }
  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : {matches: false};
  /* A theme change comes with <html data-btr-theme-flip> for a frame or two (slate-boot.js). slate.css drops the light
     DOM's transitions under it, but a document sheet does not reach into a shadow root: every shadow sheet of ours, and
     every B 站 comment sheet we patch, carries this rule, so the rail tabs and the reply box change theme in the same
     frame as the page instead of fading through the old colours. The id repeated three times outranks any transition
     in the component's own sheet (ui-kit.js uses the same rule). */
  const FLIP_HOST = ':host-context(html[data-btr-theme-flip])', FLIP_N = `${FLIP_HOST} :not(#btr-n#btr-n#btr-n)`;
  const FLIP = `${FLIP_HOST},${FLIP_N},${FLIP_N}::before,${FLIP_N}::after{transition:none!important}`;

  /* ---------- small helpers ---------- */
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  const svgEl = (tag, attrs = {}) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  function setAttr(name, value, node = html) {
    if (value == null || value === false) { if (node.hasAttribute(name)) node.removeAttribute(name); }
    else if (node.getAttribute(name) !== String(value)) node.setAttribute(name, value);
  }
  // Writes only what changes: an unchanged attribute set again still invalidates style, and the next layout read in
  // the same pass would pay for a full layout of B 站's page.
  const hide = (node, hidden) => { if (node.hidden !== hidden) node.hidden = hidden; };
  const flags = () => (html.getAttribute('data-btr-slate') || '').split(/\s+/);
  const moving = () => flags().includes('motion') && !reduced.matches;
  const alive = () => { try { return !!chrome.runtime?.id; } catch (_) { return false; } };
  const studio = () => globalThis.__BTR_STUDIO__;
  const screenMode = () => document.querySelector('.bpx-player-container')?.dataset.screen || 'normal';
  const embedded = () => ['normal', 'wide'].includes(screenMode()) && !document.fullscreenElement;
  /** 网页全屏 or full screen: the player covers the page (studio.js hands the page back to B 站 meanwhile). */
  const immersed = () => ['web', 'full', 'fullscreen'].includes(screenMode()) || !!document.fullscreenElement ||
    !!document.body?.classList.contains('player-fullscreen-fix');
  const shown = n => !!n && n.isConnected && getComputedStyle(n).display !== 'none';
  /** Stops the page's player shortcuts (Space, arrows) for keys pressed on our controls. */
  const keepKeys = e => { if (e.target instanceof HTMLButtonElement || e.composedPath()[0] instanceof HTMLButtonElement) e.stopPropagation(); };
  const clock = t => slate.clock(t);

  function idOf() {
    const m = location.pathname.match(/\/video\/(BV[0-9A-Za-z]{10}|av\d+)/i);
    if (!m) return null;
    const p = Number(new URLSearchParams(location.search).get('p')) || 1;
    return {key: `${m[1]}:${p}`, bvid: /^BV/i.test(m[1]) ? m[1] : ''};
  }
  function findVideo() { return document.querySelector(VIDEO); }
  function videoDuration() {
    const d = Number(video?.duration);
    if (d > 0 && Number.isFinite(d)) return d;
    return core.parseClock(document.querySelector('.bpx-player-ctrl-time-duration')?.textContent) || 0;
  }
  const now = () => Number(video?.currentTime) || 0;
  function seek(t) {
    const v = findVideo();
    if (!v || !Number.isFinite(t)) return;
    try { v.currentTime = Math.max(0, t); } catch (_) { /* not seekable yet */ }
  }

  /* ---------- the rail tabs ---------- */
  const TABS_CSS = `
:host{all:initial;display:block;margin:0;font:var(--sl-t-control,500 14px/20px system-ui);color:var(--sl-ink,#141416);-webkit-font-smoothing:antialiased}
:host([hidden]),[hidden]{display:none!important}
/* The strip is drawn where slate-watch.css held its place (40px and the hairline). Put in while the rail is held or
   fading in, it comes in with the rail (slate.css's fade, on this host): the labels have no fade of their own then,
   or they would come in slower than the rest. Only a strip first put into a rail already shown (data-in) brings its
   labels in by itself, the underline with them. */
:host([data-in]) :is(.strip,.auto,.ind,.edit){animation:fade var(--sl-dur-3,.32s) var(--sl-ease-out,ease) both}
@keyframes fade{from{opacity:0}}
*{box-sizing:border-box}
.bar{position:relative;display:flex;align-items:center;gap:20px;border-bottom:1px solid var(--sl-rule,rgba(20,20,22,.1))}
.strip{display:flex;flex:1 1 auto;align-items:center;gap:20px;min-width:0}
.ind{position:absolute;left:0;bottom:-1px;height:2px;width:0;background:var(--sl-ink,#141416);pointer-events:none;
  transition:transform var(--sl-dur-3,.32s) var(--sl-ease-out,ease),width var(--sl-dur-3,.32s) var(--sl-ease-out,ease)}
.ind.still{transition:none}
.tab{display:flex;align-items:center;gap:6px;height:40px;min-width:0;padding:0;border:0;background:none;cursor:pointer;white-space:nowrap;
  font:var(--sl-t-control,500 14px/20px system-ui);color:var(--sl-ink-3,#5f6168);transition:color var(--sl-dur-2,.2s)}
.tab small{font:var(--sl-t-code,500 11px/16px monospace);color:var(--sl-ink-3,#5f6168);font-variant-numeric:tabular-nums}
.tab:hover,.tab[aria-selected=true]{color:var(--sl-ink,#141416)}
.tab:focus-visible,.auto:focus-visible,.go:focus-visible,.edit:focus-visible{outline:var(--sl-focus-ring,2px solid #b8265c);outline-offset:2px;border-radius:4px}
.auto{display:flex;align-items:center;gap:8px;height:40px;padding:0;border:0;background:none;cursor:pointer;
  font:400 12px/16px var(--sl-sans,system-ui);color:var(--sl-ink-3,#5f6168)}
.sw{position:relative;flex:none;width:28px;height:16px;border-radius:999px;background:var(--sl-rule-2,rgba(20,20,22,.18));transition:background-color var(--sl-dur-2,.2s)}
.sw::after{content:"";position:absolute;left:2px;top:2px;width:12px;height:12px;border-radius:50%;background:var(--sl-paper,#efeeeb);
  transition:left var(--sl-dur-3,.32s) var(--sl-ease-spring,ease)}
.auto[aria-checked=true] .sw{background:var(--sl-ink,#141416)}
.auto[aria-checked=true] .sw::after{left:14px}
/* 调整布局 at the strip's right end: the layout editor's one entry on the page (the palette has its own). */
.edit{display:grid;place-items:center;flex:none;width:32px;height:32px;margin-right:-6px;padding:0;border:0;border-radius:var(--sl-r-m,8px);background:none;cursor:pointer;
  color:var(--sl-ink-3,#5f6168);transition:background-color var(--sl-dur-2,.2s),color var(--sl-dur-2,.2s)}
.edit:hover{background:var(--sl-state-hover,rgba(20,20,22,.06));color:var(--sl-ink,#141416)}
.edit svg{width:18px;height:18px}
.empty{padding:20px 0 4px}
.empty .k{margin:0;font:var(--sl-t-label,500 12px/16px system-ui);letter-spacing:.02em;color:var(--sl-ink-3,#5f6168)}
.empty .q{margin:8px 0 16px;font:var(--sl-t-title,500 15px/22px system-ui);color:var(--sl-ink,#141416);text-wrap:balance}
.go{height:32px;padding:0 14px;border:0;border-radius:var(--sl-r-m,8px);background:var(--sl-ink,#141416);color:var(--sl-paper,#fff);cursor:pointer;
  font:var(--sl-t-control,500 14px/20px system-ui);transition:transform var(--sl-dur-3,.32s) var(--sl-ease-spring,ease),opacity var(--sl-dur-2,.2s)}
.go:hover{opacity:.88}
.go:active{transform:scale(var(--sl-scale-press,.96));transition-duration:var(--sl-dur-1,.12s)}
@media (prefers-reduced-motion:reduce){.ind,.go,.sw,.sw::after,.edit{transition:none}.strip,.auto,.ind,.edit{animation:none}}
:host-context(html:not([data-btr-slate~=motion])) :is(.strip,.auto,.ind,.edit){animation:none}
${FLIP}
`;

  function buildTabs() {
    host = document.createElement('btr-slate-tabs');
    host.id = 'btr-sl-tabs';
    host.dataset.btrFlowOwned = '';
    const root = host.attachShadow({mode: 'open'});
    const bar = el('div', 'bar');
    const strip = el('div', 'strip');
    strip.setAttribute('role', 'tablist');
    strip.setAttribute('aria-label', '侧栏');
    const ind = el('span', 'ind still');
    const buttons = new Map();
    for (const id of core.TABS) {
      const b = el('button', 'tab');
      b.append(el('span', '', core.TAB_LABEL[id]));
      b.type = 'button';
      b.id = `tab-${id}`;
      b.dataset.tab = id;
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => select(id, true));
      buttons.set(id, b);
      strip.append(b);
    }
    strip.addEventListener('keydown', e => {
      const list = [...buttons.values()].filter(b => !b.hidden);
      const i = list.indexOf(e.composedPath().find(n => n?.classList?.contains('tab')));
      if (i < 0) return;
      const to = {ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: list.length - 1}[e.key];
      if (to == null) return;
      e.preventDefault();
      const next = list[(to + list.length) % list.length];
      for (const b of list) b.tabIndex = b === next ? 0 : -1;
      next.focus();
    });
    // 连播 belongs to the list under 接下来; the switch forwards to B 站's own.
    const auto = el('button', 'auto');
    auto.type = 'button';
    auto.setAttribute('role', 'switch');
    auto.hidden = true;
    auto.append(el('span', '', '连播'), el('span', 'sw'));
    auto.addEventListener('click', () => {
      if (!tabMode) return; // B 站's switch answers clicks only once its script has hydrated it
      document.querySelector(AUTOPLAY)?.click();
      requestAnimationFrame(() => requestAnimationFrame(syncAuto));
    });
    const edit = el('button', 'edit');
    edit.type = 'button';
    edit.title = '调整布局';
    edit.setAttribute('aria-label', '调整布局');
    const icon = svgEl('svg', {viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'});
    icon.append(svgEl('path', {d: 'M4.5 5.5h15v13h-15zM14 5.5v13M16.5 9h1M16.5 12h1'}));
    edit.append(icon);
    // The editor opens on the page Vue owns: a click on the strip drawn before then opens it once the strip is live.
    edit.addEventListener('click', e => { const keys = e.detail === 0; if (tabMode) studio()?.edit(true, keys); else editLater = {keys}; });
    bar.append(strip, auto, edit, ind);
    const empty = el('section', 'empty');
    empty.setAttribute('role', 'tabpanel');
    empty.setAttribute('aria-labelledby', 'tab-brief');
    empty.hidden = true;
    const q = el('p', 'q');
    const go = el('button', 'go', '开始');
    go.type = 'button';
    go.addEventListener('click', () => { globalThis.__BTR_AI__?.open('brief'); requestAnimationFrame(watchAi); });
    empty.append(el('p', 'k', 'AI 速览'), q, go);
    root.append(el('style', '', TABS_CSS), bar, empty);
    root.addEventListener('keydown', keepKeys);
    root.addEventListener('keyup', keepKeys);
    new ResizeObserver(() => placeIndicator(true)).observe(bar);
    refs = {root, strip, ind, buttons, auto, edit, empty, q, go};
  }

  /**
   * The underline under the selected tab. It needs the tab's place (a layout read), so it is measured only after the
   * browser has laid the page out: by the strip's ResizeObserver, or in the next frame pass's reads when the tab
   * changed (queueIndicator), never in the middle of a pass's writes.
   */
  let indAt = '', indLater = false, indDue = null;
  function measureIndicator() {
    const b = refs?.buttons.get(tab);
    return b && !b.hidden && b.isConnected ? {w: b.offsetWidth, x: b.offsetLeft} : {w: 0, x: 0};
  }
  function drawIndicator(m, still = false) {
    if (!refs || !m) return;
    if (!m.w) { refs.ind.style.width = '0'; indAt = ''; return; }
    const at = `${m.w}|${m.x}`;
    if (at === indAt) return;
    indAt = at;
    refs.ind.classList.toggle('still', still);
    refs.ind.style.width = `${m.w}px`;
    refs.ind.style.transform = `translateX(${m.x}px)`;
    if (still) requestAnimationFrame(() => refs?.ind.classList.remove('still'));
  }
  function placeIndicator(still = false) { if (refs) drawIndicator(measureIndicator(), still); }
  /** Moves the underline in the next frame pass (measured in its reads). `still`: without its slide. */
  function queueIndicator(still = false) {
    indDue = {still: indDue ? indDue.still && still : still};
    schedule(false);
  }

  /** What the page offers for the tabs, respecting the blocks the user hid in the layout editor. */
  function inventory(rail) {
    const hidden = new Set(studioPrefs.studioHidden || []);
    const pod = rail.querySelector(POD);
    const podItems = pod ? Math.max(pod.querySelectorAll('.video-pod__item').length, pod.querySelectorAll('.page-item, .list-box > li, .video-episode-card').length) : 0;
    const dm = rail.querySelector('#danmukuBox');
    return {
      // podShort: the list ends above the column's bottom, so the recommendations follow it under 选集 (no 接下来 tab).
      pod: !!pod && !hidden.has('pod'), podItems, podShort,
      related: !!rail.querySelector(RELATED) && !relatedOff && !html.hasAttribute('data-btr-scene-video'),
      // An AI panel opened from elsewhere (the quick panel, the palette) docks under 速览 even while AI is not set up.
      ai: aiUsable || aiOpen,
      danmaku: !!dm && !dm.classList.contains('overseas-hidden') && !hidden.has('danmaku')
    };
  }

  function remembered(pod = podTab) {
    try { return sessionStorage.getItem(pod ? TAB_KEY_POD : TAB_KEY) || ''; } catch (_) { return ''; }
  }
  /** The tab that shows first on this page, without touching anything: the same choice slate-watch.css makes from the
   * server-rendered rail and html[data-btr-sl-memtab(-pod)] before the strip is drawn. */
  function firstTab(rail) {
    const list = core.railTabs(inventory(rail));
    return core.pickTab(list, remembered(list.includes('pod')));
  }
  function remember(id) {
    try { sessionStorage.setItem(podTab ? TAB_KEY_POD : TAB_KEY, id); } catch (_) {}
  }

  /** "（1/40）" → "1/40" next to 选集: B 站's own position in the collection. */
  function podCount(rail) {
    const t = rail?.querySelector('.video-pod__header .amt')?.textContent || '';
    const m = t.match(/(\d+)\s*\/\s*(\d+)/);
    return m ? `${m[1]}/${m[2]}` : '';
  }

  /**
   * The strip's content for this page: which tabs, the 选集 count, the tab that shows. Shared by the strip drawn early
   * (labels only, in the held place) and the live one in the rail. Returns whether the tab list changed.
   */
  function fillTabs(rail, next) {
    if (!host) buildTabs();
    const changed = next.join() !== tabs.join();
    tabs = next;
    for (const [id, b] of refs.buttons) hide(b, !tabs.includes(id));
    const count = podCount(rail), pb = refs.buttons.get('pod');
    if ((pb.querySelector('small')?.textContent || '') !== count) {
      pb.querySelector('small')?.remove();
      if (count) pb.append(el('small', '', count));
    }
    if (changed || !tabs.includes(tab)) tab = core.pickTab(tabs, remembered());
    return changed;
  }

  function syncTabs(box) {
    const rail = box?.querySelector(`:scope > ${RIGHT}`);
    const inner = rail?.querySelector(INNER) || rail;
    const st = studio();
    const have = rail ? inventory(rail) : {};
    const next = rail ? core.railTabs(have) : [];
    podTab = next.includes('pod');
    relatedHere = !!have.related;
    const want = !!inner && !!st?.active() && !st.editing() && next.length >= 2;
    // No strip at all (one block, nothing to switch): slate-watch.css stops holding its place.
    setAttr('data-btr-sl-notabs', want ? null : '');
    if (!want) {
      tabMode = false;
      setAttr('data-btr-rail-tab', null); setAttr('data-btr-rail-show', null); setAttr('data-btr-sl-auto', null); setAttr('data-btr-sl-podcount', null);
      if (host) hide(host, true);
      if (host && !inner) host.remove();
      return;
    }
    const early = host?.parentNode === railTop && !!railTop;
    const changed = fillTabs(rail, next);
    // A sibling of the column's blocks, never inside a block Vue renders. Where it shows is decided by CSS order
    // (the layout orders the column), so once it is in the column it is not moved again: the workbench card
    // places itself among the same siblings, and two scripts re-placing nodes against each other would loop.
    const up = inner.querySelector(UP);
    const anchor = up && [...inner.children].find(c => c === up || c.contains(up));
    // Just inserted, the strip is measured by its ResizeObserver once laid out, not by a forced layout here. Drawn
    // early in the held place, it comes over as it is (its labels already shown, its underline already placed).
    indLater = host.parentNode !== inner && !early;
    // Only a layer already shown has faded the strip in: moved over before the rail is ready, the strip is still
    // unseen and must come in with the rail's own fade (as a child of the column), not at full ink a frame early.
    if (early) { if (html.hasAttribute('data-btr-sl-railready')) host.dataset.still = ''; else delete host.dataset.still; }
    else if (host.parentNode !== inner && html.hasAttribute('data-btr-sl-railshown')) host.dataset.in = '';
    if (host.parentNode !== inner) inner.insertBefore(host, anchor ? anchor.nextSibling : inner.firstChild);
    // The layout orders the UP card by its slot in the user's order; a co-creators card (联合投稿) is not in the
    // layout's list, so it is given the same slot through a variable.
    const slot = (studioPrefs.studioOrder || []).indexOf('up');
    const upOrder = slot >= 0 ? (slot + 1) * 2 : up ? parseInt(getComputedStyle(up).order, 10) || 0 : -2;
    setVar('--btr-sl-up-order', String(upOrder));
    const order = String(upOrder + 1);
    if (host.style.order !== order) host.style.order = order;
    hide(host, false);
    // The tab says where this video is in the list; the list's own header then does not say it again.
    setAttr('data-btr-sl-podcount', podTab && podCount(rail) ? '' : null);
    tabMode = true;
    if (editLater) { const later = editLater; editLater = null; st.edit(true, later.keys); }
    if (editFocus) { editFocus = false; refs.edit.focus({preventScroll: true}); }
    // 速览 picked before the strip was live: its panel opens now, as the click would have opened it.
    if (briefLater) { briefLater = false; if (tab === 'brief' && !globalThis.__BTR_AI__?.isOpen()) globalThis.__BTR_AI__?.open('brief'); }
    apply();
    if (changed && !indLater) queueIndicator(true);
    indLater = false;
  }

  /**
   * The 连播 switch mirrors B 站's, and shows only under 接下来 while B 站 has one: from the first frame, on the strip drawn
   * before Vue has hydrated too (the server sends B 站's switch). Its state then is the reader's own as B 站 will set it
   * (localStorage recommend_auto_play, "close" when turned off; the server always sends it on).
   */
  function syncAuto() {
    if (!refs) return;
    const sw = document.querySelector(AUTOPLAY);
    const early = !tabMode && !!railTop && host?.parentNode === railTop;
    // Under 接下来, or under 选集 when a short list has the recommendations under it (there is no 接下来 tab then).
    const show = (tabMode || early) && !!sw && (tab === 'next' || (tab === 'pod' && podShort && relatedHere));
    hide(refs.auto, !show);
    setAttr('data-btr-sl-auto', show ? '' : null);
    if (show) setAttr('aria-checked', String(ready ? sw.classList.contains('on') : autoplayPref()), refs.auto);
  }
  function autoplayPref() { try { return localStorage.getItem('recommend_auto_play') !== 'close'; } catch (_) { return true; } }

  /** The selected tab on the strip itself: ARIA and the roving tab stop. */
  function markTabs() {
    // While the arrow keys move focus along the strip, the focused tab keeps the tab stop.
    const roving = refs.root.activeElement?.classList?.contains('tab');
    for (const [id, b] of refs.buttons) {
      const sel = id === tab;
      setAttr('aria-selected', String(sel), b);
      if ((!roving || sel) && b.tabIndex !== (sel ? 0 : -1)) b.tabIndex = sel ? 0 : -1;
    }
  }

  /** Writes the tab state: attributes for the CSS, ARIA, the indicator and the 速览 starter. */
  function apply(animate = false) {
    if (!tabMode || !refs) return;
    const show = core.railShow(tab, {podTab, aiOpen, podShort, related: relatedHere});
    setAttr('data-btr-rail-tab', tab);
    setAttr('data-btr-rail-show', show.join(' '));
    markTabs();
    drawStarter(show);
    syncAuto();
    if (tab !== shownTab || animate) { shownTab = tab; if (!indLater) queueIndicator(!animate || !moving()); }
    // The 弹幕 tab is the list's header: the list opens with the tab, once per visit to the tab.
    if (tab !== 'danmaku') dmOpened = false;
    else if (!dmOpened) dmOpened = openDanmaku();
  }

  /** Our 速览 starter under the strip (in the strip's own shadow root), drawn wherever the strip is. */
  function drawStarter(show) {
    hide(refs.empty, !show.includes('empty'));
    if (refs.empty.hidden) return;
    // The length the page was sent with, for the video it was loaded with (the line is then the same before and after
    // the player is there); after a move inside the page, the player's.
    const d = stateNumbers().duration || videoDuration() || 0;
    const mins = d > 0 ? Math.max(1, Math.round(d / 60)) : 0;
    const text = mins ? `值不值得花这 ${mins} 分钟，哪几段值得看` : '值不值得看完，哪几段值得看';
    if (refs.q.textContent !== text) refs.q.textContent = text;
  }

  function select(id, byUser = false) {
    if (!tabMode) return byUser && selectEarly(id);
    if (!tabs.includes(id)) return false;
    const was = tab;
    tab = id;
    remember(id);
    if (byUser && id === 'brief' && !(globalThis.__BTR_AI__?.isOpen() && aiOpen)) globalThis.__BTR_AI__?.open('brief');
    watchAi();
    apply(was !== id);
    // Keep the tab strip in view inside the scrolling column.
    const rail = host?.closest(RIGHT);
    if (rail && host) {
      const top = host.getBoundingClientRect().top - rail.getBoundingClientRect().top;
      if (top < 0) rail.scrollTop += top - 8;
    }
    return true;
  }

  /**
   * A tab clicked on the strip drawn early (before Vue has hydrated): B 站's tree is not ours to change yet, so the
   * choice is remembered (sessionStorage, as any tab click) and mirrored to html[data-btr-sl-memtab] /
   * [data-btr-sl-memtab-pod], from which slate-watch.css already picks the blocks shown under the held place. The strip
   * marks it at once; once the strip is in the rail, syncTabs picks the remembered tab like on any later page. 速览
   * opens its panel then (the panel docks in the rail).
   */
  let briefLater = false, editLater = null, editFocus = false;
  /**
   * Focuses 调整布局 on the tab strip: the layout editor hands focus back to it on close, before the strip is back
   * (it comes back in the next frame pass, which then focuses it). True when the strip is this page's entry.
   */
  function focusEdit() {
    if (!refs?.edit || !on || !studio()?.active()) return false;
    if (tabMode && host?.isConnected && !host.hidden) refs.edit.focus({preventScroll: true}); else editFocus = true;
    return true;
  }
  function selectEarly(id) {
    if (!host || host.parentNode !== railTop || !railTop || !tabs.includes(id)) return false;
    tab = id;
    remember(id);
    setAttr(podTab ? 'data-btr-sl-memtab-pod' : 'data-btr-sl-memtab', id);
    briefLater = id === 'brief';
    markTabs();
    if (tab !== shownTab) { shownTab = tab; queueIndicator(!moving()); }
    schedule();
    return true;
  }

  /** The danmaku list starts folded; one click on its header opens it, then the player re-measures. True once open. */
  let dmOpened = false;
  function openDanmaku() {
    const box = document.getElementById('danmukuBox');
    const header = box?.querySelector('.bui-collapse-header');
    if (!header) return false;
    if (!box.querySelector('.bui-collapse-wrap-folded')) return true;
    // Only once the box shows (the tab attributes are already written): opened while hidden, B 站 measures the list
    // at 0px and it stays a bare header. Not open yet (the player not wired up): the next sync tries again.
    if (!shown(box)) return false;
    header.click();
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return !box.querySelector('.bui-collapse-wrap-folded');
  }

  /* ---------- AI: availability, the docked panel, cached results ---------- */
  async function checkAi() {
    if (!alive()) { aiUsable = false; return; }
    let r = null;
    try { r = await chrome.runtime.sendMessage({type: 'ai-status'}); } catch (_) { r = null; }
    aiUsable = !!(r?.ok && r.enabled && r.configured && r.granted);
    aiChecked = true;
    // Mirrored for the next video page's first frame; a change asks slate-boot.js to decide this page's 脉络 again.
    if (mirror(AI_FLAG, aiUsable ? '1' : '0')) replan();
    schedule();
  }
  /** Writes a localStorage mirror; true when the value changed. */
  function mirror(key, value) {
    try {
      if (localStorage.getItem(key) === value) return false;
      localStorage.setItem(key, value);
      return true;
    } catch (_) { return false; }
  }
  // The AI panel docks into the workbench's assistant slot; the slot's hidden flag says whether it is open.
  const slotWatch = new MutationObserver(() => watchAi());
  function watchAi() {
    const slot = globalThis.__BTR_WATCH__?.assistantSlot?.() || null;
    if (slot !== slotWatched) {
      slotWatch.disconnect();
      if (slot) slotWatch.observe(slot, {attributes: true, attributeFilter: ['hidden']});
      slotWatched = slot;
    }
    const open = !!(slot && !slot.hidden && globalThis.__BTR_AI__?.isOpen());
    if (open === aiOpen) return;
    aiOpen = open;
    // Opened from somewhere else (the quick panel, the toolbar popup): bring its tab forward so it is not left
    // docked in a hidden card.
    // The strip gains 速览 in the next pass when AI is not set up (inventory: the open panel counts).
    if (open && tabMode && tab !== 'brief') { tab = 'brief'; remember('brief'); schedule(); }
    apply(true);
  }

  /**
   * The cached 速览 and outline for this video, read once per video and again when the cache changes. The two indexes
   * slate-boot.js reads before the first frame are rebuilt from the same read: the outline index (which videos have a
   * cached outline, its rows and notes) and the brief index (which have a 速览 that points at timecodes).
   */
  async function loadAi() {
    const mine = videoKey;
    let cache = null, read = false;
    if (alive()) {
      try { cache = (await chrome.storage.local.get('aiCache')).aiCache || null; read = true; } catch (_) { cache = null; }
    }
    const ai = read ? await aiCore(cache) : null;
    if (!on) return;
    // Without the parsers a cache with answers in it is left as the mirrors last had it (never emptied by a failed load).
    if (read && OUT && (ai || !cacheItems(cache))) {
      const outlines = OUT.index(cache, text => ai.parseOutline(text));
      const pointsAt = text => {
        const p = ai.parseVerdict(text);
        return core.focusTimes(p, p.oneLine ? ai.tokenize(p.oneLine, 0).filter(k => k.type === 'time') : []).length > 0;
      };
      mirror(BRIEF_IDX, JSON.stringify(core.briefIndex(cache, pointsAt)));
      if (mirror(OUTLINE_IDX, JSON.stringify(outlines))) replan();
    }
    if (mine !== videoKey) return;
    aiHits = {key: mine, brief: bvid ? core.pickCached(cache, bvid, ['brief', 'verdict']) : null, outline: bvid ? core.pickCached(cache, bvid, ['outline']) : null};
    syncVerdict();
    chapterSig = '';
    syncChapters();
    schedule();
  }
  const cacheItems = cache => (cache?.items && typeof cache.items === 'object' ? Object.keys(cache.items).length : 0);
  /**
   * ai-core.js's parsers, to read cached AI answers. They are not injected on video pages: with AI off and nothing
   * cached there is nothing to parse, so the file is loaded through need() (lifecycle's on-demand loader) only when the
   * cache has answers, and once per page. Resolves null when it cannot be loaded.
   */
  function aiCore(cache) {
    const have = globalThis.__BTR_AI_CORE__, need = globalThis.__BTR_NEED__;
    if (have || !cacheItems(cache) || typeof need !== 'function') return Promise.resolve(have || null);
    return need('src/ai-core.js').then(() => globalThis.__BTR_AI_CORE__ || null, () => null);
  }
  /** Asks slate-boot.js to decide this page's 脉络 again from the mirrors (it answers with 'btr-slate-outline'). */
  function replan() {
    try { globalThis.__BTR_SLATE__?.replan?.(); } catch (_) { /* slate-boot.js from another version */ }
    schedule();
  }

  /** One line under the title, only with a cached 速览: where to look, as timecodes. No verdict words. */
  function syncVerdict() {
    const ai = globalThis.__BTR_AI_CORE__, hit = aiHits.key === videoKey ? aiHits.brief : null;
    const d = videoDuration();
    let picks = [];
    if (hit && ai) {
      const parsed = ai.parseVerdict(hit.text, d);
      const times = parsed.oneLine ? ai.tokenize(parsed.oneLine, d).filter(k => k.type === 'time') : [];
      picks = core.focusTimes(parsed, times);
    }
    const sig = picks.length ? JSON.stringify(picks) : '';
    // The cache has been read for this video and says no line: its held row goes (rare: the brief index said one).
    if (!picks.length && aiHits.key === videoKey) setAttr('data-btr-sl-vwait', null);
    if (sig === verdictSig && (!picks.length || verdictEl?.isConnected)) return;
    verdictSig = sig;
    if (!picks.length) { verdictEl?.remove(); verdictEl = null; return; }
    if (!verdictEl) {
      verdictEl = el('div', 'btr-sl-verdict');
      verdictEl.id = 'btr-sl-verdict';
      verdictEl.dataset.btrFlowOwned = '';
      verdictEl.addEventListener('keydown', keepKeys);
    }
    const text = el('span', 'btr-sl-vtext', '重点在 ');
    const joins = core.joiners(picks.length);
    picks.forEach((p, i) => {
      text.append(timeButton(p.start, p.end));
      if (joins[i]) text.append(joins[i]);
    });
    // The label leads to the 速览 tab, where the whole answer is (the line holds only its timecodes).
    const go = el('button', 'btr-sl-label btr-sl-go', '速览');
    go.type = 'button';
    go.title = '在侧栏打开速览';
    go.addEventListener('click', () => { if (!select('brief', true)) globalThis.__BTR_AI__?.open('brief'); });
    verdictEl.replaceChildren(go, text);
    placeLeft();
  }
  function timeButton(t, end) {
    const b = el('button', 'btr-sl-time', end ? `${clock(t)}–${clock(end)}` : clock(t));
    b.type = 'button';
    b.setAttribute('aria-label', `跳到 ${clock(t)}`);
    b.addEventListener('click', () => seek(t));
    return b;
  }

  /* ---------- chapters ---------- */
  function readViewpoints() {
    const items = [...document.querySelectorAll('.bpx-player-ctrl-viewpoint-menu-item[data-time]')].map(li => ({
      time: li.dataset.time, title: li.querySelector('.bpx-player-ctrl-viewpoint-menu-item-content')?.textContent || li.textContent
    }));
    return core.viewpoints(items);
  }
  /** The chapter names above the progress bar: the UP主's (from the player API answer when slate-boot.js has it for
   * this page, else B 站's chapter menu), else the cached AI outline. */
  function syncChapters() {
    if (!on) return;
    duration = videoDuration();
    const o = decision();
    let list = o?.vp?.length >= 2 ? o.vp.map(c => ({from: c.from, title: c.content})) : readViewpoints(), source = 'up';
    // Right after a move to another video the old menu can still be there for a moment; skip it until it changes.
    if (!o?.vp?.length && list.length && staleChapters.sig && JSON.stringify(list) === staleChapters.sig && performance.now() < staleChapters.until) list = [];
    if (!list.length) {
      const ai = globalThis.__BTR_AI_CORE__, hit = aiHits.key === videoKey ? aiHits.outline : null;
      list = hit && ai ? ai.parseOutline(hit.text, duration).map(c => ({from: c.t, title: c.title})) : [];
      source = 'ai';
    }
    const items = slate.chapters(list, duration);
    const next = items.length >= 2 ? items : [];
    const nextSig = `${source}|${duration}|${JSON.stringify(next.map(c => [c.from, c.title]))}`;
    if (nextSig === chapterSig) return;
    chapterSig = nextSig; chapters = next;
    heatEl?.remove(); heatEl = null;
    schedule();
  }

  /* ---------- heat curves ---------- */
  function readPbp() {
    const svg = document.querySelector('.bpx-player-pbp svg');
    const path = svg?.querySelector('#bpx-player-pbp-curve-path path, clipPath path');
    const d = path?.getAttribute('d') || '';
    if (!d) return null;
    const vb = (svg.getAttribute('viewBox') || '0 0 1000 100').split(/[\s,]+/).map(Number);
    return {d, width: vb[2] > 0 ? vb[2] : 1000, height: vb[3] > 0 ? vb[3] : 100};
  }

  /**
   * Draws a heat curve into `box`: an area fading down plus its top line, twice — the part still to come and the
   * played part, split by the CSS variable --btr-sl-progress (0..1), set on our own block that holds a curve (the
   * control bar's), never on <html>. The colour is currentColor; `rest`
   * and `played` are the area's top opacities. Returns the root element.
   */
  let gradients = 0;
  function renderHeat(box, data, {height = 40, width = 1000, rest = 0.16, played = 0.36, line = [0.45, 0.95], fill = 0.94} = {}) {
    const n = ++gradients;
    const root = el('div', 'btr-sl-heat-curve');
    const area = core.curvePath(data.values, width, height, {closed: true, fill});
    const top = core.curvePath(data.values, width, height, {fill});
    const layer = (cls, a, l) => {
      const wrap = el('div', cls);
      const svg = svgEl('svg', {viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false'});
      const id = `btr-sl-hg-${n}-${cls}`;
      const grad = svgEl('linearGradient', {id, x1: '0', y1: '0', x2: '0', y2: '1'});
      grad.append(svgEl('stop', {offset: '0', 'stop-color': 'currentColor', 'stop-opacity': a}), svgEl('stop', {offset: '1', 'stop-color': 'currentColor', 'stop-opacity': (a / 8).toFixed(3)}));
      const defs = svgEl('defs');
      defs.append(grad);
      svg.append(defs, svgEl('path', {d: area, fill: `url(#${id})`}),
        svgEl('path', {d: top, fill: 'none', stroke: 'currentColor', 'stroke-opacity': l, 'stroke-width': '1', 'vector-effect': 'non-scaling-stroke'}));
      wrap.append(svg);
      return wrap;
    };
    root.append(layer('rest', rest, line[0]), layer('played', played, line[1]));
    box.replaceChildren(root);
    return root;
  }

  function readHeat() {
    const pbp = readPbp();
    if (pbp && pbp.d !== heatD && pbp.d !== staleHeatD) {
      heatD = pbp.d; staleHeatD = '';
      heatData = core.heat(pbp.d, {width: pbp.width, height: pbp.height});
      heatEl?.remove(); heatEl = null;
    }
  }

  /** The control bar: the curve and the chapter names, both shown by the CSS while the progress bar is hovered. */
  function afterCover() { if (on) schedule(false); }
  function syncHeat() {
    if (!heatEl && globalThis.__BTR_SLATE__?.afterFlight?.(afterCover)) return;
    const wrap = document.querySelector('.bpx-player-control-wrap');
    const want = !!((heatData || chapters.length) && wrap && flags().includes('glass') && embedded());
    bindScrub(); // the subtitles step aside on [data-btr-sl-scrub] with or without the curve
    if (!want) {
      if (heatEl) { heatEl.remove(); heatEl = null; }
      setAttr('data-btr-sl-heat', null);
      return;
    }
    const d = duration || videoDuration();
    if (heatEl && d !== heatDur) { heatEl.remove(); heatEl = null; }
    if (!heatEl) {
      heatDur = d;
      heatEl = el('div', 'btr-sl-heat');
      heatEl.dataset.btrFlowOwned = '';
      heatEl.setAttribute('aria-hidden', 'true');
      const lane = el('div', 'btr-sl-lane');
      const curve = el('div', 'btr-sl-heat-box');
      if (heatData) renderHeat(curve, heatData, {rest: 0.16, played: 0.36});
      heatEl.append(lane, curve);
      if (progress) heatEl.style.setProperty('--btr-sl-progress', progress);
    }
    if (heatEl.parentNode !== wrap) wrap.append(heatEl);
    layLane();
    bindScrub();
    setAttr('data-btr-sl-heat', heatData ? '' : 'lane');
  }

  /** Chapter names above the bar: every one at its start when they fit, else one that follows the pointer. */
  let laneSig = '', laneWidth = 0;
  function layLane() {
    const lane = heatEl?.querySelector('.btr-sl-lane');
    const bar = document.querySelector('.bpx-player-progress');
    if (!lane) return;
    if (!laneWidth && bar) laneWidth = bar.getBoundingClientRect().width;
    const mode = core.laneMode(chapters, laneWidth);
    const sig = `${mode}|${chapterSig}`;
    if (sig === laneSig && lane.childElementCount) return;
    laneSig = sig;
    lane.dataset.mode = mode;
    if (mode === 'all') {
      lane.replaceChildren(...chapters.map(c => {
        const s = el('span', 'chn', c.title);
        s.style.left = `${((c.from / (duration || 1)) * 100).toFixed(3)}%`;
        s.style.width = `calc(${(c.share * 100).toFixed(3)}% - 12px)`;
        return s;
      }));
    } else lane.replaceChildren(...(mode === 'one' ? [el('span', 'chn one')] : []));
  }
  /** The bar and the lane, measured when the pointer comes onto the progress bar (and after a resize), so moving
   * along it computes from clientX alone: no layout read after B 站 has just placed its preview frame. */
  function measureScrub() {
    const lane = heatEl?.querySelector('.btr-sl-lane'), bar = document.querySelector('.bpx-player-progress');
    if (!lane || !bar) { scrubRects = null; return; }
    const r = bar.getBoundingClientRect();
    scrubRects = {left: r.left, width: r.width, lane: lane.getBoundingClientRect().left};
  }
  function onScrub(e) {
    const lane = heatEl?.querySelector('.btr-sl-lane');
    if (!lane || !chapters.length) return;
    if (!scrubRects) measureScrub();
    const r = scrubRects;
    if (!r || !(r.width > 0)) return;
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const i = core.chapterAt(chapters, x);
    if (lane.dataset.mode === 'all') {
      // Scrubbing yields many pointer events within the same chapter. Only
      // the two labels at a boundary need to change, even on a long lecture.
      const next = lane.children[i];
      if (!next?.classList.contains('on')) {
        lane.querySelector('.on')?.classList.remove('on');
        next?.classList.add('on');
      }
    } else if (lane.dataset.mode === 'one' && lane.firstChild) {
      const c = lane.firstChild, half = Math.min(120, r.width / 2);
      if (c.textContent !== chapters[i].title) c.textContent = chapters[i].title;
      const at = `${Math.round(Math.max(half, Math.min(r.width - half, x * r.width)) + (r.left - r.lane))}px`;
      if (c.style.translate !== at) c.style.translate = at;
    }
  }
  // While the pointer is on the progress bar the glass grows and the curve unfolds (slate-watch.css). Keyed on an
  // attribute set here rather than :has(:hover) on the player, which re-matched on every hover change inside it.
  function onScrubIn(e) { measureScrub(); setAttr('data-btr-sl-scrub', ''); onScrub(e); }
  // A drag that leaves the bar (B 站's .bpx-state-pulling) keeps it until the button is let go.
  function onScrubOut(e) {
    if (e?.buttons & 1) {
      addEventListener('pointerup', () => { if (!scrubbed?.matches(':hover')) setAttr('data-btr-sl-scrub', null); }, {once: true, capture: true, passive: true});
      return;
    }
    setAttr('data-btr-sl-scrub', null);
  }
  function bindScrub() {
    const area = document.querySelector('.bpx-player-progress-area');
    if (area === scrubbed) return;
    if (scrubbed) {
      scrubbed.removeEventListener('mousemove', onScrub);
      scrubbed.removeEventListener('mouseenter', onScrubIn);
      scrubbed.removeEventListener('mouseleave', onScrubOut);
    }
    setAttr('data-btr-sl-scrub', null);
    scrubbed = area; scrubRects = null;
    if (!area) return;
    area.addEventListener('mousemove', onScrub, {passive: true});
    area.addEventListener('mouseenter', onScrubIn, {passive: true});
    area.addEventListener('mouseleave', onScrubOut, {passive: true});
    if (area.matches(':hover')) onScrubIn({clientX: -1});
  }

  /* ---------- 脉络 at the top of the rail ---------- */
  /**
   * slate-boot.js's decision for this page ({kind, height, page, vp, idx, ai, plan}; slate-outline-core.js plan()), or
   * null while it is not made: before the player API has answered, and right after a move to another part or video
   * (drawOutline says what the block shows meanwhile). After a move to another video it is
   * also held back until B 站 has put the new video's title up (turnover): the player's answer, and so the decision,
   * comes a second or two before the page turns over, and the new chapters would sit under the old title meanwhile.
   */
  function decision() {
    const page = pageKey(), o = OUT ? globalThis.__BTR_SLATE__?.outline : null;
    // A move this script has not taken in yet (the decision can come in the same task as the address change) counts
    // as one whose turnover is still to come.
    const moved = seenVideo && idOf()?.key !== videoKey;
    return page && o && o.page === page && !turnover && !moved ? o : null;
  }

  /** The title on screen; read at the end of every pass, so a move knows what the previous video's title was. */
  let shownTitle = '', turnover = null, turnoverWatch = null, turnoverTimer = 0;
  const titleText = () => document.querySelector(`${CONTAINER} > ${LEFT} h1.video-title`)?.textContent.trim() || '';
  /** After a move to another video: 脉络 waits for the title to change from `title` (at most 4s). */
  function holdTurnover(title) {
    endTurnover();
    if (!title || titleText() !== title) return;
    turnover = {title};
    const done = () => { if (!turnover) return; endTurnover(); drawOutline(); };
    turnoverWatch = new MutationObserver(() => { if (titleText() !== title) done(); });
    turnoverWatch.observe(document.querySelector(`${CONTAINER} > ${LEFT}`) || html, {subtree: true, childList: true, characterData: true});
    turnoverTimer = setTimeout(done, 4000);
  }
  function endTurnover() {
    turnover = null;
    turnoverWatch?.disconnect(); turnoverWatch = null;
    clearTimeout(turnoverTimer); turnoverTimer = 0;
  }

  /**
   * The block is drawn into the space slate-watch.css held above the tab strip, at exactly the decided height
   * (--btr-sl-outline-h): the caption row, then the rows, every row type at a fixed height. A later decision (the
   * chapters came after the wait, an AI outline was just made) eases the block to its new height once. 全部 N 段
   * opens every row; that height is the reader's doing.
   */
  let outlineAll = false, outlineSig = '', outlineMarks = '', outlineDrawn = '', outlineRows = [], outlineMemo = {key: '', list: null};
  // The folded window's first row, for the page, outline and row count it was worked out for.
  let outlineWin = {key: '', a: 0};
  // The height the block shows now (px; null before it is first drawn), and whether a new height is held back
  // because the reader is pointing into the rail (railHeld(); drawOutline).
  let outlineH = null, outlineHeld = false, outlineByUser = false;
  function makeOutline() {
    if (outlineEl) return outlineEl;
    outlineEl = el('section', 'btr-sl-outline');
    outlineEl.id = 'btr-sl-outline';
    outlineEl.dataset.btrFlowOwned = '';
    outlineEl.setAttribute('aria-label', '脉络');
    outlineEl.addEventListener('keydown', keepKeys);
    outlineEl.addEventListener('click', onOutlineClick);
    // Its own fade (.in, slate-watch.css) runs once: a later move inside the column must not replay it. It ends as
    // .still, not as a bare block: slate.css gives the rail's children its one fade (sl-rail-in) once the rail is
    // ready, and a block that lost .in would pick that fade up as a new animation and fade in a second time.
    outlineEl.addEventListener('animationend', e => {
      if (e.target !== e.currentTarget || !e.currentTarget.classList.contains('in')) return;
      e.currentTarget.classList.replace('in', 'still');
    });
    return outlineEl;
  }
  function syncOutline(inner) {
    if (!OUT || !inner || !tabMode || host?.parentNode !== inner) {
      if (outlineEl?.parentNode === railTop && railTop) return;
      outlineEl?.remove(); outlineEl = null; outlineSig = ''; outlineDrawn = ''; outlineRows = []; outlineH = null; outlineHeld = false;
      return;
    }
    makeOutline();
    // Drawn early in the held place, it comes over as it is, without fading in again. Put into a column already on
    // screen, it fades in by itself; before that it comes in with the column (slate-watch.css).
    const railShown = html.hasAttribute('data-btr-sl-railshown');
    if (outlineEl.parentNode === railTop && railTop) outlineEl.classList.toggle('still', html.hasAttribute('data-btr-sl-railready'));
    else if (!outlineEl.parentNode && railShown) outlineEl.classList.add('in');
    // Came in with the rail's own fade: once the rail is shown that fade is over for good. slate.css keys it on the
    // layout's attribute, which studio.js takes off under 网页全屏 and puts back after; marked still, the block does not
    // fade in again then.
    else if (railShown && !outlineEl.classList.contains('in')) outlineEl.classList.add('still');
    // Just above the tabs and in their slot of the column's order (they share the reserved space).
    if (outlineEl.parentNode !== inner || outlineEl.nextSibling !== host) inner.insertBefore(outlineEl, host);
    if (outlineEl.style.order !== host.style.order) outlineEl.style.order = host.style.order;
    drawOutline();
  }

  /**
   * Before Vue has hydrated: 脉络 and the strip's labels drawn into the place slate-watch.css holds for them, as soon as
   * 脉络 is decided, in a layer outside B 站's tree (#btr-sl-railtop, laid over the held place by anchor positioning).
   * syncTabs / syncOutline move the same nodes into the rail once Vue owns it; the layer then goes.
   */
  function earlyRail(box) {
    const rail = box?.querySelector(`:scope > ${RIGHT}`), inner = rail?.querySelector(INNER), st = studio();
    const have = rail && OUT && ANCHORS ? inventory(rail) : null;
    const next = have ? core.railTabs(have) : [];
    if (have) relatedHere = !!have.related;
    if (!inner || !document.body || !decision() || !st?.active() || st.editing() || next.length < 2) return;
    if (!railTop) {
      railTop = el('div');
      railTop.id = 'btr-sl-railtop';
      railTop.dataset.btrFlowOwned = '';
      document.body.append(railTop);
    }
    podTab = next.includes('pod');
    fillTabs(rail, next);
    markTabs();
    // The tab that shows is the one slate-watch.css picked the blocks for: a remembered tab this video does not have
    // (速览 without AI, a tab that no longer exists) gives way here, before the rail is shown, to the one shown instead.
    setAttr(podTab ? 'data-btr-sl-memtab-pod' : 'data-btr-sl-memtab', tab);
    if (host.parentNode !== railTop) { host.dataset.still = ''; railTop.append(host); }
    hide(host, false);
    drawStarter(core.railShow(tab, {podTab, podShort, related: relatedHere}));
    syncAuto();
    if (tab !== shownTab) { shownTab = tab; queueIndicator(true); }
    // The layer fades in as a whole; the block inside it does not fade again.
    makeOutline().classList.add('still');
    if (outlineEl.parentNode !== railTop || outlineEl.nextSibling !== host) railTop.insertBefore(outlineEl, host);
    drawOutline();
  }
  /**
   * html[data-btr-sl-railready]: everything this script draws into the rail is in its final state for the page's first
   * decision, so the rail can come in as one (slate-boot.js may wait for it before its fade, up to a limit of its own):
   * 脉络 drawn for that decision and the strip's labels in place (in the rail or the early layer), and the 选集 list
   * sized and scrolled to its row (html[data-btr-sl-podready]), with the recommendations under a short one decided
   * (html[data-btr-sl-podshort]), the 速览 starter drawn, the 弹幕 list opened. Without a strip (the layout off or in its editor, or a
   * rail with one block) only the list counts. Set once per document, in the same pass as the last of them.
   */
  function railReady() {
    if (html.hasAttribute('data-btr-sl-railready')) return;
    const o = decision();
    if (!o || !html.hasAttribute('data-btr-sl-podready')) return;
    // The layout's attribute, not studio.js's state: that script may not have its settings yet, and the strip waits.
    const strip = html.hasAttribute('data-btr-studio') && !html.hasAttribute('data-btr-studio-edit') && !html.hasAttribute('data-btr-sl-notabs');
    if (strip && !(host?.isConnected && !host.hidden && outlineEl?.isConnected && outlineDrawn === o.page)) return;
    // Under 弹幕 the list is B 站's, folded as the server sends it; it opens only once B 站's script answers the click
    // (after hydration), and the rail waits for it rather than showing a bare header that then opens.
    if (strip && tab === 'danmaku' && !dmOpened) return;
    // The rest is ready: what is left may only wait a little (PLACE_WAIT, COVER_WAIT), then the rail comes as it is.
    // The cards are counted again in the next pass's reads, on the arrangement this pass has just written (the list
    // under a short 选集 list only gets its box once that is decided).
    if (!readyAt) { readyAt = performance.now(); coversStale = true; }
    if (coversStale) { later(0); return; }
    const waited = performance.now() - readyAt;
    // 脉络's current row: B 站's resume chapter, not 00:00 first (a decision foretold before the player's answer).
    if (strip && outlineRows.length && !placeKnown && waited < PLACE_WAIT) { later(PLACE_WAIT - waited); return; }
    // The first cards in view under 接下来 (or under a short 选集 list) come in whole: B 站 serves them without their
    // cover and duration and fills both in when Vue hydrates the rail, so a card still empty is waited for (looked at
    // again every COVER_POLL, at most CARD_WAIT), then its cover decoded (at most COVER_WAIT from when it appeared).
    if (coversMissing && waited < CARD_WAIT) { later(Math.min(COVER_POLL, CARD_WAIT - waited)); return; }
    const coverWaited = performance.now() - Math.max(readyAt, coversAt);
    if (coversDue.length && coverWaited < COVER_WAIT) { later(COVER_WAIT - coverWaited); return; }
    if (!on || globalThis.__BTR_SLATE__?.afterFlight?.(railReady)) return;
    html.setAttribute('data-btr-sl-railready', '');
  }
  const PLACE_WAIT = 600, COVER_WAIT = 450, CARD_WAIT = 1200, COVER_POLL = 80;
  let readyAt = 0, readyTimer = 0, coversDue = [], coversMissing = 0, coversAt = 0, coversStale = false;
  function later(ms) { if (!readyTimer) readyTimer = setTimeout(() => { readyTimer = 0; schedule(false); }, Math.max(0, ms) + 10); }
  /**
   * The first five 接下来 cards the rail shows in view (in a pass's reads, until the rail is shown): {imgs, missing}, the
   * covers not yet decoded and the number of cards B 站 has not filled in yet (no cover: the server-rendered card has an
   * empty link where the picture goes, and no duration). Each cover is decoded once (img.decode(), off the main thread);
   * railReady waits for both, a moment at most, so the cards do not come in as grey boxes that fill a moment later.
   */
  const coverDone = new WeakSet(), coverAsked = new WeakSet();
  function readCovers(box) {
    const got = {imgs: [], missing: 0};
    if (html.hasAttribute('data-btr-sl-railready')) return got;
    const rail = box?.querySelector(`:scope > ${RIGHT}`);
    let n = 0;
    for (const card of rail?.querySelectorAll(':is(.recommend-list-v1, .recommend-list-pr) .video-page-card-small') || []) {
      const pic = card.querySelector('.pic-box');
      const r = (pic || card).getBoundingClientRect();
      // Under a tab that is not shown the list has no box; below the window it is not in the first view.
      if (!(r.height > 0)) continue;
      if (r.top >= innerHeight || ++n > 5) break;
      const img = pic?.querySelector('img');
      if (!img || !(img.currentSrc || img.getAttribute('src'))) got.missing++;
      else if (!coverDone.has(img)) got.imgs.push(img);
    }
    return got;
  }
  /** In a pass's writes: asks for the decode of the covers read above (once each); each answer asks for a pass. */
  function decodeCovers(got) {
    coversMissing = got.missing; coversStale = false;
    if (got.imgs.length && !coversDue.length) coversAt = performance.now();
    coversDue = got.imgs.filter(img => !coverDone.has(img));
    for (const img of coversDue) {
      if (coverAsked.has(img)) continue;
      coverAsked.add(img);
      // B 站 marks its covers loading=lazy, and a lazy image starts only once it is laid out in view: in a prerendered
      // page never before it is shown (nothing is rendered until then), so the rail came in over grey boxes there.
      // These few are in the first view anyway.
      if (img.loading === 'lazy') img.loading = 'eager';
      const done = () => { coverDone.add(img); schedule(false); };
      try { img.decode().then(done, done); } catch (_) { done(); }
    }
  }
  /** The early layer once its nodes are in the rail (or were never needed). */
  function dropRailTop() {
    if (!railTop) return;
    if (host?.parentNode === railTop) host.remove();
    if (outlineEl?.parentNode === railTop) { outlineEl.remove(); outlineEl = null; outlineSig = ''; outlineDrawn = ''; outlineRows = []; outlineH = null; }
    railTop.remove();
    railTop = null;
  }

  /** The chapters the decision lists: the UP主's, or the cached AI outline (null until the cache has been read). */
  function outlineList(o) {
    const ai = globalThis.__BTR_AI_CORE__, hit = aiHits.key === videoKey ? aiHits.outline : null;
    const key = o.kind === 'up' ? (Array.isArray(o.vp) ? `up|${JSON.stringify(o.vp)}` : '') : o.kind === 'ai' && hit && ai ? `ai|${hit.at}|${hit.text}` : '';
    if (!key) return o.kind === 'ai' ? null : [];
    if (outlineMemo.key !== key) outlineMemo = {key, list: OUT.normalise(o.kind === 'up' ? o.vp : ai.parseOutline(hit.text))};
    return outlineMemo.list;
  }

  /**
   * Draws the block for the current decision. Content and height are separate:
   * - The rows are always the decision's own. While there is none for this page yet, the rows drawn stay, dimmed and
   *   inert, only as long as B 站 still shows the video they belong to (another part of it; another video until its
   *   title is up, decision()); under a new title they would be another video's chapters, so the block empties and
   *   keeps its place until the decision comes.
   * - The height changes in one frame when the decision is taken, which for another video is B 站's own content swap
   *   (the cards under the pointer are B 站's new list by then). Within one video (another part, a decision made
   *   later), a new height would move the 选集 list the reader is pointing at: while the pointer is in the rail
   *   (railHeld()) the block keeps its height, the new rows drawn inside it, and takes the new height with one eased
   *   resize once the pointer has left. A height the reader asked for (全部 / 收起) applies at once.
   */
  function drawOutline() {
    if (!outlineEl) return;
    const o = decision();
    const p = o ? o.plan || OUT.plan({vp: o.vp, vpn: o.vpn, idx: o.idx, ai: o.ai, vh: o.vh}) : null;
    const open = !!p && outlineAll && !!p.more;
    const height = p ? (open ? OUT.openHeight(p) : p.height) : null;
    // In the early layer the block simply fills the held place (slate-watch.css), which eases on its own.
    const early = !!railTop && outlineEl.parentNode === railTop;
    const held = !!p && !outlineByUser && outlineH != null && !!outlineDrawn && height !== outlineH && sameVideo(outlineDrawn, o.page) && railHeld() && !early;
    // Let go of a held height (the pointer has left): the one eased resize. A move to another video meanwhile is not
    // eased (its height comes with B 站's content swap).
    if (outlineHeld && !held && p && height !== outlineH && !early && sameVideo(outlineDrawn, o.page)) easeOutline();
    outlineHeld = held;
    // Held only by a recent click (the pointer has gone): it lets go on its own.
    if (held && !railPointer) setTimeout(drawOutline, Math.max(0, railClickAt + 1520 - performance.now()));
    if (!p && outlineDrawn && !sameVideo(outlineDrawn, pageKey()) && !turnover && !(seenVideo && idOf()?.key !== videoKey)) {
      outlineEl.replaceChildren();
      outlineSig = ''; outlineMarks = ''; outlineDrawn = ''; outlineRows = [];
    }
    outlineEl.classList.toggle('stale', (!o && !!outlineDrawn) || partBound());
    outlineEl.classList.toggle('held', held);
    // The CSS height is slate-boot.js's decided one (--btr-sl-outline-h), which it changes the moment it decides: the
    // shown height is pinned inline until this block takes the new one.
    if (!p && o && outlineDrawn) {
      // Decided, and this page (another part, say) has no 脉络: the dimmed rows go and the place closes, eased, so 选集
      // rises into it; nothing waits as an empty slot.
      outlineEl.replaceChildren();
      outlineSig = ''; outlineMarks = ''; outlineDrawn = ''; outlineRows = [];
      outlineEl.classList.remove('stale', 'held');
      easeOutline(); outlineEl.style.removeProperty('height'); outlineH = null;
      return;
    }
    if (!p || held) {
      if (outlineH != null && outlineEl.style.height !== `${outlineH}px`) outlineEl.style.height = `${outlineH}px`;
      if (!p) return;
    } else {
      // Opened, the block grows to every row; folded again (or a new decision), back to the decided height.
      if (open) { if (outlineEl.style.height !== `${height}px`) outlineEl.style.height = `${height}px`; }
      else if (outlineEl.style.height) outlineEl.style.removeProperty('height');
      outlineH = height;
    }
    const list = p.kind === 'up' || p.kind === 'ai' ? outlineList(o) : [];
    const place = playPlace(o);
    placeKnown = place.known;
    const st = OUT.states(list || [], place.t);
    // The folded window of rows stays put while the chapter playing is inside it, and does not move at all while the
    // reader points into the rail (a click on its last row seeks there; the rows under the pointer stay). It turns a
    // page once the pointer has gone (onPointerOver draws again then).
    const win = `${o.page}|${outlineMemo.key}|${p.rows}`;
    const from = outlineWin.key === win ? outlineWin.a : null;
    const [a, b] = open ? [0, list.length] : OUT.span(list?.length || 0, st.indexOf('on'), p.rows || OUT.MAX_ROWS, {from, hold: railHeld()});
    if (!open) outlineWin = {key: win, a};
    const sig = `${o.page}|${p.kind}|${p.height}|${p.notes}|${p.more}|${open}|${outlineMemo.key}|${list ? `${a}-${b}` : '-'}`;
    const marks = list ? st.slice(a, b).join() : '';
    if (sig === outlineSig) {
      // Only the playing chapter moved on: the rows stay the same nodes (hover and keyboard focus with them).
      if (marks !== outlineMarks) {
        outlineMarks = marks;
        for (const btn of outlineEl.querySelectorAll('.btr-sl-ol button[data-i]')) {
          const i = Number(btn.dataset.i);
          if (btn.className !== st[i]) btn.className = st[i];
          setAttr('aria-current', st[i] === 'on' ? 'step' : null, btn);
        }
      }
      return;
    }
    outlineSig = sig;
    outlineMarks = marks;
    outlineDrawn = o.page;
    outlineRows = list || [];
    outlineEl.dataset.kind = p.kind;
    outlineEl.classList.toggle('notes', !!p.notes);
    outlineEl.setAttribute('aria-hidden', String(p.kind === 'none'));
    // Times past an hour need a wider lead column, in both of the rail's lists (slate-watch.css): set as the rows are
    // drawn, which is before the rail is shown.
    setAttr('data-btr-sl-lead', (list || []).some(c => c.from >= 3600) ? 'long' : null);
    if (p.kind === 'none') { outlineEl.replaceChildren(); return; }
    const cap = el('div', 'btr-sl-ol-cap');
    cap.append(el('span', 'btr-sl-label', '脉络'));
    if (p.kind === 'ask') {
      const go = el('button', 'btr-sl-ol-ask', '用 AI 梳理');
      go.type = 'button';
      go.title = '用字幕整理这个视频的分段，结果会存下来';
      cap.append(go);
      outlineEl.replaceChildren(cap);
      return;
    }
    cap.append(el('span', 'btr-sl-src', p.kind === 'up' ? 'UP主分段' : 'AI 整理'));
    // Planned from the count remembered from an earlier visit while the player's answer is on its way (the rail is not
    // shown yet): the caption only, in the decided height, until the rows are known.
    if (p.kind === 'up' && !list?.length) { outlineEl.replaceChildren(cap); return; }
    const ol = el('ol', 'btr-sl-ol');
    ol.setAttribute('aria-label', p.kind === 'up' ? '分段（UP主分段）' : '分段（AI 整理）');
    for (let i = a; i < b; i++) {
      const c = list[i], li = el('li'), btn = el('button', st[i]);
      btn.type = 'button';
      btn.dataset.i = String(i);
      btn.setAttribute('aria-label', `${c.title}，从 ${clock(c.from)} 开始`);
      if (st[i] === 'on') btn.setAttribute('aria-current', 'step');
      btn.append(el('span', 'tc', clock(c.from)), el('span', 'nm', c.title));
      // Notes are a second line only when the plan made room for them; otherwise the full text is the tooltip.
      if (p.notes) btn.append(el('span', 'nt', c.note));
      if (c.note || c.title.length > 16) btn.title = c.note ? `${c.title}：${c.note}` : c.title;
      li.append(btn);
      ol.append(li);
    }
    if (p.more) {
      const li = el('li'), btn = el('button', 'all', open ? '收起' : `全部 ${list ? list.length : p.n} 段`);
      btn.type = 'button';
      btn.setAttribute('aria-expanded', String(open));
      li.append(btn);
      ol.append(li);
    }
    outlineEl.replaceChildren(cap, ol);
  }

  /**
   * Where the video plays, for 脉络's current row. Until the player has said where it is (a seek, or time past the
   * start), the place B 站 will resume at, so the row is right from the rail's first frame instead of moving from 00:00
   * to the resume chapter at hydration: ?t= in the address, else the resume time in the player API answer for this
   * part (html[data-btr-sl-vp-at], seconds, slate-early.js; '0' for none). Without that mark, the player's time.
   */
  let timeKnown = false;
  /**
   * {t, known}: where the video plays for 脉络, and whether that is known yet. Known: the player has said (timeKnown),
   * the address has ?t=, the player's own clock is past the start (B 站 seeks to the resume point before our listeners
   * are on), or slate-early.js has written this video's resume time. A decision foretold from an earlier visit's titles
   * comes before the player API answer that carries the resume time: until it lands the row is not known, and the
   * rail waits for it a little (railReady), so the rows are not re-windowed in view.
   */
  function playPlace(o) {
    if (timeKnown || !o) return {t: now(), known: true};
    const t = Number(new URLSearchParams(location.search).get('t'));
    if (t > 0) return {t, known: true};
    const clockAt = Number(findVideo()?.currentTime) || 0;
    if (clockAt > 0.5) return {t: clockAt, known: true};
    const at = html.getAttribute('data-btr-sl-vp-at'), key = html.getAttribute('data-btr-sl-vp-key') || '';
    if (at == null || !o.bvid || key.split(':')[0].toLowerCase() !== String(o.bvid).toLowerCase()) return {t: clockAt, known: !o.foretold};
    const v = Number(at), d = stateNumbers().duration;
    // B 站 starts a video it was watched to the end of from the start.
    return {t: v > 0 && !(d > 0 && v >= d - 5) ? v : 0, known: true};
  }
  // The resume time lands after a foretold decision was drawn (and before the rail is shown, while it waits): the
  // window of rows is worked out again around the row B 站 resumes at, once, before anyone has seen the first one.
  let placeKnown = false;
  new MutationObserver(() => {
    if (!on || placeKnown) return;
    if (!html.hasAttribute('data-btr-sl-railshown')) outlineWin = {key: '', a: 0};
    drawOutline();
    schedule(false);
  }).observe(html, {attributes: true, attributeFilter: ['data-btr-sl-vp-at', 'data-btr-sl-vp-key']});

  /**
   * Whether the reader is pointing into the rail (or clicked in it a moment ago): nothing above what they point at may
   * change height then. B 站 takes pointer events off its rail and gives them back to its blocks, so the pointer is
   * followed by pointerover on whatever it is over.
   */
  let railPointer = false, railClickAt = -1e9;
  const RAIL_AREA = `${RIGHT}, #btr-sl-railtop`;
  function railHeld() { return railPointer || performance.now() - railClickAt < 1500; }
  function onPointerOver(e) {
    const inRail = !!e.target?.closest?.(RAIL_AREA);
    if (inRail === railPointer) return;
    railPointer = inRail;
    // Left the rail: a decision held back meanwhile now takes its place, and the window of rows catches up with the
    // chapter playing.
    if (!inRail) setTimeout(drawOutline, Math.max(0, railClickAt + 1520 - performance.now()));
  }
  document.addEventListener('pointerover', onPointerOver, {capture: true, passive: true});
  document.documentElement.addEventListener('pointerleave', () => onPointerOver({target: null}), {passive: true});
  document.addEventListener('pointerdown', e => { if (e.target?.closest?.(RAIL_AREA)) railClickAt = performance.now(); }, {capture: true, passive: true});

  /* A click on another part's row (选集) dims 脉络 at once: B 站 takes 2-4 s (longer logged in) to change the address,
   * and until then the old part's chapters stood at full ink under the next part's title. Dimmed and inert (.stale)
   * at their height, so nothing moves under the pointer, until the next part's decision is drawn (or 6 s pass). */
  let partFrom = '', partUntil = 0;
  const partBound = () => !!partFrom && performance.now() < partUntil && pageKey() === partFrom;
  document.addEventListener('click', e => {
    const row = e.button === 0 && e.target?.closest?.('.video-pod__item[data-key]');
    if (!row || row.classList.contains('active') || !outlineDrawn || !row.closest(RAIL_AREA)) return;
    partFrom = pageKey(); partUntil = performance.now() + 6000;
    drawOutline();
    setTimeout(drawOutline, 6020);
  }, {capture: true, passive: true});

  /* A folded episode with parts keeps its bar (slate-watch.css): B 站 folds the parts with an inline style, read here
   * after its click has been handled rather than by the stylesheet. */
  function syncFolds(scope) {
    for (const m of (scope || document).querySelectorAll('.video-pod .multi-p')) {
      const list = m.querySelector(':scope > .page-list');
      m.toggleAttribute('data-btr-sl-fold', !!list && list.style.display === 'none');
    }
  }
  document.addEventListener('click', e => {
    const pod = e.button === 0 && e.target?.closest?.('.video-pod .multi-p');
    if (pod) requestAnimationFrame(() => syncFolds(pod.parentNode));
  }, {capture: true, passive: true});

  /** Whether two page keys (`BVxxxx|p`) are parts of one video. */
  function sameVideo(a, b) { return !!a && !!b && a.split('|')[0].toLowerCase() === b.split('|')[0].toLowerCase(); }
  /** The next height change of the block eases (slate-watch.css keys the ease on .ease while it runs). */
  let easeTimer = 0;
  function easeOutline() {
    if (!outlineEl || !moving()) return;
    outlineEl.classList.add('ease');
    clearTimeout(easeTimer);
    const active = outlineEl;
    easeTimer = setTimeout(() => {
      const id = easeTimer;
      const done = active.getAnimations().map(a => a.finished);
      Promise.allSettled(done).then(() => { if (easeTimer === id) active.classList.remove('ease'); });
    }, 600);
  }
  function onOutlineClick(e) {
    const b = e.target.closest?.('button');
    if (!b || outlineEl?.classList.contains('stale')) return;
    if (b.classList.contains('btr-sl-ol-ask')) {
      // A click is the only way AI runs from here: the outline tab of the panel, whose result is cached.
      globalThis.__BTR_AI__?.open('outline');
      // The panel may be open already, docked under 速览 while another tab shows (watchAi sees no change then): the
      // tab it docks under comes forward either way.
      if (tabMode && tabs.includes('brief') && tab !== 'brief') select('brief');
      requestAnimationFrame(watchAi);
      return;
    }
    // Opening every row waits for the rail: the held place before it is the decided height.
    if (b.classList.contains('all') && !tabMode) return;
    if (b.classList.contains('all')) {
      // The one eased height change: the reader's own (slate-watch.css keys the ease on .ease while it runs).
      easeOutline();
      outlineAll = !outlineAll; outlineByUser = true; drawOutline(); outlineByUser = false; return;
    }
    const c = outlineRows[Number(b.dataset.i)];
    if (c) seek(c.from + 0.05);
  }

  /* ---------- the left column: 速览 line, byline, date, description ---------- */
  /** The 速览 line goes in once Vue owns the column; until then its row is held (data-btr-sl-vwait, slate-watch.css). */
  function placeLeft() {
    const left = document.querySelector(`${CONTAINER} > ${LEFT}`);
    if (!left || !ready) return;
    const info = left.querySelector(':scope > .video-info-container');
    if (!verdictEl) return;
    if (!info) { verdictEl.remove(); return; }
    if (verdictEl.previousSibling !== info || verdictEl.parentNode !== left) left.insertBefore(verdictEl, info.nextSibling);
    setAttr('data-btr-sl-vwait', null);
  }
  /** Holds the 速览 line's row from the first pass when the brief index says this video has one. */
  function holdVerdict() {
    if (verdictEl?.isConnected || aiHits.key === videoKey) return;
    let has = false;
    try { has = !!bvid && Object.hasOwn(JSON.parse(localStorage.getItem(BRIEF_IDX) || '{}') || {}, bvid); } catch (_) { has = false; }
    setAttr('data-btr-sl-vwait', has ? '' : null);
  }

  /**
   * What the toolbar's own buttons take on the row: their widths plus the gaps, the icons at the right end counted at
   * the most they can take (four, RIGHT_MAX) whatever has come so far, so the card's room does not change as B 站 adds
   * them (the cluster grows into the slack between the card and the like pill).
   */
  const RIGHT_MAX = 4 * 40 + 3 * 4;
  function toolbarUsed(bar) {
    let used = 0, n = 0;
    for (const c of bar.querySelectorAll(':scope .video-toolbar-left-main > *')) {
      const w = c.getBoundingClientRect().width;
      if (w > 0) { used += w; n++; }
    }
    const right = bar.querySelector(':scope .video-toolbar-right')?.getBoundingClientRect().width || 0;
    return Math.ceil(used + Math.max(RIGHT_MAX, right) + n * 4 + 12);
  }

  /**
   * The icons at the toolbar's right end are held (slate-watch.css) until B 站 has drawn them, so the cluster is shown
   * once, whole (html[data-btr-sl-tbdone], once per document). B 站 adds 稿件举报 and 记笔记 together; when neither comes
   * the row is shown 4s after hydration with what is there. Watched on that one node, not on the page.
   */
  let tbWatch = null, tbNode = null, tbTimer = 0;
  function syncToolbar(box) {
    if (html.hasAttribute('data-btr-sl-tbdone')) return;
    const right = box?.querySelector(`:scope > ${LEFT} > #arc_toolbar_report .video-toolbar-right`) || null;
    const drawn = !!right?.querySelector(':scope > :is(.video-complaint, .video-note, .travel-trace-entry-root)');
    if (drawn || (ready && performance.now() - hydratedAt >= 4000)) {
      setAttr('data-btr-sl-tbdone', '');
      tbWatch?.disconnect(); tbWatch = null; tbNode = null; clearTimeout(tbTimer); tbTimer = 0;
      return;
    }
    if (right !== tbNode) {
      tbWatch?.disconnect();
      tbNode = right;
      if (right) (tbWatch ||= new MutationObserver(() => schedule(false))).observe(right, {childList: true});
    }
    if (ready && !tbTimer) tbTimer = setTimeout(() => { tbTimer = 0; schedule(false); }, Math.max(0, hydratedAt + 4000 - performance.now()) + 20);
  }
  /**
   * The narrowest the UP card can be on the byline: avatar and a short name with its buttons, or the team row. The
   * buttons take their fixed slot there (slate-watch.css, 238px) or what they measure on the byline when wider; in the
   * rail B 站 stretches 关注 across the column, which says nothing about the byline (measured there, a card that fits
   * would never come back).
   */
  const UP_SLOT = 238;
  let panelOf = '', panelW = 0;
  function cardMin(up) {
    const team = up.querySelector('.members-info-container');
    if (team) return Math.ceil(team.scrollWidth || team.getBoundingClientRect().width);
    const who = up.querySelector('a.up-name')?.href || '';
    if (who !== panelOf) { panelOf = who; panelW = 0; }
    // Kept for this UP主: back in the rail the wide buttons would be forgotten, and the card would go to and fro.
    if (html.hasAttribute('data-btr-sl-byline')) panelW = Math.max(panelW, up.querySelector('.upinfo-btn-panel')?.getBoundingClientRect().width || 0);
    const buttons = Math.max(UP_SLOT, panelW);
    // A name cut to a few characters is still a name; below that the card goes back to the rail.
    return Math.ceil(40 + 12 + 64 + 16 + buttons);
  }
  /**
   * The UP card goes onto the toolbar row only with anchor positioning, the layout on, both blocks showing, and room
   * for it beside the buttons (measured: the like group's counts differ from video to video). The
   * scroll mini player keeps it there too: the row has only scrolled away, and moving the card back into the rail
   * would shift everything in the column.
   * slate-boot.js puts the card there before the first frame when the player is wide enough. Before Vue has hydrated
   * the row is measured as it will be (B 站 adds 稿件举报, 记笔记 and 足迹 later; slate-watch.css holds their room from
   * the first frame) and the attribute only ever comes off; after, it follows the measured room both ways.
   */
  function readByline(box) {
    const st = studio();
    const up = box?.querySelector(`:scope > ${RIGHT} .up-panel-container`);
    const bar = box?.querySelector(`:scope > ${LEFT} > #arc_toolbar_report`);
    const hidden = new Set(studioPrefs.studioHidden || []);
    const placed = ['normal', 'wide', 'mini'].includes(screenMode()) && !document.fullscreenElement;
    if (!ready) {
      if (!html.hasAttribute('data-btr-sl-byline') || !st?.active() || st.editing() || !up || !bar || !shown(bar)) return null;
      const room = core.bylineRoom({bar: bar.getBoundingClientRect().width, used: toolbarUsed(bar), card: cardMin(up)});
      return {want: room.fits ? null : false, max: room.max, w: cardWidth(up, room.max), bar};
    }
    const want = ANCHORS && !!st?.active() && !st.editing() && placed && !!up && !!bar && !hidden.has('up') && !hidden.has('toolbar') && shown(bar);
    if (!want) return {want: false};
    const room = core.bylineRoom({bar: bar.getBoundingClientRect().width, used: toolbarUsed(bar), card: cardMin(up)});
    return {want: room.fits, max: room.max, w: cardWidth(up, room.max), bar};
  }
  /**
   * How wide the card is drawn on the byline once its room is `max`: its own width with the name uncut (a name cut by
   * the card's present room counts at its full length), no wider than the room. The like pill starts 24px after it.
   */
  function cardWidth(up, max) {
    const w = up.getBoundingClientRect().width;
    const name = up.querySelector('a.up-name');
    const full = w + (name ? Math.max(0, name.scrollWidth - name.clientWidth) : 0);
    return Math.ceil(Math.min(full, max));
  }
  // After a move to another video B 站 writes the next UP主 into the same card: the pill's offset follows in the frame
  // the new name is drawn (the observer's pass runs before that frame is painted).
  let upNode = null;
  const upWatch = new MutationObserver(() => { if (on) schedule(); });
  function watchUp(box) {
    const up = box?.querySelector(`:scope > ${RIGHT} .up-panel-container`) || null;
    if (up === upNode) return;
    upWatch.disconnect();
    upNode = up;
    if (up) upWatch.observe(up, {subtree: true, childList: true, characterData: true});
  }
  /**
   * want: true / false, or null to leave slate-boot.js's first-frame choice as it is (it fits). With the card on the
   * byline the like pill and 分享 start right after it (--btr-sl-up-w), and the icons stay at the row's other end:
   * the pill is shown from the first pass that knows the card's width (html[data-btr-sl-upw]), and an icon B 站 adds
   * later fills the free space at the icons' left end, so nothing drawn moves.
   */
  function syncByline(g) {
    if (!g) return;
    if (g.want !== false) setVar('--btr-sl-up-max', `${g.max}px`);
    if (g.want != null) setAttr('data-btr-sl-byline', g.want ? '' : null);
    if (g.want !== false && g.w > 0) {
      localSize(g.bar.parentElement, '--btr-sl-up-w', g.w);
      setAttr('data-btr-sl-upw', '');
    }
  }
  // Hydration owns the server markup. Once it hands over, keep frequently
  // measured dimensions local so a new width never restyles the whole film.
  const sizeNodes = new Map();
  function localSize(node, key, n) {
    const value = n + 'px';
    if (!ready || !node) return setVar(key, value);
    const old = sizeNodes.get(key);
    if (old !== node) {
      old?.style.removeProperty(key);
      sizeNodes.set(key, node);
    }
    if (node.style.getPropertyValue(key) !== value) node.style.setProperty(key, value);
  }
  /** A custom property on <html>: staged in the frame pass's one root write (C10), applied with every script's at the
   * end of the pass; '' or null removes it. */
  function setVar(name, value) {
    const v = value == null ? '' : String(value);
    if (pass.root) { pass.root(null, {[name]: v}); return; }
    if (!v) { if (html.style.getPropertyValue(name)) html.style.removeProperty(name); }
    else if (html.style.getPropertyValue(name) !== v) html.style.setProperty(name, v);
  }

  /**
   * The publish time, short, in B 站's own place on the data line: slate-watch.css draws --btr-sl-date there instead of
   * B 站's text (html[data-btr-sl-date]). Only <html> is written, so it is in place before Vue has hydrated. It is the
   * value B 站 itself ends on, in the reader's time zone (core.pubDate): for the video the page was loaded with, from
   * the pubdate in its initial state; for a video moved to inside the page, from B 站's text (written by its script,
   * in local time by then); while the server's text is all there is, that text read as China time.
   */
  let firstPub = null;
  /** The publish time and length in the initial state the page was loaded with, for that video only (NaN otherwise). */
  function stateNumbers() {
    if (!firstPub) {
      const script = [...document.scripts].find(n => !n.src && n.textContent.includes('__INITIAL_STATE__'));
      const text = script?.textContent || '';
      firstPub = script ? {bvid, epoch: core.statePubdate(text, bvid), duration: core.stateDuration(text, bvid)} : {bvid: '', epoch: NaN, duration: NaN};
    }
    return bvid && firstPub.bvid === bvid ? firstPub : {epoch: NaN, duration: NaN};
  }
  // After a move inside the page B 站 writes the next video's date into its node; the short form follows in the same
  // task (before the frame is drawn), not a pass later, so the line is never drawn with the last video's date first.
  let dateNode = null;
  const dateWatch = new MutationObserver(() => { if (on) syncDate(document.querySelector(CONTAINER)); });
  function watchDate(box) {
    const n = box?.querySelector(`:scope > ${LEFT} .video-info-meta`) || null;
    if (n === dateNode) return;
    dateWatch.disconnect();
    dateNode = n;
    if (n) dateWatch.observe(n, {subtree: true, childList: true, characterData: true});
  }
  function syncDate(box) {
    const raw = box?.querySelector(`:scope > ${LEFT} .video-info-meta .pubdate-ip-text`)?.textContent || '';
    const epoch = stateNumbers().epoch;
    const text = core.pubDate({text: raw, epoch, ssr: !!document.querySelector('#app[data-server-rendered]')});
    setVar('--btr-sl-date', text ? JSON.stringify(text) : '');
    setAttr('data-btr-sl-date', text ? '' : null);
  }

  /**
   * The description card (slate-watch.css): its folded height is set by the stylesheet from the first frame (three
   * lines, one row of tags). Here: whether there is a description at all ("-" and the like are B 站's placeholders),
   * and, once Vue has hydrated, our 展开 / 收起 on the card's last line when something is cut (the text, the tags, the
   * subtitle credits). It takes no height of its own, so it can come in late; opening is the reader's doing.
   */
  const MORE_LABEL = {open: '收起', closed: '展开'};
  // B 站 rewrites the description and the tags in place (a move to another video, its own fold at hydration): only
  // those two nodes are watched. Whether there is a description at all follows in the same task (an <html> attribute,
  // nothing measured), so an empty card is never drawn for a frame; what is cut is measured in the next pass.
  let descNodes = [];
  const descWatch = new MutationObserver(() => { if (on) { syncDesc(document.querySelector(CONTAINER), null); schedule(); } });
  function watchDesc(box) {
    const left = box?.querySelector(`:scope > ${LEFT}`);
    const nodes = [left?.querySelector(':scope > #v_desc'), left?.querySelector(':scope > .video-tag-container')].filter(Boolean);
    if (nodes.length === descNodes.length && nodes.every((n, i) => n === descNodes[i])) return;
    descWatch.disconnect();
    descNodes = nodes;
    for (const n of nodes) descWatch.observe(n, {subtree: true, childList: true, characterData: true});
  }
  /** Whether something on the card is cut (the text, the tags, the subtitle credits): {cut}, or null. */
  function readDesc(box) {
    const left = box?.querySelector(`:scope > ${LEFT}`);
    const desc = left?.querySelector(':scope > #v_desc');
    const text = desc?.querySelector('.basic-desc-info');
    const tags = left?.querySelector(':scope > .video-tag-container');
    const off = (html.getAttribute('data-btr-studio-hide') || '').split(/\s+/);
    if (!ready || !left || !studio()?.active()) return null;
    const empty = !desc || off.includes('desc') || desc.style.display === 'none' || core.blankDesc((text || desc).textContent);
    const panel = tags && !off.includes('tags') && tags.querySelector('.tag-link') ? tags.querySelector('.tag-panel') : null;
    // A line or a tag row cut off is a whole 20px or more; a tag a pixel or two taller than its row (B 站's music and
    // topic links with their icons) is not a cut, and 展开 would then open nothing.
    return {cut: (!empty && !!text && text.scrollHeight > text.clientHeight + 4) ||
      (!!panel && panel.scrollHeight > panel.clientHeight + 8) ||
      (!empty && !!desc.querySelector('.subtitle-maker-list li'))};
  }
  function syncDesc(box, g) {
    const left = box?.querySelector(`:scope > ${LEFT}`);
    const desc = left?.querySelector(':scope > #v_desc');
    const text = desc?.querySelector('.basic-desc-info');
    const off = (html.getAttribute('data-btr-studio-hide') || '').split(/\s+/);
    const empty = !desc || off.includes('desc') || desc.style.display === 'none' || core.blankDesc((text || desc).textContent);
    setAttr('data-btr-sl-nodesc', empty ? '' : null);
    if (!ready || !left || !g) return;
    const open = html.hasAttribute('data-btr-sl-descopen');
    if (!g.cut && !open) { if (moreEl) hide(moreEl, true); return; }
    if (!moreEl) {
      moreEl = el('button', 'btr-sl-more');
      moreEl.id = 'btr-sl-more';
      moreEl.type = 'button';
      moreEl.dataset.btrFlowOwned = '';
      moreEl.addEventListener('keydown', keepKeys);
      moreEl.addEventListener('click', toggleDesc);
    }
    // At the end of the column; slate-watch.css orders it onto the card's last line.
    if (moreEl.parentNode !== left) left.append(moreEl);
    const label = MORE_LABEL[open ? 'open' : 'closed'];
    if (moreEl.textContent !== label) moreEl.textContent = label;
    setAttr('aria-expanded', String(open), moreEl);
    setAttr('aria-label', open ? '收起简介' : '展开简介', moreEl);
    hide(moreEl, false);
  }

  /**
   * 展开 / 收起. Folding a long description shortens the page above the button by hundreds of pixels: the page is
   * scrolled by as much in the same frame, so 展开 stays under the pointer with the folded card right above it, instead
   * of leaving the reader deep in the comments.
   */
  function toggleDesc() {
    const open = html.hasAttribute('data-btr-sl-descopen');
    const before = open && moreEl ? moreEl.getBoundingClientRect().top : 0;
    setAttr('data-btr-sl-descopen', open ? null : '');
    if (open && moreEl) {
      const shift = moreEl.getBoundingClientRect().top - before;
      if (Math.abs(shift) >= 1) window.scrollBy({top: shift, behavior: 'instant'});
    }
    schedule();
  }

  /* ---------- the 选集 list and the mini player ---------- */
  // A long list scrolls inside the column: 8px of padding at both ends (slate-watch.css), 40px rows.
  const POD_ROW = 40, POD_PAD = 8;
  // Once the viewer has scrolled or clicked in the list, it is theirs: it is never scrolled for them again (a click
  // on an episode must not move the rows under the pointer). A different 合集 starts over.
  let podTouched = false, podName = '';
  // Anything the reader does in the list or its header (a section picked, the list expanded) counts.
  const touchPod = e => { if (e.target?.closest?.('.video-pod')) podTouched = true; };
  for (const t of ['wheel', 'pointerdown', 'touchstart', 'keydown']) document.addEventListener(t, touchPod, {capture: true, passive: true});

  /**
   * The rows under the pointer never move by themselves. B 站 scrolls the list to the playing entry whenever it changes
   * (a click on an episode, the next one starting, its own hydration), and does it smoothly, through every row between.
   * While the pointer is on the list, any scroll the reader did not make is undone in the same frame (scroll events
   * come before the frame is painted): only the wheel, a touch, the keyboard or the scrollbar move it then.
   */
  let podHover = null, podPin = 0, podScrolledAt = -1e9, podDragging = false;
  const readerScrolls = () => podDragging || performance.now() - podScrolledAt < 800;
  document.addEventListener('pointerover', e => {
    const b = e.target?.closest?.('.video-pod__body') || null;
    if (b !== podHover) { podHover = b; if (b) podPin = b.scrollTop; }
  }, {capture: true, passive: true});
  document.documentElement.addEventListener('pointerleave', () => { podHover = null; }, {passive: true});
  for (const t of ['wheel', 'touchmove', 'keydown']) document.addEventListener(t, () => { podScrolledAt = performance.now(); }, {capture: true, passive: true});
  // A press on the list itself rather than on a row is its scrollbar.
  document.addEventListener('pointerdown', e => { if (e.target?.classList?.contains('video-pod__body')) podDragging = true; }, {capture: true, passive: true});
  document.addEventListener('pointerup', () => { if (podDragging) { podDragging = false; podScrolledAt = performance.now(); } }, {capture: true, passive: true});
  document.addEventListener('scroll', e => {
    const b = e.target;
    if (!(b instanceof Element) || !b.classList.contains('video-pod__body')) return;
    if (b === podHover) {
      if (readerScrolls()) podPin = b.scrollTop;
      else if (Math.abs(b.scrollTop - podPin) >= 1) { b.scrollTo({top: podPin, behavior: 'instant'}); return; }
    }
    // Not the reader's: B 站 scrolled it. As it hydrates, B 站 puts the playing entry 30px under the list's top
    // (scrollActiveItemIntoView), which is not where this script put it before the first frame (on the row grid, near
    // the middle), and on a long 合集 the rows would jump by hundreds of pixels a second after the list was shown. The
    // scroll event comes before that frame is painted, and the pass it asks for runs in the same frame: the list goes
    // back to where it was before anything is drawn (restorePod). The same pass then looks again (the playing entry may
    // have changed, after which the list moves to it once, on the grid).
    if (b === podBody && !podTouched) {
      podRestore = !readerScrolls();
      podMoved = true; schedule(false);
    }
  }, {capture: true, passive: true});
  /** In a pass's reads (the page laid out, before paint, so neither the read nor the scroll lays anything out): the
   * list goes back to where it is held after a scroll B 站 made. */
  let podRestore = false;
  function restorePod() {
    const b = podBody, keep = podKeep;
    if (!podRestore) return;
    podRestore = false;
    if (!b?.isConnected || podTouched || keep?.body !== b || b === podHover) return;
    if (Math.abs(b.scrollTop - keep.top) >= 1) b.scrollTo({top: keep.top, behavior: 'instant'});
  }

  /**
   * Under the 选集 tab the list runs to the bottom of the column. slate-watch.css sizes it from the room measured here
   * with 脉络 left out (--btr-sl-pod-room) less 脉络's decided height, so it is right whether 脉络 is decided before or
   * after this measurement. A list that ends above the bottom is short: the recommendations follow it under the same
   * tab (core.railShow).
   * Before Vue has hydrated the tab strip is not in yet, but its place is held and the tab that will show is known
   * (firstTab, as slate-watch.css chooses it): the list is measured, sized and scrolled to its row then, and shown
   * (html[data-btr-sl-podready], slate-watch.css keeps it hidden until then) only once it is where it stays.
   */
  let podBody = null, podMoved = false;
  /** The list's geometry under the tab that shows (or will show first), read before anything is written. */
  function readPod(box) {
    const rail = box?.querySelector(`:scope > ${RIGHT}`);
    const pod = rail?.querySelector('.video-pod');
    // The layout's attributes, not studio.js's state: in the pass where studio.js takes over from slate-boot.js's
    // stand-in, this read comes before studio.js's write, and a list counted as not shown would be marked ready (and
    // shown) at B 站's own size.
    const laid = html.hasAttribute('data-btr-studio') && !html.hasAttribute('data-btr-studio-edit');
    const showing = tabMode ? tab : rail && laid ? firstTab(rail) : '';
    const body = showing === 'pod' ? pod?.querySelector('.video-pod__body') : null;
    // slate-boot.js's stand-in for the layout until studio.js takes over (html[data-btr-studio-early]) does not give the
    // rail its final height: a room measured under it is not the list's.
    const g = {pod, body: null, slide: readSlide(pod), early: html.hasAttribute('data-btr-studio-early')};
    if (!rail || !body || !shown(body)) return g;
    const r = rail.getBoundingClientRect(), b = body.getBoundingClientRect();
    const top = b.top - r.top + rail.scrollTop;
    const cs = getComputedStyle(body);
    const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    // 脉络 above the list as it is laid out now: the block itself once it is in the rail (held, opened or easing), else
    // the held place's share of it.
    const ol = outlineEl?.isConnected && outlineEl.closest(RIGHT) ? outlineEl.getBoundingClientRect().height : decidedOutline();
    // The playing row: a part inside an opened 合集 entry rather than the entry's head.
    const rows = podTouched ? [] : [...body.querySelectorAll(':is(.simple-base-item, .normal-base-item).active, .video-pod__item.active')];
    const row = rows.map(n => ({n, r: n.getBoundingClientRect()})).filter(x => x.r.height > 0).pop() || null;
    return {...g, body, railH: rail.clientHeight, room: core.podRoom({rail: rail.clientHeight, top, outline: ol}), content: body.scrollHeight - pad, full: body.scrollHeight,
      scroll: body.scrollTop, row: row ? {top: row.r.top - b.top - body.clientTop + body.scrollTop - POD_PAD, h: row.r.height} : null, active: !!rows.length};
  }
  /** 脉络's decided height (slate-boot.js writes it inline on <html>), px. */
  function decidedOutline() { return parseFloat(html.style.getPropertyValue('--btr-sl-outline-h')) || 0; }
  function syncPod(box, g) {
    numberPod(g?.pod ?? box?.querySelector(`:scope > ${RIGHT} .video-pod`));
    if (!g) return;
    placeSlide(g.slide);
    podBody = g.body;
    const shownBefore = html.hasAttribute('data-btr-sl-podready');
    const body = g.body;
    if (!body) { setAttr('data-btr-sl-podscroll', null); setAttr('data-btr-sl-podshort', null); podReady(true); return; }
    const outline = decidedOutline();
    const short = core.podShort({content: g.content, pad: 2 * POD_PAD, room: g.room, outline});
    // The strip loses (or gets back) its 接下来 tab with it: worked out again in the next pass.
    if (short !== podShort) { podShort = short; apply(); schedule(false); }
    setAttr('data-btr-sl-podscroll', short ? null : '');
    // A short list has the recommendations under it: said before Vue has hydrated too, so slate-watch.css shows them
    // under the held strip and the rail comes in with them (core.railShow decides the same once the strip is live).
    setAttr('data-btr-sl-podshort', short ? '' : null);
    localSize(body.closest(RIGHT), '--btr-sl-pod-room', g.room);
    // The list is final once the playing row is in it (B 站's script may render it only as it hydrates), or after a
    // while without one; and once it is scrolled to that row.
    // Never from a room measured under slate-boot.js's stand-in layout: the list would be shown at that size and then
    // grow when studio.js takes over (the pass after that is asked for below, in the wiring).
    const final = !g.early && (!!g.active || podTouched || (ready && performance.now() - hydratedAt > 4000));
    // Compute the centre on the row grid. Scroll on the next frame once
    // the new height has taken effect, then show the list.
    if (!short && g.row && !podTouched) {
      const h = core.podFit({room: g.room, outline, row: POD_ROW, pad: 2 * POD_PAD});
      const to = core.podScroll({rowTop: g.row.top, rowH: g.row.h, view: h - 2 * POD_PAD, max: g.full - h, row: POD_ROW});
      // Once per place: a list that cannot scroll that far (the browser clamps it), or that the reader is pointing at,
      // is shown where it stopped.
      const stopped = podStop?.body === body && podStop.to === to && Math.abs(g.scroll - podStop.top) < 1;
      if (Math.abs(g.scroll - to) >= 1 && !stopped) { podScrollTo = {body, to, shown: shownBefore}; schedule(false); return; }
      // Where it stands now is where it stays until the reader moves it (the scroll listener holds it there).
      podKeep = {body, top: g.scroll};
    }
    podReady(final);
  }
  /** Shows the list (slate-watch.css) once it is final; it stays shown for the rest of the page's life. */
  function podReady(yes) { if (yes && !html.hasAttribute('data-btr-sl-podready')) html.setAttribute('data-btr-sl-podready', ''); }
  // podStop: where the last scroll for a place ended (or was left, under the pointer); podKeep: where the list is held.
  let podScrollTo = null, podStop = null, podKeep = null;
  /** In a pass's reads: the scroll worked out by the last pass, on a page already laid out (no layout of its own). */
  function scrollPod() {
    const p = podScrollTo;
    podScrollTo = null;
    if (!p?.body.isConnected || podTouched) return;
    // Not under the reader's pointer once the list is on screen (the rows they point at stay put).
    if (!(p.shown && p.body === podHover)) p.body.scrollTo({top: p.to, behavior: 'instant'});
    // Where the browser let it go (a list that cannot scroll that far stops short).
    podStop = {body: p.body, to: p.to, top: p.body.scrollTop};
    podKeep = {body: p.body, top: podStop.top};
    if (p.body === podHover) podPin = podStop.top;
  }

  /**
   * The section strip: B 站 shifts it by an offset worked out for its own tab widths (slate-watch.css resets that), so
   * the strip scrolls instead; when the current section is not wholly in view it scrolls so a tab starts exactly at
   * the left edge and the current one ends before the right fade. Never while it already shows.
   */
  function readSlide(pod) {
    const view = pod?.querySelector('.video-pod__slide .slide-viewport');
    const on = view?.querySelector('.slide-item.active');
    if (!on || !(view.clientWidth > 0)) return null;
    const room = view.clientWidth - 32, origin = view.getBoundingClientRect().left - view.scrollLeft;
    const at = n => n.getBoundingClientRect().left - origin;
    const left = at(on), right = left + on.getBoundingClientRect().width;
    if (left >= view.scrollLeft - 0.5 && right <= view.scrollLeft + room + 0.5) return null;
    const items = [...view.querySelectorAll('.slide-inner > .slide-item')];
    const first = items.find(i => right - at(i) <= room) || on;
    return {view, name: `${items.indexOf(on)} ${on.textContent.trim()} ${room}`, to: Math.round(Math.min(at(first), left))};
  }
  // Once for each section that becomes the current one: after that the strip stays where the reader scrolled it.
  let slideFor = null, slideAt = '';
  function placeSlide(plan) {
    if (!plan || (plan.view === slideFor && plan.name === slideAt)) return;
    slideFor = plan.view; slideAt = plan.name; plan.view.scrollLeft = plan.to;
  }

  /**
   * Row numbers: a 合集 in sections shows one section at a time, and B 站 counts the current video in the whole 合集;
   * the rows count on from the sections before it (--btr-sl-pod-from), so the tab's 11/34 is row 11. Learned per
   * section while the current video's section is the one shown.
   */
  const podFroms = new Map();
  function numberPod(pod) {
    const name = pod?.querySelector('.video-pod__header .title')?.textContent.trim() || '';
    if (name !== podName) { podName = name; podTouched = false; podFroms.clear(); }
    let from = 0;
    if (pod?.querySelector('.video-pod__slide')) {
      const section = pod.querySelector('.video-pod__slide .slide-item.active')?.textContent.trim() || '';
      const items = [...pod.querySelectorAll('.video-pod__body .video-pod__item')];
      const current = pod.querySelector('.video-pod__body .active')?.closest('.video-pod__item');
      const local = current ? items.indexOf(current) + 1 : 0;
      if (local) podFroms.set(section, core.podFrom(pod.querySelector('.video-pod__header .amt')?.textContent, local));
      from = podFroms.get(section) || 0;
    }
    const v = from ? String(from) : '';
    setVar('--btr-sl-pod-from', v);
    // Titles that carry their own numbers ("1- 入门…"): the number column goes (slate-watch.css). Read off the text the
    // server sent, in the pass that first shows the list; looked at again only when the list changes.
    const rows = pod ? pod.querySelectorAll('.video-pod__list > .video-pod__item') : [];
    const sig = rows.length ? `${name}|${from}|${rows.length}|${rows[0].textContent.length}|${rows[rows.length - 1].textContent.length}` : '';
    if (sig !== podNumSig) {
      podNumSig = sig;
      const titles = [...rows].map(n => (n.querySelector('.title-txt') || n.querySelector('.title') || n).textContent);
      setAttr('data-btr-sl-podnum', core.ownNumbers(titles, from) ? 'own' : null);
    }
  }
  let podNumSig = '';

  /**
   * B 站's mini player, while at its own spot, moves out of the rail into the video column's corner (slate-watch.css).
   * There it sits 12px above B 站's reply bar while that bar is fixed to the window's bottom (it is, once the comment box
   * has scrolled away), so it never covers the bar or its 发布 (--btr-sl-mini-lift; read in the frame's read pass).
   */
  /** html[data-btr-sl-minidock] says where the mini player goes before it is one: set while the layout is on and the
   * player has not been dragged, so slate-watch.css docks it in the very frame B 站 switches to mini (set by a pass
   * after that switch, the player was drawn at B 站's own spot first and then jumped). */
  function miniDockable() {
    const p = document.querySelector('.bpx-player-container');
    return !!p && !!studio()?.active() && core.miniAtDefault(p.getAttribute('style'));
  }
  const dockedMini = () => screenMode() === 'mini' && html.hasAttribute('data-btr-sl-minidock') && miniDockable();
  function readMini() {
    const bar = document.querySelector('#commentapp bili-comments')?.shadowRoot?.querySelector('bili-comments-header-renderer')
      ?.shadowRoot?.querySelector('.bili-comments-bottom-fixed-wrapper');
    if (!bar || getComputedStyle(bar).position !== 'fixed') return 0;
    // The reply box itself, not the bar: the bar's top padding is clear, and measured from it the player floated 28px
    // above the box instead of docking 12px over it.
    const box = bar.querySelector('bili-comment-box') || bar;
    const r = box.getBoundingClientRect();
    return r.height > 0 && r.top < innerHeight && r.bottom > 0 ? Math.round(innerHeight - r.top) : 0;
  }
  function syncMini(lift) {
    setAttr('data-btr-sl-minidock', miniDockable() ? '' : null);
    const dock = dockedMini(), up = dock && lift > 0;
    // Taken in the pass the bar is first drawn in; slate-watch.css glides the player there.
    setVar('--btr-sl-mini-lift', up ? `${lift + 12}px` : '');
    watchBar(dock);
  }
  // The reply bar comes and goes with scrolling: only while the mini player is docked is it looked at again. B 站 puts
  // the bar in (and takes it out) in a task of its own after the scroll; its insertion asks for a pass in the coming
  // frame, so the player rises in the frame the bar is first drawn in, not one after.
  // A scroll moves only the reply bar. A pending full pass already reads
  // it. In between, leave the rail, description, ambient light and player alone.
  function scheduleMini() {
    if (!on || frame || !trackingMini) return;
    pass.request('slate-watch-mini', {
      read: () => on && !frame && trackingMini && dockedMini() ? readMini() : null,
      write: lift => { if (lift !== null && on && !frame && trackingMini && dockedMini()) syncMini(lift); }
    });
  }
  const barWatch = new MutationObserver(scheduleMini);
  let barRoot = null, trackingMini = false;
  function watchBar(dock) {
    if (trackingMini !== dock) {
      trackingMini = dock;
      if (dock) addEventListener('scroll', scheduleMini, {passive: true});
      else removeEventListener('scroll', scheduleMini);
    }
    const root = dock ? document.querySelector('#commentapp bili-comments')?.shadowRoot?.querySelector('bili-comments-header-renderer')?.shadowRoot || null : null;
    if (root === barRoot) return;
    barWatch.disconnect();
    barRoot = root;
    if (root) barWatch.observe(root, {childList: true});
  }

  /* ---------- the comments' own stylesheets ----------
   * B 站's comments are web components with open shadow roots; one constructed stylesheet per component is shared
   * by every instance. A few rules go into some of them, each gated by :host-context(html[data-btr-slate~=watch]),
   * so with 场记 off nothing changes: the 投票 card as hairline rows (and under the 评论 row, so 评论 lines up with
   * 简介), the reply box in the same quiet well as the description card right above it (no edge of its own until it
   * has focus), comment text at a reading measure on wide windows, the 「UP主觉得很赞」 chip in our quiet fill in both
   * themes. No node is touched. */
  const ON = ':host-context(html[data-btr-slate~=watch])';
  const SHEET_RULES = {
    '#navbar': [
      `${ON}{display:flex!important;flex-direction:column!important}`,
      `${ON} #navbar{order:-1}`,
      `${ON} #vote{margin:0 0 var(--sl-s-6,24px)!important}`
    ],
    '#duel': [
      `${ON}{--option-color:var(--sl-ink-2);--option-radius:var(--sl-r-m,8px);--option-font-size:13px}`,
      `${ON} #card{height:auto!important;min-height:64px;padding:var(--sl-s-3,12px) 0!important;border-radius:0!important;background:none!important;border-top:var(--sl-hair,1px) solid var(--sl-rule);border-bottom:var(--sl-hair,1px) solid var(--sl-rule)}`,
      `${ON} #info #title{color:var(--sl-ink)!important;font:var(--sl-t-meta);font-weight:500}`,
      `${ON} #info #desc{color:var(--sl-ink-3)!important;font:var(--sl-t-label);font-weight:400}`,
      `${ON} #duel .option{height:36px!important}`,
      `${ON} #duel .option.left{background-color:color-mix(in srgb,var(--sl-ink-3) calc(var(--option-opacity) * 100%),transparent)!important}`,
      `${ON} #duel .option.right{background-color:color-mix(in srgb,var(--sl-ink-3) calc(var(--option-opacity) * 50%),transparent)!important}`,
      `${ON} #duel .option.left .option-skew-fill{background-color:var(--sl-ink-3)!important}`,
      `${ON} #duel .option.right .option-skew-fill{background-color:color-mix(in srgb,var(--sl-ink-3) 50%,transparent)!important}`
    ],
    '.tag': [
      // The chip's colours come inline per comment; these win over them. An empty placeholder .tag stays invisible.
      `${ON} .tag:not(:empty){--bili-comment-tag-color:var(--sl-ink-3)!important;--bili-comment-tag-bg:var(--sl-fill-well)!important;border-radius:var(--sl-r-xs,4px)!important}`
    ],
    '#content': [
      `${ON} #content{max-width:min(52em,100%)}`
    ],
    '#editor': [
      `${ON} #editor{background-color:var(--sl-fill-well)!important;border-color:transparent!important;border-radius:var(--sl-r-l,12px)!important}`,
      `${ON} #editor:hover{background-color:var(--sl-fill-well)!important;border-color:transparent!important}`,
      `${ON} #editor.active{background-color:var(--sl-card)!important;border-color:var(--sl-rule-2)!important}`,
      // The avatar on the column's edge, like the UP主's on the byline (B 站 centres it in an 80px lane), and the
      // box 16px after it, on the comments' text column, running to the column's right edge (B 站 takes the 80px lane
      // off its width, which left it 16px short of the card above).
      `${ON} #user-avatar{width:64px!important;justify-content:flex-start!important}`,
      `${ON} #comment-area{width:calc(100% - 64px)!important}`
    ],
    // A comment: its avatar on the column's edge (B 站 insets it 20px) and its text 16px after it.
    '#user-avatar': [
      `${ON} #user-avatar{left:0!important}`,
      `${ON} #body{padding-left:64px!important}`
    ],
    // The replies under a comment start on the same text column (B 站: 80px).
    '#expander-contents': [
      `${ON} #expander{padding-left:64px!important}`
    ],
    // And so does the hairline under each comment.
    '#div': [
      `${ON} #div{margin-left:64px!important}`
    ]
  };
  // Per shared sheet, which keys were looked for and whether they were found (true = its rules went in): every sheet
  // is searched once per key, not on every pass. The sheets belong to the components, so a key found once is found
  // for the rest of the document's life (sheetKeys).
  const patchedSheets = new WeakMap(), sheetKeys = new Set(), flipped = new WeakSet();
  function patchSheets(root, key) {
    for (const sheet of root?.adoptedStyleSheets || []) {
      let seen = patchedSheets.get(sheet);
      if (!seen) patchedSheets.set(sheet, seen = new Map());
      if (seen.get(key)) return;
      if (seen.has(key)) continue;
      let rules;
      try { rules = sheet.cssRules; } catch (_) { continue; }
      const has = [...rules].some(r => r.selectorText?.includes(key));
      seen.set(key, has);
      if (!has) continue;
      for (const rule of SHEET_RULES[key]) {
        try { sheet.insertRule(rule, rules.length); } catch (_) { /* a browser without :host-context: leave B 站's look */ }
      }
      // Several keys can live in one component's sheet: the theme-flip rule goes in once per sheet.
      if (!flipped.has(sheet)) { flipped.add(sheet); try { sheet.insertRule(FLIP, rules.length); } catch (_) { /* as above */ } }
      sheetKeys.add(key);
      return;
    }
  }
  /**
   * B 站 mounts the comments only when they scroll near the window, long after load, each component in a shadow root of
   * its own (the box, a thread, the comment inside it, its replies). Their sheets are patched the moment each first
   * component of a kind is put in, in the mutation's microtask: before the frame that would draw it in B 站's own
   * geometry (the avatars 20px in, the box narrower). Every shadow root of these components is watched only until
   * every sheet that always comes has been found; the 投票 card, which few videos have, is still looked for when
   * the page is idle.
   */
  const CM_HOSTS = 'bili-comments, bili-comments-header-renderer, bili-comment-box, bili-comment-thread-renderer, bili-comment-renderer, bili-comment-replies-renderer';
  const CM_KEYS = ['#navbar', '#editor', '.tag', '#content', '#user-avatar', '#div', '#expander-contents'];
  let cmRoots = new WeakSet(), cmApp = null;
  const cmDone = () => CM_KEYS.every(k => sheetKeys.has(k));
  const cmWatch = new MutationObserver(records => {
    if (!on) return;
    for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) watchShadows(n);
    syncComments();
  });
  /** Watches the shadow roots of the comment components at and under `node` (its own tree). */
  function watchShadows(node) {
    const hosts = node.matches?.(CM_HOSTS) ? [node] : [];
    for (const h of node.querySelectorAll?.(CM_HOSTS) || []) hosts.push(h);
    for (const h of hosts) {
      const root = h.shadowRoot;
      if (!root || cmRoots.has(root)) continue;
      cmRoots.add(root);
      cmWatch.observe(root, {childList: true, subtree: true});
      watchShadows(root);
    }
  }
  function watchComments() {
    const app = document.getElementById('commentapp');
    if (cmDone()) { if (cmApp) { cmWatch.disconnect(); cmApp = null; } return; }
    if (!app || app === cmApp) return;
    cmApp = app;
    cmWatch.observe(app, {childList: true, subtree: true});
    watchShadows(app);
    syncComments();
  }
  /**
   * The comment threads off screen cost no style, layout or paint: their list (#feed in <bili-comments>'s root) has
   * content-visibility:auto, in a sheet of our own added to that root (B 站's shared sheets stay as they are). Not on
   * #commentapp itself: containment there would make it the containing block of B 站's fixed reply bar (it lives in the
   * header, beside #feed), which would then sit at the bottom of the comments instead of the window. Keyed on 场记 like
   * the rest; html[data-btr-sl-cmcv] says it is in force, for nav-gate.js's comments-early.
   */
  const CM_CONTAIN = `${ON} #feed{content-visibility:auto;contain-intrinsic-size:auto 1600px}${FLIP}`;
  let cmSheet = null;
  const contained = new WeakSet();
  function containComments(top) {
    if (!top || contained.has(top)) return;
    contained.add(top);
    try {
      if (!cmSheet) { cmSheet = new CSSStyleSheet(); cmSheet.replaceSync(CM_CONTAIN); }
      if (!top.adoptedStyleSheets.includes(cmSheet)) top.adoptedStyleSheets = [...top.adoptedStyleSheets, cmSheet];
    } catch (_) { /* no constructed sheets: the comments lay out as before */ }
  }
  /** The patch itself: cheap once a kind's sheet is patched (one lookup per key). */
  let commentsLater = false;
  function syncComments() {
    commentsLater = false;
    const top = document.querySelector('#commentapp bili-comments')?.shadowRoot;
    if (!top || !on) return;
    containComments(top);
    const header = top.querySelector('bili-comments-header-renderer')?.shadowRoot;
    patchSheets(header, '#navbar');
    patchSheets(header?.querySelector('bili-comments-vote-card')?.shadowRoot, '#duel');
    patchSheets(header?.querySelector('bili-comment-box')?.shadowRoot, '#editor');
    const thread = top.querySelector('bili-comment-thread-renderer')?.shadowRoot;
    const comment = thread?.querySelector('bili-comment-renderer')?.shadowRoot;
    patchSheets(comment, '.tag');
    patchSheets(comment, '#content');
    patchSheets(comment, '#user-avatar');
    patchSheets(thread, '#div');
    patchSheets(thread?.querySelector('bili-comment-replies-renderer')?.shadowRoot, '#expander-contents');
    if (cmApp && cmDone()) { cmWatch.disconnect(); cmApp = null; }
  }

  /* ---------- ambient light behind the player ---------- */
  function coverUrl() {
    const raw = document.querySelector('meta[property="og:image"]')?.content || document.querySelector('meta[itemprop="image"]')?.content || '';
    if (!raw) return '';
    const base = raw.replace(/^\/\//, 'https://').replace(/^http:/, 'https:').split('@')[0];
    // The light is a few colours spread wide: B 站's smallest cover (64×36, about 1 KB) blurred a little is the same
    // light as a large one blurred a lot, at a fraction of the bytes and of the filter's cost.
    return /^https:\/\/[^/]*hdslb\.com\//.test(base) ? `${base}@64w_36h_1c.webp` : base;
  }
  // Media and its light can mount in either order. Keep the old image as the fallback for
  // protected media and the first decoded frame. Never read layout from a video callback.
  let mediaListener = null;
  function notifyMedia() {
    mediaListener?.(on && embedded() ? video : null, ambient?.hidden ? null : ambient, videoKey);
  }
  function syncAmbient(box, g) {
    const player = document.querySelector('#bilibili-player');
    const src = coverUrl();
    if (!box || !player || !embedded() || (!src && !video)) {
      if (ambient) hide(ambient, true);
      notifyMedia();
      return;
    }
    if (!ambient) {
      ambient = el('div');
      ambient.id = 'btr-sl-ambient';
      ambient.dataset.btrFlowOwned = '';
      ambient.setAttribute('aria-hidden', 'true');
      const img = el('img');
      img.alt = ''; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
      // The light fades in afresh for each cover: the class goes, and comes back two frames later (a forced reflow to
      // restart the animation would lay B 站's whole page out inside the load event).
      img.addEventListener('load', () => {
        const url = cover;
        const current = () => img.isConnected && ambient?.firstElementChild === img && url && url === cover &&
          img.getAttribute('src') === url && img.complete && img.naturalWidth;
        if (!current()) return;
        img.classList.remove('in');
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (current()) img.classList.add('in');
        }));
        paintAccent(img);
      });
      // 自己配色 → 跟随视频 (accent.js): the cover's colours come back at once, not at the next video.
      document.addEventListener('btr-accent-auto', restoreAccent);
      ambient.append(img);
    }
    // A layer of its own at the start of <body>, outside #app: Vue never meets it, not even while it is still
    // hydrating. Earlier in the tree than the columns (which the layout positions), it paints under them without a
    // z-index on B 站's columns; it is placed at the container's page coordinates below.
    const body = document.body;
    if (!body) return;
    if (ambient.parentNode !== body) body.prepend(ambient);
    hide(ambient, false);
    const img = ambient.firstChild;
    // hdslb answers with Access-Control-Allow-Origin: *, so the 64x36 cover can be read for its colour (paintAccent).
    if (src !== cover) {
      cancelPalette();
      cover = src;
      img.classList.remove('in');
      img.removeAttribute('data-light-seen');
      img.crossOrigin = /^https:\/\/[^/]*hdslb\.com\//.test(src) ? 'anonymous' : null;
      if (src) img.src = src;
      else img.removeAttribute('src');
    }
    notifyMedia();
    // Not measured on this pass: a new layer gets its place on the next one.
    if (!g) { if (!ambient.style.getPropertyValue('--btr-sl-amb-w')) schedule(); return; }
    const {pose, ...light} = g;
    placeCinema(pose);
    for (const [axis, amount] of Object.entries(light)) {
      const prop = '--btr-sl-amb-' + axis;
      const value = axis === 'zoom' ? amount.toFixed(6) : px(amount);
      if (ambient.style.getPropertyValue(prop) !== value) ambient.style.setProperty(prop, value);
    }
  }
  // The 64×36 cover supplies one accessible OKLCH accent per theme,
  // written once per cover. Unreadable or grey covers keep the pink.
  function restoreAccent() {
    const img = ambient?.firstElementChild;
    if (img?.complete && img.naturalWidth) paintAccent(img);
  }
  function paintAccent(img) {
    // The reader's own colours (theme picker, ui-kit.js) win over the video's.
    if (!img.crossOrigin || html.getAttribute('data-btr-accent') === 'custom') return;
    let data;
    try {
      const c = document.createElement('canvas'); c.width = 16; c.height = 9;
      const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(img, 0, 0, 16, 9);
      data = g.getImageData(0, 0, 16, 9).data;
    } catch (_) { return; }
    const acc = accentOf(data), dark = html.hasAttribute('data-btr-slate-dark');
    // Three lights for the bloom: the whole cover, its left half and its right half (each falls back to the whole).
    const half = side => { const out = []; for (let y = 0; y < 9; y++) for (let x = side ? 8 : 0; x < (side ? 16 : 8); x++) { const i = (y * 16 + x) * 4; out.push(data[i], data[i + 1], data[i + 2], 255); } return accentOf(out) || acc; };
    // Use the same precision and formatting as the hover cache. A fractional
    // hue difference used to restart the entire backdrop on every visit.
    const palette = globalThis.__BTR_SLATE_CORE__;
    const colours = palette.ambRemember(location.pathname, acc, acc && half(1), acc && half(0));
    swapPalette(palette.ambPalette(colours, dark) || {
      '--sl-amb-accent': '', '--sl-amb-ink': '', '--sl-amb-c1': '', '--sl-amb-c2': '', '--sl-amb-c3': ''
    });
  }
  /** Writes a palette on <html> without a snap: the bloom fades out (200ms), the colours change, it fades back in on the
   * spring; the paper and the accent marks follow with their own colour transitions. Once per cover (the budget counts
   * this one root write). */
  let swapT = 0;
  function cancelPalette() {
    clearTimeout(swapT);
    swapT = 0;
    html.removeAttribute('data-btr-amb-swap');
  }
  function swapPalette(want) {
    // A → B → A before the fade completes must cancel B even if the
    // requested colour is already on the page.
    cancelPalette();
    const same = Object.entries(want).every(([k, v]) => html.style.getPropertyValue(k) === v);
    if (same) return;
    const url = cover, key = videoKey;
    const write = () => {
      swapT = 0;
      html.removeAttribute('data-btr-amb-swap');
      if (!on || key !== videoKey || url !== cover || html.getAttribute('data-btr-accent') === 'custom') return;
      for (const [k, v] of Object.entries(want)) if (html.style.getPropertyValue(k) !== v) html.style.setProperty(k, v);
    };
    const first = !html.style.getPropertyValue('--sl-amb-c1');
    if (first || matchMedia('(prefers-reduced-motion: reduce)').matches) return write();
    html.setAttribute('data-btr-amb-swap', '');
    swapT = setTimeout(write, 200);
  }
  const accentOf = globalThis.__BTR_SLATE_CORE__.accentOf; // slate-core.js: the homepage reads covers the same way


  /** Where the container and the player are, in the ambient's containing block: <body> (the page itself while it is
   * not positioned). */
  function readAmbient(box) {
    const player = document.querySelector('#bilibili-player'), body = document.body;
    if (!box || !player || !body || !embedded()) return null;
    const wrap = player.closest('#playerWrap');
    const area = player.querySelector('.bpx-player-video-area') || player;
    const b = box.getBoundingClientRect(), p = area.getBoundingClientRect();
    // Undo the current compositor pose, even during an interrupted return.
    const r = wrap?.getBoundingClientRect() || p;
    const css = wrap?.hasAttribute('data-btr-fit') ? getComputedStyle(wrap) : null;
    const [dx, dy] = css?.translate.split(' ').map(parseFloat) || [];
    const scale = parseFloat(css?.scale) || 1;
    const ox = r.left - (dx || 0), oy = r.top - (dy || 0);
    const w = p.width / scale, h = p.height / scale;
    const left = ox + (p.left - r.left) / scale, top = oy + (p.top - r.top) / scale;
    const vw = html.clientWidth, vh = innerHeight;
    const v = video?.isConnected ? video : findVideo();
    const size = globalThis.__BTR_SLATE__?.settings.slateCinemaSize;
    const target = core.cinemaFrame(vw, vh, v?.videoWidth, v?.videoHeight, size);
    const fit = core.cinemaPose(target, w, h);
    if (!fit) return null;
    const center = (vw - w) / 2 - left;
    const rise = (vh - h) / 2 - top - scrollY;
    const {zoom, trimX, trimY} = fit;
    const pose = {box, wrap, center: vw / 2 - ox - (left - ox + w / 2) * zoom,
      rise: vh / 2 - oy - scrollY - (top - oy + h / 2) * zoom,
      zoom, trimX, trimY};
    // Prepare the alternate pose with the same layout read. The switch
    // itself can then run in the native mutation task, before a second
    // layout or capture of an intermediate letterboxed player.
    const span = Math.max(target.w, Math.min(800, vw - 2 * target.edge));
    const bar = Math.max(0, (player.getBoundingClientRect().height - p.height) / scale);
    const wide = {x: (vw - span) / 2 - ox, y: target.y - oy - scrollY,
      w: span, h: target.h + bar, slot: vh - oy - scrollY + bar, inset: (span - target.w) / 2};
    if (screenMode() === 'wide') {
      pose.wide = wide;
      pose.fit = {v, wrap, size, vw, vh, h: target.h, scale, x: vw / 2 - ox, y: vh / 2 - oy - scrollY};
    } else if (wrap) prepared.set(wrap, {box, wide, vw: innerWidth, vh, v, key: videoKey});
    const o = getComputedStyle(body).position === 'static' ? {left: -scrollX, top: -scrollY} : body.getBoundingClientRect();
    // The top of this block can sit 88px or more below the viewport.
    // Start the light above the page edge even when the body is positioned.
    const bleed = Math.max(80, Math.ceil(b.top + scrollY) + 2);
    return {bx: b.left - o.left - body.clientLeft, by: b.top - o.top - body.clientTop, bw: b.width, bleed, x: left - b.left, y: top - b.top, w, h, center, rise, zoom, pose};
  }

  /* ---------- playback position ---------- */
  function onTime(e) {
    if (!timeKnown && (e?.type === 'seeked' || now() > 0.5)) timeKnown = true;
    const t = performance.now();
    if (e?.type === 'timeupdate' && t - lastTick < 250) return;
    lastTick = t;
    const d = videoDuration();
    const p = d > 0 ? Math.min(1, Math.max(0, now() / d)) : 0;
    // Only our curve reads the position: it is written on it, never on <html> (a root custom property would restyle
    // the whole page four times a second). A thousandth is finer than a pixel of the curve.
    const v = p.toFixed(3);
    if (v !== progress) {
      progress = v;
      heatEl?.style.setProperty('--btr-sl-progress', v);
    }
    if (e?.type === 'durationchange' || e?.type === 'loadedmetadata' || e?.type === 'resize') { duration = d; schedule(); }
    // The current chapter in 脉络 (rows are redrawn only when it changes).
    drawOutline();
  }
  const TIME_EVENTS = ['timeupdate', 'seeked', 'durationchange', 'loadedmetadata', 'resize'];
  function bindVideo() {
    const v = findVideo();
    if (v === video) return;
    for (const t of TIME_EVENTS) video?.removeEventListener(t, onTime);
    video = v;
    timeKnown = false;
    for (const t of TIME_EVENTS) video?.addEventListener(t, onTime);
    onTime();
  }

  /* ---------- the player's size and screen mode ---------- */
  // B 站 switches the player between normal, wide and web full screen with an attribute, and creates it late.
  const screens = new MutationObserver(changes => {
    // Native, keyboard and scripted changes all use the same handoff.
    if (changes.some(c => c.attributeName === 'data-screen')) fitCinema();
    schedule();
  });
  let resizing = null, resizeEnd;
  function endResize() {
    resizing?.removeAttribute('data-btr-sizing');
    resizing = null;
  }
  function startResize() {
    if (!on || !sized || !(cinemaOn() || html.hasAttribute('data-btr-quiet'))) return;
    const wrap = sized.closest('#playerWrap');
    if (!wrap) return;
    if (wrap !== resizing) {
      endResize();
      resizing = wrap;
      wrap.setAttribute('data-btr-sizing', '');
    }
    clearTimeout(resizeEnd);
    resizeEnd = setTimeout(endResize, 120);
  }
  const sizeWatch = new ResizeObserver(() => {
    // Native and Studio layout can settle after the shared read pass.
    if (resizing?.isConnected) placeCinema(readAmbient(document.querySelector(CONTAINER))?.pose);
    laneSig = ''; laneWidth = 0; scrubRects = null; schedule();
  });
  function watchPlayer() {
    const p = document.querySelector('.bpx-player-container');
    syncCinemaButton(p);
    // Below Studio's two-column cutoff the page uses the one-row player.
    // Both layouts can host cinema; fullscreen and mini always belong to B 站.
    const fits = p && embedded() && !html.hasAttribute('data-btr-studio-edit') &&
      (html.hasAttribute('data-btr-studio') || (innerWidth < 1080 && studioPrefs.studioEnabled !== false));
    setAttr('data-btr-cinema', fits ? screenMode() : null);
    const pinned = fits && screenMode() === 'wide';
    if (!pinned && lastFit) preset();
    bindComposer(pinned ? p : null);
    if (p === sized) return;
    sized = p;
    screens.disconnect(); sizeWatch.disconnect();
    screens.observe(html, {attributes: true, attributeFilter: ['data-btr-scene-video']});
    // style: B 站 writes the mini player's spot there (and a dragged one).
    if (p) { screens.observe(p, {attributes: true, attributeFilter: ['data-screen', 'style']}); sizeWatch.observe(p); }
  }

  /* ---------- 宽屏 on and off: one crossfade instead of a cut ----------
   * Hold one trusted click while the old picture is captured. Replay it
   * inside the update, wait for the native screen change and fit the new
   * frame before capture. Scripted clicks and interrupted presses always
   * reach the native button. Stop intercepting if B 站 fails to switch. */
  const WIDE_BTN = '.bpx-player-ctrl-wide', WIDE_HOLD = 450;
  // The control stays B 站's. Keep its accessible name in step with the one
  // native tooltip, including after a SPA rebuild or a return from fullscreen.
  let cinemaButton = null, savedWideName = null, wideName = '', madeTabStop = false, keyPlayer = null;
  function releaseCinemaHint() {
    keyPlayer?.removeAttribute('data-btr-cinema-key');
    keyPlayer = null;
  }
  // A div with role=button has no Enter activation of its own. The native
  // Space shortcut remains the player's. A real button already handles Enter.
  function showCinemaHint() {
    if (sized && cinemaButton?.matches(':focus-visible')) {
      keyPlayer = sized;
      keyPlayer.setAttribute('data-btr-cinema-key', '');
    }
  }
  function onCinemaEnter(e) {
    // A pointer move dismisses the visual hint, but the button still owns
    // keyboard focus. Do not gate its activation on the tooltip's lifetime.
    if (e.key !== 'Enter' || e.target !== cinemaButton || document.activeElement !== cinemaButton ||
        !cinemaButton.matches('div[role=button]') ||
        e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) {
      showCinemaHint();
      cinema();
    }
  }
  function syncCinemaButton(player) {
    const mode = player?.dataset.screen;
    const active = (mode === 'normal' || mode === 'wide') && !document.fullscreenElement;
    const btn = active ? (cinemaButton?.isConnected && player.contains(cinemaButton) ? cinemaButton : player.querySelector(WIDE_BTN)) : null;
    if (btn !== cinemaButton) {
      releaseCinemaHint();
      if (cinemaButton) {
        cinemaButton.removeEventListener('blur', releaseCinemaHint);
        cinemaButton.removeEventListener('keydown', onCinemaEnter);
        if (cinemaButton.getAttribute('aria-label') === wideName) setAttr('aria-label', savedWideName, cinemaButton);
        if (madeTabStop && cinemaButton.getAttribute('tabindex') === '0') cinemaButton.removeAttribute('tabindex');
      }
      cinemaButton = btn;
      if (btn) {
        savedWideName = btn.getAttribute('aria-label');
        madeTabStop = btn.getAttribute('role') === 'button' && !btn.hasAttribute('tabindex') && btn.tabIndex < 0;
        if (madeTabStop) btn.tabIndex = 0;
        btn.addEventListener('blur', releaseCinemaHint);
        btn.addEventListener('keydown', onCinemaEnter);
      }
    }
    if (!btn) return;
    wideName = mode === 'wide' ? '退出影院模式 · 宽屏' : '影院模式 · 宽屏';
    setAttr('aria-label', wideName, btn);
  }

  let wideTurn = null, wideReplay = false, wideBroken = false;
  addEventListener('click', e => {
    if (wideReplay || wideBroken || wideTurn || !e.isTrusted || !on || e.button !== 0 || !moving() ||
      typeof document.startViewTransition !== 'function') return;
    changeScreen(e.target.closest?.(WIDE_BTN), e);
  }, true);
  function changeScreen(btn, e) {
    const player = btn && document.querySelector('.bpx-player-container');
    if (!player || !player.contains(btn) || !embedded()) return;
    const from = player.getAttribute('data-screen');
    const pass = () => { wideReplay = true; try { btn.click(); } finally { wideReplay = false; } };
    const update = () => new Promise(resolve => {
      // B 站 may already have handled Escape during the snapshot.
      if (!btn.isConnected || !embedded() || (!e && player.dataset.screen !== from)) {
        resolve(); return;
      }
      const done = switched => {
        watch.disconnect(); clearTimeout(cap);
        if (!switched) wideBroken = true;
        resolve();
      };
      const watch = new MutationObserver(() => {
        if (player.getAttribute('data-screen') !== from) done(true);
      });
      watch.observe(player, {attributes: true, attributeFilter: ['data-screen']});
      const cap = setTimeout(() => done(player.getAttribute('data-screen') !== from), WIDE_HOLD);
      pass();
    });
    let turn = null;
    try { turn = document.startViewTransition({update, types: ['btr-wide']}); } catch (_) { return; } // older Chrome: the click goes on
    if (e) e.stopImmediatePropagation();
    wideTurn = turn;
    globalThis.__BTR_UI__?.effects?.stageView?.(turn);
    const end = () => { if (wideTurn === turn) wideTurn = null; };
    turn.finished.then(end, end);
    return true;
  }
  function cinema() {
    const btn = document.querySelector(WIDE_BTN);
    if (!btn || !embedded()) return false;
    if (wideTurn) wideTurn.skipTransition?.();
    if (wideBroken || wideTurn || !moving() || !on || !changeScreen(btn)) btn.click();
    return true;
  }

  /* Cinema uses B 站's own wide button so the remembered choice follows. */
  let cinemaRest = false;
  const cinemaOn = () => on && screenMode() === 'wide' && !document.fullscreenElement;

  // Keep B 站's actual text field, login links, colours and send action.
  // No duplicate form, no draft copying or synthetic submit.
  let compose = null, sending = null;
  function writing(open) {
    if (!compose) return;
    setAttr('aria-expanded', String(open), compose);
    setAttr('data-btr-writing', open ? '' : null, sending);
  }
  function bindComposer(player) {
    if (player && compose?.isConnected && sending?.isConnected && player.contains(compose)) return;
    writing(false); compose?.remove(); compose = null;
    sending = player?.querySelector('.bpx-player-sending-area') || null;
    const row = sending && player.querySelector('.bpx-player-control-bottom-left');
    if (!row || !sending.querySelector('.bpx-player-video-inputbar')) return;
    const btn = compose = el('button');
    btn.id = 'btr-cinema-compose'; btn.type = 'button';
    btn.title = '发弹幕'; btn.setAttribute('aria-label', btn.title);
    btn.dataset.btrFlowOwned = '';
    const icon = svgEl('svg', {viewBox: '0 0 24 24', width: 21, height: 21, fill: 'none',
      stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-width': 1.8, 'aria-hidden': 'true'});
    icon.append(svgEl('path', {d: 'M8 4h8q5 0 5 5v5q0 5-5 5H9l-4 2v-3q-2-1-2-4V9q0-5 5-5ZM8 10h8m-8 4h5'}));
    btn.append(icon); writing(false);
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const open = !sending.hasAttribute('data-btr-writing');
      writing(open);
      if (open) sending.querySelector('input.bpx-player-dm-input,textarea,[contenteditable=true]')?.focus({preventScroll:true});
    });
    btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    row.append(btn);
  }
  addEventListener('pointerdown', e => {
    if (!compose || sending.contains(e.target) || compose.contains(e.target)) return;
    writing(false);
  }, true);

  // Native inputs can consume Escape before it bubbles. Close this layer
  // first, preserving drafts and deferring to any active IME composition.
  addEventListener('keydown', e => {
    if (!compose || e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || e.repeat ||
        e.defaultPrevented || !sending.hasAttribute('data-btr-writing')) return;
    if (!e.composedPath().includes(sending) && e.target !== compose) return;
    if (sending.querySelector('[aria-expanded=true]') || !cinemaOn()) return;
    writing(false); compose.focus({preventScroll:true});
    e.preventDefault(); e.stopPropagation();
  }, true);

  // One hint per entry method, after the picture settles. No focus change,
  // no repeat on every new video, and never replace a pending error.
  let hintTimer = 0, hintMode = '', guide = null, hintRun = 0;
  const hinted = new Set();
  function cinemaHint() {
    const mode = html.getAttribute('data-btr-cinema');
    const entry = mode === 'wide' ? 'slateCinemaPinTip' :
      mode === 'normal' && html.hasAttribute('data-btr-quiet') ? 'slateCinemaTip' : '';
    if (entry === hintMode) return;
    clearTimeout(hintTimer);
    const run = ++hintRun;
    // Let a viewer move to the button on the automatic hint. Pinning,
    // unpinning, and leaving the player retire only our own notice.
    if (guide && (!mode || entry === 'slateCinemaPinTip' || hintMode === 'slateCinemaPinTip')) {
      guide.close(); guide = null;
    }
    hintMode = entry;
    if (!entry || hinted.has(entry)) return;
    async function offer(retries = 0) {
      try {
        const state = await chrome.storage.local.get(entry);
        if (state[entry]) { hinted.add(entry); return; }
        const ui = globalThis.__BTR_UI__;
        if (hintRun !== run || !on || !embedded() || !ui?.toast || document.hidden || scrollY > 110) return;
        if (document.querySelector('[data-btr-toast]') || ui.effects?.popover || ui.effects?.palette?.isOpen()) {
          if (retries < 6) hintTimer = setTimeout(() => offer(retries + 1), 1600);
          return;
        }
        const pinned = mode === 'wide';
        guide = ui.toast({
          key: 'cinema-guide', timeout: 4400,
          title: pinned ? '影院模式已锁定' : '静置 3 秒，自动进入影院',
          text: pinned ? '移动鼠标显示控件，按 Esc 退出' : '移动鼠标恢复原布局，点宽屏键保持放大',
          action: {label: '调大小', fn: () => globalThis.__BTR_QUICK__?.open('cinema')}
        });
        hinted.add(entry);
        await chrome.storage.local.set({[entry]: true});
      } catch (_) { /* the extension was reloaded */ }
    }
    hintTimer = setTimeout(offer, mode === 'wide' ? 440 : 690);
  }
  addEventListener('pagehide', () => {
    clearTimeout(hintTimer); hintRun++; hintMode = ''; guide?.close(); guide = null;
  });
  new MutationObserver(cinemaHint).observe(html, {attributes: true, attributeFilter: ['data-btr-cinema', 'data-btr-quiet']});
  addEventListener('scroll', () => {
    const rest = cinemaOn() && scrollY > 160;
    if (rest !== cinemaRest) { cinemaRest = rest; html.toggleAttribute('data-btr-cinema-rest', rest); }
  }, {passive: true});
  // The shared read pass calculates the picture and its wash together.
  // Keep all frequently changing values on this player, never on the root.
  const px = n => Number(n.toFixed(3)) + 'px';
  // Lay out the new preset once, then animate from the current visible
  // picture around its centre. A resize or a different player snaps to fit.
  let lastFit, fitting;
  function preset(f) {
    const prev = lastFit;
    lastFit = f;
    if (!prev) return;
    if (!f || prev.wrap !== f.wrap || prev.v !== f.v || prev.vw !== f.vw || prev.vh !== f.vh || !moving()) {
      fitting?.cancel(); fitting = null; return;
    }
    if (prev.size === f.size) return;
    const s = prev.h * f.scale / f.h;
    fitting?.cancel();
    const translate = px(f.x * (1 - s)) + ' ' + px(f.y * (1 - s));
    fitting = f.wrap.animate([{scale: String(s), translate}, {scale: '1', translate: '0px 0px'}],
      {duration: 340, easing: 'cubic-bezier(.23,.78,.22,1)'});
  }
  function placeCinema(pose) {
    const wrap = pose?.wrap;
    if (!wrap) return;
    preset(pose.fit);
    const set = (name, value) => {
      const key = '--btr-cin-' + name;
      if (wrap.style.getPropertyValue(key) !== value) wrap.style.setProperty(key, value);
    };
    if (pose.wide) {
      for (const [name, n] of Object.entries(pose.wide)) set(name, px(n));
      const slot = px(pose.wide.slot);
      if (pose.box.style.getPropertyValue('--btr-cin-slot') !== slot) pose.box.style.setProperty('--btr-cin-slot', slot);
      setAttr('data-btr-fit', pose.wide.inset > .5 ? 'portrait' : 'wide', wrap);
    } else {
      set('center', px(pose.center));
      set('rise', px(pose.rise));
      set('scale', pose.zoom.toFixed(6));
      set('trim-x', px(pose.trimX));
      set('trim-y', px(pose.trimY));
      setAttr('data-btr-fit', pose.trimX || pose.trimY ? 'matte' : 'picture', wrap);
    }
  }
  // requestAnimationFrame waits until the view transition update resolves.
  // Fit inside that update so the new picture already has its final shape.
  const prepared = new WeakMap();
  function fitCinema() {
    if (!on || !sized) return;
    watchPlayer();
    if (!cinemaOn()) return;
    const wrap = sized?.closest('#playerWrap'), saved = prepared.get(wrap);
    if (saved && saved.v === video && saved.key === videoKey && saved.vw === innerWidth &&
        saved.vh === innerHeight && saved.vw >= 1080 && saved.box.isConnected) {
      placeCinema({...saved, wrap});
    } else placeCinema(readAmbient(document.querySelector(CONTAINER))?.pose);
  }
  new MutationObserver(() => {
    cinemaRest = cinemaOn() && scrollY > 160;
    setAttr('data-btr-cinema-rest', cinemaRest ? '' : null);
    pointerAtTop = false; syncPeek(document.activeElement);
    schedule();
  }).observe(html, {attributes: true, attributeFilter: ['data-btr-studio-wide', 'data-btr-cinema']});

  // The capsule recedes in 影院 and comes back while the pointer is near the top (or focus is in it, slate-watch.css).
  let cinemaPeek = false, pointerAtTop = false, focusedInDock = false;
  function syncPeek(focus) {
    if (focus !== undefined) focusedInDock = !!focus?.closest?.('.bili-header__bar,#btr-quick-slot,#btr-slate-back,#btr-slate-dock');
    const peek = (pointerAtTop || focusedInDock) && cinemaOn();
    if (peek !== cinemaPeek) { cinemaPeek = peek; html.toggleAttribute('data-btr-cinema-peek', peek); }
  }
  addEventListener('pointermove', e => {
    if (keyPlayer) releaseCinemaHint();
    if ((e.clientY < 104) === pointerAtTop) return;
    pointerAtTop = e.clientY < 104; syncPeek();
  }, {passive: true});
  addEventListener('focusin', e => {
    if (e.target === cinemaButton) showCinemaHint();
    if (compose && e.target !== compose) writing(sending.contains(e.target));
    syncPeek(e.target);
  });
  addEventListener('focusout', e => { if (focusedInDock) syncPeek(e.relatedTarget); });
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
        e.repeat || !cinemaOn() || scrollY > 160 || globalThis.__BTR_UI__?.effects?.popover) return;
    if (e.composedPath().some(node => node?.isContentEditable ||
        node?.matches?.('input,textarea,select,[role=dialog],[aria-modal=true]'))) return;
    const a = document.activeElement;
    if (a && (a.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
    // A chapter or description stays expanded below the picture.
    const blockers = document.querySelectorAll('dialog[open],[aria-modal=true],.bili-mini-mask,' +
      '[aria-expanded=true]:is([aria-haspopup],:focus-within,:hover),.bpx-player-ctrl-setting-box:hover');
    if ([...blockers].some(node => node.getClientRects().length &&
      (!node.checkVisibility || node.checkVisibility({visibilityProperty: true, opacityProperty: true})))) return;
    // Escape uses the same live-picture handoff as the wide button. A raw
    // programmatic click bypasses it and cuts straight to the smaller frame.
    if (cinema()) { e.preventDefault(); e.stopImmediatePropagation(); }
  });

  /* ---------- moving to another video inside the page ---------- */
  // A related video clicked in the rail: its cover stands in the player box until the next video shows a frame,
  // instead of B 站's black box. Only for a plain click that leads to a move inside the page (within 2 s).
  document.addEventListener('click', e => {
    if (!on || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const card = e.target.closest?.(`${RIGHT} .video-page-card-small`);
    const img = card?.querySelector('.pic-box img') || card?.querySelector('img');
    const src = img?.currentSrc || img?.src || '';
    picked = /^https:\/\//.test(src) ? {src, at: performance.now()} : null;
  }, true);
  function showPoster() {
    const pick = picked;
    picked = null;
    if (!pick || performance.now() - pick.at > 2000 || !document.body || !embedded()) return;
    const area = document.querySelector('#bilibili-player .bpx-player-video-area') || document.querySelector('#bilibili-player');
    const r = area?.getBoundingClientRect();
    if (!r || r.width < 200 || r.bottom <= 0 || r.top >= innerHeight) return;
    hidePoster(true);
    const img = el('img');
    img.id = 'btr-sl-poster'; img.alt = ''; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
    img.dataset.btrFlowOwned = '';
    img.setAttribute('aria-hidden', 'true');
    Object.assign(img.style, {left: `${Math.round(r.left + scrollX)}px`, top: `${Math.round(r.top + scrollY)}px`, width: `${Math.round(r.width)}px`, height: `${Math.round(r.height)}px`});
    img.src = pick.src;
    document.body.append(img);
    poster = img;
    // The card's cover is small (already in the cache, so it shows at once); a sharper copy replaces it when loaded.
    const base = pick.src.split('@')[0];
    if (/^https:\/\/[^/]*hdslb\.com\//.test(base)) {
      const big = new Image();
      big.referrerPolicy = 'no-referrer';
      big.onload = () => { if (poster === img) img.src = big.src; };
      big.src = `${base}@1280w_720h_1c.webp`;
    }
    posterWait = {reset: false, timer: setTimeout(() => hidePoster(), 4000)};
  }
  /** Fades the stand-in cover out (at once when `now`). */
  function hidePoster(now = false) {
    const img = poster;
    if (posterWait) clearTimeout(posterWait.timer);
    poster = null; posterWait = null;
    if (!img) return;
    if (now || !moving()) { img.remove(); return; }
    img.classList.add('out');
    const animations = img.getAnimations();
    if (!animations.length) { img.remove(); return; }
    Promise.allSettled(animations.map(a => globalThis.__BTR_UI__?.effects?.finishOnHide?.(a) || a.finished)).then(() => img.remove());
  }
  // Media events do not bubble, but capture listeners on the document see them: the player first resets to the next
  // source (emptied / loadstart), then has a frame to show (loadeddata / playing).
  for (const t of ['emptied', 'loadstart']) document.addEventListener(t, e => { if (posterWait && e.target instanceof HTMLMediaElement) posterWait.reset = true; }, true);
  for (const t of ['loadeddata', 'playing']) {
    document.addEventListener(t, e => {
      if (posterWait?.reset && e.target instanceof HTMLMediaElement && e.target.readyState >= 2) hidePoster();
    }, true);
  }

  /* ---------- lifecycle ---------- */
  // Video → video inside the page: no fade. B 站 swaps the text in place, and taking the columns to nothing and back
  // would blink the whole page (and replay the rail's own reveal) seconds after the click; only the player gets the
  // next video's cover until it has a frame (showPoster).
  function newVideo(id) {
    const first = !seenVideo, was = bvid;
    seenVideo = true;
    videoKey = id.key; bvid = id.bvid;
    // Another video (not another part of this one, whose title stays): 脉络 turns over with the title.
    if (!first && id.bvid !== was) holdTurnover(shownTitle); else endTurnover();
    // Whatever B 站 still shows from the previous video is ignored until it changes.
    staleHeatD = heatD; heatD = ''; heatData = null; heatEl?.remove(); heatEl = null;
    const old = readViewpoints();
    staleChapters = {sig: chapterSig && old.length ? JSON.stringify(old) : '', until: performance.now() + 10000};
    chapterSig = ''; chapters = []; laneSig = '';
    verdictSig = ''; verdictEl?.remove(); verdictEl = null;
    aiHits = {key: '', brief: null, outline: null};
    // The 脉络 block turns over once slate-boot.js has decided for the next part or video (drawOutline); folded.
    outlineAll = false;
    dmOpened = false;
    timeKnown = false;
    setAttr('data-btr-sl-heat', null);
    setAttr('data-btr-sl-descopen', null);
    holdVerdict();
    if (!first) { showPoster(); settle(); }
    loadAi();
  }

  function teardown() {
    if (!on && !host && !ambient) return;
    on = false; ready = false;
    endResize(); preset(); cinemaRest = cinemaPeek = false;
    bindComposer(null);
    document.getElementById('playerWrap')?.removeAttribute('data-btr-fit');
    notifyMedia();
    cancelPalette();
    document.removeEventListener('btr-accent-auto', restoreAccent);
    for (const t of settleTimers) clearTimeout(t);
    settleTimers = [];
    tbWatch?.disconnect(); tbWatch = null; tbNode = null; clearTimeout(tbTimer); tbTimer = 0;
    upWatch.disconnect(); upNode = null;
    clearTimeout(readyTimer); readyTimer = 0; readyAt = 0; coversDue = []; coversMissing = 0; coversAt = 0; coversStale = false; placeKnown = false;
    // Cut off from the extension (it was updated), nothing will ever answer for the rail again: it stays shown.
    for (const a of ATTRS) if (alive() || !/railready|podready|tbdone/.test(a)) html.removeAttribute(a);
    for (const v of VARS) html.style.removeProperty(v);
    for (const [key, node] of sizeNodes) node.style.removeProperty(key);
    sizeNodes.clear();
    dmOpened = false;
    for (const n of [host, verdictEl, outlineEl, moreEl, ambient, heatEl]) n?.remove();
    podShort = false; relatedHere = false; podName = ''; podTouched = false; podFroms.clear(); podNumSig = ''; podKeep = null;
    podBody = null; podHover = null; podScrollTo = null; podStop = null; podKeep = null; podRestore = false; indDue = null;
    endTurnover(); shownTitle = ''; briefLater = false;
    dateWatch.disconnect(); dateNode = null;
    descWatch.disconnect(); descNodes = [];
    cmWatch.disconnect(); cmApp = null; cmRoots = new WeakSet();
    watchBar(false);
    dropRailTop();
    host = refs = verdictEl = outlineEl = moreEl = ambient = heatEl = null;
    outlineAll = false; outlineSig = ''; outlineMarks = ''; outlineWin = {key: '', a: 0}; outlineDrawn = ''; outlineRows = []; outlineMemo = {key: '', list: null}; outlineH = null; outlineHeld = false;
    for (const t of TIME_EVENTS) video?.removeEventListener(t, onTime);
    if (scrubbed) {
      scrubbed.removeEventListener('mousemove', onScrub);
      scrubbed.removeEventListener('mouseenter', onScrubIn);
      scrubbed.removeEventListener('mouseleave', onScrubOut);
    }
    scrubbed = null; scrubRects = null; progress = '';
    video = null; videoKey = ''; bvid = ''; tabs = []; tab = ''; shownTab = ''; indAt = ''; tabMode = false; cover = '';
    chapters = []; chapterSig = ''; staleChapters = {sig: '', until: 0}; heatData = null; heatD = staleHeatD = '';
    verdictSig = ''; laneSig = '';
    aiHits = {key: '', brief: null, outline: null};
    slotWatch.disconnect(); slotWatched = null;
    syncCinemaButton(null);
    sizeWatch.disconnect(); screens.disconnect(); sized = null;
    picked = null;
    hidePoster(true);
  }

  // Nothing of ours goes into B 站's server-rendered tree before Vue has hydrated it: a node Vue does not expect makes
  // it rebuild the page into that node (studio-core vueReady). Two signals, both needed: hydration-signal.js marks
  // <html data-btr-hydrated>, and the video page's Vue 2 root drops [data-server-rendered] (on a slow or 充电 page that
  // comes seconds after the load event). Give up waiting after 12 s.
  const WAIT_MS = 12000;
  const vueReady = () => globalThis.__BTR_STUDIO_CORE__?.vueReady?.(document) ?? true;
  const hydrated = () => (html.hasAttribute('data-btr-hydrated') && vueReady()) || performance.now() - started > WAIT_MS;
  let hydrationWatch = null, hydrationTimer = 0;
  function awaitHydration() {
    if (hydrationWatch) return;
    hydrationWatch = new MutationObserver(() => { if (hydrated()) { stopWaiting(); schedule(); } });
    hydrationWatch.observe(html, {attributes: true, attributeFilter: ['data-btr-hydrated']});
    const app = document.getElementById('app');
    if (app) hydrationWatch.observe(app, {attributes: true, attributeFilter: ['data-server-rendered']});
    hydrationTimer = setTimeout(() => { stopWaiting(); schedule(); }, Math.max(0, WAIT_MS - (performance.now() - started)) + 50);
  }
  function stopWaiting() { hydrationWatch?.disconnect(); hydrationWatch = null; clearTimeout(hydrationTimer); }

  /**
   * The frame's reads (studio-core frame(): every script's reads of this frame run before any of them writes): the
   * byline's room, the description's cut, the list's height, the ambient light's place, the mini player's lift. Layout
   * is read only when something that moves it has happened (an event, a resize, a new video, the settling passes
   * after hydration and after a move): B 站 keeps its tree changing, so a read lays out the whole page. Nothing is
   * written here; `ready` and the pending flags are this script's own state.
   */
  // When the player last covered the page (performance.now()), for the hold that outlasts it until studio.js is back.
  let immersedAt = -1e9, wasHeld = false;
  const HOLD_AFTER = 1000;
  function holdRail() {
    if (immersed()) { immersedAt = performance.now(); return true; }
    if (performance.now() - immersedAt > HOLD_AFTER) return false;
    if (studio()?.active()) { immersedAt = -1e9; return false; }
    // studio.js has not taken the page back yet: one more pass later, so the hold ends even if nothing else asks.
    later(50);
    return true;
  }
  function readPass() {
    frame = 0;
    const id = idOf();
    if (!loaded || !flags().includes('watch') || !id || !alive()) return null;
    const box = document.querySelector(CONTAINER);
    // Settled by the last pass, set on a page already laid out: the list's scroll and the tab underline's place.
    // Scrolling lays nothing out, so the reads below stay free.
    const scrolled = !!podScrollTo;
    restorePod();
    scrollPod();
    const ind = indDue && host?.isConnected ? {m: measureIndicator(), still: indDue.still} : null;
    if (ind) indDue = null;
    const fresh = id.key !== videoKey;
    const was = ready;
    ready = hydrated();
    if (ready && !was) { hydratedAt = performance.now(); settle(); }
    // Retain the rail and byline under fullscreen until Studio resumes.
    if (ready && !fresh && tabMode && holdRail()) { dirty = true; wasHeld = true; return {id, box, fresh, g: {}, held: true}; }
    // Wait one pass for the UP card to recover its intrinsic width.
    const afterHold = wasHeld;
    wasHeld = false;
    measuring = dirty || fresh || ready !== was;
    dirty = false;
    const moved = podMoved || scrolled;
    podMoved = false;
    const g = measuring ? {byline: afterHold ? null : readByline(box), desc: readDesc(box), pod: readPod(box), amb: readAmbient(box)} : moved ? {pod: readPod(box)} : {};
    g.ind = ind;
    g.again = afterHold;
    if (!html.hasAttribute('data-btr-sl-railready') && (measuring || coversDue.length || coversMissing || coversStale)) g.covers = readCovers(box);
    if (measuring) { const bar = document.querySelector('.bpx-player-progress'); laneWidth = bar ? bar.getBoundingClientRect().width : 0; }
    if (ready && dockedMini()) g.mini = readMini();
    return {id, box, fresh, g};
  }
  /** The frame's writes, from what readPass read. What is read does not depend on what is written here: the places our
   * nodes take are held already. */
  function writePass(r) {
    if (!r) { teardown(); return; }
    const {id, box, g} = r;
    for (const [key, node] of sizeNodes) if (!node.isConnected) {
      node.style.removeProperty(key);
      sizeNodes.delete(key);
    }
    if (r.held) {
      bindVideo(); watchPlayer(); syncHeat(); syncAmbient(box, null);
      setAttr('data-btr-sl-webscreen', screenMode() === 'web' ? '' : null);
      return;
    }
    if (!on) {
      on = true;
      if (!aiChecked) checkAi();
      if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in Document.prototype) setAttr('data-btr-sl-cmcv', '');
    }
    if (r.fresh || id.key !== videoKey) newVideo(id);
    if (g.ind) drawIndicator(g.ind.m, g.ind.still);
    // Before Vue has hydrated: <html> attributes and variables only, read off the server-rendered markup, so the page
    // is in its final arrangement before our nodes come in.
    watchDate(box);
    syncDate(box);
    watchDesc(box);
    syncDesc(box, g.desc);
    syncByline(g.byline);
    watchUp(box);
    syncToolbar(box);
    // The player's clock is followed from the first pass (listeners on B 站's <video>, nothing put in its tree): 脉络's
    // current row is then right before the rail is shown, Vue or not.
    bindVideo();
    if (g.covers) decodeCovers(g.covers);
    if (g.again) schedule();
    if (!ready) { syncPod(box, g.pod); earlyRail(box); railReady(); awaitHydration(); if (!turnover) shownTitle = titleText(); return; }
    watchPlayer();
    watchAi();
    syncTabs(box);
    syncOutline(host?.isConnected ? host.parentNode : null);
    dropRailTop();
    placeLeft();
    syncPod(box, g.pod);
    railReady();
    syncMini(g.mini);
    syncHeat();
    syncAmbient(box, g.amb);
    // 网页全屏: the capsule header steps out of the way of the player (slate-watch.css).
    setAttr('data-btr-sl-webscreen', screenMode() === 'web' ? '' : null);
    if (!turnover) shownTitle = titleText();
    // What nothing on screen waits for runs when the page is idle, out of the frame: the heat curve read off B 站's
    // progress bar (drawn on the next pass) and the rules for the comments' own stylesheets.
    if (!heatLater && !heatData) { heatLater = true; pass.later(() => { heatLater = false; if (!on) return; const had = heatD; readHeat(); if (heatD !== had) schedule(false); }); }
    watchComments();
    if (!commentsLater) { commentsLater = true; pass.later(syncComments); }
  }
  let heatLater = false;
  // B 站 adds chapters, menus and icons after hydration and each part
  // change. Settle a few times, then rely on local observers.
  const SETTLE = [400, 1200, 2500, 4500, 8000, 12000];
  let settleTimers = [];
  function settle() {
    for (const t of settleTimers) clearTimeout(t);
    settleTimers = SETTLE.map(ms => setTimeout(() => { if (on) { schedule(); syncChapters(); } }, ms));
  }
  // Share one read/write pass with Studio, early layout and the toolbar.
  let dirty = true, measuring = false;
  const pass = globalThis.__BTR_FRAME__ || globalThis.__BTR_STUDIO_CORE__?.frame || {
    request: (key, job) => requestAnimationFrame(() => job.write(job.read())),
    later: fn => setTimeout(fn, 1)
  };
  function schedule(measure = true) {
    if (measure) dirty = true;
    if (!frame) { frame = 1; pass.request('slate-watch', {read: readPass, write: writePass}); }
  }

  globalThis.__BTR_SLATE_WATCH__ = Object.freeze({
    cinema, observeMedia(fn) { mediaListener = fn; notifyMedia(); },
    tab: () => (tabMode ? tab : ''),
    select: id => select(id, true),

    /** For a later layout: the current video's heat data (core.heat() result or null) and a renderer into any box. */
    heat: () => heatData,
    renderHeat
  });

  /* ---------- wiring ---------- */
  const keys = {...(globalThis.__BTR_STUDIO_CORE__?.defaults || {}), [RELATED_KEY]: false};
  try {
    chrome.storage.sync.get(keys).then(v => {
      studioPrefs = globalThis.__BTR_STUDIO_CORE__?.settings?.(v) || studioPrefs;
      relatedOff = v[RELATED_KEY] === true;
    }).catch(() => {}).finally(() => { loaded = true; schedule(); });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync') {
        if (Object.keys(changes).some(k => k in keys)) {
          const next = {...studioPrefs};
          for (const k of Object.keys(changes)) if (k in keys && k !== RELATED_KEY) next[k] = changes[k].newValue;
          studioPrefs = globalThis.__BTR_STUDIO_CORE__?.settings?.(next) || studioPrefs;
          if (changes[RELATED_KEY]) relatedOff = changes[RELATED_KEY].newValue === true;
          schedule();
        }
        if (changes.aiEnabled) checkAi();
      } else if (area === 'local') {
        if (changes.aiConfig) checkAi();
        if (changes.aiCache && on) loadAi();
      }
    });
  } catch (_) { loaded = true; }

  document.addEventListener('btr-slate-change', schedule);
  // The layout editor has closed from the keyboard: focus goes back to 调整布局 on the strip (watch-layout.js asks).
  addEventListener('btr-layout-entry-focus', e => { if (focusEdit()) e.preventDefault(); });
  // studio.js has taken the layout over from slate-boot.js's stand-in: the rail has its final height now.
  new MutationObserver(() => { if (!html.hasAttribute('data-btr-studio-early')) schedule(); }).observe(html, {attributes: true, attributeFilter: ['data-btr-studio-early']});
  addEventListener('btr-studio-change', schedule);
  addEventListener('btr-watch-layout', schedule);
  // slate-boot.js has decided (again) what 脉络 holds.
  // Drawn at once, in the same task: slate-boot.js has just changed the decided height, and a block that has to keep
  // its height (drawOutline) pins it before the page is next laid out.
  document.addEventListener('btr-slate-outline', () => { drawOutline(); syncChapters(); schedule(); });
  addEventListener('resize', () => { startResize(); laneSig = ''; laneWidth = 0; scrubRects = null; schedule(); }, {passive: true});
  addEventListener('pageshow', schedule);
  /* Forward to this video from the back/forward cache: Chrome pauses media as the page goes into the cache, so the
   * video comes back paused at the place it was left, where a fresh load would have played on. It plays on only if
   * it was playing when the reader left (pagehide comes before the cache pauses it); a paused video stays paused. */
  let playingAtHide = false;
  addEventListener('pagehide', e => {
    const v = e.persisted && on ? document.querySelector(VIDEO) : null;
    playingAtHide = !!v && !v.paused && !v.ended;
  });
  addEventListener('pageshow', e => {
    if (!e.persisted || !playingAtHide) return;
    playingAtHide = false;
    const v = document.querySelector(VIDEO);
    if (v?.paused && !v.ended) v.play()?.catch?.(() => {});
  });
  document.addEventListener('fullscreenchange', schedule);
  if (window.navigation) {
    navigation.addEventListener('currententrychange', schedule);
    navigation.addEventListener('navigatesuccess', schedule);
  } else addEventListener('popstate', schedule);
  schedule();
})();
