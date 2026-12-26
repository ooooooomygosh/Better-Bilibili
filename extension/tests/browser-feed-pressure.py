"""Installed extension, real sync/local storage, normal motion. Entirely routed Bilibili.

CHROMIUM_PATH may point to Edge. BTR_SCROLL_FRAMES=1600 does a longer soak.
BTR_PRESSURE_SHOTS=/tmp/preview saves only the synthetic pages.
BTR_PRESSURE_INSTALL=/path/to/unpacked/extension exercises the installation in
an ephemeral browser profile without changing user preferences.
Run with BTR_PRESSURE_BASE=/path/to/older/extension for the same scroll
instrumentation on a release without the new rule editor (no feature assertions).
"""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import types
from urllib.parse import urlsplit, parse_qs

from playwright.sync_api import sync_playwright, expect

T = Path(__file__).with_name('browser-slate-home.py')
home = types.ModuleType('home')
home.__file__ = str(T)
exec(compile(T.read_text().split('\nwith sync_playwright()')[0], str(T), 'exec'), home.__dict__)
BASE = os.environ.get('BTR_PRESSURE_BASE')
EXT = Path(BASE or os.environ.get('BTR_PRESSURE_INSTALL') or T.parents[1]).resolve()
FRAMES = int(os.environ.get('BTR_SCROLL_FRAMES', 240))
EXE = os.environ.get('CHROMIUM_PATH')
SHOTS = os.environ.get('BTR_PRESSURE_SHOTS')
RESULTS = []
KEY = '电影幕后花絮'


def passed(test, **metrics):
    print('PASS', test, json.dumps(metrics, ensure_ascii=False), flush=True)
    RESULTS.append(dict(test=test, passed=True, **metrics))


def shot(page, name):
    if SHOTS:
        target = Path(SHOTS)
        target.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=target / (name + '.png'))


def dictionary(n):
    # Only the local tail of each large list blocks/allows cards on this page.
    seq = lambda s: [s + str(i).zfill(5) for i in range(n - 1)]
    return dict(filterKeywords=seq(KEY) + ['屏蔽样本'], filterAllowKeywords=seq('公开课') + ['白名单样本'],
                filterUps=[f'uid:{2100000+i}:测试频道{i}' for i in range(n-1)] + ['uid:8801'],
                filterAllowUps=[f'uid:{8200000+i}' for i in range(n-1)] + ['uid:8802'],
                filterDurationMin=60, filterViewsMin=100, filterMaxAgeDays=60)


def install_routes(ctx):
    page = home.PAGE.replace('CARDS', home.native_cards(home.FIRST))
    page = page.replace('<body>', '<body><div id="app">').replace('</body>', '</div><script>document.querySelector("#app").__vue_app__={}</script></body>')
    calls = {'feed': 0, 'tags': 0, 'view': 0, 'shape': 0, 'post': 0}
    posted_at = int(time.time())

    def route(r):
        u = urlsplit(r.request.url)
        if u.scheme == 'chrome-extension':
            return r.continue_()
        if r.request.method == 'POST':
            calls['post'] += 1
            return r.abort()
        if u.hostname == 'www.bilibili.com' and u.path == '/':
            return r.fulfill(content_type='text/html; charset=utf-8', body=page)
        if u.hostname == 'www.bilibili.com' and u.path.startswith('/video/BV') and r.request.resource_type == 'document':
            return r.fulfill(content_type='text/html; charset=utf-8', body='<!doctype html><title>播放器</title>')
        if u.hostname == 'i0.hdslb.com':
            hue = sum(map(ord, u.path)) * 47 % 360
            svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="672" height="378"><rect width="672" height="378" fill="hsl({hue},28%,52%)"/></svg>'
            return r.fulfill(content_type='image/svg+xml', body=svg)
        def reply(data):
            return r.fulfill(status=200, headers=home.CORS, json={'code': 0, 'data': data})
        if u.path.endswith('/nav'):
            return reply(home.NAV['data'])
        if u.path.endswith('/feed/rcmd'):
            calls['feed'] += 1
            n = calls['feed']
            items = []
            for i in range(12):
                label = {0:'屏蔽样本', 1:'UP禁用', 2:'屏蔽样本·白名单样本', 3:'屏蔽样本·特许', 4:'低播放', 5:'过短'}.get(i, '实拍')
                b = home.bv(100*n+i)
                items.append(dict(goto='av', id=100*n+i, bvid=b, title=f'{KEY} · {label} {n} / {i}',
                                  owner=dict(name=f'拍摄者{i}', mid=8802 if i == 3 else 8800+i),
                                  duration=32 if i==5 else 240, pubdate=posted_at-600,
                                  stat=dict(view=20 if i==4 else 12345, danmaku=75),
                                  pic=f'https://i0.hdslb.com/bfs/archive/r{i}.jpg'))
            return reply({'item': [*items, items[-1]]})
        if u.path.endswith('/pagelist'):
            calls['shape'] += 1
            return reply([{'cid': 7,'dimension':{'width': 1920,'height':1080}}])
        if u.path.endswith('/detail/tag') or u.path.endswith('/view'):
            b = parse_qs(u.query)['bvid'][0]
            if u.path.endswith('/detail/tag'):
                calls['tags'] += 1
                return reply([{'tag_name': '过滤标签' if b.endswith(home.bv(6)[-1]) else '随拍'}])
            calls['view'] += 1
            return reply({'aid': 987, 'owner': {'mid': 88}, 'tname':'旅行', 'dimension':{'width': 1920,'height':1080}})
        return r.abort()

    ctx.route('**/*', route)
    return calls


