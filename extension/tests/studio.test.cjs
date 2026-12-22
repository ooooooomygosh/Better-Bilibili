const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/studio-core.js');

test('settings fall back to the defaults and drop unknown values', () => {
  const s = core.settings({studioSide: 'top', studioTitle: 'tiny', studioRail: -4, studioHidden: ['up', 'nope', 'up', 'workspace', 'related'], studioOrder: 'x'});
  assert.equal(s.studioEnabled, true);
  assert.equal(s.studioSide, 'left');
  assert.equal(s.studioTitle, 'compact');
  assert.equal(s.studioRail, 0);
  // The workbench cannot be hidden; related videos use the 净化 switch instead.
  assert.deepEqual(s.studioHidden, ['up']);
  assert.deepEqual(s.studioOrder, core.RAIL);
  assert.equal(s.studioNoticeSeen, false);
});

test('without a choice of its own the layout goes with 场记; a choice stands either way', () => {
  assert.equal(core.settings({slateEnabled: false}).studioEnabled, false);
  assert.equal(core.settings({slateEnabled: false, studioEnabled: null}).studioEnabled, false);
  assert.equal(core.settings({slateEnabled: true, studioEnabled: null}).studioEnabled, true);
  assert.equal(core.settings({slateEnabled: false, studioEnabled: true}).studioEnabled, true);
  assert.equal(core.settings({slateEnabled: true, studioEnabled: false}).studioEnabled, false);
});

test('a saved order keeps its sequence and gains blocks added later next to their neighbours', () => {
  assert.deepEqual(core.order(['related', 'up', 'ghost', 'related']), ['related', 'up', 'workspace', 'danmaku', 'pod']);
  assert.deepEqual(core.order(['pod', 'workspace']), ['up', 'pod', 'related', 'workspace', 'danmaku']);
  assert.deepEqual(core.move(core.RAIL, 'related', 0), ['related', 'up', 'workspace', 'danmaku', 'pod']);
  assert.deepEqual(core.move(core.RAIL, 'up', 99), ['workspace', 'danmaku', 'pod', 'related', 'up']);
  assert.deepEqual(core.move(core.RAIL, 'title', 0), core.RAIL);
});

test('the player fills the window height and the column takes the rest of the width', () => {
  // The window in the user's screenshot: 2000 × 980 with B 站's 64px header and its 108px title block,
  // and the 58px lane B 站 keeps for its back-to-top button.
  const g = core.geometry({vw: 2000, vh: 980, top: 64, title: 108, gutter: 58});
  assert.equal(g.pad, 24, 'the content lines up with the logo in the header');
  assert.equal(g.padRight, 58);
  assert.equal(g.gap, 28);
  assert.equal(g.pad + g.player + g.gap + g.rail + g.padRight, 2000);
  assert.ok(g.player > 1176, 'bigger than B 站 own 1176px player');
  assert.equal(g.height, Math.round(g.player * 9 / 16) + 56);
  assert.ok(64 + 108 + g.height + 20 <= 980, 'the whole player fits above the fold');
  assert.ok(g.rail >= 400 && g.rail <= core.LIMITS.railCap);
  assert.equal(g.auto, true);
});

test('a compact title gives the height back to the player', () => {
  const full = core.geometry({vw: 2000, vh: 980, title: 108});
  const compact = core.geometry({vw: 2000, vh: 980, title: 52});
  assert.ok(compact.player > full.player);
  for (const g of [full, compact]) assert.equal(g.pad + g.player + g.gap + g.rail + g.padRight, 2000);
});

test('the column is a fifth of the window, 360–400px, when the window is width-bound', () => {
  assert.equal(core.geometry({vw: 1280, vh: 800, title: 108}).rail, 360);
  assert.equal(core.geometry({vw: 1440, vh: 900, title: 108}).rail, 360);
  const hd = core.geometry({vw: 1920, vh: 1080, title: 108, gutter: 58});
  assert.equal(hd.rail, 384);
  assert.equal(hd.height, Math.round(hd.player * 9 / 16) + 56);
  assert.equal(core.geometry({vw: 1000, vh: 900}), null);
  assert.equal(core.geometry({vw: 1080, vh: 0}), null);
});

