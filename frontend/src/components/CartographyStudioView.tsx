import { BlenderShelf, type BlenderTransfer } from './BlenderShelf';
import { researchStyle, researchCredit, researchLabel } from './researchBasemap';
import { esriBasemaps, esriStyle } from './esriBasemaps';
import { GridAxes,GridLines,ticksFor,defaultGrid } from './Graticule';
import { editingOutsideCanvas } from './studioKeys';
import {StudyLayouts,studyBoxes,type StudyKind} from './StudyLayouts';
import { PaperViewButtons, usePaperViewport } from './PaperViewport';
import {
  DecorControls,
  decorProps,
  decorStyle,
  getStops,
  BarArtwork,
  BarControls,
  initialBar,
} from './CartoDecor';
import type { ElementStyle } from './ElementFormat';
import { SeriesPanel, exportSeries, type Bookmark, type SeriesPage } from './CartoSeries';
import { useLayoutFrames, ExtentIndicator, FrameInspector, FramePicker } from './CartoFrames';
import {
  configureFrame,
  mainId,
  onPaper,
  pageBox,
  parseFramePlan,
  rectStyle,
  viewpoint,
  type FramePlan,
  type FrameSpec,
} from './cartoFrame';
import { syncLayoutLayers } from './cartoLayers';
import { handles, handleHint, resizedBox, type Handle } from './resizeBounds';
import {printFonts,fontLabel} from './printFonts';
import {FontSizeField, ElementFormat} from './ElementFormat';
import { composeLayout, paperScale, printPng, printTiff, renderPaper } from './layoutExport';
import { fetchJson } from '../api';
import type { ShareResult } from './CartoLinkedSubplots';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { PDFDocument } from 'pdf-lib';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  BarChart3,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Compass,
  Database,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Frame,
  Globe,
  Grid3X3,
  GripVertical,
  Hand,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Lock,
  Map as MapIcon,
  Maximize2,
  Minus,
  MousePointer2,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  Ruler,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Type,
  Unlock,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ENGINE_URL, localHeaders, saveVaultItemApi } from '../api';
import type { UiLocale, UiTheme } from '../i18n';
import { computeGraduatedBreaks, computeUniqueBreaks } from '../symbology';
import type { BasemapId, CatalogNode, CatalogResult, GeoLayer, LayerStyle } from '../types';
import { CATALOG_DRAG_MIME } from './DataCatalogPanel';
import { CartoLinkedSubplots, SingleSubplotPanel, renderEmbeddedStatChartSvg } from './CartoLinkedSubplots';
import {
  GRATICULE_STYLES,
  INSET_STYLES,
  JOURNAL_THEME_PRESETS,
  LEGEND_STYLES,
  NORTH_STYLES,
  SCALE_STYLES,
  TITLE_STYLES,
  formatCoordLabel,
  renderGraticuleThumbSvg,
  renderInsetOverviewSvg,
  renderLegendThumbSvg,
  renderNorthArrowSvg,
  renderScaleBarSvg,
  renderTitleThumbSvg,
  type CoordFormat,
  type FontPairId,
  type GraticuleSides,
  type GraticuleStyleId,
  type InsetStyleId,
  type JournalThemePreset,
  type LegendStyleId,
  type LegendSwatchShape,
  type NorthFrameStyle,
  type NorthStyle,
  type ScaleFrameStyle,
  type ScaleLabelPos,
  type ScaleStyle,
  type ScaleUnit,
  type TitleStyleId,
} from './cartographyStyles';

const LAYER_DRAG_MIME = 'application/x-gis-studio-layer';

export interface CartographyStudioProps {
  blenderTransfer?: BlenderTransfer|null;
  consumeBlender?: ()=>void;
  draft: unknown;
  onDraft: (k: string, v: unknown) => void;
  locale: UiLocale;
  theme: UiTheme;
  layers: GeoLayer[];
  activeLayerId: string | null;
  workspaceCatalog?: CatalogResult | null;
  initialCenter?: [number, number];
  initialZoom?: number;
  onToggleLayer: (id: string) => void;
  onSelectLayer: (id: string) => void;
  onRemoveLayer?: (id: string) => void;
  onReorderLayers?: (fromIdx: number, toIdx: number) => void;
  onUpdateLayerStyle?: (id: string, patch: Partial<LayerStyle>) => void;
  onOpenSymbology?: (id: string) => void;
  onImportLayer?: () => void;
  onDropFiles?: (files: FileList | File[]) => void;
  onDropCatalogItem?: (item: Pick<CatalogNode, 'path' | 'name' | 'subLayer'>) => void;
  onRefreshCatalog?: () => void;
  onVaultChanged?: () => void;
  onAskAgent?: (prompt: string) => void;
  onBackToMap?: () => void;
  onFigures?: (source?: { title: string; dataUrl: string }) => void;
}

type RibbonTab = 'layout' | 'insert' | 'share';
type LeftPaneTab = 'contents' | 'catalog';
type SelectedElementId =
  | 'page'
  | 'mapFrame'
  | 'graticule'
  | 'north'
  | 'bar'
  | 'series'
  | 'scale'
  | 'legend'
  | 'inset'
  | 'chart'
  | 'title'
  | 'footer'
  | `layer:${string}`
  | `anno:${string}`;

type TransformKind = 'bar' | 'north' | 'scale' | 'legend' | 'inset' | 'chart' | 'title' | 'footer' | 'anno';
type ResizeCorner = Handle;

const CARTO_TEMPLATES_STORAGE_KEY = 'monster_hero_carto_templates_v1';

interface SavedLayoutTemplate {
  id: string;
  name: string;
  savedAt: string;
  config: Record<string, unknown>;
}

type PaperPresetId = 'nature_single'|'plos_column'|'plos_full'|'sci_double' | 'sci_single' | 'nature_double' | 'a4_l' | 'a4_p' | 'ppt_16_9' | 'square';
type SubplotMode = '1x1' | '1x2' | '2x1' | '2x2';

interface PaperSpec {
  id: PaperPresetId;
  labelZh: string;
  labelEn: string;
  widthMm: number;
  heightMm: number;
  noteZh: string;
}

const PAPER_SPECS: PaperSpec[] = [
  {
    id: 'sci_double',
    labelZh: '通用双栏 (178 × 120 mm)',
    labelEn: 'SCI Double Col (178×120mm)',
    widthMm: 178,
    heightMm: 120,
    noteZh: '常用双栏尺寸，投稿前请核对期刊要求',
  },
  {
    id: 'sci_single',
    labelZh: '通用单栏 (85 × 72 mm)',
    labelEn: 'SCI Single Col (85×72mm)',
    widthMm: 85,
    heightMm: 72,
    noteZh: '单栏紧凑研究区示意图',
  },
  ...JOURNAL_THEME_PRESETS.map(p=>({
    id:p.id as PaperPresetId,labelZh:p.journal+' '+p.labelZh+' ('+p.width+' × '+p.height+' mm)',labelEn:p.journal+' '+p.labelEn+' ('+p.width+' × '+p.height+' mm)',
    widthMm:p.width,heightMm:p.height,noteZh:p.guidance,
  })),
  {
    id: 'a4_l',
    labelZh: 'A4 横向 (297 × 210 mm)',
    labelEn: 'A4 Landscape (297×210mm)',
    widthMm: 297,
    heightMm: 210,
    noteZh: '标准大画幅横向专题图',
  },
  {
    id: 'a4_p',
    labelZh: 'A4 纵向 (210 × 297 mm)',
    labelEn: 'A4 Portrait (210×297mm)',
    widthMm: 210,
    heightMm: 297,
    noteZh: '学位论文整页纵向出图',
  },
  {
    id: 'ppt_16_9',
    labelZh: '学术汇报 16:9 (338 × 190 mm)',
    labelEn: 'Slide 16:9 (338×190mm)',
    widthMm: 338,
    heightMm: 190,
    noteZh: '答辩 / 会议高清宽屏',
  },
  {
    id: 'square',
    labelZh: '正方形专题 (140 × 140 mm)',
    labelEn: 'Square (140×140mm)',
    widthMm: 140,
    heightMm: 140,
    noteZh: '对称方形研究区图幅',
  },
];

const FONT_PAIRS: Record<string, { label: string; css: string }> = {
  journal_cn_en: {
    label: '宋体 + Times New Roman（中文核心/SCI）',
    css: '"Times New Roman", "SimSun", "STSong", Georgia, serif',
  },
  times_serif: {
    label: 'Times New Roman（英文顶刊衬线）',
    css: '"Times New Roman", Georgia, "SimSun", serif',
  },
  arial_sans: {
    label: 'Arial / Helvetica（Nature/Science 无衬线）',
    css: 'Arial, Helvetica, "Microsoft YaHei", sans-serif',
  },
  yahei_arial: {
    label: '微软雅黑 + Arial（现代汇报）',
    css: 'Arial, "Microsoft YaHei", "PingFang SC", sans-serif',
  },
  ...Object.fromEntries(printFonts.map(font=>[font,{label:fontLabel(font),css:'"'+font+'", "Microsoft YaHei", sans-serif'}])),
  simhei_arial: { label: '黑体 + Arial（醒目标题）', css: 'Arial, "SimHei", "STHeiti", sans-serif' },
};

const CARTO_BASEMAPS: Array<{ id: BasemapId | 'none'; label: string }> = [
  { id: 'carto-light', label: researchLabel(false) },
  { id: 'carto-dark', label: researchLabel(true) },
  ...esriBasemaps,
  { id: 'osm', label: 'OpenStreetMap 路网' },
  { id: 'opentopo', label: 'OpenTopoMap 等高线' },
  { id: 'none', label: '纯白无底图（矢量出版）' },
];

interface LayoutAnnotation {
  picture?: { src:string; width:number; height:number; aspect:number; opacity:number };
  id: string;
  text: string;
  xPct: number;
  yPct: number;
  fontSize: number;
  color: string;
  bold: boolean;
  hasBg: boolean;
}

interface DraggableBoxPos {
  xPct: number;
  yPct: number;
}