def editor(tool, sw):
    words = dictionary(5000)
    tool.locator('#filterImport').click()
    tool.locator('[role=dialog] textarea').fill(json.dumps(words, ensure_ascii=False))
    tool.locator('[role=dialog] button.primary').click()
    area = tool.locator('[data-list=filterKeywords]')
    expect(area.locator('.chiplist li')).to_have_count(36, timeout=12000)
    expect(tool.locator('#filterStorage')).to_contain_text('只保存在本机')
    limits = sw.evaluate("""async () => {
      const d = await chrome.storage.sync.get(null), l = await chrome.storage.local.get(null);
      const keys=Object.keys(d).filter(k=>k.startsWith('filter'));
      return [Math.max(...await Promise.all(keys.map(k=>chrome.storage.sync.getBytesInUse(k)))),
              await chrome.storage.sync.getBytesInUse(null),
              Object.keys(l).filter(k=>k.startsWith('flowFilterExtra:')).reduce((a,k)=>a+l[k].length,0)];
    }""")
    assert limits[0] <= 8192 and limits[1] <= 102400 and limits[2] >= 18000, limits
    search = area.get_by_role('searchbox')
    search.fill('００１２３')
    expect(area.locator('.chiplist li')).to_have_text(KEY+'00123×')
    search.fill('')
    area.get_by_text('下一页', exact=True).click()
    expect(area.locator('.rule-pages span')).to_contain_text('37–72')
    shot(tool, 'rules')
    search.fill('04200')
    area.locator('.chiplist button').click()
    expect(area.locator('.chiplist li')).to_have_text('没找到匹配项')
    tool.reload()
    expect(area.locator('.chiplist li')).to_have_count(36)
    data = tool.evaluate('''async () => {
      const f = globalThis.__BTR_FILTER_CORE__;
      return f.exportData(await f.read(chrome.storage.sync, chrome.storage.local));
    }''')
    words['filterKeywords'].remove(KEY+'04200')
    for k, v in words.items():
        assert data[k] == v, k
    assert tool.locator('.chiplist button').count() <= 144
    passed('20,000 rules imported, searched, paged, edited, reloaded and exported', largestSyncKey=limits[0], sync=limits[1], localRules=limits[2])


