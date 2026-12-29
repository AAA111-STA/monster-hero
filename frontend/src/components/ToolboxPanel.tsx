import {currentWorkspace} from '../api';
import { Globe2 } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  Info,
  Loader2,
  ChartColumn,
  ChartNoAxesCombined,
  Layers,
  Satellite,
  ScanLine,
  Mountain,
  ChartScatter,
  FolderOpen,
  Minimize2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Star,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  deleteCustomToolboxToolApi,
  readTableFields,
  renderToolboxCodeApi,
  resetToolboxOverrideApi,
  runToolboxToolApi,
  saveCustomToolboxToolApi,
  saveToolboxOverrideApi,
} from '../api';
import type { UiLocale } from '../i18n';
import { CrsField } from './CrsField';
import type {
  CatalogNode,
  CatalogResult,
  GeoLayer,
  ToolboxCatalogResponse,
  ToolboxCategoryId,
  ToolboxParamSpec,
  ToolboxRunResult,
  ToolboxToolDef,
} from '../types';

import './toolbox.css';
import {
  drafts,
  initial,
  outputName,
  nameOf,
  rank,
  isBand,
  matches,
  isLayer,
  envParam,
  fields,
  visible,
  hasTables,
  update,
  errors,
  required,
  historyKey,
  recent,
  remember,
  type Values,
  type Columns,
} from './toolboxForm';
const FAV_STORAGE_KEY = 'gis_studio_toolbox_favs_v1';

function collectCatalogTables(nodes: CatalogNode[] | undefined, acc: CatalogNode[] = []): CatalogNode[] {
  if (!nodes) return acc;
  for (const n of nodes) {
    if (n.kind === 'table') acc.push(n);
    if (n.children) collectCatalogTables(n.children, acc);
  }
  return acc;
}

/** ArcGIS Pro 风格参数帮助文本：优先使用参数定义中的 help，其次按参数类型生成说明。 */
function paramHelp(spec: ToolboxParamSpec, isZh: boolean): string {
  if (spec.help) return spec.help;
  const hint = (spec as ToolboxParamSpec & { hint?: string }).hint;
  if (hint) return hint;
  if (spec.placeholder) return spec.placeholder;
  switch (spec.type) {
    case 'vector_layer':
      return isZh ? '选择当前工作区中已加载的矢量图层。' : 'Choose a loaded vector layer in the workspace.';
    case 'raster_layer':
      return isZh ? '选择当前工作区中已加载的栅格图层。' : 'Choose a loaded raster layer in the workspace.';
    case 'layer':
      return isZh ? '选择当前工作区中已加载的图层。' : 'Choose a loaded layer in the workspace.';
    case 'field':
      return isZh ? '选择参与计算的属性字段。' : 'Choose an attribute field.';
    case 'fields_multi':
      return isZh ? '选择一个或多个属性字段。' : 'Select one or more attribute fields.';
    case 'table_path':
      return isZh
        ? '从工作区表格中选择，或直接输入 CSV / XLSX 路径。'
        : 'Choose a workspace table or enter a CSV/XLSX path.';
    case 'number':
      return isZh ? '输入数值。' : 'Enter a numeric value.';
    case 'boolean':
      return isZh ? '勾选启用，取消勾选关闭。' : 'Check to enable, uncheck to disable.';
    case 'select':
      return isZh ? '从可用选项中选择一项。' : 'Choose one of the available options.';
    case 'crs':
      return isZh
        ? '选择 ArcGIS Pro 原生坐标系（支持按名称 / WKID / 路径搜索）。'
        : 'Choose a coordinate system from the ArcGIS Pro native CRS catalog.';
    default:
      return isZh ? '输入参数值。' : 'Enter a value.';
  }
}
export interface ToolRunnerProps {
  tool: ToolboxToolDef;
  locale: UiLocale;
  layers: GeoLayer[];
  activeLayerId?: string | null;
  onImportToolLayer: (file: File) => Promise<GeoLayer>;
  catalog: CatalogResult | null;
  categories: ToolboxCatalogResponse['categories'];
  isFloating?: boolean;
  isFavorite?: boolean;
  initialParams?: Record<string, unknown>;
  initialCode?: string;
  onToggleFavorite?: (toolId: string) => void;
  onBack?: () => void;
  onPopOut?: (tool: ToolboxToolDef, params: Record<string, unknown>, draftCode: string) => void;
  onDockBack?: (tool: ToolboxToolDef, params: Record<string, unknown>, draftCode: string) => void;
  onCloseFloat?: () => void;
  onCatalogUpdated: (cat: ToolboxCatalogResponse) => void;
  onToolRunComplete: (res: ToolboxRunResult) => void;
  onOpenCodeInEditor: (filename: string, code: string) => void;
  onAskAgentUpgrade: (prompt: string) => void;
}

