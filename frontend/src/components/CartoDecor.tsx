import React from 'react';
import type { GeoLayer } from '../types';
import { computeGraduatedBreaks, computeUniqueBreaks } from '../symbology';
import { ElementFormat, type ElementStyle } from './ElementFormat';
import './cartoDecor.css';

const names: Record<string, string> = {
  north: '指北针',
  scale: '比例尺',
  legend: '图例',
  bar: '颜色条',
  inset: '定位图',
  title: '标题',
  footer: '页脚',
  anno: '标注',
  chart: '统计图',
};
export function DecorControls({
  id,
  style,
  defaults,
  set,
}: {
  id: string;
  style?: ElementStyle;
  defaults: ElementStyle;
  set: (v: ElementStyle) => void;
}) {
  const name = names[id.split(':')[0]];
  if (!name) return null;
  return (
    <div className="carto-prop-card">
      <ElementFormat
        title={name}
        value={style || {}}
        set={set}
        defaults={defaults}
        leading={!['north', 'scale', 'inset', 'chart'].includes(id)}
      />
    </div>
  );
}
export function decorProps(id: string, style: ElementStyle = {}) {
  return {
    'data-decor': id,
    'data-format': Object.keys(style)
      .filter((k) => style[k as keyof ElementStyle] != null)
      .join(' '),
  };
}
export function decorStyle(style: ElementStyle = {}): React.CSSProperties {
  const s: Record<string, string | number | undefined> = {
    opacity: (style.opacity ?? 100) / 100,
    '--deco-font': style.font,
    '--deco-color': style.ink,
    '--deco-bold': style.bold ? '700' : '400',
    '--deco-style': style.italic ? 'italic' : 'normal',
    '--deco-leading': style.leading,
    '--deco-spacing': (style.tracking || 0) + 'em',
    '--deco-word': (style.word || 0) + 'em',
    '--deco-size': (style.size || 14) + 'px',
    '--deco-line': style.line,
    '--deco-weight': (style.weight || 0) + 'px',
  };
  return s as React.CSSProperties;
}
export type BarSettings = {
  show: boolean;
  layer: string;
  title: string;
  xPct: number;
  yPct: number;
  width: number;
  height: number;
  vertical: boolean;
  reverse: boolean;
};
export const initialBar: BarSettings = {
  show: false,
  layer: '',
  title: '',
  xPct: 16,
  yPct: 74,
  width: 150,
  height: 12,
  vertical: false,
  reverse: false,
};
export function getStops(layer: GeoLayer) {
  if (layer.raster) {
    const st = layer.raster.stats;
    if (st.renderMode === 'rgb' || !st.legend?.length) return null;
    return {
      continuous: st.renderMode !== 'categorical',
      steps: st.legend.map((t) => ({ color: t.color, label: t.label || String(t.value) })),
    };
  }
  if (layer.layerType !== 'vector') return null;
  const grad = computeGraduatedBreaks(layer);
  if (grad?.breaks.length)
    return {
      continuous: false,
      steps: grad.breaks.map((b) => ({ color: b.color, label: b.min + '–' + b.max })),
    };
  const unique = computeUniqueBreaks(layer);
  if (unique?.breaks.length)
    return { continuous: false, steps: unique.breaks.map((b) => ({ color: b.color, label: b.label })) };
  return null;
}
export type ColorLayer = { layer: GeoLayer; stops: NonNullable<ReturnType<typeof getStops>> };
export function BarArtwork({ config, source }: { config: BarSettings; source: ColorLayer }) {
  const { steps, continuous } = source.stops;
  const { width: w, height: h, vertical: v, reverse } = config;
  const list = reverse ? [...steps].reverse() : steps;
  const gradient =
    'linear-gradient(' + (v ? '180' : '90') + 'deg,' + list.map((t) => t.color).join(',') + ')';
  return (
    <>
      <div style={{ fontWeight: 600, marginBottom: 3 }}>{config.title || source.layer.name}</div>
      {continuous ? (
        <div style={{ display: 'flex', flexDirection: v ? 'row' : 'column', gap: 3 }}>
          <div className="carto-key" style={{ background: gradient, width: v ? h : w, height: v ? w : h }} />
          <div
            style={{ display: 'flex', justifyContent: 'space-between', flexDirection: v ? 'column' : 'row' }}
          >
            <span>{list[0].label}</span>
            <span>{list[list.length - 1].label}</span>
          </div>
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            flexDirection: v ? 'column' : 'row',
            height: v ? 'auto' : undefined,
            minWidth: v ? undefined : w,
          }}
        >
          {list.map((t, i) => (
            <div
              key={i}
              style={{
                display: 'flex',
                flex: 1,
                flexDirection: v ? 'row' : 'column',
                alignItems: v ? 'center' : 'stretch',
                gap: 4,
              }}
            >
              <div
                className="carto-key"
                style={{
                  background: t.color,
                  height: v ? Math.max(16, w / list.length) : h,
                  width: v ? h : '100%',
                }}
              />
              <span style={{ textAlign: 'center', padding: '0 3px' }}>{t.label}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
export function BarControls({
  config,
  set,
  sources,
}: {
  config: BarSettings;
  set: (bar: BarSettings) => void;
  sources: ColorLayer[];
}) {
  const update = (patch: Partial<BarSettings>) => set({ ...config, ...patch });
  return (
    <div className="carto-prop-card">
      <label className="carto-field">
        关联图层
        <select
          className="carto-input"
          aria-label="颜色条图层"
          value={config.layer}
          onChange={(e) => update({ layer: e.target.value })}
        >
          <option value="">首个可用图层</option>
          {sources.map((s) => (
            <option value={s.layer.id} key={s.layer.id}>
              {s.layer.name}
            </option>
          ))}
        </select>
      </label>
      {!sources.length && <small>请为图层设置数值分级或唯一值符号，或加载带图例的单波段栅格。</small>}
      <label className="carto-field">
        标题与单位
        <input
          className="carto-input"
          aria-label="颜色条标题"
          value={config.title}
          onChange={(e) => update({ title: e.target.value })}
        />
      </label>
      <label className="carto-field">
        色带长度 {config.width} px
        <input
          type="range"
          min={60}
          max={400}
          value={config.width}
          onChange={(e) => update({ width: +e.target.value })}
        />
      </label>
      <label className="carto-field">
        色带宽度 {config.height} px
        <input
          type="range"
          min={4}
          max={42}
          value={config.height}
          onChange={(e) => update({ height: +e.target.value })}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={config.vertical}
          onChange={(e) => update({ vertical: e.target.checked })}
        />
        竖向排列
      </label>
      <label>
        <input
          type="checkbox"
          checked={config.reverse}
          onChange={(e) => update({ reverse: e.target.checked })}
        />
        调换方向
      </label>
      <button className="carto-tool-chip" onClick={() => update({ show: !config.show })}>
        {config.show ? '隐藏颜色条' : '显示颜色条'}
      </button>
    </div>
  );
}
