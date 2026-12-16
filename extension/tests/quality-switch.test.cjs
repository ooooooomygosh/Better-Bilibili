'use strict';
// 平滑切换清晰度 (upstream ec1880d1, dev/native-mse-quality-test.js): a change of quality in the
// full takeover splices the new quality into the playing video track. The upstream test plays
// real media from its dev server; this one runs the shipped native-mse-player.js in a vm
// context against a MediaSource, a media element and a downloader made for the test, so every
// step of the buffer is on record and nothing touches the network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');
const SEGMENT_SECONDS = 2, SEGMENT_COUNT = 600;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, what, timeout = 4000) {
  const from = Date.now();
  while (Date.now() - from < timeout) {
    if (check()) return;
    await sleep(5);
  }
  assert.fail(`timed out waiting for ${what}`);
}

const mime = codecs => `video/mp4; codecs="${codecs}"`;
const rendition = (id, codecs, height) => ({
  id, codecs, height, width: Math.round(height * 16 / 9), mimeType: id > 30000 ? 'audio/mp4' : 'video/mp4', bandwidth: id > 30000 ? 128000 : height * 2000,
  baseUrl: `https://upos-sz-mirrorali.bilivideo.com/${id}-${codecs.slice(0, 4)}.m4s`,
  segment_base: {initialization: '0-99', index_range: '100-999'}
});
const AVC = {80: 'avc1.640032', 64: 'avc1.64001F', 32: 'avc1.64001E'};

