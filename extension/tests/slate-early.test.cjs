'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const early = require('../src/slate-early.js');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('slate-early: the player API answer, as B 站 sends it', () => {
  assert.equal(early.isPlayerApi('//api.bilibili.com/x/player/wbi/v2?aid=1&cid=2'), true);
  assert.equal(early.isPlayerApi('https://api.bilibili.com/x/player/v2?bvid=BV1TmsS6DEwP&cid=2'), true);
  for (const u of ['https://api.bilibili.com/x/player/wbi/playurl?cid=2', 'https://api.bilibili.com/x/player/v2x', 'https://evil.example/x/player/wbi/v2?', '', null]) {
    assert.equal(early.isPlayerApi(u), false, String(u));
  }
  // Recorded 2026-12 from BV1TmsS6DEwP (fields trimmed).
  const answer = {code: 0, data: {aid: 117637258414759, bvid: 'BV1TmsS6DEwP', cid: 43712447669, page_no: 1, view_points: [
    {type: 2, from: 90, to: 1094, content: '正片', imgUrl: 'http://i0.hdslb.com/x.jpg'},
    {type: 2, from: 0, to: 90, content: '片头', imgUrl: 'http://i0.hdslb.com/y.jpg'}]}};
  assert.deepEqual(early.viewPoints(answer), {bvid: 'BV1TmsS6DEwP', aid: '117637258414759', cid: '43712447669', page: 1,
    vp: [{from: 0, content: '片头'}, {from: 90, content: '正片'}], at: 0});
  // Where B 站 resumes the part (M42-4): last_play_time is in ms and counts only for this part's cid.
  const resume = (t, c) => early.viewPoints({code: 0, data: {...answer.data, last_play_time: t, last_play_cid: c}}).at;
  assert.equal(resume(754600, 43712447669), 755);
  assert.equal(resume(754600, 43967383688), 0, 'resumes another part');
  assert.equal(resume(0, 0), 0, 'not watched, or not logged in');
  assert.equal(resume(-1, 43712447669), 0);
  assert.equal(resume('x', 43712447669), 0);
  assert.equal(early.viewPoints({code: 0, data: {bvid: 'BV1TmsS6DEwP', cid: 1}}).page, 0, 'an answer that does not say its part');
  assert.deepEqual(early.viewPoints({code: 0, data: {bvid: 'BV1TmsS6DEwP', cid: 1, view_points: null}}).vp, [], 'no chapters is an answer too');
  assert.deepEqual(early.viewPoints({code: 0, data: {bvid: 'BV1TmsS6DEwP', cid: 1}}).vp, []);
  for (const bad of [null, {}, {code: -352, data: {}}, {code: 0}, {code: 0, data: 'x'}]) assert.equal(early.viewPoints(bad), null, JSON.stringify(bad));
});

test('slate-early: chapters are trimmed for an attribute', () => {
  const many = Array.from({length: 80}, (_, i) => ({from: 80 - i, content: `第${i}段 ` + 'x'.repeat(100)}));
  const {vp} = early.viewPoints({code: 0, data: {bvid: 'BV1TmsS6DEwP', cid: 1, view_points: [...many, {from: 'x', content: 'a'}, {from: 5, content: '  '}, {from: -3.4, content: ' 片头\n 一 '}]}});
  assert.equal(vp.length, early.MAX);
  assert.ok(vp.every(p => p.content.length <= early.TEXT && Number.isInteger(p.from) && p.from >= 0));
  assert.deepEqual(vp[0], {from: 0, content: '片头 一'}, 'sorted, clamped at zero, whitespace folded');
  assert.ok(vp.every((p, i) => !i || p.from >= vp[i - 1].from));
});

