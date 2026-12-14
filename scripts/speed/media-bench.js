// Run in an offline Chromium page. Use real Range handling with synthetic 206 bodies.
() => {
  const core = window.__BILI_RANGE_CORE__, ai = window.__BTR_AI_CORE__;
  const length = 512 * 1024, end = length - 1, range = {start: 0, end, length};
  const data = new Uint8Array(length);
  for (let i = 0; i < length; ++i) data[i] = i % 251;
  const cache = core.createRangeCache(2 * length);
  cache.put('one', 0, data, length);
  for (let i = 0; i < length; i += 65536) cache.put('eight', i, data.subarray(i, i + 65536), length);
  const header = cache.prefixLength
    ? () => cache.prefixLength('one', 0, 262143)
    : () => cache.prefix('one', 0, 262143).bytes.byteLength;
  const read = cache.prefixView
    ? key => cache.prefixView(key, 0, end).bytes
    : key => cache.get(key, 0, end).bytes;
  const urls = () => ['https://test.bilivideo.com/v.m4s'];
  const resolver = {urls, ordered: urls, rangeCandidates: urls, allows: () => true, speed: () => 0,
    sample() {}, success() {}, failure(url, error) { throw error; }};
  const downloader = window.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({
    getSettings: () => ({autoConcurrency: false, concurrency: 8, smartPolicy: false}),
    nativeFetch: async (url, init) => {
      const r = core.parseRangeHeader(new Headers(init.headers).get('range'));
      return new Response(data.subarray(r.start, r.end + 1), {
        status: 206, headers: {'content-range': 'bytes ' + r.start + '-' + r.end + '/' + length}
      });
    }
  });
  const cdn = window.__BILI_CDN_RESOLVER_FACTORY__;
  const rep = {baseUrl: urls()[0], backupUrl: ['https://b.bilivideo.com/v.m4s']};
  const routes = cdn.createResolver(rep, () => 'auto', cdn.createBanList());
  const expected = cdn.representationUrls(rep, 'auto');
  const encoded = ai.toBase64(data);
  const operations = {
    addresses: () => routes.urls(),
    selection: () => routes.rangeCandidates({explore: false}),
    header,
    segment: () => read('one'),
    stitched: () => read('eight'),
    encode: () => ai.toBase64(data),
    decode: () => ai.fromBase64(encoded),
    single: async () => (await downloader.downloadRange(range, resolver, {parallel: false})).bytes,
    parallel: async () => (await downloader.downloadRange(range, resolver)).bytes,
    streamed: async () => {
      const parts = [];
      await downloader.downloadRange(range, resolver, {onOrderedChunk: bytes => parts.push(bytes)});
      return parts;
    }
  };
  window.validate = async () => {
    const counts = {};
    for (const [name, op] of Object.entries(operations)) {
      // Count direct typed-array allocations by the extension, excluding Response internals.
      const Native = window.Uint8Array;
      let allocated = 0, result;
      window.Uint8Array = class extends Native {
        constructor(...args) {
          super(...args);
          if (typeof args[0] === 'number') allocated += this.byteLength;
        }
        static [Symbol.hasInstance](value) { return value instanceof Native; }
      };
      try { result = await op(); } finally { window.Uint8Array = Native; }
      if (name === 'addresses' || name === 'selection') {
        const list = name === 'addresses' ? expected : expected.slice(0, 2);
        if (JSON.stringify(result) !== JSON.stringify(list)) throw Error(name);
      } else if (name === 'header') {
        if (result !== 262144) throw Error(name);
      } else {
        if (name === 'encode') result = Uint8Array.from(atob(result), c => c.charCodeAt(0));
        let at = 0;
        for (const bytes of Array.isArray(result) ? result : [result]) {
          for (const byte of bytes) if (byte !== data[at++]) throw Error(name + ' byte ' + at);
        }
        if (at !== length) throw Error(name + ' length ' + at);
      }
      if (name !== 'encode' && name !== 'decode') counts[name] = allocated;
    }
    return counts;
  };
  window.measure = async name => {
    const op = operations[name], asyncOp = op.constructor.name === 'AsyncFunction';
    let n = 0, elapsed = 0, sink = 0;
    const start = performance.now();
    do {
      const batch = Math.max(1, Math.min(n, 65536));
      for (let i = 0; i < batch; ++i) {
        const value = asyncOp ? await op() : op();
        sink += typeof value === 'number' ? value : value.length;
        window.lastResult = value;
      }
      n += batch;
      elapsed = performance.now() - start;
    } while (elapsed < 12);
    if (!sink) throw Error(name);
    return elapsed / n;
  };
  return Object.keys(operations);
}