// options.videos: the video renditions of the playinfo. options.settings: stored settings.
// options.shortTimeout: the wait for a new quality's first fragment ends after 80 ms.
function stage(options = {}) {
  const tagOf = new WeakMap();
  const made = [];
  const env = {
    downloads: [], fatal: [], states: [], plays: 0, objectUrls: 0,
    // (download) => a promise the download waits for, or nothing. Used to hold or fail one.
    hold: null,
    changeTypeThrows: false,
    // (buffer, tag) => true to fail this append the way a decoder does, or after how many ms.
    appendFails: null
  };

  class FakeSourceBuffer extends EventTarget {
    constructor(type) {
      super();
      this.kind = type.startsWith('audio') ? 'audio' : 'video';
      this.type = type;
      this.updating = false;
      this.spans = [];
      this.log = [];
    }

    get buffered() {
      const ranges = [];
      for (const span of this.spans) {
        const last = ranges.at(-1);
        if (last && span.start - last[1] < 0.01) last[1] = span.end;
        else ranges.push([span.start, span.end]);
      }
      return {length: ranges.length, start: index => ranges[index][0], end: index => ranges[index][1]};
    }

    cut(start, end) {
      this.spans = this.spans.flatMap(span => {
        if (span.end <= start || span.start >= end) return [span];
        return [span.start < start ? {...span, end: start} : null, span.end > end ? {...span, start: end} : null].filter(Boolean);
      });
    }

    // failed: true, or the milliseconds after which the write fails.
    finish(change, failed = false) {
      if (this.updating) throw new DOMException('still updating', 'InvalidStateError');
      this.updating = true;
      setTimeout(() => {
        if (!failed) change();
        this.updating = false;
        if (failed) this.dispatchEvent(new Event('error'));
        this.dispatchEvent(new Event('updateend'));
      }, typeof failed === 'number' ? failed : 1);
    }

    appendBuffer(bytes) {
      const tag = tagOf.get(bytes) || metaTag(bytes, 'init') || {};
      this.log.push({op: 'append', rep: tag.rep, part: tag.segment ? tag.segment.index : tag.part});
      this.finish(() => {
        if (!tag.segment) return;
        this.cut(tag.segment.startTime, tag.segment.endTime);
        this.spans.push({start: tag.segment.startTime, end: tag.segment.endTime, rep: tag.rep});
        this.spans.sort((a, b) => a.start - b.start);
      }, env.appendFails?.(this, tag) || false);
    }

    remove(start, end) {
      this.log.push({op: 'remove', start, end});
      this.finish(() => this.cut(start, end));
    }

    abort() { this.log.push({op: 'abort'}); }

    changeType(type) {
      this.log.push({op: 'changeType', type});
      if (env.changeTypeThrows) throw new DOMException('not supported', 'NotSupportedError');
      this.type = type;
    }
  }

  class FakeMediaSource extends EventTarget {
    static isTypeSupported() { return true; }

    constructor() {
      super();
      this.readyState = 'closed';
      this.duration = NaN;
      this.sourceBuffers = [];
      setTimeout(() => { this.readyState = 'open'; this.dispatchEvent(new Event('sourceopen')); }, 0);
    }

    addSourceBuffer(type) {
      const buffer = new FakeSourceBuffer(type);
      this.sourceBuffers.push(buffer);
      made.push(buffer);
      return buffer;
    }

    endOfStream() { this.readyState = 'ended'; }
  }

  // The media element: the clock only moves when the test moves it.
  class FakeVideo extends EventTarget {
    constructor() {
      super();
      this.time = 0; this.stopped = true;
      this.src = ''; this.currentSrc = ''; this.srcObject = null; this.dataset = {};
      this.volume = 1; this.muted = false; this.playbackRate = 1; this.seeking = false; this.ended = false;
    }
    get paused() { return this.stopped; }
    get currentTime() { return this.time; }
    set currentTime(value) { this.time = Number(value) || 0; }
    pause() { if (!this.stopped) { this.stopped = true; this.dispatchEvent(new Event('pause')); } }
    play() {
      env.plays += 1;
      if (this.stopped) { this.stopped = false; this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing')); }
      return Promise.resolve();
    }
    load() { this.stopped = true; this.time = 0; this.dispatchEvent(new Event('loadstart')); }
    getAttribute(name) { return name === 'src' ? this.src || null : null; }
    setAttribute(name, value) { if (name === 'src') this.src = value; }
    removeAttribute(name) { if (name === 'src') this.src = ''; }
  }
  const video = new FakeVideo();
  const container = {dataset: {}, querySelector: selector => (selector === 'video' ? video : null), querySelectorAll: () => []};

  const segmentsOf = rep => Array.from({length: SEGMENT_COUNT}, (_item, index) => ({
    index, rep, start: 1000 + index * 1000, end: 1999 + index * 1000, length: 1000,
    startTime: index * SEGMENT_SECONDS, endTime: (index + 1) * SEGMENT_SECONDS, durationSeconds: SEGMENT_SECONDS
  }));
  const settings = {enabled: true, mode: 'mainland', concurrency: 8, autoConcurrency: false, ...options.settings};
  const sandbox = {
    console, URLSearchParams, AbortController, AbortSignal, DOMException, Event, EventTarget, queueMicrotask, performance,
    clearTimeout, clearInterval, setInterval,
    setTimeout: (handler, ms, ...rest) => setTimeout(handler, options.shortTimeout && ms >= 20000 ? 80 : ms, ...rest),
    URL: class extends URL {
      static createObjectURL() { return `blob:https://www.bilibili.com/test-${++env.objectUrls}`; }
      static revokeObjectURL() {}
    },
    MutationObserver: class { observe() {} disconnect() {} },
    MediaSource: FakeMediaSource,
    navigator: {},
    location: {href: 'https://www.bilibili.com/video/BV1fixture001/', hostname: 'www.bilibili.com'},
    document: {querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({}), head: {append() {}}, documentElement: null},
    __BILI_SIDX__: {
      parseSidx: bytes => ({segments: segmentsOf((tagOf.get(bytes) || metaTag(bytes, 'index')).rep)}),
      segmentIndexAt: (segments, seconds) => Math.max(0, Math.min(segments.length - 1, Math.floor(seconds / SEGMENT_SECONDS)))
    },
    __BILI_CDN_RESOLVER_FACTORY__: {createResolver: representation => ({rep: Number(representation.id), status: () => []})},
    __BILI_IDM_DOWNLOADER_FACTORY__: {
      autoConcurrency: {newSession() {}, buffer() {}, stall() {}},
      createDownloader: () => ({
        async downloadRange(range, resolver, request) {
          const bytes = new Uint8Array(8);
          const download = {kind: request.kind, rep: resolver.rep, index: range.index, aborted: false, done: false};
          if (request.kind === 'meta') {
            // init and index come in one request now (and are sliced apart): every 4-byte word
            // of the answer names the rendition, so each slice still says whose it is.
            const meta = new Uint8Array(range.length);
            const view = new DataView(meta.buffer);
            for (let at = 0; at + 4 <= meta.length; at += 4) view.setUint32(at, (0xB7 << 24) | resolver.rep);
            env.metaRequests = (env.metaRequests || 0) + 1;
            return {bytes: meta, pieceCount: 1, total: null, hosts: []};
          }
          env.downloads.push(download);
          request.onStartupScheduled?.();
          const aborted = () => { download.aborted = true; return new DOMException('aborted', 'AbortError'); };
          const waited = env.hold?.(download);
          if (waited) {
            // As the real downloader does: a cancelled download ends at once.
            await Promise.race([waited, new Promise((_resolve, reject) => {
              if (request.signal?.aborted) reject(aborted());
              request.signal?.addEventListener('abort', () => reject(aborted()), {once: true});
            })]);
          } else await sleep(2);
          if (request.signal?.aborted) throw aborted();
          download.done = true;
          tagOf.set(bytes, {rep: resolver.rep, segment: range});
          return {bytes, byteLength: range.length, pieceCount: 1, streamed: false, total: null, hosts: []};
        }
      })
    }
  };
  const context = vm.createContext(sandbox);
  // These tests are about the splice, not the start: the short-visit ramp (15 s ahead for the
  // first 30 s watched) is off, and the start-up budget is lifted below.
  const sourceOf = file => (file === 'native-mse-player.js' ? read(file).replace('const RAMP_WATCH_SECONDS = 30;', 'const RAMP_WATCH_SECONDS = 0;') : read(file));
  for (const file of ['range-core.js', 'native-mse-player.js']) vm.runInContext(sourceOf(file), context, {filename: file});
  sandbox.__BILI_NATIVE_MSE_PLAYER_FACTORY__.startupBudget.lift('test');
  const videos = options.videos || [rendition(80, AVC[80], 1080), rendition(64, AVC[64], 720), rendition(32, AVC[32], 480)];
  const player = sandbox.__BILI_NATIVE_MSE_PLAYER_FACTORY__.createNativePlayer({
    container, identity: {key: 'fixture:p1'},
    playinfo: {data: {quality: 80, dash: {duration: SEGMENT_COUNT * SEGMENT_SECONDS, video: videos, audio: [rendition(30280, 'mp4a.40.2', 0)]}}},
    initialTime: 0, initialResume: true,
    getSettings: () => settings,
    nativeFetch: () => Promise.reject(new Error('no network in this test')),
    onState: state => env.states.push(state),
    onFatal: error => env.fatal.push(String(error?.message || error))
  });
  const debug = () => player.getDebug();
  // The buffer of the session that is playing: the last one that was made.
  const buffer = kind => made.filter(item => item.kind === kind).at(-1);
  // What the video buffer holds at a time: the quality id, 0 for nothing.
  const repAt = (seconds, kind = 'video') => buffer(kind)?.spans.find(span => span.start <= seconds && span.end > seconds)?.rep || 0;
  const moveTo = seconds => { video.time = seconds; video.dispatchEvent(new Event('timeupdate')); };
  return {
    env, video, player, debug, buffer, repAt, moveTo, settings,
    timeline: () => debug().timeline.map(item => (typeof item === 'string' ? item : `${item.what}: ${item.detail}`)),
    // Plays from the start and stands at `seconds`, with the buffer filled well ahead.
    async playTo(seconds) {
      await until(() => debug().playbackActivated && !video.paused, 'the start');
      moveTo(seconds);
      await until(() => repAt(seconds + 20) && repAt(seconds + 20, 'audio'), 'the buffer ahead');
    },
    close() { player.destroy({resumeNative: false}); }
  };
}

// The rendition named by a meta answer's slice (see downloadRange above), or null.
function metaTag(bytes, part) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4 || bytes[0] !== 0xB7) return null;
  return {rep: new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0) & 0xFFFFFF, part};
}

