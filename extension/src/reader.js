/* 阅读模式: a scrollable sheet. Same-site chapters can join the sheet as the reader approaches the end.
 * Manual navigation remains available when a site must perform sign-in, rendering or purchase.
 *   __BTR_READER__.toggle() · open({auto}) · close() · cover(note) · save(what)
 * Needs reader-core.js, reader-doc.js, save-core.js and save-client.js (the menu and the cards) in the same page. */
(function (root) {
  'use strict';
  if (root.__BTR_READER__ || !root.__BTR_READER_DOC__ || !root.__BTR_SAVE__) return;
  const core = root.__BTR_READER_CORE__, docs = root.__BTR_READER_DOC__, save = root.__BTR_SAVE__, {el} = docs;
  const night = matchMedia('(prefers-color-scheme: dark)'), still = matchMedia('(prefers-reduced-motion: reduce)');
  const send = m => { try { return chrome.runtime.sendMessage(m).catch(() => null); } catch (_) { return Promise.resolve(null); } };

  const PATHS = {
    back: 'm14.5 5.5-6.5 6.5 6.5 6.5', list: 'M8.5 6.5h11M8.5 12h11M8.5 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01', more: 'M6 12h.01M12 12h.01M18 12h.01', next: 'm9.5 5.5 6.5 6.5-6.5 6.5',
    copy: 'M9 9.5A1.5 1.5 0 0 1 10.500 8h7A1.500 1.500 0 0 1 19 9.500v9a1.500 1.500 0 0 1-1.500 1.500h-7A1.500 1.500 0 0 1 9 18.500zM15.500 5.500V5A1.500 1.500 0 0 0 14 3.500H6.500A1.500 1.500 0 0 0 5 5v8.500A1.500 1.500 0 0 0 6.500 15H7', down: 'M12 4v11m0 0-4.200-4.200M12 15l4.200-4.200M5 19.500h14'
  };
  const icon = (n, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path d="${PATHS[n]}"/></svg>`;
  const FACE = {
    sans: ['"BTR Dots","PingFang SC","HarmonyOS Sans SC","Microsoft YaHei UI","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif', 'system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif'],
    serif: ['"Songti SC","Source Han Serif SC","Noto Serif CJK SC","STSong","SimSun",serif', 'Charter,"Iowan Old Style","Source Serif 4",Georgia,"Songti SC","Noto Serif CJK SC",serif'],
    kai: ['"Kaiti SC","STKaiti","LXGW WenKai","KaiTi","BiauKai",serif', '"Iowan Old Style",Palatino,"Palatino Linotype",Georgia,"Kaiti SC","KaiTi",serif']
  };
  const CSS = `:host{all:initial}*{box-sizing:border-box;margin:0}[hidden]{display:none!important}
.r{--snappy:240ms linear(0,.05,.166,.31,.457,.593,.709,.804,.877,.931,.968,.993,1.008,1.016,1.02,1.02,1.018,1.015,1.012,1.009,1.007,1.005,1.003,1.002,1);--soft:360ms linear(0,.043,.146,.276,.41,.535,.644,.734,.806,.861,.903,.934,.956,.972,.982,.99,.995,.998,1,1.001,1.002,1.002,1.002,1.002,1.001,1.001,1.001,1);
--line:color-mix(in srgb,var(--ink) 13%,transparent);--line2:color-mix(in srgb,var(--ink) 22%,transparent);--hover:color-mix(in srgb,var(--ink) 7%,transparent);--sel:color-mix(in srgb,var(--ink) 12%,transparent);
--ui:-apple-system,BlinkMacSystemFont,"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei","Segoe UI",sans-serif;--float:0 0 0 .5px var(--line2),0 24px 48px -20px rgb(20 20 22/.34),0 4px 12px -4px rgb(20 20 22/.14);
position:absolute;inset:0;background:var(--paper);color:var(--ink);font:400 14px/20px var(--ui);-webkit-font-smoothing:antialiased;text-align:left;color-scheme:light;transition:background-color 240ms,color 240ms}
.r.dark{color-scheme:dark}
.r.in{animation:in 220ms ease-out}@keyframes in{from{opacity:0}}
.r.out{opacity:0;transition:opacity 160ms ease-in}
button{all:unset;box-sizing:border-box;font:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
:is(button,a):focus-visible{outline:2px solid var(--ink2);outline-offset:2px;border-radius:6px}
svg{display:block;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.s{position:absolute;inset:0;overflow:auto;overflow-anchor:none;overscroll-behavior:contain;outline:none;scrollbar-width:thin;scrollbar-color:var(--line2) transparent}
.a{width:min(var(--custom-width,calc(var(--w)*var(--fs))),100% - 48px);margin:0 auto;padding:clamp(76px,13vh,132px) 0 40px;font:400 var(--fs)/var(--lh) var(--face);text-autospace:normal;overflow-wrap:anywhere;hanging-punctuation:allow-end}
.a+.a{padding-top:2em;border-top:1px solid var(--line)}
.a:has(+.a) .end,.a:has(+.a) .f{display:none}
.a.up>*{animation:up var(--soft) both}@keyframes up{from{opacity:0;translate:0 10px}}
.src{font:400 13px/20px var(--ui);color:var(--ink3);margin-bottom:14px}.src a{color:inherit;text-decoration:none}.src a:hover{color:var(--ink)}
h1{font-size:1.66em;line-height:1.36;font-weight:600;letter-spacing:.005em;text-wrap:balance}
.novel h1{font-size:1.42em}
.by{font:400 13px/20px var(--ui);color:var(--ink3);margin-top:14px;font-variant-numeric:tabular-nums}
.t{margin-top:2.3em}.t>:first-child{margin-top:0}
.t p{margin:1.05em 0 0;text-wrap:pretty}.zh .t p{text-align:justify;line-break:strict}
.novel .t p{margin-top:.62em;text-indent:2em}.novel .t :is(li,td,th,blockquote,figcaption) p,.novel .t :is(.eq,.vid,.cap){text-indent:0}
.t :is(h1,h2,h3,h4,h5,h6){font-weight:600;line-height:1.45;text-wrap:balance;margin:1.9em 0 0;scroll-margin-top:72px}
.t h1,.t h2{font-size:1.26em}.t h3{font-size:1.13em}.t :is(h4,h5,h6){font-size:1em}.t :is(h1,h2,h3,h4,h5,h6)+*{margin-top:.7em}
.t a{color:inherit;text-decoration:underline;text-decoration-color:var(--line2);text-decoration-thickness:1px;text-underline-offset:.24em;transition:text-decoration-color 150ms}.t a:hover{text-decoration-color:currentColor}
.t :is(ul,ol){margin:1em 0 0;padding-left:1.7em}.t li{margin-top:.42em}.t li::marker{color:var(--ink3);font-variant-numeric:tabular-nums}.t li>:is(p,ul,ol){margin-top:.42em}.t li>p:first-child{margin-top:0}
.t blockquote{margin:1.2em 0 0;padding-left:1.1em;border-left:2px solid var(--line2);color:var(--ink2)}.t blockquote>:first-child{margin-top:0}
.t :is(code,pre){font-family:ui-monospace,"SF Mono",Menlo,"Cascadia Mono",Consolas,monospace}.t code{font-size:.86em;padding:.12em .34em;border-radius:5px;background:var(--well)}
.t pre{margin:1.3em 0 0;padding:14px 16px;border-radius:12px;background:var(--well);overflow:auto;font-size:.8em;line-height:1.65;overflow-wrap:normal;tab-size:4;scrollbar-width:thin}.t pre code{padding:0;background:none;font-size:1em;white-space:pre}
.t figure{margin:1.5em 0 0;text-align:center}.t img{max-width:100%;height:auto;border-radius:8px;vertical-align:middle}.t figure img{display:block;margin:0 auto;max-height:88vh;width:auto;cursor:zoom-in}.t figure img+img{margin-top:10px}
.t img.in{display:inline;border-radius:0;max-height:1.5em;width:auto;margin:0 .1em;vertical-align:-.26em}.t img.tx{max-height:none;vertical-align:middle;margin:0 .15em}.dark .t img.tx{filter:invert(1) hue-rotate(180deg) brightness(.82)}.dark .t img:not(.in){filter:brightness(.88)}
.t figcaption,.t .cap{margin-top:.7em;font:400 13px/20px var(--ui);color:var(--ink3);text-align:center!important}
.t .eq{text-align:center!important;overflow-x:auto;overflow-y:hidden;padding:.2em 0}.t .vid{font:400 14px/22px var(--ui)}
.t .tbl{margin:1.3em 0 0;overflow:auto;scrollbar-width:thin}.t table{border-collapse:collapse;font-size:.84em;line-height:1.6;min-width:100%}.t :is(td,th){padding:.55em .8em;border-top:1px solid var(--line);text-align:left;vertical-align:top;min-width:4.500em}.t tr:last-child>*{border-bottom:1px solid var(--line)}.t th{font-weight:600}
.t hr{border:0;height:1px;background:var(--line);margin:2.4em auto;width:4.500em}.t mark{background:color-mix(in srgb,#ffd54a 42%,transparent);color:inherit;border-radius:3px}.t dt{font-weight:600;margin-top:1em}.t dd{margin:.3em 0 0 1.500em}
.sec{padding-top:2.8em;margin-top:2.8em;border-top:1px solid var(--line);scroll-margin-top:56px}.sec.bare{padding-top:0;margin-top:1.05em;border:0}.t>.sec:first-child{padding-top:0;margin-top:0;border:0}
.who{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:1em;font-family:var(--ui)}.who a{font-size:15px;line-height:22px;font-weight:600;text-decoration:none}.who span{font-size:13px;color:var(--ink3);font-variant-numeric:tabular-nums}
.ask{color:var(--ink2);font-size:.92em;margin-bottom:3em}
.lock{margin-top:2em;padding:18px 20px;border-radius:14px;background:var(--well);display:flex;align-items:center;gap:16px;font:400 14px/22px var(--ui);color:var(--ink2)}.lock span{flex:1}
.pill{flex:none;height:34px;padding:0 14px;border-radius:10px;background:var(--ink);color:var(--paper);font:500 13px/34px var(--ui);transition:opacity 150ms}.pill:hover{opacity:.86}
.say{margin-top:2.6em;padding-top:1.3em;border-top:1px solid var(--line);font-size:.86em;color:var(--ink2)}.say b{display:block;font:400 12px/18px var(--ui);color:var(--ink3);margin-bottom:.3em}
.f{margin-top:3.6em;font-family:var(--ui);font-size:14px;line-height:20px}
.go{display:flex;align-items:center;gap:12px;width:100%;min-height:64px;padding:12px 20px;border-radius:16px;box-shadow:inset 0 0 0 1px var(--line);color:var(--ink);text-decoration:none;transition:background-color 150ms,box-shadow 150ms}.go:hover,.go.ready{background:var(--hover);box-shadow:inset 0 0 0 1px var(--line2)}.go span{flex:1;min-width:0}.go small{display:block;font-size:12px;line-height:18px;color:var(--ink3)}.go b{display:block;font-weight:500;font-size:16px;line-height:24px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.go svg{color:var(--ink3)}
.alt{display:flex;justify-content:center;gap:4px;margin-top:10px}.alt>*{padding:0 12px;height:34px;line-height:34px;border-radius:10px;color:var(--ink2);text-decoration:none;transition:background-color 150ms,color 150ms}.alt>:hover{background:var(--hover);color:var(--ink)}
.wait{text-align:center;color:var(--ink3);font-size:13px}
.end{height:calc(18vh + 40px)}
.fade{position:absolute;inset:auto 0 0;height:64px;pointer-events:none;background:linear-gradient(transparent,var(--paper) 62%)}
.no{position:absolute;inset:auto 0 0;height:30px;display:grid;place-items:center;pointer-events:none;font-size:12px;line-height:16px;color:var(--ink3);font-variant-numeric:tabular-nums}
.bar{position:absolute;inset:0 0 auto;height:52px;display:flex;align-items:center;gap:2px;padding:0 14px;background:color-mix(in srgb,var(--paper) 88%,transparent);backdrop-filter:blur(16px) saturate(1.4);transition:translate var(--soft),opacity 200ms}
.bar.off:not(:focus-within){background:none;backdrop-filter:none;pointer-events:none}
.bar.off:not(:focus-within)>:not(:first-child){visibility:hidden}
.bar.off:not(:focus-within)>button:first-child{pointer-events:auto;background:var(--card);border-radius:50%;box-shadow:0 1px 6px var(--line);opacity:.72}
.bar button,.bar a{display:grid;place-items:center;width:38px;height:38px;border-radius:10px;color:var(--ink2);text-decoration:none;transition:background-color 150ms,color 150ms}.bar :is(button,a):hover,.bar [aria-expanded=true]{background:var(--hover);color:var(--ink)}
.bar .ti{flex:1;min-width:0;padding:0 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;color:var(--ink2);opacity:0;transition:opacity 200ms}.bar.past .ti{opacity:1}
.bar .dots svg{stroke-width:2.8}.bar .aa{font:500 17px/1 var(--ui);letter-spacing:-.02em}.bar .aa i{font-style:normal;font-size:12px}
.set{position:absolute;top:56px;right:14px;width:296px;max-height:calc(100% - 72px);overflow:auto;padding:16px;border-radius:18px;background:var(--card);box-shadow:var(--float);transform-origin:86% 0;animation:pop var(--soft)}@keyframes pop{from{opacity:0;scale:.95}}
.bar .tr{font:600 15px/1 var(--ui)}
.trmenu{display:grid;gap:4px;width:min(284px,calc(100vw - 24px));padding:8px}
.trmenu :is(button,a){display:block;color:var(--ink);text-decoration:none;border-radius:12px;padding:10px 12px;font-size:14px}
.trmenu small{display:block;font:400 12px/18px var(--ui);color:var(--ink3);margin-top:4px}
.trmenu :is(button,a):hover{background:var(--hover)}
.t .translated{font:400 .96em/1.8 var(--ui);color:var(--ink2);border-left:2px solid var(--line2);margin:.45em 0 1em;padding-left:.85em;text-align:start;text-indent:0}
.set.out{opacity:0;scale:.98;transition:opacity 120ms ease-in,scale 120ms ease-in}
.row{display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:36px}.row+.row{margin-top:10px}.row>span{font-size:13px;color:var(--ink2);flex:none}
.seg{position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;width:204px;padding:2px;border-radius:10px;background:var(--well)}.seg i{position:absolute;inset:2px auto 2px 2px;width:calc((100% - 4px)/3);border-radius:8px;background:var(--card);box-shadow:0 0 0 .5px var(--line2),0 1px 2px rgb(20 20 22/.1);transform:translateX(calc(var(--i)*100%));transition:transform var(--snappy)}
.dark :is(.seg,.siz){background:color-mix(in srgb,#000 24%,var(--card))}.dark .seg i{background:var(--sel)}.seg button{position:relative;display:grid;place-items:center;height:32px;border-radius:8px;font-size:14px;color:var(--ink2);transition:color 150ms}.seg button:is(:hover,[aria-checked=true]){color:var(--ink)}
.siz{display:flex;align-items:center;width:204px;border-radius:10px;background:var(--well);padding:2px}.siz button{flex:1;height:32px;display:grid;place-items:center;border-radius:8px;color:var(--ink);transition:background-color 150ms}.siz button:hover{background:var(--hover)}.siz button:active{background:var(--sel)}.siz button:disabled{opacity:.35;pointer-events:none}.siz output{width:44px;text-align:center;font-size:13px;color:var(--ink2);font-variant-numeric:tabular-nums}
.pap{display:flex;justify-content:space-between;padding:4px 2px 2px}.pap button{position:relative;width:40px;height:40px;border-radius:50%;box-shadow:inset 0 0 0 1px var(--line2);display:grid;place-items:center;font:400 14px/1 "Songti SC","SimSun",serif;transition:scale var(--snappy)}.pap button:hover{scale:1.06}.pap button[aria-checked=true]::after{content:"";position:absolute;inset:-4px;border-radius:50%;box-shadow:0 0 0 1.500px var(--ink)}
.sw{position:relative;width:38px;height:22px;border-radius:99px;background:var(--line2);transition:background-color 150ms}.sw::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgb(0 0 0/.24);transition:transform var(--snappy)}.sw[aria-checked=true]{background:var(--ink)}.sw[aria-checked=true]::after{transform:translateX(16px)}.dark .sw[aria-checked=true]::after{background:var(--paper)}
.adjust{display:flex;width:204px;align-items:center;gap:10px}.adjust input{min-width:0;flex:1;accent-color:var(--ink2);cursor:pointer}.adjust output{width:40px;text-align:right;font-size:13px;font-variant-numeric:tabular-nums}
.seg.custom i{opacity:0}
.set hr{border:0;height:1px;background:var(--line);margin:12px 0}
.toc{position:absolute;right:0;top:50%;translate:0 -50%;padding:12px 16px 12px 28px;display:flex;flex-direction:column;align-items:flex-end;gap:9px;max-height:70%;overflow:hidden;transition:opacity 160ms}.toc s{display:block;height:2px;width:16px;border-radius:1px;background:var(--line2);transition:background-color 150ms,width var(--snappy)}.toc s.sub{width:9px}.toc s.on{background:var(--ink)}
.tl{position:absolute;right:14px;top:50%;translate:0 -50%;width:min(300px,calc(100vw - 28px));max-height:min(72%,560px);overflow:auto;padding:8px;border-radius:18px;background:var(--card);box-shadow:var(--float);transform-origin:100% 50%;animation:pop var(--soft);scrollbar-width:thin}
.tl button{display:flex;gap:10px;align-items:baseline;width:100%;padding:7px 10px;border-radius:9px;font-size:13px;line-height:20px;color:var(--ink2)}.tl button:hover{background:var(--hover);color:var(--ink)}.tl button.on{color:var(--ink);font-weight:500}.tl button b{flex:1;min-width:0;font-weight:inherit;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.tl button.sub{padding-left:24px}.tl button span{flex:none;font-size:12px;color:var(--ink3);font-variant-numeric:tabular-nums}
.tip{position:absolute;left:50%;bottom:44px;translate:-50% 0;display:flex;align-items:center;gap:4px;padding:0 6px 0 16px;min-height:40px;border-radius:14px;background:var(--card);box-shadow:var(--float);font-size:13px;color:var(--ink);animation:up var(--soft);white-space:nowrap}.tip:not(:has(button)){padding-right:16px}.tip button{height:30px;padding:0 10px;border-radius:9px;font-weight:500}.tip button:hover{background:var(--hover)}.tip.out{opacity:0;transition:opacity 160ms}
.z{position:absolute;inset:0;display:grid;place-items:center;padding:28px;background:var(--paper);cursor:zoom-out;animation:in 160ms}.z img{max-width:100%;max-height:calc(100vh - 56px);border-radius:6px}
.cv{position:absolute;inset:0;display:grid;place-content:center;gap:8px;text-align:center;color:var(--ink3);font-size:13px;opacity:0;animation:late 300ms 500ms forwards}.cv b{font:600 20px/30px var(--face);color:var(--ink2)}@keyframes late{to{opacity:1}}
@media (max-width:720px){.a{width:calc(100% - 40px);padding-top:76px}.toc{display:none}.bar{padding:0 8px}.set{right:8px}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:1ms!important;animation-delay:0s!important;transition:none!important}}
@media (forced-colors:active){.go,.set,.tl,.tip,.pill{border:1px solid CanvasText}}
@media print{.bar,.fade,.no,.toc,.f{display:none}}`;

  /** 苹方 sets …… on the baseline, where Chinese wants it in the middle: that one sign comes from another system font. */
  let dots = null;
  function middleDots() {
    if (dots || typeof FontFace !== 'function' || !/Mac/.test(navigator.platform)) return;
    dots = new FontFace('BTR Dots', 'local("HiraginoSansGB-W3"),local("STHeitiSC-Light")', {unicodeRange: 'U+2026'});
    dots.load().then(f => document.fonts.add(f), () => {});
  }

  let st = null;      // what is open: {h, sr, r, doc, …}
  let set = core.settings();
  const load = async () => { try { set = core.settings((await chrome.storage.sync.get('reader')).reader); } catch (_) { /* the extension was updated: the normal look */ } };
  const keepSettings = () => { try { chrome.storage.sync.set({reader: set}).catch(() => {}); } catch (_) { /* same */ } };
  const paper = () => core.PAPERS[core.paperOf(set, night.matches)];
  const nightfall = () => { dress(); st?.set?.paint(); };

  /* ---------- the sheet ---------- */
  function sheet() {
    const h = el('btr-reader'), sr = h.attachShadow({mode: 'open'}), r = el('div', 'r'), style = el('style');
    h.popover = 'manual'; h.dataset.btrFlowOwned = '';
    // 网页深色 (web-dark.js) recolours every open shadow root it finds from this world. The sheet has its own papers.
    Object.defineProperty(h, 'shadowRoot', {value: null});
    h.style.cssText = 'all:initial;position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;overflow:hidden;z-index:2147483646';
    style.textContent = CSS; sr.append(style, r);
    // The page's own scrollbar goes for as long as the sheet is there.
    const lock = el('style'); lock.textContent = 'html{overflow:hidden!important}'; h.append(lock);
    st = {h, sr, r, doc: null, stop: new AbortController()};
    middleDots(); dress();
    document.documentElement.append(h); root.__BTR_READER_ENTRY__?.();
    try { h.showPopover(); } catch (_) { /* no popover: the z-index has to do */ }
    const {signal} = st.stop;
    // What is typed or scrolled here is not the page's.
    for (const t of ['keydown', 'keyup', 'keypress', 'wheel', 'click', 'mousedown', 'mouseup', 'pointerdown', 'copy']) h.addEventListener(t, e => e.stopPropagation(), {passive: true});
    night.addEventListener('change', nightfall, {signal});
    return st;
  }
  function dress() {
    if (!st) return;
    const p = paper(), {r} = st, zh = st.doc ? st.doc.zh : true;
    for (const k of ['paper', 'ink', 'ink2', 'ink3', 'card', 'well']) r.style.setProperty(`--${k}`, p[k]);
    r.classList.toggle('dark', p.dark);
    r.style.setProperty('--fs', `${set.size}px`); r.style.setProperty('--lh', core.LEADING[set.leading] - (zh ? 0 : .14)); r.style.setProperty('--w', core.WIDTH[set.width] + (zh ? 0 : 1)); r.style.setProperty('--face', FACE[set.face][zh ? 0 : 1]);
    if (set.widthPct) r.style.setProperty('--custom-width', set.widthPct + '%');
    else r.style.removeProperty('--custom-width');
    if (st.doc?.original) lend(st.doc.original);
  }
  /** Before the text is there: the paper, so that the page never flashes between two chapters. */
  function cover(note = '') {
    if (st) return;
    sheet();
    const c = el('div', 'cv');
    if (note) c.append(Object.assign(el('b'), {textContent: note}));
    st.r.append(c);
    // The paper is there before the text: Esc gives the page back.
    addEventListener('keydown', e => {
      if (e.key !== 'Escape' || !st || st.doc) return;
      e.preventDefault(); e.stopPropagation(); quit = true; close(true);
      try { sessionStorage.setItem('btr-reader-left', core.route(location.href).key); } catch (_) { /* a page without storage */ }
    }, {capture: true, signal: st.stop.signal});
  }

  /* ---------- text the page alone can draw ---------- */
  const lent = new WeakMap();
  /** The page's own node stands in the sheet: its letters keep the font and the order the page gives them. */
  function lend(node) {
    if (!lent.has(node)) {
      lent.set(node, {mark: document.createComment('btr'), css: node.style.cssText, font: getComputedStyle(node.querySelector('p') || node).fontFamily});
      node.before(lent.get(node).mark);
      // The counts of comments that stand between the paragraphs stay behind.
      const quiet = el('style'); quiet.textContent = 'btr-reader>[slot=text] .review{display:none!important}btr-reader>[slot=text] p{margin:.7em 0 0!important}';
      node.slot = 'text'; st.h.append(quiet, node);
    }
    const p = paper(), put = (k, v) => node.style.setProperty(k, v, 'important');
    put('font-family', lent.get(node).font); put('font-size', `${set.size}px`); put('line-height', String(core.LEADING[set.leading])); put('color', p.ink); put('margin', '0'); put('padding', '0'); put('background', 'none'); put('width', 'auto'); put('max-width', 'none');
  }
  function giveBack(node) {
    const l = lent.get(node);
    if (!l) return;
    node.removeAttribute('slot'); node.style.cssText = l.css; lent.delete(node);
    if (l.mark.isConnected) l.mark.replaceWith(node); else node.remove();
  }

  /* ---------- the text ---------- */
  const button = (cls, html, label, run) => { const b = el('button', cls); b.type = 'button'; if (html) b.innerHTML = html; if (label) { b.title = label; b.setAttribute('aria-label', label.replace(/（.*）$/, '')); } b.addEventListener('click', run); return b; };
  const put = (tag, cls, text) => Object.assign(el(tag, cls), {textContent: text});
  function section(s, i) {
    const box = el('section', `sec${st.doc.plain ? ' bare' : ''}`);
    box.dataset.i = i;
    if (s.name) { const w = el('div', 'who'), a = put('a', '', s.name); a.href = s.url; w.append(a); if (s.note) w.append(put('span', '', s.note)); box.append(w); }
    box.append(...s.blocks);
    if (s.locked) box.append(lock(s.locked));
    return box;
  }
  function lock(text) { const l = el('div', 'lock'); l.append(put('span', '', text), button('pill', '', '', () => close())); l.lastChild.textContent = '回原网页'; return l; }

  function article(doc) {
    const a = el('article', `a ${doc.kind} ${doc.zh ? 'zh' : 'en'}`), t = el('div', 't'), f = el('footer', 'f');
    const src = el('p', 'src'), up = el('a');
    up.href = doc.contents || doc.url; up.textContent = doc.book ? `${doc.site} · ${doc.book}` : doc.site; src.append(up);
    const by = [doc.author, doc.date, core.lengthOf(doc.size) && doc.kind !== 'answers' ? core.lengthText(doc.size) : '', core.lengthOf(doc.size) > 300 && doc.kind !== 'answers' ? `约 ${core.minutes(doc.size)} 分钟` : '', doc.total > 1 ? `${doc.total} 个回答` : ''].filter(Boolean);
    a.append(src);
    if (!doc.plain) a.append(put('h1', '', doc.title));
    if (by.length) a.append(put('p', 'by', by.join(' · ')));
    if (doc.original) { const slot = el('slot'); slot.name = 'text'; t.append(slot); }
    else if (doc.sections) { if (doc.blocks.length) { const q = el('div', 'ask'); q.append(...doc.blocks); t.append(q); } t.append(...doc.sections.map(section)); }
    else t.append(...doc.blocks);
    a.append(t);
    if (doc.locked) a.append(lock(doc.locked));
    if (doc.after) { const n = el('div', 'say'); n.append(put('b', '', '作者的话'), put('p', '', doc.after)); a.append(n); }
    a.append(f, el('div', 'end'));
    return {a, t, f, doc};
  }
  function render(doc) {
    st.doc = doc; root.__BTR_READER_ENTRY__?.(true);
    const {r, h, stop: {signal}} = st, s = el('div', 's'), first = article(doc);
    if (!r.querySelector('.cv')) r.classList.add('in');
    r.replaceChildren(); h.lang = doc.lang || document.documentElement.lang || '';
    s.tabIndex = 0;
    first.a.classList.add('up');
    s.append(first.a);
    Object.assign(st, first, {s, chapters: [first], originKey: doc.key, visited: new Set([doc.key]), no: el('div', 'no')});
    r.append(s, el('div', 'fade'), st.no);
    foot(); bar(); dress(); rail();
    s.focus({preventScroll: true});
    s.addEventListener('scroll', moved, {passive: true, signal});
    h.addEventListener('keydown', keys, {signal});
    s.addEventListener('click', e => { const img = e.target.closest?.('figure img'); if (img) zoom(img); }, {signal});
    back();
    if (doc.watch) follow(doc.watch);
    if (doc.more) grow();
    moved();
  }

  function foot() {
    const {f, doc} = st.chapters.at(-1);
    st.go = null;
    f.replaceChildren();
    if (doc.next && doc.turns) {
      const n = el('a', 'go'), box = el('span');
      n.href = doc.next.href; box.append(put('small', '', doc.next.label), put('b', '', doc.next.title || '继续读')); n.append(box); n.insertAdjacentHTML('beforeend', icon('next'));
      n.addEventListener('click', e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go('next', doc); });
      f.append(n); st.go = n;
    }
    const alt = el('div', 'alt'), link = (text, href, run) => { const l = put(href ? 'a' : 'button', '', text); if (href) l.href = href; if (run) l.addEventListener('click', e => { if (href && (e.metaKey || e.ctrlKey)) return; e.preventDefault(); run(); }); alt.append(l); };
    if (doc.turns) { if (doc.prev) link(doc.prev.label, doc.prev.href, () => go('prev', doc)); if (doc.contents) link('目录', doc.contents); }
    else if (!doc.more) { if (!doc.original) { link('复制正文', '', copy); link('存为 Markdown', '', () => store('md')); } link('看原网页', '', () => close()); }
    if (doc.more) f.append(st.wait = put('p', 'wait', ''));
    if (alt.childElementCount) f.append(alt);
  }

  /* ---------- the bar ---------- */
  function bar() {
    const b = el('div', 'bar'), {doc} = st;
    b.append(button('', icon('back'), '回原网页（Esc）', () => close()), put('span', 'ti', doc.book ? `${doc.title} · ${doc.book}` : doc.title));
    if (doc.contents) { const a = el('a'); a.href = doc.contents; a.title = '目录'; a.setAttribute('aria-label', '目录'); a.innerHTML = icon('list'); b.append(a); }
    st.aa = button('aa', '<span><i>A</i>A</span>', '字号和纸色', () => settings()); st.aa.setAttribute('aria-expanded', 'false');
    const more = button('dots', icon('more'), '复制和保存', () => {
      const n = docs.pictures(st.doc).length, no = st.doc.original;
      save.menu(more, no ? [{icon: 'warn', label: '这一章做了防复制处理，存不下来', run() {}}] : [
        {icon: 'text', label: '复制正文', note: 'Markdown', run: copy},
        {icon: 'down', label: '存为 Markdown', note: '', run: () => store('md')},
        ...(n ? [{icon: 'image', label: '连图片一起存', note: `${n} 张`, run: () => store('all')}] : [])
      ], {title: ''});
    });
    if (!doc.original) {
      st.tr = button('tr', '译', '翻译', () => {
        if (st.translation) stopTranslation();
        else translationMenu(!st.trmenu);
      });
      st.tr.setAttribute('aria-expanded', 'false'); b.append(st.tr);
    }
    b.append(st.aa, more);
    st.bar = b; st.r.append(b);
    st.r.addEventListener('pointerdown', e => {
      if (st.trmenu && !e.composedPath().includes(st.trmenu) && !e.composedPath().includes(st.tr)) translationMenu(false);
      if (st.set && !e.composedPath().includes(st.set) && !e.composedPath().includes(st.aa)) settings(false);
    }, {signal: st.stop.signal});
    st.r.addEventListener('pointermove', e => { if (e.clientY < 72) b.classList.remove('off'); }, {passive: true, signal: st.stop.signal});
  }

  // Translation is opt-in. Keep every source block intact for Markdown, selection and reading positions.
  function translationMenu(show) {
    st.trmenu?.remove(); st.trmenu = null;
    st.tr?.setAttribute('aria-expanded', show);
    if (!show) return;
    settings(false);
    const w = st.trmenu = el('div', 'set trmenu'), doc = st.doc;
    const code = (doc.lang || '').split('-')[0].toLowerCase();
    const source = /^[a-z]{2,3}$/.test(code) && code !== 'zh' ? code : 'en';
    const local = button('', '', '中外文对照', () => { translationMenu(false); translate(source); });
    local.append(put('b', '', '原文与中文对照'), put('small', '', root.Translator?.create
      ? (source === 'en' ? '英文' : source) + ' → 简体中文 · 首次可能需下载语言包' : '此浏览器暂不支持本地翻译'));
    local.disabled = !root.Translator?.create;
    const ms = button('ms', '', '微软翻译', e => {
      if (!e.isTrusted || ms.disabled) return;
      if (!ms.hasAttribute('data-ready')) { send({type: 'reader-ms-settings'}); return; }
      translationMenu(false); translate(source, true);
    });
    ms.disabled = true;
    ms.append(put('b', '', '微软翻译 · 中外文对照'), put('small', '', '正在检查设置…'));
    send({type: 'reader-ms-status'}).then(r => {
      if (!ms.isConnected) return;
      ms.toggleAttribute('data-ready', !!r?.configured);
      ms.lastChild.textContent = r?.configured ? '将进入视野的正文段落发给微软，使用你的 Azure 额度' : '先在设置中配置 Azure Translator';
      ms.disabled = false;
    });
    const google = put('a', '', '用 Google 翻译打开网页');
    const url = new URL('https://translate.google.com/translate');
    url.search = new URLSearchParams({sl: 'auto', tl: 'zh-CN', u: doc.url}).toString();
    google.href = url.href; google.target = '_blank'; google.rel = 'noopener noreferrer';
    google.append(put('small', '', '新标签页打开，会将本页网址发送给 Google'));
    w.setAttribute('role', 'dialog'); w.setAttribute('aria-label', '翻译');
    w.append(local, ms, google); st.r.append(w);
    (local.disabled ? google : local).focus({preventScroll: true});
  }
  function stopTranslation(anchor) {
    const job = st.translation;
    translationMenu(false);
    if (!job) return;
    // A scroll into another chapter has already moved past the old text.
    // Keep the next chapter in place as translated lines above it disappear.
    const at = anchor ? anchor.getBoundingClientRect().top : place();
    job.abort(); st.translation = null;
    st.t.querySelectorAll('.translated').forEach(n => n.remove());
    st.tr.textContent = '译'; st.tr.title = '翻译'; st.tr.setAttribute('aria-label', '翻译');
    if (anchor) st.s.scrollTop += anchor.getBoundingClientRect().top - at;
    else seat(at);
  }
  function microsoft(signal) {
    const port = chrome.runtime.connect({name: 'btr-reader-ms'});
    let pending, disconnected = false;
    function cancel() { disconnected = true; pending?.reject(new Error('network')); pending = null; }
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; cancel(); });
    port.onMessage.addListener(r => {
      if (r.lines) pending?.resolve(r.lines);
      else pending?.reject(new Error(r.error || 'network'));
      pending = null;
    });
    signal.addEventListener('abort', () => { cancel(); port.disconnect(); }, {once: true});
    const request = texts => new Promise((resolve, reject) => {
      if (disconnected) { reject(new Error('network')); return; }
      pending = {resolve, reject}; port.postMessage(texts);
    });
    // Work in short batches to avoid one HTTP request per sentence, including for
    // very long paragraphs. A split must never cut a surrogate pair.
    return async texts => {
      const results = [];
      for (let i = 0; i < texts.length;) {
        const group = [];
        let n = 0;
        while (i < texts.length && texts[i].length <= 4000 && n + texts[i].length <= 8000) {
          n += texts[i].length; group.push(texts[i++]);
        }
        if (group.length) results.push(...await request(group));
        else {
          let part = texts[i++], line = '';
          while (part) {
            const end = part.length > 4000 && /[\uD800-\uDBFF]/.test(part[3999]) ? 3999 : 4000;
            line += (await request([part.slice(0, end)]))[0]; part = part.slice(end);
          }
          results.push(line);
        }
      }
      return results;
    };
  }
  async function translate(sourceLanguage, cloud = false) {
    const mine = st, job = mine.translation = new AbortController(), {signal} = job;
    mine.tr.textContent = '停'; mine.tr.title = '关闭翻译'; mine.tr.setAttribute('aria-label', '关闭翻译');
    const cancel = () => job.abort();
    mine.stop.signal.addEventListener('abort', cancel, {once: true});
    signal.addEventListener('abort', () => mine.stop.signal.removeEventListener('abort', cancel), {once: true});
    try {
      tip(cloud ? '正在请求微软翻译…' : '正在准备本地翻译…');
      let convert;
      if (cloud) convert = microsoft(signal);
      else {
        const translator = await root.Translator.create({sourceLanguage, targetLanguage: 'zh', signal});
        if (signal.aborted) { translator.destroy(); return; }
        signal.addEventListener('abort', () => translator.destroy(), {once: true});
        convert = async texts => [await translator.translate(texts[0], {signal})];
      }
      const blocks = [...mine.t.querySelectorAll('p,h2,h3,h4,li,figcaption')].filter(n =>
        !n.closest('pre,code,.eq,.who') && !n.querySelector('p,ul,ol,math,.tex') && docs.words(n).length > 1);
      if (!blocks.length) throw new Error('no text');
      // Work outward from the reader's current paragraph. Recheck the queue after every await.
      const queue = new Set();
      let working = false;
      async function drain() {
        if (working) return;
        working = true;
        try {
          while (queue.size && !signal.aborted) {
            const batch = [];
            for (const n of queue) {
              queue.delete(n);
              if (n.isConnected) batch.push(n);
              if (batch.length === (cloud ? 8 : 1)) break;
            }
            if (!batch.length) continue;
            const lines = await convert(batch.map(n => docs.words(n)));
            if (signal.aborted || st !== mine) return;
            const at = place();
            batch.forEach((n, i) => {
              observer.unobserve(n); queue.delete(n);
              if (!n.isConnected) return;
              const line = put('div', 'translated', lines[i]);
              line.lang = 'zh-Hans'; n.after(line);
            });
            seat(at);
          }
        } catch (e) { failed(e); }
        finally { working = false; }
      }
      const observer = new IntersectionObserver(entries => {
        for (const e of entries) if (e.isIntersecting) queue.add(e.target); else queue.delete(e.target);
        if (!signal.aborted) drain();
      }, {root: mine.s, rootMargin: cloud ? '0px' : '400px 0px'});
      signal.addEventListener('abort', () => { observer.disconnect(); queue.clear(); }, {once: true});
      blocks.forEach(n => observer.observe(n));
      tip('中文译文显示在原文下方');
    } catch (e) { failed(e); }
    function failed(e) {
      if (signal.aborted || st !== mine) return;
      stopTranslation(); translationMenu(true);
      const errors = {config: '请先配置微软翻译并授权', quota: '微软翻译额度或请求频率已达限制', key: '请检查微软翻译密钥和区域'};
      tip(cloud ? errors[e?.message] || '微软翻译暂不可用，请稍后重试' : '本地翻译不可用，可选择其他翻译方式');
    }
  }

  /* ---------- 字号和纸色 ---------- */
  function settings(show = !st.set) {
    if (!show) { const w = st.set; if (!w) return; st.set = null; st.aa.setAttribute('aria-expanded', 'false'); if (still.matches) w.remove(); else { w.classList.add('out'); setTimeout(() => w.remove(), 130); } return; }
    translationMenu(false);
    const w = el('div', 'set'), change = patch => { const at = place(); set = {...set, ...patch}; dress(); keepSettings(); seat(at); paint(); };
    w.setAttribute('role', 'dialog'); w.setAttribute('aria-label', '字号和纸色');
    const row = (label, node) => { const r = el('div', 'row'); r.append(put('span', '', label), node); w.append(r); return r; };
    const size = el('div', 'siz'), out = el('output'), less = button('', '<span style="font-size:13px">A</span>', '小一点（-）', () => change({size: Math.max(core.SIZE.min, set.size - 1)})), more = button('', '<span style="font-size:20px">A</span>', '大一点（+）', () => change({size: Math.min(core.SIZE.max, set.size + 1)}));
    size.append(less, out, more); row('字号', size);
    const segs = [], seg = (label, key, options) => {
      const s = el('div', 'seg'); s.setAttribute('role', 'radiogroup'); s.setAttribute('aria-label', label); s.append(el('i'));
      for (const [v, html, name] of options) { const b = button('', html, name, () => change(key === 'width' ? {width: v, widthPct: 0} : {[key]: v})); b.setAttribute('role', 'radio'); b.dataset.v = v; s.append(b); }
      s.addEventListener('keydown', e => { const d = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key], l = [...s.querySelectorAll('button')], i = l.indexOf(e.target); if (!d || i < 0) return; e.preventDefault(); e.stopPropagation(); const b = l[(i + d + l.length) % l.length]; b.click(); b.focus(); });
      segs.push([s, key]); row(label, s);
    };
    const lines = gap => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 ${12 - gap}h14M5 12h14M5 ${12 + gap}h14"/></svg>`, wide = x => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M${x} 7h${24 - 2 * x}M${x} 12h${24 - 2 * x}M${x} 17h${24 - 2 * x}"/></svg>`;
    seg('字体', 'face', ['sans', 'serif', 'kai'].map((v, i) => [v, `<span style='font-family:${FACE[v][0]}'>${['黑体', '宋体', '楷体'][i]}</span>`, '']));
    seg('行距', 'leading', [['s', lines(3.6), '紧'], ['m', lines(5), '适中'], ['l', lines(6.8), '松']]);
    seg('版宽', 'width', [['s', wide(8), '窄'], ['m', wide(5.5), '适中'], ['l', wide(3), '宽']]);
    const adjust = el('div', 'adjust'), slider = el('input'), pct = el('output');
    Object.assign(slider, {type: 'range', min: 20, max: 100, step: 1});
    slider.setAttribute('aria-label', '屏幕宽度占比');
    slider.addEventListener('input', () => {
      const at = place();
      set = {...set, widthPct: Number(slider.value)};
      dress(); seat(at); paint();
    });
    slider.addEventListener('change', keepSettings);
    adjust.append(slider, pct); row('微调', adjust);
    w.append(el('hr'));
    const pap = el('div', 'pap'); pap.setAttribute('role', 'radiogroup'); pap.setAttribute('aria-label', '纸色');
    for (const [k, p] of Object.entries(core.PAPERS)) { const b = button('', '文', p.label, () => change(core.pickPaper(set, k, night.matches))); b.setAttribute('role', 'radio'); b.dataset.v = k; b.style.cssText = `background:${p.paper};color:${p.ink}`; pap.append(b); }
    w.append(pap);
    const sw = button('sw', '', '跟随系统的深浅', () => change({mode: set.mode === 'auto' ? (night.matches ? 'night' : 'day') : 'auto'})); sw.setAttribute('role', 'switch');
    const r = row('跟随系统的深浅', sw); r.style.marginTop = '10px';
    const continuous = button('sw', '', '自动续章', () => {
      change({continuous: !set.continuous});
      if (!set.continuous) st.fetching?.abort();
      else { st.failed = ''; st.chapters.at(-1).f.querySelector('.wait')?.remove(); moved(); }
    });
    continuous.setAttribute('role', 'switch');
    if (st.doc.kind === 'novel') row('自动续章', continuous);
    const pin = button('sw', '', '在此站显示阅读按钮', async () => {
      const on = pin.getAttribute('aria-checked') !== 'true', got = await send({type: 'reader-button', on});
      if (got?.ok) pin.setAttribute('aria-checked', on);
      else tip('请在扩展面板中授权这个网站');
    });
    pin.setAttribute('role', 'switch'); pin.setAttribute('aria-checked', 'false');
    const hold = button('sw', '', '在这个网站自动打开', async () => {
      const on = hold.getAttribute('aria-checked') !== 'true', got = await send({type: 'reader-always', on});
      if (got?.ok) { hold.setAttribute('aria-checked', on); if (!st?.set) tip(on ? '以后这里的文章都直接用阅读模式打开' : '以后先看原网页'); }
      else if (!got?.refused) tip('点浏览器右上角的扩展图标，在那里打开');
    });
    hold.setAttribute('role', 'switch'); hold.setAttribute('aria-checked', 'false');
    if (location.protocol === 'https:' && !/(?:^|\.)bilibili\.com$/.test(location.hostname)) {
      row('在此站显示阅读按钮', pin);
      row('在这个网站自动打开', hold);
    }
    chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}}).then(s => {
      const enabled = s.universalSites.includes(location.origin), flags = s.universalSiteFlags[location.origin];
      hold.setAttribute('aria-checked', enabled && flags?.reader === true);
      pin.setAttribute('aria-checked', enabled && core.showButton(location.origin, flags));
    }, () => {});
    function paint() {
      out.textContent = set.size; less.disabled = set.size <= core.SIZE.min; more.disabled = set.size >= core.SIZE.max;
      for (const [s, key] of segs) {
        const custom = key === 'width' && !!set.widthPct;
        s.classList.toggle('custom', custom);
        [...s.querySelectorAll('button')].forEach((b, i) => {
          const on = b.dataset.v === set[key];
          b.setAttribute('aria-checked', on && !custom); b.tabIndex = on ? 0 : -1;
          if (on) s.style.setProperty('--i', i);
        });
      }
      slider.value = set.widthPct || Math.round(st.a.clientWidth * 100 / st.s.clientWidth);
      pct.textContent = slider.value + '%';
      continuous.setAttribute('aria-checked', set.continuous);
      const now = core.paperOf(set, night.matches);
      for (const b of pap.children) b.setAttribute('aria-checked', b.dataset.v === now);
      sw.setAttribute('aria-checked', set.mode === 'auto');
    }
    paint(); w.paint = paint; st.set = w; st.r.append(w); st.aa.setAttribute('aria-expanded', 'true');
  }

  /* ---------- the place in the text ---------- */
  const rows = () => {
    const {doc, t} = st;
    if (doc.original) return [...doc.original.querySelectorAll('p')];
    return (doc.sections ? [...t.children].flatMap(c => [...c.children]) : [...t.children]).filter(n => !n.classList.contains('translated'));
  };
  const TOP = 60;
  /** The block at the top of the screen, and how much of it has gone. */
  function place() {
    const list = rows();
    let lo = 0, hi = list.length - 1, i = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].getBoundingClientRect().bottom > TOP) { i = m; hi = m - 1; } else { i = m + 1; lo = m + 1; } }
    i = Math.min(i, list.length - 1);
    const b = list[i]?.getBoundingClientRect();
    return b ? [i, Math.max(0, Math.min(1, (TOP - b.top) / (b.height || 1)))] : [0, 0];
  }
  function seat([i, part]) {
    const b = rows()[i];
    if (!b || (!i && !part)) return;
    const box = b.getBoundingClientRect();
    st.s.scrollTop += box.top + box.height * part - TOP;
  }
  const done = () => { const {s} = st; return s.scrollTop + s.clientHeight >= s.scrollHeight - 80; };
  let saving = 0;
  async function mark(now) {
    clearTimeout(saving); saving = 0;
    if (!st?.doc || chrome.extension?.inIncognitoContext) return;
    // Do not enumerate paragraphs or measure their positions on every scroll event.
    if (!now) { saving = setTimeout(() => mark(true), 900); return; }
    const {doc} = st, [i, part] = done() ? [0, 0] : place(), write = async () => {
      try { const {readerPos} = await chrome.storage.local.get('readerPos'); await chrome.storage.local.set({readerPos: core.remember(readerPos, doc.key, i, part, Date.now())}); } catch (_) { /* updated extension */ }
    };
    await write();
  }
  async function back() {
    const mine = st;
    let at;
    try { at = (await chrome.storage.local.get('readerPos')).readerPos?.[mine.doc.key]; } catch (_) { return; }
    if (st !== mine || !at || mine.s.scrollTop > 40) return;
    seat(at);
    if (mine.s.scrollTop > innerHeight * .35) tip('接着上次的地方', '从头读', () => mine.s.scrollTo({top: 0, behavior: still.matches ? 'auto' : 'smooth'}));
    else mine.s.scrollTop = 0;
  }

  // Section and heading positions are in reading order. A long discussion only
  // needs a logarithmic number of layout reads as the reader scrolls.
  function indexAt(nodes, top) {
    let low = 0, high = nodes.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (nodes[mid].getBoundingClientRect().top < top) low = mid + 1;
      else high = mid;
    }
    return low - 1;
  }
  let last = 0;
  function moved() {
    if (!st?.s) return;
    if (st.chapters.length > 1) syncChapter();
    const {s, doc, no, bar: b, a} = st, y = s.scrollTop, room = s.scrollHeight - s.clientHeight;
    b.classList.toggle('past', y > (a.querySelector('h1')?.offsetTop || 0) + 60);
    if (Math.abs(y - last) > 6) { if (!st.set) b.classList.toggle('off', y > last && y > 120); last = y; }
    let label;
    if (doc.sections && !doc.plain) {
      const list = st.sections, i = Math.max(0, indexAt(list, innerHeight * .4));
      label = `第 ${i + 1} / ${Math.max(doc.total || 0, list.length)} 个回答`;
    } else {
      const start = a.offsetTop, textEnd = (a.nextElementSibling?.offsetTop ?? st.f.offsetTop) - start - s.clientHeight * .82;
      const p = room < 40 ? 1 : Math.max(0, Math.min(1, (y - start) / Math.max(1, textEnd))), left = Math.round((1 - p) * (doc.size.cjk / 480 + doc.size.words / 230));
      label = p >= 1 || y < 24 ? '' : `${Math.round(p * 100)}%${left >= 1 ? ` · 还剩 ${left} 分钟` : ''}`;
      if (doc.kind === 'novel' && room - y < s.clientHeight * 1.8 && (y > 0 || room < 40)) ahead();
    }
    if (doc.more && room - y < s.clientHeight * 1.6) pull();
    spot();
    if (label !== no.textContent) no.textContent = label;
    mark();
  }
  function syncChapter() {
    const active = st.s.scrollTop > 0 && done() ? st.chapters.at(-1)
      : st.chapters.findLast(x => x.a.offsetTop <= st.s.scrollTop + TOP) || st.chapters[0];
    if (active.doc === st.doc) return;
    stopTranslation(active.a);
    Object.assign(st, active);
    const {doc} = active;
    st.bar.querySelector('.ti').textContent = doc.book ? doc.title + ' · ' + doc.book : doc.title;
    st.at = -1; rail();
  }
  async function ahead() {
    const mine = st, last = mine.chapters.at(-1), doc = last.doc, url = doc.next?.href;
    // A wide or tall viewport may fit several short chapters. Until a scrollbar
    // exists the reader cannot trigger another scroll event or change chapters.
    const fits = () => mine.s.scrollHeight <= mine.s.clientHeight + 40;
    if (!set.continuous || mine.fetching || mine.leaving || doc.locked || doc.original ||
        (doc !== mine.doc && !fits()) || (mine.chapters.length >= 5 && fits()) ||
        !url || document.hidden || url === mine.failed || new URL(url).origin !== location.origin ||
        mine.visited.has(core.route(url).key) || doc.kind !== 'novel') return;
    const current = mine.doc;
    const job = mine.fetching = new AbortController(), cancel = () => job.abort();
    mine.stop.signal.addEventListener('abort', cancel, {once: true});
    const timer = setTimeout(cancel, 10000);
    const message = put('p', 'wait', '正在读取下一章…');
    message.setAttribute('role', 'status'); last.f.append(message);
    try {
      const response = await fetch(url, {signal: job.signal, credentials: 'same-origin', redirect: 'error'});
      if (!response.ok || !response.headers.get('content-type')?.includes('text/html') ||
          Number(response.headers.get('content-length')) > 2000000) throw new Error('chapter unavailable');
      const body = response.body.getReader(), decoder = new TextDecoder();
      let html = '', bytes = 0;
      for (;;) {
        const {done, value} = await body.read();
        if (done) break;
        bytes += value.length;
        if (bytes > 2000000) { await body.cancel(); throw new Error('chapter too large'); }
        html += decoder.decode(value, {stream: true});
      }
      const next = await docs.chapter(html + decoder.decode(), url);
      if (st !== mine || mine.leaving || !set.continuous || mine.doc !== current) return;
      if (job.signal.aborted || !next || mine.visited.has(next.key) ||
          (next.title === doc.title && docs.words(next.blocks[0]) === docs.words(doc.blocks[0]))) throw new Error('chapter unavailable');
      const chapter = article(next);
      mine.visited.add(next.key);
      if (mine.visited.size > 256) mine.visited.delete(mine.visited.values().next().value);
      mine.unwatch?.(); mine.unwatch = null;
      mine.chapters.push(chapter); mine.s.append(chapter.a);
      last.f.replaceChildren();
      if (mine.chapters.length > 5) {
        const first = mine.chapters.shift(), before = last.a.offsetTop;
        first.a.remove();
        mine.s.scrollTop += last.a.offsetTop - before;
      }
      foot();
      if (mine.chapters.length < 5) requestAnimationFrame(() => {
        if (st === mine && fits()) ahead();
      });
    } catch (_) {
      job.abort();
      if (st !== mine || mine.leaving || !set.continuous || mine.doc !== current) return;
      mine.failed = url;
      const retry = button('pill', '重试', '重新读取下一章', () => {
        message.remove(); mine.failed = ''; syncChapter(); ahead();
      });
      message.replaceChildren(document.createTextNode('暂时无法续章，可点上方链接打开原页。 '), retry);
    } finally {
      if (mine.failed !== url) message.remove();
      clearTimeout(timer); mine.stop.signal.removeEventListener('abort', cancel); mine.fetching = null;
    }
  }
  async function go(dir, doc = st?.doc) {
    const to = doc?.[dir];
    if (!to || !st || st.leaving) return;
    const loaded = st.chapters.find(x => x.doc.key === core.route(to.href).key);
    if (loaded) { st.s.scrollTop = loaded.a.offsetTop; syncChapter(); return; }
    const mine = st;
    st.leaving = true;
    mine.fetching?.abort();
    await mark(true);
    if (st !== mine) return;
    try { sessionStorage.setItem('btr-reader-go', JSON.stringify({title: to.title || ''})); } catch (_) { /* a page without storage */ }
    await send({type: 'reader-go', title: to.title || ''});
    if (st !== mine) return;
    location.assign(to.href);
    st.s.style.transition = 'opacity 160ms'; st.s.style.opacity = '.3';
    mine.turnTimer = setTimeout(() => { if (st === mine && st.leaving) { st.leaving = false; st.s.style.opacity = ''; } }, 9000);
  }

  /* ---------- headings, or who answered ---------- */
  function rail() {
    st.r.querySelectorAll('.toc,.tl').forEach(n => n.remove());
    const {doc, t} = st, heads = doc.sections ? (doc.plain ? [] : [...t.querySelectorAll('.sec')]) : [...t.querySelectorAll(':scope>:is(h1,h2,h3)')];
    st.sections = doc.sections ? heads : [];
    st.heads = heads.length >= (doc.sections ? 2 : 3) ? heads : [];
    if (!st.heads.length) return;
    const n = el('div', 'toc'), base = doc.sections ? 0 : Math.min(...heads.map(k => +k.nodeName[1])), sub = k => !doc.sections && +k.nodeName[1] > base;
    n.append(...st.heads.slice(0, 40).map(k => el('s', sub(k) ? 'sub' : '')));
    const open = () => {
      if (st.r.querySelector('.tl')) return;
      const l = el('div', 'tl');
      l.append(...st.heads.map((k, i) => { const s = doc.sections?.[i], b = button(`${sub(k) ? 'sub' : ''}${i === st.at ? ' on' : ''}`, '', '', () => { jump(i); shut(); }); b.append(put('b', '', s ? s.name : docs.words(k))); if (s) b.append(put('span', '', s.note.split(' · ')[0])); return b; }));
      const shut = () => { l.remove(); n.style.opacity = ''; };
      l.addEventListener('pointerleave', shut); n.style.opacity = '0'; st.r.append(l); l.querySelector('.on')?.scrollIntoView({block: 'center'});
    };
    n.addEventListener('pointerenter', open); n.addEventListener('click', open);
    st.r.append(n); st.toc = n; spot();
  }
  function spot() {
    if (!st.heads?.length) return;
    const i = indexAt(st.heads, innerHeight * .34);
    if (i === st.at) return;
    st.at = i;
    [...st.toc.children].forEach((n, k) => n.classList.toggle('on', k === i));
  }
  function jump(i) { const n = st.heads[i]; if (n) st.s.scrollTo({top: st.s.scrollTop + n.getBoundingClientRect().top - TOP, behavior: still.matches || Math.abs(n.getBoundingClientRect().top) > innerHeight * 4 ? 'auto' : 'smooth'}); }

  /* ---------- pages that go on ---------- */
  /** The page fills in the rest: a chapter is decoded, a purchase goes through. */
  function follow(node) {
    let timer = 0;
    const mine = st, size = docs.words(node).length, w = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (mine !== st || mine.chapters.length > 1 || Math.abs(docs.words(node.isConnected ? node : document.body).length - size) < 40) return;
        const doc = await docs.read(st.doc.route).catch(() => null);
        if (st !== mine || mine.chapters.length > 1 || !doc) return;
        const at = place(); w.disconnect(); replace(doc); seat(at);
      }, 350);
    });
    w.observe(node, {childList: true, subtree: true, characterData: true});
    mine.unwatch = () => { clearTimeout(timer); w.disconnect(); mine.stop.signal.removeEventListener('abort', mine.unwatch); };
    mine.stop.signal.addEventListener('abort', mine.unwatch);
  }
  function replace(doc) {
    if (st.doc.original && st.doc.original !== doc.original) giveBack(st.doc.original);
    const old = st;
    old.stop.abort(); st = {h: old.h, sr: old.sr, r: old.r, stop: new AbortController(), from: old.from};
    night.addEventListener('change', nightfall, {signal: st.stop.signal});
    render(doc);
  }
  /** New answers (or posts) the page has loaded move over as they come. */
  function grow() {
    const w = new MutationObserver(() => {
      if (!st || st.adding) return;
      st.adding = setTimeout(() => {
        if (!st) return;
        st.adding = 0;
        const more = st.doc.more();
        if (!more.length) return;
        const n = st.doc.sections.length;
        st.doc.sections.push(...more);
        st.t.append(...more.map((s, i) => section(s, n + i)));
        st.asked = 0; st.over = false; clearTimeout(st.giveUp); st.wait.textContent = ''; rail(); moved();
      }, 120);
    });
    w.observe(document.body, {childList: true, subtree: true});
    st.stop.signal.addEventListener('abort', () => w.disconnect());
  }
  /** The page loads more when its own end comes into view. */
  function pull() {
    if (st.asked || st.over || (st.doc.total && st.doc.sections.length >= st.doc.total)) return;
    st.asked = Date.now(); st.wait.textContent = st.doc.plain ? '' : '正在读取后面的回答';
    const to = document.documentElement.scrollHeight;
    scrollTo(0, Math.max(0, to - innerHeight * 1.8)); requestAnimationFrame(() => scrollTo(0, to));
    st.giveUp = setTimeout(() => { if (!st) return; st.over = true; st.wait.textContent = st.doc.plain ? '' : st.doc.route.answer ? '原网页上只显示了这些回答' : '没有更多回答了'; }, 7000);
  }

  /* ---------- small things ---------- */
  function zoom(img) {
    const z = el('div', 'z'), big = el('img');
    big.src = img.dataset.full || img.src; big.alt = img.alt; big.referrerPolicy = img.referrerPolicy; big.addEventListener('error', () => { big.src = img.src; }, {once: true});
    z.append(big); z.addEventListener('click', () => { z.remove(); st.zoom = null; }); st.r.append(z); st.zoom = z;
  }
  let tipTimer = 0;
  function tip(text, act, run) {
    if (!st) return;
    st.r.querySelector('.tip')?.remove(); clearTimeout(tipTimer);
    const n = el('div', 'tip'), leave = () => { n.classList.add('out'); setTimeout(() => n.remove(), 170); };
    n.setAttribute('role', 'status'); n.append(put('span', '', text));
    if (act) { const b = put('button', '', act); b.type = 'button'; b.addEventListener('click', () => { leave(); run(); }); n.append(b); }
    st.r.append(n); tipTimer = setTimeout(leave, act ? 5200 : 2200);
  }
  function keys(e) {
    if (e.defaultPrevented || e.isComposing) return;
    const k = e.key, plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (k === 'Escape') { e.preventDefault(); if (st.trmenu) { translationMenu(false); st.s.focus({preventScroll: true}); } else if (st.zoom) { st.zoom.remove(); st.zoom = null; } else if (st.set) { settings(false); st.s.focus({preventScroll: true}); } else close(); return; }
    if (!plain || st.zoom) return;
    const typing = st.trmenu || st.set?.contains(st.sr.activeElement);
    if ((k === 'ArrowRight' || k === 'ArrowLeft') && !typing) { const d = k === 'ArrowRight' ? 1 : -1; if (st.doc.turns) { e.preventDefault(); go(d > 0 ? 'next' : 'prev'); } else if (st.doc.sections && st.heads.length) { e.preventDefault(); jump(Math.max(0, (st.at ?? -1) + d)); } return; }
    if (k === '+' || k === '=' || k === '-') { e.preventDefault(); const at = place(), size = Math.max(core.SIZE.min, Math.min(core.SIZE.max, set.size + (k === '-' ? -1 : 1))); set = {...set, size}; dress(); keepSettings(); seat(at); st.set?.paint(); return; }
    // Space goes on through the end: once to show the next chapter, once more to open it.
    if ((k === ' ' && !e.shiftKey || k === 'PageDown') && st.sr.activeElement?.tagName !== 'BUTTON' && st.doc.next && st.go && done()) {
      e.preventDefault();
      if (st.go.classList.contains('ready') || e.repeat) { if (!e.repeat) go('next'); return; }
      st.go.classList.add('ready'); st.go.scrollIntoView({block: 'center', behavior: still.matches ? 'auto' : 'smooth'});
    }
  }

  /* ---------- 复制 and 存为 Markdown ---------- */
  async function copy() {
    const text = docs.markdown(st.doc, {front: false});
    try { await navigator.clipboard.writeText(text); } catch (_) {
      const t = el('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; st.sr.append(t); t.select(); document.execCommand('copy'); t.remove(); st.s.focus({preventScroll: true});
    }
    tip(st.doc.sections && !st.doc.plain ? `复制了 ${st.doc.sections.length} 个回答` : '复制好了');
  }
  /** `md`: one file whose pictures are links. `all`: a folder with the pictures next to it. */
  async function store(what, doc = st?.doc) {
    if (!doc || doc.original) return;
    const file = root.__BTR_SAVE_CORE__.fileName(doc.book ? `${doc.book} ${doc.title}` : doc.title, '文章'), text = t => ({type: 'text', text: t, mime: 'text/markdown'});
    if (what !== 'all') { await save.start({kind: 'file', src: text(docs.markdown(doc)), name: file, ext: 'md', site: doc.site}); return; }
    const names = new Map(), list = docs.pictures(doc);
    for (const img of list) {
      const url = img.dataset.full || img.src;
      if (!names.has(url)) names.set(url, `${String(names.size + 1).padStart(2, '0')}.${(/\.(png|jpe?g|webp|gif|avif|svg)(?:$|[?#!@_])/i.exec(url) || /format=(png|jpg|webp)/.exec(url) || [])[1]?.toLowerCase().replace('jpeg', 'jpg') || 'jpg'}`);
    }
    const md = docs.markdown(doc, {src: img => { const n = names.get(img.dataset.full || img.src); return n ? `图片/${n}` : img.src; }});
    const r = await send({type: 'reader-folder', name: file, text: md, files: [...names].map(([url, name]) => ({url, name}))});
    if (!r?.ok) save.failed(file, '没存成，再试一次。', () => store(what, doc)); else save.saved(file, r.missed ? `${names.size - r.missed} 张图片，${r.missed} 张没取到` : `${names.size} 张图片`, r.download);
  }

  /* ---------- open and close ---------- */
  /** The text once the page has it: some pages write it in after they have loaded. */
  async function wait(r, ms) {
    const end = Date.now() + ms, lift = Date.now() + 5000, own = !!r.site;
    for (;;) {
      if (quit || core.route(location.href).key !== r.key) return null; // given up, or another page by now
      if (st && !st.doc && Date.now() > lift) close(true); // nothing yet: the page may have something to say (a login, a deleted post)
      if (own || document.readyState !== 'loading') { const doc = await docs.read(r).catch(e => { console.warn('BiliThrottle: reader', e); return null; }); if (doc || Date.now() > end) return doc; }
      if (Date.now() > end) return null;
      await new Promise(ok => setTimeout(ok, own ? 120 : 600));
    }
  }
  let opening = false, quit = false;
  /** `auto`: nobody asked for it on this very page, so a page without a text is left alone. */
  async function open({auto = false, turned = false, title = ''} = {}) {
    if (opening || st?.doc) return !!st?.doc;
    opening = true; quit = false;
    try {
      await load();
      const r = core.route(location.href);
      if (turned || (r.site && auto)) cover(title);
      const at = scrollY, doc = await wait(r, r.site ? auto ? 12000 : 2500 : turned ? 5000 : auto ? 0 : 1200);
      if (quit) return false;
      if (!doc || (auto && !r.site && !turned && !doc.sure)) { if (st) close(true); if (!auto && !quit && core.route(location.href).key === r.key) save.failed(document.title || location.hostname, r.kind === 'front' ? '这一页是目录，点进一篇再开阅读模式。' : '这一页没有找到能读的正文。'); return false; }
      if (!st) sheet();
      st.from = at; render(doc);
      return true;
    } finally { opening = false; }
  }
  /** Back to the page, at the sentence that was being read. */
  function close(quiet) {
    if (!st) return;
    const mine = st, doc = mine.doc;
    if (doc) { mark(true); if (!quiet) { const [i] = place(), text = rows()[i]?.textContent.trim().slice(0, 20); mine.at = i; mine.text = mine.s.scrollTop > 40 ? text : ''; } }
    mine.stop.abort(); clearTimeout(mine.turnTimer); clearTimeout(mine.giveUp); clearTimeout(mine.adding);
    if (doc?.original) giveBack(doc.original);
    st = null; last = 0;
    mine.h.querySelector('style')?.remove();
    if (still.matches || quiet && !doc) mine.h.remove(); else { mine.r.classList.add('out'); mine.h.style.pointerEvents = 'none'; setTimeout(() => mine.h.remove(), 170); }
    setTimeout(() => root.__BTR_READER_ENTRY__?.(), 180);
    if (doc && !quiet) {
      try { sessionStorage.setItem('btr-reader-left', doc.key); } catch (_) { /* private storage */ }
      if (mine.originKey !== doc.key) { location.assign(doc.url); return; }
      if (mine.text) { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) if (n.data.includes(mine.text)) { n.parentElement.scrollIntoView({block: 'start'}); scrollBy(0, -90); break; } } else if (mine.from != null) scrollTo(0, mine.from);
    }
  }
  /** 存文章 without opening the reader. */
  async function keep(what) {
    const doc = st?.doc || await wait(core.route(location.href), 2500);
    if (!doc) { save.failed(document.title || location.hostname, '这一页没有找到能存的正文。'); return false; }
    if (doc.original) { save.failed(doc.title, '这一章做了防复制处理，存不下来，可以用阅读模式看。'); return false; }
    await store(what === 'md' || !docs.pictures(doc).length ? 'md' : 'all', doc);
    return true;
  }
  addEventListener('pagehide', () => { if (st?.doc) { st.fetching?.abort(); mark(true); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st?.s) moved(); });
  // The page underneath became another one (Back, or a link of the site's own): its text is not this one.
  let moves = '';
  root.navigation?.addEventListener('navigate', e => { moves = e.navigationType; });
  root.navigation?.addEventListener('navigatesuccess', () => { if (st?.doc && !st.leaving && /push|traverse/.test(moves) && core.route(location.href).key !== st.originKey) close(true); });
  // Back from the browser's cache after a chapter was turned.
  addEventListener('pageshow', e => { if (e.persisted && st) { st.leaving = false; if (st.s) st.s.style.opacity = ''; } });

  root.__BTR_READER__ = Object.freeze({open, close, cover, keep, toggle: () => st?.doc ? close() : open(), dark: () => st ? paper().dark : null, get on() { return !!st?.doc; }});
})(globalThis);
