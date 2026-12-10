'use strict';
// src/focus-guard.js in a vm with a small fake page: metering by elapsed time (not by timer callbacks), ticks that
// are not lost when the service worker cannot be reached, the last good state deciding when it answers with an
// error, retiring once after an extension update, the player-frame mode, the modal keyboard and 稍后再看.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const SRC = path.join(__dirname, '../src');
const tick = () => new Promise(r => setImmediate(r));

class El {
  constructor(tag, page) { this.tag = tag; this.page = page; this.children = []; this.attrs = {}; this.listeners = {}; this.dataset = {}; this.style = {}; this.cls = new Set(); this.hidden = false; this.parent = null; this.text = null; this.disabled = false; }
  get isConnected() { return true; }
  set className(v) { this.cls = new Set(String(v).split(/\s+/).filter(Boolean)); } get className() { return [...this.cls].join(' '); }
  get classList() { const c = this.cls; return {add: x => c.add(x), remove: x => c.delete(x), toggle: (x, on) => { (on ?? !c.has(x)) ? c.add(x) : c.delete(x); }, contains: x => c.has(x)}; }
  set textContent(v) { this.text = String(v); this.children = []; } get textContent() { return this.text ?? this.children.map(c => c.textContent).join(''); }
  set innerHTML(v) { this.children = []; for (const m of String(v).matchAll(/class="(\w+)"/g)) { const c = new El('i', this.page); c.className = m[1]; this.append(c); } }
  append(...nodes) { for (const n of nodes) { n.parent?.drop(n); n.parent = this; this.children.push(n); } }
  drop(n) { const i = this.children.indexOf(n); if (i >= 0) this.children.splice(i, 1); }
  before(n) { n.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this), 0, n); }
  remove() { this.parent?.drop(this); this.parent = null; }
  replaceWith(n) { n.parent = this.parent; this.parent.children[this.parent.children.indexOf(this)] = n; this.parent = null; }
  contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
  setAttribute(k, v) { this.attrs[k] = String(v); } removeAttribute(k) { delete this.attrs[k]; } getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  attachShadow() { this.shadow = new El('#shadow', this.page); this.shadow.host = this; Object.defineProperty(this.shadow, 'activeElement', {get: () => this.page.active}); return this.shadow; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  is(sel) { return sel.split(',').some(s => { s = s.trim(); return s === '[hidden]' ? this.hidden : s[0] === '.' ? this.cls.has(s.slice(1)) : this.tag === s; }); }
  querySelector(sel) { return this.all().find(n => n.is(sel)) || null; }
  querySelectorAll(sel) { return this.all().filter(n => n.is(sel)); }
  closest(sel) { for (let x = this; x; x = x.parent) if (x.is(sel)) return x; return null; }
  focus() { this.page.active = this; }
  animate() { return {finished: Promise.resolve()}; }
  click() { return Promise.all((this.listeners.click || []).map(f => f({preventDefault() {}}))); }
}

