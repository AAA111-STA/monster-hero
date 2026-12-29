#!/usr/bin/env node
/**
 * ArcGIS Pro (ArcPy) Native MCP Server (stdio JSON-RPC 2.0)
 * Auto-detects local ArcGIS Pro `arcgispro-py3\python.exe` and runs real ArcPy GP scripts,
 * pushing resulting GeoTIFF / Shapefile / GeoJSON outputs back to GIS Studio's map canvas.
 */
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';

const ENGINE_URL = process.env.GIS_STUDIO_ENGINE_URL || 'http://127.0.0.1:18765';

function findArcProPython() {
  const candidates = [
    process.env.ARCGIS_PRO_PYTHON,
    'C:\\Program Files\\ArcGIS\\Pro\\bin\\Python\\envs\\arcgispro-py3\\python.exe',
    'D:\\Program Files\\ArcGIS\\Pro\\bin\\Python\\envs\\arcgispro-py3\\python.exe',
    'D:\\ArcGIS\\Pro\\bin\\Python\\envs\\arcgispro-py3\\python.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function runPython(exe, code, timeoutMs = 165000) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['-c', code], { windowsHide: true,stdio:['ignore','pipe','pipe'],env:{...process.env,PYTHONIOENCODING:'utf-8'} });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('ArcPy execution timed out')); }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (codeExit) => { clearTimeout(timer); resolve({ code: codeExit, stdout, stderr }); });
  });
}

const TOOLS = [
  {
    name: 'arcpro_status',
    description: 'Check local ArcGIS Pro (arcgispro-py3) / ArcPy environment availability.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'arcpro_run_arcpy',
    description: 'Execute a Python ArcPy geoprocessing script in local ArcGIS Pro Python and optionally load outputPath onto GIS Studio map.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'ArcPy Python script.' },
        outputPath: { type: 'string', description: 'Optional output spatial dataset path to push to GIS Studio map.' },
      },
      required: ['code'],
    },
  },
];

async function handleTool(name, args = {}) {
  const py = findArcProPython();
  if (name === 'arcpro_status') {
    return { installed: Boolean(py), pythonPath: py, hint: py ? 'ArcGIS Pro ArcPy ready' : '未检测到 ArcGIS Pro Python 环境（可设置环境变量 ARCGIS_PRO_PYTHON）' };
  }
  if (!py) throw new Error('未检测到本机 ArcGIS Pro（arcgispro-py3）环境，请安装 ArcGIS Pro 或设置 ARCGIS_PRO_PYTHON。');
  if (name === 'arcpro_run_arcpy') {
    const res = await runPython(py, String(args.code || 'import arcpy; print(arcpy.GetInstallInfo())'));
    if(res.code!==0)throw new Error(res.stderr.slice(-2500)||'ArcPy 运行失败');
    if(args.outputPath&&!existsSync(args.outputPath))throw new Error('ArcPy 未生成指定文件');
    let loaded = false, importError;
    if (args.outputPath && existsSync(String(args.outputPath))) {
      try {
        const r = await studioRequest(`${ENGINE_URL}/load-file`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: String(args.outputPath) }),
        });
        const j = await r.json();
        loaded = Boolean(j?.layer);
      } catch(e) {importError=e.message}
    }
    return { outputPath:args.outputPath,importError,exitCode: res.code, stdout: res.stdout.slice(0, 12000), stderr: res.stderr.slice(0, 4000), loadedToMap: loaded };
  }
  throw new Error(`Unknown ArcPro tool: ${name}`);
}

const writeMsg = (m) => process.stdout.write(JSON.stringify(m) + '\n');
let buf = '';
process.stdin.setEncoding('utf8').on('data', async (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let req;
    try { req = JSON.parse(line); } catch { continue; }
    const { id, method, params } = req;
    try {
      if (method === 'initialize') {
        writeMsg({ jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'arcgis-pro-mcp', version: '1.0.0' } } });
      } else if (method === 'tools/list') {
        writeMsg({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      } else if (method === 'tools/call') {
        const out = await handleTool(params?.name, params?.arguments || {});
        writeMsg({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] } });
      } else if (id != null && method !== 'notifications/initialized') {
        writeMsg({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unsupported method: ${method}` } });
      }
    } catch (err) {
      if (id != null) writeMsg({ jsonrpc: '2.0', id, error: { code: -32000, message: String(err?.message || err) } });
    }
  }
});

async function studioRequest(url, init = {}) {
  const headers = new Headers(init.headers);
  const token = process.env.GIS_STUDIO_ENGINE_TOKEN;
  if (token) headers.set('X-GIS-Token',token);
  const response = await fetch(url,{...init,headers});
  if (!response.ok) throw new Error((await response.json().catch(()=>null))?.error || `HTTP ${response.status}`);
  return response;
}
