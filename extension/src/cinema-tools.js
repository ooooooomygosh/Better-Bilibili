/* 观影工具 — isolated world, need('cinema') after load on video, list, medialist and bangumi pages (slate-entry.js).
 * One button in B 站's own control bar, next to 画中画, opens a small menu inside the player (so it also works in
 * web-fullscreen and fullscreen):
 *   截一帧        the current frame at the video's own resolution, as PNG: copy or save
 *   台词拼图      the first frame whole, then the subtitle band of each frame added after it, stacked into one PNG
 *                (a line shown by B 站's own CC overlay is drawn in, since it is not part of the picture)
 *   记下此刻      a moment per part (BV#p2, ep123) in chrome.storage.local, with a tick on the progress bar
 *   A-B 循环      set A, set B, loop until cleared (silent seeks: the HUD and the kernel know they were ours)
 *   弹幕小窗      Document Picture-in-Picture: the <video> itself moves into an always-on-top window and the public
 *                danmaku list is drawn over it on a canvas, timed by the video clock (pause, seek and speed just work);
 *                closing the window puts the <video> back where it was
 *   画面放大      pinch on the picture (or Ctrl + wheel) zooms the picture only, drag pans, double-click or Esc resets
 *   查看封面      the cover at full size: copy, save or open
 *   环境光        off / cover / picture: the existing slateLight and slateLiveLight settings (video pages)
 *   影院模式      bangumi pages: the player alone, centred on a dark veil (Esc or a click outside leaves)
 * Setting: chrome.storage.sync slateTools (default on), only while the 场记 look is on. Nothing is inserted before
 * the player has built its control bar, and nothing goes into B 站's Vue tree. */