/** A page with one main <video>. answer(msg) plays the service worker; throw there to make it unreachable. */
function page({url = 'https://www.bilibili.com/video/BV1SVkHzwEPF/', top = true, sync = {}, answer = () => state(0, 0, {enabled: false}), videos = 1, playing = true, local = {}} = {}) {
  const p = {now: 1000, sent: [], timers: [], toasts: [], cleared: 0, created: [], active: null, doc: {}, win: {}, onMessage: [], onSync: [], fetches: [], cookie: '', answer, runtimeId: 'ext'};
  class HTMLVideoElement { constructor() { this.offsetWidth = 818; this.paused = !playing; this.ended = false; this.readyState = 4; this.pauses = 0; } pause() { this.paused = true; this.pauses++; } }
  p.videos = Array.from({length: videos}, () => new HTMLVideoElement());
  const root = new El('html', p);
  const document = {
    documentElement: root, fullscreenElement: null, hidden: false, exits: 0,
    get cookie() { return p.cookie; },
    exitFullscreen() { this.exits++; this.fullscreenElement = null; return Promise.resolve(); },
    createElement: tag => { const e = new El(tag, p); p.created.push(e); return e; },
    querySelectorAll: sel => (sel === 'video' ? p.videos : []),
    addEventListener: (t, f) => (p.doc[t] ||= []).push(f),
    removeEventListener: (t, f) => { p.doc[t] = (p.doc[t] || []).filter(x => x !== f); }
  };
  const u = new URL(url);
  const chrome = {
    runtime: {get id() { return p.runtimeId; },
      sendMessage(msg) { if (!p.runtimeId) throw new Error('Extension context invalidated.'); p.sent.push(structuredClone(msg)); return new Promise((res, rej) => { try { res(p.answer(msg)); } catch (e) { rej(e); } }); },
      onMessage: {addListener: f => p.onMessage.push(f)}},
    storage: {sync: {get: async d => ({...d, ...sync}), onChanged: {addListener: f => p.onSync.push(f)}}, local: {get: async () => local},
      onChanged: {addListener() { throw new Error('the generic storage.onChanged delivers every local write to this page'); }}}
  };
  const ctx = {chrome, document, location: {href: u.href, hostname: u.hostname, pathname: u.pathname}, performance: {now: () => p.now}, console, URL, URLSearchParams, Date, Promise, Math, Set,
    HTMLVideoElement, matchMedia: () => ({matches: true}), setInterval: f => { p.timers.push(f); p.ids.set(f, ++p.nextId); return p.nextId; }, clearInterval: id => { const f = [...p.ids].find(([, i]) => i === id)?.[0]; if (!f) return; p.cleared++; p.ids.delete(f); p.timers.splice(p.timers.indexOf(f), 1); }, setTimeout: () => 0, clearTimeout() {},
    addEventListener: (t, f, c) => (p.win[t] ||= []).push(f), fetch: async (url, init) => { p.fetches.push({url, init}); return {json: async () => p.later}; }};
  p.ids = new Map(); p.nextId = 0;
  // ui-kit's one toast, as a record: the overlay is drawn by focus-guard itself, every notice goes through this.
  ctx.__BTR_UI__ = {toast: (text, o = {}) => { p.toasts.push({text, ...o}); }, scoped: () => '', skin: () => () => {}, isSlate: () => false, icon: () => '', whenActive: fn => fn()};
  ctx.window = ctx; ctx.globalThis = ctx; ctx.top = top ? ctx : {};
  vm.createContext(ctx);
  for (const f of ['focus-core.js', 'focus-guard.js']) vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, {filename: f});
  /** Let `ms` pass and fire the 1 s timer once (a throttled tab fires it late). */
  p.step = async (ms = 1000) => { p.now += ms; p.timers.forEach(f => f()); await tick(); };
  p.fire = async (type, target = p.videos[0]) => { (p.doc[type] || []).forEach(f => f({target, type})); await tick(); };
  p.message = async msg => { p.onMessage.forEach(f => f(msg, {id: 'ext'})); await tick(); };
  p.ticks = () => p.sent.filter(m => m.type === 'focus-tick');
  p.seconds = () => p.ticks().reduce((n, m) => n + m.seconds, 0);
  p.texts = () => [...root.all().flatMap(h => (h.shadow ? h.shadow.all() : [])).map(n => n.text).filter(Boolean), ...p.toasts.map(t => t.text)];
  p.overlay = () => root.all().map(h => h.shadow?.querySelector('.backdrop')).find(Boolean) || null;
  p.button = label => root.all().flatMap(h => (h.shadow ? h.shadow.all() : [])).find(n => n.tag === 'button' && n.text && n.text.includes(label));
  p.key = (key, more = {}, type = 'keydown') => { const e = {type, key, stopped: false, prevented: false, stopImmediatePropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...more}; (p.win[type] || []).forEach(f => f(e)); return e; };
  p.document = document; p.ctx = ctx;
  return p;
}
const meter = (limit, seconds, resetAt = 0) => ({seconds, limit, resetAt, percent: limit ? Math.min(100, Math.round(seconds / limit * 100)) : 0, remaining: limit ? Math.max(0, limit - seconds) : null});
/** What the service worker answers. */
const state = (used = 0, limit = 5400, more = {}) => ({block: null, window: meter(limit, used, Date.now() + 3600000), week: meter(0, used), videos: 1, videoLimit: 0, snoozes: 0, sessionSeconds: 0,
  remaining: limit ? Math.max(0, limit - used) : null, enabled: true, strict: false, locked: false, lockHasPassword: false, saveError: false, ...more});
