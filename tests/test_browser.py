"""Offline browser tests using local Vite modules and synthetic Office files."""
from pathlib import Path
import base64
import io
import os
import socket
import subprocess
import time
import urllib.request
import zipfile
from playwright.sync_api import sync_playwright
import openpyxl
import pymupdf as fitz
from docx import Document
from pptx import Presentation

root=Path(__file__).resolve().parents[1]
frontend=root/'frontend'
buf=io.BytesIO()
word=Document()
word.add_paragraph('原始文字')
word.add_table(1,1).cell(0,0).text='表头'
word.sections[0].header.paragraphs[0].text='保持页眉'
word.save(buf)
book=openpyxl.Workbook()
ws=book.active
ws.append([2,3,'=A1+B1'])
ws.cell(1,129).value='宽表右侧'
book.create_sheet('其他工作表')['B2']='原始文字'
xlsx=io.BytesIO()
book.save(xlsx)
pdf=fitz.open()
pdf.new_page()
pdf.set_metadata({'subject':'原有主题'})
ppt=Presentation()
for k in range(2):
    s=ppt.slides.add_slide(ppt.slide_layouts[1])
    s.shapes.title.text='标题'+str(k)
    s.placeholders[1].text='内容'+str(k)
pptx=io.BytesIO()
ppt.save(pptx)
files={n:base64.b64encode(b).decode() for n,b in [
    ('test.docx',buf.getvalue()),('test.xlsx',xlsx.getvalue()),
    ('test.pdf',pdf.tobytes()),('test.pptx',pptx.getvalue())]}
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    port=sock.getsockname()[1]
url='http://127.0.0.1:'+str(port)
node=str(root/'agent-runtime/node/node.exe')
proc=subprocess.Popen([node,'node_modules/vite/bin/vite.js','--port',str(port),'--host','127.0.0.1'],cwd=frontend,creationflags=subprocess.CREATE_NO_WINDOW)
try:
    for i in range(100):
        try:
            urllib.request.urlopen(url,timeout=1).close()
            break
        except OSError:time.sleep(.1)
    with sync_playwright() as pw:
        options={'headless':True}
        options['executable_path']=next(str(path) for path in [
            Path(os.environ.get('GIS_CHROME','')), Path(pw.chromium.executable_path),
            Path(os.environ.get('ProgramFiles(x86)',''))/'Microsoft/Edge/Application/msedge.exe',
            Path(os.environ.get('ProgramFiles',''))/'Google/Chrome/Application/chrome.exe',
        ] if path.is_file())
        browser=pw.chromium.launch(**options)
        page=browser.new_page(viewport={'width':1400,'height':890})
        page.set_default_timeout(14000)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route(url+'/',lambda r:r.fulfill(content_type='text/html',body='<div id="root"></div>'))
        page.goto(url)
        page.evaluate("""async files=>{
          const preamble=(await import('/@react-refresh')).default;
          preamble.injectIntoGlobalHook(window);
          window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
          const {React,createRoot}=await import('/tests/browser-entry.ts');
          const root=createRoot(document.querySelector('#root'));
          const {OfficeFileWindows}=await import('/src/components/OfficeFileWindows.tsx');
          window.outputs={};
          const orig=window.fetch;
          window.fetch=async(url,init)=>{
            if(typeof url!=='string'||!url.includes('/workspace/file/'))return orig(url,init);
            const req=JSON.parse(init.body);
            if(url.endsWith('save-binary')){
              if(files[req.name] || req.revision!=='missing')throw Error('original would be overwritten');
              window.outputs[req.name.split('.').pop()]=req.contentBase64;
              return Response.json({ok:true,revision:'1'});
            }
            return Response.json({name:req.name,contentBase64:files[req.name],revision:'0'});
          };
          window.openTest=(name,restore=false)=>{
            if(!restore)window.session={id:name,name,ext:name.split('.').pop(),x:15,y:15,w:900,h:680,z:1,maximized:false,minimized:false};
            root.render(React.createElement(OfficeFileWindows,{
              key:name+String(restore),windows:[structuredClone(window.session)],
              onFocus:()=>{},onSaved:()=>{},onUpdate:(_,patch)=>Object.assign(window.session,patch),onClose:()=>{}}));
          };
          window.showMarket=async()=>{
            const {MarketplacePanel}=await import('/src/components/MarketplacePanel.tsx');
            const noop=()=>{};
            window.fetch=async()=>Response.json({plugins:[],servers:[],packs:[]});
            root.render(React.createElement(MarketplacePanel,{t:{},locale:'zh',externalAgents:[],kernelReady:false,
              onExternalAgentsUpdated:noop,onOpenLibrary:noop,onOpenMapLayout:noop}));
          };
        }""",files)
        def edit(ext,selector,value):
            page.evaluate('n=>window.openTest(n)','test.'+ext)
            reader=page.locator('.office-reader')
            expect_selector={'docx':'article','pptx':'.office-slide span','xlsx':'table td','pdf':'canvas'}[ext]
            reader.locator(expect_selector).first.wait_for()
            if ext=='pptx':
                assert '标题0' in reader.inner_text()
                reader.get_by_text('下一页',exact=True).click()
                reader.get_by_text('标题1',exact=True).wait_for()
            if ext=='xlsx':
                assert '2' in reader.locator('table').inner_text()
                reader.get_by_label('列范围').select_option('128')
                reader.get_by_text('宽表右侧',exact=True).wait_for()
            page.locator('.office-view-toggle').click()
            page.locator(selector).first.fill(value)
            page.wait_for_function('!!window.session.draft')
            page.evaluate('()=>window.openTest(window.session.name,true)')
            page.wait_for_function('s=>document.querySelector(s[0])?.value===s[1]',arg=[selector,value])
            print(ext,'draft restored')
            page.locator('[data-save-office]').click()
            page.wait_for_function('s=>!!outputs[s]',arg=ext)
            data=page.evaluate('s=>outputs[s]',ext)
            return io.BytesIO(base64.b64decode(data))
        doc=Document(edit('docx','input','改后正文'))
        assert doc.paragraphs[0].text=='改后正文'
        assert doc.sections[0].header.paragraphs[0].text=='保持页眉'
        assert doc.tables[0].cell(0,0).text=='表头'
        print('DOCX ok')
        out=openpyxl.load_workbook(edit('xlsx','td input','10'))
        print('xlsx actual',out.active['A1'].value,out.active['C1'].value)
        assert out.active['C1'].value=='=A1+B1' and out.active['A1'].value==10
        assert out['其他工作表']['B2'].value=='原始文字'
        print('XLSX ok')
        deck=Presentation(edit('pptx','label:nth-of-type(2) textarea','只改第1页'))
        assert deck.slides[0].placeholders[1].text=='只改第1页'
        assert deck.slides[1].shapes.title.text=='标题1'
        print('PPTX ok')
        result=fitz.open(stream=edit('pdf','textarea','重庆研究区').getvalue(),filetype='pdf')
        assert result.metadata['subject']=='原有主题'
        first=result[0]
        assert first.first_annot.info['content']=='重庆研究区'
        page.wait_for_selector('canvas')
        print('PDF ok')
        page.evaluate('window.showMarket()')
        page.wait_for_selector('.mkt-cat-chip')
        assert page.locator('.mkt-cat-chip').all_text_contents()==['智能体插件','Skill','MCP','办公插件']
        page.locator('.mkt-cat-chip').last.click()
        assert page.locator('.mkt-card').count()==2 and page.locator('.mcp-office-open input').count()==1
        print('marketplace 4 tabs, viewer and two document exports ok')
        page.evaluate("""async()=>{
          const {React,createRoot}=await import('/tests/browser-entry.ts');
          const {ChartsPanel}=await import('/src/components/ChartsPanel.tsx');
          const {DICT}=await import('/src/i18n.ts');
          const container=document.createElement('div');
          container.style='height:410px;width:980px';
          document.body.replaceChildren(container);
          const root=createRoot(container);
          window.draw=rows=>root.render(React.createElement(ChartsPanel,{t:DICT.zh,layer:{
            name:'Preview',id:'test',rows,featureCount:rows.length,
            columns:Object.keys(rows[0]),numericColumns:Object.keys(rows[0])
          }}));
          draw([{Id:0}]);
        }""")
        page.get_by_text('单条观测',exact=True).wait_for()
        page.evaluate("draw([{Id:1,x:-1,y:2,c:3},{Id:2,x:1,y:4,c:3},{Id:3,x:null,y:6,c:3},{Id:4,x:'',y:7,c:3}])")
        page.get_by_text('自动分箱 (2)',exact=True).wait_for(state='attached')
        chart=page.locator('svg.rc-chart')
        assert 'n = 2' in chart.text_content() and '100%' in chart.text_content()
        assert chart.bounding_box()['height']>280
        kinds=page.get_by_label('图表类型')
        kinds.select_option('bar')
        assert chart.locator('rect[fill="#c65015"]').count()==1
        kinds.select_option('scatter')
        assert 'R² = 1.000' in chart.text_content()
        kinds.select_option('corr')
        assert '—' in chart.text_content() and 'NaN' not in chart.inner_html()
        page.get_by_text('放大查看',exact=True).click()
        page.wait_for_selector('.research-charts.enlarged')
        page.keyboard.press('Escape')
        page.wait_for_selector('.research-charts:not(.enlarged)')
        for ext,label in [('svg','导出 SVG'),('png','导出高清 PNG')]:
            with page.expect_download() as download:
                page.get_by_text(label,exact=True).click()
            raw=download.value.path().read_bytes()
            if ext=='png':
                assert int.from_bytes(raw[16:20],'big')==3040
            else:
                assert b'fill="white"' in raw and b'viewBox' in raw
        print('research charts, valid values and exports ok')
        page.evaluate("""async()=>{
          const {React,createRoot}=await import('/tests/browser-entry.ts');
          const {McpWorkbench}=await import('/src/components/McpWorkbench.tsx');
          const node=document.createElement('div');
          document.body.replaceChildren(node);
          const task_id={type:'string'},layer_id={type:'string'},session_id={type:'string'};
          const tools=Object.entries({
            gis_begin_task:{},gis_get_context:{task_id},gis_end_task:{task_id},
            gis_select_session:{task_id,application:{enum:['arcgis_pro','arcmap']},session_id},
            gis_add_layer:{task_id},gis_buffer_selected:{task_id,layer_id},gis_get_job:{job_id:{type:'string'}}
          }).map(([name,properties])=>({name,inputSchema:{properties}}));
          window.fetch=async(url,init)=>{
            const body=JSON.parse(init.body);
            if(body.method==='probe')return Response.json({tools});
            const pending=body.name==='gis_buffer_selected';
            return Response.json({uid:body.name,at:Date.now(),id:'gis-dual',name:body.name,files:[],
              pending,jobId:pending?'qa-job':undefined,
              text:JSON.stringify(body.name==='gis_add_layer'?{result:{layer_id:'pro-layer'}}:
                pending?{status:'running'}:{id:'qa-task',state:'active',session_id:'pro-session'})});
          };
          createRoot(node).render(React.createElement(McpWorkbench,{item:{id:'gis-dual',installedLocally:true,enabled:true},onMap:()=>{}}));
        }""")
        page.get_by_text('检测连接 · 查看工具').click()
        page.locator('.run-native-tool').click()
        page.locator('.mcp-result pre').wait_for()
        page.get_by_label('选择 MCP 工具').select_option('gis_get_context')
        assert page.get_by_label('task_id').input_value()=='qa-task'
        select=page.get_by_label('选择 MCP 工具')
        select.select_option('gis_add_layer')
        page.locator('.run-native-tool').click()
        page.locator('.mcp-result pre').filter(has_text='pro-layer').wait_for()
        select.select_option('gis_buffer_selected')
        assert page.get_by_label('layer_id').input_value()=='pro-layer'
        page.locator('.run-native-tool').click()
        page.get_by_text('等待桌面端',exact=True).wait_for()
        select.select_option('gis_get_job')
        assert page.get_by_label('job_id').input_value()=='qa-job'
        select.select_option('gis_select_session')
        page.get_by_label('application').select_option('arcgis_pro')
        page.locator('.run-native-tool').click()
        page.locator('.mcp-result pre').filter(has_text='pro-session').wait_for()
        assert page.get_by_label('session_id').input_value()==''
        page.get_by_label('session_id').fill('pro-session')
        page.get_by_label('application').select_option('arcmap')
        assert page.get_by_label('session_id').input_value()==''
        select.select_option('gis_buffer_selected')
        assert page.get_by_label('layer_id').input_value()==''
        print('GIS task, layer, job and session handoff (fixture) ok')
        page.evaluate("""async()=>{
          const {React,createRoot}=await import('/tests/browser-entry.ts');
          const {BlenderShelf}=await import('/src/components/BlenderShelf.tsx');
          const {researchStyle}=await import('/src/components/researchBasemap.ts');
          const styles=[researchStyle(false),researchStyle(true)];
          for (const style of styles) {
            const url=Object.values(style.sources)[0].tiles[0];
            if (url.includes('cartocdn.com')&&!url.includes('?key=')) throw Error('missing CARTO key');
          }
          if (JSON.stringify(styles[0].layers[0].paint)===JSON.stringify(styles[1].layers[0].paint)
            && !styles[0].sources['carto-light'].tiles[0].includes('cartocdn.com')) throw Error('missing contrast');
          const node=document.createElement('div');
          document.body.replaceChildren(node);
          const png=document.createElement('canvas');
          png.width=80;png.height=40;
          window.fetch=async(_,init)=>{
            const body=JSON.parse(init.body);
            if(body.method==='blender-results') return Response.json({rows:[{uid:'a',at:1,files:['test.png','test.glb']}]});
            if(body.method==='preview'&&body.uid==='a'&&body.index===0)
              return Response.json({name:'test.png',base64:png.toDataURL().split(',')[1],type:'image/png'});
            throw Error('unexpected preview');
          };
          window.addEventListener('studio-blender-transfer',e=>window.__transfer=e.detail);
          createRoot(node).render(React.createElement(BlenderShelf,{target:'figures'}));
        }""")
        page.get_by_title('打开 Blender 结果').click()
        page.get_by_alt_text('test.png').wait_for()
        page.get_by_text('置入分析图排版',exact=True).click()
        page.wait_for_function("window.__transfer?.target==='figures'")
        assert page.evaluate("window.__transfer.aspect===2 && window.__transfer.title==='test.png'")
        print('Blender render placement and basemap fallback (fixture) ok')
        assert not errors,errors
        browser.close()
finally:
    proc.terminate()
    proc.wait(15)
