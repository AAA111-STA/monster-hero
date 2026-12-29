import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, FolderOpen, Globe, Info, Layers, Loader2, Map, Search, X } from 'lucide-react';
import { getCrsCatalogApi } from '../api';
import type { CrsCatalogItem, CrsCatalogResponse, ToolboxParamOption } from '../types';

/* ----------------------------------------------------------------------------
 * ArcGIS Pro 原生坐标系选择器（XY Coordinate System）
 * - 数据源：本机 ArcGIS Pro 3.7.2 ArcPy ListSpatialReferences() 离线导出的 7555 条空间参考
 * - 值与引擎约定：ARCGIS:<wkid>；引擎 toolbox_registry 会将其解析为 EPSG:<wkid> 或 WKT
 * ------------------------------------------------------------------------- */

type SpecialOption = ToolboxParamOption;

function normalizeSpecials(specialOptions?: Array<string | ToolboxParamOption>): SpecialOption[] {
  if (!specialOptions) return [];
  return specialOptions.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
}

function parseWkidFromValue(value: unknown): number | null {
  const s = String(value ?? '').trim();
  let m = /^(?:ARCGIS|ESRI)[:_](\d+)$/i.exec(s);
  if (m) return Number(m[1]);
  m = /^(?:EPSG|ESRI)[:_](\d+)$/i.exec(s);
  if (m) return Number(m[1]);
  if (/^\d{3,7}$/.test(s)) return Number(s);
  return null;
}

function findCrsByValue(catalog: CrsCatalogResponse | null, value: unknown): CrsCatalogItem | null {
  if (!catalog) return null;
  const wkid = parseWkidFromValue(value);
  if (wkid == null) return null;
  return catalog.items.find((it) => it.wkid === wkid) || null;
}

export function crsDisplayLabel(
  value: unknown,
  catalog: CrsCatalogResponse | null,
  specials: SpecialOption[],
  isZh: boolean
): string {
  const s = String(value ?? '').trim();
  const sp = specials.find((o) => o.value === s);
  if (sp) return sp.label;
  if (!s) return isZh ? '未设置（保持原坐标系）' : 'Not set (keep source CRS)';
  const item = findCrsByValue(catalog, s);
  if (item) {
    return s.toUpperCase().startsWith('ARCGIS') || s.toUpperCase().startsWith('ESRI')
      ? `${item.label}（WKID: ${item.wkid}）`
      : `${item.label}（EPSG:${item.wkid}）`;
  }
  return s;
}

/* ------------------------------- Picker Dialog ------------------------------- */

interface CrsDialogProps {
  value: unknown;
  specials: SpecialOption[];
  isZh: boolean;
  onPick: (next: string) => void;
  onClose: () => void;
}

const ROW_H = 48;
const VIEW_H = 360;

