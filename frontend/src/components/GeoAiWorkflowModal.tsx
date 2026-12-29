import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Box,
  Brain,
  Code2,
  Cpu,
  Download,
  FileSpreadsheet,
  Grid,
  Layers,
  PenTool,
  Play,
  Satellite,
  Sliders,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  computeRsIndexApi,
  inspectTableFileApi,
  restyleRasterLayerApi,
  runFishnetExtractApi,
  runMlShapApi,
  runRender3dApi,
  runRsClassificationApi,
  runRsSegmentationApi,
} from '../api';
import type { DrawnRoiFeature, GeoLayer, MlShapResult, ScientificFigure } from '../types';
import type { UiLocale } from '../i18n';
import { detectVariableRoles, isAuxiliaryColumn } from '../variableRoles';

export type GeoAiTabId = 'rs_bands' | 'rs_classify' | 'rs_segment' | 'fishnet' | 'ml_shap' | 'render3d';

interface GeoAiWorkflowModalProps {
  open: boolean;
  locale: UiLocale;
  layers: GeoLayer[];
  initialTab?: GeoAiTabId;
  drawnRois: DrawnRoiFeature[];
  onStartRoiDrawing: (mode: 'lcz' | 'lulc') => void;
  onClearDrawnRois: () => void;
  onClose: () => void;
  onLayersUpdated: (layers: GeoLayer[]) => void;
  onFiguresGenerated: (figures: ScientificFigure[], autoOpen?: boolean) => void;
  onInsertCode: (code: string, title?: string) => void;
  onRunCode: (code: string) => void;
  onSwitch3d?: () => void;
  onVaultChanged?: () => void;
}

