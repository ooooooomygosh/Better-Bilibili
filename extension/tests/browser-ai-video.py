"""Video workspace, quick settings, keyboard access and DeepSeek audio in Chromium."""
import base64
import json
import os
import subprocess
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
VIDEO = 'https://www.bilibili.com/video/BV1SVkHzwEPF/'
AUDIO = 'https://upos-test.bilivideo.com/fixture.m4a'
DATA = (ROOT / 'tests/fixtures/audio.mp4').read_bytes()
MEDIA = 'https://www.bilibili.com/fixture.mp4'
CAPTIONS = 'https://www.bilibili.com/fixture-captions.json'
TITLE = '从河流到街巷，地图如何记录一座城市'
CORS = {'access-control-allow-origin': 'https://www.bilibili.com', 'access-control-allow-credentials': 'true'}
PAGE = '''<!doctype html><html lang="zh-CN" data-theme="dark"><meta charset="utf-8"><style>
:root{--bg1:#fff;--bg2:#f6f7f8;--text1:#18191c;--text2:#61666d;--line:#e3e5e7;--accent:#007da6}
:root[data-theme=dark]{--bg1:#18191c;--bg2:#222327;--text1:#e3e5e7;--text2:#a7aab0;--line:#35373a;--accent:#61caee}
*{box-sizing:border-box}body{margin:0;background:var(--bg1);color:var(--text1);font:14px/1.5 system-ui,sans-serif}
nav.native-nav{display:flex;align-items:center;justify-content:space-between;gap:18px;height:58px;padding:0 5%;border-bottom:1px solid var(--line)}
nav.native-nav strong{font-size:19px;white-space:nowrap}nav.native-nav input{width:min(32%,350px);background:var(--bg2);color:inherit;border:0;border-radius:8px;padding:8px 12px}
nav.native-nav small,.muted{color:var(--text2)}nav.native-nav small{white-space:nowrap}
.video-container-v1{width:min(1320px,94%);margin:auto;display:grid;grid-template-columns:minmax(0,1fr) 354px;gap:24px;align-items:start;padding-top:24px}
.left-container,.right-container{min-width:0}.right-container{padding-top:3px}
h1{font-size:21px;margin:0 0 7px;font-weight:650}p{margin:0 0 8px}.video-info-container{padding-bottom:14px}
.bpx-player-container{width:100%;aspect-ratio:16/9;position:relative;overflow:hidden;background:#0d1920}
.bpx-player-container:is([data-screen=web],:fullscreen){position:fixed;inset:0;z-index:10;width:100%;height:100%;aspect-ratio:auto}
.bpx-player-container[data-screen=wide]{width:min(1320px,94vw);z-index:1}
.bpx-player-container video{width:100%;height:100%;display:block}
.native-slate{pointer-events:none;position:absolute;inset:0;overflow:hidden;display:grid;align-content:center;padding:10%;color:#e8ddc3;
 background:linear-gradient(90deg,#091518f3 0%,#102327ce 45%,transparent 100%),repeating-radial-gradient(ellipse at 78% 54%,#2d5558 0 1px,#153638 2px 12px,#223e3d 13px 16px)}
.native-slate p{font:500 12px/1.3 system-ui,sans-serif;letter-spacing:.16em;margin:0 0 14px}
.native-slate strong{font:600 clamp(22px,3.9vw,64px)/.94 Georgia,serif;letter-spacing:-.045em}
.native-slate span{margin-top:18px;font-weight:500}.native-player-controls{position:absolute;bottom:0;left:0;right:0;display:flex;align-items:center;justify-content:space-between;gap:4px;padding:9px 13px;color:#fff;background:#0b131be8}
.native-player-controls>div,.video-toolbar-container,.native-actions,.video-toolbar-right{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
button.native{font:inherit;cursor:pointer;background:transparent;color:inherit;border:0;min-height:32px;border-radius:6px;padding:3px 8px}
button.native:hover{background:var(--bg2)}button.native:focus-visible{outline:2px solid var(--accent)}
.native-player-controls button.native:hover{background:#ffffff24}.native-player-controls small{font-size:12px}
.video-toolbar-container{padding:12px 0;justify-content:space-between;border-bottom:1px solid var(--line)}
#v_desc{padding:14px 0}#commentapp{min-height:132px;border-top:1px solid var(--line);padding:14px 0}
.up-panel-container{display:flex;gap:11px;align-items:center;padding:12px 0 16px}
.native-avatar{width:40px;height:40px;border-radius:50%;background:#335b56;color:#f4e6c6;display:grid;place-items:center;flex:none;font-size:18px}
.native-creator{flex:1}.native-creator strong{display:block}.native-follow{color:var(--accent)!important;background:var(--bg2)!important}
.video-pod{border:1px solid var(--line);border-radius:8px;padding:10px 11px;margin-bottom:14px}.video-pod strong{display:block;padding:1px 5px 6px}
.video-pod button{display:flex;justify-content:space-between;gap:5px;width:100%;text-align:left}
.video-pod [aria-current=true]{color:var(--accent);background:var(--bg2)}
.recommend-list-container{margin:10px 0 0}.recommend-list-container h2{font-size:14px;font-weight:650;margin:0 0 8px}
.recommend-list-container article{display:flex;gap:10px;margin:0 0 12px}.recommend-list-container article p{margin:0 0 4px}
.fake-thumb{width:108px;aspect-ratio:16/9;border-radius:5px;flex:none;background:linear-gradient(135deg,#233035 8%,#668581 64%,#d9be8d 65%,#896742 78%)}
.recommend-list-container article:nth-of-type(2) .fake-thumb{background:linear-gradient(150deg,#454c67 15%,#967e72 55%,#be9e7c 73%,#4b3d33 74%)}
.recommend-list-container article:nth-of-type(3) .fake-thumb{background:linear-gradient(135deg,#34414a 40%,#869b90 41%,#d2bb94 70%,#92644e 73%)}
@media(max-width:800px){.video-container-v1{display:block}.right-container{margin-top:18px}.native-player-controls small{display:none}}
@media(max-width:450px){nav.native-nav small{display:none}nav.native-nav input{width:58%}button.native{font-size:12px;padding-inline:5px}.native-slate p{font-size:9px;margin-bottom:7px}.native-slate span{display:none}}
</style><body>
<nav class="native-nav"><strong>Bilibili</strong><input aria-label="搜索" placeholder="搜索视频"><small>动态　收藏　历史</small></nav>
<main class="video-container-v1"><div class="left-container">
<div class="video-info-container"><h1 class="video-title">从河流到街巷，地图如何记录一座城市</h1><div class="muted">9.6 万次播放 · 316 条弹幕 · 12-07</div></div>
<div id="bilibili-player"><div class="bpx-player-container" data-screen="normal">
<video preload="metadata" muted src="/fixture.mp4"></video>
<div class="native-slate" aria-hidden="true"><p>城市的剖面 · 01</p><strong>THE CITY,<br>IN LAYERS</strong><span>河流、街巷与地图</span></div>
<div class="native-player-controls"><div><button type="button" class="native" id="play">▶</button><small>00:00 / 24:00</small></div>
<div><button type="button" class="native" id="wide">宽屏</button><button type="button" class="native" id="web">网页全屏</button><button type="button" class="native" id="full">全屏</button></div></div>
</div></div>
<div id="arc_toolbar_report" class="video-toolbar-container"><div class="native-actions">
<button type="button" class="native" id="native-like" aria-pressed="false">点赞</button>
<button type="button" class="native">投币</button><button type="button" class="native">收藏</button><button type="button" class="native">分享</button>
</div><div class="video-toolbar-right"><button type="button" class="native">记笔记</button></div></div>
<div id="v_desc">沿着一张旧地图，看看城市如何以水道、街区和交通留下它的生长痕迹。</div>
<div id="commentapp"><strong>评论 128</strong><p class="muted">看老地图时最喜欢找现在还留着的路名。</p></div></div>
<aside class="right-container"><div class="right-container-inner">
<div id="native-creator" class="up-panel-container up-info-container"><div class="native-avatar">城</div><div class="native-creator"><strong>城市图录</strong><span class="muted">从空间读懂日常。</span></div><button type="button" class="native native-follow">+ 关注</button></div>
<div class="video-pod-above-modules"><section id="multi_page" class="video-pod"><strong>视频选集</strong><button type="button" class="native" aria-current="true"><span>P1 河流改变边界</span><span>24:00</span></button>
<button type="button" class="native"><span>P2 街道留下记忆</span><span>16:45</span></button></section></div>
<div class="rcmd-tab"><section id="reco_list" class="recommend-list-container"><h2>相关推荐</h2>
<article><div class="fake-thumb"></div><div><p>老照片里的街区变迁</p><small class="muted">城市图录 · 2.4 万次播放</small></div></article>
<article><div class="fake-thumb"></div><div><p>为什么路网会这样生长</p><small class="muted">看见空间 · 7.3 万次播放</small></div></article>
<article><div class="fake-thumb"></div><div><p>一张地图背后的时间尺度</p><small class="muted">坐标笔记 · 1.2 万次播放</small></div></article>
</section></div></div></aside></main>
<script>
const player = document.querySelector('.bpx-player-container');
document.querySelector('#native-like').addEventListener('click', e => {
  e.currentTarget.setAttribute('aria-pressed', String(e.currentTarget.getAttribute('aria-pressed') !== 'true'));
});
for (const mode of ['wide', 'web']) document.querySelector('#' + mode).addEventListener('click', () => {
  player.dataset.screen = player.dataset.screen === mode ? 'normal' : mode;
});
document.querySelector('#full').addEventListener('click', () => player.requestFullscreen());
document.querySelector('#play').addEventListener('click', () => player.querySelector('video').play());
</script></body></html>'''
NATIVE = ['body', '.video-info-container', 'h1.video-title', '#bilibili-player', '.bpx-player-container', 'video',
          '#arc_toolbar_report', '#native-like', '#v_desc', '#commentapp', '#native-creator',
          '.video-pod-above-modules', '#multi_page', '.rcmd-tab', '#reco_list']
