'use strict';
// ui-kit.js's one theme answer (T1) in a vm with a small fake page: the first frame from this origin's record of B 站's
// choice with the cookie asked without blocking, B 站 speaking through its own markers, a page restored from the
// back/forward cache (through lifecycle.onShown) after the choice changed elsewhere, another tab live through
// cookieStore, the 深浅色 setting bringing B 站's page in line, guesses never written into the page, and the extension
// pages.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const SRC = fs.readFileSync(path.join(__dirname, '../src/ui-kit.js'), 'utf8');

class Node {
  constructor(name, page) { this.nodeName = name; this.page = page; this.attrs = {}; this.cls = new Set(); this.children = []; this.rel = ''; this.disabled = false; this.media = ''; }
  get classList() {
    const c = this.cls, n = this;
    return {contains: x => c.has(x), add: x => { if (!c.has(x)) { c.add(x); n.page.mutate(n, 'class'); } }, remove: x => { if (c.delete(x)) n.page.mutate(n, 'class'); },
      toggle: (x, on) => ((on ?? !c.has(x)) ? this.classList.add(x) : this.classList.remove(x))};
  }
  getAttribute(k) { return k === 'class' ? [...this.cls].join(' ') : this.attrs[k] ?? null; }
  setAttribute(k, v) { this.attrs[k] = String(v); this.page.mutate(this, k); }
  removeAttribute(k) { if (k in this.attrs) { delete this.attrs[k]; this.page.mutate(this, k); } }
  hasAttribute(k) { return k in this.attrs; }
  toggleAttribute(k, on) { if (on ?? !(k in this.attrs)) this.setAttribute(k, ''); else this.removeAttribute(k); return k in this.attrs; }
  get dataset() { return {}; }
  querySelectorAll() { return this.children.filter(n => n.nodeName === 'LINK'); }
  append(n) { this.children.push(n); this.page.added(this, n); }
}

