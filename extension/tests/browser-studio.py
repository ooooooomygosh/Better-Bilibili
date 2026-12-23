"""Installed MV3 tests for the video-page layout (studio-core.js, studio.js) and its layout editor.
Fresh profile, headless, no network. The video page is a local fixture with the live page's skeleton
(checked against bilibili.com 2026-12-09): a fixed 64px header, B 站's own setSize() script writing
#setSizeStyle, the flex container with a zero-width sibling, sticky columns, the right column's nested
wrappers, and the floating back-to-top lane. BTR_STUDIO_PREVIEW=<dir> saves screenshots.
"""
import json, os, pathlib, tempfile
from playwright.sync_api import expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
PREVIEW = os.environ.get('BTR_STUDIO_PREVIEW')
results = []


def ok(name):
    results.append({'test': name, 'passed': True})
    print('PASS', name, flush=True)


CARDS = ''.join(f'''<div class="video-page-card-small"><div class="card-box"><div class="pic-box"><div class="thumb"></div></div>
<div class="info"><p class="title">推荐视频 {i}：从河流到街巷的城市记录</p><p class="upname">城市图录</p><p class="playinfo">{i}.4 万播放</p></div></div></div>''' for i in range(1, 13))
PAGE = '''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>fixture</title>
<style id="setSizeStyle"></style>
<style>
*{box-sizing:border-box}body{margin:0;font:14px/1.5 -apple-system,"PingFang SC",sans-serif;color:#18191c;background:#fff}
#biliMainHeader{min-height:64px}.bili-header__bar{position:fixed;top:0;left:0;right:0;height:64px;z-index:1002;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.08);display:flex;align-items:center;padding:0 24px}
.video-container-v1{display:flex;justify-content:center;position:relative;margin:0 auto}
.left-container{position:sticky;flex:0 1 auto}
.video-info-container{height:108px;padding-top:22px}.video-title{font-size:20px;line-height:28px;margin:0;font-weight:500}
.video-info-meta{display:flex;gap:12px;color:#9499a0;font-size:13px;margin-top:6px}
#playerWrap{position:relative}.bpx-player-container{width:100%;height:100%;background:#111;position:relative}
.bpx-player-container[data-screen=web]{position:fixed;inset:0;z-index:10000}
.bpx-player-video-area{position:absolute;inset:0 0 56px 0;background:#203038}
.bpx-player-sending-area{position:absolute;left:0;right:0;bottom:0;height:56px;background:#f1f2f3}
#arc_toolbar_report{height:67px;display:flex;align-items:center;gap:16px;border-bottom:1px solid #e3e5e7}
.video-tag-container{height:51px}#v_desc{padding:12px 0}#commentapp{height:1600px;border-top:1px solid #e3e5e7}
.right-container{width:411px;margin-left:30px;flex:none;position:relative}
.right-container-inner{position:sticky}
.up-panel-container{height:108px;display:flex;align-items:center;gap:12px}.up-avatar{width:48px;height:48px;border-radius:50%;background:#7a9}
#danmukuBox{height:44px;background:#f1f2f3;border-radius:6px;margin-bottom:18px}
.video-pod{border-radius:6px;background:#f6f7f8;padding:12px;margin-bottom:18px;height:160px}
.recommend-list-v1{margin-top:18px}.video-page-card-small{margin-bottom:12px}.card-box{display:flex;gap:10px}.thumb{width:141px;height:80px;border-radius:6px;background:#bcc}
.ad-report{height:200px;background:#fce}
.identity-verify-dialog{width:0}
.fixed-sidenav-storage{position:fixed;right:6px;bottom:50px;width:40px;height:48px;background:#e3e5e7;border-radius:8px}
</style></head><body>
<div id="biliMainHeader"><div class="bili-header bili-header--fixed"><div class="bili-header__bar">bilibili</div></div></div>
<div id="mirror-vdcon" class="video-container-v1">
 <div class="left-container scroll-sticky">
  <div id="viewbox_report" class="video-info-container"><div class="video-info-title"><div class="video-info-title-inner"><h1 class="video-title special-text-indent" title="从河流到街巷，地图如何记录一座城市">从河流到街巷，地图如何记录一座城市</h1></div></div>
   <div class="video-info-meta"><div class="video-info-detail-list"><span>9.6万</span><span>316</span><span>2026-12-07 21:00:00</span></div></div></div>
  <div id="playerWrap" class="player-wrap"><div id="bilibili-player"><div class="bpx-docker"><div class="bpx-player-container" data-screen="normal">
   <div class="bpx-player-video-area"><div class="bpx-player-video-wrap"><video muted></video></div></div><div class="bpx-player-sending-area"></div></div></div></div></div>
  <div id="arc_toolbar_report" class="video-toolbar-container"><span>点赞</span><span>投币</span><span>收藏</span><span>分享</span></div>
  <div id="v_desc" class="video-desc-container">沿着一张旧地图，看城市如何以水道、街区和交通留下生长的痕迹。</div>
  <div class="video-tag-container">标签</div>
  <div id="commentapp"><bili-comments>评论</bili-comments></div>
 </div>
 <div class="right-container">
  <div class="right-container-inner scroll-sticky">
   <div class="up-panel-container"><div class="up-info-container"><div class="up-avatar"></div><div>城市图录</div></div></div>
   <div class="video-pod-above-modules"><div class="video-pod-above-modules__inner"><div id="danmukuBox" class="danmaku-box">弹幕列表</div><div></div><div id="slide_ad"></div></div></div>
   <div class="rcmd-tab"><div class="video-pod video-pod">合集 · 城市的剖面（2/6）</div>
    <div class="recommend-list-v1"><div class="rec-list">__CARDS__</div></div><div class="ad-report ad-floor-exp right-bottom-banner">广告</div></div>
  </div>
 </div>
 <div class="fixed-sidenav-storage"></div>
 <div class="identity-verify-dialog"></div>
</div>
<script>
// B 站's own sizing script (setSize in the live page), so the layout has to win against it.
window.isWide=false;
function setSize(){var e=window.isWide,i=innerHeight,t=Math.max(document.body.clientWidth||innerWidth,1100),n=1680<innerWidth?411:350,r=parseInt(16*(i-(1690<innerWidth?318:308))/9),o=t-112-n,a=o<r?o:r;a<668&&(a=668),1694<a&&(a=1694);var l=a+n;e&&(l-=125,a-=100);var d=Math.round((a+(e?n:0))*(9/16))+(1680<innerWidth?56:46);
 document.getElementById('setSizeStyle').textContent='.video-container-v1{width:auto;padding:0 10px}.left-container{width:'+(l-n)+'px}#bilibili-player{width:'+(l-(e?-30:n))+'px;height:'+d+'px;position:'+(e?'relative':'static')+'}#danmukuBox{margin-top:'+(e?d+28:0)+'px}#playerWrap{height:'+d+'px}';}
setSize();addEventListener('resize',setSize);
window.setScreen=m=>{document.querySelector('.bpx-player-container').dataset.screen=m;window.isWide=m==='wide';setSize();};
</script></body></html>'''.replace('__CARDS__', CARDS)
VIDEO = 'https://www.bilibili.com/video/BV1SVkHzwEPF/'