(function (root) {
  'use strict';
  const core = root.__BTR_CINEMA_CORE__, ui = root.__BTR_UI__;
  if (!core || root.top !== root || root.__BTR_CINEMA__) return;
  const doc = root.document, html = doc.documentElement;
  const PLAYER = '.bpx-player-container', STORE = 'btrMoments', SEEN = 'btrToolsSeen', TOOLS_VERSION = 3;
  const isEpisode = () => /\/bangumi\/play\//.test(location.pathname);
  const prefs = {slateTools: true, slateLight: true, slateLiveLight: false};
  let on = false, video = null, key = '', moments = [], ab = core.abIdle(), abWait = null;
  let button = null, menu = null, menuOpen = false, marks = null, cover = null, pip = null, zoom = null, cinema = false;
  let tick = 0, toolsSeen = TOOLS_VERSION;
  // A dot on the button until the menu has been opened once since it last gained a tool (台词拼图: version 2).
  chrome.storage.local.get({[SEEN]: 0}).then(v => { toolsSeen = +v[SEEN] || 0; syncButton(); }).catch(() => {});

  /* ---------- styles: one constructed sheet, shared by every shadow root ----------
   * Motion from the shared tokens (slate.css --sl-*, inherited through the shadow hosts; ui-kit's springs where the
   * page has no slate.css): presses sink in --sl-dur-press and come back on the snappy spring, the menu grows from the
   * button on the soft spring and leaves faster (ui.motion.present, reversible), cards and the tray drop in on soft. */
  const M = ui?.motion?.CURVE || {}, SNAPPY = `var(--sl-spring-snappy,${M.snappy || 'ease-out'})`, SOFT = `var(--sl-spring-soft,${M.soft || 'ease-out'})`;
  const FADE = `var(--sl-ease-fade,${M.fade || 'ease-out'})`;
  const SHEET_CSS = `
:host{all:initial;font:500 13px/18px -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;color:#fff;-webkit-font-smoothing:antialiased}
*,*::before,*::after{box-sizing:border-box}
button{all:unset;box-sizing:border-box;cursor:pointer}
.btn{display:flex;align-items:center;justify-content:center;width:100%;height:100%;color:hsla(0,0%,100%,.9);
  transition:color var(--sl-dur-fade,200ms) ${FADE},transform var(--sl-dur-snappy,240ms) ${SNAPPY}}
.btn:active{transform:scale(.9);transition-duration:var(--sl-dur-press,90ms);transition-timing-function:ease-out}
.btn:hover,.btn[aria-expanded=true]{color:#fff}
.btn:focus-visible{outline:2px solid var(--sl-pink,#ff6699);outline-offset:2px;border-radius:4px}
.btn svg{width:22px;height:22px;fill:currentColor}
:host-context(.bpx-player-container:is([data-screen=full],[data-screen=web])) .btn{align-items:flex-start}
:host-context(.bpx-player-container:is([data-screen=full],[data-screen=web])) .btn svg{width:28px;height:28px;margin-top:1.5px}
.btn[data-active]{color:var(--sl-pink,#ff6699)}
.btn{position:relative}
.btn[data-new]::after{content:"";position:absolute;top:0;right:5px;width:6px;height:6px;border-radius:50%;background:var(--sl-pink,#ff6699);box-shadow:0 0 0 1.5px rgba(0,0,0,.45)}
.menu{position:absolute;right:12px;bottom:var(--dock,58px);width:248px;max-height:min(440px,calc(100% - var(--dock,58px) - 18px));overflow:auto;overscroll-behavior:contain;
  padding:6px;border-radius:10px;background:rgba(21,21,24,.92);box-shadow:0 0 0 1px hsla(0,0%,100%,.08),0 12px 32px -8px rgba(0,0,0,.6);
  -webkit-backdrop-filter:blur(18px) saturate(1.4);backdrop-filter:blur(18px) saturate(1.4);transform-origin:100% 100%;
  contain:layout paint;scrollbar-width:thin;scrollbar-color:hsla(0,0%,100%,.2) transparent}
.menu[hidden]{display:none}
.h{display:flex;justify-content:space-between;align-items:baseline;padding:6px 8px 8px;color:hsla(0,0%,100%,.5);font-size:12px}
.row{display:flex;align-items:center;gap:10px;width:100%;min-height:34px;padding:6px 8px;border-radius:7px;color:hsla(0,0%,100%,.92);
  transition:background-color var(--sl-dur-fade,200ms) ${FADE}}
.row:hover,.row:focus-visible{background:hsla(0,0%,100%,.09)}
.row:not([aria-disabled=true]):active{background:hsla(0,0%,100%,.15);transition-duration:var(--sl-dur-press,90ms)}
.row:focus-visible{outline:none;box-shadow:inset 0 0 0 1.5px var(--sl-pink,#ff6699)}
.row svg{flex:none;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;opacity:.86}
.row .t{flex:1;min-width:0}
.row .s{color:hsla(0,0%,100%,.5);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
.row[data-on] .s{color:var(--sl-pink,#ff6699)}
.row[aria-disabled=true]{opacity:.42;cursor:default}
.row.static{cursor:default}.row.static:hover{background:none}
.sep{height:1px;margin:5px 8px;background:hsla(0,0%,100%,.1)}
.list{display:flex;flex-direction:column;gap:2px;padding:0 0 4px 36px}
.m{display:flex;align-items:center;gap:6px;min-height:26px;padding:2px 4px 2px 8px;border-radius:6px;color:hsla(0,0%,100%,.82);font-size:12px}
.m:hover{background:hsla(0,0%,100%,.07)}
.m .go{flex:1;min-width:0;display:flex;gap:8px;overflow:hidden;white-space:nowrap}
.m .go b{font-weight:500;color:#fff;font-variant-numeric:tabular-nums}
.m .go i{font-style:normal;overflow:hidden;text-overflow:ellipsis;color:hsla(0,0%,100%,.6)}
.m .x{width:22px;height:22px;display:flex;align-items:center;justify-content:center;border-radius:5px;color:hsla(0,0%,100%,.45);opacity:0;transition:opacity var(--sl-dur-fade,200ms) ${FADE}}
.m:hover .x,.m .x:focus-visible{opacity:1}.m .x:hover{color:#fff;background:hsla(0,0%,100%,.12)}
.seg{display:flex;gap:2px;padding:2px;border-radius:7px;background:hsla(0,0%,100%,.08)}
.seg button{padding:3px 8px;border-radius:5px;color:hsla(0,0%,100%,.7);font-size:12px;transition:background-color var(--sl-dur-fade,200ms) ${FADE},color var(--sl-dur-fade,200ms) ${FADE}}
.seg button[aria-pressed=true]{background:hsla(0,0%,100%,.9);color:#111}
.note{display:flex;gap:6px;padding:4px 8px 8px 36px}
.note input{all:unset;flex:1;min-width:0;height:26px;padding:0 8px;border-radius:6px;background:hsla(0,0%,100%,.1);font-size:12px;color:#fff}
.note input::placeholder{color:hsla(0,0%,100%,.4)}
.note button{padding:0 10px;border-radius:6px;background:var(--sl-pink,#ff6699);color:#fff;font-size:12px;line-height:26px}
.card{position:absolute;top:14px;right:14px;display:flex;gap:10px;align-items:center;padding:8px 8px 8px 8px;border-radius:12px;
  background:rgba(21,21,24,.9);box-shadow:0 0 0 1px hsla(0,0%,100%,.08),0 12px 32px -8px rgba(0,0,0,.6);
  -webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);animation:drop var(--sl-dur-soft,420ms) ${SOFT} both;transform-origin:100% 0}
@keyframes drop{from{opacity:0;transform:translateY(-8px) scale(.96)}}
.card img{width:112px;height:63px;object-fit:cover;border-radius:7px;background:#000}
.card .info{display:flex;flex-direction:column;gap:6px}
.card .info span{color:hsla(0,0%,100%,.6);font-size:12px;font-variant-numeric:tabular-nums}
.card .acts{display:flex;gap:6px}
.pill{padding:4px 10px;border-radius:6px;background:hsla(0,0%,100%,.12);font-size:12px;
  transition:background-color var(--sl-dur-fade,200ms) ${FADE},transform var(--sl-dur-snappy,240ms) ${SNAPPY}}.pill:hover{background:hsla(0,0%,100%,.2)}
.pill:active{transform:scale(var(--sl-scale-press,.97));transition-duration:var(--sl-dur-press,90ms);transition-timing-function:ease-out}
.pill.p{background:var(--sl-pink,#ff6699)}
.flash{position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 2px #fff;pointer-events:none;animation:flash .42s ${FADE} both}
@keyframes flash{from{opacity:.9;background:hsla(0,0%,100%,.18)}to{opacity:0}}
.zoom{position:absolute;left:14px;bottom:var(--dock,58px);display:flex;gap:8px;align-items:center;padding:6px 10px 6px 6px;border-radius:9px;
  background:rgba(21,21,24,.78);box-shadow:0 0 0 1px hsla(0,0%,100%,.08);font-size:12px;color:hsla(0,0%,100%,.8);pointer-events:none;
  -webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
.zoom .map{position:relative;width:64px;height:36px;border-radius:4px;background:hsla(0,0%,100%,.12);overflow:hidden}
.zoom .map i{position:absolute;border:1.5px solid #fff;border-radius:2px;box-sizing:border-box}
.zoom b{font-weight:500;color:#fff;font-variant-numeric:tabular-nums}
.ph{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#0b0b0d;color:hsla(0,0%,100%,.7)}
.ph .pill{font-size:13px;padding:6px 14px}
.lightbox{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:rgba(8,8,10,.86);
  -webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);animation:fade var(--sl-dur-fade,200ms) ${FADE} both}
.lightbox img{animation:drop var(--sl-dur-soft,420ms) ${SOFT} both;transform-origin:50% 50%}
@keyframes fade{from{opacity:0}}
.lightbox img{max-width:min(92%,1280px);max-height:calc(100% - 96px);border-radius:10px;box-shadow:0 18px 48px -12px rgba(0,0,0,.8)}
.lightbox .acts{display:flex;gap:8px}
.card.tall img{width:auto;max-width:84px;height:120px;object-fit:contain}
.tray{position:absolute;left:14px;top:14px;width:216px;display:flex;flex-direction:column;gap:8px;padding:8px;border-radius:12px;pointer-events:auto;
  background:rgba(21,21,24,.9);box-shadow:0 0 0 1px hsla(0,0%,100%,.08),0 12px 32px -8px rgba(0,0,0,.6);
  -webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);animation:drop var(--sl-dur-soft,420ms) ${SOFT} both;transform-origin:0 0}
.tray .top{display:flex;align-items:baseline;justify-content:space-between;padding:0 2px;color:hsla(0,0%,100%,.55);font-size:12px}
.tray .top b{color:#fff;font-weight:500}
.tray .pv{max-height:min(260px,40vh);overflow:auto;border-radius:7px;background:#000;scrollbar-width:none}
.tray .pv canvas{display:block;width:100%}
.tray label{display:flex;align-items:center;gap:8px;padding:0 2px;color:hsla(0,0%,100%,.55);font-size:12px;white-space:nowrap}
.tray input[type=range]{flex:1;min-width:0;accent-color:var(--sl-pink,#ff6699);height:14px}
.tray .acts{display:flex;gap:6px}
.tray .acts .pill{flex:1;text-align:center;line-height:18px}
.tray .acts .x{flex:none;width:28px;display:flex;align-items:center;justify-content:center;padding:0;border-radius:6px;color:hsla(0,0%,100%,.6)}
.tray .acts .x:hover{color:#fff;background:hsla(0,0%,100%,.12)}
.pill:focus-visible,.tray .x:focus-visible{outline:2px solid var(--sl-pink,#ff6699);outline-offset:1px}
.marks{position:absolute;inset:0;pointer-events:none}
.marks i{position:absolute;top:50%;width:3px;height:9px;margin:-4.5px 0 0 -1.5px;border-radius:2px;background:var(--sl-pink,#ff6699);box-shadow:0 0 0 1px rgba(0,0,0,.35)}
@media (prefers-reduced-motion:reduce){.card,.tray,.lightbox,.lightbox img,.flash{animation:none}.btn:active,.pill:active{transform:none}}
@media (prefers-reduced-transparency:reduce){.menu,.card,.tray,.zoom,.lightbox{-webkit-backdrop-filter:none;backdrop-filter:none;background:#18181b}}
@media (forced-colors:active){.menu,.card,.zoom{border:1px solid CanvasText}}`;
  let sheet = null;
  const getSheet = () => {
    if (!sheet) { sheet = new CSSStyleSheet(); sheet.replaceSync(SHEET_CSS); }
    return sheet;
  };
  function host(tag, mountIn) {
    const h = doc.createElement(tag);
    h.dataset.btrFlowOwned = '';
    const sr = h.attachShadow({mode: 'open'});
    sr.adoptedStyleSheets = [getSheet()];
    mountIn?.append(h);
    return {h, sr};
  }
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ICON = {
    // 场记板: the slate the 场记 look is named after.
    tools: '<svg viewBox="0 0 24 24" aria-hidden="true" class="solid"><path fill-rule="evenodd" d="M4.2 10h15.6c.66 0 1.2.54 1.2 1.2v7.3a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-7.3c0-.66.54-1.2 1.2-1.2zm6 2.6v5.3l4.5-2.65z"/><path fill-rule="evenodd" d="M2.9 6.6 19.3 3.2c.6-.12 1.2.27 1.32.88l.33 1.6L3.5 9.3zm5.3-1.1 1.9 2.6 2.6-.54-1.9-2.6zm5.4-1.12 1.9 2.6 2.6-.54-1.9-2.6z"/></svg>',
    snap: svg('<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.2"/>'),
    gif: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M10 10.2a2 2 0 1 0 0 3.6v-1.6H9M12.6 9.8v4.4M15 14.2V9.8h2.2M15 12h1.8"/>'),
    save: svg('<path d="M12 4v11m0 0-4.2-4.2M12 15l4.2-4.2M5 19.5h14"/>'),
    mark: svg('<path d="M7 4.5h10v15l-5-3.5-5 3.5z"/>'),
    loop: svg('<path d="M4 12a6 6 0 0 1 6-6h8m0 0-3-3m3 3-3 3M20 12a6 6 0 0 1-6 6H6m0 0 3 3m-3-3 3-3"/>'),
    pip: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="11.5" y="11" width="7" height="5.5" rx="1" fill="currentColor" stroke="none"/><path d="M6 8.5h5M6 11h3"/>'),
    zoom: svg('<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5M8 10.5h5M10.5 8v5"/>'),
    stitch: svg('<rect x="4" y="3.5" width="16" height="9" rx="1.5"/><rect x="4" y="14.5" width="16" height="2.5" rx="1"/><rect x="4" y="19" width="16" height="2.5" rx="1"/><path d="M8 9.5h8" opacity=".6"/>'),
    cover: svg('<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5"/>'),
    light: svg('<circle cx="12" cy="12" r="3.5"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>'),
    cinema: svg('<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 9.5h18M3 14.5h18" opacity=".4"/>'),
    x: '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
  };

  const say = (text, timeout = 1800) => {
    try { ui?.toast?.({text, variant: 'player', timeout}); } catch (_) { /* no toast host */ }
  };
  const silentSeek = (v, t) => { v.dataset.btrSilentSeek = String(Date.now()); v.currentTime = t; };
  const isMain = el => !!el && el.localName === 'video' && !!el.closest(PLAYER) && !el.closest('.v-recommend-inline-player,.video-page-card-small,.bili-video-card');
  const findVideo = () => [...doc.querySelectorAll(PLAYER + ' video')].find(isMain) || null;
  const playerBox = () => video?.closest(PLAYER) || doc.querySelector(PLAYER);
  // The picture with its control bar (the player box also holds the danmaku input row under it).
  const pictureBox = () => { const c = playerBox(); return c?.querySelector('.bpx-player-video-area') || c; };

  /* ---------- the control-bar button ---------- */
  function mountButton() {
    const bar = doc.querySelector(PLAYER + ' .bpx-player-control-bottom-right');
    if (!bar) return;
    const anchor = bar.querySelector(':scope > :is(.bpx-player-ctrl-pip,.bpx-player-ctrl-wide,.bpx-player-ctrl-web,.bpx-player-ctrl-full)');
    if (button?.h.isConnected && button.h.parentNode === bar) {
      // B 站 builds its buttons over the first seconds: the tools stay just before 画中画 (or the screen buttons).
      if (anchor && button.h.nextElementSibling !== anchor) bar.insertBefore(button.h, anchor);
      return;
    }
    button?.h.remove();
    button = host('btr-cinema-tools');
    // B 站's own button class gives the box B 站's sizes in every screen mode (its bar grows in fullscreen and on large
    // players); a fixed 36x22 box sat small and high beside the others there. The icon fills the box's height like theirs.
    button.h.className = 'bpx-player-ctrl-btn';
    button.h.style.cssText = 'display:block;flex:none';
    button.sr.innerHTML = `<button class="btn" type="button" aria-label="观影工具" aria-haspopup="menu" aria-expanded="false">${ICON.tools}</button>`;
    const b = button.sr.querySelector('button');
    b.addEventListener('click', e => { e.stopPropagation(); toggleMenu(); });
    if (anchor) bar.insertBefore(button.h, anchor); else bar.append(button.h);
    syncButton();
  }
  function syncButton() {
    const b = button?.sr.querySelector('button');
    if (!b) return;
    b.setAttribute('aria-expanded', String(menuOpen));
    b.toggleAttribute('data-active', ab.status !== 'idle' || !!pip || (zoom?.v.z || 1) > 1 || cinema);
    b.toggleAttribute('data-new', toolsSeen < TOOLS_VERSION && !menuOpen);
  }

  /* ---------- the menu ---------- */
  function ensureMenu() {
    const box = pictureBox();
    if (!box) return null;
    if (menu?.h.isConnected && menu.h.parentNode === box) return menu;
    menu?.h.remove();
    menu = host('btr-cinema-menu', box);
    menu.h.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:100001';
    menu.sr.innerHTML = '<div class="menu" role="menu" aria-label="观影工具" hidden></div>';
    const panel = menu.sr.querySelector('.menu');
    panel.style.pointerEvents = 'auto';
    panel.addEventListener('pointerdown', e => e.stopPropagation());
    panel.addEventListener('click', e => e.stopPropagation());
    panel.addEventListener('dblclick', e => e.stopPropagation());
    panel.addEventListener('wheel', e => e.stopPropagation(), {passive: true});
    return menu;
  }
  /** Room under the menu and the zoom note: the control bar's height plus a gap. */
  function dock() {
    const area = menu?.h.parentElement, bar = area?.querySelector('.bpx-player-control-entity') || area?.querySelector('.bpx-player-control-wrap');
    if (!area || !bar) return;
    const gap = Math.round(area.getBoundingClientRect().bottom - bar.getBoundingClientRect().top) + 10;
    menu.h.style.setProperty('--dock', Math.min(120, Math.max(52, gap)) + 'px');
  }
  function toggleMenu(force) {
    const want = force ?? !menuOpen;
    if (want && !ensureMenu()) return;
    if (want) dock();
    menuOpen = want;
    if (want && toolsSeen < TOOLS_VERSION) { toolsSeen = TOOLS_VERSION; chrome.storage.local.set({[SEEN]: TOOLS_VERSION}).catch(() => {}); }
    const panel = menu?.sr.querySelector('.menu');
    if (panel) {
      // The menu grows out of the button and leaves faster; pressed again mid-flight it turns round where it is.
      const trigger = button?.sr.querySelector('button');
      if (want) {
        const fresh = panel.hidden;
        panel.hidden = false; panel.style.pointerEvents = 'auto';
        if (fresh) renderMenu();
        panel.querySelector('.row:not([aria-disabled=true])')?.focus({preventScroll: true});
        ui?.motion?.present(panel, true, {trigger, scale: .94, y: 8});
      } else if (!panel.hidden) {
        panel.style.pointerEvents = 'none';
        const leave = ui?.motion?.present(panel, false, {scale: .97, y: 4});
        if (leave) leave.then(done => { if (done && !menuOpen) panel.hidden = true; }); else panel.hidden = true;
      }
    }
    syncButton();
  }
  function row(icon, label, state, fn, {on: isOn = false, disabled = false} = {}) {
    const r = doc.createElement('button');
    r.type = 'button'; r.className = 'row'; r.setAttribute('role', 'menuitem');
    r.innerHTML = `${ICON[icon]}<span class="t"></span><span class="s"></span>`;
    r.querySelector('.t').textContent = label;
    r.querySelector('.s').textContent = state || '';
    if (isOn) r.dataset.on = '';
    if (disabled) r.setAttribute('aria-disabled', 'true');
    else r.addEventListener('click', fn);
    return r;
  }
  let noting = false, drawnMenu = '';
  // What the rows say. The clock at the top is not part of it: check() moves that by itself.
  const menuState = () => JSON.stringify([key, moments, ab, !!pip, zoom?.v.z || 1, video?.videoWidth, video?.videoHeight, stitch.frames.length,
    prefs.slateLight, prefs.slateLiveLight, isEpisode(), cinema, !!coverUrl(), !!ui?.effects?.save]);
  /** Each second while the menu is open: rows are only drawn again when they would say something else, and never under
   * a note being typed. */
  function refreshMenu() {
    const clock = menu?.sr.querySelector('.menu .h')?.lastChild, now = core.formatTime(video?.currentTime || 0);
    if (clock && clock.textContent !== now) clock.textContent = now;
    if (!noting && menuState() !== drawnMenu) renderMenu();
  }
  function renderMenu() {
    const panel = menu?.sr.querySelector('.menu');
    if (!panel || panel.hidden) return;
    const v = video, t = v?.currentTime || 0;
    const head = doc.createElement('div');
    head.className = 'h';
    head.innerHTML = '<span>观影工具</span><span></span>';
    head.lastChild.textContent = core.formatTime(t);
    const parts = [head];
    parts.push(row('snap', '截一帧', v?.videoWidth ? `${v.videoWidth}×${v.videoHeight}` : '', () => snap(), {disabled: !v}));
    if (ui?.effects?.save) {
      parts.push(row('gif', '录一段 GIF', '', () => { toggleMenu(false); ui.effects.save('gif'); }, {disabled: !v}));
      parts.push(row('save', '保存', isEpisode() ? '' : '视频、音频、字幕', () => { toggleMenu(false); ui.effects.save('video'); }, {disabled: !v || isEpisode()}));
    }
    parts.push(row('stitch', '台词拼图', stitch.frames.length ? `${stitch.frames.length} 张 · 再加一帧` : '从这一帧开始', () => { toggleMenu(false); addStitch(); }, {on: stitch.frames.length > 0, disabled: !v}));
    parts.push(row('mark', '记下此刻', moments.length ? `${moments.length} 个` : '', () => { noting = true; renderMenu(); menu.sr.querySelector('.note input')?.focus(); }, {disabled: !v || !key}));
    let writing = null;
    if (noting) {
      // The field already there is kept, with what is in it.
      const old = panel.querySelector('.note'), n = old || doc.createElement('div');
      if (old && old.contains(menu.sr.activeElement)) writing = menu.sr.activeElement;
      if (!old) {
        n.className = 'note';
        n.innerHTML = '<input maxlength="60" placeholder="写一句备注（可留空）" aria-label="备注"><button type="button">记下</button>';
        n.querySelector('button').addEventListener('click', () => addMark(n.querySelector('input').value));
      }
      parts.push(n);
    }
    if (moments.length) {
      const list = doc.createElement('div');
      list.className = 'list';
      for (const m of moments) {
        const item = doc.createElement('div');
        item.className = 'm';
        item.innerHTML = `<button type="button" class="go"><b></b><i></i></button><button type="button" class="x" aria-label="删除">${ICON.x}</button>`;
        item.querySelector('b').textContent = core.formatTime(m.t);
        item.querySelector('i').textContent = m.note;
        item.querySelector('.go').addEventListener('click', () => { if (video) silentSeek(video, m.t); toggleMenu(false); });
        item.querySelector('.x').addEventListener('click', () => removeMark(m.t));
        list.append(item);
      }
      parts.push(list);
    }
    const abLabel = ab.status === 'idle' ? '设起点 A' : ab.status === 'hasA' ? `A ${core.formatTime(ab.a)} · 设终点 B` : `${core.formatTime(ab.a)} – ${core.formatTime(ab.b)} · 取消`;
    parts.push(row('loop', 'A-B 循环', abLabel, () => { setAb(core.abNext(ab, video?.currentTime)); renderMenu(); }, {on: ab.status !== 'idle', disabled: !v}));
    parts.push(doc.createElement('div')); parts.at(-1).className = 'sep';
    const canPip = 'documentPictureInPicture' in root;
    parts.push(row('pip', '弹幕小窗', pip ? '回到页面' : canPip ? '置顶播放' : '需要 Chrome 116+', () => { toggleMenu(false); pip ? closePip() : openPip(); }, {on: !!pip, disabled: !v || !canPip}));
    const z = zoom?.v.z || 1;
    parts.push(row('zoom', '画面放大', z > 1 ? `${z.toFixed(1)}× · 复位` : '双指捏合', () => { if (z > 1) resetZoom(); else zoomBy(2); toggleMenu(false); }, {on: z > 1, disabled: !v}));
    parts.push(row('cover', '查看封面', '', () => { toggleMenu(false); showCover(); }, {disabled: !coverUrl()}));
    if (root.__BTR_SLATE_WATCH__ && !isEpisode()) {
      const light = doc.createElement('div');
      light.className = 'row static';
      light.innerHTML = `${ICON.light}<span class="t">环境光</span><span class="seg" role="group" aria-label="环境光"></span>`;
      const now = !prefs.slateLight ? 'off' : prefs.slateLiveLight ? 'live' : 'cover';
      for (const [id, text] of [['off', '关'], ['cover', '封面'], ['live', '画面']]) {
        const b = doc.createElement('button');
        b.type = 'button'; b.textContent = text; b.setAttribute('aria-pressed', String(now === id));
        b.addEventListener('click', () => {
          const next = {slateLight: id !== 'off', slateLiveLight: id === 'live'};
          Object.assign(prefs, next);
          chrome.storage.sync.set(next).catch(() => {});
          renderMenu();
        });
        light.querySelector('.seg').append(b);
      }
      parts.push(light);
    }
    if (isEpisode()) parts.push(row('cinema', '影院模式', cinema ? '退出' : 'Esc 退出', () => { toggleMenu(false); setCinema(!cinema); }, {on: cinema}));
    const focused = menu.sr.activeElement;
    const focusIndex = focused ? [...panel.querySelectorAll('button,input')].indexOf(focused) : -1;
    panel.replaceChildren(...parts);
    drawnMenu = menuState();
    if (writing) writing.focus({preventScroll: true});
    else if (focusIndex >= 0 && !noting) [...panel.querySelectorAll('button,input')][focusIndex]?.focus({preventScroll: true});
  }

  /* ---------- 截一帧 ---------- */
  let card = null, cardTimer = 0;
  async function snap() {
    const v = video;
    if (!v?.videoWidth) return say('画面还没准备好');
    const c = doc.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    let blob;
    try {
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      blob = await new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(Error('empty'))), 'image/png'));
    } catch (_) { return say('这段画面受保护，不能截取'); }
    toggleMenu(false);
    const t = v.currentTime;
    showCard(blob, `${core.formatTime(t)} · ${c.width}×${c.height}`, core.snapName(key, t), true);
  }
  /** The result card at the picture's top right: copy or save, gone after a while unless the pointer is on it. */
  function showCard(blob, label, name, flashIt, tall = false) {
    const url = URL.createObjectURL(blob);
    const box = ensureMenu()?.sr;
    if (!box) return;
    card?.remove(); clearTimeout(cardTimer);
    if (flashIt) { const flash = doc.createElement('div'); flash.className = 'flash'; box.append(flash); setTimeout(() => flash.remove(), 480); }
    card = doc.createElement('div');
    card.className = tall ? 'card tall' : 'card'; card.style.pointerEvents = 'auto';
    card.innerHTML = '<img alt="截取的画面"><div class="info"><span></span><div class="acts"><button type="button" class="pill c">复制</button><button type="button" class="pill p s">保存</button></div></div>';
    card.querySelector('img').src = url;
    card.querySelector('span').textContent = label;
    const done = () => { card?.remove(); card = null; setTimeout(() => URL.revokeObjectURL(url), 1000); };
    card.querySelector('.c').addEventListener('click', async () => {
      try { await navigator.clipboard.write([new ClipboardItem({'image/png': blob})]); say('已复制'); done(); }
      catch (_) { say('浏览器没有允许复制图片'); }
    });
    card.querySelector('.s').addEventListener('click', () => {
      const a = doc.createElement('a'); a.href = url; a.download = name; a.click(); done();
    });
    card.addEventListener('pointerenter', () => clearTimeout(cardTimer));
    card.addEventListener('pointerleave', () => { cardTimer = setTimeout(done, 2500); });
    for (const type of ['pointerdown', 'click', 'dblclick']) card.addEventListener(type, e => e.stopPropagation());
    box.append(card);
    cardTimer = setTimeout(done, 6000);
  }

  /* ---------- 台词拼图 ----------
     Each frame is kept twice: a JPEG at the video's resolution (at most 1920 wide) for the final image and a small
     bitmap for the tray's live preview. The band (how much of each later frame) can change until it is made. */
  const stitch = {frames: [], band: core.BAND_DEFAULT, at: 1, tray: null};
  /** The line B 站's CC overlay shows right now (burnt-in subtitles are already in the picture). */
  const ccLine = () => core.cleanLine([...(playerBox()?.querySelectorAll('.bpx-player-subtitle-panel-text') || [])].map(n => n.textContent).join(' '));
  async function addStitch() {
    const v = video;
    if (!v?.videoWidth) return say('画面还没准备好');
    if (stitch.frames.length >= core.STITCH_MAX) return say(`最多 ${core.STITCH_MAX} 张，先生成这一张吧`);
    const scale = Math.min(1, 1920 / v.videoWidth), w = Math.round(v.videoWidth * scale), h = Math.round(v.videoHeight * scale);
    const c = doc.createElement('canvas');
    c.width = w; c.height = h;
    let blob, thumb;
    try {
      c.getContext('2d').drawImage(v, 0, 0, w, h);
      blob = await new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(Error('empty'))), 'image/jpeg', 0.94));
      thumb = await createImageBitmap(c, {resizeWidth: 432, resizeQuality: 'medium'});
    } catch (_) { return say('这段画面受保护，不能截取'); }
    if (!stitch.frames.length) stitch.at = core.defaultAt(w, h);
    stitch.frames.push({blob, thumb, w, h, t: v.currentTime, line: ccLine()});
    const flash = doc.createElement('div'); flash.className = 'flash';
    ensureMenu()?.sr.append(flash); setTimeout(() => flash.remove(), 480);
    drawTray();
  }
  /** Draw a plan onto a 2D context: pictures, then any CC line inside its own strip. */
  function paintStitch(ctx, plan, pics) {
    const {width} = plan, fs = Math.max(12, Math.round(width * 0.036));
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, width, plan.height);
    plan.parts.forEach((p, i) => {
      const f = stitch.frames[i], pic = pics[i], k = pic.width / f.w;
      ctx.drawImage(pic, 0, p.sy * k, pic.width, p.sh * k, 0, p.dy, width, p.dh);
      if (i) { ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fillRect(0, p.dy, width, Math.max(1, Math.round(width / 720))); }
      if (!f.line) return;
      ctx.save();
      ctx.font = `600 ${fs}px -apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2, fs * 0.16); ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.fillStyle = '#fff';
      // CC sits low in the whole first frame and in the middle of each band.
      const y = i ? p.dy + (p.dh + fs * 0.72) / 2 : p.dy + p.dh - fs * 1.1;
      ctx.strokeText(f.line, width / 2, y, width * 0.92); ctx.fillText(f.line, width / 2, y, width * 0.92);
      ctx.restore();
    });
  }
  function drawTray() {
    if (!stitch.frames.length) { stitch.tray?.remove(); stitch.tray = null; return; }
    const box = ensureMenu()?.sr;
    if (!box) return;
    let t = stitch.tray;
    if (!t?.isConnected) {
      t = stitch.tray = doc.createElement('div');
      t.className = 'tray';
      t.setAttribute('role', 'group'); t.setAttribute('aria-label', '台词拼图');
      t.innerHTML = '<div class="top"><span>台词拼图</span><b></b></div><div class="pv"><canvas></canvas></div>' +
        '<label>条高<input type="range" class="band" step="0.01" aria-label="字幕条高度"></label>' +
        '<label>位置<input type="range" class="at" step="0.01" aria-label="字幕条位置"></label>' +
        `<div class="acts"><button type="button" class="pill add">加这一帧</button><button type="button" class="pill p make">生成</button><button type="button" class="x" aria-label="清空">${ICON.x}</button></div>`;
      const band = t.querySelector('.band'), at = t.querySelector('.at');
      band.min = String(core.BAND_MIN); band.max = String(core.BAND_MAX);
      at.min = String(core.AT_MIN); at.max = '1';
      // The position slider reads top to bottom like the picture: right is lower.
      band.addEventListener('input', () => { stitch.band = core.clampBand(band.value); stitch.at = core.clampAt(stitch.at, stitch.band); at.value = String(stitch.at); paintPreview(); });
      at.addEventListener('input', () => { stitch.at = core.clampAt(at.value, stitch.band); paintPreview(); });
      t.querySelector('.add').addEventListener('click', () => addStitch());
      t.querySelector('.make').addEventListener('click', () => makeStitch());
      t.querySelector('.x').addEventListener('click', () => clearStitch());
      for (const type of ['pointerdown', 'click', 'dblclick']) t.addEventListener(type, e => e.stopPropagation());
      t.addEventListener('wheel', e => e.stopPropagation(), {passive: true});
      t.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') clearStitch(); });
      box.append(t);
    }
    t.querySelector('.band').value = String(stitch.band);
    t.querySelector('.at').value = String(stitch.at);
    t.querySelector('.top b').textContent = `${stitch.frames.length} 张`;
    t.querySelector('.add').disabled = stitch.frames.length >= core.STITCH_MAX;
    paintPreview();
  }
  function paintPreview() {
    const cv = stitch.tray?.querySelector('canvas');
    if (!cv) return;
    const plan = core.stitchPlan(stitch.frames, stitch.band, 432, stitch.at);
    cv.width = plan.width; cv.height = plan.height;
    paintStitch(cv.getContext('2d'), plan, stitch.frames.map(f => f.thumb));
    const pv = cv.parentElement; pv.scrollTop = pv.scrollHeight;
  }
  async function makeStitch() {
    if (!stitch.frames.length) return;
    const plan = core.stitchPlan(stitch.frames, stitch.band, 1920, stitch.at);
    let blob, pics = [];
    try {
      pics = await Promise.all(stitch.frames.map(f => createImageBitmap(f.blob)));
      const c = doc.createElement('canvas');
      c.width = plan.width; c.height = plan.height;
      paintStitch(c.getContext('2d'), plan, pics);
      blob = await new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(Error('empty'))), 'image/png'));
    } catch (_) { return say('没有拼成，再试一次'); }
    finally { for (const p of pics) p.close?.(); }
    const first = stitch.frames[0], n = stitch.frames.length;
    clearStitch();
    showCard(blob, `${n} 张 · ${plan.width}×${plan.height}`, core.snapName(key, first.t, '_拼图'), false, true);
  }
  function clearStitch() {
    for (const f of stitch.frames) f.thumb?.close?.();
    stitch.frames = [];
    drawTray();
    if (menuOpen) renderMenu();
  }

  /* ---------- 记下此刻 ---------- */
  async function loadMarks() {
    const k = key;
    if (!k) { moments = []; drawMarks(); return; }
    try {
      const got = (await chrome.storage.local.get({[STORE]: {}}))[STORE] || {};
      if (k !== key) return;
      moments = core.cleanMoments(got[k]);
    } catch (_) { moments = []; }
    drawMarks(); renderMenu();
  }
  async function saveMarks(k, change) {
    try {
      const store = (await chrome.storage.local.get({[STORE]: {}}))[STORE] || {};
      store[k] = change(store[k]);
      if (!store[k].length) delete store[k];
      await chrome.storage.local.set({[STORE]: core.pruneStore(store)});
      if (k === key) { moments = core.cleanMoments(store[k]); drawMarks(); renderMenu(); }
    } catch (_) { say('没有存上，稍后再试'); }
  }
  function addMark(note) {
    const v = video, k = key;
    if (!v || !k) return;
    const t = v.currentTime;
    noting = false;
    saveMarks(k, list => core.addMoment(list, t, note || ''));
    say(`记下 ${core.formatTime(t)}`);
  }
  const removeMark = t => saveMarks(key, list => core.removeMoment(list, t));
  function drawMarks() {
    const bar = doc.querySelector(PLAYER + ' .bpx-player-progress-wrap') || doc.querySelector(PLAYER + ' .bpx-player-progress');
    const d = video?.duration;
    if (!bar || !moments.length || !Number.isFinite(d) || d <= 0) { marks?.h.remove(); marks = null; return; }
    if (!marks?.h.isConnected || marks.h.parentNode !== bar) {
      marks?.h.remove();
      marks = host('btr-cinema-marks', bar);
      marks.h.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3';
      marks.sr.innerHTML = '<div class="marks"></div>';
    }
    const box = marks.sr.querySelector('.marks');
    box.replaceChildren(...moments.filter(m => m.t <= d).map(m => {
      const i = doc.createElement('i'); i.style.left = (100 * m.t / d).toFixed(3) + '%'; i.title = core.formatTime(m.t) + (m.note ? ' ' + m.note : ''); return i;
    }));
  }

  /* ---------- A-B 循环 ---------- */
  function setAb(next) {
    ab = next;
    abWait?.(); abWait = null;
    if (ab.status === 'active') loopStep();
    if (ab.status === 'hasA') say(`A 点 ${core.formatTime(ab.a)}，再按一次设 B 点`);
    if (ab.status === 'active') say(`循环 ${core.formatTime(ab.a)} – ${core.formatTime(ab.b)}`);
    syncButton();
  }
  function loopStep() {
    const v = video;
    if (!v || ab.status !== 'active') return;
    const to = core.abJump(ab, v.currentTime);
    if (to >= 0 && !v.seeking) silentSeek(v, to);
    // Per frame while playing (B is met within a frame); paused, the next play or seek picks it up.
    // One call at a time: a jump back also comes here from its own 'seeked'.
    abWait?.(); abWait = null;
    if (!v.paused && 'requestVideoFrameCallback' in v) {
      const id = v.requestVideoFrameCallback(() => { abWait = null; loopStep(); });
      abWait = () => v.cancelVideoFrameCallback(id);
    }
  }

  /* ---------- 画面放大 ---------- */
  function zoomTarget() {
    const wrap = video?.closest('.bpx-player-video-wrap');
    return wrap && wrap.parentElement ? wrap : null;
  }
  function applyZoom() {
    const wrap = zoom?.wrap;
    if (!wrap) return;
    const {z, x, y} = zoom.v;
    if (z <= 1.001) {
      wrap.style.transform = zoom.was.transform; wrap.style.transformOrigin = zoom.was.origin;
      wrap.parentElement.style.overflow = zoom.was.overflow;
      zoom.badge?.remove();
      zoom = null; syncButton(); renderMenu();
      return;
    }
    wrap.style.transformOrigin = '0 0';
    wrap.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${z.toFixed(4)})`;
    wrap.parentElement.style.overflow = 'hidden';
    const box = ensureMenu()?.sr;
    if (box && !zoom.badge?.isConnected) {
      dock();
      zoom.badge = doc.createElement('div'); zoom.badge.className = 'zoom';
      zoom.badge.innerHTML = '<span class="map"><i></i></span><span><b></b> · 拖动平移 · 双击复位</span>';
      box.append(zoom.badge);
    }
    if (zoom.badge) {
      const r = wrap.parentElement.getBoundingClientRect(), i = zoom.badge.querySelector('i');
      zoom.badge.querySelector('b').textContent = z.toFixed(1) + '×';
      i.style.cssText = `left:${(-x / (r.width * z) * 100).toFixed(2)}%;top:${(-y / (r.height * z) * 100).toFixed(2)}%;width:${(100 / z).toFixed(2)}%;height:${(100 / z).toFixed(2)}%`;
    }
    syncButton();
  }
  function startZoom() {
    if (zoom) return zoom;
    const wrap = zoomTarget();
    if (!wrap) return null;
    zoom = {wrap, v: {z: 1, x: 0, y: 0}, was: {transform: wrap.style.transform, origin: wrap.style.transformOrigin, overflow: wrap.parentElement.style.overflow}, badge: null};
    return zoom;
  }
  function zoomBy(factor, cx, cy) {
    if (!startZoom()) return;
    const r = zoom.wrap.parentElement.getBoundingClientRect();
    zoom.v = core.zoomAt(zoom.v, factor, cx ?? r.width / 2, cy ?? r.height / 2, r.width, r.height);
    applyZoom();
  }
  function resetZoom() { if (zoom) { zoom.v = {z: 1, x: 0, y: 0}; applyZoom(); } }
  const overPicture = e => {
    const area = video?.closest('.bpx-player-video-area');
    if (!area || !area.contains(e.target)) return false;
    return !e.target.closest('.bpx-player-control-wrap,.bpx-player-sending-area,.bpx-player-dialog-wrap,.bpx-player-ending-wrap,btr-cinema-menu');
  };
  function onWheel(e) {
    if (!on || !e.ctrlKey || !overPicture(e)) return;
    e.preventDefault(); e.stopPropagation();
    const r = zoomTarget()?.parentElement.getBoundingClientRect();
    if (!r) return;
    zoomBy(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025)), e.clientX - r.left, e.clientY - r.top);
  }
  let drag = null, swallowClick = false;
  function onPointerDown(e) {
    swallowClick = false;
    if (!zoom || e.button !== 0 || !overPicture(e)) return;
    drag = {x: e.clientX, y: e.clientY, moved: false, id: e.pointerId};
  }
  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id || !zoom) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true; drag.x = e.clientX; drag.y = e.clientY;
    const r = zoom.wrap.parentElement.getBoundingClientRect();
    zoom.v = core.panBy(zoom.v, dx, dy, r.width, r.height);
    applyZoom();
    e.preventDefault();
  }
  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    // The click of this release comes at once, or (let go outside the window, taken over by the system) not at all.
    swallowClick = drag.moved && e.type === 'pointerup'; drag = null;
    if (swallowClick) setTimeout(() => { swallowClick = false; }, 60);
  }
  // While zoomed, a click on the picture belongs to the zoom (the end of a drag, or half of the double click that
  // resets it): B 站 would pause on it.
  function onClick(e) {
    if (swallowClick || (zoom && overPicture(e))) { swallowClick = false; e.preventDefault(); e.stopPropagation(); }
    else if (menuOpen && !e.composedPath().some(n => n === menu?.h || n === button?.h)) toggleMenu(false);
  }
  function onDblClick(e) {
    if (zoom && overPicture(e)) { e.preventDefault(); e.stopPropagation(); resetZoom(); }
  }
  /* Keys aimed at the menu, the shot card, the cover or the button never reach B 站's shortcuts (space would pause,
   * f would go full screen while a note is typed); default actions (typing, Enter or Space on a button) still run. */
  function onKey(e) {
    const path = e.composedPath();
    const inMenu = !!menu && path.includes(menu.h), onButton = !!button && path.includes(button.h);
    if (inMenu || onButton) {
      if (e.type === 'keydown' && inMenu) {
        const inField = path[0]?.localName === 'input';
        if (e.key === 'Escape') {
          e.preventDefault();
          if (cover) { cover.remove(); cover = null; }
          else if (menuOpen) { toggleMenu(false); button?.sr.querySelector('button')?.focus(); }
        } else if (inField && e.key === 'Enter') { e.preventDefault(); addMark(path[0].value); }
        else if (!inField && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && menuOpen) {
          e.preventDefault();
          const rows = [...menu.sr.querySelectorAll('.menu .row:not([aria-disabled=true]),.menu .m .go,.menu .seg button')];
          const i = rows.indexOf(menu.sr.activeElement);
          rows[(i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
        }
      } else if (e.type === 'keydown' && e.key === 'ArrowUp' && !menuOpen) { e.preventDefault(); toggleMenu(true); }
      if (e.key !== 'Tab') e.stopImmediatePropagation();
      return;
    }
    if (e.type !== 'keydown' || e.key !== 'Escape' || e.defaultPrevented || doc.fullscreenElement) return;
    if (menuOpen) { toggleMenu(false); e.stopPropagation(); return; }
    if (cover) { cover.remove(); cover = null; e.stopPropagation(); return; }
    if (zoom) { resetZoom(); e.stopPropagation(); return; }
    if (cinema && !webScreen()) { setCinema(false); e.stopPropagation(); }
  }

  /* ---------- 查看封面 ---------- */
  function coverUrl() {
    const raw = doc.querySelector('meta[property="og:image"]')?.content || doc.querySelector('meta[itemprop="image"]')?.content || '';
    if (!/hdslb\.com\//.test(raw)) return '';
    return raw.replace(/^(?:https?:)?\/\//, 'https://').replace(/@[^/]*$/, '');
  }
  function showCover() {
    const src = coverUrl(), box = ensureMenu()?.sr;
    if (!src || !box) return;
    cover?.remove();
    cover = doc.createElement('div');
    cover.className = 'lightbox'; cover.style.pointerEvents = 'auto';
    cover.innerHTML = '<img alt="视频封面"><div class="acts"><button type="button" class="pill c">复制</button><button type="button" class="pill s">保存</button><button type="button" class="pill o">新标签打开</button><button type="button" class="pill p x">关闭</button></div>';
    cover.querySelector('img').src = src;
    const close = () => { cover?.remove(); cover = null; };
    const blob = () => fetch(src, {credentials: 'omit'}).then(r => (r.ok ? r.blob() : Promise.reject(Error(r.status))));
    cover.querySelector('.c').addEventListener('click', async () => {
      try {
        const b = await blob();
        const png = b.type === 'image/png' ? b : await toPng(b);
        await navigator.clipboard.write([new ClipboardItem({'image/png': png})]); say('封面已复制');
      } catch (_) { say('没能复制封面'); }
    });
    cover.querySelector('.s').addEventListener('click', async () => {
      try {
        const b = await blob(), url = URL.createObjectURL(b), a = doc.createElement('a');
        a.href = url; a.download = `${(key || 'cover').replace('#', '_')}_cover.${(b.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      } catch (_) { say('没能保存封面'); }
    });
    cover.querySelector('.o').addEventListener('click', () => { root.open(src, '_blank', 'noopener'); });
    cover.querySelector('.x').addEventListener('click', close);
    cover.addEventListener('click', e => { e.stopPropagation(); if (e.target === cover) close(); });
    for (const type of ['pointerdown', 'dblclick', 'wheel']) cover.addEventListener(type, e => e.stopPropagation(), {passive: true});
    box.append(cover);
    cover.querySelector('.x').focus({preventScroll: true});
  }
  async function toPng(b) {
    const bmp = await createImageBitmap(b), c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    return c.convertToBlob({type: 'image/png'});
  }

  /* ---------- 影院模式 (bangumi) ---------- */
  const EP_CSS = `
html[data-btr-ep-cinema]{overflow:hidden!important}
html[data-btr-ep-cinema] #btr-ep-veil{position:fixed;inset:0;z-index:99;background:rgb(9 9 11/.94);animation:btr-ep-in .36s ease-out both}
@keyframes btr-ep-in{from{opacity:0}}
html[data-btr-ep-cinema] :is(.bili-header__bar,#biliMainHeader,.plp-r,.toolbar,#comment_module){visibility:hidden!important}
html[data-btr-ep-cinema] .plp-player{position:fixed!important;top:50%!important;left:50%!important;z-index:100!important;
  width:min(90vw,calc(86dvh * 16 / 9))!important;max-width:none!important;transform:translate(-50%,-50%)!important;margin:0!important}
html[data-btr-ep-cinema] .plp-player .bpx-player-video-area{border-radius:14px;overflow:hidden;box-shadow:0 0 0 1px rgb(255 255 255/.08),0 30px 80px -20px #000}
@media (prefers-reduced-motion:reduce){html[data-btr-ep-cinema] #btr-ep-veil{animation:none}}`;
  let epSheet = null, veil = null, screenWatch = null;
  const webScreen = () => {
    const c = playerBox();
    return !!c && (c.getAttribute('data-screen') === 'web' || doc.body.classList.contains('player-mode-webfullscreen') || !!doc.querySelector('.player-mode-webfullscreen'));
  };
  function setCinema(want) {
    if (want === cinema) return;
    if (want && (!isEpisode() || webScreen() || !doc.querySelector('.plp-player'))) return;
    cinema = want;
    if (!epSheet) { epSheet = new CSSStyleSheet(); epSheet.replaceSync(EP_CSS); }
    const sheets = doc.adoptedStyleSheets.filter(s => s !== epSheet);
    doc.adoptedStyleSheets = want ? [...sheets, epSheet] : sheets;
    html.toggleAttribute('data-btr-ep-cinema', want);
    if (want) {
      veil = doc.createElement('div'); veil.id = 'btr-ep-veil'; veil.dataset.btrFlowOwned = '';
      veil.addEventListener('click', () => setCinema(false));
      doc.body.append(veil);
      // B 站's own web-fullscreen takes over from the veil.
      screenWatch = new MutationObserver(() => { if (webScreen()) setCinema(false); });
      const c = playerBox();
      if (c) screenWatch.observe(c, {attributes: true, attributeFilter: ['data-screen', 'class']});
    } else {
      veil?.remove(); veil = null; screenWatch?.disconnect(); screenWatch = null;
    }
    syncButton();
  }

  /* ---------- 弹幕小窗 ---------- */
  const danmakuCache = new Map();
  async function api(url) {
    const r = await fetch(url, {credentials: 'omit'});
    if (!r.ok) throw Error(String(r.status));
    const j = await r.json();
    if (j.code !== 0) throw Error(String(j.code));
    return j.data ?? j.result;
  }
  async function cidFor(k) {
    let m = /^(BV[0-9A-Za-z]{10}|av(\d+))(?:#p(\d+))?$/.exec(k);
    if (m) {
      const list = await api(`https://api.bilibili.com/x/player/pagelist?${m[2] ? 'aid=' + m[2] : 'bvid=' + m[1]}`);
      const p = Number(m[3] || 1);
      return (Array.isArray(list) ? list.find(x => x.page === p) || list[p - 1] || list[0] : null)?.cid || 0;
    }
    m = /^ep(\d+)$/.exec(k);
    if (m) {
      const season = await api(`https://api.bilibili.com/pgc/view/web/season?ep_id=${m[1]}`);
      const all = [...(season?.episodes || []), ...(season?.section || []).flatMap(s => s.episodes || [])];
      return all.find(e => String(e.ep_id ?? e.id) === m[1])?.cid || 0;
    }
    return 0;
  }
  function loadDanmaku(k) {
    if (!danmakuCache.has(k)) {
      const job = (async () => {
        const cid = await cidFor(k);
        if (!cid) return [];
        for (const url of [`https://api.bilibili.com/x/v1/dm/list.so?oid=${cid}`, `https://comment.bilibili.com/${cid}.xml`]) {
          try {
            const r = await fetch(url, {credentials: 'omit'});
            if (r.ok) return core.thin(core.parseDanmaku(await r.text()));
          } catch (_) { /* next source */ }
        }
        return [];
      })();
      danmakuCache.set(k, job);
      job.catch(() => danmakuCache.delete(k));
    }
    return danmakuCache.get(k);
  }
  const PIP_CSS = `
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#000;overflow:hidden;font:500 13px/1 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#fff;user-select:none}
.stage{position:fixed;inset:0;cursor:pointer}
.stage video{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;object-fit:contain!important;transform:none!important;margin:0!important}
canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.bar{position:absolute;left:0;right:0;bottom:0;display:flex;align-items:center;gap:10px;padding:22px 12px 10px;background:linear-gradient(transparent,rgb(0 0 0/.72));
  opacity:0;transition:opacity .2s;cursor:default}
.stage:hover .bar,.stage[data-paused] .bar,.bar:focus-within{opacity:1}
button{all:unset;cursor:pointer;display:flex;align-items:center;justify-content:center;min-width:28px;height:28px;border-radius:6px;color:#fff}
button:hover{background:rgb(255 255 255/.15)}button:focus-visible{outline:2px solid #ff6699}
button svg{width:18px;height:18px;fill:currentColor}
button.dm{font-size:12px;padding:0 6px;border:1.5px solid currentColor;height:20px;min-width:0;border-radius:5px}
button.dm[aria-pressed=false]{opacity:.5}
.time{font-variant-numeric:tabular-nums;font-size:12px;color:rgb(255 255 255/.85);white-space:nowrap}
.track{position:relative;flex:1;height:18px;cursor:pointer}
.track i{position:absolute;left:0;right:0;top:8px;height:3px;border-radius:2px;background:rgb(255 255 255/.25)}
.track b{position:absolute;left:0;top:8px;height:3px;border-radius:2px;background:#ff6699}
.back{font-size:12px;padding:0 8px;white-space:nowrap}
.msg{position:absolute;left:12px;top:10px;font-size:12px;color:rgb(255 255 255/.7);text-shadow:0 1px 2px #000;opacity:0;transition:opacity .3s}
.msg[data-on]{opacity:1}`;
  async function openPip() {
    const v = video;
    if (!v || pip || !('documentPictureInPicture' in root)) return;
    const ar = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
    const width = Math.round(Math.min(640, Math.max(360, (screen.availWidth || 1440) * 0.3)));
    let win;
    try { win = await root.documentPictureInPicture.requestWindow({width, height: Math.round(width / ar)}); }
    catch (_) { return say('浏览器没有打开小窗'); }
    const d = win.document, playing = !v.paused;
    d.title = doc.title.replace(/_哔哩哔哩_bilibili$/, '').slice(0, 60) || '弹幕小窗';
    const style = d.createElement('style'); style.textContent = PIP_CSS; d.head.append(style);
    d.body.innerHTML = `<div class="stage"><canvas></canvas><div class="msg"></div><div class="bar">
      <button class="play" aria-label="播放/暂停"></button><span class="time"></span><span class="track" role="slider" aria-label="进度" tabindex="0"><i></i><b></b></span>
      <button class="dm" aria-pressed="true" aria-label="弹幕开关">弹</button><button class="back" aria-label="回到页面">回到页面</button></div></div>`;
    const stage = d.querySelector('.stage'), canvas = d.querySelector('canvas'), msg = d.querySelector('.msg');
    const home = {parent: v.parentNode, next: v.nextSibling};
    stage.prepend(v);
    if (playing && v.paused) v.play().catch(() => {});
    pip = {win, v, home, stage, canvas, ctx: canvas.getContext('2d'), list: [], idx: 0, active: [], st: null, last: -1, dm: true, frame: 0, key, ph: null};
    // The page keeps a note where the picture was.
    const box = ensureMenu()?.sr;
    if (box) {
      pip.ph = doc.createElement('div');
      pip.ph.className = 'ph'; pip.ph.style.pointerEvents = 'auto';
      pip.ph.innerHTML = '<span>正在弹幕小窗中播放</span><button type="button" class="pill">回到这里</button>';
      pip.ph.querySelector('button').addEventListener('click', closePip);
      pip.ph.addEventListener('click', e => e.stopPropagation());
      box.prepend(pip.ph);
    }
    const PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>', PAUSE = '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
    const playBtn = d.querySelector('.play'), time = d.querySelector('.time'), track = d.querySelector('.track'), fill = track.querySelector('b');
    const syncBar = () => {
      playBtn.innerHTML = v.paused ? PLAY : PAUSE;
      stage.toggleAttribute('data-paused', v.paused);
      const dur = Number.isFinite(v.duration) ? v.duration : 0;
      time.textContent = `${core.formatTime(v.currentTime)} / ${core.formatTime(dur)}`;
      fill.style.width = dur ? (100 * v.currentTime / dur).toFixed(2) + '%' : '0';
    };
    const toggle = () => (v.paused ? v.play().catch(() => {}) : v.pause());
    playBtn.addEventListener('click', e => { e.stopPropagation(); toggle(); });
    stage.addEventListener('click', e => { if (!e.target.closest('.bar')) toggle(); });
    const seekAt = e => {
      const r = track.getBoundingClientRect(), dur = v.duration;
      if (Number.isFinite(dur) && r.width) v.currentTime = Math.max(0, Math.min(dur, (e.clientX - r.left) / r.width * dur));
    };
    track.addEventListener('pointerdown', e => { e.stopPropagation(); track.setPointerCapture(e.pointerId); seekAt(e); });
    track.addEventListener('pointermove', e => { if (track.hasPointerCapture(e.pointerId)) seekAt(e); });
    const dmBtn = d.querySelector('.dm');
    const setDm = onNow => { pip.dm = onNow; dmBtn.setAttribute('aria-pressed', String(onNow)); if (!onNow) pip.ctx.clearRect(0, 0, canvas.width, canvas.height); };
    dmBtn.addEventListener('click', e => { e.stopPropagation(); setDm(!pip.dm); });
    d.querySelector('.back').addEventListener('click', e => { e.stopPropagation(); closePip(); });
    d.addEventListener('keydown', e => {
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); toggle(); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); v.currentTime = Math.max(0, v.currentTime + (e.key === 'ArrowRight' ? 5 : -5)); }
      else if (e.key === 'd' || e.key === 'D') setDm(!pip.dm);
    });
    for (const type of ['play', 'pause', 'timeupdate', 'durationchange']) v.addEventListener(type, syncBar, {signal: (pip.abort = new AbortController()).signal});
    syncBar();
    win.addEventListener('pagehide', () => closePip(true), {once: true});
    const note = text => { msg.textContent = text; msg.toggleAttribute('data-on', !!text); };
    note('弹幕加载中…');
    loadDanmaku(key).then(list => {
      if (!pip || pip.key !== key) return;
      pip.list = list; pip.st = null;
      note(list.length ? '' : '这个视频暂时没有可显示的弹幕');
      if (!list.length) setTimeout(() => note(''), 2600);
    }, () => { if (pip) { note('弹幕没有加载出来'); setTimeout(() => note(''), 2600); } });
    pip.frame = win.requestAnimationFrame(drawDanmaku);
    syncButton();
  }
  const sprites = new WeakMap();
  let probe = null;
  function sprite(d, fs, dpr) {
    let s = sprites.get(d);
    if (s && s.fs === fs && s.dpr === dpr) return s;
    const size = Math.round(fs * Math.min(1.3, Math.max(0.8, d.size / 25)));
    const font = `600 ${size}px -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif`;
    probe ||= new OffscreenCanvas(1, 1).getContext('2d');
    probe.font = font;
    const w = Math.ceil(probe.measureText(d.text).width) + 4, h = Math.ceil(size * 1.3);
    const c = new OffscreenCanvas(Math.max(1, Math.round(w * dpr)), Math.max(1, Math.round(h * dpr))), g = c.getContext('2d');
    g.scale(dpr, dpr); g.font = font; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.lineWidth = Math.max(2, size / 8); g.strokeStyle = 'rgba(0,0,0,.62)'; g.strokeText(d.text, 2, h / 2);
    g.fillStyle = d.color; g.fillText(d.text, 2, h / 2);
    s = {c, w, h, fs, dpr};
    sprites.set(d, s);
    return s;
  }
  function drawDanmaku() {
    const p = pip;
    if (!p) return;
    p.frame = p.win.requestAnimationFrame(drawDanmaku);
    const {v, canvas, ctx} = p, dpr = p.win.devicePixelRatio || 1;
    const W = p.stage.clientWidth, H = p.stage.clientHeight;
    if (!W || !H) return;
    const fs = Math.round(Math.min(26, Math.max(14, H / 15)));
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr) || !p.st || p.st.fs !== fs) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      p.st = core.stage(W, H, {lineHeight: Math.round(fs * 1.32)}); p.st.fs = fs;
      p.active = []; p.idx = core.after(p.list, v.currentTime); p.drawn = '';
    }
    // The video clock moves once per decoded frame; between frames it is carried on by the wall clock, so the rolling
    // text moves at the screen's rate (never backwards over a small step, a seek still jumps).
    const raw = v.currentTime, wall = performance.now();
    if (raw !== p.raw) { p.raw = raw; p.rawAt = wall; }
    let now = v.paused || v.seeking ? raw : raw + Math.min(0.12, (wall - p.rawAt) / 1000 * (v.playbackRate || 1));
    if (!v.paused && now < p.last && p.last - now < 0.2) now = p.last;
    if (p.drawn === `${now}|${p.dm}|${p.list.length}`) return;   // paused: the last frame stands
    if (now < p.last - 0.25 || now > p.last + 1.5) { p.active = []; p.st = core.stage(W, H, {lineHeight: Math.round(fs * 1.32)}); p.st.fs = fs; p.idx = core.after(p.list, now); }
    p.last = now;
    p.drawn = `${now}|${p.dm}|${p.list.length}`;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!p.dm) return;
    while (p.idx < p.list.length && p.list[p.idx].t <= now) {
      const d = p.list[p.idx++];
      if (now - d.t > 0.6) continue;
      const s = sprite(d, fs, dpr), it = {mode: d.mode, w: s.w, s};
      if (core.place(p.st, it, now) >= 0) p.active.push(it);
    }
    ctx.globalAlpha = 0.92;
    let keep = 0;
    for (const it of p.active) {
      const pos = core.position(p.st, it, now);
      if (!pos) continue;
      p.active[keep++] = it;
      ctx.drawImage(it.s.c, Math.round(pos.x * dpr), Math.round(pos.y * dpr));
    }
    p.active.length = keep;
  }
  function closePip(fromWindow = false) {
    const p = pip;
    if (!p) return;
    pip = null;
    p.win.cancelAnimationFrame?.(p.frame);
    p.abort?.abort();
    const {v, home} = p, playing = !v.paused;
    if (home.parent?.isConnected) home.parent.insertBefore(v, home.next?.parentNode === home.parent ? home.next : null);
    if (playing && v.paused) v.play().catch(() => {});
    p.ph?.remove();
    if (!fromWindow) try { p.win.close(); } catch (_) { /* already closing */ }
    syncButton(); renderMenu();
  }

  /* ---------- wiring ---------- */
  function bindVideo(v) {
    if (v === video) return;
    if (pip && v !== pip.v) closePip();
    resetZoom(); zoom = null;
    video = v;
    setAb(core.abIdle());
    if (v) {
      const sig = (bindVideo.ctl?.abort(), bindVideo.ctl = new AbortController()).signal;
      v.addEventListener('durationchange', drawMarks, {signal: sig});
      v.addEventListener('play', () => { if (ab.status === 'active') loopStep(); }, {signal: sig});
      v.addEventListener('seeked', () => { if (ab.status === 'active') loopStep(); }, {signal: sig});
    }
  }
  function check() {
    if (!on) return;
    const k = core.mediaKey(location.href);
    if (k !== key) {
      key = k; noting = false;
      setAb(core.abIdle());
      if (pip && pip.key !== k) closePip();
      if (cinema) setCinema(false);
      loadMarks();
    }
    const v = pip ? pip.v : findVideo();
    bindVideo(v);
    if (!pip) mountButton();
    if (marks && !marks.h.isConnected) drawMarks();
    if (menuOpen) refreshMenu();
  }
  function start() {
    if (on) return;
    on = true;
    addEventListener('wheel', onWheel, {capture: true, passive: false});
    addEventListener('pointerdown', onPointerDown, true);
    addEventListener('pointermove', onPointerMove, true);
    addEventListener('pointerup', onPointerUp, true);
    addEventListener('pointercancel', onPointerUp, true);
    addEventListener('click', onClick, true);
    addEventListener('dblclick', onDblClick, true);
    addEventListener('keydown', onKey, true);
    addEventListener('keyup', onKey, true);
    check();
    tick = setInterval(() => { if (!doc.hidden || pip) check(); }, 1000);
  }
  function stop() {
    if (!on) return;
    on = false;
    clearInterval(tick);
    for (const [type, fn] of [['wheel', onWheel], ['pointerdown', onPointerDown], ['pointermove', onPointerMove], ['pointerup', onPointerUp], ['pointercancel', onPointerUp], ['click', onClick], ['dblclick', onDblClick], ['keydown', onKey], ['keyup', onKey]]) removeEventListener(type, fn, true);
    closePip(); resetZoom(); setCinema(false); setAb(core.abIdle()); clearStitch();
    toggleMenu(false);
    for (const h of [button?.h, menu?.h, marks?.h]) h?.remove();
    button = menu = marks = null; video = null; key = '';
  }
  let loaded = false;
  const want = () => loaded && prefs.slateTools !== false && (!ui?.isSlate || ui.isSlate());
  const sync = () => (want() ? start() : stop());
  chrome.storage.sync.get(prefs).then(v => { Object.assign(prefs, v); loaded = true; sync(); }).catch(() => {});
  ui?.onSlate?.(() => sync());
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !Object.keys(changes).some(k => k in prefs)) return;
    for (const k of Object.keys(prefs)) if (changes[k]) prefs[k] = changes[k].newValue ?? prefs[k];
    sync();
    if (menuOpen) renderMenu();
  });
  addEventListener('pagehide', () => { if (pip) closePip(); });
  root.__BTR_LIFECYCLE__?.onRoute?.(() => setTimeout(check, 0));
  root.__BTR_CINEMA__ = Object.freeze({open: () => toggleMenu(true), snap, pip: () => (pip ? closePip() : openPip())});
})(globalThis);
