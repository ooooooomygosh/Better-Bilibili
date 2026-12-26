/* 阅读模式: the parts with no page in them. Which pages it knows, the viewer's type settings, how long a text is, the
 * place reached in it, and what counts as 上一章 / 下一章. Used by the reader, the service worker, the popup and the tests. */
(function (root) {
  'use strict';
  if (root.__BTR_READER_CORE__) return;

  /* ---------- the viewer's settings ---------- */
  /** The five papers. `ink3` (the small print) keeps 4.5:1 on its paper. */
  const PAPERS = Object.freeze({
    white: {label: '白', dark: false, paper: '#fefefd', ink: '#1f1f21', ink2: '#55555b', ink3: '#707077', card: '#ffffff', well: '#f2f1ee'},
    cream: {label: '米', dark: false, paper: '#f7f1e3', ink: '#3a3226', ink2: '#65594a', ink3: '#776a56', card: '#fffaef', well: '#ece4d2'},
    grey: {label: '灰', dark: false, paper: '#e9e9e7', ink: '#29292b', ink2: '#535358', ink3: '#65656b', card: '#f8f8f6', well: '#dcdcd9'},
    dusk: {label: '夜', dark: true, paper: '#222225', ink: '#c9c7c2', ink2: '#a8a6a5', ink3: '#98979b', card: '#2e2e32', well: '#313135'},
    black: {label: '黑', dark: true, paper: '#0c0c0d', ink: '#a9a7a2', ink2: '#918f8e', ink3: '#868587', card: '#1b1b1d', well: '#1d1d1f'}
  });
  const DAYS = Object.keys(PAPERS).filter(k => !PAPERS[k].dark), NIGHTS = Object.keys(PAPERS).filter(k => PAPERS[k].dark);
  const SIZE = Object.freeze({min: 15, max: 30, normal: 19}), FACES = ['sans', 'serif', 'kai'], STEPS = ['s', 'm', 'l'];
  const LEADING = Object.freeze({s: 1.62, m: 1.86, l: 2.14}), WIDTH = Object.freeze({s: 30, m: 36, l: 44});
  const defaults = Object.freeze({size: SIZE.normal, face: 'sans', leading: 'm', width: 'm', widthPct: 0, continuous: true, day: 'white', night: 'dusk', mode: 'auto'});
  function settings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {}, one = (v, list, or) => list.includes(v) ? v : or, n = Math.round(Number(s.size));
    return {
      size: Number.isFinite(n) && n ? Math.max(SIZE.min, Math.min(SIZE.max, n)) : SIZE.normal, face: one(s.face, FACES, 'sans'),
      leading: one(s.leading, STEPS, 'm'), width: one(s.width, STEPS, 'm'),
      widthPct: Number.isFinite(s.widthPct) && s.widthPct > 0 ? Math.min(100, Math.max(20, Math.round(s.widthPct))) : 0,
      continuous: s.continuous !== false, day: one(s.day, DAYS, 'white'), night: one(s.night, NIGHTS, 'dusk'), mode: one(s.mode, ['auto', 'day', 'night'], 'auto')
    };
  }
  /** The paper on the table now. */
  const paperOf = (s, systemDark) => s.mode === 'night' || (s.mode === 'auto' && systemDark) ? s.night : s.day;
  /** A swatch was picked. Following the system, it becomes the paper for that half of the day, and is shown at once only
   * when that half is now; otherwise following stops, or the click would do nothing. */
  function pickPaper(s, name, systemDark) {
    const p = PAPERS[name];
    if (!p) return s;
    return {...s, [p.dark ? 'night' : 'day']: name, mode: s.mode === 'auto' && p.dark === !!systemDark ? 'auto' : p.dark ? 'night' : 'day'};
  }

  /* ---------- pages it knows ---------- */
  const TRACKING = /^(?:utm_\w+|spm(?:_\w+)?|from(?:_\w+)?|share_\w+|vd_source|ref(?:er(?:rer|er)?)?|source|scene|fbclid|gclid|jump_opus)$/i;
  function route(href) {
    let u;
    try { u = new URL(href); } catch (_) { return {site: '', kind: '', key: ''}; }
    const host = u.hostname.replace(/^www\./, ''), p = u.pathname;
    let m;
    if (/^(?:(?:m|read|book)\.)?qidian\.com$/.test(host) && (m = /^\/chapter\/(\d+)\/(\d+)/.exec(p))) return {site: 'qidian', kind: 'novel', book: m[1], chapter: m[2], key: `qidian:${m[1]}:${m[2]}`};
    if (host === 'zhuanlan.zhihu.com' && (m = /^\/p\/(\d+)/.exec(p))) return {site: 'zhihu', kind: 'article', key: `zhihu:p:${m[1]}`};
    if (host === 'zhihu.com' && (m = /^\/question\/(\d+)(?:\/answers?\/(\d+))?/.exec(p))) return {site: 'zhihu', kind: 'answers', question: m[1], answer: m[2] || '', key: `zhihu:q:${m[1]}${m[2] ? `:${m[2]}` : ''}`};
    if (host === 'bilibili.com' && (m = /^\/(?:read\/(?:mobile\/)?(cv\d+|\d+)|opus\/(\d+))/.exec(p))) return {site: 'bili', kind: 'article', key: `bili:${m[1] || m[2]}`};
    if (/^(?:mobile\.)?(?:x|twitter)\.com$/.test(host) && (m = /^\/(\w{1,20})\/(status|article)\/(\d+)/.exec(p))) return {site: 'x', kind: 'thread', user: m[1], post: m[3], key: `x:${m[3]}`};
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    // Pages that are a list of things to read, not one.
    const front = p === '/' && !u.search || /^(?:(?:m|read|book)\.)?qidian\.com$|(?:^|\.)zhihu\.com$|^(?:mobile\.)?(?:x|twitter)\.com$/.test(host);
    return {site: '', kind: front ? 'front' : '', key: `${host}${u.pathname.replace(/\/$/, '')}${u.searchParams.size ? `?${u.searchParams}` : ''}`.slice(0, 300)};
  }

  /* ---------- 上一章 / 下一章 ---------- */
  const STEP = /^[\s<>«»‹›←→「\[【(（]*(?:(上|下|前|后)一?([章节節回页頁篇话話卷])|(prev(?:ious)?|next)(?:\s+(chapter|page|part|episode|post|article))?)[\s>»›→」\]】)）]*(?:[:：\s]\s*(.{1,60}))?$/i;
  /** What a link says → {dir: 'prev' | 'next', unit, title}; null for any other link. */
  function step(label) {
    const m = STEP.exec(String(label || '').replace(/\s+/g, ' ').trim());
    // "Next steps for the team" is a heading, "Next: The bridge" is a link to go on.
    if (!m || (m[3] && !m[4] && m[5] && !/^\W*(?:next|prev(?:ious)?)\s*[:：]/i.test(label))) return null;
    const next = m[1] ? /[下后]/.test(m[1]) : /^next/i.test(m[3]);
    return {dir: next ? 'next' : 'prev', unit: m[2] || (m[4] || '').toLowerCase(), title: (m[5] || '').replace(/^[\s<>«»‹›←→]+|[\s<>«»‹›←→]+$/g, '')};
  }
  const UNIT = {章: '章', 节: '节', 節: '节', 回: '回', 页: '页', 頁: '页', 篇: '篇', 话: '话', 話: '话', 卷: '卷', chapter: '章', page: '页', part: '节', episode: '话', post: '篇', article: '篇'};
  const stepLabel = s => `${s.dir === 'next' ? '下一' : '上一'}${UNIT[s.unit] || '篇'}`;

  /** "第一章 退潮_灯塔以西_小书屋": the chapter by the page's own heading, and what the rest of the tab title says of the book
   * and the site. */
  function chapterTitle(title, heads) {
    const all = String(title || '').trim(), head = heads.map(h => h.trim()).filter(h => h.length > 1 && h.length < all.length && all.includes(h)).sort((a, b) => b.length - a.length)[0];
    if (!head) return {title: all, book: '', site: ''};
    const parts = all.replace(head, '|').split(/\s*[_|｜《》]\s*|\s+[-–—]\s+/).map(p => p.replace(/^[\s,，\-–—]+|(?:最新章节|无弹窗|全文|免费|在线|小说)*(?:阅读|目录)?[\s,，\-–—]*$/g, '').trim()).filter(p => p.length > 1 && p.length <= 24);
    return {title: head, book: parts[0] || '', site: parts.length > 1 ? parts.at(-1) : ''};
  }

  /* ---------- length ---------- */
  const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g;
  /** 字数 as Chinese sites count it: every ideograph, and every word of anything else. */
  function count(text) {
    const s = String(text || ''), cjk = (s.match(CJK) || []).length;
    return {cjk, words: (s.replace(CJK, ' ').match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu) || []).length};
  }
  const lengthOf = c => c.cjk + c.words;
  const isCJK = c => c.cjk > c.words;
  const minutes = c => Math.max(1, Math.round(c.cjk / 480 + c.words / 230));
  const lengthText = c => { const n = lengthOf(c); return n < 10000 ? `${n} ${isCJK(c) ? '字' : '词'}` : `${(n / 10000).toFixed(1).replace(/\.0$/, '')} 万${isCJK(c) ? '字' : '词'}`; };

  /* ---------- the place reached ---------- */
  const KEEP = 400;
  /** `all`: {key: [block, how far into it, when]}. Only the latest places are kept. */
  function remember(all, key, block, part, now) {
    const list = Object.entries(all && typeof all === 'object' ? all : {}).filter(([k, v]) => k !== key && Array.isArray(v));
    if (block > 0 || part > .05) list.push([key, [block, Math.round(part * 1000) / 1000, now]]);
    return Object.fromEntries(list.sort((a, b) => (b[1][2] || 0) - (a[1][2] || 0)).slice(0, KEEP));
  }

  /* ---------- dates ---------- */
  /** "2022.10.07 10:24", "编辑于 2017-04-25 21:29", an ISO time → "2022-10-07"; "" when there is no date in it. */
  function day(text) {
    const s = String(text || ''), m = /(\d{4})\s*[-./年]\s*(\d{1,2})\s*[-./月]\s*(\d{1,2})/.exec(s);
    if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return '';
    if (/T[\d:.]+(?:Z|[+-]\d\d:?\d\d)$/.test(s)) { const d = new Date(s); if (!Number.isNaN(+d)) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }

  const showButton = (origin, flags) => flags?.readerButton ?? !/^https:\/\/(?:mobile\.)?(?:x|twitter)\.com$/.test(origin);
  const api = Object.freeze({showButton, PAPERS, DAYS, NIGHTS, SIZE, FACES, STEPS, LEADING, WIDTH, defaults, settings, paperOf, pickPaper, route, step, stepLabel, chapterTitle, count, lengthOf, lengthText, isCJK, minutes, remember, day});
  root.__BTR_READER_CORE__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
