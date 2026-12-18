'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const D = require('../ui/studio-delight-core.js');
const A = require('../src/accent.js');

test('ringGeometry: circumference, dashOffset, overflow, and safe clamping', () => {
  const zero = D.ringGeometry(0, 50, 10);
  assert.equal(zero.radius, 50);
  assert.equal(zero.strokeWidth, 10);
  assert.equal(zero.circumference, 314.2);
  assert.equal(zero.dashOffset, 314.2);
  assert.equal(zero.pct, 0);
  assert.equal(zero.complete, false);

  const half = D.ringGeometry(0.5, 50, 10);
  assert.equal(half.dashOffset, 157.1);
  assert.equal(half.angleDeg, 180);
  assert.equal(half.complete, false);

  const full = D.ringGeometry(1, 50, 10);
  assert.equal(full.dashOffset, 0);
  assert.equal(full.pct, 100);
  assert.equal(full.complete, true);

  const over = D.ringGeometry(1.35, 50, 10);
  assert.equal(over.dashOffset, 0);
  assert.equal(over.pct, 135);
  assert.ok(over.overflow > 0.3 && over.overflow < 0.4);
  assert.equal(over.complete, true);

  const junk = D.ringGeometry('bad', -5, 0);
  assert.equal(junk.radius, 1);
  assert.equal(junk.pct, 0);
});

