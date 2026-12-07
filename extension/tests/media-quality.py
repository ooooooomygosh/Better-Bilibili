"""平滑切换清晰度 on Chromium's real MediaSource, with synthetic local media. NOT a Bilibili E2E test.

quality-switch.test.cjs checks the order of the buffer operations against a MediaSource made
for the test; this one checks that a real decoder shows the new quality's frames after them:
same codec, another codec (changeType), a seek while the splice is prepared, a paused video,
the fallback to a new session, and the setting switched off.

The base renditions are tests/fixtures (generate-fixtures.sh). Two more are encoded into a
temporary folder at run time, so ffmpeg with libx264 and libsvtav1 has to be installed; the
script says so and exits 0 without them. No extension install and no outside network.
"""
import base64, json, os, pathlib, shutil, struct, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]


def encode(folder):
    if not shutil.which('ffmpeg'):
        return None
    common = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi']
    tail = ['-t', '24', '-an', '-pix_fmt', 'yuv420p', '-movflags', '+dash+global_sidx', '-y']
    x264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-keyint_min', '48', '-sc_threshold', '0']
    jobs = {
        # The profile and level of tests/fixtures/video.mp4: the same codec string, so the buffer keeps its type.
        'same': common + ['-i', 'testsrc2=size=320x180:rate=24'] + x264 + ['-profile:v', 'baseline', '-level', '3.0', '-b:v', '300k'] + tail,
        # Another profile of the same codec: the codec string differs, so the buffer changes type.
        'main': common + ['-i', 'testsrc2=size=256x144:rate=24'] + x264 + ['-profile:v', 'main', '-b:v', '200k'] + tail,
        'av1': common + ['-i', 'testsrc2=size=640x360:rate=24', '-c:v', 'libsvtav1', '-preset', '12',
                         '-g', '48', '-svtav1-params', 'keyint=48:scd=0', '-b:v', '500k'] + tail,
    }
    for name, command in jobs.items():
        done = subprocess.run(command + [str(folder / f'{name}.mp4')], capture_output=True, text=True)
        if done.returncode:
            print(f'ffmpeg could not encode {name}: {done.stderr.strip()[:200]}')
            return None
    return folder


def representation(file, quality, kind='video'):
    data = file.read_bytes()
    offset = 0; init_end = 0; index = None
    while offset + 8 <= len(data):
        size, box = struct.unpack_from('>I4s', data, offset)
        if box == b'moov': init_end = offset + size - 1
        if box == b'sidx': index = f'{offset}-{offset + size - 1}'; break
        if not size: break
        offset += size
    assert index, file
    width = height = 0
    if kind == 'audio':
        codecs = 'mp4a.40.2'
    else:
        at = data.index(b'tkhd')
        width, height = (value >> 16 for value in struct.unpack_from('>II', data, at + 4 + 76))
        if b'avcC' in data:
            at = data.index(b'avcC'); codecs = 'avc1.' + data[at + 5:at + 8].hex()
        else:
            at = data.index(b'av1C'); first, second = data[at + 5], data[at + 6]
            codecs = f"av01.{first >> 5}.{first & 31:02d}{'H' if second >> 7 else 'M'}.{10 if second & 64 else 8:02d}"
    return {'bytes': base64.b64encode(data).decode(), 'rep': {
        'id': quality, 'baseUrl': f'https://upos-sz-mirrorali.bilivideo.com/synthetic-{quality}.m4s', 'mimeType': f'{kind}/mp4',
        'codecs': codecs, 'width': width, 'height': height, 'bandwidth': 64000 if kind == 'audio' else 600000, 'frameRate': '24',
        'SegmentBase': {'Initialization': f'0-{init_end}', 'indexRange': index}}}


