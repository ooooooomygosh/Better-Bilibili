/* Language paths and legacy video IDs, adapted from Bilibili-thread-ripper (MIT). */
(function (root) {
  'use strict';
  const known = new Set(['zh-hans', 'zh-hant', 'en', 'ja', 'th', 'vi', 'id', 'ar', 'pt', 'es', 'tr', 'ru', 'ms']);
  const languageTag = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i;
  let languageNames;

  function withoutLanguage(pathname) {
    const [, first = '', ...rest] = pathname.split('/');
    if (!languageTag.test(first)) return pathname;
    if (!known.has(first.toLowerCase())) {
      try {
        languageNames ||= new Intl.DisplayNames(['en'], {type: 'language', fallback: 'none'});
        if (!languageNames.of(first)) return pathname;
      } catch (_) { return pathname; }
    }
    return '/' + rest.join('/');
  }

  const alphabet = 'FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf';
  function avToBv(aid) {
    const text = String(aid ?? '').trim();
    if (!/^\d{1,16}$/.test(text)) return '';
    const number = BigInt(text);
    if (number < 1n || number >= 1n << 51n) return '';
    const chars = Array.from('BV1000000000');
    let value = ((1n << 51n) | number) ^ 23442827791579n;
    for (let i = chars.length - 1; value > 0n; i--) {
      chars[i] = alphabet[Number(value % 58n)];
      value /= 58n;
    }
    [chars[3], chars[9]] = [chars[9], chars[3]];
    [chars[4], chars[7]] = [chars[7], chars[4]];
    return chars.join('');
  }

  // Native feed links only include the BV. Validate the inverse before using it for feedback.
  function bvToAv(bv) {
    if (!/^BV1[0-9A-Za-z]{9}$/.test(bv)) return 0;
    let n = 0;
    for (const i of [9,7,5,6,4,8,3,10,11]) {
      const d = alphabet.indexOf(bv[i]);
      if (d < 0) return 0;
      n = n * 58 + d;
    }
    const aid = Number((BigInt(n) & ((1n << 51n) - 1n)) ^ 23442827791579n);
    return avToBv(aid) === bv ? aid : 0;
  }
  const isHomePath = p => /^\/(?:index\.html)?$/i.test(withoutLanguage(p));
  const api = Object.freeze({withoutLanguage, isHomePath, avToBv, bvToAv});
  root.__BTR_BILIBILI_SITE__ = api;
  if (typeof module === 'object') module.exports = api;
})(globalThis);
