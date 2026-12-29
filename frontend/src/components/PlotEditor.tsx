import {printFonts} from './printFonts';
import React, { useState, useRef, useLayoutEffect } from 'react';
import { Undo2, Redo2, RotateCcw, ZoomIn, ZoomOut, MousePointer2 } from 'lucide-react';
import { cleanSVG, svgDoc, isSVG, dataText, type FigureSource } from './figureDocument';

type Version = { xml: string; undo: string[]; redo: string[] };
const revisions = new WeakMap<FigureSource, Version>();
const serialize = (svg: Element) => new XMLSerializer().serializeToString(svg);
const shape = 'path,rect,text,tspan,circle,ellipse,polygon,polyline,line,image,use';
const group =
  'g[id^="PathCollection"],g[id^="PolyCollection"],g[id^="QuadMesh"],g[id^="LineCollection"],g[id^="line2d"],g[id^="legend_"],g[id^="matplotlib.axis"],g[id^="axes_"]';
type Part = SVGElement;
function base(figure: FigureSource) {
  if (!isSVG(figure.dataUrl)) {
    if (!/^data:image\/(jpeg|png|webp);base64,[a-z0-9+=/\s]+$/i.test(figure.dataUrl))
      throw Error('无法读取图件');
    const img = new Image();
    img.src = figure.dataUrl;
    const w = img.naturalWidth || 960,
      h = img.naturalHeight || 640;
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
      w +
      ' ' +
      h +
      '"><image width="' +
      w +
      '" height="' +
      h +
      '" href="' +
      figure.dataUrl +
      '"/></svg>'
    );
  }
  const root = svgDoc(dataText(cleanSVG(dataText(figure.dataUrl))));
  // Marker strokes hard-coded in a shared definition would override each selected point.
  const marked = new Set<SVGElement>();
  for (const use of root.querySelectorAll<SVGUseElement>('use')) {
    const ref = use.href.baseVal;
    if (!ref.startsWith('#')) continue;
    const marker = root.ownerDocument.getElementById(ref.slice(1)) as unknown as SVGElement;
    if (!marker || marker.localName !== 'path' || !marker.closest('defs')) continue;
    for (const k of ['fill', 'stroke', 'stroke-width', 'stroke-opacity', 'fill-opacity']) {
      const value = marker.style.getPropertyValue(k) || marker.getAttribute(k);
      if (value && !use.style.getPropertyValue(k) && !use.hasAttribute(k)) use.setAttribute(k, value);
    }
    marked.add(marker);
  }
  for (const m of marked)
    for (const k of ['fill', 'stroke', 'stroke-width', 'stroke-opacity', 'fill-opacity']) {
      m.style.removeProperty(k);
      m.removeAttribute(k);
    }
  return serialize(root);
}
export function plotXml(figure: FigureSource) {
  return revisions.get(figure)?.xml || base(figure);
}
export function editedPlot(figure: FigureSource) {
  const xml = revisions.get(figure)?.xml;
  return xml ? { ...figure, dataUrl: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml) } : figure;
}
function color(value: string) {
  const rgb = value.match(/\d+/g);
  return rgb
    ? '#' +
        rgb
          .slice(0, 3)
          .map((c) => Number(c).toString(16).padStart(2, '0'))
          .join('')
    : '#000000';
}
function parts(root: Element) {
  return [...root.querySelectorAll<Part>(shape)].filter(
    (x) => !x.closest('defs,clipPath,mask,pattern') && !(x.localName === 'text' && x.querySelector('tspan')),
  );
}
const isText = (e: Part) => ['text', 'tspan'].includes(e.localName);
function label(el: Part) {
  const name = el.closest('g[id]')?.id || el.localName;
  if (isText(el)) return '文字 · ' + (el.textContent || '').slice(0, 26);
  if (el.localName === 'use') return name.startsWith('PathCollection') ? '数据点' : '标记';
  if (el.localName === 'image') return '位图';
  if (name.startsWith('line2d')) return '线条';
  if (name.startsWith('QuadMesh')) return '色带 / 网格';
  if (name.startsWith('patch')) return '图框 / 色块';
  return '图形 · ' + name;
}
export function PlotEditor({ figure }: { figure: FigureSource }) {
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<SVGSVGElement | null>(null);
  const all = useRef<Part[]>([]);
  const [target, select] = useState<Part>();
  const [scope, setScope] = useState('one');
  const [zoom, setZoom] = useState(100);
  const [error, setError] = useState('');
  const [, refresh] = useState(0);
  const ver = () => revisions.get(figure);
  function pick(el?: Part) {
    const shadow = host.current?.shadowRoot;
    if (shadow) shadow.querySelector('[data-current]')?.removeAttribute('data-current');
    el?.setAttribute('data-current', '');
    select(el);
  }
  function attach(xml: string, index = -1) {
    const node = host.current!;
    const shadow = node.shadowRoot || node.attachShadow({ mode: 'open' });
    const svg = document.importNode(svgDoc(xml), true) as unknown as SVGSVGElement;
    const css = document.createElement('style');
    css.textContent =
      'svg{width:100%;height:100%;display:block;overflow:visible} :is(' +
      shape +
      '){cursor:crosshair} :is(' +
      shape +
      '):hover,[data-current]{outline:1.25px dashed #1287ec;outline-offset:2px} text,tspan{cursor:text;user-select:none} path,line,polyline{pointer-events:visiblePainted}';
    shadow.replaceChildren(css, svg);
    root.current = svg;
    all.current = parts(svg);
    svg.onclick = (e) => {
      const x = (e.target as Element).closest<Part>(shape);
      const el = x?.localName === 'text' && x.querySelector('tspan') ? x.querySelector<Part>('tspan') : x;
      setScope('one');
      pick(el || undefined);
    };
    pick(all.current[index]);
    refresh((v) => v + 1);
  }
  useLayoutEffect(() => {
    let live = true;
    const start = async () => {
      try {
        if (!isSVG(figure.dataUrl)) {
          if (!/^data:image\/(png|jpeg|webp);base64,/i.test(figure.dataUrl)) throw Error('只支持内嵌图像');
          const img = new Image();
          img.src = figure.dataUrl;
          await img.decode();
        }
        if (live) attach(plotXml(figure));
      } catch (e) {
        if (live) setError(String(e));
      }
    };
    start();
    return () => {
      live = false;
    };
  }, [figure]);
  const items = all.current;
  const idx = target ? items.indexOf(target) : -1;
  function targets() {
    if (scope === 'text') return items.filter(isText);
    if (scope === 'frame')
      return items.filter((x) => x.closest('g[id^="patch_"]') && getComputedStyle(x).fill === 'none');
    if (!target) return [];
    if (scope === 'same') return items.filter((x) => x.localName === target.localName);
    if (scope === 'series') {
      const parent = target.closest(group) || target.parentElement;
      return items.filter((x) => parent?.contains(x) && x.localName === target.localName);
    }
    return [target];
  }
  const affected = targets();
  const sample = affected.includes(target!) ? target : affected[0];
  const cs = sample && getComputedStyle(sample);
  function record(xml: string, prev: string) {
    const v = ver() || { xml: prev, undo: [], redo: [] };
    if (xml === prev) return;
    const limit = Math.min(24, Math.max(1, Math.floor(10000000 / Math.max(1, prev.length))));
    v.undo = [...v.undo, prev].slice(-limit);
    v.redo = [];
    v.xml = xml;
    revisions.set(figure, v);
    refresh((x) => x + 1);
  }
  // Grouped Matplotlib labels contain one text element per line.
  function lines(el: Part) {
    const block = el.closest('g[id^="text_"]');
    return block ? [...block.querySelectorAll<SVGElement>('text')] : [];
  }
  function transformPart(el: Part) {
    const oldTransform = el.dataset.transform ?? el.getAttribute('transform') ?? '';
    el.dataset.transform = oldTransform;
    const box = (el as SVGGraphicsElement).getBBox();
    const cx = box.x + box.width / 2,
      cy = box.y + box.height / 2;
    const dx = Number(el.dataset.shiftX || 0);
    const dy = Number(el.dataset.shiftY || 0) + Number(el.dataset.lineOffset || 0);
    const scale = Number(el.dataset.scale || 100) / 100;
    el.setAttribute(
      'transform',
      'translate(' +
        dx +
        ' ' +
        dy +
        ') ' +
        oldTransform +
        ' translate(' +
        cx +
        ' ' +
        cy +
        ') scale(' +
        scale +
        ') translate(' +
        -cx +
        ' ' +
        -cy +
        ')',
    );
  }
  function paint(key: string, val: string) {
    if (!root.current || !sample) return;
    target?.removeAttribute('data-current');
    const old = ver()?.xml || serialize(root.current);
    for (const el of affected) {
      if (key === 'text') {
        if (el === target) el.textContent = val;
        continue;
      }
      if (key === 'leading') {
        const block = lines(el);
        for (const [n, line] of block.entries()) {
          line.dataset.leading = val;
          line.dataset.lineOffset = String(n * Number(val));
          transformPart(line);
        }
      } else if (key === 'zoom' || key === 'shiftX' || key === 'shiftY') {
        el.dataset[key === 'zoom' ? 'scale' : key] = val;
        transformPart(el);
      } else {
        if (key === 'stroke-width' && getComputedStyle(el).stroke === 'none') el.style.stroke = '#000000';
        el.style.setProperty(key, val);
      }
    }
    record(serialize(root.current), old);
    target?.setAttribute('data-current', '');
  }
  function restore(action: 'undo' | 'redo' | 'reset') {
    const v = ver();
    if (!v) return;
    if (action === 'reset') {
      const xml = base(figure);
      record(xml, v.xml);
      attach(xml);
      return;
    }
    const xml = v[action].pop();
    if (!xml) return;
    v[action === 'undo' ? 'redo' : 'undo'].push(v.xml);
    v.xml = xml;
    attach(xml, idx);
  }
  const numeric = (
    title: string,
    key: string,
    current: string | number,
    unit = '',
    min = 0,
    max = 500,
    step = 0.5,
  ) => (
    <label>
      {title}
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        value={Number.parseFloat(String(current)) || 0}
        onChange={(e) => {
          const value = e.target.valueAsNumber;
          if (Number.isFinite(value)) paint(key, String(Math.min(max, Math.max(min, value))) + unit);
        }}
      />
    </label>
  );
  return (
    <div className="plot-editor">
      <div className="plot-center">
        <div className="plot-bar">
          <button title="撤销" disabled={!ver()?.undo.length} onClick={() => restore('undo')}>
            <Undo2 size={14} />
          </button>
          <button title="重做" disabled={!ver()?.redo.length} onClick={() => restore('redo')}>
            <Redo2 size={14} />
          </button>
          <button disabled={!ver()?.undo.length} onClick={() => restore('reset')}>
            <RotateCcw size={14} />
            原图
          </button>
          <i />
          <button title="缩小" onClick={() => setZoom(Math.max(50, zoom - 25))}>
            <ZoomOut size={14} />
          </button>
          <button title="适应窗口" onClick={() => setZoom(100)}>
            {zoom}%
          </button>
          <button title="放大" onClick={() => setZoom(Math.min(400, zoom + 25))}>
            <ZoomIn size={14} />
          </button>
        </div>
        <div className="plot-scroll">
          {error && <span role="alert">{error}</span>}
          <div className="plot-paper" style={{ width: zoom + '%', height: zoom + '%' }} ref={host} />
        </div>
        <div className="plot-foot">{figure.title}</div>
      </div>
      <aside className="plot-properties">
        <strong>
          <MousePointer2 size={14} />
          图件样式
        </strong>
        <select
          aria-label="选中组件"
          value={idx}
          onChange={(e) => {
            setScope('one');
            pick(items[Number(e.target.value)]);
          }}
        >
          <option value={-1}>点选图中的组件</option>
          {items.map((el, i) =>
            i < 300 || isText(el) || idx === i ? (
              <option key={i} value={i}>
                {i + 1} {label(el)}
              </option>
            ) : null,
          )}
        </select>
        <select aria-label="样式应用范围" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="one">仅当前组件</option>
          <option value="series">同组同类组件</option>
          <option value="same">全图同类图元</option>
          <option value="text">全部文字</option>
          <option value="frame">坐标轴边框</option>
        </select>
        {!isSVG(figure.dataUrl) && <p>原图为位图，仅能编辑整图。新生成的矢量图可逐项编辑。</p>}
        {cs && sample ? (
          <>
            <small>已选 {affected.length} 个组件</small>
            {isText(sample) && (
              <>
                {scope === 'one' && (
                  <label>
                    文本
                    <input value={sample.textContent || ''} onChange={(e) => paint('text', e.target.value)} />
                  </label>
                )}
                <label>
                  字体
                  <input
                    list="plot-fonts"
                    value={cs.fontFamily.replaceAll('"', '').split(',')[0]}
                    onChange={(e) => paint('font-family', e.target.value)}
                  />
                </label>
                <datalist id="plot-fonts">
                  {[...printFonts, 'DejaVu Sans'].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </datalist>
                {numeric('字号', 'font-size', cs.fontSize, 'px', 0.1, 1024, 0.1)}
                {lines(sample).length > 1 &&
                  numeric('附加行距', 'leading', sample.dataset.leading || 0, '', -40, 60)}
                {numeric('字距', 'letter-spacing', cs.letterSpacing, 'px', -10, 60)}
                {numeric('词距', 'word-spacing', cs.wordSpacing, 'px', -10, 60)}
                <div className="plot-bar">
                  <button
                    aria-pressed={Number(cs.fontWeight) >= 600}
                    onClick={() => paint('font-weight', Number(cs.fontWeight) >= 600 ? '400' : '700')}
                  >
                    粗体
                  </button>
                  <button
                    aria-pressed={cs.fontStyle === 'italic'}
                    onClick={() => paint('font-style', cs.fontStyle === 'italic' ? 'normal' : 'italic')}
                  >
                    斜体
                  </button>
                </div>
              </>
            )}
            {sample.localName !== 'image' && (
              <>
                <label>
                  {isText(sample) ? '文字色' : '填充色'}
                  <input
                    type="color"
                    value={color(cs.fill)}
                    onChange={(e) => paint('fill', e.target.value)}
                  />
                </label>
                <label>
                  描边色
                  <input
                    type="color"
                    value={color(cs.stroke)}
                    onChange={(e) => paint('stroke', e.target.value)}
                  />
                </label>
                {numeric(
                  '线框粗细',
                  'stroke-width',
                  cs.stroke === 'none' ? 0 : cs.strokeWidth,
                  'px',
                  0,
                  40,
                  0.1,
                )}
                <label>
                  线型
                  <select
                    value={cs.strokeDasharray === 'none' ? 'none' : cs.strokeDasharray.replace(/px/g, '')}
                    onChange={(e) => paint('stroke-dasharray', e.target.value)}
                  >
                    <option value="none">实线</option>
                    <option value="6, 3">虚线</option>
                    <option value="1, 2">点线</option>
                    <option value="6, 2, 1, 2">点划线</option>
                  </select>
                </label>
                <div className="plot-bar">
                  <button onClick={() => paint('fill', 'none')}>无填充</button>
                  <button onClick={() => paint('stroke', 'none')}>无描边</button>
                </div>
              </>
            )}
            {numeric('不透明度', 'opacity', cs.opacity, '', 0, 1, 0.05)}
            {numeric('大小 %', 'zoom', sample.dataset.scale || 100, '', 1, 600, 5)}
            {numeric('水平位移', 'shiftX', sample.dataset.shiftX || 0, '', -5000, 5000)}
            {numeric('垂直位移', 'shiftY', sample.dataset.shiftY || 0, '', -5000, 5000)}
          </>
        ) : (
          <p>点击散点、轴线、文字或图例，然后选择应用范围。选择「同组同类组件」可一次修改整组散点。</p>
        )}
      </aside>
    </div>
  );
}
