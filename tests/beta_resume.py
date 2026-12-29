"""End-to-end test with separate engine, profile and two browser sessions. Requires dev server on 5280."""
from pathlib import Path
import json
import os
import socket
import subprocess
import tempfile
import time
from urllib.request import urlopen, Request
from urllib.parse import urlsplit
from docx import Document
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
PYTHON=ROOT/'runtime/venv/Scripts/python.exe'
with socket.socket() as s:
    s.bind(('127.0.0.1',0))
    port=s.getsockname()[1]
base='http://127.0.0.1:'+str(port)

def api(path,data=None):
    return json.load(urlopen(Request(base+path,headers={'Content-Type':'application/json'},
                 data=json.dumps(data).encode() if data is not None else None),timeout=15))

def server(home):
    proc=subprocess.Popen([str(PYTHON),'-B',str(ROOT/'engine/gis_engine.py')],cwd=ROOT,
        env={**os.environ,'GIS_STUDIO_HOME':str(home),'GIS_STUDIO_ENGINE_PORT':str(port),
             'GIS_STUDIO_ENGINE_TOKEN':'','PYTHONUTF8':'1'},creationflags=subprocess.CREATE_NO_WINDOW)
    for _ in range(60):
        try:
            if api('/session').get('ok'):return proc
        except OSError:
            time.sleep(.25)
        if proc.poll() is not None:break
    proc.terminate()
    raise RuntimeError('engine startup failed')

def route(r):
    u=urlsplit(r.request.url)
    if u.port==5280:return r.continue_()
    if u.port==18771:return r.continue_(url=r.request.url.replace(':18771/',':'+str(port)+'/'))
    return r.abort()

def page(b):
    p=b.new_page(viewport={'width':1660,'height':900})
    p.set_default_timeout(22000)
    p.on('dialog',lambda d:d.accept())
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script('window.__GIS_SKIP_SPLASH__=true')
    p.route('**/*',route)
    p.goto('http://127.0.0.1:5280/?preview=beta',wait_until='domcontentloaded')
    saved(p)
    return p

def saved(p):
    p.wait_for_timeout(900)
    expect(p.locator('[data-project-status]')).to_have_text('工程已保存',timeout=20000)

with tempfile.TemporaryDirectory(dir=ROOT/'build/qa') as home,sync_playwright() as pw:
    home=Path(home)
    root=home/'研究区'
    root.mkdir()
    src=root/'draft.py'
    src.write_text('print(12345)',encoding='utf8')
    data=root/'places.csv'
    data.write_text('lon,lat,LST,NDVI\n106,29,1,3\n107,30,2,1\n',encoding='utf8')
    d=Document()
    d.add_paragraph('ORIGINAL')
    d.save(home/'test.docx')
    errors=[]
    proc=server(home)
    browser=pw.chromium.launch(channel='msedge',args=['--enable-unsafe-swiftshader'])
    try:
        api('/workspace',{'path':str(root)})
        api('/load-file',{'path':str(data),'sourceCrs':'EPSG:4326'})
        p=page(browser)
        q=p.locator
        q('.monaco-editor .view-lines').first.click()
        p.keyboard.press('Control+a')
        p.keyboard.insert_text("print('UNSAVED_745')")
        q('.panel-tab').filter(has_text='科研图表').first.click()
        q('.research-charts select').first.select_option('bar')
        q('[title="插件商城"]').first.click()
        q('.mkt-cat-chip').filter(has_text='办公').click()
        q('.mcp-office-open input').set_input_files(str(home/'test.docx'))
        q('.office-reader article').wait_for()
        q('.office-view-toggle').click()
        q('input[value="ORIGINAL"]').first.fill('WORD_DRAFT')
        saved(p)
        state=api('/project')
        assert 'UNSAVED_745' in state['ui']['drafts']['draft.py']['content']
        win=state['ui']['resume']['officeWindows'][0]
        assert win['draft']['value'][0]=='WORD_DRAFT'
        assert src.read_text()=='print(12345)' and Document(root/win['name']).paragraphs[0].text=='ORIGINAL'
        p.context.close()
        proc.terminate()
        proc.wait(15)
        proc=server(home)
        p=page(browser)
        q=p.locator
        expect(q('input[value="WORD_DRAFT"]').first).to_be_visible(timeout=12000)
        expect(q('.research-charts select').first).to_have_value('bar')
        assert 'UNSAVED_745' in q('.monaco-editor .view-lines').first.inner_text()
        assert Path(api('/workspace')['path'])==root
        assert len(api('/project')['layers'])==1
        print('PASS session restart: last workspace, layer, chart, unsaved code and Word draft')
        q('[title="最小化"]').last.click()
        q('[title^="可视化空间建模"]').first.click()
        v=q('.flow-viewport')
        v.wait_for()
        p.wait_for_timeout(400)
        assert q('.flow-node').count()==0
        q('[aria-label="工作流模板"]').select_option(label='监督分类与验证')
        node=q('.flow-node').first
        node.wait_for()
        p.wait_for_timeout(500)
        a=node.bounding_box()
        zone=v.bounding_box()
        p.mouse.move(a['x']+36,a['y']+34)
        p.mouse.down()
        p.mouse.move(a['x']+51,zone['y']+10,steps=10)
        p.mouse.up()
        saved(p)
        assert 0<=node.bounding_box()['y']-zone['y']<=8
        p.reload(wait_until='domcontentloaded')
        saved(p)
        v.wait_for()
        assert 0<=node.bounding_box()['y']-v.bounding_box()['y']<=8
        assert q('.flow-viewport [data-edge]').count()==4
        print('PASS workflow top placement, connections and active workspace view')
        assert not errors,errors
    finally:
        browser.close()
        proc.terminate()
        proc.wait(15)
