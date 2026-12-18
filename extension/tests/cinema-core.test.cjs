const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../src/cinema-core.js');

test('media keys: one per playable part, language prefix ignored', () => {
  assert.equal(core.mediaKey('https://www.bilibili.com/video/BV1xx411c7mD/'), 'BV1xx411c7mD');
  assert.equal(core.mediaKey('https://www.bilibili.com/video/BV1xx411c7mD/?p=1'), 'BV1xx411c7mD');
  assert.equal(core.mediaKey('https://www.bilibili.com/video/BV1xx411c7mD?p=3&t=20'), 'BV1xx411c7mD#p3');
  assert.equal(core.mediaKey('https://www.bilibili.com/zh-Hans/video/BV1xx411c7mD?p=2'), 'BV1xx411c7mD#p2');
  assert.equal(core.mediaKey('https://www.bilibili.com/video/av170001?p=2'), 'av170001#p2');
  assert.equal(core.mediaKey('https://www.bilibili.com/bangumi/play/ep123456'), 'ep123456');
  assert.equal(core.mediaKey('https://www.bilibili.com/bangumi/play/ss33415'), 'ss33415');
  assert.equal(core.mediaKey('https://www.bilibili.com/list/ml123?bvid=BV1xx411c7mD&oid=1'), 'BV1xx411c7mD');
  assert.equal(core.mediaKey('https://www.bilibili.com/'), '');
  assert.equal(core.mediaKey('not a url at all'), '');
});

test('time and file names', () => {
  assert.equal(core.formatTime(0), '00:00');
  assert.equal(core.formatTime(65.9), '01:05');
  assert.equal(core.formatTime(3725), '1:02:05');
  assert.equal(core.formatTime(NaN), '00:00');
  assert.equal(core.snapName('BV1xx411c7mD#p2', 65), 'BV1xx411c7mD_p2_01-05.png');
  assert.equal(core.snapName('', 3), 'bilibili_00-03.png');
});

test('A-B loop: A, then B (ordered, at least half a second), then off', () => {
  let s = core.abIdle();
  assert.equal(core.abJump(s, 10), -1);
  s = core.abNext(s, 30);
  assert.deepEqual(s, {status: 'hasA', a: 30, b: null});
  assert.equal(core.abJump(s, 40), -1, 'no loop until B is set');
  const back = core.abNext(s, 12);
  assert.deepEqual(back, {status: 'active', a: 12, b: 30}, 'B before A swaps them');
  const tiny = core.abNext({status: 'hasA', a: 5, b: null}, 5.1);
  assert.equal(tiny.b - tiny.a, core.MIN_AB_SPAN);
  assert.equal(core.abJump(back, 20), -1);
  assert.equal(core.abJump(back, 29.96), 12, 'a frame before B');
  assert.equal(core.abJump(back, 31), 12);
  assert.equal(core.abJump(back, 11.2), 12, 'a seek before A comes back');
  assert.equal(core.abJump(back, 11.8), -1, 'just before A is let through');
  assert.deepEqual(core.abNext(back, 50), core.abIdle());
});

test('moments: sorted, deduplicated, one per second, capped', () => {
  let list = core.addMoment([], 12.34, ' 名场面 ', 1);
  list = core.addMoment(list, 5, '', 2);
  assert.deepEqual(list.map(m => [m.t, m.note]), [[5, ''], [12.3, '名场面']]);
  list = core.addMoment(list, 12.8, '改一下', 3);
  assert.deepEqual(list.map(m => [m.t, m.note]), [[5, ''], [12.8, '改一下']], 'a mark within a second replaces');
  assert.deepEqual(core.removeMoment(list, 5).map(m => m.t), [12.8]);
  let many = [];
  for (let i = 0; i < 70; i++) many = core.addMoment(many, i * 2, String(i), i);
  assert.equal(many.length, core.MAX_MOMENTS);
  assert.deepEqual(core.cleanMoments([{t: -1}, {t: 'x'}, null, {t: 3, note: 'a'.repeat(99)}]).map(m => m.note.length), [60]);
});

test('moments store keeps the most recently touched videos', () => {
  const store = {};
  for (let i = 0; i < 5; i++) store['BV' + i] = [{t: 1, note: '', at: i}];
  store.empty = [];
  const kept = core.pruneStore(store, 3);
  assert.deepEqual(Object.keys(kept).sort(), ['BV2', 'BV3', 'BV4']);
});

