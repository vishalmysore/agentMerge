"""Screenshots for the README and article -> docs/images/*.png

    python serve.py 5197
    python scripts/capture_screenshots.py [--base http://localhost:5197/] [--live]

Without --live it uses the recorded Laya answers. With --live it also loads Laya in the page (278 MB from
Hugging Face, cached in C:/wspchrome/agentmerge) and asks it about a hunk that was never recorded.
"""
import sys, time
sys.stdout.reconfigure(encoding="utf-8")
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
args = sys.argv[1:]
opt = lambda k, d=None: args[args.index(k) + 1] if k in args else d
BASE = opt("--base", "http://localhost:5197/")
CHROME = opt("--chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe")
LIVE = "--live" in args or "--live-only" in args
LIVE_ONLY = "--live-only" in args
MLOOP_ONLY = "--mloop-only" in args
OUT = ROOT / "docs" / "images"
OUT.mkdir(parents=True, exist_ok=True)


def shot(page, name, selector=None, full=False, loc=None):
    path = OUT / f"{name}.png"
    if loc is not None:
        loc.screenshot(path=str(path))
    elif selector:
        page.locator(selector).first.screenshot(path=str(path))
    else:
        page.screenshot(path=str(path), full_page=full)
    print("saved", path.name, flush=True)


def run_sprint(page, sid, autopilot=True):
    page.goto(BASE + f"index.html?sprint={sid}" + ("&autopilot=1" if autopilot else ""))
    page.wait_for_selector("#run")
    page.click("#run")
    if autopilot:
        page.wait_for_selector(".done-box", timeout=60000)
        time.sleep(0.8)


def land(page, agent, status=None):
    loc = page.locator("article.land", has=page.locator(".land-head", has_text=f"agent/{agent.lower()}"))
    if status:
        loc = loc.filter(has=page.locator(f".pill[data-s='{status}']"))
    return loc.first


def fm(page, land_loc, path):
    return land_loc.locator(".fm").filter(has=page.locator(".fm-path code", has_text=path)).first


def top(page, loc):
    page.evaluate("(y) => window.scrollTo(0, y)", loc.evaluate("(e) => e.getBoundingClientRect().top + scrollY - 10"))
    time.sleep(0.3)


with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(
        "C:/wspchrome/agentmerge", headless=True, executable_path=CHROME,
        viewport={"width": 1500, "height": 1000}, device_scale_factor=1,
        args=["--enable-unsafe-webgpu", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"])
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    page.on("pageerror", lambda e: print("PAGE ERROR:", e, flush=True))

    def ml(sid):
        page.goto(BASE + f"index.html?ml={sid}#mloop"); page.wait_for_selector("#mlRun")
        page.click("#mlRun"); page.wait_for_selector("#mlDetail .done-box", timeout=120000); time.sleep(0.5)

    def chip(text):
        page.locator("#mlLanes .chip", has_text=text).first.click(); time.sleep(0.4)

    if MLOOP_ONLY:
        ml("broken")
        page.evaluate("window.scrollTo(0, 0)"); time.sleep(0.3)
        shot(page, "16-mloop-overview")
        shot(page, "17-mloop-broken-lanes", selector="#mlLanes")
        chip("failure routed back")
        shot(page, "18-mloop-feedback", selector="#mlDetail")
        chip("repair:")
        shot(page, "19-mloop-repair", selector="#mlDetail")
        ml("selffix")
        shot(page, "20-mloop-selffix-lanes", selector="#mlLanes")
        page.locator("#mlLanes .chip", has_text="tests \u2717").first.click(); time.sleep(0.4)
        shot(page, "21-mloop-selffix-tests", selector="#mlDetail")
        ml("council")
        shot(page, "22-mloop-council-lanes", selector="#mlLanes")
        chip("council veto")
        shot(page, "23-mloop-council-veto", selector="#mlDetail")
        page.click("#mlCompare"); page.wait_for_selector("#mlCompareOut table.cmp", timeout=300000); time.sleep(0.4)
        shot(page, "24-mloop-compare", selector="#mlCompareOut")
        ctx.close(); sys.exit(0)

    if LIVE_ONLY:
        page.goto(BASE + "index.html#own"); page.wait_for_selector("#ownGo")
    else:
      run_sprint(page, "features")
      page.evaluate("window.scrollTo(0, 0)"); time.sleep(0.3)
      shot(page, "01-overview")
      cy = land(page, "Cy")
      shot(page, "02-features-rebase", loc=cy.locator(".hunk").nth(1))
      shot(page, "03-features-changelog", loc=cy.locator(".hunk").first)

      run_sprint(page, "taxrate", autopilot=False)
      page.wait_for_selector(".person-card:not(.done)", timeout=60000)
      time.sleep(0.8)
      shot(page, "04-taxrate-your-call", loc=land(page, "Bo"))
      page.click(".person-card .apply")
      page.wait_for_selector(".done-box", timeout=60000)

      run_sprint(page, "dupe")
      shot(page, "05-dupe-keep-main", loc=fm(page, land(page, "Bo"), "src/pricing.js"))

      run_sprint(page, "broken")
      shot(page, "06-broken-rollback", loc=land(page, "Bo"))
      top(page, page.locator("#tab-sprint .grid"))
      shot(page, "07-broken-overview")

      run_sprint(page, "config")
      shot(page, "08-config-json", loc=fm(page, land(page, "Cy", "wait"), "config.json"))
      shot(page, "09-repo-panel", selector=".col.repo")

      page.click(".tabs button[data-tab=eval]"); time.sleep(0.5)
      shot(page, "10-evaluate")
      page.select_option("#evalShow", "wrong"); time.sleep(0.3)
      shot(page, "11-evaluate-misses", selector="#evalTable")
      page.select_option("#evalShow", "all")

      page.click(".tabs button[data-tab=own]"); page.click("#ownGo"); time.sleep(0.6)
      shot(page, "12-own-recorded", selector="#tab-own")

    if LIVE:
        page.click("#loadModel")
        page.wait_for_selector("#modelBadge.live", timeout=900000)
        print("model:", page.inner_text("#modelText"), flush=True)
        page.fill("#ownPath", "src/checkout.js")
        page.fill("#ownMainTask", "Require a phone number at checkout")
        page.fill("#ownAgentTask", "Make the phone number optional at checkout")
        page.fill("#ownBase", "  phone: { required: false },")
        page.fill("#ownMain", "  phone: { required: true },")
        page.fill("#ownAgent", "  phone: { required: false, hint: \"optional\" },")
        page.click("#ownGo")
        page.wait_for_selector("#ownOut .badge.live", timeout=120000)
        time.sleep(0.4)
        shot(page, "13-own-live", selector="#tab-own")
        # no page.goto from here on: a reload would drop the loaded model
        page.click(".tabs button[data-tab=sprint]")
        page.click("#sprints button[data-i='0']")
        page.check("#autopilot")
        page.click("#run")
        page.wait_for_selector(".done-box", timeout=300000); time.sleep(0.8)
        shot(page, "14-features-live", loc=land(page, "Cy").locator(".hunk").first)
        page.click(".tabs button[data-tab=eval]")
        page.click("#evalLive")
        page.wait_for_selector("#evalSummary .badge.live", timeout=900000); time.sleep(0.5)
        print("live eval:", page.inner_text("#evalSummary").replace("\n", " | "), flush=True)
        shot(page, "15-evaluate-live", selector="#evalSummary")
    ctx.close()
