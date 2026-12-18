/* BiliThrottle accent — the page's theme colour (t12u). Isolated world at document_start on www.bilibili.com, and the
 * extension pages. Two modes, stored in chrome.storage.sync:
 *   accentMode  'auto'   跟随视频: slate-watch.js paints --sl-amb-* from the cover (paintAccent), nothing here;
 *               'custom' 自己配色: this file paints the same five variables from 1–3 dots the owner placed, so a custom
 *                        palette drives the very same bloom, canvas tint, glass wash and accent (one rendering path).
 *   accentTheme {light:{dots:[{h,c}], int, grain}, dark:{…}}   h: hue 0–360, c: 0–1 across the field (chroma .04–.20).
 * Clamped in OKLCH like the cover path: lightness is fixed per role and theme, so the ink stays ≥ 4.5:1 on the canvas
 * (AA) whatever hue or chroma a dot asks for. The last answer is cached in localStorage for the first frame.
 *   __BTR_ACCENT__ {palette(cfg, dark), normalize(raw), PRESETS, preview(mode, theme) , current()}
 */
(function (root) {
  'use strict';
  if (root.__BTR_ACCENT__) return;
  const PRESETS = Object.freeze([
    ['晨雾', [{h: 220, c: .45}, {h: 260, c: .35}]],
    ['樱粉', [{h: 350, c: .6}, {h: 20, c: .45}]],
    ['薄荷', [{h: 165, c: .5}, {h: 200, c: .4}]],
    ['落日', [{h: 35, c: .75}, {h: 10, c: .6}, {h: 300, c: .4}]],
    ['极光', [{h: 150, c: .7}, {h: 230, c: .7}, {h: 300, c: .55}]],
    ['墨', [{h: 250, c: .08}]],
    ['暮光紫', [{h: 278, c: .72}, {h: 318, c: .55}, {h: 235, c: .45}]],
    ['赛博青', [{h: 192, c: .82}, {h: 275, c: .72}, {h: 165, c: .58}]],
    ['落日琥珀', [{h: 48, c: .78}, {h: 24, c: .68}, {h: 350, c: .48}]],
    ['抹茶雾绿', [{h: 138, c: .42}, {h: 168, c: .32}]]
  ]);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const DEF = () => ({dots: PRESETS[0][1].map(d => ({...d})), int: 1, grain: .5});
  function side(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    let dots = Array.isArray(s.dots) ? s.dots.slice(0, 3).filter(d => d && Number.isFinite(+d.h) && Number.isFinite(+d.c))
      .map(d => ({h: ((+d.h % 360) + 360) % 360, c: clamp(+d.c, 0, 1)})) : [];
    if (!dots.length) dots = DEF().dots;
    return {dots, int: clamp(Number.isFinite(+s.int) ? +s.int : 1, .3, 1.6), grain: clamp(Number.isFinite(+s.grain) ? +s.grain : .5, 0, 1)};
  }
  function normalize(raw) { const t = raw && typeof raw === 'object' ? raw : {}; return {light: side(t.light), dark: side(t.dark)}; }
  const f3 = x => Math.round(x * 1000) / 1000;
  const ok = (l, c, h) => 'oklch(' + f3(l) + ' ' + f3(c) + ' ' + Math.round(h) + ')';
  const chroma = c => .04 + c * .16;
  /** The five variables slate-watch.js's cover path writes, from a palette side. */
  function palette(themeSide, dark) {
    const s = side(themeSide), d = s.dots, a = d[0], b = d[1] || a, c = d[2] || b;
    const grainA = f3(s.grain * .1);
    return {
      '--sl-amb-accent': ok(dark ? .74 : .64, chroma(a.c), a.h),
      '--sl-amb-ink': ok(dark ? .8 : .48, Math.min(.14, chroma(a.c)), a.h),
      '--sl-amb-c1': ok(.7, chroma(a.c), a.h),
      '--sl-amb-c2': ok(.72, chroma(b.c), b.h),
      '--sl-amb-c3': ok(.66, chroma(c.c), c.h),
      '--sl-amb-int': String(f3(s.int)),
      '--sl-grain': 'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2764%27 height=%2764%27%3E%3Cfilter id=%27n%27%3E%3CfeTurbulence type=%27fractalNoise%27 baseFrequency=%27.9%27 numOctaves=%272%27 stitchTiles=%27stitch%27/%3E%3CfeColorMatrix values=%270 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 ' + grainA + ' 0%27/%3E%3C/filter%3E%3Crect width=%2764%27 height=%2764%27 filter=%27url(%23n)%27/%3E%3C/svg%3E")'
    };
  }
  const NAMES = Object.keys(palette(null, false));
  let mode = 'auto', theme = normalize(null), painted = false;
  const html = root.document && root.document.documentElement;
  // The one theme answer (ui-kit.js); without it (node), the marker slate-boot.js writes.
  const isDark = () => root.__BTR_UI__ ? !!root.__BTR_UI__.isDark() : !!html && html.hasAttribute('data-btr-slate-dark');
  function paint() {
    if (!html) return;
    if (mode !== 'custom') {
      if (!painted) return;
      painted = false; html.removeAttribute('data-btr-accent');
      for (const n of NAMES) html.style.removeProperty(n);
      try { root.document.dispatchEvent(new Event('btr-accent-auto')); } catch (_) {}
      return;
    }
    const p = palette(theme[isDark() ? 'dark' : 'light'], isDark());
    html.setAttribute('data-btr-accent', 'custom'); painted = true;
    for (const n of NAMES) html.style.setProperty(n, p[n]);
  }
  /** Live preview from the picker: paints at once, the picker stores it. */
  function preview(m, t) { mode = m === 'custom' ? 'custom' : 'auto'; theme = normalize(t); paint(); }
  const CACHE = 'btr-accent';
  root.__BTR_ACCENT__ = Object.freeze({palette, normalize, PRESETS, preview, current: () => ({mode, theme: normalize(theme)}), isDark});
  if (typeof module === 'object' && module.exports) { module.exports = root.__BTR_ACCENT__; return; }
  if (!html || (root.top && root.top !== root)) return;
  try { const c = JSON.parse(localStorage.getItem(CACHE) || 'null'); if (c && c.mode === 'custom') { mode = 'custom'; theme = normalize(c.theme); paint(); } } catch (_) {}
  const take = v => {
    if ('accentMode' in v) mode = v.accentMode === 'custom' ? 'custom' : 'auto';
    if ('accentTheme' in v) theme = normalize(v.accentTheme);
    try { localStorage.setItem(CACHE, JSON.stringify({mode, theme})); } catch (_) {}
    paint();
  };
  try {
    chrome.storage.sync.get(['accentMode', 'accentTheme']).then(take, () => {});
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'sync' || !(ch.accentMode || ch.accentTheme)) return;
      const v = {}; if (ch.accentMode) v.accentMode = ch.accentMode.newValue; if (ch.accentTheme) v.accentTheme = ch.accentTheme.newValue;
      take(v);
    });
  } catch (_) {}
  // Light ↔ dark picks the other palette.
  try { root.__BTR_UI__ && root.__BTR_UI__.onTheme(() => { if (mode === 'custom') paint(); }); } catch (_) {}
})(typeof globalThis !== 'undefined' ? globalThis : this);
