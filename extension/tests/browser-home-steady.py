"""The homepage under a reader who changes everything: hundreds of blocked words and UPs, 不感兴趣 with and without 撤销, other widths,
both modes, B 站 adding, removing and redrawing its own cards. After every few actions the page comes to rest, every row is full,
nothing shows twice and nothing a rule hides is on screen. First the sizes that used to flicker: a first screen of 5 to 11 cards.

Fixture: the page and feed of browser-slate-home.py. BTR_SEEDS="100-150" runs other random readers (five fixed ones otherwise).
"""
import json, os, pathlib, random, sys, types
from playwright.sync_api import sync_playwright

T = pathlib.Path(__file__).with_name('browser-slate-home.py')
SOURCE = T.read_text(encoding='utf-8').split('\nwith sync_playwright()')[0]
RESULTS = []


def ok(name, **data):
    RESULTS.append({'test': name, 'passed': True, **data}); print('PASS', name, json.dumps(data, ensure_ascii=False) if data else '', flush=True)


def fixture(motion=False):
    m = types.ModuleType('home'); m.__file__ = str(T)
    exec(compile(SOURCE.replace("reduced_motion='reduce'", f"reduced_motion='{'no-preference' if motion else 'reduce'}'"), str(T), 'exec'), m.__dict__)
    return m


STATE = r"""() => {
  const grids = [...document.querySelectorAll('[data-btr-grid],#btr-flow-feed .btr-batch .btr-grid')].filter(g => g.getClientRects().length && !g.closest('.btr-pending'));
  const cards = [], rows = [];
  for (const g of grids) {
    const kids = [...g.children].filter(n => n.getClientRects().length && getComputedStyle(n).position !== 'absolute'), c = getComputedStyle(g).gridTemplateColumns.split(' ').length;
    const big = kids.filter(n => getComputedStyle(n).gridColumnEnd === 'span 2').length;
    if (kids.some(n => !n.matches('.btr-gone-card'))) rows.push({n: kids.length, c, big, lead: kids.filter(n => n.hasAttribute('data-btr-hero')).length, holes: (c - (kids.length + 3 * big) % c) % c});
    for (const n of kids) if (n.matches('.feed-card,.bili-feed-card')) cards.push({more: !!n.querySelector('.btr-card-more'), bv: (n.querySelector('a[href*="/video/BV"]')?.href.match(/BV\w{10}/) || [''])[0],
      title: n.querySelector('.bili-video-card__info--tit')?.textContent.trim() || '', mid: (n.querySelector('a[href*="space.bilibili.com"]')?.getAttribute('href').match(/(\d+)/) || [])[1] || '',
      w: n.getBoundingClientRect().width, o: parseFloat(getComputedStyle(n).opacity)});
  }
  return {rows, cards, foot: document.querySelector('#btr-flow-feed .btr-feed-ui')?.shadowRoot?.querySelector('.foot')?.dataset.kind || '',
    empty: [...document.querySelectorAll('#btr-flow-feed .btr-batch')].filter(b => b.querySelector('.btr-grid:empty') && b.getBoundingClientRect().height > 1).length,
    classic: !/ home /.test(` ${document.documentElement.getAttribute('data-btr-slate')} `), blocked: document.querySelectorAll('[data-btr-filtered]').length};
}"""
# Waits until the cards have been left alone for `still` ms; tells what kept changing if they never are.
REST = r"""async ([still, max]) => { const t0 = performance.now(); let last = t0; const kinds = {};
  const mo = new MutationObserver(rs => { for (const r of rs) { if (r.target.closest?.('.btr-pending,.btr-menu')) continue; last = performance.now();
    const k = `${r.type} ${r.attributeName || [...r.addedNodes, ...r.removedNodes].map(x => x.className || x.nodeName).slice(0, 2)} @${r.target.className || r.target.id || r.target.nodeName}`; kinds[k] = (kinds[k] || 0) + 1; } });
  mo.observe(document.querySelector('main') || document.body, {subtree: true, childList: true, attributes: true, attributeFilter: ['data-btr-hero', 'data-btr-filtered', 'data-btr-overflow', 'data-btr-dup', 'data-btr-fill', 'hidden', 'data-btr-own']});
  const loading = () => document.querySelector('#btr-flow-feed .btr-feed-ui')?.shadowRoot?.querySelector('.foot')?.dataset.kind === 'loading';
  try { while (performance.now() - t0 < max) { await new Promise(r => setTimeout(r, 60)); if (loading()) last = performance.now(); if (performance.now() - last > still) return null; } } finally { mo.disconnect(); }
  return Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 6); }"""


