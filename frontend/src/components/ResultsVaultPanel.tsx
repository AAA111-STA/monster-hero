import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  BarChart3,
  Box,
  CheckSquare,
  Code2,
  Download,
  Eye,
  FileSpreadsheet,
  Layers,
  MapPin,
  Pencil,
  RefreshCw,
  Search,
  Square,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteVaultItemApi,
  exportVaultZipApi,
  getVaultItemDetailApi,
  listVaultItemsApi,
  loadVaultItemToMapApi,
  triggerBase64Download,
  updateVaultItemApi,
} from '../api';
import type { GeoLayer, VaultItem, VaultItemDetail } from '../types';
import type { UiLocale } from '../i18n';

interface ResultsVaultPanelProps {
  locale: UiLocale;
  refreshSignal: number;
  onLayersUpdated: (layers: GeoLayer[]) => void;
  onOpenCode: (code: string, title?: string) => void;
  onRunCode: (code: string) => void;
  onNotify?: (msg: string) => void;
}

const CATEGORIES: Array<{ id: string; zh: string; en: string; color: string }> = [
  { id: 'all', zh: '全部', en: 'All', color: '#64748B' },
  { id: 'rs_classify', zh: '遥感分类', en: 'LULC/LCZ', color: '#10B981' },
  { id: 'rs_segment', zh: '语义分割', en: 'Seg/Obj', color: '#8B5CF6' },
  { id: 'rs_index', zh: '遥感指数', en: 'Indices', color: '#06B6D4' },
  { id: 'fishnet', zh: '渔网表', en: 'Fishnet', color: '#F59E0B' },
  { id: 'ml_shap', zh: 'ML+SHAP', en: 'ML+SHAP', color: '#3B82F6' },
  { id: '3d_render', zh: '三维图', en: '3D Map', color: '#F97316' },
  { id: 'blender', zh: 'Blender', en: 'Blender', color: '#EA580C' },
  { id: 'figure', zh: '科研图表', en: 'Figures', color: '#EC4899' },
];

