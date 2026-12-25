"""Offline, unpacked MV3 integration. Every page and response is local."""
import json
import os
from pathlib import Path
import tempfile

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SEARCH = 'https://search.bilibili.com/all?keyword=test'
POPULAR = 'https://www.bilibili.com/v/popular/all/'
EPISODE = 'https://www.bilibili.com/bangumi/play/ep1'
PAGE = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>本地测试</title>
<style>body{height:2200px;margin:0}header{height:90px}.bili-header__bar{position:fixed;height:56px}
input{display:block;width:280px}main{display:grid;gap:16px;width:80vw;margin:16px auto}button{width:160px;height:40px}
.paper{height:380px;background:linear-gradient(120deg,#235cca,#88cbf2 33%,#e09735)}</style></head>
<body><header><nav class="bili-header__bar"><span>首页</span></nav></header>
<main class="bili-feed4-layout"><button id="origin" onclick="window.clicks++">导航</button><input id="query">
<div class="paper"></div><div class="bpx-player-container" data-screen="normal">
<button class="bpx-player-ctrl-wide" onclick="this.parentElement.dataset.screen='wide'">宽屏</button>
</div></main><script>window.clicks=0;document.documentElement.dataset.btrHydrated='test';</script></body></html>"""
# Native player nesting and dimensions on the domestic site. Only the fixture
# toggles authentication. No test ever submits to a live danmaku endpoint.
DM = """<style>
 .bpx-player-sending-area {position:relative;height:46px;background:#fff}
 .bpx-player-sending-bar {position:absolute;display:flex;inset:0;width:100%;height:46px;box-sizing:border-box;background:silver}
 .bpx-player-dm-root,.bpx-player-video-inputbar,.bpx-player-video-inputbar-wrap {display:flex;flex:1;align-items:center}
 .bpx-player-dm-wrap,.bpx-player-dm-input {flex:1;min-width:0}
 .bpx-player-dm-input {border:0;padding:0;background:none}
 .bpx-player-dm-switch,.bpx-player-dm-setting {width:24px;height:24px;margin-right:12px}
 .bpx-player-dm-btn-send {min-width:62px;display:flex}
 .bpx-player-dm-btn-send.bui-disabled {pointer-events:none}
 </style><div class="bpx-player-sending-area"><div class="bpx-player-sending-bar">
 <div class="bpx-player-video-info"><span class="bpx-player-video-info-online-num">1080</span> 人正在看</div>
 <div class="bpx-player-dm-root"><div class="bpx-player-dm-switch">弹</div><div class="bpx-player-dm-setting">设</div>
 <div class="bpx-player-video-inputbar"><div class="bpx-player-video-inputbar-wrap">
 <div class="bpx-player-dm-wrap">请先 <a href="#login">登录</a> 或 <a href="#register">注册</a></div>
 <input class="bpx-player-dm-input" style="display:none" placeholder="发一条友善的弹幕">
 <div class="bpx-player-dm-hint"><a href="#help">弹幕礼仪</a></div>
 </div><div class="bpx-player-dm-btn-send bui-disabled"><div class="bui-area bui-button-blue">发送</div></div>
 </div></div></div></div>"""
RESULTS = []
PANEL = '#btr-slate-palette'
SHEET = PANEL + ' dialog[open]'


def ok(label):
    RESULTS.append({'test': label, 'passed': True})
    print('PASS', label, flush=True)


def serve(route):
    if route.request.resource_type == 'document':
        return route.fulfill(content_type='text/html; charset=utf-8', body=PAGE)
    route.fulfill(content_type='application/json', body='{"code":0,"data":{}}',
                  headers={'Access-Control-Allow-Origin': '*'})


def inspect_ui(ctx, page):
    # Exercise the installed isolated-world UI, including notifications with
    # actions. No test globals are shipped and nothing is exposed to the page.
    cdp = ctx.new_cdp_session(page)
    contexts = []
    cdp.on('Runtime.executionContextCreated', lambda e: contexts.append(e['context']))
    cdp.send('Runtime.enable')
    for world in contexts:
        if world.get('auxData', {}).get('isDefault'):
            continue
        settings = {'contextId': world['id'], 'returnByValue': True, 'awaitPromise': True}

        def evaluate(code):
            r = cdp.send('Runtime.evaluate', {**settings, 'expression': code})
            assert 'exceptionDetails' not in r, r.get('exceptionDetails')
            return r['result'].get('value')

        if evaluate('!!globalThis.__BTR_UI__?.effects?.island'):
            return evaluate
    raise AssertionError('the active extension has no material controller')


with sync_playwright() as pw, tempfile.TemporaryDirectory() as profile:
    binary = os.environ.get('CHROMIUM_PATH')
    ctx = pw.chromium.launch_persistent_context(profile, headless=True, locale='zh-CN',
        channel=None if binary else 'chromium', executable_path=binary or None,
        viewport={'width': 1440, 'height': 920}, args=[
            f'--disable-extensions-except={ROOT}', f'--load-extension={ROOT}',
            '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'])
    try:
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')

        def configure(**settings):
            sw.evaluate('s=>chrome.storage.sync.set(s)', settings)

        configure(homeModeChosen=True, studioNoticeSeen=True, statsEnabled=False, focusEnabled=False,
                  sbEnabled=False, enabled=False, quickFab=False, uiTheme='light', aiEnabled=False)
        sw.evaluate('()=>chrome.storage.local.set({flowQuickTipSeen:true})')
        ctx.route('https://**/*', serve)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and
                m.location.get('url', '').startswith('chrome-extension://') else None)
        page.set_default_timeout(5000)
        page.goto(SEARCH)
        doc, origin, field = page.locator('html'), page.locator('#origin'), page.locator('#query')
        dlg, entry = page.locator(SHEET), page.locator(SHEET + ' input')
        expect(doc).to_have_attribute('data-btr-surface', 'search')
        expect(page.locator('#btr-dock-lens')).to_have_count(1)
        # r15: slate-material.js also adopts its interaction sheet (press feedback, list-page hand-over) at idle while 场记 is on.
        page.wait_for_timeout(1500)
        initial = page.evaluate('document.adoptedStyleSheets.length')
        assert initial == 3
        ok('search loads the shared and browse sheets, plus the material interaction sheet, with one lens')

        field.focus()
        page.keyboard.press('/')
        expect(field).to_have_value('/')
        expect(dlg).to_have_count(0)
        origin.focus()
        page.evaluate("""()=>dispatchEvent(new KeyboardEvent('keydown',{key:'/',bubbles:true,isComposing:true}))""")
        expect(dlg).to_have_count(0)
        ok('text fields and IME composition keep their keystrokes')

        page.keyboard.press('/')
        expect(entry).to_be_focused()
        page.keyboard.press('Tab')
        expect(page.locator(SHEET + ' [aria-checked=true]')).to_be_focused()
        page.keyboard.press('Shift+Tab')
        expect(entry).to_be_focused()
        page.keyboard.press('ArrowDown')
        expect(entry).to_have_attribute('aria-activedescendant', 'btr-pal-1')
        page.keyboard.press('Escape')
        expect(dlg).to_have_count(0)
        expect(origin).to_be_focused()
        ok('first-use keyboard loading, local focus loop, selection, escape and focus restoration')

        page.keyboard.press('Control+k')
        expect(entry).to_be_focused()
        page.mouse.click(14, 410)
        expect(dlg).to_have_count(0)
        assert not page.evaluate('window.clicks')
        expect(origin).to_be_focused()
        ok('scrim outside the panel intercepts the click and closes it')

        page.keyboard.press('/')
        expect(entry).to_be_focused()
        page.keyboard.press('Escape')
        page.wait_for_timeout(55)
        page.keyboard.press('Control+k')
        page.wait_for_timeout(475)
        expect(dlg).to_have_count(1)
        expect(entry).to_be_focused()
        assert page.locator(PANEL).count() == 1
        grip = page.locator(SHEET + ' .grip').bounding_box()
        x, y = grip['x']+grip['width']/2, grip['y']+8
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y-38, steps=6)
        page.mouse.up()
        page.wait_for_timeout(460)
        expect(dlg).to_be_visible()
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y+110, steps=8)
        page.mouse.up()
        expect(dlg).to_have_count(0)
        expect(origin).to_be_focused()
        ok('interrupted close reuses the sheet, upward drag springs back, downward drag dismisses')

        page.keyboard.press('/')
        expect(entry).to_be_focused()
        page.wait_for_timeout(475)
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y+29, steps=6)
        page.keyboard.press('Escape')
        page.mouse.up()
        expect(dlg).to_have_count(0)
        page.keyboard.press('/')
        expect(entry).to_be_focused()
        page.wait_for_timeout(455)
        assert dlg.evaluate('e=>!e.style.transform && !e.style.opacity')
        assert page.locator('main').evaluate('e=>+getComputedStyle(e).scale<1')
        height = dlg.evaluate('e=>e.offsetHeight')
        entry.fill('杭州')
        page.wait_for_timeout(350)
        assert 0 < dlg.evaluate('e=>e.offsetHeight') < height
        dlg.evaluate('e=>e.parentElement.hidePopover()')
        expect(dlg).to_have_count(0)
        page.wait_for_function("getComputedStyle(document.querySelector('main')).scale==='none'")
        expect(origin).to_be_focused()
        ok('Escape releases a drag, the sheet follows results, external dismissal restores background scale')

        inspect = inspect_ui(ctx, page)
        # An updated browser shortcut must replace the hint, not the option
        # holding the active descendant or every result in the list.
        inspect("""globalThis.savedQuick = globalThis.__BTR_QUICK__;
          globalThis.__BTR_QUICK__ = {...savedQuick, shortcut:'Alt+Y'}; true""")
        page.keyboard.press('/')
        expect(entry).to_be_focused()
        entry.fill('打开快捷面板')
        option = page.locator(SHEET + ' .row[aria-selected=true]')
        expect(option.locator('.hint')).to_have_text('Alt+Y')
        first = option.element_handle()
        ident = entry.get_attribute('aria-activedescendant')
        for shortcut in ['Ctrl+U', '']:
            inspect("globalThis.__BTR_QUICK__.shortcut = " + json.dumps(shortcut))
            entry.dispatch_event('input')
            assert first.evaluate('e=>e.isConnected')
            expect(entry).to_have_attribute('aria-activedescendant', ident)
            expect(entry).to_be_focused()
            expect(option.locator('.hint')).to_have_text(shortcut)
        expect(option.locator('.return')).to_be_visible()
        inspect('globalThis.__BTR_QUICK__ = savedQuick; delete globalThis.savedQuick')
        page.keyboard.press('Escape')
        expect(dlg).to_have_count(0)
        ok('changing or clearing a shortcut preserves the selected command and input focus')
        page.mouse.move(14, 410)
        inspect("""globalThis.notice=__BTR_UI__.toast({kind:'ok',key:'sample',title:'已保存',timeout:1500,
          actions:[{label:'撤销',fn:()=>{}}]}); true""")
        message = page.locator('[data-btr-toast=sample]')
        expect(message.locator('[role=status]')).to_be_visible()
        message.locator('button').first.focus()
        inspect("""notice.update({title:'稍后重试',kind:'error',timeout:160,actions:[{label:'重试',fn:()=>{}}]});true""")
        page.wait_for_timeout(590)
        expect(message.locator('[role=alert]')).to_be_visible()
        expect(message.locator('button').first).to_be_focused()
        origin.focus()
        expect(message).to_have_count(0)
        ok('updating an alert retains its focused action and timeout resumes on focus leaving')

        page.emulate_media(reduced_motion='reduce')
        expect(doc).not_to_have_attribute('data-btr-surface-motion', '')
        page.keyboard.press('/')
        expect(entry).to_be_focused()
        assert not dlg.evaluate('e=>e.getAnimations().some(a=>a.playState==="running")')
        page.keyboard.press('Escape')
        expect(dlg).to_have_count(0)
        page.emulate_media(reduced_motion='no-preference')
        ok('reduced motion opens without a spring or a moving light')

        configure(uiTheme='dark')
        expect(doc).to_have_attribute('data-btr-surface-dark', '')
        configure(slateEnabled=False)
        expect(doc).not_to_have_attribute('data-btr-surface', 'search')
        expect(page.locator('#btr-dock-lens')).to_have_count(0)
        assert page.evaluate('document.adoptedStyleSheets.length') == 0
        configure(slateEnabled=True)
        expect(doc).to_have_attribute('data-btr-surface', 'search')
        assert page.evaluate('document.adoptedStyleSheets.length') == initial
        ok('theme changes and rollback leave no adopted sheet or filter behind')

        page.goto(POPULAR)
        expect(doc).to_have_attribute('data-btr-surface', 'popular')
        page.evaluate("history.pushState({},'','/v/popular/rank/all/')")
        expect(doc).to_have_attribute('data-btr-surface', 'rank')
        page.evaluate("history.pushState({},'','/read/home')")
        expect(doc).to_have_attribute('data-btr-surface', 'article')
        assert page.evaluate('document.adoptedStyleSheets.length') == 3
        page.evaluate("history.pushState({},'','/')")
        expect(doc).not_to_have_attribute('data-btr-surface', 'article')
        assert page.evaluate('document.adoptedStyleSheets.length') == 1  # only the material interaction sheet stays
        ok('same-document navigation swaps browse and reader styles and releases both on home')

        # A resize leaves the old series title's inline width in the native
        # component. The badge belongs to the art and rises above it.
        page.goto('https://www.bilibili.com/bangumi/media/md1/')
        expect(doc).to_have_attribute('data-btr-surface', 'media')
        page.locator('main').evaluate("""el=>{
          document.querySelector('header').id='biliMainHeader';
          // r15: the real series page wraps its bar in .bili-header, whose min-height reserves the capsule's space.
          document.querySelector('header').classList.add('bili-header');
          const content=document.createElement('div');
          content.id='app';
          content.innerHTML='<div class="media-info-wrp" style="min-width:1160px"><div class="media-info-content"><div class="media-info-inner">'
           +'<div class="media-preview" style="position:relative"><span class="tag-exclusive" style="position:absolute;top:-31px">独家</span></div>'
           +'<div class="media-info-r"><div class="media-info-title"><div class="media-info-title-t" style="width:117px">山河新一季</div></div></div>'
           +'</div></div></div><div class="media-tab-detail-wrp"><div class="media-tab-detail-l">剧集</div>'
           +'<div class="media-tab-detail-r"><div class="media-info-card">导演</div></div></div>';
          el.replaceWith(content);
        }""")
        for width in [550, 1079, 1080, 1672, 1440]:
            page.set_viewport_size({'width': width, 'height': 920})
            metrics = page.evaluate("""()=>{
              const n=s=>document.querySelector(s),rect=s=>n(s).getBoundingClientRect();
              const left=rect('.media-tab-detail-l'),right=rect('.media-tab-detail-r');
              const title=n('.media-info-title-t');
              return [document.documentElement.scrollWidth-innerWidth,
                rect('.tag-exclusive').top-rect('.bili-header__bar').bottom,
                title.offsetWidth, Math.round(title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight)),
                right.y>=left.bottom,right.x>=left.right];
            }""")
            assert metrics[0] == 0 and metrics[1] >= 16 and metrics[2] > 117, (width, metrics)
            assert metrics[3:] == [1, width < 1080, width >= 1080], (width, metrics)
        ok('series details restore a narrowed title, clear the top bar and stack secondary content at 1079px')

        page.goto(EPISODE)
        expect(doc).to_have_attribute('data-btr-surface', 'episode')
        expect(page.locator('#btr-dock-lens')).to_have_count(1)
        origin.focus()
        page.keyboard.press('/')
        entry.fill('电影模式')
        expect(page.locator(SHEET + ' .row[aria-selected=true] b')).to_have_text('进入影院模式')
        page.evaluate("document.querySelector('.bpx-player-ctrl-wide').addEventListener('click',()=>++window.clicks)")
        page.keyboard.down('Enter')
        page.keyboard.down('Enter')
        page.keyboard.up('Enter')
        expect(page.locator('.bpx-player-container')).to_have_attribute('data-screen', 'wide')
        expect(dlg).to_have_count(0)
        assert page.evaluate('window.clicks') == 1
        ok('an episode can enter cinema with a held Enter and exactly one native button click')
        player = page.locator('.bpx-player-container')
        player.evaluate("(n,m)=>n.insertAdjacentHTML('beforeend',m)", DM)
        area = player.locator('.bpx-player-sending-area')
        well = player.locator('.bpx-player-video-inputbar')
        send = player.locator('.bpx-player-dm-btn-send')
        dm = player.locator('.bpx-player-dm-input')
        hits = """n=>{const r=n.getBoundingClientRect();return n.contains(
            document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))}"""
        for width in [1440, 768]:
            page.set_viewport_size({'width':width,'height':920})
            area.scroll_into_view_if_needed()
            a, b = area.bounding_box(), well.bounding_box()
            assert a['height'] == 46 and b['height'] == 36 and b['y']-a['y'] == 17, (a, b)
            assert b['width'] <= min(640,max(416,width*.36))+.1
            assert abs(b['x']+b['width']-a['x']-a['width']+2) < .25
            for el in [area, player.locator('.bpx-player-sending-bar')]:
                expect(el).to_have_css('background-color', 'rgba(0, 0, 0, 0)')
            for el in area.locator('a,.bpx-player-dm-switch,.bpx-player-dm-setting').all():
                assert el.evaluate(hits)
            assert not send.evaluate(hits)
        ok('danmaku leaves a transparent 17px gap in a 46px player slot with usable native links and switches')
        page.evaluate("window.dispatchEvent(new Event('btr-studio-change'))")
        number = area.locator('.bpx-player-video-info-online-num')
        expect(number).to_have_css('font-weight', '600')
        switch = area.locator('.bpx-player-dm-switch')
        previous, digits = switch.bounding_box(), number.bounding_box()
        for text in ['999', '1,000', '1,012', '99,999', '9', '1080']:
            values = number.evaluate("""async(n,t)=>{
              n.textContent=t;
              await new Promise(r=>queueMicrotask(r));
              const overlay=n.querySelector('[aria-hidden=true]');
              return [n.textContent, !!overlay, overlay&&getComputedStyle(overlay).pointerEvents];
            }""", text)
            assert values == [text, True, 'none'], values
            assert number.bounding_box() == digits and switch.bounding_box() == previous and well.bounding_box() == b
        expect(number.locator('[aria-hidden]')).to_have_count(0)
        assert number.evaluate('n=>!n.style.webkitTextFillColor && !n.style.position')
        old_scroll = page.evaluate('scrollY')
        page.evaluate("scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})")
        page.wait_for_timeout(120)
        assert number.bounding_box()['y'] < 0
        assert number.evaluate("""async n=>{n.textContent='2,004';await Promise.resolve();return !n.childElementCount}""")
        page.evaluate("y=>scrollTo({top:y,behavior:'instant'})", old_scroll)
        page.wait_for_timeout(120)
        assert number.evaluate("""async n=>{n.textContent='2,005';await Promise.resolve();return !!n.childElementCount}""")
        page.emulate_media(reduced_motion='reduce')
        page.wait_for_timeout(65)
        assert number.evaluate("""async n=>{n.textContent='12';await Promise.resolve();
          return n.childElementCount===0 && n.textContent==='12'}""")
        page.emulate_media(reduced_motion='no-preference')
        ok('late audience counts stay selectable and aligned across carries, suspend offscreen and respect reduced motion')
        player.evaluate("""n=>{
          n.dataset.screen='normal';
          n.querySelector('.bpx-player-dm-wrap').style.display='none';
          n.querySelector('.bpx-player-dm-input').style.display='';
          n.querySelector('.bpx-player-dm-btn-send').classList.remove('bui-disabled');
        }""")
        shadow_at_rest = well.evaluate("n=>getComputedStyle(n).boxShadow")
        dm.click()
        dm.fill('试试')
        page.keyboard.press('/')
        expect(dm).to_have_value('试试/')
        expect(dlg).to_have_count(0)
        page.wait_for_timeout(330)
        assert well.bounding_box() == b and well.evaluate('n=>getComputedStyle(n).boxShadow') != shadow_at_rest
        assert send.evaluate(hits) and dm.evaluate(hits)
        page.emulate_media(contrast='more')
        expect(well).to_have_css('outline-style','solid')
        page.emulate_media(contrast='no-preference')
        for state in ['mini','web','full']:
            player.evaluate('(e,s)=>e.dataset.screen=s', state)
            expect(area).to_have_css('background-color','rgb(255, 255, 255)')
        player.evaluate("e=>e.dataset.screen='normal'")
        configure(slateEnabled=False)
        expect(doc).not_to_have_attribute('data-btr-surface', 'episode')
        expect(area).to_have_css('background-color','rgb(255, 255, 255)')
        ok('danmaku typing, focus, contrast, mini player, fullscreen and disabling the design preserve native behavior')
        # A look tried on in the palette dresses the whole page while its row is selected, and leaves with it.
        configure(slateEnabled=True, uiTheme='light')
        looks = ctx.new_page()
        looks.on('pageerror', lambda error: errors.append(str(error)))
        looks.emulate_media(color_scheme='light')
        looks.goto(SEARCH)
        expect(looks.locator('html')).to_have_attribute('data-btr-surface', 'search')
        looks.wait_for_timeout(1200)
        dark = lambda: looks.evaluate("[document.documentElement.classList.contains('bili_dark'), document.documentElement.hasAttribute('data-btr-surface-dark')]")
        assert dark() == [False, False], dark()
        looks.locator('#origin').focus()
        looks.keyboard.press('/')
        looks.locator(SHEET + ' input').fill('深色')
        expect(looks.locator(SHEET + ' [role=option][aria-selected=true]')).to_contain_text('切换到深色')
        looks.wait_for_timeout(500)
        assert dark() == [True, True], ('the page keeps the look while the row is selected', dark())
        looks.keyboard.press('Escape')
        expect(looks.locator(SHEET)).to_have_count(0)
        looks.wait_for_timeout(300)
        assert dark() == [False, False], ('and gives it back', dark())
        looks.close()
        ok('a look previewed in the palette is worn by the whole page and taken back on Escape')
        assert not errors, errors
        ok('no unhandled JavaScript errors')
    finally:
        ctx.close()
(ROOT/'tests/browser-slate-experience-results.json').write_text(json.dumps({'results':RESULTS},ensure_ascii=False))
print('TOTAL',len(RESULTS))
