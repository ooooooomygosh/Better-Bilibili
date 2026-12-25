"""Pages for browser-reader.py: the structure of the real sites (looked at on 2026-12-25), with words written for this
test. `PAGES[host, path]` is a document or a function of the request number."""
import html, json, struct, zlib
from urllib.parse import parse_qs

def png(w, h, a, b):
    mix = lambda t: bytes(round(p + (q - p) * t) for p, q in zip(a, b))
    raw = b''.join(b'\0' + b''.join(mix((x / w * .35 + y / h * .65)) for x in range(w)) for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
SEA, LAMP = png(960, 540, (236, 214, 186), (58, 88, 112)), png(640, 480, (250, 228, 180), (120, 92, 70))
def formula(tex):
    t = 'F = 2GMmr / d³' if 'frac' in tex else tex; w = 6 + 11 * len(t)
    return (f"<svg xmlns='http://www.w3.org/2000/svg' width='{w}' height='24' viewBox='0 0 {w} 24'><text x='2' y='18' font-family='Times New Roman,serif' "
            f"font-style='italic' font-size='20'>{t}</text></svg>").encode()
DOC = lambda title, head, body: f'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>{title}</title>{head}</head><body>{body}</body></html>'

# ---------------------------------------------------------------- 起点
BOOK, WRITER, BID = '灯塔以西', '沈北陆', '1040000001'
ONE = '''退潮以后，灯塔脚下露出一条石头路，路面上全是青黑色的海藻，踩上去像踩着一头睡熟的牲口。
林渡提着马灯走在前面，每走十步就停下来听一听。
“你听什么？”身后的孩子问。
“听水。”他说，“水回来的时候，先响的不是浪，是石头缝里的气泡。”
孩子学着他的样子蹲下去，把耳朵贴在石头上。风从西边来，带着一点铁锈的味道。过了很久，孩子抬起头，脸颊上印着一片湿漉漉的盐。
“它说还早。”
林渡笑了。他守塔二十三年，第一次听见有人替石头说话。
他们走到路的尽头。那里立着半截界碑，碑上的字被海水磨得只剩下最后一笔，像一个没有说完的句子……
“从前这里有一座桥。”林渡把马灯挂在界碑上，“桥那头是另一座塔。两座塔的灯一明一灭，船就知道该往哪里走。”
“后来呢？”
“后来那边的灯不亮了。”
孩子望着西边。天色一寸一寸暗下去，海面先是灰的，然后是蓝的，最后什么颜色也没有。就在他以为什么都不会发生的时候，很远很远的地方，有一点光，轻轻地跳了一下。
马灯的火苗晃了晃。
林渡没有说话。他只是慢慢地，把那本翻烂了的值守日志从怀里掏出来，借着灯光，翻到了二十三年前的最后一页。'''.split('\n')
TWO = '''日志的最后一页只有一行字：三长，两短，停，再来一遍。
林渡认得自己的笔迹。那一年他十九岁，刚学会把灯语写成文字，写得很用力，笔尖把纸戳破了两处。
“是信号吗？”孩子问。
“是问候。”林渡合上本子，“守塔的人收工前都要互相问一句：你那边，风大不大。”
西边的光又跳了一下。三长，两短，停。
林渡提起马灯，用帽子遮住火苗，再拿开。他的手很稳，心跳得却像第一次上塔那天。
三长，两短。
海面上安静了很久。久到孩子打了个喷嚏，久到第一道回潮漫过了他们的脚背。然后，那点光重新亮起来，这一次没有灭。'''.split('\n')
def chapter(cid, name, paras, prev, nxt, locked=False, scrambled=False, say=''):
    ps = ''.join(f'<p><span class="content-text" data-index="{i}">　　{t}</span><span class="review" data-index="{i}"><span class="review-icon"></span><span class="review-count">{(i * 37) % 90 + 3}</span></span></p>' for i, t in enumerate(paras))
    if scrambled:   # letters in the page's text are not the ones on screen: order and pseudo elements put them right
        ps = '<style>.zz p{display:flex;flex-wrap:wrap;margin:1em 0}.zz .k::before{content:attr(data-c)}</style>' + ''.join('<p>' + ''.join(f'<y style="order:{len(t) - j}" class="k" data-c="{c}"></y>' for j, c in enumerate(reversed(t))) + '</p>' for t in paras)
    url = lambda c: f'https://www.qidian.com/chapter/{BID}/{c}/'
    data = {'pageContext': {'pageProps': {'pageData': {'bookInfo': {'bookName': BOOK, 'authorName': WRITER, 'bookId': int(BID)}, 'chapterInfo': {
        'chapterId': int(cid), 'chapterName': name, 'updateTime': '2026.12.20 10:24', 'actualWords': sum(map(len, paras)), 'vipStatus': int(locked or scrambled), 'isBuy': int(scrambled), 'fEnS': int(scrambled), 'cES': 0, 'eFW': 0, 'authorSay': say,
        'extra': {'prevName': prev and prev[1], 'nextName': nxt and nxt[1]}}}}}}
    nav = f'<a class="nav-btn" href="{url(prev[0])}">上一章</a>' if prev else ''
    nav += f'<a class="nav-btn" href="https://www.qidian.com/book/{BID}/catalog/">目录</a>' + (f'<a class="nav-btn" href="{url(nxt[0])}">下一章</a>' if nxt else '')
    return DOC(f'{name} _《{BOOK}》小说在线阅读 - 起点中文网', '<meta name="referrer" content="origin"><style>body{margin:0;background:#ebe6da;font:18px/1.8 sans-serif}#side{position:fixed;right:0;top:0}.review-count{border:1px solid;font-size:12px}.bar{height:70px}</style>',
        f'<div id="app"><div id="reader"><div class="bar">起点中文网 登录</div><div class="chapter-wrapper"><div class="relative"><div class="print"><h1 class="title">{name}<span class="review"><span class="review-count">113</span></span></h1><div>2026.12.20 10:24</div>'
        f'<main id="c-{cid}" class="content{" lock-mask" if locked else ""}{" zz" if scrambled else ""}">{ps}</main></div></div>{"<div>订阅本章</div>" if locked else ""}<div class="nav-btn-group">{nav}</div></div></div><div id="side">目录 书详情 投票</div></div>'
        f'<script id="vite-plugin-ssr_pageContext" type="application/json">{json.dumps(data, ensure_ascii=False)}</script>')
C = ['800000001', '800000002', '800000003', '800000004']
N = ['第一章 退潮', '第二章 旧信号', '第三章 对岸', '第四章 桥']
QD = lambda i: ('www.qidian.com', f'/chapter/{BID}/{C[i]}/')

# ---------------------------------------------------------------- 知乎
def answer(aid, name, votes, day, body, collapsed=False, paid=False):
    zop = html.escape(json.dumps({'authorName': name, 'itemId': aid, 'title': '题', 'type': 'answer'}, ensure_ascii=False))
    return (f'<div class="List-item"><div class="ContentItem AnswerItem" data-zop="{zop}" name="{aid}"><div class="AuthorInfo"><meta itemprop="name" content="{name}"><span class="UserLink AuthorInfo-name"><a class="UserLink-link" href="//www.zhihu.com/people/x">{name}</a></span></div>'
            f'<div class="RichContent{" is-collapsed" if collapsed else ""}"><div class="RichContent-inner"{" style=max-height:200px;overflow:hidden" if collapsed else ""}><span class="RichText ztext CopyrightRichText-richText">{body}</span></div>{"<div class=KfeCollection-PurchaseBtn>开通会员</div>" if paid else ""}'
            f'<div class="ContentItem-time"><a href="//www.zhihu.com/question/500000001/answer/{aid}"><span>编辑于 {day} 21:29</span></a></div><div class="ContentItem-actions"><button aria-label="赞同 {votes} " class="Button VoteButton VoteButton--up">赞同 {votes}</button><button>收藏</button></div></div></div></div>')
TEX = r'F=\frac{2GMmr}{d^3}'
A1 = (f'<p data-pid="a" data-first-child>先说结论：地球两边都会鼓起来，一天转一圈，就会遇上两次。</p><p>很多人以为月亮只把朝向它的那一面拉高。如果真是这样，一天只会涨一次潮。<b>关键在于引力的差。</b>离月亮近的海水被拉得多一点，地心少一点，背面的海水最少，于是背面的海水像是被「落下」了。</p>'
      '<h2>差多少</h2><p>设月球质量为 <span class="ztext-math" data-eeimg="1" data-tex="M">M</span>，地月距离为 <span class="ztext-math" data-eeimg="1" data-tex="d">d</span>，那么潮汐力近似是：</p>'
      f'<p><span class="ztext-math" data-eeimg="2" data-tex="{TEX}">x</span></p><p>它跟距离的<b>三次方</b>成反比，所以太阳虽然重得多，作用只有月亮的四成多。</p>'
      '<figure data-size="normal"><noscript><img src="https://pic1.zhimg.com/sea_1440w.jpg"/></noscript><img src="data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E" data-actualsrc="https://pic1.zhimg.com/sea_1440w.jpg" data-original="https://pic1.zhimg.com/sea_r.jpg" data-rawwidth="960" data-rawheight="540" class="origin_image zh-lightbox-thumb lazy"><figcaption>退潮后的滩涂，石头路只露出来四个小时</figcaption></figure>'
      '<h2>两次潮之间隔多久</h2><p>不是 12 小时整，而是 12 小时 25 分左右。月亮自己也在往前走，地球要多转一点才追得上它。</p>'
      '<table><tbody><tr><th>类型</th><th>一天几次</th><th>哪里能见到</th></tr><tr><td>半日潮</td><td>两次</td><td>青岛、厦门</td></tr><tr><td>全日潮</td><td>一次</td><td>北海、涠洲岛</td></tr></tbody></table>'
      '<p>更详细的推导可以看<a href="https://link.zhihu.com/?target=https%3A//example.com/tide" class=" external" target="_blank">这篇讲义<i class="icon-external"></i></a>。</p>')
A2 = ('<p>补充一个可以自己动手算的办法。</p><div class="highlight"><pre><code class="language-python"><span class="kn">from</span> math <span class="kn">import</span> cos, pi\n\ndef tide(hours, high=2.4, period=12.42):\n    return high * cos(2 * pi * hours / period)\n\nprint(round(tide(6.2), 2))</code></pre></div>'
      '<p>算出来的是<b>「理想潮位」</b>，跟真实的潮汐表会差几十分钟。</p><ul><li>海湾越窄，潮差越大<ul><li>钱塘江就是例子</li></ul></li><li>岸线会让潮水「迟到」</li></ul><blockquote>海边的人不看月亮，看石头。</blockquote>')
A3 = '<p>在海边长大，说点书上没有的。</p><p>退潮以后走上礁石，要一直听水声。水回来得比你想的快，先响的是石头缝里的气泡。</p>'
QUESTION = DOC('为什么一天会涨两次潮？ - 知乎', '<style>body{margin:0;background:#f6f6f6;font:15px/1.67 sans-serif}.Question-main{width:694px;margin:auto;background:#fff}.gap{height:900px}</style>',
    '<div id="root"><div class="QuestionHeader"><h1 class="QuestionHeader-title">为什么一天会涨两次潮？</h1><div class="QuestionRichText"><span class="RichText ztext">月亮一天才绕过头顶一次，潮水却来两回，这多出来的一次是怎么回事？</span></div></div>'
    f'<div class="Question-main"><div class="List"><h4 class="List-headerText"><span>5<!-- --> 个回答</span></h4><div role="list" id="list">{answer(11, "沙洲", "1.2 万", "2026-11-02", A1)}{answer(12, "老周算潮", 856, "2026-11-04", A2, collapsed=True)}</div></div><div class="gap"></div></div></div>'
    f'<script>const more = {json.dumps([answer(13, "渔村小雨", 233, "2026-11-08", A3), answer(14, "匿名用户", 0, "2026-11-09", "<p>看完了，谢谢。</p>"), answer(15, "盐选作者", 41, "2026-11-10", "<p>这个故事要从一座灯塔说起。</p>", paid=True)], ensure_ascii=False).replace("</", "<\\/")};\n'
    'window.asked = 0; addEventListener("scroll", () => { if (innerHeight + scrollY > document.documentElement.scrollHeight - 200 && more.length && !window.busy) { busy = true; asked++; setTimeout(() => { list.insertAdjacentHTML("beforeend", more.shift()); busy = false; }, 150); } });</script>')
COLUMN = DOC('给海图上色 - 知乎', '', '<div id="root"><article class="Post-Main"><header class="Post-Header"><h1 class="Post-Title">给海图上色</h1><div class="Post-Author"><div class="AuthorInfo"><span class="UserLink AuthorInfo-name"><a class="UserLink-link">沙洲</a></span></div></div></header>'
    f'<div class="Post-RichTextContainer"><div class="RichText ztext Post-RichText">{A2}{A3}</div></div><div class="ContentItem-time">发布于 2026-12-01 09:12・浙江</div></article></div>')

# ---------------------------------------------------------------- any other page
ARTICLE_TEXT = [f'灯泡的包装上写着两个数：多少瓦，多少流明。前一个说它吃多少电，后一个说它亮不亮。厨房要看的是第三个数，显色指数，它决定番茄看起来像不像番茄。这一段是第 {i} 段说明，写得长一些，好让正文像一篇真正的文章。' for i in range(1, 9)]
ARTICLE = DOC('给厨房换一盏灯 | 木屋笔记', '<meta property="og:type" content="article"><meta property="og:site_name" content="木屋笔记"><meta name="author" content="阿禾"><meta property="article:published_time" content="2026-10-03T08:00:00+08:00"><style>body{max-width:1100px;margin:auto;font:16px/1.7 sans-serif}nav,aside{color:#888}</style>',
    '<header><nav><a href="/">首页</a> <a href="/tags">标签</a> <a href="/about">关于</a></nav></header><main><article><h1>给厨房换一盏灯</h1><p class="byline">阿禾 · 2026-10-03</p>'
    f'<p>{ARTICLE_TEXT[0]}</p><h2>先量一量</h2><p>{ARTICLE_TEXT[1]}</p><figure><img src="/lamp.png" width="640" height="480" alt="台面上的灯"><figcaption>装好以后的台面</figcaption></figure><p>{ARTICLE_TEXT[2]}</p><figure><img src="/gone$&amp;1.png" width="640" height="480" alt="没修好的一角"></figure><h2>算一算</h2>'
    f'<p>照度等于光通量除以面积，写成 <math><semantics><mrow><mi>E</mi><mo>=</mo><mfrac><mi>Φ</mi><mi>A</mi></mfrac></mrow><annotation encoding="application/x-tex">E=\\frac{{\\Phi}}{{A}}</annotation></semantics></math>，单位是勒克斯。{ARTICLE_TEXT[3]}</p><pre><code class="language-js">const lux = lumen / area;\nconsole.log(lux);</code></pre>'
    f'<h2>换上去</h2><ol><li>先断电</li><li>再拆旧灯</li><li>接线，<strong>地线不能省</strong></li></ol><p>{ARTICLE_TEXT[4]}</p><p>{ARTICLE_TEXT[5]}</p><blockquote><p>灯不是越亮越好，是该亮的地方亮。</p></blockquote><p>{ARTICLE_TEXT[6]}</p></article></main><aside>热门文章 订阅邮件 分享到</aside><footer>© 木屋笔记</footer>')
# How many small novel sites write: one <br> after another, the indent as spaces, no paragraphs.
LINES = '<br><br>'.join('&nbsp;&nbsp;&nbsp;&nbsp;' + t for t in ONE + TWO)
NOVEL = DOC('第一章 退潮_灯塔以西_小书屋', '', f'<div class="top"><a href="/">小书屋</a> <a href="/fav">收藏</a></div><div class="bookname"><h1>第一章 退潮</h1><div class="bottem1"><a href="/book/0.html">上一章</a> <a href="/book/">章节目录</a> <a href="/book/2.html">下一章</a></div></div><div id="content">{LINES}</div>')
FRONT = DOC('小书屋', '', '<h1>小书屋</h1>' + ''.join(f'<p><a href="/book/{i}.html">第 {i} 本书</a></p>' for i in range(1, 12)))
# A font of the site's own: the letters of the text are private code points.
PRIVATE = DOC('第二章 旧信号_灯塔以西', '', '<h1>第二章 旧信号</h1><div class="muye-reader-content">' + ''.join('<p>' + ''.join(chr(0xE3E8 + ord(c) % 300) if i % 3 == 0 else c for i, c in enumerate(t)) + '</p>' for t in TWO) + '</div><a href="/book/3.html">下一章</a>')

# ---------------------------------------------------------------- B 站专栏, X
OPUS = DOC('海边的四种石头 - 哔哩哔哩', '', '<div id="app"><div class="opus-detail"><div class="opus-module-title"><span class="opus-module-title__text">海边的四种石头</span></div><div class="opus-module-author"><div class="opus-module-author__name">石头记</div><div class="opus-module-author__pub"><div class="opus-module-author__pub__text">编辑于 2026年12月08日 20:31</div></div></div>'
    '<div class="opus-module-content"><p><span>第一种是花岗岩，太阳底下会闪。</span></p><div class="opus-para-pic center"><div class="opus-pic-view"><div class="bili-dyn-pic__img"><img src="https://i0.hdslb.com/bfs/new_dyn/sea.png@1192w.webp" width="960" height="540"></div></div><p class="opus-para-pic__caption">花岗岩</p></div><p><span>第二种是玄武岩，</span><strong>黑，而且全是孔。</strong></p><p><span>第三种和第四种，要等退潮才看得见。</span></p></div></div></div>')
def post(pid, user, name, text, pic=False, day='2026-12-24T03:00:00.000Z'):
    return (f'<div data-testid="cellInnerDiv"><article data-testid="tweet"><div data-testid="User-Name"><a href="/{user}">{name}</a><a href="/{user}/status/{pid}"><time datetime="{day}">12月24日</time></a></div><div data-testid="tweetText" lang="zh"><span>{text}</span></div>'
            + (f'<div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/Sea{pid}?format=jpg&amp;name=small"></div>' if pic else '') + '</article></div>')
THREAD = DOC('沙洲 on X', '', '<div id="react-root">' + post(9000, 'someone', '某人', '你怎么看潮汐？') + post(9001, 'shazhou', '沙洲', '讲讲潮汐，一共四条。</span><img alt="🌊" src="https://abs-0.twimg.com/emoji/v2/svg/1f30a.svg"><span>') + post(9002, 'shazhou', '沙洲', '第一，月亮拉的是差。', True) + post(9003, 'shazhou', '沙洲', '第二，太阳也拉，只是没那么用力。') + '<div id="end"></div></div>'
    f'<script>setTimeout(() => end.insertAdjacentHTML("beforebegin", {json.dumps(post(9004, "shazhou", "沙洲", "第三，海岸线会让潮水迟到。") + post(9100, "reader", "读者", "学到了") + post(9101, "shazhou", "沙洲", "不客气"), ensure_ascii=False).replace("</", "<" + chr(92) + "/")}), 900);</script>')

PAGES = {
    QD(0): chapter(C[0], N[0], ONE, None, (C[1], N[1]), say='潮汐表是真的，灯塔是假的。'), QD(1): chapter(C[1], N[1], TWO, (C[0], N[0]), (C[2], N[2])),
    QD(2): chapter(C[2], N[2], ONE[:3], (C[1], N[1]), (C[3], N[3]), locked=True), QD(3): chapter(C[3], N[3], TWO, (C[2], N[2]), None, scrambled=True),
    ('www.zhihu.com', '/question/500000001'): QUESTION, ('zhuanlan.zhihu.com', '/p/600000001'): COLUMN,
    ('blog.example.com', '/kitchen-light'): ARTICLE, ('novel.example.org', '/book/1.html'): NOVEL, ('novel.example.org', '/book/2.html'): NOVEL.replace('第一章 退潮', '第二章 旧信号').replace('/book/0.html', '/book/1.html').replace('/book/2.html', '/book/3.html'),
    ('novel.example.org', '/'): FRONT, ('novel.example.org', '/private.html'): PRIVATE,
    ('www.bilibili.com', '/opus/1000000000000000001'): OPUS, ('x.com', '/shazhou/status/9001'): THREAD,
}
def image(host, path, query=''):
    if host == 'www.zhihu.com' and path == '/equation': return 'image/svg+xml', formula(parse_qs(query).get('tex', [''])[0])
    if host == 'broken.example.com': return None
    if 'gone' in path: return None
    return ('image/png', LAMP if 'lamp' in path else SEA) if path.split('@')[0].endswith(('.png', '.jpg', '.webp')) or host == 'pbs.twimg.com' else None
