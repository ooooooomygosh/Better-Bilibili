'use strict';
// r16 island: HUD labels and seek detection, the focus timer state machine and clock text, card tilt angles,
// the Spotlight time-jump and 番茄钟 parsers, and the palette rows built from them.
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/slate-island-core.js');
const palette = require('../src/slate-palette-core.js');

test('clocks: playback time and countdown text', () => {
  assert.equal(core.clock(0), '0:00');
  assert.equal(core.clock(5), '0:05');
  assert.equal(core.clock(750), '12:30');
  assert.equal(core.clock(3735), '1:02:15');
  assert.equal(core.clock(-4), '0:00');
  assert.equal(core.countdown(25 * 60000), '25:00');
  assert.equal(core.countdown(1499001), '25:00', 'rounds up');
  assert.equal(core.countdown(1499000), '24:59');
  assert.equal(core.countdown(1), '00:01');
  assert.equal(core.countdown(0), '00:00');
  assert.equal(core.countdown(3600000), '1:00:00');
});

test('HUD formatting: seek delta, speed label, volume view', () => {
  assert.equal(core.seekDelta(5), '+5 秒');
  assert.equal(core.seekDelta(-5), '\u22125 秒');
  assert.equal(core.seekDelta(90), '+1:30');
  assert.equal(core.seekDelta(-3735), '\u22121:02:15');
  assert.equal(core.rateLabel(2), '2.0\u00d7');
  assert.equal(core.rateLabel(1.5), '1.5\u00d7');
  assert.equal(core.rateLabel(1.25), '1.25\u00d7');
  assert.deepEqual([0.25, 0.5, 1, 2, 4, 16].map(core.gaugeTurn), [-110, -55, 0, 55, 110, 110], 'the gauge: straight up at 1x');
  assert.deepEqual(core.volumeView(0.88, false), {level: 88, muted: false, text: '88', icon: 'high'});
  assert.equal(core.volumeView(0.3, false).icon, 'low');
  assert.deepEqual(core.volumeView(0.5, true), {level: 0, muted: true, text: '静音', icon: 'mute'});
  assert.equal(core.volumeView(0, false).text, '静音');
  assert.equal(core.volumeView(4, false).level, 100);
});

test('HUD seek detection ignores playback drift, new videos and the jump to the next part', () => {
  const a = {time: 10, duration: 100, at: 1000, paused: false, rate: 1};
  assert.equal(core.seekWorth(null, a), false, 'first sample');
  assert.equal(core.seekWorth(a, {...a, time: 10.5, at: 1500}), false, 'normal playback');
  assert.equal(core.seekWorth(a, {...a, time: 20, at: 1100}), true, 'jumped ahead');
  assert.equal(core.seekWorth(a, {...a, time: 5, at: 1100}), true, 'jumped back');
  assert.equal(core.seekWorth(a, {...a, time: 30, duration: 300, at: 1100}), false, 'another video');
  assert.equal(core.seekWorth({...a, time: 95}, {...a, time: 0.2, at: 1200}), false, 'next part starts at 0');
  assert.equal(core.seekWorth({...a, paused: true}, {...a, paused: true, time: 10.1, at: 9000}), false, 'paused, no move');
});

test('time jump parser: absolute times, relative jumps, full-width input', () => {
  const p = core.parseTimeJump;
  assert.deepEqual(p('12:30'), {kind: 'at', seconds: 750});
  assert.deepEqual(p('1:02:15'), {kind: 'at', seconds: 3735});
  assert.deepEqual(p('12：30'), {kind: 'at', seconds: 750});
  assert.deepEqual(p('+30s'), {kind: 'by', seconds: 30});
  assert.deepEqual(p('-15s'), {kind: 'by', seconds: -15});
  assert.deepEqual(p('+30'), {kind: 'by', seconds: 30});
  assert.deepEqual(p('＋30秒'), {kind: 'by', seconds: 30});
  assert.deepEqual(p('+1:30'), {kind: 'by', seconds: 90});
  assert.deepEqual(p('快进 2 分钟'), {kind: 'by', seconds: 120});
  assert.deepEqual(p('后退15秒'), {kind: 'by', seconds: -15});
  assert.equal(p('30'), null, 'a bare number is not a time');
  assert.equal(p('1:75'), null);
  assert.equal(p('猫'), null);
  assert.equal(p(''), null);
});

test('jump target is clamped to the video', () => {
  assert.deepEqual(core.jumpTarget({kind: 'at', seconds: 750}, 60, 1500), {target: 750, delta: 690});
  assert.deepEqual(core.jumpTarget({kind: 'by', seconds: -30}, 10, 1500), {target: 0, delta: -10});
  const end = core.jumpTarget({kind: 'at', seconds: 5000}, 10, 1500);
  assert.ok(end.target < 1500 && end.target > 1499);
});

