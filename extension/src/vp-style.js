/* 通用播放器 — the overlay's stylesheet. It lives in a closed shadow root, so it is a string here (vp-ui.js adopts it)
 * rather than a page stylesheet: nothing leaks into the site and the site's CSS cannot reach in.
 * 场记 Slate: ink bar, paper cards, hairlines, pink only for the played part of the bar and a live dot.
 * Motion: transform and opacity only, CSS transitions (so every change is interruptible) on sampled springs. */
(function (root) {
  'use strict';
  if (root.__BTR_VP_STYLE__) return;
  const SPRING = 'linear(0,0.04,0.135,0.257,0.385,0.508,0.618,0.713,0.792,0.855,0.903,0.94,0.966,0.985,0.997,1.005,1.009,1.011,1.011,1.01,1.009,1.008,1.007,1.005,1.004,1.003,1.002,1.001,1)';
  const SMOOTH = 'linear(0,0.079,0.236,0.403,0.551,0.671,0.764,0.833,0.883,0.919,0.945,0.962,0.974,0.983,0.988,0.992,0.995,0.997,0.998,0.998,1)';
  root.__BTR_VP_STYLE__ = `
:host{all:initial;display:block;contain:layout style;font:13px/1.4 -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
  -webkit-font-smoothing:antialiased;color:#f4f3f0;user-select:none;-webkit-user-select:none;
  --ink:#101115;--paper:#f4f3f0;--card:#fdfcfa;--card-ink:#171922;--card-ink-2:#545969;--hair:rgba(23,25,34,.1);
  --bar:rgba(16,17,21,.74);--accent:#fb7299;--spring:${SPRING};--smooth:${SMOOTH}}
*,*::before,*::after{box-sizing:border-box}
button{all:unset;cursor:pointer;-webkit-tap-highlight-color:transparent}
button:focus-visible{outline:2px solid var(--paper);outline-offset:2px;border-radius:8px}
svg{display:block;flex:none}
.root{position:absolute;inset:0;overflow:hidden;touch-action:none;pointer-events:auto}
.root[data-native]{pointer-events:none}
.root[data-hide-cursor]{cursor:none}
.layer{position:absolute;inset:0;pointer-events:none}
.sr{transition:opacity 280ms var(--smooth)}

/* chrome: top strip + bottom bar, shown on activity */
.chrome{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity 240ms var(--smooth)}
.root[data-chrome] .chrome{opacity:1}
.bar,.top{position:absolute;left:12px;right:12px;pointer-events:auto;transform:translateY(10px);transition:transform 520ms var(--spring)}
.root[data-chrome] .bar,.root[data-chrome] .top{transform:none}
.root:not([data-chrome]) .bar,.root:not([data-chrome]) .top{pointer-events:none}
.top{top:12px;display:flex;justify-content:flex-end;gap:6px;transform:translateY(-10px)}
.bar{bottom:12px;padding:6px 10px 8px;border-radius:14px;background:var(--bar);backdrop-filter:blur(18px) saturate(1.4);-webkit-backdrop-filter:blur(18px) saturate(1.4)}
.root[data-small] .bar{left:6px;right:6px;bottom:6px;padding:4px 6px 6px;border-radius:10px}
.pill{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;border-radius:13px;background:var(--bar);font-size:12px;font-weight:500;color:var(--paper);
  backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px)}

/* progress */
.prog{position:relative;height:18px;margin:0 2px;cursor:pointer;touch-action:none}
.track{position:absolute;left:0;right:0;top:8px;height:3px;border-radius:2px;background:rgba(244,243,240,.2);transform-origin:50% 50%;transition:transform 300ms var(--spring)}
.prog:hover .track,.prog[data-drag] .track{transform:scaleY(1.7)}
.buf{position:absolute;top:0;bottom:0;background:rgba(244,243,240,.28);border-radius:2px}
.played{position:absolute;inset:0;background:var(--accent);border-radius:2px;transform-origin:0 50%;transform:scaleX(0)}
.knob{position:absolute;top:4px;left:0;width:11px;height:11px;margin-left:-5.5px;border-radius:50%;background:var(--paper);
  transition:scale 300ms var(--spring)}
.knob{scale:0}.prog:hover .knob,.prog[data-drag] .knob{scale:1}
.mark{position:absolute;top:3px;width:2px;height:12px;margin-left:-1px;background:var(--paper);border-radius:1px}
.loop{position:absolute;top:8px;height:3px;background:rgba(244,243,240,.55)}
.tip{position:absolute;bottom:22px;left:0;padding:3px 7px;border-radius:7px;background:var(--card);color:var(--card-ink);font-size:12px;font-weight:500;
  font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;opacity:0;translate:-50% 4px;transition:opacity 160ms var(--smooth),translate 360ms var(--spring)}
.prog:hover .tip,.prog[data-drag] .tip{opacity:1;translate:-50% 0}

.row{display:flex;align-items:center;gap:2px;height:34px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:32px;height:32px;padding:0 7px;border-radius:9px;color:var(--paper);
  font-size:13px;font-weight:500;transition:background-color 160ms linear,transform 300ms var(--spring)}
.btn:hover{background:rgba(244,243,240,.12)}
.btn:active{transform:scale(.92)}
.btn[aria-pressed=true]{background:var(--paper);color:var(--card-ink)}
.btn[data-busy]::after{content:"";width:5px;height:5px;border-radius:50%;background:var(--accent);margin-left:2px}
.btn .lbl{white-space:nowrap}
.time{padding:0 6px;font-variant-numeric:tabular-nums;font-size:12.5px;color:rgba(244,243,240,.78);white-space:nowrap}
.grow{flex:1}
.vol{display:flex;align-items:center}
.vol input{width:0;opacity:0;transition:width 360ms var(--spring),opacity 200ms linear;accent-color:#f4f3f0}
.vol:hover input,.vol:focus-within input{width:72px;opacity:1}
.root[data-small] .wide-only{display:none}
.root[data-narrow] .mid-only{display:none}

/* menus: paper cards that grow from their button */
.menu{position:absolute;bottom:64px;right:12px;min-width:220px;max-width:min(340px,calc(100% - 24px));max-height:calc(100% - 84px);overflow:auto;padding:8px;border-radius:14px;
  background:var(--card);color:var(--card-ink);box-shadow:0 0 0 1px var(--hair),0 18px 40px -16px rgba(0,0,0,.45);pointer-events:auto;
  opacity:0;transform:translateY(6px) scale(.96);transform-origin:var(--ox,90%) 100%;visibility:hidden;
  transition:opacity 180ms var(--smooth),transform 460ms var(--spring),visibility 0s 460ms;overscroll-behavior:contain}
.menu[data-open]{opacity:1;transform:none;visibility:visible;transition:opacity 180ms var(--smooth),transform 460ms var(--spring),visibility 0s}
.root[data-small] .menu{bottom:52px;right:6px;max-height:calc(100% - 60px)}
.menu h3{margin:4px 6px 6px;font-size:12px;font-weight:500;color:var(--card-ink-2);letter-spacing:.02em}
.menu .sep{height:1px;background:var(--hair);margin:6px 4px}
.chips{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;padding:0 2px}
.chip{display:flex;align-items:center;justify-content:center;height:30px;border-radius:8px;font-size:12.5px;font-weight:500;font-variant-numeric:tabular-nums;color:var(--card-ink);
  transition:background-color 140ms linear,transform 300ms var(--spring)}
.chip:hover{background:rgba(23,25,34,.06)}
.chip[disabled],.item[disabled]{opacity:.4;cursor:default;pointer-events:none}
.chip:active{transform:scale(.94)}
.chip[aria-pressed=true],.chip[aria-checked=true]{background:var(--card-ink);color:var(--paper)}
.seg{display:flex;gap:2px;padding:2px;margin:0 2px;border-radius:9px;background:rgba(23,25,34,.06)}
.seg .chip{flex:1;height:28px}
.item{display:flex;align-items:center;gap:10px;width:100%;min-height:34px;padding:6px 8px;border-radius:8px;font-size:13px;color:var(--card-ink)}
.item:hover{background:rgba(23,25,34,.06)}
.item small{margin-left:auto;color:var(--card-ink-2);font-size:12px;font-variant-numeric:tabular-nums}
.item[aria-checked=true]::after{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--card-ink);margin-left:10px}
.note{margin:6px 8px 4px;font-size:12px;line-height:1.5;color:var(--card-ink-2)}
.note.bad{color:#b4234f}
.note a,.link{color:var(--card-ink);text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.slider{display:flex;align-items:center;gap:8px;padding:4px 8px}
.slider input{flex:1;accent-color:#171922}
.slider output{min-width:44px;text-align:right;font-variant-numeric:tabular-nums;font-size:12.5px;font-weight:500}
.stat{margin:6px 8px 2px;font:500 11.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--card-ink-2);font-variant-numeric:tabular-nums}

/* centre HUD: seek preview, level meters, hold-speed chip */
.hud{position:absolute;left:50%;top:50%;padding:10px 16px;border-radius:14px;background:var(--bar);color:var(--paper);pointer-events:none;text-align:center;
  backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);opacity:0;transform:translate(-50%,-50%) scale(.92);
  transition:opacity 160ms var(--smooth),transform 420ms var(--spring)}
.hud[data-on]{opacity:1;transform:translate(-50%,-50%)}
.hud b{display:block;font-size:22px;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:.01em}
.hud span{font-size:12px;color:rgba(244,243,240,.72);font-variant-numeric:tabular-nums}
.meter{width:140px;height:4px;margin:8px auto 2px;border-radius:2px;background:rgba(244,243,240,.22);overflow:hidden}
.meter i{display:block;height:100%;background:var(--paper);transform-origin:0 50%}
.hold{position:absolute;top:14px;left:50%;display:flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:15px;background:var(--bar);
  font-weight:600;font-variant-numeric:tabular-nums;pointer-events:none;opacity:0;transform:translate(-50%,-8px);transition:opacity 160ms var(--smooth),transform 420ms var(--spring)}
.hold[data-on]{opacity:1;transform:translate(-50%,0)}
.hold svg{animation:none}
.toast{position:absolute;left:50%;bottom:76px;max-width:min(80%,460px);padding:8px 14px;border-radius:12px;background:var(--card);color:var(--card-ink);font-size:13px;line-height:1.45;
  box-shadow:0 0 0 1px var(--hair),0 12px 30px -14px rgba(0,0,0,.5);pointer-events:none;opacity:0;transform:translate(-50%,8px);transition:opacity 180ms var(--smooth),transform 460ms var(--spring)}
.toast[data-on]{opacity:1;transform:translate(-50%,0)}
.root[data-small] .toast{bottom:56px}

/* subtitles */
.cues{position:absolute;left:6%;right:6%;bottom:9%;display:flex;flex-direction:column;align-items:center;gap:4px;pointer-events:none;transition:transform 460ms var(--spring)}
.root[data-chrome] .cues{transform:translateY(-58px)}
.cue{max-width:100%;padding:3px 10px 4px;border-radius:7px;background:rgba(16,17,21,.62);color:#fff;text-align:center;white-space:pre-line;
  font-size:var(--cue-size,22px);font-weight:500;line-height:1.35;text-wrap:balance;opacity:0;transform:translateY(4px);transition:opacity 140ms linear,transform 300ms var(--spring)}
.cue[data-on]{opacity:1;transform:none}
.cue.sub{font-size:calc(var(--cue-size,22px) * .78);color:rgba(255,255,255,.86);font-weight:400}

/* dormant (原生控件): a small way back */
.back{position:absolute;top:10px;left:10px;pointer-events:auto;opacity:0;transform:translateY(-4px);transition:opacity 200ms var(--smooth),transform 420ms var(--spring)}
.root[data-native][data-hover] .back{opacity:1;transform:none}
.root:not([data-native]) .back{display:none}

/* frame strip sheet */
.sheet{position:absolute;inset:12px 12px 64px;border-radius:14px;background:var(--card);color:var(--card-ink);pointer-events:auto;display:flex;flex-direction:column;
  box-shadow:0 0 0 1px var(--hair),0 18px 40px -16px rgba(0,0,0,.45);opacity:0;transform:translateY(10px) scale(.98);visibility:hidden;
  transition:opacity 200ms var(--smooth),transform 520ms var(--spring),visibility 0s 520ms}
.sheet[data-open]{opacity:1;transform:none;visibility:visible;transition:opacity 200ms var(--smooth),transform 520ms var(--spring),visibility 0s}
.sheet header{display:flex;align-items:center;gap:6px;padding:10px 12px 8px;border-bottom:1px solid var(--hair)}
.sheet header strong{font-size:14px;font-weight:600;margin-right:6px}
.sheet header .seg{margin:0;flex:none}
.sheet header .chip{padding:0 10px;white-space:nowrap}
.sheet .tool{height:28px;padding:0 10px;border-radius:8px;font-size:12.5px;font-weight:500;display:inline-flex;align-items:center;color:var(--card-ink)}
.sheet .tool:hover{background:rgba(23,25,34,.06)}
.sheet .tool.primary{background:var(--card-ink);color:var(--paper)}
.frames{flex:1;overflow:auto;padding:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;align-content:start;overscroll-behavior:contain}
.frame{display:flex;flex-direction:column;gap:4px;border-radius:8px;cursor:pointer;opacity:0;transform:translateY(6px);transition:opacity 200ms var(--smooth),transform 460ms var(--spring)}
.frame[data-on]{opacity:1;transform:none}
.frame canvas{width:100%;height:auto;border-radius:6px;background:#e6e4df;display:block;transition:transform 300ms var(--spring)}
.frame:hover canvas{transform:scale(1.025)}
.frame span{font-size:12px;font-weight:500;color:var(--card-ink-2);font-variant-numeric:tabular-nums}
.progress-line{height:2px;background:var(--hair);margin:0 12px}
.progress-line i{display:block;height:100%;background:var(--card-ink);transform-origin:0 50%;transform:scaleX(0);transition:transform 200ms linear}

@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition-duration:1ms!important;animation-duration:1ms!important}}
`;
})(typeof globalThis !== 'undefined' ? globalThis : this);