MEASURE = """sels => sels.map(s => {
    const el = document.querySelector(s), cs = getComputedStyle(el);
    const values = ['backgroundColor', 'color', 'borderRadius', 'borderWidth', 'boxShadow',
      'fontSize', 'lineHeight', 'padding', 'margin', 'display'].map(k => cs[k]);
    return [s, ...values];
})"""
GEOMETRY = """() => ['.video-info-container', '#bilibili-player', '#arc_toolbar_report'].map(s => {
    const {x, y, width, height} = document.querySelector(s).getBoundingClientRect();
    return [x + window.scrollX, y + window.scrollY, width, height];
})"""
WORKSPACE = '#btr-video-workspace'


def save_screenshot(page, filename, **options):
    dest = os.environ.get('BTR_AI_PREVIEW')
    if dest:
        path = Path(dest)
        path.mkdir(parents=True, exist_ok=True)
        page.mouse.move(0, 0)
        page.screenshot(path=path / filename, animations='disabled', **options)


def native_unchanged(page, styles, rects):
    assert page.evaluate(MEASURE, NATIVE) == styles, 'native Bilibili styles changed'
    assert page.evaluate(GEOMETRY) == rects, 'native player/header/toolbar moved or resized'
    assert page.evaluate("""sels => sels.every((s, index) => {
        const [original, parent] = nativeNodes[index];
        return document.querySelector(s) === original && original.parentElement === parent;
    })""", NATIVE), 'extension moved or replaced a native component'