test('very wide windows cap the column and share the rest as margins', () => {
  const g = core.geometry({vw: 2560, vh: 1080, title: 108, gutter: 58});
  assert.equal(g.rail, core.LIMITS.railCap);
  assert.ok(g.pad > 24 && Math.abs(g.pad - g.padRight) <= 1, 'the two columns sit in the middle');
  assert.equal(g.pad + g.player + g.gap + g.rail + g.padRight, 2560);
});

test('a dragged width is honoured but never makes the player taller than the window', () => {
  const g = core.geometry({vw: 2000, vh: 980, title: 108, rail: 700});
  assert.equal(g.rail, 700);
  assert.equal(g.auto, false);
  assert.equal(core.geometry({vw: 2000, vh: 980, rail: 5000}).rail, core.LIMITS.railMax);
  const narrow = core.geometry({vw: 2000, vh: 980, title: 108, rail: 10});
  const auto = core.geometry({vw: 2000, vh: 980, title: 108});
  assert.equal(narrow.rail, core.LIMITS.railMin);
  assert.equal(narrow.player, auto.player, 'the spare width goes to the margins, not to a taller player');
  for (const x of [g, narrow, auto]) assert.equal(x.player % 2, 0);
});

test('black bars make the player taller by B 站 own 96px', () => {
  const plain = core.geometry({vw: 2000, vh: 1200, title: 108, rail: 700});
  const bars = core.geometry({vw: 2000, vh: 1200, title: 108, rail: 700, blackGap: true});
  assert.equal(bars.height - plain.height, 96);
});

test('the column scrolls without trapping the wheel: at its end the page takes over', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/studio.js'), 'utf8');
  const rail = src.match(/\$\{on\} \$\{CONTAINER\}>\$\{RIGHT\}\{order:3[^}]*\}/)[0];
  assert.match(rail, /overflow:hidden auto/);
  assert.doesNotMatch(rail, /overscroll-behavior/);
});

test('the title block counts as one line: a two-line title leaves the player the same size', () => {
  const box = h => ({getBoundingClientRect: () => ({height: h})});
  const info = (height, h1) => ({...box(height), querySelector: () => (h1 == null ? null : box(h1))});
  const prev = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({lineHeight: '40px'});
  try {
    assert.equal(core.titleRoom(info(100, 40)), 100, 'one line: as measured');
    assert.equal(core.titleRoom(info(140, 80)), 100, 'two lines: the second is not counted');
    assert.equal(core.titleRoom(info(52, null)), 52, 'no h1: as measured');
    assert.equal(core.titleRoom(null), 0);
  } finally { globalThis.getComputedStyle = prev; }
  const one = core.geometry({vw: 1728, vh: 1000, top: 88, title: core.titleRoom(info(100, 40)), gutter: 58});
  const two = core.geometry({vw: 1728, vh: 1000, top: 88, title: 100, gutter: 58});
  assert.deepEqual(one, two);
});

