/* BTR Flow focus mode — isolated world. Meters real playback of the main player only (not hover previews or small
 * inline players), reports it to the service worker, and shows a gentle overlay at the daily limit or a Pomodoro
 * break. The same ticks feed the 观看记录 (statsEnabled), even with the quota off (then nothing is blocked).
 * Frames: 活动直播间 keep the player in an iframe (/blanc/<room>); there this script only meters and pauses, and the
 * top page owns the overlay, hearing the frame through the service worker.
 * Cost: the 1 s clock look runs only while there is something to look at (a main video playing, a block held, the
 * overlay up); with the quota and the statistics both off the script does not listen at all (arm()). The main <video>
 * is picked when it starts playing (one size check), never by measuring every video each second.
 */
(function () {
  'use strict';
  const core = globalThis.__BTR_FOCUS_CORE__;
  const TOP = window.top === window;
  if (!core || globalThis.__BTR_FLOW_FOCUS_LOADED__ || (!TOP && location.hostname !== 'live.bilibili.com')) return;
  globalThis.__BTR_FLOW_FOCUS_LOADED__ = true;

  const MIN_WIDTH = 320;
  const ui = globalThis.__BTR_UI__;
  const FLUSH_MS = 15000;     // Report every 15 s of playback (sooner when a limit is closer than that).
  const STEP_CAP_MS = 30000;  // The most one look at the clock may add: a sleeping laptop adds nothing more.
  const BACKLOG_MS = 300000;  // Unsent playback kept while the service worker cannot be reached.
  const isMain = v => v.offsetWidth >= MIN_WIDTH || !!document.fullscreenElement?.contains(v);
  const mainVideos = () => [...document.querySelectorAll('video')].filter(isMain);
  // The main videos seen so far: sized when they start playing, then only their state is read (no layout).
  const seen = new Set();
  const track = v => { if (!seen.has(v) && isMain(v)) seen.add(v); };
  const playing = () => { for (const v of seen) { if (v.isConnected === false) { seen.delete(v); continue; } if (!v.paused && !v.ended && v.readyState >= 2) return true; } return false; };

  // A prerendered page is metered from the moment it is shown, never before (contract C3).
  if (TOP) (ui?.whenActive || (fn => fn()))(main);
  else {
    // Most frames never play anything: stay completely idle until a video does.
    const wake = e => { if (e.target instanceof HTMLVideoElement) { document.removeEventListener('playing', wake, true); main(); } };
    if ([...document.querySelectorAll('video')].some(v => !v.paused)) main(); else document.addEventListener('playing', wake, true);
  }

  function main() {
  const EASE = 'cubic-bezier(.2,.75,.25,1)';
  const TOVIEW = 'https://api.bilibili.com/x/v2/history/toview/add';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let settings = core.settings({}), state = null, currentId = null, statsOn = false, frameId = null;
  let pendingMs = 0, pendingId = null, lastAt = 0, failing = false, retryAt = 0, timer = 0, saveWarned = false;
  const metering = () => settings.focusEnabled || statsOn;
  let host = null, shadow = null, card = null, shownKind = '', countdown = null, dead = false;
  const warned = new Set();

  // The extension was updated or reloaded: this copy of the script can no longer reach it. Stop the timer and
  // say so once, where it matters (a page that was being metered).
  function retire() {
    if (dead) return;
    dead = true; clearInterval(timer); timer = 0;
    hide(); // Its buttons and its countdown would lead nowhere: the page is given back.
    if (!TOP || !currentId) return;
    try { toast('扩展已更新，请刷新页面', {label: '刷新', fn: () => location.reload()}); } catch (_) {}
  }
  const lost = e => { if (!chrome.runtime?.id || /context invalidated/i.test(String(e?.message))) retire(); throw e; };
  function send(msg) {
    if (dead) return Promise.reject(new Error('dead'));
    try { return chrome.runtime.sendMessage(msg).catch(lost); } catch (e) { try { lost(e); } catch (_) {} return Promise.reject(e); }
  }
  // In a frame without a room number in its address, the frame itself still counts as one thing being watched.
  const pageId = () => core.videoId(location.href) || (TOP ? frameId : `liveframe${location.pathname}`.slice(0, 80));
  const blocked = () => {
    const b = state?.block;
    if (!settings.focusEnabled || !b) return false;
    const end = b.until || b.resetAt; // A limit lifts by itself once its period resets.
    return !end || end > Date.now();
  };

  function leaveFullscreen() { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
  function pauseAll() {
    for (const v of new Set([...seen, ...mainVideos()])) if (!v.paused) { try { v.pause(); } catch (_) {} }
    leaveFullscreen();
  }

  /** Take an answer from the service worker. Anything that is not a full state (an error, no answer at all)
   * is ignored: the last good state keeps deciding, so a failing worker can never switch the quota off. */
  function apply(res) {
    if (!res || typeof res !== 'object' || res.error || !res.window || !res.week) return false;
    failing = false;
    // The service worker answers with the values the self-discipline lock actually allows; they win over raw sync
    // settings, so a loosening write that the lock is about to revert never lifts the overlay in the meantime.
    if (typeof res.enabled === 'boolean') settings = {...settings, focusEnabled: res.enabled, focusStrict: !!res.strict};
    state = res;
    // Only playable pages are covered; search, dynamics and messages stay usable.
    if (blocked() && currentId) { pauseAll(); show(state.block.kind); }
    else if (shownKind && (shownKind !== 'break-done' || !currentId)) hide();
    if (settings.focusEnabled && res.remaining != null && !res.block) {
      for (const mins of [5, 1]) {
        if (res.remaining <= mins * 60 && res.remaining > 0 && !warned.has(mins)) {
          warned.add(mins); for (const m of [5, 1]) if (m >= mins) warned.add(m);
          const which = res.week.remaining != null && res.week.remaining <= res.remaining ? '本周' : '这 5 小时';
          toast(`${which}的额度还剩 ${Math.max(1, Math.ceil(res.remaining / 60))} 分钟`);
        }
      }
    }
    if (res.saveError && !saveWarned) { saveWarned = true; toast('观看用量没能存进浏览器，这次先记在内存里；关掉浏览器可能会少记'); }
    syncTimer();
    return true;
  }

  // Uploader of the video on screen, for the weekly report's top UP list. B 站 markup varies by page type and
  // redesign, so try the known spots and accept only a link to a space.bilibili.com/<mid> with visible text.
  const UP_SEL = ['.up-detail-top a.up-name', '.up-info--right a.up-name', 'a.up-name', '.membersinfo-upcard a[href*="space.bilibili.com"]',
    '.up-info__right a[href*="space.bilibili.com"]', '.up-panel-container a[href*="space.bilibili.com"]', 'a.room-owner-username', '.upinfo-detail a[href*="space.bilibili.com"]'];
  let upCache = {id: null, up: null};
  function upInfo(id) {
    if (upCache.id === id && upCache.up) return upCache.up;
    let up = null;
    try {
      outer: for (const sel of UP_SEL) for (const a of document.querySelectorAll(sel)) {
        const m = /space\.bilibili\.com\/(\d{1,20})/.exec(a.getAttribute('href') || '');
        const name = (a.textContent || a.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        if (m && name) { up = {mid: m[1], name: name.slice(0, 40)}; break outer; }
      }
    } catch (_) {}
    upCache = {id, up};
    return up;
  }

  /* ---------- metering ----------
   * Time is the real time between two looks at the player, never a count of timer callbacks: Chrome fires a
   * background tab's timers late (once a second, later only once a minute), and counting callbacks lost that
   * playback. Each look adds at most STEP_CAP_MS. Play and pause are looked at when they happen. */
  function sample() {
    const now = performance.now();
    if (lastAt) pendingMs = Math.min(BACKLOG_MS, pendingMs + Math.min(now - lastAt, STEP_CAP_MS));
    const on = !!currentId && !blocked() && shownKind !== 'break-done' && playing();
    if (on && pendingId !== currentId) { flush(true); pendingId = currentId; }
    lastAt = on ? now : 0;
  }
  // How much playback may collect before it is reported: 15 s, or less when a limit or a break is nearer.
  function dueMs() {
    if (!settings.focusEnabled || !state) return FLUSH_MS;
    const left = [state.remaining, settings.focusSessionMinutes ? settings.focusSessionMinutes * 60 - state.sessionSeconds : null].filter(v => v != null);
    return left.length ? Math.max(1000, Math.min(FLUSH_MS, Math.min(...left) * 1000)) : FLUSH_MS;
  }
  /** Send what has collected, in whole seconds, at most MAX_TICK per message. After a failure the next try
   * waits FLUSH_MS, unless `now` says the page is leaving. */
  function flush(now) {
    if (dead || !pendingId || (failing && !now && performance.now() < retryAt)) return;
    let whole = Math.floor(pendingMs / 1000);
    while (whole > 0) {
      const seconds = Math.min(whole, core.MAX_TICK), id = pendingId;
      whole -= seconds; pendingMs -= seconds * 1000;
      send({type: 'focus-tick', seconds, id, up: statsOn ? upInfo(id) : null})
        .then(res => { if (!apply(res)) throw new Error(res?.error || 'no answer'); })
        .catch(() => giveBack(seconds, id));
    }
  }
  // A tick that did not get through is not dropped: its seconds go back into the queue (bounded).
  function giveBack(seconds, id) {
    if (dead) return;
    pendingMs = Math.min(BACKLOG_MS, pendingMs + seconds * 1000); pendingId = pendingId || id;
    failing = true; retryAt = performance.now() + FLUSH_MS;
    localBlock();
  }
  // The service worker cannot be reached while the last answer said how much was left: enforce the limit from
  // that answer rather than let the quota lapse. The next answer that does arrive replaces this state.
  function localBlock() {
    if (!settings.focusEnabled || !state || state.block || state.remaining == null || pendingMs < state.remaining * 1000) return;
    const [kind, meter] = state.week.remaining != null && state.week.remaining <= state.remaining ? ['week', state.week] : ['window', state.window];
    state = {...state, block: {kind, resetAt: meter.resetAt, local: true}};
    if (currentId) { pauseAll(); show(kind); }
  }

  function check() {
    if (!settings.focusEnabled) return;
    send({type: 'focus-check', id: currentId}).then(apply).catch(() => {});
  }

  function step() {
    if (dead) return;
    if (!chrome.runtime?.id) { retire(); return; }
    if (!metering()) { lastAt = 0; return; }
    const id = pageId();
    if (id !== currentId) { sample(); flush(true); currentId = id; lastAt = 0; check(); }
    if (!id) return;
    // A limit whose period has reset lifts by itself. (The end of a break is the top page's "休息结束" card.)
    if (state?.block && !blocked() && (state.block.kind !== 'break' || !TOP)) { state = {...state, block: null}; hide(); warned.clear(); check(); }
    if (blocked()) {
      lastAt = 0;
      if (playing()) pauseAll();
      renderCountdown();
      if (state.block.local) flush(); // Keep trying; a real answer takes over.
      return;
    }
    if (shownKind === 'break-done') { lastAt = 0; return; }
    sample();
    if (failing) localBlock();
    if (!lastAt || pendingMs >= dueMs()) flush();
  }
  /** The timer runs only while it has work: a main video playing, a block to hold, or the overlay's countdown. */
  function syncTimer() {
    const want = !dead && metering() && (playing() || blocked() || !!shownKind);
    if (want && !timer) timer = setInterval(step, 1000);
    else if (!want && timer) { clearInterval(timer); timer = 0; flush(); } // What played until the pause goes now.
  }
  /* Feature gate: with both the quota (focusEnabled) and the statistics (statsEnabled) off this script listens to
   * nothing (no media, key or message listeners, no timer); it only waits for one of them to be turned on. */
  let armed = false;
  function arm() {
    if (armed || dead || !metering()) return;
    armed = true;
    for (const v of document.querySelectorAll('video')) track(v);

    for (const type of ['playing', 'pause', 'ended', 'waiting', 'emptied']) {
      document.addEventListener(type, e => {
        if (dead || !(e.target instanceof HTMLVideoElement)) return;
        if (type === 'playing') track(e.target);
        // The clock was off: start it with a first look now (it notes the video and the moment play began).
        if (!timer && metering() && playing()) { syncTimer(); step(); return; }
        if (currentId && metering()) sample();
        syncTimer();
      }, true);
    }
    // Any attempt to start playback while blocked is undone; a new video is re-checked at once.
    document.addEventListener('play', e => {
      if (dead || !settings.focusEnabled || !(e.target instanceof HTMLVideoElement)) return;
      if (blocked()) { e.target.pause(); if (currentId) show(state.block.kind); if (!TOP) check(); return; }
      track(e.target);
      if (seen.has(e.target)) { currentId = pageId(); check(); }
    }, true);
    document.addEventListener('visibilitychange', () => { if (dead) return; if (document.hidden) { sample(); flush(true); } else check(); });
    window.addEventListener('pagehide', () => { if (!dead) { sample(); flush(true); } });
    // The overlay cannot be seen inside an element's fullscreen; leave it whenever the overlay is up.
    document.addEventListener('fullscreenchange', () => { if (shownKind || (blocked() && currentId)) leaveFullscreen(); });

    chrome.runtime.onMessage.addListener((msg, sender) => {
      if (dead || sender.id !== chrome.runtime.id) return;
      if (msg?.type === 'focus-frame' && TOP) {
        // A player frame of this page reported in: this is a playable page, and its answer is ours too.
        if (typeof msg.id === 'string' && msg.id) frameId = msg.id;
        if (!currentId) currentId = pageId();
        apply(msg.state);
      } else if (msg?.type === 'focus-refresh' && !TOP) check();
    });
    if (TOP) for (const type of ['keydown', 'keypress', 'keyup']) window.addEventListener(type, onKey, true);
    // A video already playing is picked up by the syncTimer() that follows every arm().
  }

  /* ---------- overlay (top page only) ---------- */
  const overlayCSS = () => `
:host{all:initial}
${ui ? ui.scoped('.root') : ''}
*{box-sizing:border-box}
[hidden]{display:none!important}
.root{font:14px/1.6 var(--btr-font,-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif);color:var(--btr-text1)}
.backdrop{position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;padding:16px;background:rgba(10,12,18,.58);backdrop-filter:blur(8px) saturate(.9);-webkit-backdrop-filter:blur(8px) saturate(.9)}
.card{width:min(400px,100%);max-height:calc(100vh - 32px);overflow:auto;padding:28px 28px 22px;border-radius:20px;background:var(--btr-bg);color:var(--btr-text1);box-shadow:0 24px 64px rgba(0,0,0,.35);text-align:center}
.card:focus{outline:none}
.ring{position:relative;width:132px;height:132px;margin:2px auto 14px}
.ring svg{width:100%;height:100%;transform:rotate(-90deg)}
.ring circle{fill:none;stroke-width:8}
.ring .track{stroke:var(--btr-soft)}
.ring .bar{stroke:var(--btr-brand);stroke-linecap:round;transition:stroke-dashoffset 1s linear}
.ring .value{position:absolute;inset:0;display:grid;place-items:center;font-size:28px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:.02em}
.icon{width:56px;height:56px;margin:0 auto 12px;border-radius:16px;display:grid;place-items:center;background:var(--btr-brand-soft);color:var(--btr-brand)}
h2{margin:0 0 6px;font-size:20px;line-height:1.35}
p{margin:0;color:var(--btr-text2);font-size:13.5px}
.reset{display:inline-block;margin:14px 0 2px;padding:4px 12px;border-radius:999px;background:var(--btr-brand-soft);color:var(--btr-brand-text,var(--btr-brand-hover));font-size:12.5px;font-weight:600;font-variant-numeric:tabular-nums}
.meters{display:grid;gap:12px;margin:16px 0 0;text-align:left}
.meter-head{display:flex;justify-content:space-between;font-size:12px;color:var(--btr-text2)}.meter-head b{color:var(--btr-text1);font-variant-numeric:tabular-nums}
.meter{height:6px;margin:5px 0 3px;border-radius:999px;background:var(--btr-soft);overflow:hidden}.meter i{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,#ff9dbd,var(--btr-brand))}
.meter-row small{font-size:12px;color:var(--btr-text2)}
.actions{display:flex;flex-direction:column;gap:8px;margin-top:20px}
button{font:inherit;border:0;border-radius:12px;padding:10px 14px;cursor:pointer;transition:background-color var(--btr-fast) ease,transform var(--btr-fast) ease,opacity var(--btr-fast) ease}
button:active{transform:scale(.98)}
button:focus-visible{outline:2px solid var(--btr-brand);outline-offset:2px}
button:disabled{opacity:.6;cursor:default;transform:none}
.primary{background:var(--btr-brand-fill,var(--btr-brand));color:var(--btr-on-brand,#fff);font-weight:600}.primary:hover{background:var(--btr-brand-fill-hover,var(--btr-brand-hover))}
.ghost{background:var(--btr-soft);color:var(--btr-text1)}.ghost:hover:not(:disabled){background:var(--btr-soft2)}
.link{background:none;color:var(--btr-text2);font-size:12px;padding:4px}.link:hover{color:var(--btr-brand-text,var(--btr-brand))}
.locknote{margin-top:12px;font-size:12px;color:var(--btr-text2)}
.note{margin:-2px 0 2px;font-size:12px;color:var(--btr-text2)}.note.ok{color:var(--btr-ok)}
.pw{display:flex;gap:6px}
.pw input{flex:1;min-width:0;border:1px solid var(--btr-line);border-radius:12px;padding:9px 12px;background:var(--btr-bg);color:var(--btr-text1);font:inherit;font-size:13px}
.pw input:focus{outline:none;border-color:var(--btr-brand);box-shadow:0 0 0 3px var(--btr-brand-soft)}
.err{color:var(--btr-danger);font-size:12px;min-height:0;margin:6px 0 0}
.pw input[aria-invalid]{border-color:var(--btr-danger)}
/* 场记: a paper scrim without blur and a T3 card; the ring, the meters and the icon in ink, the countdown a 600
   numeral; Chinese text at 400/500/600. */
.root.slate .backdrop{background:var(--btr-scrim);-webkit-backdrop-filter:none;backdrop-filter:none}
.root.slate .card{border:var(--btr-g-border);border-radius:var(--btr-r-panel);background:var(--btr-g3-tint);-webkit-backdrop-filter:var(--btr-g3-filter);backdrop-filter:var(--btr-g3-filter);
  box-shadow:var(--btr-g-edge),var(--btr-g-shadow-3)}
.root.slate h2{font:600 20px/28px var(--btr-font);letter-spacing:-.01em}
.root.slate p{font:400 14px/22px var(--btr-font)}
.root.slate .icon{border-radius:var(--btr-r-lg);background:var(--btr-state-selected);color:var(--btr-text1)}
.root.slate .ring .track{stroke:var(--btr-line)}.root.slate .ring .bar{stroke:var(--btr-text1)}
.root.slate .ring .value{font:600 28px/32px var(--btr-mono);letter-spacing:0}
.root.slate .reset{background:var(--btr-state-selected);color:var(--btr-text1);font-weight:500}
.root.slate .meter-head b{font-weight:600}.root.slate .meter i{background:var(--btr-text2)}
.root.slate button{border-radius:var(--btr-r-pill);font-weight:500}
.root.slate .ghost{background:var(--btr-state-hover)}.root.slate .ghost:hover:not(:disabled){background:var(--btr-state-selected)}
.root.slate .link:hover{color:var(--btr-text1)}
.root.slate .pw input{border-radius:var(--btr-r-pill)}.root.slate .pw input:focus{border-color:var(--btr-text1);box-shadow:0 0 0 3px var(--btr-state-selected)}
.root.slate button:focus-visible{outline:var(--btr-focus-ring)}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;
  const ICON = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6M12 2v3"/></svg>';
  const glyph = () => (ui?.isSlate?.() ? ui.icon('clock', {size: 28}) : ICON);
  const R = 58, C = 2 * Math.PI * R;

  function ensureHost() {
    if (host?.isConnected) return;
    host = document.createElement('div');
    host.id = 'btr-flow-focus'; host.dataset.btrFlowOwned = '';
    shadow = host.attachShadow({mode: 'open'});
    const style = document.createElement('style'); style.textContent = overlayCSS(); shadow.append(style);
    const r = document.createElement('div'); r.className = 'root'; shadow.append(r);
    document.documentElement.append(host);
    // Follow B 站's own theme (it can differ from the OS setting), live, and the look: 场记 or classic.
    if (ui) ui.skin(r);
  }
  const layer = () => shadow.querySelector('.root');

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function btn(text, cls, fn) { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

  function build(kind) {
    const s = state, strict = settings.focusStrict;
    const title = el('h2'), body = el('p'), actions = el('div', 'actions');
    const c = el('div', 'card'); c.setAttribute('role', 'alertdialog'); c.setAttribute('aria-modal', 'true'); c.tabIndex = -1;
    const locked = !!state?.locked, lockPw = !!state?.lockHasPassword;
    c.setAttribute('aria-describedby', 'btr-focus-body'); body.id = 'btr-focus-body';
    c.setAttribute('aria-labelledby', 'btr-focus-title'); title.id = 'btr-focus-title';
    if (kind === 'break') {
      const ring = el('div', 'ring');
      ring.innerHTML = `<svg viewBox="0 0 132 132" aria-hidden="true"><circle class="track" cx="66" cy="66" r="${R}"/><circle class="bar" cx="66" cy="66" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>`;
      countdown = {bar: ring.querySelector('.bar'), value: el('div', 'value'), total: settings.focusBreakMinutes * 60000};
      ring.append(countdown.value); c.append(ring);
      title.textContent = '休息一下';
      body.textContent = `已经连续看了 ${settings.focusSessionMinutes} 分钟。看看远处、喝口水、活动一下肩颈，倒计时结束后再继续。`;
      if (!strict) actions.append(...snoozeControls('跳过这次休息', 'break', locked, lockPw));
    } else if (kind === 'break-done') {
      const icon = el('div', 'icon'); icon.innerHTML = glyph(); c.append(icon);
      title.textContent = '休息结束';
      body.textContent = '可以接着看了，新一轮番茄钟开始计时。';
      actions.append(btn('继续观看', 'primary', () => { hide(); check(); }));
    } else {
      const icon = el('div', 'icon'); icon.innerHTML = glyph(); c.append(icon);
      if (kind === 'window') {
        title.textContent = '这 5 小时的额度用完啦';
        body.textContent = `这一轮已经看了 ${core.fmt(s.window.seconds)}。B 站不会跑掉，去喝口水、走两步，额度到点自动回来。`;
      } else if (kind === 'week') {
        title.textContent = '本周额度见底了';
        body.textContent = `这周已经看了 ${core.fmt(s.week.seconds)}。剩下的好视频，留给下周的你。`;
      } else {
        title.textContent = '这一轮的视频数量到了';
        body.textContent = `已经看了 ${s.videos} 个视频。正在看的可以看完，新视频要等额度重置。`;
      }
      const meters = el('div', 'meters');
      const row = (label, m) => {
        const r = el('div', 'meter-row'), head = el('div', 'meter-head');
        head.append(el('span', null, label), el('b', null, m.limit ? `${m.percent}%` : core.fmt(m.seconds)));
        const bar = el('div', 'meter'), fill = el('i'); fill.style.width = `${m.limit ? m.percent : 0}%`; bar.append(fill);
        r.append(head, bar, el('small', null, `${core.fmtReset(m.resetAt)} 重置`)); meters.append(r);
      };
      row('当前 5 小时窗口', s.window);
      if (s.week.limit) row('本周额度', s.week);
      countdown = {reset: el('div', 'reset'), at: state.block.resetAt};
      actions.append(btn('离开 B 站', 'primary', () => send({type: 'focus-close-tab'}).catch(() => {})));
      actions.append(...laterControls());
      if (!strict) actions.append(...snoozeControls(kind === 'videos' ? '再看 1 个' : `再看 ${core.SNOOZE_SECONDS / 60} 分钟`, kind, locked, lockPw));
      c.append(title, body, countdown.reset, meters, actions);
      if (locked) actions.before(el('p', 'locknote', lockPw ? '🔒 自律锁开启中：再看需要输入密码。' : '🔒 自律锁开启中：额度到点自动恢复。'));
    }
    if (!c.contains(title)) c.append(title, body, actions);
    actions.append(btn(locked ? '查看自律锁' : '调整节流阀设置', 'link', () => send({type: 'flow-open-options', hash: locked ? 'lock' : 'focus'}).catch(() => {})));
    return c;
  }

  function show(kind) {
    if (!TOP || kind === shownKind) return;
    leaveFullscreen(); // First: inside an element's fullscreen nothing of ours would be visible.
    ensureHost();
    const old = layer().querySelector('.backdrop');
    const wrap = el('div', 'backdrop'); card = build(kind); wrap.append(card);
    shownKind = kind;
    if (old) old.replaceWith(wrap); else {
      layer().append(wrap);
      if (!reduced.matches) {
        wrap.animate([{opacity: 0}, {opacity: 1}], {duration: 240, easing: 'ease-out'});
        card.animate([{opacity: 0, transform: 'translateY(12px) scale(.96)'}, {opacity: 1, transform: 'none'}], {duration: 320, easing: EASE});
      }
    }
    renderCountdown();
    syncTimer();
    // The player frame of this page may still be running on an older answer.
    if (frameId && kind !== 'break-done') send({type: 'focus-frames'}).catch(() => {});
    // Focus the dialog, never "离开 B 站": a stray Space / Enter meant for the player must not close the tab.
    if (kind === 'break-done') card.querySelector('.primary')?.focus({preventScroll: true});
    else card.focus({preventScroll: true});
  }

  function hide() {
    const wrap = shadow?.querySelector('.backdrop');
    shownKind = ''; countdown = null;
    syncTimer();
    if (!wrap) return;
    if (reduced.matches) { wrap.remove(); return; }
    wrap.querySelector('.card')?.animate([{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'translateY(8px) scale(.98)'}], {duration: 180, easing: 'ease-in', fill: 'forwards'});
    wrap.animate([{opacity: 1}, {opacity: 0}], {duration: 200, easing: 'ease-in', fill: 'forwards'}).finished.then(() => wrap.remove(), () => wrap.remove());
  }

  function renderCountdown() {
    if (!countdown || !state?.block) return;
    if (countdown.reset) { countdown.reset.textContent = countdown.at ? `距离重置还有 ${core.fmtLeft(countdown.at - Date.now())}` : '额度到点自动恢复'; return; }
    if (state.block.kind !== 'break') return;
    const left = state.block.until - Date.now();
    countdown.value.textContent = mmss(left);
    countdown.bar.setAttribute('stroke-dashoffset', String(C * (1 - Math.max(0, left) / countdown.total)));
    if (left <= 0) { state = {...state, block: null}; show('break-done'); }
  }

  function snooze(kind, password, err, input) {
    send({type: 'focus-snooze', kind, password}).then(res => {
      if (res?.error) {
        if (err) { err.textContent = res.error; err.hidden = false; }
        if (input) {
          input.setAttribute('aria-invalid', 'true'); input.focus();
          if (!reduced.matches) input.animate([{transform: 'translateX(0)'}, {transform: 'translateX(-6px)'}, {transform: 'translateX(5px)'}, {transform: 'translateX(-3px)'}, {transform: 'translateX(0)'}], {duration: 320, easing: 'ease-out'});
        }
        return;
      }
      warned.clear(); if (apply(res) && !res.block) hide();
    }).catch(() => {});
  }
  // Snooze buttons; under a password lock they open a password field first.
  function snoozeControls(label, kind, locked, lockPw) {
    if (!locked) return [btn(label, 'ghost', () => snooze(kind))];
    if (!lockPw) return [];
    const form = el('form', 'pw'), input = el('input'), err = el('p', 'err'); err.hidden = true; form.hidden = true;
    input.type = 'password'; input.placeholder = '自律锁密码'; input.autocomplete = 'off'; input.setAttribute('aria-label', '自律锁密码');
    const go = btn('确认', 'ghost', null); go.type = 'submit';
    form.append(input, go);
    form.addEventListener('submit', e => { e.preventDefault(); if (!input.value) { input.focus(); return; } snooze(kind, input.value, err, input); input.value = ''; });
    input.addEventListener('input', () => { err.hidden = true; input.removeAttribute('aria-invalid'); });
    input.setAttribute('aria-describedby', 'btr-pw-err'); err.id = 'btr-pw-err'; err.setAttribute('role', 'alert');
    const open = btn(`${label}（需要密码）`, 'ghost', () => { open.hidden = true; form.hidden = false; input.focus(); });
    return [open, form, err];
  }

  // A way out that is not "watch anyway": put the video on B 站's own 稍后再看 list and leave it for later.
  // Uses the page's login (cookie + CSRF token), like the button on B 站's cards. Only ordinary videos have one.
  function laterControls() {
    const m = /^(BV\w{10})$|^av(\d+)$/i.exec(currentId || '');
    if (!m) return [];
    const target = m[1] ? {bvid: m[1]} : {aid: m[2]};
    const note = el('p', 'note'); note.hidden = true; note.setAttribute('role', 'status');
    const say = (text, ok) => { note.textContent = text; note.classList.toggle('ok', !!ok); note.hidden = false; };
    const LOGIN = '登录 B 站后可用：稍后再看存在你的 B 站账号里';
    const b = btn('存到稍后再看', 'ghost', async () => {
      const token = (document.cookie.match(/(?:^|;\s*)bili_jct=([^;]+)/) || [])[1];
      if (!token) { say(LOGIN); return; }
      b.disabled = true;
      try {
        const r = await fetch(TOVIEW, {method: 'POST', credentials: 'include', body: new URLSearchParams({...target, csrf: token})});
        const j = await r.json().catch(() => null);
        if (j?.code === 0) { b.textContent = '已存到稍后再看'; say('存好了，额度回来以后再看', true); return; } // Stays disabled: once is enough.
        say(j?.code === -101 ? LOGIN : j?.code === 90001 ? '稍后再看已经满了，清理一下再存' : j?.message ? `没存上：${String(j.message).slice(0, 24)}` : '没存上，过一会儿再试');
      } catch (_) { say('网络不通，没存上，过一会儿再试'); }
      b.disabled = false;
    });
    return [b, note];
  }

  /** A notice at the bottom of the page (ui-kit's toast). With `action` ({label, fn}) it stays until it is pressed. */
  function toast(text, action) {
    if (!TOP || !ui?.toast) return;
    ui.toast(text, {key: 'focus', action, timeout: action ? 0 : 4500});
  }

  /* While the overlay is up it owns the keyboard. It lives in a shadow root, so for the page every key typed
   * into the password field has our host <div> as its target, and B 站's player ran its shortcuts on them:
   * m muted, d switched danmaku off, the arrows seeked, f went fullscreen (where the overlay cannot be seen).
   * Catch keys at the window, before any listener of the page, and let only the default action through
   * (typing, Enter to submit, Space on a button). Shortcuts with Ctrl / ⌘ / Alt and the F keys are left alone,
   * so the browser's own and the quick panel's Alt+T keep working. */
  function onKey(e) {
    if (!shownKind || !card?.isConnected) return;
    if (e.ctrlKey || e.metaKey || e.altKey || /^F\d{1,2}$/.test(e.key)) return;
    e.stopImmediatePropagation();
    if (e.type !== 'keydown') return;
    const active = shadow.activeElement, inside = !!active; // Something of ours (a button, the password field) has focus.
    if (e.key === 'Tab') {
      // Keyboard focus stays inside the dialog.
      const items = [...card.querySelectorAll('button,input')].filter(n => !n.disabled && !n.closest('[hidden]')); if (!items.length) return;
      const i = items.indexOf(active);
      e.preventDefault(); items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
    } else if (!inside || active === card) {
      e.preventDefault(); // Focus on the dialog itself or still on the page: nothing to type into, nothing to press.
      if (!inside) card.focus({preventScroll: true});
    }
  }

  // Weekly notice: once a week, on the first B 站 visit after Monday, a quiet card with last week's total.
  // The service worker marks the week as noticed before answering, so only one tab shows it. Once that mark is
  // in storage, later page loads read it themselves and leave the service worker asleep.
  function weeklyNotice() {
    const d = new Date(), mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7), two = n => String(n).padStart(2, '0');
    const week = `${mon.getFullYear()}-${two(mon.getMonth() + 1)}-${two(mon.getDate())}`;
    chrome.storage.local.get('watchStatsMeta').then(({watchStatsMeta}) => watchStatsMeta?.noticed === week ? null : send({type: 'stats-notice'})).then(r => {
      if (!r?.show || !ui?.toast) return;
      ui.toast({key: 'btr-weekly', title: `上周看了 ${r.total || core.fmt(r.seconds)}`, text: `${r.range}，记录按周排好了`, timeout: 15000,
        actions: [{label: '查看', primary: true, fn: () => send({type: 'flow-open-report', week: r.week}).catch(() => {})}]});
    }).catch(() => {});
  }
  const KEYS = Object.keys(core.defaults);
  chrome.storage.sync.get({...core.defaults, statsEnabled: true, statsWeeklyNotice: true}).then(s => {
    settings = core.settings(s); statsOn = s.statsEnabled !== false;
    arm(); syncTimer();
    if (TOP && statsOn && s.statsWeeklyNotice !== false) setTimeout(weeklyNotice, 2500);
    check();
  }).catch(() => {});
  // Settings live in the sync area; listening there alone keeps every local write (usage, statistics, history)
  // from being delivered to this page.
  chrome.storage.sync.onChanged.addListener(changes => {
    if (dead) return;
    if (changes.statsEnabled) { statsOn = changes.statsEnabled.newValue !== false; arm(); syncTimer(); }
    if (!KEYS.some(k => changes[k])) return;
    const next = {...settings};
    for (const k of KEYS) if (changes[k]) next[k] = changes[k].newValue;
    settings = core.settings(next); warned.clear(); arm();
    // Always ask the service worker: under a lock, "off" here may not be allowed yet (apply() adopts its answer).
    syncTimer();
    send({type: 'focus-check', id: currentId}).then(res => { apply(res); if (!settings.focusEnabled) { state = null; hide(); } }).catch(() => {});
  });
  }
})();