// One that the test settles by hand.
function gate() {
  let open, fail;
  const promise = new Promise((resolve, reject) => { open = resolve; fail = reject; });
  promise.catch(() => {});
  return {promise, open, fail};
}

test('same type: the new quality is spliced in at a keyframe boundary; session, audio and position stay', async () => {
  // Two qualities with one codec string, so the buffer keeps its type.
  const page = stage({videos: [rendition(80, AVC[64], 1080), rendition(64, AVC[64], 720)]});
  try {
    await page.playTo(3);
    const video = page.buffer('video'), audio = page.buffer('audio');
    const before = {src: page.video.src, sessions: page.debug().sessionStarts, audioLog: audio.log.length, plays: page.env.plays};
    await page.player.setQuality(64);
    const started = page.env.downloads.length;

    assert.equal(page.debug().sessionStarts, before.sessions, 'no new session');
    assert.equal(page.video.src, before.src, 'the element keeps its source');
    assert.equal(page.buffer('video'), video, 'the same SourceBuffer');
    assert.equal(page.video.currentTime, 3, 'nobody moved the playhead');
    assert.equal(page.video.paused, false);
    // Playing at 3.0: the next boundary with room to spare is the segment that starts at 4.
    assert.deepEqual([page.repAt(1), page.repAt(3.9), page.repAt(4), page.repAt(5.9)], [80, 80, 64, 64]);
    assert.equal(video.log.some(entry => entry.op === 'changeType'), false, 'same type: no changeType');
    const cut = video.log.findIndex(entry => entry.op === 'remove' && entry.end === Infinity);
    assert.equal(video.log[cut].start, 6, 'the old quality goes from the end of the first new fragment on');
    assert.deepEqual(video.log.slice(cut + 1, cut + 4), [{op: 'abort'}, {op: 'append', rep: 64, part: 'init'}, {op: 'append', rep: 64, part: 2}]);
    // The frames on screen are still the old quality's until the playhead reaches the cut.
    assert.equal(page.debug().qualityId, 80);
    assert.equal(page.debug().qualitySwitching, true);
    page.moveTo(4.2);
    assert.equal(page.debug().qualityId, 64);
    assert.equal(page.debug().qualitySwitching, false);
    // The audio track was not touched, and goes on downloading.
    assert.equal(audio.log.slice(before.audioLog).some(entry => entry.op !== 'append'), false);
    assert.equal(page.env.downloads.some(download => download.kind === 'audio' && download.aborted), false);
    // The window ahead is refilled with the new quality only.
    await until(() => page.repAt(24) === 64, 'the new quality ahead');
    for (let seconds = 4; seconds < 24; seconds += 2) assert.equal(page.repAt(seconds), 64, `at ${seconds}s`);
    assert.equal(page.env.downloads.slice(started).some(download => download.kind === 'video' && download.rep === 80), false, 'the old quality stops downloading');
    assert.equal(page.env.plays, before.plays, 'no play() was needed');
    assert.deepEqual(page.env.fatal, []);

    // Picking the quality that plays changes nothing; 自动 keeps what plays (#69).
    const entries = video.log.length;
    await page.player.setQuality(64);
    await page.player.setAutoQuality(64);
    await page.player.setQuality(0);
    assert.equal(page.debug().sessionStarts, before.sessions);
    assert.equal(page.debug().qualityId, 64);
    assert.equal(video.log.slice(entries).some(entry => entry.op === 'changeType' || entry.end === Infinity), false);
    // An automatic change uses the same splice.
    await page.player.setAutoQuality(80);
    page.moveTo(8.2);
    assert.equal(page.debug().qualityId, 80);
    assert.equal(page.debug().sessionStarts, before.sessions);
  } finally { page.close(); }
});