export const ToolRunnerView: React.FC<ToolRunnerProps> = ({
  tool,
  locale,
  layers,
  activeLayerId,
  onImportToolLayer,
  catalog,
  categories,
  isFloating = false,
  isFavorite = false,
  initialParams,
  initialCode,
  onToggleFavorite,
  onBack,
  onPopOut,
  onDockBack,
  onCloseFloat,
  onCatalogUpdated,
  onToolRunComplete,
  onOpenCodeInEditor,
  onAskAgentUpgrade,
}) => {
  const isZh = locale === 'zh';
  const tables = useMemo(() => collectCatalogTables(catalog?.tree), [catalog]);

  const [subTab, setSubTab] = useState<'params' | 'env' | 'code'>('params');
  const root = currentWorkspace()||catalog?.root;
  const key = historyKey(root) + ':' + tool.id;
  const saved = drafts.get(key);
  const defaults = () => initial(tool, layers, activeLayerId);
  const [params, setParams] = useState<Values>(() => {
    const prev = saved?.params || initialParams;
    const result = { ...defaults(), ...prev };
    if (result.table_path) result.layer = '';
    return result;
  });
  const [draftCode, setDraftCode] = useState(() =>
    saved ? (saved.code ?? tool.code) : (initialCode ?? tool.code),
  );
  const [file, setFile] = useState(saved?.file ?? !!params.table_path);
  const [persist, setPersist] = useState(saved?.persist ?? false);
  const [prefix, setPrefix] = useState(saved?.prefix ?? tool.id);
  const [editor, setEditor] = useState(saved?.editor ?? tool.category === 'data_analysis');
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [log, setLog] = useState('');
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [saveAsName, setSaveAsName] = useState(tool.name + ' (自定义)');
  const [saveAsCat, setSaveAsCat] = useState<ToolboxCategoryId>(tool.category);
  const [attemptedRun, setAttemptedRun] = useState(false);
  const [help, setHelp] = useState('');
  const [open, setOpen] = useState<string[]>([]);
  const [table, setTable] = useState<Columns>();
  const [tableError, setTableError] = useState('');
  const [importing, setImporting] = useState(false);
  const codeDirty = draftCode !== tool.code;
  const original = useRef(tool.code);
  const uid = React.useId();
  const pane = useRef<HTMLDivElement>(null);
  const tr = (zh: string, en: string) => (isZh ? zh : en);
  const tableModel = !!tool.modelId && layers.some((l) => l.name === params.layer && l.layerType === 'table');
  const specs = visible(tool, params, file).filter((p) => !tableModel || !p.key.startsWith('spatial_'));
  const issues = errors(tool, specs, params, layers, isZh, table);
  const groupOf = (p: ToolboxParamSpec) => p.group || tr('高级参数', 'Advanced');
  const groups = Array.from(new Set(specs.filter((p) => p.advanced && !envParam(p)).map(groupOf)));
  const env = specs.filter(envParam);
  const bandCount = layers.find((l) => l.name === params.raster_layer)?.raster?.stats.bandCount;
  const basics = specs.filter((p) => !p.advanced && !envParam(p));
  const input = basics.filter((p) => isLayer(p) || p.type === 'table_path');
  const output = basics.filter((p) => p.key === 'output_name' || p.key === 'mask_name');
  const other = basics.filter((p) => !input.includes(p) && !output.includes(p));

  useEffect(() => {
    const prev = original.current;
    setDraftCode((v) => (v === prev ? tool.code : v));
    original.current = tool.code;
  }, [tool.code]);
  useEffect(() => {
    const draft={ params, code: codeDirty ? draftCode : undefined, file, editor, persist, prefix };
    drafts.set(key,draft);
    if(root)window.dispatchEvent(new CustomEvent('gis-tool-draft',{detail:{root,id:tool.id,draft}}));
  }, [params, key, draftCode, codeDirty, file, editor, persist, prefix]);
  useEffect(() => {
    let live = true;
    setTable(undefined);
    setTableError('');
    const path = String(params.table_path || '').trim();
    if (!file || !path) return;
    const timer = setTimeout(
      () =>
        readTableFields(path)
          .then((t) => {
            if (live) setTable(t);
          })
          .catch((e) => {
            if (live) setTableError(e.message);
          }),
      300,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [file, params.table_path, root]);

  const clearStatus = () => {
    setStatusMsg(null);
    setLog('');
  };
  const setParam = (k: string, v: unknown) => {
    setParams((prev) => update(tool, prev, k, v));
    if (k === 'table_path') setTable(undefined);
    clearStatus();
  };
  const changeSource = (fromFile: boolean) => {
    if (fromFile === file) return;
    setFile(fromFile);
    setTable(undefined);
    setParams((prev) => update(tool, { ...prev, table_path: '' }, 'layer', ''));
    clearStatus();
  };
  const reset = () => {
    setParams(defaults());
    setOpen([]);
    setHelp('');
    setAttemptedRun(false);
    setFile(false);
    setPersist(false);
    setPrefix(tool.id);
    setEditor(tool.category === 'data_analysis');
    clearStatus();
  };
  const selectFile = async (sp: ToolboxParamSpec, f: File) => {
    setImporting(true);
    clearStatus();
    try {
      const layer = await onImportToolLayer(f);
      if (!matches(tool, sp, layer))
        throw new Error(tr('文件已载入，图层类型不匹配。', 'File loaded, incompatible layer type.'));
      setParam(sp.key, layer.name);
    } catch (e) {
      setStatusMsg({ kind: 'err', text: String(e) });
    } finally {
      setImporting(false);
    }
  };
  const ready = Object.keys(issues).length === 0 && (!file || !!table);
  const badPrefix = persist && !/^[\p{L}\p{N}_-]{1,48}$/u.test(prefix.trim());
  const submitted = Object.fromEntries(
    specs.map((p) => [
      p.key,
      typeof params[p.key] === 'string' ? String(params[p.key]).trim() : params[p.key],
    ]),
  );
  const handleRun = async () => {
    setAttemptedRun(true);
    clearStatus();
    const bad = specs.find((p) => issues[p.key]);
    if (bad || badPrefix || !ready) {
      setSubTab((bad ? envParam(bad) : badPrefix) ? 'env' : 'params');
      setOpen(groups);
      setStatusMsg({
        kind: 'err',
        text: bad
          ? clean(bad.label) + ' · ' + issues[bad.key]
          : badPrefix
            ? tr('请修改结果目录前缀', 'Invalid folder prefix')
            : tableError || tr('等待读取字段', 'Waiting for fields'),
      });
      requestAnimationFrame(() => pane.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus());
      return;
    }
    setRunning(true);
    try {
      const res = await runToolboxToolApi({
        toolId: tool.id,
        params: submitted,
        code: codeDirty ? draftCode : undefined,
        environment: { export: persist, prefix: prefix.trim() },
      });
      remember(root, {
        id: tool.id,
        time: Date.now(),
        elapsed: res.elapsedMs,
        ok: res.ok,
        params: submitted,
        path: res.outputPath,
      });
      setLog([res.outputPath, res.stdout, res.stderr, res.error].filter(Boolean).join('\n'));
      if (res.ok) {
        onToolRunComplete(res);
        setStatusMsg({
          kind: 'ok',
          text:
            tr('运行完成', 'Completed') +
            ' · ' +
            (res.elapsedMs / 1000).toFixed(2) +
            ' s' +
            (res.outputPath ? tr(' · 已导出', ' · Exported') : ''),
        });
        if (editor && res.sourceCode)
          onOpenCodeInEditor(tool.id.replace(/[^\w-]/g, '_') + '.py', res.sourceCode);
        for (const k of ['output_name', 'mask_name']) {
          if (!submitted[k]) continue;
          const current = String(submitted[k]);
          const used = res.layers || layers;
          if (used.some((l) => l.name === current)) {
            const base = String(tool.paramsSchema.find((p) => p.key === k)?.default || '');
            const next = outputName(base && current.startsWith(base + '_') ? base : current, used);
            setParams((prev) => ({ ...prev, [k]: next }));
          }
        }
        setAttemptedRun(false);
      } else {
        setStatusMsg({
          kind: 'err',
          text: res.error?.trim().split('\n').pop() || tr('运行出错', 'Failed'),
        });
      }
    } catch (e) {
      setStatusMsg({ kind: 'err', text: String(e instanceof Error ? e.message : e) });
    } finally {
      setRunning(false);
    }
  };
  const handleSaveUpgrade = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await saveToolboxOverrideApi(tool.id, draftCode);
      onCatalogUpdated(res.catalog);
      setStatusMsg({
        kind: 'ok',
        text: isZh ? '已保存并持久升级该工具，下次运行自动生效！' : 'Saved & upgraded tool persistently!',
      });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: String(err instanceof Error ? err.message : err) });
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefault = async () => {
    if (
      !window.confirm(
        isZh ? `确认将「${tool.name}」恢复为内置默认代码？` : `Reset "${tool.name}" to default code?`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const res = await resetToolboxOverrideApi(tool.id);
      setDraftCode(res.tool.code);
      onCatalogUpdated(res.catalog);
      setStatusMsg({ kind: 'info', text: isZh ? '已恢复内置默认源码。' : 'Restored default source code.' });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: String(err instanceof Error ? err.message : err) });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAsNew = async () => {
    if (!saveAsName.trim()) return;
    setSaving(true);
    try {
      const res = await saveCustomToolboxToolApi({
        name: saveAsName.trim(),
        category: saveAsCat,
        subcategory: isZh ? '自定义衍生工具' : 'Custom Derived',
        desc: tool.desc,
        paramsSchema: tool.paramsSchema,
        code: draftCode,
        author: 'User',
      });
      onCatalogUpdated(res.catalog);
      setSaveAsOpen(false);
      setStatusMsg({
        kind: 'ok',
        text: isZh ? `已另存为新工具「${res.tool.name}」` : `Saved new tool "${res.tool.name}"`,
      });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: String(err instanceof Error ? err.message : err) });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustom = async () => {
    if (!tool.isCustom) return;
    if (
      !window.confirm(
        isZh ? `确认永久删除自定义工具「${tool.name}」？` : `Delete custom tool "${tool.name}"?`,
      )
    ) {
      return;
    }
    try {
      const res = await deleteCustomToolboxToolApi(tool.id);
      onCatalogUpdated(res.catalog);
      onBack?.();
      onCloseFloat?.();
    } catch (err) {
      setStatusMsg({ kind: 'err', text: String(err instanceof Error ? err.message : err) });
    }
  };

  const handleOpenInEditor = async () => {
    try {
      const rendered = await renderToolboxCodeApi(tool.id, submitted, codeDirty ? draftCode : undefined);
      const safe = tool.id.replace(/[^a-zA-Z0-9_-]/g, '_');
      onOpenCodeInEditor(`tool_${safe}.py`, rendered.code);
    } catch (e) {
      setStatusMsg({ kind: 'err', text: String(e) });
    }
  };

  const handleAskAgent = () => {
    const prompt = isZh
      ? `请帮我升级优化 GIS Studio 工具箱中的工具「${tool.name}」(toolId: \`${tool.id}\`，分类：${tool.category})。\n当前源码如下：\n\`\`\`python\n${draftCode}\n\`\`\`\n请按我的需求优化算法、补充稳健性或图表可视化后，直接调用 \`gis_update_toolbox_tool\` 工具保存升级，或用 \`gis_create_toolbox_tool\` 注册为新工具。请先告诉我你建议的升级方向，并等待我确认需求。`
      : `Please help me upgrade GIS Studio Toolbox tool "${tool.name}" (toolId: \`${tool.id}\`). Current code:\n\`\`\`python\n${draftCode}\n\`\`\`\nUse \`gis_update_toolbox_tool\` once updated.`;
    onAskAgentUpgrade(prompt);
  };

  const clean = (s: string) =>
    isZh ? s.replace(/\s*\([a-zA-Z][a-zA-Z /_-]*\)$/, '').replace(/ \((?:Field Mode|LIST) 时生效\)/, '') : s;
  const field = (p: ToolboxParamSpec) => {
    const k = p.key,
      id = uid + k,
      value = params[k],
      str = String(value ?? ''),
      label = clean(p.label);
    const invalid = !!issues[k] && (attemptedRun || !!str);
    const props = { id, 'aria-invalid': invalid, 'aria-label': label };
    const options = (p.options || []).map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
    const list = isLayer(p) ? layers.filter((l) => matches(tool, p, l)) : [];
    const cols = fields(p, params, layers, table);
    const selected = Array.isArray(value) ? value : [];
    const pick = (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => setParam(k, e.target.value);
    const src = list.find((l) => l.name === str);
    const blocked = (name: string) =>
      p.distinct && specs.some((o) => o.distinct && o.key !== k && params[o.key] === name);
    const browse = tr('从本机添加数据', 'Add local data');
    const hint = paramHelp(p, isZh);
    return (
      <div className={'gp-field' + (invalid ? ' invalid' : '')} key={k} data-param={k}>
        <div className="gp-label">
          {p.type === 'boolean' && (
            <input
              {...props}
              type="checkbox"
              checked={!!value}
              onChange={(e) => setParam(k, e.target.checked)}
            />
          )}
          <label htmlFor={id} title={p.label}>
            {label}
            {required(tool, p) && <b> *</b>}
          </label>
          <button
            className="gp-info"
            title={hint}
            aria-label={label + ' ' + tr('帮助', 'help')}
            onClick={() => setHelp(help === k ? '' : k)}
          >
            <Info size={13} />
          </button>
        </div>
        {help === k && <small>{hint}</small>}
        {isLayer(p) ? (
          <>
            <div className="gp-picker">
              <select {...props} value={str} onChange={pick}>
                <option value="">
                  {list.length ? tr('选择图层', 'Select a layer') : tr('浏览并添加数据', 'Browse for data')}
                </option>
                {list.map((l) => (
                  <option key={l.id} disabled={blocked(l.name)} value={l.name}>
                    {l.name}
                  </option>
                ))}
              </select>
              <button
                title={browse}
                aria-label={browse}
                onClick={() => document.getElementById(id + '-file')?.click()}
              >
                <FolderOpen size={17} />
              </button>
              <input
                hidden
                id={id + '-file'}
                type="file"
                accept={
                  p.type === 'raster_layer'
                    ? '.tif,.tiff,.img'
                    : p.type==='layer' ? '.tif,.tiff,.img,.geojson,.json,.gpkg,.zip,.csv,.xlsx,.kml,.gml'
                    : '.shp,.geojson,.json,.gpkg,.zip,.csv,.xlsx,.kml,.gml'
                }
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void selectFile(p, f);
                }}
              />
            </div>
            {src && (
              <small>
                {src.layerType === 'raster'
                  ? (src.raster?.stats.bandCount || 1) + tr(' 个波段', ' bands')
                  : src.featureCount.toLocaleString() + tr(' 条记录', ' records')}
                {src.crs && '  ·  ' + (src.spatialReference?.code || (src.crs.length>48?tr('自定义坐标系','Custom CRS'):src.crs))}
              </small>
            )}
            {src?.spatialReference && tool.category==='projection' && (
              <div style={{display:'grid',gap:4,overflowWrap:'anywhere',fontSize:12,lineHeight:1.5}}>
                <strong>{src.spatialReference.name}</strong>
                <small>{src.spatialReference.kind==='projected'?tr('投影坐标系','Projected'):tr('地理坐标系','Geographic')} · {src.spatialReference.unit}</small>
                <small>{src.spatialReference.datum}</small>
                {src.spatialReference.warnings.map(w=><small className="gp-error" key={w}>{w}</small>)}
                <details><summary style={{cursor:'pointer'}}>{tr('查看完整空间参考 WKT','View WKT')}</summary>
                  <div style={{maxHeight:136,overflow:'auto',userSelect:'text'}}>{src.spatialReference.wkt}</div>
                </details>
                {tool.id==='define_projection'&&<small>{tr('只更正副本的坐标系定义，坐标值保持不变。','Only the CRS on the new copy changes.')}</small>}
              </div>
            )}
          </>
        ) : p.type === 'table_path' ? (
          <>
            <input
              {...props}
              list={id + '-files'}
              value={str}
              onChange={pick}
              placeholder={tr('工作区表格或 CSV / XLSX 路径', 'Table path')}
            />
            <datalist id={id + '-files'}>
              {tables.map((t) => (
                <option key={t.path} value={t.path}>
                  {t.name}
                </option>
              ))}
            </datalist>
            {tableError && <small className="gp-error">{tableError}</small>}
            {table && (
              <small>
                {table.columns.length}
                {tr(' 个字段', ' fields')}
              </small>
            )}
          </>
        ) : p.type === 'field' ? (
          <select {...props} value={str} onChange={pick} disabled={!cols.length}>
            <option value="">
              {cols.length ? tr('选择字段', 'Select field') : tr('当前没有可选字段', 'No available fields')}
            </option>
            {cols.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        ) : p.type === 'fields_multi' ? (
          <div className="gp-checks" {...props} tabIndex={0}>
            {!cols.length && <small>{tr('请先选择含可用字段的数据', 'No fields available')}</small>}
            {cols.length > 0 && (
              <button onClick={() => setParam(k, selected.length === cols.length ? [] : cols)}>
                {selected.length === cols.length ? tr('清空', 'Clear') : tr('全选', 'Select all')} ·{' '}
                {selected.length}/{cols.length}
              </button>
            )}
            {cols.map((c) => (
              <label key={c}>
                <input
                  type="checkbox"
                  checked={selected.includes(c)}
                  onChange={() =>
                    setParam(k, selected.includes(c) ? selected.filter((x) => x !== c) : [...selected, c])
                  }
                />
                {c}
              </label>
            ))}
          </div>
        ) : p.type === 'crs' ? (
          <CrsField
            value={value}
            locale={locale}
            specialOptions={p.specialOptions}
            placeholder={p.placeholder}
            onChange={(v) => setParam(k, v)}
          />
        ) : p.type === 'select' ? (
          <select {...props} value={str} onChange={pick}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {clean(o.label)}
              </option>
            ))}
          </select>
        ) : isBand(p) && bandCount ? (
          <select {...props} value={str} onChange={(e) => setParam(k, Number(e.target.value))}>
            {p.min === 0 && (
              <option value={0}>
                {k === 'b_swir1' ? tr('跳过 NDBI', 'Skip NDBI') : tr('所有波段', 'All bands')}
              </option>
            )}
            {Number(str) > bandCount && (
              <option value={str} disabled>
                {tr('不可用', 'Unavailable')} · {str}
              </option>
            )}
            {Array.from({ length: bandCount }, (_, i) => (
              <option key={i} value={i + 1}>
                {tr('波段 ', 'Band ')}
                {i + 1}
              </option>
            ))}
          </select>
        ) : p.type === 'number' ? (
          <input
            {...props}
            type="number"
            value={str}
            min={p.min}
            max={p.max}
            step={p.step || 'any'}
            onChange={(e) => setParam(k, e.target.value === '' ? '' : Number(e.target.value))}
          />
        ) : (
          p.type !== 'boolean' && (
            <input
              {...props}
              type="text"
              value={str}
              placeholder={p.placeholder || (k === 'output_name' ? tr('自动命名', 'Automatic') : '')}
              onChange={pick}
            />
          )
        )}
        {invalid && <small className="gp-error">{issues[k]}</small>}
      </div>
    );
  };
  const envLabel = tr('环境', 'Environments');
  const cls = ['cv_lcz_classify', 'cv_lulc_supervised'].includes(tool.id);
  return (
    <div className="tb-runner gp">
      <div className="gp-bar">
        {onBack && (
          <button title={tr('返回工具箱', 'Back')} onClick={onBack}>
            <ArrowLeft size={18} />
          </button>
        )}
        <strong title={tool.name}>{nameOf(tool, isZh)}</strong>
        <button title={tr('工具说明', 'Help')} onClick={() => setHelp(help === 'about' ? '' : 'about')}>
          <Info size={15} />
        </button>
        {onToggleFavorite && (
          <button title={tr('收藏', 'Favorite')} onClick={() => onToggleFavorite(tool.id)}>
            <Star
              size={15}
              className={isFavorite ? 'gold' : ''}
              fill={isFavorite ? 'currentColor' : 'none'}
            />
          </button>
        )}
        {onPopOut && (
          <button title={tr('浮动窗口', 'Float')} onClick={() => onPopOut(tool, params, draftCode)}>
            <ExternalLink size={15} />
          </button>
        )}
        {onDockBack && (
          <button title={tr('停靠', 'Dock')} onClick={() => onDockBack(tool, params, draftCode)}>
            <Minimize2 size={15} />
          </button>
        )}
      </div>
      {help === 'about' && <div className="gp-about">{tool.desc}</div>}
      <nav>
        {(
          [
            ['params', tr('参数', 'Parameters')],
            ['env', envLabel],
            ['code', tr('源码', 'Source') + (codeDirty ? ' •' : '')],
          ] as const
        ).map(([id, label]) => (
          <button key={id} aria-pressed={subTab === id} onClick={() => setSubTab(id)}>
            {label}
          </button>
        ))}
      </nav>
      {subTab !== 'code' ? (
        <div ref={pane} className="gp-scroll" key={subTab}>
          <fieldset disabled={running || importing}>
            {subTab === 'params' ? (
              <>
                {hasTables(tool) && (
                  <div className="gp-toggle">
                    <button aria-pressed={!file} onClick={() => changeSource(false)}>
                      {tr('地图图层', 'Map layer')}
                    </button>
                    <button aria-pressed={file} onClick={() => changeSource(true)}>
                      {tr('表格文件', 'Table file')}
                    </button>
                  </div>
                )}
                {input.map(field)}
                {tool.id === 'cv_accuracy' && (
                  <small className="gp-note">
                    {tr(
                      '使用独立验证样本，真值与分类图的类别编码须一致。按像元中心统计，重叠像元只计一次。',
                      'Use independent samples with matching class codes. Each pixel is counted once.',
                    )}
                  </small>
                )}
                {tool.id === 'dl_semantic_seg' && !params.roi_layer && (
                  <small className="gp-note">
                    {tr(
                      '未指定训练样本，将拟合聚类伪标签。此时的评价指标仅反映与伪标签的一致性。',
                      'Training on cluster labels. Scores reflect agreement with pseudo-labels only.',
                    )}
                  </small>
                )}
                {tableModel && (
                  <small className="gp-note">
                    当前为属性表，将生成表格结果。空间交叉验证和地图着色需使用带几何的图层。
                  </small>
                )}
                {!tool.modelId && output.map(field)}
                {other.map((p) => {
                  if (tool.id !== 'vec_buffer') return field(p);
                  if (p.key === 'unit') return null;
                  if (p.key !== 'distance_value' && p.key !== 'distance_field') return field(p);
                  const unit = other.find((x) => x.key === 'unit');
                  return (
                    <div key={p.key} className="gp-pair">
                      {field(p)}
                      {unit && field(unit)}
                    </div>
                  );
                })}
                {tool.modelId && output.map(field)}
                {cls && (
                  <small>
                    {params.validation === 'groups'
                      ? tr(
                          '按图斑验证，每类至少需要两个互不重叠的训练图斑。',
                          'Provide two separate regions per class.',
                        )
                      : tr('随机像元验证可能高估精度。', 'Pixel splits may overestimate accuracy.')}
                  </small>
                )}
                {groups.map((g) => (
                  <div className="gp-group" key={g}>
                    <button
                      aria-expanded={open.includes(g)}
                      onClick={() => setOpen(open.includes(g) ? open.filter((x) => x !== g) : [...open, g])}
                    >
                      {open.includes(g) ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      {g}
                    </button>
                    {open.includes(g) &&
                      specs.filter((p) => p.advanced && !envParam(p) && groupOf(p) === g).map(field)}
                  </div>
                ))}
              </>
            ) : (
              <>
                {env.map(field)}
                <div className="gp-group">
                  <h4>{tr('结果管理', 'Results')}</h4>
                  <label className="gp-box">
                    <input type="checkbox" checked={persist} onChange={(e) => setPersist(e.target.checked)} />
                    {tr('导出到工作区', 'Export to workspace')}
                  </label>
                  {persist && (
                    <div className="gp-field">
                      <label htmlFor={uid + 'prefix'}>{tr('目录前缀', 'Folder prefix')}</label>
                      <input
                        id={uid + 'prefix'}
                        type="text"
                        value={prefix}
                        aria-invalid={badPrefix}
                        maxLength={48}
                        onChange={(e) => setPrefix(e.target.value)}
                      />
                      {badPrefix && (
                        <small className="gp-error">
                          {tr(
                            '可用汉字、字母、数字、短横线或下划线',
                            'Letters, numbers, hyphen or underscore',
                          )}
                        </small>
                      )}
                      <small>
                        {root}/outputs/{prefix}_…
                      </small>
                      <small>GeoPackage · GeoTIFF · CSV · JSON</small>
                    </div>
                  )}
                  <label className="gp-box">
                    <input type="checkbox" checked={editor} onChange={(e) => setEditor(e.target.checked)} />
                    {tr('成功后打开 Python 脚本', 'Open Python after success')}
                  </label>
                </div>
              </>
            )}
          </fieldset>
        </div>
      ) : (
        <div className="tb-code-pane">
          <div className="tb-code-toolbar">
            <button
              className="btn btn-primary compact-btn"
              disabled={saving || !draftCode.trim()}
              onClick={handleSaveUpgrade}
              title={
                isZh
                  ? '持久化覆盖保存此工具源码，以后每次运行自动使用你的升级版本'
                  : 'Persistently upgrade tool code'
              }
            >
              <Save size={11} />
              <span>{isZh ? '保存升级' : 'Save Upgrade'}</span>
            </button>
            <button
              className="btn compact-btn"
              onClick={() => setSaveAsOpen((v) => !v)}
              title={isZh ? '基于当前修改另存为一个全新的工具' : 'Save as new tool'}
            >
              <Copy size={11} />
              <span>{isZh ? '另存为' : 'Save As'}</span>
            </button>
            {tool.isUpgraded && !tool.isCustom && (
              <button
                className="btn compact-btn"
                disabled={saving}
                onClick={handleResetDefault}
                title={isZh ? '恢复为内置原始代码' : 'Restore default'}
              >
                <RotateCcw size={11} />
                <span>{isZh ? '恢复默认' : 'Reset'}</span>
              </button>
            )}
            <button
              className="btn compact-btn"
              onClick={handleOpenInEditor}
              title={isZh ? '在中央代码编辑器中打开完整可运行脚本' : 'Open in Editor'}
            >
              <FileCode2 size={11} />
              <span>{isZh ? '编辑器' : 'Editor'}</span>
            </button>
            <button
              className="btn compact-btn"
              onClick={handleAskAgent}
              title={isZh ? '让右侧智能体帮你优化升级该工具' : 'Ask Agent to upgrade'}
            >
              <Bot size={11} />
              <span>{isZh ? 'AI 升级' : 'AI Upgrade'}</span>
            </button>
            {tool.isCustom && (
              <button
                className="btn compact-btn danger-outline"
                onClick={handleDeleteCustom}
                title={isZh ? '删除该自定义工具' : 'Delete custom tool'}
              >
                <Trash2 size={11} />
              </button>
            )}
          </div>

          {saveAsOpen && (
            <div className="tb-saveas-box">
              <input
                type="text"
                className="tb-input"
                value={saveAsName}
                onChange={(e) => setSaveAsName(e.target.value)}
                placeholder={isZh ? '新工具名称' : 'New tool name'}
              />
              <div style={{ display: 'flex', gap: 6 }}>
                <select
                  className="tb-input"
                  value={saveAsCat}
                  onChange={(e) => setSaveAsCat(e.target.value as ToolboxCategoryId)}
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {isZh ? c.name : c.nameEn}
                    </option>
                  ))}
                </select>
                <button className="btn btn-primary compact-btn" disabled={saving} onClick={handleSaveAsNew}>
                  {isZh ? '保存' : 'Save'}
                </button>
              </div>
            </div>
          )}

          <div className="tb-code-hint">
            {isZh
              ? '变量 PARAMS 自动注入表单参数；支持 studio.get_layer / get_raster_array / add_layer / add_raster / emit_analytics'
              : 'PARAMS is auto-injected; use studio.get_layer / add_layer / emit_analytics'}
          </div>
          <textarea
            className="tb-code-editor"
            value={draftCode}
            onChange={(e) => setDraftCode(e.target.value)}
            spellCheck={false}
          />
        </div>
      )}

      {statusMsg && (
        <div role="status" className={'gp-status ' + statusMsg.kind}>
          <span>{statusMsg.text}</span>
          {log && (
            <details>
              <summary>{tr('查看消息', 'Messages')}</summary>
              <pre>{log}</pre>
            </details>
          )}
        </div>
      )}
      <footer>
        <button
          disabled={running || importing}
          title={tr('重置参数与环境', 'Reset parameters and environments')}
          onClick={reset}
        >
          <RotateCcw size={14} />
          {tr('重置', 'Reset')}
        </button>
        <small>
          {codeDirty ? tr('使用修改稿', 'Draft script') : persist ? tr('导出到工作区', 'Export enabled') : ''}
        </small>
        <button
          className="tb-run-btn"
          disabled={running || saving || importing || !draftCode.trim()}
          onClick={handleRun}
        >
          {running || importing ? (
            <Loader2 size={15} className="spin" />
          ) : (
            <Play size={14} fill="currentColor" />
          )}
          {running ? tr('运行中', 'Running') : importing ? tr('导入中', 'Loading') : tr('运行', 'Run')}
        </button>
      </footer>
    </div>
  );
};
/* ---------------- Floating Draggable & Resizable Tool Window ---------------- */

