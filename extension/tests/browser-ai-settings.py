"""Exercise the real AI settings page with an isolated credential and permission fixture."""
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://ai-settings.fixture'
KEY = 'fixture-key-123456789012'
SHIM = r"""
window.chrome = window.chromeMock;
window.requests = [];
window.messages = [];
window.denied = false;
const grants = new Set();
window.chrome.permissions = {
  contains: async ({origins: [origin]}) => grants.has(origin),
  request: async ({origins: [origin]}) => {
    requests.push(origin);
    if (window.denied) return false;
    grants.add(origin);
    return true;
  },
  remove: async ({origins: [origin]}) => grants.delete(origin),
};
window.chrome.runtime.sendMessage = async message => {
  const {type, config} = message;
  messages.push(message);
  if (type === 'ai-test' && window.badAuth) return {ok: false, error: '401：密钥错误 ' + config.apiKey};
  if (type === 'ai-models') return {ok: true, models: ['deepseek-flash', 'test-chat']};
  if (type === 'ai-test' || type === 'ai-asr-test') return {ok: true, ms: 240, model: config.model};
  if (type === 'ai-cache-clear') await chrome.storage.local.remove(['aiCache','aiAsrCache']);
  if (type === 'ai-usage-reset') await chrome.storage.local.remove('aiUsage');
  return {ok: true};
};
Object.assign(fixtureStorage.all, window.seed);
for (const origin of window.seededGrants) grants.add(origin);
"""