test('estimateSavings & computeActivityRings: reflects real watch stats, brakes, strategy, and night hours', () => {
  const hours = Array(24).fill(0);
  hours[21] = 3600;
  hours[22] = 3600;
  hours[1] = 600; // 10 min late night out of 130 min (~7.7%)
  const week = {
    seconds: 7800,
    videos: 14,
    brakes: 2,
    activeDays: 5,
    hours,
    ups: [{mid: '1', name: 'A', seconds: 3000}, {mid: '2', name: 'B', seconds: 2500}, {mid: '3', name: 'C', seconds: 2300}]
  };
  const prev = {seconds: 10800};

  const estAuto = D.estimateSavings(week, {enabled: true, strategy: 'auto', sbEnabled: true});
  const estEco = D.estimateSavings(week, {enabled: true, strategy: 'economy', sbEnabled: true});
  const estNoSb = D.estimateSavings(week, {enabled: true, strategy: 'auto', sbEnabled: false});

  assert.ok(estAuto.savedMB > 90);
  assert.ok(estEco.savedMB > estAuto.savedMB, 'economy strategy estimates higher bandwidth savings');
  assert.ok(estAuto.reclaimedSeconds > estNoSb.reclaimedSeconds, 'sponsorblock adds reclaimed seconds');
  assert.ok(estAuto.nightRatio < 0.1);
  assert.ok(estAuto.healthyRatio > 0.9);

  const rings = D.computeActivityRings(week, prev, {enabled: true, strategy: 'auto', sbEnabled: true});
  assert.equal(rings.length, 3);
  assert.deepEqual(rings.map(r => r.id), ['efficiency', 'bandwidth', 'focus']);
  for (const r of rings) {
    assert.ok(r.label.length > 0);
    assert.ok(r.pct > 0);
    assert.match(r.colorStart, /^#[0-9a-f]{6}$/i);
  }

  const emptyRings = D.computeActivityRings({seconds: 0, videos: 0, brakes: 0, activeDays: 0}, null, {});
  assert.deepEqual(emptyRings.map(r => r.pct), [0, 0, 0]);
});

test('computeFunEquivalents: produces 4 localized equivalents backed by stats', () => {
  const week = {seconds: 14400, videos: 20, brakes: 3, activeDays: 6, hours: Array(24).fill(600)};
  const items = D.computeFunEquivalents(week, {enabled: true, strategy: 'economy', sbEnabled: true});
  assert.equal(items.length, 4);
  assert.deepEqual(items.map(i => i.id), ['films', 'songs', 'focus', 'energy']);
  for (const item of items) {
    assert.ok(item.title && item.unit && item.subtitle);
    assert.notEqual(item.value, '0');
  }
});

test('computeAchievements: unlocks badges accurately and ranks topBadge by tier', () => {
  const empty = D.computeAchievements({seconds: 0, videos: 0, brakes: 0, activeDays: 0, ups: [], hours: Array(24).fill(0)}, {});
  assert.equal(empty.unlockedCount, 0);
  assert.equal(empty.totalCount, 6);

  const hours = Array(24).fill(0);
  hours[20] = 10800;
  const rich = D.computeAchievements({
    seconds: 10800,
    videos: 15,
    brakes: 2,
    activeDays: 4,
    hours,
    ups: [{mid: '1', name: 'UP1', seconds: 4000}, {mid: '2', name: 'UP2', seconds: 3800}, {mid: '3', name: 'UP3', seconds: 3000}]
  }, {enabled: true, strategy: 'economy', sbEnabled: true});

  assert.equal(rich.unlockedCount, 6);
  assert.equal(rich.topBadge.id, 'curator');
  assert.equal(rich.topBadge.tier, 'platinum');

  // Late-night viewer fails early-bird
  const nightHours = Array(24).fill(0);
  nightHours[2] = 3600;
  const owl = D.computeAchievements({seconds: 3600, videos: 4, brakes: 0, activeDays: 1, hours: nightHours, ups: []}, {});
  const earlyBird = owl.badges.find(b => b.id === 'early-bird');
  assert.equal(earlyBird.unlocked, false);
});

test('SCENE_PRESETS, resolveScenePreset & matchScenePreset: all 4 presets resolve cleanly and round-trip', () => {
  assert.deepEqual(D.SCENE_PRESETS.map(p => p.id), ['daylight', 'cinema', 'neon', 'study']);
  assert.equal(D.resolveScenePreset('unknown'), null);

  for (const p of D.SCENE_PRESETS) {
    const resolved = D.resolveScenePreset(p.id);
    assert.ok(resolved);
    assert.equal(D.matchScenePreset(resolved.settings), p.id);
    // Cloned accentTheme should not mutate the frozen preset
    resolved.settings.accentTheme.light.dots[0].h = 999;
    assert.notEqual(D.SCENE_PRESETS.find(x => x.id === p.id).settings.accentTheme.light.dots[0].h, 999);
  }

  assert.equal(D.matchScenePreset({uiTheme: 'system', glassIntensity: 'frosted', accentMode: 'auto'}), null);
});

test('GLASS_INTENSITIES & normalizeGlassIntensity', () => {
  assert.deepEqual(Object.keys(D.GLASS_INTENSITIES), ['clear', 'frosted', 'thick']);
  assert.equal(D.normalizeGlassIntensity('clear'), 'clear');
  assert.equal(D.normalizeGlassIntensity('thick'), 'thick');
  assert.equal(D.normalizeGlassIntensity('frosted'), 'frosted');
  assert.equal(D.normalizeGlassIntensity('invalid'), 'frosted');
  assert.equal(D.normalizeGlassIntensity(null), 'frosted');
});

test('sparklinePoints: builds valid SVG line and area paths', () => {
  const sp = D.sparklinePoints([0, 600, 1200, 300, 1800, 900, 1500], 78, 28, 4);
  assert.equal(sp.points.length, 7);
  assert.match(sp.linePath, /^M0,/);
  assert.match(sp.areaPath, /Z$/);
  assert.equal(sp.max, 1800);
});

test('accent PRESETS: includes all 4 new curated palettes with valid OKLCH outputs', () => {
  const names = A.PRESETS.map(p => p[0]);
  for (const expected of ['晨雾', '樱粉', '薄荷', '落日', '极光', '墨', '暮光紫', '赛博青', '落日琥珀', '抹茶雾绿']) {
    assert.ok(names.includes(expected), 'missing preset ' + expected);
  }
  for (const [name, dots] of A.PRESETS) {
    for (const dark of [false, true]) {
      const pal = A.palette({dots, int: 1, grain: 0.5}, dark);
      assert.match(pal['--sl-amb-accent'], /^oklch\(/, name);
      assert.match(pal['--sl-amb-ink'], /^oklch\(/, name);
    }
  }
});

test('Chrome MV3 CSP compliance: UI HTML files have no inline scripts or inline event handlers', () => {
  const uiDir = path.join(__dirname, '../ui');
  for (const file of ['report.html', 'popup.html', 'options.html']) {
    const html = fs.readFileSync(path.join(uiDir, file), 'utf8');
    // No <script> without src attribute
    const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)];
    for (const m of scripts) {
      assert.match(m[1], /\bsrc=/i, file + ' must not have inline <script>');
    }
    // No inline on*="..." handlers
    assert.doesNotMatch(html, /\bon[a-z]+\s*=/i, file + ' must not have inline event handlers');
  }
});
