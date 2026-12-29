"""Serve the shipped bundle in a browser and use the real isolated desktop services via same-origin desktopAPI proxy."""
from pathlib import Path
import os
import json
import mimetypes
import urllib.error
import urllib.request
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
dist = (root / 'frontend/dist').resolve()
info = json.loads(os.environ['GIS_UI_TEST_RUNTIME'])
proxy_base = os.environ['GIS_UI_TEST_PROXY'].rstrip('/')
issues = []


def forward_proxy(r, u):
    target = proxy_base + u.path + (('?' + u.query) if u.query else '')
    hdrs = {}
    for k, v in r.request.headers.items():
        if k.lower() in ('x-gis-token', 'x-gis-workspace', 'content-type', 'authorization', 'x-gis-stream'):
            hdrs[k] = v
    body = r.request.post_data_buffer if r.request.method not in ('GET', 'HEAD') else None
    req = urllib.request.Request(target, data=body, headers=hdrs, method=r.request.method)
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            r.fulfill(
                status=resp.status,
                body=resp.read(),
                content_type=resp.headers.get('Content-Type') or 'application/json',
            )
    except urllib.error.HTTPError as err:
        r.fulfill(
            status=err.code,
            body=err.read(),
            content_type=err.headers.get('Content-Type') or 'text/plain; charset=utf-8',
        )


def route(r):
    u = urlparse(r.request.url)
    if u.hostname == 'wails.localhost':
        if u.path.startswith('/__studio/'):
            forward_proxy(r, u)
            return
        if os.getenv('STUDIO_UI_DEV')=='1':
            res = r.fetch(url='http://127.0.0.1:5280'+u.path+('?' + u.query if u.query else ''))
            r.fulfill(response=res)
            return
        f = (dist / (u.path.lstrip('/') or 'index.html')).resolve()
        if not f.is_relative_to(dist) or not f.is_file():
            r.fulfill(status=404, body='')
        else:
            mime = 'application/javascript' if f.suffix in ('.js', '.mjs') else mimetypes.guess_type(str(f))[0] or 'application/octet-stream'
            r.fulfill(body=f.read_bytes(), content_type=mime)
    elif u.hostname in ('127.0.0.1', 'localhost'):
        # Simulate Edge/WebView2 blocking direct loopback requests from wails.localhost
        issues.append(('direct-loopback-blocked', u.path))
        r.abort('blockedbyclient')
    else:
        r.abort()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ['GIS_CHROME'], headless=True, args=['--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width': 1480, 'height': 920})
    page.set_default_timeout(16000)
    page.on('requestfailed', lambda r: issues.append((urlparse(r.url).path, r.failure)) if urlparse(r.url).hostname in ('wails.localhost', '127.0.0.1') else None)
    page.on('response', lambda r: issues.append((urlparse(r.url).path, r.status)) if urlparse(r.url).hostname == 'wails.localhost' and r.status >= 400 else None)
    page.on('console', lambda m: issues.append(m.text[:260]) if m.type == 'error' and ('127.0.0.1' in m.text or '__studio' in m.text) else None)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)[:240]))
    if os.getenv('STUDIO_UI_DEV')=='1':
        # The desktop shell never uses Vite hot reload. Terminate only that development socket here.
        page.route_web_socket("ws://wails.localhost/**", lambda ws: ws.send('{"type":"connected"}'))
    page.route('**/*', route)
    page.add_init_script("""window.__GIS_SKIP_SPLASH__=true;const r=""" + json.dumps(info) + """;
    window.go={main:{App:{GetEngineRuntime:async()=>r,SetPendingChanges:async()=>{},
        GetEngineStatus:async()=>JSON.stringify(await (await fetch(window.location.origin+r.engineProxy+'/health',{headers:{'X-GIS-Token':r.token}})).json())}}};""")
    try:
        page.goto('http://wails.localhost/', wait_until='domcontentloaded')
        page.wait_for_function("()=>document.querySelector('[data-project-status]')?.textContent==='工程已保存'")
        page.locator('[title="插件商城"]').first.click()
        page.wait_for_function("""()=>document.querySelectorAll('.mkt-card').length>=13""")
        print('agent and core cards', page.locator('.mkt-card').count())
        for tab, minimum in [('Skill', 19), ('MCP', 7), ('办公插件', 2)]:
            page.locator('.mkt-cat-chip', has_text=tab).first.click()
            page.wait_for_function('n=>document.querySelectorAll(".mkt-card").length>=n', arg=minimum)
            print(tab, page.locator('.mkt-card').count())
            if tab=='MCP':
                ids=set(page.locator('[data-mcp]').evaluate_all("nodes=>nodes.map(el=>el.dataset.mcp)"))
                assert 'qgis-mcp' not in ids,ids
                assert {'gis-dual','arcgis-pro-mcp','gee-mcp','blender-mcp','illustrator','gis-studio-mcp','mcp-for-blender'} <= ids,ids
            if tab=='办公插件':
                assert page.locator('.mcp-office-open input').count()==1
                assert page.locator('.mkt-card').count()==2
            if tab == 'Skill':
                while page.get_by_text('查看技能清单', exact=True).count() > 0:
                    page.get_by_text('查看技能清单', exact=True).first.click()
                items = page.locator('.mkt-skill-entry').count()
                print('visible skills', items)
                assert items >= 400, items
        assert not errors, errors
        assert not issues, issues
    finally:
        print('UI errors', errors[:4], issues[:8])
        print('visible cards', page.locator('.mkt-card').count(), page.locator('.mkt-cat-chip').all_text_contents())
        print(page.locator('body').inner_text()[:420])
        browser.close()