function buildCartoBasemapStyle(id: BasemapId | 'none'): maplibregl.StyleSpecification {
  if (id === 'none') {
    return {
      version: 8,
      sources: {},
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#F8FAFC' } }],
    };
  }
  const esri = esriStyle(id);
  if (esri) return esri;
  if (id === 'osm') {
    return {
      version: 8,
      sources: {
        osm: {
          type: 'raster',
          tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'osm' }],
    };
  }
  if (id === 'opentopo') {
    return {
      version: 8,
      sources: {
        opentopo: {
          type: 'raster',
          tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'opentopo' }],
    };
  }
  return researchStyle(id === 'carto-dark');
}

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const CartographyStudioView: React.FC<CartographyStudioProps> = ({
  draft,
  onDraft,
  locale,
  theme,
  layers: projectLayers,
  activeLayerId,
  workspaceCatalog,
  initialCenter = [116.395, 39.915],
  initialZoom = 11.2,
  onToggleLayer,
  onSelectLayer,
  onRemoveLayer,
  onReorderLayers,
  onUpdateLayerStyle,
  onOpenSymbology,
  onImportLayer,
  onDropFiles,
  onDropCatalogItem,
  onRefreshCatalog,
  onVaultChanged,
  onAskAgent,
  onBackToMap,
  onFigures,blenderTransfer,consumeBlender,
}) => {
  const isZh = locale === 'zh';
  const restored = useRef(draft as Record<string, unknown> | undefined).current;
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [removedLayerIds,setRemovedLayerIds]=useState<string[]>([]);
  const removedLayers=projectLayers.filter(l=>removedLayerIds.includes(l.id));
  const layers = useMemo(
    () => projectLayers.filter(l=>!removedLayerIds.includes(l.id)).map((l) => (hiddenIds.includes(l.id) ? { ...l, visible: false } : l)),
    [projectLayers, hiddenIds,removedLayerIds],
  );
  function reorderLayoutLayers(from:number,to:number){
    const a=projectLayers.findIndex(l=>l.id===layers[from]?.id);
    const b=projectLayers.findIndex(l=>l.id===layers[to]?.id);
    if(a>=0&&b>=0&&a!==b)onReorderLayers?.(a,b);
  }
  function removeFromLayout(id:string){
    const layer=layers.find(l=>l.id===id);
    if(!layer||seriesBusy.current)return;
    setRemovedLayerIds(prev=>[...new Set([...prev,id])]);
    if(bar.show&&barSource?.layer.id===id)setBar(prev=>({...prev,show:false}));
    if(showStatChart&&chartLayer?.id===id)setShowStatChart(false);
    setSelectedEl('page');
    showToastMsg(isZh ? '已从版面移除「'+layer.name+'」，工程源图层保留。Ctrl+Z 撤销' : 'Removed '+layer.name+' from this layout. Ctrl+Z to undo.');
  }
  function restoreToLayout(id:string){
    setRemovedLayerIds(prev=>prev.filter(i=>i!==id));
    setSelectedEl(`layer:${id}`);
  }
  function hideLayer(id: string) {
    setHiddenIds((ids) => [...new Set([...ids, id])]);
    showToastMsg('仅在当前版面隐藏，工作区保留图层');
  }
  function toggleInLayout(id: string) {
    if (hiddenIds.includes(id)) setHiddenIds((ids) => ids.filter((i) => i !== id));
    else if (projectLayers.find((l) => l.id === id)?.visible) hideLayer(id);
    else onToggleLayer(id);
  }

  // Ribbon & Pane visibility
  const [ribbonTab, setRibbonTab] = useState<RibbonTab>('layout');
  const [leftPaneTab, setLeftPaneTab] = useState<LeftPaneTab>('contents');
  const [contentsOpen, setContentsOpen] = useState(true);
  const [formatOpen, setFormatOpen] = useState(true);
  const [layersExpanded, setLayersExpanded] = useState(true);
  const [elementsExpanded, setElementsExpanded] = useState(true);
  const [catalogFilter, setCatalogFilter] = useState('');
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [canvasDragOver, setCanvasDragOver] = useState(false);
  const [dragLayerIdx, setDragLayerIdx] = useState<number | null>(null);
  const [selectedEl, setSelectedEl] = useState<SelectedElementId>('page');
  const [mapActivated, setMapActivated] = useState(false);

  // Page Setup & Journal Theme
  const [activeThemeId, setActiveThemeId] = useState<string>('');
  const [paperPreset, setPaperPreset] = useState<PaperPresetId>('sci_double');
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [showRulers, setShowRulers] = useState(true);
  const [paperBg, setPaperBg] = useState('#FFFFFF');
  const [subplotMode, setSubplotMode] = useState<SubplotMode>('1x1');
  const [subplotLabels, setSubplotLabels] = useState<string[]>(['(a)', '(b)', '(c)', '(d)']);

  // Basemap & Map State (default crisp publication light basemap so frameless native vector icons stay razor-sharp)
  const [basemap, setBasemap] = useState<BasemapId | 'none'>('none');
  const [styleReady, setStyleReady] = useState(0);
  const [liveBounds, setLiveBounds] = useState<[number, number, number, number]>([
    116.18, 39.74, 116.61, 40.08,
  ]);
  const [liveZoom, setLiveZoom] = useState(initialZoom);
  const [liveCenter, setLiveCenter] = useState<[number, number]>(initialCenter);

  // Typography, Title Style & Neatline (Title & Footer freely movable + resizable!)
  const [fontPair, setFontPair] = useState<string>('journal_cn_en');
  const [titleStyle, setTitleStyle] = useState<TitleStyleId>('classic_center');
  const [textColor, setTextColor] = useState('#0F172A');
  const [borderColor, setBorderColor] = useState('#0F172A');
  const [outerBorderWidth, setOuterBorderWidth] = useState(2.2);
  const [innerBorderWidth, setInnerBorderWidth] = useState(1.0);
  const [mainRemoved,setMainRemoved]=useState(false);
  const [removedLabels,setRemovedLabels]=useState<string[]>([]);
  const [showTitle, setShowTitle] = useState(true);
  const [mapTitle, setMapTitle] = useState(isZh ? '研究区空间分布图' : 'Spatial Distribution of Study Area');
  const [mapSubtitle, setMapSubtitle] = useState(isZh ? '' : 'WGS 84 (EPSG:4326) · Thematic Cartography');
  const [titleSize, setTitleSize] = useState(14);
  const [titlePos, setTitlePos] = useState<DraggableBoxPos>({ xPct: 50, yPct: 5.7 });
  const [bodySize, setBodySize] = useState(8);
  const pt = (v: number) => (v * 25.4 * 4) / 72;
  const [showFooter, setShowFooter] = useState(true);
  const [crsNote, setCrsNote] = useState(
    isZh
      ? '地图投影  Web Mercator (EPSG:3857)    经纬网  WGS 84'
      : 'Web Mercator (EPSG:3857) · WGS 84 graticule',
  );
  const [footerSize, setFooterSize] = useState(7.5);
  const [footerPos, setFooterPos] = useState<DraggableBoxPos>({ xPct: 50, yPct: 97.5 });
  const [editingInline, setEditingInline] = useState<string | null>(null);
  const [liveResizeBadge, setLiveResizeBadge] = useState<string | null>(null);

  // Graticule & Neatline Styles
  const [gridLook,setGridLook]=useState(defaultGrid);
  const [showGrid, setShowGrid] = useState(true);
  const [showGridLines, setShowGridLines] = useState(true);
  const [graticuleStyle, setGraticuleStyle] = useState<GraticuleStyleId>('double_neatline');
  const [coordFormat, setCoordFormat] = useState<CoordFormat>('dd');
  const [graticuleSides, setGraticuleSides] = useState<GraticuleSides>('all');
  const [gridTicksCount, setGridTicksCount] = useState<3 | 4 | 5>(3);
  const [gridOpacity, setGridOpacity] = useState(0.22);

  // North Arrow (12 styles — frameless transparent native vector by default, freely movable & resizable!)
  const [showNorth, setShowNorth] = useState(true);
  const [northStyle, setNorthStyle] = useState<NorthStyle>('classic_split');
  const [northFrame, setNorthFrame] = useState<NorthFrameStyle>('none');
  const [northRotation, setNorthRotation] = useState(0);
  const [northSize, setNorthSize] = useState(32);
  const [northPos, setNorthPos] = useState<DraggableBoxPos>({ xPct: 82, yPct: 14 });
  const [northBgOpacity, setNorthBgOpacity] = useState(0);

  // Scale Bar (9 styles — frameless transparent native vector by default, freely movable & resizable!)
  const [showScale, setShowScale] = useState(true);
  const [scaleStyle, setScaleStyle] = useState<ScaleStyle>('alternating');
  const [scaleFrame, setScaleFrame] = useState<ScaleFrameStyle>('none');
  const [scaleScale, setScaleScale] = useState(1.0);
  const [scaleUnit, setScaleUnit] = useState<ScaleUnit>('auto');
  const [scaleLabelPos, setScaleLabelPos] = useState<ScaleLabelPos>('top');
  const [showNumericScale, setShowNumericScale] = useState(false);
  const [scalePos, setScalePos] = useState<DraggableBoxPos>({ xPct: 76, yPct: 89 });
  const [scaleBgOpacity, setScaleBgOpacity] = useState(0);

  // Legend (6 styles — frameless clean typography by default, freely movable & resizable!)
  const [showLegend, setShowLegend] = useState(true);
  const [legendStyle, setLegendStyle] = useState<LegendStyleId>('minimal_clean');
  const [legendScale, setLegendScale] = useState(1.0);
  const [legendSwatchShape, setLegendSwatchShape] = useState<LegendSwatchShape>('rect');
  const [legendTitle, setLegendTitle] = useState(isZh ? '图例' : 'Legend');
  const [legendCols, setLegendCols] = useState<1 | 2 | 3>(1);
  const [legendPos, setLegendPos] = useState<DraggableBoxPos>({ xPct: 76.5, yPct: 28 });
  const [legendBgOpacity, setLegendBgOpacity] = useState(0);
  const [legendBox,setLegendBox]=useState<{w:number;h:number}|null>(null);
  const [legendTarget,chooseLegendTarget]=useState('');
  const [legendAliases, setLegendAliases] = useState<Record<string, string>>({});

  // Inset Overview Map (6 styles — freely movable & resizable!)
  const [showInset, setShowInset] = useState(false);
  const [insetStyle, setInsetStyle] = useState<InsetStyleId>('china_outline');
  const [insetAccentColor, setInsetAccentColor] = useState('#DC2626');
  const [insetLabel, setInsetLabel] = useState(isZh ? '图框中心位置' : 'Study Area Location');
  const [insetPos, setInsetPos] = useState<DraggableBoxPos>({ xPct: 79, yPct: 46 });
  const [insetSize, setInsetSize] = useState(106);

  // Embedded Statistical Inset Chart (frameless, freely movable & 4-corner resizable!)
  const [showStatChart, setShowStatChart] = useState(false);
  const [statChartTitle, setStatChartTitle] = useState(isZh ? '类别占比' : 'Class share');
  const [statChartLayerId, setStatChartLayerId] = useState<string>('');
  const [statField, setStatField] = useState('');
  const [statBand, setStatBand] = useState(1);
  const [shares, setShares] = useState<ShareResult | null>(null);
  const [chartNotice, setChartNotice] = useState('');
  const chartLayer = statChartLayerId
    ? layers.find((l) => l.id === statChartLayerId)
    : layers.find((l) => l.visible && l.layerType !== 'tile');
  useEffect(() => {
    setShares(null);
    if (!showStatChart) return;
    if (!chartLayer) {
      setChartNotice('请先选择图层');
      return;
    }
    if (chartLayer.layerType !== 'raster' && !statField) {
      setChartNotice('请在属性中选择分类字段');
      return;
    }
    let current = true;
    setChartNotice('统计中…');
    const q = new URLSearchParams({ layer: chartLayer.id, field: statField, band: String(statBand) });
    fetchJson<ShareResult>(ENGINE_URL + '/cartography/shares?' + q)
      .then((v) => {
        if (current) {
          setShares(v);
          setChartNotice('');
        }
      })
      .catch((err) => {
        if (current) setChartNotice(String(err).replace(/^Error: /, ''));
      });
    return () => {
      current = false;
    };
  }, [showStatChart, chartLayer?.id, chartLayer?.featureCount, chartLayer?.raster, statField, statBand]);
  const [statChartPos, setStatChartPos] = useState<DraggableBoxPos>({ xPct: 76, yPct: 65 });
  const [statChartSize, setStatChartSize] = useState(148);
  const [statChartFrame, setStatChartFrame] = useState<NorthFrameStyle>('none');

  // Truly Independent Linked Multi-Panel Subplots Layer Assignment (panelIdx -> layerIds[])
  const [subplotLayerMap, setSubplotLayerMap] = useState<Record<number, string[]>>({});
  const subplotMapsRef = useRef<Record<number, maplibregl.Map | null>>({});

  // Personal / Lab Reusable Layout Templates (.layout.json + localStorage)
  const [savedTemplates, setSavedTemplates] = useState<SavedLayoutTemplate[]>(() => {
    try {
      const raw = localStorage.getItem(CARTO_TEMPLATES_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as SavedLayoutTemplate[]) : [];
    } catch {
      return [];
    }
  });
  const templateFileInputRef = useRef<HTMLInputElement | null>(null);

  // Draggable & Resizable Text Annotations (frameless transparent by default!)
  const [decor, setDecor] = useState<Record<string, ElementStyle>>({});
  const [bar, setBar] = useState(initialBar);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const seriesBusy = useRef(false),
    stopSeries = useRef(false);
  const [seriesStatus, setSeriesStatus] = useState('');
  const [seriesTitle, setSeriesTitle] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState<LayoutAnnotation[]>([]);

  // Export State
  const [exportDpi, setExportDpi] = useState<150 | 300 | 600>(300);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Cursor mm tracking on rulers + real pasteboard container size for 100% accurate Auto-Fit
  const [cursorMm, setCursorMm] = useState<{ x: number; y: number } | null>(null);

  const paperSheetRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapFrameBoxRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const prevLayerCountRef = useRef(projectLayers.length);
  const dragStateRef = useRef<{
    mode: 'move' | 'resize';
    kind: TransformKind;
    corner?: ResizeCorner;
    annoId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origVal: number;
    moved?:boolean;
    box?:{x:number;y:number;w:number;h:number};
  } | null>(null);

  const paperSpec = useMemo(
    () => PAPER_SPECS.find((p) => p.id === paperPreset) || PAPER_SPECS[0],
    [paperPreset],
  );
  const effectivePaper = useMemo(() => {
    const w = paperSpec.widthMm;
    const h = paperSpec.heightMm;
    if (orientation === 'portrait' && w > h) return { widthMm: h, heightMm: w };
    if (orientation === 'landscape' && h > w) return { widthMm: h, heightMm: w };
    return { widthMm: w, heightMm: h };
  }, [paperSpec, orientation]);

  const sheetPx = usePaperViewport(effectivePaper.widthMm, effectivePaper.heightMm);
  const pageZoom = Math.round(sheetPx.scale * 100);
  const activeFontCss = FONT_PAIRS[fontPair]?.css || FONT_PAIRS.journal_cn_en.css;

  const activeBasemapStyle = useMemo(() => buildCartoBasemapStyle(basemap), [basemap]);

  const showToastMsg = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const [framePlan, setFramePlan] = useState<FramePlan>(() => parseFramePlan(restored?.framePlan));
  const freeLayout = subplotMode === '1x1';
  const frames = useLayoutFrames(
    effectivePaper,
    paperSheetRef,
    mapFrameBoxRef,
    mapRef,
    framePlan,
    setFramePlan,
    freeLayout,
    { center: liveCenter, zoom: liveZoom },
    mapActivated,
    setMapActivated,
    () => {
      setSelectedEl('mapFrame');
      setFormatOpen(true);
    },
    showToastMsg,
  );
  const mainBinding = freeLayout ? frames.main.binding : undefined;
  const focusMain = frames.frame.id === mainId;
  const activePrimary = mapActivated && focusMain;
  const mainLock = freeLayout ? frames.main.lock : 'none';
  const standalone = freeLayout && framePlan.frames.length > 1;
  const labelForFrame = (f: FrameSpec) => f.name || '地图框';
  const buildCurrentLayoutSnapshot = useCallback(
    () => ({
      bodySize,
      decor,
      bar,
      bookmarks,
      annotations,
      activeThemeId,
      hiddenIds,removedLayerIds,
      statField,
      statBand,
      statChartLayerId,
      subplotLayerMap,
      framePlan,
      legendAliases,
      legendBox,
      showGrid,
      showGridLines,
      paperPreset,
      orientation,
      paperBg,
      textColor,
      borderColor,
      basemap,
      fontPair,
      titleStyle,
      graticuleStyle,
      coordFormat,
      graticuleSides,
      gridTicksCount,
      gridOpacity,
      outerBorderWidth,
      innerBorderWidth,
      subplotMode,
      subplotLabels,
      mainRemoved,removedLabels,gridLook,
      showTitle,
      mapTitle,
      mapSubtitle,
      titleSize,
      titlePos,
      showFooter,
      crsNote,
      footerSize,
      footerPos,
      showNorth,
      northStyle,
      northFrame,
      northRotation,
      northSize,
      northPos,
      northBgOpacity,
      showScale,
      scaleStyle,
      scaleFrame,
      scaleScale,
      scaleUnit,
      scaleLabelPos,
      showNumericScale,
      scalePos,
      scaleBgOpacity,
      showLegend,
      legendStyle,
      legendScale,
      legendSwatchShape,
      legendTitle,
      legendCols,
      legendPos,
      legendBgOpacity,
      showInset,
      insetStyle,
      insetAccentColor,
      insetLabel,
      insetPos,
      insetSize,
      showStatChart,
      statChartTitle,
      statChartPos,
      statChartSize,
      statChartFrame,
      exportDpi,
    }),
    [
      bodySize,
      decor,
      bar,
      bookmarks,
      annotations,
      activeThemeId,
      hiddenIds,removedLayerIds,
      statField,
      statBand,
      statChartLayerId,
      subplotLayerMap,
      framePlan,
      legendAliases,
      legendBox,
      showGrid,
      showGridLines,
      paperPreset,
      orientation,
      paperBg,
      textColor,
      borderColor,
      basemap,
      fontPair,
      titleStyle,
      graticuleStyle,
      coordFormat,
      graticuleSides,
      gridTicksCount,
      gridOpacity,
      outerBorderWidth,
      innerBorderWidth,
      subplotMode,
      subplotLabels,
      mainRemoved,removedLabels,gridLook,
      showTitle,
      mapTitle,
      mapSubtitle,
      titleSize,
      titlePos,
      showFooter,
      crsNote,
      footerSize,
      footerPos,
      showNorth,
      northStyle,
      northFrame,
      northRotation,
      northSize,
      northPos,
      northBgOpacity,
      showScale,
      scaleStyle,
      scaleFrame,
      scaleScale,
      scaleUnit,
      scaleLabelPos,
      showNumericScale,
      scalePos,
      scaleBgOpacity,
      showLegend,
      legendStyle,
      legendScale,
      legendSwatchShape,
      legendTitle,
      legendCols,
      legendPos,
      legendBgOpacity,
      showInset,
      insetStyle,
      insetAccentColor,
      insetLabel,
      insetPos,
      insetSize,
      showStatChart,
      statChartTitle,
      statChartPos,
      statChartSize,
      statChartFrame,
      exportDpi,
    ],
  );

  const applyLayoutConfig = useCallback(
    (cfg: Record<string, unknown>, label?: string) => {
      setDecor(cfg.decor && typeof cfg.decor === 'object' ? (cfg.decor as Record<string, ElementStyle>) : {});
      setBar({ ...initialBar, ...(cfg.bar && typeof cfg.bar === 'object' ? cfg.bar : {}) });
      setBookmarks(
        Array.isArray(cfg.bookmarks)
          ? cfg.bookmarks.filter(
              (b) =>
                typeof b?.name === 'string' &&
                Array.isArray(b.view?.center) &&
                b.view.center.length === 2 &&
                b.view.center.every(Number.isFinite) &&
                Number.isFinite(b.view.zoom),
            )
          : [],
      );
      setGridLook({...defaultGrid,...(typeof cfg.gridLook==='object'?cfg.gridLook:{})});
      setMainRemoved(cfg.mainRemoved===true);
      setRemovedLabels(Array.isArray(cfg.removedLabels)?cfg.removedLabels:[]);
      const plan = parseFramePlan(cfg.framePlan);
      setFramePlan(plan);
      setMapActivated(false);
      if (
        mapRef.current &&
        Array.isArray(cfg.liveCenter) &&
        cfg.liveCenter.length === 2 &&
        cfg.liveCenter.every(Number.isFinite) &&
        Math.abs(cfg.liveCenter[1]) <= 85.052 &&
        typeof cfg.liveZoom === 'number' &&
        Number.isFinite(cfg.liveZoom)
      ) {
        configureFrame(mapRef.current, false);
        mapRef.current.jumpTo({ center: cfg.liveCenter as [number, number], zoom: cfg.liveZoom });
        configureFrame(mapRef.current, false, cfg.subplotMode === '1x1' ? plan.frames[0].lock : 'none');
      }
      if (cfg.activeThemeId != null) setActiveThemeId(cfg.activeThemeId as typeof activeThemeId);
      if (cfg.bodySize != null) setBodySize(cfg.bodySize as typeof bodySize);
      if (cfg.annotations != null) setAnnotations(cfg.annotations as typeof annotations);
      if (cfg.statField != null) setStatField(cfg.statField as typeof statField);
      if (cfg.statBand != null) setStatBand(cfg.statBand as typeof statBand);
      if (cfg.statChartLayerId != null) setStatChartLayerId(cfg.statChartLayerId as typeof statChartLayerId);
      if (cfg.subplotLayerMap != null) setSubplotLayerMap(cfg.subplotLayerMap as typeof subplotLayerMap);
      setRemovedLayerIds(Array.isArray(cfg.removedLayerIds) ? cfg.removedLayerIds.filter(id=>typeof id==='string') : []);
      if (cfg.hiddenIds != null) setHiddenIds(cfg.hiddenIds as typeof hiddenIds);
      if (cfg.legendAliases != null) setLegendAliases(cfg.legendAliases as typeof legendAliases);
      setLegendBox(cfg.legendBox && typeof cfg.legendBox==='object' && Number.isFinite((cfg.legendBox as {w:number}).w) && Number.isFinite((cfg.legendBox as {h:number}).h)?cfg.legendBox as {w:number;h:number}:null);
      const legacyGrid=cfg.showGrid!==false && cfg.graticuleStyle!=='no_frame';
      setShowGrid(typeof cfg.showGridLines==='boolean'?cfg.showGrid!==false:legacyGrid);
      setShowGridLines(typeof cfg.showGridLines==='boolean'?cfg.showGridLines:legacyGrid && cfg.graticuleStyle!=='outer_ticks_only' && cfg.gridOpacity!==0);
      if (cfg.northRotation != null) setNorthRotation(cfg.northRotation as typeof northRotation);
      if (cfg.scaleUnit != null) setScaleUnit(cfg.scaleUnit as typeof scaleUnit);
      if (cfg.scaleLabelPos != null) setScaleLabelPos(cfg.scaleLabelPos as typeof scaleLabelPos);
      if (cfg.showNumericScale != null) setShowNumericScale(cfg.showNumericScale as typeof showNumericScale);
      if (cfg.legendSwatchShape != null)
        setLegendSwatchShape(cfg.legendSwatchShape as typeof legendSwatchShape);
      if (cfg.legendTitle != null) setLegendTitle(cfg.legendTitle as typeof legendTitle);
      if (cfg.legendCols != null) setLegendCols(cfg.legendCols as typeof legendCols);
      if (cfg.insetAccentColor != null) setInsetAccentColor(cfg.insetAccentColor as typeof insetAccentColor);
      if (cfg.insetLabel != null) setInsetLabel(cfg.insetLabel as typeof insetLabel);
      if (cfg.statChartFrame != null) setStatChartFrame(cfg.statChartFrame as typeof statChartFrame);
      if (cfg.exportDpi != null) setExportDpi(cfg.exportDpi as typeof exportDpi);
      if (cfg.gridTicksCount != null) setGridTicksCount(cfg.gridTicksCount as typeof gridTicksCount);
      if (typeof cfg.paperPreset === 'string') setPaperPreset(cfg.paperPreset as PaperPresetId);
      if (cfg.orientation === 'landscape' || cfg.orientation === 'portrait') setOrientation(cfg.orientation);
      if (typeof cfg.paperBg === 'string') setPaperBg(cfg.paperBg);
      if (typeof cfg.textColor === 'string') setTextColor(cfg.textColor);
      if (typeof cfg.borderColor === 'string') setBorderColor(cfg.borderColor);
      if (typeof cfg.basemap === 'string') setBasemap(cfg.basemap as BasemapId | 'none');
      if(cfg.activeThemeId==='rs_obsidian'){
        setPaperBg('#FFFFFF');setTextColor('#000000');setBorderColor('#000000');
        if(cfg.basemap==='carto-dark')setBasemap('none');
        setActiveThemeId('');
      }
      if (typeof cfg.fontPair === 'string') setFontPair(cfg.fontPair as FontPairId);
      if (typeof cfg.titleStyle === 'string') setTitleStyle(cfg.titleStyle as TitleStyleId);
      if (typeof cfg.graticuleStyle === 'string') setGraticuleStyle(cfg.graticuleStyle as GraticuleStyleId);
      if (typeof cfg.coordFormat === 'string') setCoordFormat(cfg.coordFormat as CoordFormat);
      if (typeof cfg.graticuleSides === 'string') setGraticuleSides(cfg.graticuleSides as GraticuleSides);
      if (typeof cfg.outerBorderWidth === 'number') setOuterBorderWidth(cfg.outerBorderWidth);
      if (typeof cfg.innerBorderWidth === 'number') setInnerBorderWidth(cfg.innerBorderWidth);
      if (typeof cfg.gridOpacity === 'number') setGridOpacity(cfg.gridOpacity);
      if (typeof cfg.subplotMode === 'string') setSubplotMode(cfg.subplotMode as SubplotMode);
      if (Array.isArray(cfg.subplotLabels)) setSubplotLabels(cfg.subplotLabels as string[]);
      if (typeof cfg.showTitle === 'boolean') setShowTitle(cfg.showTitle);
      if (typeof cfg.mapTitle === 'string') setMapTitle(cfg.mapTitle);
      if (typeof cfg.mapSubtitle === 'string') setMapSubtitle(cfg.mapSubtitle);
      if (typeof cfg.titleSize === 'number') setTitleSize(cfg.titleSize);
      if (cfg.titlePos && typeof cfg.titlePos === 'object') setTitlePos(cfg.titlePos as DraggableBoxPos);
      if (typeof cfg.showFooter === 'boolean') setShowFooter(cfg.showFooter);
      if (typeof cfg.crsNote === 'string') setCrsNote(cfg.crsNote);
      if (typeof cfg.footerSize === 'number') setFooterSize(cfg.footerSize);
      if (cfg.footerPos && typeof cfg.footerPos === 'object') setFooterPos(cfg.footerPos as DraggableBoxPos);
      if (typeof cfg.showNorth === 'boolean') setShowNorth(cfg.showNorth);
      if (typeof cfg.northStyle === 'string') setNorthStyle(cfg.northStyle as NorthStyle);
      if (typeof cfg.northFrame === 'string') setNorthFrame(cfg.northFrame as NorthFrameStyle);
      if (typeof cfg.northSize === 'number') setNorthSize(cfg.northSize);
      if (cfg.northPos && typeof cfg.northPos === 'object') setNorthPos(cfg.northPos as DraggableBoxPos);
      if (typeof cfg.northBgOpacity === 'number') setNorthBgOpacity(cfg.northBgOpacity);
      if (typeof cfg.showScale === 'boolean') setShowScale(cfg.showScale);
      if (typeof cfg.scaleStyle === 'string') setScaleStyle(cfg.scaleStyle as ScaleStyle);
      if (typeof cfg.scaleFrame === 'string') setScaleFrame(cfg.scaleFrame as ScaleFrameStyle);
      if (typeof cfg.scaleScale === 'number') setScaleScale(cfg.scaleScale);
      if (cfg.scalePos && typeof cfg.scalePos === 'object') setScalePos(cfg.scalePos as DraggableBoxPos);
      if (typeof cfg.scaleBgOpacity === 'number') setScaleBgOpacity(cfg.scaleBgOpacity);
      if (typeof cfg.showLegend === 'boolean') setShowLegend(cfg.showLegend);
      if (typeof cfg.legendStyle === 'string') setLegendStyle(cfg.legendStyle as LegendStyleId);
      if (typeof cfg.legendScale === 'number') setLegendScale(cfg.legendScale);
      if (cfg.legendPos && typeof cfg.legendPos === 'object') setLegendPos(cfg.legendPos as DraggableBoxPos);
      if (typeof cfg.legendBgOpacity === 'number') setLegendBgOpacity(cfg.legendBgOpacity);
      if (typeof cfg.showInset === 'boolean') setShowInset(cfg.showInset);
      if (typeof cfg.insetStyle === 'string') setInsetStyle(cfg.insetStyle as InsetStyleId);
      if (typeof cfg.insetSize === 'number') setInsetSize(cfg.insetSize);
      if (cfg.insetPos && typeof cfg.insetPos === 'object') setInsetPos(cfg.insetPos as DraggableBoxPos);
      if (typeof cfg.showStatChart === 'boolean') setShowStatChart(cfg.showStatChart);
      if (typeof cfg.statChartTitle === 'string') setStatChartTitle(cfg.statChartTitle);
      if (typeof cfg.statChartSize === 'number') setStatChartSize(cfg.statChartSize);
      if (cfg.statChartPos && typeof cfg.statChartPos === 'object')
        setStatChartPos(cfg.statChartPos as DraggableBoxPos);
      if(label)sheetPx.setView('fill');
      if (label) showToastMsg(isZh ? `已套用排版模板：${label}` : `Applied template: ${label}`);
    },
    [isZh, showToastMsg],
  );

  function layoutSignature(snapshot: Record<string, unknown>) {
    const plan = snapshot.framePlan as FramePlan;
    if (!plan?.frames.some((f) => f.lock === 'extent') || snapshot.subplotMode !== '1x1')
      return JSON.stringify(snapshot);
    // For locked extents the zoom changes automatically when resizing and is not a separate edit.
    return JSON.stringify({
      ...snapshot,
      liveZoom: plan.frames[0].lock === 'extent' ? undefined : snapshot.liveZoom,
      framePlan: {
        ...plan,
        frames: plan.frames.map((f) =>
          f.lock === 'extent' && f.view ? { ...f, view: { center: f.view.center } } : f,
        ),
      },
    });
  }
  const [hydrated, setHydrated] = useState(false);
  const past = useRef<Record<string, unknown>[]>([]),
    future = useRef<Record<string, unknown>[]>([]);
  const latest = useRef<Record<string, unknown> | null>(null);
  const replay = useRef(false);
  // Store a single view per navigation gesture, not one history item per animation frame.
  const [savedView, setSavedView] = useState<{ liveCenter: [number, number]; liveZoom: number } | null>(null);
  useEffect(() => {
    if (restored) applyLayoutConfig(restored);
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (!hydrated || seriesBusy.current) return;
    const next = { ...buildCurrentLayoutSnapshot(), ...(savedView || {}) };
    if (latest.current && !replay.current && layoutSignature(latest.current) !== layoutSignature(next)) {
      if (!dragStateRef.current) {
        past.current = [...past.current.slice(-39), latest.current];
        future.current = [];
      }
    }
    replay.current = false;
    latest.current = next;
    onDraft('cartography', { ...next, liveZoom, liveCenter });
  }, [hydrated, buildCurrentLayoutSnapshot, liveZoom, liveCenter, onDraft, savedView]);
  const lastRender = useRef<BlenderTransfer|null>(null);
  useEffect(()=>{
    if (!hydrated || !blenderTransfer?.dataUrl || lastRender.current===blenderTransfer) return;
    lastRender.current=blenderTransfer;
    const aspect=blenderTransfer.aspect||1;
    const width=Math.min(effectivePaper.widthMm*1.12,effectivePaper.heightMm*1.15*aspect);
    const id='render_'+crypto.randomUUID();
    const image:LayoutAnnotation={id,text:blenderTransfer.title,xPct:12,yPct:19,fontSize:14,
      color:textColor,bold:false,hasBg:false,
      picture:{src:blenderTransfer.dataUrl,aspect,width,height:width/aspect,opacity:100}};
    setAnnotations(old=>[...old,image]);
    setSelectedEl(('anno:'+id) as SelectedElementId);
    setFormatOpen(true);
    setMapActivated(false);
    consumeBlender?.();
  },[hydrated,blenderTransfer]);
  function layoutHistory(back: boolean) {
    const src = back ? past : future,
      dst = back ? future : past;
    const snap = src.current.pop();
    if (!snap) return showToastMsg(back ? '没有可撤销的操作' : '没有可重做的操作');
    dst.current.push({ ...buildCurrentLayoutSnapshot(), liveCenter, liveZoom });
    replay.current = true;
    applyLayoutConfig(snap);
  }

  const handleSaveTemplate = () => {
    const tplName = window.prompt(
      isZh ? '请输入排版模板名称（可用于课题组同类图件一键复用）：' : 'Template name:',
      `${paperSpec.labelZh.split(' (')[0]} · 自定义版式`,
    );
    if (!tplName?.trim()) return;
    const item: SavedLayoutTemplate = {
      id: `tpl_${Date.now().toString(36)}`,
      name: tplName.trim(),
      savedAt: new Date().toLocaleDateString(),
      config: { ...buildCurrentLayoutSnapshot(), liveZoom, liveCenter },
    };
    const next = [item, ...savedTemplates].slice(0, 16);
    setSavedTemplates(next);
    try {
      localStorage.setItem(CARTO_TEMPLATES_STORAGE_KEY, JSON.stringify(next));
    } catch {}
    showToastMsg(isZh ? `已保存排版模板「${item.name}」` : `Saved template "${item.name}"`);
  };

  const handleExportTemplateJson = () => {
    const payload = {
      schema: 'monster-hero-cartography-layout/v1',
      name: mapTitle,
      exportedAt: new Date().toISOString(),
      config: { ...buildCurrentLayoutSnapshot(), liveZoom, liveCenter },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sci-layout-template-${Date.now()}.layout.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToastMsg(
      isZh ? '已导出排版模板文件 (.layout.json)，可分享给课题组复用' : 'Exported .layout.json template',
    );
  };

  const handleImportTemplateFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const cfg = (parsed.config || parsed) as Record<string, unknown>;
        applyLayoutConfig(cfg, parsed.name || file.name);
      } catch {
        showToastMsg(isZh ? '模板文件 JSON 格式无效' : 'Invalid template JSON');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const togglePanelLayerBinding = (panelIdx: number, layerId: string) => {
    const visibleIds = layers.filter((l) => l.visible).map((l) => l.id);
    const count = subplotMode === '2x2' ? 4 : 2;
    setSubplotLayerMap((prev) => {
      const current =
        prev[panelIdx] !== undefined
          ? prev[panelIdx]
          : visibleIds.length >= count
            ? [visibleIds[panelIdx]]
            : visibleIds;
      const exists = current.includes(layerId);
      const nextList = exists ? current.filter((id) => id !== layerId) : [...current, layerId];
      return { ...prev, [panelIdx]: nextList };
    });
  };

  const handleSyncSubplotCamera = useCallback(
    (center: [number, number], zoom: number, bounds: [number, number, number, number]) => {
      setLiveCenter(center);
      setLiveZoom(zoom);
      setLiveBounds(bounds);
      const mainMap = mapRef.current;
      if (mainMap) {
        mainMap.jumpTo({ center, zoom }, { fromPanel: true });
      }
    },
    [],
  );

  const applyJournalTheme = useCallback(
    (preset: JournalThemePreset) => {
      setActiveThemeId(preset.id);
      setPaperPreset(preset.id as PaperPresetId);
      setOrientation(preset.width<preset.height?'portrait':'landscape');
      setMainRemoved(false);
      setShowTitle(false);
      setShowFooter(false);
      setTitleSize(preset.size);
      setFooterSize(preset.size);
      setBodySize(preset.size);
      setExportDpi(preset.dpi);
      setShowGrid(true);
      setShowGridLines(false);
      setLegendBox(null);
      setLegendScale(1);
      setNorthSize(28);
      setLegendCols(preset.width<146?2:1);
      setNorthPos({xPct:preset.width<146?84:82,yPct:preset.width<146?87:8});
      setLegendPos(preset.width<146?{xPct:3,yPct:66}:{xPct:76.5,yPct:22});
      setScalePos({xPct:preset.width<146?6:76,yPct:90});
      setScaleScale(1);
      setDecor(old=>Object.fromEntries(Object.entries(old).map(([key,style])=>{
        const {font,size,bold,italic,ink,...other}=style;
        return [key,other];
      })));
      setFramePlan(old=>({...old,frames:old.frames.map(f=>({
        ...f,box:old.frames.length===1?undefined:f.box?onPaper({x:f.box.x*preset.width/effectivePaper.widthMm,y:f.box.y*preset.height/effectivePaper.heightMm,w:f.box.w*preset.width/effectivePaper.widthMm,h:f.box.h*preset.height/effectivePaper.heightMm},{widthMm:preset.width,heightMm:preset.height}):undefined
      }))}));
      sheetPx.setView('fill');

      setPaperBg(preset.paperBg);
      setTextColor(preset.textColor);
      setBorderColor(preset.borderColor);
      setBasemap(preset.basemap);
      setFontPair(preset.fontPair);
      setTitleStyle(preset.titleStyle);
      setGridLook(defaultGrid);
      setGraticuleStyle(preset.graticuleStyle);
      setNorthStyle(preset.northStyle);
      setNorthFrame(preset.northFrame);
      setNorthBgOpacity(preset.northFrame === 'none' ? 0 : 0.92);
      setScaleStyle(preset.scaleStyle);
      setScaleFrame(preset.scaleFrame);
      setScaleBgOpacity(preset.scaleFrame === 'none' ? 0 : 0.92);
      setLegendStyle(preset.legendStyle);
      setLegendBgOpacity(preset.legendStyle === 'minimal_clean' ? 0 : 0.92);
      setInsetStyle(preset.insetStyle);
      setShowInset(preset.showInset);
      setOuterBorderWidth(preset.outerBorderWidth);
      setInnerBorderWidth(preset.innerBorderWidth);
      setGridOpacity(preset.gridOpacity);
      showToastMsg(isZh ? `已切换期刊排版风格：${preset.labelZh}` : `Applied theme: ${preset.labelEn}`);
    },
    [isZh, showToastMsg,effectivePaper,sheetPx.setView],
  );
  const journal=JOURNAL_THEME_PRESETS.find(p=>p.id===activeThemeId);
  function toggleLines(enabled:boolean) {
    setShowGridLines(enabled);
    if(enabled && !gridOpacity)setGridOpacity(0.22);
  }
  const gridControls=freeLayout?<div className="carto-grid-switches">
    <label className="carto-toggle-row"><span>{isZh?'经纬度标注':'Coordinate labels'}</span>
      <input type="checkbox" className="carto-switch" checked={showGrid} onChange={e=>setShowGrid(e.target.checked)}/></label>
    <label className="carto-toggle-row"><span>{isZh?'图内网格线':'Interior grid'}</span>
      <input type="checkbox" className="carto-switch" checked={showGridLines} onChange={e=>toggleLines(e.target.checked)}/></label>
  </div>:<small>经纬网用于独立主地图框，请切换到 1×1 布局。</small>;
  const compactJournal=(!!journal || framePlan.frames.some(f=>f.id.startsWith('study'))) && effectivePaper.widthMm<146;

  // Compute physical scale bar & nominal ratio (1 : N)
  const panelOffset = subplotMode === '1x1' ? 0 : 1;
  const sidebar = effectivePaper.widthMm >= 146;
  const scaleView = frames.viewOf(freeLayout ? framePlan.scaleId : mainId);
  const scaleInfo = paperScale(scaleView.zoom - panelOffset, scaleView.center[1], scaleScale, scaleUnit);

  // Dynamic lat/lon graticule ticks
  const graticule=useMemo(()=>ticksFor(liveBounds,gridTicksCount,coordFormat,gridLook),[liveBounds,gridTicksCount,coordFormat,gridLook]);
  const selectGrid=()=>{
    setSelectedEl('graticule');setFormatOpen(true);
    requestAnimationFrame(()=>document.querySelector('.carto-pro-shell .carto-format-body')?.scrollTo(0,0));
  };

  // Initialize MapLibre GL inside the Layout Map Frame
  useEffect(() => {
    if (!mapContainerRef.current) return;
    const map = new maplibregl.Map({
      transformRequest: (url) =>
        url.startsWith(ENGINE_URL + '/') ? { url, headers: Object.fromEntries(localHeaders(url)) } : { url },
      container: mapContainerRef.current,
      style: buildCartoBasemapStyle(basemap),
      center: (restored?.liveCenter as [number, number]) || initialCenter,
      zoom: typeof restored?.liveZoom === 'number' ? restored.liveZoom : initialZoom,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    const syncExtent = () => {
      const b = map.getBounds();
      setLiveBounds([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
      setLiveZoom(map.getZoom());
      const c = map.getCenter();
      setLiveCenter([c.lng, c.lat]);
    };
    map.on('load', () => {
      setStyleReady((v) => v + 1);
      syncExtent();
    });
    map.on('style.load', () => setStyleReady((v) => v + 1));
    map.on('move', syncExtent);
    function rememberView() {
      const { center, zoom } = viewpoint(map);
      setSavedView((old) =>
        old &&
        Math.abs(old.liveZoom - zoom) < 1e-8 &&
        Math.abs(old.liveCenter[0] - center[0]) < 1e-8 &&
        Math.abs(old.liveCenter[1] - center[1]) < 1e-8
          ? old
          : { liveCenter: center, liveZoom: zoom },
      );
    }
    let pending = 0;
    map.on('moveend', (e) => {
      clearTimeout(pending);
      if ('fromPanel' in e && e.fromPanel) pending = window.setTimeout(rememberView, 180);
      else rememberView();
    });
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    const active =
      layers.find((l) => l.id === activeLayerId && l.bounds) || layers.find((l) => l.visible && l.bounds);
    if (!restored?.liveCenter && active?.bounds)
      map.fitBounds(active.bounds, { padding: 24, duration: 0, maxZoom: 17 });
    syncExtent();
    rememberView();

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(mapContainerRef.current);
    return () => {
      clearTimeout(pending);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync basemap changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(buildCartoBasemapStyle(basemap), {diff:false});
  }, [basemap]);

  // Sync map interaction lock (Activate Map Frame)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    configureFrame(map, activePrimary && freeLayout, mainLock);
  }, [activePrimary, mainLock, freeLayout]);

  // Auto-zoom layout map frame whenever a brand-new layer is dropped/imported into the studio
  useEffect(() => {
    if (projectLayers.length > prevLayerCountRef.current) {
      const newest = projectLayers[projectLayers.length - 1];
      if (newest?.bounds && mapRef.current && mainLock === 'none' && !standalone && !mainBinding) {
        const [w, s, e, n] = newest.bounds;
        mapRef.current.fitBounds(
          [
            [w, s],
            [e, n],
          ],
          { padding: 36, duration: 450 },
        );
      }
    }
    prevLayerCountRef.current = projectLayers.length;
  }, [projectLayers]);

  // Resize map whenever paper size / zoom changes
  useEffect(() => {
    const t = window.setTimeout(() => mapRef.current?.resize(), 60);
    return () => window.clearTimeout(t);
  }, [
    effectivePaper.widthMm,
    effectivePaper.heightMm,
    contentsOpen,
    formatOpen,
    showGrid,
    showTitle,
    showFooter,
  ]);

  // Sync real GIS Studio layers (vector, raster, tile) onto the Layout Map Frame
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !map.getStyle()) return;

    syncLayoutLayers(map, layers, mainBinding);
  }, [layers, styleReady, mainBinding]);

  // Global mouse drag & 4-corner resize handler across the entire physical paper sheet
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = dragStateRef.current;
      const box = paperSheetRef.current;
      if (!drag || !box) return;
      const rect = box.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      if(!drag.moved){
        if(Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<2)return;
        drag.moved=true;
        if(latest.current){past.current=[...past.current.slice(-39),latest.current];future.current=[];}
      }
      if (drag.mode === 'move') {
        const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
        const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
        const nx = Math.max(
          0,
          Math.min(
            97,
            Math.abs(drag.origX + dxPct - 50) < 0.65 ? 50 : Number((drag.origX + dxPct).toFixed(1)),
          ),
        );
        const ny = Math.max(0, Math.min(97, Number((drag.origY + dyPct).toFixed(1))));
        if (drag.kind === 'bar') setBar((old) => ({ ...old, xPct: nx, yPct: ny }));
        else if (drag.kind === 'north') setNorthPos({ xPct: nx, yPct: ny });
        else if (drag.kind === 'scale') setScalePos({ xPct: nx, yPct: ny });
        else if (drag.kind === 'legend') setLegendPos({ xPct: nx, yPct: ny });
        else if (drag.kind === 'inset') setInsetPos({ xPct: nx, yPct: ny });
        else if (drag.kind === 'chart') setStatChartPos({ xPct: nx, yPct: ny });
        else if (drag.kind === 'title') setTitlePos({ xPct: nx, yPct: ny });
        else if (drag.kind === 'footer') setFooterPos({ xPct: nx, yPct: ny });
        else if (drag.kind === 'anno' && drag.annoId) {
          setAnnotations((prev) =>
            prev.map((a) => (a.id === drag.annoId ? { ...a, xPct: nx, yPct: ny } : a)),
          );
        }
        return;
      }

      if(drag.kind==='anno'&&drag.annoId?.startsWith('render_')&&drag.box&&drag.corner){
        const px=rect.width/box.offsetWidth;
        const next=resizedBox(drag.box,drag.corner,(e.clientX-drag.startX)/px,(e.clientY-drag.startY)/px,18,e.shiftKey,{w:box.offsetWidth,h:box.offsetHeight});
        setAnnotations(prev=>prev.map(a=>a.id===drag.annoId&&a.picture?{...a,xPct:next.x*100/box.offsetWidth,
          yPct:next.y*100/box.offsetHeight,picture:{...a.picture,width:next.w,height:next.h}}:a));
        setLiveResizeBadge((next.w/4).toFixed(1)+' × '+(next.h/4).toFixed(1)+' mm');
        return;
      }
      if(drag.kind==='legend'&&drag.box&&drag.corner){
        const px=rect.width/box.offsetWidth;
        const next=resizedBox(drag.box,drag.corner,(e.clientX-drag.startX)/px,(e.clientY-drag.startY)/px,24,e.shiftKey,{w:box.offsetWidth,h:box.offsetHeight});
        setLegendBox({w:next.w,h:next.h});
        setLegendPos({xPct:next.x*100/box.offsetWidth,yPct:next.y*100/box.offsetHeight});
        setLiveResizeBadge((next.w/4).toFixed(1)+' × '+(next.h/4).toFixed(1)+' mm');
        return;
      }
      // Symbols whose proportions carry meaning use uniform scaling.
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      const signX = drag.corner === 'nw' || drag.corner === 'sw' ? -1 : 1;
      const signY = drag.corner === 'nw' || drag.corner === 'ne' ? -1 : 1;
      const delta = (dx * signX + dy * signY) * 0.72;

      if (drag.kind === 'north') {
        const v = Math.max(14, Math.min(120, Math.round(drag.origVal + delta * 0.48)));
        setNorthSize(v);
        setLiveResizeBadge(`${v} px`);
      } else if (drag.kind === 'scale') {
        const v = Math.max(0.55, Math.min(2.4, Number((drag.origVal + delta / 115).toFixed(2))));
        setScaleScale(v);
        setLiveResizeBadge(`${Math.round(v * 100)}%`);
      } else if (drag.kind === 'inset') {
        const v = Math.max(70, Math.min(280, Math.round(drag.origVal + delta * 0.92)));
        setInsetSize(v);
        setLiveResizeBadge(`${v} px`);
      } else if (drag.kind === 'chart') {
        const v = Math.max(96, Math.min(320, Math.round(drag.origVal + delta * 0.95)));
        setStatChartSize(v);
        setLiveResizeBadge(`${v} px`);
      } else if (drag.kind === 'title') {
        const v = Math.max(10, Math.min(44, Math.round(drag.origVal + delta * 0.25)));
        setTitleSize(v);
        setLiveResizeBadge(`${v} pt`);
      } else if (drag.kind === 'footer') {
        const v = Math.max(7, Math.min(22, Math.round(drag.origVal + delta * 0.18)));
        setFooterSize(v);
        setLiveResizeBadge(`${v} pt`);
      } else if (drag.kind === 'anno' && drag.annoId) {
        const v = Math.max(9, Math.min(56, Math.round(drag.origVal + delta * 0.26)));
        setAnnotations((prev) => prev.map((a) => (a.id === drag.annoId ? { ...a, fontSize: v } : a)));
        setLiveResizeBadge(`${v} px`);
      }
    };
    const onUp = () => {
      dragStateRef.current = null;
      setLiveResizeBadge(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
  }, []);

  function deleteSelected() {
    if(mapActivated||frames.drawing||frames.preview||dragStateRef.current||seriesBusy.current)return;
    if(selectedEl.startsWith('layer:')){removeFromLayout(selectedEl.slice(6));return;}
    if(selectedEl.startsWith('anno:'))setAnnotations(prev=>prev.filter(a=>a.id!==selectedEl.slice(5)));
    else switch(selectedEl){
      case 'north':setShowNorth(false);break;
      case 'scale':setShowScale(false);break;
      case 'bar':setBar(prev=>({...prev,show:false}));break;
      case 'inset':setShowInset(false);break;
      case 'chart':setShowStatChart(false);break;
      case 'title':setShowTitle(false);break;
      case 'footer':setShowFooter(false);break;
      case 'legend':
        if(legendTarget){
          setRemovedLabels(old=>[...old,legendTarget]);chooseLegendTarget('');
        }else setShowLegend(false);
        break;
      case 'graticule':setShowGrid(false);setShowGridLines(false);break;
      case 'mapFrame':
        if(!freeLayout){showToastMsg('请先将联图转为独立图框');return;}
        if(focusMain){
          if(mainRemoved)return;
          setMainRemoved(true);
          if(framePlan.scaleId===mainId)setShowScale(false);
          if(framePlan.legendId===mainId)setShowLegend(false);
        }else frames.remove();
        break;
      default:return;
    }
    setSelectedEl('page');
    showToastMsg('已移除版面组件，按 Ctrl+Z 撤销');
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if(editingOutsideCanvas(e,'.carto-pro-shell'))return;
      if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())&&!dragStateRef.current){
        e.preventDefault();layoutHistory(e.key.toLowerCase()==='z'&&!e.shiftKey);return;
      }
      if (e.key === 'Escape') {
        if (mapActivated) setMapActivated(false);
        if (editingInline) setEditingInline(null);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        sheetPx.setView('fit');
        return;
      }
      if ((e.key==='Delete'||e.key==='Backspace')&&!e.ctrlKey&&!e.metaKey&&!e.repeat) {
        e.preventDefault();deleteSelected();return;
      }
      const step = e.shiftKey ? 2 : 0.5;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      if (!dx && !dy) return;
      const nudge = (p: DraggableBoxPos): DraggableBoxPos => ({
        xPct: Math.max(0, Math.min(97, Number((p.xPct + dx).toFixed(1)))),
        yPct: Math.max(0, Math.min(97, Number((p.yPct + dy).toFixed(1)))),
      });
      if (selectedEl === 'mapFrame' && freeLayout && !mapActivated && !frames.drawing) {
        e.preventDefault();
        frames.setBox({ ...frames.box, x: frames.box.x + dx, y: frames.box.y + dy });
      } else if (selectedEl === 'bar') {
        e.preventDefault();
        setBar((old) => ({ ...old, ...nudge(old) }));
      } else if (selectedEl === 'north') {
        e.preventDefault();
        setNorthPos(nudge);
      } else if (selectedEl === 'scale') {
        e.preventDefault();
        setScalePos(nudge);
      } else if (selectedEl === 'legend') {
        e.preventDefault();
        setLegendPos(nudge);
      } else if (selectedEl === 'inset') {
        e.preventDefault();
        setInsetPos(nudge);
      } else if (selectedEl === 'title') {
        e.preventDefault();
        setTitlePos(nudge);
      } else if (selectedEl === 'footer') {
        e.preventDefault();
        setFooterPos(nudge);
      } else if (selectedEl.startsWith('anno:')) {
        e.preventDefault();
        const id = selectedEl.slice(5);
        setAnnotations((prev) =>
          prev.map((a) => (a.id === id ? { ...a, ...nudge({ xPct: a.xPct, yPct: a.yPct }) } : a)),
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const startDragElement = (
    kind: TransformKind,
    orig: DraggableBoxPos,
    e: React.MouseEvent,
    annoId?: string,
  ) => {
    if (mapActivated) return;
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    e.stopPropagation();
    if(editingInline?.startsWith('legend:'))(document.activeElement as HTMLElement)?.blur();
    e.preventDefault();
    setEditingInline(null);
    setFormatOpen(true);
    setSelectedEl(kind === 'anno' ? (annoId ? `anno:${annoId}` : 'page') : kind);
    dragStateRef.current = {
      mode: 'move',
      kind,
      annoId,
      startX: e.clientX,
      startY: e.clientY,
      origX: orig.xPct,
      origY: orig.yPct,
      origVal: 0,
    };
  };

  const startResizeElement = (
    kind: TransformKind,
    corner: ResizeCorner,
    origVal: number,
    e: React.MouseEvent,
    annoId?: string,
  ) => {
    if (mapActivated) return;
    e.stopPropagation();
    if(editingInline?.startsWith('legend:'))(document.activeElement as HTMLElement)?.blur();
    e.preventDefault();
    setEditingInline(null);
    setFormatOpen(true);
    setSelectedEl(kind === 'anno' ? (annoId ? `anno:${annoId}` : 'page') : kind);
    const paper=paperSheetRef.current!;
    const sheet=paper.getBoundingClientRect();
    const bounds=e.currentTarget.parentElement!.getBoundingClientRect();
    const px=sheet.width/paper.offsetWidth;
    dragStateRef.current = {
      box:{x:(bounds.left-sheet.left)/px,y:(bounds.top-sheet.top)/px,w:bounds.width/px,h:bounds.height/px},
      mode: 'resize',
      kind,
      corner,
      annoId,
      startX: e.clientX,
      startY: e.clientY,
      origX: 0,
      origY: 0,
      origVal,
    };
  };

  const renderResizeHandles = (kind: TransformKind, origVal: number, annoId?: string) => (
    <>
      {handles.filter(c=>kind==='legend'||annoId?.startsWith('render_')||c.length===2).map((corner) => (
        <span
          key={corner} data-handle={corner} data-editor-only=""
          className={`carto-resize-handle h-${corner}`}
          onMouseDown={(e) => startResizeElement(kind, corner, origVal, e, annoId)}
          title={kind==='legend'||annoId?.startsWith('render_')?handleHint(corner,isZh):isZh?'拖动角点等比缩放':'Scale'}
        />
      ))}
    </>
  );

  function legendText(key:string, fallback:string, heading=false) {
    const id=heading?'legend:heading':'legend:item:'+key;
    if(removedLabels.includes(id))return null;
    const current=heading?legendTitle:legendAliases[key]??fallback;
    const own=decor[id]||{};
    const style=decorStyle({...decor.legend,...own,opacity:own.opacity});
    const editing=editingInline===id;
    const save=(text:string)=>{
      if(heading)setLegendTitle(text);
      else setLegendAliases(old=>{
        const next={...old};
        if(!text.trim()||text===fallback)delete next[key];
        else next[key]=text;
        return next;
      });
      setEditingInline(null);
    };
    return <span className="legend-label" data-legend-label={id} data-format={decorProps(id,own)['data-format']}
      data-selected={selectedEl==='legend'&&legendTarget===id} style={style}
      title={isZh?'单击修改样式，双击修改文字':'Click to format, double-click to edit'}
      onClick={e=>{e.stopPropagation();chooseLegendTarget(id);setSelectedEl('legend');setFormatOpen(true)}}
      onDoubleClick={e=>{e.stopPropagation();setEditingInline(id)}}>
      {current}
      {editing&&<input aria-label="编辑图例文字" autoFocus defaultValue={current}
        onMouseDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}
        onFocus={e=>e.currentTarget.select()} onBlur={e=>{if(!e.target.dataset.cancel)save(e.target.value)}}
        onKeyDown={e=>{
          e.stopPropagation();
          if(e.nativeEvent.isComposing)return;
          if(e.key==='Escape'){e.currentTarget.dataset.cancel='yes';setEditingInline(null)}
          if(e.key==='Enter')e.currentTarget.blur();
        }}/>}
    </span>;
  }

  function targetMap() {
    if (!freeLayout) return mapRef.current;
    if (frames.frame.lock !== 'none') {
      showToastMsg('请先解除所选地图框的中心或比例约束');
      return null;
    }
    return frames.getMap(frames.frame.id);
  }
  const fitToVisibleLayers = () => {
    const map = targetMap();
    if (!map) return;
    const binding = freeLayout ? frames.frame.binding : undefined;
    const withBounds = layers.filter((l) => l.visible && l.bounds && (!binding || binding.includes(l.id)));
    if (!withBounds.length) {
      showToastMsg('此地图框中没有可定位的可见图层');
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const l of withBounds) {
      const [w, s, e, n] = l.bounds!;
      if (w < minX) minX = w;
      if (s < minY) minY = s;
      if (e > maxX) maxX = e;
      if (n > maxY) maxY = n;
    }
    if (Number.isFinite(minX)) {
      map.fitBounds(
        [
          [minX, minY],
          [maxX, maxY],
        ],
        {
          padding: Math.min(
            36,
            Math.floor(Math.min(map.getContainer().clientWidth, map.getContainer().clientHeight) / 5),
          ),
          duration: 450,
        },
      );
    }
  };

  const zoomToLayer = (lyr: GeoLayer) => {
    const map = targetMap();
    if (!lyr.bounds || !map) return;
    const [w, s, e, n] = lyr.bounds;
    map.fitBounds(
      [
        [w, s],
        [e, n],
      ],
      {
        padding: Math.min(
          36,
          Math.floor(Math.min(map.getContainer().clientWidth, map.getContainer().clientHeight) / 5),
        ),
        duration: 400,
      },
    );
  };

  const addAnnotation = () => {
    const id = `a_${Date.now()}`;
    const item: LayoutAnnotation = {
      id,
      text: isZh ? '研究区核心标注' : 'Study Area Label',
      xPct: 48 + (annotations.length % 4) * 3,
      yPct: 48 + (annotations.length % 4) * 3,
      fontSize: 14,
      color: textColor,
      bold: true,
      hasBg: false,
    };
    setAnnotations((prev) => [...prev, item]);
    setSelectedEl(`anno:${id}`);
    setFormatOpen(true);
  };

  const updateAnnotation = (id: string, patch: Partial<LayoutAnnotation>) => {
    setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  };

  const deleteAnnotation = (id: string) => {
    setAnnotations((prev) => prev.filter((a) => a.id !== id));
    if (selectedEl === `anno:${id}`) setSelectedEl('page');
  };

  const activeAnnotation = useMemo(() => {
    if (!selectedEl.startsWith('anno:')) return null;
    const id = selectedEl.slice(5);
    return annotations.find((a) => a.id === id) || null;
  }, [selectedEl, annotations]);

  const activeSelectedLayer = useMemo(() => {
    if (!selectedEl.startsWith('layer:')) return null;
    const id = selectedEl.slice(6);
    return layers.find((l) => l.id === id) || null;
  }, [selectedEl, layers]);

  // Drag-and-drop ANY spatial file (OS explorer), workspace catalog dataset, or loaded layer straight onto the canvas!
  const handleCanvasDragOver = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types || []);
    if (types.includes('Files') || types.includes(CATALOG_DRAG_MIME) || types.includes(LAYER_DRAG_MIME)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!canvasDragOver) setCanvasDragOver(true);
    }
  };

  const handleCanvasDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setCanvasDragOver(false);
  };

  const handleCanvasDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setCanvasDragOver(false);

    // 1. Workspace Data Catalog item dragged from left Catalog tab or right Data dock
    const catRaw = e.dataTransfer.getData(CATALOG_DRAG_MIME);
    if (catRaw && onDropCatalogItem) {
      try {
        const parsed = JSON.parse(catRaw) as Pick<CatalogNode, 'path' | 'name' | 'subLayer'>;
        if (parsed?.path) {
          onDropCatalogItem(parsed);
          showToastMsg(isZh ? `已将数据「${parsed.name}」拖入制图画布` : `Added "${parsed.name}" to layout`);
          return;
        }
      } catch {}
    }

    // 2. Loaded layer dragged from left Layers list -> ensure visible & fit map frame to its extent
    const layerId = e.dataTransfer.getData(LAYER_DRAG_MIME);
    if (layerId) {
      const hit = layers.find((l) => l.id === layerId);
      if (hit) {
        if (!hit.visible) toggleInLayout(hit.id);
        onSelectLayer(hit.id);
        setSelectedEl(`layer:${hit.id}`);
        zoomToLayer(hit);
        showToastMsg(isZh ? `已在制图画布居中显示图层「${hit.name}」` : `Centered "${hit.name}" on layout`);
      }
      return;
    }

    // 3. Local spatial files dragged straight from Windows Explorer / Desktop
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0 && onDropFiles) {
      onDropFiles(e.dataTransfer.files);
      showToastMsg(
        isZh
          ? `正在将 ${e.dataTransfer.files.length} 个本地数据文件加载至制图画布…`
          : `Loading ${e.dataTransfer.files.length} file(s) onto layout…`,
      );
    }
  };

  const subplotCells = useMemo(() => {
    if (subplotMode === '1x2') return [0, 1];
    if (subplotMode === '2x1') return [0, 1];
    if (subplotMode === '2x2') return [0, 1, 2, 3];
    return [0];
  }, [subplotMode]);

  function selectArrangement(mode: SubplotMode) {
    const map = mapRef.current;
    if (!map || mode === subplotMode) return;
    setMapActivated(false);
    if (freeLayout) {
      setFramePlan({ ...framePlan, standaloneView: viewpoint(map) });
    } else if (mode === '1x1' && framePlan.standaloneView) {
      map.jumpTo(framePlan.standaloneView);
      setFramePlan({ ...framePlan, standaloneView: undefined });
    }
    setSubplotMode(mode);
  }
  function applyStudy(kind:StudyKind){
    const map=mapRef.current;
    if(!map)return;
    const count=kind==='locator'?3:4;
    const {widthMm:w,heightMm:h}=effectivePaper;
    const compact=w<146;
    const boxes=studyBoxes(kind,{x:4,y:4,w:compact?w-8:w*0.73-6,h:compact?h*0.63-5:h-8},count,2.5);
    if(boxes.some(b=>Math.min(b.w,b.h)<15)){showToastMsg('画幅过小，请改用更大纸张。');return;}
    if(framePlan.frames.length>1&&!window.confirm('将重新排列地图框与范围，可用撤销恢复。继续吗？'))return;
    const current=viewpoint(map);
    const ids=layers.filter(l=>l.visible && l.layerType!=='table').map(l=>l.id);
    const main=kind==='time'?0:2;
    const names=kind==='cities'?['区位图','区域范围','研究区一','研究区二']:kind==='time'?['研究区','对比图一','对比图二','对比图三']:['区位图','区域范围','研究区主图','局部放大'];
    const framesForPage=boxes.map((b,i):FrameSpec=>{
      const overview=kind!=='time'&&i<2;
      const zoom=current.zoom+(overview?(i===0?-4:-2):kind==='detail'&&i===3?1.5:0);
      const linked=kind==='time'&&ids.length>=count;
      return {
        id:i===main?mainId:'study'+i,name:names[i],box:onPaper(b,effectivePaper),
        view:i===main?undefined:{center:current.center,zoom:Math.max(0,Math.min(22,zoom))},
        lock:'none',label:'('+String.fromCharCode(97+i)+')',
        binding:linked?[ids[i]]:undefined,extentOf:overview?mainId:undefined,
      };
    });
    setMainRemoved(false);
    setFramePlan({frames:[framesForPage[main],...framesForPage.filter(f=>f.id!==mainId)],legendId:mainId,scaleId:mainId});
    setShowGrid(false);setShowGridLines(false);setGraticuleStyle('single_minimal');
    setSubplotMode('1x1');setShowTitle(false);setShowFooter(false);setShowInset(false);
    setLegendBox(null);setLegendPos(compact?{xPct:3,yPct:66}:{xPct:76,yPct:22});
    setLegendCols(compact?2:1);
    setNorthPos(compact?{xPct:84,yPct:86}:{xPct:82,yPct:6});
    setScalePos({xPct:compact?6:76,yPct:89});
    frames.pick(mainId);
    sheetPx.setView('fill');
    showToastMsg('已创建 '+count+' 个地图框，请核对各框的图层和范围');
  }

  function splitPanels() {
    const paper = paperSheetRef.current;
    if (!paper || !mapRef.current) return;
    if (standalone || freeLayout) return;
    const visibleIds = layers.filter((l) => l.visible && l.layerType !== 'table').map((l) => l.id);
    const next: FrameSpec[] = [];
    for (const idx of subplotCells) {
      const map = subplotMapsRef.current[idx];
      if (!map) return;
      const view = viewpoint(map);
      const box = pageBox(map.getContainer().parentElement!, paper, effectivePaper);
      if (box.w < 15 || box.h < 15) {
        showToastMsg('图框过小，请先增大纸张');
        return;
      }
      const binding =
        subplotLayerMap[idx] ?? (visibleIds.length >= subplotCells.length ? [visibleIds[idx]] : undefined);
      next.push({
        id: idx ? 'panel' + idx : mainId,
        name: subplotLabels[idx] || '地图框 ' + (idx + 1),
        box,
        binding,
        label: subplotLabels[idx] || '(' + String.fromCharCode(97 + idx) + ')',
        lock: 'none',
        view: idx ? view : undefined,
      });
    }
    if (framePlan.frames.length > 1 && !window.confirm('将用当前联图替换已有的独立地图框，继续吗？')) return;
    setFramePlan({ frames: next, scaleId: mainId, legendId: mainId });
    setShowGrid(false);
    setShowGridLines(false);
    setGraticuleStyle('single_minimal');
    setSubplotMode('1x1');
    mapRef.current.jumpTo(viewpoint(subplotMapsRef.current[0]!));
    frames.pick(mainId);
    showToastMsg('已转为独立地图框，可分别设置范围与比例尺');
  }

  const makeArtwork = async (dpi: number, checkCollision = true) => {
    const paper = paperSheetRef.current;
    if (!paper || !mapRef.current) throw Error('制图画布尚未就绪');
    if (frames.drawing || frames.preview) throw Error('请先完成地图框绘制或按 Esc 取消');
    if (editingInline) throw Error('请先完成文字编辑');
    if (showStatChart && !shares) throw Error('请先为统计小图绑定有效数据或关闭该元素');
    const r = paper.getBoundingClientRect();
    const items = Array.from(paper.querySelectorAll('.carto-drag-item,.carto-subplot-badge')).map((el) =>
      el.getBoundingClientRect(),
    );
    if (
      items.some(
        (b) => b.left < r.left - 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.bottom > r.bottom + 1,
      )
    )
      throw Error('元素超出版面，请调整后导出');
    const collision = items.some((b, i) =>
      items
        .slice(i + 1)
        .some(
          (t) =>
            Math.min(b.right, t.right) - Math.max(b.left, t.left) > 4 &&
            Math.min(b.bottom, t.bottom) - Math.max(b.top, t.top) > 4,
        ),
    );
    if (bar.show && !barSource) throw Error('请先为颜色条选择有效分级或栅格图层，或隐藏颜色条');
    if (checkCollision && collision && !window.confirm('检测到版面元素重叠，仍要导出当前排版吗？'))
      throw Error('已暂停导出，请调整重叠元素');
    return composeLayout({
      paper,
      maps: freeLayout
        ? framePlan.frames.filter(f=>!mainRemoved||f.id!==mainId).map((f) => frames.getMap(f.id)!)
        : subplotCells.map((i) => subplotMapsRef.current[i]!),
      layers,
      ...effectivePaper,
      dpi,
    });
  };
  const renderCompositeCanvas = async (dpi: number) =>
    renderPaper(await makeArtwork(dpi), effectivePaper.widthMm, effectivePaper.heightMm, dpi);
  const saveLayout = async (format: 'png' | 'svg' | 'tif') => {
    setExporting(true);
    try {
      const file =
        format === 'svg'
          ? new Blob([await makeArtwork(exportDpi)], { type: 'image/svg+xml;charset=utf-8' })
          : await (format==='tif'?printTiff:printPng)(await renderCompositeCanvas(exportDpi), exportDpi);
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download =
        'layout-' +
        effectivePaper.widthMm +
        'x' +
        effectivePaper.heightMm +
        'mm-' +
        exportDpi +
        'dpi.' +
        format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToastMsg(
        format === 'svg' ? '已导出分层 SVG，底图与栅格仍为位图' : '已导出 ' + exportDpi + ' DPI '+(format==='tif'?'TIFF':'PNG'),
      );
    } catch (err) {
      showToastMsg(String(err));
    } finally {
      setExporting(false);
    }
  };
  const handleExportPng = () => saveLayout('png');
  const handleExportSvg = () => saveLayout('svg');

  // True physical-mm PDF export via pdf-lib
  const handleExportPdf = async () => {
    setExporting(true);
    try {
      const canvas = await renderCompositeCanvas(exportDpi);
      if (!canvas) return;
      const pngDataUrl = canvas.toDataURL('image/png');
      const pngBytes = Uint8Array.from(atob(pngDataUrl.split(',')[1]), (c) => c.charCodeAt(0));
      const pdfDoc = await PDFDocument.create();
      pdfDoc.setTitle(mapTitle);
      pdfDoc.setCreator('Monster hero 遥感工作台 · SCI 制图布局工作室');
      const ptW = (effectivePaper.widthMm * 72) / 25.4;
      const ptH = (effectivePaper.heightMm * 72) / 25.4;
      const page = pdfDoc.addPage([ptW, ptH]);
      const img = await pdfDoc.embedPng(pngBytes);
      page.drawImage(img, { x: 0, y: 0, width: ptW, height: ptH });
      const bytes = await pdfDoc.save();
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cartography-layout-${effectivePaper.widthMm}x${effectivePaper.heightMm}mm-${exportDpi}dpi.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToastMsg(
        isZh
          ? `已导出精确物理尺寸 PDF (${effectivePaper.widthMm}×${effectivePaper.heightMm} mm · ${exportDpi} DPI)`
          : 'Exported print-ready PDF',
      );
    } catch (err) {
      showToastMsg(isZh ? `PDF 导出失败：${String(err)}` : `PDF export failed: ${String(err)}`);
    } finally {
      setExporting(false);
    }
  };

  const handleSaveToVault = async () => {
    setExporting(true);
    try {
      const canvas = await renderCompositeCanvas(exportDpi);
      if (!canvas) return;
      await saveVaultItemApi({
        title: `SCI 专题制图 · ${mapTitle}`,
        category: 'cartography',
        summary: `${effectivePaper.widthMm}×${effectivePaper.heightMm} mm · ${scaleInfo.nominalScale} · ${exportDpi} DPI`,
        previewDataUrl: canvas.toDataURL('image/png'),
        tags: ['SCI制图', paperSpec.id, subplotMode],
      });
      onVaultChanged?.();
      showToastMsg(isZh ? '已归档至右侧「结果仓库」' : 'Archived to Results Vault');
    } catch (err) {
      showToastMsg(isZh ? `归档失败：${String(err)}` : `Archive failed: ${String(err)}`);
    } finally {
      setExporting(false);
    }
  };

  // Ruler ticks (every 10mm major, 5mm minor)
  const hRulerTicks = useMemo(() => {
    const arr: number[] = [];
    for (let mm = 0; mm <= effectivePaper.widthMm; mm += 10) arr.push(mm);
    return arr;
  }, [effectivePaper.widthMm]);
  const vRulerTicks = useMemo(() => {
    const arr: number[] = [];
    for (let mm = 0; mm <= effectivePaper.heightMm; mm += 10) arr.push(mm);
    return arr;
  }, [effectivePaper.heightMm]);

  const legendBinding = freeLayout
    ? framePlan.frames.find((f) => f.id === framePlan.legendId)?.binding
    : undefined;
  const visibleLayers = useMemo(
    () =>
      layers.filter(
        (l) => l.visible && l.layerType !== 'table' && (!legendBinding || legendBinding.includes(l.id)),
      ),
    [layers, legendBinding],
  );
  const colorSources = useMemo(
    () =>
      visibleLayers.flatMap((layer) => {
        const stops = getStops(layer);
        return stops ? [{ layer, stops }] : [];
      }),
    [visibleLayers],
  );
  const barSource = bar.layer ? colorSources.find((l) => l.layer.id === bar.layer) : colorSources[0];
  async function runSeries(pages: SeriesPage[], format: 'png' | 'svg' | 'pdf', title: boolean) {
    const map = targetMap();
    if (!map || exporting || seriesBusy.current) return;
    if (
      pages.length > 30 &&
      !confirm('即将导出 ' + pages.length + ' 页地图。大型系列会占用较多内存，继续吗？')
    )
      return;
    seriesBusy.current = true;
    stopSeries.current = false;
    setExporting(true);
    setSeriesStatus('准备地图系列');
    try {
      await exportSeries({
        pages,
        map,
        format,
        dpi: exportDpi,
        width: effectivePaper.widthMm,
        height: effectivePaper.heightMm,
        update: (name, i) => {
          setSeriesTitle(title ? name : null);
          setSeriesStatus('地图系列 ' + (i + 1) + ' / ' + pages.length);
        },
        draw: (first) => makeArtwork(exportDpi, first),
        canceled: () => stopSeries.current,
      });
      showToastMsg('已导出 ' + pages.length + ' 页地图');
    } catch (e) {
      showToastMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setSeriesTitle(null);
      setSeriesStatus('');
      setExporting(false);
      await new Promise((r) => setTimeout(r, 80));
      seriesBusy.current = false;
    }
  }
  const selectedFrame = selectedEl === 'mapFrame';
  const selectFrame = (id: string) => {
    if (!mapActivated) frames.pick(id);
  };
  function frameTools() {
    if(freeLayout&&mainRemoved)return <button type="button" className="carto-tool-chip" onClick={()=>setMainRemoved(false)}>恢复主地图框</button>;
    return freeLayout ? (
      <button
        type="button"
        className={'carto-tool-chip ' + (frames.drawing ? 'active' : '')}
        disabled={framePlan.frames.length >= 4}
        onClick={frames.begin}
        title={framePlan.frames.length >= 4 ? '每页最多四个地图框' : '在纸张上拖动以绘制独立地图框'}
      >
        <Frame size={13} />
        {frames.drawing ? '取消绘制' : '插入地图框'}
      </button>
    ) : (
      <button type="button" className="carto-tool-chip" onClick={splitPanels}>
        <Frame size={13} />
        转为独立图框
      </button>
    );
  }

  return (
    <div className="carto-pro-shell">
      {/* ==================== Studio Ribbon Header ==================== */}
      <div className="carto-ribbon">
        <div className="carto-ribbon-tabs">
          <div className="carto-ribbon-brand">
            <span className="carto-brand-gem">
              <LayoutTemplate size={13} />
            </span>
            <span>{isZh ? '制图室' : 'Cartography Studio'}</span>
            <span className="carto-pro-pill">{isZh ? '出版级排版' : 'SCI Print'}</span>
          </div>
          <div className="carto-ribbon-tab-list">
            {(
              [
                ['layout', isZh ? '页面布局' : 'Layout'],
                ['insert', isZh ? '插入元素' : 'Insert'],
                ['share', isZh ? '导出与模板' : 'Export'],
              ] as Array<[RibbonTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`carto-ribbon-tab ${ribbonTab === id ? 'active' : ''}`}
                onClick={() => setRibbonTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {onFigures && (
            <button
              className="carto-mini-btn cf-workspace"
              onClick={() => onFigures()}
              title="进入独立分析图排版工作区"
            >
              <BarChart3 size={14} />
              {isZh ? '分析图排版' : 'Figure layout'}
            </button>
          )}
          <div className="carto-ribbon-right-tools">
            <button className="carto-mini-btn" onClick={() => layoutHistory(true)} title="撤销上次版面修改">
              撤销
            </button>
            <button className="carto-mini-btn" onClick={() => layoutHistory(false)} title="重做上次版面修改">
              重做
            </button>
            <div className="carto-seg-track">
              <button
                type="button"
                className={`carto-icon-chip ${contentsOpen ? 'active' : ''}`}
                style={{ width: 24, height: 22 }}
                onClick={() => setContentsOpen((v) => !v)}
                title={isZh ? '显示/隐藏 左侧图层与内容面板' : 'Toggle Contents & Layers'}
              >
                {contentsOpen ? <PanelLeftClose size={12} /> : <PanelLeftOpen size={12} />}
              </button>
              <button
                type="button"
                className={`carto-icon-chip ${formatOpen ? 'active' : ''}`}
                style={{ width: 24, height: 22 }}
                onClick={() => setFormatOpen((v) => !v)}
                title={isZh ? '显示/隐藏 右侧元素格式面板' : 'Toggle Format Element'}
              >
                {formatOpen ? <PanelRightClose size={12} /> : <PanelRightOpen size={12} />}
              </button>
            </div>
            <button
              type="button"
              className={`carto-mini-btn ${mapActivated ? 'active-blue' : ''}`}
              onClick={() => frames.pick(frames.frame.id, !mapActivated)}
              title={isZh ? '激活地图框以拖拽缩放底图（Esc 退出激活）' : 'Activate Map Frame (Esc to exit)'}
            >
              {mapActivated ? <Unlock size={12} /> : <Lock size={12} />}
              <span>
                {mapActivated ? (isZh ? '地图已激活' : 'Active') : isZh ? '激活地图框' : 'Activate'}
              </span>
            </button>
            {onAskAgent && (
              <button
                type="button"
                className="carto-mini-btn ai-glow"
                onClick={() =>
                  onAskAgent(
                    `我正在 SCI 制图布局工作室中排版「${mapTitle}」（画幅 ${effectivePaper.widthMm}×${effectivePaper.heightMm}mm，子图 ${subplotMode}，当前比例尺 ${scaleInfo.nominalScale}）。请结合当前加载图层给我期刊出版级别的配色、图例分级与排版优化建议。`,
                  )
                }
                title={isZh ? '让 AI 智能体协助优化科研制图排版' : 'Ask AI Agent for Cartography Advice'}
              >
                <Sparkles size={12} />
                <span>{isZh ? '排版建议' : 'AI'}</span>
              </button>
            )}
            <button
              type="button"
              className="carto-mini-btn primary"
              disabled={exporting}
              onClick={handleExportPng}
            >
              <Download size={12} />
              <span>{isZh ? `导出 ${exportDpi} DPI` : `Export ${exportDpi}`}</span>
            </button>
            {onBackToMap && (
              <button
                type="button"
                className="carto-mini-btn"
                onClick={onBackToMap}
                title={isZh ? '返回数据与代码视图' : 'Back to Split View'}
              >
                <MapIcon size={12} />
                <span>{isZh ? '数据视图' : 'Data'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Ribbon Command Strip */}
        <div className="carto-ribbon-bar">
          {ribbonTab === 'layout' && (
            <>
              <div className="carto-ribbon-group">
                <div className="carto-ribbon-controls">
                  <select
                    className="carto-select"
                    value={paperPreset}
                    onChange={(e) => {
                      const id = e.target.value as PaperPresetId;
                      sheetPx.setView('fill');
                      setPaperPreset(id);
                      if (id === 'a4_p' || id === 'a4_l')
                        setOrientation(['a4_p','nature_single','plos_column'].includes(id) ? 'portrait' : 'landscape');
                    }}
                    title={isZh ? '选择期刊/纸张画幅' : 'Paper Preset'}
                  >
                    {PAPER_SPECS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {isZh ? p.labelZh : p.labelEn}
                      </option>
                    ))}
                  </select>
                  <div className="carto-seg-track">
                    <button
                      type="button"
                      className={`carto-tool-chip ${orientation === 'landscape' ? 'active' : ''}`}
                      onClick={() => setOrientation('landscape')}
                    >
                      {isZh ? '横向' : 'L'}
                    </button>
                    <button
                      type="button"
                      className={`carto-tool-chip ${orientation === 'portrait' ? 'active' : ''}`}
                      onClick={() => setOrientation('portrait')}
                    >
                      {isZh ? '纵向' : 'P'}
                    </button>
                  </div>
                </div>
                <div className="carto-ribbon-group-label">{isZh ? '页面设置' : 'Page Setup'}</div>
              </div>

              <div className="carto-ribbon-group">
                <div className="carto-ribbon-controls">
                  <div className="carto-seg-track">
                    {(['1x1', '1x2', '2x1', '2x2'] as SubplotMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`carto-tool-chip ${subplotMode === m ? 'active' : ''}`}
                        title={m === '1x1' ? '返回独立地图框' : '使用联动视角，保留独立地图框设置'}
                        onClick={() => selectArrangement(m)}
                      >
                        <span>
                          {m === '1x1' && framePlan.frames.length > 1 ? '独立 ' + framePlan.frames.length : m}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="carto-ribbon-group-label">{isZh ? '多子图' : 'Subplots'}</div>
              </div>

              <div className="carto-ribbon-group">
                <div className="carto-ribbon-controls">
                  <div className="carto-seg-track">
                    <button
                      type="button"
                      className={`carto-tool-chip ${!mapActivated ? 'active' : ''}`}
                      onClick={() => setMapActivated(false)}
                      title={isZh ? '选择与拖拽版面元素' : 'Select & Drag Elements'}
                    >
                      <MousePointer2 size={11} />
                      <span>{isZh ? '选择' : 'Select'}</span>
                    </button>
                    <button
                      type="button"
                      className={`carto-tool-chip ${mapActivated ? 'active' : ''}`}
                      onClick={() => frames.pick(frames.frame.id, true)}
                      title={isZh ? '漫游缩放地图框内容' : 'Pan & Zoom Map Frame'}
                    >
                      <Hand size={11} />
                      <span>{isZh ? '漫游' : 'Pan'}</span>
                    </button>
                  </div>
                  {frameTools()}
                  <button type="button" className="carto-tool-chip subtle" onClick={fitToVisibleLayers}>
                    <Maximize2 size={11} />
                    <span>{isZh ? '居中' : 'Fit'}</span>
                  </button>
                </div>
                <div className="carto-ribbon-group-label">{isZh ? '导航' : 'Navigate'}</div>
              </div>

              <div className="carto-ribbon-group" style={{ borderRight: 'none' }}>
                <div className="carto-ribbon-controls">
                  <div className="carto-seg-track">
                    <button
                      type="button"
                      className="carto-icon-chip"
                      onClick={() => sheetPx.zoom(sheetPx.scale / 1.2)}
                      title={isZh ? '缩小纸张' : 'Zoom Out'}
                    >
                      <ZoomOut size={11} />
                    </button>
                    <span className="carto-zoom-readout">{pageZoom}%</span>
                    <button
                      type="button"
                      className="carto-icon-chip"
                      onClick={() => sheetPx.zoom(sheetPx.scale * 1.2)}
                      title={isZh ? '放大纸张' : 'Zoom In'}
                    >
                      <ZoomIn size={11} />
                    </button>
                  </div>
                  <button
                    type="button"
                    className="carto-tool-chip subtle"
                    onClick={() => sheetPx.setView('fit')}
                  >
                    {isZh ? '适应' : 'Fit'}
                  </button>
                  <button
                    type="button"
                    className={`carto-tool-chip subtle ${showRulers ? 'active' : ''}`}
                    onClick={() => setShowRulers((v) => !v)}
                  >
                    <Ruler size={11} />
                    <span>{isZh ? '标尺' : 'Ruler'}</span>
                  </button>
                </div>
                <div className="carto-ribbon-group-label">{isZh ? '纸面视图' : 'Sheet'}</div>
              </div>
            </>
          )}

          {ribbonTab === 'insert' && (
            <>
              {frameTools()}
              <div className="carto-ribbon-group">
                <div className="carto-ribbon-controls">
                  <select
                    className="carto-select"
                    value={basemap}
                    onChange={(e) => setBasemap(e.target.value as BasemapId | 'none')}
                  >
                    {CARTO_BASEMAPS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="carto-ribbon-group-label">{isZh ? '地图框底图' : 'Map Frame'}</div>
              </div>

              <div className="carto-ribbon-group">
                <div className="carto-ribbon-controls">
                  <button
                    type="button"
                    aria-pressed={showGrid} disabled={!freeLayout} className={`carto-tool-chip ${showGrid ? 'active' : ''}`}
                    onClick={() => {
                      setShowGrid((v) => !v);
                      setSelectedEl('graticule');
                    }}
                  >
                    <Grid3X3 size={11} />
                    <span>{isZh?'经纬度标注':'Labels'}</span>
                  </button>
                  <button type="button" aria-pressed={showGridLines} disabled={!freeLayout}
                    className={'carto-tool-chip '+(showGridLines?'active':'')}
                    onClick={()=>{toggleLines(!showGridLines);setSelectedEl('graticule')}}>
                    <Grid3X3 size={11}/>{isZh?'图内网格线':'Grid lines'}
                  </button>
                  <button
                    type="button"
                    className={`carto-tool-chip ${showNorth ? 'active' : ''}`}
                    onClick={() => {
                      setShowNorth((v) => !v);
                      setSelectedEl('north');
                    }}
                  >
                    <Compass size={11} />
                    <span>{isZh ? '指北针' : 'North Arrow'}</span>
                  </button>
                  <button
                    type="button"
                    className={`carto-tool-chip ${showScale ? 'active' : ''}`}
                    onClick={() => {
                      setShowScale((v) => !v);
                      setSelectedEl('scale');
                    }}
                  >
                    <Ruler size={11} />
                    <span>{isZh ? '比例尺' : 'Scale Bar'}</span>
                  </button>
                  <button
                    type="button"
                    className={'carto-tool-chip ' + (bar.show ? 'active' : '')}
                    onClick={() => {
                      setSelectedEl('bar');
                      setFormatOpen(true);
                      setBar({ ...bar, show: !bar.show });
                    }}
                  >
                    颜色条
                  </button>
                  <button
                    type="button"
                    className={`carto-tool-chip ${showLegend ? 'active' : ''}`}
                    onClick={() => {
                      setShowLegend((v) => !v);
                      setSelectedEl('legend');
                    }}
                  >
                    <Layers size={11} />
                    <span>{isZh ? '图例' : 'Legend'}</span>
                  </button>
                  <button
                    type="button"
                    className={`carto-tool-chip ${showInset ? 'active' : ''}`}
                    onClick={() => {
                      setShowInset((v) => !v);
                      setSelectedEl('inset');
                    }}
                  >
                    <Globe size={11} />
                    <span>{isZh ? '经纬定位图' : 'Inset Map'}</span>
                  </button>
                  <button
                    type="button"
                    className={`carto-tool-chip ${showStatChart ? 'active' : ''}`}
                    onClick={() => {
                      setShowStatChart((v) => !v);
                      setSelectedEl('chart');
                    }}
                  >
                    <BarChart3 size={11} />
                    <span>{isZh ? '统计小图' : 'Stat Chart'}</span>
                  </button>
                </div>
                <div className="carto-ribbon-group-label">
                  {isZh ? '地图整饰 (Map Surrounds)' : 'Map Surrounds'}
                </div>
              </div>

              <div className="carto-ribbon-group">
                <div className="carto-ribbon-controls">
                  <BlenderShelf target="cartography"/>
                  <button type="button" className="carto-tool-chip" onClick={addAnnotation}>
                    <Type size={11} />
                    <span>{isZh ? '+ 文字标注' : '+ Text'}</span>
                  </button>
                  <select
                    className="carto-select"
                    value={fontPair}
                    onChange={(e) => setFontPair(e.target.value as FontPairId)}
                    title={isZh ? '期刊中英文字体组合' : 'Journal Font Pair'}
                  >
                    {(Object.entries(FONT_PAIRS) as Array<[FontPairId, { label: string }]>).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="carto-ribbon-group-label">
                  {isZh ? '图形文字与期刊字体' : 'Text & Journal Font'}
                </div>
              </div>
            </>
          )}

          {ribbonTab === 'share' && (
            <>
              <button
                className="carto-tool-chip"
                onClick={() => {
                  setFormatOpen(true);
                  setSelectedEl('series');
                }}
              >
                <Layers size={12} />
                地图系列与书签
              </button>
              {onFigures && (
                <button
                  className="carto-tool-chip"
                  disabled={exporting}
                  onClick={async () => {
                    setExporting(true);
                    try {
                      const svg = await makeArtwork(exportDpi);
                      onFigures({ title: mapTitle || 'GIS 地图', dataUrl: svg });
                    } catch (e) {
                      showToastMsg(e instanceof Error ? e.message : String(e));
                    } finally {
                      setExporting(false);
                    }
                  }}
                >
                  <BarChart3 size={13} />
                  将地图加入排版
                </button>
              )}
              <div className="carto-ribbon-group">
                <div className="carto-ribbon-controls">
                  {([150, 300, 600] as const).map((dpi) => (
                    <button
                      key={dpi}
                      type="button"
                      className={`carto-tool-chip ${exportDpi === dpi ? 'active' : ''}`}
                      onClick={() => setExportDpi(dpi)}
                    >
                      {dpi} DPI
                    </button>
                  ))}
                </div>
                <div className="carto-ribbon-group-label">{isZh ? '出版分辨率' : 'Resolution'}</div>
              </div>

              <div className="carto-ribbon-group">
                <div className="carto-ribbon-controls">
                  <button
                    type="button"
                    className="carto-tool-chip active"
                    disabled={exporting}
                    onClick={handleExportPng}
                  >
                    <ImageIcon size={11} />
                    <span>{isZh ? `导出 PNG (${exportDpi} DPI)` : `PNG (${exportDpi} DPI)`}</span>
                  </button>
                  <button
                    type="button"
                    className="carto-tool-chip"
                    disabled={exporting}
                    onClick={()=>void saveLayout('tif')}
                  >TIFF</button>
                  <button type="button" className="carto-tool-chip" disabled={exporting}
                    onClick={handleExportSvg}
                  >
                    <FileCode2 size={11} />
                    <span>{isZh ? '分层 SVG' : 'Vector SVG (AI)'}</span>
                  </button>
                  <button
                    type="button"
                    className="carto-tool-chip"
                    disabled={exporting}
                    onClick={() => void handleExportPdf()}
                  >
                    <FileText size={11} />
                    <span>{isZh ? 'PDF（整页位图）' : 'Print PDF'}</span>
                  </button>
                  <button
                    type="button"
                    className="carto-tool-chip"
                    disabled={exporting}
                    onClick={() => void handleSaveToVault()}
                  >
                    <Archive size={11} />
                    <span>{isZh ? '存入结果仓库' : 'Save to Vault'}</span>
                  </button>
                </div>
                <div className="carto-ribbon-group-label">
                  {isZh ? '出版级导出 (Export Layout)' : 'Export Layout'}
                </div>
              </div>

              <div className="carto-ribbon-group" style={{ borderRight: 'none' }}>
                <div className="carto-ribbon-controls">
                  <button type="button" className="carto-tool-chip" onClick={handleSaveTemplate}>
                    <BookmarkPlus size={11} />
                    <span>{isZh ? '保存为模板' : 'Save Template'}</span>
                  </button>
                  <button type="button" className="carto-tool-chip" onClick={handleExportTemplateJson}>
                    <FileJson size={11} />
                    <span>{isZh ? '导出 .layout.json' : 'Export JSON'}</span>
                  </button>
                  <button
                    type="button"
                    className="carto-tool-chip"
                    onClick={() => templateFileInputRef.current?.click()}
                  >
                    <Upload size={11} />
                    <span>{isZh ? '导入模板' : 'Import'}</span>
                  </button>
                  <input
                    ref={templateFileInputRef}
                    type="file"
                    accept=".json,.layout.json"
                    style={{ display: 'none' }}
                    onChange={handleImportTemplateFile}
                  />
                </div>
                <div className="carto-ribbon-group-label">{isZh ? '课题组模板复用' : 'Templates'}</div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ==================== 3-Column Layout Studio Workspace ==================== */}
      <div className="carto-pro-body">
        {/* Left Pane: 2-Tab Dock (Tab 1: Live Map Layers + Layout Elements | Tab 2: Draggable Workspace Data Catalog) */}
        {contentsOpen && (
          <aside className="carto-contents-pane">
            <div className="carto-left-tabs">
              <button
                type="button"
                className={`carto-left-tab ${leftPaneTab === 'contents' ? 'active' : ''}`}
                onClick={() => setLeftPaneTab('contents')}
              >
                <Layers size={12} />
                <span>{isZh ? `图层与内容 (${layers.length})` : `Contents (${layers.length})`}</span>
              </button>
              <button
                type="button"
                className={`carto-left-tab ${leftPaneTab === 'catalog' ? 'active' : ''}`}
                onClick={() => {
                  setLeftPaneTab('catalog');
                  if (!workspaceCatalog && onRefreshCatalog) onRefreshCatalog();
                }}
              >
                <Database size={12} />
                <span>{isZh ? '数据目录' : 'Catalog'}</span>
              </button>
            </div>

            {leftPaneTab === 'contents' ? (
              <div className="carto-tree">
                {/* 1. Prominent Live Layers Section */}
                <div className="carto-tree-header-row">
                  <button
                    type="button"
                    className="carto-tree-collapse-btn"
                    onClick={() => setLayersExpanded((v) => !v)}
                  >
                    {layersExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <MapIcon size={12} color="#38BDF8" />
                    <span>{isZh ? `当前图层数据 (${layers.length})` : `Map Layers (${layers.length})`}</span>
                  </button>
                  {onImportLayer && (
                    <button
                      type="button"
                      className="carto-import-mini-btn"
                      onClick={onImportLayer}
                      title={
                        isZh ? '导入 SHP / GeoJSON / GeoTIFF / GPKG / CSV 到制图画布' : 'Import spatial data'
                      }
                    >
                      <Plus size={11} />
                      <span>{isZh ? '导入' : 'Add'}</span>
                    </button>
                  )}
                </div>

                {layersExpanded && (
                  <div className="carto-layers-block">
                    {removedLayers.length>0&&<details className="layout-removed-layers">
                      <summary>{isZh?'已移除的图层':'Removed layers'} ({removedLayers.length})</summary>
                      {removedLayers.map(layer=><button type="button" key={layer.id} title={layer.name} onClick={()=>restoreToLayout(layer.id)}>
                        <span>{layer.name}</span><strong>{isZh?'恢复':'Restore'}</strong></button>)}
                    </details>}
                    {layers.length === 0 ? (
                      <div
                        className="carto-drop-hint-box"
                        onClick={() => onImportLayer?.()}
                        onDragOver={handleCanvasDragOver}
                        onDrop={handleCanvasDrop}
                      >
                        <Upload size={14} color="#38BDF8" />
                        <div>{isZh ? '暂无业务图层' : 'No layers loaded'}</div>
                        <small>
                          {isZh
                            ? '直接把 SHP / TIF / GeoJSON / CSV 拖入画布，或点击导入 / 切换「数据目录」拖拽'
                            : 'Drag files onto canvas or click to import'}
                        </small>
                      </div>
                    ) : (
                      layers.map((lyr, idx) => {
                        const isLayerSel = selectedEl === `layer:${lyr.id}`;
                        return (
                          <div
                            key={lyr.id}
                            draggable
                            onDragStart={(e) => {
                              setDragLayerIdx(idx);
                              e.dataTransfer.setData(LAYER_DRAG_MIME, lyr.id);
                              e.dataTransfer.effectAllowed = 'copyMove';
                            }}
                            onDragOver={(e) => {
                              if (dragLayerIdx !== null && dragLayerIdx !== idx) e.preventDefault();
                            }}
                            onDrop={(e) => {
                              if (dragLayerIdx !== null && dragLayerIdx !== idx && onReorderLayers) {
                                e.preventDefault();
                                e.stopPropagation();
                                reorderLayoutLayers(dragLayerIdx,idx);
                              }
                              setDragLayerIdx(null);
                            }}
                            onDragEnd={() => setDragLayerIdx(null)}
                            className={`carto-layer-card ${isLayerSel ? 'selected' : ''} ${!lyr.visible ? 'muted' : ''}`}
                            onClick={() => {
                              onSelectLayer(lyr.id);
                              setSelectedEl(`layer:${lyr.id}`);
                              setFormatOpen(true);
                            }}
                            onDoubleClick={() => zoomToLayer(lyr)}
                            title={
                              isZh
                                ? '拖拽到画布居中显示，或上下拖拽调整图层压盖顺序；双击缩放'
                                : 'Drag onto canvas or reorder; double-click to zoom'
                            }
                          >
                            <GripVertical size={11} className="carto-layer-grip" />
                            <button
                              type="button"
                              className="carto-eye-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleInLayout(lyr.id);
                              }}
                              title={lyr.visible ? (isZh ? '隐藏图层' : 'Hide') : isZh ? '显示图层' : 'Show'}
                            >
                              {lyr.visible ? <Eye size={12} color="#38BDF8" /> : <EyeOff size={12} />}
                            </button>
                            <span
                              className="carto-layer-swatch"
                              style={{
                                background:
                                  lyr.layerType === 'raster' && lyr.raster?.stats?.legend?.length
                                    ? `linear-gradient(90deg, ${lyr.raster.stats.legend.map((s) => s.color).join(', ')})`
                                    : lyr.style.color,
                              }}
                            />
                            <div className="carto-layer-info">
                              <div className="carto-layer-name" title={lyr.name}>
                                {lyr.name}
                              </div>
                              <div className="carto-layer-sub">
                                {lyr.layerType === 'raster' ? (isZh ? '栅格' : 'Raster') : lyr.geomType} ·{' '}
                                {lyr.featureCount}
                              </div>
                            </div>
                            <div className="carto-layer-actions" onClick={(e) => e.stopPropagation()}>
                              {onReorderLayers && idx > 0 && (
                                <button
                                  type="button"
                                  className="carto-eye-btn"
                                  onClick={() => reorderLayoutLayers(idx, idx - 1)}
                                  title={isZh ? '上移一层' : 'Move Up'}
                                >
                                  <ArrowUp size={10} />
                                </button>
                              )}
                              {onReorderLayers && idx < layers.length - 1 && (
                                <button
                                  type="button"
                                  className="carto-eye-btn"
                                  onClick={() => reorderLayoutLayers(idx, idx + 1)}
                                  title={isZh ? '下移一层' : 'Move Down'}
                                >
                                  <ArrowDown size={10} />
                                </button>
                              )}
                              <button
                                type="button"
                                className="carto-eye-btn"
                                onClick={() => zoomToLayer(lyr)}
                                title={isZh ? '缩放至图层' : 'Zoom to Layer'}
                              >
                                <Maximize2 size={10} />
                              </button>
                              {onOpenSymbology && (
                                <button
                                  type="button"
                                  className="carto-eye-btn"
                                  onClick={() => onOpenSymbology(lyr.id)}
                                  title={isZh ? '打开专业符号系统' : 'Symbology'}
                                >
                                  <Palette size={10} />
                                </button>
                              )}
                              <button type="button" className="carto-eye-btn layout-remove-layer"
                                title={isZh?'从当前版面删除图层，保留工程数据 (Delete)':'Remove layer from layout (Delete)'}
                                aria-label={(isZh?'从版面删除图层 ':'Remove layer ')+lyr.name}
                                onClick={()=>removeFromLayout(lyr.id)}><Trash2 size={13}/></button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {/* 2. Layout Surrounds & Elements Section */}
                <div className="carto-tree-header-row" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="carto-tree-collapse-btn"
                    onClick={() => setElementsExpanded((v) => !v)}
                  >
                    {elementsExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <Frame size={12} color="var(--accent)" />
                    <span>{isZh ? '版面整饰元素' : 'Layout Elements'}</span>
                  </button>
                </div>

                {elementsExpanded && (
                  <>
                    <div
                      className={`carto-tree-row ${selectedEl === 'page' ? 'selected' : ''}`}
                      onClick={() => setSelectedEl('page')}
                    >
                      <Frame size={12} color="var(--accent)" />
                      <span className="carto-tree-label">{isZh ? '布局页面' : 'Layout Page'}</span>
                      <span className="carto-tree-meta">
                        {effectivePaper.widthMm}×{effectivePaper.heightMm}
                      </span>
                    </div>
                    <div
                      className={`carto-tree-row ${selectedFrame && focusMain ? 'selected' : ''}`}
                      onClick={() => frames.pick(mainId)}
                    >
                      <MapIcon size={12} color="#38BDF8" />
                      <span className="carto-tree-label">
                        {freeLayout ? labelForFrame(frames.main) : '联动地图框'}
                      </span>
                      <span className="carto-tree-meta">{freeLayout ? '主图' : subplotMode}</span>
                    </div>
                    {freeLayout &&
                      framePlan.frames.slice(1).map((f) => (
                        <div
                          key={f.id}
                          className={
                            'carto-tree-row ' + (selectedFrame && frames.frame.id === f.id ? 'selected' : '')
                          }
                          onClick={() => frames.pick(f.id)}
                          onDoubleClick={() => frames.pick(f.id, true)}
                        >
                          <MapIcon size={12} color="#38BDF8" />
                          <span className="carto-tree-label">{labelForFrame(f)}</span>
                          <span className="carto-tree-meta">独立</span>
                        </div>
                      ))}
                    <div
                      className={`carto-tree-row ${selectedEl === 'title' ? 'selected' : ''}`}
                      onClick={() => setSelectedEl('title')}
                    >
                      <button
                        type="button"
                        className="carto-eye-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowTitle((v) => !v);
                        }}
                      >
                        {showTitle ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <Type size={12} />
                      <span className="carto-tree-label">{isZh ? '标题与注记' : 'Title & Credits'}</span>
                    </div>
                    <div
                      className={`carto-tree-row ${selectedEl === 'north' ? 'selected' : ''}`}
                      onClick={() => setSelectedEl('north')}
                    >
                      <button
                        type="button"
                        className="carto-eye-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowNorth((v) => !v);
                        }}
                      >
                        {showNorth ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <Compass size={12} />
                      <span className="carto-tree-label">{isZh ? '指北针' : 'North Arrow'}</span>
                    </div>
                    <div
                      className={`carto-tree-row ${selectedEl === 'scale' ? 'selected' : ''}`}
                      onClick={() => setSelectedEl('scale')}
                    >
                      <button
                        type="button"
                        className="carto-eye-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowScale((v) => !v);
                        }}
                      >
                        {showScale ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <Ruler size={12} />
                      <span className="carto-tree-label">{isZh ? '比例尺' : 'Scale Bar'}</span>
                    </div>
                    <div
                      className={`carto-tree-row ${selectedEl === 'legend' ? 'selected' : ''}`}
                      onClick={() => {chooseLegendTarget('');setSelectedEl('legend')}}
                    >
                      <button
                        type="button"
                        className="carto-eye-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowLegend((v) => !v);
                        }}
                      >
                        {showLegend ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <Layers size={12} />
                      <span className="carto-tree-label">{isZh ? '图例' : 'Legend'}</span>
                      <span className="carto-tree-meta">{visibleLayers.length}</span>
                    </div>
                    <div
                      className={`carto-tree-row ${selectedEl === 'inset' ? 'selected' : ''}`}
                      onClick={() => setSelectedEl('inset')}
                    >
                      <button
                        type="button"
                        className="carto-eye-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowInset((v) => !v);
                        }}
                      >
                        {showInset ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <Globe size={12} />
                      <span className="carto-tree-label">{isZh ? '经纬定位图' : 'Inset Map'}</span>
                    </div>
                    <div
                      className={`carto-tree-row ${selectedEl === 'chart' ? 'selected' : ''}`}
                      onClick={() => setSelectedEl('chart')}
                    >
                      <button
                        type="button"
                        className="carto-eye-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowStatChart((v) => !v);
                        }}
                      >
                        {showStatChart ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <BarChart3 size={12} />
                      <span className="carto-tree-label">{isZh ? '嵌入统计小图' : 'Inset Stat Chart'}</span>
                    </div>
                    <div
                      className={`carto-tree-row ${selectedEl === 'graticule' ? 'selected' : ''}`}
                      onClick={() => setSelectedEl('graticule')}
                    >
                      <button
                        type="button"
                        className="carto-eye-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          const next=!(showGrid||showGridLines);setShowGrid(next);toggleLines(next);
                        }}
                      >
                        {showGrid||showGridLines ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <Grid3X3 size={12} />
                      <span className="carto-tree-label">
                        {isZh ? '经纬网与图廓' : 'Graticule & Neatline'}
                      </span>
                    </div>
                  </>
                )}

                {annotations.length > 0 && (
                  <>
                    <div className="carto-tree-section">
                      {isZh ? `图片与标注 (${annotations.length})` : `Annotations (${annotations.length})`}
                    </div>
                    {annotations.map((anno) => (
                      <div
                        key={anno.id}
                        className={`carto-tree-row child ${selectedEl === `anno:${anno.id}` ? 'selected' : ''}`}
                        onClick={() => setSelectedEl(`anno:${anno.id}`)}
                      >
                        {anno.picture?<ImageIcon size={11}/>:<Type size={11} />}
                        <span className="carto-tree-label">{anno.text}</span>
                        <button
                          type="button"
                          className="carto-eye-btn danger"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteAnnotation(anno.id);
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            ) : (
              /* Tab 2: Draggable Workspace Spatial Data Catalog (drag straight onto canvas!) */
              <div className="carto-catalog-pane">
                <div className="carto-catalog-bar">
                  <div className="carto-catalog-search">
                    <Search size={11} color="var(--text-muted)" />
                    <input
                      value={catalogFilter}
                      onChange={(e) => setCatalogFilter(e.target.value)}
                      placeholder={isZh ? '搜索 SHP / TIF / GeoJSON…' : 'Filter datasets…'}
                    />
                  </div>
                  {onRefreshCatalog && (
                    <button
                      type="button"
                      className="carto-eye-btn"
                      onClick={onRefreshCatalog}
                      title={isZh ? '刷新工作区数据目录' : 'Refresh Catalog'}
                    >
                      <RefreshCw size={12} />
                    </button>
                  )}
                  {onImportLayer && (
                    <button
                      type="button"
                      className="carto-eye-btn"
                      onClick={onImportLayer}
                      title={isZh ? '浏览本机导入数据' : 'Browse Local File'}
                    >
                      <Upload size={12} />
                    </button>
                  )}
                </div>
                <div className="carto-catalog-tip">
                  {isZh
                    ? '按住任意数据拖入右侧制图画布，或点击 + 立即加载'
                    : 'Drag any dataset onto the layout canvas'}
                </div>
                <div className="carto-tree">
                  {!workspaceCatalog || workspaceCatalog.tree.length === 0 ? (
                    <div className="carto-drop-hint-box" onClick={() => onImportLayer?.()}>
                      <Database size={14} color="#38BDF8" />
                      <div>{isZh ? '当前目录未发现空间数据' : 'No spatial datasets found'}</div>
                      <small>
                        {isZh
                          ? '也可直接从电脑桌面把 .shp / .tif / .geojson / .csv 拖进右侧制图画布'
                          : 'Drop local files onto canvas directly'}
                      </small>
                    </div>
                  ) : (
                    (() => {
                      const q = catalogFilter.trim().toLowerCase();
                      const renderNodes = (nodes: CatalogNode[], depth = 0): React.ReactNode =>
                        nodes.map((node) => {
                          const isFolder = node.kind === 'folder' || node.kind === 'gdb';
                          if (isFolder) {
                            const children = node.children || [];
                            const closed = Boolean(collapsedDirs[node.path]) && !q;
                            return (
                              <div key={node.path}>
                                <div
                                  className="carto-tree-row"
                                  style={{ paddingLeft: 6 + depth * 12 }}
                                  onClick={() =>
                                    setCollapsedDirs((prev) => ({ ...prev, [node.path]: !prev[node.path] }))
                                  }
                                >
                                  {closed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                                  {node.kind === 'gdb' ? (
                                    <Database size={12} color="#A78BFA" />
                                  ) : closed ? (
                                    <Folder size={12} color="#F59E0B" />
                                  ) : (
                                    <FolderOpen size={12} color="#F59E0B" />
                                  )}
                                  <span className="carto-tree-label">{node.name}</span>
                                </div>
                                {!closed && renderNodes(children, depth + 1)}
                              </div>
                            );
                          }
                          if (
                            q &&
                            !node.name.toLowerCase().includes(q) &&
                            !node.ext.toLowerCase().includes(q)
                          )
                            return null;
                          const icon =
                            node.kind === 'raster' ? (
                              <ImageIcon size={12} color="#34D399" />
                            ) : node.kind === 'table' ? (
                              <FileSpreadsheet size={12} color="#FBBF24" />
                            ) : (
                              <MapIcon size={12} color="#38BDF8" />
                            );
                          return (
                            <div
                              key={`${node.path}::${node.subLayer || ''}`}
                              className="carto-tree-row carto-catalog-leaf"
                              style={{ paddingLeft: 8 + depth * 12 }}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData(
                                  CATALOG_DRAG_MIME,
                                  JSON.stringify({
                                    path: node.path,
                                    name: node.name,
                                    subLayer: node.subLayer,
                                  }),
                                );
                                e.dataTransfer.effectAllowed = 'copy';
                              }}
                              onDoubleClick={() =>
                                onDropCatalogItem?.({
                                  path: node.path,
                                  name: node.name,
                                  subLayer: node.subLayer,
                                })
                              }
                              title={
                                isZh
                                  ? '拖入右侧画布，或双击加载到地图框'
                                  : 'Drag to canvas or double-click to add'
                              }
                            >
                              <GripVertical size={10} style={{ opacity: 0.45, flexShrink: 0 }} />
                              {icon}
                              <span className="carto-tree-label">{node.name}</span>
                              <button
                                type="button"
                                className="carto-eye-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDropCatalogItem?.({
                                    path: node.path,
                                    name: node.name,
                                    subLayer: node.subLayer,
                                  });
                                }}
                                title={isZh ? '添加到制图画布' : 'Add to Layout'}
                              >
                                <Plus size={11} />
                              </button>
                            </div>
                          );
                        });
                      return renderNodes(workspaceCatalog.tree);
                    })()
                  )}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* Center Pasteboard + Rulers + Interactive Paper Sheet (Full Drag-and-Drop Target!) */}
        <section
          data-paper-view={sheetPx.view}
          className={`carto-pasteboard-wrap ${canvasDragOver ? 'drag-over' : ''}`}
          onDragOver={handleCanvasDragOver}
          onDragLeave={handleCanvasDragLeave}
          onDrop={handleCanvasDrop}
        >
          {showRulers && (
            <div className="carto-ruler-top">
              <div className="carto-ruler-corner">mm</div>
              <div className="carto-ruler-track-h" style={{ width: sheetPx.width }}>
                {hRulerTicks.map((mm) => (
                  <span
                    key={mm}
                    className="carto-ruler-tick-h"
                    style={{ left: `${(mm / effectivePaper.widthMm) * 100}%` }}
                  >
                    {mm % 20 === 0 ? <i>{mm}</i> : null}
                  </span>
                ))}
                {cursorMm && (
                  <span
                    className="carto-ruler-cursor-h"
                    style={{
                      left: `${Math.max(0, Math.min(100, (cursorMm.x / effectivePaper.widthMm) * 100))}%`,
                    }}
                  />
                )}
              </div>
            </div>
          )}

          <div className="carto-pasteboard-mid">
            {showRulers && (
              <div className="carto-ruler-left">
                <div className="carto-ruler-track-v" style={{ height: sheetPx.height }}>
                  {vRulerTicks.map((mm) => (
                    <span
                      key={mm}
                      className="carto-ruler-tick-v"
                      style={{ top: `${(mm / effectivePaper.heightMm) * 100}%` }}
                    >
                      {mm % 20 === 0 ? <i>{mm}</i> : null}
                    </span>
                  ))}
                  {cursorMm && (
                    <span
                      className="carto-ruler-cursor-v"
                      style={{
                        top: `${Math.max(0, Math.min(100, (cursorMm.y / effectivePaper.heightMm) * 100))}%`,
                      }}
                    />
                  )}
                </div>
              </div>
            )}

            <div
              ref={sheetPx.stage}
              className="carto-pasteboard-scroll"
              onMouseDown={(e) => {
                if (
                  (e.target as Element).matches(
                    '.carto-pasteboard-scroll,.carto-artboard-stage,.carto-paper-sheet',
                  )
                ) {
                  setSelectedEl('page');
                  setMapActivated(false);
                }
              }}
            >
              <div className="carto-artboard-stage" style={{ width: sheetPx.width, height: sheetPx.height }}>
                <div
                  ref={paperSheetRef}
                  className={`carto-paper-sheet ${selectedEl === 'page' ? 'el-selected-subtle' : ''}`}
                  style={{
                    width: effectivePaper.widthMm * 4,
                    height: effectivePaper.heightMm * 4,
                    transform: 'scale(' + sheetPx.width / (effectivePaper.widthMm * 4) + ')',
                    transformOrigin: 'top left',
                    paddingRight: sidebar ? effectivePaper.widthMm * 1.02 : 20,
                    paddingTop: journal && !showTitle ? 4 : showTitle ? Math.max(40, Math.round(pt(titleSize) * 1.8 + 10)) : 14,
                    paddingBottom: compactJournal&&showLegend?effectivePaper.heightMm*1.44: showFooter ? Math.max(24, Math.round(pt(footerSize) * 2 + 8)) : 12,
                    background: paperBg,
                    ['--carto-body-size' as string]:pt(bodySize)+'px',
                    fontFamily: activeFontCss,
                    color: textColor,
                  }}
                  onMouseMove={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    const x = ((e.clientX - r.left) / r.width) * effectivePaper.widthMm;
                    const y = ((e.clientY - r.top) / r.height) * effectivePaper.heightMm;
                    setCursorMm({ x, y });
                  }}
                  onMouseLeave={() => setCursorMm(null)}
                >
                  {(basemap === 'carto-dark' || basemap === 'carto-light') &&
                    <span style={{position:'absolute',bottom:1,right:4,zIndex:40,fontSize:10,background:'#fff',color:'#171717'}}>{researchCredit}</span>}
                  {/* Neatline + Graticule (7 styles!) + Live Map Frame */}
                  <div
                    className={`carto-neatline-outer grat-style-${graticuleStyle} ${showGrid ? 'with-grat' : ''} ${selectedEl === 'graticule' ? 'carto-el-selected' : ''}`}
                    style={{
                      visibility:freeLayout&&mainRemoved?'hidden':undefined,
                      ...(freeLayout && frames.main.box
                        ? rectStyle(onPaper(frames.main.box, effectivePaper))
                        : {}),
                      borderWidth:
                        graticuleStyle === 'no_frame'
                          ? 0
                          : graticuleStyle === 'double_neatline'
                            ? outerBorderWidth
                            : graticuleStyle === 'zebra_border'
                              ? 1.2
                              : graticuleStyle === 'corner_brackets'
                                ? 0
                                : 0,
                      borderColor,
                      borderStyle:
                        graticuleStyle === 'double_neatline' || graticuleStyle === 'zebra_border'
                          ? outerBorderWidth > 0 || graticuleStyle === 'zebra_border'
                            ? 'solid'
                            : 'none'
                          : 'none',
                      padding:
                        graticuleStyle === 'double_neatline'
                          ? 5
                          : graticuleStyle === 'zebra_border'
                            ? 7
                            : graticuleStyle === 'corner_brackets'
                              ? 6
                              : 0,
                      ['--carto-border' as string]: borderColor,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedEl('graticule');
                    }}
                  >
                    {selectedFrame && frames.handles(mainId)}
                    {/* Zebra alternating border segments */}
                    {graticuleStyle === 'zebra_border' && (
                      <div className="carto-zebra-ring" aria-hidden="true">
                        <div className="zebra-edge zebra-top">
                          {[0, 1, 2, 3, 4, 5].map((i) => (
                            <span key={i} style={{ background: i % 2 === 0 ? borderColor : '#FFFFFF' }} />
                          ))}
                        </div>
                        <div className="zebra-edge zebra-bottom">
                          {[0, 1, 2, 3, 4, 5].map((i) => (
                            <span key={i} style={{ background: i % 2 === 1 ? borderColor : '#FFFFFF' }} />
                          ))}
                        </div>
                        <div className="zebra-edge zebra-left">
                          {[0, 1, 2, 3].map((i) => (
                            <span key={i} style={{ background: i % 2 === 1 ? borderColor : '#FFFFFF' }} />
                          ))}
                        </div>
                        <div className="zebra-edge zebra-right">
                          {[0, 1, 2, 3].map((i) => (
                            <span key={i} style={{ background: i % 2 === 0 ? borderColor : '#FFFFFF' }} />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Tech Corner L-Brackets */}
                    {graticuleStyle === 'corner_brackets' && (
                      <div className="carto-corner-brackets" style={{ borderColor }} aria-hidden="true">
                        <span className="cb tl" style={{ borderColor }} />
                        <span className="cb tr" style={{ borderColor }} />
                        <span className="cb bl" style={{ borderColor }} />
                        <span className="cb br" style={{ borderColor }} />
                      </div>
                    )}

                    {showGrid&&freeLayout&&<GridAxes format={decorProps('graticule',decor.graticule)['data-format']} grid={graticule} sides={graticuleSides} options={gridLook}
                      style={{color:textColor,fontFamily:activeFontCss,fontSize:pt(bodySize),...decorStyle(decor.graticule)}}
                      ticks={gridLook.ticks||graticuleStyle==='outer_ticks_only'} select={selectGrid}/>}

                    <div
                      ref={mapFrameBoxRef}
                      className={`carto-map-frame ${selectedFrame && focusMain ? 'carto-el-selected' : ''} ${activePrimary ? 'map-active' : ''}`}
                      onMouseDown={(e) => frames.drag(e, 'move', frames.main)}
                      style={{
                        borderWidth:
                          graticuleStyle === 'no_frame'
                            ? 0
                            : innerBorderWidth,
                        borderColor,
                        borderStyle:
                          graticuleStyle === 'no_frame'
                            ? 'none'
                            : innerBorderWidth > 0 || graticuleStyle !== 'double_neatline'
                              ? 'solid'
                              : 'none',
                        ...(freeLayout
                          ? {
                              opacity: (frames.main.opacity ?? 100) / 100,
                              ...(frames.main.frameColor ? { borderColor: frames.main.frameColor } : {}),
                              ...(frames.main.lineWidth != null
                                ? { borderWidth: frames.main.lineWidth, borderStyle: 'solid' }
                                : {}),
                            }
                          : {}),
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        selectFrame(mainId);
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (!mapActivated) frames.pick(mainId, true);
                      }}
                    >
                      <div
                        ref={mapContainerRef}
                        style={{
                          width: '100%',
                          height: '100%',
                          pointerEvents: activePrimary && freeLayout ? 'auto' : 'none',
                        }}
                      />
                      {standalone && frames.main.label && (
                        <span
                          className="carto-subplot-badge"
                          style={{ borderColor, color: textColor, fontFamily: activeFontCss }}
                        >
                          {frames.main.label}
                        </span>
                      )}
                      {freeLayout && frames.main.extentOf && (
                        <ExtentIndicator frame={frames.main} getMap={frames.getMap} />
                      )}
                      {activePrimary && (
                        <div className="carto-active-banner" onClick={(e) => e.stopPropagation()}>
                          <span>{isZh ? '已激活 · 地图框' : 'Map Frame Active: Pan & Zoom'}</span>
                          <button type="button" onClick={() => setMapActivated(false)}>
                            {isZh ? '完成 (Esc)' : 'Close (Esc)'}
                          </button>
                        </div>
                      )}

                      {/* Truly Independent Linked-Camera Multi-Panel Subplots (per-panel layer binding!) */}
                      {subplotMode !== '1x1' && (
                        <CartoLinkedSubplots
                          mode={subplotMode}
                          labels={subplotLabels}
                          basemapStyle={activeBasemapStyle}
                          layers={layers}
                          panelLayerBindings={subplotLayerMap}
                          center={liveCenter}
                          zoom={liveZoom - panelOffset}
                          mapActivated={mapActivated}
                          borderColor={borderColor}
                          textColor={textColor}
                          fontCss={activeFontCss}
                          onSyncCamera={(point, z, b) => handleSyncSubplotCamera(point, z + 1, b)}
                          subplotMapsRef={subplotMapsRef}
                        />
                      )}

                      {/* Graticule Hairlines OR Crosshair Intersections */}
                      {showGridLines&&freeLayout&&gridOpacity>0&&<GridLines grid={graticule} options={gridLook} color={borderColor} opacity={gridOpacity} cross={graticuleStyle==='cross_markers'}/>}
                    </div>
                  </div>

                  {freeLayout &&
                    framePlan.frames.slice(1).map((f, idx) => {
                      const selected = selectedFrame && frames.frame.id === f.id;
                      const active = mapActivated && frames.frame.id === f.id;
                      return (
                        <div
                          key={f.id}
                          data-frame={f.id}
                          className={
                            'cf-independent ' +
                            (selected ? 'carto-el-selected ' : '') +
                            (active ? 'cf-active' : '')
                          }
                          style={{
                            ...rectStyle(onPaper(f.box!, effectivePaper)),
                            borderColor: f.frameColor || borderColor,
                            borderWidth: f.lineWidth ?? 1,
                            opacity: (f.opacity ?? 100) / 100,
                            pointerEvents: mapActivated && !active ? 'none' : 'auto',
                          }}
                          onMouseDown={(e) => frames.drag(e, 'move', f)}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectFrame(f.id);
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            if (!mapActivated) frames.pick(f.id, true);
                          }}
                        >
                          <SingleSubplotPanel
                            panelIdx={idx + 1}
                            label={f.label || ''}
                            basemapStyle={activeBasemapStyle}
                            layers={layers}
                            boundLayerIds={f.binding ?? layers.filter((l) => l.visible).map((l) => l.id)}
                            center={f.view!.center}
                            zoom={f.view!.zoom}
                            lock={f.lock}
                            mapActivated={active}
                            borderColor={borderColor}
                            textColor={textColor}
                            fontCss={activeFontCss}
                            onRegisterMap={(_, map) => frames.register(f.id, map)}
                          />
                          {f.extentOf && <ExtentIndicator frame={f} getMap={frames.getMap} />}
                          {selected && frames.handles(f.id)}
                          {active && (
                            <button type="button" className="cf-done" onClick={() => setMapActivated(false)}>
                              完成 Esc
                            </button>
                          )}
                        </div>
                      );
                    })}
                  {frames.guide}

                  {/* ==================== Full-Paper Free-Move & 4-Corner Free-Resize Native Vector Overlay ==================== */}
                  <div className={`carto-paper-overlay ${mapActivated ? 'pass-through' : ''}`}>
                    {/* Title & Subtitle (Freely Movable + 4-Corner Resizable, Double-Click to Edit!) */}
                    {showTitle && (
                      <div
                        className={`carto-drag-item carto-title-block style-${titleStyle} ${selectedEl === 'title' ? 'carto-el-selected' : ''}`}
                        {...decorProps('title', decor['title'])}
                        style={{
                          ...decorStyle(decor['title']),
                          left: `${titlePos.xPct}%`,
                          top: `${titlePos.yPct}%`,
                          transform: 'translate(-50%, -50%)',
                          borderColor,
                        }}
                        onMouseDown={(e) => startDragElement('title', titlePos, e)}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setSelectedEl('title');
                          setEditingInline('title');
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEl('title');
                        }}
                        title={
                          isZh
                            ? '拖拽移动标题位置 · 拖四角自由缩放字号 · 双击直接编辑文字'
                            : 'Drag to move · Drag corners to resize · Double-click to edit'
                        }
                      >
                        {editingInline === 'title' ? (
                          <div
                            style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 180 }}
                            onMouseDown={(e) => e.stopPropagation()}
                          >
                            <input
                              autoFocus
                              className="carto-title-input"
                              style={{
                                fontFamily: activeFontCss,
                                fontSize: pt(titleSize),
                                color: titleStyle === 'dark_banner' ? '#F8FAFC' : textColor,
                                textAlign: titleStyle === 'editorial_left' ? 'left' : 'center',
                              }}
                              value={mapTitle}
                              onChange={(e) => setMapTitle(e.target.value)}
                              onKeyDown={(e) => e.key === 'Enter' && setEditingInline(null)}
                            />
                            <input
                              className="carto-subtitle-input"
                              style={{
                                fontFamily: activeFontCss,
                                fontSize: pt(bodySize),
                                color: titleStyle === 'dark_banner' ? '#CBD5E1' : undefined,
                                textAlign: titleStyle === 'editorial_left' ? 'left' : 'center',
                              }}
                              value={mapSubtitle}
                              onChange={(e) => setMapSubtitle(e.target.value)}
                              onBlur={() => setEditingInline(null)}
                              onKeyDown={(e) => e.key === 'Enter' && setEditingInline(null)}
                            />
                          </div>
                        ) : titleStyle === 'minimal_caption' ? (
                          <div className="carto-title-inline-row">
                            <span
                              className="carto-fig-chip"
                              style={{
                                background: borderColor,
                                color: paperBg === '#FFFFFF' ? '#FFFFFF' : paperBg,
                              }}
                            >
                              Fig. 1
                            </span>
                            <span
                              style={{
                                fontFamily: activeFontCss,
                                fontSize: Math.max(11, titleSize - 2),
                                fontWeight: 700,
                                color: textColor,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {seriesTitle ?? mapTitle}
                            </span>
                          </div>
                        ) : (
                          <>
                            <div
                              style={{
                                fontFamily: activeFontCss,
                                fontSize: pt(titleSize),
                                fontWeight: 700,
                                lineHeight: 1.2,
                                color: titleStyle === 'dark_banner' ? '#F8FAFC' : textColor,
                                textAlign: titleStyle === 'editorial_left' ? 'left' : 'center',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {seriesTitle ?? mapTitle}
                            </div>
                            {mapSubtitle.trim() && (
                              <div
                                style={{
                                  fontFamily: activeFontCss,
                                  fontSize: Math.max(8.5, Math.round(pt(titleSize) * 0.56)),
                                  lineHeight: 1.3,
                                  color: titleStyle === 'dark_banner' ? '#CBD5E1' : '#475569',
                                  textAlign: titleStyle === 'editorial_left' ? 'left' : 'center',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {mapSubtitle}
                              </div>
                            )}
                          </>
                        )}
                        {selectedEl === 'title' && renderResizeHandles('title', titleSize)}
                      </div>
                    )}

                    {/* Native Frameless North Arrow (12 styles, freely movable & 4-corner resizable!) */}
                    {showNorth && (
                      <div
                        className={`carto-drag-item carto-north-box frame-${northFrame} ${northFrame === 'none' ? 'carto-native-halo' : ''} ${selectedEl === 'north' ? 'carto-el-selected' : ''}`}
                        {...decorProps('north', decor['north'])}
                        style={{
                          ...decorStyle(decor['north']),
                          left: `${northPos.xPct}%`,
                          top: `${northPos.yPct}%`,
                          borderColor: northFrame === 'none' ? 'transparent' : borderColor,
                          borderWidth: northFrame === 'none' ? 0 : Math.max(1, innerBorderWidth),
                          color: textColor,
                          background:
                            northFrame === 'none' || northBgOpacity <= 0.01
                              ? 'transparent'
                              : `rgba(255,255,255,${northBgOpacity})`,
                        }}
                        onMouseDown={(e) => startDragElement('north', northPos, e)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEl('north');
                        }}
                        title={
                          isZh
                            ? '拖拽移动指北针 · 拖四角自由放大/缩小'
                            : 'Drag to move · Drag corners to resize'
                        }
                      >
                        <div
                          data-north-rotation={northRotation}
                          style={{
                            transform: `rotate(${northRotation}deg)`,
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                          }}
                        >
                          <span
                            className="carto-north-n"
                            style={{ fontSize: journal?pt(bodySize):Math.max(9, Math.round(northSize * 0.4)) }}
                          >
                            N
                          </span>
                          {renderNorthArrowSvg(northStyle, northSize, decor.north?.line || borderColor)}
                        </div>
                        {selectedEl === 'north' && renderResizeHandles('north', northSize)}
                      </div>
                    )}

                    {/* Native Frameless Scale Bar (9 styles, freely movable & 4-corner resizable!) */}
                    {showScale && (
                      <div
                        className={`carto-drag-item carto-scale-box frame-${scaleFrame} ${scaleFrame === 'none' ? 'carto-native-halo' : ''} ${selectedEl === 'scale' ? 'carto-el-selected' : ''}`}
                        {...decorProps('scale', decor['scale'])}
                        style={{
                          ...decorStyle(decor['scale']),
                          left: `${scalePos.xPct === 76 ? (sidebar ? Math.min(76, 100 - ((scaleInfo.px + 60) * 25) / effectivePaper.widthMm) : 12) : scalePos.xPct}%`,
                          top: `${scalePos.yPct === 78 && (showStatChart || visibleLayers.length > 3) ? 89 : scalePos.yPct}%`,
                          borderColor: scaleFrame === 'none' ? 'transparent' : borderColor,
                          borderWidth: scaleFrame === 'none' ? 0 : Math.max(1, innerBorderWidth),
                          color: textColor,
                          background:
                            scaleFrame === 'none' || scaleBgOpacity <= 0.01
                              ? 'transparent'
                              : `rgba(255,255,255,${scaleBgOpacity})`,
                        }}
                        onMouseDown={(e) => startDragElement('scale', scalePos, e)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEl('scale');
                        }}
                        title={
                          isZh
                            ? '拖拽移动比例尺 · 拖四角自由放大/缩小'
                            : 'Drag to move · Drag corners to resize'
                        }
                      >
                        {renderScaleBarSvg({
                          style: scaleStyle,
                          px: scaleInfo.px,
                          halfLabel: scaleInfo.halfLabel,
                          label: scaleInfo.label,
                          color: decor.scale?.line || borderColor,
                          textColor,
                          fontCss: activeFontCss,
                          fontSize:
                            decor.scale?.size ??
                            journal?pt(bodySize):Math.max(8, Number(((pt(bodySize) - 1.5) * scaleScale).toFixed(1))),
                          labelPos: scaleLabelPos,
                          showNumeric: showNumericScale,
                          nominalScale: scaleInfo.nominalScale,
                        })}
                        {selectedEl === 'scale' && renderResizeHandles('scale', scaleScale)}
                      </div>
                    )}

                    {bar.show && barSource && (
                      <div
                        {...decorProps('bar', decor.bar)}
                        className={
                          'carto-drag-item carto-color-key ' +
                          (selectedEl === 'bar' ? 'carto-el-selected' : '')
                        }
                        style={{
                          left: bar.xPct + '%',
                          top: bar.yPct + '%',
                          color: textColor,
                          fontFamily: activeFontCss,
                          fontSize: pt(bodySize),
                          ...decorStyle(decor.bar),
                        }}
                        onMouseDown={(e) => startDragElement('bar', bar, e)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEl('bar');
                        }}
                      >
                        <BarArtwork config={bar} source={barSource} />
                      </div>
                    )}
                    {/* Native Frameless Legend (6 styles, freely movable & 4-corner resizable!) */}
                    {showLegend && visibleLayers.length > 0 && (
                      <div
                        className={`carto-drag-item carto-legend-box style-${legendStyle} ${legendStyle === 'minimal_clean' && legendBgOpacity <= 0.01 ? 'carto-native-halo' : ''} ${selectedEl === 'legend' ? 'carto-el-selected' : ''}`}
                        {...decorProps('legend', decor['legend'])}
                        style={{
                          ...decorStyle(decor['legend']),
                          ...(legendBox?{width:legendBox.w,minHeight:legendBox.h,maxWidth:'none'}:compactJournal?{width:'94%',maxWidth:'94%'}:journal?{width:'21%'}:{}),
                          display:'flex',flexDirection:'column',
                          left: `${legendPos.xPct}%`,
                          top: `${legendPos.yPct}%`,
                          borderColor:
                            legendStyle === 'minimal_clean'
                              ? 'transparent'
                              : legendStyle === 'dark_glass'
                                ? 'rgba(56,189,248,0.45)'
                                : borderColor,
                          borderWidth: legendStyle === 'minimal_clean' ? 0 : Math.max(1, innerBorderWidth),
                          color: legendStyle === 'dark_glass' ? '#F1F5F9' : textColor,
                          fontFamily: activeFontCss,
                          background:
                            legendStyle === 'dark_glass'
                              ? `rgba(15,23,42,${Math.max(0.68, legendBgOpacity)})`
                              : legendBgOpacity <= 0.01
                                ? 'transparent'
                                : `rgba(255,255,255,${legendBgOpacity})`,
                        }}
                        onMouseDown={(e) => startDragElement('legend', legendPos, e)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEl('legend');chooseLegendTarget('');
                        }}
                        title={
                          isZh
                            ? '拖边调整图例框 · 单击文字设置样式 · 双击修改内容'
                            : 'Drag to move · Drag corners to resize'
                        }
                      >
                        <div className="legend-content" style={{zoom:legendScale} as React.CSSProperties}>
                          <div
                            className="carto-legend-head"
                            style={{
                              fontSize: pt(bodySize) * 1.16,
                              borderBottomColor:
                                legendStyle === 'dark_glass' ? 'rgba(148,163,184,0.35)' : undefined,
                            }}
                          >
                            {legendText('heading',legendTitle,true)}
                          </div>
                          {visibleLayers.length === 0 ? (
                            <div
                              className="carto-legend-empty"
                              style={{ color: legendStyle === 'dark_glass' ? '#94A3B8' : undefined }}
                            >
                              {isZh ? '拖入或加载图层后自动同步' : 'Auto-synced with layers'}
                            </div>
                          ) : (
                            <div
                              className={`carto-legend-grid ${legendStyle === 'horizontal_bar' ? 'horizontal' : ''}`}
                              style={
                                legendStyle === 'horizontal_bar'
                                  ? undefined
                                  : compactJournal&&!legendBox&&legendCols>1?{display:'block',columnCount:legendCols,columnGap:8}
                                  : { gridTemplateColumns: `repeat(${legendCols}, minmax(0, 1fr))` }
                              }
                            >
                              {visibleLayers.map((lyr) => {
                                const grad = lyr.layerType === 'vector' ? computeGraduatedBreaks(lyr) : null;
                                const unique = lyr.layerType === 'vector' ? computeUniqueBreaks(lyr) : null;
                                                                  const entry=(type:string,...values:unknown[])=>JSON.stringify([lyr.id,lyr.style.field,lyr.style.rasterBand,type,...values]);
                                  const swatchCls = `legend-swatch shape-${legendSwatchShape}`;
                                return (
                                  <div key={lyr.id} className="carto-legend-entry">
                                    {(grad || unique || lyr.raster) && (
                                      <div
                                        className="carto-legend-item-name"
                                        style={{ fontSize: pt(bodySize) }}
                                      >
                                        {legendText(lyr.id,lyr.name)}
                                      </div>
                                    )}
                                    {lyr.layerType === 'raster' && lyr.raster ? (
                                      lyr.raster.stats.renderMode === 'categorical' ? (
                                        <div className="legend-classes">
                                          {lyr.raster.stats.legend.map((st, i) => (
                                            <div key={i} className="paper-legend-row">
                                              <span className={swatchCls} style={{ background: st.color }} />
                                              {legendText(entry('category',st.value),st.label || String(st.value))}
                                            </div>
                                          ))}
                                        </div>
                                      ) : lyr.raster.stats.renderMode === 'rgb' ||
                                        !lyr.raster.stats.legend.length ? null : (
                                        <div>
                                          <div
                                            className="legend-bar"
                                            style={{
                                              background:
                                                'linear-gradient(90deg,' +
                                                lyr.raster.stats.legend.map((st) => st.color).join(',') +
                                                ')',
                                            }}
                                          />
                                          <div className="paper-legend-range">
                                            {legendText(entry('min',lyr.raster.stats.legend[0].value),String(lyr.raster.stats.legend[0].value))}
                                            {legendText(entry('max',lyr.raster.stats.legend.at(-1)?.value),String(lyr.raster.stats.legend.at(-1)?.value))}
                                          </div>
                                        </div>
                                      )
                                    ) : grad ? (
                                      <div className="legend-classes">
                                        {grad.breaks.map((b, bi) => (
                                          <div key={bi} className="paper-legend-row">
                                            <span className={swatchCls} style={{ background: b.color }} />
                                            {legendText(entry('range',b.min,b.max),b.min+'–'+b.max)}
                                          </div>
                                        ))}
                                      </div>
                                    ) : unique ? (
                                      <div className="legend-classes">
                                        {unique.breaks.map((b) => (
                                          <div key={b.value} className="paper-legend-row">
                                            <span className={swatchCls} style={{ background: b.color }} />
                                            {legendText(entry('unique',b.value),b.label)}
                                          </div>
                                        ))}
                                      </div>
                                    ) : (
                                      <div className="paper-legend-row" style={{ fontSize: pt(bodySize) }}>
                                        <span className={swatchCls} style={{ background: lyr.style.color }} />
                                        {legendText(lyr.id,lyr.name)}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                        {selectedEl === 'legend' && renderResizeHandles('legend', legendScale)}
                      </div>
                    )}

                    {/* Inset Overview Map (6 styles, freely movable & 4-corner resizable!) */}
                    {showInset && (
                      <div
                        className={`carto-drag-item carto-inset-box inset-style-${insetStyle} ${selectedEl === 'inset' ? 'carto-el-selected' : ''}`}
                        {...decorProps('inset', decor['inset'])}
                        style={{
                          ...decorStyle(decor['inset']),
                          left: `${insetPos.xPct === 79 && !sidebar ? 12 : insetPos.xPct}%`,
                          top: `${insetPos.yPct}%`,
                          width: insetSize,
                          height: Math.round(insetSize * 0.78),
                          borderColor: insetStyle === 'dark_radar' ? '#38BDF8' : borderColor,
                          borderWidth: Math.max(1.2, innerBorderWidth),
                        }}
                        onMouseDown={(e) => startDragElement('inset', insetPos, e)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEl('inset');
                        }}
                        title={
                          isZh
                            ? '拖拽移动定位图 · 拖四角自由放大/缩小'
                            : 'Drag to move · Drag corners to resize'
                        }
                      >
                        {renderInsetOverviewSvg({
                          style: insetStyle,
                          liveCenter,
                          accentColor: insetAccentColor,
                          textColor,
                          borderColor,
                          insetLabel,
                          fontCss: activeFontCss,
                        })}
                        {selectedEl === 'inset' && renderResizeHandles('inset', insetSize)}
                      </div>
                    )}

                    {/* Embedded Statistical Inset Chart (frameless, freely movable & 4-corner resizable!) */}
                    {showStatChart && (
                      <div
                        className={`carto-drag-item carto-scale-box frame-${statChartFrame} ${statChartFrame === 'none' ? 'carto-native-halo' : ''} ${selectedEl === 'chart' ? 'carto-el-selected' : ''}`}
                        {...decorProps('chart', decor['chart'])}
                        style={{
                          ...decorStyle(decor['chart']),
                          left: `${statChartPos.xPct === 76 && !sidebar ? 48 : statChartPos.xPct}%`,
                          top: `${statChartPos.yPct}%`,
                          borderColor: statChartFrame === 'none' ? 'transparent' : borderColor,
                          borderWidth: statChartFrame === 'none' ? 0 : Math.max(1, innerBorderWidth),
                          background: statChartFrame === 'none' ? 'transparent' : 'rgba(255,255,255,0.92)',
                        }}
                        onMouseDown={(e) => startDragElement('chart', statChartPos, e)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEl('chart');
                        }}
                        title={
                          isZh
                            ? '拖拽移动统计小图 · 拖四角自由放大/缩小'
                            : 'Drag to move · Drag corners to resize'
                        }
                      >
                        {renderEmbeddedStatChartSvg({
                          data: shares,
                          notice: chartNotice,
                          title: statChartTitle,
                          accentColor: '#0EA5E9',
                          textColor,
                          borderColor,
                          fontCss: activeFontCss,
                          width: statChartSize,
                          height: Math.round(statChartSize * 0.68),
                        })}
                        {selectedEl === 'chart' && renderResizeHandles('chart', statChartSize)}
                      </div>
                    )}

                    {/* Native Frameless Text Annotations (freely movable, 4-corner resizable, double-click to edit!) */}
                    {annotations.map((anno) => {
                      const isAnnoSel = selectedEl === `anno:${anno.id}`;
                      if(anno.picture){
                        const pic=anno.picture;
                        return <div key={anno.id} className={'carto-drag-item carto-render'+(isAnnoSel?' carto-el-selected':'')}
                          style={{left:anno.xPct+'%',top:anno.yPct+'%',width:pic.width,height:pic.height}}
                          onMouseDown={e=>startDragElement('anno',{xPct:anno.xPct,yPct:anno.yPct},e,anno.id)}
                          onClick={e=>{e.stopPropagation();setSelectedEl(('anno:'+anno.id) as SelectedElementId);setFormatOpen(true)}}>
                          <div style={{width:'100%',height:'100%',opacity:pic.opacity/100}}>
                            <img data-render="" draggable={false} style={{width:'100%',height:'100%',display:'block'}} alt={anno.text} src={pic.src}/>
                          </div>
                          {isAnnoSel&&renderResizeHandles('anno',pic.width,anno.id)}
                        </div>;
                      }
                      return (
                        <div
                          key={anno.id}
                          className={`carto-drag-item carto-anno-box ${anno.hasBg ? 'has-bg' : 'carto-native-halo'} ${isAnnoSel ? 'carto-el-selected' : ''}`}
                          {...decorProps('anno:' + anno.id, decor['anno:' + anno.id])}
                          style={{
                            ...decorStyle(decor['anno:' + anno.id]),
                            left: `${anno.xPct}%`,
                            top: `${anno.yPct}%`,
                            fontFamily: activeFontCss,
                            fontSize: anno.fontSize,
                            fontWeight: anno.bold ? 700 : 400,
                            color: anno.color,
                          }}
                          onMouseDown={(e) =>
                            startDragElement('anno', { xPct: anno.xPct, yPct: anno.yPct }, e, anno.id)
                          }
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setSelectedEl(`anno:${anno.id}`);
                            setEditingInline(`anno:${anno.id}`);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEl(`anno:${anno.id}`);
                          }}
                          title={
                            isZh
                              ? '拖拽移动 · 拖四角自由缩放字号 · 双击直接编辑文字'
                              : 'Drag to move · Drag corners to resize · Double-click to edit'
                          }
                        >
                          {editingInline === `anno:${anno.id}` ? (
                            <input
                              autoFocus
                              className="carto-inline-edit-input"
                              style={{
                                fontFamily: activeFontCss,
                                fontSize: anno.fontSize,
                                fontWeight: anno.bold ? 700 : 400,
                                color: anno.color,
                              }}
                              value={anno.text}
                              onMouseDown={(e) => e.stopPropagation()}
                              onChange={(e) => updateAnnotation(anno.id, { text: e.target.value })}
                              onBlur={() => setEditingInline(null)}
                              onKeyDown={(e) => e.key === 'Enter' && setEditingInline(null)}
                            />
                          ) : (
                            anno.text
                          )}
                          {isAnnoSel && renderResizeHandles('anno', anno.fontSize, anno.id)}
                        </div>
                      );
                    })}

                    {/* Movable & Resizable Footer Credits */}
                    {showFooter && (
                      <div
                        className={`carto-drag-item carto-footer-float ${selectedEl === 'footer' ? 'carto-el-selected' : ''}`}
                        {...decorProps('footer', decor['footer'])}
                        style={{
                          ...decorStyle(decor['footer']),
                          left: `${footerPos.xPct}%`,
                          top: `${footerPos.yPct}%`,
                          transform: 'translate(-50%, -50%)',
                          fontFamily: activeFontCss,
                          fontSize: pt(footerSize),
                        }}
                        onMouseDown={(e) => startDragElement('footer', footerPos, e)}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setSelectedEl('footer');
                          setEditingInline('footer');
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEl('footer');
                        }}
                        title={
                          isZh
                            ? '拖拽移动页脚 · 拖四角缩放字号 · 双击编辑文字'
                            : 'Drag to move · Drag corners to resize · Double-click to edit'
                        }
                      >
                        {editingInline === 'footer' ? (
                          <input
                            autoFocus
                            className="carto-inline-edit-input"
                            style={{
                              fontFamily: activeFontCss,
                              fontSize: pt(footerSize),
                              color: '#64748B',
                              minWidth: 220,
                            }}
                            value={crsNote}
                            onMouseDown={(e) => e.stopPropagation()}
                            onChange={(e) => setCrsNote(e.target.value)}
                            onBlur={() => setEditingInline(null)}
                            onKeyDown={(e) => e.key === 'Enter' && setEditingInline(null)}
                          />
                        ) : (
                          <span>{crsNote}</span>
                        )}
                        {selectedEl === 'footer' && renderResizeHandles('footer', footerSize)}
                      </div>
                    )}

                    {liveResizeBadge && <div className="carto-resize-badge">{liveResizeBadge}</div>}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {seriesStatus && (
            <div className="cs-progress" role="status">
              {seriesStatus}
              <button
                className="carto-tool-chip"
                onClick={() => {
                  stopSeries.current = true;
                }}
              >
                取消导出
              </button>
            </div>
          )}
          {/* Full-Canvas Drag-and-Drop Overlay */}
          {canvasDragOver && (
            <div className="carto-drop-overlay">
              <Upload size={32} color="#38BDF8" />
              <div style={{ fontSize: 14, fontWeight: 700, color: '#F8FAFC' }}>
                {isZh ? '释放数据即可直接加载至制图画布' : 'Drop spatial data onto layout canvas'}
              </div>
              <div style={{ fontSize: 11.5, color: '#CBD5E1' }}>
                {isZh
                  ? '支持 SHP / GeoJSON / GeoTIFF / GPKG / CSV / Excel / ZIP 及左侧数据目录拖拽'
                  : 'Supports SHP, GeoJSON, GeoTIFF, GPKG, CSV, ZIP & Catalog items'}
              </div>
            </div>
          )}

          {/* Bottom Mini Layout Status Bar */}
          <div className="carto-bottom-bar">
            <PaperViewButtons paper={sheetPx} zh={isZh} />
            <span className="carto-stat-pill carto-artboard-meta">
              {standalone
                ? framePlan.frames.find((f) => f.id === framePlan.scaleId)?.name
                : isZh
                  ? '比例尺'
                  : 'Scale'}{' '}
              {scaleInfo.nominalScale}
            </span>
            <button
              className="carto-stat-pill carto-paper-info"
              onClick={() => setSelectedEl('page')}
              title={isZh ? paperSpec.labelZh : paperSpec.labelEn}
            >
              {effectivePaper.widthMm} × {effectivePaper.heightMm} mm · {exportDpi} DPI
            </button>
            <span className="carto-stat-pill">EPSG:3857</span>
            {cursorMm && (
              <span className="carto-stat-pill mono">
                {cursorMm.x.toFixed(1)}, {cursorMm.y.toFixed(1)} mm
              </span>
            )}
            <div style={{ flex: 1 }} />
            <span className="carto-hint-inline">
              {mapActivated
                ? isZh
                  ? '地图框激活中 · 按 Esc 退出'
                  : 'Map Active · Esc to finish'
                : isZh
                  ? '拖边拉伸 · Shift 拖角等比缩放 · 双击文字编辑'
                  : 'Drag to move · Drag corners to resize · Double-click text/map'}
            </span>
          </div>
        </section>

        {/* Right Pane: Context-Sensitive Studio Format Inspector */}
        {formatOpen && (
          <aside className="carto-format-pane">
            <div className="carto-pane-head">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <SlidersHorizontal size={12} color="#38BDF8" />
                <span>
                  {selectedEl === 'bar' && '颜色条'}
                  {selectedEl === 'series' && '地图系列与书签'}
                  {selectedEl === 'page' && (isZh ? '属性：布局页面' : 'Layout Page')}
                  {selectedEl === 'mapFrame' &&
                    (isZh ? (freeLayout ? '属性：地图框' : '属性：联动地图框') : 'Map Frame')}
                  {selectedEl === 'graticule' && (isZh ? '属性：经纬网与图廓' : 'Graticule & Frame')}
                  {selectedEl === 'north' && (isZh ? '属性：指北针图库' : 'North Arrow')}
                  {selectedEl === 'scale' && (isZh ? '属性：比例尺图库' : 'Scale Bar')}
                  {selectedEl === 'legend' && (isZh ? '属性：图例样式' : 'Legend')}
                  {selectedEl === 'inset' && (isZh ? '属性：经纬定位图' : 'Inset Overview')}
                  {selectedEl === 'chart' && (isZh ? '属性：嵌入统计小图' : 'Inset Stat Chart')}
                  {(selectedEl === 'title' || selectedEl === 'footer') &&
                    (isZh ? '属性：标题与注记' : 'Title & Credits')}
                  {selectedEl.startsWith('layer:') && (isZh ? '属性：图层符号' : 'Layer Style')}
                  {selectedEl.startsWith('anno:') && (activeAnnotation?.picture?'Blender 渲染图':isZh ? '属性：文字标注' : 'Annotation')}
                </span>
              </span>
              <button type="button" className="carto-eye-btn" onClick={() => setFormatOpen(false)}>
                <PanelRightClose size={12} />
              </button>
            </div>

            <div className="carto-format-body" key={selectedEl}>
              {selectedEl === 'series' && (
                <SeriesPanel
                  bookmarks={bookmarks}
                  set={setBookmarks}
                  frame={freeLayout ? frames.frame.name : '主图'}
                  layers={layers}
                  get={targetMap}
                  run={runSeries}
                  busy={exporting}
                />
              )}
              {selectedEl === 'bar' && <BarControls config={bar} set={setBar} sources={colorSources} />}
              {selectedEl==='legend'&& <>
               <div className="carto-prop-card">
                 <small>单击设置单条文字样式，双击改内容。拖动边中点调整图例框。</small>
                 {legendBox&&<button className="carto-full-btn" onClick={()=>setLegendBox(null)}>恢复图例自动尺寸</button>}
                 {removedLabels.length>0&&<button className="carto-mini-btn" onClick={()=>setRemovedLabels([])}>恢复已删除的图例文字</button>}
                 {legendTarget&&<>
                   <button className="carto-full-btn" onClick={()=>chooseLegendTarget('')}>返回整组图例</button>
                   <ElementFormat key={legendTarget} title="图例文字" line={false} value={decor[legendTarget]||{}}
                     defaults={{ink:textColor,size:pt(bodySize)*(legendTarget==='legend:heading'?1.16:1),bold:legendTarget==='legend:heading',...decor.legend}}
                     set={style=>setDecor(old=>({...old,[legendTarget]:style}))}/>
                 </>}
               </div>
              </>}
              {!activeAnnotation?.picture&&!(selectedEl==='legend'&&legendTarget)&&<DecorControls
                id={selectedEl}
                style={decor[selectedEl]}
                defaults={{
                  ink: activeAnnotation?.color || textColor,
                  line: borderColor,
                  bold: activeAnnotation?.bold ?? selectedEl === 'title',
                  size:
                    Math.round(
                      10 *
                        (activeAnnotation?.fontSize ??
                          (selectedEl === 'title'
                            ? pt(titleSize)
                            : selectedEl === 'footer'
                              ? pt(footerSize)
                              : selectedEl === 'north'
                                ? journal?pt(bodySize):Math.max(9, Math.round(northSize * 0.4))
                                : pt(bodySize))),
                    ) / 10,
                  weight: ['title', 'footer'].includes(selectedEl) || activeAnnotation ? 0 : 1,
                }}
                set={(value) => setDecor((old) => ({ ...old, [selectedEl]: value }))}
              />}
              {selectedEl === 'page' && (
                <>
                  <div className="carto-prop-card">
                    <div className="carto-prop-title">
                      {isZh ? '一键期刊排版主题' : 'Journal Theme Presets'}
                    </div>
                    <div className="carto-style-grid cols-2">
                      {JOURNAL_THEME_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={`carto-style-card ${activeThemeId === preset.id ? 'active' : ''}`}
                          onClick={() => applyJournalTheme(preset)}
                        >
                          <strong>{preset.journal}</strong>
                          <span>{isZh?preset.labelZh:preset.labelEn} · {preset.width} mm</span>
                          <small>Arial {preset.size} pt · {preset.dpi} dpi</small>
                        </button>
                      ))}
                    </div>
                    {journal ? <div className="journal-note">
                      <b>{journal.journal} · {journal.labelZh}</b>
                      <div>{journal.guidance}</div>
                      <div>建议版式采用白底、黑字，图高 {journal.height} mm，图框约 0.2 mm。请复核自定义标注与源图分辨率。</div>
                      {(effectivePaper.widthMm!==journal.width || bodySize!==journal.size || fontPair!==journal.fontPair || exportDpi!==journal.dpi)&&<strong>已调整模板参数，请按指南复核。</strong>}
                      <a href={journal.source} target="_blank" rel="noreferrer">查阅期刊制图指南 ↗</a>
                    </div>:<small className="journal-note">选择模板将调整纸张、字体、图例与导出分辨率，并隐藏页眉和页脚。可撤销。</small>}
                  </div>
                  <div className="carto-prop-card">
                    <StudyLayouts apply={applyStudy}/>
                  </div>
                  <div className="carto-prop-card">
                    <label className="carto-field">
                      <span>{isZh ? '全局期刊字体组合' : 'Journal Font Pair'}</span>
                      <select
                        className="carto-input"
                        value={fontPair}
                        onChange={(e) => setFontPair(e.target.value as FontPairId)}
                      >
                        {(Object.entries(FONT_PAIRS) as Array<[FontPairId, { label: string }]>).map(
                          ([k, v]) => (
                            <option key={k} value={k}>
                              {v.label}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <div className="carto-field-row">
                      <label className="carto-field">
                        <span>{isZh ? '预览纸色' : 'Preview'}</span>
                        <input
                          type="color"
                          className="carto-color"
                          title="仅预览，导出固定白底" value={paperBg}
                          onChange={(e) => setPaperBg(e.target.value)}
                        />
                      </label>
                      <label className="carto-field">
                        <span>{isZh ? '文字' : 'Text'}</span>
                        <input
                          type="color"
                          className="carto-color"
                          value={textColor}
                          onChange={(e) => setTextColor(e.target.value)}
                        />
                      </label>
                      <label className="carto-field">
                        <span>{isZh ? '边框' : 'Border'}</span>
                        <input
                          type="color"
                          className="carto-color"
                          value={borderColor}
                          onChange={(e) => setBorderColor(e.target.value)}
                        />
                      </label>
                    </div>
                    <FontSizeField label={isZh?'正文字号':'Body size'} name="正文字号" value={bodySize} set={setBodySize}/>
                  </div>
                  {savedTemplates.length > 0 && (
                    <div className="carto-prop-card">
                      <div className="carto-prop-title">
                        {isZh
                          ? `已保存排版模板 (${savedTemplates.length})`
                          : `Saved Templates (${savedTemplates.length})`}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        {savedTemplates.map((tpl) => (
                          <div key={tpl.id} className="rs-sample-item">
                            <button
                              type="button"
                              className="rs-link-btn"
                              onClick={() => applyLayoutConfig(tpl.config, tpl.name)}
                            >
                              {tpl.name} <small style={{ opacity: 0.6 }}>({tpl.savedAt})</small>
                            </button>
                            <button
                              type="button"
                              className="carto-eye-btn danger"
                              onClick={() => {
                                const next = savedTemplates.filter((x) => x.id !== tpl.id);
                                setSavedTemplates(next);
                                try {
                                  localStorage.setItem(CARTO_TEMPLATES_STORAGE_KEY, JSON.stringify(next));
                                } catch {}
                              }}
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <button type="button" className="carto-full-btn" onClick={handleSaveTemplate}>
                    <BookmarkPlus size={12} />
                    <span>{isZh ? '保存当前版式为复刻模板' : 'Save Current Layout Template'}</span>
                  </button>
                  <button
                    type="button"
                    className="carto-full-btn"
                    onClick={() => applyJournalTheme(journal||JOURNAL_THEME_PRESETS[1])}
                  >
                    <RotateCcw size={12} />
                    <span>{isZh ? '重新应用期刊模板' : 'Reset Default SCI Layout'}</span>
                  </button>
                </>
              )}

              {selectedEl === 'mapFrame' && (
                <>
                  {focusMain && freeLayout && <div className="carto-prop-card">{gridControls}
                    <button className="carto-full-btn" onClick={()=>setSelectedEl('graticule')}>经纬网与图廓设置</button></div>}
                  {freeLayout ? (
                    <FrameInspector frames={frames} layers={layers} fit={fitToVisibleLayers} />
                  ) : (
                    frameTools()
                  )}
                  <div className="carto-prop-card">
                    <label className="carto-field">
                      <span>{isZh ? '地图底图' : 'Basemap'}</span>
                      <select
                        className="carto-input"
                        value={basemap}
                        onChange={(e) => setBasemap(e.target.value as BasemapId | 'none')}
                      >
                        {CARTO_BASEMAPS.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '地图框排列' : 'Multi-Panel Subplots'}</span>
                      <div className="carto-seg-row">
                        {(['1x1', '1x2', '2x1', '2x2'] as SubplotMode[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            className={subplotMode === m ? 'active' : ''}
                            title={m === '1x1' ? '返回独立地图框' : '使用联动视角，保留独立地图框设置'}
                            onClick={() => selectArrangement(m)}
                          >
                            {m === '1x1' && framePlan.frames.length > 1
                              ? '独立 ' + framePlan.frames.length
                              : m}
                          </button>
                        ))}
                      </div>
                    </label>
                    {subplotMode !== '1x1' && (
                      <div className="carto-field">
                        <span>
                          {isZh
                            ? '各子图角标 & 独立图层绑定（联动视角）'
                            : 'Subplot Labels & Independent Layer Binding'}
                        </span>
                        {subplotCells.map((idx) => {
                          const visibleIds = layers.filter((l) => l.visible).map((l) => l.id);
                          const count = subplotMode === '2x2' ? 4 : 2;
                          const bound =
                            subplotLayerMap[idx] !== undefined
                              ? subplotLayerMap[idx]
                              : visibleIds.length >= count
                                ? [visibleIds[idx]]
                                : visibleIds;
                          return (
                            <div key={idx} className="carto-subplot-bind-box">
                              <input
                                className="carto-input"
                                style={{ marginBottom: 4 }}
                                value={subplotLabels[idx] || ''}
                                onChange={(e) =>
                                  setSubplotLabels((prev) => {
                                    const next = [...prev];
                                    next[idx] = e.target.value;
                                    return next;
                                  })
                                }
                              />
                              {layers.length > 0 && (
                                <div className="carto-subplot-layer-chips">
                                  {layers.map((lyr) => {
                                    const on = bound.includes(lyr.id);
                                    return (
                                      <button
                                        key={lyr.id}
                                        type="button"
                                        className={`carto-mini-chip ${on ? 'active' : ''}`}
                                        onClick={() => togglePanelLayerBinding(idx, lyr.id)}
                                      >
                                        {lyr.name.slice(0, 14)}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  {!freeLayout && (
                    <>
                      <button
                        type="button"
                        className="carto-full-btn"
                        onClick={() => frames.pick(frames.frame.id, !mapActivated)}
                      >
                        {mapActivated ? <Lock size={12} /> : <Unlock size={12} />}
                        <span>
                          {mapActivated
                            ? isZh
                              ? '完成漫游'
                              : 'Lock Extent'
                            : isZh
                              ? '激活地图框漫游缩放'
                              : 'Activate Map Frame'}
                        </span>
                      </button>
                      <button type="button" className="carto-full-btn" onClick={fitToVisibleLayers}>
                        <Maximize2 size={12} />
                        <span>{isZh ? '居中缩放至可见图层' : 'Zoom to Visible Layers'}</span>
                      </button>
                    </>
                  )}
                </>
              )}

              {selectedEl === 'graticule' && (
                <>
                  {gridControls}
                  <div className="carto-prop-card">
                    <ElementFormat text title="坐标标注" line={false} leading={false} defaults={{ink:textColor,size:pt(bodySize),bold:true}} value={decor.graticule||{}} set={v=>setDecor(old=>({...old,graticule:v}))}/>
                  </div>
                  <div className="carto-prop-card">
                    <div className="carto-prop-title">格网线与标注</div>
                    <div className="grid-appearance">
                      <label>格网样式<select value={graticuleStyle==='cross_markers'?'cross':gridLook.line} onChange={e=>{
                        if(graticuleStyle==='cross_markers')setGraticuleStyle('single_minimal');
                        setGridLook({...gridLook,line:e.target.value});toggleLines(true);
                      }}>{[['solid','实线'],['dashed','虚线'],['dotted','点线'],['dashdot','点划线'],['cross','十字交点'],['point','圆点交点']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
                      <label>格网颜色<input type="color" value={gridLook.ink||borderColor} onChange={e=>setGridLook({...gridLook,ink:e.target.value})}/></label>
                      {([['width','线宽',0.1,10,0.1],['offset','标注偏移',0,40,1],['lonStep','经度间隔 °',0,360,0.01],['latStep','纬度间隔 °',0,180,0.01]] as const).map(([k,label,min,max,step])=>
                        <label key={k}>{label}<input key={gridLook[k]} type="number" defaultValue={gridLook[k]} min={min} max={max} step={step}
                          onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}
                          onBlur={e=>{const val=Math.max(min,Math.min(max,+e.currentTarget.value||0));e.currentTarget.value=String(val);setGridLook(o=>({...o,[k]:val}))}}/></label>)}
                      <label>标注精度<select value={gridLook.precision} onChange={e=>setGridLook({...gridLook,precision:+e.target.value})}>
                        {[-1,0,1,2,3,4,5,6,7,8].map(n=><option key={n} value={n}>{n<0?'自动':n+' 位小数度精度'}</option>)}</select></label>
                      <label>纬度竖排<input type="checkbox" checked={gridLook.vertical} onChange={e=>setGridLook({...gridLook,vertical:e.target.checked})}/></label>
                      <label>边框刻度<input type="checkbox" checked={gridLook.ticks||graticuleStyle==='outer_ticks_only'} onChange={e=>{if(!e.target.checked&&graticuleStyle==='outer_ticks_only')setGraticuleStyle('single_minimal');setGridLook({...gridLook,ticks:e.target.checked})}}/></label>
                    </div>
                    <small>间隔 0 表示自动。{(!graticule.lonTicks.length||!graticule.latTicks.length)&&'当前间隔没有刻度或超过 100 条，请调整。'}</small>
                  </div>
                  <div className="carto-prop-card">
                    <div className="carto-prop-title">
                      {isZh ? '图廓与经纬网样式 (7 种)' : 'Graticule Gallery (7)'}
                    </div>
                    <div className="carto-style-grid cols-2">
                      {GRATICULE_STYLES.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`carto-style-card ${graticuleStyle === opt.id ? 'active' : ''}`}
                          onClick={() => {
 setGraticuleStyle(opt.id);setGridLook(o=>({...o,line:'solid',ticks:false}));
 if(!['outer_ticks_only','no_frame'].includes(opt.id)){setShowGrid(true);toggleLines(true)}
 if(opt.id==='outer_ticks_only'){setShowGrid(true);setShowGridLines(false)}
 if(opt.id==='no_frame'){setShowGrid(false);setShowGridLines(false)}
 }}
                        >
                          {renderGraticuleThumbSvg(opt.id)}
                          <span>{isZh ? opt.labelZh : opt.labelEn}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="carto-prop-card">
                    <label className="carto-field">
                      <span>{isZh ? '坐标注记格式' : 'Coordinate Format'}</span>
                      <div className="carto-seg-row">
                        {(
                          [
                            ['dd', '十进制度'],
                            ['dms', '度分秒'],
                            ['dm','度分'],
                            ['signed','正负度'],
                            ['chinese','中文'],
                            ['plain', '纯数值'],
                          ] as Array<[CoordFormat, string]>
                        ).map(([fmt, lbl]) => (
                          <button
                            key={fmt}
                            type="button"
                            className={coordFormat === fmt ? 'active' : ''}
                            onClick={() => setCoordFormat(fmt)}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '刻度标注边位置' : 'Label Sides'}</span>
                      <div className="carto-seg-row">
                        {(
                          [
                            ['four','四边'],['tr','上右'],['br','下右'],
                            ['all', '上下左'],
                            ['tl', '上左'],
                            ['bl', '下左'],
                          ] as Array<[GraticuleSides, string]>
                        ).map(([s, lbl]) => (
                          <button
                            key={s}
                            type="button"
                            className={graticuleSides === s ? 'active' : ''}
                            onClick={() => setGraticuleSides(s)}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '经纬网密度' : 'Grid Density'}</span>
                      <div className="carto-seg-row">
                        {([3, 4, 5] as const).map((n) => (
                          <button
                            key={n}
                            type="button"
                            className={gridTicksCount === n ? 'active' : ''}
                            onClick={() => {setGridTicksCount(n);setGridLook({...gridLook,lonStep:0,latStep:0})}}
                          >
                            {n}×{n}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '外图廓线宽' : 'Outer Neatline'}</span>
                        <span className="carto-val-pill">{outerBorderWidth.toFixed(1)} px</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={0}
                        max={5}
                        step={0.2}
                        value={outerBorderWidth}
                        onChange={(e) => setOuterBorderWidth(Number(e.target.value))}
                      />
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '内图廓线宽' : 'Inner Neatline'}</span>
                        <span className="carto-val-pill">{innerBorderWidth.toFixed(1)} px</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={0}
                        max={3}
                        step={0.2}
                        value={innerBorderWidth}
                        onChange={(e) => setInnerBorderWidth(Number(e.target.value))}
                      />
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '网格线透明度' : 'Grid Opacity'}</span>
                        <span className="carto-val-pill">{Math.round(gridOpacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={0}
                        max={0.8}
                        step={0.04}
                        value={gridOpacity}
                        onChange={(e) => {setGridOpacity(+e.target.value);setShowGridLines(+e.target.value>0)}}
                      />
                    </label>
                  </div>
                </>
              )}

              {selectedEl === 'north' && (
                <>
                  <label className="carto-toggle-row">
                    <span>{isZh ? '显示指北针' : 'Show North Arrow'}</span>
                    <input
                      type="checkbox"
                      className="carto-switch"
                      checked={showNorth}
                      onChange={(e) => setShowNorth(e.target.checked)}
                    />
                  </label>
                  <div className="carto-prop-card">
                    <div className="carto-prop-title">
                      {isZh ? '指北针矢量图库 (12 种)' : 'North Arrow Gallery (12)'}
                    </div>
                    <div className="carto-style-grid cols-3">
                      {NORTH_STYLES.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`carto-style-card compact ${northStyle === opt.id ? 'active' : ''}`}
                          onClick={() => setNorthStyle(opt.id)}
                        >
                          {renderNorthArrowSvg(opt.id, 20, 'currentColor')}
                          <span>{isZh ? opt.labelZh : opt.labelEn}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="carto-prop-card">
                    <label className="carto-field">
                      <span>{isZh ? '外框样式' : 'Frame Style'}</span>
                      <div className="carto-seg-row">
                        {(
                          [
                            ['none', '无框透明'],
                            ['box', '经典细框'],
                            ['rounded', '圆角浮卡'],
                          ] as Array<[NorthFrameStyle, string]>
                        ).map(([st, lbl]) => (
                          <button
                            key={st}
                            type="button"
                            className={northFrame === st ? 'active' : ''}
                            onClick={() => {
                              setNorthFrame(st);
                              if (st === 'none') setNorthBgOpacity(0);
                              else if (northBgOpacity < 0.1) setNorthBgOpacity(0.92);
                            }}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '图标大小（也可直接拖四角缩放）' : 'Size'}</span>
                        <span className="carto-val-pill">{northSize} px</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={14}
                        max={120}
                        step={2}
                        value={northSize}
                        onChange={(e) => setNorthSize(Number(e.target.value))}
                      />
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '磁偏角旋转' : 'Rotation'}</span>
                        <span className="carto-val-pill">{northRotation}°</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={-45}
                        max={45}
                        step={1}
                        value={northRotation}
                        onChange={(e) => setNorthRotation(Number(e.target.value))}
                      />
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '底框不透明度' : 'Background'}</span>
                        <span className="carto-val-pill">{Math.round(northBgOpacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={0}
                        max={1}
                        step={0.05}
                        value={northBgOpacity}
                        onChange={(e) => setNorthBgOpacity(Number(e.target.value))}
                      />
                    </label>
                    <div className="carto-field-row">
                      <label className="carto-field">
                        <span>X (%)</span>
                        <input
                          type="number"
                          className="carto-input"
                          value={northPos.xPct}
                          onChange={(e) => setNorthPos((p) => ({ ...p, xPct: Number(e.target.value) }))}
                        />
                      </label>
                      <label className="carto-field">
                        <span>Y (%)</span>
                        <input
                          type="number"
                          className="carto-input"
                          value={northPos.yPct}
                          onChange={(e) => setNorthPos((p) => ({ ...p, yPct: Number(e.target.value) }))}
                        />
                      </label>
                    </div>
                  </div>
                </>
              )}

              {selectedEl === 'scale' && (
                <>
                  {freeLayout && <FramePicker frames={frames} kind="scaleId" />}
                  <label className="carto-toggle-row">
                    <span>{isZh ? '显示比例尺' : 'Show Scale Bar'}</span>
                    <input
                      type="checkbox"
                      className="carto-switch"
                      checked={showScale}
                      onChange={(e) => setShowScale(e.target.checked)}
                    />
                  </label>
                  <div className="carto-prop-card">
                    <div className="carto-prop-title">
                      {isZh ? '比例尺样式图库 (9 种)' : 'Scale Bar Gallery (9)'}
                    </div>
                    <div className="carto-style-grid cols-2">
                      {SCALE_STYLES.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`carto-style-card ${scaleStyle === opt.id ? 'active' : ''}`}
                          onClick={() => setScaleStyle(opt.id)}
                        >
                          {renderScaleBarSvg({
                            style: opt.id,
                            px: 64,
                            halfLabel: '',
                            label: '',
                            color: 'currentColor',
                            textColor: 'currentColor',
                            fontCss: activeFontCss,
                            fontSize: 7,
                            labelPos: 'top',
                            mini: true,
                          })}
                          <span>{isZh ? opt.labelZh : opt.labelEn}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="carto-prop-card">
                    <label className="carto-field">
                      <span>{isZh ? '外框样式' : 'Frame Style'}</span>
                      <div className="carto-seg-row">
                        {(
                          [
                            ['none', '无框透明'],
                            ['box', '经典细框'],
                            ['rounded', '圆角浮卡'],
                          ] as Array<[ScaleFrameStyle, string]>
                        ).map(([st, lbl]) => (
                          <button
                            key={st}
                            type="button"
                            className={scaleFrame === st ? 'active' : ''}
                            onClick={() => {
                              setScaleFrame(st);
                              if (st === 'none') setScaleBgOpacity(0);
                              else if (scaleBgOpacity < 0.1) setScaleBgOpacity(0.92);
                            }}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '自由缩放（也可拖四角）' : 'Scale'}</span>
                        <span className="carto-val-pill">{Math.round(scaleScale * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={0.55}
                        max={2.4}
                        step={0.05}
                        value={scaleScale}
                        onChange={(e) => setScaleScale(Number(e.target.value))}
                      />
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '距离单位' : 'Units'}</span>
                      <div className="carto-seg-row">
                        {(['auto', 'km', 'm', 'mi'] as const).map((u) => (
                          <button
                            key={u}
                            type="button"
                            className={scaleUnit === u ? 'active' : ''}
                            onClick={() => setScaleUnit(u)}
                          >
                            {u === 'auto' ? (isZh ? '自动' : 'Auto') : u}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '刻度文字位置' : 'Label Position'}</span>
                      <div className="carto-seg-row">
                        <button
                          type="button"
                          className={scaleLabelPos === 'top' ? 'active' : ''}
                          onClick={() => setScaleLabelPos('top')}
                        >
                          {isZh ? '标尺上方' : 'Above'}
                        </button>
                        <button
                          type="button"
                          className={scaleLabelPos === 'bottom' ? 'active' : ''}
                          onClick={() => setScaleLabelPos('bottom')}
                        >
                          {isZh ? '标尺下方' : 'Below'}
                        </button>
                      </div>
                    </label>
                    <label className="carto-toggle-row compact">
                      <span>{isZh ? '同时标注数字比例尺 (1:N)' : 'Show Ratio (1:N)'}</span>
                      <input
                        type="checkbox"
                        className="carto-switch"
                        checked={showNumericScale}
                        onChange={(e) => setShowNumericScale(e.target.checked)}
                      />
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '底框不透明度' : 'Background'}</span>
                        <span className="carto-val-pill">{Math.round(scaleBgOpacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={0}
                        max={1}
                        step={0.05}
                        value={scaleBgOpacity}
                        onChange={(e) => setScaleBgOpacity(Number(e.target.value))}
                      />
                    </label>
                  </div>
                </>
              )}

              {selectedEl === 'legend' && (
                <>
                  {freeLayout && <FramePicker frames={frames} kind="legendId" />}
                  <label className="carto-toggle-row">
                    <span>{isZh ? '显示图例' : 'Show Legend'}</span>
                    <input
                      type="checkbox"
                      className="carto-switch"
                      checked={showLegend}
                      onChange={(e) => setShowLegend(e.target.checked)}
                    />
                  </label>
                  <div className="carto-prop-card">
                    <div className="carto-prop-title">
                      {isZh ? '图例版式图库 (6 种)' : 'Legend Gallery (6)'}
                    </div>
                    <div className="carto-style-grid cols-2">
                      {LEGEND_STYLES.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`carto-style-card ${legendStyle === opt.id ? 'active' : ''}`}
                          onClick={() => {
                            setLegendStyle(opt.id);
                            if (opt.id === 'minimal_clean') setLegendBgOpacity(0);
                            else if (legendBgOpacity < 0.1) setLegendBgOpacity(0.92);
                          }}
                        >
                          {renderLegendThumbSvg(opt.id)}
                          <span>{isZh ? opt.labelZh : opt.labelEn}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="carto-prop-card">
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '图例缩放（也可拖四角）' : 'Scale'}</span>
                        <span className="carto-val-pill">{Math.round(legendScale * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={0.6}
                        max={2.2}
                        step={0.05}
                        value={legendScale}
                        onChange={(e) => setLegendScale(Number(e.target.value))}
                      />
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '图例标题' : 'Legend Title'}</span>
                      <input
                        className="carto-input"
                        value={legendTitle}
                        onChange={(e) => setLegendTitle(e.target.value)}
                      />
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '色块符号形状' : 'Patch Shape'}</span>
                      <div className="carto-seg-row">
                        {(
                          [
                            ['rect', '矩形'],
                            ['rounded', '圆角'],
                            ['circle', '圆形'],
                            ['line', '线型'],
                          ] as Array<[LegendSwatchShape, string]>
                        ).map(([sh, lbl]) => (
                          <button
                            key={sh}
                            type="button"
                            className={legendSwatchShape === sh ? 'active' : ''}
                            onClick={() => setLegendSwatchShape(sh)}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '排布列数' : 'Columns'}</span>
                      <div className="carto-seg-row">
                        {([1, 2, 3] as const).map((c) => (
                          <button
                            key={c}
                            type="button"
                            className={legendCols === c ? 'active' : ''}
                            onClick={() => setLegendCols(c)}
                          >
                            {c} {isZh ? '列' : 'Col'}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '底框不透明度' : 'Background'}</span>
                        <span className="carto-val-pill">{Math.round(legendBgOpacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={0}
                        max={1}
                        step={0.05}
                        value={legendBgOpacity}
                        onChange={(e) => setLegendBgOpacity(Number(e.target.value))}
                      />
                    </label>
                    {visibleLayers.length > 0 && (
                      <div className="carto-field">
                        <span>{isZh ? '自定义图层图例名' : 'Custom Layer Labels'}</span>
                        {visibleLayers.map((lyr) => (
                          <input
                            key={lyr.id}
                            className="carto-input"
                            style={{ marginBottom: 4 }}
                            value={legendAliases[lyr.id] ?? lyr.name}
                            onChange={(e) =>
                              setLegendAliases((prev) => ({ ...prev, [lyr.id]: e.target.value }))
                            }
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}

              {selectedEl === 'inset' && (
                <>
                  <label className="carto-toggle-row">
                    <span>{isZh ? '显示图框中心经纬定位图' : 'Show Inset Overview Map'}</span>
                    <input
                      type="checkbox"
                      className="carto-switch"
                      checked={showInset}
                      onChange={(e) => setShowInset(e.target.checked)}
                    />
                  </label>
                  <div className="carto-prop-card">
                    <div className="carto-prop-title">
                      {isZh ? '定位图风格图库 (6 种)' : 'Inset Style Gallery (6)'}
                    </div>
                    <div className="carto-style-grid cols-2">
                      {INSET_STYLES.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`carto-style-card inset-thumb ${insetStyle === opt.id ? 'active' : ''}`}
                          onClick={() => {
                            setInsetStyle(opt.id);
                            if (!showInset) setShowInset(true);
                          }}
                        >
                          <div className="carto-inset-mini-wrap">
                            {renderInsetOverviewSvg({
                              style: opt.id,
                              liveCenter,
                              accentColor: insetAccentColor,
                              textColor,
                              borderColor: '#64748B',
                              insetLabel: '',
                              fontCss: activeFontCss,
                              mini: true,
                            })}
                          </div>
                          <span>{isZh ? opt.labelZh : opt.labelEn}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="carto-prop-card">
                    <label className="carto-field">
                      <span>{isZh ? '定位图注记' : 'Inset Label'}</span>
                      <input
                        className="carto-input"
                        value={insetLabel}
                        onChange={(e) => setInsetLabel(e.target.value)}
                      />
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '研究区高亮框颜色' : 'Highlight Color'}</span>
                      <input
                        type="color"
                        className="carto-color"
                        value={insetAccentColor}
                        onChange={(e) => setInsetAccentColor(e.target.value)}
                      />
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '定位图宽度' : 'Width'}</span>
                        <span className="carto-val-pill">{insetSize} px</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={70}
                        max={280}
                        step={4}
                        value={insetSize}
                        onChange={(e) => setInsetSize(Number(e.target.value))}
                      />
                    </label>
                  </div>
                </>
              )}

              {selectedEl === 'chart' && (
                <>
                  <label className="carto-toggle-row">
                    <span>{isZh ? '显示嵌入统计小图' : 'Show Inset Stat Chart'}</span>
                    <input
                      type="checkbox"
                      className="carto-switch"
                      checked={showStatChart}
                      onChange={(e) => setShowStatChart(e.target.checked)}
                    />
                  </label>
                  <div className="carto-prop-card">
                    <label className="carto-field">
                      <span>{isZh ? '统计图标题' : 'Chart Title'}</span>
                      <input
                        className="carto-input"
                        value={statChartTitle}
                        onChange={(e) => setStatChartTitle(e.target.value)}
                      />
                    </label>
                    {layers.length > 0 && (
                      <label className="carto-field">
                        <span>{isZh ? '统计数据源图层' : 'Data Layer'}</span>
                        <select
                          className="carto-input"
                          value={statChartLayerId}
                          onChange={(e) => {
                            setStatChartLayerId(e.target.value);
                            setStatField('');
                            setStatBand(1);
                          }}
                        >
                          <option value="">{isZh ? '自动选择首个可见图层' : 'Auto visible layer'}</option>
                          {layers.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {chartLayer && (
                      <label className="carto-field">
                        {chartLayer.raster ? (
                          <>
                            <span>统计波段</span>
                            <select
                              className="carto-input"
                              value={statBand}
                              onChange={(e) => setStatBand(+e.target.value)}
                            >
                              {Array.from({ length: chartLayer.raster.stats.bandCount || 1 }, (_, i) => (
                                <option key={i} value={i + 1}>
                                  波段 {i + 1}
                                </option>
                              ))}
                            </select>
                          </>
                        ) : (
                          <>
                            <span>分类字段</span>
                            <select
                              className="carto-input"
                              value={statField}
                              onChange={(e) => setStatField(e.target.value)}
                            >
                              <option value="">请选择</option>
                              {chartLayer.columns
                                .filter((k) => k !== '_fid')
                                .map((k) => (
                                  <option key={k}>{k}</option>
                                ))}
                            </select>
                          </>
                        )}
                      </label>
                    )}
                    <p style={{ fontSize: 12, lineHeight: 1.65 }}>
                      {chartNotice ||
                        '统计整个图层的有效' +
                          (shares?.unit || '记录') +
                          '数量占比，排除空值和 NoData。超过六类时合并尾部类别。'}
                    </p>
                    <label className="carto-field">
                      <span>{isZh ? '外框样式' : 'Frame Style'}</span>
                      <div className="carto-seg-row">
                        {(
                          [
                            ['none', '无框透明'],
                            ['box', '经典细框'],
                            ['rounded', '圆角浮卡'],
                          ] as Array<[NorthFrameStyle, string]>
                        ).map(([st, lbl]) => (
                          <button
                            key={st}
                            type="button"
                            className={statChartFrame === st ? 'active' : ''}
                            onClick={() => setStatChartFrame(st)}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="carto-field">
                      <div className="carto-field-head">
                        <span>{isZh ? '小图宽度（也可拖四角）' : 'Width'}</span>
                        <span className="carto-val-pill">{statChartSize} px</span>
                      </div>
                      <input
                        type="range"
                        className="carto-slider"
                        min={96}
                        max={320}
                        step={4}
                        value={statChartSize}
                        onChange={(e) => setStatChartSize(Number(e.target.value))}
                      />
                    </label>
                  </div>
                </>
              )}

              {(selectedEl === 'title' || selectedEl === 'footer') && (
                <>
                  <label className="carto-toggle-row">
                    <span>{isZh ? '显示主/副标题' : 'Show Title'}</span>
                    <input
                      type="checkbox"
                      className="carto-switch"
                      checked={showTitle}
                      onChange={(e) => setShowTitle(e.target.checked)}
                    />
                  </label>
                  <div className="carto-prop-card">
                    <div className="carto-prop-title">
                      {isZh ? '标题排版图库 (6 种)' : 'Title Layout Gallery (6)'}
                    </div>
                    <div className="carto-style-grid cols-2">
                      {TITLE_STYLES.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`carto-style-card ${titleStyle === opt.id ? 'active' : ''}`}
                          onClick={() => setTitleStyle(opt.id)}
                        >
                          {renderTitleThumbSvg(opt.id)}
                          <span>{isZh ? opt.labelZh : opt.labelEn}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="carto-prop-card">
                    <label className="carto-field">
                      <span>{isZh ? '主标题' : 'Title'}</span>
                      <textarea
                        rows={2}
                        className="carto-input"
                        value={mapTitle}
                        onChange={(e) => setMapTitle(e.target.value)}
                      />
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '副标题' : 'Subtitle'}</span>
                      <textarea
                        rows={2}
                        className="carto-input"
                        value={mapSubtitle}
                        onChange={(e) => setMapSubtitle(e.target.value)}
                      />
                    </label>
                    <FontSizeField label={isZh?'主标题字号':'Title size'} name="主标题字号" value={titleSize} set={setTitleSize}/>
                    <label className="carto-toggle-row compact">
                      <span>{isZh ? '显示底部坐标系/制图注记' : 'Show Footer Credits'}</span>
                      <input
                        type="checkbox"
                        className="carto-switch"
                        checked={showFooter}
                        onChange={(e) => setShowFooter(e.target.checked)}
                      />
                    </label>
                    <label className="carto-field">
                      <span>{isZh ? '页脚注记' : 'Footer Text'}</span>
                      <textarea
                        rows={2}
                        className="carto-input"
                        value={crsNote}
                        onChange={(e) => setCrsNote(e.target.value)}
                      />
                    </label>
                    <FontSizeField label={isZh?'页脚注记字号':'Footer size'} name="页脚注记字号" value={footerSize} set={setFooterSize}/>
                  </div>
                </>
              )}

              {activeSelectedLayer && (
                <>
                  <div className="carto-layer-format-head">
                    <div style={{ fontWeight: 700, fontSize: 12, color: 'var(--text-primary)' }}>
                      {activeSelectedLayer.name}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {activeSelectedLayer.layerType} · {activeSelectedLayer.crs || '未定义'} ·{' '}
                      {activeSelectedLayer.featureCount}
                    </div>
                  </div>
                  <label className="carto-toggle-row">
                    <span>{isZh ? '在制图画布中显示该图层' : 'Visible on layout'}</span>
                    <input
                      type="checkbox"
                      className="carto-switch"
                      checked={activeSelectedLayer.visible}
                      onChange={() => toggleInLayout(activeSelectedLayer.id)}
                    />
                  </label>
                  {onUpdateLayerStyle && (
                    <div className="carto-prop-card">
                      <label className="carto-field">
                        <div className="carto-field-head">
                          <span>{isZh ? '不透明度' : 'Opacity'}</span>
                          <span className="carto-val-pill">
                            {Math.round(activeSelectedLayer.style.opacity * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          className="carto-slider"
                          min={0.05}
                          max={1}
                          step={0.05}
                          value={activeSelectedLayer.style.opacity}
                          onChange={(e) =>
                            onUpdateLayerStyle(activeSelectedLayer.id, { opacity: Number(e.target.value) })
                          }
                        />
                      </label>
                      {activeSelectedLayer.layerType === 'vector' && (
                        <>
                          <div className="carto-field-row">
                            <label className="carto-field">
                              <span>{isZh ? '填充色' : 'Fill'}</span>
                              <input
                                type="color"
                                className="carto-color"
                                value={activeSelectedLayer.style.color || '#38BDF8'}
                                onChange={(e) =>
                                  onUpdateLayerStyle(activeSelectedLayer.id, { color: e.target.value })
                                }
                              />
                            </label>
                            <label className="carto-field">
                              <span>{isZh ? '边框色' : 'Stroke'}</span>
                              <input
                                type="color"
                                className="carto-color"
                                value={activeSelectedLayer.style.strokeColor || '#0F172A'}
                                onChange={(e) =>
                                  onUpdateLayerStyle(activeSelectedLayer.id, { strokeColor: e.target.value })
                                }
                              />
                            </label>
                          </div>
                          <label className="carto-field">
                            <div className="carto-field-head">
                              <span>{isZh ? '轮廓线宽' : 'Stroke Width'}</span>
                              <span className="carto-val-pill">
                                {activeSelectedLayer.style.strokeWidth} px
                              </span>
                            </div>
                            <input
                              type="range"
                              className="carto-slider"
                              min={0}
                              max={6}
                              step={0.5}
                              value={activeSelectedLayer.style.strokeWidth}
                              onChange={(e) =>
                                onUpdateLayerStyle(activeSelectedLayer.id, {
                                  strokeWidth: Number(e.target.value),
                                })
                              }
                            />
                          </label>
                        </>
                      )}
                    </div>
                  )}
                  <label className="carto-field">
                    <span>{isZh ? '图例显示名称' : 'Legend Alias'}</span>
                    <input
                      className="carto-input"
                      value={legendAliases[activeSelectedLayer.id] ?? activeSelectedLayer.name}
                      onChange={(e) =>
                        setLegendAliases((prev) => ({ ...prev, [activeSelectedLayer.id]: e.target.value }))
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="carto-full-btn"
                    onClick={() => zoomToLayer(activeSelectedLayer)}
                  >
                    <Maximize2 size={12} />
                    <span>{isZh ? '地图框居中至该图层' : 'Zoom Map Frame to Layer'}</span>
                  </button>
                  {onOpenSymbology && (
                    <button
                      type="button"
                      className="carto-full-btn"
                      onClick={() => onOpenSymbology(activeSelectedLayer.id)}
                    >
                      <Palette size={12} />
                      <span>{isZh ? '打开完整分级/波段符号系统 →' : 'Open Full Symbology →'}</span>
                    </button>
                  )}
                  <button type="button" className="carto-full-btn danger" onClick={()=>removeFromLayout(activeSelectedLayer.id)}>
                    <Trash2 size={13}/>{isZh?'从版面删除图层 · Delete':'Remove from layout · Delete'}
                  </button>
                  {onRemoveLayer && (
                    <button
                      type="button"
                      className="carto-full-btn danger"
                      onClick={() => {
                        hideLayer(activeSelectedLayer.id);
                        setSelectedEl('page');
                      }}
                    >
                      <EyeOff size={12} />
                      <span>{isZh ? '从版面隐藏' : 'Hide in layout'}</span>
                    </button>
                  )}
                </>
              )}

              {activeAnnotation?.picture && <div className="carto-prop-card">
                <strong>{activeAnnotation.text}</strong>
                <label>不透明度 {activeAnnotation.picture.opacity}%
                  <input type="range" min={0} max={100} value={activeAnnotation.picture.opacity}
                    onChange={e=>updateAnnotation(activeAnnotation.id,{picture:{...activeAnnotation.picture!,opacity:Number(e.target.value)}})}/>
                </label>
                <button className="carto-full-btn" onClick={()=>updateAnnotation(activeAnnotation.id,{picture:{
                  ...activeAnnotation.picture!,height:activeAnnotation.picture!.width/activeAnnotation.picture!.aspect}})}>恢复原比例</button>
                <button className="carto-full-btn" onClick={()=>deleteAnnotation(activeAnnotation.id)}>删除渲染图</button>
              </div>}
              {activeAnnotation && !activeAnnotation.picture && (
                <>
                  <label className="carto-field">
                    <span>{isZh ? '标注文字' : 'Annotation Text'}</span>
                    <textarea
                      rows={2}
                      className="carto-input"
                      value={activeAnnotation.text}
                      onChange={(e) => updateAnnotation(activeAnnotation.id, { text: e.target.value })}
                    />
                  </label>
                  <label className="carto-field">
                    <span>
                      {isZh
                        ? `字号 (${activeAnnotation.fontSize} px)`
                        : `Font Size (${activeAnnotation.fontSize}px)`}
                    </span>
                    <div className="carto-seg-row">
                      <button
                        type="button"
                        onClick={() =>
                          updateAnnotation(activeAnnotation.id, {
                            fontSize: Math.max(9, activeAnnotation.fontSize - 1),
                          })
                        }
                      >
                        <Minus size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateAnnotation(activeAnnotation.id, {
                            fontSize: Math.min(32, activeAnnotation.fontSize + 1),
                          })
                        }
                      >
                        <Plus size={11} />
                      </button>
                      <button
                        type="button"
                        className={activeAnnotation.bold ? 'active' : ''}
                        onClick={() =>
                          updateAnnotation(activeAnnotation.id, { bold: !activeAnnotation.bold })
                        }
                      >
                        B
                      </button>
                      <button
                        type="button"
                        className={activeAnnotation.hasBg ? 'active' : ''}
                        onClick={() =>
                          updateAnnotation(activeAnnotation.id, { hasBg: !activeAnnotation.hasBg })
                        }
                      >
                        <Square size={10} />
                      </button>
                    </div>
                  </label>
                  <label className="carto-field">
                    <span>{isZh ? '文字颜色' : 'Color'}</span>
                    <input
                      type="color"
                      className="carto-color"
                      value={activeAnnotation.color}
                      onChange={(e) => updateAnnotation(activeAnnotation.id, { color: e.target.value })}
                    />
                  </label>
                  <button
                    type="button"
                    className="carto-full-btn danger"
                    onClick={() => deleteAnnotation(activeAnnotation.id)}
                  >
                    <Trash2 size={12} />
                    <span>{isZh ? '删除该文字标注' : 'Delete Annotation'}</span>
                  </button>
                </>
              )}
            </div>
          </aside>
        )}
      </div>

      {toast && <div className="carto-toast">{toast}</div>}
    </div>
  );
};
