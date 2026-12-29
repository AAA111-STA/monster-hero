import { researchStyle, researchCredit, researchLabel } from './researchBasemap';
import { esriBasemaps, esriStyle } from './esriBasemaps';
import {MapToolbar,type MapTool} from './MapToolbar';
import { renderNorthArrowSvg, paintSplitNeedle } from './cartographyStyles';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import {
  BarChart3,
  BookOpen,
  Camera,
  Check,
  Clock,
  Code2,
  Compass,
  Crosshair,
  Database,
  Download,
  Globe,
  Grid3X3,
  GripVertical,
  Hand,
  KeyRound,
  Layers,
  LayoutTemplate,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Mountain,
  PenTool,
  Pentagon,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Ruler,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  SplitSquareHorizontal,
  Square,
  Trash2,
  TrendingUp,
  Type,
  Upload,
  Wifi,
  Wrench,
  X,
} from 'lucide-react';
import {
  ENGINE_URL, localHeaders,
  authenticateGeeApi,
  convertGeeJsToPyApi,
  exportGeeGeoTiffApi,
  getGeeStatusApi,
  inspectGeePointApi,
  inspectPixelSpectrumApi,
  saveGeeConfigApi,
  syncGeeRoiApi,
  testGeeConnectionApi,
  updateGeeLayerVisApi,
} from '../api';
import type { I18nStrings, UiTheme } from '../i18n';
import { computeGraduatedBreaks, computeUniqueBreaks, lineDashFor } from '../symbology';
import type { BasemapId, CatalogNode, DrawnRoiFeature, GeeDatasetItem, GeoLayer, PixelSpectrumResult } from '../types';
import { CATALOG_DRAG_MIME } from './DataCatalogPanel';
import { SwipeCompareOverlay, TimeSeriesPlayerBar } from './MapCompareTimeOverlay';
import {
  SAMPLE_CLASS_PRESETS,
  SampleDigitizerPanel,
  type DigitizedSampleFeature,
  type SampleClassDef,
  type SampleDrawMode,
} from './SampleDigitizerPanel';

type PaperPreset = 'fill' | 'a4l' | 'a4p' | 'square';
type CornerPos = 'tl' | 'tr' | 'bl' | 'br';
type NorthStyle = 'classic' | 'compass' | 'minimal' | 'star';
type ScaleStyle = 'alternating' | 'line' | 'segments';
type ScaleUnit = 'auto' | 'km' | 'm';
type FontPreset = 'yahei' | 'simsun' | 'simhei' | 'times' | 'inter';

interface MapAnnotation {
  id: string;
  text: string;
  xPct: number;
  yPct: number;
  fontSize: number;
  color: string;
  bold: boolean;
  hasBg: boolean;
}

function haversineMeters(a: [number, number], b: [number, number]): number {
  const R = 6371008.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function geodesicPolylineMeters(pts: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += haversineMeters(pts[i - 1], pts[i]);
  return total;
}

function geodesicPolygonAreaM2(pts: [number, number][]): number {
  if (pts.length < 3) return 0;
  const R = 6378137;
  const toRad = (d: number) => (d * Math.PI) / 180;
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    area += toRad(p2[0] - p1[0]) * (2 + Math.sin(toRad(p1[1])) + Math.sin(toRad(p2[1])));
  }
  return Math.abs((area * R * R) / 2);
}

const FONT_STACKS: Record<FontPreset, string> = {
  yahei: '"PingFang SC", "Microsoft YaHei", sans-serif',
  simsun: '"SimSun", "STSong", "Songti SC", Georgia, serif',
  simhei: '"SimHei", "STHeiti", "Heiti SC", sans-serif',
  times: '"Times New Roman", "SimSun", Georgia, serif',
  inter: '"Inter", "Microsoft YaHei", system-ui, sans-serif',
};

function renderNorthSvg(style: NorthStyle, size: number, color: string) {
  const h = Math.round(size * 1.15);
  if (style === 'compass') return renderNorthArrowSvg('compass_rose', size, color);
  if (style === 'minimal') {
    return (
      <svg width={size} height={h} viewBox="0 0 24 30">
        <line x1="12" y1="27" x2="12" y2="4" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
        <polyline points="5,12 12,3 19,12" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (style === 'star') {
    return (
      <svg width={size} height={size} viewBox="0 0 36 36">
        <polygon points="18,2 22,14 34,18 22,22 18,34 14,22 2,18 14,14" fill="#FFFFFF" stroke={color} strokeWidth="1.3" />
        <polygon points="18,2 22,14 18,18" fill={color} />
        <polygon points="34,18 22,22 18,18" fill={color} />
        <polygon points="18,34 14,22 18,18" fill={color} />
        <polygon points="2,18 14,14 18,18" fill={color} />
      </svg>
    );
  }
  return renderNorthArrowSvg('classic_split', size, color);
}

interface MapViewportProps {
  workspaceKey?:string;
  savedView?:unknown;
  onViewSaved?:(key:string,value:unknown)=>void;
  t: I18nStrings;
  theme: UiTheme;
  layers: GeoLayer[];
  activeLayerId: string | null;
  selectedFeature: { layerId: string; fid: number } | null;
  zoomTarget: [number, number, number, number] | null;
  external3dSignal?: number;
  onOpenCartographyStudio?: () => void;
  onOpenPublicDataHub?: (bounds: [number, number, number, number]) => void;
  onOpenAccuracyLab?: () => void;

  mapViewHint?: { center?: [number, number]; bounds?: [number, number, number, number]; zoom?: number; basemap?: string; geeUsed?: boolean } | null;
  roiDrawMode?: 'lcz' | 'lulc' | null;
  drawnRois?: DrawnRoiFeature[];
  onAddDrawnRoi?: (roi: DrawnRoiFeature) => void;
  onExitRoiDraw?: (openClassify?: boolean) => void;
  onPixelSpectrumProbed?: (spec: PixelSpectrumResult) => void;
  onInsertCode?: (code: string, title?: string) => void;
  onRunCode?: (code: string) => void;
  onCreateGeeNotebook?: () => void;
  onLayersUpdated?: (layers: GeoLayer[]) => void;
  onToggleLayerVisibility?: (layerId: string) => void;
  onChangeLayerOpacity?: (layerId: string, opacity: number) => void;
  onVaultChanged?: () => void;
  onCursorMove: (coords: { lng: number; lat: number; zoom: number }) => void;
  onFeatureSelect: (layerId: string, fid: number) => void;
  onDropFiles: (files: FileList) => void;
  onDropCatalogItem?: (item: Pick<CatalogNode, 'path' | 'name' | 'subLayer'>) => void;
}

const BASEMAP_META: Array<{ id: BasemapId; group: string; label: string; crs: string; supportsLabelToggle?: boolean }> = [
  ...esriBasemaps,
  { id: 'osm', group: 'geemap / 通用', label: 'OpenStreetMap (geemap 默认)', crs: 'WGS84' },
  { id: 'google-road', group: 'geemap / 通用', label: 'Google 街道地图 (ROADMAP)', crs: 'WGS84' },
  { id: 'google-sat', group: 'geemap / 通用', label: 'Google 卫星 / 混合 (HYBRID)', crs: 'WGS84', supportsLabelToggle: true },
  { id: 'google-ter', group: 'geemap / 通用', label: 'Google 地形图 (TERRAIN)', crs: 'WGS84' },
  { id: 'opentopo', group: '科研底图', label: 'OpenTopoMap 等高线地形', crs: 'WGS84' },
  { id: 'carto-dark', group: '科研底图', label: researchLabel(true), crs: 'WGS84' },
  { id: 'carto-light', group: '科研底图', label: researchLabel(false), crs: 'WGS84' },
  { id: 'tianditu-img', group: '天地图', label: '天地图卫星影像', crs: 'CGCS2000', supportsLabelToggle: true },
  { id: 'tianditu-vec', group: '天地图', label: '天地图矢量底图', crs: 'CGCS2000', supportsLabelToggle: true },
  { id: 'tianditu-ter', group: '天地图', label: '天地图地形晕渲', crs: 'CGCS2000', supportsLabelToggle: true },
  { id: 'amap-img', group: '高德地图', label: '高德卫星影像', crs: 'GCJ-02', supportsLabelToggle: true },
  { id: 'amap-vec', group: '高德地图', label: '高德电子路网', crs: 'GCJ-02' },
  { id: 'baidu-img', group: '百度地图', label: '百度卫星影像', crs: 'BD-09' },
  { id: 'baidu-vec', group: '百度地图', label: '百度电子地图', crs: 'BD-09' },
  { id: 'custom-xyz', group: '自定义', label: '自定义 XYZ 瓦片', crs: 'XYZ' },
];

const DEFAULT_TDT_TK = import.meta.env.DEV ? String(import.meta.env.VITE_TDT_TK || '') : (localStorage.getItem('gis_TDT_TK')||'');
const DEFAULT_AMAP_KEY = import.meta.env.DEV ? String(import.meta.env.VITE_AMAP_KEY || '') : (localStorage.getItem('gis_AMAP_KEY')||'');

function buildBasemapStyle(
  id: BasemapId,
  customXyzUrl: string,
  showLabels = true
): maplibregl.StyleSpecification {
  const esri = esriStyle(id,showLabels);
  if (esri) return esri;
  const tk = encodeURIComponent((localStorage.getItem('gis_TDT_TK')||DEFAULT_TDT_TK).trim());
  const amapTk = (localStorage.getItem('gis_AMAP_KEY')||DEFAULT_AMAP_KEY).trim();
  const amapParam = amapTk ? `&key=${encodeURIComponent(amapTk)}` : '';
  if (id === 'google-road') {
    return {
      version: 8,
      sources: {
        google_road: {
          type: 'raster',
          tiles: [0, 1, 2, 3].map((s) => `https://mt${s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}`),
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'google_road' }],
    };
  }
  if (id === 'opentopo') {
    return {
      version: 8,
      sources: {
        opentopo: {
          type: 'raster',
          tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'opentopo' }],
    };
  }
  if (id === 'google-sat') {
    const lyrs = showLabels ? 'y' : 's';
    return {
      version: 8,
      sources: {
        google_sat: {
          type: 'raster',
          tiles: [0, 1, 2, 3].map((s) => `https://mt${s}.google.com/vt/lyrs=${lyrs}&x={x}&y={y}&z={z}`),
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'google_sat' }],
    };
  }
  if (id === 'google-ter') {
    return {
      version: 8,
      sources: {
        google_ter: {
          type: 'raster',
          tiles: [0, 1, 2, 3].map((s) => `https://mt${s}.google.com/vt/lyrs=p&x={x}&y={y}&z={z}`),
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'google_ter' }],
    };
  }
  if (id === 'tianditu-vec') {
    return {
      version: 8,
      sources: {
        tdt_vec: {
          type: 'raster',
          tiles: [0, 1, 2, 3].map((s) => `https://t${s}.tianditu.gov.cn/DataServer?T=vec_w&x={x}&y={y}&l={z}&tk=${tk}`),
          tileSize: 256,
        },
        ...(showLabels
          ? {
              tdt_cva: {
                type: 'raster',
                tiles: [0, 1, 2, 3].map((s) => `https://t${s}.tianditu.gov.cn/DataServer?T=cva_w&x={x}&y={y}&l={z}&tk=${tk}`),
                tileSize: 256,
              },
            }
          : {}),
      },
      layers: [
        { id: 'basemap', type: 'raster', source: 'tdt_vec' },
        ...(showLabels ? [{ id: 'basemap-label', type: 'raster' as const, source: 'tdt_cva' }] : []),
      ],
    };
  }
  if (id === 'tianditu-img') {
    return {
      version: 8,
      sources: {
        tdt_img: {
          type: 'raster',
          tiles: [0, 1, 2, 3].map((s) => `https://t${s}.tianditu.gov.cn/DataServer?T=img_w&x={x}&y={y}&l={z}&tk=${tk}`),
          tileSize: 256,
        },
        ...(showLabels
          ? {
              tdt_cia: {
                type: 'raster',
                tiles: [0, 1, 2, 3].map((s) => `https://t${s}.tianditu.gov.cn/DataServer?T=cia_w&x={x}&y={y}&l={z}&tk=${tk}`),
                tileSize: 256,
              },
            }
          : {}),
      },
      layers: [
        { id: 'basemap', type: 'raster', source: 'tdt_img' },
        ...(showLabels ? [{ id: 'basemap-label', type: 'raster' as const, source: 'tdt_cia' }] : []),
      ],
    };
  }
  if (id === 'tianditu-ter') {
    return {
      version: 8,
      sources: {
        tdt_ter: {
          type: 'raster',
          tiles: [0, 1, 2, 3].map((s) => `https://t${s}.tianditu.gov.cn/DataServer?T=ter_w&x={x}&y={y}&l={z}&tk=${tk}`),
          tileSize: 256,
        },
        ...(showLabels
          ? {
              tdt_cta: {
                type: 'raster',
                tiles: [0, 1, 2, 3].map((s) => `https://t${s}.tianditu.gov.cn/DataServer?T=cta_w&x={x}&y={y}&l={z}&tk=${tk}`),
                tileSize: 256,
              },
            }
          : {}),
      },
      layers: [
        { id: 'basemap', type: 'raster', source: 'tdt_ter' },
        ...(showLabels ? [{ id: 'basemap-label', type: 'raster' as const, source: 'tdt_cta' }] : []),
      ],
    };
  }
  if (id === 'amap-vec') {
    return {
      version: 8,
      sources: {
        amap_vec: {
          type: 'raster',
          tiles: [1, 2, 3, 4].map((s) => `https://webrd0${s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}${amapParam}`),
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'amap_vec' }],
    };
  }
  if (id === 'amap-img') {
    return {
      version: 8,
      sources: {
        amap_img: {
          type: 'raster',
          tiles: [1, 2, 3, 4].map((s) => `https://webst0${s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}${amapParam}`),
          tileSize: 256,
        },
        ...(showLabels
          ? {
              amap_lbl: {
                type: 'raster',
                tiles: [1, 2, 3, 4].map((s) => `https://webst0${s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}${amapParam}`),
                tileSize: 256,
              },
            }
          : {}),
      },
      layers: [
        { id: 'basemap', type: 'raster', source: 'amap_img' },
        ...(showLabels ? [{ id: 'basemap-label', type: 'raster' as const, source: 'amap_lbl' }] : []),
      ],
    };
  }
  if (id === 'baidu-vec') {
    return {
      version: 8,
      sources: {
        baidu_vec: {
          type: 'raster',
          tiles: [`${ENGINE_URL}/tiles/baidu/vec/{z}/{x}/{y}`],
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'baidu_vec' }],
    };
  }
  if (id === 'baidu-img') {
    return {
      version: 8,
      sources: {
        baidu_img: {
          type: 'raster',
          tiles: [`${ENGINE_URL}/tiles/baidu/img/{z}/{x}/{y}`],
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'baidu_img' }],
    };
  }
  if (id === 'osm') {
    return {
      version: 8,
      sources: {
        osm_tiles: {
          type: 'raster',
          tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'osm_tiles' }],
    };
  }
  if (id === 'custom-xyz' && customXyzUrl.trim()) {
    return {
      version: 8,
      sources: {
        custom_xyz: {
          type: 'raster',
          tiles: [customXyzUrl.trim()],
          tileSize: 256,
        },
      },
      layers: [{ id: 'basemap', type: 'raster', source: 'custom_xyz' }],
    };
  }
  return researchStyle(id !== 'carto-light');
}

function computeFeatureBounds(geom: { type: string; coordinates: unknown }): [number, number, number, number] | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const walk = (node: unknown) => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      if (node[0] < minX) minX = node[0];
      if (node[0] > maxX) maxX = node[0];
      if (node[1] < minY) minY = node[1];
      if (node[1] > maxY) maxY = node[1];
      return;
    }
    for (const child of node) walk(child);
  };
  walk(geom.coordinates);
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}

