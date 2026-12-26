# Speed harness (WP-0)

Measures BiliThrottle on real Bilibili pages through a Chrome DevTools endpoint, compares runs, and builds variant
extensions for A/B runs and causal checks. The live CDP harness uses the Python standard library. The offline checks below use Playwright.

| File | What it does |
|---|---|
| `run.py` | Drives the pages and writes one JSON per run plus `summary.json` |
| `instrument.js` | Page-side probes, injected at document creation (or as a content script in variant builds) |
| `probes.py` | Interaction probes: quick panel, 换一批, fast scroll, seek, playback, hover, history check |
| `metrics.py` | Turns a run record into flat metrics (also reads the 2026-12-10 baseline records) |
| `aggregate.py` | `summary.json` for a run directory: n / p50 / p90 / min / max per metric, plus rates |
| `compare.py` | Before vs after, both against `baseline.json` |
| `trace.py` | Chrome trace capture: per-script main-thread time (ours vs B站), style/layout totals, GPU tasks |
| `variant.py`, `shims/`, `relaunch.sh` | Variant builds (`nocss`, `delay-frame=500`, `hold-telemetry`, `probe`, `+file`, C8 patches) |
| `baseline.json` | Baseline medians, causal checks, targets per package, static budgets |
| `seed_baseline.py` | Rebuilds the measured part of `baseline.json` from raw baseline runs |
| `perf-guard.py` | Playwright perf guard (owner, 2026-12-11): long tasks, TBT, CLS, extension script time, bar hover/press and AI-mode open latency, per build |
| `selftest.py` | Offline test of all of the above in headless Chrome for Testing with fixtures |
| `../../extension/tests/perf-budget.test.cjs` | Static budgets (`npm test`): injected code per page kind, repeated injections, root-invalidating selectors and writes |

## Offline feed acceptance

Install the development dependencies in the repository root. Set `CHROMIUM_PATH` to a local Edge or
Chromium executable to use that browser. The checks use synthetic Bilibili replies and a temporary profile.

```sh
python3 scripts/speed/feed-bench.py --runs 16 --delay 1200
BTR_SCROLL_FRAMES=1200 BTR_SCROLL_PASSES=6 python3 extension/tests/browser-feed-pressure.py
```

The first alternates the current sources and 4.1.2 (requires that Git history). It holds one of two responses
and times the first visible row after releasing the other. It runs with reduced motion and mocked storage.
The second loads the unpacked extension with animations enabled. It verifies edits, allow lists, full filtering,
recovery, resizing, near-full sync storage and 30,000 rules. Frame gaps, long tasks and retained cards are sampled
while scrolling. JS heap is sampled after forced collection between passes and excludes native and GPU memory.
Use `BTR_PRESSURE_INSTALL=/path/to/unpacked` to run the same checks against a release directory.

## Running

```sh
python3 scripts/speed/run.py --page video,click,home -n 12                  # the acceptance set
python3 scripts/speed/run.py --page video -n 6 --exit-at 10 --playback controls --seek
python3 scripts/speed/run.py --page video -n 3 --hold 60 --exit-at 60       # whole-visit totals, buffer at exit
python3 scripts/speed/run.py --page video -n 3 --trace                      # style/layout/script/GPU from a trace
python3 scripts/speed/run.py --page home -n 6 --quick --refresh 2 --hover 3
python3 scripts/speed/run.py --page scroll -n 6 --scroll 6
python3 scripts/speed/run.py --page click -n 6 --bfcache
python3 scripts/speed/run.py --page prerender -n 10 --spec moderate [--discard 3 --history-probe]
python3 scripts/speed/run.py --page video -n 6 --scroll-comments-at 3000       # like the baseline's scrolled loads
python3 scripts/speed/compare.py scripts/speed/baseline.json scripts/speed/out/<run dir>
```

- `--cdp` (default `http://localhost:9333`) is the browser to drive. The harness attaches only to windows it opens
  itself (`Target.createTarget` with `newWindow`) and closes them after each run. If the browser goes away (another
  process relaunched it) it waits 15 s, reconnects and repeats the run.
- `--ext-dir` names the extension build that browser loaded. A variant build carries `BTR_VARIANT.json`, whose flags
  are recorded in every run; otherwise `--variant` labels the build.
- `--max-loads N` stops before the run that would exceed N page loads. `--gap` (default 4 s) spaces runs out.
- The run stops on HTTP 412 or a `-352` answer from the history check.
- Output goes to `scripts/speed/out/<time>-<pages>/` (ignored by Git): `runs/*.json` and `summary.json`.
- Each run records Chrome's version, the macOS memory-pressure level (1 normal, 2 warn, 4 critical) at its start and
  (prerender) end, free percentage, the number of other tabs, the viewport (`vw`, `viewport`) and `document.hasFocus()`.
  Summaries keep a `byPressure` split (normal / elevated); `compare.py --pressure auto` (default) compares the
  normal-pressure runs when the two sides' mixes differ, and otherwise prints the pooled numbers with a warning and no
  better/WORSE flags. Memory pressure also disables prerendering.
