/* Small entry point on authorized article pages. The reader itself loads on the first tap. */
(function (root) {
  'use strict';
  if (root.__BTR_READER_ENTRY__ || window.top !== window) return;
  const core = root.__BTR_READER_CORE__;
  let host, enabled = false, timer, confirmed, withdrawn = false, revision = 0;
  // Delayed SPA articles get a few cheap retries. No page-wide observer on news feeds, players or chat apps.
  const delays = [350, 850, 2200, 5000];
  function hasText() {
    for (const selector of ['article', '[itemprop=articleBody]', '.chapter-content', '#content']) {
      const paras = document.querySelector(selector)?.getElementsByTagName('p');
      let size = 0;
      for (let i = 0; paras && i < Math.min(48, paras.length); i++) {
        size += paras[i].textContent.trim().length;
        if (size >= 320) return true;
      }
    }
    return false;
  }
  function draw(read = false, retry = 0) {
    clearTimeout(timer);
    const route = core.route(location.href);
    if (read === true) confirmed = route.key;
    if (!enabled || document.fullscreenElement || document.querySelector('btr-reader')) {
      host?.remove();
      return;
    }
    if (route.key !== confirmed && (route.kind === 'front' || !route.site && !hasText())) {
      host?.remove();
      if (route.kind !== 'front' && retry < delays.length) timer = setTimeout(() => draw(false, retry + 1), delays[retry]);
      return;
    }
    if (host?.isConnected) return;
    host = document.createElement('btr-reader-entry');
    host.style.cssText = 'all:initial;position:fixed;bottom:clamp(64px,12vh,140px);right:16px;z-index:2147483600';
    const shadow = host.attachShadow({mode: 'open'}), style = document.createElement('style'), b = document.createElement('button');
    style.textContent = 'button{appearance:none;cursor:pointer;display:grid;place-items:center;width:40px;height:40px;padding:0;border-radius:50%;color:#32343c;background:#fffffff2;border:1px solid #20253922;box-shadow:0 3px 14px #15204218;opacity:.82}button:hover,button:focus-visible{opacity:1;color:#d24178}svg{pointer-events:none}@media(prefers-color-scheme:dark){button{background:#26262bef;border-color:#ffffff30;color:#eeeeef}}@media print{button{display:none}}';
    b.type = 'button'; b.title = '阅读模式（Alt+R）'; b.setAttribute('aria-label', '打开阅读模式');
    b.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"><path d="M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1Zm0 0v14"/></svg>';
    b.addEventListener('click', async e => {
      e.stopPropagation();
      if (!e.isTrusted) return;
      b.disabled = true;
      try {
        if (root.__BTR_READER__) await root.__BTR_READER__.open();
        else await chrome.runtime.sendMessage({type: 'reader-open-here'});
      } catch (_) { b.title = '暂时打不开，刷新网页后重试'; }
      finally { b.disabled = false; }
    });
    shadow.append(style, b); document.documentElement.append(host);
  }
  async function sync() {
    const seq = ++revision;
    const s = await chrome.storage.sync.get({universalSiteFlags: {}});
    if (seq !== revision) return;
    enabled = !withdrawn && core.showButton(location.origin, s.universalSiteFlags?.[location.origin]);
    draw();
  }
  root.__BTR_READER_ENTRY__ = draw;
  root.navigation?.addEventListener('navigatesuccess', () => { clearTimeout(timer); timer = setTimeout(draw, 400); });
  document.addEventListener('fullscreenchange', draw);
  root.addEventListener('pagehide', () => clearTimeout(timer));
  root.addEventListener('pageshow', e => { if (e.persisted) sync().catch(() => {}); });
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== 'sync') return;
    if (c.universalSites?.oldValue?.includes(location.origin) && !c.universalSites.newValue?.includes(location.origin)) {
      withdrawn = true; enabled = false; draw();
    } else if (c.universalSiteFlags || c.universalSites) {
      if (c.universalSites?.newValue?.includes(location.origin)) withdrawn = false;
      sync().catch(() => {});
    }
  });
  sync().catch(() => {});
})(globalThis);
