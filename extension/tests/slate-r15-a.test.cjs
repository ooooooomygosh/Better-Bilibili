/* Round 15 · workstream A: the section shell (slate-surface.css/js) and 消息中心 (slate-message.css/js). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SRC = path.join(__dirname, '..', 'src');
const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
const surface = require('../src/slate-surface.js');
const message = require('../src/slate-message.js');
const surfaceCss = read('slate-surface.css');
const messageCss = read('slate-message.css');
// Comments out, so the checks read rules only.
const rules = css => css.replace(/\/\*[\s\S]*?\*\//g, '');

test('消息中心 is a section route with the common sheet only; other routes keep their sheets', () => {
  for (const p of ['/', '/#/reply', '/#/whisper/mid123', '/#/love']) assert.equal(surface.route('message.bilibili.com', p), 'message');
  assert.equal(surface.groupOf('message'), undefined, 'no group sheet: slate-message.css is a manifest style');
  assert.deepEqual(surface.styles, ['surface', 'browse', 'library', 'theatre', 'reader'].map(g => 'src/slate-' + g + '.css'));
  assert.equal(surface.route('search.bilibili.com', '/all'), 'search');
  for (const host of ['passport', 'account', 'member']) assert.equal(surface.route(host + '.bilibili.com', '/'), '');
});

test('notification days: B 站 time strings to a day, and the day to a heading', () => {
  const now = new Date(2026, 11, 17, 10, 30);
  const label = t => { const d = message.dayOf(t, now); return d && message.dayLabel(d, now); };
  for (const t of ['刚刚', '12秒前', '5分钟前', '3小时前', '18:23', '今天 08:00']) assert.equal(label(t), '今天', t);
  assert.equal(label('昨天 21:14'), '昨天');
  assert.equal(label('前天'), '12月15日 周二');
  assert.equal(label('3天前'), '12月14日 周一');
  assert.equal(label('12月14日 18:23'), '12月14日 周一');
  assert.equal(label('12-01 08:00'), '12月1日', 'a week or more back: no weekday');
  assert.equal(label('12月20日'), '2025年12月20日', 'a later month and day is last year');
  assert.equal(label('2025-12-03 10:00'), '2025年12月3日');
  assert.equal(label('2026年1月2日'), '1月2日');
  for (const t of ['', null, undefined, '没有时间']) assert.equal(message.dayOf(t, now), null);
});

test('notification days: the first row of each day in each list carries the heading, nothing else', () => {
  const now = new Date(2026, 11, 17, 10, 30);
  const node = (list, time) => {
    const attrs = new Map();
    return {parentElement: list, querySelector: () => (time == null ? null : {textContent: time}),
      getAttribute: k => (attrs.has(k) ? attrs.get(k) : null), setAttribute: (k, v) => attrs.set(k, String(v)),
      hasAttribute: k => attrs.has(k), removeAttribute: k => attrs.delete(k)};
  };
  const a = {}, b = {};
  const items = [node(a, '3小时前'), node(a, '5小时前'), node(a, null), node(a, '昨天 09:00'), node(a, '昨天 08:00'), node(b, '昨天 07:00'), node(b, '12月14日')];
  items[1].setAttribute('data-btr-day', 'stale');
  message.label({querySelectorAll: () => items}, now);
  assert.deepEqual(items.map(i => i.getAttribute('data-btr-day')), ['今天', null, null, '昨天', null, '昨天', '12月14日 周一']);
  message.label({querySelectorAll: () => items}, now);
  assert.deepEqual(items.map(i => i.getAttribute('data-btr-day')), ['今天', null, null, '昨天', null, '昨天', '12月14日 周一'], 'a second pass changes nothing');
});

test('section shell: one token family, the 场记 curves, warm paper, glass only on floating layers', () => {
  const css = rules(surfaceCss);
  assert.match(css, /^\s*@scope \(\[data-btr-surface\]\)/);
  for (const t of ['--sl-ease-out', '--sl-ease-glass', '--sl-ease-in', '--sl-g-edge', '--sl-g-tint-3', '--sl-dock-h'])
    assert.match(css, new RegExp('var\\(' + t + ','), t + ' is read first, with its own value as the fallback');
  assert.doesNotMatch(css, /cubic-bezier\(\.18,\.78,\.18,1\)/, 'no section-only curve');
  assert.match(css, /--btr-page-bg-0:#f4f3f0/, 'warm grey paper');
  assert.doesNotMatch(css, /--btr-page-bg:#f5f6f9/, 'not the cool canvas');
  assert.match(css, /\[data-btr-surface-dark\][^{]*\{[^}]*--btr-page-bg-0:#101115/, 'layered charcoal, never black');
  // Every name the section sheets rely on is still defined.
  for (const n of ['bg', 'card', 'well', 'ink', 'sub', 'rule', 'tint', 'shadow', 'glass', 'lens', 'radius', 'font', 'gutter', 'width', 'ease', 'spring', 'rim'])
    assert.match(css, new RegExp('--btr-page-' + n + ':'), n);
  // Capsule geometry is the homepage's.
  assert.match(css, /\.bili-header__bar:not\(#btr-none\) \{[^}]*position:fixed!important[^}]*width:fit-content!important[^}]*border-radius:999px!important/);
  // Keyframes move only opacity and scale; the largest blur stays at the 场记 budget.
  for (const [, body] of css.matchAll(/@keyframes [\w-]+ \{([^}]*\}[^}]*)\}/g))
    for (const [, prop] of body.matchAll(/([a-z-]+):/g)) assert.ok(['opacity', 'scale'].includes(prop), 'keyframe animates ' + prop);
  for (const [, px] of css.matchAll(/blur\((\d+)px\)/g)) assert.ok(+px <= 36, 'blur ' + px);
  // Less transparency or more contrast: the glass turns solid and nothing filters.
  assert.match(css, /@media\(prefers-reduced-transparency:reduce\),\(prefers-contrast:more\),\(forced-colors:active\) \{[^@]*--btr-page-lens:none/);
  // Motion rules live under the motion switch or a scroll timeline only.
  assert.match(css, /:scope\[data-btr-surface-motion\] \{/);
});

test('消息中心 sheet: scoped to its route, paint and layout only', () => {
  const css = rules(messageCss).trim();
  assert.ok(css.startsWith('@scope (html[data-btr-surface=message]) {'), 'inert until slate-surface.js names the route');
  assert.equal(css.match(/@scope/g).length, 1);
  assert.doesNotMatch(css, /display:none|visibility:hidden/, 'hides nothing of B 站');
  assert.doesNotMatch(css, /pointer-events:none!important/);
  assert.match(css, /\[data-btr-day\]::before \{[^}]*content:attr\(data-btr-day\)/);
  assert.match(css, /\.message-sidebar__item\.is-active::before \{opacity:1;scale:1\}/, 'the current category grows into place');
  for (const [, prop] of css.matchAll(/transition:([^;}]*)/g))
    for (const part of prop.split(',')) assert.match(part.trim(), /^(opacity|scale|color|background-color|box-shadow|none)\b/, part);
});