class Reader:
    """One visit. do() is an action by name (with an argument after a space), check() what must hold once the page rests."""
    def __init__(self, browser, seed=0, *, infinite=True, slate=True, width=1680, first=12, motion=False):
        self.h, self.rnd, self.inf = fixture(motion), random.Random(seed), infinite
        ids = (self.h.FIRST + [self.h.bv(9300 + i) for i in range(20)])[:first]
        self.ctx, self.page, self.errors, self.calls = self.h.open_home(browser, infinite=infinite, slate=slate, viewport=(width, 931), first=ids)
        self.page.set_default_timeout(4000); self.words, self.ups, self.trace, self.added = [], [], [], 0
        self.page.wait_for_timeout(1200)

    def set(self, **values): self.page.evaluate('s => chromeMock.storage.sync.set(s)', values)
    def rules(self): self.set(filterKeywords=self.words, filterUps=self.ups)
    def cards(self): return self.page.evaluate(STATE)['cards']
    def some(self, n): cards = [c for c in self.cards() if c['bv']]; return self.rnd.sample(cards, min(len(cards), n))

    def do(self, action):
        page, rnd = self.page, self.rnd
        name, _, arg = action.partition(' '); n = int(arg) if arg.isdigit() else 0
        self.trace.append(action)
        if name == 'words': self.words += [c['bv'] for c in self.some(n)]; self.rules()
        elif name == 'ups': self.ups += [f"uid:{c['mid']}:x" for c in self.some(n) if c['mid']]; self.rules()
        elif name == 'many':
            self.words += [f'词{rnd.randrange(10 ** 6)}' for _ in range(n)]; self.ups += [f'uid:{rnd.randrange(10 ** 7, 10 ** 8)}:u' for _ in range(n)]; self.rules()
        elif name == 'all-ups': self.ups += [f'uid:{m}:x' for m in {c['mid'] for c in self.cards()} if m]; self.rules()
        elif name == 'unrule': self.words, self.ups = [], []; self.rules()
        elif name == 'resize': page.set_viewport_size({'width': n, 'height': 931}); page.wait_for_timeout(250)
        elif name == 'scroll': page.mouse.move(400, 400); page.mouse.wheel(0, int(arg)); page.wait_for_timeout(400)
        elif name == 'mode': self.inf = not self.inf; self.set(homeInfinite=self.inf)
        elif name == 'slate': self.set(slateEnabled=arg == 'on')
        elif name == 'ads': self.set(homeHideAds=arg == 'on')
        elif name == 'b-adds':
            self.added += 1
            page.evaluate("h => { const g = document.querySelector('[data-btr-grid]'), t = document.createElement('template'); t.innerHTML = h; (g.querySelector('.feed-roll-btn') || g.lastChild).before(...t.content.children); }",
                          self.h.native_cards([self.h.bv(70000 + self.added * 12 + i) for i in range(n)]))
        elif name == 'b-drops': page.evaluate("k => { const l = [...document.querySelectorAll('[data-btr-grid] > .feed-card:not([data-btr-flow-owned])')]; if (l.length > 6) for (const n of l.slice(-k)) n.remove(); }", n)
        elif name == 'b-redraws': page.evaluate("k => { const l = [...document.querySelectorAll('[data-btr-grid] > .feed-card:not([data-btr-flow-owned])')], n = l[k % l.length], c = n?.cloneNode(true); if (!c) return; for (const x of c.querySelectorAll('[data-btr-flow-owned]')) x.remove(); n.replaceWith(c); }", n)
        elif name == 'next':
            if not self.inf: page.evaluate(f"{self.h.MAST}?.querySelector('.modes button')?.click()"); page.wait_for_timeout(600)  # the old cards leave: a menu on one of them would go with it
        elif name == 'dislike':
            more = page.locator('.btr-card-more:visible'); k = more.count()
            if not k: return
            more.nth(rnd.randrange(min(k, 24))).click()
            page.locator('.btr-menu:not([inert])').get_by_role('menuitem', name='屏蔽 UP 主' if arg == 'up' else '不感兴趣').first.click()
            if arg in ('撤销', '知道了'):
                try: page.locator('.btr-gone-card, [data-btr-toast]').get_by_role('button', name=arg).first.click(timeout=1500)
                except Exception: self.trace[-1] += ' (gone already)'

    def check(self, spare=False):
        """spare: rules so broad that the feed may run dry; its last row may then stay short."""
        page = self.page
        moving = page.evaluate(REST, [1500, 15000]); s = page.evaluate(STATE)
        stored = page.evaluate('fixtureStorage.all.sync'); words = stored.get('filterKeywords') or []
        mids = {u.split(':')[1] for u in stored.get('filterUps') or [] if u.startswith('uid:')}
        holes = [(i, r) for i, r in enumerate(s['rows']) if r['holes']]
        if (spare or s['foot'] == 'stalled') and holes and holes[-1][0] == len(s['rows']) - 1: holes.pop()
        if not self.inf and (s['classic'] or not s['blocked']): holes = []  # B 站's own grid, as B 站 filled it
        ids = [c['bv'] for c in s['cards'] if c['bv']]
        wrong = {'keeps moving': moving, 'holes': holes, 'leads': [r for r in s['rows'] if r['lead'] > 1 or r['big'] > 1], 'twice': sorted({b for b in ids if ids.count(b) > 1}),
                 'blocked but shown': [c['bv'] for c in s['cards'] if c['mid'] in mids or any(w.lower() in c['title'].lower() for w in words)],
                 'without ⋮': [c['bv'] for c in s['cards'] if not c['more']],
                 'half gone': [c for c in s['cards'] if c['o'] < .99 or c['w'] < 40], 'empty batches': s['empty'], 'errors': self.errors[:2]}
        wrong = {k: v for k, v in wrong.items() if v}
        assert not wrong, (wrong, s['foot'], s['rows'], self.trace[-9:])
        return s

    def play(self, *steps, spare=False):
        for step in steps:
            for action in step if isinstance(step, (list, tuple)) else [step]: self.do(action)
            s = self.check(spare)
        return s

    def close(self): self.ctx.close()


