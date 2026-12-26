'use strict';
// 保存: names, jobs, B 站's qualities, subtitles and danmaku, and the worker that hands jobs out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
const core = require('../src/save-core.js');

test('a file name every system accepts, still readable', () => {
  assert.equal(core.fileName('a/b\\c:d*e?"f"<g>|h'), 'a／b＼c：d＊e？”f”〈g〉｜h');
  assert.equal(core.fileName('  ..隐藏文件. '), '隐藏文件');
  assert.equal(core.fileName('con'), 'con_');
  assert.equal(core.fileName('\u202egnp.exe'), 'gnp.exe', 'no direction marks that turn a name round');
  assert.equal(core.fileName('  '), '视频');
  assert.equal([...core.fileName('😀'.repeat(300))].length, 120, 'cut between characters, not inside one');
  assert.equal(core.pathOf({name: '../../x', kind: 'mp4'}, core.defaults), '／.. ／x.mp4'.replace(' ', ''));
  assert.equal(core.pathOf({name: 'x', kind: 'file', ext: 'jpg'}, {saveFolder: true}), '哔哩节流阀/x.jpg');
});

test('a job is rebuilt from known fields, or refused', () => {
  const ok = core.cleanJob({kind: 'mp4', src: {type: 'dash', video: {urls: ['https://a/v', 'javascript:1'], init: '0-99', index: '100-50'}, extra: 1}, name: 'x', range: {start: 2, end: 9}, evil: 1, site: 'bili'});
  assert.deepEqual(ok.src.video.urls, ['https://a/v']);
  assert.equal(ok.src.video.init, '0-99'); assert.equal(ok.src.video.index, '', 'a range that ends before it starts');
  assert.deepEqual(ok.range, {start: 2, end: 9}); assert.ok(!('evil' in ok) && !('extra' in ok.src));
  assert.equal(core.cleanJob({kind: 'file', src: {type: 'url', url: 'file:///etc/passwd'}, name: 'x'}), null);
  assert.equal(core.cleanJob({kind: 'exe', src: {type: 'url', url: 'https://a/b'}}), null);
  assert.equal(core.cleanJob({kind: 'mp4', src: {type: 'text', text: 'x'}}), null);
  assert.equal(core.cleanJob({kind: 'file', src: {type: 'url', url: 'https://a/b'}, ext: '../sh', name: 'x'}).ext, 'bin');
  assert.deepEqual(core.cleanJob({kind: 'gif', src: {type: 'url', url: 'https://a/b'}, gif: {width: 9999, fps: 99, caption: 'x'.repeat(200)}}).gif, {width: 1280, fps: 30, caption: 'x'.repeat(80)});
});

test('times and sizes', () => {
  for (const [text, s] of [['95', 95], ['2:03.5', 123.5], ['1:02:03', 3723], ['1：30', 90]]) assert.equal(core.parseClock(text), s);
  assert.ok(Number.isNaN(core.parseClock('a')));
  assert.equal(core.clock(3723.9), '1:02:03'); assert.equal(core.clock(65), '1:05');
  assert.equal(core.sizeText(0), ''); assert.equal(core.sizeText(999), '1 KB'); assert.equal(core.sizeText(2.5e6), '2.5 MB'); assert.equal(core.sizeText(45.4e6), '45 MB'); assert.equal(core.sizeText(1.234e9), '1.23 GB');
  assert.deepEqual(core.evenBox(1920, 1080, 480), {width: 480, height: 270}); assert.deepEqual(core.evenBox(300, 200, 480), {width: 300, height: 200}, 'never larger than it was');
});

test("B 站's streams: one row per quality, in the wanted codec, best sound first", () => {
  const v = (id, codecs, bandwidth) => ({id, codecs, bandwidth, base_url: `https://a/${id}-${codecs}`, width: 1920, height: 1080, segment_base: {initialization: '0-9', index_range: '10-99'}});
  const data = {dash: {duration: 100, video: [v(80, 'avc1.64', 8e6), v(80, 'hev1.1', 4e6), v(32, 'avc1.64', 1e6), v(120, 'hev1.1', 2e7)],
    audio: [{id: 30216, bandwidth: 64e4, base_url: 'https://a/s'}, {id: 30280, bandwidth: 192e3, base_url: 'https://a/l'}], flac: {audio: {id: 30251, bandwidth: 1e6, base_url: 'https://a/f'}}, dolby: {audio: null}}};
  const a = core.streams(data, 'avc');
  assert.deepEqual(a.videos.map(q => [q.label, q.codec]), [['4K', 'HEVC'], ['1080P', 'H.264'], ['480P', 'H.264']]);
  assert.deepEqual(core.streams(data, 'hevc').videos.map(q => q.codec), ['HEVC', 'HEVC', 'H.264']);
  assert.deepEqual(a.audios.map(t => t.label), ['Hi-Res 无损', '192K', '64K']);
  assert.equal(a.videos[1].init, '0-9'); assert.equal(core.bytesOf(100, a.videos[1], a.audios[1]), 100 * (8e6 + 192e3) / 8);
  assert.deepEqual(core.streams({}).videos, []);
});

