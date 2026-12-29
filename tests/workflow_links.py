"""Run after studio_browser.py with the isolated QA engine (18768) and Vite (5280)."""

import json
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import urlopen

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

initial["ui"]["studios"].pop("workflow", None)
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

    def text(v):
        return page.get_by_text(v, exact=True).first

    def ctrl(v):
        return page.get_by_label(v, exact=True).first

    def action(v):
        return sel(".flow-popup [role=menuitem]").filter(has_text=v).first

    def node(v):
        return sel(".flow-node").filter(has_text=v).first

    def wire_count():
        return sel(".flow-viewport [data-edge]").count()

    def open_flow():
        page.goto("http://127.0.0.1:5280/", wait_until="domcontentloaded")
        sel('[title^="可视化空间建模"]').first.wait_for()
        wait(1450)
        sel('[title^="可视化空间建模"]').first.click()
        sel(".flow-guide").wait_for()
        wait(650)

    def move_to(origin, end):
        a, b = origin.bounding_box(), end.bounding_box()
        page.mouse.move(a["x"] + a["width"] * 0.5, a["y"] + a["height"] * 0.5)
        page.mouse.down()
        page.mouse.move(b["x"] + b["width"] * 0.5, b["y"] + b["height"] * 0.5, steps=12)
        wait(220)
        assert sel(".flow-wire").count() == 1
        snap("workflow-drag")
        page.mouse.up()
        wait(200)

    def right_edge(index=0):
        pos = (
            sel("[data-edge] path:last-child")
            .nth(index)
            .evaluate("""el=>{
            const p=el.getPointAtLength(el.getTotalLength()*.55).matrixTransform(el.getScreenCTM());return [p.x,p.y]
        }""")
        )
        page.mouse.click(*pos, button="right")
        action("断开连接").wait_for()

    try:
        open_flow()
        assert wire_count() == 4
        snap("workflow-guide")
        ctrl("多光谱影像 更多操作").click()
        assert action("从这里开始连线").count() == 1
        page.keyboard.press("Escape")
        text("连线指南").click()
        assert "训练样本" in sel(".flow-steps").inner_text()
        page.keyboard.press("Escape")
        assert sel(".flow-popup").count() == 0
        right_edge()
        snap("workflow-edge")
        action("断开连接").click()
        assert wire_count() == 3
        ctrl("多光谱影像 输出").click()
        assert node("随机森林分类").evaluate("e=>e.classList.contains('receiving')")
        snap("workflow-connect")
        ctrl("随机森林分类 输入").click()
        assert wire_count() == 4
        assert "已连接" in sel(".flow-info").inner_text()
        node("训练样本").click(button="right")
        snap("workflow-node")
        action("复制节点").click()
        assert sel(".flow-node").count() == 6
        ctrl("随机森林分类 输入").click()
        action("训练样本 副本").click()
        assert wire_count() == 4
        assert "训练样本 副本" in sel(".flow-info").inner_text()
        right_edge()
        action("更换上游").click()
        assert sel(".flow-popup").get_by_text("更换上游", exact=False).count() > 0
        page.keyboard.press("Escape")
        sel(".flow-actions [title=撤销]").click()
        sel(".flow-actions [title=撤销]").click()
        assert sel(".flow-node").count() == 5
        ctrl("工作流模板").select_option("两期变化检测")
        node("第二期影像").wait_for()
        wait(400)
        assert wire_count() == 2
        right_edge()
        action("断开连接").click()
        right_edge()
        action("断开连接").click()
        assert wire_count() == 0
        move_to(ctrl("输入影像 输出"), ctrl("两期变化检测 输入"))
        assert sel(".flow-popup [role=menuitem]").count() == 2
        snap("workflow-ports")
        page.keyboard.press("Escape")
        assert (
            not sel(".flow-guide.connecting").count() and not sel(".flow-popup").count()
        )
        move_to(ctrl("输入影像 输出"), ctrl("两期变化检测 输入"))
        sel(".flow-popup [role=menuitem]").first.click()
        assert wire_count() == 1
        ctrl("第二期影像 输出").click()
        ctrl("两期变化检测 输入").click()
        sel(".flow-popup [role=menuitem]").nth(1).click()
        assert wire_count() == 2
        ctrl("输入影像 输出").click()
        page.keyboard.press("Escape")
        assert not sel(".flow-guide.connecting").count()
        node("两期变化检测").click(button="right")
        action("查看或更换输入").click()
        assert sel(".flow-popup [role=menuitem].flow-danger").count() == 2
        page.keyboard.press("Escape")
        viewport = sel(".flow-viewport")
        viewport.click(button="right", position={"x": 5, "y": 5})
        action("矢量图层").click()
        assert sel(".flow-node").count() == 4
        ctrl("矢量图层 输出").click()
        ctrl("两期变化检测 输入").click()
        assert "类型不符" in sel(".flow-info").inner_text() and wire_count() == 2
        page.keyboard.press("Escape")
        viewport.click(button="right", position={"x": 5, "y": 5})
        action("搜索分析工具").click()
        ctrl("筛选菜单").fill("指数")
        sel(".flow-popup [role=menuitem]").first.click()
        assert sel(".flow-node").count() == 5
        wait(1300)
        open_flow()
        assert wire_count() == 2 and sel(".flow-node").count() == 5
        ctrl("工作流模板").select_option("遥感指数")
        node("NDVI").wait_for()
        wait(400)
        sel('[placeholder="工作区相对路径或完整路径"]').fill(
            "sample_data/beijing_sentinel2_6band.tif"
        )
        right_edge()
        action("断开连接").click()
        assert wire_count() == 0
        ctrl("输入影像 输出").click()
        node("NDVI").locator(".flow-port.in").click()
        assert wire_count() == 1
        from uuid import uuid4

        name = "link_ndvi_" + uuid4().hex[:6]
        sel(".flow-field").filter(has_text="输出指数图层名称").locator("input").fill(
            name
        )
        text("运行工作流").click()
        sel(".flow-info").filter(has_text="运行完成").wait_for(timeout=60000)
        assert name in sel(".flow-messages").inner_text()
        snap("workflow-rewired")
        assert not errors, errors
        print("PASS new connection used to compute NDVI on sample raster")
        print(
            "PASS guide, right click node/edge/canvas, click and drag, port selection, substitution, undo, Esc, invalid types and persistence"
        )
    except Exception:
        snap("workflow-debug")
        print(errors)
        print(
            sel(".flow-main").inner_text()[-630:]
            if sel(".flow-main").count()
            else sel("body").inner_text()[-510:]
        )
        raise
    finally:
        browser.close()
