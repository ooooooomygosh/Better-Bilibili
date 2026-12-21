/* BiliThrottle UI kit — design tokens, icons, the toast, the capsule's trailing slot and the one theme answer (T1),
 * for every surface: the isolated-world content scripts and the extension pages (popup, options, welcome).
 * Two looks share one set of names (--btr-*): classic (B 站's palette, pink accents) and 场记. scoped() + skin() give
 * a shadow root's `.root` the classic values and `.root.slate` the --sl-* tokens of src/slate.css (contract C5: fill
 * is ink, pink only marks), each with its own light and dark fallback where slate.css is missing (subdomains, live).
 */
(function (root) {
  'use strict';
  if (root.__BTR_UI__) return;

  // Colours follow Bilibili's own palette (text1/2/3, brand pink) so injected UI blends in.
  // `brand` is the accent (rings, borders, bars, tints); it is too light to carry white text (2.6:1).
  // Anything filled that holds white text or a white knob uses `brand-fill` (4.6:1); pink text on a
  // surface uses `brand-text`. `ok` / `danger` are text-safe (≥ 4.5:1) on bg and bg2 in both themes.
  const LIGHT = {
    'brand': '#fb7299', 'brand-hover': '#e8618a', 'brand-soft': 'rgba(251,114,153,.12)', 'brand-ring': 'rgba(251,114,153,.35)',
    'brand-fill': '#d2376f', 'brand-fill-hover': '#bd2d61', 'on-brand': '#ffffff', 'brand-text': '#c22a60',
    'blue': '#00aeec',
    'text1': '#18191c', 'text2': '#61666d', 'text3': '#9499a0',
    'bg': '#ffffff', 'bg-float': 'rgba(255,255,255,.96)', 'bg2': '#f6f7f8', 'soft': '#f1f2f3', 'soft2': '#e3e5e7',
    'line': '#e3e5e7', 'line2': '#c9ccd0', 'danger': '#d0353a', 'danger-fill': '#c9343a', 'warn-bg': '#fff4e0', 'warn-fg': '#7a5212', 'ok': '#1a7d44',
    'shadow': '0 18px 50px rgba(0,0,0,.18)'
  };
  const DARK = {
    'brand': '#fb7299', 'brand-hover': '#ff8cae', 'brand-soft': 'rgba(251,114,153,.18)', 'brand-ring': 'rgba(251,114,153,.45)',
    'brand-fill': '#d2376f', 'brand-fill-hover': '#bd2d61', 'on-brand': '#ffffff', 'brand-text': '#ff8cae',
    'blue': '#00aeec',
    'text1': '#e3e5e7', 'text2': '#a2a7ae', 'text3': '#7d8188',
    'bg': '#1f2026', 'bg-float': 'rgba(31,32,38,.96)', 'bg2': '#17181c', 'soft': '#2a2b31', 'soft2': '#34363d',
    'line': '#2f3035', 'line2': '#45474e', 'danger': '#ff6b6f', 'danger-fill': '#c9343a', 'warn-bg': '#2b2312', 'warn-fg': '#e7cf9c', 'ok': '#5ccf8a',
    'shadow': '0 18px 50px rgba(0,0,0,.5)'
  };
  // Type scale: page title / section title / group title / field label & body / description / caption.
  // A label is never smaller than the text that explains it.
  const TYPE = {'fs-h1': '22px', 'fs-h2': '20px', 'fs-h3': '15px', 'fs-body': '14px', 'fs-hint': '13px', 'fs-cap': '12px'};
  // Radii: controls / cards and groups / panels and dialogs / pills.
  const RADIUS = {'r-sm': '8px', 'r-md': '12px', 'r-lg': '16px', 'r-pill': '999px'};
  const MOTION = {fast: 140, mid: 220, slow: 320};
  const EASE = 'cubic-bezier(.2,.75,.25,1)';
  const EASE_IN = 'cubic-bezier(.4,0,1,1)';
  /* ---------- motion tokens: three springs, one exit ----------
   * Each spring is a damped mass-spring x(t) = 1 − e^(−ζω₀t)(cos ω_d t + ζω₀/ω_d · sin ω_d t), sampled at 28 even steps
   * up to the time it stays within 0.1% of rest and written as CSS linear() (springCurve below; the same numbers sit in
   * slate.css, tests/slate.test.cjs keeps them equal). Normalised to its settling time, a spring's shape depends on ζ
   * alone, so the duration token sets its length:
   *   snappy  ζ .72  240ms  presses, toggles, segmented thumbs, chips (≈4% over, gone by 60%)
   *   soft    ζ .86  420ms  panels, sheets, menus, popovers (≈0.5% over)
   *   fade    ζ 1    200ms  opacity and colour (critically damped, never over)
   *   exit    cubic-bezier(.3,0,.8,.15) 160ms  anything leaving: faster than it came, accelerating away
   * Script motion (ui.motion below) runs the same springs analytically, so a reversal keeps the velocity it had. */
  const SPRINGS = Object.freeze({
    snappy: Object.freeze({zeta: .72, ms: 240}),
    soft: Object.freeze({zeta: .86, ms: 420}),
    fade: Object.freeze({zeta: 1, ms: 200})
  });
  const EASE_EXIT = 'cubic-bezier(.3,0,.8,.15)', EXIT_MS = 160, PRESS_MS = 90, PRESS_SCALE = .97;
  /** A spring as CSS linear(): `steps` even samples up to the settling time (within 0.1% for 10 further steps). */
  function springCurve(zeta, steps = 28) {
    const w0 = 2 * Math.PI, wd = w0 * Math.sqrt(Math.max(0, 1 - zeta * zeta));
    const x = t => zeta < 1 ? 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + zeta * w0 / wd * Math.sin(wd * t))
      : 1 - Math.exp(-w0 * t) * (1 + w0 * t);
    let T = 0;
    for (;;) { T += .001; let calm = true; for (let k = 0; k < 10 && calm; k++) calm = Math.abs(1 - x(T + k * .02)) < 1e-3; if (calm || T > 20) break; }
    const pts = Array.from({length: steps + 1}, (_, i) => i === 0 ? 0 : i === steps ? 1 : Math.round(x(T * i / steps) * 1000) / 1000);
    return 'linear(' + pts.join(',') + ')';
  }
  const CURVE = Object.freeze(Object.fromEntries(Object.entries(SPRINGS).map(([k, s]) => [k, springCurve(s.zeta)])));
  const motionTokens = `--btr-spring-snappy:${CURVE.snappy};--btr-spring-soft:${CURVE.soft};--btr-ease-fade:${CURVE.fade};--btr-ease-exit:${EASE_EXIT};` +
    `--btr-d-snappy:${SPRINGS.snappy.ms}ms;--btr-d-soft:${SPRINGS.soft.ms}ms;--btr-d-fade:${SPRINGS.fade.ms}ms;--btr-d-exit:${EXIT_MS}ms;--btr-d-press:${PRESS_MS}ms;--btr-press:${PRESS_SCALE};--btr-stagger:24ms`;
  // Reduced motion: nothing scales or travels; springs shorten to a fade's length.
  const stillTokens = '--btr-press:1;--btr-d-snappy:150ms;--btr-d-soft:180ms';
  const FONT = '-apple-system,BlinkMacSystemFont,"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei","Segoe UI",sans-serif';

  /* 场记: each --btr-* name → [--sl-* token, light fallback, dark fallback]. Fill is ink, the text on it card (16:1);
   * pink only marks (rings, dots, a meter's last 10%). Glass tiers (C6) as --btr-g*: T1 the disc (settled tint: no
   * settle layer under it), T3 sheets and popovers, T4 toasts, T4-dark the toast over the picture. */
  const SLATE = {
    'brand': ['--sl-pink', '#fb7299', '#fb7299'], 'brand-hover': ['--sl-pink', '#fb7299', '#fb7299'],
    'brand-soft': ['--sl-state-selected', 'rgba(20,20,22,.08)', 'rgba(238,235,229,.08)'], 'brand-ring': ['--sl-focus', '#b8265c', '#ff8cae'],
    'brand-fill': ['--sl-ink', '#141416', '#eeebe5'], 'brand-fill-hover': ['--sl-ink-2', '#46484f', '#b0afaa'],
    'on-brand': ['--sl-card', '#f8f7f5', '#222227'], 'brand-text': ['--sl-ink', '#141416', '#eeebe5'], 'blue': ['--sl-ink-2', '#46484f', '#b0afaa'],
    'text1': ['--sl-ink', '#141416', '#eeebe5'], 'text2': ['--sl-ink-2', '#46484f', '#b0afaa'], 'text3': ['--sl-ink-3', '#5f6168', '#939398'],
    'bg': ['--sl-card', '#f8f7f5', '#222227'], 'bg-float': ['--sl-card', '#f8f7f5', '#222227'], 'bg2': ['--sl-paper', '#efeeeb', '#151518'],
    'soft': ['--sl-paper-2', '#e7e5e1', '#1c1c20'], 'soft2': ['--sl-sunk', '#e2e0db', '#0e0e10'],
    'line': ['--sl-rule', 'rgba(20,20,22,.10)', 'rgba(238,235,229,.10)'], 'line2': ['--sl-rule-2', 'rgba(20,20,22,.18)', 'rgba(238,235,229,.18)'],
    'shadow': ['--sl-shadow-float', '0 12px 32px -12px rgba(20,20,22,.22),0 2px 8px -2px rgba(20,20,22,.08)', '0 16px 40px -12px rgba(0,0,0,.72),0 2px 8px rgba(0,0,0,.3)'],
    'state-hover': ['--sl-state-hover', 'rgba(20,20,22,.06)', 'rgba(238,235,229,.06)'], 'state-press': ['--sl-state-press', 'rgba(20,20,22,.12)', 'rgba(238,235,229,.12)'],
    'state-selected': ['--sl-state-selected', 'rgba(20,20,22,.08)', 'rgba(238,235,229,.08)'],
    'focus-ring': ['--sl-focus-ring', '2px solid #b8265c', '2px solid #ff8cae'],
    'font': ['--sl-sans', FONT, FONT], 'mono': ['--sl-mono', 'ui-monospace,Menlo,Consolas,monospace', 'ui-monospace,Menlo,Consolas,monospace'],
    'ease': ['--sl-ease-out', EASE, EASE], 'ease-in': ['--sl-ease-in', EASE_IN, EASE_IN],
    'fast': ['--sl-dur-1', '100ms', '100ms'], 'mid': ['--sl-dur-2', '180ms', '180ms'], 'slow': ['--sl-dur-3', '280ms', '280ms'],
    'r-sm': ['--sl-r-m', '8px', '8px'], 'r-md': ['--sl-r-l', '12px', '12px'], 'r-lg': ['--sl-r-xl', '16px', '16px'], 'r-pill': ['--sl-r-full', '999px', '999px'],
    'r-panel': ['--sl-r-panel', '24px', '24px'],
    // A press follows slate.css's 动效 switch and reduced motion (--sl-scale-press goes to 1 there).
    'press': ['--sl-scale-press', '.97', '.97'],
    'g-rim': ['--sl-glass-line', 'rgba(255,255,255,.75)', 'rgba(255,255,255,.12)'],
    // The finished C6 recipes, not rebuilt here: tint, filter (blur + saturate + brightness), rim+lens edge and shadow
    // per tier, so reduced transparency, more contrast and forced colours (slate.css switches these tokens) reach every
    // shadow root. The fallbacks are slate.css's own values for pages without it (subdomains, live).
    'g1-tint': ['--sl-g-tint-1-settled', 'rgba(250,248,244,.78)', 'rgba(30,30,34,.76)'],
    'g1-filter': ['--sl-g-filter-1', 'blur(20px) saturate(180%) brightness(1.04)', 'blur(20px) saturate(160%) brightness(.88)'],
    'g3-tint': ['--sl-g-tint-3', 'rgba(250,248,244,.72)', 'rgba(30,30,34,.72)'],
    'g3-filter': ['--sl-g-filter-3', 'blur(28px) saturate(180%) brightness(1.04)', 'blur(28px) saturate(160%) brightness(.88)'],
    'g4-tint': ['--sl-g-tint-4', 'rgba(250,248,244,.8)', 'rgba(30,30,34,.8)'],
    'g4-filter': ['--sl-g-filter-4', 'blur(12px) saturate(180%) brightness(1.04)', 'blur(12px) saturate(160%) brightness(.88)'],
    'g4-dark-tint': ['--sl-g-dark-tint', 'rgba(20,20,24,.66)', 'rgba(20,20,24,.66)'],
    'g4-dark-filter': ['--sl-g-filter-dark-4', 'blur(12px) saturate(140%) brightness(.9)', 'blur(12px) saturate(140%) brightness(.9)'],
    'g-edge': ['--sl-g-edge', 'inset 0 1px 0 rgba(255,255,255,.8),inset 0 -1px 0 rgba(255,255,255,.28),inset 0 0 0 .5px rgba(255,255,255,.45),inset 0 10px 16px -12px rgba(255,255,255,.9),inset 0 -10px 16px -14px rgba(20,20,22,.14)',
      'inset 0 1px 0 rgba(255,255,255,.14),inset 0 -1px 0 rgba(255,255,255,.05),inset 0 0 0 .5px rgba(255,255,255,.1),inset 0 10px 16px -12px rgba(255,255,255,.1),inset 0 -10px 16px -14px rgba(0,0,0,.55)'],
    'g-edge-dark': ['--sl-g-edge-dark', 'inset 0 1px 0 rgba(255,255,255,.16),inset 0 0 0 .5px rgba(255,255,255,.12)', 'inset 0 1px 0 rgba(255,255,255,.16),inset 0 0 0 .5px rgba(255,255,255,.12)'],
    'g-shadow-1': ['--sl-g-shadow-1', '0 0 0 .5px rgba(20,20,22,.12),0 12px 32px -12px rgba(20,20,22,.22),0 2px 8px -2px rgba(20,20,22,.08)', '0 0 0 .5px rgba(0,0,0,.7),0 16px 40px -12px rgba(0,0,0,.72),0 2px 8px rgba(0,0,0,.3)'],
    'g-shadow-2': ['--sl-g-shadow-2', '0 0 0 .5px rgba(0,0,0,.35),0 8px 24px -12px rgba(0,0,0,.5)', '0 0 0 .5px rgba(0,0,0,.35),0 8px 24px -12px rgba(0,0,0,.5)'],
    'g-shadow-3': ['--sl-g-shadow-3', '0 0 0 .5px rgba(20,20,22,.12),0 24px 48px -20px rgba(20,20,22,.3),0 4px 12px -4px rgba(20,20,22,.08)', '0 0 0 .5px rgba(0,0,0,.7),0 24px 48px -20px rgba(0,0,0,.72),0 4px 12px -4px rgba(0,0,0,.4)'],
    'g-shadow-4': ['--sl-g-shadow-4', '0 0 0 .5px rgba(20,20,22,.12),0 12px 32px -12px rgba(20,20,22,.22),0 2px 8px -2px rgba(20,20,22,.08)', '0 0 0 .5px rgba(0,0,0,.7),0 16px 40px -12px rgba(0,0,0,.72),0 2px 8px rgba(0,0,0,.3)'],
    'g-border': ['--sl-g-border', '0 solid transparent', '0 solid transparent'],
    'g-ink-on-dark': ['--sl-g-ink-on-dark', '#fff', '#fff'],
    'scrim': ['--sl-g-scrim', 'rgba(243,240,234,.4)', 'rgba(15,15,17,.4)']
  };
  const slateDecl = i => Object.entries(SLATE).map(([k, v]) => `--btr-${k}:var(${v[0]},${v[i]})`).join(';');

  const decl = map => Object.entries(map).map(([k, v]) => `--btr-${k}:${v}`).join(';');
  const lightTokens = decl(LIGHT), darkTokens = decl(DARK);
  const slateLight = slateDecl(1), slateDark = slateDecl(2);
  const base = `--btr-ease:${EASE};--btr-ease-in:${EASE_IN};--btr-fast:${MOTION.fast}ms;--btr-mid:${MOTION.mid}ms;--btr-slow:${MOTION.slow}ms;${motionTokens};--btr-font:${FONT};${decl(TYPE)};${decl(RADIUS)}`;
  /** Token CSS for a shadow root: light on `sel`, dark on `sel.dark`, 场记 on `sel.slate` (light and dark). */
  // Reduced transparency and more contrast: solid glass with no filter. slate.css does this through the tokens on www;
  // the block here covers the fallbacks on pages without it.
  const SOLID = (sel, paper, dark) => `${sel}{--btr-g1-tint:${paper};--btr-g3-tint:${paper};--btr-g4-tint:${paper};--btr-g4-dark-tint:${dark};--btr-g1-filter:none;--btr-g3-filter:none;--btr-g4-filter:none;--btr-g4-dark-filter:none}`;
  /* Under <html data-btr-theme-flip> (one frame of a theme change, slate-boot.js) shadow roots drop their colour
     transitions as the light DOM does, so panels change with the page; the tripled id outranks any !important. */
  const FLIP_N = ':host-context(html[data-btr-theme-flip]) :not(#btr-n#btr-n#btr-n)';
  const FLIP = `${FLIP_N},${FLIP_N}::before,${FLIP_N}::after{transition:none!important}`;
  const scopeCSS = sel => `${sel}{${base};${lightTokens}}${sel}.dark{${darkTokens}}${sel}.slate{${slateLight}}${sel}.slate.dark{${slateDark}}${FLIP}` +
    `@media (prefers-reduced-motion:reduce){${sel},${sel}.slate.slate.slate{${stillTokens}}}` +
    `@media (prefers-reduced-transparency:reduce),(prefers-contrast:more){${SOLID(`${sel}.slate`, 'var(--sl-glass-solid,#f6f4ef)', '#18181c')}${SOLID(`${sel}.slate.dark`, 'var(--sl-glass-solid,#1d1d21)', '#18181c')}}`;
  // Every standard panel uses the same shadow selector. Custom scopes keep their own selectors.
  let rootCSS;
  const scoped = (sel = '.root') => sel === '.root' ? (rootCSS ??= scopeCSS(sel)) : scopeCSS(sel);
  /** 场记's tokens on one surface whatever the look: the floating button off the capsule pages (K8). `sel` light,
   * `dark` the same surface dark; the fallbacks where slate.css is missing. */
  const inkScoped = (sel, dark) => `${sel}{${slateLight}}${dark}{${slateDark}}` +
    `@media (prefers-reduced-transparency:reduce),(prefers-contrast:more){${SOLID(sel, 'var(--sl-glass-solid,#f6f4ef)', '#18181c')}${SOLID(dark, 'var(--sl-glass-solid,#1d1d21)', '#18181c')}}`;
  /** Token CSS for an extension page: <html data-theme> decides, else the OS; <html data-slate> (场记, the default)
   * maps the names onto 场记's values (the fallbacks: no slate.css there). */
  const page = () => `:root{${base};${lightTokens};color-scheme:light}:root[data-theme=dark]{${darkTokens};color-scheme:dark}@media (prefers-color-scheme:dark){:root:not([data-theme]){${darkTokens};color-scheme:dark}}` +
    `:root[data-slate]{${slateLight}}:root[data-slate][data-theme=dark]{${slateDark}}@media (prefers-color-scheme:dark){:root[data-slate]:not([data-theme]){${slateDark}}}` +
    `@media (prefers-reduced-motion:reduce){:root,:root[data-slate][data-slate][data-slate]{${stillTokens}}}`;

  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : {matches: false};
  const darkOS = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : {matches: false, addEventListener() {}};
  const inPage = typeof document !== 'undefined' && typeof location !== 'undefined' && /^https?:$/.test(location.protocol);

  /** Play a WAAPI animation unless the user asked for reduced motion. Returns the Animation or null. */
  function animate(el, frames, opts) {
    if (!el || reduced.matches || typeof el.animate !== 'function') return null;
    return el.animate(frames, {easing: EASE, ...opts});
  }
  // Respect the animation clock, even during slow-motion inspection.
  function finishOnHide(animation) {
    const hidden = () => { if (document.hidden) animation.finish(); };
    document.addEventListener('visibilitychange', hidden);
    hidden();
    return animation.finished.catch(() => {}).finally(() => document.removeEventListener('visibilitychange', hidden));
  }
  /** Fade an element out and remove it. */
  function fadeOut(el, ms = MOTION.mid, frames) {
    if (!el) return Promise.resolve();
    const a = animate(el, frames || [{opacity: 1}, {opacity: 0}], {duration: ms, easing: EASE_IN, fill: 'forwards'});
    if (!a) { el.remove(); return Promise.resolve(); }
    return finishOnHide(a).then(() => el.remove());
  }
  /** Replace a status line's text and replay its entrance, even if the text is unchanged. */
  function flash(el, text, kind) {
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('error', kind === 'error');
    el.classList.toggle('ok', kind === 'ok');
    animate(el, [{opacity: 0, transform: 'translateY(-3px)'}, {opacity: 1, transform: 'none'}], {duration: MOTION.mid});
  }
  /* ---------- ui.motion: interruptible springs on the compositor ----------
   * One analytic spring per element and channel (key). A new target starts from where the running flight is, with the
   * velocity it has, so a menu reversed halfway turns round smoothly instead of jumping or restarting. The curve is
   * sampled once into keyframes and handed to Web Animations, which runs transform and opacity on the compositor; the
   * script does no per-frame work. will-change is set for the flight only. */
  const SETTLE = {};
  function settleOf(zeta) {
    if (SETTLE[zeta]) return SETTLE[zeta];
    const f = kinetic(zeta, 1, 0, 0, 1);
    let T = 0;
    for (let t = 0; t < 12; t += .004) if (Math.abs(1 - f(t).x) >= 1e-3) T = t;
    return (SETTLE[zeta] = T + .004);
  }
  // x(t) and v(t) of a damped spring from x0 with velocity v0 (units per second) toward target; response in seconds.
  function kinetic(zeta, response, x0, v0, target) {
    const w0 = 2 * Math.PI / response, a = x0 - target;
    if (zeta >= 1) {
      const c = v0 + w0 * a;
      return t => { const e = Math.exp(-w0 * t); return {x: target + e * (a + c * t), v: e * (c - w0 * (a + c * t))}; };
    }
    const wd = w0 * Math.sqrt(1 - zeta * zeta), z = zeta * w0, b = (v0 + z * a) / wd;
    return t => {
      const e = Math.exp(-z * t), cos = Math.cos(wd * t), sin = Math.sin(wd * t);
      return {x: target + e * (a * cos + b * sin), v: e * ((b * wd - z * a) * cos - (a * wd + z * b) * sin)};
    };
  }
  // exit: critically damped and short, so a leaving surface is out of the way at once and can still be caught.
  const KINDS = {...SPRINGS, exit: {zeta: 1, ms: EXIT_MS + 40}};
  const flights = new WeakMap();
  /** Move `node` along a spring toward target (0..1); render(x) returns one keyframe. Resolves true when it came to
   * rest, false when another target took over. opts: kind (snappy | soft | fade | exit), key (a channel per node),
   * start ({x, v} to start from instead of the running flight). */
  function spring(node, target, render, {kind = 'soft', key = 'pose', start} = {}) {
    if (!node || typeof node.animate !== 'function') return Promise.resolve(true);
    let map = flights.get(node);
    if (!map) flights.set(node, map = new Map());
    const prev = map.get(key);
    const at = start && Number.isFinite(start.x) ? {x: start.x, v: start.v || 0} : prev ? prev.read() : {x: 1 - target, v: 0};
    prev?.stop();
    const spec = KINDS[kind] || KINDS.soft, response = spec.ms / 1000 / settleOf(spec.zeta);
    const f = kinetic(spec.zeta, response, at.x, at.v, target);
    let end = 0;
    const span = Math.max(Math.abs(at.x - target), .05);
    for (let t = 0; t < 1.6; t += .004) { const s = f(t); if (Math.abs(s.x - target) > 1e-3 * span || Math.abs(s.v) > .02) end = t; }
    const duration = Math.max(16, Math.round((end + .004) * 1000));
    const n = Math.max(8, Math.min(48, Math.round(duration / 10)));
    const frames = Array.from({length: n + 1}, (_, i) => render(i === n ? target : f(duration * i / n / 1000).x));
    const lend = !node.style.willChange;
    if (lend) node.style.willChange = 'transform, opacity';
    const animation = node.animate(frames, {duration, fill: 'both'});
    return new Promise(resolve => {
      const flight = {
        target, animation,
        read: () => { const t = Math.max(0, animation.currentTime || 0) / 1000; return t * 1000 >= duration ? {x: target, v: 0} : f(t); },
        stop: () => finish(false)
      };
      const hidden = () => { if (document.hidden) finish(true); };
      function finish(done) {
        if (map.get(key) !== flight) return;
        map.delete(key);
        document.removeEventListener('visibilitychange', hidden);
        if (lend) node.style.willChange = '';
        animation.cancel();
        resolve(done);
      }
      map.set(key, flight);
      document.addEventListener('visibilitychange', hidden);
      animation.finished.then(() => finish(true), () => finish(false));
      hidden();
    });
  }
  /** Where a surface grows from: the trigger's centre in the surface's own box (clamped to it). */
  function originAt(node, trigger) {
    const r = node?.getBoundingClientRect(), t = trigger?.getBoundingClientRect?.();
    if (!r?.width || !t) return '';
    const x = Math.min(r.width, Math.max(0, t.left + t.width / 2 - r.left)), y = Math.min(r.height, Math.max(0, t.top + t.height / 2 - r.top));
    return `${Math.round(x)}px ${Math.round(y)}px`;
  }
  /** Open or close a floating surface (menu, popover, card). Opening grows from `scale` and `y` px toward its origin on
   * the soft spring; closing leaves faster on the exit spring. Either can be reversed mid-flight. Reduced motion:
   * opacity only. Resolves true at rest (after a close, hide the node then), false when interrupted. */
  function present(node, open, {origin, trigger, scale = .96, y = 6, kind} = {}) {
    if (!node) return Promise.resolve(true);
    if (open && !flights.get(node)?.has('pose')) {
      const o = origin || (trigger ? originAt(node, trigger) : '');
      if (o) node.style.transformOrigin = o;
    }
    const render = reduced.matches ? x => ({opacity: Math.max(0, Math.min(1, x))})
      : x => ({opacity: Math.max(0, Math.min(1, x * 1.25)), transform: `translateY(${((1 - x) * y).toFixed(2)}px) scale(${(scale + (1 - scale) * x).toFixed(4)})`});
    return spring(node, open ? 1 : 0, render, {kind: kind || (reduced.matches ? 'fade' : open ? 'soft' : 'exit')});
  }
  /** FLIP: measure nodes, run mutate(), then glide each from where it was to where it is (translate, and scale when
   * asked). The independent translate / scale properties leave the nodes' own transforms alone. */
  function flip(nodes, mutate, {kind = 'soft', scale = false} = {}) {
    const list = [...(nodes || [])].filter(n => n?.isConnected);
    const first = list.map(n => n.getBoundingClientRect());
    mutate?.();
    if (reduced.matches) return Promise.resolve();
    return Promise.all(list.map((n, i) => {
      if (!n.isConnected) return true;
      const a = first[i], b = n.getBoundingClientRect();
      if (!b.width || !b.height) return true;
      const dx = a.left - b.left, dy = a.top - b.top, sx = scale ? a.width / b.width : 1, sy = scale ? a.height / b.height : 1;
      if (Math.abs(dx) < .5 && Math.abs(dy) < .5 && Math.abs(sx - 1) < .004 && Math.abs(sy - 1) < .004) return true;
      return spring(n, 1, x => ({transformOrigin: '0 0', translate: `${(dx * (1 - x)).toFixed(2)}px ${(dy * (1 - x)).toFixed(2)}px`,
        scale: `${(sx + (1 - sx) * x).toFixed(4)} ${(sy + (1 - sy) * x).toFixed(4)}`}), {kind, key: 'flip', start: {x: 0, v: 0}});
    }));
  }
  /** Items that just appeared rise into place one after another: `step` ms apart, no later than the `cap`th. */
  function stagger(nodes, {y = 6, step = 24, cap = 8, kind = 'soft'} = {}) {
    if (reduced.matches) return;
    const spec = SPRINGS[kind] || SPRINGS.soft;
    [...(nodes || [])].forEach((n, i) => n?.animate?.([{opacity: 0, translate: `0 ${y}px`}, {opacity: 1, translate: '0 0'}],
      {duration: spec.ms, delay: Math.min(i, cap) * step, easing: CURVE[kind] || CURVE.soft, fill: 'backwards'}));
  }
  const motion = Object.freeze({SPRINGS, CURVE, EASE_EXIT, EXIT_MS, PRESS_MS, PRESS_SCALE, springCurve, spring, present, originAt, flip, stagger});

  /** Run fn once the page is shown: at once, or when a prerendered page is activated (contract C3, isolated world).
   * Nothing that requests, meters or spends quota may start in a page the user has not opened. */
  function whenActive(fn) {
    if (typeof document !== 'undefined' && document.prerendering) document.addEventListener('prerenderingchange', () => fn(), {once: true});
    else fn();
  }

  /* ---------- icons: one set, 24 viewBox, 1.8 stroke, round ends, currentColor ---------- */
  const ICONS = {
    // The extension's own mark: a TV with a gauge needle (B 站's screen, our throttle).
    throttle: '<path d="M7 3.5 9 6M17 3.5 15 6"/><rect x="2.5" y="6" width="19" height="15" rx="4.5"/><path d="M7 16.5a5 5 0 0 1 10 0"/><path d="m12 16.5 2.6-3"/>',
    close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    back: '<path d="m15 5-7 7 7 7"/>',
    up: '<path d="M12 19V5M6.5 10.5 12 5l5.5 5.5"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
    clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6M12 2v3"/>',
    search: '<path d="m20 20-4.2-4.2M10.8 17.6a6.8 6.8 0 1 0 0-13.6 6.8 6.8 0 0 0 0 13.6Z"/>',
    lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="3"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
    chevron: '<path d="m9 5 7 7-7 7"/>',
    // AI 模式: one four-point spark and a small one, drawn on the same 1.8 stroke as the rest.
    spark: '<path d="M10 5c.7 3.8 2.4 5.5 6.2 6.2-3.8.7-5.5 2.4-6.2 6.2-.7-3.8-2.4-5.5-6.2-6.2C7.6 10.5 9.3 8.8 10 5Z"/><path d="M18 3.5v4M16 5.5h4"/>',
    // The capsule's theme button shows the theme a press switches to: the moon in light, the sun in dark.
    moon: '<path d="M20 14.2A8 8 0 1 1 9.8 4a6.4 6.4 0 0 0 10.2 10.2Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4"/>'
  };
  /** An icon as SVG markup (static, ours), `size` px square, decorative unless a label is given. */
  function icon(name, {size = 20, cls = 'icon', label = ''} = {}) {
    const body = ICONS[name] || '';
    const a11y = label ? `role="img" aria-label="${String(label).replace(/[<>&"]/g, '')}"` : 'aria-hidden="true"';
    return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false" ${a11y}>${body}</svg>`;
  }

  /* Theme is shared by the page and shadow roots. T1 uses either an explicit
     lock (light/dark) or the OS. Markers and cookie reads tell us what B 站 drew
     so we can restore it. A cached origin snapshot seeds the first paint. */
  const MODES = ['system', 'light', 'dark'];
  const PREF_KEY = 'btr-ui-theme-pref', THEME_KEY = 'btr-theme';
  const lsGet = k => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const lsSet = (k, v) => { try { if (localStorage.getItem(k) !== v) localStorage.setItem(k, v); } catch (_) {} };
  /** B 站's saved choice, read synchronously: true dark, false light (or signed out: B 站 then ignores theme_style;
   * DedeUserID's name is checked, never its value), null never chosen, undefined unreadable. */
  const SIGNED_IN = /(?:^|;\s*)DedeUserID=/;
  let signedIn = null; // as last read; a theme_style change event alone does not say it
  function cookieTheme() {
    let c;
    try { c = document.cookie || ''; } catch (_) { return undefined; }
    if (!(signedIn = SIGNED_IN.test(c))) return false;
    const m = /(?:^|;\s*)theme_style=([^;]*)/.exec(c);
    return m ? m[1] === 'dark' : null;
  }
  /** The same without blocking the page: cb(true | false | null). Where cookieStore is missing, the synchronous read. */
  function cookieLater(cb) {
    const store = root.cookieStore;
    if (typeof store?.get !== 'function') return cb(cookieTheme());
    try { Promise.all([store.get('DedeUserID'), store.get('theme_style')]).then(([u, c]) => cb(!(signedIn = !!u) ? false : c ? c.value === 'dark' : null), () => {}); } catch (_) {}
  }
  // bili-theme/light.css and dark.css carry the theme (laputa-css/ on 空间, which draws nothing from the class);
  // light_u.css is on every such page in both themes.
  const THEME_HREF = /(bili-theme|laputa-css)\/(light|dark)(?![\w-])/i;
  const isSheet = n => n?.nodeName === 'LINK' && /(^|\s)stylesheet(\s|$)/i.test(n.rel || '');
  const themeSheets = () => [...document.querySelectorAll('link[href*="bili-theme/"],link[href*="laputa-css/"]')].filter(l => isSheet(l) && THEME_HREF.test(l.getAttribute('href') || ''));
  /** What B 站 drew on this page: {cls, link, mark} each true / false / null, and their key. */
  function pageState() {
    const html = document.documentElement, body = document.body;
    let link = null, mark = null;
    for (const l of themeSheets()) {
      if (l.disabled || (l.media && l.media !== 'all' && !matchMedia(l.media).matches)) continue;
      const dark = THEME_HREF.exec(l.getAttribute('href'))[2].toLowerCase() === 'dark';
      link = link === true ? true : dark;
    }
    for (const n of [html, body]) {
      const m = n?.getAttribute('data-theme') || n?.getAttribute('theme');
      if (mark == null && (m === 'dark' || m === 'light')) mark = m === 'dark';
    }
    const cls = !!html?.classList.contains('bili_dark') || !!body?.classList.contains('bili_dark');
    return {cls, link, mark, key: `${cls}|${link}|${mark}`};
  }
  // The stylesheet first: where B 站 draws with it, the class can be one we added (see align).
  const pageTheme = s => s.link != null ? s.link : s.mark != null ? s.mark : s.cls || null;
  function rgbDark(text, minAlpha = .1) {
    const t = String(text || '').trim();
    let r, g, b, a = 1;
    const hex = t.match(/^#([\da-f]{3}|[\da-f]{6})$/i);
    if (hex) { const h = hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1]; r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16); }
    else { const m = t.match(/[\d.]+/g); if (!/^rgba?\(/.test(t) || !m || m.length < 3) return null; [r, g, b] = m.map(Number); if (m.length >= 4) a = Number(m[3]); }
    if (a <= minAlpha) return null;
    return (r * .2126 + g * .7152 + b * .0722) < 110;
  }
  /** Last resort for a page with no marker: B 站's tokens, then (off 场记 only: slate.css paints <html> itself, and the
   * answer must never be read back from our own paint) the painted background. Not before <body>. */
  function paintedTheme() {
    const html = document.documentElement, body = document.body;
    if (!html || !body) return null;
    const had = html.hasAttribute('data-btr-oled');
    if (had) html.removeAttribute('data-btr-oled');
    try {
      const cs = getComputedStyle(html);
      for (const v of ['--bg1', '--Ga0']) { const d = rgbDark(cs.getPropertyValue(v)); if (d != null) return d; }
      if (!html.hasAttribute('data-btr-slate')) for (const n of [body, html]) { const d = rgbDark(getComputedStyle(n).backgroundColor); if (d != null) return d; }
    } finally { if (had) html.setAttribute('data-btr-oled', ''); }
    return null;
  }

  const TOP = typeof window !== 'undefined' && window.top === window;
  const listeners = new Set();
  // bili: B 站's choice as we know it; biliFrom: where that came from ('page' its markers, 'cookie', 'cache' this
  // origin's last record of them, 'paint' its tokens, 'default'). Only the first three are ever written into the page.
  let started = false, last = null, pref = 'system', bili = false, biliFrom = '', seenKey = null, seenCookie = null, cookieKnown = false;
  // A page script that keeps putting its own theme back would make us chase it: past a few writes a second, stop.
  let writes = 0, writesAt = 0;
  // plain: this page has no dark look (see lightOnly).
  let plain = false, looked = false, lookArmed = false;
  /** B 站's choice before the cookie is known: its markers, then (on a page that has drawn itself) its tokens, then
   * this origin's record of its choice. */
  function readBili() {
    const d = pageTheme(pageState()); if (d != null) return [d, 'page'];
    const w = paintedTheme(); if (w != null) return [w, 'paint'];
    const k = lsGet(THEME_KEY); if (k === 'dark' || k === 'light') return [k === 'dark', 'cache'];
    return [false, 'default'];
  }
  /** Bring B 站's page in line with the answer, as its own switch would: the class on <html>, and the stylesheet's
   * href. Both, always: B 站's pages that load the stylesheet still draw parts from the class (动态 draws its whole page
   * from it, and drops it when it injects its sheets), and its video page carries the class in dark too. */
  function align(dark) {
    if (!TOP || !document.documentElement) return;
    const sheets = themeSheets(), html = document.documentElement, body = document.body;
    const todo = [];
    if (!dark) { if (html.classList.contains('bili_dark')) todo.push(() => html.classList.remove('bili_dark')); if (body?.classList.contains('bili_dark')) todo.push(() => body.classList.remove('bili_dark')); }
    else if (!html.classList.contains('bili_dark')) todo.push(() => html.classList.add('bili_dark'));
    for (const l of sheets) {
      const href = l.getAttribute('href'), want = dark ? 'dark' : 'light';
      if (THEME_HREF.exec(href)[2].toLowerCase() !== want) todo.push(() => l.setAttribute('href', href.replace(THEME_HREF, (_, dir) => `${dir}/${want}`)));
    }
    if (!todo.length) return;
    const now = Date.now();
    if (now - writesAt > 2000) { writesAt = now; writes = 0; }
    if ((writes += 1) > 6) return;
    for (const f of todo) f();
  }
  /** Work the answer out again. why: 'start' | 'page' (B 站's markers moved) | 'cookie' (c: the cookie as just read,
   * true / false / null; undefined unreadable) | 'shown' (the same, read as the page is shown again) | 'pref' | 'os'
   * | 'paint' (the page turned out to have no dark look, or to have one after all). */
  function resolve(why, c) {
    if (!document.documentElement) return;
    const state = pageState();
    if (why === 'start') {
      [bili, biliFrom] = readBili();
    } else if (state.key !== seenKey) {
      // B 站 changed its markers (heard before any cookie answer is weighed): the part that moved says what it chose.
      const was = seenKey ? seenKey.split('|') : [];
      const said = String(state.link) !== was[1] && state.link != null ? state.link
        : String(state.mark) !== was[2] && state.mark != null ? state.mark
        : String(state.cls) !== was[0] ? state.cls : null;
      if (said != null) {
        bili = said; biliFrom = 'page';
        // B 站's switch writes its cookie with its markers (an echo of our class does not): ask it again, after this
        // answer, so a switch is remembered and seen as the reader's (adopt) where cookieStore is silent.
        if (cookieKnown) Promise.resolve().then(() => cookieLater(k => resolve('cookie', k)));
      }
    }
    if ((why === 'cookie' || why === 'shown') && c !== undefined && (!cookieKnown || c !== seenCookie)) {
      // First look: the cookie settles a guess or a record; markers B 站 drew came from it and stay. Later, the cookie
      // moving is a change elsewhere (another tab, this page cached or prerendered) and beats stale markers; moving
      // while the reader acts here, it is B 站's switch used here.
      if (cookieKnown || biliFrom !== 'page') { bili = !!c; biliFrom = 'cookie'; }
      cookieKnown = true; seenCookie = c;
    }
    const want = pref === 'light' ? false : pref === 'dark' ? true : darkOS.matches;
    // B 站's page is brought in line with our answer every time (it moved its own markers, or it just loaded): its
    // setting is never the answer. A page with no dark look is not darkened.
    if (!(want && plain)) align(want);
    seenKey = pageState().key;
    // Remembered from the cookie only (no cookie: B 站 draws light), by a shown top page.
    if (TOP && cookieKnown && !document.hidden && !document.prerendering) {
      lsSet(THEME_KEY, seenCookie ? 'dark' : 'light');
    }
    // Whether this page has a dark look at all, once it is marked dark (lightOnly).
    if (!want) looked = false; else if (!plain || pageTheme(pageState()) === true) lightOnly();
    const worn = want && !plain;
    if (worn === last) return;
    last = worn;
    for (const f of listeners) { try { f(worn); } catch (_) {} }
  }
  function setMode(mode) {
    const m = MODES.includes(mode) ? mode : 'system'; // a stored 'bili' (the old 跟随 B 站) is 跟随系统 now
    lsSet(PREF_KEY, m);
    if (m === pref) return;
    pref = m; resolve('pref'); noteMenu();
  }
  // The setting as this origin last mirrored it (another tab may have changed it meanwhile).
  const prefMirror = () => { const m = lsGet(PREF_KEY); if (MODES.includes(m)) pref = m; };
  // The setting as stored now: change events queued while cached arrive in a burst on restore, and the page moves
  // once, to the last. An answer older than the reader's own switch here (setThemeMode) is dropped.
  let prefAsk = 0;
  function syncPref() {
    const n = ++prefAsk;
    try { chrome.storage.sync.get({uiTheme: 'system'}).then(v => {
      if (v.uiTheme === 'bili') { try { chrome.storage.sync.set({uiTheme: 'system'}); } catch (_) {} } // migrate the removed 跟随 B 站
      if (n === prefAsk) setMode(v.uiTheme);
    }, () => {}); } catch (_) {}
  }
  /** B 站's avatar menu has its own 主题 row (浅色 / 深色, a pop-up of its own). Ours is the sun / moon button in the
   * capsule, so the row goes: the reader has one control, and B 站's setting no longer matters. The row is found by its
   * words (B 站's classes are generated) and hidden in place, again whenever B 站's menu is built or patched. */
  function noteMenu() {
    for (const t of document.querySelectorAll('.avatar-panel-popover .link-title')) {
      if (!/^\s*主题/.test(t.textContent || '')) continue;
      const row = t.closest('.v-popover-wrap') || t.closest('.single-link-item');
      if (row && row.style.display !== 'none') row.style.setProperty('display', 'none', 'important');
    }
  }
  /** Over the avatar: B 站 builds or shows its menu under it. */
  let menuSeen = null;
  function watchMenu(e) {
    const w = e.target.closest?.('.header-avatar-wrap');
    if (!w || w === menuSeen) return;
    menuSeen = w;
    new MutationObserver(noteMenu).observe(w, {childList: true, subtree: true});
    noteMenu();
  }
  // One family of listeners per page (this isolated world loads ui-kit once): the markers, the page shown again, the
  // cookie, the setting, the OS.
  function start() {
    if (started || !inPage || typeof document === 'undefined' || !document.documentElement) return;
    started = true;
    prefMirror();
    plain = plainKept(); markPlain();
    resolve('start');
    cookieLater(c => resolve('cookie', c));
    if (typeof MutationObserver === 'function') {
      const wake = () => resolve('page');
      const watchLink = l => linkObserver.observe(l, {attributes: true, attributeFilter: ['href', 'media', 'disabled', 'rel']});
      const linkObserver = new MutationObserver(wake);
      const mo = new MutationObserver(records => {
        for (const r of records) {
          if (r.type === 'attributes') { wake(); return; }
          // A stylesheet link added to or removed from <head>; <head> itself appearing while the page parses.
          let hit = false;
          for (const n of r.addedNodes) { if (n.nodeName === 'HEAD') watchHead(n); else if (isSheet(n)) { watchLink(n); hit = true; } else if (n.nodeName === 'BODY') { mo.observe(n, MARKERS); hit = true; } }
          for (const n of r.removedNodes) if (isSheet(n)) hit = true;
          if (hit) { wake(); return; }
        }
      });
      const MARKERS = {attributes: true, attributeFilter: ['class', 'data-theme', 'theme']};
      let headSeen = null;
      const watchHead = h => { if (!h || h === headSeen) return; headSeen = h; mo.observe(h, {childList: true}); for (const l of h.querySelectorAll('link[rel~="stylesheet"]')) watchLink(l); };
      mo.observe(document.documentElement, {...MARKERS, childList: true});
      watchHead(document.head);
      if (document.body) mo.observe(document.body, MARKERS);
    }
    // Restored from the cache or a prerender activated: answered inside that event, before the first frame shown, so
    // the cookie is read synchronously (lifecycle.js owns the events; a frame without it listens itself). 'shown'
    // never adopts: the click that brought the page back is not B 站's switch.
    const shown = () => { prefMirror(); resolve('shown', cookieTheme()); syncPref(); };
    const lc = root.__BTR_LIFECYCLE__;
    if (typeof lc?.onShown === 'function') lc.onShown(shown);
    else {
      addEventListener('pageshow', e => { if (e.persisted) shown(); });
      if (document.prerendering) document.addEventListener('prerenderingchange', shown, {once: true});
    }
    // Shown after being hidden: cookieStore already reports changes live; this covers a missed one, without blocking.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { prefMirror(); cookieLater(c => resolve('cookie', c)); } });
    try {
      root.cookieStore?.addEventListener?.('change', e => {
        // Signed out is light: signing in or out asks again.
        const names = [...(e.changed || []), ...(e.deleted || [])].map(c => c?.name);
        if (names.includes('DedeUserID')) return cookieLater(k => resolve('cookie', k));
        for (const c of e.changed || []) if (c?.name === 'theme_style') return resolve('cookie', signedIn !== false && c.value === 'dark');
        for (const c of e.deleted || []) if (c?.name === 'theme_style') return resolve('cookie', null);
      });
    } catch (_) {}
    darkOS.addEventListener?.('change', () => { if (pref === 'system') resolve('os'); });
    // B 站's switch announces itself (biliThemeChange, on the document or window); a capture listener on window hears
    // both. Its markers have moved by now, so resolve reads them in the same task.
    addEventListener('biliThemeChange', () => resolve('page'), true);
    if (TOP) addEventListener('pointerover', watchMenu, {capture: true, passive: true});
    syncPref();
    try { chrome.storage.onChanged.addListener((ch, area) => { if (area === 'sync' && ch.uiTheme) syncPref(); }); } catch (_) {}
  }
  /** The answer: true dark. On an extension page, its own <html data-theme>. */
  function isDark() {
    if (!inPage) {
      const t = typeof document !== 'undefined' ? document.documentElement?.dataset.theme : '';
      return t === 'dark' || (t !== 'light' && darkOS.matches);
    }
    start();
    return last == null ? false : last;
  }
  /** Subscribe to the answer. Calls back at once with the current value, then on every change. */
  function onTheme(fn) {
    if (inPage) start(); else if (last == null) last = isDark();
    listeners.add(fn);
    fn(inPage ? !!last : last);
    return () => listeners.delete(fn);
  }
  /** The 配色 setting this page goes by: 'system' | 'light' | 'dark'. */
  function themeMode() { if (inPage) start(); return pref; }
  /** Change the 配色 setting (every page and extension page follows). */
  function setThemeMode(mode) {
    if (!MODES.includes(mode)) return Promise.resolve();
    // This page answers at once, from the same task; every other page and tab follows through the stored setting.
    if (inPage) { prefAsk += 1; setMode(mode); }
    try { return chrome.storage.sync.set({uiTheme: mode}); } catch (_) { return Promise.resolve(); }
  }

  /* ---------- 场记 or classic: which look a surface wears ----------
     On www slate-boot.js sets html[data-btr-slate] at document_start. Elsewhere (subdomains, live) the setting
     decides, from a localStorage mirror for the first paint, then confirmed from storage. */
  const WWW = inPage && location.hostname === 'www.bilibili.com';
  const SLATE_MIRROR = 'btr-slate-on';
  let slatePref = null, slateWatch = null, lastSlate = null;
  const slateListeners = new Set();
  function readPref() {
    if (slatePref != null || WWW || !inPage) return;
    try { const v = localStorage.getItem(SLATE_MIRROR); if (v === '1' || v === '0') slatePref = v === '1'; } catch (_) {}
    try {
      chrome.storage.sync.get({slateEnabled: true}).then(v => setPref(v.slateEnabled !== false), () => {});
      chrome.storage.onChanged?.addListener((c, area) => { if (area === 'sync' && c.slateEnabled) setPref(c.slateEnabled.newValue !== false); });
    } catch (_) {}
  }
  function setPref(on) {
    slatePref = on;
    try { localStorage.setItem(SLATE_MIRROR, on ? '1' : '0'); } catch (_) {}
    slateChanged();
  }
  /** The kind of 场记 page: 'home' | 'watch' | 'other', or '' when this page is not drawn by 场记. */
  function slateKind() {
    const a = inPage ? ` ${document.documentElement?.getAttribute('data-btr-slate') || ''} ` : '';
    return / home /.test(a) ? 'home' : / watch /.test(a) ? 'watch' : a.trim() ? 'other' : '';
  }
  /** Whether our surfaces wear the 场记 look on this page. */
  function isSlate() {
    if (!inPage) return false;
    if (document.documentElement?.hasAttribute('data-btr-slate')) return true;
    readPref();
    return !WWW && slatePref === true;
  }
  function slateChanged() {
    const now = isSlate() + '|' + slateKind();
    if (now === lastSlate) return;
    lastSlate = now;
    const on = isSlate();
    for (const f of slateListeners) { try { f(on, slateKind()); } catch (_) {} }
  }
  /** Subscribe to the look (and the 场记 page kind) changing. Calls back immediately. */
  function onSlate(fn) {
    slateListeners.add(fn);
    if (!slateWatch && inPage && typeof MutationObserver === 'function' && document.documentElement) {
      slateWatch = new MutationObserver(slateChanged);
      slateWatch.observe(document.documentElement, {attributes: true, attributeFilter: ['data-btr-slate']});
    }
    lastSlate = isSlate() + '|' + slateKind();
    fn(isSlate(), slateKind());
    return () => slateListeners.delete(fn);
  }
  /** Dress a shadow root's `.root` element: `.dark` follows B 站's theme, `.slate` the look. Returns an unsubscribe. */
  function skin(el) {
    const a = onTheme(d => el.classList.toggle('dark', d));
    const b = onSlate(on => el.classList.toggle('slate', on));
    return () => { a(); b(); };
  }

  /* ---------- pages with no dark look (live today) ----------
     B 站's markers say dark but the page stays white: our surfaces wear light with it (`plain`). Read once from what
     it paints while dark, after load: the first opaque background up from six side-margin points (a player in the
     middle is black in either theme; pictures skipped; the canvas where nothing paints). Kept per kind of page on this
     origin for a week, so the next visit is right from its first frame. 场记 pages always have their dark look. */
  const PLAIN_KEY = 'btr-theme-plain', PLAIN_FOR = 7 * 864e5;
  const plainKind = () => (location.pathname.split('/')[1] || '').replace(/^\d+$/, '#');
  function plainMap() { try { return {...JSON.parse(lsGet(PLAIN_KEY))}; } catch (_) { return {}; } }
  function plainKept() {
    if (document.documentElement?.hasAttribute('data-btr-surface')) return false;
    const at = plainMap()[plainKind()]; return typeof at === 'number' && Date.now() - at < PLAIN_FOR;
  }
  // html[data-btr-theme-plain]: for settings-panel.js, in the page's world, where B 站's own bili_dark can stay.
  function markPlain() { const h = document.documentElement; if (TOP && h && h.hasAttribute('data-btr-theme-plain') !== plain) h.toggleAttribute('data-btr-theme-plain', plain); }
  function keepPlain(on) {
    const m = plainMap(), k = plainKind();
    if (on) m[k] = Date.now(); else if (k in m) delete m[k]; else return;
    try { localStorage.setItem(PLAIN_KEY, JSON.stringify(m)); } catch (_) {}
  }
  /** On a page marked dark: true it stays light, false it went dark, null nothing to go by. */
  function paintsLight() {
    const html = document.documentElement, body = document.body;
    if (html.hasAttribute('data-btr-slate') || html.hasAttribute('data-btr-surface')) return false;
    if (!body || pageTheme(pageState()) !== true) return null;
    const scheme = getComputedStyle(html).colorScheme || '';
    const canvasDark = /dark/.test(scheme) && (!/light/.test(scheme) || darkOS.matches);
    const w = html.clientWidth || innerWidth, h = innerHeight;
    let light = 0, dark = 0;
    for (const x of [4, w - 4]) for (const fy of [.35, .6, .85]) {
      let d = null, ours = false;
      for (let n = document.elementFromPoint(x, h * fy); n; n = n.parentElement) {
        if (n.hasAttribute?.('data-btr-flow-owned') || /^btr-/.test(n.id || '')) { ours = true; break; }
        if (/^(IMG|PICTURE|VIDEO|CANVAS|IFRAME|svg)$/i.test(n.nodeName)) continue;
        d = rgbDark(getComputedStyle(n).backgroundColor, .5);
        if (d != null) break;
      }
      if (ours) continue;
      if (d == null) d = canvasDark;
      if (d) dark += 1; else light += 1;
    }
    return light + dark < 4 ? null : light >= 4 && dark <= 1;
  }
  /** One look per dark answer, after load and a moment for B 站's app and colour transitions: not a poll. */
  function lightOnly() {
    if (looked || lookArmed || !TOP || typeof setTimeout !== 'function') return;
    lookArmed = true;
    const go = () => setTimeout(() => {
      lookArmed = false;
      // Hidden or prerendered: shown again, the resolver arms this again.
      if (looked || document.hidden || document.prerendering || !last && !plain) return;
      const p = paintsLight();
      if (p == null) return;
      looked = true;
      keepPlain(p);
      if (p === plain) return;
      plain = p; markPlain();
      // Our own darkening of B 站's markers is taken back; B 站's own stays.
      if (plain) { align(false); seenKey = pageState().key; }
      resolve('paint');
    }, 800);
    if (document.readyState === 'complete') go(); else addEventListener('load', go, {once: true});
  }

  /* ---------- toast: one small status card, one at a time ----------
     toast(text, opts) or toast({title, text, kind, actions, action, timeout, key, variant, within})
       variant 'page' (default): bottom centre (classic card; 场记 T4 glass). 'player': inside the player, so it shows
         in fullscreen (classic: the dark pill at the top; 场记: T4-dark, bottom right, where the SponsorBlock prompt sits).
       kind 'info' | 'warn' | 'error' | 'ok'; actions [{label, fn, primary}] (or `action`); timeout ms, 0 = until closed
       (string form 2.6 s, 5 s with an action; player 1.4 s).
     A newer toast replaces the one on screen; the same key and variant still up updates in place. Returns
     {close, host, update}.
   claimToast(key, close): a toast a script draws itself (SponsorBlock's prompt) takes the one slot: claiming closes
     the toast on screen, and the next toast or claim calls close(). Returns release(). */
  const toastCSS = () => `${scoped('.root')}
.root{position:fixed;left:50%;bottom:28px;z-index:2147483000;transform:translateX(-50%);display:flex;align-items:flex-start;gap:12px;max-width:min(520px,calc(100vw - 32px));
  padding:12px 14px 12px 16px;border-radius:14px;background:var(--btr-bg-float);color:var(--btr-text1);box-shadow:var(--btr-shadow);border:1px solid var(--btr-line);
  font:13px/1.5 var(--btr-font);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
.dot{flex:none;width:8px;height:8px;margin-top:6px;border-radius:50%;background:var(--btr-brand)}
.root.warn .dot{background:#f5a623}.root.error .dot{background:var(--btr-danger)}.root.ok .dot{background:var(--btr-ok)}
.body{flex:1;min-width:0}.body b{display:block;font-size:14px;font-weight:600}.body span{display:block;color:var(--btr-text2);font-size:12px;margin-top:1px}
.acts{display:flex;gap:8px;align-items:center;flex:none;margin-left:4px}
button{font:inherit;font-size:12px;padding:5px 12px;border-radius:999px;border:1px solid var(--btr-line);background:transparent;color:inherit;cursor:pointer;white-space:nowrap;transition:border-color var(--btr-fast) ease,color var(--btr-fast) ease,background-color var(--btr-fast) ease}
button:hover{border-color:var(--btr-brand);color:var(--btr-brand-text)}button.primary{background:var(--btr-brand-fill);border-color:var(--btr-brand-fill);color:var(--btr-on-brand)}button.primary:hover{background:var(--btr-brand-fill-hover);border-color:var(--btr-brand-fill-hover);color:var(--btr-on-brand)}
button.x{border:0;padding:2px 6px;font-size:16px;line-height:1;color:var(--btr-text2)}
button:focus-visible{outline:2px solid var(--btr-brand);outline-offset:2px}
/* 场记 page toast: T4 paper glass (blur 12, tint .8), ink, no pink dot unless something went wrong; one line reads
   as one line (a status, not a card with an empty title). */
.root.slate{align-items:center;gap:var(--sl-s-3,12px);padding:10px 8px 10px 16px;border:var(--btr-g-border);border-radius:var(--btr-r-lg);background:var(--btr-g4-tint);
  -webkit-backdrop-filter:var(--btr-g4-filter);backdrop-filter:var(--btr-g4-filter);box-shadow:var(--btr-g-edge),var(--btr-g-shadow-4);font:400 14px/22px var(--btr-font)}
.root.slate:not(.player){top:calc(var(--sl-dock-top,16px) + var(--sl-dock-h,56px) + 12px);bottom:auto;border-radius:25px;padding-block:8px;width:max-content;box-sizing:border-box}
.root.slate:not(.player) .body{overflow-wrap:anywhere}
.root.slate.ok:not(.player) .dot{display:block;margin:0;box-shadow:0 0 0 4px color-mix(in srgb,currentColor 7%,transparent)}
.root.slate .dot{display:none}.root.slate.error .dot,.root.slate.warn .dot{display:block;margin:0;background:var(--btr-danger)}
.root.slate .body b{font:500 14px/22px var(--btr-font)}.root.slate .body span{font:400 13px/20px var(--btr-font);color:var(--btr-text2);margin:0}
.root.slate .body span:only-child{color:var(--btr-text1);font:400 14px/22px var(--btr-font)}
.root.slate .acts{gap:var(--sl-s-1,4px);margin:0}
.root.slate button{height:32px;padding:0 12px;border:0;border-radius:var(--btr-r-pill);font:500 13px/20px var(--btr-font);color:var(--btr-text1)}
.root.slate button:hover{background:var(--btr-state-hover);color:var(--btr-text1)}
.root.slate button:active{background:var(--btr-state-press);scale:.96}
.root.slate button.primary{background:var(--btr-brand-fill);color:var(--btr-on-brand)}.root.slate button.primary:hover{background:var(--btr-brand-fill-hover)}
.root.slate button.x{width:32px;padding:0;display:grid;place-items:center;color:var(--btr-text2)}
.root.slate button:focus-visible{outline:var(--btr-focus-ring);outline-offset:2px}
/* Over the picture. Classic: the speed hint's dark pill near the top; 场记: T4-dark at the bottom right. */
.root.player{position:absolute;z-index:100000;left:50%;top:12%;bottom:auto;right:auto;transform:translateX(-50%);display:block;max-width:calc(100% - 32px);
  padding:6px 16px;border:0;border-radius:999px;background:rgba(0,0,0,.72);color:#fff;box-shadow:none;white-space:nowrap;pointer-events:none;
  -webkit-backdrop-filter:none;backdrop-filter:none;font:500 14px/1.5 var(--btr-font)}
.root.player .dot,.root.player .acts{display:none}.root.player .body b,.root.player .body span{display:inline;font:inherit;color:inherit;margin:0}
.root.player.slate{left:auto;top:auto;right:16px;bottom:72px;transform:none;display:flex;padding:8px 14px;border-radius:var(--btr-r-md);
  background:var(--btr-g4-dark-tint);-webkit-backdrop-filter:var(--btr-g4-dark-filter);backdrop-filter:var(--btr-g4-dark-filter);border:var(--btr-g-border);
  box-shadow:var(--btr-g-edge-dark),var(--btr-g-shadow-2);color:var(--btr-g-ink-on-dark);font:500 13px/20px var(--btr-font);font-variant-numeric:tabular-nums}
.root.player.slate .body :is(b,span){display:inline;margin:0;color:inherit;font:inherit}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}`;
  let current = null;
  function playerArea(within) {
    if (within?.isConnected) return within;
    const v = [...document.querySelectorAll('.bpx-player-video-area, #bilibili-player .bpx-player-video-area')].find(n => n.getClientRects().length);
    return v || null;
  }
  function toast(a, b) {
    const o = typeof a === 'string' ? {text: a, ...(b || {})} : {...(a || {})};
    if (typeof document === 'undefined' || !document.documentElement) return {close() {}, update() {}};
    const variant = o.variant === 'player' ? 'player' : 'page';
    const key = o.key || 'default', kind = o.kind || 'info';
    const actions = o.actions || (o.action ? [{...o.action, primary: true}] : []);
    const timeout = o.timeout != null ? o.timeout : typeof a === 'string' ? (variant === 'player' ? 1400 : actions.length ? 5000 : 2600) : 0;
    const area = variant === 'player' ? playerArea(o.within) : null;
    if (variant === 'player' && !area) return toast({...o, variant: 'page', timeout});
    if (current && !current.closed && current.key === key && current.variant === variant && current.host?.isConnected && (!area || current.host.parentNode === area)) {
      current.update({...o, kind, actions, timeout});
      return current.handle;
    }
    current?.close(true);
    const host = document.createElement('div'); host.dataset.btrFlowOwned = ''; host.dataset.btrToast = key; host.dataset.btrToastVariant = variant;
    if (variant === 'player') host.style.cssText = 'all:initial;position:absolute;inset:0;pointer-events:none;z-index:100000';
    const sh = host.attachShadow({mode: 'open'}), style = document.createElement('style'); style.textContent = toastCSS();
    const box = document.createElement('div');
    const unskin = skin(box);
    sh.append(style, box);
    (area || document.body || document.documentElement).append(host);
    let timer = 0, armed = timeout;
    const t = {key, variant, host, closed: false};
    const draw = ({title = '', text = '', kind: k = kind, actions: acts = []}) => {
      box.setAttribute('role', k === 'error' || k === 'warn' ? 'alert' : 'status');
      box.className = `root ${k}${variant === 'player' ? ' player' : ''}${box.classList.contains('dark') ? ' dark' : ''}${box.classList.contains('slate') ? ' slate' : ''}`;
      const dot = document.createElement('i'); dot.className = 'dot';
      const body = document.createElement('div'); body.className = 'body';
      if (title) { const bb = document.createElement('b'); bb.textContent = title; body.append(bb); }
      if (text) { const sp = document.createElement('span'); sp.textContent = text; body.append(sp); }
      const row = document.createElement('div'); row.className = 'acts';
      for (const x of acts) {
        const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = x.label; if (x.primary) btn.className = 'primary';
        btn.addEventListener('click', () => { t.close(); try { x.fn?.(); } catch (_) {} }); row.append(btn);
      }
      if (variant === 'page') {
        const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.setAttribute('aria-label', '关闭');
        x.innerHTML = icon('close', {size: 16}); if (!box.classList.contains('slate')) x.textContent = '×';
        x.addEventListener('click', () => t.close()); row.append(x);
      }
      box.replaceChildren(dot, body, row);
    };
    const island = variant === 'page' && box.classList.contains('slate') && api.effects.island;
    const arm = () => {
      clearTimeout(timer);
      if (!t.closed && armed > 0 && !box.matches(':hover,:focus-within')) timer = setTimeout(() => t.close(), armed);
    };
    t.close = instant => {
      if (t.closed) return; t.closed = true; clearTimeout(timer); unskin();
      if (current === t) current = null;
      if (instant) { host.remove(); return; }
      if (island) { island(box, false).then(() => host.remove()); return; }
      const slate = box.classList.contains('slate'), centred = variant === 'page' || !slate;
      const frames = centred && variant === 'page' ? [{opacity: 1, transform: 'translateX(-50%)'}, {opacity: 0, transform: 'translate(-50%,8px)'}]
        : variant === 'player' && !slate ? [{opacity: 1}, {opacity: 0}] : [{opacity: 1}, {opacity: 0, transform: 'translateY(4px)'}];
      // Leaves faster than it came, accelerating away (the exit curve).
      const a = animate(box, frames, {duration: EXIT_MS, easing: EASE_EXIT, fill: 'forwards'});
      if (a) finishOnHide(a).then(() => host.remove()); else host.remove();
    };
    t.update = next => {
      if (t.closed) return;
      const index = [...box.querySelectorAll('button')].indexOf(sh.activeElement);
      armed = next.timeout != null ? next.timeout : armed;
      draw(next);
      if (index >= 0) (box.querySelectorAll('button')[index] || box.querySelector('.x'))?.focus({preventScroll: true});
      if (island) island(box, true, true);
      arm();
    };
    t.handle = {close: () => t.close(), host, update: next => t.update({kind, actions: [], ...next})};
    draw({...o, kind, actions});
    const slate = box.classList.contains('slate');
    const enter = variant === 'page' ? [{opacity: 0, transform: 'translate(-50%,10px)'}, {opacity: 1, transform: 'translateX(-50%)'}]
      : slate ? [{opacity: 0, transform: 'translateY(6px)'}, {opacity: 1, transform: 'none'}] : [{opacity: 0}, {opacity: 1}];
    if (island) island(box, true);
    else animate(box, enter, variant === 'player' && !slate ? {duration: 160} : {duration: SPRINGS.soft.ms, easing: CURVE.soft});
    for (const event of ['pointerenter', 'focusin']) box.addEventListener(event, () => clearTimeout(timer));
    box.addEventListener('pointerleave', arm);
    box.addEventListener('focusout', () => queueMicrotask(arm));
    arm();
    current = t;
    return t.handle;
  }
  function claimToast(key, close) {
    current?.close(true);
    const t = {key, variant: 'claimed', host: null, closed: false};
    t.close = instant => { if (t.closed) return; t.closed = true; if (current === t) current = null; try { close(instant); } catch (_) {} };
    current = t;
    return () => { if (current === t) current = null; t.closed = true; };
  }

  /* The capsule slot is an independent fixed layer. Never add children to the
     late-mounting Vue header. Seed its width from the snapshot so the avatar
     and quota ring retain their anchors through view transitions. */
  const SLOT_KEY = 'btr-quick-slot';
  const SLOT_DOC_CSS = `
html:is([data-btr-slate~=home],[data-btr-slate~=watch])[data-btr-quick-slot][data-btr-quick-slot] .bili-header__bar:not(#btr-none){padding-right:calc(var(--sl-dock-pad) + (var(--sl-dock-item) + var(--sl-s-1)) * 3)!important}
html:is([data-btr-slate~=home],[data-btr-slate~=watch])[data-btr-quick-slot~=noentry][data-btr-quick-slot] .bili-header__bar:not(#btr-none){padding-right:calc(var(--sl-dock-pad) + (var(--sl-dock-item) + var(--sl-s-1)) * 2)!important}
html[data-btr-slate~=home][data-btr-quick-slot~=batch][data-btr-quick-slot] .bili-header__bar:not(#btr-none){padding-right:calc(var(--sl-dock-pad) + (var(--sl-dock-item) + var(--sl-s-1)) * 3 + var(--sl-s-1) + var(--btr-q-batch-w,96px))!important}
#btr-quick-slot{all:initial;display:none;position:fixed;z-index:1003;top:var(--sl-dock-top,16px);height:var(--sl-dock-h,56px);pointer-events:none;contain:layout style}
html[data-btr-slate~=home][data-btr-quick-slot] #btr-quick-slot[data-ready]{display:block;left:0;right:0;margin:0 auto;width:var(--btr-q-w,0px)}
html[data-btr-slate~=watch][data-btr-quick-slot] #btr-quick-slot[data-ready]{display:block;left:var(--btr-st-pad,24px);width:var(--btr-q-w,var(--sl-dock-min,0px))}
html[data-btr-slate~=watch]:not([data-btr-slate-back]) #btr-quick-slot{visibility:hidden}
@supports (animation-timeline:scroll()){@media (prefers-reduced-motion:no-preference){
  html[data-btr-slate~=motion][data-btr-slate~=home] #btr-quick-slot{animation:sl-dock-settle linear both;animation-timeline:scroll(root);animation-range:0 96px}
}}
html[data-btr-slate][data-btr-vt] #btr-quick-slot{view-transition-name:btr-dock-slot}
#btr-quick-slot{view-transition-class:btr-dock-part}
/* Section pages (html[data-btr-surface], slate-surface.css): the capsule keeps room for the theme button alone, and the
   slot is the same centred box on the same scroll timeline. Subdomains have no --sl-* tokens: the page's own stand in. */
html[data-btr-surface][data-btr-quick-slot~=section] .bili-header__bar:not(#btr-none){padding-right:calc(var(--btr-page-dock-pad,6px) + 48px)!important}
/* 分区 pages: B 站's channel header lets the avatar overhang its own box by about 20px. */
html[data-btr-surface=channel][data-btr-quick-slot~=section] .bili-header__bar:not(#btr-none){padding-right:calc(var(--btr-page-dock-pad,6px) + 68px)!important}
html[data-btr-surface][data-btr-quick-slot~=section] #btr-quick-slot[data-ready]{display:block;left:0;right:0;margin:0 auto;width:var(--btr-q-w,0px);top:var(--btr-page-dock-top,16px);height:var(--btr-page-dock-h,56px)}
html[data-btr-surface] #btr-quick-slot{--sl-dock-pad:var(--btr-page-dock-pad,6px);--sl-dock-item:44px;--sl-ink:var(--btr-page-ink,#141416);--sl-ink-2:var(--btr-page-sub,#46484f);
  --sl-state-hover:color-mix(in oklab,var(--btr-page-ink,#141416) 7%,transparent);--sl-state-press:color-mix(in oklab,var(--btr-page-ink,#141416) 11%,transparent)}
@supports (animation-timeline:scroll()){
  html[data-btr-surface-motion][data-btr-quick-slot~=section] #btr-quick-slot{animation:btr-slot-settle linear both;animation-timeline:scroll(root);animation-range:0 96px}
  @keyframes btr-slot-settle{to{scale:.96}}
}
::view-transition-group(btr-dock-slot){animation-duration:var(--sl-m-d-fly);animation-timing-function:var(--sl-m-ease-fly)}
html[data-btr-slate][data-btr-vt=back]::view-transition-group(btr-dock-slot){animation-duration:var(--sl-m-d-fly-back)}
::view-transition-old(btr-dock-slot),::view-transition-new(btr-dock-slot){inset-inline:auto 0;inline-size:auto;block-size:100%}
html[data-btr-slate][data-btr-vt][data-btr-vt-dock]::view-transition-old(btr-dock-slot){inset-inline:0 auto;animation:sl-vt-out var(--sl-m-d-swap) linear both}`;
  const SLOT_CSS = `
:host{all:initial}
*{box-sizing:border-box}
.slot{position:absolute;top:var(--sl-dock-pad,6px);right:var(--sl-dock-pad,6px);display:flex;gap:var(--sl-s-1,4px);pointer-events:auto;font-family:var(--sl-sans,${FONT})}
button{all:unset;box-sizing:border-box;position:relative;display:grid;place-items:center;height:var(--sl-dock-item,44px);border-radius:var(--sl-r-full,999px);
  color:var(--sl-ink-2,#46484f);cursor:pointer;-webkit-tap-highlight-color:transparent;
  transition:background-color var(--sl-dur-1,100ms) var(--sl-ease-out,ease),color var(--sl-dur-1,100ms) var(--sl-ease-out,ease),transform var(--sl-dur-snappy,240ms) var(--sl-spring-snappy,ease-out)}
button:hover{background:var(--sl-state-hover);color:var(--sl-ink,#141416)}
button:active{background:var(--sl-state-press);transform:scale(var(--sl-scale-press,.97));transition-duration:var(--sl-dur-press,90ms);transition-timing-function:ease-out}
/* A thin neutral ring, keyboard only (round 5: the 2px crimson ring read heavy on a 44px round button). */
/* Keyboard ring (pass 5: the 1.5px pale ring vanished beside B 站's card outlines): 2px, 2px off the button, ink at 80%,
   which is over 3:1 against the capsule in both themes. Keyboard only. */
button:focus-visible{outline:2px solid color-mix(in oklab,var(--sl-ink,#141416) 80%,transparent);outline-offset:2px;box-shadow:none}
.tip{position:absolute;top:calc(100% + 8px);left:0;translate:-50% 0;transform-origin:top center;transform:scale(var(--sl-pop-scale,.96));padding:4px 10px;border-radius:var(--sl-r-full,999px);font:500 12px/16px var(--sl-sans,system-ui,sans-serif);white-space:nowrap;
  color:var(--sl-g-tip-ink,#141416);background:var(--sl-g-tip-tint,rgba(255,255,255,.46));-webkit-backdrop-filter:var(--sl-g-tip-filter,blur(18px) saturate(210%));backdrop-filter:var(--sl-g-tip-filter,blur(18px) saturate(210%));
  box-shadow:var(--sl-g-rim,inset 0 1px 0 rgba(255,255,255,.95)),var(--sl-g-glow,0 0 transparent),var(--sl-g-tip-lift,0 8px 22px -8px rgba(20,20,22,.3));pointer-events:none;opacity:0;visibility:hidden;contain:layout style;
  transition:opacity var(--sl-dur-1,100ms) var(--sl-ease-in,ease-in),transform var(--sl-dur-1,100ms) var(--sl-ease-in,ease-in),visibility 0s linear var(--sl-dur-1,100ms)}
.tip.on{opacity:1;transform:none;visibility:visible;transition:opacity var(--sl-dur-2,180ms) var(--sl-ease-out,ease),transform var(--sl-dur-pop,340ms) var(--sl-ease-glass,ease-out),visibility 0s}
.entry,.theme,.ai{width:var(--sl-dock-item,44px)}
:is(.entry,.ai)[aria-expanded=true]{background:var(--sl-state-selected);color:var(--sl-ink,#141416)}
.entry .icon,.theme .icon{grid-area:1/1}
/* The spark's mass sits left of its box (the small spark is lighter): 0.5px right puts it on the theme icon's centre. */
.ai .icon{transform:translateX(.5px)}
.ring{grid-area:1/1;width:36px;height:36px;transform:rotate(-90deg);pointer-events:none;overflow:visible}
.ring circle{fill:none;stroke-width:2}
.ring .track{stroke:var(--sl-rule,rgba(20,20,22,.1))}
.ring .bar{stroke:var(--sl-ink-3,#5f6168);stroke-linecap:round}
.ring.low .bar{stroke:var(--sl-pink,#fb7299)}
.ring.live .bar{transition:stroke-dashoffset var(--sl-dur-4,460ms) var(--sl-ease-out,ease)}
.batch{grid-auto-flow:column;gap:var(--sl-s-1,4px);width:var(--btr-q-batch-w,96px);padding:0 var(--sl-s-3,12px);font:var(--sl-t-control,500 14px/20px ${FONT});font-variant-numeric:tabular-nums;white-space:nowrap}
.batch .icon{width:16px;height:16px}
[hidden]{display:none!important}
${FLIP}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}`;
  const RING_R = 17, RING_C = 2 * Math.PI * RING_R;
  let slotCtl = null;
  /** The slot's controller: {host, entry, batch, set(state), width(px), remove()}. state: {q} the 5-hour window's
   * used fraction or null (no ring); {low} pink; {title}; {expanded}; {batch} the batch shown, 0 none. */
  function capsuleSlot() {
    if (slotCtl?.host.isConnected) return slotCtl;
    return buildSlot(true);
  }
  /** The capsule's sun / moon button: one press switches light <-> dark and locks it (the same uiTheme the options
   * page sets), so B 站's own setting never matters. The page crossfades from its old look to the new one in one
   * view transition: the swap itself happens inside it, in one task (flip() in slate-boot.js keeps colour transitions
   * from starting half way), so nothing flashes. */
  function switchTheme() {
    const to = isDark() ? 'light' : 'dark';
    if (typeof document.startViewTransition === 'function' && !reduced.matches) {
      // A view transition on a page with a classic scrollbar lays its snapshot out at the window's width, one scrollbar
      // wider than the page, and a horizontal scrollbar shows for as long as it runs: the root clips the x axis
      // meanwhile (overflow-x:clip, slate.css; the y axis and sticky are untouched).
      const html = document.documentElement;
      try {
        html.toggleAttribute('data-btr-theme-vt', true);
        const turn = document.startViewTransition(() => { setThemeMode(to); });
        api.effects.stageView?.(turn);
        const end = () => html.toggleAttribute('data-btr-theme-vt', false);
        turn.finished.then(end, end);
        return;
      } catch (_) { html.toggleAttribute('data-btr-theme-vt', false); /* no transition: swap below */ }
    }
    setThemeMode(to);
  }
  /** entryOn: whether the quick panel's own button shows; the theme button is always there. */
  function buildSlot(entryOn) {
    const html = document.documentElement;
    if (!document.getElementById('btr-quick-slot-css')) {
      const st = document.createElement('style'); st.id = 'btr-quick-slot-css'; st.textContent = SLOT_DOC_CSS;
      (document.head || html).append(st);
    }
    const host = document.createElement('div');
    host.id = 'btr-quick-slot'; host.dataset.btrFlowOwned = '';
    const sh = host.attachShadow({mode: 'open'});
    sh.innerHTML = `<style>${SLOT_CSS}</style><div class="slot"><button type="button" class="batch" hidden><span></span>${icon('up', {size: 16})}</button>` +
      `<button type="button" class="ai" aria-haspopup="dialog" aria-expanded="false" aria-label="AI 模式">${icon('spark', {size: 20})}</button>` +
      `<button type="button" class="theme"></button>` +
      `<button type="button" class="entry" aria-haspopup="dialog" aria-expanded="false" aria-label="哔哩节流阀快捷面板">` +
      `<svg class="ring" viewBox="0 0 36 36" aria-hidden="true" hidden><circle class="track" cx="18" cy="18" r="${RING_R}"/><circle class="bar" cx="18" cy="18" r="${RING_R}" stroke-dasharray="${RING_C}" stroke-dashoffset="${RING_C}"/></svg>` +
      `${icon('throttle', {size: 20})}</button></div>`;
    html.append(host);
    const entry = sh.querySelector('.entry'), batch = sh.querySelector('.batch'), ring = sh.querySelector('.ring'), bar = ring.querySelector('.bar');
    const themeBtn = sh.querySelector('.theme'), aiBtn = sh.querySelector('.ai');
    // AI 模式 lives in ai-mode.js, asked for through need.js (document_idle) once the capsule is hovered or the button focused or pressed.
    const aiMode = () => { const n = globalThis.__BTR_NEED__; return n ? n('ai-mode') : Promise.reject(new Error('need')); };
    // Warmed as soon as the pointer reaches the capsule (any of its buttons), so the sheet and its state are in hand by the click.
    const warmAi = () => aiMode().then(() => { host.removeEventListener('pointerenter', warmAi); aiBtn.removeEventListener('focus', warmAi); }, () => {});
    host.addEventListener('pointerenter', warmAi);
    aiBtn.addEventListener('focus', warmAi);
    aiBtn.addEventListener('click', e => { aiBtn.dataset.via = e.detail === 0 ? 'key' : 'pointer'; aiMode().then(() => globalThis.__BTR_AI_MODE__?.toggle(aiBtn), () => {}); });
    // One designed tooltip for the capsule's buttons (no native title boxes): its label, under the button, after a
    // 600ms rest; gone on press, on leave, or while the button's sheet is open.
    const slotEl = sh.querySelector('.slot'), tipEl = document.createElement('span');
    tipEl.className = 'tip'; tipEl.setAttribute('aria-hidden', 'true'); slotEl.append(tipEl);
    let tipT = 0;
    const tipOff = () => { clearTimeout(tipT); tipEl.classList.remove('on'); };
    slotEl.addEventListener('pointerover', e => {
      const b = e.target.closest?.('button');
      if (!b || e.pointerType === 'touch') return;
      if (b.title) { b.dataset.tip = b.title; b.removeAttribute('title'); }
      const text = b.dataset.tip || b.getAttribute('aria-label');
      if (!text || b.getAttribute('aria-expanded') === 'true') { tipOff(); return; }
      const now = tipEl.classList.contains('on');
      clearTimeout(tipT);
      tipT = setTimeout(() => {
        if (!b.matches(':hover') || b.getAttribute('aria-expanded') === 'true') return;
        tipEl.textContent = text; tipEl.style.left = (b.offsetLeft + b.offsetWidth / 2) + 'px'; tipEl.classList.add('on');
      }, now ? 0 : 600);
    });
    // Keyboard (pass 4): the capsule is drawn at the header's right end but lives last in the document (outside B 站's
    // own tree), so Tab from the header ran through the endless feed and never reached it. Tab order follows where it
    // is drawn: the header's last stop -> the capsule's buttons -> the first stop after the header, and back with Shift.
    const TABBABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]';
    const canTab = el => el.tabIndex >= 0 && !el.closest('[inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const headBarEl = () => document.querySelector('.bili-header__bar');
    const pageStops = () => [...document.querySelectorAll(TABBABLE)].filter(el => el !== host && canTab(el));
    const capStops = () => [...sh.querySelectorAll('button')].filter(canTab);
    // The page's first stop after the header as drawn: the next one in the document on the homepage; on the video page,
    // where the header comes last, the first stop of the page itself.
    const afterHeader = (stops, bar) => {
      const out = stops.filter(el => !bar.contains(el));
      const first = out[0];
      return first && (bar.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_PRECEDING) ? first : out.find(el => bar.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    };
    function tabBridge(e) {
      if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      const bar = headBarEl(); if (!bar || host.hidden || getComputedStyle(host).visibility === 'hidden') return;
      const caps = capStops(); if (!caps.length) return;
      const act = document.activeElement, inCap = act === host, cur = inCap ? sh.activeElement : act;
      let to = null;
      if (inCap) {
        const i = caps.indexOf(cur);
        if (i < 0) return;
        if (e.shiftKey && i === 0) to = pageStops().filter(el => bar.contains(el)).pop();
        else if (!e.shiftKey && i === caps.length - 1) to = afterHeader(pageStops(), bar);
        else return;
      } else if (cur && cur !== document.body) {
        const stops = pageStops(), inBar = stops.filter(el => bar.contains(el));
        if (!e.shiftKey && inBar.length && cur === inBar[inBar.length - 1]) to = caps[0];
        else if (e.shiftKey && cur === afterHeader(stops, bar)) to = caps[caps.length - 1];
        else return;
      } else if (!e.shiftKey && scrollY < 160) {
        // From the top of the page (nothing focused yet) the header comes first, where it is drawn. On the video page
        // B 站's header sits after the whole video app in the document, so 25 Tabs never reached it (pass 5).
        to = pageStops().find(el => bar.contains(el)) || caps[0];
      } else return;
      if (!to) return;
      e.preventDefault(); to.focus({focusVisible: true});
    }
    document.addEventListener('keydown', tabBridge, true);
    slotEl.addEventListener('pointerleave', tipOff);
    slotEl.addEventListener('pointerdown', tipOff);
    entry.hidden = !entryOn;
    const stopTheme = onTheme(dark => {
      const label = dark ? '切换到浅色' : '切换到深色';
      themeBtn.innerHTML = icon(dark ? 'sun' : 'moon', {size: 20});
      themeBtn.setAttribute('aria-label', label);
    });
    themeBtn.addEventListener('click', switchTheme);
    let shown = null;
    // The bar's layout width (its `scale` settle excluded: the slot runs the same one), handed over by the observer
    // after layout and before paint, so both change in one frame; from the bar's first frame, at document_start, not
    // at document_idle (a slot at the remembered width sat inside the server-rendered bar until hydration, JR-12).
    let headBar = null, ro = null, docMO = null, headMO = null;
    const follow = () => {
      const b = document.querySelector('.bili-header__bar');
      if (b !== headBar) {
        headBar = b;
        ro ||= new ResizeObserver(es => {
          const e = es[es.length - 1], w = Math.round(e.borderBoxSize?.[0]?.inlineSize ?? e.target.offsetWidth);
          if (w > 0) slotCtl?.width(w); else if (slateKind() === 'watch') slotCtl?.width(0);
        });
        ro.disconnect();
        if (b) ro.observe(b, {box: 'border-box'}); // The room kept for the slot is padding: border box.
      }
      // B 站 mounts the full header late on the video page and remounts it now and then: follow the bar it has now.
      // Until its header box exists, the document is watched (parsing); after, only the header.
      const box = document.getElementById('biliMainHeader') || b?.closest('.bili-header');
      if (box && !headMO) {
        docMO?.disconnect(); docMO = null;
        headMO = new MutationObserver(follow); headMO.observe(box, {childList: true, subtree: true});
      }
    };
    follow();
    if (!headMO) {
      docMO = new MutationObserver(follow); docMO.observe(document, {childList: true, subtree: true});
      addEventListener('load', () => { docMO?.disconnect(); docMO = null; }, {once: true});
    }
    slotCtl = {
      host, entry, batch, theme: themeBtn, ai: aiBtn,
      /** Show or hide the quick panel's button (the theme button stays); the capsule keeps room for what shows. */
      entryOn(on) {
        entry.hidden = !on; if (!on) batch.hidden = true;
        const cur = new Set((html.getAttribute('data-btr-quick-slot') || '').split(/\s+/).filter(Boolean));
        if (on) cur.delete('noentry'); else { cur.add('noentry'); cur.delete('batch'); }
        const v = [...cur].join(' ');
        if (html.getAttribute('data-btr-quick-slot') !== v) html.setAttribute('data-btr-quick-slot', v);
      },
      /** Look for a bar swapped in since; on a video page with no bar yet, show at the width slate-boot.js remembered. */
      track() {
        follow();
        if (!headBar && slateKind() === 'watch') slotCtl.width(0);
      },
      set({q, low, title, expanded, batch: n} = {}) {
        // The quick panel draws its state (it always passes a title): its button shows again if it had been taken away.
        if (title !== undefined && entry.hidden) slotCtl.entryOn(true);
        if (q !== undefined) {
          const on = typeof q === 'number' && Number.isFinite(q);
          ring.toggleAttribute('hidden', !on);
          if (on) {
            const f = Math.max(0, Math.min(1, q));
            // Moves only after it has been drawn once: the first frame shows the value, never a sweep from empty.
            if (shown != null) ring.classList.add('live');
            bar.setAttribute('stroke-dashoffset', String(RING_C * (1 - f)));
            ring.classList.toggle('low', low != null ? !!low : f >= .9);
            shown = f;
          }
        }
        if (title !== undefined) entry.title = title;
        if (expanded !== undefined) entry.setAttribute('aria-expanded', String(!!expanded));
        if (n !== undefined) {
          const want = n > 1;
          batch.hidden = !want;
          if (want) {
            const label = batch.firstChild, text = `第 ${n} 批`, previous = label.textContent;
            if (previous !== text) {
              label.textContent = text;
              api.effects.roll?.(label, previous, text);
              batch.setAttribute('aria-label', `回到第 ${n} 批开头`);
            }
          }
          const tokens = new Set((html.getAttribute('data-btr-quick-slot') || '').split(/\s+/).filter(Boolean));
          tokens.add('ring'); if (want) tokens.add('batch'); else tokens.delete('batch');
          const v = [...tokens].join(' ');
          if (html.getAttribute('data-btr-quick-slot') !== v) html.setAttribute('data-btr-quick-slot', v);
        }
      },
      /** The capsule's width in px (its layout width, before any transform), or 0 for the video page's remembered
       * width (--sl-dock-min); the slot is shown from then on. */
      width(px) {
        if (px > 0) host.style.setProperty('--btr-q-w', `${Math.round(px)}px`); else host.style.removeProperty('--btr-q-w');
        host.setAttribute('data-ready', '');
      },
      /** The quick panel's button goes (it is switched off): the slot is torn down and drawn again with the theme
       * button alone, its nodes new, so the panel's listeners go with the old ones. */
      remove() {
        if (entry.hidden) return;
        ro?.disconnect(); docMO?.disconnect(); headMO?.disconnect(); docMO = headMO = null; document.removeEventListener('keydown', tabBridge, true);
        stopTheme(); host.remove(); slotCtl = null;
        const next = buildSlot(false);
        const w = host.style.getPropertyValue('--btr-q-w');
        if (host.hasAttribute('data-ready')) { if (w) next.host.style.setProperty('--btr-q-w', w); next.host.setAttribute('data-ready', ''); }
        next.entryOn(false);
      }
    };
    if (!html.hasAttribute('data-btr-quick-slot')) html.setAttribute('data-btr-quick-slot', entryOn ? 'ring' : 'noentry');
    return slotCtl;
  }
  function slotSnapshot() {
    try { const v = JSON.parse(localStorage.getItem(SLOT_KEY) || 'null'); return v && v.v === 1 ? v : null; } catch (_) { return null; }
  }
  function saveSlotSnapshot(v) {
    try { localStorage.setItem(SLOT_KEY, JSON.stringify({v: 1, on: !!v.on, q: typeof v.q === 'number' ? Math.round(v.q * 100) / 100 : null})); } catch (_) {}
  }
  /** Draw the slot from the snapshot, before the first paint of a 场记 home or video page. */
  function slotEarly() {
    const kind = slateKind();
    if (kind !== 'home' && kind !== 'watch') return false;
    const snap = slotSnapshot();
    // No snapshot yet (a first visit): the entry is on by default (quickFab), so it is drawn; quick-panel.js takes it
    // away again only for someone who turned it off and lost the snapshot.
    if (window.top !== window) return true;
    const s = capsuleSlot();
    s.set({q: snap ? snap.q : null});
    // The quick panel switched off: the theme button alone stays in the slot.
    if (snap && !snap.on) s.entryOn(false);
    // Video page: the capsule is drawn at slate-boot's remembered width (--sl-dock-min) before B 站's bar exists, and
    // so is the slot. Homepage: the capsule is B 站's bar, and the slot shows with its first frame (the observer).
    if (kind === 'watch' && document.documentElement.style.getPropertyValue('--sl-dock-min')) s.width(0);
    return true;
  }
  /** Section pages (搜索、热门、排行、分区、空间、动态、历史、消息…): the capsule ends with the same sun / moon button,
   * alone (the quick panel keeps its floating button there; AI 模式 belongs to the homepage). Live draws its own header. */
  function sectionSlot() {
    if (!inPage || !TOP) return;
    const html = document.documentElement, surface = html.dataset.btrSurface || '', kind = slateKind();
    const want = !!surface && !/^(?:live|room)$/.test(surface) && kind !== 'home' && kind !== 'watch' && isSlate();
    if (!want) {
      if (slotCtl?.section) { slotCtl.host.remove(); slotCtl = null; html.removeAttribute('data-btr-quick-slot'); }
      return;
    }
    if (slotCtl?.host.isConnected) return;
    const c = buildSlot(false);
    c.section = true; c.ai.hidden = true; c.entryOn(false);
    html.setAttribute('data-btr-quick-slot', 'noentry section');
  }
  /** The section shell has a dark look of its own: a page it now paints stops being `plain` (live, where ui-kit started
   * before the shell's sheets arrived and the page was remembered as one that stays light). */
  function shellNotPlain() {
    if (!plain || !document.documentElement.hasAttribute('data-btr-surface')) return;
    plain = false; looked = false; keepPlain(false); markPlain(); resolve('page');
  }
  if (inPage && TOP && document.documentElement) {
    document.addEventListener('btr-surface-ready', () => { shellNotPlain(); sectionSlot(); });
    onSlate(() => sectionSlot());
  }
  if (WWW && typeof MutationObserver === 'function' && document.documentElement) {
    try {
      if (!slotEarly()) {
        const mo = new MutationObserver(() => { if (slotEarly()) mo.disconnect(); });
        mo.observe(document.documentElement, {attributes: true, attributeFilter: ['data-btr-slate']});
        document.addEventListener('DOMContentLoaded', () => mo.disconnect(), {once: true});
      }
    } catch (_) {}
  }

  const api = Object.freeze({LIGHT, DARK, TYPE, RADIUS, MOTION, EASE, EASE_IN, FONT, SLATE, scoped, inkScoped, page, reduced, animate, fadeOut, flash, whenActive, motion,
    effects: {switchTheme, finishOnHide}, icon, isDark, onTheme, themeMode, setThemeMode, isSlate, onSlate, slateKind, skin, toast, claimToast, capsuleSlot, slotSnapshot, saveSlotSnapshot});
  root.__BTR_UI__ = api;
  // A top B 站 page answers from the start: an explicit 深浅色 must reach B 站's page before its theme sheet loads.
  if (inPage && TOP) { try { start(); } catch (_) {} }
  // Extension pages get the tokens on :root before first paint and the same answer: 深浅色 as set; 跟随 B 站 is B 站's
  // choice, else the OS; asked again on changes, when shown and on restore.
  try {
    if (typeof document !== 'undefined' && typeof location !== 'undefined' && !/^https?:$/.test(location.protocol) && document.head) {
      const st = document.createElement('style'); st.id = 'btr-tokens'; st.textContent = page(); document.head.prepend(st);
      const html = document.documentElement, CACHE = 'btr-ui-theme';
      const set = mode => {
        if (mode === 'dark' || mode === 'light') { if (html.dataset.theme !== mode) html.dataset.theme = mode; } else delete html.dataset.theme;
        try { localStorage.setItem(CACHE, mode || ''); } catch (_) {}
        const d = isDark();
        if (d === last) return;
        last = d;
        for (const f of listeners) { try { f(d); } catch (_) {} }
      };
      // Synchronous first guess from the last visit avoids a light flash on a dark setup.
      try { const c = localStorage.getItem(CACHE); if (c === 'dark' || c === 'light') html.dataset.theme = c; } catch (_) {}
      // The look follows the 场记 setting (on by default), from this origin's mirror on the first frame.
      const LOOK = 'btr-ui-slate';
      const look = on => { if (on) html.dataset.slate = ''; else delete html.dataset.slate; try { localStorage.setItem(LOOK, on ? '1' : '0'); } catch (_) {} };
      try { if (localStorage.getItem(LOOK) !== '0') html.dataset.slate = ''; } catch (_) { html.dataset.slate = ''; }
      const store = root.chrome?.storage;
      try { store?.sync.get({slateEnabled: true}).then(v => look(v.slateEnabled !== false), () => {}); } catch (_) {}
      const resolve = async () => {
        if (!store) return;
        try {
          const {uiTheme = 'system'} = await store.sync.get({uiTheme: 'system'});
          if (uiTheme === 'dark' || uiTheme === 'light') set(uiTheme);
          else set(darkOS.matches ? 'dark' : 'light');
        } catch (_) {}
      };
      resolve();
      store?.onChanged?.addListener((c, area) => {
        if (area === 'sync' && c.slateEnabled) look(c.slateEnabled.newValue !== false);
        if (area === 'sync' && c.uiTheme) resolve();
      });
      darkOS.addEventListener?.('change', resolve);
      addEventListener('pageshow', e => { if (e.persisted) resolve(); });
      document.addEventListener('visibilitychange', () => { if (!document.hidden) resolve(); });
    }
  } catch (_) {}
  if (typeof module === 'object') module.exports = api;
})(globalThis);