export interface FloatingToolWindowProps {
  tool: ToolboxToolDef;
  initialParams: Record<string, unknown>;
  initialCode: string;
  locale: UiLocale;
  layers: GeoLayer[];
  activeLayerId?: string | null;
  onImportToolLayer: (file: File) => Promise<GeoLayer>;
  catalog: CatalogResult | null;
  categories: ToolboxCatalogResponse['categories'];
  zIndex: number;
  onFocus: () => void;
  onClose: () => void;
  onDockBack: (tool: ToolboxToolDef, params: Record<string, unknown>, draftCode: string) => void;
  onCatalogUpdated: (cat: ToolboxCatalogResponse) => void;
  onToolRunComplete: (res: ToolboxRunResult) => void;
  onOpenCodeInEditor: (filename: string, code: string) => void;
  onAskAgentUpgrade: (prompt: string) => void;
}

export const FloatingToolWindow: React.FC<FloatingToolWindowProps> = ({
  tool,
  initialParams,
  initialCode,
  locale,
  layers,
  activeLayerId,
  onImportToolLayer,
  catalog,
  categories,
  zIndex,
  onFocus,
  onClose,
  onDockBack,
  onCatalogUpdated,
  onToolRunComplete,
  onOpenCodeInEditor,
  onAskAgentUpgrade,
}) => {
  const [rect, setRect] = useState({ x: 310, y: 74, w: 460, h: 580 });
  const dragRef = useRef<{
    mode: 'move' | 'resize';
    sx: number;
    sy: number;
    ox: number;
    oy: number;
    ow: number;
    oh: number;
  } | null>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const d = dragRef.current;
      if (d.mode === 'move') {
        setRect((r) => ({
          ...r,
          x: Math.max(8, Math.min(window.innerWidth - 160, d.ox + e.clientX - d.sx)),
          y: Math.max(36, Math.min(window.innerHeight - 80, d.oy + e.clientY - d.sy)),
        }));
      } else {
        setRect((r) => ({
          ...r,
          w: Math.max(360, Math.min(window.innerWidth - r.x - 12, d.ow + e.clientX - d.sx)),
          h: Math.max(360, Math.min(window.innerHeight - r.y - 12, d.oh + e.clientY - d.sy)),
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
  }, []);

  return (
    <div
      className="gis-float-win"
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex }}
      onMouseDown={onFocus}
    >
      <div
        className="gis-float-win-header"
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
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
        <Wrench size={13} color="var(--accent)" />
        <span className="gis-float-win-title">{tool.name}</span>
        {tool.isUpgraded && <span className="tb-mini-tag upgraded">已升级</span>}
        <button className="icon-btn" onClick={onClose} title="关闭浮窗">
          <X size={13} />
        </button>
      </div>
      <div className="gis-float-win-body">
        <ToolRunnerView
          key={tool.id}
          tool={tool}
          locale={locale}
          layers={layers}
          activeLayerId={activeLayerId}
          onImportToolLayer={onImportToolLayer}
          catalog={catalog}
          categories={categories}
          isFloating
          initialParams={initialParams}
          initialCode={initialCode}
          onDockBack={onDockBack}
          onCloseFloat={onClose}
          onCatalogUpdated={onCatalogUpdated}
          onToolRunComplete={onToolRunComplete}
          onOpenCodeInEditor={onOpenCodeInEditor}
          onAskAgentUpgrade={onAskAgentUpgrade}
        />
      </div>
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
    </div>
  );
};