test('danmaku XML: modes, colours, entities; reverse, positioned and advanced ones dropped', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><i><chatid>1</chatid>
    <d p="12.5,1,25,16777215,1,0,abc,1,10">前方高能</d>
    <d p="3.0,5,25,16711680,1,0,abc,2,10">顶部 &amp; 红色</d>
    <d p="4.0,4,18,65280,1,0,abc,3,10">底部&#x1F600;</d>
    <d p="5.0,6,25,16777215,1,0,abc,4,10">逆向</d>
    <d p="6.0,7,25,16777215,1,0,abc,5,10">[0,0,"高级"]</d>
    <d p="7.0,2,25,16777215,1,0,abc,6,10"></d>
  </i>`;
  const list = core.parseDanmaku(xml);
  assert.deepEqual(list.map(d => [d.t, d.mode, d.color, d.text]), [
    [3, 5, '#ff0000', '顶部 & 红色'],
    [4, 4, '#00ff00', '底部😀'],
    [12.5, 1, '#ffffff', '前方高能']
  ]);
  assert.deepEqual(core.parseDanmaku(''), []);
});

test('thinning: at most n a second, repeats within 8 s folded', () => {
  const list = [];
  for (let i = 0; i < 20; i++) list.push({t: 10 + i / 40, text: '弹幕' + i});
  list.push({t: 11.2, text: '哈哈'}, {t: 15, text: '哈哈'}, {t: 20, text: '哈哈'});
  const out = core.thin(list, 6);
  assert.equal(out.filter(d => d.t < 11).length, 6);
  assert.deepEqual(out.filter(d => d.text === '哈哈').map(d => d.t), [11.2, 20]);
});

test('lanes: rolling items never overlap, fixed ones stack, positions follow the clock', () => {
  const st = core.stage(800, 450, {lineHeight: 30, roll: 8, fixed: 4, area: 0.5});
  assert.equal(st.count, 7);
  const a = {mode: 1, w: 200}, b = {mode: 1, w: 200}, c = {mode: 1, w: 100};
  assert.equal(core.place(st, a, 0), 0);
  assert.equal(core.place(st, b, 0.2), 1, 'lane 0 still has the first one entering');
  assert.equal(core.place(st, c, 4), 0, 'once the first has moved on, the lane is reused');
  const pa = core.position(st, a, 2), pa2 = core.position(st, a, 4);
  assert.equal(pa.y, 0);
  assert.ok(pa2.x < pa.x, 'moves left as the video plays');
  assert.equal(core.position(st, a, 8.01), null, 'gone after the crossing time');
  assert.equal(core.position(st, a, -1), null, 'not before it starts (seek back)');
  const top1 = {mode: 5, w: 120}, top2 = {mode: 5, w: 80}, bottom = {mode: 4, w: 60};
  assert.equal(core.place(st, top1, 1), 0);
  assert.equal(core.place(st, top2, 1.5), 1);
  assert.equal(core.place(st, bottom, 1.5), 0);
  assert.deepEqual(core.position(st, top2, 2), {x: 360, y: 30});
  assert.deepEqual(core.position(st, bottom, 2), {x: 370, y: 420});
  assert.equal(core.position(st, top1, 5.5), null);
  // Full stage drops instead of overlapping.
  const full = core.stage(800, 60, {lineHeight: 30, area: 1});
  assert.equal(core.place(full, {mode: 1, w: 50}, 0), 0);
  assert.equal(core.place(full, {mode: 1, w: 50}, 0), 1);
  assert.equal(core.place(full, {mode: 1, w: 50}, 0), -1);
});

test('binary search for the first item after a time', () => {
  const list = [1, 2, 2, 3, 5].map(t => ({t}));
  assert.equal(core.after(list, 0), 0);
  assert.equal(core.after(list, 2), 3);
  assert.equal(core.after(list, 4), 4);
  assert.equal(core.after(list, 9), 5);
  assert.equal(core.after([], 1), 0);
});

test('zoom keeps the point under the pointer and the picture covering the frame', () => {
  let v = {z: 1, x: 0, y: 0};
  v = core.zoomAt(v, 2, 400, 225, 800, 450);
  assert.deepEqual(v, {z: 2, x: -400, y: -225});
  // the frame point (400, 225) maps to picture point ((400 - x) / z, …) = (400, 225) before and after
  assert.equal((400 - v.x) / v.z, 400);
  v = core.panBy(v, 1000, 1000, 800, 450);
  assert.deepEqual(v, {z: 2, x: 0, y: 0}, 'no gap at the top left');
  v = core.panBy(v, -5000, -5000, 800, 450);
  assert.deepEqual(v, {z: 2, x: -800, y: -450}, 'no gap at the bottom right');
  assert.equal(core.zoomAt(v, 100, 0, 0, 800, 450).z, core.ZMAX);
  assert.deepEqual(core.zoomAt({z: 1.2, x: -10, y: -10}, 0.1, 0, 0, 800, 450), {z: 1, x: 0, y: 0});
});

test('tools: mounted after the player is built, inside it, without touching the page tree early', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/cinema-tools.js'), 'utf8');
  assert.match(src, /querySelector\(PLAYER \+ ' \.bpx-player-control-bottom-right'\)/, 'the button waits for the control bar');
  assert.match(src, /attachShadow\(\{mode: 'open'\}\)/);
  assert.match(src, /adoptedStyleSheets = \[getSheet\(\)\]/, 'one constructed sheet shared by every layer');
  assert.doesNotMatch(src, /:has\(/, 'no :has() in the tools');
  assert.match(src, /dataset\.btrSilentSeek = String\(Date\.now\(\)\)/, 'loop and moment seeks are silent for the HUD');
  assert.match(src, /e\.stopImmediatePropagation\(\)/, "keys typed into the tools never reach B 站's shortcuts");
  assert.match(src, /credentials: 'omit'/);
  assert.doesNotMatch(src, /credentials: 'include'/);
  assert.match(src, /addEventListener\('pagehide', \(\) => closePip\(true\)/, 'closing the mini window puts the video back');
  const need = fs.readFileSync(path.join(__dirname, '../src/need.js'), 'utf8');
  assert.match(need, /'cinema': Object\.freeze\(\['src\/cinema-core\.js', 'src\/cinema-tools\.js'\]\)/);
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8'));
  const war = manifest.web_accessible_resources.flatMap(r => r.resources);
  for (const f of ['src/cinema-core.js', 'src/cinema-tools.js']) assert.ok(war.includes(f), f);
  for (const f of ['src/slate-ambilight.js', 'src/slate-moments.js', 'src/slate-moments.css']) {
    assert.ok(!war.includes(f), f);
    assert.ok(!fs.existsSync(path.join(__dirname, '..', f)), f);
  }
});

test('台词拼图: first frame whole, later frames their bottom band, one width', () => {
  const f = {w: 1920, h: 1080};
  const one = core.stitchPlan([f], 0.2);
  assert.deepEqual(one, {width: 1920, height: 1080, parts: [{sy: 0, sh: 1080, dy: 0, dh: 1080}]});
  const three = core.stitchPlan([f, f, f], 0.2);
  assert.equal(three.parts[1].sy, 864);
  assert.equal(three.parts[1].sh, 216);
  assert.equal(three.parts[2].dy, 1080 + 216);
  assert.equal(three.height, 1080 + 216 * 2);
  const capped = core.stitchPlan([{w: 3840, h: 2160}, {w: 1280, h: 720}], 0.25, 1920);
  assert.equal(capped.width, 1920, 'capped to maxWidth');
  assert.equal(capped.parts[0].dh, 1080);
  assert.equal(capped.parts[1].dh, Math.round(180 * 1920 / 1280), 'a smaller frame is scaled up to the same width');
  assert.deepEqual(core.stitchPlan([], 0.2), {width: 0, height: 0, parts: []});
  assert.equal(core.clampBand(0.01), core.BAND_MIN);
  assert.equal(core.clampBand(2), core.BAND_MAX);
  assert.equal(core.clampBand('x'), core.BAND_DEFAULT);
  assert.equal(core.clampBand(null), core.BAND_DEFAULT);
  const raised = core.stitchPlan([f, f], 0.2, 1920, 0.7);
  assert.deepEqual(raised.parts[1], {sy: 540, sh: 216, dy: 1080, dh: 216}, 'the band ends at 70% of the frame');
  assert.equal(core.clampAt(0.1), core.AT_MIN);
  assert.equal(core.clampAt(0.31, 0.4), 0.4, 'the band never starts above the frame');
  assert.equal(core.clampAt(undefined), 1);
  assert.equal(core.defaultAt(1080, 1920), 0.82, 'portrait: subtitles sit higher');
  assert.equal(core.defaultAt(1920, 1080), 1);
  assert.equal(core.cleanLine('  第一句\n 第二句  '), '第一句 第二句');
  assert.equal(core.snapName('BV1xx#p2', 65, '_拼图'), 'BV1xx_p2_01-05_拼图.png');
});