export const MapViewport: React.FC<MapViewportProps> = ({
  workspaceKey,savedView,onViewSaved,
  t,
  theme,
  layers,
  activeLayerId,
  selectedFeature,
  zoomTarget,
  external3dSignal,
  onOpenCartographyStudio,
  onOpenPublicDataHub,
  onOpenAccuracyLab,

  mapViewHint,
  roiDrawMode,
  drawnRois = [],
  onAddDrawnRoi,
  onExitRoiDraw,
  onPixelSpectrumProbed,
  onInsertCode,
  onRunCode,
  onCreateGeeNotebook,
  onLayersUpdated,
  onToggleLayerVisibility,
  onChangeLayerOpacity,
  onVaultChanged,
  onCursorMove,
  onFeatureSelect,
  onDropFiles,
  onDropCatalogItem,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapBoxRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const layersRef = useRef<GeoLayer[]>(layers);
  const initialSelection=useRef(selectedFeature);
  const viewKey='gis-studio-view:'+workspaceKey;
  const [initialView]=useState(()=>{try{return savedView || JSON.parse(localStorage.getItem(viewKey)||'{}')}catch{return {}}});
  const [basemap, setBasemap] = useState<BasemapId>(initialView.basemap || (theme === 'light' ? 'carto-light' : 'carto-dark'));
  const rememberView=useCallback(()=>{
    const map=mapRef.current;if(!map||!workspaceKey)return;
    const c=map.getCenter();
    const view={center:[c.lng,c.lat],zoom:map.getZoom(),basemap,bearing:map.getBearing(),pitch:map.getPitch()};
    onViewSaved?.('viewport',view);
    try{localStorage.setItem(viewKey,JSON.stringify(view));}catch{}
  },[viewKey,basemap,workspaceKey,onViewSaved]);
  const selectBasemap=(id:BasemapId)=>{
    const tdt=id.startsWith('tianditu');
    const amap=id.startsWith('amap');
    if (tdt||amap){
      const key=tdt?'gis_TDT_TK':'gis_AMAP_KEY';
      if(!localStorage.getItem(key)&&!(tdt?DEFAULT_TDT_TK:DEFAULT_AMAP_KEY)){
        const text=window.prompt('请输入你的'+(tdt?'天地图':'高德地图')+'应用密钥，仅存储在此设备。');
        if(!text?.trim())return;
        localStorage.setItem(key,text.trim());
      }
    }
    setBasemap(id);
  };
  const [showBasemapLabels, setShowBasemapLabels] = useState<boolean>(true);
  const [basemapMenuOpen, setBasemapMenuOpen] = useState(false);
  const [basemapSearch,setBasemapSearch]=useState('');
  const [failedBasemap,setFailedBasemap]=useState('');
  const [lowerDetail,setLowerDetail]=useState(false);
  const [retryBasemap,setRetryBasemap]=useState(0);
  const activeEsri=esriBasemaps.find(item=>item.id===basemap);
  const gallery=useRef<HTMLDivElement>(null);
  const filteredBases=BASEMAP_META.filter(m=>(m.label+' '+m.group+' '+m.crs).toLowerCase().includes(basemapSearch.trim().toLowerCase()));
  useEffect(()=>{
    if(!basemapMenuOpen){setBasemapSearch('');return;}
    const closeOutside=(e:PointerEvent)=>{
      if(!gallery.current?.contains(e.target as Node))setBasemapMenuOpen(false);
    };
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')setBasemapMenuOpen(false);};
    const group=gallery.current;
    const stage=group?.closest('.map-stage');
    const fit=()=>{
      if(!group||!stage)return;
      const box=group.getBoundingClientRect(), bounds=stage.getBoundingClientRect();
      const width=Math.min(338,bounds.width-24);
      group.style.setProperty('--gallery-width',width+'px');
      group.style.setProperty('--gallery-offset',Math.min(0,bounds.right-12-box.left-width)+'px');
      group.style.setProperty('--gallery-height',Math.max(108,bounds.bottom-box.bottom-16)+'px');
    };
    const observer=new ResizeObserver(fit);
    if(stage)observer.observe(stage);
    if(group)observer.observe(group);
    fit();
    document.addEventListener('pointerdown',closeOutside,true);
    document.addEventListener('keydown',escape);
    return ()=>{
      observer.disconnect();
      document.removeEventListener('pointerdown',closeOutside,true);
      document.removeEventListener('keydown',escape);
    };
  },[basemapMenuOpen]);
  const [customXyzUrl, setCustomXyzUrl] = useState<string>(() => {
    try { return localStorage.getItem('gis_studio_custom_xyz') || ''; } catch { return ''; }
  });
  const [styleReady, setStyleReady] = useState(0);
  useEffect(()=>{const map=mapRef.current;if(!map)return;rememberView();map.on('moveend',rememberView);return ()=>{map.off('moveend',rememberView);};},[rememberView,styleReady]);
  const [dragOver, setDragOver] = useState(false);
  const [inspected, setInspected] = useState<{ layerName: string; props: Record<string, unknown> } | null>(null);

  // Cartographic Layout View + 3D Terrain Mode + Clean Full-Bleed GEE Python Interactive Map Mode
  const [viewMode, setViewMode] = useState<'data' | 'gee' | 'layout'>('data');
  const [terrain3d, setTerrain3d] = useState(false);
  const [terrainExag, setTerrainExag] = useState<number>(1.8);
  const [terrainPitch, setTerrainPitch] = useState<number>(56);

  // Live Pixel Spectrum Probe & Interactive ROI Drawing State
  const [tool,setTool]=useState<MapTool>(null);
  const spectrumProbeOn=tool==='probe', swipeOpen=tool==='swipe', timeSliderOpen=tool==='time', sampleModeOn=tool==='samples';
  const [playFrame,setPlayFrame]=useState<string|null>(null);
  const [probeId,chooseProbe]=useState('');
  const rasters=layers.filter(l=>l.visible&&l.layerType==='raster');
  const probeLayer=rasters.find(l=>l.id===probeId)||rasters.find(l=>l.id===activeLayerId)||rasters.at(-1);
  const probeRequest=useRef(0);
  const probeLayerRef=useRef(probeLayer);
  probeLayerRef.current=probeLayer;
  const [probeNote,setProbeNote]=useState('');
  const [terrainError,setTerrainError]=useState(false);
  const renderLayers=useMemo(()=>timeSliderOpen&&playFrame&&layers.some(l=>l.id===playFrame)?
    layers.map(l=>l.layerType==='table'||l.layerType==='tile'?l:{...l,visible:l.id===playFrame}):layers,[timeSliderOpen,playFrame,layers]);
  const [probedSpec, setProbedSpec] = useState<PixelSpectrumResult | null>(null);
  const [draftVertices, setDraftVertices] = useState<[number, number][]>([]);
  const [roiClassId, setRoiClassId] = useState<number>(1);
  const roiDrawModeRef = useRef(roiDrawMode);
  roiDrawModeRef.current = roiDrawMode;
  const spectrumProbeRef = useRef(spectrumProbeOn);
  spectrumProbeRef.current = spectrumProbeOn;

  // Swipe Compare, Time-Series Player & Interactive Sample Digitizer State
  const [sampleDrawMode, setSampleDrawMode] = useState<SampleDrawMode>('polygon');
  const [sampleClasses, setSampleClasses] = useState<SampleClassDef[]>(SAMPLE_CLASS_PRESETS.lulc6.classes);
  const [activeSampleClassId, setActiveSampleClassId] = useState<number>(1);
  const [digitizedSamples, setDigitizedSamples] = useState<DigitizedSampleFeature[]>([]);
  const [sampleDraftPts, setSampleDraftPts] = useState<[number, number][]>([]);

  useEffect(()=>{
    probeRequest.current++;
    setProbeNote('');setProbedSpec(null);
    return ()=>{probeRequest.current++};
  },[probeLayer?.id,spectrumProbeOn]);
  useEffect(()=>{if(!timeSliderOpen)setPlayFrame(null)},[timeSliderOpen]);
  useEffect(()=>{if(!terrain3d)setTerrainError(false)},[terrain3d]);
  useEffect(()=>{setTool(null)},[viewMode,roiDrawMode]);
  useEffect(()=>{
    if(!tool)return;
    const close=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&!(e.target as Element)?.closest('input,textarea,select,[contenteditable=true]')&&!document.querySelector('.rs-modal-backdrop,[aria-modal=true]'))setTool(null);
    };
    window.addEventListener('keydown',close);
    return ()=>window.removeEventListener('keydown',close);
  },[tool]);
  const sampleStateRef = useRef({
    on: sampleModeOn,
    mode: sampleDrawMode,
    classId: activeSampleClassId,
    classes: sampleClasses,
    draft: sampleDraftPts,
  });
  sampleStateRef.current = {
    on: sampleModeOn,
    mode: sampleDrawMode,
    classId: activeSampleClassId,
    classes: sampleClasses,
    draft: sampleDraftPts,
  };

  const finalizeSamplePolygon = useCallback((pts: [number, number][]) => {
    if (pts.length < 3) return;
    const st = sampleStateRef.current;
    const cls = st.classes.find((c) => c.id === st.classId) || st.classes[0] || { id: 1, name: 'Class 1', color: '#38BDF8' };
    const ring: [number, number][] = [...pts, pts[0]];
    const id = `smp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const feat: DigitizedSampleFeature = {
      id,
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { sampleId: id, classId: cls.id, className: cls.name, color: cls.color, mode: 'polygon' },
    };
    setDigitizedSamples((prev) => [...prev, feat]);
    setSampleDraftPts([]);
  }, []);

  // Interactive Map Click / Double-Click Handler for Sample Digitizer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !sampleModeOn || viewMode !== 'data') return;
    map.getCanvas().style.cursor = 'crosshair';
    const onMapClick = (e: maplibregl.MapMouseEvent) => {
      const st = sampleStateRef.current;
      if (!st.on) return;
      const pt: [number, number] = [Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))];
      const cls = st.classes.find((c) => c.id === st.classId) || st.classes[0] || { id: 1, name: 'Class 1', color: '#38BDF8' };
      if (st.mode === 'point') {
        const id = `smp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
        setDigitizedSamples((prev) => [
          ...prev,
          {
            id,
            type: 'Feature',
            geometry: { type: 'Point', coordinates: pt },
            properties: { sampleId: id, classId: cls.id, className: cls.name, color: cls.color, mode: 'point' },
          },
        ]);
      } else if (st.mode === 'bbox') {
        if (st.draft.length === 0) {
          setSampleDraftPts([pt]);
        } else {
          const p0 = st.draft[0];
          const minX = Math.min(p0[0], pt[0]);
          const maxX = Math.max(p0[0], pt[0]);
          const minY = Math.min(p0[1], pt[1]);
          const maxY = Math.max(p0[1], pt[1]);
          const id = `smp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
          setDigitizedSamples((prev) => [
            ...prev,
            {
              id,
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]],
              },
              properties: { sampleId: id, classId: cls.id, className: cls.name, color: cls.color, mode: 'bbox' },
            },
          ]);
          setSampleDraftPts([]);
        }
      } else {
        setSampleDraftPts((prev) => [...prev, pt]);
      }
    };
    const onMapDblClick = (e: maplibregl.MapMouseEvent) => {
      const st = sampleStateRef.current;
      if (!st.on || st.mode !== 'polygon' || st.draft.length < 3) return;
      e.preventDefault();
      finalizeSamplePolygon(st.draft);
    };
    map.on('click', onMapClick);
    map.on('dblclick', onMapDblClick);
    return () => {
      map.off('click', onMapClick);
      map.off('dblclick', onMapDblClick);
      try {
        map.getCanvas().style.cursor = '';
      } catch {}
    };
  }, [sampleModeOn, viewMode, styleReady, finalizeSamplePolygon]);

  // Sync Digitized Training Samples & Draft Vertices onto MapLibre GL
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !map.getStyle()?.layers) return;
    const srcId = '__rs_samples_src__';
    const draftId = '__rs_samples_draft_src__';
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: sampleModeOn ? digitizedSamples as unknown as GeoJSON.Feature[] : [],
    };
    const draftFeatures: GeoJSON.Feature[] = [];
    if (sampleModeOn && sampleDraftPts.length >= 2) {
      draftFeatures.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: sampleDraftPts } });
    }
    for (const p of sampleModeOn?sampleDraftPts:[]) {
      draftFeatures.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } });
    }
    const draftFc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: draftFeatures };

    if (!map.getSource(srcId)) {
      map.addSource(srcId, { type: 'geojson', data: fc });
      map.addLayer({
        id: `${srcId}-fill`,
        type: 'fill',
        source: srcId,
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': ['coalesce', ['get', 'color'], '#38BDF8'], 'fill-opacity': 0.34 },
      });
      map.addLayer({
        id: `${srcId}-line`,
        type: 'line',
        source: srcId,
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'line-color': ['coalesce', ['get', 'color'], '#38BDF8'], 'line-width': 2 },
      });
      map.addLayer({
        id: `${srcId}-pt`,
        type: 'circle',
        source: srcId,
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 6,
          'circle-color': ['coalesce', ['get', 'color'], '#38BDF8'],
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': 1.8,
        },
      });
    } else {
      (map.getSource(srcId) as maplibregl.GeoJSONSource).setData(fc);
    }

    if (!map.getSource(draftId)) {
      map.addSource(draftId, { type: 'geojson', data: draftFc });
      map.addLayer({
        id: `${draftId}-line`,
        type: 'line',
        source: draftId,
        paint: { 'line-color': '#38BDF8', 'line-width': 2, 'line-dasharray': [3, 2] },
      });
      map.addLayer({
        id: `${draftId}-pt`,
        type: 'circle',
        source: draftId,
        filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-radius': 4.5, 'circle-color': '#FFFFFF', 'circle-stroke-color': '#0EA5E9', 'circle-stroke-width': 2 },
      });
    } else {
      (map.getSource(draftId) as maplibregl.GeoJSONSource).setData(draftFc);
    }
  }, [sampleModeOn,digitizedSamples, sampleDraftPts, styleReady]);

  // Clean GEE Code Editor / geemap Micro-Widgets State (NEVER blocks the map!)
  const [geeStatus, setGeeStatus] = useState<{ installed: boolean; authenticated: boolean; project: string; proxy: string; version?:string;geemapVersion?:string;pythonVersion?:string }>({
    installed: false,
    authenticated: false,
    project: '',
    proxy: '',
  });
  const [geeProject, setGeeProject] = useState('');
  const [geeProxy, setGeeProxy] = useState('');
  const [geeAuthPolling, setGeeAuthPolling] = useState(false);
  const [geeTestBusy, setGeeTestBusy] = useState(false);
  const [geeTestMsg, setGeeTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [geeAuthBannerDismissed, setGeeAuthBannerDismissed] = useState(false);
  const [geeLayersOpen, setGeeLayersOpen] = useState(false);
  const [geeSettingsOpen, setGeeSettingsOpen] = useState(false);
  const [geeToolbarOpen, setGeeToolbarOpen] = useState(true);
  const [geeToolbarExpanded, setGeeToolbarExpanded] = useState(false);
  const [geeBasemapOpen, setGeeBasemapOpen] = useState(false);
  const [geeJsModalOpen, setGeeJsModalOpen] = useState(false);
  const [geeJsInput, setGeeJsInput] = useState(
    `// 粘贴任意 GEE Code Editor JavaScript 代码\nvar s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')\n  .filterDate('2024-06-01', '2024-09-30')\n  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 15))\n  .median();\nMap.setCenter(116.395, 39.915, 11);\nMap.addLayer(s2, {bands: ['B4', 'B3', 'B2'], min: 0, max: 3000}, 'Sentinel-2 RGB');`
  );
  const [geePyOutput, setGeePyOutput] = useState('');
  const [geeJsBusy, setGeeJsBusy] = useState(false);
  const [geeJsError, setGeeJsError] = useState<string | null>(null);
  const [geeTool, setGeeTool] = useState<'pan' | 'point' | 'line' | 'poly' | 'rect' | 'inspect' | 'measure'>('pan');
  const [geeDraftPts, setGeeDraftPts] = useState<[number, number][]>([]);
  const [measurePts, setMeasurePts] = useState<[number, number][]>([]);
  const [geeGeometries, setGeeGeometries] = useState<Array<{ id: string; name: string; type: 'Point' | 'LineString' | 'Polygon' | 'Rectangle'; coords: unknown; code: string }>>([]);
  const [geeRoiCoords, setGeeRoiCoords] = useState<[number, number][] | null>(null);
  const [geeRoiCode, setGeeRoiCode] = useState<string>('');
  const [geeFullscreen, setGeeFullscreen] = useState(false);
  const [geeVisEditLayer, setGeeVisEditLayer] = useState<string | null>(null);
  const [geeVisBands, setGeeVisBands] = useState<string>('B4,B3,B2');
  const [geeVisMin, setGeeVisMin] = useState<string>('0');
  const [geeVisMax, setGeeVisMax] = useState<string>('3000');
  const [geeVisPalette, setGeeVisPalette] = useState<string>('');
  const [geeInspectRes, setGeeInspectRes] = useState<{ lon: number; lat: number; layers: Record<string, Record<string, unknown>> } | null>(null);
  const [geeToast, setGeeToast] = useState<string | null>(null);
  const [geeSearchOpen, setGeeSearchOpen] = useState(false);
  const [geeSearchText, setGeeSearchText] = useState('');
  const [geeSplitOn, setGeeSplitOn] = useState(false);
  const [geeSplitPct, setGeeSplitPct] = useState(50);
  const geeToolRef = useRef(geeTool);
  geeToolRef.current = geeTool;
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const geeDraftRef = useRef(geeDraftPts);
  geeDraftRef.current = geeDraftPts;

  useEffect(() => {
    if (!geeAuthPolling) return;
    let ticks = 0;
    const iv = window.setInterval(() => {
      ticks += 1;
      void getGeeStatusApi()
        .then((s) => {
          setGeeStatus(s);
          if (s.authenticated) {
            setGeeAuthPolling(false);
            setGeeTestMsg({ ok: true, text: '检测到 GEE 授权凭据已就绪！可点击「测试云端连接」验证。' });
            setGeeToast('GEE 账号授权已完成！');
          }
        })
        .catch(() => {});
      if (ticks >= 24) setGeeAuthPolling(false);
    }, 2500);
    return () => window.clearInterval(iv);
  }, [geeAuthPolling]);

  useEffect(() => {
    if (viewMode === 'gee') {
      void getGeeStatusApi()
        .then((s) => {
          setGeeStatus(s);
          setGeeProject(s.project || '');
          setGeeProxy(s.proxy || '');
        })
        .catch(() => {});
    }
  }, [viewMode]);

  // Auto-fly & switch to GEE Map (including Map.add_basemap!) when Map.* runs from .py, .ipynb, or Agent!
  useEffect(() => {
    if (!mapViewHint) return;
    if (mapViewHint.geeUsed) {
      setTerrain3d(false);
      setViewMode('gee');
    }
    if (mapViewHint.basemap) {
      const bm = mapViewHint.basemap.toUpperCase();
      if (bm.includes('HYBRID')) { setBasemap('google-sat'); setShowBasemapLabels(true); }
      else if (bm.includes('SATELLITE')) { setBasemap('google-sat'); setShowBasemapLabels(false); }
      else if (bm.includes('TERRAIN')) setBasemap('google-ter');
      else if (bm.includes('ROAD')) setBasemap('google-road');
      else if (bm.includes('TOPO')) setBasemap('esri-topo');
      else if (bm.includes('OSM') || bm.includes('OPENSTREET')) setBasemap('osm');
      else if (bm.includes('DARK')) setBasemap('carto-dark');
      else if (bm.includes('POSITRON') || bm.includes('LIGHT')) setBasemap('carto-light');
    }
    const map = mapRef.current;
    if (!map) return;
    if (mapViewHint.bounds && mapViewHint.bounds.length === 4) {
      const [w, s, e, n] = mapViewHint.bounds;
      map.fitBounds([[w, s], [e, n]], { padding: 48, duration: 550, maxZoom: mapViewHint.zoom || 13 });
    } else if (mapViewHint.center && mapViewHint.center.length === 2) {
      map.easeTo({ center: mapViewHint.center, zoom: mapViewHint.zoom || 11, duration: 550 });
    }
  }, [mapViewHint]);
  const [paperPreset, setPaperPreset] = useState<PaperPreset>('fill');
  const [showStyleBar, setShowStyleBar] = useState(false);

  // Editable Layout Text
  const [mapTitle, setMapTitle] = useState<string>('');
  const [mapSubtitle, setMapSubtitle] = useState<string>('');
  const [legendTitle, setLegendTitle] = useState<string>('');
  const [legendAliases, setLegendAliases] = useState<Record<string, string>>({});
  const [crsNote, setCrsNote] = useState<string>('');

  // Element visibility toggles
  const [showGrid, setShowGrid] = useState(true);
  const [showNorth, setShowNorth] = useState(true);
  const [showLegend, setShowLegend] = useState(true);
  const [showScale, setShowScale] = useState(true);

  // Customizable Borders & Graticule
  const [outerBorderWidth, setOuterBorderWidth] = useState<number>(2);
  const [innerBorderWidth, setInnerBorderWidth] = useState<number>(1);
  const [borderColor, setBorderColor] = useState<string>('#0F172A');
  const [gridOpacity, setGridOpacity] = useState<number>(0.22);

  // Customizable North Arrow
  const [northStyle, setNorthStyle] = useState<NorthStyle>('classic');
  const [northSize, setNorthSize] = useState<number>(24);
  const [northPos, setNorthPos] = useState<CornerPos>('tl');

  // Customizable Scale Bar
  const [scaleStyle, setScaleStyle] = useState<ScaleStyle>('alternating');
  const [scaleUnit, setScaleUnit] = useState<ScaleUnit>('auto');
  const [scalePos, setScalePos] = useState<CornerPos>('bl');
  const [scaleWidthFactor, setScaleWidthFactor] = useState<number>(1.0);

  // Customizable Typography
  const [fontPreset, setFontPreset] = useState<FontPreset>('yahei');
  const [titleSize, setTitleSize] = useState<number>(17);
  const [bodySize, setBodySize] = useState<number>(11);
  const [textColor, setTextColor] = useState<string>('#0F172A');

  // Editable, Draggable On-Map Text Annotations
  const [annotations, setAnnotations] = useState<MapAnnotation[]>([]);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const draggingAnnoRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);

  const [liveBounds, setLiveBounds] = useState<[number, number, number, number]>([116.28, 39.84, 116.51, 39.99]);
  const [liveZoom, setLiveZoom] = useState<number>(11.2);

  const previousTheme = useRef(theme);
  // Sync canvas basemap automatically when switching Dark / Light theme (unless user explicitly chose Satellite)
  useEffect(() => {
    if (previousTheme.current === theme) return;
    previousTheme.current = theme;
    setBasemap((prev) => (!['carto-light','carto-dark'].includes(prev) ? prev : theme === 'light' ? 'carto-light' : 'carto-dark'));
  }, [theme]);

  // Trigger map.resize() cleanly across frames whenever layout dimensions change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const sync = () => {
      map.resize();
      const b = map.getBounds();
      setLiveBounds([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
      setLiveZoom(map.getZoom());
    };
    const raf = requestAnimationFrame(sync);
    const t1 = setTimeout(sync, 60);
    const t2 = setTimeout(sync, 200);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [viewMode, paperPreset, showStyleBar, outerBorderWidth, innerBorderWidth, titleSize, showGrid]);

  // Global mouse drag handlers for on-map editable annotations
  useEffect(() => {
    const handleMove = (e: MouseEvent) => {
      const drag = draggingAnnoRef.current;
      const box = mapBoxRef.current;
      if (!drag || !box) return;
      const rect = box.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
      const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
      const nx = Math.max(4, Math.min(96, drag.origX + dxPct));
      const ny = Math.max(5, Math.min(95, drag.origY + dyPct));
      setAnnotations((prev) => prev.map((a) => (a.id === drag.id ? { ...a, xPct: nx, yPct: ny } : a)));
    };
    const handleUp = () => {
      draggingAnnoRef.current = null;
    };
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, []);

  const addAnnotation = () => {
    const idx = annotations.length + 1;
    const offset = ((idx - 1) % 5) * 6;
    const next: MapAnnotation = {
      id: `anno_${Date.now()}_${idx}`,
      text: `${t.layoutLabelDefault} ${idx}`,
      xPct: Math.min(62, 34 + offset),
      yPct: Math.min(76, 46 + offset),
      fontSize: Math.max(11, bodySize + 1),
      color: textColor,
      bold: true,
      hasBg: true,
    };
    setAnnotations((prev) => [...prev, next]);
    setSelectedAnnotationId(next.id);
  };

  const updateAnnotation = (id: string, patch: Partial<MapAnnotation>) => {
    setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  };

  const deleteAnnotation = (id: string) => {
    setAnnotations((prev) => prev.filter((a) => a.id !== id));
    if (selectedAnnotationId === id) setSelectedAnnotationId(null);
  };

  layersRef.current = renderLayers;

  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      transformRequest: (url) => url.startsWith(ENGINE_URL + '/') ? {url,headers:Object.fromEntries(localHeaders(url))} : {url},
      container: containerRef.current,
      style: buildBasemapStyle(basemap, customXyzUrl),
      center: initialView.center || [116.395, 39.915],
      zoom: initialView.zoom ?? 11.2,
      bearing:initialView.bearing||0,pitch:initialView.pitch||0,
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');

    map.on('load', () => {
      setStyleReady((v) => v + 1);
      const b = map.getBounds();
      setLiveBounds([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
      setLiveZoom(map.getZoom());
    });
    map.on('movestart',()=>setLowerDetail(false));
    map.on('sourcedata',ev=>{
      if(!ev.sourceId?.startsWith('esri-')||!ev.sourceId.endsWith('-0'))return;
      const z=ev.tile?.tileID?.canonical?.z;
      // MapLibre's 512px zoom corresponds to the next 256px ArcGIS tile level.
      if(typeof z==='number' && z<Math.round(map.getZoom()+1))setLowerDetail(true);
    });
    map.on('error',ev=>{
      const failed=String(ev.error).match(/Esri 服务连接失败 (esri-[a-z-]+)/)?.[1];
      if(failed&&map.getSource(failed+'-0'))setFailedBasemap(failed);
      if(('sourceId' in ev&&ev.sourceId==='__gis_terrain_dem')||String(ev.error).includes('elevation-tiles-prod'))setTerrainError(true);
    });
    map.on('style.load', () => setStyleReady((v) => v + 1));
    map.on('move', () => {
      const b = map.getBounds();
      setLiveBounds([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
      setLiveZoom(map.getZoom());
    });

    map.on('mousemove', (e) => {
      const next = {
        lng: Number(e.lngLat.lng.toFixed(5)),
        lat: Number(e.lngLat.lat.toFixed(5)),
        zoom: Number(map.getZoom().toFixed(2)),
      };
      onCursorMove(next);
    });

    map.on('click', (e) => {
      if(sampleStateRef.current.on)return;
      // GEE Interactive Map Tools (Point / Line / Poly / Rect / Cloud Inspector)
      if (viewModeRef.current === 'gee' && geeToolRef.current !== 'pan') {
        const pt: [number, number] = [Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))];
        if (geeToolRef.current === 'inspect') {
          void inspectGeePointApi({ lon: pt[0], lat: pt[1], scale: 30 })
            .then((res) => setGeeInspectRes({ lon: res.lon, lat: res.lat, layers: res.layers }))
            .catch(() => {});
          return;
        }
        if (geeToolRef.current === 'point') {
          void syncGeeRoiApi({ type: 'Point', coordinates: pt }).then((r) => {
            setGeeGeometries((prev) => [...prev, { id: `g_${Date.now()}`, name: `point_${prev.length + 1}`, type: 'Point', coords: pt, code: r.code }]);
            setGeeRoiCode(r.code);
            setGeeToast(`标点已同步至 Python / Notebook: roi = ee.Geometry.Point([${pt[0]}, ${pt[1]}])`);
          });
          return;
        }
        if (geeToolRef.current === 'rect') {
          const cur = geeDraftRef.current;
          if (cur.length === 0) {
            setGeeDraftPts([pt]);
          } else {
            const p0 = cur[0];
            const minX = Math.min(p0[0], pt[0]);
            const maxX = Math.max(p0[0], pt[0]);
            const minY = Math.min(p0[1], pt[1]);
            const maxY = Math.max(p0[1], pt[1]);
            const ring: [number, number][] = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]];
            setGeeRoiCoords(ring);
            setGeeDraftPts([]);
            setGeeTool('pan');
            void syncGeeRoiApi({ type: 'Rectangle', coordinates: [minX, minY, maxX, maxY] }).then((r) => {
              setGeeGeometries((prev) => [...prev, { id: `g_${Date.now()}`, name: `roi_${prev.length + 1}`, type: 'Rectangle', coords: ring, code: r.code }]);
              setGeeRoiCode(r.code);
              setGeeToast('矩形研究区 roi 已同步至 Python / Jupyter 内核');
            });
          }
          return;
        }
        if (geeToolRef.current === 'measure') {
          setMeasurePts((prev) => [...prev, pt]);
          return;
        }
        if (geeToolRef.current === 'line' || geeToolRef.current === 'poly') {
          setGeeDraftPts((prev) => [...prev, pt]);
          return;
        }
      }

      // Interactive ROI Polygon Drawing Mode
      if (roiDrawModeRef.current) {
        setDraftVertices((prev) => [...prev, [Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))]]);
        return;
      }

      // Live Map-Pixel Multi-Band Spectrum Probe
      if (spectrumProbeRef.current) {
        const rasterLyr=probeLayerRef.current;
        if(!rasterLyr)return;
        const sequence=++probeRequest.current;
        setProbedSpec(null);setProbeNote('读取中…');
        void inspectPixelSpectrumApi({layerName:rasterLyr.name,lon:e.lngLat.wrap().lng,lat:e.lngLat.lat})
          .then(spec=>{
            if(sequence!==probeRequest.current)return;
            setProbeNote('');setProbedSpec(spec);onPixelSpectrumProbed?.(spec);
          }).catch(err=>{if(sequence===probeRequest.current)setProbeNote(String(err).replace(/^Error: /,''))});
        return;
      }

      const queryLayerIds = layersRef.current
        .filter((l) => l.visible && l.layerType === 'vector')
        .flatMap((l) => [`${l.id}-fill`, `${l.id}-line`, `${l.id}-point`])
        .filter((id) => Boolean(map.getLayer(id)));
      if (!queryLayerIds.length) {
        setInspected(null);
        return;
      }
      const feats = map.queryRenderedFeatures(e.point, { layers: queryLayerIds });
      if (!feats.length) {
        setInspected(null);
        return;
      }
      const top = feats[0];
      const matched = layersRef.current.find((l) => top.layer.id.startsWith(l.id));
      const props = { ...(top.properties || {}) };
      setInspected({ layerName: matched?.name || top.layer.id, props });
      if (matched && props._fid !== undefined) {
        onFeatureSelect(matched.id, Number(props._fid));
      }
    });

    mapRef.current = map;
    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(containerRef.current);
    if (mapBoxRef.current) ro.observe(mapBoxRef.current);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    setLowerDetail(false);
    setFailedBasemap('');
    map.setStyle(buildBasemapStyle(basemap, customXyzUrl, showBasemapLabels), {diff:false});
  }, [basemap, customXyzUrl, showBasemapLabels, retryBasemap]);

  useEffect(() => {
    if (!external3dSignal) return;
    setViewMode('data');
    setTerrain3d(true);
    setTerrainPitch(56);
    mapRef.current?.easeTo({ pitch: 56, bearing: -24, duration: 550 });
  }, [external3dSignal]);

  // Render live drawn ROI polygons & draft vertices onto MapLibre
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !map.getStyle()?.layers) return;
    const roiSrcId = '__gis_drawn_rois';
    const features: Array<Record<string, unknown>> = drawnRois.map((r) => ({
      type: 'Feature',
      properties: { label: r.class_name, color: r.color },
      geometry: { type: 'Polygon', coordinates: [[...r.coordinates, r.coordinates[0]]] },
    }));
    if (draftVertices.length >= 3) {
      features.push({
        type: 'Feature',
        properties: { label: '绘制中...', color: '#38BDF8' },
        geometry: { type: 'Polygon', coordinates: [[...draftVertices, draftVertices[0]]] },
      });
    } else if (draftVertices.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { label: '绘制中...', color: '#38BDF8' },
        geometry: { type: 'LineString', coordinates: draftVertices },
      });
    }
    for (const g of geeGeometries) {
      if (g.type === 'Point') {
        features.push({ type: 'Feature', properties: { label: g.name, color: '#EF4444' }, geometry: { type: 'Point', coordinates: g.coords } });
      } else if (g.type === 'LineString') {
        features.push({ type: 'Feature', properties: { label: g.name, color: '#2563EB' }, geometry: { type: 'LineString', coordinates: g.coords } });
      } else if (Array.isArray(g.coords) && g.coords.length >= 3) {
        const ring = g.coords as [number, number][];
        features.push({ type: 'Feature', properties: { label: g.name, color: '#10B981' }, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
      }
    }
    if (geeRoiCoords && geeRoiCoords.length >= 3 && geeGeometries.length === 0) {
      features.push({
        type: 'Feature',
        properties: { label: 'GEE roi', color: '#10B981' },
        geometry: { type: 'Polygon', coordinates: [[...geeRoiCoords, geeRoiCoords[0]]] },
      });
    }
    if (geeDraftPts.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { label: 'GEE 绘制中', color: '#38BDF8' },
        geometry: { type: geeTool === 'poly' && geeDraftPts.length >= 3 ? 'Polygon' : 'LineString', coordinates: geeTool === 'poly' && geeDraftPts.length >= 3 ? [[...geeDraftPts, geeDraftPts[0]]] : geeDraftPts },
      });
    }
    if (measurePts.length >= 1) {
      for (const mp of measurePts) {
        features.push({ type: 'Feature', properties: { label: '测距点', color: '#F59E0B' }, geometry: { type: 'Point', coordinates: mp } });
      }
      if (measurePts.length >= 2) {
        features.push({
          type: 'Feature',
          properties: { label: '测距/测面积', color: '#F59E0B' },
          geometry: {
            type: measurePts.length >= 3 ? 'Polygon' : 'LineString',
            coordinates: measurePts.length >= 3 ? [[...measurePts, measurePts[0]]] : measurePts,
          },
        });
      }
    }
    const fc = { type: 'FeatureCollection', features } as unknown as GeoJSON.FeatureCollection;
    const existing = map.getSource(roiSrcId) as maplibregl.GeoJSONSource | undefined;
    if (existing) {
      existing.setData(fc);
    } else if (features.length > 0) {
      map.addSource(roiSrcId, { type: 'geojson', data: fc });
      map.addLayer({ id: `${roiSrcId}-fill`, type: 'fill', source: roiSrcId, filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': ['coalesce', ['get', 'color'], '#38BDF8'], 'fill-opacity': 0.25 } });
      map.addLayer({ id: `${roiSrcId}-line`, type: 'line', source: roiSrcId, paint: { 'line-color': ['coalesce', ['get', 'color'], '#38BDF8'], 'line-width': 2.4 } });
      map.addLayer({ id: `${roiSrcId}-pt`, type: 'circle', source: roiSrcId, filter: ['==', '$type', 'Point'], paint: { 'circle-radius': 6, 'circle-color': ['coalesce', ['get', 'color'], '#EF4444'], 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2 } });
    }
  }, [drawnRois, draftVertices, geeGeometries, geeRoiCoords, geeDraftPts, measurePts, geeTool, styleReady]);

  // Synchronize 3D Terrain DEM + Hillshade + Pitch when toggling 3D Terrain mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !map.getStyle()?.layers) return;
    const demSrcId = '__gis_terrain_dem';
    const hillLayerId = '__gis_terrain_hillshade';
    try {
      if (terrain3d && viewMode === 'data') {
        if (!map.getSource(demSrcId)) {
          map.addSource(demSrcId, {
            type: 'raster-dem',
            tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
            tileSize: 256,
            encoding: 'terrarium',
            maxzoom: 15,
          });
        }
        if (!map.getLayer(hillLayerId)) {
          map.addLayer(
            {
              id: hillLayerId,
              type: 'hillshade',
              source: demSrcId,
              paint: {
                'hillshade-exaggeration': 0.5,
                'hillshade-shadow-color': '#0f172a',
              },
            },
            map.getStyle().layers?.find((l) => l.id.startsWith('lyr_') || l.id.startsWith('rst_'))?.id
          );
        }
        map.setTerrain({ source: demSrcId, exaggeration: terrainExag });
        map.easeTo({ pitch: terrainPitch, bearing: map.getBearing() === 0 ? -18 : map.getBearing(), duration: 520 });
      } else {
        map.setTerrain(null);
        if (map.getLayer(hillLayerId)) map.removeLayer(hillLayerId);
        if (map.getPitch() > 0) map.easeTo({ pitch: 0, bearing: 0, duration: 420 });
      }
    } catch {
      if(terrain3d)setTerrainError(true);
    }
  }, [terrain3d, terrainExag, terrainPitch, viewMode, styleReady]);

  // Synchronize both Raster and Vector (Solid + Graduated Choropleth) layers onto MapLibre
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !map.getStyle()?.layers) return;

    const layers=renderLayers;
    const currentIds = new Set(layers.map((l) => l.id));
    const existingStyle = map.getStyle();
    if (existingStyle?.layers) {
      for (const lyr of existingStyle.layers) {
        if (lyr.id.startsWith('lyr_') || lyr.id.startsWith('rst_')) {
          const baseId = lyr.id.replace(/-(fill|extrude|outline|line|point|raster|sel)$/, '');
          if (!currentIds.has(baseId) && map.getLayer(lyr.id)) {
            map.removeLayer(lyr.id);
          }
        }
      }
    }
    if (existingStyle?.sources) {
      for (const srcId of Object.keys(existingStyle.sources)) {
        if ((srcId.startsWith('lyr_') || srcId.startsWith('rst_')) && !currentIds.has(srcId) && map.getSource(srcId)) {
          map.removeSource(srcId);
        }
      }
    }

    for (const layer of layers) {
      const vis = layer.visible ? 'visible' : 'none';

      // 0. Live XYZ Tile Layer (Google Earth Engine studio.add_ee_layer / Custom XYZ)
      if (layer.layerType === 'tile' && layer.tileUrl) {
        if (!map.getSource(layer.id)) {
          map.addSource(layer.id, {
            type: 'raster',
            tiles: [layer.tileUrl],
            tileSize: 256,
          });
        }
        if (!map.getLayer(`${layer.id}-raster`)) {
          map.addLayer({
            id: `${layer.id}-raster`,
            type: 'raster',
            source: layer.id,
            paint: { 'raster-opacity': layer.style.opacity, 'raster-fade-duration': 0 },
            layout: { visibility: vis },
          });
        } else {
          map.setLayoutProperty(`${layer.id}-raster`, 'visibility', vis);
          map.setPaintProperty(`${layer.id}-raster`, 'raster-opacity', layer.style.opacity);
        }
        continue;
      }

      // 1. Raster Layer (GeoTIFF / NumPy RGBA overlay)
      if (layer.layerType === 'raster' && layer.raster && layer.bounds) {
        const [w, s, e, n] = layer.bounds;
        const coords: [[number, number], [number, number], [number, number], [number, number]] = [
          [w, n],
          [e, n],
          [e, s],
          [w, s],
        ];
        const existingSrc = map.getSource(layer.id) as maplibregl.ImageSource | undefined;
        if (existingSrc) {
          existingSrc.updateImage({ url: layer.raster.imageUrl, coordinates: coords });
        } else {
          map.addSource(layer.id, {
            type: 'image',
            url: layer.raster.imageUrl,
            coordinates: coords,
          });
        }
        if (!map.getLayer(`${layer.id}-raster`)) {
          map.addLayer({
            id: `${layer.id}-raster`,
            type: 'raster',
            source: layer.id,
            paint: { 'raster-opacity': layer.style.opacity, 'raster-fade-duration': 0 },
            layout: { visibility: vis },
          });
        } else {
          map.setLayoutProperty(`${layer.id}-raster`, 'visibility', vis);
          map.setPaintProperty(`${layer.id}-raster`, 'raster-opacity', layer.style.opacity);
        }
        continue;
      }

      // 2. Vector Layer (Solid or Graduated Choropleth)
      if (!layer.geojson) continue;
      const existingSrc = map.getSource(layer.id) as maplibregl.GeoJSONSource | undefined;
      if (existingSrc) {
        existingSrc.setData(layer.geojson as unknown as GeoJSON.FeatureCollection);
      } else {
        map.addSource(layer.id, {
          type: 'geojson',
          data: layer.geojson as unknown as GeoJSON.FeatureCollection,
        });
      }

      const isSelected = layer.id === activeLayerId;
      const grad = computeGraduatedBreaks(layer);
      const uniq = grad ? null : computeUniqueBreaks(layer);
      const isCategorized = Boolean(grad || uniq);
      const colorExpr = (grad
        ? grad.expression
        : uniq
        ? uniq.expression
        : layer.style.color) as maplibregl.ExpressionSpecification | string;
      const borderColor = layer.style.strokeColor || (isCategorized ? '#14161A' : layer.style.color);
      const borderOpacity = layer.style.strokeOpacity ?? (isCategorized ? 0.65 : 0.92);
      const lineDash = lineDashFor(layer.style.lineStyle);

      if (!map.getLayer(`${layer.id}-fill`)) {
        map.addLayer({
          id: `${layer.id}-fill`,
          type: 'fill',
          source: layer.id,
          filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false],
          paint: {
            'fill-color': colorExpr,
            'fill-opacity': layer.style.opacity,
          },
          layout: { visibility: vis },
        });
      } else {
        map.setLayoutProperty(`${layer.id}-fill`, 'visibility', vis);
        map.setPaintProperty(`${layer.id}-fill`, 'fill-color', colorExpr);
        map.setPaintProperty(`${layer.id}-fill`, 'fill-opacity', layer.style.opacity);
      }

      if (!map.getLayer(`${layer.id}-outline`)) {
        map.addLayer({
          id: `${layer.id}-outline`,
          type: 'line',
          source: layer.id,
          filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false],
          paint: {
            'line-color': borderColor,
            'line-width': isSelected ? layer.style.strokeWidth + 0.6 : layer.style.strokeWidth,
            'line-opacity': borderOpacity,
          },
          layout: { visibility: vis },
        });
      } else {
        map.setLayoutProperty(`${layer.id}-outline`, 'visibility', vis);
        map.setPaintProperty(`${layer.id}-outline`, 'line-color', borderColor);
        map.setPaintProperty(`${layer.id}-outline`, 'line-opacity', borderOpacity);
        map.setPaintProperty(
          `${layer.id}-outline`,
          'line-width',
          isSelected ? layer.style.strokeWidth + 0.6 : layer.style.strokeWidth
        );
      }

      if (!map.getLayer(`${layer.id}-line`)) {
        map.addLayer({
          id: `${layer.id}-line`,
          type: 'line',
          source: layer.id,
          filter: ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
          paint: {
            'line-color': colorExpr,
            'line-width': Math.max(1.5, layer.style.strokeWidth),
            'line-opacity': borderOpacity,
            ...(lineDash ? { 'line-dasharray': lineDash } : {}),
          },
          layout: { visibility: vis },
        });
      } else {
        map.setLayoutProperty(`${layer.id}-line`, 'visibility', vis);
        map.setPaintProperty(`${layer.id}-line`, 'line-color', colorExpr);
        map.setPaintProperty(`${layer.id}-line`, 'line-width', Math.max(1.5, layer.style.strokeWidth));
        map.setPaintProperty(`${layer.id}-line`, 'line-opacity', borderOpacity);
        map.setPaintProperty(`${layer.id}-line`, 'line-dasharray', (lineDash ?? null) as unknown as maplibregl.ExpressionSpecification);
      }

      const pointRadius = layer.style.pointSize || 5.2;
      const pointFill = layer.style.mode === 'solid' ? layer.style.color : colorExpr;
      if (!map.getLayer(`${layer.id}-point`)) {
        map.addLayer({
          id: `${layer.id}-point`,
          type: 'circle',
          source: layer.id,
          filter: ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
          paint: {
            'circle-radius': isSelected ? pointRadius + 1.3 : pointRadius,
            'circle-color': pointFill,
            'circle-stroke-color': layer.style.pointStrokeColor || '#14161A',
            'circle-stroke-width': 1.5,
            'circle-opacity': 0.95,
          },
          layout: { visibility: vis },
        });
      } else {
        map.setLayoutProperty(`${layer.id}-point`, 'visibility', vis);
        map.setPaintProperty(`${layer.id}-point`, 'circle-color', pointFill);
        map.setPaintProperty(`${layer.id}-point`, 'circle-radius', isSelected ? pointRadius + 1.3 : pointRadius);
        map.setPaintProperty(`${layer.id}-point`, 'circle-stroke-color', layer.style.pointStrokeColor || '#14161A');
      }

      // 3D Vector Fill-Extrusion when extrudeField is configured (supports Linear / Sqrt / Log scale curves)
      const extrudeId = `${layer.id}-extrude`;
      if (layer.style.extrudeField) {
        const rawVal = ['max', 0, ['coalesce', ['to-number', ['get', layer.style.extrudeField]], 0]];
        const scaledVal =
          layer.style.extrudeCurve === 'sqrt'
            ? ['sqrt', rawVal]
            : layer.style.extrudeCurve === 'log'
            ? ['ln', ['+', 1, rawVal]]
            : rawVal;
        const heightExpr = [
          '*',
          scaledVal,
          layer.style.extrudeScale || 10,
        ] as unknown as maplibregl.ExpressionSpecification;
        if (!map.getLayer(extrudeId)) {
          map.addLayer({
            id: extrudeId,
            type: 'fill-extrusion',
            source: layer.id,
            filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false],
            paint: {
              'fill-extrusion-color': colorExpr,
              'fill-extrusion-height': heightExpr,
              'fill-extrusion-base': 0,
              'fill-extrusion-opacity': Math.min(0.92, layer.style.opacity + 0.25),
            },
            layout: { visibility: vis },
          });
        } else {
          map.setLayoutProperty(extrudeId, 'visibility', vis);
          map.setPaintProperty(extrudeId, 'fill-extrusion-color', colorExpr);
          map.setPaintProperty(extrudeId, 'fill-extrusion-height', heightExpr);
          map.setPaintProperty(extrudeId, 'fill-extrusion-opacity', Math.min(0.92, layer.style.opacity + 0.25));
        }
        if (map.getPitch() < 25 && viewMode === 'data') {
          map.easeTo({ pitch: 52, duration: 480 });
        }
      } else if (map.getLayer(extrudeId)) {
        map.removeLayer(extrudeId);
      }
    }

    // Enforce exact ArcMap/QGIS z-order: index 0 in left Layers panel renders on TOP
    for (let i = layers.length - 1; i >= 0; i--) {
      const lid = layers[i].id;
      for (const suffix of ['-raster', '-fill', '-extrude', '-outline', '-line', '-point']) {
        const fullId = `${lid}${suffix}`;
        if (map.getLayer(fullId)) {
          try {
            map.moveLayer(fullId);
          } catch {}
        }
      }
    }
    for (const selId of ['__gis_studio_selection-line', '__gis_studio_selection-pt']) {
      if (map.getLayer(selId)) {
        try {
          map.moveLayer(selId);
        } catch {}
      }
    }
  }, [renderLayers, activeLayerId, styleReady]);

  // Highlight & fly-to selected feature from Attribute Table
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !map.getStyle()?.layers) return;

    const hlSrcId = '__gis_studio_selection';
    const targetLayer = selectedFeature ? layers.find((l) => l.id === selectedFeature.layerId) : null;
    const targetFeat = targetLayer?.geojson?.features.find((f) => Number(f.properties?._fid) === selectedFeature?.fid);

    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: targetFeat ? [targetFeat as unknown as GeoJSON.Feature] : [],
    };

    const existing = map.getSource(hlSrcId) as maplibregl.GeoJSONSource | undefined;
    if (existing) {
      existing.setData(fc);
    } else {
      map.addSource(hlSrcId, { type: 'geojson', data: fc });
      map.addLayer({
        id: `${hlSrcId}-line`,
        type: 'line',
        source: hlSrcId,
        paint: { 'line-color': '#FBBF24', 'line-width': 3.5 },
      });
      map.addLayer({
        id: `${hlSrcId}-pt`,
        type: 'circle',
        source: hlSrcId,
        filter: ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
        paint: {
          'circle-radius': 9,
          'circle-color': 'rgba(251, 191, 36, 0.25)',
          'circle-stroke-color': '#FBBF24',
          'circle-stroke-width': 2.5,
        },
      });
    }

    if (initialSelection.current!==selectedFeature)initialSelection.current=null;
    if (targetFeat && !(savedView && initialSelection.current)) {
      const b = computeFeatureBounds(targetFeat.geometry);
      if (b) {
        if (b[0] === b[2] && b[1] === b[3]) {
          map.flyTo({ center: [b[0], b[1]], zoom: Math.max(map.getZoom(), 13.5), duration: 480 });
        } else {
          map.fitBounds(
            [
              [b[0], b[1]],
              [b[2], b[3]],
            ],
            { padding: 80, duration: 480, maxZoom: 15 }
          );
        }
      }
    }
  }, [selectedFeature, styleReady]);

  // Fit bounds when requested
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !zoomTarget) return;
    const [minX, minY, maxX, maxY] = zoomTarget;
    if (minX === maxX && minY === maxY) {
      map.flyTo({ center: [minX, minY], zoom: 14, duration: 520 });
    } else {
      map.fitBounds(
        [
          [minX, minY],
          [maxX, maxY],
        ],
        { padding: 52, duration: 520, maxZoom: 15 }
      );
    }
  }, [zoomTarget]);

  const legendLayer = useMemo(() => {
    const active = layers.find((l) => l.id === activeLayerId && l.visible);
    if (active && (active.layerType === 'raster' || active.style.mode === 'graduated')) return active;
    return layers.find((l) => l.visible && (l.layerType === 'raster' || l.style.mode === 'graduated')) || null;
  }, [layers, activeLayerId]);

  const legendGrad = useMemo(
    () => (legendLayer && legendLayer.layerType === 'vector' ? computeGraduatedBreaks(legendLayer) : null),
    [legendLayer]
  );

  const effectiveTitle = mapTitle || t.layoutMapTitleDefault;
  const effectiveSubtitle = mapSubtitle || t.layoutMapSubtitleDefault;
  const effectiveLegendTitle = legendTitle || t.layoutLegendTitle;
  const effectiveCrsNote = crsNote || t.layoutCrsNote;
  const activeFontFamily = FONT_STACKS[fontPreset];

  // Live graticule tick coordinates (academic ticks)
  const graticule = useMemo(() => {
    const [w, s, e, n] = liveBounds;
    const lonTicks = [0.15, 0.5, 0.85].map((f) => ({
      pct: f * 100,
      label: `${(w + (e - w) * f).toFixed(2)}°${w + (e - w) * f >= 0 ? 'E' : 'W'}`,
    }));
    const latTicks = [0.18, 0.5, 0.82].map((f) => ({
      pct: (1 - f) * 100,
      label: `${(s + (n - s) * f).toFixed(2)}°${s + (n - s) * f >= 0 ? 'N' : 'S'}`,
    }));
    return { lonTicks, latTicks };
  }, [liveBounds]);

  // Live metric scale bar length (km or m) respecting custom unit & scale multiplier
  const scaleInfo = useMemo(() => {
    const midLat = (liveBounds[1] + liveBounds[3]) / 2;
    const metersPerPx = (156543.03392 * Math.cos((midLat * Math.PI) / 180)) / Math.pow(2, liveZoom);
    const targetPx = Math.round(108 * scaleWidthFactor);
    const rawMeters = metersPerPx * targetPx;
    const niceSteps = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000];
    const chosen = niceSteps.find((v) => v >= rawMeters) || niceSteps[niceSteps.length - 1];
    const px = Math.max(58, Math.min(200, Math.round(chosen / Math.max(0.001, metersPerPx))));
    const useKm = scaleUnit === 'km' || (scaleUnit === 'auto' && chosen >= 1000);
    const fmtVal = (m: number) => {
      if (useKm) {
        const km = m / 1000;
        return Number.isInteger(km) ? String(km) : km.toFixed(2).replace(/\.?0+$/, '');
      }
      return String(Math.round(m));
    };
    const unitSuffix = useKm ? 'km' : 'm';
    // Imperial calculation for authentic geemap/Leaflet dual-unit scale bar
    const feetPerPx = metersPerPx * 3.28084;
    const rawFeet = feetPerPx * 100;
    const niceFeetSteps = [50, 100, 200, 500, 1000, 2000, 5280, 10560, 26400, 52800, 105600, 264000, 528000, 1056000, 2640000];
    const chosenFeet = niceFeetSteps.find((v) => v >= rawFeet) || niceFeetSteps[niceFeetSteps.length - 1];
    const miPx = Math.max(48, Math.min(150, Math.round(chosenFeet / Math.max(0.001, feetPerPx))));
    const miLabel = chosenFeet >= 5280
      ? `${Number((chosenFeet / 5280).toFixed(1).replace(/\.0$/, ''))} mi`
      : `${chosenFeet} ft`;
    // Representative fraction (assuming 96 DPI screen: 0.000264583 m/px)
    const rfRaw = Math.round(metersPerPx / 0.000264583);
    const rfStep = rfRaw > 100000 ? 10000 : rfRaw > 10000 ? 1000 : rfRaw > 1000 ? 100 : 10;
    const rfClean = Math.max(100, Math.round(rfRaw / rfStep) * rfStep);
    const rfLabel = `1:${rfClean.toLocaleString()}`;
    return {
      px,
      quarterLabel: fmtVal(chosen / 4),
      halfLabel: fmtVal(chosen / 2),
      label: `${fmtVal(chosen)} ${unitSuffix}`,
      miPx,
      miLabel,
      rfLabel,
    };
  }, [liveBounds, liveZoom, scaleUnit, scaleWidthFactor]);

  const measureStats = useMemo(() => {
    if (measurePts.length < 2) return null;
    const distM = geodesicPolylineMeters(measurePts);
    const areaM2 = measurePts.length >= 3 ? geodesicPolygonAreaM2(measurePts) : 0;
    const distStr = distM >= 1000 ? `${(distM / 1000).toFixed(2)} km` : `${Math.round(distM)} m`;
    const areaStr =
      areaM2 >= 1_000_000
        ? `${(areaM2 / 1_000_000).toFixed(2)} km²`
        : areaM2 >= 10_000
        ? `${(areaM2 / 10_000).toFixed(2)} ha`
        : `${Math.round(areaM2)} m²`;
    return { distStr, areaStr, count: measurePts.length };
  }, [measurePts]);

  // Adaptive scale bar theme matched to every map mode & basemap type
  const scaleTheme = useMemo<'satellite' | 'dark' | 'light' | 'gee'>(() => {
    if (viewMode === 'gee') return 'gee';
    if (
      basemap === 'esri-sat' || basemap === 'esri-hybrid' ||
      basemap === 'google-sat' ||
      basemap === 'tianditu-img' ||
      basemap === 'amap-img' ||
      basemap === 'baidu-img'
    ) {
      return 'satellite';
    }
    if (basemap === 'carto-dark' || basemap === 'esri-dark' || terrain3d) return 'dark';
    return 'light';
  }, [viewMode, basemap, terrain3d]);

  const handleExportPng = () => {
    const map = mapRef.current;
    if (!map) return;
    if (viewMode === 'data') {
      const dataUrl = map.getCanvas().toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `gis-studio-map-${Date.now()}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    // 300 DPI Publication Cartographic Layout Composite Export (reflects every custom style & annotation)
    const mapCanvas = map.getCanvas();
    const scale = 2.5;
    const mapW = Math.max(640, mapCanvas.width);
    const mapH = Math.max(440, mapCanvas.height);
    const padX = Math.round(74 * scale);
    const padTop = Math.round((56 + titleSize * 1.45) * scale);
    const padBottom = Math.round(52 * scale);
    const outW = mapW + padX * 2;
    const outH = mapH + padTop + padBottom;

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    // White academic paper background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outW, outH);

    // Outer neatline
    if (outerBorderWidth > 0) {
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = outerBorderWidth * scale;
      ctx.strokeRect(padX - 6 * scale, padTop - 6 * scale, mapW + 12 * scale, mapH + 12 * scale);
    }

    // Title & Subtitle
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(titleSize * scale)}px ${activeFontFamily}`;
    ctx.fillText(effectiveTitle, outW / 2, Math.round((titleSize + 14) * scale));
    ctx.fillStyle = '#475569';
    ctx.font = `400 ${Math.round(Math.max(9.5, bodySize) * scale)}px ${activeFontFamily}`;
    ctx.fillText(effectiveSubtitle, outW / 2, Math.round((titleSize + 34) * scale));

    // Draw live WebGL Map canvas
    ctx.drawImage(mapCanvas, padX, padTop, mapW, mapH);

    // Subtle Graticule Lines inside map
    if (showGrid && gridOpacity > 0.01) {
      ctx.save();
      ctx.strokeStyle = borderColor;
      ctx.globalAlpha = gridOpacity;
      ctx.lineWidth = 1 * scale;
      for (const tk of graticule.lonTicks) {
        const x = padX + (tk.pct / 100) * mapW;
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + mapH);
        ctx.stroke();
      }
      for (const tk of graticule.latTicks) {
        const y = padTop + (tk.pct / 100) * mapH;
        ctx.beginPath();
        ctx.moveTo(padX, y);
        ctx.lineTo(padX + mapW, y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Inner neatline
    if (innerBorderWidth > 0) {
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = innerBorderWidth * scale;
      ctx.strokeRect(padX, padTop, mapW, mapH);
    }

    // Graticule ticks & lat/lon labels
    if (showGrid) {
      ctx.fillStyle = textColor;
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1 * scale;
      ctx.font = `600 ${Math.round(Math.max(9, bodySize - 1) * scale)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      for (const tk of graticule.lonTicks) {
        const x = padX + (tk.pct / 100) * mapW;
        ctx.beginPath();
        ctx.moveTo(x, padTop - 6 * scale);
        ctx.lineTo(x, padTop);
        ctx.moveTo(x, padTop + mapH);
        ctx.lineTo(x, padTop + mapH + 6 * scale);
        ctx.stroke();
        ctx.fillText(tk.label, x, padTop - 10 * scale);
        ctx.fillText(tk.label, x, padTop + mapH + 18 * scale);
      }
      ctx.textAlign = 'right';
      for (const tk of graticule.latTicks) {
        const y = padTop + (tk.pct / 100) * mapH;
        ctx.beginPath();
        ctx.moveTo(padX - 6 * scale, y);
        ctx.lineTo(padX, y);
        ctx.moveTo(padX + mapW, y);
        ctx.lineTo(padX + mapW + 6 * scale, y);
        ctx.stroke();
        ctx.fillText(tk.label, padX - 10 * scale, y + 3 * scale);
      }
    }

    // North Arrow at chosen corner & style
    if (showNorth) {
      const boxW = (northSize + 18) * scale;
      const boxH = (northSize * 1.2 + 22) * scale;
      const margin = 12 * scale;
      const bx = northPos === 'tl' || northPos === 'bl' ? padX + margin : padX + mapW - margin - boxW;
      const by = northPos === 'tl' || northPos === 'tr' ? padTop + margin : padTop + mapH - margin - boxH;
      const nx = bx + boxW / 2;
      const ny = by + boxH / 2 + 6 * scale;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = Math.max(1, innerBorderWidth) * scale;
      ctx.strokeRect(bx, by, boxW, boxH);
      ctx.fillStyle = textColor;
      ctx.textAlign = 'center';
      ctx.font = `700 ${Math.round(Math.max(10, northSize * 0.42) * scale)}px Georgia, serif`;
      ctx.fillText('N', nx, by + 13 * scale);
      const r = (northSize * 0.44) * scale;
      if (northStyle === 'compass') {
        ctx.beginPath();
        ctx.arc(nx, ny, r, 0, Math.PI * 2);
        ctx.stroke();
        paintSplitNeedle(ctx, nx, ny - r, r * 0.25, ny + r * 0.15, ny);
      } else if (northStyle === 'minimal') {
        ctx.lineWidth = 2 * scale;
        ctx.beginPath();
        ctx.moveTo(nx, ny + r);
        ctx.lineTo(nx, ny - r);
        ctx.moveTo(nx - r * 0.55, ny - r * 0.25);
        ctx.lineTo(nx, ny - r);
        ctx.lineTo(nx + r * 0.55, ny - r * 0.25);
        ctx.stroke();
      } else if (northStyle === 'star') {
        ctx.beginPath();
        ctx.moveTo(nx, ny - r);
        ctx.lineTo(nx + r * 0.3, ny - r * 0.3);
        ctx.lineTo(nx + r, ny);
        ctx.lineTo(nx + r * 0.3, ny + r * 0.3);
        ctx.lineTo(nx, ny + r);
        ctx.lineTo(nx - r * 0.3, ny + r * 0.3);
        ctx.lineTo(nx - r, ny);
        ctx.lineTo(nx - r * 0.3, ny - r * 0.3);
        ctx.closePath();
        ctx.fill();
      } else {
        paintSplitNeedle(ctx, nx, ny - r, r * 0.65, ny + r, ny + r * 0.55);
      }
    }

    // Metric Scale Bar at chosen corner & style
    if (showScale) {
      const sw = scaleInfo.px * scale;
      const boxW = sw + 30 * scale;
      const boxH = 28 * scale;
      const margin = 12 * scale;
      const bx = scalePos === 'tl' || scalePos === 'bl' ? padX + margin : padX + mapW - margin - boxW;
      const by = scalePos === 'tl' || scalePos === 'tr' ? padTop + margin : padTop + mapH - margin - boxH;
      const sx = bx + 10 * scale;
      const sy = by + 16 * scale;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = Math.max(1, innerBorderWidth) * scale;
      ctx.strokeRect(bx, by, boxW, boxH);
      ctx.fillStyle = textColor;
      ctx.font = `600 ${Math.round(Math.max(8.5, bodySize - 1.5) * scale)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.fillText('0', sx, sy - 4 * scale);
      ctx.textAlign = 'center';
      ctx.fillText(scaleInfo.halfLabel, sx + sw / 2, sy - 4 * scale);
      ctx.textAlign = 'right';
      ctx.fillText(scaleInfo.label, sx + sw + 10 * scale, sy - 4 * scale);
      if (scaleStyle === 'line') {
        ctx.lineWidth = 1.6 * scale;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx, sy + 6 * scale);
        ctx.lineTo(sx + sw, sy + 6 * scale);
        ctx.lineTo(sx + sw, sy);
        ctx.moveTo(sx + sw / 2, sy + 2 * scale);
        ctx.lineTo(sx + sw / 2, sy + 6 * scale);
        ctx.stroke();
      } else if (scaleStyle === 'segments') {
        const segW = sw / 4;
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = i % 2 === 0 ? borderColor : '#FFFFFF';
          ctx.fillRect(sx + i * segW, sy, segW, 6 * scale);
        }
        ctx.strokeRect(sx, sy, sw, 6 * scale);
      } else {
        ctx.fillStyle = borderColor;
        ctx.fillRect(sx, sy, sw / 2, 6 * scale);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(sx + sw / 2, sy, sw / 2, 6 * scale);
        ctx.strokeRect(sx, sy, sw, 6 * scale);
      }
    }

    // Paper Cartographic Legend (top-right inside neatline when enabled)
    const visibleLayers = layers.filter((l) => l.visible);
    if (showLegend && visibleLayers.length > 0) {
      const legW = 160 * scale;
      const rowH = 18 * scale;
      const legH = (30 + visibleLayers.length * 26) * scale;
      const lx = padX + mapW - legW - 12 * scale;
      const ly = padTop + 12 * scale;
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.fillRect(lx, ly, legW, legH);
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = Math.max(1, innerBorderWidth) * scale;
      ctx.strokeRect(lx, ly, legW, legH);
      ctx.fillStyle = textColor;
      ctx.textAlign = 'left';
      ctx.font = `700 ${Math.round(Math.max(10, bodySize) * scale)}px ${activeFontFamily}`;
      ctx.fillText(effectiveLegendTitle, lx + 8 * scale, ly + 16 * scale);
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1 * scale;
      ctx.beginPath();
      ctx.moveTo(lx + 8 * scale, ly + 21 * scale);
      ctx.lineTo(lx + legW - 8 * scale, ly + 21 * scale);
      ctx.stroke();

      visibleLayers.forEach((lyr, idx) => {
        const iy = ly + (34 + idx * 26) * scale;
        const label = (legendAliases[lyr.id] ?? lyr.name).slice(0, 18);
        ctx.fillStyle = lyr.layerType === 'raster' ? '#10B981' : lyr.style.color;
        ctx.fillRect(lx + 8 * scale, iy - 8 * scale, 12 * scale, 9 * scale);
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 0.8 * scale;
        ctx.strokeRect(lx + 8 * scale, iy - 8 * scale, 12 * scale, 9 * scale);
        ctx.fillStyle = textColor;
        ctx.font = `600 ${Math.round(Math.max(9, bodySize - 1) * scale)}px ${activeFontFamily}`;
        ctx.fillText(label, lx + 25 * scale, iy);
        void rowH;
      });
    }

    // Custom Draggable On-Map Text Annotations
    for (const anno of annotations) {
      const ax = padX + (anno.xPct / 100) * mapW;
      const ay = padTop + (anno.yPct / 100) * mapH;
      const fSize = Math.round(anno.fontSize * scale);
      ctx.font = `${anno.bold ? 700 : 400} ${fSize}px ${activeFontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const metrics = ctx.measureText(anno.text);
      if (anno.hasBg) {
        const padW = 8 * scale;
        const padH = 4 * scale;
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.fillRect(ax - metrics.width / 2 - padW, ay - fSize / 2 - padH, metrics.width + padW * 2, fSize + padH * 2);
        ctx.strokeStyle = 'rgba(15,23,42,0.35)';
        ctx.lineWidth = 1 * scale;
        ctx.strokeRect(ax - metrics.width / 2 - padW, ay - fSize / 2 - padH, metrics.width + padW * 2, fSize + padH * 2);
      }
      ctx.fillStyle = anno.color;
      ctx.fillText(anno.text, ax, ay);
    }
    ctx.textBaseline = 'alphabetic';

    // Editable CRS Footer
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'center';
    ctx.font = `400 ${Math.round(Math.max(9, bodySize - 1) * scale)}px ${activeFontFamily}`;
    ctx.fillText(effectiveCrsNote, outW / 2, outH - Math.round(14 * scale));

    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `study-area-layout-300dpi-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div
      className={`map-stage ${viewMode === 'gee' ? 'is-gee' : ''} ${viewMode === 'layout' ? `is-layout ${paperPreset === 'fill' ? 'is-fullbleed' : 'has-paper-margin'}` : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const catRaw = e.dataTransfer.getData(CATALOG_DRAG_MIME);
        if (catRaw && onDropCatalogItem) {
          try {
            const parsed = JSON.parse(catRaw);
            if (parsed?.path) {
              onDropCatalogItem(parsed);
              return;
            }
          } catch {}
        }
        if (e.dataTransfer.files?.length) onDropFiles(e.dataTransfer.files);
      }}
    >
      {(basemap === 'carto-dark' || basemap === 'carto-light') &&
        <a className="esri-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">{researchCredit}</a>}
      {activeEsri && <a className="esri-credit" target="_blank" rel="noopener noreferrer"
        title="查看底图说明与数据来源" href={activeEsri.creditUrl}>
          {(lowerDetail || Math.round(liveZoom+1)>activeEsri.maxzoom) && '底图已放大显示 · '}
          Esri · {activeEsri.english} ↗
        </a>}
      {activeEsri&&failedBasemap===basemap&&<div className="esri-retry" role="alert">
        <span>部分 Esri 瓦片加载失败，请检查网络</span>
        <button onClick={()=>setRetryBasemap(v=>v+1)}>重试</button>
        <button onClick={()=>selectBasemap('osm')}>改用 OpenStreetMap</button>
      </div>}
      {/* Unified Responsive Top Map HUD (Never clips even in narrow Split view) */}
      <div className="map-hud-shell">
        <MapToolbar zh={t.viewData==='数据视图'} view={viewMode==='data'&&terrain3d?'terrain':viewMode} tool={tool}
          onView={next=>{
            setTool(null);setGeeTool('pan');
            if(next==='layout'&&onOpenCartographyStudio){onOpenCartographyStudio();return}
            setViewMode(next==='terrain'?'data':next);
            setTerrain3d(next==='terrain');
          }}
          onTool={next=>{setTool(next);if(next==='swipe'&&terrain3d)setTerrain3d(false)}}
          publicData={onOpenPublicDataHub?()=>{
            const b=mapRef.current?.getBounds();if(!b)return;
            onOpenPublicDataHub([Math.max(-180,b.getWest()),Math.max(-90,b.getSouth()),Math.min(180,b.getEast()),Math.min(90,b.getNorth())]);
          }:undefined}
          accuracy={onOpenAccuracyLab}
        />
        {viewMode === 'data' && terrain3d && (
          <div className="map-hud-group terrain-hud-bar">
            <label className="style-field">
              <span>{t.terrainExag}</span>
              <input
                type="range"
                min={0.5}
                max={4}
                step={0.1}
                value={terrainExag}
                onChange={(e) => setTerrainExag(Number(e.target.value))}
              />
              <em>{terrainExag.toFixed(1)}×</em>
            </label>
            <label className="style-field">
              <span>{t.terrainPitch}</span>
              <input
                type="range"
                min={0}
                max={75}
                step={2}
                value={terrainPitch}
                onChange={(e) => setTerrainPitch(Number(e.target.value))}
              />
              <em>{terrainPitch}°</em>
            </label>
            <button className="hud-pill" onClick={() => { setTerrainPitch(0); mapRef.current?.easeTo({ pitch: 0, bearing: 0, duration: 350 }); }}>俯视</button>
            <button className="hud-pill" onClick={() => { setTerrainPitch(45); mapRef.current?.easeTo({ pitch: 45, bearing: -20, duration: 380 }); }}>45° 鸟瞰</button>
            <button className="hud-pill" onClick={() => { setTerrainPitch(64); mapRef.current?.easeTo({ pitch: 64, bearing: -35, duration: 380 }); }}>60° 天际线</button>
            <button className="hud-pill" onClick={() => { const b = (mapRef.current?.getBearing() || 0) + 45; mapRef.current?.easeTo({ bearing: b, duration: 320 }); }}>旋转 +45°</button>
          </div>
        )}

        {viewMode === 'layout' && (
          <div className="map-hud-group">
            <select
              className="hud-select"
              value={paperPreset}
              onChange={(e) => setPaperPreset(e.target.value as PaperPreset)}
            >
              <option value="fill">{t.layoutPaperFill}</option>
              <option value="a4l">{t.layoutPaperA4L}</option>
              <option value="a4p">{t.layoutPaperA4P}</option>
              <option value="square">{t.layoutPaperSquare}</option>
            </select>
            <button
              className={`hud-pill ${showGrid ? 'active' : ''}`}
              onClick={() => setShowGrid((v) => !v)}
              title={t.layoutToggleGrid}
            >
              <Grid3X3 size={11} />
            </button>
            <button
              className={`hud-pill ${showNorth ? 'active' : ''}`}
              onClick={() => setShowNorth((v) => !v)}
              title={t.layoutToggleNorth}
            >
              <Compass size={11} />
            </button>
            <button
              className={`hud-pill ${showLegend ? 'active' : ''}`}
              onClick={() => setShowLegend((v) => !v)}
            >
              {t.layoutToggleLegend}
            </button>
            <button
              className={`hud-pill ${showScale ? 'active' : ''}`}
              onClick={() => setShowScale((v) => !v)}
            >
              {t.layoutToggleScale}
            </button>
            <button className="hud-pill" onClick={addAnnotation} title={t.layoutLabelHint}>
              <Type size={11} style={{ verticalAlign: '-1.5px', marginRight: 3 }} />
              {t.layoutAddLabel}
            </button>
            <button
              className={`hud-pill ${showStyleBar ? 'active' : ''}`}
              onClick={() => setShowStyleBar((v) => !v)}
            >
              <SlidersHorizontal size={11} style={{ verticalAlign: '-1.5px', marginRight: 3 }} />
              {t.layoutStyleBtn}
            </button>
          </div>
        )}

        {viewMode !== 'gee' && (
        <div ref={gallery} className="map-hud-group basemap-gallery" style={{ position: 'relative' }}>
          {BASEMAP_META.find((m) => m.id === basemap)?.supportsLabelToggle && (
            <button
              className={`hud-pill ${!showBasemapLabels ? 'active' : ''}`}
              onClick={() => setShowBasemapLabels((v) => !v)}
              title="切换此底图的独立标注或路网"
            >
              {showBasemapLabels ? '隐藏注记/路网' : '显示注记/路网'}
            </button>
          )}
          <button
            className={`hud-pill ${basemapMenuOpen ? 'active' : ''}`}
            onClick={() => setBasemapMenuOpen((v) => !v)}
            title="切换多源在线底图（天地图 / 高德 / 百度 / Google / Esri / 自定义 XYZ）"
          >
            {BASEMAP_META.find((m) => m.id === basemap)?.label.replace(/\s*\([^)]*\)/g, '') || t.basemapDark} ▾
          </button>

          {basemapMenuOpen && (
            <div className="basemap-popover" onClick={(e) => e.stopPropagation()}>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '5px 8px 7px', borderBottom: '1px solid var(--border-subtle)', fontSize: 11.5, cursor: 'pointer' }}>
                <span>叠加独立标注与路网（支持的底图）</span>
                <input
                  type="checkbox"
                  checked={showBasemapLabels}
                  onChange={(e) => setShowBasemapLabels(e.target.checked)}
                />
              </label>
              <input type="search" autoFocus className="prop-input basemap-search" aria-label="搜索底图"
                value={basemapSearch} onChange={e=>{setBasemapSearch(e.target.value);e.currentTarget.parentElement!.scrollTop=0;}}
                placeholder="搜索底图名称或坐标系" />
              {!filteredBases.length && <div className="basemap-group-title">没有匹配的底图</div>}
              {Array.from(new Set(filteredBases.map(m=>m.group))).map((grp) => (
                <div key={grp} className="basemap-group">
                  <div className="basemap-group-title">{grp}</div>
                  {filteredBases.filter((m) => m.group === grp).map((m) => (
                    <button
                      key={m.id} data-basemap={m.id} aria-pressed={basemap===m.id}
                      className={`basemap-item ${basemap === m.id ? 'active' : ''}`}
                      onClick={() => {
                        if (m.id===basemap&&failedBasemap===basemap)setRetryBasemap(v=>v+1);
                        selectBasemap(m.id);
                        if (m.id !== 'custom-xyz' && !m.id.startsWith('tianditu')) setBasemapMenuOpen(false);
                      }}
                    >
                      <span>{m.label}</span>
                      <span className="basemap-crs-tag">{m.crs}</span>
                    </button>
                  ))}
                </div>
              ))}
              {basemap === 'custom-xyz' && (
                <div className="basemap-extra">
                  <span className="prop-label">自定义 XYZ 瓦片地址</span>
                  <input
                    className="prop-input"
                    style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}
                    placeholder="https://example.com/{z}/{x}/{y}.png"
                    value={customXyzUrl}
                    onChange={(e) => {
                      setCustomXyzUrl(e.target.value);
                      try { localStorage.setItem('gis_studio_custom_xyz', e.target.value); } catch {}
                    }}
                  />
                </div>
              )}
            </div>
          )}

          <div style={{ width: 1, height: 14, background: 'var(--border-strong)', margin: '0 2px' }} />
          <button
            className={`hud-pill ${viewMode === 'layout' ? 'active' : ''}`}
            onClick={handleExportPng}
            title={viewMode === 'layout' ? t.layoutExport300 : t.exportPngTitle}
          >
            <Camera size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
            {viewMode === 'layout' ? t.layoutExport300 : 'PNG'}
          </button>
        </div>
        )}
      </div>

      {/* 1:1 Authentic Python geemap 0.38.1 (geemap.Map() / ipyleaflet) UI */}
      {viewMode === 'gee' && (
        <>
          {/* TOP-LEFT geemap Control Stack: SearchBar -> ZoomControl -> FullScreenControl -> MapDrawControl */}
          <div className="geemap-tl-stack">
            {/* 1. geemap SearchBar */}
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 5 }}>
              <div className="geemap-ctrl-group">
                <button
                  className={`geemap-ctrl-btn ${geeSearchOpen ? 'active' : ''}`}
                  onClick={() => setGeeSearchOpen((v) => !v)}
                  title="Search location / lat,lon (geemap SearchBar)"
                >
                  <Search size={14} />
                </button>
              </div>
              {geeSearchOpen && (
                <form
                  className="geemap-search-box"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const q = geeSearchText.trim();
                    if (!q) return;
                    const coordMatch = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
                    if (coordMatch && mapRef.current) {
                      const a = Number(coordMatch[1]);
                      const b = Number(coordMatch[2]);
                      const [lon, lat] = Math.abs(a) <= 90 && Math.abs(b) > 90 ? [b, a] : [a, b];
                      mapRef.current.flyTo({ center: [lon, lat], zoom: 11, duration: 700 });
                      setGeeToast(`已飞往坐标 (${lon.toFixed(4)}, ${lat.toFixed(4)})`);
                      setGeeSearchOpen(false);
                      return;
                    }
                    try {
                      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=zh&format=json`);
                      const d = await r.json();
                      const hit = d?.results?.[0];
                      if (hit && mapRef.current) {
                        mapRef.current.flyTo({ center: [hit.longitude, hit.latitude], zoom: 11, duration: 750 });
                        setGeeToast(`已定位：${hit.name} (${hit.longitude.toFixed(4)}, ${hit.latitude.toFixed(4)})`);
                        setGeeSearchOpen(false);
                      } else {
                        setGeeToast(`未找到地名：${q}`);
                      }
                    } catch {
                      setGeeToast('地名检索请求失败');
                    }
                  }}
                >
                  <input
                    autoFocus
                    placeholder="地名或 lon,lat..."
                    value={geeSearchText}
                    onChange={(e) => setGeeSearchText(e.target.value)}
                  />
                  <button type="submit">Go</button>
                </form>
              )}
            </div>

            {/* 2. geemap ZoomControl (+ / -) */}
            <div className="geemap-ctrl-group">
              <button className="geemap-ctrl-btn" onClick={() => mapRef.current?.zoomIn({ duration: 220 })} title="Zoom in">
                <Plus size={14} />
              </button>
              <button className="geemap-ctrl-btn" onClick={() => mapRef.current?.zoomOut({ duration: 220 })} title="Zoom out">
                <Minus size={14} />
              </button>
            </div>

            {/* 3. geemap FullScreenControl */}
            <div className="geemap-ctrl-group">
              <button
                className={`geemap-ctrl-btn ${geeFullscreen ? 'active' : ''}`}
                onClick={() => {
                  const el = mapBoxRef.current?.parentElement;
                  if (!el) return;
                  if (!document.fullscreenElement) {
                    void el.requestFullscreen?.().then(() => setGeeFullscreen(true)).catch(() => {});
                  } else {
                    void document.exitFullscreen?.().then(() => setGeeFullscreen(false)).catch(() => {});
                  }
                }}
                title="View Fullscreen (geemap FullScreenControl)"
              >
                {geeFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
            </div>

            {/* 4. geemap MapDrawControl (exact ipyleaflet DrawControl vertical bar) */}
            <div className="geemap-ctrl-group">
              {([
                ['pan', Hand, '漫游平移 (Pan)'],
                ['line', TrendingUp, 'Draw a polyline (ee.Geometry.LineString)'],
                ['poly', PenTool, 'Draw a polygon (ee.Geometry.Polygon)'],
                ['rect', Square, 'Draw a rectangle (ee.Geometry.Rectangle)'],
                ['point', MapPin, 'Draw a marker (ee.Geometry.Point)'],
              ] as const).map(([tid, Icon, tip]) => (
                <button
                  key={tid}
                  className={`geemap-ctrl-btn ${geeTool === tid ? 'active' : ''}`}
                  onClick={() => {
                    setGeeTool(tid);
                    setGeeDraftPts([]);
                    if (tid === 'point') setGeeToast('点击地图添加标点 → 同步至 Map.user_roi (Point)');
                    else if (tid === 'line') setGeeToast('点击折线顶点，点下方 ✓ 完成 → Map.user_roi (LineString)');
                    else if (tid === 'poly') setGeeToast('点击多边形顶点，点下方 ✓ 完成 → Map.user_roi (Polygon)');
                    else if (tid === 'rect') setGeeToast('点击对角两点绘制矩形 → Map.user_roi (Rectangle)');
                    else setGeeToast(null);
                  }}
                  title={tip}
                >
                  <Icon size={13} />
                </button>
              ))}
              {((geeTool === 'poly' && geeDraftPts.length >= 3) || (geeTool === 'line' && geeDraftPts.length >= 2)) && (
                <button
                  className="geemap-ctrl-btn confirm"
                  title="完成绘制并同步至 Python Map.user_roi"
                  onClick={async () => {
                    if (geeTool === 'line') {
                      const pts = [...geeDraftPts];
                      setGeeDraftPts([]);
                      setGeeTool('pan');
                      const r = await syncGeeRoiApi({ type: 'LineString', coordinates: pts });
                      setGeeGeometries((prev) => [...prev, { id: `g_${Date.now()}`, name: `line_${prev.length + 1}`, type: 'LineString', coords: pts, code: r.code }]);
                      setGeeRoiCode(r.code);
                      setGeeToast('LineString 已同步至 Python Map.user_roi & roi');
                    } else {
                      const pts = [...geeDraftPts];
                      const ring = [...pts, pts[0]];
                      setGeeRoiCoords(pts);
                      setGeeDraftPts([]);
                      setGeeTool('pan');
                      const r = await syncGeeRoiApi({ type: 'Polygon', coordinates: [ring] });
                      setGeeGeometries((prev) => [...prev, { id: `g_${Date.now()}`, name: `roi_${prev.length + 1}`, type: 'Polygon', coords: pts, code: r.code }]);
                      setGeeRoiCode(r.code);
                      setGeeToast('Polygon 已同步至 Python Map.user_roi & roi');
                    }
                  }}
                >
                  <Check size={14} />
                </button>
              )}
              <button
                className="geemap-ctrl-btn danger"
                title="Clear drawn features (清除绘制的几何/ROI)"
                onClick={() => {
                  setGeeGeometries([]);
                  setGeeRoiCoords(null);
                  setGeeRoiCode('');
                  setGeeDraftPts([]);
                  setMeasurePts([]);
                  setGeeToast('已清空所有绘制几何与测距标注');
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>

          {/* TOP-RIGHT geemap GridBox: LayerManager + Collapsible Toolbar (exact geemap 0.38.1) */}
          <div className="geemap-tr-stack">
            {/* 1. geemap LayerManager */}
            <div className="geemap-card">
              <button
                className="geemap-card-head"
                onClick={() => {
                  setGeeLayersOpen((v) => !v);
                  setGeeBasemapOpen(false);
                  setGeeSettingsOpen(false);
                }}
                title="geemap LayerManager"
              >
                <Layers size={13} />
                <span>Layers ({layers.filter((l) => l.layerType === 'tile').length + 1})</span>
                <span className="geemap-caret">{geeLayersOpen ? '▾' : '▸'}</span>
              </button>
              {geeLayersOpen && (
                <div className="geemap-card-body">
                  {/* Base layer row */}
                  <div className="geemap-layer-row">
                    <input type="checkbox" checked readOnly />
                    <span className="geemap-layer-name">
                      {BASEMAP_META.find((m) => m.id === basemap)?.label.replace(/\s*\([^)]*\)/g, '') || 'OpenStreetMap'}
                    </span>
                    <button
                      className="geemap-mini-btn"
                      onClick={() => { setGeeBasemapOpen((v) => !v); setGeeLayersOpen(false); }}
                      title="切换底图"
                    >
                      切换
                    </button>
                  </div>
                  {/* Drawn user_roi geometries */}
                  {geeGeometries.map((g) => (
                    <div key={g.id} className="geemap-layer-row">
                      <input type="checkbox" checked readOnly />
                      <span className="geemap-layer-name" style={{ fontFamily: 'var(--font-mono)' }}>{g.name} ({g.type})</span>
                      <button
                        className="geemap-mini-btn"
                        onClick={() => onInsertCode?.(g.code, 'gee_roi.py')}
                        title="将 ee.Geometry 代码插入编辑器"
                      >
                        代码
                      </button>
                    </div>
                  ))}
                  {/* Pushed GEE ee.Image tile layers */}
                  {layers.filter((l) => l.layerType === 'tile').length === 0 ? (
                    <div className="geemap-layer-hint">
                      在编辑器、Notebook 或智能体中运行 <code>Map.addLayer(img, vis, 'name')</code> 后，图层将实时出现在此列表。
                    </div>
                  ) : (
                    layers.filter((l) => l.layerType === 'tile').map((lyr) => (
                      <div key={lyr.id} className="geemap-layer-item">
                        <div className="geemap-layer-row">
                          <input type="checkbox" checked={lyr.visible} onChange={() => onToggleLayerVisibility?.(lyr.id)} />
                          <span className="geemap-layer-name" title={lyr.name}>{lyr.name}</span>
                          <button
                            className="geemap-icon-xs"
                            title="可视化参数 (VisParams: Bands / Min / Max / Palette)"
                            onClick={() => setGeeVisEditLayer(geeVisEditLayer === lyr.name ? null : lyr.name)}
                          >
                            <Settings size={11} />
                          </button>
                          <button
                            className="geemap-icon-xs"
                            title="导出本地 GeoTIFF 并归档到结果仓库"
                            onClick={async () => {
                              try {
                                setGeeToast(`正在从 GEE 导出 ${lyr.name}.tif ...`);
                                const r = await exportGeeGeoTiffApi({
                                  layerName: lyr.name,
                                  bounds: liveBounds.map((v) => Number(v.toFixed(4))) as [number, number, number, number],
                                  scale: 30,
                                });
                                onLayersUpdated?.(r.layers);
                                onVaultChanged?.();
                                setGeeToast(`已导出 GeoTIFF 并存入结果仓库：${lyr.name}`);
                              } catch (err) {
                                setGeeToast(String(err instanceof Error ? err.message : err));
                              }
                            }}
                          >
                            <Download size={11} />
                          </button>
                        </div>
                        <input
                          className="geemap-opacity-slider"
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={lyr.style.opacity}
                          onChange={(e) => onChangeLayerOpacity?.(lyr.id, Number(e.target.value))}
                        />
                        {geeVisEditLayer === lyr.name && (
                          <div className="geemap-vis-box">
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
                              <input placeholder="min (0)" value={geeVisMin} onChange={(e) => setGeeVisMin(e.target.value)} />
                              <input placeholder="max (3000)" value={geeVisMax} onChange={(e) => setGeeVisMax(e.target.value)} />
                            </div>
                            <input placeholder="bands (B4,B3,B2)" value={geeVisBands} onChange={(e) => setGeeVisBands(e.target.value)} />
                            <input placeholder="palette (#d73027,#fee08b,#1a9850)" value={geeVisPalette} onChange={(e) => setGeeVisPalette(e.target.value)} />
                            <button
                              className="geemap-apply-btn"
                              onClick={async () => {
                                const vis: Record<string, unknown> = { min: Number(geeVisMin), max: Number(geeVisMax) };
                                const bArr = geeVisBands.split(',').map((s) => s.trim()).filter(Boolean);
                                if (bArr.length) vis.bands = bArr;
                                const pArr = geeVisPalette.split(',').map((s) => s.trim()).filter(Boolean);
                                if (pArr.length) vis.palette = pArr;
                                try {
                                  const r = await updateGeeLayerVisApi({ layerName: lyr.name, visParams: vis });
                                  onLayersUpdated?.(r.layers);
                                  setGeeVisEditLayer(null);
                                  setGeeToast(`已应用 GEE VisParams：${lyr.name}`);
                                } catch (err) {
                                  setGeeToast(String(err instanceof Error ? err.message : err));
                                }
                              }}
                            >
                              Apply
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* 2. geemap Toolbar (exact geemap 0.38.1 main_tools + extra_tools grid) */}
            <div className="geemap-card">
              <div className="geemap-toolbar-bar">
                <button
                  className={`geemap-tb-btn ${geeToolbarOpen ? 'active' : ''}`}
                  onClick={() => setGeeToolbarOpen((v) => !v)}
                  title="geemap Toolbar (点击折叠/展开工具箱)"
                >
                  <Wrench size={13} />
                </button>
                {geeToolbarOpen && (
                  <>
                    <button
                      className={`geemap-tb-btn ${geeTool === 'inspect' ? 'active' : ''}`}
                      onClick={() => {
                        const next = geeTool === 'inspect' ? 'pan' : 'inspect';
                        setGeeTool(next);
                        setGeeToast(next === 'inspect' ? 'Inspector 已开启：点击地图查询 GEE 云端波段值' : null);
                      }}
                      title="Inspector (点击查询云端 GEE 像元值)"
                    >
                      <Crosshair size={13} />
                    </button>
                    <button
                      className={`geemap-tb-btn ${spectrumProbeOn ? 'active' : ''}`}
                      onClick={() => {
                        setGeeTool('pan');setTool(spectrumProbeOn?null:'probe');
                        setGeeToast(!spectrumProbeOn ? 'Plotting 光谱探针已开启：点击影像像元查看多波段光谱' : null);
                      }}
                      title="Plotting (像元光谱曲线探针)"
                    >
                      <BarChart3 size={13} />
                    </button>
                    <button
                      className={`geemap-tb-btn ${geeSplitOn ? 'active' : ''}`}
                      onClick={() => setGeeSplitOn((v) => !v)}
                      title="Split-panel Map (卷帘对比)"
                    >
                      <SplitSquareHorizontal size={13} />
                    </button>
                    <button
                      className={`geemap-tb-btn ${geeBasemapOpen ? 'active' : ''}`}
                      onClick={() => {
                        setGeeBasemapOpen((v) => !v);
                        setGeeLayersOpen(false);
                        setGeeSettingsOpen(false);
                      }}
                      title="Change Basemap (切换 geemap 底图与标注)"
                    >
                      <MapIcon size={13} />
                    </button>
                    <button
                      className={`geemap-tb-btn ${geeJsModalOpen ? 'active' : ''}`}
                      onClick={() => setGeeJsModalOpen(true)}
                      title="Convert Earth Engine JavaScript to Python (真实调用 geemap.js_snippet_to_py)"
                    >
                      <Code2 size={13} />
                    </button>
                    <button
                      className={`geemap-tb-btn ${geeSettingsOpen ? 'active' : ''}`}
                      style={{ position: 'relative' }}
                      onClick={() => {
                        setGeeSettingsOpen((v) => !v);
                        setGeeLayersOpen(false);
                        setGeeBasemapOpen(false);
                      }}
                      title="GEE 账号授权 / Cloud Project / 代理与云端连接测试"
                    >
                      <Settings size={13} />
                      {!geeStatus.authenticated && (
                        <span
                          style={{
                            position: 'absolute',
                            top: 4,
                            right: 4,
                            width: 6,
                            height: 6,
                            borderRadius: '50%',
                            background: '#F59E0B',
                          }}
                        />
                      )}
                    </button>
                    <button
                      className="geemap-tb-btn"
                      onClick={() => setGeeToolbarExpanded((v) => !v)}
                      title={geeToolbarExpanded ? '收起更多 geemap 工具' : '展开更多 geemap 工具 (+)'}
                    >
                      {geeToolbarExpanded ? <Minus size={13} /> : <Plus size={13} />}
                    </button>
                  </>
                )}
              </div>

              {/* Extra geemap tools row when '+' clicked */}
              {geeToolbarOpen && geeToolbarExpanded && (
                <div className="geemap-toolbar-extra">
                  <button
                    className="geemap-tb-btn"
                    onClick={() => onCreateGeeNotebook?.()}
                    title="新建 GEE Jupyter Notebook (.ipynb)"
                  >
                    <BookOpen size={13} />
                  </button>
                  <button
                    className={`geemap-tb-btn ${geeTool === 'measure' ? 'active' : ''}`}
                    onClick={() => {
                      const next = geeTool === 'measure' ? 'pan' : 'measure';
                      setGeeTool(next);
                      if (next === 'measure') setGeeToast('测距/测面积已开启：连续点击地图节点测量距离与面积');
                      else setGeeToast(null);
                    }}
                    title="Measure distance & area (geemap MeasureControl)"
                  >
                    <Ruler size={13} />
                  </button>
                  <button
                    className="geemap-tb-btn"
                    onClick={() => {
                      const code = geeRoiCode || `roi = ee.Geometry.Rectangle([${liveBounds.map((v) => v.toFixed(4)).join(', ')}])\nMap.centerObject(roi, 11)`;
                      onInsertCode?.(code, 'gee_roi.py');
                      setGeeToast('已将当前视野/ROI ee.Geometry 代码写入编辑器');
                    }}
                    title="导出当前 ROI / 视野为 ee.Geometry Python 代码"
                  >
                    <Download size={13} />
                  </button>
                </div>
              )}
            </div>

            {/* First-time Unauthenticated GEE Onboarding Pill */}
            {!geeStatus.authenticated && !geeSettingsOpen && !geeAuthBannerDismissed && (
              <div className="geemap-card" style={{ width: 248, borderColor: '#F59E0B' }}>
                <div style={{ padding: '7px 9px', display: 'flex', flexDirection: 'column', gap: 6, background: '#FFFBEB', color: '#78350F', fontSize: 11 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 700 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <KeyRound size={12} color="#D97706" />
                      首次使用需授权 GEE 账号
                    </span>
                    <button className="geemap-icon-xs" onClick={() => setGeeAuthBannerDismissed(true)}><X size={10} /></button>
                  </div>
                  <div style={{ lineHeight: 1.45, color: '#92400E' }}>
                    底图浏览/画 ROI 可直接使用；调用云端遥感影像需先配置代理并完成一次 Google OAuth 授权。
                  </div>
                  <button
                    className="geemap-apply-btn"
                    style={{ background: '#D97706' }}
                    onClick={() => {
                      setGeeSettingsOpen(true);
                      setGeeLayersOpen(false);
                      setGeeBasemapOpen(false);
                    }}
                  >
                    去授权与配置
                  </button>
                </div>
              </div>
            )}

            {/* 3. geemap Change Basemap Popover */}
            {geeBasemapOpen && (
              <div className="geemap-card" style={{ width: 244 }}>
                <div className="geemap-card-head" style={{ justifyContent: 'space-between' }}>
                  <span>Basemap (geemap)</span>
                  <button className="geemap-icon-xs" onClick={() => setGeeBasemapOpen(false)}><X size={11} /></button>
                </div>
                <div className="geemap-card-body" style={{ maxHeight: 280, overflowY: 'auto' }}>
                  <label className="geemap-basemap-check">
                    <span>叠加路网与地名标注</span>
                    <input type="checkbox" checked={showBasemapLabels} onChange={(e) => setShowBasemapLabels(e.target.checked)} />
                  </label>
                  {BASEMAP_META.map((m) => (
                    <button
                      key={m.id}
                      className={`geemap-basemap-opt ${basemap === m.id ? 'active' : ''}`}
                      onClick={() => selectBasemap(m.id)}
                    >
                      <span>{m.label}</span>
                      <em>{m.crs}</em>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 4. GEE OAuth Auth / Project / Proxy / Connection Test Popover */}
            {geeSettingsOpen && (
              <div className="geemap-card" style={{ width: 274 }}>
                <div className="geemap-card-head" style={{ justifyContent: 'space-between' }}>
                  <span>GEE 账号授权与云端配置</span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                    <button
                      className="geemap-icon-xs"
                      title="刷新本机 GEE 授权状态"
                      onClick={() => {
                        void getGeeStatusApi()
                          .then((s) => {
                            setGeeStatus(s);
                            setGeeToast(s.authenticated ? '本机 GEE 凭据已就绪' : '尚未检测到 GEE 授权凭据');
                          })
                          .catch(() => {});
                      }}
                    >
                      <RefreshCw size={11} />
                    </button>
                    <button className="geemap-icon-xs" onClick={() => setGeeSettingsOpen(false)}><X size={11} /></button>
                  </div>
                </div>
                <div className="geemap-card-body" style={{ width: 272 }}>
                  <div style={{ display: 'flex', gap: 5, fontSize: 10.5, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className={`geemap-pill ${geeStatus.installed ? 'ok' : 'err'}`}>
                      Python {geeStatus.pythonVersion || '—'} · EE {geeStatus.installed ? geeStatus.version || '就绪' : '未安装'} · geemap {geeStatus.geemapVersion || '未检测'}
                    </span>
                    <span className={`geemap-pill ${geeStatus.authenticated ? 'ok' : 'warn'}`}>
                      {geeStatus.authenticated ? '已检测到本地凭据' : '未授权 (首次必填)'}
                    </span>
                    {geeAuthPolling && <span className="geemap-pill warn">等待浏览器授权...</span>}
                  </div>
                  <div className="geemap-vis-box">
                    <label style={{ fontSize: 10.5, color: '#475569', fontWeight: 600 }}>1. 本地代理（国内访问 Google 必填）</label>
                    <input placeholder="如 http://127.0.0.1:7890" value={geeProxy} onChange={(e) => setGeeProxy(e.target.value)} />
                    <label style={{ fontSize: 10.5, color: '#475569', fontWeight: 600 }}>2. Google Cloud Project ID（EE 项目 ID）</label>
                    <input placeholder="如 ee-yourname（GEE 控制台查看）" value={geeProject} onChange={(e) => setGeeProject(e.target.value)} />

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginTop: 2 }}>
                      <button
                        className="geemap-apply-btn"
                        style={{ background: geeStatus.authenticated ? '#475569' : '#D97706', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                        onClick={async () => {
                          setGeeTestMsg(null);
                          try {
                            const r = await authenticateGeeApi({ project: geeProject, proxy: geeProxy, force: geeStatus.authenticated });
                            setGeeAuthPolling(true);
                            setGeeTestMsg({ ok: true, text: r.message });
                          } catch (err) {
                            setGeeTestMsg({ ok: false, text: String(err instanceof Error ? err.message : err) });
                          }
                        }}
                      >
                        <KeyRound size={11} />
                        {geeStatus.authenticated ? '重新授权' : '一键授权 GEE'}
                      </button>
                      <button
                        className="geemap-apply-btn"
                        style={{ background: '#0F766E', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                        disabled={geeTestBusy}
                        onClick={async () => {
                          setGeeTestBusy(true);
                          setGeeTestMsg(null);
                          try {
                            const r = await testGeeConnectionApi({ project: geeProject, proxy: geeProxy });
                            setGeeStatus((prev) => ({ ...prev, authenticated: r.authenticated }));
                            setGeeTestMsg({ ok: r.ok, text: r.ok ? (r.message || 'GEE 云端连接成功') : (r.error || '连接失败') });
                          } catch (err) {
                            setGeeTestMsg({ ok: false, text: String(err instanceof Error ? err.message : err) });
                          } finally {
                            setGeeTestBusy(false);
                          }
                        }}
                      >
                        <Wifi size={11} />
                        {geeTestBusy ? '测试中...' : '测试云端连接'}
                      </button>
                    </div>

                    <button
                      className="geemap-apply-btn"
                      onClick={async () => {
                        await saveGeeConfigApi({ project: geeProject, proxy: geeProxy });
                        setGeeToast('已保存 GEE Project 与代理配置');
                        setGeeTestMsg({ ok: true, text: '配置已保存至本机，可点击「测试云端连接」验证。' });
                      }}
                    >
                      保存配置
                    </button>

                    {geeTestMsg && (
                      <div
                        style={{
                          marginTop: 2,
                          padding: '5px 7px',
                          borderRadius: 4,
                          fontSize: 10.5,
                          lineHeight: 1.45,
                          background: geeTestMsg.ok ? '#ECFDF5' : '#FEF2F2',
                          color: geeTestMsg.ok ? '#065F46' : '#991B1B',
                          border: `1px solid ${geeTestMsg.ok ? '#A7F3D0' : '#FECACA'}`,
                        }}
                      >
                        {geeTestMsg.text}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Real geemap.js_snippet_to_py() JS → Python Converter Modal */}
          {geeJsModalOpen && (
            <div className="geemap-modal-mask" onClick={() => setGeeJsModalOpen(false)}>
              <div className="geemap-modal" onClick={(e) => e.stopPropagation()}>
                <div className="geemap-modal-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                    <Code2 size={14} color="#0284C7" />
                    <span>geemap JS → Python 转换器 (geemap.js_snippet_to_py)</span>
                  </div>
                  <button className="geemap-icon-xs" onClick={() => setGeeJsModalOpen(false)}><X size={13} /></button>
                </div>
                <div className="geemap-modal-grid">
                  <div className="geemap-modal-col">
                    <label>输入 GEE JavaScript 代码</label>
                    <textarea value={geeJsInput} onChange={(e) => setGeeJsInput(e.target.value)} rows={10} />
                  </div>
                  <div className="geemap-modal-col">
                    <label>输出 Python geemap 代码</label>
                    <textarea
                      value={geePyOutput}
                      onChange={(e) => setGeePyOutput(e.target.value)}
                      rows={10}
                      placeholder="点击下方「转换为 Python」调用本机 geemap 0.38.1 实时转换..."
                    />
                  </div>
                </div>
                {geeJsError && <div className="geemap-modal-err">{geeJsError}</div>}
                <div className="geemap-modal-foot">
                  <button
                    className="geemap-apply-btn"
                    disabled={geeJsBusy}
                    onClick={async () => {
                      setGeeJsBusy(true);
                      setGeeJsError(null);
                      try {
                        const r = await convertGeeJsToPyApi(geeJsInput);
                        setGeePyOutput(r.code);
                      } catch (err) {
                        setGeeJsError(String(err instanceof Error ? err.message : err));
                      } finally {
                        setGeeJsBusy(false);
                      }
                    }}
                  >
                    {geeJsBusy ? '转换中...' : '转换为 Python (geemap)'}
                  </button>
                  {geePyOutput && (
                    <>
                      <button
                        className="geemap-mini-btn"
                        style={{ padding: '5px 10px', fontSize: 11.5 }}
                        onClick={() => {
                          onInsertCode?.(geePyOutput, 'gee_converted.py');
                          setGeeJsModalOpen(false);
                          setGeeToast('已将转换后的 geemap Python 代码写入编辑器');
                        }}
                      >
                        写入编辑器
                      </button>
                      <button
                        className="geemap-mini-btn"
                        style={{ padding: '5px 10px', fontSize: 11.5, background: '#10B981', color: '#fff', borderColor: '#10B981' }}
                        onClick={() => {
                          onInsertCode?.(geePyOutput, 'gee_converted.py');
                          onRunCode?.(geePyOutput);
                          setGeeJsModalOpen(false);
                        }}
                      >
                        <Play size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} />直接运行
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Interactive Split-Map Swipe Divider Overlay */}
          {geeSplitOn && (
            <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 18 }}>
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${geeSplitPct}%`,
                  width: 2,
                  background: '#38BDF8',
                  boxShadow: '0 0 12px rgba(56,189,248,0.85)',
                }}
              />
              <input
                type="range"
                min={5}
                max={95}
                value={geeSplitPct}
                onChange={(e) => {
                  const p = Number(e.target.value);
                  setGeeSplitPct(p);
                  const topRaster = layers.find((l) => l.visible && (l.layerType === 'tile' || l.layerType === 'raster'));
                  if (topRaster) onChangeLayerOpacity?.(topRaster.id, Number((p / 100).toFixed(2)));
                }}
                style={{
                  position: 'absolute',
                  left: '15%',
                  width: '70%',
                  bottom: 54,
                  pointerEvents: 'auto',
                  accentColor: '#38BDF8',
                }}
                title="拖动卷帘对比滑块调整上层遥感图层透视比例"
              />
            </div>
          )}

          {/* Measure Readout Card (geemap MeasureControl) */}
          {(geeTool === 'measure' || measurePts.length > 0) && (
            <div className="geemap-measure-readout">
              <Ruler size={12} color="#D97706" />
              {measureStats ? (
                <span>
                  距离 <b>{measureStats.distStr}</b>
                  {measureStats.count >= 3 ? <> · 面积 <b>{measureStats.areaStr}</b></> : null}
                  <em style={{ color: '#64748B', marginLeft: 5 }}>({measureStats.count} 点)</em>
                </span>
              ) : (
                <span>点击地图节点测量距离 / 面积 ({measurePts.length} 点)</span>
              )}
              <button
                className="geemap-mini-btn"
                onClick={() => { setGeeTool('pan'); }}
              >
                完成
              </button>
              <button
                className="geemap-mini-btn"
                onClick={() => { setMeasurePts([]); setGeeTool('pan'); }}
              >
                清除
              </button>
            </div>
          )}

          {/* Slim Bottom Toast Pill */}
          {(geeToast || geeRoiCode) && (
            <div className="geemap-toast-pill">
              <span>{geeToast || '已同步研究区 Map.user_roi'}</span>
              {geeRoiCode && (
                <button className="geemap-mini-btn" onClick={() => onInsertCode?.(geeRoiCode, 'gee_roi.py')}>
                  <Code2 size={10} style={{ verticalAlign: '-1px', marginRight: 2 }} />插入 roi 代码
                </button>
              )}
              <button className="geemap-icon-xs" onClick={() => { setGeeToast(null); if (!geeGeometries.length) setGeeRoiCode(''); }}><X size={10} /></button>
            </div>
          )}

          {/* Compact Bottom-Right GEE Cloud Inspector Readout */}
          {geeInspectRes && (
            <div style={{ position: 'absolute', right: 12, bottom: 38, zIndex: 24, width: 270, background: 'rgba(255,255,255,0.96)', border: '1px solid #0284C7', borderRadius: 6, padding: '8px 10px', color: '#0F172A', fontSize: 11, boxShadow: '0 6px 22px rgba(0,0,0,0.22)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <b style={{ color: '#0284C7' }}>Inspector ({geeInspectRes.lon}, {geeInspectRes.lat})</b>
                <button className="geemap-icon-xs" onClick={() => setGeeInspectRes(null)}><X size={10} /></button>
              </div>
              {Object.keys(geeInspectRes.layers).length === 0 ? (
                <div style={{ color: '#64748B' }}>当前无活跃 GEE 图层（运行 Map.addLayer 后点击即可查询云端波段值）</div>
              ) : (
                Object.entries(geeInspectRes.layers).map(([ln, vals]) => (
                  <div key={ln} style={{ marginTop: 4, paddingTop: 4, borderTop: '1px solid #E2E8F0' }}>
                    <div style={{ fontWeight: 600, color: '#1E293B', marginBottom: 2 }}>{ln}</div>
                    <pre style={{ margin: 0, fontSize: 10.5, color: '#0369A1', whiteSpace: 'pre-wrap' }}>{JSON.stringify(vals, null, 2)}</pre>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Subtle Authentic geemap Bottom-Right Attribution */}
          <div className="geemap-attrib">
            geemap 0.38.1 · {BASEMAP_META.find((m) => m.id === basemap)?.label.replace(/\s*\([^)]*\)/g, '') || 'OpenStreetMap'}
          </div>
        </>
      )}

      {/* Sleek Per-Map-Type Adaptive Custom Scale Bar (replaces ugly MapLibre default ScaleControl!) */}
      {viewMode !== 'layout' && (
        <div className={`adaptive-scale-dock theme-${scaleTheme}`}>
          {scaleTheme === 'gee' ? (
            <>
              <div className="geemap-scale-dual">
                <div className="geemap-scale-line top" style={{ width: Math.min(96, scaleInfo.px) }}>
                  {scaleInfo.label}
                </div>
                <div className="geemap-scale-line bot" style={{ width: Math.min(96, scaleInfo.miPx) }}>
                  {scaleInfo.miLabel}
                </div>
              </div>
              <button
                className={`geemap-measure-btn ${geeTool === 'measure' ? 'active' : ''}`}
                onClick={() => {
                  const next = geeTool === 'measure' ? 'pan' : 'measure';
                  setGeeTool(next);
                  if (next === 'measure') setGeeToast('测距/测面积已开启：点击地图添加测点');
                  else setGeeToast(null);
                }}
                title="Measure distances and areas (geemap MeasureControl)"
              >
                <Ruler size={11} />
                <span>测距</span>
              </button>
            </>
          ) : scaleTheme === 'satellite' ? (
            <div className="scale-sat-box">
              <div className="scale-sat-labels" style={{ width: scaleInfo.px }}>
                <span>0</span>
                <span>{scaleInfo.halfLabel}</span>
                <span>{scaleInfo.label}</span>
              </div>
              <div className="scale-sat-bar" style={{ width: scaleInfo.px }}>
                <span className="scale-sat-mid" />
              </div>
              <span className="scale-rf-tag sat">{scaleInfo.rfLabel}</span>
            </div>
          ) : scaleTheme === 'dark' ? (
            <div className="scale-dark-box">
              <div className="scale-dark-labels" style={{ width: scaleInfo.px }}>
                <span>0</span>
                <span>{scaleInfo.halfLabel}</span>
                <span>{scaleInfo.label}</span>
              </div>
              <div className="scale-dark-bar" style={{ width: scaleInfo.px }}>
                <i className="seg-a" />
                <i className="seg-b" />
                <i className="seg-a" />
                <i className="seg-b" />
              </div>
              <span className="scale-rf-tag dark">
                {terrain3d ? '3D · ' : ''}{scaleInfo.rfLabel}
              </span>
            </div>
          ) : (
            <div className="scale-light-box">
              <div className="scale-light-labels" style={{ width: scaleInfo.px }}>
                <span>0</span>
                <span>{scaleInfo.halfLabel}</span>
                <span>{scaleInfo.label}</span>
              </div>
              <div className="scale-light-bar" style={{ width: scaleInfo.px }}>
                <i className="seg-a" />
                <i className="seg-b" />
                <i className="seg-a" />
                <i className="seg-b" />
              </div>
              <span className="scale-rf-tag light">{scaleInfo.rfLabel}</span>
            </div>
          )}
        </div>
      )}

      {/* Interactive ROI Polygon Drawing Toolbar */}
      {roiDrawMode && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            transform: 'translateX(-50%)',
            top: 48,
            zIndex: 30,
            background: 'rgba(11,18,32,0.94)',
            border: '1px solid #38BDF8',
            borderRadius: 8,
            padding: '8px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            color: '#F8FAFC',
            fontSize: 12,
            boxShadow: '0 12px 32px rgba(0,0,0,0.5)',
          }}
        >
          <PenTool size={13} color="#38BDF8" />
          <b>手绘 {roiDrawMode.toUpperCase()} ROI 样本</b>
          <select
            className="select-sm"
            value={roiClassId}
            onChange={(e) => setRoiClassId(Number(e.target.value))}
          >
            {(roiDrawMode === 'lcz'
              ? [
                  [1, 'LCZ 1 紧凑高层', '#8C0000'],
                  [2, 'LCZ 2 紧凑中层', '#D10000'],
                  [5, 'LCZ 5 开阔中层', '#FF6600'],
                  [10, 'LCZ 10 重工业区', '#555555'],
                  [11, 'LCZ A 茂密林地', '#006A00'],
                  [16, 'LCZ F 裸土沙地', '#FBF7AE'],
                  [17, 'LCZ G 水体', '#3B82F6'],
                ]
              : [
                  [1, '建设用地', '#E11D48'],
                  [2, '林地', '#15803D'],
                  [3, '草地/绿地', '#65A30D'],
                  [4, '耕地', '#FACC15'],
                  [5, '水体/湿地', '#2563EB'],
                  [6, '裸土', '#D97706'],
                ]
            ).map(([cid, lbl]) => (
              <option key={String(cid)} value={Number(cid)}>{String(lbl)}</option>
            ))}
          </select>
          <span style={{ fontSize: 11, color: '#94A3B8' }}>已点击 {draftVertices.length} 个顶点</span>
          <button
            className="btn-primary-xs"
            disabled={draftVertices.length < 3}
            onClick={() => {
              const palette: Record<number, [string, string]> =
                roiDrawMode === 'lcz'
                  ? { 1: ['LCZ 1 紧凑高层', '#8C0000'], 2: ['LCZ 2 紧凑中层', '#D10000'], 5: ['LCZ 5 开阔中层', '#FF6600'], 10: ['LCZ 10 重工业区', '#555555'], 11: ['LCZ A 茂密林地', '#006A00'], 16: ['LCZ F 裸土沙地', '#FBF7AE'], 17: ['LCZ G 水体', '#3B82F6'] }
                  : { 1: ['建设用地', '#E11D48'], 2: ['林地', '#15803D'], 3: ['草地', '#65A30D'], 4: ['耕地', '#FACC15'], 5: ['水体', '#2563EB'], 6: ['裸土', '#D97706'] };
              const [cname, ccol] = palette[roiClassId] || [`Class ${roiClassId}`, '#38BDF8'];
              onAddDrawnRoi?.({ id: `roi_${Date.now()}`, class_id: roiClassId, class_name: cname, color: ccol, coordinates: draftVertices });
              setDraftVertices([]);
            }}
          >
            <Check size={11} /> 完成此多边形 ({drawnRois.length})
          </button>
          <button className="btn-xs" onClick={() => setDraftVertices([])}>重画</button>
          <button className="btn-primary-xs" onClick={() => { setDraftVertices([]); onExitRoiDraw?.(true); }}>返回监督分类</button>
          <button className="icon-btn" onClick={() => { setDraftVertices([]); onExitRoiDraw?.(false); }}><X size={12} /></button>
        </div>
      )}

      {terrain3d&&terrainError&&!tool&&<div className="map-action-note" role="status">在线高程瓦片加载失败，部分地形可能缺失。<button className="hud-pill" onClick={()=>setTerrain3d(false)}>返回平面</button></div>}
      {spectrumProbeOn&&<div className="map-action-note" role="status">
        {rasters.length?<><select aria-label="光谱影像" value={probeLayer?.id} onChange={e=>chooseProbe(e.target.value)}>{rasters.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select>
          <span className={probeNote&&probeNote!=='读取中…'?'map-tool-error':''}>{probeNote||'单击影像读取像元'}</span></>:'请先导入栅格影像，并打开图层可见性'}
        <button title="退出光谱探针 Esc" className="icon-btn" onClick={()=>setTool(null)}><X size={14}/></button>
      </div>}
      {/* Floating Real Pixel Spectrum Probe Readout Card */}
      {spectrumProbeOn && probedSpec && (
        <div
          style={{
            position: 'absolute',
            right: 12,
            bottom: 122, maxHeight:'55%',overflow:'auto',
            zIndex: 25,
            width: 270,
            background: 'rgba(11,18,32,0.92)',
            border: '1px solid #F43F5E',
            borderRadius: 8,
            padding: '8px 10px',
            color: '#F8FAFC',
            fontSize: 11,
            boxShadow: '0 10px 28px rgba(0,0,0,0.5)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <b style={{ color: '#FDA4AF' }}>像元波段值 ({probedSpec.layerName})</b>
            <button className="icon-btn" style={{ width: 16, height: 16 }} onClick={() => setProbedSpec(null)}><X size={10} /></button>
          </div>
          <div style={{ color: '#94A3B8', fontSize: 10.5, marginBottom: 5 }}>
            ({probedSpec.lon}, {probedSpec.lat}) · Row {probedSpec.row}, Col {probedSpec.col}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3 }}>
            {probedSpec.bands.map((b) => (
              <div key={b.band} style={{ display: 'flex', justifyContent: 'space-between', background: '#0F172A', padding: '2px 5px', borderRadius: 3 }}>
                <span title={b.name} style={{ color: '#94A3B8',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',marginRight:4 }}>{b.name}</span>
                <b>{b.value.toFixed(3)}</b>
              </div>
            ))}
          </div>
          {Object.keys(probedSpec.indices).length > 0 && (
            <div style={{ marginTop: 5, paddingTop: 5, borderTop: '1px solid #1E293B', display: 'flex', gap: 8, flexWrap: 'wrap', color: '#38BDF8', fontWeight: 600 }}>
              {Object.entries(probedSpec.indices).map(([k, v]) => <span key={k}>{k}: {v}</span>)}
            </div>
          )}
          <div style={{ marginTop: 4, fontSize: 10, color: '#6EE7B7' }}>光谱指数仅在波段含义明确时计算。</div>
        </div>
      )}

      {/* Floating Collapsible Cartographic Style Properties Popover (never squishes the full-bleed map!) */}
      {viewMode === 'layout' && showStyleBar && (
        <div className="layout-style-bar">
          <button
            className="icon-btn style-bar-close"
            onClick={() => setShowStyleBar(false)}
            title={t.closeBtn}
          >
            <X size={13} />
          </button>
          {/* Borders & Grid */}
          <div className="style-bar-group">
            <span className="style-bar-title">{t.layoutSecBorder}</span>
            <label className="style-field">
              <span>{t.layoutOuterBorder}</span>
              <input
                type="range"
                min={0}
                max={6}
                step={0.5}
                value={outerBorderWidth}
                onChange={(e) => setOuterBorderWidth(Number(e.target.value))}
              />
              <em>{outerBorderWidth}px</em>
            </label>
            <label className="style-field">
              <span>{t.layoutInnerBorder}</span>
              <input
                type="range"
                min={0}
                max={4}
                step={0.5}
                value={innerBorderWidth}
                onChange={(e) => setInnerBorderWidth(Number(e.target.value))}
              />
              <em>{innerBorderWidth}px</em>
            </label>
            <label className="style-field">
              <span>{t.layoutGridAlpha}</span>
              <input
                type="range"
                min={0}
                max={0.6}
                step={0.05}
                value={gridOpacity}
                onChange={(e) => setGridOpacity(Number(e.target.value))}
              />
              <em>{Math.round(gridOpacity * 100)}%</em>
            </label>
            <label className="style-field">
              <span>{t.layoutBorderColor}</span>
              <input
                type="color"
                className="style-color-input"
                value={borderColor}
                onChange={(e) => setBorderColor(e.target.value)}
              />
            </label>
          </div>

          {/* Scale Bar */}
          <div className="style-bar-group">
            <span className="style-bar-title">{t.layoutSecScale}</span>
            <select
              className="hud-select"
              value={scaleStyle}
              onChange={(e) => setScaleStyle(e.target.value as ScaleStyle)}
            >
              <option value="alternating">{t.layoutScaleAlt}</option>
              <option value="line">{t.layoutScaleLine}</option>
              <option value="segments">{t.layoutScaleSeg}</option>
            </select>
            <select
              className="hud-select"
              value={scaleUnit}
              onChange={(e) => setScaleUnit(e.target.value as ScaleUnit)}
            >
              <option value="auto">{t.layoutUnitAuto}</option>
              <option value="km">{t.layoutUnitKm}</option>
              <option value="m">{t.layoutUnitM}</option>
            </select>
            <select
              className="hud-select"
              value={scalePos}
              onChange={(e) => setScalePos(e.target.value as CornerPos)}
            >
              <option value="bl">{t.layoutPosBL}</option>
              <option value="br">{t.layoutPosBR}</option>
              <option value="tl">{t.layoutPosTL}</option>
              <option value="tr">{t.layoutPosTR}</option>
            </select>
            <label className="style-field">
              <input
                type="range"
                min={0.7}
                max={1.6}
                step={0.1}
                value={scaleWidthFactor}
                onChange={(e) => setScaleWidthFactor(Number(e.target.value))}
              />
              <em>{scaleWidthFactor.toFixed(1)}×</em>
            </label>
          </div>

          {/* North Arrow */}
          <div className="style-bar-group">
            <span className="style-bar-title">{t.layoutSecNorth}</span>
            <select
              className="hud-select"
              value={northStyle}
              onChange={(e) => setNorthStyle(e.target.value as NorthStyle)}
            >
              <option value="classic">{t.layoutNorthClassic}</option>
              <option value="compass">{t.layoutNorthCompass}</option>
              <option value="minimal">{t.layoutNorthMinimal}</option>
              <option value="star">{t.layoutNorthStar}</option>
            </select>
            <select
              className="hud-select"
              value={northPos}
              onChange={(e) => setNorthPos(e.target.value as CornerPos)}
            >
              <option value="tl">{t.layoutPosTL}</option>
              <option value="tr">{t.layoutPosTR}</option>
              <option value="bl">{t.layoutPosBL}</option>
              <option value="br">{t.layoutPosBR}</option>
            </select>
            <label className="style-field">
              <input
                type="range"
                min={18}
                max={44}
                step={2}
                value={northSize}
                onChange={(e) => setNorthSize(Number(e.target.value))}
              />
              <em>{northSize}px</em>
            </label>
          </div>

          {/* Typography */}
          <div className="style-bar-group">
            <span className="style-bar-title">{t.layoutSecFont}</span>
            <select
              className="hud-select"
              value={fontPreset}
              onChange={(e) => setFontPreset(e.target.value as FontPreset)}
            >
              <option value="yahei">{t.layoutFontYahei}</option>
              <option value="simsun">{t.layoutFontSimSun}</option>
              <option value="simhei">{t.layoutFontSimHei}</option>
              <option value="times">{t.layoutFontTimes}</option>
              <option value="inter">{t.layoutFontInter}</option>
            </select>
            <label className="style-field">
              <span>{t.layoutTitleSize}</span>
              <input
                type="range"
                min={12}
                max={28}
                step={1}
                value={titleSize}
                onChange={(e) => setTitleSize(Number(e.target.value))}
              />
              <em>{titleSize}</em>
            </label>
            <label className="style-field">
              <span>{t.layoutBodySize}</span>
              <input
                type="range"
                min={9}
                max={16}
                step={1}
                value={bodySize}
                onChange={(e) => setBodySize(Number(e.target.value))}
              />
              <em>{bodySize}</em>
            </label>
            <input
              type="color"
              className="style-color-input"
              value={textColor}
              onChange={(e) => setTextColor(e.target.value)}
            />
          </div>
        </div>
      )}

      {/* Map Surface — fills entire viewport edge-to-edge in Full-Bleed Layout View */}
      <div
        className={`layout-sheet ${viewMode === 'layout' ? `active paper-${paperPreset}` : 'data-full'}`}
        style={viewMode === 'layout' ? { fontFamily: activeFontFamily, color: textColor } : undefined}
        onClick={() => setSelectedAnnotationId(null)}
      >
        {viewMode === 'layout' && (
          <div className="layout-header">
            <input
              className="layout-title-input"
              style={{ fontFamily: activeFontFamily, fontSize: titleSize, color: textColor }}
              value={mapTitle}
              placeholder={t.layoutMapTitleDefault}
              onChange={(e) => setMapTitle(e.target.value)}
            />
            <input
              className="layout-subtitle-input"
              style={{ fontFamily: activeFontFamily, fontSize: Math.max(9.5, bodySize) }}
              value={mapSubtitle}
              placeholder={t.layoutMapSubtitleDefault}
              onChange={(e) => setMapSubtitle(e.target.value)}
            />
          </div>
        )}

        <div
          className={`layout-frame-wrap ${viewMode === 'layout' ? 'with-neatline' : ''} ${viewMode === 'layout' && !showGrid ? 'no-grid-margin' : ''}`}
          style={
            viewMode === 'layout'
              ? {
                  borderWidth: outerBorderWidth,
                  borderColor: borderColor,
                  borderStyle: outerBorderWidth > 0 ? 'solid' : 'none',
                }
              : undefined
          }
        >
          {/* Academic Lat/Lon Graticule Labels around the Neatline */}
          {viewMode === 'layout' && showGrid && (
            <>
              <div className="grat-axis grat-top" style={{ color: textColor, fontSize: Math.max(8.5, bodySize - 1.5) }}>
                {graticule.lonTicks.map((tk, i) => (
                  <span key={i} style={{ left: `${tk.pct}%` }}>
                    {tk.label}
                  </span>
                ))}
              </div>
              <div className="grat-axis grat-bottom" style={{ color: textColor, fontSize: Math.max(8.5, bodySize - 1.5) }}>
                {graticule.lonTicks.map((tk, i) => (
                  <span key={i} style={{ left: `${tk.pct}%` }}>
                    {tk.label}
                  </span>
                ))}
              </div>
              <div className="grat-axis grat-left" style={{ color: textColor, fontSize: Math.max(8.5, bodySize - 1.5) }}>
                {graticule.latTicks.map((tk, i) => (
                  <span key={i} style={{ top: `${tk.pct}%` }}>
                    {tk.label}
                  </span>
                ))}
              </div>
            </>
          )}

          <div
            ref={mapBoxRef}
            className="layout-map-box"
            style={
              viewMode === 'layout'
                ? {
                    borderWidth: innerBorderWidth,
                    borderColor: borderColor,
                    borderStyle: innerBorderWidth > 0 ? 'solid' : 'none',
                  }
                : undefined
            }
          >
            <div ref={containerRef} style={{ width: '100%', height: '100%' }} />

            {/* Dual-Map Swipe Compare Overlay */}
            {viewMode === 'data' && swipeOpen && (
              <SwipeCompareOverlay
                isZh={t.viewData === '数据视图'}
                primaryMap={mapRef.current}
                layers={layers}
                onClose={() => setTool(null)}
              />
            )}

            {/* Time-Series Evolution Player & Animation Exporter */}
            {viewMode === 'data' && timeSliderOpen && (
              <TimeSeriesPlayerBar
                isZh={t.viewData === '数据视图'}
                primaryMap={mapRef.current}
                layers={layers}
                onActivateFrame={id=>setPlayFrame(id)}
                onClose={() => setTool(null)}
              />
            )}

            {/* Interactive ROI Training Sample Digitizer Drawer */}
            {viewMode === 'data' && sampleModeOn && (
              <SampleDigitizerPanel
                isZh={t.viewData === '数据视图'}
                layers={layers}
                drawMode={sampleDrawMode}
                onChangeDrawMode={(m) => {
                  setSampleDrawMode(m);
                  setSampleDraftPts([]);
                }}
                classes={sampleClasses}
                onChangeClasses={setSampleClasses}
                activeClassId={activeSampleClassId}
                onChangeActiveClassId={setActiveSampleClassId}
                samples={digitizedSamples}
                draftVertexCount={sampleDraftPts.length}
                onFinishDraft={() => finalizeSamplePolygon(sampleDraftPts)}
                onUndoDraft={() => setSampleDraftPts((prev) => prev.slice(0, -1))}
                onDeleteSample={(id) => setDigitizedSamples((prev) => prev.filter((s) => s.id !== id))}
                onClearSamples={() => {
                  setDigitizedSamples([]);
                  setSampleDraftPts([]);
                }}
                onLayersUpdated={(nextLayers) => onLayersUpdated?.(nextLayers)}
                onClose={() => {
                  setTool(null);
                  setSampleDraftPts([]);
                }}
              />
            )}

            {/* Subtle Graticule Crosshair Overlay */}
            {viewMode === 'layout' && showGrid && gridOpacity > 0 && (
              <div className="grat-grid-lines">
                {graticule.lonTicks.map((tk, i) => (
                  <div
                    key={`v${i}`}
                    className="grat-line-v"
                    style={{ left: `${tk.pct}%`, background: borderColor, opacity: gridOpacity }}
                  />
                ))}
                {graticule.latTicks.map((tk, i) => (
                  <div
                    key={`h${i}`}
                    className="grat-line-h"
                    style={{ top: `${tk.pct}%`, background: borderColor, opacity: gridOpacity }}
                  />
                ))}
              </div>
            )}

            {/* Academic North Arrow (customizable style, size, corner) */}
            {viewMode === 'layout' && showNorth && (
              <div
                className={`layout-north-arrow pos-${northPos}`}
                style={{ borderColor, borderWidth: Math.max(1, innerBorderWidth), color: textColor }}
              >
                <span style={{ fontSize: Math.max(10, Math.round(northSize * 0.44)) }}>N</span>
                {renderNorthSvg(northStyle, northSize, borderColor)}
              </div>
            )}

            {/* Academic Metric Scale Bar (customizable style, unit, width, corner) */}
            {viewMode === 'layout' && showScale && (
              <div
                className={`layout-scale-bar pos-${scalePos}`}
                style={{ borderColor, borderWidth: Math.max(1, innerBorderWidth), color: textColor }}
              >
                <div className="scale-ticks" style={{ width: scaleInfo.px, color: textColor, fontSize: Math.max(8.5, bodySize - 1.5) }}>
                  <span>0</span>
                  <span>{scaleInfo.halfLabel}</span>
                  <span>{scaleInfo.label}</span>
                </div>
                {scaleStyle === 'line' ? (
                  <div className="scale-track-line" style={{ width: scaleInfo.px, borderColor }}>
                    <span className="scale-mid-tick" style={{ background: borderColor }} />
                  </div>
                ) : scaleStyle === 'segments' ? (
                  <div className="scale-track" style={{ width: scaleInfo.px, borderColor }}>
                    <div className="scale-half" style={{ background: borderColor }} />
                    <div className="scale-half light" />
                    <div className="scale-half" style={{ background: borderColor }} />
                    <div className="scale-half light" />
                  </div>
                ) : (
                  <div className="scale-track" style={{ width: scaleInfo.px, borderColor }}>
                    <div className="scale-half" style={{ background: borderColor }} />
                    <div className="scale-half light" />
                  </div>
                )}
              </div>
            )}

            {/* Editable, Draggable On-Map Text Annotations */}
            {viewMode === 'layout' &&
              annotations.map((anno) => {
                const isSel = selectedAnnotationId === anno.id;
                return (
                  <div
                    key={anno.id}
                    className={`map-annotation-item ${isSel ? 'selected' : ''} ${anno.hasBg ? 'has-bg' : ''}`}
                    style={{ left: `${anno.xPct}%`, top: `${anno.yPct}%` }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedAnnotationId(anno.id);
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <span
                      className="anno-drag-handle"
                      title={t.layoutLabelHint}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        setSelectedAnnotationId(anno.id);
                        draggingAnnoRef.current = {
                          id: anno.id,
                          startX: e.clientX,
                          startY: e.clientY,
                          origX: anno.xPct,
                          origY: anno.yPct,
                        };
                      }}
                    >
                      <GripVertical size={11} />
                    </span>
                    <input
                      className="anno-text-input"
                      value={anno.text}
                      size={Math.max(6, anno.text.length + 2)}
                      style={{
                        fontFamily: activeFontFamily,
                        fontSize: anno.fontSize,
                        fontWeight: anno.bold ? 700 : 400,
                        color: anno.color,
                      }}
                      onChange={(e) => updateAnnotation(anno.id, { text: e.target.value })}
                      onFocus={() => setSelectedAnnotationId(anno.id)}
                    />
                    {isSel && (
                      <div className="anno-mini-bar" onMouseDown={(e) => e.stopPropagation()}>
                        <button
                          className="anno-tool-btn"
                          onClick={() => updateAnnotation(anno.id, { fontSize: Math.max(9, anno.fontSize - 1) })}
                        >
                          <Minus size={10} />
                        </button>
                        <button
                          className="anno-tool-btn"
                          onClick={() => updateAnnotation(anno.id, { fontSize: Math.min(28, anno.fontSize + 1) })}
                        >
                          <Plus size={10} />
                        </button>
                        <button
                          className={`anno-tool-btn ${anno.bold ? 'active' : ''}`}
                          onClick={() => updateAnnotation(anno.id, { bold: !anno.bold })}
                          title={t.layoutLabelBold}
                        >
                          B
                        </button>
                        <button
                          className={`anno-tool-btn ${anno.hasBg ? 'active' : ''}`}
                          onClick={() => updateAnnotation(anno.id, { hasBg: !anno.hasBg })}
                          title={t.layoutLabelBg}
                        >
                          □
                        </button>
                        <input
                          type="color"
                          className="anno-color-dot"
                          value={anno.color}
                          onChange={(e) => updateAnnotation(anno.id, { color: e.target.value })}
                        />
                        <button
                          className="anno-tool-btn danger"
                          onClick={() => deleteAnnotation(anno.id)}
                          title={t.layoutLabelDelete}
                        >
                          <Trash2 size={10} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

            {/* Paper Cartographic Legend (Layout View — editable heading & layer labels) */}
            {viewMode === 'layout' && showLegend && layers.some((l) => l.visible) && (
              <div
                className="layout-paper-legend"
                style={{ borderColor, borderWidth: Math.max(1, innerBorderWidth), fontFamily: activeFontFamily, color: textColor }}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  className="paper-legend-heading-input"
                  style={{ fontFamily: activeFontFamily, color: textColor, fontSize: Math.max(10, bodySize) }}
                  value={legendTitle}
                  placeholder={t.layoutLegendTitle}
                  onChange={(e) => setLegendTitle(e.target.value)}
                />
                {layers
                  .filter((l) => l.visible)
                  .map((lyr) => {
                    const grad = lyr.layerType === 'vector' ? computeGraduatedBreaks(lyr) : null;
                    return (
                      <div key={lyr.id} className="paper-legend-item">
                        <input
                          className="paper-legend-name-input"
                          style={{ fontFamily: activeFontFamily, color: textColor, fontSize: Math.max(9.5, bodySize - 0.5) }}
                          value={legendAliases[lyr.id] ?? lyr.name}
                          onChange={(e) =>
                            setLegendAliases((prev) => ({
                              ...prev,
                              [lyr.id]: e.target.value,
                            }))
                          }
                        />
                        {lyr.layerType === 'raster' && lyr.raster ? (
                          <div>
                            <div
                              className="legend-bar"
                              style={{
                                background: `linear-gradient(90deg, ${lyr.raster.stats.legend.map((s) => s.color).join(', ')})`,
                              }}
                            />
                            <div className="paper-legend-range">
                              <span>{lyr.raster.stats.p02}</span>
                              <span>{lyr.raster.stats.p98}</span>
                            </div>
                          </div>
                        ) : grad ? (
                          <div className="legend-classes">
                            {grad.breaks.map((b, i) => (
                              <div key={i} className="paper-legend-row">
                                <span className="legend-swatch" style={{ background: b.color }} />
                                <span>
                                  {b.min} – {b.max}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="paper-legend-row">
                            <span className="legend-swatch" style={{ background: lyr.style.color }} />
                            <span>{lyr.geomType}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>

        {viewMode === 'layout' && (
          <input
            className="layout-footer-input"
            style={{ fontFamily: activeFontFamily, fontSize: Math.max(9, bodySize - 1) }}
            value={crsNote}
            placeholder={t.layoutCrsNote}
            onChange={(e) => setCrsNote(e.target.value)}
          />
        )}
      </div>

      {dragOver && (
        <div className="drop-overlay">
          <Upload size={28} color="var(--accent)" />
          <div style={{ fontWeight: 600 }}>{t.dropTitle}</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{t.dropSubtitle}</div>
        </div>
      )}

      {/* Dynamic Floating Map Legend (Data View only) */}
      {viewMode === 'data' && !tool && legendLayer && (
        <div className="map-legend">
          <div className="legend-title">{legendLayer.name}</div>
          {legendLayer.layerType === 'raster' && legendLayer.raster ? (
            <>
              <div className="legend-subtitle">
                {t.legendRasterPrefix} · {legendLayer.raster.stats.cmap}
              </div>
              <div
                className="legend-bar"
                style={{
                  background: `linear-gradient(90deg, ${legendLayer.raster.stats.legend.map((s) => s.color).join(', ')})`,
                }}
              />
              <div className="legend-labels">
                <span>{legendLayer.raster.stats.p02}</span>
                <span>{legendLayer.raster.stats.mean}</span>
                <span>{legendLayer.raster.stats.p98}</span>
              </div>
            </>
          ) : legendGrad ? (
            <>
              <div className="legend-subtitle">
                {legendLayer.style.field} ({legendLayer.style.method === 'equal' ? t.methodEqual : t.methodQuantile})
              </div>
              <div className="legend-classes">
                {legendGrad.breaks.map((b, i) => (
                  <div key={i} className="legend-class-row">
                    <span className="legend-swatch" style={{ background: b.color }} />
                    <span>
                      {b.min} – {b.max}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* Feature Click Inspector */}
      {viewMode === 'data' && inspected && (
        <div className="feature-inspector">
          <div className="inspector-header">
            <span>{inspected.layerName}</span>
            <button className="icon-btn" onClick={() => setInspected(null)} title={t.closeBtn}>
              <X size={13} />
            </button>
          </div>
          {Object.entries(inspected.props).map(([k, v]) => (
            <div key={k} className="inspector-row">
              <span className="inspector-key">{k}</span>
              <span className="inspector-val">{v == null ? '—' : String(v)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