const blockedState = (kind = 'window', more = {}) => state(5400, 5400, {block: {kind, resetAt: Date.now() + 3600000}, ...more});

test('time is measured between looks at the clock, so late timers in a background tab lose nothing', async () => {
  const p = page(); await tick();
  await p.step(); // The first look only notes that the video is playing.
  for (const ms of [1000, 1000, 9000, 1000, 14000, 2000, 1000, 20000, 1000, 10000]) await p.step(ms); // 60 s, 10 callbacks
  (p.win.pagehide || []).forEach(f => f()); await tick(); // Leaving the page sends what is left.
  assert.equal(p.seconds(), 60, 'the old counter would have reported 10 s');
  assert.ok(p.ticks().every(m => m.seconds <= 30 && m.id === 'BV1SVkHzwEPF'));
  assert.ok(p.ticks().length <= 5, `${p.ticks().length} reports for a minute`);
});

test('one look adds at most 30 s: a night of sleep with the video open is not counted', async () => {
  const p = page(); await tick();
  await p.step(); await p.step(8 * 3600000);
  assert.equal(p.seconds(), 30);
  await p.step(1000); await p.step(1000);
  assert.equal(p.seconds(), 30, 'and normal counting goes on afterwards');
});

test('play and pause are sampled when they happen; a paused video adds nothing; reports come every 15 s', async () => {
  const p = page({playing: false}); await tick();
  for (let i = 0; i < 5; i++) await p.step();
  assert.equal(p.ticks().length, 0);
  p.now += 400; p.videos[0].paused = false; await p.fire('playing'); // Starts 0.4 s after a timer callback …
  for (let i = 0; i < 6; i++) await p.step();                        // … 6 callbacks later: 6 s − 0.4 s played.
  p.now += 700; p.videos[0].paused = true; await p.fire('pause');    // Paused 0.7 s after the last callback.
  await p.step(300);
  assert.equal(p.seconds(), 6, '5.6 + 0.7 = 6.3 s played: 6 whole seconds are reported once it pauses');
  for (let i = 0; i < 30; i++) await p.step();
  assert.equal(p.seconds(), 6);
  p.videos[0].paused = false; await p.fire('playing');
  for (let i = 0; i < 14; i++) await p.step();
  assert.equal(p.ticks().length, 1, 'nothing more for 14 s');
  await p.step();
  assert.deepEqual(p.ticks().map(m => m.seconds), [6, 15], 'then one report of 15 s (the 0.3 s left over ride along)');
});

test('a limit that is nearer than 15 s is reported exactly when it is reached', async () => {
  let used = 5400 - 4;
  const p = page({sync: {focusEnabled: true}, answer: m => (m.type === 'focus-tick' ? (used += m.seconds, used >= 5400 ? blockedState() : state(used)) : state(used))});
  await tick(); await p.step();
  for (let i = 0; i < 4; i++) await p.step();
  assert.deepEqual(p.ticks().map(m => m.seconds), [4]);
  assert.ok(p.overlay(), 'the overlay is up after exactly 4 more seconds');
  assert.equal(p.videos[0].paused, true);
});

