'use strict';
// What one page load injects, per page kind (master plan WP-4): each file run at most once per world, every listing
// actually run, every global a script reads provided before it in the same world (or loaded later on purpose and read
// lazily), the 场记
// stylesheets in cascade order, code that only one kind of page uses kept off the others, and the lazily loaded
// bundles (need.js) exposed with dynamic URLs only. Same-document moves (B 站's router) never change the kind of
// page, because content scripts are not injected again on pushState: the route pairs below pin that down.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

const EXT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(EXT, f), 'utf8');
const need = require('../src/need.js');
// Chrome's own order: by run_at, then manifest order, each file once per frame per pass (tests/manifest-load.cjs).
const {manifest, load, isolated, main} = require('./manifest-load.cjs');

const URLS = {
  home: 'https://www.bilibili.com/', homeSpm: 'https://www.bilibili.com/?spm_id_from=333.1007', homeIndex: 'https://www.bilibili.com/index.html',
  homeLang: 'https://www.bilibili.com/zh-Hans/', video: 'https://www.bilibili.com/video/BV1SVkHzwEPF/', videoP: 'https://www.bilibili.com/video/BV1SVkHzwEPF/?p=2',
  videoLang: 'https://www.bilibili.com/zh-Hant/video/BV1SVkHzwEPF/', list: 'https://www.bilibili.com/list/watchlater?bvid=BV1SVkHzwEPF',
  medialist: 'https://www.bilibili.com/medialist/play/ml123', bangumi: 'https://www.bilibili.com/bangumi/play/ep123',
  festival: 'https://www.bilibili.com/festival/2025bnj?bvid=BV1SVkHzwEPF', popular: 'https://www.bilibili.com/v/popular/all', read: 'https://www.bilibili.com/read/cv1',
  search: 'https://search.bilibili.com/all?keyword=x', space: 'https://space.bilibili.com/2/', dynamic: 'https://t.bilibili.com/1',
  mobile: 'https://m.bilibili.com/', mobileVideo: 'https://m.bilibili.com/video/BV1SVkHzwEPF', live: 'https://live.bilibili.com/1234',
  message: 'https://message.bilibili.com/'
};
const VIDEO_KINDS = ['video', 'videoP', 'videoLang', 'list', 'medialist', 'bangumi'];
const HOMES = ['home', 'homeSpm', 'homeIndex'];

