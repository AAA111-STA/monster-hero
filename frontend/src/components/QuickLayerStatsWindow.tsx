import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  ChevronDown,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Palette,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  exportMhFigureApi,
  getLayerMhAnalyticsApi,
  triggerBase64Download,
  triggerTextDownload,
  type MhLayerAnalyticsResponse,
} from '../api';
import type { UiLocale, UiTheme } from '../i18n';
import type { GeoLayer } from '../types';

interface QuickLayerStatsWindowProps {
  open: boolean;
  locale: UiLocale;
  theme: UiTheme;
  layers: GeoLayer[];
  initialLayerId: string | null;
  zIndex: number;
  onFocus: () => void;
  onClose: () => void;
  onApplyFieldToMap?: (layerId: string, field: string) => void;
  onLocateLayerFeatures?: (layerName: string, objectIds?: number[]) => void;
}

const PREFS_KEY = 'gis_studio_mh_chart_prefs_v1';

interface MhSelectOption {
  value: string;
  label: string;
}

const MhSelect: React.FC<{
  value: string;
  options: MhSelectOption[];
  onChange: (val: string) => void;
  title?: string;
  minWidth?: number;
  maxWidth?: number;
}> = ({ value, options, onChange, title, minWidth, maxWidth }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const active = options.find((o) => o.value === value) || options[0];

  return (
    <div
      ref={wrapRef}
      className={`mh-select-wrap ${menuOpen ? 'open' : ''}`}
      style={{ minWidth, maxWidth }}
    >
      <button
        type="button"
        className="mh-strip-select"
        title={title}
        aria-haspopup="listbox"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((v) => !v)}
      >
        <span className="mh-strip-select-label">{active?.label ?? ''}</span>
        <ChevronDown size={12} className="mh-strip-select-caret" />
      </button>
      {menuOpen && (
        <div className="mh-select-menu" role="listbox">
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                className={`mh-select-opt ${selected ? 'selected' : ''}`}
                onClick={() => {
                  onChange(opt.value);
                  setMenuOpen(false);
                }}
              >
                <span className="mh-select-opt-text">{opt.label}</span>
                {selected && <Check size={12} className="mh-select-opt-check" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const QuickLayerStatsWindow: React.FC<QuickLayerStatsWindowProps> = ({
  open,
  locale,
  theme,
  layers,
  initialLayerId,
  zIndex,
  onFocus,
  onClose,
  onApplyFieldToMap,
  onLocateLayerFeatures,
}) => {
  const isZh = locale === 'zh';
  const [rect, setRect] = useState({ x: 280, y: 44, w: 880, h: 690 });
  const [maximized, setMaximized] = useState(false);
  const dragRef = useRef<{
    mode: 'move' | 'resize';
    sx: number;
    sy: number;
    ox: number;
    oy: number;
    ow: number;
    oh: number;
  } | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [iframeReady, setIframeReady] = useState(false);
  const initialThemeRef = useRef<UiTheme>(theme);
  const themeRef = useRef<UiTheme>(theme);
  themeRef.current = theme;

  const eligibleLayers = useMemo(
    () => layers.filter((l) => l.layerType === 'vector' || l.layerType === 'raster'),
    [layers]
  );

  const [layerId, setLayerId] = useState<string>('');
  const [mode, setMode] = useState<'auto' | 'distribution' | 'correlation' | 'category'>('auto');
  const [field, setField] = useState<string>('');
  const [groupField, setGroupField] = useState<string>('');
  const [band, setBand] = useState<number>(1);
  const [bins, setBins] = useState<number>(20);
  const [dataKind, setDataKind] = useState<'auto' | 'continuous' | 'categorical'>('auto');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<MhLayerAnalyticsResponse | null>(null);
  const lastSpecRef = useRef<Record<string, unknown> | null>(null);

  const postToIframe = (payload: Record<string, unknown>) => {
    try {
      iframeRef.current?.contentWindow?.postMessage({ __mhAnalyticsHost: true, ...payload }, '*');
    } catch {}
  };

  useEffect(() => {
    if (!open) return;
    if (initialLayerId && eligibleLayers.some((l) => l.id === initialLayerId)) {
      setLayerId(initialLayerId);
      setField('');
      setGroupField('');
      setBand(1);
      setMode('auto');
      setDataKind('auto');
    } else if (!layerId || !eligibleLayers.some((l) => l.id === layerId)) {
      setLayerId(eligibleLayers[0]?.id || '');
      setField('');
      setGroupField('');
      setBand(1);
      setMode('auto');
      setDataKind('auto');
    }
  }, [open, initialLayerId, eligibleLayers.length]);

  useEffect(() => {
    if (!open) return;
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const d = dragRef.current;
      if (d.mode === 'move') {
        setRect((r) => ({
          ...r,
          x: Math.max(8, Math.min(window.innerWidth - 220, d.ox + e.clientX - d.sx)),
          y: Math.max(36, Math.min(window.innerHeight - 90, d.oy + e.clientY - d.sy)),
        }));
      } else {
        setRect((r) => ({
          ...r,
          w: Math.max(540, Math.min(window.innerWidth - r.x - 10, d.ow + e.clientX - d.sx)),
          h: Math.max(420, Math.min(window.innerHeight - r.y - 10, d.oh + e.clientY - d.sy)),
        }));
      }
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [open]);

  const fetchSpec = async (override?: {
    lyr?: string;
    mode?: 'auto' | 'distribution' | 'correlation' | 'category';
    fld?: string;
    yFld?: string;
    gFld?: string;
    flds?: string[];
    bnd?: number;
    bns?: number;
    dk?: 'auto' | 'continuous' | 'categorical';
    where?: string;
    replaceCurrent?: boolean;
  }) => {
    const targetId = override?.lyr ?? layerId;
    if (!targetId) {
      setMeta(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await getLayerMhAnalyticsApi(targetId, {
        mode: override?.mode ?? mode,
        field: (override?.fld !== undefined ? override.fld : field) || undefined,
        yField: override?.yFld,
        groupField: (override?.gFld !== undefined ? override.gFld : groupField) || undefined,
        fields: override?.flds,
        band: override?.bnd ?? band,
        bins: override?.bns ?? bins,
        dataKind: override?.dk ?? dataKind,
        where: override?.where,
      });
      setMeta(res);
      if (res.activeField && override?.fld === undefined && !field) {
        setField(res.activeField);
      }
      lastSpecRef.current = res.analyticsSpec;
      postToIframe({
        type: 'load_spec',
        spec: res.analyticsSpec,
        replaceCurrent: override?.replaceCurrent ?? true,
      });
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !layerId) return;
    void fetchSpec({ replaceCurrent: true });
  }, [open, layerId, mode, field, groupField, band, bins, dataKind]);

  // Listen to Monster Hero native iframe messages (ready, locate, reanalyze, copy, save_file, export_figure, save_chart_preferences)
  useEffect(() => {
    if (!open) return;
    const onMsg = async (ev: MessageEvent) => {
      const msg = ev.data;
      if (!msg || !msg.__mhAnalytics) return;

      if (msg.type === 'ready') {
        setIframeReady(true);
        postToIframe({ type: 'set_theme', theme: themeRef.current });
        try {
          const saved = localStorage.getItem(PREFS_KEY);
          if (saved) {
            postToIframe({ type: 'chart_preferences', settings: JSON.parse(saved) });
          }
        } catch {}
        if (lastSpecRef.current) {
          postToIframe({ type: 'load_spec', spec: lastSpecRef.current, replaceCurrent: true });
        }
      } else if (msg.type === 'save_chart_preferences' && msg.settings) {
        try {
          localStorage.setItem(PREFS_KEY, JSON.stringify(msg.settings));
        } catch {}
      } else if (msg.type === 'copy' && typeof msg.text === 'string') {
        try {
          await navigator.clipboard.writeText(msg.text);
        } catch {}
      } else if (msg.type === 'save_file' && typeof msg.content === 'string') {
        const ext = String(msg.ext || 'txt').toLowerCase();
        const mime =
          ext === 'svg'
            ? 'image/svg+xml;charset=utf-8'
            : ext === 'csv'
            ? 'text/csv;charset=utf-8'
            : ext === 'json'
            ? 'application/json;charset=utf-8'
            : 'text/plain;charset=utf-8';
        triggerTextDownload(String(msg.defaultName || `export.${ext}`), msg.content, mime);
      } else if (msg.type === 'export_figure' && msg.svg) {
        try {
          const fmt = (msg.format === 'pdf' || msg.format === 'tiff' ? msg.format : 'png') as 'pdf' | 'png' | 'tiff';
          const out = await exportMhFigureApi({
            format: fmt,
            svg: String(msg.svg),
            widthMm: Number(msg.widthMm || 170),
            heightMm: Number(msg.heightMm || 110),
            dpi: Number(msg.dpi || 600),
            defaultName: String(msg.defaultName || `gis_figure.${fmt}`),
          });
          triggerBase64Download(out.filename, out.mime, out.contentBase64);
          postToIframe({ type: 'export_done', success: true, path: out.filename });
        } catch (err) {
          postToIframe({
            type: 'export_done',
            success: false,
            error: String(err instanceof Error ? err.message : err),
          });
        }
      } else if (msg.type === 'locate') {
        const targetLayer = String(msg.layerName || meta?.layerName || '');
        const oids = Array.isArray(msg.objectIds) ? msg.objectIds.map(Number).filter(Number.isFinite) : undefined;
        if (targetLayer) onLocateLayerFeatures?.(targetLayer, oids);
      } else if (msg.type === 'reanalyze') {
        if (msg.dataKind === 'continuous' || msg.dataKind === 'categorical') {
          setDataKind(msg.dataKind);
          void fetchSpec({ dk: msg.dataKind, replaceCurrent: true });
        } else {
          void fetchSpec({
            mode: 'correlation',
            fld: msg.xField || field,
            yFld: msg.yField,
            flds: Array.isArray(msg.fields) ? msg.fields : undefined,
            where: msg.where || '',
            replaceCurrent: true,
          });
        }
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [open, meta, field, onLocateLayerFeatures]);

  // Ensure iframe receives latest spec and live theme once ready
  useEffect(() => {
    if (iframeReady && lastSpecRef.current) {
      postToIframe({ type: 'load_spec', spec: lastSpecRef.current, replaceCurrent: true });
    }
  }, [iframeReady]);

  useEffect(() => {
    if (!open) {
      setIframeReady(false);
      initialThemeRef.current = theme;
      return;
    }
    if (iframeReady) {
      postToIframe({ type: 'set_theme', theme });
    }
  }, [open, theme, iframeReady]);

  const currentLayer = useMemo(
    () => eligibleLayers.find((l) => l.id === layerId) || null,
    [eligibleLayers, layerId]
  );

  if (!open) return null;

  const isVector = currentLayer?.layerType === 'vector';
  const isRaster = currentLayer?.layerType === 'raster';
  const allFields = meta?.allFields || currentLayer?.columns || [];
  const numericFields = meta?.numericFields || currentLayer?.numericColumns || [];
  const catFields = meta?.categoricalFields || allFields.filter((f) => !numericFields.includes(f));

  const winStyle: React.CSSProperties = maximized
    ? { left: 16, top: 42, width: 'calc(100vw - 32px)', height: 'calc(100vh - 60px)', zIndex }
    : { left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex };

  return (
    <div
      className={`gis-float-win mh-stats-win theme-${theme}`}
      data-theme={theme}
      style={winStyle}
      onMouseDown={onFocus}
    >
      {/* Window Titlebar (Auto-Adaptive Dark/Light Theme Matching GIS Studio) */}
      <div
        className="mh-win-header"
        onMouseDown={(e) => {
          if (maximized || (e.target as HTMLElement).closest('button, select')) return;
          dragRef.current = {
            mode: 'move',
            sx: e.clientX,
            sy: e.clientY,
            ox: rect.x,
            oy: rect.y,
            ow: rect.w,
            oh: rect.h,
          };
        }}
      >
        <span className="mh-win-badge">
          <BarChart3 size={13} />
        </span>
        <span className="mh-win-title">
          {isZh ? 'Monster Hero GIS 空间统计分析视窗（图层快速统计）' : 'Monster Hero GIS Spatial Analytics'}
        </span>
        <button
          className="mh-win-icon-btn"
          onClick={() => void fetchSpec({ replaceCurrent: true })}
          title={isZh ? '重新计算统计' : 'Refresh'}
        >
          <RefreshCw size={12} className={loading ? 'spin' : ''} />
        </button>
        <button
          className="mh-win-icon-btn"
          onClick={() => setMaximized((v) => !v)}
          title={maximized ? (isZh ? '还原窗口大小' : 'Restore') : isZh ? '最大化视窗' : 'Maximize'}
        >
          {maximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
        </button>
        <button className="mh-win-icon-btn close" onClick={onClose} title={isZh ? '关闭视窗' : 'Close'}>
          <X size={13} />
        </button>
      </div>

      {/* Layer / Field / Analysis Perspective Strip */}
      <div className="mh-win-strip">
        <Layers size={13} className="mh-strip-icon" style={{ flexShrink: 0 }} />
        <MhSelect
          minWidth={168}
          maxWidth={228}
          value={layerId}
          title={isZh ? '选择分析图层' : 'Select Layer'}
          options={
            eligibleLayers.length === 0
              ? [{ value: '', label: isZh ? '(请先加载矢量或栅格图层)' : '(Load a layer first)' }]
              : eligibleLayers.map((l) => ({
                  value: l.id,
                  label: `[${l.layerType === 'raster' ? '栅格' : '矢量'}] ${l.name}`,
                }))
          }
          onChange={(val) => {
            setLayerId(val);
            setField('');
            setGroupField('');
            setBand(1);
            setMode('auto');
            setDataKind('auto');
          }}
        />

        {isVector && (
          <>
            <MhSelect
              value={mode}
              title={isZh ? '统计分析视角' : 'Analysis View'}
              options={[
                { value: 'auto', label: isZh ? '自动统计' : 'Auto' },
                { value: 'distribution', label: isZh ? '分布 + 小提琴/箱线/CDF' : 'Distribution + Violin/Box' },
                ...(numericFields.length >= 2
                  ? [{ value: 'correlation', label: isZh ? '三维相关矩阵 + 95%置信带' : '3D Correlation + Scatter' }]
                  : []),
                { value: 'category', label: isZh ? '分类占比 (柱状/环形/树图)' : 'Category Breakdown' },
              ]}
              onChange={(val) => setMode(val as 'auto' | 'distribution' | 'correlation' | 'category')}
            />

            {mode !== 'correlation' && allFields.length > 0 && (
              <MhSelect
                value={field}
                title={isZh ? '统计字段' : 'Field'}
                options={allFields.map((f) => ({
                  value: f,
                  label: `${f} ${numericFields.includes(f) ? '(数值)' : '(分类)'}`,
                }))}
                onChange={(val) => setField(val)}
              />
            )}

            {mode !== 'correlation' && mode !== 'category' && catFields.length > 0 && numericFields.includes(field) && (
              <MhSelect
                value={groupField}
                title={isZh ? '按分类字段分组比较' : 'Group by'}
                options={[
                  { value: '', label: isZh ? '不分组（全局）' : 'No Grouping' },
                  ...catFields.map((cf) => ({ value: cf, label: `按 ${cf} 分组` })),
                ]}
                onChange={(val) => setGroupField(val)}
              />
            )}
          </>
        )}

        {isRaster && (meta?.bandCount || currentLayer?.raster?.stats?.bandCount || 1) > 1 && (
          <MhSelect
            value={String(band)}
            title={isZh ? '选择波段' : 'Band'}
            options={(meta?.bandNames || currentLayer?.raster?.stats?.bandNames || []).map((bn, idx) => ({
              value: String(idx + 1),
              label: `Band ${idx + 1}: ${bn}`,
            }))}
            onChange={(val) => setBand(Number(val))}
          />
        )}

        <label className="mh-bins-pill" title={isZh ? '直方图分箱数量' : 'Histogram Bins'}>
          <span>Bins</span>
          <input
            type="number"
            min={5}
            max={60}
            value={bins}
            onChange={(e) => setBins(Math.max(5, Math.min(60, Number(e.target.value) || 20)))}
          />
        </label>

        {isVector && field && numericFields.includes(field) && onApplyFieldToMap && (
          <button
            className="mh-strip-btn"
            onClick={() => onApplyFieldToMap(layerId, field)}
            title={isZh ? '按当前统计字段在主地图分级设色' : 'Color map by field'}
          >
            <Palette size={12} />
            <span>{isZh ? '地图设色' : 'Color Map'}</span>
          </button>
        )}

        {loading && <Loader2 size={13} className="spin mh-strip-loader" style={{ marginLeft: 'auto' }} />}
      </div>

      {error && <div className="mh-win-error">{error}</div>}

      {/* 1:1 Verbatim Monster Hero GIS Agent Native Analytics HTML Viewport */}
      <div className="mh-win-body" style={{ flex: 1, minHeight: 0, display: 'flex', width: '100%' }}>
        <iframe
          ref={iframeRef}
          src={`/mh-analytics/analytics.html?theme=${initialThemeRef.current}`}
          title="Monster Hero GIS Spatial Analytics"
          className="mh-analytics-iframe"
          style={{ width: '100%', height: '100%', flex: 1, border: 'none', display: 'block' }}
        />
      </div>

      {!maximized && (
        <div
          className="gis-float-resize-handle"
          onMouseDown={(e) => {
            e.stopPropagation();
            dragRef.current = {
              mode: 'resize',
              sx: e.clientX,
              sy: e.clientY,
              ox: rect.x,
              oy: rect.y,
              ow: rect.w,
              oh: rect.h,
            };
          }}
        />
      )}
    </div>
  );
};
