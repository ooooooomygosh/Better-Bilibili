"""Compare time to a rendered recommendation row with a second response held back.

Uses the local homepage fixture, reduced motion and mocked storage. This measures
a specific scheduling delay, not live site loading time. No scrolling is needed.
"""
import argparse
import os
from pathlib import Path
import shutil
import statistics
import subprocess
import tempfile
import types
import zipfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
fixture = ROOT / "extension/tests/browser-slate-home.py"
home = types.ModuleType("home")
home.__file__ = str(fixture)
exec(compile(fixture.read_text().split("\nwith sync_playwright()")[0], str(fixture), "exec"), home.__dict__)

WATCH = """() => {
  const start = performance.now();
  const measure = () => {
    const link = document.querySelector('#btr-flow-feed .btr-batch .feed-card a[href*="/video/"]');
    if (link?.closest('.feed-card').getBoundingClientRect().height)
      requestAnimationFrame(() => {window.rendered = performance.now() - start;});
    else requestAnimationFrame(measure);
  };
  measure();
}"""


def sample(browser, folder, delay, fast):
    home.ROOT = folder
    pending = []
    ctx, page, errors, _ = home.open_home(browser, infinite=True, viewport=(1680, 931), hold_feed=pending)
    try:
        for _ in range(160):
            if len(pending) == 2:
                break
            page.wait_for_timeout(50)
        assert len(pending) == 2, (errors, len(pending))
        page.evaluate(WATCH)
        pending[fast]()
        page.wait_for_timeout(delay)
        pending[1 - fast]()
        page.wait_for_function("window.rendered > 0", timeout=6000)
        assert not errors, errors[:2]
        return round(page.evaluate("window.rendered"), 1)
    finally:
        ctx.close()


def main():
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument("--base", default="b16922c28df04a2c2c68582b7c57fdf245eb1616", help="earlier Git commit")
    options.add_argument("--candidate", type=Path, default=ROOT / "extension")
    options.add_argument("--delay", type=int, default=1200, help="time holding the other response, in ms")
    options.add_argument("--runs", type=int, default=6)
    args = options.parse_args()
    if args.runs < 1 or not 0 <= args.delay <= 4000:
        options.error("use at least one run and a delay between 0 and 4000 ms")
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
        archive = Path(tmp) / "baseline.zip"
        subprocess.run(["git", "archive", "--format=zip", "-o", archive, args.base, "extension/src",
                        "extension/ui", "extension/manifest.json"], cwd=ROOT, check=True)
        with zipfile.ZipFile(archive) as z:
            z.extractall(tmp)
        folders = {"base": Path(tmp) / "extension", "candidate": Path(tmp) / "candidate"}
        for sub in ("src", "ui"):
            shutil.copytree(args.candidate / sub, folders["candidate"] / sub)
        for folder in folders.values():
            (folder / "tests").mkdir()
            shutil.copy(fixture.with_name("browser-shim.js"), folder / "tests")
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"), headless=True,
                                    args=["--mute-audio", "--host-resolver-rules=MAP * ~NOTFOUND"])
        print(f"Browser {browser.version}, delayed response {args.delay} ms", flush=True)
        values = {key: [] for key in folders}
        for i in range(args.runs):
            for key in (reversed(folders) if i % 2 else folders):
                elapsed = sample(browser, folders[key], args.delay, (i // 2) % 2)
                values[key].append(elapsed)
                print(f"{key} {i + 1}: {elapsed} ms", flush=True)
        browser.close()
        for key, series in values.items():
            print(f"{key} median {statistics.median(series):.1f} ms, range {min(series)}–{max(series)} ms")


if __name__ == "__main__":
    main()
