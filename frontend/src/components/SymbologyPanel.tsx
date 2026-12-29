import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Search, Trash2, Upload, RotateCcw, Check } from 'lucide-react';
import type { I18nStrings } from '../i18n';
import {
  addCustomRamp,
  computeGraduatedBreaks,
  computeUniqueBreaks,
  getRampDefs,
  getRampColors,
  parseColorRampFile,
  rampGradientCss,
  removeCustomRamp,
  sampleRamp,
} from '../symbology';
import type {
  ClassificationMethod,
  GeoLayer,
  LayerStyle,
  VectorLineStyle,
} from '../types';

interface SymbologyPanelProps {
  t: I18nStrings;
  layer: GeoLayer | null;
  onUpdateStyle: (layerId: string, patch: Partial<LayerStyle>) => void;
  onExportLayer: (layerId: string, format: 'geojson' | 'gpkg') => void;
}

const SOLID_SWATCHES = [
  '#3B82F6', '#2563EB', '#06B6D4', '#10B981', '#22C55E', '#84CC16',
  '#F59E0B', '#F97316', '#EF4444', '#EC4899', '#8B5CF6', '#6366F1',
  '#94A3B8', '#475569', '#1F2937', '#111827', '#FFFFFF', '#A16207',
];

const STROKE_SWATCHES = [
  '#14161A', '#475569', '#94A3B8', '#FFFFFF', '#EF4444', '#F59E0B',
  '#10B981', '#3B82F6', '#8B5CF6', '#EC4899', '#000000', '#A16207',
];

const CATEGORY_ORDER = ['全部', '自定义', '遥感常用', '植被/指数', '地形/高程', '热力/红外', '感知均匀', '发散', '顺序', '分类', '灰度'];

const LINE_STYLES: Array<{ id: VectorLineStyle; label: string; dash?: string }> = [
  { id: 'solid', label: '实线' },
  { id: 'dash', label: '虚线', dash: '6 4' },
  { id: 'dot', label: '点线', dash: '2 4' },
  { id: 'dashdot', label: '点划线', dash: '7 4 2 4' },
  { id: 'longdash', label: '长虚线', dash: '12 5' },
];


const STRETCH_OPTIONS: Array<{ id: NonNullable<LayerStyle['rasterStretch']>; label: string }> = [
  { id: 'p2_98', label: '2% – 98% 拉伸' },
  { id: 'p1_99', label: '1% – 99% 拉伸' },
  { id: 'minmax', label: '最小 – 最大' },
  { id: 'std2', label: '2 倍标准差' },
  { id: 'std3', label: '3 倍标准差' },
];

function normalizeHexInput(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!s.startsWith('#')) s = '#' + s;
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return '#' + s.slice(1).split('').map((c) => c + c).join('').toUpperCase();
  }
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
  return null;
}

const ColorRow: React.FC<{
  label: string;
  value: string;
  swatches?: string[];
  onChange: (hex: string) => void;
}> = ({ label, value, swatches, onChange }) => {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = (v: string) => {
    const hex = normalizeHexInput(v);
    if (hex) onChange(hex);
    else setText(value);
  };
  return (
    <div className="sym-color-row">
      <div className="sym-color-row-head">
        <span className="sym-mini-label">{label}</span>
        <span className="sym-color-inputs">
          <input
            type="color"
            className="sym-color-picker"
            value={normalizeHexInput(value) || '#3B82F6'}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
          />
          <input
            type="text"
            className="sym-hex-input"
            value={text}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            onBlur={(e) => commit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
            }}
          />
        </span>
      </div>
      {swatches && swatches.length > 0 && (
        <div className="swatch-grid sym-swatch-grid">
          {swatches.map((hex) => (
            <button
              key={hex}
              type="button"
              className={`swatch-btn ${value.toUpperCase() === hex ? 'active' : ''}`}
              style={{ background: hex, borderColor: hex === '#FFFFFF' ? '#94A3B8' : undefined }}
              onClick={() => onChange(hex)}
              title={hex}
            />
          ))}
        </div>
      )}
    </div>
  );
};

