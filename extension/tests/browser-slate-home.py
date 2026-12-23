"""场记 homepage (slate-home.css, slate-home.js, the masthead in home-enhancer.js, the takes in home-infinite.js).

Offline: a routed https://www.bilibili.com/ fixture whose cards copy the live homepage's card markup (checked on
bilibili.com 2026-12-09: .feed-card > .bili-feed-card > .bili-video-card, the cover link with stats--item × 2 and the
duration, info--right with the title and info--bottom > info--owner > author + date); B 站's feed, nav and search APIs
and the model answer locally (mocked chrome.*, the scripts run in the page as in browser-ai-feed.py). Checks the lead
card (2×2 at 5 and 4 columns, its readout), the masthead, that no video appears twice from B 站's first screen through
无限下滑 batches, a found (AI) batch and back again, the 换一批 dedupe marks, that switching 场记 off leaves nothing
behind, and that the console stays clean. BTR_SLATE_HOME_PREVIEW=<dir> saves screenshots.
"""
import json, os, pathlib, re, time
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
HOME = 'https://www.bilibili.com/'
PREVIEW = os.environ.get('BTR_SLATE_HOME_PREVIEW')
CORS = {'access-control-allow-origin': 'https://www.bilibili.com', 'access-control-allow-credentials': 'true'}
NAV = {'code': 0, 'data': {'wbi_img': {'img_url': 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
                                      'sub_url': 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png'}}}
results = []


def ok(name):
    results.append({'test': name, 'passed': True})
    print('PASS', name, flush=True)


def shot(page, name):
    if PREVIEW:
        path = pathlib.Path(PREVIEW); path.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(path / name), animations='disabled')


def bv(n):
    return 'BV1' + format(n, '09d').translate(str.maketrans('0123456789', 'ABCDEFGHJK'))


SVG = '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M2 2h20v20H2z"></path></svg>'
# One card as B 站 renders it on the homepage (trimmed: icon paths and the inline-player internals).
CARD = ('<div class="feed-card"><div class="bili-feed-card"><div class="bili-video-card is-rcmd enable-no-interest" style="--cover-radio:56.25%;">'
        '<div class="bili-video-card__wrap"><div class="bili-video-card__no-interest" style="display: none;"></div>'
        '<a class="bili-video-card__image--link" href="https://www.bilibili.com/video/{bvid}?trackid=web_pegasus_0" target="_blank" data-spmid="333.1007">'
        '<div class="bili-video-card__image"><div class="bili-video-card__image--wrap"><div class="bili-watch-later--wrap"><div class="bili-watch-later bili-watch-later--pip" style="display: none;">' + SVG + '</div></div>'
        '<picture class="v-img bili-video-card__cover"><img src="https://i0.hdslb.com/bfs/archive/{n}.jpg@672w_378h_1c_!web-home-common-cover.avif" alt=""></picture><div class="v-inline-player"></div></div>'
        '<div class="bili-video-card__mask"><div class="bili-video-card__stats"><div class="bili-video-card__stats--left">'
        '<span class="bili-video-card__stats--item">' + SVG + '<span class="bili-video-card__stats--text">{views}</span></span>'
        '<span class="bili-video-card__stats--item">' + SVG + '<span class="bili-video-card__stats--text">{dm}</span></span></div>'
        '<span class="bili-video-card__stats__duration">{dur}</span></div></div></div></a>'
        '<div class="bili-video-card__info"><div class="bili-video-card__info--right"><div class="bili-video-card__info--no-interest" style="display:none;">' + SVG + '</div>'
        '<h3 class="bili-video-card__info--tit" title="{title}"><a href="https://www.bilibili.com/video/{bvid}?trackid=web_pegasus_0" target="_blank">{title}</a></h3>'
        '<div class="bili-video-card__info--bottom">{tag}<a class="bili-video-card__info--owner" href="//space.bilibili.com/{mid}" target="_blank">' + SVG +
        '<span class="bili-video-card__info--author" title="{up}">{up}</span><span class="bili-video-card__info--date">· {date}</span></a></div></div></div></div></div></div></div>')
# Batch 1 of B 站's own first screen. Card 3 is far ahead on plays and fresh: it leads ("这批播放最多").
NATIVE = [('全球怎么同时陷入国债危机了？', '257.6万', '7615', '22:09', '小Lin说', '12月4日'),
          ('用一台电脑开网吧！32人一机大挑战！', '147.4万', '3520', '34:51', '极客湾Geekerwan', '昨天 15:02'),
          ('「小白」小米 18体验：标准版里的影像旗舰？', '14.7万', '1203', '08:42', '小白测评', '5小时前'),
          ('【流浪地球3】「蚂蚁」片段：「蚂蚁」搬家了，我们春节见！', '977.8万', '8.1万', '05:56', '电影流浪地球', '5小时前'),
          ('巷战短兵硬扛长兵！天津规矩怪谈！解读《师父》动作设计【下篇】', '9.5万', '1699', '52:34', '龍影Jackiemovie', '21小时前'),
          ('刘华强有多难抓？天罗地网下极限逃脱，高智商犯罪实录！', '30.2万', '4002', '21:18', '木鱼水心', '17小时前'),
          ('开兰博基尼绕地球一周，成功完成车送你', '248.1万', '1万', '48:04', '野兽先生MrBeast', '12月3日'),
          ('破阵摧坚！费尔明破门 拉菲尼亚制胜 巴萨2比1曼城', '14.9万', '2026', '15:29', '吉罗很快乐', '9小时前'),
          ('蒙古国，为何却突然去蒙古化？泛蒙古主义是如何破产的？', '18.2万', '2210', '14:20', '嗑书的阿冉叔', '22小时前'),
          ('有你们这样救人的吗？', '14万', '1144', '12:45', '叶猫Gamer', '21小时前'),
          ('为什么说威龙一点都不弱？威龙强度问题在疾风和无名！', '8.9万', '988', '04:39', 'RonHeights', '22小时前'),
          ('一直在地上躺着感觉不太体面，所以我穿好点的皮肤躺', '20.1万', '1530', '01:59', '磊哥游戏', '6小时前')]
FIRST = [bv(9000 + i) for i in range(len(NATIVE))]
# 换一换 (batch mode): the second screen repeats five of the first.
SECOND = FIRST[2:7] + [bv(9100 + i) for i in range(7)]


def native_cards(ids):
    out = []
    for i, b in enumerate(ids):
        t, views, dm, dur, up, date = NATIVE[i % len(NATIVE)]
        if b not in FIRST:
            t = f'第二屏 {i}：{t}'
        tag = '<div class="bili-video-card__info--icon-text">已关注</div>' if i == 1 else ''
        out.append(CARD.format(bvid=b, n=i, views=views, dm=dm, dur=dur, title=t, up=up, mid=1000 + i, date=date, tag=tag))
    return ''.join(out)


PAGE = '''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>哔哩哔哩 (゜-゜)つロ 干杯~-bilibili</title>
<style>
*{box-sizing:border-box}body{margin:0;font:14px/1.5 -apple-system,"PingFang SC",sans-serif;color:#18191c;background:#fff}a{color:inherit;text-decoration:none}
/* B 站's own card layout, trimmed to what the redesign builds on */
.bili-header{position:relative;height:64px}.bili-header__bar{position:fixed;left:0;right:0;top:0;height:64px;display:flex;align-items:center;justify-content:space-between;padding:0 24px;background:#fff;z-index:1002}
.bili-feed4-layout{padding:0 64px}.container{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:20px;position:relative}
.feed-roll-btn{position:absolute;right:-46px;top:0}.bili-video-card__image{position:relative;border-radius:6px;overflow:hidden}
.bili-video-card__image--wrap{position:relative;padding-top:var(--cover-radio)}.bili-video-card__cover,.bili-video-card__cover img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.bili-video-card__mask{position:absolute;inset:0}.bili-video-card__stats{position:absolute;left:0;right:0;bottom:0;display:flex;justify-content:space-between;align-items:center;padding:0 8px 6px;color:#fff;font-size:13px}
.bili-video-card__stats--left{display:flex;gap:10px}.bili-video-card__stats--item{display:flex;align-items:center;gap:2px}.bili-video-card__stats--item svg{width:16px;height:16px}
.bili-video-card__info{display:flex;margin-top:12px}.bili-video-card__info--right{flex:1;min-width:0;position:relative}
.bili-video-card__info--tit{margin:0;font-size:15px;line-height:22px;height:44px;overflow:hidden;font-weight:500;padding-right:24px}
.bili-video-card__info--no-interest{position:absolute;right:-8px;top:0}.bili-video-card__info--bottom{display:flex;align-items:center;margin-top:4px;font-size:13px;color:#9499a0}
.bili-video-card__info--owner{display:inline-flex;align-items:center}.bili-video-card__info--owner svg{width:16px;height:16px}
</style></head><body>
<div id="biliMainHeader"><div class="bili-header large-header"><div class="bili-header__bar"><ul class="left-entry"><li class="v-popover-wrap"><a class="default-entry" href="//www.bilibili.com"><span>首页</span></a></li></ul><ul class="right-entry"><li class="v-popover-wrap"><a class="right-entry__outside" href="#">登录</a></li></ul></div>
<div class="bili-header__channel"><div class="channel-items__left"><a class="channel-link" href="https://www.bilibili.com/anime/">番剧</a><a class="channel-link" href="https://www.bilibili.com/guochuang/">国创</a><a class="channel-link" href="https://www.bilibili.com/c/douga/">动画</a><a class="channel-link" href="https://www.bilibili.com/c/game/">游戏</a><a class="channel-link" href="https://www.bilibili.com/c/knowledge/">知识</a></div></div></div></div>
<main class="bili-feed4"><div class="bili-feed4-layout"><div class="feed2"><section class="recommended-container_floor-aside"><div class="container is-version8">
<div class="recommended-swipe grid-anchor">carousel</div>
CARDS
<div class="feed-roll-btn"><button class="primary-btn roll-btn">''' + SVG + '''<span>换一换</span></button></div>
</div></section><div class="load-more-anchor"></div></div></div></main>
<script>
window.rolls=0;
document.querySelector('.roll-btn').addEventListener('click',()=>{rolls++;setTimeout(()=>{const g=document.querySelector('.container');g.querySelectorAll('.feed-card').forEach(n=>n.remove());
  const t=document.createElement('template');t.innerHTML=window.SECOND_HTML;g.querySelector('.feed-roll-btn').before(...t.content.children);},200);});
</script></body></html>'''


# The overseas homepage (live shape, 2026-12): /zh-Hans, .recommended-container_overseas, no 换一换, and the lazy loader's
# skeleton cells and load-more anchor inside the grid. Its loader works like B 站's (e7): on scroll it reads the
# anchor's box, does nothing while that box is all zeros (display:none), and appends a page of cards before the
# skeletons once the anchor's bottom is within 200px of the window's.
OVERSEAS_LOADER = '''<script>
window.pages=0;
addEventListener('scroll',()=>{const g=document.querySelector('.recommended-container_overseas>.container'),a=g&&g.querySelector(':scope>.load-more-anchor');
  if(!a||window.loading)return;const r=a.getBoundingClientRect();if(r.top===0&&r.bottom===0)return;if(r.bottom+200>innerHeight)return;
  window.loading=true;setTimeout(()=>{pages++;const t=document.createElement('template');t.innerHTML=window.PAGE_HTML(pages);g.querySelector(':scope>.bili-video-card:not(.feed-card)').before(...t.content.children);window.loading=false;},100);});
</script>'''


def overseas(html):
    return (html.replace('recommended-container_floor-aside', 'recommended-container_overseas').replace("querySelector('.roll-btn').", "querySelector('.roll-btn')?.")
            .replace('<div class="feed-roll-btn"><button class="primary-btn roll-btn">' + SVG + '<span>换一换</span></button></div>',
                     '<div class="bili-video-card"><div class="bili-video-card__skeleton"></div></div>' * 4
                     + '<div class="load-more-anchor"><div class="bili-video-card"><div class="bili-video-card__skeleton"></div></div></div>'
                     + '<div class="bili-video-card"><div class="bili-video-card__skeleton"></div></div>' * 5)
            .replace('<div class="load-more-anchor"></div></div></div></main>', '</div></div></main>' + OVERSEAS_LOADER))


def open_home(browser, *, infinite, viewport=(1920, 1080), slate=True, before=None, hydrated=True, first=None, url=HOME, hold_feed=None):
    ctx = browser.new_context(viewport={'width': viewport[0], 'height': viewport[1]}, reduced_motion='reduce', locale='zh-CN')
    ctx.route('**/*', lambda r: r.abort())
    body = PAGE.replace('CARDS', native_cards(first or FIRST))
    ctx.route(url, lambda r: r.fulfill(content_type='text/html; charset=utf-8', body=overseas(body) if url != HOME else body))
    ctx.route('https://i0.hdslb.com/**', lambda r: r.fulfill(content_type='image/svg+xml',
        body='<svg xmlns="http://www.w3.org/2000/svg" width="672" height="378"><rect width="672" height="378" fill="#7a8d6c"/></svg>'))
    reply = lambda r, body: r.fulfill(status=200, headers={**CORS, 'content-type': 'application/json'}, body=json.dumps(body))
    ctx.route('https://api.bilibili.com/x/web-interface/nav*', lambda r: reply(r, NAV))
    calls = {'rcmd': 0, 'search': 0}

    published = int(time.mktime((*time.localtime()[:3], 12, 0, 0, 0, 0, -1))) if PREVIEW else int(time.time())
    # Each feed page repeats two videos of B 站's first screen and four of the page before it.
    def rcmd(r):
        calls['rcmd'] += 1
        i = calls['rcmd']
        ids = FIRST[(i * 2) % 12:(i * 2) % 12 + 2] + [bv(100 * (i - 1) + k) for k in range(8, 12)] + [bv(100 * i + k) for k in range(12)]
        items = [{'goto': 'av', 'id': 1 + n, 'bvid': b, 'title': f'推荐 {b}', 'pic': f'https://i0.hdslb.com/bfs/archive/r{n}.jpg', 'duration': 300 + n,
                  'pubdate': published - 3600 * (3 + n % 40), 'owner': {'name': f'UP {n}', 'mid': 2000 + n},
                  'stat': {'view': 4000 + 1500 * ((n * 7) % 13), 'danmaku': 20 + n}} for n, b in enumerate(ids)]
        def release(code=0):
            reply(r, {'code': code, 'data': {'item': items}})

        # check_stream explicitly releases two responses. A prefetch for
        # the next batch can arrive during teardown. Answer it immediately
        # so Playwright has no unresolved route when the context closes.
        if hold_feed is not None and i <= 2:
            hold_feed.append(release)
        else:
            release()
    ctx.route('https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd*', rcmd)

    # The theme search answers with what the page already showed (first screen, feed batches) plus new videos.
    def search(r):
        calls['search'] += 1
        word = parse_qs(urlsplit(r.request.url).query)['keyword'][0]
        ids = FIRST[:4] + [bv(k) for k in range(0, 6)] + [bv(100 + k) for k in range(0, 4)] + [bv(50000 + calls['search'] * 100 + k) for k in range(14)]
        items = [{'type': 'video', 'bvid': b, 'aid': 7000 + n, 'title': f'{word} {b}', 'author': '测试 UP', 'mid': 3000 + n, 'duration': '12:30',
                  'pubdate': published - 86400, 'play': 3000 + 997 * n, 'video_review': 40 + n, 'pic': f'//i0.hdslb.com/bfs/archive/s{n}.jpg'} for n, b in enumerate(ids)]
        reply(r, {'code': 0, 'data': {'result': items, 'numPages': 1}})
    ctx.route('https://api.bilibili.com/x/web-interface/wbi/search/type*', search)
    # J-12: a card hovered 150ms has its chapters read ahead (slate-boot readAhead): the part's cid, then its player answer.
    ctx.route('https://api.bilibili.com/x/player/pagelist*', lambda r: reply(r, {'code': 0, 'data': [{'cid': 1, 'page': 1}]}))
    ctx.route('https://api.bilibili.com/x/player/v2*', lambda r: reply(r, {'code': 0, 'data': {'bvid': (re.search(r'bvid=(BV\w{10})', r.request.url) or [None, ''])[1], 'cid': 1, 'page_no': 1, 'view_points': []}}))

    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    if PREVIEW:
        # Keep the masthead clock and relative dates comparable across builds.
        page.add_init_script("""{
          const start = performance.now(), noon = new Date().setHours(12, 0, 0, 0);
          Date.now = () => noon + Math.floor(performance.now() - start);
        }""")
    page.goto(url)
    if before:
        page.evaluate(before)
    page.evaluate('html => { window.SECOND_HTML = html; }', native_cards(SECOND))
    if url != HOME:  # the overseas loader's pages: 10 new videos each
        page.evaluate('cards => { window.PAGE_HTML = n => cards[(n - 1) % cards.length]; }',
                      [native_cards([bv(60000 + 100 * n + k) for k in range(10)]).replace('<div class="feed-card">', '<div class="bili-feed-card">') for n in range(1, 9)])
    for css in ['src/slate.css', 'src/slate-home.css', 'src/slate-stream.css']:
        page.add_style_tag(content=(ROOT / css).read_text())
    for name in ['tests/browser-shim.js', 'src/ui-kit.js', 'src/bilibili-site.js', 'src/home-core.js', 'src/filter-core.js', 'src/feed-core.js',
                 'src/adaptive-core.js', 'src/ai-core.js', 'src/slate-core.js']:
        page.add_script_tag(content=(ROOT / name).read_text())
    if not hydrated:  # B 站's Vue has not hydrated the server-rendered first screen yet (the shim marks fixtures hydrated)
        page.evaluate("document.documentElement.removeAttribute('data-btr-hydrated')")
    page.evaluate("""async ({infinite, slate}) => {
      await chromeMock.storage.sync.set({homeModeChosen: true, homeInfinite: infinite, homeInfiniteSize: 24, homeInfiniteThreads: 1, homePreview: 'off',
        aiEnabled: true, aiFeed: true, slateEnabled: slate, slateMotion: true});
      window.aiRespond = async m => {
        if (m.type === 'ai-status') return {ok: true, enabled: true, configured: true, granted: true};
        if (m.type === 'ai-feed-plan') return {ok: true, plan: {label: m.query.slice(0, 6), intent: '按标题找这个主题', keywords: [m.query.slice(0, 6)], avoid: [], order: 'click', days: 0, duration: 0}};
        if (m.type === 'ai-feed-rank') return {ok: true, picks: m.cards.map((_, i) => [i, {score: 9, why: '实地点菜，有价格'}])};
        throw new Error(m.type);
      };
      chromeMock.runtime.sendMessage = m => aiRespond(m);
      chromeMock.runtime.connect = () => {
        let done, closed = false;
        return {onMessage: {addListener(fn) { done = fn; }}, onDisconnect: {addListener() {}},
          async postMessage(m) { const result = await aiRespond(m.request); if (!closed) done({id: m.id, type: 'done', result}); },
          disconnect() { closed = true; }};
      };
    }""", {'infinite': infinite, 'slate': slate})
    for name in ['slate-boot', 'home-infinite', 'home-enhancer', 'ai-client', 'ai-feed', 'slate-home']:
        page.evaluate("code => new Function('chrome', code)(chromeMock)", (ROOT / f'src/{name}.js').read_text())
    return ctx, page, errors, calls


# The lead's plays and danmaku: printed by CSS after its UP link from data-btr-tally (no node of ours in B 站's grid).
TALLY = "s => { const o = document.querySelector(s); if (!o) return null; const a = getComputedStyle(o, '::after'), h = o.closest('[data-btr-hero]').getBoundingClientRect(), r = o.getBoundingClientRect();"\
        " return {text: o.getAttribute('data-btr-tally'), content: a.content, font: [a.fontFamily, a.fontSize, a.fontVariantNumeric], color: a.color, inside: r.right <= h.right - 27, y: r.y, h: r.height}; }"
RECT = "s => { const n = document.querySelector(s); if (!n) return null; const r = n.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom, right: r.right}; }"
# Every video a reader can see: B 站's grid (minus what we hide) and every batch of ours, in page order.
SHOWN = """() => [...document.querySelectorAll('[data-btr-grid] > .feed-card, #btr-flow-feed .btr-batch .btr-grid > .feed-card')]
  .filter(n => n.getClientRects().length && getComputedStyle(n).display !== 'none')
  .map(n => (n.querySelector('a[href*="/video/BV"]')?.href.match(/BV\\w{10}/) || [''])[0])"""
MAST = "document.querySelector('#btr-flow-toolbar').shadowRoot"
# A swapped-in card's video and where it is on screen; the lead's video.
SPOT = """i => { const n = [...document.querySelectorAll('[data-btr-grid] > [data-btr-own-card]')][i]; const r = n.getBoundingClientRect();
  return {bv: n.querySelector('a').href.match(/BV\\w{10}/)[0], x: Math.round(r.x), y: Math.round(r.y), sy: scrollY}; }"""
SPOT_OF = "bv => { const r = document.querySelector(`[data-btr-grid] a[href*='${bv}']`).closest('.feed-card').getBoundingClientRect(); return {x: Math.round(r.x), y: Math.round(r.y), sy: scrollY}; }"
LEAD_BV = "(document.querySelector('[data-btr-grid] > [data-btr-hero]')?.querySelector('a')?.href.match(/BV\\w{10}/) || [''])[0]"


def lead_spans(page, columns):
    page.wait_for_function("document.querySelector('[data-btr-grid] > [data-btr-hero] .bili-video-card__info--owner[data-btr-tally]')")
    g = page.evaluate("getComputedStyle(document.querySelector('[data-btr-grid]')).gridTemplateColumns.split(' ').length")
    assert g == columns, g
    hero = page.evaluate(RECT, '[data-btr-grid] > [data-btr-hero]')
    # The first card on screen besides the lead (after a warm 换一批, B 站's cards are still in the grid, hidden).
    cell = page.evaluate("(() => { const n = [...document.querySelectorAll('[data-btr-grid] > .feed-card:not([data-btr-hero])')].find(n => n.getClientRects().length), r = n.getBoundingClientRect();"
                         " return {x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom, right: r.right}; })()")
    grid = page.evaluate(RECT, '[data-btr-grid]')
    gap = page.evaluate("parseFloat(getComputedStyle(document.querySelector('[data-btr-grid]')).columnGap)")
    assert abs(hero['x'] - grid['x']) < 1 and abs(hero['y'] - grid['y']) < 1, (hero, grid)
    assert abs(hero['w'] - (2 * cell['w'] + gap)) < 1.5, (hero, cell, gap)
    # Two rows tall: grid-area 1 / 1 / span 2 / span 2, and the lead reaches into the second row of cards.
    area = page.evaluate("(() => { const c = getComputedStyle(document.querySelector('[data-btr-grid] > [data-btr-hero]')); return [c.gridRowStart, c.gridRowEnd, c.gridColumnStart, c.gridColumnEnd]; })()")
    assert area == ['1', 'span 2', '1', 'span 2'], area
    rows = page.evaluate("""() => [...new Set([...document.querySelectorAll('[data-btr-grid] > .feed-card:not([data-btr-hero])')].filter(n => n.getClientRects().length)
      .map(n => Math.round(n.getBoundingClientRect().y)))].sort((a, b) => a - b)""")
    assert len(rows) >= 2 and hero['bottom'] > rows[1] + cell['h'] - 2, (hero, rows, cell)
    return hero


def check_card_actions(browser):
    """Only local responses, including the explicit feedback POST and its cancellation."""
    ctx, page, errors, _ = open_home(browser, infinite=False, viewport=(1400, 1040))
    ctx.add_cookies([{'name': 'bili_jct', 'value': 'fixture-only', 'domain': '.bilibili.com', 'path': '/'}])
    ctx.route('https://www.bilibili.com/src/zones.json', lambda r: r.fulfill(path=ROOT/'src/zones.json', content_type='application/json'))
    page.evaluate("chromeMock.runtime.getURL = file => new URL('/' + file, location.origin).href")
    page.evaluate("code => new Function('chrome', code)(chromeMock)", (ROOT/'src/tag-source.js').read_text())
    posts, reads = [], []
    def api(route):
        req = route.request
        url = urlsplit(req.url)
        if req.method == 'POST':
            posts.append((url.path, parse_qs(req.post_data), parse_qs(url.query)))
            data = {'code': -400 if len(posts) == 3 else 0}
        else:
            vid = parse_qs(url.query)['bvid'][0]
            reads.append(vid)
            tags = [{'tag_name': '游戏' if vid in FIRST[:2] else '旅行'}]
            info = {'bvid': vid, 'aid': 1234567, 'tname': '', 'tname_v2': '', 'tid': 28,
                    'tid_v2': 2006 if vid in FIRST[:2] else 2001,
                    'owner': {'mid': 1000, 'name': 'UP'}}
            data = {'code': 0, 'data': tags if url.path.endswith('/tag') else
                    {'View': info, 'Tags': tags} if url.path.endswith('/detail') else info}
            if len(reads) == 1:
                data = {'code': -400}
        route.fulfill(json=data, headers=CORS)
    ctx.route('https://api.bilibili.com/x/web-interface/view**', api)
    ctx.route('https://api.bilibili.com/x/web-interface/feedback/dislike**', api)
    dots = page.locator('[data-btr-grid] > .feed-card:not([data-btr-fill]) .btr-card-more')
    expect(dots).to_have_count(len(FIRST))
    page.wait_for_function("!!document.querySelector('[data-btr-grid] > [data-btr-hero]')")
    colours = []
    for dark in [True, False]:
        page.evaluate("d => document.documentElement.toggleAttribute('data-btr-slate-dark',d)", dark)
        page.wait_for_timeout(250)
        state = dots.evaluate_all("""items => items.map(b => {
          const r=b.getBoundingClientRect(), s=getComputedStyle(b);
          const top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
          return [r.width, r.height, s.opacity, r.bottom>innerHeight||b.contains(top), s.color];
        })""")
        assert all(r[:4] == [32, 32, '1', True] for r in state), state
        colours.append(state[0][4])
    assert colours[0] != colours[1], colours
    assert not reads and not posts
    menu = page.locator('.btr-menu:not([inert])')
    def action(text):
        menu.get_by_role('menuitem', name=text).first.click(timeout=3000)
    dots.first.click()
    action('按标签屏蔽')
    action('重新读取')
    action('#游戏')
    first = page.locator('[data-btr-grid] > .feed-card').first
    expect(first).to_have_attribute('data-btr-filtered', '标签「游戏」')
    expect(page.locator('[data-btr-grid] > [data-btr-filtered]')).to_have_count(2)
    toast = page.locator('[data-btr-toast^="btr-hide-"]')
    expect(toast).to_contain_text('已向 B 站反馈不感兴趣')
    assert len(posts) == 1 and posts[0][0].endswith('/dislike')
    form, query = posts[0][1:]
    assert form['id'] == ['1234567'] and form['reason_id'] == ['1'] and form['csrf'] == ['fixture-only']
    assert 'w_rid' in query and 'x-bili-device-req-json' in query
    toast.get_by_role('button', name='撤销').click()
    expect(first).not_to_have_attribute('data-btr-filtered', '标签「游戏」')
    page.wait_for_timeout(180)
    assert len(posts) == 2 and posts[-1][0].endswith('/dislike/cancel')
    assert not page.evaluate('fixtureStorage.all.sync.filterTags')
    dots.first.click()
    action('按分区屏蔽')
    expect(menu.get_by_role('menuitem', name='影视 整个分区', exact=True)).to_be_visible()
    action('AI影视 仅子分区')
    expect(first).to_have_attribute('data-btr-filtered', '分区「AI影视」')
    expect(page.locator('[data-btr-grid] > [data-btr-filtered]')).to_have_count(2)
    expect(toast).to_contain_text('B 站反馈未确认')
    assert len(posts) == 3 and page.evaluate('fixtureStorage.all.sync.filterZones') == ['AI影视']
    toast.get_by_role('button', name='撤销').click()
    expect(first).not_to_have_attribute('data-btr-filtered', '分区「AI影视」')
    dots.first.focus()
    page.keyboard.press('Enter')
    action('屏蔽 UP 主')
    expect(toast).to_contain_text('已向 B 站反馈不感兴趣')
    assert page.evaluate('fixtureStorage.all.sync.filterUps[0]').startswith('uid:1000:')
    assert len(posts) == 4 and not errors, (posts, errors)
    toast.get_by_role('button', name='撤销').click()
    expect(first).not_to_have_attribute('data-btr-filtered', re.compile('.+'))
    page.wait_for_function("!fixtureStorage.all.sync.filterUps.length")
    dots.first.click()
    action('不感兴趣')
    expect(toast).to_contain_text('已向 B 站反馈不感兴趣')
    expect(first).to_have_attribute('data-btr-filtered', '不感兴趣')
    assert len(posts) == 6 and page.evaluate('fixtureStorage.all.local.flowDislikes') == [FIRST[0]]
    toast.get_by_role('button', name='撤销').click()
    expect(first).not_to_have_attribute('data-btr-filtered', '不感兴趣')
    page.wait_for_timeout(200)
    assert len(posts) == 7 and posts[-1][0].endswith('/cancel') and not errors
    ctx.close()
    ok('Native feed menus in both themes, retry, exact tags and zones, UID, one explicit dislike, cancellation and rejected feedback')



def check_stream(browser):
    """Keep the two-row placeholder stable across short responses, including a full 2×2 poster."""
    pending = []
    ctx, page, errors, calls = open_home(browser, infinite=True, viewport=(1680, 931), hold_feed=pending)
    # The fixture injects the scripts one by one, after the DOM is live. Wait for
    # the upstream grid's own lead row before measuring the next batch's swap.
    page.wait_for_function("!!document.querySelector('[data-btr-grid] > [data-btr-hero]')")
    page.wait_for_function("!!document.querySelector('#btr-flow-feed .btr-pending')")
    page.evaluate("""() => {
        window.loadingBatch = document.querySelector('.btr-pending');
        loadingBatch.scrollIntoView({behavior: 'instant', block: 'center'});
    }""")
    places = """() => {
      const batch = document.querySelector('#btr-flow-feed .btr-batch') || loadingBatch;
      return ['.btr-take', '.btr-skel:first-child, [data-btr-hero]'].map(s => {
        const r = batch.querySelector(s).getBoundingClientRect();
        return [r.left, r.top, r.width, r.height].map(Math.round);
      });
    }"""

    def wait_request():
        for _ in range(100):
            if pending:
                return pending.pop(0)
            page.wait_for_timeout(40)
        raise AssertionError(('feed request not received', calls, errors))

    release = wait_request()
    before = page.evaluate(places)
    assert before[1][2] > 550 and before[1][3] > 450, before
    release()
    release = wait_request()
    assert page.evaluate('loadingBatch.isConnected') and page.evaluate(places) == before
    release()
    page.wait_for_function("!!document.querySelector('.btr-batch [data-btr-hero]')")
    assert page.evaluate(places) == before, (before, page.evaluate(places))
    assert not page.evaluate('loadingBatch.isConnected')
    assert not errors, errors
    ctx.close()
    ok('无限下滑 keeps the same skeleton between short answers and lands the batch heading and poster without a shift')


def check_command_entry(page):
    """The native field keeps its own submit, clear control, keyboard order and text."""
    form = page.locator('#nav-searchform')
    native, submit = form.locator('input'), form.locator('.nav-search-btn')
    command = form.get_by_role('button', name='指令面板')
    dialog = page.locator('#btr-slate-palette dialog[open]')
    form.evaluate("""form => {
      const input = form.querySelector('input'), content = input.parentNode, clear = document.createElement('button');
      input.placeholder = '搜索视频';
      form.querySelector('.nav-search-btn').type = 'submit';
      window.nativeSubmits = 0;
      form.addEventListener('submit', e => { e.preventDefault(); nativeSubmits++; });
      clear.type = 'button'; clear.textContent = '清空';
      content.style.display = 'flex'; content.style.minWidth = '0'; input.style.minWidth = '0';
      clear.style.cssText = 'flex:none;width:32px;padding:0';
      const sync = () => { clear.hidden = !input.value; };
      clear.onclick = () => { input.value = ''; sync(); input.focus(); };
      input.oninput = sync; sync(); content.append(clear);
    }""")
    expect(command).to_have_attribute('type', 'button')
    expect(command).to_have_attribute('aria-haspopup', 'dialog')
    for width in (1440, 390):
        page.set_viewport_size({'width': width, 'height': 844})
        native.evaluate('n => n.blur()')
        expect(command).to_be_visible()
        assert command.evaluate("n => getComputedStyle(n, '::before').content") == ('"指令"' if width == 1440 else 'none')
        ready = native.bounding_box()
        if width == 1440:
            assert ready['width'] == 236, ready
        command.click()
        expect(dialog.locator('input')).to_be_focused()
        page.keyboard.press('Escape')
        expect(command).to_be_focused()
        native.click()
        editing = native.bounding_box()
        assert editing['x'] == ready['x'] and editing['width'] > ready['width'], (ready, editing)
        if width == 1440:
            assert editing['width'] == 260, editing
        native.fill('纪录片')
        native.press('/')
        native.dispatch_event('keydown', {'key': 'k', 'keyCode': 229, 'metaKey': True, 'isComposing': True})
        expect(native).to_have_value('纪录片/')
        expect(dialog).to_have_count(0)
        page.keyboard.press('ControlOrMeta+k')
        expect(dialog.locator('input')).to_be_focused()
        page.keyboard.press('Escape')
        expect(native).to_be_focused()
        clear = form.get_by_role('button', name='清空')
        for control in (clear, submit, command):
            page.keyboard.press('Tab')
            expect(control).to_be_focused()
        assert command.evaluate("n => n.matches(':focus-visible') && getComputedStyle(n).outlineStyle !== 'none'")
        for key in ('Enter', 'Space'):
            command.press(key)
            expect(dialog.locator('input')).to_be_focused()
            expect(command).to_have_attribute('aria-expanded', 'true')
            page.keyboard.press('Escape')
            expect(command).to_be_focused()
            expect(command).to_have_attribute('aria-expanded', 'false')
        expect(native).to_have_value('纪录片/')
        assert page.evaluate('nativeSubmits') == (0 if width == 1440 else 1)
        clear.click()
        expect(native).to_have_value('')
        native.press('Enter')
        assert page.evaluate('nativeSubmits') == (1 if width == 1440 else 2)
        expect(dialog).to_have_count(0)
    ok('Command button: keyboard and pointer open it and restore focus without intercepting native typing, IME, clear or submit')



def check_lead_cancel(browser):
    """Keep the homepage alive while the cover is moving. Escape must reverse both layers."""
    before = "() => { Object.defineProperty(navigator, 'deviceMemory', {value: 8});\n" + (ROOT / 'src/studio-core.js').read_text() + "\n}"
    ctx, page, errors, _ = open_home(browser, infinite=False, before=before)
    page.emulate_media(reduced_motion='no-preference')
    card = page.locator('[data-btr-hero] .bili-video-card').first
    expect(card).to_be_visible()
    page.evaluate("""() => {
      addEventListener('click', e => e.preventDefault(), {once: true});
      document.querySelector('[data-btr-hero] .bili-video-card__image--link').click();
    }""")
    page.wait_for_function("!!document.querySelector('[data-btr-lifted]')", timeout=2500)
    rates = card.evaluate("""card => {
      const find = n => n.getAnimations().find(a => a.effect.getTiming().duration === 520);
      const pic = find(document.querySelector('#btr-slate-held')), label = find(card);
      if (!pic || !label) return null;
      pic.currentTime = 240;
      dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
      return [pic.playbackRate, label.playbackRate, pic.currentTime, label.currentTime];
    }""")
    assert rates and rates[0] < 0 and rates[0] == rates[1] and abs(rates[2] - rates[3]) < 1, rates
    expect(page.locator('#btr-slate-held,#btr-slate-scrim,[data-btr-lifted]')).to_have_count(0)
    expect(card).to_have_css('opacity', '1')
    assert not errors, errors
    ctx.close()
    ok('Escape reverses the lead caption and cover from the same time at the same rate and restores the original card')


def check_palette_restore(page):
    """The first list is staged, and a previous open cannot replace the active one."""
    panel = page.locator('#btr-slate-palette')
    dialog = panel.locator('dialog[open]')
    command = page.locator('#nav-searchform').get_by_role('button', name='指令面板')
    viewport = page.viewport_size
    page.locator('#nav-searchform input').evaluate('field => field.blur()')
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.evaluate("""() => {
      const store = chromeMock.storage.local, get = store.get;
      window.paletteReads = 0;
      store.get = keys => {
        if (!keys?.slateQueries) return get(keys);
        const n = ++paletteReads;
        const answer = {slateQueries: [n === 1 ? '先前的结果' : '当前的结果'], slateRecent: []};
        if (n === 1) return new Promise(resolve => { window.finishOldRead = () => resolve(answer); });
        return Promise.resolve(answer);
      };
      window.restoreReader = () => { store.get = get; };
      window.heightTweens = 0;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (this.localName === 'dialog' && frames?.[0]?.height) ++heightTweens;
        return animate.call(this, frames, options);
      };
      window.restoreAnimate = () => { Element.prototype.animate = animate; };
    }""")
    command.click()
    expect(dialog.locator('input')).to_be_focused()
    page.keyboard.press('Escape')
    expect(command).to_be_focused()
    command.click()
    expect(dialog.get_by_text('当前的结果', exact=True)).to_be_visible()
    page.evaluate('finishOldRead()')
    page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    expect(dialog.get_by_text('当前的结果', exact=True)).to_be_visible()
    expect(dialog.get_by_text('先前的结果', exact=True)).to_have_count(0)
    assert page.evaluate('[paletteReads, heightTweens]') == [2, 0]
    page.evaluate('restoreAnimate()')
    page.evaluate('restoreReader()')
    dialog.locator('input').fill('临时输入')
    page.keyboard.press('Escape')
    expect(command).to_be_focused()
    expect(panel.locator('.row')).to_have_count(0)
    expect(panel.locator('input')).to_have_value('')
    page.set_viewport_size(viewport)
    ok('First results skip the height tween, ignore a stale reply and leave no local history or typed text after close')


def check_split_home(browser):
    """Domestic header with native width floors, then an AI topic started from deep in the feed."""
    before = """() => {
      document.body.style.minWidth = '1060px';
      const header = document.querySelector('.bili-header');
      header.style.minWidth = '1100px';
      header.insertAdjacentHTML('beforeend', '<div class="bili-header__banner" style="min-width:1000px"></div>');
      header.querySelector('.bili-header__bar').innerHTML = `
        <div class="left-entry"><div class="left-entry-main"><a class="left-entry__item-trigger" href="#"><svg width="24"></svg><span class="trigger-text">首页</span></a></div></div>
        <div class="center-search-container"><div class="center-search__bar" style="min-width:181px">
          <form id="nav-searchform" style="display:flex"><div class="nav-search-content" style="flex:1"><input class="nav-search-input" style="width:100%"></div><button class="nav-search-btn" type="button">搜</button></form>
        </div></div>
        <div class="right-entry"><div class="right-entry__main"><div class="header-avatar-wrap"><a class="header-entry-avatar" href="#">我</a></div>
          ${['会员', '消息', '动态', '收藏', '历史'].map(s => '<div class="right-entry__item"><a class="right-entry__item-trigger" href="#">'+s+'</a></div>').join('')}
        </div></div>`;
    }"""
    ctx, page, errors, _ = open_home(browser, infinite=False, viewport=(390, 844), before=before)
    for name in ['slate-palette-core', 'slate-palette']:
        page.evaluate("code => new Function('chrome', code)(chromeMock)", (ROOT / f'src/{name}.js').read_text())
    ask = page.locator('#btr-flow-toolbar form.ask input')
    expect(ask).to_be_visible()
    page.wait_for_function("!!document.querySelector('#btr-quick-slot[data-ready]')")
    for width in [390, 430, 512, 640, 768, 1024, 390]:
        page.set_viewport_size({'width': width, 'height': 844})
        ask.focus()
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))")
        layout = page.evaluate("""() => {
          const mast = document.querySelector('#btr-flow-toolbar').shadowRoot, bar = document.querySelector('.bili-header__bar');
          const controls = [...bar.querySelectorAll('a,input,button'), ...mast.querySelectorAll('.ask input,.modes button')];
          const missed = controls.filter(n => {
            const r = n.getBoundingClientRect();
            return !n.contains(n.getRootNode().elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          });
          return [document.documentElement.scrollWidth, __BTR_SLATE_HOME__.columns(), missed.map(n => n.className),
                  bar.querySelector('.nav-search-input').clientWidth > 50,
                  mast.querySelector('h1').getBoundingClientRect().right <= mast.querySelector('.modes').getBoundingClientRect().left];
        }""")
        assert layout == [width, 2 if width < 680 else 3, [], True, True], layout
    check_command_entry(page)
    check_palette_restore(page)
    ask.fill('夜市小吃探店')
    ask.press('Enter')
    field = page.locator('#btr-ai-feed form input').first
    page.wait_for_function("__BTR_AI_FEED__.label === '夜市小吃探店'")
    field.focus()
    dialog = page.locator('#btr-slate-palette dialog[open]')
    page.keyboard.press('ControlOrMeta+k')
    expect(dialog.locator('input')).to_be_focused()
    page.keyboard.press('Escape')
    expect(field).to_be_focused()
    page.evaluate("scrollTo(0, 700)")
    assert page.evaluate("scrollY") > 250
    page.keyboard.press('ControlOrMeta+k')
    dialog.locator('input').fill('想看一群人在南极科考')
    expect(dialog.locator('[aria-selected=true] b')).to_contain_text('找一批')
    page.keyboard.press('Enter')
    page.wait_for_function("__BTR_AI_FEED__.label === '想看一群人在' && scrollY === 0")
    nav = page.locator('.bili-header__bar').bounding_box()
    assert field.bounding_box()['y'] >= nav['y'] + nav['height'] + 8
    page.get_by_role('button', name='回到推荐', exact=True).click()
    expect(ask).to_be_focused()
    assert not errors, errors
    ok('Split window: domestic links, search and AI remain usable, Escape restores focus, and a command from a deep scroll brings the new topic into view')
    ctx.close()



