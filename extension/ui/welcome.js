'use strict';
const $ = id => document.getElementById(id);
const PRESETS = [
  {focusEnabled: false},
  {focusEnabled: true, focusWindowMinutes: 45, focusWeeklyHours: 5, focusWindowVideos: 0, focusSessionMinutes: 25, focusBreakMinutes: 5},
  {focusEnabled: true, focusWindowMinutes: 90, focusWeeklyHours: 10, focusWindowVideos: 0, focusSessionMinutes: 25, focusBreakMinutes: 5},
  {focusEnabled: true, focusWindowMinutes: 180, focusWeeklyHours: 20, focusWindowVideos: 0, focusSessionMinutes: 50, focusBreakMinutes: 10}
];
const keys = {sbEnabled: true, sbChosen: false, ...globalThis.__BTR_HOME_CORE__.defaults, ...globalThis.__BTR_FOCUS_CORE__.defaults};

const ui = globalThis.__BTR_UI__;
if (/mac/i.test(navigator.userAgentData?.platform || navigator.platform)) {
  document.querySelector('.key-alt').textContent = '⌥';
  document.querySelector('.key-primary').textContent = '⌘';
}
// An unanswered question has one keyboard entry, just like a selected one.
for (const group of document.querySelectorAll('[role=radiogroup]')) {
  group.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    const buttons = [...group.querySelectorAll('button')];
    const current = buttons.indexOf(event.target);
    if (current < 0) return;
    const indexes = {ArrowLeft:current-1, ArrowRight:current+1, ArrowUp:current-1, ArrowDown:current+1, Home:0, End:buttons.length-1};
    if (!Object.hasOwn(indexes,event.key)) return;
    event.preventDefault();
    const next = buttons[(indexes[event.key]+buttons.length)%buttons.length];
    next.focus({preventScroll:true});
    next.click();
  });
}
function said(text, kind) { ui.flash($('saved'), text, kind); }
function show(s) {
  for (const b of document.querySelectorAll('#modes button')) b.setAttribute('aria-checked', String(s.homeModeChosen && (b.dataset.mode === 'infinite') === (s.homeInfinite === true)));
  for (const b of document.querySelectorAll('#sbChoice button')) b.setAttribute('aria-checked', String(!!s.sbChosen && (b.dataset.sb === '1') === s.sbEnabled));
  for (const group of document.querySelectorAll('[role=radiogroup]')) {
    const chosen = group.querySelector('[aria-checked=true]') || group.querySelector('button');
    for (const button of group.querySelectorAll('button')) button.tabIndex = button === chosen ? 0 : -1;
  }
  const active = PRESETS.findIndex(p => Object.entries(p).every(([k, v]) => s[k] === v));
  document.querySelectorAll('#presets button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.p) === (s.focusEnabled ? active : 0))));
}
async function load() { show(await chrome.storage.sync.get(keys)); }

document.querySelectorAll('#modes button').forEach(b => b.addEventListener('click', async () => {
  const inf = b.dataset.mode === 'infinite';
  try { await chrome.storage.sync.set({homeInfinite: inf, homeModeChosen: true}); }
  catch(e) { said(e.message,'error'); return; }
  said(inf ? '已选「往下刷」：打开 B 站首页，一直往下刷就行。' : '已选「换一批」：一屏一屏挑，换过的每一批都能翻回去。', 'ok');
  load();
}));
// Watch limits go through the service worker, so a self-discipline lock can hold back loosening.
document.querySelectorAll('#presets button').forEach(b => b.addEventListener('click', async () => {
  try {
    const r = await chrome.runtime.sendMessage({type: 'focus-set', changes: PRESETS[Number(b.dataset.p)]});
    if (r?.error) throw new Error(r.error);
    const later = Object.values(r?.deferred || {});
    if (later.length) said(`自律锁开启中：放宽的部分将在 ${globalThis.__BTR_FOCUS_CORE__.fmtReset(Math.max(...later))} 生效。`);
    else said(b.dataset.p === '0' ? '已关闭观看额度。之前设的时长都还在，随时可以在快捷面板里重新打开。' : `已设为「${b.querySelector('b').textContent}」，从下一次观看开始计量。`, 'ok');
  } catch (e) { said(e.message, 'error'); }
  load();
}));
document.querySelectorAll('#sbChoice button').forEach(b => b.addEventListener('click', async () => {
  const on = b.dataset.sb === '1';
  try { await chrome.storage.sync.set({sbEnabled: on, sbChosen: true}); }
  catch(e) { said(e.message,'error'); return; }
  said(on ? '已开启空降助手：打开任意视频即可，弹窗里有一键开关。' : '好的，空降助手先关着。想用时在弹窗里打开就行。', 'ok');
  load();
}));
// AI 助手 stays off until a model is configured; the button opens its own page (reusing an open one).
$('aiSetup').addEventListener('click', async () => {
  let r = null;
  try { r = await chrome.runtime.sendMessage({type: 'ai-open-settings'}); } catch (_) {}
  if (!r?.ok) window.open('ai.html', '_blank', 'noopener');
});
async function aiState() {
  let r = null;
  try { r = await chrome.runtime.sendMessage({type: 'ai-status'}); } catch (_) {}
  if (!r?.ok) return;
  $('aiState').textContent = !r.configured ? '默认关着，不配置就不会发出任何请求。'
    : `已配置 ${[r.providerName, r.model].filter(Boolean).join(' · ')}，${r.enabled ? '已开启。' : '还没开启。'}`;
}
aiState();
window.addEventListener('focus', aiState);
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'sync' && changes.aiEnabled || area === 'local' && changes.aiConfig) aiState(); });
for (const n of document.querySelectorAll('[data-version]')) n.textContent = chrome.runtime.getManifest().version;
load().catch(e => said(e.message, 'error'));