test('another codec (or only another level of the same one): the buffer changes its type, then takes the new quality', async () => {
  const page = stage({videos: [rendition(80, 'av01.0.08M.08', 1080), rendition(64, AVC[64], 720)]});
  try {
    await page.playTo(3);
    const video = page.buffer('video');
    assert.equal(page.debug().codec, 'av1');
    await page.player.setQuality(64);
    const at = video.log.findIndex(entry => entry.op === 'changeType');
    assert.deepEqual(video.log[at], {op: 'changeType', type: mime(AVC[64])});
    // The type changes before anything of the new quality is written; no abort() is needed
    // then, changeType resets the parser.
    assert.deepEqual(video.log.slice(at + 1).filter(entry => entry.op !== 'remove').slice(0, 2), [{op: 'append', rep: 64, part: 'init'}, {op: 'append', rep: 64, part: 2}]);
    assert.equal(video.log.slice(at).some(entry => entry.op === 'abort'), false);
    assert.equal(page.debug().sessionStarts, 1);
    assert.deepEqual([page.repAt(3.9), page.repAt(4)], [80, 64]);
    page.moveTo(4.5);
    assert.deepEqual([page.debug().qualityId, page.debug().codec, page.debug().videoType], [64, 'avc', mime(AVC[64])]);
    assert.deepEqual(page.env.fatal, []);
  } finally { page.close(); }
});