test('Vue 2 hydration: ready once the server-rendered root has lost its marker, never while parsing', () => {
  const doc = (state, ssr) => ({readyState: state, querySelector: sel => (ssr && sel === core.SSR_ROOT ? {} : null)});
  assert.equal(core.vueReady(doc('loading', false)), false, 'still parsing: #app may not be there yet');
  assert.equal(core.vueReady(doc('complete', true)), false, 'loaded, but Vue has not taken the tree over');
  assert.equal(core.vueReady(doc('interactive', false)), true);
  assert.equal(core.vueReady(doc('complete', false)), true, 'no server-rendered root at all');
  assert.match(core.SSR_ROOT, /#app\[data-server-rendered\]/);
});

test('nothing of ours enters the column before Vue has hydrated it', () => {
  const fs = require('node:fs'), path = require('node:path');
  const watch = fs.readFileSync(path.join(__dirname, '../src/watch-layout.js'), 'utf8');
  assert.match(watch, /available = !!\(ready && hydrated\(\) && slot/);
  assert.match(watch, /vueReady/);
  const slate = fs.readFileSync(path.join(__dirname, '../src/slate-watch.js'), 'utf8');
  assert.match(slate, /const hydrated = \(\) => \(html\.hasAttribute\('data-btr-hydrated'\) && vueReady\(\)\)/);
  // The ambient light lives at the top of <body>, outside #app.
  assert.match(slate, /if \(ambient\.parentNode !== body\) body\.prepend\(ambient\)/);
  assert.doesNotMatch(slate, /parent\.insertBefore\(ambient, box\)/);
});

test('until its settings are known the layout keeps slate-boot.js\'s first frame; only a real negative drops it', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../src/studio.js'), 'utf8');
  const read = src.slice(src.indexOf('  function read() {'), src.indexOf('  function write(m) {'));
  // 'pageshow' comes right after load on a slow page, before chrome.storage has answered: nothing is decided then.
  assert.ok(read.indexOf('if (!ready) return null;') > 0);
  assert.ok(read.indexOf('if (!ready) return null;') < read.indexOf('const ok ='), 'before anything is judged');
  const write = src.slice(src.indexOf('  function write(m) {'), src.indexOf('  /** Now, in this task'));
  assert.match(write, /^ {2}function write\(m\) \{\n {4}if \(!m\) return;\n {4}if \(m\.off\) \{ deactivate\(\); return; \}/, 'not ready: nothing written, nothing taken off');
  assert.match(src, /addEventListener\('pageshow', schedule\)/);
  // slate-boot.js's own fallback leaves the early layout to studio.js whenever studio.js is there.
  const boot = fs.readFileSync(path.join(__dirname, '../src/slate-boot.js'), 'utf8');
  assert.match(boot, /setTimeout\(\(\) => \{ if \(preLaid && !globalThis\.__BTR_STUDIO__\) endEarly\(\); \}, 4000\)/);
});

test('the layout reads the page in the shared pass and writes after every script has read', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../src/studio.js'), 'utf8');
  const sched = src.slice(src.indexOf('  function schedule() {'), src.indexOf('  function changed()'));
  assert.match(sched, /if \(FRAME\) FRAME\.request\('studio', \{read, write\}\);/);
  assert.match(src, /const FRAME = globalThis\.__BTR_FRAME__;/);
  // Reads only in read(): no attribute or size of the layout is written there, except the title attribute the title is
  // measured under when slate-boot.js has not set it (the redesign off).
  const read = src.slice(src.indexOf('  function read() {'), src.indexOf('  function write(m) {'));
  assert.doesNotMatch(read, /setVars?\(|changed\(\)|deactivate\(\)/);
  assert.equal((read.match(/setAttr\(/g) || []).length, 2);
  assert.match(read, /if \(html\.getAttribute\('data-btr-studio'\) !== s\.studioSide \|\| html\.getAttribute\('data-btr-studio-title'\) !== s\.studioTitle\)/);
  const write = src.slice(src.indexOf('  function write(m) {'), src.indexOf('  /** Now, in this task'));
  assert.doesNotMatch(write, /getBoundingClientRect|clientWidth|titleHeight\(|columnsTop\(|headerBottom\(/);
});

test('B 站\'s 宽屏 keeps the layout: the player spans both columns, the rail follows under it', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../src/studio.js'), 'utf8');
  // Only 网页全屏 and full screen hand the page back to B 站.
  assert.match(src, /const SCREENS = \['web', 'full', 'fullscreen'\], WIDE = \['wide', 'widescreen'\], DOCKED = 'mini';/);
  assert.match(src, /ATTRS = \[[^\]]*'data-btr-studio-wide'\]/, 'taken off with the rest');
  assert.match(src, /VARS = \[[^\]]*'full', 'full-height', 'lead'\]/);
  const read = src.slice(src.indexOf('  function read() {'), src.indexOf('  function write(m) {'));
  assert.match(read, /const wide = isWide\(\);/);
  // The title precedes the player on native pages only. Never measure
  // idle cinema's translated wrapper as a new leading gap.
  assert.doesNotMatch(read, /if \(wide\) \{/);
  assert.match(read, /const lead = slateWatch\(\) \? 0 : Math\.max\(0, Math\.round\(wrap\.getBoundingClientRect\(\)\.top - left\.getBoundingClientRect\(\)\.top\)\);/);
  // B 站's title above the player (the redesign off): the rail clears it, and the picture leaves its room.
  assert.match(read, /core\.geometry\(\{\.\.\.input, top: input\.top \+ lead, title: Math\.max\(0, input\.title - lead\)\}\)/);
  const base = {vw: 1728, vh: 1000, top: 88, title: 100, gutter: 58}, lead = 84;
  const a = core.geometry(base), b = core.geometry({...base, top: base.top + lead, title: base.title - lead});
  for (const k of ['pad', 'padRight', 'gap', 'player', 'height', 'rail', 'full']) assert.equal(a[k], b[k], `${k}: the columns are the same`);
  assert.ok(base.top + lead + b.fullHeight <= base.vh - 20 + 1, 'the whole player in view under the title');
  const write = src.slice(src.indexOf('  function write(m) {'), src.indexOf('  /** Now, in this task'));
  assert.match(write, /setAttr\('data-btr-studio-wide', m\.wide \? s\.studioSide : null\);/);
  assert.match(write, /full: g\.full, 'full-height': g\.fullHeight, lead: m\.lead\}\);/);
  // The sizes go in as one style write (C10): only those that changed, B 站's own inline properties kept.
  const fn = src.slice(src.indexOf('  let scratch = null;'), src.indexOf('  function deactivate()'));
  const writes = [];
  const style = {props: {color: 'red'}, getPropertyValue(k) { return this.props[k] || ''; }, setProperty(k, v) { writes.push(['set', k]); this.props[k] = v; },
    get cssText() { return Object.entries(this.props).map(([k, v]) => `${k}: ${v};`).join(' '); }};
  const html = {style, setAttribute(k, v) { writes.push(['attr', k]); style.props = Object.fromEntries(v.split(';').map(x => x.split(':').map(y => y.trim())).filter(([k]) => k)); }};
  const doc = {createElement: () => ({style: {props: {}, set cssText(t) { this.props = Object.fromEntries(String(t).split(';').map(x => x.split(':').map(y => y.trim())).filter(([k]) => k)); },
    get cssText() { return Object.entries(this.props).map(([k, v]) => `${k}: ${v};`).join(' '); }, setProperty(k, v) { this.props[k] = v; }}})};
  const setVars = new Function('html', 'document', `${fn}; return setVars;`)(html, doc);
  setVars({pad: 24, gap: 20, top: 88});
  assert.deepEqual(writes, [['attr', 'style']]);
  assert.equal(style.props.color, 'red');
  assert.equal(style.props['--btr-st-gap'], '20px');
  writes.length = 0; setVars({pad: 24, gap: 20, top: 90});
  assert.deepEqual(writes, [['set', '--btr-st-top']], 'one change: one property');
  writes.length = 0; setVars({pad: 24, gap: 20, top: 90});
  assert.deepEqual(writes, [], 'nothing changed: nothing written');
  assert.match(write, /wasWide !== !!m\.wide\) changed\(\);/, 'the other scripts hear of the toggle');
  for (const rule of ['html[data-btr-studio-wide] #bilibili-player{width:var(--btr-st-full)!important;height:var(--btr-st-full-height)!important}',
    'html[data-btr-studio-wide] #playerWrap{height:var(--btr-st-full-height)!important}',
    'html[data-btr-studio-wide=right] #bilibili-player{margin-left:calc(var(--btr-st-player) - var(--btr-st-full))!important}',
    'html[data-btr-studio-wide] ${CONTAINER}>${RIGHT}{margin-top:calc(var(--btr-st-lead,0px) + var(--btr-st-full-height) + 16px)!important}']) assert.ok(src.includes(rule), rule);
  // The wide rules come after the normal ones they replace (same specificity: the later wins).
  for (const [wide, normal] of [['html[data-btr-studio-wide] #bilibili-player', '${on} #bilibili-player{'], ['html[data-btr-studio-wide] #playerWrap', '${on} #playerWrap{'],
    ['html[data-btr-studio-wide] ${CONTAINER}>${RIGHT}{', '${on} ${CONTAINER}>${RIGHT}{']]) assert.ok(src.indexOf(wide) > src.indexOf(normal), wide);
  // The geometry: both columns and the gap; a 16:9 picture that still fits under the header.
  const g = core.geometry({vw: 1728, vh: 1000, top: 88, title: 100, gutter: 58});
  assert.equal(g.full, g.player + g.gap + g.rail);
  assert.ok(88 + g.fullHeight <= 1000 - 20 + 1, JSON.stringify(g));
});

test('宽屏 holds while the player is docked as the mini player, and switches in B 站\'s own task', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../src/studio.js'), 'utf8');
  // The screen the page is laid out for: 'mini' (docked while scrolled) keeps the one before it.
  const fn = src.slice(src.indexOf('  function screen() {'), src.indexOf('  const isWide = '));
  const make = new Function('DOCKED', `let lastScreen = '', player = null; ${fn}; return {set: v => { player = {dataset: {screen: v}}; }, screen};`);
  const t = make('mini');
  const seen = ['', 'wide', 'mini', 'mini', 'wide', 'normal', 'mini', 'widescreen', 'mini'].map(v => { t.set(v); return t.screen(); });
  assert.deepEqual(seen, ['', 'wide', 'wide', 'wide', 'wide', 'normal', 'normal', 'widescreen', 'widescreen']);
  assert.match(src, /const isWide = \(\) => WIDE\.includes\(screen\(\)\);/);
  assert.match(src, /SCREENS\.includes\(screen\(\)\)\);/, 'immersive() reads the same screen');
  assert.match(src, /if \(nextPlayer !== player\) \{ player = nextPlayer; lastScreen = ''; watchPlayer\(\); \}/, 'a new player starts afresh');
  // The switch itself is written in the mutation's own task with the sizes already on <html>; the pass follows.
  const watch = src.slice(src.indexOf('  function screenTurn() {'), src.indexOf('  function watchPlayer() {'));
  assert.match(watch, /if \(wide !== html\.hasAttribute\('data-btr-studio-wide'\)\) \{ setAttr\('data-btr-studio-wide', wide \? s\.studioSide : null\); changed\(\); \}/);
  assert.match(watch, /const screenWatch = new MutationObserver\(\(\) => \{ screenTurn\(\); schedule\(\); \}\);/);
  assert.doesNotMatch(watch, /getBoundingClientRect|offset(Width|Height)|getComputedStyle|clientWidth/, 'nothing measured in B 站\'s task');
  assert.match(src, /for \(const ev of \['fullscreenchange', 'webkitfullscreenchange'\]\) document\.addEventListener\(ev, \(\) => \{ screenTurn\(\); schedule\(\); \}\);/);
  assert.match(src, /laid = \{m, w: innerWidth, h: innerHeight\};/, 'every pass written is kept with its window size');
});