ACTIONS = ['words 1', 'words 2', 'words 5', 'words 9', 'ups 1', 'ups 2', 'ups 3', 'many 200', 'unrule', 'unrule', 'dislike', 'dislike 撤销', 'dislike 知道了', 'dislike up', 'dislike up', 'resize 1680', 'resize 1500', 'resize 1399',
           'resize 1300', 'resize 1000', 'resize 679', 'scroll 300', 'scroll 900', 'scroll -900', 'scroll 2500', 'scroll 99999', 'scroll -99999', 'mode', 'b-adds 1', 'b-adds 3', 'b-adds 10', 'b-drops 1', 'b-drops 4', 'b-redraws 3', 'b-redraws 9',
           'next', 'slate on', 'slate on', 'slate off', 'ads on', 'ads off']


def seeds():
    out = []
    for part in os.environ.get('BTR_SEEDS', '13,24,105,112,552').split(','): a, _, b = part.partition('-'); out += range(int(a), int(b or a) + 1)
    return out


with sync_playwright() as p:
    exe = os.environ.get('CHROMIUM_PATH') or None
    b = p.chromium.launch(channel=None if exe else 'chromium', executable_path=exe, headless=False, args=['--headless=new', '--mute-audio'])
    only = 'BTR_SEEDS' in os.environ
    if not only:
        sizes = [(w, n) for w in (1680, 1300) for n in (5, 6, 7, 8, 11)] + [(1680, 6, False), (1680, 7, False)]
        for w, n, *classic in sizes:
            r = Reader(b, width=w, first=n, slate=not classic)
            r.page.evaluate("() => { window.moves = []; const g = document.querySelector('[data-btr-grid]'); new MutationObserver(() => moves.push(Math.round(g.getBoundingClientRect().height))).observe(g, {childList: true, attributes: true, subtree: true, attributeFilter: ['data-btr-hero']}); }")
            r.page.wait_for_timeout(600); r.check(); r.page.evaluate('moves.length = 0'); r.page.wait_for_timeout(1600)
            assert r.page.evaluate('moves') == [], (w, n, classic, r.page.evaluate('moves'))
            r.close()
        ok('a first screen of 5 to 11 cards settles once: full rows, and not one card added or taken back afterwards', sizes=len(sizes))

        r = Reader(b)
        before = [c['bv'] for c in r.cards()]
        r.play('many 240'); assert [c['bv'] for c in r.cards()][:len(before)] == before, 'rules that hide nothing move nothing'
        r.play('words 9', 'ups 3', ['many 180', 'words 5', 'ups 2'], ['scroll 2500', 'words 9'], 'scroll -99999', ['resize 1300', 'ups 3'], 'resize 1680')
        ok('往下刷 with nearly a thousand blocked words and UPs: every row stays full, nothing blocked is left on screen', rules=len(r.words) + len(r.ups))
        r.play('unrule', 'dislike', 'dislike 撤销', 'dislike 知道了', ['dislike', 'dislike', 'dislike'], 'dislike up')
        ok('不感兴趣 one after another, 撤销, 屏蔽 UP 主: the rows close up again')

        # A spare that stays although no row needs it (the reader is on it, or its 撤销 is on offer) does not stand alone in a row.
        for stays in ('focus', 'offer'):
            r2 = Reader(b, first=11); r2.play('b-drops 1'); spare = r2.page.locator('[data-btr-grid] > .feed-card[data-btr-fill]'); assert spare.count(), 'spares to test with'
            if stays == 'focus': spare.last.locator('a').first.focus()
            else: spare.last.locator('.btr-card-more').click(); r2.page.locator('.btr-menu:not([inert])').get_by_role('menuitem', name='不感兴趣').first.click()
            for k in (1, 2, 3, 4, 5): r2.play('b-adds 1')
            r2.close()
        ok('a spare the reader is on, or its 撤销, keeps a full row while B 站 adds cards')
        s = r.play('unrule', 'all-ups', 'scroll 99999', spare=True); dry = s['foot']
        s = r.play('unrule', 'scroll 99999')
        assert len(s['cards']) >= 24 and s['foot'] != 'stalled', (s['foot'], s['rows'])
        ok('everything blocked leaves no empty batch behind, and the feed goes on once the rules are gone', blocked_all=dry)

        r.play('scroll -99999'); page = r.page
        page.locator('.btr-card-more:visible').nth(3).click(); menu = page.locator('.btr-menu:not([inert])'); page.wait_for_timeout(300)
        gap = lambda: page.evaluate("() => { const m = document.querySelector('.btr-menu:not([inert])').getBoundingClientRect(), a = document.querySelector('[aria-expanded=true].btr-card-more').getBoundingClientRect(); return Math.round(Math.min(Math.abs(m.top - a.bottom), Math.abs(a.top - m.bottom))); }")
        assert gap() == 6, gap()
        page.mouse.move(20, 600); page.mouse.wheel(0, 40); page.wait_for_timeout(400); assert menu.count() == 1 and gap() == 6, 'the tail of a scroll carries the menu along'
        page.mouse.wheel(0, 300); page.wait_for_timeout(500); assert menu.count() == 0, 'scrolled away, it closes'
        ok('the ⋮ menu goes along with a small scroll and closes with a real one')
        r.close()

        # Cards wrap, so one that leaves moves the rest by a row: the page must not scroll after them, once for each.
        r = Reader(b, motion=True); page = r.page; r.play('scroll 900')
        page.evaluate("() => scrollTo(0, scrollY + document.querySelectorAll('#btr-flow-feed .btr-batch .btr-grid')[1].getBoundingClientRect().top + 700)"); r.check()
        first = page.evaluate("() => [...document.querySelectorAll('#btr-flow-feed .btr-batch .btr-grid')[1].children].slice(0, 7).filter(n => !n.hasAttribute('data-btr-hero')).slice(0, 5).map(n => n.querySelector('a[href*=\"/video/BV\"]').href.match(/BV\\w{10}/)[0])")
        page.evaluate("() => [...document.querySelectorAll('#btr-flow-feed .btr-batch .btr-grid')[1].children].filter(n => !n.hasAttribute('data-btr-hero')).at(-3).querySelector('.btr-card-more').click()"); page.wait_for_timeout(300)
        place = "() => [scrollY, Math.round(document.querySelector('[aria-expanded=true].btr-card-more')?.getBoundingClientRect().top)]"; y = page.evaluate(place)
        r.set(filterKeywords=first); page.wait_for_timeout(900); assert page.evaluate(place) == y, ('nothing moves under an open menu', y, page.evaluate(place))
        page.keyboard.press('Escape'); r.check()
        assert page.evaluate('scrollY') == y[0] and not {c['bv'] for c in r.cards()} & set(first), ('five cards gone, the page stays', y, page.evaluate('scrollY'))
        r.close(); ok('five blocked cards leave a batch on screen: not under an open menu, and the page does not scroll')

        # The classic look: B 站's own cards blocked one by one, the row closes up each time.
        r = Reader(b, slate=False)
        for k in range(5): r.words += [r.page.evaluate("() => [...document.querySelectorAll('[data-btr-grid] > .feed-card:not([data-btr-fill])')].filter(n => n.getClientRects().length).at(-1).querySelector('a[href*=\"/video/BV\"]').href.match(/BV\\w{10}/)[0]")]; r.rules(); r.check()
        r.close(); ok('the classic look: a blocked card of B 站 leaves no empty cell')

        # Empty entries in the lists (an old export, another device) match nothing.
        r = Reader(b); before = len(r.cards()); r.set(filterKeywords=['', ' '], filterUps=['', 'uid:'], filterTags=['']); r.page.wait_for_timeout(600)
        assert len(r.cards()) >= before, ('empty rules took cards away', before, len(r.cards())); r.close(); ok('empty entries in the block lists take no card away')

        # Batches far away are put aside as empty boxes; another width or look meanwhile, and they come back for the columns there are now.
        for change in (['resize 1680'], ['slate off', 'resize 1680']):
            r = Reader(b, width=1000)
            for _ in range(7): r.play('scroll 99999')
            aside = r.page.evaluate("() => document.querySelectorAll('#btr-flow-feed .btr-parked').length"); assert aside >= 2, aside
            r.play(change)
            for _ in range(5): r.play('scroll -1400')
            r.close()
        ok('batches put aside at three columns come back with full rows at five', aside=aside)

        r = Reader(b, infinite=False)
        r.play('many 240', 'words 2', 'ups 1', 'next', ['words 5', 'ups 2'], 'next', 'dislike', 'resize 1300', ['unrule', 'next'], 'mode', 'words 5', 'mode', spare=True)
        r.close(); ok('换一批 under the same rules, and going from one mode to the other: the grid ends on a full row')

        # Other pages: what B 站 puts in later must find its room already the right size.
        page = b.new_page(viewport={'width': 1680, 'height': 1000}); css = lambda n: page.add_style_tag(content=T.parent.with_name('src').joinpath(n).read_text(encoding='utf-8'))
        square = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'/>"
        page.set_content(f'''<!doctype html><html data-btr-slate="other" data-btr-surface="popular"><body><div id="bili-header-container" style="min-height:64px"></div><div class="popular-container"><div class="card-list">
          <div class="video-card"><div class="video-card__content"><a href="#"><img src="{square}"></a></div><div class="video-card__info"><p class="video-name">t</p></div></div></div></div></body></html>''')
        for n in ('slate.css', 'slate-surface.css', 'slate-browse.css'): css(n)
        box = page.evaluate("() => { const r = document.querySelector('.video-card__content').getBoundingClientRect(); return [r.width, r.height, document.querySelector('#bili-header-container').offsetHeight]; }")
        assert abs(box[0] * 9 / 16 - box[1]) < 1 and box[2] == 82, box
        page.evaluate("document.documentElement.dataset.btrSurface = 'search'"); head = "document.querySelector('#bili-header-container').offsetHeight"; empty = page.evaluate(head)
        page.evaluate("document.querySelector('#bili-header-container').innerHTML = '<div class=\"bili-header\"></div>'"); assert empty == page.evaluate(head) == 88, (empty, page.evaluate(head))
        page.set_content('<!doctype html><html data-btr-surface="room"><body style="margin:0"><div class="live-room-app"><div id="prehold-nav-vm"></div><main class="app-content">room</main></div></body></html>')
        for n in ('slate.css', 'slate-surface.css', 'slate-theatre.css'): css(n)
        assert page.evaluate("document.querySelector('main').getBoundingClientRect().top") == 0
        page.close(); ok('热门 covers, the header box and the live room keep their place while the page fills in')

    for seed in seeds():
        rnd = random.Random(seed)
        r = Reader(b, seed, infinite=rnd.random() < .75, slate=rnd.random() < .85, width=rnd.choice([1680, 1500, 1300, 1000, 640]), first=rnd.choice([5, 6, 7, 8, 10, 12, 16, 22]), motion=rnd.random() < .6)
        try: r.play(*[[rnd.choice(ACTIONS) for _ in range(rnd.choice([1, 1, 2, 4]))] for _ in range(8 if only else 6)])
        except Exception as e:
            print('FAIL seed', seed, str(e)[:1800], r.trace, flush=True)
            if not only: raise
            r.close(); continue
        r.close(); ok(f'random reader {seed}', actions=len(r.trace))
    b.close()
if not only: pathlib.Path(__file__).with_name('browser-home-steady-results.json').write_text(json.dumps({'results': RESULTS}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
print('TOTAL', len(RESULTS))
