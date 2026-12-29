"""Figure layout integration. Use the isolated QA workspace and chart fixtures from make_figure_examples.py."""

import json
import struct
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
state = json.load(urlopen(base + "/project"))
state["ui"]["studios"].pop("figures", None)
state["ui"]["studios"].pop("cartography", None)
first = True


def route(r):
    global first
    u = urlparse(r.request.url)
    if u.port == 5280:
        return r.continue_()
    if u.port == 18765:
        if first and u.path == "/project" and r.request.method == "GET":
            first = False
            return r.fulfill(json=state, headers={"Access-Control-Allow-Origin": "*"})
        return r.continue_(url=r.request.url.replace(":18765/", ":18768/"))
    return r.abort()


def check_map_layout(p, out, start, shot, export, count):
    import json
    from uuid import uuid4
    from xml.etree import ElementTree as ET

    def click(name):
        p.get_by_text(name, exact=True).first.click()

    loc = p.locator

    def ctrl(label):
        return loc('[aria-label="' + label + '"]').first

    wait = p.wait_for_timeout
    features = []
    vals = [-2, -1, 0, 1, 2, None]
    for i in range(48):
        x = 106.33 + (i % 8) * 0.03
        y = 29.40 + (i // 8) * 0.025

        # Small displacements make it easy to see a reversed axis or misaligned plots.
        def pt(a, b, x=x, y=y):
            return [x + a + (y + b - 29.4) * 0.15, y + b]

        coords = [[pt(0, 0), pt(0.03, 0), pt(0.03, 0.025), pt(0, 0.025), pt(0, 0)]]
        if i == 5:
            coords.append(
                [
                    pt(0.01, 0.01),
                    pt(0.01, 0.015),
                    pt(0.02, 0.015),
                    pt(0.02, 0.01),
                    pt(0.01, 0.01),
                ]
            )
        props = {
            "beta_tree": vals[(i + i // 8) % 6],
            "beta_water": (i % 8 - 4) / 2,
            "local_R2": round(0.32 + (i % 7) * 0.11, 2),
            "cluster_id": (["HH", "LL", "HL", "LH"][i // 12]),
            "local_effect": round((i % 9) ** 2 * 0.01, 3),
        }
        features.append(
            {
                "type": "Feature",
                "properties": props,
                "geometry": {"type": "Polygon", "coordinates": coords},
            }
        )
    name = "SpatialQA_" + uuid4().hex[:6]
    payload = {
        "name": name + ".geojson",
        "mimeType": "application/geo+json",
        "buffer": json.dumps(
            {"type": "FeatureCollection", "features": features}
        ).encode(),
    }
    ctrl("新建图版").click()
    assert count() == 0
    ctrl("图版名称").fill("Spatial effects")
    click("空间分布图")
    with p.expect_file_chooser() as chooser:
        loc(".fig-side").get_by_text("导入", exact=True).click()
    chooser.value.set_files(payload)
    select = ctrl("空间结果图层")
    opt = select.locator("option").filter(has_text=name).first
    opt.wait_for(state="attached", timeout=18000)
    select.select_option(value=opt.get_attribute("value"))
    click("清空")
    ctrl("字段 beta_tree").check()
    ctrl("字段 beta_water").check()
    loc(".fig-side").get_by_text("共用分级与色阶", exact=True).click()
    ctrl("空间级数").select_option("5")
    wait(400)
    shot("spatial-settings")
    click("置入 2 幅空间图")
    wait(600)
    assert count() == 2
    p.keyboard.press("Escape")
    export("svg", "spatial-coefficients")
    root = ET.parse(out / "spatial-coefficients.svg")
    svgs = root.findall("./{*}g/{*}svg")
    assert len(svgs) == 2
    paths = svgs[0].findall("./{*}g/{*}path")
    assert len(paths) == 48
    assert [el.attrib["fill"] for el in paths[:6]] == [
        "#2166ac",
        "#9cc7e0",
        "#f7f7f7",
        "#f6b395",
        "#b2182b",
        "#d1d5db",
    ]
    assert paths[2].attrib["fill"] == "#f7f7f7" and paths[5].attrib["fill"] == "#d1d5db"
    assert paths[5].attrib["d"].count("Z") == 2
    assert [el.attrib["d"] for el in paths] == [
        el.attrib["d"] for el in svgs[1].findall("./{*}g/{*}path")
    ]
    assert [el.text for el in svgs[0].findall(".//{*}text")][1:] == [
        el.text for el in svgs[1].findall(".//{*}text")
    ][1:]
    click("空间分布图")
    select.select_option(value=opt.get_attribute("value"))
    click("清空")
    ctrl("字段 local_R2").check()
    ctrl("字段 cluster_id").check()
    click("置入 2 幅空间图")
    wait(550)
    p.keyboard.press("Escape")
    assert count() == 4
    shot("spatial-four")
    export("svg", "spatial-four")
    maps = ET.parse(out / "spatial-four.svg").findall("./{*}g/{*}svg")
    assert len(maps) == 4 and {"HH", "LL", "HL", "LH"}.issubset(
        {i.text for i in maps[3].findall(".//{*}text")}
    )
    assert len({i.attrib["fill"] for i in maps[2].findall("./{*}g/{*}path")}) > 2
    frame = loc(".fig-board [data-piece]").nth(2)
    frame.click()
    click("编辑空间分布图")
    ctrl("空间分级").select_option("quantile")
    ctrl("空间图题").fill("Local R²")
    click("更新所选地图")
    wait(300)
    assert count() == 4
    ctrl("复制图版").click()
    assert count() == 4
    loc(".fig-board [data-piece]").last.click()
    tag = ctrl("子图角标").input_value()
    geometry = [ctrl("对象" + k).input_value() for k in "xywh"]
    with p.expect_file_chooser() as choose:
        click("替换图件")
    choose.value.set_files(out / "panel1.svg")
    wait(400)
    assert ctrl("子图角标").input_value() == tag
    assert [ctrl("对象" + k).input_value() for k in "xywh"] == geometry
    p.keyboard.press("Escape")
    shot("spatial-chart")
    export("svg", "spatial-chart")
    wait(1400)
    start()
    assert count() == 4
    pages = ctrl("切换图版")
    assert pages.locator("option").count() == 3
    pages.select_option(index=1)
    export("svg", "spatial-reload")
    xml = (out / "spatial-reload.svg").read_text(encoding="utf8")
    assert "Local R²" in xml and "聚类分区" in xml
    ctrl("子图版式").select_option("left")
    click("编号样式与起始序号")
    ctrl("编号样式").select_option("upper")
    click("应用主图版式")
    assert loc(".fig-board text").all_text_contents() == ["(A)", "(B)", "(C)", "(D)"]
    p.keyboard.press("Escape")
    frame = loc(".fig-board [data-piece]").first
    frame.click()
    click("编辑空间分布图")
    click("字段筛选与显著性标记")
    ctrl("筛选字段").select_option("local_effect")
    ctrl("比较方式").select_option("lt")
    ctrl("筛选值").fill("0.05")
    ctrl("筛选显示").select_option("filter")
    click("颜色条、比例尺与指北针")
    click("使用分级颜色条")
    ctrl("指北针样式").select_option("ring")
    ctrl("比例尺样式").select_option("blocks")
    click("更新所选地图")
    wait(300)
    r = frame.locator("image").bounding_box()
    p.mouse.click(r["x"] + r["width"] * 453 / 480, r["y"] + r["height"] * 28 / 310)
    assert ctrl("图内组件").input_value() == "north", ctrl("图内组件").input_value()
    ctrl("指北针不透明度").press("Home")
    for _ in range(8):
        ctrl("指北针不透明度").press("PageUp")
    ctrl("图内组件").select_option("legend")
    ctrl("颜色条与图例字体").select_option("Times New Roman")
    ctrl("颜色条与图例行距").press("ArrowRight")
    shot("spatial-components")
    export("svg", "spatial-format")
    svg = ET.parse(out / "spatial-format.svg").findall("./{*}g/{*}svg")
    assert len(svg[0].findall("./{*}g/{*}path")) == 18
    assert svg[0].find('.//{*}g[@data-art="north"]').attrib["opacity"] == "0.8"
    assert (
        svg[0].find('.//{*}g[@data-art="legend"]/{*}text').attrib["font-family"]
        == "Times New Roman"
    )
    assert len(svg[0].findall('.//{*}g[@data-art="scale"]//{*}rect')) == 4
    assert float(svg[0].attrib["width"]) > float(svg[1].attrib["width"])
    print(
        "PASS spatial filter 18 of 48, click target, color bar, north, scale, asymmetric layout"
    )
    pages.select_option(index=0)
    assert count() == 7
    ctrl("新建图版").click()
    click("空间分布图")
    ctrl("空间结果图层").select_option(index=0)
    click("置入 1 幅空间图")
    wait(350)
    export("svg", "spatial-raster")
    image = ET.parse(out / "spatial-raster.svg").find(".//{*}image")
    assert image is not None and image.attrib["href"].startswith(
        "data:image/png;base64,"
    )
    # Exercise the rendering functions against a mixed layer without the table preview.
    result = p.evaluate("""async () => {
        const {spatialSVG, classify}=await import('/src/components/spatialFigure.ts');
        const features=[
          {geometry:{type:'MultiPoint',coordinates:[[106,30],[106.1,30]]},properties:{effect:-3}},
          {geometry:{type:'MultiLineString',coordinates:[[[106.2,30],[106.3,30.1]]]},properties:{effect:3}},
          {geometry:{type:'Point',coordinates:[106.4,30.2]},properties:{effect:0}}];
        const layer={columns:['effect'],featureCount:3,geojson:{features}};
        const spec={title:'Local',field:'effect',method:'manual',levels:5,cuts:'-1, 1',palette:'diverging',symbol:3,sharedFields:[],legend:true};
        const s=spatialSVG(layer,spec);
        const doc=new DOMParser().parseFromString(s,'image/svg+xml');
        const c=classify(layer,spec);
        return [doc.querySelectorAll('circle').length,doc.querySelectorAll('path').length,
          c.color(-1)===c.colors[0],c.color(1)===c.colors[1],c.color(1.1)===c.colors[2]];
    }""")
    assert result == [3, 1, True, True, True]
    print(
        "PASS spatial thematic fields, shared classification, vector geometry, categories, refresh, multiple boards, replacement"
    )


def check_gwr_ui(p, out, shot, export, count):
    loc = p.locator
    wait = p.wait_for_timeout
    p.goto("http://127.0.0.1:5280/", wait_until="domcontentloaded")
    nav = loc('[title="空间工具箱"]').first
    nav.wait_for()
    wait(1250)
    nav.click()
    loc(".tb-search-input").fill("GWR")
    loc(".tb-tool-name").filter(has_text="地理加权回归").first.click()
    layers = loc('[data-param="layer"] select').first
    value = (
        layers.locator("option")
        .filter(has_text="SpatialQA_")
        .last.get_attribute("value")
    )
    layers.select_option(value=value)
    loc('[data-param="target"] select').first.select_option("local_R2")
    from uuid import uuid4

    loc('[data-param="output_name"] input').first.fill("GWR_Fig_" + uuid4().hex[:5])
    inputs = loc('[data-param="features"] .gp-checks label')
    for opt in inputs.all():
        opt.locator("input").set_checked(
            opt.inner_text().strip() in ["beta_water", "local_effect"]
        )
    loc('[data-param="kernel_type"] select').first.select_option("gaussian")
    loc('[data-param="bw_search"] select').first.select_option("manual")
    wait(400)
    p.get_by_text("运行", exact=True).last.click()
    send = p.get_by_text("分布图排版", exact=True).first
    send.wait_for(timeout=45000)
    shot("gwr-link")
    send.click()
    wait(550)
    assert "GWR_" in loc('[aria-label="空间结果图层"] option:checked').inner_text()
    if count():
        loc('[aria-label="新建图版"]').click()
        loc(".fig-top").get_by_text("空间分布图", exact=True).click()
    loc(".fig-side").get_by_text("清空", exact=True).click()
    for field in ("beta_local_effect", "gwr_local_R2", "gwr_resid"):
        loc('[aria-label="字段 ' + field + '"]').check()
    p.get_by_text("置入 3 幅空间图", exact=True).click()
    wait(400)
    assert count() == 3
    loc(".fig-tabs").get_by_text("图源").click()
    assert loc(".fig-source").count() >= 1
    loc(".fig-source").first.click()
    wait(850)
    assert count() == 4
    p.get_by_text("应用网格排版", exact=True).click()
    loc('[aria-label="图版名称"]').fill("GWR · 局部效应")
    loc('[aria-label="图版名称"]').blur()
    p.keyboard.press("Escape")
    wait(450)
    shot("gwr-map-panel")
    export("svg", "gwr-panel")
    svg = ET.parse(out / "gwr-panel.svg")
    maps = svg.findall("./{*}g/{*}svg")
    assert len(maps) == 4
    assert sum(len(m.findall("./{*}g/{*}path")) == 48 for m in maps) == 3
    assert any(m.find(".//{*}g[@id='figure_1']") is not None or "GWR" in "".join(m.itertext()) for m in maps)
    print("PASS GWR tool to 3 spatial maps + 1 box plot")
    import re
    import zipfile

    n = loc('[aria-label="切换图版"] option').count()
    for mode, ext in [("svg", "zip"), ("pdf", "pdf")]:
        loc('[aria-label="导出格式"]').select_option(mode)
        file = out / ("all-boards." + ext)
        with p.expect_download(timeout=40000) as d:
            p.get_by_text("导出全部", exact=True).click()
        d.value.save_as(file)
        if mode == "svg":
            with zipfile.ZipFile(file) as z:
                assert len(z.namelist()) == n
                assert all(
                    ET.fromstring(z.read(name)).tag.endswith("svg")
                    for name in z.namelist()
                )
        else:
            assert len(re.findall(rb"/Type /Page\b", file.read_bytes())) == n
    print("PASS batch SVG zip + multi page PDF", n)


with sync_playwright() as pw:
    b = pw.chromium.launch(channel="msedge", args=["--enable-unsafe-swiftshader"])
    p = b.new_page(viewport={"width": 1280, "height": 720})
    errors = []
    p.on("pageerror", lambda e: errors.append(e.stack[:540]))
    p.on("dialog", lambda d: d.accept())
    p.route("**/*", route)
    p.add_init_script("window.__GIS_SKIP_SPLASH__=true")
    p.set_default_timeout(6500)
    loc = p.locator
    wait = p.wait_for_timeout

    def ctrl(name):
        return loc('[aria-label="' + name + '"]').first

    def txt(name):
        return p.get_by_text(name, exact=True).first

    def shot(name):
        p.screenshot(path=out / (name + ".png"))

    def start():
        p.goto("http://127.0.0.1:5280/", wait_until="domcontentloaded")
        nav = loc('[title^="SCI 制图布局"]').first
        nav.wait_for()
        wait(1400)
        nav.click()
        wait(850)
        txt("分析图排版").click()
        loc(".fig-studio").wait_for()
        wait(400)

    def export(format, name="figure-composed"):
        ctrl("导出格式").select_option(format)
        with p.expect_download(timeout=15000) as d:
            txt("导出图版").click()
        d.value.save_as(out / (name + "." + format))

    def count():
        return loc(".fig-board [data-piece]").count()

    try:
        start()
        shot("figure-empty")
        loc(".fig-studio input[type=file]").set_input_files(
            [
                out / ("panel" + str(i) + (".png" if i == 2 else ".svg"))
                for i in range(4)
            ]
        )
        wait(1200)
        shot("figure-multi")
        assert count() == 4 and loc(".fig-board text").all_text_contents() == [
            "(a)",
            "(b)",
            "(c)",
            "(d)",
        ]
        p.keyboard.press("Escape")
        panels = loc(".fig-board [data-piece]")
        panels.first.click()

        def drag(x, y, dx, dy):
            p.mouse.move(x, y)
            p.mouse.down()
            p.mouse.move(x + dx, y + dy, steps=8)
            p.mouse.up()
            wait(220)

        x = float(ctrl("对象x").input_value())
        w = float(ctrl("对象w").input_value())
        a = panels.first.bounding_box()
        # Use paper distances so the same gesture works at any initial view scale.
        mm = loc(".fig-board").bounding_box()["width"] / 178
        drag(a["x"] + 80, a["y"] + 60, 7 * mm, 5 * mm)
        assert abs(float(ctrl("对象x").input_value()) - x - 7) < 0.3
        ctrl("撤销 Ctrl+Z").click()
        panels.first.click()
        handle = loc('[data-handle="se"]').bounding_box()
        drag(handle["x"] + 4, handle["y"] + 4, -8 * mm, -5 * mm)
        assert abs(float(ctrl("对象w").input_value()) - w + 8) < 0.3
        ctrl("撤销 Ctrl+Z").click()
        width = loc(".fig-board").bounding_box()["width"]
        ctrl("放大").click()
        assert abs(loc(".fig-board").bounding_box()["width"] - width * 1.25) < 1
        ctrl("适合画板 Ctrl+0").click()
        assert "100%" in loc(".fig-studio footer").inner_text()
        panels.first.click()
        assert "Vegetation cover" in ctrl("选择图内文字").inner_text()
        ctrl("选择图内文字").select_option(
            label=next(
                t
                for t in ctrl("选择图内文字").locator("option").all_text_contents()
                if "Vegetation cover" in t
            )
        )
        ctrl("修改图内文字").fill("Canopy fraction")
        ctrl("修改图内文字").press("Enter")
        wait(400)
        panels.nth(1).click(modifiers=["Shift"])
        ctrl("顶端对齐").click()
        ctrl("编组 Ctrl+G").click()
        p.keyboard.press("Escape")
        panels.first.click()
        assert "选中 2" in loc(".fig-studio footer").inner_text()
        p.keyboard.press("Control+d")
        assert count() == 6
        p.keyboard.press("Control+z")
        assert count() == 4
        txt("图层").click()
        loc(".fig-layer").first.locator("button").first.click()
        assert count() == 3
        loc(".fig-layer").first.locator("button").first.click()
        assert count() == 4
        txt("属性").click()
        board = loc(".fig-board").bounding_box()
        ctrl("文字 T").click()
        p.mouse.click(
            board["x"] + board["width"] * 0.39, board["y"] + board["height"] * 0.49
        )
        ctrl("对象名称或文字").fill("Figure 1\nSecond line")
        ctrl("文字排印斜体").click()
        ctrl("文字排印行距").press("ArrowRight")
        ctrl("文字排印字距").press("ArrowRight")
        ctrl("对象名称或文字").press("Tab")
        assert count() == 5
        p.keyboard.press("Escape")
        ctrl("引线 A").click()
        p.mouse.move(board["x"] + 140, board["y"] + 80)
        p.mouse.down()
        p.mouse.move(board["x"] + 170, board["y"] + 120, steps=6)
        p.mouse.up()
        assert count() == 6
        p.keyboard.press("Delete")
        assert count() == 5
        p.keyboard.press("Control+z")
        assert count() == 6
        p.keyboard.press("Control+y")
        assert count() == 5
        export("svg")
        export("png")
        export("pdf")
        xml = (out / "figure-composed.svg").read_text(encoding="utf8")
        root = ET.fromstring(xml)
        names = [i.attrib["id"] for i in root.iter() if "id" in i.attrib]
        assert len(names) == len(set(names))
        assert (
            "Canopy fraction" in xml
            and len(root.findall(".//{*}path")) > 20
            and "Figure 1" in xml
            and "Second line" in xml
            and 'font-style="italic"' in xml
        )
        assert (out / "figure-composed.pdf").read_bytes()[:4] == b"%PDF"
        assert struct.unpack(
            ">II", (out / "figure-composed.png").read_bytes()[16:24]
        ) == (2102, 1559)
        wait(1600)
        start()
        assert count() == 5
        txt("制图室").click()
        wait(650)
        loc(".carto-ribbon-tab").last.click()
        txt("将地图加入排版").click()
        loc(".fig-board [data-piece]").nth(5).wait_for(state="attached",timeout=30000)
        assert count() == 6
        txt("应用网格排版").click()
        wait(500)
        shot("figure-map")
        export("svg", "figure-gis")
        composed = ET.parse(out / "figure-gis.svg")
        gis = composed.findall("./{*}g/{*}svg")[-1]
        assert gis.attrib["viewBox"] == "0 0 712 480", gis.attrib
        assert gis.findall(".//{*}clipPath") and gis.findall(".//{*}linearGradient")
        loc(".fig-studio input[type=file]").set_input_files(
            {
                "name": "classed.svg",
                "mimeType": "image/svg+xml",
                "buffer": b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 20"><style>.st0{fill:#123456;stroke:#333}</style><rect width="60" height="20" class="st0"/></svg>',
            }
        )
        wait(500)
        export("svg", "figure-styles")
        style = (
            ET.parse(out / "figure-styles.svg")
            .findall("./{*}g/{*}svg")[-1]
            .find(".//{*}rect")
        )
        assert style is not None and style.attrib.get("fill") in (
            "rgb(18, 52, 86)",
            "#123456",
        ), style.attrib
        check_map_layout(p, out, start, shot, export, count)
        check_gwr_ui(p, out, shot, export, count)
        ctrl("新建图版").click()
        loc(".fig-studio input[type=file]").set_input_files(out / "panel2.png")
        wait(450)
        assert loc('.fig-side [aria-label="新增图面组件"]').count() == 1
        txt("添加比例尺、指北针或颜色条").click()
        ctrl("图像水平距离").fill("100")
        ctrl("标尺距离").fill("120")
        txt("添加或更新").click()
        loc(".fig-side [role=alert]").wait_for(state="visible")
        ctrl("标尺距离").fill("20")
        txt("添加或更新").click()
        ctrl("新增图面组件").select_option("north")
        txt("添加或更新").click()
        ctrl("新增图面组件").select_option("colorbar")
        ctrl("色标标题").fill("Index")
        ctrl("色标最小值").fill("-2")
        ctrl("色标最大值").fill("2")
        txt("添加或更新").click()
        export("svg", "manual-marks")
        marks = ET.parse(out / "manual-marks.svg")
        assert (
            marks.find('.//{*}g[@data-art="scale"]/{*}path')
            .attrib["d"]
            .endswith("h96v-7")
        )
        assert marks.find('.//{*}g[@data-art="north"]') is not None
        assert (
            marks.find('.//{*}g[@data-art="colorbar"]//{*}linearGradient') is not None
        )
        assert marks.find(".//{*}image").attrib["href"].startswith("data:image/png")
        ctrl("新建图版").click()
        loc(".fig-studio input[type=file]").set_input_files(
            {
                "name": "editable.svg",
                "mimeType": "image/svg+xml",
                "buffer": b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><rect width="120" height="60" fill="#fff"/><text x="20" y="30" font-size="16">Example</text></svg>',
            }
        )
        wait(400)
        r = loc(".fig-board [data-piece] image").first.bounding_box()
        p.mouse.click(r["x"] + r["width"] * 0.38, r["y"] + r["height"] * 0.42)
        assert ctrl("图内组件").input_value().startswith("text-")
        ctrl("所选组件文字").fill("Edited")
        ctrl("文字斜体").click()
        ctrl("文字字距").press("ArrowRight")
        export("svg", "direct-edit")
        elem = ET.parse(out / "direct-edit.svg").find(".//{*}text")
        assert elem.text == "Edited" and elem.attrib["font-style"] == "italic"
        print(
            "PASS manual calibration, invalid scale blocking, raster component overlays and direct SVG text editing"
        )
        assert not errors, errors
        print(
            "PASS 4 figures, SVG text, grouping, layers, text, arrow, 3 exports, reload and GIS link"
        )
    except Exception:
        print(errors)
        print(loc("body").inner_text()[:620])
        shot("fig-debug")
        raise
    finally:
        b.close()
