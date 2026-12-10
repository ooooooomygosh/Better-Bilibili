'use strict';
// hydration-signal.js (MAIN world, document_start): <html data-btr-hydrated> is set inside Vue's own write of the
// root's __vue_app__ / __vue__ (synchronously, master plan WP-4 R7), with attribute and load-event backups and no
// polling. Run in a vm context with a small document, MutationObserver and timer stand-ins.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const CODE = fs.readFileSync(path.join(__dirname, '../src/hydration-signal.js'), 'utf8');

function el(attrs = []) {
  const a = new Set(attrs);
  const node = {isConnected: true, parentNode: {}, hasAttribute: k => a.has(k),
    setAttr(k) { a.add(k); notify(node, k); }, removeAttr(k) { a.delete(k); notify(node, k); }};
  return node;
}
let notify = () => {};

function page({app = null, ssr = false, readyState = 'loading'} = {}) {
  const marks = [], timers = new Map(), observers = new Set(), on = {};
  let now = 0, id = 0, root = app;
  class MutationObserver {
    constructor(fn) { this.fn = fn; this.targets = []; }
    observe(target, opts) { this.targets.push({target, opts}); observers.add(this); }
    disconnect() { observers.delete(this); this.targets = []; }
  }
  notify = (target, name) => {
    for (const o of [...observers]) if (o.targets.some(t => t.target === target && (!t.opts.attributeFilter || t.opts.attributeFilter.includes(name)))) o.fn([{target, attributeName: name}]);
  };
  const html = {setAttribute: (k, v) => marks.push([k, v]), hasAttribute: () => false};
  const document = {
    get readyState() { return readyState; }, documentElement: html,
    getElementById: k => (k === 'app' && root?.isConnected ? root : null),
    querySelector: sel => (sel.includes('data-server-rendered') && root?.isConnected && root.hasAttribute('data-server-rendered') ? root : null)
  };
  const ctx = {document, MutationObserver, Object,
    addEventListener: (t, f) => { on[t] = f; },
    setTimeout: (f, ms) => { timers.set(++id, {f, at: now + ms}); return id; },
    clearTimeout: t => timers.delete(t),
    setInterval() { throw new Error('no polling'); }};
  ctx.window = ctx; ctx.top = ctx;
  vm.runInNewContext(CODE, ctx);
  const api = {
    marks, observers, get mark() { return marks.find(m => m[0] === 'data-btr-hydrated')?.[1]; },
    // The parser created #app (a childList record on the document).
    parse(node) { root = node; for (const o of [...observers]) o.fn([{type: 'childList'}]); },
    set readyState(v) { readyState = v; },
    fire(type) { on[type]?.(); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]); now = next[1].at; next[1].f();
      }
      now = end;
    },
    pending: () => timers.size
  };
  return api;
}

test('Vue 3: the mark is set inside the write of #app.__vue_app__, and the accessors come off again', () => {
  const app = el(['data-server-rendered']);
  const p = page({app});
  assert.equal(p.mark, undefined);
  const vue = {version: '3'};
  app.__vue_app__ = vue;
  assert.equal(p.mark, 'vue', 'in the same task as the write');
  assert.equal(app.__vue_app__, vue, 'the page reads back what it wrote');
  assert.equal(Object.getOwnPropertyDescriptor(app, '__vue_app__').get, undefined, 'a plain property from then on');
  assert.equal(Object.getOwnPropertyDescriptor(app, '__vue__'), undefined, 'the accessor Vue never used is taken off');
  assert.equal(p.observers.size, 0, 'nothing left watching');
  assert.equal(p.pending(), 0, 'no timer left');
});

test('Vue 2: null first (clearing the previous root), then the vm marks', () => {
  const app = el(['data-server-rendered']);
  const p = page({app});
  app.__vue__ = null;
  assert.equal(p.mark, undefined, 'the clearing write is not hydration');
  const vm2 = {_isVue: true};
  app.__vue__ = vm2;
  assert.equal(p.mark, 'vue2');
  assert.equal(app.__vue__, vm2);
  assert.equal(Object.getOwnPropertyDescriptor(app, '__vue__').writable, true);
});

test('#app created by the parser after document_start is found through the document, then only the root is watched', () => {
  const p = page();
  assert.equal(p.observers.size, 1, 'the document, until #app exists');
  const app = el(['data-server-rendered']);
  p.parse(app);
  assert.ok(p.observers.size > 0 && [...p.observers].every(o => o.targets.every(t => !t.opts.subtree)), 'no subtree observer once the root is known');
  app.__vue__ = {};
  assert.equal(p.mark, 'vue2');
});

test('backups: data-v-app, data-server-rendered removed after parsing, a root that left', () => {
  let app = el();
  let p = page({app});
  app.setAttr('data-v-app');
  assert.equal(p.mark, 'vue', 'Vue 3 mounted on its container without writing through the hook');

  app = el(['data-server-rendered']);
  p = page({app, readyState: 'loading'});
  app.removeAttr('data-server-rendered');
  assert.equal(p.mark, undefined, 'still parsing: a root that is still arriving is not one that went');
  p.readyState = 'interactive';
  p.fire('DOMContentLoaded');
  assert.equal(p.mark, 'vue2', 'Vue 2 took data-server-rendered off its root');

  app = el(['data-server-rendered']);
  p = page({app, readyState: 'interactive'});
  app.isConnected = false;
  app.removeAttr('data-server-rendered');
  assert.equal(p.mark, 'vue2', 'Vue replaced the root (a mismatch) instead of hydrating it');
});

test('the load event stands in only for pages without a waiting server-rendered root; 12 s at the most', () => {
  // No Vue root at all: 1.5 s after load.
  let p = page({readyState: 'complete'});
  p.fire('load'); p.advance(1499);
  assert.equal(p.mark, undefined);
  p.advance(1);
  assert.equal(p.mark, 'load');

  // Seen on a cold load of BV1TmsS6DEwP?p=3: load at 1.8 s, Vue 2 hydrated at 3.7 s. A server-rendered root still
  // waiting gets 6 s after load, then the mark comes anyway.
  const app = el(['data-server-rendered']);
  p = page({app, readyState: 'complete'});
  p.fire('load'); p.advance(2000);
  assert.equal(p.mark, undefined, 'Vue has not hydrated yet: no mark 2 s after load');
  app.__vue__ = {};
  assert.equal(p.mark, 'vue2', 'Vue itself, before the fallback');
  p = page({app: el(['data-server-rendered']), readyState: 'complete'});
  p.fire('load'); p.advance(5999);
  assert.equal(p.mark, undefined);
  p.advance(1);
  assert.equal(p.mark, 'load', 'but not forever');

  p = page({app: el(['data-server-rendered'])});
  p.advance(12000);
  assert.equal(p.mark, 'timeout', 'no load event within 12 s');
  assert.equal(p.marks.length, 1, 'set once');
});

test('top frame only, once per page', () => {
  const ctx = {window: null, top: {}, document: {}};
  ctx.window = ctx;
  vm.runInNewContext(CODE, ctx);
  assert.equal(ctx.__BTR_HYDRATION_SIGNAL__, undefined, 'a frame does nothing');
  assert.doesNotMatch(CODE.replace(/\/\*[\s\S]*?\*\//g, ''), /setInterval|requestAnimationFrame/, 'no polling');
});
