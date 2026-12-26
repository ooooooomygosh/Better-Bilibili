/* Optional isolated-world modules run once per page after document_idle.
 * need(name | file | files) imports only extension URLs, in order, via dynamic
 * web-accessible resources. No new scripting or host permissions are needed.
 * The AI gates wait for activation, follow settings, and keep open() callable
 * while the panel loads. Keep the bundle list in sync with manifest.json. */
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
    'quick-settings': Object.freeze(['src/home-core.js', 'src/filter-core.js', 'src/sb-core.js']),
    // AI 模式 (the capsule's AI button, ui-kit.js): asked for when the button is hovered, focused or pressed.
    'ai-mode': Object.freeze(['src/ai-mode.js']),
    // 主题色 (the quick panel's 外观 row): the picker, asked for when the row's button is pressed.
    'theme-picker': Object.freeze(['src/theme-picker.js']),
    'palette': Object.freeze(['src/slate-palette-core.js', 'src/slate-palette.js']),
    // r16 island pieces: the focus timer is asked for by Spotlight's 番茄钟 rows and by slate-entry.js; hud and tilt by page kind.
    'island': Object.freeze(['src/slate-island-core.js', 'src/slate-hud.js', 'src/slate-timer.js', 'src/slate-tilt.js']),
    'island-hud': Object.freeze(['src/slate-island-core.js', 'src/slate-hud.js']),
    'island-tilt': Object.freeze(['src/slate-island-core.js', 'src/slate-tilt.js']),
    'island-timer': Object.freeze(['src/slate-island-core.js', 'src/slate-timer.js']),
    'material': Object.freeze(['src/slate-material.js']),
    'excerpts': Object.freeze(['src/slate-excerpts.js']),
    'light': Object.freeze(['src/slate-light.js']),
    'cinema': Object.freeze(['src/cinema-core.js', 'src/cinema-tools.js']),
    // 保存 (video, sound, GIF, cover, subtitles): asked for when the panel is opened.
    'save': Object.freeze(['src/ai-core.js', 'src/feed-core.js', 'src/save-core.js', 'src/save-client.js', 'src/save-panel.js', 'src/save-bili.js']),
    // 看过的进度 (cover progress lines): slate-entry.js asks for it after load on the pages with video cards.
    'seen': Object.freeze(['src/seen-core.js', 'src/seen.js']),
    'browse': Object.freeze(['src/slate-browse.js'])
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
