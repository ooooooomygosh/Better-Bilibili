/* BiliThrottle — isolated world, document_start. Native Vue cards stay mounted and retain their handlers.
 * Before hydration, only mark attributes. After hydration, keep the native batch identity
 * independent of filtering and top-ups. Warm swaps build a separate screen before replacing it.
 *
 * Light/dark is ui-kit's one answer (ui.onTheme); this file keeps no theme logic of its own. Back from the back/forward
 * cache nothing is fetched again and no hover effect starts until the reader moves (holdHover). A prerendered homepage
 * writes no history and no visit until it is shown.
 */
(function () {
  'use strict';
  const core = globalThis.__BTR_HOME_CORE__, filt = globalThis.__BTR_FILTER_CORE__, feed = globalThis.__BTR_FEED_CORE__, site = globalThis.__BTR_BILIBILI_SITE__;
  if (!core || !filt || globalThis.__BTR_FLOW_HOME_LOADED__) return;
  globalThis.__BTR_FLOW_HOME_LOADED__ = true;
  // The recommendation area: mainland layouts, and the overseas homepage (/zh-Hans …), which has no 换一换.
  const FEED = '.recommended-container_floor-aside,.recommended-container,.recommended-container_overseas';
  const GRID = FEED.split(',').map(a => `${a} .container`).join(',');
  const AREA = `:is(${FEED})`;
  // The recommendation grid as B 站 server-renders it: the 场记 rules and our marks must apply before hydration, when
  // data-btr-grid (our JS hook, set at mount) is not there yet.
  const SSR_GRID = FEED.split(',').map(a => `${a}>.container`).join(',');
  const GRIDS = `:is([data-btr-grid],${SSR_GRID})`;
  const CARD = '.bili-video-card, .video-card-reco, .feed-card .video-card';
  const OWN = '[data-btr-flow-owned]';
  const QUIET_MS = 600, REFRESH_TIMEOUT = 10000, EARLY_CAP_MS = 600;
  let settings = {...core.defaults}, ready = false, snapshots = [], index = -1, liveReady = false;
  let filters = filt.compile(), filtered = [], repeats = 0, tagCache = new Map(), shapeCache = new Map(), filterLoads = 0;
  let grid = null, bar = null, shadow = null, view = null, refs = {}, nativeRefresh = null, nativeTarget = null;
  let gridObserver = null, mountObserver = null, resizeObserver = null;
  let settleTimer, deadlineTimer, saveTimer, mountTimer, paintTimer;
  let busy = false, transaction = null, generation = 0, issuingNative = false;
  let candidateKey = '', status = '', statusError = false, liveScroll = 0;
  let clearEpoch = 0, saveGeneration = 0, saveChain = Promise.resolve();
  let lastPath = location.pathname, booted = false;
  let tabKey;
  try {
    tabKey = sessionStorage.getItem('btr-flow-tab');
    if (!/^[\w-]{8,80}$/.test(tabKey || '')) {
      tabKey = crypto.randomUUID(); sessionStorage.setItem('btr-flow-tab',tabKey);
    }
  } catch (_) { tabKey = crypto.randomUUID(); }
  const storageKey = 'flowHistory:' + tabKey;
  // Outside mainland China the homepage is /zh-Hans, /zh-Hant, /en …: one shared rule strips the language (bilibili-site.js).
  const pagePath = () => site ? site.withoutLanguage(location.pathname) : location.pathname;
  const isHome = () => site?.isHomePath ? site.isHomePath(location.pathname) : /^\/(?:index\.html)?$/.test(pagePath());
  let fallback = false; // Set when the homepage ended up without a single visible video: we step aside for this page.
  const active = () => ready && !fallback && isHome() && settings.homeEnabled && settings.sceneMode === 'normal';
  // Never touch Vue's tree before hydration has finished (see hydration-signal.js for why).
  const hydrated = () => document.documentElement?.hasAttribute('data-btr-hydrated');
  // lifecycle.js (C3, loaded first on every page) holds the one hydration watch and the one route listener all our
  // scripts share; the fallbacks below only run where it is missing (the fixture tests load the homepage alone).
  const life = globalThis.__BTR_LIFECYCLE__;
  let hydrationWatch = null;
  function whenHydrated(fn) {
    if (hydrated()) return true;
    if (!hydrationWatch) {
      const go = () => { hydrationWatch = null; fn(); };
      if (life) { hydrationWatch = true; life.whenHydrated(go); }
      else {
        hydrationWatch = new MutationObserver(() => { if (hydrated()) { hydrationWatch.disconnect(); go(); } });
        hydrationWatch.observe(document.documentElement, {attributes: true, attributeFilter: ['data-btr-hydrated']});
      }
      // Our MAIN-world signal could be missing (blocked script, old browser): never wait forever.
      const late = () => setTimeout(() => { if (!hydrated()) document.documentElement.setAttribute('data-btr-hydrated', 'fallback'); }, 4000);
      if (document.readyState === 'complete') late(); else addEventListener('load', late, {once: true});
    }
    return false;
  }
  const owns = n => !!(n?.nodeType === 1 ? n.closest(OWN) : n?.parentElement?.closest(OWN));
  const root = () => document.documentElement;
  const ui = globalThis.__BTR_UI__;
  // Flash guard: the last applied flags are mirrored in this origin's localStorage so the skin can be
  // switched on synchronously at document_start, before chrome.storage answers and before first paint.
  const FLAGS_KEY = 'btr-flow-flags', FLAG_ATTRS = {clean:'data-btr-home-clean',carousel:'data-btr-hide-carousel',banner:'data-btr-hide-banner',ads:'data-btr-hide-ads',infinite:'data-btr-infinite'};
  // 纯黑 (homeTheme oled) is mirrored as the setting, not as the attribute: data-btr-oled also needs the page to be
  // dark, and that is ui-kit's answer for this load (its first-frame record), asked here in the same task. Without
  // it a dark homepage drew its first frame in the ordinary dark and turned black a frame or more later.
  let lastFlags = '', mirroredOled = false;
  try {
    lastFlags = localStorage.getItem(FLAGS_KEY) || '';
    const f = JSON.parse(lastFlags || '{}');
    if (isHome() && f && f.clean) {
      for (const [k, a] of Object.entries(FLAG_ATTRS)) if (f[k] === true) root()?.setAttribute(a, '');
      if (['compact','large'].includes(f.density)) root()?.setAttribute('data-btr-density',f.density);
      mirroredOled = f.oled === true;
      if (mirroredOled && ui?.isDark?.()) root()?.setAttribute('data-btr-oled', '');
    }
  } catch (_) {}
  // Before the settings are read, the mirror stands in for them.
  const oledWanted = () => ready ? active() && settings.homeTheme === 'oled' : mirroredOled;
  function mirrorFlags() {
    const r = root(); if (!r || !isHome()) return;
    const f = {}; for (const [k, a] of Object.entries(FLAG_ATTRS)) f[k] = rootHas(a);
    f.oled = oledWanted();
    if (root().hasAttribute('data-btr-density')) f.density = root().getAttribute('data-btr-density');
    const v = JSON.stringify(f);
    if (v !== lastFlags) { lastFlags = v; try { localStorage.setItem(FLAGS_KEY, v); } catch (_) {} }
  }
  // Same argument order as every other file: el(tag, className, text).
  function el(tag,cls,text) {
    const n = document.createElement(tag); if (cls) n.className=cls;
    if (text != null) n.textContent=text; return n;
  }
  function button(text,fn,title) {
    const b=el('button',null,text); b.type='button'; if(title)b.title=title;
    b.addEventListener('click',fn); return b;
  }
  const skin = el('style'); skin.id='btr-flow-home-style'; skin.dataset.btrFlowOwned='';
  skin.textContent = `
/* Only homepage surfaces are touched. Preserve Bilibili's column count, titles and previews. */
html[data-btr-home-clean][data-btr-hide-carousel] ${AREA} .recommended-swipe{grid-column:auto!important;grid-row:auto!important;display:none!important}
html[data-btr-home-clean][data-btr-hide-carousel] ${AREA} .container{grid-template-areas:none!important;grid-template-rows:none!important;grid-auto-rows:auto!important;grid-auto-flow:row!important}
html[data-btr-home-clean][data-btr-hide-carousel] ${AREA} .container > :is(.feed-card,.bili-video-card,.video-card-reco,.floor-single-card){margin-top:0!important;grid-area:auto!important;align-self:start}
html[data-btr-home-clean][data-btr-hide-carousel] :where(${GRIDS}):not([data-btr-own]) > .feed-card[data-btr-ready]:not([data-btr-ad],[data-btr-filtered],[data-btr-dup],[data-btr-overflow]){display:block!important}
html[data-btr-home-clean] ${GRIDS} > :is([data-btr-filtered],[data-btr-dup]){display:none!important}
/* (:where keeps that rule as specific as it was, below the :has() ad rule further down.) */
/* 场记 in 换一批 mode: the cards past the grid's last full row (slate-home.js trim). */
html[data-btr-home-clean] ${GRIDS} > [data-btr-overflow]{display:none!important}
html[data-btr-home-clean] ${GRIDS} > [data-btr-empty]{display:none!important}
/* A warm 换一批 swap (场记): B 站's cards stay mounted but hidden; ours (the swapped-in cards, a 不感兴趣 placeholder, the
   spares a refill brings) are the batch. */
html[data-btr-home-clean] [data-btr-grid][data-btr-own] > :not([data-btr-flow-owned]){display:none!important}
/* The 换一批 screen a Back put back: at least a window tall (restoreBatch). */
[data-btr-grid][data-btr-own=back]{min-height:100vh}
/* A Back the browser did not keep (either mode): B 站's new first screen keeps its place but stays unseen until the
   screen the reader left is back in it (or the restore is given up). */
html[data-btr-feed-restore~=batch][data-btr-home-clean] ${GRIDS} > :not([data-btr-flow-owned]){visibility:hidden!important}
/* The restored screen drawn before hydration (stageBack): it hangs off <html>, outside the tree Vue hydrates, over the box
   B 站's server-rendered grid keeps. It wears the feed box's id, so every rule of slate-home.css and the feed that styles
   a batch's cards styles these (the box itself is only made after the stage is gone). */
html[data-btr-feed-restore][data-btr-home-clean] :is(${SSR_GRID}){anchor-name:--btr-back}
#btr-flow-feed[data-btr-stage][data-btr-deep]{height:0;pointer-events:none}
#btr-flow-feed[data-btr-stage]{position:absolute!important;position-anchor:--btr-back;top:anchor(top);left:anchor(left);width:anchor-size(width);margin:0!important;padding:0;z-index:0}
/* Until then each held card shows only its empty cover box (场记 paints it --sl-sunk), so a frame drawn before the
   screen is back shows the grid's shape, not a blank: with reduced motion no flight covers that wait (JR-11). Every
   other node is hidden by name, since B 站 sets visibility:visible on its cover's stats layer. */
html[data-btr-feed-restore~=batch][data-btr-home-clean] ${GRIDS} > :not([data-btr-flow-owned]) :not(.bili-video-card__image){visibility:hidden!important}
html[data-btr-feed-restore~=batch][data-btr-home-clean]:not([data-btr-early-wait]) ${GRIDS} > :not([data-btr-flow-owned]) .bili-video-card__image{visibility:visible!important}
/* 场记, before hydration: the server-rendered grid is not drawn until the early pass has marked it whole (the lead, the
   cut to full rows, ads, the user's blocked cards), so its first painted frame is the final layout (earlyPass). The
   animation is the cap: whatever the script does, the grid shows after ${EARLY_CAP_MS} ms. */
html[data-btr-early-wait][data-btr-home-clean]:not([data-btr-home-fallback]) :is(${SSR_GRID}){animation:btr-early-wait ${EARLY_CAP_MS}ms linear!important}
@keyframes btr-early-wait{from,to{visibility:hidden}}
/* Ads: the :has() rule hides them at the first style pass, before hydration and after (a batch B 站 draws later, in
   the same task it lands); the marks set as cards arrive catch markup the selector does not know yet. */
html[data-btr-home-clean][data-btr-hide-ads] ${AREA} .container > :not(.recommended-swipe,[data-btr-flow-owned]):has(${core.AD_SELECTOR}),html[data-btr-home-clean][data-btr-hide-ads] ${GRIDS} > [data-btr-ad][data-btr-ad]{display:none!important}
html[data-btr-home-clean][data-btr-hide-banner] .bili-header .bili-header__banner{height:64px!important;min-height:64px!important;background:var(--bg1,white)!important}
html[data-btr-home-clean][data-btr-hide-banner] .bili-header .bili-header__banner > *{visibility:hidden!important}
html[data-btr-home-clean][data-btr-hide-banner] .bili-header .bili-header__bar{background:var(--bg1,white)!important}
html[data-btr-home-clean][data-btr-hide-banner] .bili-header .bili-header__bar :is(.entry-title,.download-entry,.default-entry,.loc-entry,.right-entry-icon,.right-entry-text){color:var(--text1,#18191c)!important}
html[data-btr-home-ui] [data-btr-native-refresh],html[data-btr-home-ui] #__bilibili_thread_ripper_launcher__{display:none!important}
html[data-btr-history-open] [data-btr-grid]{display:none!important}
/* 场记 before hydration (earlyBar): the masthead stands over the box kept for it until it is mounted in its place. */
html[data-btr-mast-early] ${AREA}{anchor-name:--btr-mast}
btr-toolbar[data-btr-early]{position:absolute!important;position-anchor:--btr-mast;top:anchor(top);left:anchor(left);width:anchor-size(width);margin:0!important}
html[data-btr-mast-early] ${AREA}::before{visibility:hidden!important}
/* Back from the back/forward cache, until the reader moves (holdHover): no hover preview in the card left behind. */
html[data-btr-hover-hold] :is(.v-inline-player,.btr-inline,.btr-shot){visibility:hidden!important}
/* Infinite feed replaces the site's own lazy loader, so content never shifts above the reader. */
html[data-btr-infinite] .load-more-anchor{display:none!important}
/* AI theme feed (ai-feed.js): B 站's own recommendations and 换一批 step aside; the theme's batches follow below. */
html[data-btr-ai-feed] :is([data-btr-grid],#btr-flow-toolbar,.load-more-anchor,${AREA} .feed-roll-btn){display:none!important}
html[data-btr-oled]{--bg1:#000;--bg2:#000;--bg3:#000;--bg1_float:#000;--bg2_float:#000}
html[data-btr-oled] :is(body,#i_cecream,#app,.bili-header__bar,.bili-header__channel,.header-channel,.channel-link,.channel-link__right,.channel-link__left,.bili-video-card,.bili-video-card__info,.feed-card,.v-popover-content,.search-panel,.nav-search-content,.nav-search-input){background-color:#000!important}
`;
  // A theme change on a drawn page comes with <html data-btr-theme-flip> for a frame or two (slate-boot.js): the light
  // DOM drops its transitions under it (slate.css), and a document sheet does not reach into this shadow root, so the
  // masthead does the same here and changes theme in the same frame as the page instead of fading for ~250 ms. The id
  // repeated three times outranks every transition rule in this sheet (same rule as ui-kit.js's panels).
  const FLIP_ON=':host-context(html[data-btr-theme-flip])', FLIP_N=`${FLIP_ON} :not(#btr-n#btr-n#btr-n)`;
  const uiCSS = `
:host{display:block;box-sizing:border-box;font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--btr-text,#18191c)}
*{box-sizing:border-box} [hidden]{display:none!important}
.toolbar{display:flex;justify-content:flex-end;align-items:center;gap:6px;min-height:36px;margin:0 0 12px;flex-wrap:wrap}
button{font:inherit;border:1px solid transparent;background:transparent;color:inherit;padding:4px 8px;border-radius:8px;cursor:pointer;min-height:32px;white-space:nowrap}
button:hover{background:var(--btr-hover,rgba(128,128,128,.10));color:var(--btr-text-accent)}button:focus-visible,a:focus-visible{outline:2px solid var(--btr-accent);outline-offset:2px}
button:disabled{opacity:.35;cursor:default}.count{font-size:12px;opacity:.64;min-width:38px;text-align:center;font-variant-numeric:tabular-nums}.separator{height:14px;border-left:1px solid currentColor;opacity:.15;margin:0 3px}
.refresh{border-color:var(--btr-border,rgba(128,128,128,.25))}.status{margin-right:auto;opacity:.72;font-size:12px;max-width:56%;overflow-wrap:anywhere}.status.error{opacity:1}.history-head{display:flex;gap:12px;align-items:center;justify-content:space-between;margin:0 0 14px;opacity:.75}.history-head p{margin:0;font-size:12px}
.grid{display:grid;grid-template-columns:repeat(var(--btr-columns,5),minmax(0,1fr));column-gap:var(--btr-gap,20px);row-gap:24px;padding-bottom:20px}
.nums{position:absolute;left:8px;bottom:5px;display:flex;gap:8px;font-size:12px;color:white;text-shadow:0 1px 3px black}.nums b{font-weight:inherit}.nums i{font-style:normal}
.meta .num::before{content:"·";margin:0 4px}.meta .num b{font-weight:inherit}.card:not(.lead) .meta .num{display:none}.meta .date{margin-left:4px}
.card{color:inherit;text-decoration:none;display:block;min-width:0}.cover{position:relative;aspect-ratio:16/9;background:var(--btr-placeholder,rgba(128,128,128,.10));border-radius:6px;overflow:hidden}.cover img{width:100%;height:100%;object-fit:cover;display:block}.duration{position:absolute;right:8px;bottom:5px;font-size:12px;color:white;text-shadow:0 1px 3px black;background:#0008;border-radius:3px;padding:0 3px}.title{font-size:15px;line-height:22px;margin-top:8px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:44px}.card:hover .title{color:var(--brand_blue,#00aeec)}.meta{opacity:.64;font-size:12px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;margin-top:4px}
button{transition:background-color .16s ease,color .16s ease,border-color .16s ease,opacity .16s ease,transform .12s ease}button:active:not(:disabled){transform:scale(.97)}
.mode{font-size:12px;color:var(--btr-muted);white-space:nowrap}.mode b{color:var(--btr-text-accent);font-weight:600}
.blocked{font-size:12px;color:var(--btr-text,#18191c);opacity:.72;border:1px dashed var(--btr-border,rgba(128,128,128,.35));border-radius:999px;padding:2px 10px;min-height:24px}
.blocked:hover{opacity:1;border-color:var(--btr-accent);color:var(--btr-text-accent);background:transparent}
.chooser{margin:0 0 14px;padding:16px;border-radius:12px;background:var(--btr-paper);border:1px solid var(--btr-border)}
.chooser h3{margin:0;font-size:15px}.chooser p{margin:4px 0 12px;font-size:12px;opacity:.72}
.chooser .opts{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.chooser .opt{display:flex;gap:12px;align-items:flex-start;text-align:left;padding:12px;border-radius:12px;border:1px solid var(--btr-border,rgba(128,128,128,.25));background:var(--btr-card,rgba(255,255,255,.6));min-height:auto;white-space:normal;color:inherit}
.chooser .opt:hover{border-color:var(--btr-accent);background:var(--btr-tint);color:inherit}
.chooser .opt b{display:block;font-size:14px;margin-bottom:2px}.chooser .opt span{display:block;font-size:12px;opacity:.72;line-height:1.5}
.chooser .pic{flex:none;width:58px;height:46px;border-radius:8px;background:rgba(128,128,128,.12);position:relative;overflow:hidden}
.chooser .pic i{position:absolute;left:6px;right:6px;height:8px;border-radius:3px;background:color-mix(in srgb,var(--btr-accent) 52%,transparent)}
.chooser .later{margin-top:10px;font-size:12px;opacity:.6;padding:2px 6px;min-height:auto}
@media(max-width:680px){.chooser .opts{grid-template-columns:1fr}}
.refresh{border-radius:8px;padding:4px 14px}.refresh[aria-busy=true]{color:var(--btr-text-accent)}
.status:not(:empty){animation:btr-in .22s ease-out}
.card .cover img{opacity:0;transition:opacity .3s ease,transform .3s cubic-bezier(.2,.75,.25,1)}.card .cover img.loaded{opacity:1}.card:hover .cover img{transform:scale(1.04)}.title{transition:color .16s ease}
@keyframes btr-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}.card .cover img{opacity:1}}
/* 场记 masthead (home-v4 .mast): replaces the toolbar row when html[data-btr-slate~=home]. Tokens (--sl-*) inherit from
   <html>. Page name and channels share a baseline; on the right, status, mode switch and 换个口味 are all 40px high. */
.mast{display:none}
:host([data-slate]) .toolbar{display:none}
:host([data-slate]) .chooser{display:none}
:host([data-slate]) .mast{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;column-gap:26px;padding:18px 0 0;margin:0 0 20px;font-family:var(--sl-sans);color:var(--sl-ink);
  box-sizing:border-box;height:var(--btr-mast-h,62px);align-content:center}
/* 「推荐」 has been on screen since the first paint (slate-home.css draws it in this exact place until the masthead mounts),
   so it does not rise in again. */
.mast h1{margin:0;font:var(--sl-t-display);letter-spacing:var(--sl-track-display);display:inline-flex}
.mast h1 span{display:inline-block}
.mast h1 i{display:inline-block;font-style:normal}
.chan{display:flex;flex-wrap:wrap;gap:2px;min-width:0;max-height:40px;padding:4px;margin:-4px;overflow:hidden;align-self:center}
.chan a{height:32px;padding:0 11px;display:inline-flex;align-items:center;font:500 14px/20px var(--sl-sans);color:var(--sl-ink-3);text-decoration:none;border-radius:999px;transition:color .18s,background .18s,scale .26s var(--sl-ease-glass)}
.chan a:hover{color:var(--sl-ink);background:var(--sl-state-hover)}
:host([data-motion]) .chan a:active{scale:.95;transition-duration:.06s}
.mast h1{font-optical-sizing:auto}
.mast .density{display:none;position:relative;align-items:center;color:var(--sl-ink-2);border-radius:999px;white-space:nowrap}
.mast .density:hover{background:var(--sl-state-hover);color:var(--sl-ink)}
.mast .density svg{width:16px;height:16px;position:absolute;left:9px;pointer-events:none}
.mast .density svg:last-child{width:12px;height:12px;left:auto;right:7px}
.mast .density select{font:500 13px var(--sl-sans);height:34px;border:0;border-radius:inherit;background:transparent;color:inherit;cursor:pointer;appearance:none;padding:0 23px 0 31px}
.mast .density option{color:CanvasText;background:Canvas}
.mast .density select:focus-visible{outline:var(--sl-focus-ring,2px solid var(--sl-ink));outline-offset:2px}
@media(min-width:1180px){.mast .density{display:inline-flex}}
.mast .modes{border-radius:999px;position:relative}
.mast .modes button{border-radius:999px;padding-inline:14px}
.mast .ask{border-radius:22px}
.mast .mr{min-width:0;justify-content:flex-end}
.mr{display:flex;align-items:center;gap:var(--sl-s-3,12px);align-self:center}
:host([data-slate]) button:focus-visible,:host([data-slate]) a:focus-visible{outline:var(--sl-focus-ring,2px solid var(--sl-ink));outline-offset:var(--sl-focus-offset,2px)}
.note{display:flex;align-items:baseline;gap:6px;font:400 12px/16px var(--sl-sans);color:var(--sl-ink-3);text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;text-autospace:no-autospace}
.note b{color:var(--sl-ink-2);font-weight:500}
.note.error{color:var(--sl-ink-2)}
/* An error says so in ink; the one pink is a dot before it (pink is a signal, never body text). */
.note.error .live::before{content:"";flex:none;align-self:center;width:6px;height:6px;border-radius:50%;background:var(--sl-pink)}
.note .live{display:flex;align-items:baseline;gap:6px}
.note .live:empty{display:none}
.note .blk{min-height:0;height:auto;padding:0;border:0;border-radius:var(--sl-r-xs);font:inherit;color:inherit;text-decoration:underline;text-decoration-thickness:1px;text-decoration-color:var(--sl-rule-2);text-underline-offset:3px;background:none}
.note .blk:hover{color:var(--sl-ink);text-decoration-color:var(--sl-ink);background:none}
.modes{display:inline-flex;gap:2px;padding:4px;border-radius:var(--sl-r-l);background:var(--sl-fill-well)}
.modes button{height:32px;min-height:0;padding:0 var(--sl-s-3,12px);border:0;border-radius:var(--sl-r-m);display:flex;align-items:center;gap:6px;font:400 13px/20px var(--sl-sans);color:var(--sl-ink-2);transition:background-color var(--sl-dur-2) var(--sl-ease-out),color var(--sl-dur-2) var(--sl-ease-out)}
.modes button:not([aria-pressed=true]):hover{color:var(--sl-ink);background:var(--sl-state-hover)}
.modes button[aria-pressed=true]{background:var(--sl-card);color:var(--sl-ink);font-weight:500;box-shadow:var(--sl-shadow-raise)}
.modes button[aria-pressed=true]:hover{background:var(--sl-card);color:var(--sl-ink)}
.modes button:active:not(:disabled){transform:scale(var(--sl-scale-press,.97))}
.modes svg{width:16px;height:16px;flex:none}
:host([data-motion]) .modes button[aria-busy=true] svg{animation:sl-spin .8s linear infinite}
@keyframes sl-spin{to{transform:rotate(360deg)}}
.hist{display:flex;align-items:center;height:40px}
.hist button{min-height:0;height:32px;width:32px;padding:0;border-radius:var(--sl-r-m);font-size:16px;color:var(--sl-ink-2)}
.hist button:hover:not(:disabled){background:var(--sl-state-hover);color:var(--sl-ink)}
/* The take control ‹ 03 / 07 ›: this batch's number in ink, the count after it; a changed digit flips in. */
.hist .tk{display:inline-flex;align-items:baseline;justify-content:center;min-width:56px;font:500 12px/16px var(--sl-mono);color:var(--sl-ink-3);font-variant-numeric:tabular-nums;white-space:pre}
.hist .tk b{display:inline-flex;font:inherit;color:var(--sl-ink)}
.hist .tk .flip{display:inline-block;overflow:hidden;height:16px}
.hist .tk i{display:block;font-style:normal}
.hist .tk i.in{animation:sl-flip var(--sl-dur-3,280ms) cubic-bezier(.2,.8,.2,1) both}
/* Screen readers hear 第 N 批，共 M 批 from this text; the flipping digits are for the eye only. */
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
/* Kept in the row from mount (the masthead does not move when the first batch is counted), unseen until it has a count. */
.hist.empty{visibility:hidden}
@keyframes sl-flip{from{transform:translateY(-100%)}}
/* 换个口味: an input like any other (no sparkle, no gradient, no "AI"). Opens from 240 to 400 with ease-out, not a spring. */
.ask{display:flex;align-items:center;gap:var(--sl-s-2,8px);height:40px;width:240px;margin:0;padding:0 6px 0 var(--sl-s-3,12px);border-radius:var(--sl-r-l);box-shadow:inset 0 0 0 1px var(--sl-rule-2);color:var(--sl-ink-3);background:transparent;
  transition:box-shadow var(--sl-dur-2) var(--sl-ease-out),background-color var(--sl-dur-2) var(--sl-ease-out),width var(--sl-dur-3) var(--sl-ease-out)}
.ask:hover{box-shadow:inset 0 0 0 1px var(--sl-ink-4)}
.ask:focus-within{width:400px;box-shadow:inset 0 0 0 1px var(--sl-ink);background:var(--sl-card);color:var(--sl-ink)}
.ask svg{flex:none;width:16px;height:16px;color:var(--sl-ink-2)}
.ask input{flex:1;min-width:0;height:100%;border:0;outline:0;padding:0;background:none;font:var(--sl-t-meta);color:var(--sl-ink)}
/* 继续看: the newest unfinished video, a thumbnail with its progress and two short lines, as tall as the controls. */
.resume{display:flex;align-items:center;gap:10px;height:40px;max-width:300px;min-width:0;padding:0 14px 0 4px;border-radius:999px;box-shadow:inset 0 0 0 1px var(--sl-rule-2);
  color:var(--sl-ink-2);text-decoration:none;transition:background-color var(--sl-dur-2) var(--sl-ease-out),box-shadow var(--sl-dur-2) var(--sl-ease-out),scale .26s var(--sl-ease-glass)}
.resume[hidden]{display:none}
.resume:hover{background:var(--sl-state-hover);box-shadow:inset 0 0 0 1px var(--sl-ink-4);color:var(--sl-ink)}
:host([data-motion]) .resume:active{scale:.97;transition-duration:.06s}
.resume .th{position:relative;flex:none;width:56px;height:32px;border-radius:999px 8px 8px 999px;overflow:hidden;background:var(--sl-fill-well)}
.resume .th img{display:block;width:100%;height:100%;object-fit:cover}
.resume .th i{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgb(10 10 14/.35)}
.resume .th i::after{content:"";position:absolute;inset:0 auto 0 0;width:calc(var(--p,0) * 100%);border-radius:0 3px 3px 0;background:var(--sl-pink)}
.resume .tx{display:flex;flex-direction:column;min-width:0;line-height:16px}
.resume small{font:400 12px/16px var(--sl-sans);color:var(--sl-ink-3);white-space:nowrap;font-variant-numeric:tabular-nums}
.resume b{font:500 13px/17px var(--sl-sans);color:inherit;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (max-width:1279px){.resume{display:none}}
.ask input::placeholder{color:var(--sl-ink-3);opacity:1}
.ask button{flex:none;min-height:0;height:28px;padding:0 var(--sl-s-3,12px);border:0;border-radius:var(--sl-r-s);background:var(--sl-ink);color:var(--sl-paper);font:600 12px/1 var(--sl-sans);display:none}
.ask:focus-within button{display:grid;place-items:center}
.ask button:hover{background:var(--sl-ink);color:var(--sl-paper)}
@media(max-width:1599px){.chan a:nth-child(n+9):not(:last-child){display:none}.ask{width:200px}.ask:focus-within{width:340px}}
@media(max-width:1439px){.chan a:nth-child(n+7):not(:last-child){display:none}}
@media(max-width:1279px){.chan{display:none}:host([data-slate]) .mast{grid-template-columns:auto 1fr}}
/* In a split window the topic field gets a row of its own. Keep both
   browsing modes and the batch history available while the field is active. */
@media(max-width:759px){
  :host([data-slate]) .mast{grid-template-columns:auto minmax(0,1fr) auto;grid-template-rows:40px 40px;gap:10px}
  .mast .mr{display:contents}
  .mast h1{font-size:26px;line-height:34px;grid-column:1;grid-row:1}
  .mast .modes{grid-area:1/3}
  .mast .note{grid-area:1/2;justify-content:flex-start;min-width:0;gap:4px;flex-wrap:wrap;line-height:14px;text-align:left}
  .mast .note .live{overflow:hidden;text-overflow:ellipsis;display:block;max-width:100%}
  .mast .hist{grid-area:2/1/3/-1;justify-self:start}
  .mast .hist .tk{min-width:48px}
  .mast .ask,.mast .ask:focus-within{grid-area:2/1/3/-1;width:auto;min-width:0}
  .mast .hist:not(.empty,[hidden])~.ask{margin-left:124px}
  .mast:has(.ask[hidden]) .note{grid-area:2/1/3/-1;justify-self:end}
  .mast:has(.ask[hidden]) .hist:not(.empty,[hidden])+.note{margin-left:120px}
  .mast .modes button{padding-inline:9px;gap:4px}
}
@media(max-width:429px){
  .mast h1{font-size:24px}
  .mast .modes button{padding-inline:7px;font-size:12px}
  .mast .ask:focus-within svg{display:none}
  .mast .hist button{width:28px}
  .mast .hist .tk{min-width:46px}
  .mast .hist:not(.empty,[hidden])~.ask{margin-left:116px}
}
/* 场记: a saved batch looks like the live grid (slate-home.css): 12px covers, plays and danmaku in one dark tag on the
   picture, the title in ink at 15/22, the UP name under it; the lead spans 2×2 with its numbers after the UP name. */
/* The native grid is display:none while reading a saved batch. Its resize
   observer cannot track a split-window resize. Match the live grid directly
   so the cards reflow without remounting or disturbing keyboard focus. */
:host([data-slate]) .grid{--btr-columns:5;grid-template-columns:repeat(var(--btr-density-cols,var(--btr-columns)),minmax(0,1fr));column-gap:24px;row-gap:40px;padding-bottom:0}
@media(max-width:1599px){:host([data-slate]) .grid{column-gap:20px;row-gap:32px}}
@media(max-width:1399px){:host([data-slate]) .grid{--btr-columns:4}}
@media(max-width:1099px){:host([data-slate]) .grid{--btr-columns:3}}
@media(max-width:679px){:host([data-slate]) .grid{--btr-columns:2}}
:host([data-slate]) .card{color:var(--sl-ink);font-family:var(--sl-sans)}
:host([data-slate]) .cover{border-radius:var(--sl-r-cover);background:var(--sl-sunk);transition:transform var(--sl-dur-3) var(--sl-ease-out),box-shadow var(--sl-dur-3) var(--sl-ease-out)}
:host([data-slate]) .cover::after{content:"";position:absolute;inset:0;z-index:1;border-radius:inherit;pointer-events:none;box-shadow:inset 0 0 0 1px var(--sl-cover-edge)}
:host([data-slate]) .card:hover .cover{transform:translateY(var(--sl-move-lift));box-shadow:var(--sl-shadow-lift)}
:host([data-slate]) .card .cover img{transition:opacity .3s ease,transform var(--sl-dur-4) var(--sl-ease-out)}
:host([data-slate]) .card:hover .cover img{transform:scale(var(--sl-scale-zoom))}
:host([data-slate]) :is(.nums,.duration){z-index:2;bottom:6px;height:20px;display:inline-flex;align-items:center;padding:0 6px;border-radius:var(--sl-r-s);background:var(--sl-chip-on-image);box-shadow:var(--sl-chip-on-image-edge);
  color:#fff;text-shadow:none;font:400 12px/20px var(--sl-sans);font-variant-numeric:tabular-nums;text-autospace:no-autospace}
/* Reserve the actual timecode width, including wider fallback fonts on Linux.
   The counts have the remaining space and a fixed gap, even during a resize. */
:host([data-slate]) .readouts{position:absolute;inset:auto 6px 6px;display:flex;gap:6px;align-items:end;container-type:inline-size;z-index:2}
:host([data-slate]) .readouts :is(.nums,.duration){position:static;white-space:nowrap}
:host([data-slate]) .nums{gap:8px;min-width:0;overflow:hidden}
:host([data-slate]) .nums span{overflow:hidden;text-overflow:ellipsis}
:host([data-slate]) .nums b{font-weight:500}
:host([data-slate]) .nums i{color:rgba(255,255,255,.86)}
:host([data-slate]) .duration{margin-left:auto;flex:none;font:var(--sl-t-code);letter-spacing:.01em}
/* Adapt to the card, not the viewport. Retain both labels for assistive technology. */
@container (max-width:231px){
  :host([data-slate]) .nums span+span{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
}
@container (max-width:167px){
  :host([data-slate]) .nums i{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  :host([data-slate]) :is(.nums,.duration){padding-inline:4px;font-size:11px}
}
:host([data-slate]) .title{margin-top:12px;min-height:0;max-height:44px;padding-right:24px;font:var(--sl-t-title);letter-spacing:-.005em;color:var(--sl-ink);transition:none;line-break:strict}
:host([data-slate]) .card:hover .title{color:var(--sl-ink)}
:host([data-slate]) .meta{display:flex;flex-wrap:wrap;align-items:center;margin-top:4px;height:20px;overflow:hidden;opacity:1;font:var(--sl-t-meta);color:var(--sl-ink-2);font-variant-numeric:tabular-nums;text-autospace:no-autospace}
:host([data-slate]) .meta .up{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
:host([data-slate]) .meta .date{flex:none;margin-left:6px;color:var(--sl-ink-3)}
:host([data-slate]) .meta .num{flex:none;color:var(--sl-ink-3)}
:host([data-slate]) .meta .num b{color:var(--sl-ink-2)}
:host([data-slate]) .meta .num::before{margin:0 6px}
.saved-cell{position:relative;min-width:0}
.saved-cell>.btr-card-more{position:absolute;bottom:0;right:0;display:grid;place-items:center;min-height:30px;width:30px;height:30px;padding:0;border-radius:50%;color:var(--sl-ink-2,var(--btr-text,#61666d))}
.saved-cell .meta{padding-right:32px}
.saved-cell>.btr-card-more svg{width:22px;height:22px}
:host([data-slate]) .saved-lead{grid-column:span 2;grid-row:span 2}
:host([data-slate]) .card.lead .nums{display:none}
:host([data-slate]) .card.lead .title{margin-top:24px;max-height:none;padding-right:12px;font:600 clamp(24px,1.7vw,32px)/1.25 var(--sl-display);letter-spacing:-.022em;text-wrap:balance}
:host([data-slate]) .card.lead .meta{margin-top:14px}
:host([data-slate]) .card.lead .meta .date{margin-left:8px}
:host([data-slate]) .card:focus-visible{outline:none}
:host([data-slate]) .card:focus-visible .cover{outline:var(--sl-focus-ring,2px solid var(--sl-ink));outline-offset:4px}
@media(max-width:680px){.toolbar{gap:2px}.status{max-width:100%;flex-basis:100%}.history-head{align-items:flex-start}.grid{row-gap:18px}.title{font-size:14px}}
${FLIP_ON},${FLIP_N},${FLIP_N}::before,${FLIP_N}::after{transition:none!important}
`;
  function mountSkin() { if(root()&&!skin.isConnected)root().append(skin); }
  /* <html> attribute writes. Each one restyles the whole document (hundreds of html[data-btr-…] selectors match
     against it), so before hydration, while B 站's own scripts are busy, they are queued and written together in one
     frame. After hydration they are written at once: they answer a click or a setting. */
  const rootQueue=new Map();let rootFrame=0;
  function flushRoot(){rootFrame=0;const r=root();for(const [name,on] of rootQueue)if(r.hasAttribute(name)!==on)r.toggleAttribute(name,on);rootQueue.clear();}
  const rootHas=name=>rootQueue.has(name)?rootQueue.get(name):!!root()?.hasAttribute(name);
  function toggle(name,wanted) {
    const r=root(); if(!r)return;
    if(!hydrated()){rootQueue.set(name,!!wanted);if(!rootFrame)rootFrame=requestAnimationFrame(flushRoot);return;}
    if(rootQueue.size)flushRoot();
    if(r.hasAttribute(name)!==!!wanted)r.toggleAttribute(name,!!wanted);
  }
  function clearMarks() {
    for(const button of document.querySelectorAll('[data-btr-grid] .btr-card-more[data-btr-flow-owned]'))button.remove();
    clearTimeout(retryTimer);retryTimer=0;retryIds.clear();attempted.clear();
    for(const store of Object.values(factStores))store.clear();
    const ATTRS=['data-btr-ready','data-btr-ad','data-btr-native-refresh','data-btr-grid','data-btr-empty','data-btr-filtered','data-btr-dup','data-btr-overflow','data-btr-own'];
    for(const n of document.querySelectorAll(ATTRS.map(a=>`[${a}]`).join(','))) {
      for(const a of ATTRS)n.removeAttribute(a);
    }
  }
  // The page's light/dark answer comes from ui-kit's one resolver (ui.onTheme: the 配色 setting, else B 站's own theme),
  // never from a guess of ours; it is re-asked on every way a page comes back (bfcache, prerender, another tab).
  let lastDark=false, lastColumns={count:5,gap:'20px'};
  const infinite=globalThis.__BTR_HOME_INFINITE__?.create({
    anchor:()=>infinite?.source?grid:grid?.closest(FEED)||grid,
    // Under a restored first screen (data-btr-own) B 站's own cards are hidden: only the cards on screen count as seen.
    nativeLinks:()=>grid?[...grid.querySelectorAll(ownGrid()?':scope > [data-btr-flow-owned] a[href*="/video/BV"]':'a[href*="/video/BV"]')].map(a=>a.href):[],
    // 换一批 mode runs the feed lite: it only tops B 站's grid back up after 换一换 (see topUp below).
    enabled:()=>active()&&!!grid?.isConnected,
    lite:()=>!settings.homeInfinite,
    settings:()=>settings,
    hidden:()=>root().hasAttribute('data-btr-history-open'),
    theme:()=>({dark:lastDark,oled:root().hasAttribute('data-btr-oled')}),
    columns:()=>lastColumns,
    filters:()=>filters, recheck:()=>factsArrived(), remember, retryFacts
  });
  /* ---------- 换一批 mode: the grid keeps its size ----------
     B 站's 换一换 replaces only the top of its grid; the tail it keeps is hidden as repeats, which used to leave the
     lead and six cards of a 27-card screen. When the user presses 换一批 the feed (lite) asks B 站's recommendation API
     for fresh cards at the same moment; the repeats stay up until B 站's new cards have landed and the fresh ones are
     here (or 2.5 s pass), then repeats go and fresh cards take their cells in one frame. The grid is topped up to the
     number of cards it showed before the press. */
  function batchFill(){return !settings.homeInfinite&&!infinite?.source&&!!infinite?.topUp&&!(grid?.closest('.recommended-container_overseas'));}
  let topTarget=0, topping=null, landFrame=0;
  // Cards on screen right now: B 站's own and ours (a trimmed card still counts: it only waits for a full row).
  const onScreen=fills=>grid?[...grid.children].filter(n=>(fills?n.hasAttribute('data-btr-fill'):!owns(n))&&(n.getClientRects().length||n.hasAttribute('data-btr-overflow'))).length:0;
  function topUp(renew,hold) {
    // Not while a saved batch is open: B 站's grid is hidden then and would look empty.
    if(!topTarget||!batchFill()||!grid?.isConnected||root().hasAttribute('data-btr-history-open'))return 0;
    return infinite.topUp(grid,Math.max(0,topTarget-onScreen(false)),renew,hold);
  }
  const relook=()=>{if(active()&&grid?.isConnected){collect();render();}};
  /* The user's rules can hide nearly all of a batch B 站 drew: fresh cards then make the screen two full rows. Looked at
     once the batch has come to rest, and asked for at most twice for the same cards under the same rules, so a day with
     nothing left to show ends in a short screen and not in endless requests. */
  let thinTimer=0, thinKey='', thinTries=0, rulesAt=0;
  function thicken() {
    if(!active()||!grid?.isConnected||!batchFill()||ownGrid()||busy||topping&&!topping.done||document.hidden)return;
    const missing=globalThis.__BTR_SLATE_HOME__?.lacks?.(grid)||0;
    if(!missing)return;
    topTarget=Math.min(core.MAX_CARDS,Math.max(topTarget,onScreen(false)+onScreen(true)+missing));
    if(topUp(false)){slateLead();if(!globalThis.__BTR_SLATE_HOME__?.lacks?.(grid))return;}
    const key=`${nativeKey}#${rulesAt}`;
    if(key!==thinKey){thinKey=key;thinTries=0;}
    if(thinTries>=2)return;
    thinTries++;
    infinite.stock(missing+2).then(()=>{if(thinKey===key)relook();});
  }
  // A grid change that brings B 站 cards (a node with a video link, or a link given another video), not ours.
  const VIDEO_LINK='a[href*="/video/"]';
  const cardsLanded=records=>records.some(r=>!owns(r.target)&&(r.type==='attributes'?r.attributeName==='href'
    :[...r.addedNodes].some(n=>n.nodeType===1&&!owns(n)&&(n.matches(VIDEO_LINK)||!!n.querySelector(VIDEO_LINK)))));
  // fresh: a new batch is on screen (a swap, or B 站's own after ours), so its lead is picked again rather than kept.
  const slateLead=fresh=>{try{const sh=globalThis.__BTR_SLATE_HOME__;if(fresh===true)sh?.hold?.(grid,'');sh?.lead?.(grid);}catch(_){}};
  // The AI theme feed (ai-feed.js, same isolated world) borrows the infinite feed's batches and card renderer.
  const feedAvailable=()=>!!infinite&&active()&&!!grid?.isConnected;
  globalThis.__BTR_HOME_FEED__=Object.freeze({
    available:feedAvailable,
    place:()=>(bar?.isConnected&&!bar.hasAttribute('data-btr-early')?bar:grid?.isConnected?grid:null),
    prepare:src=>infinite.prepareSource(src),
    setSource:(src,first)=>{
      if(src&&!feedAvailable())return false;
      if(src){resetWatchdog();closeHistory();}
      infinite?.setSource(src,first);
      if(!src&&feedAvailable()){armWatchdog();relook();}
      return true;
    },
    kick:more=>{infinite?.kick(more);},
    source:()=>infinite?.source||null,
    // The capsule can return to the top or jump to a section of the active AI topic.
    jump:n=>{if(active())infinite?.jump?.(Math.max(1,Math.trunc(Number(n))||1));}
  });
  // The toolbar's classic colours, written only when they change. Under 场记 none: the masthead and the saved-batch
  // view read the --sl-* tokens, and what the classic look wrote is taken back.
  let barTheme={};
  function theme() {
    // Before <body> too: a theme answer that changes while the page is still parsing moves 纯黑 with it.
    const dark=lastDark; toggle('data-btr-oled',oledWanted()&&dark);
    if(!document.body)return;
    infinite?.theme();
    if(!bar)return;
    const palette=dark?ui?.DARK:ui?.LIGHT, next={};
    if(!slateOn()&&palette) {
      for(const [key,value] of Object.entries({text:palette.text1,muted:palette.text2,paper:palette.bg,hover:palette.soft,
        border:palette.line,card:palette.bg2,accent:palette.brand,'text-accent':palette['brand-text'],tint:palette['brand-soft']}))next[`--btr-${key}`]=value;
      next['--btr-placeholder']=root().hasAttribute('data-btr-oled')?'#000':dark?'#222':'#f1f2f3';
    }
    for(const k of Object.keys(barTheme))if(!(k in next))bar.style.removeProperty(k);
    for(const [k,v] of Object.entries(next))if(barTheme[k]!==v)bar.style.setProperty(k,v);
    barTheme=next;
    const scheme=slateOn()?'':dark?'dark':'light';
    if(bar.style.colorScheme!==scheme)bar.style.colorScheme=scheme;
  }
  function applySkin() {
    mountSkin();
    if(!ready)return; // Keep the early flags from the mirror until real settings are known.
    toggle('data-btr-home-clean',active());
    toggle('data-btr-hide-carousel',active()&&settings.homeHideCarousel);
    toggle('data-btr-hide-banner',active()&&settings.homeHideBanner);
    toggle('data-btr-hide-ads',active()&&settings.homeHideAds);
    if(!active()||settings.homeDensity==='normal')root().removeAttribute('data-btr-density');
    else if(root().getAttribute('data-btr-density')!==settings.homeDensity)root().setAttribute('data-btr-density',settings.homeDensity);
    toggle('data-btr-infinite',active()&&settings.homeInfinite); theme(); mirrorFlags();
  }
  function isAd(node) {
    // Explicit promotion markers only (see home-core AD_MARKERS), plus a leaf badge reading exactly
    // 广告 / 推广 on the cover. Never classify by video title, uploader name or link keywords in text.
    if (node.matches?.(core.AD_SELECTOR) || node.querySelector(core.AD_SELECTOR)) return true;
    for (const b of node.querySelectorAll('.bili-video-card__image *,.bili-video-card__cover *,.bili-video-card__stats *,.video-card-reco .info-box *'))
      if (!b.firstElementChild && b.textContent.length < 8 && core.isAdBadge(b.textContent)) return true;
    return false;
  }
  /** The grid item that holds a card, so a hidden ad leaves no hole in the native grid. */
  function gridItem(n) {
    let h = n;
    while (h.parentElement && !h.parentElement.matches('.container,[data-btr-grid]') && h.parentElement !== document.body) h = h.parentElement;
    return h.parentElement && h.parentElement !== document.body ? h : (n.closest('.feed-card') || n);
  }
  // Ads among the cards that just landed (the grid's own observer collects them; there is no page-wide observer, and
  // none at all off the homepage): marked within a frame, and only those cards are looked at.
  let adFrame = 0;
  const adQueue = new Set();
  function markAds() {
    adFrame = 0;
    const items = [...adQueue]; adQueue.clear();
    if (!active() || !settings.homeHideAds) return;
    let changed = false;
    for (const item of items) {
      if (!item.isConnected || owns(item)) continue;
      const n = item.matches(CARD) ? item : item.querySelector(CARD);
      if (!n || n.closest('.recommended-swipe')) continue;
      const holder = gridItem(n), ad = isAd(n);
      if (ad !== holder.hasAttribute('data-btr-ad')) { holder.toggleAttribute('data-btr-ad', ad); changed = true; }
    }
    if (changed && settings.homeInfinite) infinite?.fill();
  }
  function cardFrom(node) {
    const a=node.querySelector('.bili-video-card__info--tit a,a[href*="/video/"]');
    const title=node.querySelector('.bili-video-card__info--tit,.title');
    const image=node.querySelector('.bili-video-card__image img,.bili-video-card__cover img,picture img,img');
    return core.card({url:a?.href,title:title?.getAttribute('title')||a?.getAttribute('title')||title?.textContent||a?.textContent,
      image:image?.currentSrc||image?.getAttribute('data-src')||image?.getAttribute('src')||'',
      author:node.querySelector('.bili-video-card__info--author,.up-name,.up')?.textContent,
      duration:node.querySelector('.bili-video-card__stats__duration,.duration')?.textContent,
      stats:statsText([...node.querySelectorAll('.bili-video-card__stats--text')].map(n=>n.textContent),feed?feed.parseDate(node.querySelector('.bili-video-card__info--date')?.textContent):0)});
  }
  /** A card's stats as a snapshot keeps them: plays · danmaku, then its date as "@" + Unix seconds (to ten minutes, so a
   * "3小时前" read a minute later is the same card), which the saved batch prints the way the live cards do. */
  function statsText(nums,pubdate) {
    const at=Number(pubdate)>0?Math.floor(Number(pubdate)/600)*600:0;
    return nums.map(x=>String(x||'').trim()).filter(Boolean).concat(at?[`@${at}`]:[]).join(' · ');
  }
  // B 站 pre-renders skeleton slots for its lazy loader. Slots after the last real card that never
  // received a link are hidden; while 换一换 turns every card into a skeleton nothing is hidden, so the
  // grid never collapses mid-refresh. Outside 往下刷 the overseas grid's load-more anchor stays: B 站's loader grows
  // that grid only when the anchor's box nears the window (hidden, /zh-Hans stopped at 22 cards).
  function markEmpty(g=grid) {
    const anchor=!infiniteMode()&&!!g.closest('.recommended-container_overseas');
    const slots=[...g.children].filter(n=>!owns(n)&&!n.matches('.recommended-swipe,.feed-roll-btn,.flexible-roll-btn')&&!n.closest('.recommended-swipe'));
    let last=-1;
    slots.forEach((n,i)=>{if(n.querySelector('a[href]:not([href=""]):not([href^="javascript"])'))last=i;});
    slots.forEach((n,i)=>{const empty=last>=0&&i>last&&!(anchor&&n.matches('.load-more-anchor'));if(empty!==n.hasAttribute('data-btr-empty'))n.toggleAttribute('data-btr-empty',empty);});
  }
  /* ---------- the user's block lists and cross-batch dedupe on the native grid ---------- */
  const infiniteMode=()=>settings.homeInfinite===true;
  // The overseas homepage has no 换一换: B 站 itself keeps appending cards to the grid. Without our own feed
  // there are no batches to browse on it, so the toolbar only filters (and offers the infinite feed).
  const endless=()=>!infiniteMode()&&!!grid?.closest('.recommended-container_overseas');
  // Batches seen since this page opened (url sets, newest last). Dedupe never looks at earlier visits:
  // a reload may legitimately show some of the same videos again.
  let pageBatches=[], readyCount=0, nativeKey='', acceptedKey=''; // readyCount: real cards in the grid, including the ones we hide.
  let firstAt=0; // When the batch on screen arrived: the masthead's 更新 time when there is no saved history to read it from.
  function dedupeSet() {
    if(infiniteMode()||endless()||filters.dedupe===false)return null;
    const prior=transaction?pageBatches:pageBatches.slice(0,-1); // While 换一批 runs, the live batch is the old one.
    if(!prior.length)return null;
    const set=new Set();for(const b of prior)for(const u of b)set.add(u);return set;
  }
  function metaFrom(node,c) {
    const owner=node.querySelector('.bili-video-card__info--owner[href*="space.bilibili.com"],a[href*="space.bilibili.com"]');
    // space.bilibili.com/123, or /zh-Hans/123 on the overseas site.
    const mid=(owner?.getAttribute('href')||'').match(/space\.bilibili\.com\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,4}){0,2}\/)?(\d+)/i)?.[1]||'';
    const bvid=(c.url.match(/BV[0-9A-Za-z]{10}/)||[])[0]||'';
    const aid=Number(node.dataset.aid)||Number(node.closest('[data-aid]')?.dataset.aid)||0;
    // Duration, plays and date are read back from the card's own text; portrait or not is looked up (see wantShape).
    return {title:c.title,author:c.author,mid:mid||node.dataset.mid||'',bvid,aid,
      seconds:feed?feed.parseDuration(c.duration):0,
      viewCount:feed?feed.parseCount(node.querySelector('.bili-video-card__stats--text')?.textContent):-1,
      pubdate:feed?feed.parseDate(node.querySelector('.bili-video-card__info--date')?.textContent):0};
  }
  // A failed lookup stays unknown. Retry once after the source's cooldown;
  // infinite scrolling must not leave a permanently failed placeholder in the map.
  const factStores = {tags: tagCache, zones: new Map(), vertical: shapeCache};
  const retryIds = new Set(), attempted = new Set(), FACT_LIMIT = 1200;
  // Count unfinished and failed lookups too. An offline tab can accumulate them without a success.
  const limitFacts = store => { if (store.size > FACT_LIMIT) store.delete(store.keys().next().value); };
  let retryTimer = 0, tagFrame = 0;
  function factsArrived() {
    if(!tagFrame) tagFrame=requestAnimationFrame(()=>{
      tagFrame=0;
      if(active()&&grid?.isConnected){collect();slateLead();render();filterHistory();}
    });
  }
  function retryFacts(bvid) {
    if(!bvid || attempted.has(bvid)) return;
    retryIds.add(bvid); limitFacts(retryIds);
    if(retryTimer) return;
    retryTimer=setTimeout(()=>{
      retryTimer=0;
      if(!active()||!grid?.isConnected){retryIds.clear();return;}
      for(const bv of retryIds){
        attempted.add(bv); limitFacts(attempted);
        for(const store of Object.values(factStores)) if(store.get(bv)===null)store.delete(bv);
      }
      retryIds.clear();
      factsArrived();infinite?.refilter?.();
    },Math.max(5000, (globalThis.__BTR_TAGS__?.retryAfter?.()||0)+500));
  }
  function remember(bv,field,value) {
    const store=factStores[field];
    store.set(bv,value);
    limitFacts(store);
    // A tag answer must not cancel the retry for a failed zone lookup (or vice versa).
    if(!Object.values(factStores).some(cache=>cache.get(bv)===null)){
      attempted.delete(bv);retryIds.delete(bv);
    }
    factsArrived();
  }
  // Publish automatic lookups together, even if settle() runs between replies.
  // A slow request cannot hold the rest indefinitely. Menu reads still commit immediately.
  let outstanding=0, publishTimer=0;
  const staged=[];
  function publish(){
    clearTimeout(publishTimer);publishTimer=0;
    for(const [bv,field,v] of staged)if(factStores[field].get(bv)===null)remember(bv,field,v);
    staged.length=0;
  }
  function want(bv,field) {
    const store=factStores[field],src=globalThis.__BTR_TAGS__;
    const get=field==='tags'?src?.get:src?.[field];
    if(!get||store.has(bv))return;
    store.set(bv,null);limitFacts(store);outstanding++;
    get(bv).then(v=>{
      if(store.get(bv)!==null)return;
      if(v==null){retryFacts(bv);return;}
      staged.push([bv,field,v]);
      if(!publishTimer)publishTimer=setTimeout(publish,1600);
    }).catch(()=>retryFacts(bv)).finally(()=>{if(--outstanding===0)publish();});
  }
  function checkCard(meta) {
    const bv=meta.bvid;
    if(infinite?.disliked?.(bv))return {type:'video',label:'不感兴趣'};
    for(const field of ['tags','zones','vertical']){
      const value=factStores[field].get(bv);
      if(value!=null)meta[field]=value;
    }
    const hit=filters.match(meta);
    if(!hit&&bv&&!filters.allows(meta)){
      if(filters.needsTags&&!meta.tags)want(bv,'tags');
      if(filters.needsZones&&!meta.zones)want(bv,'zones');
      if(filters.needsShape&&meta.vertical==null)want(bv,'vertical');
    }
    return hit;
  }
  function filterHistory(){
    if(!view)return;
    for(const cell of view.querySelectorAll('.saved-cell')){
      const c=cell.savedMeta;
      if(c)cell.hidden=!!checkCard(c);
    }
  }

  function mark(node,name,value) {
    if(value==null||value===false){if(node.hasAttribute(name))node.removeAttribute(name);return;}
    const v=value===true?'':String(value);if(node.getAttribute(name)!==v)node.setAttribute(name,v);
  }
  /** A card of ours as a stored snapshot card (the shape B 站's cards are read into). */
  // collect() normalises the complete batch with core.cards once.
  const ownCard=d=>({url:d.url,mid:d.mid,aid:d.aid,title:d.title,image:d.coverBase?`${d.coverBase}@672w_378h_1c_!web-home-common-cover.avif`:d.cover,author:d.author,duration:d.duration,stats:statsText([d.views,d.danmaku],d.pubdate)});
  const ownGrid=()=>!!grid?.hasAttribute('data-btr-own');
  function collect() {
    if(!grid?.isConnected)return [];
    // After a warm swap the batch on screen is ours: B 站's hidden cards are not read, marked or counted.
    if(ownGrid()) {
      nativeKey='';filtered=[];repeats=0;
      const own=core.cards([...grid.querySelectorAll(':scope > [data-btr-fill]:not([data-btr-overflow])')].filter(n=>n.__btrCard).map(n=>ownCard(n.__btrCard)));
      readyCount=own.length;
      return own;
    }
    markEmpty();
    const nodes=[...grid.querySelectorAll(CARD)].filter(n=>!owns(n)&&!n.closest('.recommended-swipe')).slice(0,144);
    const result=[], dups=dedupeSet(), rows=nodes.map(n=>({n,c:cardFrom(n)})), again=[];
    nativeKey=settings.homeInfinite?'':rows.map(x=>x.c?.url).filter(Boolean).join('|');
    filtered=[];repeats=0;readyCount=0;
    // 换一批 pressed: the repeats stay up until B 站's new cards are in and the fresh ones are here, or 2.5 s after the
    // press once B 站's are in (see batchFill). Should B 站 never answer, the hold ends with the refresh deadline.
    const t=topping;
    if(t&&!t.released&&((t.stocked||t.late)&&rows.filter(x=>x.c&&!t.natives.has(x.c.url)).length>=2||t.lost)) {
      // B 站 may still be drawing its batch: let go once the cards it shows have held for a frame.
      const k=rows.map(x=>x.c?.url||'').join('|');
      if(t.lost||t.key===k)t.released=true;
      else{t.key=k;requestAnimationFrame(()=>{if(topping===t&&!t.released)relook();});}
    }
    const hold=!!t&&!t.released;
    let moved=false;
    for(const {n,c} of rows) {
      const holder=gridItem(n), ad=isAd(n);
      if(ad!==holder.hasAttribute('data-btr-ad'))holder.toggleAttribute('data-btr-ad',ad);
      if(!!c!==holder.hasAttribute('data-btr-ready'))holder.toggleAttribute('data-btr-ready',!!c);
      if(c&&!ad)readyCount++;
      let hit=null,dup=false;
      if(c&&!ad) {
        const meta=metaFrom(n,c);hit=checkCard(meta);
        c.mid=meta.mid;c.aid=meta.aid;
        if(!hit)infinite?.attachMore?.(n,n.querySelector('.bili-video-card__info--right')||n.querySelector('.bili-video-card__info'),meta);
        if(!hit&&dups?.has(c.url))dup=true;
      }
      mark(holder,'data-btr-filtered',hit?hit.label:null);
      again.push([holder,dup,c]);
      // 屏蔽了 N 个 counts the user's rules only; repeats of earlier batches are housekeeping, counted apart.
      if(hit)filtered.push({title:c.title,why:hit.label});else if(dup)repeats++;
      if(c&&!(ad&&settings.homeHideAds)&&!hit&&!dup)result.push(c);
    }
    // Repeats make room for fresh cards. Where there is nothing else (a batch of ours was taken away by a change of mode
    // or feed) they are the screen, and stay.
    const only=repeats>0&&!result.length&&!transaction&&(!t||t.done)&&!grid.querySelector(':scope > [data-btr-fill]');
    if(only)repeats=0;
    if(!hold)for(const [holder,dup,c] of again) {
      if(only&&dup)result.push(c);
      if((dup&&!only)!==holder.hasAttribute('data-btr-dup')){mark(holder,'data-btr-dup',dup&&!only);moved=true;}
    }
    if(readyCount&&!firstAt)firstAt=Date.now();
    // After ads are hidden the native last row can be short; the infinite feed tops it up (it owns the spares).
    if(settings.homeInfinite)requestAnimationFrame(()=>infinite?.fill?.());
    else if(!hold) {
      const renew=!!t&&!t.done;if(renew)t.done=true;
      if(topUp(renew))moved=true;
      // Repeats hidden and fresh cards in: the lead and the last full row are settled in this same frame.
      if(moved)slateLead();
    } else {
      // B 站's new cards are in, the repeats still up: a card of ours it now shows too goes, and the grid keeps its full
      // rows in this same frame instead of growing by a row until the lead is picked again.
      topUp(false,true);slateLead();
    }
    if(!settings.homeInfinite)infinite?.note?.(grid);
    clearTimeout(thinTimer);
    if(!settings.homeInfinite&&!hold&&filtered.length)thinTimer=setTimeout(thicken,500);
    // Our fresh cards belong to the batch too: the saved snapshot and the next press's repeats include them. While the
    // repeats are held the cards at the end are still the previous batch's, so they are left out until the swap.
    if(!hold)for(const n of grid.querySelectorAll(':scope > .feed-card[data-btr-fill]')) {
      const d=n.__btrCard;if(!d)continue;
      result.push(ownCard(d));
    }
    // The cold press has painted (repeats gone, fresh cards in): the control is free again; bookkeeping goes on.
    if(t&&t.done&&transaction&&!transaction.painted)painted();
    return core.cards(result);
  }
  /* ---------- history storage: one key per snapshot plus a small index ----------
     flowHistory:<tab> is the tab's index {v:2, at, epoch, snaps:[at…]}; each snapshot is flowHistory:<tab>#<at> =
     {at, epoch, cards}. Accepting a batch writes that batch's snapshot (about 10 KB) and the index, nothing else, so a
     press no longer rewrites (and every open tab's storage listener no longer receives) the whole history. Nothing is
     written at pagehide unless a save is still pending. Snapshots are read at idle after the first paint (dedupe works
     from this page's own batches, not from storage). The older single-record form is read once and rewritten. The
     flowHistory: prefix keeps the options page's 清空 and the daily sweep covering every key. */
  const snapKey=at=>`${storageKey}#${at}`;
  let stored=[], dirty=new Set(), historyLoaded=false, pendingAccepts=[], migrating=false;
  const idle=(fn,ms=1500)=>typeof requestIdleCallback==='function'?requestIdleCallback(fn,{timeout:ms}):setTimeout(fn,200);
  // A prerendered homepage (the address bar's guess) writes nothing the reader would later find: no history entry of a
  // batch never shown, no visit in the press habit, no sweep (C3). It catches up once it is shown.
  function afterShown(fn) {
    if(!document.prerendering)return fn();
    if(life)life.whenActive(fn);else document.addEventListener('prerenderingchange',fn,{once:true});
  }
  // The two storage readers validate every card with core.history. New
  // batches come from collect() through core.cards. Only expiry can change
  // for a snapshot already in this private array. Don't rebuild up to 900
  // URLs (and their image URLs) on every press and again on every save.
  const freshSnapshots=now=>snapshots.filter(s=>s.at<=now+60000&&now-s.at<core.TTL);
  let shownWait=false;
  function scheduleSave(now) {
    clearTimeout(saveTimer);saveTimer=0;
    if(!settings.homeHistory||!historyLoaded)return;
    if(document.prerendering){if(!shownWait){shownWait=true;afterShown(()=>{shownWait=false;scheduleSave();});}return;}
    const token=saveGeneration, epoch=clearEpoch;
    const run=()=>{
      saveTimer=0;
      const at=Date.now(), keep=freshSnapshots(at), ats=keep.map(x=>x.at);
      const write={[storageKey]:{v:2,at,epoch,snaps:ats}};
      for(const x of keep)if(migrating||dirty.has(x.at))write[snapKey(x.at)]={at:x.at,epoch,cards:x.cards};
      const gone=stored.filter(a=>!ats.includes(a)).map(snapKey);
      dirty.clear();migrating=false;stored=ats;
      saveChain=saveChain.catch(()=>{}).then(async()=>{
        if(token!==saveGeneration||!settings.homeHistory||epoch!==clearEpoch)return;
        await chrome.storage.local.set(write);
        if(gone.length)await chrome.storage.local.remove(gone);
        indexSelf(at).catch(()=>{});
      }).catch(()=>notify('历史暂未写入浏览器；当前标签页仍可回看。',true));
    };
    // Debounced: a batch that is still growing (lazy covers, a late card) is written once.
    if(now)run();else saveTimer=setTimeout(run,250);
  }
  /** This tab's snapshots, read at idle once the page has painted (or at once when ‹ needs them). */
  let historyJob=null;
  function loadHistory() {
    if(historyLoaded)return Promise.resolve();
    return historyJob||(historyJob=(async()=>{
      let list=[];
      try {
        if(stored.length) {
          const got=await chrome.storage.local.get(stored.map(snapKey));
          list=stored.map(a=>got[snapKey(a)]).filter(x=>x&&(Number(x.epoch)||0)===clearEpoch);
        }
      } catch(_){}
      if(historyLoaded)return; // cleared meanwhile
      historyLoaded=true;
      snapshots=core.history(list);index=snapshots.length-1;
      for(const [items,replace] of pendingAccepts.splice(0))keepSnapshot(items,replace);
      render();
    })().finally(()=>{historyJob=null;}));
  }
  /* Other tabs' saved histories expire after a week, and only the newest 20 are kept. That check runs at most
     once a day and goes by a small index (storage key → last save) instead of reading everything stored. */
  const INDEX='flowHistoryIndex', SWEPT='flowHistorySweptAt', DAY=86400000;
  let indexedAt=0;
  async function indexSelf(at) {
    if(at-indexedAt<3600000)return; // An hour's precision is plenty for a seven-day limit.
    const idx=(await chrome.storage.local.get(INDEX))[INDEX];
    await chrome.storage.local.set({[INDEX]:{...(idx&&typeof idx==='object'?idx:{}),[storageKey]:at}});indexedAt=at;
  }
  async function sweep(data) {
    const now=Date.now(), local=chrome.storage.local;
    if(now-(Number(data[SWEPT])||0)<DAY)return;
    const idx=data[INDEX]&&typeof data[INDEX]==='object'?{...data[INDEX]}:{};
    let keys, read={};
    if(typeof local.getKeys==='function')keys=await local.getKeys(); // Names only (Chrome 130+): also finds records the index missed.
    else if(data[INDEX])keys=Object.keys(idx);
    else{read=await local.get(null);keys=Object.keys(read);} // No index yet (first run after the update), no key listing: one full read, once.
    const all=keys.filter(k=>k.startsWith('flowHistory:')), listed=typeof local.getKeys==='function'||!data[INDEX]; // every key name is known
    keys=all.filter(k=>!k.includes('#')); // one index record per tab; its snapshots are <tab>#<at>
    const unknown=keys.filter(k=>!(k in idx));
    if(unknown.length){if(!(unknown[0] in read))read=await local.get(unknown);for(const k of unknown)idx[k]=Number(read[k]?.at)||0;}
    for(const k of Object.keys(idx))if(!keys.includes(k))delete idx[k];
    const expired=Object.entries(idx).sort((a,b)=>b[1]-a[1]).filter(([k,at],i)=>k!==storageKey&&(i>=20||now-at>core.TTL)).map(([k])=>k);
    for(const k of expired)delete idx[k];
    // Their snapshots: by name where the key list is known, else from each expired index record's own list.
    const gone=new Set(expired);
    // A snapshot past the seven days is no use to any tab either (history() drops it on load): it goes too.
    if(listed)for(const k of all){const [tab,at]=k.split('#');if(at!==undefined&&(gone.has(tab)||!keys.includes(tab)||now-Number(at)>core.TTL+DAY))gone.add(k);}
    else if(expired.length){const recs=await local.get(expired);for(const k of expired)for(const a of Array.isArray(recs[k]?.snaps)?recs[k].snaps:[])gone.add(`${k}#${a}`);}
    if(gone.size)await local.remove([...gone]);
    await local.set({[INDEX]:idx,[SWEPT]:now});
  }
  function clearHistory(epoch) {
    clearEpoch=Number(epoch)||0; saveGeneration++; clearTimeout(saveTimer); saveTimer=0;
    stored=[]; dirty.clear(); pendingAccepts=[]; historyLoaded=true; migrating=false;
    snapshots=[]; index=-1; liveReady=true; candidateKey=''; // Current native page still exists; do not re-save it as the next refresh baseline.
    clearTimeout(settleTimer); finishTransaction(); closeHistory(); render();
    // Do not immediately recapture the page after the user explicitly clears history.
  }
  function notify(text,error=false) {status=text;statusError=error;render();}
  /* ---------- before hydration: the first paint is already the final layout (场记) ----------
     B 站 server-renders its first screen; Vue hydrates those nodes 1–3 s later. Inserting nodes before that breaks
     hydration (hydration-signal.js), attributes survive it. So while the parser streams the grid in, one pass per frame
     marks ads, blocked cards, empty slots, the lead and the cut to full rows, as the hydrated page will. The lead and the
     cut need the whole first screen: the grid is held unseen (html[data-btr-early-wait], capped at EARLY_CAP_MS by the
     stylesheet) until a pass over the complete grid, with the user's rules known (start()), has run; the release lands in
     the same frame, and the observer goes. Attribute writes only. */
  // A larger cover for the 2×2 lead. Off until measured: a bigger image is a later, larger LCP candidate.
  let leadHires=false;
  try{leadHires=localStorage.getItem('btr-lead-hires')==='1';}catch(_){}
  let early=null;
  function earlyPass() {
    if(hydrated()||!isHome()||!/(^|\s)home(\s|$)/.test(root()?.getAttribute('data-btr-slate')||''))return;
    let g=null,frame=0,waits=0;
    // The grid may be drawn: the attribute goes in this frame (look runs inside requestAnimationFrame), with the marks.
    const release=()=>{if(rootHas('data-btr-early-wait')){toggle('data-btr-early-wait',false);if(rootFrame){cancelAnimationFrame(rootFrame);flushRoot();}}};
    const stop=()=>{early?.obs.disconnect();cancelAnimationFrame(frame);early=null;release();};
    // The grid is complete once the parser has produced anything after it.
    const complete=n=>{for(;n&&n!==document.body;n=n.parentElement)if(n.nextSibling)return true;return document.readyState!=='loading';};
    const look=()=>{
      frame=0;
      if(hydrated()){stop();return;}
      if(!rootHas('data-btr-home-clean')||rootHas('data-btr-home-fallback')){release();return;}
      if(!g?.isConnected)g=document.querySelector(SSR_GRID);
      if(!g)return;
      const whole=complete(g),sh=globalThis.__BTR_SLATE_HOME__;
      // The stage lays its lead out with slate-home.js (injected right after this file), so it waits for it like the pass below.
      if(batchBack&&!stage&&sh)stageBack(g);
      markEarly(g,whole);
      // slate-home.js (the lead and the cut) is injected right after this file; a frame or two may come first.
      if(!sh&&waits++<30){ask();return;}
      if(!whole)return;
      // The whole first screen is marked: no more parser records to look at (start() asks once more with the rules).
      early.obs.disconnect();
      if(ready){earlyBar();release();}
    };
    const ask=()=>{if(!frame)frame=requestAnimationFrame(look);};
    early={obs:new MutationObserver(ask),ask};
    // At document_start nothing has been styled yet, so the hold goes in now, with the flags above, instead of costing
    // the first frame a root write of its own (C10).
    if(!performance.getEntriesByType('paint').length)root().setAttribute('data-btr-early-wait','');else toggle('data-btr-early-wait',true);
    early.obs.observe(document.documentElement,{childList:true,subtree:true});
    document.addEventListener('DOMContentLoaded',ask,{once:true});
    ask();
  }
  function markEarly(g,complete) {
    const hideAds=rootHas('data-btr-hide-ads'), rules=ready&&!fallback;
    for(const n of g.querySelectorAll(CARD)) {
      if(owns(n)||n.closest('.recommended-swipe'))continue;
      const holder=gridItem(n),ad=hideAds&&isAd(n),c=ad?null:cardFrom(n);
      mark(holder,'data-btr-ad',ad);
      // Start lookups while the native screen hydrates. Never hold first paint for the network.
      if(rules&&c){const hit=checkCard(metaFrom(n,c));mark(holder,'data-btr-filtered',hit?hit.label:null);}
    }
    if(!complete)return; // the lead and the cut wait for the whole first screen, so neither moves while it streams in
    markEmpty(g);
    const sh=globalThis.__BTR_SLATE_HOME__;
    try{sh?.mark?.(g);}catch(_){}
    if(leadHires)hires(g.querySelector(':scope > [data-btr-hero]'));
  }
  /** The lead's cover from a 1280-wide picture (hdslb resizes on request): attribute writes, before it is painted. */
  function hires(item) {
    if(!item||item.hasAttribute('data-btr-hires'))return;
    item.setAttribute('data-btr-hires','');
    for(const x of item.querySelectorAll('.bili-video-card__cover source[srcset],.bili-video-card__cover img')) {
      for(const a of ['srcset','src']){const v=x.getAttribute(a);if(v&&v.includes('@672w_378h_1c'))x.setAttribute(a,v.replace('@672w_378h_1c','@1280w_720h_1c'));}
    }
  }
  /* ---------- 场记 masthead ---------- */
  let askTimer=0;
  const slateOn=()=>/(^|\s)home(\s|$)/.test(root()?.getAttribute('data-btr-slate')||'');
  const SVG_NS='http://www.w3.org/2000/svg';
  function glyph(d,w=2){const v=document.createElementNS(SVG_NS,'svg');v.setAttribute('viewBox','0 0 24 24');v.setAttribute('aria-hidden','true');const p=document.createElementNS(SVG_NS,'path');p.setAttribute('d',d);p.setAttribute('fill','none');p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width',String(w));p.setAttribute('stroke-linecap','round');p.setAttribute('stroke-linejoin','round');v.append(p);return v;}
  const CHANNELS=[['番剧','https://www.bilibili.com/anime/'],['国创','https://www.bilibili.com/guochuang/'],['动画','https://www.bilibili.com/c/douga/'],['游戏','https://www.bilibili.com/c/game/'],['知识','https://www.bilibili.com/c/knowledge/'],['科技','https://www.bilibili.com/c/tech/'],['美食','https://www.bilibili.com/c/food/'],['影视','https://www.bilibili.com/c/cinephile/'],['音乐','https://www.bilibili.com/c/music/'],['体育','https://www.bilibili.com/c/sports/']];
  function channels() {
    // B 站's own channel row (hidden under the redesign) is the source; the list above only covers pages without it.
    const own=[...document.querySelectorAll('.bili-header__channel .channel-items__left a.channel-link,.bili-header__channel a.channel-link')]
      .map(a=>[a.textContent.trim(),a.href]).filter(([t,h])=>t&&/^https:\/\/[\w.]*bilibili\.com\//.test(h)&&t.length<=4);
    const list=own.length>=4?own.slice(0,12):CHANNELS;
    return list.concat([['更多 ›','https://www.bilibili.com/c/']]).filter((x,i,a)=>a.findIndex(y=>y[0]===x[0])===i);
  }
  function buildMast() {
    const m=el('section','mast');m.setAttribute('aria-label','推荐');
    const h1=el('h1');h1.setAttribute('aria-label','推荐');for(const ch of '推荐'){const sp=el('span');sp.append(el('i',null,ch));h1.append(sp);}
    const chan=el('nav','chan');chan.setAttribute('aria-label','分区');
    // The status line: only its words are a polite live region; the 屏蔽了 N 个 button sits next to it, outside.
    const right=el('div','mr'),note=el('span','note'),live=el('span','live');live.setAttribute('role','status');live.setAttribute('aria-live','polite');note.append(live);
    // One take control: the take number is the position in this tab's history, ‹ › step through it.
    const hist=el('span','hist'),back=button('‹',()=>step(-1),'上一批（本地快照）'),cnt=el('span','tk'),next=button('›',()=>step(1),'下一批');
    back.setAttribute('aria-label','上一批');next.setAttribute('aria-label','下一批');hist.append(back,cnt,next);
    const modes=el('span','modes');modes.setAttribute('role','group');modes.setAttribute('aria-label','首页模式');
    // One switch for the two ways to browse. In 换一批 mode its own segment is also the button that swaps the batch.
    const mb=button('',e=>{if(infiniteMode())choose('batch');else refresh(e);}),mi=button('',()=>{if(!infiniteMode())choose('infinite');},'快到底时自动补充推荐');
    intent(mb);
    mb.append(glyph('M20 12a8 8 0 1 1-2.34-5.66M20 4v4.5h-4.5'),document.createTextNode('换一批'));mi.append(glyph('M12 5v14m-6-6 6 6 6-6'),document.createTextNode('往下刷'));modes.append(mb,mi);
    const ask=el('form','ask'),ai=el('input'),send=el('button',null,'找一批');
    ai.placeholder='换个口味，比如「夜市小吃」';ai.maxLength=100;ai.enterKeyHint='search';ai.setAttribute('aria-label','想看什么，用一句话说');send.type='submit';
    ask.append(glyph('M4 19.5 5.2 15A8 8 0 1 1 9 18.8ZM9 11h6',1.8),ai,send);
    ask.addEventListener('submit',e=>{e.preventDefault();const q=ai.value.trim();if(!q)return;
      // The AI bar (progress, filters, 回到推荐) shows while the search runs; data-btr-ai-feed takes over once a batch lands.
      root().setAttribute('data-btr-slate-asking','');clearTimeout(askTimer);askTimer=setTimeout(()=>root().removeAttribute('data-btr-slate-asking'),90000);
      globalThis.__BTR_AI_FEED__?.start(q);ai.value='';ai.blur();});
    // The time line sits right before the switch it belongs to (one cluster on the right, 12px apart); the take control,
    // unseen until there is a second batch, keeps its place on the outer side, so nothing in the row moves when it shows.
    // ai-feed.js hands focus back here when the control it was on goes (回到推荐, 取消搜索, Esc).
    document.addEventListener('btr-ai-ask-focus',e=>{if(!ask.isConnected||ask.hidden)return;const t=e.detail?.text;if(t){ai.value=t;ai.scrollIntoView({block:'center'});}ai.focus({preventScroll:true});if(t)ai.setSelectionRange(t.length,t.length);});
    const resume=el('a','resume');resume.hidden=true;
    const density=el('label','density'), size=el('select');
    size.setAttribute('aria-label','封面大小');
    size.title='封面大小';
    for(const [value,text] of [['compact','小封面'],['normal','标准'],['large','大封面']]){
      const o=el('option',null,text);o.value=value;size.append(o);
    }
    size.addEventListener('change',async()=>{
      try{await chrome.storage.sync.set({homeDensity:size.value});}
      catch(_){size.value=settings.homeDensity;notify('封面大小未保存，请重试',true);}
    });
    density.append(glyph('M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',1.6),size,glyph('M5 9l7 7 7-7'));
    right.append(resume,hist,note,density,modes,ask);
    m.append(h1,chan,right);
    Object.assign(refs,{mDensity:size,mResume:resume,mast:m,mChan:chan,mNote:note,mLive:live,mNoteSig:'',mHist:hist,mCnt:cnt,mBack:back,mNext:next,mModeB:mb,mModeI:mi,mAsk:ask});
    shadow.append(m);
    resumeStart();
  }

  /* ---------- 继续看 ----------
     The newest video in the owner's own history that was left part-way, in the masthead: B 站 resumes it where it
     stopped. Drawn at mount from this origin's mirror, so the row does not move when the fresh answer arrives at idle.
     Logged out: nothing, no request. Off with 看过的进度 (slateSeen). */
  const RESUME_KEY='btr-resume', R_DAY=864e5;
  let resumeAsked=false, resumeOn=true;
  const signedIn=()=>/(?:^|;\s*)DedeUserID=\d+/.test(document.cookie);
  /** One history item → what the pill shows, or null when it is not worth resuming. */
  function resumeOf(it,now=Date.now()) {
    const h=it?.history||{}, dur=+it?.duration||0, at=+it?.progress||0, when=(+it?.view_at||0)*1000;
    if(!/^(?:archive|pgc)$/.test(h.business||'')||at<=10||dur<60||at>dur-20||now-when>7*R_DAY)return null;
    const href=h.business==='pgc'&&h.epid?`https://www.bilibili.com/bangumi/play/ep${h.epid}`
      :/^BV\w{10}$/.test(h.bvid||'')?`https://www.bilibili.com/video/${h.bvid}/${h.page>1?`?p=${h.page}`:''}`:'';
    if(!href)return null;
    const title=String(h.business==='pgc'&&it.show_title?`${it.title} ${it.show_title}`:it.title||'').trim();
    const cover=String(it.cover||it.covers?.[0]||'').replace(/^http:/,'https:');
    return title?{href,title,cover:/^https:\/\/[\w.]+\.hdslb\.com\//.test(cover)?cover:'',at,dur,when}:null;
  }
  const clock=t=>{const h=Math.floor(t/3600),m=Math.floor(t%3600/60),two=n=>String(n).padStart(2,'0');return h?`${h}:${two(m)}:${two(t%60)}`:`${m}:${two(t%60)}`;};
  function drawResume(r) {
    const a=refs.mResume;if(!a)return;
    if(!r||!resumeOn||!signedIn()){a.hidden=true;a.replaceChildren();return;}
    const left=Math.max(1,Math.round((r.dur-r.at)/60));
    const th=el('span','th'),img=el('img'),bar=el('i'),tx=el('span','tx');
    img.alt='';img.decoding='async';img.referrerPolicy='no-referrer';if(r.cover)img.src=`${r.cover}@112w_64h_1c.webp`;
    bar.style.setProperty('--p',String(Math.min(1,r.at/r.dur).toFixed(3)));th.append(img,bar);
    tx.append(el('small',null,`继续看 · 还剩 ${left} 分钟`),el('b',null,r.title));
    a.href=r.href;a.title=`${r.title}\n看到 ${clock(r.at)}，点一下接着看`;
    a.setAttribute('aria-label',`继续看：${r.title}，还剩 ${left} 分钟`);
    a.replaceChildren(th,tx);a.hidden=false;
  }
  function resumeStart() {
    let cached=null;try{cached=JSON.parse(localStorage.getItem(RESUME_KEY)||'null');}catch(_){}
    if(cached&&Date.now()-(cached.when||0)<7*R_DAY)drawResume(cached);
    chrome.storage.sync.get({slateSeen:true}).then(v=>{resumeOn=v.slateSeen!==false;if(!resumeOn)drawResume(null);}).catch(()=>{});
    if(resumeAsked||!signedIn())return;
    resumeAsked=true;
    const ask=async()=>{
      if(!resumeOn)return;
      try{
        const r=await fetch('https://api.bilibili.com/x/web-interface/history/cursor?ps=12&type=all',{credentials:'include'});
        const j=await r.json();if(j?.code!==0)return;
        const pick=(j.data?.list||[]).map(it=>resumeOf(it)).find(Boolean)||null;
        try{if(pick)localStorage.setItem(RESUME_KEY,JSON.stringify(pick));else localStorage.removeItem(RESUME_KEY);}catch(_){}
        drawResume(pick);
      }catch(_){/* offline or blocked: the mirror stays */}
    };
    const later=()=>typeof requestIdleCallback==='function'?requestIdleCallback(ask,{timeout:4000}):setTimeout(ask,1500);
    if(document.readyState==='complete')later();else addEventListener('load',later,{once:true});
  }
  chrome.storage.onChanged.addListener((c,area)=>{if(area==='sync'&&c.slateSeen){resumeOn=c.slateSeen.newValue!==false;if(!resumeOn)drawResume(null);else{let x=null;try{x=JSON.parse(localStorage.getItem(RESUME_KEY)||'null');}catch(_){}drawResume(x);}}});

  function renderMast() {
    const on=slateOn();
    bar.toggleAttribute('data-slate',on);
    bar.toggleAttribute('data-motion',on&&/(^|\s)motion(\s|$)/.test(root().getAttribute('data-btr-slate')||'')&&!ui?.reduced?.matches);
    if(!on)return;
    if(!refs.mast)buildMast();
    if(!refs.mChan.childElementCount)for(const [t,h] of channels()){const a=el('a',null,t);a.href=h;refs.mChan.append(a);}
    const inf=infiniteMode(),plain=endless();
    if(refs.mDensity.value!==settings.homeDensity)refs.mDensity.value=settings.homeDensity;
    refs.mModeB.setAttribute('aria-pressed',String(!inf));refs.mModeI.setAttribute('aria-pressed',String(inf));
    refs.mModeB.parentElement.hidden=plain;
    refs.mModeB.setAttribute('aria-busy',String(!inf&&(busy||waiting)));
    refs.mModeB.title=inf?'一屏一屏地挑，看完再换':busy||waiting?'正在换一批':'再换一批（不刷新页面）';
    // Until the stored snapshots are read (at idle) the count is the index's, plus this page's accepted batches, so the
    // number shown at mount is the one the reader will see: no flip, and the control never pops into the row.
    const total=historyLoaded?snapshots.length:stored.length+pendingAccepts.filter(([,replace])=>!replace).length;
    refs.mHist.hidden=inf||plain||!settings.homeHistory;
    // With one batch there is nowhere to step: the control keeps its place unseen until a second batch exists, so the
    // masthead has one readout (the time) and no dead chevrons.
    refs.mHist.classList.toggle('empty',total<2);
    refs.mBack.disabled=busy||(historyLoaded?index<=0:total<2);refs.mNext.disabled=busy||index<0||index>=snapshots.length-1;
    take(total?(historyLoaded?index+1:total):0,total);
    refs.mAsk.hidden=!document.getElementById('btr-ai-feed');
    const at=snapshots[index]?.at?new Date(snapshots[index].at):firstAt?new Date(firstAt):null, n=filtered.length;
    const when=at?`${String(at.getHours()).padStart(2,'0')}:${String(at.getMinutes()).padStart(2,'0')}`:'';
    // render() runs on every frame in which card facts arrive: touch the line only when what it says changes, so a
    // screen reader hears it once.
    const tip=n?filtered.slice(0,12).map(f=>`「${f.title.slice(0,24)}」— ${f.why}`).join('\n')+(n>12?`\n……共 ${n} 个`:''):'';
    const saved=!!view;
    const sig=JSON.stringify([status,statusError,plain,when,saved,n,tip,repeats]);
    if(sig===refs.mNoteSig)return;
    refs.mNoteSig=sig;
    refs.mNote.classList.toggle('error',statusError);
    for(const x of [...refs.mNote.children])if(x!==refs.mLive)x.remove();
    if(status){refs.mLive.textContent=status;}
    else if(plain){refs.mLive.textContent='往下滑一直加载';}
    else{refs.mLive.replaceChildren();
      // One line: when this batch came, then how many the rules held back (opens the rules).
      // Repeats of earlier batches are not the rules' doing: a quiet tooltip on the time, never part of the count.
      // A saved batch says so here, where the time already is: the grid below keeps its place (no caption row over it).
      if(when){const t=el('span');t.append(el('b',null,when),document.createTextNode(saved?' 的快照':' 更新'));t.title=saved?'本地保存的一批，悬停不预览；› 或 Esc 回到当前':repeats?`已去掉 ${repeats} 个重复`:'';refs.mLive.append(t);}
      if(n){if(when)refs.mNote.append(el('span',null,'·'));const b=button(`屏蔽了 ${n} 个`,()=>openQuick(),tip);b.className='blk';refs.mNote.append(b);}}
  }
  /** ‹ 03 / 07 ›: the digits that change flip in (the same flip as the batch takes), unless motion is off. */
  let shownTake='';
  function take(n,total) {
    const cur=n?String(n).padStart(2,'0'):'',all=String(total).padStart(2,'0'),sig=`${cur}/${all}`;
    if(sig===shownTake)return;
    const was=shownTake.split('/')[0];shownTake=sig;
    const b=el('b');b.setAttribute('aria-hidden','true');
    [...cur].forEach((d,i)=>{const f=el('span','flip'),x=el('i',null,d);if(was&&was[i]!==d&&motionOn())x.className='in';f.append(x);b.append(f);});
    const t=el('span','all',` / ${all}`);t.setAttribute('aria-hidden','true');
    // A span may not carry a name (aria-label is ignored on it): the position is plain text for screen readers.
    refs.mCnt.replaceChildren(el('span','sr',n?`第 ${n} 批，共 ${total} 批`:''),b,t);
    if(!infiniteMode())document.dispatchEvent(new CustomEvent('btr-feed-batch',{detail:{mode:'batch',n,total}}));
  }
  /* The classic toolbar and first-visit chooser exist only in the classic look: under 场记 the masthead does their
     work, so they are not built at all (they were built and hidden before). */
  function buildToolbar() {
    if(refs.nav)return;
    refs.nav=el('nav','toolbar');refs.nav.setAttribute('aria-label','推荐批次');
    refs.status=el('span','status');refs.status.setAttribute('role','status');refs.status.setAttribute('aria-live','polite');
    refs.back=button('← 上一批',()=>step(-1),'只回看本地快照，不重新请求推荐');
    refs.next=button('下一批 →',()=>step(1),'前进到已保存的下一批');
    refs.count=el('span','count','—');
    refs.refresh=button('换一批',refresh,'使用 B 站原生换一换，不刷新整个页面');refs.refresh.className='refresh';
    refs.settings=button('设置',()=>globalThis.__BTR_QUICK__?globalThis.__BTR_QUICK__.open('home'):chrome.runtime.sendMessage({type:'flow-open-options'}).catch(()=>notify('请从扩展图标打开增强设置。',true)),'哔哩节流阀快捷面板');
    refs.mode=button('',()=>openQuick(),'切换首页模式（换一批 / 往下刷）');refs.mode.className='mode';
    refs.blocked=button('',()=>openQuick(),'');refs.blocked.className='blocked';refs.blocked.hidden=true;
    refs.sep=el('span','separator');
    refs.nav.append(refs.status,refs.mode,refs.blocked,refs.back,refs.count,refs.next,refs.sep,refs.refresh,refs.settings);
    shadow.append(refs.nav);
  }
  function render() {
    if(!bar)return;
    if(slateOn()){if(refs.chooser){refs.chooser.remove();refs.chooser=null;}renderMast();return;}
    buildToolbar();
    const inf=infiniteMode(), plain=endless();
    // 换一批 mode: browse batches. 无限下滑 mode: no batch buttons at all; the feed below is the batches.
    for(const k of ['back','next','count','sep','refresh'])refs[k].hidden=inf||plain;
    if(!inf&&!plain)refs.back.hidden=refs.next.hidden=refs.count.hidden=refs.sep.hidden=!settings.homeHistory; // no lone divider when history is off
    refs.mode.replaceChildren(...(inf?[el('b',null,'往下刷'),document.createTextNode(' · 往下滑加载')]
      :plain?[el('b',null,'海外版首页'),document.createTextNode(' · 这里没有「换一换」，B 站会一直往下加载；屏蔽规则照常生效')]
      :[el('b',null,'换一批模式'),document.createTextNode(settings.homeHistory?' · 可回看上一批':'')]));
    const n=filtered.length;refs.blocked.hidden=!n;
    if(n){refs.blocked.textContent=`已屏蔽 ${n} 个`;refs.blocked.title=filtered.slice(0,12).map(f=>`「${f.title.slice(0,24)}」— ${f.why}`).join('\n')+(n>12?`\n……共 ${n} 个`:'')+'\n点击管理屏蔽规则';}
    renderChooser();
    renderMast(); // hides the masthead when 场记 was switched off
    refs.back.disabled=busy||index<=0;
    refs.next.disabled=busy||index<0||index>=snapshots.length-1;
    refs.count.textContent=snapshots.length?`${index+1} / ${snapshots.length}`:'—';
    refs.count.title='本标签页保存的推荐批次；不是分页请求';
    refs.refresh.textContent=busy?'更新中…':'换一批';refs.refresh.disabled=busy;refs.refresh.setAttribute('aria-busy',String(busy));
    refs.status.textContent=status;refs.status.classList.toggle('error',statusError);
    refs.nav.setAttribute('aria-busy',String(busy));
  }
  function columnCount() {
    if(!grid||!bar)return;
    // While browsing history or an AI theme feed the native grid is hidden, so keep the last known count.
    if(root().hasAttribute('data-btr-history-open')||root().hasAttribute('data-btr-ai-feed'))return;
    let next;
    const sh=globalThis.__BTR_SLATE_HOME__;
    if(slateOn()&&root().hasAttribute('data-btr-home-clean')&&sh?.columns) {
      // 场记: the breakpoints of slate-home.css (5 / 4 / 3 / 2 columns, gaps 24 × 40 from 1600 px, 20 × 32 below): no style read.
      const wide=innerWidth>=1600;
      next={count:sh.columns(),gap:wide?'24px':'20px',rowGap:wide?'40px':'32px'};
    } else {
      const cs=getComputedStyle(grid), parts=cs.gridTemplateColumns.split(/\s+/).filter(Boolean);
      const count=parts[0]==='none'?Math.max(1,Math.floor(grid.clientWidth/250)):parts.length;
      next={count:Math.max(1,Math.min(10,count)),gap:cs.columnGap==='normal'?'20px':cs.columnGap,rowGap:cs.rowGap==='normal'?'20px':cs.rowGap};
    }
    if(next.count===lastColumns.count&&next.gap===lastColumns.gap&&next.rowGap===lastColumns.rowGap&&bar.style.getPropertyValue('--btr-columns'))return;
    lastColumns=next;
    bar.style.setProperty('--btr-columns',String(next.count));bar.style.setProperty('--btr-gap',next.gap);bar.style.setProperty('--btr-row-gap',next.rowGap);
    infinite?.theme();
  }
  function makeBar() {
    if(bar)return;
    bar=el('btr-toolbar');bar.id='btr-flow-toolbar';bar.dataset.btrFlowOwned='';
    shadow=bar.attachShadow({mode:'open'});shadow.append(el('style',null,uiCSS));
  }
  function ensureBar() {
    if(!grid?.parentElement)return;
    makeBar();
    // The masthead drawn before hydration (earlyBar) takes its place in the flow, over the same box, in this task.
    if(bar.hasAttribute('data-btr-early')){bar.removeAttribute('data-btr-early');bar.inert=false;toggle('data-btr-mast-early',false);}
    if(bar.parentNode!==grid.parentNode||(bar.nextElementSibling!==grid&&!(bar.nextElementSibling?.id==='btr-ai-feed'&&bar.nextElementSibling.nextElementSibling===grid)))grid.before(bar); // the 场记 AI strip (ai-feed.js) may sit between
    toggle('data-btr-home-ui',true); columnCount();render();theme();infinite?.sync();
  }
  /* 场记, before hydration: the masthead goes up with the grid's first frame (R2-3) instead of ~250 ms after it, when
     hydration lets ensureBar() put it into B 站's tree. Until then it hangs off <html>, outside the tree Vue hydrates,
     anchored over the box slate-home.css keeps for it (anchor-name on the feed area, in the skin), with the 「推荐」
     placeholder there hidden under it; it is inert, since 换一批 and the history steps need the mounted grid. Same
     node, same shadow root: at mount it only changes parents, so nothing on screen moves. The time line reads the
     batch on screen as having arrived now. */
  function earlyBar() {
    if(bar||!active()||!slateOn()||hydrated()||!document.body)return;
    mountSkin();makeBar();
    // A root :has(>btr-toolbar) invalidates every card on unrelated DOM
    // insertions (dialogs, notices, previews). Only this flag changes twice.
    bar.setAttribute('data-btr-early','');bar.inert=true;
    toggle('data-btr-mast-early',true);
    if(!firstAt)firstAt=Date.now();
    root().append(bar);render();theme();
  }
  const openQuick=()=>globalThis.__BTR_QUICK__?globalThis.__BTR_QUICK__.open('home'):chrome.runtime.sendMessage({type:'flow-open-options',hash:'home'}).catch(()=>{});
  /* First visit: ask once which way the homepage should work. Both stay one click away in the quick panel. */
  function renderChooser() {
    const want=active()&&!slateOn()&&!settings.homeModeChosen&&!view&&!grid?.closest('.recommended-container_overseas'); // Nothing to choose where there is no 换一换.
    if(!want){if(refs.chooser){const c=refs.chooser;refs.chooser=null;ui?ui.fadeOut(c,180):c.remove();}return;}
    if(refs.chooser)return;
    const box=el('section','chooser');box.setAttribute('aria-label','选择首页模式');
    box.append(el('h3',null,'想怎么刷首页？'),el('p',null,'两种方式各有各的玩法，选一个就好。以后可以在右下角快捷面板「首页」里随时切换。'));
    const opts=el('div','opts');
    const opt=(mode,title,text,bars)=>{const b=button('',()=>choose(mode));b.className='opt';const pic=el('span','pic');
      bars.forEach((y,i)=>{const r=el('i');r.style.top=`${y}px`;if(mode==='batch'&&i===bars.length-1)r.style.background='rgba(0,174,236,.55)';pic.append(r);});
      const t=el('span');t.append(el('b',null,title),el('span',null,text));b.append(pic,t);return b;};
    opts.append(opt('batch','换一批','一屏一屏地挑。点「换一批」看新推荐，手滑了用「上一批」翻回去，前几批出现过的视频不再重复。',[8,20,32]),
      opt('infinite','往下刷','接近底部时自动补充新视频，往回滚也能看。',[6,16,26,36]));
    const later=button('先用默认的「换一批」',()=>choose('batch'));later.className='later';
    box.append(opts,later);refs.chooser=box;refs.nav.before(box);
    ui?.animate(box,[{opacity:0,transform:'translateY(-4px)'},{opacity:1,transform:'none'}],{duration:ui.MOTION.mid});
  }
  async function choose(mode) {
    try{await chrome.storage.sync.set({homeInfinite:mode==='infinite',homeModeChosen:true});}
    catch(_){notify('没保存上，请在快捷面板里选择模式。',true);}
  }
  function closeHistory() {if(view)infinite?.closeMenu?.();view?.remove();view=null;toggle('data-btr-history-open',false);infinite?.sync();}
  /** A snapshot's stats text ("182.5万 · 368") as plays and danmaku. */
  function snapshotNums(c){
    const p=String(c.stats||'').split('·').map(x=>x.trim()).filter(Boolean),at=p.find(x=>/^@\d{9,11}$/.test(x)),n=p.filter(x=>x!==at);
    return {views:n[0]||'',danmaku:n[1]||'',pubdate:at?Number(at.slice(1)):0};
  }
  /** A saved batch laid out like the live grid: the 场记 lead first (2×2, chosen as slate-home.js chooses), and only
   * full rows. → {list, lead}: lead is the index in list, -1 for none. */
  function snapshotLayout(cards) {
    let list=cards.slice(),lead=-1;
    const cols=Math.max(1,(slateOn()&&globalThis.__BTR_SLATE_HOME__?.columns?.())||lastColumns.count||5),flags=` ${root().getAttribute('data-btr-slate')||''} `,pick=globalThis.__BTR_SLATE_HOME__?.pick;
    if(slateOn()&&flags.includes(' hero ')&&pick&&list.length+3>=2*cols) {
      const num=t=>{const v=feed?feed.parseCount(t):-1;return v>=0?v:NaN;};
      const i=pick(list.map(c=>{const n=snapshotNums(c);return {views:num(n.views),danmaku:num(n.danmaku),seconds:feed?feed.parseDuration(c.duration):0};}),4).index;
      if(i>=0){list=[list[i],...list.filter((_,k)=>k!==i)];lead=0;}
    }
    if(slateOn()&&cols>1) {
      const extra=(list.length+(lead>=0?3:0))%cols;
      if(extra&&list.length-extra>=cols)list=list.slice(0,list.length-extra);
    }
    return {list,lead};
  }
  /** ‹ / › (d = ∓1) and back to the live batch (Infinity). A cold press that has painted but not yet settled is
   * settled first, so the step counts from the batch on screen, not from the one before the press. */
  function step(d) {
    commit();
    if(!historyLoaded){loadHistory().then(()=>step(d)).catch(()=>{});return;}
    show(d===Infinity?snapshots.length-1:index+d);
  }
  function show(wanted) {
    commit();
    if(busy||wanted<0||wanted>=snapshots.length||!bar)return;
    const wasHistory=!!view; if(!wasHistory)liveScroll=window.scrollY;
    index=wanted;closeHistory();render();
    if(wanted===snapshots.length-1&&liveReady) {
      if(wasHistory){window.scrollTo({top:liveScroll,behavior:'instant'});ui?.animate(grid,[{opacity:0},{opacity:1}],{duration:ui.MOTION.mid});}
      return;
    }
    view=el('section');view.id='btr-flow-history';view.setAttribute('aria-label','已保存的推荐');
    // The classic toolbar has no place for the note: a caption row with its way back. Under 场记 the masthead's time
    // line says it (renderMast) and ‹ › or Esc step back, so the saved grid starts where the live one did.
    if(!slateOn()){const head=el('header','history-head');
      head.append(el('p',null,`${new Date(snapshots[index].at).toLocaleString()} · 已保存快照（无悬停预览）`),button('返回当前推荐',()=>step(Infinity)));
      view.append(head);}
    const cards=el('div','grid');
    const {list,lead}=snapshotLayout(snapshots[index].cards);
    // History keeps the bare /video/<id> (home-core); a link opens the slash form B 站 serves, which the bare one 301s to.
    const served=u=>/\/video\/[^/?#]+$/.test(u)?`${u}/`:u;
    list.forEach((c,i)=>{
      const a=el('a',i===lead?'card lead':'card');a.href=served(c.url);a.target='_blank';a.rel='noopener noreferrer';
      const cover=el('div','cover'),n=snapshotNums(c);
      if(c.image){const img=el('img');img.alt='';img.loading='lazy';img.decoding='async';img.addEventListener('load',()=>img.classList.add('loaded'),{once:true});img.addEventListener('error',()=>img.classList.add('loaded'),{once:true});img.src=c.image;cover.append(img);}
      // Plays and danmaku on the picture, each with its word, as on the live cards; the lead says them after its UP name.
      const tag=el('span','nums');for(const [v,unit] of [[n.views,'播放'],[n.danmaku,'弹幕']])if(v){const x=el('span');x.append(el('b',null,v),el('i',null,unit));tag.append(x);}
      const readouts=el('span','readouts');
      if(tag.childElementCount)readouts.append(tag);
      if(c.duration)readouts.append(el('span','duration',c.duration));
      if(readouts.childElementCount)cover.append(readouts);
      // The UP line as the live cards print it: name, then the date (· 3小时前, · 11月5日) in the quieter ink.
      const meta=el('div','meta'),date=n.pubdate?globalThis.__BTR_HOME_INFINITE__?.stamp?.(n.pubdate)||'':'';meta.append(el('span','up',c.author||''));
      if(date)meta.append(el('span','date',`· ${date}`));
      for(const [v,unit] of [[n.views,'播放'],[n.danmaku,'弹幕']])if(v){const x=el('span','num');x.append(el('b',null,v),document.createTextNode(unit));meta.append(x);}
      const title=el('div','title',c.title);title.title=c.title;
      const cell=el('div',i===lead?'saved-cell saved-lead':'saved-cell');
      cell.savedMeta={...c,bvid:c.url.match(/BV[0-9A-Za-z]{10}/)?.[0],seconds:feed?.parseDuration(c.duration),pubdate:n.pubdate,viewCount:feed?.parseCount(n.views)};
      a.append(cover,title,meta);cell.append(a);cards.append(cell);
      infinite?.attachMore?.(cell,cell,cell.savedMeta);
    });
    view.append(cards);shadow.append(view);filterHistory();toggle('data-btr-history-open',true);infinite?.sync();render();
    // Cross-fade between snapshots: the new grid fades up while the bar stays put.
    ui?.animate(view,[{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:ui.MOTION.mid});
    // History lives in normal flow, never covers the search, navigation or bottom video row.
    if(bar.getBoundingClientRect().top<64)bar.scrollIntoView({block:'start',behavior:'instant'});
  }
  function accept(items,replaceLatest=false) {
    if(items.length<2)return;
    acceptedKey=nativeKey;
    const urls=new Set(items.map(c=>c.url));
    if(!replaceLatest||!firstAt)firstAt=Date.now();
    if(replaceLatest&&pageBatches.length)pageBatches[pageBatches.length-1]=urls;else pageBatches=[...pageBatches,urls].slice(-25);
    // The snapshot waits for the stored ones when they are not read yet; this page's dedupe (pageBatches) does not.
    if(settings.homeHistory){if(historyLoaded)keepSnapshot(items,replaceLatest);else pendingAccepts.push([items,replaceLatest]);}
    liveReady=true; render();
  }
  function keepSnapshot(items,replaceLatest) {
    const atLatest=index>=snapshots.length-1, old=snapshots[index];
    if(replaceLatest&&snapshots.length){snapshots=[...snapshots.slice(0,-1),{...snapshots.at(-1),cards:items}];dirty.add(snapshots.at(-1).at);}
    else {
      const now=Date.now();
      snapshots=freshSnapshots(now);
      const last=snapshots.at(-1);
      if(!last||core.key(last.cards)!==core.key(items)) {
        // Consecutive batches need distinct keys even in the same millisecond.
        const at=last?Math.max(now,last.at+1):now;
        snapshots.push({at,cards:items});
        if(snapshots.length>core.MAX_SNAPSHOTS)snapshots.shift();
        dirty.add(at);
      }
    }
    if(atLatest||index<0)index=snapshots.length-1;
    else index=Math.max(0,snapshots.findIndex(x=>x.at===old?.at));
    scheduleSave();
  }
  /** The batch accepted last on this page: the newest snapshot, or, while the stored ones are not read yet (they load
   * at idle), the newest accept waiting for them. Comparing with an empty history would take the batch on screen for
   * a new one and dedupe it against itself. */
  const lastCards=()=>(historyLoaded?snapshots.at(-1)?.cards:pendingAccepts.at(-1)?.[0])||[];
  function finishTransaction() {
    const was=!!transaction;
    clearTimeout(deadlineTimer);transaction=null;busy=false;render();
    if(was){next();idle(()=>warmUp());}
  }
  function settle() {
    clearTimeout(settleTimer);
    if(!active()||!grid?.isConnected)return;
    const items=collect(), key=core.key(items);
    render();
    if(items.length<2)return;
    if(infiniteMode()||endless()){if(transaction)finishTransaction();return;} // 无限下滑 has its own batches; no 换一批 history.
    if(candidateKey!==key){candidateKey=key;settleTimer=setTimeout(settle,QUIET_MS);return;}
    if(transaction) {
      if(key===transaction.beforeKey)return;
      // Completeness is judged on what B 站 rendered, not on what survives our filters and dedupe.
      const minimum=Math.max(2,Math.min(transaction.count,6));
      if(Math.max(items.length,readyCount)<minimum)return;
      const fromHistory=!!view;
      finishTransaction();index=snapshots.length-1;closeHistory();accept(items,false);index=snapshots.length-1;
      notify('');if(fromHistory)window.scrollTo({top:liveScroll,behavior:'instant'});
      return;
    }
    // The first screen is in: a reader who presses here (this tab, or most visits) gets a warm screen now, at idle.
    if(!liveReady){accept(items);idle(()=>warmUp());return;}
    const last=lastCards();
    if(!settings.homeHistory)return;
    if(core.key(last)===key) {
      // Update lazy-loaded cover/author data without adding a batch or continuous storage churn.
      if(JSON.stringify(last)!==JSON.stringify(items))accept(items,true);
    } else if((acceptedKey&&(nativeKey===acceptedKey||nativeKey.startsWith(acceptedKey+'|')))||core.grows(last,items))accept(items,true);
    else {
      // Native refresh can also be invoked by the site's keyboard/UI or an updated selector.
      accept(items,false);
    }
  }
  function scheduleSettle(records) {
    // In 无限下滑 the spares home-infinite.js puts in B 站's grid (and takes back) are not B 站's change: reading the grid
    // again for them would only ask for the same row again.
    const matters=r=>r.type==='attributes'?['href','src','data-src'].includes(r.attributeName)
      :!infiniteMode()||[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&!owns(n));
    if(records&&!records.some(r=>!owns(r.target)&&matters(r)))return;
    candidateKey='';clearTimeout(settleTimer);settleTimer=setTimeout(settle,QUIET_MS);
  }
  const REFRESH_TEXT=/^\s*换\s*[一1]\s*[换批]\s*$/;
  const REFRESH_WRAP='.feed-roll-btn,.flexible-roll-btn,.roll-btn,.refresh-btn,button,[role="button"]';
  // B 站 wraps the control as div.feed-roll-btn > button.roll-btn > svg + span「换一换」, with the
  // handler on the inner button. Clicking a wrapper never reaches a child's handler, so the click
  // target is the innermost element showing the text: its click bubbles through every ancestor.
  function findRefresh() {
    const scope=grid?.closest(FEED);
    if(!scope)return null;
    const walker=document.createTreeWalker(scope,NodeFilter.SHOW_TEXT);
    const seen=new Set();
    for(let t=walker.nextNode();t;t=walker.nextNode()) {
      if(!t.data.includes('换'))continue;
      let leaf=t.parentElement;
      // Climb while the text is split across siblings (e.g. <span>换一</span><span>换</span>).
      while(leaf&&leaf!==scope&&!REFRESH_TEXT.test(leaf.textContent||''))leaf=leaf.parentElement;
      if(!leaf||leaf===scope||seen.has(leaf)||owns(leaf)||leaf.closest('.feed-card,.bili-video-card'))continue;
      seen.add(leaf);
      const control=leaf.closest('button,[role="button"]');
      if(control?.disabled||control?.getAttribute('aria-disabled')==='true')continue;
      const wrap=leaf.closest('.feed-roll-btn,.flexible-roll-btn')||leaf.closest(REFRESH_WRAP)||leaf;
      if(!scope.contains(wrap))continue;
      // Our own hiding makes the control rect-less; otherwise skip controls the site keeps hidden.
      if(!wrap.hasAttribute('data-btr-native-refresh')&&!leaf.getClientRects().length)continue;
      return {target:leaf,wrap};
    }
    return null;
  }
  function tagRefresh() {
    const next=findRefresh();
    if(nativeRefresh&&nativeRefresh!==next?.wrap)nativeRefresh.removeAttribute('data-btr-native-refresh');
    nativeRefresh=next?.wrap||null;nativeTarget=next?.target||null;
    if(next&&bar)next.wrap.setAttribute('data-btr-native-refresh','');
  }
  function begin() {
    commit();
    if(busy||!active()||!grid)return false;
    const items=collect();
    // Lock synchronously, before storage promises or native handlers run.
    busy=true;transaction={id:++generation,beforeKey:core.key(items),count:Math.max(items.length,readyCount),painted:false};
    if(!liveReady)accept(items);else if(settings.homeHistory&&items.length>=2&&core.grows(lastCards(),items))accept(items,true);
    index=snapshots.length-1;closeHistory();notify('');candidateKey='';render();
    const id=transaction.id;
    if(batchFill()&&filters.dedupe!==false) { // without dedupe B 站's tail stays and nothing needs filling
      // As many cards as were on screen before the press (at most what one snapshot holds).
      topTarget=Math.min(core.MAX_CARDS,Math.max(topTarget,onScreen(false)+onScreen(true)));
      // Every B 站 card in the grid counts as before the press, the repeats already hidden too: only a card that was not
      // there at all is one of 换一换's new ones.
      const before=new Set([...grid.querySelectorAll(CARD)].filter(n=>!owns(n)).map(n=>cardFrom(n)?.url).filter(Boolean));
      const t=topping={natives:before,stocked:false,released:false,done:false,key:''};
      infinite.note?.(grid); // What is on screen now is shown: none of it comes back as a card of ours.
      setTimeout(()=>{if(topping===t){t.late=true;relook();}},2500);
      setTimeout(()=>{if(topping===t){t.lost=true;relook();}},REFRESH_TIMEOUT);
      // Fresh cards for the cells B 站 will not fill: what was on screen minus the eight or so 换一换 brings, and two spare.
      infinite.stock(Math.max(6,topTarget-6)).finally(()=>{if(topping===t){t.stocked=true;relook();}});
    } else topping=null; // an earlier press's (finished) top-up must not end this one's busy state early (painted)
    deadlineTimer=setTimeout(()=>{
      if(transaction?.id!==id)return;
      finishTransaction();notify('这次未检测到完整的新推荐；保留历史，可稍后重试。',true);
    },REFRESH_TIMEOUT);
    return true;
  }
  /* A cold press is "done" for the reader once its new grid is painted (painted): the control takes the next press at
     once, and the bookkeeping (two quiet periods, then the snapshot) carries on behind it. A press, ‹ or › that comes
     before that bookkeeping ends settles it on the spot (commit). */
  function painted() {
    const tr=transaction;if(!tr||tr.painted)return;
    tr.painted=true;
    requestAnimationFrame(()=>{
      if(tr.cold)try{performance.measure('btr:press-paint',{start:tr.cold,end:performance.now(),detail:{warm:false}});}catch(_){}
      if(transaction===tr&&busy){busy=false;render();next();}
    });
  }
  function commit() {
    const tr=transaction;if(!tr?.painted)return;
    clearTimeout(settleTimer);
    const items=collect();
    finishTransaction();
    if(items.length>=2&&core.key(items)!==tr.beforeKey){index=snapshots.length-1;accept(items,false);index=snapshots.length-1;}
    candidateKey=core.key(items);
  }
  /* ---------- 换一批 under 场记: a warm screen, swapped in within one frame ----------
     A warm screen (home-infinite.js warm()) is built ahead only for a reader likely to press: the pointer resting 80 ms
     on 换一批 or keyboard focus on it, a press earlier in this tab, or one who pressed on at least 30% of their last 20
     homepage visits. Anyone else costs B 站 nothing extra. The press hides B 站's cards behind one attribute, appends the
     built cards, picks the lead and cuts the rows in the same task: the next frame shows the new grid. With no screen
     ready it waits for one (the switch spins, the old screen stays), at most PRESS_WAIT_MS, so a press never shows two
     screens. At most one press waits while another is under way. */
  const PRESS_LOG='flowPressLog', HOVER_MS=80, PRESS_WAIT_MS=2500;
  let pressLog=[], pressedHere=false, visitPressed=false, logged=false, warmTimer=0, queued=false, waiting=false;
  try{pressedHere=sessionStorage.getItem('btr-flow-pressed')==='1';}catch(_){}
  const habit=()=>pressLog.length>=5&&pressLog.reduce((a,b)=>a+b,0)/pressLog.length>=.3;
  const swapMode=()=>active()&&slateOn()&&batchFill()&&!!infinite?.swapIn&&!!grid?.isConnected;
  const motionOn=()=>/(^|\s)motion(\s|$)/.test(root().getAttribute('data-btr-slate')||'')&&!ui?.reduced?.matches;
  /** Cards one screen holds now: the cells of B 站's grid or of the batch we swapped in (the lead counts once). */
  const screenSize=()=>Math.max(6,Math.min(core.MAX_CARDS,globalThis.__BTR_SLATE_HOME__?.cells?.(grid)||topTarget||12));
  /** Build (or top up) the warm screen; never while a cold press is out (both would draw on the same spare cards). */
  function warmUp(force) {
    if(!swapMode()||transaction||document.hidden)return null;
    if(!force&&!pressedHere&&!habit())return null;
    return infinite.warm(screenSize);
  }
  function intent(mb) {
    mb.addEventListener('pointerenter',()=>{clearTimeout(warmTimer);warmTimer=setTimeout(()=>warmUp(true),HOVER_MS);});
    mb.addEventListener('pointerleave',()=>clearTimeout(warmTimer));
    mb.addEventListener('focus',()=>{if(mb.matches(':focus-visible'))warmUp(true);});
  }
  /** This visit pressed: remembered for the tab (warm after every batch) and in the visit log (the habit). */
  function pressed() {
    visitPressed=true;
    if(!pressedHere){pressedHere=true;try{sessionStorage.setItem('btr-flow-pressed','1');}catch(_){}}
    if(logged&&pressLog.at(-1)!==1){pressLog[pressLog.length-1]=1;chrome.storage.local.set({[PRESS_LOG]:pressLog}).catch(()=>{});}
  }
  function next() {if(queued&&!busy&&!waiting){queued=false;refresh();}}
  /** The press with a warm screen ready. false: nothing was swapped (no warm screen). */
  function swap(ev) {
    commit();
    if(!swapMode()||busy)return false;
    const n=screenSize(),c=globalThis.__BTR_SLATE_HOME__?.columns?.()||lastColumns.count||5;
    if(infinite.warmReady(n)<Math.min(n,2*c))return false;
    const t0=ev?.timeStamp||performance.now();
    if(!liveReady)accept(collect()); // the first screen is a batch too, so ‹ can go back to it
    const fromHistory=!!view;
    // A live grid is already mounted. Re-syncing it here forces a width
    // read between the button press and the swap.
    index=snapshots.length-1;if(fromHistory)closeHistory();
    topTarget=n;
    // B 站's cards stay mounted under ours. Should its own 换一换 come back over them later (a cold press), the ones on
    // screen before this swap are repeats: marked now, they stay hidden while its new cards land (collect holds marks).
    const under=filters.dedupe!==false?[...grid.querySelectorAll(CARD)].filter(x=>!owns(x)&&!x.closest('.recommended-swipe')).map(gridItem):[];
    const nodes=infinite.swapIn(grid,n);
    if(!nodes.length)return false;
    for(const h of under)mark(h,'data-btr-dup',true);
    slateLead(true);
    candidateKey='';clearTimeout(settleTimer);
    status='';statusError=false;
    accept(collect(),false);index=snapshots.length-1;
    if(fromHistory)window.scrollTo({top:liveScroll,behavior:'instant'});
    if(motionOn())enter(nodes,c);
    pressed();
    // press → the frame that shows the new grid, for the bench (performance.measure is read across worlds).
    requestAnimationFrame(()=>{try{performance.measure('btr:press-paint',{start:t0,end:performance.now(),detail:{warm:true}});}catch(_){}});
    idle(()=>warmUp());
    return true;
  }
  /** The swapped-in cards come up column by column, 24 ms apart: transform and opacity only, nothing waits for it. */
  function enter(nodes,c) {
    const lead=nodes.find(n=>n.hasAttribute('data-btr-hero'));
    let pos=0;
    for(const n of [lead,...nodes.filter(x=>x!==lead)]) {
      if(!n||n.hasAttribute('data-btr-overflow'))continue;
      let col=0;
      if(n===lead)col=0;
      else{while(lead&&pos<2*c&&pos%c<2)pos++;col=pos%c;pos++;}
      n.animate?.([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{duration:280,delay:col*24,easing:'cubic-bezier(.2,.75,.25,1)',fill:'backwards'});
    }
  }
  function refresh(ev) {
    if(busy||waiting){queued=true;return;} // at most one press waits for the one under way
    if(swap(ev))return;
    // No screen ready: it is built now (or the one on its way is waited for) while the old screen stays as it is, and
    // swapped in within one frame once its covers are decoded. A screen not ready within PRESS_WAIT_MS (a failed or
    // very slow answer) is given up and the press goes to B 站's 换一换, which then gets the spare cards that screen
    // would have taken.
    const job=warmUp(true);
    if(job) {
      waiting=true;render();
      let over=false;
      const go=()=>{
        if(over)return;over=true;clearTimeout(cap);waiting=false;
        if(!swap(ev)){infinite.abortWarm?.();cold(ev);}
        render();next();
      };
      const cap=setTimeout(go,PRESS_WAIT_MS);
      job.then(go,go);
      return;
    }
    cold(ev);
  }
  function cold(ev) {
    if(busy)return;
    tagRefresh();
    if(!nativeRefresh){notify('未找到原生换一换；没有刷新页面，请使用 B 站原生按钮或手动刷新。',true);return;}
    if(!begin())return;
    pressed();
    transaction.cold=ev?.timeStamp||performance.now(); // press → the frame that shows the new grid (painted), for the bench
    try {
      issuingNative=true;
      if(typeof nativeTarget.click==='function')nativeTarget.click();
      else nativeTarget.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
      scheduleSettle();
    }
    catch(_){finishTransaction();notify('原生换一换未能执行，请稍后重试。',true);}
    finally {issuingNative=false;}
  }
  function nativeClick(event) {
    if(!active()||owns(event.target))return;
    if(issuingNative||!event.target?.closest)return;
    const hit=nativeRefresh?.contains(event.target)?nativeRefresh:findRefresh()?.wrap;
    if(!hit?.contains(event.target))return;
    if(busy){event.preventDefault();event.stopImmediatePropagation();return;}
    // B 站's own 换一换 (its keyboard path, a button we did not hide): our batch stays up until its cards land, then they
    // are the batch again (the grid observer's leaveOwn). Measured like our own cold press (press → painted).
    if(begin())transaction.cold=event.timeStamp||performance.now();
    scheduleSettle();
  }
  /** A press that went to B 站 (a cold press, its own 换一换) while our batch was up: its new cards have landed and are the
   * batch again. The press's top-up target stays: the cards it keeps from before are repeats, and the grid is filled
   * back to the size it had. Nothing else ends our batch: B 站 re-rendering, patching or lazy-loading its hidden cards
   * (after hydration, on resize, on a login change) is not a batch the reader asked for. */
  function leaveOwn() {
    if(!ownGrid())return;
    infinite?.ownOut?.(grid);
    slateLead(true);
  }
  function chooseGrid() {
    return [...document.querySelectorAll(GRID)].find(n=>!owns(n)) ||
      [...document.querySelectorAll('.recommended-container')].find(n=>!owns(n)&&n.querySelector(CARD)) || null;
  }
  // Records from inside a card's picture: B 站's hover preview builds its player, danmaku and clock there on every
  // frame it plays. None of it changes which cards are on screen.
  const PREVIEW='.v-inline-player,.bili-video-card__image';
  const fromPreview=r=>{const t=r.target.nodeType===1?r.target:r.target.parentElement;return !!t?.closest?.(PREVIEW);};
  function connectGrid(next) {
    gridObserver?.disconnect();resizeObserver?.disconnect();
    if(grid&&grid!==next){infinite?.ownOut?.(grid);grid.removeAttribute('data-btr-grid');}
    if(transaction){finishTransaction();notify('推荐区域已重建，正在读取当前内容。');}
    grid=next;candidateKey='';
    if(mountObserver)watchMount();
    if(!grid){bar?.remove();toggle('data-btr-mast-early',false);toggle('data-btr-home-ui',false);infinite?.sync();restoreBatch(null);return;}
    // A Back's first screen goes in before the feed mounts (ensureBar → infinite.sync): 无限下滑's restored batches are
    // then deduplicated against the screen the reader saw, not against B 站's new one hidden under it.
    grid.setAttribute('data-btr-grid','');restoreBatch(grid);ensureBar();tagRefresh();collect();slateLead(); // the lead is set with the first marks
    if(feedBack){feedBack=false;backScroll?.end();} // 无限下滑 lands the reader itself, by the batch they were in (home-infinite.js restoreBack)
    gridObserver=new MutationObserver(all=>{
      const records=all.filter(r=>!fromPreview(r));
      if(!records.length)return;
      // Ads are looked for in the cards that arrived (or got another video), not in the whole grid.
      if(settings.homeHideAds){for(const r of records){if(r.type==='attributes'||r.removedNodes.length&&r.target.closest('[data-btr-ad]'))adQueue.add(gridItem(r.target));else for(const n of r.addedNodes)if(n.nodeType===1&&!owns(n))adQueue.add(n.parentElement===grid?n:gridItem(n));}
        if(adQueue.size&&!adFrame)adFrame=requestAnimationFrame(markAds);}
      const landed=cardsLanded(records);
      // The reader's press went to B 站 and its batch is in: its cards are the batch again.
      if(landed&&ownGrid()&&transaction&&!issuingNative)leaveOwn();
      // After 换一批: look again in the very next frame, so B 站's new cards and ours land together.
      if((topping&&!topping.done)||(landed&&filters.on&&!ownGrid())){if(!landFrame)landFrame=requestAnimationFrame(()=>{landFrame=0;relook();});}
      // Later, B 站 may still render or swap a card: one of ours that it now shows too goes before that frame is drawn.
      else if(!landFrame&&topTarget&&batchFill()&&landed)landFrame=requestAnimationFrame(()=>{landFrame=0;if(active()&&grid?.isConnected&&topUp(false))slateLead();});
      // A cold press without top-up (dedupe off): painted when B 站's cards are in.
      if(landed&&transaction&&!topping)painted();
      scheduleSettle(records);
    });
    // Cards arriving or leaving, and a card's link given another video. Not characterData or src: those are the hover
    // preview and lazy covers, which never change the batch.
    gridObserver.observe(grid,{childList:true,subtree:true,attributes:true,attributeFilter:['href']});
    resizeObserver=new ResizeObserver(()=>{clearTimeout(paintTimer);paintTimer=setTimeout(columnCount,80);});resizeObserver.observe(grid);
    scheduleSettle();
  }
  /* ---------- Back to a homepage the browser did not keep (场记) ----------
     pagehide stores the first screen on show (home-infinite.js keeps the batches below it) and the scroll position in
     this tab's sessionStorage. A back/forward load that finds it marks html[data-btr-feed-restore] (token "batch") at
     document_start: B 站's new first screen keeps its place, unseen, and slate-boot.js flies the picture back to where
     its card was (btr-slate-return). The page scrolls to where the reader was before the first frame is drawn. At mount
     the same cards are swapped in as a warm screen would be (data-btr-own), their covers already decoded.
     The mark promises that the card comes back where it was, so cards are only kept (mode 'batch' or 'feed') where ours
     can stand in for B 站's: under 场记, no theme feed, no saved batch up, and on the overseas grid only under 往下刷,
     where B 站's loader is parked. Elsewhere only the scroll position is kept (mode ''): no mark and no promise.
     The page can write that storage too: only plain fields of valid BV cards are read back (home-infinite.js). */
  const BATCH_BACK='btrFlowBatchBack', BATCH_BACK_TTL=30*60000;
  let batchBack=null, backScroll=null, feedBack=false, stage=null;
  /** The page is only held at its old height while the restore lasts. */
  function releaseHeight(){root()?.style.removeProperty('min-height');root()?.style.removeProperty('--btr-restore-h');}
  /* The reader's place is restored by us (scrollBack): left to itself the browser restores a part of it (0 → 285 → …)
     while the page grows, a visible jump. 'manual' is set on leaving the homepage and given back once the restore is over. */
  function releaseScroll(){try{if(history.scrollRestoration==='manual'&&sessionStorage.getItem('btrFlowManual')){sessionStorage.removeItem('btrFlowManual');history.scrollRestoration='auto';}}catch(_){}}
  /** html[data-btr-feed-restore] is a token list: "batch" (this file, the first screen) and "feed" (home-infinite.js, the
   * 无限下滑 batches). Each side takes only its own token away; the attribute goes with the last one. */
  function restoreMark(token,on) {
    const r=root();if(!r)return;
    const v=new Set((r.getAttribute('data-btr-feed-restore')||'').split(/\s+/).filter(Boolean));
    if(on)v.add(token);else if(!v.delete(token))return;
    if(v.size)r.setAttribute('data-btr-feed-restore',[...v].join(' '));else r.removeAttribute('data-btr-feed-restore');
  }
  try {
    const nav=performance.getEntriesByType?.('navigation')?.[0], b=JSON.parse(sessionStorage.getItem(BATCH_BACK)||'null');
    if(isHome()&&nav?.type==='back_forward'&&b&&Date.now()-b.at<BATCH_BACK_TTL&&b.path===location.pathname&&Array.isArray(b.cards)&&/(^|\s)home(\s|$)/.test(root()?.getAttribute('data-btr-slate')||'')) {
      batchBack=b;
      if(recordMode(b)){restoreMark('batch',true);warmCovers(b.cards);}
      const y=Math.max(0,Math.trunc(Number(b.y))||0), h=Math.trunc(Number(b.h))||0;
      // The page is as tall as the reader left it from the first frame, so the scroll position can be restored before
      // anything is drawn (the server-rendered page is one screen tall until B 站 has filled it).
      if(y>0&&h>y&&h<=60000){root()?.style.setProperty('--btr-restore-h',h+'px');root()?.style.setProperty('min-height',h+'px');}
      backScroll=scrollBack(y);
      setTimeout(()=>{restoreBatch(null);releaseHeight();},8000); // never left hiding B 站's cards, or watching the page
    } else if(isHome()&&nav?.type==='back_forward')releaseScroll(); // nothing to restore: the browser restores the scroll as usual
  } catch(_){}
  /** The covers the restored cards will show (the URL home-infinite.js builds for them), decoded now from the cache. */
  function warmCovers(list) {
    for(const c of list.slice(0,core.MAX_CARDS)) {
      const base=typeof c?.coverBase==='string'&&/^https:\/\/[\w.-]+\.hdslb\.com\//.test(c.coverBase)?c.coverBase:'';
      if(!base)continue;
      const img=new Image();img.decoding='async';img.src=`${base}@672w_378h_1c_!web-home-common-cover.avif`;
      img.decode?.().catch(()=>{});
    }
  }
  /** Scroll to y as soon as the document is tall enough, in the frame before it is drawn (the parser keeps adding
   * height); stops for good when the reader scrolls first, and watches the page only until the restore is over.
   * → {again()} to apply once more after the cards are in, {end()} when the restore is over either way. */
  function scrollBack(y) {
    let done=!y, frame=0, user=false;
    const stop=()=>{obs.disconnect();cancelAnimationFrame(frame);frame=0;};
    const input=()=>{user=true;stop();};
    for(const t of ['wheel','touchstart','keydown','mousedown'])addEventListener(t,input,{capture:true,passive:true,once:true});
    const look=()=>{
      frame=0;
      if(done||user)return stop();
      if(document.documentElement.scrollHeight-innerHeight>=y-1){scrollTo({top:y,behavior:'instant'});done=true;stop();}
    };
    const obs=new MutationObserver(()=>{if(!frame)frame=requestAnimationFrame(look);});
    if(!done){obs.observe(document.documentElement,{childList:true,subtree:true});document.addEventListener('DOMContentLoaded',look,{once:true});frame=requestAnimationFrame(look);}
    return {again(pin,g){
      if(user)return;
      // Once a card has been restored the parser must not reapply the old
      // pixel offset over the feed's own placement on DOMContentLoaded.
      if(pin){done=true;stop();if(globalThis.__BTR_SLATE__?.alignCard?.(pin,g))return;}
      if(y&&Math.abs(scrollY-y)>=1)scrollTo({top:y,behavior:'instant'});
    },end:stop};
  }
  /** Where a first screen of ours can stand in for B 站's: 'batch' (换一批, swapped in like a warm screen), 'feed'
   * (往下刷's batch 1), or '' (the overseas grid outside 往下刷, a theme feed, the classic look). */
  // (A function declaration: the document_start check above runs before this line.) Records from before modes were 换一批 batches.
  function recordMode(b){return typeof b?.mode==='string'?b.mode:'batch';}
  function backMode() {
    if(!active()||!slateOn()||!grid?.isConnected||endless()||infinite?.source||!infinite?.restoreCards)return '';
    return settings.homeInfinite?'feed':swapMode()?'batch':'';
  }
  /* ---------- the restored screen, drawn before B 站 hydrates ----------
     Until hydration B 站's server-rendered cards are held unseen and nothing may be inserted into its tree, so a Back
     the browser did not keep used to paint an empty grid for 0.1–1.8 s. The saved cards are built here with the
     feed's own card builder and drawn in a stage on <html>, over the grid's box (CSS anchor positioning: no layout
     is read). At mount restoreCards() moves these very nodes into the grid and the stage goes, so nothing changes on
     screen. Where the saved screen cannot stand in for B 站's (the overseas grid, a theme feed) nothing is drawn. */
  function stageMode(g) {
    const b=batchBack;
    if(!b||!slateOn()||!infinite?.built||infinite.source)return false;
    // Before the settings are read (a few frames on a slow machine) the flags mirrored for the first paint stand in for
    // them: the page must not wait for chrome.storage to draw its cards.
    if(ready?!active():(!rootHas('data-btr-home-clean')||rootHas('data-btr-home-fallback')))return false;
    const m=recordMode(b), infiniteOn=ready?settings.homeInfinite:rootHas('data-btr-infinite');
    if(m==='feed')return infiniteOn;
    return m==='batch'&&!infiniteOn&&!!infinite.topUp&&!!infinite.swapIn&&!g.closest('.recommended-container_overseas');
  }
  function stageBack(g) {
    if(stage||!batchBack||hydrated()||!document.body||!g?.isConnected)return;
    if(!CSS.supports?.('anchor-name','--btr-back')||!stageMode(g)||!infinite.nativeReady())return;
    const m=recordMode(batchBack),nodes=infinite.built(batchBack.cards);
    if(nodes.length<2)return;
    const wrap=el('div'),list=el('div','btr-grid');
    wrap.id='btr-flow-feed';wrap.setAttribute('data-btr-stage','');wrap.setAttribute('data-btr-flow-owned','');
    list.append(...nodes);wrap.append(el('style',null,infinite.lightCss()),list);
    root().append(wrap);
    // The lead the reader saw, laid out by the same code as the mounted grid (attributes only).
    try{const sh=globalThis.__BTR_SLATE_HOME__;sh?.hold?.(list,typeof batchBack.lead==='string'?batchBack.lead:'');sh?.lead?.(list);}catch(_){}
    stage={wrap,nodes};
    // 无限下滑 deep in the feed: the batches around the reader's place are drawn too (home-infinite.js stageSections), and
    // stay until the feed mounts and takes them over (the first screen's stage goes sooner, at hydration).
    if(m==='feed'&&infinite.stageSections){try{const deep=infinite.stageSections();if(deep)root().append(deep);}catch(_){}}
    root().setAttribute('data-btr-back-stage','');
  }
  function dropStage() {
    if(!stage)return;
    stage.wrap.remove();stage=null;
    // The deeper batches of 无限下滑 may still stand (until the feed mounts); the mark that tells slate-boot the screen is drawn stays for them.
    if(!document.querySelector('#btr-flow-feed[data-btr-deep]'))root().removeAttribute('data-btr-back-stage');
  }
  function restoreBatch(g) {
    const b=batchBack;if(!b)return;
    batchBack=null;
    try{sessionStorage.removeItem(BATCH_BACK);}catch(_){}
    const mode=g?backMode():'';
    if(mode&&mode===recordMode(b)) {
      const nodes=infinite.restoreCards(g,b.cards,stage?.nodes);
      // The lead the reader saw leads again (when it was not recorded the batch picks as it did then).
      try{globalThis.__BTR_SLATE_HOME__?.hold?.(g,typeof b.lead==='string'?b.lead:'');}catch(_){}
      if(nodes.length){
        // 换一批: the screen keeps at least a window's height (data-btr-own=back). B 站's first-load filler fetches page
        // after page into its hidden grid for as long as the document is shorter than the window; a short restored screen
        // would let it run ten times. (无限下滑's batches follow right below, so there it is never short.)
        if(mode==='batch'){g.setAttribute('data-btr-own','back');topTarget=nodes.length;slateLead();accept(collect(),false);index=snapshots.length-1;}
        else{slateLead();feedBack=true;}
        // B 站's page may have moved the scroll while it hydrated: the reader's place again, now that the cards are in.
        backScroll?.again(b.pin,g);
      }
    }
    dropStage();
    if(!(mode&&mode==='feed'))infinite?.dropDeep?.(); // the feed will not mount here: nothing takes the deeper batches over
    // Without our cards (B 站's own grid stays: the overseas homepage, or the settings changed) the page may still be
    // growing to the reader's place; the watch ends a little later either way. The old height is held until then (with
    // our cards in, the batches below them are in within this task, so it only has to outlast the frame).
    const kept=!!mode&&mode===recordMode(b)&&!!g?.hasAttribute('data-btr-own');
    // 无限下滑's batches are put back when the feed mounts (home-infinite.js restoreBack, which removes its token): the
    // page keeps the reader's height until then, or the document would shrink under the scroll position while it fills.
    const t0=performance.now(), feedPending=()=>/(^|\s)feed(\s|$)/.test(root()?.getAttribute('data-btr-feed-restore')||'');
    const release=()=>{if(feedPending()&&performance.now()-t0<6000){setTimeout(release,150);return;}backScroll?.end();releaseHeight();releaseScroll();};
    setTimeout(release,kept?1000:3000);
    afterReveal(()=>restoreMark('batch',false));
  }
  /* On a Back the homepage hydrates fast (its files are cached: ~0.15 s), often before its first frame. slate-boot.js
     decides at pagereveal, at the start of that frame, whether the picture flies back to its card (returnTo), and it
     asks html[data-btr-feed-restore]: so before the first frame the mark goes in that frame's animation callbacks, which
     run after pagereveal and before style, and the first frame never shows B 站's cards held unseen. */
  let revealed=!('onpagereveal' in window)||performance.getEntriesByType('paint').length>0;
  addEventListener('pagereveal',()=>{revealed=true;},{once:true});
  function afterReveal(fn){if(revealed)fn();else requestAnimationFrame(fn);}
  /** Leaving with a place to come back to: the browser must not restore the scroll on that Back (we do, before the first frame). */
  function holdScroll(y){try{if(y>0&&history.scrollRestoration==='auto'){history.scrollRestoration='manual';sessionStorage.setItem('btrFlowManual','1');}}catch(_){}}
  function saveBatchBack() {
    try {
      const mode=view?'':backMode();
      // The overseas grid in 换一批 mode: the reader's height only (无限下滑 keeps its own, home-infinite.js).
      const height=!mode&&!view&&active()&&slateOn()&&!!grid?.closest('.recommended-container_overseas')&&!settings.homeInfinite&&!infinite?.source;
      // 换一批, left before B 站's loader brought its first page (.bili-feed-card): the screen is the server-rendered two
      // rows. Swapped back in as ours (data-btr-own) it would stay two rows for good, since an own screen is never topped
      // up. Only the scroll position is kept: a Back loads the homepage from the HTTP cache, so B 站 serves the same two
      // rows and its loader fills the rest into the boxes held for it (slate-home.css), as on a fresh load (JY2-6).
      const sh=globalThis.__BTR_SLATE_HOME__, cols=sh?.columns?.()||5;
      const early=mode==='batch'&&!ownGrid()&&!grid.querySelector(':scope > .bili-feed-card')&&!!sh?.cells
        &&sh.cells(grid)+(grid.querySelector(':scope > [data-btr-hero]')?3:0)<3*cols;
      if(!mode&&!height){sessionStorage.removeItem(BATCH_BACK);return;}
      // pageswap already measured this viewport, before it removed the
      // travelling cover. A second scrollHeight read forces layout on exit.
      const pos=globalThis.__BTR_SLATE__?.feedPosition;
      const y=pos?.y??Math.round(scrollY),h=pos?.h??Math.round(document.documentElement.scrollHeight);
      if(height||early){sessionStorage.setItem(BATCH_BACK,JSON.stringify({at:Date.now(),path:location.pathname,mode:'',y,h,cards:[]}));holdScroll(y);return;}
      const own=ownGrid(), cards=[];
      for(const n of grid.children) {
        if(n.matches('[data-btr-ad],[data-btr-filtered],[data-btr-dup],[data-btr-empty],[data-btr-overflow]')||(own&&!n.hasAttribute('data-btr-flow-owned')))continue;
        const d=n.__btrCard||n.querySelector?.('.feed-card')?.__btrCard;
        if(d){cards.push(d);continue;}
        const c=n.matches(CARD)||n.querySelector(CARD)?cardFrom(n):null, bv=c&&(c.url.match(/BV[0-9A-Za-z]{10}/)||[])[0];
        if(!bv)continue;
        // Keep the same filter inputs as the live card. A displayed count
        // such as 12.3万 must not become zero when the first screen returns.
        const nums=snapshotNums(c), meta=metaFrom(n,c);
        cards.push({bvid:bv,title:c.title,coverBase:(c.image||'').split('@')[0],author:c.author,duration:c.duration,
          seconds:meta.seconds,viewCount:meta.viewCount,views:nums.views,danmaku:nums.danmaku,pubdate:meta.pubdate||nums.pubdate,
          mid:Number(meta.mid)||0,aid:meta.aid,followed:n.querySelector('.bili-video-card__info--icon-text')?.textContent?.trim()==='已关注'});
      }
      if(cards.length<2){sessionStorage.removeItem(BATCH_BACK);return;}
      // The 2×2 lead by its video: the restored screen is laid out as the reader left it, not picked again.
      const hero=grid.querySelector(':scope > [data-btr-hero]'),lead=(hero?.querySelector('a[href*="/video/BV"]')?.getAttribute('href')||'').match(/BV[0-9A-Za-z]{10}/)?.[0]||'';
      sessionStorage.setItem(BATCH_BACK,JSON.stringify({at:Date.now(),path:location.pathname,mode,y,h,lead,cards:cards.slice(0,core.MAX_CARDS),pin:pos?.pin}));
      holdScroll(y);
    } catch(_){}
  }
  function scanMount() {
    clearTimeout(mountTimer);
    if(!active())return;
    if(!whenHydrated(scanMount))return;
    // Mount discovery starts after hydration: before it, every node B 站's scripts insert would wake the observer for
    // nothing (scanMount cannot act before hydration anyway).
    if(!mountObserver)watchMount();
    armWatchdog();
    const next=chooseGrid();
    if(next!==grid)connectGrid(next);
    else if(grid){ensureBar();tagRefresh();}
  }
  /* ---------- blank-page watchdog ----------
     If the homepage shows no video at all a while after hydration (B 站's feed request failed, or the site's
     markup changed under our CSS), every homepage change of ours is undone for this page so whatever B 站
     rendered is visible, and a toast in our style offers a reload. */
  let watchdog = 0, watchdogArmed = false;
  const nativeVisible = () => !!grid?.querySelector(':scope > [data-btr-own-card]') || [...document.querySelectorAll('.bili-video-card a[href*="/video/"],.feed-card a[href*="/video/"],.video-card-reco a[href*="/video/"]')]
    .some(a => !owns(a) && ((a.getClientRects().length && a.offsetWidth > 20) || a.closest('[data-btr-filtered],[data-btr-dup]')));
  function resetWatchdog() {clearTimeout(watchdog);watchdogArmed=false;}
  function armWatchdog() {
    if (watchdogArmed || infinite?.source) return; watchdogArmed = true;
    let checks = 0;
    const check = () => {
      if (!active() || infinite?.source) { resetWatchdog(); return; }
      if (busy || view || document.hidden || globalThis.__BTR_AI_FEED__?.state === 'planning') {
        checks = 0; watchdog = setTimeout(check, 3000); return;
      }
      if (nativeVisible() || infinite?.batches) return; // Healthy: one look is enough; later changes are B 站's own.
      if (++checks < 3) { watchdog = setTimeout(check, 3000); return; }
      // Vue rendered the grid into a node of ours (a late hydration mismatch): only a reload can fix it.
      const swallowed = !!bar && [...bar.children].some(n => !owns(n) || n.matches?.(CARD) || n.querySelector?.(CARD));
      stepAside(swallowed ? 'swallowed' : 'empty');
    };
    watchdog = setTimeout(check, 6000);
  }
  function stepAside(why) {
    fallback = true; clearTimeout(watchdog);
    stopHome(); for (const a of Object.values(FLAG_ATTRS)) toggle(a, false);
    root().setAttribute('data-btr-home-fallback', why);
    ui?.toast?.({key: 'btr-home', kind: 'warn', title: '首页推荐没显示出来',
      text: why === 'swallowed' ? '页面加载时被打乱了，已恢复 B 站原样。刷新一下就好。' : 'B 站这次没有返回推荐（可能是网络或风控）。已恢复 B 站原样，可以刷新重试。',
      actions: [{label: '刷新页面', primary: true, fn: () => location.reload()}]});
  }
  /* Mount discovery sees child-list changes only; the hot-path observer is limited to the recommendation grid.
     Until the grid is found the whole body is watched. Once it is, only the recommendation area and the direct
     children of its ancestors are: enough to notice the grid being rebuilt, moved or removed, without a
     callback for every unrelated change on the page (or for each batch the infinite feed appends). */
  function watchMount() {
    if(!mountObserver)mountObserver=new MutationObserver(records=>{
      if(records.some(r=>!owns(r.target)&&!grid?.contains(r.target))){clearTimeout(mountTimer);mountTimer=setTimeout(scanMount,180);}
    });
    mountObserver.disconnect();
    const scope=grid?.isConnected?(grid.closest(FEED)||grid.parentElement):null;
    if(!scope||scope===document.body||!document.body.contains(scope)){mountObserver.observe(document.body,{childList:true,subtree:true});return;}
    mountObserver.observe(scope,{childList:true,subtree:true});
    for(let n=scope.parentElement;n&&n!==document.documentElement;n=n.parentElement)mountObserver.observe(n,{childList:true});
  }
  function stopHome() {
    resetWatchdog();
    clearTimeout(settleTimer);clearTimeout(mountTimer);clearTimeout(paintTimer);finishTransaction();
    gridObserver?.disconnect();mountObserver?.disconnect();resizeObserver?.disconnect();
    infinite?.ownOut?.(grid);
    gridObserver=mountObserver=resizeObserver=null;closeHistory();bar?.remove();bar=shadow=null;refs={};grid=null;topping=null;topTarget=0;clearTimeout(thinTimer);thinKey='';
    nativeRefresh?.removeAttribute('data-btr-native-refresh');nativeRefresh=nativeTarget=null;clearMarks();
    toggle('data-btr-mast-early',false);toggle('data-btr-home-ui',false);infinite?.setSource(null);infinite?.stop();
    // Before the settings are read the mirror stands for 纯黑 (oledWanted), so the black first frame stays black.
    if(ready)toggle('data-btr-oled',false);
  }
  function syncRoute() {
    applySkin();
    // Before <body> there is nothing to mount or stop; DOMContentLoaded (domReady) runs this again. Settings that answer
    // this early must not give up a Back restore that is waiting for the grid.
    if(!document.body)return;
    if(!active()){stopHome();if(ready)restoreBatch(null);return;} // before start() the settings are not known yet
    scanMount();
  }
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if(sender.id!==chrome.runtime.id)return false;
    // The popup's question about this tab. Playback numbers come from telemetry-relay.js on video pages, where this
    // script is not injected, so one answer comes back either way.
    if(m?.type==='flow-get-state'){reply({telemetry:null,stats:null,historyCount:historyLoaded?snapshots.length:stored.length,home:isHome(),feed:isHome()?(infinite?.state||null):null});return false;}
    if(m?.type==='flow-clear-history'){clearHistory(Date.now());reply({ok:true});}
    return false;
  });
  // A long list spans several storage items, so the rules are read again as a whole (the latest read wins).
  async function reloadFilters() {
    const token=++filterLoads, raw=await filt.read(chrome.storage.sync,chrome.storage.local);
    if(token!==filterLoads)return;
    filters=filt.compile(raw);rulesAt++;infinite?.refilter?.(true);
    if(active()&&grid?.isConnected){collect();slateLead();render();filterHistory();}
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(!booted)return; // Not on the homepage: nothing was loaded, nothing to keep current.
    if(area==='sync'&&filt.touches(changes)||area==='local'&&filt.localChange(changes))reloadFilters().catch(()=>{});
    if(area==='sync'&&Object.keys(core.defaults).some(k=>changes[k])) {
      const priorHistory=settings.homeHistory;
      settings=core.settings({...settings,...Object.fromEntries(Object.keys(core.defaults).filter(k=>changes[k]).map(k=>[k,changes[k].newValue]))});
      if(!settings.homeHistory){saveGeneration++;clearTimeout(saveTimer);closeHistory();}
      // Another mode: a saved batch that is open would stand in front of its feed.
      if(changes.homeInfinite&&root().hasAttribute('data-btr-history-open')){closeHistory();index=snapshots.length-1;}
      if(!priorHistory&&settings.homeHistory)liveReady=false;
      syncRoute();if(changes.homeInfinite)relook();scheduleSettle();
    }
    if(area==='local') {
      if(changes.flowHistoryClearedAt){clearHistory(changes.flowHistoryClearedAt.newValue);}
      const record=changes[storageKey];
      if(record?.newValue&&(Number(record.newValue.epoch)||0)!==clearEpoch) // Reject an in-flight write from before Clear.
        chrome.storage.local.remove([storageKey,...(Array.isArray(record.newValue.snaps)?record.newValue.snaps.map(snapKey):[])]).catch(()=>{});
      else if(record&&!record.newValue&&!changes.flowHistoryClearedAt)clearHistory(clearEpoch);
    }
  });
  async function start() {
    let data=null;
    try {
      // Settings and this tab's small history index at once; the snapshots themselves are read at idle (loadHistory).
      const [s,d]=await Promise.all([chrome.storage.sync.get([...Object.keys(core.defaults),...filt.SYNC_KEYS]),
        chrome.storage.local.get([storageKey,'flowHistoryClearedAt',INDEX,SWEPT,PRESS_LOG,...filt.LOCAL_KEYS])]);
      data=d;settings=core.settings(s);
      filters=filt.compile({...s,...d});
      clearEpoch=Number(data.flowHistoryClearedAt)||0;
      const rec=data[storageKey];
      if((Number(rec?.epoch)||0)===clearEpoch) {
        if(Array.isArray(rec?.snapshots)){snapshots=core.history(rec.snapshots);migrating=snapshots.length>0;} // the pre-2.12 single record
        else if(Array.isArray(rec?.snaps)) {
          stored=rec.snaps.filter(a=>Number.isFinite(a)&&Date.now()-a<core.TTL);
          // Snapshots that expired while the tab was away: their keys go now (the index drops them at the next save), or
          // nothing would ever name them again.
          const old=rec.snaps.filter(a=>Number.isFinite(a)&&!stored.includes(a)).map(snapKey);
          if(old.length)chrome.storage.local.remove(old).catch(()=>{});
        }
      }
      historyLoaded=!stored.length;
      index=snapshots.length-1;indexedAt=Number(data[INDEX]?.[storageKey])||0;
      pressLog=(Array.isArray(data[PRESS_LOG])?data[PRESS_LOG]:[]).slice(-20).map(x=>x===1?1:0);
    } catch(_){status='设置或历史暂时无法读取，使用原生主题。';statusError=true;historyLoaded=true;}
    ready=true;syncRoute();
    early?.ask(); // the rules are known now: one more pass over the first screen if it is still being hydrated
    if(migrating)scheduleSave();
    if(!historyLoaded)idle(()=>loadHistory().catch(()=>{}),2000);
    // One entry per homepage visit in 换一批 mode (a press turns it to 1): the habit that earns a warm screen.
    if(data&&active()&&!settings.homeInfinite)afterShown(()=>idle(()=>{if(logged)return;logged=true;pressLog=[...pressLog,visitPressed?1:0].slice(-20);chrome.storage.local.set({[PRESS_LOG]:pressLog}).catch(()=>{});},4000));
    if(data)afterShown(()=>sweep(data).catch(()=>{})); // Bounded maintenance: at most once a day, never on each UI mutation.
  }
  function domReady() {
    mountSkin();
    syncRoute();
  }
  // Homepage work starts the first time this tab is on the homepage; on any other page the script stays idle (no storage
  // reads, no observers, no stylesheet, no page listeners).
  /* ---------- back from the back/forward cache ----------
     Chrome hands the page back exactly as it was left, its hover too: the card the reader opened would play its preview
     although the pointer left long ago. So on the way into the cache the card hears the pointer leave, and on the way
     back <html data-btr-hover-hold> keeps every hover effect off, and the browser's own enter events away from the
     cards, until the reader really moves, presses, scrolls or types. */
  const HOVER_HOLD='data-btr-hover-hold', HOVER_CARD='.bili-video-card,.feed-card', HOLD_ENDS=['pointermove','pointerdown','keydown','wheel','touchstart'];
  const BOUNDARY=['pointerover','pointerenter','mouseover','mouseenter'];
  const pausePreviews=()=>{for(const v of document.querySelectorAll('.v-inline-player video,.btr-inline video'))try{v.pause();}catch(_){}};
  const fire=(n,type,Event,bubbles,at)=>{try{n.dispatchEvent(new Event(type,{bubbles,composed:true,relatedTarget:null,pointerType:'mouse',clientX:at?.clientX||0,clientY:at?.clientY||0}));}catch(_){}};
  function letGoHover() {
    const chain=[...document.querySelectorAll(':hover')].filter(n=>n.closest(HOVER_CARD));
    if(chain.length) {
      const deepest=chain[chain.length-1];
      fire(deepest,'pointerout',PointerEvent,true);fire(deepest,'mouseout',MouseEvent,true);
      // Innermost first, as the browser sends them: B 站 listens on the card or on its cover, depending on the card.
      for(const n of chain.reverse()){fire(n,'pointerleave',PointerEvent,false);fire(n,'mouseleave',MouseEvent,false);}
    }
    pausePreviews();
  }
  /** The reader's real move ends the hold inside a card that B 站 last heard the pointer leave: it hears it enter now,
   * outermost first as the browser sends them, so its preview starts as for any hover. */
  function enterAt(e) {
    const chain=[];for(let n=e.target;n?.nodeType===1&&n.closest(HOVER_CARD);n=n.parentElement)chain.push(n);
    if(!chain.length)return;
    fire(e.target,'pointerover',PointerEvent,true,e);fire(e.target,'mouseover',MouseEvent,true,e);
    for(const n of chain.reverse()){fire(n,'pointerenter',PointerEvent,false,e);fire(n,'mouseenter',MouseEvent,false,e);}
  }
  let holdEnd=null;
  function holdHover() {
    const r=root(); if(!r)return;
    pausePreviews();
    if(holdEnd)return; // still held from the last visit: the reader has not moved since
    r.setAttribute(HOVER_HOLD,'');
    const opts={capture:true,passive:true};
    // A preview that still thinks it is hovered and starts itself again stays paused (media events reach a capturing
    // document listener), so it fetches nothing.
    const still=e=>{if(e.target?.closest?.('.v-inline-player,.btr-inline'))try{e.target.pause();}catch(_){}};
    // When the restored page settles (the flight back ends), Chrome sends pointerover/enter at the pointer's last place
    // in this document, the card that was clicked, without any movement (measured on the real homepage: +560 ms, and
    // B 站's preview then asked for its playurl). Those never reach a card while the hold is on.
    const stale=e=>{if(e.isTrusted&&e.target?.closest?.(HOVER_CARD))e.stopImmediatePropagation();};
    holdEnd=e=>{
      // The browser's own pointer bookkeeping after a layout change moves nothing; a hand on the mouse does.
      if(e.type==='pointermove'&&!e.movementX&&!e.movementY)return;
      for(const t of HOLD_ENDS)removeEventListener(t,holdEnd,opts);
      for(const t of BOUNDARY)removeEventListener(t,stale,true);
      document.removeEventListener('play',still,true);
      holdEnd=null;r.removeAttribute(HOVER_HOLD);
      if(e.type==='pointermove')enterAt(e);
    };
    for(const t of HOLD_ENDS)addEventListener(t,holdEnd,opts);
    for(const t of BOUNDARY)addEventListener(t,stale,true);
    document.addEventListener('play',still,true);
  }
  function boot() {
    if(booted||!isHome())return;
    booted=true;
    // The one theme answer (ui-kit.js): called back at once and on every change. Without ui-kit (a fixture that loads
    // this file alone) the page counts as light.
    ui?.onTheme?.(d=>{lastDark=!!d;theme();});
    mountSkin();earlyPass();start();
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',domReady,{once:true});else domReady();
    document.addEventListener('click',nativeClick,true);
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&view){step(Infinity);(slateOn()?refs.mBack:refs.back)?.focus();}
    });
    window.addEventListener('pagehide',e=>{
      // Only a save that is still waiting goes out now; the history itself is already stored.
      if(saveTimer)scheduleSave(true);
      saveBatchBack();
      if(e.persisted)letGoHover();
    });
    window.addEventListener('pageshow',e=>{
      if(!e.persisted)return;
      holdHover();releaseScroll();
      // A cached toolbar and grid remain mounted with their observers.
      // Rebuilding the same masthead here blocks the first frame of Back.
      if(!active()||!grid?.isConnected||!bar?.isConnected||grid.parentNode!==bar.parentNode)syncRoute();
    });
    document.addEventListener('btr-slate-change',()=>{if(bar)render();});
  }
  boot();
  function routeChanged() {
    if (lastPath === location.pathname) return;
    lastPath = location.pathname;
    if (!booted) { boot(); return; }
    liveReady = fallback = false;
    resetWatchdog();
    root()?.removeAttribute('data-btr-home-fallback');
    syncRoute();
  }
  if (life) life.onRoute(routeChanged);
  else if (window.navigation) navigation.addEventListener('currententrychange', routeChanged);
  else window.addEventListener('popstate', routeChanged);
})();
