"""Installed MV3 tests for the 2.9.0 player tweaks, the new clean rules and the comment-region observer.
Fresh profile, headless. Bilibili pages are local fixtures shaped like the live bpx player (checked against
the site in 2026-12): no account, no network. The fixture player behaves like B 站's: 播完暂停 stops, a list
switches parts at once, anything else counts down to a recommended video behind a 取消连播 button.
"""
import base64, json, os, pathlib, struct, tempfile
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
results = []
def ok(name):
    results.append({'test': name, 'passed': True}); print('PASS', name, flush=True)

PLAYER = '''<!doctype html><html><body style="margin:0">
<div class="bili-header"><div class="left-entry">
 <div class="v-popover-wrap left-entry__item home-page-panel-entry"><a class="left-entry__item-trigger" href="//www.bilibili.com">首页</a><div class="v-popover"><a href="//www.bilibili.com/match/home/">赛事库</a></div></div>
 <div class="v-popover-wrap left-entry__item game-download-notify-entry-wrap"><div class="v-popover-wrap game-entry-popover-wrap"><a class="left-entry__item-trigger" href="//game.bilibili.com/platform">游戏中心</a></div></div>
 <div class="v-popover-wrap left-entry__item" id="mall"><a class="left-entry__item-trigger" href="//show.bilibili.com/platform/home.html?msource=pc_web">会员购</a></div>
 <div class="left-entry__item left-loc-entry"><a class="loc-entry">活动</a></div>
 <div class="v-popover-wrap left-entry__item" id="download"><a class="left-entry__item-trigger" href="//app.bilibili.com/">下载客户端</a></div></div>
 <form id="nav-searchform"><input class="nav-search-input" placeholder="默认搜索词"></form><div class="search-panel"><div class="histories">历史</div><div class="trending">热搜</div></div>
 <div class="right-entry"><div class="right-entry__item"><a class="right-entry__item-trigger"><div class="trigger-icon-wrap"><div class="red-num">9</div>消息</div></a></div></div></div>
<div id="bilibili-player"><div class="bpx-player-container" data-screen="normal" style="width:800px;height:450px;position:relative">
 <div class="bpx-player-video-area" style="position:relative;width:100%;height:100%">
  <div class="bpx-player-video-perch"><div class="bpx-player-video-wrap"><video></video></div></div>
  <div class="bpx-player-cmd-dm-wrap"><div class="bpx-player-cmd-dm-inside"><div class="bili-danmaku-x-guide">三连</div></div></div>
  <div class="bpx-player-ending-wrap"><div class="bpx-player-ending-content"><div class="bpx-player-ending-functions"><div class="bpx-player-ending-functions-electric">充电</div><div class="bpx-player-ending-functions-btn">重播</div></div>
   <div class="bpx-player-ending-related"><a class="bpx-player-ending-related-item"><div class="bpx-player-ending-related-item-cover"><div class="bpx-player-ending-related-item-cancel" style="display: none;">取消连播</div></div></a></div></div></div>
  <div class="bpx-player-control-wrap"><div class="bpx-player-control-bottom-right"></div><div class="bpx-player-ctrl-btn bpx-player-ctrl-wide">宽</div><div class="bpx-player-ctrl-btn bpx-player-ctrl-web">网</div>
   <div class="bpx-player-ctrl-btn bpx-player-ctrl-playbackrate"><div class="bpx-player-ctrl-playbackrate-result">倍速</div><ul class="bpx-player-ctrl-playbackrate-menu">__RATES__</ul></div>
   <div class="bpx-player-ctrl-setting-handoff-content"><label><input type="radio" class="bui-radio-input" value="0" name="handoff" checked>自动切集</label><label><input type="radio" class="bui-radio-input" value="2" name="handoff">播完暂停</label></div></div>
 </div></div></div>
<div class="right-container">__POD__<div class="recommend-list-v1">相关推荐</div></div>
<div id="commentapp"><bili-comments></bili-comments></div>
<script>
const v=document.querySelector('video'),box=document.querySelector('.bpx-player-container'),cancel=document.querySelector('.bpx-player-ending-related-item-cancel');
let timer=0;window.jumped=0;window.cancelled=0;
for(const mode of ['wide','web'])document.querySelector('.bpx-player-ctrl-'+mode).onclick=()=>{box.dataset.screen=box.dataset.screen===mode?'normal':mode;};
cancel.onclick=e=>{e.stopPropagation();clearTimeout(timer);cancel.style.display='none';window.cancelled++;};
// The first load is a real one (a silent WAV), so readyState is true in the extension's world too; later ones replay what the player does between videos.
window.load=async()=>{if(!v.currentSrc){v.src='__WAV__';await new Promise(r=>v.addEventListener('loadeddata',r,{once:true}));}
 v.dispatchEvent(new Event('emptied'));v.playbackRate=1;v.dispatchEvent(new Event('loadstart'));v.dispatchEvent(new Event('loadedmetadata'));v.dispatchEvent(new Event('playing'));};
// B 站's speed menu: one handler for the list that reads data-value, and a ratechange that marks the current speed over every item.
const rates=document.querySelector('.bpx-player-ctrl-playbackrate');rates.onclick=e=>{if(e.target.tagName==='LI')v.playbackRate=+e.target.dataset.value;};
v.addEventListener('ratechange',()=>rates.querySelectorAll('li').forEach(li=>li.classList.toggle('bpx-state-active',+li.dataset.value===v.playbackRate)));
// Its held →: 300 ms, its own hint, 2x, ↑ ↓ for itself, and the old speed back on release.
let fast=null,hold=0,was=1;window.arrows=0;
addEventListener('keydown',e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown')window.arrows++;if(e.key!=='ArrowRight'||hold)return;hold=setTimeout(()=>{
 if(!fast){fast=document.createElement('div');fast.className='bpx-player-three-playrate-hint';fast.textContent='倍速播放中';document.querySelector('.bpx-player-video-area').append(fast);}fast.style.display='';was=v.playbackRate;v.playbackRate=2;},300);});
addEventListener('keyup',e=>{if(e.key!=='ArrowRight')return;clearTimeout(hold);hold=0;if(fast&&fast.style.display===''){fast.style.display='none';v.playbackRate=was;}});
window.finish=inList=>{v.dispatchEvent(new Event('ended'));if(document.querySelector('.bui-radio-input:checked').value==='2')return;if(inList){window.jumped++;return;}
 cancel.style.display='';timer=setTimeout(()=>{cancel.style.display='none';window.jumped++;},1000);};
// Today's comment action bar: #pubdate sits directly in the shadow root.
class Actions extends HTMLElement{get data(){return this.d;}set data(x){this.d=x;this.update();}update(){if(!this.shadowRoot)this.attachShadow({mode:'open'}).innerHTML='<div id="pubdate">今天</div><div id="like"><button>赞</button></div>';}}
customElements.define('bili-comment-action-buttons-renderer',Actions);
const comments=document.querySelector('bili-comments').attachShadow({mode:'open'});window.actions=document.createElement('bili-comment-action-buttons-renderer');
window.mountComments=()=>{comments.append(actions);actions.data={reply_control:{location:'IP属地：北京'}};};
</script></body></html>'''
WAV = b'RIFF' + struct.pack('<I', 36 + 8000) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 8000, 8000, 1, 8) + b'data' + struct.pack('<I', 8000) + b'\x80' * 8000
PLAYER = PLAYER.replace('__WAV__', 'data:audio/wav;base64,' + base64.b64encode(WAV).decode())
PLAYER = PLAYER.replace('__RATES__', ''.join(f'<li class="bpx-player-ctrl-playbackrate-menu-item" data-value="{v}">{v if "." in v else v + ".0"}x</li>' for v in ('2', '1.5', '1.25', '1', '0.75', '0.5')))
PLAIN = '<!doctype html><html><body><main>页面</main></body></html>'
# Records which nodes comment-location.js is observing (its own frames show up in the call stack).
AUDIT = r'''(()=>{const N=window.MutationObserver,log=window.__moLog=[];let id=0;window.MutationObserver=class extends N{constructor(cb){super(cb);this.__id=++id;}
 observe(t,o){if((new Error().stack||'').includes('comment-location.js'))log.push({id:this.__id,op:'observe',target:t===document?'document':t.nodeType===11?'shadow':t.localName+(t.id?'#'+t.id:'')});return super.observe(t,o);}
 disconnect(){if((new Error().stack||'').includes('comment-location.js'))log.push({id:this.__id,op:'disconnect'});return super.disconnect();}};})()'''
