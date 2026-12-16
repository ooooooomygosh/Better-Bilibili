const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../src/slate-browse.css'), 'utf8');
const r15 = css.slice(css.indexOf('Round 15 · workflow B'));
const js = fs.readFileSync(path.join(__dirname, '../src/slate-browse.js'), 'utf8');

test('r15-b: the browse polish block exists and braces are balanced', () => {
  assert.ok(r15.length > 0, 'round 15 block missing');
  let depth = 0;
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    assert.ok(depth >= 0, 'unexpected closing brace');
  }
  assert.equal(depth, 0, 'unbalanced braces');
});

test('r15-b: shared tokens fall back, since browse pages may not load slate.css', () => {
  for (const m of r15.matchAll(/var\((--sl-[a-z0-9-]+)([^)]*)\)/g)) {
    assert.ok(m[2].trim().startsWith(','), m[1] + ' is used without a fallback');
  }
});

test('r15-b: transitions never animate layout', () => {
  for (const m of r15.matchAll(/transition(?:-property)?:([^;}]+);/g)) {
    assert.ok(!/\b(?:width|height|top|left|right|bottom|margin|padding|inset|all)\b/.test(m[1]), 'layout property in a transition: ' + m[1]);
  }
});

test('r15-b: hover movement only applies while surface motion is on', () => {
  const lines = r15.replace(/\/\*[\s\S]*?\*\//g, '').split('\n');
  lines.forEach((line, i) => {
    if (!/:hover/.test(line) || !/\{[^}]*(?:translate|scale):/.test(line)) return;
    if (/translate:none/.test(line)) return;
    assert.ok(line.includes('data-btr-surface-motion'), 'ungated hover movement at round-15 line ' + (i + 1) + ': ' + line.trim());
  });
});

test('r15-b: entrance and panel animations sit under the motion scope', () => {
  for (const m of r15.matchAll(/(.*)\b\{[^}]*animation:btr-b-(?:rise|panel|fade)/g)) {
    const upTo = r15.slice(0, m.index + m[0].length);
    const open = upTo.lastIndexOf(':scope[data-btr-surface-motion] {');
    assert.ok(m[1].includes('data-btr-surface-motion') || (open >= 0 && (m[1].trim().startsWith('&') || m[1].trim() === '')), 'ungated animation: ' + m[1].trim());
  }
});

test('r15-b: glass panels fall back to solid under reduced transparency and forced colours', () => {
  assert.match(r15, /prefers-reduced-transparency:reduce/);
  assert.match(r15, /forced-colors:active/);
});

test('r15-b: the decorator only adds its own nodes and attributes, and never navigates', () => {
  assert.doesNotMatch(js, /location\.(?:href|assign|replace)|history\.pushState|View ?Transition/i);
  const created = [...js.matchAll(/createElement\('([a-z]+)'\)/g)].map(m => m[1]);
  for (const tag of created) assert.ok(['div', 'span'].includes(tag), 'unexpected element ' + tag);
  assert.match(js, /btr-b-thumb/);
  assert.match(js, /btr-b-rowhi/);
});

test('r15-b: arrow keys hand the search highlight back from the pointer', () => {
  assert.match(js, /e\.key !== 'ArrowDown' && e\.key !== 'ArrowUp'/);
  assert.match(js, /hoverRow\.delete\(box\)/);
});
