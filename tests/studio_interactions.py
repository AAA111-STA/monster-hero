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
    page.set_default_timeout(9000)
    page.set_default_navigation_timeout(35000)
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

    def drag(handle, dx, dy):
        box = handle.bounding_box()
        x = box["x"] + box["width"] / 2
        y = box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=6)
        page.mouse.up()
        wait(250)

    def export(label, filename):
        wait(450)
        with page.expect_download(timeout=23000) as dl:
            click(label)
        dl.value.save_as(out / filename)

    def field(name, text):
        ctrl(name).fill(text)
        ctrl(name).press("Enter")
        wait(180)

    def resize(el, handles):
        assert handles.count() == 8, handles.count()
        for c, dx, dy in [("w", 11, 8), ("e", 17, 9), ("n", 9, 8), ("s", 10, 15)]:
            before = el.bounding_box()
            drag(handles.locator('xpath=self::*[@data-handle="' + c + '"]'), dx, dy)
            after = el.bounding_box()
            actual = [
                round(after[k] - before[k], 1) for k in ("x", "y", "width", "height")
            ]
            expected = {
                "w": [dx, 0, -dx, 0],
                "e": [0, 0, dx, 0],
                "n": [0, dy, 0, -dy],
                "s": [0, 0, 0, dy],
            }[c]
            assert all(abs(x - y) < 1.4 for x, y in zip(actual, expected)), (
                c,
                actual,
                expected,
            )
        print("PASS four independent edge handles")

    try:
        open_layout()
        click("整页")
        click("主地图框")
        frame = sel(".carto-neatline-outer")
        resize(frame, frame.locator("[data-handle]"))

        def grid(ticks, lines):
            assert bool(sel(".grat-axis").count()) == ticks
            assert bool(sel(".grat-grid-lines").count()) == lines

        grid(True, True)
        labels = page.get_by_role("checkbox", name="经纬度标注")
        lines = page.get_by_role("checkbox", name="图内网格线")
        lines.uncheck()
        grid(True, False)
        labels.uncheck()
        grid(False, False)
        lines.check()
        grid(False, True)
        labels.check()
        grid(True, True)
        lines.uncheck()
        print("PASS independent graticule toggles")
        sel(".grat-axis b").first.click()
        ctrl("坐标标注字体").select_option("Cambria")
        field("坐标标注字号", "10.5")
        assert (
            sel(".grat-axis b").first.evaluate("e=>getComputedStyle(e).fontSize")
            == "10.5px"
        )
        sel(".grid-appearance select").first.select_option("dashdot")
        click("度分秒")
        click("四边")
        assert "″" in sel(".grat-right").inner_text()
        assert (
            sel(".grat-grid-lines g").first.get_attribute("stroke-dasharray")
            == "7 3 1 3"
        )
        page.get_by_label("纬度竖排").check()
        assert (
            sel(".grat-right b").first.bounding_box()["x"]
            > sel(".grat-left b").first.bounding_box()["x"] + 250
        )
        snap("grid-appearance")
        lines.uncheck()
        click("上下左")
        click("十进制度")
        sel('[data-decor="north"]').click()
        page.keyboard.press("Delete")
        assert not sel('[data-decor="north"]').count()
        page.keyboard.press("Control+z")
        sel('[data-decor="north"]').wait_for()
        print("PASS label appearance, grid, delete and undo")
        legend = sel('[data-decor="legend"]')
        heading = legend.locator(".legend-label").first
        heading.dblclick()
        field("编辑图例文字", "Key")
        assert heading.inner_text() == "Key"
        item = legend.locator(".legend-label").nth(1)
        original = item.inner_text()
        item.dblclick()
        ctrl("编辑图例文字").fill("discard")
        ctrl("编辑图例文字").press("Escape")
        assert item.inner_text() == original
        item.dblclick()
        field("编辑图例文字", "Study area")
        assert item.inner_text() == "Study area"
        assert ctrl("图例文字字体").locator("option").count() > 30
        ctrl("图例文字字体").select_option("Garamond")
        field("图例文字字号", "13.25")
        assert "Garamond" in item.evaluate("e=>getComputedStyle(e).fontFamily")
        assert item.evaluate("e=>getComputedStyle(e).fontSize") == "13.25px"
        snap("studio-legend")
        assert legend.locator("[data-handle]").count() == 8
        start = legend.bounding_box()
        drag(legend.locator('[data-handle="w"]'), -18, 0)
        assert abs(legend.bounding_box()["width"] - start["width"] - 18) < 1
        wait(1200)
        open_layout()
        click("整页")
        grid(True, False)
        assert item.inner_text() == "Study area" and heading.inner_text() == "Key"
        print("PASS legend editing, cancel, styles, side handles and reload")
        click("布局页面")
        snap("journal-choices")
        sel(".carto-style-card").filter(has_text="双栏").first.click()
        wait(750)
        assert sel('[data-paper-view="fill"]').count() == 1
        click("整页")
        wait(240)
        snap("journal-nature")
        sel(".carto-ribbon-tab").last.click()
        export("分层 SVG", "nature-check.svg")
        root = ET.parse(out / "nature-check.svg").getroot()
        assert root.attrib["width"] == "183mm" and root.attrib["height"] == "132mm"
        assert root[0].attrib["fill"].lower() in ("#ffffff", "white")
        assert root.find('.//{*}g[@data-art="title"]') is None
        assert root.find('.//{*}g[@class="grat-grid-lines"]') is None
        assert "Study area" in "".join(root.itertext())
        click("布局页面")
        sel(".carto-style-card").filter(has_text="正文栏").first.click()
        wait(750)
        assert sel('[data-paper-view="fill"]').count() == 1
        snap("journal-fill")
        click("整页")
        wait(240)
        snap("journal-plos")
        export("TIFF", "plos-check.tif")
        print("PASS Nature vector, PLOS TIFF")
        click("布局页面")
        sel(".study-options button").first.click()
        wait(700)
        assert sel(".cf-independent").count() == 2
        snap("study-locator")
        sel(".cf-independent").first.click()
        page.keyboard.press("Delete")
        assert sel(".cf-independent").count() == 1
        page.keyboard.press("Control+z")
        wait(400)
        assert sel(".cf-independent").count() == 2
        print("PASS study template and frame delete/undo")
        click("分析图排版")
        sel(".fig-studio").wait_for()
        click("整页")
        svg = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 240"><g data-art="legend"><rect x="18" y="20" width="66" height="30" fill="#2030aa"/><text x="105" y="46" font-size="24" fill="#000000">Elevation</text></g><g data-art="geom"><rect x="80" y="90" width="160" height="120" fill="#0000ff"/><line x1="20" x2="350" y1="60" y2="60" stroke="#000" stroke-width="3"/></g></svg>'
        sel(".fig-studio input[type=file]").set_input_files(
            {"name": "nested.svg", "mimeType": "image/svg+xml", "buffer": svg}
        )
        wait(600)
        obj = sel(".fig-board [data-piece]").first
        img = obj.locator("image")

        def hit(x, y, dbl=False):
            r = img.bounding_box()
            page.mouse.click(
                r["x"] + r["width"] * x / 400,
                r["y"] + r["height"] * y / 240,
                click_count=2 if dbl else 1,
            )
            wait(160)

        hit(42, 35)
        assert ctrl("图内组件").input_value().startswith("rect-"), ctrl(
            "图内组件"
        ).input_value()
        page.keyboard.press("Delete")
        assert obj.count() == 1
        assert "#2030aa" not in img.evaluate(
            "el=>decodeURIComponent(el.getAttribute('href'))"
        )
        page.keyboard.press("Control+z")
        wait(200)
        assert "#2030aa" in img.evaluate(
            "el=>decodeURIComponent(el.getAttribute('href'))"
        )
        hit(42, 35)
        ctrl("矩形填充色").fill("#227755")
        hit(190, 60)
        assert ctrl("图内组件").input_value().startswith("line-")
        ctrl("线条线宽").press("ArrowRight")
        hit(132, 35, True)
        field("图内原位改字", "Rainfall")
        ctrl("文字字体").select_option("Cambria")
        field("文字字号", "21.75")
        snap("studio-component")
        assert ctrl("所选组件文字").input_value() == "Rainfall"
        resize(obj, sel(".fig-board [data-handle]"))
        assert page.get_by_role("checkbox", name="拉伸图件以填满图框").is_checked()
        export("导出图版", "studio-component.svg")
        root = ET.parse(out / "studio-component.svg").getroot()
        group = root.find('.//{*}g[@data-art="legend"]')
        assert group.find(".//{*}rect").get("fill") == "#227755"
        label = group.find(".//{*}text")
        assert (
            label.text == "Rainfall"
            and label.get("font-family") == "Cambria"
            and label.get("font-size") == "21.75"
        ), label.attrib
        assert root.find(".//{*}svg").get("preserveAspectRatio") == "none"
        assert root[0].get("fill") == "white"
        assert not errors, errors
        print("PASS editing grouped SVG members and in-place text, stretch and export")
    except Exception:
        snap("interactions-error")
        print(errors)
        print(sel("body").inner_text()[-330:])
        raise
    finally:
        browser.close()
