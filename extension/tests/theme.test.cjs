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
  const p = {cookie, signedIn, store: {...ls}, win: {}, doc: {}, observers: [], local: {}, queue: [], sync: {uiTheme: 'system', ...sync}, onChanged: [], cookieReads: 0, csGets: [], csChange: [], shownFns: [], timers: [], bg: new Map(), pointAt: null};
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

test('an unchanged cookie never overrides the page: a page B 站 draws light stays light when shown again', () => {
  const p = page({cookie: 'dark', link: 'light', url: 'https://www.bilibili.com/video/BV1SVkHzwEPF/'});
  p.ui.onTheme(d => p.seen.push(d));
  assert.deepEqual(p.seen, [false]);
  p.fire('visibilitychange'); p.fire('pageshow', {persisted: true}); p.flush();
  assert.deepEqual(p.seen, [false]);
  assert.match(p.link.attrs.href, /light\.css/);
});

test('one listener family, no timers: the resolver never polls, and slate-boot stays the one writer of data-btr-slate-dark', () => {
  const from = SRC.indexOf('Theme is shared by the page and shadow roots'), to = SRC.indexOf('场记 or classic: which look');
  assert.ok(from > 0 && to > from + 2000, 'the resolver section is found');
  const sec = SRC.slice(from, to);
  assert.doesNotMatch(sec, /setInterval|setTimeout|requestAnimationFrame/);
  assert.doesNotMatch(sec, /data-btr-slate-dark/);
  assert.doesNotMatch(sec, /document\.cookie\s*=/, 'the cookie is read, never written');
  const boot = fs.readFileSync(path.join(__dirname, '../src/slate-boot.js'), 'utf8');
  assert.match(boot, /ui\.onTheme\(dark => put\(\{'data-btr-slate-dark'/);
  for (const f of fs.readdirSync(path.join(__dirname, '../src')).filter(f => f.endsWith('.js') && !['ui-kit.js', 'ai-core.js', 'save-x.js', 'save-client.js', 'reader.js', 'web-dark.js', 'vendor-darkreader.js'].includes(f))) {
    const s = fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');
    assert.doesNotMatch(s, /matchMedia\(['"]\(prefers-color-scheme/, `${f} keeps a theme listener of its own`);
  }
  // A page the section shell paints (html[data-btr-surface], live included) is never `plain`: the shell has a dark look.
  assert.match(SRC, /if \(html\.hasAttribute\('data-btr-slate'\) \|\| html\.hasAttribute\('data-btr-surface'\)\) return false;/);
  assert.match(SRC, /function plainKept\(\) \{\n    if \(document\.documentElement\?\.hasAttribute\('data-btr-surface'\)\) return false;/);
  assert.match(SRC, /addEventListener\('btr-surface-ready', \(\) => \{ shellNotPlain\(\); sectionSlot\(\); \}\)/);
});

test('the shared panel sheet keeps both palettes and never substitutes a custom scope', () => {
  const {ui} = page({});
  const standard = ui.scoped();
  const custom = ui.scoped('.scene');
  assert.equal(custom, standard.replaceAll('.root', '.scene'));
  assert.equal(ui.scoped('.root'), standard);
  const tokens = map => Object.entries(map).map(([k, v]) => `--btr-${k}:${v}`).join(';');
  for (const palette of [ui.LIGHT, ui.DARK]) {
    assert.ok(standard.includes(tokens(palette)));
    assert.ok(ui.page().includes(tokens(palette)));
  }
  const slate = ui.inkScoped('.root.slate', '.root.slate.dark').split('@media')[0];
  assert.ok(standard.includes(slate));
  // Extension pages wear the one look, light and dark, without an attribute to switch it.
  for (const decls of slate.match(/\{[^{}]+\}/g).slice(0, 2)) assert.ok(ui.page().includes(decls.slice(1, -1).replace(/;?color-scheme:\w+;?$/, '')), decls.slice(0, 80));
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


test('跟随系统 is the default: the OS decides, B 站\'s own choice (cookie, class) is not the answer, and its page is put in line', async () => {
  const p = page({cookie: 'light', cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  await p.answer(); await tick();
  assert.equal(p.ui.themeMode(), 'system');
  assert.deepEqual(p.seen, [false]);
  const q = page({cookie: 'light', cookieStore: true});
  q.ui.onTheme(d => q.seen.push(d));
  await q.answer(); await tick();
  q.osDark = true; q.os();
  assert.deepEqual(q.seen, [false, true], 'a dark OS is dark although B 站 chose light');
  assert.ok(q.html.classList.contains('bili_dark'), 'B 站\'s components follow');
});

test('a locked theme is not B 站\'s to move: its markers are put back, its switch changes nothing of ours', async () => {
  const p = page({cookie: 'light', mirror: 'dark', sync: {uiTheme: 'dark'}, link: 'light', cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  await p.answer(); await tick();
  assert.equal(p.ui.themeMode(), 'dark');
  assert.ok(p.html.classList.contains('bili_dark'));
  assert.match(p.link.attrs.href, /dark\.css/, 'B 站\'s stylesheet is brought to dark');
  // B 站's script (or the reader, through its own menu) turns its page light again.
  p.link.setAttribute('href', p.link.attrs.href.replace('dark.css', 'light.css'));
  p.html.classList.remove('bili_dark');
  p.cookie = 'light';
  p.fire('biliThemeChange');
  p.flush(); await tick();
  assert.equal(p.ui.themeMode(), 'dark', 'the setting stays');
  assert.equal(p.sync.uiTheme, 'dark', 'and is not written back to anything');
  assert.ok(p.html.classList.contains('bili_dark'), 'B 站\'s page is put back in line');
  assert.match(p.link.attrs.href, /dark\.css/);
  assert.ok(!p.seen.includes(false), 'the answer never flickered to light');
});

test('the old 跟随 B 站 (a stored \'bili\') is 跟随系统, in the mirror and in storage', async () => {
  const p = page({mirror: 'bili', sync: {uiTheme: 'bili'}, cookie: 'dark', cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  await p.answer(); await tick();
  assert.equal(p.ui.themeMode(), 'system');
  assert.equal(p.sync.uiTheme, 'system');
  assert.deepEqual(p.seen, [false], 'B 站\'s dark cookie is not followed');
});

test('setThemeMode answers in this page at once and stores the lock for every other page and tab', async () => {
  const p = page({cookieStore: true});
  p.ui.onTheme(d => p.seen.push(d));
  await p.answer(); await tick();
  await p.ui.setThemeMode('dark');
  assert.deepEqual(p.seen, [false, true], 'no wait for the storage round trip');
  assert.equal(p.sync.uiTheme, 'dark');
  assert.equal(p.store['btr-ui-theme-pref'], 'dark', 'the mirror the next page draws its first frame from');
  await p.ui.setThemeMode('bili');
  assert.equal(p.sync.uiTheme, 'dark', 'there is no 跟随 B 站 to set');
});

test('the capsule\'s theme button and B 站\'s hidden 主题 row (ui-kit)', () => {
  const kit = fs.readFileSync(path.join(__dirname, '../src/ui-kit.js'), 'utf8');
  // One button, in the capsule's slot, a line icon of the theme a press switches to, labelled with that action.
  assert.match(kit, /<button type="button" class="theme"><\/button>/);
  assert.match(kit, /icon\(dark \? 'sun' : 'moon', \{size: 20\}\)/);
  assert.match(kit, /dark \? '切换到浅色' : '切换到深色'/);
  assert.match(kit, /themeBtn\.addEventListener\('click', switchTheme\)/);
  // The swap runs inside one view transition (a crossfade), and stays a plain swap with less motion.
  assert.match(kit, /!reduced\.matches\) \{[\s\S]*?try \{\s*html\.toggleAttribute\('data-btr-theme-vt', true\);\s*const turn = document\.startViewTransition\(\(\) => \{ setThemeMode\(to\); \}\)/);
  // the x axis is clipped for exactly as long as the transition runs (a classic scrollbar's width of overflow), then released
  assert.match(kit, /turn\.finished\.then\(end, end\)/);
  // The bar keeps room for the button as well as for the quick panel's.
  assert.match(kit, /\(var\(--sl-dock-item\) \+ var\(--sl-s-1\)\) \* 2\)!important/);
  // B 站's own row goes; its text is the only stable handle.
  assert.match(kit, /\.avatar-panel-popover \.link-title/);
  assert.match(kit, /\^\\s\*主题/);
  assert.match(kit, /row\.style\.setProperty\('display', 'none', 'important'\)/);
  assert.ok(!/adopt\(|（扩展设置）/.test(kit), 'B 站\'s switch no longer rewrites the setting');
  const opts = fs.readFileSync(path.join(__dirname, '../ui/options.js'), 'utf8');
  assert.match(opts, /options:\[\['system','跟随系统'\],\['light','浅色'\],\['dark','深色'\]\]/);
  assert.match(opts, /uiTheme:'system'/);
  assert.ok(!/跟随 B 站/.test(opts.match(/\{key:'uiTheme'[^\n]*/)[0]));
});
