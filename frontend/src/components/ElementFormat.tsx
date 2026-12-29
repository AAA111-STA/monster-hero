import React from 'react';
import { printFonts, fontLabel } from './printFonts';
import './elementFormat.css';

export type ElementStyle = {
  opacity?: number;
  font?: string;
  size?: number;
  ink?: string;
  bold?: boolean;
  italic?: boolean;
  leading?: number;
  tracking?: number;
  word?: number;
  weight?: number;
  line?: string;
  fill?: string;
  dx?: number;
  dy?: number;
  zoom?: number;
};
export { printFonts };

export function FontSizeField({
  name,
  value,
  unit = 'pt',
  set,
  label = '字号',
}: {
  name: string;
  value: number;
  unit?: string;
  set: (n: number) => void;
  label?: string;
}) {
  const [draft, edit] = React.useState<string | null>(null);
  const skip = React.useRef(false);
  return (
    <div className="font-size-field">
      <span>{label}</span>
      <input
        aria-label={name + '滑块'}
        type="range"
        min={1}
        max={Math.max(36, Math.ceil(value / 24) * 24)}
        step={0.5}
        value={value}
        onChange={(e) => set(+e.target.value)}
      />
      <input
        type="number"
        min="0.1"
        step="any"
        inputMode="decimal"
        aria-label={name}
        value={draft ?? Number(value.toFixed(3))}
        onChange={(e) => edit(e.target.value)}
        onBlur={(e) => {
          const n = e.target.valueAsNumber;
          if (!skip.current && draft !== null && Number.isFinite(n) && n >= 0.1 && n !== value) set(n);
          skip.current = false;
          edit(null);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape' || e.key === 'Enter') {
            e.stopPropagation();
            e.preventDefault();
            skip.current = e.key === 'Escape';
            e.currentTarget.blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const next = Math.max(0.1, value + (e.shiftKey ? 5 : 0.5) * (e.key === 'ArrowUp' ? 1 : -1));
            edit(null);
            set(next);
          }
        }}
      />
      <span>{unit}</span>
    </div>
  );
}
type Props = {
  title: string;
  value: ElementStyle;
  set: (value: ElementStyle) => void;
  text?: boolean;
  sizeControl?: boolean;
  line?: boolean;
  fill?: boolean;
  position?: boolean;
  zoom?: boolean;
  unit?: string;
  leading?: boolean;
  defaults?: ElementStyle;
  children?: React.ReactNode;
};
export function ElementFormat({
  title,
  value,
  set,
  text = true,
  sizeControl = true,
  line = true,
  fill,
  position,
  zoom,
  unit = 'px',
  leading = true,
  defaults = {},
  children,
}: Props) {
  const v = { ...defaults, ...value };
  function change(patch: ElementStyle) {
    set({ ...value, ...patch });
  }
  const range = (
    key: keyof ElementStyle,
    name: string,
    min: number,
    max: number,
    step: number,
    fallback: number,
    unit = '',
  ) => (
    <label>
      {name}
      <input
        type="range"
        aria-label={title + name}
        min={min}
        max={max}
        step={step}
        value={Number(v[key] ?? fallback)}
        onChange={(e) => change({ [key]: +e.target.value })}
      />
      <output>
        {v[key] ?? fallback}
        {unit}
      </output>
    </label>
  );
  const color = (key: 'ink' | 'line' | 'fill', label: string) => (
    <label>
      {label}
      <input
        type="color"
        aria-label={title + label}
        value={v[key] || '#000000'}
        onChange={(e) => change({ [key]: e.target.value })}
      />
    </label>
  );
  return (
    <div className="element-format">
      <strong>
        {title}
        <button onClick={() => set({})}>恢复默认</button>
      </strong>
      {children}
      {range('opacity', '不透明度', 0, 100, 1, 100, '%')}
      {text && (
        <>
          <div className="ef-row">
            <select
              aria-label={title + '字体'}
              value={v.font || ''}
              onChange={(e) => change({ font: e.target.value || undefined })}
            >
              <option value="">原字体</option>
              {printFonts.map((f) => (
                <option key={f} value={f} style={{ fontFamily: f }}>
                  {fontLabel(f)}
                </option>
              ))}
            </select>
            <button
              aria-label={title + '加粗'}
              aria-pressed={v.bold ?? false}
              onClick={() => change({ bold: !v.bold })}
            >
              <b>B</b>
            </button>
            <button
              aria-label={title + '斜体'}
              aria-pressed={v.italic ?? false}
              onClick={() => change({ italic: !v.italic })}
            >
              <i>I</i>
            </button>
            {color('ink', '字色')}
          </div>
          {sizeControl && (
            <FontSizeField
              key={title}
              name={title + '字号'}
              value={v.size ?? 14}
              unit={unit}
              set={(size) => change({ size })}
            />
          )}
          {leading && range('leading', '行距', 0.7, 3, 0.05, 1.2, '倍')}
          {range('tracking', '字距', -0.1, 0.6, 0.01, 0, 'em')}
          {range('word', '词距', 0, 1.5, 0.05, 0, 'em')}
        </>
      )}
      {line && range('weight', '线宽', 0, 8, 0.1, 1, unit)}
      {(line || fill) && (
        <div className="ef-row">
          {line && color('line', '线色')}
          {fill && color('fill', '填充色')}
        </div>
      )}
      {position && (
        <>
          {range('dx', '水平偏移', -400, 400, 1, 0)}
          {range('dy', '垂直偏移', -250, 250, 1, 0)}
        </>
      )}
      {zoom && range('zoom', '缩放', 35, 180, 1, 100, '%')}
    </div>
  );
}
