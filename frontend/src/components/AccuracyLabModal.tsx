import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileArchive,
  Grid3X3,
  PackageCheck,
  Play,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  computeConfusionAccuracyApi,
  computeSpatialCvApi,
  exportReproBundleApi,
  type ConfusionAccuracyResult,
  type SpatialCvResult,
} from '../api';
import type { GeoLayer } from '../types';

type LabTab = 'confusion' | 'spatial_cv' | 'repro';

interface AccuracyLabModalProps {
  open: boolean;
  isZh: boolean;
  layers: GeoLayer[];
  activeCode?: string;
  onClose: () => void;
}

export const AccuracyLabModal: React.FC<AccuracyLabModalProps> = ({
  open,
  isZh,
  layers,
  activeCode,
  onClose,
}) => {
  const [tab, setTab] = useState<LabTab>('confusion');

  // Tab 1: Classification Confusion Matrix
  const vectorOrTableLayers = useMemo(() => layers.filter((l) => l.layerType === 'vector' || l.layerType === 'table'), [layers]);
  const rasterLayers = useMemo(() => layers.filter((l) => l.layerType === 'raster'), [layers]);
  const [cmLayerId, setCmLayerId] = useState<string>(vectorOrTableLayers[0]?.id || '');
  const [cmTrueField, setCmTrueField] = useState<string>('');
  const [cmPredField, setCmPredField] = useState<string>('');
  const [cmRasterPredId, setCmRasterPredId] = useState<string>('');
  const [cmResult, setCmResult] = useState<ConfusionAccuracyResult | null>(null);
  const [busyCm, setBusyCm] = useState(false);

  // Tab 2: Spatial Block CV & Moran's I
  const vectorLayers = useMemo(() => layers.filter((l) => l.layerType === 'vector'), [layers]);
  const [cvLayerId, setCvLayerId] = useState<string>(vectorLayers[0]?.id || '');
  const [cvTargetField, setCvTargetField] = useState<string>('');
  const [cvModel, setCvModel] = useState<'rf' | 'gbr' | 'ridge'>('rf');
  const [cvFolds, setCvFolds] = useState(5);
  const [cvGrid, setCvGrid] = useState(4);
  const [cvResult, setCvResult] = useState<SpatialCvResult | null>(null);
  const [busyCv, setBusyCv] = useState(false);

  // Tab 3: Reproducibility Bundle
  const [expTitle, setExpTitle] = useState('SCI_Remote_Sensing_Study');
  const [randomSeed, setRandomSeed] = useState(42);
  const [expNotes, setExpNotes] = useState('');
  const [reproResult, setReproResult] = useState<{
    filename: string;
    sizeBytes: number;
    methodsDraftZh: string;
    methodsDraftEn: string;
  } | null>(null);
  const [busyRepro, setBusyRepro] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  React.useEffect(()=>{setCmResult(null)},[cmLayerId,cmTrueField,cmPredField,cmRasterPredId]);
  React.useEffect(()=>{setCvResult(null)},[cvLayerId,cvTargetField,cvFolds,cvGrid,cvModel]);
  if (!open) return null;

  const activeCmLayer = vectorOrTableLayers.find((l) => l.id === cmLayerId) || vectorOrTableLayers[0] || null;
  const activeCvLayer = vectorLayers.find((l) => l.id === cvLayerId) || vectorLayers[0] || null;

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1800);
  };

  const runConfusion = async () => {
    if((!activeCmLayer||!cmTrueField||(!cmPredField&&!cmRasterPredId))){
      setMsg('请选择真实标签字段和预测字段或分类栅格。');return
    }
    setCmResult(null);
    setBusyCm(true);
    setMsg(null);
    try {
      const res = await computeConfusionAccuracyApi(
        {
              layerId: activeCmLayer.id,
              trueField: cmTrueField || activeCmLayer.columns[0],
              predField: cmRasterPredId ? '' : cmPredField || activeCmLayer.columns[1] || activeCmLayer.columns[0],
              rasterPredLayerId: cmRasterPredId || undefined,
            }
      );
      setCmResult(res);
    } catch (err) {
      setMsg(String(err));
    } finally {
      setBusyCm(false);
    }
  };

  const runSpatialCv = async () => {
    if((!activeCvLayer||!cvTargetField)){setMsg('请先选择目标字段。');return}
    setCvResult(null);
    setBusyCv(true);
    setMsg(null);
    try {
      const res = await computeSpatialCvApi(
        {
              layerId: activeCvLayer.id,
              targetField: cvTargetField || (activeCvLayer.numericColumns || [])[(activeCvLayer.numericColumns || []).length - 1],
              kFolds: cvFolds,
              blockGrid: cvGrid,
              modelType: cvModel,
            }
      );
      setCvResult(res);
    } catch (err) {
      setMsg(String(err));
    } finally {
      setBusyCv(false);
    }
  };

  const runReproBundle = async () => {
    setBusyRepro(true);
    setMsg(null);
    try {
      const res = await exportReproBundleApi({
        title: expTitle,
        randomSeed,
        accuracySummary: cmResult ? { oa: cmResult.oa, kappa: cmResult.kappa, macroF1: cmResult.macroF1, totalSamples: cmResult.totalSamples } : {},
        spatialCvSummary: cvResult ? { randomCv: cvResult.randomCv, spatialCv: cvResult.spatialCv, moran: cvResult.moran, leakageGapR2: cvResult.leakageGapR2 } : {},
        scriptCode: activeCode || '# Monster hero RS Workbench Reproducible Script\n',
        notes: expNotes,
      });
      setReproResult({
        filename: res.filename,
        sizeBytes: res.sizeBytes,
        methodsDraftZh: res.methodsDraftZh,
        methodsDraftEn: res.methodsDraftEn,
      });
      // Trigger direct ZIP download
      const bin = atob(res.base64Zip);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
      setMsg(isZh ? `已生成并下载论文复现材料包：${res.filename}` : `Exported bundle ${res.filename}`);
    } catch (err) {
      setMsg(String(err));
    } finally {
      setBusyRepro(false);
    }
  };

  const exportConfusionPng = () => {
    if (!cmResult) return;
    const n = cmResult.labels.length;
    const cell = 64;
    const padL = 110;
    const padT = 84;
    const w = padL + n * cell + 40;
    const h = padT + n * cell + 60;
    const canvas = document.createElement('canvas');
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(2, 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 15px "Times New Roman", SimSun, Arial';
    ctx.textAlign = 'center';
    ctx.fillText(`Confusion Matrix (OA=${cmResult.oa}%, κ=${cmResult.kappa})`, w / 2, 28);
    const maxV = Math.max(1, ...cmResult.matrix.flat());
    for (let r = 0; r < n; r++) {
      ctx.fillStyle = '#0F172A';
      ctx.font = '600 11px "Times New Roman", SimSun, Arial';
      ctx.textAlign = 'right';
      ctx.fillText(cmResult.labels[r], padL - 10, padT + r * cell + cell / 2 + 4);
      ctx.textAlign = 'center';
      ctx.fillText(cmResult.labels[r], padL + r * cell + cell / 2, padT - 12);
      for (let c = 0; c < n; c++) {
        const val = cmResult.matrix[r][c];
        const ratio = val / maxV;
        ctx.fillStyle = r === c ? `rgba(14,165,233,${0.12 + ratio * 0.72})` : `rgba(244,63,94,${ratio * 0.45})`;
        ctx.fillRect(padL + c * cell, padT + r * cell, cell, cell);
        ctx.strokeStyle = '#CBD5E1';
        ctx.strokeRect(padL + c * cell, padT + r * cell, cell, cell);
        ctx.fillStyle = ratio > 0.55 && r === c ? '#FFFFFF' : '#0F172A';
        ctx.font = `${r === c ? 700 : 500} 13px "Times New Roman", Arial`;
        ctx.fillText(String(val), padL + c * cell + cell / 2, padT + r * cell + cell / 2 + 5);
      }
    }
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `confusion-matrix-300dpi-${Date.now()}.png`;
    a.click();
  };

  return (
    <div className="rs-modal-backdrop" onClick={onClose}>
      <div className="rs-modal-shell rs-accuracy-modal" onClick={(e) => e.stopPropagation()}>
        <div className="rs-modal-header">
          <div className="rs-panel-title">
            <span className="carto-brand-gem">
              <ShieldCheck size={14} />
            </span>
            <span>{isZh ? '科研精度验证 · 空间防泄露诊断 & 复现材料包' : 'Scientific Accuracy, Spatial CV & Reproducibility Lab'}</span>
            <span className="carto-pro-pill">SCI Validation</span>
          </div>
          <div className="carto-ribbon-tab-list">
            <button type="button" className={`carto-ribbon-tab ${tab === 'confusion' ? 'active' : ''}`} onClick={() => setTab('confusion')}>
              <Grid3X3 size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
              {isZh ? '混淆矩阵与精度' : 'Confusion Matrix'}
            </button>
            <button type="button" className={`carto-ribbon-tab ${tab === 'spatial_cv' ? 'active' : ''}`} onClick={() => setTab('spatial_cv')}>
              <ShieldCheck size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
              {isZh ? 'Spatial CV & Moran’s I' : 'Spatial Block CV'}
            </button>
            <button type="button" className={`carto-ribbon-tab ${tab === 'repro' ? 'active' : ''}`} onClick={() => setTab('repro')}>
              <PackageCheck size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
              {isZh ? '论文复现包 (.zip)' : 'Repro Bundle'}
            </button>
          </div>
          <button type="button" className="rs-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="rs-accuracy-body">
          {msg && (
            <div className="rs-status-note" style={{ marginBottom: 10 }}>
              <Sparkles size={12} color="#38BDF8" />
              <span>{msg}</span>
            </div>
          )}

          {/* TAB 1: CONFUSION MATRIX & CLASSIFICATION ACCURACY */}
          {tab === 'confusion' && (
            <div className="rs-lab-col">
              <div className="rs-lab-toolbar">
                {vectorOrTableLayers.length > 0 && (
                  <>
                    <select className="rs-select-xs" value={cmLayerId || activeCmLayer?.id || ''} onChange={e=>{setCmLayerId(e.target.value);setCmTrueField('');setCmPredField('');setCmRasterPredId('')}}>
                      {vectorOrTableLayers.map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                    </select>
                    <select className="rs-select-xs" value={cmTrueField} onChange={(e) => setCmTrueField(e.target.value)}>
                      <option value="">{isZh ? '真实标签列 (y_true)' : 'True Field'}</option>
                      {(activeCmLayer?.columns || []).map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    <select className="rs-select-xs" disabled={!!cmRasterPredId} value={cmPredField} onChange={(e) => setCmPredField(e.target.value)}>
                      <option value="">{isZh ? '预测标签列 (y_pred)' : 'Pred Field'}</option>
                      {(activeCmLayer?.columns || []).map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    {activeCmLayer?.layerType==="vector"&&rasterLayers.length > 0 && (
                      <select className="rs-select-xs" value={cmRasterPredId} onChange={(e) => setCmRasterPredId(e.target.value)}>
                        <option value="">{isZh ? '或选预测分类栅格…' : 'Or Raster Pred…'}</option>
                        {rasterLayers.map((r) => (
                          <option key={r.id} value={r.id}>{r.name}</option>
                        ))}
                      </select>
                    )}
                    <button type="button" className="carto-mini-btn primary" disabled={busyCm} onClick={() => void runConfusion()}>
                      <Play size={11} /> {busyCm ? '…' : isZh ? '计算精度' : 'Evaluate'}
                    </button>
                  </>
                )}
              </div>

              {cmResult ? (
                <>
                  <div className="rs-metric-grid-4">
                    <div className="rs-metric-card"><small>总体精度 (OA)</small><strong>{cmResult.oa}%</strong></div>
                    <div className="rs-metric-card"><small>Cohen&apos;s Kappa (κ)</small><strong>{cmResult.kappa}</strong></div>
                    <div className="rs-metric-card"><small>Macro-F1</small><strong>{cmResult.macroF1}%</strong></div>
                    <div className="rs-metric-card"><small>Weighted-F1</small><strong>{cmResult.weightedF1}%</strong></div>
                  </div>

                  <div className="rs-cm-split">
                    <div className="rs-section-card">
                      <div className="rs-section-row">
                        <span className="rs-label">{isZh ? `混淆矩阵热力图 (${cmResult.sourceDesc})` : 'Confusion Matrix Heatmap'}</span>
                        <button type="button" className="rs-btn-xs" onClick={exportConfusionPng}>
                          <Download size={11} /> {isZh ? '导出 300 DPI PNG' : 'Export PNG'}
                        </button>
                      </div>
                      <div className="rs-jm-table-wrap">
                        <table className="rs-jm-table large">
                          <thead>
                            <tr>
                              <th>{isZh ? '真 \\ 预' : 'T \\ P'}</th>
                              {cmResult.labels.map((lb) => (
                                <th key={lb}>{lb}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {(() => {
                              const maxV = Math.max(1, ...cmResult.matrix.flat());
                              return cmResult.matrix.map((row, ri) => (
                                <tr key={ri}>
                                  <th>{cmResult.labels[ri]}</th>
                                  {row.map((val, ci) => {
                                    const ratio = val / maxV;
                                    return (
                                      <td
                                        key={ci}
                                        style={{
                                          background:
                                            ri === ci
                                              ? `rgba(14,165,233,${0.14 + ratio * 0.56})`
                                              : val > 0
                                              ? `rgba(244,63,94,${0.08 + ratio * 0.35})`
                                              : 'transparent',
                                          fontWeight: ri === ci ? 700 : 400,
                                        }}
                                      >
                                        {val}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ));
                            })()}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="rs-section-card">
                      <div className="rs-section-row">
                        <span className="rs-label">{isZh ? '逐类别精度指标 (PA / UA / F1)' : 'Per-Class Metrics'}</span>
                        <div style={{ display: 'flex', gap: 5 }}>
                          <button type="button" className="rs-btn-xs" onClick={() => copyText('latex', cmResult.latexTable)}>
                            {copiedKey === 'latex' ? <Check size={11} /> : <Copy size={11} />} LaTeX 三线表
                          </button>
                          <button type="button" className="rs-btn-xs" onClick={() => copyText('md', cmResult.markdownTable)}>
                            {copiedKey === 'md' ? <Check size={11} /> : <Copy size={11} />} Markdown
                          </button>
                        </div>
                      </div>
                      <div className="rs-jm-table-wrap">
                        <table className="rs-jm-table large">
                          <thead>
                            <tr>
                              <th>{isZh ? '类别' : 'Class'}</th>
                              <th>N</th>
                              <th>PA (%)</th>
                              <th>UA (%)</th>
                              <th>F1 (%)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {cmResult.perClass.map((c) => (
                              <tr key={c.label}>
                                <th>{c.label}</th>
                                <td>{c.support}</td>
                                <td>{c.pa.toFixed(1)}</td>
                                <td>{c.ua.toFixed(1)}</td>
                                <td style={{ color: '#38BDF8', fontWeight: 700 }}>{c.f1.toFixed(1)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="rs-empty-state">
                  <Grid3X3 size={34} color="rgba(56,189,248,0.45)" />
                  <div>{isZh ? '选择图层字段后计算混淆矩阵' : 'Evaluate classification accuracy & export LaTeX three-line table'}</div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: SPATIAL BLOCK CV & RESIDUAL MORAN'S I */}
          {tab === 'spatial_cv' && (
            <div className="rs-lab-col">
              <div className="rs-lab-toolbar">
                {vectorLayers.length > 0 && (
                  <>
                    <select className="rs-select-xs" value={cvLayerId || activeCvLayer?.id || ''} onChange={e=>{setCvLayerId(e.target.value);setCvTargetField('')}}>
                      {vectorLayers.map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                    </select>
                    <select className="rs-select-xs" value={cvTargetField} onChange={(e) => setCvTargetField(e.target.value)}>
                      <option value="">{isZh ? '因变量 (Target)' : 'Target Field'}</option>
                      {(activeCvLayer?.numericColumns || []).map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </>
                )}
                <select className="rs-select-xs" value={cvModel} onChange={(e) => setCvModel(e.target.value as 'rf' | 'gbr' | 'ridge')}>
                  <option value="rf">Random Forest</option>
                  <option value="gbr">Gradient Boosting</option>
                  <option value="ridge">Ridge Regression</option>
                </select>
                <select className="rs-select-xs" value={cvFolds} onChange={(e) => setCvFolds(Number(e.target.value))}>
                  {[3, 5, 8, 10].map((k) => (
                    <option key={k} value={k}>{k}-Fold CV</option>
                  ))}
                </select>
                <select className="rs-select-xs" value={cvGrid} onChange={(e) => setCvGrid(Number(e.target.value))}>
                  {[3, 4, 5, 6].map((g) => (
                    <option key={g} value={g}>{g}×{g} 空间分块</option>
                  ))}
                </select>
                {vectorLayers.length > 0 && (
                  <button type="button" className="carto-mini-btn primary" disabled={busyCv} onClick={() => void runSpatialCv()}>
                    <Play size={11} /> {busyCv ? '…' : isZh ? '运行防泄露诊断' : 'Run Diagnostic'}
                  </button>
                )}
              </div>

              {cvResult ? (
                <>
                  <div className={`rs-verdict-banner risk-${cvResult.riskLevel}`}>
                    <AlertTriangle size={15} />
                    <div>
                      <strong>{cvResult.sourceDesc}</strong>
                      <p>{cvResult.verdict}</p>
                    </div>
                  </div>

                  <div className="rs-metric-grid-4">
                    <div className="rs-metric-card"><small>随机 {cvResult.kFolds}-Fold R²</small><strong>{cvResult.randomCv.r2}</strong></div>
                    <div className="rs-metric-card"><small>空间分块 Spatial CV R²</small><strong style={{ color: '#38BDF8' }}>{cvResult.spatialCv.r2}</strong></div>
                    <div className="rs-metric-card">
                      <small>空间泄露虚高 ΔR²</small>
                      <strong style={{ color: cvResult.leakageGapR2 >= 0.08 ? '#FB7185' : '#FBBF24' }}>+{cvResult.leakageGapR2}</strong>
                    </div>
                    <div className="rs-metric-card">
                      <small>残差 Global Moran&apos;s I</small>
                      <strong>{cvResult.moran.I} <em style={{ fontSize: 10, fontStyle: 'normal', opacity: 0.7 }}>(p={cvResult.moran.pValue})</em></strong>
                    </div>
                  </div>

                  <div className="rs-cm-split">
                    <div className="rs-section-card">
                      <div className="rs-label">{isZh ? 'Random K-Fold vs Spatial Block CV 逐折 R² 对比' : 'Random vs Spatial Block Fold R²'}</div>
                      <svg width="100%" height="170" viewBox="0 0 320 170">
                        <line x1="34" y1="14" x2="34" y2="142" stroke="#64748B" strokeWidth="1" />
                        <line x1="34" y1="142" x2="306" y2="142" stroke="#64748B" strokeWidth="1" />
                        {cvResult.spatialCv.folds.map((sf, i) => {
                          const rf = cvResult.randomCv.folds[i];
                          const gx = 48 + i * (250 / Math.max(1, cvResult.spatialCv.folds.length));
                          const rh = Math.max(4, Math.min(120, Math.max(0, rf?.r2 ?? 0) * 120));
                          const sh = Math.max(4, Math.min(120, Math.max(0, sf.r2) * 120));
                          return (
                            <g key={sf.fold}>
                              <rect x={gx} y={142 - rh} width="14" height={rh} rx="2" fill="#94A3B8" opacity="0.65" />
                              <rect x={gx + 17} y={142 - sh} width="14" height={sh} rx="2" fill="#38BDF8" />
                              <text x={gx + 15} y="156" textAnchor="middle" fontSize="9.5" fill="#94A3B8">F{sf.fold}</text>
                            </g>
                          );
                        })}
                        <rect x="148" y="8" width="9" height="9" rx="2" fill="#94A3B8" />
                        <text x="161" y="16" fontSize="9.5" fill="#CBD5E1">Random CV</text>
                        <rect x="226" y="8" width="9" height="9" rx="2" fill="#38BDF8" />
                        <text x="239" y="16" fontSize="9.5" fill="#CBD5E1">Spatial Block</text>
                      </svg>
                    </div>

                    <div className="rs-section-card">
                      <div className="rs-label">
                        {isZh ? `残差 Moran's I 散点图 (I = ${cvResult.moran.I}, Z = ${cvResult.moran.zScore})` : 'Residual Moran Scatterplot'}
                      </div>
                      <svg width="100%" height="170" viewBox="0 0 280 170">
                        <line x1="140" y1="12" x2="140" y2="156" stroke="rgba(148,163,184,0.45)" strokeDasharray="3 2" />
                        <line x1="18" y1="84" x2="262" y2="84" stroke="rgba(148,163,184,0.45)" strokeDasharray="3 2" />
                        <text x="246" y="24" fontSize="9" fill="#94A3B8">HH</text>
                        <text x="24" y="24" fontSize="9" fill="#94A3B8">LH</text>
                        <text x="24" y="152" fontSize="9" fill="#94A3B8">LL</text>
                        <text x="246" y="152" fontSize="9" fill="#94A3B8">HL</text>
                        {cvResult.moran.points.map((pt, i) => {
                          const cx = Math.max(22, Math.min(258, 140 + pt.x * 36));
                          const cy = Math.max(16, Math.min(152, 84 - pt.y * 36));
                          return <circle key={i} cx={cx} cy={cy} r="2.6" fill="#38BDF8" opacity="0.72" />;
                        })}
                        {/* Slope line = Moran's I */}
                        <line
                          x1={140 - 95}
                          y1={84 + 95 * cvResult.moran.I}
                          x2={140 + 95}
                          y2={84 - 95 * cvResult.moran.I}
                          stroke="#FB7185"
                          strokeWidth="1.8"
                        />
                      </svg>
                    </div>
                  </div>
                </>
              ) : (
                <div className="rs-empty-state">
                  <ShieldCheck size={34} color="rgba(56,189,248,0.45)" />
                  <div>{isZh ? '一键对比「随机交叉验证」与「空间分块交叉验证」，揪出空间自相关泄露' : 'Detect spatial autocorrelation leakage with Spatial Block CV & Moran’s I'}</div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: ONE-CLICK REPRODUCIBILITY BUNDLE (.ZIP) */}
          {tab === 'repro' && (
            <div className="rs-lab-col">
              <div className="rs-cm-split">
                <div className="rs-section-card">
                  <div className="rs-label">{isZh ? 'SCI 论文复现材料包配置' : 'Reproducibility Bundle Config'}</div>
                  <label className="carto-field">
                    <span>{isZh ? '实验名称' : 'Experiment Title'}</span>
                    <input className="carto-input" value={expTitle} onChange={(e) => setExpTitle(e.target.value)} />
                  </label>
                  <label className="carto-field">
                    <span>{isZh ? '全局随机种子 (Random Seed)' : 'Random Seed'}</span>
                    <input type="number" className="carto-input" value={randomSeed} onChange={(e) => setRandomSeed(Number(e.target.value))} />
                  </label>
                  <label className="carto-field">
                    <span>{isZh ? '实验备注 / 数据来源说明' : 'Experiment Notes'}</span>
                    <textarea
                      className="carto-input"
                      style={{ height: 74, padding: 8, resize: 'vertical' }}
                      value={expNotes}
                      onChange={(e) => setExpNotes(e.target.value)}
                      placeholder={isZh ? '记录研究区时间范围、预处理步骤、审稿人回应要点…' : 'Document dataset sources, preprocessing, reviewer notes…'}
                    />
                  </label>
                  <button type="button" className="rs-primary-full" disabled={busyRepro} onClick={() => void runReproBundle()}>
                    <FileArchive size={14} />
                    <span>{busyRepro ? (isZh ? '正在打包 .zip…' : 'Packaging…') : isZh ? '一键导出论文复现包 (.zip) 并生成 Methods 草稿' : 'Export Reproducibility Bundle (.zip)'}</span>
                  </button>
                </div>

                <div className="rs-section-card">
                  <div className="rs-label">{isZh ? '自动生成的论文 Methods 段落草稿' : 'Auto-Generated Methods Draft'}</div>
                  {reproResult ? (
                    <div className="rs-methods-drafts">
                      <div className="rs-draft-block">
                        <div className="rs-section-row">
                          <small>{isZh ? '中文核心期刊 Methods 草稿' : 'Chinese Draft'}</small>
                          <button type="button" className="rs-btn-xs" onClick={() => copyText('zh', reproResult.methodsDraftZh)}>
                            {copiedKey === 'zh' ? <Check size={10} /> : <Copy size={10} />} {isZh ? '复制' : 'Copy'}
                          </button>
                        </div>
                        <p>{reproResult.methodsDraftZh}</p>
                      </div>
                      <div className="rs-draft-block">
                        <div className="rs-section-row">
                          <small>SCI English Methods Draft</small>
                          <button type="button" className="rs-btn-xs" onClick={() => copyText('en', reproResult.methodsDraftEn)}>
                            {copiedKey === 'en' ? <Check size={10} /> : <Copy size={10} />} {isZh ? 'Copy' : 'Copy'}
                          </button>
                        </div>
                        <p>{reproResult.methodsDraftEn}</p>
                      </div>
                    </div>
                  ) : (
                    <div className="rs-empty-state" style={{ padding: 26 }}>
                      <PackageCheck size={28} color="rgba(56,189,248,0.45)" />
                      <small>
                        {isZh
                          ? '复现包自动包含：experiment_manifest.json（图层/参数/精度指标）、pipeline.py（可运行脚本）、requirements_snapshot.txt（Python 依赖版本快照）以及中英文 Methods 草稿。'
                          : 'Bundle includes manifest JSON, runnable Python script, package versions lock, and Methods draft.'}
                      </small>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
