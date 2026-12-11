'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../src/accent.js');

function oklchToLum(s) {
  const m = /oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/.exec(s); const L = +m[1], C = +m[2], h = +m[3] * Math.PI / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + .3963377774 * a + .2158037573 * b) ** 3, mm = (L - .1055613458 * a - .0638541728 * b) ** 3, ss = (L - .0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * mm + .2309699292 * ss, -1.2684380046 * l + 2.6097574011 * mm - .3413193965 * ss, -.0041960863 * l - .7034186147 * mm + 1.707614701 * ss]
    .map(v => Math.min(1, Math.max(0, v)));
  return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
}
const hexLum = h => { const v = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
const ratio = (x, y) => (Math.max(x, y) + .05) / (Math.min(x, y) + .05);

test('custom palette: the same five variables the cover path writes, plus intensity and grain', () => {
  const p = A.palette({dots: [{h: 30, c: 1}, {h: 200, c: .5}]}, false);
  for (const k of ['--sl-amb-accent', '--sl-amb-ink', '--sl-amb-c1', '--sl-amb-c2', '--sl-amb-c3', '--sl-amb-int', '--sl-grain']) assert.ok(p[k], k);
  assert.match(p['--sl-amb-c3'], / 200\)$/, 'a missing third dot repeats the second');
});
test('OKLCH clamp: every hue and chroma keeps the ink at AA (4.5:1) on the tinted canvas, both themes', () => {
  for (let h = 0; h < 360; h += 15) for (const c of [0, .5, 1]) {
    const lt = A.palette({dots: [{h, c}]}, false)['--sl-amb-ink'], dk = A.palette({dots: [{h, c}]}, true)['--sl-amb-ink'];
    assert.ok(ratio(oklchToLum(lt), hexLum('#efeeeb')) >= 4.5, 'light ' + lt);
    assert.ok(ratio(oklchToLum(dk), hexLum('#151518')) >= 4.5, 'dark ' + dk);
  }
});
test('normalize: junk in storage becomes a usable palette; at most three dots; ranges clamped', () => {
  const n = A.normalize({light: {dots: [{h: 400, c: 9}, {h: -30, c: -1}, {h: 1, c: .1}, {h: 2, c: .2}], int: 99, grain: -3}, dark: 'x'});
  assert.strictEqual(n.light.dots.length, 3);
  assert.deepStrictEqual(n.light.dots[0], {h: 40, c: 1});
  assert.deepStrictEqual(n.light.dots[1], {h: 330, c: 0});
  assert.strictEqual(n.light.int, 1.6); assert.strictEqual(n.light.grain, 0);
  assert.ok(n.dark.dots.length >= 1);
});
test('theme picker: lazy (need bundle + web-accessible, never in content_scripts), keyboard and screen-reader wiring', () => {
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8'));
  assert.ok(!man.content_scripts.some(c => c.js && c.js.includes('src/theme-picker.js')));
  assert.ok(man.web_accessible_resources.some(w => w.resources.includes('src/theme-picker.js')));
  assert.match(fs.readFileSync(path.join(__dirname, '../src/need.js'), 'utf8'), /'theme-picker': Object\.freeze\(\['src\/theme-picker\.js'\]\)/);
  const s = fs.readFileSync(path.join(__dirname, '../src/theme-picker.js'), 'utf8');
  assert.match(s, /setAttribute\('role', 'slider'\)/); assert.match(s, /aria-valuetext/); assert.match(s, /ArrowLeft[\s\S]*ArrowUp/);
  assert.match(s, /chrome\.storage\.sync\.set\(\{accentMode: mode, accentTheme: theme\}\)/);
  assert.match(s, /prefers-reduced-motion/); assert.match(s, /prefers-reduced-transparency/); assert.match(s, /forced-colors/);
});
test('the cover path steps aside for a custom palette (one rendering path)', () => {
  const w = fs.readFileSync(path.join(__dirname, '../src/slate-watch.js'), 'utf8');
  assert.match(w, /data-btr-accent/);
});
