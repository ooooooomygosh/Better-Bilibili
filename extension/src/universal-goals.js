(function installUniversalGoals(root) {
  "use strict";

  // 让播放器多缓冲一些: the common web players stop downloading 10 to 30 seconds ahead of the
  // playhead. Where a page loads one as a global (window.Hls, window.dashjs, window.shaka,
  // window.videojs), its buffer goal is raised as it is created: a value the site set higher
  // stays, and the goals shrink with the device's memory (universal-stream-core.js
  // scaledGoals). Players bundled into the page without a global are left as they are; the
  // read-ahead (universal-readahead.js) works for them at the network level.
  const stream = root.__BTR_UNIVERSAL_STREAM__;
  const KEY = Symbol.for("btr.universal-goals");
  if (!stream || root[KEY] || typeof Proxy !== "function") return;
  const core = root.__BTR_UNIVERSAL_CORE__;
  if (core && core.isBilibiliHost(root.location && root.location.hostname)) return;
  const state = { on: true, applied: { hls: 0, dash: 0, shaka: 0, vhs: 0 } };
  root[KEY] = state;
  const goals = () => stream.scaledGoals(stream.memoryBudget(root.navigator && root.navigator.deviceMemory));
  const doc = root.document;
  if (doc) doc.addEventListener("__btr_ua_config", event => {
    try { state.on = JSON.parse(String(event.detail)).moreBuffer !== false; } catch (_error) { /* keep */ }
  });

  const wrapped = new WeakSet();
  function mark(value) { wrapped.add(value); return value; }

  // hls.js: `new Hls(config)`; a subclass (`class X extends Hls`) goes through the same trap.
  function wrapHls(Hls) {
    if (typeof Hls !== "function" || wrapped.has(Hls)) return Hls;
    return mark(new Proxy(Hls, {
      construct(target, args, newTarget) {
        if (state.on) {
          let defaults = null;
          try { defaults = target.DefaultConfig; } catch (_error) { /* an old build */ }
          args = [...args]; args[0] = stream.raiseHlsConfig(args[0], goals(), defaults); state.applied.hls += 1;
        }
        return Reflect.construct(target, args, newTarget);
      }
    }));
  }

  // dash.js: `dashjs.MediaPlayer().create()`, then `player.updateSettings(...)`.
  function patchDashPlayer(player) {
    if (!player || typeof player.updateSettings !== "function" || wrapped.has(player)) return player;
    wrapped.add(player);
    const update = player.updateSettings;
    const current = () => { try { return player.getSettings(); } catch (_error) { return null; } };
    player.updateSettings = function updateSettings(settings) {
      return update.call(this, state.on ? stream.raiseDashSettings(settings, goals(), current()) : settings);
    };
    if (state.on) { try { player.updateSettings({}); state.applied.dash += 1; } catch (_error) { /* an old dash.js */ } }
    return player;
  }
  function wrapDashFactory(MediaPlayer) {
    if (typeof MediaPlayer !== "function" || wrapped.has(MediaPlayer)) return MediaPlayer;
    return mark(new Proxy(MediaPlayer, {
      apply(target, self, args) {
        const factory = Reflect.apply(target, self, args);
        if (factory && typeof factory.create === "function" && !wrapped.has(factory)) {
          wrapped.add(factory);
          const create = factory.create;
          factory.create = function createPlayer(...rest) { return patchDashPlayer(create.apply(this, rest)); };
        }
        return factory;
      }
    }));
  }
  function patchDash(dashjs) {
    if (!dashjs || (typeof dashjs !== "object" && typeof dashjs !== "function")) return;
    try { if (dashjs.MediaPlayer) dashjs.MediaPlayer = wrapDashFactory(dashjs.MediaPlayer); } catch (_error) { /* frozen */ }
  }

  // shaka: `new shaka.Player(...)`, then `player.configure(...)`.
  function patchShakaPlayer(player) {
    if (!player || typeof player.configure !== "function" || wrapped.has(player)) return player;
    wrapped.add(player);
    const configure = player.configure;
    player.configure = function configureRaised(config, value) {
      if (!state.on) return configure.apply(this, arguments);
      if (typeof config === "string") {
        if (config === "streaming.bufferingGoal" && typeof value === "number") value = Math.max(value, goals().shaka.bufferingGoal);
        return configure.call(this, config, value);
      }
      let current = null;
      try { current = this.getConfiguration(); } catch (_error) { /* not ready */ }
      return configure.call(this, stream.raiseShakaConfig(config, goals(), current));
    };
    if (state.on) { try { player.configure({}); state.applied.shaka += 1; } catch (_error) { /* not ready */ } }
    return player;
  }
  function patchShaka(shaka) {
    if (!shaka || typeof shaka.Player !== "function" || wrapped.has(shaka.Player)) return;
    const Player = shaka.Player;
    try {
      shaka.Player = mark(new Proxy(Player, {
        construct(target, args, newTarget) { return patchShakaPlayer(Reflect.construct(target, args, newTarget)); }
      }));
    } catch (_error) { /* frozen namespace */ }
  }

  // video.js VHS: module-level goals behind getters on videojs.Vhs (videojs.Hls before 7.x).
  function patchVideojs(videojs) {
    if (!state.on || !videojs) return;
    const vhs = videojs.Vhs || videojs.Hls;
    if (!vhs || wrapped.has(vhs)) return;
    wrapped.add(vhs);
    try {
      const log = videojs.log, warn = log && log.warn;
      if (log) log.warn = () => {};   // VHS warns on every read and write of these
      try {
        const next = stream.raiseVhs({ GOAL_BUFFER_LENGTH: vhs.GOAL_BUFFER_LENGTH, MAX_GOAL_BUFFER_LENGTH: vhs.MAX_GOAL_BUFFER_LENGTH }, goals());
        vhs.MAX_GOAL_BUFFER_LENGTH = next.MAX_GOAL_BUFFER_LENGTH;
        vhs.GOAL_BUFFER_LENGTH = next.GOAL_BUFFER_LENGTH;
        state.applied.vhs += 1;
      } finally { if (log) log.warn = warn; }
    } catch (_error) { /* not this build */ }
  }

  // window.<name>: wrap what is there, and what a script assigns later.
  function trap(name, onValue) {
    const existing = Object.getOwnPropertyDescriptor(root, name);
    if (existing && !existing.configurable) return;
    let value = existing ? existing.value : undefined;
    if (existing && "value" in existing) value = onValue(value);
    else if (existing) return;   // an accessor of the page's own
    try {
      Object.defineProperty(root, name, {
        configurable: true, enumerable: true,
        get() { return value; },
        set(next) { try { value = onValue(next); } catch (_error) { value = next; } }
      });
    } catch (_error) { /* the page locked it */ }
  }
  trap("Hls", wrapHls);
  trap("dashjs", value => { patchDash(value); return value; });
  trap("shaka", value => { patchShaka(value); return value; });
  trap("videojs", value => { patchVideojs(value); return value; });
})(globalThis);
