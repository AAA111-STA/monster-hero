import React, { useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Download,
  Layers,
  MapPin,
  Pentagon,
  Plus,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  computeSampleSeparabilityApi,
  exportTrainingSamplesApi,
  type SampleSeparabilityResult,
} from '../api';
import type { GeoLayer } from '../types';

export type SampleDrawMode = 'point' | 'polygon' | 'bbox';

export interface SampleClassDef {
  id: number;
  name: string;
  color: string;
}

export interface DigitizedSampleFeature {
  id: string;
  type: 'Feature';
  geometry:
    | { type: 'Point'; coordinates: [number, number] }
    | { type: 'Polygon'; coordinates: [number, number][][] };
  properties: {
    sampleId: string;
    classId: number;
    className: string;
    color: string;
    mode: SampleDrawMode;
  };
}

export const SAMPLE_CLASS_PRESETS: Record<string, { label: string; classes: SampleClassDef[] }> = {
  lulc6: {
    label: '土地利用 6 类 (LULC)',
    classes: [
      { id: 1, name: '耕地 Cropland', color: '#EAB308' },
      { id: 2, name: '林地 Forest', color: '#16A34A' },
      { id: 3, name: '草地 Grassland', color: '#84CC16' },
      { id: 4, name: '水体 Water', color: '#0EA5E9' },
      { id: 5, name: '建设用地 Urban', color: '#EF4444' },
      { id: 6, name: '裸地 Bareland', color: '#A8A29E' },
    ],
  },
  lcz: {
    label: 'LCZ 城市局地气候区',
    classes: [
      { id: 1, name: 'LCZ 1 紧凑高层', color: '#8C0000' },
      { id: 2, name: 'LCZ 2 紧凑中层', color: '#D10000' },
      { id: 4, name: 'LCZ 4 开敞高层', color: '#BF4D00' },
      { id: 5, name: 'LCZ 5 开敞中层', color: '#FF6600' },
      { id: 8, name: 'LCZ 8 大型低层', color: '#BCBCBC' },
      { id: 11, name: 'LCZ A 密林植被', color: '#006A00' },
      { id: 17, name: 'LCZ G 水体', color: '#6A6AFF' },
    ],
  },
  building: {
    label: '建筑提取二分类',
    classes: [
      { id: 1, name: '建筑物 Building', color: '#F43F5E' },
      { id: 2, name: '非建筑背景 Background', color: '#64748B' },
    ],
  },
};

interface SampleDigitizerPanelProps {
  isZh: boolean;
  layers: GeoLayer[];
  drawMode: SampleDrawMode;
  onChangeDrawMode: (mode: SampleDrawMode) => void;
  classes: SampleClassDef[];
  onChangeClasses: (classes: SampleClassDef[]) => void;
  activeClassId: number;
  onChangeActiveClassId: (id: number) => void;
  samples: DigitizedSampleFeature[];
  draftVertexCount: number;
  onFinishDraft: () => void;
  onUndoDraft: () => void;
  onDeleteSample: (id: string) => void;
  onClearSamples: () => void;
  onLayersUpdated: (layers: GeoLayer[]) => void;
  onClose: () => void;
}