def run():
    storage = {}
    grants = []
    preview = os.environ.get('BTR_AI_SETTINGS_PREVIEW')
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or p.chromium.executable_path)
        ctx = browser.new_context(viewport={'width': 1360, 'height': 950}, reduced_motion='reduce')
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def serve(route):
            relative = route.request.url.removeprefix(BASE).split('?', 1)[0].lstrip('/')
            path = ROOT / relative
            if relative == 'ui/ai.html':
                page_source = path.read_text()
                script = f'<script>window.seed={json.dumps(storage)};window.seededGrants={json.dumps(grants)};</script>'
                fixtures = script + '<script src="/tests/browser-shim.js"></script><script src="/chrome-fixture.js"></script>'
                ui_kit = '<script src="../src/ui-kit.js"></script>'
                # ui-kit injects theme CSS automatically on extension pages. This routed HTTPS
                # fixture asks for those same tokens explicitly and can then test both OS themes.
                colors = '<script>const style = document.createElement("style");style.textContent = __BTR_UI__.page();document.head.prepend(style);</script>'
                route.fulfill(content_type='text/html; charset=utf-8', body=page_source.replace(ui_kit, fixtures + ui_kit + colors))
            elif relative == 'chrome-fixture.js':
                route.fulfill(content_type='application/javascript; charset=utf-8', body=SHIM)
            elif path.is_file():
                route.fulfill(path=path)
            else:
                route.fulfill(status=404)

        page.route('**/*', lambda route: route.abort())
        page.route(BASE + '/**', serve)
        page.goto(BASE + '/ui/ai.html')
        model = page.locator('#model')
        asr = page.locator('#asr')
        expect(page.locator('#overviewModel')).to_have_text('待配置')
        expect(page.locator('#overviewAsr')).to_have_text('可选')
        expect(page.locator('#overviewWeb')).to_have_text('待配置')
        expect(page.get_by_role('switch', name='启用 AI 功能')).not_to_be_checked()
        expect(page.get_by_role('switch', name='允许对话模型搜索网页')).to_be_disabled()
        assert page.evaluate('requests.length + messages.length') == 0
        print('PASS capability overview is accurate and first run performs no network or permission requests', flush=True)

        deep = model.get_by_role('radio', name='DeepSeek', exact=True)
        deep.focus()
        deep.press('ArrowRight')
        expect(model.get_by_role('radio', name='OpenAI', exact=True)).to_be_focused()
        page.locator('#apiKey').fill('unsaved-other-profile-secret')
        model.get_by_role('radio', name='OpenAI', exact=True).press('Home')
        expect(deep).to_be_focused()
        page.locator('#apiKey').fill(KEY)
        model.get_by_role('button', name='显示对话 API Key').click()
        expect(page.locator('#apiKey')).to_have_attribute('type', 'text')
        model.get_by_role('radio', name='OpenAI', exact=True).click()
        expect(page.locator('#apiKey')).to_have_attribute('type', 'password')
        expect(page.locator('#apiKey')).to_have_value('unsaved-other-profile-secret')
        deep.click()
        expect(page.locator('#apiKey')).to_have_value(KEY)
        page.evaluate('window.badAuth = true')
        model.get_by_role('button', name='测试连接').click()
        expect(page.locator('#result')).to_contain_text('Key 未通过验证')
        assert KEY not in page.locator('#result').inner_text()
        assert page.evaluate('fixtureStorage.all.local.aiConfig') is None
        model.get_by_role('button', name='拉取模型列表').click()
        expect(page.locator('#models').get_by_role('button', name='test-chat', exact=True)).to_be_visible()
        page.locator('#models').get_by_role('button', name='test-chat', exact=True).press('Enter')
        expect(page.locator('#modelName')).to_have_value('test-chat')
        expect(page.locator('#models').get_by_role('button', name='test-chat', exact=True)).to_be_focused()
        page.locator('#models').get_by_role('button', name='deepseek-flash', exact=True).click()
        page.evaluate('window.badAuth = false')
        model.get_by_role('button', name='测试连接').click()
        expect(page.locator('#result')).to_contain_text('连接成功')
        model.get_by_role('button', name='保存并授权', exact=True).click()
        expect(page.locator('#overviewModel')).to_have_text('DeepSeek · deepseek-flash')
        assert page.evaluate("Object.keys(fixtureStorage.all.local.aiProfiles)") == ['deepseek']
        assert KEY not in json.dumps(page.evaluate('fixtureStorage.all.sync'))
        page.get_by_role('switch', name='启用 AI 功能').check()
        page.get_by_role('switch', name='允许对话模型搜索网页').check()
        expect(page.locator('#overviewWeb')).to_have_text('已允许')
        expect(page.locator('#searchRow')).to_be_hidden()
        assert not any('keenable' in origin for origin in page.evaluate('requests'))
        print('PASS model drafts, focus, redacted errors, explicit test, separate local secret and web setting', flush=True)

        asr.get_by_role('radio', name='DeepSeek', exact=True).click()
        expect(page.locator('#asrKeyHint')).to_contain_text('将使用已保存的对话 Key')
        expect(page.locator('#asrModelRow')).to_be_hidden()
        asr.get_by_role('button', name='测试听写').click()
        expect(page.locator('#asrResult')).to_contain_text('听写接口已响应')
        assert page.evaluate('messages.at(-1).config.apiKey') == KEY
        asr.get_by_role('button', name='保存并授权', exact=True).click()
        expect(page.locator('#overviewAsr')).to_have_text('DeepSeek')
        assert page.evaluate('fixtureStorage.all.local.aiAsrConfig.apiKey') == ''
        if preview:
            captures = Path(preview)
            captures.mkdir(parents=True, exist_ok=True)
            for theme in ['light', 'dark']:
                page.emulate_media(color_scheme=theme)
                page.evaluate('window.scrollTo(0, 0)')
                page.screenshot(path=captures / f'AI-Settings-ready-{theme}.png')
        asr.get_by_role('radio', name='Groq', exact=True).click()
        expect(page.locator('#asrDraft')).to_contain_text('当前听写服务仍是 DeepSeek')
        page.locator('#asrKey').fill('fixture-groq-key')
        asr.get_by_role('button', name='清除此服务配置').click()
        expect(page.locator('#asrResult')).to_contain_text('已清除所选服务商')
        assert page.evaluate('fixtureStorage.all.local.aiAsrConfig.provider') == 'deepseek'
        assert page.evaluate("chrome.permissions.contains({origins:['https://api.deepseek.com/*']})")
        print('PASS ASR can explicitly reuse a key; deleting another provider does not remove the working configuration', flush=True)

        model.get_by_role('radio', name='自定义', exact=True).click()
        expect(page.locator('#modelAdvanced')).to_have_attribute('open', '')
        page.locator('#baseUrl').fill('http://remote.test/v1')
        page.locator('#modelName').fill('test-model')
        before = page.evaluate('requests.length')
        model.get_by_role('button', name='拉取模型列表').click()
        expect(page.locator('#formError')).to_contain_text('只支持 https')
        assert page.evaluate('requests.length') == before
        page.locator('#baseUrl').fill('https://remote.test/v1')
        page.evaluate('window.denied = true')
        model.get_by_role('button', name='保存并授权', exact=True).click()
        expect(page.locator('#grantNotice')).to_be_visible()
        expect(page.locator('#overviewModel')).to_have_text('待授权')
        expect(page.locator('#overviewAsr')).to_have_text('请检查配置')
        expect(page.get_by_role('switch', name='允许对话模型搜索网页')).to_be_checked()
        page.evaluate('window.denied = false')
        model.get_by_role('button', name='重新授权', exact=True).click()
        expect(page.locator('#grantNotice')).to_be_hidden()
        expect(page.locator('#overviewModel')).to_have_text('自定义 · test-model')
        assert page.evaluate("chrome.permissions.contains({origins:['https://api.deepseek.com/*']})")
        print('PASS unsafe endpoint rejected, denied permission recoverable, same-origin ASR grant and web preference preserved', flush=True)

        # This model has no search of its own: 追问 goes through Keenable, once let in.
        web = page.locator('#web')
        switch = page.get_by_role('switch', name='允许对话模型搜索网页')
        expect(switch).to_be_checked()
        expect(page.locator('#overviewWeb')).to_have_text('待授权')
        expect(page.locator('#webNotice')).to_be_visible()
        web.get_by_role('button', name='授权', exact=True).click()
        expect(page.locator('#webNotice')).to_be_hidden()
        expect(page.locator('#overviewWeb')).to_have_text('已允许')
        assert page.evaluate('requests.at(-1)') == 'https://api.keenable.ai/*'
        expect(page.locator('#searchSave')).to_be_disabled()
        page.locator('#searchKey').fill('两个字')
        web.get_by_role('button', name='保存', exact=True).click()
        expect(page.locator('#webResult')).to_contain_text('不像一个密钥')
        page.locator('#searchKey').fill('fixture-search-key-1234')
        web.get_by_role('button', name='保存', exact=True).click()
        expect(page.locator('#searchSave')).to_have_text('已保存')
        assert page.evaluate('fixtureStorage.all.local.aiSearchKey') == 'fixture-search-key-1234'
        assert 'fixture-search-key' not in json.dumps(page.evaluate('fixtureStorage.all.sync'))
        if preview:
            for theme in ['light', 'dark']:
                page.emulate_media(color_scheme=theme)
                web.screenshot(path=Path(preview) / f'AI-Settings-web-{theme}.png')
        page.set_viewport_size({'width': 320, 'height': 900})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if preview:
            web.screenshot(path=Path(preview) / 'AI-Settings-web-320.png')
        page.set_viewport_size({'width': 1360, 'height': 950})
        page.locator('#searchKey').fill('')
        web.get_by_role('button', name='清除', exact=True).click()
        page.wait_for_function('!("aiSearchKey" in fixtureStorage.all.local)')
        switch.uncheck()
        expect(page.locator('#overviewWeb')).to_have_text('可启用')
        expect(page.locator('#searchRow')).to_be_hidden()
        assert not page.evaluate("chrome.permissions.contains({origins:['https://api.keenable.ai/*']})")
        page.evaluate('window.denied = true')
        switch.click()
        expect(page.locator('#webResult')).to_contain_text('没有给访问权限')
        expect(switch).not_to_be_checked()
        assert page.evaluate('fixtureStorage.all.sync.aiWeb') is False
        page.evaluate('window.denied = false')
        print('PASS a model without its own search: Keenable is asked for in the click, its key is optional and local, off takes the permission back', flush=True)

        storage.update(page.evaluate('fixtureStorage.all'))
        grants.extend(['https://api.deepseek.com/*', 'https://remote.test/*'])
        page.goto(BASE + '/ui/ai.html#asr')
        page.reload()
        expect(page.locator('.ai-nav a[href="#asr"]')).to_have_attribute('aria-current', 'location')
        expect(page.locator('#modelName')).to_have_value('test-model')
        expect(page.locator('#overviewAsr')).to_have_text('请检查配置')
        expect(asr.get_by_role('radio', name='DeepSeek', exact=True)).to_have_attribute('aria-checked', 'true')
        expect(page.get_by_role('switch', name='启用 AI 功能')).to_be_checked()
        fallback = Path(preview) if preview else None
        theme_colors = {}
        for theme, width in [('light', 1360), ('dark', 1360), ('dark', 360), ('light', 320)]:
            page.emulate_media(color_scheme=theme)
            page.set_viewport_size({'width': width, 'height': 900})
            page.evaluate("window.scrollTo(0, 0)")
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            heading, token = page.locator('h1').evaluate("""node => {
              const paint = document.createElement('span');
              paint.style.color = 'var(--btr-text1)'; document.body.append(paint);
              const token = getComputedStyle(paint).color; paint.remove();
              return [getComputedStyle(node).color, token];
            }""")
            assert heading == token
            theme_colors[theme] = heading
            if fallback:
                fallback.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=fallback / f'AI-Settings-{theme}-{width}.png')
        assert theme_colors['light'] != theme_colors['dark']
        assert not errors, errors
        print('PASS saved settings reload, direct link, light/dark and 320px layout, no runtime errors', flush=True)
        browser.close()

if __name__ == '__main__':
    run()