ACTIVE = "(()=>{const live=new Map();for(const e of window.__moLog||[]){if(e.op==='observe'){const a=live.get(e.id)||[];a.push(e.target);live.set(e.id,a);}else live.delete(e.id);}return [...live.values()].flat().sort()})()"
STATE = "({rate:document.querySelector('video').playbackRate,screen:document.querySelector('.bpx-player-container').dataset.screen,handoff:document.querySelector('.bui-radio-input:checked').value,mark:localStorage.getItem('btr-autoplay-handoff'),jumped,cancelled,hint:(document.querySelector('[data-btr-toast=player-tweaks]')?.shadowRoot.querySelector('.root')?.textContent||'')})"

with sync_playwright() as p, tempfile.TemporaryDirectory() as profile:
    exe = os.environ.get('CHROMIUM_PATH') or None
    ctx = p.chromium.launch_persistent_context(profile, executable_path=exe, channel=None if exe else 'chromium', headless=True,
        args=[f'--disable-extensions-except={ROOT}', f'--load-extension={ROOT}'], viewport={'width':1280, 'height':900})
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    sw.evaluate('s=>chrome.storage.sync.set(s)', {'enabled':False, 'sbEnabled':False, 'statsEnabled':False, 'focusEnabled':False, 'quickFab':False, 'homeModeChosen':True})
    def cfg(**kw): sw.evaluate('s=>chrome.storage.sync.set(s)', kw)
    def route(r):
        url = r.request.url
        if r.request.resource_type != 'document': return r.fulfill(content_type='application/json', body='{"code":0,"data":{}}')
        if '/video/' in url: return r.fulfill(content_type='text/html; charset=utf-8', body=PLAYER.replace('__POD__', '<div class="video-pod">合集</div>' if 'BV1list' in url else ''))
        r.fulfill(content_type='text/html; charset=utf-8', body=PLAIN)
    ctx.route('https://**/*', route)
    ctx.add_init_script(AUDIT)
    errors = []
    def open_(url):
        page = ctx.new_page(); page.on('pageerror', lambda e: errors.append(str(e))); page.goto(url)
        page.wait_for_function("document.documentElement.hasAttribute('data-btr-comment-location')"); page.wait_for_timeout(500); return page
    def hud(page):
        """The 灵动控制岛 pill (a closed shadow root, so read through DevTools): what it shows, or None while it is away."""
        cdp = ctx.new_cdp_session(page); found = []
        def walk(n):
            a = dict(zip(n.get('attributes', [])[::2], n.get('attributes', [])[1::2]))
            if n.get('localName') == 'div' and a.get('class') == 'hud': found.append((a, n))
            for c in n.get('children', []) + n.get('shadowRoots', []): walk(c)
        def text(n, cls):
            for c in n.get('children', []):
                a = dict(zip(c.get('attributes', [])[::2], c.get('attributes', [])[1::2]))
                if cls in a.get('class', '').split(): return ''.join(x.get('nodeValue', '') for x in c.get('children', []))
                t = text(c, cls)
                if t is not None: return t
        walk(cdp.send('DOM.getDocument', {'depth': -1, 'pierce': True})['root']); cdp.detach()
        assert len(found) <= 1, 'one pill at most'
        if not found or 'data-on' not in found[0][0]: return None
        return found[0][0]['data-kind'], text(found[0][1], 'n'), 'data-hold' in found[0][0]
    def until(fn, want, ms=4000):
        for _ in range(ms // 50):
            got = fn()
            if got == want: return
            page.wait_for_timeout(50)
        raise AssertionError(f'{got!r}, not {want!r}')
    def ended(page, in_list=False):
        page.evaluate('x=>finish(x)', in_list); page.wait_for_timeout(1500); return page.evaluate(STATE)
    SINGLE, LIST = 'https://www.bilibili.com/video/BV1xx411c7mD/', 'https://www.bilibili.com/zh-Hans/video/BV1list00000/'

    # ---------- autoplay ----------
    page = open_(SINGLE); page.evaluate('load()')
    s = ended(page); assert s['jumped'] == 1 and s['cancelled'] == 0 and s['handoff'] == '0', s
    ok('自动连播「跟随 B 站」：不取消倒计时，不动播放方式')
    cfg(autoplayMode='listOnly'); page.wait_for_timeout(300)
    s = ended(page); assert s['jumped'] == 1 and s['cancelled'] == 1 and s['handoff'] == '0' and '不自动播下一个' in s['hint'], s
    s = ended(page, True); assert s['jumped'] == 2 and s['cancelled'] == 1, s
    ok('「只连播合集」：推荐视频的倒计时被取消并提示，列表内切集不受影响')
    cfg(cleanVideoEndWall=True); page.wait_for_function("getComputedStyle(document.querySelector('.bpx-player-ending-related')).display==='none'")
    s = ended(page); assert s['jumped'] == 2 and s['cancelled'] == 2, s
    ok('推荐墙被净化规则隐藏时，藏在里面的「取消连播」照样被点到')
    cfg(autoplayMode='off', cleanVideoEndWall=False); page.wait_for_function("document.querySelector('.bui-radio-input:checked').value==='2'")
    s = ended(page); assert s['jumped'] == 2 and s['mark'] == '0', s
    s = ended(page, True); assert s['jumped'] == 2, s
    ok('「播完就停」：用播放器自己的「播完暂停」，分 P / 合集也不再切集，并记下原来的选择')
    cfg(autoplayMode='native'); page.wait_for_function("document.querySelector('.bui-radio-input:checked').value==='0'&&localStorage.getItem('btr-autoplay-handoff')===null")
    s = ended(page, True); assert s['jumped'] == 3, s
    ok('切回「跟随 B 站」：播放方式恢复原值，标记清除')
    cfg(autoplayStopAtListEnd=True); page.wait_for_timeout(300)
    s = ended(page); assert s['jumped'] == 4 and s['cancelled'] == 2, s
    page.close(); page = open_(LIST); page.evaluate('load()')
    s = ended(page); assert s['jumped'] == 0 and s['cancelled'] == 1, s
    s = ended(page, True); assert s['jumped'] == 1, s
    ok('「播完列表就停」只在有分 P / 合集的页面取消列表末尾的倒计时（含语言前缀路径），普通视频照常连播')
    cfg(autoplayStopAtListEnd=False)

    # ---------- playback speed ----------
    local = lambda: sw.evaluate("chrome.storage.local.get('speedLast').then(v=>v.speedLast??null)")
    cfg(speedRemember=True); page.wait_for_timeout(1300)
    page.evaluate("document.querySelector('video').playbackRate=1.5"); page.wait_for_function("document.querySelector('video').playbackRate===1.5"); page.wait_for_timeout(700)
    assert local() == 1.5, local()
    page.evaluate('load()'); page.wait_for_function("document.querySelector('video').playbackRate===1.5&&(document.querySelector('[data-btr-toast=player-tweaks]')?.shadowRoot.querySelector('.root')?.textContent||'').includes('已恢复上次的倍速')")
    page.wait_for_timeout(600); assert local() == 1.5, local()
    ok('记忆倍速：手动改的倍速被记住；换视频时播放器重置为 1x 后恢复，重置本身不会覆盖记忆')
    page.close(); page = open_(SINGLE); page.evaluate('load()'); page.wait_for_function("document.querySelector('video').playbackRate===1.5")
    ok('新打开的视频页从记住的倍速开始')
    cfg(speedSteps=True); page.wait_for_timeout(1300); page.locator('#bilibili-player').click(position={'x': 300, 'y': 60})
    page.keyboard.press('Shift+Period'); until(lambda: hud(page), ('speed', '1.75', False)); assert page.evaluate(STATE)['rate'] == 1.75
    assert '1.75' not in page.evaluate("document.querySelector('[data-btr-toast=player-tweaks]')?.shadowRoot.querySelector('.root')?.textContent||''"), 'the pill says it, so no second hint'
    until(lambda: hud(page), None)
    for _ in range(12): page.keyboard.press('Shift+Period')
    assert page.evaluate(STATE)['rate'] == 4
    for _ in range(20): page.keyboard.press('Shift+Comma')
    assert page.evaluate(STATE)['rate'] == 0.25
    page.locator('.nav-search-input').click(); page.keyboard.press('Shift+Comma'); page.keyboard.press('Shift+Period')
    assert page.evaluate(STATE)['rate'] == 0.25 and page.locator('.nav-search-input').input_value() == '<>'
    page.wait_for_timeout(600); assert local() == 0.25, local()
    ok('Shift+> / Shift+< 每次 0.25，停在 0.25–4，只有一枚倍速胶囊，随后自己收起；在输入框里打字不受影响')
    cfg(speedSteps=False, sceneStudySpeed=2); sw.evaluate("chrome.storage.local.set({speedLast:1.25})"); page.wait_for_timeout(400)
    page.locator('#bilibili-player').click(position={'x': 300, 'y': 60}); page.keyboard.press('Shift+Period'); page.wait_for_timeout(200); assert page.evaluate(STATE)['rate'] == 0.25
    page.evaluate('load()'); page.wait_for_function("document.querySelector('video').playbackRate===1.25")
    cfg(sceneMode='study'); page.wait_for_function("document.querySelector('video').playbackRate===2&&(document.querySelector('[data-btr-toast=player-tweaks]')?.shadowRoot.querySelector('.root')?.textContent||'').includes('学习模式')")
    page.wait_for_timeout(1200); page.evaluate("document.querySelector('video').playbackRate=3"); page.wait_for_timeout(700); assert local() == 1.25, local()
    page.evaluate('load()'); page.wait_for_function("document.querySelector('video').playbackRate===2")
    cfg(sceneMode='normal'); page.wait_for_function("document.querySelector('video').playbackRate===1.25")
    ok('学习模式默认倍速：进入即应用、新视频沿用、其间的改动不进记忆；退出回到原来的倍速；快捷键关闭后按键无效')
    cfg(speedRemember=False, sceneStudySpeed=0)

    # ---------- holding →, and faster speeds in B 站's menu ----------
    rate = lambda: page.evaluate(STATE)['rate']
    native = lambda: page.evaluate("(()=>{const n=document.querySelector('.bpx-player-three-playrate-hint');return !!n&&n.getClientRects().length>0})()")
    page.close(); page = open_(SINGLE); page.evaluate('load()'); page.wait_for_timeout(4200)
    until(lambda: page.evaluate("!!document.getElementById('btr-hud-quiet-css')"), True)
    page.locator('#bilibili-player').click(position={'x': 300, 'y': 60})
    cfg(speedRemember=True); sw.evaluate("chrome.storage.local.set({speedLast:1})"); page.wait_for_timeout(300)
    page.keyboard.down('ArrowRight'); until(lambda: hud(page), ('speed', '3.0', True)); assert rate() == 3 and not native(), (rate(), native())
    page.wait_for_timeout(1600); assert hud(page) == ('speed', '3.0', True), 'stays while the key is held'
    page.evaluate("for (const t of ['waiting', 'canplay', 'playing']) document.querySelector('video').dispatchEvent(new Event(t))"); page.wait_for_timeout(200)
    assert rate() == 3, f'a stall under the held key keeps the held speed: {rate()}'
    page.keyboard.press('ArrowUp'); until(lambda: hud(page), ('speed', '4.0', True)); page.keyboard.press('ArrowUp'); page.wait_for_timeout(150); assert rate() == 4
    for want in ('3.0', '2.5'): page.keyboard.press('ArrowDown'); until(lambda: hud(page), ('speed', want, True))
    assert rate() == 2.5 and page.evaluate('arrows') == 0
    page.keyboard.up('ArrowRight'); until(rate, 1); until(lambda: hud(page), None, 500)
    page.wait_for_timeout(500); assert hud(page) is None and local() == 1, 'the old speed coming back is no news, and the held one is not remembered'
    page.keyboard.down('ArrowRight'); until(lambda: hud(page), ('speed', '2.5', True)); page.keyboard.up('ArrowRight'); until(rate, 1)
    ok('按住 →：只有一枚胶囊，3 倍起，↑ ↓ 在 1.5–4 之间换档，B 站的提示条不出现；松手立即收起、恢复原速，不写进「记住倍速」')
    cfg(speedHold=0, speedRemember=False); page.wait_for_timeout(300)
    page.keyboard.down('ArrowRight'); until(lambda: hud(page), ('speed', '2.0', True)); page.keyboard.up('ArrowRight'); until(rate, 1)
    page.evaluate("document.querySelector('video').playbackRate=2"); page.wait_for_timeout(100)
    page.keyboard.down('ArrowRight'); until(lambda: hud(page), ('speed', '2.5', True)); page.keyboard.up('ArrowRight'); until(rate, 2)
    cfg(slateHud=False); page.wait_for_timeout(300); page.evaluate("document.querySelector('video').playbackRate=1")
    page.keyboard.down('ArrowRight'); until(native, True); page.keyboard.press('ArrowUp'); assert rate() == 2 and page.evaluate('arrows') == 1 and hud(page) is None; page.keyboard.up('ArrowRight'); until(rate, 1)
    cfg(slateHud=True, speedHold=3); page.wait_for_timeout(300)
    ok('「跟随 B 站」用它的倍速，原本就这么快时再快一档；关掉灵动控制岛，提示条、倍速和 ↑ ↓ 全还给 B 站')
    page.locator('.bpx-player-ctrl-playbackrate').hover(); page.wait_for_timeout(100); page.locator('.bpx-player-ctrl-playbackrate').hover()
    items = page.evaluate("[...document.querySelectorAll('.bpx-player-ctrl-playbackrate-menu-item')].map(n=>n.textContent)")
    assert items == ['4.0x', '3.0x', '2.5x', '2.0x', '1.5x', '1.25x', '1.0x', '0.75x', '0.5x'], items
    page.locator('.bpx-player-ctrl-playbackrate-menu-item[data-value="3"]').click(); until(rate, 3); until(lambda: hud(page), ('speed', '3.0', False))
    assert page.evaluate("[...document.querySelectorAll('.bpx-player-ctrl-playbackrate-menu-item.bpx-state-active')].map(n=>n.textContent)") == ['3.0x']
    until(lambda: hud(page), None); page.wait_for_timeout(400); assert hud(page) is None and rate() == 3
    ok('B 站的倍速菜单多出 2.5x、3.0x、4.0x，点一下走 B 站自己的处理，只加一次；胶囊一秒多后收起，不留在画面上')
    page.evaluate("document.querySelector('video').playbackRate=1")

    # ---------- default player size ----------
    cfg(playerDefaultMode='wide'); page.wait_for_function("document.querySelector('.bpx-player-container').dataset.screen==='wide'")
    page.evaluate("document.querySelector('.bpx-player-ctrl-wide').click()"); page.evaluate('load()'); page.wait_for_timeout(900); assert page.evaluate(STATE)['screen'] == 'normal'
    page.close(); cfg(playerDefaultMode='webfull'); page = open_(SINGLE); page.wait_for_timeout(600); assert page.evaluate(STATE)['screen'] == 'normal'
    page.evaluate('load()'); page.wait_for_function("document.querySelector('.bpx-player-container').dataset.screen==='web'")
    ok('默认宽屏 / 网页全屏：播放器就绪后按一次 B 站自己的按钮；手动退出后本页不再强加')
    cfg(playerDefaultMode='normal')

    # ---------- clean rules ----------
    shown = lambda sel: page.evaluate("s=>getComputedStyle(document.querySelector(s)).display!=='none'", sel)
    for sel in ['.recommend-list-v1', '.bpx-player-cmd-dm-wrap', '.bpx-player-ending-functions-electric', '.trending', '.red-num', '#mall', '.left-loc-entry', '#download', '.game-download-notify-entry-wrap']: assert shown(sel), sel
    cfg(cleanVideoRelated=True, cleanVideoPopups=True, cleanVideoCharge=True, cleanSearchTrending=True, cleanHeaderBadges=True, cleanHeaderEntries=True)
    page.wait_for_function("getComputedStyle(document.querySelector('.recommend-list-v1')).display==='none'")
    for sel in ['.bpx-player-cmd-dm-wrap', '.bpx-player-ending-functions-electric', '.trending', '.red-num', '#mall', '.left-loc-entry', '.game-download-notify-entry-wrap']: assert not shown(sel), sel
    for sel in ['.home-page-panel-entry', '#download', '.histories', '.bpx-player-ending-functions-btn', '#commentapp']: assert shown(sel), sel
    assert page.evaluate("getComputedStyle(document.querySelector('.nav-search-input'),'::placeholder').color") == 'rgba(0, 0, 0, 0)'
    cfg(cleanDownloadEntry=True); page.wait_for_function("getComputedStyle(document.querySelector('#download')).display==='none'")
    page.evaluate("document.querySelector('#download a').removeAttribute('href')"); assert not shown('#download') and shown('.home-page-panel-entry')
    cfg(cleanVideoRelated=False, cleanVideoPopups=False, cleanVideoCharge=False, cleanSearchTrending=False, cleanHeaderBadges=False, cleanHeaderEntries=False, cleanDownloadEntry=False)
    page.wait_for_function("getComputedStyle(document.querySelector('.recommend-list-v1')).display!=='none'"); assert shown('#download') and shown('#mall')
    ok('新净化规则逐项生效、逐项恢复；顶栏入口只按自己的链接匹配，首页频道浮层里的同名链接不受牵连')

    # ---------- 观影工具 ----------
    tool = lambda js: page.evaluate(f"(() => {{ const m = document.querySelector('btr-cinema-menu')?.shadowRoot; return {js}; }})()")
    page.wait_for_function("!!document.querySelector('btr-cinema-tools')", timeout=15000)
    page.locator('.bpx-player-video-area').hover(); page.evaluate("document.querySelector('btr-cinema-tools').shadowRoot.querySelector('button').click()")
    page.wait_for_function("!!document.querySelector('btr-cinema-menu')?.shadowRoot.querySelector('.menu .row')")
    page.evaluate("window.rowAt = document.querySelector('btr-cinema-menu').shadowRoot.querySelector('.menu .row')"); page.wait_for_timeout(2300)
    assert tool("m.querySelector('.menu .row') === rowAt"), 'the rows are left alone while they say the same'
    tool("[...m.querySelectorAll('.row')].find(r => r.textContent.includes('记下此刻')).click()"); page.wait_for_timeout(100)
    page.keyboard.type('退潮'); page.wait_for_timeout(2300); page.keyboard.type('以后')
    assert tool("m.querySelector('.note input').value") == '退潮以后' and tool("m.activeElement === m.querySelector('.note input')"), tool("m.querySelector('.note input')?.value")
    page.keyboard.press('Enter'); page.wait_for_function("document.querySelector('btr-cinema-menu').shadowRoot.querySelector('.list .m i')?.textContent === '退潮以后'"); page.keyboard.press('Escape')
    ok('观影工具：菜单开着时每秒只走时钟，写备注时文字和光标都在')

    # ---------- comment regions ----------
    assert page.evaluate(ACTIVE) == ['div#commentapp', 'html', 'shadow'], page.evaluate(ACTIVE)
    page.evaluate('mountComments()'); page.wait_for_function("actions.shadowRoot.querySelector('#pubdate').nextElementSibling?.textContent==='IP属地：北京'")
    page.evaluate("for(let i=0;i<200;i++){const n=document.createElement('i');document.body.append(n);n.remove();}"); page.wait_for_timeout(400)
    assert 'document' not in page.evaluate(ACTIVE), page.evaluate(ACTIVE)
    ok('评论属地：找到评论区后不再观察整个页面，只看评论容器和组件自身；现行操作栏结构（#pubdate 直接在 shadow root 下）能显示属地')
    cfg(commentLocation=False); page.wait_for_function("!actions.shadowRoot.querySelector('.btr-comment-location')"); assert page.evaluate(ACTIVE) == ['html']
    cfg(commentLocation=True); page.wait_for_function("!!actions.shadowRoot.querySelector('.btr-comment-location')")
    # The homepage has no comments and its manifest entry leaves comment-location out (WP-4).
    home = ctx.new_page(); home.on('pageerror', lambda e: errors.append(str(e))); home.goto('https://www.bilibili.com/'); home.wait_for_timeout(800)
    assert home.evaluate('typeof window.__BTR_COMMENT_LOCATION__') == 'undefined'
    # Another page without comments has it, idle until B 站's router moves to one that has them, and idle again after.
    pop = open_('https://www.bilibili.com/v/popular/all'); assert pop.evaluate('window.__BTR_COMMENT_LOCATION__') is True and pop.evaluate(ACTIVE) == ['html'], pop.evaluate(ACTIVE)
    pop.evaluate("history.pushState({},'','/opus/123')"); pop.wait_for_function(f"{ACTIVE}.includes('document')")
    pop.evaluate("history.pushState({},'','/v/popular/all')"); pop.wait_for_function(f"!{ACTIVE}.includes('document')")
    live = open_('https://live.bilibili.com/123'); assert live.evaluate('typeof window.__BTR_COMMENT_LOCATION__') == 'undefined' and live.evaluate(ACTIVE) == []
    assert live.evaluate('typeof window.__BTR_PLAYER_TWEAKS__') == 'undefined'
    ok('首页不注入评论属地；没有评论区的页面（热门）不观察、随路由切换启停；直播间完全不注入')
    assert not errors, errors
    ok('全程无未捕获异常')
    ctx.close()
(ROOT / 'tests/browser-tweaks-results.json').write_text(json.dumps({'environment': 'Unpacked MV3 in a fresh headless Chromium profile; routed fixtures shaped like the live bpx player and comment components', 'results': results}, ensure_ascii=False, indent=2))
print('TOTAL', len(results))
