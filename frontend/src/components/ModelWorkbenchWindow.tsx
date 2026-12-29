import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  Box,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Compass,
  Copy,
  Cpu,
  Crosshair,
  Database,
  Download,
  Flame,
  Globe,
  Grid,
  Image as ImageIcon,
  Layers,
  Loader2,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Network,
  Play,
  Radar,
  RotateCcw,
  Save,
  Share2,
  Shield,
  Sliders,
  Sparkles,
  Table2,
  Terminal,
  Trees,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import {
  resetAnalyticsModelOverrideApi,
  runAnalyticsModelApi,
  saveAnalyticsModelOverrideApi,
  saveVaultItemApi,
  uploadSpatialFile,
} from '../api';
import { detectVariableRoles, isAuxiliaryColumn } from '../variableRoles';
import type { UiLocale } from '../i18n';
import type {
  AnalyticsMapFieldSpec,
  AnalyticsModelDef,
  AnalyticsModelRunResult,
  AnalyticsResultPayload,
  GeoLayer,
} from '../types';

export function renderModelIcon(iconKey: string, size = 18, color?: string) {
  const props = { size, color };
  switch (iconKey) {
    case 'trending':
      return <TrendingUp {...props} />;
    case 'globe':
      return <Globe {...props} />;
    case 'radar':
      return <Radar {...props} />;
    case 'layers':
      return <Layers {...props} />;
    case 'network':
      return <Network {...props} />;
    case 'trees':
      return <Trees {...props} />;
    case 'zap':
      return <Zap {...props} />;
    case 'flame':
      return <Flame {...props} />;
    case 'shield':
      return <Shield {...props} />;
    case 'sliders':
      return <Sliders {...props} />;
    case 'brain':
      return <Brain {...props} />;
    case 'cpu':
      return <Cpu {...props} />;
    case 'share2':
      return <Share2 {...props} />;
    case 'grid':
      return <Grid {...props} />;
    case 'compass':
      return <Compass {...props} />;
    default:
      return <Sparkles {...props} />;
  }
}

interface ModelWorkbenchWindowProps {
  onMapLayout?:(layer:string,field?:string)=>void;
  onLayout?: (figure: { title: string; dataUrl: string }) => void;
  suspended?: boolean;
  model: AnalyticsModelDef;
  instanceIndex: number;
  locale: UiLocale;
  layers: GeoLayer[];
  activeLayerId: string | null;
  initialResult?: AnalyticsResultPayload | null;
  zIndex: number;
  onFocus: () => void;
  onClose: () => void;
  onRunComplete: (res: AnalyticsModelRunResult) => void;
  onModelUpdated: (model: AnalyticsModelDef) => void;
  onSyncMapField: (layerName: string, spec: AnalyticsMapFieldSpec, mode: '2d' | '3d') => void;
  onZoomToLayerByName: (layerName: string) => void;
  onOpenCodeInEditor: (filename: string, code: string) => void;
  onVaultUpdated?: () => void;
  onLayerImported?: (layer: GeoLayer) => void;
}

