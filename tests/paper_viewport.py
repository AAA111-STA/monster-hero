"""Browser test for responsive paper sizing on the isolated QA engine."""

import json
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import urlopen
from xml.etree import ElementTree as ET

from playwright.sync_api import sync_playwright

out = Path("build/qa/studio-audit")
base = "http://127.0.0.1:18768"
assert (
    Path(json.load(urlopen(base + "/workspace"))["path"])
    .resolve()
    .is_relative_to((out / "isolated").resolve())
)


def state():
    return json.load(urlopen(base + "/project"))


initial = state()
assert len(initial["layers"]) >= 2, "Run tests/studio_browser.py first."
initial["ui"]["studios"].pop("cartography", None)
initial["ui"]["studios"].pop("figures", None)
first = True


def intercept(route):
    global first
    u = urlparse(route.request.url)
    if u.port == 5280:
        return route.continue_()
    if u.port == 18765:
        if first and u.path == "/project" and route.request.method == "GET":
            first = False
            return route.fulfill(
                json=initial, headers={"Access-Control-Allow-Origin": "*"}
            )
        return route.continue_(url=route.request.url.replace(":18765/", ":18768/"))
    return route.abort()


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="msedge", args=["--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    errors = []
    page.on("pageerror", lambda exc: errors.append(exc.stack[:420]))
    page.on("dialog", lambda d: d.accept())
    page.route("**/*", intercept)
    page.add_init_script("window.__GIS_SKIP_SPLASH__=true")
    page.set_default_timeout(6500)
    sel = page.locator
    wait = page.wait_for_timeout

    def snap(name):
        page.screenshot(path=out / (name + ".png"))

    def open_layout():
        page.goto("http://127.0.0.1:5280/", wait_until="domcontentloaded")
        sel('[title^="SCI 制图布局"]').first.wait_for()
        wait(1200)
        sel('[title^="SCI 制图布局"]').first.click()
        sel(".carto-paper-sheet").wait_for()
        wait(1000)

    def click(label):
        page.get_by_text(label, exact=True).first.click()

    def view(studio, fit=False):
        wait(320)
        carto = studio == "map"
        dims = sel(".carto-pasteboard-scroll" if carto else ".fig-paste").evaluate("""(el)=>{
          const sheet=el.querySelector('.carto-paper-sheet,.fig-paper').getBoundingClientRect();
          const box=el.getBoundingClientRect();
          const rs=el.closest('[data-paper-view]');
          const css=getComputedStyle(rs);
          return [el.clientWidth,el.clientHeight,sheet.width,sheet.height,sheet.x-box.x,sheet.y-box.y,
            parseFloat(css.getPropertyValue('--sheet-x')),parseFloat(css.getPropertyValue('--sheet-y')),
            el.scrollWidth,el.scrollHeight]
        }""")
        w, h, pw, ph, x, y, u, v, sw, sh = dims
        print(studio, "fit" if fit else "fill", [round(n, 1) for n in dims], flush=True)
        assert abs(pw / ph - 178 / (120 if carto else 132)) < 0.001
        assert abs(x - u) < 1.5 and abs(y - v) < 1.5
        if fit:
            assert pw <= w and ph <= h and x >= 0 and y >= 0
        else:
            assert pw > w - 1 and ph > h - 1 and (abs(w - pw) < 1 or abs(h - ph) < 1)
            assert abs(x - (w - pw) / 2) < 1.5 and abs(y - (h - ph) / 2) < 1.5
            assert abs(sw - max(w, pw)) <= 2 and abs(sh - max(h, ph)) <= 2
        assert not errors, errors

    def north_alignment():
        north = sel('[data-decor="north"]')
        label = north.locator(".carto-north-n").bounding_box()
        arrow = north.locator("svg").bounding_box()
        assert (
            abs(label["x"] + label["width"] / 2 - arrow["x"] - arrow["width"] / 2) < 0.5
        )
        assert (
            north.locator("[data-north-rotation]").get_attribute("data-north-rotation")
            == "0"
        )
        sel(".carto-ribbon-tab").last.click()
        wait(450)
        with page.expect_download(timeout=16000) as download:
            click("分层 SVG")
        svg = out / "viewport-map.svg"
        download.value.save_as(svg)
        root = ET.parse(svg).getroot()
        assert (root.get("width"), root.get("height")) == ("178mm", "120mm")
        group = root.find('.//{*}g[@data-art="north"]')
        text = group.find(".//{*}text")
        graphic = group.find(".//{*}svg")
        assert text.get("text-anchor") == "middle"
        assert (
            abs(
                float(text.get("x"))
                - float(graphic.get("x"))
                - float(graphic.get("width")) / 2
            )
            < 0.2
        )
        outline = graphic.find('.//{*}g[@data-needle="split"]/{*}polygon[@fill="none"]')
        tip, right, notch, left = [
            tuple(map(float, p.split(","))) for p in outline.get("points").split()
        ]
        assert (
            tip[0]
            == notch[0]
            == (left[0] + right[0]) / 2
            == float(graphic.get("viewBox").split()[2]) / 2
        )
        assert left[1] == right[1] and outline.get("stroke-linejoin") == "round"
        print("PASS north arrow and N alignment in preview and layered SVG")
        sel(".carto-ribbon-tab").first.click()
        wait(300)

    try:
        open_layout()
        north_alignment()
        for name in ["map", "figure"]:
            if name == "figure":
                click("分析图排版")
            sel(".paper-modes button[aria-pressed=true]").wait_for()
            assert sel(".paper-modes button[aria-pressed=true]").inner_text() == "铺满"
            for w, h in [(1280, 720), (1670, 960), (1170, 886)]:
                page.set_viewport_size({"width": w, "height": h})
                view(name)
                snap("viewport-" + name + "-" + str(w))
                stage = sel(
                    ".carto-pasteboard-scroll" if name == "map" else ".fig-paste"
                )
                stage.evaluate("el=>el.scrollTo(0,0)")
                wait(120)
                offsets = stage.evaluate("""el=>{
                    const style=getComputedStyle(el.closest('[data-paper-view]'))
                    return ['--sheet-x','--sheet-y'].map(k=>parseFloat(style.getPropertyValue(k)))
                }""")
                assert all(abs(v) < 1.5 for v in offsets), offsets
                click("整页")
                view(name, True)
                click("铺满")
            if name == "map":
                sel('[title^="显示/隐藏 左侧"]').click()
                view(name)
                sel('[title^="显示/隐藏 右侧"]').click()
                view(name)
            page.keyboard.press("Control+0")
            view(name, True)
            click("铺满")
            view(name)
        print("PASS default fill, full page, rulers, window and sidebar resize")
    except Exception:
        snap("viewport-error")
        print(errors)
        raise
    finally:
        browser.close()
