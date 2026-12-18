/* 消息 (message.bilibili.com), with the 场记 shell on: the first notification of each day in a list carries
 * data-btr-day (今天, 昨天, 12月15日 周二…), which slate-message.css draws as that day's heading. An attribute, never a
 * node, so B 站's lists, their handlers and their own re-renders are untouched. One observer while the route is on
 * (<html data-btr-surface=message>, slate-surface.js), one pass per frame. */
(function (root) {
  'use strict';

  /* The day of a time B 站 prints: 刚刚, 5分钟前, 3小时前, 18:23, 今天 18:23, 昨天, 前天, 3天前, 12月15日, 12-15 18:23,
   * 2025年12月3日, 2025-12-03. A month and day later than today is last year's. */
  function dayOf(text, now = new Date()) {
    const t = String(text || '').trim();
    if (!t) return null;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const back = n => new Date(today.getFullYear(), today.getMonth(), today.getDate() - n);
    let m;
    if (/^(?:刚刚|今天|\d+\s*(?:秒|分钟|小时)前|\d{1,2}:\d{2}$)/.test(t)) return today;
    if (t.startsWith('昨天')) return back(1);
    if (t.startsWith('前天')) return back(2);
    if ((m = /^(\d+)\s*天前/.exec(t))) return back(+m[1]);
    if ((m = /(\d{4})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})/.exec(t))) return new Date(+m[1], m[2] - 1, +m[3]);
    if ((m = /^(\d{1,2})\s*[月/-]\s*(\d{1,2})/.exec(t))) {
      const d = new Date(today.getFullYear(), m[1] - 1, +m[2]);
      return d > today ? new Date(today.getFullYear() - 1, m[1] - 1, +m[2]) : d;
    }
    return null;
  }
  const WEEK = '日一二三四五六';
  /** 今天, 昨天, then the date (with its weekday within the week, with its year before this one). */
  function dayLabel(day, now = new Date()) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const ago = Math.round((today - day) / 864e5);
    if (ago === 0) return '今天';
    if (ago === 1) return '昨天';
    const md = (day.getMonth() + 1) + '月' + day.getDate() + '日';
    if (day.getFullYear() !== today.getFullYear()) return day.getFullYear() + '年' + md;
    return md + (ago < 7 ? ' 周' + WEEK[day.getDay()] : '');
  }
  const ITEMS = '.interaction-item,.love-item,.notify-item';
  const TIME = '.interaction-item__time,.love-item__time,.notify-item__time';
  /** Mark the first item of each day in each list; items without a readable time belong to the day above them. */
  function label(doc, now = new Date()) {
    const last = new Map();
    for (const item of doc.querySelectorAll(ITEMS)) {
      const day = dayOf(item.querySelector(TIME)?.textContent, now);
      const list = item.parentElement, key = day ? day.getTime() : last.get(list);
      const text = day && key !== last.get(list) ? dayLabel(day, now) : '';
      if (key != null) last.set(list, key);
      if (text) { if (item.getAttribute('data-btr-day') !== text) item.setAttribute('data-btr-day', text); }
      else if (item.hasAttribute('data-btr-day')) item.removeAttribute('data-btr-day');
    }
  }

  if (typeof module === 'object' && module.exports) { module.exports = {dayOf, dayLabel, label}; return; }
  if (window !== window.top) return;
  const html = document.documentElement;
  let watcher = null, frame = 0;
  const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; label(document); }); };
  function sync() {
    const on = html.getAttribute('data-btr-surface') === 'message';
    if (!on) { watcher?.disconnect(); watcher = null; cancelAnimationFrame(frame); frame = 0; return; }
    if (watcher) return;
    if (!document.body) { document.addEventListener('DOMContentLoaded', sync, {once: true}); return; }
    watcher = new MutationObserver(later);
    watcher.observe(document.body, {childList: true, subtree: true});
    later();
  }
  new MutationObserver(sync).observe(html, {attributes: true, attributeFilter: ['data-btr-surface']});
  sync();
})(globalThis);