test('subtitles as SRT', () => {
  assert.equal(core.toSRT([{from: 1, to: 2.5, content: '你好'}, {from: 3, to: 3, content: ' '}, {from: 3661.25, to: 3662, content: 'a\nb'}]),
    '1\r\n00:00:01,000 --> 00:00:02,500\r\n你好\r\n\r\n2\r\n01:01:01,250 --> 01:01:02,000\r\na\r\nb\r\n');
});

test('danmaku as ASS: rolling ones never run into each other, text cannot carry commands', () => {
  const list = core.parseDanmaku('<i><d p="1.0,1,25,16777215,0,0,a,1">一二三 &lt;b&gt; {\\pos(0,0)}</d><d p="1.0,1,25,255,0,0,a,2">第二条</d><d p="2,5,25,16711680,0,0,a,3">顶部</d><d p="x,1">坏的</d></i>');
  assert.equal(list.length, 3); assert.equal(list[0].text, '一二三 <b> {\\pos(0,0)}');
  const ass = core.toASS(list, {title: 't'}), rows = ass.split('\n').filter(l => l.startsWith('Dialogue'));
  assert.equal(rows.length, 3);
  assert.ok(!rows[0].includes('{\\pos(0,0)}'), 'braces and backslashes in the text are only text');
  const y = r => +/\\move\([^,]+,(\d+)/.exec(r)[1];
  assert.notEqual(y(rows[0]), y(rows[1]), 'two at the same moment take two lanes');
  assert.match(rows[1], /\\c&HFF0000&/, 'blue is written the other way round'); assert.match(rows[2], /\\an8\\pos/);
  const many = core.toASS(Array.from({length: 200}, () => ({time: 1, mode: 1, size: 25, color: 0xffffff, text: '同一秒'})));
  assert.ok(many.split('\n').filter(l => l.startsWith('Dialogue')).length < 20, 'what no longer fits is left out');
});

/* ---------- the worker ---------- */
function worker({settings = {}, delay} = {}) {
  const listeners = {}, on = k => ({addListener: f => { (listeners[k] ||= []).push(f); }}), session = {}, calls = {downloads: [], offscreen: 0, closed: 0, shop: [], tab: [], injected: [], rules: []};
  let next = 1; const items = new Map(), cancelled = [], stored = [];
  const chrome = {
    runtime: {id: 'me', getURL: p => `chrome-extension://me/${p}`, onMessage: on('message'), onInstalled: on('installed'), onStartup: on('startup'),
      sendMessage: async m => { calls.shop.push(m); return m.type === 'workshop-ping' ? {ok: true, left: 0} : {ok: true}; }, getContexts: async () => Array(calls.offscreen - calls.closed).fill({})},
    storage: {session: {get: async () => ({btrSaves: structuredClone(session.btrSaves)}), set: async o => { Object.assign(session, structuredClone(o)); stored.push(structuredClone(o)); }}, sync: {get: async d => ({...d, ...settings})}},
    downloads: {download: async o => { calls.downloads.push(o); if (delay) await delay; const id = next++; items.set(id, {id, state: 'complete', filename: `/d/${o.filename}`, fileSize: 9, bytesReceived: 9, totalBytes: 9}); return id; }, search: async ({id}) => [items.get(id)].filter(Boolean), cancel: async id => { cancelled.push(id); }, show() {}, onChanged: on('changed')},
    offscreen: {createDocument: async () => { calls.offscreen++; }, closeDocument: async () => { calls.closed++; }},
    declarativeNetRequest: {updateSessionRules: async r => { calls.rules.push(r); }}, contextMenus: {removeAll: f => f(), create() {}, onClicked: on('menu')},
    tabs: {sendMessage: async (id, m) => { calls.tab.push(m); }}, scripting: {executeScript: async o => { calls.injected.push(o); return [{frameId: 0, result: 0}, {frameId: 7, result: 5000}]; }}
  };
  const ctx = {chrome, console: {...console, warn() {}}, URL, crypto, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 5)), structuredClone, __BTR_SAVE_CORE__: core};
  ctx.self = ctx; vm.createContext(ctx); vm.runInContext(src('save-background.js'), ctx);
  const ask = (m, sender) => new Promise(r => { for (const f of listeners.message) if (f(m, {id: 'me', ...sender}, r) === true) return; r(undefined); });
  return {ask, calls, cancelled, session, stored, settle: () => new Promise(r => setTimeout(r, 40))};
}
const page = {tab: {id: 3}, frameId: 0, url: 'https://x.com/a'};

