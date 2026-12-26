/* BiliThrottle quick panel body — isolated world, loaded on demand, top frame only.
 * The inside of the quick panel: the five tabs (额度 首页 净化 播放 加速), their controls, saving, and the sheet's CSS.
 * quick-panel.js (the shell) runs on every page and keeps what has to be there before anyone asks: the entry (the
 * capsule's slot or the floating button), placement, Alt+T, the settings and the usage. It loads this file through
 * need() (src/need.js: a web-accessible module behind a dynamic URL) when the entry is hovered or focused, and at the
 * latest when the panel opens, so the code here never runs on the pages where nobody opens the panel.
 *   __BTR_QUICK_BODY__(Q) → {CSS, TABS, build, render, rebuildOrPatch, reset, measureTallest, refreshFoot}
 * Q is the shell: its cores and helpers, and its live state through accessors (s, usage, lock, tab, panel, shadow),
 * so a value the shell replaces (settings read again, a new lock state) is what the next control reads.
 */
(function () {
  'use strict';
  if (globalThis.__BTR_QUICK_BODY__) return;
  globalThis.__BTR_QUICK_BODY__ = function body(Q) {
    const {ui, focus, filt, clean, sbc, scene, el, btn, toast, close, refreshLock, isHome, isOverseasHome, isPlayer, capsuleKind, keyName, VERSION, FOCUS_KEYS} = Q;
    const {MOTION} = ui;
    // The shell's own extension API object (in tests, the mock it was handed), not whatever `chrome` is global here.
    const chrome = Q.chrome || globalThis.chrome;
    const RELOAD_KEYS = new Set(['enabled', 'liveEnabled']); // Player hooks are installed at page start.
    const PRESETS = [
      {name: '自律', hint: '5 小时看 45 分　每周 5 小时', v: {focusWindowMinutes: 45, focusWeeklyHours: 5, focusWindowVideos: 0, focusSessionMinutes: 25, focusBreakMinutes: 5}},
      {name: '适中', hint: '5 小时看 90 分　每周 10 小时', v: {focusWindowMinutes: 90, focusWeeklyHours: 10, focusWindowVideos: 0, focusSessionMinutes: 25, focusBreakMinutes: 5}},
      {name: '放纵', hint: '5 小时看 3 小时　每周 20 小时', v: {focusWindowMinutes: 180, focusWeeklyHours: 20, focusWindowVideos: 0, focusSessionMinutes: 50, focusBreakMinutes: 10}}
    ];
    let controls = [], structure = '';
    const meterSeen = new Map();

    const CSS = `
.panel:focus{outline:none}
.panel{position:fixed;right:22px;z-index:var(--btr-panel-z,1001);width:348px;max-width:calc(100vw - 24px);max-height:min(640px,calc(100vh - 32px));display:flex;flex-direction:column;
  border-radius:20px;background:var(--bg);box-shadow:var(--btr-shadow),0 0 0 1px var(--line);backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2);
  transform-origin:100% 100%;overflow:hidden;isolation:isolate;contain:layout style}
.head{display:flex;align-items:center;gap:10px;padding:14px 14px 10px 16px}
.logo{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:linear-gradient(140deg,var(--pink),var(--fill) 70%);color:#fff;flex:none}
.logo svg{width:20px;height:20px}
.head h2{display:flex;align-items:baseline;gap:8px;font-size:15px;font-weight:700;line-height:1.2}
.head small{color:var(--muted);font-size:12px;font-weight:400}
.x{margin-left:auto;width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:var(--muted);cursor:pointer;display:grid;place-items:center;padding:0;transition:background-color var(--btr-d-fade) var(--btr-ease-fade)}
.x:hover{background:var(--soft)}
.tabs{position:relative;display:grid;grid-template-columns:repeat(5,1fr);margin:0 14px 6px;padding:3px;border-radius:12px;background:var(--soft)}
.tabs button{position:relative;z-index:1;border:0;background:transparent;color:var(--muted);font:inherit;font-weight:600;padding:6px 0;border-radius:9px;cursor:pointer;transition:color var(--btr-d-fade) var(--btr-ease-fade)}
.tabs button[aria-selected=true]{color:var(--fg)}
.tabs button:focus-visible{outline:2px solid var(--fill);outline-offset:-2px}
.tabs .slider{position:absolute;top:3px;bottom:3px;left:3px;width:calc((100% - 6px)/5);border-radius:9px;background:var(--btr-bg);box-shadow:0 1px 4px rgba(0,0,0,.12);transition:transform var(--btr-d-snappy) var(--btr-spring-snappy)}
.body{overflow:auto;padding:4px 14px 6px;overscroll-behavior:contain;flex:1 1 auto;min-height:0}
/* Round 5: when the panel is taller than the window allows (an 800px screen), a thin quiet scroller, not a chunky gutter. */
/* The bottom edge fades (24px) only while there is more below (data-more, from the scroll position): at the end of the
   scroll the last card's border is whole (pass 5 saw the fade cut it on 首页). */
.body{padding-bottom:12px}
.body[data-more]{-webkit-mask-image:linear-gradient(#000 calc(100% - 24px),transparent);mask-image:linear-gradient(#000 calc(100% - 24px),transparent)}
/* The scroller as an overlay: a thin thumb, no track, shown while hovering or scrolling. */
.body,.chips ul{scrollbar-width:thin;scrollbar-color:transparent transparent}
.body:is(:hover,[data-scrolling]),.chips ul:hover{scrollbar-color:color-mix(in oklab,currentColor 26%,transparent) transparent}
.page{animation:page var(--btr-d-soft) var(--btr-spring-soft)}
@keyframes page{from{opacity:.18;transform:translateY(4px)}to{opacity:1;transform:none}}
.lead{color:var(--muted);font-size:12px;margin:6px 2px 10px}
.row{display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}
.row .t{flex:1;min-width:0}
.row .t b{display:block;font-weight:600}
.row .t span{display:block;color:var(--muted);font-size:12px;line-height:1.45}
.group{margin:4px 0 10px;padding:2px 12px;border-radius:14px;background:var(--soft);transition:opacity var(--btr-d-fade) var(--btr-ease-fade)}
.group.off>:not(.offhint){opacity:.45}
.group[inert]{cursor:not-allowed}
.offhint{display:flex;gap:6px;align-items:center;padding:8px 2px 2px;color:var(--muted);font-size:12px}
.switch{position:relative;flex:none;width:40px;height:23px}
.switch input{width:100%;height:100%;position:absolute;inset:0;margin:0;opacity:0;cursor:pointer;z-index:1}
.switch i{position:absolute;inset:0;border-radius:999px;background:var(--btr-line2);transition:background-color var(--btr-d-fade) var(--btr-ease-fade)}
.switch i::after{content:"";position:absolute;top:3px;left:3px;width:17px;height:17px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform var(--btr-d-snappy) var(--btr-spring-snappy)}
.switch input:checked+i{background:var(--fill)}
.switch input:checked+i::after{transform:translateX(17px)}
.switch input:focus-visible+i{outline:2px solid var(--fill);outline-offset:2px}
.seg{position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;flex:none;padding:2px;border-radius:999px;background:var(--soft2)}
.seg .thumb{position:absolute;inset:2px auto 2px 2px;width:calc((100% - 4px)/var(--parts,3));border-radius:inherit;background:var(--btr-bg);box-shadow:0 1px 3px rgba(0,0,0,.12);pointer-events:none;opacity:0;transition:transform var(--btr-d-snappy) var(--btr-spring-snappy)}
.seg button{position:relative;z-index:1;min-height:27px;border:0;background:transparent;color:var(--muted);font:inherit;font-size:12px;padding:3px 9px;border-radius:inherit;cursor:pointer;transition:color var(--btr-d-fade) var(--btr-ease-fade)}
.seg button[aria-pressed=true]{color:var(--fg)}
.row.stack{flex-wrap:wrap;gap:8px}.row.stack .t{flex-basis:100%}.row.stack .seg{flex:1}.row.stack .seg button{min-height:30px}
.seg button:hover{color:var(--fg)}
.meter{padding:10px 2px 4px}
.meter .h{display:flex;justify-content:space-between;font-size:12px;color:var(--muted)}
.meter .h b{color:var(--fg);font-variant-numeric:tabular-nums}
.meter .track{height:7px;margin:6px 0 4px;border-radius:999px;background:var(--soft2);overflow:hidden}
.meter .track i{display:block;height:100%;width:100%;border-radius:inherit;background:var(--pink);transform-origin:0 50%;transform:scaleX(0);transition:transform .6s var(--btr-ease)}
.meter .track i.full{background:var(--btr-danger)}
.meter small{color:var(--muted);font-size:12px}
.presets{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0 6px}
.presets button{border:1px solid var(--line);background:var(--btr-bg);color:var(--fg);font:inherit;border-radius:12px;padding:8px 4px 6px;cursor:pointer;text-align:center;transition:border-color var(--btr-d-fade) var(--btr-ease-fade),background-color var(--btr-d-fade) var(--btr-ease-fade),transform var(--btr-d-fade) var(--btr-ease-fade)}
.presets button:hover{border-color:var(--pink)}
.presets button:active{transform:scale(.97)}
.presets button[aria-pressed=true]{border-color:var(--fill);background:var(--btr-brand-soft);color:var(--pinkt)}
.presets b{display:block;font-size:13px}
.presets span{display:block;font-size:12px;color:var(--muted);line-height:1.35;margin-top:2px}
.wide{width:100%;margin:8px 0 4px;border:0;border-radius:12px;padding:9px;background:var(--soft);color:var(--fg);font:inherit;font-weight:600;cursor:pointer;transition:background-color var(--btr-d-fade) var(--btr-ease-fade)}
.wide:hover{background:var(--soft2)}
.lock{margin:4px 0 10px;padding:10px 12px;border-radius:14px;background:var(--btr-brand-soft);color:var(--fg)}
.lock>b{display:flex;align-items:center;gap:6px}
.lock p{color:var(--muted);font-size:12px;margin-top:2px}
.lock ul{list-style:none;padding:0;margin:8px 0 0;display:grid;gap:6px}
.lock li{display:flex;align-items:center;gap:8px;font-size:12px}
.lock li span{flex:1;min-width:0}
.lock li small{display:block;color:var(--muted)}
.lock .mini{border:1px solid var(--line);background:var(--btr-bg);color:var(--fg);font:inherit;font-size:12px;border-radius:8px;padding:2px 8px;cursor:pointer}
.lock .mini:hover{border-color:var(--pink)}
.lock form{display:flex;gap:6px;margin-top:8px}
.lock input{flex:1;min-width:0;border:1px solid var(--line);border-radius:8px;padding:5px 8px;background:var(--btr-bg);color:var(--fg);font:inherit;font-size:12px}
.lock input:focus{outline:none;border-color:var(--pink);box-shadow:0 0 0 3px var(--btr-brand-soft)}
.lock .pwerr{margin:6px 0 0;font-size:12px;color:var(--btr-danger)}.lock .pwerr[hidden]{display:none}
.lock input[aria-invalid]{border-color:var(--btr-danger)}
.lock form button{border:0;border-radius:8px;padding:5px 10px;background:var(--fill);color:#fff;font:inherit;font-size:12px;cursor:pointer}
.modes{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:2px 0 10px}
.modes button{display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;border:1.5px solid var(--line);background:var(--btr-bg);color:var(--fg);font:inherit;border-radius:14px;padding:10px 12px;cursor:pointer;transition:border-color var(--btr-d-fade) var(--btr-ease-fade),background-color var(--btr-d-fade) var(--btr-ease-fade),transform var(--btr-d-fade) var(--btr-ease-fade)}
.modes button:hover{border-color:var(--pink)}.modes button:active{transform:scale(.98)}
.modes button[aria-checked=true]{border-color:var(--fill);background:var(--btr-brand-soft)}
.modes b{font-size:13px}.modes button[aria-checked=true] b{color:var(--pinkt)}
.modes span{font-size:12px;color:var(--muted);line-height:1.4}
.sub{margin:12px 2px 4px;font-size:12px;font-weight:600;color:var(--muted)}
.chips{padding:8px 2px 4px}
.chips .add{display:flex;gap:6px;margin:8px 0 6px}
.chips input{flex:1;min-width:0;border:1px solid var(--line);border-radius:8px;padding:5px 8px;background:var(--btr-bg);color:var(--fg);font:inherit;font-size:12px}
.chips input:focus{outline:none;border-color:var(--pink);box-shadow:0 0 0 3px var(--btr-brand-soft)}
.chips .add button{border:0;border-radius:8px;padding:5px 10px;background:var(--fill);color:#fff;font:inherit;font-size:12px;cursor:pointer}
.chips ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px;max-height:118px;overflow:auto}
.chips li{display:inline-flex;align-items:center;gap:2px;max-width:100%;padding:2px 4px 2px 10px;border-radius:999px;background:var(--btr-bg);border:1px solid var(--line);font-size:12px}
.chips li span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chips li button{border:0;background:transparent;color:var(--muted);font:14px/1 sans-serif;width:18px;height:18px;border-radius:50%;cursor:pointer;padding:0}
.chips li button:hover{background:var(--soft2);color:var(--fg)}
.chips .empty{color:var(--muted);font-size:12px;padding:2px 0 4px}
.chips .more{border:0;background:transparent;color:var(--pinkt);font:inherit;font-size:12px;cursor:pointer;padding:6px 0 0}
.row .act{flex:none;border:1px solid var(--btr-line2);border-radius:8px;padding:4px 12px;background:var(--btr-bg);color:var(--fg);font:inherit;font-size:12px;font-weight:600;cursor:pointer;transition:border-color var(--btr-d-fade) var(--btr-ease-fade),background-color var(--btr-d-fade) var(--btr-ease-fade)}
.row .act:hover{border-color:var(--pink)}
.note .act{margin-left:6px;border:0;background:transparent;color:var(--pinkt);font:inherit;font-size:12px;font-weight:600;cursor:pointer;padding:0}
.num{flex:none;display:flex;align-items:center;gap:6px;color:var(--muted);font-size:12px}
.num input{width:58px;border:1px solid var(--btr-line2);border-radius:8px;padding:4px 6px;background:var(--btr-bg);color:var(--fg);font:inherit;font-size:13px;text-align:right;font-variant-numeric:tabular-nums;outline:none}
.num input:focus{border-color:var(--fill);box-shadow:0 0 0 3px var(--btr-brand-soft)}
.num input::-webkit-inner-spin-button{display:none}
.modes button:disabled{opacity:.45;cursor:default;border-color:var(--line)}.modes button:disabled:active{transform:none}
.note.warn{background:var(--btr-warn-bg);color:var(--btr-warn-fg)}
.note{margin:6px 2px 10px;padding:8px 10px;border-radius:10px;background:var(--soft);color:var(--muted);font-size:12px;line-height:1.5}
.foot{display:flex;gap:4px;align-items:center;padding:8px 12px 12px;border-top:1px solid var(--line)}
.foot button{border:0;background:transparent;color:var(--muted);font:inherit;font-size:12px;padding:5px 8px;border-radius:8px;cursor:pointer;transition:background-color var(--btr-d-fade) var(--btr-ease-fade),color var(--btr-d-fade) var(--btr-ease-fade)}
.foot button:hover{background:var(--soft);color:var(--fg)}
.foot .grow{flex:1}
.panel{transition:opacity var(--btr-d-fade) var(--btr-ease-fade)}.panel.veiled{opacity:0!important;pointer-events:none}
@media (prefers-reduced-motion:reduce){.panel{transition:none}.root.slate button:not(:disabled):active{scale:1}}
.presets button:not(:disabled):active,.modes button:not(:disabled):active{transform:scale(var(--btr-press));transition-duration:var(--btr-d-press)}
@media(max-width:480px){.foot{flex-wrap:wrap}}
.root.slate .panel{border:var(--btr-g-border);border-radius:var(--btr-r-panel);background:var(--btr-g3-tint);
  -webkit-backdrop-filter:var(--btr-g3-filter);backdrop-filter:var(--btr-g3-filter);box-shadow:var(--btr-g-edge),var(--sl-g-glow,0 0 transparent),var(--btr-g-shadow-3)}
.root.slate .panel{
  --sheet-well:color-mix(in srgb,var(--btr-bg) 62%,transparent);--sheet-key:#fff;--sheet-dim:rgb(20 20 22 / .06);
  --sheet-secondary:var(--btr-text2);
  --sheet-on:var(--btr-brand-fill);--sheet-mark:var(--btr-brand);
  background:color-mix(in srgb,var(--btr-g3-tint) 45%,var(--btr-bg2));
  color:var(--btr-text1);-webkit-font-smoothing:antialiased}
.root.dark.slate .panel{--sheet-well:rgb(255 255 255 / .05);--sheet-key:#48484c;--sheet-dim:rgb(255 255 255 / .08);background:color-mix(in srgb,var(--btr-g3-tint) 60%,var(--btr-bg2))}
.root.slate .head{padding:14px 14px 12px 16px;touch-action:none;cursor:grab;user-select:none;gap:8px}
.root.slate .head:active{cursor:grabbing}
.root.slate .logo{width:22px;height:22px;border-radius:0;color:var(--btr-brand);background:none}
.root.slate .logo svg{width:22px;height:22px}
.root.slate .head h2{font:600 15px/22px var(--btr-font);letter-spacing:-.01em}
.root.slate .head small{font:400 12px/16px var(--btr-font);color:var(--btr-text3);font-variant-numeric:tabular-nums}
.root.slate .x{width:28px;height:28px;border-radius:8px;background:none;color:var(--btr-text3)}
.root.slate .x:hover{background:var(--btr-state-hover);color:var(--btr-text1)}
.root.slate .tabs{margin:0 16px 8px;padding:2px;border-radius:9px;background:var(--sheet-dim)}
.root.slate .tabs button{padding:5px 0;border-radius:7px;font-weight:500;font-size:13px;line-height:20px;color:var(--sheet-secondary)}
.root.slate .tabs button:hover,.root.slate .tabs button[aria-selected=true]{color:var(--btr-text1);background:transparent}
.root.slate .tabs .slider{top:2px;bottom:2px;left:2px;width:calc((100% - 4px)/5);border-radius:7px;background:var(--sheet-key);box-shadow:0 0 0 .5px rgb(20 20 22 / .08),0 1px 2px rgb(20 20 22 / .1)}
.root.slate .body{padding:0 16px 16px}
.root.slate .sub{margin:20px 0 8px;font-size:12px;font-weight:500;color:var(--btr-text3)}
.root.slate .lead{margin:8px 0 12px;color:var(--sheet-secondary);line-height:18px}
.root.slate .group{margin:0 0 12px;background:var(--sheet-well);border-radius:12px;padding:0 12px;box-shadow:0 0 0 1px var(--btr-line)}
.root.slate .group>.row{padding:10px 0;border-bottom:1px solid var(--btr-line)}
.root.slate .group>.row:last-of-type{border-bottom:none}
.root.slate .group.off{padding-bottom:8px}
.root.slate .page>.row{padding:4px 0 12px;border-bottom:0}
.root.slate .row .t b,.root.slate .modes b,.root.slate .presets b{font-size:14px;font-weight:500;line-height:20px}
.root.slate .row .t span{margin-top:1px;text-wrap:pretty;font-size:12px;line-height:17px;color:var(--sheet-secondary)}
.root.slate .seg{border-radius:9px;background:var(--sheet-dim)}
.root.slate .seg .thumb{border-radius:7px;background:var(--sheet-key);box-shadow:0 0 0 .5px rgb(20 20 22 / .08),0 1px 2px rgb(20 20 22 / .1)}
.root.slate .seg button{border-radius:7px;white-space:nowrap}
.root.slate .seg button[aria-pressed=true]{font-weight:500}
.root.slate .chips{padding:10px 0 8px}
.root.slate .chips .seg{margin:0}
.root.slate .switch{width:38px;height:22px}
.root.slate .switch i{background:color-mix(in srgb,var(--btr-text1) 16%,transparent)}
.root.slate .switch input:checked+i{background:var(--sheet-on)}
.root.slate .switch i::after{top:2px;left:2px;width:18px;height:18px;background:#fff;box-shadow:0 1px 2px rgb(20 20 22 / .18);transition:transform var(--btr-d-snappy) var(--btr-spring-snappy),width var(--btr-d-snappy) var(--btr-spring-snappy)}
.root.slate .switch input:checked+i::after{transform:translateX(16px);background:var(--btr-on-brand)}
.root.slate .switch input:active+i::after{width:21px}
.root.slate .switch input:checked:active+i::after{transform:translateX(13px)}
.root.slate .switch input:focus-visible+i,.root.slate button:focus-visible{outline:var(--btr-focus-ring);outline-offset:2px}
.root.slate .tabs button:focus-visible{outline-offset:-2px;outline-color:currentColor}
.root.slate .meter{padding:12px 0 8px}
.root.slate .meter .h{font:500 13px/20px var(--btr-font)}
.root.slate .meter .h b{font-weight:600}
.root.slate .meter .track{height:4px;background:var(--sheet-dim)}
.root.slate .meter .track i,.root.slate .meter .track i.full{background:var(--sheet-mark)}
.root.slate .meter .track i.low{background:var(--btr-danger)}
.root.slate .meter small{font-variant-numeric:tabular-nums;color:var(--sheet-secondary)}
.root.slate .presets{gap:6px}
.root.slate :is(.presets,.modes) button{background:var(--sheet-well);padding:10px 6px;border:1px solid var(--btr-line);border-radius:12px}
.root.slate .modes button{padding:10px 12px}
.root.slate :is(.presets,.modes) button:hover:not(:disabled){border-color:var(--btr-line2)}
.root.slate :is(.presets,.modes) button:is([aria-pressed=true],[aria-checked=true]){background:var(--btr-state-hover);border-color:var(--btr-text1)}
.root.slate :is(.presets,.modes) button:is([aria-pressed=true],[aria-checked=true]) b{color:var(--btr-text1)}
.root.slate :is(.presets,.modes) span{margin-top:2px;color:var(--sheet-secondary)}
.root.slate .num input,.root.slate :is(.lock,.chips) input,.root.slate .row .act,.root.slate .lock .mini{border-color:var(--btr-line2);background:var(--btr-bg);border-radius:8px;min-height:30px;font-weight:500}
.root.slate :is(.num,.lock,.chips) input{font-weight:400}
.root.slate .row .act:hover,.root.slate .lock .mini:hover{background:var(--btr-state-hover);border-color:var(--btr-line2)}
.root.slate .num input:focus,.root.slate :is(.lock,.chips) input:focus{border-color:var(--btr-text1);box-shadow:0 0 0 3px var(--btr-state-hover)}
.root.slate .note{margin:0 0 12px;border-radius:8px;background:var(--sheet-dim);color:var(--sheet-secondary)}
.root.slate .note.warn{background:var(--btr-warn-bg);color:var(--btr-warn-fg)}
.root.slate .lock{border-radius:12px;background:var(--sheet-dim)}
.root.slate :is(.lock form button,.chips .add button){background:var(--btr-brand-fill);color:var(--btr-on-brand);border-radius:8px;font-weight:500}
.root.slate .foot{padding:8px;gap:0;border-top:1px solid var(--btr-line)}
.root.slate .foot button{height:30px;color:var(--sheet-secondary)}
.root.slate .foot button:first-child{font-weight:500;color:var(--btr-text1)}
.root.slate .foot button:hover{background:var(--btr-state-hover)}
.root.slate button{transition:background-color var(--btr-d-fade) var(--btr-ease-fade),color var(--btr-d-fade) var(--btr-ease-fade),border-color var(--btr-d-fade) var(--btr-ease-fade),scale var(--btr-d-snappy) var(--btr-spring-snappy)}
.root.slate button:not(:disabled):active{scale:var(--btr-press);transition-duration:var(--btr-d-press);transition-timing-function:ease-out}
.root.slate .tabs button:active{scale:1}
.root.slate .page>.group:nth-child(-n+5){animation:content var(--btr-d-soft) var(--btr-spring-soft) both}
.root.slate .page>.group:nth-child(3){animation-delay:var(--btr-stagger)}.root.slate .page>.group:nth-child(4){animation-delay:calc(var(--btr-stagger) * 2)}.root.slate .page>.group:nth-child(5){animation-delay:calc(var(--btr-stagger) * 3)}
.root.slate .page[style]>.group{animation:none}
@keyframes content{from{opacity:.25;translate:0 4px}}
@media(max-width:360px){.row{gap:7px}.seg button{padding-inline:5px}.root.slate .body{padding-inline:12px}.root.slate .foot{padding-inline:8px}.root.slate .foot button{padding-inline:5px}}
@media(max-height:420px){.head,.root.slate .head{padding-block:7px}.foot,.root.slate .foot{padding-block:3px}}
@media(prefers-contrast:more),(forced-colors:active){.root.slate :is(.group,.tabs,.seg,.switch i){border:1px solid currentColor}}
@media(forced-colors:active){.root.slate .switch input:checked+i{background:Highlight}.root.slate .tabs button[aria-selected=true]{background:Highlight;color:HighlightText}}
`;

    /* ---------- saving ---------- */
    const fmtAt = at => focus.fmtReset(at);
    // Watch-limit keys go through the service worker so the self-discipline lock can defer loosening.
    // Block lists can be split over several storage items; filter-core reads and writes them whole.
    const FILTER_KEYS = new Set(filt.KEYS);
    async function save(obj, password) {
      const f = {}, other = {}, rules = {};
      for (const [k, v] of Object.entries(obj)) (FOCUS_KEYS.has(k) ? f : FILTER_KEYS.has(k) ? rules : other)[k] = v;
      try {
        if (Object.keys(other).length) await chrome.storage.sync.set(other);
        if (Object.keys(rules).length) {
          const r = await filt.edit(chrome, {action: 'set', changes: rules});
          if (!r.ok) throw new Error(r.error);
          Object.assign(Q.s, r.values);
        }
        if (Object.keys(f).length) {
          const r = await chrome.runtime.sendMessage({type: 'focus-set', changes: f, password});
          if (r?.lock) Q.lock = r.lock;
          if (r?.error) { toast(r.error); patch(); return r; }
          const later = Object.values(r?.deferred || {});
          if (later.length) {
            toast(`自律锁：放宽的改动将在 ${fmtAt(Math.max(...later))} 生效`, {label: '管理', fn: () => openOptions('lock')});
            rebuildOrPatch();
          }
          return r;
        }
      } catch (_) { toast('保存失败，请稍后再试'); patch(); }
      return null;
    }
    /** Ask the service worker to open a page; a worker that is just waking up can drop the first
     * request, so wait for its answer and try once more before telling the user. */
    async function openPage(type, hash) {
      for (let i = 0; i < 2; i++) {
        const r = await Promise.race([
          chrome.runtime.sendMessage({type, hash}).catch(() => null),
          new Promise(res => setTimeout(res, 1500, null))
        ]);
        if (r?.ok) return true;
      }
      toast('没能打开页面，请从扩展图标的菜单进入「选项」');
      return false;
    }
    const openOptions = hash => openPage('flow-open-options', hash);

    /* ---------- controls: build once, then patch in place ---------- */
    function sw(key, label, hint, opts = {}) {
      const r = el('div', 'row'), t = el('div', 't'), lab = el('label', 'switch'), input = el('input'), id = `q-${key}`;
      input.type = 'checkbox'; input.id = id; input.setAttribute('role', 'switch');
      const read = () => !!Q.s[key];
      input.checked = read();
      input.addEventListener('change', () => {
        save({[key]: input.checked});
        if (RELOAD_KEYS.has(key) && isPlayer()) toast('刷新页面后对当前视频生效', {label: '刷新', fn: () => location.reload()});
        if (opts.onChange) opts.onChange(input.checked);
      });
      const b = el('b', null, label); t.append(b);
      const hs = hint ? el('span', null, typeof hint === 'function' ? hint() : hint) : null; if (hs) t.append(hs);
      const l = el('label'); l.htmlFor = id; l.append(t); l.style.flex = '1'; l.style.cursor = 'pointer';
      lab.append(input, el('i')); r.append(l, lab);
      controls.push(() => { if (input.checked !== read()) input.checked = read(); if (hs && typeof hint === 'function') hs.textContent = hint(); });
      return r;
    }
    function seg(key, label, hint, options, stack) {
      const r = el('div', stack ? 'row stack' : 'row'), t = el('div', 't'), g = el('div', 'seg'), thumb = el('i', 'thumb');
      t.append(el('b', null, label)); if (hint) t.append(el('span', null, typeof hint === 'function' ? hint() : hint));
      g.append(thumb);
      const buttons = options.map(([value, text]) => {
        const b = btn(text, null, () => {
          if (String(Q.s[key]) === String(value)) return;
          save({[key]: value});
          if (!FOCUS_KEYS.has(key)) { Q.s[key] = value; update(); } // Watch limits wait for the lock's answer.
        });
        b.dataset.v = String(value); g.append(b); return b;
      });
      g.setAttribute('role', 'group'); g.setAttribute('aria-label', label);
      g.dataset.setting = key;
      g.style.setProperty('--parts', buttons.length);
      let selected = null;
      function update() {
        const next = String(Q.s[key]);
        if (typeof hint === 'function') t.querySelector('span').textContent = hint();
        if (next === selected) return;
        selected = next;
        let on = null;
        for (const b of buttons) { const p = b.dataset.v === String(Q.s[key]); b.setAttribute('aria-pressed', String(p)); if (p) on = b; }
        if (!on) { thumb.style.opacity = '0'; return; }
        thumb.style.transform = `translateX(${buttons.indexOf(on) * 100}%)`;
        thumb.style.opacity = '1';
      }
      update(); controls.push(update);
      r.append(t, g);
      return r;
    }
    // Usage meters grow from 0 only the first time they are shown; later updates move from where they were.
    function meter(id, label, get, extra) {
      const w = el('div', 'meter'), h = el('div', 'h'), name = el('span', null, label), val = el('b'), tr = el('div', 'track'), fill = el('i'), note = el('small');
      h.append(name, val); tr.append(fill); w.append(h, tr, note);
      tr.setAttribute('role', 'progressbar'); tr.setAttribute('aria-label', label); tr.setAttribute('aria-valuemin', '0'); tr.setAttribute('aria-valuemax', '100');
      let shown = false;
      function update() {
        const m = get(); if (!m) return;
        const pct = m.limit ? m.percent : 0;
        const was = val.textContent, value = m.limit ? `已用 ${m.percent}%` : `已看 ${focus.fmt(m.seconds)}`;
        if (value !== was) {
          val.textContent = value;
          if (was) ui.effects?.roll?.(val, was, value);
        }
        note.textContent = `${m.limit ? `${focus.fmt(m.seconds)} / ${focus.fmt(m.limit)} · ` : ''}${focus.fmtReset(m.resetAt)}${m.resetAt ? ' 重置' : ''}${extra ? extra() : ''}`;
        fill.classList.toggle('full', !!(m.limit && m.seconds >= m.limit));
        fill.classList.toggle('low', !!(m.limit && pct >= 90)); // 场记: the last 10% is the one place it turns pink.
        tr.setAttribute('aria-valuenow', String(pct));
        const target = `scaleX(${pct / 100})`;
        meterSeen.set(id, pct);
        if (shown) { fill.style.transform = target; return; }
        shown = true; // Two frames so the starting width is committed before the transition runs.
        requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transform = target; }));
      }
      // Start where the bar was last time (0 on first open), then animate to the current value.
      fill.style.transform = `scaleX(${(meterSeen.get(id) || 0) / 100})`;
      update(); controls.push(update);
      return w;
    }
    function group(cls, on, offHint, ...children) {
      const g = el('div', 'group' + (cls ? ' ' + cls : ''));
      g.append(...children);
      if (on !== undefined) {
        const hint = el('div', 'offhint', offHint || ''); g.append(hint);
        const apply = () => { const off = !on(); g.classList.toggle('off', off); g.inert = off; hint.hidden = !off; };
        apply(); controls.push(apply);
      }
      return g;
    }

    /** A row with one small button at the right, for things that are done rather than switched. */
    /** 主题色: 跟随视频 or 自己配色, edited in the picker (theme-picker.js, loaded only when opened). */
    function accentRow() {
      return act('主题色', () => (globalThis.__BTR_ACCENT__?.current().mode === 'custom' ? '自己配色' : '跟随视频') + '，背景光晕和强调色都按它', '调整', () => {
        const n = globalThis.__BTR_NEED__;
        if (!n) return;
        const panel = Q.panel;
        n('theme-picker').then(() => {
          if (!panel || panel !== Q.panel) return;
          const {right, top} = panel.getBoundingClientRect();
          close();
          globalThis.__BTR_THEME_PICKER__?.open({right: innerWidth - right, top});
        }, () => toast('配色面板没能打开'));
      });
    }
    function act(label, hint, text, fn) {
      const r = el('div', 'row'), t = el('div', 't');
      t.append(el('b', null, label));
      if (hint) {
        const h = el('span', null, typeof hint === 'function' ? hint() : hint); t.append(h);
        if (typeof hint === 'function') controls.push(() => { h.textContent = hint(); });
      }
      r.append(t, btn(text, 'act', fn));
      return r;
    }

    /** A small number field with its unit. `scale` converts what is typed (minutes) to what is stored (seconds). */
    function num(key, label, hint, {scale = 1, max, unit, commit}) {
      const r = el('div', 'row'), t = el('div', 't'), w = el('div', 'num'), input = el('input');
      input.type = 'number'; input.id = `q-${key}`; input.min = '0'; input.max = String(max); input.step = '1'; input.inputMode = 'numeric';
      input.setAttribute('aria-label', `${label}（${unit}，0 表示不限）`);
      t.append(el('b', null, label)); if (hint) t.append(el('span', null, hint));
      const show = () => { if (Q.shadow.activeElement !== input) input.value = String(Math.round((Number(Q.s[key]) || 0) / scale * 100) / 100); };
      input.addEventListener('change', () => {
        let v = Number(input.value); if (!Number.isFinite(v) || v < 0) v = 0;
        v = Math.min(max, v); input.value = String(v);
        commit(Math.round(v * scale));
      });
      input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
      show(); controls.push(show);
      w.append(input, el('span', null, unit)); r.append(t, w);
      return r;
    }

    /* ---------- pages ---------- */
    function lockBox() {
      const box = el('div', 'lock'); box.setAttribute('aria-live', 'polite');
      const title = el('b', null, '自律锁已开启');
      box.append(title, el('p', null, Q.lock.hasPassword
        ? `收紧立即生效；放宽要等 ${Q.lock.cooldownHours} 小时冷却期，或输入密码。`
        : `收紧立即生效；放宽要等 ${Q.lock.cooldownHours} 小时冷却期。`));
      const pend = Object.entries(Q.lock.pending || {});
      if (pend.length) {
        const ul = el('ul');
        for (const [k, p] of pend) {
          const li = el('li'), t = el('span', null, describe(k, p.value));
          t.append(el('small', null, `${fmtAt(p.effectiveAt)} 生效`));
          li.append(t, btn('撤销', 'mini', async () => { await chrome.runtime.sendMessage({type: 'lock-cancel', key: k}).catch(() => {}); await refreshLock(); rebuildOrPatch(true); toast('已撤销这项放宽'); }));
          ul.append(li);
        }
        box.append(ul);
        if (Q.lock.hasPassword) {
          const f = el('form'), pw = el('input'); pw.type = 'password'; pw.placeholder = '输入密码立即生效'; pw.autocomplete = 'off'; pw.setAttribute('aria-label', '自律锁密码');
          const err = el('p', 'pwerr'); err.id = 'q-pwerr'; err.setAttribute('role', 'alert'); err.hidden = true;
          pw.setAttribute('aria-describedby', 'q-pwerr');
          f.append(pw, btn('立即生效'));
          f.querySelector('button').type = 'submit';
          pw.addEventListener('input', () => { err.hidden = true; pw.removeAttribute('aria-invalid'); });
          f.addEventListener('submit', async e => {
            e.preventDefault();
            if (!pw.value) { pw.focus(); return; }
            const r = await applyPendingNow(pw.value);
            if (r?.error) {
              // Wrong password: say so right under the field and nudge it, keep the panel as it is.
              err.textContent = r.error; err.hidden = false; pw.setAttribute('aria-invalid', 'true'); pw.select();
              ui.animate(pw, [{transform: 'translateX(0)'}, {transform: 'translateX(-6px)'}, {transform: 'translateX(5px)'}, {transform: 'translateX(-3px)'}, {transform: 'translateX(0)'}], {duration: 320, easing: 'ease-out'});
              return;
            }
            pw.value = ''; await refreshLock(); rebuildOrPatch(true); toast('密码正确，已立即生效');
          });
          box.append(f, err);
        }
      }
      return box;
    }
    function describe(k, v) {
      const L = {focusEnabled: v ? '开启观看额度' : '关闭观看额度', focusStrict: v ? '开启严格模式' : '关闭严格模式', remove: '解除自律锁', cooldownHours: `冷却期改为 ${v} 小时`};
      if (L[k]) return L[k];
      const n = {focusWindowMinutes: ['每 5 小时', '分钟'], focusWeeklyHours: ['每周', '小时'], focusWindowVideos: ['每 5 小时视频', '个'], focusSessionMinutes: ['番茄钟', '分钟'], focusBreakMinutes: ['休息', '分钟']}[k] || [k, ''];
      return `${n[0]}改为 ${Number(v) === 0 && k !== 'focusBreakMinutes' ? '不限' : v + ' ' + n[1]}`;
    }
    async function applyPendingNow(password) {
      const p = Q.lock.pending || {}, changes = {};
      for (const [k, x] of Object.entries(p)) if (FOCUS_KEYS.has(k)) changes[k] = x.value;
      let r = null;
      try {
        if (Object.keys(changes).length) r = await chrome.runtime.sendMessage({type: 'focus-set', changes, password});
        if (!r?.error && p.cooldownHours) r = await chrome.runtime.sendMessage({type: 'lock-cooldown', cooldownHours: p.cooldownHours.value, password});
        if (!r?.error && p.remove) r = await chrome.runtime.sendMessage({type: 'lock-remove', password});
      } catch (e) { r = {error: String(e?.message || e)}; }
      if (r?.error) await refreshLock(); // Fail count / lockout changed; the caller keeps the form on screen.
      return r;
    }

    function brake() {
      const p = el('div', 'page');
      p.append(el('p', 'lead', '每 5 小时与每周的额度分别重置。'));
      if (Q.lock.locked) p.append(lockBox());
      if (Q.usage?.saveError) { const n = el('div', 'note warn', '用量没能保存，浏览器存储可能已满。'); n.setAttribute('role', 'alert'); p.append(n); }
      p.append(sw('focusEnabled', '启用观看额度', '额度用完时暂停视频并提示'));
      if (Q.usage?.window) {
        p.append(group('', () => Q.s.focusEnabled, '开启「启用观看额度」后开始计量',
          meter('window', '当前 5 小时窗口', () => Q.usage?.window, () => Q.usage?.videoLimit ? ` · 视频 ${Q.usage.videos}/${Q.usage.videoLimit}` : ''),
          meter('week', '本周', () => Q.usage?.week)));
      }
      const pr = el('div', 'presets');
      for (const preset of PRESETS) {
        const b = btn('', null, () => save({...preset.v, focusEnabled: true}));
        b.append(el('b', null, preset.name), el('span', null, preset.hint));
        const upd = () => b.setAttribute('aria-pressed', String(Object.entries(preset.v).every(([k, v]) => Q.s[k] === v)));
        upd(); controls.push(upd);
        pr.append(b);
      }
      p.append(pr);
      p.append(group('', undefined, '', sw('focusStrict', '严格模式', '不给“再看 5 分钟 / 跳过休息”'),
        seg('focusSessionMinutes', '番茄钟', () => `连续看满后休息 ${Q.s.focusBreakMinutes} 分钟`, [[0, '关'], [25, '25'], [45, '45']])));
      if (!Q.lock.locked) p.append(btn('开启自律锁，防止随手放宽额度', 'wide', () => openOptions('lock')));
      p.append(btn('观看记录', 'wide', () => { close(); openPage('flow-open-report'); }));
      return p;
    }
    let chipKind = 'keywords';
    const CHIP = {keywords: ['filterKeywords', '关键词', '标题里出现就屏蔽；/正则/ 也行'], ups: ['filterUps', 'UP 主', '名字（完全一致）或 UID'], tags: ['filterTags', '标签', 'B 站视频标签，完全一致'], zones: ['filterZones', '分区', '视频分区的完整名称']};
    /** Inline editor for the block lists: pick a list, type + Enter to add, × to remove. */
    function chips() {
      const w = el('div', 'chips');
      const kinds = el('div', 'seg'), thumb = el('i', 'thumb'); kinds.append(thumb); kinds.setAttribute('role', 'group'); kinds.setAttribute('aria-label', '屏蔽列表'); kinds.style.setProperty('--parts', Object.keys(CHIP).length);
      const kb = Object.entries(CHIP).map(([k, [, label]]) => { const b = btn(label, null, () => { chipKind = k; rebuildOrPatch(true); }); b.dataset.v = k; kinds.append(b); return b; });
      
      const [key, , hint] = CHIP[chipKind];
      const form = el('form', 'add'), input = el('input');
      input.placeholder = ['添加关键词，支持 /正则/', '输入 UP 主全名或 UID', '输入完整标签', '输入分区名，例如 游戏'][kb.findIndex(b => b.dataset.v === chipKind)];
      input.setAttribute('aria-label', `添加${CHIP[chipKind][1]}（${hint}）`); input.maxLength = 80;
      form.append(input, btn('添加')); form.querySelector('button').type = 'submit';
      form.addEventListener('submit', e => {
        e.preventDefault();
        const v = input.value.trim(); if (!v) { input.focus(); return; }
        const entry = chipKind === 'ups' && /^\d{3,20}$/.test(v) ? filt.upEntry(v) : v;
        const bad = chipKind === 'keywords' && filt.regexProblem?.(entry); if (bad) { toast(bad); input.select(); return; }
        edit('add', entry);
      });
      async function edit(action, entry) {
        try {
          const r = await filt.edit(chrome, {action, key, entry, quick: true});
          if (!r?.ok) throw Error(r?.error || '没有写入规则');
          if (action === 'add') {
            if (!r.changed) { toast('已经在列表里了'); input.select(); return; }
            if (r.localCount) toast('同步列表已满，新规则已保存在本机');
            input.value = ''; input.focus();
          }
          Object.assign(Q.preview, r.preview); patch();
        } catch (e) { toast(e.message || '没有写入规则'); }
      }
      const ul = el('ul'); ul.setAttribute('aria-label', `已屏蔽的${CHIP[chipKind][1]}`);
      const empty = el('div', 'empty');
      let lastItems = null;
      function draw() {
        const items = Q.preview[key];
        if (lastItems === items) return;
        lastItems = items;
        const count = items?.count || 0;
        ul.replaceChildren(...(items?.tail || []).slice().reverse().map(e => {
          const li = el('li'), label = chipKind === 'ups' ? filt.upLabel(e) : chipKind === 'tags' ? `#${e}` : e;
          const x = btn('×', null, () => edit('remove', e));
          x.setAttribute('aria-label', `移除 ${label}`); li.title = e; li.append(el('span', null, label), x); return li;
        }));
        empty.textContent = !items ? '读取列表中…' : count ? '' : (chipKind === 'zones' ? '还没有屏蔽分区。首页卡片的 ⋮ 菜单里可以选择分区。' : chipKind === 'tags' ? '还没有屏蔽标签。首页卡片的 ⋮ 菜单里也能按标签屏蔽。' : chipKind === 'ups' ? '还没有屏蔽 UP 主。卡片的 ⋮ 菜单里也能一键屏蔽。' : '还没有屏蔽词。');
        if (count > 24) empty.textContent = '显示最近 24 条，共 ' + count + ' 条。';
        empty.hidden = !!count && count <= 24;
      }
      draw(); controls.push(draw);
      for (const b of kb) b.setAttribute('aria-pressed', String(b.dataset.v === chipKind));
      thumb.style.transform = `translateX(${kb.findIndex(b => b.dataset.v === chipKind) * 100}%)`;
      thumb.style.opacity = '1';
      w.append(kinds, form, ul, empty, btn('在完整设置里管理全部规则 ›', 'more', () => openOptions('filter')));
      return w;
    }
    function modeCards(overseas) {
      const g = el('div', 'modes'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', '首页模式');
      const opt = (inf, title, text) => {
        const b = btn('', null, () => { if (Q.s.homeInfinite === inf && Q.s.homeModeChosen) return; save({homeInfinite: inf, homeModeChosen: true}); });
        b.setAttribute('role', 'radio'); b.append(el('b', null, title), el('span', null, text));
        const dead = overseas && !inf; // 换一批 needs B 站's 换一换, which the overseas homepage does not have.
        if (dead) b.disabled = true;
        const upd = () => b.setAttribute('aria-checked', String(!dead && Q.s.homeInfinite === inf)); upd(); controls.push(upd);
        return b;
      };
      g.append(opt(false, '换一批', '一屏一屏挑，可回看上一批，自动去掉重复'), opt(true, '往下刷', '快到底时自动补充新视频'));
      return g;
    }
    function homepage() {
      const p = el('div', 'page');
      p.append(el('p', 'lead', isHome() ? '改动立即作用在当前首页。' : '这些设置作用在 B 站首页。'));
      if (Q.s.sceneMode !== 'normal') {
        // 观看场景 lives in 播放; here it only explains why the feed below is not showing.
        const note = el('div', 'note', `现在是「${scene?.MODES[Q.s.sceneMode]?.label || Q.s.sceneMode}」场景，首页推荐换成了主题入口。`);
        note.append(btn('回到日常', 'act', () => save({sceneMode: 'normal'})));
        p.append(note);
      }
      const overseas = isOverseasHome();
      p.append(modeCards(overseas), seg('homeDensity', '封面大小', '场记首页按窗口宽度调整列数', [['compact', '小'], ['normal', '标准'], ['large', '大']]));
      if (overseas) p.append(el('div', 'note', '海外版首页没有「换一换」，B 站自己会一直往下加载，所以「换一批」在这里用不了。屏蔽规则照常生效。'));
      if (!overseas || Q.s.homeInfinite) p.append(Q.s.homeInfinite
        ? group('', () => Q.s.homeEnabled, '开启「首页净化与操作栏」后生效',
          seg('homeInfiniteSize', '预加载目标', '每次请求 12 个，够一行就显示', [[12, '12'], [24, '24'], [36, '36']]),
          seg('homeInfiniteThreads', '加载速度', '同时请求数；越快越容易被限流', [[1, '稳'], [2, '标准'], [3, '快']]),
          seg('homePreview', '悬停预览', '把指针移到封面上播放或逐帧查看', [['video', '视频播放'], ['frames', '逐帧预览'], ['off', '关闭']], true),
          sw('homePreviewMuted', '悬停播放静音', '也可以直接点视频右下角的喇叭切换，会记住'))
        : group('', () => Q.s.homeEnabled, '开启「首页净化与操作栏」后生效',
          sw('homeHistory', '可回看上一批', '本地保存每一批，手滑了能翻回去'),
          sw('filterDedupe', '去掉重复推荐', '前几批出现过的视频，换一批后不再显示')));
      p.append(el('div', 'sub', '屏蔽'));
      const CONDITIONS = ['filterDurationMin', 'filterDurationMax', 'filterViewsMin', 'filterMaxAgeDays', 'filterHideVertical'];
      p.append(sw('filterEnabled', '启用屏蔽规则', () => `${Object.values(Q.preview).reduce((n, a) => n + a.count, 0) + CONDITIONS.filter(k => Q.s[k]).length} 条规则 · 每次刷新都会过滤`));
      // 最短 / 最长时长 are one range and go into the same save; an upper end below the lower one counts as off.
      const duration = key => v => {
        const next = {filterDurationMin: Q.s.filterDurationMin, filterDurationMax: Q.s.filterDurationMax, [key]: v};
        if (next.filterDurationMax > 0 && next.filterDurationMax < next.filterDurationMin) { next.filterDurationMax = 0; toast('最长时长比最短时长还短，按不限处理'); }
        Object.assign(Q.s, next); save(next); patch();
      };
      p.append(group('', () => Q.s.filterEnabled, '开启「启用屏蔽规则」后生效', chips(),
        num('filterDurationMin', '最短时长', '更短的视频不显示，0 表示不限', {scale: 60, max: 1440, unit: '分钟', commit: duration('filterDurationMin')}),
        num('filterDurationMax', '最长时长', '更长的视频不显示，0 表示不限', {scale: 60, max: 1440, unit: '分钟', commit: duration('filterDurationMax')}),
        sw('filterHideVertical', '隐藏竖屏视频', '要逐个多查一次画面比例，结果缓存在本机')));
      p.append(el('div', 'sub', '卡片'));
      p.append(group('', () => Q.s.homeEnabled, '开启「首页净化与操作栏」后生效',
        sw('homeHideAds', '广告卡片', '只按明确的广告标记'), sw('cleanHomeLive', '直播卡片'), sw('cleanHomeFloor', '番剧 / 影视 / 课堂楼层'),
        sw('cleanHomeCarouselAds', '轮播图里的广告'), sw('homeHideCarousel', '整个大图轮播'), sw('homeHideBanner', '顶部季节横幅'),
        sw('cleanHomeBackToTop', '原生回顶部按钮')));
      p.append(el('div', 'sub', '外观'));
      p.append(sw('homeEnabled', '首页净化与操作栏', '关闭即恢复 B 站原生首页'));
      p.append(seg('homeTheme', '首页背景', 'B 站深色模式下可换成纯黑', [['native', '原生'], ['oled', '纯黑']]));
      p.append(accentRow());
      return p;
    }
    function cleaner() {
      const p = el('div', 'page');
      p.append(el('p', 'lead', '只识别明确的广告标记和广告位，保留正常内容。'));
      for (const {group: name, rules} of clean.groups()) {
        if (name === '首页') continue; // Those live in the 首页 tab, next to the cards they hide.
        p.append(el('div', 'sub', name));
        p.append(group('', undefined, '', ...rules.map(r => sw(r.key, r.label, r.hint))));
      }
      p.append(el('div', 'note', '可以和 AdGuard、uBlock Origin 一起用。哪个页面排版乱了，先关掉这里对应的开关试试。'));
      return p;
    }
    // 播放: what you reach for while watching.
    const SB_SOURCE = Object.fromEntries((sbc.SOURCES || []).map(x => [x.name, x.label]));
    /** "本视频 3 个片段：社区 2、章节 1" from what sponsorblock.js leaves on <html>. */
    function sbFound() {
      const d = document.documentElement.dataset, n = Number(d.btrSbSegments) || 0;
      if (!isPlayer() || !Q.s.sbEnabled || !n) return '改动立即生效，不用刷新';
      const from = String(d.btrSbSources || '').split(' ').map(x => x.split(':')).filter(([k, c]) => k && Number(c) > 0).map(([k, c]) => `${SB_SOURCE[k] || k} ${c}`).join('、');
      return `本视频 ${n} 个片段${from ? `：${from}` : ''}`;
    }
    // Match the assistant's own routes. Bangumi and paid-course players have
    // playback controls here but no AI video route to open.
    const aiPage = () => location.hostname === 'www.bilibili.com' && /\/(?:video|list|medialist)\//.test(location.pathname) &&
      (!globalThis.__BTR_AI_CORE__?.parseVideoUrl || !!globalThis.__BTR_AI_CORE__.parseVideoUrl(location.href));
    async function openAi() {
      close();
      let ok = false;
      try { ok = globalThis.__BTR_AI__ ? globalThis.__BTR_AI__.open() : !!(await chrome.runtime.sendMessage({type: 'ai-open-panel'}))?.ok; } catch (_) {}
      if (!ok) toast('这个页面打不开 AI 助手，到视频页再试');
    }
    const AUTOPLAY_HINT = {native: 'B 站自己的「自动连播」开关说了算', listOnly: '分 P 和合集照常，播完不跳去推荐视频', off: '每个视频播完都停下'};
    function playback() {
      const p = el('div', 'page'), video = isPlayer() && location.hostname !== 'live.bilibili.com';
      p.append(el('div', 'sub', '空降助手'));
      const sb = [sw('sbEnabled', '跳过恰饭和片头', sbFound)];
      if (video && globalThis.__BTR_SB__) sb.push(act('标记片段', '开头点一次，结尾再点一次；也可以按 ;', '标记', () => {
        if (!Q.s.sbEnabled) { toast('先打开上面的「跳过恰饭和片头」'); return; }
        if (globalThis.__BTR_SB__.mark()) close(); else toast('这个页面还没有可以标记的视频');
      }));
      sb.push(act('来源、分类和你的标注', null, '设置', () => { close(); openOptions('sponsor'); }));
      p.append(group('', undefined, '', ...sb));
      p.append(el('div', 'sub', 'AI 助手'));
      p.append(group('', undefined, '',
        sw('aiEnabled', 'AI 助手', '判断值不值得看、总结、列大纲'),
        aiPage() ? act('打开 AI 助手', () => Q.s.aiEnabled ? '在当前视频旁边打开' : '先打开上面的开关', '打开', () => { if (!Q.s.aiEnabled) { toast('先打开上面的「AI 助手」开关'); return; } openAi(); })
          : act('模型与 API Key', video ? '视频速览支持投稿和合集' : null, '配置', () => { close(); openPage('ai-open-settings'); })));
      p.append(el('div', 'sub', '观看场景'));
      p.append(group('', undefined, '',
        seg('sceneMode', '场景', '按主题推荐，收起相关推荐', [['normal', '日常'], ['study', '学习'], ['food', '美食']]),
        sw('sceneStudyComments', '学习模式保留评论', '想看讨论或做笔记时打开')));
      p.append(el('div', 'sub', '播放'));
      const more = [
        seg('autoplayMode', '自动连播', () => AUTOPLAY_HINT[Q.s.autoplayMode] || '', [['native', '跟随 B 站'], ['listOnly', '只连合集'], ['off', '播完就停']], true),
        sw('speedRemember', '记住倍速', '换视频、重新打开都沿用上次的倍速'),
        sw('commentLocation', '评论 IP 属地', '显示 B 站公开的省份或地区')];
      // The layout editor lives on the page; from here it is one click away, also after switching back to B 站's own layout.
      if (video && document.querySelector('.video-container-v1')) more.push(act('页面布局',
        () => globalThis.__BTR_STUDIO__?.active() ? '隐藏、排序、调宽度' : '现在是 B 站原版布局',
        globalThis.__BTR_STUDIO__?.active() ? '调整' : '换新布局', () => {
          if (globalThis.__BTR_STUDIO__?.active()) { close(); globalThis.__BTR_STUDIO__.edit(true, true); return; }
          chrome.storage.sync.set({studioEnabled: true}).then(() => toast('已换成新布局'), () => toast('没能保存，请重试'));
        }));
      const clean = scene?.shareURL(location.href);
      if (clean) more.push(act('复制干净链接', '去掉追踪参数，只留视频地址', '复制', async () => {
        try { await navigator.clipboard.writeText(scene.shareURL(location.href)); toast('链接已复制'); }
        catch (_) { toast('复制失败，请从地址栏复制'); }
      }));
      p.append(group('', undefined, '', ...more));
      p.append(el('div', 'sub', '外观'));
      if (video && capsuleKind() === 'watch') {
        const sourceHint = () => {
          if (!Q.s.slateLiveLight) return '不读取视频帧，更省电';
          const state = ui.effects.lightSource?.();
          if (state === 'large') return '超过 1080p，已用封面';
          if (state === 'cover') return '当前视频已改用封面';
          if (state === 'layout') return '换新布局后生效';
          if (state === 'live') return '跟随画面，负载高时用封面';
          return '高于 1080p 或负载过高时用封面';
        };
        const source = seg('slateLiveLight', '取色方式', sourceHint, [[false, '封面'], [true, '画面']]);
        const showSource = () => { source.hidden = !Q.s.slateLight || !Q.s.slateMotion || ui.reduced.matches; };
        showSource(); controls.push(showSource);
        p.append(group('', undefined, '',
          sw('slateLight', '环境光', '在播放器四周铺一层柔光，暂停后渐暗'), source,
          sw('slateImmersive', '自动进入影院', '播放时静置 3 秒放大，移动鼠标恢复'),
          seg('slateCinemaSize', '影院画面大小', '按窗口和视频比例适配。点宽屏键保持放大，Esc 退出。',
            [['80', '80%'], ['90', '90%'], ['auto', '自动']], true),
          accentRow()));
      } else p.append(accentRow());
      return p;
    }
    // 油门: load acceleration only.
    function throttle() {
      const p = el('div', 'page');
      p.append(el('p', 'lead', '多 CDN、分段并发下载。清晰度仍由 B 站播放器决定。'));
      p.append(sw('enabled', '视频加速', '出现黑屏时先关掉这里试试'));
      p.append(group('', () => Q.s.enabled, '开启「视频加速」后这些选项才生效',
        seg('mode', 'CDN 路线', null, [['auto', '自动'], ['mainland', '大陆'], ['overseas', '海外']]),
        seg('strategy', '观看策略', null, [['auto', '自动'], ['smooth', '稳播'], ['fast', '起播'], ['economy', '省流']]),
        sw('episodeEnabled', '剧集加速', '番剧 / 影视仅兼容模式，保留版权保护'),
        sw('liveEnabled', '直播与回放加速')));
      if (isPlayer()) p.append(btn('高级播放设置（线程数、播放内核、诊断）', 'wide', () => {
        close();
        window.postMessage({channel: '__BILI_RANGE_ACCELERATOR_V1__', type: 'open-settings', payload: {toggle: true}}, '*');
      }));
      return p;
    }


    // 首页 and 净化 are both taller than the maximum sheet. Reserve that space without
    // ever mounting an unvisited tab or synchronously measuring five control trees.
    function measureTallest() { return 640; }

    // Header popovers open above us. Watch only while the sheet is actually open,
    // and read the DOM once per tick rather than once per crossed child.
    let veilTimer = 0, inHeader = false;
    const header = '.bili-header,.bili-header__bar,#biliMainHeader,.mini-header,#bili-header-container';
    function veil() {
      veilTimer = 0;
      const panel = Q.panel;
      if (!panel) return;
      let box, overlaps = false;
      for (const n of document.querySelectorAll('[class*="popover"]')) {
        const r = n.getBoundingClientRect();
        if (r.width < 40 || r.height < 40) continue;
        box ||= panel.getBoundingClientRect();
        if (r.right <= box.left || r.left >= box.right || r.bottom <= box.top || r.top >= box.bottom) continue;
        const cs = getComputedStyle(n);
        if (cs.visibility === 'hidden' || Number(cs.opacity) < .05) continue;
        overlaps = true;
        break;
      }
      panel.classList.toggle('veiled', overlaps);
      if (overlaps || inHeader) veilTimer = setTimeout(veil, 100);
    }
    function over(e) {
      const next = !!e.target.closest?.(header);
      if (!inHeader && !next) return;
      inHeader = next;
      if (!veilTimer) veilTimer = setTimeout(veil, 16);
    }

    let leaving = null, fallback = null, reverse = false;
    function reveal(panel, slot) {
      panel.style.transformOrigin = slot ? 'top right' : 'bottom right';
      panel.inert = false;
      panel.classList.remove('veiled');
      document.addEventListener('pointerover', over, true);
      const effects = ui.effects;
      if (effects) effects.popover = panel;
      if (effects?.sheet && ui.isSlate()) {
        effects.gesture?.(panel.querySelector('.head'), panel, close);
        effects.sheet(panel, true);
      } else if (ui.motion) fallback = ui.motion.present(panel, true, {scale: .96, y: slot ? -6 : 6}); // reverses a leaving panel where it is
      else fallback = ui.animate(panel, [{opacity: 0, transform: 'scale(.96)'}, {opacity: 1, transform: 'none'}],
        {duration: 250, easing: ui.EASE, fill: 'backwards'});
      reverse = false;
    }
    const TABS = [['brake', '额度'], ['home', '首页'], ['clean', '净化'], ['play', '播放'], ['speed', '加速']];
    const PAGES = {brake, home: homepage, clean: cleaner, play: playback, speed: throttle};
    const sig = () => [Q.tab, Q.s.homeInfinite, Q.s.sceneMode !== 'normal', chipKind, !!Q.usage?.window, !!Q.usage?.saveError, isOverseasHome(), Q.lock.locked, Q.lock.hasPassword, Q.lock.cooldownHours, JSON.stringify(Q.lock.pending || {}), isPlayer(), aiPage()].join('|');

    let heightAnim = null;
    function render(enter = false, slot = false) {
      if (!Q.panel) return;
      if (Q.tab === 'home') Q.requestPreview();
      if (reverse && structure === sig()) {
        patch();
        reveal(Q.panel, slot);
        return;
      }
      const body = Q.panel.querySelector('.body'), switched = body.dataset.tab !== Q.tab, keep = switched ? 0 : body.scrollTop;
      // Measure before and after so a tab switch (or a toggle revealing more controls) glides to the new height.
      const shown = !enter && body.dataset.tab != null && Q.panel.isConnected;
      const from = shown ? Q.panel.offsetHeight : 0;
      heightAnim?.cancel(); heightAnim = null;
      controls = [];
      const page = (PAGES[Q.tab] || brake)();
      if (!switched) page.style.animation = 'none'; // A structural rebuild after a toggle: no entrance motion.
      body.replaceChildren(page); body.dataset.tab = Q.tab;
      body.setAttribute('aria-labelledby', `q-tab-${Q.tab}`);
      if (shown || keep) body.scrollTop = keep;
      structure = sig();
      if (shown) {
        const to = Q.panel.offsetHeight;
        if (Math.abs(to - from) > 2) {
          // The one size change that animates (the panel's own height, inside contain:layout): critically damped so the
          // edge never overshoots past the content, the soft spring's length.
          heightAnim = ui.animate(Q.panel, [{height: `${from}px`}, {height: `${to}px`}], {duration: ui.motion?.SPRINGS.soft.ms || MOTION.mid, easing: ui.motion?.CURVE.fade || ui.EASE});
          const current = heightAnim;
          if (current) current.onfinish = current.oncancel = () => { if (current === heightAnim) heightAnim = null; };
        }
      }
      const tabs = [...Q.panel.querySelectorAll('.tabs button')];
      tabs.forEach((b, i) => {
        const on = b.dataset.tab === Q.tab;
        b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
        if (!on) return;
        // Opening on a later tab puts the slider there at once; only a switch slides it.
        const slider = Q.panel.querySelector('.slider');
        if (enter) { slider.style.transition = 'none'; slider.style.transform = `translateX(${i * 100}%)`; void slider.offsetWidth; slider.style.transition = ''; }
        else slider.style.transform = `translateX(${i * 100}%)`;
      });
      if (enter) reveal(Q.panel, slot);
    }
    /** Sync every live control with `s` without rebuilding the DOM, so switch knobs keep their motion. */
    function patch() { for (const f of controls) { try { f(); } catch (_) {} } }
    function rebuildOrPatch(force) { if (!Q.panel) return; if (force || sig() !== structure) render(); else patch(); }

    function selectTab(id, focusIt) {
      if (Q.tab !== id) {
        Q.tab = id; chrome.storage.local.set({flowQuickTab: id}).catch(() => {}); render();
      }
      if (focusIt) Q.panel.querySelector(`#q-tab-${id}`)?.focus();
    }

    function build() {
      if (leaving && leaving.panel.isConnected) {
        Q.panel = leaving.panel;
        clearTimeout(leaving.timer);
        leaving = null;
        reverse = true;
        return;
      }
      Q.panel = el('div', 'panel btr-sheet'); Q.panel.tabIndex = -1; Q.panel.setAttribute('role', 'dialog'); Q.panel.setAttribute('aria-modal', 'false'); Q.panel.setAttribute('aria-label', '哔哩节流阀快捷面板');
      const head = el('div', 'head'), logo = el('div', 'logo'); logo.innerHTML = ui.icon('throttle'); // The kit's one icon set, in both looks.
      const h = el('div'); const title = el('h2', null, '哔哩节流阀'); title.append(el('small', null, `v${VERSION}`)); h.append(title);
      head.append(logo, h, btn('', 'x', () => close()));
      head.querySelector('.x').innerHTML = ui.icon('close', {size: 18});
      head.querySelector('.x').setAttribute('aria-label', '关闭');
      const tabs = el('div', 'tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '快捷面板分类');
      tabs.append(el('span', 'slider'));
      for (const [id, text] of TABS) {
        const b = btn(text, null, () => selectTab(id));
        b.dataset.tab = id; b.id = `q-tab-${id}`; b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', 'q-panel'); tabs.append(b);
      }
      // Arrow keys move between tabs (roving tabindex), Home / End jump to the ends.
      tabs.addEventListener('keydown', e => {
        const i = TABS.findIndex(([id]) => id === Q.tab);
        const n = TABS.length, next = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
        if (next < 0) return;
        e.preventDefault(); selectTab(TABS[next][0], true);
      });
      const body = el('div', 'body'); body.id = 'q-panel'; body.setAttribute('role', 'tabpanel'); body.tabIndex = -1;
      // data-more: content below the fold (the fade); data-scrolling: the thumb shows while it moves, 900ms after.
      let edgeRaf = 0, scrollT = 0;
      const edge = () => { edgeRaf = 0; body.toggleAttribute('data-more', body.scrollHeight - body.scrollTop - body.clientHeight > 2); };
      const edgeSoon = () => { if (!edgeRaf) edgeRaf = requestAnimationFrame(edge); };
      body.addEventListener('scroll', () => { edgeSoon(); body.setAttribute('data-scrolling', ''); clearTimeout(scrollT); scrollT = setTimeout(() => body.removeAttribute('data-scrolling'), 900); }, {passive: true});
      new MutationObserver(edgeSoon).observe(body, {childList: true, subtree: true});
      if (typeof ResizeObserver === 'function') new ResizeObserver(edgeSoon).observe(body);
      const foot = el('div', 'foot');
      foot.append(btn('完整设置', null, () => openOptions()),
        btn('使用指南', null, () => openPage('flow-open-welcome')),
        el('span', 'grow'),
        btn(entryLabel(), 'fabtoggle', () => {
          const next = !Q.s.quickFab; save({quickFab: next});
          toast(next ? (capsuleKind() ? '入口已放回顶栏' : globalThis.__BTR_WATCH__?.ownsEntry() ? '已开启悬浮按钮，视频页可使用观看工作台' : '悬浮按钮已显示')
            : `已隐藏，按 ${keyName()} 或从扩展图标打开快捷面板`);
          if (!next) close();
        }));
      Q.panel.append(head, tabs, body, foot);
      Q.root().append(Q.panel);
    }

    const entryLabel = () => capsuleKind() ? (Q.s.quickFab ? '从顶栏移除入口' : '放回顶栏入口') : (Q.s.quickFab ? '隐藏悬浮按钮' : '显示悬浮按钮');

    // Keep one live sheet during its exit. A second press reuses that exact element,
    // so the compositor can reverse its flight with the velocity it already has.
    function reset(panel, start) {
      document.removeEventListener('pointerover', over, true);
      clearTimeout(veilTimer);
      veilTimer = 0; inHeader = false;
      const effects = ui.effects;
      if (effects?.popover === panel) effects.popover = null;
      panel.inert = true;
      const password = panel.querySelector('input[type=password]');
      if (password) password.value = '';
      const job = {panel, timer: 0};
      leaving = job;
      const finish = () => {
        if (leaving !== job) return;
        clearTimeout(job.timer);
        panel.remove(); leaving = null;
        controls = []; structure = ''; fallback = null;
        heightAnim?.cancel(); heightAnim = null;
      };
      if (effects?.sheet && ui.isSlate()) effects.sheet(panel, false, start).then(done => { if (done) finish(); });
      else if (ui.motion) ui.motion.present(panel, false, {scale: .97, y: 4}).then(done => { if (done) finish(); });
      else if (fallback && !ui.reduced.matches) {
        fallback.updatePlaybackRate(-1.6); fallback.play();
        fallback.finished.then(finish, finish);
      } else finish();
      // Playback rate belongs to the animation timeline, not to a wall-clock
      // deadline. Only a hidden tab can need a separate animation cleanup.
      if (leaving === job && !effects?.sheet && !ui.motion) job.timer = setTimeout(() => { if (document.hidden) finish(); }, 520);
    }
    /** The foot's entry switch follows the setting while the panel is open. */
    function refreshFoot() { const f = Q.panel?.querySelector('.foot .fabtoggle'); if (f) f.textContent = entryLabel(); }
    return {CSS, TABS, build, render, rebuildOrPatch, reset, measureTallest, refreshFoot};
  };
})();
