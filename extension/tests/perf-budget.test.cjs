'use strict';
// Performance budgets that can be checked without a browser (master plan WP-0). The numbers measured on real pages
// live in scripts/speed/baseline.json (`kinds`, from scripts/speed/run.py); this file holds the static side of the
// same budgets: code injected per page kind, repeated injections, document-wide selectors keyed on <html>
// attributes, and root custom-property write sites. Each budget has a ceiling (fails the test when exceeded: a
// regression) and a target (what the plan aims for). A package that improves a number lowers its ceiling in
// baseline.json in the same change, so the gain cannot silently erode.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');

const EXT = path.join(__dirname, '..');
const BASELINE = path.join(__dirname, '../../scripts/speed/baseline.json');
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
const baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
const size = rel => fs.statSync(path.join(EXT, rel)).size;

// Chrome match patterns (scheme://host/path; host may start with "*.") and globs (* and ?), as content scripts use them.
const globRe = g => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
function matchPattern(pattern, url) {
  const m = /^(\*|https?):\/\/([^/]*)(\/.*)$/.exec(pattern), u = new URL(url);
  if (!m) return false;
  if (m[1] !== '*' && m[1] + ':' !== u.protocol) return false;
  const host = m[2];
  if (host !== '*' && !(host.startsWith('*.') ? (u.hostname === host.slice(2) || u.hostname.endsWith(host.slice(1))) : u.hostname === host)) return false;
  return globRe(m[3]).test(u.pathname + u.search);
}
function entriesFor(url) {
  return manifest.content_scripts.filter(cs => cs.matches.some(p => matchPattern(p, url)) &&
    !(cs.exclude_matches || []).some(p => matchPattern(p, url)) &&
    (!cs.include_globs || cs.include_globs.some(g => globRe(g).test(url))) &&
    !(cs.exclude_globs || []).some(g => globRe(g).test(url)));
}
// What one page load of `url` costs us in the top frame. Chrome runs a file at most once per frame in each run_at pass
// (in the first entry that lists it, whatever the world), so `repeated` counts real re-runs: the same file in the same
// world in a later pass (document_start and again at document_idle). tests/manifest.test.cjs checks the rest.
function injected(url) {
  const runs = [], unique = new Set(), js = new Set();
  for (const stage of ['document_start', 'document_end', 'document_idle']) {
    const pass = new Set();
    for (const cs of entriesFor(url)) {
      if ((cs.run_at || 'document_idle') !== stage) continue;
      const world = cs.world || 'ISOLATED';
      for (const f of cs.js || []) { if (!pass.has(f)) runs.push(world + ':' + f); pass.add(f); unique.add(f); js.add(f); }
      for (const f of cs.css || []) unique.add(f);
    }
  }
  const perWorld = new Map();
  for (const r of runs) perWorld.set(r, (perWorld.get(r) || 0) + 1);
  const repeated = [...perWorld.values()].reduce((a, n) => a + n - 1, 0);
  const bytes = [...unique].reduce((a, f) => a + size(f), 0);
  return {kb: Math.round(bytes / 1024), jsKb: Math.round([...js].reduce((a, f) => a + size(f), 0) / 1024), files: unique.size, executions: runs.length, repeated,
    worst: [...perWorld].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([f, n]) => `${f}×${n}`)};
}
const PAGES = {
  home: 'https://www.bilibili.com/',
  video: 'https://www.bilibili.com/video/BV17nytzBEL9/',
  search: 'https://search.bilibili.com/all?keyword=test',
  space: 'https://space.bilibili.com/2/',
};
const srcFiles = ext => fs.readdirSync(path.join(EXT, 'src')).filter(f => f.endsWith(ext)).map(f => fs.readFileSync(path.join(EXT, 'src', f), 'utf8'));
function staticCounts() {
  const code = [...srcFiles('.css'), ...srcFiles('.js')];
  const count = re => code.reduce((a, s) => a + (s.match(re) || []).length, 0);
  return {
    // every rule keyed on an <html data-btr-*> attribute is re-matched when any such attribute changes
    htmlBtrSelectors: count(/html\[data-btr/g),
    // custom-property writes on <html> invalidate style for the whole document
    rootSetPropertySites: count(/(?:documentElement|\bhtml|\broot\(\))\.style\.setProperty\(/g),
  };
}
function current() {
  const out = {};
  for (const [kind, url] of Object.entries(PAGES)) {
    const r = injected(url);
    out[`${kind}.injectedKB`] = r.kb; out[`${kind}.injectedJsKB`] = r.jsKb; out[`${kind}.repeatedInjections`] = r.repeated; out[`${kind}._detail`] = r;
  }
  Object.assign(out, staticCounts());
  return out;
}

test('match patterns behave like Chrome for the manifest shapes we use', () => {
  assert.ok(matchPattern('https://*.bilibili.com/*', 'https://www.bilibili.com/'));
  assert.ok(matchPattern('https://*.bilibili.com/*', 'https://bilibili.com/x'));
  assert.ok(!matchPattern('https://*.bilibili.com/*', 'https://notbilibili.com/'));
  assert.ok(matchPattern('https://www.bilibili.com/*/video/*', 'https://www.bilibili.com/s/video/BV1'));
  assert.ok(!matchPattern('https://www.bilibili.com/video/*', 'https://www.bilibili.com/'));
  assert.ok(matchPattern('https://search.bilibili.com/*', 'https://search.bilibili.com/all?keyword=x'));
  const home = entriesFor(PAGES.home), video = entriesFor(PAGES.video);
  assert.ok(!home.some(cs => (cs.js || []).includes('src/page-hook.js')), 'the kernel is not injected on the homepage');
  assert.ok(video.some(cs => (cs.js || []).includes('src/page-hook.js')), 'the kernel is injected on video pages');
});

test('static budgets: no regression past the ceilings in scripts/speed/baseline.json', () => {
  const now = current(), budgets = baseline.budgets && baseline.budgets.static;
  assert.ok(budgets && Object.keys(budgets).length >= 8, 'baseline.json carries budgets.static');
  const report = [];
  for (const [name, b] of Object.entries(budgets)) {
    assert.ok(name in now, `${name} is computed by this test`);
    report.push(`${name}: ${now[name]} (ceiling ${b.ceiling}, target ${b.target})`);
    const detail = now[name.split('.')[0] + '._detail'];
    assert.ok(now[name] <= b.ceiling, `${name} = ${now[name]} exceeds its ceiling ${b.ceiling} (target ${b.target})` +
      (detail ? `; ${JSON.stringify(detail)}` : ''));
  }
  console.log('# perf budgets\n# ' + report.join('\n# '));
});

test('baseline.json: measured medians per page kind, causal checks and targets are present', () => {
  for (const [kind, keys] of Object.entries({video: ['responseStart', 'fcp', 'lcp', 'videoRS2', 'hydration', 'btrTabs', 'net.preHyd.seg-ours.kb', 'net.ours500.ours.n', 'api.0to4s.p50'],
    click: ['responseStart', 'videoRS2', 'hydration'], home: ['fcp', 'firstCard', 'hydration', 'btrHomeUi', 'lcp']})) {
    const k = baseline.kinds[kind];
    assert.ok(k && k.n >= 6, `${kind}: baseline runs present`);
    for (const key of keys) assert.ok(k.metrics[key] && Number.isFinite(k.metrics[key].p50), `${kind}.${key} has a p50`);
  }
  // The 2026-12-10 medians the plan quotes (plan/baseline.md) were taken over all 18 direct loads, six of which scrolled
  // to the comments at 3 s; the seed must reproduce them (video-plan18). `video` holds the twelve unscrolled loads that
  // run.py --page video repeats, the scrolled six are video-scroll3s.
  assert.equal(baseline.kinds['video-plan18'].n, 18);
  assert.equal(baseline.kinds['video-plan18'].metrics.videoRS2.p50, 2324);
  assert.equal(baseline.kinds['video-plan18'].metrics.hydration.p50, 2928);
  assert.equal(baseline.kinds.video.n, 12);
  assert.equal(baseline.kinds['video-scroll3s'].n, 6);
  assert.ok(!baseline.kinds.video.metrics.commentThread, 'no scrolled run in kind video');
  assert.equal(baseline.kinds.click.metrics.responseStart.p50, 1056);
  assert.equal(baseline.kinds.home.metrics.fcp.p50, 812);
  for (const id of ['hydrationFollowsFrame', 'ourCssIsStyleCost', 'telemetryContention']) {
    const c = baseline.causal[id];
    assert.ok(c && ['pending', 'answered'].includes(c.status) && c.variant && c.decides, `causal.${id}`);
    if (c.status === 'answered') assert.ok(c.answer && c.evidence, `causal.${id} answered with evidence`);
  }
  for (const t of Object.values(baseline.targets)) assert.ok(t.metric && t.kind && (t.max != null || t.min != null) && t.owner, JSON.stringify(t));
});
