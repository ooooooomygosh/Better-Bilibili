/* BiliThrottle need — isolated world, every B 站 page, the first file of the document_idle pass (its callers,
 * quick-panel.js and slate-watch.js, run after it in that pass; nothing at document_start asks for code). Keeping it
 * out of the document_start pass keeps that pass, which the parser waits on, to what the first frame needs.
 * Code that most visits never run is not injected by the manifest: need(name) loads it the first time it is wanted,
 * as a module import of the extension's own file (web_accessible_resources with use_dynamic_url, so a page cannot
 * probe for the extension by a fixed URL). The files are the same classic scripts the manifest used to inject: each
 * sets its globalThis.__BTR_*__ and keeps its own load guard, and a module evaluates in this isolated world.
 *   need(name | 'src/file.js' | [files]) → Promise, resolved once every file of the bundle has run, in order; a file
 *   is fetched and run at most once per page.
 *
 * Bundles asked for by name or file: the AI panel and AI 换推荐 (below), the quick panel's body (quick-panel.js, the
 * first time its entry is hovered or focused), ai-core.js alone on video pages (slate-watch.js, when the AI cache has
 * answers to show in 脉络 and under the title).
 * Feature gates. The AI features are off by default (aiEnabled), and then their code is pure weight:
 *   video pages  'ai-video' (the AI panel) loads when aiEnabled is on, and at once whenever something asks for the
 *                panel: until then window.__BTR_AI__ is a small stand-in whose open() loads the panel and opens it,
 *                so every entry point (palette, quick panel, rail, workbench) behaves as before;
 *   homepage     'ai-feed' (AI 换推荐) loads when aiEnabled and aiFeed are on; with either off it would do nothing.
 * A gate arms after our document_idle scripts have run (lifecycle.afterIdle; the loaded code reads their globals as
 * the manifest order used to guarantee) and after a prerendered page is shown. Turning the setting on later loads the
 * bundle in open pages too.
 * Why not chrome.scripting.registerContentScripts: in Chrome for Testing 159 a script registered that way does not run
 * on hosts granted only through the manifest's content_scripts matches; it needs host_permissions and the scripting
 * permission, and a toggled setting would apply only from the next page load. need() asks for neither.
 */
(function (root) {
  'use strict';
  if (root.__BTR_NEED__ || (root.document && root.top !== root)) return;

  // Every file here is also listed in manifest.json web_accessible_resources (tests/manifest.test.cjs checks both ways).
  const BUNDLES = Object.freeze({
    // ai-panel.js reads ai-core.js (parsers, prompts, verdict words), sidx.js (its own subtitle index reads) and
    // feed-core.js (WBI signing) as it works. ai-core.js is not injected on video pages: slate-watch.js asks for it
    // alone (need('src/ai-core.js')) only when the AI cache holds answers, and watch-layout.js runs without it.
    'ai-video': Object.freeze(['src/ai-core.js', 'src/sidx.js', 'src/feed-core.js', 'src/ai-client.js', 'src/ai-panel.js']),
    'ai-feed': Object.freeze(['src/ai-core.js', 'src/ai-client.js', 'src/ai-feed.js']),
    // The quick panel's tabs and controls (every page with the quick panel): quick-panel.js asks for it when its entry
    // is hovered or focused, or when the panel opens.
    'quick-body': Object.freeze(['src/quick-panel-body.js']),
    // AI 模式 (the capsule's AI button, ui-kit.js): asked for when the button is hovered, focused or pressed.
    'ai-mode': Object.freeze(['src/ai-mode.js']),
    // 主题色 (the quick panel's 外观 row): the picker, asked for when the row's button is pressed.
    'theme-picker': Object.freeze(['src/theme-picker.js'])
  });
  const files = new Map(), bundles = new Map();
  // Called just before a bundle's files run: a stand-in that would trip the real script's load guard steps aside.
  const beforeRun = new Map();

  function loadFile(file) {
    if (!files.has(file)) {
      if (!/^src\/[\w-]+\.js$/.test(file)) return Promise.reject(new Error('need: ' + file));
      files.set(file, import(chrome.runtime.getURL(file)));
    }
    return files.get(file);
  }
  function need(name) {
    const key = Array.isArray(name) ? name.join(',') : String(name);
    if (!bundles.has(key)) {
      const list = Array.isArray(name) ? name : BUNDLES[name] || [name];
      const run = list.reduce((p, f) => p.then(() => { beforeRun.get(f)?.(); return loadFile(f); }), Promise.resolve());
      bundles.set(key, run.then(() => undefined));
      run.catch(e => { bundles.delete(key); console.warn('[BiliThrottle] need', key, e); });
    }
    return bundles.get(key);
  }

  /* ---------- feature gates ---------- */
  // Before bilibili-site.js has run: a language prefix (/zh-Hans/, /en/ …) is stripped here by its shape alone.
  // "/zh-Hans" with no slash is the overseas homepage too (slate-bfcache.js reads it the same way).
  const LANG = /^\/[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?(?=\/|$)/i;
  const path = () => root.location.pathname.replace(LANG, '') || '/';
  const www = () => root.location.hostname === 'www.bilibili.com';
  // The same pages ai-core.js parseVideoUrl treats as a video, and the homepage as home-enhancer.js knows it.
  const isVideo = () => www() && /^\/(?:video|list|medialist)\//.test(path());
  const isHome = () => www() && /^\/(?:index\.html)?$/.test(path());

  function stubAi() {
    let wanted = null;
    const stub = Object.freeze({
      open(tab) { wanted = [tab]; need('ai-video').then(replay, () => {}); return true; },
      close() { wanted = null; },
      toggle() { return stub.open(); },
      isOpen: () => false
    });
    function replay() {
      const real = root.__BTR_AI__, args = wanted;
      wanted = null;
      if (args && real && real !== stub) real.open(...args);
    }
    root.__BTR_AI__ = stub;
    beforeRun.set('src/ai-panel.js', () => { if (root.__BTR_AI__ === stub) delete root.__BTR_AI__; });
  }

  function gate(keys, wanted, bundle) {
    const lc = root.__BTR_LIFECYCLE__;
    const arm = () => {
      let s = {...keys};
      const check = () => { if (wanted(s)) need(bundle).catch(() => {}); };
      try {
        chrome.storage.sync.get(keys).then(v => { s = {...s, ...v}; check(); }).catch(() => {});
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'sync' || !Object.keys(keys).some(k => changes[k])) return;
          for (const k of Object.keys(keys)) if (changes[k]) s[k] = changes[k].newValue ?? keys[k];
          check();
        });
      } catch (_) {}
    };
    if (lc) lc.afterIdle(() => lc.whenActive(arm)); else arm();
  }

  if (root.document && isVideo()) {
    stubAi();
    gate({aiEnabled: false}, s => s.aiEnabled === true, 'ai-video');
  } else if (root.document && isHome()) {
    gate({aiEnabled: false, aiFeed: true}, s => s.aiEnabled === true && s.aiFeed !== false, 'ai-feed');
  }

  need.bundles = BUNDLES;
  root.__BTR_NEED__ = need;
  if (typeof module === 'object') module.exports = need;
})(globalThis);
