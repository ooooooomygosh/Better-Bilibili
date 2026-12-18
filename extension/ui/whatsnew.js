/* 这一版的新东西: the version in the header, the items rising in as they scroll into view, and the update note
   marked read so the in-page reminder does not come back. */
(function () {
  'use strict';
  const v = chrome.runtime.getManifest();
  for (const el of document.querySelectorAll('[data-version]')) el.textContent = v.version_name || v.version;
  const items = document.querySelectorAll('.n-item');
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const el of items) el.classList.add('in');
  } else {
    const io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }, {rootMargin: '0px 0px -12% 0px'});
    for (const el of items) io.observe(el);
  }
  chrome.storage.local.get({btrNews: null}).then(({btrNews}) => {
    if (btrNews && !btrNews.read) chrome.storage.local.set({btrNews: {...btrNews, read: true, shown: true}});
  }).catch(() => {});
})();
