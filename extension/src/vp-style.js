/* 通用播放器 — the overlay's stylesheet. It lives in a closed shadow root, so it is a string here (vp-ui.js adopts it)
 * rather than a page stylesheet: nothing leaks into the site and the site's CSS cannot reach in.
 * 场记 Slate: ink bar, paper cards (ink cards in dark mode), hairlines, pink only for the played part of the bar.
 * Motion: transform and opacity only, CSS transitions (so every change can turn round mid-flight). The springs are
 * ui-kit.js's motion tokens, rebuilt here with the same formula because ui-kit itself does not run on other sites
 * (tests/vp-core.test.cjs keeps the two equal):
 *   snappy 240 ms  presses, toggles, the knob          soft 420 ms  bars, menus, sheets, HUDs coming in
 *   fade   200 ms  opacity coming in                   exit 160 ms  anything leaving, accelerating away */
(function (root) {
  'use strict';
  if (root.__BTR_VP_STYLE__) return;
  // Same as ui-kit.js springCurve(): a damped spring sampled at 28 even steps up to its settling time.
  function springCurve(zeta, steps = 28) {
    const w0 = 2 * Math.PI, wd = w0 * Math.sqrt(Math.max(0, 1 - zeta * zeta));
    const x = t => zeta < 1 ? 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + zeta * w0 / wd * Math.sin(wd * t))
      : 1 - Math.exp(-w0 * t) * (1 + w0 * t);
    let T = 0;
    for (;;) { T += .001; let calm = true; for (let k = 0; k < 10 && calm; k++) calm = Math.abs(1 - x(T + k * .02)) < 1e-3; if (calm || T > 20) break; }
    const pts = Array.from({length: steps + 1}, (_, i) => i === 0 ? 0 : i === steps ? 1 : Math.round(x(T * i / steps) * 1000) / 1000);
    return 'linear(' + pts.join(',') + ')';
  }
  const MOTION = Object.freeze({snappy: springCurve(.72), soft: springCurve(.86), fade: springCurve(1), exit: 'cubic-bezier(.3,0,.8,.15)',
    ms: Object.freeze({snappy: 240, soft: 420, fade: 200, exit: 160})});
  root.__BTR_VP_MOTION__ = MOTION;
  root.__BTR_VP_STYLE__ = `
:host{all:initial;display:block;contain:layout style;font:13px/1.4 -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
  -webkit-font-smoothing:antialiased;color:#f4f3f0;user-select:none;-webkit-user-select:none;
  --paper:#f4f3f0;--card:#f8f7f5;--card-ink:#141416;--card-ink-2:#4f525a;--hair:rgba(20,20,22,.1);--hover:rgba(20,20,22,.06);--press:rgba(20,20,22,.1);
  --sw-off:rgba(20,20,22,.2);--card-shadow:0 0 0 .5px rgba(20,20,22,.14),0 18px 40px -16px rgba(0,0,0,.45),0 2px 8px -2px rgba(0,0,0,.12);
  --bar:rgba(16,17,21,.74);--accent:#fb7299;--ring:#b8265c;
  --snappy:${MOTION.snappy};--soft:${MOTION.soft};--fade:${MOTION.fade};--exit:${MOTION.exit};
  --d-snappy:240ms;--d-soft:420ms;--d-fade:200ms;--d-exit:160ms;--travel:1;--lift:78px;--gap:8px}
@media (prefers-color-scheme:dark){:host{--card:#222227;--card-ink:#eeebe5;--card-ink-2:#b0afaa;--hair:rgba(238,235,229,.12);--hover:rgba(238,235,229,.07);
  --press:rgba(238,235,229,.12);--sw-off:rgba(238,235,229,.22);--card-shadow:0 0 0 .5px rgba(0,0,0,.7),0 0 0 1px rgba(238,235,229,.06) inset,0 18px 40px -16px rgba(0,0,0,.75);--ring:#ff8cae}}
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
button{all:unset;box-sizing:border-box;cursor:pointer;-webkit-tap-highlight-color:transparent}
button:focus-visible,.prog:focus-visible,input:focus-visible{outline:2px solid var(--paper);outline-offset:2px;border-radius:8px}
.menu :focus-visible,.sheet :focus-visible{outline-color:var(--ring);outline-offset:1px}
svg{display:block;flex:none}
.root{position:absolute;inset:0;overflow:hidden;touch-action:none;pointer-events:auto}
.root[data-native]{pointer-events:none}
.root[data-hide-cursor],.root[data-hide-cursor] *{cursor:none!important}
.layer{position:absolute;inset:0;pointer-events:none}
.sr{transition:opacity 280ms var(--fade)}

/* chrome: top strip + bottom bar. Coming in: fade + soft spring; leaving: the exit curve, faster. */
.chrome{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity var(--d-exit) var(--exit)}
.root[data-chrome] .chrome{opacity:1;transition:opacity var(--d-fade) var(--fade)}
.bar,.top{position:absolute;left:12px;right:12px;pointer-events:auto;transform:translateY(calc(8px * var(--travel)));transition:transform var(--d-exit) var(--exit)}
.root[data-chrome] .bar,.root[data-chrome] .top{transform:none;transition:transform var(--d-soft) var(--soft)}
.root:not([data-chrome]) .bar,.root:not([data-chrome]) .top{pointer-events:none}
.top{top:12px;display:flex;justify-content:flex-end;gap:6px;transform:translateY(calc(-8px * var(--travel)))}
.bar{bottom:12px;padding:6px 8px 6px;border-radius:14px;background:var(--bar);backdrop-filter:blur(18px) saturate(1.4);-webkit-backdrop-filter:blur(18px) saturate(1.4)}
.root[data-small] .bar{left:6px;right:6px;bottom:6px;padding:4px 4px 4px;border-radius:12px}
.root[data-small] .top{top:6px;right:6px}
.pill{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:8px;background:var(--bar);font-size:12px;font-weight:500;color:var(--paper);
  backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px)}

/* progress: a 3px line that thickens under the pointer; a paper knob; time (and a frame where the file allows) above */
.prog{position:relative;height:18px;margin:0 6px;cursor:pointer;touch-action:none}
.track{position:absolute;left:0;right:0;top:8px;height:3px;border-radius:2px;background:rgba(244,243,240,.2);transform-origin:50% 50%;transition:transform var(--d-snappy) var(--snappy)}
.prog:hover .track,.prog[data-drag] .track{transform:scaleY(1.7)}
.buf{position:absolute;top:0;bottom:0;background:rgba(244,243,240,.3);border-radius:2px}
.played{position:absolute;inset:0;background:var(--accent);border-radius:2px;transform-origin:0 50%;transform:scaleX(0)}
.knob{position:absolute;top:4px;left:0;width:11px;height:11px;margin-left:-5.5px;border-radius:50%;background:var(--paper);box-shadow:0 1px 3px rgba(0,0,0,.35);
  scale:0;transition:scale var(--d-snappy) var(--snappy)}
.prog:hover .knob,.prog[data-drag] .knob,.prog:focus-visible .knob{scale:1}
.mark{position:absolute;top:3px;width:2px;height:12px;margin-left:-1px;background:var(--paper);border-radius:1px}
.loop{position:absolute;top:8px;height:3px;background:rgba(244,243,240,.55)}
.tip{position:absolute;bottom:24px;left:0;display:flex;flex-direction:column;align-items:center;gap:4px;pointer-events:none;opacity:0;translate:-50% 4px;
  transition:opacity var(--d-exit) var(--exit),translate var(--d-exit) var(--exit)}
.prog:hover .tip,.prog[data-drag] .tip{opacity:1;translate:-50% 0;transition:opacity 120ms var(--fade),translate var(--d-snappy) var(--snappy)}
.tip canvas{display:block;width:160px;height:90px;border-radius:8px;background:#000;box-shadow:0 0 0 1px rgba(244,243,240,.5),0 8px 24px -8px rgba(0,0,0,.6)}
.tip canvas[hidden]{display:none}
.tip b{padding:3px 7px;border-radius:7px;background:var(--card);color:var(--card-ink);font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap}

.row{display:flex;align-items:center;gap:2px;height:36px}
.btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:34px;height:34px;padding:0 8px;border-radius:9px;color:var(--paper);
  font-size:13px;font-weight:500;transition:transform var(--d-snappy) var(--snappy)}
.btn::before,.chip::before,.item::before{content:"";position:absolute;inset:0;border-radius:inherit;background:rgba(244,243,240,.14);opacity:0;pointer-events:none;
  transition:opacity 120ms linear}
.btn:hover::before{opacity:1}
.btn:active{transform:scale(.92);transition-duration:90ms}
.btn[aria-pressed=true]{background:var(--paper);color:#141416}
.btn[aria-pressed=true]::before{background:rgba(20,20,22,.06)}
.btn[data-busy]::after{content:"";width:5px;height:5px;border-radius:50%;background:var(--accent);margin-left:2px}
.btn .lbl{position:relative;white-space:nowrap}
.btn svg{position:relative}
.time{padding:0 6px;font-variant-numeric:tabular-nums;font-size:12.5px;color:rgba(244,243,240,.8);white-space:nowrap;transition:opacity var(--d-exit) var(--exit)}
.grow{flex:1;min-width:0}
/* volume: the slider fades in over the time readout (transform and opacity only, nothing reflows) */
.vol{position:relative;display:flex;align-items:center}
.vol input{position:absolute;left:36px;top:50%;width:84px;height:20px;margin:-10px 0 0;opacity:0;pointer-events:none;transform:translateX(-6px);accent-color:#f4f3f0;
  transition:opacity var(--d-exit) var(--exit),transform var(--d-exit) var(--exit)}
.vol:hover input,.vol:focus-within input{opacity:1;pointer-events:auto;transform:none;transition:opacity var(--d-fade) var(--fade),transform var(--d-soft) var(--soft)}
.vol:hover + .time,.vol:focus-within + .time{opacity:0;transition:opacity 120ms var(--fade)}
.root[data-small] .vol input{width:64px}
.root[data-small] .time{font-size:12px;padding:0 4px}
.root[data-tiny] .time .of{display:none}
.root[data-narrow] .mid-only{display:none}

/* menus: cards that grow from their button, a constant gap above the bar */
.menu{position:absolute;bottom:calc(var(--lift) + var(--gap));right:12px;min-width:232px;max-width:min(340px,calc(100% - 24px));max-height:calc(100% - var(--lift) - var(--gap) - 12px);
  overflow-x:hidden;overflow-y:auto;padding:6px;border-radius:14px;background:var(--card);color:var(--card-ink);box-shadow:var(--card-shadow);pointer-events:auto;
  opacity:0;transform:translateY(calc(6px * var(--travel))) scale(calc(1 - .04 * var(--travel)));transform-origin:var(--ox,90%) var(--oy,calc(100% + 8px));visibility:hidden;
  transition:opacity var(--d-exit) var(--exit),transform var(--d-exit) var(--exit),visibility 0s var(--d-exit);overscroll-behavior:contain;scrollbar-width:thin}
.menu[data-open]{opacity:1;transform:none;visibility:visible;transition:opacity var(--d-fade) var(--fade),transform var(--d-soft) var(--soft),visibility 0s}
.root[data-small] .menu{right:6px;min-width:0;width:calc(100% - 12px);max-width:300px}
.root[data-small] .menu:not([data-top]){max-height:calc(100% - var(--lift) - var(--gap) - 6px)}
.root[data-small] .item{min-height:32px;padding-block:4px}
.root[data-menu-open] .top{opacity:0;pointer-events:none;transition:opacity var(--d-exit) var(--exit),transform var(--d-soft) var(--soft)}
.menu[data-top]{top:46px;bottom:auto;left:10px;right:auto;max-height:calc(100% - 46px - 64px)}
/* one inset for everything readable: boxes (rows, segmented controls) start at 0, their text at 10px */
.menu h3{margin:6px 10px 6px;font-size:12px;font-weight:500;color:var(--card-ink-2);letter-spacing:.02em}
.menu .sep{height:1px;background:var(--hair);margin:6px 10px}
.menu .sep + h3,.menu h3.gap{margin-top:10px}
.chips{display:grid;grid-template-columns:repeat(5,1fr);gap:2px}
.chip{position:relative;display:flex;align-items:center;justify-content:center;height:32px;border-radius:8px;font-size:12.5px;font-weight:500;font-variant-numeric:tabular-nums;
  color:var(--card-ink);transition:transform var(--d-snappy) var(--snappy)}
.chip::before,.item::before{background:var(--hover)}
.chip:hover::before{opacity:1}
.chip[disabled],.item[disabled]{opacity:.4;cursor:default;pointer-events:none}
.chip:active{transform:scale(.94);transition-duration:90ms}
.chip[aria-pressed=true],.chip[aria-checked=true]{background:var(--card-ink);color:var(--card)}
.seg{display:flex;gap:2px;padding:2px;border-radius:10px;background:var(--hover)}
.seg .chip{flex:1;height:30px}
.item{position:relative;display:flex;align-items:center;gap:10px;width:100%;min-height:36px;padding:6px 10px;border-radius:8px;font-size:13px;color:var(--card-ink);text-align:left}
.item:hover::before{opacity:1}
.item small{margin-left:auto;color:var(--card-ink-2);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
.item[role=menuitemradio][aria-checked=true]::after{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--card-ink);margin-left:10px}
.item[role=menuitemradio]:not([aria-checked=true])::after{content:"";flex:none;width:6px;margin-left:10px}
/* switch: a track with a knob, for on/off rows */
.sw{position:relative;flex:none;width:30px;height:18px;margin-left:auto;border-radius:9px;background:var(--sw-off)}
.item small + .sw{margin-left:10px}
.sw::before{content:"";position:absolute;inset:0;border-radius:inherit;background:var(--card-ink);opacity:0;transition:opacity var(--d-fade) var(--fade)}
.sw::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--card);box-shadow:0 1px 2px rgba(0,0,0,.3);
  transition:transform var(--d-snappy) var(--snappy)}
.item[aria-checked=true] .sw::before{opacity:1}
.item[aria-checked=true] .sw::after{transform:translateX(12px)}
.note{margin:6px 10px 4px;font-size:12px;line-height:1.5;color:var(--card-ink-2)}
.note.bad{color:#b4234f}
@media (prefers-color-scheme:dark){.note.bad{color:#ff8cae}}
.note a,.link{color:var(--card-ink);text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.slider{display:flex;align-items:center;gap:8px;padding:4px 10px}
.slider input{flex:1;min-width:0;margin:0;accent-color:var(--card-ink)}
.slider output{min-width:44px;text-align:right;font-variant-numeric:tabular-nums;font-size:12.5px;font-weight:500}
.stat{margin:6px 10px 2px;font-size:12px;font-weight:500;line-height:1.5;color:var(--card-ink-2);font-variant-numeric:tabular-nums}
/* the buffer line stays readable at the menu's foot while a tall menu scrolls (YouTube's lite menu does) */
.stat.foot{position:sticky;bottom:-6px;margin:6px -6px -6px;padding:7px 16px 9px;background:var(--card);border-top:1px solid var(--hair)}

/* centre HUD: seek preview, level meters, speed */
.hud{position:absolute;left:50%;top:50%;min-width:96px;padding:10px 16px;border-radius:14px;background:var(--bar);color:var(--paper);pointer-events:none;text-align:center;
  backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);opacity:0;transform:translate(-50%,-50%) scale(calc(1 - .06 * var(--travel)));
  transition:opacity var(--d-exit) var(--exit),transform var(--d-exit) var(--exit)}
.hud[data-on]{opacity:1;transform:translate(-50%,-50%);transition:opacity 120ms var(--fade),transform var(--d-soft) var(--soft)}
.hud b{display:block;font-size:22px;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:.01em}
.hud span{font-size:12px;color:rgba(244,243,240,.75);font-variant-numeric:tabular-nums}
.meter{width:140px;height:4px;margin:8px auto 2px;border-radius:2px;background:rgba(244,243,240,.22);overflow:hidden}
.meter i{display:block;height:100%;background:var(--paper);transform-origin:0 50%;transition:transform 90ms linear}
.hold{position:absolute;top:14px;left:50%;display:flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:10px;background:var(--bar);
  font-weight:600;font-variant-numeric:tabular-nums;pointer-events:none;opacity:0;transform:translate(-50%,calc(-8px * var(--travel)));
  backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);transition:opacity var(--d-exit) var(--exit),transform var(--d-exit) var(--exit)}
.hold[data-on]{opacity:1;transform:translate(-50%,0);transition:opacity 120ms var(--fade),transform var(--d-soft) var(--soft)}
.toast{position:absolute;left:50%;bottom:calc(var(--lift) + var(--gap));max-width:min(80%,460px);padding:8px 14px;border-radius:12px;background:var(--card);color:var(--card-ink);
  font-size:13px;line-height:1.45;box-shadow:var(--card-shadow);pointer-events:none;opacity:0;transform:translate(-50%,calc(8px * var(--travel)));
  transition:opacity var(--d-exit) var(--exit),transform var(--d-exit) var(--exit)}
.toast[data-on]{opacity:1;transform:translate(-50%,0);transition:opacity var(--d-fade) var(--fade),transform var(--d-soft) var(--soft)}
.root:not([data-chrome]) .toast{bottom:16px}

/* subtitles: lifted above the bar while it shows */
.cues{position:absolute;left:6%;right:6%;bottom:9%;display:flex;flex-direction:column;align-items:center;gap:4px;pointer-events:none;transition:transform var(--d-exit) var(--exit)}
.root[data-chrome] .cues{transform:translateY(calc(-1 * var(--lift) + 8px));transition:transform var(--d-soft) var(--soft)}
.cue{max-width:100%;padding:3px 10px 4px;border-radius:7px;background:rgba(16,17,21,.62);color:#fff;text-align:center;white-space:pre-line;
  font-size:var(--cue-size,22px);font-weight:500;line-height:1.35;text-wrap:balance;opacity:0;transform:translateY(4px);transition:opacity 140ms linear,transform var(--d-snappy) var(--snappy)}
.cue[data-on]{opacity:1;transform:none}
.cue.sub{font-size:calc(var(--cue-size,22px) * .78);color:rgba(255,255,255,.86);font-weight:400}

/* lite (the site's own controls): a small way in, top left, only while the pointer is over the video */
.back{position:absolute;top:10px;left:10px;pointer-events:auto;opacity:0;transform:translateY(-4px);transition:opacity var(--d-exit) var(--exit),transform var(--d-exit) var(--exit)}
.root[data-native][data-hover] .back{opacity:1;transform:none;transition:opacity var(--d-fade) var(--fade),transform var(--d-soft) var(--soft)}
.root:not([data-native]) .back{display:none}
.root[data-native]:not([data-hover]) .back{pointer-events:none}

/* frame strip sheet */
.sheet{position:absolute;inset:12px 12px calc(var(--lift) + var(--gap));border-radius:14px;background:var(--card);color:var(--card-ink);pointer-events:auto;display:flex;flex-direction:column;
  box-shadow:var(--card-shadow);opacity:0;transform:translateY(calc(10px * var(--travel))) scale(calc(1 - .02 * var(--travel)));visibility:hidden;
  transition:opacity var(--d-exit) var(--exit),transform var(--d-exit) var(--exit),visibility 0s var(--d-exit)}
.sheet[data-open]{opacity:1;transform:none;visibility:visible;transition:opacity var(--d-fade) var(--fade),transform var(--d-soft) var(--soft),visibility 0s}
.sheet header{display:flex;align-items:center;gap:6px;padding:10px 12px 8px;border-bottom:1px solid var(--hair);overflow-x:auto;scrollbar-width:none}
.sheet header strong{font-size:14px;font-weight:600;margin-right:6px;white-space:nowrap}
.sheet header .seg{margin:0;flex:none}
.sheet header .chip{padding:0 10px;white-space:nowrap}
.sheet .tool{position:relative;height:30px;padding:0 10px;border-radius:8px;font-size:12.5px;font-weight:500;display:inline-flex;align-items:center;color:var(--card-ink);white-space:nowrap}
.sheet .tool::before{content:"";position:absolute;inset:0;border-radius:inherit;background:var(--hover);opacity:0;transition:opacity 120ms linear}
.sheet .tool:hover::before{opacity:1}
.sheet .tool.primary{background:var(--card-ink);color:var(--card)}
.frames{flex:1;overflow:auto;padding:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;align-content:start;overscroll-behavior:contain}
.frame{display:flex;flex-direction:column;gap:4px;border-radius:8px;cursor:pointer;opacity:0;transform:translateY(calc(6px * var(--travel)));transition:opacity var(--d-fade) var(--fade),transform var(--d-soft) var(--soft)}
.frame[data-on]{opacity:1;transform:none}
.frame canvas{width:100%;height:auto;border-radius:6px;background:#e6e4df;display:block;transition:transform var(--d-snappy) var(--snappy)}
.frame:hover canvas{transform:scale(1.025)}
.frame span{font-size:12px;font-weight:500;color:var(--card-ink-2);font-variant-numeric:tabular-nums}
.progress-line{height:2px;background:var(--hair);margin:0 12px}
.progress-line i{display:block;height:100%;background:var(--card-ink);transform-origin:0 50%;transform:scaleX(0);transition:transform 200ms linear}

/* touch: bigger targets */
@media (pointer:coarse){.btn{min-width:42px;height:42px}.row{height:44px}.chip,.seg .chip{height:40px}.item{min-height:44px}.prog{height:26px}.track{top:12px}.knob{top:8px;scale:1}
  .tip{bottom:30px}}
/* reduced motion: nothing travels or scales, fades stay short */
@media (prefers-reduced-motion:reduce){:host{--travel:0;--d-soft:180ms;--d-snappy:150ms}
  .btn:active,.chip:active,.frame:hover canvas{transform:none}.prog:hover .track,.prog[data-drag] .track{transform:none}}
`;
})(typeof globalThis !== 'undefined' ? globalThis : this);