- `--viewport emulate` (default) emulates `--width` × `--height` (1728×1000) with focus, as the baseline did;
  `--viewport window` measures the window as it is. Prerender attempts always run at the window's size (see below).
- `--scroll-comments-at MS` scrolls the comments into view at MS, as the baseline's direct run 2 did. Such runs are
  summarized as their own kind (`video-scroll3s`), because the scroll loads B站's replies and changes everything after it.

Page kinds: `video` (direct load), `click` (homepage, then a card pointed at the video under test, same tab),
`home`, `refresh`, `scroll`, `quick`, `hover` (homepage plus that probe), `seek` (video plus seeks), `bfcache` (click
plus Back), `prerender`. Default videos are the six of the baseline.

## Metrics (per run; aggregate gives p50/p90)

Times are ms from navigation start.

- **Load:** `responseStart`, `fcp`, `lcp` (+ element in the run file), `dcl`, `load`.
- **Video page:** `playerMount` (B站's own MediaSource has two SourceBuffers and its `<video>` is inside
  `.bpx-player-container`, before our kernel attached; otherwise `playerMountAfterAttach`), `playerVideo` (B站's
  `<video>` in its player container), `btrAttach` (our kernel's MediaSource gets its two SourceBuffers), `firstFrame`
  (`requestVideoFrameCallback` presentation time), `videoRS2` (readyState ≥ 2, the baseline's first-frame mark),
  `frameAfterVideoEl` (first frame − `playerVideo`, a fixed anchor defined in every run: what the kernel waits for),
  `frameAfterBiliMse` (first frame − `playerMount`, only in runs where B站's MediaSource came first;
  `mountIsBiliMse` and the summary's `mountIsBiliMseRate` say how often), `hydration` (B站's Vue app hydrated),
  `hydAfterFrame`, `btrHydrated` (`html[data-btr-hydrated]`), `btrTabs`, `biliComments`, `commentThread`, `searchInput`.
- **Homepage:** `firstCard` (first card cover painted in view), `hydration` (Vue 3 app), `btrHomeUi`.
- **Layout shift:** `cls.total`, `cls.ours` (a moved node is ours, or one of our elements that takes room in the flow
  was inserted above it within 150 ms before the shift: in `<body>`, not a style/link/script, a non-empty box, not
  fixed/absolute, its top at or above the moved node's previous top; the run file names the blamed node), `cls.bili`,
  `cls.oursAfterFcp`, `cls.oursAfterHyd`.
- **Input:** `inp.inp` (worst interaction, Event Timing), `inp.hoverMax`.
- **Main thread:** `loaf.blocking`, `loaf.all.forced`, `loaf.script.<host/file>` (LoAF, 0–8 s). Chrome leaves
  extension scripts out of LoAF, so our own cost comes from `--trace`: `trace.ext_total_ms`,
  `trace.script.EXT:<file>`, `trace.style_ms`, `trace.layout_ms`, `trace.preHyd.style_ms`, `trace.gpu_ms`,
  `trace.gpu_p95`. Without tracing, `cpu.{preHyd,w8s,end}.{style,layout,script,task}` come from
  `Performance.getMetrics` sampled every 500 ms.
- **Root writes before hydration:** `root.pre.btr` (`html[data-btr-*]` attribute writes), `root.pre.style` and
  `root.pre.vars` (inline style writes on `<html>` and the custom properties they changed), `root.pre.other` (B站's),
  `root.pre.tasks` (tasks that wrote), `root.pre.writes` = btr + style.
- **Network** (CDP Network log with `Runtime.enable`, so Chrome captures full initiator stacks; without it only the
  innermost frame is kept). A request is ours when, walking out from the innermost frame past our pass-through
  wrappers of the page's fetch/XHR (`nav-gate.js`, `page-hook.js`, `live-hook.js`), the first other frame is an
  extension file; a B站 request made through a wrapper is B站's, a kernel request made from a B站 callback is ours,
  and a send `nav-gate.js` held and replayed is B站's. Each record keeps `own`, the stack depth `nfr` and the
  outermost frame. Older records (one-frame stacks) are re-attributed by `metrics.is_ours`. Classes `document`,
  `seg-ours`, `seg-bili`, `api`, `report` (click/heartbeat/history), `telemetry` (data.bilibili.com,
  cm.bilibili.com), `image`, `bundle`, `font`, `ours-other`, `other`; each as `.n` (requests started in the window)
  and `.kb` (bytes that arrived in it, from `Network.dataReceived` in 50 ms bins, finished or not) in the windows
  `preHyd`, `w8s`, `visit` (everything until the run ends; use `--hold 60` for 0–60 s), and `ours500` = the 500 ms
  after the kernel's first segment request (`net.ours500.at`), with `ours.n`, `ours.hosts` (all our requests) and
  `seg-ours.n`, `seg-ours.hosts` (the kernel's media requests and hosts).
  `api.0to4s.{p50,p90,max}` and `api.0to8s.*` are api.bilibili.com latencies; `api.lateBurst` is the largest number
  of API/telemetry/report requests that took ≥ 1 s and finished within one 300 ms window (`lateBurst10` flags ≥ 10).
  The run file also lists telemetry/report paths per run.
- **Memory:** `mem.jsHeapMB`, `mem.nodes`, `mem.rendererRssMB` (RSS of the renderer whose CPU time grew most during
  the visit; same-site tabs may share it, see `env.otherBiliTabs`).
- **Exit:** with `--exit-at S`, `exit.aheadS` (seconds buffered past the playhead), `exit.segMB` (segment bytes that
  had arrived when the buffer was read, not by the end of the run: `--playback` and `--seek` come later),
  `exit.beyondMB` (segment bytes × ahead / buffered span; bytes the kernel holds unappended make it an
  under-estimate). `exit.bytesAtExit` = 0 marks an older record whose bytes could only be counted to the run's end.
- **Playback:** `--playback controls|hidden` runs 10 s with the control bar kept up (or the mouse away):
  `play.dropped`, `play.frames`, `play.droppedPct`, `play.raf.p50/p95/over50`.
- **Probes:** "painted" = the end of the main-thread rendering update of the frame that first shows the change: the
  change is looked for in each frame's rAF (before that frame paints) and a task posted from there is stamped (it runs
  right after the paint). On a grid swapped inside the click handler this gives one frame (16–18 ms at 60 Hz) and
  agrees with Chrome's Event Timing duration of the click; `quick.frameMs` / `refresh.frameMs` record the display's
  frame interval. `quick.openToPaint` (Alt+T → panel painted), `refresh.pressN.toPaint` (pointerup → new grid
  painted; `pressMs` keeps the pointerdown→pointerup gap), `refresh.toPaint.p50`, `refresh.warm.toPaint.p50` (2nd+
  presses), `refresh.toIdle.p50` (the 换一批 control is not pressed in 往下刷 mode: that would change a setting, so
  the probe records why it skipped), `scroll.skeletonMs` /
  `scroll.skeletonLongest` (skeleton cards in view during a 3 viewport/s wheel scroll) with `scroll.raf.*` and
  `scroll.loaf.*`, `seek.{back,skip,far}.{toSeeked,toFrame,waitingMs}` (−3 s in buffer, +30 s, 55 % of the video),
  `hover.hoverMax`.
- **Back:** `bfcache.hit` per run; the summary has `bfcacheHitRate` and the `notRestoredReasons` of misses.

## Prerender mode

Chrome will not start a prerender while any DevTools session is attached to the tab that triggers it
(`PrerenderingDisabledByDevTools`). A session that attaches once the prerender runs stops neither the prerender nor
its activation (checked on Chrome 159). So each attempt:

0. runs without viewport or focus emulation: both belong to the DevTools session, so the detach in step 2 would drop
   them mid-hover (the grid reflows under the pointer) and the activated page would be measured at another size than
   it was armed at. `vw`/`focus` before and `vwAfter`/`focusAfter` after are recorded; compare with click runs taken
   with `--viewport window`;
1. loads the homepage, points a card at the video, and arms the page: a speculation rule for that URL
   (`--spec moderate` by default: Chrome triggers after ~200 ms of hover; `immediate` rules go in 300 ms later) and,
   from the page itself, a click on the card (or a discard of the rule) after `1.5 + --hold-prerender` s;
2. moves the mouse onto the card and detaches at once, so Chrome triggers with nothing attached;
3. attaches again 1.5 s later and stays: `Preload.enable` replays the attempt's status and reports the rest (Ready,
   Success, or Failure with Chrome's reason, e.g. `MemoryPressureOnTrigger`). Just before the click it reads the
   homepage's long frames and event timings while the prerender ran (same-site prerenders can share the renderer);
4. after the click it reads `activationStart`, the click time and the href actually clicked, the final URL and the
   navigation entry's name and type, paint timings and, when the loaded build has the probe
   (`variant.py --flag probe`), the milestones the prerendered page wrote to `localStorage["BTR.speedProbe"]` (first
   frame, hydration, `prerenderingchange`). Both keys are removed after reading. Without the probe there are no
   first-frame or hydration times for prerendered pages: nothing may be injected into a prerender through DevTools.

Outcomes per attempt: `activated`, `discarded`, a Chrome failure reason, `url-mismatch` (the clicked href is not the
rule's URL, e.g. rewritten with `spm_id_from`: a list rule matches only its exact URL), `ready-not-activated` (Ready,
the URLs matched, no activation and no reason: Chrome reports a cancellation only to the homepage the click replaced,
and an eviction under memory pressure looks the same), `unknown` or `not-triggered`. Statuses for other URLs are kept
in `statusesOther`.
The summary reports outcomes, `prerenderStarted` and `prerenderHitRate` (activated / started and meant to be used).
Metrics: `prerender.clickToActivation`, `prerender.fcpAfterActivation`, `prerender.lcpAfterActivation`,
`prerender.frameAfterActivation`, `prerender.hydAfterActivation`, `prerender.homeLoaf.*`, `prerender.home.*`.
The homepage left open after a discarded attempt hosts `--quick`, `--hover`, `--refresh` and `--scroll` if given,
without another page load.

**History safety probe** (`--history-probe`, with `--discard N`): before and 10 s after each discarded attempt it
reads the account's history list the way B站's history page does (`x/web-interface/history/cursor`, read-only) and
keeps only the entry of the video under test: `history.changed` is true if a never-activated prerender reported a
view, and null (inconclusive) unless both reads answered code 0. The summary's `historyGate` is `pass` only when every
check was conclusive, none changed and at least one was around a prerender that actually started; `fail` on any
change or inconclusive read; `untested` otherwise. Nothing else from the list leaves the page.

## Variant builds and causal checks

```sh
python3 scripts/speed/variant.py --out /tmp/btr-delay --flag delay-frame=500 --flag probe
python3 scripts/speed/variant.py --out /tmp/btr-nocss --flag nocss
python3 scripts/speed/variant.py --out /tmp/btr-tel --flag hold-telemetry=4000
python3 scripts/speed/variant.py --out /tmp/btr-wp2 --patch <plan>/manifest-patches/WP-2.json
python3 scripts/speed/variant.py --out /tmp/btr-x --flag '+src/new-file.js@MAIN,start,https://www.bilibili.com/video/*'
scripts/speed/relaunch.sh --profile <a profile you own> --ext /tmp/btr-delay --port 9444 [--dry-run]
python3 scripts/speed/run.py --cdp http://localhost:9444 --ext-dir /tmp/btr-delay --page video -n 12
```

A variant is a copy of `extension/` (tests and docs left out) with a patched manifest; shims go first, MAIN world,
document_start. `relaunch.sh` restarts the Chrome of the given profile with that build; it closes that profile's
windows, so use it only on a profile you own, never on the shared test browser while others work in it.
`--ext none` relaunches without any extension (`noext`).

| Flag | Shim | Answers |
|---|---|---|
| `delay-frame=MS` | holds each MediaSource MS ms from its own first append (B站's and the kernel's alike), then replays in order; `delay.*` metrics say which were held | Does hydration follow first frame? (`causal.hydrationFollowsFrame`) |
| `nocss` | drops manifest CSS; turns off our document-level `<style>`/`<link>` (our ids, `data-btr-flow-owned`, extension URLs, id-less styles naming `data-btr`/`.btr-`/`#btr`); `nocss.disabled` counts them | Is our CSS the style-recalc cost? (`causal.ourCssIsStyleCost`) |
| `hold-telemetry=MS` | queues data.bilibili.com log sends until hydration or MS, replays in order | Is telemetry contention real? (`causal.telemetryContention`) |
| `probe` | `instrument.js` with localStorage milestones | Prerender mode with full milestones |

Each causal check in `baseline.json` lists the variant, the metrics to compare, n and the decision it settles.
`compare.py` checks a `delay-frame` run before judging it: the kernel's MediaSource must have been held
(`delay.extHeld` = 1) and the first frame must have moved by at least 0.8 × MS; otherwise it prints `INVALID`.
When answered, set `status: "answered"`, `answer` and `evidence` (the two run directories and the compare output).

## Budgets

`baseline.json` → `kinds` holds the 2026-12-10 baseline per page kind: `video` (the 12 unscrolled direct loads,
what `run.py --page video` repeats), `video-scroll3s` (the 6 that scrolled to the comments at 3 s), `video-plan18`
(all 18: the plan's own medians, valid before 3 s), `click`, `home`. `validation` holds the first run.py runs.
`targets` holds every acceptance number of the plan as `{kind, metric, max|min, owner}`;
`budgets.static` holds ceilings checked by `extension/tests/perf-budget.test.cjs` on every `npm test`. A package that
improves a number lowers its ceiling in the same change.

## Self-test

```sh
python3 scripts/speed/selftest.py          # pure, browser, variant, pipelines, runner, prerender
```

Headless Chrome for Testing (from Playwright's cache, or `CHROMIUM_PATH`) and fixture pages served through request
interception or a local server; no network, no Bilibili page.