/** A B 站 page: cookie (theme_style value or ''), signed in or not (DedeUserID), the setting mirror, markers. */
function page({cookie = '', signedIn = true, mirror = null, cls = false, link = null, url = 'https://www.bilibili.com/', hidden = false, ls = {}, sync = {}, cookieStore = false, lifecycle = false} = {}) {
  const p = {cookie, signedIn, store: {...ls}, win: {}, doc: {}, observers: [], local: {}, queue: [], sync: {uiTheme: 'bili', ...sync}, onChanged: [], cookieReads: 0, csGets: [], csChange: [], shownFns: [], timers: [], bg: new Map(), pointAt: null};
  if (mirror) p.store['btr-ui-theme-pref'] = mirror;
  p.mutate = (target, attr) => p.queue.push({type: 'attributes', target, attributeName: attr, addedNodes: [], removedNodes: []});
  p.added = (target, n) => p.queue.push({type: 'childList', target, addedNodes: [n], removedNodes: []});
  const html = new Node('HTML', p), head = new Node('HEAD', p), body = new Node('BODY', p);
  html.children.push(head, body); body.parentElement = html; html.parentElement = null;
  if (cls) html.cls.add('bili_dark');
  if (link) { const l = new Node('LINK', p); l.rel = 'stylesheet'; l.attrs.href = `//s1.hdslb.com/bfs/static/jinkela/long/bili-theme/${link}.css`; head.children.push(l); p.link = l; }
  p.queue = [];
  const document = {
    documentElement: html, head, body, hidden, prerendering: false, readyState: 'complete', elementFromPoint: () => p.pointAt,
    get cookie() { p.cookieReads += 1; const u = p.signedIn ? 'DedeUserID=1; ' : ''; return p.cookie ? `buvid3=x; ${u}theme_style=${p.cookie}; other=1` : `${u}buvid3=x`; },
    querySelectorAll: () => head.children.filter(n => n.nodeName === 'LINK'),
    addEventListener: (t, f) => (p.doc[t] ||= []).push(f), createElement: () => new Node('DIV', p)
  };
  const localStorage = {getItem: k => p.store[k] ?? null, setItem: (k, v) => { p.store[k] = String(v); }};
  class MutationObserver { constructor(f) { this.f = f; p.observers.push(this); } observe() {} disconnect() {} }
  const chrome = {storage: {
    sync: {get: async d => ({...d, ...p.sync}), set: async v => { Object.assign(p.sync, v); }},
    local: {get: async () => ({...p.local}), set: async v => { Object.assign(p.local, v); }},
    onChanged: {addListener: f => p.onChanged.push(f)}}};
  const u = new URL(url);
  const ctx = {document, localStorage, MutationObserver, chrome, location: {protocol: u.protocol, hostname: u.hostname, href: u.href, pathname: u.pathname}, console, Promise, Date, Set, Map, Object, JSON, Math,
    matchMedia: q => ({get matches() { return /dark/.test(q) && !!p.osDark; }, media: q, addEventListener: (t, f) => { p.os = f; }}), getComputedStyle: n => ({getPropertyValue: () => '', backgroundColor: p.bg.get(n) || '', colorScheme: ''}), innerWidth: 1440, innerHeight: 900,
    addEventListener: (t, f) => (p.win[t] ||= []).push(f), requestAnimationFrame: () => 0, setTimeout: f => { p.timers.push(f); return p.timers.length; }, clearTimeout() {}, queueMicrotask: f => f()};
  ctx.window = ctx; ctx.globalThis = ctx; ctx.top = ctx;
  // cookieStore: get() answers when the test says so (p.answer()), change events through p.cookieChange().
  if (cookieStore) ctx.cookieStore = {get: name => new Promise(r => p.csGets.push(() => r(name === 'DedeUserID' ? (p.signedIn ? {name} : null) : p.cookie ? {name, value: p.cookie} : null))), addEventListener: (t, f) => p.csChange.push(f)};
  if (lifecycle) ctx.__BTR_LIFECYCLE__ = {onShown: f => { p.shownFns.push(f); return () => {}; }};
  p.answer = async () => { for (const f of p.csGets.splice(0)) f(); await tick(); };
  p.cookieChange = value => { const e = value ? {changed: [{name: 'theme_style', value}], deleted: []} : {changed: [], deleted: [{name: 'theme_style'}]}; for (const f of p.csChange) f(e); };
  p.shown = reason => p.shownFns.forEach(f => f({reason}));
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, {filename: 'ui-kit.js'});
  p.ui = ctx.__BTR_UI__; p.html = html; p.body = body; p.head = head; p.document = document;
  /** Deliver the queued mutations, as the browser does at the next microtask checkpoint. */
  p.flush = () => { for (let i = 0; i < 5 && p.queue.length; i++) { const q = p.queue.splice(0); for (const o of p.observers) o.f(q); } };
  p.fire = (t, e = {}) => [...(p.win[t] || []), ...(p.doc[t] || [])].forEach(f => f(e));
  p.seen = [];
  return p;
}
const tick = () => new Promise(r => setImmediate(r));

