"""Exercise the homepage AI flow with local Bilibili and model responses."""
import json
import os
from pathlib import Path
import time
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
HOME = "https://www.bilibili.com/"
HTML = (ROOT / "tests/home-fixture.html").read_text()
CORS = {"access-control-allow-origin": HOME.rstrip("/"), "access-control-allow-credentials": "true"}
NAV = {"code": 0, "data": {"wbi_img": {
    "img_url": "https://i0.hdslb.com/7cd084941338484aae1ad9425b84077c.png",
    "sub_url": "https://i0.hdslb.com/4932caff0ff746eab6f01bf08b70ac45.png",
}}}
CARD = "#btr-flow-feed .btr-batch .btr-grid > .feed-card"
BAR = "#btr-ai-feed"
NATIVE = "[data-btr-grid] .feed-card"


def save_preview(page, name):
    directory = os.environ.get('BTR_AI_FEED_PREVIEW')
    if directory:
        destination = Path(directory)
        destination.mkdir(parents=True, exist_ok=True)
        page.locator(BAR).screenshot(path=destination / name)


def reply(route, body, status=200):
    route.fulfill(status=status, headers=CORS, content_type="application/json", body=json.dumps(body))


def open_home(browser, *, infinite=False, viewport=None, html=HTML, recent=()):
    ctx = browser.new_context(viewport=viewport or {"width": 1440, "height": 900}, reduced_motion="reduce")
    ctx.route("**/*", lambda route: route.abort())
    ctx.route(HOME, lambda route: route.fulfill(content_type="text/html", body=html))
    ctx.route("https://api.bilibili.com/x/web-interface/nav*", lambda route: reply(route, NAV))
    calls = {"search": [], "params": [], "native": 0, "fresh": False}

    def search(route):
        params = {key: values[0] for key, values in parse_qs(urlsplit(route.request.url).query).items()}
        word = params["keyword"]
        calls["search"].append(word)
        calls['params'].append(params)
        if word == "限流":
            reply(route, {}, status=429)
            return
        if word == '没有结果':
            reply(route, {'code': 0, 'data': {'result': [], 'numPages': 0, 'numResults': 0}})
            return
        items = [{"bvid": f"BV1{n:09}", "title": f"{word} {n}", "author": "测试 UP", "duration": "12:30",
                  "pubdate": int(time.time()) - 86400, "play": n * 100} for n in range(1, 19)]
        if word == '旧城寻访':
            for item, excluded in zip(items, ('热搜', '带货', '预告', '商单', 'COMMERCIAL')):
                item['title'] += f' · {excluded}'
        reply(route, {"code": 0, "data": {"result": items, "numPages": 1}})

    ctx.route("https://api.bilibili.com/x/web-interface/wbi/search/type*", search)

    def native(route):
        calls["native"] += 1
        start = calls["native"] * 100 if calls["fresh"] else 0
        items = [{"goto": "av", "bvid": f"BV1{n:09}", "title": f"推荐 {n}", "duration": 450,
                  "owner": {"mid": 1, "name": "测试"}, "stat": {"view": 1000}} for n in range(start + 1, start + 13)]
        reply(route, {"code": 0, "data": {"item": items}})

    ctx.route("https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd*", native)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.clock.install()
    page.goto(HOME)
    for name in ["tests/browser-shim.js", "src/ui-kit.js", "src/home-core.js", "src/filter-core.js",
                 "src/feed-core.js", "src/adaptive-core.js", "src/ai-core.js"]:
        page.add_script_tag(path=ROOT / name)
    page.evaluate("""async ({infinite, recent}) => {
      await chromeMock.storage.sync.set({homeModeChosen: true, aiEnabled: true, aiFeed: true, homeInfinite: infinite, homeInfiniteSize: 12, homePreview: 'off'});
      if (recent.length) await chromeMock.storage.local.set({aiFeedRecent: recent});
      window.abortedRequests = 0; window.planQueries = [];
      window.aiRespond = async m => {
        if (m.type === 'ai-status') return {ok: true, enabled: true, configured: true, granted: true};
        if (m.type === 'ai-feed-rank' && m.query === '排序失败') return {ok: false, code: 'parse'};
        if (m.type === 'ai-feed-plan') {
          const theme = m.query.split('，')[0];
          if (!m.used?.length) planQueries.push(m.query);
          if (theme === '慢主题') await new Promise(r => { window.releasePlan = r; });
          return {ok: true, plan: {label: theme, intent: '根据视频标题找对主题的内容',
            keywords: [theme], avoid: [], order: 'click', days: 0, duration: 0}};
        }
        if (m.type === 'ai-feed-rank') return {ok: true, picks: m.cards.map((_, i) => [i, {score: 9, why: '符合主题'}])};
        throw new Error(m.type);
      };
      chromeMock.runtime.sendMessage = m => aiRespond(m);
      chromeMock.runtime.connect = () => {
        let done, disconnected, closed = false, responded = false;
        return {
          onMessage: {addListener(fn) { done = fn; }},
          onDisconnect: {addListener(fn) { disconnected = fn; }},
          async postMessage(m) {
            const result = await aiRespond(m.request);
            responded = true;
            if (!closed) done({id: m.id, type: 'done', result});
          },
          disconnect() { if (!closed && !responded) abortedRequests++; closed = true; disconnected?.(); },
        };
      };
    }""", {'infinite': infinite, 'recent': list(recent)})
    for name in ["home-infinite", "home-enhancer", "ai-client", "ai-feed"]:
        page.evaluate("code => new Function('chrome', code)(chromeMock)", (ROOT / f"src/{name}.js").read_text())
    page.locator(BAR).wait_for()
    return ctx, page, errors, calls