test('slate-early: which video a page shows, and which answers belong to it', () => {
  assert.deepEqual(early.videoOf('/video/BV1TmsS6DEwP/', '?p=2&spm_id_from=1'), {bvid: 'BV1TmsS6DEwP', aid: '', p: '2'});
  assert.deepEqual(early.videoOf('/zh-Hans/video/av170001', ''), {bvid: '', aid: '170001', p: '1'});
  assert.deepEqual(early.videoOf('/video/BV1TmsS6DEwP/', ''), {bvid: 'BV1TmsS6DEwP', aid: '', p: '1'}, 'no ?p=: the first part');
  assert.deepEqual(early.videoOf('/list/watchlater', '?bvid=BV1TmsS6DEwP&oid=1'), {bvid: 'BV1TmsS6DEwP', aid: '', p: ''}, 'a playlist names no part');
  const info = {bvid: 'BV1TmsS6DEwP', aid: '117637258414759', cid: '1', vp: []};
  assert.equal(early.sameVideo({bvid: 'BV1TmsS6DEwP'}, info), true);
  assert.equal(early.sameVideo({bvid: 'BV1xK4y1Z7q9'}, info), false);
  assert.equal(early.sameVideo({aid: '117637258414759'}, info), true);
  assert.equal(early.sameVideo({aid: '1'}, info), false);
  assert.equal(early.sameVideo({}, info), true, 'a playlist page that names no video yet');
  assert.equal(early.sameVideo({bvid: 'BV1TmsS6DEwP'}, null), false);
  // Parts: B 站 asks for the part it is about to show before the address changes, so the part has to match too.
  const p5 = {...info, page: 5};
  assert.equal(early.samePart({bvid: 'BV1TmsS6DEwP', p: '1'}, p5), false);
  assert.equal(early.samePart({bvid: 'BV1TmsS6DEwP', p: '5'}, p5), true);
  assert.equal(early.samePart({bvid: 'BV1TmsS6DEwP', p: ''}, p5), true, 'a page that names no part');
  assert.equal(early.samePart({bvid: 'BV1TmsS6DEwP', p: '3'}, {...info, page: 0}), true, 'an answer that names no part');
  assert.equal(early.samePart({bvid: 'BV1xK4y1Z7q9', p: '5'}, p5), false);
});

/** A page with just enough of a window for slate-early.js: <html>'s attributes, an address, fetch, XMLHttpRequest. */
function page(url, answers) {
  const attrs = new Map(), events = new EventTarget(), nav = new EventTarget();
  const html = {getAttribute: k => attrs.has(k) ? attrs.get(k) : null, hasAttribute: k => attrs.has(k), setAttribute: (k, v) => attrs.set(k, String(v)), removeAttribute: k => attrs.delete(k)};
  const opened = [];
  class XHR extends EventTarget {
    constructor() { super(); this.responseType = ''; }
    send() { setTimeout(() => { this.responseURL = 'https:' + this.url; this.responseText = JSON.stringify(answers(this.url)); this.dispatchEvent(new Event('load')); this.dispatchEvent(new Event('loadend')); }, 1); }
  }
  // B 站's own wrapper (page-hook.js) is already there: it must stay in the chain and see the arguments unchanged.
  XHR.prototype.open = function (...args) { opened.push(args.length); this.url = args[1]; };
  const fetched = [];
  const root = {
    document: {documentElement: html}, location: new URL(url), navigation: nav, URLSearchParams, URL, JSON, Response, WeakSet,
    addEventListener: (t, f) => events.addEventListener(t, f),
    fetch(input) { fetched.push(String(input)); return Promise.resolve(new Response(JSON.stringify(answers(String(input))), {status: 200})); },
    XMLHttpRequest: XHR
  };
  vm.createContext(root);
  vm.runInContext('globalThis.top = globalThis', root);
  vm.runInContext(read('src', 'slate-early.js'), root);
  const go = to => { root.location = new URL(to, root.location); nav.dispatchEvent(new Event('navigatesuccess')); };
  return {root, attrs, opened, fetched, go};
}
const settle = () => new Promise(r => setTimeout(r, 20));
const answer = (bvid, cid, vp, page = 1) => ({code: 0, data: {bvid, aid: 1, cid, page_no: page, view_points: vp}});