test('first frame: this origin\'s record of B 站\'s choice answers at document_start without reading the cookie, and B 站\'s own class is put on before its scripts run', async () => {
  const p = page({cookie: 'dark', ls: {'btr-theme': 'dark'}, cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  assert.deepEqual(p.seen, [true]);
  assert.equal(p.cookieReads, 0, 'no synchronous cookie read in the document_start task');
  assert.ok(p.html.cls.has('bili_dark'), 'B 站\'s own content is dark from the first frame too');
  assert.equal(p.csGets.length, 2, 'asked once, without blocking: signed in (DedeUserID, by name) and theme_style');
  await p.answer();
  assert.deepEqual(p.seen, [true], 'the cookie agrees: nothing changes');
  assert.equal(p.cookieReads, 0);
  // The record is out of date (the choice changed on another B 站 site): the cookie's answer follows a moment later.
  const q = page({cookie: 'light', ls: {'btr-theme': 'dark'}, cookieStore: true});
  q.ui.onTheme(d => q.seen.push(d));
  assert.deepEqual(q.seen, [true]);
  await q.answer();
  assert.deepEqual(q.seen, [true, false]);
  assert.ok(!q.html.cls.has('bili_dark'), 'our own class from the record is taken back');
  assert.equal(q.store['btr-theme'], 'light', 'the record follows the cookie');
  // No record yet: light first, then the cookie.
  const r = page({cookie: 'dark', cookieStore: true});
  r.ui.onTheme(d => r.seen.push(d));
  assert.deepEqual(r.seen, [false]);
  await r.answer();
  assert.deepEqual(r.seen, [false, true]);
  assert.ok(r.html.cls.has('bili_dark'));
});

test('a guess is never written into B 站\'s page; no cookie means B 站 draws light, whatever the record said', async () => {
  const p = page({});
  p.ui.onTheme(d => p.seen.push(d));
  assert.deepEqual(p.seen, [false]);
  assert.ok(!p.html.cls.has('bili_dark'));
  const q = page({ls: {'btr-theme': 'dark'}, cookieStore: true});
  q.ui.onTheme(d => q.seen.push(d));
  await q.answer();
  assert.deepEqual(q.seen, [true, false], 'signed out (no cookie), B 站 is light');
  assert.ok(!q.html.cls.has('bili_dark'));
});

test('B 站 speaking on the page wins: its switch flips the answer at once, even before its cookie is written', () => {
  const p = page({cookie: 'light', link: 'light', url: 'https://www.bilibili.com/video/BV1SVkHzwEPF/'});
  p.ui.onTheme(d => p.seen.push(d));
  p.link.setAttribute('href', p.link.attrs.href.replace('light.css', 'dark.css'));
  p.flush();
  assert.deepEqual(p.seen, [false, true]);
  assert.match(p.link.attrs.href, /dark\.css/, 'never switched back to what the stale cookie says');
  assert.ok(p.html.cls.has('bili_dark'), 'the class comes with the dark stylesheet, as on B 站\'s own dark video page');
  // The homepage's switch: the class goes, the answer follows.
  const h = page({cookie: 'dark'});
  h.ui.onTheme(d => h.seen.push(d));
  h.html.classList.remove('bili_dark'); h.flush();
  assert.deepEqual(h.seen, [true, false]);
});

test('back/forward cache: the theme chosen on the video page reaches the restored homepage in pageshow, before its first frame', () => {
  const p = page({cookie: 'dark', cls: true});
  p.ui.onTheme(d => p.seen.push(d));
  p.flush();
  // The reader switched to light on the video page (B 站 wrote its cookie there), then came back.
  p.cookie = 'light';
  p.fire('pageshow', {persisted: true});
  assert.deepEqual(p.seen, [true, false], 'answered synchronously in pageshow');
  assert.ok(!p.html.cls.has('bili_dark'), 'B 站\'s restored homepage is brought in line (its tokens follow the class)');
  p.flush();
  assert.deepEqual(p.seen, [true, false], 'our own write is not taken for B 站 speaking');
  // A restore with nothing changed touches nothing.
  p.fire('pageshow', {persisted: true}); p.flush();
  assert.deepEqual(p.seen, [true, false]);
});

test('lifecycle.onShown is the one path for restored and activated pages; the cookie is read synchronously only there', async () => {
  const p = page({cookie: 'dark', cls: true, cookieStore: true, lifecycle: true});
  p.ui.onTheme(d => p.seen.push(d));
  await p.answer();
  assert.equal(p.shownFns.length, 1);
  assert.equal(p.win.pageshow, undefined, 'no pageshow listener of its own');
  assert.equal(p.doc.prerenderingchange, undefined, 'no prerenderingchange listener of its own');
  assert.equal(p.cookieReads, 0);
  p.cookie = 'light';
  p.shown('restored');
  assert.deepEqual(p.seen, [true, false], 'inside the event');
  assert.ok(!p.html.cls.has('bili_dark'));
  assert.equal(p.cookieReads, 1);
  // The setting changed in another tab while this page was cached: its mirror is read in the same moment.
  p.store['btr-ui-theme-pref'] = 'dark';
  p.shown('activated');
  assert.deepEqual(p.seen, [true, false, true]);
  assert.ok(p.html.cls.has('bili_dark'));
});

test('another tab: cookieStore reports the change live; shown again, the cookie is asked without blocking', async () => {
  const p = page({cookie: 'dark', link: 'dark', url: 'https://www.bilibili.com/video/BV1SVkHzwEPF/', cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  await p.answer();
  p.cookie = 'light'; p.cookieChange('light');
  assert.deepEqual(p.seen, [true, false]);
  assert.match(p.link.attrs.href, /bili-theme\/light\.css/, 'the video page\'s stylesheet is swapped as B 站\'s switch does');
  p.cookie = 'dark';
  p.fire('visibilitychange');
  assert.deepEqual(p.seen, [true, false], 'nothing before the answer');
  await p.answer();
  assert.deepEqual(p.seen, [true, false, true]);
  assert.match(p.link.attrs.href, /bili-theme\/dark\.css/);
  p.cookie = ''; p.cookieChange(null);
  assert.deepEqual(p.seen, [true, false, true, false], 'the cookie gone: B 站 draws light');
  assert.equal(p.cookieReads, 0);
  // Without cookieStore the read is synchronous.
  const q = page({cookie: 'dark', link: 'dark', url: 'https://www.bilibili.com/video/BV1SVkHzwEPF/'});
  q.ui.onTheme(d => q.seen.push(d));
  q.cookie = 'light'; q.fire('visibilitychange');
  assert.deepEqual(q.seen, [true, false]);
});

test('an unchanged cookie never overrides the page: a page B 站 draws light stays light when shown again', () => {
  const p = page({cookie: 'dark', link: 'light', url: 'https://www.bilibili.com/video/BV1SVkHzwEPF/'});
  p.ui.onTheme(d => p.seen.push(d));
  assert.deepEqual(p.seen, [false]);
  p.fire('visibilitychange'); p.fire('pageshow', {persisted: true}); p.flush();
  assert.deepEqual(p.seen, [false]);
  assert.match(p.link.attrs.href, /light\.css/);
});

test('the 配色 setting wins on B 站\'s pages too, and B 站\'s page is brought in line in the same microtask', async () => {
  const p = page({cookie: 'dark', mirror: 'light', sync: {uiTheme: 'light'}});
  p.ui.onTheme(d => p.seen.push(d));
  assert.deepEqual(p.seen, [false]);
  assert.ok(!p.html.cls.has('bili_dark'));
  // B 站's boot adds its class: taken away again before a frame, and B 站's own choice is still recorded as dark.
  p.html.classList.add('bili_dark'); p.flush();
  assert.ok(!p.html.cls.has('bili_dark'));
  assert.deepEqual(p.seen, [false]);
  await tick();
  assert.equal(p.local.biliTheme?.dark, true, 'the extension pages under 跟随 B 站 still learn B 站\'s own choice');
  // The setting changes (another tab, options): every page follows; the mirror makes the next first frame right.
  p.sync.uiTheme = 'dark';
  for (const f of p.onChanged) f({uiTheme: {newValue: 'dark'}}, 'sync');
  await tick();
  assert.deepEqual(p.seen, [false, true]);
  assert.ok(p.html.cls.has('bili_dark'));
  assert.equal(p.store['btr-ui-theme-pref'], 'dark');
  assert.equal(p.ui.themeMode(), 'dark');
  // 跟随系统: the OS decides, and its change is heard.
  p.sync.uiTheme = 'system';
  for (const f of p.onChanged) f({uiTheme: {newValue: 'system'}}, 'sync');
  await tick();
  assert.deepEqual(p.seen, [false, true, false]);
  p.osDark = true; p.os();
  assert.deepEqual(p.seen, [false, true, false, true]);
});

test('a page that is not shown (hidden, prerendered) writes no cache and records nothing', async () => {
  const p = page({cookie: 'dark', hidden: true});
  p.ui.onTheme(d => p.seen.push(d));
  await tick();
  assert.equal(p.store['btr-theme'], undefined);
  assert.equal(p.local.biliTheme, undefined);
  p.document.hidden = false; p.fire('visibilitychange'); await tick();
  assert.equal(p.store['btr-theme'], 'dark');
  assert.equal(p.local.biliTheme?.dark, true);
});

test('one listener family, no timers: the resolver never polls, and slate-boot stays the one writer of data-btr-slate-dark', () => {
  const sec = SRC.slice(SRC.indexOf('the theme: one answer'), SRC.indexOf('场记 or classic: which look'));
  assert.doesNotMatch(sec, /setInterval|setTimeout|requestAnimationFrame/);
  assert.doesNotMatch(sec, /data-btr-slate-dark/);
  assert.doesNotMatch(sec, /document\.cookie\s*=/, 'the cookie is read, never written');
  const boot = fs.readFileSync(path.join(__dirname, '../src/slate-boot.js'), 'utf8');
  assert.match(boot, /ui\.onTheme\(dark => put\(\{'data-btr-slate-dark'/);
  for (const f of fs.readdirSync(path.join(__dirname, '../src')).filter(f => f.endsWith('.js') && f !== 'ui-kit.js' && f !== 'ai-core.js')) {
    const s = fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');
    assert.doesNotMatch(s, /matchMedia\(['"]\(prefers-color-scheme/, `${f} keeps a theme listener of its own`);
  }
});

test('extension pages: the setting, else B 站\'s recorded choice; onTheme subscribers hear the change', async () => {
  const p = {store: {}, sync: {uiTheme: 'bili'}, local: {biliTheme: {dark: true, at: 1}}, onChanged: []};
  const html = {dataset: {}}, headEls = [];
  const ctx = {document: {documentElement: html, head: {prepend: n => headEls.push(n)}, createElement: () => ({}), addEventListener() {}, hidden: false},
    location: {protocol: 'chrome-extension:'}, localStorage: {getItem: k => p.store[k] ?? null, setItem: (k, v) => { p.store[k] = v; }},
    chrome: {storage: {sync: {get: async d => ({...d, ...p.sync})}, local: {get: async () => p.local}, onChanged: {addListener: f => p.onChanged.push(f)}}},
    matchMedia: () => ({matches: false, addEventListener() {}}), addEventListener() {}, console, Promise};
  ctx.globalThis = ctx; ctx.window = ctx;
  vm.createContext(ctx); vm.runInContext(SRC, ctx);
  const seen = [];
  ctx.__BTR_UI__.onTheme(d => seen.push(d));
  await tick(); await tick();
  assert.equal(html.dataset.theme, 'dark');
  assert.deepEqual(seen, [false, true]);
  p.sync.uiTheme = 'light';
  for (const f of p.onChanged) f({uiTheme: {newValue: 'light'}}, 'sync');
  await tick(); await tick();
  assert.equal(html.dataset.theme, 'light');
  assert.deepEqual(seen, [false, true, false]);
});

test('shadow roots change theme in one frame with the page: no colour transition under <html data-btr-theme-flip>', () => {
  const p = page({});
  const css = p.ui.scoped('.root');
  const rule = ':host-context(html[data-btr-theme-flip]) :not(#btr-n#btr-n#btr-n)';
  for (const sel of [rule, `${rule}::before`, `${rule}::after`]) assert.ok(css.includes(sel), sel);
  assert.match(css, /::after\{transition:none!important\}/);
  // The capsule slot has its own sheet (not scoped()): the same rule.
  assert.match(SRC.slice(SRC.indexOf('const SLOT_CSS = '), SRC.indexOf('const RING_R')), /\$\{FLIP\}/);
});

test('the cookie\'s first answer never undoes what B 站 drew, even before its records reach the observer', async () => {
  // A video page: the server's stylesheet says dark; the cookie (as read a moment later) says light. B 站's page wins
  // on the first look; it is the cookie MOVING later that means a change elsewhere.
  const p = page({cookie: 'light', url: 'https://www.bilibili.com/video/BV1SVkHzwEPF/', cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  const l = p.document.createElement('link'); l.nodeName = 'LINK'; l.rel = 'stylesheet';
  l.attrs.href = '//s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/dark.css';
  p.head.append(l);
  await p.answer();
  assert.match(l.attrs.href, /bili-theme\/dark\.css/, 'not switched to the cookie\'s light');
  assert.deepEqual(p.seen, [false, true]);
  p.flush();
  assert.deepEqual(p.seen, [false, true]);
});

test('JY-1: what is remembered of B 站\'s choice comes from its cookie only, never from markers that echo our own class', async () => {
  // 深色 was set; a B 站 script read the class we put on and drew dark itself. The setting goes back to 跟随 B 站.
  const p = page({cookie: 'light', mirror: 'dark', sync: {uiTheme: 'dark'}, link: 'light', url: 'https://www.bilibili.com/video/BV1SVkHzwEPF/', cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  await p.answer(); p.flush();
  assert.equal(p.store['btr-theme'], 'light');
  // The echo: B 站 swaps its own sheet to dark (cookie untouched).
  p.link.setAttribute('href', p.link.attrs.href.replace('light.css', 'dark.css')); p.flush();
  await p.answer();
  assert.equal(p.store['btr-theme'], 'light', 'the echo is not remembered');
  assert.equal(p.local.biliTheme?.dark, false, 'the extension pages are not told B 站 chose dark');
  // Back to 跟随 B 站: the cookie's light, everywhere.
  p.sync.uiTheme = 'bili';
  for (const f of p.onChanged) f({uiTheme: {newValue: 'bili'}}, 'sync');
  await tick();
  assert.equal(p.store['btr-theme'], 'light');
  assert.equal(p.local.biliTheme?.dark, false);
  // A record that disagrees with the cookie never survives the first look (the next first frame is the cookie's).
  const q = page({cookie: 'light', ls: {'btr-theme': 'dark'}, cookieStore: true});
  q.ui.onTheme(d => q.seen.push(d));
  q.html.classList.add('bili_dark'); q.flush();
  await q.answer();
  assert.equal(q.store['btr-theme'], 'light');
});

test('T1-A1: dark always carries B 站\'s class, also where B 站 draws with its stylesheet and drops the class when it injects it (动态)', async () => {
  const p = page({cookie: 'light', mirror: 'dark', sync: {uiTheme: 'dark'}, url: 'https://t.bilibili.com/', cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  assert.ok(p.html.cls.has('bili_dark'), 'before B 站\'s scripts');
  // B 站 injects its light sheet and takes the class away.
  const l = p.document.createElement('link'); l.nodeName = 'LINK'; l.rel = 'stylesheet'; l.attrs.href = '//s1.hdslb.com/bfs/static/jinkela/long/bili-theme/light.css';
  p.head.append(l); p.html.classList.remove('bili_dark'); p.flush();
  assert.match(l.attrs.href, /bili-theme\/dark\.css/);
  assert.ok(p.html.cls.has('bili_dark'), 'the class is put back with the dark sheet');
  assert.deepEqual(p.seen, [true]);
  // 浅色: both go.
  p.sync.uiTheme = 'light';
  for (const f of p.onChanged) f({uiTheme: {newValue: 'light'}}, 'sync');
  await tick();
  assert.match(l.attrs.href, /bili-theme\/light\.css/);
  assert.ok(!p.html.cls.has('bili_dark'));
});

test('T1-A3: B 站\'s own 主题 switch used by the reader while 深浅色 names a theme sets 深浅色 back to 跟随 B 站, on every page', async () => {
  const p = page({cookie: 'dark', mirror: 'dark', sync: {uiTheme: 'dark'}, link: 'dark', url: 'https://www.bilibili.com/video/BV1SVkHzwEPF/', cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  await p.answer(); await tick();
  assert.equal(p.ui.themeMode(), 'dark');
  // The reader presses B 站's switch to 浅色: href swapped, cookie written, biliThemeChange, in one task.
  p.fire('pointerdown', {isTrusted: true});
  p.link.setAttribute('href', p.link.attrs.href.replace('dark.css', 'light.css'));
  p.html.classList.remove('bili_dark');
  p.cookie = 'light';
  p.fire('biliThemeChange');
  assert.equal(p.ui.themeMode(), 'bili', 'the setting follows B 站 from now on');
  assert.equal(p.store['btr-ui-theme-pref'], 'bili');
  await tick();
  assert.equal(p.sync.uiTheme, 'bili', 'stored for every page and the extension pages');
  p.flush();
  assert.match(p.link.attrs.href, /light\.css/, 'B 站\'s switch is not undone');
  assert.deepEqual(p.seen, [true, false]);
  // The same event with nobody acting (a script) leaves an explicit setting alone.
  const q = page({cookie: 'dark', mirror: 'dark', sync: {uiTheme: 'dark'}, cookieStore: true});
  q.ui.onTheme(() => {});
  await q.answer(); await tick();
  q.fire('pointerdown', {isTrusted: false});
  q.fire('biliThemeChange');
  assert.equal(q.ui.themeMode(), 'dark');
  // A B 站 page without the event: the cookie moving while the reader acts there says the same.
  const r = page({cookie: 'dark', mirror: 'light', sync: {uiTheme: 'light'}, cookieStore: true});
  r.ui.onTheme(() => {});
  await r.answer(); await tick();
  r.fire('keydown', {isTrusted: true}); r.cookie = 'light'; r.cookieChange('light');
  assert.equal(r.ui.themeMode(), 'bili');
  // Another tab's switch (this one hidden, nobody acting here) only moves this page through the stored setting.
  const s = page({cookie: 'dark', mirror: 'dark', sync: {uiTheme: 'dark'}, cookieStore: true});
  s.ui.onTheme(() => {});
  await s.answer(); await tick();
  s.cookie = 'light'; s.cookieChange('light');
  assert.equal(s.ui.themeMode(), 'dark');
});

test('JY-1: setting changes queued while the page was cached arrive as a burst on restore; the page moves once, to the last', async () => {
  const p = page({cookie: 'light', mirror: 'bili', cookieStore: true, lifecycle: true});
  p.ui.onTheme(d => p.seen.push(d));
  await p.answer(); await tick();
  assert.deepEqual(p.seen, [false]);
  // While cached: 深色, then back to 跟随 B 站. Storage holds the last; the change events come in a row on restore.
  p.sync.uiTheme = 'bili';
  p.shown('restored');
  for (const f of p.onChanged) f({uiTheme: {newValue: 'dark'}}, 'sync');
  for (const f of p.onChanged) f({uiTheme: {newValue: 'bili'}}, 'sync');
  await tick();
  assert.deepEqual(p.seen, [false], 'never dark on the way');
  assert.ok(!p.html.cls.has('bili_dark'));
});

test('T1-A2: a top B 站 page starts answering when ui-kit loads, before anything subscribes (subdomains at document_start)', async () => {
  const p = page({cookie: 'light', mirror: 'dark', sync: {uiTheme: 'dark'}, url: 'https://search.bilibili.com/all?keyword=x'});
  assert.ok(p.html.cls.has('bili_dark'), 'the explicit setting is on B 站\'s page before its scripts run');
  const l = p.document.createElement('link'); l.nodeName = 'LINK'; l.rel = 'stylesheet'; l.attrs.href = '//s1.hdslb.com/bfs/static/jinkela/long/bili-theme/light.css';
  p.head.append(l); p.flush();
  assert.match(l.attrs.href, /dark\.css/, 'B 站\'s sheet is swapped before it loads');
});

test('空间 draws its theme from laputa-css/light|dark.css (not the class): the sheet is swapped as B 站\'s switch would', () => {
  const p = page({cookie: 'light', mirror: 'dark', sync: {uiTheme: 'dark'}, url: 'https://space.bilibili.com/1'});
  const l = p.document.createElement('link'); l.nodeName = 'LINK'; l.rel = 'stylesheet'; l.attrs.href = '//s1.hdslb.com/bfs/static/jinkela/long/laputa-css/light.css';
  p.head.append(l); p.flush();
  assert.equal(l.attrs.href, '//s1.hdslb.com/bfs/static/jinkela/long/laputa-css/dark.css');
  assert.ok(p.html.cls.has('bili_dark'));
  const u = p.document.createElement('link'); u.nodeName = 'LINK'; u.rel = 'stylesheet'; u.attrs.href = '//s1.hdslb.com/bfs/static/jinkela/long/laputa-css/light_u.css';
  p.head.append(u); p.flush();
  assert.match(u.attrs.href, /light_u\.css$/, 'the shared sheet is left alone');
});

test('JY2-7: signed out, B 站 draws light whatever a leftover theme_style says, and so do we (DedeUserID by name only)', async () => {
  const p = page({cookie: 'dark', signedIn: false, ls: {'btr-theme': 'dark'}, cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  await p.answer();
  assert.deepEqual(p.seen, [true, false]);
  assert.ok(!p.html.cls.has('bili_dark'));
  assert.equal(p.store['btr-theme'], 'light');
  // The synchronous read (no cookieStore) says the same.
  const q = page({cookie: 'dark', signedIn: false, ls: {'btr-theme': 'dark'}});
  q.ui.onTheme(d => q.seen.push(d));
  assert.deepEqual(q.seen, [false]);
  assert.ok(!q.html.cls.has('bili_dark'));
  // Signing out in another tab (DedeUserID deleted): light; a theme_style event alone does not sign anyone in.
  const r = page({cookie: 'dark', link: 'dark', url: 'https://www.bilibili.com/video/BV1SVkHzwEPF/', cookieStore: true});
  r.ui.onTheme(d => r.seen.push(d));
  await r.answer();
  assert.deepEqual(r.seen, [true]);
  r.signedIn = false;
  for (const f of r.csChange) f({changed: [], deleted: [{name: 'DedeUserID'}]});
  await r.answer();
  assert.deepEqual(r.seen, [true, false]);
  assert.match(r.link.attrs.href, /light\.css/);
  for (const f of r.csChange) f({changed: [{name: 'theme_style', value: 'dark'}], deleted: []});
  assert.deepEqual(r.seen, [true, false]);
  assert.doesNotMatch(SRC, /DedeUserID=([^/]|$)[^;]*\)/, 'the name is matched, the value never captured');
});

test('T1-R2-1: a page with no dark look (live) stays light: our surfaces wear light with it, our darkening is taken back, and the next visit is light at once', () => {
  const p = page({cookie: 'light', mirror: 'dark', sync: {uiTheme: 'dark'}, url: 'https://live.bilibili.com/'});
  p.ui.onTheme(d => p.seen.push(d));
  assert.deepEqual(p.seen, [true]);
  assert.ok(p.html.cls.has('bili_dark'), 'tried: the setting is put on B 站\'s page');
  assert.equal(p.timers.length, 1, 'one look, after the page has drawn itself');
  const div = new Node('DIV', p); div.parentElement = p.body;
  p.pointAt = div; p.bg.set(p.body, 'rgb(255, 255, 255)');
  p.timers.shift()();
  assert.deepEqual(p.seen, [true, false], 'the page stayed white: light');
  assert.ok(!p.html.cls.has('bili_dark'), 'our class is taken back');
  p.flush();
  assert.deepEqual(p.seen, [true, false], 'our own write is not B 站 speaking');
  assert.ok(typeof JSON.parse(p.store['btr-theme-plain'])[''] === 'number', 'remembered for this kind of page');
  assert.ok(p.html.hasAttribute('data-btr-theme-plain'), 'said to the page\'s world (settings-panel.js)');
  // The next visit: light from the first frame, nothing written into B 站's page, nothing to look at.
  const q = page({cookie: 'light', mirror: 'dark', sync: {uiTheme: 'dark'}, url: 'https://live.bilibili.com/', ls: {...p.store}});
  q.ui.onTheme(d => q.seen.push(d));
  assert.deepEqual(q.seen, [false]);
  assert.ok(!q.html.cls.has('bili_dark'));
  assert.equal(q.timers.length, 0);
  assert.ok(q.html.hasAttribute('data-btr-theme-plain'), 'from the first frame');
  // A live room is its own kind of page: tried.
  const r = page({cookie: 'light', mirror: 'dark', sync: {uiTheme: 'dark'}, url: 'https://live.bilibili.com/21452505', ls: {...p.store}});
  r.ui.onTheme(d => r.seen.push(d));
  assert.deepEqual(r.seen, [true]);
  // A page that did go dark is left alone, and remembered as such.
  r.pointAt = r.body; r.bg.set(r.body, 'rgb(35, 37, 39)');
  r.timers.shift()();
  assert.deepEqual(r.seen, [true]);
  assert.ok(r.html.cls.has('bili_dark'));
  // B 站 drawing a remembered light-only page dark on its own: looked at again, and believed.
  const s = page({cookie: 'dark', cls: true, url: 'https://live.bilibili.com/', ls: {...p.store}});
  s.ui.onTheme(d => s.seen.push(d));
  assert.deepEqual(s.seen, [false]);
  s.pointAt = s.body; s.bg.set(s.body, 'rgb(24, 24, 26)');
  s.timers.shift()();
  assert.deepEqual(s.seen, [false, true]);
  assert.equal(JSON.parse(s.store['btr-theme-plain'])[''], undefined);
  assert.ok(!s.html.hasAttribute('data-btr-theme-plain'), 'taken back with it');
  // 场记 pages are never looked at by paint (slate.css paints <html>).
  const w = page({cookie: 'dark', cls: true});
  w.html.attrs['data-btr-slate'] = 'home';
  w.ui.onTheme(d => w.seen.push(d));
  w.pointAt = w.body; w.bg.set(w.body, 'rgb(255, 255, 255)');
  w.timers.shift()();
  assert.deepEqual(w.seen, [true]);
  assert.ok(!w.html.hasAttribute('data-btr-theme-plain'), 'never written on a 场记 page');
  assert.ok(!r.html.hasAttribute('data-btr-theme-plain'));
});
