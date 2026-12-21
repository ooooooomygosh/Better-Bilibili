'use strict';
const {test} = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
const root = path.join(__dirname, '..'); const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const sb = require('../src/sb-core.js');
const S = sb.settings({});
const resp = [{videoID: 'BV1xx411c7mD', segments: [
  {cid: '11', category: 'sponsor', actionType: 'skip', segment: [30, 45], UUID: 'a'},
  {cid: '11', category: 'sponsor', actionType: 'skip', segment: [45, 50], UUID: 'a2'},
  {cid: '11', category: 'intro', actionType: 'skip', segment: [0, 5], UUID: 'b'},
  {cid: '11', category: 'filler', actionType: 'skip', segment: [60, 70], UUID: 'c'},
  {cid: '22', category: 'sponsor', actionType: 'skip', segment: [10, 20], UUID: 'd'},
  {cid: '11', category: 'poi_highlight', actionType: 'poi', segment: [90, 90], UUID: 'e'}]},
  {videoID: 'BV1other00000', segments: [{cid: '11', category: 'sponsor', actionType: 'skip', segment: [1, 2], UUID: 'z'}]}];

test('hash prefix is 4 hex chars of sha256(BV) (k-anonymity like BilibiliSponsorBlock)', async () => {
  assert.equal(await sb.hashPrefix('abc'), 'ba78'); assert.match(await sb.hashPrefix('BV1xx411c7mD'), /^[0-9a-f]{4}$/);
});
test('defaults follow upstream: sponsor auto, selfpromo manual, filler off', () => {
  assert.equal(S.sbEnabled, true); assert.equal(S.sbCat_sponsor, 'auto'); assert.equal(S.sbCat_selfpromo, 'manual'); assert.equal(S.sbCat_filler, 'off');
  assert.equal(sb.settings({sbCat_sponsor: 'bogus', sbToastSeconds: -3}).sbCat_sponsor, 'auto'); assert.equal(sb.settings({sbToastSeconds: -3}).sbToastSeconds, 4);
});
test('pickSegments keeps only this video, this cid, enabled categories, sorted', () => {
  const g = sb.pickSegments(resp, 'BV1xx411c7mD', 11, S);
  assert.deepEqual(g.map(x => x.UUID), ['b', 'a', 'a2', 'e']);
  assert.equal(g[1].option, 'auto'); assert.equal(g[0].option, 'manual');
  assert.equal(sb.pickSegments(resp, 'BV1xx411c7mD', 11, sb.settings({sbCat_intro: 'off'})).length, 3);
  assert.equal(sb.pickSegments(resp, 'BV1nothing0000', 11, S).length, 0);
  assert.equal(sb.pickSegments(resp, 'BV1xx411c7mD', 11, sb.settings({sbMinDuration: 6})).map(x => x.UUID).join(), 'a,e');
});
test('decide: auto inside segment, manual prompts, done never re-skips (undo)', () => {
  const g = sb.pickSegments(resp, 'BV1xx411c7mD', 11, S), done = new Set();
  assert.equal(sb.decide(g, 31, done).type, 'skip'); assert.equal(sb.decide(g, 2, done).type, 'prompt'); assert.equal(sb.decide(g, 55, done).type, null);
  assert.equal(sb.decide(g, 44.5, done).type, 'skip', 'skips until 0.3 s before the end');
  done.add('a'); assert.equal(sb.decide(g, 31, done).type, null, 'undone segment is not skipped again');
});
test('skipTarget chains adjacent auto segments', () => {
  const g = sb.pickSegments(resp, 'BV1xx411c7mD', 11, S); assert.equal(sb.skipTarget(g, g[1], new Set()), 50);
});
test('parse BV / page; submission body', () => {
  assert.equal(sb.parseBvid('https://www.bilibili.com/video/BV1xx411c7mD/?p=2'), 'BV1xx411c7mD'); assert.equal(sb.parsePage('https://www.bilibili.com/video/BV1xx411c7mD/?p=2'), 2);
  assert.equal(sb.parseBvid('https://www.bilibili.com/'), null);
  const b = sb.submission({bvid: 'BV1xx411c7mD', cid: 11, userID: 'u', duration: 100, start: 1, end: 9, category: 'sponsor', version: '2.5.0'});
  assert.deepEqual(b.segments, [{segment: [1, 9], category: 'sponsor', actionType: 'skip'}]); assert.equal(b.cid, '11');
  assert.match(sb.newUserId(), /^[0-9a-f]{36}$/);
});
test('manifest: no new permissions, scripts wired', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.permissions, ['storage','alarms','system.memory','scripting','activeTab']); assert(!m.host_permissions);
  const e = m.content_scripts.find(x => x.js.includes('src/sponsorblock.js'));
  assert.equal(e.world || 'ISOLATED', 'ISOLATED');
  // The manifest groups scripts per page kind (each file once per world): what sponsorblock.js needs is loaded before
  // it in the isolated world of the video page, in this entry or an earlier one.
  const rank = {document_start: 0, document_end: 1, document_idle: 2};
  const hits = u => new RegExp(`^${u.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test('https://www.bilibili.com/video/BV1xx411c7mD/');
  const video = m.content_scripts.filter(x => (x.world || 'ISOLATED') === 'ISOLATED' && x.matches.some(hits) && !(x.exclude_matches || []).some(hits))
    .map((x, i) => ({x, i})).sort((a, b) => (rank[a.x.run_at || 'document_idle'] - rank[b.x.run_at || 'document_idle']) || a.i - b.i).flatMap(({x}) => x.js);
  for (const dep of ['src/ui-kit.js', 'src/sb-core.js', 'src/sb-sources.js']) {
    assert.ok(video.includes(dep) && video.indexOf(dep) < video.indexOf('src/sponsorblock.js'), `${dep} before sponsorblock.js`);
  }
  const q = m.content_scripts.find(x => x.js.includes('src/quick-panel.js')); assert(q.js.indexOf('src/sb-core.js') < q.js.indexOf('src/quick-panel.js'));
});
test('popup one-click switch, welcome asks, options lists every category', () => {
  const ph = read('ui/popup.html'), pj = read('ui/popup.js');
  assert.match(ph, /<span class="switch"><input id="sbEnabled" type="checkbox" role="switch"/); assert.match(pj, /sbEnabled/); assert(!/reload/.test(pj.split('空降助手')[1].split('\n')[2]));
  const wh = read('ui/welcome.html'), wj = read('ui/welcome.js'); assert.match(wh, /id="sbChoice"/); assert.match(wh, /data-sb="1"/); assert.match(wh, /data-sb="0"/); assert.match(wj, /sbChosen: true/);
  assert.match(read('ui/options.html'), /id="sponsor"/); assert.match(read('ui/options.js'), /sbCore\.CATEGORIES/);
});
test('UI uses BiliThrottle tokens only; no SponsorBlock stylesheet or assets', () => {
  const js = read('src/sponsorblock.js'), code = js.slice(js.indexOf('*/') + 2);
  assert.match(js, /ui\.scoped\('\.root'\)/); assert.match(js, /ui\.onTheme/);
  assert(!/sponsorBlock|sbNotice|skipButton|PlayerUpload|\.css['"]/i.test(code));
  for (const m of code.match(/#[0-9a-f]{3,6}\b/gi) || []) assert.fail(`hard-coded colour ${m} in sponsorblock.js`);
});
test('license: GPL-3.0 with third-party notices and file headers', () => {
  assert.match(read('LICENSE'), /GNU GENERAL PUBLIC LICENSE\s+Version 3/);
  const n = read('THIRD_PARTY_NOTICES.md'); assert.match(n, /hanydd\/BilibiliSponsorBlock/); assert.match(n, /ajayyy\/SponsorBlock/); assert.match(n, /MIT License/);
  for (const f of ['src/sb-core.js', 'src/sponsorblock.js']) { const h = read(f).slice(0, 1200); assert.match(h, /BilibiliSponsorBlock/); assert.match(h, /SponsorBlock/); assert.match(h, /General Public License v3/); }
});
test('servers: the retired bsbsb.top is gone; lookups fail over, a submission is sent once', async () => {
  assert(!sb.DEFAULT_SERVERS.some(x => /bsbsb\.top/.test(x))); assert.equal(sb.SERVERS, sb.DEFAULT_SERVERS);
  for (const x of sb.DEFAULT_SERVERS) assert.equal(sb.normalizeServer(x), x, 'built-in servers are https origins');
  const servers = ['https://a.example', 'https://b.example'];
  const calls = [], ok = {status: 200};
  const net = async u => { calls.push(u); if (u.startsWith('https://a.example')) throw new TypeError('Failed to fetch'); return ok; };
  assert.equal(await sb.request('/api/skipSegments/abcd', {}, {fetchImpl: net, servers}), ok);
  assert.deepEqual(calls, ['https://a.example/api/skipSegments/abcd', 'https://b.example/api/skipSegments/abcd']);
  const opts = []; await sb.request('/x', {}, {fetchImpl: async (u, i) => { opts.push(i); return ok; }, servers}); assert.equal(opts[0].credentials, 'omit');
  let n = 0; const r5 = await sb.request('/x', {}, {fetchImpl: async () => ({status: ++n === 1 ? 502 : 200}), servers}); assert.equal(r5.status, 200);
  n = 0; const p = await sb.request('/x', {method: 'POST'}, {fetchImpl: async () => { n++; return {status: 503}; }, servers}); assert.equal(p.status, 503); assert.equal(n, 1);
  await assert.rejects(sb.request('/x', {}, {fetchImpl: async () => { throw new TypeError('offline'); }, servers}), /offline/);
  n = 0; assert.equal(await sb.request('/x', {}, {fetchImpl: async () => { n++; return ok; }, servers: []}), null); assert.equal(n, 0, 'an empty list sends nothing');
});
test('navigation cancels the lookup and a failed submission is sent only once', async () => {
  const controller = new AbortController(), servers = ['https://a.example', 'https://b.example'];
  let attempts = 0;
  await assert.rejects(sb.request('/x', {signal: controller.signal}, {servers, fetchImpl: async (_url, {signal}) => {
    attempts++;
    controller.abort();
    signal.throwIfAborted();
  }}), {name:'AbortError'});
  assert.equal(attempts, 1);
  attempts = 0;
  await assert.rejects(sb.request('/x', {method:'POST'}, {servers, fetchImpl: async () => {
    attempts++;
    throw new TypeError('connection dropped after submit');
  }}), /connection dropped/);
  assert.equal(attempts, 1);
});
test('options page builds the category selects at top level (not inside an error handler)', () => {
  const js = read('ui/options.js'), i = js.indexOf("const box=$('sbCats')");
  assert(i > 0); assert(!/await\s*\/\*/.test(js));
  assert(js.lastIndexOf('catch', i) < js.lastIndexOf('})();', i), 'sbCats builder must not be nested in a catch block');
});
test('skip prompt: 按 Enter 跳过 on a line of its own, no separator left at a line end, the colour dot on the title line', () => {
  const js = read('src/sponsorblock.js');
  assert.match(js, /const hint = \{key: '按 Enter 跳过'\};/);
  assert.match(js, /\[range\(seg\), origin\(seg\), hint\]/);
  assert.match(js, /parts\.forEach\(\(part, i\) => \{ const last = i === parts\.length - 1; small\.append\(h\('span', 'k', last \? part : `\$\{part\}\\u00a0·`\)\); if \(!last\) small\.append\(' '\); \}\);/);
  assert.match(js, /if \(hint && !slate\) small\.append\(h\('span', 'k key', hint\.key\)\);/);
  // 场记: one player toast look (T4-dark), the key as a keycap on 跳过 (not 跳过 said twice), one slot (claimToast).
  assert.match(js, /\{label: '跳过', kind: 'skip', primary: true, key: 'Enter', fn: \(\) => skip\(seg\)\}/);
  assert.match(js, /\.root\.slate \.toast\{[^}]*background:var\(--btr-g4-dark-tint\);[^}]*backdrop-filter:var\(--btr-g4-dark-filter\);[^}]*color:var\(--btr-g-ink-on-dark\)/);
  assert.match(js, /\.root\.slate \.toast button\.primary\{[^}]*background:rgba\(255,255,255,\.16\);color:var\(--btr-g-ink-on-dark\)\}/);
  // Only the toast is dark glass: the marking card is paper glass, so its buttons (保存 included) and its category
  // dots keep the kit's paper look; white-on-white would leave 保存 unreadable in light mode.
  assert.doesNotMatch(js, /\.root\.slate (button|\.dot|\.x|\.msg)\b/);
  assert.match(js, /\.root\.slate \.toast \.x\{background:transparent;/, 'the close button stays bare over the toast button rule');
  assert.match(js, /releaseSlot = ui\.claimToast\?\.\('btr-sb'/);
  // Segment marks on 场记: one ink (white), hatched when asked first, a tick when only shown, a pink dot for a highlight.
  assert.match(js, /g\.option === 'manual' \? `width:\$\{w\}%;border-radius:1px;background:repeating-linear-gradient\(135deg,/);
  assert.match(js, /\.msg small \.k\.key\{display:block\}/);
  assert.match(js, /\.msg b\{font-weight:600;text-spacing-trim:trim-start\}/, 'a title opening with 「 starts on the line under it');
  assert.match(js, /\.msg small \.k\{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:top\}/);
  assert.match(js, /\.toast>\.msg\{display:grid;grid-template-columns:10px minmax\(0,1fr\);column-gap:10px;align-items:center\}/);
  assert.match(js, /m\.append\(dot, h\('b', null, title\)\);/);
});