/* ---------------- Main Left Sidebar Toolbox Panel (Plan A) ---------------- */

export interface ToolboxPanelProps {
  locale: UiLocale;
  toolboxCatalog: ToolboxCatalogResponse | null;
  loading: boolean;
  layers: GeoLayer[];
  activeLayerId?: string | null;
  onImportToolLayer: (file: File) => Promise<GeoLayer>;
  workspaceCatalog: CatalogResult | null;
  selectedToolId: string | null;
  dockedDraft?: { toolId: string; params: Record<string, unknown>; code: string } | null;
  onSelectToolId: (id: string | null) => void;
  onRefreshCatalog: () => void;
  onCatalogUpdated: (cat: ToolboxCatalogResponse) => void;
  onPopOutTool: (tool: ToolboxToolDef, params: Record<string, unknown>, draftCode: string) => void;
  onToolRunComplete: (res: ToolboxRunResult) => void;
  onOpenCodeInEditor: (filename: string, code: string) => void;
  onAskAgentUpgrade: (prompt: string) => void;
  onOpenQuickStats: () => void;
  onOpenAnalyticsWin: () => void;
}

const STARTER_NEW_TOOL_CODE = `# 自定义 GIS Studio 分析工具
gdf = studio.get_layer(PARAMS["layer"])
col = PARAMS["field"]
s = pd.to_numeric(gdf[col], errors="coerce").dropna()
print(f"字段 {col} 样本量={len(s)}, 均值={s.mean():.4f}, 标准差={s.std():.4f}")

# 推送到「数据分析结果小窗」并联动地图
studio.emit_analytics({
    "title": f"自定义分析 · {col}",
    "metrics": [
        {"label": "样本量", "value": int(len(s))},
        {"label": "均值", "value": round(float(s.mean()), 4), "tone": "accent"},
        {"label": "标准差", "value": round(float(s.std()), 4)},
    ],
    "figures": [],
    "table": {"columns": ["指标", "数值"], "rows": [{"指标": "均值", "数值": round(float(s.mean()), 4)}]},
    "mapLayer": PARAMS["layer"],
    "mapFields": [{"field": col, "label": col, "ramp": "Viridis", "mode": "2d"}],
})
`;