test('slate-early: writes the chapters B 站\'s own XMLHttpRequest brings, and lets it through unchanged', async () => {
  const p = page('https://www.bilibili.com/video/BV1TmsS6DEwP/', u => u.includes('/x/player/') ? answer('BV1TmsS6DEwP', 43712447669, [{from: 0, content: '片头'}, {from: 90, content: '正片'}]) : {code: 0});
  const x = new p.root.XMLHttpRequest();
  x.open('GET', '//api.bilibili.com/x/player/wbi/v2?aid=1&cid=43712447669');
  const y = new p.root.XMLHttpRequest();
  y.open('GET', '//api.bilibili.com/x/web-interface/view', true);
  assert.deepEqual(p.opened, [2, 3], 'open() gets exactly the arguments it was called with (a third undefined would make it synchronous)');
  x.send(); y.send();
  await settle();
  assert.equal(p.attrs.get('data-btr-sl-vp'), '[{"from":0,"content":"片头"},{"from":90,"content":"正片"}]');
  assert.equal(p.attrs.get('data-btr-sl-vp-key'), 'BV1TmsS6DEwP:43712447669');
  assert.equal(p.attrs.get('data-btr-sl-vp-at'), '0', 'no resume point in this answer');
});

test('slate-early: fetch answers too; another video\'s answer waits aside; a move clears the old chapters', async () => {
  let next = {code: 0, data: {...answer('BV1TmsS6DEwP', 1, []).data, last_play_time: 61400, last_play_cid: 1}};
  const p = page('https://www.bilibili.com/video/BV1TmsS6DEwP/', u => u.includes('/x/player/') ? next : {code: 0});
  const r = await p.root.fetch('https://api.bilibili.com/x/player/v2?bvid=BV1TmsS6DEwP&cid=1');
  assert.equal((await r.json()).code, 0, 'the page still reads its own response');
  await settle();
  assert.equal(p.attrs.get('data-btr-sl-vp'), '[]', 'known: no chapters');
  assert.equal(p.attrs.get('data-btr-sl-vp-key'), 'BV1TmsS6DEwP:1');
  assert.equal(p.attrs.get('data-btr-sl-vp-at'), '61', 'the resume point, in whole seconds, keyed like the chapters');
  // B 站 asks for the next video before the address changes: kept aside, written when the page moves to it.
  next = answer('BV1xK4y1Z7q9', 2, [{from: 0, content: '开场'}]);
  await p.root.fetch('https://api.bilibili.com/x/player/wbi/v2?aid=2&cid=2');
  await settle();
  assert.equal(p.attrs.get('data-btr-sl-vp-key'), 'BV1TmsS6DEwP:1');
  p.go('/video/BV1xK4y1Z7q9/');
  assert.equal(p.attrs.get('data-btr-sl-vp-key'), 'BV1xK4y1Z7q9:2');
  assert.equal(p.attrs.get('data-btr-sl-vp'), '[{"from":0,"content":"开场"}]');
  assert.equal(p.attrs.get('data-btr-sl-vp-at'), '0', 'this video\'s own resume point');
  // Another part of the same video: unknown until its own answer.
  p.go('/video/BV1xK4y1Z7q9/?p=3');
  assert.equal(p.attrs.has('data-btr-sl-vp'), false); assert.equal(p.attrs.has('data-btr-sl-vp-key'), false);
  assert.equal(p.attrs.has('data-btr-sl-vp-at'), false, 'the resume point goes with them');
  // A failed answer (an error code) says nothing.
  next = {code: -352, data: null};
  await p.root.fetch('https://api.bilibili.com/x/player/wbi/v2?aid=2&cid=3');
  await settle();
  assert.equal(p.attrs.has('data-btr-sl-vp'), false);
  // Only the player API is read.
  next = answer('BV1xK4y1Z7q9', 3, [{from: 1, content: 'x'}], 3);
  await p.root.fetch('https://api.bilibili.com/x/web-interface/view?bvid=BV1xK4y1Z7q9');
  await settle();
  assert.equal(p.attrs.has('data-btr-sl-vp'), false);
  assert.equal(p.attrs.has('data-btr-sl-vp-pending'), false, 'nothing on its way');
});

