import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CrsField } from './CrsField';
import type { GeoLayer } from '../types';
import { X } from 'lucide-react';
import './spatialReference.css';

type Options = { value?: string; message?: string; layers?: GeoLayer[] };
export function crsCode(code: string) {
  return code.length > 32 ? '自定义坐标系' : code;
}
function Picker({ options, done }: { options: Options; done: (v: string | null) => void }) {
  const [value, setValue] = useState(options.value || '');
  const map = !!options.layers;
  const layers = options.layers?.filter((l) => l.crs && ['vector', 'raster'].includes(l.layerType)) || [];
  return (
    <div
      className="spatial-mask"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !document.querySelector('.arc-crs-backdrop')) done(null);
      }}
    >
      <section
        className="spatial-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={map ? '地图属性' : '确认源坐标系'}
      >
        <header>
          <strong>{map ? '地图属性 · 显示坐标系' : '确认源坐标系'}</strong>
          <button className="icon-btn" title="关闭" onClick={() => done(null)}>
            <X size={16} />
          </button>
        </header>
        <p>{map ? '切换整张地图的显示坐标系，保留各图层原始坐标与分析结果。' : options.message}</p>
        {map && (
          <label>
            采用图层坐标系
            <select value="" onChange={(e) => setValue(e.target.value)}>
              <option disabled value="">
                从当前地图选取…
              </option>
              {layers.map((l) => (
                <option key={l.id} value={l.spatialReference?.code || l.crs}>
                  {l.name} · {l.spatialReference?.name || crsCode(l.crs)}
                </option>
              ))}
            </select>
          </label>
        )}
        <CrsField
          locale="zh"
          value={value}
          onChange={setValue}
          placeholder="浏览坐标系目录或输入 WKID / WKT"
        />
        <div className="spatial-quick">
          {[
            ['EPSG:4326', 'WGS 84'],
            ['EPSG:4490', 'CGCS2000'],
            ['EPSG:3857', 'Web Mercator'],
          ].map(([v, name]) => (
            <button type="button" aria-pressed={v === value} key={v} onClick={() => setValue(v)}>
              {name}
            </button>
          ))}
        </div>
        <small>
          {map
            ? '其他坐标系使用投影平面浏览工作区图层。在线底图、3D 地形及遥感交互工具在 Web Mercator 视图中可用。'
            : '请核对原始数据说明。不同基准面可能使用相同的经纬度范围。'}
        </small>
        <footer>
          {options.message?.includes('坐标列') && (
            <button className="btn" onClick={() => done('table')}>
              仅作普通表格
            </button>
          )}
          <button className="btn" onClick={() => done(null)}>
            取消
          </button>
          <button
            className="btn btn-primary"
            disabled={!value.trim()}
            onClick={() => done(value.trim().replace(/^(?:EPSG:|ARCGIS:)?3857$/i, 'EPSG:3857'))}
          >
            {map ? '应用到地图' : '确认导入'}
          </button>
        </footer>
      </section>
    </div>
  );
}
export function askCrs(options: Options) {
  return new Promise<string | null>((resolve) => {
    const node = document.createElement('div');
    document.body.append(node);
    const root = createRoot(node);
    root.render(
      <Picker
        options={options}
        done={(v) => {
          root.unmount();
          node.remove();
          resolve(v);
        }}
      />,
    );
  });
}