def nonoverlapping(first, second):
    return (first['x'] + first['width'] <= second['x'] + 1 or second['x'] + second['width'] <= first['x'] + 1
            or first['y'] + first['height'] <= second['y'] + 1 or second['y'] + second['height'] <= first['y'] + 1)


def reproduce_old_conflicts(page, styles):
    page.get_by_role('button', name='启用工作台').click()
    page.wait_for_function("document.documentElement.hasAttribute('data-btr-watch')")
    changed = [s[0] for s, t in zip(styles, page.evaluate(MEASURE, NATIVE)) if s != t]
    assert {'body', 'h1.video-title', '#arc_toolbar_report', '#commentapp'} <= set(changed), changed
    assert page.evaluate("""() => {
        const deck = document.querySelector('#btr-video-workspace'), author = document.querySelector('#native-creator');
        return !!(deck.compareDocumentPosition(author) & Node.DOCUMENT_POSITION_FOLLOWING);
    }"""), 'the old deck should precede the native uploader'
    page.locator(WORKSPACE).get_by_role('button', name='速览', exact=True).click()
    assistant = page.locator('#btr-ai').get_by_role('complementary', name='AI 助手')
    expect(assistant).to_be_visible()
    assert not nonoverlapping(assistant.bounding_box(), page.locator('#native-creator').bounding_box())
    save_screenshot(page, '2.10.1-override-and-overlap.png')
    print(f'REPRODUCED v2.10.1 overrides {", ".join(changed)} and covers the native uploader', flush=True)


