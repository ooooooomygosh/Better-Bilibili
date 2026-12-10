/* BiliThrottle hydration signal — MAIN world, www.bilibili.com, document_start.
 * B 站's pages are server-rendered and then hydrated by Vue. Any node a content script inserts into the app's tree
 * before hydration finishes makes Vue's hydration mismatch; Vue then throws away the native markup (on the homepage
 * it was observed rendering the recommendation cards into our toolbar host, where they are invisible), which is what
 * left the homepage blank. So once hydration is over we mark <html data-btr-hydrated> for the isolated-world
 * scripts, which wait for it before touching the tree (lifecycle.js whenHydrated):
 *   'vue'  — Vue 3 (the homepage) sets #app.__vue_app__ right after it has hydrated, in the same task;
 *   'vue2' — Vue 2 (the video page) sets #app.__vue__ = vm right after its patch has hydrated the root (it writes
 *            null there first, then the vm).
 * The mark is set synchronously, inside that write: as soon as the parser has created #app, the element gets
 * pass-through __vue_app__ / __vue__ accessors of its own (configurable; the first real value replaces the accessor
 * with a plain property and marks). No timer polls the page.
 * Backups, for an app that mounts elsewhere or replaces the root: Vue 2 takes data-server-rendered off its root when
 * it hydrates, and Vue 3 sets data-v-app on its container; both are watched as attributes, and a root that leaves
 * the document once it is parsed counts as hydrated. Pages without a Vue root get the mark after the load event plus a
 * short grace (1.5 s), never later than 12 s. A server-rendered root still waiting for Vue is given longer after the
 * load event (6 s): on a video page the load event can come well before Vue 2 has hydrated (seen: load at 1.8 s,
 * hydration at 3.7 s), and marking at load + 1.5 s then told every script the tree was safe to touch while it was not.
 */
(function () {
  'use strict';
  if (window.top !== window || window.__BTR_HYDRATION_SIGNAL__) return;
  window.__BTR_HYDRATION_SIGNAL__ = true;
  const doc = document, html = doc.documentElement;
  const SSR = '#app[data-server-rendered], body > [data-server-rendered]';
  const timers = [], unhooks = [];
  let done = false, finder = null, rootWatch = null, app = null, ssrSeen = false;

  function mark(how) {
    if (done) return;
    done = true;
    for (const t of timers) clearTimeout(t);
    finder?.disconnect(); rootWatch?.disconnect();
    for (const f of unhooks) f();
    try { html.setAttribute('data-btr-hydrated', how); } catch (_) {}
  }

  // A pass-through accessor on the root element itself: Vue's own write is the signal. B 站 reads nothing through it
  // before the write (the getter returns what was last written, undefined at first).
  function hook(el, key, how) {
    if (Object.prototype.hasOwnProperty.call(el, key)) { if (el[key]) mark(how); return; }
    let value;
    try {
      Object.defineProperty(el, key, {
        configurable: true, enumerable: false,
        get: () => value,
        set(v) {
          value = v;
          if (!v) return; // Vue 2 clears the previous root's __vue__ (here the same element) before it sets the vm.
          try { delete el[key]; el[key] = v; } catch (_) {}
          mark(how);
        }
      });
      // Once marked, an accessor Vue never wrote through is taken off again (a value it did write stays, as data).
      unhooks.push(() => {
        if (Object.getOwnPropertyDescriptor(el, key)?.get === undefined) return;
        try { delete el[key]; if (value !== undefined) el[key] = value; } catch (_) {}
      });
    } catch (_) {}
  }

  function found(el) {
    app = el;
    hook(el, '__vue_app__', 'vue');
    hook(el, '__vue__', 'vue2');
    if (done) return;
    if (el.hasAttribute('data-server-rendered')) ssrSeen = true;
    rootWatch = new MutationObserver(check);
    rootWatch.observe(el, {attributes: true, attributeFilter: ['data-server-rendered', 'data-v-app']});
    // A root Vue replaced instead of hydrating it (a mismatch) leaves its parent.
    if (el.parentNode) rootWatch.observe(el.parentNode, {childList: true});
  }
  function check() {
    if (done) return;
    if (!app) {
      const el = doc.getElementById('app') || doc.querySelector(SSR);
      if (el) found(el);
      return;
    }
    const parsed = doc.readyState !== 'loading';
    if (!app.isConnected) { if (parsed) mark(doc.getElementById('app')?.__vue_app__ ? 'vue' : 'vue2'); return; }
    if (app.hasAttribute('data-v-app')) return mark('vue');
    // Only once the document is parsed: a root that is still arriving is not one that went.
    if (ssrSeen && parsed && !app.hasAttribute('data-server-rendered')) mark('vue2');
  }
  // #app arrives with the parser: until then the document's structure is watched, from then on only the root.
  check();
  if (!app && !done) {
    finder = new MutationObserver(() => { check(); if (app || done) { finder.disconnect(); finder = null; } });
    finder.observe(doc, {childList: true, subtree: true});
  }
  addEventListener('DOMContentLoaded', () => {
    check();
    finder?.disconnect(); finder = null;
  }, {once: true});

  addEventListener('load', () => {
    if (done) return;
    timers.push(setTimeout(() => {
      if (done) return;
      if (!doc.querySelector(SSR)) return mark('load');
      timers.push(setTimeout(() => mark('load'), 4500));
    }, 1500));
  }, {once: true});
  timers.push(setTimeout(() => mark('timeout'), 12000));
})();
