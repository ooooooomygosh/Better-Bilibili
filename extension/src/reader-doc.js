/* 阅读模式 and 存文章: from a page to its text, and from the text to Markdown.
 *
 *   read(route) → Promise<doc | null>
 *   doc = {kind: 'novel' | 'answers' | 'thread' | 'article', site, book?, title, author, date, url, lang,
 *          blocks: [element]                      the text, rebuilt from an allowlist: nothing of the page's own markup
 *          sections?: [{id, name, note, url, blocks}]   several authors (answers) or several posts (a thread)
 *          original?: element                     the text cannot be read out, only shown: the page's own node
 *          locked?: string, prev?, next?: {href, title, label}, contents?: href, words?, after?: string}
 *
 * 起点, 知乎, B 站 and X are read by their own structure; every other page goes through webxtract
 * (vendor-webxtract.js, loaded on demand). Continuation uses the same allowlist on a same-origin chapter document. */
(function (root) {
  'use strict';
  if (root.__BTR_READER_DOC__ || !root.__BTR_READER_CORE__) return;
  const core = root.__BTR_READER_CORE__;
  const $ = (s, n = document) => n.querySelector(s), $$ = (s, n = document) => [...n.querySelectorAll(s)];
  const el = (tag, cls) => { const n = document.createElement(tag); if (cls) n.className = cls; return n; };
  const words = n => String(n?.textContent || '').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();

  /* ---------- rebuilding the text ---------- */
  const DROP = new Set('SCRIPT STYLE NOSCRIPT TEMPLATE BUTTON INPUT SELECT TEXTAREA SVG CANVAS OBJECT EMBED AUDIO DIALOG LINK META'.split(' '));
  const HOLDS = new Set('DIV SECTION ARTICLE MAIN HEADER FOOTER ASIDE ADDRESS FORM FIELDSET DETAILS CENTER NAV BODY HGROUP'.split(' '));
  const SOLID = new Set('P H1 H2 H3 H4 H5 H6 UL OL BLOCKQUOTE PRE FIGURE TABLE HR DL'.split(' '));
  const INLINE = {B: 'strong', STRONG: 'strong', I: 'em', EM: 'em', CITE: 'em', U: 'u', S: 's', DEL: 's', STRIKE: 's', INS: 'u', SUB: 'sub', SUP: 'sup', CODE: 'code', KBD: 'code', TT: 'code', SAMP: 'code', MARK: 'mark', RUBY: 'ruby', RT: 'rt', RP: 'rp'};
  const BLOCKS = [...HOLDS, ...SOLID].join(',').toLowerCase();
  const web = (href, base) => { try { const u = new URL(href, base); return /^(?:https?|mailto):$/.test(u.protocol) ? u.href : ''; } catch (_) { return ''; } };
  /** Where a link really goes: past link.zhihu.com and the like, when 网页小工具's rules are here. */
  const direct = href => { try { return root.__BTR_WEB_CORE__?.cleanLink(href) || href; } catch (_) { return href; } };
  const EMPTY = /(?:^data:)|(?:blank|placeholder|loading|spacer|lazy|grey|transparent)[\w-]*\.(?:gif|png|svg|webp)/i;

  function picture(img, x) {
    const at = n => img.getAttribute(n) || '', set = (at('srcset') || at('data-srcset')).split(/,\s+/).map(s => s.trim().split(/\s+/)).filter(s => s[0]).sort((a, b) => parseFloat(b[1] || 1) - parseFloat(a[1] || 1))[0]?.[0] || '';
    const late = at('data-original') || at('data-actualsrc') || at('data-src') || at('data-original-src') || at('data-lazy-src') || at('data-lazyload') || at('data-url');
    const now = img.currentSrc || at('src'), shown = now && !EMPTY.test(now) ? now : at('data-actualsrc') || at('data-src') || late || set;
    const src = web(shown, x.base) || (/^data:image\/(?:png|jpeg|gif|webp);base64,.{400}/.test(now) ? now : '');
    if (!src) return null;
    const w = +at('data-rawwidth') || img.naturalWidth || +at('width') || 0, h = +at('data-rawheight') || img.naturalHeight || +at('height') || 0;
    if (w && h && (w <= 3 || h <= 3)) return null;
    const out = el('img'), full = web(at('data-original') || set || shown, x.base) || src;
    out.src = src; out.alt = at('alt').slice(0, 300); out.decoding = 'async'; out.referrerPolicy = img.referrerPolicy || '';
    if (w && h) { out.setAttribute('width', w); out.setAttribute('height', h); }
    if (full !== src) out.dataset.full = full;
    // Emoticons and little marks stay in their line.
    if ((w && w <= 48 && h <= 48) || /emo(?:ji|ticon)|sticker/i.test(`${img.className} ${src}`) && w <= 72) out.className = 'in';
    return out;
  }
  const tidyTex = s => String(s || '').replace(/^\s*(?:\$\$?|\\[([])|(?:\$\$?|\\[)\]])\s*$/g, '').replace(/^\\displaystyle\s*/, '').replace(/\s+/g, ' ').trim();
  const MATHML = 'http://www.w3.org/1998/Math/MathML';
  function mathml(node) {
    const tag = node.localName;
    if (/^annotation/.test(tag)) return null;
    const n = document.createElementNS(MATHML, tag);
    for (const a of node.attributes) if (/^(?:display|mathvariant|stretchy|fence|separator|lspace|rspace|accent|accentunder|columnalign|rowspacing|columnspacing|width|height|depth|linethickness|minsize|maxsize|movablelimits|largeop|symmetric|form|rowspan|columnspan)$/.test(a.name)) n.setAttribute(a.name, a.value);
    for (const c of node.childNodes) { if (c.nodeType === 3) n.append(c.data); else if (c.nodeType === 1 && c.namespaceURI === MATHML) { const m = mathml(c); if (m) n.append(m); } }
    return n;
  }
  /** One formula: 知乎's own picture of it, the page's MathML, or the source as it stands. */
  function formula(tex, source, big) {
    const out = el('span', big ? 'tex big' : 'tex');
    if (tex) out.dataset.tex = tex;
    if (source === 'zhihu') { const img = el('img', 'in tx'); img.src = `https://www.zhihu.com/equation?tex=${encodeURIComponent(tex)}`; img.alt = tex; out.append(img); }
    else if (source) out.append(mathml(source)); else out.textContent = tex;
    return out;
  }
  const texOf = m => tidyTex($('annotation[encoding*="tex" i]', m)?.textContent || m.getAttribute('alttext'));
  function mathIn(node, x) {
    const c = node.classList;
    if (c?.contains('ztext-math')) { const t = tidyTex(node.dataset.tex || words(node)); return formula(t, 'zhihu', node.dataset.eeimg === '2' || /\\tag|\\\\\s*$/.test(node.dataset.tex || '')); }
    if (node.localName === 'img' && (node.hasAttribute('eeimg') || /zhihu\.com\/equation\?tex=/.test(node.src))) return formula(tidyTex(node.alt), 'zhihu', node.getAttribute('eeimg') === '2');
    if (c?.contains('math') && node.localName === 'span' && x.maths) { const s = words(node), t = tidyTex(s); return formula(t, x.maths.get(t), /^\$\$/.test(s)); }
    const m = node.localName === 'math' ? node : c && (c.contains('katex') || c.contains('MathJax') || node.localName === 'mjx-container') ? $('math', node) : null;
    return m && formula(texOf(m), m, m.getAttribute('display') === 'block' || !!node.closest?.('.katex-display,mjx-container[display="true"]'));
  }

  const hidden = (n, x) => {
    if (n.hidden || (x.skip && n.matches(x.skip))) return true;
    if (!x.live) return false;
    const s = getComputedStyle(n);
    return s.display === 'none' || s.visibility === 'hidden' || s.fontSize === '0px';
  };
  /** Words inside a line. Always returns something that can be appended. */
  function line(node, x) {
    const out = document.createDocumentFragment();
    for (const c of node.childNodes) {
      if (c.nodeType === 3) { const t = c.data.replace(/[\u200b\ufeff]/g, '').replace(/[ \t\r\n\f]+/g, ' '); if (t) out.append(t); continue; }
      if (c.nodeType !== 1) continue;
      const math = mathIn(c, x);
      if (math) { out.append(math); continue; }
      if (DROP.has(c.tagName.toUpperCase()) || hidden(c, x)) continue;
      if (c.tagName === 'BR') { out.append(el('br')); continue; }
      if (c.tagName === 'IMG') { const p = picture(c, x); if (p) out.append(p); continue; }
      const tag = INLINE[c.tagName], inner = tag === 'code' ? words(c) : line(c, x);
      if (tag) { const n = el(tag); n.append(inner); if (n.childNodes.length) out.append(n); }
      else if (c.tagName === 'A') {
        const href = web(c.getAttribute('href') || '', x.base), n = el('a');
        n.append(inner); trim(n);
        if (!n.childNodes.length) continue;
        if (href && !(c.getAttribute('href') || '').startsWith('#')) { n.href = direct(href); out.append(n); } else out.append(...n.childNodes);
      } else out.append(inner);
    }
    return out;
  }
  function trim(p) {
    const cut = (side, re) => { for (let n = p[side]; n; n = p[side]) { if (n.nodeType === 3) { n.data = n.data.replace(re, ''); if (n.data) break; n.remove(); } else if (n.nodeName === 'BR') n.remove(); else break; } };
    cut('firstChild', /^[\s\u3000\u00a0]+/); cut('lastChild', /[\s\u3000\u00a0]+$/);
    return p;
  }
  const solid = p => p.childNodes.length && (words(p) || $('img,math', p));
  /** The blocks in a node, in order. Loose words between them become paragraphs, as do lines parted by two <br>,
   * or by one when the next begins with an indent (how many novel sites write their paragraphs). */
  function flow(node, x, out = []) {
    let p = null;
    const flush = () => {
      if (p && solid(trim(p))) {
        // A paragraph that is only a picture is a figure.
        const only = p.childNodes.length === 1 && p.firstChild;
        if (only && only.nodeName === 'IMG' && !only.className) { const f = el('figure'); f.append(only); out.push(f); }
        else if (only && only.className === 'tex big') { p.className = 'eq'; out.push(p); }
        else for (const part of apart(p)) out.push(part);
      }
      p = null;
    };
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        const raw = c.data.replace(/[\u200b\ufeff]/g, ''), t = raw.replace(/[ \t\r\n\f]+/g, ' ');
        if (!t.trim() && !p) continue;
        if (p?.lastChild?.nodeName === 'BR' && /^[ \t\r\n\f]*(?:[\u3000\u00a0]{2}|\u2003)/.test(raw)) flush();
        (p ||= el('p')).append(t);
        continue;
      }
      if (c.nodeType !== 1) continue;
      const tag = c.tagName.toUpperCase();
      if (tag === 'BR') { let last = p?.lastChild; while (last && last.nodeType === 3 && !last.data.trim()) last = last.previousSibling; if (last?.nodeName === 'BR') flush(); else p?.append(el('br')); continue; }
      const math = mathIn(c, x);
      if (math) { (p ||= el('p')).append(math); continue; }
      if (tag === 'IFRAME' || tag === 'VIDEO') { const v = clip(c, x); if (v) { flush(); out.push(v); } continue; }
      if (DROP.has(tag) || hidden(c, x)) continue;
      if (SOLID.has(tag)) { flush(); block(c, tag, x, out); }
      else if (HOLDS.has(tag) || $(BLOCKS, c)) { flush(); flow(c, x, out); }
      else { const inner = line({childNodes: [c]}, x); if (inner.childNodes.length) (p ||= el('p')).append(inner); }
    }
    flush();
    return out;
  }
  /** Pictures inside a paragraph stand on their own. */
  function apart(p) {
    const big = $$('img:not(.in)', p);
    if (!big.length) return [p];
    const out = [];
    let rest = el('p');
    const close = () => { if (solid(trim(rest))) out.push(rest); rest = el('p'); };
    for (const n of [...p.childNodes]) {
      const own = n.nodeName === 'IMG' && !n.className ? [n] : n.nodeType === 1 && !words(n) ? $$('img:not(.in)', n) : [];
      if (own.length) { close(); for (const img of own) { const f = el('figure'); f.append(img); out.push(f); } } else rest.append(n);
    }
    close();
    return out;
  }
  function clip(n, x) {
    const src = web(n.getAttribute('src') || n.dataset?.src || $('source', n)?.getAttribute('src') || '', x.base), host = src && new URL(src).hostname.replace(/^www\.|^player\./, '');
    if (!src || (n.tagName === 'IFRAME' && !/bilibili|youtube|youku|qq\.com|vimeo|ixigua|douyin/.test(host))) return null;
    const p = el('p'), a = el('a');
    a.href = src.replace(/^https:\/\/player\.bilibili\.com\/player\.html\?.*?bvid=(\w+).*$/, 'https://www.bilibili.com/video/$1').replace(/youtube(?:-nocookie)?\.com\/embed\/([\w-]+).*$/, 'youtube.com/watch?v=$1');
    a.textContent = `视频 · ${host}`; p.className = 'vid'; p.append(a);
    return p;
  }
  /** A list item or a cell: one paragraph loses its wrapper. */
  function cell(node, tag, x) {
    const n = el(tag), inner = flow(node, x);
    if (inner.length === 1 && inner[0].tagName === 'P') n.append(...inner[0].childNodes); else n.append(...inner);
    return n;
  }
  function block(c, tag, x, out) {
    if (tag === 'HR') { out.push(el('hr')); return; }
    if (tag === 'P') { flow(c, x, out); return; }
    if (/^H\d$/.test(tag)) {
      const h = el(tag.toLowerCase());
      h.append(line(c, x));
      for (const a of $$('a', h)) if (/^[#¶§]$/.test(words(a))) a.remove();
      if ($('img:not(.in)', h) && !words(h)) flow(c, x, out); else if (solid(trim(h))) out.push(h);
      return;
    }
    if (tag === 'UL' || tag === 'OL') {
      const list = el(tag.toLowerCase()), start = +c.getAttribute('start');
      if (tag === 'OL' && start > 1) list.setAttribute('start', start);
      for (const li of c.children) {
        if (/^[UO]L$/.test(li.tagName)) { const inner = []; block(li, li.tagName, x, inner); (list.lastElementChild || list.appendChild(el('li'))).append(...inner); }
        else if (!DROP.has(li.tagName.toUpperCase()) && !hidden(li, x)) { const n = cell(li, 'li', x); if (n.childNodes.length) list.append(n); }
      }
      if (list.childNodes.length) out.push(list);
      return;
    }
    if (tag === 'BLOCKQUOTE') { const q = el('blockquote'); q.append(...flow(c, x)); if (q.childNodes.length) out.push(q); return; }
    if (tag === 'PRE') {
      const copy = c.cloneNode(true), from = $('code', copy) || copy, pre = el('pre'), code = el('code');
      for (const n of $$('[class*="line-num"],[class*="linenum"],[class*="lineno"],.gutter,button', copy)) n.remove();
      for (const br of $$('br', from)) br.replaceWith('\n');
      const lang = /(?:^|\s)(?:lang(?:uage)?|highlight-source|brush:?)[-\s]([\w+#.-]+)/i.exec(`${from.className} ${c.className} ${c.parentElement?.className || ''}`)?.[1] || c.dataset?.lang || from.dataset?.lang || '';
      code.textContent = from.textContent.replace(/\u200b/g, '').replace(/^\n+|\s+$/g, '');
      if (lang) code.dataset.lang = lang.toLowerCase();
      if (code.textContent) { pre.append(code); out.push(pre); }
      return;
    }
    if (tag === 'FIGURE') {
      const cap = $('figcaption', c), f = el('figure'), tables = $$('table,pre,blockquote', c);
      if (tables.length) { flow(c, x, out); return; }
      for (const img of $$('img', c)) { if (cap?.contains(img)) continue; const m = mathIn(img, x) || picture(img, x); if (m) { m.classList.remove('in'); f.append(m); } }
      if (!f.childNodes.length) { const v = $('iframe,video', c); const got = v && clip(v, x); if (got) out.push(got); else flow(c, x, out); return; }
      if (cap) { const n = el('figcaption'); n.append(line(cap, x)); if (solid(trim(n))) f.append(n); }
      out.push(f);
      return;
    }
    if (tag === 'DL') { const d = el('dl'); for (const n of $$('dt,dd', c)) d.append(cell(n, n.tagName.toLowerCase(), x)); if (d.childNodes.length) out.push(d); return; }
    // A table of one cell, or one that holds the page's layout, is not a table.
    const rows = $$('tr', c).filter(r => r.closest('table') === c), cells = rows.flatMap(r => [...r.children].filter(n => /^T[DH]$/.test(n.tagName)));
    if (cells.length < 2 || cells.some(n => $('table,article', n))) { for (const n of cells) flow(n, x, out); return; }
    const t = el('table'), box = el('div', 'tbl');
    for (const r of rows) {
      const row = el('tr');
      for (const n of r.children) {
        if (!/^T[DH]$/.test(n.tagName)) continue;
        const d = cell(n, n.tagName === 'TH' || r.parentElement?.tagName === 'THEAD' ? 'th' : 'td', x);
        for (const a of ['colspan', 'rowspan']) { const v = +n.getAttribute(a); if (v > 1 && v < 100) d.setAttribute(a, v); }
        row.append(d);
      }
      if (row.childNodes.length) t.append(row);
    }
    const cap = $('caption', c);
    box.append(t); out.push(box);
    if (cap && words(cap)) { const p = el('p', 'cap'); p.append(line(cap, x)); out.push(p); }
  }
  /** `live`: the node is in the page, so what the page hides can be told and is left out. */
  const build = (node, {live = true, skip = '', base = location.href, maths} = {}) => node ? flow(node, {live, skip, base, maths}) : [];
  const textOf = blocks => blocks.map(b => b.textContent).join('\n');

  /* ---------- text that cannot be read out ---------- */
  // Some sites draw their paid or popular text with a font of their own, or put the letters in order only with CSS:
  // what is on the screen is not what the page's text says. Such text is shown as the page draws it, and not saved.
  const PRIVATE = /[\ue000-\uf8ff]/g;
  function scrambled(node, skip) {
    const text = node.textContent;
    if ((text.match(PRIVATE) || []).length > Math.max(4, text.length * .004)) return true;
    const own = new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/["']/g, '').toLowerCase()));
    const ps = $$('p', node).filter(p => p.textContent.trim().length > 12), some = ps.length > 24 ? ps.filter((_, i) => i % Math.ceil(ps.length / 24) === 0) : ps;
    for (const p of some) {
      const s = getComputedStyle(p), first = s.fontFamily.split(',')[0].replace(/["']/g, '').trim().toLowerCase();
      // A font the page brought for this text and named by machine: "yQdRtkaS", "enc_8d3f…".
      if (own.has(first) && /^(?:[a-z]*\d[a-z\d_-]{5,}|enc|crypt|anti|font[-_]?\d+|[bcdfghjklmnpqrstvwxz\d]{7,})/.test(first)) return true;
      const inside = $$('*', p).filter(n => !skip || !n.closest(skip)).slice(0, 60);
      if (inside.some(n => { const c = getComputedStyle(n); return c.order !== '0' || /matrix\(-1/.test(c.transform) || ['::before', '::after'].some(q => { const t = getComputedStyle(n, q).content; return /^"(?:[^"\\]|\\.)*[\u3400-\u9fff]/.test(t) || /attr\(/.test(t); }); })) return true;
    }
    return false;
  }

  /* ---------- 起点 ---------- */
  function qidian(r, page = document, url = location.href) {
    const live = page === document;
    const main = page.getElementById(`c-${r.chapter}`) || $('main.content', page);
    if (!main || !words(main)) return null;
    let data = {};
    try { data = JSON.parse($('#vite-plugin-ssr_pageContext', page).textContent).pageContext.pageProps.pageData || {}; } catch (_) { /* the page itself has the rest */ }
    let c = data.chapterInfo || {};
    // The data is of the chapter the page was opened with.
    if (!live && (c.chapterId && String(c.chapterId) !== r.chapter || data.bookInfo?.bookId && String(data.bookInfo.bookId) !== r.book)) return null;
    if (String(c.chapterId || '') !== r.chapter) c = {};
    const book = data.bookInfo || {}, more = c.extra || {}, SKIP = '.review,.review-count,.review-icon', box = main.parentElement;
    const head = $('h1.title', box), h1 = head?.cloneNode(true);
    h1?.querySelectorAll(SKIP).forEach(n => n.remove());
    const links = $$('a[href*="/chapter/"]', page);
    function go(dir, title) {
      // The displayed text can contain an icon, or navigation may only be present in page data.
      const a = links.find(a => [words(a), a.title, a.getAttribute('aria-label')].some(t => core.step(t)?.dir === dir) || a.rel === dir);
      const id = more[dir + 'Id'] || c[dir + 'ChapterId'] || more[dir + 'ChapterId'];
      const path = a?.getAttribute('href') || (/^[1-9]\d*$/.test(id) ? '/chapter/' + r.book + '/' + id + '/' : '');
      const href = path && web(path, url), to = core.route(href);
      if (to.site !== 'qidian' || to.book !== r.book || to.chapter === r.chapter || new URL(href).origin !== new URL(url).origin) return null;
      return {href, title: title || '', label: dir === 'next' ? '下一章' : '上一章'};
    }
    const preview = Number(c.vipStatus) === 1 && !Number(c.isBuy) && !Number(c.limitFree);
    const locked = main.classList.contains('lock-mask') || (preview && (!live || words(main).length < 400));
    const odd = !!(c.fEnS || c.cES || c.eFW) || (live ? scrambled(main, SKIP) : (main.textContent.match(PRIVATE) || []).length > 4);
    if (!live && (locked || odd || main.querySelector('style, [style*="order:"]'))) return null;
    const blocks = odd ? [] : build(main, {skip: SKIP, live, base: url});
    const name = c.chapterName || words(h1).replace(/\s*\d{1,5}\+?$/, '');
    return {
      kind: 'novel', site: '起点中文网', book: book.bookName || (/《(.+?)》/.exec(page.title) || [])[1] || '', title: name || page.title, author: book.authorName || '', date: core.day(c.updateTime || words(head?.nextElementSibling)),
      url: url.split(/[?#]/)[0], lang: 'zh', blocks, original: odd ? main : null, watch: live ? box : null, words: Number(c.actualWords || c.wordsCount) || 0,
      locked: locked ? '这一章要订阅，网页上只给了开头。' : '', prev: go('prev', more.prevName), next: go('next', more.nextName),
      contents: web($('a[href*="/catalog"]', page)?.getAttribute('href') || 'about:blank', url) || (book.bookId ? `https://www.qidian.com/book/${book.bookId}/` : ''), after: String(c.authorSay || '').replace(/[\s\u3000]+/g, ' ').trim()
    };
  }

  /* ---------- 知乎 ---------- */
  const ZHIHU_SKIP = '.ContentItem-actions,.RichContent-cover,.LinkCard-desc,.ZVideoToolbar,.VideoAnswerPlayer-stateBar,.Reward,.GifPlayer-icon,.css-ob6uua';
  const paidPart = n => $('[class*="KfeCollection-PurchaseBtn"],[class*="KfeCollection-PcCollegeCard"],.PaidContent-lock,[class*="KfeCollection-VipRecommend"]', n) ? '后面的内容要开通知乎会员才能看。' : '';
  function answer(item) {
    const text = $('.RichContent-inner .RichText, .RichText.ztext', item);
    if (!text) return null;
    let zop = {};
    try { zop = JSON.parse(item.dataset.zop || '{}'); } catch (_) { /* the page itself has the name */ }
    const vote = /[\d.,]+\s*万?/.exec($('.VoteButton--up,.VoteButton', item)?.getAttribute('aria-label') || words($('.VoteButton--up,.VoteButton', item)))?.[0]?.replace(/\s/g, '') || '';
    const time = $('.ContentItem-time', item), date = core.day(words(time));
    const url = web(time?.querySelector('a')?.getAttribute('href') || '', location.href) || $('meta[itemprop="url"]', item)?.content || location.href;
    return {id: String(zop.itemId || item.getAttribute('name') || url), name: zop.authorName || words($('.AuthorInfo-name', item)) || '匿名用户', note: [vote && vote !== '0' ? `${vote} 赞同` : '', date].filter(Boolean).join(' · '), date, url, blocks: build(text, {skip: ZHIHU_SKIP}), locked: paidPart(item)};
  }
  function zhihu(r) {
    if (r.kind === 'article') {
      const text = $('.Post-RichTextContainer .RichText, .Post-RichText, .RichText.ztext');
      if (!text) return null;
      const cover = $('.TitleImage, .Post-Header img.origin_image'), blocks = build(text, {skip: ZHIHU_SKIP});
      if (cover?.tagName === 'IMG') { const p = picture(cover, {base: location.href}); if (p) { const f = el('figure'); f.append(p); blocks.unshift(f); } }
      return {kind: 'article', site: '知乎', title: words($('.Post-Title, h1')), author: words($('.Post-Author .AuthorInfo-name, .AuthorInfo-name')), date: core.day(words($('.ContentItem-time'))), url: location.href.split(/[?#]/)[0], lang: 'zh', blocks, locked: paidPart(document)};
    }
    const items = $$('.AnswerItem'), sections = items.map(answer).filter(s => s?.blocks.length);
    if (!sections.length) return null;
    // The first is the one the address names; its author's name also stands in the list below it.
    const seen = new Set(), list = sections.filter(s => !seen.has(s.id) && seen.add(s.id)), detail = $('.QuestionRichText .RichText, .QuestionRichText');
    const total = Number((/([\d,]+)\s*个回答/.exec(words($('.List-headerText')) || words($('.ViewAll, .QuestionMainAction'))) || [])[1]?.replace(/,/g, '')) || 0;
    return {kind: 'answers', site: '知乎', title: words($('.QuestionHeader-title')), author: '', date: '', url: `https://www.zhihu.com/question/${r.question}${r.answer ? `/answer/${r.answer}` : ''}`, lang: 'zh', blocks: detail ? build(detail, {skip: `${ZHIHU_SKIP},.QuestionRichText-more`}) : [], sections: list, total, more: () => $$('.AnswerItem').map(i => ({i, id: idOf(i)})).filter(k => k.id && !seen.has(k.id)).map(k => { const s = answer(k.i); if (s?.blocks.length) { seen.add(k.id); return s; } return null; }).filter(Boolean)};
  }
  const idOf = item => { try { return String(JSON.parse(item.dataset.zop).itemId); } catch (_) { return item.getAttribute('name') || ''; } };

  /* ---------- B 站专栏 ---------- */
  function bili() {
    const text = $('.opus-module-content') || $('#read-article-holder, .article-content, .read-article-holder');
    if (!text || !words(text)) return null;
    const top = $('.opus-module-top img, .banner-image img, .article-holder .banner img'), blocks = build(text, {skip: '.opus-text-rich-hl .icon,.copyright,.article-tags'});
    const p = top && picture(top, {base: location.href});
    if (p) { const f = el('figure'); f.append(p); blocks.unshift(f); }
    return {kind: 'article', site: '哔哩哔哩', title: words($('.opus-module-title, .article-container .title, h1.title, .title-container .title')) || document.title.replace(/\s*[-_]\s*哔哩哔哩.*$/, ''), author: words($('.opus-module-author__name, .up-name, .article-up-info .name')), date: core.day(words($('.opus-module-author__pub__text, .publish-text, .article-read-info time'))), url: location.href.split(/[?#]/)[0], lang: 'zh', blocks};
  }

  /* ---------- X ---------- */
  const tweetText = n => { const p = build(n, {skip: '[data-testid="tweet-text-show-more-link"]'}); for (const b of p) for (const i of $$('img', b)) if (/emoji/.test(i.src)) i.replaceWith(i.alt); return p; };
  function tweet(a, user) {
    const link = $$('a[href*="/status/"]', a).find(l => $('time', l)), id = /\/status\/(\d+)/.exec(link?.pathname || '')?.[1], by = /^\/(\w+)\/status/.exec(link?.pathname || '')?.[1] || '';
    if (!id || by.toLowerCase() !== user.toLowerCase()) return null;
    const own = n => n.closest('article') === a && !n.closest('[data-testid="quoteTweet"],div[role="link"]'), blocks = $$('[data-testid="tweetText"]', a).filter(own).flatMap(tweetText);
    for (const i of $$('[data-testid="tweetPhoto"] img', a).filter(own)) { const p = picture(i, {base: location.href}), key = /\/media\/([\w-]+)/.exec(p?.src || '')?.[1]; if (key) { p.className = ''; p.dataset.full = `https://pbs.twimg.com/media/${key}?format=jpg&name=orig`; const f = el('figure'); f.append(p); blocks.push(f); } }
    if ($$('[data-testid="videoPlayer"]', a).some(own)) { const p = el('p', 'vid'), l = el('a'); l.href = `https://x.com/${by}/status/${id}`; l.textContent = '视频 · 在 X 上看'; p.append(l); blocks.push(p); }
    const quote = $$('[data-testid="tweetText"]', a).find(n => !own(n));
    if (quote) { const q = el('blockquote'); q.append(...tweetText(quote)); blocks.push(q); }
    return {id, by, name: words($('[data-testid="User-Name"] a', a)), date: core.day(String($('time', a)?.dateTime || '')), url: `https://x.com/${by}/status/${id}`, blocks};
  }
  /** A long post, an X article, or the author's own posts one under another. X takes posts that scroll away out of the
   * page, so what has been seen is kept; `more` gives what has turned up since. */
  function x(r) {
    const long = $('[data-testid="twitterArticleReadView"], [data-testid="twitterArticleRichTextView"], [data-testid="longformRichTextComponent"]');
    if (long) {
      const who = $('[data-testid="User-Name"]'), blocks = build($('[data-testid="longformRichTextComponent"], [data-testid="twitterArticleRichTextView"]') || long);
      return {kind: 'article', site: 'X', title: words($('[data-testid="twitter-article-title"]')) || words($('h1,h2', long)) || document.title, author: words($('a', who || document.createElement('i'))), date: core.day($('time')?.dateTime || ''), url: location.href.split(/[?#]/)[0], lang: '', blocks};
    }
    const seen = new Set(), take = () => {
      const all = $$('article[data-testid="tweet"]').map(a => tweet(a, r.user)), out = [];
      // The author's posts right before and after the opened one; the thread ends where somebody else speaks.
      let i = seen.size ? all.findLastIndex(t => t && seen.has(t.id)) + 1 : all.findIndex(t => t?.id === r.post);
      if (i < 0 || seen.size && !i) return out;
      if (!seen.size) while (i > 0 && all[i - 1]) i--;
      for (; all[i]; i++) if (!seen.has(all[i].id)) { seen.add(all[i].id); out.push(all[i]); }
      return out;
    };
    const first = take();
    if (!first.length) return null;
    const lead = first[0], text = lead.blocks.map(b => b.textContent).join(' ').trim();
    return {kind: 'thread', site: 'X', title: `${lead.name || `@${lead.by}`}：${[...text].slice(0, 42).join('')}${[...text].length > 42 ? '…' : ''}`, plain: true, author: `${lead.name ? `${lead.name} ` : ''}@${lead.by}`, date: lead.date, url: lead.url, lang: '', blocks: [], sections: first.map(t => ({...t, name: '', note: ''})), more: () => take().map(t => ({...t, name: '', note: ''}))};
  }

  /* ---------- every other page ---------- */
  let tool = null;
  const webxtract = () => tool ||= (async () => {
    if (!root.__BTR_WX__) { const r = await chrome.runtime.sendMessage({type: 'reader-tools'}); if (!r?.ok) throw new Error('tools'); }
    return root.__BTR_WX__;
  })().catch(e => { tool = null; throw e; });
  /** The page's own formulas by their TeX: webxtract keeps only the source. */
  function mathsOf() {
    const all = new Map();
    for (const m of $$('math')) { const t = texOf(m); if (t && !all.has(t)) all.set(t, m); }
    return all;
  }
  function steps(page, url) {
    const out = {};
    for (const a of $$('a[href]', page)) {
      const label = words(a);
      if (!label || label.length > 70) continue;
      const s = core.step(label);
      if (!s || out[s.dir]) continue;
      const href = web(a.getAttribute('href'), url);
      if (!href || new URL(href).origin !== location.origin || core.route(href).key === core.route(url).key) continue;
      out[s.dir] = {href, title: s.title, label: core.stepLabel(s), unit: s.unit};
    }
    return out;
  }
  /** The smallest part of the page that holds most of its paragraphs. */
  function denseNode() {
    const ps = $$('p').filter(p => p.textContent.trim().length > 12 && p.offsetParent), weight = new Map();
    for (const p of ps) for (let n = p.parentElement, k = 1; n && k < 6; n = n.parentElement, k++) weight.set(n, (weight.get(n) || 0) + p.textContent.length / k);
    return [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }
  async function any(r, page = document, url = location.href) {
    const live = page === document;
    const go = steps(page, url), unit = `${go.next?.unit || ''} ${go.prev?.unit || ''}`, turns = /[章节節回页頁话話卷]|chapter|page|part|episode/.test(unit);
    const novel = /[章节節回话話卷]|chapter|episode/.test(unit) || (turns && /第[\d〇零一二两三四五六七八九十百千]+[章节節回话話卷]/.test(page.title));
    const got = await (await webxtract()).extract(page.documentElement.outerHTML, {url, formats: ['html']});
    const inert = new DOMParser().parseFromString(got.html || '', 'text/html'), blocks = build(inert.body, {live: false, base: url, maths: live ? mathsOf() : undefined});
    const text = textOf(blocks), size = core.count(text), len = core.lengthOf(size);
    const own = live && denseNode(), odd = (text.match(PRIVATE) || []).length > Math.max(4, text.length * .004);
    // A front page, a search, a sign-in form: nothing here to read.
    if (odd && !own) return null;
    if (!odd && (len < 60 || (len < 400 && !got.isArticle))) return null;
    const named = novel ? core.chapterTitle(page.title || got.title, $$('h1,h2', page).map(words)) : {title: got.title || words($('h1', page)) || page.title}, title = named.title;
    if (/^H[12]$/.test(blocks[0]?.tagName) && words(blocks[0]) === title.trim()) blocks.shift();
    return {
      kind: novel ? 'novel' : 'article', turns, site: named.site || got.site || location.hostname.replace(/^www\./, ''), title, book: named.book || '', author: (got.authors || []).join('、'), date: core.day(got.published || got.publishedAt || ''), url: url.split('#')[0],
      lang: core.isCJK(size) ? 'zh' : got.language || '', blocks: odd ? [] : blocks, original: odd ? own : null, prev: go.prev, next: go.next, sure: got.isArticle && got.isArticleConfidence > .9 && len > 500
    };
  }

  const OWN = {qidian, zhihu, bili, x};
  async function read(r = core.route(location.href)) {
    const doc = OWN[r.site] ? OWN[r.site](r) : r.kind === 'front' ? null : await any(r);
    return finish(doc, r);
  }
  // No page script is run. If the site needs its own renderer, leave the normal chapter link in place.
  async function chapter(html, url) {
    const r = core.route(url);
    if (new URL(url).origin !== location.origin || r.kind === 'front' || (r.site && r.site !== 'qidian')) return null;
    const page = new DOMParser().parseFromString(html, 'text/html');
    const doc = finish(r.site ? qidian(r, page, url) : await any(r, page, url), r);
    return doc && !doc.locked && !doc.original && core.lengthOf(doc.size) >= 60 ? doc : null;
  }
  function finish(doc, r) {
    if (!doc) return null;
    const c = core.count(textOf(doc.blocks) + (doc.sections || []).map(s => textOf(s.blocks)).join('\n'));
    return {...doc, turns: doc.turns ?? doc.kind === 'novel', key: r.key, route: r, size: doc.original && doc.words ? {cjk: doc.words, words: 0} : c, zh: doc.lang === 'zh' || core.isCJK(c)};
  }

  /* ---------- Markdown ---------- */
  const PUNCT = /[\p{P}\p{S}]/u, SPACE = /\s/;
  const safe = s => s.replace(/[\\`*[\]]/g, '\\$&').replace(/(^|[\s\p{P}])_|_(?=$|[\s\p{P}])/gu, m => m.replace('_', '\\_')).replace(/<(?=[a-z/!?])/gi, '\\<');
  /** ** closes only where Markdown lets it: next to 中文 a mark after a stop or a bracket would stay two stars. A stop
   * steps outside the marks; a bracket cannot, and gets the tag. */
  function wrap(mark, tag, inner, before, after) {
    let s = inner.trim(), stop = '';
    const lead = inner.slice(0, inner.length - inner.trimStart().length), tail = inner.slice(inner.trimEnd().length);
    if (!s) return inner;
    const l = lead ? ' ' : before, r = tail ? ' ' : after;
    if (r && !SPACE.test(r) && !PUNCT.test(r)) { stop = /[，。！？；：、…,.!?;:]*$/.exec(s)[0]; if (stop.length === s.length) return inner; s = s.slice(0, s.length - stop.length); }
    const opens = !l || SPACE.test(l) || PUNCT.test(l) || !PUNCT.test(s[0]), closes = !r || SPACE.test(r) || PUNCT.test(r) || !PUNCT.test(s.at(-1));
    return `${lead}${opens && closes ? `${mark}${s}${mark}` : `<${tag}>${s}</${tag}>`}${stop}${tail}`;
  }
  function lineMd(node, x) {
    let out = '';
    const list = [...node.childNodes];
    list.forEach((c, i) => {
      if (c.nodeType === 3) { out += safe(c.data); return; }
      if (c.nodeType !== 1) return;
      const after = (list[i + 1]?.textContent || '')[0] || '', tag = c.nodeName.toLowerCase();
      if (c.classList.contains('tex')) { const t = c.dataset.tex; out += t ? (c.classList.contains('big') ? `$$${t}$$` : `$${t}$`) : safe(c.textContent); return; }
      if (tag === 'br') out += '  \n';
      else if (tag === 'img') out += c.className === 'in' ? safe(c.alt) : `![${safe(c.alt)}](${x.src(c)})`;
      else if (tag === 'code') { const t = c.textContent, n = Math.max(0, ...(t.match(/`+/g) || []).map(k => k.length)) + 1, pad = /^`|`$/.test(t) ? ' ' : ''; out += `${'`'.repeat(n)}${pad}${t}${pad}${'`'.repeat(n)}`; }
      else if (tag === 'a') { const t = lineMd(c, x).trim(), href = c.href.replace(/[()\s]/g, m => encodeURIComponent(m).replace('(', '%28').replace(')', '%29')); out += t === safe(c.href) || t === c.href ? `<${c.href}>` : t ? `[${t}](${href})` : ''; }
      else if (tag === 'strong') out += wrap('**', 'strong', lineMd(c, x), out.at(-1) || '', after);
      else if (tag === 'em') out += wrap('*', 'em', lineMd(c, x), out.at(-1) || '', after);
      else if (tag === 's') out += wrap('~~', 's', lineMd(c, x), out.at(-1) || '', after);
      else if (/^(?:sub|sup|u|mark|ruby|rt)$/.test(tag)) out += `<${tag}>${lineMd(c, x)}</${tag}>`;
      else if (tag !== 'rp') out += lineMd(c, x);
    });
    return out;
  }
  const indent = (s, by) => s.split('\n').map((l, i) => i && l ? by + l : l).join('\n');
  const opener = s => s.replace(/^(\s*)(#{1,6}(?=\s)|[-+>](?=\s|$)|\d{1,9}(?=[.)]\s))/, (m, a, b) => /\d/.test(b) ? `${a}${b}\\` : `${a}\\${b}`);
  function blockMd(b, x) {
    const tag = b.nodeName.toLowerCase();
    if (/^h\d$/.test(tag)) return `${'#'.repeat(Math.min(6, Math.max(2, +tag[1] + x.shift)))} ${lineMd(b, x).replace(/\s*\n\s*/g, ' ').trim()}`;
    if (tag === 'hr') return '---';
    if (tag === 'pre') { const t = b.textContent, n = Math.max(3, ...(t.match(/`{3,}/g) || []).map(k => k.length + 1)); return `${'`'.repeat(n)}${$('code', b)?.dataset.lang || ''}\n${t}\n${'`'.repeat(n)}`; }
    if (tag === 'blockquote') return mdOf([...b.childNodes].filter(n => n.nodeType === 1), x).split('\n').map(l => l ? `> ${l}` : '>').join('\n');
    if (tag === 'ul' || tag === 'ol') {
      let n = +b.getAttribute('start') || 1;
      return [...b.children].map(li => { const mark = tag === 'ol' ? `${n++}. ` : '- '; return mark + indent(cellMd(li, x), ' '.repeat(mark.length)); }).join('\n');
    }
    if (tag === 'figure') {
      const cap = $('figcaption', b);
      return [...[...b.children].filter(n => n !== cap).map(n => n.nodeName === 'IMG' ? `![${safe(n.alt)}](${x.src(n)})` : lineMd({childNodes: [n]}, x)), cap ? `*${lineMd(cap, x).trim()}*` : ''].filter(Boolean).join('\n\n');
    }
    if (tag === 'dl') return [...b.children].map(n => n.nodeName === 'DT' ? `**${lineMd(n, x).trim()}**` : `: ${indent(cellMd(n, x), '  ')}`).join('\n');
    if (b.className === 'tbl') {
      const rows = $$('tr', b).map(r => [...r.children].flatMap(c => [cellMd(c, x).replace(/\s*\n+\s*/g, '<br>').replace(/(^|[^\\])\|/g, '$1\\|'), ...Array(Math.max(0, (+c.getAttribute('colspan') || 1) - 1)).fill('')])), w = Math.max(...rows.map(r => r.length));
      const row = r => `| ${Array.from({length: w}, (_, i) => r[i] || ' ').join(' | ')} |`, head = $('tr th', b) ? rows[0] : [];
      return [row(head), `|${' --- |'.repeat(w)}`, ...rows.slice(head.length ? 1 : 0).map(row)].join('\n');
    }
    if (b.className === 'eq') return `$$\n${$('.tex', b).dataset.tex || words(b)}\n$$`;
    if (b.className === 'cap') return `*${lineMd(b, x).trim()}*`;
    return opener(lineMd(b, x).trim());
  }
  function cellMd(n, x) {
    const kids = [...n.childNodes], split = kids.findIndex(k => k.nodeType === 1 && /^(?:P|UL|OL|BLOCKQUOTE|PRE|FIGURE|H\d|HR|DL|DIV)$/.test(k.nodeName));
    if (split < 0) return lineMd(n, x).trim();
    const lead = lineMd({childNodes: kids.slice(0, split)}, x).trim(), rest = kids.slice(split).filter(k => k.nodeType === 1);
    // A list right under its item needs no empty line.
    let out = lead;
    for (const k of rest) { const t = blockMd(k, x); if (t) out += (out ? /^[UO]L$/.test(k.nodeName) ? '\n' : '\n\n' : '') + t; }
    return out;
  }
  const mdOf = (blocks, x) => blocks.map(b => blockMd(b, x)).filter(Boolean).join('\n\n');
  const kinds = doc => { const all = [...doc.blocks, ...(doc.sections || []).flatMap(s => s.blocks)].filter(b => /^H\d$/.test(b.nodeName)).map(b => +b.nodeName[1]); return all.length ? Math.min(...all) : 2; };
  /** `front`: the YAML block Obsidian, Logseq and most tools read. `src(img)`: what to write for a picture. */
  function markdown(doc, {front = true, src, now = new Date()} = {}) {
    const x = {shift: (doc.sections ? 3 : 2) - kinds(doc), src: src || (img => (img.dataset.full || img.src).replace(/[()\s]/g, m => ({'(': '%28', ')': '%29'}[m] || '%20')))};
    const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`, title = doc.book ? `${doc.title} · ${doc.book}` : doc.title;
    const yaml = [['title', title], ['author', doc.author], ['published', doc.date], ['source', doc.url], ['site', doc.site], ['saved', local]].filter(([, v]) => v).map(([k, v]) => `${k}: ${/^\d{4}-\d\d-\d\d$/.test(v) ? v : JSON.stringify(v)}`);
    const parts = [front ? `---\n${yaml.join('\n')}\n---` : '', doc.plain ? '' : `# ${safe(title)}`];
    if (!front) parts.push([doc.author, doc.date, doc.url].filter(Boolean).join(' · '));
    parts.push(mdOf(doc.blocks, x));
    (doc.sections || []).forEach((s, i) => { parts.push(s.name ? `## [${safe(s.name)}](${s.url})${s.note ? `\n\n${s.note}` : ''}` : i ? '---' : '', mdOf(s.blocks, x)); if (s.locked) parts.push(`*${s.locked}*`); });
    if (doc.locked) parts.push(`*${doc.locked}*`);
    return `${parts.filter(Boolean).join('\n\n')}\n`;
  }
  const pictures = doc => [...doc.blocks, ...(doc.sections || []).flatMap(s => s.blocks)].flatMap(b => b.nodeName === 'IMG' ? [b] : $$('img:not(.in)', b)).filter(i => /^https?:/.test(i.src));

  root.__BTR_READER_DOC__ = Object.freeze({read, chapter, markdown, pictures, build, scrambled, words, el});
})(globalThis);
