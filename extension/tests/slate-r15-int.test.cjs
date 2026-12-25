'use strict';
// r15 integration: the five workstreams (A shell, B browse, C library/reader, D theatre, E motion) meet here.
// One canvas on every page, one set of keyframe names, one hover, and the browse script only where it is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const EXT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(EXT, f), 'utf8');
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '');
const splitTop = s => { const out = []; let depth = 0, cur = ''; for (const ch of s) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };

test('one warm canvas: the feed and the sections share the light paper, card and dark charcoal', () => {
  const slate = strip(read('src/slate.css')), surface = strip(read('src/slate-surface.css'));
  const tok = (css, name) => [...css.matchAll(new RegExp(name + ':(#[0-9a-f]{3,8})', 'g'))].map(m => m[1]);
  const [paperLight, paperDark] = tok(slate, '--sl-paper-0'), [cardLight, cardDark] = tok(slate, '--sl-card-0');
  const [bgLight, bgDark] = tok(surface, '--btr-page-bg-0'), [pageCardLight, pageCardDark] = tok(surface, '--btr-page-card-0');
  assert.equal(paperLight, '#f4f3f0', 'warm grey, not the cool #f5f6f9');
  assert.equal(bgLight, paperLight);
  assert.equal(pageCardLight, cardLight);
  assert.equal(bgDark, paperDark, 'layered charcoal on every page');
  assert.equal(pageCardDark, cardDark);
  assert.match(read('ui/common.css'), /--sl-paper:light-dark\(#f4f3f0,/, 'the extension pages too');
  assert.doesNotMatch(slate + surface, /#f5f6f9/);
});

test('the section sheets leave <body> clear so the shell\'s light shows through', () => {
  for (const f of ['src/slate-browse.css', 'src/slate-library.css', 'src/slate-theatre.css', 'src/slate-reader.css', 'src/slate-message.css']) {
    const css = strip(read(f));
    for (const m of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim(), body = m[2];
      if (!/(^|[\s,>(])body(?=$|[\s,:.#\[>)])/.test(sel) || /::(?:before|after)/.test(sel)) continue;
      if (/#[\w-]|\.[\w-]/.test(sel.replace(/.*\bbody\b/, '').trim().split(/[\s,]/)[0] || '')) continue;
      assert.doesNotMatch(body, /background(?:-color)?:(?!\s*(?:transparent|none))/, f + ': ' + sel);
    }
  }
});

test('keyframe names are unique across every stylesheet that can meet on one page', () => {
  const files = fs.readdirSync(path.join(EXT, 'src')).filter(f => f.endsWith('.css')).map(f => 'src/' + f);
  const seen = new Map();
  for (const f of files) for (const [, name] of strip(read(f)).matchAll(/@keyframes\s+([\w-]+)/g)) {
    assert.ok(!seen.has(name), name + ' in ' + f + ' and ' + seen.get(name));
    seen.set(name, f);
  }
  assert.ok(seen.has('btr-read-rise') && seen.has('btr-read-progress'));
  assert.ok(!seen.has('btr-lib-rise') && !seen.has('btr-b-rise'), 'no list entrance animation on the sections');
});

test('one hover: shared and section cards lift and grow by the feed\'s own tokens', () => {
  const surface = strip(read('src/slate-surface.css'));
  assert.match(surface, /:hover>\.cover-picture\) \{translate:0 var\(--sl-move-lift,-6px\);scale:var\(--sl-scale-grow,1\.025\)/);
  assert.match(strip(read('src/slate-browse.css')), /--btr-b-lift:var\(--sl-move-lift,-6px\)/);
  assert.match(strip(read('src/slate-library.css')), /--lib-lift:var\(--sl-move-lift,-6px\)/);
  for (const f of ['src/slate-browse.css', 'src/slate-reader.css']) assert.doesNotMatch(strip(read(f)), /cubic-bezier\(\.(?:22|18),/, f + ': the shell\'s curve');
});

test('the browse script: a need.js bundle, asked for on search, 热门 and 排行 only', () => {
  const need = require('../src/need.js');
  assert.deepEqual([...need.bundles.browse], ['src/slate-browse.js']);
  const entry = read('src/slate-entry.js');
  assert.match(entry, /\/\^\(\?:search\|popular\|rank\)\$\/\.test\(surface\)\) idle()/);
  assert.match(entry, /for \(const t of \['pointerdown', 'keydown', 'focusin'\]\) addEventListener\(t, onFirstUse/, 'loaded on first use, not at load');
  const m = JSON.parse(read('manifest.json'));
  for (const c of m.content_scripts) assert.ok(!(c.js || []).includes('src/slate-browse.js'), 'never injected by the manifest');
  const war = m.web_accessible_resources.find(w => w.resources.includes('src/slate-browse.js'));
  assert.deepEqual(war.matches, ['https://*.bilibili.com/*']);
});

test('消息中心: routed, styled and grouped by day on message.bilibili.com', () => {
  const m = JSON.parse(read('manifest.json'));
  const has = (file, url) => m.content_scripts.some(c => (c.js || []).concat(c.css || []).includes(file) && c.matches.includes(url));
  for (const f of ['src/slate-surface.js', 'src/slate-message.js', 'src/slate-message.css']) assert.ok(has(f, 'https://message.bilibili.com/*'), f);
  const sheets = m.web_accessible_resources.find(w => w.resources.includes('src/slate-surface.css'));
  assert.ok(sheets.matches.includes('https://message.bilibili.com/*'), 'the common sheet is fetched there');
  assert.equal(require('../src/slate-surface.js').route('message.bilibili.com', '/'), 'message');
});

test('style cost: no :has() on the root and no rightmost multi-class :is() in the section sheets', () => {
  // A root :has() with a subtree argument is re-checked on every class or style change in the page, and a rightmost
  // :is() of several classes sits in the universal rule bucket (tried on every element on every recalc). Measured on
  // search.bilibili.com in the r15 integration: about +110 ms of style recalc per load before, within noise after.
  for (const f of ['src/slate-surface.css', 'src/slate-browse.css', 'src/slate-library.css', 'src/slate-theatre.css', 'src/slate-reader.css', 'src/slate-message.css']) {
    const css = strip(read(f));
    assert.doesNotMatch(css, /:scope:has\(/, f + ': root :has()');
    for (const [, sel] of css.matchAll(/([^{};]+)\{/g)) for (const part of splitTop(sel)) {
      const m = part.trim().match(/(?:^|[\s>+~])(:is\(([^()]*)\))((?::[\w-]+(?:\([^()]*\))?|::[\w-]+)*)$/);
      if (!m) continue;
      const args = m[2].split(',').map(a => a.trim());
      if (args.length > 1 && args.every(a => /^\.[\w-]+$/.test(a))) assert.fail(f + ': ' + part.trim().slice(0, 120));
    }
  }
  assert.match(read('src/slate-browse.css'), /:scope\[data-btr-b-dim\] \.search-content/);
  assert.match(read('src/slate-browse.js'), /toggleAttribute\('data-btr-b-dim', on\)/);
});
