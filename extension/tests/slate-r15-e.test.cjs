'use strict';
// r15 · workstream E: list pages hand the cover to the player, the palette's two panes, press and success feedback.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
const boot = read('slate-boot.js'), material = read('slate-material.js'), palette = read('slate-palette.js');

test('list pages on www hand over like the homepage; players and other origins do not', () => {
  const src = /const LIST = (\/.*\/i);/.exec(boot);
  assert.ok(src, 'slate-boot.js names the list pages');
  const LIST = eval(src[1]);
  for (const p of ['/v/popular/all', '/v/popular/rank/all', '/v/popular/weekly', '/history', '/watchlater/list', '/account/history', '/c/douga/', '/anime/'])
    assert.ok(LIST.test(p), p + ' hands over');
  for (const p of ['/', '/video/BV1xx411c7mD', '/list/watchlater', '/bangumi/play/ep1', '/festival/x', '/medialist/play/1', '/read/cv1'])
    assert.ok(!LIST.test(p), p + ' keeps its own navigation');
  // Only once slate-material.js has adopted the sheet rules for those pages: without them the copy would stay hidden.
  assert.match(boot, /kind === 'other' && !!ui\?\.effects\?\.listFlight && LIST\.test\(path\(\)\)/);
  // r15 integration: set while 场记 is on; turned off with it, together with the sheet.
  assert.match(material, /ui\.effects\.listFlight = on/);
  // Every entry of the hand-over follows the one predicate, and the homepage's Back data is written by the homepage only.
  for (const at of ["document.addEventListener('pointerdown'", "document.addEventListener('pointerover'", "addEventListener('click'"]) {
    const i = boot.indexOf(at);
    assert.ok(i > 0 && /!flies\(\)/.test(boot.slice(i, i + 260)), at + ' is gated on flies()');
  }
  assert.match(boot, /if \(flies\(\) && held && heldFrom && VIDEO_LINK\.test\(to\) && moving\(\)\)/);
  assert.match(boot, /if \(at\.w && kind === 'home'\) sessionStorage\.setItem\(RETURN/);
});

test('the list pages\' sheet rules: the homepage\'s, keyed on other pages, with the reduced-motion and forced-colours paths', () => {
  for (const part of ['#btr-slate-scrim{display:block;position:fixed', '#btr-slate-held{display:block;visibility:hidden', '#btr-slate-held[data-btr-ready]{visibility:visible}',
    '[data-btr-leaving=still] #btr-slate-held{animation:none}', '[data-btr-leaving=still] #btr-slate-scrim{animation:sl-vt-in', '@media (forced-colors:active)'])
    assert.ok(material.includes(part), part);
  // Adopted at idle with the material, not injected with every page (perf budget).
  assert.match(material, /new CSSStyleSheet\(\)/);
  assert.match(material, /document\.adoptedStyleSheets = \[\.\.\.document\.adoptedStyleSheets, later\]/);
});

test('press and success: scale only, from where the press left it, and nothing under reduced motion', () => {
  const press = material.slice(material.indexOf('function press(e)'), material.indexOf('function letGo()'));
  assert.match(press, /if \(!moving\(\)/, 'reduced motion or 场记 motion off: no press');
  assert.match(press, /e\.pointerType === 'touch'/);
  assert.match(press, /\{scale: 1\}, \{scale: depth\}/, 'the independent scale property, never B 站\'s transform');
  assert.match(press, /1 - Math\.min\(\.06, 2\.2 \/ big\)/, 'larger controls sink less');
  const depth = big => 1 - Math.min(.06, 2.2 / big);
  assert.ok(depth(36) <= .94 + 1e-9 && depth(300) > .99, 'a 36px button .94, a 300px rail card above .99');
  const letGo = material.slice(material.indexOf('function letGo()'), material.indexOf('const armed'));
  assert.match(letGo, /getComputedStyle\(p\.node\)\.scale/, 'the release starts from the live scale');
  assert.match(letGo, /SPRING/);
  const bloom = material.slice(material.indexOf('function bloom(node)'), material.indexOf('let touching'));
  assert.match(bloom, /if \(!moving\(\) \|\| document\.hidden\) return;/);
  assert.match(bloom, /ring\.remove\(\)/, 'the bloom leaves nothing behind');
  // The success bloom answers a press, never a state the page loaded with.
  assert.match(material, /if \(on && !was\) \{ armed\.delete\(target\); bloom\(target\); \}/);
});

test('recede: the page comes back only when the last sheet that asked lets go', () => {
  const recede = material.slice(material.indexOf('function recede('), material.indexOf('function scalePicture('));
  assert.match(recede, /if \(show\) receding\.add\(owner\); else receding\.delete\(owner\);/);
  assert.match(recede, /if \(!show && receding\.size\) return;/);
});

test('the palette: two panes on a wide window, one width while typing, ↑↓ inside a pane, ←→ across at the field\'s end', () => {
  assert.match(palette, /matchMedia\('\(min-width: 980px\) and \(min-height: 520px\)'\)/);
  assert.match(palette, /@media \(min-width:980px\) and \(min-height:520px\)\{dialog\{width:min\(880px,calc\(100vw - 48px\)\)\}\}/);
  assert.match(palette, /const sideOf = row => \(row\?\.group === 'cmd' \? 1 : 0\);/);
  assert.match(palette, /scope === 'all' && !asking && WIDE\.matches/);
  assert.match(palette, /input\.selectionStart === input\.value\.length && input\.selectionEnd === input\.value\.length/);
  assert.match(palette, /@media \(prefers-reduced-motion:reduce\)\{dialog\[data-motion\]\[data-split\] \.pane\{animation:none\}\}/);
  // step(): the next row on the same side, wrapping inside it.
  const rows = [{group: 'search'}, {group: 'cmd'}, {group: 'recent'}, {group: 'cmd'}, {group: 'recent'}];
  const sideOf = row => (row?.group === 'cmd' ? 1 : 0);
  const next = (active, dir) => { const n = rows.length, side = sideOf(rows[active]); for (let k = 1; k <= n; k++) { const j = (((active + dir * k) % n) + n) % n; if (sideOf(rows[j]) === side) return j; } return active; };
  assert.equal(next(0, 1), 2); assert.equal(next(2, 1), 4); assert.equal(next(4, 1), 0); assert.equal(next(1, 1), 3); assert.equal(next(1, -1), 3);
  const src = palette.slice(palette.indexOf('function step(dir)'), palette.indexOf('function cross(side)'));
  assert.match(src, /\(\(\(active \+ dir \* k\) % n\) \+ n\) % n/);
});

test('to a list page on www: the designed cross-fade (late) instead of a hard cut; the video page keeps its own flights', () => {
  const swap = boot.slice(boot.indexOf("addEventListener('pageswap'"), boot.indexOf('/* ---------- video page: the cover lands'));
  assert.ok(swap.includes("if (kind !== 'watch' && kindOf(to) === 'other' && moving() && !held) return;"));
  assert.ok(swap.indexOf("kindOf(to) === 'other'") > swap.indexOf("kindOf(to) === 'home'"), 'after the video → homepage flight');
  const reveal = boot.slice(boot.indexOf('function reveal(e)'), boot.indexOf('function directWell()'));
  assert.ok(reveal.includes("if (vt && kind === 'other' && moving() && /^(home|other)$/.test(kindOf(navigation?.activation?.from?.url || ''))) { vtMark('late'); return vt.finished.finally(() => once(unname)); }"));
});
