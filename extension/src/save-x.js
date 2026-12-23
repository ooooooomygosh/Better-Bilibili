(function saveX(root) {
  "use strict";

  // 保存 on X, in the page: one button in the action row of every post that has a GIF, a video or a photo.
  // Pressing it opens our menu (save-client.js) with the files of that post. The files come from what
  // save-x-hook.js read (see there) and, for GIFs and photos, from the page itself, so those two work even
  // when nothing was read.
  //
  // Two X front ends are live: the older one (data-testid, role="group") and the one that replaces it country by
  // country (data-engagement-action, no data-testid). Rows are therefore found from their reply button outwards.
  //
  // Registered at document_end: save-x-core.js also runs in the page's world at document_start, and Chrome runs a
  // file only once per frame and run_at, whichever world asked first. The hook keeps its records until hello().
  const core = root.__BTR_SAVE_X_CORE__;
  if (!core || root.__BTR_SAVE_X__) return;
  root.__BTR_SAVE_X__ = true;

  const REPLY = '[data-testid="reply"],[data-engagement-action="reply"]';
  const LIKE = '[data-testid="like"],[data-testid="unlike"],[data-engagement-action="like"],[data-engagement-action="unlike"]';
  const BOOKMARK = '[data-testid="bookmark"],[data-testid="removeBookmark"],[data-engagement-action="bookmark"]';
  const SHARE = '[data-engagement-action="share"]';
  const POST = 'article,[role="article"]';
  // A quoted post inside a post. A photo's own link is an <a role="link">, so the div tells them apart.
  const QUOTE = `[data-slot="embedded-tweet-frame"],${POST},div[role="link"][tabindex="0"]`;
  const VIEWER_URL = /^\/(\w{1,20})\/status\/(\d+)\/(?:photo|video)\/(\d+)/;
  const HOST = "btr-save-x";

  const store = core.createStore();
  const buttons = new WeakSet();      // hosts made here: a copy the page made of a row has a dead one
  const firstSeen = new WeakMap();

  /* ---------- the button ---------- */
  // X's own recipe: an icon as large as its neighbours' (18.75 px, 22.5 px on the post's page), and around it a
  // round tint 8 px larger that takes no room. Size, grey and distance are measured from the row (--s --c --g).
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host { all: initial; flex: none; align-self: center; display: block; width: var(--s); height: var(--s); margin-inline-end: var(--g); }
    :host([data-no-room]) { display: none; }
    button { all: unset; box-sizing: border-box; position: relative; display: block; width: 100%; height: 100%; cursor: pointer; color: var(--c);
      -webkit-tap-highlight-color: transparent; }
    button::before { content: ""; position: absolute; inset: -8px; border-radius: 50%; background: rgba(29,155,240,.1); opacity: 0; transition: opacity .2s; }
    button:is(:hover, :focus-visible) { color: rgb(29,155,240); }
    button:is(:hover, :focus-visible)::before { opacity: 1; }
    button:focus-visible::before { box-shadow: inset 0 0 0 2px rgb(29,155,240); }
    :host([data-on-picture]) button { color: var(--c); }
    :host([data-on-picture]) button::before { background: rgba(255,255,255,.12); }
    /* Two units of 24, square ends: the weight of X's own icons, and its share arrow turned over. */
    svg { position: relative; display: block; width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 2; transition: transform .12s; }
    button:active svg { transform: scale(.88); }
    @media (prefers-reduced-motion: reduce) { button::before, svg { transition: none; } button:active svg { transform: none; } }`);

  function makeButton() {
    const host = document.createElement("div");
    host.setAttribute(HOST, "");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.adoptedStyleSheets = [sheet];
    shadow.innerHTML = '<button type="button" aria-label="保存图片或视频" title="保存图片或视频" aria-haspopup="menu"><svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M12 3v12M6.7 10.3l5.3 5.3 5.3-5.3M4 15v3.3A1.7 1.7 0 0 0 5.7 20h12.6a1.7 1.7 0 0 0 1.7-1.7V15"/></svg></button>';
    // X opens the post on a click anywhere in it, and on Enter.
    const mine = event => { if (event.type !== "keydown" || event.key === "Enter" || event.key === " ") event.stopPropagation(); };
    for (const type of ["auxclick", "dblclick", "keydown", "keyup"]) shadow.addEventListener(type, mine);
    shadow.addEventListener("click", event => { event.stopPropagation(); open(host); });
    buttons.add(host);
    return host;
  }

  /* ---------- reading the page ---------- */
  function quoteOf(el, scope) {
    const quote = el.closest(QUOTE);
    return quote && quote !== scope && scope.contains(quote) ? quote : null;
  }
  const statusOf = link => /^\/(\w{1,20})\/status\/(\d+)/.exec(new URL(link, location.href).pathname);
  const viewer = () => VIEWER_URL.exec(location.pathname);

  /** Whose row is it: {id, handle}. In a post, its own permalink; in the photo and video viewer, the address. */
  function identify(scope) {
    const none = { id: "", handle: "" }, as = m => (m ? { handle: m[1], id: m[2] } : none);
    if (!scope.matches(POST)) return as(viewer());
    const links = [...scope.querySelectorAll('a[href*="/status/"]')].filter(a => !quoteOf(a, scope) && !a.closest('[data-testid="tweetText"]'));
    const own = links.find(a => a.querySelector("time")) || links.find(a => /\/status\/\d+\/?$/.test(a.pathname)) || links[0];
    if (own) return as(statusOf(own.href));
    const href = scope.dataset.href || scope.closest("[data-href]")?.dataset.href;
    return as(href ? statusOf(href) : /^\/(\w{1,20})\/status\/(\d+)/.exec(location.pathname));
  }

  const inside = (scope, selector) => [...scope.querySelectorAll(selector)].filter(el => scope.matches(POST) || !el.closest(POST));
  /** The media the page shows in `scope`, in order: {el, url, quote}. */
  function shown(scope) {
    const found = new Map();
    for (const el of inside(scope, 'video,img[src*="//pbs.twimg.com/"]')) {
      const url = [el.poster, el.currentSrc, el.src].find(u => core.mediaKey(u)) || "";
      const player = el.localName === "video" || el.closest('[data-testid="videoPlayer"],[data-testid="videoComponent"]');
      if (!url && !player) continue;    // avatars, emoji, link cards
      const key = core.mediaKey(url) || el, before = found.get(key);
      if (!before) found.set(key, { el, url, player: !!player, quote: quoteOf(el, scope) });
      else if (el.localName === "video") Object.assign(before, { el, player: true });
    }
    // A player's picture may be there twice under two names (a cover of its own): one player, one medium.
    const list = [...found.values()], players = new Set();
    return list.filter(m => {
      const box = m.player && m.el.closest('[data-testid="videoPlayer"]');
      return !box || (!players.has(box) && players.add(box));
    });
  }
  function mediumFrom({ el, url, player }) {
    const type = core.mediaKey(url).split(":")[0], gif = core.gifUrl(url);
    const width = el.videoWidth || 0, height = el.videoHeight || 0, duration = Number.isFinite(el.duration) ? el.duration : 0;
    if (gif) return { type: "gif", poster: el.poster || url, variants: [{ url: gif, bitrate: 0, width, height }], width, height, duration };
    if (type === "video" || player) return { type: "video", poster: url, variants: [], width, height, duration };
    return { type: "photo", poster: url, variants: [], width: 0, height: 0, duration: 0 };
  }

  /** Everything to save for the row in `scope`: the post's own media, then those of the post it quotes. */
  function entriesFor(scope) {
    const who = identify(scope), record = store.post(who.id), entries = [], taken = new Set();
    const push = (media, post, index, quoted) => {
      const keys = [core.mediaKey(media.poster), core.mediaKey(media.variants[0]?.url)].filter(Boolean);
      if (keys.some(k => taken.has(k))) return;
      keys.forEach(k => taken.add(k));
      entries.push({ media, post, index, quoted });
    };
    const page = shown(scope);
    // The page knows the length of a video whose record came without one (it decides whether a GIF is offered).
    const timed = media => {
      if (media.type !== "video" || media.duration) return media;
      const el = page.find(p => p.el.duration > 0 && [media.poster, media.variants[0]?.url].some(u => core.mediaKey(u) === core.mediaKey(p.url)))?.el;
      return el && Number.isFinite(el.duration) ? { ...media, duration: el.duration } : media;
    };
    const post = record || { ...who, name: "", text: "" };
    record?.media.forEach((media, i) => push(timed(media), { ...post, handle: post.handle || who.handle }, i, false));
    const quoted = record?.quoted ? store.post(record.quoted) : null;
    // Without a record: whatever is on the page, looked up by its poster. A quoted post is recognised by its frame.
    let own = entries.length, other = 0;
    for (const item of page) {
      const known = store.find(item.url), isQuote = !!item.quote;
      if (known?.post.id) push(timed(known.media), known.post, known.index, isQuote);
      else if (known || !(isQuote ? quoted : record?.media.length)) push(known ? timed(known.media) : mediumFrom(item), isQuote ? quotedPost(item.quote) : post, isQuote ? other++ : own++, isQuote);
    }
    quoted?.media.forEach((media, i) => push(timed(media), quoted, i, true));
    return entries.sort((a, b) => a.quoted - b.quoted);
  }
  function quotedPost(frame) {
    const link = frame.dataset.href || frame.querySelector('a[href*="/status/"]')?.href, m = link && statusOf(link);
    const handle = m?.[1] || /@(\w{1,20})/.exec(frame.querySelector('[data-testid="User-Name"]')?.textContent || "")?.[1] || "";
    return { id: m?.[2] || "", handle, name: "", text: "" };
  }

  /** Which medium the viewer shows: its number in the address, or, without a record, the one in the middle. */
  function openIndex(scope, entries) {
    const at = viewer();
    if (!at || scope.matches(POST)) return -1;
    if (store.post(at[2])?.media.length) return Math.min(entries.length, Number(at[3])) - 1;
    const x = innerWidth / 2, middle = shown(scope).find(({ el }) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left <= x && r.right >= x; });
    return middle ? entries.findIndex(e => core.mediaKey(e.media.poster) === core.mediaKey(middle.url)) : -1;
  }

  /* ---------- the menu ---------- */
  function open(host) {
    const save = root.__BTR_SAVE__, scope = scopeOf(host);
    if (!save || !scope) return;
    const entries = entriesFor(scope);
    const show = ({ title, items }) => save.menu(host, items.map(({ jobs, entry, missing, ...item }) => {
      if (jobs) item.run = async () => { for (const job of jobs) try { await save.start(job); } catch (_error) { /* the next one may still work */ } };
      else if (entry) item.run = () => show(core.menuFor([entry]));
      else if (missing) item.run = () => {};
      return item;
    }), { title });
    show(core.menuFor(entries, openIndex(scope, entries)));
  }

  /* ---------- finding the rows ---------- */
  const scopeOf = el => el.closest(POST) || el.closest('[role="dialog"]') || document.body;

  /** The row a reply button is in and the item our button goes before: bookmark, else the last one. Those two
   *  stay where the hand expects them; the counters to their left give up a few pixels each. */
  function placeIn(reply) {
    let row = reply.parentElement;
    while (row && !row.querySelector(LIKE)) row = row.parentElement;
    if (!row || row.querySelectorAll(REPLY).length !== 1) return null;
    for (let up = row.parentElement, n = 0; up && n < 2 && !row.querySelector(BOOKMARK); up = up.parentElement, n++) {
      if (up.querySelector(BOOKMARK) && up.querySelectorAll(REPLY).length === 1) row = up;
    }
    let cell = row.querySelector(BOOKMARK) || row.querySelector(SHARE);
    while (cell && cell.parentElement !== row) cell = cell.parentElement;
    const last = row.lastElementChild;
    return { row, cell: cell || (last?.hasAttribute(HOST) ? last.previousElementSibling : last) };
  }

  /** The look of the row, from an icon that is neither hovered nor coloured by its state. */
  function lookOf(row) {
    const icons = [...row.querySelectorAll("svg")].filter(svg => svg.getBoundingClientRect().width > 0);
    const icon = icons.find(svg => svg.closest(REPLY) && !svg.closest("button:hover,button:focus")) || icons.at(-1);
    if (!icon) return null;
    const color = getComputedStyle(icon).color, [r, g, b] = (color.match(/[\d.]+/g) || []).map(Number);
    // Bookmark and share stand closest together: the same distance for ours, less where the row is short of room.
    const boxes = icons.slice(-2).map(svg => svg.getBoundingClientRect()), gap = boxes.length === 2 ? Math.abs(boxes[1].left - boxes[0].right) : 12;
    return { size: icon.getBoundingClientRect().width, color, white: Math.min(r, g, b) > 225, gap: Math.max(6, Math.min(row.clientWidth < 380 ? 8 : 16, gap)) };
  }
  function dress(host, look) {
    host.style.setProperty("--s", `${look.size}px`);
    host.style.setProperty("--c", look.color);
    if (!host.isConnected) host.style.setProperty("--g", `${look.gap}px`);    // measured before ours stood in between
    host.toggleAttribute("data-on-picture", look.white);
  }
  /** Items share a row equally, so in a narrow window a long counter would run into the next icon once ours takes
   *  its place. There, and only there, each item gets the width of its content first. When even that is more than the
   *  row has, ours goes until there is room: the numbers are X's, and the extension's icon saves the post as well. */
  function makeRoom(row) {
    const cells = [...row.children].filter(cell => !cell.hasAttribute(HOST)), host = row.querySelector(`[${HOST}]`);
    host?.removeAttribute("data-no-room");
    for (const cell of cells) if (cell.style.flexBasis) cell.style.flexBasis = "";
    if (row.clientWidth > 420 || !cells.some(cell => cell.scrollWidth > cell.clientWidth + 1)) return;
    const elastic = cells.filter(cell => getComputedStyle(cell).flexGrow !== "0");
    for (const cell of elastic) { cell.style.flexBasis = "auto"; cell.style.flexShrink = "0"; }
    const ends = [cells[0], cells.at(-1)].map(cell => cell.getBoundingClientRect());
    const full = Math.max(...ends.map(r => r.right)) - Math.min(...ends.map(r => r.left)) > row.clientWidth + 1;
    for (const cell of elastic) { cell.style.flexShrink = ""; if (full) cell.style.flexBasis = ""; }
    if (full) host?.setAttribute("data-no-room", "");
  }

  /** React owns this row by now (see save-x-hook.js). Without an answer for 8 s, go ahead. */
  function ready(reply) {
    if (!reply.dispatchEvent(new CustomEvent("__btr_x_ready", { bubbles: true, cancelable: true }))) return true;
    const since = firstSeen.get(reply) || performance.now();
    firstSeen.set(reply, since);
    return performance.now() - since > 8000;
  }

  function scan(roots) {
    const replies = new Set(), jobs = [], rows = [];
    let again = false;
    for (const node of roots) {
      if (!node.isConnected) continue;
      if (node.matches?.(REPLY)) replies.add(node);
      for (const reply of node.querySelectorAll(REPLY)) replies.add(reply);
    }
    // Read everything first, then write: one layout for the whole batch.
    for (const reply of replies) {
      const place = placeIn(reply), scope = scopeOf(reply);
      if (!place) continue;
      const mine = [...place.row.querySelectorAll(`[${HOST}]`)], live = mine.filter(host => buttons.has(host)), record = store.post(identify(scope).id);
      const wanted = !!(record?.media.length || (record?.quoted && store.post(record.quoted)?.media.length) || shown(scope).length || (viewer() && !scope.matches(POST)));
      const dead = mine.filter(host => !wanted || host !== live[0]);
      if (dead.length) jobs.push(() => dead.forEach(host => host.remove()));
      if (!wanted || live.length) continue;
      if (!ready(reply)) { again = true; continue; }
      const look = lookOf(place.row);
      if (look) jobs.push(() => { const host = makeButton(); dress(host, look); place.row.insertBefore(host, place.cell); rows.push(place.row); });
    }
    for (const run of jobs) run();
    rows.forEach(makeRoom);
    if (again) setTimeout(() => mark(document), 250);
  }

  // One observer; whatever happens within a frame is looked at once, before that frame is painted.
  const dirty = new Set();
  let frame = 0;
  function mark(node) {
    dirty.add(node);
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; const roots = dirty.has(document) ? [document] : [...dirty]; dirty.clear(); scan(roots); });
  }
  new MutationObserver(records => {
    for (const { target, addedNodes } of records) {
      if (!addedNodes.length || target.nodeType !== 1) continue;
      const scope = target.closest(POST) || target.closest('[role="dialog"]');
      if (scope) mark(scope); else for (const node of addedNodes) if (node.nodeType === 1 && node.firstElementChild) mark(node);
    }
  }).observe(document, { childList: true, subtree: true });

  // X switches its theme in place: the icons are repainted, nothing is added. A resized window changes the room.
  let repaint = 0;
  function redress() {
    clearTimeout(repaint);
    repaint = setTimeout(() => {
      const looks = [...document.querySelectorAll(`[${HOST}]`)].filter(host => buttons.has(host)).map(host => [host, lookOf(host.parentElement)]);
      for (const [host, look] of looks) if (look) dress(host, look);
      for (const [host] of looks) makeRoom(host.parentElement);
    }, 150);
  }
  const theme = new MutationObserver(redress), watchTheme = () => { for (const el of [document.documentElement, document.body]) if (el) theme.observe(el, { attributes: true, attributeFilter: ["style", "class", "data-theme"] }); };
  if (document.body) watchTheme(); else document.addEventListener("DOMContentLoaded", watchTheme, { once: true });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redress);
  addEventListener("resize", redress, { passive: true });

  document.addEventListener("__btr_x_media", event => {
    try { store.add(core.admit(JSON.parse(String(event.detail)))); } catch (_error) { return; }
    mark(document);    // posts already on screen may have media the page has not drawn yet
  });
  // Whichever of the two scripts comes second gets the other's attention.
  const hello = () => document.dispatchEvent(new CustomEvent("__btr_x_hello"));
  document.addEventListener("__btr_x_hook", hello);
  hello();
  mark(document);
})(globalThis);