export const ModelWorkbenchWindow: React.FC<ModelWorkbenchWindowProps> = ({
  model,
  instanceIndex,
  locale,
  layers,
  activeLayerId,
  initialResult,
  zIndex,
  onFocus,
  onClose,
  onRunComplete,
  onModelUpdated,
  onSyncMapField,
  onMapLayout,
  onLayout,
  suspended,
  onZoomToLayerByName,
  onOpenCodeInEditor,
  onVaultUpdated,
  onLayerImported,
}) => {
  const isZh = locale === 'zh';
  const [rect, setRect] = useState(() => {
    const offset = (instanceIndex % 4) * 26;
    const w = typeof window !== 'undefined' ? Math.min(1220, window.innerWidth - 60) : 980;
    const h = typeof window !== 'undefined' ? Math.min(820, window.innerHeight - 80) : 650;
    const x =
      typeof window !== 'undefined'
        ? Math.max(16, Math.round((window.innerWidth - w) / 2) + offset)
        : 120 + offset;
    const y = 48 + offset;
    return { x, y, w, h };
  });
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

  const vectorLayers = useMemo(
    () =>
      layers.filter(
        (l) => (l.layerType === 'vector' || l.layerType === 'table') && (l.numericColumns?.length || 0) >= 1,
      ),
    [layers],
  );

  // Pick initial vector layer with rich numeric columns (prefer active layer or grid layer)
  const defaultLayer = useMemo(() => {
    const active = vectorLayers.find((l) => l.id === activeLayerId);
    if (active && (active.numericColumns?.length || 0) >= 2) return active;
    const richest = [...vectorLayers].sort(
      (a, b) => (b.numericColumns?.length || 0) - (a.numericColumns?.length || 0),
    )[0];
    return active || richest || null;
  }, [vectorLayers, activeLayerId]);

  const [layerName, setLayerName] = useState<string>(defaultLayer?.name || '');
  const [targetField, setTargetField] = useState<string>('');
  const [featureFields, setFeatureFields] = useState<string[]>([]);
  const [paramVals, setParamVals] = useState<Record<string, unknown>>(() => {
    const init: Record<string, unknown> = {};
    for (const p of model.paramsSchema) {
      if (p.default !== undefined) init[p.key] = p.default;
    }
    return init;
  });
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [customTuningFolds, setCustomTuningFolds] = useState(false);
  const [roleHint, setRoleHint] = useState('');
  const [tableImportBusy, setTableImportBusy] = useState(false);
  const [tableImportMsg, setTableImportMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const tableInputRef = useRef<HTMLInputElement | null>(null);

  // Result & code state
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [runStdout, setRunStdout] = useState<string>('');
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [result, setResult] = useState<AnalyticsResultPayload | null>(initialResult || null);
  const [rightTab, setRightTab] = useState<'figures' | 'table' | 'code' | 'logs'>('figures');
  const [figIdx, setFigIdx] = useState(0);
  const [activeMapField, setActiveMapField] = useState<string>('');
  const [map3dMode, setMap3dMode] = useState<'2d' | '3d'>('2d');
  const [sortCol, setSortCol] = useState<string>('');
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [zoomLightbox, setZoomLightbox] = useState(false);
  const [copiedCsv, setCopiedCsv] = useState(false);
  const [archivedMsg, setArchivedMsg] = useState('');

  // Editable code override
  const [codeDraft, setCodeDraft] = useState<string>(model.code);
  const [codeSaving, setCodeSaving] = useState(false);
  const [codeNotice, setCodeNotice] = useState('');

  const selectedLayer = useMemo(
    () => vectorLayers.find((l) => l.name === layerName) || defaultLayer || null,
    [vectorLayers, layerName, defaultLayer],
  );
  const numericCols = useMemo(() => selectedLayer?.numericColumns || [], [selectedLayer]);
  const featureCandidates = useMemo(() => {
    const filtered = numericCols.filter((c) => c !== targetField && !isAuxiliaryColumn(c));
    return filtered.length ? filtered : numericCols.filter((c) => c !== targetField);
  }, [numericCols, targetField]);

  // Auto-sync layer, intelligently detect target Y and feature X roles when layer changes
  useEffect(() => {
    if (!selectedLayer) return;
    if (layerName !== selectedLayer.name) setLayerName(selectedLayer.name);
    const nums = selectedLayer.numericColumns || [];
    if (!nums.length) {
      setTargetField('');
      setFeatureFields([]);
      setRoleHint('当前图层没有数值字段，请导入包含数值列的 CSV / XLSX 属性表或带经纬度的点数据。');
      return;
    }
    const roles = detectVariableRoles(nums, selectedLayer.columnStats);
    setTargetField(roles.target);
    setFeatureFields(roles.features);
    setRoleHint(roles.reason);
  }, [selectedLayer?.id]);

  // Keep feature list excluding targetField and auxiliary columns when user changes Y
  const handleTargetChange = (nextY: string) => {
    setTargetField(nextY);
    const roles = detectVariableRoles(numericCols, selectedLayer?.columnStats, {
      previousTarget: nextY,
      previousFeatures: featureFields,
      preferPrevious: true,
    });
    const cleaned = roles.features.filter((c) => c !== nextY && !isAuxiliaryColumn(c));
    const fallback = numericCols.filter((c) => c !== nextY && !isAuxiliaryColumn(c));
    setFeatureFields(cleaned.length ? cleaned : fallback);
    setRoleHint(`已手动切换因变量 Y 为「${nextY}」，自变量 X 已自动排除该列与编号/坐标辅助列，可继续勾选调整。`);
  };

  const handleImportTable = async (file: File) => {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!['csv', 'xlsx', 'xls'].includes(ext)) {
      setTableImportMsg({
        kind: 'err',
        text: '仅支持 .csv / .xlsx / .xls 表格文件（含经纬度列会自动生成空间点图层）。',
      });
      return;
    }
    setTableImportBusy(true);
    setTableImportMsg(null);
    try {
      const res: any = await uploadSpatialFile(file);
      const layer = res?.layer as GeoLayer | undefined;
      const payload = layer || res;
      if (payload && payload.name) {
        if (onLayerImported) onLayerImported(payload as GeoLayer);
        setLayerName(payload.name);
        const nums = payload.numericColumns || [];
        const roles = detectVariableRoles(nums, payload.columnStats);
        setTargetField(roles.target);
        setFeatureFields(roles.features);
        setRoleHint(roles.reason);
        const tip =
          payload.dataKind === 'table' || res?.dataKind === 'table'
            ? '已作为纯属性表导入，建模时将自动跳过空间交叉验证。'
            : res?.message || '已导入为空间数据图层，可同时开启空间交叉验证。';
        setTableImportMsg({ kind: 'ok', text: `已导入「${payload.name}」：${nums.length} 个数值字段。${tip}` });
      } else {
        setTableImportMsg({ kind: 'err', text: res?.message || res?.error || '文件已上传，但未返回可用图层。' });
      }
    } catch (e: any) {
      setTableImportMsg({ kind: 'err', text: e?.message || String(e) || '表格导入失败' });
    } finally {
      setTableImportBusy(false);
    }
  };

  useEffect(() => {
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
          w: Math.max(720, Math.min(window.innerWidth - r.x - 10, d.ow + e.clientX - d.sx)),
          h: Math.max(480, Math.min(window.innerHeight - r.y - 10, d.oh + e.clientY - d.sy)),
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

  const cfgGroups = useMemo(() => {
    const skip = new Set(['数据划分与验证', '嵌套调参', '空间交叉验证', '输出设置']);
    const order: string[] = [];
    const buckets: Record<string, typeof model.paramsSchema> = {};
    for (const p of model.paramsSchema) {
      const g = p.group || '模型超参数';
      if (skip.has(g)) continue;
      if (!buckets[g]) {
        buckets[g] = [];
        order.push(g);
      }
      buckets[g].push(p);
    }
    return order.map((name) => ({ name, params: buckets[name] }));
  }, [model.paramsSchema]);
  const splitParams = useMemo(
    () => model.paramsSchema.filter((p) => p.group === '数据划分与验证'),
    [model.paramsSchema],
  );
  const tuningParams = useMemo(
    () => model.paramsSchema.filter((p) => p.group === '嵌套调参'),
    [model.paramsSchema],
  );
  const spatialParams = useMemo(
    () => model.paramsSchema.filter((p) => p.group === '空间交叉验证'),
    [model.paramsSchema],
  );
  const outputParams = useMemo(
    () => model.paramsSchema.filter((p) => p.group === '输出设置'),
    [model.paramsSchema],
  );
  const PREPROCESS_KEYS = ['preprocessing_mode', 'scaling_method'];
  const preprocessModeParam = splitParams.find((p) => p.key === 'preprocessing_mode');
  const scalingMethodParam = splitParams.find((p) => p.key === 'scaling_method');
  const preprocessParams = splitParams.filter((p) => PREPROCESS_KEYS.includes(p.key));
  const testSizeParam = splitParams.find((p) => p.key === 'test_size');
  const cvFoldsParam = splitParams.find((p) => p.key === 'cv_folds');
  const otherSplitParams = splitParams.filter(
    (p) => !['test_size', 'cv_folds', ...PREPROCESS_KEYS].includes(p.key),
  );
  const searchMethodParam = tuningParams.find((p) => p.key === 'search_method');
  const tuningFoldsParam = tuningParams.find((p) => p.key === 'tuning_cv_folds');
  const currentSearch = String(paramVals.search_method ?? searchMethodParam?.default ?? 'fixed');
  const searchDetails = tuningParams.filter(
    (p) => !['search_method', 'parameter_ranges', 'parameter_choices', 'tuning_cv_folds'].includes(p.key),
  );
  const rangeParams = tuningParams.filter((p) => ['parameter_ranges', 'parameter_choices'].includes(p.key));
  const hasSearchDetails = currentSearch !== 'fixed';
  const tuningFoldVal = Math.max(
    2,
    Math.min(20, Number(paramVals.tuning_cv_folds ?? tuningFoldsParam?.default ?? 10) || 10),
  );
  const showCustomTuningFolds = customTuningFolds || tuningFoldVal !== 10;
  const spatialEnabled = Boolean(paramVals.spatial_cv_enabled);
  const cvFoldChoices = [5, 10, 15, 20].filter(
    (n) =>
      (!cvFoldsParam || cvFoldsParam.min === undefined || n >= cvFoldsParam.min) &&
      (!cvFoldsParam || cvFoldsParam.max === undefined || n <= cvFoldsParam.max),
  );
  const testSizeChoices = [0.1, 0.2, 0.3, 0.4].filter(
    (v) =>
      (!testSizeParam || testSizeParam.min === undefined || v >= testSizeParam.min) &&
      (!testSizeParam || testSizeParam.max === undefined || v <= testSizeParam.max),
  );
  const prepMode = String(paramVals.preprocessing_mode ?? preprocessModeParam?.default ?? 'standardize');
  const testSizeVal = Number(paramVals.test_size ?? testSizeParam?.default ?? 0.2) || 0.2;
  const tuningIx = 5 + cfgGroups.length;
  const evalIx = tuningIx + (searchMethodParam ? 1 : 0);
  const spatialIx = evalIx + (cvFoldsParam ? 1 : 0);
  const outputIx = spatialIx + (spatialParams.length > 0 ? 1 : 0);

  const sortedRows = useMemo(() => {
    const rows = result?.table?.rows || [];
    if (!sortCol) return rows;
    return [...rows].sort((a, b) => {
      const av = a[sortCol];
      const bv = b[sortCol];
      const an = Number(av);
      const bn = Number(bv);
      if (!Number.isNaN(an) && !Number.isNaN(bn)) return sortAsc ? an - bn : bn - an;
      return sortAsc
        ? String(av ?? '').localeCompare(String(bv ?? ''))
        : String(bv ?? '').localeCompare(String(av ?? ''));
    });
  }, [result, sortCol, sortAsc]);

  const activeFig = result?.figures?.[figIdx] || result?.figures?.[0] || null;

  const diagnostics = useMemo(() => {
    const rows = selectedLayer?.rows || [];
    const valid = (v: unknown) => v != null && String(v).trim() !== '' && Number.isFinite(Number(v));
    const names = [
      ...new Set([...(model.supportsTarget ? [targetField] : []), ...featureFields].filter(Boolean)),
    ];
    const columns = names.map((k) => {
      const values = rows
        .map((r) => r[k])
        .filter(valid)
        .map(Number);
      const lo = values.reduce((a, b) => Math.min(a, b), Infinity),
        hi = values.reduce((a, b) => Math.max(a, b), -Infinity);
      return {
        k,
        missing: rows.length - values.length,
        range: values.length ? [lo, hi].map((v) => +v.toPrecision(6)).join(' ～ ') : '—',
        constant: lo === hi,
      };
    });
    const complete = rows.filter((r) => names.every((k) => valid(r[k]))).length;
    return { columns, count: rows.length, complete, test: Math.ceil(complete * testSizeVal) };
  }, [selectedLayer, model.supportsTarget, targetField, featureFields, testSizeVal]);
  const handleRun = async () => {
    if (!selectedLayer) {
      setRunError(
        isZh
          ? '当前工作区暂无包含数值字段的矢量图层，请先加载或生成矢量/渔网图层。'
          : 'No vector layer with numeric fields available.',
      );
      return;
    }
    if (featureFields.length < model.minFeatures) {
      setRunError(
        isZh
          ? `请至少勾选 ${model.minFeatures} 个自变量特征 X。`
          : `Select at least ${model.minFeatures} feature(s).`,
      );
      return;
    }
    setRunning(true);
    setRunError(null);
    setArchivedMsg('');
    try {
      const fullParams: Record<string, unknown> = {
        ...paramVals,
        layer: selectedLayer.name,
        target_field: targetField,
        feature_fields: featureFields,
      };
      const codeOverride = codeDraft.trim() !== model.code.trim() ? codeDraft : undefined;
      const res = await runAnalyticsModelApi({
        modelId: model.id,
        params: fullParams,
        code: codeOverride,
      });
      setElapsedMs(res.elapsedMs);
      setRunStdout([res.stdout, res.stderr].filter(Boolean).join('\n'));
      if (!res.ok) {
        setRunError(res.error || '模型运行失败');
        setRightTab('logs');
      } else {
        setResult(res.analytics || null);
        setFigIdx(0);
        setSortCol('');
        if (res.analytics?.mapFields?.length) {
          setActiveMapField(res.analytics.mapFields[0].field);
          setMap3dMode(res.analytics.mapFields[0].mode || '2d');
        }
        setRightTab(res.analytics?.figures?.length ? 'figures' : 'table');
      }
      onRunComplete(res);
      if (res.sourceCode) {
        onOpenCodeInEditor(`model_${model.id}.py`, res.sourceCode);
      }
    } catch (err) {
      setRunError(String(err instanceof Error ? err.message : err));
      setRightTab('logs');
    } finally {
      setRunning(false);
    }
  };

  const handleSaveCodeOverride = async () => {
    setCodeSaving(true);
    setCodeNotice('');
    try {
      const res = await saveAnalyticsModelOverrideApi(model.id, codeDraft);
      onModelUpdated(res.model);
      setCodeNotice(isZh ? '已保存并升级本模型源码' : 'Saved model source');
    } catch (e) {
      setCodeNotice(String(e instanceof Error ? e.message : e));
    } finally {
      setCodeSaving(false);
    }
  };

  const handleResetCode = async () => {
    setCodeSaving(true);
    setCodeNotice('');
    try {
      const res = await resetAnalyticsModelOverrideApi(model.id);
      setCodeDraft(res.model.code);
      onModelUpdated(res.model);
      setCodeNotice(isZh ? '已恢复内置科研默认代码' : 'Restored default');
    } catch (e) {
      setCodeNotice(String(e instanceof Error ? e.message : e));
    } finally {
      setCodeSaving(false);
    }
  };

  const handleDownloadFig = () => {
    if (!activeFig?.dataUrl) return;
    const a = document.createElement('a');
    a.href = activeFig.dataUrl;
    a.download = `${model.id}_${(activeFig.title || 'figure').replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_')}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleCopyCsv = async () => {
    if (!result?.table?.columns?.length) return;
    const cols = result.table.columns;
    const lines = [
      cols.join(','),
      ...sortedRows.map((r) => cols.map((c) => JSON.stringify(r[c] ?? '')).join(',')),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedCsv(true);
      setTimeout(() => setCopiedCsv(false), 1800);
    } catch {}
  };

  const handleArchive = async () => {
    if (!result) return;
    try {
      await saveVaultItemApi({
        title: result.title,
        category: 'ml_shap',
        summary: (result.metrics || []).map((m) => `${m.label}: ${m.value}`).join(' · '),
        layerName: result.mapLayer || undefined,
        previewDataUrl: activeFig?.dataUrl,
        sourceCode: result.sourceCode,
        language: 'python',
        tags: [model.badge, model.name],
      });
      setArchivedMsg(isZh ? '已归档至结果仓库' : 'Saved to Vault');
      onVaultUpdated?.();
    } catch (e) {
      setArchivedMsg(String(e instanceof Error ? e.message : e));
    }
  };

  const splitParamLabel = (raw: string, key: string) => {
    const m = raw.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
    if (m && m[1].trim()) return { name: m[1].trim(), code: m[2].trim() };
    return { name: raw, code: key };
  };

  const renderParamField = (p: (typeof model.paramsSchema)[number], opts?: { wide?: boolean }) => {
    const val = paramVals[p.key] ?? p.default ?? '';
    const { name, code } = splitParamLabel(p.label || p.key, p.key);
    const isJsonField = p.key === 'parameter_ranges' || p.key === 'parameter_choices';
    if (p.type === 'boolean') {
      return (
        <div key={p.key} className="mwb-field mwb-field-switch">
          <div className="mwb-field-head">
            <span>{name}</span>
            <code>{code}</code>
          </div>
          <button
            type="button"
            className={`mwb-switch ${Boolean(val) ? 'on' : ''}`}
            aria-pressed={Boolean(val)}
            onClick={() => setParamVals((prev) => ({ ...prev, [p.key]: !Boolean(prev[p.key]) }))}
          >
            <i />
          </button>
        </div>
      );
    }
    let control: React.ReactNode;
    if (p.type === 'select') {
      control = (
        <select
          className="mwb-input"
          value={String(val)}
          onChange={(e) => setParamVals((prev) => ({ ...prev, [p.key]: e.target.value }))}
        >
          {(p.options || []).map((opt) => {
            const v = typeof opt === 'string' ? opt : opt.value;
            const lbl = typeof opt === 'string' ? opt : opt.label;
            return (
              <option key={v} value={v}>
                {lbl}
              </option>
            );
          })}
        </select>
      );
    } else if (p.type === 'number') {
      control = (
        <div className="mwb-num-wrap">
          <input
            type="number"
            className="mwb-input mwb-input-num"
            min={p.min}
            max={p.max}
            step={p.step ?? 'any'}
            value={val === '' ? '' : Number(val)}
            onChange={(e) =>
              setParamVals((prev) => ({ ...prev, [p.key]: e.target.value === '' ? '' : Number(e.target.value) }))
            }
          />
        </div>
      );
    } else if (isJsonField) {
      control = (
        <textarea
          className="mwb-input mwb-textarea"
          rows={4}
          spellCheck={false}
          placeholder={
            p.placeholder ||
            (p.key === 'parameter_ranges'
              ? '{"n_estimators":{"min":100,"max":300,"step":50}}'
              : '{"loss":["linear","square"]}')
          }
          value={String(val)}
          onChange={(e) => setParamVals((prev) => ({ ...prev, [p.key]: e.target.value }))}
        />
      );
    } else {
      control = (
        <input
          type="text"
          className="mwb-input"
          placeholder={p.placeholder || ''}
          value={String(val)}
          onChange={(e) => setParamVals((prev) => ({ ...prev, [p.key]: e.target.value }))}
        />
      );
    }
    return (
      <div key={p.key} className={`mwb-field ${opts?.wide || isJsonField ? 'wide' : ''}`}>
        <div className="mwb-field-head">
          <span>{name}</span>
          <code>{code}</code>
        </div>
        {control}
      </div>
    );
  };

  const renderChoiceCards = (
    p: (typeof model.paramsSchema)[number] | undefined,
    descMap: Record<string, string>,
  ) => {
    if (!p || !(p.options || []).length) return null;
    const current = String(paramVals[p.key] ?? p.default ?? '');
    return (
      <div className="mwb-strategy-grid">
        {(p.options || []).map((opt) => {
          const v = typeof opt === 'string' ? opt : opt.value;
          const rawLbl = typeof opt === 'string' ? opt : opt.label;
          const clean = rawLbl.replace(/\s*\([^)]*\)\s*$/, '');
          const active = current === v;
          return (
            <button
              key={v}
              type="button"
              className={`mwb-strategy-card ${active ? 'active' : ''}`}
              aria-pressed={active}
              onClick={() => setParamVals((prev) => ({ ...prev, [p.key]: v }))}
            >
              <span className="mwb-strategy-radio">{active && <i />}</span>
              <strong>{clean}</strong>
              <small>{descMap[v] || (isZh ? '可选方案' : 'Option')}</small>
            </button>
          );
        })}
      </div>
    );
  };

  const renderSegmentedFolds = () => {
    if (!cvFoldsParam || cvFoldChoices.length === 0) return null;
    const val = Number(paramVals.cv_folds ?? cvFoldsParam.default ?? 10);
    return (
      <div className="mwb-field wide">
        <div className="mwb-field-head">
          <span>{splitParamLabel(cvFoldsParam.label, cvFoldsParam.key).name}</span>
          <code>cv_folds</code>
        </div>
        <div className="mwb-seg-row">
          {cvFoldChoices.map((n) => (
            <button
              key={n}
              type="button"
              className={`mwb-seg ${val === n ? 'active' : ''}`}
              onClick={() => setParamVals((prev) => ({ ...prev, cv_folds: n }))}
            >
              {n} 折
            </button>
          ))}
        </div>
      </div>
    );
  };

  const renderSegmentedTestSize = () => {
    if (!testSizeParam || testSizeChoices.length === 0) return null;
    const val = Number(paramVals.test_size ?? testSizeParam.default ?? 0.2);
    return (
      <div className="mwb-field wide">
        <div className="mwb-field-head">
          <span>{splitParamLabel(testSizeParam.label, testSizeParam.key).name}</span>
          <code>test_size</code>
        </div>
        <div className="mwb-seg-row">
          {testSizeChoices.map((v) => (
            <button
              key={v}
              type="button"
              className={`mwb-seg ${Math.abs(val - v) < 0.001 ? 'active' : ''}`}
              onClick={() => setParamVals((prev) => ({ ...prev, test_size: v }))}
            >
              {Math.round(v * 100)}%
            </button>
          ))}
        </div>
      </div>
    );
  };

  if (suspended) return null;
  const winStyle: React.CSSProperties = maximized
    ? { left: 16, top: 42, width: 'calc(100vw - 32px)', height: 'calc(100vh - 58px)', zIndex }
    : { left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex };

  return (
    <>
      <div
        className="gis-float-win mwb-win"
        style={{ ...winStyle, ['--mwb-accent' as string]: model.accent }}
        onMouseDown={onFocus}
      >
        {/* Top Titlebar */}
        <div
          className="mwb-header"
          onMouseDown={(e) => {
            if (maximized || (e.target as HTMLElement).closest('button')) return;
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
          <span
            className="mwb-header-icon"
            style={{ background: `${model.accent}22`, borderColor: `${model.accent}55`, color: model.accent }}
          >
            {renderModelIcon(model.iconKey, 15, model.accent)}
          </span>
          <div className="mwb-header-titles">
            <span className="mwb-header-name">{model.name}</span>
            <span className="mwb-header-sub">
              {model.badge} · {model.nameEn.split(' (')[0]}
            </span>
          </div>
          {elapsedMs !== null && (
            <span className="mwb-time-pill">
              {elapsedMs < 1000 ? `${elapsedMs} ms` : `${(elapsedMs / 1000).toFixed(2)} s`}
            </span>
          )}
          <button
            className={`mwb-head-btn ${rightTab === 'code' ? 'active' : ''}`}
            onClick={() =>
              setRightTab((t) => (t === 'code' ? (result?.figures?.length ? 'figures' : 'table') : 'code'))
            }
            title={isZh ? '查看/编辑本模型 Python 源码' : 'Edit Model Source'}
          >
            <Code2 size={13} />
            <span>{isZh ? '模型源码' : 'Source'}</span>
          </button>
          <button
            className="mwb-icon-btn"
            onClick={() => setMaximized((v) => !v)}
            title={maximized ? (isZh ? '还原' : 'Restore') : isZh ? '最大化' : 'Maximize'}
          >
            {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button className="mwb-icon-btn close" onClick={onClose} title={isZh ? '关闭工作台' : 'Close'}>
            <X size={14} />
          </button>
        </div>

        {/* Dual-Pane Body: Left = Parameter Configuration, Right = Results View */}
        <div className="mwb-split">
          {/* LEFT PANE: Scientific Parameter Configurator */}
          <div className="mwb-left">
            <div className="mwb-left-scroll">
              <div className="mwb-flow-hint mwb-flow-strip">
                <span className="active">
                  <b>流程</b>
                  {isZh ? '数据导入' : 'Data'}
                </span>
                <i>→</i>
                <span>{isZh ? '划分' : 'Split'}</span>
                <i>→</i>
                <span>{isZh ? '预处理' : 'Scale'}</span>
                <i>→</i>
                <span>{isZh ? '模型' : 'Model'}</span>
                <i>→</i>
                <span>{isZh ? '调参' : 'Tune'}</span>
                <i>→</i>
                <span>{isZh ? '评估' : 'Eval'}</span>
              </div>

              {/* 01 DATA SOURCE */}
              <section className="mwb-card">
                <div className="mwb-card-head">
                  <span className="mwb-card-ix">01</span>
                  <div className="mwb-card-headtext">
                    <strong>{isZh ? '数据源绑定' : 'Data Source'}</strong>
                    <small>{isZh ? '选择参与建模的图层与目标因变量' : 'Pick layer and target variable'}</small>
                  </div>
                </div>
                <div className="mwb-field-grid">
                  <div className="mwb-field wide">
                    <div className="mwb-field-head">
                      <span>
                        {isZh
                          ? '分析图层 / 属性表（矢量、渔网、CSV/XLSX）'
                          : 'Input Layer / Table (vector, fishnet, CSV/XLSX)'}
                      </span>
                      <code>layer</code>
                    </div>
                    <select
                      className="mwb-input"
                      value={selectedLayer?.name || ''}
                      onChange={(e) => {
                        const next = vectorLayers.find((l) => l.name === e.target.value);
                        setLayerName(e.target.value);
                        if (next?.numericColumns?.length) {
                          const roles = detectVariableRoles(next.numericColumns, next.columnStats);
                          setTargetField(roles.target);
                          setFeatureFields(roles.features);
                          setRoleHint(roles.reason);
                        }
                      }}
                    >
                      {vectorLayers.length === 0 && (
                        <option value="">
                          {isZh
                            ? '(暂无可用图层，请导入 CSV/XLSX 或矢量数据)'
                            : '(No layer — import CSV/XLSX or vector data)'}
                        </option>
                      )}
                      {vectorLayers.map((l) => (
                        <option key={l.id} value={l.name}>
                          {l.name} ({l.featureCount} {l.layerType === 'table' ? '行' : '要素'} ·{' '}
                          {l.numericColumns?.length || 0} 数值列)
                        </option>
                      ))}
                    </select>
                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' }}
                    >
                      <input
                        ref={tableInputRef}
                        type="file"
                        accept=".csv,.xlsx,.xls"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleImportTable(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        className="btn-xs"
                        disabled={tableImportBusy}
                        onClick={() => tableInputRef.current?.click()}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      >
                        <Table2 size={12} />
                        <span>{tableImportBusy ? '正在导入...' : '导入 CSV / XLSX 属性表'}</span>
                      </button>
                      <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                        支持 .csv / .xlsx / .xls；含经纬度列自动生成点图层，纯属性表直接参与建模
                      </span>
                    </div>
                    {tableImportMsg && (
                      <div
                        style={{
                          marginTop: 5,
                          fontSize: 11,
                          color: tableImportMsg.kind === 'ok' ? '#22C55E' : '#F87171',
                        }}
                      >
                        {tableImportMsg.text}
                      </div>
                    )}
                    {roleHint && (
                      <div style={{ marginTop: 5, fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                        智能变量识别：{roleHint}
                      </div>
                    )}
                  </div>

                  {model.supportsTarget && numericCols.length > 0 && (
                    <div className="mwb-field wide">
                      <div className="mwb-field-head">
                        <span>{isZh ? '目标因变量' : 'Target Variable'}</span>
                        <code>Y · {targetField || '—'}</code>
                      </div>
                      <select
                        className="mwb-input"
                        value={targetField}
                        onChange={(e) => handleTargetChange(e.target.value)}
                      >
                        {numericCols.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </section>

              {/* 02 FEATURES */}
              <section className="mwb-card">
                <div className="mwb-card-head">
                  <span className="mwb-card-ix">02</span>
                  <div className="mwb-card-headtext">
                    <strong>{isZh ? '特征自变量 X' : 'Feature Variables X'}</strong>
                    <small>
                      {isZh
                        ? `已选 ${featureFields.length} 个特征，至少需要 ${model.minFeatures} 个`
                        : `${featureFields.length} selected · min ${model.minFeatures}`}
                    </small>
                  </div>
                  <span className="mwb-count-pill">
                    {featureFields.length}/{featureCandidates.length}
                  </span>
                </div>
                {numericCols.length === 0 ? (
                  <div className="mwb-info-note">
                    {isZh
                      ? '当前图层没有数值字段，请先加载带数值列的矢量图层。'
                      : 'No numeric fields in current layer.'}
                  </div>
                ) : (
                  <>
                    <div className="mwb-feat-toolbar">
                      <span>{isZh ? '点击勾选参与建模的特征' : 'Select features for modeling'}</span>
                      <div className="mwb-feat-acts">
                        <button type="button" onClick={() => setFeatureFields(featureCandidates)}>
                          {isZh ? '全选' : 'All'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setFeatureFields(featureCandidates.filter((c) => !featureFields.includes(c)))
                          }
                        >
                          {isZh ? '反选' : 'Invert'}
                        </button>
                        <button type="button" onClick={() => setFeatureFields([])}>
                          {isZh ? '清空' : 'Clear'}
                        </button>
                      </div>
                    </div>
                    <div className="mwb-feat-list">
                      {featureCandidates.map((col) => {
                        const active = featureFields.includes(col);
                        return (
                          <button
                            key={col}
                            type="button"
                            className={`mwb-feat-item ${active ? 'active' : ''}`}
                            onClick={() =>
                              setFeatureFields((prev) =>
                                prev.includes(col) ? prev.filter((x) => x !== col) : [...prev, col],
                              )
                            }
                          >
                            <span className="mwb-checkbox">{active && <Check size={11} />}</span>
                            <span className="mwb-feat-name">{col}</span>
                            <em>数值</em>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </section>

              {/* 03 SPLIT */}
              {(testSizeParam || otherSplitParams.length > 0) && (
                <section className="mwb-card">
                  <div className="mwb-card-head">
                    <span className="mwb-card-ix">03</span>
                    <div className="mwb-card-headtext">
                      <strong>{isZh ? '训练集 / 测试集划分' : 'Train / Test Split'}</strong>
                      <small>
                        {isZh
                          ? '先划分独立测试集，后续缩放、调参与评估只在训练集上进行'
                          : 'Hold out test set first; train only on the rest'}
                      </small>
                    </div>
                  </div>
                  {testSizeParam && (
                    <>
                      {renderSegmentedTestSize()}
                      <div className="mwb-split-bar" aria-hidden="true">
                        <div
                          className="train"
                          style={{ width: `${Math.max(30, Math.min(95, (1 - testSizeVal) * 100))}%` }}
                        >
                          <span>
                            {isZh ? '训练集' : 'Train'} {Math.round((1 - testSizeVal) * 100)}%
                          </span>
                        </div>
                        <div
                          className="test"
                          style={{ width: `${Math.max(5, Math.min(70, testSizeVal * 100))}%` }}
                        >
                          <span>
                            {isZh ? '测试集' : 'Test'} {Math.round(testSizeVal * 100)}%
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                  {otherSplitParams.length > 0 && (
                    <div className="mwb-field-grid mwb-field-grid-gap">
                      {otherSplitParams.map((p) => renderParamField(p))}
                    </div>
                  )}
                </section>
              )}

              {/* 04 PREPROCESS */}
              {preprocessParams.length > 0 && (
                <section className="mwb-card">
                  <div className="mwb-card-head">
                    <span className="mwb-card-ix">04</span>
                    <div className="mwb-card-headtext">
                      <strong>{isZh ? '数据预处理 · 标准化 / 归一化' : 'Preprocessing'}</strong>
                      <small>
                        {isZh
                          ? '缩放器仅在训练集上拟合，再变换测试集，避免信息泄漏'
                          : 'Fit scaler on train, transform test only'}
                      </small>
                    </div>
                  </div>
                  <div className="mwb-field">
                    <div className="mwb-field-head">
                      <span>{isZh ? '是否执行特征缩放' : 'Scaling Mode'}</span>
                      <code>preprocessing_mode</code>
                    </div>
                    {renderChoiceCards(preprocessModeParam, {
                      standardize: isZh ? '标准化 / 归一化，统一特征量纲' : 'Scale feature values',
                      none: isZh ? '不做缩放，保留原始数值' : 'Keep raw values',
                    })}
                  </div>
                  {prepMode !== 'none' && (
                    <div className="mwb-field">
                      <div className="mwb-field-head">
                        <span>{isZh ? '缩放方法' : 'Scaling Method'}</span>
                        <code>scaling_method</code>
                      </div>
                      {renderChoiceCards(scalingMethodParam, {
                        zscore: isZh ? '标准化：均值 0，标准差 1' : 'Standardization (z-score)',
                        robust: isZh ? '按中位数与四分位距稳健缩放' : 'Robust scaling',
                        minmax: isZh ? '归一化：压缩到 [0, 1]' : 'Min-max normalization',
                        maxabs: isZh ? '按最大绝对值缩放' : 'Max-abs scaling',
                      })}
                    </div>
                  )}
                  <div className="mwb-info-note">
                    {isZh
                      ? '正规流程：先划分训练集 / 测试集；缩放器只在训练集上拟合（fit），测试集仅用训练集统计量变换（transform）；交叉验证与调参时每个训练折内部重新拟合缩放器，独立测试集全程隔离。'
                      : 'Fit scaler on training data only; transform test data with training statistics. Refit inside each CV fold.'}
                  </div>
                </section>
              )}

              {/* MODEL PARAMS */}
              {cfgGroups.map((g, gi) => {
                const open = openGroups[g.name] ?? g.params.some((p) => !p.advanced);
                const core = g.params.some((p) => !p.advanced);
                return (
                  <section key={g.name} className={`mwb-card ${open ? 'open' : ''}`}>
                    <button
                      type="button"
                      className="mwb-card-head mwb-card-toggle"
                      onClick={() => setOpenGroups((prev) => ({ ...prev, [g.name]: !open }))}
                    >
                      <span className="mwb-card-ix">{String(gi + 5).padStart(2, '0')}</span>
                      <div className="mwb-card-headtext">
                        <strong>{g.name}</strong>
                        <small>
                          {g.params.length} 项 ·{' '}
                          {core ? (isZh ? '核心超参数' : 'Core params') : isZh ? '高级超参数' : 'Advanced'}
                        </small>
                      </div>
                      {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </button>
                    {open && (
                      <div className="mwb-field-grid">
                        {g.params.map((p) => renderParamField(p, { wide: p.type === 'text' }))}
                      </div>
                    )}
                  </section>
                );
              })}

              {/* TUNING */}
              {searchMethodParam && (
                <section className="mwb-card">
                  <div className="mwb-card-head">
                    <span className="mwb-card-ix">{String(tuningIx).padStart(2, '0')}</span>
                    <div className="mwb-card-headtext">
                      <strong>{isZh ? '超参数调优 · 交叉验证调参' : 'Hyperparameter Tuning'}</strong>
                      <small>
                        {isZh
                          ? '在训练集内部用 10 折或自定义折数搜索最优参数'
                          : 'Tune with 10-fold or custom-fold CV'}
                      </small>
                    </div>
                  </div>
                  <div className="mwb-field">
                    <div className="mwb-field-head">
                      <span>{isZh ? '调参搜索策略' : 'Search Strategy'}</span>
                      <code>search_method</code>
                    </div>
                    <div className="mwb-strategy-grid">
                      {(searchMethodParam.options || []).map((opt) => {
                        const v = typeof opt === 'string' ? opt : opt.value;
                        const rawLbl = typeof opt === 'string' ? opt : opt.label;
                        const clean = rawLbl.replace(/\s*\([^)]*\)\s*$/, '');
                        const descMap: Record<string, string> = {
                          fixed: isZh ? '固定参数直接训练' : 'Train with fixed values',
                          grid: isZh ? '穷举组合，稳定可复现' : 'Exhaustive combinations',
                          random: isZh ? '随机采样，适合大空间' : 'Random sampling',
                          bayesian: isZh ? '代理模型，少试验寻优' : 'Surrogate optimization',
                          optuna: isZh ? 'TPE 采样，智能寻优' : 'TPE sampler optimization',
                        };
                        const active = currentSearch === v;
                        return (
                          <button
                            key={v}
                            type="button"
                            className={`mwb-strategy-card ${active ? 'active' : ''}`}
                            aria-pressed={active}
                            onClick={() => setParamVals((prev) => ({ ...prev, [searchMethodParam.key]: v }))}
                          >
                            <span className="mwb-strategy-radio">{active && <i />}</span>
                            <strong>{clean}</strong>
                            <small>{descMap[v] || (isZh ? '自动参数搜索' : 'Parameter search')}</small>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {hasSearchDetails ? (
                    <>
                      <div className="mwb-field">
                        <div className="mwb-field-head">
                          <span>{isZh ? '调参交叉验证方式' : 'Tuning CV'}</span>
                          <code>tuning_cv_folds</code>
                        </div>
                        <div className="mwb-tune-fold-row">
                          <button
                            type="button"
                            className={`mwb-mode-btn ${!showCustomTuningFolds ? 'active' : ''}`}
                            onClick={() => {
                              setCustomTuningFolds(false);
                              setParamVals((prev) => ({ ...prev, tuning_cv_folds: 10 }));
                            }}
                          >
                            <b>10</b>
                            <span>{isZh ? '10 折调参' : '10-fold tuning'}</span>
                          </button>
                          <button
                            type="button"
                            className={`mwb-mode-btn ${showCustomTuningFolds ? 'active' : ''}`}
                            onClick={() => {
                              if (!showCustomTuningFolds) {
                                setCustomTuningFolds(true);
                                setParamVals((prev) => ({ ...prev, tuning_cv_folds: 5 }));
                              }
                            }}
                          >
                            <b>±</b>
                            <span>{isZh ? '自定义折数' : 'Custom folds'}</span>
                          </button>
                        </div>
                        {showCustomTuningFolds && (
                          <div className="mwb-custom-fold">
                            <button
                              type="button"
                              aria-label="减少折数"
                              onClick={() =>
                                setParamVals((prev) => ({
                                  ...prev,
                                  tuning_cv_folds: Math.max(2, tuningFoldVal - 1),
                                }))
                              }
                            >
                              −
                            </button>
                            <input
                              type="number"
                              min={2}
                              max={20}
                              step={1}
                              value={tuningFoldVal}
                              onChange={(e) =>
                                setParamVals((prev) => ({
                                  ...prev,
                                  tuning_cv_folds: Math.max(2, Math.min(20, Number(e.target.value) || 2)),
                                }))
                              }
                            />
                            <span>{isZh ? '折' : 'folds'}</span>
                            <button
                              type="button"
                              aria-label="增加折数"
                              onClick={() =>
                                setParamVals((prev) => ({
                                  ...prev,
                                  tuning_cv_folds: Math.min(20, tuningFoldVal + 1),
                                }))
                              }
                            >
                              +
                            </button>
                          </div>
                        )}
                        <div className="mwb-field-hint">
                          {isZh
                            ? `调参阶段在每个训练折内部再做 ${tuningFoldVal} 折交叉验证选择最优参数；自定义折数可选 2–20 折。`
                            : `Inner ${tuningFoldVal}-fold CV inside each training fold (2–20).`}
                        </div>
                      </div>
                      {searchDetails.length > 0 && (
                        <div className="mwb-field-grid mwb-field-grid-gap">
                          {searchDetails.map((p) => renderParamField(p))}
                        </div>
                      )}
                      {rangeParams.map((p) => renderParamField(p, { wide: true }))}
                    </>
                  ) : (
                    <div className="mwb-info-note">
                      {isZh
                        ? '当前按上方模型参数直接训练，不执行交叉验证调参。选择网格 / 随机 / 贝叶斯 / Optuna 后，将启用「10 折调参」或「自定义折数调参」。'
                        : 'Fixed parameters above. Switch to grid / random / Bayesian / Optuna to enable 10-fold or custom-fold tuning.'}
                    </div>
                  )}
                </section>
              )}

              {/* EVALUATION */}
              {cvFoldsParam && (
                <section className="mwb-card">
                  <div className="mwb-card-head">
                    <span className="mwb-card-ix">{String(evalIx).padStart(2, '0')}</span>
                    <div className="mwb-card-headtext">
                      <strong>{isZh ? '泛化能力评估 · 10 折交叉验证' : 'Generalization Evaluation'}</strong>
                      <small>
                        {isZh ? '默认 10 折交叉验证，评估模型泛化能力' : 'Default 10-fold CV for generalization'}
                      </small>
                    </div>
                  </div>
                  {renderSegmentedFolds()}
                  <div className="mwb-info-note">
                    {model.id === 'pearson'
                      ? isZh
                        ? `使用 ${Number(paramVals.cv_folds ?? cvFoldsParam.default ?? 10)} 折交叉验证评估相关性稳定度：逐折计算相关系数矩阵并比较全样本结果，输出 10 折 CV 稳定度。`
                        : `Use ${Number(paramVals.cv_folds ?? cvFoldsParam.default ?? 10)}-fold CV to evaluate correlation stability.`
                      : isZh
                        ? `使用 ${Number(paramVals.cv_folds ?? cvFoldsParam.default ?? 10)} 折交叉验证评估模型泛化能力：在训练集上逐折训练与验证，输出逐折 R²、RMSE、MAE 及交叉验证预测散点图；独立测试集全程隔离。`
                        : `Use ${Number(paramVals.cv_folds ?? cvFoldsParam.default ?? 10)}-fold CV on the training pool; independent test set remains held out.`}
                  </div>
                </section>
              )}

              {/* SPATIAL CV */}
              {spatialParams.length > 0 && (
                <section className="mwb-card">
                  <div className="mwb-card-head">
                    <span className="mwb-card-ix">{String(spatialIx).padStart(2, '0')}</span>
                    <div className="mwb-card-headtext">
                      <strong>{isZh ? '空间分块交叉验证' : 'Spatial Block CV'}</strong>
                      <small>
                        {isZh ? '按空间位置分块，降低空间自相关泄漏' : 'Block by location to reduce leakage'}
                      </small>
                    </div>
                  </div>
                  {spatialParams.filter((p) => p.key === 'spatial_cv_enabled').map((p) => renderParamField(p))}
                  {spatialEnabled && (
                    <div className="mwb-field-grid">
                      {spatialParams
                        .filter((p) => p.key !== 'spatial_cv_enabled')
                        .map((p) => renderParamField(p))}
                    </div>
                  )}
                </section>
              )}

              {/* OUTPUT */}
              {outputParams.length > 0 && (
                <section className="mwb-card">
                  <div className="mwb-card-head">
                    <span className="mwb-card-ix">{String(outputIx).padStart(2, '0')}</span>
                    <div className="mwb-card-headtext">
                      <strong>{isZh ? '输出设置' : 'Output'}</strong>
                      <small>{isZh ? '预测结果写回地图时使用的图层名' : 'Output layer naming'}</small>
                    </div>
                  </div>
                  <div className="mwb-field-grid">
                    {outputParams.map((p) => renderParamField(p, { wide: true }))}
                  </div>
                </section>
              )}
            </div>

            {/* Sticky Bottom Summary + Run Bar */}
            <div className="mwb-left-footer">
              <div className="mwb-run-summary">
                <div>
                  <span>{isZh ? '训练 / 测试' : 'Train / Test'}</span>
                  <strong>
                    {testSizeParam
                      ? `${Math.round((1 - testSizeVal) * 100)}% / ${Math.round(testSizeVal * 100)}%`
                      : cvFoldsParam
                        ? `${Number(paramVals.cv_folds ?? cvFoldsParam.default ?? 10)} 折全样本`
                        : '—'}
                  </strong>
                </div>
                {searchMethodParam && (
                  <div>
                    <span>{isZh ? '调参验证' : 'Tuning'}</span>
                    <strong>{hasSearchDetails ? `${tuningFoldVal} 折调参` : '固定参数'}</strong>
                  </div>
                )}
                {cvFoldsParam && (
                  <div>
                    <span>{isZh ? '泛化评估' : 'Evaluation'}</span>
                    <strong>{`${Number(paramVals.cv_folds ?? cvFoldsParam.default ?? 10)} 折交叉验证`}</strong>
                  </div>
                )}
              </div>
              <button
                type="button"
                className="mwb-run-btn"
                style={{ background: `linear-gradient(135deg, ${model.accent}, #3B82F6)` }}
                disabled={running || !selectedLayer}
                onClick={() => void handleRun()}
              >
                {running ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                <span>
                  {running
                    ? isZh
                      ? '模型计算与出图中...'
                      : 'Running Model...'
                    : isZh
                      ? '运行建模分析'
                      : 'Run Model'}
                </span>
              </button>
            </div>
          </div>

          {/* RIGHT PANE: Scientific Results View */}
          <div className="mwb-right">
            {runError && (
              <div className="mwb-error-banner">
                <strong>{isZh ? '运行异常：' : 'Error: '}</strong>
                <span>{runError.split('\n').slice(-2).join(' ')}</span>
              </div>
            )}

            {/* Right Pane Sub-Navigation */}
            <div className="mwb-right-tabs">
              <button
                className={`mwb-rtab ${rightTab === 'figures' ? 'active' : ''}`}
                onClick={() => setRightTab('figures')}
              >
                <ImageIcon size={12} />
                <span>
                  {isZh
                    ? `科研图表 (${result?.figures?.length || 0})`
                    : `Figures (${result?.figures?.length || 0})`}
                </span>
              </button>
              <button
                className={`mwb-rtab ${rightTab === 'table' ? 'active' : ''}`}
                onClick={() => setRightTab('table')}
              >
                <Table2 size={12} />
                <span>
                  {isZh
                    ? `统计结果表 (${result?.table?.rows?.length || 0})`
                    : `Table (${result?.table?.rows?.length || 0})`}
                </span>
              </button>
              <button
                className={`mwb-rtab ${rightTab === 'code' ? 'active' : ''}`}
                onClick={() => setRightTab('code')}
              >
                <Code2 size={12} />
                <span>{isZh ? '可编辑源码' : 'Source Code'}</span>
              </button>
              <button
                className={`mwb-rtab ${rightTab === 'logs' ? 'active' : ''}`}
                onClick={() => setRightTab('logs')}
              >
                <Terminal size={12} />
                <span>{isZh ? '运行日志' : 'Logs'}</span>
              </button>
              <div style={{ flex: 1 }} />
              {rightTab === 'figures' && activeFig && (
                <div style={{ display: 'flex', gap: 5 }}>
                  {onLayout && <button className="mwb-mini-btn" onClick={() => onLayout(activeFig)}>
                    {isZh ? '加入排版' : 'Add to layout'}
                  </button>}
                  <button className="mwb-mini-btn" onClick={() => setZoomLightbox(true)}>
                    <Maximize2 size={11} />
                    <span>{isZh ? '大图' : 'Zoom'}</span>
                  </button>
                  <button className="mwb-mini-btn accent" onClick={handleDownloadFig}>
                    <Download size={11} />
                    <span>PNG</span>
                  </button>
                </div>
              )}
              {rightTab === 'table' && result?.table?.columns?.length ? (
                <button className="mwb-mini-btn" onClick={() => void handleCopyCsv()}>
                  {copiedCsv ? <Check size={11} color="#34D399" /> : <Copy size={11} />}
                  <span>{copiedCsv ? (isZh ? '已复制' : 'Copied') : 'CSV'}</span>
                </button>
              ) : null}
            </div>

            {/* Live 2D/3D Map Sync Strip (when model produces map layer) */}
            {result?.mapLayer && rightTab !== 'code' && (
              <div className="mwb-map-sync">
                <div className="mwb-map-sync-info">
                  <MapIcon size={13} color="#34D399" />
                  <span>{isZh ? '联动图层' : 'Layer'}:</span>
                  <strong>{result.mapLayer}</strong>
                  {onMapLayout&&<button className="mwb-mini-btn" onClick={()=>onMapLayout(result.mapLayer!,activeMapField||undefined)}>分布图排版</button>}
                  <button
                    className="mwb-icon-tiny"
                    onClick={() => onZoomToLayerByName(result.mapLayer!)}
                    title={isZh ? '定位到该空间图层' : 'Zoom to layer'}
                  >
                    <Crosshair size={12} />
                  </button>
                </div>
                <div className="mwb-map-sync-pills">
                  {(result.mapFields || []).map((mf) => {
                    const active = activeMapField === mf.field;
                    return (
                      <button
                        key={mf.field}
                        className={`mwb-sync-pill ${active ? 'active' : ''}`}
                        onClick={() => {
                          setActiveMapField(mf.field);
                          onSyncMapField(result.mapLayer!, mf, map3dMode);
                        }}
                      >
                        <Layers size={10} />
                        <span>{mf.label}</span>
                      </button>
                    );
                  })}
                  {result.mapFields && result.mapFields.length > 0 && (
                    <button
                      className={`mwb-sync-pill mode-3d ${map3dMode === '3d' ? 'active' : ''}`}
                      onClick={() => {
                        const nextMode = map3dMode === '3d' ? '2d' : '3d';
                        setMap3dMode(nextMode);
                        const spec =
                          result.mapFields!.find((x) => x.field === activeMapField) || result.mapFields![0];
                        onSyncMapField(result.mapLayer!, spec, nextMode);
                      }}
                    >
                      <Box size={10} />
                      <span>{map3dMode === '3d' ? '3D 立体' : '2D 设色'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* KPI Cards Strip */}
            {result?.metrics && result.metrics.length > 0 && rightTab !== 'code' && (
              <div className="mwb-kpi-grid">
                {result.metrics.map((m, i) => (
                  <div key={i} className={`mwb-kpi tone-${m.tone || 'info'}`}>
                    <div className="mwb-kpi-lbl">{m.label}</div>
                    <div className="mwb-kpi-val">{String(m.value)}</div>
                  </div>
                ))}
              </div>
            )}

            {/* Main Right Content */}
            <div className="mwb-right-body">
              {rightTab === 'code' ? (
                <div className="mwb-code-pane">
                  <div className="mwb-code-toolbar">
                    <span className="mwb-code-hint">
                      {isZh
                        ? '修改下方科研 Python 源码后点击「保存升级」，下次运行即永久生效。'
                        : 'Edit model Python code and click Save to upgrade this model permanently.'}
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="mwb-mini-btn"
                        onClick={() => onOpenCodeInEditor(`model_${model.id}.py`, codeDraft)}
                      >
                        <Code2 size={11} />
                        <span>{isZh ? '在主编辑器打开' : 'Open in Editor'}</span>
                      </button>
                      {model.isUpgraded && (
                        <button
                          className="mwb-mini-btn"
                          disabled={codeSaving}
                          onClick={() => void handleResetCode()}
                        >
                          <RotateCcw size={11} />
                          <span>{isZh ? '恢复默认' : 'Reset'}</span>
                        </button>
                      )}
                      <button
                        className="mwb-mini-btn accent"
                        disabled={codeSaving}
                        onClick={() => void handleSaveCodeOverride()}
                      >
                        <Save size={11} />
                        <span>{isZh ? '保存升级' : 'Save'}</span>
                      </button>
                    </div>
                  </div>
                  {codeNotice && <div className="mwb-code-notice">✓ {codeNotice}</div>}
                  <textarea
                    className="mwb-code-editor"
                    value={codeDraft}
                    onChange={(e) => setCodeDraft(e.target.value)}
                    spellCheck={false}
                  />
                </div>
              ) : rightTab === 'logs' ? (
                <div className="mwb-log-pane">
                  <pre className="mwb-log-pre">
                    {runError
                      ? `${runStdout}\n\n[ERROR]\n${runError}`
                      : runStdout ||
                        (isZh ? '尚未运行，点击左侧「运行建模分析」查看实时计算日志。' : 'No run logs yet.')}
                  </pre>
                </div>
              ) : !result ? (
                <div className="model-preview">
                  <h2>{model.name}</h2>
                  <p>从左侧选择数据和变量。运行后，这里将显示图表、统计表和日志。</p>
                  {!selectedLayer ? (
                    <div className="model-guide">
                      <h3>准备输入数据</h3>
                      <p>
                        选择矢量图层，或导入 CSV、XLSX 属性表。需要
                        {model.supportsTarget ? '一个数值目标变量和' : ''}至少 {model.minFeatures} 个数值特征。
                      </p>
                      <p>空间验证需要位置数据。使用经纬度表时，请先确认点位与坐标系。</p>
                      <button onClick={() => tableInputRef.current?.click()}>导入属性表</button>
                    </div>
                  ) : (
                    <>
                      <h3>
                        {selectedLayer.name} · {selectedLayer.featureCount} 条记录
                      </h3>
                      <p>
                        以下检查覆盖{diagnostics.count === selectedLayer.featureCount ? '全部' : '预览的前'}{' '}
                        {diagnostics.count} 条记录。实际样本以运行日志为准。
                      </p>
                      <div className="model-numbers">
                        <div>
                          所选特征<strong>{featureFields.length}</strong>
                        </div>
                        <div>
                          完整记录<strong>{diagnostics.complete}</strong>
                        </div>
                        <div>
                          缺失或无效<strong>{diagnostics.count - diagnostics.complete}</strong>
                        </div>
                        {testSizeParam && (
                          <div>
                            预计训练 / 测试
                            <strong>
                              {diagnostics.complete - diagnostics.test} / {diagnostics.test}
                            </strong>
                          </div>
                        )}
                      </div>
                      {testSizeParam && (
                        <>
                          <div className="model-ratio">
                            <div style={{ width: (1 - testSizeVal) * 100 + '%' }} />
                          </div>
                          <p>
                            按完整记录估算，训练集 {Math.round((1 - testSizeVal) * 100)}% · 测试集{' '}
                            {Math.round(testSizeVal * 100)}%
                          </p>
                        </>
                      )}
                      <h3>变量检查</h3>
                      <table>
                        <thead>
                          <tr>
                            <th>字段</th>
                            <th>用途</th>
                            <th>有效值范围</th>
                            <th>缺失 / 无效</th>
                          </tr>
                        </thead>
                        <tbody>
                          {diagnostics.columns.map((col) => (
                            <tr key={col.k}>
                              <td>{col.k}</td>
                              <td>{model.supportsTarget && col.k === targetField ? '目标 Y' : '特征 X'}</td>
                              <td>
                                {col.constant ? '常量 · ' : ''}
                                {col.range}
                              </td>
                              <td>{col.missing}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {diagnostics.columns.some((c) => c.constant) && <p>存在常量列，请核对是否适合纳入分析。</p>}
                      {cvFoldsParam &&
                        Number(paramVals.cv_folds) >
                          diagnostics.complete - (testSizeParam ? diagnostics.test : 0) && (
                          <p style={{ color: 'var(--warning)' }}>
                            预览的训练样本数小于交叉验证折数，请检查数据量和验证设置。
                          </p>
                        )}
                    </>
                  )}
                </div>
              ) : rightTab === 'figures' ? (
                result.figures && result.figures.length > 0 ? (
                  <div className="mwb-fig-pane">
                    {result.figures.length > 1 && (
                      <div className="mwb-fig-pills">
                        {result.figures.map((f, idx) => (
                          <button
                            key={idx}
                            className={`mwb-fig-pill ${figIdx === idx ? 'active' : ''}`}
                            onClick={() => setFigIdx(idx)}
                          >
                            {f.title}
                          </button>
                        ))}
                      </div>
                    )}
                    {activeFig && (
                      <div
                        className="mwb-fig-stage"
                        onClick={() => setZoomLightbox(true)}
                        title={isZh ? '点击查看大图' : 'Click to enlarge'}
                      >
                        <img src={activeFig.dataUrl} alt={activeFig.title} className="mwb-fig-img" />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mwb-empty-note">
                    {isZh ? '本次结果无图表，请切换到「统计结果表」查看。' : 'No figures.'}
                  </div>
                )
              ) : result.table && result.table.columns.length > 0 ? (
                <div className="mwb-table-wrap">
                  <table className="anwin-table">
                    <thead>
                      <tr>
                        {result.table.columns.map((col) => (
                          <th
                            key={col}
                            onClick={() => {
                              if (sortCol === col) setSortAsc((v) => !v);
                              else {
                                setSortCol(col);
                                setSortAsc(false);
                              }
                            }}
                          >
                            <span>{col}</span>
                            <ArrowUpDown
                              size={10}
                              style={{ marginLeft: 4, opacity: sortCol === col ? 1 : 0.35 }}
                            />
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sortedRows.slice(0, 200).map((row, ri) => (
                        <tr key={ri}>
                          {result.table!.columns.map((col) => {
                            const v = row[col];
                            const isNum = typeof v === 'number';
                            return (
                              <td key={col} className={isNum ? 'num' : ''}>
                                {v === null || v === undefined ? '—' : String(v)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="mwb-empty-note">{isZh ? '暂无明细表数据。' : 'No table data.'}</div>
              )}
            </div>

            {/* Right Footer */}
            {result && rightTab !== 'code' && (
              <div className="mwb-right-footer">
                {archivedMsg && <span className="anwin-archived-msg">✓ {archivedMsg}</span>}
                <div style={{ flex: 1 }} />
                {result.sourceCode && (
                  <button
                    className="mwb-mini-btn"
                    onClick={() => onOpenCodeInEditor(`model_${model.id}.py`, result.sourceCode!)}
                  >
                    <Code2 size={11} />
                    <span>{isZh ? '主编辑器查看源码' : 'Open Source'}</span>
                  </button>
                )}
                <button className="mwb-mini-btn accent" onClick={() => void handleArchive()}>
                  <Archive size={11} />
                  <span>{isZh ? '归档至结果仓库' : 'Save to Vault'}</span>
                </button>
              </div>
            )}
          </div>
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

      {/* Full-Resolution Lightbox */}
      {zoomLightbox && activeFig && (
        <div className="anwin-lightbox" style={{ zIndex: zIndex + 60 }} onClick={() => setZoomLightbox(false)}>
          <div className="anwin-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="anwin-lightbox-head">
              <span>
                {model.name} · {activeFig.title}
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="mwb-mini-btn accent" onClick={handleDownloadFig}>
                  <Download size={12} />
                  <span>PNG</span>
                </button>
                <button className="mwb-icon-btn close" onClick={() => setZoomLightbox(false)}>
                  <X size={14} />
                </button>
              </div>
            </div>
            <img src={activeFig.dataUrl} alt={activeFig.title} className="anwin-lightbox-img" />
          </div>
        </div>
      )}
    </>
  );
};