test('a file goes straight to the downloads, everything else through the workshop', async () => {
  const w = worker({settings: {saveFolder: true}});
  assert.ok((await w.ask({type: 'save-start', job: {kind: 'file', src: {type: 'url', url: 'https://a/b.jpg'}, name: 'x', ext: 'jpg'}}, page)).ok);
  await w.settle();
  assert.equal(w.calls.offscreen, 0); assert.equal(w.calls.downloads[0].filename, '哔哩节流阀/x.jpg'); assert.equal(w.calls.tab.at(-1).state, 'done');
  const r = await w.ask({type: 'save-start', job: {kind: 'gif', src: {type: 'url', url: 'https://a/b.mp4'}, name: 'y'}}, page);
  assert.equal(w.calls.offscreen, 1); assert.equal(w.calls.shop.find(m => m.type === 'workshop-run').id, r.id);
  await w.ask({type: 'workshop-done', id: r.id, url: 'blob:x', size: 5}, {url: 'chrome-extension://me/ui/workshop.html'}); await w.settle();
  assert.equal(w.calls.downloads[1].filename, '哔哩节流阀/y.gif'); assert.equal(w.calls.tab.at(-1).state, 'done'); assert.equal(w.calls.closed, 1);
});

test('only the workshop may report a result, and only our own requests carry the referrer', async () => {
  const w = worker(), r = await w.ask({type: 'save-start', job: {kind: 'gif', src: {type: 'url', url: 'https://a/b.mp4'}, name: 'y'}}, page);
  await w.ask({type: 'workshop-done', id: r.id, url: 'https://evil/x.exe'}, page); await w.settle();
  assert.equal(w.calls.downloads.length, 0, 'a page cannot stand in for it');
  assert.deepEqual([...w.calls.rules[0].addRules[0].condition.initiatorDomains], ['me']);
  assert.equal((await w.ask({type: 'save-start', job: {kind: 'file', src: {type: 'url', url: 'javascript:1'}}}, page)).ok, false);
});

test('the popup opens the panel in the frame that has the video', async () => {
  const w = worker();
  assert.equal((await w.ask({type: 'save-page', tab: 9, what: 'gif'}, {url: 'chrome-extension://me/ui/popup.html'})).ok, true);
  assert.deepEqual([...w.calls.injected[1].target.frameIds], [7]);
  assert.equal((await w.ask({type: 'save-page', what: 'gif'}, {...page, frameId: 4})).ok, true);
  assert.deepEqual([...w.calls.injected.at(-1).target.frameIds], [4], 'a page speaks for itself only');
});

test('what the save panel needs is where it is asked for', () => {
  const files = [...src('save-background.js').matchAll(/'(src\/[\w-]+\.js)'/g)].map(m => m[1]);
  for (const f of files) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f);
  const shop = fs.readFileSync(path.join(__dirname, '../ui/workshop.html'), 'utf8');
  for (const f of ['sidx', 'universal-stream-core', 'media-mp4', 'media-ts', 'media-gif', 'save-core', 'save-work']) assert.ok(shop.includes(`../src/${f}.js`), f);
});