test('a tick that fails is given back and sent again, bounded, and never retried every second', async () => {
  let down = true;
  const p = page({answer: m => { if (down) throw new Error('Could not establish connection. Receiving end does not exist.'); return state(0, 0, {enabled: false}); }});
  await tick(); await p.step();
  for (let i = 0; i < 40; i++) await p.step();
  assert.deepEqual(p.ticks().map(m => m.seconds), [15, 30], 'tries at 15 s and again at 30 s with everything so far, not 40 times');
  down = false;
  for (let i = 0; i < 20; i++) await p.step();
  const ok = p.ticks().slice(2);
  assert.equal(ok.reduce((n, m) => n + m.seconds, 0), 60, 'all 60 s arrive once the worker is back');
  assert.ok(ok.every(m => m.seconds <= 30));
  // A long outage keeps at most five minutes.
  down = true; const before = p.seconds();
  for (let i = 0; i < 900; i++) await p.step();
  down = false; p.sent.length = 0;
  for (let i = 0; i < 16; i++) await p.step();
  assert.ok(p.seconds() >= 300 && p.seconds() <= 316, `${p.seconds()} s after a 15-minute outage (was ${before})`);
});

test('an {error} answer never replaces the state: the quota stays on and is enforced from the last good answer', async () => {
  let broken = false;
  const p = page({sync: {focusEnabled: true}, answer: m => (broken ? {error: 'QUOTA_BYTES quota exceeded'} : state(5400 - 20))});
  await tick(); await p.step();
  for (let i = 0; i < 15; i++) await p.step();
  assert.equal(p.overlay(), null);
  broken = true; // 20 s are left, and from now on the worker only answers with errors.
  for (let i = 0; i < 18; i++) await p.step();
  assert.equal(p.overlay(), null, '18 s unsent: still inside the 20 s that were left');
  assert.equal(p.videos[0].paused, false);
  for (let i = 0; i < 3; i++) await p.step();
  assert.ok(p.overlay(), 'the limit is enforced locally as soon as the unsent time reaches what was left');
  assert.ok(p.texts().includes('这 5 小时的额度用完啦'));
  assert.equal(p.videos[0].paused, true);
  // A play attempt is undone, as with a real block.
  p.videos[0].paused = false; await p.fire('play'); assert.equal(p.videos[0].paused, true);
  // When the worker answers again its state takes over (here: there is time left after all).
  broken = false; p.answer = () => state(5400 - 600);
  for (let i = 0; i < 16; i++) await p.step();
  assert.equal(p.overlay(), null);
});

test('storage write failed in the worker: the page says so once and keeps going', async () => {
  const p = page({sync: {focusEnabled: true}, answer: () => state(100, 5400, {saveError: true})});
  await tick(); await p.step();
  for (let i = 0; i < 31; i++) await p.step();
  assert.equal(p.texts().filter(t => t.includes('没能存进浏览器')).length, 1);
  assert.equal(p.overlay(), null);
});

test('after an extension update the old script stops its timer and says so once', async () => {
  const p = page(); await tick();
  await p.step(); await p.step();
  p.runtimeId = undefined; // chrome.runtime.id disappears when the context is invalidated.
  for (let i = 0; i < 5; i++) await p.step();
  assert.equal(p.cleared, 1, 'timer stopped');
  assert.deepEqual(p.texts().filter(t => t.includes('扩展已更新')), ['扩展已更新，请刷新页面']);
  assert.equal(p.toasts.find(t => t.text.includes('扩展已更新')).action.label, '刷新', 'with a button to reload, and no time limit');
  assert.equal(p.toasts.find(t => t.text.includes('扩展已更新')).timeout, 0);
  const sent = p.sent.length;
  await p.fire('pause'); await p.fire('play'); (p.win.pagehide || []).forEach(f => f());
  assert.equal(p.sent.length, sent, 'nothing is sent any more');
  // The other way to find out: sendMessage itself rejects.
  const q = page({answer: () => { throw new Error('Extension context invalidated.'); }}); await tick();
  await q.step(); for (let i = 0; i < 40; i++) await q.step();
  assert.equal(q.cleared, 1); assert.equal(q.ticks().length, 1);
  assert.equal(q.texts().filter(t => t.includes('扩展已更新')).length, 1);
  // A page with nothing playing (search, dynamics) has no timer at all, and so nothing to retire or say.
  const quiet = page({url: 'https://search.bilibili.com/all?keyword=x', videos: 0}); await tick();
  assert.equal(quiet.timers.length, 0);
  quiet.runtimeId = undefined; await quiet.step();
  assert.deepEqual(quiet.texts(), []);
});

