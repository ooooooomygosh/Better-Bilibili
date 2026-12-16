"""Compare offline media CPU paths. Each sample is mean ms per call in a warmed batch."""

import argparse
import json
import math
from pathlib import Path
from statistics import median
import subprocess

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ["range-core", "flow-policy", "cdn-resolver", "idm-downloader", "ai-core"]


def setup(page, revision):
    for name in SOURCES:
        path = f"extension/src/{name}.js"
        source = (
            subprocess.check_output(["git", "show", f"{revision}:{path}"], cwd=ROOT, text=True)
            if revision else (ROOT / path).read_text()
        )
        page.add_script_tag(content=source)
    return page.evaluate(Path(__file__).with_suffix(".js").read_text())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    parser.add_argument("--rounds", type=int, default=21)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.rounds < 3:
        parser.error("Choose at least three rounds.")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, channel="chromium")
        context = browser.new_context(offline=True)
        pages = [context.new_page(), context.new_page()]
        names = setup(pages[0], args.base)
        if setup(pages[1], None) != names:
            raise ValueError("Different benchmark cases")
        buffers = [page.evaluate("validate()") for page in pages]
        report = {"base": args.base, "chromium": browser.version, "directBufferBytes": buffers, "ms": {}}
        print("Direct allocations (bytes, old/new)", buffers)
        print("               p50 / p95 ms before -> after")
        for name in names:
            samples = [[], []]
            for i in range(args.rounds + 3):
                for index in (i % 2, 1 - i % 2):
                    value = pages[index].evaluate("name => measure(name)", name)
                    if i >= 3:
                        samples[index].append(value)
            before, after = [median(group) for group in samples]
            p95, q95 = [sorted(group)[math.ceil(args.rounds * 0.95) - 1] for group in samples]
            print(f"{name:10} {before:.7f} / {p95:.7f} -> {after:.7f} / {q95:.7f}  {before / after:.2f}x", flush=True)
            report["ms"][name] = {"before": samples[0], "after": samples[1]}
        browser.close()
        args.out.write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
