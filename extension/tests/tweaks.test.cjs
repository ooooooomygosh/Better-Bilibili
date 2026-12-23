'use strict';
const {test} = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const tweaks = require('../src/player-tweaks-core.js'), clean = require('../src/clean-core.js'), comments = require('../src/comment-core.js');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const manifest = JSON.parse(read('manifest.json'));

test('player tweaks change nothing by default except the speed of a held →, and survive junk in storage', () => {
  assert.deepEqual(tweaks.settings({}), {autoplayMode: 'native', autoplayStopAtListEnd: false, speedRemember: false, speedSteps: false, speedHold: 3, sceneStudySpeed: 0, playerDefaultMode: 'normal'});
  assert.deepEqual(tweaks.settings(), tweaks.defaults);
  const odd = tweaks.settings({autoplayMode: '__proto__', autoplayStopAtListEnd: 1, speedRemember: 'yes', speedSteps: null, speedHold: 16, sceneStudySpeed: 'fast', playerDefaultMode: 'full'});
  assert.deepEqual(odd, tweaks.defaults);
  const set = tweaks.settings({autoplayMode: 'listOnly', autoplayStopAtListEnd: true, speedRemember: true, speedSteps: true, speedHold: '2.5', sceneStudySpeed: 1.5, playerDefaultMode: 'webfull'});
  assert.deepEqual(set, {autoplayMode: 'listOnly', autoplayStopAtListEnd: true, speedRemember: true, speedSteps: true, speedHold: 2.5, sceneStudySpeed: 1.5, playerDefaultMode: 'webfull'});
  assert.deepEqual(Object.keys(tweaks.AUTOPLAY), ['native', 'listOnly', 'off']);
  assert.deepEqual(Object.keys(tweaks.SCREEN), ['normal', 'wide', 'webfull']);
  assert.equal(tweaks.STUDY_SPEEDS[0], 0);
});
test('playback rates stay inside 0.25–4 and step on a 0.25 grid', () => {
  assert.equal(tweaks.rate(1.5), 1.5); assert.equal(tweaks.rate('2'), 2); assert.equal(tweaks.rate(16), 4); assert.equal(tweaks.rate(0.1), 0.25);
  for (const bad of [0, -1, NaN, Infinity, '', null, undefined, {}, 'x']) assert.equal(tweaks.rate(bad), 0);
  assert.equal(tweaks.step(1, 1), 1.25); assert.equal(tweaks.step(1, -1), 0.75);
  assert.equal(tweaks.step(1.1, 1), 1.25); assert.equal(tweaks.step(1.1, -1), 1);   // off-grid values snap to the next cell
  assert.equal(tweaks.step(4, 1), 4); assert.equal(tweaks.step(0.25, -1), 0.25);
  let r = 0.25; for (let i = 0; i < 40; i++) r = tweaks.step(r, 1); assert.equal(r, 4);
  for (let i = 0; i < 40; i++) r = tweaks.step(r, -1); assert.equal(r, 0.25);
  assert.equal(tweaks.label(1.25), '1.25x'); assert.equal(tweaks.label(2), '2x');
});
test('a held → always plays faster than before, and ↑ ↓ step it between 1.5 and 4', () => {
  assert.equal(tweaks.holdRate(3, 1), 3); assert.equal(tweaks.holdRate(2, 1.25), 2);
  assert.equal(tweaks.holdRate(3, 3), 4); assert.equal(tweaks.holdRate(2, 2.5), 3); assert.equal(tweaks.holdRate(3, 4), 4);
  assert.equal(tweaks.holdRate(0, 1), 2);                    // nothing usable: B 站's own 2x
  assert.equal(tweaks.holdStep(3, 1), 4); assert.equal(tweaks.holdStep(4, 1), 4);
  assert.equal(tweaks.holdStep(3, -1), 2.5); assert.equal(tweaks.holdStep(1.5, -1), 1.5);
  assert.equal(tweaks.holdStep(1.75, -1), 1.5); assert.equal(tweaks.holdStep(1.75, 1), 2);
  assert.equal(tweaks.settings({speedHold: 0}).speedHold, 0); assert.equal(tweaks.settings({speedHold: '0'}).speedHold, 0);
  for (const v of [...tweaks.HOLD_LADDER, ...tweaks.MENU_SPEEDS]) assert.equal(tweaks.rate(v), v);
});
test('only Shift+< and Shift+> step the speed', () => {
  assert.equal(tweaks.stepKey({key: '>', code: 'Period', shiftKey: true}), 1);
  assert.equal(tweaks.stepKey({key: '<', code: 'Comma', shiftKey: true}), -1);
  assert.equal(tweaks.stepKey({key: '》', code: 'Period', shiftKey: true}), 1);   // Chinese punctuation layout
  assert.equal(tweaks.stepKey({key: '.', code: 'Period', shiftKey: false}), 0);
  assert.equal(tweaks.stepKey({key: '>', code: 'Period', shiftKey: true, ctrlKey: true}), 0);
  assert.equal(tweaks.stepKey({key: '>', code: 'Period', shiftKey: true, metaKey: true}), 0);
  assert.equal(tweaks.stepKey({key: 'A', code: 'KeyA', shiftKey: true}), 0);
  assert.equal(tweaks.stepKey(null), 0);
});
test('a new video gets the study-mode speed first, then the remembered one, else nothing', () => {
  const base = tweaks.settings({});
  assert.equal(tweaks.wanted(base, 'normal', 1.5), null);
  assert.deepEqual(tweaks.wanted({...base, speedRemember: true}, 'normal', 1.5), {rate: 1.5, why: 'remember'});
  assert.equal(tweaks.wanted({...base, speedRemember: true}, 'normal', 0), null);
  assert.deepEqual(tweaks.wanted({...base, speedRemember: true, sceneStudySpeed: 2}, 'study', 1.5), {rate: 2, why: 'study'});
  assert.deepEqual(tweaks.wanted({...base, speedRemember: true, sceneStudySpeed: 2}, 'food', 1.5), {rate: 1.5, why: 'remember'});
  assert.equal(tweaks.wanted({...base, sceneStudySpeed: 0}, 'study', 1.5), null);
});
test('the end-of-video countdown is cancelled per mode; list end only matters when following B 站', () => {
  const s = o => tweaks.settings(o);
  assert.equal(tweaks.cancels(s({}), false), false); assert.equal(tweaks.cancels(s({}), true), false);
  assert.equal(tweaks.cancels(s({autoplayMode: 'listOnly'}), false), true); assert.equal(tweaks.cancels(s({autoplayMode: 'off'}), true), true);
  assert.equal(tweaks.cancels(s({autoplayStopAtListEnd: true}), false), false);
  assert.equal(tweaks.cancels(s({autoplayStopAtListEnd: true}), true), true);
});
test('player pages are video, 番剧 and list routes (language prefix already removed)', () => {
  for (const p of ['/video/BV1xx411c7mD/', '/bangumi/play/ep123', '/list/ml123', '/medialist/play/1', '/festival/2026']) assert.equal(tweaks.playerPage(p), true, p);
  for (const p of ['/', '/v/popular/all', '/opus/1', '/read/cv1', '/videos', '']) assert.equal(tweaks.playerPage(p), false, p);
  assert.equal(tweaks.listPage('/list/watchlater'), true); assert.equal(tweaks.listPage('/video/BV1xx411c7mD/'), false);
});