/* ---------- a server that hides Content-Range, or goes quiet ---------- */
const {download} = require('../src/save-work.js');
const FILE = Uint8Array.from({length: 9 << 20}, (_, i) => i * 7 & 255);
async function served(answer, run) {
  const was = globalThis.fetch, asked = [];
  globalThis.fetch = async (url, o) => { asked.push([url, o.headers.Range || '']); return answer(url, o); };
  try { return [new Uint8Array(await (await run()).arrayBuffer()), asked]; } finally { globalThis.fetch = was; delete globalThis.__BTR_SAVE_SILENCE__; }
}
const part = (o, headers) => { const [, a, b] = /(\d+)-(\d+)/.exec(o.headers.Range).map(Number), to = Math.min(b, FILE.length - 1); return new Response(FILE.slice(a, to + 1), {status: 206, headers: headers(a, to)}); };
const shown = (a, b) => ({'content-range': `bytes ${a}-${b}/${FILE.length}`});

test('a file comes whole in parts, and also when the server does not let Content-Range be read', async () => {
  let [got, asked] = await served((_, o) => part(o, shown), () => download(['https://a/v'], {}));
  assert.deepEqual(got, FILE); assert.equal(asked.length, 3);
  [got, asked] = await served((_, o) => o.headers.Range ? part(o, () => ({})) : new Response(FILE), () => download(['https://a/v'], {}));
  assert.deepEqual(got, FILE); assert.deepEqual(asked.map(a => a[1]), ['bytes=0-4194303', '']);
  [got] = await served((_, o) => o.headers.Range ? part(o, () => ({})) : new Response(FILE), () => download(['https://a/v'], {from: 100, to: 5e6}));
  assert.deepEqual(got, FILE.slice(100, 5e6 + 1));
});
test('a connection that goes quiet half-way is left for the next address', async () => {
  globalThis.__BTR_SAVE_SILENCE__ = 60;
  const [got, asked] = await served((url, o) => url.includes('dead') && o.headers.Range.startsWith('bytes=0-')
    ? new Response(new ReadableStream({start(c) { c.enqueue(FILE.slice(0, 1000)); }}), {status: 206, headers: shown(0, 4194303)}) : part(o, shown), () => download(['https://dead/v', 'https://b/v'], {}));
  assert.deepEqual(got, FILE); assert.deepEqual(asked.slice(0, 2).map(a => a[0]), ['https://dead/v', 'https://b/v']);
});
test('the size of a file is counted once, however often it is asked for', async () => {
  globalThis.__BTR_SAVE_SILENCE__ = 60;
  let total = 0, bytes = 0, first = true;
  const m = {expect: n => { total += n; }, add: n => { bytes += n; }, drop: n => { bytes -= n; }};
  await served((_, o) => first ? (first = false, new Response(new ReadableStream({start(c) { c.enqueue(FILE.slice(0, 1000)); }}), {status: 206, headers: shown(0, 4194303)})) : part(o, shown), () => download(['https://a/v'], {m}));
  assert.deepEqual([total, bytes], [FILE.length, FILE.length]);
});
test('a response ignoring Range is stopped after the requested bytes, including a slice across chunks', async () => {
  let pulls = 0, cancelled = false;
  const full = () => new Response(new ReadableStream({
    pull(c) { c.enqueue(FILE.slice(1000 * pulls, 1000 * ++pulls)); },
    cancel() { cancelled = true; }
  }));
  const [got] = await served(full, () => download(['https://a/v'], {from: 1378, to: 5612}));
  assert.deepEqual(got, FILE.slice(1378, 5613));
  assert.ok(cancelled && pulls <= 7);
  pulls = 0; cancelled = false;
  const [head] = await served(full, async () => new Blob([await require('../src/save-work.js').bytes(['https://a/v'], 0, 465)]));
  assert.deepEqual(head, FILE.slice(0, 466));
  assert.ok(cancelled && pulls <= 2);
});
test('a mislabelled or truncated range is retried on another source, never silently spliced into a file', async () => {
  let wrong = 0;
  const [got] = await served((url, o) => {
    if (!url.includes('broken')) return part(o, shown);
    wrong++;
    return o.headers.Range.startsWith('bytes=0-') ? new Response(FILE.slice(0, 15), {status: 206, headers: shown(0, 4194303)})
      : new Response(FILE.slice(4, 100), {status: 206, headers: shown(4, 99)});
  }, () => download(['https://broken/v', 'https://b/v'], {}));
  assert.equal(wrong, 3);
  assert.deepEqual(got, FILE);
});
test('a tall GIF is bounded even for an extremely narrow video', () => {
  assert.deepEqual(core.evenBox(720, 1280, 480), {width: 480, height: 853});
  assert.ok(core.evenBox(200, 16000, 640).height <= 1920);
});
test('no answer is read without a limit on silence', () => {
  const work = src('save-work.js');
  assert.ok(!/\bask\([^\n]*\b(?:r|res)\.(?:arrayBuffer|blob|text|json)\(\)/.test(work));
});

/* ---------- B 站: what could not be had is said, not saved empty ---------- */
async function bili(answer, jobs = []) {
  const said = [], started = [];
  let source;
  const page = n => ({cid: n, page: n, part: `第${n}集`, duration: 60}), list = n => ({baseUrl: `https://cdn/${n}.m4s`, codecs: 'avc1.64001f', bandwidth: 1e6, width: 1280, height: 720, frameRate: '30', id: 64, segment_base: {initialization: '0-9', index_range: '10-99'}});
  const ctx = {console, URL, URLSearchParams, AbortSignal, setTimeout: f => setTimeout(f, 0), TextEncoder,
    location: {href: 'https://www.bilibili.com/zh-Hans/video/BV17nytzBEL9/', pathname: '/zh-Hans/video/BV17nytzBEL9/', origin: 'https://www.bilibili.com'},
    document: {title: 'x', cookie: '', querySelector: () => null},
    chrome: {storage: {sync: {get: async d => d}, local: {get: async () => ({flowWbiKeys: {img: 'a'.repeat(32), sub: 'b'.repeat(32), at: Date.now()}}), set: async () => {}}}},
    fetch: async url => {
      const mine = answer(url); if (mine) return mine;
      if (url.includes('web-interface/view')) return Response.json({code: 0, data: {bvid: 'BV17nytzBEL9', aid: 1, title: '标题', owner: {name: 'UP'}, pic: 'https://i/c.jpg', cid: 1, duration: 60, pages: [1, 2, 3].map(page)}});
      if (url.includes('playurl')) { const n = /[?&]cid=(\d)/.exec(url)[1]; return Response.json({code: 0, data: {timelength: 60000, dash: {video: [list(`v${n}`)], audio: [{...list(`a${n}`), id: 30280, codecs: 'mp4a.40.2'}]}}}); }
      if (url.includes('player/wbi/v2')) return Response.json({code: 0, data: {subtitle: {subtitles: [{id: 1, id_str: '1', lan: 'zh-CN', lan_doc: '中文', subtitle_url: '//aisubtitle.hdslb.com/bfs/subtitle/1.json'}]}}});
      return Response.json({code: 0, data: {}});
    }};
  ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['bilibili-site.js', 'feed-core.js', 'ai-core.js', 'save-core.js']) vm.runInContext(src(f), ctx, {filename: f});
  ctx.__BTR_SAVE_PANEL__ = {open: s => { source = s; }}; ctx.__BTR_SAVE__ = {start: async j => { started.push(j.name); jobs.push(j); return {ok: true}; }, failed: (name, text) => said.push([name, text])};
  vm.runInContext(src('save-bili.js'), ctx, {filename: 'save-bili.js'});
  await ctx.__BTR_SAVE_BILI__.open();
  return {got: await source.load(), said, started};
}
const extra = (got, icon) => got.extras.find(x => x.icon === icon && x.run && !/^视频笔记/.test(x.label)).run();

