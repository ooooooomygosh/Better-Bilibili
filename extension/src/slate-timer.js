/* BiliThrottle r16 · 观影专注计时器 — isolated world, loaded lazily through need('island') after idle.
 * A minimal breathing glass countdown pill beside the floating capsule header (⏱ 24:59): click to pause / resume,
 * the small × (or a right click) ends it. Started from Spotlight (「番茄钟 25 分钟」) or __BTR_SLATE_TIMER__.
 * One timer for every tab: the state lives in chrome.storage.local 'slateFocusTimer' as absolute times, so each tab
 * only draws it and a tab opened later shows the same countdown. When it ends, the tab in front shows a warm
 * Dynamic-Island card: 「本次观影 25 分钟结束，起来活动一下吧」 with 「再看 5 分钟」 / 「知道了」.
 * API: __BTR_SLATE_TIMER__ {start(min), pause(), resume(), reset(), stop(), extend(min), state()}.
 */
(function (root) {
  'use strict';
  const core = root.__BTR_ISLAND_CORE__, ui = root.__BTR_UI__;
  if (!core || !ui || root.top !== root || root.__BTR_SLATE_TIMER__) return;

  const doc = root.document, html = doc.documentElement;
  const KEY = core.TIMER_KEY;
  const alive = () => { try { return !!chrome.runtime?.id; } catch (_) { return false; } };
  let state = core.normalizeTimer(null), host = null, pill = null, card = null, tick = 0, placeT = 0, enabled = true;
  // The `end` of the finished run whose card this tab is showing (0: none). Our own storage write comes back through
  // onChanged with announced=true; this keeps the card up until the user acts or the timer is stopped / restarted elsewhere.
  let shownEnd = 0, claiming = false;

  const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.pill{position:fixed;z-index:1003;top:calc(var(--sl-dock-top,16px) + var(--sl-dock-pad,6px) + (var(--sl-dock-item,44px) - 36px) / 2);display:flex;align-items:center;height:36px;
  border-radius:var(--sl-r-full,999px);color:var(--sl-ink,#141620);font:600 13px/18px var(--sl-sans,system-ui,-apple-system,"PingFang SC",sans-serif);
  font-variant-numeric:tabular-nums;letter-spacing:.01em;
  background:var(--sl-g-tint-3,rgba(251,252,255,.72));-webkit-backdrop-filter:var(--sl-g-filter-3,blur(24px) saturate(180%));backdrop-filter:var(--sl-g-filter-3,blur(24px) saturate(180%));
  box-shadow:var(--sl-g-rim,inset 0 .5px 0 #fff),var(--sl-g-glow,inset 0 0 12px rgba(255,255,255,.42)),0 0 0 .5px rgba(30,44,80,.12),0 10px 26px -12px rgba(30,44,80,.38);
  opacity:0;transform:scale(.8) translateX(10px);transform-origin:100% 50%;pointer-events:none;
  transition:opacity var(--sl-dur-fade,200ms) var(--sl-ease-fade,ease-out),transform var(--sl-dur-soft,420ms) var(--sl-spring-soft,cubic-bezier(.2,.9,.25,1.05))}
.pill[data-on]{opacity:1;transform:none;pointer-events:auto}
/* pages without the capsule (search, 热门 …): B 站's own header controls sit top right, so the pill rests bottom right */
.pill[data-bottom]{top:auto;bottom:24px;transform-origin:100% 100%}
.card[data-bottom]{top:auto;bottom:72px;transform-origin:calc(100% - 40px) 100%}
.pill button{all:unset;box-sizing:border-box;cursor:pointer;-webkit-tap-highlight-color:transparent}
.pill .main{display:flex;align-items:center;gap:7px;height:36px;padding:0 6px 0 11px;border-radius:inherit;transition:background-color 120ms ease}
.pill .main:hover{background:var(--sl-state-hover,rgba(20,20,22,.06))}
.pill .main:active{transform:scale(.97)}
.pill button:focus-visible{outline:2px solid color-mix(in oklab,var(--sl-ink,#141416) 80%,transparent);outline-offset:2px}
.ring{width:18px;height:18px;flex:none;transform:rotate(-90deg)}
.ring circle{fill:none;stroke-width:2.2}
.ring .t{stroke:var(--sl-rule,rgba(20,20,22,.12))}
.ring .b{stroke:var(--sl-amb-accent,var(--sl-pink,#fb7299));stroke-linecap:round;stroke-dasharray:44;stroke-dashoffset:calc(44 * var(--p,0));transition:stroke-dashoffset 900ms linear}
.pill[data-paused] .ring .b{stroke:var(--sl-ink-3,#5b6071)}
.pill[data-paused] .time{color:var(--sl-ink-3,#5b6071)}
.time{min-width:5ch;text-align:center}
.pill .x{display:grid;place-items:center;width:24px;height:24px;margin-right:6px;border-radius:50%;color:var(--sl-ink-3,#5b6071);opacity:0;transform:scale(.8);
  transition:opacity var(--sl-dur-fade,200ms) var(--sl-ease-fade,ease-out),transform var(--sl-dur-snappy,240ms) var(--sl-spring-snappy,ease-out),background-color var(--sl-dur-fade,200ms) var(--sl-ease-fade,ease-out)}
.pill:hover .x,.pill .x:focus-visible,.pill[data-paused] .x{opacity:1;transform:none}
.pill .x:hover{background:var(--sl-state-hover,rgba(20,20,22,.06));color:var(--sl-ink,#141620)}
.pill .x svg{width:12px;height:12px}
.pill[data-breath] .ring{animation:btr-timer-breath 4.2s ease-in-out infinite}
@keyframes btr-timer-breath{0%,100%{opacity:.78;transform:rotate(-90deg) scale(1)}50%{opacity:1;transform:rotate(-90deg) scale(1.08)}}
/* completion card: a Dynamic-Island shape that grows out of the pill */
.card{position:fixed;z-index:1004;top:calc(var(--sl-dock-top,16px) + var(--sl-dock-h,56px) + 10px);width:min(372px,calc(100vw - 32px));padding:16px 16px 14px;
  border-radius:26px;color:var(--sl-ink,#141620);font:400 14px/22px var(--sl-sans,system-ui,sans-serif);
  background:var(--sl-g-tint-3,rgba(251,252,255,.72));-webkit-backdrop-filter:var(--sl-g-filter-3,blur(28px) saturate(180%));backdrop-filter:var(--sl-g-filter-3,blur(28px) saturate(180%));
  box-shadow:var(--sl-g-rim,inset 0 1px 0 #fff),var(--sl-g-glow,inset 0 0 12px rgba(255,255,255,.42)),0 0 0 .5px rgba(30,44,80,.12),var(--sl-g-shadow-3,0 24px 48px -20px rgba(20,20,22,.3));
  opacity:0;transform:scale(.72) translateY(-14px);transform-origin:calc(100% - 40px) 0;pointer-events:none;
  transition:opacity var(--sl-dur-fade,200ms) var(--sl-ease-fade,ease-out),transform var(--sl-dur-soft,420ms) var(--sl-spring-soft,cubic-bezier(.2,.9,.25,1.05))}
.card[data-on]{opacity:1;transform:none;pointer-events:auto}
.card .head{display:flex;gap:12px;align-items:flex-start}
.card .badge{flex:none;width:38px;height:38px;border-radius:50%;display:grid;place-items:center;color:#fff;
  background:var(--sl-amb-accent,var(--sl-pink,#fb7299));box-shadow:inset 0 .5px 0 rgba(255,255,255,.4)}
.card .badge svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.card b{display:block;font-size:15px;font-weight:600;line-height:21px;letter-spacing:-.01em}
.card p{margin:2px 0 0;color:var(--sl-ink-2,#464b5b);font-size:13px;line-height:19px}
.card .acts{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}
.card button{all:unset;box-sizing:border-box;height:32px;padding:0 14px;border-radius:var(--sl-r-full,999px);cursor:pointer;font:500 13px/32px var(--sl-sans,system-ui,sans-serif);
  color:var(--sl-ink,#141620);background:var(--sl-state-hover,rgba(20,20,22,.06));
  transition:background-color var(--sl-dur-fade,200ms) var(--sl-ease-fade,ease-out),transform var(--sl-dur-snappy,240ms) var(--sl-spring-snappy,ease-out)}
.card button:hover{background:var(--sl-state-press,rgba(20,20,22,.1))}
.card button:active{transform:scale(var(--sl-scale-press,.97));transition-duration:var(--sl-dur-press,90ms)}
.card button.primary{color:var(--sl-paper,#fff);background:var(--sl-ink,#141620)}
.card button:focus-visible{outline:2px solid color-mix(in oklab,var(--sl-ink,#141416) 80%,transparent);outline-offset:2px}
@media (prefers-reduced-motion:reduce){.pill,.card{transition:opacity 160ms linear;transform:none}.pill[data-breath] .ring{animation:none}.ring .b{transition:none}}
@media (prefers-reduced-transparency:reduce),(prefers-contrast:more){.pill,.card{-webkit-backdrop-filter:none;backdrop-filter:none;background:var(--sl-paper,#f6f4ef)}}
@media (forced-colors:active){.pill,.card{border:1px solid CanvasText;background:Canvas;color:CanvasText}}
`;

  function mount() {
    if (host) return;
    host = doc.createElement('btr-slate-timer'); host.dataset.btrFlowOwned = '';
    const sr = host.attachShadow({mode: 'open'});
    sr.innerHTML = '<style>' + CSS + '</style>' +
      '<div class="pill" role="group" aria-label="观影专注计时"><button type="button" class="main"><svg class="ring" viewBox="0 0 18 18" aria-hidden="true"><circle class="t" cx="9" cy="9" r="7"/><circle class="b" cx="9" cy="9" r="7"/></svg>' +
      '<span class="time">00:00</span></button><button type="button" class="x" aria-label="结束计时" title="结束计时"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7m0-7l-7 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div>' +
      '<div class="card" role="alertdialog" aria-label="观影计时结束"><div class="head"><span class="badge"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 1.5M9.5 3h5"/></svg></span>' +
      '<div><b class="ct"></b><p>眼睛和肩颈也需要休息一会儿。</p></div></div><div class="acts"><button type="button" class="more">再看 5 分钟</button><button type="button" class="ok primary">知道了</button></div></div>';
    pill = sr.querySelector('.pill'); card = sr.querySelector('.card');
    pill.querySelector('.main').addEventListener('click', () => save(core.timerClick(state)));
    pill.querySelector('.x').addEventListener('click', () => save(core.stopTimer(state)));
    pill.addEventListener('contextmenu', e => { e.preventDefault(); save(core.stopTimer(state)); });
    card.querySelector('.more').addEventListener('click', () => save(core.extendTimer(5)));
    card.querySelector('.ok').addEventListener('click', () => save(core.stopTimer(state)));
    html.append(host);
  }

  /* ---------- where the pill sits: just left of the capsule on home and video pages, else top right ---------- */
  let placed = '';
  function place() {
    if (!pill) return;
    const slot = doc.getElementById('btr-quick-slot');
    const r = slot && !slot.hidden && getComputedStyle(slot).display !== 'none' ? slot.getBoundingClientRect() : null;
    // Home: the capsule is centred, the pill sits just left of it. Video page: the capsule starts at the left edge,
    // so the pill sits just right of it instead.
    let right = '16px', left = '';
    const bottom = !(r && r.width > 0);
    if (!bottom) {
      if (r.left >= 130) right = Math.round(root.innerWidth - r.left + 10) + 'px';
      else { left = Math.round(r.right + 10) + 'px'; right = 'auto'; }
    }
    const key = left + '|' + right + '|' + bottom;
    if (key === placed) return;
    const moved = !!placed && pill.hasAttribute('data-on');
    placed = key;
    const apply = () => {
      pill.style.right = right; pill.style.left = left;
      pill.toggleAttribute('data-bottom', bottom); card.toggleAttribute('data-bottom', bottom);
      if (left) { card.style.left = left; card.style.right = 'auto'; } else { card.style.right = right; card.style.left = ''; }
    };
    // A shown pill glides to its new place (FLIP on translate: composited, no animated right/left).
    if (moved && ui.motion) ui.motion.flip([pill], apply); else apply();
  }

  function save(next) {
    state = next;
    if (alive()) chrome.storage.local.set({[KEY]: next}).catch(() => {});
    draw();
  }

  function draw() {
    const now = Date.now();
    state = core.normalizeTimer(state, now);
    const active = enabled && state.status !== 'idle' && ui.isSlate();
    if (!active) {
      if (pill) { pill.removeAttribute('data-on'); card.removeAttribute('data-on'); }
      clearTimeout(tick);
      clearInterval(placeT); placeT = 0;
      if (state.status === 'idle') shownEnd = 0;
      return;
    }
    if (!placeT) placeT = setInterval(() => { if (pill?.hasAttribute('data-on') || card?.hasAttribute('data-on')) { placed = ''; place(); } }, 1000);
    if (state.status !== 'done' || state.end !== shownEnd) shownEnd = 0;
    mount();
    placed = ''; place();
    const left = core.timerLeft(state, now);
    pill.toggleAttribute('data-paused', state.status === 'paused');
    pill.toggleAttribute('data-breath', state.status === 'running');
    const text = state.status === 'done' ? '00:00' : core.countdown(left);
    const time = pill.querySelector('.time');
    if (time.textContent !== text) time.textContent = text;
    pill.style.setProperty('--p', core.timerProgress(state, now).toFixed(4));
    const main = pill.querySelector('.main');
    main.setAttribute('aria-label', state.status === 'paused' ? '专注计时已暂停，剩 ' + text + '，点击继续' : '专注计时剩余 ' + text + '，点击暂停');
    main.title = state.status === 'paused' ? '点击继续 · 右键结束' : '点击暂停 · 右键结束';
    if (state.status === 'done') done();
    else { pill.setAttribute('data-on', ''); card.removeAttribute('data-on'); }
    clearTimeout(tick);
    if (state.status === 'running') tick = setTimeout(draw, 1000 - (Date.now() % 1000) + 20);
  }

  /* One tab announces the end, once. The announcement is claimed with a re-read-then-write of the stored state, so two
   * visible windows cannot both alert; the tab that claimed it keeps its card until the user acts. */
  function done() {
    pill.removeAttribute('data-on');
    if (shownEnd && shownEnd === state.end) { showCard(); return; }
    card.removeAttribute('data-on');
    if (state.announced || claiming || doc.visibilityState !== 'visible' || !alive()) return;
    claiming = true;
    const end = state.end;
    chrome.storage.local.get({[KEY]: null}).then(v => {
      claiming = false;
      const cur = core.normalizeTimer(v[KEY]);
      if (cur.status !== 'done' || cur.end !== end) { state = cur; draw(); return; }
      if (v[KEY]?.announced) { state = {...cur, announced: true}; draw(); return; }
      state = {...cur, announced: true};
      shownEnd = end;
      chrome.storage.local.set({[KEY]: state}).catch(() => {});
      draw();
    }).catch(() => { claiming = false; });
  }
  function showCard() {
    card.querySelector('.ct').textContent = '本次观影 ' + state.minutes + ' 分钟结束，起来活动一下吧';
    if (card.hasAttribute('data-on')) return;
    card.setAttribute('data-on', '');
    // Never take focus from a comment box or any field the user is in: Space / Enter would press 「再看 5 分钟」.
    setTimeout(() => { const a = doc.activeElement; if (!a || a === doc.body || a === html) card.querySelector('.more').focus({preventScroll: true, focusVisible: true}); }, 60);
  }

  function read() {
    if (!alive()) return;
    chrome.storage.local.get({[KEY]: null}).then(v => { state = core.normalizeTimer(v[KEY]); if (v[KEY]?.announced) state.announced = true; draw(); }).catch(() => {});
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ch[KEY]) { state = core.normalizeTimer(ch[KEY].newValue); if (ch[KEY].newValue?.announced) state.announced = true; draw(); }
      if (area === 'sync' && ch.slateEnabled) { enabled = ch.slateEnabled.newValue !== false; draw(); }
    });
    chrome.storage.sync.get({slateEnabled: true}).then(v => { enabled = v.slateEnabled !== false; draw(); }).catch(() => {});
  } catch (_) {}
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') read(); });
  root.addEventListener('resize', () => { placed = ''; place(); }, {passive: true});
  // The capsule can arrive or change width after this script: draw() runs a 1 s follow-up only while a timer is active.
  ui.onSlate(draw);
  read();

  root.__BTR_SLATE_TIMER__ = Object.freeze({
    start(min = 25) { save(core.startTimer(min)); return state; },
    pause() { save(core.pauseTimer(state)); return state; },
    resume() { save(core.resumeTimer(state)); return state; },
    reset() { save(core.resetTimer(state)); return state; },
    stop() { save(core.stopTimer(state)); return state; },
    extend(min = 5) { save(core.extendTimer(min)); return state; },
    state: () => core.normalizeTimer(state)
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
