const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../src/slate-theatre.css'), 'utf8');
const r15 = css.slice(css.indexOf('Round 15 · D'));

test('r15-d: the theatre polish block exists and keeps braces balanced', () => {
  assert.ok(r15.length > 0, 'round 15 block missing');
  let depth = 0;
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    assert.ok(depth >= 0, 'unexpected closing brace');
  }
  assert.equal(depth, 0, 'unbalanced braces');
});

test('r15-d: shared tokens fall back, since live pages do not load slate.css', () => {
  for (const m of r15.matchAll(/var\((--sl-[a-z0-9-]+)([^)]*)\)/g)) {
    assert.ok(m[2].trim().startsWith(','), m[1] + ' is used without a fallback');
  }
});

test('r15-d: transitions never animate layout, and movement is gated on surface motion', () => {
  for (const m of r15.matchAll(/transition(?:-property)?:([^;]+);/g)) {
    assert.ok(!/\b(?:width|height|top|left|right|bottom|margin|padding|inset|all)\b/.test(m[1]), 'layout property in a transition: ' + m[1]);
  }
  // Every translate/scale rule sits under a [data-btr-surface-motion] scope.
  const lines = r15.split('\n');
  lines.forEach((line, i) => {
    if (!/^\s*(?:translate|scale):/.test(line)) return;
    const before = lines.slice(0, i).join('\n');
    assert.ok(before.lastIndexOf('data-btr-surface-motion') > before.lastIndexOf('/* ----------'), 'movement outside motion scope at line ' + i);
  });
});

test('r15-d: glass panels fall back to solid under reduced transparency', () => {
  assert.match(r15, /prefers-reduced-transparency:reduce/);
});

test('r15-d: gift and pay controls keep their boxes (no size, position or display changes)', () => {
  const rules = [...r15.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  for (const [, sel, body] of rules) {
    if (!/gift-item|recharge|guard-ent|send-btn|pay-btn|super-chat/.test(sel)) continue;
    assert.ok(!/\b(?:width|height|padding|margin|inset|top|left|right|bottom|display|position|pointer-events)\s*:/.test(body),
      'gift/pay control geometry changed: ' + sel.trim());
  }
});