const CrsDialog: React.FC<CrsDialogProps> = ({ value, specials, isZh, onPick, onClose }) => {
  const [catalog, setCatalog] = useState<CrsCatalogResponse | null>(null);
  const [loadErr, setLoadErr] = useState<string>('');
  const [tab, setTab] = useState<'common' | 'geographic' | 'projected' | 'all'>('common');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<CrsCatalogItem | null>(null);
  const [manual, setManual] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let alive = true;
    getCrsCatalogApi()
      .then((data) => {
        if (!alive) return;
        setCatalog(data);
        const hit = findCrsByValue(data, value);
        if (hit) setSelected(hit);
      })
      .catch((e) => {
        if (alive) setLoadErr(String(e?.message || e));
      });
    const t = window.setTimeout(() => searchRef.current?.focus(), 60);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, []);

  const commonSet = useMemo(() => new Set(catalog?.commonWkids || []), [catalog]);

  const filtered = useMemo(() => {
    if (!catalog) return [];
    const qraw = query.trim();
    let base = catalog.items;
    // 输入搜索词时自动检索全部 ArcGIS 原生坐标系（不受当前标签页限制），避免在「常用」页搜不到任意 WKID
    if (!qraw) {
      if (tab === 'common') base = base.filter((it) => commonSet.has(it.wkid));
      else if (tab === 'geographic') base = base.filter((it) => it.type === 'Geographic');
      else if (tab === 'projected') base = base.filter((it) => it.type !== 'Geographic');
    }
    const q = qraw.toLowerCase().replace(/^(epsg|wkid|arcgis|esri)\s*[:：]?\s*/i, '');
    if (!q) return base;
    const terms = q.split(/\s+/).filter(Boolean);
    return base.filter((it) => {
      const hay = `${it.wkid} ${it.label} ${it.name} ${it.path || ''} ${it.datum || ''} ${it.projection || ''}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [catalog, tab, query, commonSet]);

  useEffect(() => {
    setScrollTop(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [tab, query]);

  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_H) - 4);
  const visible = filtered.slice(startIdx, startIdx + Math.ceil(VIEW_H / ROW_H) + 10);
  const padTop = startIdx * ROW_H;
  const padBottom = Math.max(0, (filtered.length - startIdx - visible.length) * ROW_H);

  const confirm = () => {
    const m = manual.trim();
    if (m) {
      onPick(m);
      return;
    }
    if (selected) {
      onPick(`ARCGIS:${selected.wkid}`);
    }
  };

  const canConfirm = Boolean(manual.trim() || selected);

  return createPortal(
    <div className="arc-crs-backdrop" onMouseDown={onClose}>
      <div
        className="arc-crs-dialog"
        role="dialog"
        aria-label="XY Coordinate System"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Title bar (ArcGIS Pro XY Coordinate System dialog) */}
        <div className="arc-crs-titlebar">
          <div className="arc-crs-titlebar-left">
            <Globe size={15} />
            <span>{isZh ? 'XY 坐标系' : 'XY Coordinate System'}</span>
            {catalog && (
              <span className="arc-crs-source-pill">
                {isZh
                  ? `来源：ArcGIS Pro ${catalog.arcgisVersion || '3.7'} 原生 · ${catalog.total} 条`
                  : `Source: ArcGIS Pro ${catalog.arcgisVersion || '3.7'} · ${catalog.total} CRS`}
              </span>
            )}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title={isZh ? '关闭' : 'Close'}>
            <X size={14} />
          </button>
        </div>

        {/* Search + tabs */}
        <div className="arc-crs-toolbar">
          <div className="arc-crs-search">
            <Search size={13} />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isZh
                  ? '搜索坐标系名称、WKID 或路径，例如：CGCS2000、4547、UTM 50N、WGS 84'
                  : 'Search coordinate system name, WKID or path, e.g. CGCS2000, 4547, UTM 50N'
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (filtered.length > 0 && !selected) setSelected(filtered[0]);
                  else confirm();
                } else if (e.key === 'Escape') {
                  onClose();
                }
              }}
            />
            {query && (
              <button type="button" className="icon-btn" onClick={() => setQuery('')} title={isZh ? '清空搜索' : 'Clear'}>
                <X size={12} />
              </button>
            )}
          </div>
          <div className="arc-crs-tabs" role="tablist">
            {(
              [
                { id: 'common', zh: '常用', en: 'Common' },
                { id: 'geographic', zh: '地理坐标系', en: 'Geographic' },
                { id: 'projected', zh: '投影坐标系', en: 'Projected' },
                { id: 'all', zh: '全部', en: 'All' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={`arc-crs-tab ${tab === t.id ? 'active' : ''}`}
                onClick={() => setTab(t.id)}
              >
                {isZh ? t.zh : t.en}
              </button>
            ))}
          </div>
        </div>

        {loadErr ? (
          <div className="arc-crs-error">
            {isZh ? '加载 ArcGIS Pro 坐标系目录失败：' : 'Failed to load ArcGIS Pro CRS catalog: '}
            {loadErr}
          </div>
        ) : !catalog ? (
          <div className="arc-crs-loading">
            <Loader2 size={15} className="spin" />
            <span>{isZh ? '正在加载 ArcGIS Pro 原生坐标系目录…' : 'Loading ArcGIS Pro native CRS catalog…'}</span>
          </div>
        ) : (
          <div className="arc-crs-main">
            {/* Left list */}
            <div className="arc-crs-list-pane">
              {/* Pinned special options (auto_utm / layer_a / keep-original) */}
              {tab === 'common' && specials.length > 0 && (
                <div className="arc-crs-special-list">
                  {specials.map((sp) => {
                    const active = !manual && String(value ?? '') === sp.value && !selected;
                    return (
                      <button
                        key={sp.value || '__empty__'}
                        type="button"
                        className={`arc-crs-special-item ${active ? 'active' : ''}`}
                        onClick={() => {
                          setManual('');
                          onPick(sp.value);
                        }}
                      >
                        <span className="arc-crs-item-icon">
                          <Layers size={13} />
                        </span>
                        <span className="arc-crs-item-text">
                          <span className="arc-crs-item-label">{sp.label}</span>
                          <span className="arc-crs-item-sub">
                            {sp.value === 'auto_utm'
                              ? isZh
                                ? '跟随图层范围自动估算最佳 UTM 投影'
                                : 'Auto-estimate best UTM zone from layer extent'
                              : sp.value === ''
                              ? isZh
                                ? '不做坐标转换，保持图层原坐标系'
                                : 'Keep source coordinate system unchanged'
                              : isZh
                              ? '沿用所选项'
                              : String(sp.value)}
                          </span>
                        </span>
                        {active && <Check size={13} />}
                      </button>
                    );
                  })}
                </div>
              )}

              <div
                className="arc-crs-list"
                ref={listRef}
                onScroll={(e) => setScrollTop((e.target as HTMLDivElement).scrollTop)}
              >
                {filtered.length === 0 ? (
                  <div className="arc-crs-empty">
                    {isZh ? '未找到匹配的坐标系。可尝试输入名称、WKID 或直接手动输入。' : 'No matching coordinate system found.'}
                  </div>
                ) : (
                  <>
                    <div style={{ height: padTop }} />
                    {visible.map((it) => {
                      const active = selected?.wkid === it.wkid;
                      return (
                        <div
                          key={`${it.wkid}-${it.label}`}
                          className={`arc-crs-item ${active ? 'active' : ''}`}
                          style={{ height: ROW_H }}
                          onClick={() => {
                            setSelected(it);
                            setManual('');
                          }}
                          onDoubleClick={() => {
                            setSelected(it);
                            setManual('');
                            onPick(`ARCGIS:${it.wkid}`);
                          }}
                          title={`${it.label} (WKID: ${it.wkid})\n${it.path || ''}`}
                        >
                          <span className="arc-crs-item-icon">
                            {it.type === 'Geographic' ? <Globe size={13} /> : <Map size={13} />}
                          </span>
                          <span className="arc-crs-item-text">
                            <span className="arc-crs-item-label">{it.label}</span>
                            <span className="arc-crs-item-sub">
                              WKID: {it.wkid}
                              {it.linearUnit ? ` · ${it.linearUnit}` : it.angularUnit ? ` · ${it.angularUnit}` : ''}
                            </span>
                          </span>
                          <span className={`arc-crs-type-tag ${it.type === 'Geographic' ? 'geo' : 'proj'}`}>
                            {it.type === 'Geographic' ? (isZh ? '地理' : 'Geog') : isZh ? '投影' : 'Proj'}
                          </span>
                        </div>
                      );
                    })}
                    <div style={{ height: padBottom }} />
                  </>
                )}
              </div>
              <div className="arc-crs-list-count">
                {isZh ? `匹配 ${filtered.length} 条` : `${filtered.length} matched`}
                {catalog.total > 0 ? ` / ${catalog.total}` : ''}
              </div>
            </div>

            {/* Right detail pane */}
            <div className="arc-crs-detail-pane">
              {selected ? (
                <>
                  <div className="arc-crs-detail-head">
                    <span className="arc-crs-detail-icon">
                      {selected.type === 'Geographic' ? <Globe size={16} /> : <Map size={16} />}
                    </span>
                    <div>
                      <div className="arc-crs-detail-title">{selected.label}</div>
                      <div className="arc-crs-detail-subtitle">
                        WKID: {selected.wkid} · {selected.type === 'Geographic' ? (isZh ? '地理坐标系' : 'Geographic') : isZh ? '投影坐标系' : 'Projected'}
                      </div>
                    </div>
                  </div>
                  <div className="arc-crs-detail-grid">
                    {selected.name && (
                      <div className="arc-crs-kv">
                        <span className="arc-crs-k">{isZh ? 'ArcGIS 名称' : 'ArcGIS Name'}</span>
                        <span className="arc-crs-v">{selected.name}</span>
                      </div>
                    )}
                    {selected.projection && (
                      <div className="arc-crs-kv">
                        <span className="arc-crs-k">{isZh ? '投影方法' : 'Projection'}</span>
                        <span className="arc-crs-v">{selected.projection}</span>
                      </div>
                    )}
                    {selected.linearUnit && (
                      <div className="arc-crs-kv">
                        <span className="arc-crs-k">{isZh ? '线性单位' : 'Linear Unit'}</span>
                        <span className="arc-crs-v">{selected.linearUnit}</span>
                      </div>
                    )}
                    {selected.angularUnit && (
                      <div className="arc-crs-kv">
                        <span className="arc-crs-k">{isZh ? '角度单位' : 'Angular Unit'}</span>
                        <span className="arc-crs-v">{selected.angularUnit}</span>
                      </div>
                    )}
                    {selected.datum && (
                      <div className="arc-crs-kv">
                        <span className="arc-crs-k">{isZh ? '基准面' : 'Datum'}</span>
                        <span className="arc-crs-v">{selected.datum}</span>
                      </div>
                    )}
                    {selected.path && (
                      <div className="arc-crs-kv">
                        <span className="arc-crs-k">{isZh ? 'ArcGIS 目录路径' : 'ArcGIS Path'}</span>
                        <span className="arc-crs-v arc-crs-path">{selected.path}</span>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="arc-crs-detail-empty">
                  <Info size={15} />
                  <span>
                    {isZh
                      ? '在左侧列表中选择一个坐标系，查看投影方法、单位与基准面等详细信息；双击可直接确定。'
                      : 'Select a coordinate system from the list to view projection, units and datum details.'}
                  </span>
                </div>
              )}

              {/* Manual EPSG / WKT fallback */}
              <div className="arc-crs-manual">
                <div className="arc-crs-manual-label">
                  {isZh ? '或手动输入 EPSG / WKT / PROJ' : 'Or enter EPSG / WKT / PROJ manually'}
                </div>
                <div className="arc-crs-manual-row">
                  <input
                    type="text"
                    className="tb-input"
                    value={manual}
                    onChange={(e) => {
                      setManual(e.target.value);
                      if (e.target.value.trim()) setSelected(null);
                    }}
                    placeholder={isZh ? '例如 EPSG:4547 或 +proj=tmerc ...' : 'e.g. EPSG:4547 or +proj=tmerc ...'}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        confirm();
                      }
                    }}
                  />
                </div>
                <div className="arc-crs-manual-hint">
                  {isZh
                    ? '所选坐标系在运行时会自动解析为 EPSG 或 WKT，供 GeoPandas / rasterio 精确计算。'
                    : 'Selected CRS is resolved to EPSG or WKT for GeoPandas / rasterio at run time.'}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="arc-crs-footer">
          <div className="arc-crs-footer-note">
            {catalog?.source
              ? isZh
                ? `ArcGIS Pro 原生坐标系 · ${catalog.source}`
                : `ArcGIS Pro native CRS · ${catalog.source}`
              : ''}
          </div>
          <div className="arc-crs-footer-actions">
            <button type="button" className="btn compact-btn" onClick={onClose}>
              {isZh ? '取消' : 'Cancel'}
            </button>
            <button type="button" className="btn btn-primary compact-btn arc-crs-ok" disabled={!canConfirm} onClick={confirm}>
              {isZh ? '确定' : 'OK'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

/* --------------------------------- CrsField -------------------------------- */

export interface CrsFieldProps {
  value: unknown;
  onChange: (next: string) => void;
  specialOptions?: Array<string | ToolboxParamOption>;
  locale?: 'zh' | 'en' | string;
  disabled?: boolean;
  placeholder?: string;
}

export const CrsField: React.FC<CrsFieldProps> = ({
  value,
  onChange,
  specialOptions,
  locale,
  disabled,
}) => {
  const isZh = locale !== 'en';
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<CrsCatalogResponse | null>(null);
  const specials = useMemo(() => normalizeSpecials(specialOptions), [specialOptions]);

  // 预取目录以在输入框中展示 ArcGIS 原生名称（不阻塞交互，失败时回退显示原值）
  useEffect(() => {
    let alive = true;
    getCrsCatalogApi()
      .then((data) => {
        if (alive) setCatalog(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const s = String(value ?? '');
  const label = crsDisplayLabel(value, catalog, specials, isZh);
  const isSpecialEmpty = specials.some((o) => o.value === s) && s === '';
  const canClear = !disabled && s !== '' && specials.some((o) => o.value === '');

  return (
    <div className="arc-crs-field">
      <button
        type="button"
        className={`arc-crs-trigger ${disabled ? 'disabled' : ''} ${isSpecialEmpty ? 'muted' : ''}`}
        onClick={() => !disabled && setOpen(true)}
        title={label}
        disabled={disabled}
      >
        <span className="arc-crs-trigger-icon">
          {specials.some((o) => o.value === s) ? <Layers size={13} /> : <Globe size={13} />}
        </span>
        <span className="arc-crs-trigger-text">{label}</span>
        {canClear && (
          <span
            className="arc-crs-clear"
            role="button"
            tabIndex={0}
            title={isZh ? '清除（保持原坐标系）' : 'Clear'}
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onChange('');
              }
            }}
          >
            <X size={11} />
          </span>
        )}
        <span className="arc-crs-browse">
          <FolderOpen size={12} />
          <span>{isZh ? '浏览…' : 'Browse…'}</span>
        </span>
      </button>
      {open && (
        <CrsDialog
          value={value}
          specials={specials}
          isZh={isZh}
          onPick={(next) => {
            onChange(next);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
};

export default CrsField;