test('a seek while the new quality is being prepared: the stale fragment is dropped, the splice lands at the new position', async () => {
  const page = stage();
  try {
    await page.playTo(3);
    const held = gate();
    page.env.hold = download => (download.rep === 64 && download.index === 2 ? held.promise : null);
    const switching = page.player.setQuality(64);
    await until(() => page.env.downloads.some(download => download.rep === 64), 'the first fragment of the new quality');
    // The viewer drags far outside the buffer.
    page.video.time = 1000;
    page.video.dispatchEvent(new Event('seeking'));
    await until(() => page.timeline().some(line => line.startsWith('seek outside the buffer')), 'the seek');
    held.open();
    await switching;
    assert.deepEqual(page.env.downloads.filter(download => download.rep === 64 && download.done).map(download => download.index).slice(0, 2), [2, 500],
      'the fragment for the old position came in, and the one for the new position was fetched after it');
    assert.equal(page.buffer('video').log.some(entry => entry.op === 'append' && entry.rep === 64 && entry.part === 2), false, 'the fragment prepared for the old position was not written');
    assert.equal(page.repAt(1000), 64);
    assert.equal(page.debug().sessionStarts, 1);
    assert.equal(page.video.currentTime, 1000);
    // The wait of the seek ends by itself and the video plays on.
    await until(() => page.repAt(1010) === 64 && page.repAt(1010, 'audio'), 'the buffer at the new position');
    page.video.dispatchEvent(new Event('timeupdate'));
    await until(() => !page.video.paused, 'playback after the seek');
    assert.equal(page.debug().qualityId, 64);
    assert.deepEqual(page.env.fatal, []);
  } finally { page.close(); }
});

test('a seek back into the old quality kept for the handoff refills that part with the new quality', async () => {
  const page = stage();
  try {
    await page.playTo(9);
    await page.player.setQuality(64);
    assert.deepEqual([page.repAt(9), page.repAt(10)], [80, 64]);
    page.moveTo(12);
    page.video.time = 4.5;
    page.video.dispatchEvent(new Event('seeking'));
    await until(() => page.repAt(4.5) === 64 && page.repAt(9) === 64, 'the new quality behind the cut');
    assert.equal(page.debug().sessionStarts, 1);
    assert.equal(page.debug().qualitySwitching, false);
    assert.deepEqual(page.env.fatal, []);
  } finally { page.close(); }
});