export const GeoAiWorkflowModal: React.FC<GeoAiWorkflowModalProps> = ({
  open,
  locale,
  layers,
  initialTab = 'rs_bands',
  drawnRois,
  onStartRoiDrawing,
  onClearDrawnRois,
  onClose,
  onLayersUpdated,
  onFiguresGenerated,
  onInsertCode,
  onRunCode,
  onSwitch3d,
  onVaultChanged,
}) => {
  const isZh = locale === 'zh';
  const [tab, setTab] = useState<GeoAiTabId>(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [visibleCode, setVisibleCode] = useState<string>('');
  const [showCode, setShowCode] = useState<boolean>(true);

  const rasterLayers = useMemo(() => layers.filter((l) => l.layerType === 'raster'), [layers]);
  const vectorLayers = useMemo(() => layers.filter((l) => l.layerType === 'vector'), [layers]);
  const mlLayerOptions = useMemo(
    () => layers.filter((l) => (l.layerType === 'vector' || l.layerType === 'table') && (l.numericColumns?.length || 0) >= 1),
    [layers]
  );

  // Tab 1: Multi-band RS Imagery & Indices
  const [rsLayer, setRsLayer] = useState<string>('');
  const [renderMode, setRenderMode] = useState<'rgb' | 'single'>('rgb');
  const [rgbPreset, setRgbPreset] = useState<'true' | 'false_veg' | 'false_urban' | 'custom'>('true');
  const [rgbBands, setRgbBands] = useState<[number, number, number]>([3, 2, 1]);
  const [stretch, setStretch] = useState<'p2_98' | 'minmax' | 'std2'>('p2_98');
  const [singleBand, setSingleBand] = useState<number>(1);
  const [singleCmap, setSingleCmap] = useState<string>('RdYlGn');
  const [rsOp, setRsOp] = useState<'NDVI' | 'NDWI' | 'MNDWI' | 'NDBI' | 'EVI' | 'BSI' | 'PCA1' | 'TEXTURE'>('NDVI');

  // Tab 2: Supervised LULC / LCZ Classification
  const [clsMode, setClsMode] = useState<'lcz' | 'lulc'>('lcz');
  const [clsModel, setClsModel] = useState<'rf' | 'xgb' | 'svm' | 'mlp'>('rf');
  const [roiSource, setRoiSource] = useState<'layer' | 'drawn'>('layer');
  const [roiLayer, setRoiLayer] = useState<string>('');
  const [addIndices, setAddIndices] = useState(true);
  const [postFilter, setPostFilter] = useState(true);
  const [clsVectorize, setClsVectorize] = useState(false);
  const [clsResult, setClsResult] = useState<Awaited<ReturnType<typeof runRsClassificationApi>> | null>(null);

  // Tab 3: Deep Learning Semantic Segmentation / Object Detection
  const [segTask, setSegTask] = useState<'semantic_seg' | 'object_detect'>('semantic_seg');
  const [segSource, setSegSource] = useState<'unet_roi' | 'custom_weights'>('unet_roi');
  const [weightsPath, setWeightsPath] = useState<string>('');
  const [tileSize, setTileSize] = useState<number>(128);
  const [overlap, setOverlap] = useState<number>(16);
  const [epochs, setEpochs] = useState<number>(14);
  const [segVectorize, setSegVectorize] = useState<boolean>(true);
  const [segResult, setSegResult] = useState<Awaited<ReturnType<typeof runRsSegmentationApi>> | null>(null);

  // Tab 4: Fishnet Extraction
  const [fishBoundary, setFishBoundary] = useState<string>('');
  const [fishCellM, setFishCellM] = useState<number>(1500);
  const [fishShape, setFishShape] = useState<'square' | 'hex'>('square');
  const [fishScaleMode, setFishScaleMode] = useState<'native_pixel' | 'custom'>('custom');
  const [fishPixelSource, setFishPixelSource] = useState<string>('');
  const [fishSources, setFishSources] = useState<string[]>([]);

  // Tab 5: ML / DL + SHAP (Layer OR CSV / XLSX!)
  const [mlSourceType, setMlSourceType] = useState<'layer' | 'table'>('layer');
  const [mlLayer, setMlLayer] = useState<string>('');
  const [tableFileObj, setTableFileObj] = useState<File | null>(null);
  const [tableMeta, setTableMeta] = useState<{
    filename: string;
    contentBase64: string;
    sheets: string[];
    selectedSheet: string;
    numericColumns: string[];
    rowCount: number;
  } | null>(null);
  const [mlTarget, setMlTarget] = useState<string>('');
  const [mlFeatures, setMlFeatures] = useState<string[]>([]);
  const [mlRoleHint, setMlRoleHint] = useState<string>('');
  const [mlModel, setMlModel] = useState<'xgboost' | 'lightgbm' | 'random_forest' | 'pytorch_mlp' | 'ridge'>('xgboost');
  const [mlSplitMode, setMlSplitMode] = useState<'random' | 'spatial_cv'>('random');
  const [mlMapToCanvas, setMlMapToCanvas] = useState<boolean>(true);
  const [mlResult, setMlResult] = useState<MlShapResult | null>(null);

  // Tab 6: 3D Thematic Visualization (Vector OR Raster GeoTIFF Population Spikes!)
  const [thLayer, setThLayer] = useState<string>('');
  const [thHeightField, setThHeightField] = useState<string>('');
  const [thColorField, setThColorField] = useState<string>('');
  const [thRamp, setThRamp] = useState<string>('YlOrRd');
  const [thCurve, setThCurve] = useState<'linear' | 'sqrt' | 'log'>('linear');
  const [thGridShape, setThGridShape] = useState<'hex' | 'square'>('hex');
  const [thGridRes, setThGridRes] = useState<number>(28);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    if (!rsLayer && rasterLayers.length > 0) setRsLayer(rasterLayers[0].name);
    if (!roiLayer && vectorLayers.length > 0) {
      const roiCand = vectorLayers.find((l) => /roi|sample|lcz|lulc/i.test(l.name)) || vectorLayers[0];
      setRoiLayer(roiCand.name);
    }
    if (!fishBoundary && layers.length > 0) setFishBoundary(layers[0].name);
    if (!mlLayer && mlLayerOptions.length > 0) {
      const fishCand = mlLayerOptions.find((l) => /fishnet|nativepixel/i.test(l.name)) || mlLayerOptions[0];
      setMlLayer(fishCand.name);
    }
    if (!thLayer && layers.length > 0) {
      const popCand = layers.find((l) => /pop|人口|dens/i.test(l.name)) || layers[0];
      setThLayer(popCand.name);
    }
  }, [layers, rasterLayers, vectorLayers, rsLayer, roiLayer, fishBoundary, mlLayer, thLayer]);

  useEffect(() => {
    if (!fishPixelSource && rasterLayers.length > 0) setFishPixelSource(rasterLayers[0].name);
  }, [rasterLayers, fishPixelSource]);

  const activeMlLayerObj = useMemo(
    () => (mlSourceType === 'layer' ? mlLayerOptions.find((l) => l.name === mlLayer) || null : null),
    [mlSourceType, mlLayerOptions, mlLayer]
  );
  const activeMlColumnStats = useMemo(
    () => (mlSourceType === 'table' ? undefined : activeMlLayerObj?.columnStats),
    [mlSourceType, activeMlLayerObj]
  );

  const activeMlNumericCols = useMemo(() => {
    if (mlSourceType === 'table') return tableMeta?.numericColumns || [];
    const lyr = activeMlLayerObj;
    return (lyr?.numericColumns || []).filter((c) => !['_fid', 'grid_id', 'fid', 'id'].includes(c));
  }, [mlSourceType, tableMeta, activeMlLayerObj]);

  const activeMlFeatureCandidates = useMemo(() => {
    const filtered = activeMlNumericCols.filter((c) => c !== mlTarget && !isAuxiliaryColumn(c));
    return filtered.length ? filtered : activeMlNumericCols.filter((c) => c !== mlTarget);
  }, [activeMlNumericCols, mlTarget]);

  useEffect(() => {
    if (!activeMlNumericCols.length) return;
    const roles = detectVariableRoles(activeMlNumericCols, activeMlColumnStats);
    setMlTarget(roles.target);
    setMlFeatures(roles.features);
    setMlRoleHint(roles.reason);
  }, [activeMlNumericCols, activeMlColumnStats]);

  const active3dLayer = useMemo(() => layers.find((l) => l.name === thLayer) || null, [layers, thLayer]);
  const activeRsLayerObj = useMemo(() => rasterLayers.find((l) => l.name === rsLayer) || null, [rasterLayers, rsLayer]);
  const rsBandCount = activeRsLayerObj?.raster?.stats?.bandCount || 1;
  const rsBandNames = activeRsLayerObj?.raster?.stats?.bandNames || ['Band_1'];

  if (!open) return null;

  const buildDrawnRoiGeoJson = () => ({
    type: 'FeatureCollection',
    features: drawnRois.map((r, idx) => ({
      type: 'Feature',
      properties: { roi_id: idx + 1, class_id: r.class_id, class_name: r.class_name, lulc_id: r.class_id, lulc_name: r.class_name },
      geometry: { type: 'Polygon', coordinates: [[...r.coordinates, r.coordinates[0]]] },
    })),
  });

  const handleApplyRasterStyle = async () => {
    if (!rsLayer) return;
    setBusy(true);
    setError(null);
    try {
      const bands: [number, number, number] =
        rgbPreset === 'true' ? [3, 2, 1] : rgbPreset === 'false_veg' ? [4, 3, 2] : rgbPreset === 'false_urban' ? [5, 4, 3] : rgbBands;
      const res = await restyleRasterLayerApi({
        layerName: rsLayer,
        renderMode,
        rgbBands: bands,
        stretch,
        band: singleBand,
        cmap: singleCmap,
      });
      onLayersUpdated(res.layers);
      setStatusMsg(isZh ? `已实时更新影像波段渲染：${rsLayer}` : `Updated raster rendering: ${rsLayer}`);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const handleComputeIndex = async () => {
    if (!rsLayer) return;
    setBusy(true);
    setError(null);
    try {
      const res = await computeRsIndexApi({ rasterLayer: rsLayer, operation: rsOp });
      onLayersUpdated(res.layers);
      setVisibleCode(res.generatedCode);
      setShowCode(true);
      onVaultChanged?.();
      setStatusMsg(isZh ? `已计算真实 ${rsOp} GeoTIFF 并入库结果仓库！` : `Computed real ${rsOp} GeoTIFF & archived to Vault!`);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const handleRunClassify = async () => {
    if (!rsLayer) {
      setError(isZh ? '请先加载多波段 GeoTIFF 遥感影像（可点击右上角一键加载样例包）。' : 'Load a multi-band GeoTIFF first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await runRsClassificationApi({
        rasterLayer: rsLayer,
        mode: clsMode,
        classifier: clsModel,
        roiLayerName: roiSource === 'layer' ? roiLayer : undefined,
        roiGeojson: roiSource === 'drawn' ? buildDrawnRoiGeoJson() : undefined,
        addIndices,
        postFilter,
        vectorize: clsVectorize,
      });
      setClsResult(res);
      onLayersUpdated(res.layers);
      if (res.figure) onFiguresGenerated([res.figure], false);
      setVisibleCode(res.generatedCode);
      setShowCode(true);
      onVaultChanged?.();
      setStatusMsg(isZh ? `${clsMode.toUpperCase()} 监督分类完成：OA=${res.oa}% · Kappa=${res.kappa}，已入库结果仓库！` : `Classification complete: OA=${res.oa}% · Kappa=${res.kappa}`);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const handleRunSegment = async () => {
    if (!rsLayer) {
      setError(isZh ? '请先加载遥感 GeoTIFF 影像。' : 'Load a GeoTIFF first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await runRsSegmentationApi({
        rasterLayer: rsLayer,
        task: segTask,
        modelSource: segSource,
        weightsPath: segSource === 'custom_weights' ? weightsPath : undefined,
        roiLayerName: roiSource === 'layer' ? roiLayer : undefined,
        roiGeojson: roiSource === 'drawn' ? buildDrawnRoiGeoJson() : undefined,
        tileSize,
        overlap,
        epochs,
        vectorize: segVectorize,
      });
      setSegResult(res);
      onLayersUpdated(res.layers);
      if (res.figure) onFiguresGenerated([res.figure], false);
      setVisibleCode(res.generatedCode);
      setShowCode(true);
      onVaultChanged?.();
      setStatusMsg(isZh ? `深度学习分割/识别完成（${res.model}），矢量化目标 ${res.objectCount} 个，已入库结果仓库！` : `DL segmentation complete (${res.objectCount} objects).`);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const handleRunFishnet = async () => {
    if (!fishBoundary) return;
    setBusy(true);
    setError(null);
    try {
      const res = await runFishnetExtractApi({
        boundaryLayer: fishBoundary,
        scaleMode: fishScaleMode,
        pixelSourceLayer: fishScaleMode === 'native_pixel' ? (fishPixelSource || rasterLayers[0]?.name || '') : undefined,
        cellSizeMeters: fishCellM,
        gridShape: fishScaleMode === 'native_pixel' ? 'square' : fishShape,
        sourceLayers: fishSources.length ? fishSources : layers.map((l) => l.name),
      });
      onLayersUpdated(res.layers);
      setMlLayer(res.layer.name);
      setMlSourceType('layer');
      if (res.generatedCode) {
        setVisibleCode(res.generatedCode);
        setShowCode(true);
      }
      onVaultChanged?.();
      setStatusMsg(
        isZh
          ? (res.message
              || `渔网提取完成：${res.layer.featureCount} 个网格（${res.scaleMode === 'native_pixel' ? '遥感原像元' : '渔网尺度'} ${res.effectiveCellMeters ?? fishCellM}m），提取栅格 ${res.extractedRasters?.length || 0} 个 / 字段 ${res.extractedColumns?.length || 0} 列，已同步至建模源与结果仓库！`)
          : `Fishnet extracted ${res.layer.featureCount} cells.`
      );
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const handleUploadTable = async (file: File, sheetName?: string) => {
    setBusy(true);
    setError(null);
    try {
      const info = await inspectTableFileApi(file, sheetName);
      setTableFileObj(file);
      setTableMeta({
        filename: info.filename,
        contentBase64: info.contentBase64,
        sheets: info.sheets,
        selectedSheet: sheetName || info.sheets[0] || '',
        numericColumns: info.numericColumns,
        rowCount: info.rowCount,
      });
      setMlSourceType('table');
      if (info.numericColumns.length >= 1) {
        const roles = detectVariableRoles(info.numericColumns);
        setMlTarget(roles.target);
        setMlFeatures(roles.features);
        setMlRoleHint(roles.reason);
      }
      setStatusMsg(isZh ? `已解析表格 ${info.filename}（${info.rowCount} 行，${info.numericColumns.length} 个数值列）` : `Loaded ${info.filename} (${info.rowCount} rows)`);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const handleRunMlShap = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await runMlShapApi({
        layerName: mlSourceType === 'layer' ? mlLayer : undefined,
        fileContentBase64: mlSourceType === 'table' ? tableMeta?.contentBase64 : undefined,
        filename: mlSourceType === 'table' ? tableMeta?.filename : undefined,
        sheetName: mlSourceType === 'table' ? tableMeta?.selectedSheet : undefined,
        target: mlTarget,
        features: mlFeatures,
        modelType: mlModel,
        splitMode: mlSplitMode,
        mapToCanvas: mlMapToCanvas,
      });
      setMlResult(res);
      if (res.layers) onLayersUpdated(res.layers);
      if (res.figures?.length) onFiguresGenerated(res.figures, true);
      if (res.generatedCode) {
        setVisibleCode(res.generatedCode);
        setShowCode(true);
      }
      onVaultChanged?.();
      setStatusMsg(
        isZh
          ? `${mlModel.toUpperCase()} + SHAP 完成：Test R²=${res.metrics.testR2}, RMSE=${res.metrics.testRmse}；4 张 300 DPI 图表已送入科研图表台，空间图层已回图，成果已入库！`
          : `${mlModel.toUpperCase()} + SHAP complete: Test R²=${res.metrics.testR2}`
      );
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const handleRun3d = async () => {
    if (!thLayer) return;
    setBusy(true);
    setError(null);
    try {
      const res = await runRender3dApi({
        layerName: thLayer,
        heightField: thHeightField || undefined,
        colorField: thColorField || undefined,
        ramp: thRamp,
        curve: thCurve,
        gridShape: thGridShape,
        gridResolution: thGridRes,
      });
      onLayersUpdated(res.layers);
      if (res.generatedCode) {
        setVisibleCode(res.generatedCode);
        setShowCode(true);
      }
      onSwitch3d?.();
      onVaultChanged?.();
      setStatusMsg(isZh ? `三维专题图已生成：${res.layer.name}（已自动切换至 3D 视角并入库）` : `3D thematic map ready: ${res.layer.name}`);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ id: GeoAiTabId; zh: string; en: string; Icon: React.ComponentType<{ size?: string | number }> }> = [
    { id: 'rs_bands', zh: '多波段影像与指数', en: 'RS Bands & Indices', Icon: Satellite },
    { id: 'rs_classify', zh: 'LULC / LCZ 监督分类', en: 'LULC / LCZ Classify', Icon: Layers },
    { id: 'rs_segment', zh: '深度学习语义分割', en: 'DL Segmentation', Icon: Cpu },
    { id: 'fishnet', zh: '多栅格渔网提取', en: 'Raster Fishnet', Icon: Grid },
    { id: 'ml_shap', zh: 'ML/DL + SHAP 归因', en: 'ML/DL + SHAP', Icon: Brain },
    { id: 'render3d', zh: '三维专题制图', en: '3D Thematic', Icon: Box },
  ];

  return (
    <div
      style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,0.72)', zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
      onClick={onClose}
    >
      <div
        style={{
          width: 'min(1180px, 95vw)',
          height: 'min(820px, 90vh)',
          background: 'var(--bg-sidebar)',
          border: '1px solid var(--border)',
          borderRadius: 10,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 28px 70px rgba(0,0,0,0.6)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={16} color="#3B82F6" />
            <span style={{ fontSize: 14, fontWeight: 700 }}>{isZh ? '遥感 · GeoAI · 三维全透明科研工作流' : 'Remote Sensing · GeoAI · 3D Transparent Workflow'}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button className={showCode ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setShowCode((v) => !v)}>
              <Code2 size={11} />
              <span>{isZh ? '完整代码面板' : 'Code Panel'}</span>
            </button>
            <button className="icon-btn" onClick={onClose}><X size={15} /></button>
          </div>
        </div>

        {/* Workflow Pipeline Tab Bar */}
        <div style={{ display: 'flex', gap: 4, padding: '8px 14px', borderBottom: '1px solid var(--border-subtle)', overflowX: 'auto', background: 'var(--bg-elevated)' }}>
          {tabs.map(({ id, zh, en, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                onClick={() => { setTab(id); setError(null); }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 11px',
                  borderRadius: 6,
                  border: `1px solid ${active ? '#3B82F6' : 'var(--border)'}`,
                  background: active ? 'rgba(59,130,246,0.16)' : 'transparent',
                  color: active ? '#60A5FA' : 'var(--text-muted)',
                  fontSize: 12,
                  fontWeight: active ? 600 : 400,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <Icon size={13} />
                <span>{isZh ? zh : en}</span>
              </button>
            );
          })}
        </div>

        {/* Status / Error Banner */}
        {(error || statusMsg) && (
          <div
            style={{
              padding: '7px 14px',
              fontSize: 12,
              background: error ? 'rgba(239,68,68,0.14)' : 'rgba(16,185,129,0.14)',
              borderBottom: `1px solid ${error ? 'rgba(239,68,68,0.4)' : 'rgba(16,185,129,0.35)'}`,
              color: error ? '#FCA5A5' : '#6EE7B7',
            }}
          >
            {error || statusMsg}
          </div>
        )}

        {/* Main Split Body: Left Config & Results + Right Transparent Live Python Code */}
        <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
          <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* TAB 1: Multi-band RS Imagery & Spectral Indices */}
            {tab === 'rs_bands' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div className="card-box" style={{ padding: 12, border: '1px solid var(--border)', borderRadius: 8, background: 'var(--bg-elevated)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Sliders size={13} color="#38BDF8" />
                      <span>{isZh ? '多波段 GeoTIFF 合成与拉伸' : 'Multi-Band GeoTIFF Composite & Stretch'}</span>
                    </div>
                    <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>{isZh ? '选择已加载遥感影像 (.tif)' : 'Select Loaded Raster (.tif)'}</span>
                      <select value={rsLayer} onChange={(e) => setRsLayer(e.target.value)} className="select-sm">
                        <option value="">{isZh ? '-- 请先加载 GeoTIFF 影像 --' : '-- Load GeoTIFF first --'}</option>
                        {rasterLayers.map((l) => (
                          <option key={l.id} value={l.name}>{l.name} ({l.raster?.stats?.bandCount || 1} 波段)</option>
                        ))}
                      </select>
                    </label>

                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className={renderMode === 'rgb' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setRenderMode('rgb')}>
                        {isZh ? '三波段 RGB 合成' : 'RGB Composite'}
                      </button>
                      <button className={renderMode === 'single' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setRenderMode('single')}>
                        {isZh ? '单波段伪彩色' : 'Single Band'}
                      </button>
                    </div>

                    {renderMode === 'rgb' ? (
                      <>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                          {([
                            ['true', '真彩色 (R-G-B: 3-2-1)', [3, 2, 1]],
                            ['false_veg', '标准假彩色植被 (NIR-R-G: 4-3-2)', [4, 3, 2]],
                            ['false_urban', '城市建筑假彩色 (SWIR-NIR-R: 5-4-3)', [5, 4, 3]],
                          ] as const).map(([pid, lbl, b]) => (
                            <button
                              key={pid}
                              className={rgbPreset === pid ? 'btn-primary-xs' : 'btn-xs'}
                              onClick={() => { setRgbPreset(pid); setRgbBands([b[0], b[1], b[2]]); }}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                          {(['R', 'G', 'B'] as const).map((ch, idx) => (
                            <label key={ch} style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 3 }}>
                              <span>{ch} 波段</span>
                              <select
                                className="select-sm"
                                value={rgbBands[idx]}
                                onChange={(e) => {
                                  const next: [number, number, number] = [...rgbBands] as [number, number, number];
                                  next[idx] = Number(e.target.value);
                                  setRgbBands(next);
                                  setRgbPreset('custom');
                                }}
                              >
                                {Array.from({ length: Math.max(1, rsBandCount) }, (_, i) => (
                                  <option key={i + 1} value={i + 1}>B{i + 1} ({rsBandNames[i] || `Band_${i + 1}`})</option>
                                ))}
                              </select>
                            </label>
                          ))}
                        </div>
                        <label style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <span>{isZh ? '辐射拉伸方式' : 'Stretch'}</span>
                          <select className="select-sm" value={stretch} onChange={(e) => setStretch(e.target.value as 'p2_98' | 'minmax' | 'std2')}>
                            <option value="p2_98">2% - 98% 线性拉伸 (推荐)</option>
                            <option value="std2">±2σ 标准差拉伸</option>
                            <option value="minmax">Min - Max 全值域拉伸</option>
                          </select>
                        </label>
                      </>
                    ) : (
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <label style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <span>选择波段</span>
                          <select className="select-sm" value={singleBand} onChange={(e) => setSingleBand(Number(e.target.value))}>
                            {Array.from({ length: Math.max(1, rsBandCount) }, (_, i) => (
                              <option key={i + 1} value={i + 1}>B{i + 1} ({rsBandNames[i] || `Band_${i + 1}`})</option>
                            ))}
                          </select>
                        </label>
                        <label style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <span>色带</span>
                          <select className="select-sm" value={singleCmap} onChange={(e) => setSingleCmap(e.target.value)}>
                            {['RdYlGn', 'Viridis', 'YlOrRd', 'Blues', 'Plasma', 'Spectral'].map((c) => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </label>
                      </div>
                    )}

                    <button className="btn-primary-xs" disabled={busy || !rsLayer} onClick={() => void handleApplyRasterStyle()}>
                      <Play size={11} />
                      <span>{isZh ? '应用实时波段渲染' : 'Apply Band Render'}</span>
                    </button>
                  </div>

                  <div style={{ padding: 12, border: '1px solid var(--border)', borderRadius: 8, background: 'var(--bg-elevated)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Activity size={13} color="#10B981" />
                      <span>{isZh ? '真实光谱指数 / PCA / 纹理计算' : 'Spectral Indices / PCA / Texture'}</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5 }}>
                      {(['NDVI', 'NDWI', 'MNDWI', 'NDBI', 'EVI', 'BSI', 'PCA1', 'TEXTURE'] as const).map((op) => (
                        <button key={op} className={rsOp === op ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setRsOp(op)}>
                          {op}
                        </button>
                      ))}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.55 }}>
                      基于真实 GeoTIFF 多波段矩阵计算并输出带地理坐标的单波段 GeoTIFF，同时生成完整可复现 Python 代码并自动归档到右侧「结果仓库」。
                    </div>
                    <button className="btn-primary-xs" style={{ marginTop: 'auto' }} disabled={busy || !rsLayer} onClick={() => void handleComputeIndex()}>
                      <Play size={11} />
                      <span>{busy ? (isZh ? '计算中...' : 'Computing...') : isZh ? `计算真实 ${rsOp} 并上图` : `Compute ${rsOp}`}</span>
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: Real Supervised LULC / LCZ 17-Class Classification */}
            {tab === 'rs_classify' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>{isZh ? '输入多波段遥感影像 (.tif)' : 'Input Multi-Band GeoTIFF'}</span>
                    <select className="select-sm" value={rsLayer} onChange={(e) => setRsLayer(e.target.value)}>
                      <option value="">-- 请选择 GeoTIFF 影像 --</option>
                      {rasterLayers.map((l) => <option key={l.id} value={l.name}>{l.name} ({l.raster?.stats?.bandCount || 1}波段)</option>)}
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>{isZh ? '分类体系与配色标准' : 'Classification Scheme'}</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className={clsMode === 'lcz' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setClsMode('lcz')}>LCZ 17类 (Stewart & Oke)</button>
                      <button className={clsMode === 'lulc' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setClsMode('lulc')}>LULC 土地利用分类</button>
                    </div>
                  </label>
                </div>

                {/* ROI Sample Source: Drawn on Map OR Imported Layer */}
                <div style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-elevated)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <span style={{ fontSize: 12, fontWeight: 600 }}>{isZh ? 'ROI 训练样本来源：' : 'ROI Training Samples:'}</span>
                      <button className={roiSource === 'layer' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setRoiSource('layer')}>
                        {isZh ? '已加载 ROI 矢量图层' : 'Loaded ROI Layer'}
                      </button>
                      <button className={roiSource === 'drawn' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setRoiSource('drawn')}>
                        {isZh ? `地图手绘 ROI (${drawnRois.length} 个)` : `Drawn ROIs (${drawnRois.length})`}
                      </button>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn-primary-xs"
                        onClick={() => {
                          setRoiSource('drawn');
                          onStartRoiDrawing(clsMode);
                          onClose();
                        }}
                      >
                        <PenTool size={11} />
                        <span>{isZh ? '去地图上手绘 ROI 多边形' : 'Draw ROIs on Map'}</span>
                      </button>
                      {drawnRois.length > 0 && (
                        <button className="btn-xs" onClick={onClearDrawnRois}>{isZh ? '清空手绘' : 'Clear'}</button>
                      )}
                    </div>
                  </div>
                  {roiSource === 'layer' && (
                    <select className="select-sm" value={roiLayer} onChange={(e) => setRoiLayer(e.target.value)}>
                      <option value="">-- 选择含 class_id / lulc_id 字段的矢量图层 --</option>
                      {vectorLayers.map((l) => <option key={l.id} value={l.name}>{l.name} ({l.featureCount} 样本多边形)</option>)}
                    </select>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>分类器:</span>
                    <select className="select-sm" value={clsModel} onChange={(e) => setClsModel(e.target.value as 'rf' | 'xgb' | 'svm' | 'mlp')}>
                      <option value="rf">Random Forest (随机森林)</option>
                      <option value="xgb">XGBoost 梯度提升</option>
                      <option value="svm">SVM (RBF 核)</option>
                      <option value="mlp">MLP 神经网络</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input type="checkbox" checked={addIndices} onChange={(e) => setAddIndices(e.target.checked)} />
                    <span>自动叠加 NDVI/NDWI/NDBI + 5×5 纹理特征栈</span>
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input type="checkbox" checked={postFilter} onChange={(e) => setPostFilter(e.target.checked)} />
                    <span>3×3 多数滤波去噪</span>
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input type="checkbox" checked={clsVectorize} onChange={(e) => setClsVectorize(e.target.checked)} />
                    <span>输出矢量化地块</span>
                  </label>
                </div>

                <button className="btn-primary-xs" style={{ alignSelf: 'flex-start', padding: '7px 14px' }} disabled={busy} onClick={() => void handleRunClassify()}>
                  <Play size={12} />
                  <span>{busy ? '正在训练监督分类并计算混淆矩阵...' : `执行真实 ${clsMode.toUpperCase()} 监督分类`}</span>
                </button>

                {clsResult && (
                  <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10, background: 'var(--bg-elevated)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', gap: 14, fontSize: 12, fontWeight: 700 }}>
                      <span style={{ color: '#22C55E' }}>OA = {clsResult.oa}%</span>
                      <span style={{ color: '#38BDF8' }}>Kappa = {clsResult.kappa}</span>
                      <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>训练像元 {clsResult.trainPixels} / 验证像元 {clsResult.valPixels}</span>
                    </div>
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border)' }}>
                            <th style={{ textAlign: 'left', padding: '4px 6px' }}>类别</th>
                            <th style={{ textAlign: 'right', padding: '4px 6px' }}>面积 (km²)</th>
                            <th style={{ textAlign: 'right', padding: '4px 6px' }}>占比 (%)</th>
                            <th style={{ textAlign: 'right', padding: '4px 6px' }}>PA (%)</th>
                            <th style={{ textAlign: 'right', padding: '4px 6px' }}>UA (%)</th>
                            <th style={{ textAlign: 'right', padding: '4px 6px' }}>F1 (%)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {clsResult.classStats.map((cs) => (
                            <tr key={cs.classId} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                              <td style={{ padding: '4px 6px', display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span style={{ width: 10, height: 10, borderRadius: 2, background: cs.color, display: 'inline-block' }} />
                                {cs.className}
                              </td>
                              <td style={{ textAlign: 'right', padding: '4px 6px' }}>{cs.areaKm2}</td>
                              <td style={{ textAlign: 'right', padding: '4px 6px' }}>{cs.percent}%</td>
                              <td style={{ textAlign: 'right', padding: '4px 6px' }}>{cs.pa}%</td>
                              <td style={{ textAlign: 'right', padding: '4px 6px' }}>{cs.ua}%</td>
                              <td style={{ textAlign: 'right', padding: '4px 6px', fontWeight: 600 }}>{cs.f1}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* TAB 3: Real Deep Learning Semantic Segmentation / Object Recognition */}
            {tab === 'rs_segment' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>输入遥感 GeoTIFF 影像</span>
                    <select className="select-sm" value={rsLayer} onChange={(e) => setRsLayer(e.target.value)}>
                      <option value="">-- 请选择 GeoTIFF --</option>
                      {rasterLayers.map((l) => <option key={l.id} value={l.name}>{l.name}</option>)}
                    </select>
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>视觉任务类型</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className={segTask === 'semantic_seg' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setSegTask('semantic_seg')}>语义分割 (Pixel Mask)</button>
                      <button className={segTask === 'object_detect' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setSegTask('object_detect')}>目标识别与实例提取</button>
                    </div>
                  </label>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button className={segSource === 'unet_roi' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setSegSource('unet_roi')}>
                    PyTorch 多波段 SpectralUNet（基于真实 ROI 标注训练 + 滑窗推理）
                  </button>
                  <button className={segSource === 'custom_weights' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setSegSource('custom_weights')}>
                    加载本机预训练权重 (.onnx / .pt / .pth)
                  </button>
                </div>

                {segSource === 'custom_weights' ? (
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>本机权重文件路径（TorchScript `.pt` 或 `.onnx`）</span>
                    <input
                      className="input-sm"
                      value={weightsPath}
                      onChange={(e) => setWeightsPath(e.target.value)}
                      placeholder="例如: F:\models\segformer_urban.onnx 或 unet_building.pt"
                    />
                  </label>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                    <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>ROI 标注图层</span>
                      <select className="select-sm" value={roiLayer} onChange={(e) => setRoiLayer(e.target.value)}>
                        <option value="">-- 选择标注 ROI 图层 --</option>
                        {vectorLayers.map((l) => <option key={l.id} value={l.name}>{l.name}</option>)}
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>训练轮数 (Epochs)</span>
                      <input type="number" className="input-sm" min={4} max={60} value={epochs} onChange={(e) => setEpochs(Number(e.target.value))} />
                    </label>
                    <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>滑窗尺寸 / 重叠 (px)</span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <input type="number" className="input-sm" value={tileSize} onChange={(e) => setTileSize(Number(e.target.value))} style={{ width: '50%' }} />
                        <input type="number" className="input-sm" value={overlap} onChange={(e) => setOverlap(Number(e.target.value))} style={{ width: '50%' }} />
                      </div>
                    </label>
                  </div>
                )}

                <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 5 }}>
                  <input type="checkbox" checked={segVectorize} onChange={(e) => setSegVectorize(e.target.checked)} />
                  <span>将分割掩膜矢量化回图（计算目标面积 m²、周长与紧密度）</span>
                </label>

                <button className="btn-primary-xs" style={{ alignSelf: 'flex-start', padding: '7px 14px' }} disabled={busy} onClick={() => void handleRunSegment()}>
                  <Play size={12} />
                  <span>{busy ? 'PyTorch 滑窗切片训练/推理中...' : '启动深度学习语义分割 / 目标识别'}</span>
                </button>

                {segResult && (
                  <div style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-elevated)', fontSize: 12 }}>
                    <div><b>模型：</b>{segResult.model} · <b>矢量化目标：</b>{segResult.objectCount} 个</div>
                    {segResult.lossHistory.length > 0 && (
                      <div style={{ marginTop: 4, color: '#6EE7B7' }}>
                        Loss: {segResult.lossHistory[0]} → {segResult.lossHistory[segResult.lossHistory.length - 1]} · Pixel Accuracy: {segResult.accHistory[segResult.accHistory.length - 1]}%
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* TAB 4: Real Multi-Raster + Vector Fishnet Zonal Extraction */}
            {tab === 'fishnet' && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 600 }}>空间尺度模式</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={fishScaleMode === 'native_pixel' ? 'btn-primary-xs' : 'btn-xs'}
                      onClick={() => setFishScaleMode('native_pixel')}
                    >
                      <Satellite size={12} />
                      <span>遥感原像元尺度（按 GeoTIFF 原始像元）</span>
                    </button>
                    <button
                      type="button"
                      className={fishScaleMode === 'custom' ? 'btn-primary-xs' : 'btn-xs'}
                      onClick={() => setFishScaleMode('custom')}
                    >
                      <Grid size={12} />
                      <span>渔网尺度（自定义步长/形状）</span>
                    </button>
                  </div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    {fishScaleMode === 'native_pixel'
                      ? '读取所选遥感影像的仿射变换与坐标系，按原始像元大小（换算为米）生成网格；不做 50m 下限，也不自动放大。若研究区网格数超过 6000 会明确提示改用渔网尺度或缩小边界。'
                      : '按自定义步长生成规则渔网/六边形格网并提取栅格与矢量分区均值；网格过多时会自动放宽步长以控制渲染量。'}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: fishScaleMode === 'native_pixel' ? '1fr 1fr' : '1fr 1fr 1fr', gap: 10 }}>
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>研究区范围参考图层（栅格或矢量）</span>
                    <select className="select-sm" value={fishBoundary} onChange={(e) => setFishBoundary(e.target.value)}>
                      {layers.map((l) => <option key={l.id} value={l.name}>{l.name} ({l.layerType})</option>)}
                    </select>
                  </label>
                  {fishScaleMode === 'native_pixel' ? (
                    <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>参考遥感影像（原像元尺度来源）</span>
                      <select className="select-sm" value={fishPixelSource} onChange={(e) => setFishPixelSource(e.target.value)}>
                        {rasterLayers.length === 0 && <option value="">（暂无栅格，请先加载 GeoTIFF）</option>}
                        {rasterLayers.map((l) => {
                          const st: any = l.raster?.stats || {};
                          return <option key={l.id} value={l.name}>{l.name}（{st.width || '?'}×{st.height || '?'} 像元）</option>;
                        })}
                      </select>
                    </label>
                  ) : (
                    <>
                      <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span>渔网步长（米）</span>
                        <input type="number" className="input-sm" min={100} step={100} value={fishCellM} onChange={(e) => setFishCellM(Number(e.target.value))} />
                      </label>
                      <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span>网格形状</span>
                        <select className="select-sm" value={fishShape} onChange={(e) => setFishShape(e.target.value as 'square' | 'hex')}>
                          <option value="square">规则正方形渔网 (Square)</option>
                          <option value="hex">蜂窝六边形格网 (Hexbin)</option>
                        </select>
                      </label>
                    </>
                  )}
                </div>

                <div style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-elevated)' }}>
                  <div style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 6 }}>勾选要提取分区均值（含全波段 + NDVI/NDBI）的遥感栅格 / 矢量图层：</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {layers.map((l) => {
                      const checked = fishSources.includes(l.name);
                      return (
                        <label
                          key={l.id}
                          style={{
                            fontSize: 11.5,
                            padding: '4px 8px',
                            borderRadius: 5,
                            border: `1px solid ${checked ? '#3B82F6' : 'var(--border)'}`,
                            background: checked ? 'rgba(59,130,246,0.16)' : 'transparent',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5,
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setFishSources((prev) => (prev.includes(l.name) ? prev.filter((x) => x !== l.name) : [...prev, l.name]))}
                          />
                          <span>{l.name} ({l.layerType === 'raster' ? '栅格' : '矢量'})</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn-primary-xs" style={{ padding: '7px 14px' }} disabled={busy || !fishBoundary || (fishScaleMode === 'native_pixel' && !fishPixelSource)} onClick={() => void handleRunFishnet()}>
                    <Play size={12} />
                    <span>{busy ? '正在执行多栅格渔网分区统计...' : '生成渔网并提取多源遥感特征'}</span>
                  </button>
                  <button className="btn-xs" onClick={() => setTab('ml_shap')}>
                    <span>下一步：送入 ML/DL + SHAP 建模 →</span>
                  </button>
                </div>
              </>
            )}

            {/* TAB 5: ML / PyTorch DL + SHAP + CSV/XLSX Upload */}
            {tab === 'ml_shap' && (
              <>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button className={mlSourceType === 'layer' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setMlSourceType('layer')}>
                    <Layers size={11} /> <span>使用地图/渔网空间图层</span>
                  </button>
                  <button className={mlSourceType === 'table' ? 'btn-primary-xs' : 'btn-xs'} onClick={() => setMlSourceType('table')}>
                    <FileSpreadsheet size={11} /> <span>直接导入 CSV / Excel (.xlsx) 表格</span>
                  </button>
                </div>

                {mlSourceType === 'layer' ? (
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>选择空间属性图层 / 原像元样本表（如渔网、原像元采样结果）</span>
                    <select className="select-sm" value={mlLayer} onChange={(e) => setMlLayer(e.target.value)}>
                      <option value="">-- 选择含数值字段图层 --</option>
                      {mlLayerOptions.map((l) => <option key={l.id} value={l.name}>{l.name} ({l.featureCount} 行{l.layerType === 'table' ? ' · 属性表' : ''})</option>)}
                    </select>
                  </label>
                ) : (
                  <div style={{ padding: 10, borderRadius: 8, border: '1px dashed var(--border)', background: 'var(--bg-elevated)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12 }}>
                      <Upload size={14} color="#3B82F6" />
                      <span>{tableMeta ? `${tableMeta.filename} (${tableMeta.rowCount} 行)` : '点击上传 .csv 或 .xlsx / .xls 表格文件'}</span>
                      <input
                        type="file"
                        accept=".csv,.xlsx,.xls,.txt"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadTable(f);
                        }}
                      />
                    </label>
                    {tableMeta && tableMeta.sheets.length > 1 && (
                      <select
                        className="select-sm"
                        value={tableMeta.selectedSheet}
                        onChange={(e) => {
                          if (tableFileObj) void handleUploadTable(tableFileObj, e.target.value);
                        }}
                      >
                        {tableMeta.sheets.map((s) => <option key={s} value={s}>Sheet: {s}</option>)}
                      </select>
                    )}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>目标变量 (Y)</span>
                    <select className="select-sm" value={mlTarget} onChange={(e) => {
                      const next = e.target.value;
                      setMlTarget(next);
                      const roles = detectVariableRoles(activeMlNumericCols, activeMlColumnStats, {
                        previousTarget: next,
                        previousFeatures: mlFeatures.filter((c) => c !== next),
                        preferPrevious: true,
                      });
                      setMlFeatures(roles.features);
                      setMlRoleHint(`已手动切换因变量 Y 为「${next}」，自变量 X 已自动排除该列与编号/坐标辅助列。`);
                    }}>
                      {activeMlNumericCols.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>模型算法（ML + 深度学习）</span>
                    <select className="select-sm" value={mlModel} onChange={(e) => setMlModel(e.target.value as 'xgboost' | 'lightgbm' | 'random_forest' | 'pytorch_mlp' | 'ridge')}>
                      <option value="xgboost">XGBoost Regressor</option>
                      <option value="lightgbm">LightGBM Regressor</option>
                      <option value="random_forest">Random Forest</option>
                      <option value="pytorch_mlp">PyTorch 深度学习 MLP 神经网络</option>
                      <option value="ridge">Ridge 线性回归</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>验证策略</span>
                    <select className="select-sm" value={mlSplitMode} onChange={(e) => setMlSplitMode(e.target.value as 'random' | 'spatial_cv')}>
                      <option value="random">随机划分 (75% / 25%)</option>
                      <option value="spatial_cv">空间分块折验证 (Spatial Block K-Fold CV)</option>
                    </select>
                  </label>
                </div>

                {mlRoleHint && (
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    智能变量识别：{mlRoleHint}
                  </div>
                )}

                {activeMlNumericCols.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11.5, marginBottom: 5 }}>自变量特征 (X)：</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {activeMlFeatureCandidates.map((col) => {
                        const sel = mlFeatures.includes(col);
                        return (
                          <button
                            key={col}
                            className={sel ? 'btn-primary-xs' : 'btn-xs'}
                            onClick={() => setMlFeatures((prev) => (prev.includes(col) ? prev.filter((x) => x !== col) : [...prev, col]))}
                          >
                            {col}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 5 }}>
                  <input type="checkbox" checked={mlMapToCanvas} onChange={(e) => setMlMapToCanvas(e.target.checked)} />
                  <span>将预测值、残差与 Top SHAP 空间归因结果自动映射回地图图层（若表格含 lon/lat 列也会自动生成空间点图层）</span>
                </label>

                <button className="btn-primary-xs" style={{ alignSelf: 'flex-start', padding: '7px 14px' }} disabled={busy || !mlTarget || mlFeatures.length === 0} onClick={() => void handleRunMlShap()}>
                  <Play size={12} />
                  <span>{busy ? '正在训练模型 + 计算 SHAP + 生成 4 张 300 DPI 图表...' : '运行 ML/DL + SHAP 建模并映射回地图'}</span>
                </button>

                {mlResult && (
                  <div style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-elevated)', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                      <span>Train R²: <b style={{ color: '#60A5FA' }}>{mlResult.metrics.trainR2}</b></span>
                      <span>Test R²: <b style={{ color: '#22C55E' }}>{mlResult.metrics.testR2}</b></span>
                      <span>Test RMSE: <b style={{ color: '#F59E0B' }}>{mlResult.metrics.testRmse}</b></span>
                      <span>SHAP Engine: <b>{mlResult.shapEngine}</b></span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Top 驱动因子：{mlResult.topFeatures.slice(0, 5).map((f) => `${f.feature} (${(f.importance * 100).toFixed(1)}%)`).join(' · ')}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* TAB 6: 3D Thematic Visualization (Vector & Raster GeoTIFF Population Spikes!) */}
            {tab === 'render3d' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>选择空间图层（支持矢量面/点 或 人口密度等 GeoTIFF 栅格！）</span>
                    <select className="select-sm" value={thLayer} onChange={(e) => setThLayer(e.target.value)}>
                      {layers.map((l) => <option key={l.id} value={l.name}>{l.name} ({l.layerType === 'raster' ? '栅格 -> 三维尖峰柱' : '矢量 -> 三维棱柱'})</option>)}
                    </select>
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>色带与拉伸曲线</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <select className="select-sm" value={thRamp} onChange={(e) => setThRamp(e.target.value)} style={{ flex: 1 }}>
                        {['YlOrRd', 'Plasma', 'Viridis', 'RdYlGn', 'Spectral', 'Blues'].map((r) => <option key={r} value={r}>{r}</option>)}
                      </select>
                      <select className="select-sm" value={thCurve} onChange={(e) => setThCurve(e.target.value as 'linear' | 'sqrt' | 'log')} style={{ flex: 1 }}>
                        <option value="linear">线性拉伸</option>
                        <option value="sqrt">平方根平滑</option>
                        <option value="log">对数拉伸 (适合人口尖峰)</option>
                      </select>
                    </div>
                  </label>
                </div>

                {active3dLayer?.layerType === 'raster' ? (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>三维柱体格网形态</span>
                      <select className="select-sm" value={thGridShape} onChange={(e) => setThGridShape(e.target.value as 'hex' | 'square')}>
                        <option value="hex">六边形人口尖峰柱 (3D Hexbin)</option>
                        <option value="square">规整方格尖峰柱 (3D Grid Spike)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>采样格网分辨率 ({thGridRes} × {thGridRes})</span>
                      <input type="range" min={14} max={42} value={thGridRes} onChange={(e) => setThGridRes(Number(e.target.value))} />
                    </label>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>高度映射字段 (Height)</span>
                      <select className="select-sm" value={thHeightField} onChange={(e) => setThHeightField(e.target.value)}>
                        <option value="">自动匹配数值字段</option>
                        {(active3dLayer?.numericColumns || []).map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>颜色映射字段 (双变量 3D)</span>
                      <select className="select-sm" value={thColorField} onChange={(e) => setThColorField(e.target.value)}>
                        <option value="">与高度字段一致</option>
                        {(active3dLayer?.numericColumns || []).map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </label>
                  </div>
                )}

                <button className="btn-primary-xs" style={{ alignSelf: 'flex-start', padding: '7px 14px' }} disabled={busy || !thLayer} onClick={() => void handleRun3d()}>
                  <Box size={12} />
                  <span>{busy ? '正在生成三维柱状专题图...' : '一键三维可视化并切换 3D 视角'}</span>
                </button>
              </>
            )}
          </div>

          {/* Right: Always-Visible Transparent Full Runnable Code Panel */}
          {showCode && (
            <div style={{ width: 410, borderLeft: '1px solid var(--border)', background: '#0D1117', display: 'flex', flexDirection: 'column' }}>
              <div style={{ padding: '7px 10px', borderBottom: '1px solid #1E293B', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600, color: '#7DD3FC' }}>
                  <Code2 size={13} />
                  <span>{isZh ? '完整可运行源码（透明同步）' : 'Full Runnable Python Code'}</span>
                </div>
                {visibleCode && (
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      className="btn-xs"
                      onClick={() => {
                        onInsertCode(visibleCode, `${tab}_workflow.py`);
                        onClose();
                      }}
                    >
                      <span>{isZh ? '写入编辑器' : 'To Editor'}</span>
                    </button>
                    <button
                      className="btn-primary-xs"
                      onClick={() => {
                        onInsertCode(visibleCode, `${tab}_workflow.py`);
                        onRunCode(visibleCode);
                        onClose();
                      }}
                    >
                      <Play size={10} />
                      <span>{isZh ? '运行' : 'Run'}</span>
                    </button>
                  </div>
                )}
              </div>
              <pre
                style={{
                  flex: 1,
                  margin: 0,
                  padding: 10,
                  overflow: 'auto',
                  fontSize: 11,
                  lineHeight: 1.55,
                  fontFamily: 'Consolas, Monaco, monospace',
                  color: '#E6EDF3',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {visibleCode ||
                  (isZh
                    ? '# 执行左侧任意遥感/渔网/ML+SHAP/三维分析后，\n# 这里将实时展示 100% 完整可独立复现的 Python 源码。\n# 你可以直接审阅、修改参数、写入编辑器并重新运行。'
                    : '# Run any analysis on the left to inspect and edit the 100% complete runnable Python script here.')}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