const STARTER_NEW_SCHEMA = JSON.stringify(
  [
    { key: 'layer', label: '输入矢量图层', type: 'vector_layer', required: true },
    { key: 'field', label: '分析字段', type: 'field', sourceParam: 'layer', required: true },
  ],
  null,
  2,
);

export const ToolboxPanel: React.FC<ToolboxPanelProps> = ({
  locale,
  toolboxCatalog,
  loading,
  layers,
  activeLayerId,
  onImportToolLayer,
  workspaceCatalog,
  selectedToolId,
  dockedDraft,
  onSelectToolId,
  onRefreshCatalog,
  onCatalogUpdated,
  onPopOutTool,
  onToolRunComplete,
  onOpenCodeInEditor,
  onAskAgentUpgrade,
  onOpenQuickStats,
  onOpenAnalyticsWin,
}) => {
  const isZh = locale === 'zh';
  const [query, setQuery] = useState('');

  const [page, setPage] = useState<'tools' | 'favs' | 'history'>('tools');
  const [openCats, setOpenCats] = useState<Record<string, boolean>>({});
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FAV_STORAGE_KEY);
      return raw
        ? JSON.parse(raw).map((id: string) => (id === 'rs_ndvi' ? 'rs_spectral_indices' : id))
        : ['vec_buffer', 'rs_spectral_indices', 'cv_lcz_classify', 'cv_building_extract'];
    } catch {
      return ['vec_buffer', 'rs_spectral_indices', 'cv_lcz_classify', 'cv_building_extract'];
    }
  });

  // Create New Tool Modal State
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCat, setNewCat] = useState<ToolboxCategoryId>('geoai_cv');
  const [newSubcat, setNewSubcat] = useState('自定义工具');
  const [newDesc, setNewDesc] = useState('');
  const [newSchemaText, setNewSchemaText] = useState(STARTER_NEW_SCHEMA);
  const [newCode, setNewCode] = useState(STARTER_NEW_TOOL_CODE);
  const [createErr, setCreateErr] = useState('');
  const [createBusy, setCreateBusy] = useState(false);

  const toggleFav = (tid: string) => {
    setFavorites((prev) => {
      const next = prev.includes(tid) ? prev.filter((x) => x !== tid) : [...prev, tid];
      try {
        localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const categories = toolboxCatalog?.categories || [];
  const tools = toolboxCatalog?.tools || [];
  const selectedTool = useMemo(
    () => (selectedToolId ? tools.find((t) => t.id === selectedToolId) || null : null),
    [selectedToolId, tools],
  );

  const categoryStyle: Record<string, [string, typeof Wrench, string]> = {
    vector: ['矢量与空间分析', Layers, '#539af2'],
    rs: ['遥感影像处理', Satellite, '#27b399'],
    geoai_cv: ['影像分类与解译', ScanLine, '#a58bef'],
    terrain_3d: ['地形与三维', Mountain, '#d99849'],
    projection: ['坐标系与投影', Globe2, '#14b8a6'],
    data_analysis: ['数据分析', ChartNoAxesCombined, '#a399f6'],
    analytics: ['空间统计与建模', ChartScatter, '#49afcf'],
  };
  const order = ['geoai_cv', 'rs', 'vector', 'projection', 'terrain_3d', 'analytics', 'data_analysis'];
  const ordered = [...categories].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const filtered = tools
    .filter((t) => page !== 'favs' || favorites.includes(t.id))
    .map((t) => ({ t, n: rank(t, query) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .map((x) => x.t);
  const records = recent(workspaceCatalog?.root).flatMap((r) => {
    const t = filtered.find((x) => x.id === r.id);
    return t ? [{ r, t }] : [];
  });
  const row = (t: ToolboxToolDef) => {
    const fav = favorites.includes(t.id);
    const [, Icon, color] = categoryStyle[t.category] || ['', Wrench, 'var(--accent)'];
    return (
      <div key={t.id} className="tb-tool-row gp-row">
        <button
          className="gp-name"
          title={t.name + '\n' + t.desc}
          data-tool={t.id}
          onClick={() => onSelectToolId(t.id)}
        >
          {query || page === 'favs' ? <Icon color={color} size={15} /> : <Wrench size={13} />}
          <span className="tb-tool-name">{nameOf(t, isZh)}</span>
          {(t.isCustom || t.isUpgraded) && <small>{t.isCustom ? '自定义' : '已升级'}</small>}
        </button>
        <button
          className={fav ? 'gold' : 'gp-star'}
          title={fav ? '取消收藏' : '收藏'}
          onClick={() => toggleFav(t.id)}
        >
          <Star size={14} fill={fav ? 'currentColor' : 'none'} />
        </button>
      </div>
    );
  };
  const handleCreateTool = async () => {
    setCreateErr('');
    if (!newName.trim() || !newCode.trim()) {
      setCreateErr(isZh ? '请填写工具名称与 Python 源码。' : 'Name and Python code are required.');
      return;
    }
    let parsedSchema: ToolboxParamSpec[] = [];
    try {
      const parsed = JSON.parse(newSchemaText || '[]');
      if (!Array.isArray(parsed)) throw new Error('应为数组');
      parsedSchema = parsed;
    } catch (e) {
      setCreateErr(isZh ? `参数 Schema JSON 格式错误：${e}` : `Invalid paramsSchema JSON: ${e}`);
      return;
    }
    setCreateBusy(true);
    try {
      const res = await saveCustomToolboxToolApi({
        name: newName.trim(),
        category: newCat,
        subcategory: newSubcat.trim() || '自定义工具',
        desc: newDesc.trim() || newName.trim(),
        paramsSchema: parsedSchema,
        code: newCode,
        author: 'User',
      });
      onCatalogUpdated(res.catalog);
      setCreating(false);
      setNewName('');
      setNewDesc('');
      setOpenCats((prev) => ({ ...prev, [newCat]: true }));
      onSelectToolId(res.tool.id);
    } catch (e) {
      setCreateErr(String(e instanceof Error ? e.message : e));
    } finally {
      setCreateBusy(false);
    }
  };

  const handleAskAgentCreate = () => {
    const prompt = isZh
      ? `请帮我写一个新的分析工具，并通过 \`gis_create_toolbox_tool\` 直接添加到对应的工具箱分类中（可选分类：geoai_cv / vector / rs / terrain_3d / analytics / data_analysis）。\n请先询问我想要实现什么遥感解译、OpenCV 视觉提取、地图投影/采样/分区统计等空间分析功能，然后帮我设计参数表单 (paramsSchema) 与可执行 Python 源码并注册到工具箱。`
      : `Please create a new GIS Studio Toolbox tool using \`gis_create_toolbox_tool\`. Ask me what analysis I need first.`;
    onAskAgentUpgrade(prompt);
  };

  // Plan A: Embedded Tool Runner View when a tool is selected
  if (selectedTool) {
    return (
      <aside className="sidebar tb-sidebar">
        <ToolRunnerView
          key={selectedTool.id}
          tool={selectedTool}
          locale={locale}
          layers={layers}
          activeLayerId={activeLayerId}
          onImportToolLayer={onImportToolLayer}
          catalog={workspaceCatalog}
          categories={categories}
          isFavorite={favorites.includes(selectedTool.id)}
          initialParams={dockedDraft?.toolId === selectedTool.id ? dockedDraft.params : undefined}
          initialCode={dockedDraft?.toolId === selectedTool.id ? dockedDraft.code : undefined}
          onToggleFavorite={toggleFav}
          onBack={() => onSelectToolId(null)}
          onPopOut={(t, p, c) => {
            onPopOutTool(t, p, c);
            onSelectToolId(null);
          }}
          onCatalogUpdated={onCatalogUpdated}
          onToolRunComplete={onToolRunComplete}
          onOpenCodeInEditor={onOpenCodeInEditor}
          onAskAgentUpgrade={onAskAgentUpgrade}
        />
      </aside>
    );
  }

  return (
    <aside className="sidebar tb-sidebar gp">
      <div className="gp-bar gp-head">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Wrench size={13} color="var(--accent)" />
          <span>{isZh ? '分析工具箱' : 'Analysis Toolbox'}</span>
          <span className="tree-count">
            {query ? (page === 'history' ? records : filtered).length : tools.length}
          </span>
        </span>
        <div style={{ display: 'flex', gap: 2 }}>
          <button
            className="icon-btn"
            onClick={() => setCreating((v) => !v)}
            title={isZh ? '新建自定义工具' : 'Create Custom Tool'}
          >
            <Plus size={14} />
          </button>
          <button
            className="icon-btn"
            onClick={handleAskAgentCreate}
            title={isZh ? '让 AI 智能体编写并添加新工具到工具箱' : 'Ask AI Agent to Create Tool'}
          >
            <Sparkles size={13} color="#A78BFA" />
          </button>
          <button
            className="icon-btn"
            onClick={onRefreshCatalog}
            title={isZh ? '刷新工具箱目录' : 'Refresh Toolbox'}
          >
            <RefreshCw size={12} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </div>
      {/* Inline Create Custom Tool Drawer */}
      {creating && (
        <div className="tb-create-drawer">
          <div className="tb-create-head">
            <span>{isZh ? '新建自定义分析工具' : 'New Custom Tool'}</span>
            <button className="icon-btn" onClick={() => setCreating(false)}>
              <X size={12} />
            </button>
          </div>
          <input
            type="text"
            className="tb-input"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={isZh ? '工具名称，如：城市热岛冷岛效应计算' : 'Tool Name'}
          />
          <div style={{ display: 'flex', gap: 5 }}>
            <select
              className="tb-input"
              value={newCat}
              onChange={(e) => setNewCat(e.target.value as ToolboxCategoryId)}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {isZh ? c.name : c.nameEn}
                </option>
              ))}
            </select>
            <input
              type="text"
              className="tb-input"
              value={newSubcat}
              onChange={(e) => setNewSubcat(e.target.value)}
              placeholder={isZh ? '子分类' : 'Subcategory'}
            />
          </div>
          <input
            type="text"
            className="tb-input"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder={isZh ? '一句话功能说明' : 'Description'}
          />
          <label className="tb-field-label">{isZh ? '参数 Schema (JSON)' : 'Params Schema (JSON)'}</label>
          <textarea
            className="tb-code-editor small"
            value={newSchemaText}
            onChange={(e) => setNewSchemaText(e.target.value)}
            spellCheck={false}
          />
          <label className="tb-field-label">{isZh ? 'Python 执行源码' : 'Python Source Code'}</label>
          <textarea
            className="tb-code-editor small"
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            spellCheck={false}
          />
          {createErr && <div className="tb-status-banner err">{createErr}</div>}
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn btn-primary compact-btn"
              style={{ flex: 1, justifyContent: 'center' }}
              disabled={createBusy}
              onClick={handleCreateTool}
            >
              <Save size={11} />
              <span>{isZh ? '注册到工具箱' : 'Register Tool'}</span>
            </button>
            <button className="btn compact-btn" onClick={() => setCreating(false)}>
              {isZh ? '取消' : 'Cancel'}
            </button>
          </div>
        </div>
      )}

      <div className="gp-search">
        <Search size={16} />
        <input
          className="tb-search-input"
          aria-label={isZh ? '搜索工具' : 'Search'}
          placeholder={isZh ? '搜索工具、算法或关键词' : 'Search tools or algorithms'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('');
            if (e.key === 'Enter' && query && filtered[0] && page !== 'history')
              onSelectToolId(filtered[0].id);
          }}
        />
        {query && (
          <button title={isZh ? '清空' : 'Clear'} onClick={() => setQuery('')}>
            <X size={14} />
          </button>
        )}
      </div>
      <nav>
        {(
          [
            ['tools', isZh ? '工具箱' : 'Toolboxes'],
            ['favs', isZh ? '收藏' : 'Favorites'],
            ['history', isZh ? '历史' : 'History'],
          ] as const
        ).map(([k, name]) => (
          <button
            key={k}
            aria-pressed={page === k}
            onClick={() => {
              setPage(k);
              setQuery('');
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      <div className="gp-scroll gp-tree" key={page + query}>
        {query && (
          <small>
            {(page === 'history' ? records : filtered).length}
            {isZh ? ' 项匹配' : ' matches'}
          </small>
        )}
        {loading && !tools.length ? (
          <p>
            <Loader2 size={18} className="spin" />
          </p>
        ) : page === 'history' ? (
          records.length ? (
            <>
              {records.map(({ t, r }, i) => (
                <button
                  key={i}
                  className="gp-record"
                  title={r.path || t.name}
                  onClick={() => {
                    const dk = historyKey(workspaceCatalog?.root) + ':' + t.id;
                    const old = drafts.get(dk);
                    const params = { ...initial(t, layers, activeLayerId), ...r.params };
                    if (params.output_name)
                      params.output_name = outputName(String(params.output_name), layers);
                    drafts.set(dk, {
                      params,
                      file: !!params.table_path,
                      prefix: old?.prefix || t.id,
                      persist: false,
                      editor: t.category === 'data_analysis',
                      code: old?.code,
                    });
                    onSelectToolId(t.id);
                  }}
                >
                  {r.ok ? <Check size={15} color="#36b687" /> : <X size={15} color="#e77a66" />}
                  <div>
                    {nameOf(t, isZh)}
                    <small>
                      {new Date(r.time).toLocaleString()} · {(r.elapsed / 1000).toFixed(2)} s
                    </small>
                  </div>
                  <ChevronRight size={15} />
                </button>
              ))}
              <button
                className="gp-clear"
                onClick={() => {
                  localStorage.removeItem(historyKey(workspaceCatalog?.root));
                  setPage('tools');
                }}
              >
                {isZh ? '清除运行记录' : 'Clear history'}
              </button>
            </>
          ) : (
            <p>{isZh ? '暂无运行记录' : 'No runs'}</p>
          )
        ) : !filtered.length ? (
          <p>
            {query
              ? isZh
                ? '没有匹配的工具，请尝试其他关键词。'
                : 'No matches. Try another keyword.'
              : isZh
                ? '点击工具旁的星标添加收藏'
                : 'Star a tool to save it here.'}
          </p>
        ) : query || page === 'favs' ? (
          filtered.map(row)
        ) : (
          ordered.map((c) => {
            const group = filtered.filter((t) => t.category === c.id);
            const isOpen = openCats[c.id];
            const [title, Icon, color] = categoryStyle[c.id] || [c.name, Wrench, 'var(--accent)'];
            return (
              <section key={c.id}>
                <button
                  className="gp-cat"
                  aria-expanded={!!isOpen}
                  onClick={() => setOpenCats({ ...openCats, [c.id]: !isOpen })}
                >
                  {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  <Icon size={18} color={color} />
                  <strong>{isZh ? title : c.nameEn}</strong>
                  <span>{group.length}</span>
                </button>
                {isOpen && (
                  <div className="gp-children">
                    {c.id === 'data_analysis'
                      ? Array.from(new Set(group.map((t) => t.subcategory))).map((name) => (
                          <div key={name}>
                            <div
                              style={{
                                color: 'var(--text-muted)',
                                fontSize: 11,
                                padding: '9px 10px 4px',
                                fontWeight: 600,
                              }}
                            >
                              {name}
                            </div>
                            {group.filter((t) => t.subcategory === name).map(row)}
                          </div>
                        ))
                      : group.map(row)}
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>
      <footer className="gp-quick">
        <button onClick={onOpenQuickStats}>
          <ChartColumn size={16} />
          {isZh ? '图层统计' : 'Layer stats'}
        </button>
        <button onClick={onOpenAnalyticsWin}>
          <ChartNoAxesCombined size={16} />
          {isZh ? '分析结果' : 'Results'}
        </button>
      </footer>
    </aside>
  );
};
