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

    def drag(px, py, dx, dy):
        page.mouse.move(px, py)
        page.mouse.down()
        page.mouse.move(px + dx, py + dy, steps=10)
        page.mouse.up()
        wait(400)

    def indicator():
        return sel(".cf-extent rect").first.evaluate(
            "e=>[e.x.baseVal.value,e.y.baseVal.value,e.width.baseVal.value,e.height.baseVal.value]"
        )

    def snapshot():
        wait(1150)
        return state()["ui"]["studios"]["cartography"]

    try:
        open_layout()
        click("主地图框")
        fill("比例尺分母", "1:200,000")
        assert scale() == 200000, scale()
        click("撤销")
        wait(200)
        assert scale() != 200000, scale()
        click("重做")
        wait(200)
        assert scale() == 200000, scale()
        fill("图框宽", 109.5)
        fill("图框高", 85)
        fill("图框X", 18)
        fill("图框Y", 17)
        ctrl("地图框约束").select_option("scale")
        paper = sel(".carto-paper-sheet").bounding_box()
        mm = paper["width"] / 178
        main = sel(".carto-neatline-outer").bounding_box()
        assert (
            abs(main["width"] / mm - 109.5) < 0.05
            and abs((main["x"] - paper["x"]) / mm - 18) < 0.05
        )
        click("主地图框")
        page.keyboard.press("ArrowRight")
        wait(150)
        assert float(ctrl("图框X").input_value()) == 18.5
        click("插入地图框")
        drag(paper["x"] + 84 * mm, paper["y"] + 20 * mm, 40 * mm, 32 * mm)
        sel(".cf-independent").wait_for()
        ctrl("地图框名称").fill("区位图")
        fill("比例尺分母", 900000)
        assert scale() == 900000, scale()
        assert ctrl("范围指示器").input_value() == "main"
        sel(".cf-layer input").last.uncheck()
        sel(".cf-inspector").evaluate("e=>e.parentElement.scrollTop=0")
        wait(800)
        before = indicator()
        snap("frame-inspector")
        click("主地图框")
        assert scale() == 200000 and ctrl("比例尺分母").is_disabled()
        sel(".cf-inspector").get_by_text("激活地图框", exact=True).click()
        drag(main["x"] + main["width"] * 0.4, main["y"] + main["height"] * 0.58, 30, 38)
        page.mouse.wheel(0, -500)
        wait(600)
        page.keyboard.press("Escape")
        assert scale() == 200000, scale()
        after = indicator()
        assert abs(before[0] - after[0]) > 1 and abs(before[1] - after[1]) > 1, (
            before,
            after,
        )
        click("区位图")
        assert scale() == 900000
        snap("frame-page")
        draft = snapshot()
        plan = draft["framePlan"]
        (out / "frame-views.json").write_text(
            json.dumps(
                {
                    "main": [draft["liveCenter"], draft["liveZoom"]],
                    "overview": [
                        plan["frames"][1]["view"]["center"],
                        plan["frames"][1]["view"]["zoom"],
                    ],
                }
            )
        )
        assert len(plan["frames"]) == 2 and len(plan["frames"][1]["binding"]) == 1
        assert plan["frames"][0]["lock"] == "scale"
        print("OK fixed scale, real extent change", before, after)
        for name in ["图例", "比例尺"]:
            sel(".carto-tree-label").get_by_text(name, exact=True).click()
            ctrl("关联地图框").select_option(label="区位图")
        assert "900,000" in sel(".carto-artboard-meta").inner_text()
        assert "qa_" not in sel(".carto-legend-box").inner_text()
        for name in ["图例", "比例尺"]:
            sel(".carto-tree-label").get_by_text(name, exact=True).click()
            ctrl("关联地图框").select_option(label="主地图框")
        click("区位图")
        wait(300)
        sel(".carto-ribbon-tab").last.click()
        with page.expect_download(timeout=19000) as event:
            click("分层 SVG")
        event.value.save_as(out / "frame-bound.svg")
        doc = ET.parse(out / "frame-bound.svg")
        assert len(doc.findall(".//{*}image")) == 2
        assert len(doc.findall('.//{*}svg[@data-source="main"]')) == 1
        with page.expect_download(timeout=19000) as event:
            click("导出 PNG (300 DPI)")
        event.value.save_as(out / "frame-bound.png")
        open_layout()
        click("区位图")
        assert scale() == 900000
        assert len(sel(".cf-layer input:checked").all()) == 1
        assert max(abs(i - j) for i, j in zip(indicator(), after)) < 0.1
        ctrl("地图框约束").select_option("center")
        fill("比例尺分母", 850000)
        assert scale() == 850000
        ctrl("地图框约束").select_option("both")
        sel(".cf-inspector").get_by_text("激活地图框", exact=True).click()
        inset = sel(".cf-independent").bounding_box()
        drag(inset["x"] + 40, inset["y"] + 65, 30, 28)
        page.mouse.wheel(0, -600)
        wait(500)
        page.keyboard.press("Escape")
        locked = snapshot()["framePlan"]["frames"][1]
        assert scale() == 850000 and locked["lock"] == "both"
        assert (
            max(
                abs(i - j)
                for i, j in zip(
                    locked["view"]["center"], plan["frames"][1]["view"]["center"]
                )
            )
            < 1e-7
        )
        # Move and resize in paper coordinates, including a single undo per gesture.
        inset = sel(".cf-independent").bounding_box()
        drag(inset["x"] + 20, inset["y"] + 20, -mm * 5, mm * 4)
        moved = sel(".cf-independent").bounding_box()
        assert abs((inset["x"] - moved["x"]) / mm - 5) < 0.4
        drag(
            moved["x"] + moved["width"] - 1,
            moved["y"] + moved["height"] - 1,
            mm * 5,
            mm * 4,
        )
        resized = sel(".cf-independent").bounding_box()
        assert abs((resized["width"] - moved["width"]) / mm - 5) < 0.4
        click("撤销")
        wait(300)
        assert abs(sel(".cf-independent").bounding_box()["width"] - moved["width"]) < 1
        click("重做")
        wait(300)
        assert (
            abs(sel(".cf-independent").bounding_box()["width"] - resized["width"]) < 1
        )
        ctrl("地图框约束").select_option("extent")
        wait(300)
        a = indicator()
        previous = scale()
        fill("图框宽", float(ctrl("图框宽").input_value()) * 0.7)
        wait(500)
        b = indicator()
        assert (
            abs(scale() / previous - 1 / 0.7) < 0.02 and abs(b[2] / a[2] - 0.7) < 0.01
        ), (previous, scale(), a, b)
        click("撤销")
        wait(400)
        assert scale() == previous, (scale(), previous)
        sel('[title="删除此地图框"]').click()
        assert not sel(".cf-independent").count()
        page.locator(".carto-ribbon-tab").first.click()
        click("2x2")
        wait(1300)
        sel(".carto-ribbon-bar").get_by_text("漫游", exact=True).click()
        panel = sel(".carto-subplot-cell").first.bounding_box()
        page.mouse.move(panel["x"] + 75, panel["y"] + 90)
        page.mouse.wheel(0, -430)
        wait(850)
        page.keyboard.press("Escape")
        assert "400,000" not in sel(".carto-artboard-meta").inner_text()
        click("1x1")
        wait(500)
        click("主地图框")
        assert scale() == 200000, scale()
        click("2x2")
        wait(1100)
        click("转为独立图框")
        wait(3400)
        assert sel(".cf-independent").count() == 3
        assert sel(".carto-subplot-badge").all_text_contents() == [
            "(a)",
            "(b)",
            "(c)",
            "(d)",
        ]
        snap("frame-split")
        assert not errors, errors
        print("PASS restore, SVG/PNG, move/resize, undo/redo, delete and split")
    except Exception:
        snap("frame-debug")
        print("browser errors", errors[:3])
        print("UI", page.locator("body").inner_text()[:600])
        raise
    finally:
        browser.close()
