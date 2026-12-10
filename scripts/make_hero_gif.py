"""Illustrated, animated hero for the MLoop article -> docs/images/mloop-hero.gif

    python scripts/make_hero_gif.py

Renders scripts/hero/mloop-hero.html frame by frame (window.setF) in headless Chrome and saves a GIF.
The story and the numbers match the "Clean merge, broken build" sprint and the Compare table on the MLoop tab.
"""
import io
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PAGE = (ROOT / "scripts" / "hero" / "mloop-hero.html").as_uri()
OUT = ROOT / "docs" / "images" / "mloop-hero.gif"
CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe"

DOTS = 90  # ms per frame while a dotted path draws or bars grow
TIMELINE = (
    [(0, 1800), (1, 1800)] + [(f, DOTS) for f in range(2, 10)] + [(10, 800)]
    + [(f, DOTS) for f in range(11, 19)] + [(19, 600), (20, 1800), (21, 1300), (22, 900)]
    + [(f, DOTS) for f in range(23, 31)] + [(31, 1900), (32, 900)]
    + [(f, DOTS) for f in range(33, 41)] + [(41, 1100), (42, 3000)]
    + [(50, 1000)] + [(f, DOTS) for f in range(51, 59)] + [(59, 4500)]
)

frames, durations = [], []
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path=CHROME)
    page = b.new_page(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
    page.goto(PAGE)
    page.wait_for_function("typeof window.setF === 'function'")
    for f, ms in TIMELINE:
        page.evaluate(f"setF({f})")
        im = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
        frames.append(im.quantize(colors=255, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE))
        durations.append(ms)
    b.close()

frames[0].save(OUT, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True, disposal=1)
print(f"saved {OUT.name}: {len(frames)} frames, {OUT.stat().st_size / 1e6:.2f} MB, {sum(durations) / 1000:.1f} s")
