const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// quick-panel.js publishes its pure rules before it looks for its cores, so it loads on its own here.
const src = fs.readFileSync(path.join(__dirname, '../src/quick-panel.js'), 'utf8');
const sandbox = {};
sandbox.globalThis = sandbox;
vm.runInNewContext(src, sandbox);
const place = sandbox.__BTR_QUICK_PLACE__;
// Results are copied into this realm, so deepEqual compares values, not prototypes.
const copy = v => (v == null ? v : {...v});

test('the rules load without the extension around them', () => {
  assert.equal(typeof place.ring, 'function');
  assert.equal(typeof place.below, 'function');
});

test('the quota ring: only with the quota on and a limit; pink (low) in the last 10%', () => {
  const w = (seconds, limit) => ({window: {seconds, limit}});
  assert.equal(place.ring(w(100, 5400), false), null);
  assert.equal(place.ring(w(100, 0), true), null);
  assert.equal(place.ring(null, true), null);
  assert.deepEqual(copy(place.ring(w(2700, 5400), true)), {q: .5, low: false});
  assert.equal(place.ring(w(4859, 5400), true).low, false); // 89.98%
  assert.equal(place.ring(w(4860, 5400), true).low, true);  // 90%
  assert.deepEqual(copy(place.ring(w(9000, 5400), true)), {q: 1, low: true}); // Over the limit stays a full ring.
});

test('the panel hangs 8px under the capsule, its right edge on the slot\'s right edge', () => {
  const vw = 1728, vh = 1000;
  // Homepage capsule centred, 712 wide: the slot is its last 44px, 6px in from the capsule's right end.
  const capsule = {right: 864 + 356, bottom: 72}, slot = {right: capsule.right - 6, bottom: 66};
  assert.deepEqual(copy(place.below({slot, capsule, vw, vh})), {top: 80, right: vw - slot.right, maxHeight: 1000 - 80 - 16});
});

test('a slot near the left (narrow window, video page capsule) keeps the whole panel inside the viewport', () => {
  const p = place.below({slot: {right: 300, bottom: 66}, capsule: {right: 306, bottom: 72}, vw: 800, vh: 700});
  assert.ok(800 - p.right - 348 >= 8, JSON.stringify(p));
  assert.equal(p.right, 800 - 348 - 8);
});

test('a short window still gets a usable panel height (it scrolls inside)', () => {
  assert.equal(place.below({slot: {right: 1000, bottom: 66}, capsule: {right: 1006, bottom: 72}, vw: 1200, vh: 200}).maxHeight, 160);
});

// ---- the shell and the body (WP-7: the panel body loads through need()) ----
const bodySrc = fs.readFileSync(path.join(__dirname, '../src/quick-panel-body.js'), 'utf8');
const kitSrc = fs.readFileSync(path.join(__dirname, '../src/ui-kit.js'), 'utf8');

test('the shell carries the entry only: the tabs, their controls and the sheet CSS are in the body', () => {
  for (const name of ['function brake(', 'function homepage(', 'function cleaner(', 'function playback(', 'function throttle(', 'function chips(', 'async function save(', '.tabs .slider{', '.meter .track{'])
  { assert.ok(!src.includes(name), `shell still has ${name}`); assert.ok(bodySrc.includes(name), `body lacks ${name}`); }
  assert.ok(bodySrc.includes('.root.slate .panel{'));
  // The shell asks need() for exactly this file, after a hover or focus on the entry or when the panel opens.
  assert.match(src, /need\('src\/quick-panel-body\.js'\)/);
  assert.match(src, /addEventListener\(t, warm, \{once: true\}\)/);
  assert.ok(src.length < 45000, `shell ${src.length} B`);
});