test('番茄钟 command parser', () => {
  const p = core.parseTimerCommand;
  assert.deepEqual(p('番茄钟'), {minutes: null});
  assert.deepEqual(p('番茄钟 25 分钟'), {minutes: 25});
  assert.deepEqual(p('专注 45 分钟'), {minutes: 45});
  assert.deepEqual(p('计时 15'), {minutes: 15});
  assert.deepEqual(p('25分钟番茄钟'), {minutes: 25});
  assert.deepEqual(p('番茄钟 暂停'), {action: 'pause'});
  assert.deepEqual(p('番茄钟 结束'), {action: 'stop'});
  assert.equal(p('番茄'), null, 'a search for 番茄 stays a search');
  assert.equal(p('番茄钟 999'), null, 'out of range');
  assert.equal(p('25分钟'), null);
});

test('focus timer state machine', () => {
  const t0 = 1_000_000;
  let t = core.startTimer(25, t0);
  assert.equal(t.status, 'running');
  assert.equal(t.end, t0 + 25 * 60000);
  assert.equal(core.countdown(core.timerLeft(t, t0 + 1000)), '24:59');
  assert.equal(core.timerProgress(t, t0), 0);
  t = core.pauseTimer(t, t0 + 60000);
  assert.equal(t.status, 'paused');
  assert.equal(core.timerLeft(t, t0 + 600000), 24 * 60000, 'paused time does not run');
  t = core.timerClick(t, t0 + 600000);
  assert.equal(t.status, 'running');
  assert.equal(t.end, t0 + 600000 + 24 * 60000);
  t = core.timerClick(t, t0 + 600000);
  assert.equal(t.status, 'paused');
  t = core.resetTimer(t, t0);
  assert.equal(t.status, 'paused');
  assert.equal(t.left, 25 * 60000);
  const done = core.normalizeTimer(core.startTimer(15, t0), t0 + 15 * 60000);
  assert.equal(done.status, 'done');
  assert.equal(core.timerProgress(done, t0 + 1e6), 1);
  assert.equal(core.startTimer(5, t0).minutes, 5);
  assert.equal(core.startTimer(0, t0).minutes, 1, 'clamped');
  assert.equal(core.startTimer(500, t0).minutes, 180, 'clamped');
  assert.equal(core.normalizeTimer({status: 'running', end: 'x'}).status, 'idle');
  assert.equal(core.normalizeTimer(null).status, 'idle');
  assert.equal(core.normalizeTimer({...core.startTimer(25, t0), announced: true}).announced, true);
  assert.equal(core.stopTimer(done).status, 'idle');
});

test('tilt math is clamped to ±2.5° and maps the pointer to sheen percentages', () => {
  const box = {left: 100, top: 50, width: 200, height: 100};
  assert.deepEqual(core.tiltAngles(200, 100, box), {rx: 0, ry: 0, px: 50, py: 50});
  const tl = core.tiltAngles(100, 50, box), br = core.tiltAngles(300, 150, box);
  assert.equal(tl.rx, -2.5); assert.equal(tl.ry, -2.5);
  assert.equal(br.rx, 2.5); assert.equal(br.ry, 2.5);
  const out = core.tiltAngles(-500, 9999, box);
  assert.ok(Math.abs(out.rx) <= 2.5 && Math.abs(out.ry) <= 2.5);
  assert.equal(out.px, 0); assert.equal(out.py, 100);
  assert.equal(core.tiltTransform({rx: 1, ry: -2}), 'perspective(900px) rotateX(1deg) rotateY(-2deg)');
  assert.equal(core.TILT_MAX, 2.5);
  assert.deepEqual(core.tiltAngles(0, 0, {left: 0, top: 0, width: 0, height: 0}), {rx: -2.5, ry: -2.5, px: 0, py: 0}, 'zero-size box does not divide by zero');
});

test('palette: time jumps on player pages only', () => {
  const has = {player: true, time: 600, duration: 1500};
  let m = palette.build({query: '12:30', kind: 'watch', has});
  assert.equal(m.rows[0].type, 'seek');
  assert.equal(m.rows[0].title, '跳到 12:30');
  assert.equal(m.rows[0].target, 750);
  assert.equal(m.active, 0);
  m = palette.build({query: '+30s', kind: 'watch', has});
  assert.equal(m.rows[0].title, '快进 30 秒');
  assert.equal(m.rows[0].target, 630);
  m = palette.build({query: '-15s', kind: 'watch', has});
  assert.equal(m.rows[0].title, '后退 15 秒');
  assert.equal(m.rows[0].sub, '当前 10:00 / 25:00 → 9:45 / 25:00');
  assert.ok(!palette.build({query: '12:30', kind: 'home', has: {}}).rows.some(r => r.type === 'seek'));
});