test('another choice while one is being prepared: the first is dropped, the last one plays; going back cancels', async () => {
  const page = stage();
  try {
    await page.playTo(3);
    const video = page.buffer('video');
    const held = gate();
    page.env.hold = download => (download.rep === 64 ? held.promise : null);
    const first = page.player.setQuality(64);
    await until(() => page.env.downloads.some(download => download.rep === 64), 'the first choice');
    await page.player.setQuality(32);
    await first;
    assert.equal(page.env.downloads.find(download => download.rep === 64).aborted, true, 'the first choice was cancelled');
    assert.equal(video.spans.some(span => span.rep === 64), false, 'and never written');
    assert.deepEqual([page.repAt(3.9), page.repAt(4)], [80, 32]);
    assert.equal(page.debug().sessionStarts, 1);
    page.moveTo(4.5);
    assert.equal(page.debug().qualityId, 32);

    // Back to a quality and away from it again before it is ready: nothing is spliced.
    const entries = video.log.length;
    const again = page.player.setQuality(64);
    await until(() => page.env.downloads.filter(download => download.rep === 64).length === 2, 'the second try');
    await page.player.setQuality(32);
    await again;
    assert.equal(page.debug().qualitySwitching, false);
    assert.equal(video.log.slice(entries).some(entry => entry.end === Infinity), false);
    assert.equal(page.debug().qualityId, 32);
    assert.equal(page.debug().sessionStarts, 1);
    assert.equal(page.timeline().some(line => line.startsWith('quality splice fallback')), false, 'a dropped choice is not a failure');
    assert.deepEqual(page.env.fatal, []);
  } finally { page.close(); }
});

test('another choice while the buffer is being rewritten waits for that write, then splices again', async () => {
  const page = stage();
  try {
    await page.playTo(3);
    const first = page.player.setQuality(64);
    await until(() => page.buffer('video').log.some(entry => entry.end === Infinity), 'the cut of the first splice');
    const second = page.player.setQuality(32);
    await Promise.all([first, second]);
    await until(() => !page.debug().qualitySwitching || page.repAt(6) === 32, 'the second splice');
    assert.equal(page.debug().sessionStarts, 1);
    page.moveTo(8.5);
    await until(() => page.debug().qualityId === 32, 'the last choice');
    assert.equal(page.repAt(30) === 64, false);
    assert.deepEqual(page.env.fatal, []);
  } finally { page.close(); }
});

// Every way the splice can fail ends in the old path: a new session with the chosen quality
// at the same position, playing if the viewer was playing. Nothing reports a fatal error.
async function fallsBack(page, breakIt, restartTimeout = 4000) {
  await page.playTo(7);
  breakIt(page);
  await page.player.setQuality(64);
  await until(() => page.debug().sessionStarts === 2 && page.debug().playbackActivated && !page.video.paused, 'the restarted session', restartTimeout);
  assert.equal(page.timeline().some(line => line.startsWith('quality splice fallback')), true);
  assert.deepEqual([page.debug().qualityId, page.debug().qualitySwitching], [64, false]);
  assert.equal(page.video.currentTime, 7, 'at the position the viewer was at');
  assert.equal(page.repAt(7), 64);
  assert.equal(page.repAt(7, 'audio'), 30280);
  assert.deepEqual(page.env.fatal, []);
}

test('fallback: a buffer that refuses the new type restarts the session with the new quality', async () => {
  const page = stage({videos: [rendition(80, 'av01.0.08M.08', 1080), rendition(64, AVC[64], 720)]});
  try { await fallsBack(page, ({env}) => { env.changeTypeThrows = true; }); } finally { page.close(); }
});

test('fallback: a write that fails in the middle of the splice restarts the session', async () => {
  const page = stage();
  try {
    let failed = false;
    await fallsBack(page, ({env}) => {
      env.appendFails = (buffer, tag) => {
        if (failed || buffer.kind !== 'video' || tag.rep !== 64 || !tag.segment) return false;
        failed = true;
        return true;
      };
    });
  } finally { page.close(); }
});

