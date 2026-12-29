"""Run after studio_browser.py with the isolated QA engine (18768) and Vite (5280)."""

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

    def ctrl(name):
        return sel('[aria-label="' + name + '"]').first

    def fill(name, value):
        ctrl(name).fill(str(value))
        ctrl(name).press("Enter")
        wait(160)

    def scale():
        return int(ctrl("比例尺分母").input_value())

    try:
        import zipfile

        open_layout()
        click("主地图框")
        click("边框与不透明度")
        ctrl("图框不透明度").press("PageDown")
        ctrl("图框线宽").press("ArrowRight")
        title = sel('[data-decor="title"]')
        title.click()
        ctrl("标题字体").select_option("Times New Roman")
        ctrl("标题斜体").click()
        ctrl("标题字距").press("ArrowRight")
        ctrl("标题行距").press("ArrowRight")
        sel(".carto-format-body textarea").first.fill("Study area\nTemperature")
        sel('[data-decor="north"]').click()
        ctrl("指北针不透明度").press("PageDown")
        ctrl("指北针线宽").press("ArrowRight")
        sel(".carto-field").filter(has_text="磁偏角旋转").locator("input").first.press(
            "PageUp"
        )
        sel('[data-decor="scale"]').click()
        ctrl("比例尺字体").select_option("Arial")
        ctrl("比例尺线宽").press("ArrowRight")
        sel(".carto-ribbon-tab").nth(1).click()
        sel(".carto-ribbon-bar").get_by_text("颜色条", exact=True).click()
        ctrl("颜色条标题").fill("NDVI")
        ctrl("颜色条图层").select_option(index=1)
        sel('[data-decor="bar"]').click()
        ctrl("颜色条字距").press("ArrowRight")
        snap("carto-elements")
        sel(".carto-ribbon-tab").last.click()
        with page.expect_download(timeout=14000) as d:
            click("分层 SVG")
        d.value.save_as(out / "carto-elements.svg")
        root = ET.parse(out / "carto-elements.svg")

        def group(key):
            return root.find('.//{*}g[@data-art="' + key + '"]')

        assert group("north").attrib["opacity"] == "0.9"
        assert any(
            g.attrib.get("transform", "").startswith("rotate(")
            for g in group("north").iter()
        )
        assert any(
            g.attrib.get("opacity") == "0.9"
            and "carto-map-frame" in g.attrib.get("class", "")
            for g in root.iter()
        )
        assert group("colorbar").find(".//{*}linearGradient") is not None
        assert group("scale").find(".//{*}text").attrib["font-family"] == "Arial"
        texts = group("title").findall(".//{*}text")
        assert [n.text for n in texts] == ["Study area", "Temperature"]
        assert float(texts[1].attrib["y"]) > float(texts[0].attrib["y"])
        assert (
            texts[0].attrib["font-style"] == "italic"
            and float(texts[0].attrib["letter-spacing"]) > 0
        )
        print("PASS cartographic typography, color bar, opacity and scale font")
        click("主地图框")
        fill("比例尺分母", 200000)
        click("地图系列与书签")
        ctrl("书签名称").fill("Region A")
        click("保存当前范围")
        click("主地图框")
        fill("比例尺分母", 350000)
        sel(".carto-ribbon-bar").get_by_text("地图系列与书签", exact=True).click()
        ctrl("书签名称").fill("Region B")
        click("保存当前范围")
        wait(500)
        snap("carto-series")
        with page.expect_download(timeout=30000) as d:
            click("导出系列 2 页")
        d.value.save_as(out / "map-series.zip")
        with zipfile.ZipFile(out / "map-series.zip") as z:
            assert z.namelist() == ["001-Region A.svg", "002-Region B.svg"], (
                z.namelist()
            )
            scales = []
            for i, name in enumerate(z.namelist()):
                root = ET.fromstring(z.read(name))
                assert (
                    group("title").find(".//{*}text").text
                    == ["Region A", "Region B"][i]
                )
                scales.append([n.text for n in group("scale").findall(".//{*}text")])
            assert scales[0] != scales[1], scales
        wait(1350)
        click("主地图框")
        assert scale() == 350000, scale()
        open_layout()
        assert (
            sel('[data-decor="north"]').evaluate("el=>getComputedStyle(el).opacity")
            == "0.9"
        )
        assert sel('[data-decor="bar"]').inner_text().startswith("NDVI")
        sel(".carto-ribbon-tab").last.click()
        click("地图系列与书签")
        assert ctrl("系列页面").locator("option").count() == 2
        ctrl("系列页面").select_option(index=0)
        click("定位此页")
        wait(300)
        click("主地图框")
        assert scale() == 200000
        assert not errors, errors
        print("PASS series zip, per page title/scale, bookmark navigation and reload")
    except Exception:
        snap("carto-elements-debug")
        print(errors)
        print(sel("body").inner_text()[-440:])
        raise
    finally:
        browser.close()
