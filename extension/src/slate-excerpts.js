/* Only the /read index. Clean feed previews without changing the original
 * text, links, selection, an article's body, or the data owned by the page. */
(function () {
  'use strict';
  function excerpt(text) {
    const raw = text.trim();
    if (!raw || !/\[图片\]|https?:\/\//i.test(raw)) return null;
    let images = 0;
    const sites = new Set();
    const line = raw
      .replace(/\[图片\]/g, () => { ++images; return ' '; })
      .replace(/https?:\/\/[^\s\u3000-\u9fff\uff00-\uffef]+/gi, link => {
        try {
          const host = new URL(link).hostname;
          if (!host) return link;
          sites.add(host);
          return ' ';
        } catch (_) { return link; }
      }).trim().replace(/\s+/g, ' ');
    const words = line.replace(/^[·、，。…\s]+|[\s、·]+$/g, '');
    if (words && /[\p{L}\p{N}]/u.test(words)) return words;
    if (images) return '图文';
    if (sites.size) return [...sites].slice(0, 2).join(' · ');
    return null;
  }
  if (typeof module === 'object' && module.exports) { module.exports = {excerpt}; return; }

  const selector = '.page-home .article-item__desc';
  const mark = 'data-btr-excerpt';
  function refresh(node) {
    const text = !node.childElementCount && node.matches(selector) ? excerpt(node.textContent) : null;
    if (text === null) node.removeAttribute(mark);
    else if (node.getAttribute(mark) !== text) node.setAttribute(mark, text);
  }
  function discover(node) {
    if (node.nodeType !== 1) return;
    if (node.matches(selector)) refresh(node);
    else node.querySelectorAll(selector).forEach(refresh);
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      const owner = record.type === 'characterData' ? record.target.parentElement : record.target;
      if (owner?.matches(selector)) refresh(owner);
      else for (const node of record.addedNodes) discover(node);
    }
  });
  function sync() {
    observer.disconnect();
    if (document.documentElement.dataset.btrSurface !== 'article') {
      document.querySelectorAll('[' + mark + ']').forEach(node => node.removeAttribute(mark));
      return;
    }
    const list = document.querySelector('.page-home .main') || document.getElementById('app') || document.body;
    if (!list) return;
    discover(list);
    observer.observe(list, {subtree: true, childList: true, characterData: true});
  }
  document.addEventListener('btr-surface-ready', sync);
  sync();
})();
