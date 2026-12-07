/* BiliThrottle 2.5.0 — isolated world. Native Vue cards stay mounted and retain their handlers.
 * Native refresh is the only source of fresh recommendations: no private API, prefetch loop,
 * synthetic scroll, raw-HTML snapshots or automatic document reload.
 * The script is injected on every www.bilibili.com page (it relays playback telemetry to the popup), but it
 * reads settings, watches the DOM and adds its stylesheet only on the homepage.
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
  const CARD = '.bili-video-card, .video-card-reco, .feed-card .video-card';
  const OWN = '[data-btr-flow-owned]';
  const QUIET_MS = 600, REFRESH_TIMEOUT = 10000;
  let settings = {...core.defaults}, ready = false, snapshots = [], index = -1, liveReady = false;
  let filterRaw = {...filt.defaults}, filters = filt.compile(filterRaw), filtered = [], tagCache = new Map(), shapeCache = new Map(), filterLoads = 0;
  let grid = null, bar = null, shadow = null, view = null, refs = {}, nativeRefresh = null, nativeTarget = null;
  let gridObserver = null, mountObserver = null, resizeObserver = null, themeObserver = null;
  let settleTimer, deadlineTimer, saveTimer, mountTimer, paintTimer;
  let busy = false, transaction = null, generation = 0, issuingNative = false;
  let candidateKey = '', status = '', statusError = false, liveScroll = 0;
  let clearEpoch = 0, saveGeneration = 0, saveChain = Promise.resolve();
  let telemetry = null, stats = null, lastPath = location.pathname, booted = false;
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
  const isHome = () => /^\/(?:index\.html)?$/.test(pagePath());
  let fallback = false; // Set when the homepage ended up without a single visible video: we step aside for this page.
  const active = () => ready && !fallback && isHome() && settings.homeEnabled && settings.sceneMode === 'normal';
  // Never touch Vue's tree before hydration has finished (see hydration-signal.js for why).
  const hydrated = () => document.documentElement?.hasAttribute('data-btr-hydrated');
  let hydrationWatch = null;
  function whenHydrated(fn) {
    if (hydrated()) return true;
    if (!hydrationWatch) {
      hydrationWatch = new MutationObserver(() => { if (hydrated()) { hydrationWatch.disconnect(); hydrationWatch = null; fn(); } });
      hydrationWatch.observe(document.documentElement, {attributes: true, attributeFilter: ['data-btr-hydrated']});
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
  let lastFlags = '';
  try {
    lastFlags = localStorage.getItem(FLAGS_KEY) || '';
    const f = JSON.parse(lastFlags || '{}');
    if (isHome() && f && f.clean) for (const [k, a] of Object.entries(FLAG_ATTRS)) if (f[k] === true) root()?.setAttribute(a, '');
  } catch (_) {}
  function mirrorFlags() {
    const r = root(); if (!r || !isHome()) return;
    const f = {}; for (const [k, a] of Object.entries(FLAG_ATTRS)) f[k] = r.hasAttribute(a);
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
html[data-btr-home-clean][data-btr-hide-carousel] [data-btr-grid] > .feed-card[data-btr-ready]:not([data-btr-ad],[data-btr-filtered],[data-btr-dup]){display:block!important}
html[data-btr-home-clean] [data-btr-grid] > :is([data-btr-filtered],[data-btr-dup]){display:none!important}
html[data-btr-home-clean] [data-btr-grid] > [data-btr-empty]{display:none!important}
html[data-btr-home-clean][data-btr-hide-ads] ${AREA} .container > :not(.recommended-swipe,[data-btr-flow-owned]):has(${core.AD_SELECTOR}),html[data-btr-home-clean][data-btr-hide-ads] ${AREA} .container > [data-btr-ad][data-btr-ad]{display:none!important}
html[data-btr-home-clean][data-btr-hide-banner] .bili-header .bili-header__banner{height:64px!important;min-height:64px!important;background:var(--bg1,white)!important}
html[data-btr-home-clean][data-btr-hide-banner] .bili-header .bili-header__banner > *{visibility:hidden!important}
html[data-btr-home-clean][data-btr-hide-banner] .bili-header .bili-header__bar{background:var(--bg1,white)!important}
html[data-btr-home-clean][data-btr-hide-banner] .bili-header .bili-header__bar :is(.entry-title,.download-entry,.default-entry,.loc-entry,.right-entry-icon,.right-entry-text){color:var(--text1,#18191c)!important}
html[data-btr-home-ui] [data-btr-native-refresh],html[data-btr-home-ui] #__bilibili_thread_ripper_launcher__{display:none!important}
html[data-btr-history-open] [data-btr-grid]{display:none!important}
/* Infinite feed replaces the site's own lazy loader, so content never shifts above the reader. */
html[data-btr-infinite] .load-more-anchor{display:none!important}
/* AI theme feed (ai-feed.js): B 站's own recommendations and 换一批 step aside; the theme's batches follow below. */
html[data-btr-ai-feed] :is([data-btr-grid],#btr-flow-toolbar,.load-more-anchor,${AREA} .feed-roll-btn){display:none!important}
html[data-btr-oled]{--bg1:#000;--bg2:#000;--bg3:#000;--bg1_float:#000;--bg2_float:#000}
html[data-btr-oled] :is(body,#i_cecream,#app,.bili-header__bar,.bili-header__channel,.header-channel,.channel-link,.channel-link__right,.channel-link__left,.bili-video-card,.bili-video-card__info,.feed-card,.v-popover-content,.search-panel,.nav-search-content,.nav-search-input){background-color:#000!important}
`;
  const uiCSS = `
:host{display:block;box-sizing:border-box;font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--btr-text,#18191c)}
*{box-sizing:border-box} [hidden]{display:none!important}
.toolbar{display:flex;justify-content:flex-end;align-items:center;gap:6px;min-height:36px;margin:0 0 12px;flex-wrap:wrap}
button{font:inherit;border:1px solid transparent;background:transparent;color:inherit;padding:4px 8px;border-radius:8px;cursor:pointer;min-height:32px;white-space:nowrap}
button:hover{background:var(--btr-hover,rgba(128,128,128,.10));color:var(--btr-text-accent)}button:focus-visible,a:focus-visible{outline:2px solid var(--btr-accent);outline-offset:2px}
button:disabled{opacity:.35;cursor:default}.count{font-size:12px;opacity:.64;min-width:38px;text-align:center;font-variant-numeric:tabular-nums}.separator{height:14px;border-left:1px solid currentColor;opacity:.15;margin:0 3px}
.refresh{border-color:var(--btr-border,rgba(128,128,128,.25))}.status{margin-right:auto;opacity:.72;font-size:12px;max-width:56%;overflow-wrap:anywhere}.status.error{opacity:1}.history-head{display:flex;gap:12px;align-items:center;justify-content:space-between;margin:0 0 14px;opacity:.75}.history-head p{margin:0;font-size:12px}
.grid{display:grid;grid-template-columns:repeat(var(--btr-columns,5),minmax(0,1fr));column-gap:var(--btr-gap,20px);row-gap:24px;padding-bottom:20px}
.card{color:inherit;text-decoration:none;display:block;min-width:0}.cover{position:relative;aspect-ratio:16/9;background:var(--btr-placeholder,rgba(128,128,128,.10));border-radius:6px;overflow:hidden}.cover img{width:100%;height:100%;object-fit:cover;display:block}.duration{position:absolute;right:8px;bottom:5px;font-size:12px;color:white;text-shadow:0 1px 3px black;background:#0008;border-radius:3px;padding:0 3px}.title{font-size:15px;line-height:22px;margin-top:8px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:44px}.card:hover .title{color:var(--brand_blue,#00aeec)}.meta{opacity:.64;font-size:12px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;margin-top:4px}
button{transition:background-color .16s ease,color .16s ease,border-color .16s ease,opacity .16s ease,transform .12s ease}button:active:not(:disabled){transform:scale(.97)}
.mode{font-size:12px;color:var(--btr-muted);white-space:nowrap}.mode b{color:var(--btr-text-accent);font-weight:650}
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
@media(max-width:680px){.toolbar{gap:2px}.status{max-width:100%;flex-basis:100%}.history-head{align-items:flex-start}.grid{row-gap:18px}.title{font-size:14px}}
`;
  function mountSkin() { if(root()&&!skin.isConnected)root().append(skin); }
  function toggle(name,wanted) { const r=root(); if(r&&r.hasAttribute(name)!==!!wanted)r.toggleAttribute(name,!!wanted); }
  function clearMarks() {
    const ATTRS=['data-btr-ready','data-btr-ad','data-btr-native-refresh','data-btr-grid','data-btr-empty','data-btr-filtered','data-btr-dup'];
    for(const n of document.querySelectorAll(ATTRS.map(a=>`[${a}]`).join(','))) {
      for(const a of ATTRS)n.removeAttribute(a);
    }
  }
  function detectDark() {
    if(ui)return ui.isDark(); // Shared detection (same rules as the quick panel and focus overlay).
    // Temporarily remove our own OLED override before measuring; avoid latching black after native light is chosen.
    const had=root().hasAttribute('data-btr-oled'); if(had)root().removeAttribute('data-btr-oled');
    let dark=false;
    for(const node of [document.body,root()]) {
      if(!node)continue;
      const cs=getComputedStyle(node), rgb=cs.backgroundColor.match(/[\d.]+/g);
      if(rgb&&rgb.length>=3&&(rgb.length<4||Number(rgb[3])>.1)) {
        dark=(Number(rgb[0])*.2126+Number(rgb[1])*.7152+Number(rgb[2])*.0722)<110; break;
      }
      const marker=node.getAttribute('data-theme')||node.getAttribute('theme');
      if(marker==='dark'||marker==='light'){dark=marker==='dark';break;}
    }
    if(had)root().setAttribute('data-btr-oled','');
    return dark;
  }
  let lastDark=false, lastColumns={count:5,gap:'20px'};
  const infinite=globalThis.__BTR_HOME_INFINITE__?.create({
    anchor:()=>infinite?.source?grid:grid?.closest(FEED)||grid,
    nativeLinks:()=>grid?[...grid.querySelectorAll('a[href*="/video/BV"]')].map(a=>a.href):[],
    enabled:()=>active()&&(settings.homeInfinite||!!infinite?.source)&&!!grid?.isConnected,
    settings:()=>settings,
    hidden:()=>root().hasAttribute('data-btr-history-open'),
    theme:()=>({dark:lastDark,oled:root().hasAttribute('data-btr-oled')}),
    columns:()=>lastColumns,
    filters:()=>filters
  });
  // The AI theme feed (ai-feed.js, same isolated world) borrows the infinite feed's batches and card renderer.
  const feedAvailable=()=>!!infinite&&active()&&!!grid?.isConnected;
  globalThis.__BTR_HOME_FEED__=Object.freeze({
    available:feedAvailable,
    place:()=>(bar?.isConnected?bar:grid?.isConnected?grid:null),
    prepare:src=>infinite.prepareSource(src),
    setSource:(src,first)=>{
      if(src&&!feedAvailable())return false;
      if(src){resetWatchdog();closeHistory();}
      infinite?.setSource(src,first);
      if(!src&&feedAvailable())armWatchdog();
      return true;
    },
    kick:more=>{infinite?.kick(more);},
    source:()=>infinite?.source||null
  });
  function theme() {
    if(!document.body)return;
    const dark=detectDark(); lastDark=dark; toggle('data-btr-oled',active()&&settings.homeTheme==='oled'&&dark);
    infinite?.theme();
    if(bar) {
      const palette=dark?ui?.DARK:ui?.LIGHT;
      if(palette)for(const [key,value] of Object.entries({text:palette.text1,muted:palette.text2,paper:palette.bg,hover:palette.soft,
        border:palette.line,card:palette.bg2,accent:palette.brand,'text-accent':palette['brand-text'],tint:palette['brand-soft']}))bar.style.setProperty(`--btr-${key}`,value);
      bar.style.setProperty('--btr-placeholder',root().hasAttribute('data-btr-oled')?'#000':dark?'#222':'#f1f2f3');
      bar.style.colorScheme=dark?'dark':'light';
    }
  }
  function applySkin() {
    mountSkin();
    if(!ready)return; // Keep the early flags from the mirror until real settings are known.
    toggle('data-btr-home-clean',active());
    toggle('data-btr-hide-carousel',active()&&settings.homeHideCarousel);
    toggle('data-btr-hide-banner',active()&&settings.homeHideBanner);
    toggle('data-btr-hide-ads',active()&&settings.homeHideAds);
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
  // Fallback for markup the CSS :has() rule does not know yet: mark ad grid items within a frame of landing
  // (scheduled by the grid's own observer — there is no page-wide observer, and none at all off the homepage).
  let adFrame = 0;
  function markAds() {
    adFrame = 0;
    if (!active() || !settings.homeHideAds) return;
    for (const n of document.querySelectorAll(`${AREA} :is(${CARD})`)) {
      if (owns(n) || n.closest('.recommended-swipe')) continue;
      const holder = gridItem(n), ad = isAd(n);
      if (ad !== holder.hasAttribute('data-btr-ad')) holder.toggleAttribute('data-btr-ad', ad);
    }
  }
  function cardFrom(node) {
    const a=node.querySelector('.bili-video-card__info--tit a,a[href*="/video/"]');
    const title=node.querySelector('.bili-video-card__info--tit,.title');
    const image=node.querySelector('.bili-video-card__image img,.bili-video-card__cover img,picture img,img');
    return core.card({url:a?.href,title:title?.getAttribute('title')||a?.getAttribute('title')||title?.textContent||a?.textContent,
      image:image?.currentSrc||image?.getAttribute('data-src')||image?.getAttribute('src')||'',
      author:node.querySelector('.bili-video-card__info--author,.up-name,.up')?.textContent,
      duration:node.querySelector('.bili-video-card__stats__duration,.duration')?.textContent,
      stats:[...node.querySelectorAll('.bili-video-card__stats--text')].map(n=>n.textContent).join(' · ')});
  }
  // B 站 pre-renders skeleton slots for its lazy loader. Slots after the last real card that never
  // received a link are hidden; while 换一换 turns every card into a skeleton nothing is hidden, so the
  // grid never collapses mid-refresh.
  function markEmpty() {
    const slots=[...grid.children].filter(n=>!owns(n)&&!n.matches('.recommended-swipe,.feed-roll-btn,.flexible-roll-btn')&&!n.closest('.recommended-swipe'));
    let last=-1;
    slots.forEach((n,i)=>{if(n.querySelector('a[href]:not([href=""]):not([href^="javascript"])'))last=i;});
    slots.forEach((n,i)=>{const empty=last>=0&&i>last;if(empty!==n.hasAttribute('data-btr-empty'))n.toggleAttribute('data-btr-empty',empty);});
  }
  /* ---------- the user's block lists and cross-batch dedupe on the native grid ---------- */
  const infiniteMode=()=>settings.homeInfinite===true;
  // The overseas homepage has no 换一换: B 站 itself keeps appending cards to the grid. Without our own feed
  // there are no batches to browse on it, so the toolbar only filters (and offers the infinite feed).
  const endless=()=>!infiniteMode()&&!!grid?.closest('.recommended-container_overseas');
  // Batches seen since this page opened (url sets, newest last). Dedupe never looks at earlier visits:
  // a reload may legitimately show some of the same videos again.
  let pageBatches=[], readyCount=0; // readyCount: real cards in the grid, including the ones we hide.
  function dedupeSet() {
    if(infiniteMode()||endless()||filterRaw.filterDedupe===false)return null;
    const prior=transaction?pageBatches:pageBatches.slice(0,-1); // While 换一批 runs, the live batch is the old one.
    if(!prior.length)return null;
    const set=new Set();for(const b of prior)for(const u of b)set.add(u);return set;
  }
  function metaFrom(node,c) {
    const owner=node.querySelector('.bili-video-card__info--owner[href*="space.bilibili.com"],a[href*="space.bilibili.com"]');
    // space.bilibili.com/123, or /zh-Hans/123 on the overseas site.
    const mid=(owner?.getAttribute('href')||'').match(/space\.bilibili\.com\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,4}){0,2}\/)?(\d+)/i)?.[1]||'';
    const bvid=(c.url.match(/BV[0-9A-Za-z]{10}/)||[])[0]||'';
    const tags=bvid&&Array.isArray(tagCache.get(bvid))?tagCache.get(bvid):undefined;
    // Duration, plays and date are read back from the card's own text; portrait or not is looked up (see wantShape).
    const shape=shapeCache.get(bvid);
    return {title:c.title,author:c.author,mid,bvid,tags,vertical:typeof shape==='boolean'?shape:shapeCache.has(bvid)?null:undefined,
      seconds:feed?feed.parseDuration(c.duration):0,
      viewCount:feed?feed.parseCount(node.querySelector('.bili-video-card__stats--text')?.textContent):-1,
      pubdate:feed?feed.parseDate(node.querySelector('.bili-video-card__info--date')?.textContent):0};
  }
  let tagFrame=0;
  const factsArrived=()=>{if(!tagFrame)tagFrame=requestAnimationFrame(()=>{tagFrame=0;if(active()&&grid?.isConnected){collect();render();}});};
  function wantTags(bvid) {
    if(tagCache.has(bvid)||!globalThis.__BTR_TAGS__)return;
    tagCache.set(bvid,null);
    globalThis.__BTR_TAGS__.get(bvid).then(t=>{tagCache.set(bvid,t||[]);factsArrived();});
  }
  function wantShape(bvid) {
    if(shapeCache.has(bvid)||!globalThis.__BTR_TAGS__?.vertical)return;
    shapeCache.set(bvid,null);
    globalThis.__BTR_TAGS__.vertical(bvid).then(v=>{if(typeof v==='boolean'){shapeCache.set(bvid,v);factsArrived();}});
  }
  function mark(node,name,value) {
    if(value==null||value===false){if(node.hasAttribute(name))node.removeAttribute(name);return;}
    const v=value===true?'':String(value);if(node.getAttribute(name)!==v)node.setAttribute(name,v);
  }
  function collect() {
    if(!grid?.isConnected)return [];
    markEmpty();
    const nodes=[...grid.querySelectorAll(CARD)].filter(n=>!owns(n)&&!n.closest('.recommended-swipe'));
    const result=[], dups=dedupeSet();
    filtered=[];readyCount=0;
    for(const n of nodes.slice(0,144)) {
      const holder=gridItem(n), ad=isAd(n), c=cardFrom(n);
      if(ad!==holder.hasAttribute('data-btr-ad'))holder.toggleAttribute('data-btr-ad',ad);
      if(!!c!==holder.hasAttribute('data-btr-ready'))holder.toggleAttribute('data-btr-ready',!!c);
      if(c&&!ad)readyCount++;
      let hit=null,dup=false;
      if(c&&!ad) {
        const meta=metaFrom(n,c);hit=filters.match(meta);
        const ask=!hit&&meta.bvid&&!filters.allows(meta); // Hidden by another rule or kept by the allow list: nothing to look up.
        if(ask&&filters.needsTags&&meta.tags===undefined)wantTags(meta.bvid);
        if(ask&&filters.needsShape&&meta.vertical===undefined)wantShape(meta.bvid);
        if(!hit&&dups?.has(c.url))dup=true;
      }
      mark(holder,'data-btr-filtered',hit?hit.label:null);
      mark(holder,'data-btr-dup',dup);
      if(hit)filtered.push({title:c.title,why:hit.label});else if(dup)filtered.push({title:c.title,why:'前几批已出现过'});
      if(c&&!(ad&&settings.homeHideAds)&&!hit&&!dup)result.push(c);
    }
    // After ads are hidden the native last row can be short; the infinite feed tops it up (it owns the spares).
    if(settings.homeInfinite)requestAnimationFrame(()=>infinite?.fill?.());
    return core.cards(result);
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    if(!settings.homeHistory)return;
    const token=saveGeneration, epoch=clearEpoch;
    // Debounce data writes; prune only at startup, not on every mutation or click.
    saveTimer=setTimeout(()=>{
      const value={at:Date.now(),epoch,snapshots:core.history(snapshots)};
      saveChain=saveChain.catch(()=>{}).then(async()=>{
        if(token!==saveGeneration||!settings.homeHistory||epoch!==clearEpoch)return;
        await chrome.storage.local.set({[storageKey]:value});
        indexSelf(value.at).catch(()=>{});
      }).catch(()=>notify('历史暂未写入浏览器；当前标签页仍可回看。',true));
    },250);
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
    keys=keys.filter(k=>k.startsWith('flowHistory:'));
    const unknown=keys.filter(k=>!(k in idx));
    if(unknown.length){if(!(unknown[0] in read))read=await local.get(unknown);for(const k of unknown)idx[k]=Number(read[k]?.at)||0;}
    for(const k of Object.keys(idx))if(!keys.includes(k))delete idx[k];
    const expired=Object.entries(idx).sort((a,b)=>b[1]-a[1]).filter(([k,at],i)=>k!==storageKey&&(i>=20||now-at>core.TTL)).map(([k])=>k);
    for(const k of expired)delete idx[k];
    if(expired.length)await local.remove(expired);
    await local.set({[INDEX]:idx,[SWEPT]:now});
  }
  function clearHistory(epoch) {
    clearEpoch=Number(epoch)||0; saveGeneration++; clearTimeout(saveTimer);
    snapshots=[]; index=-1; liveReady=true; candidateKey=''; // Current native page still exists; do not re-save it as the next refresh baseline.
    clearTimeout(settleTimer); finishTransaction(); closeHistory(); render();
    // Do not immediately recapture the page after the user explicitly clears history.
  }
  function notify(text,error=false) {status=text;statusError=error;render();}
  function render() {
    if(!bar)return;
    const inf=infiniteMode(), plain=endless();
    // 换一批 mode: browse batches. 无限下滑 mode: no batch buttons at all; the feed below is the batches.
    for(const k of ['back','next','count','sep','refresh'])refs[k].hidden=inf||plain;
    if(!inf&&!plain)refs.back.hidden=refs.next.hidden=refs.count.hidden=refs.sep.hidden=!settings.homeHistory; // no lone divider when history is off
    refs.mode.replaceChildren(...(inf?[el('b',null,'无限下滑'),document.createTextNode(' · 往下滑加载')]
      :plain?[el('b',null,'海外版首页'),document.createTextNode(' · 这里没有「换一换」，B 站会一直往下加载；屏蔽规则照常生效')]
      :[el('b',null,'换一批模式'),document.createTextNode(settings.homeHistory?' · 可回看上一批':'')]));
    const n=filtered.length;refs.blocked.hidden=!n;
    if(n){refs.blocked.textContent=`已屏蔽 ${n} 个`;refs.blocked.title=filtered.slice(0,12).map(f=>`「${f.title.slice(0,24)}」— ${f.why}`).join('\n')+(n>12?`\n……共 ${n} 个`:'')+'\n点击管理屏蔽规则';}
    renderChooser();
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
    const cs=getComputedStyle(grid), parts=cs.gridTemplateColumns.split(/\s+/).filter(Boolean);
    const count=parts[0]==='none'?Math.max(1,Math.floor(grid.clientWidth/250)):parts.length;
    bar.style.setProperty('--btr-columns',String(Math.max(1,Math.min(10,count))));
    bar.style.setProperty('--btr-gap',cs.columnGap==='normal'?'20px':cs.columnGap);
    lastColumns={count:Math.max(1,Math.min(10,count)),gap:cs.columnGap==='normal'?'20px':cs.columnGap,rowGap:cs.rowGap==='normal'?'20px':cs.rowGap};infinite?.theme();
  }
  function ensureBar() {
    if(!grid?.parentElement)return;
    if(!bar) {
      bar=el('btr-toolbar');bar.id='btr-flow-toolbar';bar.dataset.btrFlowOwned='';
      shadow=bar.attachShadow({mode:'open'});shadow.append(el('style',null,uiCSS));
      refs.nav=el('nav','toolbar');refs.nav.setAttribute('aria-label','推荐批次');
      refs.status=el('span','status');refs.status.setAttribute('role','status');refs.status.setAttribute('aria-live','polite');
      refs.back=button('← 上一批',()=>show(index-1),'只回看本地快照，不重新请求推荐');
      refs.next=button('下一批 →',()=>show(index+1),'前进到已保存的下一批');
      refs.count=el('span','count','—');
      refs.refresh=button('换一批',refresh,'使用 B 站原生换一换，不刷新整个页面');refs.refresh.className='refresh';
      refs.settings=button('设置',()=>globalThis.__BTR_QUICK__?globalThis.__BTR_QUICK__.open('home'):chrome.runtime.sendMessage({type:'flow-open-options'}).catch(()=>notify('请从扩展图标打开增强设置。',true)),'哔哩节流阀快捷面板');
      refs.mode=button('',()=>openQuick(),'切换首页模式（换一批 / 无限下滑）');refs.mode.className='mode';
      refs.blocked=button('',()=>openQuick(),'');refs.blocked.className='blocked';refs.blocked.hidden=true;
      refs.sep=el('span','separator');
      refs.nav.append(refs.status,refs.mode,refs.blocked,refs.back,refs.count,refs.next,refs.sep,refs.refresh,refs.settings);
      shadow.append(refs.nav);
    }
    if(bar.parentNode!==grid.parentNode||bar.nextElementSibling!==grid)grid.before(bar);
    toggle('data-btr-home-ui',true); columnCount();render();theme();infinite?.sync();
  }
  const openQuick=()=>globalThis.__BTR_QUICK__?globalThis.__BTR_QUICK__.open('home'):chrome.runtime.sendMessage({type:'flow-open-options',hash:'home'}).catch(()=>{});
  /* First visit: ask once which way the homepage should work. Both stay one click away in the quick panel. */
  function renderChooser() {
    const want=active()&&!settings.homeModeChosen&&!view&&!grid?.closest('.recommended-container_overseas'); // Nothing to choose where there is no 换一换.
    if(!want){if(refs.chooser){const c=refs.chooser;refs.chooser=null;ui?ui.fadeOut(c,180):c.remove();}return;}
    if(refs.chooser)return;
    const box=el('section','chooser');box.setAttribute('aria-label','选择首页模式');
    box.append(el('h3',null,'想怎么刷首页？'),el('p',null,'两种方式各有各的玩法，选一个就好。以后可以在右下角快捷面板「首页」里随时切换。'));
    const opts=el('div','opts');
    const opt=(mode,title,text,bars)=>{const b=button('',()=>choose(mode));b.className='opt';const pic=el('span','pic');
      bars.forEach((y,i)=>{const r=el('i');r.style.top=`${y}px`;if(mode==='batch'&&i===bars.length-1)r.style.background='rgba(0,174,236,.55)';pic.append(r);});
      const t=el('span');t.append(el('b',null,title),el('span',null,text));b.append(pic,t);return b;};
    opts.append(opt('batch','换一批','一屏一屏地挑。点「换一批」看新推荐，手滑了用「上一批」翻回去，前几批出现过的视频不再重复。',[8,20,32]),
      opt('infinite','无限下滑','一路往下刷。快到底就自动加载下一批，按「第 N 批」接在下面，往上翻之前的都还在。',[6,16,26,36]));
    const later=button('先用默认的「换一批」',()=>choose('batch'));later.className='later';
    box.append(opts,later);refs.chooser=box;refs.nav.before(box);
    ui?.animate(box,[{opacity:0,transform:'translateY(-4px)'},{opacity:1,transform:'none'}],{duration:ui.MOTION.mid});
  }
  async function choose(mode) {
    try{await chrome.storage.sync.set({homeInfinite:mode==='infinite',homeModeChosen:true});}
    catch(_){notify('没保存上，请在快捷面板里选择模式。',true);}
  }
  function closeHistory() {view?.remove();view=null;toggle('data-btr-history-open',false);infinite?.sync();}
  function show(wanted) {
    if(busy||wanted<0||wanted>=snapshots.length||!bar)return;
    const wasHistory=!!view; if(!wasHistory)liveScroll=window.scrollY;
    index=wanted;closeHistory();render();
    if(wanted===snapshots.length-1&&liveReady) {
      if(wasHistory){window.scrollTo({top:liveScroll,behavior:'instant'});ui?.animate(grid,[{opacity:0},{opacity:1}],{duration:ui.MOTION.mid});}
      return;
    }
    view=el('section');view.id='btr-flow-history';view.setAttribute('aria-label','已保存的推荐');
    const head=el('header','history-head');
    head.append(el('p',null,`${new Date(snapshots[index].at).toLocaleString()} · 已保存快照（无悬停预览）`),button('返回当前推荐',()=>show(snapshots.length-1)));
    view.append(head);const cards=el('div','grid');
    for(const c of snapshots[index].cards) {
      const a=el('a','card');a.href=c.url;a.target='_blank';a.rel='noopener noreferrer';
      const cover=el('div','cover');
      if(c.image){const img=el('img');img.alt='';img.loading='lazy';img.decoding='async';img.addEventListener('load',()=>img.classList.add('loaded'),{once:true});img.addEventListener('error',()=>img.classList.add('loaded'),{once:true});img.src=c.image;cover.append(img);}
      if(c.duration)cover.append(el('span','duration',c.duration));
      a.append(cover,el('div','title',c.title),el('div','meta',[c.author,c.stats].filter(Boolean).join(' · ')));cards.append(a);
    }
    view.append(cards);shadow.append(view);toggle('data-btr-history-open',true);infinite?.sync();
    // Cross-fade between snapshots: the new grid fades up while the bar stays put.
    ui?.animate(view,[{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:ui.MOTION.mid});
    // History lives in normal flow, never covers the search, navigation or bottom video row.
    if(bar.getBoundingClientRect().top<64)bar.scrollIntoView({block:'start',behavior:'instant'});
  }
  function accept(items,replaceLatest=false) {
    if(items.length<2)return;
    const urls=new Set(items.map(c=>c.url));
    if(replaceLatest&&pageBatches.length)pageBatches[pageBatches.length-1]=urls;else pageBatches=[...pageBatches,urls].slice(-25);
    if(settings.homeHistory) {
      const atLatest=index>=snapshots.length-1, old=snapshots[index];
      if(replaceLatest&&snapshots.length)snapshots=[...snapshots.slice(0,-1),{...snapshots.at(-1),cards:items}];
      else snapshots=core.append(snapshots,items);
      if(atLatest||index<0)index=snapshots.length-1;
      else index=Math.max(0,snapshots.indexOf(old));
      scheduleSave();
    }
    liveReady=true; render();
  }
  function finishTransaction() {
    clearTimeout(deadlineTimer);transaction=null;busy=false;render();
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
    if(!liveReady){accept(items);return;}
    const last=snapshots.at(-1)?.cards||[];
    if(!settings.homeHistory)return;
    if(core.key(last)===key) {
      // Update lazy-loaded cover/author data without adding a batch or continuous storage churn.
      if(JSON.stringify(last)!==JSON.stringify(items))accept(items,true);
    } else if(core.grows(last,items))accept(items,true);
    else {
      // Native refresh can also be invoked by the site's keyboard/UI or an updated selector.
      accept(items,false);
    }
  }
  function scheduleSettle(records) {
    if(records&&!records.some(r=>!owns(r.target)&&
      (r.type!=='attributes'||['href','src','data-src'].includes(r.attributeName))))return;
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
    if(busy||!active()||!grid)return false;
    const items=collect();
    // Lock synchronously, before storage promises or native handlers run.
    busy=true;transaction={id:++generation,beforeKey:core.key(items),count:Math.max(items.length,readyCount)};
    if(!liveReady)accept(items);else if(settings.homeHistory&&items.length>=2&&core.grows(snapshots.at(-1)?.cards||[],items))accept(items,true);
    index=snapshots.length-1;closeHistory();notify('');candidateKey='';render();
    const id=transaction.id;
    deadlineTimer=setTimeout(()=>{
      if(transaction?.id!==id)return;
      finishTransaction();notify('这次未检测到完整的新推荐；保留历史，可稍后重试。',true);
    },REFRESH_TIMEOUT);
    return true;
  }
  function refresh() {
    if(busy)return;
    tagRefresh();
    if(!nativeRefresh){notify('未找到原生换一换；没有刷新页面，请使用 B 站原生按钮或手动刷新。',true);return;}
    if(!begin())return;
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
    begin();scheduleSettle();
  }
  function chooseGrid() {
    return [...document.querySelectorAll(GRID)].find(n=>!owns(n)) ||
      [...document.querySelectorAll('.recommended-container')].find(n=>!owns(n)&&n.querySelector(CARD)) || null;
  }
  function connectGrid(next) {
    gridObserver?.disconnect();resizeObserver?.disconnect();grid?.removeAttribute('data-btr-grid');
    if(transaction){finishTransaction();notify('推荐区域已重建，正在读取当前内容。');}
    grid=next;candidateKey='';
    if(mountObserver)watchMount();
    if(!grid){bar?.remove();toggle('data-btr-home-ui',false);infinite?.sync();return;}
    grid.setAttribute('data-btr-grid','');ensureBar();tagRefresh();collect();
    gridObserver=new MutationObserver(records=>{
      if(!adFrame&&settings.homeHideAds)adFrame=requestAnimationFrame(markAds);
      scheduleSettle(records);
    });
    gridObserver.observe(grid,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['href','src','data-src']});
    resizeObserver=new ResizeObserver(()=>{clearTimeout(paintTimer);paintTimer=setTimeout(columnCount,80);});resizeObserver.observe(grid);
    scheduleSettle();
  }
  function scanMount() {
    clearTimeout(mountTimer);
    if(!active())return;
    if(!whenHydrated(scanMount))return;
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
  const nativeVisible = () => [...document.querySelectorAll('.bili-video-card a[href*="/video/"],.feed-card a[href*="/video/"],.video-card-reco a[href*="/video/"]')]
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
    gridObserver=mountObserver=resizeObserver=null;closeHistory();bar?.remove();bar=shadow=null;refs={};grid=null;
    nativeRefresh?.removeAttribute('data-btr-native-refresh');nativeRefresh=nativeTarget=null;clearMarks();
    toggle('data-btr-home-ui',false);toggle('data-btr-oled',false);infinite?.setSource(null);infinite?.stop();
  }
  function syncRoute() {
    applySkin();
    if(!active()||!document.body){stopHome();return;}
    if(!mountObserver)watchMount();
    scanMount();
  }
  // Display-only telemetry: page messages never grant permissions or change proxy configuration.
  window.addEventListener('message',e=>{
    if(e.source!==window||e.origin!==location.origin||!e.data)return;
    const p=e.data.payload||{},n=v=>Math.max(0,Math.min(1e15,Number(v)||0));
    if(e.data.channel==='__BTR_FLOW_V1__'&&e.data.type==='telemetry')
      telemetry={policy:{name:String(p.policy?.name||'').slice(0,60),cap:n(p.policy?.cap),ahead:n(p.policy?.ahead),decodeWarning:p.policy?.decodeWarning===true},ahead:n(p.ahead),stalls:n(p.stalls),bitrate:n(p.bitrate),received:n(p.received),errors:n(p.errors),droppedRatio:n(p.droppedRatio)};
    if(e.data.channel==='__BILI_RANGE_ACCELERATOR_V1__'&&e.data.type==='stats')
      stats={activeThreads:n(p.activeThreads),totalSpeedBps:n(p.totalSpeedBps),bufferedAhead:n(p.bufferedAhead),quality:String(p.quality||'').slice(0,30),playerState:String(p.playerState||'').slice(0,30),lastError:String(p.lastError||'').slice(0,160)}; // lastError feeds the popup's warning line
  });
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if(sender.id!==chrome.runtime.id)return false;
    if(m?.type==='flow-get-state'){reply({telemetry,stats,historyCount:snapshots.length,home:isHome(),feed:isHome()?(infinite?.state||null):null});return false;}
    if(m?.type==='flow-clear-history'){clearHistory(Date.now());reply({ok:true});}
    return false;
  });
  // A long list spans several storage items, so the rules are read again as a whole (the latest read wins).
  async function reloadFilters() {
    const token=++filterLoads, raw=await filt.load(chrome.storage.sync);
    if(token!==filterLoads)return;
    filterRaw=raw;filters=filt.compile(raw);infinite?.refilter?.();
    if(active()&&grid?.isConnected){collect();render();}
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(!booted)return; // Not on the homepage: nothing was loaded, nothing to keep current.
    if(area==='sync'&&filt.touches(changes))reloadFilters().catch(()=>{});
    if(area==='sync'&&Object.keys(core.defaults).some(k=>changes[k])) {
      const priorHistory=settings.homeHistory;
      settings=core.settings({...settings,...Object.fromEntries(Object.keys(core.defaults).filter(k=>changes[k]).map(k=>[k,changes[k].newValue]))});
      if(!settings.homeHistory){saveGeneration++;clearTimeout(saveTimer);closeHistory();}
      if(!priorHistory&&settings.homeHistory)liveReady=false;
      syncRoute();scheduleSettle();
    }
    if(area==='local') {
      if(changes.flowHistoryClearedAt){clearHistory(changes.flowHistoryClearedAt.newValue);}
      const record=changes[storageKey];
      if(record?.newValue&&(Number(record.newValue.epoch)||0)!==clearEpoch)
        chrome.storage.local.remove(storageKey).catch(()=>{}); // Reject an in-flight write from before Clear.
      else if(record&&!record.newValue&&!changes.flowHistoryClearedAt)clearHistory(clearEpoch);
    }
  });
  async function start() {
    let data=null;
    try {
      const s=await chrome.storage.sync.get([...Object.keys(core.defaults),...filt.SYNC_KEYS]);settings=core.settings(s);
      filterRaw=filt.settings(s);filters=filt.compile(filterRaw);
      data=await chrome.storage.local.get([storageKey,'flowHistoryClearedAt',INDEX,SWEPT]);clearEpoch=Number(data.flowHistoryClearedAt)||0;
      if((Number(data[storageKey]?.epoch)||0)===clearEpoch)snapshots=core.history(data[storageKey]?.snapshots);
      index=snapshots.length-1;indexedAt=Number(data[INDEX]?.[storageKey])||0;
    } catch(_){status='设置或历史暂时无法读取，使用原生主题。';statusError=true;}
    ready=true;syncRoute();
    if(data)sweep(data).catch(()=>{}); // Bounded maintenance: at most once a day, never on each UI mutation.
  }
  function domReady() {
    mountSkin();
    if(ui)ui.onTheme(()=>theme()); // One shared observer for every surface.
    else {
      themeObserver=new MutationObserver(theme);
      for(const n of [root(),document.body])if(n)themeObserver.observe(n,{attributes:true,attributeFilter:['class','style','data-theme','theme','data-dark']});
    }
    syncRoute();
  }
  // Homepage work starts the first time this tab is on the homepage; on any other page the script stays idle
  // apart from the telemetry relay above (no storage reads, no observers, no stylesheet, no page listeners).
  function boot() {
    if(booted||!isHome())return;
    booted=true;
    mountSkin();start();
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',domReady,{once:true});else domReady();
    document.addEventListener('click',nativeClick,true);
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&view){show(snapshots.length-1);refs.back?.focus();}
    });
    window.addEventListener('pagehide',()=>{
      clearTimeout(saveTimer);
      if(settings.homeHistory&&snapshots.length){const value={at:Date.now(),epoch:clearEpoch,snapshots:core.history(snapshots)};chrome.storage.local.set({[storageKey]:value}).catch(()=>{});}
    });
    window.addEventListener('pageshow',e=>{if(e.persisted)syncRoute();});
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change',theme);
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
  if (window.navigation) navigation.addEventListener('currententrychange', routeChanged);
  else window.addEventListener('popstate', routeChanged);
})();