test('player frame on live.bilibili.com: idle until a video plays, then meters and pauses, and never draws anything', async () => {
  let used = 0;
  const p = page({url: 'https://live.bilibili.com/blanc/7734200?liteVersion=true', top: false, playing: false, sync: {focusEnabled: true},
    answer: m => (m.type === 'focus-tick' ? (used += m.seconds, used >= 30 ? blockedState() : state(5400 - 30 + used)) : state(5400 - 30 + used))});
  await tick();
  assert.equal(p.timers.length, 0, 'no timer in a frame that plays nothing'); assert.equal(p.sent.length, 0);
  p.videos[0].paused = false; await p.fire('playing');
  assert.equal(p.timers.length, 1);
  await p.step(); for (let i = 0; i < 31; i++) await p.step();
  assert.ok(p.ticks().every(m => m.id === 'live7734200'));
  assert.equal(p.seconds(), 30);
  assert.equal(p.videos[0].paused, true, 'the frame pauses its own player');
  assert.equal(p.created.length, 0, 'the overlay belongs to the top page');
  // The top page lifted the limit: the frame is told to ask again and lets the player run.
  const checks = p.sent.filter(m => m.type === 'focus-check').length;
  p.answer = () => state(5400 - 300);
  await p.message({type: 'focus-refresh'});
  assert.equal(p.sent.filter(m => m.type === 'focus-check').length, checks + 1);
  p.videos[0].paused = false; await p.fire('play'); assert.equal(p.videos[0].paused, false);
  // Frames of other sites' pages are never metered (the manifest does not even inject there).
  const other = page({url: 'https://www.bilibili.com/blackboard/x.html', top: false}); await tick();
  assert.equal(other.timers.length, 0); assert.deepEqual(Object.keys(other.doc), []);
});

test('top page of an 活动直播间 (no <video> of its own): the frame\'s answer raises the overlay here', async () => {
  const p = page({url: 'https://live.bilibili.com/activity/gala.html', videos: 0, sync: {focusEnabled: true}, answer: () => state(100)});
  await tick(); await p.step();
  assert.equal(p.overlay(), null);
  await p.message({type: 'focus-frame', id: 'live7734200', state: blockedState()});
  assert.ok(p.overlay(), 'shown although this address has no room number');
  assert.ok(p.sent.some(m => m.type === 'focus-frames'), 'and the frames are asked to check again at once');
  await p.message({type: 'focus-frame', id: 'live7734200', state: {error: 'x'}});
  assert.ok(p.overlay(), 'a broken relay does not lift it');
  await p.message({type: 'focus-frame', id: 'live7734200', state: state(100)});
  assert.equal(p.overlay(), null);
  const sneaky = page({sync: {focusEnabled: true}, answer: () => state(100)}); await tick();
  sneaky.onMessage.forEach(f => f({type: 'focus-frame', id: 'x', state: blockedState()}, {id: 'other-extension'}));
  assert.equal(sneaky.overlay(), null);
});

