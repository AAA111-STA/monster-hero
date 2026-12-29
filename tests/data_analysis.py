"""Playwright regression in the isolated test engine. Requires SpatialQA fixture."""

import json, os
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import urlopen
from uuid import uuid4
from playwright.sync_api import sync_playwright

out = Path("build/qa/studio-audit")
base = "http://127.0.0.1:18768"
assert (
    Path(json.load(urlopen(base + "/workspace"))["path"])
    .resolve()
    .is_relative_to((out / "isolated").resolve())
)


def route(r):
    u = urlparse(r.request.url)
    if u.port == 5280:
        return r.continue_()
    if u.port == 18765:
        return r.continue_(url=r.request.url.replace(":18765/", ":18768/"))
    return r.abort()


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="msedge", args=["--enable-unsafe-swiftshader"])
    p = browser.new_page(viewport={"width": 1400, "height": 820})
    p.add_init_script("window.__GIS_SKIP_SPLASH__=true")
    p.route("**/*", route)
    errors = []
    p.on("pageerror", lambda exc: errors.append(exc.stack[:500]))
    p.on(
        "response",
        lambda r: (
            print("HTTP", r.status, r.url, flush=True) if r.status >= 400 else None
        ),
    )
    p.set_default_timeout(11000)
    loc = p.locator

    def snap(name):
        p.screenshot(path=out / ("analysis-" + name + ".png"))

    def click(word):
        loc(".ar-window").get_by_text(word, exact=True).first.click()

    try:
        p.goto("http://127.0.0.1:5280/", wait_until="domcontentloaded")
        loc('[title="空间工具箱"]').first.wait_for()
        p.wait_for_timeout(1500)
        loc('[title="空间工具箱"]').first.click()
        loc(".gp-cat").filter(has_text="空间统计与建模").click()
        assert not loc(".tb-tool-name").filter(has_text="排列灵敏度").count()
        assert not loc(".tb-tool-name").filter(has_text="空间可解释建模").count()
        loc(".gp-cat").filter(has_text="数据分析").click()
        loc(".tb-tool-name").filter(
            has_text="Random Forest"
        ).first.scroll_into_view_if_needed()
        snap("tools")
        loc(".tb-tool-name").filter(has_text="Random Forest").first.click()
        layer = loc('[data-param="layer"] select').first
        layer.select_option(
            value=layer.locator("option")
            .filter(has_text="SpatialQA_")
            .last.get_attribute("value")
        )
        loc('[data-param="target_field"] select').first.select_option("local_R2")
        cols = loc('[data-param="feature_fields"] .gp-checks label')
        assert cols.filter(has_text="local_R2").count() == 0
        for col in cols.all():
            col.locator("input").set_checked(
                col.inner_text().strip() in ["beta_water", "local_effect", "beta_tree"]
            )
        name = "PlotsQA_" + uuid4().hex[:6]
        loc('[data-param="output_name"] input').first.fill(name)
        snap("params")
        for key, val in [("n_estimators", "30"), ("cv_folds", "3")]:
            obj = loc('[data-param="' + key + '"] input')
            if obj.count():
                obj.first.fill(val)
        group = loc(".gp-group button").filter(has_text="空间交叉验证").first
        if group.get_attribute("aria-expanded") != "true":
            group.click()
        loc('[data-param="spatial_cv_enabled"] input').first.set_checked(False)
        p.get_by_text("运行", exact=True).last.click()
        loc(".ar-window").wait_for(timeout=90000)
        print(loc(".ar-nav").inner_text(), flush=True)
        snap("result")
        pane = loc(".ar-window")
        x0 = pane.bounding_box()["x"]
        header = loc(".ar-window .gis-float-win-header").bounding_box()
        p.mouse.move(header["x"] + header["width"] - 175, header["y"] + 12)
        p.mouse.down()
        p.mouse.move(header["x"] + header["width"] - 140, header["y"] + 22, steps=3)
        p.mouse.up()
        assert abs(pane.bounding_box()["x"] - x0 - 35) < 2
        loc('.ar-window [title="最大化"]').click()
        loc('.ar-window [title="还原"]').click()
        loc('.ar-window [title="最小化"]').click()
        loc('.ar-window [title="还原"]').click()
        el = loc(".plot-paper text").filter(has_text="实测值").first
        el.click()
        loc(".plot-properties label").filter(has_text="文本").locator("input").fill(
            "实测值 QA"
        )
        color = loc(".plot-properties label").filter(has_text="文字色").locator("input")
        color.fill("#941847")
        snap("edited")
        loc(".ar-window [title=撤销]").click()
        assert "rgb(148, 24, 71)" not in loc(".plot-paper text").filter(
            has_text="实测值 QA"
        ).first.get_attribute("style")
        loc(".ar-window [title=重做]").click()
        assert "rgb(148, 24, 71)" in loc(".plot-paper text").filter(
            has_text="实测值 QA"
        ).first.get_attribute("style")
        for fmt in ["svg", "png", "tif", "pdf", "eps"] + (
            ["ai"] if os.environ.get("QA_AI") else []
        ):
            loc('[aria-label="导出格式"]').select_option(fmt)
            loc(".ar-bottom input").fill("180")
            with p.expect_download(
                timeout=140000 if fmt == "ai" else 22000
            ) as download:
                click("导出图件")
            dest = out / ("analysis-export." + fmt)
            download.value.save_as(dest)
            print(fmt, dest.stat().st_size, flush=True)
            if fmt == "svg":
                assert "实测值 QA" in dest.read_text(encoding="utf8")
        loc(".ar-nav button").filter(has_text="SHAP 蜂巢图").click()
        p.wait_for_timeout(400)
        snap("beeswarm")
        dots = loc('.plot-paper g[id^="PathCollection"] use')
        assert dots.count()
        dots.first.click(force=True)
        loc('[aria-label="样式应用范围"]').select_option("series")
        loc(".plot-properties label").filter(has_text="填充色").locator("input").fill(
            "#116699"
        )
        assert "rgb(17, 102, 153)" in dots.first.get_attribute("style")
        assert loc('.plot-paper g[id^="QuadMesh"] path').count() >= 32
        loc(".ar-window [title=撤销]").click()
        loc(".ar-nav button").filter(has_text="交互效应").click()
        snap("interaction")
        click("指标")
        assert "训练集 MAE" in loc(".ar-metrics").inner_text()
        snap("metrics")
        click("源码")
        assert "PARAMS =" in loc(".ar-content pre").inner_text()
        assert "def add_diagnostics(" in loc(".ar-content pre").inner_text()
        loc('[aria-label="地图字段"]').select_option(index=1)
        click("地图视图")
        loc(".ar-window").wait_for(state="hidden")
        loc('[title="分析结果"]').first.click()
        loc(".ar-window").wait_for()
        assert loc(".plot-paper text").filter(has_text="实测值 QA").count() == 1
        click("源码")
        click("在编辑器打开")
        loc("button.btn-primary.compact-btn").filter(has_text="运行脚本").first.click()
        loc(".ar-window").wait_for(timeout=90000)
        options = loc('[aria-label="运行历史"] option')
        assert options.count() == 2
        click("源码")
        assert name + "_2" in loc(".ar-content pre").inner_text()
        loc('[aria-label="运行历史"]').select_option(index=1)
        assert loc(".plot-paper text").filter(has_text="实测值 QA").count() == 1
        click("分析图排版")
        loc(".fig-studio").wait_for()
        p.wait_for_timeout(700)
        snap("layout")
        assert loc('[aria-label="切换图版"] option').count() > 1
        assert (
            "训练集与测试集"
            in loc('[aria-label="切换图版"] option:checked').inner_text()
        )
        assert not errors, errors
        print("PASS results, component selection, map and layout")
    except Exception:
        snap("error")
        print(errors, loc("body").inner_text()[-850:], flush=True)
        raise
    finally:
        browser.close()
