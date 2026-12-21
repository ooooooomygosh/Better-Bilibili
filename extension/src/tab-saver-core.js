/* BiliThrottle 标签页省内存 — pure rules, shared by the service worker, the pages and the tests.
 *
 * What counts as "sleeping": chrome.tabs.discard, the browser's own discard. The tab keeps its title and place in the
 * strip and reloads when clicked; no stand-in page is ever loaded (that is what got the old suspender extensions into
 * trouble). Only fields that tabs.query gives without the "tabs" permission are needed: id, active, pinned, audible,
 * discarded, autoDiscardable, highlighted, lastAccessed. The URL is read only when the user has granted "tabs", and
 * only for the whitelist and for skipping browser-internal pages.
 */
(function (root) {
  'use strict';
  const IDLE_CHOICES = [15, 30, 60, 120];
  const MIN = 60 * 1000;
  const DEFAULTS = Object.freeze({enabled: false, idleMin: 30, pressure: true, pressurePct: 12, guardForms: false, whitelist: []});
  // Under memory pressure a tab only needs to have been left alone for a few minutes, oldest first, a few per minute.
  const PRESSURE_MIN_IDLE = 3 * MIN;
  const PRESSURE_BATCH = 3;
  const SWEEP_CAP = 25;
  const MAX_WHITELIST = 200;

  function hostOf(url) {
    try { const u = new URL(String(url)); return /^(https?|file):$/.test(u.protocol) ? u.hostname.toLowerCase().replace(/^www\./, '') : ''; } catch (_) { return ''; }
  }
  // example.com covers example.com and every subdomain; www. is ignored on both sides.
  function cleanHost(s) { return String(s || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/^www\./, ''); }
  function listed(host, whitelist) {
    if (!host) return false;
    return whitelist.some(w => host === w || host.endsWith('.' + w));
  }
  function normalize(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const idle = Number(r.idleMin);
    const pct = Number(r.pressurePct);
    const seen = new Set();
    const whitelist = [];
    for (const w of Array.isArray(r.whitelist) ? r.whitelist : []) {
      const h = cleanHost(w);
      if (h && /^[a-z0-9.\-[\]:]+$/.test(h) && !seen.has(h) && whitelist.length < MAX_WHITELIST) { seen.add(h); whitelist.push(h); }
    }
    return {
      enabled: r.enabled === true,
      idleMin: IDLE_CHOICES.includes(idle) ? idle : DEFAULTS.idleMin,
      pressure: r.pressure !== false,
      pressurePct: Number.isFinite(pct) ? Math.min(40, Math.max(5, Math.round(pct))) : DEFAULTS.pressurePct,
      guardForms: r.guardForms === true,
      whitelist
    };
  }

  // Milliseconds since the tab was last in front. Chrome 121+ gives lastAccessed; before that the worker's own
  // `tracked` map ({id: ms}) stands in, filled by the sweeps themselves (see noteActive), so no tab event is listened to.
  function lastActive(tab, tracked) {
    if (Number.isFinite(tab.lastAccessed) && tab.lastAccessed > 0) return tab.lastAccessed;
    const t = tracked && tracked[tab.id];
    return Number.isFinite(t) ? t : NaN;
  }
  // Returns the updated map: front tabs are stamped now, tabs not seen before are stamped now (idle counts from first
  // sight), tabs that are gone are dropped.
  function noteActive(tabs, tracked, now) {
    const next = {};
    for (const t of tabs) {
      const was = tracked && tracked[t.id];
      next[t.id] = t.active || !Number.isFinite(was) ? now : was;
    }
    return next;
  }

  // Why a tab must stay awake, or '' when it may sleep. `urlsVisible` is false when tabs.query returned no URLs.
  function veto(tab, o) {
    if (!tab || !Number.isInteger(tab.id) || tab.id < 0) return 'id';
    if (tab.discarded) return 'asleep';
    if (tab.active) return 'active';
    if (tab.highlighted) return 'selected';
    if (tab.pinned) return 'pinned';
    if (tab.audible) return 'audible';
    if (tab.autoDiscardable === false) return 'protected';
    if (tab.status === 'loading') return 'loading';
    if (o.urlsVisible && typeof tab.url === 'string') {
      if (!/^(https?|file):/i.test(tab.url)) return 'internal';
      const host = hostOf(tab.url);
      if (!host && !/^file:/i.test(tab.url)) return 'internal';   // chrome://, edge://, chrome-extension://, about:, data:, view-source: …
      if (listed(host, o.whitelist)) return 'whitelist';
    } else if (o.whitelist.length) return 'whitelist-blind';  // a whitelist that cannot be checked protects nothing, so sleep nothing
    return '';
  }
  const urlsVisible = tabs => tabs.length > 0 && tabs.some(t => typeof t.url === 'string' && t.url !== '');

  function eligible(tabs, o) {
    const now = o.now, tracked = o.tracked, vis = o.urlsVisible !== false && urlsVisible(tabs);
    const out = [];
    for (const t of tabs) {
      if (veto(t, {whitelist: o.whitelist || [], urlsVisible: vis})) continue;
      const last = lastActive(t, tracked);
      if (!Number.isFinite(last) && !o.ignoreAge) continue;
      out.push({id: t.id, idleMs: Number.isFinite(last) ? Math.max(0, now - last) : 0, windowId: t.windowId});
    }
    return out.sort((a, b) => b.idleMs - a.idleMs || a.id - b.id);
  }

  function underPressure(mem, pct) {
    if (!mem || !(mem.capacity > 0) || !Number.isFinite(mem.availableCapacity)) return false;
    return mem.availableCapacity / mem.capacity < pct / 100;
  }

  // The automatic pass. Oldest first in both rules. Returns ids plus why, so the worker and the tests see the same thing.
  function plan({tabs, now, settings, memory, tracked}) {
    const s = normalize(settings);
    if (!s.enabled) return {ids: [], idle: [], pressure: [], pressured: false};
    const list = eligible(tabs, {now, tracked, whitelist: s.whitelist});
    const idle = list.filter(t => t.idleMs >= s.idleMin * MIN).slice(0, SWEEP_CAP).map(t => t.id);
    const pressured = s.pressure && underPressure(memory, s.pressurePct);
    const pressure = pressured ? list.filter(t => t.idleMs >= PRESSURE_MIN_IDLE && !idle.includes(t.id)).slice(0, PRESSURE_BATCH).map(t => t.id) : [];
    return {ids: [...idle, ...pressure], idle, pressure, pressured};
  }

  // 「现在让其他标签页休眠」: everything that may sleep in one window, no idle time asked for.
  function sleepOthers({tabs, windowId, settings, tracked, now}) {
    const s = normalize(settings);
    const inWindow = tabs.filter(t => windowId == null || t.windowId === windowId);
    return eligible(inWindow, {now: now || Date.now(), tracked: tracked || {}, whitelist: s.whitelist, ignoreAge: true}).map(t => t.id);
  }

  function addHost(settings, host) {
    const s = normalize(settings), h = cleanHost(host);
    if (!h || s.whitelist.includes(h)) return s;
    return normalize({...s, whitelist: [...s.whitelist, h]});
  }
  function removeHost(settings, host) {
    const s = normalize(settings), h = cleanHost(host);
    return {...s, whitelist: s.whitelist.filter(x => x !== h)};
  }

  // Run in the page (chrome.scripting.executeScript func): true when something typed in has not been sent yet.
  // Self-contained: it is serialised, so it may not use anything outside its own body.
  function pageHasUnsavedInput() {
    try {
      const textual = /^(text|search|email|url|tel|number|password|date|datetime-local|month|week|time)$/;
      for (const el of document.querySelectorAll('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) {
        const tag = el.tagName;
        if (tag === 'INPUT') {
          if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked !== el.defaultChecked) return true; }
          else if (textual.test(el.type) && el.value !== el.defaultValue) return true;
        } else if (tag === 'TEXTAREA') { if (el.value !== el.defaultValue) return true; }
        else if (tag === 'SELECT') { for (const o of el.options) if (o.selected !== o.defaultSelected) return true; }
        else if ((el.textContent || '').trim()) return true;
      }
    } catch (_) { return true; }
    return false;
  }

  const api = Object.freeze({IDLE_CHOICES, DEFAULTS, PRESSURE_MIN_IDLE, PRESSURE_BATCH, SWEEP_CAP, MAX_WHITELIST, hostOf, cleanHost, listed, normalize,
    lastActive, noteActive, veto, urlsVisible, eligible, underPressure, plan, sleepOthers, addHost, removeHost, pageHasUnsavedInput});
  root.__BTR_TAB_SAVER_CORE__ = api;
  if (typeof module === 'object') module.exports = api;
})(globalThis);