test('fallback: a splice that breaks the buffer fails the audio writes first; the restart still takes over', async () => {
  const page = stage();
  try {
    // Not page.playTo: the audio track is still filling its window when the quality changes.
    await until(() => page.debug().playbackActivated && !page.video.paused, 'the start');
    page.moveTo(7);
    await until(() => page.repAt(12) && page.repAt(12, 'audio') && !page.repAt(40, 'audio'), 'some buffer ahead');
    const audio = page.buffer('audio');
    let cut = false, audioFailures = 0, videoFailed = false;
    page.env.appendFails = (buffer, tag) => {
      if (buffer === audio && cut && !videoFailed) { audioFailures += 1; return true; }
      if (buffer.kind !== 'video' || tag.rep !== 64 || !tag.segment || cut) return false;
      cut = true;
      // The video write reports its failure late, after the audio writes have failed.
      setTimeout(() => { videoFailed = true; }, 39);
      return 40;
    };
    await page.player.setQuality(64);
    await until(() => page.debug().sessionStarts === 2 && page.debug().playbackActivated && !page.video.paused, 'the restarted session');
    assert.ok(audioFailures > 0, 'an audio write failed while the splice was still under way');
    assert.deepEqual(page.env.fatal, [], 'which is the splice\'s to recover from');
    assert.deepEqual([page.debug().qualityId, page.repAt(7), page.repAt(7, 'audio')], [64, 64, 30280]);
    assert.equal(page.video.currentTime, 7);
  } finally { page.close(); }
});

test('fallback: a first fragment that cannot be downloaded restarts the session', async () => {
  const page = stage();
  try {
    let failed = false;
    await fallsBack(page, ({env}) => {
      env.hold = download => {
        if (failed || download.rep !== 64) return null;
        failed = true;
        return Promise.reject(new Error('HTTP 403'));
      };
    });
  } finally { page.close(); }
});

test('fallback: a first fragment that does not arrive in time restarts the session', async () => {
  const page = stage({shortTimeout: true});
  try {
    let held = false;
    await fallsBack(page, ({env}) => {
      env.hold = download => {
        if (held || download.rep !== 64) return null;
        held = true;
        return new Promise(() => {});
      };
    });
  } finally { page.close(); }
});

test('paused: the splice covers the frame on screen and the video stays paused where it is', async () => {
  const page = stage();
  try {
    await page.playTo(5);
    page.video.pause();
    const plays = page.env.plays;
    await page.player.setQuality(64);
    // No runway while paused: the fragment that holds the playhead is replaced.
    assert.deepEqual([page.repAt(3.9), page.repAt(4), page.repAt(5)], [80, 64, 64]);
    assert.equal(page.video.paused, true);
    assert.equal(page.player.wantsToPlay(), false);
    assert.equal(page.env.plays, plays, 'nothing started it');
    assert.equal(page.video.currentTime, 5);
    assert.equal(page.debug().sessionStarts, 1);
    assert.equal(page.debug().qualityId, 64);
    await until(() => page.repAt(24) === 64, 'the new quality ahead');
    assert.equal(page.video.paused, true);
    assert.deepEqual(page.env.fatal, []);
  } finally { page.close(); }
});

test('平滑切换清晰度 switched off: a change of quality restarts the session as before', async () => {
  const page = stage({settings: {smoothQualitySwitch: false}});
  try {
    await page.playTo(7);
    const video = page.buffer('video');
    await page.player.setQuality(64);
    await until(() => page.debug().sessionStarts === 2 && page.debug().playbackActivated, 'the new session');
    assert.equal(video.log.some(entry => entry.op === 'changeType' || entry.end === Infinity), false, 'the old buffer was left alone');
    assert.equal(page.debug().qualityId, 64);
    assert.equal(page.video.currentTime, 7);
    assert.deepEqual(page.env.fatal, []);
  } finally { page.close(); }
});

