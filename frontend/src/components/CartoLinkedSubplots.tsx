import React, { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import { ENGINE_URL, localHeaders } from '../api';
import { syncLayoutLayers } from './cartoLayers';
import { configureFrame, type CameraLock } from './cartoFrame';
import type { GeoLayer } from '../types';

interface SingleSubplotPanelProps {
  panelIdx: number;
  lock?: CameraLock;
  label: string;
  basemapStyle: maplibregl.StyleSpecification;
  layers: GeoLayer[];
  boundLayerIds: string[];
  center: [number, number];
  zoom: number;
  mapActivated: boolean;
  borderColor: string;
  textColor: string;
  fontCss: string;
  onCameraChange?: (
    panelIdx: number,
    center: [number, number],
    zoom: number,
    bounds: [number, number, number, number],
  ) => void;
  onRegisterMap: (panelIdx: number, map: maplibregl.Map | null) => void;
}

export const SingleSubplotPanel: React.FC<SingleSubplotPanelProps> = ({
  panelIdx,
  lock,
  label,
  basemapStyle,
  layers,
  boundLayerIds,
  center,
  zoom,
  mapActivated,
  borderColor,
  textColor,
  fontCss,
  onCameraChange,
  onRegisterMap,
}) => {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleTickRef = useRef(0);
  const [styleReady, setStyleReady] = React.useState(0);
  const internalSyncRef = useRef(false);
  const onCamera = useRef(onCameraChange);
  onCamera.current = onCameraChange;

  useEffect(() => {
    if (!elRef.current) return;
    const map = new maplibregl.Map({
      transformRequest: (url) =>
        url.startsWith(ENGINE_URL + '/') ? { url, headers: Object.fromEntries(localHeaders(url)) } : { url },
      container: elRef.current,
      style: basemapStyle,
      center,
      zoom,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    map.touchZoomRotate.disableRotation();
    map.on('load', () => {
      styleTickRef.current += 1;
      setStyleReady(styleTickRef.current);
    });
    map.on('style.load', () => {
      styleTickRef.current += 1;
      setStyleReady(styleTickRef.current);
    });
    map.on('move', () => {
      if (internalSyncRef.current || !onCamera.current) return;
      const c = map.getCenter();
      const b = map.getBounds();
      onCamera.current(panelIdx, [c.lng, c.lat], map.getZoom(), [
        b.getWest(),
        b.getSouth(),
        b.getEast(),
        b.getNorth(),
      ]);
    });
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(elRef.current);
    mapRef.current = map;
    onRegisterMap(panelIdx, map);
    return () => {
      onRegisterMap(panelIdx, null);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update basemap when changed
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(basemapStyle);
  }, [basemapStyle]);

  // Sync camera from sibling panels
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const cur = map.getCenter();
    const curZ = map.getZoom();
    if (
      Math.abs(cur.lng - center[0]) < 1e-6 &&
      Math.abs(cur.lat - center[1]) < 1e-6 &&
      Math.abs(curZ - zoom) < 1e-4
    ) {
      return;
    }
    internalSyncRef.current = true;
    // Programmatic restores (including Undo) must be able to restore a locked view.
    const guard = map.transformCameraUpdate;
    map.transformCameraUpdate = null;
    map.jumpTo({ center, zoom });
    if (guard) configureFrame(map, mapActivated, lock);
    internalSyncRef.current = false;
  }, [center, zoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) configureFrame(map, mapActivated, lock);
  }, [mapActivated, lock]);

  const bindingKey = JSON.stringify(boundLayerIds);
  useEffect(() => {
    const map = mapRef.current;
    if (map && styleReady && map.getStyle()) syncLayoutLayers(map, layers, JSON.parse(bindingKey));
  }, [layers, bindingKey, styleReady]);

  return (
    <div
      className="carto-subplot-cell"
      style={{ borderColor, pointerEvents: mapActivated ? 'auto' : 'none' }}
    >
      <div ref={elRef} style={{ width: '100%', height: '100%' }} />
      {label && (
        <span className="carto-subplot-badge" style={{ borderColor, color: textColor, fontFamily: fontCss }}>
          {label}
        </span>
      )}
    </div>
  );
};

interface CartoLinkedSubplotsProps {
  mode: '1x2' | '2x1' | '2x2';
  labels: string[];
  basemapStyle: maplibregl.StyleSpecification;
  layers: GeoLayer[];
  panelLayerBindings: Record<number, string[]>;
  center: [number, number];
  zoom: number;
  mapActivated: boolean;
  borderColor: string;
  textColor: string;
  fontCss: string;
  onSyncCamera: (center: [number, number], zoom: number, bounds: [number, number, number, number]) => void;
  subplotMapsRef: React.MutableRefObject<Record<number, maplibregl.Map | null>>;
}

export const CartoLinkedSubplots: React.FC<CartoLinkedSubplotsProps> = ({
  mode,
  labels,
  basemapStyle,
  layers,
  panelLayerBindings,
  center,
  zoom,
  mapActivated,
  borderColor,
  textColor,
  fontCss,
  onSyncCamera,
  subplotMapsRef,
}) => {
  const count = mode === '2x2' ? 4 : 2;
  const visibleIds = layers.filter((l) => l.visible).map((l) => l.id);

  return (
    <div className={`carto-subplot-overlay linked-live mode-${mode}`}>
      {Array.from({ length: count }).map((_, idx) => {
        // Default smart assignment: if user hasn't customized panel bindings, assign i-th layer when >= count layers exist, else all visible layers
        const bound =
          panelLayerBindings[idx] !== undefined
            ? panelLayerBindings[idx]
            : visibleIds.length >= count
              ? [visibleIds[idx]]
              : visibleIds;
        return (
          <SingleSubplotPanel
            key={idx}
            panelIdx={idx}
            label={labels[idx] || `(${String.fromCharCode(97 + idx)})`}
            basemapStyle={basemapStyle}
            layers={layers}
            boundLayerIds={bound}
            center={center}
            zoom={zoom}
            mapActivated={mapActivated}
            borderColor={borderColor}
            textColor={textColor}
            fontCss={fontCss}
            onCameraChange={(_pi, c, z, b) => onSyncCamera(c, z, b)}
            onRegisterMap={(pi, m) => {
              subplotMapsRef.current[pi] = m;
            }}
          />
        );
      })}
    </div>
  );
};

/* ==================== Embedded Statistical Inset Chart SVG ==================== */

export type ShareResult = {
  unit: string;
  total: number;
  bars: Array<{ label: string; count: number; value: number }>;
};
export function renderEmbeddedStatChartSvg({
  data,
  title,
  accentColor,
  textColor,
  borderColor,
  fontCss,
  width,
  height,
  notice,
}: {
  data: ShareResult | null;
  title: string;
  accentColor: string;
  textColor: string;
  borderColor: string;
  fontCss: string;
  width: number;
  height: number;
  notice: string;
}) {
  const bars = data?.bars || [];
  const step = (width - 14) / Math.max(bars.length, 1),
    baseline = height - 24;
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      data-chart-ready={!!data}
      fontFamily={fontCss}
      fill={textColor}
      textAnchor="middle"
    >
      <text x={width / 2} y={12} fontWeight="bold" fontSize={10}>
        {title || '类别占比'}
        {data ? ' · ' + data.unit + ' (%)' : ''}
      </text>
      {!data ? (
        <text x={width / 2} y={height / 2} fontSize={9}>
          {notice.slice(0, 18)}
        </text>
      ) : (
        <>
          <line x1={7} x2={width - 7} y1={baseline} y2={baseline} stroke={borderColor} />
          {bars.map((b, i) => {
            const x = 7 + (i + 0.5) * step,
              h = (b.value / max) * (baseline - 30);
            return (
              <g key={i}>
                <title>
                  {b.label} · {b.count}/{data.total}
                </title>
                <rect
                  x={x - step * 0.32}
                  y={baseline - h}
                  width={step * 0.64}
                  height={h}
                  fill={accentColor}
                />
                <text x={x} y={baseline - h - 3} fontSize={8}>
                  {+b.value.toFixed(1)}
                </text>
                <text x={x} y={baseline + 10} fontSize={8}>
                  {b.label.length > Math.floor(step / 8)
                    ? b.label.slice(0, Math.max(1, Math.floor(step / 8) - 1)) + '…'
                    : b.label}
                </text>
              </g>
            );
          })}
          <text x={width / 2} y={height - 2} fontSize={8}>
            有效{data.unit}数 {data.total}
          </text>
        </>
      )}
    </svg>
  );
}