def check_map_download(page, panel):
    # Hold the encoder's reply so a slow PNG cannot hide a retained drawing surface.
    page.evaluate("""() => {
        const proto = HTMLCanvasElement.prototype, encode = proto.toBlob;
        proto.toBlob = function (done, type) {
            proto.toBlob = encode;
            const pixels = this.getContext('2d').getImageData(0, 0, this.width, this.height);
            window.mapExport = {canvas: this, pixels};
            encode.call(this, blob => { mapExport.finish = () => done(blob); }, type);
        };
    }""")
    panel.get_by_role('button', name='导出', exact=True).click()
    panel.get_by_role('button', name='思维导图图片').click()
    page.wait_for_function('Boolean(window.mapExport?.finish)')
    page.evaluate('() => new Promise(requestAnimationFrame)')
    assert page.evaluate('mapExport.canvas.width === 0'), 'the PNG encoder already owns a snapshot'
    with page.expect_download() as exported:
        page.evaluate('mapExport.finish()')
    download = exported.value
    assert download.suggested_filename == f'{TITLE} 思维导图.png'
    png = base64.b64encode(download.path().read_bytes()).decode()
    assert page.evaluate("""async png => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const {pixels, canvas} = mapExport;
        delete window.mapExport;
        if (image.width !== pixels.width || image.height !== pixels.height) return false;
        canvas.width = image.width;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        const out = ctx.getImageData(0, 0, image.width, image.height);
        return pixels.data.every((byte, i) => byte === out.data[i]);
    }""", png), 'downloaded PNG must preserve the rendered map'
    print('PASS mind map PNG releases the canvas and preserves every rendered pixel', flush=True)


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=p.chromium.executable_path)
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce', color_scheme='dark')
        ctx.set_default_timeout(7000)
        ctx.route('**/*', lambda route: route.abort())
        ctx.route(VIDEO, lambda route: route.fulfill(content_type='text/html', body=PAGE))
        ctx.route(MEDIA, lambda route: route.fulfill(content_type='video/mp4', path=ROOT / 'tests/fixtures/video.mp4'))
        ctx.route(CAPTIONS, lambda route: route.fulfill(json={'body': [
            {'from': 2, 'to': 4, 'content': '河流划出了边界'},
            {'from': 6, 'to': 12, 'content': '桥把两边连在一起'},
            {'from': 72, 'to': 79, 'content': '这句发生在更远的地方'},
        ]}))
        requests = []
        has_captions = False

        def api(route):
            path = route.request.url.split('?')[0]
            if path.endswith('/view') and 'web-interface' in path:
                data = {'bvid': 'BV1SVkHzwEPF', 'aid': 1, 'cid': 3, 'title': TITLE, 'duration': 90 if has_captions else 24,
                        'desc': '沿着一张旧地图，看看城市的生长痕迹。', 'owner': {'name': '城市图录'}}
            elif path.endswith('/player/v2'):
                data = {'view_points': [{'from': 0, 'content': '从老地图开始'}, {'from': 3, 'content': '边界与桥梁'}]}
                if has_captions:
                    data['subtitle'] = {'subtitles': [{'id': 1, 'lan': 'zh-CN', 'lan_doc': '简体中文', 'subtitle_url': CAPTIONS}]}
            elif path.endswith('/nav'):
                data = {'wbi_img': {'img_url': 'https://i0.hdslb.com/7cd084941338484aae1ad9425b84077c.png',
                                    'sub_url': 'https://i0.hdslb.com/4932caff0ff746eab6f01bf08b70ac45.png'}}
            elif path.endswith('/dm/list.so'):
                # Danmaku bunch up around 0:40 and 1:10; the strip and its peaks come from these alone.
                times = [i * 0.9 for i in range(100)] + [40 + i % 5 for i in range(60)] + [70 + i % 4 for i in range(40)]
                body = '<i>' + ''.join(f'<d p="{t:.1f},1,25,16777215,0,0,u{i},0">弹幕</d>' for i, t in enumerate(times)) + '</i>'
                route.fulfill(headers=CORS, content_type='text/xml', body=body)
                return
            elif path.endswith('/playurl'):
                data = {'dash': {'audio': [{'bandwidth': 64000, 'baseUrl': AUDIO,
                                            'SegmentBase': {'Initialization': '0-731', 'indexRange': '732-915'}}]}}
            else:
                data = {}
            route.fulfill(headers=CORS, content_type='application/json', body=json.dumps({'code': 0, 'data': data}))

        def range_audio(route):
            left, right = map(int, route.request.headers['range'].removeprefix('bytes=').split('-'))
            requests.append((left, right))
            route.fulfill(status=206, headers={**CORS, 'access-control-expose-headers': 'Content-Range',
                                               'content-range': f'bytes {left}-{right}/{len(DATA)}'},
                          content_type='audio/mp4', body=DATA[left:right + 1])

        ctx.route('https://api.bilibili.com/**', api)
        ctx.route(AUDIO, range_audio)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(VIDEO)
        page.evaluate("sels => window.nativeNodes = sels.map(s => { const n = document.querySelector(s); return [n, n.parentElement]; })", NATIVE)
        styles, rects = page.evaluate(MEASURE, NATIVE), page.evaluate(GEOMETRY)
        for name in ['tests/browser-shim.js', 'src/ui-kit.js', 'src/ai-core.js', 'src/feed-core.js', 'src/sidx.js']:
            page.add_script_tag(path=ROOT / name)
        page.evaluate("""async () => {
          await chromeMock.storage.sync.set({aiEnabled: true, aiAsrAuto: false, aiWeb: true, quickFab: true});
          window.audioParts = []; window.modelJobs = []; window.mockBrief = '';
          chromeMock.runtime.getManifest = () => ({version: 'fixture'});
          chromeMock.runtime.sendMessage = async m => {
            if (m.type === 'flow-shortcut') return {shortcut: 'Alt+T'};
            if (m.type === 'ai-status') return {ok: true, enabled: true, configured: true, granted: true,
              provider: 'deepseek', providerName: 'DeepSeek', model: 'deepseek-flash', web: 'model', webSupported: true};
            if (m.type === 'ai-asr-status') return {ok: true, configured: true, granted: true,
              providerName: 'DeepSeek', model: 'DeepSeek', format: 'deepseek', chunk: 7};
            return {ok: m.type === 'ai-asr-put'};
          };
          chromeMock.runtime.connect = () => {
            let reply;
            return {onMessage: {addListener(fn) { reply = fn; }}, onDisconnect: {addListener() {}}, disconnect() {},
              postMessage(m) { queueMicrotask(() => {
                if (m.type === 'request' && m.request.type === 'ai-asr-chunk') {
                  const {b64, mime, offset, duration} = m.request;
                  audioParts.push({magic: atob(b64.slice(0, 8)).slice(0, 4), mime, offset, duration});
                  reply({type: 'done', id: m.id, result: {ok: true, lines: [[offset, offset + 1, '试验字幕']]}});
                } else if (m.type === 'run') {
                  modelJobs.push(m);
                  const map = '# 城市的剖面\\n' + ['河流与边界', '街道与地块', '车站与工厂', '图例与比例尺', '地图里的空白'].map((title, i) =>
                    '## ' + title + '\\n- 追踪地形变化 [0:0' + (i + 5) + ']\\n  - 比较不同年份的图层\\n   - 标记政策与交通的转折点').join('\\n');
                  const brief = '结论：挑着看\\n一句话：沿着一张旧地图，看一座城市如何生长。\\n' +
                    '信息密度：中，干货集中在前半段\\n标题：属实，河流、街巷与地图三条线都讲到了\\n适合：喜欢城市史和老地图的人\\n要点：\\n' +
                    '- [0:02] 河流先划出城市的自然边界，桥梁再把两岸连成生活圈。\\n' +
                    '- [0:12] 旧街巷和铁路留下了不同时代的交通选择。\\n' +
                    '- [0:20] 两张不同时期的地图放在一起，才能看见填江、改路与迁建。\\n' +
                    '只看这几段：\\n- [0:03–0:09] 河流如何塑造边界\\n- [0:22] 地图里留下了什么';
                  const quiz = 'Q：城市最早的边界是由什么划出来的？\\nA：河流，桥梁再把两岸连起来 [0:02]\\n提示：和水有关\\n\\n' +
                    'Q：为什么要把两张不同年代的地图叠在一起看？\\nA：对照之后才看得出填江、改路和迁建 [0:20]\\n提示：变化要靠对比';
                  const text = m.kind === 'mindmap' ? map : m.kind === 'quiz' ? quiz : m.kind === 'ask' ? '说话人说明了边界的来源 [0:02]。' : brief;
                  const result = {type: 'done', id: m.id, model: 'deepseek-flash', basis: m.lines?.length ? 'subtitle' : 'meta', text};
                  if (m.kind === 'brief') Object.assign(result, {webStatus: 'cited', sources: [{url: 'https://news.example/article', title: '测试网页来源'}]});
                  if (m.kind === 'brief' && mockBrief === 'error') reply({type: 'error', id: m.id, code: 'web', message: '网页核查暂时不可用。'});
                  else if (m.kind === 'brief' && mockBrief === 'defer') window.finishBrief = () => reply(result);
                  else reply(result);
                }
              }); },
            };
          };
        }""")
        baseline = os.environ.get('BTR_AI_BASELINE') == '1'
        if not baseline:
            for name in ['home-core', 'focus-core', 'filter-core', 'clean-core', 'sb-core', 'sb-sources', 'scene-core']:
                page.add_script_tag(path=ROOT / f'src/{name}.js')
            # The quick panel's tabs live in quick-panel-body.js, loaded through need() on real pages; the fixture has
            # no need(), so the body is injected next to the shell.
            page.evaluate("code => new Function('chrome', code)(chromeMock)", (ROOT / 'src/quick-panel-body.js').read_text())
            page.evaluate("code => new Function('chrome', code)(chromeMock)", (ROOT / 'src/quick-panel.js').read_text())
        for name in ['ai-client', 'watch-layout', 'ai-panel']:
            source = (subprocess.check_output(['git', 'show', f'v2.10.1:extension/src/{name}.js'], cwd=ROOT.parent, text=True)
                      if baseline else (ROOT / f'src/{name}.js').read_text())
            page.evaluate("code => new Function('chrome', code)(chromeMock)", source)
        if baseline:
            reproduce_old_conflicts(page, styles)
            return

        workspace = page.locator(WORKSPACE)
        toggle = workspace.get_by_role('button', name='观看工作台', exact=True)
        ai_entry = workspace.get_by_role('button', name='AI 助手', exact=True)
        quick = page.locator('#btr-quick')
        launcher = quick.get_by_role('button', name='哔哩节流阀快捷面板')
        quick_dialog = quick.get_by_role('dialog', name='哔哩节流阀快捷面板')
        tip = quick.get_by_text('常用开关都在这里', exact=True)
        expect(toggle).to_have_attribute('aria-expanded', 'false')
        expect(launcher).to_have_count(0)
        expect(tip).to_have_count(0)
        native_unchanged(page, styles, rects)
        assert page.evaluate("""() => {
            const picker = document.querySelector('.video-pod-above-modules'),
                  deck = document.querySelector('#btr-video-workspace'), recommendations = document.querySelector('#reco_list');
            return (picker.compareDocumentPosition(deck) & Node.DOCUMENT_POSITION_FOLLOWING) &&
                   (deck.compareDocumentPosition(recommendations) & Node.DOCUMENT_POSITION_FOLLOWING);
        }"""), 'desktop workspace should come after native queue and before recommendations'
        page.locator('#reco_list').evaluate('el => el.hidden = true')
        expect(workspace).to_be_visible()
        page.locator('#reco_list').evaluate('el => el.hidden = false')
        expect(ai_entry).to_have_count(1)
        ai_entry.press('Enter')
        panel = workspace.locator('#btr-ai')
        expect(panel.get_by_role('complementary', name='AI 助手')).to_be_visible()
        expect(toggle).to_have_attribute('aria-expanded', 'true')
        expect(workspace.get_by_role('button', name='播放与跳过')).to_be_hidden()
        panel.get_by_role('button', name='收起', exact=True).press('Enter')
        expect(ai_entry).to_be_focused()
        expect(toggle).to_have_attribute('aria-expanded', 'false')
        assert not page.evaluate('fixtureStorage.all.sync.videoWorkspace')
        page.keyboard.press('Alt+T')
        expect(quick_dialog).to_be_focused()
        page.keyboard.press('Alt+T')
        expect(quick_dialog).to_be_hidden()
        expect(ai_entry).to_be_focused()
        toggle.press('Enter')
        expect(toggle).to_have_attribute('aria-expanded', 'true')
        assert page.evaluate("fixtureStorage.all.sync.videoWorkspace === true")
        native_unchanged(page, styles, rects)
        like = page.get_by_role('button', name='点赞', exact=True)
        like.click()
        expect(like).to_have_attribute('aria-pressed', 'true')
        workspace.get_by_role('button', name='播放与跳过').click()
        expect(quick_dialog.get_by_role('tab', name='播放', exact=True)).to_have_attribute('aria-selected', 'true')
        quick_dialog.get_by_role('button', name='关闭').click()
        expect(quick_dialog).to_be_hidden()
        expect(launcher).to_have_count(0)
        expect(tip).to_have_count(0)
        save_screenshot(page, 'Workstation-Tools.png')
        expect(ai_entry).to_have_count(1)
        ai_entry.click()
        panel = workspace.locator('#btr-ai')
        assert panel.get_by_role('link', name='测试网页来源').get_attribute('href') == 'https://news.example/article'
        assistant = panel.get_by_role('complementary', name='AI 助手')
        assert nonoverlapping(assistant.bounding_box(), page.locator('#bilibili-player').bounding_box())
        assert nonoverlapping(assistant.bounding_box(), page.locator('#native-creator').bounding_box())
        native_unchanged(page, styles, rects)
        print('PASS desktop order, native layout and clicks, persistence, and single inline AI surface', flush=True)
        page.evaluate('window.scrollTo(0, 0)')
        save_screenshot(page, 'Workstation-Dark.png')
        save_screenshot(page, 'Workstation-Docs.jpg', type='jpeg', quality=87)
        dark_color = assistant.evaluate('el => getComputedStyle(el).color')
        page.evaluate("document.documentElement.dataset.theme = 'light'")
        page.emulate_media(color_scheme='light')
        page.wait_for_function("""dark => {
            const host = document.querySelector('#btr-video-workspace').shadowRoot.querySelector('#btr-ai');
            return getComputedStyle(host.shadowRoot.querySelector('.panel')).color !== dark;
        }""", arg=dark_color)
        save_screenshot(page, 'Workstation-Light.png')

        # An expanded panel is user-initiated. It rejoins its rail afterward.
        panel.get_by_role('button', name='展开阅读').click()
        panel = page.locator('#btr-ai')
        expect(panel.get_by_role('dialog', name='AI 阅读窗口')).to_be_visible()
        grip = panel.get_by_role('button', name='拖动或按方向键调整窗口大小，双击恢复')
        assistant = panel.get_by_role('complementary', name='AI 助手')
        old_width = assistant.bounding_box()['width']
        grip.press('ArrowRight')
        assert assistant.bounding_box()['width'] - old_width >= 20
        assert page.evaluate('fixtureStorage.all.local.aiPanelSize.width') - old_width >= 20
        grip.press('Home')
        assert abs(assistant.bounding_box()['width'] - old_width) < 3
        panel.get_by_role('button', name='返回工作台').click()
        panel = workspace.locator('#btr-ai')
        expect(panel).to_be_visible()

        params = panel.get_by_role('button', name='参数', exact=True)
        params.press('Enter')
        web_checkbox = panel.get_by_role('checkbox', name='速览和追问可联网')
        web_checkbox.press('Space')
        expect(web_checkbox).not_to_be_checked()
        expect(web_checkbox).to_be_focused()
        web_checkbox.press('Space')
        expect(web_checkbox).to_be_checked()
        expect(web_checkbox).to_be_focused()
        params.press('Enter')
        export = panel.get_by_role('button', name='导出', exact=True)
        export.press('Enter')
        first_option = panel.get_by_role('button', name='网页笔记')
        expect(first_option).to_be_focused()
        first_option.press('Escape')
        expect(export).to_have_attribute('aria-expanded', 'false')
        expect(export).to_be_focused()
        expect(panel.locator('.body button[data-t]')).to_have_count(0)
        assert page.evaluate('!modelJobs.some(job => job.kind === "outline")')
        panel.get_by_role('tab', name='大纲').click()
        expect(panel.get_by_role('heading', name='UP 主章节')).to_be_visible()
        panel.get_by_role('button', name='边界与桥梁').click()
        page.wait_for_function("document.querySelector('video').currentTime >= 2.9")
        assert page.evaluate('!modelJobs.some(job => job.kind === "outline")')

        panel.get_by_role('tab', name='导图').click()
        map_preview = panel.locator('.map')
        fold = '收起 河流与边界'
        unfold = '展开 河流与边界'
        map_preview.get_by_role('button', name=fold, exact=True).press('Enter')
        expect(map_preview.get_by_role('button', name=unfold, exact=True)).to_be_focused()
        expect(map_preview.locator('svg [data-t="5"]')).to_have_count(0)
        page.keyboard.press('Space')
        expect(map_preview.get_by_role('button', name=fold, exact=True)).to_be_focused()
        expect(map_preview.locator('svg [data-t="5"]')).to_have_count(1)
        check_map_download(page, panel)
        panel.get_by_role('button', name='放大查看').click()
        zoom = panel.get_by_role('dialog', name='思维导图大视图')
        assert zoom.is_visible() and zoom.bounding_box()['width'] == 1440
        assert zoom.locator('.canvas svg').count() == 1
        zoom.get_by_role('button', name=fold, exact=True).press('Space')
        expect(zoom.get_by_role('button', name=unfold, exact=True)).to_be_focused()
        expect(zoom.locator('svg [data-t="5"]')).to_have_count(0)
        page.keyboard.press('Enter')
        expect(zoom.get_by_role('button', name=fold, exact=True)).to_be_focused()
        expect(zoom.locator('svg [data-t="5"]')).to_have_count(1)
        scale = zoom.locator('output').text_content()
        zoom.get_by_role('button', name='放大导图').click()
        assert zoom.locator('output').text_content() != scale
        zoom.get_by_role('button', name='适应窗口').click()
        assert zoom.locator('output').text_content() == scale
        save_screenshot(page, 'Workstation-Mindmap.png')
        zoom.locator('svg [data-t="5"]').first.click()
        assert not zoom.count()
        page.wait_for_function("document.querySelector('video').currentTime >= 4.9")

        panel.get_by_role('tab', name='字幕').click()
        before_asr = page.evaluate('modelJobs.length')
        panel.get_by_role('button', name='用 DeepSeek 听写音轨').click()
        panel.get_by_role('button', name='复制字幕').wait_for(timeout=15000)
        parts = page.evaluate('audioParts')
        assert len(parts) >= 2 and all(a['magic'] == 'RIFF' and a['mime'] == 'audio/wav' and a['duration'] <= 7 for a in parts)
        assert requests[0] == (0, 915) and len(requests) == len(parts) + 1
        assert page.evaluate('modelJobs.length') == before_asr, 'listening to audio must not buy new summaries or mind maps'
        print('PASS reader resizing, map/parameter/export keyboard focus, native seek, web results and WAV conversion', flush=True)

        for mode in ['wide', 'web', 'full']:
            page.locator(f'#{mode}').click()
            if mode == 'full':
                page.wait_for_function("document.fullscreenElement === document.querySelector('.bpx-player-container')")
            expect(workspace).not_to_be_visible()
            expect(page.get_by_role('complementary', name='AI 助手')).not_to_be_visible()
            expect(launcher).to_have_count(0)
            if mode == 'full':
                page.evaluate('document.exitFullscreen()')
            else:
                page.locator('#' + mode).click()
            expect(toggle).to_have_attribute('aria-expanded', 'true')
            expect(toggle).to_be_visible()
            expect(workspace.get_by_role('tab', name='字幕')).to_have_attribute('aria-selected', 'true')
        print('PASS wide, web-fullscreen, and actual fullscreen release the player area', flush=True)

        for width in [980, 750, 390, 320]:
            params.focus()
            page.set_viewport_size({'width': width, 'height': 860})
            if width <= 750:
                page.wait_for_function("document.querySelector('#arc_toolbar_report').nextElementSibling?.id === 'btr-video-workspace'")
            expect(workspace).to_be_visible()
            expect(params).to_be_focused()
            assert workspace.bounding_box()['x'] + workspace.bounding_box()['width'] <= width + 1
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
            assert page.evaluate("""() => [...document.querySelector('#btr-video-workspace').shadowRoot.querySelectorAll('button')]
              .filter(el => el.getBoundingClientRect().width > 0)
              .every(el => el.scrollWidth <= el.clientWidth + 1)"""), 'some workbench labels were cut off'
            if width == 390:
                page.evaluate("document.querySelector('#btr-video-workspace').scrollIntoView({block:'center'})")
                save_screenshot(page, 'Workstation-Narrow.png')

        # Bilibili's desktop shell can have a 1080px minimum even on a narrow window.
        page.locator('.video-container-v1').evaluate("el => el.style.minWidth = '1080px'")
        expect(workspace).to_be_visible()
        page.wait_for_function("document.querySelector('#btr-video-workspace')?.getBoundingClientRect().right <= 321")
        assert page.evaluate("document.documentElement.scrollWidth === 1080")
        page.locator('.video-container-v1').evaluate("el => el.style.minWidth = ''")

        cdp = ctx.new_cdp_session(page)
        cdp.send('Emulation.setTouchEmulationEnabled', {'enabled': True, 'maxTouchPoints': 1})
        page.set_viewport_size({'width': 320, 'height': 360})
        assert page.evaluate("matchMedia('(pointer: coarse)').matches")
        panel.get_by_role('button', name='展开阅读').click()
        reader = page.get_by_role('dialog', name='AI 阅读窗口')
        reader.get_by_role('button', name='参数', exact=True).click()
        reader.get_by_role('tab', name='速览').click()
        source = reader.get_by_role('link', name='测试网页来源')
        source.scroll_into_view_if_needed()
        source_box = source.bounding_box()
        assert source_box['y'] >= 0 and source_box['y'] + source_box['height'] <= 361
        reader.get_by_role('button', name='收起', exact=True).click()
        expect(reader).to_have_count(0)
        expect(ai_entry).to_be_focused()
        cdp.send('Emulation.setTouchEmulationEnabled', {'enabled': False})
        cdp.detach()
        print('PASS focus during responsive reparenting and 320×360 coarse-pointer reader scrolling', flush=True)

        page.set_viewport_size({'width': 1440, 'height': 900})
        page.evaluate("history.pushState({}, '', '/')")
        expect(workspace).to_have_count(0)
        expect(page.get_by_role('complementary', name='AI 助手')).not_to_be_visible()
        expect(launcher).to_be_visible()
        expect(tip).to_be_visible()
        page.evaluate("path => history.pushState({}, '', path)", VIDEO)
        expect(toggle).to_have_attribute('aria-expanded', 'true')
        expect(launcher).to_have_count(0)
        expect(tip).to_have_count(0)
        assert page.evaluate('fixtureStorage.all.sync.quickFab')
        assert not page.evaluate('fixtureStorage.all.local.flowQuickTipSeen')
        assert page.evaluate("fixtureStorage.all.sync.videoWorkspace === true")
        expect(ai_entry).to_have_count(1)
        # Vue can rebuild a sidebar while the URL stays put. It may also
        # group the playlist and recommendation list under the same .rcmd-tab.
        page.evaluate("""() => {
            const rail = document.querySelector('.right-container-inner'), replacement = rail.cloneNode(true);
            replacement.querySelector('#btr-video-workspace')?.remove();
            replacement.querySelector('.rcmd-tab').prepend(replacement.querySelector('.video-pod-above-modules'));
            rail.replaceWith(replacement);
        }""")
        expect(workspace).to_be_visible()
        expect(ai_entry).to_have_count(1)
        assert page.evaluate("document.querySelector('#multi_page').compareDocumentPosition(document.querySelector('#btr-video-workspace')) & Node.DOCUMENT_POSITION_FOLLOWING")
        page.evaluate("chromeMock.storage.sync.set({aiButton:false})")
        expect(ai_entry).to_have_count(0)
        expect(toggle).to_be_visible()
        page.evaluate("chromeMock.storage.sync.set({aiButton:true})")
        expect(ai_entry).to_have_count(1)
        toggle.press('Enter')
        expect(toggle).to_have_attribute('aria-expanded', 'false')
        assert page.evaluate("fixtureStorage.all.sync.videoWorkspace === false")
        page.keyboard.press('Alt+T')
        expect(quick_dialog).to_be_focused()
        quick_dialog.get_by_role('button', name='隐藏悬浮按钮').click()
        expect(quick_dialog).to_be_hidden()
        page.evaluate("history.pushState({}, '', '/')")
        expect(workspace).to_have_count(0)
        expect(launcher).to_have_count(0)
        assert page.evaluate('fixtureStorage.all.sync.quickFab === false')
        page.keyboard.press('Alt+T')
        quick_dialog.get_by_role('button', name='显示悬浮按钮').click()
        expect(launcher).to_be_visible()
        quick_dialog.get_by_role('button', name='关闭').click()
        expect(quick_dialog).to_be_hidden()
        print('PASS video launcher/tip yield to workspace, Alt+T remains available, and launcher preference is retained', flush=True)
        print('PASS responsive 980/750/390/320; clean route transitions, restored preference, independent AI switch', flush=True)

        has_captions = True
        page.evaluate("path => history.pushState({}, '', path)", VIDEO + '?p=2')
        expect(ai_entry).to_be_visible()
        ai_entry.click()
        panel.get_by_role('tab', name='速览').click()
        picks = panel.get_by_role('region', name='值得看的片段')
        expect(picks).to_be_visible()
        expect(panel.get_by_text('依据视频字幕', exact=False)).to_be_visible()
        picks.get_by_role('button', name='河流如何塑造边界').click()
        page.wait_for_function("document.querySelector('video').currentTime >= 2.9")
        page.evaluate("document.querySelector('video').pause(); window.scrollTo(0, 0)")
        save_screenshot(page, 'Video-Brief.png')
        verdict = panel.get_by_role('region', name='值不值得看')
        expect(verdict).to_contain_text('挑着看')
        expect(verdict).to_contain_text('属实')
        strip = panel.locator('.timeline').first
        expect(strip.locator('.heat i')).to_have_count(18)
        expect(strip.get_by_role('button', name='0:40')).to_be_visible()
        strip.get_by_role('button', name='1:10').click()
        page.wait_for_function("Math.abs(document.querySelector('video').currentTime - 70) < 1 || document.querySelector('video').duration < 70")
        page.evaluate("document.querySelector('video').pause(); window.scrollTo(0, 0)")
        save_screenshot(page, 'Video-Brief-Heat.png')
        panel.get_by_role('tab', name='自测').click()
        first_card = panel.locator('.card').first
        expect(first_card).to_contain_text('城市最早的边界')
        first_card.get_by_role('button', name='给个提示').click()
        expect(first_card).to_contain_text('和水有关')
        first_card.get_by_role('button', name='看答案').click()
        first_card.get_by_role('button', name='记住了').click()
        expect(first_card.get_by_role('button', name='记住了')).to_have_attribute('aria-pressed', 'true')
        expect(panel.get_by_text('记住 1/2')).to_be_visible()
        save_screenshot(page, 'Video-Quiz.png')
        panel.get_by_role('tab', name='速览').click()
        page.evaluate("window.mockBrief = 'error'")
        panel.get_by_role('button', name='重新生成').click()
        expect(panel.get_by_role('status')).to_contain_text('已保留上一份结果')
        expect(picks).to_be_visible()
        expect(panel.get_by_role('link', name='测试网页来源')).to_be_visible()

        page.evaluate("window.mockBrief = 'defer'")
        panel.get_by_role('button', name='重新生成').click()
        page.wait_for_function("typeof window.finishBrief === 'function'")
        panel.get_by_role('tab', name='字幕').click()
        search = panel.get_by_role('searchbox', name='搜索字幕')
        search.fill('河流')
        page.evaluate("window.finishBrief()")
        expect(search).to_be_focused()
        expect(search).to_have_value('河流')
        panel.get_by_role('tab', name='速览').click()
        expect(picks).to_be_visible()
        panel.get_by_role('button', name='查看字幕').click()
        expect(search).to_be_focused()
        search.fill('杰作')
        expect(panel.get_by_text('没有匹配的字幕。')).to_be_visible()
        panel.get_by_role('button', name='清空搜索').click()
        expect(search).to_have_value('')
        expect(panel.get_by_text('河流划出了边界')).to_be_visible()

        panel.get_by_role('tab', name='追问').click()
        before_chip = page.evaluate('modelJobs.length')
        panel.get_by_role('button', name='大白话讲一遍', exact=True).click()
        expect(panel.get_by_text('说话人说明了边界的来源', exact=False)).to_be_visible()
        assert page.evaluate('modelJobs.length') == before_chip + 1
        assert '大白话' in page.evaluate('modelJobs.at(-1).question')
        panel.get_by_role('button', name='清空对话').click()
        expect(panel.get_by_role('button', name='大白话讲一遍', exact=True)).to_be_visible()

        before_ask = page.evaluate('modelJobs.length')
        panel.get_by_role('button', name='问当前片段').click()
        draft = panel.get_by_role('textbox', name='向 AI 提问')
        expect(draft).to_be_focused()
        expect(draft).to_have_value('这段讲了什么？把重点和依据说清楚。')
        expect(panel.get_by_text('仅发送这段字幕', exact=False)).to_be_visible()
        assert page.evaluate('modelJobs.length') == before_ask
        page.evaluate('window.scrollTo(0, 0)')
        save_screenshot(page, 'Video-Clip.png')
        draft.fill('哪里提到了桥？')
        panel.get_by_role('button', name='发送', exact=True).click()
        expect(panel.get_by_text('说话人说明了边界的来源', exact=False)).to_be_visible()
        sent = page.evaluate('modelJobs.at(-1)')
        assert sent['kind'] == 'ask' and sent['web'] is False and not sent['history'] and not sent['comments']
        assert sent['question'].endswith('哪里提到了桥？') and len(sent['lines']) == 2 and max(line[1] for line in sent['lines']) == 12
        print('PASS evidence links, no-cost chapters, audio-only transcription, retained results on failure, search focus and scoped questions', flush=True)
        assert not errors, errors
        ctx.close()
        browser.close()


if __name__ == '__main__':
    run()