PAGE = r'''fixtures => {
  const data = Object.fromEntries(fixtures.map(item => [item.rep.baseUrl, Uint8Array.from(atob(item.bytes), c => c.charCodeAt(0))]));
  window.fatalErrors = []; window.interruptions = []; window.wire = {delay: 0}; window.typeChanges = 0;
  const changeType = SourceBuffer.prototype.changeType;
  SourceBuffer.prototype.changeType = function (type) { typeChanges += 1; return changeType.call(this, type); };
  const nativeFetch = async (url, init) => {
    if (wire.delay) await new Promise(resolve => setTimeout(resolve, wire.delay));
    if (init.signal?.aborted) throw init.signal.reason;
    const bytes = data[url]; if (!bytes) throw Error('Unexpected synthetic URL ' + url);
    const range = new Headers(init.headers).get('range').match(/^bytes=(\d+)-(\d+)$/);
    const start = Number(range[1]), end = Number(range[2]), body = bytes.slice(start, end + 1);
    return new Response(body, {status: 206, headers: {'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': String(body.length)}});
  };
  window.testSettings = {enabled: true, mode: 'custom', customHosts: ['upos-sz-mirrorali.bilivideo.com'], smartPolicy: true, autoConcurrency: true, strategy: 'economy', memoryBudgetMB: 32};
  const video = document.querySelector('video');
  for (const name of ['loadstart', 'emptied', 'seeking', 'pause', 'waiting', 'error']) video.addEventListener(name, () => interruptions.push(name));
  const playinfo = {data: {quality: 80, dash: {duration: 24, video: fixtures.filter(item => item.rep.mimeType === 'video/mp4').map(item => item.rep), audio: [fixtures.at(-1).rep]}}};
  window.testPlayer = __BILI_NATIVE_MSE_PLAYER_FACTORY__.createNativePlayer({container: document.getElementById('player'), playinfo, getSettings: () => testSettings, nativeFetch,
    initialTime: 0.1, initialResume: true, autoplay: true, onFatal: error => fatalErrors.push(String(error))});
  // What is on screen: the quality the player reports and the size of the decoded frame.
  window.shows = (quality, width) => testPlayer.getDebug().qualityId === quality && video.videoWidth === width && !testPlayer.getDebug().qualitySwitching;
  window.state = () => ({quality: testPlayer.getDebug().qualityId, width: video.videoWidth, time: +video.currentTime.toFixed(2), paused: video.paused, sessions: testPlayer.getDebug().sessionStarts,
    src: video.src, interruptions: interruptions.splice(0), fatal: fatalErrors.slice(), error: video.error?.message || '', notes: testPlayer.getDebug().timeline.slice(-12).map(item => `${item.what}: ${item.detail}`)});
}'''

results = []


def ok(text):
    results.append({'test': text, 'passed': True}); print('PASS', text, flush=True)