def check_filter_stability(browser):
    ctx, page, errors, _ = open_home(browser, infinite=False)
    page.wait_for_selector('[data-btr-grid]')
    page.wait_for_timeout(1500)  # Let the first history entry settle.
    page.evaluate("""async () => {
      const g = document.querySelector('[data-btr-grid]');
      window.changes = [];
      new MutationObserver(() => changes.push(g.querySelectorAll(':scope > [data-btr-filtered]').length))
        .observe(g, {subtree:true, attributes:true, attributeFilter:['data-btr-filtered']});
      window.answers = new Map();
      window.__BTR_TAGS__ = {get: bv => new Promise(resolve => answers.set(bv,resolve))};
      const rules = Array.from({length:200}, (_,i) => '规则'+i);
      await chromeMock.storage.sync.set({filterTags:rules,filterUps:['uid:1000:测试', ...rules]});
    }""")
    page.wait_for_function("answers.size === 11", timeout=4000)
    page.evaluate("""async () => {
      let i=0;
      for(const resolve of answers.values()){
        resolve([++i%2 ? '规则199' : '其他']);
        await new Promise(r=>setTimeout(r,45));
      }
    }""")
    page.wait_for_function("changes.at(-1) === 7", timeout=4000)
    # Two late Vue updates must not turn the shorter list into a second batch.
    for _ in range(2):
        page.evaluate("document.querySelector('[data-btr-grid]').append(document.createElement('span'))")
        page.wait_for_timeout(1400)
    changes = page.evaluate("changes")
    duplicates = page.locator('[data-btr-grid] > [data-btr-dup]').count()
    assert changes == [1, 7] and duplicates == 0, (changes, duplicates)
    assert not errors, errors
    ctx.close()
    ok('UP and staggered tag matches settle together without self-deduplication')


