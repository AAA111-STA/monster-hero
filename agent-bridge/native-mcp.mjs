import { callDualGis, gisReply, publishDualGis, studioGisInfo } from './dual-gis.mjs';
import { combinedGee, callGee } from './gee-studio.mjs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { mkdir, writeFile, readFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve, relative, isAbsolute, basename, extname, delimiter } from 'node:path';
import { homedir } from 'node:os';

const home = homedir();
const records = [
  [
    'gis-dual',
    'ArcGIS Pro + ArcMap · 双端 GIS',
    '后台运行，结果返回后保留当前视图。先开始任务，再读取地图。缓冲区等空间文件自动加入地图，导出的 PDF 可直接预览。',
    'Background ArcGIS Pro and ArcMap tasks, geoprocessing and layout export.',
  ],
  [
    'arcgis-pro-mcp',
    'ArcGIS Pro · ArcPy',
    '在 Pro Python 环境运行 ArcPy，指定输出文件后加载地图。',
    'Run ArcPy and import its spatial output.',
  ],
  [
    'gee-mcp',
    'Google Earth Engine · geeViz',
    '检索数据、运行 Python、回传最新地图图层。其他图层用 gee_publish_layer 按名称加入。',
    'Studio Python, EE layers, pixel queries and GeoTIFF.',
  ],
  [
    'geeviz',
    'GEE · geeViz',
    '调用本机 geeViz 服务，检索和处理遥感影像。',
    'Use the locally installed geeViz MCP.',
  ],
  [
    'blender-mcp',
    'Blender · GIS Studio',
    '本机后台渲染。GLB 可在学习台旋转查看，PNG 可直接置入分析图排版和制图室。',
    'Return GLB models to Learning Studio and PNG renders to both layout editors.',
  ],
  [
    'illustrator',
    'Adobe Illustrator · 矢量图',
    '通过本机 Illustrator MCP 处理图稿，导出 SVG、PDF 或 PNG。',
    'Local Illustrator editing and export.',
  ],
  ['gis-studio-mcp', 'GIS Studio', '工作台图层、工具箱与项目。', 'Studio layers, toolbox and projects.'],
  [
    'mcp-for-blender',
    'Blender · 社区扩展',
    '使用 uvx 和配套插件连接已打开的 Blender，首次启动可能联网。',
    'Community add-on via uvx. May download on first use.',
  ],
];
const ids = new Set(records.map((r) => r[0]));
const first = (...paths) => paths.find((p) => p && existsSync(p) && statSync(p).isFile());
const pythonOnPath = () =>
  first(
    ...(process.env.PATH || '')
      .split(delimiter)
      .filter((p) => isAbsolute(p) && !p.includes('WindowsApps'))
      .map((p) => join(p, 'python.exe')),
  );

