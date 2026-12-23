"""Installed MV3 tests for the 场记 video page (slate-watch-core.js, slate-outline-core.js, slate-watch.js,
slate-watch.css) on top of the layout (studio.js) and slate-boot.js. Fresh profile, headless, no network. The extension
is a temporary copy (its manifest gets the 场记 files added only where an older manifest lacks them). The video page is
a fixture with the live skeleton (checked on bilibili.com 2026-12-09): B 站's setSize(), the right column's nested
wrappers, the bpx control bar (mask, entity, progress, bottom row, speed menu 41px above its button, chapter menu with
data-time items, the 高能进度条 SVG with its clip path), the folded danmaku list, the episode list, 接下来播放 and the
toolbar; the page asks B 站's player API (x/player/wbi/v2, answered here with the chapters) as the real one does.
?ssr=1 serves it as before Vue has hydrated, so the first frame can be compared with the arranged page.
BTR_SLATE_WATCH_PREVIEW=<dir> saves light and dark screenshots.
"""
import re, datetime, json, math, os, pathlib, shutil, struct, tempfile, zlib
from playwright.sync_api import expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
DESIGN_IMG = ROOT.parent.parent / 'Better-Bilibili-design' / 'img'
PREVIEW = os.environ.get('BTR_SLATE_WATCH_PREVIEW')
results = []


def ok(name):
    results.append({'test': name, 'passed': True})
    print('PASS', name, flush=True)


