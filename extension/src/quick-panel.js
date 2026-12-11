/* BiliThrottle quick panel — isolated world, top frame of every B 站 page.
 * The switches people reach for: 额度 (watch limits) · 首页 · 净化 · 播放 (空降助手, scenes, autoplay and speed, AI 助手,
 * comments, the clean link) · 加速. Settings go to chrome.storage.sync; watch limits through the service worker, so
 * the self-discipline lock can hold back changes that loosen them.
 * Entry: on the 场记 homepage and video page, the capsule's trailing slot (ui-kit capsuleSlot, kept current here)
 * with the quota ring and 「第 N 批 ↑」, the panel hanging under the capsule as a T3 sheet; everywhere else a 44px ink
 * disc of T1 glass at the right edge (K8). Alt+T and the toolbar popup open it anywhere.
 * This file is the shell (entry, placement, shortcut, settings, usage); the tabs are quick-panel-body.js, loaded
 * through need() when the entry is hovered or focused, or the panel opens.
 */
(function () {
  'use strict';
  /** Pure placement and ring rules, published before the cores are looked for, so tests/quick-panel.test.cjs loads
   * them on their own. */
  const PLACE = {
    /** The quota ring for the 5-hour window, or null when there is none to show (quota off, no limit). `low` is the
     * last 10%, the one place the ring turns pink. */
    ring(usage, enabled) {
      const m = usage?.window;
      if (!enabled || !m || !(m.limit > 0)) return null;
      const q = Math.max(0, Math.min(1, (Number(m.seconds) || 0) / m.limit));
      return {q, low: q >= .9};
    },
    /** The panel under the capsule's slot: its top 8px below the capsule, its right edge on the slot's right edge,
     * never past the viewport, as tall as the window allows. slot / capsule: {right, bottom} in viewport px. */
    below({slot, capsule, vw, vh, width = 348, gap = 8, margin = 16}) {
      const top = Math.round(capsule.bottom + gap);
      let right = Math.round(vw - slot.right);
      if (vw - right - width < margin / 2) right = Math.max(margin / 2, Math.round(vw - width - margin / 2));
      return {top, right: Math.max(margin / 2, right), maxHeight: Math.max(160, Math.round(vh - top - margin))};
    }
  };
  if (!globalThis.__BTR_QUICK_PLACE__) globalThis.__BTR_QUICK_PLACE__ = PLACE;
  const home = globalThis.__BTR_HOME_CORE__, focus = globalThis.__BTR_FOCUS_CORE__, ui = globalThis.__BTR_UI__;
  const filt = globalThis.__BTR_FILTER_CORE__, clean = globalThis.__BTR_CLEAN_CORE__, sbc = globalThis.__BTR_SB_CORE__;
  if (!home || !focus || !ui || !filt || !clean || !sbc || window.top !== window || globalThis.__BTR_QUICK__) return;

  const VERSION = chrome.runtime.getManifest().version;
  const scene = globalThis.__BTR_SCENE_CORE__;
  const PLAY = {commentLocation: true, sceneStudyComments: false, enabled: true, mode: 'auto', strategy: 'auto', liveEnabled: false, episodeEnabled: true, quickFab: true,
    aiEnabled: false, autoplayMode: 'native', speedRemember: false};
  const DEFAULTS = {...home.defaults, ...focus.defaults, ...filt.defaults, ...clean.defaults, ...sbc.defaults, ...PLAY};
  const norm = raw => ({...raw, ...home.settings(raw), ...focus.settings(raw), ...filt.settings(raw), ...clean.settings(raw), ...sbc.settings(raw)});
  const FOCUS_KEYS = new Set(Object.keys(focus.defaults));
  const {EASE, MOTION} = ui;
  const reduced = ui.reduced;
  const isHome = () => location.hostname === 'www.bilibili.com' && /^\/(?:index\.html)?$/.test(location.pathname);
  // The overseas homepage (/zh-Hans …) has no 换一换: B 站 itself keeps appending cards to the grid.
  const isOverseasHome = () => isHome() && !!document.querySelector('.recommended-container_overseas');
  const isPlayer = () => /\/(?:video|bangumi\/play|list|medialist|festival|cheese\/play)\//.test(location.pathname) || location.hostname === 'live.bilibili.com';

  let s = {...DEFAULTS}, usage = null, lock = {locked: false}, host = null, shadow = null, fab = null, panel = null, tab = '', open = false, posY = null;
  let started = false;
  // The panel's five tabs, in the order the body draws them; the body itself loads on demand (see loadBody).
  const TAB_IDS = ['brake', 'home', 'clean', 'play', 'speed'];

  const CSS = `
:host{all:initial}
${ui.scoped('.root')}
${ui.inkScoped('.root .fab', '.root.dark .fab')}
*{box-sizing:border-box;margin:0}
[hidden]{display:none!important}
.root{--bg:var(--btr-bg-float);--fg:var(--btr-text1);--muted:var(--btr-text2);--faint:var(--btr-text3);--line:rgba(0,0,0,.07);--soft:var(--btr-bg2);--soft2:var(--btr-soft2);--pink:var(--btr-brand);--fill:var(--btr-brand-fill);--pinkt:var(--btr-brand-text);
  font:13px/1.5 var(--btr-font);color:var(--fg)}
.root.dark{--line:rgba(255,255,255,.08);--soft:var(--btr-soft)}
.fab{position:fixed;right:22px;z-index:2147483000;width:44px;height:44px;padding:0;border-radius:50%;cursor:pointer;display:grid;place-items:center;touch-action:none;
  border:var(--btr-g-border);background:var(--btr-g1-tint);color:var(--btr-text1);
  -webkit-backdrop-filter:var(--btr-g1-filter);backdrop-filter:var(--btr-g1-filter);box-shadow:var(--btr-g-edge),var(--btr-g-shadow-1);
  transition:background-color var(--btr-fast) var(--btr-ease),transform var(--btr-fast) var(--btr-ease)}
.fab:hover{background:color-mix(in oklab,var(--btr-g1-tint),var(--btr-text1) 8%)}
.fab:active{transform:scale(.97)}
.fab:focus-visible{outline:var(--btr-focus-ring);outline-offset:3px}
.fab.dragging{transition:none;cursor:grabbing}
.fab svg.icon{width:20px;height:20px}
.fab .ring{position:absolute;inset:-4px;width:52px;height:52px;transform:rotate(-90deg);pointer-events:none}
.fab .ring circle{fill:none;stroke-width:2}
.fab .ring .track{stroke:var(--btr-line)}
.fab .ring .bar{stroke:var(--btr-text3);stroke-linecap:round;transition:stroke-dashoffset .6s var(--btr-ease)}
.fab .ring.low .bar{stroke:var(--btr-brand)}
.tip{position:fixed;right:84px;z-index:2147483000;max-width:240px;padding:12px 14px;border-radius:14px;background:var(--bg);color:var(--fg);box-shadow:0 10px 30px rgba(0,0,0,.18);
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.tip b{display:block;margin-bottom:2px}
.tip p{color:var(--muted);font-size:12px}
.tip button{margin-top:8px;border:0;border-radius:999px;padding:4px 12px;background:var(--fill);color:#fff;font:inherit;font-size:12px;cursor:pointer}
.tip::after{content:"";position:absolute;right:-6px;top:50%;width:12px;height:12px;background:inherit;transform:translateY(-50%) rotate(45deg);border-radius:2px}
@media(max-width:480px){.fab[aria-expanded=true]{visibility:hidden}}
button:focus-visible{outline:2px solid var(--fill);outline-offset:2px}
/* 场记 (.root.slate, the ui-kit mapping: fill is ink, pink only marks). The panel is a T3 sheet: blur 28, tint .72,
 * radius 24, a hairline rim. Chinese text stays at 400/500/600. */
.root.slate{--line:var(--btr-line);--soft:var(--btr-state-hover);--soft2:var(--btr-state-selected);font:400 13px/1.5 var(--btr-font)}
.root.slate b{font-weight:600}
.root.slate .tip{border:var(--btr-g-border);border-radius:var(--btr-r-lg);background:var(--btr-g3-tint);color:var(--btr-text1);
  -webkit-backdrop-filter:var(--btr-g3-filter);backdrop-filter:var(--btr-g3-filter);box-shadow:var(--btr-g-edge),var(--btr-g-shadow-3)}
.root.slate .tip::after{display:none}
.root.slate .tip p{color:var(--btr-text2);font-size:13px;line-height:20px}
.root.slate .tip button{height:28px;padding:0 12px;background:var(--btr-brand-fill);color:var(--btr-on-brand);font-weight:500}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function btn(text, cls, fn) { const b = el('button', cls, text); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }

  /* ---------- shell ---------- */
  function ensureHost() {
    if (host?.isConnected) return;
    host = el('div'); host.id = 'btr-quick'; host.dataset.btrFlowOwned = '';
    shadow = host.attachShadow({mode: 'open'});
    shadow.append(el('style', null, CSS));
    if (body) shadow.append(el('style', 'body', body.CSS));
    const r = el('div', 'root'); shadow.append(r);
    document.documentElement.append(host);
    document.documentElement.toggleAttribute('data-btr-quick', true);
    ui.skin(r); // B 站's own theme, live (not the OS), and the look: 场记 or classic.
    shadow.addEventListener('keydown', onKey, true);
    // Typing in our own fields must not reach B 站's shortcuts (F = fullscreen, space = pause…).
    for (const type of ['keydown', 'keypress', 'keyup']) shadow.addEventListener(type, e => { if (editable(e) && !(e.altKey && e.code === 'KeyT')) e.stopPropagation(); });
  }
  const root = () => shadow.querySelector('.root');
  function toast(text, action) { return ui.toast(text, {key: 'quick', action}); }

  /** 'home' | 'watch' on the pages whose capsule carries the entry, else null. */
  const capsuleKind = () => { const k = ui.slateKind(); return k === 'home' || k === 'watch' ? k : null; };
  const entryTitle = () => {
    const m = usage?.window;
    return s.focusEnabled && m?.limit ? `哔哩节流阀 · 5 小时窗口已用 ${m.percent}%（${keyName()}）` : `哔哩节流阀 · 快捷面板（${keyName()}）`;
  };

  /* ---------- the floating button (pages without the capsule) ----------
     B 站's own floating dock (刷新内容 / 客服 / 顶部) sits bottom-right too; start above it. */
  let dockSeen = false, dockLooks = 0;
  function dockTop() {
    for (const sel of ['.palette-button-wrap', '.fixed-sidenav-storage']) {
      const n = document.querySelector(sel); if (!n) continue;
      const r = n.getBoundingClientRect();
      if (r.width && r.height && r.right > innerWidth - 160 && r.bottom > innerHeight * .4) { dockSeen = true; return innerHeight - r.top; }
    }
    return 0;
  }
  function fabY() {
    if (posY != null) return posY;
    const dock = dockTop();
    return Math.min(innerHeight - 64, Math.max(120, Math.round(innerHeight * .18), dock ? dock + 16 : 0));
  }
  /** Offsets the panel and the tip line up with: the button's right edge, its bottom and its size. */
  const anchor = () => ({right: 22, bottom: fabY(), size: 44});
  function placeFab() { if (fab) fab.style.bottom = `${fabY()}px`; }

  /* ---------- 场记: the capsule's trailing slot ----------
     ui-kit draws it (from the snapshot, before the first paint), owns its look and keeps it on the bar's box from the
     bar's first frame; here it gets its behaviour, the ring and the batch index. */
  let slot = null, batchN = 0;
  const snap0 = ui.slotSnapshot?.() || null;
  let snapSig = snap0 ? JSON.stringify({on: !!snap0.on, q: snap0.q ?? null}) : '';
  /** Keep the snapshot ui-kit draws the next page's slot from: on or off, and the ring. */
  function remember() {
    if (!capsuleKind() || !ui.saveSlotSnapshot) return;
    const r = PLACE.ring(usage, s.focusEnabled);
    const v = {on: !!s.quickFab, q: r ? Math.round(r.q * 100) / 100 : null};
    const sig = JSON.stringify(v);
    if (sig !== snapSig) { snapSig = sig; ui.saveSlotSnapshot(v); }
  }
  function renderSlot() {
    const first = !slot;
    slot = ui.capsuleSlot();
    if (first) {
      slot.entry.addEventListener('click', () => toggle());
      for (const t of ['pointerenter', 'focus']) slot.entry.addEventListener(t, warm, {once: true});
      slot.batch.addEventListener('click', () => globalThis.__BTR_HOME_FEED__?.jump?.(batchN));
      slot.track();
    }
    const r = PLACE.ring(usage, s.focusEnabled);
    slot.set({q: r ? r.q : null, low: r?.low, title: entryTitle(), expanded: open, batch: capsuleKind() === 'home' ? batchN : 0});
    remember();
  }
  function dropSlot() {
    if (!slot && !document.getElementById('btr-quick-slot')) return;
    (slot || ui.capsuleSlot()).remove();
    slot = null;
  }
  // 无限下滑 on the 场记 homepage: 「第 N 批 ↑」 in the slot while the batch under the middle of the screen is not the first.
  // home-infinite's index lags the scroll by a frame (an IntersectionObserver); at the very top it is known in the
  // scroll event (batch 1), so a jump there drops the chip and its room in the frame it lands (R2-6).
  const atTop = () => { if (scrollY <= 0 && batchN) setBatch(0); };
  function setBatch(n) {
    if (n === batchN) return;
    batchN = n;
    if (n) addEventListener('scroll', atTop, {passive: true}); else removeEventListener('scroll', atTop);
    if (slot && capsuleKind() === 'home') slot.set({batch: batchN});
  }
  document.addEventListener('btr-feed-batch', e => {
    const d = e.detail || {};
    setBatch(d.mode === 'infinite' && d.n > 1 ? d.n : 0);
  });

  /** The entry for this page: the capsule's slot, the floating button, or nothing (turned off; the video page's
   * classic workbench has its own). */
  function renderEntry() {
    ensureHost();
    if (capsuleKind()) {
      fab?.remove(); fab = null;
      if (!s.quickFab) { dropSlot(); remember(); dropTip(); return; }
      renderSlot();
      if (tipPending && !tip && !tipTimer) tipTimer = setTimeout(showTip, 1200);
      return;
    }
    dropSlot();
    if (!s.quickFab || globalThis.__BTR_WATCH__?.ownsEntry()) { fab?.remove(); fab = null; dropTip(); return; }
    if (!fab) {
      fab = btn('', 'fab'); fab.innerHTML = ui.icon('throttle') + '<svg class="ring" viewBox="0 0 58 58" aria-hidden="true"><circle class="track" cx="29" cy="29" r="26"/><circle class="bar" cx="29" cy="29" r="26"/></svg>';
      fab.setAttribute('aria-label', '哔哩节流阀快捷面板'); fab.setAttribute('aria-haspopup', 'dialog');
      fab.addEventListener('click', () => { if (fab.dataset.dragged) { delete fab.dataset.dragged; return; } toggle(); });
      for (const t of ['pointerenter', 'focus']) fab.addEventListener(t, warm, {once: true});
      drag(fab);
      root().append(fab); placeFab();
      if (tipPending) tipTimer = setTimeout(showTip, 1200);
    }
    fab.setAttribute('aria-expanded', String(open));
    const ring = fab.querySelector('.ring'), C = 2 * Math.PI * 26, r = PLACE.ring(usage, s.focusEnabled);
    ring.style.display = r ? '' : 'none';
    fab.title = entryTitle();
    if (r) {
      const bar = ring.querySelector('.bar');
      bar.setAttribute('stroke-dasharray', String(C));
      bar.setAttribute('stroke-dashoffset', String(C * (1 - r.q)));
      ring.classList.toggle('low', r.low);
    }
  }

  // Vertical drag so the button never sits on top of something the reader needs.
  function drag(b) {
    let startY = 0, startBottom = 0, moved = false;
    b.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      startY = e.clientY; startBottom = fabY(); moved = false; b.setPointerCapture(e.pointerId);
    });
    b.addEventListener('pointermove', e => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      const dy = e.clientY - startY;
      if (!moved && Math.abs(dy) < 5) return;
      moved = true; b.classList.add('dragging');
      posY = Math.max(16, Math.min(innerHeight - 64, startBottom - dy)); placeFab();
      if (open) positionPanel();
    });
    b.addEventListener('pointerup', e => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      b.releasePointerCapture(e.pointerId); b.classList.remove('dragging');
      if (moved) { b.dataset.dragged = '1'; chrome.storage.local.set({flowQuickY: posY}).catch(() => {}); }
    });
  }

  /** Where a popover under the slot goes (the panel, the first-run tip). */
  function underSlot(width) {
    const e = slot.entry.getBoundingClientRect(), bar = document.querySelector('.bili-header__bar')?.getBoundingClientRect();
    const capsule = bar?.height ? bar : {bottom: e.bottom + 6};
    return PLACE.below({slot: e, capsule, vw: document.documentElement.clientWidth || innerWidth, vh: innerHeight, width});
  }

  // Above the button when there is room; otherwise beside it. Every branch sets all three offsets.
  // Bottom edge of B 站's header bar when it is on screen (fixed or scrolled to the top), else 0.
  function headerBottom() {
    let b = 0;
    for (const h of document.querySelectorAll('.bili-header__bar,#biliMainHeader,.bili-header.fixed-header,.mini-header,#bili-header-container')) {
      const r = h.getBoundingClientRect();
      if (r.height && r.bottom > 0 && r.top < 120 && r.height < 240) b = Math.max(b, r.bottom);
    }
    return b;
  }
  const isFull = () => !!document.fullscreenElement || !!document.querySelector('.bpx-player-container[data-screen="web"],.bpx-player-container[data-screen="full"]') || !!document.body?.classList.contains('player-fullscreen-fix');
  /** Place the panel. Called once before it shows (and on resize / fullscreen changes) — never from
   * scroll or content changes, so an open panel doesn't move under the pointer. */
  function positionPanel(tallest = lastTallest) {
    if (!panel) return;
    // Sit just under B 站's header (z-index 1002) so its avatar / message popovers open above the panel,
    // and never reach under the header: the top is clamped below it (at least 64px from the top).
    // In web-fullscreen / fullscreen video, go topmost instead.
    const full = isFull();
    panel.style.setProperty('--btr-panel-z', full ? '2147483001' : '1001');
    if (slot && !full && innerWidth > 480) {
      // Under the capsule, its right edge on the slot's: it hangs from the capsule like B 站's own header menus,
      // pinned by its top, so a tab switch only moves the bottom edge.
      const p = underSlot(348);
      panel.style.top = `${p.top}px`; panel.style.bottom = 'auto'; panel.style.right = `${p.right}px`;
      panel.style.maxHeight = `${Math.min(640, p.maxHeight)}px`;
      lastTallest = tallest; panelBottomGap = 16;
      return;
    }
    const top = full ? 12 : Math.max(64, Math.ceil(headerBottom()) + 8);
    const narrow = innerWidth <= 480, a = anchor();
    let bottom = narrow ? 16 : fab ? a.bottom + a.size + 12 : 24, right = narrow ? 12 : fab ? a.right : 22;
    if (innerHeight - bottom - top < 360) { bottom = 16; if (fab && !narrow) right = a.right + a.size + 14; }
    panel.style.top = ''; panel.style.bottom = `${bottom}px`; panel.style.right = `${right}px`;
    panel.style.maxHeight = `${Math.max(0, Math.min(640, innerHeight - bottom - top))}px`;
    // Measured from the corner, then pinned by its top edge: switching tabs (油门 is shorter) only
    // moves the bottom edge and the height glides, instead of the whole panel jumping up or down.
    // Room is reserved for the tallest tab, so a switch never needs to move the top.
    lastTallest = tallest;
    const placedTop = Math.max(top, Math.round(Math.min(panel.getBoundingClientRect().top, innerHeight - bottom - tallest)));
    panel.style.top = `${placedTop}px`; panel.style.bottom = 'auto';
    panel.style.maxHeight = `${Math.max(0, Math.min(640, innerHeight - bottom - placedTop))}px`;
    panelBottomGap = bottom;
  }
  let panelBottomGap = 24, lastTallest = 0;

  /** While open, the panel never moves; it only gets shorter if a header slides in over its top. */
  function keepClearOfHeader() {
    if (!panel || isFull()) return;
    const need = Math.max(64, Math.ceil(headerBottom()) + 8), r = panel.getBoundingClientRect();
    if (r.top < need) { panel.style.top = `${need}px`; panel.style.maxHeight = `${Math.max(160, Math.round(Math.min(r.bottom, innerHeight - panelBottomGap) - need))}px`; }
  }

  // B 站's header popovers (avatar, messages, history…) are translucent with a backdrop blur; the panel
  // showing through one looks messy. While the pointer is in the header and a popover overlaps the
  // panel, fade the panel out; it fades back as soon as the popover closes.
  const HEADER = '.bili-header,.bili-header__bar,#biliMainHeader,.mini-header,#bili-header-container';
  let inHeader = false, veilTimer = 0;
  function overlappingPopover() {
    if (!panel) return false;
    const pr = panel.getBoundingClientRect();
    for (const n of document.querySelectorAll('.v-popover,[class*="popover"]')) {
      if (n.closest('#btr-quick')) continue;
      const r = n.getBoundingClientRect();
      if (r.width < 40 || r.height < 40 || r.right <= pr.left || r.left >= pr.right || r.bottom <= pr.top || r.top >= pr.bottom) continue;
      const cs = getComputedStyle(n);
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < .05) continue;
      return true;
    }
    return false;
  }
  function veilCheck() {
    const on = open && !!panel && overlappingPopover();
    panel?.classList.toggle('veiled', on);
    if (!on && !inHeader) { clearInterval(veilTimer); veilTimer = 0; }
  }
  document.addEventListener('pointerover', e => {
    if (!open) { inHeader = false; return; } // Closed panel: no ancestor walk on every element the pointer crosses.
    const t = e.target;
    inHeader = !!(t && t.closest && t.closest(HEADER));
    if (inHeader && !veilTimer) veilTimer = setInterval(veilCheck, 100);
    if (panel && (inHeader || veilTimer)) veilCheck();
  }, true);

  /* ---------- the body, on demand ----------
     The tabs and their controls live in quick-panel-body.js. need() imports it (once per page) the first time the
     entry is hovered or focused, or when the panel opens by key, message or click. Until then nothing of it is
     parsed. A page where the body cannot load says so in a toast instead of opening an empty sheet. */
  let body = null, bodyLoad = null;
  function loadBody() {
    if (body) return Promise.resolve(body);
    if (!bodyLoad) {
      const make = () => globalThis.__BTR_QUICK_BODY__;
      const need = globalThis.__BTR_NEED__;
      bodyLoad = (make() ? Promise.resolve() : need ? need('src/quick-panel-body.js') : Promise.reject(new Error('need() missing')))
        .then(() => {
          if (!make()) throw new Error('quick-panel-body did not run');
          body = make()(Q);
          if (shadow && !shadow.querySelector('style.body')) shadow.append(el('style', 'body', body.CSS));
          return body;
        });
      bodyLoad.catch(() => { bodyLoad = null; });
    }
    return bodyLoad;
  }
  const warm = () => { loadBody().catch(() => {}); };
  function rebuildOrPatch(force) { body?.rebuildOrPatch(force); }

  async function refreshUsage() {
    try { const r = await chrome.runtime.sendMessage({type: 'focus-check'}); if (r?.window) usage = r; } catch (_) {}
  }
  async function refreshLock() {
    try { const r = await chrome.runtime.sendMessage({type: 'lock-state'}); if (r && !r.error) lock = r; } catch (_) {}
  }

  let opening = false, cancelOpen = false, returnFocus = null;
  async function openPanel(which) {
    ensureHost();
    if (opening) return;
    if (!open) {
      returnFocus = document.activeElement;
      while (returnFocus?.shadowRoot?.activeElement) returnFocus = returnFocus.shadowRoot.activeElement;
    }
    opening = true; cancelOpen = false;
    try { await openNow(which); } finally { opening = false; }
  }
  async function openNow(which) {
    // Don't let a sleeping service worker delay the panel: wait briefly, then fill in when data arrives. The body
    // loads at the same time (usually already warm from the hover).
    const fresh = Promise.all([refreshUsage(), refreshLock()]);
    const [inTime] = await Promise.all([Promise.race([fresh.then(() => true), new Promise(r => setTimeout(r, 180, false))]), loadBody().catch(() => null)]);
    if (cancelOpen) { cancelOpen = false; return; } // Alt+T pressed again while it was opening.
    if (!body) { toast('快捷面板没能加载，刷新页面后再试'); return; }
    if (!inTime) fresh.then(() => rebuildOrPatch());
    if (which === 'focus') which = 'brake';
    if (which && TAB_IDS.includes(which)) tab = which;
    if (!panel) body.build();
    const wasOpen = open;
    open = true;
    if (!wasOpen) { panel.style.visibility = 'hidden'; positionPanel(); }
    body.render();
    // Final placement, before the first paint. Under the capsule the top is fixed; above the floating button the
    // room for the tallest tab is measured so a tab switch never moves the top.
    if (!wasOpen && !slot) { panel.style.top = ''; panel.style.bottom = `${panelBottomGap}px`; panel.style.maxHeight = ''; positionPanel(body.measureTallest()); }
    panel.style.visibility = '';
    // Grow out of the corner it is anchored to: no slide, so it never looks like it jumps into place.
    if (!wasOpen) { panel.style.transformOrigin = slot ? 'top right' : 'bottom right'; ui.animate(panel, [{opacity: 0, transform: 'scale(.96)', filter: 'blur(6px)'}, {opacity: 1, transform: 'none', filter: 'none'}], {duration: 340, easing: 'linear(0,.065,.213,.388,.558,.705,.821,.907,.965,1.002,1.022,1.03,1.031,1.028,1.023,1.018,1.012,1.008,1.005,1.002,1)'}); }
    panel.focus({preventScroll: true}); // Focus the dialog itself; Tab then walks into the controls.
    renderEntry();
    syncPoll();
    dismissTip();
  }
  function close() {
    if (!panel || !open) return;
    open = false;
    const p = panel; panel = null; body?.reset();
    ui.fadeOut(p, 150, [{opacity: 1, transform: 'none', filter: 'none'}, {opacity: 0, transform: 'scale(.98)', filter: 'blur(3px)'}]);
    renderEntry();
    const target = returnFocus?.isConnected && returnFocus !== document.body ? returnFocus : slot?.entry || fab;
    target?.focus({preventScroll: true});
    returnFocus = null;
  }
  function toggle(which) { if (open && (!which || which === tab)) close(); else openPanel(which || tab); }

  // One-time hint next to the entry for new users.
  let tip = null, tipTimer = 0, tipPending = false;
  /* J-12: on a 场记 video page the hint waits for the page to settle (the rail shown, then TIP_SETTLE of nothing
   * arriving) and for the layout note to be gone: two cards at once, or one landing with the page, read as noise. */
  const TIP_SETTLE = 2400;
  let tipWaits = 0, tipCalmAt = 0;
  function tipBusy() {
    const h = document.documentElement;
    if (!/(?:^|\s)watch(?:\s|$)/.test(h.getAttribute('data-btr-slate') || '')) return false;
    if (!h.hasAttribute('data-btr-sl-railshown') || h.hasAttribute('data-btr-studio-intro')) { tipCalmAt = 0; return true; }
    if (!tipCalmAt) tipCalmAt = performance.now();
    return performance.now() - tipCalmAt < TIP_SETTLE;
  }
  function showTip() {
    tipTimer = 0;
    if ((!fab && !slot) || tip || open) return;
    // Round 5: never on a 场记 video page (the layout note is that page's one note, and the capsule leaves in 网页全屏);
    // the note waits for the next homepage or other page.
    if (/(?:^|\s)watch(?:\s|$)/.test(document.documentElement.getAttribute('data-btr-slate') || '')) return;
    if (tipBusy()) { if (++tipWaits < 120) tipTimer = setTimeout(showTip, 500); return; }
    tip = el('div', 'tip'); tip.setAttribute('role', 'status');
    tip.append(el('b', null, '常用开关都在这里'), el('p', null, slot ? '观看额度、首页、净化、播放和加速，点开就能改。' : '观看额度、首页、净化、播放和加速，点开就能改。按钮可以上下拖动。'));
    tip.append(btn('知道了', null, dismissTip));
    if (slot) {
      const p = underSlot(240);
      tip.style.top = `${p.top}px`; tip.style.right = `${p.right}px`;
      root().append(tip);
      ui.animate(tip, [{opacity: 0}, {opacity: 1}], {duration: MOTION.slow});
      return;
    }
    const a = anchor();
    tip.style.bottom = `${a.bottom + 2}px`; tip.style.right = `${a.right + a.size + 14}px`;
    root().append(tip);
    ui.animate(tip, [{opacity: 0}, {opacity: 1}], {duration: MOTION.slow});
  }
  function dismissTip() {
    if (!tip) return;
    const t = tip; tip = null;
    tipPending = false;
    ui.fadeOut(t, MOTION.mid, [{opacity: 1}, {opacity: 0}]);
    chrome.storage.local.set({flowQuickTipSeen: true}).catch(() => {});
  }
  function dropTip() { clearTimeout(tipTimer); tipTimer = 0; tip?.remove(); tip = null; }

  // Typing in B 站's search box, comments or danmaku must never be hijacked by the shortcut.
  function editable(e) {
    const t = e.composedPath()[0];
    return !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
  }
  // Alt+T toggles. Listened for on window (earliest), document and inside our shadow root, so it works
  // whatever has focus (the panel itself, the player) and even if a page handler stops the event later.
  // The shortcut is also a browser command (manifest `commands`, default Alt+T, rebindable on the browser's
  // shortcuts page); the service worker forwards it as 'flow-quick-toggle'. The page listener stays as the
  // fallback for when the browser did not bind the key (another extension had it first), and steps aside
  // once the command is bound to a different key. One press must toggle once, whichever path sees it.
  const seenKeys = new WeakSet();
  let boundKey = null; // What the browser reports for the command: 'Alt+T', another key, '' (unbound) or null (unknown).
  // Chrome reports the binding as 'Alt+T' on Windows / Linux and as '⌥T' on macOS.
  const pageKey = () => !boundKey || /^(?:alt\+|option\+|⌥)t$/i.test(boundKey.replace(/\s/g, ''));
  const keyName = () => boundKey || 'Alt+T';
  async function readBoundKey() {
    try { const r = await chrome.runtime.sendMessage({type: 'flow-shortcut'}); if (typeof r?.shortcut === 'string' && r.shortcut !== boundKey) { boundKey = r.shortcut; renderEntry(); } } catch (_) {}
  }
  const lastToggle = {key: -1e9, command: -1e9};
  function hotkey(source) {
    const now = performance.now();
    lastToggle[source] = now;
    if (now - lastToggle[source === 'key' ? 'command' : 'key'] < 400) return; // The other path already handled this press.
    if (opening) cancelOpen = true; else toggle();
  }
  function onKey(e) {
    if (seenKeys.has(e)) return; seenKeys.add(e);
    if (pageKey() && e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 't' || e.key === 'T' || e.code === 'KeyT')) {
      const inPanel = host && e.composedPath().includes(host);
      if (editable(e) && !inPanel) return;
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      hotkey('key');
    } else if (e.key === 'Escape' && open) { e.stopPropagation(); close(); }
    else if (e.key === 'Tab' && open && panel && e.composedPath().includes(host)) {
      // Keep keyboard focus inside the panel while it is open.
      const items = [...panel.querySelectorAll('button,input,[tabindex="0"]')].filter(n => !n.disabled && !n.closest('[inert]') && n.offsetParent !== null && n.tabIndex >= 0);
      if (!items.length) return;
      const i = items.indexOf(shadow.activeElement);
      const to = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === -1 || i === items.length - 1 ? 0 : i + 1);
      e.preventDefault(); items[to].focus();
    }
  }
  addEventListener('keydown', onKey, true);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', e => { const path = e.composedPath(); if (open && host && !path.includes(host) && !(slot && path.includes(slot.host))) close(); }, true);
  addEventListener('resize', () => { placeFab(); if (open) positionPanel(); }, {passive: true});
  // The native dock appears lazily (e.g. after the first scroll). Look for it on scroll frames only until it
  // has been found (or 60 frames have gone by without one: video pages have none); after that the button is
  // re-placed once per scroll, when it ends, which still catches the dock growing a 回顶部 button.
  let dockFrame = 0;
    const followsDock = () => !!fab && posY == null && !open;
  addEventListener('scroll', () => {
    if (dockFrame) return;
    if (open) dockFrame = requestAnimationFrame(() => { dockFrame = 0; if (open) keepClearOfHeader(); });
    else if (followsDock() && !dockSeen && dockLooks < 60) dockFrame = requestAnimationFrame(() => { dockFrame = 0; dockLooks++; if (followsDock()) placeFab(); });
  }, {passive: true});
  addEventListener('scrollend', () => { if (followsDock()) placeFab(); }, {passive: true});
  document.addEventListener('fullscreenchange', () => { if (open) positionPanel(); });
  // The studio layout moves the capsule's left edge with the page padding: the slot follows.
  addEventListener('btr-studio-change', () => { if (slot && open) requestAnimationFrame(positionPanel); });
  // 场记 can be switched on or off while the page is open: the entry changes look and place with it.
  ui.onSlate(() => { if (!started) return; renderEntry(); placeFab(); if (open) positionPanel(); });
  addEventListener('btr-watch-layout', () => {
    if (!started) return;
    const before = fab;
    renderEntry();
    if (open && before !== fab) positionPanel();
  });
  // The shortcut may have been changed on the browser's page while this tab was in the background.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) readBoundKey(); });
  // Back from the back/forward cache, or a prerender shown: the ring (and an open 额度 tab) shows the usage of the
  // moment the page was left or prerendered, and the 30 s poll may be most of a period away. Ask once, now (only with
  // the quota on, as the poll does). lifecycle.js owns both events on every top B 站 page.
  const usageAgain = () => {
    if (!started || !s.focusEnabled) return;
    refreshUsage().then(() => { renderEntry(); if (open && tab === 'brake') rebuildOrPatch(); });
  };
  if (globalThis.__BTR_LIFECYCLE__?.onShown) globalThis.__BTR_LIFECYCLE__.onShown(usageAgain);
  else addEventListener('pageshow', e => { if (e.persisted) usageAgain(); });

  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (m?.type === 'flow-quick-open') openPanel(m.tab || tab);
    else if (m?.type === 'flow-quick-toggle') hotkey('command');
    // The popup asks this on pages that report no live state (live rooms, the mobile site, space…).
    else if (m?.type === 'flow-quick-ping') reply({ok: true, host: location.hostname});
    return false;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.focusLock) { refreshLock().then(() => rebuildOrPatch()); return; }
    if (area !== 'sync') return;
    // A block list changed, possibly one part of a split one: read the lists whole again.
    if (filt.load && filt.touches?.(changes) && Object.keys(changes).some(k => !(k in DEFAULTS) || filt.LIST_KEYS?.includes(k))) {
      filt.load(chrome.storage.sync).then(v => { Object.assign(s, v); rebuildOrPatch(); }, () => {});
    }
    if (!Object.keys(changes).some(k => k in DEFAULTS)) return;
    for (const k of Object.keys(DEFAULTS)) if (changes[k]) s[k] = changes[k].newValue;
    s = norm(s);
    if (panel) {
      body?.refreshFoot();
      rebuildOrPatch(); // Patch immediately, so switches never snap back and forth.
      if (Object.keys(changes).some(k => FOCUS_KEYS.has(k))) refreshUsage().then(() => rebuildOrPatch());
    }
    renderEntry();
    syncPoll();
  });

  async function start() {
    try {
      const [sync, local, rules] = await Promise.all([chrome.storage.sync.get(DEFAULTS), chrome.storage.local.get(['flowQuickY', 'flowQuickTab', 'flowQuickTipSeen']),
        filt.load ? filt.load(chrome.storage.sync).catch(() => null) : null]);
      s = {...norm(sync), ...rules};
      if (Number.isFinite(local.flowQuickY)) posY = local.flowQuickY;
      tab = isHome() ? 'home' : isPlayer() ? 'play' : TAB_IDS.includes(local.flowQuickTab) ? local.flowQuickTab : 'brake';
      await refreshUsage();
      tipPending = !local.flowQuickTipSeen;
      started = true;
      renderEntry();
      readBoundKey();
    } catch (_) {}
    syncPoll();
  }
  // The ring and an open 额度 tab follow the usage every 30 s, only while the quota is on and something shows it.
  let poll = 0;
  function syncPoll() {
    const want = started && s.focusEnabled && (s.quickFab || open);
    if (want && !poll) poll = setInterval(() => { if (!document.hidden) refreshUsage().then(() => { renderEntry(); if (open && tab === 'brake') rebuildOrPatch(); }); }, 30000);
    else if (!want && poll) { clearInterval(poll); poll = 0; }
  }

  // What the body sees of the shell. State goes through accessors so the body always reads the current value.
  const Q = {
    chrome, ui, home, focus, filt, clean, sbc, scene, VERSION, FOCUS_KEYS, el, btn, toast, close, refreshLock,
    isHome, isOverseasHome, isPlayer, capsuleKind, keyName, root,
    get s() { return s; }, get usage() { return usage; }, get shadow() { return shadow; },
    get lock() { return lock; }, set lock(v) { lock = v; },
    get tab() { return tab; }, set tab(v) { tab = v; },
    get panel() { return panel; }, set panel(v) { panel = v; }
  };

  globalThis.__BTR_QUICK__ = {open: which => openPanel(which), close, toggle};
  // Nothing runs in a prerendered page until it is shown (contract C3): no messages to the service worker, no timer.
  ui.whenActive(() => { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once: true}); else start(); });
})();
