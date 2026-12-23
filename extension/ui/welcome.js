'use strict';
const $ = id => document.getElementById(id), all = (s, n = document) => [...n.querySelectorAll(s)];
const ui = globalThis.__BTR_UI__, {motion} = ui, focus = globalThis.__BTR_FOCUS_CORE__;
const STEPS = ['home', 'time', 'skip', 'save', 'done'], VIEWS = ['hello', ...STEPS, 'guide'];
const PRESETS = [
  {focusEnabled: false},
  {focusEnabled: true, focusWindowMinutes: 45, focusWeeklyHours: 5, focusWindowVideos: 0, focusSessionMinutes: 25, focusBreakMinutes: 5},
  {focusEnabled: true, focusWindowMinutes: 90, focusWeeklyHours: 10, focusWindowVideos: 0, focusSessionMinutes: 25, focusBreakMinutes: 5},
  {focusEnabled: true, focusWindowMinutes: 180, focusWeeklyHours: 20, focusWindowVideos: 0, focusSessionMinutes: 50, focusBreakMinutes: 10}
];
const KEYS = {sbEnabled: true, sbChosen: false, ...globalThis.__BTR_HOME_CORE__.defaults, ...focus.defaults};
// What each picture (ui/scenes.js) shows, before and after a choice.
const show = {mode: 'batch', preset: 2, skip: true};

const pictures = {};
for (const [step, sel] of [['home', '.sc-home'], ['time', '.sc-time'], ['skip', '.sc-skip'], ['save', '.sc-save']]) pictures[step] = globalThis.__BTR_SCENES__.play(document.querySelector(sel), show, PRESETS);

/* ---------- going from step to step ---------- */
let at = '', flying = 0;
function draw(view, how) {
  if (view === at) return;
  const from = at && $(at), to = $(view), i = STEPS.indexOf(view), ahead = VIEWS.indexOf(view) >= VIEWS.indexOf(at) ? 1 : -1, turn = ++flying;
  pictures[at]?.stop();
  at = view; document.body.dataset.at = view;
  $('leave').hidden = view === 'done' || view === 'guide';
  document.querySelector('.w-nav').hidden = i < 0;
  document.querySelector('.w-bar').hidden = view === 'guide';
  for (const b of all('#dots button')) b.dataset.go === view ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current');
  label();
  const arrive = () => {
    if (turn !== flying) return;
    for (const id of VIEWS) $(id).hidden = id !== view;
    for (const n of all('.w-copy,.w-art', to)) n.getAnimations().forEach(a => a.cancel());
    pictures[view]?.start();
    if (how !== 'first') { scrollTo(0, 0); $(`${view}-t`).focus({preventScroll: true}); }
    if (ui.reduced.matches || view === 'guide') return;
    const parts = i < 0 ? [...to.children] : [...to.querySelector('.w-copy').children];
    parts.forEach((n, k) => n.animate([{opacity: 0, transform: `translate${i < 0 ? 'Y(12px)' : `X(${ahead * 28}px)`}`}, {opacity: 1, transform: 'none'}], {duration: motion.SPRINGS.soft.ms, delay: k * 45, easing: motion.CURVE.soft, fill: 'backwards'}));
    to.querySelector('.w-art')?.animate([{opacity: 0, transform: `translateX(${ahead * 56}px) scale(.98)`}, {opacity: 1, transform: 'none'}], {duration: motion.SPRINGS.soft.ms + 80, delay: 60, easing: motion.CURVE.soft, fill: 'backwards'});
  };
  if (!from || ui.reduced.matches) return arrive();
  from.animate([{opacity: 1, transform: 'none'}, {opacity: 0, transform: `translateX(${-ahead * 16}px)`}], {duration: 130, easing: 'ease-in', fill: 'forwards'}).finished.then(a => { arrive(); a.cancel(); }, arrive);
}
const go = view => { if (view !== at) location.hash = view; };
const here = () => VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'hello';
addEventListener('hashchange', () => draw(here()));
const near = d => STEPS[STEPS.indexOf(at) + d];
$('start').addEventListener('click', () => go('home'));
$('again').addEventListener('click', () => go('home'));
$('back').addEventListener('click', () => go(near(-1) || 'hello'));
$('next').addEventListener('click', () => { if (near(1)) go(near(1)); else location.href = 'https://www.bilibili.com/'; });
for (const b of all('#dots button')) b.addEventListener('click', () => go(b.dataset.go));