test('subtitles and danmaku that do not arrive say so, and no empty file is saved', async () => {
  const b = await bili(url => /aisubtitle|comment\.bilibili/.test(url) ? new Response('no', {status: 403}) : null);
  await extra(b.got, 'text'); await extra(b.got, 'danmaku');
  assert.deepEqual(b.started, []); assert.equal(b.said.length, 2); assert.match(b.said[0][1], /^没拿到字幕/); assert.match(b.said[1][1], /弹幕/);
});
test('视频笔记: facts, chapters, and the subtitles as paragraphs whose times are links', async () => {
  const lines = [[0, 2, '大家好'], [2, 4, '今天讲潮汐'], [9, 11, '先看月亮。'], [30, 32, '再看太阳'], [32, 34, '它远得多']].map(([from, to, content]) => ({from, to, content})), jobs = [];
  const b = await bili(url => {
    if (url.includes('player/wbi/v2')) return Response.json({code: 0, data: {view_points: [{from: 9, content: '月亮'}, {from: 30, content: '太阳'}], subtitle: {subtitles: [{id: 1, id_str: '1', lan: 'zh-CN', lan_doc: '中文', subtitle_url: '//aisubtitle.hdslb.com/bfs/subtitle/1.json'}]}}});
    if (url.includes('aisubtitle')) return Response.json({body: lines});
    return null;
  }, jobs);
  const row = b.got.extras.find(x => /^视频笔记/.test(x.label)); assert.equal(row.label, '视频笔记 · 带章节和字幕'); await row.run();
  assert.equal(jobs[0].ext, 'md'); assert.equal(jobs[0].src.mime, 'text/markdown');
  const md = jobs[0].src.text, at = (t, s) => `[${t}](https://www.bilibili.com/video/BV17nytzBEL9/?t=${s})`;
  assert.match(md, /^---\ntitle: "标题 - P01 第1集"\nauthor: "UP"\nsource: "https:\/\/www\.bilibili\.com\/video\/BV17nytzBEL9\/"\nsite: "哔哩哔哩"\nduration: "1:00"\nsaved: \d{4}-\d\d-\d\d\n---\n/);
  assert.ok(md.endsWith(`${at('0:00', 0)} 大家好 今天讲潮汐\n\n## ${at('0:09', 9)} 月亮\n\n${at('0:09', 9)} 先看月亮。\n\n## ${at('0:30', 30)} 太阳\n\n${at('0:30', 30)} 再看太阳 它远得多\n`), md);
});
test('视频笔记 leaves out a description that only repeats the title', () => {
  const note = desc => require('../src/save-core.js').videoNote({title: '拉面', url: 'https://www.bilibili.com/video/BV1/', desc}, new Date(2026, 11, 25));
  for (const d of ['', '-', ' 拉面\n']) assert.ok(note(d).endsWith('\n\n# 拉面\n'), JSON.stringify(d));
  assert.ok(note('十六家店\n都在广州').endsWith('# 拉面\n\n> 十六家店  \n> 都在广州\n'), note('十六家店\n都在广州'));
});
test('保存全部 names the parts it missed, and stops asking once B 站 turns it away', async () => {
  let asked = 0;
  const one = await bili(url => url.includes('playurl') && /[?&]cid=2(?:&|$)/.test(url) ? Response.json({code: -404, message: '啥都木有'}) : null);
  await one.got.all(64);
  assert.equal(one.started.length, 2); assert.match(one.said[0][1], /^P2没存下来。.*啥都木有/);
  const stop = await bili(url => url.includes('playurl') && !/[?&]cid=1(?:&|$)/.test(url) ? (asked++, new Response('', {status: 412})) : null);
  await stop.got.all(64);
  assert.equal(asked, 1, 'part 3 is not asked for'); assert.equal(stop.started.length, 1); assert.match(stop.said[0][1], /^P2、P3没存下来。B 站暂时拒绝了请求/);
});