test('2.9.0 clean rules: opt-in, scoped to their pages, grouped for the generated settings UI', () => {
  const rule = key => clean.RULES.find(r => r.key === key);
  const video = clean.forPage('www.bilibili.com/video/BV1xx411c7mD/').map(r => r.key), home = clean.forPage('www.bilibili.com/').map(r => r.key);
  for (const key of ['cleanVideoRelated', 'cleanVideoEndWall', 'cleanVideoPopups', 'cleanVideoCharge']) {
    assert.equal(clean.defaults[key], false, key); assert.equal(rule(key).group, '视频页'); assert(video.includes(key)); assert(!home.includes(key));
  }
  for (const key of ['cleanSearchTrending', 'cleanHeaderBadges', 'cleanHeaderEntries', 'cleanDownloadEntry']) {
    assert.equal(clean.defaults[key], false, key); assert.equal(rule(key).group, '顶栏');
    for (const where of ['www.bilibili.com/', 'search.bilibili.com/all', 't.bilibili.com/', 'space.bilibili.com/2']) assert(clean.forPage(where).some(r => r.key === key), where);
  }
  for (const r of clean.RULES) { assert(r.label && r.hint, r.key); assert(!/[。.]$/.test(r.label), r.key); }
  assert(clean.groups().map(g => g.group).includes('顶栏'));
});
test('clean rules that need more than display:none stay gated by their own switch', () => {
  const css = clean.css();
  assert.match(css, /html\[data-btr-clean-search-trending\] [^\n{]*::placeholder\{color:transparent!important\}/);
  assert.match(css, /html\[data-btr-clean-video-end-wall\] \.bpx-player-ending-related\{display:none!important\}/);
  for (const line of css.split('\n')) assert(/^html\[data-btr-clean-[a-z-]+\] /.test(line), line);
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
});
test('top-bar entries are matched by their own trigger link, never by links inside a popover', () => {
  const entries = clean.RULES.find(r => r.key === 'cleanHeaderEntries').css.join('\n'), download = clean.RULES.find(r => r.key === 'cleanDownloadEntry').css.join('\n');
  for (const text of [entries, download]) {
    assert.match(text, /\.left-entry__item:has\(> a\.left-entry__item-trigger:is\(/);
    assert.match(text, /\.more-entry__item:has\(> a\.more-entry__item-trigger:is\(/);
    assert(!/:has\(a/.test(text), 'descendant :has() would also match the 首页 channel popover');
  }
  for (const host of ['game.bilibili.com', 'show.bilibili.com', 'manga.bilibili.com', 'bilibili.com/match/']) assert(entries.includes(host), host);
  assert(download.includes('app.bilibili.com') && download.includes(':not([href])'));
});
test('scene modes and the clean rules hide the same related-video selectors', () => {
  assert.deepEqual([...clean.RELATED], clean.RULES.find(r => r.key === 'cleanVideoRelated').css);
  assert.deepEqual([...clean.END_WALL], clean.RULES.find(r => r.key === 'cleanVideoEndWall').css);
  const scene = read('src/scene.js');
  assert.match(scene, /clean\?\.RELATED/); assert.match(scene, /clean\?\.END_WALL/);
  assert(scene.includes("'.recommend-list-v1'"), 'keeps its own list when clean-core is missing');
});

test('comment regions run only where there is a comment area; never in live rooms', () => {
  const yes = [['www.bilibili.com', '/video/BV1xx411c7mD/'], ['www.bilibili.com', '/bangumi/play/ep1'], ['www.bilibili.com', '/list/ml1'], ['www.bilibili.com', '/opus/123'],
    ['www.bilibili.com', '/read/cv1'], ['www.bilibili.com', '/festival/x'], ['t.bilibili.com', '/'], ['t.bilibili.com', '/123456'], ['space.bilibili.com', '/2/dynamic'], ['m.bilibili.com', '/video/BV1xx411c7mD']];
  const no = [['www.bilibili.com', '/'], ['www.bilibili.com', '/v/popular/all'], ['live.bilibili.com', '/123'], ['live.bilibili.com', '/blackboard/x'], ['search.bilibili.com', '/all'],
    ['message.bilibili.com', '/'], ['www.bilibili.com.evil.test', '/video/BV1'], ['m.bilibili.com', '/'], ['', ''], [undefined, undefined]];
  for (const [host, p] of yes) assert.equal(comments.hasComments(host, p), true, host + p);
  for (const [host, p] of no) assert.equal(comments.hasComments(host, p), false, host + p);
});
test('comment-location never watches the whole page per node and is not injected into live rooms', () => {
  const src = read('src/comment-location.js');
  assert(!/observe\(document\)/.test(src), 'the detailed observer must not be attached to the document');
  assert.match(src, /pageObserver = new MutationObserver\(scheduleScan\)/);
  assert.match(src, /routeHasComments\(\)/);
  const entry = manifest.content_scripts.find(e => e.js.includes('src/comment-location.js'));
  assert.deepEqual(entry.js, ['src/bilibili-site.js', 'src/comment-core.js', 'src/comment-location.js']);
  assert.equal(entry.world, 'MAIN'); assert.equal(entry.all_frames, undefined);
  assert.deepEqual(entry.matches, ['https://www.bilibili.com/*', 'https://m.bilibili.com/*', 'https://t.bilibili.com/*', 'https://space.bilibili.com/*']);
});
test('player-tweaks is an isolated-world script on player routes, with and without a language prefix', () => {
  const entry = manifest.content_scripts.find(e => e.js.includes('src/player-tweaks.js'));
  assert.deepEqual(entry.js.slice(-2), ['src/player-tweaks-core.js', 'src/player-tweaks.js']);
  // bilibili-site.js is already in this world from the cleaner entry at document_start; listing it again at idle would
  // make Chrome skip the MAIN comment entry's copy (a file runs once per run_at pass, in the first entry listing it).
  assert.equal(entry.world, 'ISOLATED'); assert.equal(entry.all_frames, undefined);
  for (const route of ['video', 'bangumi/play', 'list']) {
    assert(entry.matches.includes(`https://www.bilibili.com/${route}/*`), route);
    assert(entry.matches.includes(`https://www.bilibili.com/*/${route}/*`), route);
  }
  assert(entry.matches.every(m => m.startsWith('https://www.bilibili.com/')));
  // It works through B 站's own controls and the media element's rate; it never swaps or patches the element.
  const src = read('src/player-tweaks.js');
  assert(!/\.src\s*=|srcObject|attachShadow|prototype\./.test(src));
});
test('player tweaks wait for a prerendered page to be shown before they poll the player or press its buttons (C3)', () => {
  const src = read('src/player-tweaks.js');
  assert.match(src, /Promise\.all\(\[local, sync\]\)\.then\(\(\) => whenActive\(start\)\)/);
  assert.match(src, /const want = loaded && /); // media events before start() change nothing
});
