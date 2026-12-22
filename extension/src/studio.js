/* Video-page layout: the player on one side at the largest size the window allows, one column beside it for
 * the workbench, danmaku list, episodes and related videos. Only CSS on B 站's own nodes (sizes, order,
 * display), never moving them, so Vue keeps owning its DOM. B 站's 宽屏 keeps the layout: the player then spans both
 * columns and they follow under it at their usual widths (html[data-btr-studio-wide]); 网页全屏 and full screen hand
 * the page back to B 站. The first visit shows a short note; the layout editor lets people hide blocks, reorder the
 * column, drag its width and pick the video's side. */
(function () {
  'use strict';
  const ui = globalThis.__BTR_UI__, core = globalThis.__BTR_STUDIO_CORE__;
  if (!ui || !core || window.top !== window || globalThis.__BTR_STUDIO__) return;

  const html = document.documentElement;
  const CONTAINER = '.video-container-v1', LEFT = '.left-container', RIGHT = '.right-container';
  const RELATED = 'cleanVideoRelated';
  // The player's data-screen values that take it over the whole page; 'wide' / 'widescreen' (宽屏) are laid out here.
  // 'mini' is the player docked in a corner while the page is scrolled: the page under it keeps the screen it had (B 站
  // gives that screen back when the reader scrolls up), so 宽屏 holds its sizes all the way down.
  const SCREENS = ['web', 'full', 'fullscreen'], WIDE = ['wide', 'widescreen'], DOCKED = 'mini';
  const ATTRS = ['data-btr-studio', 'data-btr-studio-title', 'data-btr-studio-hide', 'data-btr-studio-ghost', 'data-btr-studio-edit', 'data-btr-studio-wide'];
  const VARS = ['pad', 'pad-r', 'gap', 'top', 'stick', 'player', 'height', 'rail', 'full', 'full-height', 'lead'];
  let s = core.settings(), related = false, ready = false;
  // The viewer's own word on the layout (null: none yet) and the 场记 switch it follows without one (studio-core.js).
  let chosen = null, slateOn = true;
  function take(patch) {
    if ('studioEnabled' in patch) chosen = patch.studioEnabled ?? null;
    s = core.settings({...s, ...patch, studioEnabled: chosen, slateEnabled: slateOn});
  }
  let active = false, geo = null, stick = 0, editing = false, frame = 0, sheet = null, orderSheet = null;
  let player = null, container = null, uiHost = null, refs = null, loop = 0, drag = null, lastScreen = '';
  // The last pass written, with the window size it was made for; and that pass kept while the player covers the page.
  let laid = null, parked = null;
  const BORN_SETTLED = globalThis.__BTR_BORN_TICKET__ === true;

  /* ---------- page CSS (inert until <html data-btr-studio>) ---------- */
  const on = 'html[data-btr-studio]';
  const INNER = `${RIGHT} .right-container-inner`;
  const railSel = core.MODULES.filter(m => m.zone === 'rail').map(m => m.sel).join(',');
  const scope = m => (m.zone === 'rail' ? RIGHT : LEFT);
  // Under 场记 the rail starts with 脉络 (slate-boot.js decides its height, --btr-sl-outline-h, the 24px above the strip
  // included) and the 41px tab strip (slate-watch.css). The editor lays the rail's blocks out one under the other, so
  // that top is kept as room and drawn as a stand-in (editTop): the editor shows the rail as the page has it.
  const STRIP_H = 41;
  const PAGE_CSS = `
${on} ${CONTAINER}{display:flex!important;flex-direction:row!important;align-items:flex-start!important;justify-content:flex-start!important;
  gap:0!important;width:auto!important;max-width:none!important;min-width:0!important;margin:0!important;padding:0 var(--btr-st-pad-r) 0 var(--btr-st-pad)!important;box-sizing:border-box!important}
html[data-btr-studio=right] ${CONTAINER}{flex-direction:row-reverse!important;padding:0 var(--btr-st-pad-r) 0 var(--btr-st-pad)!important}
${on} ${CONTAINER}>*{order:9}
${on} ${CONTAINER}>${LEFT}{order:1;flex:none!important;width:var(--btr-st-player)!important;position:relative!important;top:auto!important;margin:0!important}
html[data-btr-studio=left] ${CONTAINER}>${LEFT}{margin-right:var(--btr-st-gap)!important}
html[data-btr-studio=right] ${CONTAINER}>${LEFT}{margin-left:var(--btr-st-gap)!important}
${on} #bilibili-player{width:var(--btr-st-player)!important;height:var(--btr-st-height)!important;position:static!important}
${on} #playerWrap{height:var(--btr-st-height)!important}
${on} ${CONTAINER}>${RIGHT}{order:3;flex:none!important;width:var(--btr-st-rail)!important;margin:0!important;padding:0!important;
  position:sticky!important;top:var(--btr-st-stick)!important;height:calc(100vh - var(--btr-st-stick))!important;max-height:none!important;
  overflow:hidden auto!important;scrollbar-width:thin;scrollbar-color:transparent transparent;align-self:flex-start!important;box-sizing:border-box!important}
${on} ${CONTAINER}>${RIGHT}:hover{scrollbar-color:rgba(128,128,128,.38) transparent}
/* 宽屏: after the rules above it overrides (same specificity, so the later one wins). */
html[data-btr-studio-wide] #bilibili-player{width:var(--btr-st-full)!important;height:var(--btr-st-full-height)!important}
html[data-btr-studio-wide] #playerWrap{height:var(--btr-st-full-height)!important}
html[data-btr-studio-wide=right] #bilibili-player{margin-left:calc(var(--btr-st-player) - var(--btr-st-full))!important}
html[data-btr-studio-wide] ${CONTAINER}>${RIGHT}{margin-top:calc(var(--btr-st-lead,0px) + var(--btr-st-full-height) + 16px)!important}
${on} ${INNER}{position:static!important;top:auto!important;width:auto!important;display:flex!important;flex-direction:column!important;padding:0 2px 40px!important;box-sizing:border-box!important}
${on} ${INNER} :is(.video-pod-above-modules,.video-pod-above-modules__inner,.rcmd-tab){display:contents!important}
${on} :where(${INNER}>*,${INNER}>:is(.video-pod-above-modules,.rcmd-tab)>*,${INNER}>.video-pod-above-modules>.video-pod-above-modules__inner>*){order:40}
${on} ${RIGHT} :is(${railSel}){margin:0 0 16px!important;width:auto!important;max-width:none!important}
${on} ${RIGHT} :is(.recommend-list-v1,.recommend-list-pr)>:first-child{margin-top:0!important}
html[data-btr-studio-edit] ${RIGHT} :is(${railSel}),html[data-btr-studio-edit] #btr-video-workspace{margin-bottom:24px!important}
html[data-btr-studio-edit] ${INNER}{padding-top:18px!important}
html[data-btr-slate~=watch][data-btr-studio-edit] ${INNER}{padding-top:calc(18px + var(--btr-sl-outline-h,0px) + ${STRIP_H + 24}px)!important}
${on} ${RIGHT} #danmukuBox.overseas-hidden{margin:0!important}
${on} ${LEFT} .video-info-container{box-sizing:border-box}
html[data-btr-studio-title=compact] ${LEFT} .video-info-container{display:flex!important;align-items:baseline!important;gap:6px 16px!important;height:auto!important;min-height:0!important;padding:14px 0 12px!important}
html[data-btr-studio-title=compact] ${LEFT} .video-info-title{flex:0 1 auto!important;min-width:0!important;height:auto!important;margin:0!important;padding:0!important}
html[data-btr-studio-title=compact] ${LEFT} .video-info-title-inner{display:block!important;min-width:0!important;max-height:none!important}
html[data-btr-studio-title=compact] ${LEFT} h1.video-title{font-size:18px!important;line-height:26px!important;font-weight:500!important;margin:0!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;max-width:100%!important;text-indent:0!important}
html[data-btr-studio-title=compact] ${LEFT} .video-info-title .show-more{display:none!important}
html[data-btr-studio-title=compact] ${LEFT} .video-info-meta{flex:none!important;margin:0!important;height:auto!important}
html[data-btr-studio-title=hidden] ${LEFT} .video-info-container{display:none!important}
html[data-btr-studio-title=hidden] ${LEFT}{padding-top:16px!important}
html[data-btr-studio-edit][data-btr-studio-title=hidden] ${LEFT}{padding-top:0!important}
html[data-btr-studio-edit][data-btr-studio-title=hidden] ${LEFT} .video-info-container{display:block!important;height:16px!important;min-height:0!important;padding:0!important;overflow:hidden!important}
${core.HIDEABLE.map(id => `html[data-btr-studio-hide~="${id}"] ${scope(core.BY_ID[id])} ${core.BY_ID[id].sel}{display:none!important}`).join('\n')}
${core.MODULES.filter(m => !m.fixed).map(m => `html[data-btr-studio-ghost~="${m.id}"] ${scope(m)} ${m.sel}{opacity:.38!important;filter:grayscale(1)!important}`).join('\n')}
html[data-btr-studio-edit]:not([data-btr-scene-video]) ${RIGHT} ${core.BY_ID.related.sel}{display:block!important}
`;

  const orderCss = () => s.studioOrder.map((id, i) => `${on} ${RIGHT} ${core.BY_ID[id].sel}{order:${(i + 1) * 2}!important}`).join('\n');

  function ensureSheets() {
    const parent = document.head || html;
    if (!sheet) { sheet = document.createElement('style'); sheet.id = 'btr-studio-style'; sheet.textContent = PAGE_CSS; }
    if (!orderSheet) { orderSheet = document.createElement('style'); orderSheet.id = 'btr-studio-order'; }
    const text = orderCss();
    if (orderSheet.textContent !== text) orderSheet.textContent = text;
    if (sheet.parentNode !== parent) parent.append(sheet);
    if (orderSheet.parentNode !== parent) parent.append(orderSheet);
  }

  /* ---------- deciding and sizing ---------- */
  const isVideo = () => /\/video\/(BV|av)/i.test(location.pathname);
  /** The 场记 video page (slate-boot.js, <html data-btr-slate~=watch>): its own rail top and no floating stack. */
  const slateWatch = () => (html.getAttribute('data-btr-slate') || '').split(/\s+/).includes('watch');
  /** The player's screen as the page is laid out for it: the last one before it docked as the mini player. */
  function screen() {
    const scr = player?.dataset.screen || '';
    if (scr !== DOCKED) lastScreen = scr;
    return lastScreen;
  }
  const isWide = () => WIDE.includes(screen());
  function immersive() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement || document.body?.classList.contains('player-fullscreen-fix') ||
      SCREENS.includes(screen()));
  }
  /** Where the columns start on the page, i.e. the height B 站 reserves for its header. */
  const columnsTop = box => Math.max(0, Math.round(box.getBoundingClientRect().top + scrollY));
  function headerBottom() {
    const bar = document.querySelector('.bili-header__bar');
    if (!bar) return 0;
    const pos = getComputedStyle(bar).position;
    return pos === 'fixed' || pos === 'sticky' ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : 0;
  }
  function blackGap() {
    try { const m = JSON.parse(localStorage.getItem('bpx_player_profile'))?.media; return m?.hideBlackGap != null && !m.hideBlackGap; } catch (_) { return false; }
  }
  // The title block settles after fonts load and B 站 folds long titles, so watch its height.
  const titleWatch = new ResizeObserver(() => schedule());
  let watchedTitle = null;
  function titleHeight(box) {
    const info = box.querySelector(`:scope > ${LEFT} .video-info-container`);
    if (info !== watchedTitle) { titleWatch.disconnect(); if (info) titleWatch.observe(info); watchedTitle = info; }
    if (s.studioTitle === 'hidden') return 16;
    return core.titleRoom(info);
  }

  function setAttr(name, value) {
    if (value == null || value === false) { if (html.hasAttribute(name)) html.removeAttribute(name); }
    else if (html.getAttribute(name) !== String(value)) html.setAttribute(name, value);
  }
  /* The layout's sizes, {name: px}. Those that changed go in as one style attribute, built on a detached declaration
   * from <html>'s own inline style (B 站's properties and the other scripts' stay as they are): one change for the page
   * to see instead of one per size (C10). */
  let scratch = null;
  function setVars(sizes) {
    const moved = Object.entries(sizes).map(([k, px]) => [`--btr-st-${k}`, `${px}px`]).filter(([k, v]) => html.style.getPropertyValue(k) !== v);
    if (moved.length === 1) html.style.setProperty(...moved[0]);
    else if (moved.length > 1) {
      scratch ||= document.createElement('i').style;
      scratch.cssText = html.style.cssText;
      for (const [k, v] of moved) scratch.setProperty(k, v);
      html.setAttribute('style', scratch.cssText);
    }
  }

  function deactivate() {
    if (editing) setEditing(false);
    hideIntro();
    if (!active && !html.hasAttribute('data-btr-studio')) return;
    active = false; geo = null;
    for (const a of ATTRS) html.removeAttribute(a);
    for (const v of VARS) html.style.removeProperty(`--btr-st-${v}`);
    changed();
  }

  /* One pass: what the page is like now (read), then the attributes and sizes that follow from it (write). Both run in
   * the frame pass the video page's scripts share (studio-core.js, globalThis.__BTR_FRAME__): every script's reads come
   * before any of them writes, so the page is laid out once for all of them. */
  function read() {
    frame = 0;
    if (!chrome.runtime?.id) return {off: true};
    // Until the settings are known nothing is decided: slate-boot.js's first frame of the layout (and its byline) stays
    // as it is. Dropping it for the moment the settings take to come flips the whole page to B 站's own layout and back.
    if (!ready) return null;
    const box = isVideo() ? document.querySelector(CONTAINER) : null;
    if (box !== container) { container = box; watchStructure(); }
    const nextPlayer = document.querySelector('.bpx-player-container');
    if (nextPlayer !== player) { player = nextPlayer; lastScreen = ''; watchPlayer(); }
    const ok = s.studioEnabled && box && box.querySelector(`:scope > ${LEFT}`) &&
      box.querySelector(`:scope > ${RIGHT}`) && document.getElementById('playerWrap') && !immersive();
    if (!ok) return {off: true};
    // The title block is measured under the layout's own title attribute. slate-boot.js has set it before the first
    // frame; when it has not (the redesign is off), it is set here first and the block measured as it then is.
    if (html.getAttribute('data-btr-studio') !== s.studioSide || html.getAttribute('data-btr-studio-title') !== s.studioTitle) {
      ensureSheets();
      setAttr('data-btr-studio', s.studioSide);
      setAttr('data-btr-studio-title', s.studioTitle);
    }
    // B 站's back-to-top and mini-player buttons float 6px from the right edge (40px wide). They come and go
    // with scrolling, so keep their lane free whenever the page has them, or the layout would jump. Under 场记 the stack
    // is not drawn (slate-watch.css) and the page keeps the same margin on both sides: slate-boot.js's first frame of
    // the layout counts no lane either, so the columns it laid out are the ones kept here.
    const gutter = !slateWatch() && document.querySelector('.fixed-sidenav-storage') ? 58 : 0;
    const input = {vw: html.clientWidth, vh: innerHeight, top: columnsTop(box), title: titleHeight(box), rail: s.studioRail, blackGap: blackGap(), gutter};
    const g = core.geometry(input);
    if (!g) return {off: true};
    // 宽屏: what sits above the player in its column (B 站's title, which the redesign moves under it). The rail starts
    // under the player by that much more, and the picture leaves its room too, so the whole player stays in view. The
    // same window split with the title's room moved into `top` gives that picture and the very same columns. Worked out
    // in every pass, 宽屏 or not (two reads after the frame's layout): the switch itself is then written in the task B 站
    // switches in (screenWatch), with these sizes already on <html>.
    const wide = isWide();
    const left = box.querySelector(`:scope > ${LEFT}`), wrap = document.getElementById('playerWrap');
    // Slate puts the player first. Its idle transform is visual only and
    // must never feed back into the next layout as a taller title.
    const lead = slateWatch() ? 0 : Math.max(0, Math.round(wrap.getBoundingClientRect().top - left.getBoundingClientRect().top));
    if (lead) g.fullHeight = core.geometry({...input, top: input.top + lead, title: Math.max(0, input.title - lead)})?.fullHeight ?? g.fullHeight;
    // Until B 站's header bar has rendered (it becomes fixed later), stick under the space it reserves.
    return {g, stick: headerBottom() || (document.getElementById('biliMainHeader') ? g.top : 0), wide, lead};
  }
  function write(m) {
    if (!m) return;
    if (m.off) { deactivate(); return; }
    const {g} = m;
    ensureSheets();
    const was = active, before = geo && JSON.stringify(geo), wasWide = html.hasAttribute('data-btr-studio-wide');
    setAttr('data-btr-studio', s.studioSide);
    setAttr('data-btr-studio-title', s.studioTitle);
    setAttr('data-btr-studio-hide', !editing && s.studioHidden.length ? s.studioHidden.join(' ') : null);
    const ghost = editing ? [...s.studioHidden, ...(related ? ['related'] : []), ...(s.studioTitle === 'hidden' ? ['title'] : [])] : [];
    setAttr('data-btr-studio-ghost', ghost.length ? ghost.join(' ') : null);
    setAttr('data-btr-studio-edit', editing ? '' : null);
    // 宽屏: the player box takes both columns (geometry().full) at a 16:9 picture that still fits under the header,
    // and the rail starts under it (slate-watch.css aligns it with the title).
    setAttr('data-btr-studio-wide', m.wide ? s.studioSide : null);
    geo = g;
    active = true;
    stick = m.stick;
    laid = {m, w: innerWidth, h: innerHeight};
    setVars({pad: g.pad, 'pad-r': g.padRight, gap: g.gap, top: g.top, stick, player: g.player, height: g.height, rail: g.rail,
      full: g.full, 'full-height': g.fullHeight, lead: m.lead});
    if (!was || before !== JSON.stringify(geo) || wasWide !== !!m.wide) changed();
    if (!s.studioNoticeSeen && !editing) showIntro(); else placeIntro();
  }
  /** Now, in this task (the splitter's drag, which must follow the pointer at once). */
  function sync() { write(read()); }

  const FRAME = globalThis.__BTR_FRAME__;
  function schedule() {
    if (frame) return;
    frame = 1;
    if (FRAME) FRAME.request('studio', {read, write});
    else frame = requestAnimationFrame(sync);
  }
  function changed() { window.dispatchEvent(new CustomEvent('btr-studio-change')); paintEditor(); }

  /* B 站 widens the picture in the very task that sets data-screen=wide: 宽屏 on or off is written here, in that task, with
   * the sizes the last pass left on <html> (--btr-st-full, --btr-st-full-height), so the box grows in the same frame as
   * the picture instead of a frame pass later (a cropped, zoomed picture with its danmaku over the rail meanwhile). The
   * pass that follows checks everything else.
   * 网页全屏 and full screen are the same: the page is handed to B 站 in the task that enters them, and taken back in the
   * task that leaves them, from the sizes of the last pass (kept as `parked`) when the window is the size it was then.
   * Waiting for the next pass showed about four frames of B 站's own layout on the way out. Nothing is measured here. */
  function screenTurn() {
    if (!player?.isConnected) return;
    if (immersive()) {
      if (active) { parked = laid; deactivate(); }
    } else if (active && geo) {
      const wide = isWide();
      if (wide !== html.hasAttribute('data-btr-studio-wide')) { setAttr('data-btr-studio-wide', wide ? s.studioSide : null); changed(); }
    } else if (parked) {
      const p = parked;
      parked = null;
      if (ready && s.studioEnabled && container?.isConnected && p.w === innerWidth && p.h === innerHeight) write({...p.m, wide: isWide()});
    }
  }
  const screenWatch = new MutationObserver(() => { screenTurn(); schedule(); });
  function watchPlayer() {
    screenWatch.disconnect();
    if (player) screenWatch.observe(player, {attributes: true, attributeFilter: ['data-screen']});
    if (document.body) screenWatch.observe(document.body, {attributes: true, attributeFilter: ['class']});
  }
  // Until the columns exist, look for them anywhere; afterwards only watch the container and its parent,
  // so the danmaku and comment churn elsewhere on the page costs nothing.
  const structure = new MutationObserver(records => {
    for (const r of records) {
      if (container && (r.target === container || r.target === container.parentNode)) { schedule(); return; }
      for (const n of r.addedNodes) if (n.nodeType === 1 && (n.matches(CONTAINER) || n.querySelector?.(CONTAINER))) { schedule(); return; }
    }
  });
  function watchStructure() {
    structure.disconnect();
    if (!ready || !document.body) return;
    if (container?.parentNode) {
      structure.observe(container, {childList: true});
      structure.observe(container.parentNode, {childList: true});
    } else if (isVideo()) {
      structure.observe(document.body, {childList: true, subtree: true});
    }
  }

  /* ---------- saving ---------- */
  // Writes are batched; our own echoes from chrome.storage.onChanged are recognised and skipped,
  // so a late echo never pulls the splitter back while it is still being dragged. Every write still on its way is
  // kept per key, in order: four quick moves of a block write four orders, and the echo of the first must not be
  // taken for someone else's change while the other three are still coming (it put the block back, 2026-12). An
  // echo of ours also settles every older write of that key; a value that never echoes (storage already held it)
  // is forgotten after a few seconds.
  let pending = {}, writeTimer = 0;
  const written = new Map(), ECHO_MS = 4000;
  function flush() {
    clearTimeout(writeTimer); writeTimer = 0;
    const patch = pending; pending = {};
    if (!Object.keys(patch).length) return;
    const at = Date.now();
    for (const [k, v] of Object.entries(patch)) written.set(k, [...(written.get(k) || []), {v: JSON.stringify(v), at}]);
    chrome.storage.sync.set(patch).catch(() => ui.toast({text: '布局没能保存，刷新后会回到上一次的样子。', kind: 'warn', timeout: 5000, key: 'studio'}));
  }
  function save(patch, delay = 0) {
    take(patch);
    for (const k of Object.keys(patch)) pending[k] = s[k];
    schedule();
    paintEditor();
    if (!delay) flush();
    else { clearTimeout(writeTimer); writeTimer = setTimeout(flush, delay); }
  }
  function setRelated(hidden) {
    related = hidden;
    pending[RELATED] = hidden;
    flush();
    schedule(); paintEditor();
  }

  /* ---------- editor and first-visit note (one shadow host) ---------- */
  const ICONS = {
    grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
    eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12ZM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6Z',
    eyeOff: 'M3.5 3.5l17 17M10.2 5.7A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.4 16.4 0 0 1-2.9 3.7M6.7 6.9C4 8.6 2.5 12 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.8-1.4M10 10a2.8 2.8 0 0 0 4 4',
    layout: 'M4.5 5.5h15v13h-15zM14 5.5v13M16.5 9h1M16.5 12h1',
    reset: 'M4 12a8 8 0 1 0 2.4-5.7M4 4.5V9h4.5',
    plus: 'M12 6v12M6 12h12'
  };
  function icon(name, cls = 'icon') {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    for (const [k, v] of Object.entries({class: cls, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': name === 'grip' ? '2.6' : '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'})) svg.setAttribute(k, v);
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function btn(cls, text, action) {
    const b = el('button', cls, text);
    b.type = 'button';
    if (action) b.addEventListener('click', action);
    return b;
  }

  const UI_CSS = `
:host{all:initial}
${ui.scoped('.root')}
*{box-sizing:border-box}
.root{position:fixed;inset:0;z-index:2147482900;pointer-events:none;font:13px/1.45 var(--btr-font);color:var(--btr-text1);-webkit-font-smoothing:antialiased}
button{font:inherit;color:inherit;cursor:pointer;border:0;background:none;margin:0}
button:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--btr-brand);outline-offset:2px}
button:disabled{cursor:default;opacity:.45}
.icon{display:block;width:16px;height:16px;flex:none}

/* frames */
.layer{position:fixed;overflow:hidden;pointer-events:none}
.frame{position:absolute;border:1px solid color-mix(in srgb,var(--btr-brand) 62%,transparent);border-radius:9px;transition:opacity var(--btr-fast) ease}
.frame.off{border-style:dashed;border-color:var(--btr-line2)}
.frame.lifted{opacity:.35}
.chip{position:absolute;left:10px;display:flex;align-items:center;height:26px;padding:0 1px;border-radius:7px;pointer-events:auto;white-space:nowrap;
  background:var(--btr-bg);color:var(--btr-brand-text);box-shadow:0 0 0 1px color-mix(in srgb,var(--btr-brand) 70%,transparent),0 2px 8px rgba(0,0,0,.08);
  font-size:12px;font-weight:600}
.frame.main .chip{left:auto;right:10px}
.frame.off .chip{color:var(--btr-text2);box-shadow:0 0 0 1px var(--btr-line2),0 2px 8px rgba(0,0,0,.06)}
.chip .name{padding:0 6px 0 5px}
.chip .grip+.name{padding-left:1px}
.chip .state{font-weight:500;color:var(--btr-text3);padding-right:5px}
.chip button{display:grid;place-items:center;width:24px;height:24px;border-radius:6px;color:inherit}
.chip button:hover:not(:disabled){background:var(--btr-brand-soft)}
.frame.off .chip button:hover{background:var(--btr-soft)}
.chip button:focus-visible{outline-offset:-2px}
.chip .grip{cursor:grab;touch-action:none}
.chip .grip:active{cursor:grabbing}
.chip .grip .icon{width:14px;height:14px}
.ghost{position:fixed;z-index:3;pointer-events:none;border:1px solid var(--btr-brand);border-radius:9px;background:color-mix(in srgb,var(--btr-brand) 8%,var(--btr-bg));
  box-shadow:0 12px 32px rgba(0,0,0,.18);padding:10px}
.ghost .chip{position:static;display:inline-flex}
.drop{position:fixed;z-index:2;height:2px;border-radius:1px;background:var(--btr-brand);pointer-events:none}
.frame.top{border-style:dashed;border-color:var(--btr-line2)}
.frame.top .chip{color:var(--btr-text2);box-shadow:0 0 0 1px var(--btr-line2),0 2px 8px rgba(0,0,0,.06)}
.frame.top .ph{position:absolute;inset:16px 10px 8px;display:flex;flex-direction:column;gap:12px}
.frame.top .ph i{display:block;border-radius:12px;background:var(--btr-soft)}
.frame.top .ph i.rows{flex:1 1 0;min-height:0;border-radius:0;background:repeating-linear-gradient(var(--btr-soft) 0 12px,transparent 12px 32px)}
.frame.top .ph i.strip{flex:none;height:24px}

/* splitter */
.split{position:fixed;width:20px;margin-left:-10px;pointer-events:auto;cursor:col-resize;touch-action:none;display:grid;place-items:center}
.split::before{content:"";position:absolute;top:0;bottom:0;left:50%;border-left:1px solid var(--btr-line2);transition:border-color var(--btr-fast) ease}
.split .knob{position:relative;width:4px;height:40px;border-radius:2px;background:var(--btr-line2);transition:background var(--btr-fast) ease,height var(--btr-fast) ease}
.split:hover::before,.split.on::before,.split:focus-visible::before{border-left-color:var(--btr-brand)}
.split:hover .knob,.split.on .knob,.split:focus-visible .knob{background:var(--btr-brand);height:56px}
.split:focus-visible{outline:none}
.readout{position:fixed;z-index:4;transform:translate(-50%,-50%);padding:5px 9px;border-radius:7px;background:var(--btr-text1);color:var(--btr-bg);
  font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none}
.root.dark .readout{background:var(--btr-soft2);color:var(--btr-text1)}

/* dock */
.dock{position:fixed;left:50%;bottom:16px;outline:none;transform:translateX(-50%);pointer-events:auto;display:flex;flex-direction:column;gap:10px;
  width:max-content;max-width:calc(100vw - 32px);padding:12px 12px 10px 16px;border-radius:12px;background:var(--btr-bg);
  border:1px solid var(--btr-line);box-shadow:0 8px 24px rgba(0,0,0,.12)}
.dock-row{display:flex;align-items:center;flex-wrap:wrap;gap:10px 20px}
.dock h2{display:flex;align-items:center;gap:7px;margin:0 2px 0 0;font-size:14px;font-weight:650}
.dock h2 .icon{color:var(--btr-brand-text);width:18px;height:18px}
.field{display:flex;align-items:center;gap:8px;color:var(--btr-text2)}
.seg{display:inline-flex;padding:2px;border-radius:8px;background:var(--btr-soft)}
.seg button{height:28px;padding:0 11px;border-radius:6px;color:var(--btr-text2);font-weight:500}
.seg button:hover{color:var(--btr-text1)}
.seg button[aria-pressed=true]{background:var(--btr-bg);color:var(--btr-text1);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.12),0 0 0 .5px rgba(0,0,0,.05)}
.root.dark .seg button[aria-pressed=true]{background:var(--btr-soft2)}
.width{display:inline-flex;align-items:center;gap:2px;color:var(--btr-text1);font-variant-numeric:tabular-nums}
.width .muted{color:var(--btr-text3)}
.width button{display:grid;place-items:center;width:26px;height:26px;margin-left:2px;border-radius:6px;color:var(--btr-text2)}
.width button:hover{background:var(--btr-soft);color:var(--btr-text1)}
.width button[hidden]{display:none}
.actions{display:flex;align-items:center;gap:4px;margin-left:auto}
.ghost-btn{height:32px;padding:0 12px;border-radius:8px;color:var(--btr-text2)}
.ghost-btn:hover{background:var(--btr-soft);color:var(--btr-text1)}
.primary{height:32px;padding:0 18px;border-radius:8px;background:var(--btr-brand-fill);color:var(--btr-on-brand);font-weight:600}
.primary:hover{background:var(--btr-brand-fill-hover)}
.hidden-row{display:flex;align-items:center;flex-wrap:wrap;gap:6px;color:var(--btr-text3);font-size:12px}
.hidden-row[hidden]{display:none}
.hidden-row button{display:inline-flex;align-items:center;gap:3px;height:26px;padding:0 9px 0 6px;border-radius:7px;background:var(--btr-soft);color:var(--btr-text1);font-size:12px}
.hidden-row button:hover{background:var(--btr-brand-soft);color:var(--btr-brand-text)}
.hidden-row button .icon{width:14px;height:14px}
.tip{margin:0;color:var(--btr-text3);font-size:12px}
.tip kbd{font:inherit;padding:0 5px;border-radius:4px;background:var(--btr-soft);color:var(--btr-text2)}
.live{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}

/* first-visit note */
.intro{position:fixed;width:344px;pointer-events:auto;padding:14px 16px 14px;border-radius:12px;background:var(--btr-bg);
  border:1px solid var(--btr-line);box-shadow:0 8px 24px rgba(0,0,0,.12)}
.intro svg.map{display:block;width:100%;height:auto;margin:0 0 12px;border-radius:8px;background:var(--btr-bg2)}
.map .bar{fill:var(--btr-soft2)}
.map .v{fill:#2b2c31}.root.dark .map .v{fill:#3a3c43}
.map .play{fill:#fff}
.map .mine{fill:none;stroke:var(--btr-brand);stroke-width:1.2}
.intro h2{margin:0 0 4px;font-size:15px;font-weight:650}
.intro p{margin:0;color:var(--btr-text2);line-height:1.6}
.intro p.more{margin:4px 0 14px;color:var(--btr-text3);font-size:12px}
.intro .row{display:flex;align-items:center;gap:6px}
.intro .quiet{margin-left:auto;height:32px;padding:0 4px;color:var(--btr-text3);font-size:12px}
.intro .quiet:hover{color:var(--btr-text1)}
.root.dark :is(.dock,.intro){border-color:var(--btr-line2);box-shadow:0 8px 24px rgba(0,0,0,.45)}
@media (prefers-reduced-motion:reduce){.frame,.split .knob,.split::before{transition:none}}
`;

  function ensureUi() {
    if (uiHost) { if (!uiHost.isConnected) html.append(uiHost); return; }
    uiHost = document.createElement('btr-studio-ui');
    uiHost.dataset.btrFlowOwned = '';
    const root = el('div', 'root');
    // B 站 maps Space, Enter, arrows and Home to the player; keys used on our controls stay here.
    root.addEventListener('keydown', e => {
      const t = e.composedPath()[0];
      if (t instanceof HTMLButtonElement || t?.getAttribute?.('role') === 'separator') e.stopPropagation();
    });
    uiHost.attachShadow({mode: 'open'}).append(el('style', '', UI_CSS), root);
    html.append(uiHost);
    ui.onTheme(dark => root.classList.toggle('dark', dark));
    refs = {root, frames: new Map()};
  }

  /* first-visit note */
  function mapArt() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'map'); svg.setAttribute('viewBox', '0 0 312 100'); svg.setAttribute('aria-hidden', 'true');
    const left = s.studioSide === 'left';
    const vx = left ? 14 : 106, rx = left ? 214 : 14;
    // The rail as the page draws it, the block with the layout button outlined: under 场记 脉络, the tab strip, then
    // the tab's list; otherwise the UP card, the workbench card, the lists.
    const rail = slateWatch() ? [
      ['rect', {class: 'bar', x: rx, y: 12, width: 84, height: 22, rx: 4}],
      ['rect', {class: 'mine', x: rx + .6, y: 39.6, width: 82.8, height: 10.8, rx: 4}],
      ['rect', {class: 'bar', x: rx, y: 56, width: 84, height: 32, rx: 4}]
    ] : [
      ['rect', {class: 'bar', x: rx, y: 12, width: 84, height: 14, rx: 4}],
      ['rect', {class: 'mine', x: rx + .6, y: 31.6, width: 82.8, height: 14.8, rx: 4}],
      ['rect', {class: 'bar', x: rx, y: 52, width: 84, height: 12, rx: 4}],
      ['rect', {class: 'bar', x: rx, y: 70, width: 84, height: 18, rx: 4}]
    ];
    const shapes = [
      ['rect', {class: 'bar', x: vx, y: 12, width: 192, height: 7, rx: 3.5}],
      ['rect', {class: 'v', x: vx, y: 25, width: 192, height: 63, rx: 6}],
      ['path', {class: 'play', d: `M${vx + 90} 47v19l15-9.5z`}],
      ...rail
    ];
    for (const [tag, attrs] of shapes) {
      const n = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      svg.append(n);
    }
    return svg;
  }
  /* Placed in the shared frame pass like the layout itself (reads after the frame's layout, writes after every read):
   * measured in the middle of a task, the card would make the browser lay the whole page out there. It is drawn only
   * once placed, and comes in from there. */
  /* J-12: under 场记 the note waited only for the rail's fade to end, so it landed with the page still arriving (the
   * comments, the danmaku bar). It now waits INTRO_SETTLE more after the rail is shown, a beat of nothing moving. */
  const INTRO_SETTLE = 1600;
  let introSettled = false, introTimer = 0;
  function settleIntro() {
    if (introSettled || introTimer || !html.hasAttribute('data-btr-sl-railshown')) return;
    introTimer = setTimeout(() => { introTimer = 0; introSettled = true; placeIntro(); }, INTRO_SETTLE);
  }
  function placeIntro() {
    settleIntro();
    if (!refs?.intro || !geo) return;
    if (FRAME) FRAME.request('studio-intro', {read: readIntro, write: writeIntro});
    else requestAnimationFrame(() => writeIntro(readIntro()));
  }
  function readIntro() {
    const card = refs?.intro;
    if (!card || !geo) return null;
    const rail = container?.querySelector(`:scope > ${RIGHT}`)?.getBoundingClientRect();
    // The block that carries the layout button: the tab strip under 场记 (slate-watch.js), else the workbench card.
    const ws = document.getElementById(slateWatch() ? 'btr-sl-tabs' : 'btr-video-workspace')?.getBoundingClientRect();
    return {card, rail, ws, h: card.offsetHeight || 280, at: card.offsetWidth};
  }
  function writeIntro(m) {
    const card = m?.card;
    if (!card || card !== refs?.intro) return;
    const {rail, ws} = m;
    // Under 场记 the rail is held until it comes in as one (slate.css): the note comes with it, under the strip, rather
    // than at the bottom first and then moving up. Placed again when the rail is shown (the observer at the end).
    if (card.style.visibility === 'hidden' && slateWatch() && !introSettled) return;
    const width = Math.round(Math.min(360, Math.max(300, (rail?.width || 344) - 8)));
    card.style.width = `${width}px`;
    const x = rail ? (s.studioSide === 'left' ? rail.right - width - 4 : rail.left + 4) : innerWidth - width - 24;
    card.style.left = `${Math.round(x)}px`;
    // Under the block with the layout button; at the bottom if that would not fit.
    const below = ws?.height ? ws.bottom + 10 : -1;
    if (below > 0 && below + m.h < innerHeight - 16) { card.style.top = `${Math.round(below)}px`; card.style.bottom = ''; }
    else { card.style.top = ''; card.style.bottom = '24px'; }
    // Its height was read at its old width: once more at the new one.
    if (m.at !== width) placeIntro();
    if (card.style.visibility !== 'hidden') return;
    card.style.visibility = '';
    html.setAttribute('data-btr-studio-intro', '');
    // Arrives where it sits, opacity only (README: nothing moves), once the page has settled.
    ui.animate(card, [{opacity: 0}, {opacity: 1}], {duration: ui.MOTION.slow});
  }
  function showIntro() {
    if (!active) return;
    if (refs?.intro) { placeIntro(); return; }
    // Round 5 (logged-in pass 3): under 场记 the note is no card over the rail (it covered 选集's rows) but the page's
    // one calm notice at the bottom, shown once, gone on its own, never in 网页全屏 (slate-watch.css) or full screen.
    if (slateWatch()) {
      if (introToasted) return;
      introToasted = true;
      // Wait for a page that will stay (pass 6). On a first visit B 站 sets up the visitor and reloads the video page
      // twice, ~4-9s in each (/video/BV -> /video/BV/ -> /zh-Hans/video/BV/, the same with the extension off), and a
      // notice put up in either went with it unseen. The page that stays is born with the visitor's tickets
      // (bili_ticket in the cookie jar when it began, studio-core.js): that one shows the notice 2.5s after it began; a
      // browser that never gets them shows it after 12s.
      const wait = Math.max(0, (BORN_SETTLED ? 2500 : 12000) - performance.now());
      setTimeout(showNotice, wait);
      return;
    }
    ensureUi();
    const card = el('section', 'intro');
    card.setAttribute('role', 'region');
    card.setAttribute('aria-labelledby', 'btr-studio-intro-title');
    card.setAttribute('aria-describedby', 'btr-studio-intro-text');
    return introCard(card);
  }
  function showNotice() {
    if (!active || !slateWatch() || s.studioNoticeSeen) return;
    const immersive = !!document.fullscreenElement || html.hasAttribute('data-btr-sl-webscreen');
    if (immersive) return;
    ui.toast({title: '视频页换了个排法', text: '视频放到最大，选集和推荐收在旁边一栏。', timeout: 9000, key: 'studio-intro',
      actions: [{label: '调整布局', primary: true, fn: () => setEditing(true, false)}, {label: '用回原版', fn: optOut}]});
    // Remembered once it has been on screen for 3s, not when it is put up: on a first visit B 站 reloads the video
    // page about a second after the notice appears, and a notice saved as seen at once went with that page unseen
    // (logged-in pass 5). Pressing one of its buttons decides it as well (optOut / the editor save their own state).
    setTimeout(() => { if (!s.studioNoticeSeen) save({studioNoticeSeen: true}); }, 3000);
  }
  function introCard(card) {
    const h = el('h2', '', '视频页换了个排法');
    h.id = 'btr-studio-intro-title';
    const p = el('p', '', '视频放到最大，UP主、选集和推荐收在旁边一栏。');
    p.id = 'btr-studio-intro-text';
    const more = el('p', 'more', `哪块用不上可以藏起来，顺序和宽度也能拖。以后点${slateWatch() ? '侧栏标签右侧' : '工作台右上角'}的布局图标再调。`);
    const row = el('div', 'row');
    row.append(btn('primary', '调整布局', e => { dismissIntro(); setEditing(true, e.detail === 0); }),
      btn('ghost-btn', '知道了', () => dismissIntro()),
      btn('quiet', '用回原版', () => { dismissIntro(); optOut(); }));
    card.append(mapArt(), h, p, more, row);
    card.style.visibility = 'hidden';
    refs.root.append(card);
    refs.intro = card;
    placeIntro();
    addEventListener('keydown', introKey, true);
  }
  let introToasted = false;
  function introKey(e) {
    if (e.key === 'Escape' && refs?.intro && !editing) { dismissIntro(); }
  }
  function hideIntro() {
    removeEventListener('keydown', introKey, true);
    if (!refs?.intro) return;
    const card = refs.intro; refs.intro = null;
    html.removeAttribute('data-btr-studio-intro');
    ui.fadeOut(card, ui.MOTION.fast);
  }
  function dismissIntro() {
    hideIntro();
    if (!s.studioNoticeSeen) save({studioNoticeSeen: true});
  }
  function optOut() {
    if (editing) setEditing(false);
    save({studioEnabled: false});
    ui.toast({text: '已换回 B 站原版布局', timeout: 7000, key: 'studio',
      actions: [{label: '撤销', primary: true, fn: () => save({studioEnabled: true})}]});
  }

  /* editor */
  const railMods = () => s.studioOrder.map(id => core.BY_ID[id]);
  function target(m) {
    if (m.id === 'workspace') return document.getElementById('btr-video-workspace');
    return container?.querySelector(`:scope > ${scope(m)}`)?.querySelector(m.sel) || null;
  }
  const sceneHidesRelated = () => html.hasAttribute('data-btr-scene-video');
  function isHidden(m) {
    if (m.id === 'related') return related || sceneHidesRelated();
    if (m.id === 'title') return s.studioTitle === 'hidden';
    return s.studioHidden.includes(m.id);
  }
  function toggleHidden(m) {
    if (m.fixed || (m.id === 'related' && sceneHidesRelated())) return;
    if (m.id === 'related') setRelated(!related);
    else if (m.id === 'title') save({studioTitle: s.studioTitle === 'hidden' ? (refs.lastTitle || 'compact') : (refs.lastTitle = s.studioTitle, 'hidden')});
    else save({studioHidden: isHidden(m) ? s.studioHidden.filter(x => x !== m.id) : [...s.studioHidden, m.id]});
    announce(`${m.label}${isHidden(m) ? '已隐藏' : '已显示'}`);
  }
  function announce(text) { if (refs?.live) refs.live.textContent = text; }

  function makeFrame(m) {
    const f = el('div', `frame ${m.zone}`);
    const chip = el('div', 'chip');
    if (m.zone === 'rail') {
      const grip = btn('grip');
      grip.append(icon('grip'));
      grip.setAttribute('aria-label', `${m.label}，上下方向键调顺序`);
      grip.title = '拖动换位置';
      grip.addEventListener('pointerdown', e => startDrag(e, m, grip));
      grip.addEventListener('keydown', e => {
        const step = {ArrowUp: -1, ArrowDown: 1}[e.key];
        if (!step) return;
        e.preventDefault();
        const i = s.studioOrder.indexOf(m.id), to = Math.max(0, Math.min(s.studioOrder.length - 1, i + step));
        if (to === i) return;
        save({studioOrder: core.move(s.studioOrder, m.id, to)});
        announce(`${m.label}移到第 ${to + 1} 位，共 ${s.studioOrder.length} 位`);
      });
      chip.append(grip);
    }
    chip.append(el('span', 'name', m.label), el('span', 'state'));
    if (!m.fixed) {
      const eye = btn('eye', '', () => toggleHidden(m));
      eye.setAttribute('aria-label', `隐藏${m.label}`);
      chip.append(eye);
    } else {
      chip.title = '布局按钮在这一块上，所以它一直留着';
    }
    chip.addEventListener('focusin', () => {
      const node = target(m), r = node?.getBoundingClientRect();
      if (r && (r.top < stick || r.top > innerHeight - 60)) node.scrollIntoView({block: 'nearest', behavior: ui.reduced.matches ? 'auto' : 'smooth'});
    });
    f.append(chip);
    return f;
  }
  function paintFrame(m, f) {
    const off = isHidden(m), scene = m.id === 'related' && sceneHidesRelated();
    f.classList.toggle('off', off);
    const state = f.querySelector('.state');
    const text = scene ? '学习和美食模式下不显示' : off ? '已隐藏' : '';
    if (state.textContent !== text) state.textContent = text;
    state.hidden = !text;
    const eye = f.querySelector('.eye');
    if (!eye) return;
    const want = off ? 'eyeOff' : 'eye';
    if (eye.dataset.icon !== want) { eye.dataset.icon = want; eye.replaceChildren(icon(want)); }
    eye.setAttribute('aria-pressed', String(off));
    eye.disabled = scene;
    eye.title = scene ? '观看场景收起了推荐，换回日常模式才会显示' : off ? '点一下找回' : '点一下隐藏';
    if (m.id === 'related' && !scene) eye.title += '（和「净化」里的开关是同一个）';
  }

  function buildEditor() {
    ensureUi();
    const {root} = refs;
    const mainLayer = el('div', 'layer'), railLayer = el('div', 'layer');
    const split = el('div', 'split');
    split.setAttribute('role', 'separator');
    split.setAttribute('aria-orientation', 'vertical');
    split.setAttribute('aria-label', '侧栏宽度');
    split.setAttribute('aria-valuemin', String(core.LIMITS.railMin));
    split.setAttribute('aria-valuemax', String(core.LIMITS.railMax));
    split.title = '拖动调宽度，双击恢复自动';
    split.tabIndex = 0;
    split.append(el('span', 'knob'));
    wireSplit(split);

    const dock = el('section', 'dock');
    dock.setAttribute('role', 'dialog');
    dock.setAttribute('aria-label', '调整布局');
    const h = el('h2');
    h.append(icon('layout'), '调整布局');
    const side = el('div', 'seg'); side.setAttribute('role', 'group'); side.setAttribute('aria-label', '视频位置');
    for (const [v, label] of Object.entries(core.SIDES)) side.append(btn('', label, () => save({studioSide: v})));
    const title = el('div', 'seg'); title.setAttribute('role', 'group'); title.setAttribute('aria-label', '标题');
    for (const [v, label] of Object.entries(core.TITLES)) title.append(btn('', label, () => save({studioTitle: v})));
    const width = el('span', 'width');
    const widthText = el('span'), widthMuted = el('span', 'muted');
    const widthReset = btn('', '', () => { save({studioRail: 0}); announce('侧栏宽度恢复自动'); });
    widthReset.append(icon('reset'));
    widthReset.setAttribute('aria-label', '侧栏宽度恢复自动'); widthReset.title = '恢复自动';
    width.append(widthText, widthMuted, widthReset);
    const field = (label, ctl) => { const f = el('div', 'field'); f.append(el('span', '', label), ctl); return f; };
    const actions = el('div', 'actions');
    actions.append(btn('ghost-btn', '恢复默认', resetLayout), btn('ghost-btn', '用回原版', optOut), btn('primary', '完成', e => setEditing(false, e.detail === 0)));
    const row = el('div', 'dock-row');
    row.append(h, field('视频', side), field('标题', title), field('侧栏', width), actions);
    const hiddenRow = el('div', 'hidden-row');
    const tip = el('p', 'tip');
    const dots = el('span', '', '⠿'); dots.setAttribute('aria-hidden', 'true');
    tip.append('拖 ', dots, ' 调顺序，点眼睛藏起或找回，拖中间竖条调宽度。按 ', el('kbd', '', 'Esc'), ' 完成');
    const live = el('div', 'live'); live.setAttribute('aria-live', 'polite');
    dock.append(row, hiddenRow, tip, live);
    root.append(mainLayer, railLayer, split, dock);
    Object.assign(refs, {mainLayer, railLayer, split, dock, side, title, widthText, widthMuted, widthReset, hiddenRow, live});
    ui.animate(dock, [{opacity: 0, transform: 'translate(-50%, 10px)'}, {opacity: 1, transform: 'translate(-50%, 0)'}], {duration: ui.MOTION.mid});
  }

  function resetLayout() {
    const before = {studioSide: s.studioSide, studioTitle: s.studioTitle, studioRail: s.studioRail, studioHidden: s.studioHidden, studioOrder: s.studioOrder};
    save({studioSide: core.defaults.studioSide, studioTitle: core.defaults.studioTitle, studioRail: 0, studioHidden: [], studioOrder: [...core.RAIL]});
    announce('已恢复默认布局');
    ui.toast({text: '已恢复默认布局', timeout: 7000, key: 'studio', actions: [{label: '撤销', fn: () => save(before)}]});
  }

  function paintEditor() {
    if (!editing || !refs?.dock) return;
    for (const b of refs.side.children) b.setAttribute('aria-pressed', String(b.textContent === core.SIDES[s.studioSide]));
    for (const b of refs.title.children) b.setAttribute('aria-pressed', String(b.textContent === core.TITLES[s.studioTitle]));
    const px = geo?.rail ?? 0;
    refs.widthText.textContent = s.studioRail ? `${px} px` : '自动';
    refs.widthMuted.textContent = s.studioRail ? '' : ` · ${px} px`;
    refs.widthReset.hidden = !s.studioRail;
    refs.split.setAttribute('aria-valuenow', String(px));
    refs.split.setAttribute('aria-valuetext', s.studioRail ? `${px} 像素` : `自动，${px} 像素`);
    for (const m of core.MODULES) { const f = refs.frames.get(m.id); if (f) paintFrame(m, f); }
    // Hidden blocks are also listed here, so the ones that have nothing to draw on this page come back too.
    const hidden = core.MODULES.filter(m => !m.fixed && isHidden(m) && !(m.id === 'related' && sceneHidesRelated()));
    const key = hidden.map(m => m.id).join();
    if (refs.hiddenRow.dataset.key !== key) {
      refs.hiddenRow.dataset.key = key;
      refs.hiddenRow.replaceChildren(el('span', '', '已隐藏'), ...hidden.map(m => {
        const b = btn('', '', () => toggleHidden(m));
        b.append(icon('plus'), m.label);
        b.setAttribute('aria-label', `找回${m.label}`);
        return b;
      }));
    }
    refs.hiddenRow.hidden = !hidden.length;
  }

  function placeLayer(layer, rect) {
    const st = layer.style;
    st.left = `${rect.left}px`; st.top = `${rect.top}px`; st.width = `${Math.max(0, rect.width)}px`; st.height = `${Math.max(0, rect.height)}px`;
  }

  function tick() {
    loop = 0;
    if (!editing || !refs?.dock) return;
    const top = stick, vh = innerHeight, vw = html.clientWidth;
    const rail = container?.querySelector(`:scope > ${RIGHT}`)?.getBoundingClientRect();
    const left = container?.querySelector(`:scope > ${LEFT}`)?.getBoundingClientRect();
    placeLayer(refs.mainLayer, {left: 0, top, width: vw, height: vh - top});
    if (rail) placeLayer(refs.railLayer, {left: rail.left - 4, top: Math.max(top, rail.top), width: rail.width + 8, height: Math.min(vh, rail.bottom) - Math.max(top, rail.top)});
    const railBox = refs.railLayer.getBoundingClientRect();
    for (const m of core.MODULES) {
      const node = target(m);
      let f = refs.frames.get(m.id);
      const r = node?.isConnected ? node.getBoundingClientRect() : null;
      if (!r || r.width < 8 || r.height < 8) { if (f) f.hidden = true; continue; }
      if (!f) { f = makeFrame(m); refs.frames.set(m.id, f); paintFrame(m, f); }
      const layer = m.zone === 'rail' ? refs.railLayer : refs.mainLayer;
      if (f.parentNode !== layer) layer.append(f);
      f.hidden = false;
      const base = m.zone === 'rail' ? railBox : {left: 0, top};
      const fs = f.style;
      fs.left = `${r.left - base.left - 3}px`; fs.top = `${r.top - base.top - 3}px`;
      fs.width = `${r.width + 6}px`; fs.height = `${r.height + 6}px`;
      // The label sits on the top edge; while a long block scrolls past, it slides down to stay in view.
      const clipTop = (m.zone === 'rail' ? railBox.top : top) + 4;
      const lo = clipTop - (r.top - 3);
      const chipTop = Math.max(lo, Math.min(Math.max(-13, lo), r.height - 26));
      f.firstChild.style.top = `${chipTop}px`;
      f.classList.toggle('lifted', drag?.id === m.id);
    }
    // The dock belongs to the video column, so it stays over it.
    if (left) { const d = refs.dock.style; d.left = `${Math.round(left.left + left.width / 2)}px`; d.maxWidth = `${Math.round(left.width - 32)}px`; }
    if (left && rail && geo) {
      const x = s.studioSide === 'left' ? left.right + geo.gap / 2 : left.left - geo.gap / 2;
      const st = refs.split.style;
      st.left = `${Math.round(x)}px`;
      st.top = `${Math.max(top, left.top)}px`;
      st.height = `${Math.max(0, Math.min(vh, left.top + geo.height + 120) - Math.max(top, left.top))}px`;
    }
    editTop(railBox, top);
    if (drag?.edge) { const box = container?.querySelector(`:scope > ${RIGHT}`); if (box) box.scrollTop += drag.edge; }
    loop = requestAnimationFrame(tick);
  }

  /** 场记's rail top in the editor: 脉络 and the tab strip are not blocks to move or hide (the strip shows the blocks
   * below as its tabs), so they get a quiet frame with their shapes in the room the page keeps for them. */
  function editTop(railBox, top) {
    const inner = slateWatch() ? container?.querySelector(`:scope > ${INNER}`) : null;
    const r = inner?.isConnected ? inner.getBoundingClientRect() : null;
    const oh = parseFloat(html.style.getPropertyValue('--btr-sl-outline-h')) || 0;
    let f = refs.top;
    if (!r || r.width < 8) { if (f) f.hidden = true; return; }
    if (!f || f.dataset.rows !== String(oh > 0)) {
      f?.remove();
      f = refs.top = el('div', 'frame top');
      f.dataset.rows = String(oh > 0);
      const chip = el('div', 'chip');
      chip.title = '脉络和标签栏总在侧栏最上方，下面的块是标签里的内容';
      chip.append(el('span', 'name', '脉络和标签栏'), el('span', 'state', '固定在最上方'));
      const ph = el('div', 'ph');
      ph.setAttribute('aria-hidden', 'true');
      if (oh > 0) ph.append(el('i', 'rows'));
      ph.append(el('i', 'strip'));
      f.append(chip, ph);
    }
    if (f.parentNode !== refs.railLayer) refs.railLayer.append(f);
    f.hidden = false;
    // The room under the inner column's 18px edit padding (PAGE_CSS), drawn like the blocks' frames (3px out).
    const y = r.top + 18, h = oh + STRIP_H, fs = f.style;
    fs.left = `${r.left + 2 - railBox.left - 3}px`; fs.top = `${y - railBox.top - 3}px`;
    fs.width = `${r.width - 4 + 6}px`; fs.height = `${h + 6}px`;
    const lo = railBox.top + 4 - (y - 3);
    f.firstChild.style.top = `${Math.max(lo, Math.min(Math.max(-13, lo), h - 26))}px`;
  }

  function wireSplit(split) {
    let id = null, readout = null;
    const railFor = x => {
      const vw = html.clientWidth;
      // The column's outer edge stays where it is; the drag moves its inner edge.
      return Math.round(s.studioSide === 'left' ? vw - geo.padRight - x - geo.gap / 2 : x - geo.pad - geo.gap / 2);
    };
    const show = () => {
      if (!readout) { readout = el('div', 'readout'); refs.root.append(readout); }
      const r = split.getBoundingClientRect();
      readout.style.left = `${r.left + r.width / 2}px`;
      readout.style.top = `${Math.min(innerHeight - 40, r.top + r.height / 2 + 52)}px`;
      readout.textContent = `视频 ${geo?.player} · 侧栏 ${geo?.rail}`;
    };
    const set = (rail, delay) => {
      save({studioRail: Math.min(core.LIMITS.railMax, Math.max(core.LIMITS.railMin, rail))}, delay);
      sync();
    };
    split.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !geo) return;
      id = e.pointerId; split.setPointerCapture(id); split.classList.add('on'); e.preventDefault();
      show();
    });
    split.addEventListener('pointermove', e => {
      if (e.pointerId !== id) return;
      set(railFor(e.clientX), 400);
      show();
    });
    split.addEventListener('lostpointercapture', () => { id = null; split.classList.remove('on'); readout?.remove(); readout = null; flush(); });
    split.addEventListener('dblclick', () => { save({studioRail: 0}); announce('侧栏宽度恢复自动'); });
    split.addEventListener('keydown', e => {
      if (e.key === 'Home') { e.preventDefault(); save({studioRail: 0}); announce('侧栏宽度恢复自动'); return; }
      const d = {ArrowLeft: 1, ArrowRight: -1}[e.key];
      if (!d || !geo) return;
      e.preventDefault();
      set(geo.rail + d * (s.studioSide === 'left' ? 24 : -24), 400);
      announce(`侧栏 ${geo.rail} 像素`);
    });
  }

  function startDrag(e, m, grip) {
    if (e.button !== 0 || drag) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const ghost = el('div', 'ghost');
    const chip = el('div', 'chip');
    chip.append(icon('grip'), el('span', 'name', m.label));
    ghost.append(chip);
    const drop = el('div', 'drop');
    refs.root.append(ghost, drop);
    const r = target(m)?.getBoundingClientRect();
    const rail = refs.railLayer.getBoundingClientRect();
    drag = {id: m.id, pointer: e.pointerId, grip, ghost, drop, dy: e.clientY - (r?.top ?? e.clientY), height: Math.min(r?.height ?? 60, 96), index: -1, inside: true, edge: 0};
    Object.assign(ghost.style, {left: `${rail.left + 4}px`, width: `${rail.width - 8}px`, height: `${drag.height}px`});
    const move = ev => {
      if (ev.pointerId !== drag?.pointer) return;
      const box = refs.railLayer.getBoundingClientRect();
      drag.inside = ev.clientX >= box.left - 40 && ev.clientX <= box.right + 40;
      // Near the column's top or bottom edge, scroll it so long lists can be crossed.
      drag.edge = ev.clientY > box.bottom - 48 ? 14 : ev.clientY < box.top + 48 ? -14 : 0;
      ghost.style.top = `${Math.min(box.bottom - drag.height, Math.max(box.top, ev.clientY - Math.min(drag.dy, drag.height - 14)))}px`;
      // Each block counts by its first visible stretch, so a long list does not swallow the bottom drop zone.
      const others = railMods().filter(x => x.id !== m.id).map(x => ({m: x, r: target(x)?.getBoundingClientRect()}))
        .filter(x => x.r && x.r.height >= 8 && x.r.width >= 8);
      let k = others.findIndex(x => ev.clientY < x.r.top + Math.min(x.r.height / 2, 48));
      if (k < 0) k = others.length;
      drag.index = k; drag.others = others;
      drop.hidden = !drag.inside;
      const lineY = k === 0 ? (others[0]?.r.top ?? box.top) - 8 : k === others.length ? others[k - 1].r.bottom + 8 : (others[k - 1].r.bottom + others[k].r.top) / 2;
      Object.assign(drop.style, {left: `${box.left + 10}px`, width: `${box.width - 20}px`, top: `${Math.max(box.top + 2, Math.min(box.bottom - 4, lineY - 1))}px`});
    };
    const end = () => {
      const {index, others, inside, cancelled} = drag || {};
      cancelDrag();
      if (cancelled || !inside || index < 0 || !others) return;
      const anchor = others[index]?.m.id, list = s.studioOrder.filter(x => x !== m.id);
      const to = anchor ? list.indexOf(anchor) : others.length ? list.indexOf(others[others.length - 1].m.id) + 1 : list.length;
      const next = core.move(s.studioOrder, m.id, to);
      if (next.join() !== s.studioOrder.join()) { save({studioOrder: next}); announce(`${m.label}移到第 ${next.indexOf(m.id) + 1} 位，共 ${next.length} 位`); }
    };
    const cancel = () => { if (drag) drag.cancelled = true; };
    drag.off = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('lostpointercapture', end);
      grip.removeEventListener('pointercancel', cancel);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('lostpointercapture', end);
    grip.addEventListener('pointercancel', cancel);
    move(e);
  }

  /** Ends a drag without saving; also safe when the grip was already removed with the editor. */
  function cancelDrag() {
    if (!drag) return;
    const d = drag; drag = null;
    d.off?.();
    d.ghost.remove(); d.drop.remove();
    try { if (d.grip.hasPointerCapture(d.pointer)) d.grip.releasePointerCapture(d.pointer); } catch (_) { /* already released */ }
  }

  function onKey(e) {
    if (e.key !== 'Escape' || !editing) return;
    e.preventDefault(); e.stopPropagation();
    if (drag) { cancelDrag(); return; }
    setEditing(false, true);
  }

  function setEditing(next, viaKeyboard = false) {
    next = !!next && active;
    if (next === editing) return;
    editing = next;
    if (editing) {
      hideIntro();
      if (!s.studioNoticeSeen) save({studioNoticeSeen: true});
      buildEditor();
      refs.scrollBack = scrollY;
      sync();
      addEventListener('keydown', onKey, true);
      scrollTo({top: 0, behavior: ui.reduced.matches ? 'auto' : 'smooth'});
      loop = requestAnimationFrame(tick);
      // Keyboard users land on 完成; a mouse click puts focus on the dock itself, without a ring.
      refs.dock.tabIndex = -1;
      requestAnimationFrame(() => (viaKeyboard ? refs.dock?.querySelector('.primary') : refs.dock)?.focus({preventScroll: true}));
    } else {
      cancelAnimationFrame(loop); loop = 0;
      removeEventListener('keydown', onKey, true);
      cancelDrag();
      flush();
      const {dock, mainLayer, railLayer, split} = refs || {};
      if (dock) ui.fadeOut(dock, ui.MOTION.fast);
      for (const n of [mainLayer, railLayer, split]) n?.remove();
      refs?.root.querySelector('.readout')?.remove();
      if (refs) { refs.frames.clear(); refs.dock = refs.mainLayer = refs.railLayer = refs.split = refs.hiddenRow = refs.top = null; }
      if (refs?.scrollBack > 0) { scrollTo({top: refs.scrollBack, behavior: 'auto'}); refs.scrollBack = 0; }
      schedule();
      if (viaKeyboard) requestAnimationFrame(() => globalThis.__BTR_WATCH__?.focusLayoutTrigger?.());
    }
    changed();
  }

  globalThis.__BTR_STUDIO__ = Object.freeze({
    active: () => active,
    editing: () => editing,
    edit: (open = true, viaKeyboard = false) => { if (open && !active) return false; setEditing(open, viaKeyboard); return true; }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    const now = Date.now();
    const fresh = k => {
      if (!changes[k]) return false;
      const v = JSON.stringify(changes[k].newValue);
      const mine = (written.get(k) || []).filter(w => now - w.at < ECHO_MS), i = mine.findIndex(w => w.v === v);
      if (i >= 0) mine.splice(0, i + 1);
      if (mine.length) written.set(k, mine); else written.delete(k);
      // Ours, or older than a write of ours still on its way (which lands after it): not news either way.
      if (i >= 0 || mine.length) return false;
      return !(k in pending);
    };
    let hit = false;
    if (fresh(RELATED)) { related = changes[RELATED].newValue === true; hit = true; }
    if (changes.slateEnabled) { slateOn = changes.slateEnabled.newValue !== false; hit = true; }
    const patch = {};
    for (const k of core.KEYS) if (fresh(k)) { patch[k] = changes[k].newValue; hit = true; }
    if (!hit) return;
    take(patch);
    schedule(); paintEditor();
  });
  chrome.storage.sync.get({...core.defaults, studioEnabled: null, slateEnabled: true, [RELATED]: false}).then(v => {
    slateOn = v.slateEnabled !== false;
    take(v);
    related = v[RELATED] === true;
  }).catch(() => {}).finally(() => {
    ready = true;
    if (document.body) watchStructure();
    else document.addEventListener('DOMContentLoaded', watchStructure, {once: true});
    schedule();
  });
  addEventListener('resize', schedule, {passive: true});
  // The workbench mounts after the columns; the first-visit note sits under it.
  addEventListener('btr-watch-layout', placeIntro);
  addEventListener('pageshow', schedule);
  for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => { screenTurn(); schedule(); });
  if (window.navigation) navigation.addEventListener('currententrychange', () => { schedule(); watchStructure(); });
  else addEventListener('popstate', schedule);
  // Scene modes (学习 / 美食) hide related videos with their own attribute; the editor shows why. Under 场记 the
  // first-visit note waits for the rail to come in (writeIntro).
  new MutationObserver(records => {
    if (records.some(r => r.attributeName === 'data-btr-scene-video')) paintEditor();
    if (records.some(r => r.attributeName === 'data-btr-sl-railshown')) placeIntro();
  }).observe(html, {attributes: true, attributeFilter: ['data-btr-scene-video', 'data-btr-sl-railshown']});
})();
