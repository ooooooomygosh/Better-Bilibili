/* BiliThrottle 播放小功能 — isolated world, B 站 player pages (video / 番剧 / 列表).
 * Autoplay control, remembered and study-mode playback speed, Shift+< / Shift+> speed steps, faster speeds in B 站's
 * speed menu, the speed of a held → and the default player size.
 * Everything goes through what B 站 already offers: its own "播放方式" setting, the
 * "取消连播" button of the end-of-video countdown, its 宽屏 / 网页全屏 buttons, and video.playbackRate.
 * The media element itself is never replaced or wrapped, so the playback core keeps full control of it.
 */
(function () {
  'use strict';
  const core = globalThis.__BTR_PLAYER_TWEAKS_CORE__;
  if (!core || window.top !== window || globalThis.__BTR_PLAYER_TWEAKS__) return;
  // slate-hud.js fills these in while the 灵动控制岛 is on: onRate(rate, dir) shows a new speed, onHold({rate, dir} | null)
  // a held →. Without them a new speed gets the short hint, and a held → stays entirely B 站's.
  const api = globalThis.__BTR_PLAYER_TWEAKS__ = {onRate: null, onHold: null};

  const PLAYER = '#bilibili-player, #bilibiliPlayer, .bpx-player-container';
  const INLINE = '.v-recommend-inline-player, .video-page-card-small, .bili-video-card';
  const CANCEL = '.bpx-player-ending-related-item-cancel';
  const HANDOFF = '.bpx-player-ctrl-setting-handoff-content input.bui-radio-input';
  const HANDOFF_PAUSE = '2';                 // 播完暂停; "0" is 自动切集
  const HANDOFF_MARK = 'btr-autoplay-handoff'; // what 播放方式 was before 「播完就停」 changed it
  const SETTLE = 1000;                       // a rate change this soon after a load is the player resetting itself
  const site = globalThis.__BTR_BILIBILI_SITE__;
  const path = () => site?.withoutLanguage(location.pathname) || location.pathname;
  const onPlayerPage = () => core.playerPage(path());

  let cfg = core.settings(), scene = 'normal', last = 0, loaded = false;
  let settleUntil = 0, ownRate = 0, ownUntil = 0, reapplied = 0, beforeStudy = 0;
  let countdown = 0, playerPoll = 0, screenDone = false, saveTimer = 0;

  const isMain = el => !!el && /^(?:video|bwp-video)$/.test(el.localName) && !!el.closest(PLAYER) && !el.closest(INLINE);
  const mainVideo = () => Array.from(document.querySelectorAll('video, bwp-video')).find(isMain) || null;
  const container = () => mainVideo()?.closest('.bpx-player-container') || null;
  const same = (a, b) => Math.abs(a - b) < 0.005;
  // Study mode with a default speed set: it decides the rate, and changes made meanwhile are not remembered.
  const studySpeed = () => core.wanted({...cfg, speedRemember: false}, scene, 0);

  /* ---------- a short hint over the video ----------
     ui-kit's toast, player variant: inside the player's picture, so it shows in fullscreen too, and one at a time
     with every other notice. Repeated presses update the one on screen instead of stacking. */
  function hint(text) {
    const ui = globalThis.__BTR_UI__;
    ui?.toast?.(text, {variant: 'player', key: 'player-tweaks', within: mainVideo()?.closest('.bpx-player-video-area')});
  }

  /* ---------- playback speed ---------- */
  function setRate(video, value) {
    const next = core.rate(value);
    if (!video || !next || same(video.playbackRate, next)) return false;
    ownRate = next; ownUntil = performance.now() + 400;
    try { video.playbackRate = next; } catch (_) { return false; }
    return true;
  }
  function remember(value) {
    const next = core.rate(value);
    if (!next || same(next, last)) return;
    last = next;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { chrome.storage.local.set({speedLast: last}).catch(() => {}); } catch (_) {} }, 300);
  }
  /** Give a (newly loaded) video the study-mode or remembered rate. */
  function applyWanted(video, announce) {
    const want = loaded && core.wanted(cfg, scene, last);
    if (!want || !video || held?.on) return; // a held → has the speed until it is let go
    if (setRate(video, want.rate) && announce && !same(want.rate, 1)) {
      hint(`${core.label(want.rate)} · ${want.why === 'study' ? '学习模式默认倍速' : '已恢复上次的倍速'}`);
    }
  }
  function onRateChange(video) {
    beginHold();                             // B 站 has just started its fast-forward: before anything shows or keeps the speed
    if (held?.on) return;
    const now = performance.now(), value = video.playbackRate;
    if (now < ownUntil && same(value, ownRate)) return;
    if (now < settleUntil) {
      // The player (or the media element's own load algorithm) put the rate back while loading.
      if (reapplied++ < 6) applyWanted(video, false);
      return;
    }
    // A change the user made: B 站's menu, our shortcut, or another tool. Study mode keeps its own default.
    if (cfg.speedRemember && !studySpeed()) remember(value);
  }
  function onKey(event) {
    if (!cfg.speedSteps) return;
    const dir = core.stepKey(event);
    if (!dir || !onPlayerPage()) return;
    const target = event.composedPath?.()[0] || event.target;
    if (target?.isContentEditable || /^(?:input|textarea|select)$/.test(target?.localName || '')) return;
    const video = mainVideo();
    if (!video) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const next = core.step(video.playbackRate, dir);
    setRate(video, next);
    if (cfg.speedRemember && !studySpeed()) remember(next);
    if (api.onRate) api.onRate(next, dir); else hint(core.label(next));
  }

  /* ---------- holding → ----------
     300 ms into a held → B 站 changes the speed, shows its own hint and, on release, puts the old speed back. That
     stays B 站's job; while it runs, the speed is the one chosen in the settings and ↑ ↓ step it. */
  const HOLD_HINT = '.bpx-player-three-playrate-hint';
  let held = null, holdNow = 0, steppedAt = 0; // holdNow: the speed last stepped to, kept while the page is open
  const holdKey = event => event.keyCode === 39 || event.keyCode === 102;
  function beginHold() {
    if (!held || held.on || !api.onHold) return;
    const video = mainVideo(), box = video?.closest('.bpx-player-container'), native = box?.querySelector(HOLD_HINT);
    if (!native || native.style.display === 'none' || box.dataset.screen === 'mini') return;
    held.on = true;
    held.rate = core.holdRate(holdNow || cfg.speedHold || video.playbackRate, held.base);
    setRate(video, held.rate);
    api.onHold({rate: held.rate, dir: 1});
  }
  function endHold() {
    if (!held) return;
    clearTimeout(held.timer);
    const was = held.on;
    held = null;
    if (was) api.onHold?.(null);
  }
  function onHoldKey(event) {
    if (held?.on && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.repeat && performance.now() - steppedAt < 260) return;
      steppedAt = performance.now();
      const dir = event.key === 'ArrowUp' ? 1 : -1, next = core.holdStep(held.rate, dir);
      if (next !== held.rate) { held.rate = holdNow = next; setRate(mainVideo(), next); }
      api.onHold?.({rate: next, dir});
      return;
    }
    if (held || event.repeat || !holdKey(event)) return;
    const video = mainVideo();
    // The timer is for a hold that changes nothing by itself: already at B 站's hold speed, so no ratechange comes.
    if (video) held = {base: video.playbackRate, rate: 0, on: false, timer: setTimeout(beginHold, 340)};
  }

  /* ---------- faster speeds in B 站's menu ----------
     Its list is one click handler that reads data-value, and it marks the current speed over every item it finds. */
  function addSpeeds(event) {
    const menu = event.target.closest?.('.bpx-player-ctrl-playbackrate')?.querySelector('.bpx-player-ctrl-playbackrate-menu');
    if (!menu || menu.dataset.btrSpeeds != null) return;
    const items = [...menu.children], sample = items.find(li => li.dataset.value === '2');
    if (!sample) return;
    menu.dataset.btrSpeeds = '';
    const rate = mainVideo()?.playbackRate;
    for (const value of core.MENU_SPEEDS) {
      if (items.some(li => Number(li.dataset.value) === value)) continue;
      const li = sample.cloneNode(false);
      li.dataset.value = value;
      li.textContent = `${value.toFixed(1)}x`;
      li.classList.toggle('bpx-state-active', same(value, rate));
      sample.before(li);
    }
  }

  /** Study mode switched on or off (or its speed changed) while a video is open. */
  function sceneChanged(wasStudy) {
    const video = mainVideo(), study = studySpeed();
    if (!video) return;
    if (study) {
      if (!wasStudy) beforeStudy = video.playbackRate;
      if (setRate(video, study.rate)) hint(`${core.label(study.rate)} · 学习模式默认倍速`);
    } else if (wasStudy) {
      const back = core.wanted(cfg, scene, last)?.rate || core.rate(beforeStudy) || 1;
      beforeStudy = 0;
      if (setRate(video, back)) hint(`${core.label(back)} · 已恢复原来的倍速`);
    }
  }

  /* ---------- autoplay ---------- */
  const hasList = () => core.listPage(path()) || !!document.querySelector('.video-pod');
  // Shown only while B 站 counts down to the next (recommended) video; hidden by an inline display:none otherwise.
  const activeCancel = () => Array.from(document.querySelectorAll(CANCEL)).find(b => b.style.display !== 'none' && b.closest('.bpx-player-ending-related-item')) || null;
  function stopCountdown() {
    clearInterval(countdown);
    if (!core.cancels(cfg, hasList())) return;
    const until = Date.now() + 8000;
    const tick = () => {
      const button = core.cancels(cfg, hasList()) && activeCancel();
      if (button) {
        clearInterval(countdown);
        button.click();
        hint('已停在这里，不自动播下一个');
      } else if (Date.now() > until) clearInterval(countdown);
    };
    countdown = setInterval(tick, 120);
    tick();
  }
  /** 「播完就停」 uses the player's own 播放方式 → 播完暂停, and puts the old choice back when it is switched off. */
  function syncHandoff() {
    const inputs = Array.from(document.querySelectorAll(HANDOFF)).filter(i => i.closest(PLAYER) && !i.closest(INLINE));
    if (!inputs.length) return false;
    const current = inputs.find(i => i.checked)?.value;
    try {
      if (cfg.autoplayMode === 'off') {
        const pause = inputs.find(i => i.value === HANDOFF_PAUSE);
        if (pause && current !== HANDOFF_PAUSE) {
          if (localStorage.getItem(HANDOFF_MARK) == null) localStorage.setItem(HANDOFF_MARK, current ?? '0');
          pause.click();
        }
      } else {
        const before = localStorage.getItem(HANDOFF_MARK);
        if (before != null) {
          localStorage.removeItem(HANDOFF_MARK);
          if (current === HANDOFF_PAUSE && before !== HANDOFF_PAUSE) inputs.find(i => i.value === before)?.click();
        }
      }
    } catch (_) {}
    return true;
  }
  // The control bar and settings menu are built a moment after the video itself starts loading, so the media
  // events come too early for them: keep looking for a while after each page change.
  function watchPlayer() {
    clearInterval(playerPoll);
    if (!loaded || !onPlayerPage()) return;
    let tries = 0;
    const tick = () => {
      if (document.hidden) return;        // the player is not being looked at: wait, without using up a try
      const handoff = syncHandoff();
      applyScreen();
      if ((handoff && (screenDone || cfg.playerDefaultMode === 'normal')) || ++tries > 75) clearInterval(playerPoll);
    };
    playerPoll = setInterval(tick, 400);
    tick();
  }

  /* ---------- default player size ---------- */
  function applyScreen() {
    if (screenDone || !loaded || cfg.playerDefaultMode === 'normal' || !onPlayerPage()) return;
    const video = mainVideo(), box = container();
    const button = box?.querySelector(cfg.playerDefaultMode === 'wide' ? '.bpx-player-ctrl-wide' : '.bpx-player-ctrl-web');
    if (!video || video.readyState < 1 || !button || !box.hasAttribute('data-screen')) return;
    screenDone = true;                       // once per page load: B 站 keeps the size across videos by itself
    if (box.getAttribute('data-screen') === 'normal') button.click();
  }

  /* ---------- wiring ---------- */
  // Media events do not bubble; capturing on the document sees them whichever element the player uses.
  const media = (type, fn) => document.addEventListener(type, event => { if (isMain(event.target)) { try { fn(event.target); } catch (_) {} } }, true);
  media('emptied', () => { settleUntil = performance.now() + 4000; reapplied = 0; });
  media('loadstart', () => { settleUntil = performance.now() + 4000; reapplied = 0; clearInterval(countdown); });
  media('loadedmetadata', video => { settleUntil = performance.now() + SETTLE; applyWanted(video, true); applyScreen(); if (loaded) syncHandoff(); });
  media('canplay', video => { applyWanted(video, false); applyScreen(); });
  media('playing', video => { applyWanted(video, false); applyScreen(); clearInterval(countdown); });
  media('ratechange', onRateChange);
  media('ended', stopCountdown);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keydown', onHoldKey, true);
  window.addEventListener('keyup', event => { if (holdKey(event)) endHold(); }, true);
  for (const type of ['blur', 'contextmenu']) window.addEventListener(type, event => { if (type !== 'blur' || event.target === window) endHold(); }, true);
  document.addEventListener('pointerover', addSpeeds, {capture: true, passive: true});

  function start() {
    loaded = true;
    const video = mainVideo();
    if (video && video.readyState >= 1) applyWanted(video, true);
    watchPlayer();
  }
  const local = chrome.storage.local.get({speedLast: 0}).then(v => { last = core.rate(v.speedLast); }).catch(() => {});
  const sync = chrome.storage.sync.get({...core.defaults, sceneMode: 'normal'}).then(v => { cfg = core.settings(v); scene = v.sceneMode; }).catch(() => {});
  // A prerendered page waits until it is shown (contract C3): no player poll, no clicks on its buttons before that.
  const whenActive = globalThis.__BTR_UI__?.whenActive || (fn => fn());
  Promise.all([local, sync]).then(() => whenActive(start));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.speedLast) { last = core.rate(changes.speedLast.newValue); return; }
    if (area !== 'sync' || !loaded || ![...core.KEYS, 'sceneMode'].some(k => changes[k])) return;
    const wasStudy = !!studySpeed(), before = cfg;
    const next = {...cfg};
    for (const k of core.KEYS) if (changes[k]) next[k] = changes[k].newValue;
    cfg = core.settings(next);
    if (changes.sceneMode) scene = changes.sceneMode.newValue;
    if (changes.sceneMode || changes.sceneStudySpeed) sceneChanged(wasStudy);
    if (cfg.speedHold !== before.speedHold) holdNow = 0;
    if (cfg.playerDefaultMode !== before.playerDefaultMode) screenDone = false;
    if (cfg.autoplayMode !== before.autoplayMode || cfg.playerDefaultMode !== before.playerDefaultMode) watchPlayer();
  });

  // B 站 moves between videos without reloading the page.
  let lastPath = location.pathname + location.search;
  function routeChanged() {
    const now = location.pathname + location.search;
    if (now === lastPath) return;
    lastPath = now;
    clearInterval(countdown);
    watchPlayer();
  }
  if (window.navigation) navigation.addEventListener('currententrychange', routeChanged);
  else window.addEventListener('popstate', routeChanged);
})();