export const SampleDigitizerPanel: React.FC<SampleDigitizerPanelProps> = ({
  isZh,
  layers,
  drawMode,
  onChangeDrawMode,
  classes,
  onChangeClasses,
  activeClassId,
  onChangeActiveClassId,
  samples,
  draftVertexCount,
  onFinishDraft,
  onUndoDraft,
  onDeleteSample,
  onClearSamples,
  onLayersUpdated,
  onClose,
}) => {
  const rasterLayers = useMemo(() => layers.filter((l) => l.layerType === 'raster'), [layers]);
  const [collapsed,collapse]=useState(false);
  const [selectedRasterId, setSelectedRasterId] = useState<string>(rasterLayers[0]?.id || '');
  const [exportFormat, setExportFormat] = useState<'gpkg' | 'geojson' | 'shp' | 'geotiff_mask' | 'coco' | 'yolo'>('gpkg');
  const [exportName, setExportName] = useState('rs_training_samples');
  const [newClassName, setNewClassName] = useState('');
  const [newClassColor, setNewClassColor] = useState('#A855F7');
  const [sepResult, setSepResult] = useState<SampleSeparabilityResult | null>(null);
  React.useEffect(()=>{setSepResult(null)},[selectedRasterId,samples,classes]);
  const [busySep, setBusySep] = useState(false);
  const [busyExport, setBusyExport] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const countsByClass = useMemo(() => {
    const map: Record<number, number> = {};
    for (const s of samples) {
      map[s.properties.classId] = (map[s.properties.classId] || 0) + 1;
    }
    return map;
  }, [samples]);

  const handleAddClass = () => {
    const nm = newClassName.trim();
    if (!nm) return;
    const nextId = classes.reduce((m, c) => Math.max(m, c.id), 0) + 1;
    const updated = [...classes, { id: nextId, name: nm, color: newClassColor }];
    onChangeClasses(updated);
    onChangeActiveClassId(nextId);
    setNewClassName('');
  };

  const handleComputeSeparability = async () => {
    if (!samples.length) {
      setStatusMsg(isZh ? '请先在地图上勾绘样本后再计算可分性。' : 'Digitize samples first.');
      return;
    }
    setBusySep(true);
    setStatusMsg(null);
    try {
      const res = await computeSampleSeparabilityApi({
        samples: samples as unknown as Array<Record<string, unknown>>,
        classes,
        rasterLayerId: selectedRasterId || rasterLayers[0]?.id || null,
      });
      setSepResult(res);
      setStatusMsg(res.note);
    } catch (err) {
      setStatusMsg(isZh ? `可分性计算失败：${String(err)}` : String(err));
    } finally {
      setBusySep(false);
    }
  };

  const handleExport = async () => {
    if (!samples.length) {
      setStatusMsg(isZh ? '请先勾绘至少 1 个训练样本。' : 'No samples to export.');
      return;
    }
    setBusyExport(true);
    setStatusMsg(null);
    try {
      const res = await exportTrainingSamplesApi({
        samples: samples as unknown as Array<Record<string, unknown>>,
        classes,
        format: exportFormat,
        name: exportName || 'rs_training_samples',
        rasterLayerId: selectedRasterId || rasterLayers[0]?.id || null,
        loadToMap: true,
      });
      if (res.layers) onLayersUpdated(res.layers);
      setStatusMsg(res.message);
    } catch (err) {
      setStatusMsg(isZh ? `样本导出失败：${String(err)}` : String(err));
    } finally {
      setBusyExport(false);
    }
  };

  return (
    <div className={"rs-float-panel rs-sample-panel"+(collapsed?" collapsed":"")} onClick={(e) => e.stopPropagation()}>
      <div className="rs-panel-head">
        <div className="rs-panel-title">
          <Pentagon size={14} color="#38BDF8" />
          <span>{collapsed?classes.find(c=>c.id===activeClassId)?.name:isZh?'样本标注':'Samples'}</span>
          <span className="rs-badge-pill">{samples.length} {isZh ? '样本' : 'ROIs'}</span>
        </div>
        <button type="button" className="rs-btn-xs" aria-expanded={!collapsed} onClick={()=>collapse(!collapsed)}>{collapsed?'展开':'收起'}</button>
        <button type="button" className="rs-icon-btn" onClick={onClose} title={isZh ? '退出标注模式' : 'Close'}>
          <X size={14} />
        </button>
      </div>

      <div className="rs-panel-body">
        {/* 1. Draw Geometry Mode */}
        <div className="rs-section-card">
          <div className="rs-section-row">
            <span className="rs-label">{isZh ? '勾绘几何工具' : 'Draw Tool'}</span>
            <select
              className="rs-select-xs"
              onChange={(e) => {
                const p = SAMPLE_CLASS_PRESETS[e.target.value];
                if (p) {
                  onChangeClasses(p.classes);
                  onChangeActiveClassId(p.classes[0].id);
                }
              }}
              defaultValue="lulc6"
            >
              {Object.entries(SAMPLE_CLASS_PRESETS).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
          </div>
          <div className="rs-seg-bar">
            <button type="button" className={drawMode === 'point' ? 'active' : ''} onClick={() => onChangeDrawMode('point')}>
              <MapPin size={12} /> {isZh ? '点采样' : 'Point'}
            </button>
            <button type="button" className={drawMode === 'polygon' ? 'active' : ''} onClick={() => onChangeDrawMode('polygon')}>
              <Pentagon size={12} /> {isZh ? '多边形 ROI' : 'Polygon'}
            </button>
            <button type="button" className={drawMode === 'bbox' ? 'active' : ''} onClick={() => onChangeDrawMode('bbox')}>
              <Square size={12} /> {isZh ? '矩形框' : 'BBox'}
            </button>
          </div>
          <div className="rs-draw-hint">
            {drawMode === 'point' && (isZh ? '左键点击地图任意位置即可落下当前类别采样点。' : 'Click map to place labeled point.')}
            {drawMode === 'polygon' && (
              <span>
                {isZh
                  ? `左键依次点选顶点（已点 ${draftVertexCount} 个），双击或点击「完成闭合」生成多边形。`
                  : `Click vertices (${draftVertexCount}), double-click or Finish to close polygon.`}
              </span>
            )}
            {drawMode === 'bbox' && (isZh ? '依次点击矩形对角两点（左上角 → 右下角）快速成框。' : 'Click two opposite corners to draw a box.')}
          </div>
          {draftVertexCount > 0 && (
            <div className="rs-inline-actions">
              <button type="button" className="rs-btn-xs" onClick={onUndoDraft}>
                <Undo2 size={11} /> {isZh ? '撤销顶点' : 'Undo'}
              </button>
              {drawMode === 'polygon' && draftVertexCount >= 3 && (
                <button type="button" className="rs-btn-xs primary" onClick={onFinishDraft}>
                  <Check size={11} /> {isZh ? '完成闭合' : 'Finish'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* 2. Class Schema Selector */}
        <div className="rs-section-card">
          <div className="rs-section-row">
            <span className="rs-label">{isZh ? '地物类别表（点击切换当前画笔）' : 'Class Schema'}</span>
            {samples.length > 0 && (
              <button type="button" className="rs-link-danger" onClick={onClearSamples}>
                {isZh ? '清空全部' : 'Clear All'}
              </button>
            )}
          </div>
          <div className="rs-class-list">
            {classes.map((cls) => {
              const cnt = countsByClass[cls.id] || 0;
              const isAct = activeClassId === cls.id;
              return (
                <button
                  key={cls.id}
                  type="button"
                  className={`rs-class-row ${isAct ? 'active' : ''}`}
                  onClick={() => onChangeActiveClassId(cls.id)}
                >
                  <span className="rs-class-dot" style={{ background: cls.color }} />
                  <span className="rs-class-id">#{cls.id}</span>
                  <span className="rs-class-name">{cls.name}</span>
                  <span className="rs-class-count">{cnt}</span>
                </button>
              );
            })}
          </div>
          <div className="rs-add-class-row">
            <input type="color" className="rs-color-dot" value={newClassColor} onChange={(e) => setNewClassColor(e.target.value)} />
            <input
              className="rs-input-xs"
              placeholder={isZh ? '新增类别名称…' : 'New class name…'}
              value={newClassName}
              onChange={(e) => setNewClassName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddClass()}
            />
            <button type="button" className="rs-btn-xs" onClick={handleAddClass}>
              <Plus size={11} />
            </button>
          </div>
        </div>

        {/* 3. Spectral Separability (Jeffries-Matusita) & Balance Check */}
        <div className="rs-section-card">
          <div className="rs-section-row">
            <span className="rs-label">{isZh ? '样本均衡度 & JM 光谱可分性' : 'Balance & JM Separability'}</span>
            <button type="button" className="rs-btn-xs primary" disabled={busySep} onClick={() => void handleComputeSeparability()}>
              <Activity size={11} /> {busySep ? (isZh ? '计算中…' : 'Computing…') : isZh ? '体检分析' : 'Analyze'}
            </button>
          </div>
          {rasterLayers.length > 0 && (
            <label className="rs-inline-field">
              <span>{isZh ? '参考栅格' : 'Raster'}</span>
              <select
                className="rs-select-xs"
                value={selectedRasterId || rasterLayers[0]?.id || ''}
                onChange={(e) => setSelectedRasterId(e.target.value)}
              >
                {rasterLayers.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </label>
          )}

          {sepResult && (
            <div className="rs-sep-box">
              <div className="rs-kpi-strip">
                <div>
                  <small>{isZh ? '类别均衡度' : 'Balance'}</small>
                  <strong>{sepResult.balanceScore}%</strong>
                </div>
                <div>
                  <small>{isZh ? '最小 JM 距离' : 'Min JM'}</small>
                  <strong style={{ color: (sepResult.minJm ?? 0) >= 1.85 ? '#34D399' : '#FBBF24' }}>
                    {sepResult.minJm !== null && sepResult.minJm !== undefined ? sepResult.minJm.toFixed(2) : '—'}
                  </strong>
                </div>
                <div>
                  <small>{isZh ? '有效像元' : 'Pixels'}</small>
                  <strong>{sepResult.classStats.reduce((a, b) => a + b.pixelCount, 0)}</strong>
                </div>
              </div>

              {/* Spectral curves preview if raster present */}
              {sepResult.hasRaster && sepResult.bandNames.length >= 2 && (
                <div className="rs-mini-chart">
                  <div className="rs-mini-chart-title">{isZh ? '各类样本平均光谱曲线' : 'Mean Spectral Signatures'}</div>
                  <svg width="100%" height="84" viewBox="0 0 240 84">
                    {(() => {
                      const allVals = sepResult.classStats.flatMap((c) => c.meanSpectrum);
                      const minV = allVals.length ? Math.min(...allVals) : 0;
                      const maxV = allVals.length ? Math.max(...allVals) : 1;
                      const span = Math.max(1e-5, maxV - minV);
                      const nB = sepResult.bandNames.length;
                      return (
                        <>
                          {sepResult.bandNames.map((bn, i) => {
                            const x = 14 + (i / Math.max(1, nB - 1)) * 212;
                            return (
                              <g key={bn}>
                                <line x1={x} y1={8} x2={x} y2={68} stroke="rgba(148,163,184,0.18)" strokeWidth="1" />
                                <text x={x} y={79} textAnchor="middle" fontSize="8" fill="#94A3B8">{bn.slice(0, 5)}</text>
                              </g>
                            );
                          })}
                          {sepResult.classStats.map((cs) => {
                            if (!cs.meanSpectrum.length) return null;
                            const pts = cs.meanSpectrum
                              .map((v, i) => {
                                const x = 14 + (i / Math.max(1, nB - 1)) * 212;
                                const y = 66 - ((v - minV) / span) * 54;
                                return `${x.toFixed(1)},${y.toFixed(1)}`;
                              })
                              .join(' ');
                            return <polyline key={cs.classId} points={pts} fill="none" stroke={cs.color} strokeWidth="1.8" />;
                          })}
                        </>
                      );
                    })()}
                  </svg>
                </div>
              )}

              {/* JM Matrix compact heatmap */}
              {sepResult.hasRaster && sepResult.jmLabels.length >= 2 && (
                <div className="rs-jm-table-wrap">
                  <table className="rs-jm-table">
                    <thead>
                      <tr>
                        <th>JM</th>
                        {sepResult.jmLabels.map((lb, i) => (
                          <th key={i}>{lb.slice(0, 4)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sepResult.jmMatrix.map((row, ri) => (
                        <tr key={ri}>
                          <th>{sepResult.jmLabels[ri].slice(0, 4)}</th>
                          {row.map((val, ci) => (
                            <td
                              key={ci}
                              style={{
                                background:
                                  ri === ci
                                    ? 'transparent'
                                    : val >= 1.85
                                    ? 'rgba(16,185,129,0.24)'
                                    : val >= 1.5
                                    ? 'rgba(245,158,11,0.22)'
                                    : 'rgba(244,63,94,0.22)',
                              }}
                            >
                              {ri === ci ? '—' : val.toFixed(2)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. Recent Samples List */}
        {samples.length > 0 && (
          <div className="rs-section-card">
            <div className="rs-label">{isZh ? `已勾绘样本列表 (${samples.length})` : `Samples (${samples.length})`}</div>
            <div className="rs-sample-items">
              {samples.slice(-8).reverse().map((s) => (
                <div key={s.id} className="rs-sample-item">
                  <span className="rs-class-dot" style={{ background: s.properties.color }} />
                  <span className="rs-sample-item-txt">
                    {s.properties.className} · {s.properties.mode}
                  </span>
                  <button type="button" className="rs-icon-btn danger" onClick={() => onDeleteSample(s.id)}>
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 5. 6-Format Export & Push to Layer Tree */}
        <div className="rs-section-card">
          <div className="rs-label">{isZh ? '导出训练样本（同步入图）' : 'Export Training Dataset'}</div>
          <div className="rs-export-grid">
            <input
              className="rs-input-xs"
              value={exportName}
              onChange={(e) => setExportName(e.target.value)}
              placeholder="dataset_name"
            />
            <select
              className="rs-select-xs"
              value={exportFormat}
              onChange={(e) => setExportFormat(e.target.value as typeof exportFormat)}
            >
              <option value="gpkg">GeoPackage (.gpkg)</option>
              <option value="geojson">GeoJSON (.geojson)</option>
              <option value="shp">Shapefile (.shp)</option>
              <option value="geotiff_mask">GeoTIFF 像元掩膜 (.tif)</option>
              <option value="coco">COCO 语义分割 (.json)</option>
              <option value="yolo">YOLO 目标检测 (.txt)</option>
            </select>
          </div>
          <button
            type="button"
            className="rs-primary-full"
            disabled={busyExport || samples.length === 0}
            onClick={() => void handleExport()}
          >
            <Download size={13} />
            <span>{busyExport ? (isZh ? '正在导出并同步图层…' : 'Exporting…') : isZh ? '一键导出并加载至工作区图层' : 'Export & Load Layer'}</span>
          </button>
        </div>

        {statusMsg && (
          <div className="rs-status-note">
            <Layers size={12} />
            <span>{statusMsg}</span>
          </div>
        )}
      </div>
    </div>
  );
};