/* ---------- globals: who provides what ---------- */
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const GLOBAL = /(__BTR_[A-Z_]+__|__BILI_SIDX__)/g;
const facts = new Map();
function factsOf(file) {
  if (!facts.has(file)) {
    const s = strip(read(file));
    const provides = new Set([...s.matchAll(/(?:globalThis|root|window|self)\.(__BTR_[A-Z_]+__|__BILI_SIDX__)\s*=(?!=)/g)].map(m => m[1]));
    for (const m of s.matchAll(/defineProperty\((?:root|window|globalThis), '(__BTR_[A-Z_]+__)'/g)) provides.add(m[1]);
    const reads = new Set([...s.matchAll(GLOBAL)].map(m => m[1]).filter(g => !provides.has(g) && !/^__BTR_TEST_/.test(g)));
    facts.set(file, {provides, reads});
  }
  return facts.get(file);
}
// Read only when used, never at load, and fine to find missing or later: features that load after the reader
// (document_idle, need.js), live in another world, or do not exist on that kind of page.
// (__BTR_NET__: m. video pages have no nav-gate.js, and page-hook.js wraps fetch itself there; __BTR_FLOW_POLICY__: the
// kernel's policy, absent where range-core.js serves only the settings panel; __BTR_FRAME__: readers fall back to rAF
// where studio-core.js is not loaded.)
const LAZY = new Set(['__BTR_AI__', '__BTR_AI_FEED__', '__BTR_QUICK__', '__BTR_STUDIO__', '__BTR_WATCH__', '__BTR_SB__', '__BTR_SLATE_HOME__',
  '__BTR_SLATE_OUTLINE__', '__BTR_SLATE_WATCH_CORE__', '__BTR_ACTIVE__', '__BTR_SLATE__', '__BTR_LIFECYCLE__', '__BTR_HOME_FEED__', '__BTR_ADAPTIVE__',
  '__BTR_NET__', '__BTR_FLOW_POLICY__', '__BTR_FRAME__', '__BTR_QUICK_BODY__', '__BTR_SAVE_BILI__']);
// Per file: page-hook.js strips a language prefix with bilibili-site.js once the page's world has it (document_idle,
// the comment entry); at document_start the isolated world's copy is the one Chrome runs.
// slate-watch.js loads ai-core.js through need() only when the AI cache has answers; watch-layout.js reads its verdict
// words when the AI panel has brought it, and runs without them.
// Files that meet in either order, each looking for the other when it loads (one of them runs at document_idle):
// bridge.js and notification-view.js (__BTR_NOTIFICATION_VIEW__ / __BTR_NOTICES_READY__), page-hook.js and
// stats-panel.js (__BILI_STATS_PANEL__ / __BTR_STATS_READER__).
for (const g of ['__BTR_NOTIFICATION_VIEW__', '__BTR_NOTICES_READY__', '__BILI_STATS_PANEL__', '__BTR_STATS_READER__']) LAZY.add(g);
// ui-kit.js (document_start) asks need.js for AI 模式 only when the capsule's AI button is hovered, focused or pressed.
const LAZY_IN = {'src/quick-panel.js': ['__BTR_HOME_CORE__', '__BTR_FILTER_CORE__', '__BTR_SB_CORE__'], 'src/reader-entry.js': ['__BTR_READER__'], 'src/ui-kit.js': ['__BTR_NEED__', '__BTR_AI_MODE__'], 'src/page-hook.js': ['__BTR_BILIBILI_SITE__'], 'src/slate-watch.js': ['__BTR_AI_CORE__'], 'src/watch-layout.js': ['__BTR_AI_CORE__']};

test('every page kind runs each file at most once per world, and every listing runs', () => {
  for (const [kind, url] of Object.entries(URLS)) {
    const {files, skipped} = load(url);
    const twice = files.filter((f, i) => files.indexOf(f) !== i);
    assert.deepEqual(twice, [], `${kind}: run again in a later pass: ${twice.join(', ')}`);
    assert.deepEqual(skipped.map(r => `${r.world}:${r.file}@${r.stage}`), [], `${kind}: listed where Chrome skips it (already run in this pass)`);
  }
  // Live rooms keep their player in frames: the frame's own scripts, each once as well.
  const frame = load(URLS.live, {frame: true}).files;
  assert.equal(new Set(frame).size, frame.length);
});

test('every global a script reads at load comes from a script before it in the same world', () => {
  const problems = [];
  const check = (kind, runs) => {
    const seen = new Map();
    for (const r of runs) {
      const have = seen.get(r.world) || new Set();
      for (const g of factsOf(r.file).reads) if (!have.has(g) && !LAZY.has(g) && !(LAZY_IN[r.file] || []).includes(g)) problems.push(`${kind}: ${r.file} reads ${g} before anything provides it`);
      for (const g of factsOf(r.file).provides) have.add(g);
      seen.set(r.world, have);
    }
  };
  for (const [kind, url] of Object.entries(URLS)) {
    const runs = load(url).runs;
    // need.js gates: the AI panel on video pages, AI 换推荐 on the homepage, after every static script.
    const bundle = VIDEO_KINDS.includes(kind) && kind !== 'bangumi' ? 'ai-video' : HOMES.includes(kind) ? 'ai-feed' : '';
    for (const f of bundle ? need.bundles[bundle] : []) runs.push({world: 'ISOLATED', file: f, stage: 'need'});
    check(kind, runs);
  }
  assert.deepEqual(problems, []);
});

test('page kinds: the homepage bundle stays off video pages, the video bundle off the homepage, the kernel on players only', () => {
  const HOME_ONLY = ['src/home-enhancer.js', 'src/home-infinite.js', 'src/slate-home.js', 'src/slate-home.css', 'src/tag-source.js', 'src/adaptive-core.js'];
  const VIDEO_ONLY = ['src/slate-watch.js', 'src/slate-watch.css', 'src/studio.js', 'src/watch-layout.js', 'src/sponsorblock.js', 'src/ai-core.js',
    'src/slate-watch-core.js', 'src/slate-outline-core.js', 'src/telemetry-relay.js', 'src/page-hook.js'];
  const has = (url, f) => load(url).runs.some(r => r.file === f) || load(url).css.includes(f);
  for (const k of HOMES) {
    for (const f of HOME_ONLY) assert.ok(has(URLS[k], f), `${f} on ${k}`);
    for (const f of VIDEO_ONLY) assert.ok(!has(URLS[k], f), `${f} not on ${k}`);
  }
  // Every homepage form bilibili-site.js accepts (each known language, with and without a slash, a query or
  // index.html) gets the homepage bundle; the scripts and the manifest must agree on what a homepage is.
  const site = require('../src/bilibili-site.js');
  for (const lang of ['', 'zh-Hans', 'zh-Hant', 'en', 'ja', 'th', 'vi', 'id', 'ar', 'pt', 'es', 'tr', 'ru', 'ms']) {
    const base = 'https://www.bilibili.com' + (lang ? '/' + lang : '');
    for (const url of [...(lang ? [base, base + '?spm_id_from=x'] : []), base + '/', base + '/?spm_id_from=x', base + '/index.html']) {
      assert.ok(site.isHomePath(new URL(url).pathname), `isHomePath ${url}`);
      for (const f of HOME_ONLY) assert.ok(has(url, f), `${f} on ${url}`);
    }
  }
  for (const k of VIDEO_KINDS) {
    for (const f of HOME_ONLY) assert.ok(!has(URLS[k], f), `${f} not on ${k}`);
    for (const f of ['src/page-hook.js', 'src/telemetry-relay.js', 'src/slate-watch.js', 'src/slate-watch.css']) assert.ok(has(URLS[k], f), `${f} on ${k}`);
  }
  // The AI panel, AI 换推荐 and ai-core.js are never injected by the manifest (need.js loads them when they are wanted).
  for (const url of Object.values(URLS)) for (const f of ['src/ai-core.js', 'src/ai-panel.js', 'src/ai-client.js', 'src/ai-feed.js', 'src/sidx.js']) assert.ok(!isolated(url).includes(f), `${f} on ${url}`);
  // Comment badges where comments are, not on the homepage.
  for (const url of [URLS.home, URLS.homeSpm, URLS.homeIndex, URLS.homeLang, 'https://www.bilibili.com/zh-Hant', 'https://www.bilibili.com/en/?spm_id_from=1'])
    assert.ok(!main(url).includes('src/comment-location.js'), url);
  for (const k of ['video', 'read', 'dynamic', 'space', 'mobileVideo']) assert.ok(main(URLS[k]).includes('src/comment-location.js'), k);
  // Every surface still gets its features: the quick panel, scenes and the cleaner everywhere, the quota on players.
  for (const [kind, url] of Object.entries(URLS)) for (const f of ['src/lifecycle.js', 'src/need.js', 'src/cleaner.js', 'src/quick-panel.js', 'src/scene.js']) assert.ok(isolated(url).includes(f), `${f} on ${kind}`);
  for (const k of ['home', 'video', 'festival', 'mobile', 'live']) assert.ok(isolated(URLS[k]).includes('src/focus-guard.js'), k);
  assert.ok(load(URLS.live, {frame: true}).files.includes('ISOLATED:src/focus-guard.js'));
});

test('same-document moves stay within one page kind (content scripts are not injected again on pushState)', () => {
  // B 站's router: 分P, 合集 and rail videos on the video page, the playlist player, bangumi episodes, festival pages.
  // Home → video and video → home are document navigations (links), which inject afresh.
  const pairs = [['video', 'videoP'], [URLS.video, 'https://www.bilibili.com/video/BV1xx411c7mD/?spm_id_from=333.788'],
    [URLS.list, 'https://www.bilibili.com/list/watchlater?bvid=BV1xx411c7mD&oid=2'], [URLS.list, URLS.video],
    [URLS.bangumi, 'https://www.bilibili.com/bangumi/play/ep456'], [URLS.festival, 'https://www.bilibili.com/festival/2025bnj?bvid=BV1xx411c7mD'],
    [URLS.videoLang, 'https://www.bilibili.com/zh-Hant/video/BV1xx411c7mD/']];
  const key = u => JSON.stringify(load(URLS[u] || u).files);
  for (const [a, b] of pairs) assert.equal(key(a), key(b), `${a} → ${b}`);
});

test('场记 stylesheets cascade in order: slate.css, then the page kind\'s own sheet', () => {
  assert.deepEqual(load(URLS.home).css, ['src/slate.css', 'src/slate-home.css', 'src/slate-stream.css']);
  assert.deepEqual(load(URLS.video).css, ['src/slate.css', 'src/slate-watch.css']);
  assert.deepEqual(load(URLS.popular).css, ['src/slate.css']);
  // The video page's cores precede slate-boot.js at document_start; lifecycle precedes every feature script.
  const v = isolated(URLS.video);
  for (const f of ['src/slate-watch-core.js', 'src/slate-outline-core.js', 'src/studio-core.js', 'src/slate-core.js', 'src/ui-kit.js', 'src/bilibili-site.js'])
    assert.ok(v.indexOf(f) < v.indexOf('src/slate-boot.js'), f);
  // need.js is not in the document_start pass (the parser waits on that pass, and nothing in it asks for code): it is
  // the first file of the document_idle pass, ahead of its callers (quick-panel.js, slate-watch.js).
  for (const url of Object.values(URLS)) {
    const runs = load(url).runs.filter(r => r.world === 'ISOLATED'), at = f => runs.findIndex(r => r.file === f);
    assert.equal(runs[0].file, 'src/lifecycle.js', url);
    assert.equal(runs[at('src/need.js')].stage, 'document_idle', url);
    for (const f of ['src/quick-panel.js', 'src/slate-watch.js', 'src/slate-palette.js']) if (at(f) >= 0) assert.ok(at('src/need.js') < at(f), `${f} after need.js on ${url}`);
  }
});

test('lazily loaded bundles: web-accessible with dynamic URLs only, where they are used, and valid as modules', () => {
  const war = manifest.web_accessible_resources;
  for (const w of war) assert.equal(w.use_dynamic_url, true, 'a page cannot probe for the extension by a fixed URL');
  const where = f => war.filter(w => w.resources.includes(f)).flatMap(w => w.matches);
  // The AI bundles serve www only (video pages and the homepage); the quick panel's body every page with the panel.
  for (const f of [...need.bundles['ai-video'], ...need.bundles['ai-feed']]) assert.deepEqual(where(f), ['https://www.bilibili.com/*'], f);
  for (const f of need.bundles.save) assert.deepEqual(where(f), ['https://www.bilibili.com/*'], f);
  for (const f of [...need.bundles['quick-body'], ...need.bundles['quick-settings']]) {
    assert.deepEqual(where(f), ['https://*.bilibili.com/*']);
    assert.ok(read('src/quick-panel.js').includes("need('" + f + "')"), f + ' imported on demand');
  }
  for (const url of Object.values(URLS)) if (isolated(url).includes('src/quick-panel.js')) assert.ok(isolated(url).indexOf('src/need.js') < isolated(url).indexOf('src/quick-panel.js'), url);
  const files = new Set(Object.values(need.bundles).flat());
  const surfaces = require('../src/slate-surface.js');
  for (const f of surfaces.styles) {
    assert.ok(fs.existsSync(path.join(EXT, f)), f);
    assert.match(read(f), /data-btr-surface/);
    files.add(f);
  }
  assert.deepEqual(where('src/zones.json'), ['https://www.bilibili.com/*']);
  const zones = JSON.parse(read('src/zones.json'));
  for (let i = 1001; i <= 1031; i++) assert.equal(zones[i].length, 1);
  for (let i = 2001; i <= 2205; i++) assert.equal(zones[i].length, 2);
  files.add('src/zones.json');
  // r16: need.js's island bundles (asked for by slate-entry.js per page kind, and by Spotlight's 番茄钟 rows) load the
  // island files, and slate-hud.js fetches its sheet.
  const ISLAND = ['src/slate-island-core.js', 'src/slate-hud.js', 'src/slate-timer.js', 'src/slate-tilt.js'];
  for (const f of [...ISLAND, 'src/slate-hud.css']) files.add(f);
  assert.match(read('src/need.js'), new RegExp("'island': Object\\.freeze\\(\\[" + ISLAND.map(f => "'" + f + "'").join(', ') + "\\]\\)"), 'need.js island bundle');
  for (const b of ['island-hud', 'island-tilt', 'island-timer']) assert.ok(read('src/slate-entry.js').includes("'" + b + "'") && read('src/need.js').includes("'" + b + "'"), b + ' is asked for by slate-entry.js');
  assert.deepEqual([...new Set(war.flatMap(w => w.resources))].sort(), [...files].sort(), 'exactly the scripts, styles and zone data loaded on demand');
  for (const f of files) {
    assert.ok(fs.existsSync(path.join(EXT, f)), f);
    if (f.endsWith('.css') || f.endsWith('.json')) continue;
    // need() imports them as modules, which are strict: code only sloppy mode accepts fails here.
    assert.doesNotThrow(() => new Function('"use strict";' + read(f)), f);
  }
});

// The one place the list is pinned: a new entry is a decision, with a line in PRIVACY.zh-CN.md about it.
test('permissions: what is asked for at install, and hosts limited to B 站 and its video servers', () => {
  assert.deepEqual(manifest.permissions, ['storage', 'alarms', 'system.memory', 'scripting', 'activeTab',
    'downloads', // 保存: writing the file
    'offscreen', // 保存: the page that puts sound and picture together (ui/workshop.html)
    'contextMenus', // 保存: right click on a picture or a video
    'declarativeNetRequestWithHostAccess' // 保存: B 站's video servers want a B 站 referer (one session rule)
  ]);
  assert.deepEqual(manifest.optional_permissions, ['tabs']);
  assert.deepEqual(manifest.host_permissions, ['https://*.bilibili.com/*', 'https://*.bilivideo.com/*', 'https://*.bilivideo.cn/*', 'https://*.akamaized.net/*', 'https://*.hdslb.com/*']);
  const privacy = fs.readFileSync(path.join(EXT, 'docs/PRIVACY.zh-CN.md'), 'utf8');
  for (const p of [...manifest.permissions, ...manifest.optional_permissions]) assert.ok(privacy.includes('`' + p + '`'), `PRIVACY.zh-CN.md explains ${p}`);
});

test('need.js: bundles run in order and once; the AI panel stand-in loads the panel and opens it', async () => {
  const imported = [], loadedFiles = [];
  const ctx = {console, Promise, setTimeout, Object, Array, Map, Set, String, Error};
  ctx.globalThis = ctx; ctx.top = ctx;
  ctx.document = {};
  ctx.location = {hostname: 'www.bilibili.com', pathname: '/video/BV1SVkHzwEPF/'};
  ctx.chrome = {runtime: {getURL: f => 'chrome-extension://x/' + f}, storage: {sync: {get: async k => ({...k})}, onChanged: {addListener() {}}}};
  let opened = null;
  ctx.__BTR_LIFECYCLE__ = {afterIdle: fn => fn(), whenActive: fn => fn()};
  const code = read('src/need.js').replace(/import\(/g, '__import(');
  ctx.__import = async url => {
    const f = url.replace('chrome-extension://x/', '');
    imported.push(f);
    if (f === 'src/ai-panel.js') { assert.equal(ctx.__BTR_AI__, undefined, 'the stand-in steps aside before the real panel runs'); ctx.__BTR_AI__ = {open: t => { opened = t; return true; }}; }
    loadedFiles.push(f);
  };
  vm.runInNewContext(code, ctx);
  const stub = ctx.__BTR_AI__;
  assert.ok(stub && stub.isOpen() === false, 'a stand-in on video pages');
  assert.equal(imported.length, 0, 'AI off: nothing is loaded');
  assert.equal(stub.open('outline'), true);
  await ctx.__BTR_NEED__('ai-video');
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(imported, ['src/ai-core.js', 'src/sidx.js', 'src/feed-core.js', 'src/ai-client.js', 'src/ai-panel.js']);
  assert.equal(opened, 'outline', 'the open that asked for it is carried out');
  await ctx.__BTR_NEED__('ai-video'); await ctx.__BTR_NEED__('src/ai-client.js');
  // slate-watch.js asks for ai-core.js alone when the AI cache has answers: the file it already has is not run again.
  await ctx.__BTR_NEED__('src/ai-core.js');
  assert.equal(imported.length, 5, 'once per page');
  await assert.rejects(ctx.__BTR_NEED__('../evil.js'));
});

test('need.js: the AI gates load when the setting is on, also when it is turned on later', async () => {
  const run = async (pathname, stored) => {
    const imported = [];
    let changed = null;
    const ctx = {console, Promise, setTimeout, Object, Array, Map, Set, String, Error, document: {}};
    ctx.globalThis = ctx; ctx.top = ctx;
    ctx.location = {hostname: 'www.bilibili.com', pathname};
    ctx.chrome = {runtime: {getURL: f => f}, storage: {sync: {get: async k => ({...k, ...stored})}, onChanged: {addListener: f => { changed = f; }}}};
    ctx.__BTR_LIFECYCLE__ = {afterIdle: fn => fn(), whenActive: fn => fn()};
    ctx.__import = async f => { imported.push(f); };
    vm.runInNewContext(read('src/need.js').replace(/import\(/g, '__import('), ctx);
    await new Promise(r => setTimeout(r, 5));
    return {imported, change: async c => { changed(c, 'sync'); await new Promise(r => setTimeout(r, 5)); }, ctx};
  };
  assert.deepEqual((await run('/video/BV1SVkHzwEPF/', {aiEnabled: true})).imported, need.bundles['ai-video']);
  assert.deepEqual((await run('/', {aiEnabled: true})).imported, need.bundles['ai-feed']);
  assert.deepEqual((await run('/', {aiEnabled: true, aiFeed: false})).imported, []);
  const other = await run('/v/popular/all', {aiEnabled: true});
  assert.deepEqual(other.imported, [], 'other pages: no AI bundle');
  await other.ctx.__BTR_NEED__('src/quick-panel-body.js'); await other.ctx.__BTR_NEED__('src/quick-panel-body.js');
  assert.deepEqual(other.imported, ['src/quick-panel-body.js'], 'the quick panel body, once, when the shell asks');
  const late = await run('/video/BV1SVkHzwEPF/', {});
  assert.deepEqual(late.imported, []);
  assert.equal(late.ctx.__BTR_AI__.isOpen(), false);
  await late.change({aiEnabled: {newValue: true}});
  assert.deepEqual(late.imported, need.bundles['ai-video'], 'turned on in another tab: this page loads it');
});

test('the page\'s world: one hook chain first, the settings panel only where a player offers it', () => {
  // nav-gate.js installs __BTR_NET__ before anything wraps fetch; page-hook.js and slate-early.js register on it.
  for (const k of ['video', 'videoLang', 'list']) {
    const m = main(URLS[k]);
    assert.ok(m.indexOf('src/nav-gate.js') < m.indexOf('src/page-hook.js') && m.indexOf('src/page-hook.js') < m.indexOf('src/slate-early.js'), k);
  }
  // The in-page settings panel (高级播放设置) opens from the quick panel on player pages only (quick-panel.js
  // isPlayer: video, bangumi, list, medialist, festival, cheese, live) and from the player's gear menu; elsewhere the
  // panel and its three cores were never reachable (the corner button stays away wherever the quick panel runs).
  const STACK = ['src/range-core.js', 'src/cdn-resolver.js', 'src/diagnostics-core.js', 'src/settings-panel.js'];
  const players = [...VIDEO_KINDS, 'festival', 'mobileVideo', 'live'].map(k => URLS[k]).concat('https://www.bilibili.com/cheese/play/ep1');
  for (const url of players) for (const f of STACK) assert.ok(main(url).includes(f), `${f} on ${url}`);
  for (const k of ['home', 'homeLang', 'popular', 'read', 'search', 'space', 'dynamic', 'mobile', 'message'])
    for (const f of STACK) assert.ok(!main(URLS[k]).includes(f), `${f} not on ${k}`);
  // Comments early (B 站's own lazy comment load, released early) only where comments sit under a player on www, after
  // nav-gate.js (it reads __BTR_ACTIVE__); nav-gate.js itself, on every www page, carries none of it.
  for (const k of ['video', 'videoP', 'videoLang', 'list']) {
    const m = main(URLS[k]);
    assert.ok(m.includes('src/comments-early.js') && m.indexOf('src/nav-gate.js') < m.indexOf('src/comments-early.js'), k);
  }
  for (const k of ['home', 'homeLang', 'popular', 'read', 'bangumi', 'medialist', 'festival', 'search', 'space', 'mobileVideo', 'live'])
    assert.ok(!main(URLS[k]).includes('src/comments-early.js'), `comments-early not on ${k}`);
  assert.doesNotMatch(strip(read('src/nav-gate.js')), /bili-comments|lazyLoadDP|btr-comments-early/);
  // The hydration mark stays wherever 场记 or the kernel waits for B 站's app.
  for (const k of ['home', 'popular', 'video', 'list', 'mobile']) assert.ok(main(URLS[k]).includes('src/hydration-signal.js'), k);
});

// T1: one theme on every page. ui-kit.js resolves the theme and its first answer must be on the first frame, so it is
// in the document_start pass on every page that runs it outside live (live's frames keep it at idle). Subdomains
// (动态, search, 空间, message) used to get it at document_idle and painted light first for a dark reader.
test('ui-kit.js (the theme resolver) runs at document_start on www and on the other subdomains', () => {
  for (const k of ['home', 'video', 'popular', 'search', 'space', 'dynamic', 'message']) {
    const runs = load(URLS[k]).runs.filter(r => r.world === 'ISOLATED'), at = f => runs.findIndex(r => r.file === f);
    assert.ok(at('src/ui-kit.js') >= 0, k);
    assert.equal(runs[at('src/ui-kit.js')].stage, 'document_start', k);
    assert.ok(at('src/lifecycle.js') < at('src/ui-kit.js'), `lifecycle (onShown) before ui-kit on ${k}`);
    // Readers of __BTR_UI__ at idle still find it.
    for (const f of ['src/quick-panel.js', 'src/notification-view.js']) if (at(f) >= 0) assert.ok(at('src/ui-kit.js') < at(f), `${f} after ui-kit on ${k}`);
  }
  assert.equal(load(URLS.live).runs.find(r => r.file === 'src/ui-kit.js')?.stage, 'document_idle');
});

// Wheel volume: the player pages on www only (video, bangumi, list, medialist; with and without a language prefix), isolated world,
// top frame, document_start (it binds to the player once it exists).
test('wheel-volume.js on www player pages only, in the isolated world', () => {
  for (const k of VIDEO_KINDS) assert.ok(isolated(URLS[k]).includes('src/wheel-volume.js'), 'wheel-volume on ' + k);
  for (const k of ['home', 'popular', 'search', 'space', 'dynamic', 'live', 'message', 'festival', 'mobileVideo']) assert.ok(!isolated(URLS[k]).includes('src/wheel-volume.js'), 'no wheel-volume on ' + k);
  for (const e of manifest.content_scripts) if ((e.js || []).includes('src/wheel-volume.js')) { assert.notEqual(e.world, 'MAIN'); assert.equal(e.run_at, 'document_start'); assert.ok(!e.all_frames); }
});

// Page-world helpers: the clean share link on players (video, bangumi, list), the opener guard on every page that opens new
// tabs, never on login/payment hosts, once per page (the second listing of a file in a pass would be skipped).
test('share-clean.js on player pages and opener-guard.js on www and the other tab-opening hosts', () => {
  for (const k of [...VIDEO_KINDS, 'mobileVideo']) assert.ok(main(URLS[k]).includes('src/share-clean.js'), `share-clean on ${k}`);
  for (const k of ['home', 'popular', 'search', 'space', 'dynamic', 'live', 'message', 'festival']) assert.ok(!main(URLS[k]).includes('src/share-clean.js'), `no share-clean on ${k}`);
  for (const k of ['home', 'homeLang', 'popular', 'video', 'list', 'bangumi', 'read', 'search', 'space', 'dynamic', 'live', 'message'])
    assert.equal(main(URLS[k]).filter(f => f === 'src/opener-guard.js').length, 1, `opener-guard once on ${k}`);
  for (const url of ['https://passport.bilibili.com/login', 'https://pay.bilibili.com/', 'https://account.bilibili.com/', 'https://member.bilibili.com/', 'https://cashier.bilibili.com/', 'https://mall.bilibili.com/', URLS.mobile])
    assert.ok(!main(url).includes('src/opener-guard.js'), url);
  // Top frame only: the live player's frames get the live scripts, not this one.
  assert.ok(!load(URLS.live, {frame: true}).files.includes('MAIN:src/opener-guard.js'));
  for (const e of manifest.content_scripts) if ((e.js || []).some(f => f === 'src/opener-guard.js' || f === 'src/share-clean.js')) assert.equal(e.world, 'MAIN');
});

test('the note after an update is about this version', () => {
  const minor = manifest.version.split('.').slice(0, 2).join('.');
  assert.match(read('src/slate-entry.js'), new RegExp(`const NEWS = \\{v: '${minor.replace('.', '\\.')}', text: '`));
});
