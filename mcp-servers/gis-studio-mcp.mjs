#!/usr/bin/env node
/**
 * GIS Studio Native MCP Server (stdio JSON-RPC 2.0)
 * Exposes the whole GIS Studio workbench — live layers, toolbox (91 tools), Python/R kernels,
 * scripts/notebooks, workspace search/catalog, Research Library, Results Vault, GEE, Remote Explorer
 * and UI navigation across every navigation-bar interface — to Monster Hero and all external agents.
 */
const ENGINE_URL = process.env.GIS_STUDIO_ENGINE_URL || 'http://127.0.0.1:18765';
const BRIDGE_URL = process.env.GIS_STUDIO_BRIDGE_URL || 'http://127.0.0.1:18766';

const TOOLS = [
  {
    name: 'gis_get_ui_state',
    description: 'Get the current workbench UI state: active left navigation interface, layout mode, right dock tab, theme, language and mechanism lab topic.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gis_ui_navigate',
    description: 'Control the workbench UI: open any nav interface (explorer/search/layers/toolbox/remote/mechanism/library/plugins/r_panel), switch layout (split/code/map), right tab (agent/catalog/vault/symbology), mechanism topic, theme, language, or open settings.',
    inputSchema: {
      type: 'object',
      properties: {
        activity: { type: 'string', enum: ['explorer', 'search', 'layers', 'toolbox', 'remote', 'mechanism', 'library', 'plugins', 'r_panel'] },
        leftOpen: { type: 'boolean' },
        layoutMode: { type: 'string', enum: ['split', 'code', 'map'] },
        rightTab: { type: 'string', enum: ['agent', 'catalog', 'vault', 'symbology'] },
        rightOpen: { type: 'boolean' },
        mechanismTopic: { type: 'string', enum: ['radiative_3d', 'lcz_canyon', 'sar_geometry', 'spectral_physics', 'shap_math'] },
        theme: { type: 'string', enum: ['dark', 'light'] },
        locale: { type: 'string', enum: ['zh', 'en'] },
        openSettings: { type: 'boolean' },
      },
    },
  },
  {
    name: 'gis_list_layers',
    description: 'List all currently loaded vector, raster, and tile layers on the GIS Studio map canvas.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gis_inspect_layer',
    description: 'Inspect schema, column statistics and sample rows of a loaded layer.',
    inputSchema: { type: 'object', properties: { layer: { type: 'string' }, limit: { type: 'integer' } }, required: ['layer'] },
  },
  {
    name: 'gis_load_file',
    description: 'Load a spatial dataset (.shp, .geojson, .gpkg, .gdb, .tif, .csv, .xlsx, .kml) onto the GIS Studio map.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or workspace-relative file path.' },
        name: { type: 'string', description: 'Optional display name for the layer.' },
        subLayer: { type: 'string', description: 'Optional feature class/layer name for .gdb or .gpkg.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'gis_remove_layer',
    description: 'Remove a layer from the map canvas by layerId or name.',
    inputSchema: { type: 'object', properties: { layerId: { type: 'string' }, name: { type: 'string' } } },
  },
  {
    name: 'gis_reorder_layers',
    description: 'Reorder map layers by a list of layer IDs or names.',
    inputSchema: { type: 'object', properties: { order: { type: 'array', items: { type: 'string' } } }, required: ['order'] },
  },
  {
    name: 'gis_run_python',
    description: 'Execute Python GIS/RS/GeoAI code in the live GIS Studio kernel (with studio.add_layer, studio.add_raster, studio.add_ee_layer).',
    inputSchema: {
      type: 'object',
      properties: { code: { type: 'string', description: 'Python source code to execute.' } },
      required: ['code'],
    },
  },
  {
    name: 'gis_run_r',
    description: 'Execute R spatial analysis code in the workbench R panel (Rscript with sf/terra/spdep/ggplot2).',
    inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
  },
  {
    name: 'gis_workspace_catalog',
    description: 'Scan the data catalog of the current workspace (spatial datasets, tables, scripts, folders).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gis_search_workspace',
    description: 'Search workspace file names and contents across scripts, notebooks, notes and data files (Explorer/Search interface).',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, limit: { type: 'integer' } },
      required: ['query'],
    },
  },
  {
    name: 'gis_list_scripts',
    description: 'List scripts and notebooks saved in the workspace.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gis_read_script',
    description: 'Read a workspace script/notebook source by file name.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'gis_write_script',
    description: 'Create or update a workspace script (.py / .R / .ipynb).',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, content: { type: 'string' } }, required: ['name', 'content'] },
  },
  {
    name: 'gis_write_notebook',
    description: 'Create or update a real Jupyter Notebook (.ipynb) with Markdown and runnable Python/GEE/R cells, optionally executing them on the live map.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        cells: { type: 'array', items: { type: 'object' } },
        runAll: { type: 'boolean' },
      },
      required: ['name', 'cells'],
    },
  },
  {
    name: 'gis_render_3d',
    description: 'Render a thematic 3D visualization (3D Prism Extrusion or 3D Grid Spikes) for a target layer and numeric field.',
    inputSchema: {
      type: 'object',
      properties: {
        layerName: { type: 'string' },
        heightField: { type: 'string' },
        colorField: { type: 'string' },
        ramp: { type: 'string' },
        scale: { type: 'number' },
      },
      required: ['layerName', 'heightField'],
    },
  },
  {
    name: 'gis_fishnet_extract',
    description: 'Generate a fishnet/hex grid over a study layer and extract zonal statistics from loaded rasters/vectors.',
    inputSchema: {
      type: 'object',
      properties: {
        boundaryLayer: { type: 'string' },
        cellSizeMeters: { type: 'number' },
        gridShape: { type: 'string' },
        sourceLayers: { type: 'array', items: { type: 'string' } },
        outputName: { type: 'string' },
      },
      required: ['boundaryLayer'],
    },
  },
  {
    name: 'gis_ml_shap',
    description: 'Run XGBoost / Random Forest / LightGBM + SHAP explainability on a loaded layer or CSV/XLSX table.',
    inputSchema: {
      type: 'object',
      properties: {
        layerName: { type: 'string' },
        tablePath: { type: 'string' },
        target: { type: 'string' },
        features: { type: 'array', items: { type: 'string' } },
        modelType: { type: 'string', enum: ['xgboost', 'random_forest', 'lightgbm', 'ridge'] },
        mapToCanvas: { type: 'boolean' },
      },
      required: ['target'],
    },
  },
  {
    name: 'gis_list_toolbox',
    description: 'List all GIS Studio Toolbox categories (vector, rs, analytics, terrain_3d, geoai_cv) and registered analysis tools.',
    inputSchema: {
      type: 'object',
      properties: { category: { type: 'string', description: 'Optional filter: vector | rs | analytics | terrain_3d | geoai_cv' } },
    },
  },
  {
    name: 'gis_create_toolbox_tool',
    description: 'Create and register a reusable Python analysis tool in any GIS Studio Toolbox category.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        nameEn: { type: 'string' },
        category: { type: 'string', enum: ['vector', 'rs', 'analytics', 'terrain_3d', 'geoai_cv'] },
        subcategory: { type: 'string' },
        desc: { type: 'string' },
        paramsSchema: { type: 'array', items: { type: 'object' } },
        code: { type: 'string' },
        author: { type: 'string' },
      },
      required: ['name', 'category', 'code'],
    },
  },
  {
    name: 'gis_update_toolbox_tool',
    description: 'Upgrade the Python source code of an existing toolbox tool (persisted override).',
    inputSchema: {
      type: 'object',
      properties: { toolId: { type: 'string' }, code: { type: 'string' } },
      required: ['toolId', 'code'],
    },
  },
  {
    name: 'gis_run_toolbox_tool',
    description: 'Run any GIS Studio Toolbox tool by toolId and params (updates map canvas and Analytics Results window).',
    inputSchema: {
      type: 'object',
      properties: { toolId: { type: 'string' }, params: { type: 'object' } },
      required: ['toolId'],
    },
  },
  {
    name: 'gis_list_vault',
    description: 'List archived analysis results in the Results Vault.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gis_load_vault_item',
    description: 'Load a Results Vault spatial item back onto the map canvas.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'gis_export_vault',
    description: 'Export selected Results Vault items as a ZIP archive.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] },
  },
  {
    name: 'gis_search_library',
    description: 'Search the persistent Research Library (papers, documents, tables, images) by keyword or kind.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, kind: { type: 'string' } } },
  },
  {
    name: 'gis_list_library',
    description: 'List all Research Library items.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, kind: { type: 'string' } } },
  },
  {
    name: 'gis_read_library_item',
    description: 'Read text content or file path of a Research Library item by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'gis_list_remote_hosts',
    description: 'List configured SSH hosts and WSL distributions for the Remote Explorer.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gis_remote_exec',
    description: 'Execute a shell command on a configured SSH host or WSL distribution.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['ssh', 'wsl'] },
        alias: { type: 'string' },
        distro: { type: 'string' },
        command: { type: 'string' },
        cwd: { type: 'string' },
      },
      required: ['target', 'command'],
    },
  },
  {
    name: 'gee_search_datasets',
    description: 'Search Google Earth Engine datasets (Sentinel-1/2, Landsat LST, Dynamic World, WorldCover, LCZ, WorldPop, SRTM DEM, MODIS, ERA5).',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    name: 'gee_run_code',
    description: 'Execute GEE Python (ee, geemap) in the live workbench kernel and push cloud tiles to the map.',
    inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
  },
  {
    name: 'gee_export_geotiff',
    description: 'Clip and download an active GEE map layer to a workspace GeoTIFF.',
    inputSchema: { type: 'object', properties: { layerName: { type: 'string' }, bounds: { type: 'array', items: { type: 'number' } }, scale: { type: 'integer' } }, required: ['layerName'] },
  },
];

