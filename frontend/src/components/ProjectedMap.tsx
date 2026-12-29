import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ENGINE_URL, fetchJson } from '../api';
import { computeGraduatedBreaks, computeUniqueBreaks, lineDashFor } from '../symbology';
import type { GeoLayer, SpatialReference } from '../types';
type XY = [number, number];
type Box = [number, number, number, number];
type Geometry = { type: string; coordinates: unknown; geometries?: Geometry[] };
type Item = { bounds: Box; image?: string; geometries?: Geometry[] };
type Scene = { items: Record<string, Item>; reference: SpatialReference; warnings: string[] };
const path = (pts: XY[]) => pts.map(([x, y], i) => (i ? 'L' : 'M') + x + ' ' + -y).join(' ');
function shape(geo: Geometry, r: number): React.ReactNode {
  const { type, coordinates: c } = geo;
  if (type === 'Point') return <circle cx={(c as XY)[0]} cy={-(c as XY)[1]} r={r} />;
  if (type === 'LineString') return <path d={path(c as XY[])} fill="none" />;
  if (type === 'Polygon')
    return <path d={(c as XY[][]).map((pts) => path(pts) + 'Z').join('')} fillRule="evenodd" />;
  if (type === 'GeometryCollection') return geo.geometries?.map((g, i) => <g key={i}>{shape(g, r)}</g>);
  if (type.startsWith('Multi'))
    return (c as unknown[]).map((part, i) => (
      <g key={i}>{shape({ type: type.slice(5), coordinates: part }, r)}</g>
    ));
  return null;
}
function drawing(l: GeoLayer, item: Item, units: number, select: (id: string, n: number) => void) {
  const [x, y, a, b] = item.bounds;
  const s = l.style;
  if (item.image)
    return (
      <image
        key={l.id}
        href={item.image}
        x={x}
        y={-b}
        width={a - x}
        height={b - y}
        opacity={s.opacity}
        preserveAspectRatio="none"
      />
    );
  const grad = computeGraduatedBreaks(l),
    unique = computeUniqueBreaks(l);
  return (
    <g
      key={l.id}
      fillOpacity={s.opacity}
      strokeOpacity={s.strokeOpacity??0.9}
      strokeWidth={(s.strokeWidth ?? 1) * units}
      strokeDasharray={lineDashFor(s.lineStyle)
        ?.map((n) => n * units)
        .join(' ')}
    >
      {item.geometries?.map((geo, i) => {
        const v = l.geojson?.features[i]?.properties[s.field || ''];
        const color =
          grad?.breaks.find((k) => Number(v) <= k.max)?.color ||
          unique?.breaks.find((k) => String(k.value) === String(v ?? '(空)'))?.color ||
          s.color;
        return (
          <g
            key={i}
            fill={color}
            stroke={geo.type.includes('Line')?color:geo.type.includes('Point')?s.pointStrokeColor||'#172336':s.strokeColor||color}
            onClick={() => select(l.id, i)}
          >
            {shape(geo, (s.pointSize || 4) * units)}
          </g>
        );
      })}
    </g>
  );
}
type Props = {
  crs: string;
  layers: GeoLayer[];
  workspace: string;
  zoomTarget: Box | null;
  settings: () => void;
  back: () => void;
  select: (id: string, index: number) => void;
};
export function ProjectedMap({ crs, layers, workspace, zoomTarget, settings, back, select }: Props) {
  const [scene, setScene] = useState<Scene>();
  const [error, setError] = useState('');
  const [view, setView] = useState<Box>();
  const svg = useRef<SVGSVGElement>(null);
  const output = useRef<HTMLOutputElement>(null);
  const drag = useRef<XY>();
  const [size, resize] = useState<XY>([800, 600]);
  const [retry, reload] = useState(0);
  useEffect(() => {
    const ob = new ResizeObserver(([entry]) => resize([entry.contentRect.width, entry.contentRect.height]));
    ob.observe(svg.current!);
    return () => ob.disconnect();
  }, []);
  const ids = JSON.stringify(
    layers
      .filter((l) => l.layerType === 'raster' || l.layerType === 'vector')
      .map((l) => [l.id, l.bounds, l.featureCount, l.crs]),
  );
  useEffect(() => {
    let live = true;
    setScene(undefined);
    setError('');
    setView(undefined);
    fetchJson<Scene>(ENGINE_URL + '/map/projection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, crs, ids: JSON.parse(ids).map((t: string[]) => t[0]) }),
    })
      .then((v) => {
        if (live) setScene(v);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [crs, workspace, ids, retry]);
  const fit = (list: Item[]): Box => {
    if (!list.length) return [0, 0, 1, 1];
    const min = (i: number) => Math.min(...list.map((t) => t.bounds[i]));
    const max = (i: number) => Math.max(...list.map((t) => t.bounds[i]));
    const w = max(2) - min(0),
      h = max(3) - min(1);
    const margin = Math.max(w, h) * 0.07 || (scene?.reference.kind === 'geographic' ? 0.01 : 500);
    return [min(0) - margin, -max(3) - margin, w + margin * 2, h + margin * 2];
  };
  useEffect(() => {
    if (!zoomTarget || !scene) return;
    const focus = layers.find((l) => l.bounds && l.bounds.every((v, i) => v === zoomTarget[i]));
    if (focus && scene.items[focus.id]) setView(fit([scene.items[focus.id]]));
  }, [zoomTarget, scene]);
  const visible = layers.filter((l) => l.visible && scene?.items[l.id]);
  const box = view || fit(visible.map((l) => scene!.items[l.id]));
  const units = Math.max(box[2] / Math.max(size[0], 1), box[3] / Math.max(size[1], 1));
  const [x, y, w, h] = box;
  const zoom = (f: number, cx = x + w / 2, cy = y + h / 2) => {
    if (w * f > 1e-10 && w * f < 1e12) setView([cx + (x - cx) * f, cy + (y - cy) * f, w * f, h * f]);
  };
  const content = useMemo(
    () => visible.map((l) => drawing(l, scene!.items[l.id], units, select)),
    [scene, layers, units],
  );
  return (
    <section className="projected-view">
      <div className="projected-actions">
        <button onClick={settings}>{scene?.reference.code || scene?.reference.name || '地图属性'}</button>
        <button onClick={() => zoom(0.75)}>放大</button>
        <button onClick={() => zoom(1.333333)}>缩小</button>
        <button onClick={() => setView(undefined)}>全图</button>
        <button onClick={() => reload(retry + 1)}>刷新</button>
        <button onClick={back}>返回在线地图</button>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !scene ? (
        <p>正在转换显示坐标…</p>
      ) : !visible.length ? (
        <p>没有可见的本地空间图层。</p>
      ) : null}
      {scene?.warnings.map((t, i) => (
        <p key={i} role="alert">
          {t}
        </p>
      ))}
      <svg
        ref={svg}
        viewBox={box.join(' ')}
        onWheel={(e) => {
          const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
            e.currentTarget.getScreenCTM()!.inverse(),
          );
          zoom(e.deltaY > 0 ? 1.2 : 1 / 1.2, p.x, p.y);
        }}
        onPointerDown={(e) => {
          if (e.button === 0) {
            drag.current = [e.clientX, e.clientY];
          }
        }}
        onPointerUp={() => (drag.current = undefined)}
        onPointerCancel={() => (drag.current = undefined)}
        onPointerMove={(e) => {
          const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
            e.currentTarget.getScreenCTM()!.inverse(),
          );
          const n = scene?.reference.kind === 'geographic' ? 6 : 2;
          output.current!.textContent =
            'X ' + p.x.toFixed(n) + '   Y ' + (-p.y).toFixed(n) + ' · ' + (scene?.reference.unit || '');
          if (!drag.current || !e.buttons) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setView([
            x + (drag.current[0] - e.clientX) * units,
            y + (drag.current[1] - e.clientY) * units,
            w,
            h,
          ]);
          drag.current = [e.clientX, e.clientY];
        }}
      >
        {content}
      </svg>
      <output ref={output}>拖动平移 · 滚轮缩放 · 在线底图在 Web Mercator 视图中提供</output>
    </section>
  );
}
