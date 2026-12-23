/* BiliThrottle r16 · 视频页「灵动控制岛 HUD」 — isolated world, loaded lazily through need('island') after idle.
 * On video, bangumi, list and festival players: when the volume changes (wheel, keys, the slider), the speed changes,
 * or the position jumps, one liquid-glass pill at the top of the picture says what changed, with rolling tabular
 * numbers, then fades. While → is held (player-tweaks.js) the same pill stays: flowing chevrons, the speed and a small
 * ramp for ↑ ↓; it leaves with the key. At any other time nothing stays on the picture, whatever the speed.
 * Nothing here takes the pointer (pointer-events: none) and B 站's own controls are never touched. What would say the
 * same thing twice steps aside while this HUD is on: the wheel's own volume pill (wheel-volume.js), B 站's volume hint,
 * its 「倍速播放中」 bar and the 「2.0x播放」 of its Shift+1 / Shift+2. Its other notices are left alone.
 * Setting: chrome.storage.sync slateHud (default on), only while the 场记 look is on.
 */
(function (root) {
  'use strict';
  const core = root.__BTR_ISLAND_CORE__, ui = root.__BTR_UI__;
  if (!core || !ui || root.top !== root || root.__BTR_SLATE_HUD__) return;

  const doc = root.document, html = doc.documentElement;
  const PLAYER = '.bpx-player-container';
  const INLINE = '.v-recommend-inline-player,.video-page-card-small,.bili-video-card,.bili-mini-mask';
  const QUIET_CSS = 'btr-hud-quiet-css';
  const HIDE_MS = 1150;
  const settings = {slateHud: true, slateEnabled: true};
  let on = false, sheet = null, sheetAsk = null;
  let host = null, hud = null, box = null, hideT = 0, leaveT = 0, held = null, quietUntil = 0;
  let lastVol = null, lastMute = null, lastRate = null, prev = null, gestureAt = -1e9, settling = 0;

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
    gauge: '<svg class="gauge" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path class="dial" d="M5.2 18a8.6 8.6 0 1 1 13.6 0"/><path class="needle" d="M12 13V7.6"/><circle cx="12" cy="13" r="1.5" fill="currentColor" stroke="none"/></svg>',
    fast: '<svg class="fast" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7l5 5-5 5"/><path d="M11 7l5 5-5 5"/><path d="M17 7l5 5-5 5"/></svg>',
    seek: '<svg class="seek" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 13a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4.5v3.6h3.6"/><path class="hand" d="M12 9.5V13l2.4 1.6"/></svg>'
  };
  const ladder = () => root.__BTR_PLAYER_TWEAKS_CORE__?.HOLD_LADDER || []; // what ↑ ↓ step through while → is held

  function mount(container) {
    if (host && box === container && host.isConnected) return true;
    if (!sheet) { loadSheet().then(() => { if (held) onHold(held); }, () => {}); return false; }
    host?.remove();
    box = container;
    host = doc.createElement('btr-slate-hud');
    host.setAttribute('aria-hidden', 'true');
    const sr = host.attachShadow({mode: 'closed'});
    sr.adoptedStyleSheets = [sheet];
    hud = doc.createElement('div'); hud.className = 'hud';
    hud.innerHTML = '<span class="ic">' + ICON.vol + ICON.gauge + ICON.fast + ICON.seek + '</span><span class="body"><span class="n"></span>' +
      '<span class="lbl"></span><span class="track"><span class="fill"></span></span><span class="pos"></span>' +
      '<span class="ramp">' + '<i></i>'.repeat(ladder().length) + '</span></span>';
    sr.append(hud);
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

  /** Show the pill for one change: kind 'volume' | 'speed' | 'seek'. A held → keeps its speed on the picture. */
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
      const holding = data === held;
      hud.toggleAttribute('data-hold', holding);
      hud.querySelector('.needle').style.setProperty('--turn', core.gaugeTurn(data.rate) + 'deg');
      hud.querySelector('.lbl').textContent = '\u00d7';
      if (holding) hud.querySelectorAll('.ramp i').forEach((bar, i) => bar.toggleAttribute('data-lit', ladder()[i] <= data.rate));
      roll(n, core.rateLabel(data.rate).slice(0, -1), data.dir || 0);
      dropTip(container);
    } else {
      hud.dataset.dir = data.delta < 0 ? 'back' : 'fwd';
      roll(n, core.seekDelta(data.delta), data.delta);
      hud.querySelector('.pos').textContent = core.clock(video.currentTime) + (video.duration > 0 ? ' / ' + core.clock(video.duration) : '');
    }
    if (wasKind !== kind) n.getAnimations?.().forEach(a => a.cancel());
    hud.setAttribute('data-on', '');
    clearTimeout(hideT);
    if (data !== held) hideT = setTimeout(() => { if (held) show(video, 'speed', held); else hide(); }, HIDE_MS);
  }
  function hide() {
    if (!hud || !hud.hasAttribute('data-on')) return;
    hud.removeAttribute('data-on');
    hud.setAttribute('data-leave', '');
    leaveT = setTimeout(() => hud?.removeAttribute('data-leave'), 300);
  }

  /* ---------- from player-tweaks.js: a stepped speed, a held → ---------- */
  const onRate = (rate, dir) => { const v = currentVideo(); if (v) show(v, 'speed', {rate, dir}); };
  function onHold(state) {
    const video = currentVideo();
    held = on && video ? state : null;
    if (held) show(video, 'speed', held);
    else { quietUntil = performance.now() + 400; clearTimeout(hideT); hide(); } // the old speed coming back is not news
  }
  /** 「2.0x播放」 in the middle of the picture (Shift+1 / Shift+2) says what the pill already says. */
  function dropTip(container) {
    const tip = container.querySelector('.bpx-player-tooltip-item[data-name=shortcut]');
    if (tip && /^\s*[\d.]+x/.test(tip.textContent)) tip.style.display = 'none';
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
    const now = performance.now();
    if (!changed || held || now < settling || now < quietUntil) return;
    if (now - gestureAt < 1500) show(v, 'speed', {rate, dir});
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
  media('loadedmetadata', v => { lastVol = v.volume; lastMute = v.muted; lastRate = v.playbackRate; prev = sample(v); });

  /* ---------- on / off ---------- */
  function quietNative(hide) {
    let st = doc.getElementById(QUIET_CSS);
    if (hide && !st) { st = doc.createElement('style'); st.id = QUIET_CSS; st.textContent = 'btr-wheel-volume,html[data-btr-slate] .bpx-player-container .bpx-player-volume-hint,html[data-btr-slate] .bpx-player-container:not([data-screen=mini]) .bpx-player-three-playrate-hint{display:none!important}'; (doc.head || html).append(st); }
    if (!hide && st) st.remove();
  }
  function apply() {
    const next = settings.slateHud !== false && settings.slateEnabled !== false && ui.isSlate();
    if (next === on) return;
    on = next;
    root.__BTR_SLATE_HUD__.volume = on;
    quietNative(on);
    const tweaks = root.__BTR_PLAYER_TWEAKS__;
    if (tweaks) Object.assign(tweaks, on ? {onRate, onHold} : {onRate: null, onHold: null});
    if (on) {
      const v = currentVideo();
      if (v) { lastVol = v.volume; lastMute = v.muted; lastRate = v.playbackRate; prev = sample(v); }
      loadSheet().catch(() => {});
    } else {
      host?.remove(); host = hud = null; box = held = null;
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