def full_storage(sw):
    # A fresh test profile can share its sync quota with unrelated settings.
    # Reproduce it with the real browser limits and populate all six lists.
    result = sw.evaluate(r"""async () => {
      const {sync, local} = chrome.storage, f = __BTR_FILTER_CORE__;
      await sync.set({filterEnabled:true});
      const free = async () => sync.QUOTA_BYTES - await sync.getBytesInUse(null);
      const filler = {};
      let room = await free() - 900;
      for (let i = 0; room > 100; ++i) {
        const key = 'unrelated' + i, n = Math.min(room, 7500);
        filler[key] = 'x'.repeat(n - key.length - 2);
        room -= n;
      }
      await sync.set(filler);
      const before = await free();
      const seq = (n, fn) => Array.from({length:n}, (_, i) => fn(i));
      const rules = {
        filterKeywords: seq(5000, i => i < 500 ? '/专题' + i + '第\\d+集/' : '关键词🎞' + i),
        filterAllowKeywords: seq(5000, i => i < 500 ? '/讲解' + i + '第\\d+集/' : '白名单' + i),
        filterUps: seq(5000, i => 'uid:' + (10000+i)),
        filterAllowUps: seq(5000, i => 'uid:' + (20000+i)),
        filterTags: seq(5000, i => '标签' + i),
        filterZones: seq(5000, i => '分区' + i)
      };
      const t = performance.now();
      const save = await f.change(chrome.storage, {action:'set', changes:rules});
      if (!save.ok) throw Error(save.error);
      const loaded = await f.read(sync,local), saved = f.exportData(loaded);
      const copy = Object.entries(rules).every(([k,v]) => JSON.stringify(saved[k])===JSON.stringify(v));
      const after = await free(), kept = await sync.get(Object.keys(filler));
      const untouched = Object.keys(filler).every(k=>kept[k] === filler[k]);
      const s = performance.now(), engine = f.compile(loaded), c = performance.now();
      const vote = card => engine.match(card)?.type || '-';
      const verdicts = [vote({title:'专题499第１集'}), vote({title:'关键词🎞4999'}), vote({mid:14999}),
        vote({tags:['标签4999']}), vote({zones:['分区4999']}),
        vote({title:'专题499第1集 讲解499第1集'}),vote({mid:24999,title:'关键词🎞4999'}),
        vote({title:'白名单4999',zones:['分区4999']})];
      const samples = [];
      for(let j=0; j<12; j++){
        const start = performance.now();
        for(let i=0; i<36; i++) {
          if(vote({title:'城市漫步，夜空中的星光 '+j+'-'+i, mid:102, tags:['日常'],zones:['随拍']})!=='-')
            throw Error('Unexpected match');
        }
        samples.push(performance.now()-start);
      }
      const round = x => Math.round(x*100)/100;
      return {before, after, untouched, copy, verdicts, local:save.localCount, total: f.LIST_KEYS.reduce((n,k)=>n+saved[k].length,0),
        saveReadMs: round(s-t), compileMs:round(c-s), median36Ms:round(samples.sort((a,b)=>a-b)[6])};
    }""")
    assert result['before'] < 1100 and result['after'] >= 0 and result['untouched'] and result['copy'], result
    assert result['total'] == 30000 and result['local'] >= 27000, result
    assert result['verdicts'] == ['keyword','keyword','up','tag','zone','-','-','-'], result
    passed('30,000 rules including 1,000 regexes preserve unrelated settings at almost full sync quota', **result)


