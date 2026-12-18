/* The routes outside the main feed and watch page. A single common sheet
 * and one page-specific sheet are composed before attaching either of them.
 * Returning to the original look removes both, including across SPA moves. */
(function (root) {
  'use strict';

  const groups = {
    browse: ['search', 'popular', 'rank', 'channel', 'catalog', 'course', 'index'],
    library: ['space', 'history', 'later', 'fav', 'follow', 'activity'],
    theatre: ['episode', 'playlist', 'live', 'room', 'media'],
    reader: ['article', 'reader', 'opus']
  };
  const groupOf = name => Object.keys(groups).find(k => groups[k].includes(name));
  const file = group => 'src/slate-' + group + '.css';
  const styles = ['surface', ...Object.keys(groups)].map(file);

  function route(host, path) {
    const p = path.toLowerCase();
    if (host === 'message.bilibili.com') return 'message'; // common sheet only; slate-message.css/js are its own
    if (host === 'live.bilibili.com') return /^\/(?:blanc\/)?\d+/.test(p) ? 'room' : 'live';
    if (host === 'search.bilibili.com') return 'search';
    if (host === 't.bilibili.com') return /^\/\d+/.test(p) ? 'opus' : 'activity';
    if (host === 'space.bilibili.com') {
      if (/\/favlist(?:\/|$)/.test(p)) return 'fav';
      if (/\/(?:fans|relation|follow|fanslist)(?:\/|$)/.test(p)) return 'follow';
      return 'space';
    }
    if (host !== 'www.bilibili.com') return '';
    if (/^\/history(?:\/|$)/.test(p)) return 'history';
    if (/^\/watchlater(?:\/|$)/.test(p)) return 'later';
    if (/^\/(?:favlist|fav)(?:\/|$)/.test(p)) return 'fav';
    if (/^\/(?:dynamic|feed\/dynamic)(?:\/|$)/.test(p)) return 'activity';
    if (/^\/v\/popular\/rank/.test(p) || p.startsWith('/ranking')) return 'rank';
    if (p.startsWith('/v/popular')) return 'popular';
    if (/^\/(?:v|c|channel|video\/tag|tag|blackboard\/topic)(?:\/|$)/.test(p)) return 'channel';
    if (/^\/(?:medialist|list)(?:\/|$)/.test(p)) return 'playlist';
    if (/^\/(?:bangumi|cheese)\/play\//.test(p)) return 'episode';
    if (p.startsWith('/bangumi/media/')) return 'media';
    if (/^\/(?:cheese|classroom|study)(?:\/|$)/.test(p)) return 'course';
    if (p.startsWith('/opus/')) return 'opus';
    if (/^\/read\/(?:cv|mobile|detail)/.test(p)) return 'reader';
    if (p.startsWith('/read')) return 'article';
    if (/^\/(?:anime|guochuang|movie|tv|variety|documentary|bangumi|cinema|music|manga)(?:\/|$)/.test(p)) return 'catalog';
    if (/^\/(?:festival|match|correspond|mooc|list|index\/|blackboard\/activity-list)(?:\/|$)/.test(p)) return 'index';
    return '';
  }

  if (typeof module === 'object' && module.exports) { module.exports = {route, groupOf, styles}; return; }
  const ui = root.__BTR_UI__, life = root.__BTR_LIFECYCLE__;
  if (!ui || window !== window.top) return;
  const html = document.documentElement;
  const currentRoute = () => route(location.hostname, root.__BTR_BILIBILI_SITE__.withoutLanguage(location.pathname));
  const cache = new Map();
  let installed = [], desired = '', motion = true, epoch = 0;

  function sheet(path) {
    if (!cache.has(path)) {
      const read = fetch(chrome.runtime.getURL(path)).then(async r => {
        if (!r.ok) throw Error(path);
        const style = new CSSStyleSheet();
        await style.replace(await r.text());
        return style;
      });
      cache.set(path, read);
      read.catch(() => cache.delete(path));
    }
    return cache.get(path);
  }

  function paint() {
    const active = html.hasAttribute('data-btr-surface');
    html.toggleAttribute('data-btr-surface-dark', active && ui.isDark());
    html.toggleAttribute('data-btr-surface-motion', active && motion && !ui.reduced.matches);
  }
  async function sync() {
    const next = ui.isSlate() ? currentRoute() : '';
    if (desired === next) return;
    desired = next;
    const current = ++epoch;
    let sheets = [];
    if (next) {
      const g = groupOf(next);
      try { sheets = await Promise.all([sheet(file('surface')), ...g ? [sheet(file(g))] : []]); }
      catch (e) {
        if (epoch !== current) return;
        desired = '';
        console.warn('[BiliThrottle] surface', next, e);
      }
    }
    if (epoch !== current) return;
    document.adoptedStyleSheets = [...document.adoptedStyleSheets.filter(s => !installed.includes(s)), ...sheets];
    installed = sheets;
    if (desired) html.dataset.btrSurface = desired;
    else html.removeAttribute('data-btr-surface');
    paint();
    ui.effects.sync?.();
    document.dispatchEvent(new CustomEvent('btr-surface-ready'));
  }
  /* B 站's region notice over the picture (slate-theatre.css styles the player around it). It arrives with the
   * play address, a second or more after the page: looked for a few times, then left alone. */
  let noticeTimer = 0;
  function watchNotice() {
    clearInterval(noticeTimer);
    html.removeAttribute('data-btr-area-limit');
    if (currentRoute() !== 'episode') return;
    let tries = 0;
    noticeTimer = setInterval(() => {
      const hit = !!document.querySelector('#big-block-panel>.big-block-panel__content>[class*="areaLimit_wrap"]');
      html.toggleAttribute('data-btr-area-limit', hit);
      if (hit || ++tries >= 24) clearInterval(noticeTimer);
    }, 500);
  }
  function connect() {
    watchNotice();
    life.onRoute(watchNotice);
    ui.onSlate(sync);
    ui.onTheme(paint);
    ui.reduced.addEventListener('change', paint);
    life.onShown(sync);
    life.onRoute(sync);
    chrome.storage.sync.get({slateMotion: true}).then(s => { motion = s.slateMotion; paint(); }).catch(() => {});
    chrome.storage.onChanged.addListener((c, area) => {
      if (area !== 'sync' || !c.slateMotion) return;
      motion = c.slateMotion.newValue !== false;
      paint();
      ui.effects.sync?.();
    });
  }
  // The feed and standard player already have controllers. No extra style,
  // preference read or theme observer unless a route change needs this one.
  if (currentRoute()) connect();
  else {
    const off = life.onRoute(() => {
      if (!currentRoute()) return;
      off();
      connect();
    });
  }
})(globalThis);
