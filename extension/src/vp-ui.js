/* 通用播放器 — the overlay on other sites' videos (injected on demand by vp-boot.js → vp-background.js).
 *
 * Each watchable <video> gets a host element placed right after it in the same parent, sized to the video's box, with
 * a closed shadow root inside: the site's CSS cannot reach in and ours cannot leak out. Two modes per site:
 *   full — our bar and gestures (Alook-style: drag to seek, long-press for 3×, left/right vertical drag for
 *          brightness/volume, wheel volume, keys); the site's own overlay UI over the video is hidden while we own it.
 *   lite — the site keeps its controls; a small 节流阀 pill on hover opens our tools, keys work while hovering.
 * The default is full for the browser's own controls (or none at all) and lite where the site draws its own.
 * Heavy parts load on first use: 超分 (vp-sr.js), 字幕 (vp-asr.js), 多画面 (vp-multi.js), 取帧 (vp-strip.js). */
(function () {
  'use strict';
  if (globalThis.__BTR_VP__) return;
  const core = globalThis.__BTR_VP_CORE__, CSS = globalThis.__BTR_VP_STYLE__;
  if (!core || !CSS) return;
  const ORIGIN = location.origin;
  const ctls = new Map();
  let site = core.siteSettings({}, ORIGIN);
  let keyTarget = null;
  // 通用视频加速 reports its read-ahead per page (MAIN world). A CustomEvent's object detail does not cross into this
  // world, so both a JSON-string detail and a window message are accepted.
  let accel = null;
  function takeAccel(d) {
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) { return; } }
    if (!d || typeof d !== 'object') return;
    accel = {aheadSec: +d.aheadSec || 0, cacheBytes: +d.cacheBytes || 0, connections: +d.connections || 0, at: Date.now()};
  }
  window.addEventListener('btr-universal-stats', e => takeAccel(e.detail));
  window.addEventListener('message', e => { if (e.source === window && e.data?.type === 'btr-universal-stats') takeAccel(e.data); });

  /* ---------- shared ---------- */
  const parts = new Map();
  function load(part) {
    if (!parts.has(part)) {
      const p = chrome.runtime.sendMessage({type: 'vp-load', part}).then(r => { if (!r?.ok) throw new Error(r?.error || '加载失败'); });
      parts.set(part, p);
      p.catch(() => parts.delete(part));
    }
    return parts.get(part);
  }
  async function readSite() {
    try { const {vpSites} = await chrome.storage.local.get('vpSites'); site = core.siteSettings(vpSites, ORIGIN); } catch (_) { /* defaults */ }
  }
  function saveSite(patch) {
    site = {...site, ...patch};
    chrome.storage.local.get('vpSites').then(({vpSites}) => {
      const all = vpSites && typeof vpSites === 'object' ? vpSites : {};
      all[ORIGIN] = {...site, at: Date.now()};
      const keys = Object.keys(all);
      if (keys.length > 200) keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)).slice(0, keys.length - 200).forEach(k => delete all[k]);
      return chrome.storage.local.set({vpSites: all});
    }).catch(() => {});
  }
  const svg = (d, fill) => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="${fill ? 'currentColor' : 'none'}" stroke="${fill ? 'none' : 'currentColor'}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const ICON = {
    play: svg('M7 5.6v12.8a1 1 0 0 0 1.5.86l10.8-6.4a1 1 0 0 0 0-1.72L8.5 4.74A1 1 0 0 0 7 5.6Z', true),
    pause: svg('M7 5h3.2v14H7zM13.8 5H17v14h-3.2z', true),
    vol: svg('M4 9.5h3.2L12 5.6v12.8l-4.8-3.9H4zM15.5 9.2a4 4 0 0 1 0 5.6M18.3 6.6a7.6 7.6 0 0 1 0 10.8'),
    mute: svg('M4 9.5h3.2L12 5.6v12.8l-4.8-3.9H4zM16 9.5l5 5M21 9.5l-5 5'),
    pip: svg('M3.5 5.5h17v13h-17zM12.5 12h6v4.5h-6z'),
    fs: svg('M4 9V4.5h4.5M20 9V4.5h-4.5M4 15v4.5h4.5M20 15v4.5h-4.5'),
    unfs: svg('M8.5 4.5V9H4M15.5 4.5V9H20M8.5 19.5V15H4M15.5 19.5V15H20'),
    more: svg('M6 12h.01M12 12h.01M18 12h.01'),
    shot: svg('M4 8.5h3l1.8-2.8h6.4L17 8.5h3v10H4zM12 16a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6Z'),
    fwd: svg('M4 6l7 6-7 6zM13 6l7 6-7 6z', true)
  };
  ICON.more = ICON.more.replace('stroke-width="1.7"', 'stroke-width="3"');

  /* ---------- keyboard: one listener for every controller ---------- */
  const SITE_PLAYERS = /(^|\.)(youtube\.com|youtube-nocookie\.com|vimeo\.com|ted\.com|dailymotion\.com|twitch\.tv|netflix\.com)$/i;
  const LITE_KEYS = new Set(['[', ']', '{', '}', '\\']);
  const editable = el => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.getAttribute?.('role') === 'textbox');
  function onKey(e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (editable(e.composedPath()[0]) || editable(document.activeElement)) return;
    const c = [...ctls.values()].find(x => x.wantsKeys()) || null;
    if (!c) return;
    if (c.key(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }

  /* ---------- discovery ---------- */
  const discovery = globalThis.__BTR_VP_DISCOVERY__;
  let timer = 0, frame = 0, running = false;
  const near = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) consider(e.target);
  });
  function drop(v) {
    const c = ctls.get(v);
    if (!c) return;
    ctls.delete(v);
    c.destroy();
  }
  function consider(v) {
    if (!running || !(v instanceof HTMLVideoElement) || ctls.has(v) || !v.isConnected || v.closest('btr-vp')) return;
    const r = v.getBoundingClientRect();
    if (r.width < 200 || r.height < 112) { near.observe(v); return; }
    if (ctls.size >= 8) {
      // A long feed must still give the ninth visible player a turn.
      near.observe(v);
      if (v.paused && (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth)) return;
      const victim = [...ctls.keys()].find(old => {
        if (!old.paused || old === document.pictureInPictureElement) return false;
        const b = old.getBoundingClientRect();
        return !old.isConnected || !b.width || b.bottom <= 0 || b.top >= innerHeight || b.right <= 0 || b.left >= innerWidth;
      });
      if (!victim) return;
      drop(victim);
      if (victim.isConnected) near.observe(victim);
    }
    near.unobserve(v);
    ctls.set(v, controller(v));
    schedule();
  }
  // Two videos in one frame (TED runs its ad in a second <video> over the talk): one overlay, on the one that plays;
  // on a tie the later one, which is the film rather than the ad or poster preview.
  function covered(v) {
    if (ctls.size < 2) return false;
    const r = v.getBoundingClientRect();
    if (!r.width) return false;
    const score = x => (x.paused ? 0 : 4) + (x.readyState >= 2 ? 2 : 0), mine = score(v);
    for (const o of ctls.keys()) {
      if (o === v || !o.isConnected) continue;
      const q = o.getBoundingClientRect();
      const ix = Math.min(r.right, q.right) - Math.max(r.left, q.left), iy = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top);
      if (ix <= 0 || iy <= 0 || ix * iy < 0.8 * Math.min(r.width * r.height, q.width * q.height)) continue;
      const s = score(o);
      if (s > mine || s === mine && v.compareDocumentPosition(o) & Node.DOCUMENT_POSITION_FOLLOWING) return true;
    }
    return false;
  }
  function prune() {
    for (const v of ctls.keys()) if (!v.isConnected) drop(v);
    if (!ctls.size) { clearTimeout(timer); timer = 0; }
  }
  function sweep() {
    frame = 0;
    prune();
    if (!document.hidden) for (const c of ctls.values()) c.place();
    schedule();
  }
  function schedule() {
    if (!timer && !document.hidden && ctls.size) timer = setTimeout(() => { timer = 0; sweep(); }, 1500);
  }
  function onMedia(video, type) {
    consider(video);
    if (type && ctls.size > 1 && !frame && !document.hidden) frame = requestAnimationFrame(sweep);
  }
  const fallback = e => onMedia(e.target, e.type);
  const mediaEvents = ['loadedmetadata', 'play', 'playing', 'pause', 'resize'];
  function visibility() {
    clearTimeout(timer); timer = 0;
    if (!document.hidden) sweep();
  }
  function siteChanged(ch, area) { if (area === 'local' && ch.vpSites) site = core.siteSettings(ch.vpSites.newValue, ORIGIN); }
  async function start(first) {
    if (running) return;
    await readSite();
    running = true;
    if (discovery) discovery.listen(onMedia, prune);
    else for (const e of mediaEvents) document.addEventListener(e, fallback, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('keydown', onKey, true);
    chrome.storage.onChanged.addListener(siteChanged);
    consider(first);
    for (const v of document.querySelectorAll('video')) consider(v);
  }

  /* ---------- one controller per video ---------- */
  function controller(video) {
    const host = document.createElement('btr-vp');
    // Closed, so the site cannot reach in; a test fixture marks <html data-btr-vp-test> to read it from the page.
    const shadow = host.attachShadow({mode: document.documentElement.hasAttribute('data-btr-vp-test') ? 'open' : 'closed'});
    shadow.innerHTML = `<style>${CSS}</style>
<div class="root">
  <div class="layer sr"></div>
  <div class="layer"><div class="cues"></div></div>
  <div class="hold">${ICON.fwd}<span></span></div>
  <div class="hud"><b></b><span></span><div class="meter" hidden><i></i></div></div>
  <div class="chrome">
    <div class="top"><button class="pill" data-act="lite" title="把控制交还给网站自己的播放器">用网站的控件</button></div>
    <div class="bar">
      <div class="prog" role="slider" tabindex="0" aria-label="进度" aria-valuemin="0">
        <div class="track"><div class="bufs"></div><div class="loop" hidden></div><div class="played"></div></div>
        <div class="mark" data-ab="a" hidden></div><div class="mark" data-ab="b" hidden></div><div class="knob"></div><div class="tip"><canvas width="320" height="180" hidden></canvas><b>00:00</b></div>
      </div>
      <div class="row">
        <button class="btn" data-act="play" aria-label="播放">${ICON.play}</button>
        <div class="vol"><button class="btn" data-act="mute" aria-label="静音">${ICON.vol}</button><input type="range" min="0" max="1" step="0.01" aria-label="音量"></div>
        <span class="time"><span class="cur">00:00</span><span class="of"> / <span class="dur">00:00</span></span></span>
        <span class="grow"></span>
        <button class="btn" data-menu="speed" aria-haspopup="menu" aria-label="倍速"><span class="lbl">1×</span></button>
        <button class="btn mid-only" data-menu="sub" aria-haspopup="menu"><span class="lbl">字幕</span></button>
        <button class="btn mid-only" data-menu="sr" aria-haspopup="menu"><span class="lbl">超分</span></button>
        <button class="btn wide-only" data-act="multi"><span class="lbl">多画面</span></button>
        <button class="btn wide-only" data-act="strip"><span class="lbl">取帧</span></button>
        <button class="btn wide-only" data-act="shot" aria-label="截图">${ICON.shot}</button>
        <button class="btn" data-menu="more" aria-haspopup="menu" aria-label="更多">${ICON.more}</button>
        <button class="btn" data-act="pip" aria-label="画中画">${ICON.pip}</button>
        <button class="btn" data-act="fs" aria-label="全屏">${ICON.fs}</button>
      </div>
    </div>
  </div>
  <div class="menu" role="menu"></div>
  <div class="toast" role="status" aria-live="polite"></div>
  <div class="back"><button class="pill" data-menu="lite" aria-haspopup="menu">节流阀</button></div>
</div>`;
    const $ = s => shadow.querySelector(s);
    const root = $('.root'), menuEl = $('.menu'), prog = $('.prog'), played = $('.played'), knob = $('.knob'), tip = $('.tip b'), barEl = $('.bar'),
      cur = $('.cur'), dur = $('.dur'), hud = $('.hud'), hold = $('.hold'), toastEl = $('.toast'), volInput = $('.vol input'), srLayer = $('.sr'), cuesEl = $('.cues');
    const attr = (el, k, on) => { if (on) el.setAttribute(k, typeof on === 'string' ? on : ''); else el.removeAttribute(k); };
    const cleanups = [];
    let destroyed = false, srVersion = 0;
    const on = (t, ev, fn, opt) => { t.addEventListener(ev, fn, opt); cleanups.push(() => t.removeEventListener(ev, fn, opt)); };

    let mode = 'full';              // full | lite
    // `chosen`: the viewer picked this speed, here or on an earlier visit. Otherwise the speed is the page's affair and
    // ours only follows it. `yielded`: the page has insisted on its own for this video.
    let desired = site.speed, chosen = site.speed !== 1, yielded = false, echoAt = 0, fights = 0, fightStart = 0, lastInput = 0;
    let holding = false, bright = 1, abA = null, abB = null;
    let hovering = false, hoverAt = 0, overBar = false, menuName = '', dragging = false;
    let fsOurs = false, fsSaved = null, sr = null, srState = null, hidden = [];
    let hideTimer = 0, toastTimer = 0, hudTimer = 0, rafId = 0, pageInput = 0, focusAt = 0;
    const hadControls = video.hasAttribute('controls');
    const sub = {}; // filled by vp-asr.js

    /* ----- placement: same parent as the video, pinned to its box ----- */
    // Full: right after the video. Lite: last in the player box, so the site's own layers (Vimeo, TED) stay under our
    // pill and menu; the rest of the host lets every pointer through.
    let anchor = null;
    function liteBox() {
      if (!anchor || !anchor.isConnected || !anchor.contains(video)) anchor = playerBox() || video.parentElement;
      return anchor;
    }
    function placed() {
      if (mode === 'lite') {
        // Two videos in one player box (an ad over the talk): our hosts stand together at its end, in any order.
        const b = liteBox(); let after = host.nextElementSibling;
        while (after?.localName === 'btr-vp') after = after.nextElementSibling;
        return b ? host.parentNode === b && !after && b.contains(video) : host.previousSibling === video;
      }
      return host.parentNode === video.parentNode && host.previousSibling === video;
    }
    function insert() {
      const b = mode === 'lite' ? liteBox() : null;
      if (b) b.append(host); else video.after(host);
      last = ''; // it has no size again until place() has measured
      host.style.cssText = 'position:absolute!important;display:block!important;margin:0!important;padding:0!important;border:0!important;z-index:2147483000!important;left:0;top:0;width:0;height:0;pointer-events:none!important;transform:none!important;';
    }
    let last = '';
    function place() {
      if (destroyed || fsOurs || !video.isConnected) return;
      if (!placed()) {
        // The video was moved (多画面's move mode, or the site re-rendered): stay out of the way until it is back.
        if (video.parentNode && !globalThis.__BTR_VP_MULTI__?.isOpen?.()) insert(); else { host.style.setProperty('display', 'none', 'important'); return; }
      }
      // The site's own fullscreen: stay when it took our host along (its player box), step aside when only the bare
      // video went fullscreen.
      const fe = document.fullscreenElement, siteFs = fe && !fe.contains(host) && (fe === video || fe.contains(video));
      if (siteFs || video.offsetParent === null && getComputedStyle(video).position !== 'fixed' || covered(video)) {
        if (menuName) closeMenu();
        host.style.setProperty('display', 'none', 'important'); last = ''; return;
      }
      host.style.setProperty('display', 'block', 'important');
      const fixed = getComputedStyle(video).position === 'fixed';
      host.style.setProperty('position', fixed ? 'fixed' : 'absolute', 'important');
      const vr = video.getBoundingClientRect();
      let hr = host.getBoundingClientRect();
      const key = `${vr.left},${vr.top},${vr.width},${vr.height},${hr.left},${hr.top}`;
      if (key === last) return;
      host.style.width = vr.width + 'px'; host.style.height = vr.height + 'px';
      hr = host.getBoundingClientRect();
      host.style.left = (parseFloat(host.style.left) || 0) + vr.left - hr.left + 'px';
      host.style.top = (parseFloat(host.style.top) || 0) + vr.top - hr.top + 'px';
      hr = host.getBoundingClientRect();
      last = `${vr.left},${vr.top},${vr.width},${vr.height},${hr.left},${hr.top}`;
      sizeClasses(vr.width);
      sr?.layout();
    }

    // Small players keep play, time, speed, ⋯ and fullscreen in the bar; the rest moves into ⋯ (renderMenu reads data-narrow).
    function sizeClasses(w) {
      attr(root, 'data-small', w <= 480);
      attr(root, 'data-narrow', w < 600);
      attr(root, 'data-tiny', w < 360);
      for (const el of shadow.querySelectorAll('.wide-only')) el.hidden = w < 720;
      $('[data-act=pip]').hidden = !document.pictureInPictureEnabled || video.disablePictureInPicture || w < 360;
      lift();
    }
    // Menus, toasts, the strip sheet and lifted subtitles sit a fixed gap above the bar's real top (CSS --lift).
    function lift() {
      const h = root.clientHeight, top = barEl.offsetTop;
      if (h > 0 && top > 0) root.style.setProperty('--lift', `${Math.round(h - top)}px`);
    }

    /* ----- site UI over the video (full mode hides it, lite gives it back) ----- */
    // The player box: the highest ancestor (up to 4) that is still about the video's size; null when even the parent
    // is a whole page section.
    function playerBox() {
      const vr = video.getBoundingClientRect();
      let box = null;
      for (let i = 0, p = video.parentElement; i < 4 && p && p !== document.body && p !== document.documentElement; i++, p = p.parentElement) {
        const r = p.getBoundingClientRect();
        if (Math.abs(r.width - vr.width) > 24 || Math.abs(r.height - vr.height) > 80) break;
        box = p;
      }
      return box;
    }
    function siteOverlays() {
      const vr = video.getBoundingClientRect(), out = [];
      if (vr.width < 2) return out;
      const box = playerBox() || video.parentElement;
      if (!box) return out;
      for (const el of [...box.querySelectorAll('*')].slice(0, 600)) {
        if (el === video || el === host || el.contains(video) || out.some(o => o.contains(el))) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) continue;
        const ix = Math.min(r.right, vr.right) - Math.max(r.left, vr.left), iy = Math.min(r.bottom, vr.bottom) - Math.max(r.top, vr.top);
        if (ix > 4 && iy > 4) out.push(el);
      }
      return out;
    }
    // Lite where the site draws its own player: big players whose controls matter (chapters, quality, ads, their own
    // shortcuts), any player box holding buttons or sliders, or anything drawn over the video.
    function hasSiteUi() {
      if (hadControls) return false;
      if (SITE_PLAYERS.test(location.hostname)) return true;
      const box = playerBox();
      if (box) for (const el of box.querySelectorAll('button,[role=button],[role=slider],input[type=range]')) if (el !== host && !host.contains(el)) return true;
      const r = video.getBoundingClientRect();
      const probe = (x, y) => { const el = document.elementFromPoint(x, y); return el && el !== video && el !== host && !el.contains(video); };
      return probe(r.left + r.width / 2, r.bottom - 18) || probe(r.left + r.width / 2, r.top + r.height / 2);
    }
    function setMode(m, save) {
      mode = m;
      attr(root, 'data-native', m === 'lite');
      if (host.isConnected && !placed() && video.parentNode) { insert(); last = ''; place(); }
      if (m === 'full') {
        if (video.hasAttribute('controls')) video.removeAttribute('controls');
        hidden = siteOverlays().map(el => [el, el.style.getPropertyValue('visibility'), el.style.getPropertyPriority('visibility')]);
        for (const [el] of hidden) el.style.setProperty('visibility', 'hidden', 'important');
      } else {
        restoreSite();
        hideChrome(true);
      }
      if (save) saveSite({mode: m});
      closeMenu();
    }
    function restoreSite() {
      for (const [el, v, p] of hidden) { if (v) el.style.setProperty('visibility', v, p); else el.style.removeProperty('visibility'); }
      hidden = [];
      if (hadControls && !video.hasAttribute('controls')) video.setAttribute('controls', '');
    }

    /* ----- chrome visibility ----- */
    function showChrome() {
      if (mode !== 'full') return;
      attr(root, 'data-chrome', true);
      attr(root, 'data-hide-cursor', false);
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => hideChrome(), video.paused ? 4000 : 2400);
      tickOnce();
      if (!rafId && !video.paused) rafId = requestAnimationFrame(tick);
    }
    function hideChrome(force) {
      clearTimeout(hideTimer);
      if (!force && (menuName || dragging || overBar || (video.paused && hovering) || (performance.now() - focusAt < 6000 && shadow.activeElement?.closest?.('.bar,.top') && shadow.activeElement.matches(':focus-visible')))) { hideTimer = setTimeout(() => hideChrome(), 2400); return; }
      attr(root, 'data-chrome', false);
      if (fsOurs && !force) attr(root, 'data-hide-cursor', true);
    }
    const poke = () => { lastInput = performance.now(); showChrome(); };

    /* ----- time, progress ----- */
    function tickOnce() {
      const d = video.duration, t = video.currentTime;
      const p = d > 0 && Number.isFinite(d) ? Math.min(1, t / d) : 0;
      if (!dragging) {
        played.style.transform = `scaleX(${p})`;
        knob.style.translate = `${p * prog.clientWidth}px 0`;
        cur.textContent = core.formatTime(t, d >= 3600);
      }
      dur.textContent = Number.isFinite(d) ? core.formatTime(d) : d === Infinity ? '直播' : '--:--';
      prog.setAttribute('aria-valuemax', String(Math.round(d || 0)));
      prog.setAttribute('aria-valuenow', String(Math.round(t)));
    }
    function tick() {
      rafId = 0;
      tickOnce();
      if (!video.paused && root.hasAttribute('data-chrome')) rafId = requestAnimationFrame(tick);
    }
    function buffered() {
      const d = video.duration, box = $('.bufs');
      if (!(d > 0) || !Number.isFinite(d)) { box.textContent = ''; return; }
      const b = video.buffered, html = [];
      for (let i = 0; i < b.length; i++) html.push(`<div class="buf" style="left:${b.start(i) / d * 100}%;width:${(b.end(i) - b.start(i)) / d * 100}%"></div>`);
      box.innerHTML = html.join('');
    }
    function syncButtons() {
      $('[data-act=play]').innerHTML = video.paused ? ICON.play : ICON.pause;
      $('[data-act=play]').setAttribute('aria-label', video.paused ? '播放' : '暂停');
      $('[data-act=mute]').innerHTML = video.muted || video.volume === 0 ? ICON.mute : ICON.vol;
      volInput.value = String(video.muted ? 0 : video.volume);
      $('[data-menu=speed] .lbl').textContent = core.speedLabel(desired);
      $('[data-act=fs]').innerHTML = fsOurs ? ICON.unfs : ICON.fs;
      attr($('[data-menu=sr]'), 'aria-pressed', sr ? 'true' : 'false');
      attr($('[data-menu=sub]'), 'aria-pressed', sub.active ? 'true' : 'false');
      $('[data-act=pip]').hidden = !document.pictureInPictureEnabled || video.disablePictureInPicture || root.hasAttribute('data-tiny');
    }
    function abMarks() {
      const d = video.duration, ok = d > 0 && Number.isFinite(d);
      for (const [k, t] of [['a', abA], ['b', abB]]) {
        const m = $(`.mark[data-ab=${k}]`);
        m.hidden = !(ok && t != null);
        if (!m.hidden) m.style.left = `${t / d * 100}%`;
      }
      const loop = $('.loop');
      loop.hidden = !(ok && abA != null && abB != null);
      if (!loop.hidden) { loop.style.left = `${abA / d * 100}%`; loop.style.width = `${(abB - abA) / d * 100}%`; }
    }

    /* ----- HUD and toast ----- */
    function showHud(main, subText, meter) {
      hud.querySelector('b').textContent = main;
      hud.querySelector('span').textContent = subText || '';
      const m = hud.querySelector('.meter');
      m.hidden = meter == null;
      if (meter != null) m.firstElementChild.style.transform = `scaleX(${Math.max(0, Math.min(1, meter))})`;
      attr(hud, 'data-on', true);
      clearTimeout(hudTimer);
      hudTimer = setTimeout(() => attr(hud, 'data-on', false), 900);
    }
    const keepHud = () => clearTimeout(hudTimer);
    const dropHud = () => { clearTimeout(hudTimer); hudTimer = setTimeout(() => attr(hud, 'data-on', false), 500); };
    function toast(text, ms = 2800) {
      toastEl.textContent = text;
      attr(toastEl, 'data-on', true);
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => attr(toastEl, 'data-on', false), ms);
    }

    /* ----- playback actions ----- */
    const play = () => { const p = video.paused ? video.play() : (video.pause(), null); p?.catch?.(() => toast('浏览器拦下了播放，先点一下视频。')); };
    function seekTo(t, show = true) {
      const d = video.duration;
      if (!Number.isFinite(d)) return;
      const to = Math.max(0, Math.min(d - 0.05, t));
      const delta = to - video.currentTime;
      video.currentTime = to;
      if (show) showHud(core.formatTime(to, d >= 3600), core.formatDelta(delta));
      tickOnce();
    }
    function applyRate() {
      if (holding) return;
      if (!chosen) desired = core.clampSpeed(video.playbackRate);
      else if (!yielded && Math.abs(video.playbackRate - desired) > 0.009) { echoAt = performance.now(); try { video.playbackRate = desired; } catch (_) { /* out of range for this media */ } }
      try { video.preservesPitch = true; } catch (_) {}
    }
    function setRate(r, save = true) {
      desired = core.clampSpeed(r); chosen = true; yielded = false; fights = 0;
      applyRate();
      if (save) saveSite({speed: desired});
      syncButtons();
      showHud(core.speedLabel(desired), '倍速');
      if (menuName === 'speed') renderMenu();
    }
    function onRate() {
      if (holding) return;
      const now = performance.now(), r = video.playbackRate;
      if (Math.abs(r - desired) < 0.011) return;
      if (now - echoAt < 400 && now - lastInput > 1000) return;
      const follow = () => { desired = core.clampSpeed(r); syncButtons(); if (menuName === 'speed') renderMenu(); };
      if (!chosen || yielded || now - lastInput < 1000 || now - pageInput < 1200) { follow(); return; } // the viewer used the site's own speed control
      // The site put its own rate back: answer four times, then let it be until the viewer picks a speed or the video changes.
      if (now - fightStart > 30000) { fightStart = now; fights = 0; }
      if (++fights <= 4) applyRate(); else { yielded = true; follow(); }
    }
    function setVolume(v, show = true) {
      v = Math.max(0, Math.min(1, v));
      video.volume = v;
      if (v > 0 && video.muted) video.muted = false;
      if (show) showHud(`${Math.round(v * 100)}`, '音量', v);
      syncButtons();
    }
    function setBright(b) {
      bright = Math.max(0.4, Math.min(1.6, b));
      const f = bright === 1 ? '' : `brightness(${bright})`;
      const rest = (video.style.getPropertyValue('filter') || '').replace(/brightness\([^)]*\)\s*/g, '').trim();
      const next = [f, rest].filter(Boolean).join(' ');
      if (next) video.style.setProperty('filter', next, video.style.getPropertyPriority('filter')); else video.style.removeProperty('filter');
      // Brightness reaches the 超分 picture only, never the compare line and its labels.
      srLayer.style.setProperty('--vp-bright', f || 'none');
      showHud(`${Math.round(bright * 100)}`, '亮度', (bright - 0.4) / 1.2);
    }
    function startHold() {
      holding = true;
      echoAt = performance.now();
      try { video.playbackRate = site.holdSpeed; } catch (_) {}
      if (video.paused) video.play().catch(() => {});
      hold.querySelector('span').textContent = `${site.holdSpeed}× 快进中`;
      attr(hold, 'data-on', true);
    }
    function endHold() {
      if (!holding) return;
      holding = false;
      attr(hold, 'data-on', false);
      applyRate();
    }
    async function toggleFs() {
      if (document.fullscreenElement) { await document.exitFullscreen().catch(() => {}); return; }
      const target = host.parentElement;
      if (!target) return;
      fsSaved = {video: video.getAttribute('style'), host: host.getAttribute('style')};
      try {
        await target.requestFullscreen({navigationUI: 'hide'});
      } catch (_) { fsSaved = null; toast('这个网页不允许全屏。'); }
    }
    function onFsChange() {
      const fe = document.fullscreenElement;
      if (fe && fe === host.parentElement && fsSaved) {
        fsOurs = true;
        video.style.cssText += ';position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;object-fit:contain!important;background:#000!important;z-index:2147482999!important;transform:none!important;';
        host.style.cssText += ';position:fixed!important;inset:0!important;left:0!important;top:0!important;width:100vw!important;height:100vh!important;display:block!important;';
        sizeClasses(innerWidth);
      } else if (fsOurs && fe !== host.parentElement) {
        fsOurs = false;
        if (fsSaved.video == null) video.removeAttribute('style'); else video.setAttribute('style', fsSaved.video);
        if (bright !== 1) setBright(bright);
        host.setAttribute('style', fsSaved.host || '');
        fsSaved = null;
        last = '';
        attr(root, 'data-hide-cursor', false);
      }
      place();
      syncButtons();
      setTimeout(() => sr?.layout(), 60);
    }
    async function pip() {
      try {
        if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } catch (e) { toast(`画中画打不开：${e?.message || e}`); }
    }
    async function screenshot() {
      const w = video.videoWidth, h = video.videoHeight;
      if (!w || !h) { toast('视频还没有画面。'); return; }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(video, 0, 0, w, h);
      let blob;
      try { blob = await new Promise((res, rej) => { try { c.toBlob(b => (b ? res(b) : rej(new Error('empty'))), 'image/png'); } catch (e) { rej(e); } }); }
      catch (_) { toast('这个视频来自其他网站，浏览器不允许读取画面，截不了图。可以用系统截图（⌘⇧4 或 Win+Shift+S）。', 4200); return; }
      const name = `${(document.title || 'video').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60)} ${core.formatTime(video.currentTime, true).replace(/:/g, '-')}.png`;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      let copied = false;
      try { await navigator.clipboard.write([new ClipboardItem({'image/png': blob})]); copied = true; } catch (_) { /* needs focus; the file is enough */ }
      toast(copied ? '截图已保存，也复制到了剪贴板。' : '截图已保存。');
      host.dataset.lastShot = name;
    }
    function abLoop() {
      if (abA == null) { abA = video.currentTime; toast(`A 点：${core.formatTime(abA)}。再点一次设 B 点。`); }
      else if (abB == null) {
        const t = video.currentTime;
        if (t <= abA + 0.5) { toast('B 点要在 A 点之后。'); return; }
        abB = t; toast(`A-B 循环：${core.formatTime(abA)} → ${core.formatTime(abB)}`);
      } else { abA = abB = null; toast('已取消 A-B 循环。'); }
      abMarks();
    }
    function checkLoop() { if (abA != null && abB != null && video.currentTime >= abB) video.currentTime = abA; }
    async function multiView() {
      const vids = (globalThis.__BTR_VP_DEEP__?.() || [...document.querySelectorAll('video')]).filter(v => v.isConnected && v.readyState > 0 && v.getBoundingClientRect().width >= 120);
      if (vids.length < 2) { openMenu('multi1'); return; }
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      try {
        await load('multi');
        if (destroyed) return;
        globalThis.__BTR_VP_MULTI__.open({videos: vids, focus: video, layout: 'auto', onClose: () => { for (const c of ctls.values()) c.place(); }});
      } catch (e) { toast(`多画面没能打开：${e.message}`); }
    }
    async function queueForPage() {
      const src = video.currentSrc || video.src;
      if (!/^https?:\/\//.test(src)) { toast('这个视频是网站分段推流的，多画面页打不开它。可以用这个页面里的多画面。', 4200); return; }
      const {vpMultiQueue} = await chrome.storage.local.get('vpMultiQueue');
      const q = (Array.isArray(vpMultiQueue) ? vpMultiQueue : []).filter(x => x.src !== src).slice(-11);
      q.push({src, title: document.title.slice(0, 120), time: Math.floor(video.currentTime)});
      await chrome.storage.local.set({vpMultiQueue: q});
      chrome.runtime.sendMessage({type: 'vp-open-multiview'}).catch(() => {});
      closeMenu();
    }
    async function strip() {
      try { await load('strip'); if (destroyed) return; closeMenu(); globalThis.__BTR_VP_STRIP__.open(ctx); }
      catch (e) { toast(`取帧没能打开：${e.message}`); }
    }

    /* ----- 超分 ----- */
    async function setSr(m, level = site.srLevel) {
      const version = ++srVersion;
      if (!m) {
        sr?.destroy(); sr = null; srState = null;
        saveSite({sr: ''}); syncButtons(); renderMenu();
        return;
      }
      try { await load('sr'); } catch (e) { toast(`超分没能加载：${e.message}`); return; }
      if (destroyed || version !== srVersion) return;
      const SR = globalThis.__BTR_VP_SR__;
      if (!SR?.supported()) { toast('这台电脑的浏览器没有 WebGL2，超分不可用。'); return; }
      if (sr) { sr.setMode(m); sr.setLevel(level); }
      else {
        sr = SR.create(video, srLayer, {mode: m, level, split: null, onState: s => {
          srState = s;
          if (s.kind !== 'ok') toast(s.message, 4200);
          if (menuName === 'sr') renderMenu();
        }});
      }
      srLayer.style.setProperty('--vp-bright', bright === 1 ? 'none' : `brightness(${bright})`);
      saveSite({sr: m, srLevel: level});
      syncButtons();
      if (menuName === 'sr') renderMenu();
    }

    /* ----- menus ----- */
    function openMenu(name, btn) {
      if (menuName === name) { closeMenu(); return; }
      const wasOpen = !!menuName;
      menuName = name;
      const top = name === 'lite' || mode === 'lite';
      attr(menuEl, 'data-top', top);
      lift();
      renderMenu();
      // Grow from the trigger: its centre in the card's own (untransformed) box. A card already open keeps its origin
      // so switching menus does not jump.
      const trig = btn || (top ? $('.back .pill') : $('[data-menu=more]'));
      if (trig && !wasOpen) {
        const r = trig.getBoundingClientRect(), m = root.getBoundingClientRect();
        const x = r.left + r.width / 2 - m.left - menuEl.offsetLeft, y = r.top + r.height / 2 - m.top - menuEl.offsetTop;
        menuEl.style.setProperty('--ox', `${Math.round(Math.max(0, Math.min(menuEl.offsetWidth, x)))}px`);
        menuEl.style.setProperty('--oy', `${Math.round(y)}px`);
      }
      attr(menuEl, 'data-open', true);
      attr(root, 'data-menu-open', true);
      showChrome();
    }
    function closeMenu() {
      if (!menuName) return;
      menuName = '';
      attr(menuEl, 'data-open', false);
      attr(root, 'data-menu-open', false);
      showChrome();
    }
    const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
    function renderMenu() {
      const n = menuName;
      if (!n) return;
      let html = '';
      if (n === 'speed') {
        html = `<h3>倍速 · 保持音调</h3><div class="chips">${core.SPEEDS.map(s => `<button class="chip" role="menuitemradio" aria-checked="${Math.abs(s - desired) < 0.001}" data-speed="${s}">${core.speedLabel(s)}</button>`).join('')}</div>
<div class="slider"><input type="range" min="0.25" max="4" step="0.05" value="${Math.min(4, desired)}" aria-label="精确倍速" data-fine><output>${core.speedLabel(desired)}</output></div>
<div class="sep"></div><h3>长按视频时</h3><div class="seg">${[2, 3, 4].map(s => `<button class="chip" role="menuitemradio" aria-checked="${site.holdSpeed === s}" data-hold="${s}">${s}×</button>`).join('')}</div>
<p class="note">[ 和 ] 换档，Shift 加 [ ] 微调，\\ 回到 1×。这个网站会记住倍速。</p>`;
      } else if (n === 'sr') {
        const st = sr?.stats?.();
        const m = sr ? site.sr : '';
        html = `<h3>超分辨率</h3><div class="seg">${[['', '关'], ['fsr', '通用'], ['anime', '动画']].map(([k, l]) => `<button class="chip" role="menuitemradio" aria-checked="${m === k}" data-sr="${k}">${l}</button>`).join('')}</div>
<h3 class="gap">强度</h3><div class="seg">${[['soft', '柔和'], ['std', '标准'], ['sharp', '锐利'], ['fast', '省电']].map(([k, l]) => `<button class="chip" role="menuitemradio" aria-checked="${site.srLevel === k}" data-level="${k}" ${sr ? '' : 'disabled'}>${l}</button>`).join('')}</div>
<button class="item" role="menuitemcheckbox" aria-checked="${!!(sr && sr.__split)}" data-split ${sr && !st?.fallback ? '' : 'disabled'}>左右对比原画<small>拖动中线</small><span class="sw" aria-hidden="true"></span></button>
${srState && srState.kind !== 'ok' ? `<p class="note bad">${esc(srState.message)}</p>` : ''}
${st && !st.fallback ? `<p class="stat">${st.fps} fps · GPU ${Number(st.gpuMs).toFixed(1)} ms<br>${st.inW}×${st.inH} → ${st.outW}×${st.outH}</p>` : ''}
<p class="note">通用适合实拍，动画会把线条收得更利落。画面在本机显卡上处理，不上传。</p>`;
      } else if (n === 'sub') {
        html = '<p class="note">正在加载字幕工具…</p>';
        load('asr').then(() => { if (!destroyed && menuName === 'sub') globalThis.__BTR_VP_ASR__.menu(ctx, menuEl); }, e => { if (menuName === 'sub') menuEl.innerHTML = `<p class="note bad">${esc(e.message)}</p>`; });
      } else if (n === 'more' || n === 'lite') {
        // Lite mode, and a narrow player whose bar has no room for them, reach 倍速 / 字幕 / 超分 from here.
        const tools = `<button class="item" data-do="speedmenu">倍速<small>${core.speedLabel(desired)}</small></button><button class="item" data-do="submenu">字幕<small>${sub.active ? '开' : ''}</small></button><button class="item" data-do="srmenu">超分<small>${sr ? '开' : '关'}</small></button><div class="sep"></div>`;
        const liteTools = n === 'lite' ? `<button class="item" data-do="full">接管播放器<small>手势、进度条、快捷键</small></button><div class="sep"></div>${tools}`
          : root.hasAttribute('data-narrow') ? tools : '';
        html = `${liteTools}<button class="item" data-do="save">保存视频<small>也能只存声音</small></button>
<button class="item" data-do="gif">录一段 GIF</button>
<button class="item" data-do="multi">多画面<small>把这页的视频排在一屏</small></button>
<button class="item" data-do="strip">取帧<small>一组画面拼成一张图</small></button>
<button class="item" data-do="shot">截图<small>S</small></button>
<button class="item" data-do="ab">${abA == null ? 'A-B 循环：设 A 点' : abB == null ? 'A-B 循环：设 B 点' : 'A-B 循环：取消'}</button>
<button class="item" data-do="queue">加入多画面页</button>
${n === 'more' ? '<div class="sep"></div><button class="item" data-do="lite">用网站的控件<small>这个网站会记住</small></button>' : ''}
<div class="sep"></div>${bufferLine()}<p class="note">${n === 'lite' ? '[ ] 换档，\\ 回到 1×。其余快捷键归网站自己的播放器。' : `空格 播放 · ←/→ 5 秒 · ↑/↓ 音量 · F 全屏 · P 画中画 · S 截图 · M 静音 · 拖动视频：横向调进度，左侧竖向调亮度，右侧竖向调音量；长按 ${site.holdSpeed}×`}</p>`;
      } else if (n === 'multi1') {
        html = `<h3>多画面</h3><p class="note">这个页面只有一个视频。可以把它加进多画面页，再从其他标签页添加视频。</p><button class="item" data-do="queue">加入多画面页</button>`;
      }
      menuEl.innerHTML = html;
    }
    function bufferLine() {
      let ahead = 0;
      const b = video.buffered, t = video.currentTime;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) > t) ahead = b.end(i) - t;
      const a = accel && Date.now() - accel.at < 10000 ? accel : null;
      const parts = [`已缓冲 ${Math.round(Math.max(ahead, a?.aheadSec || 0))} 秒`];
      if (a?.cacheBytes) parts.push(`预读 ${(a.cacheBytes / 1048576).toFixed(1)} MB`);
      if (a?.connections) parts.push(`${a.connections} 路连接`);
      return `<p class="stat foot">${parts.join(' · ')}</p>`;
    }
    function onMenuClick(e) {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      poke();
      if (b.dataset.speed) setRate(+b.dataset.speed);
      else if (b.dataset.hold) { saveSite({holdSpeed: +b.dataset.hold}); renderMenu(); }
      else if (b.dataset.sr != null) setSr(b.dataset.sr);
      else if (b.dataset.level) { saveSite({srLevel: b.dataset.level}); sr?.setLevel(b.dataset.level); renderMenu(); }
      else if (b.hasAttribute('data-split')) { sr.__split = !sr.__split; sr.setSplit(sr.__split ? 0.5 : null); renderMenu(); }
      else if (b.dataset.do) {
        const d = b.dataset.do;
        if (d === 'multi') { closeMenu(); multiView(); }
        else if (d === 'save' || d === 'gif') { closeMenu(); chrome.runtime.sendMessage({type: 'save-page', what: d}).then(r => { if (!r?.ok) toast('没能打开保存，刷新网页再试。'); }, () => {}); }
        else if (d === 'strip') strip();
        else if (d === 'shot') { closeMenu(); screenshot(); }
        else if (d === 'ab') { abLoop(); renderMenu(); }
        else if (d === 'queue') queueForPage();
        else if (d === 'lite') setMode('lite', true);
        else if (d === 'full') { setMode('full', true); showChrome(); }
        else if (d === 'speedmenu') { menuName = ''; openMenu('speed'); }
        else if (d === 'submenu') { menuName = ''; openMenu('sub'); }
        else if (d === 'srmenu') { menuName = ''; openMenu('sr'); }
      }
    }
    function onMenuInput(e) {
      if (e.target.matches('[data-fine]')) {
        desired = core.clampSpeed(+e.target.value); chosen = true; yielded = false; fights = 0;
        applyRate();
        e.target.nextElementSibling.textContent = core.speedLabel(desired);
        syncButtons();
      }
    }

    /* ----- gestures on the video area ----- */
    let g = null, lastTap = 0;
    const inChrome = e => !!e.target.closest?.('.bar,.top,.menu,.sheet,.back,.vp-sr-handle,[class^="vp-sr-"]');
    function down(e) {
      if (mode !== 'full' || e.button !== 0 || inChrome(e)) return;
      if (menuName) { closeMenu(); g = {dead: true}; return; }
      lastInput = performance.now();
      const r = root.getBoundingClientRect();
      g = {id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), axis: null, side: core.sideOf(e.clientX - r.left, r.width), w: r.width, h: r.height,
        from: video.currentTime, vol: video.muted ? 0 : video.volume, bright, target: null, touch: e.pointerType === 'touch'};
      try { root.setPointerCapture(e.pointerId); } catch (_) {}
      g.holdTimer = setTimeout(() => { if (g && !g.axis) { g.hold = true; startHold(); } }, 450);
    }
    function move(e) {
      if (mode !== 'full') return;
      hovering = true; hoverAt = performance.now();
      if (!g || g.dead || g.id !== e.pointerId) { if (!inChrome(e)) showChrome(); return; }
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (g.hold) return;
      if (!g.axis) { g.axis = core.dragAxis(dx, dy); if (!g.axis) return; clearTimeout(g.holdTimer); dragging = true; }
      lastInput = performance.now();
      if (g.axis === 'h') {
        const d = video.duration;
        if (!Number.isFinite(d)) return;
        g.target = core.seekTarget(dx, g.w, d, g.from);
        keepHud();
        showHud(core.formatTime(g.target, d >= 3600) + ' / ' + core.formatTime(d), core.formatDelta(g.target - g.from), g.target / d);
        attr(hud, 'data-on', true);
        played.style.transform = `scaleX(${g.target / d})`;
      } else if (g.side === 'right') { setVolume(core.dragLevel(dy, g.h, g.vol), true); keepHud(); }
      else { setBright(core.dragLevel(dy, g.h, g.bright, 0.4, 1.6)); keepHud(); }
    }
    function up(e) {
      if (!g || g.id !== e.pointerId) { g = null; return; }
      const s = g;
      g = null;
      dragging = false;
      clearTimeout(s.holdTimer);
      if (s.hold) { endHold(); return; }
      if (s.axis === 'h' && s.target != null) { video.currentTime = s.target; tickOnce(); dropHud(); return; }
      if (s.axis) { dropHud(); return; }
      if (performance.now() - s.t > 400) return;
      lastInput = performance.now();
      if (s.touch) {
        // Touch: a tap shows the controls, a double tap plays or pauses (Alook).
        const now = performance.now();
        if (now - lastTap < 300) { play(); lastTap = 0; } else { lastTap = now; showChrome(); }
        return;
      }
      play();
      showChrome();
    }
    function cancel() { if (g?.hold) endHold(); if (g) clearTimeout(g.holdTimer); g = null; dragging = false; }
    function wheel(e) {
      if (mode !== 'full' || inChrome(e)) return;
      // Only once the pointer has rested on the video: a page scroll passing over it keeps scrolling.
      if (!fsOurs && performance.now() - enterAt < 350) return;
      e.preventDefault();
      lastInput = performance.now();
      setVolume(core.wheelVolume(video.muted ? 0 : video.volume, e.deltaY));
    }
    let enterAt = 0;

    /* ----- keys ----- */
    function wantsKeys() {
      if (!host.isConnected || host.style.display === 'none') return false;
      if (fsOurs) return true;
      if (hovering) return true;
      return keyTarget === api && performance.now() - lastInput < 30000 && (document.activeElement === document.body || document.activeElement === host || !document.activeElement);
    }
    function key(e) {
      const k = e.key, d = video.duration;
      // Lite: the site's player keeps its own shortcuts (space, arrows, F, M…); only the speed keys are ours.
      // Esc still closes our own card.
      if (mode === 'lite' && !LITE_KEYS.has(k) && !(k === 'Escape' && menuName)) return false;
      lastInput = performance.now();
      keyTarget = api;
      switch (k) {
        case ' ': case 'k': case 'K': play(); break;
        case 'ArrowLeft': seekTo(video.currentTime - (e.shiftKey ? 1 : 5)); break;
        case 'ArrowRight': seekTo(video.currentTime + (e.shiftKey ? 1 : 5)); break;
        case 'j': case 'J': seekTo(video.currentTime - 10); break;
        case 'l': case 'L': seekTo(video.currentTime + 10); break;
        case 'ArrowUp': setVolume((video.muted ? 0 : video.volume) + 0.05); break;
        case 'ArrowDown': setVolume((video.muted ? 0 : video.volume) - 0.05); break;
        case '[': setRate(e.shiftKey ? core.fineSpeed(desired, -1) : core.stepSpeed(desired, -1)); break;
        case ']': setRate(e.shiftKey ? core.fineSpeed(desired, 1) : core.stepSpeed(desired, 1)); break;
        case '{': setRate(core.fineSpeed(desired, -1)); break;
        case '}': setRate(core.fineSpeed(desired, 1)); break;
        case '\\': setRate(1); break;
        case 'f': case 'F': toggleFs(); break;
        case 'p': case 'P': pip(); break;
        case 's': case 'S': screenshot(); break;
        case 'm': case 'M': video.muted = !video.muted; showHud(video.muted ? '静音' : `${Math.round(video.volume * 100)}`, '音量', video.muted ? 0 : video.volume); break;
        case ',': if (video.paused) seekTo(video.currentTime - 1 / 30, false); else return false; break;
        case '.': if (video.paused) seekTo(video.currentTime + 1 / 30, false); else return false; break;
        case 'Escape': if (menuName) { closeMenu(); break; } return false;
        default:
          if (/^[0-9]$/.test(k) && Number.isFinite(d)) { seekTo(d * (+k) / 10); break; }
          return false;
      }
      poke();
      return true;
    }

    /* ----- progress bar scrubbing ----- */
    // While dragging, the playhead follows the pointer at once; the video seeks to the latest position each time the
    // previous seek lands, so a slow decoder never queues up stale seeks.
    let scrubWant = null;
    const timeAtX = x => { const r = prog.getBoundingClientRect(); const d = video.duration; return Number.isFinite(d) ? Math.max(0, Math.min(1, (x - r.left) / r.width)) * d : 0; };
    function scrubSeek(t) {
      scrubWant = t;
      if (video.seeking) return;
      video.currentTime = t;
      scrubWant = null;
    }
    on(video, 'seeked', () => { if (scrubWant != null && dragging) scrubSeek(scrubWant); });
    // A frame above the time while hovering the bar: a muted second copy of a direct (http/https) file seeks for it.
    // Streams (blob:/MSE) show the time alone. The copy is dropped a few seconds after the pointer leaves.
    const thumbCanvas = $('.tip canvas');
    let thumb = null, thumbIdle = 0;
    function thumbAt(t) {
      const src = video.currentSrc || video.src, d = video.duration;
      if (!/^https?:\/\//.test(src) || !(d >= 20) || !Number.isFinite(d)) { thumbCanvas.hidden = true; return; }
      clearTimeout(thumbIdle);
      if (!thumb || thumb.src !== src) {
        dropThumb();
        const v = document.createElement('video');
        thumb = {v, src, want: null, busy: false, ok: false};
        v.muted = true; v.preload = 'auto'; v.playsInline = true; v.disableRemotePlayback = true;
        const draw = () => {
          const c = thumbCanvas.getContext('2d'), W = thumbCanvas.width, H = thumbCanvas.height, vw = v.videoWidth, vh = v.videoHeight;
          if (!vw || !vh) return;
          const k = Math.min(W / vw, H / vh), w = vw * k, h = vh * k;
          c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
          c.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
          thumb.ok = true;
          thumbCanvas.hidden = false;
        };
        const next = () => {
          if (!thumb || thumb.v !== v) return;
          thumb.busy = false;
          if (thumb.want != null) { const w = thumb.want; thumb.want = null; thumb.busy = true; v.currentTime = w; }
        };
        v.addEventListener('seeked', () => { draw(); next(); });
        v.addEventListener('loadedmetadata', next);
        v.addEventListener('error', () => { thumbCanvas.hidden = true; dropThumb(); thumb = {src, dead: true}; });
        v.src = src;
        thumb.busy = true;
      }
      if (thumb.dead) return;
      if (thumb.busy) thumb.want = t;
      else { thumb.busy = true; thumb.v.currentTime = t; }
    }
    function dropThumb() {
      if (thumb?.v) { thumb.v.removeAttribute('src'); thumb.v.load(); }
      thumb = null;
    }
    cleanups.push(() => { clearTimeout(thumbIdle); dropThumb(); });
    function progHover(e) {
      const r = prog.getBoundingClientRect(), t = timeAtX(e.clientX);
      tip.textContent = core.formatTime(t, video.duration >= 3600);
      const half = thumbCanvas.hidden ? 24 : 82;
      tip.parentElement.style.left = `${Math.max(half, Math.min(r.width - half, e.clientX - r.left))}px`;
      thumbAt(t);
      if (dragging && prog.hasAttribute('data-drag')) {
        const d = video.duration;
        played.style.transform = `scaleX(${t / d})`;
        knob.style.translate = `${t / d * r.width}px 0`;
        cur.textContent = core.formatTime(t, d >= 3600);
        scrubSeek(t);
      }
    }
    function progDown(e) {
      if (e.button !== 0) return;
      e.stopPropagation();
      dragging = true; lastInput = performance.now();
      attr(prog, 'data-drag', true);
      try { prog.setPointerCapture(e.pointerId); } catch (_) {}
      progHover(e);
    }
    function progUp(e) {
      if (!prog.hasAttribute('data-drag')) return;
      attr(prog, 'data-drag', false);
      dragging = false;
      scrubWant = null;
      video.currentTime = timeAtX(e.clientX);
      tickOnce();
      showChrome();
    }

    /* ----- wiring ----- */
    on(root, 'pointerdown', down);
    on(root, 'pointermove', move);
    on(root, 'pointerup', up);
    on(root, 'pointercancel', cancel);
    on(root, 'lostpointercapture', e => { if (g && g.id === e.pointerId && !g.dead) up(e); });
    on(root, 'pointerenter', () => { hovering = true; enterAt = performance.now(); place(); if (mode === 'full') showChrome(); attr(root, 'data-hover', true); });
    on(root, 'pointerleave', () => { hovering = false; overBar = false; attr(root, 'data-hover', false); if (!menuName && !dragging) { clearTimeout(hideTimer); hideTimer = setTimeout(() => hideChrome(), 700); } });
    on(root, 'wheel', wheel, {passive: false});
    on(root, 'dblclick', e => { if (mode === 'full' && !inChrome(e)) { e.preventDefault(); toggleFs(); } });
    on(root, 'contextmenu', e => { if (g?.hold) e.preventDefault(); });
    on(root, 'click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (menuEl.contains(b)) { onMenuClick(e); return; }
      lastInput = performance.now();
      keyTarget = api;
      const act = b.dataset.act, menu = b.dataset.menu;
      if (menu) { openMenu(menu, b); return; }
      if (act === 'play') play();
      else if (act === 'mute') { video.muted = !video.muted; if (!video.muted && video.volume === 0) video.volume = 0.5; syncButtons(); }
      else if (act === 'fs') toggleFs();
      else if (act === 'pip') pip();
      else if (act === 'shot') screenshot();
      else if (act === 'multi') multiView();
      else if (act === 'strip') strip();
      else if (act === 'lite') setMode('lite', true);
      showChrome();
    });
    on(menuEl, 'input', onMenuInput);
    // Keyboard focus landing in the bar shows it (and keeps it while it stays there).
    on(root, 'focusin', e => { if (mode === 'full' && e.target.matches?.(':focus-visible')) { focusAt = performance.now(); keyTarget = api; showChrome(); } });
    on(volInput, 'input', () => { lastInput = performance.now(); setVolume(+volInput.value, false); });
    on($('.bar'), 'pointerenter', () => { overBar = true; });
    on($('.bar'), 'pointerleave', () => { overBar = false; });
    // Bar presses must not reach the gesture layer or the site.
    on($('.bar'), 'pointerdown', e => e.stopPropagation());
    on(prog, 'pointerdown', progDown);
    on(prog, 'pointermove', progHover);
    on(prog, 'pointerup', progUp);
    on(prog, 'pointerleave', () => { clearTimeout(thumbIdle); thumbIdle = setTimeout(() => { dropThumb(); thumbCanvas.hidden = true; }, 6000); });
    on(prog, 'keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); seekTo(video.currentTime + (e.key === 'ArrowLeft' ? -5 : 5)); } });
    // The site must not see our pointer traffic (its own hover UI would wake up under ours).
    for (const ev of ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'wheel', 'touchstart', 'touchend']) {
      on(host, ev, e => { if (mode === 'full') e.stopPropagation(); });
    }
    // Lite mode: the host lets everything through, so hover is read from the video's own box.
    const liteHover = e => {
      if (mode !== 'lite') return;
      const r = video.getBoundingClientRect(), inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      hovering = inside;
      if (inside) hoverAt = performance.now();
      attr(root, 'data-hover', inside || !!menuName);
    };
    let liteFrame = 0;
    on(document, 'pointermove', e => { if (mode === 'lite' && !liteFrame) liteFrame = requestAnimationFrame(() => { liteFrame = 0; liteHover(e); }); }, {passive: true, capture: true});
    on(document.documentElement, 'pointerleave', () => { if (mode === 'lite') { hovering = false; if (!menuName) attr(root, 'data-hover', false); } }, {passive: true});
    cleanups.push(() => cancelAnimationFrame(liteFrame));

    const media = {
      play: () => { syncButtons(); applyRate(); showChrome(); }, pause: () => { syncButtons(); showChrome(); },
      volumechange: syncButtons, ratechange: onRate, progress: buffered, durationchange: () => { tickOnce(); buffered(); abMarks(); },
      loadedmetadata: () => { applyRate(); tickOnce(); place(); }, emptied: () => { abA = abB = null; abMarks(); yielded = false; fights = 0; },
      timeupdate: () => { checkLoop(); if (!rafId) tickOnce(); }, seeked: tickOnce,
      enterpictureinpicture: syncButtons, leavepictureinpicture: syncButtons
    };
    for (const [ev, fn] of Object.entries(media)) on(video, ev, fn);
    on(document, 'fullscreenchange', onFsChange);
    for (const ev of ['pointerdown', 'keydown']) on(document, ev, e => {
      if (e.defaultPrevented || /^(Shift|Control|Alt|Meta|CapsLock|Tab)$/.test(e.key || '') || e.composedPath().includes(host)) return;
      pageInput = performance.now();
    }, {capture: true, passive: true});
    const ro = new ResizeObserver(() => { last = ''; place(); });
    ro.observe(video);
    cleanups.push(() => ro.disconnect());

    const ctx = {
      video, shadow, root, core, load, toast, showHud, poke, site: () => site, saveSite,
      layer: name => (name === 'cues' ? cuesEl : name === 'sr' ? srLayer : root),
      menu: {el: menuEl, close: closeMenu, rerender: renderMenu, get name() { return menuName; }},
      sub, sync: syncButtons, onDestroy: fn => cleanups.push(fn), isFull: () => mode === 'full'
    };
    const api = {
      place, wantsKeys, key, ctx,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        cancel();
        clearTimeout(hideTimer); clearTimeout(toastTimer); clearTimeout(hudTimer); cancelAnimationFrame(rafId);
        if (fsOurs) document.exitFullscreen().catch(() => {});
        sr?.destroy(); sr = null;
        for (const fn of cleanups.splice(0)) { try { fn(); } catch (_) {} }
        restoreSite();
        if (bright !== 1) setBright(1);
        host.remove();
        if (keyTarget === api) keyTarget = null;
      }
    };

    insert();
    place();
    applyRate();
    syncButtons();
    tickOnce();
    buffered();
    // Mode: the site's choice if made, otherwise by what the site draws over its video.
    setMode(site.mode || (hasSiteUi() ? 'lite' : 'full'), false);
    // Site players often build their controls after the video: look again until the viewer has used ours.
    if (!site.mode && mode === 'full') {
      const recheck = () => { if (!site.mode && mode === 'full' && !lastInput && host.isConnected && hasSiteUi()) setMode('lite', false); };
      const t1 = setTimeout(recheck, 1500), t2 = setTimeout(recheck, 5000);
      on(video, 'playing', recheck);
      cleanups.push(() => { clearTimeout(t1); clearTimeout(t2); });
    }
    if (site.sr) setSr(site.sr, site.srLevel);
    host.dataset.mode = mode;
    const modeObs = new MutationObserver(() => { host.dataset.mode = mode; });
    modeObs.observe(root, {attributes: true, attributeFilter: ['data-native']});
    cleanups.push(() => modeObs.disconnect());
    if (!keyTarget) keyTarget = api;
    // Test fixtures (<html data-btr-vp-test>) ask for the rendered 超分 frame: WebGL output cannot be read back from the page.
    if (document.documentElement.hasAttribute('data-btr-vp-test')) {
      on(host, 'btr-vp-test', () => {
        const img = sr?.snapshot?.();
        shadow.querySelector('canvas.vp-test-snap')?.remove();
        if (!img) return;
        const c = document.createElement('canvas');
        c.className = 'vp-test-snap'; c.width = img.width; c.height = img.height; c.hidden = true;
        c.getContext('2d').putImageData(img, 0, 0);
        shadow.append(c);
      });
    }
    return api;
  }

  globalThis.__BTR_VP__ = {
    start,
    // Test and debugging hook: the controllers' contexts by video.
    _ctx: v => ctls.get(v)?.ctx || null,
    _count: () => ctls.size,
    stop() {
      running = false;
      discovery?.stop(); near.disconnect();
      clearTimeout(timer); timer = 0; cancelAnimationFrame(frame); frame = 0;
      for (const v of ctls.keys()) drop(v);
      for (const e of mediaEvents) document.removeEventListener(e, fallback, true);
      chrome.storage.onChanged.removeListener(siteChanged);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('keydown', onKey, true);
    }
  };
})();
