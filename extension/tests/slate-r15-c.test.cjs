'use strict';
// Round 15, workstream C: the library (space, follow, fav, history, later, activity)
// and reading (article, reader, opus) sheets.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '../src');
const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
const strip = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const library = strip(read('slate-library.css'));
const reader = strip(read('slate-reader.css'));
const slate = read('slate.css');

// The block that a selector or at-rule prelude opens, up to its matching brace.
function block(css, at) {
  const open = css.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error('unbalanced block at ' + at);
}
const balanced = css => [...css].reduce((d, c) => (d < 0 ? d : d + (c === '{') - (c === '}')), 0) === 0;

test('C sheets: balanced, scoped to their routes, keyframes outside @scope', () => {
  for (const [name, css] of [['library', library], ['reader', reader]]) {
    assert.ok(balanced(css), name + ' braces balance');
    assert.match(css, /^\s*@scope \(/, name + ' starts with its route scope');
    const scope = block(css, css.indexOf('@scope'));
    assert.doesNotMatch(scope, /@keyframes/, name + ': keyframes live at the top level, never inside @scope');
  }
  assert.match(library, /\[data-btr-surface=space\][\s\S]*\[data-btr-surface=activity\]/);
  assert.match(reader, /\[data-btr-surface=article\],\[data-btr-surface=reader\],\[data-btr-surface=opus\]/);
});

test('C motion reuses the slate curves, with the same fallback values off www', () => {
  const value = name => slate.match(new RegExp('--' + name + ':(linear\\([^)]*\\)|cubic-bezier\\([^)]*\\))'))[1];
  const lib = name => library.match(new RegExp('--lib-' + name + ':var\\((--[\\w-]+),((?:linear|cubic-bezier)\\([^)]*\\))\\)'));
  const ease = lib('ease'), spring = lib('spring'), exit = lib('exit');
  assert.equal(ease[1], '--sl-ease-out');
  assert.equal(ease[2], value('sl-spring-smooth'), 'the smooth spring --sl-ease-out resolves to');
  assert.equal(spring[1], '--sl-ease-glass');
  assert.equal(spring[2], value('sl-ease-glass'));
  assert.equal(exit[1], '--sl-ease-in');
  assert.equal(exit[2], value('sl-ease-in'));
  assert.doesNotMatch(library, /var\(--btr-page-(?:ease|spring)\)/, 'no second set of page curves');
});

test('C animations: transform and opacity only, and only while motion is on', () => {
  for (const [name, css] of [['library', library], ['reader', reader]]) {
    for (const m of css.matchAll(/@keyframes ([\w-]+)/g)) {
      const props = block(css, m.index).match(/[\w-]+(?=:)/g);
      for (const p of props) assert.ok(['opacity', 'translate', 'scale', 'transform'].includes(p), name + ' ' + m[1] + ' animates ' + p);
    }
    // Every animation sits in the motion block, except the scroll-linked reading line.
    const motion = [...css.matchAll(/:scope\[data-btr-surface-motion\][^{]*\{/g)].map(m => block(css, m.index)).join('\n');
    const all = (css.match(/animation:[^;}]+/g) || []);
    const inMotion = (motion.match(/animation:[^;}]+/g) || []);
    const outside = all.filter(a => !inMotion.includes(a));
    assert.deepEqual(outside.filter(a => !/btr-read-progress/.test(a)), [], name + ': autonomous animation outside the motion block');
  }
  assert.match(reader, /animation-timeline:scroll\(root block\)/, 'reading progress is scroll-driven, no listener');
  assert.match(reader, /@supports \(animation-timeline:scroll\(\)\)/);
  // New transitions never move layout. The space tab cursor is placed by the site with left and width.
  for (const t of library.match(/transition:[^;}]+/g)) {
    if (/^transition:left var\(--btr-page-dur-snappy/.test(t)) continue;
    assert.doesNotMatch(t, /\b(?:width|height|top|left|margin|padding)\b/, t);
  }
});

test('C hover matches the feed lift and uses the shared movement tokens', () => {
  assert.match(library, /--lib-lift:var\(--sl-move-lift,-6px\)/);
  assert.match(library, /--lib-grow:var\(--sl-scale-grow,1\.025\)/);
  assert.match(library, /--lib-zoom:var\(--sl-scale-zoom,1\.04\)/);
  assert.match(slate, /--sl-move-lift:-6px;/);
  assert.match(slate, /--sl-scale-grow:1\.025;/);
  assert.match(slate, /--sl-scale-zoom:1\.04;/);
  assert.match(library, /\.bili-video-card:hover \.bili-video-card__cover \{\s*translate:0 var\(--lib-lift\);scale:var\(--lib-grow\);box-shadow:var\(--lib-raise\)/);
});

test('C feed: one magazine sheet that never clips post menus, eyebrows by card type', () => {
  // The sheet appears only once posts are in, so an empty or loading feed shows no stray strip.
  const sheet = block(library, library.indexOf('#app .bili-dyn-list__items:has(> .bili-dyn-list__item) {padding'));
  assert.doesNotMatch(sheet, /overflow/);
  assert.doesNotMatch(library, /#app \.bili-dyn-list__items \{/);
  assert.match(library, /\.bili-dyn-list__item \+ \.bili-dyn-list__item::before \{[^}]*pointer-events:none/);
  const kinds = [...library.matchAll(/#app \.bili-dyn-item(?::has\(([^{]+)\))? \{--lib-kind:"([^"]+)"\}/g)].map(m => m[2]);
  assert.deepEqual(kinds, ['动态', '图文', '视频', '专栏', '直播', '番剧', '音频', '课程', '转发'], 'forwards come last so they win over the card they carry');
  assert.match(library, /\.bili-dyn-item__header \.bili-dyn-title::after \{\s*content:var\(--lib-kind\)/);
});

test('C history: native positions kept; pinned day label is glass; progress uses the site value only', () => {
  const title = block(library, library.indexOf('#app .history-record .section-label .section-title {'));
  assert.doesNotMatch(title, /position|top:|right:/, 'the site positions the day label');
  assert.match(library, /\.section-label\.fixed \.section-title \{\s*background:var\(--lib-glass\);backdrop-filter:var\(--btr-page-lens\)/);
  const progress = block(library, library.indexOf('#app .bili-cover-card__progress {'));
  assert.doesNotMatch(progress, /width|--bili-cover-card-progress-value/, 'the site keeps the value');
  assert.doesNotMatch(library, /url\(/, 'no images or requests from the sheet');
  // Hover plates: radius is the cover radius plus the 8px the plate extends.
  assert.match(library, /inset:-8px -10px;[^}]*border-radius:calc\(var\(--lib-cover\) \+ 8px\)/);
});

test('C space header: the banner fades into the paper and stays a stacking context', () => {
  assert.match(library, /#app \.space-header \{isolation:isolate;/);
  assert.doesNotMatch(block(library, library.indexOf('#app .space-header {')), /overflow/, 'avatar menu and edit popover extend beyond');
  assert.match(library, /\.header-upinfo-bg-shadow \.bottom \{\s*background:linear-gradient\(0deg,var\(--btr-page-bg\) 0%/);
});

test('C reader: author colour and size win; glass only on floating chrome', () => {
  // r15 integration: a rightmost :is() of equal-specificity compounds is written out as a plain list (one rule bucket each).
  assert.match(reader, /(?::is\(p,li\)|\) p):not\(\[style\]\)/);
  assert.match(reader, />p:not\(\[style\]\)/);
  for (const m of reader.matchAll(/(?::is\(\.article-holder,\.article-content,\.opus-module-content\)|\.article-holder,\.article-content,\.opus-module-content)[^{]*\{([^}]*)\}/g)) {
    assert.doesNotMatch(m[1], /color:[^;]*!important|font-size:[^;]*!important/, m[0].slice(0, 80));
  }
  const glass = [...reader.matchAll(/([^{}]+)\{[^}]*backdrop-filter:var\(--btr-page-lens\)/g)].map(m => m[1].trim());
  assert.deepEqual(glass, ['.side-toolbar__box']);
});
