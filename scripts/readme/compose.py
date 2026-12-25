#!/usr/bin/env python3
"""compose.py RAW FILM: the shots of shoot.py and the films of record.py, cut, rounded and written to docs/media as WebP."""
import shutil, sys
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]; RAW, FILM, OUT = Path(sys.argv[1]), Path(sys.argv[2]), ROOT / 'docs/media'
# name: (shot, box in CSS pixels or None, width of the picture in pixels)
CUTS = {
    'home': ('home', None, 2000), 'watch': ('watch', None, 2000), 'site': ('site', None, 2000), 'palette': ('palette', None, 2000),
    'report': ('report', (200, 0, 1240, 1130), 1800), 'tools': ('tools', (552, 96, 1030, 646), 956), 'skip': ('skip', (552, 400, 1030, 646), 956), 'limit': ('limit', (420, 110, 1020, 800), 956),
    'read': ('read', None, 2000),  # browser-reader.py with BTR_SHOTS
    'ai': ('ai', (1026, 366, 1380, 773), 956),  # browser-ai-video.py with BTR_AI_PREVIEW, at 2x
    **{f'set-{b}': (f'set-{a}', (70, 0, 1170, 820), 1680) for a, b in (('filter', 'block'), ('clean', 'clean'), ('sponsor', 'sponsor'), ('ai', 'ai'), ('lock', 'lock'), ('save', 'save'))},
}


def framed(im, radius, dark):
    """Round corners and a hairline just inside them: GitHub's own page is the only background."""
    w, h = im.size; mask = Image.new('L', (w * 2, h * 2), 0); ImageDraw.Draw(mask).rounded_rectangle((0, 0, w * 2 - 1, h * 2 - 1), radius * 2, 255)
    line = Image.new('RGBA', (w * 2, h * 2), (0, 0, 0, 0)); ImageDraw.Draw(line).rounded_rectangle((1, 1, w * 2 - 2, h * 2 - 2), radius * 2 - 1, outline=(255, 255, 255, 40) if dark else (0, 0, 0, 34), width=4)
    out = Image.alpha_composite(im.convert('RGBA'), line.resize((w, h), Image.LANCZOS)); out.putalpha(mask.resize((w, h), Image.LANCZOS)); return out


for name, (shot, box, width) in CUTS.items():
    for theme in ('light', 'dark'):
        im = Image.open(RAW / f'{shot}-{theme}.png').convert('RGB')
        if box: im = im.crop(tuple(v * 2 for v in box))
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
        framed(im, 24, theme == 'dark').save(OUT / f'{name}-{theme}.webp', quality=88, method=6)
for f in FILM.glob('motion-*.webp'): shutil.copy(f, OUT)
# The quick panel by itself, for 新手引导 and the guide inside the extension.
for theme, to in (('light', 'quick-panel.webp'), ('dark', 'quick-panel-dark.webp')):
    im = Image.open(RAW / f'quick-panel-{theme}.png').convert('RGB'); im.resize((720, round(im.height * 720 / im.width)), Image.LANCZOS).save(ROOT / 'extension/ui/img' / to, quality=86, method=6)
    print(to, im.size)
