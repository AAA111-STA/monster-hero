import type maplibregl from 'maplibre-gl';
import type { GeoLayer } from '../types';
import { computeGraduatedBreaks, computeUniqueBreaks, lineDashFor } from '../symbology';

const imageUrls = new WeakMap<object, string>();
const vectorData = new WeakMap<object, object>();

// Shared by the main frame, comparison panels and independent layout frames.
export function syncLayoutLayers(map: maplibregl.Map, layers: GeoLayer[], binding?: string[]) {
  const activeIds = new Set(layers.map((l) => l.id));
  const removedSources = new Set<string>();
  for (const existingLayer of [...(map.getStyle().layers || [])]) {
    if (
      existingLayer.id === 'basemap' ||
      existingLayer.id.startsWith('basemap-ref-') ||
      existingLayer.id === 'bg'
    )
      continue;
    const baseId = existingLayer.id.replace(/-(fill|outline|line|point|raster)$/, '');
    if (!activeIds.has(baseId) && map.getLayer(existingLayer.id)) {
      map.removeLayer(existingLayer.id);
      if ('source' in existingLayer && existingLayer.source === baseId) removedSources.add(baseId);
    }
  }

  for (const id of removedSources) {
    if (map.getSource(id)) map.removeSource(id);
  }

  for (const layer of layers) {
    const vis = layer.visible && (!binding || binding.includes(layer.id)) ? 'visible' : 'none';
    if (layer.layerType === 'tile' && layer.tileUrl) {
      if (!map.getSource(layer.id)) {
        map.addSource(layer.id, { type: 'raster', tiles: [layer.tileUrl], tileSize: 256 });
      }
      if (!map.getLayer(`${layer.id}-raster`)) {
        map.addLayer({
          id: `${layer.id}-raster`,
          type: 'raster',
          source: layer.id,
          paint: { 'raster-opacity': layer.style.opacity, 'raster-fade-duration': 0 },
          layout: { visibility: vis },
        });
      } else {
        map.setLayoutProperty(`${layer.id}-raster`, 'visibility', vis);
        map.setPaintProperty(`${layer.id}-raster`, 'raster-opacity', layer.style.opacity);
      }
      continue;
    }

    if (layer.layerType === 'raster' && layer.raster && layer.bounds) {
      const [w, s, e, n] = layer.bounds;
      const coords: [[number, number], [number, number], [number, number], [number, number]] = [
        [w, n],
        [e, n],
        [e, s],
        [w, s],
      ];
      const existingSrc = map.getSource(layer.id) as maplibregl.ImageSource | undefined;
      if (existingSrc) {
        if (imageUrls.get(existingSrc) !== layer.raster.imageUrl)
          existingSrc.updateImage({ url: layer.raster.imageUrl, coordinates: coords });
        else existingSrc.setCoordinates(coords);
      } else map.addSource(layer.id, { type: 'image', url: layer.raster.imageUrl, coordinates: coords });
      imageUrls.set(map.getSource(layer.id)!, layer.raster.imageUrl);
      if (!map.getLayer(`${layer.id}-raster`)) {
        map.addLayer({
          id: `${layer.id}-raster`,
          type: 'raster',
          source: layer.id,
          paint: { 'raster-opacity': layer.style.opacity, 'raster-fade-duration': 0 },
          layout: { visibility: vis },
        });
      } else {
        map.setLayoutProperty(`${layer.id}-raster`, 'visibility', vis);
        map.setPaintProperty(`${layer.id}-raster`, 'raster-opacity', layer.style.opacity);
      }
      continue;
    }

    if (!layer.geojson) continue;
    const existingSrc = map.getSource(layer.id) as maplibregl.GeoJSONSource | undefined;
    if (existingSrc) {
      if (vectorData.get(existingSrc) !== layer.geojson)
        existingSrc.setData(layer.geojson as unknown as GeoJSON.FeatureCollection);
    } else
      map.addSource(layer.id, {
        type: 'geojson',
        data: layer.geojson as unknown as GeoJSON.FeatureCollection,
      });

    vectorData.set(map.getSource(layer.id)!, layer.geojson);
    const grad = computeGraduatedBreaks(layer);
    const uniq = grad ? null : computeUniqueBreaks(layer);
    const isCategorized = Boolean(grad || uniq);
    const colorExpr = (grad ? grad.expression : uniq ? uniq.expression : layer.style.color) as
      | maplibregl.ExpressionSpecification
      | string;
    const strokeColor = layer.style.strokeColor || (isCategorized ? '#14161A' : layer.style.color);
    const strokeOpacity = layer.style.strokeOpacity ?? (isCategorized ? 0.65 : 0.92);
    const lineDash = lineDashFor(layer.style.lineStyle);

    if (!map.getLayer(`${layer.id}-fill`)) {
      map.addLayer({
        id: `${layer.id}-fill`,
        type: 'fill',
        source: layer.id,
        filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false],
        paint: { 'fill-color': colorExpr, 'fill-opacity': layer.style.opacity },
        layout: { visibility: vis },
      });
    } else {
      map.setLayoutProperty(`${layer.id}-fill`, 'visibility', vis);
      map.setPaintProperty(`${layer.id}-fill`, 'fill-color', colorExpr);
      map.setPaintProperty(`${layer.id}-fill`, 'fill-opacity', layer.style.opacity);
    }

    if (!map.getLayer(`${layer.id}-outline`)) {
      map.addLayer({
        id: `${layer.id}-outline`,
        type: 'line',
        source: layer.id,
        filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false],
        paint: {
          'line-color': strokeColor,
          'line-width': layer.style.strokeWidth,
          'line-opacity': strokeOpacity,
        },
        layout: { visibility: vis },
      });
    } else {
      map.setLayoutProperty(`${layer.id}-outline`, 'visibility', vis);
      map.setPaintProperty(`${layer.id}-outline`, 'line-color', strokeColor);
      map.setPaintProperty(`${layer.id}-outline`, 'line-width', layer.style.strokeWidth);
    }

    if (!map.getLayer(`${layer.id}-line`)) {
      map.addLayer({
        id: `${layer.id}-line`,
        type: 'line',
        source: layer.id,
        filter: ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
        paint: {
          'line-color': colorExpr,
          'line-width': Math.max(1.5, layer.style.strokeWidth),
          'line-opacity': strokeOpacity,
          ...(lineDash ? { 'line-dasharray': lineDash } : {}),
        },
        layout: { visibility: vis },
      });
    } else {
      map.setLayoutProperty(`${layer.id}-line`, 'visibility', vis);
      map.setPaintProperty(`${layer.id}-line`, 'line-color', colorExpr);
    }

    const ptR = layer.style.pointSize || 5.2;
    const ptFill = layer.style.mode === 'solid' ? layer.style.color : colorExpr;
    if (!map.getLayer(`${layer.id}-point`)) {
      map.addLayer({
        id: `${layer.id}-point`,
        type: 'circle',
        source: layer.id,
        filter: ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
        paint: {
          'circle-radius': ptR,
          'circle-color': ptFill,
          'circle-stroke-color': layer.style.pointStrokeColor || '#14161A',
          'circle-stroke-width': 1.4,
          'circle-opacity': 0.95,
        },
        layout: { visibility: vis },
      });
    } else {
      map.setLayoutProperty(`${layer.id}-point`, 'visibility', vis);
      map.setPaintProperty(`${layer.id}-point`, 'circle-color', ptFill);
      map.setPaintProperty(`${layer.id}-point`, 'circle-radius', ptR);
    }
  }

  // The top row must remain on top after reordering, restoring, or undoing a removal.
  const order = new Map(layers.map((layer, index) => [layer.id, index]));
  const drawn = map.getStyle().layers.filter((layer) => 'source' in layer && order.has(layer.source));
  const rank = (layer: (typeof drawn)[number]) => ('source' in layer ? order.get(layer.source)! : -1);
  const sorted = [...drawn].sort((a, b) => rank(b) - rank(a));
  if (sorted.some((layer, i) => layer.id !== drawn[i].id)) {
    for (const layer of sorted) map.moveLayer(layer.id);
  }
}
