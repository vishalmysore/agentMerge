"""Animated hero for the MLoop article -> docs/images/mloop-hero.gif

    python serve.py 5197
    python scripts/make_hero_gif.py [--base http://localhost:5197/]

Runs the "Clean merge, broken build" sprint as an MLoop in headless Chrome, then replays the steps it
really took one chip at a time (opening the failure feedback and the repair on the way) and saves a GIF.
"""
import io, sys, time
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
args = sys.argv[1:]
BASE = args[args.index("--base") + 1] if "--base" in args else "http://localhost:5197/"
CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe"
OUT = ROOT / "docs" / "images" / "mloop-hero.gif"
W, H, SCALE = 1280, 760, 0.75
frames, durations = [], []


def grab(page, ms):
    png = page.screenshot(clip={"x": 0, "y": 0, "width": W, "height": H})
    im = Image.open(io.BytesIO(png)).convert("RGB")
    frames.append(im.resize((int(W * SCALE), int(H * SCALE)), Image.LANCZOS))
    durations.append(ms)


with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path=CHROME)
    page = b.new_page(viewport={"width": W, "height": H}, device_scale_factor=1)
    page.goto(BASE + "index.html?ml=broken#mloop")
    page.wait_for_selector("#mlRun")
    page.click("#mlRun")
    page.wait_for_selector("#mlDetail .done-box", timeout=120000)
    time.sleep(0.5)
    # Scroll so the diagram, the sprint text and both lanes are in view, then hide the result and replay.
    page.evaluate("""() => {
        const y = document.querySelector('.ml-head').getBoundingClientRect().top + scrollY - 8;
        document.querySelector('header.top').style.display = 'none';
        document.querySelector('nav.tabs').style.display = 'none';
        document.querySelector('#mlSprints').style.display = 'none';
        document.querySelector('#tab-mloop .controls').style.display = 'none';
        window.scrollTo(0, 0);
        document.querySelectorAll('#mlLanes .chip, #mlLanes .chip-sep').forEach(e => e.style.visibility = 'hidden');
        window.__done = document.querySelector('#mlDetail').innerHTML;
        document.querySelector('#mlDetail').innerHTML = '';
    }""")
    banner = """(t) => { let b = document.getElementById('heroBanner');
        if (!b) { b = document.createElement('div'); b.id = 'heroBanner';
          b.style.cssText = 'position:fixed;left:0;right:0;bottom:0;padding:12px 24px;background:#0f172a;color:#fff;font:600 18px system-ui;z-index:9';
          document.body.append(b); }
        b.innerHTML = t; }"""
    page.evaluate(banner, "MLoop Engineering &middot; <span style='color:#93c5fd'>two agents, one repo: Ada renames tax(), Bo still calls it</span>")
    grab(page, 1800)
    chips = page.locator("#mlLanes .chip")
    n = chips.count()
    captions = {
        "gate: tests failed": "Git merges Bo's branch cleanly&hellip; <span style='color:#fca5a5'>and the integration tests fail. main is rolled back.</span>",
        "failure routed back": "The outer loop routes the <span style='color:#fca5a5'>failure text back to Bo</span>",
        "repair:": "Bo's repair fires because the failure matches: <span style='color:#86efac'>call salesTax()</span>",
        "replay on": "Bo replays its work on the new main",
        "gate: merged": None,
    }
    landed = 0
    for i in range(n):
        page.evaluate("""(i) => { const c = document.querySelectorAll('#mlLanes .chip')[i];
            c.style.visibility = 'visible'; const s = c.previousElementSibling;
            if (s && s.classList.contains('chip-sep')) s.style.visibility = 'visible'; }""", i)
        text = chips.nth(i).inner_text()
        hold = 450
        for key, cap in captions.items():
            if text.startswith(key):
                if key == "gate: merged":
                    landed += 1
                    cap = "Ada lands on main" if landed == 1 else "<span style='color:#86efac'>Bo lands. No person needed.</span>"
                page.evaluate(banner, cap)
                hold = 1300
                if key in ("failure routed back", "repair:"):
                    chips.nth(i).click(); time.sleep(0.3)
                    page.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")
                    hold = 2600
                break
        time.sleep(0.15)
        grab(page, hold)
        page.evaluate("() => window.scrollTo(0, 0)")
    page.evaluate("() => { document.querySelector('#mlDetail').innerHTML = window.__done; document.querySelectorAll('#mlLanes .chip').forEach(c => c.classList.remove('sel')); }")
    page.evaluate(banner, "MLoop: inner loops &middot; council &middot; outer loop that routes failures back &nbsp;<span style='color:#93c5fd'>vishalmysore.github.io/agentMerge</span>")
    time.sleep(0.2)
    grab(page, 4000)
    b.close()

frames[0].save(OUT, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True)
print(f"saved {OUT.name}: {len(frames)} frames, {OUT.stat().st_size / 1e6:.2f} MB, {sum(durations) / 1000:.1f} s")