test('the setting: on unless switched off, in the page and in storage', () => {
  const sandbox = {URL, URLSearchParams, console};
  vm.runInContext(read('range-core.js'), vm.createContext(sandbox));
  const normalize = sandbox.__BILI_RANGE_CORE__.normalizeSettings;
  assert.equal(normalize({}).smoothQualitySwitch, true);
  assert.equal(normalize({smoothQualitySwitch: false}).smoothQualitySwitch, false);
  assert.equal(normalize({smoothQualitySwitch: 'no'}).smoothQualitySwitch, true);
  assert.match(read('bridge.js'), /const DEFAULTS = \{[^\n]*smoothQualitySwitch: true/);
  assert.match(read('bridge.js'), /smoothQualitySwitch: input\?\.smoothQualitySwitch !== false/);
  assert.match(read('settings-panel.js'), /id="smooth-quality-switch"/);
});

// K6 seeks: an isolated seek starts at once; a burst (a held arrow key) starts its first and
// its last position only, not one every 140 ms while the key is held.
test('seeks: the first starts at once, a burst waits until it is quiet and starts its last position', async () => {
  const page = stage();
  try {
    await page.playTo(3);
    const seeks = () => page.timeline().filter(line => /^seek (outside the buffer|inside buffer)/.test(line));
    const seekTo = seconds => { page.video.time = seconds; page.video.seeking = true; page.video.dispatchEvent(new Event('seeking')); };
    seekTo(300);
    await sleep(5);
    assert.equal(seeks().length, 1, 'an isolated seek starts at once');
    page.video.seeking = false;
    await sleep(200);
    // A held key: one seek every 30 ms for 600 ms.
    const before = seeks().length;
    for (let step = 1; step <= 20; step += 1) {
      seekTo(400 + step * 5);
      await sleep(30);
    }
    await sleep(250);
    const burst = seeks().slice(before);
    assert(burst.length <= 2, `${burst.length} seeks started for one burst: ${burst.join(' | ')}`);
    assert(/500\.0$/.test(burst.at(-1)), `the last position is the one that plays (${burst.at(-1)})`);
  } finally { page.close(); }
});

test('seeks: a buffer refresh during a burst does not download the gap to the new position', async () => {
  const page = stage({settings: {bufferAheadAuto: false, bufferAheadSeconds: 30}});
  try {
    await page.playTo(3);
    const jump = seconds => {
      page.video.time = seconds;
      page.video.dispatchEvent(new Event('seeking'));
    };
    jump(4);
    await until(() => page.timeline().some(line => line.startsWith('seek inside buffer')), 'the buffered seek');
    const before = page.env.downloads.length;
    jump(500);
    page.video.dispatchEvent(new Event('timeupdate'));
    await until(() => page.repAt(500) && page.repAt(500, 'audio'), 'both tracks at the final position');
    const downloads = page.env.downloads.slice(before);
    for (const kind of ['video', 'audio']) {
      assert(downloads.some(d => d.kind === kind && d.index === 250), kind);
      const gap = downloads.filter(d => d.kind === kind && d.index >= 25 && d.index < 250);
      assert.equal(gap.length, 0, kind + ' fetched segments between the two positions');
    }
  } finally { page.close(); }
});

for (const playing of [true, false]) {
  test('seeks: prefetch after a burst ' + (playing ? 'overlaps one segment while playing' : 'waits for the target while paused'), async () => {
    const page = stage({settings: {bufferAheadAuto: false, bufferAheadSeconds: 30}});
    const first = gate();
    try {
      await page.playTo(3);
      if (!playing) page.video.pause();
      page.env.hold = d => d.index === 250 ? first.promise : null;
      page.video.time = 4;
      page.video.dispatchEvent(new Event('seeking'));
      await until(() => page.timeline().some(line => line.startsWith('seek inside buffer')), 'the buffered seek');
      page.video.time = 500;
      page.video.dispatchEvent(new Event('seeking'));
      const at = (kind, index) => page.env.downloads.find(d => d.kind === kind && d.index === index);
      await until(() => at('video', 250) && at('audio', 250), 'the target segments');
      for (const kind of ['video', 'audio']) {
        assert.equal(Boolean(at(kind, 251)), playing, kind + ' follow-up request');
        assert.equal(at(kind, 252), undefined);
        if (playing) await until(() => at(kind, 251).done, 'the following segment');
        assert.equal(page.repAt(502, kind), 0, 'append in order');
      }
      first.open();
      await until(() => page.repAt(502) && page.repAt(502, 'audio') && page.video.stopped === !playing, 'the final position');
      assert.deepEqual(page.env.fatal, []);
    } finally { first.open(); page.close(); }
  });
}