/* ---------- choices ---------- */
let chosen = {};
const group = {home: '#modes', time: '#presets', skip: '#sbChoice'};
function label() { $('next').firstElementChild.textContent = at === 'done' ? '打开 B 站' : group[at] && !document.querySelector(`${group[at]} [aria-checked=true]`) ? '跳过' : '继续'; }
function check(list, is) {
  let on = null;
  for (const b of list) { const yes = is(b); b.setAttribute('aria-checked', String(yes)); if (yes) on = b; }
  for (const b of list) b.tabIndex = b === (on || list[0]) ? 0 : -1;
}
function paint(s) {
  chosen = s;
  const preset = s.focusEnabled ? PRESETS.findIndex(p => Object.entries(p).every(([k, v]) => s[k] === v)) : picked ? 0 : -1;
  check(all('#modes button'), b => s.homeModeChosen === true && (b.dataset.mode === 'infinite') === (s.homeInfinite === true));
  check(all('#presets button'), b => Number(b.dataset.p) === preset);
  check(all('#sbChoice button'), b => !!s.sbChosen && (b.dataset.sb === '1') === s.sbEnabled);
  const next = {mode: s.homeModeChosen && s.homeInfinite ? 'infinite' : 'batch', preset: preset < 0 ? 2 : preset, skip: !(s.sbChosen && !s.sbEnabled)};
  const changed = Object.keys(next).some(k => next[k] !== show[k]);
  Object.assign(show, next);
  if (changed) pictures[at]?.start();
  label();
}
let picked = false;
const load = async () => { picked ||= (await chrome.storage.local.get({welcomeFree: false})).welcomeFree; paint(await chrome.storage.sync.get(KEYS)); };
const said = (text, kind) => ui.flash($('saved'), text, kind);
function choose(list, save) {
  for (const b of list) b.addEventListener('click', async () => { try { await save(b); } catch (e) { said(e.message, 'error'); } load(); });
}
choose(all('#modes button'), b => chrome.storage.sync.set({homeInfinite: b.dataset.mode === 'infinite', homeModeChosen: true}));
choose(all('#sbChoice button'), b => chrome.storage.sync.set({sbEnabled: b.dataset.sb === '1', sbChosen: true}));
// Limits go through the service worker, so a lock can hold back loosening.
choose(all('#presets button'), async b => {
  const r = await chrome.runtime.sendMessage({type: 'focus-set', changes: PRESETS[Number(b.dataset.p)]});
  if (r?.error) throw new Error(r.error);
  picked = b.dataset.p === '0'; await chrome.storage.local.set({welcomeFree: picked});
  const later = Object.values(r?.deferred || {});
  if (later.length) said(`自律锁开着，放宽的部分 ${focus.fmtReset(Math.max(...later))} 生效。`);
});
for (const box of all('[role=radiogroup]')) box.addEventListener('keydown', e => {
  if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
  const list = all('button', box), i = list.indexOf(e.target), to = {ArrowLeft: i - 1, ArrowUp: i - 1, ArrowRight: i + 1, ArrowDown: i + 1, Home: 0, End: list.length - 1}[e.key];
  if (i < 0 || to === undefined) return;
  e.preventDefault();
  const b = list[(to + list.length) % list.length];
  b.focus({preventScroll: true}); b.click();
});
globalThis.__BTR_SITE__.xButton($('saveX'), text => { $('xNote').textContent = text; });

/* ---------- AI: off until a model is set up on its own page ---------- */
$('aiSetup').addEventListener('click', async () => {
  let r = null;
  try { r = await chrome.runtime.sendMessage({type: 'ai-open-settings'}); } catch (_) {}
  if (!r?.ok) window.open('ai.html', '_blank', 'noopener');
});
const AI = $('aiState').textContent;
async function aiState() {
  let r = null;
  try { r = await chrome.runtime.sendMessage({type: 'ai-status'}); } catch (_) {}
  if (r?.ok) $('aiState').textContent = r.configured ? `${[r.providerName, r.model].filter(Boolean).join(' · ')}，${r.enabled ? '已开启' : '还没开启'}` : AI;
}
aiState();
addEventListener('focus', aiState);
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'sync' && c.aiEnabled || area === 'local' && c.aiConfig) aiState();
  if (area === 'sync' && Object.keys(KEYS).some(k => k in c)) load();
});

/* ---------- the page itself ---------- */
const mac = /mac/i.test(navigator.userAgentData?.platform || navigator.platform);
if (mac) { for (const k of all('.key-alt')) k.textContent = '⌥'; for (const k of all('.key-primary')) k.textContent = '⌘'; }
for (const n of all('[data-version]')) n.textContent = chrome.runtime.getManifest().version;
// Screenshots follow the page's light or dark.
const shots = () => { const dark = getComputedStyle(document.documentElement).colorScheme.includes('dark'); for (const i of all('[data-shot]')) { const src = `img/${i.dataset.shot}${dark ? '-dark' : ''}.webp`; if (i.getAttribute('src') !== src) i.setAttribute('src', src); } };
shots();
new MutationObserver(shots).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
load().catch(e => said(e.message, 'error')).finally(() => draw(here(), 'first'));
