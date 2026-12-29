import React, { useEffect, useLayoutEffect, useState, useRef } from 'react';
import {
  Archive,
  ChartNoAxesCombined,
  Copy,
  Download,
  Map,
  Maximize2,
  Minimize2,
  Minus,
  PanelsTopLeft,
  X,
  SquareArrowOutUpRight,
} from 'lucide-react';
import { saveVaultItemApi } from '../api';
import type { AnalyticsResultPayload as Result, AnalyticsMapFieldSpec as Field, GeoLayer } from '../types';
import type { FigureSource } from './figureDocument';
import { PlotEditor, editedPlot } from './PlotEditor';
import { exportPlot, download } from './plotExport';
import './analyticsResults.css';

type Props = {
  open: boolean;
  zIndex: number;
  layers: GeoLayer[];
  history: Result[];
  activeIdx: number;
  onSelectIdx: (index: number) => void;
  onClose: () => void;
  onFocus: () => void;
  onVaultUpdated: () => void;
  onOpenCodeInEditor: (name: string, script: string) => void;
  onMap: (name?: string) => void;
  onLayout: (src?: FigureSource) => void;
  onMapLayout: (name: string, field?: string) => void;
  onSyncMapField: (layerName: string, field: Field, mode: '2d' | '3d') => void;
};
function ReportTable({ table }: { table: NonNullable<Result['table']> }) {
  const [sort, change] = useState({ column: '', sign: 1 });
  const cols = table.columns,
    rows = [...table.rows];
  const value = (row: Record<string, unknown>, name: string) =>
    String((Array.isArray(row) ? row[cols.indexOf(name)] : row[name]) ?? '');
  if (sort.column)
    rows.sort((a, b) => {
      const x = value(a, sort.column),
        y = value(b, sort.column);
      return sort.sign * (Number.isFinite(+x) && Number.isFinite(+y) ? +x - +y : x.localeCompare(y, 'zh'));
    });
  const csv = () =>
    [cols, ...rows.map((row) => cols.map((c) => value(row, c)))]
      .map((line) => line.map((v) => '"' + v.replaceAll('"', '""') + '"').join(','))
      .join('\r\n');
  return (
    <>
      <div className="ar-tools">
        {rows.length} 行 · 点击列名排序
        <button onClick={() => navigator.clipboard.writeText(csv())}>
          <Copy size={13} />
          复制表格
        </button>
        <button onClick={() => download(new Blob(['\uFEFF' + csv()], { type: 'text/csv' }), '结果表.csv')}>
          <Download size={13} />
          保存 CSV
        </button>
      </div>
      <div className="ar-table">
        <table>
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c} onClick={() => change({ column: c, sign: sort.column === c ? -sort.sign : 1 })}>
                  {c} {sort.column === c ? (sort.sign === 1 ? '↑' : '↓') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {cols.map((c) => (
                  <td key={c}>{value(r, c)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
function initialRect() {
  const w = Math.min(1220, innerWidth - 40),
    h = Math.min(800, innerHeight - 80);
  return { x: (innerWidth - w) / 2, y: (innerHeight - h) / 2 + 12, w, h };
}
const ids = new WeakMap<Result, number>();
let lastId = 0;
export function AnalyticsResultsWindow(p: Props) {
  const item = p.history[p.activeIdx];
  const [rect, move] = useState(initialRect);
  const [max, maximize] = useState(false),
    [mini, minimize] = useState(false);
  const [tab, setTab] = useState('图件'),
    [index, show] = useState(0),
    [field, pick] = useState(0);
  const [format, choose] = useState('svg'),
    [dpi, resolution] = useState(300);
  const [status, tell] = useState(''),
    [busy, wait] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const figures = item?.figures || [],
    fig = figures[index];
  const layer = p.layers.find((l) => l.name === item?.mapLayer && l.layerType === 'vector' && !!l.bounds);
  const fields = (layer ? item.mapFields : undefined) || [],
    spec = fields[field];
  const [mode, setMode] = useState<'2d' | '3d'>('2d');
  useLayoutEffect(() => {
    if (!item || !p.open) return;
    if (!ids.has(item)) ids.set(item, ++lastId);
    minimize(false);
    setTab(item.figures?.length ? '图件' : '指标');
    show(0);
    pick(0);
    tell('');
    setMode('2d');
  }, [item, p.open]);
  useEffect(() => {
    function resize() {
      move((r) => {
        const w = Math.min(innerWidth - 12, r.w),
          h = Math.min(innerHeight - 50, r.h);
        return {
          w,
          h,
          x: Math.max(0, Math.min(innerWidth - w, r.x)),
          y: Math.max(36, Math.min(innerHeight - h, r.y)),
        };
      });
    }
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  if (!p.open) return null;
  function drag(e: React.PointerEvent, corner = false) {
    if ((e.target as Element).closest('button,select,input') || max || mini || e.button !== 0) return;
    const { clientX: x, clientY: y } = e;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (ev) => {
      const dx = ev.clientX - x,
        dy = ev.clientY - y;
      move({
        ...rect,
        ...(corner
          ? {
              w: Math.min(innerWidth - rect.x, Math.max(790, rect.w + dx)),
              h: Math.min(innerHeight - rect.y, Math.max(440, rect.h + dy)),
            }
          : {
              x: Math.max(0, Math.min(innerWidth - rect.w, rect.x + dx)),
              y: Math.max(36, Math.min(innerHeight - rect.h, rect.y + dy)),
            }),
      });
    };
    el.onlostpointercapture = () => {
      el.onpointermove = null;
    };
  }
  function expand() {
    if (mini) minimize(false);
    else maximize(!max);
  }
  function goMap() {
    if (layer && spec) p.onSyncMapField(layer.name, spec, mode);
    p.onMap(layer?.name);
  }
  async function action(task: () => Promise<unknown>, message: string) {
    wait(true);
    tell('');
    try {
      await task();
      tell(message);
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e));
    } finally {
      wait(false);
    }
  }
  async function archive() {
    await saveVaultItemApi({
      title: item.title,
      category: 'ml_shap',
      summary: (item.metrics || []).map((m) => m.label + ' ' + m.value).join(' · '),
      layerName: item.mapLayer || undefined,
      previewDataUrl: fig && editedPlot(fig).dataUrl,
      sourceCode: item.sourceCode,
      language: 'python',
      tags: ['数据分析', item.toolName || 'Analytics'],
    });
    p.onVaultUpdated();
  }
  const style = mini
    ? { left: 14, bottom: 30, width: 340, height: 41 }
    : max
      ? { left: 4, top: 36, width: 'calc(100vw - 8px)', height: 'calc(100vh - 40px)' }
      : { left: rect.x, top: rect.y, width: rect.w, height: rect.h };
  const tabs = ['图件', '指标', '结果表', '源码', '日志'].filter((t) =>
    t === '图件'
      ? figures.length
      : t === '源码'
        ? item?.sourceCode
        : t === '结果表'
          ? item?.table?.columns?.length
          : t === '日志'
            ? item?.log || item?.warnings?.length
            : true,
  );
  return (
    <div
      ref={ref}
      className="gis-float-win anwin-hub ar-window"
      style={{ ...style, zIndex: p.zIndex }}
      onPointerDown={p.onFocus}
    >
      <div
        className="gis-float-win-header accent-violet"
        onPointerDown={(e) => drag(e)}
        onDoubleClick={(e) => {
          if (!(e.target as Element).closest('button,select')) expand();
        }}
      >
        <ChartNoAxesCombined size={16} color="#a29ae5" />
        <strong>分析结果</strong>
        {item && !mini && (
          <select
            value={p.activeIdx}
            aria-label="运行历史"
            onChange={(e) => p.onSelectIdx(Number(e.target.value))}
          >
            {p.history.map((result, i) => (
              <option key={i} value={i}>
                {result.title}　{result.createdAt}
              </option>
            ))}
          </select>
        )}
        <i />
        {!mini && (
          <button title="最小化" onClick={() => minimize(true)}>
            <Minus size={15} />
          </button>
        )}
        <button title={mini || max ? '还原' : '最大化'} onClick={expand}>
          {max && !mini ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
        <button title="关闭结果" onClick={p.onClose}>
          <X size={16} />
        </button>
      </div>
      {!mini &&
        (!item ? (
          <div className="ar-empty">
            <ChartNoAxesCombined size={36} />
            <strong>还没有分析结果</strong>
            <p>在「分析工具 → 数据分析」中选择模型，配置变量并运行。结果和源码会显示在这里。</p>
          </div>
        ) : (
          <>
            <div className="ar-tools">
              {tabs.map((t) => (
                <button
                  key={t}
                  aria-pressed={t === tab}
                  onClick={() => {
                    setTab(t);
                    tell('');
                  }}
                >
                  {t}
                  {t === '图件' ? ' ' + figures.length : ''}
                </button>
              ))}
              <i />
              <button
                onClick={goMap}
                title={layer ? '按所选字段显示结果' : '返回地图视图，当前结果没有空间图层'}
              >
                <Map size={14} />
                地图视图
              </button>
              <button onClick={() => p.onLayout(fig ? editedPlot(fig) : undefined)}>
                <PanelsTopLeft size={14} />
                分析图排版
              </button>
              <button
                title="归档至结果仓库"
                disabled={busy}
                onClick={() => action(archive, '已归档至结果仓库')}
              >
                <Archive size={14} />
                归档
              </button>
            </div>
            <div className="ar-content">
              {tab === '图件' && fig && (
                <>
                  <div className="ar-charts">
                    <aside className="ar-nav">
                      <strong>图件目录</strong>
                      {figures.map((f, i) => (
                        <button
                          aria-pressed={index === i}
                          key={i}
                          onClick={() => {
                            show(i);
                            tell('');
                          }}
                        >
                          <span>{String(i + 1).padStart(2, '0')}</span>
                          {f.title}
                        </button>
                      ))}
                      {(item.warnings || []).map((note, i) => (
                        <p key={i}>{note}</p>
                      ))}
                    </aside>
                    <PlotEditor key={String(ids.get(item)) + '-' + index} figure={fig} />
                  </div>
                </>
              )}
              {tab === '指标' && (
                <div className="ar-report">
                  <h3>{item.title}</h3>
                  <p>{item.subtitle}</p>
                  <div className="ar-metrics">
                    {(item.metrics || []).map((m, i) => (
                      <div key={i}>
                        <small>{m.label}</small>
                        <strong>{m.value}</strong>
                      </div>
                    ))}
                  </div>
                  {(item.warnings || []).map((w, i) => (
                    <p key={i}>{w}</p>
                  ))}
                </div>
              )}
              {tab === '结果表' && item.table && <ReportTable table={item.table} />}
              {tab === '源码' && item.sourceCode && (
                <>
                  <div className="ar-tools">
                    <button
                      onClick={() =>
                        action(() => navigator.clipboard.writeText(item.sourceCode!), '已复制源码')
                      }
                    >
                      <Copy size={14} />
                      复制源码
                    </button>
                    <button
                      onClick={() =>
                        p.onOpenCodeInEditor((item.toolId || 'analysis') + '.py', item.sourceCode!)
                      }
                    >
                      <SquareArrowOutUpRight size={14} />
                      在编辑器打开
                    </button>
                    <button
                      onClick={() =>
                        download(new Blob([item.sourceCode!]), (item.toolId || 'analysis') + '.py')
                      }
                    >
                      保存 .py
                    </button>
                  </div>
                  <pre>{item.sourceCode}</pre>
                </>
              )}
              {tab === '日志' && <pre>{[...(item.warnings || []), item.log].join('\n')}</pre>}
            </div>
            <div className="ar-tools ar-bottom">
              {layer && spec && (
                <>
                  <select value={field} aria-label="地图字段" onChange={(e) => pick(+e.target.value)}>
                    {fields.map((f, i) => (
                      <option value={i} key={i}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={mode}
                    aria-label="地图模式"
                    onChange={(e) => setMode(e.target.value as '2d' | '3d')}
                  >
                    <option value="2d">2D</option>
                    <option value="3d">3D</option>
                  </select>
                  <button onClick={() => p.onMapLayout(layer.name, spec.field)}>分布图排版</button>
                </>
              )}
              <i />
              {tab === '图件' && fig && (
                <>
                  <label title="DPI 用于 PNG 和 TIF。矢量图保留独立的文字和线条。">
                    DPI{' '}
                    <input
                      type="number"
                      min="72"
                      max="1200"
                      step="1"
                      value={dpi || ''}
                      onChange={(e) => resolution(+e.target.value)}
                    />
                  </label>
                  <select
                    aria-label="导出格式"
                    value={format}
                    onChange={(e) => {
                      choose(e.target.value);
                      tell('');
                    }}
                  >
                    {['svg', 'png', 'pdf', 'eps', 'ai', 'tif'].map((f) => (
                      <option key={f} value={f}>
                        {f.toUpperCase()}
                      </option>
                    ))}
                  </select>
                  <button
                    className="ar-export"
                    disabled={busy}
                    title={format === 'ai' ? '调用本机 Adobe Illustrator 保存原生 AI 文件' : '导出当前图件'}
                    onClick={() =>
                      action(() => exportPlot(fig, format, dpi), '已生成 ' + format.toUpperCase())
                    }
                  >
                    <Download size={15} />
                    {busy ? '处理中…' : '导出图件'}
                  </button>
                </>
              )}
            </div>
            {status && (
              <div className="ar-status" role="status" onClick={() => tell('')}>
                {status}　×
              </div>
            )}
          </>
        ))}
      {!mini && !max && (
        <span className="ar-resize" title="拖动调整大小" onPointerDown={(e) => drag(e, true)} />
      )}
    </div>
  );
}