RECT = '''s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect();
  return {x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom, display: getComputedStyle(e).display} }'''
NATIVE = ['.left-container', '.right-container', '.up-panel-container', '#danmukuBox', '.video-pod', '.recommend-list-v1', '#commentapp', '#playerWrap']


def shot(page, name):
    if PREVIEW:
        path = pathlib.Path(PREVIEW); path.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(path / name))


with sync_playwright() as p, tempfile.TemporaryDirectory() as profile:
    exe = os.environ.get('CHROMIUM_PATH') or None
    ctx = p.chromium.launch_persistent_context(profile, executable_path=exe, channel=None if exe else 'chromium', headless=True,
        args=[f'--disable-extensions-except={ROOT}', f'--load-extension={ROOT}'], viewport={'width': 2000, 'height': 980})
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    sw.evaluate('s => chrome.storage.sync.set(s)', {'enabled': False, 'sbEnabled': False, 'statsEnabled': False, 'focusEnabled': False,
                                                    'quickFab': False, 'homeModeChosen': True, 'aiEnabled': True,
                                                    'slateEnabled': False, 'studioEnabled': True})  # the layout under B 站's own look; 场记 on top of it is browser-slate-watch.py
    cfg = lambda **kw: sw.evaluate('s => chrome.storage.sync.set(s)', kw)
    read = lambda *keys: sw.evaluate('k => chrome.storage.sync.get(k)', list(keys))

    def route(r):
        if r.request.resource_type == 'document' and '/video/' in r.request.url:
            return r.fulfill(content_type='text/html; charset=utf-8', body=PAGE)
        r.fulfill(content_type='application/json', body='{"code":0,"data":{}}')
    ctx.route('https://**/*', route)
    errors = []
    for extra in list(ctx.pages):
        extra.close()
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(VIDEO)
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio') === 'left'")
    page.evaluate("sels => window.nativeNodes = sels.map(s => { const n = document.querySelector(s); return [n, n.parentElement]; })", NATIVE)
    rect = lambda s: page.evaluate(RECT, s)
    ui = page.locator('btr-studio-ui')
    workspace = page.locator('#btr-video-workspace')

    # ---------- default layout ----------
    expect(workspace).to_be_visible()
    left, right, player = rect('.left-container'), rect('.right-container'), rect('#bilibili-player')
    assert left['x'] == 24, 'the content lines up with the logo in the header'
    assert player['w'] > 1176 and player['w'] == left['w'], player
    assert player['bottom'] <= 980 - 20 + 1, 'the whole player fits above the fold'
    assert abs(right['x'] - (left['right'] + 28)) < 1, (left, right)
    assert abs(right['right'] - (2000 - 58)) < 1, 'the back-to-top lane on the right stays free'
    assert right['h'] == 980 - 64, right
    assert rect('.video-info-container')['h'] < 70, 'one-line title by default'
    assert workspace.evaluate("h => !!h.closest('.right-container')")
    order = page.evaluate("() => ['.up-panel-container', '#btr-video-workspace', '#danmukuBox', '.video-pod', '.recommend-list-v1'].map(s => Math.round(document.querySelector(s).getBoundingClientRect().top))")
    assert order == sorted(order), order
    ok('默认布局：一行标题，视频靠左按窗口高度放到最大（比原版 1176px 大）并整块露出，右侧一栏贴着视频、给回顶部按钮留出 58px，顺序是 UP主、工作台、弹幕列表、选集、推荐')

    page.evaluate('scrollTo(0, 900)')
    page.wait_for_timeout(200)
    assert rect('.right-container')['y'] == 64 and rect('.left-container')['y'] < 0
    page.evaluate('scrollTo(0, 0)')
    ok('侧栏吸在顶栏下面、自己滚动，评论区照常随页面走')

    # ---------- first visit ----------
    intro = ui.get_by_role('region', name='视频页换了个排法')
    expect(intro).to_be_visible()
    card, ws = intro.bounding_box(), rect('#btr-video-workspace')
    assert card['y'] >= ws['bottom'] and card['y'] - ws['bottom'] < 20, 'the note sits right under the workbench and its layout button'
    shot(page, 'studio-intro.png')
    intro.get_by_role('button', name='知道了').click()
    expect(intro).to_have_count(0)
    page.wait_for_function("1")
    assert read('studioNoticeSeen')['studioNoticeSeen'] is True
    page.set_viewport_size({'width': 1990, 'height': 980}); page.wait_for_timeout(150); page.set_viewport_size({'width': 2000, 'height': 980})
    expect(intro).to_have_count(0)
    ok('第一次打开有说明卡片，贴在工作台下面；点「知道了」后不再出现')

    # ---------- editor ----------
    layout = workspace.get_by_role('button', name='调整布局')
    layout.click()
    dock = ui.get_by_role('dialog', name='调整布局')
    expect(dock).to_be_visible()
    expect(dock).to_be_focused()
    for label in ['UP主', '工作台', '弹幕列表', '选集与合集', '相关推荐', '标题', '点赞投币栏', '标签', '简介', '评论区']:
        expect(ui.locator('.frame:not([hidden])').filter(has_text=label).first).to_be_visible()
    expect(ui.get_by_role('button', name='隐藏工作台')).to_have_count(0)
    page.evaluate("() => { window.pageKeys = 0; document.addEventListener('keydown', () => window.pageKeys++); }")
    dock.get_by_role('button', name='靠左').focus()
    page.keyboard.press('Space'); page.keyboard.press('ArrowUp')
    assert page.evaluate('window.pageKeys') == 0, 'keys on the editor never reach the player shortcuts'
    shot(page, 'studio-editor.png')
    ok('工作台上的布局按钮打开编辑器：每块都有标签框，工作台不能隐藏，鼠标打开时不出焦点圈，编辑器里的按键不会控制播放器')

    ui.get_by_role('button', name='隐藏UP主').click()
    ui.get_by_role('button', name='隐藏弹幕列表').click()
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio-ghost') === 'up danmaku'")
    assert rect('.up-panel-container')['display'] != 'none', 'hidden blocks stay visible (ghosted) while editing'
    expect(ui.get_by_role('button', name='隐藏UP主')).to_have_attribute('aria-pressed', 'true')
    assert read('studioHidden')['studioHidden'] == ['up', 'danmaku']
    expect(dock.get_by_role('button', name='找回弹幕列表')).to_be_visible()
    eye = ui.get_by_role('button', name='隐藏相关推荐')
    eye.click()
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio-ghost')?.includes('related')")
    assert read('cleanVideoRelated')['cleanVideoRelated'] is True
    dock.get_by_role('button', name='找回相关推荐').click()
    page.wait_for_function("!document.documentElement.getAttribute('data-btr-studio-ghost')?.includes('related')")
    expect(eye).to_have_attribute('aria-pressed', 'false')
    ok('点眼睛隐藏：编辑时变灰留在原处，底栏列出已隐藏的块可以一键找回；「相关推荐」和净化里的同一个开关联动')

    grip = ui.get_by_role('button', name='相关推荐，上下方向键调顺序')
    grip.focus()
    for _ in range(4):
        page.keyboard.press('ArrowUp')
    page.wait_for_function("document.querySelector('.recommend-list-v1').getBoundingClientRect().top < document.querySelector('.up-panel-container').getBoundingClientRect().top")
    assert read('studioOrder')['studioOrder'] == ['related', 'up', 'workspace', 'danmaku', 'pod']
    expect(ui.locator('.live')).to_have_text('相关推荐移到第 1 位，共 5 位')
    for _ in range(4):
        page.keyboard.press('ArrowDown')
    page.wait_for_function("document.querySelector('.recommend-list-v1').getBoundingClientRect().top > document.querySelector('.video-pod').getBoundingClientRect().top")
    assert page.evaluate('window.pageKeys') == 0
    # Pointer drag: the frames follow the page on the next animation frame.
    pod_label = '选集与合集，上下方向键调顺序'
    page.wait_for_function("l => { const g = document.querySelector('btr-studio-ui').shadowRoot.querySelector(`[aria-label='${l}']`).getBoundingClientRect(); return Math.abs(g.top + 13 - document.querySelector('.video-pod').getBoundingClientRect().top) < 30; }", arg=pod_label)
    pod_grip = ui.get_by_role('button', name=pod_label).bounding_box()
    ws_top = rect('#btr-video-workspace')['y']
    page.mouse.move(pod_grip['x'] + 8, pod_grip['y'] + 8)
    page.mouse.down()
    page.mouse.move(pod_grip['x'] + 8, ws_top + 4, steps=8)
    expect(ui.locator('.drop')).to_be_visible()
    page.keyboard.press('Escape')
    expect(ui.locator('.drop')).to_have_count(0)
    page.mouse.up()
    expect(dock).to_be_visible()
    assert read('studioOrder')['studioOrder'] == ['up', 'workspace', 'danmaku', 'pod', 'related'], 'Esc cancels the drag, not the editor'
    page.mouse.move(pod_grip['x'] + 8, pod_grip['y'] + 8)
    page.mouse.down()
    page.mouse.move(pod_grip['x'] + 8, ws_top + 4, steps=8)
    shot(page, 'studio-drag.png')
    page.mouse.up()
    page.wait_for_function("document.querySelector('.video-pod').getBoundingClientRect().top < document.querySelector('#btr-video-workspace').getBoundingClientRect().top")
    assert read('studioOrder')['studioOrder'] == ['up', 'pod', 'workspace', 'danmaku', 'related'], read('studioOrder')
    assert page.evaluate("""sels => sels.every((s, i) => { const [n, parent] = nativeNodes[i]; return document.querySelector(s) === n && n.parentElement === parent; })""", NATIVE), \
        'reordering must not move B 站 nodes'
    ok('拖动或方向键换顺序，拖到一半按 Esc 取消：只改 CSS order，B 站的节点一个都没挪；读屏会念出新位置')

    split = ui.get_by_role('separator', name='侧栏宽度')
    box = split.bounding_box()
    before = rect('.right-container')['w']
    x0 = box['x'] + box['width'] / 2
    page.mouse.move(x0, box['y'] + box['height'] / 2)
    page.mouse.down()
    page.mouse.move(x0 - 150, box['y'] + box['height'] / 2, steps=6)
    expect(ui.locator('.readout')).to_contain_text('侧栏')
    page.mouse.up()
    page.wait_for_function(f"document.querySelector('.right-container').getBoundingClientRect().width > {before + 140}")
    assert abs(rect('.left-container')['right'] + 14 - (x0 - 150)) <= 2, 'the divider stays under the pointer'
    page.wait_for_timeout(100)
    saved = read('studioRail')['studioRail']
    assert abs(saved - (before + 150)) <= 2, (saved, before)
    expect(dock).to_contain_text(f'{round(rect(".right-container")["w"])} px')
    expect(split).to_have_attribute('aria-valuenow', str(round(rect('.right-container')['w'])))
    dock.get_by_role('button', name='侧栏宽度恢复自动').click()
    page.wait_for_function(f"Math.abs(document.querySelector('.right-container').getBoundingClientRect().width - {before}) < 1")
    expect(dock).to_contain_text('自动')
    ok('拖中间的竖条改侧栏宽度并记住，分界一直跟着指针；一键回到自动')

    dock.get_by_role('button', name='完整').click()
    page.wait_for_function("document.querySelector('.video-info-container').getBoundingClientRect().height > 100")
    assert rect('#bilibili-player')['w'] < player['w'], 'the two-line title takes height from the player'
    dock.get_by_role('button', name='精简').click()
    page.wait_for_function(f"document.querySelector('#bilibili-player').getBoundingClientRect().width === {player['w']}")
    dock.get_by_role('button', name='靠右').click()
    page.wait_for_function("document.querySelector('.left-container').getBoundingClientRect().x > document.querySelector('.right-container').getBoundingClientRect().x")
    assert rect('.right-container')['x'] == 24
    shot(page, 'studio-editor-right.png')
    dock.get_by_role('button', name='靠左').click()
    ui.get_by_role('button', name='隐藏标题').click()
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio-ghost')?.includes('title')")
    assert rect('.video-info-container')['display'] != 'none' and rect('.video-info-container')['h'] == 16
    editing_player = rect('#bilibili-player')['w']
    ok('标题可完整、精简或隐藏，越短播放器越大；视频可以放左边或右边')

    page.keyboard.press('Escape')
    expect(dock).to_have_count(0)
    page.wait_for_function("getComputedStyle(document.querySelector('.up-panel-container')).display === 'none'")
    assert rect('#danmukuBox')['display'] == 'none' and rect('.video-info-container')['display'] == 'none'
    assert rect('.recommend-list-v1')['display'] != 'none'
    assert rect('#bilibili-player')['w'] == editing_player, 'the editor previews the real size'
    expect(layout).to_be_focused()
    shot(page, 'studio-tuned.png')
    ok('Esc 完成编辑：隐藏的块才真正收起，尺寸和编辑时看到的一样，焦点回到布局按钮')

    # ---------- B 站's own modes ----------
    native_width = "parseInt(document.getElementById('setSizeStyle').textContent.match(/left-container\\{width:(\\d+)/)[1])"
    before = {k: rect(k) for k in ['.left-container', '.right-container', '#bilibili-player']}
    page.evaluate("setScreen('wide')")
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio-wide') === 'left'")
    assert page.evaluate("document.documentElement.getAttribute('data-btr-studio')") == 'left', 'B 站\'s 宽屏 keeps the layout'
    pl, lc, rc = rect('#bilibili-player'), rect('.left-container'), rect('.right-container')
    assert abs(pl['x'] - before['#bilibili-player']['x']) <= 1 and abs(pl['right'] - rc['right']) <= 1, (pl, rc)
    assert pl['w'] > before['#bilibili-player']['w'] and pl['h'] >= before['#bilibili-player']['h'] and pl['bottom'] <= 980 - 19, (before, pl)
    assert abs(lc['w'] - before['.left-container']['w']) <= 1 and abs(rc['w'] - before['.right-container']['w']) <= 1, 'the columns keep their widths under it'
    assert rc['y'] >= pl['bottom'] + 15, (pl, rc)
    assert rect('.up-panel-container')['display'] == 'none', 'the hidden blocks stay hidden'
    shot(page, 'studio-wide.png')
    page.evaluate("setScreen('normal')")
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio') === 'left' && !document.documentElement.hasAttribute('data-btr-studio-wide')")
    for k, r in before.items():
        now = rect(k)
        assert all(abs(now[f] - r[f]) <= 1 for f in ['x', 'y', 'w', 'h']), (k, r, now)
    page.evaluate("setScreen('web')")
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-studio')")
    page.evaluate("setScreen('normal')")
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio') === 'left'")
    ok('B 站的宽屏里布局照旧：播放器横跨两栏，两栏宽度不变排在它下面；网页全屏时让路，切回来恢复原样')

    page.set_viewport_size({'width': 1000, 'height': 800})
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-studio')")
    page.set_viewport_size({'width': 2560, 'height': 1080})
    page.wait_for_function("Math.round(document.querySelector('.right-container').getBoundingClientRect().width) === 600")
    left, right = rect('.left-container'), rect('.right-container')
    assert abs(left['x'] - (2560 - right['right'])) <= 1, (left, right)
    shot(page, 'studio-2560.png')
    page.set_viewport_size({'width': 2000, 'height': 980})
    page.wait_for_function("document.querySelector('.left-container').getBoundingClientRect().x === 24")
    ok('窄窗口保持原版；超宽窗口侧栏最宽 600px，两栏整体居中')

    # ---------- reset and opt out ----------
    layout.click()
    dock.get_by_role('button', name='恢复默认').click()
    page.wait_for_function("!document.documentElement.getAttribute('data-btr-studio-ghost')")
    assert read('studioHidden', 'studioOrder', 'studioTitle') == {'studioHidden': [], 'studioOrder': ['up', 'workspace', 'danmaku', 'pod', 'related'], 'studioTitle': 'compact'}
    toast = page.locator('[data-btr-toast="studio"]')
    toast.last.get_by_role('button', name='撤销').click()
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio-ghost') === 'up danmaku title'")
    dock.get_by_role('button', name='用回原版').click()
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-studio')")
    assert read('studioEnabled')['studioEnabled'] is False
    expect(layout).to_be_hidden()
    assert rect('.left-container')['w'] == page.evaluate(native_width)
    toast.last.get_by_role('button', name='撤销').click()
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio') === 'left'")
    assert read('studioEnabled')['studioEnabled'] is True
    ok('「恢复默认」和「用回原版」都能撤销；用回原版立刻还原 B 站布局')
    sw.evaluate("() => chrome.storage.sync.remove('studioEnabled')")
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-studio')")
    assert rect('.left-container')['w'] == page.evaluate(native_width)
    cfg(studioEnabled=True)
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio') === 'left'")
    ok('关掉场记、又没单独选过布局时，视频页就是 B 站原版；自己打开的布局照旧保留')

    if PREVIEW:
        # B 站's dark theme as the extension sees it, for the screenshots only.
        page.evaluate("() => { document.documentElement.classList.add('bili_dark'); document.body.style.background = '#17181a'; document.body.style.color = '#e3e5e7'; }")
        cfg(studioNoticeSeen=False)
        page.wait_for_timeout(1500)
        shot(page, 'studio-intro-dark.png')
        ui.get_by_role('button', name='调整布局').click()
        page.wait_for_timeout(600)
        shot(page, 'studio-editor-dark.png')
        page.keyboard.press('Escape')

    assert not errors, errors
    ok('全程无未捕获异常')
    ctx.close()

(ROOT / 'tests/browser-studio-results.json').write_text(json.dumps({'environment': 'Unpacked MV3 in a fresh headless Chromium profile; a routed video page with the live layout skeleton and B 站 setSize()', 'results': results}, ensure_ascii=False, indent=2))
print('TOTAL', len(results))
