import React, { useState, useMemo } from 'react';
import type { Map as GeoMap } from 'maplibre-gl';
import { viewpoint, type Viewpoint } from './cartoFrame';
import type { GeoLayer } from '../types';
import { renderPaper, printPng } from './layoutExport';
export type Bookmark = { id: string; name: string; view: Viewpoint };
export type SeriesPage = { name: string; view?: Viewpoint; bounds?: [number, number, number, number] };
function pagesFromLayer(layer: GeoLayer, field: string) {
  const pages: SeriesPage[] = [];
  for (const [i, f] of (layer.geojson?.features || []).entries()) {
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    function walk(p: unknown) {
      if (!Array.isArray(p)) return;
      if (typeof p[0] === 'number' && typeof p[1] === 'number') {
        x0 = Math.min(x0, p[0]);
        x1 = Math.max(x1, p[0]);
        y0 = Math.min(y0, p[1]);
        y1 = Math.max(y1, p[1]);
      } else p.forEach(walk);
    }
    walk(f.geometry?.coordinates);
    if (
      !Number.isFinite(x0 + y0 + x1 + y1) ||
      Math.abs(y0) > 85.05113 ||
      Math.abs(y1) > 85.05113 ||
      x1 - x0 > 180
    )
      continue;
    const name = String(f.properties?.[field] ?? '').trim() || layer.name + ' ' + (i + 1);
    pages.push({ name, bounds: [x0, y0, x1, y1] });
  }
  return pages;
}
export function gotoPage(map: GeoMap, page: SeriesPage) {
  map.stop();
  if (page.view) map.jumpTo(page.view);
  else if (page.bounds) {
    const [x, y, e, n] = page.bounds;
    if (x === e && y === n) map.jumpTo({ center: [x, y] });
    else {
      const div = map.getContainer();
      map.fitBounds(page.bounds, {
        padding: Math.floor(Math.min(div.clientWidth, div.clientHeight) * 0.09),
        duration: 0,
        maxZoom: 19,
      });
    }
  }
}
export function SeriesPanel({
  bookmarks,
  set,
  frame,
  layers,
  get,
  run,
  busy,
}: {
  bookmarks: Bookmark[];
  set: (v: Bookmark[]) => void;
  frame: string;
  layers: GeoLayer[];
  get: () => GeoMap | null | undefined;
  run: (pages: SeriesPage[], fmt: 'svg' | 'png' | 'pdf', title: boolean) => void;
  busy: boolean;
}) {
  const [name, rename] = useState('');
  const [source, choose] = useState('');
  const [field, select] = useState('');
  const [title, replaceTitle] = useState(true);
  const [format, change] = useState<'png' | 'svg' | 'pdf'>('svg');
  const [index, pick] = useState(0);
  const layer = layers.find((l) => l.id === source);
  const pages = useMemo(() => (layer ? pagesFromLayer(layer, field) : bookmarks), [layer, field, bookmarks]);
  const at = Math.min(index, Math.max(0, pages.length - 1));
  function save() {
    const map = get();
    if (!map) return;
    const next = {
      name: name.trim() || '范围 ' + (bookmarks.length + 1),
      id: crypto.randomUUID(),
      view: viewpoint(map),
    };
    set([...bookmarks, next]);
    rename('');
    choose('');
    pick(bookmarks.length);
  }
  return (
    <>
      <div className="carto-prop-card">
        <div className="carto-prop-title">范围书签 · {frame}</div>
        <input
          className="carto-input"
          aria-label="书签名称"
          placeholder="输入名称，保存当前中心与比例"
          maxLength={80}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
        <button className="carto-tool-chip" onClick={save} disabled={busy}>
          保存当前范围
        </button>
      </div>
      <div className="carto-prop-card">
        <div className="carto-prop-title">地图系列 · {pages.length} 页</div>
        <select
          className="carto-input"
          aria-label="系列索引"
          value={source}
          onChange={(e) => {
            choose(e.target.value);
            select('');
            pick(0);
          }}
        >
          <option value="">按范围书签</option>
          {layers
            .filter((l) => l.geojson?.features.length)
            .map((l) => (
              <option key={l.id} value={l.id}>
                按要素 · {l.name}
              </option>
            ))}
        </select>
        {layer && (
          <>
            <select
              className="carto-input"
              aria-label="系列命名字段"
              value={field}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">自动序号</option>
              {layer.columns.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
            <small>
              按索引要素定位，保留周边图层。单点沿用当前缩放。跳过无有效范围及跨日期变更线的要素。
            </small>
          </>
        )}
        {pages.length > 0 && (
          <>
            <select
              aria-label="系列页面"
              className="carto-input"
              value={at}
              onChange={(e) => pick(+e.target.value)}
            >
              {pages.map((p, i) => (
                <option key={i} value={i}>
                  {i + 1} · {p.name}
                </option>
              ))}
            </select>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className="carto-tool-chip"
                disabled={busy}
                onClick={() => {
                  const m = get();
                  if (m) gotoPage(m, pages[at]);
                }}
              >
                定位此页
              </button>
              {!layer && (
                <button
                  className="carto-tool-chip"
                  disabled={busy}
                  onClick={() => set(bookmarks.filter((_, i) => i !== at))}
                >
                  移除书签
                </button>
              )}
            </div>
            <label>
              <input type="checkbox" checked={title} onChange={(e) => replaceTitle(e.target.checked)} />
              用页名替换可见主标题
            </label>
            <select
              aria-label="系列导出格式"
              className="carto-input"
              value={format}
              onChange={(e) => change(e.target.value as typeof format)}
            >
              <option value="svg">分层 SVG · ZIP</option>
              <option value="png">PNG · ZIP</option>
              <option value="pdf">多页 PDF · 位图</option>
            </select>
            <button
              className="carto-tool-chip active"
              disabled={busy}
              onClick={() => run(pages, format, title)}
            >
              导出系列 {pages.length} 页
            </button>
          </>
        )}
      </div>
    </>
  );
}
export async function exportSeries({
  pages,
  map,
  format,
  dpi,
  width,
  height,
  update,
  draw,
  canceled,
}: {
  pages: SeriesPage[];
  map: GeoMap;
  format: 'svg' | 'png' | 'pdf';
  dpi: number;
  width: number;
  height: number;
  update: (name: string, i: number) => void;
  draw: (first: boolean) => Promise<string>;
  canceled: () => boolean;
}) {
  const original = viewpoint(map);
  const pdf = format === 'pdf' ? await (await import('pdf-lib')).PDFDocument.create() : null;
  const zip = pdf ? null : new (await import('jszip')).default();
  function check() {
    if (canceled() || !map.getContainer()?.isConnected) throw Error('已取消地图系列导出');
  }
  const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
  try {
    for (const [i, page] of pages.entries()) {
      check();
      update(page.name, i);
      gotoPage(map, page);
      const deadline = Date.now() + 20000;
      do {
        check();
        await pause();
        if (Date.now() > deadline) throw Error('第 ' + (i + 1) + ' 页底图加载超时');
      } while (!map.loaded() || map.isMoving());
      await pause();
      check();
      const source = await draw(!i);
      const name =
        String(i + 1).padStart(3, '0') + '-' + page.name.slice(0, 80).replace(/[\\/:*?"<>|]/g, '-');
      if (format === 'svg') zip!.file(name + '.svg', source);
      else {
        if (width * height * (dpi / 25.4) ** 2 > 90000000) throw Error('请降低系列输出分辨率');
        const canvas = await renderPaper(source, width, height, dpi);
        const png = await printPng(canvas, dpi);
        canvas.width = canvas.height = 1;
        if (pdf) {
          const dst = pdf.addPage([(width * 72) / 25.4, (height * 72) / 25.4]);
          const image = await pdf.embedPng(await png.arrayBuffer());
          dst.drawImage(image, { width: dst.getWidth(), height: dst.getHeight() });
          await image.embed();
        } else zip!.file(name + '.png', png);
      }
    }
    check();
    const blob = pdf
      ? new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' })
      : await zip!.generateAsync({ type: 'blob', compression: format === 'svg' ? 'DEFLATE' : 'STORE' });
    check();
    const a = document.createElement('a');
    a.download = '地图系列.' + (pdf ? 'pdf' : 'zip');
    a.href = URL.createObjectURL(blob);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  } finally {
    if (map.getContainer()?.isConnected) map.jumpTo(original);
  }
}