test('while the overlay is up, plain keys never reach the page; shortcuts with modifiers do', async () => {
  const p = page({sync: {focusEnabled: true}, answer: () => blockedState('window', {locked: true, lockHasPassword: true})});
  await tick(); await p.step();
  assert.ok(p.overlay());
  assert.equal(p.document.exits, 0);
  // Typing in the password field: the page must not see it, the field must still get it (no preventDefault).
  await p.button('需要密码').click();
  const input = p.overlay().querySelector('input'); assert.equal(p.active, input);
  for (const key of ['f', 'm', 'd', 'ArrowRight', ' ', ']', 'q', 'Enter']) for (const type of ['keydown', 'keypress', 'keyup']) {
    const e = p.key(key, {}, type);
    assert.equal(e.stopped, true, `${type} ${key}`); assert.equal(e.prevented, false, `${type} ${key}`);
  }
  // Focus on the dialog itself: Space / Enter / k do nothing at all.
  p.overlay().querySelector('.card').focus();
  for (const key of [' ', 'Enter', 'k', 'f']) { const e = p.key(key); assert.equal(e.stopped && e.prevented, true, key); }
  // Tab stays inside the dialog.
  const tab = p.key('Tab'); assert.equal(tab.prevented, true); assert.ok(p.overlay().contains(p.active) && p.active.tag !== 'div');
  // Browser and extension shortcuts pass.
  for (const more of [{altKey: true}, {ctrlKey: true}, {metaKey: true}]) assert.equal(p.key('t', more).stopped, false);
  assert.equal(p.key('F5').stopped, false); assert.equal(p.key('F11').stopped, false);
  // No overlay: the keyboard is the page's.
  const free = page({sync: {focusEnabled: true}, answer: () => state(10)}); await tick(); await free.step();
  assert.equal(free.key('f').stopped, false);
});

test('the overlay cannot hide behind fullscreen', async () => {
  const p = page({sync: {focusEnabled: true}, answer: () => state(10)}); await tick(); await p.step();
  p.document.fullscreenElement = {contains: () => true};
  p.answer = () => blockedState();
  (p.doc.visibilitychange || []).forEach(f => f()); await tick();
  assert.ok(p.overlay()); assert.ok(p.document.exits >= 1); assert.equal(p.document.fullscreenElement, null);
  p.document.fullscreenElement = {contains: () => true}; (p.doc.fullscreenchange || []).forEach(f => f());
  assert.equal(p.document.fullscreenElement, null, 'entering fullscreen under the overlay is undone');
});

test('存到稍后再看: asks B 站 with the page\'s login, keeps the block, and explains itself when logged out', async () => {
  const p = page({sync: {focusEnabled: true}, answer: () => blockedState()});
  await tick(); await p.step();
  const b = p.button('存到稍后再看'), note = p.overlay().querySelector('.note');
  assert.ok(b); assert.equal(note.hidden, true);
  await b.click();
  assert.equal(p.fetches.length, 0, 'logged out: no request');
  assert.match(note.text, /^登录 B 站后可用/); assert.equal(note.hidden, false); assert.equal(b.disabled, false);
  p.cookie = 'buvid3=x; bili_jct=test-csrf-token; sid=y';
  p.later = {code: 90001, message: '稍后再看列表已满'}; await b.click();
  assert.equal(p.fetches.length, 1); assert.match(note.text, /满了/); assert.equal(b.disabled, false);
  p.later = {code: -101, message: '账号未登录'}; await b.click(); assert.match(note.text, /^登录 B 站后可用/);
  p.later = {code: 0}; await b.click();
  const {url, init} = p.fetches.at(-1);
  assert.equal(url, 'https://api.bilibili.com/x/v2/history/toview/add');
  assert.equal(init.method, 'POST'); assert.equal(init.credentials, 'include');
  assert.equal(init.body.toString(), 'bvid=BV1SVkHzwEPF&csrf=test-csrf-token');
  assert.equal(b.text, '已存到稍后再看'); assert.equal(b.disabled, true); assert.ok(note.cls.has('ok'));
  assert.ok(p.overlay(), 'still blocked'); assert.equal(p.videos[0].paused, true);
  // av links use the aid; live rooms and 番剧 have no such button; a Pomodoro break does not offer it.
  const av = page({url: 'https://www.bilibili.com/video/av170001', sync: {focusEnabled: true}, answer: () => blockedState()}); await tick(); await av.step();
  av.cookie = 'bili_jct=t'; av.later = {code: 0}; await av.button('存到稍后再看').click();
  assert.equal(av.fetches[0].init.body.toString(), 'aid=170001&csrf=t');
  for (const [url, kind] of [['https://live.bilibili.com/21452505', 'window'], ['https://www.bilibili.com/bangumi/play/ep123', 'week'], ['https://www.bilibili.com/video/BV1SVkHzwEPF/', 'break']]) {
    const q = page({url, sync: {focusEnabled: true}, answer: () => blockedState(kind, kind === 'break' ? {block: {kind, until: Date.now() + 60000}} : {})}); await tick(); await q.step();
    assert.ok(q.overlay(), url); assert.equal(q.button('存到稍后再看'), undefined, url);
  }
});