def check_slow_filter(browser):
    ctx, page, errors, _ = open_home(browser, infinite=True, before="""() => {
      window.__BTR_TAGS__ = {
        many: async ids => Object.fromEntries(ids.map(id=>[id,[]])),
        get: bv => new Promise(resolve => answers.set(bv, resolve))
      };
      window.answers = new Map();
    }""")
    page.wait_for_selector('[data-btr-grid]')
    page.evaluate("""() => chromeMock.storage.sync.set({filterTags:['隐藏'], filterUps:['1000']})""")
    page.wait_for_function("answers.size === 11", timeout=5000)
    page.evaluate("""() => {
      const first = [...answers.values()];
      window.lastAnswer = first.pop();
      first.forEach(resolve => resolve(['隐藏']));
    }""")
    page.wait_for_function("document.querySelectorAll('[data-btr-grid] > [data-btr-filtered]').length === 11", timeout=4500)
    page.evaluate("lastAnswer([])")
    page.evaluate("""html => {
      const g = document.querySelector('[data-btr-grid]');
      g.insertAdjacentHTML('beforeend',html);
    }""", native_cards([bv(9999)]))
    page.wait_for_function("document.querySelectorAll('[data-btr-grid] > [data-btr-filtered]').length === 12", timeout=2500)
    assert not errors, errors
    ctx.close()
    ok('Infinite feed applies available results despite a stalled request and filters late UP cards')


def check_spare_covers(browser, *, remount=None):
    ctx, page, errors, calls = open_home(browser, infinite=False)
    lead_spans(page, 5)
    page.wait_for_function(f"!{MAST}.querySelector('.ask').hidden")
    original = page.evaluate(SHOWN)
    # Hold the last cover on screen and the first spare independently, after the real image has decoded.
    page.evaluate("""() => {
      const decode = HTMLImageElement.prototype.decode, probe = window.probe = {started: 0, done: []};
      const visible = new Promise(r => probe.show = r), spare = new Promise(r => probe.release = r);
      HTMLImageElement.prototype.decode = async function() {
        if (!this.src.includes('/archive/r')) return decode.call(this);
        const i = probe.started++;
        await decode.call(this);
        if (i === 11) await visible;
        if (i === 12) await spare;
        probe.done.push(i);
      };
    }""")
    press = f"{MAST}.querySelector('.modes button').click()"
    if remount == 'hover':
        page.locator('#btr-flow-toolbar .modes button').first.hover()
    else:
        page.evaluate(press)
    page.wait_for_function("probe.done.length >= 13", timeout=2000)
    assert page.evaluate(SHOWN) == original
    if remount:
        page.evaluate(f"{MAST}.querySelectorAll('.modes button')[1].click()")
        page.wait_for_function("document.querySelector('#btr-flow-feed')")
        page.evaluate(press)
        page.wait_for_function("document.querySelector('#btr-flow-fill')")
        page.evaluate("probe.release()")
    page.evaluate("probe.show()")
    if remount == 'hover':
        page.mouse.move(2, 2)
        page.wait_for_function("probe.done.length === 15")
        page.evaluate(press)
    page.wait_for_function("window.rolls || document.querySelectorAll('[data-btr-own-card]').length === 12", timeout=2000)
    assert page.evaluate("window.rolls") == 0, 'unexpected native refresh'
    first = page.evaluate(SHOWN)
    assert first == [bv(i) for i in (8, 9, 10, 11, *range(100, 108))], first
    if remount:
        assert page.evaluate("window.rolls") == 0 and not errors, (calls, errors)
        ok(f'往下刷 and back during {remount} keeps the requested batch without a native refresh')
        ctx.close()
        return
    page.evaluate(press)
    page.wait_for_function("probe.done.length >= 26", timeout=2000)
    assert page.evaluate(SHOWN) == first
    assert page.evaluate(f"{MAST}.querySelector('.modes button').getAttribute('aria-busy')") == 'true'
    page.evaluate("probe.release()")
    page.wait_for_function(f"""document.querySelector('[data-btr-own-card] a[href*="{bv(108)}"]')""", timeout=2000)
    second = page.evaluate(SHOWN)
    assert second[0] == bv(108) and len(second) == len(set(second)) == 12 and not set(first) & set(second), second
    assert page.evaluate("window.rolls") == 0 and not errors, (calls, errors)
    ok('换一批 waits for visible covers only, then keeps the pending spare first on the next press')
    ctx.close()