test('the body is valid as a module (need() imports it) and returns its API from the shell context', () => {
  assert.doesNotThrow(() => new Function('"use strict";' + bodySrc));
  const sb = {};
  sb.globalThis = sb;
  vm.runInNewContext(bodySrc, sb);
  const ui = {MOTION: {mid: 1}};
  const api = sb.__BTR_QUICK_BODY__({ui, focus: {}, filt: {KEYS: []}, clean: {}, sbc: {SOURCES: []}, scene: null, el() {}, btn() {}, toast() {}, close() {},
    refreshLock() {}, isHome: () => false, isOverseasHome: () => false, isPlayer: () => false, capsuleKind: () => null, keyName: () => 'Alt+T',
    VERSION: 't', FOCUS_KEYS: new Set(), s: {}, usage: null, lock: {}, tab: 'brake', panel: null, shadow: null, root() {}});
  assert.deepEqual(JSON.parse(JSON.stringify(Object.keys(api).sort())), ['CSS', 'TABS', 'build', 'measureTallest', 'rebuildOrPatch', 'refreshFoot', 'render', 'reset']);
  assert.deepEqual(JSON.parse(JSON.stringify(api.TABS.map(t => t[1]))), ['额度', '首页', '净化', '播放', '加速']);
  // The shell's own list of tab ids is the same five, in the same order.
  assert.match(src, /TAB_IDS = \['brake', 'home', 'clean', 'play', 'speed'\]/);
  assert.deepEqual(JSON.parse(JSON.stringify(api.TABS.map(t => t[0]))), ['brake', 'home', 'clean', 'play', 'speed']);
});

test('场记 glass: the finished C6 recipes (tier filter, rim+lens edge, shadow, forced-colours border), no rebuilt blur', () => {
  const all = src + bodySrc + kitSrc + fs.readFileSync(path.join(__dirname, '../src/focus-guard.js'), 'utf8');
  assert.ok(!/blur\(var\(--btr-g\d-blur\)\)/.test(all), 'no blur rebuilt from a blur token');
  assert.match(bodySrc, /\.root\.slate \.panel\{border:var\(--btr-g-border\);[^}]*backdrop-filter:var\(--btr-g3-filter\);box-shadow:var\(--btr-g-edge\),var\(--sl-g-glow,0 0 transparent\),var\(--btr-g-shadow-3\)\}/);
  assert.match(src, /\n\.fab\{[^}]*border:var\(--btr-g-border\)[^}]*backdrop-filter:var\(--btr-g1-filter\);box-shadow:var\(--btr-g-edge\),var\(--btr-g-shadow-1\)/);
  // The mapping points at slate.css's tokens, with slate.css's own values as the fallback where it is not loaded.
  for (const [name, token] of [['g3-filter', '--sl-g-filter-3'], ['g-edge', '--sl-g-edge'], ['g-shadow-3', '--sl-g-shadow-3'], ['g-border', '--sl-g-border'], ['g4-dark-filter', '--sl-g-filter-dark-4']])
    assert.ok(kitSrc.includes(`'${name}': ['${token}'`), name);
  assert.ok(kitSrc.includes("'g3-tint': ['--sl-g-tint-3', 'rgba(250,248,244,.72)', 'rgba(30,30,34,.72)']"));
  // Reduced transparency / more contrast reach the fallbacks too: solid, no filter.
  assert.match(kitSrc, /@media \(prefers-reduced-transparency:reduce\),\(prefers-contrast:more\)\{\$\{SOLID/);
});

