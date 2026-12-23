'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
require('../src/web-core.js');
const core = globalThis.__BTR_WEB_CORE__;
const src = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

test('everything is off until the site is switched on and the flag is set', () => {
  const off = {dark: 'off', copy: false, links: false}, o = 'https://a.com';
  assert.deepEqual(core.siteFlags(undefined, o), off);
  assert.deepEqual(core.siteFlags({universalSites: [], universalSiteFlags: {[o]: {dark: 'on', copy: true, links: true}}}, o), off);
  assert.deepEqual(core.siteFlags({universalSites: [o], universalSiteFlags: {[o]: {accel: true}}}, o), off);
  assert.deepEqual(core.siteFlags({universalSites: [o], universalSiteFlags: {[o]: {dark: true, copy: 1, links: 'yes'}}}, o), off);
  assert.deepEqual(core.siteFlags({universalSites: [o], universalSiteFlags: {[o]: {dark: 'auto', copy: true, links: true}}}, o), {dark: 'auto', copy: true, links: true});
  assert.deepEqual([['on', false], ['on', true], ['auto', false], ['auto', true], ['off', true]].map(a => core.wantsDark(...a)), [true, true, false, true, false]);
});

test('theme settings: defaults, limits, nonsense', () => {
  const pick = ({brightness, contrast, sepia}) => [brightness, contrast, sepia];
  assert.deepEqual(pick(core.darkTheme()), [100, 92, 4]);
  assert.deepEqual(pick(core.darkTheme({brightness: 80, contrast: 110, sepia: 0})), [80, 110, 0]);
  assert.deepEqual(pick(core.darkTheme({brightness: -5, contrast: 9999, sepia: '30'})), [50, 150, 4]);
  assert.deepEqual(pick(core.darkTheme({brightness: NaN, contrast: null})), [100, 92, 4]);
});

test('colours', () => {
  assert.deepEqual(core.parseRgb('rgb(1, 2, 3)'), [1, 2, 3, 1]);
  assert.deepEqual(core.parseRgb('rgba(1, 2, 3, 0.5)'), [1, 2, 3, 0.5]);
  assert.deepEqual(core.parseRgb('rgb(1 2 3 / 40%)'), [1, 2, 3, 0.4]);
  assert.equal(core.parseRgb('oklch(0.5 0.1 200)'), null);
  assert.ok(Math.abs(core.luminance([255, 255, 255]) - 1) < 1e-9 && core.luminance([0, 0, 0]) === 0);
  assert.ok(core.schemeIsDark('dark', false) && core.schemeIsDark('light dark', true) && !core.schemeIsDark('light dark', false) && !core.schemeIsDark('normal', true));
});

test('a page counts as dark only when its ground and what is on screen are', () => {
  const W = [255, 255, 255, 1], K = [18, 18, 20, 1], many = (a, n, b, m) => [...Array(n).fill(a), ...Array(m).fill(b)];
  assert.equal(core.pageIsDark(K, many(K, 25, W, 0)), true);
  assert.equal(core.pageIsDark(K, many(K, 21, W, 4)), true);
  assert.equal(core.pageIsDark(K, many(K, 10, W, 15)), false, 'a black page with a white column');
  assert.equal(core.pageIsDark(W, many(K, 25, W, 0)), false, 'a dark banner over a white page');
  assert.equal(core.pageIsDark(K, Array(25).fill(null)), true, 'pictures say nothing');
  assert.equal(core.themeFailed(many(K, 18, W, 7), true), true);
  assert.equal(core.themeFailed(many(K, 18, W, 7), false), false, 'every stylesheet was read: a light part is meant');
  assert.equal(core.themeFailed(many(K, 5, W, 20), false), true);
  assert.equal(core.themeFailed([W, W, null], true), false, 'too little to judge by');
});

test('which attribute changes can mean another colour scheme', () => {
  const yes = [['class', 'a', 'a dark'], ['class', 'theme-light x', 'x'], ['data-theme', 'light', 'dark'], ['data-bs-theme', null, 'dark'], ['data-color-mode', 'auto', 'dark'], ['style', '', 'color-scheme: dark'], ['style', 'background: #fff', 'background: #111']];
  const no = [['class', 'a', 'a scrolled'], ['class', 'dark a', 'dark a modal-open'], ['style', 'top: 1px', 'top: 2px'], ['data-darkreader-mode', null, 'dynamic'], ['style', '', '--darkreader-inline-bgcolor: #111'], ['data-page', '1', '2'], ['class', 'dark', 'dark']];
  for (const c of yes) assert.equal(core.themeChange(...c), true, c.join(' | '));
  for (const c of no) assert.equal(core.themeChange(...c), false, c.join(' | '));
});

