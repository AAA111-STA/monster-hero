"""Run with a separate GIS_STUDIO_HOME under build/qa/toolbox-review/server and Vite 5280."""

from pathlib import Path
import os, json, urllib.request
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

out = Path("build/qa/toolbox-review")
out.mkdir(exist_ok=True)
cat = json.load(urllib.request.urlopen("http://127.0.0.1:18768/toolbox/catalog"))
work = json.load(urllib.request.urlopen("http://127.0.0.1:18768/workspace"))
assert Path(work["path"]).resolve().is_relative_to((out / "server").resolve())
exceptions = []

from uuid import uuid4

stem = "sample" + uuid4().hex[:6]


def route(r):
    u = urlparse(r.request.url)
    if u.port == 5280:
        return r.continue_()
    if u.port == 18765:
        return r.continue_(url=r.request.url.replace(":18765/", ":18768/"))
    if u.port == 18766:
        return r.fulfill(
            json=dict(
                ok=True,
                kernelReady=False,
                plugins=[],
                projects=[],
                items=[],
                servers=[],
                profiles=[],
                conversations=[],
                models=[],
                session={},
            ),
            headers={"Access-Control-Allow-Origin": "*"},
        )
    return r.abort()


with sync_playwright() as pw:
    b = pw.chromium.launch(
        executable_path=str(
            Path(os.environ["ProgramFiles(x86)"]) / "Microsoft/Edge/Application/msedge.exe"
        ),
        headless=True,
        args=["--enable-unsafe-swiftshader"],
    )
    pg = b.new_page(viewport={"width": 1280, "height": 720})
    pg.set_default_timeout(10000)
    pg.route("**/*", route)
    pg.on("pageerror", lambda e: exceptions.append(str(e)[:180]))
    pg.add_init_script("window.__GIS_SKIP_SPLASH__=true")
    pg.goto("http://127.0.0.1:5280/", wait_until="domcontentloaded")
    pg.locator('[title="空间工具箱"]').first.click()
    sb = pg.locator(".tb-sidebar").first

    assert len(cat["tools"]) >= 92
    sb.locator("[data-tool=cv_accuracy]").wait_for()
    sb.screenshot(path=str(out / "home-final.png"))
    sb.locator(".tb-search-input").fill("NDVI")
    assert sb.locator(".gp-name").first.get_attribute("data-tool") == "rs_spectral_indices"
    sb.locator(".tb-search-input").fill("_no_match_")
    assert sb.locator(".gp-name").count() == 0
    errors = []
    for t in cat["tools"]:
        sb.locator(".tb-search-input").fill(t["id"])
        sb.locator('[data-tool="' + t["id"] + '"]').first.click()
        for tab in (0, 1, 2):
            if tab:
                sb.locator("nav button").nth(tab).evaluate("(n)=>n.click()")
            st = sb.evaluate(
                """s=>{let scroll=s.querySelector('.gp-scroll');let btn=s.querySelector('.tb-run-btn');return (!btn || btn.getBoundingClientRect().bottom>innerHeight || (scroll && scroll.scrollWidth-scroll.clientWidth>3))}"""
            )
            if st:
                errors.append((t["id"], tab))
        sb.locator("[title=返回工具箱]").evaluate("(n)=>n.click()")
    print("tested", len(cat["tools"]), "overflow", errors)
    assert not errors
    sb.locator(".tb-search-input").fill("vec_buffer")
    sb.locator("[data-tool=vec_buffer]").click()
    f = sb.locator("[data-param=layer] input[type=file]")
    f.set_input_files(
        dict(name=stem + ".csv", mimeType="text/csv", buffer=b"lon,lat,id\n105,30,1\n105,31,2\n")
    )
    from playwright.sync_api import expect
    pg.locator('.spatial-quick button').first.click()
    pg.get_by_text('确认导入',exact=True).click()
    expect(sb.locator("[data-param=layer] select")).to_have_value(stem, timeout=20000)
    distance = sb.locator("[data-param=distance_value] input")
    distance.fill("0")
    sb.locator(".tb-run-btn").click()
    assert sb.locator(".gp-status.err").count() == 1
    distance.fill("126")
    sb.locator('[title="返回工具箱"]').click()
    sb.locator("[data-tool=vec_buffer]").click()
    assert distance.input_value() == "126"
    sb.screenshot(path=str(out / "params-final.png"))
    sb.locator("[data-param=output_name] input").fill(stem + "_result")
    sb.locator("nav button").nth(1).click()
    sb.locator(".gp-box input").first.check()
    sb.locator("nav button").first.click()
    sb.locator(".tb-run-btn").click()
    sb.locator(".gp-status").first.wait_for(timeout=60000)
    print("run", sb.locator(".gp-status").inner_text()[:420])
    sb.screenshot(path=str(out / "buffer-real.png"))
    assert sb.locator(".gp-status.ok").count() == 1
    sb.locator("summary").first.click()
    msg = sb.locator(".gp-status pre").first.inner_text()
    folder = Path(msg.splitlines()[0])
    assert (folder / "run.json").exists()
    assert next(folder.glob("*.gpkg")).is_file()
    print("output", folder, flush=True)
    sb.locator('[title="返回工具箱"]').click()
    sb.locator("nav button").nth(2).click()
    sb.locator(".gp-record").first.click()
    print("restored", sb.locator("[data-param=output_name] input").input_value())
    assert sb.locator("[data-param=output_name] input").input_value() == stem + "_result_2"
    assert not exceptions, exceptions
    b.close()
