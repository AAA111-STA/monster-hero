import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BarChart3, Download, Maximize2, Minimize2 } from 'lucide-react';
import type { I18nStrings } from '../i18n';
import type { GeoLayer } from '../types';
import { histogram, linear, numeric, series } from './chartStatistics';
import './chartsPanel.css';

type Kind = 'hist' | 'bar' | 'scatter' | 'corr';
const W = 760,
  H = 436,
  L = 92,
  R = 678,
  T = 72,
  B = 366;
const pw = R - L,
  ph = B - T;
const blue = '#2865ad',
  orange = '#c65015',
  ink = '#111827';
const fmt = (v: number) => (Number.isFinite(v) ? String(Number(v.toPrecision(5))) : '—');
const short = (s: string, n = 18) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
function domain(xs: number[]) {
  const [a, b] = xs.reduce(([a, b], x) => [Math.min(a, x), Math.max(b, x)], [Infinity, -Infinity]);
  const margin = a === b ? Math.max(1, Math.abs(a) * 0.1) : (b - a) * 0.06;
  return [a - margin, b + margin];
}
function ticks(a: number, b: number, n: number) {
  return Array.from({ length: n + 1 }, (_, k) => a + ((b - a) * k) / n);
}
function save(blob: Blob, file: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
}

interface ChartDraft {kind:Kind;x:string;y:string;bins:number;cdf:boolean;label:string;offset:number}
export function ChartsPanel({ t, layer, draft, onDraft }: { t: I18nStrings; layer: GeoLayer | null;draft?:unknown;onDraft?:(key:string,v:unknown)=>void }) {
  const saved=draft as ChartDraft|undefined;
  const cn = t.chartTypeHist.includes('直方');
  const txt = (zh: string, en: string) => (cn ? zh : en);
  const [kind, setKind] = useState<Kind>(saved?.kind??'hist');
  const [x, setX] = useState(saved?.x??''),
    [y, setY] = useState(saved?.y??''),
    [bins, setBins] = useState(saved?.bins??0),
    [wide, setWide] = useState(false);
  const [cdf, setCdf] = useState(saved?.cdf??true),
    [err, setErr] = useState('');
  const [label, setLabel] = useState(saved?.label??''),
    [offset, setOffset] = useState(saved?.offset??0);
  const svg = useRef<SVGSVGElement>(null);
  const cols = layer?.numericColumns || [],
    rows = layer?.rows || [];
  const preferred = useMemo(
    () =>
      cols.filter(
        (c) =>
          !/^(_?fid|id|objectid|oid|index)$/i.test(c) &&
          new Set(
            rows
              .slice(0, 200)
              .map((r) => numeric(r[c]))
              .filter(Number.isFinite),
          ).size > 1,
      ),
    [cols, rows],
  );
  const fallback = preferred[0] || cols[0];
  const X = cols.includes(x) ? x : fallback,
    Y = cols.includes(y) && y !== X ? y : preferred.find((c) => c !== X) || cols.find((c) => c !== X) || '';
  const data = useMemo(() => series(rows, X), [rows, X]);
  const fit = useMemo(() => (kind === 'scatter' ? linear(rows, X, Y) : undefined), [kind, rows, X, Y]);
  const n = data.length,
    min = data[0],
    max = data[n - 1],
    distinct = min !== max;
  const total = layer?.featureCount || rows.length;
  const visibleCount = fit ? fit.points.length : n;
  const previewOnly = total > rows.length;
  const median = n ? (data[(n - 1) >> 1] + data[n >> 1]) / 2 : NaN;
  const avg = n ? data.reduce((acc, x, i) => acc + (x - acc) / (i + 1), 0) : NaN;
  const autoBins = Math.max(2, Math.min(40, Math.ceil(Math.log2(Math.max(n, 1))) + 1));
  const numBins = bins || autoBins;
  const slice = cols.slice(offset, offset + 7);
  const matrix = useMemo(
    () =>
      kind === 'corr'
        ? slice.map((a) =>
            slice.map((b) => {
              const { points, r } = linear(rows, a, b);
              return { n: points.length, r };
            }),
          )
        : [],
    [kind, rows, offset, cols.join('|')],
  );
  useEffect(() => {
    if(layer)onDraft?.('chart:'+layer.id,{kind,x,y,bins,cdf,label,offset});
  },[layer?.id,kind,x,y,bins,cdf,label,offset,onDraft]);
  useEffect(() => {
    if (cols.length < 2 && kind === 'scatter') setKind('hist');
    if (offset + 7 > cols.length) setOffset(0);
  }, [cols.length, kind, offset]);
  useEffect(() => {
    if (!wide) return;
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setWide(false);
      }
    }
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [wide]);
  const file = (layer?.name || 'chart') + '-' + kind;
  async function exportImage(png: boolean) {
    if (!svg.current) return;
    setErr('');
    try {
      const clone = svg.current.cloneNode(true) as SVGSVGElement;
      clone.removeAttribute('class');
      clone.setAttribute('width', String(W));
      clone.setAttribute('height', String(H));
      const blob = new Blob([new XMLSerializer().serializeToString(clone)], {
        type: 'image/svg+xml;charset=utf-8',
      });
      if (!png) return save(blob, file + '.svg');
      const image = new Image(),
        url = URL.createObjectURL(blob);
      try {
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = W * 4;
        canvas.height = H * 4;
        canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((out) => (out ? save(out, file + '.png') : setErr('PNG 导出失败')), 'image/png');
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      setErr(String(e));
    }
  }
  if (!layer || !cols.length) return <div className="empty-state">{t.chartEmpty}</div>;
  const span = previewOnly ? 8 : 12;
  const subtitle =
    kind === 'corr'
      ? txt('Pearson 相关系数', 'Pearson correlation')
      : kind === 'scatter'
        ? short(Y, span) + ' × ' + short(X, span)
        : short(X, span * 2);
  const note = previewOnly ? txt('预览行', 'Preview') + ' ' + rows.length + ' / ' + total : '';
  const rankKey = layer.columns.includes(label)
    ? label
    : layer.columns.find((c) => !cols.includes(c)) || '_fid';
  function axis(
    ys: number[],
    sy: (v: number) => number,
    xs: number[],
    sx: (v: number) => number,
    yLabel: string,
  ) {
    return (
      <g fontSize={15}>
        {ys.map((v, i) => (
          <g key={i}>
            <line x1={L} y1={sy(v)} x2={R} y2={sy(v)} stroke="#d9e0e8" strokeDasharray="4 5" />
            <text x={L - 11} y={sy(v) + 5} textAnchor="end">
              {fmt(v)}
            </text>
          </g>
        ))}
        <path d={'M' + L + ' ' + T + ' V' + B + ' H' + R} stroke={ink} strokeWidth={1.5} fill="none" />
        {xs.map((v, i) => (
          <g key={i}>
            <line x1={sx(v)} x2={sx(v)} y1={B} y2={B + 6} stroke={ink} />
            <text x={sx(v)} y={B + 24} textAnchor="middle">
              {fmt(v)}
            </text>
          </g>
        ))}
        <text transform="translate(20 219) rotate(-90)" textAnchor="middle" fontSize={17}>
          {short(yLabel, 24)}
        </text>
        <text x={(L + R) / 2} y={421} textAnchor="middle" fontSize={17}>
          {short(X, 45)}
        </text>
      </g>
    );
  }
  function render() {
    if (kind !== 'corr' && !visibleCount)
      return (
        <text x={380} y={215} fontSize={20} textAnchor="middle">
          {txt('当前字段没有有效数值', 'No valid observations')}
        </text>
      );
    if (kind === 'hist') {
      if (!distinct) {
        const label =
          n === 1 ? txt('单条观测', 'Single observation') : txt('所有记录数值相同', 'Constant values');
        return (
          <g textAnchor="middle">
            <text x={380} y={138} fontSize={21}>
              {label}
            </text>
            <text x={380} y={235} fontSize={64} fill={blue} fontWeight={600}>
              {fmt(min)}
            </text>
            <text x={380} y={280} fontSize={19}>
              {short(X, 35)} · n = {n}
            </text>
            <text x={380} y={360} fontSize={17}>
              {txt(
                '至少需要两个不同的有效数值才能绘制分布图',
                'Two distinct values are needed to display a distribution.',
              )}
            </text>
          </g>
        );
      }
      const bars = histogram(data, numBins);
      const peak = Math.max(...bars.map((b) => b.count));
      const step = Math.max(1, Math.ceil(peak / 5)),
        cap = step * Math.ceil(peak / step);
      const sy = (v: number) => B - (v / cap) * ph,
        sx = (v: number) => L + ((v - min) / (max - min)) * pw;
      return (
        <>
          {axis(ticks(0, cap, cap / step), sy, ticks(min, max, 4), sx, txt('频数', 'Count'))}
          {bars.map((b, i) => (
            <rect
              key={i}
              x={L + (i * pw) / numBins + 1}
              y={sy(b.count)}
              width={pw / numBins - 2}
              height={B - sy(b.count)}
              fill={blue}
              fillOpacity=".87"
            >
              <title>
                {'[' +
                  fmt(b.start) +
                  ', ' +
                  fmt(b.end) +
                  (i === numBins - 1 ? ']' : ')') +
                  '   n = ' +
                  b.count +
                  '   ' +
                  (100 * b.p).toFixed(1) +
                  '%'}
              </title>
            </rect>
          ))}
          {cdf && (
            <g fill={orange}>
              <path
                stroke={orange}
                strokeWidth="2.7"
                fill="none"
                d={
                  'M' +
                  L +
                  ' ' +
                  B +
                  bars.map((b, i) => ' H' + (L + ((i + 1) * pw) / numBins) + ' V' + (B - b.p * ph)).join('')
                }
              />
              {bars.map((b, i) => (
                <circle key={i} r={3} cx={L + ((i + 1) * pw) / numBins} cy={B - b.p * ph} />
              ))}
              {[0, 25, 50, 75, 100].map((p) => (
                <text key={p} x={R + 9} y={B - (ph * p) / 100 + 5}>
                  {p}%
                </text>
              ))}
              <text transform="translate(748 219) rotate(-90)" textAnchor="middle" fontSize={16}>
                {txt('累计频率', 'Cumulative frequency')}
              </text>
            </g>
          )}
        </>
      );
    }
    if (kind === 'bar') {
      const top = rows
        .map((r, i) => ({ v: numeric(r[X]), name: String(r[rankKey] ?? r._fid ?? i + 1) }))
        .filter((r) => Number.isFinite(r.v))
        .sort((a, b) => b.v - a.v)
        .slice(0, 12);
      const low = Math.min(0, top[top.length - 1].v),
        high = Math.max(0, top[0].v);
      const sx = (x: number) => 155 + ((x - low) / (high - low || 1)) * 505;
      const h = 315 / top.length;
      return (
        <g>
          <line x1={sx(0)} x2={sx(0)} y1={T} y2={T + 315} stroke={ink} />
          {top.map((row, i) => {
            const y = T + h * (i + 0.5),
              x = sx(row.v);
            const negative = row.v < 0,
              inner = negative && sx(0) - x > fmt(row.v).length * 9 + 14;
            return (
              <g key={i}>
                <title>{row.name + ' · ' + row.v}</title>
                <text x={137} y={y + 5} textAnchor="end">
                  {short(row.name, 10)}
                </text>
                <rect
                  x={Math.min(sx(0), x)}
                  y={y - Math.min(h * 0.33, 19)}
                  width={Math.abs(x - sx(0))}
                  height={Math.min(h * 0.66, 38)}
                  fill={row.v >= 0 ? blue : orange}
                />
                <text x={negative && !inner ? sx(0) + 7 : x + 7} y={y + 5} fill={inner ? 'white' : ink}>
                  {fmt(row.v)}
                </text>
              </g>
            );
          })}
          <text x={395} y={418} fontSize={16} textAnchor="middle">
            {short(X)} · Top {top.length}
          </text>
        </g>
      );
    }
    if (kind === 'scatter' && fit) {
      const { points, r, slope, mx, my } = fit;
      const [a, b] = domain(points.map((p) => p.x)),
        [c, d] = domain(points.map((p) => p.y));
      const sx = (v: number) => L + ((v - a) / (b - a)) * pw,
        sy = (v: number) => B - ((v - c) / (d - c)) * ph;
      return (
        <>
          {axis(ticks(c, d, 4), sy, ticks(a, b, 4), sx, Y)}
          <svg x={L} y={T} width={pw} height={ph} overflow="hidden">
            {points.map((p, i) => (
              <circle
                key={i}
                cx={sx(p.x) - L}
                cy={sy(p.y) - T}
                fill={blue}
                opacity={points.length > 500 ? 0.42 : 0.73}
                r={points.length > 500 ? 2.6 : 4.8}
              >
                <title>{X + ' = ' + p.x + ' · ' + Y + ' = ' + p.y}</title>
              </circle>
            ))}
            {slope !== null && (
              <line
                x1={0}
                x2={pw}
                y1={sy(my + slope * (a - mx)) - T}
                y2={sy(my + slope * (b - mx)) - T}
                stroke={orange}
                strokeWidth={2.5}
              />
            )}
          </svg>
          <text x={R} y={57} textAnchor="end" fill={orange} fontSize={16}>
            {r === null ? txt('R² 无法估计', 'R² undefined') : 'OLS   R² = ' + (r * r).toFixed(3)}
          </text>
        </>
      );
    }
    const m = slice.length,
      cell = 288 / Math.max(1, m);
    return (
      <g>
        {slice.map((c, i) => (
          <g key={c}>
            <text x={234} y={81 + (i + 0.5) * cell + 5} textAnchor="end">
              {short(c, 15)}
            </text>
            <text x={248 + (i + 0.5) * cell} y={388} textAnchor="middle">
              {i + 1}
            </text>
            {matrix[i]?.map(({ r, n }, j) => {
              const f = r === null ? 0 : Math.abs(r);
              return (
                <g key={j}>
                  <title>{c + ' × ' + slice[j] + ' · n = ' + n + ' · r = ' + (r ?? '—')}</title>
                  <rect
                    x={248 + j * cell}
                    y={81 + i * cell}
                    width={cell - 1}
                    height={cell - 1}
                    fill={r === null ? '#f0f2f4' : r < 0 ? orange : blue}
                    fillOpacity={r === null ? 1 : 0.05 + 0.95 * f}
                  />
                  <text
                    x={248 + (j + 0.5) * cell}
                    y={81 + (i + 0.5) * cell + 5}
                    textAnchor="middle"
                    fontSize={m > 5 ? 12 : 16}
                    fill={f > 0.61 ? 'white' : ink}
                  >
                    {r === null ? '—' : r.toFixed(2)}
                  </text>
                </g>
              );
            })}
            <text x={554} y={94 + i * 27}>
              {i + 1 + '  ' + short(c, 14)}
            </text>
          </g>
        ))}
        <text x={248} y={420}>
          {txt(
            '蓝色为正，橙色为负。— 表示样本不足或零方差。',
            'Blue positive · orange negative · dash undefined',
          )}
        </text>
      </g>
    );
  }
  const panel = (
    <div className={'research-charts' + (wide ? ' enlarged' : '')}>
      <div className="rc-toolbar">
        <BarChart3 size={15} />
        <select aria-label="图表类型" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          <option value="hist">{t.chartTypeHist}</option>
          <option value="bar">{t.chartTypeBar}</option>
          <option value="scatter" disabled={cols.length < 2}>
            {t.chartTypeScatter}
          </option>
          <option value="corr">{t.chartTypeCorr}</option>
        </select>
        {kind !== 'corr' && (
          <select aria-label={t.chartFieldX} value={X} onChange={(e) => setX(e.target.value)}>
            {cols.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
        {kind === 'scatter' && (
          <select aria-label={t.chartFieldY} value={Y} onChange={(e) => setY(e.target.value)}>
            {cols
              .filter((c) => c !== X)
              .map((c) => (
                <option key={c}>{c}</option>
              ))}
          </select>
        )}
        {kind === 'bar' && (
          <select aria-label="类别标签" value={rankKey} onChange={(e) => setLabel(e.target.value)}>
            {[...new Set([rankKey, ...layer.columns])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
        {kind === 'hist' && distinct && (
          <>
            <select aria-label="分箱" value={bins} onChange={(e) => setBins(Number(e.target.value))}>
              <option value={0}>
                {txt('自动分箱', 'Auto bins')} ({autoBins})
              </option>
              {[5, 10, 15, 20, 30, 40].map((i) => (
                <option key={i} value={i}>
                  {i}
                  {txt(' 组', ' bins')}
                </option>
              ))}
            </select>
            <label>
              <input type="checkbox" checked={cdf} onChange={(e) => setCdf(e.target.checked)} />
              {txt('累计频率', 'Cumulative')}
            </label>
          </>
        )}
        {kind === 'corr' && cols.length > 7 && (
          <select aria-label="字段范围" value={offset} onChange={(e) => setOffset(Number(e.target.value))}>
            {Array.from({ length: cols.length - 6 }, (_, i) => (
              <option key={i} value={i}>
                {i + 1} – {i + 7}
              </option>
            ))}
          </select>
        )}
        <span style={{ flex: 1 }} />
        <button onClick={() => exportImage(false)}>
          <Download size={12} />
          {t.chartExportSvg}
        </button>
        <button onClick={() => exportImage(true)}>
          <Download size={12} />
          {t.chartExportPng}
        </button>
        <button onClick={() => setWide(!wide)}>
          {wide ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          {wide ? txt('还原', 'Restore') : txt('放大查看', 'Expand')}
        </button>
      </div>
      {err && <div role="alert">{err}</div>}
      <div className="rc-body">
        <div className="rc-sheet">
          <svg
            ref={svg}
            className="rc-chart"
            width={W}
            height={H}
            viewBox={'0 0 ' + W + ' ' + H}
            fontFamily="Arial, Microsoft YaHei, sans-serif"
            fontSize={15}
            fill={ink}
            role="img"
            aria-label={subtitle}
          >
            <rect width={W} height={H} fill="white" />
            <text x={36} y={36} fontSize={21} fontWeight={600}>
              {subtitle}
            </text>
            <text x={W - 32} y={34} textAnchor="end">
              {note +
                '   ' +
                (kind === 'corr' ? txt('按成对有效值计算', 'Pairwise complete') : 'n = ' + visibleCount)}
            </text>
            {render()}
          </svg>
        </div>
        <aside>
          <strong title={layer.name}>{layer.name}</strong>
          {kind === 'corr' ? (
            <p>
              {txt('悬停单元格可查看两字段、有效样本数和相关系数。', 'Hover a cell for pairwise statistics.')}
            </p>
          ) : (
            <dl>
              {[
                [txt('有效记录', 'Valid'), visibleCount],
                [txt('缺失或无效', 'Excluded'), rows.length - visibleCount],
                ...(kind === 'scatter'
                  ? [
                      [txt('相关系数', 'Pearson r'), fit?.r?.toFixed(4) ?? '—'],
                      [txt('斜率', 'Slope'), fit?.slope == null ? '—' : fmt(fit.slope)],
                    ]
                  : [
                      [txt('均值', 'Mean'), fmt(avg)],
                      [txt('中位数', 'Median'), fmt(median)],
                      [txt('最小值', 'Min'), fmt(min)],
                      [txt('最大值', 'Max'), fmt(max)],
                    ]),
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {note && (
            <p>
              {txt('统计范围仅含预览记录', 'Preview rows only')} · {note}
            </p>
          )}
          {kind === 'hist' && !distinct && n > 0 && (
            <p>
              {txt('可切换数值字段，或选择包含多条记录的图层。', 'Choose another numeric field or layer.')}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
  return wide ? createPortal(panel, document.body) : panel;
}