test('网页全屏 and full screen: handed to B 站 in the task that enters them, taken back in the task that leaves them', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../src/studio.js'), 'utf8');
  const fn = src.slice(src.indexOf('  function screenTurn() {'), src.indexOf('  const screenWatch = new MutationObserver('));
  const make = new Function('env', `
    let {active, geo, laid, parked, ready, s, container, player} = env;
    let innerWidth = 1600, innerHeight = 900;
    const html = {attrs: {}, hasAttribute(k) { return k in this.attrs; }};
    const log = [];
    const immersive = () => env.screen === 'web' || env.screen === 'full';
    const isWide = () => env.screen === 'wide';
    const setAttr = (k, v) => { if (v == null) delete html.attrs[k]; else html.attrs[k] = v; log.push(['attr', k, v]); };
    const changed = () => log.push(['changed']);
    const deactivate = () => { active = false; geo = null; log.push(['off']); };
    const write = m => { active = true; geo = m.g; laid = {m, w: innerWidth, h: innerHeight}; log.push(['write', m.wide]); };
    ${fn}
    return {turn: screenTurn, log, get: () => ({active, parked}), size: (w, h) => { innerWidth = w; innerHeight = h; }};`);
  const env = {screen: 'normal', active: true, geo: {player: 900}, ready: true, s: {studioEnabled: true, studioSide: 'left'},
    container: {isConnected: true}, player: {isConnected: true}};
  env.laid = {m: {g: env.geo, stick: 64, wide: false, lead: 0}, w: 1600, h: 900};
  const t = make(env);
  env.screen = 'web'; t.turn();
  assert.deepEqual(t.log, [['off']], 'entering: the layout lets go at once');
  assert.ok(t.get().parked, 'and keeps its last pass');
  env.screen = 'normal'; t.turn();
  assert.deepEqual(t.log.at(-1), ['write', false], 'leaving: the kept pass goes back in the same task');
  assert.equal(t.get().active, true);
  assert.equal(t.get().parked, null);
  // The window changed size meanwhile (full screen, or a resize): the next pass measures instead.
  env.screen = 'full'; t.turn();
  t.size(1920, 1080);
  const n = t.log.length;
  env.screen = 'normal'; t.turn();
  assert.equal(t.log.length, n, 'nothing written from sizes made for another window');
  assert.equal(t.get().parked, null);
  // Without a kept pass nothing is written; the scheduled pass lays the page out.
  t.size(1600, 900); t.turn();
  assert.equal(t.get().active, false);
  // 网页全屏 entered from 宽屏 and left back to it: the kept pass comes back as 宽屏.
  const env2 = {...env, screen: 'wide'}, w = make(env2);
  env2.screen = 'web'; w.turn();
  env2.screen = 'wide'; w.turn();
  assert.deepEqual(w.log, [['off'], ['write', true]]);
});