test('a prerendered video page sends no lookup before it is shown (C3)', () => {
  const js = read('src/sponsorblock.js');
  const g = js.slice(js.indexOf('async function gather()'), js.indexOf('function load(id, p)'));
  // The gate comes before the first request of a visit (pagelist, the community servers, chapters).
  const gate = g.indexOf('lifecycle?.prerendering'), first = Math.min(g.indexOf('fromServer('), g.indexOf('getPages('));
  assert.ok(gate > 0 && gate < first, 'prerendering checked before any request');
  assert.match(g, /lifecycle\.whenActive\(\(\) => \{ if \(token === visit\) gather\(\); \}\)/);
});

test('C10: what the page found goes on <html> only when it changed (every source answer rebuilds the list)', () => {
  const js = read('src/sponsorblock.js');
  assert.doesNotMatch(js, /documentElement\.dataset\.btrSb|data\.btrSb\w+ =/, 'every <html> write goes through rootMark()');
  assert.equal(js.match(/function rootMark\b/g).length, 1, 'one declaration: a second one of the same name would win by hoisting');
  const m = js.slice(js.indexOf('function rootMark(key, value)'), js.indexOf('function rebuild()'));
  const mark = new Function('document', `${m}; return rootMark;`);
  const sets = [], data = new Proxy({}, {set(o, k, v) { sets.push(k); o[k] = v; return true; }});
  const write = mark({documentElement: {dataset: data}});
  write('btrSbSegments', '0'); write('btrSbSegments', '0'); write('btrSbSegments', '2'); write('btrSbChapters', null);
  assert.deepEqual(sets, ['btrSbSegments', 'btrSbSegments']);
  assert.equal(data.btrSbSegments, '2');
});

