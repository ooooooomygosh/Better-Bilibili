'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const D = require('../ui/studio-delight-core.js');
const A = require('../src/accent.js');

const hoursWith = map => { const h = Array(24).fill(0); for (const [k, v] of Object.entries(map)) h[k] = v; return h; };

test('ringGeometry: circumference, dashOffset, overflow, and safe clamping', () => {
  const zero = D.ringGeometry(0, 50, 10);
  assert.equal(zero.circumference, 314.2);
  assert.equal(zero.dashOffset, 314.2);
  assert.equal(zero.complete, false);
  assert.equal(D.ringGeometry(0.5, 50, 10).dashOffset, 157.1);
  const over = D.ringGeometry(1.35, 50, 10);
  assert.equal(over.dashOffset, 0);
  assert.equal(over.pct, 135);
  assert.ok(over.complete && over.overflow > 0.3 && over.overflow < 0.4);
  const junk = D.ringGeometry('bad', -5, 0);
  assert.equal(junk.radius, 1);
  assert.equal(junk.pct, 0);
});

test('no data: every ring is empty, reads "—", and no floor is applied', () => {
  const s = D.computeWeekSummary({seconds: 0, hours: Array(24).fill(0), brakes: 0}, 0, {});
  assert.equal(s.rings.length, 2);
  for (const r of s.rings) {
    assert.equal(r.hasFill, false);
    assert.equal(r.progress, 0);
    assert.equal(r.valueText, '—');
    assert.equal(r.pct, null);
  }
  assert.equal(s.center.value, '—');
  assert.deepEqual(s.tiles.map(t => t.id), ['brakes']);
  assert.equal(s.tiles[0].value, '0');
  const day = D.computeDaySummary(0, [0, 0, 0, 0, 0, 0, 0], {});
  assert.equal(day.hasFill, false);
  assert.equal(day.pct, null);
  assert.equal(D.sparklinePoints([0, 0, 0]).max, 0);
});

test('ring 1 target: the focus quota when set, else last week, else nothing', () => {
  const week = {seconds: 3600, hours: hoursWith({20: 3600}), brakes: 0};
  const quota = D.computeWeekSummary(week, 7200, {focusEnabled: true, focusWeeklyHours: 4});
  assert.equal(quota.target.kind, 'quota');
  assert.equal(quota.rings[0].progress, 0.25);
  assert.equal(quota.rings[0].shortLabel, '对比额度');
  assert.match(quota.rings[0].targetText, /4 小时/);

  // an allowance that is switched off, or 0 = unlimited, is not a target
  assert.equal(D.computeWeekSummary(week, 7200, {focusEnabled: false, focusWeeklyHours: 4}).target.kind, 'prev');
  assert.equal(D.computeWeekSummary(week, 7200, {focusEnabled: true, focusWeeklyHours: 0}).target.kind, 'prev');

  const prev = D.computeWeekSummary(week, 7200, {});
  assert.equal(prev.rings[0].progress, 0.5);
  assert.equal(prev.rings[0].shortLabel, '对比上周');

  const none = D.computeWeekSummary(week, 0, {});
  assert.equal(none.rings[0].hasFill, false);
  assert.equal(none.rings[0].valueText, '1 小时');

  const over = D.computeWeekSummary({seconds: 7200, hours: Array(24).fill(0), brakes: 0}, 3600, {});
  assert.equal(over.rings[0].progress, 2);
  assert.equal(D.ringGeometry(over.rings[0].progress, 40).dashOffset, 0);
});

test('ring 2: share of the week between 23:00 and 05:00, straight from the hour array', () => {
  const hours = hoursWith({23: 600, 0: 300, 4: 300, 5: 1000, 12: 1800});
  assert.equal(D.nightSeconds(hours), 1200);
  const s = D.computeWeekSummary({seconds: 4000, hours, brakes: 0}, 0, {});
  assert.equal(s.rings[1].progress, 0.3);
  assert.equal(s.rings[1].valueText, '30%');
  assert.match(s.rings[1].targetText, /越小越好/);
  const day = D.computeWeekSummary({seconds: 3600, hours: hoursWith({12: 3600}), brakes: 0}, 0, {});
  assert.equal(day.rings[1].valueText, '0%');
  assert.equal(day.rings[1].hasFill, true);
});