test('slate-early: another part of the same video, asked for before the address changes, waits for the move', async () => {
  // Recorded 2026-12 on BV1TmsS6DEwP: p1 → p5, the p5 answer comes ~0.4s before B 站 changes the address.
  const parts = {43712447669: 1, 43967383688: 2, 43720444202: 5};
  const vps = {1: [{from: 0, content: '片头'}, {from: 90, content: '正片'}], 2: [{from: 0, content: 'a'}, {from: 9, content: 'b'}, {from: 99, content: 'c'}], 5: [{from: 0, content: '片头'}, {from: 60, content: '正片'}]};
  const p = page('https://www.bilibili.com/video/BV1TmsS6DEwP/', u => {
    const cid = /cid=(\d+)/.exec(u)[1];
    return answer('BV1TmsS6DEwP', Number(cid), vps[parts[cid]], parts[cid]);
  });
  const ask = cid => { const x = new p.root.XMLHttpRequest(); x.open('GET', `//api.bilibili.com/x/player/wbi/v2?aid=1&cid=${cid}`); x.send(); return x; };
  ask(43712447669);
  assert.equal(p.attrs.get('data-btr-sl-vp-pending'), '', 'a request on its way is marked');
  await settle();
  assert.equal(p.attrs.has('data-btr-sl-vp-pending'), false, 'and unmarked when it ends');
  assert.equal(p.attrs.get('data-btr-sl-vp-key'), 'BV1TmsS6DEwP:43712447669');
  // p5 is asked for while the address still shows p1: p1's chapters stay.
  ask(43720444202);
  await settle();
  assert.equal(p.attrs.get('data-btr-sl-vp-key'), 'BV1TmsS6DEwP:43712447669', 'the part on screen keeps its chapters');
  assert.equal(p.attrs.get('data-btr-sl-vp'), JSON.stringify(vps[1]));
  // The address changes: p5's answer, heard earlier, is written at once.
  p.go('/video/BV1TmsS6DEwP/?p=5');
  assert.equal(p.attrs.get('data-btr-sl-vp-key'), 'BV1TmsS6DEwP:43720444202');
  assert.equal(p.attrs.get('data-btr-sl-vp'), JSON.stringify(vps[5]));
  // Back to p1: its answer is still known.
  p.go('/video/BV1TmsS6DEwP/?p=1');
  assert.equal(p.attrs.get('data-btr-sl-vp-key'), 'BV1TmsS6DEwP:43712447669');
  // A part with no answer yet: nothing is known, until it comes (after the move this time).
  p.go('/video/BV1TmsS6DEwP/?p=2');
  assert.equal(p.attrs.has('data-btr-sl-vp'), false); assert.equal(p.attrs.has('data-btr-sl-vp-key'), false);
  ask(43967383688);
  await settle();
  assert.equal(p.attrs.get('data-btr-sl-vp-key'), 'BV1TmsS6DEwP:43967383688');
  assert.equal(p.attrs.get('data-btr-sl-vp'), JSON.stringify(vps[2]));
});

