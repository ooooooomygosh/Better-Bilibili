/* Only Bilibili's public reply_control.location is displayed. No lookup or IP inference. */
(function (root) {
  'use strict';
  function locationLabel(value) {
    if (typeof value !== 'string') return '';
    const place = value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').replace(/^\s*IP\s*属地\s*[:：]?\s*/i, '').trim();
    if (!place || place.length > 40 || /^(?:未知|未知属地|保密|--|null|undefined)$/i.test(place)) return '';
    // This feature shows a region, never a numeric IP address or HTML from page data.
    if (/\b\d{1,3}(?:\.\d{1,3}){3}\b|[<>]|(?:[\da-f]{0,4}:){2}/i.test(place)) return '';
    return `IP属地：${place}`;
  }
  // Pages that have a comment area. Live rooms never do: their chat and danmaku are not comments, and they
  // insert nodes far too often to be watched for nothing. `path` is the pathname without a language prefix.
  const WWW = /^\/(?:video|bangumi\/play|list|medialist|festival|opus|read|audio|cheese\/play|blackboard|topic|v\/topic)\//i;
  const MOBILE = /^\/(?:video|bangumi\/play|opus|dynamic|read)\//i;
  function hasComments(host, path) {
    const p = String(path || '/');
    if (host === 't.bilibili.com' || host === 'space.bilibili.com') return true; // 动态、空间动态
    if (host === 'www.bilibili.com') return WWW.test(p);
    if (host === 'm.bilibili.com') return MOBILE.test(p);
    return false;
  }
  const api = Object.freeze({locationLabel, hasComments});
  root.__BTR_COMMENT_CORE__ = api;
  if (typeof module === 'object') module.exports = api;
})(globalThis);