interface RampBrowserProps {
  activeId: string;
  customVersion: number;
  onSelect: (id: string) => void;
  onImportClick: () => void;
  onDeleteCustom: (id: string) => void;
  invert?: boolean;
  onToggleInvert?: () => void;
  showInvert?: boolean;
}

const RampBrowser: React.FC<RampBrowserProps> = ({
  activeId,
  customVersion,
  onSelect,
  onImportClick,
  onDeleteCustom,
  invert = false,
  onToggleInvert,
  showInvert = false,
}) => {
  const [category, setCategory] = useState('全部');
  const [search, setSearch] = useState('');
  const allRamps = useMemo(() => getRampDefs(), [customVersion]);
  const categories = useMemo(() => {
    const present = new Set(allRamps.map((r) => r.category));
    return CATEGORY_ORDER.filter((c) => c === '全部' || present.has(c as never));
  }, [allRamps]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRamps.filter((r) => {
      if (category !== '全部' && r.category !== category) return false;
      if (!q) return true;
      return r.id.toLowerCase().includes(q) || r.label.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q);
    });
  }, [allRamps, category, search]);

  return (
    <div className="sym-ramp-browser">
      <div className="sym-ramp-toolbar">
        <div className="sym-search-box">
          <Search size={12} />
          <input
            type="text"
            placeholder="搜索色带（NDVI / DEM / Viridis …）"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <button type="button" className="btn sym-import-btn" onClick={onImportClick} title="导入自定义色带（.json / .cpt / .clr / .txt / .csv / .ggr）">
          <Upload size={12} />
          <span>导入</span>
        </button>
      </div>
      <div className="sym-cat-tabs">
        {categories.map((c) => (
          <button
            key={c}
            type="button"
            className={`sym-cat-tab ${category === c ? 'active' : ''}`}
            onClick={() => setCategory(c)}
          >
            {c}
          </button>
        ))}
      </div>
      {showInvert && onToggleInvert && (
        <button type="button" className={`btn sym-invert-btn ${invert ? 'active' : ''}`} onClick={onToggleInvert}>
          <RotateCcw size={12} />
          <span>{invert ? '已反转色带（点击恢复）' : '反转色带'}</span>
        </button>
      )}
      <div className="ramp-list sym-ramp-list">
        {filtered.length === 0 && (
          <div className="sym-ramp-empty">没有匹配的色带；可点击「导入」添加自定义色带。</div>
        )}
        {filtered.map((r) => (
          <div key={r.id} className={`sym-ramp-row ${activeId === r.id ? 'active' : ''}`}>
            <button
              type="button"
              className={`ramp-item ${activeId === r.id ? 'active' : ''}`}
              onClick={() => onSelect(r.id)}
              title={r.description || r.label}
            >
              <span className="ramp-name sym-ramp-name">
                {activeId === r.id && <Check size={11} style={{ marginRight: 3, verticalAlign: '-1px' }} />}
                {r.label}
                {r.id !== r.label && <span className="sym-ramp-id">{r.id}</span>}
              </span>
              <span
                className="ramp-preview"
                style={{ background: rampGradientCss(r.colors, invert && showInvert) }}
              />
            </button>
            {r.custom && (
              <button
                type="button"
                className="sym-ramp-del"
                title="删除自定义色带"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteCustom(r.id);
                }}
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export const SymbologyPanel: React.FC<SymbologyPanelProps> = ({
  t,
  layer,
  onUpdateStyle,
  onExportLayer,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [customVersion, setCustomVersion] = useState(0);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (!layer) {
    return <div className="empty-state">{t.symEmpty}</div>;
  }

  const isRaster = layer.layerType === 'raster';
  const isPoint = layer.geomType === 'point';
  const isLine = layer.geomType === 'line';
  const numCols = layer.numericColumns || [];
  const allCols = layer.columns || [];
  const style = layer.style;
  const mode = style.mode;
  const stats = layer.raster?.stats;
  const bandCount = Math.max(1, stats?.bandCount || stats?.rgbBands?.length || 1);
  const bandNames = stats?.bandNames || [];
  const rasterMode: 'single' | 'rgb' = style.rasterMode || (stats?.renderMode === 'rgb' ? 'rgb' : 'single');
  const currentBand = style.rasterBand || 1;
  const currentRgbBands =
    style.rgbBands && style.rgbBands.length === 3
      ? style.rgbBands
      : stats?.rgbBands && stats.rgbBands.length === 3
      ? stats.rgbBands
      : [1, 2, Math.min(3, bandCount)];
  const activeRampId = isRaster
    ? style.rasterCmap || stats?.cmap || style.ramp || 'Viridis'
    : style.ramp || (mode === 'unique' ? 'Tab10' : 'Viridis');

  const geomLabel = isRaster
    ? t.typeRaster
    : layer.geomType === 'polygon'
    ? t.typePolygon
    : layer.geomType === 'line'
    ? t.typeLine
    : layer.geomType === 'point'
    ? t.typePoint
    : t.typeMixed;

  // 预先计算分类断点用于图例展示
  let gradBreaks: ReturnType<typeof computeGraduatedBreaks> = null;
  let uniqueBreaks: ReturnType<typeof computeUniqueBreaks> = null;
  if (!isRaster && mode === 'graduated') {
    gradBreaks = computeGraduatedBreaks({ ...layer, style: { ...style, field: style.field || numCols[0], classes: style.classes || 5 } });
  }
  if (!isRaster && mode === 'unique') {
    uniqueBreaks = computeUniqueBreaks({ ...layer, style: { ...style, field: style.field || allCols[0], ramp: style.ramp || 'Tab10' } });
  }

  const applyRamp = (id: string) => {
    if (isRaster) {
      onUpdateStyle(layer.id, {
        mode: 'raster',
        ramp: id,
        rasterCmap: id,
        rasterMode,
      });
    } else {
      onUpdateStyle(layer.id, { ramp: id });
    }
  };

  const handleImportClick = () => fileInputRef.current?.click();

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseColorRampFile(file.name, text);
      if (!parsed.length) {
        setImportMsg({ ok: false, text: '未能解析出至少 2 个色标。支持 JSON（colors/stops 数组）、GMT .cpt、ArcGIS/GDAL .clr、TXT/CSV（#hex 或 R G B）、GIMP .ggr。' });
        return;
      }
      let firstId = '';
      for (const p of parsed) {
        const def = addCustomRamp(p.name, p.colors);
        if (def && !firstId) firstId = def.id;
      }
      if (!firstId) {
        setImportMsg({ ok: false, text: '色带内容过短，至少需要 2 个不同颜色。' });
        return;
      }
      setCustomVersion((v) => v + 1);
      applyRamp(firstId);
      setImportMsg({
        ok: true,
        text: `已导入 ${parsed.length} 个色带：${parsed.map((p) => p.name).join('、')}（${parsed[0].colors.length} 色标）并已应用`,
      });
    } catch (err) {
      setImportMsg({ ok: false, text: `读取色带文件失败：${err instanceof Error ? err.message : String(err)}` });
    }
  };

  const handleDeleteCustom = (id: string) => {
    removeCustomRamp(id);
    setCustomVersion((v) => v + 1);
    if (activeRampId === id) applyRamp(isRaster ? 'Viridis' : mode === 'unique' ? 'Tab10' : 'Viridis');
  };

  const fillColor = normalizeHexInput(style.color) || '#3B82F6';
  const strokeColor = style.strokeColor || '#14161A';
  const pointStrokeColor = style.pointStrokeColor || '#14161A';
  const pointSize = style.pointSize || 6.5;
  const lineStyle = style.lineStyle || 'solid';

  return (
    <div className="inspector-pane sym-panel">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.cpt,.clr,.txt,.csv,.ggr"
        style={{ display: 'none' }}
        onChange={handleImportFile}
      />

      <div className="prop-section">
        <div className="prop-label">{t.symActiveLayer}</div>
        <div className="prop-layer-title">{layer.name}</div>
        <div className="prop-meta">
          {geomLabel} · {layer.featureCount.toLocaleString()} {isRaster ? t.unitPx : t.unitFeat} · {layer.crs}
        </div>
      </div>

      {importMsg && (
        <div className={`sym-import-msg ${importMsg.ok ? 'ok' : 'err'}`}>
          <span>{importMsg.text}</span>
          <button type="button" onClick={() => setImportMsg(null)}>×</button>
        </div>
      )}

      {/* ================= 矢量图层 ================= */}
      {!isRaster && (
        <div className="prop-section">
          <div className="prop-label">{t.symRenderMode}</div>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${mode === 'solid' ? 'active' : ''}`}
              onClick={() => onUpdateStyle(layer.id, { mode: 'solid' })}
            >
              {t.symSingleColor}
            </button>
            <button
              type="button"
              className={`seg-btn ${mode === 'graduated' ? 'active' : ''}`}
              disabled={numCols.length === 0}
              onClick={() =>
                onUpdateStyle(layer.id, {
                  mode: 'graduated',
                  field: (style.field && numCols.includes(style.field) ? style.field : numCols[0]) || null,
                  ramp: style.ramp || 'Viridis',
                  method: style.method || 'jenks',
                  classes: style.classes || 5,
                })
              }
            >
              {t.symGraduated}
            </button>
            <button
              type="button"
              className={`seg-btn ${mode === 'unique' ? 'active' : ''}`}
              disabled={allCols.length === 0}
              onClick={() =>
                onUpdateStyle(layer.id, {
                  mode: 'unique',
                  field: (style.field && allCols.includes(style.field) ? style.field : allCols[0]) || null,
                  ramp: style.ramp && style.ramp !== 'Viridis' ? style.ramp : 'Tab10',
                })
              }
            >
              唯一值
            </button>
          </div>
        </div>
      )}

      {/* ---------- 单一符号：填充 + 描边 + 线型 + 点符号 ---------- */}
      {!isRaster && mode === 'solid' && (
        <div className="prop-section">
          <div className="prop-label">{t.symFillStroke}</div>
          {!isLine && (
            <ColorRow label="填充颜色" value={fillColor} swatches={SOLID_SWATCHES} onChange={(hex) => onUpdateStyle(layer.id, { color: hex })} />
          )}
          {isLine && (
            <ColorRow label="线条颜色" value={fillColor} swatches={SOLID_SWATCHES} onChange={(hex) => onUpdateStyle(layer.id, { color: hex })} />
          )}
          {isPoint && (
            <ColorRow label="点描边颜色" value={pointStrokeColor} swatches={STROKE_SWATCHES} onChange={(hex) => onUpdateStyle(layer.id, { pointStrokeColor: hex })} />
          )}
        </div>
      )}

      {/* ---------- 分级色彩 ---------- */}
      {!isRaster && mode === 'graduated' && numCols.length > 0 && (
        <>
          <div className="prop-section">
            <div className="prop-label">{t.symValueField}</div>
            <select
              className="prop-select"
              value={style.field && numCols.includes(style.field) ? style.field : numCols[0]}
              onChange={(e) => onUpdateStyle(layer.id, { field: e.target.value })}
            >
              {numCols.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="prop-section">
            <div className="prop-label">{t.symClassification}</div>
            <div style={{ display: 'flex', gap: 6 }}>
              <select
                className="prop-select"
                style={{ flex: 1 }}
                value={style.method || 'jenks'}
                onChange={(e) => onUpdateStyle(layer.id, { method: e.target.value as ClassificationMethod })}
              >
                <option value="jenks">自然断点 (Jenks)</option>
                <option value="quantile">{t.methodQuantile}</option>
                <option value="equal">{t.methodEqual}</option>
                <option value="stddev">标准差</option>
                <option value="geometric">几何间隔</option>
              </select>
              <select
                className="prop-select"
                style={{ width: 86 }}
                value={style.classes || 5}
                onChange={(e) => onUpdateStyle(layer.id, { classes: Number(e.target.value) })}
              >
                {Array.from({ length: 19 }, (_, i) => i + 2).map((n) => (
                  <option key={n} value={n}>
                    {t.symClassesUnit(n)}
                  </option>
                ))}
              </select>
            </div>
            <div className="sym-hint">分类方法：Jenks 自然断点 / 分位数 / 相等间隔 / 标准差 / 几何间隔，类数 2–20 可调。</div>
          </div>

          <div className="prop-section">
            <div className="prop-label-row">
              <span className="prop-label" style={{ marginBottom: 0 }}>{t.symColorRamp}</span>
              <span className="sym-ramp-current">
                <span className="sym-ramp-strip" style={{ background: rampGradientCss(getRampColors(style.ramp || 'Viridis', undefined), Boolean(style.invertRamp)) }} />
              </span>
            </div>
            <RampBrowser
              activeId={style.ramp || 'Viridis'}
              customVersion={customVersion}
              onSelect={applyRamp}
              onImportClick={handleImportClick}
              onDeleteCustom={handleDeleteCustom}
              invert={Boolean(style.invertRamp)}
              onToggleInvert={() => onUpdateStyle(layer.id, { invertRamp: !style.invertRamp })}
              showInvert
            />
          </div>

          {gradBreaks && gradBreaks.breaks.length > 0 && (
            <div className="prop-section">
              <div className="prop-label">分类图例（{gradBreaks.breaks.length} 类）</div>
              <div className="sym-legend-table">
                {gradBreaks.breaks.map((b, i) => (
                  <div className="sym-legend-row" key={i}>
                    <span className="sym-legend-swatch" style={{ background: b.color }} />
                    <span className="sym-legend-range">
                      {b.min.toLocaleString(undefined, { maximumFractionDigits: 3 })} – {b.max.toLocaleString(undefined, { maximumFractionDigits: 3 })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* ---------- 唯一值分类 ---------- */}
      {!isRaster && mode === 'unique' && allCols.length > 0 && (
        <>
          <div className="prop-section">
            <div className="prop-label">分类字段（唯一值）</div>
            <select
              className="prop-select"
              value={style.field && allCols.includes(style.field) ? style.field : allCols[0]}
              onChange={(e) => onUpdateStyle(layer.id, { field: e.target.value })}
            >
              {allCols.map((c) => (
                <option key={c} value={c}>
                  {c}
                  {numCols.includes(c) ? '（数值）' : ''}
                </option>
              ))}
            </select>
            <div className="sym-hint">每个不同取值分配一个符号颜色，最多展示前 64 个高频类别。</div>
          </div>
          <div className="prop-section">
            <div className="prop-label-row">
              <span className="prop-label" style={{ marginBottom: 0 }}>分类调色板</span>
              <span className="sym-ramp-current">
                <span className="sym-ramp-strip" style={{ background: rampGradientCss(getRampColors(style.ramp || 'Tab10', undefined), Boolean(style.invertRamp)) }} />
              </span>
            </div>
            <RampBrowser
              activeId={style.ramp || 'Tab10'}
              customVersion={customVersion}
              onSelect={applyRamp}
              onImportClick={handleImportClick}
              onDeleteCustom={handleDeleteCustom}
              invert={Boolean(style.invertRamp)}
              onToggleInvert={() => onUpdateStyle(layer.id, { invertRamp: !style.invertRamp })}
              showInvert
            />
          </div>
          {uniqueBreaks && uniqueBreaks.breaks.length > 0 && (
            <div className="prop-section">
              <div className="prop-label">取值图例（{uniqueBreaks.breaks.length} 类）</div>
              <div className="sym-legend-table">
                {uniqueBreaks.breaks.map((b) => (
                  <div className="sym-legend-row" key={b.value}>
                    <span className="sym-legend-swatch" style={{ background: b.color }} />
                    <span className="sym-legend-range sym-legend-value" title={b.label}>{b.label}</span>
                    <span className="sym-legend-count">{b.count}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* ---------- 矢量：边界 / 线型 / 点符号 ---------- */}
      {!isRaster && (
        <div className="prop-section">
          <div className="prop-label">{isPoint ? '点符号样式' : isLine ? '线条样式' : '边界（描边）样式'}</div>

          {isPoint && (
            <>
              <div className="prop-label-row" style={{ marginTop: 2 }}>
                <span className="sym-mini-label">点大小</span>
                <span className="prop-val">{pointSize.toFixed(1)} px</span>
              </div>
              <input
                type="range"
                min={2}
                max={30}
                step={0.5}
                value={pointSize}
                onChange={(e) => onUpdateStyle(layer.id, { pointSize: Number(e.target.value) })}
                className="prop-slider"
              />
            </>
          )}

          {!isPoint && (
            <>
              <ColorRow
                label={isLine ? '描边颜色（备用）' : '边界颜色'}
                value={strokeColor}
                swatches={STROKE_SWATCHES}
                onChange={(hex) => onUpdateStyle(layer.id, { strokeColor: hex })}
              />
              <div className="prop-label-row" style={{ marginTop: 6 }}>
                <span className="sym-mini-label">{isLine ? '线宽' : '边界线宽'}</span>
                <span className="prop-val">{(style.strokeWidth ?? 1).toFixed(1)} px</span>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                step={0.25}
                value={style.strokeWidth ?? 1}
                onChange={(e) => onUpdateStyle(layer.id, { strokeWidth: Number(e.target.value) })}
                className="prop-slider"
              />
              <div className="prop-label-row" style={{ marginTop: 6 }}>
                <span className="sym-mini-label">边界透明度</span>
                <span className="prop-val">{Math.round((style.strokeOpacity ?? 0.92) * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={style.strokeOpacity ?? 0.92}
                onChange={(e) => onUpdateStyle(layer.id, { strokeOpacity: Number(e.target.value) })}
                className="prop-slider"
              />
              <div className="sym-inline-row">
                <span className="sym-mini-label">线型</span>
                <select
                  className="prop-select"
                  style={{ flex: 1 }}
                  value={lineStyle}
                  onChange={(e) => onUpdateStyle(layer.id, { lineStyle: e.target.value as VectorLineStyle })}
                >
                  {LINE_STYLES.map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </select>
              </div>
              <svg className="sym-line-preview" width="100%" height="14" viewBox="0 0 160 14" preserveAspectRatio="none">
                <line
                  x1="2" y1="7" x2="158" y2="7"
                  stroke={(mode === 'solid' ? style.color : strokeColor) || '#3B82F6'}
                  strokeWidth={Math.max(2, Math.min(8, style.strokeWidth ?? 1))}
                  strokeDasharray={LINE_STYLES.find((s) => s.id === lineStyle)?.dash}
                />
              </svg>
            </>
          )}
        </div>
      )}

      {/* 透明度（所有图层） */}
      <div className="prop-section">
        <div className="prop-label-row">
          <span className="prop-label" style={{ marginBottom: 0 }}>
            {t.symOpacity}
          </span>
          <span className="prop-val">{Math.round(style.opacity * 100)}%</span>
        </div>
        <input
          type="range"
          min={0.05}
          max={1}
          step={0.05}
          value={style.opacity}
          onChange={(e) => onUpdateStyle(layer.id, { opacity: Number(e.target.value) })}
          className="prop-slider"
        />
      </div>

      {/* ---------- 栅格符号系统（ArcGIS Pro 风格） ---------- */}
      {isRaster && (
        <>
          <div className="prop-section">
            <div className="prop-label">栅格渲染模式</div>
            <div className="seg-group">
              <button
                type="button"
                className={`seg-btn ${rasterMode === 'single' ? 'active' : ''}`}
                onClick={() => onUpdateStyle(layer.id, { mode: 'raster', rasterMode: 'single' })}
              >
                单波段拉伸
              </button>
              <button
                type="button"
                className={`seg-btn ${rasterMode === 'rgb' && bandCount >= 3 ? 'active' : ''}`}
                disabled={bandCount < 3}
                onClick={() => onUpdateStyle(layer.id, { mode: 'raster', rasterMode: 'rgb' })}
              >
                假彩色 RGB
              </button>
            </div>
            <div className="sym-hint">
              共 {bandCount} 个波段{bandNames.length ? `：${bandNames.join(' / ')}` : ''}。修改后自动重新渲染栅格。
            </div>
          </div>

          <div className="prop-section">
            <div className="prop-label">波段与拉伸</div>
            {rasterMode === 'single' ? (
              <div className="sym-inline-row">
                <span className="sym-mini-label">波段</span>
                <select
                  className="prop-select"
                  style={{ flex: 1 }}
                  value={currentBand}
                  onChange={(e) => onUpdateStyle(layer.id, { mode: 'raster', rasterMode: 'single', rasterBand: Number(e.target.value) })}
                >
                  {Array.from({ length: bandCount }, (_, i) => i + 1).map((b) => (
                    <option key={b} value={b}>
                      波段 {b}{bandNames[b - 1] ? ` · ${bandNames[b - 1]}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="sym-rgb-bands">
                {(['R', 'G', 'B'] as const).map((ch, idx) => (
                  <div className="sym-inline-row" key={ch}>
                    <span className={`sym-mini-label sym-rgb-label sym-rgb-${ch}`}>{ch} 波段</span>
                    <select
                      className="prop-select"
                      style={{ flex: 1 }}
                      value={currentRgbBands[idx]}
                      onChange={(e) => {
                        const next = [...currentRgbBands];
                        next[idx] = Number(e.target.value);
                        onUpdateStyle(layer.id, { mode: 'raster', rasterMode: 'rgb', rgbBands: next });
                      }}
                    >
                      {Array.from({ length: bandCount }, (_, i) => i + 1).map((b) => (
                        <option key={b} value={b}>
                          波段 {b}{bandNames[b - 1] ? ` · ${bandNames[b - 1]}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}
            <div className="sym-inline-row" style={{ marginTop: 6 }}>
              <span className="sym-mini-label">拉伸</span>
              <select
                className="prop-select"
                style={{ flex: 1 }}
                value={style.rasterStretch || 'p2_98'}
                onChange={(e) => onUpdateStyle(layer.id, { mode: 'raster', rasterStretch: e.target.value as LayerStyle['rasterStretch'] })}
              >
                {STRETCH_OPTIONS.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </div>
            <div className="prop-label-row" style={{ marginTop: 8 }}>
              <span className="sym-mini-label">Gamma 校正</span>
              <span className="prop-val">{(style.rasterGamma ?? 1).toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.3}
              max={3}
              step={0.05}
              value={style.rasterGamma ?? 1}
              onChange={(e) => onUpdateStyle(layer.id, { mode: 'raster', rasterGamma: Number(e.target.value) })}
              className="prop-slider"
            />
            <label className="sym-check-row">
              <input
                type="checkbox"
                checked={Boolean(style.rasterInvert)}
                onChange={(e) => onUpdateStyle(layer.id, { mode: 'raster', rasterInvert: e.target.checked })}
              />
              <span>反相显示（Invert，亮暗/高低翻转）</span>
            </label>
          </div>

          {rasterMode === 'single' && (
            <div className="prop-section">
              <div className="prop-label-row">
                <span className="prop-label" style={{ marginBottom: 0 }}>色带（Color Ramp）</span>
                <span className="sym-ramp-current">
                  <span
                    className="sym-ramp-strip"
                    style={{ background: rampGradientCss(getRampColors(activeRampId, undefined), Boolean(style.rasterInvert)) }}
                  />
                </span>
              </div>
              <div className="sym-hint" style={{ marginBottom: 4 }}>
                当前：{activeRampId}。遥感常用 NDVI / NDWI / DEM / LST / Thermal / SAR / 土地覆被等；也可导入自定义色带。
              </div>
              <RampBrowser
                activeId={activeRampId}
                customVersion={customVersion}
                onSelect={applyRamp}
                onImportClick={handleImportClick}
                onDeleteCustom={handleDeleteCustom}
              />
            </div>
          )}

          {rasterMode === 'rgb' && (
            <div className="prop-section">
              <div className="prop-label">显示波段合成</div>
              <div className="sym-hint">
                当前 RGB 合成使用波段 {currentRgbBands.join(' / ')}；选择近红外（NIR）、红、绿波段可生成标准假彩色影像。
              </div>
            </div>
          )}
        </>
      )}

      {/* ---------- 3D 拉伸 ---------- */}
      {!isRaster && layer.geomType === 'polygon' && numCols.length > 0 && (
        <div className="prop-section">
          <div className="prop-label">{t.sym3dExtrude}</div>
          <select
            className="prop-select"
            value={style.extrudeField || ''}
            onChange={(e) =>
              onUpdateStyle(layer.id, {
                extrudeField: e.target.value || null,
                extrudeScale: style.extrudeScale || 10,
              })
            }
          >
            <option value="">{t.sym3dNone}</option>
            {numCols.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          {style.extrudeField && (
            <>
              <div className="prop-label-row" style={{ marginTop: 4 }}>
                <span className="sym-mini-label">{t.sym3dScale}</span>
                <span className="prop-val">{(style.extrudeScale || 10).toFixed(1)}×</span>
              </div>
              <input
                type="range"
                min={1}
                max={60}
                step={1}
                value={style.extrudeScale || 10}
                onChange={(e) => onUpdateStyle(layer.id, { extrudeScale: Number(e.target.value) })}
                className="prop-slider"
              />
              <div className="sym-inline-row">
                <span className="sym-mini-label">高度曲线</span>
                <select
                  className="prop-select"
                  style={{ flex: 1 }}
                  value={style.extrudeCurve || 'linear'}
                  onChange={(e) => onUpdateStyle(layer.id, { extrudeCurve: e.target.value as LayerStyle['extrudeCurve'] })}
                >
                  <option value="linear">线性</option>
                  <option value="sqrt">平方根</option>
                  <option value="log">对数</option>
                </select>
              </div>
            </>
          )}
        </div>
      )}

      {/* ---------- 栅格直方图 ---------- */}
      {isRaster && stats && (
        <div className="prop-section">
          <div className="prop-label">{t.symHistogram}</div>
          <div className="hist-chart">
            {(() => {
              const hist = stats.histogram;
              const maxCount = Math.max(1, ...hist.map((h) => h.count));
              return hist.map((b, i) => (
                <div
                  key={i}
                  className="hist-bar"
                  style={{ height: `${Math.max(4, (b.count / maxCount) * 100)}%` }}
                  title={`${b.binStart} .. ${b.binEnd}: ${b.count}`}
                />
              ));
            })()}
          </div>
          <div className="legend-labels" style={{ marginTop: 4 }}>
            <span>
              {t.symMin} {stats.min}
            </span>
            <span>
              {t.symMean} {stats.mean}
            </span>
            <span>
              {t.symMax} {stats.max}
            </span>
          </div>
        </div>
      )}

      {/* ---------- 导出数据 ---------- */}
      {!isRaster && (
        <div className="prop-section">
          <div className="prop-label">{t.symExportDataset}</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => onExportLayer(layer.id, 'geojson')}
            >
              <Download size={12} />
              <span>GeoJSON</span>
            </button>
            <button
              type="button"
              className="btn"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => onExportLayer(layer.id, 'gpkg')}
            >
              <Download size={12} />
              <span>GeoPackage</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};