// Keep a real stdio session alive across calls (including GIS task and job IDs).
class Session {
  constructor(spec, onClose) {
    this.pending = new Map();
    this.next = 0;
    this.child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      windowsHide: true,
      stdio: 'pipe',
      env: spec.env,
    });
    const close = (reason) => {
      if (this.closed) return;
      this.closed = true;
      for (const { reject } of this.pending.values()) reject(new Error(reason));
      this.pending.clear();
      onClose();
    };
    this.child.once('error', (e) => close(e.message));
    this.child.once('close', (code) => close('MCP 已退出 (' + code + ')，请检查本机服务与运行环境。'));
    this.child.stdin.on('error', (e) => close(e.message));
    this.child.stderr.resume();
    createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.method) {
        if (msg.id != null)
          this.send(
            msg.method === 'ping'
              ? { id: msg.id, result: {} }
              : { id: msg.id, error: { code: -32601, message: 'Unsupported client method' } },
          );
        return;
      }
      const waiter = this.pending.get(msg.id);
      if (!waiter) return;
      if (msg.error) waiter.reject(new Error(msg.error.message));
      else waiter.resolve(msg.result);
    });
    this.ready = this.initialize();
  }
  send(body) {
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n');
  }
  request(method, params, timeout = 180000) {
    if (this.closed) return Promise.reject(new Error('MCP 已断开'));
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.closed)
          this.send({ method: 'notifications/cancelled', params: { requestId: id, reason: 'timeout' } });
        reject(new Error('MCP 响应超时，请先核实宿主中的执行状态。'));
      }, timeout);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.send({ id, method, params });
    }).finally(() => this.pending.delete(id));
  }
  async initialize() {
    const info = await this.request(
      'initialize',
      {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'GIS Studio', version: '0.2.0' },
      },
      60000,
    );
    this.send({ method: 'notifications/initialized' });
    const tools = [];
    let cursor;
    do {
      const page = await this.request('tools/list', cursor ? { cursor } : {}, 60000);
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor && tools.length < 2000);
    if (!tools.length) throw new Error('MCP 未返回工具');
    this.tools = tools;
    return { tools, serverInfo: info.serverInfo, instructions: info.instructions };
  }
  stop() {
    if (!this.closed) {
      this.child.stdin.end();
      this.child.kill();
    }
  }
}
const supported = /\.(?:png|jpe?g|webp|pdf|svg|ai|eps|tiff?|geojson|shp|gpkg|csv|glb|blend|xlsx|pptx|docx|zip)$/i;
function collectFiles(value, base) {
  const found = new Set();
  function visit(v, depth) {
    if (!v || depth > 10 || found.size >= 30) return;
    if (typeof v === 'object') {
      if (Array.isArray(v)) {
        for (const x of v.slice(0, 100)) visit(x, depth + 1);
      } else
        for (const [key, x] of Object.entries(v).slice(0, 120))
          if (!['layers', 'data', 'events', 'features', 'coordinates'].includes(key)) visit(x, depth + 1);
      return;
    }
    if (typeof v !== 'string' || v.length > 8000000) return;
    if (/^\s*[\[{]/.test(v)) {
      try {
        visit(JSON.parse(v), depth + 1);
        return;
      } catch {}
    }
    for (const raw of v.split(/\r?\n/).slice(0, 120)) {
      const p = raw
        .trim()
        .replace(/^(?:saved|exported|output|file|path)(?: to)?\s*[:：]\s*/i, '')
        .replace(/^["']|["']$/g, '');
      if (p.length > 1024 || !supported.test(p) || p.startsWith('\\\\') || p.includes('://')) continue;
      const f = resolve(base, p);
      if (!isAbsolute(p) && relative(base, f).startsWith('..')) continue;
      try {
        if (statSync(f).isFile()) found.add(realpathSync(f));
      } catch {}
    }
  }
  visit(value, 0);
  return [...found];
}
export function createNativeHub({ root, engine, readSettings, detect, uvx, emit }) {
  const node = first(join(root, 'agent-runtime', 'node', 'node.exe'), process.execPath);
  const sessions = new Map(),
    history = [],
    failures = new Map();
  // Persist result references only. Console text and remote tile URLs can contain credentials.
  const dataDir = join(process.env.GIS_STUDIO_HOME || root, 'data');
  const recentFile = join(dataDir,'mcp-recent.json');
  const isBlenderOutput = r => ['blender-mcp','mcp-for-blender'].includes(r.id) &&
    !r.failed && r.files.some(p => /\.(png|jpe?g|webp|glb)$/i.test(p));
  const restored = readFile(recentFile,'utf8').then(raw=>{
    const rows=JSON.parse(raw);
    if(Array.isArray(rows))history.push(...rows.filter(r=>r&&Array.isArray(r.files)&&r.uid&&r.workspace).slice(0,80));
  }).catch(()=>{});
  let saving=restored;
  async function remember(row){
    await restored;
    history.unshift(row);
    // Keep the last 20 renders available even after a long run of other MCP jobs.
    const renders = new Set(history.filter(isBlenderOutput).slice(0,20));
    const older = history.splice(60);
    history.push(...older.filter(r=>renders.has(r)));
    saving=saving.then(async()=>{
      await mkdir(dataDir,{recursive:true});
      const temp=recentFile+'.'+randomUUID()+'.tmp';
      const records=history.map(({uid,id,name,workspace,at,failed,files,sync,pending,jobId,loadedFiles,importWarning})=>({
        uid,id,name,workspace,at,failed,files,sync,pending,jobId,loadedFiles,importWarning,text:'上次会话记录。临时日志不保留。'
      }));
      try{
        await writeFile(temp,JSON.stringify(records),{flag:'wx',mode:0o600});
        await rename(temp,recentFile);
      }finally{await unlink(temp).catch(()=>{});}
    }).catch(()=>{row.text+='\n最近结果列表保存失败，输出文件仍在原目录。'});
    await saving;
  }
  const relay = join(root, 'mcp-servers', 'studio-relay.mjs');
  const local = join(home, '.local', 'share', 'mcp', 'geeviz');
  function specification(id, gee) {
    if (!ids.has(id)) throw new Error('未知的内置 MCP 服务');
    let command = node,
      args = [join(root, 'mcp-servers', id + '.mjs')],
      path = args[0],
      hint = '';
    const env = { ...process.env, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1' };
    if (!['gee-mcp', 'gis-studio-mcp', 'arcgis-pro-mcp'].includes(id)) delete env.GIS_STUDIO_ENGINE_TOKEN;
    if (id === 'gis-dual') {
      command = first(
        env.GIS_DUAL_PYTHON,
        join(home, '.local', 'share', 'mcp', 'gis-dual', '.venv', 'Scripts', 'python.exe'),
        pythonOnPath(),
      );
      args = ['-m', 'gis_dual_mcp.server', '--transport', 'stdio'];
      path = command;
      hint = '需要 gis-dual-mcp 和 ArcMap / Pro 桌面连接器';
    } else if (id === 'geeviz') {
      command = first(env.GEEVIZ_PYTHON, join(local, '.venv', 'Scripts', 'python.exe'));
      args = [env.GEEVIZ_LAUNCHER || join(local, 'launch.py')];
      path = first(args[0]);
      if (gee?.project) env.GEE_PROJECT = gee.project;
      if (gee?.proxy) env.HTTPS_PROXY = env.HTTP_PROXY = gee.proxy;
    } else if (id === 'illustrator') {
      path = first(
        env.ILLUSTRATOR_MCP_ENTRY,
        join(
          env.APPDATA || join(home, 'AppData', 'Roaming'),
          'npm',
          'node_modules',
          'illustrator-mcp-server',
          'dist',
          'index.js',
        ),
      );
      args = [path];
      hint = '需要本机 Illustrator 和 illustrator-mcp-server';
    } else if (id === 'mcp-for-blender') {
      command = path = uvx();
      args = ['mcp-for-blender'];
      hint = '需在 Blender 中启动社区插件';
    } else if (id === 'gee-mcp') {
      path = gee?.installed ? gee.python || 'earthengine-api' : null;
      hint = gee?.installed
        ? 'EE ' +
          gee.version +
          ' · ' +
          (gee.authenticated ? '已检测凭据' : '需要授权') +
          ' · ' +
          (gee.project ? '已设置项目' : '请配置云项目')
        : '请检查平台 Python 运行环境';
    } else if (id !== 'gis-studio-mcp') {
      path = detect(id);
      const key = {
        'blender-mcp': 'BLENDER_EXE',
        'arcgis-pro-mcp': 'ARCGIS_PRO_PYTHON',
      }[id];
      if (path && key) env[key] = path;
    }
    const available = !!(
      command &&
      path &&
      (args[0] === '-m' || id === 'mcp-for-blender' || existsSync(args[0]))
    );
    return { command, args, env, cwd: root, path, available, hint };
  }
  async function geeInfo() {
    try {
      return await engine('/gee/status');
    } catch {
      return {};
    }
  }
  function config(id, enabled = true) {
    if (!ids.has(id)) throw new Error('未知服务');
    return {
      name: id,
      command: node,
      args: [relay, id],
      type: 'stdio',
      enabled,
      toolCallTimeoutMs: 210000,
      studioNative: true,
    };
  }
  function stop(id) {
    if (id === 'gee-mcp') stop('geeviz');
    sessions.get(id)?.stop();
    sessions.delete(id);
    failures.delete(id);
  }
  async function connect(id) {
    if (!ids.has(id)) throw new Error('未知的 MCP');
    const gee = ['gee-mcp', 'geeviz'].includes(id) ? await geeInfo() : null;
    const spec = specification(id, gee);
    if (!spec.available) throw new Error(spec.hint || '未找到本机服务');
    const stamp = id === 'geeviz' ? JSON.stringify([gee?.project, gee?.proxy]) : '';
    let session = sessions.get(id);
    if (session && session.stamp !== stamp) {
      stop(id);
      session = null;
    }
    if (!session) {
      session = new Session(spec, () => {
        if (sessions.get(id) === session) sessions.delete(id);
      });
      session.stamp = stamp;
      sessions.set(id, session);
    }
    try {
      const raw = await session.ready;
      const info = id === 'gis-dual' ? studioGisInfo(raw) : raw;
      failures.delete(id);
      if (id === 'gee-mcp' && specification('geeviz', gee).available) {
        try {
          return combinedGee({ session, info }, await connect('geeviz'));
        } catch (e) {
          failures.set('geeviz', e.message);
        }
      }
      return { session, info };
    } catch (e) {
      stop(id);
      failures.set(id, e.message);
      throw e;
    }
  }
  async function status() {
    const { mcpServers } = await readSettings();
    const gee = await geeInfo();
    return records
      .filter(([id]) => id !== 'geeviz')
      .map(([id, name, descZh, descEn]) => {
        const hasViz = id === 'gee-mcp' && specification('geeviz', gee).available && !failures.has('geeviz');
        if (id === 'gee-mcp' && !hasViz) {
          name = 'Google Earth Engine · Studio Python';
          descZh = 'geeViz 不可用，当前使用平台 Python。可运行脚本、查询像元并下载 GeoTIFF。';
        }
        const spec = specification(id, gee);
        const server = mcpServers.find((s) => s.name === id);
        return {
          id,
          name,
          nameEn: name,
          descZh,
          descEn,
          localPath: spec.path || '',
          installedLocally: spec.available,
          enabled: !!server && server.enabled !== false,
          toolsCount:
            (sessions.get(id)?.tools?.length || 0) +
            (hasViz && sessions.get('geeviz')?.tools ? 1 + sessions.get('geeviz').tools.length : 0),
          hint: failures.get(id) || spec.hint,
          scriptPath: spec.args[0] || '',
        };
      });
  }
  async function call(id, name, args, expectedWorkspace) {
    const { session, info, viz } = await connect(id);
    if (!info.tools.find((t) => t.name === name)) throw new Error('当前 MCP 不包含此工具');
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('参数必须是 JSON 对象');
    const workspace = (await engine('/workspace')).path;
    if(expectedWorkspace && workspace!==expectedWorkspace)throw new Error('工程已切换，请重新选择工具。');
    const uid = randomUUID();
    const folder = join(workspace, 'outputs', 'mcp', uid);
    if (
      id === 'blender-mcp' &&
      ['blender_create_rs_scene', 'blender_export_gis_3d'].includes(name) &&
      !args.outputPng
    )
      args = { ...args, outputPng: '{{output}}/render.png' };
    if (JSON.stringify(args).includes('{{output}}')) {
      await mkdir(folder, { recursive: true });
      args = JSON.parse(
        JSON.stringify(args, (k, v) =>
          typeof v === 'string' ? v.replaceAll('{{output}}', folder.replaceAll('\\', '/')) : v,
        ),
      );
    }
    let result;
    try {
      result = viz
        ? await callGee({ studio: session, viz: viz.session, engine, name, args, workspace })
        : id === 'gis-dual'
          ? await callDualGis(session, name, args)
          : await session.request('tools/call', { name, arguments: args });
    } catch (e) {
      result = { isError: true, content: [{ type: 'text', text: e.message }] };
    }
    let text = (result.content || [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n');
    let payload = result.structuredContent;
    if (!payload) {
      try {
        payload = JSON.parse(text);
      } catch {}
    }
    const failed =
      !!result.isError ||
      payload?.ok === false ||
      payload?.success === false ||
      payload?.status === 'failed' ||
      !!payload?.error;
    const pending = !failed && id === 'gis-dual' &&
      (['running', 'queued'].includes(payload?.status) || payload?.ready_to_execute === false);
    if (id === 'gis-dual' && !failed && !pending) {
      const extra = await publishDualGis({ name, payload, workspace, engine, collectFiles });
      if (Object.keys(extra).length) {
        payload = { ...payload, ...extra };
        result = gisReply(result, payload);
        text = result.content[0].text;
      }
    }
    const files = failed || pending ? [] : collectFiles([payload, text], workspace);
    if (!failed && !pending && (id === 'mcp-for-blender' || id === 'blender-mcp' || id === 'illustrator' || id === 'gis-dual' || id === 'geeviz')) {
      for (const [key, v] of Object.entries(args)) {
        if (
          /^(?:output_?path|output_?png|output_?file|file_?path|out_?file|filename|save_?path|export_?path)$/i.test(
            key,
          ) &&
          /export|save|buffer|render|screenshot/i.test(name)
        ) {
          for (const p of collectFiles(v, workspace)) if (!files.includes(p)) files.push(p);
        }
      }
    }
    if (!failed) {
      for (const item of result.content || []) {
        if (
          item.type !== 'image' ||
          !['image/png', 'image/jpeg', 'image/webp'].includes(item.mimeType) ||
          !item.data ||
          item.data.length > 32000000
        )
          continue;
        await mkdir(folder, { recursive: true });
        const f = join(folder, 'preview-' + files.length + '.' + item.mimeType.split('/')[1]);
        await writeFile(f, Buffer.from(item.data, 'base64'), { flag: 'wx' });
        files.push(f);
      }
    }
    const row = {
      uid,
      id,
      name,
      workspace,
      at: Date.now(),
      failed,
      ...(pending ? { pending, jobId: payload.job_id } : {}),
      ...(id === 'gis-dual' ? { loadedFiles: payload?.loadedFiles, importWarning: payload?.importWarning } : {}),
      files,
      mapViewHint: payload?.mapViewHint,
      sync:
        !failed &&
        (payload?.studioSync === true ||
          (['gee-mcp', 'gis-studio-mcp'].includes(id) &&
            name !== 'map_control' &&
            Array.isArray(payload?.layers)) ||
          payload?.loadedToMap === true),
      text: (
        payload?.studioError ||
        (Array.isArray(payload?.layers)
          ? JSON.stringify({ ...payload, layers: payload.layers.map((l) => l.name) }, null, 2)
          : text || JSON.stringify(payload || {}))
      ).slice(0, 24000),
    };
    await remember(row);
    emit?.(row);
    return { result: { ...result, isError: failed }, row };
  }
  async function dispatch(body) {
    await restored;
    const { id, method, name, args = {} } = body;
    if (method === 'preview') {
      const workspace = (await engine('/workspace')).path;
      if (body.workspace && body.workspace !== workspace) throw new Error('当前工程已切换，无法读取旧工程文件');
      const file = history.find((r) => r.uid === body.uid && r.workspace === workspace)?.files?.[body.index];
      if (typeof file !== 'string' || !Number.isInteger(body.index) || realpathSync(file) !== file)
        throw new Error('结果文件不存在或已失效');
      const type = {
        '.glb': 'model/gltf-binary',
        '.jpeg': 'image/jpeg',
        '.jpg': 'image/jpeg',
        '.png': 'image/png',
        '.svg': 'image/svg+xml',
        '.webp': 'image/webp',
        '.pdf': 'application/pdf',
      }[extname(file).toLowerCase()];
      if (!type || statSync(file).size > 24 * 1024 * 1024)
        throw new Error('仅支持 24 MB 内的本地图片、GLB 或 PDF 预览');
      return { type, name: basename(file), base64: (await readFile(file)).toString('base64') };
    }
    if (method === 'blender-results') {
      const workspace = (await engine('/workspace')).path;
      return { rows: history.filter(r => r.workspace === workspace && isBlenderOutput(r)).map(({uid, files, at, name}) => ({uid, files, at, name})) };
    }
    if (method === 'history') {
      const workspace = (await engine('/workspace')).path;
      return { rows: history.filter((r) => r.workspace === workspace).slice(0, 20) };
    }
    if (id === 'geeviz') throw new Error('请从 Google Earth Engine 主入口调用 geeViz');
    if (method === 'probe') return (await connect(id)).info;
    if (!(await readSettings()).mcpServers.some((s) => s.name === id && s.enabled !== false))
      throw new Error('请先在商城启用此 MCP');
    if (method === 'tools') return (await connect(id)).info;
    if (method === 'call') return (await call(id, name, args, body.workspace)).row;
    if (method === 'relay') return (await call(id, name, args)).result;
    throw new Error('未知操作');
  }
  process.on('exit', () => {
    for (const session of sessions.values()) session.stop();
  });
  return { status, stop, config, dispatch, connect, ids, history };
}
