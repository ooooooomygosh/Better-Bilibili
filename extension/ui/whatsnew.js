// 这一版的新东西: the version in the header, cards rising as they scroll in, and the update note marked read so the
// in-page reminder does not come back.
(function () {
  'use strict';
  const v = chrome.runtime.getManifest(), $ = id => document.getElementById(id);
  for (const el of document.querySelectorAll('[data-version]')) el.textContent = v.version;
  globalThis.__BTR_SITE__.xButton($('saveX'), text => { $('xNote').textContent = text; });
  globalThis.__BTR_SCENES__.watch();
  if (!globalThis.__BTR_UI__.reduced.matches) {
    const io = new IntersectionObserver(list => { for (const e of list) if (e.isIntersecting) { e.target.classList.remove('wait'); io.unobserve(e.target); } }, {rootMargin: '0px 0px -8% 0px'});
    for (const el of document.querySelectorAll('.n-item')) { if (el.getBoundingClientRect().top > innerHeight * .92) el.classList.add('wait'); io.observe(el); }
  }
  chrome.storage.local.get({btrNews: null}).then(({btrNews}) => {
    if (btrNews && !btrNews.read) chrome.storage.local.set({btrNews: {...btrNews, read: true, shown: true}});
  }).catch(() => {});
})();
