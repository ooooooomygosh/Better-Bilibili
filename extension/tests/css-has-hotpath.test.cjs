const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/* Blink re-checks every :has() anchor above an element whenever something on that element changes that some :has()
 * argument mentions. B 站's player writes inline styles ~20 times a second (the progress bar) and switches classes on
 * each danmaku, so [style…] or [class…] inside any :has() re-styles the whole player several times a frame. */
const dir = path.join(__dirname, '../src');
const sheets = fs.readdirSync(dir).filter(f => f.endsWith('.css'));

function hasArguments(css) {
  const out = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (let i = clean.indexOf(':has('); i !== -1; i = clean.indexOf(':has(', i + 5)) {
    let depth = 1, j = i + 5;
    while (depth && j < clean.length) { if (clean[j] === '(') depth++; else if (clean[j] === ')') depth--; j++; }
    out.push(clean.slice(i + 5, j - 1));
  }
  return out;
}

// The live room's ranking panel sits beside the chat, outside any player and any :has() anchor holding one (a busy
// room measured the same style time with and without the extension).
const ALLOWED = new Set(['slate-theatre.css: .rank-list-content,[class*="expand"]']);

test('no :has() argument names the style or class attribute', () => {
  for (const file of sheets) {
    for (const arg of hasArguments(fs.readFileSync(path.join(dir, file), 'utf8'))) {
      if (ALLOWED.has(`${file}: ${arg}`)) continue;
      assert.doesNotMatch(arg, /\[\s*(?:style|class)\s*[~|^$*]?=/, `${file}: :has(${arg.slice(0, 80)})`);
    }
  }
});

test('the region notice and the folded parts are read by script, not by :has()', () => {
  const theatre = fs.readFileSync(path.join(dir, 'slate-theatre.css'), 'utf8');
  assert.match(theatre, /:scope\[data-btr-area-limit\] \.home-container:not\(\.player-mode-webfullscreen\) \.plp-player \{/);
  assert.match(fs.readFileSync(path.join(dir, 'slate-surface.js'), 'utf8'), /data-btr-area-limit/);
  const watch = fs.readFileSync(path.join(dir, 'slate-watch.css'), 'utf8');
  assert.match(watch, /\.multi-p:not\(\[data-btr-sl-fold\]\):has\(>\.page-list \.active\)>\.simple-base-item\.head\{/);
  assert.match(fs.readFileSync(path.join(dir, 'slate-watch.js'), 'utf8'), /toggleAttribute\('data-btr-sl-fold'/);
});