test('slate-early: on nav-gate\'s hook chain (C9) it registers a hook and wraps nothing itself', async () => {
  const attrs = new Map(), nav = new EventTarget();
  const html = {getAttribute: k => attrs.has(k) ? attrs.get(k) : null, hasAttribute: k => attrs.has(k), setAttribute: (k, v) => attrs.set(k, String(v)), removeAttribute: k => attrs.delete(k)};
  class XHR extends EventTarget { constructor() { super(); this.responseType = ''; } }
  const open = XHR.prototype.open = function () {}, fetch = () => Promise.resolve(null);
  const hooks = [];
  const root = {
    document: {documentElement: html}, location: new URL('https://www.bilibili.com/video/BV1TmsS6DEwP/'), navigation: nav, URLSearchParams, URL, JSON, Response, WeakSet,
    addEventListener() {}, setTimeout, fetch, XMLHttpRequest: XHR,
    __BTR_NET__: {version: 1, use: h => { hooks.push(h); return () => {}; }}
  };
  vm.createContext(root);
  vm.runInContext('globalThis.top = globalThis', root);
  vm.runInContext(read('src', 'slate-early.js'), root);
  assert.equal(root.fetch, fetch, 'fetch is not wrapped again'); assert.equal(XHR.prototype.open, open, 'nor XMLHttpRequest.open');
  assert.equal(hooks.length, 1); const h = hooks[0];
  assert.equal(h.name, 'slate-early');
  const req = (kind, url, extra = {}) => ({kind, url, method: 'GET', state: {}, ...extra});
  assert.equal(h.match(req('xhr', 'https://api.bilibili.com/x/player/wbi/v2?aid=1&cid=4')), true);
  assert.equal(h.match(req('fetch', 'https://api.bilibili.com/x/web-interface/view?bvid=x')), false, 'only the player API');
  assert.equal(h.match(req('beacon', 'https://api.bilibili.com/x/player/wbi/v2?aid=1')), false);
  // XMLHttpRequest: marked pending from send() until it ends; the answer read on load.
  const x = new XHR(), r = req('xhr', 'https://api.bilibili.com/x/player/wbi/v2?aid=1&cid=4', {xhr: x});
  assert.equal(h.before(r), undefined, 'never holds a request');
  assert.equal(attrs.get('data-btr-sl-vp-pending'), '');
  x.responseText = JSON.stringify(answer('BV1TmsS6DEwP', 4, [{from: 0, content: '片头'}, {from: 60, content: '正片'}]));
  h.after(r, x); x.dispatchEvent(new Event('loadend'));
  assert.equal(attrs.has('data-btr-sl-vp-pending'), false);
  assert.equal(attrs.get('data-btr-sl-vp-key'), 'BV1TmsS6DEwP:4');
  // fetch: read from a clone, the page's own response untouched.
  const f = req('fetch', 'https://api.bilibili.com/x/player/v2?bvid=BV1TmsS6DEwP&cid=5');
  h.before(f);
  const res = new Response(JSON.stringify(answer('BV1TmsS6DEwP', 5, [])), {status: 200});
  h.after(f, res);
  assert.equal((await res.json()).code, 0, 'the page still reads its own response');
  await settle();
  assert.equal(attrs.get('data-btr-sl-vp-key'), 'BV1TmsS6DEwP:5');
  assert.equal(attrs.has('data-btr-sl-vp-pending'), false);
});

test('slate-early: reads only, in the page\'s own world after the playback kernel, on video and playlist pages', () => {
  const src = read('src', 'slate-early.js').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.doesNotMatch(src, /new XMLHttpRequest|sendBeacon|\.send\(/, 'no request of its own');
  assert.equal((src.match(/prevFetch\.apply\(/g) || []).length, 1, 'every fetch goes through once, as it came (the fallback wrapper)');
  assert.ok(src.indexOf('net.use(hook)') > 0 && src.indexOf('net.use(hook)') < src.indexOf('const prevFetch'), 'the chain first; its own wrapper only without it');
  assert.equal((src.match(/\.json\(\)/g) || []).length, (src.match(/\.clone\(\)\.json\(\)/g) || []).length, 'the body is read from a clone');
  const m = JSON.parse(read('manifest.json'));
  const i = m.content_scripts.findIndex(c => c.js.includes('src/slate-early.js'));
  const e = m.content_scripts[i], kernel = m.content_scripts.findIndex(c => c.js.includes('src/page-hook.js'));
  assert.equal(e.world, 'MAIN'); assert.equal(e.run_at, 'document_start');
  assert.ok(i > kernel, 'after page-hook.js, so its wrappers stay underneath');
  assert.deepEqual(e.matches, ['https://www.bilibili.com/video/*', 'https://www.bilibili.com/*/video/*', 'https://www.bilibili.com/list/*', 'https://www.bilibili.com/*/list/*']);
});