test('settings are read once and listened for on the sync area only', async () => {
  let quota = true;
  const p = page({sync: {focusEnabled: true}, answer: () => state(10, 5400, {enabled: quota})}); await tick();
  assert.equal(p.onSync.length, 1);
  quota = false; // The service worker has the last word on whether the quota is on (a lock may forbid "off").
  p.onSync[0]({focusEnabled: {newValue: false}}); await tick();
  await p.step(); for (let i = 0; i < 16; i++) await p.step();
  assert.equal(p.sent.filter(m => m.type === 'focus-tick').length, 1, 'statistics still meter with the quota off');
  p.onSync[0]({statsEnabled: {newValue: false}}); p.sent.length = 0;
  assert.equal(p.timers.length, 0, 'both off: no timer');
  for (let i = 0; i < 40; i++) await p.step();
  assert.equal(p.sent.length, 0, 'both off: nothing is sent');
});

test('the 1 s timer exists only while a main video plays (or a block is held), and never measures videos per tick', async () => {
  const p = page({playing: false}); await tick();
  assert.equal(p.timers.length, 0, 'paused: no timer');
  let reads = 0; const v = p.videos[0], w = v.offsetWidth; Object.defineProperty(v, 'offsetWidth', {get: () => { reads++; return w; }});
  v.paused = false; await p.fire('playing');
  assert.equal(p.timers.length, 1, 'playing: one timer');
  const before = reads;
  for (let i = 0; i < 20; i++) await p.step();
  assert.equal(reads, before, 'no size reads while it ticks');
  v.paused = true; await p.fire('pause');
  assert.equal(p.timers.length, 0, 'paused again: the timer is gone');
  // A hover preview (narrow) never counts as the main video.
  const q = page({playing: false}); await tick();
  const small = q.videos[0]; Object.defineProperty(small, 'offsetWidth', {value: 200}); small.paused = false;
  const r = page({playing: false, videos: 0}); await tick();
  r.document.querySelectorAll = () => [small]; small.paused = false; await r.fire('playing', small);
  assert.equal(r.timers.length, 0, 'a 200px preview playing starts nothing');
});

test('feature gate: with the quota and the statistics both off the script listens to nothing, and arms when one is turned on', async () => {
  const p = page({sync: {focusEnabled: false, statsEnabled: false}}); await tick();
  assert.deepEqual(Object.keys(p.doc).filter(t => ['playing', 'pause', 'play', 'visibilitychange', 'fullscreenchange'].includes(t)), []);
  assert.deepEqual(Object.keys(p.win).filter(t => /^key|pagehide/.test(t)), []);
  assert.equal(p.onMessage.length, 0);
  assert.equal(p.timers.length, 0);
  assert.equal(p.sent.length, 0, 'the service worker is not woken');
  // 观看周报 switched on in the options: the media listeners and the clock come with it, a playing video included.
  p.onSync.forEach(f => f({statsEnabled: {newValue: true}})); await tick();
  assert.ok((p.doc.playing || []).length === 1 && (p.win.keydown || []).length === 1 && p.onMessage.length === 1);
  assert.equal(p.timers.length, 1);
  p.onSync.forEach(f => f({focusEnabled: {newValue: true}})); await tick();
  assert.equal((p.doc.playing || []).length, 1, 'armed once');
});
