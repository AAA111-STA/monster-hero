import maplibregl, { type StyleSpecification } from 'maplibre-gl';

const boundaries = 'Reference/World_Boundaries_and_Places';
const imagery = 'World_Imagery';
// Cached ArcGIS MapServer services use 256px Web Mercator tiles, addressed as level/row/column.
const catalog = [
  ['esri-topo', '全球地形图', 'WorldTopo', 'World_Topo_Map', 19],
  ['esri-sat', '纯卫星影像', 'World Imagery', imagery, 19],
  ['esri-hybrid', '影像与注记', 'Imagery Hybrid', imagery, 19, 'Reference/World_Transportation', boundaries],
  ['esri-streets', '世界街道图', 'World Street Map', 'World_Street_Map', 18],
  [
    'esri-gray',
    '浅灰画布',
    'Light Gray Canvas',
    'Canvas/World_Light_Gray_Base',
    16,
    'Canvas/World_Light_Gray_Reference',
  ],
  [
    'esri-dark',
    '深灰画布',
    'Dark Gray Canvas',
    'Canvas/World_Dark_Gray_Base',
    16,
    'Canvas/World_Dark_Gray_Reference',
  ],
  ['esri-hillshade', '全球山体阴影', 'World Hillshade', 'Elevation/World_Hillshade', 16],
  ['esri-relief', '地形晕渲', 'Shaded Relief', 'World_Shaded_Relief', 13, boundaries],
  ['esri-terrain', '全球地势', 'Terrain Base', 'World_Terrain_Base', 13, boundaries],
  ['esri-physical', '自然地理图', 'Physical Map', 'World_Physical_Map', 8],
  ['esri-ocean', '海洋底图', 'Oceans', 'Ocean/World_Ocean_Base', 16, 'Ocean/World_Ocean_Reference'],
  ['esri-national', '国家地理世界地图', 'National Geographic', 'NatGeo_World_Map', 16],
] as const;
export type EsriId = (typeof catalog)[number][0];

export const esriBasemaps = catalog.map(([id, name, english, base, maxzoom, ...refs]) => ({
  id,
  label: 'Esri ' + name + ' (' + english + ')',
  english,
  group: 'ArcGIS 底图库',
  crs: 'EPSG:3857',
  services: [base, ...refs],
  maxzoom,
  supportsLabelToggle: refs.length > 0,
  creditUrl: 'https://services.arcgisonline.com/arcgis/rest/services/' + base + '/MapServer',
}));

// On some ArcGIS hosts the 404 from blankTile=false lacks CORS headers.
// Use the normal image response and match the exact Esri "no data" JPEG.
// Checking the byte count alone could suppress valid detail of the same size.
async function isPlaceholder(data: ArrayBuffer) {
  if (data.byteLength !== 2521 || !crypto.subtle) return false;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return (
    Array.from(hash, (v) => v.toString(16).padStart(2, '0')).join('') ===
    '9eafd300d61393184a4abc1d458564cfd1cd9b6f9c4e9c74687045c0a0e5b858'
  );
}
const hosts = [
  'https://services.arcgisonline.com/arcgis/rest/services/',
  'https://server.arcgisonline.com/ArcGIS/rest/services/',
];
maplibregl.addProtocol('gis-esri', async ({ url }, controller) => {
  const [id, index, z, x, y] = new URL(url).pathname.slice(1).split('/');
  const service = esriBasemaps.find((m) => m.id === id)?.services[Number(index)];
  if (!service || ![z, x, y].every((v) => /^\d+$/.test(v))) throw new Error('Invalid Esri tile address');
  const suffix = service + '/MapServer/tile/' + z + '/' + y + '/' + x;
  for (const host of hosts) {
    controller.signal.throwIfAborted();
    const pending = new AbortController();
    const abort = () => pending.abort();
    controller.signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 6500);
    try {
      const response = await fetch(host + suffix, { signal: pending.signal });
      // MapLibre treats 404 specially: it requests, positions and crops the parent
      // tile itself. Without blankTile=false, Esri returns HTTP 200 and a placeholder.
      if (response.status === 404 && Number(z) > 0) break;
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/'))
        throw new Error('Invalid tile');
      const data = await response.arrayBuffer();
      if (!data.byteLength) throw new Error('Empty tile');
      if (Number(z) > 0 && (await isPlaceholder(data))) break;
      return { data };
    } catch {
      controller.signal.throwIfAborted();
      if (host === hosts[hosts.length - 1]) throw new Error('Esri 服务连接失败 ' + id);
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', abort);
    }
  }
  throw Object.assign(new Error('Missing Esri tile'), { status: 404 });
});
if (import.meta.hot) import.meta.hot.dispose(() => maplibregl.removeProtocol('gis-esri'));

export function esriStyle(id: string, showLabels = true): StyleSpecification | undefined {
  const item = esriBasemaps.find((m) => m.id === id);
  if (!item) return;
  const style: StyleSpecification = { version: 8, sources: {}, layers: [] };
  item.services.forEach((service, i) => {
    if (i && !showLabels) return;
    const source = id + '-' + i;
    style.sources[source] = {
      type: 'raster',
      tileSize: 256,
      maxzoom: item.maxzoom,
      tiles: ['gis-esri://tiles/' + id + '/' + i + '/{z}/{x}/{y}'],
      attribution: 'Esri · ' + service,
    };
    style.layers.push({ id: i ? 'basemap-ref-' + i : 'basemap', type: 'raster', source });
  });
  return style;
}