test('number tiles: brakes as recorded, plain unit conversions with their basis', () => {
  const s = D.computeWeekSummary({seconds: 14400, hours: Array(24).fill(0), brakes: 3}, 0, {});
  const by = Object.fromEntries(s.tiles.map(t => [t.id, t]));
  assert.equal(by.brakes.value, '3');
  assert.equal(by.films.value, '2');
  assert.match(by.films.basis, /2 小时/);
  assert.equal(by.episodes.value, '10');
  assert.match(by.episodes.basis, /24 分钟/);
  assert.ok(s.tiles.length <= 3);
  const text = JSON.stringify(s);
  assert.doesNotMatch(text, /MB|省流|电量|首歌|页书/);
});

test('本周记录: each line appears only when its data exists, with real figures', () => {
  assert.deepEqual(D.computeWeekNotes({days: [], hours: Array(24).fill(0), ups: [], brakes: 0}), []);
  assert.deepEqual(D.computeWeekNotes(null), []);

  const rec = {
    days: [
      {key: '2026-12-14', seconds: 3600, hours: hoursWith({20: 3600})},
      {key: '2026-12-15', seconds: 5400, hours: hoursWith({21: 1800, 23: 1800, 0: 1800})},
      {key: '2026-12-16', seconds: 0, hours: Array(24).fill(0)},
      {key: '2026-12-17', seconds: 600, hours: hoursWith({9: 600})}
    ],
    hours: hoursWith({20: 3600, 21: 1800, 23: 1800, 0: 1800, 9: 600}),
    ups: [{name: '某UP', seconds: 4200}, {name: '另一个', seconds: 100}],
    brakes: 2
  };
  const by = Object.fromEntries(D.computeWeekNotes(rec).map(n => [n.id, n]));
  assert.equal(by.longest.value, '90 分钟');
  assert.match(by.longest.detail, /周二 · 12月15日/);
  assert.equal(by.up.value, '某UP');
  assert.equal(by.up.detail, '70 分钟');
  assert.equal(by.up.ups, true);
  assert.equal(by.late.value, '0:00–1:00'); // 0 o'clock counts as later than 23
  assert.equal(by.early.value, '2 / 3 天'); // 3 days with viewing; only 12-15 has seconds at 23:00
  assert.equal(by.brakes.value, '2 次');

  const sparse = D.computeWeekNotes({days: [{key: '2026-12-14', seconds: 600, hours: hoursWith({9: 600})}], hours: hoursWith({9: 600}), ups: [], brakes: 0}).map(n => n.id);
  assert.deepEqual(sparse, ['longest', 'late', 'early']);
});

test('presets: at most 3, write only uiTheme / accentMode / accentTheme, and round-trip', () => {
  assert.ok(D.SCENE_PRESETS.length <= 3);
  assert.deepEqual(D.SCENE_PRESETS.map(p => p.id), ['daylight', 'cinema', 'system']);
  assert.equal(D.resolveScenePreset('neon'), null);
  for (const p of D.SCENE_PRESETS) {
    const r = D.resolveScenePreset(p.id);
    for (const k of Object.keys(r.settings)) assert.ok(['uiTheme', 'accentMode', 'accentTheme'].includes(k), k);
    assert.equal(D.matchScenePreset(r.settings), p.id);
    if (r.settings.accentTheme) {
      r.settings.accentTheme.light.dots[0].h = 999;
      assert.notEqual(D.SCENE_PRESETS.find(x => x.id === p.id).settings.accentTheme.light.dots[0].h, 999);
    }
  }
  assert.equal(D.matchScenePreset({uiTheme: 'light', accentMode: 'auto'}), null);
  assert.equal(D.matchScenePreset({uiTheme: 'system', accentMode: 'auto'}), 'system');
  assert.equal(D.matchScenePreset({uiTheme: undefined, accentMode: 'auto'}), 'system');
  const src = fs.readFileSync(path.join(__dirname, '../ui/studio-delight-core.js'), 'utf8');
  assert.doesNotMatch(src, /slateEnabled|sceneMode|glassIntensity/);
});