def topic(page, name):
    box = page.locator(BAR).get_by_role('textbox', name='想看的视频主题')
    box.fill(name)
    box.press('Enter')


def wait_for_topic(page, name):
    expect(page.locator(CARD).first).to_contain_text(name)


def test_search_and_filters(browser):
    ctx, page, errors, calls = open_home(browser)
    bar = page.locator(BAR)
    box = bar.get_by_role('textbox', name='想看的视频主题')
    filters = bar.get_by_role('button', name='筛选', exact=True)
    apply = bar.get_by_role('button', name='应用筛选', exact=True)
    duration = bar.get_by_role('combobox', name='时长', exact=True)
    sort = bar.get_by_role('combobox', name='排序', exact=True)
    date = bar.get_by_role('combobox', name='发布时间', exact=True)
    expect(filters).to_have_attribute('aria-expanded', 'false')
    expect(duration).not_to_be_visible()
    save_preview(page, 'AI-Feed-Idle.png')
    bar.get_by_role('button', name='悬疑破案', exact=True).click()
    wait_for_topic(page, '悬疑')

    # Editing one filter leaves the same batch and issues no request until Apply.
    page.locator(CARD).first.evaluate('card => window.oldCard = card')
    count = len(calls['params'])
    filters.press('Enter')
    expect(filters).to_have_attribute('aria-expanded', 'true')
    sort.select_option('pubdate')
    date.select_option('7')
    duration.select_option('2')
    save_preview(page, 'AI-Feed-Filters.png')
    assert len(calls['params']) == count
    assert page.evaluate('oldCard.isConnected')
    expect(bar.locator('.filters-summary')).to_contain_text('播放最多')
    expect(bar.locator('.filters-summary')).not_to_contain_text('近 7 天')
    apply.press('Enter')
    page.wait_for_function('!oldCard.isConnected')
    expect(filters).to_have_attribute('aria-expanded', 'false')
    expect(filters).to_be_focused()
    expect(bar.locator('.filters-summary')).to_contain_text('最新发布')
    expect(bar.locator('.filters-summary')).to_contain_text('近 7 天')
    assert any(params['order'] == 'pubdate' and params['duration'] == '2'
               and int(params['pubtime_end_s']) - int(params['pubtime_begin_s']) == 7 * 86400
               for params in calls['params'][count:]), calls['params'][count:]

    # Closing the editor from a control must return focus to its disclosure trigger.
    filters.press('Enter')
    expect(sort).to_have_value('pubdate')
    expect(duration).to_have_value('2')
    sort.press('Escape')
    expect(filters).to_have_attribute('aria-expanded', 'false')
    expect(filters).to_be_focused()

    # Disclosure contains regular Bilibili search links that match actual request keywords.
    details = bar.get_by_role('button', name='搜索详情', exact=True)
    details.click()
    links = bar.get_by_role('link').all()
    search_words = {parse_qs(urlsplit(link.get_attribute('href')).query).get('keyword', [''])[0] for link in links}
    assert search_words.intersection(calls['search']), search_words
    details.click()

    # A related-video suggestion fills an editable draft without a network or feed change.
    selected = page.locator(CARD).first
    selected.evaluate('card => window.selectedCard = card')
    title = selected.locator('.bili-video-card__info--tit').inner_text()
    count = page.evaluate('planQueries.length')
    search_count = len(calls['params'])
    selected.hover()
    selected.get_by_role('button', name='更多操作').press('Enter')
    similar = page.get_by_role('menuitem', name='找相似视频 编辑主题')
    expect(similar).to_be_visible()
    similar.press('Enter')
    expect(box).to_have_value(f'想看类似《{title}》的视频')
    expect(box).to_be_focused()
    assert page.evaluate('selectedCard.isConnected')
    assert page.evaluate('planQueries.length') == count and len(calls['params']) == search_count

    # Selecting a new topic doesn't replace the active one until that topic has results.
    topic(page, '慢主题')
    page.wait_for_function('!!window.releasePlan')
    expect(bar.get_by_role('button', name='取消搜索')).to_be_visible()
    wait_for_topic(page, '悬疑')
    box.press('Escape')
    expect(bar.get_by_role('button', name='取消搜索')).not_to_be_visible()
    wait_for_topic(page, '悬疑')
    page.evaluate('releasePlan()')
    assert page.evaluate('abortedRequests') == 1

    topic(page, '没有结果')
    expect(bar.get_by_role('alert')).to_contain_text('没有找到')
    wait_for_topic(page, '悬疑')
    expect(bar.get_by_role('link', name='在 B 站直接搜')).to_have_attribute('href',
        'https://search.bilibili.com/all?keyword=%E6%B2%A1%E6%9C%89%E7%BB%93%E6%9E%9C')
    bar.get_by_role('button', name='回到推荐', exact=True).click()
    expect(page.locator(NATIVE).first).to_be_visible()
    expect(page.locator(CARD)).to_have_count(0)
    assert not errors, errors
    ctx.close()
    print('PASS discovered topics, draft/applied filters, actual search parameters and source detail, cancel/empty preserve active results', flush=True)


