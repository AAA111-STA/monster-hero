#!/usr/bin/env node
/**
 * GIS Studio 3.0 — Production Google Earth Engine (GEE) Python MCP Server (stdio JSON-RPC 2.0)
 * 7 full-featured GEE tools modeled after geemap / geeViz:
 * - gee_env_info: inspect earthengine-api, auth, Cloud Project, proxy
 * - gee_search_datasets: search GEE Data Catalog (Optical, Thermal, LULC, LCZ, DEM, Population, SAR, Nightlights)
 * - gee_run_code: execute real GEE Python (`import ee` + `Map.addLayer` / `geemap.Map()`) and sync live tiles to GEE Map
 * - gee_inspect_asset: query real GEE asset metadata, bands, CRS & image count
 * - gee_inspect_point: query real GEE cloud pixel band values at (lon, lat) via ee.Image.reduceRegion
 * - gee_export_geotiff: clip & download a live GEE layer to local GeoTIFF, push to map & archive in Results Vault
 * - gee_map_control: set center/zoom, toggle basemap, or clear GEE layers
 */
const ENGINE_URL = process.env.GIS_STUDIO_ENGINE_URL || 'http://127.0.0.1:18765';

const GEE_CATALOG = [
  { id: 'COPERNICUS/S2_SR_HARMONIZED', title: 'Sentinel-2 MSI Surface Reflectance (10m)', bands: ['B2', 'B3', 'B4', 'B8', 'B11', 'B12', 'SCL'], tags: ['sentinel', 'optical', 'ndvi', 'lcz', 'lulc', 'rgb'] },
  { id: 'COPERNICUS/S1_GRD', title: 'Sentinel-1 SAR GRD C-Band Radar (10m)', bands: ['VV', 'VH', 'angle'], tags: ['sar', 'radar', 'sentinel1', 'flood', 'urban'] },
  { id: 'LANDSAT/LC09/C02/T1_L2', title: 'Landsat 9 Collection 2 Level-2 SR + Surface Temp (30m)', bands: ['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'ST_B10'], tags: ['landsat', 'lst', 'thermal', 'uhi'] },
  { id: 'LANDSAT/LC08/C02/T1_L2', title: 'Landsat 8 Collection 2 Level-2 SR + Surface Temp (30m)', bands: ['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'ST_B10'], tags: ['landsat', 'lst', 'thermal', 'uhi'] },
  { id: 'ESA/WorldCover/v200', title: 'ESA WorldCover 10m Global Land Cover', bands: ['Map'], tags: ['lulc', 'landcover', 'classification'] },
  { id: 'GOOGLE/DYNAMICWORLD/V1', title: 'Dynamic World 10m Near-Real-Time Land Use', bands: ['water', 'trees', 'grass', 'crops', 'built', 'bare', 'label'], tags: ['lulc', 'realtime'] },
  { id: 'RUB/RUBCLIM/LCZ/global_lcz_map/latest', title: 'Global Local Climate Zones (LCZ 100m)', bands: ['LCZ_Filter'], tags: ['lcz', 'climate', 'urban'] },
  { id: 'USGS/SRTMGL1_003', title: 'SRTM Global Digital Elevation Model (30m)', bands: ['elevation'], tags: ['dem', 'terrain', 'elevation', 'slope'] },
  { id: 'MODIS/061/MOD11A2', title: 'MODIS 8-Day Land Surface Temperature (1km)', bands: ['LST_Day_1km', 'LST_Night_1km'], tags: ['modis', 'lst', 'uhi'] },
  { id: 'WorldPop/GP/100m/pop', title: 'WorldPop Global Population Density (100m)', bands: ['population'], tags: ['population', '人口密度', '3d'] },
  { id: 'NOAA/VIIRS/DNB/MONTHLY_V1/VCMSLCFG', title: 'VIIRS Nighttime Lights Monthly Composite', bands: ['avg_rad'], tags: ['nightlight', 'urban', 'gdp'] },
  { id: 'ECMWF/ERA5_LAND/MONTHLY_AGGR', title: 'ERA5-Land Monthly Climate Reanalysis (0.1°)', bands: ['temperature_2m', 'total_precipitation_sum'], tags: ['climate', 'era5', 'weather', 'temperature'] },
];

const TOOLS = [
  {name:'gee_test_connection',description:'Check cloud authentication by reading SRTM band names.',inputSchema:{type:'object',properties:{}}},

  {
    name: 'gee_env_info',
    description: 'Check local earthengine-api version, Cloud Project ID, proxy, and authentication status.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'gee_search_datasets',
    description: 'Search Google Earth Engine remote sensing datasets (Sentinel-1/2, Landsat LST, LCZ, Dynamic World, WorldPop, DEM, MODIS, ERA5).',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Keyword such as sentinel, sar, lst, lcz, dem, population, era5.' } } },
  },
  {
    name: 'gee_run_code',
    description: 'Execute real GEE Python (`import ee`, `Map.addLayer(img, vis, name)`, `Map.centerObject(roi, 11)`, or `geemap.Map()`) in GIS Studio kernel and push live GEE tiles to the GEE Map canvas.',
    inputSchema: { type: 'object', properties: { code: { type: 'string', description: 'GEE Python code.' } }, required: ['code'] },
  },
  {
    name: 'gee_inspect_asset',
    description: 'Inspect a real GEE Asset or Dataset ID via ee.data.getAsset() to check type, bands, and metadata.',
    inputSchema: { type: 'object', properties: { assetId: { type: 'string' } }, required: ['assetId'] },
  },
  {
    name: 'gee_inspect_point',
    description: 'Query real GEE cloud band values at (lon, lat) across active GEE layers loaded via Map.addLayer using ee.Image.reduceRegion.',
    inputSchema: {
      type: 'object',
      properties: {
        lon: { type: 'number' },
        lat: { type: 'number' },
        scale: { type: 'number', description: 'Pixel sampling scale in meters (default 30).' },
      },
      required: ['lon', 'lat'],
    },
  },
  {
    name: 'gee_export_geotiff',
    description: 'Clip and download an active GEE Map layer as a real georeferenced GeoTIFF into the workspace, push to map, and archive into Results Vault.',
    inputSchema: {
      type: 'object',
      properties: {
        layerName: { type: 'string', description: 'Name of an active GEE layer previously added via Map.addLayer.' },
        bounds: { type: 'array', items: { type: 'number' }, description: 'Optional [west, south, east, north] in EPSG:4326.' },
        scale: { type: 'number', description: 'Export pixel resolution in meters (default 30).' },
      },
      required: ['layerName'],
    },
  },
  {
    name: 'gee_map_control',
    description: 'Control the GEE Interactive Map (setCenter, clear layers, or list current layers).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list_layers', 'clear_layers', 'set_center'] },
        lon: { type: 'number' },
        lat: { type: 'number' },
        zoom: { type: 'number' },
      },
      required: ['action'],
    },
  },
];

