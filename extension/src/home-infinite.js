/* Infinite feed. Recycle complete rows out of view, and keep numbered sections only for AI topics.
 * In 换一批 mode the same request controller supplies spares and an optional warm screen. */
(function () {
  'use strict';
  /** A card's date the way B 站's own cards print it, so the first screen and our batches read as one list: 刚刚,
   * N分钟前, N小时前, 昨天 HH:MM, N天前 within a week, then M月D日, with the year when it is not this year. */
  function stamp(pubdate, now = Date.now()) {
    const t = Number(pubdate) * 1000;
    if (!(t > 0)) return '';
    const diff = now - t, d = new Date(t), n = new Date(now), pad = x => String(x).padStart(2, '0');
    if (diff < 60000 && diff > -300000) return '刚刚';
    if (diff > 0 && diff < 3600000) return `${Math.floor(diff / 60000)}分钟前`;
    if (diff > 0 && diff < 86400000) return `${Math.floor(diff / 3600000)}小时前`;
    const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((day(n) - day(d)) / 86400000);
    if (days === 1) return `昨天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (days > 1 && days < 7) return `${days}天前`;
    return `${d.getFullYear() === n.getFullYear() ? '' : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日`;
  }
  /** A duration as B 站's cards print it: an hour or more is HH:MM:SS ("01:35:35"), shorter ones MM:SS. */
  const clock = d => { const t = String(d ?? '').trim(); return /^\d:\d\d:\d\d$/.test(t) ? `0${t}` : t; };
  if (typeof module === 'object' && module.exports) { module.exports = {stamp, clock}; return; }
  const feed = globalThis.__BTR_FEED_CORE__, filt = globalThis.__BTR_FILTER_CORE__, adaptive = globalThis.__BTR_ADAPTIVE__;
  if (!feed || !filt || !adaptive || globalThis.__BTR_HOME_INFINITE__) return;

  const TIMEOUT_MS = 10000, KEY_TTL = 12 * 3600000, PAGE = 12, STAGGER_MS = 250, ADAPT_KEY = 'flowAdaptive';
  // Recycling, in viewport heights: a batch is rendered within NEAR of the viewport and emptied beyond FAR
  // (the gap between the two keeps a batch from flapping). At most KEEP_BATCHES batches keep their data.
  const KEEP_BATCHES = 40, NEAR = 1.25, FAR = 2;
  // Hover preview: nothing is requested before the pointer has rested this long; playback starts like the native card.
  const DWELL_MS = 130, PLAY_AFTER_MS = 500, PREVIEW_TIMEOUT_MS = 6000, CLIP_TTL = 20 * 60000, SHOT_TTL = 3600000, CACHE_MAX = 150;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  // Under 场记 cards move only with its motion flag (html[data-btr-slate~=motion]), as the masthead and the warm 换一批
  // swap do: a cold press and a warm one then look alike.
  const still = () => { const v = ` ${document.documentElement.getAttribute('data-btr-slate') || ''} `; return reduced.matches || (v.includes(' home ') && !v.includes(' motion ')); };
  const ui = globalThis.__BTR_UI__, life = globalThis.__BTR_LIFECYCLE__;
  const EASE = 'cubic-bezier(.2,.75,.25,1)';
  const FONT = ui ? ui.FONT : '-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif';
  const SHOT = 'https://api.bilibili.com/x/player/videoshot';
  const TOVIEW = 'https://api.bilibili.com/x/v2/history/toview/add';
  const DISLIKE_KEY = 'flowDislikes', MAX_DISLIKES = 500;

  /* Shadow UI for the loading and retry controls. */
  // The feed's shadow sheet changes theme in the same frame as the page: under <html data-btr-theme-flip> (slate-boot.js,
  // a frame or two) its transitions are off, as slate.css does for the light DOM, which cannot reach in here.
  const FLIP_ON = ':host-context(html[data-btr-theme-flip])', FLIP_N = `${FLIP_ON} :not(#btr-n#btr-n#btr-n)`;
  const HOME = ':host-context(html[data-btr-slate~=home])';
  const CSS = `
:host{display:block;box-sizing:border-box;font:13px/1.5 ${FONT};color:var(--btr-text,#18191c)}
*{box-sizing:border-box}[hidden]{display:none!important}
.foot{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:10px;min-height:72px;padding:8px 0;color:var(--btr-muted,#61666d);font-size:13px;text-align:center}
.foot .msg{flex-basis:100%}
.foot .msg b{display:block;color:var(--btr-text,#18191c);font-size:14px;margin-bottom:2px}
.foot button{font:inherit;padding:6px 16px;border-radius:999px;border:1px solid var(--btr-line,rgba(128,128,128,.3));background:transparent;color:inherit;cursor:pointer;transition:border-color .14s ease,color .14s ease,background-color .14s ease}
.foot button:hover{border-color:var(--btr-feed-accent,#fb7299);color:var(--btr-feed-accent,#fb7299)}
.foot button.primary{background:var(--btr-feed-button,#d2376f);border-color:var(--btr-feed-button,#d2376f);color:#fff}
.foot button.primary:hover{background:var(--btr-feed-button-hover,#bd2d61);color:#fff}
.foot button:focus-visible{outline:2px solid var(--btr-feed-accent,#fb7299);outline-offset:2px}
.foot details{flex-basis:100%;font-size:12px}
.foot summary{cursor:pointer;display:inline-block;color:var(--btr-muted,#61666d)}
.foot code{display:inline-block;margin-top:6px;font:11px ui-monospace,Menlo,monospace;padding:2px 6px;border-radius:4px;background:var(--btr-chip,rgba(251,114,153,.1));overflow-wrap:anywhere}
.dots{display:inline-flex;gap:5px}.dots i{width:6px;height:6px;border-radius:50%;background:var(--btr-feed-accent,#fb7299);animation:btr-dot 1s ease-in-out infinite}
.dots i:nth-child(2){animation-delay:.15s}.dots i:nth-child(3){animation-delay:.3s}
@keyframes btr-dot{0%,100%{opacity:.3;transform:scale(.8)}50%{opacity:1;transform:scale(1)}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
${HOME} .foot:is([data-kind=idle],[data-kind=loading]){display:none!important}
${HOME} .foot{margin:36px auto 16px;min-height:0;max-width:840px;gap:10px;padding:24px 0;border-top:1px solid var(--sl-rule);
  color:var(--sl-ink-3);font:var(--sl-t-meta);text-wrap:pretty}
${HOME} .foot .msg{margin-bottom:4px}
${HOME} .foot .msg b{margin:0 0 4px;color:var(--sl-ink);font:600 16px/24px var(--sl-sans)}
${HOME} .foot :is(button,button.primary){border:1px solid transparent;min-height:38px;padding:6px 17px;color:var(--sl-ink);background:var(--sl-fill-tag);font:var(--sl-t-control)}
${HOME} .foot button:hover{background:var(--sl-state-press)}
${HOME} .foot button.primary{color:var(--sl-paper);background:var(--sl-ink)}
${HOME} .foot button.primary:hover{color:var(--sl-paper);background:var(--sl-ink-2)}
${HOME} .foot :is(button,summary):focus-visible{outline:var(--sl-focus-ring);outline-offset:var(--sl-focus-offset)}
${HOME} .foot summary{padding:8px 12px;color:var(--sl-ink-3);border-radius:var(--sl-r-xs)}
${HOME} .foot summary:hover{color:var(--sl-ink)}
${HOME} .foot code{display:block;margin:0 auto;max-width:100%;width:fit-content;padding:6px 10px;background:var(--sl-fill-tag);color:var(--sl-ink-2);font:var(--sl-t-code)}
.wait{display:inline-block;font-variant-numeric:tabular-nums}
@media (pointer:coarse){${HOME} .foot :is(button,button.primary,summary){min-height:44px}}
@media (forced-colors:active){${HOME} .foot :is(button,button.primary){border-color:ButtonText}}
@media (prefers-reduced-motion:no-preference){
  :host-context([data-btr-slate~=home][data-btr-slate~=motion]) .foot button{transition:transform .25s var(--sl-ease-out),background-color .15s}
  :host-context([data-btr-slate~=home][data-btr-slate~=motion]) .foot button:active{transform:translateY(1px) scale(.97)}
}
${FLIP_ON},${FLIP_N},${FLIP_N}::before,${FLIP_N}::after{transition:none!important}
`;

  /* Light DOM: the cards use B 站's own markup and classes, so the site's stylesheet styles them
   * exactly like the native feed. Only layout glue and our extras are defined here. */
  const LIGHT_CSS = `
#btr-flow-feed{display:block;margin-top:0;color:var(--text1,#18191c)}
/* The first row of each recyclable section has the same spacing as any other row. */
#btr-flow-feed .btr-grid[data-btr-stream]{padding-top:var(--btr-row-gap,20px);margin-top:0!important}
html[data-btr-ai-feed] #btr-flow-feed{grid-column:1/-1;min-width:0}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) [hidden]{display:none!important}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-batch{display:flow-root} /* its box includes the divider's margins, so an emptied batch can hold the exact height */
/* A card that leaves moves its neighbours up a row; a browser anchored to a card scrolls after it, once for each. */
:is([data-btr-grid],#btr-flow-feed .btr-grid){overflow-anchor:none}
#btr-flow-feed .btr-void{height:0;overflow:hidden;visibility:hidden}
/* A batch fetched ahead, below the viewport: skipped until it comes near (its size is set inline from the last batch). */
#btr-flow-feed .btr-batch[data-btr-cv]{content-visibility:auto}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-feed-list>.btr-batch:first-child .btr-divider{margin-top:10px}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-older{margin:10px 0 0;padding:10px 16px;border-radius:10px;border:1px dashed var(--btr-line,rgba(128,128,128,.3));color:var(--btr-muted,#61666d);font-size:12px;line-height:1.6;text-align:center}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-older b{display:block;font-size:13px;font-weight:600;color:var(--btr-text,#18191c)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-divider{display:flex;align-items:center;gap:12px;margin:18px 0 16px;color:var(--btr-muted,#61666d);font-size:12px}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-divider::before,:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-divider::after{content:"";flex:1;height:1px;background:var(--btr-line,rgba(128,128,128,.22))}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-chip{display:inline-flex;align-items:center;gap:7px;padding:3px 10px;border-radius:8px;background:var(--btr-chip,rgba(251,114,153,.1));color:var(--btr-feed-accent,#fb7299);font-weight:600;font-variant-numeric:tabular-nums}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-take{display:none}
#btr-flow-feed .btr-pending{display:flow-root}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-chip small{font-weight:400;font-size:12px;color:var(--btr-muted,#61666d)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-grid{display:grid;grid-template-columns:repeat(var(--btr-columns,5),minmax(0,1fr));column-gap:var(--btr-gap,20px);row-gap:var(--btr-row-gap,20px)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-grid>.feed-card{min-width:0;margin:0!important;display:block}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-video-card__image--wrap{position:relative}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-video-card__image--wrap{background:var(--btr-placeholder,#f1f2f3);border-radius:var(--btr-radius,6px)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-video-card__cover img{opacity:0;transition:opacity .3s ease}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-video-card__cover img.btr-loaded{opacity:1}
/* Watch later & not interested: shown on hover, like the native card. */
/* A lazy-loaded site stylesheet may not know these buttons yet. Revealing
   the 32px clock must never push the picture down or move the next row. */
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-watch-later--wrap{position:absolute;inset:6px 6px auto auto;z-index:6}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-watch-later{display:none;cursor:pointer;position:relative;inset:auto}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-video-card:not([data-btr-hover-hold] *):hover .bili-watch-later,:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-video-card:focus-within .bili-watch-later,:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-watch-later.btr-done{display:flex}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-watch-later__tip--lab{display:none}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-watch-later:hover .bili-watch-later__tip--lab,:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-watch-later.btr-done .bili-watch-later__tip--lab{display:block}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-video-card__info{position:relative}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .bili-video-card__wrap{position:relative}
/* Shared action target, independent of Bilibili's hover-only feedback icon. */
[data-btr-grid] :is(.bili-video-card__info--right,.bili-video-card__info):has(> .btr-card-more),
#btr-flow-feed .bili-video-card__info--right{position:relative}
[data-btr-grid] .bili-video-card__info--right:has(> .btr-card-more)>.bili-video-card__info--no-interest:not(.btr-card-more){display:none!important}
html:not([data-btr-slate~=home]) :is([data-btr-grid],#btr-flow-feed) .bili-video-card__info--tit:has(a){padding-right:26px!important;box-sizing:border-box}
:is([data-btr-grid],#btr-flow-feed) .bili-video-card .btr-card-more[data-btr-act]{
  position:absolute!important;inset:-5px -5px auto auto!important;z-index:4;
  display:flex!important;align-items:center;justify-content:center;opacity:1!important;visibility:visible!important;
  width:32px!important;height:32px!important;box-sizing:border-box;pointer-events:auto!important;
  background:transparent;border:0;padding:0;margin:0;cursor:pointer;color:var(--sl-ink-2,var(--text2,#61666d))!important;
  border-radius:50%!important;transition:background-color .16s ease-out,color .16s ease-out}
:is([data-btr-grid],#btr-flow-feed) [data-btr-hero] .btr-card-more[data-btr-act]{inset:auto -5px -2px auto!important;color:var(--sl-ink-2,#fff)!important}
:is([data-btr-grid],#btr-flow-feed) .btr-card-more[data-btr-act]>svg{width:26px!important;height:26px!important;display:block;pointer-events:none;fill:currentColor}
:is([data-btr-grid],#btr-flow-feed) .btr-card-more:is(:hover,:focus-visible,[aria-expanded=true]){
  background:color-mix(in srgb,currentColor 11%,transparent)!important}
.btr-card-more:focus-visible{outline:2px solid currentColor;outline-offset:1px}
.btr-menu.btr-floating{box-sizing:border-box;position:fixed;inset:auto;margin:0;z-index:2147483600;
  width:min(268px,calc(100vw - 16px));min-width:0!important;max-height:calc(100dvh - 16px);overflow:auto;overscroll-behavior:contain;
  color:var(--sl-ink,var(--text1,#18191c));background:var(--sl-g-bg,var(--bg1_float,#fff));border:1px solid #8883;border-radius:16px;
  padding:6px;box-shadow:0 12px 36px #0002,0 3px 8px #0001;font:500 14px/1.45 var(--sl-sans,system-ui)}
.btr-menu.btr-floating button{display:flex;align-items:center;justify-content:space-between;width:100%;min-height:36px;
  line-height:1.45;padding:7px 12px;text-align:left;white-space:normal!important;overflow-wrap:anywhere;border:0;border-radius:10px;
  background:transparent;color:inherit;font:inherit;cursor:pointer}
.btr-menu.btr-floating button:is(:hover,:focus-visible){background:var(--sl-state-hover,#8882)}
.btr-menu.btr-floating small,.btr-menu.btr-floating .btr-menu-note{color:var(--sl-ink-2,var(--text2,#61666d));font-size:12px}
.btr-menu.btr-floating .btr-menu-note{padding:6px 10px;white-space:normal;line-height:1.5}

/* ⋮ menu, styled like B 站's own card popover. */
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-menu{position:fixed;z-index:1000;min-width:150px;padding:6px 0;border-radius:8px;background:var(--btr-menu-bg,#fff);border:1px solid var(--btr-line,rgba(0,0,0,.08));box-shadow:0 6px 20px rgba(0,0,0,.12);font-size:14px;color:var(--btr-text,#18191c);transform-origin:100% 0}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-menu button{display:flex;align-items:center;gap:8px;width:100%;padding:8px 14px;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;white-space:nowrap}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-menu button:hover,:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-menu button:focus-visible{background:var(--btr-menu-hover,#f1f2f3);color:var(--btr-feed-accent,#fb7299);outline:none}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-menu-note{padding:6px 14px;font-size:12px;color:var(--btr-muted,#9499a0)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-menu small{margin-left:auto;padding-left:10px;font-size:12px;color:var(--btr-muted,#9499a0)}
/* Hidden-by-you state, B 站-style: the cover blurs under a dark veil with 「已减少此类推荐」 and 撤销. It
   stays until you close it, scroll it away, or ~8 s pass while you are not on it; then the row reflows. */
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone-card{position:relative;min-width:0;display:flex;flex-direction:column;cursor:default;user-select:none}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone-cover{position:relative;overflow:hidden;border-radius:var(--btr-radius,6px);background:var(--btr-placeholder,#f1f2f3);aspect-ratio:16/9;flex:none}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone-bg{position:absolute;inset:-20px;background:center/cover no-repeat;filter:blur(16px) saturate(.8);transform:scale(1.05)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:rgba(0,0,0,.45);color:#fff;font-size:14px;line-height:20px;text-align:center}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone .undo{min-width:76px;padding:4px 16px;border-radius:999px;border:1px solid rgba(255,255,255,.7);background:rgba(255,255,255,.12);color:#fff;font:inherit;font-size:13px;cursor:pointer;transition:background-color .15s ease,border-color .15s ease}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone .undo:hover,:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone .undo:focus-visible{background:rgba(255,255,255,.28);border-color:#fff;outline:none}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone .x{position:absolute;top:6px;right:6px;width:24px;height:24px;display:grid;place-items:center;border:0;border-radius:50%;background:rgba(0,0,0,.25);color:#fff;font:16px/1 sans-serif;cursor:pointer;transition:background-color .15s ease}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone .x:hover,:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone .x:focus-visible{background:rgba(0,0,0,.5);outline:none}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone-info{display:flex;align-items:center;gap:8px;margin-top:10px;font-size:13px;color:var(--btr-muted,#9499a0)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone-info span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone-info button{flex:none;padding:2px 10px;border:0;border-radius:6px;background:var(--btr-menu-hover,#f1f2f3);color:var(--btr-text,#18191c);font:inherit;font-size:12px;cursor:pointer}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone-info button:hover,:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-gone-info button:focus-visible{color:#fb7299;outline:none}
/* Hover preview: Bilibili's own storyboard frames, scrubbed by the pointer. */
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-shot{position:absolute;inset:0;z-index:2;border-radius:inherit;background-repeat:no-repeat;pointer-events:none;opacity:0;transition:opacity .14s ease}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-shot.on{opacity:1}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-shot i{position:absolute;left:0;bottom:0;height:3px;width:100%;background:#fb7299;transform-origin:0 50%;transform:scaleX(0)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-inline{position:absolute;inset:0;z-index:3;border-radius:inherit;overflow:hidden;background:#000;opacity:0;transition:opacity .2s ease}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-inline.on{opacity:1}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-inline video{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-inline-bar{position:absolute;left:0;bottom:0;height:3px;width:100%;background:#fb7299;transform-origin:0 50%;transform:scaleX(0)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-inline-mute{position:absolute;right:8px;bottom:10px;width:30px;height:30px;display:grid;place-items:center;padding:0;border:0;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;cursor:pointer;transition:background-color .15s ease,transform .12s ease}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-inline-mute svg{width:18px;height:18px}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-inline-mute:active{transform:scale(.92)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-inline-mute:not(.muted),:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-inline-mute:hover{background:var(--btr-feed-button,#d2376f)}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-inline-mute:focus-visible{outline:2px solid white;outline-offset:1px}
/* Skeletons reuse B 站's own skeleton classes; the fallback below only applies if they are unstyled. */
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-skel .bili-video-card__skeleton--cover{aspect-ratio:16/9;border-radius:6px;background:var(--graph_bg_regular,rgba(128,128,128,.12))}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-skel .bili-video-card__skeleton--text{height:16px;margin:10px 0 0;border-radius:4px;background:var(--graph_bg_regular,rgba(128,128,128,.12))}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-skel .bili-video-card__skeleton--text.short{width:50%}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-skel .bili-video-card__skeleton--light{height:14px;width:40%;margin:8px 0 0;border-radius:4px;background:var(--graph_bg_thin,rgba(128,128,128,.08))}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-skel{animation:btr-skel 1.4s ease-in-out infinite}
@keyframes btr-skel{0%,100%{opacity:1}50%{opacity:.55}}
#btr-flow-feed .btr-why{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin:6px 0 0;border-inline-start:2px solid var(--btr-feed-accent,#fb7299);padding-inline-start:7px;color:var(--btr-muted,#61666d);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
:is(#btr-flow-feed,#btr-flow-fill,[data-btr-fill]) .btr-flash{position:absolute;left:50%;top:50%;z-index:5;transform:translate(-50%,-50%);padding:6px 12px;border-radius:999px;background:rgba(24,25,28,.86);color:#fff;font-size:12px;white-space:nowrap;pointer-events:none}
@media(prefers-reduced-motion:reduce){#btr-flow-feed *{animation:none!important;transition:none!important}#btr-flow-feed .bili-video-card__cover img{opacity:1}}

/* 换一批 mode (lite): only the cards we add to B 站's grid and their menus are ours; the feed takes no room. Its root is
   #btr-flow-fill, where the cards' menus open. */
#btr-flow-fill{display:block;margin:0}
#btr-flow-fill>:is(.btr-feed-list,.btr-feed-ui,.btr-sentinel){display:none}
/* Spare cards that complete the native grid's last row (after hidden ads): same look as the native cards. */
[data-btr-grid]>.feed-card[data-btr-fill]{display:block!important;height:auto!important;margin-top:0!important;grid-area:auto!important;min-width:0}
[data-btr-grid]>.btr-gone-card[data-btr-fill]{position:relative;min-width:0;display:flex;flex-direction:column;cursor:default;user-select:none;margin-top:0!important}
`;

  /** The URL if it is https on one of these host suffixes (checked on the parsed hostname, not with a prefix regex). */
  function onHost(u, suffixes) {
    try { const x = new URL(String(u).replace(/^\/\//, 'https://').replace(/^http:/, 'https:')); return x.protocol === 'https:' && suffixes.some(h => x.hostname === h || x.hostname.endsWith('.' + h)) ? x.href : null; }
    catch (_) { return null; }
  }
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  const svgNS = 'http://www.w3.org/2000/svg';
  function svg(path, cls, box = '0 0 24 24') {
    const s = document.createElementNS(svgNS, 'svg'); s.setAttribute('viewBox', box); s.setAttribute('width', '24'); s.setAttribute('height', '24'); s.setAttribute('fill', 'currentColor');
    if (cls) s.setAttribute('class', cls);
    const p = document.createElementNS(svgNS, 'path'); p.setAttribute('d', path); s.append(p); return s;
  }
  // Fallback glyphs, used only if the native card's icons cannot be borrowed.
  const GLYPH = {
    play: 'M8 5.5v13l10.5-6.5z', danmaku: 'M4 5h16v11H9l-4 3v-3H4zM7 9h10M7 12h7',
    later: 'M12 3a9 9 0 1 0 9 9h-2a7 7 0 1 1-7-7zm-1 4v6l5 3 1-1.7-4-2.3V7z', up: 'M4 6h16v12H4zM8 10v4m0 0h2m4-4v4h2a2 2 0 0 0 0-4h-2',
    more: 'M12 5.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm0 5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm0 5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z',
    sad: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zm-3 6v2m6-2v2m-6 5c1.5-1.5 4.5-1.5 6 0', undo: 'M8 4 4 8l4 4M4 8h10a6 6 0 0 1 0 12H8'
  };
  /* Our own controls on and over the cards. B 站's page (especially when logged in) listens for clicks
     on whole cards; to make sure a click on 撤销 / a menu item / 稍后再看 never reaches the card link or a
     page listener, the press is claimed at the very top of the capture phase and dispatched here. */
  // A control is either bound to its own function (menu items, 撤销, …) or names a card action
  // (data-btr-act="later" / "more"), which is looked up from the card it sits in: cards hold no closures.
  const BOUND = new WeakMap(), ACTIONS = Object.create(null);
  let guarding = false; // Only while the feed is on the page; elsewhere these listeners return at once.
  function bind(node, fn) { node.dataset.btrAct = ''; BOUND.set(node, fn); }
  const ACT = '.btr-card-more[data-btr-act],.btr-menu [data-btr-act],#btr-flow-feed [data-btr-act],#btr-flow-fill [data-btr-act],[data-btr-fill] [data-btr-act],[data-btr-fill][data-btr-act]';
  const act = (n, e) => { const fn = BOUND.get(n) || ACTIONS[n.dataset.btrAct]; if (fn) fn(e, n); };
  if (!globalThis.__BTR_ACT_GUARD__) {
    globalThis.__BTR_ACT_GUARD__ = true;
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick', 'dblclick']) {
      addEventListener(type, e => {
        const n = guarding ? (e.target?.closest?.(ACT) || (e.target?.shadowRoot && e.composedPath()[0]?.closest?.(ACT))) : null;
        if (!n) return;
        e.stopImmediatePropagation(); e.preventDefault();
        if (type === 'pointerdown' && n.matches('button,[tabindex]')) n.focus({preventScroll: true});
        if (type === 'click' && e.button === 0) act(n, e);
      }, true);
    }
    // Enter / Space on our role=button controls. Real <button>s turn the key into a click themselves.
    addEventListener('keydown', e => {
      if (!guarding || (e.key !== 'Enter' && e.key !== ' ')) return;
      const target = e.composedPath()[0], n = target?.closest?.(ACT);
      if (!n || n !== target || n.matches('button')) return;
      e.stopImmediatePropagation(); e.preventDefault(); act(n, null);
    }, true);
  }
  const csrf = () => (document.cookie.match(/(?:^|;\s*)bili_jct=([^;]+)/) || [])[1] || '';

  function create(host) {
    let box = null, shadow = null, list = null, foot = null, sentinel = null;
    let current = null, nearIO = null, farIO = null, undoIO = null, older = null;
    // One record per batch below the native grid, oldest first: {n, sec, grid, size, note, tip, parked, cards}.
    // Rendered: `grid` holds the cards. Parked: `sec` is an empty box of the same height and `cards` holds the data.
    let records = [], dropped = 0, feedInflight = 0;
    const offs = []; // Page-level listeners, added when the feed mounts and removed when it stops.
    const listen = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); offs.push(() => target.removeEventListener(type, fn, opts)); };
    let batches = 0, idx = 1, loading = false, paused = false, fails = 0, timer = 0, keys = null, keyJob = null, buffer = [], blockedSince = 0;
    // A theme feed (ai-feed.js) replaces B 站's recommendations after its first playable batch is ready.
    let source = null;
    const base = () => (source ? 0 : 1); // The native grid is batch 1, except under a theme feed, which hides it.
    const isLite = () => !source && !!host.lite?.(); // 换一批 mode: no batches of our own, only top-ups of B 站's grid.
    // Fit the feed to the columns used by the active layout.
    const cols = () => {
      const n = Number(host.columns()?.count), count = n >= 1 && n <= 10 ? Math.floor(n) : 5;
      // The active topic hides the native toolbar. Its cached column count
      // can belong to the previous window width. Slate's actual grid is CSS.
      if (slateHome() && globalThis.__BTR_SLATE_HOME__?.columns) return globalThis.__BTR_SLATE_HOME__.columns();
      return source && box?.clientWidth ? Math.max(1, Math.min(count, Math.floor((box.clientWidth + 20) / 194))) : count;
    };
    // A 场记 topic can lead with a 2×2 card (slate-home.js), which takes three more cells: ask for
    // three fewer cards so the batch still ends on a full row. A batch too small to hold a lead stays whole rows.
    const slateLead = () => { const h = document.documentElement, v = ` ${h.getAttribute('data-btr-slate') || ''} `;
      return !!source && v.includes(' home ') && v.includes(' hero ') && h.hasAttribute('data-btr-home-clean') && !h.hasAttribute('data-btr-home-fallback'); };
    const target = size => { const c = cols(), rows = Math.max(c, Math.round(size / c) * c); return slateLead() && rows - 3 >= 2 * c ? rows - 3 : rows; };
    // Keep a recent ID window much larger than all retained sections, even on long-lived tabs.
    class RecentIds extends Set {
      add(id) {
        super.add(id);
        if (this.size > 8192) this.delete(this.values().next().value);
        return this;
      }
    }
    const seen = new RecentIds();
    // What the recommendations have shown on this page (B 站's first screen and our batches). seen belongs to one feed
    // and is emptied by stop(); this outlives it, so neither a found feed nor the recommendations after it repeat them.
    const pageSeen = new RecentIds();
    // 换一批 mode: every video this page has put in B 站's grid, B 站's cards and ours, in any batch. A spare card in it
    // never goes up: B 站 showing it now, or having shown it a batch ago, both make it a repeat.
    const onPage = new RecentIds();
    const bvOf = u => (String(u || '').match(/BV[0-9A-Za-z]{10}/) || [])[0] || '';
    /** B 站's own cards in grid g (ours left out). They are noted as shown, and spare cards they make repeats are dropped. */
    function natives(g) {
      const live = new Set();
      for (const a of g?.querySelectorAll('a[href*="/video/BV"]') || []) if (!a.closest('[data-btr-fill]')) { const b = bvOf(a.href); if (b) live.add(b); }
      for (const b of live) { onPage.add(b); seen.add(b); }
      if (live.size && buffer.some(c => onPage.has(c.bvid))) buffer = buffer.filter(c => !onPage.has(c.bvid));
      return live;
    }
    /** Cards from the feed API, deduplicated against `seen`, their durations printed as B 站 prints them. */
    const fresh = items => feed.cards(items, seen).map(c => { c.duration = clock(c.duration); return c; });
    /* ---------- adaptive request control (see adaptive-core.js), persisted across page loads ---------- */
    let ctl = adaptive.create(null, {maxLanes: 3, maxBatch: 3}), saveT = 0, cooldownT = 0, tickT = 0;
    // Saved state (the controller, 不感兴趣) is read once, when the feed first mounts — never on other pages.
    let stateReady = null;
    const loadState = () => stateReady || (stateReady = chrome.storage.local.get([ADAPT_KEY, DISLIKE_KEY]).then(d => {
      ctl = adaptive.create(d?.[ADAPT_KEY], {maxLanes: 3, maxBatch: 3});
      if (Array.isArray(d?.[DISLIKE_KEY])) for (const x of d[DISLIKE_KEY]) if (typeof x === 'string') dislikes.add(x);
      if (dislikes.size) { host.recheck?.(); refilter().catch(() => {}); }
    }).catch(() => {}));
    const saveAdapt = () => { clearTimeout(saveT); saveT = setTimeout(() => chrome.storage.local.set({[ADAPT_KEY]: ctl.snapshot()}).catch(() => {}), 300); };

    function wbiKeys(force) {
      if (keyJob) return keyJob;
      if (keys && !force) return keys;
      keyJob = readKeys(force).finally(() => { keyJob = null; });
      return keyJob;
    }
    async function readKeys(force) {
      try {
        const {flowWbiKeys: c} = await chrome.storage.local.get('flowWbiKeys');
        if (!force && c && Date.now() - c.at < KEY_TTL && /^[0-9a-f]{32}$/.test(c.img) && /^[0-9a-f]{32}$/.test(c.sub)) return (keys = {img: c.img, sub: c.sub});
      } catch (_) {}
      const k = feed.keysFromNav(await getJSON(feed.NAV));
      if (!k) { const e = new Error('WBI 密钥没取到'); e.kind = 'transient'; throw e; }
      keys = k;
      chrome.storage.local.set({flowWbiKeys: {...k, at: Date.now()}}).catch(() => {});
      return k;
    }

    const pendingFeed = new Set();
    async function getJSON(url, ms = TIMEOUT_MS, current) {
      // A prerendered homepage (the address bar's guess) asks B 站 for nothing until it is shown (C3).
      if (document.prerendering) await new Promise(r => life ? life.whenActive(r) : document.addEventListener('prerenderingchange', r, {once: true}));
      if (current && !current()) throw Object.assign(new Error('feed closed'), {kind: 'fatal'});
      const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ms);
      if (current) pendingFeed.add(ctrl);
      try {
        const r = await fetch(url, {credentials: 'include', signal: ctrl.signal});
        if (!r.ok) {
          const e = new Error(`HTTP ${r.status}`); e.status = r.status; e.code = r.status; e.kind = adaptive.classify(e);
          e.wait = adaptive.retryAfter(r.headers.get('retry-after')); throw e;
        }
        try { return await r.json(); } catch (_) { const e = new Error('B 站返回的不是 JSON'); e.kind = 'transient'; throw e; }
      } catch (e) {
        if (e.name === 'AbortError') { const x = new Error('请求超时'); x.kind = 'transient'; x.code = 'timeout'; throw x; }
        if (!e.kind) { e.kind = 'transient'; e.code = e.code || 'network'; }
        throw e;
      } finally { clearTimeout(t); pendingFeed.delete(ctrl); }
    }

    // One request asks for exactly what B 站's own homepage asks for (12 cards); bigger batches are
    // several such requests merged, never a larger page size the server would reject.
    function request(n, current, parallel, enough) {
      return adaptive.withRetry(ctl, attempt => {
        if (!current()) throw Object.assign(new Error('feed closed'), {kind: 'fatal'});
        // Keep the full retry policy on a slow connection. Once another lane has filled rows,
        // a stalled request should not delay the next scroll by three timeouts.
        if (attempt && enough?.()) return [];
        return requestOnce(n, url => getJSON(url, parallel ? 5000 : TIMEOUT_MS, current));
      });
    }
    async function requestOnce(n, get) {
      const params = feed.rcmdParams(n, PAGE, innerWidth, innerHeight);
      let json = await get(`${feed.RCMD}?${feed.signWbi(params, await wbiKeys(false))}`);
      if (feed.classify(json) === 'error') {
        json = await get(`${feed.RCMD}?${feed.signWbi(params, await wbiKeys(true))}`);
        if (feed.classify(json) === 'error') json = await get(`${feed.RCMD_LEGACY}?fresh_type=3&version=1&ps=${PAGE}&fresh_idx=${n}&fresh_idx_1h=${n}`);
      }
      const kind = feed.classify(json);
      if (kind !== 'ok') { const e = new Error(String(json?.message || kind)); e.code = json?.code; e.kind = kind === 'risk' ? 'risk' : 'transient'; throw e; }
      const items = json.data?.item || json.data?.items || [];
      // An empty page with code 0 is how B 站 sometimes answers a throttled client: retry it like a hiccup.
      if (!Array.isArray(items) || !items.length) { const e = new Error('B 站返回了空列表'); e.code = 'empty'; e.kind = 'transient'; throw e; }
      return items;
    }

    function nativeSeen() {
      for (const a of host.nativeLinks()) { const m = String(a).match(/BV[0-9A-Za-z]{10}/); if (m) seen.add(m[0]); }
    }

    // Stop scheduling new requests as soon as any lane encounters a rate-limit response.
    async function pool(count, lanes, current, receive, enough, gap) {
      const ids = Array.from({length: count}, () => idx++), out = new Array(count);
      let next = 0;
      // Stagger outgoing requests, not the end of a round. A fast first lane
      // can exhaust the queue before its siblings have started.
      const pendingStarts = new Set();
      const wake = () => { for (const resume of pendingStarts) resume(); };
      const worker = async (w) => {
        if (w && next < count) await new Promise(resolve => {
          const resume = () => { clearTimeout(id); pendingStarts.delete(resume); resolve(); };
          const id = setTimeout(resume, w * STAGGER_MS);
          pendingStarts.add(resume);
        });
        while (next < count && current() && ctl.state() !== 'open') {
          const i = next++;
          if (next === count) wake();
          feedInflight++;
          try {
            const items = await request(ids[i], current, receive && lanes > 1, enough);
            if (!items.length) continue;
            out[i] = {ok: true, items};
          }
          catch (e) {
            out[i] = {ok: false, error: e};
            if (e.kind === 'risk' && (ctl.state() !== 'open' || e.wait > ctl.remaining())) {
              ctl.failure('risk', Date.now(), e.wait); saveAdapt();
            }
          }
          finally { feedInflight--; previewGate.kick(); }
          // A slower lane (or its retries) cannot hold back usable rows.
          if (receive && out[i].ok && current()) await receive(out[i].items);
        }
      };
      // If a sibling is still on the wire after a full gap and the viewer
      // has caught up, let a free lane fetch ONE successor. No extra request
      // when the page is already full, paused, hidden, filtering or cooling.
      let followup, check;
      if (gap && lanes > 1 && count >= lanes) {
        const catchUp = () => {
          if (!current() || paused || ctl.state() !== 'closed' || needsFacts()) return;
          if (next === count && feedInflight > 0 && feedInflight < lanes && enough() &&
              !document.hidden && !host.hidden() && isNear()) {
            ids.push(idx++); count++;
            followup = worker(0);
          } else check = setTimeout(catchUp, gap);
        };
        check = setTimeout(catchUp, gap + STAGGER_MS);
      }
      try {
        await Promise.all(Array.from({length: Math.min(lanes, count)}, (_, w) => worker(w)));
        if (followup) await followup;
      } finally { clearTimeout(check); wake(); }
      return out.filter(Boolean);
    }

    // A placeholder waiting for enough cards to complete its rows must not push the trigger out of reach.
    // IntersectionObserver rounds its margin to whole CSS pixels and includes
    // the boundary itself. If our predicate rejects that very entry, there is
    // no second notification on the way to the bottom (e.g. 2327.97 at 931px).
    const bottomMargin = height => Math.ceil(height * 1.5);
    const loadBoundary = () => innerHeight + bottomMargin(innerHeight) + 1;
    const isNear = () => !!sentinel?.isConnected && (skel || sentinel).getBoundingClientRect().top <= loadBoundary();
    /* One batch ready below the reader: a round also runs when no batch starts below the viewport, so the next one is
       in place (built, content-visibility-skipped) before the reader reaches the end, without fetching further ahead
       than that: a visit that never scrolls asks for the one batch it always did (plan: one infinite batch ahead). */
    const AHEAD = 1;
    const ahead = () => { let n = 0; for (let k = records.length - 1; k >= 0 && n < AHEAD; k--) { if (isVoid(records[k])) continue; if (records[k].sec.getBoundingClientRect().top > innerHeight) n++; else break; } return n; };
    const wantMore = () => isNear() || ahead() < AHEAD;
    let idleT = 0;
    /** After an append: the next batch is asked for when the page is idle, not when the reader gets there. */
    function soon() {
      if (idleT || isLite() || source) return;
      const run = () => { idleT = 0; round(); };
      idleT = typeof requestIdleCallback === 'function' ? requestIdleCallback(run, {timeout: 1000}) : setTimeout(run, 200);
    }

    /* ---------- the last row of every grid ----------
       Hidden ads, block lists, another window width can leave a grid's last row short. Spare cards complete it. How
       many is always worked out from the other cards, never from spares already added, so doing it again changes
       nothing. In our batches a spare becomes one of the batch; in B 站's grid it stays ours, at the end, and goes when
       the row no longer needs it. Under 场记 slate-home.js counts the cells (the 2×2 lead takes four); in the classic
       look they are read from the layout. */
    const nativeGrid = () => { const g = document.querySelector('[data-btr-grid]'); return g && !g.closest('[data-btr-flow-owned]') ? g : null; };
    function markFill(n, data) { n.setAttribute('data-btr-fill', ''); n.dataset.btrFlowOwned = ''; n.__btrCard = data; }
    function lastRow(g) {
      const row = [];
      let last = -Infinity;
      for (let n = g.lastElementChild; n; n = n.previousElementSibling) {
        // A loader, a toolbar or an absolute anchor never occupies a grid cell.
        const s = getComputedStyle(n);
        if (s.display === 'none' || s.position === 'absolute' || s.position === 'fixed' || n.matches('.load-more-anchor')) continue;
        const y = Math.round(n.getBoundingClientRect().top - (parseFloat(s.marginTop) || 0));
        if (y >= last + 6) row.length = 0;
        if (y > last - 6) row.push(n);
        last = Math.max(y, last);
      }
      return row.length ? row.reverse() : null;
    }
    /** A batch the rules have emptied takes no room until cards come for it again. */
    const isVoid = r => !!r.grid && !r.grid.firstElementChild;
    const isSpare = n => n.matches('.feed-card[data-btr-fill]:not([data-btr-own-card])');
    /** Spares to add to a grid's last row; below zero (the native grid only), to take back. */
    function rowGap(g) {
      // Every child in a stream grid occupies one cell, including undo.
      if (g.hasAttribute('data-btr-stream')) {
        const c = cols();
        return (c - g.childElementCount % c) % c;
      }
      const counted = slateHome() ? globalThis.__BTR_SLATE_HOME__?.tail?.(g) : null;
      if (counted) return counted.want - counted.have;
      if (!g.hasAttribute('data-btr-grid')) { const c = cols(); return (c - g.childElementCount % c) % c; }
      // B 站's own columns, as they are drawn now: the count we keep is a moment old while the window is being dragged.
      const tracks = getComputedStyle(g).gridTemplateColumns, c = tracks === 'none' ? cols() : tracks.split(' ').length, row = lastRow(g);
      // A row made only of our spares (the native grid shrank or columns changed) goes.
      return !row ? 0 : row.every(isSpare) ? -row.length : c - row.length;
    }
    /** B 站's grid and our drawn batches, top to bottom. A found (AI) feed shows what was found, as it is. */
    const rowGrids = () => source || isLite() || !box || !host.enabled() || host.hidden() ? []
      : [nativeGrid(), ...records.map(r => r.parked ? null : r.grid)].filter(g => g?.firstElementChild);
    const holes = () => rowGrids().reduce((n, g) => n + Math.max(0, rowGap(g)), 0);
    let asked = 0, askT = 0; // Rounds asked for a short row alone, since every row was full or the rules changed.
    function toBuffer(nodes) {
      for (const n of nodes.reverse()) {
        if (n.__btrCard && !hidden(n.__btrCard)) buffer.unshift(n.__btrCard);
        if (openMenu && n.contains(openMenu.more)) closeMenu();
        dropHover(n); revealer?.unobserve(n); n.remove();
      }
    }
    /** No spares, and asking brought none: the end of the last batch, still below the window, completes the rows above. */
    function borrow(g, need) {
      const last = rowGrids().at(-1), end = [...last.children].filter(n => n.__btrCard).slice(-need);
      if (last === g || last.hasAttribute('data-btr-grid') || end.length < need || end[0].getBoundingClientRect().top < innerHeight) return false;
      toBuffer(end); return true;
    }
    function fillRows() {
      let short = false;
      for (const r of records) r.sec.classList.toggle('btr-void', isVoid(r));
      for (const g of rowGrids()) {
        let need = rowGap(g);
        if (need < 0) {
          const c = cols(), extra = [...g.children].filter(n => n.matches('[data-btr-fill]:not([data-btr-own-card])')).slice(need);
          // One the reader is on, or that still offers its 撤销, stays: then its row is made full.
          if (extra.every(n => isSpare(n) && !n.matches(':focus-within'))) toBuffer(extra); else need = (need % c + c) % c;
        }
        if (need <= 0) continue;
        const spares = () => buffer.filter(c => !hidden(c));
        let spare = spares();
        // Only ever complete the row; never leave a different short row.
        if (spare.length < need) { short = true; if (asked < 3 && !paused || !borrow(g, need)) continue; spare = spares(); }
        for (const data of spare.slice(0, need)) {
          buffer.splice(buffer.indexOf(data), 1);
          const n = card(data); n.setAttribute('role', 'listitem');
          if (g.hasAttribute('data-btr-grid')) markFill(n, data);
          g.append(n);
        }
      }
      if (!short) { asked = 0; return; }
      // With batches loaded ahead the next round may be a while off: ask now. Strict rules can empty a whole round, so
      // up to three times, not on every look.
      if (asked < 3 && !askT && !loading && !paused && !document.hidden) askT = setTimeout(() => { askT = 0; asked++; round(true, true); }, 0);
    }

    /** `forRow`: asked for by a short row, not by the reader coming to the end. */
    async function round(force = false, forRow = false) {
      if (loading || paused || isLite() || document.hidden || !box?.isConnected || !host.enabled() || host.hidden()) return;
      clearTimeout(timer);
      if (!force && !(source ? isNear() : wantMore())) {
        // The reader went elsewhere between two short answers: nothing is under way any more, and nothing says so.
        if (foot.dataset.kind === 'loading') { status('idle'); skeleton(false); }
        return;
      }
      if (!source && !forRow && buffer.length >= cols()) {
        // Paint the reserved row before waiting on the next request.
        fillRows();
        const n = buffer.length - buffer.length % cols();
        if (n) deliver(buffer.splice(0, n));
      }
      const mounted = box;
      const current = () => box === mounted && box.isConnected && host.enabled();
      loading = true;
      try { await loadRound(current, forRow); }
      catch (error) {
        if (current()) { paused = true; status(source ? 'source-error' : 'stalled', error); }
      }
      finally {
        if (box === mounted) {
          loading = false;
          if (foot.dataset.kind !== 'loading') { skeleton(false); }
        }
      }
    }

    async function loadRound(current, forRow) {
      await loadState();
      if (!current()) return;
      if (source) return sourceRound(current);
      const s = host.settings(), size = s.homeInfiniteSize;
      const need = Math.max(1, Math.ceil(Math.max(0, size + holes() - buffer.length) / PAGE));
      const plan = ctl.plan(s.homeInfiniteThreads, need);
      if (!plan.allowed) { cooling(plan.wait); return; }
      status('loading'); skeleton(true);
      const lanes = plan.lanes, count = plan.probe ? 1 : Math.max(1, Math.min(plan.requests, Math.max(need, lanes)));
      nativeSeen();
      let usable = 0, added = 0;
      function accept(got) {
        if (!current()) return;
        for (const c of got) { if (hidden(c)) blockedSince++; else { buffer.push(c); usable++; } }
        buffer = buffer.filter(c => !hidden(c));
        fillRows();
        // Keep at most one full row off-DOM for instant repairs. Never
        // hold back the first row or a row the viewer can already see.
        const c = cols(), available = buffer.length - buffer.length % c;
        const reserve = available >= 2 * c && records.length && (skel || sentinel).getBoundingClientRect().top > innerHeight * 1.15 ? c : 0;
        if (available) { deliver(buffer.splice(0, available - reserve)); added++; }
      }
      const results = await pool(count, lanes, current, async items => {
        const got = fresh(items);
        if (!got.length || !needsFacts()) return accept(got);
        // Check independent rows through the same rate-limited lookup queue. A single slow tag
        // must not block all the other rows, or expose any card before its filters have run.
        const rows = [], width = cols();
        for (let i = 0; i < got.length; i += width) {
          const group = got.slice(i, i + width);
          rows.push(enrich(group).then(() => accept(group)));
        }
        await Promise.all(rows);
      }, () => added > 0, forRow || plan.probe ? 0 : plan.gap);
      if (!current()) return;
      for (const r of results) {
        if (ctl.state() === 'open') break;
        if (r.ok) ctl.success(); else ctl.failure(r.error?.kind || 'transient', Date.now(), r.error?.wait);
      }
      saveAdapt();
      if (!current()) return;
      let risk = null, error = null;
      for (const r of results) {
        if (r.ok) continue;
        if (r.error?.kind === 'risk') risk = r.error;
        else error = r.error;
      }
      if (ctl.state() === 'open') { lastError = risk || error; cooling(ctl.remaining(), risk ? 'risk' : 'error'); return; }
      fails = usable ? 0 : forRow ? fails : fails + 1;
      if (fails >= 3) {
        if (buffer.length) deliver(buffer.splice(0));
        paused = true; status('stalled', error); fillRows(); return;
      }
      // Keep the placeholder if a short response has not filled a single row yet.
      if (added || !wantMore()) status('idle');
      timer = setTimeout(() => { fillRows(); round(); }, added || !usable ? ctl.plan().gap || 700 : 120);
    }

    async function sourceCards(cards) {
      if (cards.length && needsFacts()) await enrich(cards);
      const visible = cards.filter(c => !dislikes.has(c.bvid) && !hidden(c));
      return {cards: visible, blocked: cards.length - visible.length};
    }

    async function prepareSource(src) {
      await loadState();
      const want = target(host.settings().homeInfiniteSize);
      let blocked = 0;
      for (let attempt = 0; attempt < 3; attempt++) {
        src.signal.throwIfAborted();
        const r = await src.next(want);
        // Nothing already on this page (B 站's first screen, our batches) comes back as a found video.
        // Nothing the recommendations already showed comes back as a found video. A new topic or new filters may show
        // the current found feed's videos again: that feed is being replaced, not continued.
        nativeSeen();
        const result = await sourceCards(r.cards.filter(c => !pageSeen.has(c.bvid) && (source || !seen.has(c.bvid))));
        src.signal.throwIfAborted();
        blocked += result.blocked;
        if (result.cards.length || r.done) return {...result, blocked, done: r.done};
      }
      return {cards: [], blocked, done: true};
    }

    async function sourceRound(current) {
      const src = source, want = target(host.settings().homeInfiniteSize);
      status('loading'); skeleton(true);
      let r;
      try {
        const result = await src.next(want);
        if (!current()) return;
        const got = result.cards.filter(c => !seen.has(c.bvid));
        r = {...await sourceCards(got), done: result.done};
      } catch (error) { r = {cards: [], blocked: 0, error}; }
      if (!current()) return;
      blockedSince += r.blocked;
      for (const c of r.cards) seen.add(c.bvid);
      append(r.cards);
      fails = r.cards.length ? 0 : fails + 1;
      if (r.done || r.error || fails >= 3) {
        paused = true;
        status(r.error ? 'source-error' : 'end', r.error);
        return;
      }
      if (r.cards.length) status('idle');
      timer = setTimeout(round, r.cards.length ? 400 : 150);
    }
    function setSource(src, first) {
      if ((src || null) === source) return;
      if (source) { source.onStage = null; source.stop(); }
      // Leaving the recommendations: what they showed stays shown. A found feed starts from that memory (a new topic or
      // a rerun of a saved one may bring back the previous found feed's videos: that feed is replaced, not continued).
      const shownBefore = [...seen];
      if (!source && src) for (const b of shownBefore) pageSeen.add(b);
      stop();
      for (const b of pageSeen) seen.add(b);
      source = src || null;
      if (source) source.onStage = () => { if (loading && source === src) status('loading'); };
      document.documentElement.toggleAttribute('data-btr-ai-feed', !!source);
      sync();
      if (!source || !box || !first) return;
      blockedSince = first.blocked;
      const fresh = first.cards.filter(c => !seen.has(c.bvid) && seen.add(c.bvid));
      append(fresh);
      paused = !!first.done;
      status(paused ? 'end' : 'idle');
    }
    function kick(more = false) {
      if (!source || loading) return;
      if (more) source.more();
      fails = 0;
      paused = false;
      round(true);
    }

    let lastError = null, toast = null, toastIO = null;
    /* Circuit open: no requests until the cooldown ends; a live countdown in the footer plus a toast in our
       style, both with 重试 (one probe request). When the cooldown is over, loading resumes by itself. */
    function cooling(ms, why) {
      clearTimeout(cooldownT); clearInterval(tickT);
      const kind = why || (lastError?.kind === 'risk' ? 'risk' : 'error');
      const until = Date.now() + ms;
      const left = () => Math.max(0, Math.ceil((until - Date.now()) / 1000));
      status(kind, lastError, left());
      // Keep the same buttons, focus, and expanded technical details for the entire cooldown.
      tickT = setInterval(() => {
        const wait = foot?.querySelector('.wait');
        if (!wait) { clearInterval(tickT); return; }
        const next = waiting(left());
        if (wait.textContent === next) return;
        wait.textContent = next;
        if (!document.hidden && !still()) wait.animate?.([{transform: 'translateY(-2px)', opacity: .7}, {transform: 'none', opacity: 1}], {duration: 190, easing: EASE});
      }, 1000);
      cooldownT = setTimeout(() => { clearInterval(tickT); hideToast(); status('idle'); round(); }, ms + 50);
      showToast(kind, Math.ceil(ms / 1000));
    }
    function showToast(kind, secs) {
      if (!ui?.toast) return;
      hideToast();
      const show = () => { toast = ui.toast({kind: kind === 'risk' ? 'warn' : 'error', key: 'btr-feed',
        title: kind === 'risk' ? '刷得有点快，B 站让我们歇一会儿' : '推荐暂时没加载出来',
        text: `已自动放慢加载速度，${secs > 60 ? Math.round(secs / 60) + ' 分钟' : secs + ' 秒'}后自动继续。`,
        actions: [{label: '现在重试', primary: true, fn: retry}], timeout: 8000}); };
      // A reader already looking at the footer needs only one recovery prompt. If it comes into
      // view while the toast is up, dismiss the duplicate and leave the persistent actions in place.
      if (!slateHome() || !foot) { show(); return; }
      toastIO = new IntersectionObserver((entries, observer) => {
        if (observer !== toastIO) return;
        if (entries.some(e => e.isIntersecting)) hideToast();
        else if (!toast) show();
      }, {rootMargin: '0px 0px -64px'});
      toastIO.observe(foot);
    }
    function hideToast() { toastIO?.disconnect(); toastIO = null; toast?.close?.(); toast = null; }
    function retry() { clearTimeout(cooldownT); clearInterval(tickT); hideToast(); paused = false; fails = 0; ctl.force(); saveAdapt(); round(true); }
    function waiting(secs) {
      if (secs <= 0) return '马上自动继续';
      return (secs >= 60 ? `${Math.floor(secs / 60)} 分 ${String(secs % 60).padStart(2, '0')}` : String(secs)) + ' 秒后自动继续';
    }
    function status(kind, err, secs) {
      if (!foot) return;
      if (kind === 'loading' && foot.dataset.kind === kind) {
        const stage = source?.stage?.();
        if (stage) {
          foot.lastElementChild.textContent = stage;
          const info = skel?.querySelector('.btr-take-info');
          if (info) info.textContent = stage;
        }
        return;
      }
      foot.replaceChildren();
      foot.dataset.kind = kind || 'idle'; // 场记 shows the footer only for an error or the end (see CSS)
      const exitBtn = () => { const b = el('button', null, '回到推荐'); b.type = 'button'; b.onclick = () => source?.exit?.(); return b; };
      if (kind === 'loading') {
        const dots = el('span', 'dots'); dots.append(el('i'), el('i'), el('i'));
        foot.append(dots, el('span', null, source ? source.stage?.() || `正在找「${source.label}」…` : '正在加载推荐…'));
      } else if (kind === 'end' || kind === 'source-error') {
        const msg = el('div', 'msg');
        if (kind === 'end') msg.append(el('b', null, batches ? `「${source?.label || ''}」先找到这么多` : `没找到合适的「${source?.label || ''}」视频`), el('span', null, '可以让 AI 换一批搜索词接着找，或者换个说法。'));
        else msg.append(el('b', null, err?.message || '没找到视频'), el('span', null, '可以重试，或者回到平常的推荐。'));
        foot.append(msg);
        const more = el('button', 'primary', kind === 'end' ? '换一批接着找' : '重试'); more.type = 'button';
        more.onclick = () => kick(kind === 'end');
        foot.append(more, exitBtn());
      } else if (kind === 'stalled') {
        const msg = el('div', 'msg');
        msg.append(el('b', null, '暂时没有新的推荐'), el('span', null, err ? 'B 站的推荐请求失败，已保留当前内容。' : '最近几次返回的是重复视频，或被你的屏蔽规则过滤了。'));
        const again = el('button', 'primary', '重新加载'); again.type = 'button'; again.onclick = retry;
        foot.append(msg, again);
      } else if (kind === 'risk' || kind === 'error') {
        // Plain words first; B 站's raw answer is one click away for bug reports.
        const msg = el('div', 'msg'), b = el('b', null, kind === 'risk' ? '刷得有点快，B 站让我们先歇一会儿' : '暂时没取到新的推荐');
        const wait = el('span', 'wait', waiting(secs)); wait.setAttribute('aria-live', 'off');
        msg.append(b, document.createTextNode(kind === 'risk' ? '已放慢加载速度，' : '已保留当前内容，'), wait, document.createTextNode('。'));
        foot.append(msg);
        const again = el('button', null, '重试'); again.type = 'button'; again.onclick = retry;
        const threads = host.settings().homeInfiniteThreads;
        if (kind === 'risk' && threads > 1) {
          const calm = el('button', 'primary', '切到「稳」再试'); calm.type = 'button';
          calm.onclick = async () => { try { await chrome.storage.sync.set({homeInfiniteThreads: 1}); } catch (_) {} retry(); };
          foot.append(calm);
        }
        foot.append(again);
        if (err) {
          const d = el('details'), sum = el('summary', null, '技术详情');
          d.append(sum, el('code', null, `B 站返回 ${err.code ?? ''} ${String(err.message || '').slice(0, 80)}`.trim()));
          foot.append(d);
        }
      } else {
        const next = el('button', null, '加载更多'); next.type = 'button'; next.onclick = () => round(true);
        if (source) foot.append(el('span', null, `「${source.label}」已加载 ${batches} 批`), next, exitBtn());
        else foot.append(el('span', null, '下滑时自动加载'), next);
      }
    }

    /* ---------- native look: borrow B 站's markup details from a real card ---------- */
    let hints = null, fallback = null;
    function nativeHints() {
      if (hints || fallback) return hints || fallback;
      const native = [...document.querySelectorAll('.feed-card')].find(n => !n.closest('#btr-flow-feed,[data-btr-fill]') && n.querySelector('.bili-video-card__image--link[href*="/video/"]'));
      const pick = sel => { const n = native?.querySelector(sel); return n ? n.cloneNode(true) : null; };
      const attrs = el => el ? [...el.attributes].filter(a => a.name.startsWith('data-v-')).map(a => a.name) : [];
      const stats = native ? [...native.querySelectorAll('.bili-video-card__stats--item svg')].map(n => n.cloneNode(true)) : [];
      const h = {
        feedAttrs: attrs(native), innerAttrs: attrs(native?.querySelector('.bili-feed-card')),
        play: stats[0] || null, danmaku: stats[1] || null, later: pick('.bili-watch-later svg'), up: pick('.bili-video-card__info--owner svg'),
        more: pick('.bili-video-card__info--no-interest svg'), sad: pick('.bili-video-card__no-interest--left svg'), undo: pick('.revert-btn svg'),
        radio: native?.querySelector('.bili-video-card')?.style.getPropertyValue('--cover-radio') || '56.25%'
      };
      if (native) hints = h;
      // A pre-hydration restore can build dozens of cards in one turn. Share its fallback prototype,
      // then check for B 站's own markup again as soon as the page can have changed.
      else { fallback = h; queueMicrotask(() => { fallback = null; }); }
      return h;
    }
    const icon = (h, name, cls, box) => { const n = h[name] ? h[name].cloneNode(true) : svg(GLYPH[name], cls, box); if (cls) n.setAttribute('class', cls); return n; };

    // Covers fade in when they load (see onImage); a batch rendered again shows them at once. `eager` ('low' or
    // 'high') is for cards built before they are shown (a warm 换一批 screen, a top-up): they load now, at that priority,
    // and need no fade. The <img> joins its <picture> before it gets a src, so even a detached card picks its <source>
    // first and fetches one file, not the fallback and then the AVIF.
    function picture(c, title, instant, eager) {
      const pic = el('picture', 'v-img bili-video-card__cover');
      const img = el('img'); img.alt = title; img.decoding = 'async';
      img.loading = eager ? 'eager' : 'lazy';
      if (eager) img.fetchPriority = eager;
      if (instant || eager) img.className = 'btr-loaded';
      if (c.coverBase) {
        for (const [ext, type] of [['avif', 'image/avif'], ['webp', 'image/webp']]) {
          const src = el('source'); src.type = type; src.srcset = `${c.coverBase}@672w_378h_1c_!web-home-common-cover.${ext}`; pic.append(src);
        }
      }
      pic.append(img);
      if (c.coverBase) img.src = `${c.coverBase}@672w_378h_1c_!web-home-common-cover`;
      else if (c.cover) img.src = c.cover;
      return pic;
    }

    // Same DOM and classes as B 站's current homepage card (.feed-card > .bili-feed-card > .bili-video-card).
    // No listeners are attached here: see ACTIONS (稍后再看, ⋮), onImage and the hover preview.
    // The fixed part of a card (wrappers, B 站's Vue scope attributes, borrowed icons, 稍后再看, ⋮) is built once per
    // reading of B 站's markup and cloned; only the video's own text, links and cover are filled in per card.
    const protos = new WeakMap();
    function proto(h) {
      let t = protos.get(h);
      if (t) return t;
      const outer = el('div', 'feed-card'); for (const a of h.feedAttrs) outer.setAttribute(a, '');
      const inner = el('div', 'bili-feed-card'); for (const a of h.innerAttrs) inner.setAttribute(a, '');
      const v = el('div', 'bili-video-card is-rcmd'); v.style.setProperty('--cover-radio', h.radio);
      const wrap = el('div', 'bili-video-card__wrap');
      const link = el('a', 'bili-video-card__image--link'); link.target = '_blank'; link.rel = 'noopener';
      const image = el('div', 'bili-video-card__image'), iwrap = el('div', 'bili-video-card__image--wrap');
      const lw = el('div', 'bili-watch-later--wrap'), later = el('div', 'bili-watch-later bili-watch-later--pip');
      later.setAttribute('role', 'button'); later.tabIndex = 0; later.setAttribute('aria-label', '添加至稍后再看');
      later.append(icon(h, 'later', 'bili-watch-later__icon', '0 0 20 20'), el('span', 'bili-watch-later__tip--lab', '添加至稍后再看')); lw.append(later);
      later.dataset.btrAct = 'later';
      iwrap.append(lw, el('picture'), el('div', 'v-inline-player'));
      const mask = el('div', 'bili-video-card__mask'), stats = el('div', 'bili-video-card__stats'), left = el('div', 'bili-video-card__stats--left');
      for (const name of ['play', 'danmaku']) {
        const item = el('span', 'bili-video-card__stats--item'); item.append(icon(h, name, 'bili-video-card__stats--icon'), el('span', 'bili-video-card__stats--text')); left.append(item);
      }
      stats.append(left, el('span', 'bili-video-card__stats__duration')); mask.append(stats);
      image.append(iwrap, mask); link.append(image);
      const info = el('div', 'bili-video-card__info'), right = el('div', 'bili-video-card__info--right');
      const more = el('div', 'bili-video-card__info--no-interest'); more.setAttribute('role', 'button'); more.tabIndex = 0; more.title = '更多操作';
      more.setAttribute('aria-label', '更多操作'); more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-expanded', 'false');
      more.dataset.btrAct = 'more'; more.classList.add('btr-card-more'); more.append(svg(GLYPH.more));
      const tit = el('h3', 'bili-video-card__info--tit'), ta = el('a'); ta.target = '_blank'; ta.rel = 'noopener'; tit.append(ta);
      const bottom = el('div', 'bili-video-card__info--bottom');
      const owner = el('a', 'bili-video-card__info--owner'); owner.target = '_blank'; owner.rel = 'noopener';
      owner.append(icon(h, 'up', null), el('span', 'bili-video-card__info--author'));
      bottom.append(owner);
      right.append(more, tit, bottom); info.append(right);
      wrap.append(link, info); v.append(wrap); inner.append(v); outer.append(inner);
      t = outer; protos.set(h, t);
      return t;
    }
    function card(c, instant, eager) {
      const outer = proto(nativeHints()).cloneNode(true);
      const v = outer.firstChild.firstChild, link = v.firstChild.firstChild, iwrap = link.firstChild.firstChild;
      v.dataset.bvid = c.bvid; if (c.aid) v.dataset.aid = String(c.aid); if (c.mid) v.dataset.mid = String(c.mid);
      link.href = c.url;
      iwrap.children[1].replaceWith(picture(c, c.title, instant, eager));
      const nums = link.querySelectorAll('.bili-video-card__stats--text');
      nums[0].textContent = c.views ?? ''; nums[1].textContent = c.danmaku ?? '';
      link.querySelector('.bili-video-card__stats__duration').textContent = clock(c.duration);
      const right = v.firstChild.lastChild.firstChild, tit = right.children[1], ta = tit.firstChild, bottom = right.children[2], owner = bottom.firstChild;
      tit.title = c.title; ta.textContent = c.title; ta.href = c.url;
      if (c.followed) {
        bottom.prepend(el('span', 'bili-video-card__info--icon-text', '已关注'));
        if (slateHome()) outer.dataset.btrFollowed = '';
      }
      if (c.mid) owner.href = `https://space.bilibili.com/${c.mid}`;
      const au = owner.lastChild; au.textContent = c.author; au.title = c.author;
      const date = stamp(c.pubdate) || c.date;
      if (date) owner.append(el('span', 'bili-video-card__info--date', `· ${date}`));
      if (c.why) { const why = el('p', 'btr-why', c.why); why.title = `匹配理由：${c.why}`; right.append(why); }
      outer.__btrCard = c;
      return outer;
    }
    /** The pieces of the card a control sits in. */
    function parts(n) {
      const outer = n.closest('.feed-card'), c = outer?.__btrCard, later = outer?.querySelector('.bili-watch-later');
      return c ? {c, v: outer.querySelector('.bili-video-card'), more: outer.querySelector('.bili-video-card__info--no-interest'), later, lab: later?.querySelector('.bili-watch-later__tip--lab')} : null;
    }
    ACTIONS.later = (_e, n) => { const p = parts(n); if (!p) return; if (openMenu && openMenu.more !== n) closeMenu(); watchLater(p.c, p.later, p.lab); };
    ACTIONS.more = (_e, n) => { const p = parts(n); if (!p) return; if (openMenu && openMenu.more !== n) closeMenu(); menu(p.c, p.v, p.more, p.later, p.lab); };
    // <img> load / error do not bubble; one capturing listener on the document sees them all.
    function onImage(e) { const t = e.target; if (t?.tagName === 'IMG' && !t.classList.contains('btr-loaded') && t.closest('#btr-flow-feed,[data-btr-fill]')) t.classList.add('btr-loaded'); }

    /* ---------- watch later (B 站's own API, the page's login and CSRF token) ---------- */
    async function watchLater(c, btn, lab) {
      if (btn.classList.contains('btr-busy')) return;
      const token = csrf();
      const done = (text, ok) => {
        lab.textContent = text; btn.classList.add('btr-done'); btn.classList.toggle('btr-ok', !!ok);
        clearTimeout(btn._t); btn._t = setTimeout(() => { btn.classList.remove('btr-done'); lab.textContent = ok ? '已在稍后再看' : '添加至稍后再看'; }, 1800);
      };
      if (!token) { done('请先登录 B 站'); return; }
      btn.classList.add('btr-busy');
      try {
        const body = new URLSearchParams(c.aid ? {aid: String(c.aid), csrf: token} : {bvid: c.bvid, csrf: token});
        const r = await fetch(TOVIEW, {method: 'POST', credentials: 'include', body});
        const j = await r.json().catch(() => null);
        if (j?.code === 0) done('已添加至稍后再看', true);
        else if (j?.code === -101) done('请先登录 B 站');
        else if (j?.code === 90001) done('稍后再看列表已满');
        else done(j?.message ? `没加上：${String(j.message).slice(0, 20)}` : '没加上，请稍后再试');
      } catch (_) { done('网络异常，请稍后再试'); }
      finally { btn.classList.remove('btr-busy'); }
    }

    // Feedback is sent only for an explicit, trusted menu action, never for a filter match.
    const dislikes = new Set();
    const hidden = c => dislikes.has(c.bvid) || !!host.filters?.()?.match(c);
    let edits = Promise.resolve();
    function serialize(edit) {
      const job = edits.then(edit);
      edits = job.catch(() => {});
      return job;
    }
    const choices = {
      up: ['filterUps', c => c.mid ? filt.upEntry(c.mid, c.author) : c.author],
      tag: ['filterTags', c => c.blockedTag],
      zone: ['filterZones', c => c.blockedZone]
    };
    const choiceTitle = (c, kind) => kind === 'up' ? '已屏蔽该 UP 主' : kind === 'tag' ? '已屏蔽标签「' + c.blockedTag + '」' :
      kind === 'zone' ? '已屏蔽分区「' + c.blockedZone + '」' : '已减少此类推荐';

    async function feedback(c, cancel, trusted) {
      if (!trusted || location.hostname !== 'www.bilibili.com') return false;
      if (!csrf()) return false;
      try {
        const aid = c.aid || globalThis.__BTR_BILIBILI_SITE__?.bvToAv?.(c.bvid);
        const ids = aid && c.mid ? {aid, mid: c.mid} : await globalThis.__BTR_TAGS__?.identity?.(c.bvid, {interactive: true});
        if (!(Number(ids?.aid) > 0 && Number(ids?.mid) > 0)) return false;
        const query = feed.signWbi({
          'x-bili-locale-json': JSON.stringify({c_locale: {language: 'zh', script: 'Hans'}, always_translate: false}),
          'x-bili-device-req-json': JSON.stringify({platform: 'web', device: 'pc', spmid: '333.1007', mobi_app: 'web_cn'})
        }, await wbiKeys(false));
        const body = new URLSearchParams({app_id: '100', platform: '5', from_spmid: new URLSearchParams(location.search).get('spm_id_from') || '',
          spmid: '333.1007.0.0', goto: 'av', id: String(ids.aid), mid: String(ids.mid), track_id: c.trackId || '',
          feedback_page: '1', reason_id: '1', csrf: csrf()});
        const url = 'https://api.bilibili.com/x/web-interface/feedback/dislike' + (cancel ? '/cancel' : '');
        const res = await fetch(url + '?' + query, {method: 'POST', body, credentials: 'include', signal: AbortSignal.timeout(7000)});
        return res.ok && (await res.json()).code === 0;
      } catch (_) { return false; }
    }
    function applyChoice(c, kind, trusted) {
      const spec = choices[kind];
      let added = false, undone = false;
      const change = remove => serialize(async () => {
        if (remove && !added) return true;
        if (!spec) {
          await loadState();
          const previous = await chrome.storage.local.get(DISLIKE_KEY);
          const next = new Set(previous[DISLIKE_KEY] || []);
          if (!remove && next.has(c.bvid)) return true;
          if (remove) next.delete(c.bvid); else next.add(c.bvid);
          const list = [...next].slice(-MAX_DISLIKES);
          await chrome.storage.local.set({[DISLIKE_KEY]: list});
          dislikes.clear(); list.forEach(bv => dislikes.add(bv));
          added = !remove; host.recheck?.();
          return true;
        }
        const [key, entry] = spec, value = entry(c);
        const saved = await filt.edit(chrome, {action: remove ? 'remove' : 'add', key, entry: value, enable: true});
        if (!saved?.ok || (!remove && !saved.values[key]?.includes(value) && saved.changed)) return false;
        added = !remove && saved.changed;
        if (added && saved.localCount) ui?.toast?.({title: '新规则已保存到本机', text: '同步列表已满，导出时会包含本机规则'});
        return true;
      }).catch(() => false);
      const local = change(false);
      const sent = local.then(ok => ok && !undone && feedback(c, false, trusted));
      const result = Promise.all([local, sent]).then(([ok, posted]) => {
        if (!ok) return '保存失败，请检查扩展存储后重试';
        const status = posted ? '已向 B 站反馈不感兴趣' : !csrf() ? '未登录，仅在扩展内生效' : '已在扩展保存，B 站反馈未确认';
        return spec && host.filters?.()?.allows(c) ? '白名单优先 · ' + status : status;
      });
      return {result, async undo(user) {
        if (undone) return;
        undone = true;
        const restored = await change(true);
        const cancelled = !await sent || await feedback(c, true, user);
        if (!restored || !cancelled) ui?.toast?.({kind: 'warn', title: !restored ? '本地规则未能撤销' : 'B 站未确认撤销反馈', timeout: 6000});
      }};
    }

    /* Facts the feed API does not carry (tags, portrait or landscape) are looked up only while a rule needs
       them, and only for cards that lack them; see tag-source.js. */
    const needsFacts = () => { const f = host.filters?.(); return !!globalThis.__BTR_TAGS__ && !!(f?.needsTags || f?.needsZones || f?.needsShape); };
    async function enrich(cards, visible = false) {
      const f = host.filters?.(), src = globalThis.__BTR_TAGS__, jobs = [];
      if (!f || !src) return;
      const owner = box, needed = () => host.filters?.() === f && owner === box;
      const options = {needed, visible};
      const open = cards.filter(c => c && !f.allows(c) && !f.match(c)); // Hidden by another rule or kept by the allow list: nothing to look up.
      const noTags = f.needsTags ? open.filter(c => !Array.isArray(c.tags)) : [], noShape = f.needsShape && src.verticals ? open.filter(c => typeof c.vertical !== 'boolean') : [];
      if (noTags.length) jobs.push(src.many(noTags.map(c => c.bvid), options).then(t => { for (const c of noTags) if (Array.isArray(t[c.bvid])) c.tags = t[c.bvid]; }));
      const noZones = f.needsZones && src.zonesMany ? open.filter(c => !c.zones) : [];
      if (noZones.length) jobs.push(src.zonesMany(noZones.map(c => c.bvid), options).then(v => { for (const c of noZones) if (v[c.bvid]?.length) c.zones = v[c.bvid]; }));
      if (noShape.length) jobs.push(src.verticals(noShape.map(c => c.bvid), options).then(v => { for (const c of noShape) if (typeof v[c.bvid] === 'boolean') c.vertical = v[c.bvid]; }));
      await Promise.all(jobs);
      if (!needed()) {
        if (owner === box && needsFacts()) return enrich(cards, visible);
        return;
      }
      for (const c of open) if ((f.needsTags && !Array.isArray(c.tags)) || (f.needsZones && !c.zones)) host.retryFacts?.(c.bvid);
    }
    let openMenu = null, held = false;
    function closeMenu(focusBack) {
      if (!openMenu) return;
      const {node, v, more} = openMenu; openMenu = null;
      if (held) { held = false; setTimeout(sweep, 0); }
      v.classList.remove('btr-menu-open'); more.setAttribute('aria-expanded', 'false');
      node.inert = true;
      if (ui) ui.fadeOut(node, 120, [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'scale(.96)'}]); else node.remove();
      if (focusBack) more.focus({preventScroll: true});
    }
    /** The tail of a fling moves the page a little: the menu goes along. Scrolled away, it closes. */
    function menuAlong() {
      if (!openMenu) return;
      if (Math.abs(openMenu.more.getBoundingClientRect().top - openMenu.top) > 160) closeMenu(); else positionMenu(openMenu.node, openMenu.more);
    }
    const menuAway = e => { if (openMenu && !openMenu.node.contains(e.target) && !openMenu.more.contains(e.target)) closeMenu(); };
    // Native and saved cards do not share the synthetic feed's DOM or card model.
    // Only attach a button to the info area. Never replace a Vue-managed card.
    function attachMore(card, target, c) {
      if (!target || !c.bvid) return;
      let more = target.querySelector(':scope > .btr-card-more');
      if (more && !more.cardInfo) { more.remove(); more = null; } // copied along with its card: a button that does nothing
      if (!more) {
        more = el('button', 'btr-card-more');
        more.type = 'button'; more.title = '更多操作';
        more.dataset.btrFlowOwned = '';
        more.setAttribute('aria-label', '更多操作');
        more.setAttribute('aria-haspopup', 'menu');
        more.setAttribute('aria-expanded', 'false');
        more.append(svg(GLYPH.more));
        bind(more, () => menu(more.cardInfo, card, more));
        target.append(more);
      } else if (openMenu?.more === more && more.cardInfo.bvid !== c.bvid) closeMenu();
      more.cardInfo = c;
    }
    function positionMenu(node, more) {
      const r = more.getBoundingClientRect(), w = node.offsetWidth, h = node.offsetHeight;
      const below = r.bottom + 6 + h <= innerHeight - 8;
      node.style.top = (below ? r.bottom + 6 : Math.max(8, Math.min(innerHeight - h - 8, r.top - 6 - h))) + 'px';
      node.style.left = Math.round(Math.min(innerWidth - w - 8, Math.max(8, r.right - w))) + 'px';
      node.style.transformOrigin = below ? 'top right' : 'bottom right';
    }
    function menu(c, v, more, later, laterLab) {
      const again = openMenu?.more === more; closeMenu();
      if (again || !box) return;
      const node = el('div', 'btr-menu btr-floating');
      node.setAttribute('role', 'menu'); node.setAttribute('aria-label', '视频操作');
      const src = globalThis.__BTR_TAGS__;
      let revision = 0;
      const current = id => openMenu?.node === node && more.isConnected && revision === id;
      const item = (text, note, fn) => {
        const b = el('button', null, text); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.tabIndex = -1;
        if (note) b.append(el('small', null, note));
        bind(b, e => { if (openMenu?.node === node && more.isConnected) fn(e); });
        node.append(b); return b;
      };
      const focus = () => {
        node.scrollTop = 0; positionMenu(node, more);
        node.querySelector('button')?.focus({preventScroll: true});
      };
      const hide = (kind, e) => {
        const key = !e || e.detail === 0;
        closeMenu(key);
        gone(c, v, kind, key, !!e?.isTrusted);
      };
      function main() {
        revision++; node.replaceChildren();
        if (later && laterLab) item('添加至稍后再看', null, e => { closeMenu(!e?.detail); watchLater(c, later, laterLab); });
        if (source?.suggest && c.title && v.closest('#btr-flow-feed')) item('找相似视频', '编辑主题', () => { closeMenu(); source?.suggest(c.title); });
        item('不感兴趣', csrf() ? '反馈给 B 站' : '仅本机', e => hide('video', e));
        if (c.author || c.mid) {
          const label = c.author || 'UID ' + c.mid;
          item('屏蔽 UP 主「' + (label.length > 10 ? label.slice(0, 10) + '…' : label) + '」', null, e => hide('up', e));
        }
        if (src) {
          item('按标签屏蔽', '›', () => choose('tag')).setAttribute('aria-haspopup','menu');
          if (src.zones) item('按分区屏蔽', '›', () => choose('zone')).setAttribute('aria-haspopup','menu');
          node.append(el('div', 'btr-menu-note', host.filters?.()?.enabled === false ?
            '屏蔽规则已暂停，新增规则将启用屏蔽' : csrf() ? '屏蔽时也会对本条反馈不感兴趣' : '登录后可同步反馈给 B 站'));
        }
        focus();
      }
      async function choose(kind, refresh = false) {
        const zone = kind === 'zone', name = zone ? '分区' : '标签', id = ++revision;
        node.replaceChildren();
        item('‹  返回', '选择' + name, main);
        const status = el('div', 'btr-menu-note', '正在读取' + name + '…');
        status.setAttribute('role', 'status'); node.append(status); focus();
        const field = zone ? 'zones' : 'tags';
        let values = c[field];
        if (!Array.isArray(values) || !values.length || refresh) {
          try { values = await (zone ? src.zones : src.get)(c.bvid, {interactive: true, refresh}); }
          catch (_) { values = null; }
        }
        if (!current(id)) return;
        if (values?.length) {
          status.remove(); c[field] = values;
          host.remember?.(c.bvid, field, values);
          const scopes = zone && values.length === 2 ? ['仅子分区', '整个分区'] : [];
          for (const [index, value] of values.entries()) item((zone ? '' : '#') + value, scopes[index], e => {
            if (zone) c.blockedZone = value; else c.blockedTag = value;
            hide(kind, e);
          });
        } else {
          const seconds = Math.ceil((src.retryAfter?.() || 0) / 1000);
          status.textContent = seconds ? '请求受限，约 ' + seconds + ' 秒后再试' :
            Array.isArray(values) ? '视频没有公开' + name : '暂时无法读取' + name;
          item('重新读取', null, () => choose(kind, true));
        }
        positionMenu(node, more);
      }
      node.addEventListener('keydown', e => {
        const items = [...node.querySelectorAll('button')], i = items.indexOf(document.activeElement);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
        else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
      });
      (box.hidden ? document.body : box).append(node);
      if (node.showPopover) { node.setAttribute('popover','manual'); node.showPopover(); }
      v.classList.add('btr-menu-open'); more.setAttribute('aria-expanded', 'true');
      openMenu = {node, v, more, top: more.getBoundingClientRect().top}; main();
      if (ui) ui.animate(node, [{opacity: 0, transform: 'scale(.97) translateY(-3px)'}, {opacity: 1, transform: 'none'}], {duration: 130});
    }

    /** Every feed card on the page (our batches and the spares in the native grid), with its data. */
    const rendered = () => [...document.querySelectorAll('#btr-flow-feed .btr-grid > .feed-card, [data-btr-grid] > .feed-card[data-btr-fill]')].filter(n => n.__btrCard);
    const undone = new WeakSet(); // Card data the user brought back with 撤销: it stays, whatever the lists say.
    /** Cards a rule matches by now fade out; under an open ⋮ menu nothing moves until it closes. */
    const hiding = new WeakSet();
    function sweep() {
      const out = rendered().filter(n => !hiding.has(n) && !undone.has(n.__btrCard) && hidden(n.__btrCard));
      if (out.length) { if (openMenu) held = true; else refill(out, true, true); }
    }
    async function refilter(changed) {
      // A new tag / portrait rule needs those facts for what is already rendered (looked up a few at a time,
      // then cached). Parked batches are checked with what is known and looked up when they are rendered again.
      asked = 0;
      // Out of videos under the old rules: the new ones may let some through.
      if (changed && paused && !source && foot?.dataset.kind === 'stalled') { paused = false; fails = 0; status('idle'); }
      const owner = box, rules = host.filters?.();
      if (needsFacts()) {
        // Existing cheap matches take effect at once. A slow metadata request
        // below the fold must not delay filtering the visible recommendations.
        sweep();
        const near = [], far = [];
        for (const n of rendered()) {
          const r = n.getBoundingClientRect();
          (r.top < innerHeight && r.bottom > 0 ? near : far).push(n.__btrCard);
        }
        const foreground = enrich(near, true).then(() => {
          if (owner && box === owner && rules === host.filters?.()) sweep();
        });
        await Promise.all([foreground, enrich([...far, ...warmCards.map(n => n.__btrCard), ...buffer])]);
        if (box !== owner || rules !== host.filters?.()) return;
      }
      buffer = buffer.filter(c => !hidden(c));
      if (!box) return;
      for (const r of records) if (r.parked) r.cards = r.cards.filter(c => undone.has(c) || !hidden(c));
      sweep();
      if (changed) round();
    }

    // The card steps out and a plain placeholder (one short line + 撤销) takes its cell; after a few
    // seconds it folds away and, when a spare card is waiting, a fresh one takes its place so the row
    // stays full. The placeholder is not a B 站 card, holds no link and sits inside no link, and the
    // detached card's links lose their href / target — so no page listener, delegated window.open or
    // middle-click can turn 撤销 into "open the video". 撤销 puts the very same card back.
    function stripLinks(node) {
      for (const a of node.querySelectorAll('a[href]')) {
        a.dataset.btrHref = a.getAttribute('href'); a.removeAttribute('href');
        if (a.hasAttribute('target')) { a.dataset.btrTarget = a.getAttribute('target'); a.removeAttribute('target'); }
        a.style.pointerEvents = 'none';
      }
    }
    function restoreLinks(node) {
      for (const a of node.querySelectorAll('a[data-btr-href]')) {
        a.setAttribute('href', a.dataset.btrHref); delete a.dataset.btrHref;
        if (a.dataset.btrTarget != null) { a.setAttribute('target', a.dataset.btrTarget); delete a.dataset.btrTarget; }
        a.style.pointerEvents = '';
      }
    }
    // Placeholders that are still waiting for the user (undo / dismiss).
    // No timer ever folds a placeholder that is on screen; it goes on ×, 知道了, or when the user
    // scrolls it away — and only after it has been on screen for MIN_VISIBLE in total and has
    // stayed fully out of the viewport for OUT_FOR. Live, a 2.5 s "after the pointer leaves"
    // timer and an instant IntersectionObserver fold made it vanish after ~2–3 s.
    const MIN_VISIBLE = 8000, OUT_FOR = 1000, USER_SCROLL_WINDOW = 1200;
    let lastUserInput = -Infinity;
    const userInput = () => { lastUserInput = performance.now(); };
    function gone(c, v, kind, viaKey, trusted) {
      if (!v.closest('.feed-card')?.__btrCard) {
        const change = applyChoice(c, kind, trusted);
        const title = choiceTitle(c, kind);
        const actions = [{label: '撤销', primary: true, fn: () => change.undo(true)}];
        const notice = ui?.toast?.({title, text: '正在保存…', key: 'btr-hide-' + c.bvid, timeout: 9000,
          actions});
        change.result.then(text => notice?.update?.({title: text.startsWith('保存失败') ? '屏蔽未保存' : title, text, actions}));
        return;
      }
      const outer = v.closest('.feed-card');
      if (!outer || !outer.isConnected) return;
      const change = applyChoice(c, kind, trusted);
      const h = Math.round(outer.getBoundingClientRect().height);
      const ph = el('div', 'btr-gone-card'); ph.setAttribute('role', 'listitem');
      if (h && !outer.hasAttribute('data-btr-hero')) ph.style.height = `${h}px`; // a 2×2 lead leaves one ordinary cell
      const cov = el('div', 'btr-gone-cover');
      const ratio = getComputedStyle(v).getPropertyValue('--cover-radio').trim();
      if (/^[\d.]+%$/.test(ratio)) cov.style.aspectRatio = String(100 / parseFloat(ratio));
      const img = v.querySelector('img'), src = img?.currentSrc || img?.src || '';
      const bg = el('div', 'btr-gone-bg');
      if (onHost(src, ['hdslb.com']) && !/["')\s\\]/.test(src)) bg.style.backgroundImage = `url("${src}")`;
      const layer = el('div', 'btr-gone'); layer.setAttribute('role', 'status');
      const msg = el('div', null, choiceTitle(c, kind));
      const undo = el('button', 'undo', '撤销'); undo.type = 'button';
      const x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', '关闭提示');
      layer.append(x, msg, undo); cov.append(bg, layer);
      const info = el('div', 'btr-gone-info');
      const note = el('span', null, '正在保存…');
      change.result.then(text => {
        note.textContent = note.title = text;
        if (text.startsWith('保存失败')) msg.textContent = '屏蔽未保存';
      });
      const okBtn = el('button', null, '知道了'); okBtn.type = 'button';
      info.append(note, okBtn); ph.append(cov, info);
      bind(ph, () => {}); // Presses anywhere on the placeholder stop here.
      if (outer.hasAttribute('data-btr-fill')) { ph.setAttribute('data-btr-fill', ''); ph.dataset.btrFlowOwned = ''; }
      // In a swapped-in batch (B 站's grid with data-btr-own) the placeholder belongs to that batch like the card it stands for.
      if (outer.hasAttribute('data-btr-own-card')) ph.setAttribute('data-btr-own-card', '');
      stripLinks(outer);
      dropHover(outer);
      outer.replaceWith(ph);
      if (ui) ui.animate(layer, [{opacity: 0}, {opacity: 1}], {duration: 220});
      if (viaKey) undo.focus({preventScroll: true});

      let done = false, focused = false, timer = 0, userScrollAt = -Infinity, outSince = 0;
      let visibleMs = 0, visibleSince = 0; // Time on screen, summed over every stretch in view.
      const onScreen = () => { const r = ph.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && r.height > 0; };
      const onScroll = () => {
        const now = performance.now();
        if (now - lastUserInput >= USER_SCROLL_WINDOW) return; // Layout / script scrolls do not count.
        userScrollAt = now;
        if (!done && !visibleSince && !timer) timer = setTimeout(check, OUT_FOR); // Off screen already: re-check once the user moves on.
      };
      addEventListener('scroll', onScroll, {passive: true});
      ph.addEventListener('focusin', () => { focused = true; });
      ph.addEventListener('focusout', e => { if (!ph.contains(e.relatedTarget)) focused = false; });
      function check() {
        timer = 0;
        if (done || !ph.isConnected) return;
        if (onScreen()) return; // Layout flicker: it is back (or never left).
        // The user must have scrolled it away (a scroll of theirs since just before it left), it must
        // have been on screen long enough, and it must be off screen for OUT_FOR now.
        if (userScrollAt < outSince - 300 || focused || visibleMs < MIN_VISIBLE) return; // Waits off screen.
        if (performance.now() - Math.max(outSince, 0) < OUT_FOR) { timer = setTimeout(check, OUT_FOR); return; }
        dismiss(true);
      }
      const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(es => {
        for (const e of es) {
          const now = performance.now();
          if (e.isIntersecting) { if (!visibleSince) visibleSince = now; clearTimeout(timer); timer = 0; }
          else {
            if (visibleSince) { visibleMs += now - visibleSince; visibleSince = 0; }
            outSince = now;
            clearTimeout(timer); timer = setTimeout(check, OUT_FOR);
          }
        }
      }) : null;
      io?.observe(ph);

      function finish() { done = true; clearTimeout(timer); io?.disconnect(); removeEventListener('scroll', onScroll); }
      ph.__btrFold = finish; // The batch is being emptied (see park): stop waiting; the card stays hidden by its rule.
      function dismiss(offscreen) {
        if (done) return; finish();
        const others = kind !== 'video' ? rendered().filter(n => n !== outer && hidden(n.__btrCard)) : [];
        refill([ph, ...others], !offscreen);
      }
      bind(x, () => dismiss()); bind(okBtn, () => dismiss());
      // Where the card belongs, kept independently of the placeholder so 撤销 can always put it back.
      const home = {grid: ph.parentElement, next: ph.nextElementSibling};
      bind(undo, event => {
        if (!ph.isConnected && outer.isConnected) return;
        finish(); ph.getAnimations?.().forEach(a => a.cancel());
        undone.add(c);
        change.undo(!!event?.isTrusted).finally(() => undone.delete(c));
        // Leftover animations (an entrance fade still pending for a card that left before it ran,
        // a fill-forwards fade-out) or inline styles must not keep the card invisible.
        for (const n of [outer, ...outer.querySelectorAll('*')]) n.getAnimations?.().forEach(a => a.cancel());
        outer.style.removeProperty('opacity'); outer.style.removeProperty('transform'); outer.style.removeProperty('display'); outer.style.removeProperty('visibility');
        revealer?.unobserve(outer);
        if (ph.isConnected) ph.replaceWith(outer);
        else if (home.grid?.isConnected) home.grid.insertBefore(outer, home.next?.parentElement === home.grid ? home.next : null);
        // Links come back a moment later, after this press (and any trailing mouseup/click) is over.
        setTimeout(() => restoreLinks(outer), 0);
        if (ui) ui.animate(outer, [{opacity: 0}, {opacity: 1}], {duration: 180});
        const r = outer.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight) outer.scrollIntoView({block: 'nearest'});
        outer.querySelector('.bili-video-card__info--no-interest')?.focus({preventScroll: true});
      });
    }

    /** Remove `nodes` and top each grid back up with spare cards at its end. With `animate`, the
     * removed cells fade, then the following cards glide to their new cells (FLIP). */
    function refill(nodes, animate, checkRules = false) {
      nodes = nodes.filter(n => n.isConnected);
      if (!nodes.length) return;
      const removals = new Set(nodes), fading = new Map();
      const apply = () => {
        if (checkRules) for (const n of nodes) {
          hiding.delete(n);
          if (!n.isConnected || !n.__btrCard || !hidden(n.__btrCard) || undone.has(n.__btrCard)) {
            removals.delete(n);
            fading.get(n)?.cancel();
          }
        }
        const groups = new Map();
        for (const node of removals) {
          const g = node.parentElement;
          if (g && node.isConnected) groups.set(g, (groups.get(g) || 0) + 1);
        }
        if (!groups.size) return;
        const motion = animate && !still() && performance.now() >= fastUntil;
        const before = new Map();
        if (motion) for (const g of groups.keys()) {
          const rect = g.getBoundingClientRect();
          if (rect.bottom <= -200 || rect.top >= innerHeight + 200) continue;
          for (const n of g.children) if (!removals.has(n)) before.set(n, n.getBoundingClientRect());
        }
        for (const n of removals) { dropHover(n); n.__btrFold?.(); revealer?.unobserve(n); n.remove(); }
        const added = [];
        for (const [g, missing] of groups) {
          const native = g.hasAttribute('data-btr-grid');
          if (native && isLite()) natives(g);
          for (let k = 0; k < missing; k++) {
            const spare = buffer.findIndex(c => !hidden(c));
            if (spare < 0) break;
            const data = buffer.splice(spare, 1)[0], next = card(data); next.setAttribute('role', 'listitem');
            if (native) { markFill(next, data); onPage.add(data.bvid); if (g.hasAttribute('data-btr-own')) next.setAttribute('data-btr-own-card', ''); }
            g.append(next); added.push(next);
          }
        }
        // The lead first: a row counted while it is being replaced comes out three cells wrong.
        for (const g of groups.keys()) globalThis.__BTR_SLATE_HOME__?.lead?.(g);
        fillRows(); // Nothing left to put in their place, or a row more or less: see to the last row.
        if (!motion) return;
        // Let the grid pick its new lead first. Measure all final positions before starting any animation.
        queueMicrotask(() => {
          const moving = [];
          for (const [n, r] of before) {
            if (!n.isConnected) continue;
            const r2 = n.getBoundingClientRect(), dx = r.left - r2.left, dy = r.top - r2.top;
            if ((dx || dy) && r2.bottom > -200 && r2.top < innerHeight + 200) moving.push({n, dx, dy});
          }
          revealAll(added);
          for (const {n, dx, dy} of moving) n.animate([{transform: `translate(${dx}px,${dy}px)`}, {transform: 'none'}], {duration: 320, easing: EASE});
        });
      };
      if (!animate || !ui || still() || performance.now() < fastUntil) { apply(); return; }
      let left = nodes.length;
      for (const n of nodes) {
        const a = n.animate([{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'scale(.94)'}], {duration: 200, easing: EASE, fill: 'forwards'});
        if (checkRules) { hiding.add(n); fading.set(n, a); }
        let fired = false; const next = () => { if (fired) return; fired = true; if (--left === 0) apply(); };
        a.onfinish = next; setTimeout(next, 320); // Background tabs don't tick animations.
      }
    }

    /* ---------- hover preview ----------
       Like B 站's own card: after a short dwell a muted low-quality copy plays in the cover, with a progress bar and a
       mute toggle ('video'), or the pointer scrubs B 站's storyboard frames ('frames'), from the same public APIs
       (playurl html5 mp4 360P / videoshot). One preview at a time, driven by a few listeners on the document. Nothing is
       requested until the pointer has rested on a cover for DWELL_MS. Requests go through the feed's adaptive
       controller and time out; only real answers are cached. */
    const PLAY = 'https://api.bilibili.com/x/player/wbi/playurl', PAGELIST = 'https://api.bilibili.com/x/player/pagelist';
    const LINK = '.bili-video-card__image--link';
    const shots = new Map(), clips = new Map(), BUSY = new Set([-500, -502, -503, -504]);
    const previewGate = adaptive.gate(() => ctl, {maxLanes: 3, busy: () => feedInflight, onRisk: e => { lastError = e; saveAdapt(); }});
    const previewMode = () => { const m = host.settings()?.homePreview; return m === 'frames' || m === 'off' ? m : 'video'; };
    /** The data of a preview API answer. Anything but code 0 is thrown, so it is never cached. */
    function answer(json) {
      if (json?.code === 0) return json.data ?? null;
      const kind = feed.classify(json), e = new Error(String(json?.message || kind));
      e.code = json?.code; e.kind = kind === 'risk' ? 'risk' : kind === 'bad' || BUSY.has(Number(json?.code)) ? 'transient' : 'fatal';
      throw e;
    }
    /** An answer (even "this video has none") is kept for `ttl`; a failure is not kept at all. */
    function cached(map, key, ttl, make) {
      const hit = map.get(key);
      if (hit && Date.now() - hit.at < ttl) return hit.p;
      const entry = {at: Date.now(), p: null};
      entry.p = previewGate.run(make).catch(() => { if (map.get(key) === entry) map.delete(key); return null; });
      map.delete(key); map.set(key, entry);
      while (map.size > CACHE_MAX) map.delete(map.keys().next().value);
      return entry.p;
    }
    const storyboard = c => cached(shots, c.bvid, SHOT_TTL, async () => {
      const d = answer(await getJSON(`${SHOT}?bvid=${c.bvid}&index=1`, PREVIEW_TIMEOUT_MS));
      if (!d || !Array.isArray(d.image) || !d.image.length || !d.img_x_len || !d.img_y_len) return null;
      const per = d.img_x_len * d.img_y_len, sheets = d.image.map(u => String(u).replace(/^\/\//, 'https://')).filter(u => onHost(u, ['hdslb.com']));
      if (!sheets.length) return null;
      const total = Math.max(1, Math.min(sheets.length * per, Array.isArray(d.index) && d.index.length > 1 ? d.index.length - 1 : sheets.length * per));
      return {sheets, x: d.img_x_len, y: d.img_y_len, per, total};
    });
    const clip = c => cached(clips, c.bvid, CLIP_TTL, async () => {
      const params = {bvid: c.bvid, qn: 16, platform: 'html5', high_quality: 1, fnval: 1, fourk: 0};
      if (c.cid) params.cid = c.cid;
      else { params.cid = answer(await getJSON(`${PAGELIST}?bvid=${c.bvid}`, PREVIEW_TIMEOUT_MS))?.[0]?.cid; if (!params.cid) return null; }
      const d = answer(await getJSON(`${PLAY}?${feed.signWbi(params, await wbiKeys(false))}`, PREVIEW_TIMEOUT_MS));
      const u = d?.durl?.[0]?.url || d?.durl?.[0]?.backup_url?.[0] || '';
      return u ? onHost(u, ['bilivideo.com', 'bilivideo.cn', 'akamaized.net', 'hdslb.com']) : null;
    });
    const preloadImg = u => new Promise(r => { const i = new Image(); i.onload = i.onerror = () => r(); i.src = u; });
    // Mute is one global choice (homePreviewMuted, synced): the card's speaker button, the popup and the options page all set it.
    const isMuted = () => host.settings()?.homePreviewMuted !== false;
    const SPK = 'M4 9v6h4l5 4V5L8 9H4z', WAVES = 'M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12', CROSS = 'M16 9.5l5 5m0-5-5 5';
    function speaker(btn, m) { btn.replaceChildren(svg(SPK, null)); const p = document.createElementNS(svgNS, 'path'); p.setAttribute('d', m ? CROSS : WAVES); p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '2'); p.setAttribute('stroke-linecap', 'round'); btn.firstChild.append(p); btn.classList.toggle('muted', m); btn.setAttribute('aria-pressed', String(!m)); btn.setAttribute('aria-label', m ? '打开声音（所有卡片都记住）' : '静音（所有卡片都记住）'); btn.title = m ? '打开声音 · 会记住' : '静音 · 会记住'; }

    // The cover under the pointer: {link, wrap, c, x, at, timer, raf, layer, video, data, frame, sync}.
    let hover = null;
    const ours = n => !!n?.closest?.('#btr-flow-feed .btr-grid,[data-btr-fill]');
    function enter(link, x) {
      const mode = previewMode(), c = link.closest('.feed-card')?.__btrCard, wrap = link.querySelector('.bili-video-card__image--wrap');
      if (mode === 'off' || !c || !wrap) return;
      const h = hover = {link, wrap, c, x, at: performance.now(), timer: 0, raf: 0, layer: null, video: null, data: null, frame: -1, sync: null};
      h.timer = setTimeout(() => { if (hover === h) (mode === 'video' ? playClip(h) : showFrames(h)).catch(() => {}); }, DWELL_MS);
    }
    /** End the preview. The clip is paused at once and unloaded (src removed + load(), which also drops its
     * download) when the short fade is over — or right away with `now`, e.g. when its card leaves the page. */
    function leave(now) {
      const h = hover; if (!h) return;
      hover = null; clearTimeout(h.timer); cancelAnimationFrame(h.raf);
      const l = h.layer, v = h.video; h.layer = h.video = h.sync = null;
      if (!l) return;
      l.classList.remove('on');
      if (v) { try { v.pause(); } catch (_) {} }
      const drop = () => { if (v) { try { v.removeAttribute('src'); v.load(); } catch (_) {} } l.remove(); };
      if (now || !l.isConnected) drop(); else setTimeout(drop, 160);
    }
    /** A node is about to leave the page: a preview inside it ends with it. */
    function dropHover(node) { if (hover && node.contains(hover.link)) leave(true); }
    async function playClip(h) {
      const src = await clip(h.c); // Asked for after the dwell; playback itself starts PLAY_AFTER_MS after the pointer arrived.
      if (hover !== h || !src) return;
      const rest = PLAY_AFTER_MS - (performance.now() - h.at);
      if (rest > 0) { await new Promise(r => setTimeout(r, rest)); if (hover !== h) return; }
      const layer = h.layer = el('div', 'btr-inline'); layer.dataset.bvid = h.c.bvid;
      const v = h.video = el('video'); v.muted = isMuted(); v.playsInline = true; v.loop = true; v.preload = 'auto'; v.disablePictureInPicture = true;
      v.setAttribute('muted', ''); v.src = src;
      const bar = el('i', 'btr-inline-bar'), mute = el('button', 'btr-inline-mute'); mute.type = 'button';
      const label = () => speaker(mute, v.muted);
      label(); bind(mute, () => { v.muted = !v.muted; label(); chrome.storage.sync.set({homePreviewMuted: v.muted}).catch(() => {}); });
      h.sync = m => { if (v.muted !== m) { v.muted = m; label(); } };
      layer.append(v, bar, mute); h.wrap.append(layer);
      v.addEventListener('playing', () => { if (h.layer === layer) layer.classList.add('on'); }, {once: true});
      const tick = () => { if (h.layer !== layer) return; if (v.duration) bar.style.transform = `scaleX(${v.currentTime / v.duration})`; h.raf = requestAnimationFrame(tick); };
      h.raf = requestAnimationFrame(tick);
      v.play().catch(() => { if (h.video === v && !v.muted) { v.muted = true; label(); v.play().catch(() => {}); } });
    }
    function paintFrame(h) {
      const data = h.data, layer = h.layer; if (!data || !layer) return;
      const r = h.wrap.getBoundingClientRect(), f = Math.min(data.total - 1, Math.max(0, Math.floor((h.x - r.left) / r.width * data.total)));
      if (f === h.frame) return; h.frame = f;
      const sheet = Math.floor(f / data.per), k = f % data.per, col = k % data.x, row = Math.floor(k / data.x);
      layer.style.backgroundImage = `url("${data.sheets[sheet]}")`;
      layer.style.backgroundSize = `${data.x * 100}% ${data.y * 100}%`;
      layer.style.backgroundPosition = `${data.x > 1 ? col / (data.x - 1) * 100 : 0}% ${data.y > 1 ? row / (data.y - 1) * 100 : 0}%`;
      layer.firstChild.style.transform = `scaleX(${(f + 1) / data.total})`;
    }
    async function showFrames(h) {
      const data = await storyboard(h.c);
      if (hover !== h || !data) return;
      await Promise.race([data.ready || (data.ready = preloadImg(data.sheets[0])), new Promise(r => setTimeout(r, 400))]);
      if (hover !== h) return;
      h.data = data; h.layer = el('div', 'btr-shot'); h.layer.append(el('i')); h.wrap.append(h.layer); h.frame = -1; paintFrame(h);
      h.layer.classList.add('on');
    }
    function onOver(e) {
      // Back from the back/forward cache, the pointer has not moved yet (home-enhancer.js holdHover): no preview.
      if (e.pointerType !== 'mouse' || document.documentElement.hasAttribute('data-btr-hover-hold')) return;
      const link = e.target?.closest?.(LINK);
      if (hover && hover.link !== link) leave();
      if (link && !hover && ours(link)) enter(link, e.clientX);
    }
    function onOut(e) { if (hover && !hover.link.contains(e.relatedTarget)) leave(); }
    function onMove(e) { if (hover) { hover.x = e.clientX; if (hover.data) paintFrame(hover); } }
    // Opening the video ends its preview; a press on the mute button never gets here (see the guard).
    function onLinkClick(e) { if (hover && hover.link.contains(e.target) && !e.target.closest?.('[data-btr-act]')) leave(); }
    // Toggled in the popup / options / another tab while a clip plays: follow it at once.
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'sync' && ch.homePreviewMuted) hover?.sync?.(ch.homePreviewMuted.newValue !== false); });

    /* ---------- skeletons while a batch is on its way ---------- */
    let skel = null;
    function skeleton(on) {
      if (!list) return;
      if (!on) { skel?.remove(); skel = null; return; }
      const c = cols(), lead = slateLead() && c >= 3 && target(host.settings().homeInfiniteSize) >= 2 * c;
      if (skel && skel.dataset.columns === String(c) && skel.hasAttribute('data-lead') === lead) return;
      skel?.remove();
      skel = el('div', 'btr-pending'); skel.dataset.columns = String(c); skel.toggleAttribute('data-lead', lead);
      if (source) {
        const head = batchTitle(batches + 1, source.label, source.stage?.() || '正在加载');
        head.setAttribute('role', 'status'); skel.append(head);
      }
      const grid = el('div', 'btr-grid btr-skeletons'); grid.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 2 * c - (lead ? 3 : 0); i++) {
        const v = el('div', 'bili-video-card btr-skel'), sk = el('div', 'bili-video-card__skeleton'), info = el('div', 'bili-video-card__skeleton--info'), r = el('div', 'bili-video-card__skeleton--right');
        r.append(el('p', 'bili-video-card__skeleton--text'), el('p', 'bili-video-card__skeleton--text short'), el('p', 'bili-video-card__skeleton--light'));
        info.append(r); sk.append(el('div', 'bili-video-card__skeleton--cover'), info); v.append(sk);
        if (i) v.style.animationDelay = `${(i % c) * 90}ms`;
        grid.append(v);
      }
      if (!source) grid.dataset.btrStream = ''; else grid.style.marginTop = '24px';
      skel.append(grid); list.after(skel);
    }

    /* A newly arrived card stays legible through its entire stagger. A fast swipe skips the entrance.
       The observer already supplies geometry, so there are no layout reads inside the sort. */
    let fastUntil = 0;
    const animateIn = (node, i) => {
      if (performance.now() < fastUntil) return;
      node.animate?.([{opacity: .68, transform: 'translateY(6px)'}, {opacity: 1, transform: 'none'}],
        {duration: 260, delay: Math.min(i, 5) * 15, easing: EASE, fill: 'backwards'});
    };
    const revealer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      const shown = entries.filter(e => e.isIntersecting && e.target.isConnected);
      const motion = !still() && performance.now() >= fastUntil;
      if (motion) shown.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left);
      shown.forEach((e, i) => {
        revealer.unobserve(e.target);
        if (motion && e.boundingClientRect.top >= innerHeight * .9) animateIn(e.target, i);
      });
    }) : null;
    /** Read geometry once. Choreograph the visible cards in visual order, including a 2×2 lead
     * whose DOM position can be anywhere in the batch. */
    function revealAll(nodes) {
      if (still() || !nodes.length || performance.now() < fastUntil) return;
      const shown = [];
      for (const n of nodes) {
        if (!n.isConnected) continue;
        const r = n.getBoundingClientRect();
        if (r.top < innerHeight && r.bottom > 0) shown.push({n, r});
        else if (r.top >= innerHeight) revealer?.observe(n);
      }
      shown.sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
      shown.forEach(({n}, i) => animateIn(n, i));
    }

    /* ---------- batches ---------- */
    function batchTitle(n, theme, note) {
      const take = el('div', 'btr-take'), no = el('span', 'btr-take-no');
      const digits = el('b'); digits.setAttribute('aria-label', String(n));
      for (const d of String(n).padStart(2, '0')) { const f = el('span', 'btr-flip'); f.append(el('i', null, d)); digits.append(f); }
      no.append(el('small', null, '第'), digits, el('small', null, '批'));
      take.append(no);
      if (theme) take.append(el('span', 'btr-take-theme', theme));
      take.append(el('span', 'btr-take-info', note));
      return take;
    }
    function batchButton(previous) {
      const name = previous ? '上一批' : '下一批';
      const b = el('button', previous ? 'btr-prev' : 'btr-next');
      b.type = 'button'; b.title = name; b.setAttribute('aria-label', name); b.dataset.btrAct = 'batch';
      const arrow = svg(previous ? 'M5 12 12 5l7 7M12 5v14' : 'M5 12l7 7 7-7M12 5v14');
      arrow.setAttribute('aria-hidden', 'true'); b.append(arrow);
      return b;
    }
    /** One set of delegated controls for all batches, including a restored batch drawn before hydration. */
    function batchDivider(rec) {
      const div = el('div', 'btr-divider'), chip = el('span', 'btr-chip', `第 ${rec.n} 批`);
      chip.append(el('small', null, rec.note));
      const take = batchTitle(rec.n, rec.theme, rec.note);
      const number = take.firstElementChild;
      number.tabIndex = -1; number.setAttribute('role', 'heading'); number.setAttribute('aria-level', '2');
      number.setAttribute('aria-label', `第 ${rec.n} 批${rec.theme ? ' · ' + rec.theme : ''}`);
      if (rec.theme) div.dataset.theme = '';
      if (rec.tip) { chip.title = rec.tip; take.lastElementChild.title = rec.tip; }
      const nav = el('span', 'btr-batch-nav');
      nav.setAttribute('role', 'group'); nav.setAttribute('aria-label', '浏览批次');
      if (rec.n > 1) nav.append(batchButton(true));
      nav.append(batchButton(false)); take.append(nav);
      div.append(chip, take);
      return div;
    }
    function batchParts(rec, cards, instant, priority) {
      const grid = el('div', 'btr-grid');
      grid.setAttribute('role', 'list');
      grid.setAttribute('aria-label', rec.theme || '推荐视频');
      if (!rec.theme) grid.dataset.btrStream = '';
      const div = rec.theme ? batchDivider(rec) : document.createDocumentFragment();
      const nodes = cards.map(c => { const node = card(c, instant, priority); node.setAttribute('role', 'listitem'); return node; });
      grid.append(...nodes);
      return {div, grid, nodes};
    }
    function fillBatch(rec, cards, instant) {
      const {div, grid, nodes} = batchParts(rec, cards, instant);
      rec.sec.replaceChildren(div, grid); rec.grid = grid;
      document.dispatchEvent(new CustomEvent('btr-flow-batch', {detail: {grid}}));
      return nodes;
    }
    /** A new batch, or the first of the emptied ones at the end: nothing stands below it to be pushed. */
    function deliver(cards) {
      const rec = records[records.findLastIndex(r => !isVoid(r)) + 1];
      if (!rec) { append(cards); return; }
      cards = cards.filter(c => !hidden(c)); if (!cards.length) return;
      rec.size = cards.length; fillBatch(rec, cards, true); rec.sec.classList.remove('btr-void');
    }
    /** `drawn`: this batch's section, already on screen from the stage of a Back (stageSections): it is the one that goes in. */
    function append(cards, drawn, saved) {
      cards = cards.filter(c => !hidden(c)); // Last check against the rules as they are right now.
      if (!cards.length) return;
      const n = ++batches + base();
      const sec = drawn?.sec || el('section', 'btr-batch'); sec.dataset.batch = String(n);
      const at = new Date();
      const rec = {n, sec, grid: null, size: cards.length, parked: false, cards: null, theme: saved?.theme ?? (source?.label || ''),
        note: saved?.note || `${cards.length} 个视频${blockedSince ? ` · 已屏蔽 ${blockedSince} 个` : ''}${source ? '' : ` · ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`}`,
        tip: saved ? saved.tip || '' : blockedSince ? '按你的屏蔽规则（关键词、UP 主、标签、分区、时长、播放量等）过滤掉的视频数；在快捷面板「首页」里管理' : ''};
      blockedSince = 0;
      sec.__btrRec = rec;
      // Below the viewport (the batch fetched ahead): the browser skips its style, layout and paint until it comes
      // near (content-visibility:auto, see slate-home.css / LIGHT_CSS), sized by the last batch's real height. Never
      // on a batch that lands in view. Its cards are not animated: by the time it is drawn it is simply there.
      const below = !restoring && !!list.lastElementChild && list.getBoundingClientRect().bottom > innerHeight;
      if (below) { sec.setAttribute('data-btr-cv', ''); sec.style.containIntrinsicSize = `auto ${batchHeight(cards.length)}px`; }
      let nodes;
      if (drawn) {
        // Already drawn and decoded: the same nodes, no animation, nothing changes on screen.
        nodes = drawn.nodes; rec.grid = drawn.grid; rec.size = nodes.length;
        document.dispatchEvent(new CustomEvent('btr-flow-batch', {detail: {grid: rec.grid}}));
      } else nodes = fillBatch(rec, cards, restoring);
      list.append(sec); records.push(rec);
      // The detached grid's lead is assigned by slate-home in a microtask. Read the finished
      // geometry just after that, still before paint, without forcing its pre-lead layout as well.
      // A restored batch is already on screen underneath the flying cover.
      // A second entrance would measure its destination 6px too low.
      if (source && !restoring && !below && !drawn && !still()) queueMicrotask(() => revealAll(nodes));
      current?.observe(sec); nearIO?.observe(sec); farIO?.observe(sec);
      trim();
      updateSide();
      soon();
    }
    /** A batch's height before it is laid out: the last rendered batch's, scaled by rows; a guess before any. */
    let rowH = 0;
    function batchHeight(count) {
      const live = [...records].reverse().find(r => !r.parked && r.grid && !r.sec.hasAttribute('data-btr-cv'));
      const c = cols(), rows = Math.max(1, Math.ceil((count + (slateLead() ? 3 : 0)) / c));
      if (live) {
        const k = live.grid.querySelectorAll(':scope > :is(.feed-card,.btr-gone-card)').length + (live.grid.querySelector(':scope > [data-btr-hero]') ? 3 : 0);
        const h = live.sec.getBoundingClientRect().height; if (h > 0) rowH = h / Math.max(1, Math.ceil(k / c));
      }
      return Math.round(rows * (rowH || (box?.clientWidth || 1200) / c * .56 + 120));
    }

    /* ---------- recycling: keep the page light however far the reader scrolls ----------
       A batch far from the viewport (farIO) gives up its cards: the section stays as an empty box of exactly the
       same height, so nothing moves, and the card data waits in memory. Coming back within reach (nearIO)
       renders it again, minus whatever the rules hide by now. */
    function park(rec, h, expired = false) {
      if (!h || !rec || rec.parked || !box || box.hasAttribute('hidden') || !rec.sec.isConnected) return;
      const pending = rec.grid.querySelectorAll('.btr-gone-card');
      // A layout shift must not consume the reader's chance to undo. Only these rare sections
      // keep the wider margin, until the reader returns or goes another two screens away.
      if (pending.length && !expired) {
        undoIO ??= new IntersectionObserver(entries => {
          for (const e of entries) if (!e.isIntersecting) {
            undoIO?.unobserve(e.target);
            park(e.target.__btrRec, e.boundingClientRect.height, true);
          }
          trim();
        }, {rootMargin: (4 * innerHeight) + 'px 0px'});
        undoIO.observe(rec.sec);
        return;
      }
      for (const ph of pending) ph.__btrFold?.();
      dropHover(rec.sec);
      if (openMenu && rec.sec.contains(openMenu.more)) closeMenu();
      rec.cards = [...rec.grid.children].map(n => { revealer?.unobserve(n); return n.__btrCard; }).filter(Boolean);
      rec.lead = !!rec.grid.querySelector(':scope > [data-btr-hero]'); // a 2×2 lead: three more cells (reflow)
      rec.sec.style.height = `${h}px`; rec.sec.classList.add('btr-parked'); rec.sec.replaceChildren();
      rec.grid = null; rec.parked = true;
    }
    /** When several parked batches arrive together, take one scroll anchor below the whole group.
     * Each card can change size after a resize or a change of rules. Compensate once, after all writes. */
    function restoreNear(candidates) {
      const pending = candidates.filter(r => r?.parked && r.sec.isConnected);
      if (!pending.length) return;
      let ref = null;
      for (const r of pending) if (r.sec.getBoundingClientRect().bottom <= 0) ref = r.sec.nextElementSibling || sentinel;
      const y = ref?.getBoundingClientRect().top;
      for (const r of pending) unpark(r);
      fillRows(); // the columns may be others than when they were put aside
      if (ref && scrollY > 0) { const d = ref.getBoundingClientRect().top - y; if (Math.abs(d) >= 1) scrollBy({top: d, behavior: 'instant'}); }
    }
    function unpark(rec) {
      const cards = rec.cards.filter(c => undone.has(c) || !hidden(c));
      // Cards hidden since then leave gaps; spare ones complete the batch, like a live batch is topped up.
      while (cards.length < rec.size) { const i = buffer.findIndex(c => !hidden(c)); if (i < 0) break; cards.push(buffer.splice(i, 1)[0]); }
      // A live batch again before it is drawn: its lead and its last row are looked at as it goes in.
      rec.sec.style.height = ''; rec.sec.classList.remove('btr-parked'); rec.parked = false; rec.cards = null;
      fillBatch(rec, cards, true);
      // Facts a rule needs (tags, portrait) that were never looked up for these cards: look them up now.
      if (needsFacts()) enrich(cards).then(sweep).catch(() => {});
    }
    /** Past KEEP_BATCHES the oldest batches are forgotten, data and all; one line says how many. Only batches
     * that are already empty boxes well above the viewport go, and the scroll position is corrected for them. */
    function trim() {
      let n = 0;
      while (records.length - n > KEEP_BATCHES) {
        const r = records[n];
        if (!r.parked || r.sec.getBoundingClientRect().bottom > -innerHeight) break;
        n++;
      }
      if (!n) return;
      const ref = records[n].sec, y = ref.getBoundingClientRect().top;
      for (const r of records.splice(0, n)) { current?.unobserve(r.sec); nearIO?.unobserve(r.sec); farIO?.unobserve(r.sec); visible.delete(r.sec); r.sec.remove(); r.cards = null; }
      dropped += n;
      olderNote();
      const d = ref.getBoundingClientRect().top - y; if (Math.abs(d) >= 1) scrollBy(0, d);
    }
    function olderNote() {
      if (!older) { older = el('div', 'btr-older'); older.setAttribute('role', 'note'); }
      older.textContent = '更早的推荐已收起';
      if (older.parentNode !== list || list.firstChild !== older) list.prepend(older);
    }

    /* ---------- Back, when the browser could not keep the page ----------
       The page loads again: the batches around the reader come back from this tab's sessionStorage (written on pagehide,
       read once, within half an hour), the reader lands on the same card, and loading carries on after them. The first
       screen (batch 1) comes back by home-enhancer.js (btrFlowBatchBack, restoreCards), before this feed mounts. The page
       can write that storage too: only plain fields of a valid BV card are read back, every address is rebuilt. */
    const BACK_KEY = 'btrFlowBack', BACK_TTL = 30 * 60000, BACK_BATCHES = 16;
    function keptBatches() {
      // A section can now be a single row. Saving just the next one used to
      // throw away visible cards and trigger another fetch on every Back.
      // Cover the loader's window plus one section for rounding. Use the
      // remaining space for up to six sections above the first visible one.
      const first = Math.max(0, sectionAt(0));
      const end = Math.min(records.length, first + BACK_BATCHES, Math.max(first, sectionAt(loadBoundary())) + 2);
      return records.slice(Math.max(0, first - 6, end - BACK_BATCHES), end);
    }
    // Measure before the outgoing cover is lifted out of the grid. Reading
    // the same rows after pagehide has unmounted it forces a second layout.
    let departure = null;
    function measureBack(keep) {
      const top = keep[0].sec.getBoundingClientRect().top;
      const g0 = nativeGrid()?.getBoundingClientRect();
      const geo = g0 ? {hs: keep.map(r => Math.round(r.sec.getBoundingClientRect().height)), rel: Math.round(top - g0.top), iw: innerWidth} : {};
      return {keep, top, geo, y: Math.round(scrollY), at: performance.now()};
    }
    function prepareBack(e) {
      departure = null;
      if (e.viewTransition && box && !isLite() && !source && records.length) departure = measureBack(keptBatches());
    }
    function saveBack() {
      const saved = departure;
      departure = null;
      try {
        if (!box || isLite() || source || !records.length) { sessionStorage.removeItem(BACK_KEY); return; }
        const pos = globalThis.__BTR_SLATE__?.feedPosition;
        const same = saved && performance.now() - saved.at < 800 && saved.y === pos?.y &&
          saved.keep.every(r => records.includes(r));
        const {keep, top, geo, y} = same ? saved : measureBack(keptBatches());
        const out = keep.map(r => ({n: r.n, note: r.note, tip: r.tip, theme: r.theme, cards: (r.parked ? r.cards || [] : [...(r.grid?.children || [])].map(n => n.__btrCard)).filter(Boolean).map(backCard).filter(Boolean)}));
        sessionStorage.setItem(BACK_KEY, JSON.stringify({at: Date.now(), path: location.pathname, y, off: Math.round(-top), ...geo, pin: pos?.pin, batches: out}));
      } catch (_) {}
    }
    const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
    const num = v => Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : 0;
    /** The fields a card is drawn and filtered with, and nothing else. */
    function backCard(c) {
      if (!c || !/^BV[0-9A-Za-z]{10}$/.test(String(c.bvid))) return null;
      const title = str(c.title, 180); if (!title) return null;
      const views = str(c.views, 16);
      const viewCount = Number.isFinite(c.viewCount) ? num(c.viewCount) : feed.parseCount(views);
      const cover = onHost(c.cover, ['hdslb.com']) || '', coverBase = onHost(c.coverBase, ['hdslb.com']) || '';
      return {bvid: c.bvid, cid: num(c.cid), aid: num(c.aid), mid: num(c.mid), url: feed.videoUrl(c.bvid), title, cover, coverBase,
        duration: clock(str(c.duration, 12)), author: str(c.author, 60), views, danmaku: str(c.danmaku, 16), date: str(c.date, 24),
        followed: c.followed === true, seconds: Math.max(0, num(c.seconds)), viewCount, pubdate: Math.max(0, num(c.pubdate))};
    }
    /* slate-boot.js flies the picture back into its card on such a Back (returnTo) only when html[data-btr-feed-restore]
       is there at pagereveal, before the first frame, long before the feed can mount. So the snapshot is only looked at
       here, while this script starts (document_start), and the mark is set then; restoreBack() reads it for real and
       takes the mark away once the batches are back (or are not coming). */
    function backSnap(remove) {
      let snap = null;
      try { snap = JSON.parse(sessionStorage.getItem(BACK_KEY) || 'null'); if (remove) sessionStorage.removeItem(BACK_KEY); } catch (_) { return null; }
      const nav = performance.getEntriesByType?.('navigation')?.[0];
      return snap && nav?.type === 'back_forward' && Date.now() - snap.at < BACK_TTL && snap.path === location.pathname && Array.isArray(snap.batches) && snap.batches.length <= BACK_BATCHES ? snap : null;
    }
    // The mark goes once pagereveal has been dispatched: slate-boot.js reads it there (returnTo), and a Back can bring the
    // feed back before the first frame (home-enhancer.js afterReveal says why).
    let revealed = !('onpagereveal' in window) || performance.getEntriesByType('paint').length > 0;
    addEventListener('pagereveal', () => { revealed = true; }, {once: true});
    // The mark is a token list shared with home-enhancer.js ("batch": B 站's first screen); this side owns "feed".
    function mark(on) {
      const h = document.documentElement, v = new Set((h.getAttribute('data-btr-feed-restore') || '').split(/\s+/).filter(Boolean));
      if (on) v.add('feed'); else if (!v.delete('feed')) return;
      if (v.size) h.setAttribute('data-btr-feed-restore', [...v].join(' ')); else h.removeAttribute('data-btr-feed-restore');
    }
    const unmark = () => { mark(false); if (!box) dropDeep(); };
    const restored = () => { if (revealed) unmark(); else requestAnimationFrame(unmark); };
    if (backSnap(false)) {
      mark(true);
      setTimeout(restored, 15000); // never left behind if the feed does not mount on this load (settings changed meanwhile)
    }
    let restoring = false;
    /** The batches around the reader, drawn before B 站 hydrates (home-enhancer.js stage), from the same snapshot restoreBack
     * reads: without them a deep Back showed bare paper until the feed mounted. Sections go where they stood (the grid's top
     * plus the saved offset, each with its saved height), those near the window with their cards, the rest as empty boxes of
     * the same height. restoreBack moves the drawn ones into the feed and takes the stage away in the same task.
     * → the element to put on <html>, or null where nothing can stand in. */
    let deep = null, deepDrawn = null;
    function stageSections() {
      const snap = backSnap(false);
      if (source || isLite() || !snap || !Array.isArray(snap.hs) || snap.hs.length !== snap.batches.length || !Number.isFinite(snap.rel) || Math.abs(num(snap.iw) - innerWidth) > 16) return null;
      const y = num(snap.y), lo = y - innerHeight * .5, hi = y + innerHeight * 1.5;
      const wrap = el('div'), lst = el('div', 'btr-feed-list'), drawn = new Map();
      let top = num(snap.rel);
      snap.batches.forEach((b, k) => {
        const h = Math.max(0, num(snap.hs[k])), n = Math.max(1, Math.min(9999, num(b?.n)));
        const sec = el('section', 'btr-batch'); sec.dataset.batch = String(n);
        const cards = (Array.isArray(b?.cards) ? b.cards : []).slice(0, 48).map(backCard).filter(c => c && !hidden(c));
        if (h && cards.length && top + h > lo && top < hi) {
          const p = batchParts({n, note: str(b.note, 80), tip: str(b.tip, 200), theme: str(b.theme, 40)}, cards, true, 'high');
          sec.append(p.div, p.grid);
          // The lead is laid out once the grid is in the document (the stage is appended in the same task), as a mounted batch's is.
          queueMicrotask(() => { try { if (p.grid.isConnected) globalThis.__BTR_SLATE_HOME__?.lead?.(p.grid); } catch (_) {} });
          drawn.set(n, {sec, grid: p.grid, nodes: p.nodes, bvids: cards.map(c => c.bvid)});
        } else { sec.style.height = `${h}px`; sec.classList.add('btr-parked'); }
        top += h;
        lst.append(sec);
      });
      if (!drawn.size) return null;
      wrap.id = 'btr-flow-feed'; wrap.setAttribute('data-btr-stage', ''); wrap.setAttribute('data-btr-deep', ''); wrap.setAttribute('data-btr-flow-owned', '');
      lst.style.cssText = `position:absolute;left:0;right:0;top:${num(snap.rel)}px`;
      wrap.append(el('style', null, LIGHT_CSS), lst);
      deep = wrap; deepDrawn = drawn;
      return wrap;
    }
    /** The stage of the deeper batches goes (restoreBack, the safety timer, stop): the section nodes moved on are no longer in it. */
    function dropDeep() {
      if (!deep) return;
      deep.remove(); deep = deepDrawn = null;
      document.documentElement.removeAttribute('data-btr-back-stage');
    }
    function restoreBack() {
      const snap = backSnap(true);
      if (!snap) { dropDeep(); restored(); return; }
      nativeSeen();
      restoring = true;
      let first = null;
      for (const b of snap.batches.slice(-BACK_BATCHES)) {
        const cards = (Array.isArray(b?.cards) ? b.cards : []).slice(0, 48).map(backCard).filter(c => c && !seen.has(c.bvid) && !dislikes.has(c.bvid));
        if (!cards.length) continue;
        for (const c of cards) seen.add(c.bvid);
        const n = Math.max(1, Math.min(9999, num(b.n)));
        if (!first && n - 1 - base() > batches) { dropped = n - 1 - base(); batches = dropped; olderNote(); } // the same numbers as before
        const d = deepDrawn?.get(n);
        append(cards, d && d.bvids.length === cards.length && d.bvids.every((v, i) => v === cards[i].bvid) ? d : null, b);
        first = first || records.at(-1)?.sec;
      }
      restoring = false;
      // Drawn sections that were not used (other cards by now) go with the stage; the batches that replace them are in.
      dropDeep();
      restored();
      if (!first) return;
      const land = () => {
        if (snap.pin && globalThis.__BTR_SLATE__?.alignCard?.(snap.pin, box, true)) return;
        scrollTo({top: snap.off >= 0 ? first.getBoundingClientRect().top + scrollY + snap.off : Math.max(0, num(snap.y)), behavior: 'instant'});
      };
      land();
      const asked = performance.now();
      requestAnimationFrame(() => { if (lastUserInput < asked) land(); }); // B 站's grid may still settle above us
    }
    /** The grid got wider, narrower or changed its column count: empty boxes take the height their cards need now. */
    let lastWidth = 0, lastCols = 0, reflowFrame = 0;
    function reflow() {
      reflowFrame = 0;
      const live = records.find(r => !r.parked && r.grid?.firstElementChild && r.sec.getBoundingClientRect().height);
      if (!live || !records.some(r => r.parked)) return;
      // One row: an ordinary card, never the 2×2 lead (two rows and a gap).
      const one = [...live.grid.children].find(n => !n.matches('[data-btr-hero]')) || live.grid.firstElementChild;
      const cell = one.getBoundingClientRect().height, gap = parseFloat(getComputedStyle(live.grid).rowGap) || 0;
      const head = live.grid.getBoundingClientRect().top - live.sec.getBoundingClientRect().top + (source ? 0 : gap), c = cols();
      const y = live.sec.getBoundingClientRect().top;
      for (const r of records) if (r.parked) { const rows = Math.ceil((r.cards.length + (r.lead ? 3 : 0)) / c); r.sec.style.height = `${Math.round(head + rows * cell + Math.max(0, rows - 1) * gap)}px`; }
      // A jump to the top may precede hydration of the new viewport.
      // Never anchor to a distant row from the previous viewport.
      if (scrollY <= 0 || y >= innerHeight) return;
      const d = live.sec.getBoundingClientRect().top - y; if (Math.abs(d) >= 1) scrollBy(0, d);
    }

    let shown = 1, total = 1, told = '';
    // The capsule shows a return-to-top shortcut in the stream and a number for AI topics.
    const slateHome = () => / home /.test(` ${document.documentElement.getAttribute('data-btr-slate') || ''} `);
    function tell() {
      const sig = `${shown}/${total}/${source ? 1 : 0}`;
      if (sig === told) return;
      told = sig;
      document.dispatchEvent(new CustomEvent('btr-feed-batch', {detail: {mode: 'infinite', n: shown, total, theme: source?.label || ''}}));
    }
    /** Hydrate the target before keyboard navigation or an explicit jump. The native scroll can be
     * interrupted by the reader, and respects both the system and extension motion preferences. */
    function jump(n, keyboard = false) {
      const target = records.find(r => r.n === n);
      const behavior = still() ? 'instant' : 'smooth';
      if (target) {
        restoreNear([target]);
        if (keyboard) target.sec.querySelector('.btr-take-no')?.focus({preventScroll: true});
        target.sec.scrollIntoView({behavior, block: 'start'});
      } else if (!source && slateHome()) {
        if (keyboard) nativeGrid()?.querySelector('[data-btr-hero] a[href],.feed-card:not([data-btr-filtered],[data-btr-dup],[data-btr-ad],[hidden]) a[href]')?.focus({preventScroll: true});
        scrollTo({top: 0, behavior});
      } else (host.anchor() || box)?.scrollIntoView({behavior, block: 'start'});
    }
    ACTIONS.batch = (e, button) => {
      const section = button.closest('.btr-batch');
      if (!section) return;
      const prev = button.classList.contains('btr-prev');
      const next = prev ? section.previousElementSibling : section.nextElementSibling;
      const n = next?.__btrRec?.n || (prev && !source ? 1 : 0);
      if (n) jump(n, !e?.detail);
    };
    function updateSide(n) {
      if (n != null) shown = n;
      total = batches + base();
      tell();
    }

    /** Find the last section starting at or above y. Sections never overlap, including parked ones. */
    function sectionAt(y) {
      let lo = 0, hi = records.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (records[mid].sec.getBoundingClientRect().top <= y) lo = mid + 1;
        else hi = mid;
      }
      return lo - 1;
    }
    let lastY = 0;
    function scrolled() {
      menuAlong();
      if (!records.length) return;
      const delta = Math.abs(scrollY - lastY);
      lastY = scrollY;
      if (delta < innerHeight * .18) return;
      fastUntil = performance.now() + 130;
      // A scrollbar drag or Page jump can outrun the intersection callbacks. Hydrate just the
      // destination before the next paint. Ordinary scrolling does no geometry reads here.
      if (delta < innerHeight || !records.some(r => r.parked)) return;
      const from = Math.max(0, sectionAt(0)), to = sectionAt(innerHeight);
      if (to >= from) restoreNear(records.slice(from, to + 1));
    }

    // The batch crossing the middle of the viewport is "current"; above the feed the native grid is batch 1.
    const visible = new Set();
    function track(entries) {
      if (!box) return;
      for (const e of entries) { if (e.isIntersecting && e.target.isConnected) visible.add(e.target); else visible.delete(e.target); }
      let n = 0;
      for (const s of visible) n = Math.max(n, s.__btrRec?.n || 0);
      // Middle of the screen on a divider or skeleton: stay on the last batch that started above it.
      if (!n) n = records[sectionAt(innerHeight / 2)]?.n || 1;
      updateSide(n);
      // A late layout shift (fonts, resized covers) can move the trigger
      // between observation and delivery. The final visible section is an
      // independent wake-up, without probing layout on every scroll event.
      if (n && n === records.at(-1)?.n && !loading && !paused) soon();
    }

    let bottomIO = null, bottomHeight = 0;
    function observeBottom() {
      if (!sentinel || innerHeight === bottomHeight) return;
      bottomHeight = innerHeight;
      bottomIO?.disconnect();
      // CSS percentages in rootMargin resolve against width. Use pixels to match isNear() at any aspect ratio.
      bottomIO = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) round(); },
        {rootMargin: `0px 0px ${bottomMargin(bottomHeight)}px 0px`});
      bottomIO.observe(sentinel);
      // All three thresholds are vertical distances. Percent margins depend on the root's width
      // and can leave portrait layouts underfilled, or retain too many cards on a wide display.
      for (const io of [current, nearIO, farIO, undoIO]) io?.disconnect();
      undoIO = null;
      visible.clear();
      const margin = factor => `${Math.round(bottomHeight * factor)}px 0px`;
      current = new IntersectionObserver(track, {rootMargin: margin(-.45)});
      nearIO = new IntersectionObserver(es => restoreNear(es.filter(e => e.isIntersecting).map(e => e.target.__btrRec)),
        {rootMargin: margin(NEAR)});
      farIO = new IntersectionObserver(es => {
        // Observer heights are from one layout pass. Never measure one batch after emptying another.
        for (const e of es) {
          if (e.isIntersecting) undoIO?.unobserve(e.target);
          else park(e.target.__btrRec, e.boundingClientRect.height);
        }
        trim();
      }, {rootMargin: margin(FAR)});
      for (const r of records) { current.observe(r.sec); nearIO.observe(r.sec); farIO.observe(r.sec); }
    }
    function mount() {
      const anchor = host.anchor();
      if (!anchor) return;
      if (!box) {
        box = el('btr-feed'); box.id = isLite() ? 'btr-flow-fill' : 'btr-flow-feed'; box.dataset.btrFlowOwned = '';
        const style = el('style', null, LIGHT_CSS);
        list = el('div', 'btr-feed-list');
        const uiHost = el('div', 'btr-feed-ui');
        shadow = uiHost.attachShadow({mode: 'open'});
        shadow.append(el('style', null, CSS));
        foot = el('div', 'foot'); foot.setAttribute('role', 'status'); foot.setAttribute('aria-live', 'polite');
        sentinel = el('div', 'btr-sentinel'); sentinel.style.height = '1px';
        shadow.append(foot);
        box.append(style, list, uiHost, sentinel);

        observeBottom();
        lastY = scrollY;
        // Everything the cards need from the page, in one place; nothing is attached per card.
        guarding = true; loadState();
        listen(document, 'pointerdown', menuAway, true);
        listen(window, 'scroll', scrolled, {passive: true});
        for (const t of ['wheel', 'touchmove', 'keydown', 'pointerdown']) listen(window, t, userInput, {capture: true, passive: true});
        listen(window, 'resize', () => { closeMenu(); theme(); observeBottom(); }, {passive: true});
        listen(document, 'pointerover', onOver, {passive: true});
        listen(document, 'pointerout', onOut, {passive: true});
        listen(document, 'pointermove', onMove, {passive: true});
        listen(document, 'click', onLinkClick, true);
        listen(document, 'visibilitychange', () => { if (document.hidden) leave(true); else { fillRows(); round(); } });
        listen(document, 'btr-slate-change', () => setTimeout(fillRows, 0)); // the other look counts its cells differently
        listen(document, 'btr-slate-row', fillRows); // cards, a lead or the columns changed what a last row needs
        listen(document, 'load', onImage, true);
        listen(document, 'error', onImage, true);
        listen(window, 'pageswap', prepareBack, true);
        listen(window, 'pagehide', saveBack);
        status('idle');
        if (box.previousElementSibling !== anchor || !box.isConnected) anchor.after(box);
        theme();
        if (!isLite() && !source) restoreBack();
        if (needsFacts() && rendered().length) refilter().catch(() => {});
      }
      if (box.previousElementSibling !== anchor || !box.isConnected) anchor.after(box);
      theme();
    }

    /* ---------- 换一批 mode: keep B 站's grid at its size ----------
       stock(n), asked for by a press on 换一批, fills the spare buffer with up to n fresh cards through the feed's
       adaptive controller. B 站's 换一换 asks the same API at the same moment and often brings the same videos: when the
       first round leaves fewer than n, one more asks again. topUp(g, need, renew, hold) makes the cards we added to B 站's
       grid number `need`; with `renew` the previous batch's go (the last stay where no fresh card is left). It always
       drops a card of ours that B 站 now shows itself and never adds one this page has shown. `hold` does only that:
       B 站's batch is still coming in. */
    let stockJob = null;
    function stock(n) {
      if (stockJob) return stockJob;
      stockJob = (async () => {
        await loadState();
        const mounted = box;
        if (!mounted || !isLite() || !host.enabled()) return;
        const current = () => box === mounted && box.isConnected && host.enabled() && isLite();
        for (let round = 0; round < 2 && current(); round++) {
          natives(nativeGrid());
          const want = Math.max(0, Math.min(36, n) - buffer.filter(c => !hidden(c)).length);
          if (!want) return;
          const plan = ctl.plan(host.settings().homeInfiniteThreads, 3);
          if (!plan.allowed) return;
          // Ads, live rooms and B 站's own picks come out of every page of 12: ask for half as much again.
          const count = plan.probe ? 1 : Math.max(1, Math.min(3, plan.requests, Math.ceil(want * 1.5 / PAGE)));
          const results = await pool(count, plan.lanes, current);
          for (const r of results) { if (ctl.state() === 'open') break; if (r.ok) ctl.success(); else ctl.failure(r.error?.kind || 'transient', Date.now(), r.error?.wait); }
          saveAdapt();
          if (!current()) return;
          const got = [];
          for (const r of results) if (r.ok) got.push(...fresh(r.items));
          if (got.length && needsFacts()) { await enrich(got); if (!current()) return; }
          for (const c of got) if (!hidden(c)) buffer.push(c); else blockedSince++;
          if (!results.some(r => r.ok)) return; // A failed round is not repeated at once; the controller decides when.
        }
      })().catch(() => {}).finally(() => { stockJob = null; });
      return stockJob;
    }
    function topUp(g, need, renew, hold) {
      // A grid showing a batch of ours (a warm swap, or the screen a Back put back) hides B 站's cards: they are not on
      // screen, so a video B 站 renders there (its loader keeps fetching under a restored screen) never costs the
      // reader a card of ours, and nothing is topped up until B 站's own batch is the screen again (ownOut).
      if (!box || !isLite() || !g?.isConnected || g.hasAttribute('data-btr-own')) return 0;
      const ours = () => [...g.children].filter(n => n.matches('.feed-card[data-btr-fill],.btr-gone-card[data-btr-fill]'));
      let changed = 0;
      const drop = n => { dropHover(n); n.__btrFold?.(); revealer?.unobserve(n); n.remove(); changed++; };
      const live = natives(g);
      for (const n of ours()) if (live.has(n.__btrCard?.bvid)) drop(n);
      if (hold) return changed;
      if (renew) {
        const old = ours(), usable = buffer.filter(c => !hidden(c)).length;
        const keep = new Set(old.filter(n => n.matches('.feed-card')).slice(0, Math.max(0, need - usable)));
        for (const n of old) if (!keep.has(n)) drop(n);
      }
      const have = ours().length, out = [];
      while (have + out.length < need) {
        const i = buffer.findIndex(c => !hidden(c));
        if (i < 0) break;
        // A top-up lands where the reader is looking: its cover loads at once and shows without a fade.
        const data = buffer.splice(i, 1)[0], n = card(data, true, 'high'); n.setAttribute('role', 'listitem'); markFill(n, data); onPage.add(data.bvid); out.push(n);
      }
      if (out.length) { g.append(...out); revealAll(out); }
      return changed + out.length;
    }

    /* ---------- 换一批: build one screen and three spares on intent ---------- */
    const WARM_TTL = 10 * 60000, DECODE_MS = 4000;
    let warmCards = [], warmAt = 0, warmJob = null, warmGen = 0;
    const decoding = new WeakMap();
    const eligible = node => {
      const c = node.__btrCard;
      return c && !hidden(c) && !onPage.has(c.bvid);
    };
    function usableWarm() {
      if (warmCards.length && Date.now() - warmAt > WARM_TTL) dropWarm();
      return warmCards.filter(eligible);
    }
    function warmReady(n) {
      const live = usableWarm();
      return live.slice(0, n).some(x => decoding.has(x)) ? 0 : live.length;
    }
    function decodeCovers(cards) {
      let timer;
      const deadline = new Promise(resolve => { timer = setTimeout(resolve, DECODE_MS); });
      Promise.all(cards.map(node => {
        const cover = node.querySelector('img')?.decode?.().catch(() => {});
        const done = Promise.race([cover, deadline]).then(() => decoding.delete(node));
        decoding.set(node, done);
        return done;
      })).then(() => clearTimeout(timer));
    }
    function dropWarm() {
      // Their videos were never shown: back to the buffer, so a cold press can still use them.
      for (const n of warmCards) { const c = n.__btrCard; if (c && !onPage.has(c.bvid) && Date.now() - warmAt <= WARM_TTL) buffer.push(c); }
      warmCards = []; warmAt = 0;
    }
    function warm(screenSize) {
      if (warmJob) return warmJob;
      const gen = warmGen, n = screenSize() + 3;
      warmJob = (async () => {
        const missing = n - usableWarm().length;
        if (missing > 0) await stock(missing);
        if (!box || !isLite() || gen !== warmGen) return warmReady();
        const built = [], available = usableWarm().length;
        while (available + built.length < n) {
          const i = buffer.findIndex(c => !hidden(c) && !onPage.has(c.bvid));
          if (i < 0) break;
          const data = buffer.splice(i, 1)[0], node = card(data, true, 'low'); node.setAttribute('role', 'listitem'); markFill(node, data);
          built.push(node);
        }
        if (built.length) decodeCovers(built);
        // A spare only blocks the swap when a resize, filter or later press brings it onto the screen.
        while (gen === warmGen) {
          const next = usableWarm().concat(built.filter(eligible)).slice(0, screenSize());
          const waiting = next.map(x => decoding.get(x)).filter(Boolean);
          if (!waiting.length) break;
          await Promise.all(waiting);
        }
        if (gen !== warmGen) {
          buffer.unshift(...built.map(x => x.__btrCard).filter(c => c && !onPage.has(c.bvid)));
          return 0;
        }
        if (!warmCards.length) warmAt = Date.now();
        warmCards.push(...built);
        return usableWarm().length;
      })().catch(() => 0).finally(() => { if (gen === warmGen) warmJob = null; });
      return warmJob;
    }
    /** The screen being built is not waited for any more: it stops before taking cards from the buffer (or puts back the
     * ones it took), and a later warm() starts afresh. */
    function abortWarm() { if (warmJob) { warmGen++; warmJob = null; } }
    /** Put n warm cards in place of what grid g shows now. Returns the cards that went up ([] when none were ready). */
    function swapIn(g, n) {
      if (!box || !isLite() || !g?.isConnected) return [];
      const live = usableWarm(), take = live.slice(0, n);
      if (!take.length) return [];
      warmCards = warmCards.filter(x => !take.includes(x) && live.includes(x));
      if (!warmCards.length) warmAt = 0;
      for (const x of g.querySelectorAll(':scope > [data-btr-fill]')) { dropHover(x); x.__btrFold?.(); revealer?.unobserve(x); x.remove(); }
      for (const x of take) { x.setAttribute('data-btr-own-card', ''); onPage.add(x.__btrCard.bvid); seen.add(x.__btrCard.bvid); }
      if (!g.hasAttribute('data-btr-own')) g.setAttribute('data-btr-own', '');
      g.append(...take);
      return take;
    }
    /** Back to B 站's own cards (it drew a new batch itself, or the feed stops): our swapped-in cards go. */
    function ownOut(g) {
      if (!g) return;
      // Everything of ours in a swapped-in grid belongs to that batch (its cards, a placeholder, a refill's spares).
      for (const x of g.querySelectorAll(g.hasAttribute('data-btr-own') ? ':scope > [data-btr-fill]' : ':scope > [data-btr-own-card]')) { dropHover(x); x.__btrFold?.(); revealer?.unobserve(x); x.remove(); }
      if (g.hasAttribute('data-btr-own')) g.removeAttribute('data-btr-own');
    }
    /** Cards from saved data, built but not placed: the same nodes restoreCards puts in the grid. [] when there is nothing
     * worth restoring or B 站's own cards (whose markup ours copies) are not in the page yet. A Back that the browser did
     * not keep draws them first (home-enhancer.js stage), before B 站 hydrates, and restoreCards moves the very same nodes. */
    const restorable = list => (Array.isArray(list) ? list : []).map(backCard).filter(c => c && !hidden(c));
    const make = cards => cards.map(c => { const x = card(c, true, 'high'); x.setAttribute('role', 'listitem'); markFill(x, c); return x; });
    function built(list) {
      if (source) return [];
      const cards = restorable(list);
      return cards.length < 2 ? [] : make(cards);
    }
    /** Whether card() can copy B 站's own markup yet (a native card is in the page). */
    const nativeReady = () => { nativeHints(); return !!hints; };
    /** Cards from saved data (a Back that the browser did not keep: the 换一批 batch, or 无限下滑's first screen), built at
     * once and swapped in like a warm screen. home-enhancer.js calls it before the feed mounts, so it needs no box. `drawn`
     * are the nodes it drew earlier from the same list (built()): when they are still the same videos they are the ones
     * that go in, so the screen does not change by a pixel. */
    function restoreCards(g, list, drawn) {
      if (source || !g?.isConnected) return [];
      const cards = restorable(list);
      if (cards.length < 2) return [];
      const nodes = drawn?.length === cards.length && drawn.every((x, i) => x.__btrCard?.bvid === cards[i].bvid) ? drawn : make(cards);
      for (const x of g.querySelectorAll(':scope > [data-btr-fill]')) x.remove();
      for (const x of nodes) { x.setAttribute('data-btr-own-card', ''); onPage.add(x.__btrCard.bvid); seen.add(x.__btrCard.bvid); }
      g.setAttribute('data-btr-own', '');
      g.append(...nodes);
      return nodes;
    }

    // What theme() last wrote, and on which native grid: only changed values are written (each write restyles the
    // grid's subtree), and under 场记 none at all: slate-home.css points these names at the --sl-* tokens.
    let themed = null, themedGrid = null;
    function theme() {
      if (!box) return;
      const t = host.theme(), grid = host.columns(), count = cols();
      const palette = t.dark ? ui?.DARK : ui?.LIGHT;
      const v = slateHome() ? {} : {'--btr-text': palette?.text1 || '#18191c', '--btr-muted': palette?.text2 || '#61666d', '--btr-line': palette?.line || '#e3e5e7',
        '--btr-placeholder': t.oled ? '#000' : t.dark ? '#222' : '#f1f2f3',
        '--btr-chip': palette?.['brand-soft'] || 'rgba(251,114,153,.1)', '--btr-menu-bg': t.oled ? '#111' : palette?.bg || '#fff', '--btr-menu-hover': palette?.soft || '#f1f2f3',
        '--btr-feed-accent': palette?.brand || '#fb7299', '--btr-feed-button': palette?.['brand-fill'] || '#d2376f', '--btr-feed-button-hover': palette?.['brand-fill-hover'] || '#bd2d61',
        '--btr-gone': t.oled ? 'rgba(0,0,0,.72)' : t.dark ? 'rgba(24,25,28,.72)' : 'rgba(255,255,255,.72)', '--btr-columns': String(count), '--btr-gap': grid.gap, '--btr-row-gap': grid.rowGap || '20px'};
      const g = nativeGrid(), fresh = g !== themedGrid;
      for (const k of Object.keys(themed || {})) if (!(k in v)) { box.style.removeProperty(k); g?.style.removeProperty(k); }
      for (const [k, val] of Object.entries(v)) { if (themed?.[k] !== val) box.style.setProperty(k, val); if (g && (fresh || themed?.[k] !== val)) g.style.setProperty(k, val); }
      themed = v; themedGrid = g;
      const scheme = slateHome() ? '' : t.dark ? 'dark' : 'light';
      if (box.style.colorScheme !== scheme) box.style.colorScheme = scheme;
      if (skel) skeleton(true);
      const w = box.clientWidth;
      if ((w !== lastWidth || count !== lastCols) && w) { const first = !lastWidth, regrid = count !== lastCols; lastWidth = w; lastCols = count; if (!first && regrid) fillRows(); if (!first && !reflowFrame) reflowFrame = requestAnimationFrame(reflow); }
    }

    function sync() {
      if (!host.enabled()) { stop(); return; }
      // Between 换一批 and 往下刷 the feed starts over: the other mode's cards (top-ups or batches) go with it.
      if (box && (box.id === 'btr-flow-fill') !== isLite()) stop();
      mount();
      box && box.toggleAttribute('hidden', host.hidden());
    }

    function stop() {
      clearTimeout(timer);
      if (!box) return;
      for (const request of pendingFeed) request.abort();
      leave(true); closeMenu(); guarding = false;
      for (const off of offs.splice(0)) off();
      for (const n of rendered()) revealer?.unobserve(n);
      for (const r of records) for (const ph of r.grid?.querySelectorAll('.btr-gone-card') || []) ph.__btrFold?.();
      for (const n of document.querySelectorAll('[data-btr-fill]')) { n.__btrFold?.(); n.remove(); }
      // A swapped-in batch went with them: B 站's own cards are the grid again (switching to 往下刷 must not leave it empty).
      for (const g of document.querySelectorAll('[data-btr-own]')) g.removeAttribute('data-btr-own');
      box.remove(); box = shadow = list = foot = sentinel = skel = older = null;
      for (const io of [current, nearIO, farIO, undoIO, bottomIO]) io?.disconnect();
      bottomHeight = 0;
      current = nearIO = farIO = undoIO = bottomIO = null; cancelAnimationFrame(reflowFrame); reflowFrame = lastWidth = lastCols = 0;
      records = []; dropped = 0; shown = total = 1; fastUntil = 0; visible.clear(); seen.clear(); buffer = []; batches = 0; paused = false; fails = 0; loading = false; stockJob = null;
      warmCards = []; warmAt = 0; themed = themedGrid = null; told = '';
      if (idleT) { (typeof cancelIdleCallback === 'function' ? cancelIdleCallback : clearTimeout)(idleT); idleT = 0; }
      clearTimeout(cooldownT); clearInterval(tickT); clearTimeout(askT); asked = askT = 0; hideToast();
      restored();
    }

    return {sync, stop, attachMore, closeMenu, disliked: bv => dislikes.has(bv), stageSections, dropDeep, theme, prepareSource, setSource, kick, stock, topUp, warm, warmReady, warming: () => !!warmJob, abortWarm, dropWarm, swapIn, ownOut, restoreCards, built, nativeReady, lightCss: () => LIGHT_CSS, jump, note: g => { if (box && isLite() && g?.isConnected) natives(g); }, get source() { return source; }, refilter: changed => { refilter(changed).catch(() => {}); }, fill: () => { try { fillRows(); } catch (_) {} }, get batches() { return batches; },
      get state() { return box ? {source: source?.label || '', loaded: batches + base(), current: shown, paused, loading, rendered: records.filter(r => !r.parked).length, parked: records.filter(r => r.parked).length, dropped, adaptive: {...ctl.snapshot(), state: ctl.state()}} : null; },
      get adaptive() { return ctl; }};
  }

  globalThis.__BTR_HOME_INFINITE__ = {create, stamp, clock};
})();
