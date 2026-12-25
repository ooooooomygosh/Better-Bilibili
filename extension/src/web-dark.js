/* 网页深色: a dark theme for any site the viewer switched on (isolated world, document_start, every frame of the site).
 * Runs after web-core.js and vendor-darkreader.js (Dark Reader's library does the recolouring).
 *
 *   universalSiteFlags[site].dark   'off' (absent) | 'on' | 'auto' = follows the system
 *   webDark                         {brightness, contrast, sepia}
 *
 * What this file adds around the library:
 *   - a dark canvas from the first moment, until the settings are read. It is an animation that ends by itself, so a
 *     crash anywhere cannot leave a page black;
 *   - a page that is dark by itself (its own theme, or its own answer to the system) is left alone, also when the
 *     viewer switches the page's theme later;
 *   - stylesheets of other hosts come through the service worker (web-background.js). Where that is not possible and the
 *     page stays light, the whole page is inverted instead, pictures kept: less refined, but never half dark;
 *   - switching off puts the page back without a reload. */
(function () {
  'use strict';
  const core = globalThis.__BTR_WEB_CORE__, engine = globalThis.DarkReader, html = document.documentElement;
  if (!core || !engine || globalThis.__BTR_WEB_DARK__ || !(html instanceof HTMLHtmlElement)) return;

  const system = matchMedia('(prefers-color-scheme: dark)');
  const DEFAULTS = {universalSites: [], universalSiteFlags: {}, webDark: {}};
  // A frame follows the page around it: a frame of this site inside a light site stays light.
  const site = window === window.top ? window.origin : location.ancestorOrigins?.[location.ancestorOrigins.length - 1] || window.origin;

  const styleEl = (name, css) => Object.assign(document.createElement('style'), {className: `btr-web-dark-${name}`, textContent: css});
  // Pictures of formulas are black on nothing; the library's own list of such fixes is not part of its published build.
  const FORMULAS = ['img[class*="mwe-math"]', 'img[eeimg]', 'img.latex', 'img.tex', 'img.math', 'img[src*="latex.codecogs.com"]', 'img[src*="/equation?tex="]'];
  const FIXES = {invert: FORMULAS, css: '', ignoreInlineStyle: [], ignoreImageAnalysis: [], ignoreCSSUrl: [], disableStyleSheetsProxy: true, disableCustomElementRegistryProxy: true};
  // invert(.91) turns white into #171717 and black into #e8e8e8; the hue turn brings colours back.
  const INVERTED = `:where(html){background-color:#fff}html{filter:invert(.91) hue-rotate(180deg)!important}
    :is(img,video,canvas,iframe,embed,object,[style*="url("]):not(${FORMULAS}){filter:invert(1) hue-rotate(180deg) contrast(1.15)!important}
    [style*="url("] :is(img,video,canvas,iframe){filter:none!important}`;

  let settings = null, native = false, inverted = false, mode = 'off', shown = '', canvas = null, invertStyle = null, touched = null;
  const readable = new Map(); // stylesheets of other hosts that could be fetched: address -> text, kept only while there are masks to look for

  if (!document.body) {
    // On a busy computer the settings can come after the first paint: the page's own light boxes wait for them too.
    canvas = styleEl('canvas', `@keyframes btr-web-dark{from,to{background-color:${core.BACKGROUND}}}@keyframes btr-web-hold{from,to{opacity:0}}
      html{animation:btr-web-dark 3s step-end!important}body{animation:btr-web-hold .6s step-end!important}`);
    html.append(canvas);
  }
  const dropCanvas = () => { canvas?.remove(); canvas = null; };

  /* ---------- the theme ---------- */
  // Through the service worker first. Some hosts answer only the site's own pages (they look at Referer or Origin): a
  // stylesheet gets a second try from here. Not images: a refusal is an error line in the page's console.
  const isSheet = url => /\.css(?:$|[?#])/i.test(url) || [...document.styleSheets].some(s => s.href === url);
  async function fetchFar(url) {
    let r = null;
    try { r = await chrome.runtime.sendMessage({type: 'web-fetch-css', url}); } catch (_) {} // the extension was updated under us
    if (r?.ok || !isSheet(url)) return r;
    try {
      const answer = await fetch(url, {credentials: 'omit', cache: 'force-cache'});
      if (answer.ok && /^text\/css\b/i.test(answer.headers.get('content-type') || '')) return {ok: true, type: 'text/css', text: await answer.text()};
    } catch (_) {}
    return null;
  }
  engine.setFetchMethod(async url => {
    const sheet = isSheet(url);
    if (sheet) pending.add(url);
    const r = await fetchFar(url).finally(() => { if (sheet) { pending.delete(url); answered.add(url); settleSoon(); } });
    if (!r?.ok) return new Response('');
    if (r.type === 'text/css') { name(r.text); readable.set(url, r.text.includes('mask') ? r.text : ''); return new Response(r.text, {headers: {'content-type': r.type}}); }
    const bytes = Uint8Array.from(atob(r.text.slice(r.text.indexOf(',') + 1)), c => c.charCodeAt(0));
    return new Response(new Blob([bytes], {type: r.type}));
  });
  // Until the stylesheets of other hosts are read a page has its own light colours. Before its first paint it is held back,
  // dark, while one it already has (or an import) is being read; the animation ends by itself, so nothing can keep a page
  // hidden. Font lists have no colours, and a stylesheet the library does not ask for soon it will not ask for at all.
  const HOLD = 600, pending = new Set(), answered = new Set();
  const open = sheet => { try { return !!sheet?.cssRules; } catch (_) { return false; } };
  const applies = media => !media || matchMedia(media).matches;
  const closed = () => [...document.styleSheets].filter(s => s.href && !s.disabled && applies(s.media.mediaText) && !open(s)).map(s => s.href);
  const fonts = url => url.startsWith('https://fonts.googleapis.com/');
  let holding = null, since = 0, frames = 0, quiet = 0, awaited = [];
  function due() {
    const early = frames < 6, links = new Set([...document.querySelectorAll('link[href]')].map(l => l.href));
    return awaited.some(l => l.isConnected && !answered.has(l.href) && !open(l.sheet) && (early || pending.has(l.href))) || [...pending].some(url => !answered.has(url) && !links.has(url) && !fonts(url));
  }
  function hold() {
    if (holding || mode !== 'theme' || performance.getEntriesByName('first-contentful-paint').length) return;
    // Links, not document.styleSheets: one that is still loading is not in that list, and paints the moment it is.
    awaited = [...document.querySelectorAll('link[rel~="stylesheet" i][href]:not([disabled])')].filter(l =>
      !l.href.startsWith(`${location.origin}/`) && !answered.has(l.href) && !fonts(l.href) && applies(l.media) && !open(l.sheet));
    if (!awaited.length) return;
    holding = styleEl('hold', `@keyframes btr-web-hold{from,to{opacity:0}}body{animation:btr-web-hold ${HOLD}ms step-end!important}`);
    (document.head || html).append(holding);
    since = performance.now(); frames = quiet = 0;
    if (!settling) requestAnimationFrame(settle);
  }
  // A stylesheet was read, or refused: the library applies the answer within a few frames. What is still wrong then has to
  // be put right before it is seen.
  let settling = 0;
  function settleSoon() {
    if (!settling && !holding) requestAnimationFrame(settle);
    settling = 6;
  }
  function settle() {
    frames++;
    if (settling && mode === 'theme' && document.body) { backgrounds(); if (!pending.size && unreadable()) look({settled: true}); }
    if (settling) settling--;
    if (holding && (mode !== 'theme' || (!due() && ++quiet > 1) || performance.now() - since > HOLD)) { holding.remove(); holding = null; }
    if (settling || holding) requestAnimationFrame(settle);
  }
  // The library adds a script to the page on every start; our world's CSP refuses it and logs an error in the page's
  // console. It takes an element with this class when there is one, and this one is nothing the browser would run.
  function seat() {
    const put = () => document.head.prepend(Object.assign(document.createElement('script'), {type: 'text/plain', className: 'darkreader darkreader--proxy'}));
    if (document.head) put();
    else new MutationObserver((_, o) => { if (document.head) { o.disconnect(); if (mode === 'theme') put(); } }).observe(document, {childList: true, subtree: true});
  }

  function setMode(next) {
    const theme = core.darkTheme(settings?.webDark), key = JSON.stringify(theme);
    if (next === 'theme' && (mode !== 'theme' || key !== shown)) {
      if (mode !== 'theme') seat();
      try { engine.enable(theme, FIXES); shown = key; } catch (e) { console.debug('BiliThrottle: dark theme', e); next = 'inverted'; }
    }
    if (next !== 'theme' && mode === 'theme') {
      touched?.remove(); touched = null; scanned = new WeakMap(); hosted = new WeakSet(); logos.clear();
      try { engine.disable(); } catch (_) {}
      document.querySelectorAll('style.btr-web-dark-hint').forEach(e => e.remove()); hinted.clear();
      unmark(document); eachHost(el => unmark(el.shadowRoot));
    }
    if (next === 'inverted') { invertStyle ||= styleEl('inverted', INVERTED); if (!invertStyle.isConnected) (document.head || html).append(invertStyle); }
    else invertStyle?.remove();
    mode = next;
  }

  const styled = () => [...document.querySelectorAll('link[rel~="stylesheet" i]:not([disabled])')].every(l => l.sheet);
  function update() {
    const want = !!settings && core.wantsDark(settings.dark, system.matches);
    // From the cache a page often stands complete by now: then a page dark by itself never gets the theme at all, and the
    // others are measured without taking it off again.
    if (want && !watching && document.body && styled()) {
      looked = true; stale = false; native = bareIsDark();
    }
    setMode(!want || native ? 'off' : inverted ? 'inverted' : 'theme');
    if (document.body) hold();
    dropCanvas();
    if (want) watch(); else unwatch();
  }

  /* ---------- looking at the page ---------- */
  let converter = null;
  function rgb(css) {
    const plain = core.parseRgb(css);
    if (plain) return plain;
    converter ||= new OffscreenCanvas(1, 1).getContext('2d', {willReadFrequently: true});
    converter.clearRect(0, 0, 1, 1); converter.fillStyle = '#0000'; converter.fillStyle = css; converter.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = converter.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  }
  const MEDIA = /^(?:img|video|canvas|svg|iframe|embed|object|picture)$/i;
  // An element's own background: a colour, null for a picture, undefined when what is behind it shows.
  function own(el) {
    const cs = getComputedStyle(el), c = rgb(cs.backgroundColor);
    return MEDIA.test(el.localName) ? null : c[3] >= 0.5 ? c : /url\(/.test(cs.backgroundImage) && el !== html && el !== document.body ? null : undefined;
  }
  function ground() {
    const meta = document.querySelector('meta[name="color-scheme" i]')?.content;
    const scheme = getComputedStyle(html).colorScheme;
    const base = core.schemeIsDark(scheme === 'normal' ? meta : scheme, system.matches) ? [18, 18, 18, 1] : [255, 255, 255, 1];
    return own(html) || own(document.body) || base;
  }
  // What shows at 25 points of the window (null over a picture).
  function points(behind) {
    const seen = new Map(), out = [];
    for (const x of [0.1, 0.3, 0.5, 0.7, 0.9]) for (const y of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      let colour;
      for (const el of document.elementsFromPoint(innerWidth * x, innerHeight * y)) {
        if (!seen.has(el)) seen.set(el, own(el));
        if ((colour = seen.get(el)) !== undefined) break;
      }
      out.push(colour === undefined ? behind : colour);
    }
    return out;
  }
  // Points cost a layout: most pages are settled by their ground.
  const darkByItself = () => { const g = ground(); return core.isDark(g) && core.pageIsDark(g, points(g)); };
  // The page as it would be without us: our sheets are off for the length of one synchronous measurement, nothing is painted.
  function bareIsDark() {
    const sheets = [...document.querySelectorAll('style.darkreader, style[class^="btr-web-dark-"]')].map(s => s.sheet);
    for (const s of document.adoptedStyleSheets) if (s.cssRules[0]?.selectorText === '#__darkreader__adoptedOverride') sheets.push(s);
    const off = sheets.filter(s => s && !s.disabled);
    // A page that fades its colours would answer with ours, where its fade begins, and would then fade back into the
    // theme: nothing fades while we look, up to the first style with our sheets on again.
    const calm = off.length ? styleEl('calm', '*,*::before,*::after{transition:none!important}') : null;
    if (calm) { calm.classList.add('darkreader'); (document.head || html).append(calm); }
    for (const s of off) s.disabled = true;
    try { return darkByItself(); } finally {
      for (const s of off) s.disabled = false;
      if (calm) { void html.offsetHeight; calm.remove(); }
    }
  }
  const unreadable = () => closed().some(url => !readable.has(url));

  // Is the page dark by itself? Measuring it under the theme costs two style passes, so this runs only when the answer can
  // have changed. Did the theme take, and is something left to touch up? That needs a settled page, and no extra pass.
  let cost = 0, stale = true; // stale: stylesheets were missing at the last measurement, or have arrived since
  function look({bare, settled, patient}) {
    if (!watching || document.hidden || !document.body || !innerWidth || !innerHeight) return;
    const t = performance.now();
    if (bare === 'again' || (bare && stale)) {
      const others = mode !== 'theme' && document.querySelector('meta[name="darkreader"]'); // the Dark Reader extension is at work here
      const was = native;
      native = !!others || bareIsDark();
      stale = !styled();
      if (native !== was) { inverted = false; update(); }
    }
    if (settled && mode === 'theme' && !(patient && pending.size)) { // a stylesheet still on its way gets a look of its own
      if (core.themeFailed(points(ground()), unreadable())) { inverted = true; update(); } else touchUp();
    }
    cost += performance.now() - t;
  }

  /* ---------- what the library misses ---------- */
  // Shadow roots made after their host was added. The library hears of them from its script in the page, which our world
  // may not add; the event it waits for can come from here as well.
  let hosted = new WeakSet();
  function eachHost(fn, root = document) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let el = walk.nextNode(); el; el = walk.nextNode()) if (el.shadowRoot) { fn(el); eachHost(fn, el.shadowRoot); }
  }
  const shadows = () => eachHost(el => {
    if (hosted.has(el)) return;
    hosted.add(el);
    el.dispatchEvent(new CustomEvent('__darkreader__shadowDomAttaching', {bubbles: true}));
  });
  // The library leaves its marks on elements with inline colours when it is switched off.
  function unmark(root) {
    for (const el of root.querySelectorAll('[style*="--darkreader-inline"]')) {
      for (const name of [...el.style]) if (name.startsWith('--darkreader')) el.style.removeProperty(name);
      for (const {name} of [...el.attributes]) if (name.startsWith('data-darkreader') || (name === 'style' && !el.style.length)) el.removeAttribute(name);
    }
  }

  // Two things drawn for a white page that would vanish on a dark one. Both become rules of one sheet of ours.
  let scanned = new WeakMap();
  const logos = new Set();
  const rule = css => { try { touched.sheet.insertRule(css, touched.sheet.cssRules.length); } catch (_) {} };

  // (The same walk over the page's rules notes backgrounds given by a variable, see below.)
  // Icons cut out of a background colour by a mask. The library knows them when mask and colour stand in one rule;
  // icon sets keep them apart. Such an icon wants the colour of the text around it.
  function maskRules(rules) {
    for (const r of rules || []) {
      const mask = r.style?.maskImage, back = r.style?.getPropertyValue('background');
      if (back?.startsWith('var(')) name(`background:${back}`);
      if (mask && r.selectorText && /url\(|var\(/.test(mask) && !r.style.backgroundColor) {
        // An icon is an empty element or a ::before; a mask on something with content is only its shape.
        rule(`${/::|:(?:before|after)\b/.test(r.selectorText) ? r.selectorText : `:is(${r.selectorText}):empty`}{background-color:currentColor!important}`);
      }
      // A shape cut out with a gradient (a ticket) is no icon, yet the library gives it the colour of text.
      if (/^(?:repeating-)?(?:radial|conic)-gradient/.test(mask) && r.style.backgroundColor && core.isLight(rgb(r.style.backgroundColor))) rule(`${r.selectorText}{background-color:var(--darkreader-neutral-background)!important}`);
      if (r.cssRules?.length && !(r.media && !matchMedia(r.media.mediaText).matches)) maskRules(r.cssRules);
    }
  }
  function icons() {
    for (const s of [...document.styleSheets, ...document.adoptedStyleSheets]) {
      if (s.ownerNode?.classList.contains('darkreader') || s.ownerNode === touched || s.disabled) continue;
      let rules = null;
      try { rules = s.cssRules; } catch (_) {
        const text = readable.get(s.href);
        if (text) { const copy = new CSSStyleSheet(); try { copy.replaceSync(text); rules = copy.cssRules; } catch (_) {} readable.set(s.href, ''); }
      }
      if (rules && scanned.get(s) !== rules.length) { scanned.set(s, rules.length); maskRules(rules); }
    }
  }

  // `background: var(--x)` read before the stylesheet that says what --x is: the library cannot tell a colour from a
  // picture yet, and when --x is a text colour somewhere too it stays with the page's own value for good. So once such a
  // variable is known to be a colour, a rule that matches nothing says so in words the library understands, and rules it has
  // already settled wrongly get the dark twin of the variable that comes out of this.
  const named = new Set(), hinted = new Set();
  const name = css => { for (const m of css.matchAll(/background\s*:\s*var\(\s*(--[\w-]+)/g)) named.add(m[1]); };
  function backgrounds() {
    if (!named.size) return;
    const known = getComputedStyle(html), twin = n => !!known.getPropertyValue(`--darkreader-bg${n}`);
    const fresh = [...named].filter(n => !hinted.has(n) && !twin(n) && CSS.supports('color', known.getPropertyValue(n).trim()));
    if (fresh.length) (document.head || html).append(styleEl('hint', fresh.map(n => (hinted.add(n), `.btr-web-none{background-color:var(${n})}`)).join('')));
    const mend = rules => {
      for (const r of rules) {
        const value = r.style?.getPropertyValue('background');
        if (value?.startsWith('var(--') && !value.startsWith('var(--darkreader')) {
          const n = /--[\w-]+/.exec(value)[0];
          if (twin(n)) r.style.setProperty('background', value.replace(n, `--darkreader-bg${n}`), r.style.getPropertyPriority('background'));
        }
        if (r.cssRules?.length) mend(r.cssRules);
      }
    };
    for (const el of document.querySelectorAll('style.darkreader--sync')) if (el.sheet) mend(el.sheet.cssRules);
  }

  // Logos: dark drawings on nothing. Only small pictures where a page has its logo, each looked at once.
  const LOGO = ':is(header,nav,[class*="logo" i],[id*="logo" i],[class*="brand" i],a[href="/"]) img[src]';
  async function pixels(src) {
    let data = src;
    if (!src.startsWith('data:')) {
      if (new URL(src).origin === location.origin) {
        const blob = await (await fetch(src, {cache: 'force-cache'})).blob();
        data = await new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = fail; r.readAsDataURL(blob); });
      } else data = (await fetchFar(src))?.text;
    }
    if (!data?.startsWith('data:image/')) return null;
    const img = new Image();
    img.src = data;
    await img.decode();
    const c = new OffscreenCanvas(64, 32).getContext('2d', {willReadFrequently: true});
    c.drawImage(img, 0, 0, 64, 32);
    return c.getImageData(0, 0, 64, 32).data;
  }
  function logo() {
    for (const el of [...document.querySelectorAll(LOGO)].slice(0, 16)) {
      const src = el.currentSrc || el.src, mark = el.getAttribute('src');
      if (logos.has(mark) || !src || el.clientHeight > 120 || el.clientWidth > 400 || el.matches(FORMULAS)) continue;
      logos.add(mark);
      pixels(src).then(d => { if (d && core.darkOnNothing(d) && touched) rule(`img[src=${JSON.stringify(mark)}]{filter:invert(1) hue-rotate(180deg)!important}`); }, () => {});
    }
  }
  function touchUp() {
    touched ||= styleEl('touch', '');
    if (!touched.isConnected) (document.head || html).append(touched);
    shadows(); icons(); backgrounds(); logo();
  }

  /* ---------- when to look ---------- */
  let watching = false, timers = [];
  const later = (ms, what) => timers.push(setTimeout(look, ms, what));
  const themes = new MutationObserver(list => {
    if (!list.some(m => core.themeChange(m.attributeName, m.oldValue, m.target.getAttribute(m.attributeName)))) return;
    timers.forEach(clearTimeout); timers = [];
    // At once, and again after a colour transition or a stylesheet loaded for the change.
    later(60, {bare: 'again'}); later(900, {bare: 'again', settled: true});
  });
  let looked = false; // the first look is due at the first frame, or when the document is complete if that comes first
  const first = () => { if (looked) return; looked = true; look({bare: true}); };
  const onReady = () => { observe(); first(); settleSoon(); touchUpSoon(); };
  const onLoad = () => { later(300, {bare: true, settled: true, patient: true}); later(2500, {settled: true}); later(8000, {settled: true}); };
  const onShow = () => { if (!document.hidden) later(300, {bare: true, settled: true}); };
  // Stylesheets and custom elements that arrive later (a part of a web app opened) may bring more to touch up.
  let soon = 0;
  const arrivals = new MutationObserver(list => {
    let more = false;
    for (const m of list) for (const n of m.addedNodes) {
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      if (/^(?:style|link)$/.test(n.localName) ? !/darkreader|btr-/.test(n.className) : n.localName.includes('-')) more = true;
      if (more && m.target === document.head) stale = true;
    }
    if (more) touchUpSoon();
  });
  const touchUpSoon = () => { clearTimeout(soon); soon = setTimeout(() => { if (mode === 'theme') touchUp(); }, 400); };
  const observe = () => {
    for (const el of [html, document.body]) if (el) themes.observe(el, {attributes: true, attributeOldValue: true});
    arrivals.observe(html, {childList: true, subtree: true});
  };
  // The first frame with a body: stylesheets in the head hold rendering back, so they have arrived.
  const early = new MutationObserver(() => { if (document.body) { early.disconnect(); hold(); requestAnimationFrame(first); } });

  function watch() {
    if (watching) return;
    watching = true;
    observe();
    document.addEventListener('visibilitychange', onShow);
    if (document.readyState === 'loading') { early.observe(html, {childList: true}); document.addEventListener('DOMContentLoaded', onReady, {once: true}); } else first();
    if (document.readyState === 'complete') onLoad(); else addEventListener('load', onLoad, {once: true});
  }
  function unwatch() {
    watching = native = inverted = looked = false; stale = true;
    clearTimeout(soon);
    timers.forEach(clearTimeout); timers = [];
    themes.disconnect(); arrivals.disconnect(); early.disconnect();
    document.removeEventListener('visibilitychange', onShow);
    document.removeEventListener('DOMContentLoaded', onReady);
    removeEventListener('load', onLoad);
  }

  /* ---------- settings ---------- */
  function read(first) {
    chrome.storage.sync.get(DEFAULTS).then(store => {
      settings = {dark: core.siteFlags(store, site).dark, webDark: store.webDark};
      update();
    }, () => { if (first) dropCanvas(); });
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && Object.keys(DEFAULTS).some(k => k in changes)) read(false);
  });
  system.addEventListener('change', () => { native = false; update(); later(60, {bare: 'again'}); });

  globalThis.__BTR_WEB_DARK__ = Object.freeze({state: () => ({mode, native, dark: settings?.dark ?? null, unreadable: unreadable(), cost: Math.round(cost)})});
  read(true);
})();
