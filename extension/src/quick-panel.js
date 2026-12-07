/* BiliThrottle quick panel — isolated world, top frame of every B 站 page.
 * One floating button opens a small panel with the switches people actually reach for:
 * 刹车 (watch limits) · 首页 (modes, block lists, cards) · 净化 (ads elsewhere) · 播放 (空降助手, scenes,
 * autoplay and speed, the AI 助手 entry, comments, the clean link) · 油门 (load acceleration only). Settings go to
 * chrome.storage.sync; watch-limit settings go through the service worker so the
 * self-discipline lock can hold back changes that loosen them.
 */
(function () {
  'use strict';
  const home = globalThis.__BTR_HOME_CORE__, focus = globalThis.__BTR_FOCUS_CORE__, ui = globalThis.__BTR_UI__;
  const filt = globalThis.__BTR_FILTER_CORE__, clean = globalThis.__BTR_CLEAN_CORE__, sbc = globalThis.__BTR_SB_CORE__;
  if (!home || !focus || !ui || !filt || !clean || !sbc || window.top !== window || globalThis.__BTR_QUICK__) return;

  const VERSION = chrome.runtime.getManifest().version;
  const scene = globalThis.__BTR_SCENE_CORE__;
  const PLAY = {commentLocation: true, sceneStudyComments: false, enabled: true, mode: 'auto', strategy: 'auto', liveEnabled: false, episodeEnabled: true, quickFab: true,
    aiEnabled: false, autoplayMode: 'native', speedRemember: false};
  const DEFAULTS = {...home.defaults, ...focus.defaults, ...filt.defaults, ...clean.defaults, ...sbc.defaults, ...PLAY};
  const norm = raw => ({...raw, ...home.settings(raw), ...focus.settings(raw), ...filt.settings(raw), ...clean.settings(raw), ...sbc.settings(raw)});
  const FOCUS_KEYS = new Set(Object.keys(focus.defaults));
  const RELOAD_KEYS = new Set(['enabled', 'liveEnabled']); // Player hooks are installed at page start.
  const PRESETS = [
    {name: '自律', hint: '每 5 小时 45 分 · 每周 5 小时', v: {focusWindowMinutes: 45, focusWeeklyHours: 5, focusWindowVideos: 0, focusSessionMinutes: 25, focusBreakMinutes: 5}},
    {name: '适中', hint: '每 5 小时 90 分 · 每周 10 小时', v: {focusWindowMinutes: 90, focusWeeklyHours: 10, focusWindowVideos: 0, focusSessionMinutes: 25, focusBreakMinutes: 5}},
    {name: '放纵', hint: '每 5 小时 3 小时 · 每周 20 小时', v: {focusWindowMinutes: 180, focusWeeklyHours: 20, focusWindowVideos: 0, focusSessionMinutes: 50, focusBreakMinutes: 10}}
  ];
  const {EASE, MOTION} = ui;
  const reduced = ui.reduced;
  const isHome = () => location.hostname === 'www.bilibili.com' && /^\/(?:index\.html)?$/.test(location.pathname);
  // The overseas homepage (/zh-Hans …) has no 换一换: B 站 itself keeps appending cards to the grid.
  const isOverseasHome = () => isHome() && !!document.querySelector('.recommended-container_overseas');
  const isPlayer = () => /\/(?:video|bangumi\/play|list|medialist|festival|cheese\/play)\//.test(location.pathname) || location.hostname === 'live.bilibili.com';

  let s = {...DEFAULTS}, usage = null, lock = {locked: false}, host = null, shadow = null, fab = null, panel = null, tab = '', open = false, posY = null;
  let controls = [], structure = '', meterSeen = new Map();

  const CSS = `
:host{all:initial}
${ui.scoped('.root')}
*{box-sizing:border-box;margin:0}
[hidden]{display:none!important}
.root{--bg:var(--btr-bg);--fg:var(--btr-text1);--muted:var(--btr-text2);--line:var(--btr-line);--soft:var(--btr-soft);--soft2:var(--btr-soft2);--accent:var(--btr-brand);--fill:var(--btr-brand-fill);--accent-text:var(--btr-brand-text);
  font:14px/1.5 var(--btr-font);color:var(--fg)}
.fab{position:fixed;right:22px;z-index:2147483000;width:44px;height:44px;border:1px solid var(--line);padding:0;border-radius:50%;cursor:pointer;display:grid;place-items:center;
  background:var(--bg);color:var(--accent-text);box-shadow:0 5px 15px #0002;touch-action:none;
  transition:transform var(--btr-fast) var(--btr-ease),box-shadow var(--btr-fast) ease}
.fab:hover{background:var(--btr-brand-soft);box-shadow:0 6px 16px #0003}
.fab:active{transform:scale(.96)}
.fab:focus-visible{outline:3px solid var(--btr-brand-ring);outline-offset:3px}
.fab.dragging{transition:none;cursor:grabbing}
.fab svg.icon{width:23px;height:23px}
.fab .ring{position:absolute;inset:-1px;width:44px;height:44px;transform:rotate(-90deg);pointer-events:none}
.fab .ring circle{fill:none;stroke-width:2.5}
.fab .ring .track{stroke:var(--btr-brand-soft)}
.fab .ring .bar{stroke:var(--accent);stroke-linecap:round;transition:stroke-dashoffset .6s var(--btr-ease)}
.fab .ring.full .bar{stroke:var(--btr-danger)}
.fab.pulse::after{content:"";position:absolute;inset:0;border:1px solid var(--accent);border-radius:50%;animation:pulse 1.8s ease-out infinite}
@keyframes pulse{to{transform:scale(1.45);opacity:0}}
.tip{position:fixed;right:84px;z-index:2147483000;max-width:240px;padding:12px 14px;border-radius:14px;background:var(--bg);color:var(--fg);box-shadow:0 10px 30px rgba(0,0,0,.18);
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.tip b{display:block;margin-bottom:2px}
.tip p{color:var(--muted);font-size:12px}
.tip button{margin-top:8px;border:0;border-radius:999px;padding:4px 12px;background:var(--fill);color:#fff;font:inherit;font-size:12px;cursor:pointer}
.tip::after{content:"";position:absolute;right:-6px;top:50%;width:12px;height:12px;background:inherit;transform:translateY(-50%) rotate(45deg);border-radius:2px}
.panel:focus{outline:none}
.panel{position:fixed;right:22px;z-index:var(--btr-panel-z,1001);width:384px;max-width:calc(100vw - 24px);max-height:min(650px,calc(100dvh - 32px));display:flex;flex-direction:column;
  border:1px solid var(--line);border-radius:var(--btr-r-lg);background:var(--bg);box-shadow:var(--btr-shadow);
  transform-origin:100% 100%;overflow:hidden}
.head{display:flex;align-items:center;gap:10px;padding:14px 16px 10px}
.logo{width:32px;height:32px;border-radius:var(--btr-r-sm);display:grid;place-items:center;background:var(--btr-brand-soft);color:var(--accent-text);flex:none}
.logo svg{width:20px;height:20px}
.head h2{display:flex;align-items:baseline;gap:8px;font-size:16px;font-weight:680;line-height:1.2}
.head small{color:var(--muted);font-size:12px;font-weight:400}
.x{margin-left:auto;width:32px;height:32px;border:0;border-radius:var(--btr-r-sm);background:transparent;color:var(--muted);cursor:pointer;font-size:18px;line-height:1;transition:background-color var(--btr-fast) ease}
.x:hover{background:var(--soft)}
.tabs{position:relative;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));margin:0 16px 5px;border-bottom:1px solid var(--line)}
.tabs button{position:relative;z-index:1;min-height:38px;border:0;background:transparent;color:var(--muted);font:inherit;font-weight:540;padding:6px 0;border-radius:var(--btr-r-sm);cursor:pointer;transition:color var(--btr-mid) ease}
.tabs button:hover{background:var(--soft)}
.tabs button[aria-selected=true]{color:var(--accent-text);font-weight:680}
.tabs button:focus-visible{outline-offset:-3px}
.tabs .slider{position:absolute;z-index:2;pointer-events:none;bottom:-1px;left:0;width:20%;height:2px;transition:transform var(--btr-mid) var(--btr-ease)}
.tabs .slider::after{content:"";display:block;width:50%;height:100%;margin:auto;border-radius:2px;background:var(--accent)}
.body{overflow:auto;padding:6px 16px 10px;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--btr-line2) transparent;flex:1 1 auto;min-height:0}
.page{animation:page var(--btr-mid) var(--btr-ease)}
@keyframes page{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.lead{color:var(--muted);font-size:12px;margin:6px 2px 10px}
.row{display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}
.row .t{flex:1;min-width:0}
.row .t b{display:block;font-weight:600}
.row .t span{display:block;color:var(--muted);font-size:12px;line-height:1.45}
.group{margin:4px 0 10px;padding:2px 12px;border:1px solid var(--line);border-radius:var(--btr-r-md);background:var(--btr-bg2);transition:opacity var(--btr-mid) ease}
.group.off>:not(.offhint){opacity:.45}
.group[inert]{cursor:not-allowed}
.offhint{display:flex;gap:6px;align-items:center;padding:8px 2px 2px;color:var(--muted);font-size:12px}
.switch{position:relative;flex:none;width:40px;height:23px}
.switch input{position:absolute;inset:0;margin:0;opacity:0;cursor:pointer;z-index:1}
.switch i{position:absolute;inset:0;border-radius:999px;background:var(--btr-line2);transition:background-color var(--btr-mid) ease}
.switch i::after{content:"";position:absolute;top:3px;left:3px;width:17px;height:17px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform var(--btr-mid) var(--btr-ease)}
.switch input:checked+i{background:var(--fill)}
.switch input:checked+i::after{transform:translateX(17px)}
.switch input:focus-visible+i{outline:2px solid var(--fill);outline-offset:2px}
.seg{position:relative;display:flex;gap:2px;padding:2px;border-radius:10px;background:var(--soft2);flex:none}
.seg .thumb{position:absolute;top:2px;bottom:2px;left:0;width:0;border-radius:8px;background:var(--btr-bg);box-shadow:0 1px 3px rgba(0,0,0,.12);pointer-events:none;opacity:0}
.seg .thumb.ready{transition:transform var(--btr-mid) var(--btr-ease),width var(--btr-mid) var(--btr-ease)}
.seg button{position:relative;z-index:1;border:0;background:transparent;color:var(--muted);font:inherit;font-size:12px;padding:3px 9px;border-radius:8px;cursor:pointer;transition:color var(--btr-fast) ease}
.seg button[aria-pressed=true]{color:var(--fg)}
.row.stack{flex-wrap:wrap;gap:8px}.row.stack .t{flex-basis:100%}.row.stack .seg{flex:1}.row.stack .seg button{flex:1}
.seg button:hover{color:var(--fg)}
.meter{padding:10px 2px 4px}
.meter .h{display:flex;justify-content:space-between;font-size:12px;color:var(--muted)}
.meter .h b{color:var(--fg);font-variant-numeric:tabular-nums}
.meter .track{height:7px;margin:6px 0 4px;border-radius:999px;background:var(--soft2);overflow:hidden}
.meter .track i{display:block;height:100%;width:100%;border-radius:inherit;background:var(--accent);transform-origin:0 50%;transform:scaleX(0);transition:transform .6s var(--btr-ease)}
.meter .track i.full{background:var(--btr-danger)}
.meter small{color:var(--muted);font-size:12px}
.presets{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0 6px}
.presets button{border:1px solid var(--line);background:var(--btr-bg);color:var(--fg);font:inherit;border-radius:12px;padding:8px 4px 6px;cursor:pointer;text-align:center;transition:border-color var(--btr-fast) ease,background-color var(--btr-fast) ease,transform var(--btr-fast) ease}
.presets button:hover{border-color:var(--accent)}
.presets button:active{transform:scale(.97)}
.presets button[aria-pressed=true]{border-color:var(--fill);background:var(--btr-brand-soft);color:var(--accent-text)}
.presets b{display:block;font-size:13px}
.presets span{display:block;font-size:12px;color:var(--muted);line-height:1.35;margin-top:2px}
.wide{width:100%;margin:8px 0 4px;border:0;border-radius:12px;padding:9px;background:var(--soft);color:var(--fg);font:inherit;font-weight:600;cursor:pointer;transition:background-color var(--btr-fast) ease}
.wide:hover{background:var(--soft2)}
.lock{margin:4px 0 10px;padding:10px 12px;border-radius:14px;background:var(--btr-brand-soft);color:var(--fg)}
.lock>b{display:flex;align-items:center;gap:6px}
.lock p{color:var(--muted);font-size:12px;margin-top:2px}
.lock ul{list-style:none;padding:0;margin:8px 0 0;display:grid;gap:6px}
.lock li{display:flex;align-items:center;gap:8px;font-size:12px}
.lock li span{flex:1;min-width:0}
.lock li small{display:block;color:var(--muted)}
.lock .mini{border:1px solid var(--line);background:var(--btr-bg);color:var(--fg);font:inherit;font-size:12px;border-radius:8px;padding:2px 8px;cursor:pointer}
.lock .mini:hover{border-color:var(--accent)}
.lock form{display:flex;gap:6px;margin-top:8px}
.lock input{flex:1;min-width:0;border:1px solid var(--line);border-radius:8px;padding:5px 8px;background:var(--btr-bg);color:var(--fg);font:inherit;font-size:12px}
.lock input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--btr-brand-soft)}
.lock .pwerr{margin:6px 0 0;font-size:12px;color:var(--btr-danger)}.lock .pwerr[hidden]{display:none}
.lock input[aria-invalid]{border-color:var(--btr-danger)}
.lock form button{border:0;border-radius:8px;padding:5px 10px;background:var(--fill);color:#fff;font:inherit;font-size:12px;cursor:pointer}
.modes{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:2px 0 10px}
.modes button{display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;border:1.5px solid var(--line);background:var(--btr-bg);color:var(--fg);font:inherit;border-radius:14px;padding:10px 12px;cursor:pointer;transition:border-color var(--btr-fast) ease,background-color var(--btr-fast) ease,transform var(--btr-fast) ease}
.modes button:hover{border-color:var(--accent)}.modes button:active{transform:scale(.98)}
.modes button[aria-checked=true]{border-color:var(--fill);background:var(--btr-brand-soft)}
.modes b{font-size:13px}.modes button[aria-checked=true] b{color:var(--accent-text)}
.modes span{font-size:12px;color:var(--muted);line-height:1.4}
.sub{margin:12px 2px 4px;font-size:12px;font-weight:600;color:var(--muted)}
.chips{padding:8px 2px 4px}
.chips .add{display:flex;gap:6px;margin:8px 0 6px}
.chips input{flex:1;min-width:0;border:1px solid var(--line);border-radius:8px;padding:5px 8px;background:var(--btr-bg);color:var(--fg);font:inherit;font-size:12px}
.chips input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--btr-brand-soft)}
.chips .add button{border:0;border-radius:8px;padding:5px 10px;background:var(--fill);color:#fff;font:inherit;font-size:12px;cursor:pointer}
.chips ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px;max-height:118px;overflow:auto}
.chips li{display:inline-flex;align-items:center;gap:2px;max-width:100%;padding:2px 4px 2px 10px;border-radius:999px;background:var(--btr-bg);border:1px solid var(--line);font-size:12px}
.chips li span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chips li button{border:0;background:transparent;color:var(--muted);font:14px/1 sans-serif;width:18px;height:18px;border-radius:50%;cursor:pointer;padding:0}
.chips li button:hover{background:var(--soft2);color:var(--fg)}
.chips .empty{color:var(--muted);font-size:12px;padding:2px 0 4px}
.chips .more{border:0;background:transparent;color:var(--accent-text);font:inherit;font-size:12px;cursor:pointer;padding:6px 0 0}
.row .act{flex:none;border:1px solid var(--btr-line2);border-radius:8px;padding:4px 12px;background:var(--btr-bg);color:var(--fg);font:inherit;font-size:12px;font-weight:600;cursor:pointer;transition:border-color var(--btr-fast) ease,background-color var(--btr-fast) ease}
.row .act:hover{border-color:var(--accent)}
.note .act{margin-left:6px;border:0;background:transparent;color:var(--accent-text);font:inherit;font-size:12px;font-weight:600;cursor:pointer;padding:0}
.num{flex:none;display:flex;align-items:center;gap:6px;color:var(--muted);font-size:12px}
.num input{width:58px;border:1px solid var(--btr-line2);border-radius:8px;padding:4px 6px;background:var(--btr-bg);color:var(--fg);font:inherit;font-size:13px;text-align:right;font-variant-numeric:tabular-nums;outline:none}
.num input:focus{border-color:var(--fill);box-shadow:0 0 0 3px var(--btr-brand-soft)}
.num input::-webkit-inner-spin-button{display:none}
.modes button:disabled{opacity:.45;cursor:default;border-color:var(--line)}.modes button:disabled:active{transform:none}
.note.warn{background:var(--btr-warn-bg);color:var(--btr-warn-fg)}
.note{margin:6px 2px 10px;padding:8px 10px;border-radius:10px;background:var(--soft);color:var(--muted);font-size:12px;line-height:1.5}
.foot{display:flex;gap:4px;align-items:center;padding:8px 12px 12px;border-top:1px solid var(--line)}
.foot button{border:0;background:transparent;color:var(--muted);font:inherit;font-size:12px;padding:5px 8px;border-radius:8px;cursor:pointer;transition:background-color var(--btr-fast) ease,color var(--btr-fast) ease}
.foot button:hover{background:var(--soft);color:var(--fg)}
.foot .grow{flex:1}
.root button:focus-visible{outline:2px solid var(--btr-brand-ring);outline-offset:2px}
.root .tabs button:focus-visible{outline-offset:-3px}
@media(pointer:coarse){.tabs button,.x,.foot button{min-height:44px}}
@media(max-width:480px){.fab[aria-expanded=true]{visibility:hidden}.foot{flex-wrap:wrap}}
.panel{transition:opacity var(--btr-mid) var(--btr-ease)}.panel.veiled{opacity:0;pointer-events:none}
@media (prefers-reduced-motion:reduce){.panel{transition:none}}
.toast{position:fixed;right:22px;z-index:2147483002;display:flex;align-items:center;gap:10px;max-width:min(360px,calc(100vw - 44px));padding:8px 14px;border-radius:999px;background:rgba(24,25,28,.92);color:#fff;font-size:12px;pointer-events:none;box-shadow:0 8px 24px rgba(0,0,0,.25)}
.toast button{pointer-events:auto;border:0;border-radius:999px;padding:3px 10px;background:var(--fill);color:#fff;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
button:focus-visible{outline:2px solid var(--fill);outline-offset:2px}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;
  const ICON = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3.5 9 6M17 3.5 15 6"/><rect x="2.5" y="6" width="19" height="15" rx="4.5"/><path d="M7 16.5a5 5 0 0 1 10 0"/><path d="m12 16.5 2.6-3"/></svg>';

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function btn(text, cls, fn) { const b = el('button', cls, text); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }

  /* ---------- saving ---------- */
  const fmtAt = at => focus.fmtReset(at);
  // Watch-limit keys go through the service worker so the self-discipline lock can defer loosening.
  // Block lists can be split over several storage items; filter-core reads and writes them whole.
  const FILTER_KEYS = new Set(filt.KEYS);
  async function save(obj, password) {
    const f = {}, other = {}, rules = {};
    for (const [k, v] of Object.entries(obj)) (FOCUS_KEYS.has(k) ? f : FILTER_KEYS.has(k) ? rules : other)[k] = v;
    try {
      if (Object.keys(other).length) await chrome.storage.sync.set(other);
      if (Object.keys(rules).length) {
        const r = await filt.save(chrome.storage.sync, rules);
        if (!r.ok) throw new Error(r.error);
        const gone = Object.values(r.dropped || {}).reduce((n, a) => n + a.length, 0);
        Object.assign(s, r.values);
        if (gone) { toast(`列表放满了，最早的 ${gone} 条没保存`); rebuildOrPatch(); }
      }
      if (Object.keys(f).length) {
        const r = await chrome.runtime.sendMessage({type: 'focus-set', changes: f, password});
        if (r?.lock) lock = r.lock;
        if (r?.error) { toast(r.error); patch(); return r; }
        const later = Object.values(r?.deferred || {});
        if (later.length) {
          toast(`自律锁：放宽的改动将在 ${fmtAt(Math.max(...later))} 生效`, {label: '管理', fn: () => openOptions('lock')});
          rebuildOrPatch();
        }
        return r;
      }
    } catch (_) { toast('保存失败，请稍后再试'); patch(); }
    return null;
  }
  /** Ask the service worker to open a page; a worker that is just waking up can drop the first
   * request, so wait for its answer and try once more before telling the user. */
  async function openPage(type, hash) {
    for (let i = 0; i < 2; i++) {
      const r = await Promise.race([
        chrome.runtime.sendMessage({type, hash}).catch(() => null),
        new Promise(res => setTimeout(res, 1500, null))
      ]);
      if (r?.ok) return true;
    }
    toast('没能打开页面，请从扩展图标的菜单进入「选项」');
    return false;
  }
  const openOptions = hash => openPage('flow-open-options', hash);

  /* ---------- controls: build once, then patch in place ---------- */
  function sw(key, label, hint, opts = {}) {
    const r = el('div', 'row'), t = el('div', 't'), lab = el('label', 'switch'), input = el('input'), id = `q-${key}`;
    input.type = 'checkbox'; input.id = id; input.setAttribute('role', 'switch');
    const read = () => !!s[key];
    input.checked = read();
    input.addEventListener('change', () => {
      save({[key]: input.checked});
      if (RELOAD_KEYS.has(key) && isPlayer()) toast('刷新页面后对当前视频生效', {label: '刷新', fn: () => location.reload()});
      if (opts.onChange) opts.onChange(input.checked);
    });
    const b = el('b', null, label); t.append(b);
    const hs = hint ? el('span', null, typeof hint === 'function' ? hint() : hint) : null; if (hs) t.append(hs);
    const l = el('label'); l.htmlFor = id; l.append(t); l.style.flex = '1'; l.style.cursor = 'pointer';
    lab.append(input, el('i')); r.append(l, lab);
    controls.push(() => { if (input.checked !== read()) input.checked = read(); if (hs && typeof hint === 'function') hs.textContent = hint(); });
    return r;
  }
  function seg(key, label, hint, options, stack) {
    const r = el('div', stack ? 'row stack' : 'row'), t = el('div', 't'), g = el('div', 'seg'), thumb = el('i', 'thumb');
    t.append(el('b', null, label)); if (hint) t.append(el('span', null, typeof hint === 'function' ? hint() : hint));
    g.append(thumb);
    const buttons = options.map(([value, text]) => {
      const b = btn(text, null, () => {
        if (String(s[key]) === String(value)) return;
        save({[key]: value});
        if (!FOCUS_KEYS.has(key)) { s[key] = value; update(); } // Watch limits wait for the lock's answer.
      });
      b.dataset.v = String(value); g.append(b); return b;
    });
    g.setAttribute('role', 'group'); g.setAttribute('aria-label', label);
    function update() {
      let on = null;
      for (const b of buttons) { const p = b.dataset.v === String(s[key]); b.setAttribute('aria-pressed', String(p)); if (p) on = b; }
      if (typeof hint === 'function') t.querySelector('span').textContent = hint();
      requestAnimationFrame(() => {
        if (!on || !on.offsetWidth) { thumb.style.opacity = '0'; return; }
        thumb.style.width = `${on.offsetWidth}px`; thumb.style.transform = `translateX(${on.offsetLeft}px)`; thumb.style.opacity = '1';
        if (!thumb.classList.contains('ready')) requestAnimationFrame(() => thumb.classList.add('ready')); // No slide on first paint.
      });
    }
    update(); controls.push(update);
    r.append(t, g);
    return r;
  }
  // Usage meters grow from 0 only the first time they are shown; later updates move from where they were.
  function meter(id, label, get, extra) {
    const w = el('div', 'meter'), h = el('div', 'h'), name = el('span', null, label), val = el('b'), tr = el('div', 'track'), fill = el('i'), note = el('small');
    h.append(name, val); tr.append(fill); w.append(h, tr, note);
    tr.setAttribute('role', 'progressbar'); tr.setAttribute('aria-label', label); tr.setAttribute('aria-valuemin', '0'); tr.setAttribute('aria-valuemax', '100');
    let shown = false;
    function update() {
      const m = get(); if (!m) return;
      const pct = m.limit ? m.percent : 0;
      val.textContent = m.limit ? `已用 ${m.percent}%` : `已看 ${focus.fmt(m.seconds)}`;
      note.textContent = `${m.limit ? `${focus.fmt(m.seconds)} / ${focus.fmt(m.limit)} · ` : ''}${focus.fmtReset(m.resetAt)}${m.resetAt ? ' 重置' : ''}${extra ? extra() : ''}`;
      fill.classList.toggle('full', !!(m.limit && m.seconds >= m.limit));
      tr.setAttribute('aria-valuenow', String(pct));
      const target = `scaleX(${pct / 100})`;
      meterSeen.set(id, pct);
      if (shown) { fill.style.transform = target; return; }
      shown = true; // Two frames so the starting width is committed before the transition runs.
      requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transform = target; }));
    }
    // Start where the bar was last time (0 on first open), then animate to the current value.
    fill.style.transform = `scaleX(${(meterSeen.get(id) || 0) / 100})`;
    update(); controls.push(update);
    return w;
  }
  function group(cls, on, offHint, ...children) {
    const g = el('div', 'group' + (cls ? ' ' + cls : ''));
    g.append(...children);
    if (on !== undefined) {
      const hint = el('div', 'offhint', offHint || ''); g.append(hint);
      const apply = () => { const off = !on(); g.classList.toggle('off', off); g.inert = off; hint.hidden = !off; };
      apply(); controls.push(apply);
    }
    return g;
  }

  /** A row with one small button at the right, for things that are done rather than switched. */
  function act(label, hint, text, fn) {
    const r = el('div', 'row'), t = el('div', 't');
    t.append(el('b', null, label));
    if (hint) {
      const h = el('span', null, typeof hint === 'function' ? hint() : hint); t.append(h);
      if (typeof hint === 'function') controls.push(() => { h.textContent = hint(); });
    }
    r.append(t, btn(text, 'act', fn));
    return r;
  }

  /** A small number field with its unit. `scale` converts what is typed (minutes) to what is stored (seconds). */
  function num(key, label, hint, {scale = 1, max, unit, commit}) {
    const r = el('div', 'row'), t = el('div', 't'), w = el('div', 'num'), input = el('input');
    input.type = 'number'; input.id = `q-${key}`; input.min = '0'; input.max = String(max); input.step = '1'; input.inputMode = 'numeric';
    input.setAttribute('aria-label', `${label}（${unit}，0 表示不限）`);
    t.append(el('b', null, label)); if (hint) t.append(el('span', null, hint));
    const show = () => { if (shadow.activeElement !== input) input.value = String(Math.round((Number(s[key]) || 0) / scale * 100) / 100); };
    input.addEventListener('change', () => {
      let v = Number(input.value); if (!Number.isFinite(v) || v < 0) v = 0;
      v = Math.min(max, v); input.value = String(v);
      commit(Math.round(v * scale));
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
    show(); controls.push(show);
    w.append(input, el('span', null, unit)); r.append(t, w);
    return r;
  }

  /* ---------- pages ---------- */
  function lockBox() {
    const box = el('div', 'lock'); box.setAttribute('aria-live', 'polite');
    const title = el('b', null, '自律锁已开启');
    box.append(title, el('p', null, lock.hasPassword
      ? `收紧立即生效；放宽要等 ${lock.cooldownHours} 小时冷却期，或输入密码。`
      : `收紧立即生效；放宽要等 ${lock.cooldownHours} 小时冷却期。`));
    const pend = Object.entries(lock.pending || {});
    if (pend.length) {
      const ul = el('ul');
      for (const [k, p] of pend) {
        const li = el('li'), t = el('span', null, describe(k, p.value));
        t.append(el('small', null, `${fmtAt(p.effectiveAt)} 生效`));
        li.append(t, btn('撤销', 'mini', async () => { await chrome.runtime.sendMessage({type: 'lock-cancel', key: k}).catch(() => {}); await refreshLock(); rebuildOrPatch(true); toast('已撤销这项放宽'); }));
        ul.append(li);
      }
      box.append(ul);
      if (lock.hasPassword) {
        const f = el('form'), pw = el('input'); pw.type = 'password'; pw.placeholder = '输入密码立即生效'; pw.autocomplete = 'off'; pw.setAttribute('aria-label', '自律锁密码');
        const err = el('p', 'pwerr'); err.id = 'q-pwerr'; err.setAttribute('role', 'alert'); err.hidden = true;
        pw.setAttribute('aria-describedby', 'q-pwerr');
        f.append(pw, btn('立即生效'));
        f.querySelector('button').type = 'submit';
        pw.addEventListener('input', () => { err.hidden = true; pw.removeAttribute('aria-invalid'); });
        f.addEventListener('submit', async e => {
          e.preventDefault();
          if (!pw.value) { pw.focus(); return; }
          const r = await applyPendingNow(pw.value);
          if (r?.error) {
            // Wrong password: say so right under the field and nudge it, keep the panel as it is.
            err.textContent = r.error; err.hidden = false; pw.setAttribute('aria-invalid', 'true'); pw.select();
            ui.animate(pw, [{transform: 'translateX(0)'}, {transform: 'translateX(-6px)'}, {transform: 'translateX(5px)'}, {transform: 'translateX(-3px)'}, {transform: 'translateX(0)'}], {duration: 320, easing: 'ease-out'});
            return;
          }
          pw.value = ''; await refreshLock(); rebuildOrPatch(true); toast('密码正确，已立即生效');
        });
        box.append(f, err);
      }
    }
    return box;
  }
  function describe(k, v) {
    const L = {focusEnabled: v ? '开启观看额度' : '关闭观看额度', focusStrict: v ? '开启严格模式' : '关闭严格模式', remove: '解除自律锁', cooldownHours: `冷却期改为 ${v} 小时`};
    if (L[k]) return L[k];
    const n = {focusWindowMinutes: ['每 5 小时', '分钟'], focusWeeklyHours: ['每周', '小时'], focusWindowVideos: ['每 5 小时视频', '个'], focusSessionMinutes: ['番茄钟', '分钟'], focusBreakMinutes: ['休息', '分钟']}[k] || [k, ''];
    return `${n[0]}改为 ${Number(v) === 0 && k !== 'focusBreakMinutes' ? '不限' : v + ' ' + n[1]}`;
  }
  async function applyPendingNow(password) {
    const p = lock.pending || {}, changes = {};
    for (const [k, x] of Object.entries(p)) if (FOCUS_KEYS.has(k)) changes[k] = x.value;
    let r = null;
    try {
      if (Object.keys(changes).length) r = await chrome.runtime.sendMessage({type: 'focus-set', changes, password});
      if (!r?.error && p.cooldownHours) r = await chrome.runtime.sendMessage({type: 'lock-cooldown', cooldownHours: p.cooldownHours.value, password});
      if (!r?.error && p.remove) r = await chrome.runtime.sendMessage({type: 'lock-remove', password});
    } catch (e) { r = {error: String(e?.message || e)}; }
    if (r?.error) await refreshLock(); // Fail count / lockout changed; the caller keeps the form on screen.
    return r;
  }

  function brake() {
    const p = el('div', 'page');
    p.append(el('p', 'lead', '5 小时窗口加每周额度，到点自动重置。'));
    if (lock.locked) p.append(lockBox());
    if (usage?.saveError) { const n = el('div', 'note warn', '用量没能保存，浏览器存储可能已满。'); n.setAttribute('role', 'alert'); p.append(n); }
    p.append(sw('focusEnabled', '启用观看额度', '额度用完时暂停视频并提示'));
    if (usage?.window) {
      p.append(group('', () => s.focusEnabled, '开启「启用观看额度」后开始计量',
        meter('window', '当前 5 小时窗口', () => usage?.window, () => usage?.videoLimit ? ` · 视频 ${usage.videos}/${usage.videoLimit}` : ''),
        meter('week', '本周', () => usage?.week)));
    }
    const pr = el('div', 'presets');
    for (const preset of PRESETS) {
      const b = btn('', null, () => save({...preset.v, focusEnabled: true}));
      b.append(el('b', null, preset.name), el('span', null, preset.hint));
      const upd = () => b.setAttribute('aria-pressed', String(Object.entries(preset.v).every(([k, v]) => s[k] === v)));
      upd(); controls.push(upd);
      pr.append(b);
    }
    p.append(pr);
    p.append(group('', undefined, '', sw('focusStrict', '严格模式', '不给“再看 5 分钟 / 跳过休息”'),
      seg('focusSessionMinutes', '番茄钟', () => `连续看满后休息 ${s.focusBreakMinutes} 分钟`, [[0, '关'], [25, '25'], [45, '45']])));
    if (!lock.locked) p.append(btn('开启自律锁，防止随手放宽额度', 'wide', () => openOptions('lock')));
    p.append(btn('本周观看报告', 'wide', () => { close(); openPage('flow-open-report'); }));
    return p;
  }
  let chipKind = 'keywords';
  const CHIP = {keywords: ['filterKeywords', '关键词', '标题里出现就屏蔽；/正则/ 也行'], ups: ['filterUps', 'UP 主', '名字（完全一致）或 UID'], tags: ['filterTags', '标签', 'B 站视频标签，完全一致']};
  /** Inline editor for the three block lists: pick a list, type + Enter to add, × to remove. */
  function chips() {
    const w = el('div', 'chips');
    const kinds = el('div', 'seg'), thumb = el('i', 'thumb'); kinds.append(thumb); kinds.setAttribute('role', 'group'); kinds.setAttribute('aria-label', '屏蔽列表');
    const kb = Object.entries(CHIP).map(([k, [, label]]) => { const b = btn(label, null, () => { chipKind = k; rebuildOrPatch(true); }); b.dataset.v = k; kinds.append(b); return b; });
    const head = el('div', 'row'); head.style.borderBottom = '0'; head.style.padding = '2px'; const t = el('div', 't'); t.append(el('b', null, '屏蔽列表'));
    head.append(t, kinds);
    const [key, , hint] = CHIP[chipKind];
    const form = el('form', 'add'), input = el('input'); input.placeholder = `添加${CHIP[chipKind][1]}（${hint}）`; input.setAttribute('aria-label', input.placeholder); input.maxLength = 80;
    form.append(input, btn('添加')); form.querySelector('button').type = 'submit';
    form.addEventListener('submit', e => {
      e.preventDefault();
      const v = input.value.trim(); if (!v) { input.focus(); return; }
      const entry = chipKind === 'ups' && /^\d{3,20}$/.test(v) ? filt.upEntry(v) : v;
      const bad = chipKind === 'keywords' && filt.regexProblem?.(entry); if (bad) { toast(bad); input.select(); return; }
      const next = filt.add(s[key], entry, chipKind);
      if (!next) { toast('已经在列表里了'); input.select(); return; }
      s[key] = next; save({[key]: next}); input.value = ''; draw(); input.focus();
    });
    const ul = el('ul'); ul.setAttribute('aria-label', `已屏蔽的${CHIP[chipKind][1]}`);
    const empty = el('div', 'empty');
    function draw() {
      const items = s[key] || [];
      ul.replaceChildren(...items.slice().reverse().map(e => {
        const li = el('li'), label = chipKind === 'ups' ? filt.upLabel(e) : chipKind === 'tags' ? `#${e}` : e;
        const x = btn('×', null, () => { const next = filt.remove(s[key], e); s[key] = next; save({[key]: next}); draw(); });
        x.setAttribute('aria-label', `移除 ${label}`); li.title = e; li.append(el('span', null, label), x); return li;
      }));
      empty.textContent = items.length ? '' : (chipKind === 'tags' ? '还没有屏蔽标签。无限下滑卡片的 ⋮ 菜单里也能按标签屏蔽。' : chipKind === 'ups' ? '还没有屏蔽 UP 主。卡片的 ⋮ 菜单里也能一键屏蔽。' : '还没有屏蔽词。');
      empty.hidden = !!items.length;
    }
    draw(); controls.push(draw);
    // The segmented thumb follows the chosen list.
    requestAnimationFrame(() => { const on = kb.find(b => b.dataset.v === chipKind); for (const b of kb) b.setAttribute('aria-pressed', String(b === on)); if (on?.offsetWidth) { thumb.style.width = `${on.offsetWidth}px`; thumb.style.transform = `translateX(${on.offsetLeft}px)`; thumb.style.opacity = '1'; } });
    w.append(head, form, ul, empty, btn('在完整设置里管理全部规则 ›', 'more', () => openOptions('filter')));
    return w;
  }
  function modeCards(overseas) {
    const g = el('div', 'modes'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', '首页模式');
    const opt = (inf, title, text) => {
      const b = btn('', null, () => { if (s.homeInfinite === inf && s.homeModeChosen) return; save({homeInfinite: inf, homeModeChosen: true}); });
      b.setAttribute('role', 'radio'); b.append(el('b', null, title), el('span', null, text));
      const dead = overseas && !inf; // 换一批 needs B 站's 换一换, which the overseas homepage does not have.
      if (dead) b.disabled = true;
      const upd = () => b.setAttribute('aria-checked', String(!dead && s.homeInfinite === inf)); upd(); controls.push(upd);
      return b;
    };
    g.append(opt(false, '换一批', '一屏一屏挑，可回看上一批，自动去掉重复'), opt(true, '无限下滑', '一路往下刷，自动按批加载，不用点'));
    return g;
  }
  function homepage() {
    const p = el('div', 'page');
    p.append(el('p', 'lead', isHome() ? '改动立即作用在当前首页。' : '这些设置作用在 B 站首页。'));
    if (s.sceneMode !== 'normal') {
      // 观看场景 lives in 播放; here it only explains why the feed below is not showing.
      const note = el('div', 'note', `现在是「${scene?.MODES[s.sceneMode]?.label || s.sceneMode}」场景，首页推荐换成了主题入口。`);
      note.append(btn('回到日常', 'act', () => save({sceneMode: 'normal'})));
      p.append(note);
    }
    const overseas = isOverseasHome();
    p.append(modeCards(overseas));
    if (overseas) p.append(el('div', 'note', '海外版首页没有「换一换」，B 站自己会一直往下加载，所以「换一批」在这里用不了。屏蔽规则照常生效。'));
    if (!overseas || s.homeInfinite) p.append(s.homeInfinite
      ? group('', () => s.homeEnabled, '开启「首页净化与操作栏」后生效',
        seg('homeInfiniteSize', '每批视频数', '每次请求 12 个，与 B 站相同', [[12, '12'], [24, '24'], [36, '36']]),
        seg('homeInfiniteThreads', '加载速度', '同时请求数；越快越容易被限流', [[1, '稳'], [2, '标准'], [3, '快']]),
        seg('homePreview', '悬停预览', '鼠标停在封面上时：像 B 站一样静音播放，或逐帧拖动预览', [['video', '视频播放'], ['frames', '逐帧预览'], ['off', '关闭']]),
        sw('homePreviewMuted', '悬停播放静音', '也可以直接点视频右下角的喇叭切换，会记住'))
      : group('', () => s.homeEnabled, '开启「首页净化与操作栏」后生效',
        sw('homeHistory', '可回看上一批', '本地保存每一批，手滑了能翻回去'),
        sw('filterDedupe', '去掉重复推荐', '前几批出现过的视频，换一批后不再显示')));
    p.append(el('div', 'sub', '屏蔽'));
    const CONDITIONS = ['filterDurationMin', 'filterDurationMax', 'filterViewsMin', 'filterMaxAgeDays', 'filterHideVertical'];
    p.append(sw('filterEnabled', '启用屏蔽规则', () => `${(s.filterKeywords?.length || 0) + (s.filterUps?.length || 0) + (s.filterTags?.length || 0) + CONDITIONS.filter(k => s[k]).length} 条规则 · 每次刷新都会过滤`));
    // 最短 / 最长时长 are one range and go into the same save; an upper end below the lower one counts as off.
    const duration = key => v => {
      const next = {filterDurationMin: s.filterDurationMin, filterDurationMax: s.filterDurationMax, [key]: v};
      if (next.filterDurationMax > 0 && next.filterDurationMax < next.filterDurationMin) { next.filterDurationMax = 0; toast('最长时长比最短时长还短，按不限处理'); }
      Object.assign(s, next); save(next); patch();
    };
    p.append(group('', () => s.filterEnabled, '开启「启用屏蔽规则」后生效', chips(),
      num('filterDurationMin', '最短时长', '更短的视频不显示，0 表示不限', {scale: 60, max: 1440, unit: '分钟', commit: duration('filterDurationMin')}),
      num('filterDurationMax', '最长时长', '更长的视频不显示，0 表示不限', {scale: 60, max: 1440, unit: '分钟', commit: duration('filterDurationMax')}),
      sw('filterHideVertical', '隐藏竖屏视频', '要逐个多查一次画面比例，结果缓存在本机')));
    p.append(el('div', 'sub', '卡片'));
    p.append(group('', () => s.homeEnabled, '开启「首页净化与操作栏」后生效',
      sw('homeHideAds', '广告卡片', '只按明确的广告标记'), sw('cleanHomeLive', '直播卡片'), sw('cleanHomeFloor', '番剧 / 影视 / 课堂楼层'),
      sw('cleanHomeCarouselAds', '轮播图里的广告'), sw('homeHideCarousel', '整个大图轮播'), sw('homeHideBanner', '顶部季节横幅'),
      sw('cleanHomeBackToTop', '原生回顶部按钮')));
    p.append(el('div', 'sub', '外观'));
    p.append(sw('homeEnabled', '首页净化与操作栏', '关闭即恢复 B 站原生首页'));
    p.append(seg('homeTheme', '首页背景', 'B 站深色模式下可换成纯黑', [['native', '原生'], ['oled', '纯黑']]));
    return p;
  }
  function cleaner() {
    const p = el('div', 'page');
    p.append(el('p', 'lead', '去掉 B 站各处的广告和烦人的东西。只认明确的广告标记和广告位，不看标题。'));
    for (const {group: name, rules} of clean.groups()) {
      if (name === '首页') continue; // Those live in the 首页 tab, next to the cards they hide.
      p.append(el('div', 'sub', name));
      p.append(group('', undefined, '', ...rules.map(r => sw(r.key, r.label, r.hint))));
    }
    p.append(el('div', 'note', '可以和 AdGuard、uBlock Origin 一起用。哪个页面排版乱了，先关掉这里对应的开关试试。'));
    return p;
  }
  // 播放: what you reach for while watching.
  const SB_SOURCE = Object.fromEntries((sbc.SOURCES || []).map(x => [x.name, x.label]));
  /** "本视频 3 个片段：社区 2、章节 1" from what sponsorblock.js leaves on <html>. */
  function sbFound() {
    const d = document.documentElement.dataset, n = Number(d.btrSbSegments) || 0;
    if (!isPlayer() || !s.sbEnabled || !n) return '改动立即生效，不用刷新';
    const from = String(d.btrSbSources || '').split(' ').map(x => x.split(':')).filter(([k, c]) => k && Number(c) > 0).map(([k, c]) => `${SB_SOURCE[k] || k} ${c}`).join('、');
    return `本视频 ${n} 个片段${from ? `：${from}` : ''}`;
  }
  async function openAi() {
    close();
    let ok = false;
    try { ok = globalThis.__BTR_AI__ ? globalThis.__BTR_AI__.open() : !!(await chrome.runtime.sendMessage({type: 'ai-open-panel'}))?.ok; } catch (_) {}
    if (!ok) toast('这个页面打不开 AI 助手，到视频页再试');
  }
  const AUTOPLAY_HINT = {native: 'B 站自己的「自动连播」开关说了算', listOnly: '分 P 和合集照常，播完不跳去推荐视频', off: '每个视频播完都停下'};
  function playback() {
    const p = el('div', 'page'), video = isPlayer() && location.hostname !== 'live.bilibili.com';
    p.append(el('div', 'sub', '空降助手'));
    const sb = [sw('sbEnabled', '跳过恰饭和片头', sbFound)];
    if (video && globalThis.__BTR_SB__) sb.push(act('标记片段', '开头点一次，结尾再点一次；也可以按 ;', '标记', () => {
      if (!s.sbEnabled) { toast('先打开上面的「跳过恰饭和片头」'); return; }
      if (globalThis.__BTR_SB__.mark()) close(); else toast('这个页面还没有可以标记的视频');
    }));
    sb.push(act('来源、分类和你的标注', null, '设置', () => { close(); openOptions('sponsor'); }));
    p.append(group('', undefined, '', ...sb));
    p.append(el('div', 'sub', 'AI 助手'));
    p.append(group('', undefined, '',
      sw('aiEnabled', 'AI 助手', '判断值不值得看、总结、列大纲'),
      video ? act('打开 AI 助手', () => s.aiEnabled ? '在当前视频旁边打开' : '先打开上面的开关', '打开', () => { if (!s.aiEnabled) { toast('先打开上面的「AI 助手」开关'); return; } openAi(); })
        : act('模型与 API Key', null, '配置', () => { close(); openPage('ai-open-settings'); })));
    p.append(el('div', 'sub', '观看场景'));
    p.append(group('', undefined, '',
      seg('sceneMode', '场景', '学习和美食会换掉首页推荐，收起视频的相关推荐', [['normal', '日常'], ['study', '学习'], ['food', '美食']]),
      sw('sceneStudyComments', '学习模式保留评论', '想看讨论或做笔记时打开')));
    p.append(el('div', 'sub', '播放'));
    const more = [
      seg('autoplayMode', '自动连播', () => AUTOPLAY_HINT[s.autoplayMode] || '', [['native', '跟随 B 站'], ['listOnly', '只连合集'], ['off', '播完就停']], true),
      sw('speedRemember', '记住倍速', '换视频、重新打开都沿用上次的倍速'),
      sw('commentLocation', '评论 IP 属地', '显示 B 站公开的省份或地区')];
    const clean = scene?.shareURL(location.href);
    if (clean) more.push(act('复制干净链接', '去掉追踪参数，只留视频地址', '复制', async () => {
      try { await navigator.clipboard.writeText(scene.shareURL(location.href)); toast('链接已复制'); }
      catch (_) { toast('复制失败，请从地址栏复制'); }
    }));
    p.append(group('', undefined, '', ...more));
    return p;
  }
  // 油门: load acceleration only.
  function throttle() {
    const p = el('div', 'page');
    p.append(el('p', 'lead', '多 CDN、分段并发下载。清晰度仍由 B 站播放器决定。'));
    p.append(sw('enabled', '视频加速', '出现黑屏时先关掉这里试试'));
    p.append(group('', () => s.enabled, '开启「视频加速」后这些选项才生效',
      seg('mode', 'CDN 路线', null, [['auto', '自动'], ['mainland', '大陆'], ['overseas', '海外']]),
      seg('strategy', '观看策略', null, [['auto', '自动'], ['smooth', '稳播'], ['fast', '起播'], ['economy', '省流']]),
      sw('episodeEnabled', '剧集加速', '番剧 / 影视仅兼容模式，保留版权保护'),
      sw('liveEnabled', '直播与回放加速')));
    if (isPlayer()) p.append(btn('高级播放设置（线程数、播放内核、诊断）', 'wide', () => {
      close();
      window.postMessage({channel: '__BILI_RANGE_ACCELERATOR_V1__', type: 'open-settings', payload: {toggle: true}}, '*');
    }));
    return p;
  }

  /* ---------- shell ---------- */
  function ensureHost() {
    if (host?.isConnected) return;
    host = el('div'); host.id = 'btr-quick'; host.dataset.btrFlowOwned = '';
    shadow = host.attachShadow({mode: 'open'});
    shadow.append(el('style', null, CSS));
    const r = el('div', 'root'); shadow.append(r);
    document.documentElement.append(host);
    document.documentElement.toggleAttribute('data-btr-quick', true);
    ui.onTheme(dark => r.classList.toggle('dark', dark)); // Follows B 站's own theme live, not the OS.
    shadow.addEventListener('keydown', onKey, true);
    // Typing in our own fields must not reach B 站's shortcuts (F = fullscreen, space = pause…).
    for (const type of ['keydown', 'keypress', 'keyup']) shadow.addEventListener(type, e => { if (editable(e) && !(e.altKey && e.code === 'KeyT')) e.stopPropagation(); });
  }
  const root = () => shadow.querySelector('.root');

  // B 站's own floating dock (刷新内容 / 客服 / 顶部) sits bottom-right too; start above it.
  let dockSeen = false, dockLooks = 0;
  function dockTop() {
    for (const sel of ['.palette-button-wrap', '.fixed-sidenav-storage']) {
      const n = document.querySelector(sel); if (!n) continue;
      const r = n.getBoundingClientRect();
      if (r.width && r.height && r.right > innerWidth - 160 && r.bottom > innerHeight * .4) { dockSeen = true; return innerHeight - r.top; }
    }
    return 0;
  }
  function fabY() {
    if (posY != null) return posY;
    const dock = dockTop();
    return Math.min(innerHeight - 64, Math.max(120, Math.round(innerHeight * .18), dock ? dock + 16 : 0));
  }
  function placeFab() { if (fab) fab.style.bottom = `${fabY()}px`; }

  function renderFab() {
    ensureHost();
    if (!s.quickFab || globalThis.__BTR_WATCH__?.ownsEntry()) {
      clearTimeout(tipTimer);
      tip?.remove(); tip = null;
      fab?.remove(); fab = null;
      return;
    }
    if (!fab) {
      fab = btn('', 'fab'); fab.innerHTML = ICON + '<svg class="ring" viewBox="0 0 58 58" aria-hidden="true"><circle class="track" cx="29" cy="29" r="26"/><circle class="bar" cx="29" cy="29" r="26"/></svg>';
      fab.setAttribute('aria-label', '哔哩节流阀快捷面板'); fab.setAttribute('aria-haspopup', 'dialog');
      fab.addEventListener('click', e => { if (fab.dataset.dragged) { delete fab.dataset.dragged; return; } toggle(); });
      drag(fab);
      root().append(fab); placeFab();
      if (tipPending) tipTimer = setTimeout(showTip, 1200);
    }
    fab.setAttribute('aria-expanded', String(open));
    const ring = fab.querySelector('.ring'), bar = ring.querySelector('.bar'), C = 2 * Math.PI * 26;
    const m = usage?.window;
    const show = s.focusEnabled && m?.limit;
    ring.style.display = show ? '' : 'none';
    fab.title = show ? `哔哩节流阀 · 5 小时窗口已用 ${m.percent}%（${keyName()}）` : `哔哩节流阀 · 快捷面板（${keyName()}）`;
    if (show) {
      bar.setAttribute('stroke-dasharray', String(C));
      bar.setAttribute('stroke-dashoffset', String(C * (1 - Math.min(1, m.seconds / m.limit))));
      ring.classList.toggle('full', m.seconds >= m.limit);
    }
  }

  // Vertical drag so the button never sits on top of something the reader needs.
  function drag(b) {
    let startY = 0, startBottom = 0, moved = false;
    b.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      startY = e.clientY; startBottom = fabY(); moved = false; b.setPointerCapture(e.pointerId);
    });
    b.addEventListener('pointermove', e => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      const dy = e.clientY - startY;
      if (!moved && Math.abs(dy) < 5) return;
      moved = true; b.classList.add('dragging');
      posY = Math.max(16, Math.min(innerHeight - 64, startBottom - dy)); placeFab();
      if (open) positionPanel();
    });
    b.addEventListener('pointerup', e => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      b.releasePointerCapture(e.pointerId); b.classList.remove('dragging');
      if (moved) { b.dataset.dragged = '1'; chrome.storage.local.set({flowQuickY: posY}).catch(() => {}); }
    });
  }

  // Above the button when there is room; otherwise beside it. Every branch sets all three offsets.
  // Bottom edge of B 站's header bar when it is on screen (fixed or scrolled to the top), else 0.
  function headerBottom() {
    let b = 0;
    for (const h of document.querySelectorAll('.bili-header__bar,#biliMainHeader,.bili-header.fixed-header,.mini-header,#bili-header-container')) {
      const r = h.getBoundingClientRect();
      if (r.height && r.bottom > 0 && r.top < 120 && r.height < 240) b = Math.max(b, r.bottom);
    }
    return b;
  }
  const isFull = () => !!document.fullscreenElement || !!document.querySelector('.bpx-player-container[data-screen="web"],.bpx-player-container[data-screen="full"]') || !!document.body?.classList.contains('player-fullscreen-fix');
  /** Place the panel. Called once before it shows (and on resize / fullscreen changes) — never from
   * scroll or content changes, so an open panel doesn't move under the pointer. */
  function positionPanel(tallest = lastTallest) {
    if (!panel) return;
    // Sit just under B 站's header (z-index 1002) so its avatar / message popovers open above the panel,
    // and never reach under the header: the top is clamped below it (at least 64px from the top).
    // In web-fullscreen / fullscreen video, go topmost instead.
    const full = isFull();
    panel.style.setProperty('--btr-panel-z', full ? '2147483001' : '1001');
    const top = full ? 12 : Math.max(64, Math.ceil(headerBottom()) + 8);
    const narrow = innerWidth <= 480;
    let bottom = fab && !narrow ? fabY() + 56 : 16, right = narrow ? 12 : 22;
    if (innerHeight - bottom - top < 360) { bottom = 16; if (fab && !narrow) right = 80; }
    panel.style.top = ''; panel.style.bottom = `${bottom}px`; panel.style.right = `${right}px`;
    panel.style.maxHeight = `${Math.max(0, Math.min(640, innerHeight - bottom - top))}px`;
    // Measured from the corner, then pinned by its top edge: switching tabs (油门 is shorter) only
    // moves the bottom edge and the height glides, instead of the whole panel jumping up or down.
    // Room is reserved for the tallest tab, so a switch never needs to move the top.
    lastTallest = tallest;
    const placedTop = Math.max(top, Math.round(Math.min(panel.getBoundingClientRect().top, innerHeight - bottom - tallest)));
    panel.style.top = `${placedTop}px`; panel.style.bottom = 'auto';
    panel.style.maxHeight = `${Math.max(0, Math.min(640, innerHeight - bottom - placedTop))}px`;
    panelBottomGap = bottom;
  }
  let panelBottomGap = 24, lastTallest = 0;
  /** Natural height of the tallest tab (capped by the panel's max height), measured off screen. */
  function measureTallest() {
    const cur = tab; let tallest = 0;
    for (const [id] of TABS) {
      tab = id; render(); heightAnim?.cancel(); heightAnim = null;
      tallest = Math.max(tallest, panel.getBoundingClientRect().height);
    }
    tab = cur; render(); heightAnim?.cancel(); heightAnim = null;
    return Math.ceil(tallest);
  }

  /** While open, the panel never moves; it only gets shorter if a header slides in over its top. */
  function keepClearOfHeader() {
    if (!panel || isFull()) return;
    const need = Math.max(64, Math.ceil(headerBottom()) + 8), r = panel.getBoundingClientRect();
    if (r.top < need) { panel.style.top = `${need}px`; panel.style.maxHeight = `${Math.max(160, Math.round(Math.min(r.bottom, innerHeight - panelBottomGap) - need))}px`; }
  }

  // B 站's header popovers (avatar, messages, history…) are translucent with a backdrop blur; the panel
  // showing through one looks messy. While the pointer is in the header and a popover overlaps the
  // panel, fade the panel out; it fades back as soon as the popover closes.
  const HEADER = '.bili-header,.bili-header__bar,#biliMainHeader,.mini-header,#bili-header-container';
  let inHeader = false, veilTimer = 0;
  function overlappingPopover() {
    if (!panel) return false;
    const pr = panel.getBoundingClientRect();
    for (const n of document.querySelectorAll('.v-popover,[class*="popover"]')) {
      if (n.closest('#btr-quick')) continue;
      const r = n.getBoundingClientRect();
      if (r.width < 40 || r.height < 40 || r.right <= pr.left || r.left >= pr.right || r.bottom <= pr.top || r.top >= pr.bottom) continue;
      const cs = getComputedStyle(n);
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < .05) continue;
      return true;
    }
    return false;
  }
  function veilCheck() {
    const on = open && !!panel && overlappingPopover();
    panel?.classList.toggle('veiled', on);
    if (!on && !inHeader) { clearInterval(veilTimer); veilTimer = 0; }
  }
  document.addEventListener('pointerover', e => {
    if (!open) { inHeader = false; return; } // Closed panel: no ancestor walk on every element the pointer crosses.
    const t = e.target;
    inHeader = !!(t && t.closest && t.closest(HEADER));
    if (inHeader && !veilTimer) veilTimer = setInterval(veilCheck, 100);
    if (panel && (inHeader || veilTimer)) veilCheck();
  }, true);

  const TABS = [['brake', '刹车'], ['home', '首页'], ['clean', '净化'], ['play', '播放'], ['speed', '油门']];
  const PAGES = {brake, home: homepage, clean: cleaner, play: playback, speed: throttle};
  const sig = () => [tab, s.homeInfinite, s.sceneMode !== 'normal', chipKind, !!usage?.window, !!usage?.saveError, isOverseasHome(), lock.locked, lock.hasPassword, lock.cooldownHours, JSON.stringify(lock.pending || {}), isPlayer()].join('|');

  let heightAnim = null;
  function render() {
    if (!panel) return;
    const body = panel.querySelector('.body'), switched = body.dataset.tab !== tab, keep = switched ? 0 : body.scrollTop;
    // Measure before and after so a tab switch (or a toggle revealing more controls) glides to the new height.
    const shown = body.dataset.tab != null && panel.isConnected;
    const from = shown ? panel.getBoundingClientRect().height : 0;
    heightAnim?.cancel(); heightAnim = null;
    controls = [];
    const page = (PAGES[tab] || brake)();
    if (!switched) page.style.animation = 'none'; // A structural rebuild after a toggle: no entrance motion.
    body.replaceChildren(page); body.dataset.tab = tab;
    body.setAttribute('aria-labelledby', `q-tab-${tab}`);
    body.scrollTop = keep;
    structure = sig();
    if (shown) {
      const to = panel.getBoundingClientRect().height;
      if (Math.abs(to - from) > 2) {
        heightAnim = ui.animate(panel, [{height: `${from}px`}, {height: `${to}px`}], {duration: MOTION.mid});
        if (heightAnim) heightAnim.onfinish = heightAnim.oncancel = () => { heightAnim = null; };
      }
    }
    const tabs = [...panel.querySelectorAll('.tabs button')];
    tabs.forEach((b, i) => {
      const on = b.dataset.tab === tab;
      b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
      if (on) panel.querySelector('.slider').style.transform = `translateX(${i * 100}%)`;
    });
  }
  /** Sync every live control with `s` without rebuilding the DOM, so switch knobs keep their motion. */
  function patch() { for (const f of controls) { try { f(); } catch (_) {} } }
  function rebuildOrPatch(force) { if (!panel) return; if (force || sig() !== structure) render(); else patch(); }

  function selectTab(id, focusIt) {
    tab = id; chrome.storage.local.set({flowQuickTab: id}).catch(() => {}); render();
    if (focusIt) panel.querySelector(`#q-tab-${id}`)?.focus();
  }

  function build() {
    panel = el('div', 'panel'); panel.tabIndex = -1; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'false'); panel.setAttribute('aria-label', '哔哩节流阀快捷面板');
    const head = el('div', 'head'), logo = el('div', 'logo'); logo.innerHTML = ICON;
    const h = el('div'); const title = el('h2', null, '哔哩节流阀'); title.append(el('small', null, `v${VERSION}`)); h.append(title);
    head.append(logo, h, btn('×', 'x', close));
    head.querySelector('.x').setAttribute('aria-label', '关闭');
    const tabs = el('div', 'tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '快捷面板分类');
    tabs.append(el('span', 'slider'));
    for (const [id, text] of TABS) {
      const b = btn(text, null, () => selectTab(id));
      b.dataset.tab = id; b.id = `q-tab-${id}`; b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', 'q-panel'); tabs.append(b);
    }
    // Arrow keys move between tabs (roving tabindex), Home / End jump to the ends.
    tabs.addEventListener('keydown', e => {
      const i = TABS.findIndex(([id]) => id === tab);
      const n = TABS.length, next = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
      if (next < 0) return;
      e.preventDefault(); selectTab(TABS[next][0], true);
    });
    const body = el('div', 'body'); body.id = 'q-panel'; body.setAttribute('role', 'tabpanel'); body.tabIndex = -1;
    const foot = el('div', 'foot');
    foot.append(btn('完整设置', null, () => openOptions()),
      btn('使用指南', null, () => openPage('flow-open-welcome')),
      el('span', 'grow'),
      btn(s.quickFab ? '隐藏悬浮按钮' : '显示悬浮按钮', 'fabtoggle', () => {
        const next = !s.quickFab; save({quickFab: next});
        toast(next ? (globalThis.__BTR_WATCH__?.ownsEntry() ? '已开启悬浮按钮，视频页可使用观看工作台' : '悬浮按钮已显示') : '已隐藏，可从扩展图标再打开快捷面板'); if (!next) close();
      }));
    panel.append(head, tabs, body, foot);
    root().append(panel);
  }

  async function refreshUsage() {
    try { const r = await chrome.runtime.sendMessage({type: 'focus-check'}); if (r?.window) usage = r; } catch (_) {}
  }
  async function refreshLock() {
    try { const r = await chrome.runtime.sendMessage({type: 'lock-state'}); if (r && !r.error) lock = r; } catch (_) {}
  }

  let opening = false, cancelOpen = false, returnFocus = null;
  async function openPanel(which) {
    ensureHost();
    if (opening) return;
    if (!open) {
      returnFocus = document.activeElement;
      while (returnFocus?.shadowRoot?.activeElement) returnFocus = returnFocus.shadowRoot.activeElement;
    }
    opening = true; cancelOpen = false;
    try { await openNow(which); } finally { opening = false; }
  }
  async function openNow(which) {
    // Don't let a sleeping service worker delay the panel: wait briefly, then fill in when data arrives.
    const fresh = Promise.all([refreshUsage(), refreshLock()]);
    const inTime = await Promise.race([fresh.then(() => true), new Promise(r => setTimeout(r, 180, false))]);
    if (cancelOpen) { cancelOpen = false; return; } // Alt+T pressed again while it was opening.
    if (!inTime) fresh.then(() => rebuildOrPatch());
    if (which === 'focus') which = 'brake';
    if (which && TABS.some(([id]) => id === which)) tab = which;
    if (!panel) build();
    const wasOpen = open;
    open = true;
    if (!wasOpen) { panel.style.visibility = 'hidden'; positionPanel(); }
    render();
    if (!wasOpen) { panel.style.top = ''; panel.style.bottom = `${panelBottomGap}px`; panel.style.maxHeight = ''; positionPanel(measureTallest()); } // Final placement, before the first paint.
    panel.style.visibility = '';
    // Grow out of the corner it is anchored to: no slide, so it never looks like it jumps into place.
    if (!wasOpen) { panel.style.transformOrigin = 'bottom right'; ui.animate(panel, [{opacity: 0, transform: 'scale(.97)'}, {opacity: 1, transform: 'none'}], {duration: MOTION.mid}); }
    panel.focus({preventScroll: true}); // Focus the dialog itself; Tab then walks into the controls.
    renderFab();
    dismissTip();
  }
  function close() {
    if (!panel || !open) return;
    open = false;
    const p = panel; panel = null; controls = []; structure = '';
    ui.fadeOut(p, MOTION.mid, [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'translateY(8px) scale(.97)'}]);
    renderFab();
    const target = returnFocus?.isConnected && returnFocus !== document.body ? returnFocus : fab;
    target?.focus({preventScroll: true});
    returnFocus = null;
  }
  function toggle(which) { if (open && (!which || which === tab)) close(); else openPanel(which || tab); }

  let toastTimer, toastEl = null;
  function toast(text, action) {
    ensureHost(); clearTimeout(toastTimer);
    if (toastEl) { const old = toastEl; toastEl = null; ui.fadeOut(old, MOTION.fast); }
    const t = el('div', 'toast'); t.setAttribute('role', 'status'); t.append(el('span', null, text));
    if (action) t.append(btn(action.label, null, () => { action.fn(); ui.fadeOut(t, MOTION.fast); }));
    t.style.bottom = `${(fab ? fabY() : 24) + 60}px`; root().append(t); toastEl = t;
    ui.animate(t, [{opacity: 0, transform: 'translateY(6px)'}, {opacity: 1, transform: 'none'}], {duration: MOTION.mid});
    toastTimer = setTimeout(() => { if (toastEl === t) toastEl = null; ui.fadeOut(t, MOTION.mid, [{opacity: 1}, {opacity: 0, transform: 'translateY(4px)'}]); }, action ? 5000 : 2600);
  }

  // One-time hint next to the button for new users.
  let tip = null, tipTimer, tipPending = false;
  function showTip() {
    if (!fab || tip || open) return;
    tip = el('div', 'tip'); tip.setAttribute('role', 'status');
    tip.append(el('b', null, '常用开关都在这里'), el('p', null, '观看额度、首页、净化、播放和加速，点开就能改。按钮可以上下拖动。'));
    tip.append(btn('知道了', null, dismissTip));
    tip.style.bottom = `${fabY() + 2}px`;
    root().append(tip); fab.classList.add('pulse');
    ui.animate(tip, [{opacity: 0, transform: 'translateX(8px)'}, {opacity: 1, transform: 'none'}], {duration: MOTION.slow});
  }
  function dismissTip() {
    if (!tip) return;
    const t = tip; tip = null; fab?.classList.remove('pulse');
    tipPending = false;
    ui.fadeOut(t, MOTION.mid, [{opacity: 1}, {opacity: 0, transform: 'translateX(8px)'}]);
    chrome.storage.local.set({flowQuickTipSeen: true}).catch(() => {});
  }

  // Typing in B 站's search box, comments or danmaku must never be hijacked by the shortcut.
  function editable(e) {
    const t = e.composedPath()[0];
    return !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
  }
  // Alt+T toggles. Listened for on window (earliest), document and inside our shadow root, so it works
  // whatever has focus (the panel itself, the player) and even if a page handler stops the event later.
  // The shortcut is also a browser command (manifest `commands`, default Alt+T, rebindable on the browser's
  // shortcuts page); the service worker forwards it as 'flow-quick-toggle'. The page listener stays as the
  // fallback for when the browser did not bind the key (another extension had it first), and steps aside
  // once the command is bound to a different key. One press must toggle once, whichever path sees it.
  const seenKeys = new WeakSet();
  let boundKey = null; // What the browser reports for the command: 'Alt+T', another key, '' (unbound) or null (unknown).
  // Chrome reports the binding as 'Alt+T' on Windows / Linux and as '⌥T' on macOS.
  const pageKey = () => !boundKey || /^(?:alt\+|option\+|⌥)t$/i.test(boundKey.replace(/\s/g, ''));
  const keyName = () => boundKey || 'Alt+T';
  async function readBoundKey() {
    try { const r = await chrome.runtime.sendMessage({type: 'flow-shortcut'}); if (typeof r?.shortcut === 'string' && r.shortcut !== boundKey) { boundKey = r.shortcut; renderFab(); } } catch (_) {}
  }
  const lastToggle = {key: -1e9, command: -1e9};
  function hotkey(source) {
    const now = performance.now();
    lastToggle[source] = now;
    if (now - lastToggle[source === 'key' ? 'command' : 'key'] < 400) return; // The other path already handled this press.
    if (opening) cancelOpen = true; else toggle();
  }
  function onKey(e) {
    if (seenKeys.has(e)) return; seenKeys.add(e);
    if (pageKey() && e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 't' || e.key === 'T' || e.code === 'KeyT')) {
      const inPanel = host && e.composedPath().includes(host);
      if (editable(e) && !inPanel) return;
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      hotkey('key');
    } else if (e.key === 'Escape' && open) { e.stopPropagation(); close(); }
    else if (e.key === 'Tab' && open && panel && e.composedPath().includes(host)) {
      // Keep keyboard focus inside the panel while it is open.
      const items = [...panel.querySelectorAll('button,input,[tabindex="0"]')].filter(n => !n.disabled && !n.closest('[inert]') && n.offsetParent !== null && n.tabIndex >= 0);
      if (!items.length) return;
      const i = items.indexOf(shadow.activeElement);
      const to = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === -1 || i === items.length - 1 ? 0 : i + 1);
      e.preventDefault(); items[to].focus();
    }
  }
  addEventListener('keydown', onKey, true);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', e => { if (open && host && !e.composedPath().includes(host)) close(); }, true);
  addEventListener('resize', () => { placeFab(); if (open) positionPanel(); }, {passive: true});
  // The native dock appears lazily (e.g. after the first scroll). Look for it on scroll frames only until it
  // has been found (or 60 frames have gone by without one: video pages have none); after that the button is
  // re-placed once per scroll, when it ends, which still catches the dock growing a 回顶部 button.
  let dockFrame = 0;
  const followsDock = () => !!fab && posY == null && !open;
  addEventListener('scroll', () => {
    if (dockFrame) return;
    if (open) dockFrame = requestAnimationFrame(() => { dockFrame = 0; if (open) keepClearOfHeader(); });
    else if (followsDock() && !dockSeen && dockLooks < 60) dockFrame = requestAnimationFrame(() => { dockFrame = 0; dockLooks++; if (followsDock()) placeFab(); });
  }, {passive: true});
  addEventListener('scrollend', () => { if (followsDock()) placeFab(); }, {passive: true});
  document.addEventListener('fullscreenchange', () => { if (open) positionPanel(); });
  addEventListener('btr-watch-layout', () => {
    if (!started) return;
    const before = fab;
    renderFab();
    if (open && before !== fab) positionPanel();
  });
  // The shortcut may have been changed on the browser's page while this tab was in the background.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) readBoundKey(); });

  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (m?.type === 'flow-quick-open') openPanel(m.tab || tab);
    else if (m?.type === 'flow-quick-toggle') hotkey('command');
    // The popup asks this on pages that report no live state (live rooms, the mobile site, space…).
    else if (m?.type === 'flow-quick-ping') reply({ok: true, host: location.hostname});
    return false;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.focusLock) { refreshLock().then(() => rebuildOrPatch()); return; }
    if (area !== 'sync') return;
    // A block list changed, possibly one part of a split one: read the lists whole again.
    if (filt.load && filt.touches?.(changes) && Object.keys(changes).some(k => !(k in DEFAULTS) || filt.LIST_KEYS?.includes(k))) {
      filt.load(chrome.storage.sync).then(v => { Object.assign(s, v); rebuildOrPatch(); }, () => {});
    }
    if (!Object.keys(changes).some(k => k in DEFAULTS)) return;
    for (const k of Object.keys(DEFAULTS)) if (changes[k]) s[k] = changes[k].newValue;
    s = norm(s);
    if (panel) {
      const f = panel.querySelector('.foot .fabtoggle'); if (f) f.textContent = s.quickFab ? '隐藏悬浮按钮' : '显示悬浮按钮';
      rebuildOrPatch(); // Patch immediately, so switches never snap back and forth.
      if (Object.keys(changes).some(k => FOCUS_KEYS.has(k))) refreshUsage().then(() => rebuildOrPatch());
    }
    renderFab();
  });

  let started = false;
  async function start() {
    try {
      const [sync, local, rules] = await Promise.all([chrome.storage.sync.get(DEFAULTS), chrome.storage.local.get(['flowQuickY', 'flowQuickTab', 'flowQuickTipSeen']),
        filt.load ? filt.load(chrome.storage.sync).catch(() => null) : null]);
      s = {...norm(sync), ...rules};
      if (Number.isFinite(local.flowQuickY)) posY = local.flowQuickY;
      tab = isHome() ? 'home' : isPlayer() ? 'play' : TABS.some(([id]) => id === local.flowQuickTab) ? local.flowQuickTab : 'brake';
      await refreshUsage();
      tipPending = !local.flowQuickTipSeen;
      started = true;
      renderFab();
      readBoundKey();
    } catch (_) {}
    setInterval(() => { if (!document.hidden && s.focusEnabled) refreshUsage().then(() => { renderFab(); if (open && tab === 'brake') rebuildOrPatch(); }); }, 30000);
  }

  globalThis.__BTR_QUICK__ = {open: which => openPanel(which), close, toggle};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once: true}); else start();
})();