test('the first-visit note is placed in the shared pass and drawn only once placed', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../src/studio.js'), 'utf8');
  const place = src.slice(src.indexOf('  function placeIntro() {'), src.indexOf('  function readIntro() {'));
  assert.match(place, /FRAME\.request\('studio-intro', \{read: readIntro, write: writeIntro\}\)/);
  const write = src.slice(src.indexOf('  function writeIntro(m) {'), src.indexOf('  function showIntro() {'));
  assert.doesNotMatch(write, /getBoundingClientRect|offsetHeight|offsetWidth/, 'nothing measured while writing');
  const show = src.slice(src.indexOf('  function showIntro() {'), src.indexOf('  function introKey('));
  assert.match(show, /card\.style\.visibility = 'hidden';/);
  assert.doesNotMatch(show, /ui\.animate/, 'it comes in where it is placed');
  assert.match(src, /addEventListener\('btr-watch-layout', placeIntro\);/);
});

test('under 场记 the layout keeps no lane for B 站\'s floating stack, and the editor and the note follow the 场记 rail', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '../src/studio.js'), 'utf8');
  const boot = fs.readFileSync(path.join(__dirname, '../src/slate-boot.js'), 'utf8');
  const watchCss = fs.readFileSync(path.join(__dirname, '../src/slate-watch.css'), 'utf8');
  // D1-5: slate-watch.css does not draw the stack under 场记, so neither the first frame (slate-boot.js) nor studio.js
  // keeps its lane: the two give the same columns, with the same margin on both sides.
  assert.match(watchCss, /html\[data-btr-slate~=watch\] \.fixed-sidenav-storage\{display:none!important\}/);
  assert.match(src, /const gutter = !slateWatch\(\) && document\.querySelector\('\.fixed-sidenav-storage'\) \? 58 : 0;/);
  assert.match(boot, /studioCore\.geometry\(\{vw, vh: innerHeight, top, title, rail: layout\.studioRail, blackGap, gutter: 0\}\)/);
  const a = core.geometry({vw: 1728, vh: 1000, top: 88, title: 100, gutter: 0});
  assert.equal(a.padRight, a.pad, 'both margins are the same');
  assert.equal(a.pad + a.player + a.gap + a.rail + a.padRight, 1728);
  // F9: the note names the layout button where the page has it.
  assert.match(src, /以后点\$\{slateWatch\(\) \? '侧栏标签右侧' : '工作台右上角'\}的布局图标再调。/);
  const read = src.slice(src.indexOf('  function readIntro() {'), src.indexOf('  function writeIntro(m) {'));
  assert.match(read, /getElementById\(slateWatch\(\) \? 'btr-sl-tabs' : 'btr-video-workspace'\)/);
  const write = src.slice(src.indexOf('  function writeIntro(m) {'), src.indexOf('  function showIntro() {'));
  assert.match(write, /if \(card\.style\.visibility === 'hidden' && slateWatch\(\) && !introSettled\) return;/, 'it comes after the rail, once the page has settled');
  assert.match(src, /introSettled \|\| introTimer \|\| !html\.hasAttribute\('data-btr-sl-railshown'\)/, 'the settle beat starts only once the rail is shown (J-12)');
  assert.match(src, /attributeFilter: \['data-btr-scene-video', 'data-btr-sl-railshown'\]/);
  // F6: the editor keeps 脉络 and the strip's room at the rail's top and draws a stand-in there.
  assert.match(src, /html\[data-btr-slate~=watch\]\[data-btr-studio-edit\] \$\{INNER\}\{padding-top:calc\(18px \+ var\(--btr-sl-outline-h,0px\) \+ \$\{STRIP_H \+ 24\}px\)!important\}/);
  assert.match(watchCss, /#btr-sl-railtop>#btr-sl-tabs\{flex:none;height:41px\}/, 'the strip is as tall as the room kept for it');
  const top = src.slice(src.indexOf('  function editTop('), src.indexOf('  function wireSplit('));
  assert.match(top, /const y = r\.top \+ 18, h = oh \+ STRIP_H/);
  assert.match(src, /editTop\(railBox, top\);/);
  assert.match(src, /refs\.hiddenRow = refs\.top = null;/, 'gone with the editor');
});

