/* BiliThrottle r16 · 视频页「灵动控制岛 HUD」 — isolated world, loaded lazily through need('island') after idle.
 * On video, bangumi, list and festival players: when the volume changes (wheel, keys, the slider), the speed changes,
 * or the position jumps, a liquid-glass pill at the top of the picture says what changed, with rolling tabular
 * numbers, then fades. While playbackRate > 1 a compact 「2.0× 倍速中」 capsule with flowing chevrons stays under it.
 * Nothing here takes the pointer (pointer-events: none) and B 站's own controls are never touched. The wheel's own
 * volume pill (wheel-volume.js) and B 站's native .bpx-player-volume-hint step aside while this HUD is on
 * (__BTR_SLATE_HUD__.volume); B 站 has no native seek or long-press speed hint, and other toasts are left alone.
 * Setting: chrome.storage.sync slateHud (default on), only while the 场记 look is on.
 */
(function (root) {
  'use strict';
  const core = root.__BTR_ISLAND_CORE__, ui = root.__BTR_UI__;
  if (!core || !ui || root.top !== root || root.__BTR_SLATE_HUD__) return;

  const doc = root.document, html = doc.documentElement;
  const PLAYER = '.bpx-player-container';
  const INLINE = '.v-recommend-inline-player,.video-page-card-small,.bili-video-card,.bili-mini-mask';
  const WHEEL_CSS = 'btr-hud-wheel-css';
  const HIDE_MS = 1150;
  const settings = {slateHud: true, slateEnabled: true};
  let on = false, sheet = null, sheetAsk = null;
  let host = null, hud = null, speed = null, box = null, hideT = 0, leaveT = 0, speedLeaveT = 0;
  let lastVol = null, lastMute = null, lastRate = null, prev = null, gestureAt = -1e9, userRate = false, settling = 0;

  const isMain = el => !!el && /^(?:video|bwp-video)$/.test(el.localName) && !!el.closest(PLAYER) && !el.closest(INLINE);
  const reduced = () => ui.reduced?.matches || !html.hasAttribute('data-btr-slate') ? !!ui.reduced?.matches : !html.matches('[data-btr-slate~=motion]');

  /* ---------- the sheet ---------- */
  function loadSheet() {
    if (!sheetAsk) {
      sheetAsk = fetch(chrome.runtime.getURL('src/slate-hud.css')).then(async r => {
        if (!r.ok) throw Error('slate-hud.css');
        const s = new CSSStyleSheet();
        await s.replace(await r.text());
        return (sheet = s);
      });
      sheetAsk.catch(() => { sheetAsk = null; });
    }
    return sheetAsk;
  }

  const ICON = {
    vol: '<svg class="vol" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><g class="waves" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path class="w1" d="M16 9.5a3.6 3.6 0 010 5"/><path class="w2" d="M18.6 6.9a7.2 7.2 0 010 10.2"/></g><path class="x" d="M16.5 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    gauge: '<svg class="gauge" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4.6 17.5a8.5 8.5 0 1 1 14.8 0"/><path class="needle" d="M12 14.5 16.2 9" /><circle cx="12" cy="14.5" r="1.4" fill="currentColor" stroke="none"/></svg>',
    seek: '<svg class="seek" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 13a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4.5v3.6h3.6"/><path class="hand" d="M12 9.5V13l2.4 1.6"/></svg>'
  };
  const CHEV = '<span class="chev" aria-hidden="true"><svg viewBox="0 0 8 14"><path d="M1.5 1.5 6.5 7l-5 5.5"/></svg><svg viewBox="0 0 8 14"><path d="M1.5 1.5 6.5 7l-5 5.5"/></svg></span>';

  function mount(container) {
    if (host && box === container && host.isConnected) return true;
    if (!sheet) { loadSheet().then(() => { if (on) syncSpeed(currentVideo()); }, () => {}); return false; }
    host?.remove();
    box = container;
    host = doc.createElement('btr-slate-hud');
    host.setAttribute('aria-hidden', 'true');
    const sr = host.attachShadow({mode: 'closed'});
    sr.adoptedStyleSheets = [sheet];
    hud = doc.createElement('div'); hud.className = 'hud';
    hud.innerHTML = '<span class="ic">' + ICON.vol + ICON.gauge + ICON.seek + '</span><span class="body"><span class="n"></span>' +
      '<span class="track"><span class="fill"></span></span><span class="lbl"></span><span class="pos"></span></span>';
    speed = doc.createElement('div'); speed.className = 'speed';
    speed.innerHTML = CHEV + '<span class="r"></span><span class="x">倍速中</span>';
    sr.append(hud, speed);
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
    container.append(host);
    return true;
  }

  const currentVideo = () => Array.from(doc.querySelectorAll('video, bwp-video')).find(isMain) || null;

  function roll(node, text, dir) {
    const was = node.textContent;
    if (was === text) return;
    node.textContent = text;
    if (reduced() || !was) return;
    // A new number rolls in from the side it moved toward (snappy spring). Web Animations restart it without the
    // forced style flush a class toggle needs, so a fast wheel costs no layout per tick.
    node.getAnimations?.().forEach(a => a.cancel());
    node.animate?.([{opacity: .2, transform: `translateY(${dir < 0 ? -6 : 6}px)`}, {opacity: 1, transform: 'none'}],
      {duration: ui.motion?.SPRINGS.snappy.ms || 260, easing: ui.motion?.CURVE.snappy || 'ease-out'});
  }

  /** Show the pill for one change: kind 'volume' | 'speed' | 'seek'. */
  function show(video, kind, data) {
    const container = video.closest(PLAYER);
    if (!container || container.getAttribute('data-screen') === 'mini' || !mount(container)) return;
    clearTimeout(leaveT);
    hud.removeAttribute('data-leave');
    const wasKind = hud.dataset.kind;
    hud.dataset.kind = kind;
    const n = hud.querySelector('.n');
    if (kind === 'volume') {
      const v = core.volumeView(data.volume, data.muted);
      hud.toggleAttribute('data-muted', v.muted);
      hud.querySelector('.w1').style.opacity = v.icon === 'mute' ? '0' : '';
      hud.querySelector('.w2').style.opacity = v.icon === 'high' ? '' : '0';
      hud.querySelector('.x').style.opacity = v.icon === 'mute' ? '1' : '0';
      hud.querySelector('.fill').style.setProperty('--v', String(v.level / 100));
      hud.querySelector('.lbl').textContent = v.muted ? '' : '%';
      roll(n, v.text, data.dir || 0);
    } else if (kind === 'speed') {
      roll(n, core.rateLabel(data.rate), data.dir || 0);
    } else {
      hud.dataset.dir = data.delta < 0 ? 'back' : 'fwd';
      roll(n, core.seekDelta(data.delta), data.delta);
      hud.querySelector('.pos').textContent = core.clock(video.currentTime) + (video.duration > 0 ? ' / ' + core.clock(video.duration) : '');
    }
    if (wasKind !== kind) n.getAnimations?.().forEach(a => a.cancel());
    hud.setAttribute('data-on', '');
    speed.toggleAttribute('data-alone', false);
    clearTimeout(hideT);
    hideT = setTimeout(hide, HIDE_MS);
  }
  function hide() {
    if (!hud || !hud.hasAttribute('data-on')) return;
    hud.removeAttribute('data-on');
    hud.setAttribute('data-leave', '');
    leaveT = setTimeout(() => hud?.removeAttribute('data-leave'), 300);
    speed?.toggleAttribute('data-alone', true);
  }

  /* ---------- 倍速快进胶囊 ---------- */
  function syncSpeed(video) {
    const rate = video ? video.playbackRate : 1;
    const want = on && userRate && rate > 1.001 && !!video;
    if (!want) {
      if (speed?.hasAttribute('data-on')) {
        speed.removeAttribute('data-on'); speed.setAttribute('data-leave', '');
        clearTimeout(speedLeaveT); speedLeaveT = setTimeout(() => speed?.removeAttribute('data-leave'), 280);
      }
      return;
    }
    const container = video.closest(PLAYER);
    if (!container || !mount(container)) return;
    clearTimeout(speedLeaveT);
    speed.removeAttribute('data-leave');
    speed.querySelector('.r').textContent = core.rateLabel(rate);
    speed.toggleAttribute('data-alone', !hud.hasAttribute('data-on'));
    speed.setAttribute('data-on', '');
  }

  /* ---------- media events (capturing: media events do not bubble) ---------- */
  const EDITABLE = 'input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=combobox],[role=searchbox],[role=spinbutton]';
  const mark = e => {
    const path = e.composedPath ? e.composedPath() : [e.target];
    const editable = path.some(n => n.isContentEditable || n.matches?.(EDITABLE));
    if (core.playerGesture({type: e.type, key: e.key, editable, inPlayer: path.some(n => n.matches?.(PLAYER))})) gestureAt = performance.now();
  };
  for (const t of ['keydown', 'pointerdown', 'wheel']) root.addEventListener(t, mark, {capture: true, passive: true});

  const media = (type, fn) => doc.addEventListener(type, e => { if (on && isMain(e.target)) { try { fn(e.target); } catch (_) {} } }, true);
  media('volumechange', v => {
    const vol = v.volume, muted = v.muted, had = lastVol != null;
    const dir = had ? Math.sign((muted ? 0 : vol) - (lastMute ? 0 : lastVol)) : 0;
    const changed = had && (Math.abs(vol - lastVol) > 0.001 || muted !== lastMute);
    lastVol = vol; lastMute = muted;
    if (changed && performance.now() - gestureAt < 1500) show(v, 'volume', {volume: vol, muted, dir});
  });
  media('ratechange', v => {
    const rate = v.playbackRate, had = lastRate != null, dir = had ? Math.sign(rate - lastRate) : 0;
    const changed = had && Math.abs(rate - lastRate) > 0.001;
    lastRate = rate;
    if (performance.now() < settling) { syncSpeed(v); return; }
    if (changed && performance.now() - gestureAt < 1500) { userRate = true; show(v, 'speed', {rate, dir}); }
    else if (changed && rate <= 1.001) userRate = false; // back to normal on its own (hold released, next video)
    syncSpeed(v);
  });
  const sample = v => ({time: v.currentTime, duration: v.duration, at: performance.now(), paused: v.paused, rate: v.playbackRate});
  const silent = v => core.silentSeek(v.dataset.btrSilentSeek);
  // prev is the last sample taken before a seek: timeupdate does not move it while the video is seeking, and seeked
  // measures the jump against it.
  media('timeupdate', v => {
    if (v.seeking) return;
    const now = sample(v);
    // A jump without a seeked of its own shows up as the next timeupdate far from where playback should be.
    if (prev && core.seekWorth(prev, now) && performance.now() - gestureAt < 2500 && !silent(v)) show(v, 'seek', {delta: now.time - prev.time - (prev.paused ? 0 : (now.at - prev.at) / 1000 * prev.rate)});
    prev = now;
  });
  media('seeked', v => {
    const now = sample(v);
    if (prev && core.seekWorth(prev, {...now, at: prev.at}) && performance.now() - gestureAt < 2500 && !silent(v)) show(v, 'seek', {delta: now.time - prev.time});
    prev = now;
  });
  for (const t of ['loadstart', 'emptied']) media(t, v => { settling = performance.now() + 2500; prev = null; lastRate = v.playbackRate; });
  media('loadedmetadata', v => { lastVol = v.volume; lastMute = v.muted; lastRate = v.playbackRate; prev = sample(v); syncSpeed(v); });

  /* ---------- on / off ---------- */
  function wheelPill(hide) {
    let st = doc.getElementById(WHEEL_CSS);
    if (hide && !st) { st = doc.createElement('style'); st.id = WHEEL_CSS; st.textContent = 'btr-wheel-volume,html[data-btr-slate] .bpx-player-container .bpx-player-volume-hint{display:none!important}'; (doc.head || html).append(st); }
    if (!hide && st) st.remove();
  }
  function apply() {
    const next = settings.slateHud !== false && settings.slateEnabled !== false && ui.isSlate();
    if (next === on) return;
    on = next;
    root.__BTR_SLATE_HUD__.volume = on;
    wheelPill(on);
    if (on) {
      const v = currentVideo();
      if (v) { lastVol = v.volume; lastMute = v.muted; lastRate = v.playbackRate; prev = sample(v); }
      loadSheet().catch(() => {});
    } else {
      host?.remove(); host = hud = speed = null; box = null;
    }
  }
  root.__BTR_SLATE_HUD__ = {volume: false, show: (kind, data) => { const v = currentVideo(); if (on && v) show(v, kind, data || {}); }};
  try {
    chrome.storage.sync.get(settings).then(v => { Object.assign(settings, v); apply(); }).catch(() => {});
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'sync') return;
      for (const k of Object.keys(settings)) if (ch[k]) settings[k] = ch[k].newValue !== false;
      apply();
    });
  } catch (_) {}
  ui.onSlate(apply);
})(typeof globalThis !== 'undefined' ? globalThis : this);