test('the capsule slot is centred by margins like the bar and settles with it; no settle under reduced motion', () => {
  assert.ok(kitSrc.includes('#btr-quick-slot[data-ready]{display:block;left:0;right:0;margin:0 auto;width:var(--btr-q-w,0px)}'));
  assert.ok(!/#btr-quick-slot[^{]*\{[^}]*translateX\(-50%\)/.test(kitSrc));
  assert.ok(!kitSrc.includes('--sl-dock-settle'));
  // The bar stops settling under reduced motion (slate.css); the slot runs its settle only without that preference.
  assert.match(kitSrc, /@supports \(animation-timeline:scroll\(\)\)\{@media \(prefers-reduced-motion:no-preference\)\{\s*html\[data-btr-slate~=motion\]\[data-btr-slate~=home\] #btr-quick-slot\{animation:sl-dock-settle linear both;/);
});

test('one floating button: the 44px ink disc of T1 glass on every page, 场记 off included (K8, D1-14)', () => {
  // Its own token scope, so the classic look (no .slate on the root, no slate.css) gets the same disc from the fallbacks.
  assert.ok(src.includes("${ui.inkScoped('.root .fab', '.root.dark .fab')}"));
  assert.match(kitSrc, /SLATE, scoped, inkScoped, page,/);
  assert.ok(!/\.fab[^{]*\{[^}]*linear-gradient/.test(src), 'no pink gradient disc');
  assert.ok(!/\.root\.slate \.fab/.test(src), 'no second look for the button');
  assert.match(src, /size: 44\}/);
  assert.match(src, /fab\.innerHTML = ui\.icon\('throttle'\)/);
  // One icon module: the shell keeps no private copy of the mark; the panel's logo is the kit's too.
  assert.ok(!/<svg class="icon"/.test(src) && !/\bICON\b/.test(src + bodySrc));
  // The kit's scope builds a live disc: tokens resolve in a stylesheet with or without slate.css.
  const sb = {globalThis: null, document: undefined, location: undefined, matchMedia: undefined};
  sb.globalThis = sb;
  vm.runInNewContext(kitSrc, sb);
  const css = sb.__BTR_UI__.inkScoped('.a', '.b');
  const tokens = i => Object.entries(sb.__BTR_UI__.SLATE).map(([k, v]) => `--btr-${k}:var(${v[0]},${v[i]})`).join(';');
  assert.ok(css.startsWith(`.a{${tokens(1)}}.b{${tokens(2)}}`));
  assert.ok(css.startsWith('.a{--btr-brand:var(--sl-pink,#fb7299);'));
  assert.ok(css.includes('--btr-g1-tint:var(--sl-g-tint-1-settled,rgba(250,248,244,.78))'));
  assert.ok(css.includes('.b{--btr-brand:var(--sl-pink,#fb7299);') && css.includes('--btr-g1-tint:var(--sl-g-tint-1-settled,rgba(30,30,34,.76))'));
  assert.match(css, /@media \(prefers-reduced-transparency:reduce\),\(prefers-contrast:more\)\{\.a\{--btr-g1-tint:var\(--sl-glass-solid,#f6f4ef\);[^}]*--btr-g1-filter:none/);
});

test('the slot follows the bar from its first frame (ui-kit, document_start), not from quick-panel at idle (JR-12)', () => {
  const start = kitSrc.indexOf('function capsuleSlot()'), end = kitSrc.indexOf('function slotSnapshot()');
  const fn = kitSrc.slice(start, end);
  assert.match(fn, /new ResizeObserver\(/);
  assert.match(fn, /ro\.observe\(b, \{box: 'border-box'\}\)/);
  // Watching the parse until B 站's header box exists, then the header only; nothing after load.
  assert.match(fn, /docMO = new MutationObserver\(follow\); docMO\.observe\(document, \{childList: true, subtree: true\}\)/);
  assert.match(fn, /headMO = new MutationObserver\(follow\); headMO\.observe\(box, \{childList: true, subtree: true\}\)/);
  assert.match(fn, /addEventListener\('load', \(\) => \{ docMO\?\.disconnect\(\); docMO = null; \}, \{once: true\}\)/);
  assert.match(fn, /remove\(\) \{\s*if \(entry\.hidden\) return;\s*ro\?\.disconnect\(\); docMO\?\.disconnect\(\); headMO\?\.disconnect\(\);/);
  // quick-panel.js has no second observer and no measuring pass of its own.
  assert.match(src, /slot\.track\(\)/);
  // The homepage slot is never drawn on its own or at a remembered width: it shows with the bar's first frame. The
  // snapshot keeps only on/off and the ring.
  assert.match(kitSrc, /if \(kind === 'watch' && document\.documentElement\.style\.getPropertyValue\('--sl-dock-min'\)\) s\.width\(0\);/);
  assert.match(kitSrc, /JSON\.stringify\(\{v: 1, on: !!v\.on, q: typeof v\.q === 'number' \? Math\.round\(v\.q \* 100\) \/ 100 : null\}\)/);
  assert.ok(!/ResizeObserver|__BTR_FRAME__|offsetWidth/.test(src), 'quick-panel.js measures nothing itself');
});

test('the flight: the slot is a part of the capsule both ways, one ring at the capsule end (MO1-1, JR-4/JR-5)', () => {
  assert.ok(kitSrc.includes('html[data-btr-slate][data-btr-vt] #btr-quick-slot{view-transition-name:btr-dock-slot}\n#btr-quick-slot{view-transition-class:btr-dock-part}'));
  // Both pictures at their own width, at the group's right end: the entry rides the capsule's end in any morph.
  assert.ok(kitSrc.includes('::view-transition-old(btr-dock-slot),::view-transition-new(btr-dock-slot){inset-inline:auto 0;inline-size:auto;block-size:100%}'));
  // With the parts' offsets (forward and Back) the group has the landed size from the start. The leaving picture is
  // anchored left like the old pill's own picture (::view-transition-old(btr-dock){width:auto}), so the old ring sits
  // at the old pill's end and never on the old avatar (the capsules differ in width), and goes in the swap.
  assert.ok(kitSrc.includes('html[data-btr-slate][data-btr-vt][data-btr-vt-dock]::view-transition-old(btr-dock-slot){inset-inline:0 auto;animation:sl-vt-out var(--sl-m-d-swap) linear both}'));
  // Only under the offsets: a plain morph keeps both pictures on the capsule's end.
  assert.equal((kitSrc.match(/view-transition-old\(btr-dock-slot\)\{inset-inline:0 auto/g) || []).length, 1);
  assert.ok(!/[^\]]::view-transition-old\(btr-dock-slot\)\{inset-inline:0 auto/.test(kitSrc));
  const slate = fs.readFileSync(path.join(__dirname, '../src/slate.css'), 'utf8');
  assert.ok(slate.includes('[data-btr-vt=open][data-btr-vt-dock]::view-transition-group(*.btr-dock-part){animation:sl-vt-follow var(--sl-m-d-fly) var(--sl-m-ease-fly) both}'));
  assert.match(slate, /::view-transition-old\(btr-dock\)\{[^}]*animation:sl-vt-out var\(--sl-m-d-swap\) linear both\}/);
  // The slot's own group duration has no attribute in its selector, so slate.css's class rule always wins it.
  assert.ok(kitSrc.includes('\n::view-transition-group(btr-dock-slot){animation-duration:var(--sl-m-d-fly);'));
});

test('the video page slot waits, unseen, until the capsule is there (no lone ring on a direct open)', () => {
  assert.ok(kitSrc.includes('\nhtml[data-btr-slate~=watch]:not([data-btr-slate-back]) #btr-quick-slot{visibility:hidden}\n'));
  // slate-boot.js sets the mark only while a bar or its stand-in exists.
  const boot = fs.readFileSync(path.join(__dirname, '../src/slate-boot.js'), 'utf8');
  assert.match(boot, /'data-btr-slate-back': bar \|\| standIn/);
});

test('claimToast: one slot across scripts, and the claimer\'s close runs synchronously (SponsorBlock\'s yield timing)', () => {
  const sb = {globalThis: null, document: undefined, location: undefined, matchMedia: undefined};
  sb.globalThis = sb;
  vm.runInNewContext(kitSrc, sb);
  const ui = sb.__BTR_UI__, log = [];
  const releaseA = ui.claimToast('a', instant => log.push(['a', instant]));
  ui.claimToast('b', instant => log.push(['b', instant]));
  // Claiming closes the one on screen in the same call, instantly.
  assert.deepEqual(log, [['a', true]]);
  releaseA(); // a release from a toast that already lost the slot changes nothing
  const releaseC = ui.claimToast('c', () => log.push(['c']));
  assert.deepEqual(log, [['a', true], ['b', true]]);
  releaseC();
  ui.claimToast('d', () => log.push(['d']));
  assert.deepEqual(log, [['a', true], ['b', true]], 'a released claim is not closed again');
});

test('one name for one mode: 往下刷 in the panel, as in the masthead (D1-8)', () => {
  assert.ok(bodySrc.includes("opt(true, '往下刷', '一路往下刷，自动按批加载，不用点')"));
  assert.ok(!bodySrc.includes('无限下滑'));
});

test('K6: the stats panel, the notice log and the settings panel need not run in the document_start pass', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');
  // stats-panel.js and page-hook.js find each other in either order.
  const stats = read('stats-panel.js');
  let installed = 0;
  const ctx = {document: {addEventListener: () => { installed++; }}, Element: class {}};
  ctx.globalThis = ctx; ctx.__BTR_STATS_READER__ = () => null;
  vm.runInNewContext(stats, ctx);
  assert.equal(installed, 1, 'run after page-hook.js: it picks up the reader page-hook.js left');
  ctx.__BILI_STATS_PANEL__.install(() => null);
  assert.equal(installed, 1, 'a second install only swaps the reader (no second menu listener)');
  // bridge.js holds what comes before the notice log and hands it over with the settings when the log arrives.
  const bridge = read('bridge.js');
  assert.match(bridge, /globalThis\.__BTR_NOTICES_READY__ = \(view\) => \{\n\s+if \(loaded\) view\.configure\(latestSettings\);\n\s+for \(const \[kind, payload\] of early\.splice\(0\)\) view\[kind\]\(payload\);/);
  assert.doesNotMatch(bridge, /const notices = globalThis\.__BTR_NOTIFICATION_VIEW__/);
  assert.match(read('notification-view.js'), /root\.__BTR_NOTICES_READY__\?\.\(api\);/);
  // The settings panel asks bridge.js for the settings it may have missed, and keeps no timer where the quick panel is.
  const sp = read('settings-panel.js');
  assert.match(sp, /\n  post\("get-settings"\);\n/);
  assert.doesNotMatch(sp, /\n    setInterval\(apply, 2000\);/);
  assert.match(sp, /const want = wanted && Boolean\(loadedAt\) && !quickPanelPresent\(\);/);
});

test('B1: back from the back/forward cache (or a prerender shown) the quota ring asks for the usage once', () => {
  const shell = fs.readFileSync(path.join(__dirname, '../src/quick-panel.js'), 'utf8');
  const h = shell.slice(shell.indexOf('const usageAgain = '), shell.indexOf("chrome.runtime.onMessage.addListener((m, sender, reply)"));
  assert.match(h, /if \(!started \|\| !s\.focusEnabled\) return;/);
  assert.match(h, /refreshUsage\(\)\.then\(\(\) => \{ renderEntry\(\);/);
  // One path: lifecycle.js's onShown (restored or activated), the page's own pageshow only where lifecycle is missing.
  assert.match(h, /__BTR_LIFECYCLE__\.onShown\(usageAgain\)/);
  assert.match(h, /else addEventListener\('pageshow', e => \{ if \(e\.persisted\) usageAgain\(\); \}\);/);
});

test('T1: the 高级播放设置 panel wears the page\'s theme (light and dark palettes), and follows it while open', () => {
  const sp = fs.readFileSync(path.join(__dirname, '../src/settings-panel.js'), 'utf8');
  const css = sp.slice(sp.indexOf('const panelCSS = () => `'), sp.indexOf('const LAUNCHER_CSS = `'));
  assert.match(css, /:host \{ --sp-brand:#fb7299;--sp-brand-fill:#d2376f;--sp-on-brand:#fff;\$\{PALETTE\.dark\}; \}/);
  assert.match(css, /:host\(\.light\) \{ \$\{PALETTE\.light\}; \}/);
  assert.doesNotMatch(css, /color-scheme: dark/);
  // Every colour but the white of a knob on its track goes through the palette.
  const rules = css.slice(css.indexOf(':host(.light)')).replace(/^.*\n/, '');
  assert.deepEqual([...new Set(rules.match(/#[0-9a-fA-F]{3,6}\b/g))], ['#fff']);
  assert.match(sp, /if \(html\?\.hasAttribute\("data-btr-slate-dark"\)\) return true;/);
  // A page with no dark look (ui-kit's html[data-btr-theme-plain], live) keeps it light even under B 站's own class.
  assert.match(sp, /return !html\?\.hasAttribute\("data-btr-theme-plain"\) && Boolean\(html\?\.classList\.contains\("bili_dark"\)/);
  assert.match(sp, /attributeFilter: \["class", "data-btr-slate-dark", "data-btr-theme-plain"\]/);
  assert.match(sp, /const paint = \(\) => host\.classList\.toggle\("light", !pageDark\(\)\);/);
  assert.match(sp, /themeWatch\.disconnect\(\);/);
});