test('the danmaku list is asked for once per part per tab session, and only for a video the community has not marked', () => {
  const js = read('src/sponsorblock.js');
  const m = js.slice(js.indexOf("const DM_KEY = 'btr-sb-dm'"), js.indexOf('async function fromDanmaku('));
  const store = new Map();
  const sessionStorage = {getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v))};
  const {sessionPointers, keepPointers} = new Function('sessionStorage', `${m}; return {sessionPointers, keepPointers};`)(sessionStorage);
  assert.equal(sessionPointers(42), null);
  const found = Object.assign([{t: 3, target: 90, user: 'a'}], {total: 812});
  keepPointers(42, found);
  const back = sessionPointers(42);
  assert.deepEqual([...back], [{t: 3, target: 90, user: 'a'}]);
  assert.equal(back.total, 812, 'the count comes back with the pointers');
  // At most DM_MAX parts, the oldest going first (prefixed keys keep insertion order, numeric ones would sort).
  for (let cid = 1000; cid < 1030; cid++) keepPointers(cid, Object.assign([], {total: 1}));
  assert.equal(sessionPointers(42), null);
  assert.ok(sessionPointers(1029) && sessionPointers(1006) && !sessionPointers(1005));
  // fromDanmaku reads the session copy before asking B 站, and keeps what it fetched.
  const f = js.slice(js.indexOf('async function fromDanmaku('), js.indexOf('async function fromAi('));
  assert.match(f, /danmakuCache\.get\(partCid\) \|\| sessionPointers\(partCid\)/);
  assert.match(f, /keepPointers\(partCid, found\);/);
  // gather: danmaku only after the server and chapters have answered, and not when the server marked this video.
  const g = js.slice(js.indexOf('async function gather()'), js.indexOf('function load(id, p)'));
  assert.match(g, /Promise\.allSettled\(\[server, chapters\]\)\.then\(\(\) => \{\n\s+if \(!current\(token, signal\)\) return;\n\s+if \(!segs\.some\(g => g\.source === 'server' && g\.actionType !== 'poi'\)\) fromDanmaku\(cid, signal, token\);/);
});