# Collect actual rAF gaps separately from GC, the pre-navigation setup and screenshots.
SCROLL = """async n => {
  const gaps=[], long=[], obs=new PerformanceObserver(l=>long.push(...l.getEntries().map(e=>e.duration)));
  obs.observe({type:'longtask'});
  let last=null, maxCards=0, blanks=0, prev=scrollY, atEnd=0;
  for(let i=0;i<n;i++){
    const t=await new Promise(requestAnimationFrame);
    if(last!==null)gaps.push(t-last);
    last=t;
    if(i%10===0){
      maxCards=Math.max(maxCards,document.querySelectorAll('.feed-card').length);
      if(i>0&&!document.elementsFromPoint(innerWidth*.3,innerHeight*.6).some(e=>e.matches('.btr-grid,[data-btr-grid]')))blanks++;
      if(i>0&&prev===scrollY)atEnd++;
      prev=scrollY;
    }
    scrollBy({top:30,behavior:'instant'});
  }
  obs.disconnect();gaps.sort((a,b)=>a-b);
  const pct=f=>+gaps[Math.floor(gaps.length*f)].toFixed(2);
  return {frames:n,p50:pct(.50),p95:pct(.95),p99:pct(.99),gapsOver50:gaps.filter(t=>t>50).length,
    longTasks:long.length,longMs:Math.round(long.reduce((a,b)=>a+b,0)),maxCards,blanks,atEnd};
}"""
STATE = """() => {
  const nodes=[...document.querySelectorAll('#btr-flow-feed .btr-batch .feed-card')];
  const titles=nodes.map(n=>n.querySelector('.bili-video-card__info--tit').textContent);
  const ids=nodes.map(n=>n.querySelector('a[href*="/video/BV"]').pathname);
  return {mounted:nodes.length,unique:new Set(ids).size,sections:document.querySelectorAll('.btr-batch').length,
    parked:document.querySelectorAll('.btr-parked').length, titles,
    wrong:titles.filter(t=>/UP禁用|低播放|过短|屏蔽样本 /.test(t))};
}"""


def back_to_rows(pg, calls):
    # A filtered response may add just one row. Back should keep every
    # visible row and the already loaded recommendations below them.
    link = pg.locator('#btr-flow-feed .btr-batch .bili-video-card__image--link').first
    link.evaluate("a => a.scrollIntoView({block:'center', behavior:'instant'})")
    pg.wait_for_function("document.querySelector('.btr-sentinel').getBoundingClientRect().top > 2.5*innerHeight + 2", timeout=9000)
    pg.wait_for_timeout(600)
    rows = """() => [...document.querySelectorAll('#btr-flow-feed .btr-batch')].flatMap(section=>{
      const rect=section.getBoundingClientRect();
      if(rect.bottom<=0||rect.top>innerHeight*2.35)return [];
      return [...section.querySelectorAll('.bili-video-card__image--link')].map(a=>a.pathname);
    })"""
    before = pg.evaluate(rows)
    assert len(before) >= 20, before
    # Distinguish the stored first screen from the fixture's fresh (identical)
    # native cards. With a minimum view count the old restore discarded them.
    native = pg.evaluate('''() => [...document.querySelectorAll('[data-btr-grid] > .feed-card')]
        .filter(n=>n.getClientRects().length)
        .map(n=>n.querySelector('a[href*="/video/BV"]').pathname.split('/')[2])''')
    assert len(native) >= 5
    start = calls['feed']
    first = link.evaluate("a => [a.pathname, a.getBoundingClientRect().top]")
    link.click(timeout=5000)
    pg.wait_for_url('**/video/BV**', timeout=6500)
    pg.go_back(wait_until='domcontentloaded')
    pg.wait_for_selector('#btr-flow-feed:not([data-btr-stage]) .btr-batch .feed-card', timeout=9000)
    pg.wait_for_timeout(900)
    restored = pg.evaluate(rows)
    assert restored == before, (len(before), len(restored), calls['feed']-start)
    assert calls['feed'] == start, (start, calls)
    first_screen = pg.evaluate('''() => [...document.querySelectorAll('[data-btr-grid] > [data-btr-own-card]')]
        .filter(n=>n.getClientRects().length)
        .map(n=>n.querySelector('a[href*="/video/BV"]').pathname.split('/')[2])''')
    assert first_screen == native, (native, first_screen)
    last = link.evaluate("a => [a.pathname, a.getBoundingClientRect().top]")
    assert first[0] == last[0] and abs(first[1]-last[1]) <= 2, (first, last)
    passed('Back restores short rows, scroll position and lookahead without refetching', cards=len(before), first_screen=len(native))
    pg.evaluate('scrollTo({top:0, behavior:"instant"})')
    pg.wait_for_timeout(350)


