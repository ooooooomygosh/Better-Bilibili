/*
 * Clean share links (page world, video pages).
 *
 * B 站's 分享 button copies 「【标题】 https://www.bilibili.com/video/BV…/?share_source=copy_web&vd_source=…」: the query names the
 * sharer (vd_source is tied to the account) and where it was shared from. Most people press 分享 rather than look for a 「复制链接」
 * item, so the copy itself is where the link has to be cleaned. With the switch cleanShareLink on (the cleaner mirrors it as
 * html[data-btr-clean-share-link]) this file rewrites what B 站 puts on the clipboard to
 *   【标题】
 *   https://www.bilibili.com/video/BV…/
 * keeping only the part (?p=2) and an explicit start time (?t=…). Two ways in: navigator.clipboard.writeText (B 站's copyLink) and
 * the copy event, which covers its execCommand('copy') fallback from the panel's link inputs and a reader's own Ctrl+C on such a link.
 * Text that holds no www.bilibili.com video or bangumi link with extra parameters is never touched.
 */
(function (root) {
  'use strict';
  const PATH = /^\/(video\/(?:BV[\da-z]{10}|av\d+)|bangumi\/play\/(?:ep|ss)\d+)\/?$/i;
  const URLS = /https?:\/\/(?:www\.)?bilibili\.com\/[^\s<>"'【】]+/gi;

  /** One link without tracking, or null when it is not a video/bangumi link. */
  function cleanURL(input) {
    let src;
    try { src = new URL(input); } catch (_) { return null; }
    if (!/^(?:www\.)?bilibili\.com$/i.test(src.hostname)) return null;
    const m = src.pathname.match(PATH);
    if (!m) return null;
    const out = new URL(`https://www.bilibili.com/${m[1]}/`);
    const p = Number(src.searchParams.get('p'));
    if (Number.isInteger(p) && p > 1 && p < 10000) out.searchParams.set('p', String(p));
    const t = Number(src.searchParams.get('t'));
    if (Number.isFinite(t) && t >= 1 && t <= 86400) out.searchParams.set('t', String(Math.floor(t)));
    return out.href;
  }

  /** The clipboard text B 站 meant, cleaned; null when there is nothing to change. */
  function cleanShareText(text) {
    if (typeof text !== 'string' || text.length > 2000) return null;
    let changed = false;
    const swapped = text.replace(URLS, url => {
      const tail = url.match(/[，。,.;；!！?？)）]+$/)?.[0] || '';
      const c = cleanURL(url.slice(0, url.length - tail.length));
      if (!c) return url;
      if (c !== url.slice(0, url.length - tail.length)) changed = true;
      return c + tail;
    });
    // 「【标题】 链接」 becomes two lines, so the link stays tappable on its own in chat apps.
    const pair = swapped.match(/^\s*(【[\s\S]*】)[ \t　]+(https:\/\/www\.bilibili\.com\/\S+)\s*$/);
    if (pair) {
      const two = `${pair[1]}\n${pair[2]}`;
      return changed || two !== text ? two : null;
    }
    return changed ? swapped : null;
  }

  const api = Object.freeze({cleanURL, cleanShareText});
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  if (root.__BTR_SHARE_CLEAN__ || root.top !== root) return;
  Object.defineProperty(root, '__BTR_SHARE_CLEAN__', {value: api});

  const on = () => root.document.documentElement.hasAttribute('data-btr-clean-share-link');

  const Clip = root.Clipboard && root.Clipboard.prototype;
  const write = Clip && Clip.writeText;
  if (typeof write === 'function') {
    const writeText = {writeText(text) {
      if (on()) { const c = cleanShareText(String(text)); if (c) return write.call(this, c); }
      return write.apply(this, arguments);
    }}.writeText;
    Object.defineProperty(Clip, 'writeText', {value: writeText, writable: true, configurable: true, enumerable: true});
  }

  root.addEventListener('copy', event => {
    if (!on() || !event.clipboardData) return;
    const el = root.document.activeElement;
    let text = '';
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && typeof el.selectionStart === 'number') {
      text = el.value.slice(el.selectionStart, el.selectionEnd);
    } else {
      text = String(root.getSelection ? root.getSelection() : '');
    }
    const c = cleanShareText(text);
    if (!c) return;
    event.clipboardData.setData('text/plain', c);
    event.preventDefault();
  }, true);
})(globalThis);