test('palette: BV / av and 分区直达', () => {
  let m = palette.build({query: 'BV1GJ411x7h7', kind: 'home', has: {}});
  assert.equal(m.rows[m.active].url, 'https://www.bilibili.com/video/BV1GJ411x7h7/');
  m = palette.build({query: 'av170001', kind: 'home', has: {}});
  assert.equal(m.rows[m.active].url, 'https://www.bilibili.com/video/av170001/');
  assert.deepEqual(palette.zoneOf('动画'), {name: '动画', url: 'https://www.bilibili.com/v/douga'});
  assert.equal(palette.zoneOf('音乐区').name, '音乐');
  assert.equal(palette.zoneOf('分区 游戏').url, 'https://www.bilibili.com/v/game');
  assert.equal(palette.zoneOf('直播').url, 'https://live.bilibili.com/');
  assert.equal(palette.zoneOf('动画电影'), null);
  m = palette.build({query: '游戏', kind: 'home', has: {}});
  assert.equal(m.rows[0].key, 'zone');
});

test('palette: appearance preview rows and 番茄钟 rows', () => {
  let m = palette.build({query: '主题', kind: 'home', has: {dark: false}, presets: ['晨雾', '樱粉']});
  assert.equal(m.groups[0].id, 'look');
  assert.deepEqual(m.rows.filter(r => r.type === 'look').map(r => r.title),
    ['切换到深色', '跟随系统', '配色：跟随视频', '配色：晨雾', '配色：樱粉']);
  m = palette.build({query: '浅色', kind: 'home', has: {dark: true}, presets: []});
  assert.equal(m.rows[0].title, '切换到浅色');
  m = palette.build({query: '番茄钟', kind: 'home', has: {}});
  assert.deepEqual(m.rows.filter(r => r.type === 'timer').map(r => r.minutes), [15, 25, 45]);
  m = palette.build({query: '番茄钟 25 分钟', kind: 'home', has: {}});
  assert.equal(m.rows[0].title, '开始 25 分钟观影番茄钟');
  const running = {status: 'running', minutes: 25, total: 1500000, end: Date.now() + 600000};
  m = palette.build({query: '番茄钟', kind: 'home', has: {}, timer: running});
  assert.ok(m.rows.some(r => r.action === 'pause'));
  assert.ok(m.rows.some(r => r.action === 'stop'));
  m = palette.build({query: '番茄', kind: 'home', has: {}});
  assert.ok(!m.rows.some(r => r.type === 'timer'));
});

test('分区直达: top-level channels are not under /v/, and 番剧 is its own zone', () => {
  for (const [q, path] of [['番剧', 'anime'], ['anime', 'anime'], ['国创', 'guochuang'], ['电影', 'movie'], ['纪录片', 'documentary'], ['电视剧', 'tv'], ['综艺', 'variety']]) {
    assert.equal(palette.zoneOf(q).url, `https://www.bilibili.com/${path}/`, q);
  }
  assert.equal(palette.zoneOf('番剧').name, '番剧');
  assert.equal(palette.zoneOf('动画').url, 'https://www.bilibili.com/v/douga');
  assert.equal(palette.zoneOf('影视').url, 'https://www.bilibili.com/v/cinephile');
});

test('HUD gesture filter: player keys outside fields, wheel and press inside the player only', () => {
  const g = core.playerGesture;
  assert.ok(g({type: 'keydown', key: 'ArrowRight'}) && g({type: 'keydown', key: ' '}) && g({type: 'keydown', key: ']'}));
  assert.ok(g({type: 'keydown', key: '!'}) && g({type: 'keydown', key: '@'}), "B 站's Shift+1 and Shift+2 change the speed");
  assert.ok(!g({type: 'keydown', key: 'ArrowRight', editable: true}), 'typing a comment is not a gesture');
  assert.ok(!g({type: 'keydown', key: 'a'}) && !g({type: 'keydown', key: 'Enter'}));
  assert.ok(g({type: 'wheel', inPlayer: true}) && g({type: 'pointerdown', inPlayer: true}));
  assert.ok(!g({type: 'wheel', inPlayer: false}) && !g({type: 'pointerdown', inPlayer: false}));
  assert.ok(!g({type: 'pointerdown', inPlayer: true, editable: true}));
  assert.ok(!g(null));
});

test('HUD silent seeks: a stamp mutes ~800 ms', () => {
  assert.ok(core.silentSeek(String(1000), 1500));
  assert.ok(!core.silentSeek(String(1000), 1000 + core.SILENT_MS));
  assert.ok(!core.silentSeek(undefined, 1000) && !core.silentSeek('', 1000) && !core.silentSeek('x', 1000));
});

test('seeked compares against the pre-seek sample: timeupdate while seeking must not move it', () => {
  // the HUD keeps `prev` from before the seek; the jump is measured on seeked
  const prev = {time: 100, duration: 600, at: 1000, paused: false, rate: 1};
  assert.ok(core.seekWorth(prev, {time: 130, duration: 600, at: 1000, paused: false, rate: 1}));
  // the broken order: prev overwritten by the seeking sample, seeked compares identical samples
  const after = {time: 130, duration: 600, at: 1000, paused: false, rate: 1};
  assert.ok(!core.seekWorth(after, after));
});

test('need.js asks for an island bundle that exists', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/need.js'), 'utf8');
  for (const b of ['island', 'island-hud', 'island-tilt', 'island-timer']) assert.match(src, new RegExp("'" + b + "': Object\\.freeze"));
});
