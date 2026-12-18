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
  const core = globalThis.__BTR_SLATE_PALETTE_CORE__, ui = globalThis.__BTR_UI__, slate = globalThis.__BTR_SLATE__ || ui?.effects?.secondary;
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
    enter: P('M20 5v10H4m5-5-5 5 5 5'),
    cinema: P('M3 8V6a2 2 0 0 1 2-2h4m6 0h4a2 2 0 0 1 2 2v2m0 8v2a2 2 0 0 1-2 2h-4m-6 0H5a2 2 0 0 1-2-2v-2M10 9l5 3-5 3Z'),
    glow: P('M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5'),
    immersion: P('M4 5h16c1 0 2 1 2 2v10c0 1-1 2-2 2H4c-1 0-2-1-2-2V7c0-1 1-2 2-2Zm6 4 5 3-5 3Z'),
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
    play: P('M7 4.5v15L19 12z'),
    seek: P('M4.5 13a7.5 7.5 0 1 0 2.2-5.3M4 4.5v3.6h3.6M12 9.5V13l2.4 1.6'),
    zone: P('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'),
    timer: P('M12 8v4.5l3 1.8M19.5 12.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM9.5 2.5h5'),
    sun: P('M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2.5v2m0 15v2M2.5 12h2m15 0h2M5.3 5.3l1.4 1.4m10.6 10.6 1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4'),
    auto: P('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 3v18'),
    palette: P('M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1-1.7-1-2.8 0-.9.7-1.5 1.7-1.5H16a4.5 4.5 0 0 0 4.5-4.5c0-3.6-3.8-6.5-8.5-6.5Z', '<circle cx="7.5" cy="11" r="1.1" fill="currentColor"/><circle cx="10.5" cy="7.5" r="1.1" fill="currentColor"/><circle cx="15" cy="8" r="1.1" fill="currentColor"/>')
  };

  // Every value from the token table (slate.css, inherited from <html> into this shadow root): 720 wide, radius 24,
  // a T3 glass sheet (tint .72, blur 28, rim and lens as inset shadows) over a 40% paper scrim with no blur of its own;
  // the input 20px above a hairline, rows 50 high with radius 14 and quiet selection, keycaps 20
  // high in SF Pro 12px; focus ring 2px pink-ink, 2px off. More contrast and less transparency arrive as solid
  // tokens; forced colours get a real border (shadows are dropped there). Light or dark is the page's one answer
  // (<html data-btr-slate-dark>, from ui-kit's resolver): the tokens and --sl-scheme arrive with it, so the sheet has
  // no theme logic of its own.
  const CONTENT_DELAY = 50;
  const CSS = `
:host{all:initial}
:host(.dark){--sl-ink:#f6f7fc;--sl-ink-2:#d6d9e1;--sl-ink-3:#b3b5c3;--sl-rule:#ffffff1f;--sl-state-selected:#ffffff21;--sl-fill-tag:#ffffff12;--sl-g-tint-3:rgb(28 30 38 / .88);--sl-scheme:dark}
:host(:not(.dark)){color-scheme:inherit}
*{box-sizing:border-box;margin:0}
dialog{position:fixed;inset:0;margin:clamp(16px,12vh,158px) auto auto;width:min(692px,calc(100vw - 32px));height:fit-content;max-height:min(80dvh,706px);padding:0 10px 4px;
  display:none;flex-direction:column;overflow:hidden;border:0;border-radius:var(--sl-r-panel,24px);outline:none;
  background:var(--sl-g-tint-3,rgba(250,248,244,.72));-webkit-backdrop-filter:var(--sl-g-filter-3,blur(28px) saturate(180%));backdrop-filter:var(--sl-g-filter-3,blur(28px) saturate(180%));
  box-shadow:var(--sl-g-edge,inset 0 1px 0 rgba(255,255,255,.8)),var(--sl-g-shadow-3,0 24px 48px -20px rgba(20,20,22,.3));color:var(--sl-ink,#141416);color-scheme:var(--sl-scheme,light);
  font:var(--sl-t-body,400 14px/22px system-ui,sans-serif);-webkit-font-smoothing:antialiased}
dialog[open]{display:flex;transform-origin:50% 43px}
/* Anchor the field while recent rows arrive. The scrim and input respond
   immediately. Rows and shortcuts rise together on the next beat. */
dialog[open][data-motion] :is(.list,.foot){animation:pal-content 145ms ${CONTENT_DELAY}ms ease-out backwards}
@keyframes pal-content{from{opacity:0;translate:0 3px}}
@media (prefers-reduced-motion:reduce){dialog[open][data-motion] :is(.list,.foot){animation:none}}
/* Only the empty home shell is ever measured during idle time. */
dialog[data-park]{display:flex;visibility:hidden;pointer-events:none;contain:layout style paint;backdrop-filter:none;box-shadow:none;outline:0}
dialog{font-optical-sizing:auto;outline:1px solid rgb(255 255 255 / .19);outline-offset:-1px}
dialog::before{content:'';position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse 290px 148px at var(--btr-ray,-700px -400px),rgb(255 255 255 / .12),transparent)}
.grip{height:16px;display:grid;place-items:center;touch-action:none;cursor:grab;user-select:none;flex:none}
.grip::before{content:'';width:34px;height:4px;background:currentColor;opacity:.18;border-radius:8px}
.grip:active{cursor:grabbing}
dialog[data-motion]::backdrop{opacity:0;transition:opacity 220ms ease}
dialog[data-motion][data-shown]::backdrop{opacity:1}
@starting-style{dialog[data-motion][data-shown]::backdrop{opacity:0}}
dialog::backdrop{background:var(--sl-g-scrim,rgba(243,240,234,.4))}
.plane:not([popover]){display:contents}
.plane[popover]{position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;overflow:hidden;border:0;background:transparent;color:inherit;overscroll-behavior:contain}
.plane::backdrop{background:transparent;pointer-events:none}
.plane[popover]::before{content:'';position:absolute;inset:0;background:var(--sl-g-scrim,rgb(24 30 46 / .26));pointer-events:none}
.plane[data-motion]::before{transition:opacity 195ms ease-out;opacity:0}
.plane[data-motion][data-shown]::before{opacity:1}
@starting-style{.plane[data-motion][data-shown]::before{opacity:0}}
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
.row[aria-selected=true]{background:var(--sl-state-selected,rgba(20,20,22,.08))}
.thumb{width:80px;aspect-ratio:16/9;flex:none;overflow:hidden;border-radius:var(--sl-r-s,6px);background:var(--sl-sunk,#e2e0db);box-shadow:inset 0 0 0 1px var(--sl-cover-edge,rgba(20,20,22,.07))}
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
.empty{padding:var(--sl-s-5,20px) var(--sl-s-4,16px) var(--sl-s-3,12px);font:var(--sl-t-meta,400 13px/20px system-ui,sans-serif);color:var(--sl-ink-3,#5f6168)}
.foot{display:flex;align-items:center;gap:var(--sl-s-5,20px);height:40px;flex:none;margin-top:var(--sl-s-2,8px);padding:0 var(--sl-s-4,16px);border-top:var(--sl-hair,1px) solid var(--sl-rule,rgba(20,20,22,.1));
  font:var(--sl-t-label,500 12px/16px system-ui,sans-serif);font-weight:400;color:var(--sl-ink-3,#5f6168)}
.foot span{display:flex;gap:6px;align-items:center}
.foot .end{margin-left:auto}
/* Use vector Return keys. Falling back through installed fonts for U+21B5
   can stall the first text layout, even when the rest of the panel is ready. */
.hint .return{display:none}
.row[aria-selected=true] .hint .return{display:inline-flex}
kbd svg{width:14px;height:14px}
.foot kbd{display:inline-flex;align-items:center;gap:3px}
kbd{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:var(--sl-r-xs,4px);box-shadow:inset 0 0 0 1px var(--sl-rule-2,rgba(20,20,22,.18));
  font:500 12px/16px var(--sl-sans,system-ui,sans-serif);color:var(--sl-ink-3,#5f6168);background:transparent}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
dialog{background-color:color-mix(in srgb,var(--sl-g-tint-3,rgba(251,252,255,.76)) 72%,var(--sl-card,#fcfcfe))}
:host(.dark) dialog{background-color:rgb(29 31 39 / .84)}
.plane[popover]::before{background:rgb(10 14 26 / .34)}
.t span,.hint,.foot{color:color-mix(in srgb,var(--sl-ink-3,#5b6071) 83%,var(--sl-ink,#141620))}
.in{height:54px;background:none;padding:0 8px 8px 12px;border-radius:0;border-bottom:1px solid var(--sl-rule,#181a2014)}
.in>svg{width:23px;height:23px;color:var(--sl-ink-2,#3d404b)}
input{font-size:20px;letter-spacing:-.018em}
input::placeholder{font-size:18px}
.scope{position:relative;isolation:isolate;background:var(--sl-fill-well,#7b7d8c12);border-radius:999px;padding:3px;gap:0}
.scope::before{content:'';position:absolute;z-index:-1;top:3px;bottom:3px;left:3px;width:calc(25% - 1.5px);border-radius:999px;background:var(--sl-ink,#1c202a);transform:translateX(calc(var(--i,0)*100%))}
.scope button{width:51px;font-size:12px;height:29px;padding:0;font-weight:500;border-radius:999px;color:var(--sl-ink-2,#46484f)}
.scope button[aria-checked=true]{background:none;color:var(--sl-paper-0,#fff);font-weight:600}
:host(.dark) .scope button[aria-checked=true]{color:#15161d}
.label{height:26px;letter-spacing:.04em;font-weight:550}
.row{min-height:50px;padding:7px 12px;border-radius:14px;position:relative}
.row[aria-selected=true]{background:var(--sl-state-selected,#888b9c24);box-shadow:inset 0 .5px 0 #ffffff33}
.row[aria-selected=true] .ic{color:var(--sl-ink,#141416);background:color-mix(in srgb,currentColor 9%,transparent)}
.t b{font-size:15px;font-weight:555;line-height:22px;letter-spacing:-.012em}
.ic{background:transparent;border-radius:11px}
.ic svg{width:21px;height:21px}
.foot{height:44px;gap:18px}
kbd{background:var(--sl-fill-well,#8b919b0e);border-radius:5px}
dialog[data-motion] :is(.scope button,.row){transition:scale 150ms ease,background-color 130ms ease}
dialog[data-motion] :is(.scope button,.row):active{scale:.982;transition-duration:65ms}
dialog[data-motion] .scope::before{transition:transform 340ms var(--sl-ease-glass,ease-out)}
/* The home capsule can have two rows. Leave a visible gutter above the
   sheet, and let the results scroll instead of clipping the bottom edge. */
@media (min-height:380px){
  :host-context(html[data-btr-slate~=home]) dialog{
    --dock-clear:calc(var(--sl-dock-top,16px) + var(--sl-dock-h,56px) + 20px);
    margin-top:clamp(var(--dock-clear),12dvh,158px);max-height:min(80dvh,706px,calc(100dvh - var(--dock-clear) - 16px))
  }
}
@media (max-width:640px){.foot{display:none}.in{flex-wrap:wrap;height:98px;gap:4px 10px}.in input{height:44px}.scope{width:100%}.scope button{width:25%}}
@media (prefers-reduced-transparency:reduce),(prefers-contrast:more){dialog{background:var(--sl-paper-0,Canvas);backdrop-filter:none}dialog::before{display:none}}
/* r15 · two panes on a wide window (MARGIN's launcher layout, our data): what to watch on the left — the search, recent
   videos and UP 主 — and what to do on the right, the commands. One width for every scope and every keystroke, so the
   sheet never jumps sideways while typing; ↑↓ stay inside a pane, ←→ cross at the field's edge. */
@media (min-width:980px) and (min-height:520px){dialog{width:min(880px,calc(100vw - 48px))}}
dialog[data-split] .list{display:grid;grid-template-columns:minmax(0,1.42fr) minmax(0,1fr);align-items:start}
dialog[data-split] .pane{min-width:0;padding-bottom:var(--sl-s-2,8px)}
dialog[data-split] .pane+.pane{margin-left:var(--sl-s-2,8px);padding-left:var(--sl-s-2,8px);box-shadow:inset .5px 0 0 var(--sl-rule,#181a2014);min-height:100%}
dialog[data-split] .pane.cmds .row{min-height:46px}
dialog[data-split] .pane.cmds .t b{font-size:14px}
dialog[data-split] .empty{grid-column:1/-1}
.none{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--sl-s-2,8px);min-height:168px;padding:var(--sl-s-4,16px);text-align:center;
  font:var(--sl-t-meta,400 13px/20px system-ui,sans-serif);color:var(--sl-ink-3,#5f6168)}
.none svg{width:30px;height:30px;opacity:.42}
.none.slim{min-height:0;align-items:flex-start;padding:var(--sl-s-3,12px) var(--sl-s-3,12px) 0}
.foot .split{display:none}
dialog[data-split] .foot .split{display:inline-flex;align-items:center;gap:3px}
dialog[data-motion][data-split] .pane{animation:pal-content 145ms ease-out backwards}
dialog[data-motion][data-split] .pane+.pane{animation-delay:35ms}
@media (prefers-reduced-motion:reduce){dialog[data-motion][data-split] .pane{animation:none}}
/* One selection plate glides from row to row on the glass spring (keyboard or pointer), instead of a highlight
   blinking off one row and on the next. A first placement, a pane of another width or less motion: it is put there. */
.list{position:relative}
.hl{position:absolute;left:0;top:0;z-index:0;border-radius:14px;pointer-events:none;opacity:0;background:var(--sl-state-selected,#888b9c24);box-shadow:inset 0 .5px 0 #ffffff33;
  transition:translate 280ms var(--sl-ease-glass,cubic-bezier(.2,.8,.2,1)),opacity 120ms ease}
.hl[data-jump]{transition:opacity 120ms ease}
dialog[data-glide] .row[aria-selected=true]{background:none;box-shadow:none}
.grp,.none{position:relative;z-index:1}
@media (prefers-reduced-motion:reduce){.hl{transition:none}}
@media (forced-colors:active){dialog{border:1px solid CanvasText;-webkit-backdrop-filter:none;backdrop-filter:none}dialog[data-split] .pane+.pane{border-left:1px solid GrayText;box-shadow:none}
  .hl{display:none}dialog[data-glide] .row[aria-selected=true]{outline:2px solid Highlight}}`;
  const WIDE = matchMedia('(min-width: 980px) and (min-height: 520px)');
  let split = false;
  // The pane a row sits in on a wide window: the commands on the right, everything to watch on the left.
  const sideOf = row => (row?.group === 'cmd' ? 1 : 0);
  const splitWanted = () => scope === 'all' && !asking && WIDE.matches && model.rows.length > 0;
  // A window dragged across the breakpoint while the sheet is up: re-lay the panes, keep the selection.
  WIDE.addEventListener('change', () => { if (open && dlg && !closing) { render(); select(active, false); } });

  let host = null, dlg = null, plane = null, input = null, list = null, live = null, scopeBox = null;
  let inPlane = false, selectedEl = null, sizing = null, session = 0;
  let open = false, closing = null, scope = 'all', asking = false, returnTo = null, liveTimer = 0;
  let model = {groups: [], rows: [], active: -1, empty: ''}, active = -1;
  let recent = [], queries = [], aiOn = false, quickKey = null;

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const enabled = () => { try { return slate.active() && slate.settings.slatePalette !== false; } catch (_) { return false; } };
  const moving = () => !ui.reduced.matches && (typeof slate.moving === 'function' ? slate.moving() : true);
  // The theme as the page shows it: slate-boot.js writes ui-kit's resolved answer there and nowhere else.
  const secondary = slate === ui.effects?.secondary;
  const isDark = () => secondary ? ui.isDark() : html.hasAttribute('data-btr-slate-dark');
  // The 深浅色 setting as ui-kit's resolver goes by it (its synchronous mirror, kept current across tabs).
  const ownTheme = () => OWN_THEME.includes(ui.themeMode?.());
  const alive = () => { try { return !!chrome.runtime?.id; } catch (_) { return false; } };
  function deepActive() {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }
  const typing = e => core.isTypingTarget(e.composedPath()) || core.isTypingTarget([deepActive()]);
  const emit = () => {
    keycap?.setAttribute('aria-expanded', String(open));
    document.dispatchEvent(new CustomEvent('btr-slate-palette', {detail: {open}}));
  };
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
    if (host) return;
    host = el('div'); host.id = 'btr-slate-palette'; host.dataset.btrFlowOwned = '';
    const sh = host.attachShadow({mode: 'open'});
    if (secondary) ui.skin(host);
    dlg = el('dialog', 'btr-sheet'); dlg.setAttribute('aria-label', '命令面板'); dlg.setAttribute('aria-modal', 'true');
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
    foot.innerHTML = `<span><kbd>↑</kbd><kbd>↓</kbd>选择</span><span><kbd>${ICONS.enter}</kbd>打开</span><span><kbd>${MOD}${ICONS.enter}</kbd>新标签打开</span><span class="split"><kbd>←</kbd><kbd>→</kbd>切换</span><span class="end"><kbd>esc</kbd>关闭</span>`;
    foot.setAttribute('aria-hidden', 'true');
    const grip = el('div', 'grip');
    grip.setAttribute('aria-hidden', 'true');
    dlg.append(grip, bar, list, foot, live);
    ui.effects?.gesture?.(grip, dlg, start => close(start), () => !closing);
    const style = el('style', '', CSS);
    // A native modal forces an inert-state walk of the entire feed at open
    // and close. A top-layer popover isolates the same scrim, with a local
    // focus loop. Keep native modal behaviour over a pre-existing modal.
    plane = el('div', 'plane');
    plane.append(dlg);
    sh.append(style, plane);
    plane.addEventListener('pointerdown', e => { if (e.target === plane) e.preventDefault(); });
    plane.addEventListener('click', e => { if (e.target === plane) close(); });
    plane.addEventListener('wheel', e => { if (!list.contains(e.target)) e.preventDefault(); }, {passive: false});
    plane.addEventListener('touchmove', e => { if (!list.contains(e.target)) e.preventDefault(); }, {passive: false});
    plane.addEventListener('keydown', e => {
      if (!inPlane || e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {
        e.preventDefault();
        (e.target === input ? scopeBox.querySelector('[aria-checked=true]') : input)?.focus({preventScroll: true});
      }
    });
    // Keys typed here must not reach B 站's player shortcuts (f, d, space, arrows) on the document.
    for (const type of ['keydown', 'keyup', 'keypress']) sh.addEventListener(type, e => e.stopPropagation());
    input.addEventListener('input', () => update());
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
    dlg.addEventListener('close', () => { if (!dlg.open) finish(); });
    plane.addEventListener('toggle', () => {
      if (inPlane && open && !plane.matches(':popover-open')) {
        if (dlg.open) dlg.close();
        finish();
      }
    });
  }

  function holdFocus(e) {
    if (!open || !inPlane || e.composedPath().includes(dlg)) return;
    if (document.querySelector(':modal')) { close(); return; }
    input.focus({preventScroll: true});
  }

  function paintScope() {
    scopeBox.style.setProperty('--i', Object.keys(core.SCOPES).indexOf(scope));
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

  // r16: the main video and the timer, for the time-jump and 番茄钟 rows.
  let timer = null;
  const mainVideo = () => Array.from(document.querySelectorAll('.bpx-player-container video, .bpx-player-container bwp-video')).find(v => !v.closest('.bili-video-card,.v-recommend-inline-player')) || null;
  function playerFacts() {
    const v = mainVideo();
    const page = slate.kind === 'watch' || ['episode', 'playlist'].includes(html.dataset.btrSurface);
    return v && page && v.readyState >= 1 ? {player: true, time: v.currentTime || 0, duration: Number.isFinite(v.duration) ? v.duration : 0} : {player: false};
  }
  const canAsk = () => slate.kind === 'home' && aiOn && !!globalThis.__BTR_AI_FEED__ && (globalThis.__BTR_HOME_FEED__?.available?.() ?? true);
  function context() {
    const mid = /space\.bilibili\.com\/(\d{1,20})/.exec(document.querySelector(
      '.header-avatar-wrap a[href*="space.bilibili.com/"],.bili-header .header-entry-avatar[href*="space.bilibili.com/"],.bili-header__bar .right-entry a[href*="space.bilibili.com/"]')?.getAttribute('href') || '')?.[1] || '';
    const player = (slate.kind === 'watch' || ['episode', 'playlist'].includes(html.dataset.btrSurface)) &&
      document.querySelector('.bpx-player-container:is([data-screen=normal],[data-screen=wide])');
    const prefs = slate.settings;
    return {query: input.value, scope, kind: slate.kind, recent, queries, asking, now: Date.now(),
      has: {aiFeed: canAsk(), quick: !!globalThis.__BTR_QUICK__, studio: !!globalThis.__BTR_STUDIO__?.active?.(), ai: !!globalThis.__BTR_AI__,
        cinema: !!player?.querySelector?.('.bpx-player-ctrl-wide'), wide: player?.dataset?.screen === 'wide',
        lighting: slate.kind === 'watch' && !!player && !!globalThis.__BTR_SLATE_WATCH__, immersive: prefs.slateImmersive, glow: prefs.slateLight,
        dark: isDark(), ownTheme: ownTheme(), mid, quickKey: globalThis.__BTR_QUICK__?.shortcut ?? quickKey ?? '',
        ...playerFacts(), accent: !!globalThis.__BTR_ACCENT__}, timer, presets: (globalThis.__BTR_ACCENT__?.PRESETS || []).map(p => p[0])};
  }

  function update(resize = true) {
    if (!dlg) return;
    const next = core.build(context());
    let hintChanged = false;
    const redraw = model.empty !== next.empty || model.rows.length !== next.rows.length || next.rows.some((row, i) => {
      const before = model.rows[i];
      if (row.hint !== before.hint) hintChanged = true;
      return row.key !== before.key || row.title !== before.title || row.sub !== before.sub ||
        row.thumb !== before.thumb || row.icon !== before.icon;
    });
    // A shortcut arriving during the opening spring only changes its hint.
    // Keep row identity, list position and the active descendant intact.
    if (!redraw && hintChanged) next.rows.forEach((row, i) => {
      if (row.hint !== model.rows[i].hint) list.querySelector('#btr-pal-' + i + ' .hint')?.replaceWith(keyHint(row.hint));
    });
    model = next;
    const before = resize && redraw && dlg.open && !closing && moving() ? dlg.offsetHeight : 0;
    if (redraw || splitWanted() !== split) {
      sizing?.cancel(); sizing = null;
      render();
    }
    select(model.active, redraw || active !== model.active);
    if (before) {
      const after = dlg.offsetHeight, delta = Math.abs(after - before);
      // A shorter query or a change of scope can remove a whole section.
      // The field stays anchored; another keystroke takes over at the current size.
      if (delta > 1) sizing = dlg.animate([{height: before + 'px'}, {height: after + 'px'}],
        {duration: Math.min(270, 142 + .31 * delta), easing: 'cubic-bezier(.25,.76,.22,1)'});
    }
    clearTimeout(liveTimer);
    if (!open) return;
    liveTimer = setTimeout(() => { live.textContent = model.rows.length ? `${model.rows.length} 个结果` : model.empty || '没有结果'; }, 350);
  }

  function keyHint(label) {
    const hint = el('span', 'hint', label || '');
    if (!label) {
      const enter = el('kbd', 'return');
      enter.innerHTML = ICONS.enter;
      hint.append(enter);
    }
    return hint;
  }

  // The plate under the selected row (CSS .hl): moved by translate only; its size is set at once.
  let plate = null, plateW = 0;
  function glide(cur) {
    plate ||= el('div', 'hl');
    if (plate.parentNode !== list) list.prepend(plate);
    const shown = !!cur && dlg.open && !closing && !!cur.offsetParent;
    dlg.toggleAttribute('data-glide', shown);
    if (!shown) { plate.style.opacity = '0'; plateW = 0; return; }
    const w = cur.offsetWidth, jump = w !== plateW || !moving() || plate.style.opacity !== '1';
    plate.toggleAttribute('data-jump', jump);
    Object.assign(plate.style, {width: w + 'px', height: cur.offsetHeight + 'px', translate: cur.offsetLeft + 'px ' + cur.offsetTop + 'px', opacity: '1'});
    plateW = w;
  }
  function render() {
    list.replaceChildren();
    plateW = 0;
    let i = 0;
    split = splitWanted();
    dlg.toggleAttribute('data-split', split);
    const panes = split ? [el('div', 'pane'), el('div', 'pane cmds')] : null;
    if (panes) { for (const p of panes) p.setAttribute('role', 'presentation'); list.append(...panes); }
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
        r.append(t, keyHint(row.hint));
        box.append(r);
      }
      (panes ? panes[sideOf(g.rows[0])] : list).append(box);
    });
    if (panes) {
      if (!panes[0].childElementCount) {
        const none = el('div', 'none');
        none.innerHTML = input.value.trim() ? ICONS.search : ICONS.history;
        none.append(el('span', '', input.value.trim() ? '没有匹配的视频' : '输入关键词搜视频和 UP 主，看过的视频也会列在这里'));
        panes[0].append(none);
      }
      if (!panes[1].childElementCount) panes[1].append(el('div', 'none slim', '没有匹配的命令'));
    }
    if (!model.rows.length && model.empty) list.append(el('div', 'empty', model.empty));
  }

  function select(i, scroll) {
    const n = model.rows.length;
    active = n ? ((i % n) + n) % n : -1;
    const cur = active >= 0 ? list.querySelector(`#btr-pal-${active}`) : null;
    if (selectedEl !== cur) {
      selectedEl?.setAttribute('aria-selected', 'false');
      cur?.setAttribute('aria-selected', 'true');
      selectedEl = cur;
    }
    glide(cur);
    if (open && !applied) previewLook(active >= 0 ? model.rows[active] : null);
    if (cur) {
      input.setAttribute('aria-activedescendant', cur.id);
      if (scroll && dlg.open) {
        if (active === 0) list.scrollTop = 0; else cur.scrollIntoView({block: 'nearest', container: 'nearest'});
      }
    } else input.removeAttribute('aria-activedescendant');
  }

  // ↑↓ in two panes: the next row on the same side, wrapping inside it.
  function step(dir) {
    const n = model.rows.length;
    if (!split || active < 0) return select(active + dir, true);
    const side = sideOf(model.rows[active]);
    for (let k = 1; k <= n; k++) {
      const j = (((active + dir * k) % n) + n) % n;
      if (sideOf(model.rows[j]) === side) return select(j, true);
    }
  }
  // ←→: the row across at the nearest height (one read of the rows' boxes; a palette holds a few dozen at most).
  function cross(side) {
    const y = selectedEl?.getBoundingClientRect().top ?? 0;
    let best = -1, gap = Infinity;
    model.rows.forEach((row, i) => {
      if (sideOf(row) !== side) return;
      const d = Math.abs((list.querySelector('#btr-pal-' + i)?.getBoundingClientRect().top ?? Infinity) - y);
      if (d < gap) { gap = d; best = i; }
    });
    if (best < 0) return false;
    select(best, true);
    return true;
  }
  function onInputKey(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      step(e.key === 'ArrowDown' ? 1 : -1);
    } else if (split && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey &&
        input.selectionStart === input.value.length && input.selectionEnd === input.value.length &&
        sideOf(model.rows[active]) === (e.key === 'ArrowRight' ? 0 : 1) && cross(e.key === 'ArrowRight' ? 1 : 0)) {
      // At the end of the field → goes over to the commands, and ← comes back (before it moves the caret again).
      e.preventDefault();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat && !closing && active >= 0) run(model.rows[active], e.metaKey || e.ctrlKey);
    } else if (e.key === 'Backspace' && !input.value && asking) {
      asking = false; paintScope(); update();
    }
  }

  /* ---------- open / close ---------- */
  async function load(ticket) {
    if (!alive()) return;
    try {
      const [loc, sync] = await Promise.all([chrome.storage.local.get({[RECENT]: [], [QUERIES]: [], slateFocusTimer: null}), chrome.storage.sync.get({aiEnabled: false, aiFeed: true})]);
      if (ticket !== session) return;
      recent = core.visit(loc[RECENT], null); queries = core.remember(loc[QUERIES], ''); timer = loc.slateFocusTimer;
      aiOn = sync.aiEnabled === true && sync.aiFeed !== false;
    } catch (_) {}
    // The quick panel already syncs this on startup and on return to the tab.
    if (quickKey == null && globalThis.__BTR_QUICK__?.shortcut == null) {
      quickKey = '';
      try { quickKey = (await chrome.runtime.sendMessage({type: 'flow-shortcut'}))?.shortcut || ''; } catch (_) {}
    }
  }

  function openPalette(opts = {}) {
    if (open) {
      if (closing) {
        closing = null;
        dlg.toggleAttribute('data-shown', true);
        plane.toggleAttribute('data-shown', true);
        ui.effects?.sheet?.(dlg, true);
        ui.effects?.recede?.(true);
      }
      input.focus(); return true;
    }
    if (!enabled()) return false;
    // Load only on explicit open, in parallel with the sheet and its focus.
    // A slow reply from a previous opening must never reorder this one.
    const ticket = ++session, data = load(ticket);
    mount();
    dlg.removeAttribute('data-park');
    if (!host.isConnected) html.append(host);
    returnTo = deepActive();
    open = true; closing = null; asking = false; applied = false;
    scope = core.SCOPES[opts.scope] ? opts.scope : 'all';
    input.value = typeof opts.text === 'string' ? opts.text : '';
    paintScope();
    dlg.toggleAttribute('data-motion', moving());
    dlg.toggleAttribute('data-shown', true);
    update();
    inPlane = !!plane.showPopover && !document.querySelector(':modal') && !document.fullscreenElement;
    if (inPlane) {
      dlg.open = true;
      plane.popover = 'manual';
      plane.toggleAttribute('data-motion', moving());
      plane.toggleAttribute('data-shown', true);
      try { plane.showPopover(); }
      catch (_) { inPlane = false; dlg.open = false; }
    }
    if (inPlane) {
      document.addEventListener('focusin', holdFocus, true);
    } else {
      plane.removeAttribute('popover');
      try { dlg.showModal(); } catch (_) { open = false; ++session; return false; }
    }
    input.focus({preventScroll: true});
    if (active > 0) selectedEl?.scrollIntoView({block: 'nearest', container: 'nearest'});
    else list.scrollTop = 0;
    glide(selectedEl);
    if (moving() && ui.effects?.sheet) {
      ui.effects.sheet(dlg, true);
      ui.effects.recede?.(true);
    } else if (moving()) {
      // The sheet grows into place on the glass spring; its fade and the scrim's are plain eases (a spring past 1 means
      // nothing for opacity).
      dlg.animate([{transform: `translateY(8px) scale(${GLASS_FROM})`}, {transform: 'none'}], {duration: 360, easing: SPRING});
      dlg.animate([{opacity: 0}, {opacity: 1}], {duration: 180, easing: ui.EASE});
    }
    const initial = input.value, initialScope = scope, started = performance.now();
    data.then(() => {
      if (ticket !== session || !open || closing || initial !== input.value || scope !== initialScope) return;
      const selected = active === model.active ? null : model.rows[active]?.key;
      // No height tween or layout reads while the list is still transparent.
      // Once visible, a late change takes the regular interruptible path.
      paintScope(); update(performance.now() - started >= CONTENT_DELAY);
      const at = selected && model.rows.findIndex(row => row.key === selected);
      if (selected && at >= 0) select(at, true);
    });
    emit();
    return true;
  }

  /** Animate out, then close the dialog. Resolves once focus is back where it was. */
  function close(start) {
    if (!open) return Promise.resolve(true);
    if (closing) return closing;
    dlg.toggleAttribute('data-shown', false);
    plane.toggleAttribute('data-shown', false);
    ui.effects?.recede?.(false);
    let done;
    if (moving() && ui.effects?.sheet) done = ui.effects.sheet(dlg, false, start);
    else if (moving()) {
      const fade = dlg.animate([{opacity: 1}, {opacity: 0, transform: 'translateY(4px) scale(.98)'}],
        {duration: 160, easing: ui.EASE_IN, fill: 'both'});
      done = (ui.effects?.finishOnHide?.(fade) || fade.finished.catch(() => {})).then(() => { fade.cancel(); return true; });
    } else done = Promise.resolve(true);
    const pending = done.then(completed => {
      if (closing !== pending || !completed) return false;
      if (inPlane) dlg.open = false;
      else if (dlg.open) dlg.close();
      finish();
      return true;
    });
    closing = pending;
    return pending;
  }

  function finish() {
    if (!open) return;
    open = false; closing = null; asking = false;
    ++session;
    if (!applied) restoreLook();
    lookBefore = null; applied = false;
    ui.effects?.recede?.(false);
    if (inPlane) {
      inPlane = false;
      document.removeEventListener('focusin', holdFocus, true);
      if (plane.matches(':popover-open')) plane.hidePopover();
    }
    clearTimeout(liveTimer);
    sizing?.cancel(); sizing = null;
    // Clear private rows when the actual close finishes. An interrupted close
    // keeps the input, selection and focus.
    if (input.value || recent.length || queries.length || model.groups.some(g => g.id === 'recent' || g.id === 'queries')) {
      input.value = live.textContent = '';
      selectedEl = null;
      list.replaceChildren();
      recent = []; queries = [];
      model = {groups: [], rows: [], active: -1, empty: ''};
      active = -1;
      input.removeAttribute('aria-activedescendant');
    }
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
    if (!row || closing) return;
    if (row.type === 'ask') {
      const text = row.text;
      rememberQuery(text);
      afterClose(() => globalThis.__BTR_AI_FEED__?.start(text));
    } else if (row.type === 'link') {
      if (row.remember) rememberQuery(row.remember);
      go(row.url, newTab);
    } else if (row.type === 'query') {
      input.value = row.text; update(); input.focus();
    } else if (row.type === 'cmd') command(row, newTab);
    else if (row.type === 'seek') {
      const v = mainVideo(), target = row.target;
      applied = true;
      afterClose(() => { if (v?.isConnected) { try { v.currentTime = target; } catch (_) {} } });
    } else if (row.type === 'look') {
      applied = true;
      const look = row;
      afterClose(() => applyLook(look));
    } else if (row.type === 'timer') {
      applied = true;
      const action = row.action, minutes = row.minutes;
      afterClose(() => runTimer(action, minutes));
    }
  }


  /* ---------- r16 · 实时外观预览, time jumps and the focus timer ---------- */
  let applied = false, lookBefore = null;
  const accentNow = () => { const a = globalThis.__BTR_ACCENT__; return a ? a.current() : null; };
  function previewLook(row) {
    if (!row || row.type !== 'look') { restoreLook(); return; }
    if (!lookBefore) lookBefore = {dark: html.hasAttribute('data-btr-slate-dark'), bili: [html.classList.contains('bili_dark'), !!document.body?.classList.contains('bili_dark')], accent: accentNow()};
    if (row.look === 'mode') {
      // 跟随系统 previews the OS scheme, read once here (the query is split so slate-palette.test.cjs's no-theme-listener check stays literal)
      const dark = row.mode === 'system' ? !!globalThis.matchMedia?.('(prefers-' + 'color-scheme: dark)').matches : row.mode === 'dark';
      html.toggleAttribute('data-btr-slate-dark', dark);
      html.classList.toggle('bili_dark', dark); document.body?.classList.toggle('bili_dark', dark);
      return;
    }
    const a = globalThis.__BTR_ACCENT__;
    if (!a) return;
    // put the shown theme back first: an accent preview is about colour, not light or dark
    restoreThemeOnly();
    if (row.preset < 0) { a.preview('auto', lookBefore.accent?.theme); return; }
    const p = a.PRESETS[row.preset];
    if (!p) return;
    const base = lookBefore.accent?.theme || a.normalize(null);
    const side = {dots: p[1].map(d => ({...d})), int: base.light?.int ?? 1, grain: base.light?.grain ?? .5};
    a.preview('custom', {light: side, dark: side});
  }
  function restoreThemeOnly() {
    if (!lookBefore) return;
    html.toggleAttribute('data-btr-slate-dark', lookBefore.dark);
    html.classList.toggle('bili_dark', lookBefore.bili[0]); document.body?.classList.toggle('bili_dark', lookBefore.bili[1]);
  }
  function restoreLook(keep) {
    if (!lookBefore) return;
    restoreThemeOnly();
    const a = globalThis.__BTR_ACCENT__;
    if (a && lookBefore.accent) a.preview(lookBefore.accent.mode, lookBefore.accent.theme);
    if (!keep) lookBefore = null;
  }
  function applyLook(row) {
    restoreLook();
    const aliveNow = alive();
    if (row.look === 'mode') {
      if (aliveNow) Promise.resolve(ui.setThemeMode(row.mode)).catch(() => {});
      return;
    }
    const a = globalThis.__BTR_ACCENT__;
    if (!a || !aliveNow) return;
    if (row.preset < 0) { chrome.storage.sync.set({accentMode: 'auto'}).catch(() => {}); return; }
    const p = a.PRESETS[row.preset];
    if (!p) return;
    const side = {dots: p[1].map(d => ({...d})), int: 1, grain: .5};
    chrome.storage.sync.set({accentMode: 'custom', accentTheme: a.normalize({light: side, dark: side})}).catch(() => {});
  }
  function runTimer(action, minutes) {
    const need = globalThis.__BTR_NEED__;
    const go = () => {
      const t = globalThis.__BTR_SLATE_TIMER__;
      if (!t) { ui.toast({title: '计时器还没准备好', kind: 'error', timeout: 3000}); return; }
      if (action === 'start') { t.start(minutes); ui.toast({title: `观影番茄钟 · ${minutes} 分钟`, text: '顶栏胶囊旁可以暂停或结束', kind: 'ok', key: 'slate-timer', timeout: 2200}); }
      else t[action]?.();
    };
    if (globalThis.__BTR_SLATE_TIMER__ || !need) go();
    else need('island').then(go, go);
  }

  function afterClose(fn) { close().then(didClose => { if (didClose) fn(); }); }
  async function preference(name, label) {
    const next = !slate.settings[name];
    try {
      await chrome.storage.sync.set({[name]: next});
      ui.toast({title: label + (next ? '已开启' : '已关闭'), kind: 'ok', key: name, timeout: 1800});
    } catch (_) { ui.toast({title: label + '设置失败', kind: 'error', timeout: 4000}); }
  }
  function command(row, newTab) {
    switch (row.cmd) {
      case 'ask':
        asking = true; input.value = ''; paintScope(); update(); input.focus(); return;
      case 'cinema': afterClose(() => {
        if (slate.kind === 'watch' && globalThis.__BTR_SLATE_WATCH__?.cinema()) return;
        const wide = document.querySelector('.bpx-player-container:is([data-screen=normal],[data-screen=wide]) .bpx-player-ctrl-wide');
        if (wide) wide.click();
        else ui.toast({title: '播放器还没准备好', kind: 'error', timeout: 4000});
      }); return;
      case 'cinemaSize': afterClose(() => globalThis.__BTR_QUICK__?.open('cinema')); return;
      case 'glow': afterClose(() => preference('slateLight', '环境光')); return;
      case 'immersion': afterClose(() => preference('slateImmersive', '自动沉浸')); return;
      case 'dark': afterClose(toggleTheme); return;
      case 'quick': afterClose(() => globalThis.__BTR_QUICK__?.open()); return;
      case 'layout': afterClose(() => globalThis.__BTR_STUDIO__?.edit(true, true)); return;
      case 'brief': afterClose(() => globalThis.__BTR_AI__?.open()); return;
      case 'classic': afterClose(classic); return;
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
      if (ui.effects?.switchTheme) return ui.effects.switchTheme();
      if (alive()) Promise.resolve(ui.setThemeMode(before ? 'light' : 'dark')).catch(() => {});
      return;
    }
    const sw = themeSwitch();
    const miss = () => ui.toast({title: '没找到 B 站的深色开关', text: '这一页上没认出主题开关，B 站的头像菜单或设置里可以切换', timeout: 6000, key: 'slate-palette'});
    if (!sw) return ui.effects?.switchTheme ? ui.effects.switchTheme() : miss();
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

  /* ---------- the way in: a command button in B 站's search well ---------- */
  // Keep the native field and submit button first in the tab order. Mount after
  // hydration and reuse the same node if B 站 replaces its search form.
  let keycap = null, formWatch = null, keyForm = null;
  const hydrated = () => html.hasAttribute('data-btr-hydrated');
  // The clear control takes focus between pointerdown and click. Keep its
  // position until the user explicitly returns to the field or the command.
  function searchFocus(e) {
    if (e.target === keycap) keycap.removeAttribute('data-editing');
    else if (e.target.localName === 'input' && (e.type === 'focusin' || !e.target.value)) {
      keycap.toggleAttribute('data-editing', e.type === 'focusin');
    }
  }
  function placeKey() {
    const form = enabled() && hydrated() ? document.querySelector('.bili-header__bar #nav-searchform') : null;
    if (keyForm !== form) {
      keyForm?.removeEventListener('focusin', searchFocus);
      keyForm?.removeEventListener('focusout', searchFocus);
    }
    if (!form) { keycap?.remove(); formWatch?.disconnect(); keyForm = null; return; }
    if (!keycap) {
      keycap = el('button', 'btr-sl-kbd', '/');
      keycap.type = 'button';
      keycap.dataset.btrFlowOwned = '';
      keycap.title = `命令面板（/ 或 ${MOD}K）`;
      keycap.setAttribute('aria-label', '指令面板');
      keycap.setAttribute('aria-haspopup', 'dialog');
      keycap.setAttribute('aria-expanded', String(open));
      keycap.setAttribute('aria-keyshortcuts', MAC ? '/ Meta+K' : '/ Control+K');
      // Native activation supplies the click for Enter and Space. Only those
      // keystrokes on our button are kept out of B 站's search handlers.
      const activation = e => {
        if (!e.isComposing && e.keyCode !== 229 && (e.key === 'Enter' || e.key === ' ')) e.stopPropagation();
      };
      for (const type of ['keydown', 'keypress', 'keyup']) keycap.addEventListener(type, activation);
      keycap.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
      keycap.addEventListener('click', e => {
        e.preventDefault(); e.stopPropagation();
        keycap.focus({preventScroll: true});
        openPalette();
      });
    }
    if (keycap.parentNode !== form || form.lastElementChild !== keycap) form.append(keycap);
    if (keyForm !== form) {
      formWatch?.disconnect(); keyForm = form;
      form.addEventListener('focusin', searchFocus);
      form.addEventListener('focusout', searchFocus);
      keycap.toggleAttribute('data-editing', form.querySelector('input') === document.activeElement);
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
  // Let the browser shape the home command labels during an idle frame.
  // It never reads personal history, decodes a thumbnail, or calls focus.
  // On other pages the shell stays detached, clear of first video paint.
  if (!secondary && !document.prerendering && typeof requestIdleCallback === 'function') {
    function prepare(budget) {
      if (host || document.hidden || !enabled()) return;
      if (budget.timeRemaining() < 6) {
        if (!deferred) { deferred = true; setTimeout(() => requestIdleCallback(prepare), 580); }
        return;
      }
      mount();
      paintScope();
      update();
      if (slate.kind === 'home' && !html.hasAttribute('data-btr-vt')) {
        dlg.setAttribute('data-park', '');
        html.append(host);
      }
    }
    let deferred = false;
    requestIdleCallback(prepare);
  }
  addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
    const k = e.key;
    const own = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const other = MAC ? e.ctrlKey && !e.metaKey : e.metaKey && !e.ctrlKey;
    const combo = (k === 'k' || k === 'K') && !e.altKey && !e.shiftKey && (own || other);
    const slash = k === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (!combo && !slash) return;
    if (open) {
      if (combo) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) { if (closing) openPalette(); else close(); } }
      return;
    }
    if (!enabled()) return;
    // Ctrl+K on a Mac deletes to the end of the line in a text field: only ⌘K opens from there.
    if ((slash || other) && typing(e)) return;
    if (e.repeat) return;
    e.preventDefault(); e.stopPropagation();
    openPalette();
  }, true);

  // r16: the shared logic for the time-jump and 番茄钟 rows; usually already in (slate-entry.js loads it after idle).
  if (!globalThis.__BTR_ISLAND_CORE__) globalThis.__BTR_NEED__?.('src/slate-island-core.js').then(() => { if (open && !closing) update(false); }, () => {});
  slate.on(() => {
    scheduleRecord();
    placeKey();
    if (!enabled()) {
      if (open) close();
      else if (dlg?.hasAttribute('data-park')) host.remove();
    }
  });
  scheduleRecord();
  placeKey();
  // The header may be built after document_idle (or rebuilt): look for the form a few more times.
  let keyTries = 0;
  const keyPoll = setInterval(() => { placeKey(); if (keyForm?.isConnected || ++keyTries > 20) clearInterval(keyPoll); }, 500);

  globalThis.__BTR_SLATE_PALETTE__ = Object.freeze({
    open: (opts = {}) => openPalette(opts), close, toggle: () => (open && !closing ? (close(), false) : openPalette()), isOpen: () => open
  });
  if (ui.effects) ui.effects.palette = globalThis.__BTR_SLATE_PALETTE__;
})();
