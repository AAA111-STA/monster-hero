"""Browser test for map tool modes and projection on the isolated QA engine."""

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

    try:
        page.goto("http://127.0.0.1:5280/", wait_until="domcontentloaded")
        sel(".map-tools").wait_for(timeout=18000)
        wait(1100)

        def action(label):
            target = sel(".map-tools button").filter(has_text=label).last
            if not target.is_visible():
                sel(".map-more").click()
            target.click()
            wait(210)

        snap("map-tools")
        action("3D 地形")
        sel(".terrain-hud-bar").wait_for()
        action("GEE 地图")
        sel(".geemap-tl-stack").wait_for()
        action("数据视图")
        assert not sel(".geemap-tl-stack,.terrain-hud-bar").count()
        action("像元光谱")
        sel(".map-action-note select").select_option(index=0)

        def mapclick(x, y):
            r = sel(".layout-map-box canvas.maplibregl-canvas").first.bounding_box()
            page.mouse.click(r["x"] + x * r["width"], r["y"] + y * r["height"])

        mapclick(0.5, 0.5)
        page.get_by_text("像元波段值", exact=False).or_(
            sel(".map-tool-error")
        ).first.wait_for()
        snap("map-probe")
        action("卷帘对比")
        sel(".rs-swipe-toolbar").wait_for()
        assert not sel(".map-action-note").count()
        assert sel(".layout-map-box canvas.maplibregl-canvas").count() == 2
        sel(".rs-swipe-toolbar select").select_option(index=0)
        action("时序动画")
        sel(".rs-time-bar").wait_for()
        assert not sel(".rs-swipe-toolbar").count()
        count = sel(".rs-time-dot").count()
        assert count >= 2
        sel(".rs-time-controls button").nth(2).click()
        wait(190)
        assert sel(".rs-time-dot").nth(1).evaluate("e=>e.classList.contains('active')")
        with page.expect_download(timeout=22000) as dl:
            sel(".rs-time-head").get_by_text("导出拼图 PNG", exact=True).click()
        dl.value.save_as(out / "map-strip.png")
        assert (out / "map-strip.png").stat().st_size > 1000
        action("样本标注")
        assert not sel(".rs-time-bar").count()
        page.get_by_text("点采样", exact=True).click()
        sel(".rs-sample-panel .rs-panel-head .rs-btn-xs").click()
        mapclick(0.28, 0.55)
        wait(180)
        assert (
            sel(".rs-sample-panel .rs-badge-pill").first.inner_text().startswith("1 ")
        )
        snap("map-sample")
        page.keyboard.press("Escape")
        assert not sel(".rs-sample-panel").count()
        for label, panel in [
            ("公开数据", ".rs-datahub-modal"),
            ("精度诊断", ".rs-accuracy-modal"),
        ]:
            action(label)
            sel(panel).wait_for()
            if label == "精度诊断":
                page.get_by_text("运行 5 类土地利用示例检验", exact=True).click()
                sel(".rs-cm-split").first.wait_for()
                snap("map-confusion")
            sel(".rs-modal-backdrop").click(position={"x": 3, "y": 3})
            sel(panel).wait_for(state="hidden")
        print(
            "PASS terrain, GEE, data, pixel, swipe, time, sample, public and accuracy"
        )
        if not sel(".gis-toc-root-crs").is_visible():
            sel('[title="地图图层"]').first.click()
        sel(".gis-toc-root-crs").click()
        sel(".spatial-quick button").first.click()
        page.get_by_text("应用到地图", exact=True).click()
        sel(".projected-view image").first.wait_for()
        assert not sel(".projected-view [role=alert]").count()
        snap("projected")
        page.get_by_text("放大", exact=True).first.click()
        page.get_by_text("返回在线地图", exact=True).click()
        sel(".map-tools").wait_for()
        sel('[title="空间工具箱"]').first.click()
        for tool in [
            "spatial_reference",
            "define_projection",
            "vec_reproject",
            "rs_reproject",
        ]:
            sel(".tb-search-input").first.fill(tool)
            sel('[data-tool="' + tool + '"]').first.click()
            sel('[title="返回工具箱"]').first.click()
        sel(".tb-search-input").first.fill("vec_buffer")
        sel('[data-tool="vec_buffer"]').first.click()
        f = sel(".tb-sidebar [data-param=layer] input[type=file]").first
        import uuid

        name = "crs_" + uuid.uuid4().hex[:5]
        f.set_input_files(
            dict(
                name=name + ".csv",
                mimeType="text/csv",
                buffer=b"x,y,label\n500000,3300000,A\n510000,3305000,B\n",
            )
        )
        sel(".spatial-dialog").wait_for()
        sel(".spatial-dialog .arc-crs-trigger").click()
        sel(".arc-crs-manual-row input").fill("EPSG:32648")
        sel(".arc-crs-ok").click()
        page.get_by_text("确认导入", exact=True).click()
        from playwright.sync_api import expect

        expect(sel(".tb-sidebar [data-param=layer] select").first).to_have_value(
            name, timeout=15000
        )
        src = next(l for l in state()["layers"] if l["name"] == name)
        assert (
            src["spatialReference"]["code"] == "EPSG:32648"
            and abs(src["bounds"][0] - 105) < 1e-6
        )
        print("PASS map CRS, toolbox and import confirmation")
        action("制图工作室")
        sel(".carto-paper-sheet").wait_for()
        assert not errors, errors
        print("PASS layout")
    except Exception:
        snap("hud-error")
        print(errors)
        raise
    finally:
        browser.close()
