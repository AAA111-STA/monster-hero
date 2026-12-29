"""Browser regression against the three-layer local preview. All project edits stay in the page."""
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

URL = "http://127.0.0.1:5280/?preview=map"


def check(browser):
    page = browser.new_page(viewport={"width": 1660, "height": 860})
    page.add_init_script("window.__GIS_SKIP_SPLASH__=true")
    page.set_default_timeout(12000)
    saves, removals, errors, hosts = [], [], [], set()
    page.on("pageerror", lambda error: errors.append(str(error)))
    offline = False

    def intercept(route):
        req = route.request
        url = urlparse(req.url)
        if url.path == "/project" and req.method == "GET":
            response = route.fetch()
            data = response.json()
            data["ui"]["studios"] = {}
            return route.fulfill(response=response, json=data)
        if url.path in ("/project/save", "/layers/reorder", "/layers/remove"):
            if req.method == "POST":
                if url.path == "/project/save":
                    saves.append(req.post_data_json["ui"])
                if url.path == "/layers/remove":
                    removals.append(url.path)
            return route.fulfill(json={"ok": True}, headers={"Access-Control-Allow-Origin": "*"})
        if (url.hostname or "").endswith(".arcgisonline.com"):
            hosts.add(url.hostname)
            if offline or url.hostname.startswith("services."):
                return route.abort()
        return route.continue_()

    page.route("**/*", intercept)
    page.goto(URL, wait_until="domcontentloaded")
    q = page.locator
    q(".map-tools").wait_for()
    q('[title="地图"]').first.click()
    gallery = q('[title^="切换多源在线底图"]')
    gallery.click()
    expect(q('[data-basemap^="esri-"]')).to_have_count(12)
    q(".basemap-search").fill("WorldTopo")
    expect(q(".basemap-item")).to_have_count(1)
    with page.expect_response(lambda r: "/World_Topo_Map/MapServer/tile/" in r.url and r.ok):
        q('[data-basemap="esri-topo"]').click()
    assert {"services.arcgisonline.com", "server.arcgisonline.com"} <= hosts
    offline = True
    gallery.click()
    q('[data-basemap="esri-hybrid"]').click()
    q(".esri-retry").wait_for()
    offline = False
    with page.expect_response(lambda r: "/World_Imagery/MapServer/tile/" in r.url and r.ok):
        q(".esri-retry button").first.click()
    expect(q(".esri-retry")).to_have_count(0)
    q(".map-tools").get_by_text("卷帘对比", exact=True).first.click()
    expect(q('.rs-swipe-toolbar option[value^="base:esri-"]')).to_have_count(12)
    q('[title^="SCI 制图布局"]').first.click()
    q(".carto-paper-sheet").wait_for()
    rows = q(".carto-layer-card")
    expect(rows).to_have_count(3)
    legend = q(".carto-legend-entry")
    expect(legend).to_have_count(3)
    names = q(".carto-layer-name").all_inner_texts()
    rows.nth(1).locator(".layout-remove-layer").click()
    expect(rows).to_have_count(2)
    expect(legend).to_have_count(2)
    expect(legend.filter(has_text=names[1])).to_have_count(0)
    page.wait_for_timeout(1100)  # Autosave debounce.
    assert len(saves[-1]["layers"]) == 3
    assert len(saves[-1]["studios"]["cartography"]["removedLayerIds"]) == 1
    page.keyboard.press("Control+z")
    expect(legend).to_have_count(3)
    expect(q(".carto-layer-name")).to_have_text(names)
    q(".carto-layer-name").nth(1).click()
    page.keyboard.press("Delete")
    expect(rows).to_have_count(2)
    rows.first.locator('[title="下移一层"]').click()
    expect(q(".carto-layer-name")).to_have_text([names[2], names[0]])
    q(".layout-removed-layers summary").click()
    q(".layout-removed-layers button").first.click()
    expect(rows).to_have_count(3)
    expect(legend).to_have_count(3)
    q(".carto-ribbon-tab").nth(1).click()
    select = q('select:has(option[value="esri-hybrid"])').first
    expect(select.locator('option[value^="esri-"]')).to_have_count(12)
    with page.expect_response(lambda r: "/World_Topo_Map/MapServer/tile/" in r.url and r.ok):
        select.select_option("esri-topo")
    assert not removals and not errors, (removals, errors)
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", args=["--enable-unsafe-swiftshader"])
        try:
            check(browser)
            print("Basemap and layout checks passed")
        finally:
            browser.close()
