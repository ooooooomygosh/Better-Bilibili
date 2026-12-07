"""Exercise the homepage AI flow with local Bilibili and model responses."""
import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright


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


def reply(route, body, status=200):
    route.fulfill(status=status, headers=CORS, content_type="application/json", body=json.dumps(body))


def open_home(browser, *, infinite=False, viewport=None, html=HTML):
    ctx = browser.new_context(viewport=viewport or {"width": 1440, "height": 900}, reduced_motion="reduce")
    ctx.route("**/*", lambda route: route.abort())
    ctx.route(HOME, lambda route: route.fulfill(content_type="text/html", body=html))
    ctx.route("https://api.bilibili.com/x/web-interface/nav*", lambda route: reply(route, NAV))
    calls = {"search": [], "native": 0, "fresh": False}

    def search(route):
        word = parse_qs(urlsplit(route.request.url).query)["keyword"][0]
        calls["search"].append(word)
        if word == "限流":
            reply(route, {}, status=429)
            return
        items = [{"bvid": f"BV1{n:09}", "title": f"{word} {n}", "author": "测试 UP", "duration": "12:30",
                  "pubdate": 1796582400, "play": n * 100} for n in range(1, 19)]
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
    page.evaluate("""async infinite => {
      await chromeMock.storage.sync.set({homeModeChosen: true, aiEnabled: true, aiFeed: true, homeInfinite: infinite, homeInfiniteSize: 12, homePreview: 'off'});
      window.abortedRequests = 0;
      window.aiRespond = async m => {
        if (m.type === 'ai-status') return {ok: true, enabled: true, configured: true, granted: true};
        if (m.type === 'ai-feed-plan' && m.query === '慢主题') await new Promise(r => { window.releasePlan = r; });
        if (m.type === 'ai-feed-rank' && m.query === '排序失败') return {ok: false, code: 'parse'};
        if (m.type === 'ai-feed-plan') return {ok: true, plan: {label: m.query, intent: '测试专题',
          keywords: [m.query], avoid: [], order: 'click', days: 0, duration: 0}};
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
    }""", infinite)
    for name in ["home-infinite", "home-enhancer", "ai-client", "ai-feed"]:
        page.evaluate("code => new Function('chrome', code)(chromeMock)", (ROOT / f"src/{name}.js").read_text())
    page.locator(BAR).wait_for()
    return ctx, page, errors, calls


def topic(page, name):
    box = page.locator(BAR).get_by_role('textbox')
    box.fill(name)
    box.press('Enter')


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
