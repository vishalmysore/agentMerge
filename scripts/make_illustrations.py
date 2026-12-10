"""Illustrations for docs/mloop-article.md -> docs/images/ill-*.png

    python scripts/make_illustrations.py

Renders each scene of scripts/hero/scenes.html (?s=<id>) and the numbers frame of scripts/hero/mloop-hero.html.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
HERO = ROOT / "scripts" / "hero"
OUT = ROOT / "docs" / "images"
CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe"
SCENES = ["define", "problem", "three", "loops", "selffix", "council", "person", "useful"]

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path=CHROME)
    page = b.new_page(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
    for i, s in enumerate(SCENES, 1):
        page.goto((HERO / "scenes.html").as_uri() + f"?s={s}")
        page.wait_for_timeout(150)
        page.screenshot(path=str(OUT / f"ill-{i:02d}-{s}.png"))
        print("saved", f"ill-{i:02d}-{s}.png")
    page.goto((HERO / "mloop-hero.html").as_uri() + "?f=59")
    page.wait_for_timeout(150)
    page.screenshot(path=str(OUT / "ill-09-numbers.png"))
    print("saved ill-09-numbers.png")
    b.close()