test('dark drawings on nothing', () => {
  const px = (...runs) => Uint8ClampedArray.from(runs.flatMap(([n, ...c]) => Array(n).fill(c).flat()));
  assert.equal(core.darkOnNothing(px([600, 0, 0, 0, 0], [400, 20, 20, 20, 255])), true, 'a black wordmark');
  assert.equal(core.darkOnNothing(px([600, 0, 0, 0, 0], [250, 20, 20, 20, 255], [150, 30, 128, 255, 255])), true, 'with a blue sign');
  assert.equal(core.darkOnNothing(px([600, 0, 0, 0, 0], [400, 250, 250, 250, 255])), false, 'a white one');
  assert.equal(core.darkOnNothing(px([600, 0, 0, 0, 0], [200, 20, 20, 20, 255], [200, 240, 240, 240, 255])), false, 'black and white');
  assert.equal(core.darkOnNothing(px([1000, 20, 20, 20, 255])), false, 'a dark photo');
  assert.equal(core.darkOnNothing(px([1000, 0, 0, 0, 0])), false, 'nothing at all');
});

test('what the worker may fetch', () => {
  const page = 'https://www.a.com';
  assert.equal(core.fetchTarget('https://cdn.b.com/x.css?v=1#h', page), 'https://cdn.b.com/x.css?v=1');
  for (const bad of ['ftp://b.com/x.css', 'file:///etc/passwd', 'data:text/css,a', 'chrome://version', 'javascript:1', 'nonsense', '', 'http://cdn.b.com/x.css',
    'https://user:pw@b.com/x.css', 'https://b.com:8443/x.css', 'http://127.0.0.1/x.css', 'https://localhost/x.css', 'https://192.168.1.1/x.css', 'https://0x7f000001/x.css', 'https://2130706433/x.css',
    'https://[::1]/x.css', 'https://router/x.css', 'https://nas.local/x.css', 'https://nas.local./x.css', 'https://wiki.corp/x.css', 'https://a.home.arpa/x.css']) assert.equal(core.fetchTarget(bad, page), '', bad);
  assert.equal(core.fetchTarget('http://127.0.0.1:5173/x.css', 'http://127.0.0.1:3000'), 'http://127.0.0.1:5173/x.css', 'a dev server reaches itself');
  assert.equal(core.fetchTarget('http://192.168.1.1/x.css', 'http://127.0.0.1:3000'), '');
  assert.equal(core.fetchTarget('https://b.com/x.css', 'null'), '');
});

