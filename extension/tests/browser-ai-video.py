"""Video workspace, AI panel, large mind map and DeepSeek audio in Chromium."""
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
VIDEO = 'https://www.bilibili.com/video/BV1SVkHzwEPF/'
AUDIO = 'https://upos-test.bilivideo.com/fixture.m4a'
DATA = (ROOT / 'tests/fixtures/audio.mp4').read_bytes()
CORS = {'access-control-allow-origin': 'https://www.bilibili.com', 'access-control-allow-credentials': 'true'}
PAGE = '''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
body{margin:0;background:#18191c;color:#e3e5e7;font:14px/1.5 system-ui,sans-serif}nav{padding:16px 5%;background:#202125;border-bottom:1px solid #36373a}
.video-container-v1{width:min(1300px,94%);margin:auto;display:grid;grid-template-columns:minmax(0,1fr) 354px;gap:24px;align-items:start;padding-top:17px}
h1{font-size:23px;margin:0 0 8px}p{margin:0 0 8px}.right-container>p{padding:15px;border:1px solid #35373a;border-radius:12px}
.bpx-player-container{background:linear-gradient(150deg,#1a2845,#352139 65%,#15161c);aspect-ratio:16/9;display:grid;place-items:center;overflow:hidden}
video{width:100%;height:100%}.video-toolbar-container{padding:12px 0;display:flex;justify-content:space-between}#commentapp{min-height:100px}
@media(max-width:800px){.video-container-v1{display:block}.right-container{margin-top:18px}}
</style><body><nav>视频页预览</nav><main class="video-container-v1"><div class="left-container">
<div class="video-info-container"><h1 class="video-title">一段视频如何变成一张可浏览的思维导图</h1><p>视频示例 · 哔哩节流阀</p></div>
<div id="bilibili-player"><div class="bpx-player-container" data-screen="normal"><video controls muted></video></div></div>
<div class="video-toolbar-container"><div>点赞　投币　收藏</div><div class="video-toolbar-right">稿件举报　记笔记</div></div>
<div id="v_desc">梳理视频里的叙事结构、关键观点和可以跳转的时间点。</div><div id="commentapp">评论区</div></div>
<aside class="right-container"><p>视频作者</p><p>相关视频</p></aside></main></body></html>'''


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=p.chromium.executable_path)
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
        ctx.route('**/*', lambda route: route.abort())
        ctx.route(VIDEO, lambda route: route.fulfill(content_type='text/html', body=PAGE))
        requests = []

        def api(route):
            path = route.request.url.split('?')[0]
            if path.endswith('/view') and 'web-interface' in path:
                data = {'bvid': 'BV1SVkHzwEPF', 'aid': 1, 'cid': 3, 'title': '一段视频如何变成一张可浏览的思维导图',
                        'desc': '介绍结构、观点和关键时间点', 'duration': 24, 'owner': {'name': '示例 UP'}}
            elif path.endswith('/nav'):
                data = {'wbi_img': {'img_url': 'https://i0.hdslb.com/7cd084941338484aae1ad9425b84077c.png',
                                    'sub_url': 'https://i0.hdslb.com/4932caff0ff746eab6f01bf08b70ac45.png'}}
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
        for name in ['tests/browser-shim.js', 'src/ui-kit.js', 'src/ai-core.js', 'src/feed-core.js', 'src/sidx.js']:
            page.add_script_tag(path=ROOT / name)
        page.evaluate("""async () => {
          await chromeMock.storage.sync.set({aiEnabled: true, aiAsrAuto: false, aiWeb: true});
          window.openedTools = []; window.audioParts = [];
          globalThis.__BTR_QUICK__ = {open: name => openedTools.push(name)};
          chromeMock.runtime.sendMessage = async m => {
            if (m.type === 'ai-status') return {ok: true, enabled: true, configured: true, granted: true,
              provider: 'deepseek', providerName: 'DeepSeek', model: 'deepseek-flash', webSupported: true};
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
                  const map = '# 视频方法\\n' + Array.from({length: 12}, (_, i) => '## 关键主题 ' + i + '\\n- 从原始内容中提炼要点 [0:05]\\n  - 描述证据与上下文\\n   - 可以折叠的长分支').join('\\n');
                  const result = {type: 'done', id: m.id, model: 'deepseek-flash', basis: 'meta', text: m.kind === 'mindmap' ? map : '一句话：梳理方法与证据'};
                  if (m.kind === 'brief') Object.assign(result, {webStatus: 'cited', sources: [{url: 'https://news.example/article', title: '测试网页来源'}]});
                  reply(result);
                }
              }); },
            };
          };
        }""")
        for name in ['ai-client', 'watch-layout', 'ai-panel']:
            page.evaluate("code => new Function('chrome', code)(chromeMock)", (ROOT / f'src/{name}.js').read_text())

        rail = page.locator('.right-container')
        rail.get_by_role('button', name='AI 助手', exact=True).wait_for()
        rail.get_by_role('button', name='启用工作台').click()
        assert page.locator('html').get_attribute('data-btr-watch') is not None
        assert page.locator('video').count() == 1 and page.locator('#commentapp').count() == 1
        rail.get_by_role('button', name='播放与跳过').click()
        assert page.evaluate('openedTools') == ['play']
        rail.get_by_role('button', name='AI 助手', exact=True).click()
        panel = page.locator('#btr-ai')
        assert panel.get_by_role('link', name='测试网页来源').get_attribute('href') == 'https://news.example/article'
        grip = panel.get_by_role('button', name='拖动或按方向键调整窗口大小，双击恢复')
        assistant = panel.get_by_role('complementary', name='AI 助手')
        old_width = assistant.bounding_box()['width']
        grip.press('ArrowLeft')
        assert assistant.bounding_box()['width'] >= old_width + 20
        assert page.evaluate('fixtureStorage.all.local.aiPanelSize.width') >= old_width + 20
        grip.press('Home')
        assert abs(assistant.bounding_box()['width'] - old_width) < 3
        panel.get_by_role('tab', name='导图').click()
        panel.get_by_role('button', name='放大查看').click()
        zoom = panel.get_by_role('dialog', name='思维导图大视图')
        assert zoom.is_visible() and zoom.bounding_box()['width'] == 1440
        assert zoom.locator('.canvas svg').count() == 1
        scale = zoom.locator('output').text_content()
        zoom.get_by_role('button', name='放大导图').click()
        assert zoom.locator('output').text_content() != scale
        zoom.get_by_role('button', name='适应窗口').click()
        assert zoom.locator('output').text_content() == scale
        if os.environ.get('BTR_AI_PREVIEW'):
            page.screenshot(path=Path(os.environ['BTR_AI_PREVIEW']) / 'BiliThrottle-Mindmap.png')
        zoom.get_by_role('button', name='关闭大视图').click()
        assert not zoom.count()
        panel.get_by_role('tab', name='字幕').click()
        panel.get_by_role('button', name='用 DeepSeek 听写音轨').click()
        panel.get_by_role('button', name='复制字幕').wait_for(timeout=15000)
        parts = page.evaluate('audioParts')
        assert len(parts) >= 2 and all(a['magic'] == 'RIFF' and a['mime'] == 'audio/wav' and a['duration'] <= 7 for a in parts)
        assert requests[0] == (0, 915) and len(requests) == len(parts) + 1
        panel.get_by_role('button', name='收起').click()
        if os.environ.get('BTR_AI_PREVIEW'):
            page.screenshot(path=Path(os.environ['BTR_AI_PREVIEW']) / 'BiliThrottle-Workspace.png')
        rail.get_by_role('button', name='恢复原布局').click()
        assert page.locator('html').get_attribute('data-btr-watch') is None
        page.set_viewport_size({'width': 750, 'height': 900})
        page.locator('.video-toolbar-right').get_by_role('button', name='AI 助手', exact=True).wait_for()
        assert not errors, errors
        print('PASS sidebar, reversible workspace, resize, zoom, web links and real WAV conversion', flush=True)
        ctx.close()
        browser.close()


if __name__ == '__main__':
    run()