test('the danmaku list waits until the part has been watched a few seconds, and is spaced across tabs (no 412 runs)', async () => {
  const js = read('src/sponsorblock.js');
  const m = js.slice(js.indexOf('const WATCH_S = '), js.indexOf('async function fromDanmaku('));
  assert.match(m, /const WATCH_S = 5, DM_GAP = 30e3, DM_AT = 'sbDanmakuAt';/);
  const listeners = new Set();
  const document = {addEventListener: (t, fn, cap) => { assert.equal(t, 'timeupdate'); assert.equal(cap, true); listeners.add(fn); },
    removeEventListener: (t, fn) => listeners.delete(fn)};
  let ranges = [];
  const video = {get played() { return {length: ranges.length, start: i => ranges[i][0], end: i => ranges[i][1]}; }};
  const store = {}, sets = [];
  const chrome = {storage: {local: {get: async k => ({[k]: store[k]}), set: async v => { sets.push(v); Object.assign(store, v); }}}};
  let resting = false;
  const {watched, spaced} = new Function('document', 'findVideo', 'chrome', 'resting', `${m}; return {watched, spaced};`)(
    document, () => video, chrome, () => resting);
  const tick = () => [...listeners].forEach(fn => fn());
  // Seeks do not count: only the ranges actually played (1.5 s + 3 s are not enough, + 1 s is).
  const ac = new AbortController();
  let done = null;
  watched(ac.signal).then(v => { done = v; });
  ranges = [[0, 1.5], [20, 23]]; tick(); await null;
  assert.equal(done, null);
  ranges = [[0, 1.5], [20, 24]]; tick(); await null; await null;
  assert.equal(done, true);
  assert.equal(listeners.size, 0, 'the listener goes once answered');
  // Leaving the part (abort) answers false and drops the listener.
  const left = new AbortController(); ranges = [];
  const p = watched(left.signal); left.abort();
  assert.equal(await p, false); assert.equal(listeners.size, 0);
  // Spacing: the first list goes at once and stamps the time; a second within DM_GAP waits (aborted here).
  assert.equal(await spaced(new AbortController().signal), true);
  assert.equal(typeof sets[0].sbDanmakuAt, 'number');
  const soon = new AbortController();
  const q = spaced(soon.signal); setTimeout(() => soon.abort(), 20);
  assert.equal(await q, false);
  // A rest set meanwhile (another tab met the limiter) stops it too.
  store.sbDanmakuAt = 0; resting = true;
  assert.equal(await spaced(new AbortController().signal), false);
  // fromDanmaku: a part already known asks nothing and waits for nothing; a new one waits for both gates first.
  const f = js.slice(js.indexOf('async function fromDanmaku('), js.indexOf('async function fromAi('));
  assert.match(f, /if \(!found\) \{\n\s+if \(resting\('danmaku'\) \|\| gaveUp\.has\(`danmaku:\$\{partCid\}`\)\) return;\n\s+if \(!await watched\(signal\) \|\| !await spaced\(signal\)\) return;\n\s+const all = await src\.fetchDanmaku/);
});

test('in the scroll mini player the prompt is its action alone (DS-W-1)', () => {
  const js = read('src/sponsorblock.js');
  assert.match(js, /:host-context\(\.bpx-player-container\[data-screen=mini\]\) \.root\{right:8px;bottom:8px\}/);
  assert.match(js, /:host-context\(\.bpx-player-container\[data-screen=mini\]\) \.toast>:is\(\.msg,\.x\)\{display:none\}/);
});

test('the prompt stands above a B 站 vote or link card shown under it, and settles back when it goes (R2-4)', () => {
  const js = read('src/sponsorblock.js');
  const m = js.slice(js.indexOf("const CMD_SHOWN = '"), js.indexOf('function watchCards()'));
  const rect = (left, top, width, height) => ({left, top, width, height, right: left + width, bottom: top + height});
  const props = new Map();
  const rootEl = {style: {getPropertyValue: k => props.get(k) || '', setProperty: (k, v) => props.set(k, v), removeProperty: k => props.delete(k)}};
  let cards = [], mini = false;
  const area = {getBoundingClientRect: () => rect(0, 0, 1296, 729), closest: () => (mini ? {} : null), querySelectorAll: () => cards};
  const host = {parentElement: area};
  const toastEl = {getBoundingClientRect: () => rect(900, 609, 380, 48)};
  const place = new Function('rootEl', 'host', 'toastEl', `${m}; return placeToast;`)(rootEl, host, toastEl);
  place();
  assert.equal(props.get('--lift'), undefined, 'no card: the usual place');
  // The vote card measured on the real page (BV1TmsS6DEwP, 1296×729 picture): 1080,520 177×100.
  cards = [{getBoundingClientRect: () => rect(1080, 520, 177, 100)}];
  place();
  assert.equal(props.get('--lift'), '145px', 'the prompt bottom 8px above the card top (657 - 520 + 8)');
  // A card elsewhere in the picture leaves the prompt where it is; so does one in the mini player.
  cards = [{getBoundingClientRect: () => rect(40, 300, 177, 100)}];
  place();
  assert.equal(props.get('--lift'), undefined);
  cards = [{getBoundingClientRect: () => rect(1080, 520, 177, 100)}]; mini = true;
  place();
  assert.equal(props.get('--lift'), undefined);
  // CSS: the lift moves .root as a whole; the watch is on only while the prompt is up.
  assert.match(js, /\.root\{position:absolute;right:16px;bottom:72px;[^}]*transform:translateY\(calc\(-1 \* var\(--lift, 0px\)\)\)/);
  assert.match(js, /function hideToast\(\) \{\n\s+cmdWatch\?\.disconnect\(\); cmdWatch = null;/);
  assert.match(js, /styleToast\(\);\n\s+watchCards\(\);/);
});