async function postEngine(path, body = {}) {
  const r = await studioRequest(`${ENGINE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return await r.json();
}

async function handleTool(name, args = {}) {
  if(name==='gee_test_connection')return postEngine('/gee/test-connection');
  if (name === 'gee_env_info' || name === 'gee_status') {
    const r = await studioRequest(`${ENGINE_URL}/gee/status`);
    const {proxy,...info}=await r.json(); return {...info,proxyConfigured:!!proxy};
  }
  if (name === 'gee_search_datasets') {
    const q = String(args.query || '').toLowerCase();
    const hits = GEE_CATALOG.filter((d) => !q || d.id.toLowerCase().includes(q) || d.title.toLowerCase().includes(q) || d.tags.some((t) => t.includes(q)));
    return { count: hits.length, datasets: hits };
  }
  if (name === 'gee_run_code' || name === 'gee_run_script') {
    return await postEngine('/gee/run', { code: String(args.code || '') });
  }
  if (name === 'gee_inspect_asset') {
    return await postEngine('/gee/inspect-asset', { assetId: String(args.assetId || '') });
  }
  if (name === 'gee_inspect_point') {
    return await postEngine('/gee/inspect-point', { lon: Number(args.lon), lat: Number(args.lat), scale: Number(args.scale ?? 30) });
  }
  if (name === 'gee_export_geotiff') {
    return await postEngine('/gee/export-geotiff', { layerName: String(args.layerName || ''), bounds: args.bounds, scale: Number(args.scale ?? 30) });
  }
  if (name === 'gee_map_control') {
    const act = String(args.action || 'list_layers');
    if(act==='set_center'&&![args.lon??116.4,args.lat??39.9,args.zoom??11].every(Number.isFinite))throw new Error('需要数值经纬度与缩放级别');
    if (act === 'clear_layers') return await postEngine('/gee/run', { code: 'Map.clear_layers()' });
    if (act === 'set_center') return await postEngine('/gee/run', { code: `Map.setCenter(${Number(args.lon ?? 116.4)}, ${Number(args.lat ?? 39.9)}, ${Number(args.zoom ?? 11)})` });
    const r = await studioRequest(`${ENGINE_URL}/layers`);
    return await r.json();
  }
  throw new Error(`Unknown GEE tool: ${name}`);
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
        writeMsg({ jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'gee-mcp', version: '3.0.0' } } });
      } else if (method === 'tools/list') {
        writeMsg({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      } else if (method === 'tools/call') {
        const out = await handleTool(params?.name, params?.arguments || {});
        if(Array.isArray(out.layers)){
          out.layers=out.layers.map(({name,id,layerType,geeLayer})=>({name,id,layerType,geeLayer}));
          delete out.events;delete out.images;
        }
        writeMsg({ jsonrpc: '2.0', id, result: { isError:out.ok===false,content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] } });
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