test('a worker restart needs no subtitle payload or media URL in session storage', async () => {
  const w = worker();
  const r = await w.ask({type: 'save-start', job: {kind: 'file', src: {type: 'text', text: '大'.repeat(1000000)}, name: '字幕', ext: 'ass'}}, page);
  assert.equal(r.ok, true);
  assert.ok(JSON.stringify(w.stored).length < 1024);
  assert.equal(w.session.btrSaves[r.id].shop, true);
  assert.deepEqual(w.session.btrSaves[r.id].job, {kind: 'file', name: '字幕', ext: 'ass'});
  assert.equal(w.calls.shop.find(m => m.type === 'workshop-run').job.src.text.length, 1000000);
  await w.ask({type: 'save-cancel', id: r.id}, page);
  assert.deepEqual(w.session.btrSaves, {});
});

test('cancel while a file picker is open wins once, even after duplicate completion events', async () => {
  const d = Promise.withResolvers(), w = worker({delay: d.promise});
  const {id} = await w.ask({type: 'save-start', job: {kind: 'gif', src: {type: 'url', url: 'https://a/b.mp4'}, name: 'x'}}, page);
  const report = () => w.ask({type: 'workshop-done', id, url: 'blob:x'}, {url: 'chrome-extension://me/ui/workshop.html'});
  await Promise.all([report(), report()]);
  await w.settle();
  assert.equal(w.calls.downloads.length, 1);
  await w.ask({type: 'save-cancel', id}, page);
  d.resolve();
  await w.settle();
  assert.deepEqual(w.cancelled, [1]);
  assert.deepEqual(w.calls.tab.map(m => m.state), ['cancelled']);
  assert.deepEqual(w.session.btrSaves, {});
});
