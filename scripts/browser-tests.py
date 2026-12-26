#!/usr/bin/env python3
"""Run the release browser gate using Playwright's bundled Chromium on every OS."""
import os
from pathlib import Path
import subprocess
import sys
import shutil
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
with sync_playwright() as p:
    executable = p.chromium.executable_path
# The extension adds speculation rules (src/speculate.js). Chrome's prefetches bypass Playwright routing, so every
# fixture browser runs offline: only localhost resolves. On POSIX a small wrapper adds the switch to every launch.
if os.name == 'posix':
    import tempfile
    wrapper = Path(tempfile.mkdtemp(prefix='btr-chrome-')) / 'chrome'
    wrapper.write_text(f'#!/bin/sh\nexec "{executable}" "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1" --mute-audio "$@"\n')
    wrapper.chmod(0o755)
    executable = str(wrapper)
env = {**os.environ, 'CHROMIUM_PATH': executable}
SUITES = [
    'browser-upstream.py',
    'browser-experience.py',
    'browser-report.py',
    'engine-browser.py',
    'engine-slowstart.py',
    'browser-sponsorblock-fixture.py',
    'browser-preview-settings.py',
    'browser-tweaks.py',
    'browser-ai-feed.py',
    'browser-ai-video.py',
    'browser-ai-settings.py',
    'browser-studio.py',
    'browser-slate-home.py',
    'browser-home-steady.py',
    'browser-infinite.py',
    'browser-feed-pressure.py',
    'browser-slate-watch.py',
    'browser-slate-experience.py',
    'browser-nav.py',
    'engine-startup.py',
    'media-smoke.py',
    'browser-tab-saver.py',
    'browser-universal.py',
    'browser-vp.py',
    'browser-save.py',
    'browser-save-x.py',
    'browser-web.py',
    'browser-reader.py',
]
failed = []
for name in SUITES:
    print(f'Running {name}', flush=True)
    # One failure does not hide the next: a round of CI takes twenty minutes.
    if subprocess.run([sys.executable, str(ROOT / 'extension/tests' / name)], cwd=ROOT, env=env).returncode:
        print(f'FAILED {name}', flush=True); failed.append(name)
    # Upload only results produced by this run, never historical JSON checked into Git.
    if os.environ.get('BROWSER_RESULTS_DIR'):
        output = Path(os.environ['BROWSER_RESULTS_DIR']); output.mkdir(parents=True, exist_ok=True)
        result = ROOT / 'extension/tests' / name.replace('.py', '-results.json')
        if result.is_file():
            shutil.copy2(result, output / result.name)
if failed:
    sys.exit(f'{len(failed)} of {len(SUITES)} suites failed: ' + ', '.join(failed))