test('accent PRESETS: six originals plus two non-neon additions, all valid OKLCH', () => {
  const names = A.PRESETS.map(p => p[0]);
  assert.deepEqual(names, ['晨雾', '樱粉', '薄荷', '落日', '极光', '墨', '落日琥珀', '抹茶雾绿']);
  for (const [name, dots] of A.PRESETS) {
    for (const dark of [false, true]) {
      const pal = A.palette({dots, int: 1, grain: 0.5}, dark);
      assert.match(pal['--sl-amb-accent'], /^oklch\(/, name);
    }
  }
  // the presets' accent dots are the accent.js palettes
  for (const p of D.SCENE_PRESETS) {
    const dots = p.settings.accentTheme && p.settings.accentTheme.light.dots;
    if (dots) assert.ok(A.PRESETS.some(([, d]) => d.length === dots.length && d.every((x, i) => x.h === dots[i].h && x.c === dots[i].c)), p.id);
  }
});

test('sparklinePoints: valid SVG paths scaled to the largest day', () => {
  const sp = D.sparklinePoints([0, 600, 1200, 300, 1800, 900, 1500], 78, 28, 4);
  assert.equal(sp.points.length, 7);
  assert.match(sp.linePath, /^M0,/);
  assert.match(sp.areaPath, /Z$/);
  assert.equal(sp.max, 1800);
});

test('daily ring: quota spread over 7 days, else the mean of the 7 days before', () => {
  const q = D.computeDaySummary(1800, [0, 0, 0, 0, 0, 0, 0], {focusEnabled: true, focusWeeklyHours: 7});
  assert.equal(q.target.kind, 'quota');
  assert.equal(q.progress, 0.5); // 7 h / 7 = 1 h a day
  const a = D.computeDaySummary(1800, [3600, 3600, 3600, 3600, 3600, 3600, 3600], {});
  assert.equal(a.target.kind, 'avg');
  assert.equal(a.pct, 50);
  assert.equal(D.computeDaySummary(1800, [0, 0, 0, 0, 0, 0, 0], {}).hasFill, false);
});

test('page files: no glass-intensity control, no neon preset or accent, no blur blobs or glow, MV3-safe HTML', () => {
  const ui = path.join(__dirname, '../ui');
  const read = f => fs.readFileSync(path.join(ui, f), 'utf8');
  for (const f of ['options.js', 'options.html', 'popup.js', 'popup.html', 'report.js', 'report.html', 'common.css', 'report.css']) {
    assert.doesNotMatch(read(f), /glassIntensity|btrGlass|data-btr-glass|stage-ambient/, f);
  }
  assert.doesNotMatch(read('popup.html'), /quick-preset|popupPresetPills/);
  assert.doesNotMatch(read('popup.js'), /slateEnabled|sceneMode:'study'/);
  assert.doesNotMatch(read('common.css') + read('report.css'), /drop-shadow\(0 0 /);
  for (const file of ['report.html', 'popup.html', 'options.html']) {
    const html = read(file);
    for (const m of html.matchAll(/<script\b([^>]*)>/gi)) assert.match(m[1], /\bsrc=/i, file + ' must not have inline <script>');
    assert.doesNotMatch(html, /\bon[a-z]+\s*=/i, file + ' must not have inline event handlers');
  }
  // weights stay on 400 / 500 / 600 in the sections this feature owns
  const css = read('common.css');
  const own = css.slice(css.indexOf('Popup 今日观看'));
  for (const m of own.matchAll(/font-weight:(\d+)/g)) assert.ok(['400', '500', '600'].includes(m[1]), m[0]);
  for (const m of own.matchAll(/font-size:(\d+(?:\.\d+)?)px/g)) assert.ok(+m[1] >= 11, m[0]);
});
