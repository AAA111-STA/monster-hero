import type { StyleSpecification } from 'maplibre-gl';

// Keep the persisted IDs so existing maps and layouts can still be opened.
// Without a public CARTO browser key the legacy endpoints return a PNG
// containing "API KEY REQUIRED" with a successful HTTP status.
const key = String(import.meta.env.VITE_CARTO_PUBLIC_KEY || '').trim();
export const researchCredit = key ? '© OpenStreetMap contributors · © CARTO' : '© OpenStreetMap contributors';
export function researchLabel(dark: boolean) {
  return (key ? 'Carto ' : 'OSM ') + (dark ? '深色底图' : '浅色底图');
}

export function researchStyle(dark: boolean): StyleSpecification {
  const id = dark ? 'carto-dark' : 'carto-light';
  const url = key
    ? 'https://basemaps.cartocdn.com/rastertiles/' + (dark ? 'dark_all' : 'light_all') +
      '/{z}/{x}/{y}.png?key=' + encodeURIComponent(key)
    : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  return {
    version: 8,
    sources: {
      [id]: { type: 'raster', tiles: [url], maxzoom: 19, tileSize: 256, attribution: researchCredit },
    },
    layers: [{
      id: 'basemap', type: 'raster', source: id,
      paint: key ? {} : {
        'raster-saturation': -1,
        'raster-brightness-min': dark ? 0.94 : 0.10,
        'raster-brightness-max': dark ? 0.055 : 1,
        'raster-contrast': dark ? 0.02 : 0.04,
        'raster-fade-duration': 100,
      },
    }],
  };
}