def run(ctx):
    sw = (ctx.service_workers or [ctx.wait_for_event('serviceworker')])[0]
    base = sw.url.split('/src/')[0]
    errors = []
    calls = install_routes(ctx)
    settings = dict(homeModeChosen=True, homeInfinite=True, homeInfiniteThreads=2, homeInfiniteSize=24,
                    homeDensity='normal', homePreview='off', slateEnabled=True, slateMotion=True, slateSeen=False)
    if BASE:
        settings.update(dictionary(100))
    sw.evaluate('s=>chrome.storage.sync.set(s)', settings)
    if not BASE:
        tool = ctx.new_page()
        tool.on('pageerror', lambda e: errors.append(str(e)))
        tool.goto(base + '/ui/options.html#filter')
        editor(tool, sw)
        tool.close()
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(home.HOME)
    pg.wait_for_selector('#btr-flow-feed .btr-batch .feed-card', timeout=12000)
    pg.wait_for_timeout(800)
    state = pg.evaluate(STATE)
    assert not state['wrong'] and state['unique']==state['mounted'], state
    assert all(any(marker in t for t in state['titles']) for marker in ('白名单样本','特许')), state
    passed('combined title, UP, view, duration, allow-list and duplicate rules', cards=state['mounted'])
    shot(pg,'home')
    if not BASE:
        assert calls['shape'] == 0, calls
        back_to_rows(pg, calls)
    # The clicked video's chapter lookup also uses /pagelist. Keep that
    # navigation separate from the shape lookups triggered by filter edits.
    after_visit = calls.copy()
    cdp = ctx.new_cdp_session(pg)

    def heap():
        cdp.send('HeapProfiler.collectGarbage')
        return round(cdp.send('Runtime.getHeapUsage')['usedSize'] / 2**20, 2)
    h = [heap()]
    count = max(1, int(os.environ.get('BTR_SCROLL_PASSES', 1)))
    for i in range(count):
        start = calls['feed']
        result = pg.evaluate(SCROLL, FRAMES)
        pg.wait_for_timeout(550)
        h.append(heap())
        # A smooth but permanently stuck viewport must not pass a soak.
        if not BASE and FRAMES >= 240:
            assert calls['feed'] > start and result['atEnd'] < FRAMES / 20, (start, calls, result)
            assert result['blanks'] < max(2, FRAMES / 100), result
        if count > 1:
            passed('scroll interval', index=i+1, **result, calls=calls['feed'], heapMiB=h[-1])
    state = pg.evaluate(STATE)
    assert not state['wrong'] and state['mounted'] == state['unique'] and state['mounted'] > 0, state
    assert calls['feed'] >= 4 and state['parked'] and state['sections']<=42 and result['maxCards']<=220, (calls, state, result)
    passed('normal motion scroll, rendering, recycling and post-GC JS heap samples', **result,
           heapMiB=h, sections=state['sections'], parked=state['parked'], calls=calls['feed'])
    if not BASE:
        # Cross the observer threshold by a fraction of a pixel on a 931px
        # viewport. The observer is inclusive even if 2.5 * height is not.
        pg.evaluate('scrollTo(0, Math.max(0,document.documentElement.scrollHeight - innerHeight*5))')
        pg.wait_for_timeout(1050)
        prev = calls['feed']
        edge = pg.evaluate('''() => {
          const s = document.querySelector('.btr-sentinel'), top = () => s.getBoundingClientRect().top;
          const goal = innerHeight + Math.ceil(innerHeight * 1.5) - .125;
          scrollBy(0, Math.round(top() - goal));
          s.style.position = 'relative';
          s.style.top = (goal - top()) + 'px';
          return top();
        }''')
        assert abs(edge - 2327.875) < .06, edge
        for _ in range(80):
            if calls['feed'] > prev:
                break
            pg.wait_for_timeout(50)
        assert calls['feed'] > prev, (edge, calls)
        pg.evaluate("document.querySelector('.btr-sentinel').removeAttribute('style');document.querySelector('.btr-sentinel').style.height='1px'")
        passed('odd viewport height: one fractional observer entry requests the next row', edge=edge)
        pg.keyboard.press('Alt+t')
        expect(pg.locator('#btr-quick .chips li')).to_have_count(24)
        assert pg.locator('#btr-quick .chips li').count() == 24
        pg.keyboard.press('Escape')
        widths = {}
        pg.evaluate('scrollTo(0, 0)')
        pg.wait_for_function('scrollY === 0')
        control = pg.locator('#btr-flow-toolbar select[aria-label="封面大小"]')
        expect(control).to_be_visible()
        for density in ['large','compact','normal']:
            if density == 'normal':
                sw.evaluate('homeDensity=>chrome.storage.sync.set({homeDensity})', density)
            else:
                control.select_option(density)
            expect(control).to_have_value(density)
            pg.wait_for_timeout(420)
            assert sw.evaluate('async ()=>(await chrome.storage.sync.get("homeDensity")).homeDensity') == density
            assert pg.evaluate('document.body.scrollWidth<=innerWidth')
            widths[density] = pg.evaluate("Math.round(document.querySelector('#btr-flow-feed .btr-batch:not(.btr-parked) .feed-card').getBoundingClientRect().width)")
            s = pg.evaluate(STATE)
            assert s['unique']==s['mounted'] and not s['wrong'], s
        assert widths['large'] > widths['normal'] > widths['compact'] > 0, widths
        shot(pg, 'control')
        passed('quick panel has bounded DOM and density changes preserve the rules', widths=widths)
        sw.evaluate("chrome.storage.sync.set({filterTags:['过滤标签'], filterZones:['知识'], filterHideVertical:true})")
        pg.evaluate('scrollTo(0, document.body.scrollHeight)')
        pg.wait_for_function("""() => {
          const t=[...document.querySelectorAll('#btr-flow-feed .btr-batch .feed-card .bili-video-card__info--tit')];
          return t.length>0 && !t.some(n=>n.textContent.endsWith('/ 6'));
        }""", timeout=15000)
        assert calls['view'] > after_visit['view'] and calls['tags'] > after_visit['tags'], (after_visit, calls)
        assert calls['shape'] == after_visit['shape'], (after_visit, calls)
        passed('rule changes fetch missing tag and shape facts and update the live feed', **calls)
        # A valid response in which every card is blocked must stop after a
        # bounded number of requests. Changing the rules should resume, unaided.
        pg.close()
        rules = {'filterKeywords':[KEY], 'filterAllowKeywords':[], 'filterAllowUps':[], 'filterTags':[],
                 'filterZones':[], 'filterHideVertical':False}
        applied = sw.evaluate("changes=>__BTR_FILTER_CORE__.change(chrome.storage,{action:'set',changes})", rules)
        assert applied['ok'], applied.get('error')
        start = calls['feed']
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(home.HOME)
        pg.wait_for_selector('#btr-flow-feed [data-kind="stalled"]', timeout=18000)
        stalled = calls['feed']
        pg.wait_for_timeout(1500)
        assert calls['feed'] == stalled and 3 <= stalled-start <= 12, (start, calls)
        assert pg.evaluate(STATE)['mounted'] == 0
        sw.evaluate("chrome.storage.sync.set({filterEnabled:false})")
        pg.wait_for_selector('#btr-flow-feed .btr-batch .feed-card', timeout=8000)
        resumed = pg.evaluate(STATE)
        assert calls['feed'] > stalled and resumed['mounted'] == resumed['unique'] > 0, resumed
        passed('complete filtering stalls politely and removing the rule resumes without a click', attempts=stalled-start, recovered=resumed['mounted'])
    assert not errors and not calls['post'], (errors[:3], calls)
    pg.close()
    if not BASE:
        full_storage(sw)


with sync_playwright() as playwright, TemporaryDirectory() as profile:
    browser = playwright.chromium.launch_persistent_context(profile, executable_path=EXE, channel=None if EXE else 'chromium',
        headless=False, locale='zh-CN', reduced_motion='no-preference', viewport={'width':1680,'height':931},
        args=['--headless=new','--mute-audio', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
              f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'])
    try:
        print('Browser', browser.browser.version, flush=True)
        run(browser)
    finally:
        browser.close()
if not BASE and os.environ.get('BROWSER_RESULTS_DIR'):
    Path(__file__).with_name('browser-feed-pressure-results.json').write_text(json.dumps({'results':RESULTS},ensure_ascii=False,indent=1)+'\n')
