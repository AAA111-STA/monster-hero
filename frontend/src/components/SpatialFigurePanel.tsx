import React, { useMemo, useState } from 'react';
import { Map as MapIcon, Plus, RefreshCw } from 'lucide-react';
import type { AnalyticsResultPayload, GeoLayer } from '../types';
import type { Piece } from './figureDocument';
import {
  type MapSpec,
  type MapCondition,
  comparisons,
  type Method,
  type SpatialRequest,
  fieldLabel,
  palettes,
  spatialSVG,
  values,
} from './spatialFigure';

export type SpatialProps = {
  layers: GeoLayer[];
  results: AnalyticsResultPayload[];
  activeLayerId: string | null;
  request: SpatialRequest | null;
  onImport: () => void;
};
type Props = SpatialProps & {
  editing: Piece | null;
  busy: boolean;
  insert: (maps: MapSpec[], replace?: string) => void;
};
const labelPalette = {
  auto: '自动配色',
  diverging: '蓝 · 白 · 红',
  teal: '浅绿 · 深青',
  purple: '浅黄 · 深红',
  viridis: '紫 · 绿 · 黄',
  classes: '分类色板',
};
export function SpatialFigurePanel({
  editing,
  layers,
  results,
  activeLayerId,
  request,
  onImport,
  busy,
  insert,
}: Props) {
  const existing = editing?.spatial;
  const eligible = useMemo(
    () =>
      layers.filter(
        (l) =>
          (l.layerType === 'vector' && l.geojson?.features.length) ||
          (l.layerType === 'raster' && l.raster?.imageUrl),
      ),
    [layers],
  );
  const initial = existing
    ? eligible.find((l) => l.id === existing.layerId) || eligible.find((l) => l.name === existing.layer)
    : request
      ? eligible.find((l) => l.name === request.layer)
      : eligible.find((l) => l.id === activeLayerId) ||
        eligible.find((l) => l.layerType === 'vector') ||
        eligible[0];
  const [id, setId] = useState(initial?.id || '');
  const layer = eligible.find((l) => l.id === id) || (!id && !existing && !request ? eligible[0] : undefined);
  const raster = layer?.layerType === 'raster';
  const suggestions = useMemo(
    () => results.filter((r) => r.mapLayer === layer?.name).flatMap((r) => r.mapFields || []),
    [layer, results],
  );
  const fields = [
    ...new Set([
      ...suggestions.map((t) => t.field),
      ...(layer?.numericColumns || []),
      ...(layer?.columns || []),
    ]),
  ].filter((f) => !raster && layer?.columns.includes(f) && f !== '_fid');
  const label = (field: string) => suggestions.find((s) => s.field === field)?.label || fieldLabel(field);
  const [picked, setPicked] = useState<string[] | null>(
    existing ? [existing.field] : request?.field ? [request.field] : null,
  );
  const [query, search] = useState('');
  const chosen = raster
    ? ['']
    : (
        picked ?? [
          fields.find((s) => /^beta_/i.test(s)) ||
            (layer?.style.field && fields.includes(layer.style.field) ? layer.style.field : fields[0]),
        ]
      ).filter((f): f is string => !!f && fields.includes(f));
  const [method, mode] = useState<Method>(existing?.method || 'auto');
  const [palette, paint] = useState<MapSpec['palette']>(existing?.palette || 'auto');
  const [levels, level] = useState(existing?.levels || 5);
  const [shared, link] = useState(!!existing?.sharedFields.length);
  const [extras, changeExtras] = useState<
    Pick<MapSpec, 'northStyle' | 'scaleUnit' | 'scaleStyle' | 'colorBar'>
  >({
    northStyle: existing?.northStyle,
    scaleUnit: existing?.scaleUnit,
    scaleStyle: existing?.scaleStyle,
    colorBar: existing?.colorBar,
  });
  const [legend, showLegend] = useState(existing?.legend ?? true);
  const [north, showNorth] = useState(existing?.north ?? true);
  const [scale, showScale] = useState(existing?.scale ?? true);
  const [cuts, setCuts] = useState(existing?.cuts || '');
  const [title, setTitle] = useState(existing?.title || '');
  const [symbol, setSymbol] = useState(existing?.symbol || 2.5);
  const [reverse, invert] = useState(!!existing?.reverse);
  const [rule, setRule] = useState<MapCondition | undefined>(existing?.condition);
  const same = existing?.layerId === layer?.id && chosen[0] === existing?.field;
  const configs: MapSpec[] = layer
    ? chosen.map((field) => ({
        layer: layer.name,
        layerId: layer.id,
        field,
        title: chosen.length === 1 && title ? title : raster ? layer.name : label(field),
        method,
        palette,
        levels,
        cuts,
        sharedFields: shared ? (chosen.length > 1 ? chosen : same ? existing?.sharedFields || [] : []) : [],
        legend,
        north,
        scale,
        symbol,
        ...extras,
        reverse,
        condition: raster ? undefined : rule,
      }))
    : [];
  const signature = JSON.stringify(configs[0]);
  const preview = useMemo(() => {
    if (!layer || !signature) return null;
    const cfg: MapSpec = JSON.parse(signature);
    try {
      return { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(spatialSVG(layer, cfg)) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [layer, signature]);
  const stats = useMemo(() => {
    if (!layer || raster || !chosen.length) return '';
    const all = values(layer, chosen[0]);
    const n = all.filter((v) => v != null && String(v).trim() !== '').length;
    return '有效 ' + n.toLocaleString() + ' / ' + all.length.toLocaleString() + ' 个要素';
  }, [layer, chosen[0], raster]);
  function reset(next: string) {
    setId(next);
    setPicked(null);
    search('');
    setTitle('');
    link(false);
    setRule(undefined);
    invert(false);
    mode('auto');
    paint('auto');
  }
  const importing = React.useRef<Set<string> | null>(null);
  React.useEffect(() => {
    if (!importing.current) return;
    const incoming = eligible.find((l) => !importing.current!.has(l.id));
    if (incoming) {
      importing.current = null;
      reset(incoming.id);
    }
  }, [eligible]);
  const filtered = fields.filter((f) => (f + label(f)).toLowerCase().includes(query.toLowerCase()));
  return (
    <>
      <section>
        <b>
          <MapIcon size={14} />
          空间分布图{' '}
          <button
            onClick={() => {
              importing.current = new Set(eligible.map((l) => l.id));
              onImport();
            }}
            style={{ marginLeft: 'auto' }}
          >
            <Plus size={12} />
            导入
          </button>
        </b>
        {!eligible.length ? (
          <small>导入带几何的空间分析结果，或先在工具箱运行模型。可使用点、线、面和已渲染栅格。</small>
        ) : (
          <select aria-label="空间结果图层" value={layer?.id || ''} onChange={(e) => reset(e.target.value)}>
            {!layer && <option value="">请选择可用图层</option>}
            {eligible.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}
        {!!layer && !raster && (
          <>
            <b>
              结果字段 <small>已选 {chosen.length} 项</small>
            </b>
            <input
              aria-label="搜索空间字段"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="搜索变量、系数、预测值…"
            />
            <div className="fig-fields">
              {filtered.map((f) => (
                <label key={f} className="fig-check" title={f}>
                  <input
                    type="checkbox"
                    aria-label={'字段 ' + f}
                    checked={chosen.includes(f)}
                    onChange={(e) => {
                      setPicked(e.target.checked ? [...chosen, f] : chosen.filter((x) => x !== f));
                      setTitle('');
                    }}
                  />
                  {label(f)}
                </label>
              ))}
              {!filtered.length && <small>未找到字段</small>}
            </div>
            <div className="fig-selectors">
              <button
                onClick={() => {
                  setPicked(filtered);
                  setTitle('');
                }}
              >
                选中筛选项
              </button>
              <button
                onClick={() => {
                  setPicked([]);
                  setTitle('');
                }}
              >
                清空
              </button>
            </div>
          </>
        )}
        {layer && chosen.length === 1 && (
          <label>
            图题
            <input
              aria-label="空间图题"
              value={title}
              placeholder={configs[0].title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        )}
        {raster && (
          <small>置入当前栅格渲染图。保留原像素比例和已有色表。可以在画板里按已知地面距离手动标定。</small>
        )}
      </section>
      {layer && (
        <>
          <section>
            {!raster && (
              <>
                <div className="fig-duo">
                  <select
                    aria-label="空间分级"
                    value={method}
                    onChange={(e) => mode(e.target.value as Method)}
                  >
                    <option value="auto">自动分级</option>
                    <option value="signed">零值对称</option>
                    <option value="equal">等间隔</option>
                    <option value="quantile">分位数</option>
                    <option value="category">唯一值</option>
                    <option value="manual">手动分级</option>
                  </select>
                  <select
                    aria-label="空间色带"
                    value={palette}
                    onChange={(e) => paint(e.target.value as MapSpec['palette'])}
                  >
                    {Object.entries(labelPalette).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
                {method === 'manual' ? (
                  <input
                    aria-label="手动分界值"
                    placeholder="分界值，如 -1, 0, 1"
                    value={cuts}
                    onChange={(e) => setCuts(e.target.value)}
                  />
                ) : (
                  method !== 'category' && (
                    <label>
                      级数
                      <select aria-label="空间级数" value={levels} onChange={(e) => level(+e.target.value)}>
                        {[3, 5, 7, 9].map((n) => (
                          <option key={n}>{n}</option>
                        ))}
                      </select>
                      {layer.geomType === 'point' ? '半径' : '线宽'}
                      <input
                        aria-label="地图符号尺寸"
                        type="range"
                        min=".6"
                        max="7"
                        step=".1"
                        value={symbol}
                        onChange={(e) => setSymbol(+e.target.value)}
                      />
                    </label>
                  )
                )}
                <label className="fig-check">
                  <input type="checkbox" checked={reverse} onChange={(e) => invert(e.target.checked)} />
                  反转色带
                </label>
                {(chosen.length > 1 || !!existing?.sharedFields.length) && (
                  <>
                    <label className="fig-check">
                      <input type="checkbox" checked={shared} onChange={(e) => link(e.target.checked)} />
                      共用分级与色阶
                    </label>
                    {shared && <small>仅比较同一量纲、可比口径的字段。按全部所选字段合并计算分界。</small>}
                  </>
                )}
              </>
            )}
            {!raster && (
              <details className="fig-details" open={!!rule || undefined}>
                <summary>字段筛选与显著性标记</summary>
                <div>
                  <select
                    aria-label="筛选字段"
                    value={rule?.field || ''}
                    onChange={(e) =>
                      setRule(
                        e.target.value
                          ? {
                              field: e.target.value,
                              op: layer.numericColumns?.includes(e.target.value) ? 'lt' : 'eq',
                              value: '',
                              mode: 'outline',
                            }
                          : undefined,
                      )
                    }
                  >
                    <option value="">不筛选</option>
                    {fields.map((f) => (
                      <option value={f} key={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                  {rule && (
                    <>
                      <div className="fig-duo">
                        <select
                          aria-label="比较方式"
                          value={rule.op}
                          onChange={(e) => setRule({ ...rule, op: e.target.value as MapCondition['op'] })}
                        >
                          {Object.entries(comparisons).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                        <input
                          aria-label="筛选值"
                          value={rule.value}
                          placeholder="阈值或类别"
                          maxLength={40}
                          onChange={(e) => setRule({ ...rule, value: e.target.value })}
                        />
                      </div>
                      <select
                        aria-label="筛选显示"
                        value={rule.mode}
                        onChange={(e) => setRule({ ...rule, mode: e.target.value as MapCondition['mode'] })}
                      >
                        <option value="outline">加粗符合条件的要素</option>
                        <option value="fade">淡化其他要素</option>
                        <option value="filter">仅显示符合条件的要素</option>
                      </select>
                      <small>
                        使用全图范围和分级，空值不匹配。显著性标记请选模型实际输出的检验字段，自行指定适用阈值。
                      </small>
                    </>
                  )}
                </div>
              </details>
            )}
            {!raster && (
              <details className="fig-details">
                <summary>颜色条、比例尺与指北针</summary>
                <div>
                  <label className="fig-check">
                    <input
                      type="checkbox"
                      checked={!!extras.colorBar}
                      onChange={(e) => {
                        changeExtras({ ...extras, colorBar: e.target.checked });
                        showLegend(true);
                      }}
                    />
                    使用分级颜色条
                  </label>
                  <select
                    aria-label="指北针样式"
                    value={extras.northStyle || 'split'}
                    onChange={(e) => {
                      changeExtras({ ...extras, northStyle: e.target.value as MapSpec['northStyle'] });
                      showNorth(true);
                    }}
                  >
                    <option value="split">指北针 · 黑白</option>
                    <option value="solid">指北针 · 实心</option>
                    <option value="ring">指北针 · 圆环</option>
                  </select>
                  <div className="fig-duo">
                    <select
                      aria-label="比例尺样式"
                      value={extras.scaleStyle || 'line'}
                      onChange={(e) => {
                        changeExtras({ ...extras, scaleStyle: e.target.value as MapSpec['scaleStyle'] });
                        showScale(true);
                      }}
                    >
                      <option value="line">线段式</option>
                      <option value="blocks">黑白相间</option>
                    </select>
                    <select
                      aria-label="比例尺单位"
                      value={extras.scaleUnit || 'auto'}
                      onChange={(e) =>
                        changeExtras({ ...extras, scaleUnit: e.target.value as MapSpec['scaleUnit'] })
                      }
                    >
                      <option value="auto">自动单位</option>
                      <option value="m">米</option>
                      <option value="km">千米</option>
                      <option value="mi">英里</option>
                    </select>
                  </div>
                </div>
              </details>
            )}
            <div className="fig-options">
              {(!raster || layer.raster?.stats.renderMode !== 'rgb') && (
                <label className="fig-check">
                  <input type="checkbox" checked={legend} onChange={(e) => showLegend(e.target.checked)} />
                  图例
                </label>
              )}
              {!raster && (
                <>
                  <label className="fig-check">
                    <input type="checkbox" checked={north} onChange={(e) => showNorth(e.target.checked)} />
                    北箭头
                  </label>
                  <label className="fig-check">
                    <input type="checkbox" checked={scale} onChange={(e) => showScale(e.target.checked)} />
                    比例尺
                  </label>
                </>
              )}
            </div>
          </section>
          <section>
            {preview?.src && <img alt="空间分布预览" className="fig-map-preview" src={preview.src} />}
            {preview?.error && <small role="alert">{preview.error}</small>}
            {stats && <small>{stats} · 首个字段预览</small>}
            {!raster && (
              <small>按原始要素位置绘制，保留缺失值。点数据不自动插值，局部统计量不自动作显著性判断。</small>
            )}
          </section>
          <section className="fig-place-map">
            {existing && configs.length === 1 && (
              <button
                className="primary"
                disabled={!preview?.src || busy}
                onClick={() => insert(configs, editing?.id)}
              >
                <RefreshCw size={13} />
                更新所选地图
              </button>
            )}
            <button className="fig-action" disabled={!preview?.src || busy} onClick={() => insert(configs)}>
              <Plus size={14} />
              置入 {configs.length} 幅空间图
            </button>
          </section>
        </>
      )}
    </>
  );
}