def test_title_exclusions_and_history(browser):
    ctx, page, errors, calls = open_home(browser, recent=['旧版历史'])
    bar = page.locator(BAR)
    recent = bar.get_by_role('button', name='最近专题', exact=True)
    recent.click()
    bar.get_by_role('button', name='旧版历史', exact=True).click()
    wait_for_topic(page, '旧版历史')

    filters = bar.get_by_role('button', name='筛选', exact=True)
    filters.click()
    ban = bar.get_by_role('textbox', name='屏蔽标题词', exact=True)
    excluded_words = '热搜, 带货、预告,商单，commercial'
    ban.fill(excluded_words)
    date = bar.get_by_role('combobox', name='发布时间', exact=True)
    date.select_option('7')
    topic(page, '旧城寻访')
    wait_for_topic(page, '旧城寻访')
    expect(page.locator(CARD).filter(has_text='热搜')).to_have_count(0)
    expect(page.locator(CARD).filter(has_text='带货')).to_have_count(0)
    expect(page.locator(CARD).filter(has_text='预告')).to_have_count(0)
    expect(page.locator(CARD).filter(has_text='商单')).to_have_count(0)
    expect(page.locator(CARD).filter(has_text='COMMERCIAL')).to_have_count(0)
    assert any('pubtime_begin_s' in params for params in calls['params'] if params['keyword'] == '旧城寻访')

    count = page.evaluate('planQueries.length')
    topic(page, '旧城寻访')
    page.clock.run_for(1000)
    assert page.evaluate('planQueries.length') == count
    topic(page, '慢主题')
    page.wait_for_function('!!window.releasePlan')
    count = page.evaluate('planQueries.length')
    topic(page, '慢主题')
    page.clock.run_for(1000)
    assert page.evaluate('planQueries.length') == count
    bar.get_by_role('button', name='取消搜索').click()
    page.evaluate('releasePlan()')

    # Return to the native feed; selecting a saved topic recovers its applied search rules.
    bar.get_by_role('button', name='回到推荐', exact=True).click()
    expect(page.locator(NATIVE).first).to_be_visible()
    recent.click()
    bar.get_by_text('旧城寻访', exact=True).click()
    wait_for_topic(page, '旧城寻访')
    filters.click()
    expect(date).to_have_value('7')
    assert 'commercial' in ban.input_value().lower()
    expect(page.locator(CARD).filter(has_text='COMMERCIAL')).to_have_count(0)
    recent.click()
    bar.get_by_role('button', name='清除最近专题', exact=True).click()
    expect(recent).not_to_be_visible()
    assert page.evaluate('fixtureStorage.all.local.aiFeedRecent.length') == 0
    wait_for_topic(page, '旧城寻访')
    assert not errors, errors
    ctx.close()
    print('PASS title exclusions apply independently of the model, identical requests deduplicate, and legacy and current saved topics can be rerun', flush=True)


