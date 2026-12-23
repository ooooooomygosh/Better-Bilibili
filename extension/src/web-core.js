/* 网页深色 and 网页小工具: the pure logic (no DOM, no network), shared by web-dark.js, web-tools.js, web-background.js
 * and the node tests. Colours are [r, g, b, alpha] with 0-255 channels. */
(function (root) {
  'use strict';
  if (root.__BTR_WEB_CORE__) return;

  /* ---------- the viewer's settings ---------- */
  // Everything here is off until a site was switched on and the flag was set: an unknown value means off.
  function siteFlags(store, origin) {
    const on = Array.isArray(store?.universalSites) && store.universalSites.includes(origin);
    const f = (on && store.universalSiteFlags?.[origin]) || {};
    return {dark: f.dark === 'on' || f.dark === 'auto' ? f.dark : 'off', copy: f.copy === true, links: f.links === true};
  }
  const wantsDark = (flag, systemDark) => flag === 'on' || (flag === 'auto' && systemDark === true);

  const DARK_DEFAULTS = Object.freeze({brightness: 100, contrast: 92, sepia: 4});
  // The library applies contrast and sepia to these two as well: at the defaults a white page becomes about #16171a and
  // black text about #d3cfc7.
  const BACKGROUND = '#16171a', SCHEME = Object.freeze({darkSchemeBackgroundColor: '#0c0d11', darkSchemeTextColor: '#e2e0dc'});
  function darkTheme(webDark) {
    const pick = (key, lo, hi) => {
      const v = webDark?.[key];
      return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : DARK_DEFAULTS[key];
    };
    return {mode: 1, brightness: pick('brightness', 50, 150), contrast: pick('contrast', 50, 150), sepia: pick('sepia', 0, 100), grayscale: 0, ...SCHEME};
  }

  /* ---------- colours ---------- */
  // Computed values only. Other colour spaces (oklch, display-p3) return null: the caller lets a canvas convert them.
  function parseRgb(css) {
    const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(String(css || ''));
    if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4] / (m[5] ? 100 : 1)];
    return css === 'transparent' ? [0, 0, 0, 0] : null;
  }
  function luminance([r, g, b]) {
    const c = [r, g, b].map(v => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  const isDark = c => luminance(c) < 0.12;   // up to about #606060
  const isLight = c => luminance(c) > 0.4;   // from about #aaa
  // `scheme`: a color-scheme value, computed or from the meta tag. "light dark" follows the system.
  function schemeIsDark(scheme, systemDark) {
    const words = String(scheme || '').toLowerCase().split(/[\s,]+/);
    return words.includes('dark') && (!words.includes('light') || systemDark === true);
  }
  const lightShare = points => { const seen = points.filter(Boolean); return seen.length ? seen.filter(isLight).length / seen.length : 0; };
  // Dark by itself: the page's own ground is dark and little of what is on screen is light. Points alone are not
  // enough (a dark banner over a white page), the ground alone neither (a black page with one white column). A dark
  // page missed here only gets the theme, which keeps dark colours dark; a light one taken for dark would stay light.
  const pageIsDark = (ground, points) => isDark(ground) && lightShare(points) <= 0.25;
  // The theme did not take: much of the screen is still light, and either some stylesheet could not be read or nearly
  // everything is.
  const themeFailed = (points, unreadable) => points.filter(Boolean).length >= 6 && lightShare(points) >= (unreadable ? 0.2 : 0.6);

  // `data`: RGBA pixels of a small picture. Dark drawing on nothing (a logo made for a white page) would vanish on a dark one.
  function darkOnNothing(data) {
    let solid = 0, dark = 0, light = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 100) continue;
      const c = [data[i], data[i + 1], data[i + 2]];
      solid++; if (luminance(c) < 0.08) dark++; else if (isLight(c)) light++;
    }
    return solid > 0 && solid < data.length / 4 * 0.8 && dark >= solid * 0.45 && light <= solid * 0.15;
  }

  // Did an attribute of <html>/<body> change in a way that can mean another colour scheme? Pages change classes there
  // all the time (scrolled, modal-open), and every look at the page costs a style pass.
  const THEME_WORD = /dark|light|night|theme|scheme|color-?mode|skin|appearance/i;
  function themeChange(name, before, after) {
    const a = String(before ?? ''), b = String(after ?? '');
    if (a === b || /^data-darkreader/.test(name)) return false;
    if (name === 'class') {
      const A = new Set(a.split(/\s+/)), B = new Set(b.split(/\s+/));
      return [...A].some(t => !B.has(t) && THEME_WORD.test(t)) || [...B].some(t => !A.has(t) && THEME_WORD.test(t));
    }
    if (name === 'style') {
      const own = s => (s.match(/(?:^|;)\s*(?:color-scheme|background(?:-color)?)\s*:[^;]*/gi) || []).join('');
      return own(a) !== own(b);
    }
    return THEME_WORD.test(name) || THEME_WORD.test(a) || THEME_WORD.test(b);
  }

  /* ---------- what the service worker may fetch for a page ---------- */
  const PRIVATE_HOST = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|test|localdomain|home\.arpa)$/i;
  // An IP address in any notation, a name without a dot, or a name kept for private networks.
  const isPrivateHost = h => h.startsWith('[') || !h.includes('.') || PRIVATE_HOST.test(h) || /^(?:0x[\da-f]+|\d+)$/i.test(h.split('.').pop());
  /** The address to fetch, or ''. A public page never reaches a private host or an unusual port through us; a page that
   *  is itself served from a private host (a dev server) reaches that same host. */
  function fetchTarget(address, pageOrigin) {
    let url, page;
    try { url = new URL(address); page = new URL(pageOrigin); } catch (_) { return ''; }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return '';
    const host = url.hostname.replace(/\.$/, '');
    if (isPrivateHost(host) ? host !== page.hostname : url.port !== '' || (url.protocol === 'http:' && page.protocol === 'https:')) return '';
    url.hash = '';
    return url.href;
  }

  /* ---------- links ---------- */
  // "You are leaving this site" pages: host + path -> the parameter(s) holding the target.
  const LEAVING = {
    'link.zhihu.com': 'target', 'link.juejin.cn': 'target', 'link.csdn.net': 'target', 'gitee.com/link': 'target', 'sspai.com/link': 'target',
    'www.jianshu.com/go-wild': 'url', 'links.jianshu.com/go': 'to', 'www.douban.com/link2': 'url',
    't.cn/sinaurl': 'u', 'weibo.cn/sinaurl': 'u', 'weibo.com/sinaurl': 'u', 'steamcommunity.com/linkfilter': 'u url',
    'www.google.com/url': 'q url', 'www.youtube.com/redirect': 'q', 'l.facebook.com/l.php': 'u', 'out.reddit.com': 'url'
  };
  const SHORTENERS = new Set(['t.co', 't.cn']);
  const web = s => { try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname ? u : null; } catch (_) { return null; } };

  function leavingTarget(href) {
    const url = web(href);
    if (!url) return '';
    const host = url.hostname.replace(/^www\.google\.(?:com?\.)?[a-z]{2,3}$/, 'www.google.com');
    const names = LEAVING[host + url.pathname.replace(/\/+$/, '')];
    for (const name of names ? names.split(' ') : []) {
      const m = new RegExp(`[?&]${name}=([^&]*)(.*)$`).exec(url.search);
      if (!m) continue;
      // A target pasted in unencoded, with a query of its own: the rest of the address belongs to it.
      let value = /^https?:\/\/.*\?/i.test(m[1]) ? m[1] + m[2] : m[1];
      try {
        value = decodeURIComponent(value);
        if (/^https?%3a/i.test(value)) value = decodeURIComponent(value);
      } catch (_) { continue; }
      const target = /^https?:\/\//i.test(value) && web(value);
      if (target) return target.href;
    }
    return '';
  }

  const TRACKING = /^(?:utm_\w+|spm|spm_id_from|from_spmid|share_(?:source|medium|plat|session_id|tag|from|times)|vd_source|fbclid|gclid|gbraid|wbraid|dclid|msclkid|yclid|ttclid|twclid|igshid|mc_[ce]id|_hsenc|_hsmi|mkt_tok|_openstat)$/i;
  // Cut out of the text, not rebuilt from URLSearchParams, which would re-encode the parameters that stay. A signed
  // address is left whole: its signature may cover every parameter.
  function stripTracking(href) {
    const m = /^(https?:\/\/[^?#]*)\?([^#]*)(#.*)?$/i.exec(String(href || ''));
    if (!m || /(?:^|&)(?:x-(?:amz|goog)-signature|signature|sign|sig)=/i.test(m[2])) return href;
    const parts = m[2].split('&'), kept = parts.filter(p => !TRACKING.test(p.split('=')[0]));
    return kept.length === parts.length ? href : m[1] + (kept.length ? `?${kept.join('&')}` : '') + (m[3] || '');
  }

  // A link's visible text or title, when it is a complete address (not one cut off with an ellipsis).
  function fullAddress(text) {
    const s = String(text || '').trim();
    if (!/^https?:\/\/[^\s\u2026]+$/i.test(s) || s.endsWith('...')) return '';
    const u = web(s);
    return u && u.hostname.includes('.') && !SHORTENERS.has(u.hostname) ? u.href : '';
  }

  /** Where a link should really go, or '' when it is fine as it is. Never anything but http(s). `labels`: visible text and title. */
  function cleanLink(href, labels = []) {
    if (!web(href)) return '';
    let out = href;
    for (let i = 0; i < 3; i++) { const next = leavingTarget(out); if (!next) break; out = next; }
    if (SHORTENERS.has(web(out).hostname)) out = labels.map(fullAddress).find(Boolean) || out;
    out = stripTracking(out);
    return out === href ? '' : out;
  }

  /* ---------- copying ---------- */
  /** The page changed or cancelled a copy. `own`: the selected text. `page`: what the page wants on the clipboard.
   *  Keep the page's version only when it is a tidied form of the selection (code without its line numbers): never an
   *  empty one, a notice instead of the text, or the text with a "转载请注明…" part around it. */
  function keepPageCopy(own, page) {
    const flat = s => String(s || '').replace(/\s+/g, '');
    const a = flat(own), b = flat(page);
    if (!a || a === b) return true;
    if (b.length > a.length || b.length < a.length * 0.5) return false;
    let i = 0;
    for (const ch of a) if (ch === b[i]) i++;
    return i === b.length;
  }

  root.__BTR_WEB_CORE__ = Object.freeze({
    BACKGROUND, DARK_DEFAULTS, cleanLink, darkOnNothing, darkTheme, fetchTarget, isDark, isLight, keepPageCopy, leavingTarget, lightShare, luminance,
    pageIsDark, parseRgb, schemeIsDark, siteFlags, stripTracking, themeChange, themeFailed, wantsDark
  });
})(globalThis);
