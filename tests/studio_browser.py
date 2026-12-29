"""End-to-end studio checks. Use the isolated engine on 18768 and the Vite server on 5280."""
import json
import struct
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from shutil import copyfile
from uuid import uuid4
from xml.etree import ElementTree as ET

from playwright.sync_api import sync_playwright

out = Path('build/qa/studio-audit')
base = 'http://127.0.0.1:18768'
root = Path(json.load(urlopen(base + '/workspace'))['path'])
assert root.resolve().is_relative_to((out / 'isolated').resolve())
run_id = 'qa_' + uuid4().hex[:6]
# Keep previous snapshots intact. A repeat run must not add layers to a previous fixture.
workspace = (out / 'isolated' / run_id).resolve()
(workspace / 'sample_data').mkdir(parents=True)
fixture = Path("sample_data/beijing_sentinel2_6band.tif")
copyfile(out / 'isolated' / 'scripts' / fixture, workspace / fixture)
with urlopen(Request(base + '/workspace', data=json.dumps({'path': str(workspace)}).encode(),
                     headers={'Content-Type': 'application/json'})) as resp:
    assert Path(json.load(resp)['path']) == workspace


def intercept(route):
    u = urlparse(route.request.url)
    if u.port == 5280:
        return route.continue_()
    if u.port == 18765:
        return route.continue_(url=route.request.url.replace(':18765/', ':18768/'))
    return route.abort()


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='msedge', args=['--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width': 1280, 'height': 720})
    errors = []
    page.on('pageerror', lambda exc: errors.append(exc.stack[:360]))
    page.route('**/*', intercept)
    page.add_init_script('window.__GIS_SKIP_SPLASH__=true')
    page.set_default_timeout(12000)

    def navigate(label):
        page.locator(f'[title^="{label}"]').first.click()
        page.wait_for_timeout(650)

    def text(label):
        return page.get_by_text(label, exact=True).first

    def snap(name):
        page.screenshot(path=out / (name + '.png'))

    def save(label, name):
        with page.expect_download(timeout=20000) as event:
            text(label).click()
        event.value.save_as(out / name)

    def open_app():
        page.goto('http://127.0.0.1:5280/', wait_until='domcontentloaded')
        page.locator('[title^="可视化空间建模"]').first.wait_for()
        page.wait_for_timeout(1500)

    try:
        open_app()
        navigate('可视化空间建模')
        with page.expect_response(lambda r: '/workflow/ai-generate' in r.url and r.request.method == 'POST'):
            page.locator('[aria-label="工作流模板"]').select_option(label='遥感指数')
        page.wait_for_timeout(350)
        page.locator('.flow-node', has_text='NDVI').wait_for()
        page.locator('[aria-label="工作流名称"]').fill(run_id)
        page.locator('[placeholder="工作区相对路径或完整路径"]').fill('missing.tif')
        text('运行工作流').click()
        page.locator('.flow-info', has_text='找不到输入文件').wait_for(timeout=60000)
        assert '已跳过' in page.locator('.flow-main').inner_text()
        snap('workflow-error')
        page.locator('[placeholder="工作区相对路径或完整路径"]').fill('sample_data/beijing_sentinel2_6band.tif')
        page.locator('.flow-node', has_text='NDVI').click()
        page.locator('.flow-field', has_text='输出指数图层名称').locator('input').fill(run_id)
        text('运行工作流').click()
        page.locator('.flow-info', has_text='运行完成').wait_for(timeout=90000)
        snap('workflow-live')
        print(page.locator('.flow-info').inner_text())
        page.get_by_text('分析结果', exact=True).last.click()
        page.locator('.anwin-hub').wait_for()
        snap('models-live')
        page.locator('.anwin-hub .gis-float-win-header button').last.click()
        navigate('SCI 制图布局')
        page.wait_for_timeout(1000)
        snap('layout-live')
        page.locator('.carto-ribbon-tab').last.click()
        save('导出 PNG (300 DPI)', 'live-300.png')
        text('600 DPI').click()
        save('导出 PNG (600 DPI)', 'live-600.png')
        for dpi in (300, 600):
            data = (out / f'live-{dpi}.png').read_bytes()
            assert struct.unpack('>II', data[16:24]) == tuple(round(n * dpi / 25.4) for n in (178, 120))
            assert data[37:41] == b'pHYs' and int.from_bytes(data[41:45], 'big') == round(dpi / .0254)
        page.locator('.carto-ribbon-tab').first.click()
        text('2x2').click()
        page.wait_for_timeout(1350)
        page.locator('.carto-ribbon-tab').last.click()
        save('分层 SVG', 'live-multi.svg')
        root_svg = ET.parse(out / 'live-multi.svg')
        assert len(root_svg.findall('.//{*}image')) == 4
        assert all('('+letter+')' in (out/'live-multi.svg').read_text(encoding='utf8') for letter in 'abcd')
        text('300 DPI').click()
        page.wait_for_timeout(1800)
        state = json.load(urlopen(base + '/project'))
        assert state['ui']['studios']['workflow']['title'] == run_id
        assert state['ui']['studios']['cartography']['subplotMode'] == '2x2'
        open_app()
        navigate('可视化空间建模')
        assert page.locator('[aria-label="工作流名称"]').input_value() == run_id
        navigate('SCI 制图布局')
        assert page.locator('.carto-subplot-cell').count() == 4
        text('1x1').click()
        page.wait_for_timeout(1200)
        assert not errors, errors
        print('PASS', run_id, 'failure, calculation, models, PNG, SVG, session restore')
    except Exception:
        snap('studio-debug')
        print('browser errors', errors[:3])
        print('UI', page.locator('body').inner_text()[:470])
        raise
    finally:
        browser.close()