def test_responsive(browser):
    ctx, page, errors, _ = open_home(browser, viewport={'width': 2200, 'height': 600})
    bar = page.locator(BAR)
    filters = bar.get_by_role('button', name='筛选', exact=True)
    box = bar.get_by_role('textbox', name='想看的视频主题')
    wide_height = bar.bounding_box()['height']
    assert wide_height < 135, wide_height
    topic(page, '美食探店')
    wait_for_topic(page, '美食探店')
    assert bar.bounding_box()['height'] < 150
    assert bar.locator('.surface').evaluate("e => getComputedStyle(e).backgroundImage.startsWith('linear-gradient(') && getComputedStyle(e).getPropertyValue('--btr-brand').trim() === '#fb7299'")
    save_preview(page, 'AI-Feed-Active.png')
    # B 站's own dark marker is bili_dark; the fixture's bare `dark` class only styles the fixture itself.
    page.evaluate("document.documentElement.classList.add('bili_dark')")
    expect(bar.locator('.root')).to_have_class('root dark')
    page.evaluate("document.documentElement.classList.remove('dark', 'bili_dark')")
    expect(bar.locator('.root')).to_have_class('root')
    save_preview(page, 'AI-Feed-Light.png')
    for width in [1440, 680, 390, 320]:
        page.set_viewport_size({'width': width, 'height': 720})
        box.focus()
        expect(box).to_be_focused()
        assert bar.evaluate('el => el.getBoundingClientRect().right <= innerWidth + 1')
        assert bar.evaluate('el => { const root = el.shadowRoot.querySelector(".root"); return root.scrollWidth <= root.clientWidth + 1; }')
        filters.click()
        expect(bar.get_by_role('combobox', name='时长', exact=True)).to_be_visible()
        assert bar.evaluate('el => { const root = el.shadowRoot.querySelector(".root"); return root.scrollWidth <= root.clientWidth + 1; }')
        filters.click()
    save_preview(page, 'AI-Feed-Narrow.png')
    why = page.locator(f'{CARD} .btr-why').first
    expect(why).to_have_text('符合主题')
    assert why.evaluate("reason => !reason.closest('.bili-video-card__image') && getComputedStyle(reason).position !== 'absolute'")
    assert not errors, errors
    ctx.close()
    print('PASS compact active topic, filter disclosure and text input at 2200 through 320 pixels', flush=True)


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=p.chromium.executable_path, headless=True)
        ctx, page, errors, calls = open_home(browser)
        topic(page, '慢主题')
        page.wait_for_function('!!window.releasePlan')
        assert page.locator(NATIVE).first.is_visible()
        topic(page, '悬疑破案')
        page.locator(CARD).first.wait_for()
        page.evaluate('releasePlan()')
        assert page.evaluate('abortedRequests') == 1
        page.clock.run_for(13_000)
        assert page.locator("html").get_attribute("data-btr-home-fallback") is None
        assert page.locator(CARD).first.is_visible()
        assert not page.locator('[data-btr-toast="btr-home"]').count()
        assert calls['search'] and set(calls['search']) == {'悬疑破案'}
        print('PASS native feed stays visible during planning, replaced request cancels, AI survives watchdog', flush=True)
        topic(page, '限流')
        page.locator(BAR).get_by_role('alert').get_by_text('B 站暂时限制了搜索', exact=False).wait_for()
        assert page.locator(CARD).first.is_visible() and calls['search'].count('限流') == 1
        topic(page, '冷却中')
        page.locator(BAR).get_by_role('alert').wait_for()
        assert '冷却中' not in calls['search']
        assert page.evaluate('fixtureStorage.all.local.aiFeedSearchUntil > Date.now()')
        page.locator(BAR).get_by_role('button', name='回到推荐', exact=True).click()
        assert page.locator(NATIVE).first.is_visible() and not page.locator(CARD).count()
        assert not errors, errors
        print('PASS rate-limited topic keeps the last good feed and respects a saved cooldown', flush=True)
        ctx.close()

        ctx, page, errors, _ = open_home(browser)
        topic(page, '排序失败')
        page.locator(CARD).first.wait_for()
        page.clock.run_for(4000)
        page.locator(BAR).get_by_text('AI 排序暂不可用', exact=False).wait_for()
        assert not page.locator(f'{CARD} .btr-why').count()
        assert not errors, errors
        print('PASS malformed rank response falls back to Bilibili search order with visible attribution', flush=True)
        ctx.close()

        test_search_and_filters(browser)
        test_title_exclusions_and_history(browser)
        test_responsive(browser)

        # At this aspect ratio an observer margin expressed as a percentage triggers much too early.
        html = HTML.replace('</style>', '.recommended-container_floor-aside{min-height:1550px}</style>')
        ctx, page, errors, calls = open_home(browser, infinite=True, viewport={'width': 2200, 'height': 500}, html=html)
        assert calls['native'] == 0
        page.evaluate('scrollTo(0, 1000)')
        page.locator(CARD).first.wait_for()
        page.locator('#btr-flow-feed .btr-feed-ui').scroll_into_view_if_needed()
        page.clock.run_for(14_000)
        more = page.locator('#btr-flow-feed').get_by_role('button', name='再加载一批')
        more.wait_for()
        assert not page.locator('.btr-skeletons').count()
        count = calls['native']
        page.clock.run_for(5_000)
        assert calls['native'] == count
        calls['fresh'] = True
        more.click()
        page.wait_for_function("document.querySelectorAll('#btr-flow-feed .btr-batch').length >= 2")
        assert not errors, errors
        print('PASS wide viewport triggers loading, duplicate pages pause without skeletons, manual retry recovers', flush=True)
        ctx.close()
        browser.close()


if __name__ == "__main__":
    run()