test('leaving pages are skipped', () => {
  const T = 'https://a.com/p?x=1', q = encodeURIComponent(T);
  for (const link of [`https://link.zhihu.com/?target=${q}`, `https://link.juejin.cn/?target=${q}`, `https://link.juejin.cn?target=${q}`, `https://link.csdn.net/?target=${q}`, `https://www.jianshu.com/go-wild?ac=2&url=${q}`,
    `https://links.jianshu.com/go?to=${q}`, `https://gitee.com/link?target=${q}`, `https://www.douban.com/link2/?url=${q}`, `https://t.cn/sinaurl?u=${q}`, `https://weibo.cn/sinaurl?u=${q}`, `https://steamcommunity.com/linkfilter/?u=${q}`,
    `https://steamcommunity.com/linkfilter/?url=${q}`, `https://www.google.com/url?q=${q}&sa=D&ust=1`, `https://www.google.com.hk/url?sa=t&url=${q}`, `https://link.zhihu.com/?target=${encodeURIComponent(q)}`,
    `https://link.zhihu.com/?target=${encodeURIComponent(`https://link.juejin.cn/?target=${q}`)}`]) assert.equal(core.cleanLink(link), T, link);
  assert.equal(core.cleanLink('https://link.juejin.cn/?target=https://a.com/?x=1&y=2'), 'https://a.com/?x=1&y=2', 'an unencoded target keeps its own query');
  assert.equal(core.cleanLink('https://link.csdn.net/?target=https%3A%2F%2Fa.com%2Fc%2B%2B'), 'https://a.com/c++');
});

test('only http and https targets, and only from the pages that are known', () => {
  for (const link of ['https://link.zhihu.com/?target=javascript%3Aalert(1)', 'https://link.zhihu.com/?target=data%3Atext%2Fhtml%2C1', 'https://link.zhihu.com/?target=%2F%2Fa.com', 'https://link.zhihu.com/?target=%E0%A4%A', 'https://link.zhihu.com/',
    'https://www.zhihu.com/?target=https%3A%2F%2Fa.com', 'https://link.zhihu.com.evil.com/?target=https%3A%2F%2Fa.com', 'https://gitee.com/other?target=https%3A%2F%2Fa.com', 'https://www.google.com/search?q=https%3A%2F%2Fa.com',
    'javascript:void(0)', 'mailto:a@b.c', '', 'https://a.com/']) assert.equal(core.cleanLink(link), '', link);
});

test('short links: only from a complete visible address', () => {
  const s = 'https://t.co/AbC';
  assert.equal(core.cleanLink(s, ['https://a.com/long/path']), 'https://a.com/long/path');
  assert.equal(core.cleanLink(s, ['a.com/long\u2026', 'https://a.com/long/path?utm_source=t']), 'https://a.com/long/path');
  for (const label of ['a.com', 'https://a.com/lo\u2026', 'https://a.com/lo...', 'see https://a.com', 'https://t.co/other', 'javascript:alert(1)', '']) assert.equal(core.cleanLink(s, [label]), '', label);
  assert.equal(core.cleanLink('https://a.com/x', ['https://b.com/y']), '', 'an ordinary link goes where it says');
});

test('tracking parameters go, the rest stays as written', () => {
  const t = core.stripTracking;
  assert.equal(t('https://a.com/p?utm_source=x&id=2&utm_medium=y&spm=1.2.3#top'), 'https://a.com/p?id=2#top');
  assert.equal(t('https://a.com/p?spm=1&fbclid=2&gclid=3&share_source=qq'), 'https://a.com/p');
  assert.equal(t('https://a.com/p?q=a%20b+c&flag&utm_id=1&u=%E4%B8%AD'), 'https://a.com/p?q=a%20b+c&flag&u=%E4%B8%AD');
  for (const same of ['https://a.com/p?q=1', 'https://a.com/p?spmx=1&my_utm_source=2', 'https://a.com/p#utm_source=1', 'https://a.com/p?utm_source=1&X-Amz-Signature=ab', 'https://a.com/p?spm=1&sign=ab', 'https://a.com/p?share_token=1&source=2']) assert.equal(t(same), same);
});

test('a copy the page changed', () => {
  const own = '第一段文字，很长的一段。\n第二段文字。';
  assert.equal(core.keepPageCopy(own, own), true);
  assert.equal(core.keepPageCopy(own, own.replace('\n', '\r\n\r\n')), true, 'only white space differs');
  assert.equal(core.keepPageCopy(own, ''), false, 'cancelled');
  assert.equal(core.keepPageCopy(own, '请登录后复制'), false, 'a notice instead');
  assert.equal(core.keepPageCopy(own, `${own}\n————\n版权声明：转载请注明出处 https://a.com`), false, 'a tail');
  assert.equal(core.keepPageCopy(own, `作者：某人\n链接：https://a.com\n来源：知乎\n\n${own}`), false, 'a head');
  assert.equal(core.keepPageCopy('1 const a = 1;\n2 const b = 2;\n3 return a + b;', 'const a = 1;\nconst b = 2;\nreturn a + b;'), true, 'code without line numbers');
});

test('Dark Reader is the published file, and keeps to itself', () => {
  const file = src('vendor-darkreader.js'), body = file.split('/* >>> darkreader.js */\n')[1].split('/* <<< darkreader.js */')[0];
  const sha = crypto.createHash('sha256').update(body.replace(/\n/g, '\r\n')).digest('hex');
  assert.equal(sha, '6bc5cb7bc3dd4014902a73898cfad95e07474755d64abbfe9e7bac02c2f59937');
  assert.ok(file.includes(sha) && file.includes('4.9.135') && file.includes('MIT License'));
  // The library's own globals are stand-ins: ours stay as they were.
  const sendMessage = async () => 'answer', stored = [];
  const el = {setAttribute() {}, style: {colorScheme: ''}, classList: {add() {}}};
  const ctx = {chrome: {runtime: {sendMessage, onMessage: {addListener() {}}}}, crypto: crypto.webcrypto, sessionStorage: {getItem: () => null, setItem: (...a) => stored.push(a)}, console, performance, navigator: {userAgent: 'Chrome/140.0.0.0', platform: 'x'}, location: {hostname: 'a.com', origin: 'https://a.com'},
    document: {createElement: () => el, addEventListener() {}, documentElement: el, querySelector: () => null}, addEventListener() {}, setTimeout, clearTimeout, requestAnimationFrame() {}, cancelAnimationFrame() {}, URL, matchMedia: () => ({matches: false, addEventListener() {}}),
    HTMLElement: class {}, Element: class {}, ShadowRoot: class {}, CSSStyleSheet: class {}, MutationObserver: class {}, exports: {}, module: {}};
  ctx.window = ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(file, ctx, {filename: 'vendor-darkreader.js'});
  assert.deepEqual(Object.keys(vm.runInContext('globalThis.DarkReader', ctx)).sort(), ['auto', 'disable', 'enable', 'exportGeneratedCSS', 'isEnabled', 'setFetchMethod']);
  assert.equal(ctx.chrome.runtime.sendMessage, sendMessage);
  assert.deepEqual([stored, ctx.exports], [[], {}]);
});