def png(w, h):
    """A small gradient PNG standing in for covers."""
    rows = b''.join(b'\x00' + b''.join(bytes((40 + 180 * x // w, 60 + 120 * y // h, 150 - 90 * x // w)) for x in range(w)) for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b'')


def cover(i):
    f = DESIGN_IMG / f'c{i % 17}.webp'
    return (f.read_bytes(), 'image/webp') if f.exists() else (png(64, 36), 'image/png')


def pbp_path(n=100):
    """B 站's pbp path: closed area, baseline y = 80, one cubic segment per sample; three bumps."""
    ys = [round(70 - 66 * math.exp(-((i - 26) / 3) ** 2) - 30 * math.exp(-((i - 50) / 4) ** 2) - 48 * math.exp(-((i - 76) / 2.5) ** 2) - 4 * math.sin(i / 3), 1) for i in range(n)]
    d, px, py = 'M 0 100 L 0 80', 0.0, 80.0
    for i, y in enumerate(ys):
        x = (i + 1) * 1000 / n
        d += f' C {px + 5:.1f} {py:.1f}, {x - 5:.1f} {y:.1f}, {x:.1f} {y:.1f}'
        px, py = x, y
    return d + ' L 1000 100 Z'


PART2 = [(0, '第二部分：开场'), (300, '第二部分：正题')]
CHAPTERS = [(0, '总纲：去蒙古化'), (66, '历史：包衣渊源'), (260, '结论：非蒙古人'), (365, '困境：神化与转向'), (589, '现象：亲元反蒙'), (744, '反思：历史清算')]
VIEWPOINTS = ''.join(f'<li class="bpx-player-ctrl-viewpoint-menu-item" data-time="{t}"><span class="bpx-player-ctrl-viewpoint-menu-item-team" style="display:none" data-time="{t}"></span><span class="bpx-player-ctrl-viewpoint-menu-item-content" data-time="{t}">{n}</span></li>' for t, n in CHAPTERS)
CARD = '''<div class="video-page-card-small"><div class="card-box"><div class="pic-box"><div class="pic"><div class="framepreview-box"><a class="video-awesome-img" href="/video/BV1XQt965En{c}/"><div class="b-img"><img class="b-img__inner" src="https://i1.hdslb.com/bfs/archive/rec{i}.jpg@336w_190" alt=""></div></a></div><span class="duration">{dur}</span></div></div>
<div class="info"><a href="/video/BV1XQt965En{c}/"><p class="title" title="{t}">{t}</p></a><div class="upname"><a href="#"><span class="name">{up}</span></a></div><div class="playinfo">{v}万 1800</div></div></div></div>'''
TITLES = ['我来到了中国最神秘的地方，这里的人几百年没有离开过山谷', '用一台电脑开网吧！32人一机大挑战', '「小白」小米 18 体验：标准版里的影像旗舰？', '烹制穿越百年的非遗中餐！大厨做菜，到底有多厉害？', '【流浪地球3】「蚂蚁」片段：蚂蚁搬家了，我们春节见！', '巷战短兵硬扛长兵！天津规矩怪谈', '最废命的行业 捕蟹人！月薪10万美金却没人敢干', '刘华强有多难抓？天罗地网下极限逃脱']
card = lambda i: CARD.format(i=i, c=chr(65 + i), t=TITLES[i % len(TITLES)], up=['盗月社食遇记', '极客湾Geekerwan', '小白测评', '哇塞几张'][i % 4], v=10 + i * 7, dur=f'{(i * 7) % 50 + 2:02d}:{(i * 13) % 60:02d}')
PODS = ''.join(f'<div class="video-pod__item{" active" if i == 1 else ""}"><div class="title"><div class="title-txt">第 {i + 1} 集 · 城市的剖面</div></div></div>' for i in range(6))

PAGE = '''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>fixture</title>
<meta data-vue-meta="true" property="og:image" content="https://i0.hdslb.com/bfs/archive/cover0.jpg@12">
<style id="setSizeStyle"></style>
<style>
*{box-sizing:border-box}a{color:inherit;text-decoration:none}body{margin:0;font:14px/1.5 -apple-system,"PingFang SC",sans-serif;color:#18191c;background:#f1f2f3}
#app{background:var(--bg1,#fff)}
#biliMainHeader{min-height:64px}.bili-header__bar{position:fixed;top:0;left:0;right:0;height:64px;z-index:1002;background:#fff;display:flex;align-items:center;padding:0 24px}
.video-container-v1{display:flex;justify-content:center;position:relative;margin:0 auto}
.left-container{position:sticky;z-index:1;flex:0 1 auto}
.video-info-container{height:108px;padding-top:22px}.video-title{font-size:20px;line-height:28px;margin:0;font-weight:500}
.video-info-detail-list{display:flex;gap:12px;color:#9499a0;font-size:13px;margin-top:6px}.video-info-detail-list .item{display:flex;align-items:center}.item svg{width:20px;height:20px}
#playerWrap{position:relative}.bpx-docker{height:100%}
.bpx-player-container{width:100%;height:100%;position:relative;display:flex;flex-direction:column}
.bpx-player-container[data-screen=web]{position:fixed;inset:0;z-index:10000}
.bpx-player-video-area{position:relative;flex:1;overflow:hidden;background:linear-gradient(135deg,#2c3e50,#4a3b5c)}
.bpx-player-video-wrap,.bpx-player-video-wrap video{position:absolute;inset:0;width:100%;height:100%}
.bpx-player-control-wrap{position:absolute;left:0;right:0;bottom:0;height:55px;z-index:75}
.bpx-player-control-mask{position:absolute;left:0;right:0;top:-45px;bottom:0;z-index:-1;background:linear-gradient(transparent,rgba(0,0,0,.55));transition:opacity .2s ease-in}
.bpx-player-control-top{position:absolute;left:0;right:0;top:1px;height:10px;padding:0 12px;transition:opacity .2s ease-out}
.bpx-player-progress-area{position:relative;height:10px}.bpx-player-progress-wrap{display:flex;height:4px;padding-bottom:6px}
.bpx-player-progress{position:relative;flex:1;height:4px;background:rgba(255,255,255,.2)}
.bpx-player-progress-schedule-wrap{position:absolute;inset:0}.bpx-player-progress-schedule-current{position:absolute;inset:0;transform:scaleX(.3);transform-origin:0 0;background:#00aeec}
.bpx-player-progress-popup{position:absolute;bottom:20px;left:30%;width:160px;height:90px;display:none;background:#333}
.bpx-player-pbp{position:absolute;left:12px;right:12px;top:-29px;height:28px}
.bpx-player-control-bottom{display:flex;justify-content:space-between;align-items:center;margin-top:20px;height:35px;padding:0 12px;color:#fff;transition:opacity .2s ease-in}
[data-ctrl-hidden=true] :is(.bpx-player-control-bottom,.bpx-player-control-top){opacity:0}
.bpx-player-control-bottom-left,.bpx-player-control-bottom-right{display:flex;align-items:center;gap:6px}
.bpx-player-ctrl-btn{position:relative;height:22px;padding:0 8px;line-height:22px;font-size:13px;cursor:pointer}
.bpx-player-ctrl-playbackrate-menu,.bpx-player-ctrl-quality-menu{position:absolute;left:50%;bottom:41px;width:70px;margin:0 0 0 -35px;padding:4px 0;list-style:none;display:none;background:rgba(20,20,20,.9);border-radius:4px}
.bpx-player-ctrl-playbackrate.open .bpx-player-ctrl-playbackrate-menu{display:block}
.bpx-player-ctrl-playbackrate-menu-item{height:30px;line-height:30px;text-align:center}
.bpx-player-ctrl-viewpoint-menu-wrap{position:absolute;bottom:41px;left:-36px;width:210px;opacity:0;visibility:hidden;background:rgba(20,20,20,.9)}
.bpx-player-shadow-progress-area{position:absolute;left:0;right:0;top:53px;height:2px;opacity:0}
[data-ctrl-hidden=true] .bpx-player-shadow-progress-area{opacity:1}
.bpx-player-sending-area{flex:none;height:46px;background:var(--bg1,#fff)}
#arc_toolbar_report{height:67px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #e3e5e7}
.video-toolbar-left-main{display:flex}.video-toolbar-left-item{display:flex;align-items:center;width:92px;color:#61666d}.video-toolbar-left-item svg{width:28px;height:28px}
.video-like.on{color:#00aeec}
.video-tag-container{min-height:51px}#v_desc{padding:12px 0}#commentapp{height:1400px;border-top:1px solid #e3e5e7}
.right-container{width:411px;margin-left:30px;flex:none;position:relative}
.right-container-inner{position:sticky}
.up-panel-container{height:108px}.up-info-container{display:flex;gap:12px}.bili-avatar{width:48px;height:48px;border-radius:50%;background:#e9a}
.up-name{color:#FB7299}.follow-btn{display:inline-flex;width:200px;height:30px;background:#00aeec;color:#fff;border-radius:6px;align-items:center;justify-content:center}
#danmukuBox{margin-bottom:18px}.bui-collapse-header{height:44px;line-height:44px;padding:0 16px;background:#f1f2f3;cursor:pointer}
.bui-collapse-wrap-folded .bui-collapse-body{display:none}.bui-collapse-body{height:360px;padding:12px 16px}
.video-pod{border-radius:6px;background:#f6f7f8;padding:12px;margin-bottom:18px}.video-pod__item{padding:6px 8px}
.recommend-list-v1{margin-top:18px}.video-page-card-small{margin-bottom:12px}.card-box{display:flex;gap:10px}
.pic-box{position:relative;width:141px;height:80px;border-radius:6px;overflow:hidden;background:#bcc}.pic-box img{width:100%;height:100%;object-fit:cover;display:block}
.duration{position:absolute;right:4px;bottom:4px;font-size:12px;color:#fff}
.rec-title{display:flex;justify-content:space-between;padding:4px 0}.switch-btn{width:30px;height:18px;border-radius:9px;background:#00aeec}
.identity-verify-dialog{width:0}
.fixed-sidenav-storage{position:fixed;right:6px;bottom:50px;width:40px;height:48px;background:#e3e5e7;border-radius:8px}
</style></head><body><div id="app" class="app-v1">
<div id="biliMainHeader"><div class="bili-header bili-header--fixed"><div class="bili-header__bar">bilibili</div></div></div>
<div id="mirror-vdcon" class="video-container-v1">
 <div class="left-container scroll-sticky">
  <div id="viewbox_report" class="video-info-container"><div class="video-info-title"><div class="video-info-title-inner"><h1 class="video-title special-text-indent" title="全球怎么同时陷入国债危机了？">全球怎么同时陷入国债危机了？</h1></div></div>
   <div class="video-info-meta"><div class="video-info-detail-list video-info-detail-content"><div class="view item"><svg viewBox="0 0 20 20"><path d="M2 10h16"/></svg><div class="view-text">257.6万</div></div><div class="dm item"><svg viewBox="0 0 20 20"><path d="M2 10h16"/></svg><div class="dm-text">7611</div></div><div class="pubdate-ip item"><div class="pubdate-ip-text">2026-12-04 18:00:00</div></div></div></div></div>
  <div id="playerWrap" class="player-wrap"><div id="bilibili-player"><div class="bpx-docker"><div class="bpx-player-container" data-screen="normal" data-ctrl-hidden="false">
   <div class="bpx-player-video-area"><div class="bpx-player-video-wrap"><video muted></video></div>
    <div class="bpx-player-control-wrap"><div class="bpx-player-control-mask"></div>
     <div class="bpx-player-control-entity">
      <div class="bpx-player-control-top"><div class="bpx-player-progress-area"><div class="bpx-player-progress-wrap"><div class="bpx-player-progress"><div class="bpx-player-progress-schedule-wrap"><div class="bpx-player-progress-schedule-current"></div></div><div class="bpx-player-progress-popup"></div></div></div></div></div>
      <div class="bpx-player-control-bottom">
       <div class="bpx-player-control-bottom-left"><div class="bpx-player-ctrl-btn bpx-player-ctrl-play" role="button" aria-label="播放/暂停">播放</div>
        <div class="bpx-player-ctrl-btn bpx-player-ctrl-time"><span class="bpx-player-ctrl-time-current">00:00</span> / <span class="bpx-player-ctrl-time-duration">14:20</span></div>
        <div class="bpx-player-ctrl-btn bpx-player-ctrl-viewpoint"><div class="bpx-player-ctrl-viewpoint-inner"><div class="bpx-player-ctrl-viewpoint-content"><span class="bpx-player-ctrl-viewpoint-text">章节</span><div class="bpx-player-ctrl-viewpoint-menu-wrap"><ul class="bpx-player-ctrl-viewpoint-menu">__VIEWPOINTS__</ul></div></div></div></div></div>
       <div class="bpx-player-control-bottom-right">
        <div class="bpx-player-ctrl-btn bpx-player-ctrl-quality" role="button" aria-label="清晰度">1080P<ul class="bpx-player-ctrl-quality-menu"><li>1080P</li></ul></div>
        <div class="bpx-player-ctrl-btn bpx-player-ctrl-playbackrate" role="button" aria-label="倍速">倍速<ul class="bpx-player-ctrl-playbackrate-menu"><li class="bpx-player-ctrl-playbackrate-menu-item">2.0x</li><li class="bpx-player-ctrl-playbackrate-menu-item">1.5x</li><li class="bpx-player-ctrl-playbackrate-menu-item">1.25x</li><li class="bpx-player-ctrl-playbackrate-menu-item">1.0x</li><li class="bpx-player-ctrl-playbackrate-menu-item">0.75x</li><li class="bpx-player-ctrl-playbackrate-menu-item">0.5x</li></ul></div>
        <div class="bpx-player-ctrl-btn bpx-player-ctrl-wide" role="button" aria-label="宽屏">宽屏</div><div class="bpx-player-ctrl-btn bpx-player-ctrl-full" role="button" aria-label="全屏">全屏</div></div></div>
      <div class="bpx-player-pbp show"><svg viewBox="0 0 1000 100" preserveAspectRatio="none" width="100%" height="100%"><defs><clipPath id="bpx-player-pbp-curve-path" clipPathUnits="userSpaceOnUse"><path d="__PBP__"></path></clipPath></defs><g fill-opacity="0.2" clip-path="url(#bpx-player-pbp-curve-path)"><rect x="0" y="0" width="100%" height="100%" fill="#fff"></rect></g></svg></div>
     </div>
     <div class="bpx-player-shadow-progress-area"></div>
    </div></div>
   <div class="bpx-player-sending-area"><div class="bpx-player-sending-bar">发个友善的弹幕见证当下</div></div></div></div></div></div>
  <div id="arc_toolbar_report" class="video-toolbar-container"><div class="video-toolbar-left"><div class="video-toolbar-left-main">
   <div class="toolbar-left-item-wrap"><div class="video-like video-toolbar-left-item on" title="点赞（Q）"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 10v10H4V10zm2 10V10l3-6c1 0 3 1 2 4h5l-2 12z"/></svg><span class="video-like-info video-toolbar-item-text">12.4万</span></div></div>
   <div class="toolbar-left-item-wrap"><div class="video-coin video-toolbar-left-item" title="投币（W）"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/></svg><span class="video-coin-info video-toolbar-item-text">3.1万</span></div></div>
   <div class="toolbar-left-item-wrap"><div class="video-fav video-toolbar-left-item" title="收藏（E）"><svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="m12 4 2.5 5 5.5 1-4 4 1 5.5L12 17l-5 2.5 1-5.5-4-4 5.5-1z"/></svg><span class="video-fav-info video-toolbar-item-text">6.8万</span></div></div>
   <div class="toolbar-left-item-wrap"><div class="video-share-wrap video-toolbar-left-item"><span><div id="share-btn-outer" class="video-share"><span class="video-share-info video-toolbar-item-text">分享</span></div></span></div></div>
  </div></div><div class="video-toolbar-right"><div class="video-tool-more video-toolbar-right-item"><span class="video-tool-more-reference">···</span></div></div></div>
  <div id="v_desc" class="video-desc-container"><div class="basic-desc-info"><span class="desc-info-text">美国、日本、英国、法国，几乎同一时间被国债问题追着跑。这期从利率讲起，看各国是怎么走到这一步的。</span></div></div>
  <div class="video-tag-container"><div class="tag-panel"><div class="tag not-btn-tag"><div class="ordinary-tag"><a class="tag-link" href="#">国债</a></div></div><div class="tag not-btn-tag"><div class="ordinary-tag"><a class="tag-link" href="#">美联储</a></div></div><div class="tag not-btn-tag"><div class="ordinary-tag"><a class="tag-link" href="#">财经</a></div></div></div></div>
  <div id="commentapp"><bili-comments>评论</bili-comments></div>
 </div>
 <div class="right-container">
  <div class="right-container-inner scroll-sticky">
   <div class="up-panel-container"><div class="up-info-container"><div class="up-info--left"><div class="up-avatar-wrap"><a class="up-avatar" href="#"><div class="bili-avatar"></div></a></div></div>
    <div class="up-info--right"><div class="up-info__detail"><div class="up-detail"><div class="up-detail-top"><a class="up-name vip" href="#" style="color:#FB7299;">小Lin说</a><a class="send-msg" href="#">发消息</a></div><div class="up-description up-detail-bottom" title="经济与金融">经济与金融，讲给每个人听</div></div></div>
    <div class="up-info__btn-panel"><div class="upinfo-btn-panel"><div class="default-btn follow-btn b-gz not-follow"><span class="follow-btn-inner">关注 1046万</span></div></div></div></div></div></div>
   <div class="video-pod-above-modules"><div class="video-pod-above-modules__inner"><div id="danmukuBox" class="danmaku-box"><div class="danmaku-wrap"><div class="bui-collapse-wrap bui-collapse-wrap-folded"><div class="bui-collapse-header">弹幕列表</div><div class="bui-collapse-body">弹幕内容</div></div></div></div><div></div><div id="slide_ad"></div></div></div>
   <div class="rcmd-tab"><div class="video-pod"><div class="video-pod__header"><div class="title">合集 · 城市的剖面（2/6）</div></div><div class="video-pod__body"><div class="video-pod__list">__PODS__</div></div></div>
    <div class="recommend-list-v1"><div class="next-play"><div class="rec-title"><div class="title-txt">接下来播放</div><div class="continuous-btn"><div class="txt">自动连播</div><div class="switch-btn on"><div class="switch-block"></div></div></div></div>__NEXT__<div class="split-line"></div></div><div class="rec-list">__CARDS__</div></div></div>
  </div>
 </div>
 <div class="fixed-sidenav-storage"></div>
 <div class="identity-verify-dialog"></div>
</div></div>
<script>
window.isWide=false;
function setSize(){var e=window.isWide,i=innerHeight,t=Math.max(document.body.clientWidth||innerWidth,1100),n=1680<innerWidth?411:350,r=parseInt(16*(i-(1690<innerWidth?318:308))/9),o=t-112-n,a=o<r?o:r;a<668&&(a=668),1694<a&&(a=1694);var l=a+n;e&&(l-=125,a-=100);var d=Math.round((a+(e?n:0))*(9/16))+(1680<innerWidth?56:46);
 document.getElementById('setSizeStyle').textContent='.video-container-v1{width:auto;padding:0 10px}.left-container{width:'+(l-n)+'px}#bilibili-player{width:'+(l-(e?-30:n))+'px;height:'+d+'px;position:'+(e?'relative':'static')+'}#danmukuBox{margin-top:'+(e?d+28:0)+'px}#playerWrap{height:'+d+'px}';}
setSize();addEventListener('resize',setSize);
window.setScreen=m=>{document.querySelector('.bpx-player-container').dataset.screen=m;window.isWide=m==='wide';setSize();};
document.querySelector('.bui-collapse-header').addEventListener('click',()=>document.querySelector('.bui-collapse-wrap').classList.toggle('bui-collapse-wrap-folded'));
document.querySelector('.switch-btn').addEventListener('click',e=>e.currentTarget.classList.toggle('on'));
window.playAt=t=>{const v=document.querySelector('video');v.currentTime=t;v.dispatchEvent(new Event('timeupdate'));};
window.askPlayer=bv=>fetch('https://api.bilibili.com/x/player/wbi/v2?bvid='+bv+'&cid=123').then(r=>r.json()).catch(()=>null);
askPlayer(location.pathname.split('/')[2]);
</script><script>window.__INITIAL_STATE__={"aid":1,"bvid":"BV1SVkHzwEPF","videoData":{"bvid":"BV1SVkHzwEPF","aid":1,"title":"全球怎么同时陷入国债危机了？","pubdate":__PUBDATE__,"ctime":__PUBDATE__}};</script></body></html>'''.replace('__PUBDATE__', str(int(datetime.datetime(2026, 12, 4, 18, 0).timestamp()))).replace('__VIEWPOINTS__', VIEWPOINTS).replace('__PBP__', pbp_path()).replace('__PODS__', PODS) \
    .replace('__NEXT__', card(0)).replace('__CARDS__', ''.join(card(i) for i in range(1, 9)))
BVID = 'BV1SVkHzwEPF'
VIDEO = f'https://www.bilibili.com/video/{BVID}/'

RECT = '''s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect();
  return {x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom, display: getComputedStyle(e).display} }'''
NATIVE = ['.left-container', '.right-container', '.up-panel-container', '#danmukuBox', '.video-pod', '.recommend-list-v1', '#commentapp', '#playerWrap',
          '.video-info-container', '#arc_toolbar_report', '.bpx-player-control-wrap', '.bpx-player-pbp']
# B 站's nodes with their parent and their previous sibling that is not ours: none of them may move.
NATIVE_SNAP = "sels => { const prev = n => { let p = n.previousElementSibling; while (p && /^btr-/i.test(p.id || p.tagName)) p = p.previousElementSibling; return p; }; window.nativePrev = prev; window.nativeNodes = sels.map(s => { const n = document.querySelector(s); return [n, n.parentElement, prev(n)]; }); }"
NATIVE_CHECK = "sels => sels.filter((s, i) => { const [n, parent, before] = nativeNodes[i]; return document.querySelector(s) !== n || n.parentElement !== parent || nativePrev(n) !== before; })"
SHOWN = "s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0 }"


def shot(page, name):
    if PREVIEW:
        path = pathlib.Path(PREVIEW); path.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(path / name), animations='disabled')


def install(tmp):
    """A copy of the extension; a manifest that does not list the 场记 files yet gets them."""
    ext = pathlib.Path(tmp) / 'extension'
    shutil.copytree(ROOT, ext, ignore=shutil.ignore_patterns('tests', 'docs', '*.zip'))
    m = json.loads((ext / 'manifest.json').read_text())
    listed = {f for g in m['content_scripts'] for f in g.get('js', [])}
    if 'src/slate-boot.js' not in listed:
        m['content_scripts'].insert(0, {'matches': ['https://www.bilibili.com/*'], 'js': ['src/ui-kit.js', 'src/bilibili-site.js', 'src/studio-core.js', 'src/slate-core.js', 'src/slate-outline-core.js', 'src/slate-boot.js'],
                                        'css': ['src/slate.css', 'src/slate-watch.css'], 'run_at': 'document_start', 'world': 'ISOLATED'})
    if 'src/slate-watch.js' not in listed:
        group = next(g for g in m['content_scripts'] if 'src/ai-panel.js' in g['js'])
        group['js'] += ['src/slate-core.js', 'src/slate-watch-core.js', 'src/slate-outline-core.js', 'src/slate-watch.js']
    (ext / 'manifest.json').write_text(json.dumps(m, ensure_ascii=False, indent=2))
    return ext


with sync_playwright() as p, tempfile.TemporaryDirectory() as tmp:
    ext = install(tmp)
    exe = os.environ.get('CHROMIUM_PATH') or None
    ctx = p.chromium.launch_persistent_context(str(pathlib.Path(tmp) / 'profile'), executable_path=exe, channel=None if exe else 'chromium', headless=True,
        args=[f'--disable-extensions-except={ext}', f'--load-extension={ext}'], viewport={'width': 1920, 'height': 1080}, locale='zh-CN')
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    sw.evaluate('s => chrome.storage.sync.set(s)', {'enabled': False, 'sbEnabled': False, 'statsEnabled': False, 'focusEnabled': False, 'quickFab': False,
                                                    'homeModeChosen': True, 'aiEnabled': True, 'aiOneClick': False, 'studioNoticeSeen': True})
    cfg = lambda **kw: sw.evaluate('s => chrome.storage.sync.set(s)', kw)
    local = lambda **kw: sw.evaluate('s => chrome.storage.local.set(s)', kw)

    def route(r):
        url = r.request.url
        if r.request.resource_type == 'document' and '/video/' in url:
            # ?ssr=1: as B 站 serves it before Vue 2 has hydrated, #app still marked server-rendered.
            body = PAGE.replace('<div id="app" class="app-v1">', '<div id="app" class="app-v1" data-server-rendered="true">') if 'ssr=1' in url else PAGE
            if 'bare=1' in url:
                # B 站 serves the 接下来 cards with an empty link where the cover goes and no duration; Vue fills both in.
                body = re.sub(r'<div class="b-img">.*?</div>', '', body)
                body = re.sub(r'<span class="duration">[^<]*</span>', '<!---->', body)
            return r.fulfill(content_type='text/html; charset=utf-8', body=body)
        if 'api.bilibili.com/x/player/wbi/v2' in url:
            bv = url.split('bvid=')[1].split('&')[0]
            # Part 2 of the same video (?p=2, asked with &p=2): two chapters of its own.
            part = 2 if '&p=2' in url else 1
            vp = [{'type': 2, 'from': t, 'to': t + 60, 'content': n, 'imgUrl': ''} for t, n in (PART2 if part == 2 else CHAPTERS)] if bv == BVID else []
            return r.fulfill(content_type='application/json', headers={'Access-Control-Allow-Origin': '*'},
                             body=json.dumps({'code': 0, 'data': {'bvid': bv, 'aid': 1, 'cid': 123 + part - 1, 'page_no': part, 'view_points': vp}}))
        if 'hdslb.com' in url:
            body, kind = cover(int(''.join(ch for ch in url.split('/')[-1].split('.')[0] if ch.isdigit()) or 0))
            return r.fulfill(content_type=kind, body=body)
        r.fulfill(content_type='application/json', body='{"code":0,"data":{}}')
    ctx.route('https://**/*', route)
    errors = []
    for extra in list(ctx.pages):
        extra.close()
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.goto(VIDEO)
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio') === 'left' && document.documentElement.getAttribute('data-btr-rail-tab')")
    page.evaluate(NATIVE_SNAP, NATIVE)
    rect = lambda s: page.evaluate(RECT, s)
    shown = lambda s: page.evaluate(SHOWN, s)
    tabs = page.locator('#btr-sl-tabs')
    tab = lambda name: tabs.get_by_role('tab', name=name, exact=True)

    # ---------- arrival and the left column ----------
    assert page.evaluate("document.documentElement.getAttribute('data-btr-slate')") == 'watch hero motion glass'
    player, title, bar = rect('#playerWrap'), rect('.video-info-container'), rect('#arc_toolbar_report')
    assert player['y'] < title['y'] < bar['y'], (player, title, bar)
    assert page.evaluate("getComputedStyle(document.querySelector('h1.video-title')).fontSize") == '32px'
    assert title['bottom'] <= 1080 and player['bottom'] <= title['y'] + 1, 'the title still fits under the player: the layout reserves its height'
    expect(page.locator('#btr-sl-verdict')).to_have_count(0)
    assert page.evaluate("getComputedStyle(document.querySelector('.view-text'), '::after').content") == '"播放"'
    when = datetime.date(2026, 12, 4)
    short = '12月4日 18:00' if datetime.date.today().year == when.year else '2026年12月4日'
    assert page.evaluate("getComputedStyle(document.querySelector('.pubdate-ip-text'), '::after').content") == json.dumps(short, ensure_ascii=False), 'the short date in B 站 own place'
    assert page.evaluate("getComputedStyle(document.querySelector('.pubdate-ip-text')).fontSize") == '0px'
    date, views = rect('.pubdate-ip'), rect('.video-info-detail-list .view')
    assert abs(date['y'] - views['y']) < 4 and date['w'] < 140 and date['x'] - views['right'] < 200, ('the date sits on the data line, right after 弹幕', date, views)
    like = page.locator('.video-like')
    assert like.evaluate("e => getComputedStyle(e.querySelector('svg')).color") == 'rgb(251, 114, 153)', '已赞 is the one pink icon'
    assert like.evaluate("e => getComputedStyle(e).backgroundColor") == 'rgba(0, 0, 0, 0)'
    assert like.evaluate("e => getComputedStyle(e).borderRadius") == '12px 0px 0px 12px', '点赞 opens the outlined 三连 group'
    assert page.locator('.video-fav').evaluate("e => getComputedStyle(e).borderRadius") == '0px 12px 12px 0px'
    tb = page.locator('#arc_toolbar_report').evaluate("e => [getComputedStyle(e).borderTopWidth, getComputedStyle(e).borderBottomWidth]")
    assert tb == ['1px', '1px'], tb
    ok('视频页：标题在播放器下面（32px），下面一行「播放 · 弹幕 · 12月4日 18:00」；三连是一组描边按钮、已赞只有图标变粉；署名行上下各一条细线；没有缓存时没有速览这一行')

    # ---------- byline: the UP card on the toolbar row, B 站's node untouched ----------
    assert page.evaluate("document.documentElement.hasAttribute('data-btr-sl-byline')")
    upc, row = rect('.up-panel-container'), rect('#arc_toolbar_report')
    assert page.evaluate("getComputedStyle(document.querySelector('.up-panel-container')).position") == 'fixed'
    assert abs(upc['x'] - row['x']) < 1 and abs(upc['y'] - row['y']) < 1.5 and abs(upc['bottom'] - row['bottom']) < 1.5, (upc, row)
    assert upc['right'] < rect('.video-like')['x'], 'the card never covers the toolbar buttons'
    assert page.evaluate("document.querySelector('.up-panel-container').parentElement.classList.contains('right-container-inner')"), 'still in the rail in the DOM'
    page.evaluate('scrollTo(0, 240)'); page.wait_for_timeout(100)
    upc, row = rect('.up-panel-container'), rect('#arc_toolbar_report')
    assert abs(upc['y'] - row['y']) < 1.5, ('the card follows the row when the page scrolls', upc, row)
    page.evaluate('scrollTo(0, 0)')
    cm, desc, tags, player, bar = rect('#commentapp'), rect('#v_desc'), rect('.video-tag-container'), rect('#playerWrap'), rect('#arc_toolbar_report')
    assert abs(cm['x'] - player['x']) < 1 and abs(cm['right'] - player['right']) < 1, ('comments on the player edges', cm, player)
    for n, r in (('desc', desc), ('tags', tags)):
        assert abs(r['x'] - player['x']) < 1 and abs(r['w'] - player['w']) < 1, ('the card on both of the column edges, like the comments', n, r, player)
    assert page.evaluate("getComputedStyle(document.querySelector('#arc_toolbar_report')).borderBottomColor") == 'rgba(0, 0, 0, 0)', 'no second edge above the card'
    assert abs(desc['y'] - bar['bottom'] - 24) < 1.5 and abs(tags['y'] - desc['bottom']) < 1 and abs(cm['y'] - tags['bottom'] - 48) < 1.5, ('byline, 24, card, 48, comments', bar, desc, tags, cm)
    card = page.evaluate("[...['#v_desc', '.video-tag-container']].map(s => { const c = getComputedStyle(document.querySelector(s)); return [c.backgroundColor, c.borderTopLeftRadius, c.borderBottomLeftRadius, c.paddingTop, c.paddingLeft]; })")
    assert card[0][0] == card[1][0] and card[0][0] != 'rgba(0, 0, 0, 0)' and card[0][1:] == ['12px', '0px', '16px', '20px'] and card[1][1:] == ['0px', '12px', '12px', '20px'], ('one card: fill, corners at its ends', card)
    assert page.evaluate("getComputedStyle(document.querySelector('#v_desc'), '::before').content") == 'none', 'no 简介 label'
    assert rect('.video-tag-container .tag-panel')['h'] == 20, 'the tags are one quiet row'
    ok('署名行：UP 主卡片用锚点定位叠在点赞栏左端，DOM 里仍在右栏没挪，滚动时跟着这一行；下面一栏：简介和标签是一张卡片（两边对齐播放器，正文按阅读行宽，上距署名行 24px，署名行下沿细线让给卡片），再隔 48px 是评论')

    # ---------- 脉络 at the top of the rail ----------
    outline = page.locator('#btr-sl-outline')
    expect(outline).to_be_visible()
    assert page.evaluate("document.documentElement.getAttribute('data-btr-sl-outline')") == 'up'
    assert page.evaluate("document.documentElement.style.getPropertyValue('--btr-sl-outline-h')") == '240px', 'six UP主 chapters: 24 + 6 × 32 + 24'
    assert abs(rect('#btr-sl-outline')['h'] - 240) < 0.5
    expect(outline.locator('.btr-sl-label')).to_have_text('脉络')
    expect(outline.locator('.btr-sl-src')).to_have_text('UP主分段')
    rows = outline.locator('.btr-sl-ol button')
    expect(rows).to_have_count(6)
    expect(rows.nth(1).locator('.tc')).to_have_text('01:06')
    expect(rows.nth(1).locator('.nm')).to_have_text('历史：包衣渊源')
    assert all(abs(h - 32) < 0.5 for h in rows.evaluate_all("l => l.map(b => b.getBoundingClientRect().height)"))
    rows.nth(2).click()
    assert abs(page.evaluate("document.querySelector('video').currentTime") - 260.05) < 0.01
    page.evaluate('playAt(300)')
    expect(rows.nth(2)).to_have_class('on')
    expect(rows.nth(1)).to_have_class('done')
    page.wait_for_timeout(400)  # the marks move on the same nodes, with their colour transition
    assert rows.nth(2).evaluate("b => getComputedStyle(b).color") == 'rgb(25, 25, 27)', ('the current chapter in ink', rows.nth(2).evaluate("b => getComputedStyle(b).color"), page.evaluate("document.documentElement.hasAttribute('data-btr-slate-dark')"))
    assert rows.nth(2).evaluate("b => getComputedStyle(b, '::after').width") == '2px', 'the current chapter carries the ink bar, as in 选集'
    assert rows.nth(1).locator('.nm').evaluate("n => getComputedStyle(n).color") == 'rgb(127, 128, 133)', 'played chapters recede (ink-4)'
    assert rows.nth(2).locator('.nm').evaluate("n => getComputedStyle(n).fontWeight") == '500'
    assert not page.locator('#btr-sl-outline *').evaluate_all("l => l.some(n => getComputedStyle(n).color === 'rgb(251, 114, 153)' || getComputedStyle(n).backgroundColor === 'rgb(251, 114, 153)')"), 'no pink in the rail'
    expect(page.locator('.btr-sl-bc, #btr-sl-bill')).to_have_count(0)
    ok('脉络：右栏顶上是 UP 主自己的分段（播放器接口里的 view_points），时间码加标题，点一下跳过去，当前一段墨色加粗，看过的变浅；高度正好是事先算好的 240px；不再有弹幕热度卡片')

    # ---------- rail tabs ----------
    expect(tabs.get_by_role('tablist')).to_be_visible()
    names = tabs.get_by_role('tab').evaluate_all("l => l.filter(b => !b.hidden).map(b => b.textContent)")
    # Six episodes end high in the column, so the recommendations follow them under 选集: no 接下来 tab showing the
    # same cards a second time (D1-6).
    assert names == ['选集', '弹幕'], names
    edit = tabs.get_by_role('button', name='调整布局')
    expect(edit).to_be_visible()
    eb, sb = edit.bounding_box(), tabs.locator('.bar').bounding_box()
    assert abs((eb['x'] + eb['width']) - (sb['x'] + sb['width'] + 6)) < 1, ('调整布局 at the strip end', eb, sb)
    expect(tab('选集')).to_have_attribute('aria-selected', 'true')
    # Six episodes end high in the column: the recommendations follow them under 选集, after a hairline and 接下来.
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-show') === 'pod related'")
    assert shown('.video-pod') and shown('.recommend-list-v1') and not shown('#danmukuBox') and not shown('#btr-video-workspace')
    assert page.evaluate("getComputedStyle(document.querySelector('.recommend-list-v1'), '::before').content") == '"接下来"'
    assert page.evaluate("getComputedStyle(document.querySelector('.recommend-list-v1'), '::before').borderTopWidth") == '1px'
    assert not shown('.next-play .rec-title'), 'B 站 own 接下来 row gives way to the quiet label'
    assert rect('.recommend-list-v1')['y'] >= rect('.video-pod')['bottom']
    strip, ob, rail = rect('#btr-sl-tabs'), rect('#btr-sl-outline'), rect('.right-container')
    assert abs(ob['y'] - rail['y']) < 1, ('脉络 opens the rail, on the player top edge', ob, rail)
    assert abs(strip['y'] - ob['bottom']) < 0.5 and abs(strip['h'] - 41) < 0.5, ('the strip right under 脉络 (its 24px gap included)', ob, strip)
    assert abs(rect('.video-pod')['y'] - strip['bottom'] - 8) < 1, (rect('.video-pod'), strip)
    assert tab('选集').evaluate("b => getComputedStyle(b).backgroundColor") == 'rgba(0, 0, 0, 0)', 'plain text tabs'
    assert page.evaluate("getComputedStyle(document.querySelector('.next-play .info'), '::before').content") == '"下一个"'
    assert rect('.next-play .pic-box')['w'] == 144
    # 连播 sits on the strip wherever the recommendations show: here under 选集.
    auto = tabs.get_by_role('switch', name='连播')
    expect(auto).to_be_visible()
    expect(auto).to_have_attribute('aria-checked', 'true')
    assert not shown('.next-play .rec-title'), 'B 站 own 自动连播 row steps aside for the switch on the tab strip'
    auto.click()
    expect(auto).to_have_attribute('aria-checked', 'false')
    assert not page.evaluate("document.querySelector('.next-play .switch-btn').classList.contains('on')"), 'the click went to B 站 own switch'
    auto.click()
    expect(auto).to_have_attribute('aria-checked', 'true')
    tab('弹幕').click()
    page.wait_for_function("!document.querySelector('.bui-collapse-wrap').classList.contains('bui-collapse-wrap-folded')")
    assert shown('#danmukuBox') and not shown('.recommend-list-v1') and not shown('#btr-video-workspace')
    ind = tabs.locator('.ind')
    page.wait_for_timeout(350)
    tb, ib = tab('弹幕').bounding_box(), ind.bounding_box()
    assert abs(tb['x'] - ib['x']) < 1 and abs(tb['width'] - ib['width']) < 1, 'the indicator slides under the selected tab'
    moved = page.evaluate(NATIVE_CHECK, NATIVE)
    assert moved == [], ('switching tabs must not move B 站 nodes', moved)
    ok('侧栏标签：纯文字加下划线；有选集时多一个「选集」并默认选中；「接下来」带连播开关，转给 B 站自己的开关；切换只改属性和 CSS，B 站的节点一个都没挪；指示条滑到选中的标签下；弹幕列表折叠时自动展开')

    # A refreshed toolbar or episode list must inherit its last measured size
    # before the next frame. Restore both original nodes and their listeners.
    tab('选集').click()
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-tab') === 'pod'")
    page.wait_for_timeout(400)
    before, after = page.evaluate("""() => {
      const nodes = ['#arc_toolbar_report', '.video-pod__body'].map(s => document.querySelector(s));
      const mark = () => {
        const q = s => document.querySelector(s), rect = s => q(s).getBoundingClientRect();
        return [rect('.video-toolbar-left-main').left - rect('.up-panel-container').right,
          rect('.video-pod__body').height, getComputedStyle(q('.video-pod__body')).maxHeight];
      };
      const initial = mark(), clones = nodes.map(n => n.cloneNode(true));
      clones.forEach((n, i) => {
        n.style.removeProperty('--btr-sl-up-w'); n.style.removeProperty('--btr-sl-pod-room');
        nodes[i].replaceWith(n);
      });
      const fresh = mark();
      clones.forEach((n, i) => n.replaceWith(nodes[i]));
      return [initial, fresh];
    }""")
    assert abs(before[0] - 24) < 1.5 and before[1] > 0 and before == after, (before, after)
    ok('替换工具栏和选集容器，首帧保留 UP 主与点赞区的间距、选集高度和可用空间')

    # ---------- a long 合集 in sections ----------
    saved = page.evaluate('''() => { const pod = document.querySelector('.video-pod'); const was = pod.innerHTML;
      const rows = Array.from({length: 40}, (_, i) => `<div class="simple-base-item video-pod__item normal${i === 29 ? ' active' : ''}"><div class="title"><div class="title-txt">第 ${i + 8} 集</div></div><div class="stats"><div class="stat-item duration">0${i % 10}:12</div></div></div>`).join('');
      pod.innerHTML = `<div class="video-pod__header"><div class="header-top"><div class="left"><a class="title">城市的剖面</a><div class="amt">（37/60）</div></div></div></div>`
        + `<div class="video-pod__slide"><div class="slide-viewport"><div class="slide-inner"><div class="slide-item">上</div><div class="slide-item active">下</div></div></div></div>`
        + `<div class="video-pod__body" style="max-height:250px;overflow:auto"><div class="video-pod__list">${rows}</div></div>`;
      return was; }''')
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-show') === 'pod'")
    page.wait_for_function("document.documentElement.style.getPropertyValue('--btr-sl-pod-from') === '7'")
    expect(tabs.locator('#tab-pod small')).to_have_text('37/60')
    assert not shown('.video-pod__header .amt'), 'the tab says 37/60; the header does not repeat it'
    assert shown('.video-pod__header .title') and not shown('.recommend-list-v1')
    body = page.locator('.video-pod__body')
    page.wait_for_function("(() => { const b = document.querySelector('.video-pod__body'); return b.scrollTop > 0 && b.scrollTop % 40 === 0; })()")
    geo = body.evaluate('''b => { const a = b.querySelector('.active').getBoundingClientRect(), r = b.getBoundingClientRect(), cs = getComputedStyle(b);
      return {h: b.clientHeight, top: a.top - r.top, bottom: r.bottom - a.bottom, pad: cs.paddingTop, mask: cs.maskImage || cs.webkitMaskImage}; }''')
    assert geo['pad'] == '8px' and 'gradient' in geo['mask'], geo
    assert (geo['h'] - 16) % 40 == 0, ('whole rows, no half row at the bottom', geo)
    assert abs(geo['top'] - geo['bottom']) <= 40, ('the current row near the middle', geo)
    body.hover()
    page.wait_for_timeout(900)
    pinned = body.evaluate('b => b.scrollTop')
    body.evaluate('b => { b.scrollTop = b.scrollTop + 120; }')
    page.wait_for_timeout(100)
    assert body.evaluate('b => b.scrollTop') == pinned, 'a scroll the reader did not make is undone while the pointer is on the list'
    page.mouse.wheel(0, 30)
    page.wait_for_timeout(200)
    body.evaluate('b => { b.scrollTop = 13; }')
    page.evaluate("dispatchEvent(new Event('resize'))")
    page.wait_for_timeout(300)
    assert body.evaluate('b => b.scrollTop') == 13, 'scrolled by the viewer: never moved for them again'
    page.evaluate("was => { document.querySelector('.video-pod').innerHTML = was; }", saved)
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-show') === 'pod related' && !document.documentElement.style.getPropertyValue('--btr-sl-pod-from')")
    ok('长合集：选集一栏只放列表，上下各留 8px 并淡出、高度是整行；当前一集停在中间、落在行格上，看的人自己滚过之后不再替他滚；分节合集的行号接着前面的节数，跟标签上的 37/60 一致，表头不再重复')

    page.evaluate("() => { window.pageKeys = 0; document.addEventListener('keydown', () => window.pageKeys++); }")
    tab('弹幕').focus()
    page.keyboard.press('ArrowLeft')
    expect(tab('选集')).to_be_focused()
    page.keyboard.press('End')
    expect(tab('弹幕')).to_be_focused()
    page.keyboard.press('Home')
    expect(tab('选集')).to_be_focused()
    page.keyboard.press('Enter')
    expect(tab('选集')).to_have_attribute('aria-selected', 'true')
    expect(tab('选集')).to_have_attribute('tabindex', '0')
    expect(tab('弹幕')).to_have_attribute('tabindex', '-1')
    assert page.evaluate('window.pageKeys') == 0, 'keys on the tabs never reach the player shortcuts'
    ok('键盘：方向键和 Home/End 在标签间移动（roving tabindex），回车选中；按键不会传给播放器')

    tab('弹幕').click()
    page.reload()
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-tab') === 'danmaku'")
    ok('选中的标签在这个会话里记住，刷新后还是它')

    # ---------- layout editor and narrow windows ----------
    # The workbench card under the strip is the AI panel's dock only: it shows under no tab while the panel is closed.
    assert not shown('#btr-video-workspace')
    tabs.get_by_role('button', name='调整布局').click()
    page.wait_for_function("document.documentElement.hasAttribute('data-btr-studio-edit') && !document.documentElement.hasAttribute('data-btr-rail-tab')")
    assert not shown('#btr-sl-tabs') and shown('.video-pod') and shown('.recommend-list-v1') and shown('#danmukuBox')
    page.keyboard.press('Escape')
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-tab') === 'danmaku'")
    page.set_viewport_size({'width': 1000, 'height': 800})
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-studio') && !document.documentElement.hasAttribute('data-btr-rail-tab')")
    assert not shown('#btr-sl-tabs') and shown('.recommend-list-v1')
    page.set_viewport_size({'width': 1920, 'height': 1080})
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-tab') === 'danmaku'")
    cfg(studioHidden=['danmaku'])
    page.wait_for_function("!document.documentElement.getAttribute('data-btr-rail-tab') || document.documentElement.getAttribute('data-btr-rail-tab') !== 'danmaku'")
    # 弹幕 hidden: 接下来 comes back as the second tab, so the strip (and 脉络 on it) stays.
    page.wait_for_function("[...document.querySelector('#btr-sl-tabs').shadowRoot.querySelectorAll('[role=tab]')].filter(b => !b.hidden).map(b => b.textContent).join() === '选集,接下来'")
    cfg(studioHidden=[])
    page.wait_for_function("[...document.querySelector('#btr-sl-tabs').shadowRoot.querySelectorAll('[role=tab]')].filter(b => !b.hidden).map(b => b.textContent).join() === '选集,弹幕'")
    ok('标签栏右端的「调整布局」打开编辑器；编辑器打开、窗口太窄或布局没生效时收起标签，所有块照原样显示；在布局里藏起来的块不会出现在标签里；没有「工作台」标签')

    # ---------- glass control bar, heat curve, menus ----------
    page.evaluate('scrollTo(0, 0)')
    wrap = page.locator('.bpx-player-control-wrap')
    glass = "() => getComputedStyle(document.querySelector('.bpx-player-control-wrap'), '::before').backdropFilter"
    page.wait_for_function("() => getComputedStyle(document.querySelector('.bpx-player-control-wrap'),'::before').backdropFilter.includes('btr-transport-lens')")
    assert 'btr-transport-lens' in page.evaluate(glass)
    assert page.locator('#btr-transport-lens feDisplacementMap').count() == 1
    assert page.locator('#btr-transport-lens feGaussianBlur').get_attribute('stdDeviation') == '12'
    wb, pb = rect('.bpx-player-control-wrap'), rect('.bpx-player-video-area')
    assert abs(wb['x'] - pb['x'] - 12) < 1 and abs(pb['bottom'] - wb['bottom'] - 12) < 1, 'a floating strip 12px inside the picture'
    heat = page.locator('.btr-sl-heat')
    assert heat.evaluate("h => h.parentElement.classList.contains('bpx-player-control-wrap')")
    assert heat.evaluate("h => getComputedStyle(h).pointerEvents") == 'none', 'the unfolded layer never takes a click: clicks on the picture still pause'
    assert page.evaluate("getComputedStyle(document.querySelector('.bpx-player-pbp')).visibility") == 'hidden', 'B 站 own curve steps aside'
    box = page.locator('.btr-sl-heat-box')
    page.mouse.move(800, 300); page.wait_for_timeout(100)
    assert box.evaluate("b => getComputedStyle(b).opacity") == '0', 'folded while the pointer is elsewhere'
    lane = heat.locator('.btr-sl-lane .chn')
    expect(lane).to_have_count(6)
    prog = rect('.bpx-player-progress')
    page.mouse.move(prog['x'] + prog['w'] * 0.35, prog['y'] + 2); page.wait_for_timeout(450)
    assert box.evaluate("b => getComputedStyle(b).opacity") == '1', 'unfolds while the pointer is on the progress bar'
    hb = rect('.btr-sl-heat-box')
    assert abs(hb['h'] - 40) < 1 and hb['bottom'] <= prog['y'] + 1, (hb, prog)
    assert page.evaluate("getComputedStyle(document.querySelector('.bpx-player-control-wrap'), '::before').top") == '-60px', 'the glass grows upwards'
    expect(heat.locator('.btr-sl-lane .chn.on')).to_have_text('结论：非蒙古人')
    colors = page.locator('.btr-sl-heat-box path').evaluate_all("l => l.map(p => getComputedStyle(p).color)")
    assert set(colors) == {'rgb(255, 255, 255)'}, ('white on the picture; pink only on the progress line', colors)
    page.mouse.move(800, 300); page.wait_for_timeout(450)
    assert box.evaluate("b => getComputedStyle(b).opacity") == '0'
    page.evaluate("document.querySelector('.bpx-player-container').dataset.ctrlHidden = 'true'")
    page.wait_for_timeout(300)
    assert heat.evaluate("h => getComputedStyle(h).opacity") == '0'
    assert page.evaluate("getComputedStyle(document.querySelector('.bpx-player-control-wrap'), '::before').opacity") == '0'
    page.evaluate("document.querySelector('.bpx-player-container').dataset.ctrlHidden = 'false'")
    ok('玻璃控制条：浮在画面里 12px，玻璃只画在伪元素上；指针放到进度条上时，玻璃向上长出，白色高能曲线（40px）和章节名在进度条上方展开，指针所在的章节变亮；平时收起，不接收点击；B 站自己的高能条让位')

    page.locator('.bpx-player-ctrl-playbackrate').evaluate("b => b.classList.add('open')")
    menu, btn = rect('.bpx-player-ctrl-playbackrate-menu'), rect('.bpx-player-ctrl-playbackrate')
    assert menu['x'] >= 0 and menu['y'] >= 0 and menu['right'] <= 1920 and menu['bottom'] <= 1080, menu
    assert abs(btn['bottom'] - menu['bottom'] - 41) < 1.5, ('the menu stays 41px above its button, as B 站 places it', menu, btn)
    assert abs((menu['x'] + menu['w'] / 2) - (btn['x'] + btn['w'] / 2)) < 1.5
    clean = page.evaluate("""() => { let n = document.querySelector('.bpx-player-ctrl-playbackrate-menu'), bad = [];
      while ((n = n.parentElement)) { const s = getComputedStyle(n); if (s.transform !== 'none' || s.filter !== 'none' || s.backdropFilter !== 'none') bad.push(n.className); } return bad; }""")
    assert clean == [], clean
    page.locator('.bpx-player-ctrl-playbackrate').evaluate("b => b.classList.remove('open')")
    shot(page, 'slate-watch-controls.png')
    page.evaluate("() => { window.__railNodes = [document.getElementById('btr-sl-tabs'), document.getElementById('btr-sl-outline')]; }")
    page.evaluate("setScreen('web')")
    page.wait_for_function("!document.querySelector('.btr-sl-heat')")
    assert page.evaluate(glass) == 'none'
    assert page.evaluate("getComputedStyle(document.querySelector('.bpx-player-pbp')).visibility") == 'visible'
    expect(page.locator('.bpx-player-ctrl-wide')).to_have_attribute('aria-label', '宽屏')
    assert page.locator('.bpx-player-ctrl-wide').get_attribute('tabindex') is None
    assert not shown('#btr-sl-ambient')
    page.evaluate("setScreen('wide')")
    page.wait_for_function("!!document.querySelector('.btr-sl-heat')")
    page.wait_for_function("() => getComputedStyle(document.querySelector('.bpx-player-control-wrap'),'::before').backdropFilter.includes('btr-transport-lens')")
    page.evaluate("setScreen('normal')")
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-tab')")
    # 网页全屏 and back (RG1-2): the strip and 脉络 stay the same nodes, in place, and nothing fades in again.
    page.wait_for_timeout(120)
    kept = page.evaluate("""() => { const [t, o] = window.__railNodes; return {same: t === document.getElementById('btr-sl-tabs') && o === document.getElementById('btr-sl-outline'),
      fading: o ? o.getAnimations().filter(a => a.playState === 'running').map(a => a.animationName || a.constructor.name) : [], inClass: !!o?.classList.contains('in')}; }""")
    assert kept['same'] and not kept['fading'] and not kept['inClass'], ('the rail is kept through 网页全屏', kept)
    ok('倍速菜单还在按钮正上方 41px、在视口内，它的祖先没有 transform / filter / backdrop-filter；网页全屏时玻璃和曲线都收起，宽屏时保留')

    # ---------- 宽屏 on and off: a crossfade, not a cut (MO1-11) ----------
    # B 站 switches on the button's click; the click starts one view transition of type btr-wide and reaches B 站's
    # button inside it (once the old frame is taken), which holds that frame until data-screen has changed, then fades.
    page.evaluate("""() => { document.querySelector('.bpx-player-ctrl-wide').onclick = () => setScreen(isWide ? 'normal' : 'wide');
      window.vtLog = []; window.vtPic = []; window.vtTiming = [];
      window.vtTick = setInterval(() => {
        const on = document.documentElement.matches(':active-view-transition-type(btr-wide)');
        vtLog.push(on);
        // R2-5: while it runs, the picture is captured on its own and only its live new image is drawn.
        if (on && !vtTiming.length) {
          const group = document.getAnimations().find(a => a.effect?.pseudoElement === '::view-transition-group(btr-wide-picture)' &&
            a.effect.getTiming().duration === 330);
          if (group) vtTiming.push(...group.effect.getKeyframes().map(k => [k.easing, !!k.transform, !!(k.width || k.height)]));
        }
        if (on) vtPic.push([getComputedStyle(document.querySelector('.bpx-player-video-area')).viewTransitionName,
          getComputedStyle(document.documentElement, '::view-transition-old(btr-wide-picture)').opacity,
          document.getAnimations().filter(a => /btr-wide-picture/.test(a.effect?.pseudoElement || '')).map(a => a.effect.pseudoElement).sort().join()]);
      }, 10); }""")
    # Some native overlays keep their open/expanded marker when hidden.
    # Only a visible overlay can own Escape.
    page.evaluate("""() => { const d = document.createElement('dialog'); d.id = 'hidden-dialog';
      d.open = true; d.style.display = 'none'; document.body.append(d); }""")
    # On software renderers snapshot preparation can take longer than the
    # animation itself. Observe both edges, then check the real keyframes below.
    def completed_wide_turn():
        page.wait_for_function("""vtLog.includes(true) && vtLog.at(-1) === false &&
          !document.documentElement.matches(':active-view-transition-type(btr-wide)')""", timeout=2500)
        return page.evaluate('vtLog')

    for want, esc in (('wide', False), ('normal', False), ('wide', False), ('normal', True)):
        page.evaluate('vtLog.length = 0; vtPic.length = 0; vtTiming.length = 0')
        if esc:
            page.keyboard.press('Escape')
        else:
            page.locator('.bpx-player-ctrl-wide').click(force=True)
        page.wait_for_function(f"document.querySelector('.bpx-player-container').dataset.screen === '{want}'")
        log = completed_wide_turn()
        assert any(log) and not log[-1], (want, 'one view transition of type btr-wide ran and ended', log[:5], log[-5:])
        assert sum(1 for a, b in zip(log, log[1:]) if b and not a) <= 1, ('one transition per press', want)
        timing = page.evaluate('vtTiming')
        assert timing == [['linear', True, False]] * 2, ('no second easing or layout track', want, timing)
        pic = page.evaluate('vtPic')
        assert pic and all(n == 'btr-wide-picture' for n, _, _ in pic), ('the picture is its own capture', want, pic[:3])
        assert all(o == '0' for _, o, _ in pic), ('the old picture is never drawn', want, pic[:3])
        moving = [a for _, _, a in pic if a]
        assert moving and all(a == '::view-transition-group(btr-wide-picture)' for a in moving), ('only the box moves; no image crossfade', want, moving[:3])
    # A scripted click (player-tweaks' default size does one on load) is not held: it switches at once with no fade,
    # and a reader's click right after it is not swallowed.
    page.evaluate('vtLog.length = 0')
    page.evaluate("document.querySelector('.bpx-player-ctrl-wide').click()")
    assert page.evaluate("document.querySelector('.bpx-player-container').dataset.screen") == 'wide', 'a scripted click reaches B 站 at once'
    page.locator('.bpx-player-ctrl-wide').click(force=True)
    page.wait_for_function("document.querySelector('.bpx-player-container').dataset.screen === 'normal'", timeout=1500)
    log = completed_wide_turn()
    assert sum(1 for a, b in zip([False] + log, log) if b and not a) == 1, ('only the reader click fades', log[:8])
    page.evaluate("clearInterval(vtTick); document.querySelector('#hidden-dialog').remove()")
    assert page.evaluate("document.documentElement.getAttribute('data-btr-rail-tab')"), 'back to the two columns'
    ok('宽屏开关：点击时起一次同文档视图过渡（类型 btr-wide），点击在旧画面截下后再交给 B 站的按钮，旧画面停住直到 B 站换好布局，再过渡到新布局，不是硬切；画面是单独截取的一张，只画新画面、从旧位置移动缩放过去，不出现新旧两张叠在一起；鼠标进出和 Esc 退出都走同一条路径')

    # B 站's wide control can arrive before its tooltip area. There must only
    # be one hint, anchored to the same control even inside the cinema transform.
    wide = page.locator('.bpx-player-ctrl-wide')
    expect(wide).to_have_attribute('aria-label', '影院模式 · 宽屏')
    wide.hover()
    assert wide.evaluate("b => getComputedStyle(b, '::after').content") == '"影院模式 · 宽屏"'
    page.mouse.move(8, 160)
    wide.evaluate("""b => {
      const p = b.closest('.bpx-player-container'), area = document.createElement('div');
      area.className = 'bpx-player-tooltip-area';
      area.innerHTML = '<div class="bpx-player-tooltip-item" data-name="ctrl:widescreen" style="position:fixed;left:5px;top:5px;visibility:hidden;opacity:0"><div class="bpx-player-tooltip-title">宽屏模式</div></div>';
      area.insertAdjacentHTML('beforeend', '<div class="bpx-player-tooltip-item" data-name="ctrl:fullscreen">全屏</div>');
      p.append(area); p.dataset.ctrlHidden = 'true';
      // Start from whatever sits right before 宽屏: B 站's control, or our 观影工具 button inside its shadow root.
      const prev = b.previousElementSibling, inner = prev.shadowRoot?.querySelector('button');
      window.tabFrom = inner ? null : prev; if (!inner) prev.tabIndex = 0; (inner || prev).focus();
      window.wideClicks = 0; b.addEventListener('click', window.countWide = () => wideClicks++);
    }""")
    tip = page.locator('.bpx-player-tooltip-item[data-name="ctrl:widescreen"]')
    page.keyboard.press('Tab')
    expect(wide).to_be_focused()
    expect(wide).to_have_css('outline-width', '2px')
    expect(tip).to_be_visible()
    other_tip = page.locator('.bpx-player-tooltip-item[data-name="ctrl:fullscreen"]')
    expect(other_tip).to_be_hidden()
    expect(tip).to_have_css('pointer-events', 'none')
    expect(tip.locator('.bpx-player-tooltip-title')).to_be_hidden()
    assert wide.evaluate("b => getComputedStyle(b, '::after').content") == 'none'
    for presses, label in enumerate(('影院模式 · 宽屏', '退出影院模式 · 宽屏', '影院模式 · 宽屏')):
        if presses:
            # On a visible Edge window moving the pointer can dismiss a hint
            # without blurring this control. Enter must still work exactly once.
            page.mouse.move(22 + presses, 152)
            expect(wide).to_be_focused()
            expect(tip).to_be_hidden()
            page.keyboard.press('Enter')
            expect(tip).to_be_visible()
            expect(wide).to_have_attribute('aria-label', label)
            page.wait_for_function("!document.documentElement.matches(':active-view-transition-type(btr-wide)')")
        assert page.evaluate('wideClicks') == presses
        assert tip.evaluate("t => getComputedStyle(t, '::before').content") == f'"{label}"'
        b, t = wide.bounding_box(), tip.bounding_box()
        assert abs(t['x'] + t['width'] / 2 - b['x'] - b['width'] / 2) < 1 and t['y'] + t['height'] < b['y'] - 20, (t, b)
    page.keyboard.press('Tab')
    expect(tip).to_be_hidden()
    expect(other_tip).to_be_visible()
    page.wait_for_function("getComputedStyle(document.querySelector('.bpx-player-control-wrap'),'::before').opacity === '0'")
    wide.evaluate("""b => {
      const p = b.closest('.bpx-player-container');
      p.querySelector('.bpx-player-tooltip-area').remove(); p.dataset.ctrlHidden = 'false';
      window.tabFrom?.removeAttribute('tabindex'); b.removeEventListener('click', window.countWide);
    }""")
    ok('宽屏按钮提示影院模式，原生提示和后备文字互斥。Tab 显示焦点，Enter 各进出一次，离焦后控制栏恢复收起')

    # ---------- ambient light ----------
    amb = page.locator('#btr-sl-ambient')
    page.wait_for_function("document.querySelector('#btr-sl-ambient img')?.classList.contains('in')")
    # Outside the tree Vue renders, even while it hydrates: a layer at the start of <body>, before #app. B 站's columns
    # get no z-index of ours.
    assert amb.evaluate("a => a.parentElement === document.body && !!(a.compareDocumentPosition(document.getElementById('app')) & Node.DOCUMENT_POSITION_FOLLOWING)")
    # (B 站 gives .left-container.scroll-sticky its own z-index:1, as in this fixture; the rail has none.)
    assert page.evaluate("getComputedStyle(document.querySelector('.video-container-v1 > .right-container')).zIndex") == 'auto'
    assert page.evaluate("document.documentElement.style.getPropertyValue('--btr-sl-progress')") == ''
    # Back from 宽屏 just above: studio.js resizes the player's box in one frame pass and the light follows it in the
    # next, so it is checked once the layout has left 宽屏 and that pass has run.
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-studio-wide')", timeout=1000)
    page.wait_for_function("""() => { const a = document.querySelector('#btr-sl-ambient img')?.getBoundingClientRect(), p = document.getElementById('bilibili-player')?.getBoundingClientRect();
      return !!a && !!p && Math.abs(a.left + a.width / 2 - (p.left + p.width / 2)) < 2; }""", timeout=1000)
    assert amb.evaluate('el => el.getBoundingClientRect().top + scrollY <= 0'), 'no bright seam above the light'
    ab, pl = amb.locator('img').bounding_box(), rect('#bilibili-player')
    assert abs(ab['x'] + ab['width'] / 2 - (pl['x'] + pl['w'] / 2)) < 2, (ab, pl)
    page.wait_for_timeout(1700)
    assert amb.locator('img').evaluate("i => getComputedStyle(i).opacity") == '0.34'
    assert 'blur(16px)' in amb.locator('img').evaluate("i => getComputedStyle(i).filter")
    assert amb.locator('img').evaluate("i => i.getAttribute('src')").endswith('@64w_36h_1c.webp'), 'the smallest cover is enough for a light'
    ok('环境光：64×36 的小封面放大、模糊 16px 垫在播放器后面，浅色压到 0.07，居中对齐播放器')

    # ---------- AI: verdict line from the cache ----------
    local(aiCache={'v': 1, 'items': {f'{BVID}:123:brief:test-model:subtitle': {'text': '结论：挑着看\n一句话：干货在中段，标题没有夸大。\n只看这几段：\n- 04:12-10:25 日本那段\n- 13:10 结尾', 'at': 1, 'used': 1}}})
    verdict = page.locator('#btr-sl-verdict')
    expect(verdict).to_be_visible()
    expect(verdict).to_have_text('速览重点在 04:12–10:25 和 13:10')
    assert rect('.video-info-container')['bottom'] <= rect('#btr-sl-verdict')['y'] < rect('#arc_toolbar_report')['y']
    verdict.get_by_role('button', name='跳到 13:10').click()
    assert page.evaluate("document.querySelector('video').currentTime") == 790
    local(aiCache={'v': 1, 'items': {}})
    expect(verdict).to_have_count(0)
    local(aiCache={'v': 1, 'items': {f'{BVID}:123:brief:test-model:subtitle': {'text': '结论：值得全看\n一句话：整期都很扎实。', 'at': 1, 'used': 1}}})
    page.wait_for_timeout(300)
    expect(verdict).to_have_count(0)
    local(aiCache={'v': 1, 'items': {}})
    ok('速览一句话：只在这个视频有缓存的速览结果时出现，只写时间码（「重点在 04:12–10:25 和 13:10」），没有结论词；没有时间点或缓存清掉就不显示')

    # ---------- AI: the 速览 tab ----------
    sw.evaluate("chrome.permissions.contains = async () => true")
    local(aiConfig={'provider': 'custom', 'format': 'openai', 'baseUrl': 'http://127.0.0.1:9/v1', 'model': 'test-model', 'apiKey': ''})
    expect(tab('速览')).to_be_visible()
    tab('速览').click()
    assistant = page.locator('#btr-video-workspace').locator('#watch-assistant')
    expect(assistant).to_be_visible()
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-show') === 'workspace'")
    assert shown('#btr-video-workspace') and not shown('.recommend-list-v1')
    page.locator('#btr-video-workspace').get_by_role('button', name='收起').click()
    empty = tabs.get_by_role('tabpanel')
    expect(empty).to_be_visible()
    expect(empty).to_contain_text('值不值得花这 14 分钟，哪几段值得看')
    assert not shown('#btr-video-workspace')
    empty.get_by_role('button', name='开始').click()
    expect(assistant).to_be_visible()
    expect(empty).to_be_hidden()
    page.locator('#btr-video-workspace').get_by_role('button', name='收起').click()
    tab('弹幕').click()
    sw.evaluate("async () => { for (const t of await chrome.tabs.query({})) await chrome.tabs.sendMessage(t.id, {type: 'ai-open-panel', tab: 'brief', relayed: true}, {frameId: 0}).catch(() => {}); }")
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-tab') === 'brief' && document.documentElement.getAttribute('data-btr-rail-show') === 'workspace'")
    expect(assistant).to_be_visible()
    ok('速览标签：只在 AI 设置好时出现；点开就在工作台里打开 AI 面板，收起后显示「值不值得花这 14 分钟」和「开始」按钮；从别处打开 AI 时自动切到速览')

    # ---------- the description card: placeholders, long text, 展开, the docked mini player ----------
    page.evaluate("scrollTo(0, document.querySelector('#arc_toolbar_report').getBoundingClientRect().top + scrollY - 200)")
    desc_text = page.locator('#v_desc .desc-info-text')
    was = desc_text.evaluate('n => n.textContent')
    one = rect('#v_desc')['h']
    assert abs((one - 16) / 22 - round((one - 16) / 22)) < 0.05 and one > 30, ('whole 22px lines, 16px above them, the tags 12px under them', one)
    desc_text.evaluate("n => { n.textContent = '-'; }")
    page.wait_for_function("document.documentElement.hasAttribute('data-btr-sl-nodesc')")
    tags = rect('.video-tag-container')
    assert not shown('#v_desc') and abs(tags['h'] - 52) < 1 and abs(tags['y'] - rect('#arc_toolbar_report')['bottom'] - 24) < 1.5, ('a "-" description: a card of tags', tags)
    assert page.evaluate("getComputedStyle(document.querySelector('.video-tag-container')).borderTopLeftRadius") == '12px'
    cm_before = rect('#commentapp')['y']
    desc_text.evaluate("n => { n.textContent = Array.from({length: 12}, (_, i) => `第 ${i + 1} 行说明文字，讲这一期的来龙去脉。`).join('\\n'); n.style.whiteSpace = 'pre-line'; }")
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-sl-nodesc')")
    more = page.locator('#btr-sl-more')
    expect(more).to_be_visible()
    expect(more).to_have_text('展开')
    folded, mb, tb = rect('#v_desc .basic-desc-info'), rect('#btr-sl-more'), rect('.video-tag-container .tag-panel')
    assert abs(folded['h'] - 66) < 0.5, ('three lines from the start', folded)
    card, col = rect('#v_desc'), rect('.left-container')
    assert abs(card['w'] - col['w']) < 1 and abs(rect('.video-tag-container')['w'] - card['w']) < 1, ('the card on both edges of the column', card, col)
    # The measure: 644px, growing with a wide column (half the card's text box) to at most 760px, 64px clear of 展开's edge.
    measure = min(max(644, min(760, (card['w'] - 40) / 2)), card['w'] - 104)
    # 展开 next to what it opens (D1-11): its right edge 64px past where the text can end (the measure, half the
    # column), on the tag row; on a narrow card 20px in from the card's right edge.
    col_measure = min(max(644, min(760, col['w'] / 2)), col['w'])
    want_right = min(card['right'] - 20, col['x'] + col_measure + 84)
    assert abs(mb['right'] - want_right) < 1 and abs((mb['y'] + mb['h'] / 2) - (tb['y'] + tb['h'] / 2)) < 1.5, ('展开 after the measure, on the tag row', mb, tb, card, want_right)
    assert mb['x'] - tb['right'] <= 64, ('展开 close to the tags', mb, tb)
    assert tb['right'] <= card['x'] + 20 + measure + 0.5 and rect('#v_desc .basic-desc-info')['right'] <= card['x'] + 20 + measure + 0.5, 'text and tags keep one measure'
    assert mb['x'] - (card['x'] + 20 + measure) >= 16, ('air between the measure and 展开', mb, card)
    cm_folded = rect('#commentapp')['y']
    assert abs(cm_folded - rect('.video-tag-container')['bottom'] - 48) < 1.5, '展开 takes no height'
    more.click()
    page.wait_for_function("document.documentElement.hasAttribute('data-btr-sl-descopen')")
    expect(more).to_have_text('收起')
    assert rect('#v_desc .basic-desc-info')['h'] > 200
    page.evaluate("scrollTo(0, document.querySelector('#btr-sl-more').getBoundingClientRect().top + scrollY - 500)")
    at = rect('#btr-sl-more')['y']
    more.click()
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-sl-descopen')")
    assert abs(rect('#btr-sl-more')['y'] - at) < 1.5, ('收起 leaves the button under the pointer, the folded card right above it', at, rect('#btr-sl-more'))
    page.evaluate("scrollTo(0, document.querySelector('#arc_toolbar_report').getBoundingClientRect().top + scrollY - 200)")
    assert abs(rect('#commentapp')['y'] - cm_folded) < 1
    desc_text.evaluate("(n, t) => { n.textContent = t; n.style.whiteSpace = ''; }", was)
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-sl-nodesc')")
    page.wait_for_timeout(1700)
    expect(more).to_be_hidden()
    assert cm_before > 0
    # The dock is decided before the switch (RG1-6): the attribute is on while the player is still in the page, so the
    # first mini frame is already docked; a dragged player (B 站 writes left/top) is left where it was put.
    page.wait_for_function("document.documentElement.hasAttribute('data-btr-sl-minidock')")
    page.evaluate("setScreen('mini')")
    radius = "getComputedStyle(document.querySelector('.bpx-player-container')).borderTopLeftRadius"
    assert page.evaluate(radius) not in ('', '0px'), 'docked in the frame of the switch (the dock rules apply at once)'
    page.evaluate("document.querySelector('.bpx-player-container').setAttribute('style', 'left: 120px; top: 80px;')")
    assert page.evaluate(radius) == '0px', 'a dragged player is left to B 站 at once'
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-sl-minidock')")
    page.evaluate("document.querySelector('.bpx-player-container').removeAttribute('style')")
    page.evaluate("setScreen('normal')")
    page.wait_for_function("document.documentElement.hasAttribute('data-btr-sl-minidock')")
    page.evaluate('scrollTo(0, 0)')
    ok('简介卡片：只有「-」时只剩标签卡片；卡片两边对齐播放器、正文按阅读行宽；长简介从一开始就是三行，「展开」紧跟在正文行宽后面、和标签同一行、不占高度，点开看全文再收起；滚动小窗停回视频一栏')

    # ---------- another part of this video, the pointer on the 选集 list (R2-1, F3) ----------
    # The new part's rows come at once (never the old part's, dimmed, while the pointer stays); only the height waits
    # for the pointer to leave the rail, so the 选集 row just clicked does not move under it, and then eases once.
    page.wait_for_function("document.querySelector('#btr-sl-outline')?.querySelectorAll('.btr-sl-ol button[data-i]').length === 6")
    h1 = rect('#btr-sl-outline')['h']
    assert abs(h1 - 240) < 0.5, h1
    tab('选集').click()
    item = rect('.video-pod__item:nth-child(2)')
    page.mouse.move(item['x'] + 40, item['y'] + item['h'] / 2)
    page.wait_for_timeout(300)
    page.evaluate("bv => { history.pushState({}, '', `/video/${bv}/?p=2`); }", BVID)
    page.wait_for_function("document.querySelector('#btr-sl-outline').classList.contains('stale')")
    assert abs(rect('#btr-sl-outline')['h'] - h1) < 0.5, 'waiting for the part: the old rows dimmed at their height'
    page.evaluate("bv => fetch(`https://api.bilibili.com/x/player/wbi/v2?bvid=${bv}&cid=124&p=2`).then(r => r.json())", BVID)
    page.wait_for_function("[...document.querySelectorAll('#btr-sl-outline .btr-sl-ol .nm')].map(n => n.textContent).join() === '第二部分：开场,第二部分：正题'")
    o = page.evaluate("(() => { const o = document.querySelector('#btr-sl-outline'); return {stale: o.classList.contains('stale'), held: o.classList.contains('held'), h: o.getBoundingClientRect().height, vh: parseFloat(document.documentElement.style.getPropertyValue('--btr-sl-outline-h'))}; })()")
    assert not o['stale'] and o['held'] and abs(o['h'] - h1) < 0.5 and o['vh'] == 24 + 2 * 32 + 24, ('the new rows at once, the height held under the pointer', o)
    assert abs(rect('.video-pod__item:nth-child(2)')['y'] - item['y']) < 0.5, 'the 选集 row under the pointer stays put'
    page.mouse.move(rect('#arc_toolbar_report')['x'] + 10, rect('#arc_toolbar_report')['y'] + 10)
    page.wait_for_function("!document.querySelector('#btr-sl-outline').classList.contains('held')")
    eased = page.evaluate("getComputedStyle(document.querySelector('#btr-sl-outline')).transitionProperty")
    assert 'height' in eased, ('let go, the block eases to its height once', eased)
    page.wait_for_function("Math.abs(document.querySelector('#btr-sl-outline').getBoundingClientRect().height - 112) < 0.5", timeout=2000)
    # Back to part 1 with the pointer elsewhere: rows and height together, in one frame.
    page.wait_for_timeout(700)
    page.evaluate("bv => { history.pushState({}, '', `/video/${bv}/`); askPlayer(bv); }", BVID)
    page.wait_for_function("document.querySelector('#btr-sl-outline')?.querySelectorAll('.btr-sl-ol button[data-i]').length === 6 && !document.querySelector('#btr-sl-outline').classList.contains('stale')")
    assert abs(rect('#btr-sl-outline')['h'] - 240) < 0.5, 'the decided height at once'
    assert 'height' not in page.evaluate("getComputedStyle(document.querySelector('#btr-sl-outline')).transitionProperty")
    tab('弹幕').click()
    ok('换分P、指针还在选集上：新分P的脉络行立刻换上（不再显示上一P变淡的旧行），高度先保持，选集里刚点的那一行不动；指针离开右栏后高度平滑过渡一次；指针不在右栏时行和高度同一帧一起换')

    # ---------- moving to another video inside the page ----------
    OTHER = 'BV1AbCdEfGhJ'
    local(aiCache={'v': 1, 'items': {f'{OTHER}:9:outline:test-model:subtitle': {'text': '00:00 开场｜a\n02:00 第一段｜b\n08:00 第二段｜c', 'at': 2, 'used': 2}}})
    page.wait_for_function("JSON.parse(localStorage.getItem('btr-slate-outline-idx') || '{}').BV1AbCdEfGhJ?.n === 3", timeout=3000)
    held = rect('#btr-sl-outline')['h']
    page.evaluate("bv => { document.querySelector('.bpx-player-ctrl-viewpoint-menu').replaceChildren(); history.pushState({}, '', `/video/${bv}/`); }", OTHER)
    page.wait_for_function("document.querySelector('#btr-sl-outline')?.classList.contains('stale')")
    for _ in range(2):
        assert abs(rect('#btr-sl-outline')['h'] - held) < 1, 'the block under the pointer keeps its height until the next video is decided'
        page.wait_for_timeout(400)
    page.evaluate("bv => askPlayer(bv)", OTHER)
    page.wait_for_function("document.querySelector('#btr-sl-outline .btr-sl-src')?.textContent === 'AI 整理' && !document.querySelector('#btr-sl-outline').classList.contains('stale')")
    expect(page.locator('#btr-sl-outline .btr-sl-ol button')).to_have_count(3)
    expect(page.locator('#btr-sl-outline .btr-sl-ol .nt').nth(1)).to_have_text('b')
    # Taken in one frame, with the content (F2/F3): no height ease on a move, so nothing under it slides.
    assert abs(rect('#btr-sl-outline')['h'] - (24 + 3 * 48 + 24)) < 0.5, 'the new decided height at once: three AI rows with notes'
    assert 'height' not in page.evaluate("getComputedStyle(document.querySelector('#btr-sl-outline')).transitionProperty")
    assert not page.evaluate("document.documentElement.hasAttribute('data-btr-sl-arrive')"), 'no arrival on a move inside the page'
    # The pointer in the rail, a move to another video: until B 站 puts the new title up the old rows stay, dimmed, at
    # their height; then the new video's rows and height come together, at once, even with the pointer still in the
    # rail (B 站 has swapped the cards with the title).
    strip = rect('#btr-sl-tabs')
    page.mouse.move(strip['x'] + strip['w'] - 40, strip['y'] + 20)
    page.wait_for_timeout(1700)
    kept = rect('#btr-sl-outline')['h']
    page.evaluate("bv => { history.pushState({}, '', `/video/${bv}/`); askPlayer(bv); }", 'BV1HhHhHhHhH')
    page.wait_for_function("document.documentElement.getAttribute('data-btr-sl-outline') !== 'ai'")
    page.wait_for_timeout(600)
    assert abs(rect('#btr-sl-outline')['h'] - kept) < 0.5 and page.evaluate("document.querySelector('#btr-sl-outline').classList.contains('stale')"), ('held while pointed at', kept, rect('#btr-sl-outline'), page.evaluate("document.elementFromPoint(%d, %d)?.outerHTML.slice(0, 80)" % (strip['x'] + strip['w'] - 40, strip['y'] + 20)))
    page.evaluate("t => { document.querySelector('h1.video-title').textContent = t; }", '另一个视频：标题换上来了')
    page.wait_for_function("!document.querySelector('#btr-sl-outline').classList.contains('stale')", timeout=1000)
    assert abs(rect('#btr-sl-outline')['h'] - page.evaluate("parseFloat(document.documentElement.style.getPropertyValue('--btr-sl-outline-h'))")) < 0.5, 'then the new height, at once'
    assert not page.evaluate("document.querySelector('#btr-sl-outline').classList.contains('held')"), 'another video: never held under the pointer'
    page.mouse.move(rect('#arc_toolbar_report')['x'] + 10, rect('#arc_toolbar_report')['y'] + 10)
    # A video with neither, while AI is set up: one quiet offer, which runs only on a click (into the outline tab).
    THIRD = 'BV1QqQqQqQqQ'
    page.evaluate("bv => { history.pushState({}, '', `/video/${bv}/`); askPlayer(bv); }", THIRD)
    page.wait_for_timeout(600)
    page.evaluate("t => { document.querySelector('h1.video-title').textContent = t; }", '第三个视频')
    page.wait_for_function("document.documentElement.getAttribute('data-btr-sl-outline') === 'ask' && !document.querySelector('#btr-sl-outline').classList.contains('stale')")
    ask = page.locator('#btr-sl-outline').get_by_role('button', name='用 AI 梳理')
    expect(ask).to_be_visible()
    page.wait_for_timeout(450)
    assert abs(rect('#btr-sl-outline')['h'] - 56) < 0.5, 'one 32px line and the gap'
    expect(page.locator('#btr-sl-outline .btr-sl-ol')).to_have_count(0)
    ask.click()
    expect(page.locator('#btr-video-workspace').locator('#watch-assistant')).to_be_visible()
    page.locator('#btr-video-workspace').get_by_role('button', name='收起').click()
    ok('页内换视频：B 站换上新标题之前，脉络保持原高度、变淡；没有 UP 主分段时用缓存的 AI 大纲（标「AI 整理」，带一行说明），和 B 站换内容同一帧直接换成新的预定高度，不滑动；两样都没有且 AI 可用时只有一行「用 AI 梳理」，点了才打开大纲')

    if PREVIEW:
        page.evaluate("scrollTo(0, 0)")
        page.evaluate("([bv, items]) => { document.querySelector('.bpx-player-ctrl-viewpoint-menu').innerHTML = items; history.pushState({}, '', `/video/${bv}/`); }", [BVID, VIEWPOINTS])
        local(aiCache={'v': 1, 'items': {f'{BVID}:123:brief:test-model:subtitle': {'text': '结论：挑着看\n一句话：干货在 04:12-10:25 和 13:10，标题没有夸大。', 'at': 1, 'used': 1}}})
        page.wait_for_timeout(11000)
        tab('选集').click()
        page.evaluate('playAt(300)')
        page.wait_for_timeout(500)
        shot(page, 'slate-watch-light.png')
        page.evaluate("scrollTo(0, 760)"); page.wait_for_timeout(300)
        shot(page, 'slate-watch-light-below.png')
        page.evaluate("scrollTo(0, 0)")
        cfg(uiTheme='dark')
        page.wait_for_function("document.documentElement.hasAttribute('data-btr-slate-dark')", timeout=5000)
        page.wait_for_timeout(1500)
        shot(page, 'slate-watch-dark.png')
        page.evaluate("scrollTo(0, 760)"); page.wait_for_timeout(300)
        shot(page, 'slate-watch-dark-below.png')
        page.evaluate("scrollTo(0, 0)")
        cfg(uiTheme='system')

    # ---------- off: nothing left behind ----------
    cfg(slateEnabled=False)
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-slate')")
    page.wait_for_function("!document.querySelector('#btr-sl-tabs,#btr-sl-verdict,#btr-sl-outline,#btr-sl-more,#btr-sl-ambient,.btr-sl-heat')")
    # Facts about this document stay: the page's own view_points (slate-early.js) and "the UP card was parsed", "the
    # danmaku bar is mounted", "the comments are in" (slate-boot.js sets each once; dropping one would bring a blank or
    # a hold back over a region that is already there when 场记 is turned back on), and that each region's fade has
    # played (J-04: turned back on, a region already on screen must not fade in again).
    left = page.evaluate("[...document.documentElement.attributes].map(a => a.name).filter(n => n.startsWith('data-btr-rail') || (n.startsWith('data-btr-sl-') && !n.startsWith('data-btr-sl-vp') && !['data-btr-sl-upin', 'data-btr-sl-sendin', 'data-btr-sl-cmtin', 'data-btr-sl-upshown', 'data-btr-sl-sendshown', 'data-btr-sl-cmtshown'].includes(n)))")
    assert left == [], left
    assert page.evaluate("document.documentElement.style.getPropertyValue('--btr-sl-progress')") == ''
    assert page.evaluate("getComputedStyle(document.querySelector('.up-panel-container')).position") != 'fixed', 'the UP card is back in the rail'
    assert page.evaluate("getComputedStyle(document.querySelector('.pubdate-ip-text')).fontSize") != '0px'
    assert shown('.video-pod') and shown('.recommend-list-v1') and shown('#danmukuBox')
    assert rect('.video-info-container')['y'] < rect('#playerWrap')['y'], 'the title goes back above the player'
    assert page.evaluate("getComputedStyle(document.querySelector('.bpx-player-pbp')).visibility") == 'visible'
    expect(page.locator('.bpx-player-ctrl-wide')).to_have_attribute('aria-label', '宽屏')
    assert page.locator('.bpx-player-ctrl-wide').get_attribute('tabindex') is None
    cfg(slateEnabled=True)
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-tab') && document.querySelector('.btr-sl-heat')")
    ok('关掉场记：标签、脉络、速览行、展开、环境光、高能曲线和属性全部撤掉，日期和 UP 主卡片回到 B 站原样；再打开立刻回来')

    # ---------- hydration: the first frame is the arranged page; nothing of ours inside #app until Vue 2 has it ----------
    # No remembered tab in this tab: 选集 shows first (a list of six). A cached 速览 for this video: its line's row is
    # held from the first pass (the brief index), so the byline does not move when the line comes in.
    page.evaluate("sessionStorage.removeItem('btr-slate-rail-tab-pod'); sessionStorage.removeItem('btr-slate-rail-tab')")
    local(aiCache={'v': 1, 'items': {f'{BVID}:123:brief:test-model:subtitle': {'text': '结论：挑着看\n一句话：干货在中段。\n只看这几段：\n- 04:12-10:25 日本那段', 'at': 3, 'used': 3}}})
    page.wait_for_function("bv => bv in JSON.parse(localStorage.getItem('btr-slate-brief-idx') || '{}')", arg=BVID, timeout=3000)
    page.goto(VIDEO + '?ssr=1')
    page.wait_for_function("document.documentElement.getAttribute('data-btr-studio') === 'left' && document.documentElement.getAttribute('data-btr-sl-outline') === 'up'")
    page.wait_for_timeout(1500)
    ours = "document.querySelector('#app').querySelectorAll('#btr-sl-tabs,#btr-sl-outline,#btr-sl-more,#btr-sl-verdict,#btr-sl-ambient,#btr-video-workspace').length"
    assert page.evaluate(ours) == 0, 'still server-rendered: none of our nodes inside #app'
    assert not page.evaluate("document.documentElement.hasAttribute('data-btr-rail-tab')")
    assert page.evaluate("getComputedStyle(document.querySelector('.right-container-inner'), '::before').height") == '280px', '脉络 240 + the strip 40, and its hairline, held'
    assert page.evaluate("getComputedStyle(document.querySelector('.pubdate-ip-text'), '::after').content") == json.dumps(short, ensure_ascii=False), 'the short date before Vue'
    assert page.evaluate("document.documentElement.hasAttribute('data-btr-sl-byline')") and page.evaluate("getComputedStyle(document.querySelector('.up-panel-container')).position") == 'fixed'
    SNAP = """() => Object.fromEntries(['.video-pod', '.video-pod__body', '.up-panel-container', '#arc_toolbar_report', '#v_desc', '.video-tag-container', '#commentapp', '#playerWrap']
      .map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [s, [Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10]]; }))"""
    # 脉络 and the strip's labels are drawn before Vue, outside #app, exactly over the held place.
    page.wait_for_function("document.querySelectorAll('body > #btr-sl-railtop #btr-sl-outline .btr-sl-ol button').length === 6")
    early = page.evaluate('''() => { const r = e => { const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; };
      const inner = document.querySelector('.right-container-inner'), cs = getComputedStyle(inner, '::before'), ir = inner.getBoundingClientRect();
      return {layer: r(document.getElementById('btr-sl-railtop')), outline: r(document.querySelector('#btr-sl-railtop #btr-sl-outline')), tabs: r(document.querySelector('#btr-sl-railtop #btr-sl-tabs')),
        labels: [...document.querySelector('#btr-sl-tabs').shadowRoot.querySelectorAll('.tab:not([hidden])')].map(b => b.textContent), reserveH: parseFloat(cs.height) + 1,
        innerX: Math.round(ir.x + parseFloat(getComputedStyle(inner).paddingLeft)), innerW: Math.round(inner.clientWidth - parseFloat(getComputedStyle(inner).paddingLeft) - parseFloat(getComputedStyle(inner).paddingRight))}; }''')
    assert early['outline'][3] == 240 and early['tabs'][1] == early['outline'][1] + 240 and early['tabs'][3] == 41, early
    assert early['layer'][3] == early['reserveH'] and early['layer'][0] == early['innerX'] and early['layer'][2] == early['innerW'], early
    assert early['labels'][0] == '选集' and '接下来' not in early['labels'], early
    SNAP = SNAP.replace("'#playerWrap']", "'#playerWrap', '#btr-sl-outline', '#btr-sl-tabs']")
    shown_before = [s_ for s_ in ['#danmukuBox', '.video-pod', '.recommend-list-v1'] if shown(s_)]
    # Six episodes are a short list: its recommendations are under it before Vue has hydrated, with the quiet 接下来,
    # so the rail comes in with them rather than having them pop in at hydration (R42F-1).
    assert shown_before == ['.video-pod', '.recommend-list-v1'], shown_before
    assert page.evaluate("document.documentElement.hasAttribute('data-btr-sl-podshort')")
    assert page.evaluate("getComputedStyle(document.querySelector('.recommend-list-v1'), '::before').content") == '"接下来"'
    rec_before = rect('.recommend-list-v1')
    # A tab clicked before Vue has hydrated is not lost: it is remembered and its blocks show at once (B 站's tree is
    # not touched); clicked back, the page is as it was.
    tabpos = lambda name: page.evaluate("n => { const b = [...document.querySelector('#btr-sl-tabs').shadowRoot.querySelectorAll('.tab')].find(b => b.textContent.startsWith(n)).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }", name)
    page.mouse.click(*tabpos('弹幕'))
    page.wait_for_function("document.documentElement.getAttribute('data-btr-sl-memtab-pod') === 'danmaku'", timeout=2000)
    assert page.evaluate("sessionStorage.getItem('btr-slate-rail-tab-pod')") == 'danmaku'
    after_click = [s_ for s_ in ['#danmukuBox', '.video-pod', '.recommend-list-v1'] if shown(s_)]
    assert after_click == ['#danmukuBox'], after_click
    assert page.evaluate(ours) == 0 and not page.evaluate("document.documentElement.hasAttribute('data-btr-rail-tab')")
    page.mouse.click(*tabpos('选集'))
    page.wait_for_function("document.documentElement.getAttribute('data-btr-sl-memtab-pod') === 'pod'", timeout=2000)
    page.mouse.move(5, 5)
    page.wait_for_timeout(400)
    assert [s_ for s_ in ['#danmukuBox', '.video-pod', '.recommend-list-v1'] if shown(s_)] == ['.video-pod', '.recommend-list-v1']
    assert rect('.recommend-list-v1') == rec_before, 'back under 选集, where it was'
    SNAP = SNAP.replace("'#playerWrap',", "'#playerWrap', '.recommend-list-v1',")
    # The card is on the byline: the like pill and 分享 (server-rendered) are drawn with the row, 24px after the card
    # (K3, MO1-5); only the icons at the row's end wait for B 站.
    tb_vis = "() => ['.video-toolbar-left-main', '.video-toolbar-right'].map(s => getComputedStyle(document.querySelector('#arc_toolbar_report ' + s)).visibility)"
    assert page.evaluate(tb_vis) == ['visible', 'hidden'], page.evaluate(tb_vis)
    pill_at = "() => { const c = document.querySelector('.up-panel-container').getBoundingClientRect(), p = document.querySelector('#arc_toolbar_report .video-toolbar-left-main').getBoundingClientRect(); return [Math.round(p.left - c.right), Math.round(p.left), Math.round(p.top)]; }"
    pill_before = page.evaluate(pill_at)
    # ±1: the card's right edge is fractional and Linux CI fonts round the 24px gap to 25.
    assert abs(pill_before[0] - 24) <= 1, ('the pill 24px after the card', pill_before)
    before = page.evaluate(SNAP)
    page.evaluate("document.getElementById('app').removeAttribute('data-server-rendered')")
    page.wait_for_function("document.documentElement.getAttribute('data-btr-rail-tab') && !!document.querySelector('#app #btr-sl-tabs') && !!document.querySelector('#app #btr-sl-outline')", timeout=3000)
    page.wait_for_timeout(500)
    after = page.evaluate(SNAP)
    moved = {k: (before[k], after[k]) for k in before if any(abs(a_ - b_) > 1 for a_, b_ in zip(before[k], after[k])) and k != '.video-pod__body'}
    assert not moved, ('nothing moves when our nodes come in', moved)
    assert abs(before['.video-pod__body'][1] - after['.video-pod__body'][1]) <= 1, 'the list starts where it started'
    assert not page.evaluate("document.getElementById('btr-sl-railtop')"), 'the early layer is gone once its nodes are in the rail'
    # B 站 adds 稿件举报 and 记笔记 after hydration: the cluster then comes in whole, 分享 right next to the icons.
    page.evaluate("""() => { const r = document.querySelector('#arc_toolbar_report .video-toolbar-right');
      for (const c of ['video-note', 'video-complaint']) { const d = document.createElement('div'); d.className = c + ' video-toolbar-right-item'; d.innerHTML = '<svg></svg><span class="video-toolbar-item-text">x</span>'; r.prepend(d); } }""")
    page.wait_for_function("document.documentElement.hasAttribute('data-btr-sl-tbdone')", timeout=2000)
    page.wait_for_timeout(300)
    assert page.evaluate(tb_vis) == ['visible', 'visible']
    assert page.evaluate(pill_at) == pill_before, ('the icons came in and nothing moved', pill_before, page.evaluate(pill_at))
    # 足迹 coming later still (it does on revisits) fills free space at the icons' left end: nothing moves (MO1-6).
    page.evaluate("() => { const d = document.createElement('div'); d.className = 'travel-trace-entry-root'; d.innerHTML = '<div class=\"travel-trace-entry\"><i class=\"travel-trace-entry-icon\"></i></div>'; document.querySelector('#arc_toolbar_report .video-toolbar-right').prepend(d); }")
    page.wait_for_timeout(300)
    assert page.evaluate(pill_at) == pill_before, ('a late 足迹 moves nothing', pill_before, page.evaluate(pill_at))
    assert rect('#arc_toolbar_report .video-toolbar-right')['x'] > rect('#arc_toolbar_report .video-share-wrap')['right'], 'the icons never reach 分享'
    # Hydrated, B 站 draws 分享's count as an absolutely positioned span in a 56px clipped box (real page 2026-12-10):
    # the count stays where it was, as wide as it was, and visible.
    share_before = rect('#arc_toolbar_report .video-share-wrap')
    page.evaluate("""() => { const st = document.createElement('style'); st.textContent = '.video-share-info{position:relative;overflow:hidden;width:56px}.video-share-info-text{position:absolute;left:0;top:0}'; document.head.append(st);
      const old = document.querySelector('#arc_toolbar_report .video-share-info'), d = document.createElement('div'); d.className = 'video-share-info video-toolbar-item-text';
      d.innerHTML = '<span class="video-share-info-text">分享</span>'; old.replaceWith(d); }""")
    page.wait_for_timeout(100)
    share_after, count = rect('#arc_toolbar_report .video-share-wrap'), rect('#arc_toolbar_report .video-share-info')
    assert abs(share_after['x'] - share_before['x']) < 0.5 and abs(share_after['w'] - share_before['w']) < 0.5, ('分享 keeps its box', share_before, share_after)
    assert count['w'] > 20, ('the hydrated count is drawn, not clipped to 0', count)
    assert rect('#arc_toolbar_report .video-toolbar-right')['right'] - rect('#arc_toolbar_report')['right'] > -1, '更多 on the player edge'
    assert page.evaluate("getComputedStyle(document.querySelector('#btr-sl-outline')).animationName") == 'none', 'moved in, not faded in again'
    ob, strip, rail = rect('#btr-sl-outline'), rect('#btr-sl-tabs'), rect('.right-container')
    assert abs(ob['y'] - rail['y']) < 1 and abs(ob['h'] - 240) < 0.5 and abs(strip['y'] - ob['bottom']) < 0.5, (ob, strip, rail)
    assert page.evaluate("getComputedStyle(document.querySelector('.right-container-inner'), '::before').content") == 'none', 'the held place gives way to the real strip'
    assert page.evaluate("document.getElementById('btr-sl-ambient')?.parentElement === document.body")
    expect(page.locator('#btr-sl-verdict')).to_be_visible()
    assert not page.evaluate("document.documentElement.hasAttribute('data-btr-sl-vwait')")
    ok('水合前点的标签不丢：记下并立刻按它显示对应块；水合：首帧就是排好的样子——右栏顶上预留脉络 240px 加标签条 40px 和细线，显示选集，短列表下面已经接着「接下来」推荐；脉络各行和标签文字在 Vue 之前就画在预留位置上（#app 之外的一层，锚定定位）；日期已写短、UP 主卡片已在署名行；Vue 接管后同一批节点挪进右栏原位，B 站的块和我们的块一个像素都不动，也没有任何节点提前进 #app')

    # ---------- the 接下来 cards come in whole (MO1-4, D1-17) ----------
    # Served bare (no cover, no duration until Vue fills them in), the rail waits for the cards in view to be filled
    # and their covers decoded before it is shown, instead of fading in grey boxes that fill a moment later.
    page.goto(VIDEO + '?ssr=1&bare=1')
    page.evaluate('''() => { window.atReady = null; new MutationObserver(() => {
        if (atReady || !document.documentElement.hasAttribute('data-btr-sl-railready')) return;
        atReady = [...document.querySelectorAll('.recommend-list-v1 .video-page-card-small')].filter(c => { const r = c.getBoundingClientRect(); return r.height > 0 && r.top < innerHeight; })
          .map(c => { const i = c.querySelector('.pic-box img'); return [!!i && i.complete && i.naturalWidth > 0, !!c.querySelector('.duration')]; });
      }).observe(document.documentElement, {attributes: true, attributeFilter: ['data-btr-sl-railready']}); }''')
    page.wait_for_function("document.querySelectorAll('body > #btr-sl-railtop #btr-sl-outline .btr-sl-ol button').length === 6")
    page.wait_for_timeout(300)
    assert not page.evaluate("document.documentElement.hasAttribute('data-btr-sl-railready')"), 'the rail waits for the bare cards'
    page.evaluate('''() => document.querySelectorAll('.recommend-list-v1 .video-page-card-small').forEach((c, i) => {
        c.querySelector('a.video-awesome-img').innerHTML = `<div class="b-img"><img class="b-img__inner" src="https://i1.hdslb.com/bfs/archive/rec${i + 1}.jpg@336w_190" alt="" loading="lazy"></div>`;
        const d = document.createElement('span'); d.className = 'duration'; d.textContent = '03:40'; c.querySelector('.pic').after(d); })''')
    page.wait_for_function("document.documentElement.hasAttribute('data-btr-sl-railready')", timeout=2000)
    got = page.evaluate('atReady')
    assert got and all(a and b for a, b in got), ('every card in view had its cover drawn and its duration when the rail was shown', got)
    # B 站 hydrates its covers with loading=lazy (real markup 2026-12-10); the first ones in view are made eager, which a
    # prerendered page needs (a lazy image there starts only once the page is shown). Those further down stay lazy.
    lazy = page.evaluate("[...document.querySelectorAll('.recommend-list-v1 .video-page-card-small .pic-box img')].map(i => i.loading)")
    assert lazy[:len(got)] == ['eager'] * len(got) and 'lazy' in lazy[len(got):], ('only the covers in view are made eager', len(got), lazy)
    ok('接下来的卡片整张进来：B 站先给的卡片没有封面和时长，右栏等首屏的几张被填好、封面加载（首屏几张不再懒加载，预渲染的页面也能提前载好）并解码完才一次显示，不会先出灰块再补图（最多等一会儿）')

    # ---------- Forward from the back/forward cache: plays on only if it was playing ----------
    # Chrome pauses media as the page goes into the cache (after pagehide); the events are dispatched as the browser does.
    page.evaluate('''async () => { const v = document.querySelector('#bilibili-player video'); v.muted = true;
        v.src = 'data:audio/wav;base64,' + btoa('RIFF' + String.fromCharCode(36 + 80000 & 255, 36 + 80000 >> 8 & 255, 1, 0) + 'WAVEfmt ' +
          String.fromCharCode(16,0,0,0, 1,0, 1,0, 64,31,0,0, 64,31,0,0, 1,0, 8,0) + 'data' + String.fromCharCode(128, 56, 1, 0) + String.fromCharCode(128).repeat(80000));
        v.loop = true; await v.play(); }''')
    def trip(playing):
        page.evaluate('''playing => { const v = document.querySelector('#bilibili-player video'); if (!playing) v.pause();
            dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true})); v.pause();
            dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true})); }''', playing)
        page.wait_for_timeout(400)
        return page.evaluate("document.querySelector('#bilibili-player video').paused")
    assert trip(True) is False, 'it was playing when left: it plays on'
    assert trip(False) is True, 'it was paused when left: it stays paused'
    page.evaluate("document.querySelector('#bilibili-player video').pause()")
    ok('从往返缓存前进回到视频页：离开时在播就接着播，离开时暂停就保持暂停')

    # A live media stream exercises real metadata, resize, idle and playback
    # events without needing a network video or an authenticated account.
    cfg(slateEnabled=True, slateMotion=True, slateLight=True, slateLiveLight=False, slateImmersive=True,
        studioEnabled=True, studioSide='right', slateCinemaSize='auto')
    local(slateCinemaTip=True, slateCinemaPinTip=True)
    page.set_viewport_size({'width': 1672, 'height': 937})
    page.goto(VIDEO)
    page.wait_for_function("document.documentElement.dataset.btrCinema === 'normal'")
    page.evaluate("""async () => {
      const f = q => document.querySelector(q), c = document.createElement('canvas');
      c.width = 960; c.height = 540;
      const pen = c.getContext('2d');
      window.paintFilm = setInterval(() => pen.fillRect(0,0,c.width,c.height), 125);
      const v = f('video'); v.srcObject = c.captureStream(8); v.muted = true;
      f('.bpx-player-ctrl-wide').onclick = () => setScreen(isWide ? 'normal' : 'wide');
      f('.bpx-player-sending-bar').innerHTML = '<div class="bpx-player-video-inputbar"><input class="bpx-player-dm-input"></div>';
      await v.play();
    }""")
    idle = "document.documentElement.hasAttribute('data-btr-quiet')"
    page.mouse.move(680, 292)
    page.wait_for_function(idle, timeout=6500)
    page.wait_for_timeout(790)
    def fitted(scale=1, ratio=16/9):
        shape = page.evaluate("""() => {
          const a = document.querySelector('.bpx-player-video-area'), p = a.getBoundingClientRect();
          const r = document.documentElement;
          // Narrow and portrait modes keep a wider transparent plane for controls.
          const w = a.closest('#playerWrap');
          const inset = w.dataset.btrFit === 'portrait' ? parseFloat(getComputedStyle(w).getPropertyValue('--btr-cin-inset')) : 0;
          if (inset && getComputedStyle(a.querySelector('.bpx-player-video-wrap')).clipPath === 'none') throw Error('unmasked player matte');
          return [r.clientWidth,innerHeight,p.x+inset,p.y,p.width-2*inset,p.height,r.scrollWidth-r.clientWidth];
        }""")
        w,h,x,y,a,b,extra = shape
        edge = min(16, math.floor(min(w,h)/80 + .5))
        height = min((w-2*edge)/ratio,h-2*edge)*scale
        assert abs(2*x+a-w) < 1 and abs(2*y+b-h) < 1, shape
        assert abs(b-height) < 1 and abs(a-height*ratio) < 1 and extra == 0, shape
        return shape
    auto = fitted()
    for width,height in [(1360,918),(1420,833),(1672,937)]:
        page.set_viewport_size({'width':width,'height':height})
        page.wait_for_timeout(98)
        assert page.evaluate(idle)
        fitted()
    ok('静置放大后改变窗口大小，画面直接跟随新窗口，不重播入场动画')
    page.evaluate("""() => {
      document.querySelector('video').dispatchEvent(new Event('waiting'));
      document.querySelector('.right-container').dispatchEvent(new Event('scroll'));
    }""")
    page.wait_for_timeout(160)
    assert page.evaluate(idle), 'a rebuffer and internal scroll must leave the picture centred'
    page.evaluate("document.querySelector('video').dispatchEvent(new Event('playing'))")
    page.mouse.move(650, 346)
    page.wait_for_function('!'+idle)
    page.wait_for_timeout(490)
    ok('静置后自动适配内屏比例，缓冲和侧栏滚动保持居中，移动鼠标回到正常大小')

    wide = page.locator('.bpx-player-ctrl-wide')
    wide.click()
    page.wait_for_function("document.documentElement.dataset.btrCinema === 'wide'")
    page.wait_for_timeout(780)
    pinned = fitted()
    assert max(abs(a-b) for a,b in zip(auto,pinned)) < 1, (auto,pinned)
    page.locator('#btr-cinema-compose').click()
    editor = page.locator('.bpx-player-dm-input')
    expect(editor).to_be_focused()
    editor.fill('保留草稿')
    page.keyboard.press('Escape')
    expect(page.locator('#btr-cinema-compose')).to_have_attribute('aria-expanded','false')
    expect(editor).to_have_value('保留草稿')
    assert page.evaluate("document.documentElement.dataset.btrCinema === 'wide'")
    # The actual layer should move smoothly, with no layout loop or
    # snap back to the start while the preference changes direction.
    page.evaluate("""() => {
      const a = document.querySelector('.bpx-player-video-area');
      window.presetFrames = [];
      window.tracePreset = () => {
        const r=a.getBoundingClientRect();
        presetFrames.push([r.width, r.x+r.width/2-innerWidth/2, r.y+r.height/2-innerHeight/2,
          document.documentElement.scrollWidth-innerWidth]);
        window.traceId=requestAnimationFrame(tracePreset);
      };
      tracePreset();
    }""")
    cfg(slateCinemaSize='80')
    page.wait_for_function("presetFrames.some(([w])=>w<1600 && w>1302)", timeout=1800)
    cfg(slateCinemaSize='auto')
    page.wait_for_timeout(110)
    cfg(slateCinemaSize='90')
    page.wait_for_timeout(590)
    samples = page.evaluate("() => {cancelAnimationFrame(traceId);return presetFrames}")
    assert len({round(w) for w, x, y, extra in samples}) > 4, samples[:5]
    assert all(max(abs(x),abs(y),extra)<1 for w,x,y,extra in samples), samples[:5]
    ok('影院画面尺寸可连续反向切换，放大和缩小时画面始终居中')

    fitted(.9)
    page.set_viewport_size({'width': 970, 'height': 886})
    page.wait_for_timeout(790)
    fitted(.9)
    # On Edge's narrowest desktop window the native layout hides the
    # whole row. Check hit testing in addition to the video geometry.
    compact = page.add_style_tag(content='@media(width <= 500px){.bpx-player-control-entity{display:none}}')
    page.set_viewport_size({'width': 492, 'height': 883})
    page.mouse.move(111, 350)
    page.wait_for_timeout(680)
    fitted(.9)
    for selector in ['.bpx-player-ctrl-wide', '.bpx-player-ctrl-full', '#btr-cinema-compose', '.bpx-player-progress-area']:
        assert page.locator(selector).first.evaluate("""el => {
          const r=el.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
          return r.width>0 && r.height>0 && r.x>=0 && r.right<=innerWidth && el.contains(document.elementFromPoint(x,y));
        }"""), selector
    page.locator('#btr-cinema-compose').click()
    expect(editor).to_be_focused()
    expect(editor).to_have_value('保留草稿')
    page.keyboard.press('Escape')
    expect(page.locator('#btr-cinema-compose')).to_have_attribute('aria-expanded','false')
    compact.evaluate('node=>node.remove()')
    page.keyboard.press('Escape')
    page.wait_for_function("document.documentElement.dataset.btrCinema === 'normal'")
    expect(page.locator('#btr-cinema-compose')).to_have_count(0)
    ok('手动影院与自动影院共用尺寸，窄窗继续等比适配，Esc 先收起弹幕并保留草稿，再退出影院')

    # Unlike the draft test, leave focus on B 站's native button.
    page.set_viewport_size({'width': 1672, 'height': 937})
    cfg(slateCinemaSize='auto')
    page.wait_for_timeout(520)
    wide.click()
    page.wait_for_function("document.documentElement.dataset.btrCinema === 'wide'")
    page.wait_for_timeout(690)
    for w,h in [(1342,808),(970,886),(1672,937)]:
        page.set_viewport_size({'width': w, 'height': h})
        page.wait_for_timeout(450)
        fitted()
    wide.focus()
    page.mouse.move(692,329)
    page.wait_for_function(idle, timeout=6700)
    page.mouse.move(333,653)
    page.wait_for_function('!' + idle)
    page.wait_for_timeout(480)
    page.evaluate("""() => {
      const btn = document.querySelector('.bpx-player-ctrl-wide');
      window.switches = 0;
      btn.onclick = () => { ++switches; setScreen(isWide ? 'normal' : 'wide'); };
      // Some players handle Escape on the same window after the extension.
      window.addEventListener('keydown', e => {
        if (e.key === 'Escape' && isWide && e.isTrusted) btn.click();
      }, {once:true});
    }""")
    page.keyboard.press('Escape')
    page.wait_for_timeout(900)
    assert page.evaluate('[isWide, switches]') == [False,1], 'a single Escape must never toggle cinema twice'
    ok('连续改变三次窗口大小后，静置再唤醒，播放器和扩展同时监听 Esc 也只退出一次')

    page.evaluate("""() => {
      setScreen('wide');
      window.switches = 0;
      const button = document.querySelector('.bpx-player-ctrl-wide');
      const esc = (n, extra={}) => n.dispatchEvent(new KeyboardEvent('keydown',
          {key:'Escape',bubbles:true,composed:true,cancelable:true,...extra}));
      const insert = tag => {
        const n = document.createElement(tag); n.style.cssText='position:fixed;top:0;left:0;width:100px;height:40px';
        document.body.append(n); return n;
      };
      const input=insert('input'); input.focus(); esc(input); input.remove();
      button.focus();
      for(const extra of [{isComposing:true},{keyCode:229},{repeat:true}]) esc(button,extra);
      const dialog=insert('dialog'); dialog.open=true; esc(button); dialog.remove();
      const menu=insert('button'); menu.setAttribute('aria-expanded','true');
      menu.setAttribute('aria-haspopup','menu'); esc(button); menu.remove();
    }""")
    page.wait_for_timeout(650)
    assert page.evaluate('[isWide, switches]') == [True,0], 'keep IME, editor, menu and dialog Escape out of cinema'
    page.evaluate("""() => {
      const more = document.createElement('button'); more.setAttribute('aria-expanded','true');
      more.style.cssText='position:absolute;top:3000px'; document.body.append(more);
    }""")
    page.keyboard.press('Escape')
    page.wait_for_timeout(780)
    assert page.evaluate('[isWide, switches]') == [False,1], 'a chapter expanded below the fold is not a dialog'
    ok('保留输入法、文本框、菜单和弹窗的退出键，屏外展开的章节不会拦截影院退出')
    page.evaluate("""() => { const v = document.querySelector('video'); v.pause();
      clearInterval(paintFilm); v.srcObject.getTracks().forEach(track=>track.stop()); }""")
    real = [e for e in errors if 'Failed to load resource' not in e]
    assert not real, real
    ok('全程无未捕获异常和控制台错误')
    ctx.close()

(ROOT / 'tests/browser-slate-watch-results.json').write_text(json.dumps({'environment': 'Unpacked MV3 (temporary manifest with the 场记 files) in a fresh headless Chromium profile; a routed video page with the live skeleton, B 站 setSize() and the bpx control bar', 'results': results}, ensure_ascii=False, indent=2))
print('TOTAL', len(results))