function formatBytes(n: number): string {
  if (!n || n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export const ResultsVaultPanel: React.FC<ResultsVaultPanelProps> = ({
  locale,
  refreshSignal,
  onLayersUpdated,
  onOpenCode,
  onRunCode,
  onNotify,
}) => {
  const isZh = locale === 'zh';
  const [items, setItems] = useState<VaultItem[]>([]);
  const [category, setCategory] = useState<string>('all');
  const [query, setQuery] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  const [detail, setDetail] = useState<VaultItemDetail | null>(null);
  const [detailTab, setDetailTab] = useState<'preview' | 'code' | 'metrics'>('preview');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listVaultItemsApi(category, query);
      setItems(list);
    } catch {
      // keep existing items on transient failure
    } finally {
      setLoading(false);
    }
  }, [category, query]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleLoadToMap = async (item: VaultItem) => {
    setBusyId(item.id);
    try {
      const res = await loadVaultItemToMapApi(item.id);
      onLayersUpdated(res.layers);
      onNotify?.(isZh ? `已从结果仓库加载图层：${res.layer.name}` : `Loaded from Vault: ${res.layer.name}`);
    } catch (e) {
      onNotify?.(String(e instanceof Error ? e.message : e));
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenCode = async (item: VaultItem) => {
    setBusyId(item.id);
    try {
      const d = await getVaultItemDetailApi(item.id);
      if (d.sourceCode) {
        onOpenCode(d.sourceCode, `${d.id}_reproduce.py`);
        onNotify?.(isZh ? `已打开完整可复现源码：${d.title}` : `Opened reproducible code: ${d.title}`);
      } else {
        onNotify?.(isZh ? '该条目未附带源码脚本' : 'No source script attached');
      }
    } catch (e) {
      onNotify?.(String(e instanceof Error ? e.message : e));
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenDetail = async (item: VaultItem) => {
    setBusyId(item.id);
    try {
      const d = await getVaultItemDetailApi(item.id);
      setDetail(d);
      setDetailTab(d.previewUrl || d.tablePreview ? 'preview' : d.sourceCode ? 'code' : 'metrics');
    } catch (e) {
      onNotify?.(String(e instanceof Error ? e.message : e));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleStar = async (item: VaultItem) => {
    try {
      await updateVaultItemApi({ id: item.id, starred: !item.starred });
      await load();
    } catch {}
  };

  const handleSaveRename = async (id: string) => {
    if (!editTitle.trim()) {
      setEditingId(null);
      return;
    }
    try {
      await updateVaultItemApi({ id, title: editTitle.trim() });
      setEditingId(null);
      await load();
    } catch {}
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteVaultItemApi(id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (detail?.id === id) setDetail(null);
      await load();
    } catch {}
  };

  const handleExportZip = async (ids?: string[]) => {
    const targetIds = ids && ids.length > 0 ? ids : Array.from(selectedIds);
    setExporting(true);
    try {
      const res = await exportVaultZipApi(targetIds);
      triggerBase64Download(res.filename, res.mime, res.contentBase64);
      onNotify?.(isZh ? `已打包导出 ${res.count} 项科研成果 (${res.filename})` : `Exported ${res.count} items (${res.filename})`);
    } catch (e) {
      onNotify?.(String(e instanceof Error ? e.message : e));
    } finally {
      setExporting(false);
    }
  };

  const catMeta = (cid: string) => CATEGORIES.find((c) => c.id === cid) || { id: cid, zh: cid, en: cid, color: '#64748B' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--bg-sidebar)' }}>
      {/* Top Toolbar */}
      <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
            <Archive size={13} color="#3B82F6" />
            <span>{isZh ? '结果仓库' : 'Results Vault'}</span>
            <span className="pill-count">{items.length}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              className="btn-xs"
              disabled={exporting || items.length === 0}
              onClick={() => void handleExportZip()}
              title={isZh ? '打包导出选中项（含数据、图表、指标与完整源码 ZIP）' : 'Export selected bundle as ZIP'}
            >
              <Download size={11} />
              <span>{selectedIds.size > 0 ? `${isZh ? '打包' : 'ZIP'} (${selectedIds.size})` : isZh ? '导出ZIP' : 'ZIP'}</span>
            </button>
            <button className="icon-btn" onClick={() => void load()} title={isZh ? '刷新仓库' : 'Refresh'}>
              <RefreshCw size={12} className={loading ? 'spin' : ''} />
            </button>
          </div>
        </div>

        {/* Search */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, background: 'var(--bg-input)', border: '1px solid var(--border)', borderRadius: 5, padding: '3px 7px' }}>
          <Search size={12} color="var(--text-muted)" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isZh ? '检索分类结果、图表、模型、源码...' : 'Search results, figures, code...'}
            style={{ flex: 1, background: 'transparent', border: 'none', color: 'var(--text)', fontSize: 11.5, outline: 'none' }}
          />
          {query && (
            <button className="icon-btn" style={{ width: 16, height: 16 }} onClick={() => setQuery('')}>
              <X size={10} />
            </button>
          )}
        </div>

        {/* Category Filter Chips */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {CATEGORIES.map((c) => {
            const active = category === c.id;
            return (
              <button
                key={c.id}
                onClick={() => setCategory(c.id)}
                style={{
                  fontSize: 10.5,
                  padding: '2px 7px',
                  borderRadius: 4,
                  border: `1px solid ${active ? c.color : 'var(--border)'}`,
                  background: active ? `${c.color}22` : 'transparent',
                  color: active ? c.color : 'var(--text-muted)',
                  cursor: 'pointer',
                  fontWeight: active ? 600 : 400,
                }}
              >
                {isZh ? c.zh : c.en}
              </button>
            );
          })}
        </div>
      </div>

      {/* Results List */}
      <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {items.length === 0 ? (
          <div style={{ padding: '28px 14px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12, lineHeight: 1.7 }}>
            <Archive size={26} style={{ opacity: 0.35, marginBottom: 8 }} />
            <div>{isZh ? '暂无已归档的分析成果' : 'No archived analysis results yet'}</div>
            <div style={{ fontSize: 11, opacity: 0.75, marginTop: 4 }}>
              {isZh
                ? '运行遥感分类、语义分割、渔网提取、ML+SHAP、三维制图或 Blender 渲染后，所有成果与完整源码会自动沉淀到此仓库。'
                : 'RS classifications, segmentation masks, fishnets, ML+SHAP models, 3D renders, and scripts are auto-archived here.'}
            </div>
          </div>
        ) : (
          items.map((it) => {
            const cm = catMeta(it.category);
            const checked = selectedIds.has(it.id);
            const canMap = Boolean(it.layerType === 'raster' || it.layerType === 'vector' || /\.(tif|tiff|geojson|shp|gpkg)$/i.test(it.filePath || ''));
            return (
              <div
                key={it.id}
                style={{
                  border: `1px solid ${checked ? '#3B82F6' : 'var(--border)'}`,
                  borderRadius: 7,
                  background: 'var(--bg-elevated)',
                  padding: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                  <button
                    className="icon-btn"
                    style={{ width: 18, height: 18, marginTop: 1 }}
                    onClick={() => toggleSelect(it.id)}
                    title={isZh ? '勾选以批量打包' : 'Select for ZIP export'}
                  >
                    {checked ? <CheckSquare size={13} color="#3B82F6" /> : <Square size={13} color="var(--text-muted)" />}
                  </button>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {editingId === it.id ? (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <input
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSaveRename(it.id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          autoFocus
                          style={{ flex: 1, fontSize: 11.5, background: 'var(--bg-input)', color: 'var(--text)', border: '1px solid #3B82F6', borderRadius: 4, padding: '2px 5px' }}
                        />
                        <button className="btn-xs" onClick={() => void handleSaveRename(it.id)}>OK</button>
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.title}>
                        {it.title}
                      </div>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 3, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 3, background: `${cm.color}22`, color: cm.color, fontWeight: 600 }}>
                        {isZh ? cm.zh : cm.en}
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{it.createdAt.slice(5, 16)}</span>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{formatBytes(it.sizeBytes)}</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <button className="icon-btn" style={{ width: 20, height: 20 }} onClick={() => void handleToggleStar(it)} title={isZh ? '星标收藏' : 'Star'}>
                      <Star size={11} fill={it.starred ? '#F59E0B' : 'none'} color={it.starred ? '#F59E0B' : 'var(--text-muted)'} />
                    </button>
                    <button
                      className="icon-btn"
                      style={{ width: 20, height: 20 }}
                      onClick={() => {
                        setEditingId(it.id);
                        setEditTitle(it.title);
                      }}
                      title={isZh ? '重命名' : 'Rename'}
                    >
                      <Pencil size={11} />
                    </button>
                    <button className="icon-btn" style={{ width: 20, height: 20 }} onClick={() => void handleDelete(it.id)} title={isZh ? '删除' : 'Delete'}>
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>

                {it.summary && (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.45, paddingLeft: 24 }}>
                    {it.summary}
                  </div>
                )}

                {it.previewUrl && (
                  <div
                    onClick={() => void handleOpenDetail(it)}
                    style={{
                      marginLeft: 24,
                      borderRadius: 5,
                      overflow: 'hidden',
                      border: '1px solid var(--border-subtle)',
                      cursor: 'pointer',
                      maxHeight: 108,
                      background: '#0F172A',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <img src={it.previewUrl} alt={it.title} style={{ width: '100%', maxHeight: 108, objectFit: 'contain' }} />
                  </div>
                )}

                {/* Action Strip */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, paddingLeft: 24, flexWrap: 'wrap' }}>
                  {canMap && (
                    <button className="btn-xs" disabled={busyId === it.id} onClick={() => void handleLoadToMap(it)}>
                      <MapPin size={10} />
                      <span>{isZh ? '回图' : 'To Map'}</span>
                    </button>
                  )}
                  {it.hasCode && (
                    <button className="btn-xs" disabled={busyId === it.id} onClick={() => void handleOpenCode(it)}>
                      <Code2 size={10} />
                      <span>{isZh ? '查看源码' : 'Code'}</span>
                    </button>
                  )}
                  <button className="btn-xs" disabled={busyId === it.id} onClick={() => void handleOpenDetail(it)}>
                    <Eye size={10} />
                    <span>{isZh ? '详情' : 'Inspect'}</span>
                  </button>
                  <button className="btn-xs" disabled={exporting} onClick={() => void handleExportZip([it.id])}>
                    <Download size={10} />
                    <span>ZIP</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Rich Inspection Modal */}
      {detail && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2,6,23,0.72)',
            zIndex: 1300,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
          onClick={() => setDetail(null)}
        >
          <div
            style={{
              width: 'min(920px, 92vw)',
              maxHeight: '86vh',
              background: 'var(--bg-sidebar)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 24px 64px rgba(0,0,0,0.55)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>{detail.title}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{detail.summary} · {detail.createdAt}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {detail.sourceCode && (
                  <>
                    <button
                      className="btn-xs"
                      onClick={() => {
                        onOpenCode(detail.sourceCode, `${detail.id}_reproduce.py`);
                        setDetail(null);
                      }}
                    >
                      <Code2 size={11} />
                      <span>{isZh ? '在编辑器打开' : 'Open in Editor'}</span>
                    </button>
                    <button
                      className="btn-primary-xs"
                      onClick={() => {
                        onOpenCode(detail.sourceCode, `${detail.id}_reproduce.py`);
                        onRunCode(detail.sourceCode);
                        setDetail(null);
                      }}
                    >
                      <span>{isZh ? '立即复现运行' : 'Reproduce Now'}</span>
                    </button>
                  </>
                )}
                <button className="btn-xs" onClick={() => void handleExportZip([detail.id])}>
                  <Download size={11} />
                  <span>{isZh ? '打包 ZIP' : 'ZIP'}</span>
                </button>
                <button className="icon-btn" onClick={() => setDetail(null)}><X size={14} /></button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 4, padding: '6px 14px', borderBottom: '1px solid var(--border-subtle)' }}>
              {([
                ['preview', isZh ? '结果预览' : 'Preview'],
                ['code', isZh ? '完整可运行源码' : 'Full Runnable Code'],
                ['metrics', isZh ? '量化指标与文件清单' : 'Metrics & Files'],
              ] as const).map(([tid, lbl]) => (
                <button
                  key={tid}
                  onClick={() => setDetailTab(tid)}
                  className={detailTab === tid ? 'btn-primary-xs' : 'btn-xs'}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div style={{ flex: 1, overflow: 'auto', padding: 14 }}>
              {detailTab === 'preview' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {detail.previewUrl && (
                    <div style={{ background: '#0B1120', borderRadius: 8, padding: 10, textAlign: 'center', border: '1px solid var(--border-subtle)' }}>
                      <img src={detail.previewUrl} alt={detail.title} style={{ maxWidth: '100%', maxHeight: 420, objectFit: 'contain' }} />
                    </div>
                  )}
                  {detail.tablePreview && (
                    <div style={{ border: '1px solid var(--border)', borderRadius: 6, overflow: 'auto', maxHeight: 320 }}>
                      <div style={{ padding: '6px 10px', fontSize: 11, fontWeight: 600, background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <FileSpreadsheet size={12} />
                        <span>{isZh ? `数据表预览（共 ${detail.tablePreview.totalRows} 行，展示前 40 行）` : `Table Preview (${detail.tablePreview.totalRows} rows)`}</span>
                      </div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                        <thead>
                          <tr>
                            {detail.tablePreview.columns.map((c) => (
                              <th key={c} style={{ textAlign: 'left', padding: '5px 8px', borderBottom: '1px solid var(--border)', background: 'var(--bg-elevated)', whiteSpace: 'nowrap' }}>{c}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {detail.tablePreview.rows.map((r, i) => (
                            <tr key={i}>
                              {detail.tablePreview!.columns.map((c) => (
                                <td key={c} style={{ padding: '4px 8px', borderBottom: '1px solid var(--border-subtle)', whiteSpace: 'nowrap' }}>{String(r[c] ?? '')}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {!detail.previewUrl && !detail.tablePreview && (
                    <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{isZh ? '该条目为空间矢量/脚本成果，可切换到「完整可运行源码」或「量化指标」查看。' : 'Switch to Code or Metrics tab to inspect.'}</div>
                  )}
                </div>
              )}

              {detailTab === 'code' && (
                <pre
                  style={{
                    margin: 0,
                    padding: 12,
                    borderRadius: 6,
                    background: '#0D1117',
                    color: '#E6EDF3',
                    fontSize: 11.5,
                    lineHeight: 1.55,
                    fontFamily: 'Consolas, Monaco, monospace',
                    overflowX: 'auto',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {detail.sourceCode || (isZh ? '# 该结果条目未附带脚本' : '# No script attached')}
                </pre>
              )}

              {detailTab === 'metrics' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                      <BarChart3 size={13} />
                      <span>{isZh ? '结构化量化指标' : 'Structured Metrics'}</span>
                    </div>
                    <pre style={{ margin: 0, padding: 10, borderRadius: 6, background: '#0D1117', color: '#93C5FD', fontSize: 11, overflow: 'auto', maxHeight: 240 }}>
                      {JSON.stringify(detail.metrics || {}, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                      <Layers size={13} />
                      <span>{isZh ? '落盘文件清单' : 'Stored Files on Disk'}</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {(detail.files || []).map((f) => (
                        <div key={f} style={{ fontSize: 11, fontFamily: 'Consolas, monospace', padding: '4px 8px', borderRadius: 4, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', wordBreak: 'break-all' }}>
                          {f}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