test('our own quick writes never come back as someone else\'s change (the echo race)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/studio.js'), 'utf8');
  const body = src.match(/ {4}const now = Date\.now\(\);\n {4}const fresh = k => \{\n[\s\S]*?\n {4}\};\n/)[0];
  const flushLine = src.match(/for \(const \[k, v\] of Object\.entries\(patch\)\) written\.set\(k, [^\n]+\n/)[0];
  assert.match(src, /const written = new Map\(\), ECHO_MS = \d+;/);
  // The page's state, driven the way studio.js drives it: writes recorded at flush, echoes checked in onChanged.
  const run = new Function('written', 'ECHO_MS', 'clock', `
    const Date = {now: () => clock.t};
    const write = patch => { const at = Date.now(); ${flushLine} };
    const echo = (changes, pending = {}) => { ${body} return fresh(Object.keys(changes)[0]); };
    return {write, echo};`);
  const clock = {t: 1000}, written = new Map();
  const {write, echo} = run(written, 4000, clock);
  const order = n => ['up', 'pod', 'related'].slice(n).concat(['up', 'pod', 'related'].slice(0, n));
  for (let n = 0; n < 3; n++) write({studioOrder: order(n)});
  for (let n = 0; n < 3; n++) assert.equal(echo({studioOrder: {newValue: order(n)}}), false, `echo ${n} is ours`);
  assert.equal(written.size, 0, 'every write settled');
  // Another tab's change while one of ours is on its way lands before ours: ours wins, nothing jumps back.
  write({studioRail: 420});
  assert.equal(echo({studioRail: {newValue: 380}}), false);
  assert.equal(echo({studioRail: {newValue: 420}}), false);
  assert.equal(echo({studioRail: {newValue: 380}}), true, 'with nothing of ours pending it is news');
  // A write storage already held never echoes: forgotten after a while, so it cannot hide a later change.
  write({studioSide: 'right'});
  clock.t += 5000;
  assert.equal(echo({studioSide: {newValue: 'right'}}), true);
});