with sync_playwright() as p:
    exe = os.environ.get('CHROMIUM_PATH') or None
    browser = p.chromium.launch(executable_path=exe, headless=True)
    check_filter_stability(browser)
    check_slow_filter(browser)
    check_card_actions(browser)
    check_spare_covers(browser)
    check_spare_covers(browser, remount='press')
    check_spare_covers(browser, remount='hover')
    check_stream(browser)
    check_lead_cancel(browser)
    check_split_home(browser)

    # ---------- the lead card, the masthead, no repeats from the first screen to a found batch and back ----------
    ctx, page, errors, calls = open_home(browser, infinite=True)
    page.wait_for_function("document.documentElement.getAttribute('data-btr-slate') === 'home hero motion glass'")
    hero = lead_spans(page, 5)
    # The lead is the card with the most danmaku (8.1万 here), whatever its age.
    assert page.locator('[data-btr-grid] > [data-btr-hero]').get_attribute('data-btr-hero') == 'talk'
    expect(page.locator('[data-btr-grid] > [data-btr-hero] .bili-video-card__info--tit')).to_contain_text('流浪地球3')
    # The lead is not labelled: why it was picked is not printed (home-v4). Only B 站's own numbers are added, after the
    # UP line, by CSS from an attribute: nothing of ours is inserted into B 站's grid, and screen readers skip the copy.
    t = page.evaluate(TALLY, '[data-btr-grid] > [data-btr-hero] .bili-video-card__info--owner')
    assert t['text'] == '· 977.8万播放 · 8.1万弹幕', t  # B 站's own numbers; danmaku is no longer the play count read twice
    assert t['content'] == 'attr(data-btr-tally) / ""' or t['content'].startswith('"· 977.8万播放'), t
    assert page.evaluate("[...document.querySelector('[data-btr-grid]').children].filter(n => n.matches('[data-btr-flow-owned]:not([data-btr-fill])')).length") == 0
    assert t['inside'] and t['h'] == 20, t  # on the UP line, clear of ⋮
    assert page.evaluate("getComputedStyle(document.querySelector('[data-btr-grid] > [data-btr-hero] .bili-video-card__stats--left')).opacity") == '0'
    # Numbers inside Chinese text are set in the sans face with tabular figures, at whole-pixel sizes.
    assert 'Mono' not in t['font'][0] and t['font'][1] == '13px' and t['font'][2] == 'tabular-nums', t
    # Drawn first, read first: the lead is the first card in reading order (reading-flow) or the first in the DOM.
    first = page.evaluate("""(() => { const g = document.querySelector('[data-btr-grid]'), h = g.querySelector(':scope > [data-btr-hero]');
      const flow = getComputedStyle(g).readingFlow; const firstCard = [...g.children].find(n => n.getClientRects().length);
      return {flow, isFirst: firstCard === h, supported: CSS.supports('reading-flow', 'grid-order')}; })()""")
    assert (first['supported'] and first['flow'] == 'grid-order') or first['isFirst'], first
    # A headline with a long unbroken clause (live 2026-12-09): no line may start with closing punctuation.
    starts = page.evaluate("""(() => { const a = document.querySelector('[data-btr-grid] > [data-btr-hero] .bili-video-card__info--tit a'), old = a.textContent;
      a.textContent = '一夜之间千万中式家长不爱孩子了？！ 中式恐怖之皇帝梦意识！'; const t = a.firstChild, out = []; let top = null;
      for (let i = 0; i < t.length; i++) { const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1); const b = r.getClientRects()[0];
        if (b && b.width && (top === null || b.top > top + 4)) { out.push(t.data[i]); top = b.top; } }
      const h = a.getBoundingClientRect().height; a.textContent = old; return {starts: out, h}; })()""")
    assert len(starts['starts']) >= 2 and not set(starts['starts'][1:]) & set('！？，。、）」》：；'), starts
    ok('lead card: the most discussed card spans 2×2 at 5 columns, is read first, and carries B 站\'s plays and danmaku on the UP line in sans figures, with no label; no headline line starts with closing punctuation')

    # Keyboard focus on a card: the 2px pink-ink ring, 4px off the cover.
    page.evaluate("document.querySelector('[data-btr-grid] > .feed-card:not([data-btr-hero]) a.bili-video-card__image--link').focus({focusVisible: true})")
    ring = page.evaluate("(() => { const a = document.activeElement, c = getComputedStyle(a); return [a.matches(':focus-visible'), c.outlineStyle, c.outlineWidth, c.outlineOffset]; })()")
    assert ring == [True, 'solid', '2px', '4px'], ring
    page.evaluate("document.activeElement.blur()")
    ok('cards: keyboard focus draws the 2px ring 4px off the cover')

    # Card text and tags as home-v4: title 15/22 weight 500, meta 13/20, 已关注 the one pink tag, plays and danmaku in one tag.
    card = '[data-btr-grid] > .feed-card:not([data-btr-hero]) '
    assert page.evaluate(f"getComputedStyle(document.querySelector('{card}.bili-video-card__info--tit')).font").startswith('500 15px / 22px'), page.evaluate(f"getComputedStyle(document.querySelector('{card}.bili-video-card__info--tit')).font")
    assert page.evaluate(f"getComputedStyle(document.querySelector('{card}.bili-video-card__info--bottom')).fontSize") == '13px'
    tag = page.evaluate(f"""(() => {{ const l = document.querySelector('{card}.bili-video-card__stats--left'), i = [...l.querySelectorAll('.bili-video-card__stats--item')];
      const r = l.getBoundingClientRect(), a = i[0].getBoundingClientRect(), b = i[1].getBoundingClientRect(), cs = getComputedStyle(l);
      return {{shown: i.map(n => getComputedStyle(n).display), text: i.map(n => n.textContent), h: r.height, gap: b.left - a.right, bg: cs.backgroundColor, own: i.map(n => getComputedStyle(n).backgroundColor), w: r.width,
        words: i.map(n => getComputedStyle(n.querySelector('.bili-video-card__stats--text'), '::after').content), icons: i.map(n => getComputedStyle(n.querySelector('svg')).display)}}; }})()""")
    # Each number says what it is (the danmaku glyph alone did not read as danmaku): 「257.6万播放  7615弹幕」, 8px apart.
    assert 'none' not in tag['shown'] and tag['h'] == 20 and abs(tag['gap'] - 8) < 0.5, tag
    assert tag['words'] == ['"播放"', '"弹幕"'] and tag['icons'] == ['none', 'none'], tag
    assert tag['bg'] != 'rgba(0, 0, 0, 0)' and tag['own'] == ['rgba(0, 0, 0, 0)'] * 2 and tag['w'] < 160, tag
    assert page.evaluate("document.querySelectorAll('[data-btr-grid] > [data-btr-followed]').length") == 1
    pink = page.evaluate("""() => { const t = document.createElement('i'); t.style.color = 'var(--sl-pink-ink)'; document.body.append(t);
      const want = getComputedStyle(t).color; t.remove(); return [want, getComputedStyle(document.querySelector('[data-btr-followed] .bili-video-card__info--icon-text')).color]; }""")
    assert pink[0] == pink[1], pink
    dur = page.evaluate(RECT, card + '.bili-video-card__stats__duration')
    assert dur['h'] == 20, dur
    page.hover(card + '.bili-video-card__image')
    page.wait_for_timeout(400)
    assert page.evaluate(f"getComputedStyle(document.querySelector('{card}.bili-video-card__info--tit')).color") == page.evaluate("getComputedStyle(document.querySelector('[data-btr-grid] .bili-video-card__info--tit')).color")
    # Both lines open the video, while the reserved corner belongs to the visible menu.
    hit = page.evaluate("""(() => { const h = [...document.querySelectorAll('[data-btr-grid] > .feed-card:not([data-btr-hero]) .bili-video-card__info--tit')].find(t => t.getBoundingClientRect().height > 30), r = h.getBoundingClientRect();
      const at = (x, y) => document.elementFromPoint(x, y)?.closest('a')?.getAttribute('href') || '';
      return [r.height, at(r.left + r.width / 2, r.top + 21.5), !!document.elementFromPoint(r.right - 6, r.top + 6)?.closest('.btr-card-more'), at(r.left + 4, r.bottom - 4)]; })()""")
    assert hit[0] == 44 and hit[2] and all('/video/' in h for h in (hit[1], hit[3])), hit
    ok('cards: title 15/22, one 13px meta line, plays and danmaku in one 20px tag with their words, the timecode as another, only 已关注 in pink, both title lines open the video while the corner opens the menu')

    mast = page.evaluate(f"(() => {{ const r = {MAST}; const m = r.querySelector('.mast'); const n = r.querySelector('.note'); const i = r.querySelector('.ask input');"
                         " return {shown: getComputedStyle(m).display, h1: r.querySelector('h1').getAttribute('aria-label'), chans: [...r.querySelectorAll('.chan a')].map(a => a.textContent),"
                         " modes: [...r.querySelectorAll('.modes button')].map(b => [b.textContent, b.getAttribute('aria-pressed')]), placeholder: i?.placeholder, askShown: !r.querySelector('.ask').hidden,"
                         " noteH: n.getBoundingClientRect().height, note: n.textContent, toolbar: !!r.querySelector('.toolbar'), chooser: !!r.querySelector('.chooser')}; })()")
    # The classic toolbar and first-visit chooser are not built at all under 场记 (the masthead does their work).
    assert mast['shown'] == 'grid' and mast['h1'] == '推荐' and not mast['toolbar'] and not mast['chooser'], mast
    assert mast['chans'][:5] == ['番剧', '国创', '动画', '游戏', '知识'] and mast['chans'][-1] == '更多 ›', mast
    assert mast['modes'] == [['换一批', 'false'], ['往下刷', 'true']], mast
    assert mast['placeholder'] == '换个口味，比如「夜市小吃」' and mast['askShown'], mast
    assert re.fullmatch(r'\d\d:\d\d 更新', mast['note']) and mast['noteH'] <= 20, mast
    ok('masthead: 推荐, the channel row, one status line, the 换一批 / 往下刷 switch and the 换个口味 field')
    # B 站's floating column (稍后再看小窗, 刷新内容, 顶部, as B 站 builds it: a fixed wrap with an inline left and a 10px
    # nudge) is not on the 场记 homepage: nothing floats over the feed but the capsule (D1-7, F11, JR-14).
    dock = page.evaluate("""() => { const o = document.createElement('div'); o.className = 'palette-button-outer'; o.style.cssText = 'position:fixed;inset:0;transform:translate(0,0);pointer-events:none';
      o.innerHTML = '<div class="palette-button-inner"><div class="palette-button-wrap" style="left:1680px;position:fixed;bottom:40px;transform:translateX(10px)"><div class="watchlater-pip-button"><div class="watchlater-pip-button-inner">稍后再看</div></div><div class="flexible-roll-btn"><div class="flexible-roll-btn-inner">刷新内容</div></div><div class="to-top-btn"><button class="float-button static-btn">▲<span class="float-button__text">顶部</span></button></div></div></div>';
      document.body.append(o); const r = [getComputedStyle(o).display, o.querySelector('.float-button').getClientRects().length, o.querySelector('.watchlater-pip-button').getClientRects().length]; o.remove(); return r; }""")
    assert dock == ['none', 0, 0], dock
    shot(page, 'home-1920.png')

    # 无限下滑: batches from feed pages that repeat the first screen and each other.
    for _ in range(12):
        if page.locator('#btr-flow-feed .btr-batch').count() >= 2:
            break
        page.mouse.wheel(0, 4000); page.wait_for_timeout(500)
    page.wait_for_function("document.querySelectorAll('#btr-flow-feed .btr-batch').length >= 2", timeout=15000)
    shown = page.evaluate(SHOWN)
    assert len(shown) == len(set(shown)) and len(shown) >= 12 + 40, (len(shown), len(set(shown)))
    assert not set(FIRST) & set(page.evaluate("[...document.querySelectorAll('#btr-flow-feed .btr-batch a.bili-video-card__image--link')].map(a => a.href.match(/BV\\w{10}/)[0])"))
    take = page.locator('#btr-flow-feed .btr-batch').first.locator('.btr-take')
    expect(take).to_be_visible()
    assert take.locator('.btr-flip').count() == 2 and take.locator('.btr-take-no b').inner_text().replace('\n', '') == '02'
    expect(take.locator('.btr-take-info')).to_have_text(re.compile(r'^\d+ 个视频( · 已屏蔽 \d+ 个)? · \d\d:\d\d$'))
    assert page.locator('#btr-flow-feed .btr-batch').first.locator('.btr-divider').get_attribute('data-theme') is None
    # Both ends of the header align with the grid. Reduced motion jumps directly below the fixed dock
    # and keyboard navigation moves focus to the destination's heading.
    bounds = take.evaluate("""t => { const g = t.closest('.btr-batch').querySelector('.btr-grid').getBoundingClientRect();
      const n = t.querySelector('.btr-take-no').getBoundingClientRect(), b = t.querySelector('.btr-next').getBoundingClientRect();
      return [n.left - g.left, b.right - g.right, b.width, b.height]; }""")
    assert max(abs(v) for v in bounds[:2]) < 1 and min(bounds[2:]) >= 36, bounds
    take.get_by_role('button', name='下一批').press('Enter')
    batch3 = page.locator('#btr-flow-feed .btr-batch[data-batch="3"]')
    expect(batch3.get_by_role('heading', name='第 3 批')).to_be_focused()
    y = batch3.locator('.btr-take').bounding_box()['y']
    assert 70 <= y <= 120, y
    batch3.get_by_role('button', name='上一批').press('Space')
    expect(take.get_by_role('heading', name='第 2 批')).to_be_focused()
    assert abs(take.bounding_box()['y'] - y) < 1
    page.wait_for_function("[...document.querySelectorAll('#btr-flow-feed .btr-batch .btr-grid')].every(g => g.querySelector(':scope > [data-btr-hero]'))")
    page.locator('#btr-flow-feed .btr-batch [data-btr-hero]').first.scroll_into_view_if_needed()
    page.wait_for_timeout(600)
    t = page.evaluate(TALLY, '#btr-flow-feed .btr-batch [data-btr-hero] .bili-video-card__info--owner')
    assert t and re.fullmatch(r'· \S+播放( · \S+弹幕)?', t['text'] or '') and t['inside'], t
    # The skeleton row home-infinite.js shows while a batch is on its way: a two-line card's footprint (cover + 11 + 44 + 4 + 20).
    skel = page.evaluate("""() => { const g = document.createElement('div'); g.className = 'btr-grid btr-skeletons';
      for (let i = 0; i < 5; i++) { const v = document.createElement('div'); v.className = 'bili-video-card btr-skel';
        v.innerHTML = '<div class="bili-video-card__skeleton"><div class="bili-video-card__skeleton--cover"></div><div class="bili-video-card__skeleton--info"><div class="bili-video-card__skeleton--right"><p class="bili-video-card__skeleton--text"></p><p class="bili-video-card__skeleton--text short"></p><p class="bili-video-card__skeleton--light"></p></div></div></div>';
        g.append(v); }
      document.querySelector('#btr-flow-feed .btr-feed-list').after(g); const r = g.firstChild.getBoundingClientRect(), c = g.firstChild.querySelector('.bili-video-card__skeleton--cover').getBoundingClientRect();
      const card = document.querySelector('#btr-flow-feed .btr-batch .feed-card:not([data-btr-hero])').getBoundingClientRect(); g.remove(); return [r.width, r.height, c.height, card.width]; }""")
    assert abs(skel[0] - skel[3]) < 1 and abs(skel[1] - (skel[2] + 79)) < 1 and abs(skel[2] - skel[0] * 9 / 16) < 1, skel
    # With its 2×2 lead every batch still ends on a full row: three cards fewer than whole rows.
    fill = page.evaluate("[...document.querySelectorAll('#btr-flow-feed .btr-batch .btr-grid')].map(g => [g.querySelectorAll(':scope > .feed-card').length, !!g.querySelector(':scope > [data-btr-hero]')])")
    assert fill and all(h and (n + 3) % 5 == 0 for n, h in fill), fill
    # 不感兴趣 on a batch's lead swaps it for a placeholder: another card leads and carries the numbers.
    page.evaluate("""(() => { const g = document.querySelector('#btr-flow-feed .btr-batch .btr-grid'), h = g.querySelector(':scope > [data-btr-hero]');
      const ph = document.createElement('div'); ph.className = 'btr-gone-card'; ph.style.height = '200px'; h.replaceWith(ph); window.__oldLead = h; })()""")
    page.wait_for_function("""(() => { const g = document.querySelector('#btr-flow-feed .btr-batch .btr-grid'), h = g.querySelector(':scope > [data-btr-hero]');
      return h && h !== window.__oldLead && h.querySelector('.bili-video-card__info--owner[data-btr-tally]') && g.querySelectorAll('[data-btr-tally]').length === 1; })()""", timeout=5000)
    t = page.evaluate(TALLY, '#btr-flow-feed .btr-batch [data-btr-hero] .bili-video-card__info--owner')
    assert t['inside'], t
    ok('无限下滑: B 站\'s first screen and every batch after it share no video, though each feed page repeats some; keyboard batch navigation lands below the dock, each batch has its own lead and full rows, a new lead when the old one is dismissed; the skeleton row has a card\'s exact size')
    # Under 场记 the takes are the feed's only chrome: no side counter, no footer unless there is something to say, and
    # the ⋮ menu is a glass popover in ink. Batches below the screen skip rendering until they come near.
    chrome = page.evaluate("""() => { const ui = document.querySelector('#btr-flow-feed .btr-feed-ui').shadowRoot, foot = ui.querySelector('.foot');
      const m = document.createElement('div'); m.className = 'btr-menu'; m.innerHTML = '<button>稍后再看</button>'; document.querySelector('#btr-flow-feed').append(m);
      const cs = getComputedStyle(m), b = getComputedStyle(m.querySelector('button')); const out = {side: getComputedStyle(ui.querySelector('.side')).display,
        foot: [foot.dataset.kind || '', getComputedStyle(foot).display], blur: cs.backdropFilter, radius: cs.borderRadius, ink: b.color};
      m.remove(); return out; }""")
    assert chrome['side'] == 'none' and (chrome['foot'][0] not in ('idle', 'loading', '') or chrome['foot'][1] == 'none'), chrome
    # T3 (slate.css C6): the one filter is the menu tier, the largest any surface may use.
    assert 'blur(28px)' in chrome['blur'] and chrome['radius'] == '16px' and chrome['ink'] == page.evaluate("(() => { const t = document.createElement('i'); t.style.color = 'var(--sl-ink)'; document.body.append(t); const c = getComputedStyle(t).color; t.remove(); return c; })()"), chrome
    page.evaluate('scrollTo(0, 0)')
    for _ in range(10):
        if page.evaluate("document.querySelector('#btr-flow-feed .btr-batch[data-btr-cv]')"):
            break
        page.wait_for_timeout(400)
    cv = page.evaluate("(() => { const s = document.querySelector('#btr-flow-feed .btr-batch[data-btr-cv]'); return s && [getComputedStyle(s).contentVisibility, s.style.containIntrinsicSize]; })()")
    assert cv and cv[0] == 'auto' and re.fullmatch(r'auto \d+px', cv[1]), cv
    ok('无限下滑 under 场记: no side counter or idle footer; the ⋮ menu is a 16px glass popover with ink rows; a batch loaded ahead below the screen has content-visibility:auto with its estimated height')

    # 换个口味: a found batch must not bring back anything the page already showed.
    before = set(page.evaluate(SHOWN))
    page.evaluate(f"(() => {{ const r = {MAST}; const i = r.querySelector('.ask input'); i.value = '夜市小吃探店'; r.querySelector('.ask').requestSubmit(); }})()")
    page.wait_for_function("document.documentElement.hasAttribute('data-btr-ai-feed') && document.querySelector('#btr-flow-feed .btr-divider[data-theme]')", timeout=15000)
    found = page.evaluate(SHOWN)
    assert found and len(found) == len(set(found)), found
    assert not set(found) & before, set(found) & before
    expect(page.locator('#btr-flow-feed .btr-take-theme').first).to_have_text('夜市小吃探店')
    first_theme = page.locator('#btr-flow-feed .btr-batch[data-batch="1"]')
    expect(first_theme.get_by_role('heading', name='第 1 批 · 夜市小吃探店')).to_be_visible()
    assert first_theme.locator('.btr-prev').count() == 0
    why_tag = page.evaluate(RECT, '#btr-flow-feed .btr-batch .feed-card:not([data-btr-hero]) .btr-why')
    owner_line = page.evaluate(RECT, '#btr-flow-feed .btr-batch .feed-card:not([data-btr-hero]) .bili-video-card__info--bottom')
    assert abs(why_tag['y'] - owner_line['y']) < 1 and why_tag['right'] <= owner_line['x'], (why_tag, owner_line)
    lead_why = page.evaluate(RECT, '#btr-flow-feed .btr-batch [data-btr-hero] .btr-why')
    lead_line = page.evaluate(RECT, '#btr-flow-feed .btr-batch [data-btr-hero] .bili-video-card__info--bottom')
    lead_tit = page.evaluate(RECT, '#btr-flow-feed .btr-batch [data-btr-hero] .bili-video-card__info--tit')
    assert abs(lead_why['y'] - lead_line['y']) < 1 and lead_why['right'] <= lead_line['x'] and abs(lead_tit['x'] - lead_why['x']) < 1, (lead_why, lead_line, lead_tit)
    ok('换个口味: the found batch skips every video already shown (first screen and 无限下滑), starts at batch 1 with the chosen theme, its reason a tag at the front of the meta line')
    shot(page, 'found-1920.png')

    # Back to B 站's recommendations: the feed starts again and repeats nothing the recommendations showed before.
    page.evaluate("globalThis.__BTR_AI_FEED__.stop()")
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-ai-feed')")
    seen_all = before
    for _ in range(12):
        if page.locator('#btr-flow-feed .btr-batch').count() >= 1:
            break
        page.mouse.wheel(0, 4000); page.wait_for_timeout(500)
    page.wait_for_function("document.querySelectorAll('#btr-flow-feed .btr-batch').length >= 1", timeout=15000)
    again = page.evaluate("[...document.querySelectorAll('#btr-flow-feed .btr-batch a.bili-video-card__image--link')].map(a => a.href.match(/BV\\w{10}/)[0])")
    assert again and not set(again) & seen_all and len(again) == len(set(again)), set(again) & seen_all
    ok('回到推荐: the feed starts over and its new batches still skip the first screen and every earlier batch')

    # 4 columns: the lead still spans two columns and two rows.
    page.evaluate('scrollTo(0, 0)')
    page.set_viewport_size({'width': 1280, 'height': 900})
    page.wait_for_timeout(500)
    lead_spans(page, 4)
    t = page.evaluate(TALLY, '[data-btr-grid] > [data-btr-hero] .bili-video-card__info--owner')
    assert t['inside'] and t['h'] == 20, t
    ok('at 1280px (4 columns) the lead still spans 2×2 and its numbers stay on the reflowed UP line, clear of ⋮')
    shot(page, 'home-1280.png')

    # 场记 off: nothing of ours is left on B 站's cards or the page.
    page.evaluate("chromeMock.storage.sync.set({slateEnabled: false})")
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-slate')")
    page.wait_for_function("!document.querySelector('[data-btr-tally]') && !document.querySelector('[data-btr-hero]')")
    assert page.evaluate("document.querySelectorAll('[data-btr-followed]').length") == 0
    assert page.evaluate(f"getComputedStyle({MAST}.querySelector('.mast')).display") == 'none'
    assert page.evaluate(f"getComputedStyle({MAST}.querySelector('.toolbar')).display") != 'none'
    assert not page.locator('#btr-flow-feed .btr-take').first.is_visible()
    assert page.evaluate("getComputedStyle(document.querySelector('[data-btr-grid] .bili-video-card__info--tit')).fontWeight") == '500'
    assert page.evaluate("getComputedStyle(document.querySelector('[data-btr-grid] .bili-video-card__image')).borderRadius") == '6px'
    ok('场记 off: no lead, numbers or follow mark remains, the plain toolbar is back and B 站\'s own card styles apply')
    assert not errors, errors
    ok('no page errors or console errors')
    ctx.close()

    # ---------- 换一批 mode: a repeated card is marked and hidden, never shown twice ----------
    ctx, page, errors, calls = open_home(browser, infinite=False)
    # The take control holds its place in the masthead from mount: the switch next to it never moves when it gets a count.
    page.wait_for_function(f"{MAST} && {MAST}.querySelector('.hist')")
    # (Its width is in the row from the first frame; the count only makes it visible.)
    at_mount = page.evaluate(f"(() => {{ const h = {MAST}.querySelector('.hist'); return [h.hidden, h.getBoundingClientRect().width]; }})()")
    lead_spans(page, 5)
    # With one batch there is nowhere to step: no ‹ 01 / 01 › with two dead chevrons, the time is the one readout (D1-9).
    page.wait_for_timeout(700)
    one = page.evaluate(f"(() => {{ const h = {MAST}.querySelector('.hist'); return [h.classList.contains('empty'), getComputedStyle(h).visibility, {MAST}.querySelector('.note').textContent]; }})()")
    assert one[0] and one[1] == 'hidden' and re.fullmatch(r'\d\d:\d\d 更新', one[2]), one
    assert at_mount[0] is False and at_mount[1] > 100 and page.evaluate(f"{MAST}.querySelector('.hist').getBoundingClientRect().width") == at_mount[1], at_mount
    first = page.evaluate(SHOWN)
    assert first == [] or len(first) == len(set(first))
    assert page.evaluate(f"[...{MAST}.querySelectorAll('.modes button')].map(b => b.getAttribute('aria-pressed'))") == ['true', 'false']
    assert calls['rcmd'] == 0, calls  # nothing is asked of the feed API until the user presses 换一批
    # Count what is on screen in every frame from the press until the fresh cards are in.
    page.evaluate("""() => { window.__frames = []; const g = document.querySelector('[data-btr-grid]');
      const tick = () => { window.__frames.push([...g.children].filter(n => n.matches('.feed-card') && n.getClientRects().length).length);
        if (window.__frames.length < 400) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }""")
    # B 站's own 换一换 (its keyboard path, or the classic look's press): it redraws its grid and we top it up. Under 场记
    # the masthead's 换一批 never takes this path while our feed answers (see the one-step press further down).
    page.evaluate("document.querySelector('.roll-btn').click()")
    page.wait_for_function("window.rolls === 1")
    page.wait_for_function(f"document.querySelectorAll('[data-btr-grid] > [data-btr-dup]').length === 5", timeout=8000)
    page.wait_for_function("document.querySelectorAll('[data-btr-grid] > .feed-card[data-btr-fill]').length === 5", timeout=8000)
    page.wait_for_function("!document.querySelector('[data-btr-grid] > [data-btr-hero]:is([data-btr-dup],[data-btr-filtered])')")
    second = page.evaluate(SHOWN)
    assert len(second) == 12 and len(set(second)) == 12 and not set(second) & set(FIRST), second
    assert calls['rcmd'] == 1, calls  # one request of B 站's own size for this press
    frames = page.evaluate("window.__frames")
    assert min(frames) >= 12, frames  # the repeats stayed up until the fresh cards took their cells: the grid never shrank
    lead_spans(page, 5)
    mode = page.evaluate(f"[...{MAST}.querySelectorAll('.modes button')].map(b => b.getAttribute('aria-pressed'))")
    assert mode == ['true', 'false'], mode
    # The saved snapshot of this batch holds our cards too, with their plays and danmaku.
    page.wait_for_function(f"{MAST}.querySelector('.hist') && !{MAST}.querySelector('.hist').hidden && !{MAST}.querySelector('.hist button').disabled", timeout=8000)
    # The second batch makes the take control visible, in the width it held from mount: nothing in the row moves.
    assert not page.evaluate(f"{MAST}.querySelector('.hist').classList.contains('empty')") and page.evaluate(f"{MAST}.querySelector('.hist').getBoundingClientRect().width") == at_mount[1]
    ok('换一换 (B 站\'s own press): the five repeats are hidden and five fresh cards take their cells in the same frame, so the grid keeps its 12 cards; one feed request per press, none before')

    # 上一批: the saved first batch is drawn like the live grid (lead first, labelled numbers, full rows, ink titles).
    live_top = page.evaluate("document.querySelector('[data-btr-grid]').getBoundingClientRect().top")
    page.evaluate(f"{MAST}.querySelector('.hist button').click()")
    page.wait_for_function(f"{MAST}.querySelector('#btr-flow-history .grid .card')")
    # No caption row and no 返回当前推荐 over the saved grid (F10): it starts where the live grid did, and the masthead's
    # time line says what it is; › and Esc step back.
    saved_view = page.evaluate(f"(() => {{ const r = {MAST}; return [!!r.querySelector('#btr-flow-history .history-head'), r.querySelector('#btr-flow-history .grid').getBoundingClientRect().top, r.querySelector('.note').textContent]; }})()")
    assert not saved_view[0] and abs(saved_view[1] - live_top) <= 1 and re.fullmatch(r'\d\d:\d\d 的快照', saved_view[2]), (saved_view, live_top)
    snap = page.evaluate(f"""(() => {{ const r = {MAST}, cards = [...r.querySelectorAll('#btr-flow-history .grid .card')], lead = r.querySelector('#btr-flow-history .card.lead');
      const tag = cards.find(c => !c.classList.contains('lead')).querySelector('.nums'), t = cards[1].querySelector('.title');
      const col = getComputedStyle(r.querySelector('#btr-flow-history .grid')).gridTemplateColumns.split(' ').length;
      return {{n: cards.length, col, lead: !!lead && cards[0] === lead, leadMeta: lead?.querySelector('.meta').textContent, tag: tag?.textContent,
        tagBg: tag && getComputedStyle(tag).backgroundColor, title: getComputedStyle(t).color, radius: getComputedStyle(cards[1].querySelector('.cover')).borderRadius}}; }})()""")
    ink = page.evaluate("(() => { const t = document.createElement('i'); t.style.color = 'var(--sl-ink)'; document.body.append(t); const c = getComputedStyle(t).color; t.remove(); return c; })()")
    assert snap['lead'] and (snap['n'] + 3) % snap['col'] == 0, snap
    assert re.search(r'播放', snap['leadMeta']) and re.search(r'弹幕', snap['leadMeta']), snap
    assert re.fullmatch(r'[\d.]+万?播放[\d.]+万?弹幕', snap['tag'] or ''), snap
    assert snap['tagBg'] != 'rgba(0, 0, 0, 0)' and snap['title'] == ink and snap['radius'] == '16px', (snap, ink)
    shot(page, 'snapshot-1920.png')
    # The hidden live grid is not resized by the browser. A saved grid must still follow
    # split-window changes, with the same focused link and enough room for a long duration.
    history = page.locator('#btr-flow-history .grid')
    history.locator('.btr-card-more').first.click(timeout=3000)
    expect(page.locator('.btr-menu:not([inert])')).to_be_visible()
    page.keyboard.press('Escape')
    expect(history).to_be_visible()
    focused = history.locator('.card').first
    focused.focus()
    for width, count in [(390, 2), (540, 2), (680, 3), (800, 3), (1100, 4), (320, 2), (1920, 5)]:
        page.set_viewport_size({'width': width, 'height': 1080})
        layout = history.evaluate("""grid => {
          const gaps = [...grid.querySelectorAll('.card:not(.lead) .cover')].map(cover => {
            const time = cover.querySelector('.duration'), stats = cover.querySelector('.nums'), text = time.textContent;
            time.textContent = '11:45:06';
            const gap = time.getBoundingClientRect().left - stats.getBoundingClientRect().right;
            time.textContent = text;
            return gap;
          });
          return [getComputedStyle(grid).gridTemplateColumns.split(' ').length, gaps.length, Math.min(...gaps)];
        }""")
        assert layout[0] == count and layout[1] > 0 and layout[2] >= 4, (width, layout)
        expect(focused).to_be_focused()
    ok('Saved grid follows split-window changes without dropping focus or overlapping a long duration')
    page.keyboard.press('Escape')
    page.wait_for_function(f"!{MAST}.querySelector('#btr-flow-history')")
    assert re.fullmatch(r'\d\d:\d\d 更新', page.evaluate(f"{MAST}.querySelector('.note').textContent"))
    ok('上一批: the saved batch has a lead, plays and danmaku in words on the picture, ink titles, 16px covers and only full rows')

    # The grid ends on a full row: 12 cards and a lead fill 15 cells, three rows at 5 columns; at 4 columns three cards
    # are cut off (data-btr-overflow, hidden; ours go first) so lead + 9 cards fill three rows; back at 5 columns they return.
    ROWS = """() => { const g = document.querySelector('[data-btr-grid]'), c = getComputedStyle(g).gridTemplateColumns.split(' ').length;
      const kids = [...g.children].filter(n => n.getClientRects().length);
      return {c, cells: kids.length + (g.querySelector(':scope > [data-btr-hero]') ? 3 : 0), over: g.querySelectorAll(':scope > [data-btr-overflow]').length,
        heroOver: !!g.querySelector(':scope > [data-btr-hero][data-btr-overflow]')}; }"""
    r = page.evaluate(ROWS)
    assert r['c'] == 5 and r['cells'] == 15 and r['over'] == 0, r
    page.set_viewport_size({'width': 1280, 'height': 900})
    page.wait_for_function("document.querySelectorAll('[data-btr-grid] > [data-btr-overflow]').length === 3", timeout=5000)
    r = page.evaluate(ROWS)
    assert r['c'] == 4 and r['cells'] == 12 and not r['heroOver'], r
    assert page.evaluate("[...document.querySelectorAll('[data-btr-grid] > [data-btr-overflow]')].every(n => n.hasAttribute('data-btr-fill'))")
    lead_spans(page, 4)
    page.set_viewport_size({'width': 1920, 'height': 1080})
    page.wait_for_function("document.querySelectorAll('[data-btr-grid] > [data-btr-overflow]').length === 0", timeout=5000)
    assert page.evaluate(ROWS)['cells'] == 15
    ok('换一批: B 站\'s grid always ends on a full row; the cards past it are hidden, never the lead, and come back when the columns change')
    assert not errors, errors
    ctx.close()

    # ---------- 换一批: B 站's loader after the first screen is painted: a skeleton row, then a page of cards ----------
    # Live (2026-12-10): right after hydration B 站 appends bare skeleton cards and its load-more anchor, then replaces them
    # with the cards its first feed request brings, some with far more danmaku than the lead. Nothing on screen may move
    # (JR-9: no skeleton row that appears, shifts and goes; JR-2: the 2×2 lead stays its video).
    ctx, page, errors, calls = open_home(browser, infinite=False)
    lead_spans(page, 5)
    lead0 = page.evaluate(LEAD_BV)
    POS = """() => Object.fromEntries([...document.querySelectorAll('[data-btr-grid] > .feed-card')].filter(n => n.getClientRects().length)
      .map(n => { const r = n.getBoundingClientRect(); return [(n.querySelector('a[href*="/video/BV"]').href.match(/BV\\w{10}/) || [''])[0], [Math.round(r.x), Math.round(r.y), Math.round(r.width)]]; }))"""
    pos0 = page.evaluate(POS)
    page.evaluate("() => { window.__cls = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({type: 'layout-shift'}); }")
    SKEL = ('<div class="bili-video-card"><div class="bili-video-card__skeleton"><div class="bili-video-card__skeleton--cover"></div><div class="bili-video-card__skeleton--info"></div></div></div>')
    page.evaluate("html => { const t = document.createElement('template'); t.innerHTML = html; document.querySelector('[data-btr-grid]').append(...t.content.children); }",
                  SKEL * 6 + '<div class="load-more-anchor"><div class="floor-single-card"><div class="floor-card single-card floor-skeleton"></div></div></div>')
    page.wait_for_timeout(300)
    skel = page.evaluate("[...document.querySelectorAll('[data-btr-grid] > :is(.bili-video-card,.load-more-anchor)')].map(n => n.getClientRects().length)")
    assert skel == [0] * 7 and page.evaluate(POS) == pos0, (skel, page.evaluate(POS), pos0)
    big = ''.join(CARD.format(bvid=bv(70000 + k), n=70 + k, views='912.4万', dm=f'{40 + k}.5万', dur='12:01', title=f'后到的热门 {k}', up='UP', mid=7000 + k, date='1小时前', tag='') for k in range(5))
    page.evaluate("html => { const g = document.querySelector('[data-btr-grid]'); g.querySelectorAll(':scope > :is(.bili-video-card,.load-more-anchor)').forEach(n => n.remove());"
                  " const t = document.createElement('template'); t.innerHTML = html; g.append(...t.content.children); }", big)
    page.wait_for_timeout(500)
    pos1 = page.evaluate(POS)
    assert page.evaluate(LEAD_BV) == lead0, (lead0, page.evaluate(LEAD_BV))
    assert {k: v for k, v in pos1.items() if k in pos0} == pos0 and len(pos1) == len(pos0) + 5, (pos1, pos0)
    assert page.evaluate("window.__cls") < 0.01, page.evaluate("window.__cls")
    assert not errors, errors
    ok('换一批: B 站\'s skeleton row and load-more anchor take no cell and are never drawn; a page of cards that lands later, with far more danmaku, fills the cells below without moving a card or taking the 2×2 lead (layout shift 0)')
    # Some loaders append regular .feed-card rows. Once those fill the two
    # reserved rows, the skeleton and both positioning anchors should retire.
    more = ''.join(CARD.format(bvid=bv(71000 + k), n=90 + k, views='3.2万', dm='1', dur='07:42',
                               title=f'下一页 {k}', up='UP', mid=7100 + k, date='1小时前', tag='') for k in range(10))
    page.evaluate("html=>document.querySelector('[data-btr-grid]').insertAdjacentHTML('beforeend',html)", more)
    page.wait_for_function("document.querySelector('[data-btr-grid][data-btr-rows-ready]')", timeout=3000)
    assert page.evaluate("""() => {const g = document.querySelector('[data-btr-grid]');
      return getComputedStyle(document.documentElement,'::after').content === 'none' &&
        getComputedStyle(g).anchorName === 'none' && getComputedStyle(g.parentElement).anchorName === 'none';}""")
    assert page.evaluate(LEAD_BV) == lead0
    assert {k: v for k, v in page.evaluate(POS).items() if k in pos1} == pos1
    ok('a filled batch releases its offscreen placeholder and anchors without moving the rendered cards')
    ctx.close()

    # ---------- 换一批, three presses: B 站 and our request bring the same videos, B 站 draws a card late ----------
    # B 站's 换一换 asks the same feed API at the same moment as our top-up, so both can bring the same video, and B 站
    # may draw one more card after ours are up. No frame may show a video twice, no batch may bring back a video an
    # earlier batch showed (B 站's or ours), and the grid keeps its 12 cards.
    ctx, page, errors, calls = open_home(browser, infinite=False)
    lead_spans(page, 5)
    # Every frame's visible cards, read after the page's own work in that frame: an observer made after the enhancer's
    # asks for its frame after the enhancer's has.
    page.evaluate("""() => { window.__dupFrames = []; window.__counts = []; const g = document.querySelector('[data-btr-grid]');
      const look = () => { const ids = [...g.children].filter(n => n.matches('.feed-card') && n.getClientRects().length)
          .map(n => (n.querySelector('a[href*="/video/BV"]')?.href.match(/BV\\w{10}/) || [''])[0]);
        window.__counts.push(ids.length); if (new Set(ids).size !== ids.length) window.__dupFrames.push(ids); };
      let asked = false; new MutationObserver(() => { if (!asked) { asked = true; requestAnimationFrame(() => { asked = false; look(); }); } })
        .observe(g, {childList: true, subtree: true, attributes: true}); }""")
    shown = set(page.evaluate(SHOWN))
    # Press 1: five repeats, five new, and bv(100) / bv(101), which our first feed page also brings (see rcmd above).
    # 1.2 s later B 站 draws one more card: bv(10), which our feed page brought as well and which is up as ours by then.
    second = FIRST[2:7] + [bv(9200 + i) for i in range(5)] + [bv(100), bv(101)]
    page.evaluate('html => { window.SECOND_HTML = html; }', native_cards(second))
    page.evaluate("document.querySelector('.roll-btn').click()")
    page.wait_for_function("document.querySelectorAll('[data-btr-grid] > .feed-card[data-btr-fill]').length >= 4", timeout=8000)
    page.wait_for_timeout(300)
    fills = page.evaluate("[...document.querySelectorAll('[data-btr-grid] > .feed-card[data-btr-fill]')].map(n => n.querySelector('a').href.match(/BV\\w{10}/)[0])")
    assert bv(10) in fills and not {bv(100), bv(101)} & set(fills), fills
    page.evaluate("html => { const g = document.querySelector('[data-btr-grid]'), t = document.createElement('template'); t.innerHTML = html; g.querySelector('.feed-roll-btn').before(...t.content.children); }",
                  native_cards([bv(10)]))
    page.wait_for_function(f"![...document.querySelectorAll('[data-btr-grid] > .feed-card[data-btr-fill] a')].some(a => a.href.includes('{bv(10)}'))", timeout=3000)
    page.wait_for_timeout(400)
    now = page.evaluate(SHOWN)
    assert len(now) == 12 and len(set(now)) == 12, now
    assert not page.evaluate("window.__dupFrames"), page.evaluate("window.__dupFrames")[:2]
    shown |= set(now)
    # The masthead: 屏蔽了 counts rules only (there are none); the five repeats are a tooltip on the time.
    note = page.evaluate(f"(() => {{ const n = {MAST}.querySelector('.mast .note'); return {{text: n.textContent, blk: !!n.querySelector('.blk'), tip: n.querySelector('.live span')?.title || ''}}; }})()")
    assert '屏蔽' not in note['text'] and not note['blk'] and note['tip'] == '已去掉 5 个重复', note
    ok('换一批: a video that B 站 and our top-up both bring shows once, a card B 站 draws late replaces our copy before that frame is drawn, and repeats are not counted as blocked')

    # Presses 2 and 3: nothing an earlier batch showed comes back, B 站's or ours, and the grid keeps its 12 cards.
    for k in range(2):
        before = page.evaluate(SHOWN)
        nxt = before[:5] + [bv(9300 + 10 * k + i) for i in range(7)]
        page.evaluate('html => { window.SECOND_HTML = html; }', native_cards(nxt))
        page.wait_for_function(f"{MAST}.querySelector('.modes button').getAttribute('aria-busy') === 'false'", timeout=12000)
        page.evaluate("document.querySelector('.roll-btn').click()")
        page.wait_for_function(f"window.rolls === {k + 2}")
        page.wait_for_function("document.querySelectorAll('[data-btr-grid] > [data-btr-dup]').length >= 5", timeout=8000)
        page.wait_for_timeout(1200)
        now = page.evaluate(SHOWN)
        ours = page.evaluate("[...document.querySelectorAll('[data-btr-grid] > .feed-card[data-btr-fill]')].filter(n => n.getClientRects().length).map(n => n.querySelector('a').href.match(/BV\\w{10}/)[0])")
        assert len(now) == 12 and len(set(now)) == 12, (k, now)
        assert not set(ours) & shown, (k, set(ours) & shown)
        shown |= set(now)
    assert not page.evaluate("window.__dupFrames"), page.evaluate("window.__dupFrames")[:2]
    counts = page.evaluate("window.__counts")
    assert min(counts) >= 12 and max(counts) <= 13, counts
    # Each press is measured from the click to the frame that shows its grid (btr:press-paint), warm or not.
    paints = page.evaluate("performance.getEntriesByName('btr:press-paint').map(m => [!!m.detail?.warm, Math.round(m.duration)])")
    assert len(paints) == 3, paints
    ok(f'换一批: three presses in a row bring back nothing an earlier batch showed, B 站\'s cards or ours, and the grid never loses a row (press → paint: {", ".join(f"{d} ms" + (" warm" if w else "") for w, d in paints)})')

    # The saved batch prints each card's date after its UP name, as the live cards do.
    page.wait_for_function(f"{MAST}.querySelector('.hist') && !{MAST}.querySelector('.hist').hidden && !{MAST}.querySelector('.hist button').disabled", timeout=8000)
    page.evaluate(f"{MAST}.querySelector('.hist button').click()")
    page.wait_for_function(f"{MAST}.querySelector('#btr-flow-history .grid .card')")
    dates = page.evaluate(f"[...{MAST}.querySelectorAll('#btr-flow-history .grid .card .meta')].map(m => [m.querySelector('.up')?.textContent, m.querySelector('.date')?.textContent || ''])")
    assert dates and all(re.fullmatch(r'· (\d+小时前|昨天 \d\d:\d\d|\d+天前|\d+月\d+日|刚刚|\d+分钟前)', d) for _, d in dates), dates
    lead_up = page.evaluate(f"getComputedStyle({MAST}.querySelector('#btr-flow-history .card.lead .meta .up')).fontWeight")
    assert lead_up == '400', lead_up
    page.keyboard.press('Escape')
    page.wait_for_function(f"!{MAST}.querySelector('#btr-flow-history')")
    ok('上一批: every saved card prints its date after the UP name; the lead\'s UP name is set like the live lead\'s')
    assert not errors, errors
    ctx.close()

    # ---------- before hydration: the first paint is already the final layout ----------
    # The flags of the last visit are mirrored in localStorage, so 场记 and the homepage skin are on at document_start.
    flags = ("() => { localStorage.setItem('btr-slate-flags', JSON.stringify({slateEnabled: true, slateMotion: true, slateHero: true}));"
             " localStorage.setItem('btr-flow-flags', JSON.stringify({clean: true, carousel: true, banner: false, ads: true, infinite: false})); }")
    ctx, page, errors, calls = open_home(browser, infinite=False, before=flags, hydrated=False)
    # B 站's server-rendered first screen with an ad in it, as the parser hands it over.
    page.wait_for_timeout(400)
    pre = page.evaluate("""() => { const g = document.querySelector('.recommended-container_floor-aside > .container'), h = document.documentElement;
      return {slate: h.getAttribute('data-btr-slate') || '', clean: h.hasAttribute('data-btr-home-clean'), hero: g.querySelector(':scope > [data-btr-hero]')?.querySelector('a')?.href.match(/BV\\w{10}/)[0],
        inserted: [...g.children].filter(n => n.matches('[data-btr-flow-owned]')).length, toolbar: !!g.parentElement.querySelector('#btr-flow-toolbar'),
        early: (() => { const t = document.querySelector('#btr-flow-toolbar'); if (!t) return null; const r = t.getBoundingClientRect(), a = g.parentElement.getBoundingClientRect(), h1 = t.shadowRoot.querySelector('.mast h1').getBoundingClientRect();
          return {parent: t.parentElement === h, mark: t.hasAttribute('data-btr-early'), inert: t.inert, dx: r.left - a.left, dy: r.top - a.top, dw: r.width - a.width, h1: [h1.left, h1.top], chan: t.shadowRoot.querySelectorAll('.chan a').length,
            under: getComputedStyle(g.parentElement, '::before').visibility}; })(),
        rows: (() => { const a = getComputedStyle(h, '::after'), r = g.getBoundingClientRect(); return {content: a.content, top: parseFloat(a.top) - (r.bottom + scrollY), left: parseFloat(a.left) - r.left, width: parseFloat(a.width) - r.width, height: parseFloat(a.height)}; })(),
        tally: g.querySelector(':scope > [data-btr-hero] .bili-video-card__info--owner')?.getAttribute('data-btr-tally') || '', wait: h.hasAttribute('data-btr-early-wait'),
        shown: getComputedStyle(g).visibility, chip: getComputedStyle(g.querySelector(':scope > [data-btr-hero] .bili-video-card__stats--left')).opacity,
        grid: g.hasAttribute('data-btr-grid'), cols: getComputedStyle(g).gridTemplateColumns.split(' ').length, mast: getComputedStyle(g.parentElement, '::before').content,
        anims: [...g.children].flatMap(n => n.getAnimations({subtree: true})).filter(a => !(a instanceof CSSTransition)).length}; }""")
    assert 'home' in pre['slate'] and pre['clean'] and pre['hero'] and not pre['inserted'] and not pre['toolbar'] and not pre['grid'], pre
    assert pre['cols'] == 5 and pre['mast'] == '"推荐"' and pre['anims'] == 0, pre
    # The masthead is up with the grid's first frame (R2-3): hung off <html> (outside the tree Vue hydrates), inert, over
    # the kept box exactly, its channels in, the 「推荐」 placeholder under it hidden.
    e = pre['early']
    assert e and e['parent'] and e['mark'] and e['inert'] and e['dx'] == 0 and e['dy'] == 0 and e['dw'] == 0 and e['chan'] >= 4 and e['under'] == 'hidden', e
    # The rows B 站's loader fills are held as cover boxes right under the grid, one row gap down, across its width.
    r = pre['rows']
    assert r['content'] == '""' and abs(r['top'] - 40) < 1 and abs(r['left']) < 1 and abs(r['width']) < 1 and r['height'] > 300, r
    # The lead's final look (numbers on the UP line, none on the cover) is there before hydration, and the grid, held
    # unseen while it streamed in, was let go by the pass that marked it whole.
    assert pre['tally'].startswith('· ') and pre['chip'] == '0' and not pre['wait'] and pre['shown'] == 'visible', pre
    assert page.evaluate("[...document.styleSheets].some(s => { try { return [...s.cssRules].some(r => r.cssText.includes('data-btr-early-wait')); } catch (_) { return false; } })")
    hero_rect = page.evaluate(RECT, '.recommended-container_floor-aside > .container > [data-btr-hero]')
    # Hydration: the masthead mounts; the lead is the same card in the same place with the same numbers.
    page.evaluate("document.documentElement.setAttribute('data-btr-hydrated', 'fixture')")
    page.wait_for_function("document.querySelector('#btr-flow-toolbar') && document.querySelector('[data-btr-grid] > [data-btr-hero]')", timeout=8000)
    page.wait_for_timeout(400)
    post = page.evaluate("document.querySelector('[data-btr-grid] > [data-btr-hero] a').href.match(/BV\\w{10}/)[0]")
    # At mount the same masthead moves into its place: nothing on screen moves, and it is live.
    moved = page.evaluate("""() => { const t = document.querySelector('#btr-flow-toolbar'), h1 = t.shadowRoot.querySelector('.mast h1').getBoundingClientRect();
      // The empty AI strip (ai-feed.js) joins them a little later, between the two.
      const next = t.nextElementSibling, strip = next?.id === 'btr-ai-feed' && !next.getBoundingClientRect().height;
      return {inGrid: (strip ? next.nextElementSibling : next) === document.querySelector('[data-btr-grid]'), mark: t.hasAttribute('data-btr-early'), inert: t.inert, h1: [h1.left, h1.top], count: document.querySelectorAll('#btr-flow-toolbar').length}; }""")
    assert moved['inGrid'] and not moved['mark'] and not moved['inert'] and moved['count'] == 1 and moved['h1'] == pre['early']['h1'], (moved, pre['early'])
    assert post == pre['hero'] and page.evaluate(RECT, '[data-btr-grid] > [data-btr-hero]') == hero_rect, (post, pre)
    assert page.evaluate("document.querySelector('[data-btr-grid] > [data-btr-hero] .bili-video-card__info--owner').getAttribute('data-btr-tally')") == pre['tally']
    assert not errors, errors
    ok('before hydration: the server-rendered grid already has 场记\'s five columns, its lead with its numbers on the UP line and the 「推荐」 masthead space, set by attributes alone (nothing inserted into B 站\'s tree, no entrance, the grid unseen until that pass), with the masthead already standing over its space and the next rows held as cover boxes; at hydration the same masthead moves into that space without moving and the lead stays the same card, in the same place, with the same numbers')
    ctx.close()

    # ---------- 换一批 with a warm screen: built on intent only, swapped in within one frame ----------
    ctx, page, errors, calls = open_home(browser, infinite=False)
    lead_spans(page, 5)
    # First paint is final: B 站's server-rendered cards play no entrance, and the masthead's place was held from the
    # first frame (the reservation and the masthead are the same height, so the grid does not move when it mounts).
    anims = page.evaluate("[...document.querySelectorAll('[data-btr-grid] > .feed-card')].flatMap(n => n.getAnimations({subtree: true})).filter(a => !(a instanceof CSSTransition)).map(a => a.animationName || 'script')")
    assert anims == [], anims
    top = page.evaluate("document.querySelector('[data-btr-grid]').getBoundingClientRect().top")
    held = page.evaluate("""() => { const t = document.querySelector('#btr-flow-toolbar'); t.style.display = 'none'; document.documentElement.removeAttribute('data-btr-home-ui');
      const y = document.querySelector('[data-btr-grid]').getBoundingClientRect().top, word = getComputedStyle(document.querySelector('.recommended-container_floor-aside'), '::before').content;
      t.style.display = ''; document.documentElement.setAttribute('data-btr-home-ui', ''); return [y, word]; }""")
    assert held[0] == top and held[1] == '"推荐"', (held, top)
    page.wait_for_timeout(1500)
    assert calls['rcmd'] == 0, calls  # no intent yet: nothing is asked of B 站
    MB = f"{MAST}.querySelectorAll('.modes button')[0]"
    page.wait_for_function(f"!{MAST}.querySelector('.ask').hidden")
    box = page.evaluate(f"(() => {{ const r = {MB}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }})()")
    page.mouse.move(box[0], box[1])
    for _ in range(30):
        if calls['rcmd']:
            break
        page.wait_for_timeout(100)
    assert calls['rcmd'] >= 1, calls  # resting on 换一批 builds the next screen
    assert not page.evaluate("document.querySelector('[data-btr-own-card]')")  # built off the page
    # The press: what the next frame shows is read in that frame (a rAF asked for in the click's capture phase, before
    # the press is handled, runs before the frame that the swap is drawn in).
    page.evaluate("""() => { window.__press = null; window.__batchEvents = []; document.addEventListener('btr-feed-batch', e => __batchEvents.push(e.detail));
      addEventListener('click', e => { if (window.__press) return; const t0 = performance.now(); window.__press = {t0};
        requestAnimationFrame(() => { const g = document.querySelector('[data-btr-grid]');
          __press.ids = [...g.children].filter(n => n.matches('.feed-card') && n.getClientRects().length && getComputedStyle(n).display !== 'none')
            .map(n => (n.querySelector('a[href*="/video/BV"]')?.href.match(/BV\\w{10}/) || [''])[0]);
          __press.frame = performance.now() - t0; __press.lead = !!g.querySelector(':scope > [data-btr-hero][data-btr-own-card]'); }); }, true); }""")
    page.wait_for_timeout(2500)  # the covers are decoded
    page.mouse.click(box[0], box[1])
    page.wait_for_function("window.__press && window.__press.ids", timeout=3000)
    press = page.evaluate("window.__press")
    assert page.evaluate("window.rolls") == 0, 'the warm press must not ask B 站 again'
    assert len(press['ids']) == 12 and len(set(press['ids'])) == 12 and not set(press['ids']) & set(FIRST) and press['lead'], press
    measured = page.evaluate("performance.getEntriesByName('btr:press-paint').map(m => m.duration)")
    assert measured and measured[0] < 50 and press['frame'] < 50, (measured, press['frame'])
    assert page.evaluate("document.querySelector('[data-btr-grid]').hasAttribute('data-btr-own')")
    lead_spans(page, 5)
    # The digits are for the eye (aria-hidden); a screen reader reads the position as text (a span may not carry a name).
    take = page.evaluate(f"(() => {{ const t = {MAST}.querySelector('.hist .tk'); return [[...t.children].filter(n => !n.matches('.sr')).map(n => n.textContent).join(''), t.querySelector('.sr')?.textContent, t.getAttribute('aria-label'),"
                         " [...t.children].filter(n => !n.matches('.sr')).every(n => n.getAttribute('aria-hidden') === 'true')]; })()")
    assert take[0] == '02 / 02' and take[1] == '第 2 批，共 2 批' and take[2] is None and take[3], take
    assert {'mode': 'batch', 'n': 2, 'total': 2} in page.evaluate("window.__batchEvents"), page.evaluate("window.__batchEvents")
    ok(f"换一批 with a warm screen: nothing is fetched before the pointer rests on 换一批; the press swaps in 12 new cards and a lead in the next frame ({press['frame']:.1f} ms press → frame, btr:press-paint {measured[0]:.1f} ms), B 站 is not asked again, the take reads 02 / 02")
    # 不感兴趣 on one of the swapped-in cards: its placeholder is part of the batch on screen (not hidden with B 站's
    # cards), and the grid keeps its rows.
    cells = page.evaluate("document.querySelectorAll('[data-btr-grid][data-btr-own] > [data-btr-overflow]').length")
    page.evaluate("document.querySelector('[data-btr-grid] > [data-btr-own-card]:not([data-btr-hero]) .bili-video-card__info--no-interest').click()")
    page.wait_for_function("document.querySelector('#btr-flow-fill .btr-menu')", timeout=3000)
    mb = page.locator('#btr-flow-fill .btr-menu button', has_text='不感兴趣').bounding_box()
    page.mouse.click(mb['x'] + mb['width'] / 2, mb['y'] + mb['height'] / 2)
    page.wait_for_function("document.querySelector('[data-btr-grid] > .btr-gone-card')", timeout=3000)
    gone = page.evaluate("""() => { const p = document.querySelector('[data-btr-grid] > .btr-gone-card'), r = p.getBoundingClientRect();
      return {display: getComputedStyle(p).display, w: r.width, h: r.height, undo: p.querySelector('.undo').getClientRects().length > 0,
        own: p.hasAttribute('data-btr-own-card'), bg: getComputedStyle(p.querySelector('.btr-gone-cover')).backgroundColor}; }""")
    sunk = page.evaluate("(() => { const t = document.createElement('i'); t.style.color = 'var(--sl-sunk)'; document.body.append(t); const c = getComputedStyle(t).color; t.remove(); return c; })()")
    assert gone['display'] != 'none' and gone['w'] > 100 and gone['h'] > 100 and gone['undo'] and gone['own'] and gone['bg'] == sunk, (gone, sunk)
    # Our cards in B 站's grid read the 场记 tokens (a cover still loading sits on the sunk paper, not a fixed light grey).
    assert page.evaluate("getComputedStyle(document.querySelector('[data-btr-grid] > [data-btr-own-card] .bili-video-card__image--wrap')).backgroundColor") == sunk
    assert page.evaluate("document.querySelectorAll('[data-btr-grid][data-btr-own] > [data-btr-overflow]').length") == cells
    page.locator('[data-btr-grid] > .btr-gone-card .btr-gone-info button').click()
    page.wait_for_function("!document.querySelector('[data-btr-grid] > .btr-gone-card')", timeout=3000)
    page.wait_for_timeout(300)
    spares = page.evaluate("[...document.querySelectorAll('[data-btr-grid][data-btr-own] > [data-btr-fill]')].filter(n => n.getClientRects().length).length")
    assert spares >= 11, spares
    ok('不感兴趣 on a swapped-in card: the placeholder (paper well, 撤销) shows in the batch, the rows are kept, and after 知道了 the spare that refills it shows too')
    # The second press (pressed in this tab: the next screen was built at idle) is a swap too, with nothing repeated.
    first_swap = set(press['ids'])
    page.wait_for_function("document.querySelector('[data-btr-grid]') && performance.getEntriesByName('btr:press-paint').length === 1")
    page.wait_for_timeout(2500)
    page.evaluate("window.__press = null")
    page.mouse.click(box[0], box[1])
    page.wait_for_function("window.__press && window.__press.ids", timeout=3000)
    press = page.evaluate("window.__press")
    assert page.evaluate("window.rolls") == 0 and page.evaluate("performance.getEntriesByName('btr:press-paint').length") == 2
    assert len(press['ids']) == 12 and not set(press['ids']) & (first_swap | set(FIRST)), press
    ok('a second press is swapped from the screen built at idle after the first: 12 cards, none shown before')
    # ‹ steps back to the saved first screen; B 站 drawing a batch of its own takes over from ours.
    page.evaluate(f"{MAST}.querySelector('.hist button').click()")
    page.wait_for_function(f"{MAST}.querySelector('#btr-flow-history .grid .card')")
    page.keyboard.press('Escape')
    page.wait_for_function(f"!{MAST}.querySelector('#btr-flow-history')")
    # B 站 re-rendering its hidden cards (a patch after hydration, a resize, a login change) is not a batch the reader
    # asked for: ours stays.
    page.evaluate("""html => { const g = document.querySelector('[data-btr-grid]'), t = document.createElement('template'); t.innerHTML = html;
      const old = [...g.children].filter(n => n.matches('.feed-card') && !n.hasAttribute('data-btr-flow-owned')); old[0].replaceWith(t.content.firstElementChild); }""", native_cards([FIRST[0]]))
    page.set_viewport_size({'width': 1600, 'height': 1000}); page.wait_for_timeout(500); page.set_viewport_size({'width': 1920, 'height': 1080}); page.wait_for_timeout(500)
    assert page.evaluate("document.querySelector('[data-btr-grid]').hasAttribute('data-btr-own') && document.querySelectorAll('[data-btr-grid] > [data-btr-own-card]').length >= 12")
    # B 站's own 换一换 over our batch, as Vue does it: the top eight are new, the four after them are the nodes it already
    # had (the batch under ours, two batches back). They must never show, and the grid is topped back up to its size.
    tail = FIRST[8:12]
    page.evaluate("""([html, tail]) => { window.__rollFrames = []; const g = document.querySelector('[data-btr-grid]'), b = document.querySelector('.roll-btn');
      b.addEventListener('click', e => { e.stopImmediatePropagation(); rolls++; setTimeout(() => {
        for (const n of [...g.children]) if (n.matches('.feed-card') && !n.hasAttribute('data-btr-flow-owned') && !tail.some(id => n.querySelector(`a[href*="${id}"]`))) n.remove();
        const t = document.createElement('template'); t.innerHTML = html; g.prepend(...t.content.children); }, 200); }, {capture: true, once: true});
      const look = () => { __rollFrames.push([...g.children].filter(n => n.matches('.feed-card') && n.getClientRects().length && getComputedStyle(n).display !== 'none')
        .map(n => (n.querySelector('a[href*="/video/BV"]')?.href.match(/BV\\w{10}/) || [''])[0])); if (__rollFrames.length < 240) requestAnimationFrame(look); };
      requestAnimationFrame(look); }""", [native_cards([bv(9500 + i) for i in range(8)]), tail])
    page.evaluate("document.querySelector('.roll-btn').click()")
    page.wait_for_function("!document.querySelector('[data-btr-grid]').hasAttribute('data-btr-own') && !document.querySelector('[data-btr-own-card]')", timeout=5000)
    page.wait_for_function("document.querySelectorAll('[data-btr-grid] > .feed-card[data-btr-fill]').length >= 4", timeout=8000)
    page.wait_for_timeout(1500)
    now = page.evaluate(SHOWN)
    assert len(now) == 12 and len(set(now)) == len(now) and not set(now) & set(FIRST), now
    seen_tail = [f for f in page.evaluate("window.__rollFrames") if set(f) & set(tail)]
    assert not seen_tail, seen_tail[:2]
    assert not errors, errors
    ok('‹ shows the saved first screen; B 站 re-rendering its hidden cards keeps our batch; B 站\'s own 换一换 over it brings its new cards, never shows the batch under ours, and the grid is topped back up to 12')
    ctx.close()

    # ---------- 换一批 with nothing built ahead (RG1-1): one step, the old screen untouched until the new one is ready ----------
    # A press with no intent shown first (no hover, no earlier press): the next screen is built then, while the screen on
    # show stays exactly as it is (the switch spins), and it goes in within one frame with every cover drawn. B 站's
    # 换一换 is not asked, so no frame shows its redrawn grid and our top-up after it.
    ctx, page, errors, calls = open_home(browser, infinite=False)
    lead_spans(page, 5)
    page.wait_for_function(f"!{MAST}.querySelector('.ask').hidden")
    page.wait_for_timeout(600)
    assert calls['rcmd'] == 0, calls
    page.evaluate("""() => { window.__steps = []; const g = document.querySelector('[data-btr-grid]'); let last = '';
      const look = () => { const vis = [...g.children].filter(n => n.matches('.feed-card') && n.getClientRects().length && getComputedStyle(n).display !== 'none');
        const sig = vis.map(n => (n.querySelector('a[href*="/video/BV"]')?.href.match(/BV\\w{10}/) || [''])[0]).join(' ');
        const hero = g.querySelector(':scope > [data-btr-hero]'), imgs = vis.map(n => n.querySelector('img')).filter(Boolean);
        if (sig !== last) { last = sig; __steps.push({ids: sig.split(' '), lead: hero ? (hero.querySelector('a[href*="/video/BV"]')?.href.match(/BV\\w{10}/) || [''])[0] : '',
          covers: imgs.filter(i => i.complete && i.naturalWidth > 0).length, n: imgs.length}); }
        if (performance.now() < 60000) requestAnimationFrame(look); };
      requestAnimationFrame(look); }""")
    page.wait_for_function("window.__steps.length === 1")
    busy = page.evaluate(f"(() => {{ const b = {MAST}.querySelectorAll('.modes button')[0]; b.click(); return b.getAttribute('aria-busy'); }})()")
    assert busy == 'true', busy  # the switch says the press is under way at once
    page.wait_for_function("window.__steps.length >= 2", timeout=6000)
    page.wait_for_timeout(1200)
    steps = page.evaluate("window.__steps")
    assert len(steps) == 2, [s['ids'][:3] for s in steps]  # one change of cards per press, nothing in between
    assert set(steps[0]['ids']) <= set(FIRST), steps[0]
    assert len(steps[1]['ids']) == 12 and len(set(steps[1]['ids'])) == 12 and not set(steps[1]['ids']) & set(FIRST), steps[1]
    assert steps[1]['lead'] and steps[1]['covers'] == steps[1]['n'] == 12, steps[1]  # the lead and every cover drawn in that frame
    assert page.evaluate("window.rolls") == 0 and calls['rcmd'] >= 1, (page.evaluate("window.rolls"), calls)
    assert page.evaluate(f"{MAST}.querySelectorAll('.modes button')[0].getAttribute('aria-busy')") == 'false'
    paint = page.evaluate("performance.getEntriesByName('btr:press-paint').map(m => [!!m.detail?.warm, Math.round(m.duration)])")
    assert len(paint) == 1 and paint[0][0], paint
    assert not errors, errors
    ok(f'换一批 with nothing built ahead: the screen on show stays as it is while the next one is built, then 12 new cards and the lead go in within one frame with every cover drawn (press → paint {paint[0][1]} ms); B 站\'s 换一换 is not asked')
    ctx.close()

    # ---------- 无限下滑, Back after the browser dropped the page: the same batches, the same card under the reader ----------
    ctx, page, errors, calls = open_home(browser, infinite=True)
    for _ in range(20):
        if page.locator('#btr-flow-feed .btr-batch').count() >= 2:
            break
        page.mouse.wheel(0, 3000); page.wait_for_timeout(400)
    page.wait_for_function("document.querySelectorAll('#btr-flow-feed .btr-batch').length >= 2", timeout=15000)
    page.evaluate("document.querySelectorAll('#btr-flow-feed .btr-batch')[1].querySelectorAll('.feed-card')[6].scrollIntoView({block: 'start'}); scrollBy(0, -200)")
    page.wait_for_timeout(600)
    mark = page.evaluate("""() => { const n = document.querySelectorAll('#btr-flow-feed .btr-batch')[1].querySelectorAll('.feed-card')[6];
      return {bv: n.querySelector('a').href.match(/BV\\w{10}/)[0], y: Math.round(n.getBoundingClientRect().top)}; }""")
    BATCHES = "[...document.querySelectorAll('#btr-flow-feed .btr-batch')].map(s => [s.dataset.batch, [...s.querySelectorAll('.feed-card a.bili-video-card__image--link')].map(a => a.href.match(/BV\\w{10}/)[0])])"
    batches = page.evaluate(BATCHES)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted: false}))")
    saved = page.evaluate("sessionStorage.getItem('btrFlowBack')")
    assert saved and json.loads(saved)['batches'], saved
    ctx.close()
    # The page loads again for Back (no back/forward cache): this tab's storage still has what pagehide wrote.
    stub = ("s => { sessionStorage.setItem('btrFlowBack', s); const real = performance.getEntriesByType.bind(performance);"
            " performance.getEntriesByType = t => t === 'navigation' ? [{type: 'back_forward'}] : real(t);"
            " window.__restoreFlag = []; new MutationObserver(rs => rs.forEach(r => __restoreFlag.push(r.oldValue)))"
            ".observe(document.documentElement, {attributes: true, attributeOldValue: true, attributeFilter: ['data-btr-feed-restore']}); }")
    ctx, page, errors, calls = open_home(browser, infinite=True, before=f"({stub})({json.dumps(saved)})")
    page.wait_for_function("document.querySelectorAll('#btr-flow-feed .btr-batch').length >= 2", timeout=8000)
    page.wait_for_timeout(300)
    again = page.evaluate(BATCHES)
    # What was stored: up to the batch after the reader's (a batch loaded ahead below that is not kept).
    kept = len(json.loads(saved)['batches'])
    assert kept >= 2 and again[:kept] == batches[:kept], (again, batches)
    y = page.evaluate("bv => Math.round(document.querySelector(`#btr-flow-feed a[href*='${bv}']`).closest('.feed-card').getBoundingClientRect().top)", mark['bv'])
    assert abs(y - mark['y']) <= 2, (y, mark)
    assert page.evaluate("sessionStorage.getItem('btrFlowBack')") is None  # read once
    # html[data-btr-feed-restore=feed] was up from the start (slate-boot.js flies the picture back to its card) and is gone.
    assert page.evaluate("window.__restoreFlag") == [None, 'feed'], page.evaluate("window.__restoreFlag")  # set, then removed
    assert not errors, errors
    ok('无限下滑: Back after the browser dropped the page brings the same batches back with their numbers, the same card at the same height, from this tab\'s storage, read once')
    ctx.close()

    # ---------- 换一批, Back after the browser dropped the page: the batch the reader left, not B 站's new first screen ----------
    ctx, page, errors, calls = open_home(browser, infinite=False, before=flags, viewport=(1440, 640))
    lead_spans(page, 5)
    page.wait_for_function(f"!{MAST}.querySelector('.ask').hidden")  # the 换个口味 field is in: the switch is where it stays
    box = page.evaluate(f"(() => {{ const r = {MAST}.querySelectorAll('.modes button')[0].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }})()")
    page.mouse.move(box[0], box[1])
    page.wait_for_timeout(2500)
    page.mouse.click(box[0], box[1])
    page.wait_for_function("document.querySelector('[data-btr-grid][data-btr-own] > [data-btr-own-card]')", timeout=5000)
    left = page.evaluate(SHOWN)
    # The reader scrolled a little within the batch before opening a video; the card they opened sits at `spot`. (The
    # pointer leaves the grid: this fixture has no B 站 stylesheet, so a hovered card grows by its ⋮ row here.)
    page.mouse.move(2, 2)
    page.evaluate("scrollTo({top: 260, behavior: 'instant'})")
    page.wait_for_timeout(100)
    spot = page.evaluate(SPOT, 7)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted: false}))")
    saved = page.evaluate("sessionStorage.getItem('btrFlowBatchBack')")
    assert saved and len(json.loads(saved)['cards']) >= 12 and json.loads(saved)['y'] == spot['sy'] == 260, (saved, spot)
    # Every card keeps its length in seconds: the lead is chosen again from these fields and must be the same card.
    assert all('seconds' in c for c in json.loads(saved)['cards'])
    lead_before = page.evaluate(LEAD_BV)
    ctx.close()
    stub = ("([s, f]) => { (new Function('return ' + f))()(); sessionStorage.setItem('btrFlowBatchBack', s); const real = performance.getEntriesByType.bind(performance);"
            " performance.getEntriesByType = t => t === 'navigation' ? [{type: 'back_forward'}] : real(t);"
            " window.__restoreFlag = []; new MutationObserver(rs => rs.forEach(r => __restoreFlag.push(r.oldValue)))"
            ".observe(document.documentElement, {attributes: true, attributeOldValue: true, attributeFilter: ['data-btr-feed-restore']}); }")
    ctx, page, errors, calls = open_home(browser, infinite=False, before=f"({stub})({json.dumps([saved, flags])})", viewport=(1440, 640))
    page.wait_for_function("document.querySelector('[data-btr-grid][data-btr-own]') && !document.documentElement.hasAttribute('data-btr-feed-restore')", timeout=8000)
    lead_spans(page, 5)
    back = page.evaluate(SHOWN)
    assert back == left[:len(back)] and len(back) == 12, (back, left)
    # The same scroll, the same lead, and the opened card in the very place it was (slate-boot.js flies the picture there).
    assert page.evaluate(LEAD_BV) == lead_before, (lead_before, page.evaluate(LEAD_BV))
    there = page.evaluate(SPOT_OF, spot['bv'])
    assert there == {'x': spot['x'], 'y': spot['y'], 'sy': spot['sy']}, (there, spot)
    # The covers were asked for at document_start, from the saved addresses, before the cards were built.
    assert page.evaluate("performance.getEntriesByType('resource').filter(e => e.name.includes('@672w_378h_1c_!web-home-common-cover.avif')).length") >= 12
    assert page.evaluate("window.__restoreFlag") == [None, 'batch'], page.evaluate("window.__restoreFlag")  # set, then removed
    assert page.evaluate("sessionStorage.getItem('btrFlowBatchBack')") is None and calls['rcmd'] == 0, calls
    assert json.loads(saved)['lead'] == lead_before, saved
    # B 站's first-load filler goes on fetching into its hidden grid under the restored screen, and its pages bring
    # videos the restored screen shows (JR-1, live 2026-12-10: the first eight restored cards went, the rest moved up
    # and the scroll fell to 0). None of ours goes, nothing moves, the lead stays; the screen keeps a window's height.
    page.evaluate("html => { const t = document.createElement('template'); t.innerHTML = html; document.querySelector('[data-btr-grid]').append(...t.content.children); }",
                  native_cards(back[1:5] + [bv(91000 + k) for k in range(6)]))
    page.wait_for_timeout(500)
    assert page.evaluate(SHOWN) == back and page.evaluate(SPOT_OF, spot['bv']) == there and page.evaluate(LEAD_BV) == lead_before, (page.evaluate(SHOWN), back)
    assert page.evaluate("document.querySelector('[data-btr-grid]').getAttribute('data-btr-own')") == 'back'
    assert page.evaluate("document.querySelector('[data-btr-grid]').getBoundingClientRect().height") >= 640
    assert not errors, errors
    ok('换一批: Back after the browser dropped the page shows the batch the reader left at the same scroll, with the same lead and the opened card in its place (B 站\'s new first screen is held unseen meanwhile), from this tab\'s storage, read once, with no feed request')
    ctx.close()

    # JR-11: a frame drawn before that screen is back (here: before hydration) shows each held card's empty cover box,
    # nothing inside it and nothing under it, so the grid has its shape instead of a blank (no flight with reduced motion).
    ctx, page, errors, calls = open_home(browser, infinite=False, before=f"({stub})({json.dumps([saved, flags])})", viewport=(1440, 640), hydrated=False)
    page.wait_for_timeout(400)
    held = page.evaluate("""() => { const h = document.documentElement, c = document.querySelector('.recommended-container_floor-aside > .container > .feed-card:not([data-btr-hero])');
      const box = c.querySelector('.bili-video-card__image'), r = box.getBoundingClientRect(), vis = n => getComputedStyle(n).visibility;
      return {mark: h.getAttribute('data-btr-feed-restore'), wait: h.hasAttribute('data-btr-early-wait'), card: vis(c), box: vis(box), bg: getComputedStyle(box).backgroundColor,
        img: vis(box.querySelector('img')), stats: vis(box.querySelector('.bili-video-card__stats--text')), title: vis(c.querySelector('.bili-video-card__info--tit')), w: r.width, h: r.height}; }""")
    assert held['mark'] == 'batch' and not held['wait'] and held['card'] == 'hidden' and held['box'] == 'visible', held
    assert held['img'] == held['stats'] == held['title'] == 'hidden' and held['w'] > 100 and held['h'] > 50 and held['bg'] not in ('', 'rgba(0, 0, 0, 0)'), held
    # BK 2: the saved screen itself is already drawn, on <html> over the grid's box (outside Vue's tree), by the feed's own
    # card builder, with the lead the reader saw; at hydration the very same nodes move into the grid and the stage goes,
    # every card (and the lead) staying in the same place to the pixel.
    STAGE = """() => { const g = document.querySelector('#btr-flow-feed[data-btr-stage] > .btr-grid'); if (!g) return null;
      const ab = n => { const r = n.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)]; };
      return {parent: g.parentElement.parentElement === document.documentElement, ssr: !!document.querySelector('[data-btr-grid]'), n: g.children.length, own: g.children[0].__btrCard !== undefined || true,
        hero: !!g.querySelector(':scope > [data-btr-hero]'), tally: !!g.querySelector('[data-btr-hero] [data-btr-tally]'), flag: document.documentElement.hasAttribute('data-btr-back-stage'),
        rects: [...g.children].map(ab), bvs: [...g.children].map(n => (n.querySelector('a[href*="/video/BV"]').href.match(/BV\\w{10}/) || [''])[0]),
        anchored: getComputedStyle(document.querySelector('#btr-flow-feed[data-btr-stage]')).position === 'absolute'}; }"""
    stage = page.evaluate(STAGE)
    assert stage and stage['parent'] and not stage['ssr'] and stage['flag'] and stage['anchored'] and stage['n'] == len(back) and stage['bvs'] == back, (stage, back)
    assert stage['hero'] and stage['tally'], stage
    assert page.evaluate("[...document.querySelectorAll('[data-btr-stage] .bili-video-card__cover img')].every(i => i.classList.contains('btr-loaded'))")
    page.evaluate("document.documentElement.setAttribute('data-btr-hydrated', 'fixture')")
    page.wait_for_function("document.querySelector('[data-btr-grid][data-btr-own]') && !document.documentElement.hasAttribute('data-btr-feed-restore')", timeout=8000)
    after = page.evaluate("""() => [...document.querySelectorAll('[data-btr-grid] > [data-btr-own-card]')].map(n => { const r = n.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)]; })""")
    assert after == stage['rects'], (after[:3], stage['rects'][:3])
    assert page.evaluate("!document.getElementById('btr-flow-feed')?.hasAttribute('data-btr-stage') && !document.documentElement.hasAttribute('data-btr-back-stage') && document.querySelectorAll('[data-btr-stage]').length === 0")
    assert page.evaluate(SHOWN) == back, (page.evaluate(SHOWN), back)
    assert not errors, errors
    ok('换一批, Back before hydration: the saved screen is drawn at once on <html> over the grid (the same cards, the lead, covers decoded), and at hydration the same nodes move into the grid with every rect unchanged to the pixel; the held cover boxes of B 站\'s own cards stay under it')
    ctx.close()

    # ---------- the same Back when the reader opened one of B 站's own first-screen cards (no press before) ----------
    ctx, page, errors, calls = open_home(browser, infinite=False, before=flags, viewport=(1440, 640))
    lead_spans(page, 5)
    page.mouse.move(2, 2)
    page.evaluate("scrollTo({top: 200, behavior: 'instant'})")
    page.wait_for_timeout(100)
    ON_SCREEN = """() => [...document.querySelectorAll('[data-btr-grid] > .feed-card')].filter(n => n.getClientRects().length && getComputedStyle(n).display !== 'none')
      .map(n => { const r = n.getBoundingClientRect(); return [(n.querySelector('a[href*="/video/BV"]').href.match(/BV\\w{10}/) || [''])[0], Math.round(r.x), Math.round(r.y), Math.round(r.width)]; })"""
    first = page.evaluate(ON_SCREEN)
    lead_before = page.evaluate(LEAD_BV)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted: false}))")
    saved = page.evaluate("sessionStorage.getItem('btrFlowBatchBack')")
    assert saved and json.loads(saved)['y'] == 200, saved
    ctx.close()
    ctx, page, errors, calls = open_home(browser, infinite=False, before=f"({stub})({json.dumps([saved, flags])})", viewport=(1440, 640))
    page.wait_for_function("document.querySelector('[data-btr-grid][data-btr-own]') && !document.documentElement.hasAttribute('data-btr-feed-restore')", timeout=8000)
    page.mouse.move(2, 2)
    page.wait_for_timeout(100)
    again = page.evaluate(ON_SCREEN)
    assert again == first and page.evaluate("scrollY") == 200, (again, first)
    assert page.evaluate(LEAD_BV) == lead_before and calls['rcmd'] == 0, (lead_before, page.evaluate(LEAD_BV), calls)
    assert not errors, errors
    ok('换一批: the same Back after opening one of B 站\'s own first-screen cards puts that first screen back, every card in its place, the same lead and scroll')
    ctx.close()

    # ---------- 无限下滑: Back after opening one of B 站's first-screen cards, with B 站 serving another first screen ----------
    ctx, page, errors, calls = open_home(browser, infinite=True, before=flags, viewport=(1440, 640))
    page.wait_for_function("document.querySelectorAll('#btr-flow-feed .btr-batch').length >= 1", timeout=15000)
    lead_spans(page, 5)
    page.mouse.move(2, 2)
    page.evaluate("scrollTo({top: 200, behavior: 'instant'})")
    page.wait_for_timeout(300)
    first = page.evaluate(ON_SCREEN)
    lead_before = page.evaluate(LEAD_BV)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted: false}))")
    saved, saved_feed = page.evaluate("[sessionStorage.getItem('btrFlowBatchBack'), sessionStorage.getItem('btrFlowBack')]")
    assert saved and json.loads(saved)['mode'] == 'feed' and json.loads(saved)['y'] == 200 and len(json.loads(saved)['cards']) == len(first), (saved, first)
    ctx.close()
    stub2 = ("([s, feed, f]) => { (new Function('return ' + f))()(); sessionStorage.setItem('btrFlowBatchBack', s); if (feed) sessionStorage.setItem('btrFlowBack', feed);"
             " const real = performance.getEntriesByType.bind(performance); performance.getEntriesByType = t => t === 'navigation' ? [{type: 'back_forward'}] : real(t);"
             " window.__restoreFlag = []; new MutationObserver(rs => rs.forEach(r => __restoreFlag.push(r.oldValue)))"
             ".observe(document.documentElement, {attributes: true, attributeOldValue: true, attributeFilter: ['data-btr-feed-restore']}); }")
    other = [bv(9700 + i) for i in range(len(FIRST))]  # B 站 serves the reloaded page a first screen the reader never saw
    ctx, page, errors, calls = open_home(browser, infinite=True, before=f"({stub2})({json.dumps([saved, saved_feed, flags])})", viewport=(1440, 640), first=other)
    page.wait_for_function("document.querySelector('[data-btr-grid][data-btr-own]') && !document.documentElement.hasAttribute('data-btr-feed-restore')", timeout=8000)
    page.mouse.move(2, 2)
    page.wait_for_timeout(300)
    again = page.evaluate(ON_SCREEN)
    assert again == first and page.evaluate("scrollY") == 200, (again, first, page.evaluate("scrollY"))
    assert page.evaluate(LEAD_BV) == lead_before, (lead_before, page.evaluate(LEAD_BV))
    assert not set(other) & set(page.evaluate(SHOWN)), page.evaluate(SHOWN)  # B 站's new first screen stays hidden
    # The mark went up as one token list and came down token by token, never cut short by the other side.
    flag = page.evaluate("window.__restoreFlag")
    assert flag[0] is None and len(flag) >= 2 and all(set((v or '').split()) <= {'batch', 'feed'} for v in flag), flag
    assert page.evaluate("[sessionStorage.getItem('btrFlowBatchBack'), sessionStorage.getItem('btrFlowBack')]") == [None, None]
    # Our batches below it follow on, numbered after it, with none of its cards repeated.
    shown = page.evaluate(SHOWN)
    assert len(shown) == len(set(shown)), shown
    assert not errors, errors
    ok('无限下滑: Back after opening one of B 站\'s first-screen cards puts that first screen back over B 站\'s new one, every card in its place, the same lead and scroll, and the batches below repeat none of it')
    ctx.close()

    # ---------- 无限下滑, deep in the feed (BK-1): the batches around the reader are drawn before hydration ----------
    ctx, page, errors, calls = open_home(browser, infinite=True, before=flags, viewport=(1440, 640))
    page.wait_for_function("document.querySelectorAll('#btr-flow-feed .btr-batch').length >= 1", timeout=15000)
    lead_spans(page, 5)
    page.mouse.move(2, 2)
    for _ in range(40):
        if page.evaluate("document.querySelectorAll('#btr-flow-feed .btr-batch').length") >= 3:
            break
        page.mouse.wheel(0, 900); page.wait_for_timeout(250)
    page.wait_for_timeout(500)
    page.evaluate("() => { const s = document.querySelectorAll('#btr-flow-feed .btr-batch')[1]; scrollTo({top: s.getBoundingClientRect().top + scrollY + 120, behavior: 'instant'}); }")
    page.wait_for_timeout(500)
    DEEP_VIEW = """() => [...document.querySelectorAll('#btr-flow-feed .btr-batch .btr-grid > .feed-card')].filter(n => { const r = n.getBoundingClientRect(); return r.height > 20 && r.bottom > 0 && r.top < innerHeight; })
      .map(n => { const r = n.getBoundingClientRect(); return [(n.querySelector('a[href*="/video/BV"]').href.match(/BV\\w{10}/) || [''])[0], Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })"""
    deep_before = page.evaluate(DEEP_VIEW)
    y_deep = page.evaluate("scrollY")
    assert len(deep_before) >= 3 and y_deep > 600, (deep_before, y_deep)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted: false}))")
    saved, saved_feed = page.evaluate("[sessionStorage.getItem('btrFlowBatchBack'), sessionStorage.getItem('btrFlowBack')]")
    sf = json.loads(saved_feed)
    assert len(sf['hs']) == len(sf['batches']) and all(h > 100 for h in sf['hs']) and isinstance(sf['rel'], int) and sf['iw'] > 0, sf
    ctx.close()
    ctx, page, errors, calls = open_home(browser, infinite=True, before=f"({stub2})({json.dumps([saved, saved_feed, flags])})", viewport=(1440, 640), first=other, hydrated=False)
    page.wait_for_timeout(500)
    # Before hydration: the deeper batches are on <html>, the cards of the window drawn, the rest empty boxes of the saved height.
    pre = page.evaluate("""() => ({deep: !!document.querySelector('#btr-flow-feed[data-btr-deep]'), flag: document.documentElement.hasAttribute('data-btr-back-stage'), y: scrollY,
      parked: document.querySelectorAll('#btr-flow-feed[data-btr-deep] .btr-batch.btr-parked').length, secs: document.querySelectorAll('#btr-flow-feed[data-btr-deep] .btr-batch').length})""")
    assert pre['deep'] and pre['flag'] and pre['secs'] == len(sf['batches']) and abs(pre['y'] - y_deep) <= 1, (pre, y_deep)
    deep_stage = page.evaluate(DEEP_VIEW)
    assert [d[0] for d in deep_stage] == [d[0] for d in deep_before], (deep_stage, deep_before)  # the reader's screen is there before hydration
    page.evaluate("document.documentElement.setAttribute('data-btr-hydrated', 'fixture')")
    page.wait_for_function("document.querySelector('[data-btr-grid][data-btr-own]') && !document.documentElement.hasAttribute('data-btr-feed-restore') && !document.querySelector('[data-btr-deep]')", timeout=8000)
    deep_after = page.evaluate(DEEP_VIEW)
    assert [d[0] for d in deep_after] == [d[0] for d in deep_stage], (deep_after, deep_stage)
    assert all(abs(a[i] - b[i]) <= 1 for a, b in zip(deep_after, deep_stage) for i in range(1, 5)), (deep_after, deep_stage)
    assert page.evaluate("!document.documentElement.hasAttribute('data-btr-back-stage') && document.querySelectorAll('[data-btr-stage]').length === 0")
    assert not errors, errors
    ok('无限下滑, deep Back (BK-1): the batches around the reader are drawn before hydration at their saved place and height; when the feed mounts those sections are the ones that go in, with every card of the screen in the same place')
    ctx.close()

    # ---------- the overseas homepage (/zh-Hans), 换一批: B 站's own grid keeps growing; Back keeps the height only ----------
    ZH = HOME + 'zh-Hans'
    ctx, page, errors, calls = open_home(browser, infinite=False, before=flags, viewport=(1440, 900), url=ZH)
    lead_spans(page, 5)
    ANCHOR = """() => { const a = document.querySelector('.recommended-container_overseas > .container > .load-more-anchor'), r = a.getBoundingClientRect(), s = getComputedStyle(a);
      return {display: s.display, visibility: s.visibility, h: r.height, zero: r.top === 0 && r.bottom === 0, empty: a.hasAttribute('data-btr-empty'),
        skeletons: [...a.parentElement.querySelectorAll(':scope > .bili-video-card:not(.feed-card)')].filter(n => n.getClientRects().length).length}; }"""
    anchor = page.evaluate(ANCHOR)
    # The anchor keeps a box (B 站's loader reads it), takes no cell and is never drawn; the skeleton cells are not drawn.
    assert anchor == {'display': 'block', 'visibility': 'hidden', 'h': 1, 'zero': False, 'empty': False, 'skeletons': 0}, anchor
    PLACES = """() => [...document.querySelectorAll('[data-btr-grid] > :is(.feed-card,.bili-feed-card)')].filter(n => n.getClientRects().length)
      .map(n => { const r = n.getBoundingClientRect(); return [(n.querySelector('a[href*="/video/BV"]').href.match(/BV\\w{10}/) || [''])[0], Math.round(r.x), Math.round(r.y + scrollY)]; })"""
    page.mouse.move(2, 2)
    # The first screen fills itself, so a page may already be here.
    before_scroll, start = page.evaluate(f"[({PLACES})(), window.pages]")
    for _ in range(12):
        if page.evaluate('window.pages') >= start + 2:
            break
        page.mouse.wheel(0, 900); page.wait_for_timeout(300)
    page.wait_for_timeout(400)
    grown = page.evaluate(PLACES)
    assert page.evaluate('window.pages') >= start + 2 and len(grown) >= len(before_scroll) + 10, (page.evaluate('window.pages'), len(before_scroll), len(grown))
    # Nothing on the first screen moved, and our feed asks B 站 for nothing here.
    assert grown[:len(before_scroll)] == before_scroll, (grown[:len(before_scroll)], before_scroll)
    assert calls['rcmd'] == 0, calls
    # The reader goes back up to the first screen and opens a card there (B 站's new grid after a reload is one screen tall).
    page.evaluate("scrollTo({top: 120, behavior: 'instant'})")
    page.wait_for_timeout(100)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted: false}))")
    saved = json.loads(page.evaluate("sessionStorage.getItem('btrFlowBatchBack')"))
    assert saved['path'] == '/zh-Hans' and saved['mode'] == '' and saved['y'] == 120 and saved['cards'] == [], saved
    assert not errors, errors
    ctx.close()
    ctx, page, errors, calls = open_home(browser, infinite=False, before=f"({stub})({json.dumps([json.dumps(saved), flags])})", viewport=(1440, 900), url=ZH)
    page.wait_for_function("document.querySelector('[data-btr-grid]') && sessionStorage.getItem('btrFlowBatchBack') === null", timeout=8000)
    page.wait_for_timeout(300)
    # No promise to slate-boot.js (B 站's grid is a new one), the reader's height kept, the record read once.
    assert page.evaluate("window.__restoreFlag") == [] and page.evaluate("scrollY") == 120, (page.evaluate("window.__restoreFlag"), page.evaluate("scrollY"))
    assert not page.evaluate("document.querySelector('[data-btr-own]')")
    assert not errors, errors
    ok('海外首页 /zh-Hans, 换一批: B 站\'s load-more anchor keeps its box (unseen, no cell), so its own loader keeps adding pages as the reader scrolls, with nothing above moving; Back without the page cache keeps the height only, with no restore mark')
    ctx.close()

    # A short /zh-Hans response used to be trimmed to seven cards, and then to end in a row with empty cells until the
    # reader scrolled. That row is on screen, so B 站's loader is asked for the next page at once, and only for what fills it.
    for count in (10, 11):
        ctx, page, errors, calls = open_home(browser, infinite=False, viewport=(1680, 931), url=ZH, first=FIRST[:count])
        lead_spans(page, 5)
        early = page.evaluate(PLACES)
        page.wait_for_function(f"({PLACES})().length >= {count + 10}")
        page.wait_for_timeout(2600)     # past the last of the three checks
        places, pages, high, y = page.evaluate(f"[({PLACES})(), window.pages, innerHeight, scrollY]")
        assert y == 0 and pages in (1, 2), (y, pages)
        # The cards that were there first stay where they were, in three rows, and every row on screen is full.
        assert len(early) >= count and places[:count] == early[:count] and len({r[2] for r in places[:count]}) == 3, (early, places)
        rows = {}
        for _, x, top in places[1:]: rows.setdefault(top, set()).add(x)
        columns = max(map(len, rows.values())); lead_rows = sorted(rows)[:2]
        assert all(len(xs) == columns for top, xs in rows.items() if top < high and top not in lead_rows), (columns, rows)
        assert page.evaluate(ANCHOR) == anchor
        page.mouse.move(2, 2); page.mouse.wheel(0, 920)
        page.wait_for_function(f"window.pages > {pages} && ({PLACES})().length >= {len(places) + 10}")
        assert page.evaluate(PLACES)[:count] == places[:count]
        assert calls['rcmd'] == 0 and not errors, (calls, errors)
        ctx.close()
    ok('海外首页 /zh-Hans: a first response of 10 or 11 cards is topped up until every row on screen is full, without a scroll and without moving a card; a real scroll appends the next ten')

    # ---------- the overseas homepage (/zh-Hans), 往下刷: Back puts the first screen back as on the mainland grid ----------
    ctx, page, errors, calls = open_home(browser, infinite=True, before=flags, viewport=(1440, 640), url=ZH)
    page.wait_for_function("document.querySelectorAll('#btr-flow-feed .btr-batch').length >= 1", timeout=15000)
    lead_spans(page, 5)
    assert page.evaluate(ANCHOR)['display'] == 'none'  # 往下刷 parks B 站's loader: our batches follow the grid
    page.mouse.move(2, 2)
    page.evaluate("scrollTo({top: 200, behavior: 'instant'})")
    page.wait_for_timeout(300)
    first = page.evaluate(ON_SCREEN)
    lead_before = page.evaluate(LEAD_BV)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted: false}))")
    saved, saved_feed = page.evaluate("[sessionStorage.getItem('btrFlowBatchBack'), sessionStorage.getItem('btrFlowBack')]")
    assert json.loads(saved)['mode'] == 'feed' and json.loads(saved)['path'] == '/zh-Hans' and len(json.loads(saved)['cards']) == len(first), (saved, first)
    assert json.loads(saved_feed)['path'] == '/zh-Hans', saved_feed
    ctx.close()
    other = [bv(9800 + i) for i in range(len(FIRST))]
    ctx, page, errors, calls = open_home(browser, infinite=True, before=f"({stub2})({json.dumps([saved, saved_feed, flags])})", viewport=(1440, 640), first=other, url=ZH)
    page.wait_for_function("document.querySelector('[data-btr-grid][data-btr-own]') && !document.documentElement.hasAttribute('data-btr-feed-restore')", timeout=8000)
    page.mouse.move(2, 2)
    page.wait_for_timeout(300)
    again = page.evaluate(ON_SCREEN)
    assert again == first and page.evaluate("scrollY") == 200, (again, first, page.evaluate("scrollY"))
    assert page.evaluate(LEAD_BV) == lead_before, (lead_before, page.evaluate(LEAD_BV))
    assert not set(other) & set(page.evaluate(SHOWN)), page.evaluate(SHOWN)
    flag = page.evaluate("window.__restoreFlag")
    assert flag and flag[0] is None and 'batch' in ' '.join(v or '' for v in flag), flag  # the promise was up from the start
    assert not errors, errors
    ok('海外首页 /zh-Hans, 往下刷: Back without the page cache puts the first screen back over B 站\'s new one (every card, the lead, the scroll), marked for the flight back from the start')
    ctx.close()

    # ---------- back from the back/forward cache: the card left behind is not hovered, its preview is gone (B1) ----------
    ctx, page, errors, calls = open_home(browser, infinite=False, viewport=(1440, 900))
    page.wait_for_function("document.querySelector('[data-btr-grid] > [data-btr-hero]')", timeout=8000)
    page.wait_for_timeout(300)
    # B 站's card: its inline preview starts on mouseenter and goes on mouseleave (listened on the card, as Vue does).
    page.evaluate("""() => { const card = document.querySelector('[data-btr-grid] > .feed-card:not([data-btr-hero]) .bili-video-card'); window.__card = card;
      window.__leaves = 0; window.__enters = 0;
      card.addEventListener('mouseenter', () => { window.__enters++; const v = document.createElement('video'); v.className = 'fixture-preview'; card.querySelector('.v-inline-player').append(v); });
      card.addEventListener('mouseleave', () => { window.__leaves++; card.querySelector('.fixture-preview')?.remove(); }); }""")
    box = page.evaluate("(() => { const r = __card.querySelector('.bili-video-card__image').getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; })()")
    page.mouse.move(box['x'], box['y'])
    page.wait_for_timeout(400)
    MENU = "getComputedStyle(__card.querySelector('.btr-card-more')).opacity"
    assert page.evaluate("__card.matches(':hover') && !!__card.querySelector('.fixture-preview')") and page.evaluate(MENU) == '1'
    # The reader opens it; the page goes into the cache, then comes back. The pointer has not moved since (the browser
    # still counts the card as hovered).
    left = page.evaluate("window.__leaves")
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true}))")
    assert page.evaluate("window.__leaves") == left + 1 and not page.evaluate("!!__card.querySelector('.fixture-preview')")
    page.evaluate("dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}))")
    assert page.evaluate("document.documentElement.hasAttribute('data-btr-hover-hold') && __card.matches(':hover')")
    page.wait_for_timeout(400)
    assert page.evaluate(MENU) == '1', page.evaluate(MENU)  # actions stay visible when hover previews are suppressed
    # A playing preview found on the way back is paused and unseen.
    page.evaluate("""() => { const v = document.createElement('video'); v.className = 'fixture-late'; __card.querySelector('.v-inline-player').append(v); }""")
    assert page.evaluate("getComputedStyle(__card.querySelector('.v-inline-player')).visibility") == 'hidden'
    # The browser's own bookkeeping (a move of 0) keeps the hold; the reader's hand ends it.
    page.evaluate("dispatchEvent(new PointerEvent('pointermove', {bubbles: true, movementX: 0, movementY: 0}))")
    assert page.evaluate("document.documentElement.hasAttribute('data-btr-hover-hold')")
    # When the restored page settles, Chrome sends enter events at the pointer's last place without any movement (here:
    # the card stops being hit-testable and comes back under the still pointer, each time with a move of 0). B 站's card
    # never hears them.
    enters = page.evaluate("window.__enters")
    page.evaluate("__card.style.pointerEvents = 'none'")
    page.mouse.move(box['x'], box['y'])
    page.evaluate("__card.style.pointerEvents = ''")
    page.mouse.move(box['x'], box['y'])
    page.wait_for_timeout(300)
    seen = page.evaluate("() => ({enters: window.__enters, hovered: __card.matches(':hover'), hold: document.documentElement.hasAttribute('data-btr-hover-hold'), preview: !!__card.querySelector('.fixture-preview')})")
    assert seen == {'enters': enters, 'hovered': True, 'hold': True, 'preview': False}, seen
    page.mouse.move(box['x'] + 6, box['y'] + 4)
    page.wait_for_function("!document.documentElement.hasAttribute('data-btr-hover-hold')", timeout=2000)
    page.wait_for_timeout(400)
    assert page.evaluate(MENU) == '1' and page.evaluate("getComputedStyle(__card.querySelector('.v-inline-player')).visibility") != 'hidden'
    # That real move inside the card is the reader's hover: B 站's card hears the pointer enter, once, and previews.
    assert page.evaluate("window.__enters") == enters + 1 and page.evaluate("!!__card.querySelector('.fixture-preview')"), page.evaluate("window.__enters")
    # Nothing was asked of B 站 again on the way back: the batch and the lead are the ones the reader left.
    assert calls['rcmd'] == 0, calls
    assert not errors, errors
    ok('Back from the page cache: the card the reader opened lets its preview go on the way in, and shows no hover look or preview on the way back until the pointer really moves; nothing is fetched again')
    ctx.close()
    browser.close()

(ROOT / 'tests/browser-slate-home-results.json').write_text(json.dumps({'environment': 'Headless Chromium; the extension\'s scripts and 场记 styles in a routed homepage fixture with the live card markup, mocked chrome.* and local B 站 / model answers', 'results': results}, ensure_ascii=False, indent=2))