with tempfile.TemporaryDirectory(prefix='btr-quality-') as temporary:
    folder = encode(pathlib.Path(temporary))
    if not folder:
        print('SKIP media-quality: ffmpeg with libx264 and libsvtav1 is needed to encode the extra qualities'); sys.exit(0)
    fixtures = [representation(ROOT / 'tests/fixtures/video.mp4', 80), representation(folder / 'same.mp4', 64), representation(folder / 'av1.mp4', 32),
                representation(folder / 'main.mp4', 16), representation(ROOT / 'tests/fixtures/audio.mp4', 30280, 'audio')]
    codecs = [item['rep']['codecs'] for item in fixtures]
    assert codecs[0] == codecs[1] and codecs[2].startswith('av01') and codecs[3].startswith('avc1') and codecs[3] != codecs[0], codecs
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None, headless=True, args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
        page = browser.new_page(); errors = []; page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_content('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="player"><video controls autoplay muted width="480" height="270"></video></div></body></html>')
        if not page.evaluate("codecs => MediaSource.isTypeSupported(`video/mp4; codecs=\"${codecs}\"`)", codecs[2]):
            print('SKIP media-quality: this browser does not decode AV1'); browser.close(); sys.exit(0)
        for name in ['range-core', 'flow-policy', 'cdn-resolver', 'sidx', 'idm-downloader', 'native-mse-player']:
            page.add_script_tag(content=(ROOT / 'src' / f'{name}.js').read_text())
        page.evaluate(PAGE, fixtures)
        shows = lambda quality, width, more='true', timeout=20000: page.wait_for_function(f'shows({quality}, {width}) && ({more})', timeout=timeout)
        try:
            shows(80, 480, 'testPlayer.video.currentTime > 1')
            start = page.evaluate('state()')

            page.evaluate('testPlayer.setQuality(64)'); shows(64, 320)
            now = page.evaluate('state()')
            assert now['sessions'] == 1 and now['src'] == start['src'] and not now['interruptions'] and not now['error'] and now['time'] > start['time'], now
            assert page.evaluate('typeChanges') == 0
            ok('Real MediaSource: a quality of the same type is spliced in while playing; no reload, pause, seek or stall')

            page.evaluate('testPlayer.setQuality(16)'); shows(16, 256)
            now = page.evaluate('state()')
            assert now['sessions'] == 1 and now['src'] == start['src'] and not now['interruptions'] and not now['error'], now
            assert page.evaluate('typeChanges') == 1
            ok('Real MediaSource: another profile of the same codec goes through changeType without an interruption')

            page.evaluate('testPlayer.setQuality(32)'); shows(32, 640)
            now = page.evaluate('state()')
            assert now['sessions'] == 1 and now['src'] == start['src'] and not now['interruptions'] and not now['error'], now
            assert 'av01' in page.evaluate('testPlayer.getDebug().videoType') and page.evaluate('typeChanges') == 2
            ok('Real MediaSource: AVC to AV1 goes through changeType and the AV1 frames are decoded')

            # The first fragment of the new quality is still on its way when the viewer drags.
            page.evaluate('wire.delay = 150; testPlayer.setQuality(80); setTimeout(() => { testPlayer.video.currentTime = 15; }, 60)')
            shows(80, 480, 'testPlayer.video.currentTime > 15.3 && !testPlayer.video.seeking && !testPlayer.video.paused')
            now = page.evaluate('state()'); page.evaluate('wire.delay = 0')
            assert now['sessions'] == 1 and now['src'] == start['src'] and not now['error'] and now['time'] < 19, now
            ok('Real MediaSource: a seek while the new quality is prepared lands at the new position with the new quality, in the same session')

            page.evaluate('testPlayer.video.currentTime = 3'); page.wait_for_function('testPlayer.video.currentTime > 3.5 && !testPlayer.video.seeking', timeout=15000)
            page.evaluate('testPlayer.video.pause()'); page.wait_for_function('testPlayer.video.paused')
            before = page.evaluate('state()')
            page.evaluate('testPlayer.setQuality(64)'); page.wait_for_function('testPlayer.getDebug().qualityId === 64 && !testPlayer.getDebug().qualitySwitching', timeout=15000)
            now = page.evaluate('state()')
            assert now['paused'] and abs(now['time'] - before['time']) < 0.05 and now['sessions'] == 1 and not now['error'], (before, now)
            page.evaluate('testPlayer.video.play()'); shows(64, 320, f"testPlayer.video.currentTime > {before['time'] + 1}")
            ok('Real MediaSource: a paused video stays paused at its position through the splice, and plays the new quality afterwards')

            # A buffer that refuses the new type: the old path, a new session, takes over.
            page.evaluate("() => { SourceBuffer.prototype.changeType = function () { throw new DOMException('refused for the test', 'NotSupportedError'); }; }")
            before = page.evaluate('state()')
            page.evaluate('testPlayer.setQuality(32)'); shows(32, 640, f"testPlayer.video.currentTime > {before['time'] + 1} && !testPlayer.video.paused")
            now = page.evaluate('state()')
            assert now['sessions'] == 2 and not now['fatal'] and not now['error'] and any(note.startswith('quality splice fallback') for note in page.evaluate('testPlayer.getDebug().timeline.map(item => item.what)')), now
            ok('Real MediaSource: a splice the buffer refuses falls back to a new session at the same position, still playing')

            page.evaluate('testSettings.smoothQualitySwitch = false; testPlayer.video.currentTime = 2'); page.wait_for_function('testPlayer.video.currentTime > 2.5 && !testPlayer.video.seeking', timeout=15000)
            before = page.evaluate('state()')
            page.evaluate('testPlayer.setQuality(80)'); shows(80, 480, f"testPlayer.video.currentTime > {before['time'] + 1}")
            assert page.evaluate('state()')['sessions'] == 3
            ok('Real MediaSource: with 平滑切换清晰度 off a change of quality restarts the session as before')

            assert not errors, errors
            assert not page.evaluate('fatalErrors'), page.evaluate('fatalErrors')
            ok('Real media test: no uncaught errors or reported fatal playback errors')
            page.evaluate('testPlayer.destroy({resumeNative: false})')
            print('TOTAL', len(results))
        except Exception:
            print(json.dumps(page.evaluate('state()'), ensure_ascii=False, indent=2)); print(errors); raise
        finally:
            browser.close()