const BRIDGE_DELEGATED = new Set([
  'gis_get_ui_state', 'gis_ui_navigate', 'gis_inspect_layer', 'gis_run_r',
  'gis_workspace_catalog', 'gis_search_workspace',
  'gis_list_scripts', 'gis_read_script', 'gis_write_script', 'gis_write_notebook',
  'gis_remove_layer', 'gis_reorder_layers',
  'gis_list_vault', 'gis_load_vault_item', 'gis_export_vault',
  'gis_search_library', 'gis_list_library', 'gis_read_library_item',
  'gis_list_remote_hosts', 'gis_remote_exec',
  'gis_render_3d', 'gis_fishnet_extract', 'gis_ml_shap',
  'gee_search_datasets', 'gee_run_code', 'gee_export_geotiff',
]);

async function callEngine(path, method = 'GET', body) {
  const res = await studioRequest(`${ENGINE_URL}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { raw: text }; }
}

async function callBridge(path, method = 'GET', body) {
  const res = await studioRequest(`${BRIDGE_URL}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Bridge HTTP ${res.status}`);
  return data;
}

async function handleTool(name, args = {}) {
  if (BRIDGE_DELEGATED.has(name)) {
    const data = await callBridge('/host-tool', 'POST', { name, args: args || {} });
    return data.result;
  }
  if (name === 'gis_list_layers') return await callEngine('/layers');
  if (name === 'gis_load_file') return await callEngine('/load-file', 'POST', args);
  if (name === 'gis_run_python') return await callEngine('/execute', 'POST', { code: args.code || '' });
  if (name === 'gis_list_toolbox') {
    const cat = await callEngine('/toolbox/catalog');
    if (args.category && Array.isArray(cat.tools)) {
      cat.tools = cat.tools.filter((t) => t.category === args.category);
    }
    return cat;
  }
  if (name === 'gis_create_toolbox_tool') return await callEngine('/toolbox/custom/save', 'POST', { ...args, author: args.author || 'External MCP Agent' });
  if (name === 'gis_update_toolbox_tool') return await callEngine('/toolbox/save-override', 'POST', { toolId: args.toolId, code: args.code, updatedBy: 'External MCP Agent' });
  if (name === 'gis_run_toolbox_tool') return await callEngine('/toolbox/run', 'POST', { toolId: args.toolId, params: args.params || {} });
  throw new Error(`Unknown tool: ${name}`);
}

function writeMsg(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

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
        writeMsg({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'gis-studio-mcp', version: '3.1.0' },
          },
        });
      } else if (method === 'notifications/initialized') {
        // noop
      } else if (method === 'tools/list') {
        writeMsg({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      } else if (method === 'tools/call') {
        const out = await handleTool(params?.name, params?.arguments || {});
        writeMsg({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2).slice(0, 32000) }] },
        });
      } else if (id != null) {
        writeMsg({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unsupported method: ${method}` } });
      }
    } catch (err) {
      if (id != null) {
        writeMsg({ jsonrpc: '2.0', id, error: { code: -32000, message: String(err?.message || err) } });
      }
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
