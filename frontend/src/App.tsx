import type { BlenderTransfer } from './components/BlenderShelf';
import {drafts as toolDrafts,historyKey as toolHistoryKey,type Saved as ToolDraft} from './components/toolboxForm';
import {McpReceiver} from './components/McpWorkbench';
import {mapPreview, betaPreview, beginProject, rememberClosingSession, fileRevision, recoverRevision, followActiveJob, restoreBeforeReset, type ProjectUi} from './api';
import {ProjectedMap} from './components/ProjectedMap';
import {askCrs,crsCode} from './components/SpatialReference';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Atom,
  BarChart3,
  Bell,
  Blocks,
  BookOpen,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Code2,
  Columns2,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Files,
  FolderOpen,
  GitBranch,
  GripVertical,
  Image as ImageIcon,
  Languages,
  Layers,
  LayoutTemplate,
  Map as MapIcon,
  Moon,
  Palette,
  PanelBottomClose,
  PanelBottomOpen,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  PictureInPicture2,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Server,
  Settings,
  Sparkles,
  Sun,
  Table2,
  Terminal as TermIcon,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  AGENT_BRIDGE_URL, subscribeBridge,
  browseWindowsFolder,
  createScript,
  deleteScript,
  discoverEnvironments,
  executePython,
  executeR,
  exportVectorLayer,
  getAgentBridgeHealth,
  getEngineStatus,
  getToolboxCatalogApi,
  runToolboxToolApi,
  getWorkspaceCatalog,
  getWorkspaceInfo,
  listExternalAgentPlugins,
  listScripts,
  loadSpatialFilePath,
  loadVectorFileDialog,
  openInExternalEditorApi,
  readScript,
  removeLayerApi,
  renameLayerApi,
  reorderLayersApi,
  resetKernel,
  restyleRasterLayerApi,
  saveScript,
  searchLibraryItems,
  selectEnvironment,
  setWorkspaceDir,
  syncAgentWorkspace,
  triggerBase64Download,
  uploadSpatialFile,
} from './api';
import { getRampColors } from './symbology';
import { AiAgentPanel } from './components/AiAgentPanel';
import { AccuracyLabModal } from './components/AccuracyLabModal';
import { AttributeTable } from './components/AttributeTable';
import { PublicDataHubModal } from './components/PublicDataHubModal';
import { WorkflowBuilderView } from './components/WorkflowBuilderView';
import { StartupSplash } from './components/StartupSplash';
import { ChartsPanel } from './components/ChartsPanel';
import { CodeEditor } from './components/CodeEditor';
import { DataCatalogPanel } from './components/DataCatalogPanel';
import { ExternalAgentPanel } from './components/ExternalAgentPanel';
import { AgentBrandIcon } from './components/AgentBrandIcon';
import { GeoAiWorkflowModal, type GeoAiTabId } from './components/GeoAiWorkflowModal';
import { InterpreterPickerModal } from './components/InterpreterPickerModal';
import { MapViewport } from './components/MapViewport';
import { FigureStudioView } from './components/FigureStudioView';
import type { FigureSource } from './components/figureDocument';
import { CartographyStudioView } from './components/CartographyStudioView';
import { MechanismLabView, type MechanismTopicId, type LearningAgentContext } from './components/MechanismLabView';
import { MenuBar } from './components/MenuBar';
import { MonsterHeroIcon } from './components/MonsterHeroIcon';
import { NotebookEditor } from './components/NotebookEditor';
import { ResultsVaultPanel } from './components/ResultsVaultPanel';
import { Sidebar } from './components/Sidebar';
import { SymbologyPanel } from './components/SymbologyPanel';
import { TerminalPanel } from './components/TerminalPanel';
import { ToolboxModal, type SpatialToolDef } from './components/ToolboxModal';
import { FloatingToolWindow } from './components/ToolboxPanel';
import { QuickLayerStatsWindow } from './components/QuickLayerStatsWindow';
import { AnalyticsResultsWindow } from './components/AnalyticsResultsWindow';
import type { OfficeWindowState } from './components/OfficeFileWindows';
import { getEngineRuntimeError, fetchJson, ENGINE_URL, bindWorkspace, loadProject, saveProject, cancelJob, type StudioJob, type ProjectSession } from './api';

// Office editors are heavy; load them on demand instead of shipping them in the first screen bundle.
const OfficeFileWindows = React.lazy(async () => {
  const mod = await import('./components/OfficeFileWindows');
  return { default: mod.OfficeFileWindows };
});
const isOfficeEditableFile = (name: string) => /\.(xlsx|xls|pdf|docx|pptx|md|html|htm)$/i.test(name);
import { DICT, type UiLocale, type UiTheme } from './i18n';
import { installGisCodeCompletion } from './codeCompletion';
import type {
  ActivityTab,
  AnalyticsMapFieldSpec,
  AnalyticsResultPayload,
  BottomTab,
  CatalogNode,
  CatalogResult,
  ChatReference,
  DrawnRoiFeature,
  EngineStatus,
  ExternalAgentPlugin,
  GeoLayer,
  LayerStyle,
  LayoutMode,
  LibraryItem,
  LocalEnvironments,
  OpenTab,
  PixelSpectrumResult,
  RightTab,
  ScientificFigure,
  ScriptEntry,
  ToolboxCatalogResponse,
  ToolboxRunResult,
  ToolboxToolDef,
  WorkspaceVariable,
} from './types';

const THEME_STORAGE_KEY = 'gis_studio_theme_v1';
const LOCALE_STORAGE_KEY = 'gis_studio_locale_v1';

function inferMonacoLanguage(filename: string): string {
  const low = filename.toLowerCase();
  if (low.endsWith('.r')) return 'r';
  if (low.endsWith('.md') || low.endsWith('.markdown')) return 'markdown';
  if (low.endsWith('.ts') || low.endsWith('.tsx')) return 'typescript';
  if (low.endsWith('.js') || low.endsWith('.jsx') || low.endsWith('.mjs') || low.endsWith('.cjs')) return 'javascript';
  if (low.endsWith('.json')) return 'json';
  if (low.endsWith('.yaml') || low.endsWith('.yml')) return 'yaml';
  if (low.endsWith('.sql')) return 'sql';
  if (low.endsWith('.css')) return 'css';
  if (low.endsWith('.scss')) return 'scss';
  if (low.endsWith('.less')) return 'less';
  if (low.endsWith('.html') || low.endsWith('.htm') || low.endsWith('.vue')) return 'html';
  if (low.endsWith('.c') || low.endsWith('.cpp') || low.endsWith('.cc') || low.endsWith('.h') || low.endsWith('.hpp')) return 'cpp';
  if (low.endsWith('.java')) return 'java';
  if (low.endsWith('.go')) return 'go';
  if (low.endsWith('.rs')) return 'rust';
  if (low.endsWith('.sh') || low.endsWith('.bash')) return 'shell';
  if (low.endsWith('.ps1')) return 'powershell';
  if (low.endsWith('.bat') || low.endsWith('.cmd')) return 'bat';
  if (low.endsWith('.xml')) return 'xml';
  if (low.endsWith('.txt') || low.endsWith('.toml') || low.endsWith('.ini') || low.endsWith('.cfg')) return 'plaintext';
  return 'python';
}

export default function App() {
  const [theme, setTheme] = useState<UiTheme>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [locale, setLocale] = useState<UiLocale>(() => {
    try {
      return localStorage.getItem(LOCALE_STORAGE_KEY) === 'en' ? 'en' : 'zh';
    } catch {
      return 'zh';
    }
  });

  const t = DICT[locale];

  // Dynamic VS Code + OpenGIS collapsible & drag-resizable panels
  const [activity, setActivity] = useState<ActivityTab>('explorer');
  const [publicDataHubOpen, setPublicDataHubOpen] = useState(false);
  const [publicDataHubBounds, setPublicDataHubBounds] = useState<[number, number, number, number]>([116.25, 39.82, 116.52, 40.0]);
  const [accuracyLabOpen, setAccuracyLabOpen] = useState(false);
  const [leftOpen, setLeftOpen] = useState(true);
  const [leftWidth, setLeftWidth] = useState(264);
  const [toolWidth,setToolWidth] = useState(352);
  const panelWidth = activity==='toolbox' ? toolWidth : leftWidth;
  const [rightOpen, setRightOpen] = useState(true);
  const [rightWidth, setRightWidth] = useState(356);
  const [rightTab, setRightTab] = useState<RightTab>('agent');
  const [bottomOpen, setBottomOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState<BottomTab>('output');
  const [openBottomTabs, setOpenBottomTabs] = useState<BottomTab[]>(() => {
    try {
      const raw = localStorage.getItem('gis_studio_open_bottom_tabs');
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length > 0) return arr as BottomTab[];
      }
    } catch {}
    return ['attributes', 'charts', 'problems', 'output', 'terminal'];
  });
  const [bottomViewMenuPos, setBottomViewMenuPos] = useState<{ left: number; bottom: number } | null>(null);
  const bottomViewMenuRef = useRef<HTMLDivElement | null>(null);
  const [bottomHeight, setBottomHeight] = useState(210);
  const [chartHeight, setChartHeight] = useState(() => Math.max(355, Math.min(520, Math.round(window.innerHeight * 0.51))));
  const [bottomMaximized, setBottomMaximized] = useState(false);

  useEffect(() => {
    if (!bottomViewMenuPos) return;
    const onDown = (e: MouseEvent) => {
      if (bottomViewMenuRef.current && !bottomViewMenuRef.current.contains(e.target as Node)) {
        setBottomViewMenuPos(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [bottomViewMenuPos]);

  useEffect(() => {
    try {
      localStorage.setItem('gis_studio_open_bottom_tabs', JSON.stringify(openBottomTabs));
    } catch {}
  }, [openBottomTabs]);

  const openBottomView = useCallback((view: BottomTab) => {
    setOpenBottomTabs((prev) => (prev.includes(view) ? prev : [...prev, view]));
    setBottomTab(view);
    setBottomOpen(true);
  }, []);

  const closeBottomView = useCallback(
    (view: BottomTab) => {
      setOpenBottomTabs((prev) => {
        const idx = prev.indexOf(view);
        const next = prev.filter((x) => x !== view);
        if (next.length === 0) {
          setBottomOpen(false);
        } else if (bottomTab === view) {
          setBottomTab(next[Math.max(0, Math.min(idx - 1, next.length - 1))]);
        }
        return next;
      });
    },
    [bottomTab]
  );

  const toggleBottomPanelSmart = useCallback(() => {
    setBottomOpen((wasOpen) => {
      if (!wasOpen) {
        setOpenBottomTabs((prev) => {
          if (prev.length === 0) {
            setBottomTab('output');
            return ['attributes', 'charts', 'problems', 'output', 'terminal'];
          }
          if (!prev.includes(bottomTab)) setBottomTab(prev[0]);
          return prev;
        });
        return true;
      }
      return false;
    });
  }, [bottomTab]);
  const [editorOpen, setEditorOpen] = useState(true);
  const [editorWin, setEditorWin] = useState<{ floating: boolean; x: number; y: number; w: number; h: number }>(() => {
    try {
      const raw = localStorage.getItem('gis_studio_win_editor');
      if (raw) return JSON.parse(raw);
    } catch {}
    return { floating: false, x: 292, y: 64, w: 620, h: 490 };
  });
  const [bottomWin, setBottomWin] = useState<{ floating: boolean; x: number; y: number; w: number; h: number }>(() => {
    try {
      const raw = localStorage.getItem('gis_studio_win_bottom');
      if (raw) return JSON.parse(raw);
    } catch {}
    return { floating: false, x: 316, y: 496, w: 720, h: 280 };
  });
  const [topFloatWin, setTopFloatWin] = useState<'editor' | 'bottom'>('editor');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('split');
  const [editorRatio, setEditorRatio] = useState(0.45);
  const [isDraggingSash, setIsDraggingSash] = useState(false);
  const [editorPos, setEditorPos] = useState({ line: 1, col: 1 });
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<string[]>([]);
  const [settingsTrigger, setSettingsTrigger] = useState(0);
  // 独立 3D 开屏启动动画（不强制卡登录；自动化 UI 测试可通过 __GIS_SKIP_SPLASH__ 跳过）
  const [startupSplashOpen, setStartupSplashOpen] = useState<boolean>(() => {
    try {
      const w = window as unknown as { __GIS_SKIP_SPLASH__?: boolean };
      if (w.__GIS_SKIP_SPLASH__) return false;
    } catch {}
    return true;
  });

  // VS Code Command Palette (Ctrl+K)
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');

  // Workspace scripts, catalog & multi-tab editor
  const [workspacePath, setWorkspacePath] = useState<string>('');
  const [workspaceDirName, setWorkspaceDirName] = useState<string>('scripts');
  const [studios, setStudios] = useState<Record<string, unknown>>({});
  const updateStudio = useCallback((key: string, value: unknown) => {
    setStudios(prev => (key==='figures' ? prev[key]===value : JSON.stringify(prev[key])===JSON.stringify(value))
      ? prev : {...prev,[key]:value});
  },[]);
  useEffect(()=>{
    const receive=(event:Event)=>{
      const {root,id,draft}=(event as CustomEvent).detail;
      if(root===workspacePath)updateStudio('tool:'+id,draft);
    };
    window.addEventListener('gis-tool-draft',receive);
    return ()=>window.removeEventListener('gis-tool-draft',receive);
  },[workspacePath,updateStudio]);
  const displayCrs=typeof studios.mapCrs==='string'?studios.mapCrs:'EPSG:3857';
  const webMap=displayCrs==='EPSG:3857';
  const openMapSettings=async()=>{
    const value=await askCrs({layers,value:displayCrs});
    if(value)updateStudio('mapCrs',value);
  };

  const [catalog, setCatalog] = useState<CatalogResult | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [activeSpatialTool, setActiveSpatialTool] = useState<SpatialToolDef | null>(null);
  // Plan-A Upgradable 5-Category Toolbox + Dual Independent Draggable Floating Windows
  const [toolboxCatalog, setToolboxCatalog] = useState<ToolboxCatalogResponse | null>(null);
  const [toolboxLoading, setToolboxLoading] = useState(false);
  const [selectedToolId, setSelectedToolId] = useState<string | null>(null);
  const [dockedToolDraft, setDockedToolDraft] = useState<{ toolId: string; params: Record<string, unknown>; code: string } | null>(null);
  const [floatingTool, setFloatingTool] = useState<{ tool: ToolboxToolDef; params: Record<string, unknown>; code: string } | null>(null);
  const [quickStatsOpen, setQuickStatsOpen] = useState(false);
  const [quickStatsLayerId, setQuickStatsLayerId] = useState<string | null>(null);
  const [analyticsWinOpen, setAnalyticsWinOpen] = useState(false);
  const [analyticsHistory, setAnalyticsHistory] = useState<AnalyticsResultPayload[]>([]);
  const [analyticsActiveIdx, setAnalyticsActiveIdx] = useState(0);
  const zCounterRef = useRef(770);
  const nextTopZ = useCallback(() => {
    zCounterRef.current += 1;
    return zCounterRef.current;
  }, []);
  const [floatWinZ, setFloatWinZ] = useState<{ tool: number; stats: number; analytics: number }>({
    tool: 760,
    stats: 761,
    analytics: 762,
  });
  const bumpFloatZ = useCallback(
    (key: 'tool' | 'stats' | 'analytics') => {
      const top = nextTopZ();
      setFloatWinZ((prev) => ({ ...prev, [key]: top }));
    },
    [nextTopZ]
  );
  // Floating editable file windows (Excel / PDF / Word / PPT / Markdown / HTML)
  const [officeWindows, setOfficeWindows] = useState<OfficeWindowState[]>([]);
  const openOfficeFile = useCallback(
    (name: string) => {
      const ext = ('.' + (name.split('.').pop() || '')).toLowerCase();
      const top = nextTopZ();
      setOfficeWindows((prev) => {
        const exists = prev.find((w) => w.name === name);
        if (exists) {
          return prev.map((w) => (w.name === name ? { ...w, z: top, minimized: false } : w));
        }
        const offset = (prev.length % 7) * 26;
        return [
          ...prev,
          {
            id: `office:${name}`,
            name,
            ext,
            x: 150 + offset,
            y: 80 + offset,
            w: Math.min(980, Math.max(720, window.innerWidth - 260)),
            h: Math.min(640, Math.max(460, window.innerHeight - 200)),
            z: top,
            minimized: false,
            maximized: false,
          },
        ];
      });
    },
    [nextTopZ]
  );
  const focusOfficeWindow = useCallback(
    (id: string) => {
      const top = nextTopZ();
      setOfficeWindows((prev) => prev.map((w) => (w.id === id ? { ...w, z: top } : w)));
    },
    [nextTopZ]
  );
  const closeOfficeWindow = useCallback((id: string) => {
    setOfficeWindows((prev) => prev.filter((w) => w.id !== id));
  }, []);
  const updateOfficeWindow = useCallback((id: string, patch: Partial<OfficeWindowState>) => {
    setOfficeWindows((prev) => prev.map((w) => (w.id === id ? { ...w, ...patch } : w)));
  }, []);
  const refreshToolboxCatalog = useCallback(async () => {
    setToolboxLoading(true);
    try {
      for (let attempt = 0; attempt < 30; attempt++) {
        try {
          const cat = await getToolboxCatalogApi();
          setToolboxCatalog(cat);
          return;
        } catch {
          // engine still starting up — retry shortly
          await new Promise((r) => setTimeout(r, 700));
        }
      }
    } finally {
      setToolboxLoading(false);
    }
  }, []);
  useEffect(() => {
    void refreshToolboxCatalog();
  }, [refreshToolboxCatalog]);
  const [scripts, setScripts] = useState<ScriptEntry[]>([]);
  const [openTabs, setOpenTabs] = useState<OpenTab[]>([]);
  const [activeTabName, setActiveTabName] = useState('');

  // Spatial layers, library & selection
  const [layers, setLayers] = useState<GeoLayer[]>([]);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [activeLayerId, setActiveLayerId] = useState<string | null>(null);
  const [selectedFeature, setSelectedFeature] = useState<{ layerId: string; fid: number } | null>(null);
  const [zoomTarget, setZoomTarget] = useState<[number, number, number, number] | null>(null);

  // Kernels, local interpreters, plugins, console & AI state
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [environments, setEnvironments] = useState<LocalEnvironments | null>(null);
  const [envLoading, setEnvLoading] = useState(false);
  const [interpPickerOpen, setInterpPickerOpen] = useState(false);
  const [jupyterPluginEnabled, setJupyterPluginEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gis_studio_plugin_jupyter') !== '0';
    } catch {
      return true;
    }
  });
  const [rPluginEnabled, setRPluginEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gis_studio_plugin_r') !== '0';
    } catch {
      return true;
    }
  });
  const [codeCompletionEnabled, setCodeCompletionEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gis_studio_plugin_completion') !== '0';
    } catch {
      return true;
    }
  });
  const [nbRunAllSignal, setNbRunAllSignal] = useState(0);
  const [consoleImages, setConsoleImages] = useState<string[]>([]);
  const [spatialRequest,setSpatialRequest]=useState<{layer:string;field?:string}|null>(null);
  const [blenderTransfer,setBlenderTransfer]=useState<BlenderTransfer|null>(null);
  const [queuedFigure,setQueuedFigure]=useState<FigureSource|null>(null);
  const [scientificSources,setScientificSources]=useState<FigureSource[]>([]);
  const figureSources=useMemo(()=>{
    const found=new Map<string,FigureSource>();
    for(const f of [...scientificSources,...analyticsHistory.flatMap(h=>h.figures||[]),
      ...consoleImages.map((dataUrl,i)=>({title:'运行结果 '+(i+1),dataUrl}))]){
      if(f.dataUrl&&!found.has(f.dataUrl))found.set(f.dataUrl,f);
    }
    return Array.from(found.values());
  },[consoleImages,analyticsHistory,scientificSources]);
  const [rWorkspace, setRWorkspace] = useState<WorkspaceVariable[]>([]);
  const [rPlotHistory, setRPlotHistory] = useState<string[]>([]);
  const [rPlotIdx, setRPlotIdx] = useState(0);
  const [rDrawerMode, setRDrawerMode] = useState<'none' | 'workspace' | 'plots'>('none');
  const [rSelectionText, setRSelectionText] = useState('');
  const [autoSave, setAutoSave] = useState(false);
  const [agentKernelReady, setAgentKernelReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [nativeCalls,setNativeCalls]=useState(0);
  useEffect(()=>{
    const update=(e:Event)=>setNativeCalls((e as CustomEvent<number>).detail);
    window.addEventListener('gis-native-calls',update);
    return ()=>window.removeEventListener('gis-native-calls',update);
  },[]);
  const [job, setJob] = useState<StudioJob|null>(null);
  const [projectReady, setProjectReady] = useState(false);
  const [canRestoreReset,setCanRestoreReset]=useState(false);
  const [snapshotPending, setSnapshotPending] = useState(false);
  const [sessionWarning, setSessionWarning] = useState('');
  const [officeChanges,setOfficeChanges]=useState<string[]>([]);
  useEffect(()=>{
    const onJob=(e:Event)=>setJob((e as CustomEvent<StudioJob|null>).detail);
    const onOffice=(e:Event)=>{
      const {id,dirty}=(e as CustomEvent<{id:string;dirty:boolean}>).detail;
      setOfficeChanges(prev=>dirty?Array.from(new Set([...prev,id])):prev.filter(i=>i!==id));
    };
    window.addEventListener('gis-job',onJob);
    window.addEventListener('gis-office',onOffice);
    return ()=>{window.removeEventListener('gis-job',onJob);window.removeEventListener('gis-office',onOffice);};
  },[]);
  const pending = openTabs.some(x=>x.dirty) || !!officeChanges.length || running || !!job;
  useEffect(()=>{
    const guard = running || !!job || nativeCalls>0 || snapshotPending || (!!sessionWarning && pending);
    void window.go?.main?.App?.SetPendingChanges?.(guard);
    const check=(e:BeforeUnloadEvent)=>{if(guard && !window.go?.main?.App){e.preventDefault();e.returnValue='';}};
    window.addEventListener('beforeunload',check);
    return ()=>window.removeEventListener('beforeunload',check);
  },[pending,snapshotPending,running,job,sessionWarning,nativeCalls]);
  const [importing, setImporting] = useState(false);
  const [consoleLog, setConsoleLog] = useState<string>('');
  const [consoleErr, setConsoleErr] = useState<string | null>(null);
  const [lastElapsed, setLastElapsed] = useState<number | null>(null);
  const [cursor, setCursor] = useState({ lng: 116.395, lat: 39.915, zoom: 11.2 });
  const [aiExternalPrompt, setAiExternalPrompt] = useState<string | null>(null);
  const [pendingReference, setPendingReference] = useState<ChatReference | null>(null);

  // GIS Studio 3.0 States: 8 External Agent Plugins, Standalone Chart Studio, GeoAI Modal, 3D Trigger & RS Mechanism Lab
  const [externalAgents, setExternalAgents] = useState<ExternalAgentPlugin[]>([]);
  const [openAgentSlots, setOpenAgentSlots] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('gis_studio_open_agent_slots');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(String);
      }
    } catch {}
    return ['monster-hero'];
  });
  const [activeAgentSlot, setActiveAgentSlot] = useState<string>('monster-hero');

  useEffect(() => {
    try {
      localStorage.setItem('gis_studio_open_agent_slots', JSON.stringify(openAgentSlots));
    } catch {}
  }, [openAgentSlots]);

  const getAgentShortName = useCallback((slotId: string, fallback?: string) => {
    const map: Record<string, string> = {
      'monster-hero': 'Monster Hero',
      'deepseek-harness': 'DeepSeek',
      codex: 'Codex',
      claude: 'Claude',
      antigravity: 'Antigravity',
      kimi: 'Kimi',
      trae: 'Trae',
      qoder: 'Qoder',
      doubao: '豆包',
      zcode: 'ZCode',
    };
    return map[slotId] || fallback || slotId;
  }, []);

  const openAgentSlot = useCallback((slotId: string) => {
    setOpenAgentSlots((prev) => (prev.includes(slotId) ? prev : [...prev, slotId]));
    setActiveAgentSlot(slotId);
    setRightTab('agent');
    setRightOpen(true);
  }, []);

  const closeAgentSlot = useCallback(
    (slotId: string) => {
      setOpenAgentSlots((prev) => {
        const next = prev.filter((id) => id !== slotId);
        if (next.length === 0) {
          setRightOpen(false);
        } else if (activeAgentSlot === slotId) {
          const closedIdx = prev.indexOf(slotId);
          const fallbackIdx = Math.max(0, Math.min(closedIdx - 1, next.length - 1));
          setActiveAgentSlot(next[fallbackIdx]);
        }
        return next;
      });
    },
    [activeAgentSlot]
  );

  const toggleAgentSlot = useCallback(
    (slotId: string) => {
      if (rightOpen && rightTab === 'agent' && activeAgentSlot === slotId && openAgentSlots.includes(slotId)) {
        closeAgentSlot(slotId);
      } else {
        openAgentSlot(slotId);
      }
    },
    [activeAgentSlot, closeAgentSlot, openAgentSlot, openAgentSlots, rightOpen, rightTab]
  );

  const handleExternalAgentsUpdated = useCallback((nextPlugins: ExternalAgentPlugin[]) => {
    setExternalAgents(nextPlugins);
    const enabledIds = new Set(nextPlugins.filter((p) => p.enabled).map((p) => p.id));
    setOpenAgentSlots((prev) => {
      const cleaned = prev.filter((id) => id === 'monster-hero' || enabledIds.has(id));
      if (cleaned.length !== prev.length && !cleaned.includes(activeAgentSlot)) {
        if (cleaned.length > 0) setActiveAgentSlot(cleaned[cleaned.length - 1]);
        else setRightOpen(false);
      }
      return cleaned;
    });
  }, [activeAgentSlot]);
  const [geoAiModalOpen, setGeoAiModalOpen] = useState(false);
  const [geoAiInitialTab, setGeoAiInitialTab] = useState<GeoAiTabId>('rs_bands');
  const [external3dSignal, setExternal3dSignal] = useState(0);
  const openTerrain=useCallback(()=>{
    updateStudio('mapCrs','EPSG:3857');
    setExternal3dSignal(n=>n+1);
  },[updateStudio]);
  const [activeMechanismTopic, setActiveMechanismTopic] = useState<MechanismTopicId>(() => {
    try {
      return window.localStorage.getItem('gis-studio-active-learning-project') || '';
    } catch {
      return '';
    }
  });
  const [learningAgentContext, setLearningAgentContext] = useState<LearningAgentContext | null>(null);
  const [vaultRefreshSignal, setVaultRefreshSignal] = useState(0);
  const [roiDrawMode, setRoiDrawMode] = useState<'lcz' | 'lulc' | null>(null);
  const [drawnRois, setDrawnRois] = useState<DrawnRoiFeature[]>([]);
  const [probedSpectrum, setProbedSpectrum] = useState<PixelSpectrumResult | null>(null);
  const [mapViewHint, setMapViewHint] = useState<import('./types').ExecuteResult['mapViewHint']>(null);

  const splitRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const openCodeFileInputRef = useRef<HTMLInputElement | null>(null);

  const appendFigures = useCallback((incoming: ScientificFigure[], autoOpen = false) => {
    if (!incoming.length) return;
    setScientificSources(prev=>[...incoming.map(f=>({title:f.title,dataUrl:f.svgText||f.imageUrl})),...prev].slice(0,24));
    setConsoleImages((prev) => [...incoming.map((f) => f.imageUrl), ...prev].slice(0, 24));
    setVaultRefreshSignal((n) => n + 1);
    if (autoOpen) {
      const first = incoming[0];
      setAnalyticsHistory((prev) => [
        {
          toolId: 'scientific_figure',
          toolName: first.title || '科研成图结果',
          title: first.title || '科研成图结果',
          subtitle: `已生成 ${incoming.length} 张科研图表`,
          metrics: [{ label: '图表数量', value: incoming.length, tone: 'accent' as const }],
          figures: incoming.map((f) => ({ title: f.title, dataUrl: f.imageUrl })),
          sourceCode: first.sourceCode,
          createdAt: first.createdAt,
        },
        ...prev,
      ].slice(0, 20));
      setAnalyticsActiveIdx(0);
      setAnalyticsWinOpen(true);
      setFloatWinZ((z) => {
        const top = Math.max(z.stats, z.analytics, z.tool) + 1;
        return { ...z, analytics: top };
      });
    }
  }, []);

  useEffect(() => {
    void fetchJson<{plugins:ExternalAgentPlugin[]}>(AGENT_BRIDGE_URL+'/agent-plugins/catalog')
      .then(r=>setExternalAgents(prev=>prev.length?prev:r.plugins)).catch(()=>{});
  }, []);

  const handleExternalAgentsUpdatedRef = useRef(handleExternalAgentsUpdated);
  handleExternalAgentsUpdatedRef.current = handleExternalAgentsUpdated;

  // 供智能体（Monster Hero / 外部 Agent 插件）通过桥接 SSE 驱动工作台全部导航界面
  const applyUiCommand = useCallback((cmd: Record<string, unknown> | null | undefined) => {
    if (!cmd || typeof cmd !== 'object') return;
    const validActivities = ['explorer', 'search', 'layers', 'toolbox', 'cartography', 'remote', 'mechanism', 'library', 'plugins', 'r_panel'];
    if (typeof cmd.activity === 'string' && validActivities.includes(cmd.activity)) {
      setActivity(cmd.activity as ActivityTab);
      setLeftOpen(true);
    }
    if (typeof cmd.leftOpen === 'boolean') setLeftOpen(cmd.leftOpen);
    if (cmd.layoutMode === 'split' || cmd.layoutMode === 'code' || cmd.layoutMode === 'map') {
      setLayoutMode(cmd.layoutMode);
      if (cmd.layoutMode !== 'map') setEditorOpen(true);
    }
    if (cmd.rightTab === 'agent' || cmd.rightTab === 'catalog' || cmd.rightTab === 'vault' || cmd.rightTab === 'symbology') {
      setRightTab(cmd.rightTab);
      setRightOpen(true);
    }
    if (typeof cmd.rightOpen === 'boolean') setRightOpen(cmd.rightOpen);
    if (typeof cmd.mechanismTopic === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(cmd.mechanismTopic)) {
      setActiveMechanismTopic(cmd.mechanismTopic as MechanismTopicId);
      setActivity('mechanism');
      setLeftOpen(true);
    }
    if (cmd.theme === 'dark' || cmd.theme === 'light') setTheme(cmd.theme);
    if (cmd.locale === 'zh' || cmd.locale === 'en') setLocale(cmd.locale);
    if (cmd.openSettings) {
      setRightOpen(true);
      setRightTab('agent');
      setSettingsTrigger((n) => n + 1);
    }
  }, []);

  // 将当前导航界面状态回传给智能体桥接（gis_get_ui_state 可读）
  useEffect(() => {
    const payload = {
      activity,
      leftOpen,
      layoutMode,
      rightTab,
      rightOpen,
      theme,
      locale,
      activeMechanismTopic,
      activeLearningProjectId: activeMechanismTopic || null,
      activeLearningSceneId: learningAgentContext?.sceneCount ? learningAgentContext.activeSceneTitle || null : null,
    };
    fetchJson(`${AGENT_BRIDGE_URL}/ui/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
    try {
      if (activeMechanismTopic) window.localStorage.setItem('gis-studio-active-learning-project', activeMechanismTopic);
      else window.localStorage.removeItem('gis-studio-active-learning-project');
    } catch {}
  }, [activity, leftOpen, layoutMode, rightTab, rightOpen, theme, locale, activeMechanismTopic, learningAgentContext?.activeSceneTitle, learningAgentContext?.sceneCount]);

  // 订阅智能体网关事件：单条持久 SSE 连接，切换右侧智能体标签不会重连丢事件，登录/退出毫秒级自动刷新
  useEffect(() => {
    const es = subscribeBridge();
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type !== 'event') return;
        if (msg.event === 'kernel_status' && typeof msg.ready === 'boolean') {
          setAgentKernelReady(msg.ready);
          return;
        }
        if (msg.event === 'ui_command' && msg.command) {
          applyUiCommand(msg.command as Record<string, unknown>);
          return;
        }
        if (msg.event === 'agent_plugins_updated' && Array.isArray(msg.plugins)) {
          handleExternalAgentsUpdatedRef.current(msg.plugins as ExternalAgentPlugin[]);
          return;
        }
        if (msg.event === 'deepseek_account_updated' || msg.event === 'deepseek_login') {
          void listExternalAgentPlugins().then((list) => handleExternalAgentsUpdatedRef.current(list)).catch(() => {});
        }
      } catch {
        // 忽略无法解析的事件帧
      }
    };
    return () => es.close();
  }, [applyUiCommand]);

  // Persist & apply theme/lang on root
  const completionCtxRef = useRef({ enabled: codeCompletionEnabled, layers, locale });
  completionCtxRef.current = { enabled: codeCompletionEnabled, layers, locale };

  useEffect(() => {
    const disposable = installGisCodeCompletion(() => completionCtxRef.current);
    return () => disposable.dispose();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('gis_studio_win_editor', JSON.stringify(editorWin));
    } catch {}
  }, [editorWin]);

  useEffect(() => {
    try {
      localStorage.setItem('gis_studio_win_bottom', JSON.stringify(bottomWin));
    } catch {}
  }, [bottomWin]);

  const startDragFloatingWin = useCallback(
    (which: 'editor' | 'bottom', e: React.MouseEvent, allowAutoUndock = false) => {
      if ((e.target as HTMLElement).closest('button, input, select, .editor-tab, .panel-tab')) return;
      const current = which === 'editor' ? editorWin : bottomWin;
      const setWin = which === 'editor' ? setEditorWin : setBottomWin;
      if (!current.floating && !allowAutoUndock) return;
      e.preventDefault();
      setTopFloatWin(which);
      const startX = e.clientX;
      const startY = e.clientY;
      let isFloating = current.floating;
      let origX = current.x;
      let origY = current.y;
      setIsDraggingSash(true);

      const onMove = (ev: MouseEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!isFloating) {
          if (Math.hypot(dx, dy) < 8) return;
          isFloating = true;
          origX = Math.max(12, Math.min(window.innerWidth - current.w - 12, ev.clientX - Math.min(180, current.w / 2)));
          origY = Math.max(42, Math.min(window.innerHeight - 120, ev.clientY - 16));
          setWin((prev) => ({ ...prev, floating: true, x: origX, y: origY }));
          return;
        }
        const nextX = Math.max(8, Math.min(window.innerWidth - 140, origX + dx));
        const nextY = Math.max(38, Math.min(window.innerHeight - 64, origY + dy));
        setWin((prev) => ({ ...prev, floating: true, x: nextX, y: nextY }));
      };
      const onUp = () => {
        setIsDraggingSash(false);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [editorWin, bottomWin]
  );

  const startResizeFloatingWin = useCallback(
    (which: 'editor' | 'bottom', e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const current = which === 'editor' ? editorWin : bottomWin;
      const setWin = which === 'editor' ? setEditorWin : setBottomWin;
      setTopFloatWin(which);
      const startX = e.clientX;
      const startY = e.clientY;
      const origW = current.w;
      const origH = current.h;
      setIsDraggingSash(true);

      const onMove = (ev: MouseEvent) => {
        const nextW = Math.max(340, Math.min(window.innerWidth - current.x - 10, origW + (ev.clientX - startX)));
        const nextH = Math.max(180, Math.min(window.innerHeight - current.y - 30, origH + (ev.clientY - startY)));
        setWin((prev) => ({ ...prev, w: nextW, h: nextH }));
      };
      const onUp = () => {
        setIsDraggingSash(false);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [editorWin, bottomWin]
  );

  const resetWindowLayout = useCallback(() => {
    setLeftOpen(true);
    setRightOpen(true);
    setEditorOpen(true);
    setBottomOpen(true);
    setBottomMaximized(false);
    setLayoutMode('split');
    setEditorWin((prev) => ({ ...prev, floating: false }));
    setBottomWin((prev) => ({ ...prev, floating: false }));
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {}
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('lang', locale === 'zh' ? 'zh-CN' : 'en');
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {}
  }, [locale]);

  // Global VS Code keyboard shortcuts (Ctrl+K, Ctrl+B, Ctrl+J, Ctrl+Shift+F)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setActivity('search');
        setLeftOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        setPaletteQuery('');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setLeftOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        toggleBottomPanelSmart();
      } else if (e.key === 'Escape' && paletteOpen) {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen]);

  const activeTab = useMemo(
    () => openTabs.find((tabItem) => tabItem.name === activeTabName) || openTabs[0] || null,
    [openTabs, activeTabName]
  );
  const activeTabNameSafe = activeTab?.name || '';
  const activeTabContentSafe = activeTab?.content || '';

  const activeLayer = useMemo(
    () => layers.find((l) => l.id === activeLayerId) || layers[0] || null,
    [layers, activeLayerId]
  );

  // Live VS Code Problems diagnostics (runtime errors + layer CRS/empty warnings)
  const problems = useMemo(() => {
    const list: Array<{ severity: 'error' | 'warning'; source: string; message: string }> = [];
    if (consoleErr) {
      list.push({ severity: 'error', source: activeTabNameSafe || 'script', message: consoleErr.split('\n')[0] || consoleErr });
    }
    for (const l of layers) {
      if (!l.crs || l.crs.toLowerCase() === 'unknown') {
        list.push({ severity: 'warning', source: l.name, message: t.problemMissingCrs });
      }
      if (l.featureCount === 0) {
        list.push({ severity: 'warning', source: l.name, message: t.problemEmptyLayer });
      }
    }
    return list;
  }, [activeTabNameSafe, consoleErr, layers, t.problemEmptyLayer, t.problemMissingCrs]);

  const errorCount = problems.filter((p) => p.severity === 'error').length;
  const warningCount = problems.filter((p) => p.severity === 'warning').length;

  const pushNotification = useCallback((msg: string) => {
    setNotifications((prev) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev].slice(0, 12));
  }, []);

  const refreshScripts = useCallback(async () => {
    try {
      const list = await listScripts();
      setScripts(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const resume=useMemo(()=>({
    activity, layoutMode, editorOpen,editorRatio,editorWin,bottomWin, leftOpen,leftWidth,toolWidth,
    rightOpen,rightWidth,rightTab,bottomOpen,bottomTab,openBottomTabs,bottomHeight,chartHeight,bottomMaximized,
    officeWindows,selectedFeature, drawnRois, consoleLog,consoleErr,consoleImages, rPlotHistory,rPlotIdx,
    analyticsHistory,analyticsWinOpen,analyticsActiveIdx,scientificSources,selectedToolId,dockedToolDraft,
    quickStatsOpen,quickStatsLayerId,activeMechanismTopic, floatingTool
  }),[activity,layoutMode,editorOpen,editorRatio,editorWin,bottomWin,leftOpen,leftWidth,toolWidth,
    rightOpen,rightWidth,rightTab,bottomOpen,bottomTab,openBottomTabs,bottomHeight,chartHeight,bottomMaximized,
    officeWindows,selectedFeature,drawnRois,consoleLog,consoleErr,consoleImages,rPlotHistory,rPlotIdx,
    analyticsHistory,analyticsWinOpen,analyticsActiveIdx,scientificSources,selectedToolId,dockedToolDraft,
    quickStatsOpen,quickStatsLayerId,activeMechanismTopic,floatingTool]);
  const [tileRetry,retryTiles]=useState(0);
  const [tileIssue,setTileIssue]=useState('');
  const pendingTiles=layers.filter(l=>l.pendingTile).map(l=>l.id).join(',');
  useEffect(()=>{
    setTileIssue('');
    if(!pendingTiles||!projectReady||job)return;
    let live=true;
    void fetchJson<{layers:GeoLayer[];failed:string[]}>(ENGINE_URL+'/gee/reconnect',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspace:workspacePath})
    }).then(result=>{
      if(!live)return;
      if(result.layers.some(l=>l.pendingTile))setTileIssue(result.failed.length?'部分 GEE 图层需要重新连接':'临时瓦片需要重新添加数据源');
      setLayers(old=>old.map(l=>{
        const updated=result.layers.find(r=>r.id===l.id);
        return l.pendingTile&&updated?.tileUrl?{...l,tileUrl:updated.tileUrl,pendingTile:false}:l;
      }));
    }).catch(()=>{if(live)setTileIssue('GEE 图层待连接，请检查网络和授权')});
    return ()=>{live=false};
  },[workspacePath,pendingTiles,projectReady,tileRetry,!!job]);
  const restoreSession = useCallback(async (state:ProjectSession, files:ScriptEntry[], cancelled:()=>boolean)=>{
    const ui=beginProject(state);
    const saved=(ui.resume||{}) as Partial<typeof resume>;

    setBlenderTransfer(null);
    setQueuedFigure(null);
    const desired=ui.tabs || files.filter(f=>/\.(py|ipynb|r)$/i.test(f.name)).slice(0,1).map(f=>f.name);
    const tabs:OpenTab[]=[];
    const warnings=[...state.warnings];
    for (const name of desired) {
      if(cancelled())return;
      const draft=ui.drafts?.[name];
      if(draft&&typeof draft.content==='string'){
        recoverRevision(name,draft.revision||'missing');
        tabs.push({name,content:draft.content,dirty:true});
        continue;
      }
      if(!files.some(f=>f.name===name))continue;
      try{tabs.push({name,content:await readScript(name),dirty:false});}catch(e){warnings.push(String(e));}
    }
    if(cancelled())return;
    toolDrafts.clear();
    for(const [key,value] of Object.entries(ui.studios||{})){
      if(key.startsWith('tool:'))toolDrafts.set(toolHistoryKey(state.workspace)+':'+key.slice(5),value as ToolDraft);
    }
    setStudios(ui.studios||{});
    setLayers(state.layers);
    setActiveLayerId(state.layers.some(l=>l.id===ui.activeLayer)?ui.activeLayer||null:state.layers.at(-1)?.id||null);
    setOpenTabs(tabs);
    setActiveTabName(tabs.find(t=>t.name===ui.active)?.name||tabs[0]?.name||'');
    setScripts(files);
    setActivity(saved.activity??'explorer');
    setLayoutMode(saved.layoutMode??'split');
    setEditorOpen(saved.editorOpen??true);
    setEditorRatio(saved.editorRatio??.45);
    if(saved.editorWin)setEditorWin(saved.editorWin);
    if(saved.bottomWin)setBottomWin(saved.bottomWin);
    setLeftOpen(saved.leftOpen??true);setLeftWidth(saved.leftWidth??264);setToolWidth(saved.toolWidth??352);
    setRightOpen(saved.rightOpen??true);setRightWidth(saved.rightWidth??356);setRightTab(saved.rightTab??'agent');
    setBottomOpen(saved.bottomOpen??true);setBottomTab(saved.bottomTab??'output');
    if(saved.openBottomTabs)setOpenBottomTabs(saved.openBottomTabs);
    setBottomHeight(saved.bottomHeight??210);if(saved.chartHeight)setChartHeight(saved.chartHeight);
    setBottomMaximized(saved.bottomMaximized??false);
    setOfficeWindows(saved.officeWindows??[]);
    zCounterRef.current=Math.max(770,...(saved.officeWindows??[]).map(w=>w.z));
    setSelectedFeature(saved.selectedFeature??null);
    setDrawnRois(saved.drawnRois??[]);
    setConsoleImages(saved.consoleImages??[]);setConsoleLog(saved.consoleLog??'');setConsoleErr(saved.consoleErr??null);
    setRPlotHistory(saved.rPlotHistory??[]);setRPlotIdx(saved.rPlotIdx??0);
    setScientificSources(saved.scientificSources??[]);
    setAnalyticsHistory(saved.analyticsHistory??[]);setAnalyticsActiveIdx(saved.analyticsActiveIdx??0);
    setAnalyticsWinOpen(saved.analyticsWinOpen??false);
    setSelectedToolId(saved.selectedToolId??null);setDockedToolDraft(saved.dockedToolDraft??null);
    setQuickStatsOpen(saved.quickStatsOpen??false);setQuickStatsLayerId(saved.quickStatsLayerId??null);
    setFloatingTool(saved.floatingTool??null);
    if(saved.activeMechanismTopic)setActiveMechanismTopic(saved.activeMechanismTopic);
    setCanRestoreReset(!!state.canRestoreReset);
    if(state.activeJob){
      void followActiveJob(state.activeJob,setJob,cancelled).then(next=>{
        if(next&&!cancelled()){setLayers(next.layers);setVaultRefreshSignal(v=>v+1);}
      }).catch(e=>{if(!cancelled())setSessionWarning(String(e))}).finally(()=>{if(!cancelled())setJob(null)});
    }
    setMapViewHint(null);
    setZoomTarget(null);
    setSnapshotPending(false);
    setSessionWarning(warnings.join(' · '));
    setProjectReady(true);
  },[]);
  const projectUi=useMemo<ProjectUi>(()=>({
    tabs:openTabs.map(tab=>tab.name),active:activeTabName,activeLayer:activeLayerId,studios,resume,
    drafts:Object.fromEntries(openTabs.filter(tab=>tab.dirty).map(tab=>[tab.name,{content:tab.content,revision:fileRevision(tab.name)}])),
  }),[openTabs,activeTabName,activeLayerId,studios,resume]);
  const persist=useCallback((confirm=false)=>saveProject(workspacePath,layers,projectUi,confirm),
    [workspacePath,layers,projectUi]);
  useEffect(()=>{
    if(!projectReady||!workspacePath||sessionWarning)return;
    const flush=()=>{if(snapshotPending||job)rememberClosingSession(projectUi)};
    window.addEventListener('pagehide',flush);
    return ()=>window.removeEventListener('pagehide',flush);
  },[projectReady,workspacePath,sessionWarning,projectUi,snapshotPending,job]);
  useEffect(()=>{
    if(!projectReady || !workspacePath || sessionWarning || job || running)return;
    let current = true;
    setSnapshotPending(true);
    const timer = setTimeout(async () => {
      try {
        await persist();
        if(current)setSnapshotPending(false);
      } catch(e) {
        if(current)setSessionWarning(String(e));
      }
    },420);
    return () => {current=false; clearTimeout(timer);};
  },[projectReady,workspacePath,sessionWarning,persist,job,running]);

  // Initial load: Python GIS engine, Monster Hero Agent Kernel, scripts & library
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      for (let attempt = 0; attempt < 25 && !cancelled; attempt++) {
        try {
          const st = await getEngineStatus();
          if (!cancelled) {
            setEngine(st);
            void refreshToolboxCatalog();
                    break;
          }
        } catch {
          await new Promise((r) => setTimeout(r, 350));
        }
      }

      try {
        const ws=await getWorkspaceInfo();
        if(cancelled)return;
        bindWorkspace(ws.path);
        setWorkspaceDirName(ws.name);
        setWorkspacePath(ws.path);
        const [state,files]=await Promise.all([loadProject(),listScripts()]);
        if(!cancelled)await restoreSession(state,files,()=>cancelled);
        const cat=await getWorkspaceCatalog();
        if(!cancelled)setCatalog(cat);
      } catch(e){if(!cancelled)setSessionWarning(String(e));}

      try {
        const lib = await searchLibraryItems();
        if (!cancelled) setLibraryItems(lib.items || []);
      } catch {}

      try {
        const envs = await discoverEnvironments(false);
        if (!cancelled) setEnvironments(envs);
      } catch {}
    };
    void init();

    const pollKernel = async () => {
      for (let attempt = 0; attempt < 40 && !cancelled; attempt++) {
        try {
          const h = await getAgentBridgeHealth();
          if (!cancelled && h.kernelReady) {
            setAgentKernelReady(true);
            void listExternalAgentPlugins().then(setExternalAgents).catch(()=>{});
            return;
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 1000));
      }
    };
    void pollKernel();

    return () => {
      cancelled = true;
    };
  }, []);

  const updateActiveCode = useCallback(
    (nextCode: string) => {
      if (!activeTab) {
        const name = `untitled_${Date.now() % 1000}.py`;
        setOpenTabs([{ name, content: nextCode, dirty: true }]);
        setActiveTabName(name);
        return;
      }
      setOpenTabs((prev) =>
        prev.map((tabItem) => (tabItem.name === activeTab.name ? { ...tabItem, content: nextCode, dirty: true } : tabItem))
      );
    },
    [activeTab]
  );

  const handleOpenScript = useCallback(
    async (name: string) => {
      if (isOfficeEditableFile(name)) {
        openOfficeFile(name);
        return;
      }
      const existing = openTabs.find((tabItem) => tabItem.name === name);
      if (existing) {
        setActiveTabName(name);
        setEditorOpen(true);
        if (layoutMode === 'map') setLayoutMode('split');
        return;
      }
      try {
        const content = await readScript(name);
        setOpenTabs((prev) => [...prev, { name, content, dirty: false }]);
        setActiveTabName(name);
        setEditorOpen(true);
        if (layoutMode === 'map') setLayoutMode('split');
      } catch (e) {
        setConsoleErr(String(e));
        setBottomOpen(true);
        setBottomTab('output');
      }
    },
    [layoutMode, openTabs, openOfficeFile]
  );

  const handleCloseTab = useCallback(
    (name: string) => {
      if(openTabs.some(t=>t.name===name && t.dirty)&&!window.confirm('「'+name+'」尚未保存。确定放弃更改并关闭吗？'))return;
      setOpenTabs((prev) => {
        const idx = prev.findIndex((tabItem) => tabItem.name === name);
        const next = prev.filter((tabItem) => tabItem.name !== name);
        if (activeTabName === name) {
          const fallback = next[Math.max(0, idx - 1)] || next[0];
          setActiveTabName(fallback ? fallback.name : '');
        }
        return next;
      });
    },
    [activeTabName,openTabs]
  );

  const handleSave = useCallback(async () => {
    if (!activeTab) return;
    try {
      await saveScript(activeTab.name, activeTab.content);
      setOpenTabs((prev) =>
        prev.map((tabItem) => (tabItem.name === activeTab.name && tabItem.content === activeTab.content ? { ...tabItem, dirty: false } : tabItem))
      );
      await refreshScripts();
      setConsoleLog(`[${new Date().toLocaleTimeString()}] ${t.saveBtn}: ${activeTab.name}`);
    } catch (e) {
      setConsoleErr(String(e));
      setBottomOpen(true);
      setBottomTab('output');
    }
  }, [activeTab, refreshScripts, t.saveBtn]);

  const handleSaveAs = useCallback(async () => {
    if (!activeTab) return;
    const nextName = window.prompt(t.menuSaveAs, activeTab.name);
    if (!nextName || !nextName.trim()) return;
    try {
      if(scripts.some(f=>f.name===nextName.trim()) && !window.confirm("目标文件已存在，确定覆盖吗？"))return;
      await saveScript(nextName.trim(), activeTab.content);
      await refreshScripts();
      setOpenTabs((prev) => [
        ...prev.filter((tb) => tb.name !== nextName.trim()),
        { name: nextName.trim(), content: activeTab.content, dirty: false },
      ]);
      setActiveTabName(nextName.trim());
      pushNotification(`${t.saveBtn}: ${nextName.trim()}`);
    } catch (e) {
      setConsoleErr(String(e));
    }
  }, [activeTab, pushNotification, refreshScripts, t.menuSaveAs, t.saveBtn]);

  const handleSaveAll = useCallback(async () => {
    for (const tb of openTabs) {
      if (tb.dirty) {
        await saveScript(tb.name, tb.content);
      }
    }
    setOpenTabs((prev) => prev.map((tb) => openTabs.some(t=>t.name===tb.name && t.dirty && t.content===tb.content) ? { ...tb, dirty: false } : tb));
    await refreshScripts();
    pushNotification(t.menuSaveAll);
  }, [openTabs, pushNotification, refreshScripts, t.menuSaveAll]);

  const handleRevertFile = useCallback(async () => {
    if (!activeTab) return;
    try {
      const fresh = await readScript(activeTab.name);
      setOpenTabs((prev) =>
        prev.map((tb) => (tb.name === activeTab.name ? { ...tb, content: fresh, dirty: false } : tb))
      );
      pushNotification(`${t.menuRevertFile}: ${activeTab.name}`);
    } catch (e) {
      setConsoleErr(String(e));
    }
  }, [activeTab, pushNotification, t.menuRevertFile]);

  const refreshCatalog = useCallback(async (root?: string) => {
    setCatalogLoading(true);
    try {
      const cat = await getWorkspaceCatalog(root);
      setCatalog(cat);
    } catch {
      // ignore
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  const handleLoadCatalogDataset = useCallback(
    async (node: Pick<CatalogNode, 'path' | 'name' | 'subLayer'>) => {
      try {
        const res = await loadSpatialFilePath(node.path, node.subLayer || node.name.replace(/\.[^.]+$/, ''), node.subLayer);
        setLayers(res.layers || []);
        if (res.layer) {
          setActiveLayerId(res.layer.id);
          setSelectedFeature(null);
          if (res.layer.bounds) setZoomTarget([...res.layer.bounds]);
          setLeftOpen(true);
          setActivity('layers');
          setConsoleLog(
            `[${new Date().toLocaleTimeString()}] ${res.layer.name} (${res.layer.featureCount} · ${res.elapsedMs} ms) -> ${res.variableName}`
          );
          pushNotification(`${t.catalogAddLayer}: ${res.layer.name}`);
        }
      } catch (e) {
        setConsoleErr(String(e));
        setBottomOpen(true);
        setBottomTab('output');
      }
    },
    [pushNotification, t.catalogAddLayer]
  );

  const handleReorderLayers = useCallback(async (fromIdx: number, toIdx: number) => {
    if (!layers[fromIdx] || !layers[toIdx] || fromIdx===toIdx) return;
    const next=layers.slice();
    next.splice(toIdx,0,...next.splice(fromIdx,1));
    try {
      const result=await reorderLayersApi(next.map(layer=>layer.id));
      if(!result.ok)throw new Error('图层排序失败');
      setLayers(prev=>{
        const rank=new Map(next.map((l,i)=>[l.id,i]));
        return [...prev].sort((a,b)=>(rank.get(a.id)??next.length)-(rank.get(b.id)??next.length));
      });
    }catch(error){pushNotification(String(error))}
  }, [layers,pushNotification]);

  const handleRenameLayer = useCallback(async (layerId: string, nextName: string) => {
    try {
      await renameLayerApi(layerId,nextName);
      setLayers(prev=>prev.map(l=>l.id===layerId?{...l,name:nextName}:l));
    } catch(e){pushNotification(String(e));}
  }, [pushNotification]);

  const handleOpenFolderDialog = useCallback(async () => {
    try {
      const res = await browseWindowsFolder(workspacePath || undefined);
      if (res.path && res.path!==workspacePath) {
        if(running || job || nativeCalls)throw new Error("请先结束当前任务");
        if(pending && sessionWarning && !window.confirm('有尚未备份的修改，确定离开当前工程吗？'))return;
        if(snapshotPending && sessionWarning && !window.confirm('工程快照保存失败，确定放弃本次图层和样式更改并切换工程吗？'))return;
        if(projectReady && !sessionWarning) await persist();
        const switched = await setWorkspaceDir(res.path);
        bindWorkspace(switched.path);
        setProjectReady(false);
        setWorkspaceDirName(switched.name || res.path);
        setWorkspacePath(switched.path);
        setOpenTabs([]);setOfficeWindows([]);setLayers([]);setActiveLayerId(null);setStudios({});setCatalog(null);setActivity('explorer');
        await restoreSession({...switched,workspace:switched.path},switched.scripts||[],()=>false);
        void refreshCatalog(switched.path);
        void syncAgentWorkspace(switched.path).catch(e=>pushNotification(String(e)));
        pushNotification(`${t.menuOpenFolder}: ${res.path}`);
      }
    } catch (e) {
      pushNotification(String(e));
    }
  }, [pushNotification, refreshCatalog, t.menuOpenFolder, workspacePath,projectReady,sessionWarning,persist,pending,job,running,restoreSession,snapshotPending,nativeCalls]);

  // Global VS Code File Shortcuts (Ctrl+S, Ctrl+Shift+S, Ctrl+O)
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if(e.defaultPrevented || (e.target instanceof HTMLElement && e.target.closest('[data-office-window]')))return;
      if(activity==='figures'&&(k==='s'||k==='o')){
        e.preventDefault();
        if(k==='o')document.querySelector<HTMLInputElement>('.fig-studio input[type="file"]')?.click();
        else if(projectReady && workspacePath && !sessionWarning && !job)
          void persist().then(()=>pushNotification('图版已保存到当前工程')).catch(e=>pushNotification(String(e)));
        else pushNotification(sessionWarning||'工程尚不可写，请先导出图版。');
        return;
      }
      if (k === 's' && e.shiftKey) {
        e.preventDefault();
        void handleSaveAs();
      } else if (k === 's') {
        e.preventDefault();
        void handleSave();
      } else if (k === 'o') {
        e.preventDefault();
        openCodeFileInputRef.current?.click();
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [handleSave, handleSaveAs,activity,persist,sessionWarning,job,workspacePath,projectReady,pushNotification]);

  // Auto-scroll active editor tab into view cleanly
  useEffect(() => {
    const el = document.querySelector('.editor-tab.active');
    if (el && 'scrollIntoView' in el) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    }
  }, [activeTabName]);

  // VS Code Auto-Save effect
  useEffect(() => {
    if (!autoSave || !activeTab?.dirty) return;
    const timer = setTimeout(() => {
      void handleSave();
    }, 1200);
    return () => clearTimeout(timer);
  }, [activeTab?.content, activeTab?.dirty, autoSave, handleSave]);

  const refreshEnvironments = useCallback(async (force = true) => {
    setEnvLoading(true);
    try {
      const envs = await discoverEnvironments(force);
      setEnvironments(envs);
    } catch (e) {
      pushNotification(String(e));
    } finally {
      setEnvLoading(false);
    }
  }, [pushNotification]);

  const handleSelectPythonEnv = useCallback(async (pythonPath: string) => {
    try {
      const envs = await selectEnvironment({ pythonPath });
      setEnvironments(envs);
      const chosen = envs.pythonEnvironments.find((p) => p.path.toLowerCase() === pythonPath.toLowerCase());
      pushNotification(`Python: ${chosen?.displayName || pythonPath}`);
    } catch (e) {
      setConsoleErr(String(e));
    }
  }, [pushNotification]);

  const handleSelectREnv = useCallback(async (rPath: string) => {
    try {
      const envs = await selectEnvironment({ rPath });
      setEnvironments(envs);
      const chosen = envs.rEnvironments.find((r) => r.path.toLowerCase() === rPath.toLowerCase());
      pushNotification(`R: ${chosen?.displayName || rPath}`);
    } catch (e) {
      setConsoleErr(String(e));
    }
  }, [pushNotification]);

  const handleCreateScript = useCallback(
    async (extOrPath: string = '.py', template?: string) => {
      let candidate = extOrPath.trim() || '.py';
      const isBareExt = /^\.[a-zA-Z0-9]+$/.test(candidate);
      if (isBareExt) {
        const ext = candidate;
        const lowExt = ext.toLowerCase();
        let idx = scripts.length + 1;
        const prefixMap: Record<string, string> = {
          '.ipynb': 'notebook_',
          '.r': 'r_spatial_',
          '.py': 'analysis_',
          '.ts': 'module_',
          '.tsx': 'component_',
          '.js': 'script_',
          '.html': 'page_',
          '.css': 'style_',
          '.cpp': 'main_',
          '.c': 'main_',
          '.java': 'Main_',
          '.go': 'main_',
          '.rs': 'main_',
          '.sh': 'run_',
          '.ps1': 'run_',
          '.sql': 'query_',
          '.json': 'config_',
          '.yaml': 'config_',
          '.md': 'notes_',
        };
        const prefix = prefixMap[lowExt] || 'file_';
        candidate = `${prefix}${idx}${ext}`;
        const existingNames = new Set(scripts.map((s) => s.name));
        while (existingNames.has(candidate)) {
          idx += 1;
          candidate = `${prefix}${idx}${ext}`;
        }
      }
      try {
        const created = await createScript(candidate, { template });
        await refreshScripts();
        setOpenTabs((prev) => {
          const exists = prev.some((tabItem) => tabItem.name === created.name);
          if (exists) {
            return prev.map((tabItem) =>
              tabItem.name === created.name ? { ...tabItem, content: created.content, dirty: false } : tabItem
            );
          }
          return [...prev, { name: created.name, content: created.content, dirty: false }];
        });
        setActiveTabName(created.name);
        setEditorOpen(true);
        if (layoutMode === 'map') setLayoutMode('split');
        pushNotification(`${locale === 'zh' ? '已创建文件' : 'Created'}: ${created.name}`);
      } catch (e) {
        setConsoleErr(String(e));
        setBottomOpen(true);
        setBottomTab('output');
      }
    },
    [layoutMode, locale, pushNotification, refreshScripts, scripts]
  );

  const handleOpenInExternalEditor = useCallback(
    async (editor: 'trae' | 'qoder' | 'code' | 'auto') => {
      try {
        const res = await openInExternalEditorApi(editor, activeTabNameSafe || undefined);
        pushNotification(
          res.ok
            ? locale === 'zh'
              ? `已调用 ${res.editor || editor} 打开工作区${activeTabNameSafe ? ` (${activeTabNameSafe})` : ''}`
              : `Opened workspace in ${res.editor || editor}`
            : res.message || 'Failed to launch editor'
        );
      } catch (e) {
        pushNotification(String(e instanceof Error ? e.message : e));
      }
    },
    [activeTabNameSafe, locale, pushNotification]
  );

  const handleSyncAnalyticsMapField = useCallback(
    (layerName: string, spec: AnalyticsMapFieldSpec, mode: '2d' | '3d') => {
      const target = layers.find((l) => l.name === layerName);
      if (!target) return;
      setLayers((prev) =>
        prev.map((l) =>
          l.id === target.id
            ? {
                ...l,
                visible: true,
                style: {
                  ...l.style,
                  mode: 'graduated',
                  field: spec.field,
                  ramp: spec.ramp || l.style.ramp || 'Viridis',
                  extrudeField: mode === '3d' ? spec.field : null,
                  extrudeScale: mode === '3d' ? l.style.extrudeScale || 1.2 : l.style.extrudeScale,
                },
              }
            : l
        )
      );
      setActiveLayerId(target.id);
      if (mode === '3d') openTerrain();
    },
    [layers]
  );

  const handleDeleteScript = useCallback(
    async (name: string) => {
      try {
        await deleteScript(name);
        await refreshScripts();
        setOpenTabs((prev) => {
          const filtered = prev.filter((tabItem) => tabItem.name !== name);
          if (activeTabName === name) {
            setActiveTabName(filtered[0]?.name || '');
          }
          return filtered;
        });
      } catch (e) {
        setConsoleErr(String(e));
        setBottomOpen(true);
        setBottomTab('output');
      }
    },
    [activeTabName, refreshScripts]
  );

  const applyToolResult = useCallback((res:ToolboxRunResult) => {
    if (!res.ok) return;
    if (res.layers) {
      const result = res.layers.filter(r=>!layers.some(l=>l.id===r.id)).at(-1);
      setLayers(res.layers);
      if (result) setActiveLayerId(result.id);
    }
    setNotifications(prev=>[`[${res.toolName}] 完成 (${res.elapsedMs}ms)`,...prev].slice(0,20));
    if (res.analytics) {
      setAnalyticsHistory(prev=>[{...res.analytics!, sourceCode: res.sourceCode || res.analytics?.sourceCode,
        createdAt: new Date().toLocaleTimeString(), log:[res.stdout,res.stderr].filter(Boolean).join('\n')},...prev].slice(0,20));
      setAnalyticsActiveIdx(0);
      setAnalyticsWinOpen(true);
      bumpFloatZ('analytics');
    }
    if (res.mapViewHint) setMapViewHint({...res.mapViewHint});
  },[layers,bumpFloatZ]);

  const runCode = useCallback(
    async (sourceCode: string, scriptLabel: string) => {
      if (running) return;
      const low = scriptLabel.toLowerCase();
      if (low.endsWith('.ipynb')) {
        setNbRunAllSignal((n) => n + 1);
        return;
      }
      if (low.endsWith('.r') && !rPluginEnabled) {
        setConsoleErr(t.pluginDisabledNotice);
        setBottomOpen(true);
        setBottomTab('output');
        return;
      }
      setRunning(true);
      setConsoleErr(null);
      setConsoleImages([]);
      try {
        const model = /^# GIS-STUDIO-MODEL (model_\w+)\s*$/m.exec(sourceCode.split('\n',1)[0]);
        if (model && low.endsWith('.py')) {
          const result = await runToolboxToolApi({toolId:model[1],code:sourceCode,params:{},replay:true});
          setLastElapsed(result.elapsedMs);
          setConsoleLog([result.stdout, result.stderr].filter(Boolean).join('\n'));
          if (!result.ok) throw Error(result.error || '模型脚本运行失败');
          applyToolResult(result);
          return;
        }
        const res = low.endsWith('.r')
          ? await executeR(sourceCode, environments?.activeRPath || undefined)
          : await executePython(sourceCode, false, environments?.activePythonPath || undefined);
        setLastElapsed(res.elapsedMs);
        if (res.mapViewHint) setMapViewHint({ ...res.mapViewHint });
        setConsoleImages(res.images || []);
        if (res.images && res.images.length > 0) {
          const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          appendFigures(
            res.images.map((imgUrl, i) => ({
              id: `run_${Date.now()}_${i}`,
              title: `${scriptLabel} (${i + 1})`,
              category: low.endsWith('.r') ? 'r' : 'python',
              imageUrl: imgUrl,
              sourceCode,
              language: low.endsWith('.r') ? 'r' : 'python',
              createdAt: nowStr,
            })),
            false
          );
        }
        if (low.endsWith('.r')) {
          if (Array.isArray(res.workspace)) setRWorkspace(res.workspace);
          if (res.images?.length) {
            setRPlotHistory((prev) => {
              const merged = [...prev, ...(res.images || [])].slice(-20);
              setRPlotIdx(merged.length - 1);
              return merged;
            });
            setRDrawerMode('plots');
          }
        }
        setConsoleLog(
          [
            `[${new Date().toLocaleTimeString()}] ${scriptLabel} (${res.elapsedMs} ms)${res.interpreter ? ` · ${res.interpreter}` : ''}`,
            res.stdout?.trim(),
            res.stderr?.trim(),
          ]
            .filter(Boolean)
            .join('\n')
        );
        if (!res.ok && res.error) {
          setConsoleErr(res.error);
          setBottomOpen(true);
          setBottomTab('output');
        } else {
          if (res.images?.length) {
            setBottomOpen(true);
            setBottomTab('output');
          }
          setLayers(res.layers || []);
          if (res.layers?.length) {
            const newest = res.layers[res.layers.length - 1];
            setActiveLayerId(newest.id);
            setSelectedFeature(null);
            if (newest.bounds) setZoomTarget([...newest.bounds]);
            setLeftOpen(true);
            setActivity('layers');
          }
        }
      } catch (e) {
        setConsoleErr(String(e));
        setBottomOpen(true);
        setBottomTab('output');
      } finally {
        setRunning(false);
      }
    },
    [applyToolResult, environments?.activePythonPath, environments?.activeRPath, rPluginEnabled, running, t.pluginDisabledNotice]
  );

  const handleRun = useCallback(() => {
    if (!activeTab) return;
    void runCode(activeTab.content, activeTab.name);
  }, [activeTab, runCode]);

  const handleReset = useCallback(async () => {
    try {
      if(running||job||nativeCalls||sessionWarning||!projectReady)throw new Error('请先结束任务并确认工程已正常保存。');
      if(!window.confirm('重置将结束当前 Python 会话并清空地图。可恢复重置前的本地图层，临时变量和在线图层无法恢复。继续吗？'))return;
      await persist();
      const state=await resetKernel();
      setCanRestoreReset(!!state.canRestoreReset);
      setLayers([]);
      setActiveLayerId(null);
      setSelectedFeature(null);
      setConsoleErr(null);
      setConsoleLog(`[${new Date().toLocaleTimeString()}] ${t.resetBtn}`);
    } catch (e) {
      setConsoleErr(String(e));
      setBottomOpen(true);
      setBottomTab('output');
    }
  }, [t.resetBtn,running,job,sessionWarning,projectReady,persist,nativeCalls]);

  const importToolLayer = async (file:File) => {
    const {layer} = await uploadSpatialFile(file);
    setLayers(prev=>[...prev.filter(l=>l.id!==layer.id),layer]);
    setActiveLayerId(layer.id);
    if(layer.bounds) setZoomTarget([...layer.bounds]);
    return layer;
  };
  const openToolScript = (file:string,code:string) => {
    const taken = new Set([...scripts,...openTabs].map(t=>t.name.toLowerCase()));
    let filename=file;
    for(let i=2;taken.has(filename.toLowerCase());i++)filename=file.replace(/\.py$/, '_'+i+'.py');
    setOpenTabs(prev=>[...prev,{name:filename,content:code,dirty:true}]);
    setActiveTabName(filename);
    setEditorOpen(true);
    setLayoutMode('split');
  };
  const ingestFiles = useCallback(async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (!arr.length) return;
    setImporting(true);
    setConsoleErr(null);
    const logs: string[] = [];
    let lastLayer: GeoLayer | null = null;
    try {
      for (const file of arr) {
        const loaded = await uploadSpatialFile(file);
        lastLayer = loaded.layer;
        setLayers((prev) => [...prev.filter((l) => l.id !== loaded.layer.id), loaded.layer]);
        logs.push(
          `[${new Date().toLocaleTimeString()}] ${loaded.layer.name} (${loaded.layer.featureCount.toLocaleString()}, ${loaded.layer.crs}) → ${loaded.variableName} (${loaded.elapsedMs} ms)`
        );
      }
      if (lastLayer) {
        setActiveLayerId(lastLayer.id);
        setSelectedFeature(null);
        if (lastLayer.bounds) setZoomTarget([...lastLayer.bounds]);
        setLeftOpen(true);
        setActivity(prev=>prev==='cartography'||prev==='workflow'||prev==='figures'?prev:'layers');
        if (lastLayer.layerType === 'vector' || lastLayer.layerType === 'table') {
          setBottomOpen(true);
          setBottomTab('attributes');
        }
      }
      if (logs.length) setConsoleLog(logs.join('\n'));
    } catch (e) {
      setConsoleErr(String(e));
      setBottomOpen(true);
      setBottomTab('output');
    } finally {
      setImporting(false);
    }
  }, []);

  const handleImportVector = useCallback(async () => {
    try {
      const wailsLoaded = await loadVectorFileDialog();
      if (wailsLoaded) {
        setLayers((prev) => [...prev.filter((l) => l.id !== wailsLoaded.layer.id), wailsLoaded.layer]);
        setActiveLayerId(wailsLoaded.layer.id);
        if (wailsLoaded.layer.bounds) setZoomTarget([...wailsLoaded.layer.bounds]);
        setLeftOpen(true);
        setActivity('layers');
        setBottomOpen(true);
        setBottomTab('attributes');
        return;
      }
      if (!window.go?.main?.App) fileInputRef.current?.click();
    } catch (e) {
      setConsoleErr(String(e));
      setBottomOpen(true);
      setBottomTab('output');
    }
  }, []);

  const handleToggleLayer = useCallback((id: string) => {
    setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l)));
  }, []);

  const layersRef = useRef<GeoLayer[]>([]);
  useEffect(() => {
    layersRef.current = layers;
  }, [layers]);
  const rasterRestyleTimersRef = useRef<Record<string, number>>({});
  useEffect(
    () => () => {
      Object.values(rasterRestyleTimersRef.current).forEach((h) => window.clearTimeout(h));
    },
    []
  );

  const handleUpdateStyle = useCallback((layerId: string, patch: Partial<LayerStyle>) => {
    const nextLayers = layersRef.current.map((l) =>
      l.id === layerId ? { ...l, style: { ...l.style, ...patch } } : l
    );
    layersRef.current = nextLayers;
    setLayers((prev) =>
      prev.map((l) => (l.id === layerId ? { ...l, style: { ...l.style, ...patch } } : l))
    );

    const target = nextLayers.find((l) => l.id === layerId);
    if (!target || target.layerType !== 'raster') return;
    const touchesRaster = (Object.keys(patch) as Array<keyof LayerStyle>).some((k) =>
      ['rasterMode', 'rasterBand', 'rgbBands', 'rasterCmap', 'rasterStretch', 'rasterGamma', 'rasterInvert', 'ramp'].includes(String(k))
    );
    if (!touchesRaster) return;

    if (rasterRestyleTimersRef.current[layerId]) {
      window.clearTimeout(rasterRestyleTimersRef.current[layerId]);
    }
    rasterRestyleTimersRef.current[layerId] = window.setTimeout(() => {
      const cur = layersRef.current.find((l) => l.id === layerId);
      if (!cur || cur.layerType !== 'raster') return;
      const s = cur.style;
      const stats = cur.raster?.stats;
      const bandCount = Math.max(1, stats?.bandCount || stats?.rgbBands?.length || 1);
      const rm: 'rgb' | 'single' = s.rasterMode || (stats?.renderMode === 'rgb' ? 'rgb' : 'single');
      const rampId = s.rasterCmap || stats?.cmap || s.ramp || 'Viridis';
      const payload: {
        layerName: string;
        renderMode: 'rgb' | 'single';
        rgbBands?: number[];
        band?: number;
        cmap?: string;
        rampColors?: string[];
        stretch?: 'p2_98' | 'p1_99' | 'minmax' | 'std2' | 'std3';
        gamma?: number;
        invert?: boolean;
      } = {
        layerName: cur.name,
        renderMode: rm,
        stretch: s.rasterStretch || 'p2_98',
        gamma: s.rasterGamma ?? 1,
        invert: Boolean(s.rasterInvert),
      };
      if (rm === 'rgb') {
        const rgb =
          s.rgbBands && s.rgbBands.length === 3
            ? s.rgbBands
            : stats?.rgbBands && stats.rgbBands.length === 3
            ? stats.rgbBands
            : [1, 2, Math.min(3, bandCount)];
        payload.rgbBands = rgb;
      } else {
        payload.band = s.rasterBand || 1;
        payload.cmap = rampId;
        payload.rampColors = getRampColors(rampId);
      }
      restyleRasterLayerApi(payload)
        .then((res) => {
          if (!res || !res.ok || !res.layer) return;
          const mergeLayer = (l: GeoLayer): GeoLayer => {
            if (l.id !== layerId) return l;
            // 以引擎返回的渲染图为最新结果，但保留前端此刻最新的样式控制值
            return {
              ...l,
              raster: res.layer.raster || l.raster,
              style: {
                ...l.style,
                ramp: l.style.ramp || res.layer.style?.ramp,
                rasterCmap: l.style.rasterCmap || res.layer.style?.rasterCmap,
              },
            };
          };
          layersRef.current = layersRef.current.map(mergeLayer);
          setLayers((prev) => prev.map(mergeLayer));
        })
        .catch((e) => {
          setConsoleErr(`[栅格渲染] ${e instanceof Error ? e.message : String(e)}`);
        });
    }, 320);
  }, []);

  const handleExportLayer = useCallback(async (layerId: string, format: 'geojson' | 'gpkg') => {
    try {
      const res = await exportVectorLayer(layerId, format);
      triggerBase64Download(res.filename, res.mime, res.contentBase64);
      setConsoleLog(`[${new Date().toLocaleTimeString()}] ${res.filename} (${format.toUpperCase()})`);
    } catch (e) {
      setConsoleErr(String(e));
      setBottomOpen(true);
      setBottomTab('output');
    }
  }, []);

  const handleRemoveLayer = useCallback(async (id: string) => {
    try {
      const result=await removeLayerApi(id);
      if(!result.ok||result.layers.some(l=>l.id===id))throw new Error('图层未能删除');
      setLayers(prev=>prev.filter(l=>l.id!==id));
      setActiveLayerId(curr=>curr===id?null:curr);
      setSelectedFeature(curr=>curr?.layerId===id?null:curr);
    }catch(error){pushNotification(String(error))}
  }, [pushNotification]);

  const handleZoomLayer = useCallback((layer: GeoLayer) => {
    if (layer.bounds) setZoomTarget([...layer.bounds]);
  }, []);

  const handleAiApplyCode = useCallback(
    (codeBlock: string, runNow: boolean) => {
      updateActiveCode(codeBlock);
      setEditorOpen(true);
      if (layoutMode === 'map') setLayoutMode('split');
      if (runNow) void runCode(codeBlock, activeTabNameSafe || 'ai_script.py');
    },
    [activeTabNameSafe, layoutMode, runCode, updateActiveCode]
  );

  const handleHostLayersUpdated = useCallback((nextLayers: GeoLayer[], elapsedMs?: number) => {
    setLayers(nextLayers);
    if (elapsedMs != null) setLastElapsed(elapsedMs);
    if (nextLayers.length) {
      const newest = nextLayers[nextLayers.length - 1];
      setActiveLayerId(newest.id);
      if (newest.bounds) setZoomTarget([...newest.bounds]);
    }
  }, []);

  const handleAskAiFixError = useCallback(() => {
    if (!consoleErr) return;
    setRightOpen(true);
    setRightTab('agent');
    const lbl = activeTabNameSafe || 'current_script.py';
    const prompt =
      locale === 'zh'
        ? `当前脚本 \`${lbl}\` 运行报错，请定位原因并修复后运行验证：\n\`\`\`\n${consoleErr}\n\`\`\``
        : `Script \`${lbl}\` failed with an error. Diagnose the root cause, fix it, and execute to verify:\n\`\`\`\n${consoleErr}\n\`\`\``;
    setAiExternalPrompt(prompt);
  }, [activeTabNameSafe, consoleErr, locale]);

  const handleCiteLibraryItem = useCallback((item: LibraryItem) => {
    setRightOpen(true);
    setRightTab('agent');
    setPendingReference({
      id: `library:${item.id}`,
      kind: 'library',
      name: item.title,
      path: item.path,
      isImage: item.kind === 'image',
    });
  }, []);

  useEffect(()=>{
    const receive=(e:Event)=>{
      const transfer=(e as CustomEvent<BlenderTransfer>).detail;
      if(!projectReady)return;
      if(transfer.target==='figures'&&transfer.dataUrl){
        openFigureStudio({title:transfer.title,dataUrl:transfer.dataUrl});
      }else{
        setBlenderTransfer(transfer);
        handleActivityClick(transfer.target);
      }
    };
    window.addEventListener('studio-blender-transfer',receive);
    return ()=>window.removeEventListener('studio-blender-transfer',receive);
  },[workspacePath,projectReady]);
  function openMapFigure(layer:string,field?:string){
    openFigureStudio();
    setSpatialRequest({layer,field});
  }
  function openFigureStudio(source?:FigureSource){
    setSpatialRequest(null);
    setQueuedFigure(source||null);
    setAnalyticsWinOpen(false);
    setQuickStatsOpen(false);
    setRightOpen(false);
    setActivity('figures');
  }
  const handleActivityClick = (tab: ActivityTab) => {
    if (tab === 'mechanism') {
      setActivity('mechanism');
      setLeftOpen(true);
      setRightOpen(true);
      setRightTab('agent');
      setRightWidth((w) => Math.max(w, 420));
      return;
    }
    if (tab === 'cartography' || tab === 'workflow') {
      setRightOpen(false);
      setActivity(tab);
      setLeftOpen(true);
      return;
    }
    if (leftOpen && activity === tab) {
      setLeftOpen(false);
    } else {
      setActivity(tab);
      setLeftOpen(true);
    }
  };

  // 学习台：右侧固定展示工作台原生智能体（带完整思考/执行流、Skills 与 MCP）
  useEffect(() => {
    if (activity !== 'mechanism') return;
    setRightOpen(true);
    setRightTab('agent');
    setRightWidth((w) => Math.max(w, 420));
    if (!openAgentSlots.includes('monster-hero')) openAgentSlot('monster-hero');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activity]);

  // Drag resizers for all 4 dynamic panes (Left Sidebar, Editor/Map, Right Dock, Bottom Panel)
  const startLeftResize = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingSash(true);
    const startX = e.clientX;
    const startW = panelWidth;
    const onMove = (ev: MouseEvent) => {
      const w = startW + ev.clientX - startX;
      if (activity==='toolbox') setToolWidth(Math.max(300, Math.min(560,w)));
      else setLeftWidth(Math.max(210, Math.min(420,w)));
    };
    const onUp = () => {
      setIsDraggingSash(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startRightResize = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingSash(true);
    const startX = e.clientX;
    const startW = rightWidth;
    const onMove = (ev: MouseEvent) => setRightWidth(Math.max(290, Math.min(540, startW - (ev.clientX - startX))));
    const onUp = () => {
      setIsDraggingSash(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startVerticalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingSash(true);
    const container = splitRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const ratio = (ev.clientX - rect.left) / rect.width;
      setEditorRatio(Math.max(0.24, Math.min(0.76, ratio)));
    };
    const onUp = () => {
      setIsDraggingSash(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startHorizontalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingSash(true);
    const startY = e.clientY;
    const chart = bottomTab === 'charts';
    const startH = (e.currentTarget.nextElementSibling as HTMLElement | null)?.offsetHeight || (chart ? chartHeight : bottomHeight);
    const onMove = (ev: MouseEvent) => {
      setBottomMaximized(false);
      const h = startH + startY - ev.clientY;
      if (chart) setChartHeight(Math.max(270, Math.min(window.innerHeight * .72, h)));
      else setBottomHeight(Math.max(130, Math.min(480, h)));
    };
    const onUp = () => {
      setIsDraggingSash(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // VS Code Command Palette actions
  const paletteActions = useMemo(() => {
    const items: Array<{ id: string; label: string; run: () => void }> = [
      { id: 'interp', label: t.interpTitle, run: () => { setInterpPickerOpen(true); void refreshEnvironments(false); } },
      { id: 'new-nb', label: t.nbNewNotebook, run: () => void handleCreateScript('.ipynb') },
      { id: 'new-r', label: t.nbNewRScript, run: () => void handleCreateScript('.R') },
      { id: 'run', label: t.runBtn, run: handleRun },
      { id: 'save', label: t.saveBtn, run: () => void handleSave() },
      { id: 'import', label: t.importTooltip, run: () => void handleImportVector() },
      { id: 'theme', label: theme === 'dark' ? t.themeToLight : t.themeToDark, run: () => setTheme((p) => (p === 'dark' ? 'light' : 'dark')) },
      { id: 'lang', label: t.langSwitchTooltip, run: () => setLocale((p) => (p === 'zh' ? 'en' : 'zh')) },
      { id: 'split', label: `${t.layoutTooltip}: ${t.layoutSplit}`, run: () => setLayoutMode('split') },
      { id: 'code', label: `${t.layoutTooltip}: ${t.layoutCode}`, run: () => setLayoutMode('code') },
      { id: 'map', label: `${t.layoutTooltip}: ${t.layoutMap}`, run: () => setLayoutMode('map') },
      { id: 'lib', label: t.navLibrary, run: () => { setActivity('library'); setLeftOpen(true); } },
      { id: 'plugins', label: t.navPlugins, run: () => { setActivity('plugins'); setLeftOpen(true); } },
      { id: 'charts', label: t.tabCharts, run: () => { setBottomOpen(true); setBottomTab('charts'); } },
      { id: 'term', label: t.tabTerminal, run: () => { setBottomOpen(true); setBottomTab('terminal'); } },
      ...scripts.map((s) => ({
        id: `script:${s.name}`,
        label: `${t.scriptsTitle}: ${s.name}`,
        run: () => void handleOpenScript(s.name),
      })),
    ];
    const q = paletteQuery.trim().toLowerCase();
    return q ? items.filter((it) => it.label.toLowerCase().includes(q)) : items;
  }, [handleImportVector, handleOpenScript, handleRun, handleSave, paletteQuery, scripts, t, theme]);

  return (
    <div className={`workbench ${isDraggingSash ? 'is-resizing' : ''}`}>
      {job && <div className="studio-job" role="status">
        <progress aria-label="计算中"/><strong>{job.phase}</strong><span>{job.elapsed.toFixed(1)} s</span>
        <button className="btn compact-btn" disabled={job.status!=='running'} onClick={()=>void cancelJob(job.id).catch(e=>pushNotification(String(e)))}>取消任务</button>
      </div>}
      {sessionWarning && <div className="studio-job" role="alert" style={{bottom:88}}>
        <span>工程保存或恢复异常 · {sessionWarning}</span>
        {projectReady && <button className="btn compact-btn" onClick={()=>{if(window.confirm('确定使用当前图层替换旧工程快照？'))void persist(true).then(()=>setSessionWarning('')).catch(e=>pushNotification(String(e)));}}>保存当前工程</button>}
      </div>}
      {getEngineRuntimeError() ? (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 99999, background: '#7f1d1d', color: '#fff', padding: '8px 14px', fontSize: 12.5, display: 'flex', gap: 10, alignItems: 'center' }}>
          <strong>本地服务启动异常</strong>
          <span style={{ flex: 1, opacity: 0.92 }}>{getEngineRuntimeError()}</span>
          <span style={{ opacity: 0.75 }}>日志：logs/app.log / logs/engine.log；可运行 scripts/bootstrap_runtime.ps1 修复运行环境</span>
        </div>
      ) : null}
      {/* Hidden multi-format spatial file picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".geojson,.json,.csv,.xlsx,.xls,.gpkg,.zip,.tif,.tiff"
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files?.length) {
            void ingestFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Hidden local code / notebook / spatial file opener for File -> Open File */}
      <input
        ref={openCodeFileInputRef}
        type="file"
        accept=".py,.ipynb,.r,.R,.geojson,.json,.csv,.xlsx,.xls,.gpkg,.zip,.tif,.tiff"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const low = f.name.toLowerCase();
          if (low.endsWith('.py') || low.endsWith('.ipynb') || low.endsWith('.r')) {
            const text = await f.text();
            await saveScript(f.name, text);
            await refreshScripts();
            setOpenTabs((prev) => [
              ...prev.filter((tb) => tb.name !== f.name),
              { name: f.name, content: text, dirty: false },
            ]);
            setActiveTabName(f.name);
            if (layoutMode === 'map') setLayoutMode('split');
          } else {
            await ingestFiles([f]);
          }
        }}
      />

      {/* Top Command Bar (Authentic VS Code Menu Bar + Command Center + Layout Controls) */}
      <header className="titlebar">
        <div className="titlebar-left">
          <MenuBar
            t={t}
            autoSave={autoSave}
            recentFiles={scripts.map((s) => s.name)}
            actions={{
              onNewScript: () => void handleCreateScript('.py'),
              onNewNotebook: () => void handleCreateScript('.ipynb'),
              onNewRScript: () => void handleCreateScript('.R'),
              onCreateCoderFile: (relPath, tpl) => {
                setLeftOpen(true);
                setActivity('explorer');
                void handleCreateScript(relPath, tpl);
              },
              onOpenExternalIde: (ed) => void handleOpenInExternalEditor(ed),
              onOpenFile: () => openCodeFileInputRef.current?.click(),
              onOpenFolder: () => void handleOpenFolderDialog(),
              onOpenRecentScript: (name) => void handleOpenScript(name),
              onImportLayer: () => void handleImportVector(),
              onSave: () => void handleSave(),
              onSaveAs: () => void handleSaveAs(),
              onSaveAll: () => void handleSaveAll(),
              onToggleAutoSave: () => setAutoSave((v) => !v),
              onRevertFile: () => void handleRevertFile(),
              onCloseEditor: () => {
                if (activeTabNameSafe) handleCloseTab(activeTabNameSafe);
              },
              onFindInFiles: () => {
                setActivity('search');
                setLeftOpen(true);
              },
              onOpenPalette: () => {
                setPaletteOpen(true);
                setPaletteQuery('');
              },
              onLayoutSplit: () => {
                setEditorOpen(true);
                setLayoutMode('split');
              },
              onLayoutCode: () => {
                setEditorOpen(true);
                setLayoutMode('code');
              },
              onLayoutMap: () => setLayoutMode('map'),
              onToggleLeft: () => setLeftOpen((v) => !v),
              onToggleEditor: () => {
                setEditorOpen((v) => {
                  const next = !v;
                  if (next && layoutMode === 'map') setLayoutMode('split');
                  return next;
                });
              },
              onToggleEditorFloat: () => {
                setEditorOpen(true);
                if (layoutMode === 'map') setLayoutMode('split');
                setEditorWin((prev) => ({ ...prev, floating: !prev.floating }));
                setTopFloatWin('editor');
              },
              onToggleBottom: toggleBottomPanelSmart,
              onToggleBottomFloat: () => {
                setBottomOpen(true);
                setBottomWin((prev) => ({ ...prev, floating: !prev.floating }));
                setTopFloatWin('bottom');
              },
              onResetWindowLayout: resetWindowLayout,
              onToggleRight: () => setRightOpen((v) => !v),
              onToggleTheme: () => setTheme((p) => (p === 'dark' ? 'light' : 'dark')),
              onToggleLang: () => setLocale((p) => (p === 'zh' ? 'en' : 'zh')),
              onRunScript: handleRun,
              onResetKernel: () => void handleReset(),
              onOpenTerminal: () => openBottomView('terminal'),
              onOpenSettings: () => {
                setRightOpen(true);
                setRightTab('agent');
                setSettingsTrigger((n) => n + 1);
                pushNotification(t.menuOpenSettings);
              },
              onOpenInterpreterPicker: () => {
                setInterpPickerOpen(true);
                if (!environments) void refreshEnvironments(true);
              },
              onOpenMarketplace: () => {
                setActivity('plugins');
                setLeftOpen(true);
              },
              onReplaySplash: () => setStartupSplashOpen(true),
            }}
          />
        </div>

        {/* VS Code Interactive Command Palette Trigger */}
        <button
          className="titlebar-center"
          onClick={() => {
            setPaletteOpen(true);
            setPaletteQuery('');
          }}
          title={t.commandPaletteHint}
        >
          <Search size={12} color="var(--text-muted)" />
          <span>
            {activeTab ? activeTab.name : t.brandName}
            {activeTab?.dirty ? ' •' : ''}
          </span>
          <span style={{ color: 'var(--text-muted)' }}>— {t.workbenchSubtitle}</span>
        </button>

        <div className="titlebar-actions">
          <div className="seg-group compact" title={t.layoutTooltip}>
            <button
              className={`seg-btn ${layoutMode === 'split' ? 'active' : ''}`}
              onClick={() => setLayoutMode('split')}
              title={t.layoutSplit}
            >
              <Columns2 size={12} />
            </button>
            <button
              className={`seg-btn ${layoutMode === 'code' ? 'active' : ''}`}
              onClick={() => setLayoutMode('code')}
              title={t.layoutCode}
            >
              <Code2 size={12} />
            </button>
            <button
              className={`seg-btn ${layoutMode === 'map' ? 'active' : ''}`}
              onClick={() => setLayoutMode('map')}
              title={t.layoutMap}
            >
              <MapIcon size={12} />
            </button>
          </div>

          <div className="titlebar-divider" />

          {/* Pure Chinese / English Toggle */}
          <button
            className="btn btn-ghost"
            onClick={() => setLocale((prev) => (prev === 'zh' ? 'en' : 'zh'))}
            title={t.langSwitchTooltip}
          >
            <Languages size={14} />
            <span style={{ fontSize: 11.5 }}>{locale === 'zh' ? '中文' : 'EN'}</span>
          </button>

          {/* Light / Dark Theme Toggle */}
          <button
            className="btn btn-ghost"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            title={theme === 'dark' ? t.themeToLight : t.themeToDark}
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>

          <div className="titlebar-divider" />

          {/* VS Code Style Installed Agent Plugin Icon Toggles (Click to Open Tab, Click Again to Close ONLY That Agent!) */}
          <div className="titlebar-agent-strip">
            {(() => {
              const mhOpen = openAgentSlots.includes('monster-hero');
              const mhActive = rightOpen && rightTab === 'agent' && activeAgentSlot === 'monster-hero' && mhOpen;
              return (
                <button
                  type="button"
                  className={`titlebar-agent-btn ${mhActive ? 'active' : mhOpen ? 'is-open' : ''}`}
                  onClick={() => toggleAgentSlot('monster-hero')}
                  title={
                    mhActive
                      ? locale === 'zh'
                        ? 'Monster Hero（当前已打开，再次点击关闭此对话框）'
                        : 'Monster Hero (click to close)'
                      : locale === 'zh'
                      ? 'Monster Hero GIS Agent（点击打开对话）'
                      : 'Open Monster Hero Agent'
                  }
                >
                  <MonsterHeroIcon size={15} />
                </button>
              );
            })()}
            {externalAgents
              .filter((p) => p.enabled)
              .map((p) => {
                const isOpen = openAgentSlots.includes(p.id);
                const isActive = rightOpen && rightTab === 'agent' && activeAgentSlot === p.id && isOpen;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`titlebar-agent-btn ${isActive ? 'active' : isOpen ? 'is-open' : ''}`}
                    onClick={() => toggleAgentSlot(p.id)}
                    title={`${p.name}${p.signedIn ? ` (${p.accountLabel})` : locale === 'zh' ? ' · 未登录' : ' · Sign in'} — ${
                      isActive
                        ? locale === 'zh'
                          ? '再次点击关闭该智能体对话框'
                          : 'Click again to close this agent'
                        : locale === 'zh'
                        ? '点击打开该智能体对话框'
                        : 'Click to open this agent'
                    }`}
                  >
                    <AgentBrandIcon id={p.id} size={16} />
                    <span className={`titlebar-agent-dot ${p.signedIn ? 'ok' : 'warn'}`} />
                  </button>
                );
              })}
          </div>

          <div className="titlebar-divider" />

          {/* VS Code Panel Layout Toggles (Stats / Analytics / Charts / GeoAI / Left / Bottom / Right) */}
          <button
            className={`btn btn-ghost ${quickStatsOpen ? 'active-win-btn' : ''}`}
            onClick={() => {
              setQuickStatsOpen((v) => !v);
              bumpFloatZ('stats');
            }}
            title={locale === 'zh' ? '图层快速统计小窗（矢量/栅格交互图表）' : 'Toggle Quick Layer Stats Window'}
          >
            <BarChart3 size={14} color="#38BDF8" />
          </button>
          <button
            className={`btn btn-ghost ${analyticsWinOpen ? 'active-win-btn' : ''}`}
            onClick={() => {
              setAnalyticsWinOpen((v) => !v);
              bumpFloatZ('analytics');
            }}
            title={locale === 'zh' ? '分析结果' : 'Analysis results'}
            style={{ position: 'relative' }}
          >
            <Sparkles size={14} color="#A78BFA" />
            {analyticsHistory.length > 0 && (
              <span className="titlebar-mini-count">{analyticsHistory.length}</span>
            )}
          </button>
          <button
            className={`btn btn-ghost ${leftOpen ? 'active-win-btn' : ''}`}
            onClick={() => setLeftOpen((v) => !v)}
            title={t.toggleLeftSidebar}
          >
            {leftOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
          </button>
          <button
            className={`btn btn-ghost ${bottomOpen ? 'active-win-btn' : ''}`}
            onClick={toggleBottomPanelSmart}
            title={t.toggleBottomPanel}
          >
            {bottomOpen ? <PanelBottomClose size={15} /> : <PanelBottomOpen size={15} />}
          </button>
          <button
            className={`btn btn-ghost ${rightOpen ? 'active-win-btn' : ''}`}
            onClick={() => setRightOpen((v) => !v)}
            title={rightOpen ? t.toggleRightDockClose : t.toggleRightDockOpen}
          >
            {rightOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
          </button>
          {(editorWin.floating || bottomWin.floating || !editorOpen || !bottomOpen) && (
            <button
              className="btn btn-ghost"
              onClick={resetWindowLayout}
              title={locale === 'zh' ? '恢复所有窗口默认停靠位置' : 'Reset All Windows to Default Docked Layout'}
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </header>

      {/* Main Workbench */}
      <div className="workbench-body">
        {/* Authentic VS Code Activity Bar */}
        <nav className="activity-bar">
          <button
            className={`activity-btn ${leftOpen && activity === 'explorer' ? 'active' : ''}`}
            onClick={() => handleActivityClick('explorer')}
            title={t.navExplorer}
          >
            <Files size={19} />
          </button>
          <button
            className={`activity-btn ${leftOpen && activity === 'search' ? 'active' : ''}`}
            onClick={() => handleActivityClick('search')}
            title={t.navSearch}
          >
            <Search size={19} />
          </button>
          <button
            className={`activity-btn ${leftOpen && activity === 'layers' ? 'active' : ''}`}
            onClick={() => handleActivityClick('layers')}
            title={t.navLayers}
          >
            <Layers size={19} />
            {layers.length > 0 && <span className="activity-badge">{layers.length}</span>}
          </button>
          <button
            className={`activity-btn ${leftOpen && activity === 'toolbox' ? 'active' : ''}`}
            onClick={() => handleActivityClick('toolbox')}
            title={t.navToolbox}
          >
            <Wrench size={19} />
          </button>
          <button
            className={`activity-btn ${activity === 'cartography'||activity==='figures' ? 'active' : ''}`}
            onClick={() => handleActivityClick('cartography')}
            title={locale === 'zh' ? 'SCI 制图布局工作室' : 'Cartography Layout Studio'}
          >
            <LayoutTemplate size={19} />
          </button>
          <button
            className={`activity-btn ${activity === 'workflow' ? 'active' : ''}`}
            onClick={() => handleActivityClick('workflow')}
            title={locale === 'zh' ? '可视化空间建模画布（分析工作流与技术路线图）' : 'Visual Spatial Workflow Builder'}
          >
            <GitBranch size={19} />
          </button>
          <button
            className={`activity-btn ${leftOpen && activity === 'remote' ? 'active' : ''}`}
            onClick={() => handleActivityClick('remote')}
            title={locale === 'zh' ? '远程资源管理器 (SSH / WSL)' : 'Remote Explorer (SSH / WSL)'}
          >
            <Server size={19} />
          </button>
          <button
            className={`activity-btn ${leftOpen && activity === 'mechanism' ? 'active' : ''}`}
            onClick={() => handleActivityClick('mechanism')}
            title={locale === 'zh' ? '生成式 3D 学习台（智能体 + Skills 生成三维教学场景）' : 'Generative 3D Learning Studio (Agent + Skills)'}
          >
            <Atom size={19} />
          </button>
          <div className="activity-divider" />
          <button
            className={`activity-btn ${leftOpen && activity === 'library' ? 'active' : ''}`}
            onClick={() => handleActivityClick('library')}
            title={t.navLibrary}
          >
            <BookOpen size={19} />
            {libraryItems.length > 0 && <span className="activity-badge">{libraryItems.length}</span>}
          </button>
          <button
            className={`activity-btn ${leftOpen && activity === 'plugins' ? 'active' : ''}`}
            onClick={() => handleActivityClick('plugins')}
            title={t.dockMarketplace}
          >
            <Blocks size={19} />
          </button>
          {rPluginEnabled && (
            <button
              className={`activity-btn ${leftOpen && activity === 'r_panel' ? 'active' : ''}`}
              onClick={() => handleActivityClick('r_panel')}
              title={t.navRPanel}
            >
              <span className="r-activity-glyph">R</span>
            </button>
          )}

          <div style={{ flex: 1 }} />

          <button
            className="activity-btn"
            style={{ marginBottom: 6 }}
            onClick={() => {
              setRightOpen(true);
              setRightTab('agent');
              setSettingsTrigger((n) => n + 1);
            }}
            title={t.navSettings}
          >
            <Settings size={18} />
          </button>
        </nav>

        {/* Dynamic Collapsible & Resizable Primary Sidebar (Learning Studio & Cartography Studio use their own panes) */}
        {activity !== 'mechanism' && activity !== 'cartography' && activity !== 'figures' && activity !== 'workflow' && (
        <div
          className={`collapsible-left ${leftOpen ? 'open' : 'closed'}`}
          style={{ width: leftOpen ? panelWidth : 0 }}
        >
          <div style={{ width: panelWidth, height: '100%', display: 'flex' }}>
            <Sidebar displayCrs={crsCode(displayCrs)} onMapSettings={openMapSettings}
              t={t}
              locale={locale}
              tab={activity}
              kernelReady={agentKernelReady}
              workspaceName={workspaceDirName}
              scripts={scripts}
              activeScript={activeTabNameSafe}
              activeScriptContent={activeTabContentSafe}
              layers={layers}
              activeLayerId={activeLayer?.id ?? null}
              onOpenScript={handleOpenScript}
              onCreateScript={handleCreateScript}
              onDeleteScript={handleDeleteScript}
              onOpenInExternalEditor={(ed) => void handleOpenInExternalEditor(ed)}
              onRemoteLog={(title, text) => {
                setConsoleLog(`[${new Date().toLocaleTimeString()}] ${title}\n${text}`);
                setBottomOpen(true);
                setBottomTab('output');
              }}
              onOpenFolder={() => void handleOpenFolderDialog()}
              onImportVector={handleImportVector}
              onSelectLayer={(id) => {
                setActiveLayerId(id);
                const target = layers.find((l) => l.id === id);
                if (target?.layerType === 'vector') {
                  setBottomOpen(true);
                  setBottomTab('attributes');
                }
              }}
              onOpenSymbology={(id) => {
                setActiveLayerId(id);
                setRightOpen(true);
                setRightTab('symbology');
              }}
              onToggleLayer={handleToggleLayer}
              onZoomLayer={handleZoomLayer}
              onExportLayer={handleExportLayer}
              onRemoveLayer={handleRemoveLayer}
              onReorderLayers={(a, b) => void handleReorderLayers(a, b)}
              onRenameLayer={(id, nm) => void handleRenameLayer(id, nm)}
              onDropCatalogItem={(item) => void handleLoadCatalogDataset(item)}
              onOpenSpatialTool={(tool) => setActiveSpatialTool(tool)}
              onInsertSnippet={(snippet) => updateActiveCode(activeTabContentSafe ? `${activeTabContentSafe}\n${snippet}` : snippet)}
              onCiteLibraryItem={handleCiteLibraryItem}
              onLibraryItemsChange={setLibraryItems}
              environments={environments}
              jupyterPluginEnabled={jupyterPluginEnabled}
              rPluginEnabled={rPluginEnabled}
              codeCompletionEnabled={codeCompletionEnabled}
              externalAgents={externalAgents}
              onExternalAgentsUpdated={handleExternalAgentsUpdated}
              onOpenExternalAgent={(pluginId) => openAgentSlot(pluginId)}
              onToggleJupyterPlugin={() =>
                setJupyterPluginEnabled((prev) => {
                  const next = !prev;
                  try {
                    localStorage.setItem('gis_studio_plugin_jupyter', next ? '1' : '0');
                  } catch {}
                  return next;
                })
              }
              onToggleRPlugin={() =>
                setRPluginEnabled((prev) => {
                  const next = !prev;
                  try {
                    localStorage.setItem('gis_studio_plugin_r', next ? '1' : '0');
                  } catch {}
                  return next;
                })
              }
              onToggleCodeCompletion={() =>
                setCodeCompletionEnabled((prev) => {
                  const next = !prev;
                  try {
                    localStorage.setItem('gis_studio_plugin_completion', next ? '1' : '0');
                  } catch {}
                  return next;
                })
              }
              onOpenInterpreterPicker={() => {
                setInterpPickerOpen(true);
                if (!environments) void refreshEnvironments(true);
              }}
              onMcpMap={layer=>{
                setLayers(prev=>[...prev.filter(l=>l.id!==layer.id),layer]);
                setActiveLayerId(layer.id);
                if(layer.bounds)setZoomTarget([...layer.bounds]);
                setLayoutMode('map');
              }}
              toolboxCatalog={toolboxCatalog}
              toolboxLoading={toolboxLoading}
              workspaceCatalog={catalog}
              selectedToolId={selectedToolId}
              dockedToolDraft={dockedToolDraft}
              onSelectToolId={(id) => {
                setSelectedToolId(id);
                if (!id) setDockedToolDraft(null);
              }}
              onRefreshToolbox={() => void refreshToolboxCatalog()}
              onToolboxCatalogUpdated={(cat) => {
                setToolboxCatalog(cat);
                setFloatingTool((prev) => {
                  if (!prev) return null;
                  const updated = cat.tools.find((t) => t.id === prev.tool.id);
                  return updated ? { ...prev, tool: updated } : prev;
                });
              }}
              onPopOutTool={(tool, p, c) => {
                setFloatingTool({ tool, params: p, code: c });
                bumpFloatZ('tool');
              }}
              onImportToolLayer={importToolLayer}
              onToolRunComplete={applyToolResult}
              onOpenCodeInEditor={openToolScript}
              onAskAgentUpgrade={(prompt) => {
                setRightOpen(true);
                setRightTab('agent');
                openAgentSlot('monster-hero');
                setAiExternalPrompt(prompt);
              }}
              onOpenQuickStats={(lyrId) => {
                if (lyrId) setQuickStatsLayerId(lyrId);
                setQuickStatsOpen(true);
                bumpFloatZ('stats');
              }}
              onOpenAnalyticsWin={() => {
                setAnalyticsWinOpen(true);
                bumpFloatZ('analytics');
              }}
              onOpenGeoAiModal={(tabId) => {
                setGeoAiInitialTab(tabId);
                setGeoAiModalOpen(true);
              }}
              activeMechanismTopic={activeMechanismTopic}
              onSelectMechanismTopic={setActiveMechanismTopic}
              rWorkspace={rWorkspace}
              rPlotHistory={rPlotHistory}
              rPlotIdx={rPlotIdx}
              onSetRPlotIdx={setRPlotIdx}
            />
          </div>
        </div>
        )}
        {activity !== 'mechanism' && activity !== 'cartography' && activity !== 'figures' && activity !== 'workflow' && leftOpen && <div className="resizer-v" onMouseDown={startLeftResize} />}

        {/* Center Workspace: Mechanism Lab OR Cartography Studio OR Split Editor + Map & Bottom Panel */}
        <main className="main-area">
          {activity === 'mechanism' ? (
            <MechanismLabView
              blenderPick={blenderTransfer?.target==='mechanism'?blenderTransfer.pick:null}
              consumeBlender={()=>setBlenderTransfer(null)}
              activeTopic={activeMechanismTopic}
              locale={locale}
              onSelectTopic={setActiveMechanismTopic}
              onContextChange={setLearningAgentContext}
              onAskAgent={(p) => {
                setRightOpen(true);
                setRightTab('agent');
                if (!openAgentSlots.includes('monster-hero')) openAgentSlot('monster-hero');
                setAiExternalPrompt(p);
              }}
              probedSpectrum={probedSpectrum}
              onInsertCode={(code) => {
                updateActiveCode(activeTabContentSafe ? `${activeTabContentSafe}\n\n${code}` : code);
                setActivity('explorer');
                setEditorOpen(true);
              }}
              onRunCode={(code) => {
                void runCode(code, 'rs_physics_verify.py');
              }}
              onBlenderRendered={() => setVaultRefreshSignal((n) => n + 1)}
            />
          ) : activity === 'figures' ? (
            <FigureStudioView key={workspacePath+String(projectReady)} draft={studios.figures} onDraft={updateStudio}
              spatial={{layers,results:analyticsHistory,activeLayerId,request:spatialRequest,onImport:()=>fileInputRef.current?.click()}}
              sources={figureSources} queued={queuedFigure} consume={()=>setQueuedFigure(null)}
              back={()=>handleActivityClick('cartography')} />
          ) : activity === 'cartography' ? (
            <CartographyStudioView
              key={workspacePath+String(projectReady)}
              draft={studios.cartography}
              blenderTransfer={blenderTransfer?.target==='cartography'?blenderTransfer:null}
              consumeBlender={()=>setBlenderTransfer(null)}
              onFigures={openFigureStudio}
              onDraft={updateStudio}
              locale={locale}
              theme={theme}
              layers={layers}
              activeLayerId={activeLayer?.id ?? null}
              workspaceCatalog={catalog}
              initialCenter={[cursor.lng, cursor.lat]}
              initialZoom={cursor.zoom}
              onToggleLayer={(layerId) => {
                setLayers((prev) => prev.map((l) => (l.id === layerId ? { ...l, visible: !l.visible } : l)));
              }}
              onSelectLayer={(layerId) => setActiveLayerId(layerId)}
              onRemoveLayer={handleRemoveLayer}
              onReorderLayers={(fromIdx, toIdx) => void handleReorderLayers(fromIdx, toIdx)}
              onUpdateLayerStyle={(layerId, patch) => {
                setLayers((prev) => prev.map((l) => (l.id === layerId ? { ...l, style: { ...l.style, ...patch } } : l)));
              }}
              onOpenSymbology={(layerId) => {
                setActiveLayerId(layerId);
                setRightOpen(true);
                setRightTab('symbology');
              }}
              onImportLayer={() => void handleImportVector()}
              onDropFiles={(files) => void ingestFiles(files)}
              onDropCatalogItem={(item) => void handleLoadCatalogDataset(item)}
              onRefreshCatalog={() => void refreshCatalog()}
              onVaultChanged={() => setVaultRefreshSignal((n) => n + 1)}
              onAskAgent={(p) => {
                setRightOpen(true);
                setRightTab('agent');
                if (!openAgentSlots.includes('monster-hero')) openAgentSlot('monster-hero');
                setAiExternalPrompt(p);
              }}
              onBackToMap={() => setActivity('layers')}
            />
          ) : activity === 'workflow' ? (
            <WorkflowBuilderView
              key={workspacePath+String(projectReady)}
              draft={studios.workflow}
              onDraft={updateStudio}
              layers={layers}
              tools={toolboxCatalog?.tools || []}
              onLibrary={()=>{setAnalyticsWinOpen(true);bumpFloatZ('analytics')}}
              onReports={(items)=>{setAnalyticsHistory(prev=>[...items,...prev].slice(0,20));setAnalyticsActiveIdx(0)}}
              isZh={locale === 'zh'}
              onOpenCodeInEditor={async (filename, code) => {
                await saveScript(filename, code);
                await refreshScripts();
                setOpenTabs((prev) => [...prev.filter((x) => x.name !== filename), { name: filename, content: code, dirty: false }]);
                setActiveTabName(filename);
                setActivity('explorer');
                setEditorOpen(true);
                if (layoutMode === 'map') setLayoutMode('split');
              }}
              onLayersUpdated={(next) => {
                setLayers(next);
                if (next.length > 0) setActiveLayerId(next[next.length - 1].id);
              }}
              onOpenAccuracyLab={() => setAccuracyLabOpen(true)}
              onOpenCartography={() => handleActivityClick('cartography')}
            />
          ) : (
            <>
          <div className="split-top" ref={splitRef}>
            {layoutMode !== 'map' && editorOpen && (
              <section
                className={`pane ${editorWin.floating ? 'floating-dock-win' : ''}`}
                onMouseDown={() => editorWin.floating && setTopFloatWin('editor')}
                style={
                  editorWin.floating
                    ? {
                        left: editorWin.x,
                        top: editorWin.y,
                        width: editorWin.w,
                        height: editorWin.h,
                        zIndex: topFloatWin === 'editor' ? 72 : 71,
                      }
                    : { width: layoutMode === 'code' ? '100%' : `${editorRatio * 100}%` }
                }
              >
                <div
                  className={`pane-header ${editorWin.floating ? 'floating-win-header' : ''}`}
                  style={{ paddingLeft: 4, gap: 6 }}
                  onMouseDown={(e) => startDragFloatingWin('editor', e, false)}
                >
                  <button
                    className="win-drag-grip"
                    onMouseDown={(e) => startDragFloatingWin('editor', e, true)}
                    title={
                      editorWin.floating
                        ? locale === 'zh'
                          ? '拖动移动窗口位置'
                          : 'Drag to move window'
                        : locale === 'zh'
                        ? '拖拽弹出为独立浮动窗口'
                        : 'Drag to float window'
                    }
                  >
                    <GripVertical size={13} />
                  </button>
                  <div className="editor-tabs">
                    {openTabs.map((tabItem) => (
                      <div
                        key={tabItem.name}
                        className={`editor-tab ${tabItem.name === activeTabNameSafe ? 'active' : ''}`}
                        onClick={() => setActiveTabName(tabItem.name)}
                        onAuxClick={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            handleCloseTab(tabItem.name);
                          }
                        }}
                      >
                        <span>
                          {tabItem.name}
                          {tabItem.dirty ? ' •' : ''}
                        </span>
                        <button
                          className="tab-close-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCloseTab(tabItem.name);
                          }}
                          title={t.closeBtn}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <button className="icon-btn" disabled={!activeTab} onClick={() => void handleSave()} title={t.saveTooltip}>
                      <Save size={13} />
                    </button>
                    <button className="icon-btn" onClick={() => void handleReset()} title={t.resetTooltip}>
                      <RotateCcw size={13} />
                    </button>
                    <button
                      className="btn btn-primary compact-btn"
                      onClick={handleRun}
                      disabled={running || !activeTab}
                      title={t.runTooltip}
                    >
                      <Play size={11} />
                      <span>{running ? t.runningBtn : t.runBtn}</span>
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => {
                        setEditorWin((prev) => ({ ...prev, floating: !prev.floating }));
                        setTopFloatWin('editor');
                      }}
                      title={
                        editorWin.floating
                          ? locale === 'zh'
                            ? '停靠回默认位置'
                            : 'Dock to default position'
                          : locale === 'zh'
                          ? '弹出为浮动窗口'
                          : 'Float window'
                      }
                    >
                      {editorWin.floating ? <Pin size={13} color="var(--accent)" /> : <PictureInPicture2 size={13} />}
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => setEditorOpen(false)}
                      title={locale === 'zh' ? '关闭代码窗口（可在顶部栏重新打开）' : 'Close code window'}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
                {/* Authentic VS Code Breadcrumb Bar + Trae/Qoder Quick Handoff */}
                {activeTab && (
                  <div className="vscode-breadcrumb">
                    <span>Monster hero</span>
                    <ChevronRight size={11} />
                    <span>{workspaceDirName}</span>
                    <ChevronRight size={11} />
                    <span className="crumb-active">{activeTab.name}</span>
                    <div style={{ flex: 1 }} />
                    <button
                      type="button"
                      className="crumb-ide-btn"
                      onClick={() => void handleOpenInExternalEditor('trae')}
                      title={locale === 'zh' ? '在本地 Trae IDE 中打开当前文件与工作区' : 'Open in Trae IDE'}
                    >
                      <ExternalLink size={10} />
                      <span>Trae</span>
                    </button>
                    <button
                      type="button"
                      className="crumb-ide-btn"
                      onClick={() => void handleOpenInExternalEditor('qoder')}
                      title={locale === 'zh' ? '在本地 Qoder IDE 中打开当前文件与工作区' : 'Open in Qoder IDE'}
                    >
                      <ExternalLink size={10} />
                      <span>Qoder</span>
                    </button>
                  </div>
                )}

                {/* Authentic VS Code R Extension Toolbar (REditorSupport.r style) */}
                {activeTab && activeTab.name.toLowerCase().endsWith('.r') && rPluginEnabled && (
                  <div className="vscode-r-bar">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                      <button
                        className="vscode-nb-btn"
                        disabled={running}
                        onClick={() => {
                          const snippet = rSelectionText.trim() || activeTab.content;
                          void runCode(snippet, `${activeTab.name} (Line)`);
                        }}
                      >
                        <Play size={11} />
                        <span>{t.rRunSelection}</span>
                      </button>
                      <button className="vscode-nb-btn primary" disabled={running} onClick={handleRun}>
                        <Play size={11} />
                        <span>{t.rSourceFile}</span>
                      </button>
                      <span className="vscode-nb-sep" />
                      <button
                        className={`vscode-nb-btn ${rDrawerMode === 'workspace' ? 'active' : ''}`}
                        onClick={() => setRDrawerMode((m) => (m === 'workspace' ? 'none' : 'workspace'))}
                      >
                        <Table2 size={11} />
                        <span>
                          {t.rWorkspaceBtn} {rWorkspace.length > 0 ? `(${rWorkspace.length})` : ''}
                        </span>
                      </button>
                      <button
                        className={`vscode-nb-btn ${rDrawerMode === 'plots' ? 'active' : ''}`}
                        onClick={() => setRDrawerMode((m) => (m === 'plots' ? 'none' : 'plots'))}
                      >
                        <ImageIcon size={11} />
                        <span>
                          {t.rPlotsBtn} {rPlotHistory.length > 0 ? `(${rPlotHistory.length})` : ''}
                        </span>
                      </button>
                    </div>
                    <button
                      className="vscode-kernel-pill"
                      onClick={() => {
                        setInterpPickerOpen(true);
                        if (!environments) void refreshEnvironments(true);
                      }}
                    >
                      <span className="status-dot ok" />
                      <span>
                        {environments?.rEnvironments.find(
                          (r) => r.path.toLowerCase() === (environments.activeRPath || '').toLowerCase()
                        )?.displayName || 'R 4.4.1'}
                      </span>
                    </button>
                  </div>
                )}

                {/* Collapsible VS Code R Workspace / Plot Viewer Drawer */}
                {activeTab && activeTab.name.toLowerCase().endsWith('.r') && rPluginEnabled && rDrawerMode !== 'none' && (
                  <div className="vscode-var-drawer">
                    {rDrawerMode === 'workspace' ? (
                      rWorkspace.length === 0 ? (
                        <div className="vscode-var-empty">{t.rWorkspaceEmpty}</div>
                      ) : (
                        <table className="vscode-var-table">
                          <thead>
                            <tr>
                              <th>{t.rColName}</th>
                              <th>{t.rColClass}</th>
                              <th>{t.rColDim}</th>
                              <th>{t.rColStruct}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rWorkspace.map((v) => (
                              <tr key={v.name}>
                                <td className="var-name">{v.name}</td>
                                <td className="var-type">{v.type}</td>
                                <td className="var-size">{v.size}</td>
                                <td className="var-prev">{v.preview}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )
                    ) : rPlotHistory.length === 0 ? (
                      <div className="vscode-var-empty">{t.rPlotsEmpty}</div>
                    ) : (
                      <div className="r-plot-viewer">
                        <div className="r-plot-toolbar">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <button
                              className="vscode-nb-btn"
                              disabled={rPlotIdx <= 0}
                              onClick={() => setRPlotIdx((i) => Math.max(0, i - 1))}
                            >
                              <ChevronLeft size={12} />
                            </button>
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
                              {rPlotIdx + 1} / {rPlotHistory.length}
                            </span>
                            <button
                              className="vscode-nb-btn"
                              disabled={rPlotIdx >= rPlotHistory.length - 1}
                              onClick={() => setRPlotIdx((i) => Math.min(rPlotHistory.length - 1, i + 1))}
                            >
                              <ChevronRight size={12} />
                            </button>
                          </div>
                          <a
                            href={rPlotHistory[rPlotIdx]}
                            download={`r-spatial-plot-${rPlotIdx + 1}.png`}
                            className="vscode-nb-btn"
                            style={{ textDecoration: 'none' }}
                          >
                            <Download size={11} />
                            <span>PNG</span>
                          </a>
                        </div>
                        <img src={rPlotHistory[rPlotIdx]} alt="R Plot Viewer" className="r-plot-img" />
                      </div>
                    )}
                  </div>
                )}

                <div className="pane-body">
                  {!activeTab ? (
                    <div className="editor-empty-welcome">
                      <MonsterHeroIcon size={40} />
                      <div className="editor-empty-title">{t.brandName}</div>
                      <div className="editor-empty-sub">
                        {locale === 'zh'
                          ? '当前未打开任何文件，可在左侧选择已有文件或快速新建空白代码文件'
                          : 'No open editors. Open a file from Explorer or create a new blank file.'}
                      </div>
                      <div className="editor-empty-actions">
                        <button className="btn btn-primary compact-btn" onClick={() => void handleCreateScript('.py')}>
                          <span>{locale === 'zh' ? '新建 Python (.py)' : 'New Python'}</span>
                        </button>
                        <button className="btn compact-btn" onClick={() => void handleCreateScript('.ipynb')}>
                          <span>{locale === 'zh' ? '新建 Jupyter (.ipynb)' : 'New Notebook'}</span>
                        </button>
                        <button className="btn compact-btn" onClick={() => openCodeFileInputRef.current?.click()}>
                          <span>{t.menuOpenFile}</span>
                        </button>
                        <button className="btn compact-btn" onClick={() => void handleOpenFolderDialog()}>
                          <span>{t.menuOpenFolder}</span>
                        </button>
                      </div>
                    </div>
                  ) : activeTab.name.toLowerCase().endsWith('.ipynb') ? (
                    <NotebookEditor
                      t={t}
                      theme={theme}
                      filename={activeTab.name}
                      rawJson={activeTab.content}
                      environments={environments}
                      enabled={jupyterPluginEnabled}
                      onChangeRaw={updateActiveCode}
                      onLayersUpdated={(nextLayers) => {
                        setLayers(nextLayers);
                        if (nextLayers.length) {
                          const newest = nextLayers[nextLayers.length - 1];
                          setActiveLayerId(newest.id);
                          if (newest.bounds) setZoomTarget([...newest.bounds]);
                        }
                      }}
                      onMapViewHint={(hint) => {
                        if (hint) setMapViewHint({ ...hint });
                      }}
                      onConsoleLog={(out, err, ms) => {
                        setLastElapsed(ms);
                        setConsoleLog(out);
                        setConsoleErr(err);
                      }}
                      onOpenInterpreterPicker={() => {
                        setInterpPickerOpen(true);
                        if (!environments) void refreshEnvironments(true);
                      }}
                      runAllSignal={nbRunAllSignal}
                    />
                  ) : activeTab.name.toLowerCase().endsWith('.r') && !rPluginEnabled ? (
                    <div className="empty-state" style={{ padding: 28 }}>
                      {t.pluginDisabledNotice}
                    </div>
                  ) : (
                    <CodeEditor
                      value={activeTab.content}
                      language={inferMonacoLanguage(activeTab.name)}
                      theme={theme}
                      codeCompletionEnabled={codeCompletionEnabled}
                      onChange={updateActiveCode}
                      onRun={handleRun}
                      onRunSelection={
                        activeTab.name.toLowerCase().endsWith('.r')
                          ? (sel) => void runCode(sel, `${activeTab.name} (Selection)`)
                          : undefined
                      }
                      onSave={handleSave}
                      onCursorChange={(line, col) => setEditorPos({ line, col })}
                      onSelectionTextChange={setRSelectionText}
                    />
                  )}
                </div>
                {editorWin.floating && (
                  <div
                    className="floating-win-resize"
                    onMouseDown={(e) => startResizeFloatingWin('editor', e)}
                    title={locale === 'zh' ? '拖拽调整窗口大小' : 'Resize window'}
                  />
                )}
              </section>
            )}

            {layoutMode === 'split' && editorOpen && !editorWin.floating && (
              <div className="resizer-v" onMouseDown={startVerticalResize} />
            )}

            {layoutMode !== 'code' && (
              <section className="pane" style={{ flex: 1 }}>
                <div className="pane-header">
                  <span className="pane-title">{t.mapTitle}</span>
                  {activeLayer && (
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
                      {`${activeLayer.name} (${activeLayer.featureCount.toLocaleString()} ${activeLayer.layerType === 'raster' ? t.unitPx : t.unitFeat})`}
                    </span>
                  )}
                </div>
                <div className="pane-body">
                  {!webMap?<ProjectedMap workspace={workspacePath} crs={displayCrs} layers={layers} zoomTarget={zoomTarget}
                    settings={openMapSettings} back={()=>updateStudio('mapCrs','EPSG:3857')} select={(layerId,fid)=>{
                      setActiveLayerId(layerId);setSelectedFeature({layerId,fid});setBottomOpen(true);setBottomTab('attributes')
                    }}/>:<MapViewport key={workspacePath+String(projectReady)} workspaceKey={projectReady?workspacePath:undefined}
                    savedView={studios.viewport} onViewSaved={projectReady?updateStudio:undefined}
                    t={t}
                    theme={theme}
                    layers={layers}
                    activeLayerId={activeLayer?.id ?? null}
                    selectedFeature={selectedFeature}
                    zoomTarget={zoomTarget}
                    external3dSignal={external3dSignal}
                    onOpenCartographyStudio={() => {
                      setActivity('cartography');
                      setLeftOpen(true);
                    }}
                    onOpenPublicDataHub={(b) => {
                      setPublicDataHubBounds(b);
                      setPublicDataHubOpen(true);
                    }}
                    onOpenAccuracyLab={() => setAccuracyLabOpen(true)}
                    mapViewHint={mapViewHint}
                    roiDrawMode={roiDrawMode}
                    drawnRois={drawnRois}
                    onAddDrawnRoi={(roi) => setDrawnRois((prev) => [...prev, roi])}
                    onExitRoiDraw={(openClassify) => {
                      setRoiDrawMode(null);
                      if (openClassify) {
                        setGeoAiInitialTab('rs_classify');
                        setGeoAiModalOpen(true);
                      }
                    }}
                    onPixelSpectrumProbed={(spec) => setProbedSpectrum(spec)}
                    onInsertCode={(code) => {
                      updateActiveCode(code);
                      setEditorOpen(true);
                      if (layoutMode === 'map') setLayoutMode('split');
                    }}
                    onRunCode={(code) => void runCode(code, 'gee_map_script.py')}
                    onCreateGeeNotebook={async () => {
                      const nbName = `gee_notebook_${Date.now() % 1000}.ipynb`;
                      const nbJson = JSON.stringify(
                        {
                          nbformat: 4,
                          nbformat_minor: 5,
                          metadata: { kernelspec: { display_name: 'GIS Studio Python (GEE)', language: 'python', name: 'python3' } },
                          cells: [
                            {
                              id: 'code_1',
                              cell_type: 'code',
                              metadata: { gis_lang: 'python' },
                              source: [],
                              execution_count: null,
                              outputs: [],
                            },
                          ],
                        },
                        null,
                        2
                      );
                      await saveScript(nbName, nbJson);
                      await refreshScripts();
                      setOpenTabs((prev) => [...prev.filter((x) => x.name !== nbName), { name: nbName, content: nbJson, dirty: false }]);
                      setActiveTabName(nbName);
                      setEditorOpen(true);
                      if (layoutMode === 'map') setLayoutMode('split');
                    }}
                    onToggleLayerVisibility={(layerId) => {
                      setLayers((prev) => prev.map((l) => (l.id === layerId ? { ...l, visible: !l.visible } : l)));
                    }}
                    onChangeLayerOpacity={(layerId, opacity) => {
                      setLayers((prev) => prev.map((l) => (l.id === layerId ? { ...l, style: { ...l.style, opacity } } : l)));
                    }}
                    onVaultChanged={() => setVaultRefreshSignal((n) => n + 1)}
                    onLayersUpdated={(next) => {
                      setLayers(next);
                      if (next.length > 0) setActiveLayerId(next[next.length - 1].id);
                    }}
                    onCursorMove={setCursor}
                    onFeatureSelect={(layerId, fid) => {
                      setActiveLayerId(layerId);
                      setSelectedFeature({ layerId, fid });
                      setBottomOpen(true);
                      setBottomTab('attributes');
                    }}
                    onDropFiles={(files) => void ingestFiles(files)}
                    onDropCatalogItem={(item) => void handleLoadCatalogDataset(item)}
                  />}
                </div>
              </section>
            )}
          </div>

          {bottomOpen && !bottomWin.floating && (
            <div className="resizer-h" onMouseDown={startHorizontalResize} />
          )}

          {/* Bottom Panel: Attribute Table · Scientific Charts · Problems · Output Console · Terminal */}
          <section
            className={`bottom-panel ${bottomWin.floating ? 'floating-dock-win' : `collapsible-bottom ${bottomOpen ? 'open' : 'closed'}`}`}
            onMouseDown={() => bottomWin.floating && setTopFloatWin('bottom')}
            style={
              bottomWin.floating
                ? {
                    display: bottomOpen ? 'flex' : 'none',
                    left: bottomWin.x,
                    top: bottomWin.y,
                    width: bottomWin.w,
                    height: bottomWin.h,
                    zIndex: topFloatWin === 'bottom' ? 72 : 71,
                  }
                : { height: bottomOpen ? (bottomTab === 'charts' ? (bottomMaximized ? '72vh' : 'min(' + chartHeight + 'px, 72vh)') : bottomMaximized ? 440 : bottomHeight) : 0, minHeight: bottomOpen ? 120 : 0 }
            }
          >
            <div
              className={`panel-tabs ${bottomWin.floating ? 'floating-win-header' : ''}`}
              onMouseDown={(e) => startDragFloatingWin('bottom', e, false)}
            >
              <div className="panel-tab-list">
                <button
                  className="win-drag-grip"
                  onMouseDown={(e) => startDragFloatingWin('bottom', e, true)}
                  title={
                    bottomWin.floating
                      ? locale === 'zh'
                        ? '拖动移动窗口位置'
                        : 'Drag to move window'
                      : locale === 'zh'
                      ? '拖拽弹出为独立浮动窗口'
                      : 'Drag to float window'
                  }
                >
                  <GripVertical size={13} />
                </button>
                {openBottomTabs.map((tabId) => {
                  const isAct = bottomTab === tabId;
                  return (
                    <div
                      key={tabId}
                      role="tab"
                      tabIndex={0}
                      className={`panel-tab ${isAct ? 'active' : ''}`}
                      onClick={() => setBottomTab(tabId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') setBottomTab(tabId);
                      }}
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          closeBottomView(tabId);
                        }
                      }}
                    >
                      {tabId === 'charts' && <BarChart3 size={12} style={{ marginRight: 4, verticalAlign: '-2px' }} />}
                      {tabId === 'terminal' && <TermIcon size={12} style={{ marginRight: 4, verticalAlign: '-2px' }} />}
                      <span>
                        {tabId === 'attributes'
                          ? `${t.tabAttributes}${activeLayer ? ` (${activeLayer.rows.length})` : ''}`
                          : tabId === 'charts'
                          ? t.tabCharts
                          : tabId === 'problems'
                          ? t.tabProblems
                          : tabId === 'output'
                          ? `${t.tabConsole}${consoleErr ? ` · ${t.consoleErrorTag}` : ''}`
                          : t.tabTerminal}
                      </span>
                      {tabId === 'problems' && problems.length > 0 && (
                        <span className="tab-count-badge">{problems.length}</span>
                      )}
                      <button
                        type="button"
                        className="panel-tab-close"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeBottomView(tabId);
                        }}
                        title={locale === 'zh' ? '关闭该视图标签' : 'Close View'}
                      >
                        <X size={10} />
                      </button>
                    </div>
                  );
                })}
                {/* VS Code-style "+" View Picker to Reopen Closed Bottom Views */}
                <div className="panel-view-anchor">
                  <button
                    type="button"
                    className={`panel-add-view-btn ${bottomViewMenuPos ? 'active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (bottomViewMenuPos) {
                        setBottomViewMenuPos(null);
                        return;
                      }
                      const r = e.currentTarget.getBoundingClientRect();
                      setBottomViewMenuPos({
                        left: Math.max(8, Math.min(window.innerWidth - 216, r.left)),
                        bottom: Math.max(36, window.innerHeight - r.top + 6),
                      });
                    }}
                    title={locale === 'zh' ? '打开 / 管理底部视图（属性表 / 图表 / 问题 / 输出 / 终端）' : 'Open / Manage Panel Views'}
                  >
                    <Plus size={13} />
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {(bottomTab === 'output' || bottomTab === 'problems') && consoleErr && (
                  <button className="btn btn-primary compact-btn" onClick={handleAskAiFixError}>
                    <Sparkles size={11} />
                    <span>{t.aiFixErrorBtn}</span>
                  </button>
                )}
                {activeLayer && (bottomTab === 'attributes' || bottomTab === 'charts') && (
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
                    {activeLayer.name} · {activeLayer.crs}
                  </span>
                )}
                {!bottomWin.floating && (
                  <button
                    className="icon-btn"
                    onClick={() => setBottomMaximized((v) => !v)}
                    title={t.panelMaximize}
                  >
                    {bottomMaximized ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                  </button>
                )}
                <button
                  className="icon-btn"
                  onClick={() => {
                    setBottomWin((prev) => ({ ...prev, floating: !prev.floating }));
                    setTopFloatWin('bottom');
                  }}
                  title={
                    bottomWin.floating
                      ? locale === 'zh'
                        ? '停靠回默认位置'
                        : 'Dock to default position'
                      : locale === 'zh'
                      ? '弹出为浮动窗口'
                      : 'Float window'
                  }
                >
                  {bottomWin.floating ? <Pin size={13} color="var(--accent)" /> : <PictureInPicture2 size={13} />}
                </button>
                <button className="icon-btn" onClick={() => setBottomOpen(false)} title={t.closeBtn}>
                  <X size={13} />
                </button>
              </div>
            </div>
            <div className="panel-body">
              {bottomTab === 'attributes' ? (
                <AttributeTable
                  t={t}
                  layer={activeLayer}
                  selectedFid={
                    selectedFeature && activeLayer && selectedFeature.layerId === activeLayer.id
                      ? selectedFeature.fid
                      : null
                  }
                  onSelectFeature={(fid) => {
                    if (activeLayer) setSelectedFeature({ layerId: activeLayer.id, fid });
                  }}
                />
              ) : bottomTab === 'charts' ? (
                <ChartsPanel key={activeLayer?.id} t={t} layer={activeLayer} draft={studios['chart:'+activeLayer?.id]} onDraft={updateStudio} />
              ) : bottomTab === 'problems' ? (
                problems.length === 0 ? (
                  <div className="empty-state">{t.problemsEmpty}</div>
                ) : (
                  <div className="problems-list">
                    {problems.map((p, idx) => (
                      <div key={idx} className="problem-row">
                        {p.severity === 'error' ? (
                          <XCircle size={13} color="var(--danger)" />
                        ) : (
                          <AlertTriangle size={13} color="var(--warning)" />
                        )}
                        <span className="problem-msg">{p.message}</span>
                        <span className="problem-src">{p.source}</span>
                      </div>
                    ))}
                  </div>
                )
              ) : bottomTab === 'terminal' ? (
                <TerminalPanel t={t} kernelReady={agentKernelReady} />
              ) : (
                <div className="console-output">
                  {consoleLog && <div>{consoleLog}</div>}
                  {consoleErr && <div className="console-error">{consoleErr}</div>}
                  {consoleImages.length > 0 && (
                    <div className="console-plots-box">
                      <div className="prop-label" style={{ marginBottom: 6 }}>
                        {t.consolePlotsTitle} ({consoleImages.length})
                      </div>
                      <div className="console-plots-grid">
                        {consoleImages.map((src, i) => (
                          <img key={i} src={src} alt={`plot-${i + 1}`} className="console-plot-img" />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            {bottomWin.floating && (
              <div
                className="floating-win-resize"
                onMouseDown={(e) => startResizeFloatingWin('bottom', e)}
                title={locale === 'zh' ? '拖拽调整窗口大小' : 'Resize window'}
              />
            )}
          </section>
            </>
          )}
        </main>

        {/* Dynamic Collapsible & Resizable Right Dock: Monster Hero GIS Agent & Symbology */}
        {rightOpen && <div className="resizer-v" onMouseDown={startRightResize} />}
        <div
          className={`collapsible-right ${rightOpen ? 'open' : 'closed'}`}
          style={{ width: rightOpen ? rightWidth : 0 }}
        >
          <aside className="right-dock" style={{ width: rightWidth, height: '100%' }}>
            <div className="right-dock-tabs">
              <button
                className={`right-dock-tab ${rightTab === 'agent' ? 'active' : ''}`}
                onClick={() => {
                  setRightTab('agent');
                  if (openAgentSlots.length === 0) openAgentSlot('monster-hero');
                }}
                title={t.dockAgent}
              >
                <MonsterHeroIcon size={14} />
                <span>{locale === 'zh' ? '智能体' : 'Agent'}</span>
              </button>
              <button
                className={`right-dock-tab ${rightTab === 'catalog' ? 'active' : ''}`}
                onClick={() => {
                  setRightTab('catalog');
                  void refreshCatalog(workspacePath || undefined);
                }}
                title={t.dockCatalog}
              >
                <Database size={12} />
                <span>{locale === 'zh' ? '数据' : 'Data'}</span>
              </button>
              <button
                className={`right-dock-tab ${rightTab === 'vault' ? 'active' : ''}`}
                onClick={() => {
                  setRightTab('vault');
                  setVaultRefreshSignal((n) => n + 1);
                }}
                title={locale === 'zh' ? '科研成果结果仓库（GeoTIFF / 分类 / 图表 / 完整源码）' : 'Results Vault'}
              >
                <Archive size={12} />
                <span>{locale === 'zh' ? '结果仓库' : 'Vault'}</span>
              </button>
              <button
                className={`right-dock-tab ${rightTab === 'symbology' ? 'active' : ''}`}
                onClick={() => setRightTab('symbology')}
                title={t.dockSymbology}
              >
                <Palette size={12} />
                <span>{locale === 'zh' ? '符号' : 'Style'}</span>
              </button>
            </div>
            <div className="right-dock-body">
              {rightTab === 'symbology' && (
                <SymbologyPanel
                  t={t}
                  layer={activeLayer}
                  onUpdateStyle={handleUpdateStyle}
                  onExportLayer={(layerId, fmt) => void handleExportLayer(layerId, fmt)}
                />
              )}
              {rightTab === 'vault' && (
                <ResultsVaultPanel
                  locale={locale}
                  refreshSignal={vaultRefreshSignal}
                  onLayersUpdated={(next) => {
                    setLayers(next);
                    if (next.length > 0) setActiveLayerId(next[next.length - 1].id);
                  }}
                  onOpenCode={(code) => {
                    updateActiveCode(code);
                    setEditorOpen(true);
                    if (layoutMode === 'map') setLayoutMode('split');
                  }}
                  onRunCode={(code) => void runCode(code, 'reproduce.py')}
                  onNotify={(msg) => setNotifications((prev) => [msg, ...prev].slice(0, 20))}
                />
              )}
              {rightTab === 'catalog' && (
                <DataCatalogPanel
                  t={t}
                  catalog={catalog}
                  loading={catalogLoading}
                  onRefresh={() => void refreshCatalog(workspacePath || undefined)}
                  onOpenFolder={() => void handleOpenFolderDialog()}
                  onLoadDataset={(node) => void handleLoadCatalogDataset(node)}
                  onCiteDataset={(node) => {
                    setRightTab('agent');
                    setPendingReference({
                      id: `catalog:${node.path}:${node.subLayer || ''}`,
                      kind: 'library',
                      name: node.subLayer ? `${node.name} (${node.subLayer})` : node.name,
                      path: node.path,
                    });
                  }}
                />
              )}
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  display: rightTab === 'agent' ? 'flex' : 'none',
                  flexDirection: 'column',
                }}
              >
                  {/* Only show currently OPEN agent tabs (never cram all 8 installed plugins!) */}
                  {openAgentSlots.length > 0 && (
                    <div className="ext-agent-switcher">
                      {openAgentSlots.map((slotId) => {
                        const extPlugin = slotId === 'monster-hero' ? null : externalAgents.find((p) => p.id === slotId && p.enabled);
                        if (slotId !== 'monster-hero' && !extPlugin) return null;
                        const isCur = activeAgentSlot === slotId;
                        const label = getAgentShortName(slotId, extPlugin?.name);
                        return (
                          <div
                            key={slotId}
                            role="tab"
                            tabIndex={0}
                            className={`ext-agent-pill ${isCur ? 'active' : ''}`}
                            onClick={() => setActiveAgentSlot(slotId)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') setActiveAgentSlot(slotId);
                            }}
                            title={extPlugin ? extPlugin.name : 'Monster Hero GIS Agent'}
                          >
                            {slotId === 'monster-hero' ? (
                              <MonsterHeroIcon size={12} />
                            ) : (
                              <AgentBrandIcon id={slotId} size={13} />
                            )}
                            <span>{label}</span>
                            <button
                              type="button"
                              className="ext-agent-close"
                              onClick={(e) => {
                                e.stopPropagation();
                                closeAgentSlot(slotId);
                              }}
                              title={locale === 'zh' ? `关闭 ${label} 对话框` : `Close ${label}`}
                            >
                              <X size={10} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {activeAgentSlot !== 'monster-hero' &&
                    openAgentSlots.includes(activeAgentSlot) &&
                    externalAgents.find((p) => p.id === activeAgentSlot) && (
                    <ExternalAgentPanel
                      plugin={externalAgents.find((p) => p.id === activeAgentSlot)!}
                      locale={locale}
                      onPluginUpdated={handleExternalAgentsUpdated}
                      onApplyCode={handleAiApplyCode}
                    />
                  )}
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      display:
                        openAgentSlots.includes('monster-hero') &&
                        (activeAgentSlot === 'monster-hero' || !externalAgents.find((p) => p.id === activeAgentSlot))
                          ? 'flex'
                          : 'none',
                      flexDirection: 'column',
                    }}
                  >
                    <AiAgentPanel
                      t={t}
                      locale={locale}
                      theme={theme}
                      kernelReady={agentKernelReady}
                      workspaceName={workspaceDirName}
                      workspacePath={workspacePath}
                      layers={layers}
                      scripts={scripts}
                      libraryItems={libraryItems}
                      activeScript={activeTabNameSafe}
                      currentCode={activeTabContentSafe}
                      externalPrompt={aiExternalPrompt}
                      pendingReference={pendingReference}
                      onConsumeExternalPrompt={() => setAiExternalPrompt(null)}
                      onConsumePendingReference={() => setPendingReference(null)}
                      onApplyCode={handleAiApplyCode}
                      onHostLayersUpdated={(nextLayers, elapsedMs, switch3d) => {
                        handleHostLayersUpdated(nextLayers, elapsedMs);
                        if (switch3d) openTerrain();
                      }}
                      onHostFiguresUpdated={(figs) => appendFigures(figs, true)}
                      onHostScriptsUpdated={() => void refreshScripts()}
                      onHostToolboxUpdated={(toolId, action) => {
                        void refreshToolboxCatalog();
                        setNotifications((prev) => [
                          `智能体已${action === 'upgraded' ? '升级' : '新增'}工具箱工具 (${toolId || 'custom'})`,
                          ...prev,
                        ].slice(0, 20));
                      }}
                      onHostAnalyticsUpdated={(an) => {
                        setAnalyticsHistory((prev) => [an, ...prev].slice(0, 20));
                        setAnalyticsActiveIdx(0);
                        setAnalyticsWinOpen(true);
                        bumpFloatZ('analytics');
                      }}
                      onChangeLocale={setLocale}
                      onChangeTheme={setTheme}
                      onOpenPluginsSidebar={() => {
                        setLeftOpen(true);
                        setActivity('plugins');
                      }}
                      onOpenFolder={() => void handleOpenFolderDialog()}
                      openSettingsSignal={settingsTrigger}
                      learningProjectContext={activity === 'mechanism' ? learningAgentContext : null}
                    />
                  </div>
                </div>
            </div>
          </aside>
        </div>
      </div>

      {/* Authentic VS Code Bottom Status Bar */}
      <footer className="statusbar">
        <div className="status-group" style={{ gap: 10 }}>
          <span className="status-remote-pill">
            <span className={`status-dot ${agentKernelReady ? 'ok' : 'warn'}`} />
            {agentKernelReady ? t.agentKernelStatusOnline : t.agentKernelStatusConnecting}
          </span>
          <button
            className="status-btn"
            onClick={() => openBottomView('problems')}
            title={t.tabProblems}
          >
            <XCircle size={11} />
            <span>{errorCount}</span>
            <AlertTriangle size={11} />
            <span>{warningCount}</span>
          </button>
          <button
            className="status-btn"
            onClick={toggleBottomPanelSmart}
            title={locale === 'zh' ? '打开 / 关闭底部面板 (Ctrl+J)' : 'Toggle Bottom Panel (Ctrl+J)'}
          >
            {bottomOpen ? <PanelBottomClose size={11} /> : <PanelBottomOpen size={11} />}
            <span>{bottomOpen ? (locale === 'zh' ? '关闭面板' : 'Hide Panel') : locale === 'zh' ? '打开面板 / 终端' : 'Open Panel'}</span>
          </button>
          <span>
            <span className={`status-dot ${engine ? 'ok' : 'warn'}`} />
            {engine
              ? t.statusEngineReady(engine.python, engine.geopandas, engine.shapely, engine.rasterio)
              : t.statusConnecting}
          </span>
          {lastElapsed !== null && <span>{t.statusLastRun(lastElapsed)}</span>}
        </div>
        <div className="status-group" style={{ gap: 12 }}>
          <span>{t.statusLnCol(editorPos.line, editorPos.col)}</span>
          <span>{t.statusSpaces}</span>
          <span>UTF-8</span>
          <button
            className="status-btn status-interp-btn"
            onClick={() => {
              setInterpPickerOpen(true);
              if (!environments) void refreshEnvironments(true);
            }}
            title={t.interpSelectTooltip}
          >
            <Cpu size={11} />
            <span>
              {activeTabNameSafe.toLowerCase().endsWith('.r')
                ? environments?.rEnvironments.find(
                    (r) => r.path.toLowerCase() === (environments.activeRPath || '').toLowerCase()
                  )?.displayName || 'R'
                : environments?.pythonEnvironments.find(
                    (p) => p.path.toLowerCase() === (environments.activePythonPath || '').toLowerCase()
                  )?.displayName || `Python ${engine?.python || ''}`}
            </span>
          </button>
          {tileIssue&&<button className="status-btn" onClick={()=>retryTiles(v=>v+1)}>{tileIssue} · 重试</button>}
          {betaPreview&&<span>Beta</span>}
          <span data-project-status title={workspacePath}>{!projectReady?'正在恢复工程':sessionWarning?'工程保存暂停':job||nativeCalls?'任务进行中':snapshotPending?'正在保存工程…':'工程已保存'}</span>
          {canRestoreReset&&!layers.length&&<button className="status-btn" onClick={()=>void restoreBeforeReset().then(r=>{
            setLayers(r.layers);setActiveLayerId(r.activeLayer||r.layers.at(-1)?.id||null)
          }).catch(e=>pushNotification(String(e)))}>恢复重置前图层</button>}
          {mapPreview&&<span title="使用独立的地图工程快照，修改保存在预览工程内">地图预览 · 独立工程</span>}
          <span>{t.statusLayers(layers.length)}</span>
          {webMap&&<span>
            {t.coordLon} {cursor.lng.toFixed(4)} · {t.coordLat} {cursor.lat.toFixed(4)} · {t.coordZoom}{' '}
            {cursor.zoom.toFixed(1)}
          </span>}
          <span>{webMap?'经纬度 EPSG:4326 · ':''}地图 {crsCode(displayCrs)}</span>
          <div className="popover-anchor">
            <button
              className="status-btn"
              onClick={() => setNotifOpen((v) => !v)}
              title={t.statusNotifications}
            >
              <Bell size={12} />
            </button>
            {notifOpen && (
              <div className="floating-popover right" style={{ width: 280 }}>
                <div className="prop-label" style={{ padding: '2px 6px' }}>
                  {t.statusNotifications}
                </div>
                {notifications.length === 0 ? (
                  <div className="popover-empty">{t.notificationsEmpty}</div>
                ) : (
                  notifications.map((n, i) => (
                    <div key={i} className="popover-meta">
                      {n}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </footer>

      {/* ArcToolbox-Style Visual Spatial Analysis Parameter Modal */}
      {activeSpatialTool && (
        <ToolboxModal
          t={t}
          tool={activeSpatialTool}
          isZh={locale === 'zh'}
          layers={layers}
          onRunCode={(code, label, lang) => {
            void runCode(code, lang === 'r' ? `${label}.R` : `${label}.py`);
          }}
          onInsertCode={(code) => {
            updateActiveCode(activeTabContentSafe ? `${activeTabContentSafe}\n${code}` : code);
            if (layoutMode === 'map') setLayoutMode('split');
          }}
          onClose={() => setActiveSpatialTool(null)}
        />
      )}

      {/* VS Code Local Interpreter & Kernel Quick Pick */}
      {interpPickerOpen && (
        <InterpreterPickerModal
          t={t}
          environments={environments}
          loading={envLoading}
          onRefresh={() => void refreshEnvironments(true)}
          onSelectPython={(p) => void handleSelectPythonEnv(p)}
          onSelectR={(r) => void handleSelectREnv(r)}
          onClose={() => setInterpPickerOpen(false)}
        />
      )}

      {/* End-to-End Remote Sensing + Fishnet + ML/DL+SHAP + 3D Thematic Workflow Modal */}
      <GeoAiWorkflowModal
        open={geoAiModalOpen}
        locale={locale}
        layers={layers}
        initialTab={geoAiInitialTab}
        drawnRois={drawnRois}
        onStartRoiDrawing={(mode) => {
          setActivity('layers');
          setRoiDrawMode(mode);
        }}
        onClearDrawnRois={() => setDrawnRois([])}
        onClose={() => setGeoAiModalOpen(false)}
        onLayersUpdated={(nextLayers) => {
          setLayers(nextLayers);
          if (nextLayers.length > 0) setActiveLayerId(nextLayers[nextLayers.length - 1].id);
        }}
        onFiguresGenerated={(figs, autoOpen) => appendFigures(figs, Boolean(autoOpen))}
        onInsertCode={(code) => {
          updateActiveCode(code);
          setEditorOpen(true);
          if (layoutMode === 'map') setLayoutMode('split');
        }}
        onRunCode={(code) => void runCode(code, 'geoai_workflow.py')}
        onSwitch3d={() => openTerrain()}
        onVaultChanged={() => setVaultRefreshSignal((n) => n + 1)}
      />

      {/* Popped-Out Draggable Tool Window (Plan A) */}
      {floatingTool && (
        <FloatingToolWindow
          tool={floatingTool.tool}
          initialParams={floatingTool.params}
          initialCode={floatingTool.code}
          locale={locale}
          layers={layers}
          catalog={catalog}
          categories={toolboxCatalog?.categories || []}
          zIndex={floatWinZ.tool}
          onFocus={() => bumpFloatZ('tool')}
          onClose={() => setFloatingTool(null)}
          onDockBack={(tool, p, c) => {
            setFloatingTool(null);
            setLeftOpen(true);
            setActivity('toolbox');
            setDockedToolDraft({ toolId: tool.id, params: p, code: c });
            setSelectedToolId(tool.id);
          }}
          onCatalogUpdated={(cat) => {
            setToolboxCatalog(cat);
            const updated = cat.tools.find((t) => t.id === floatingTool.tool.id);
            if (updated) setFloatingTool((prev) => (prev ? { ...prev, tool: updated } : null));
          }}
          onImportToolLayer={importToolLayer}
          onToolRunComplete={applyToolResult}
          onOpenCodeInEditor={openToolScript}
          onAskAgentUpgrade={(prompt) => {
            setRightOpen(true);
            setRightTab('agent');
            openAgentSlot('monster-hero');
            setAiExternalPrompt(prompt);
          }}
        />
      )}

      {/* Independent Draggable Window 1: Monster Hero Native Spatial Statistics (1:1 Port) */}
      <QuickLayerStatsWindow
        open={quickStatsOpen}
        locale={locale}
        theme={theme}
        layers={layers}
        initialLayerId={quickStatsLayerId || activeLayer?.id || null}
        zIndex={floatWinZ.stats}
        onFocus={() => bumpFloatZ('stats')}
        onClose={() => setQuickStatsOpen(false)}
        onApplyFieldToMap={(lyrId, fld) => {
          setLayers((prev) =>
            prev.map((l) =>
              l.id === lyrId
                ? { ...l, visible: true, style: { ...l.style, mode: 'graduated', field: fld, ramp: l.style.ramp || 'Viridis' } }
                : l
            )
          );
          setActiveLayerId(lyrId);
        }}
        onLocateLayerFeatures={(layerName, objectIds) => {
          const target = layers.find((l) => l.name === layerName);
          if (!target) return;
          setActiveLayerId(target.id);
          if (objectIds && objectIds.length > 0) {
            setSelectedFeature({ layerId: target.id, fid: objectIds[0] });
          }
          handleZoomLayer(target);
        }}
      />

      {/* Independent Draggable Window 2: 3D Data Analytics & GeoML / GeoShapley Hub */}
      <AnalyticsResultsWindow
        onMapLayout={openMapFigure} onLayout={figure=>openFigureStudio(figure?{...figure,newBoard:true}:undefined)}
        open={analyticsWinOpen}
        layers={layers}
        history={analyticsHistory}
        activeIdx={analyticsActiveIdx}
        zIndex={floatWinZ.analytics}
        onSelectIdx={setAnalyticsActiveIdx}
        onFocus={() => bumpFloatZ('analytics')}
        onClose={() => setAnalyticsWinOpen(false)}
        onSyncMapField={handleSyncAnalyticsMapField}
        onMap={(name) => {
          setAnalyticsWinOpen(false);
          setActivity('layers');
          setLayoutMode('map');
          const target=layers.find(l=>l.name===name);
          if(target?.bounds) handleZoomLayer(target);
        }}
        onOpenCodeInEditor={(name,code)=>{openToolScript(name,code);setAnalyticsWinOpen(false)}}
        onVaultUpdated={() => setVaultRefreshSignal((n) => n + 1)}
      />

      <McpReceiver workspace={workspacePath} notice={pushNotification} onLayers={(next,hint,keepView)=>{
        setLayers(prev=>next.map(layer=>{
          const old=prev.find(l=>l.id===layer.id);
          return old?{...layer,style:old.style,visible:old.visible}:layer;
        }));
        if(keepView){setVaultRefreshSignal(v=>v+1);return;}
        const newest=next.find(l=>!layers.some(old=>old.id===l.id));
        if(newest){setActiveLayerId(newest.id);if(newest.bounds&&!hint)setZoomTarget([...newest.bounds]);}
        if(hint)setMapViewHint({...hint});
        if(hint||newest)setLayoutMode('map');
        setVaultRefreshSignal(v=>v+1);
      }}/>
      {/* Floating editable file windows (Excel / PDF / Word / PPT / Markdown / HTML) */}
      <React.Suspense fallback={null}>
        <OfficeFileWindows
          windows={officeWindows}
          onFocus={focusOfficeWindow}
          onClose={closeOfficeWindow}
          onUpdate={updateOfficeWindow}
          onSaved={(name) => {
            pushNotification(`已保存「${name}」`);
            void refreshScripts();
          }}
        />
      </React.Suspense>

      {/* Fixed-Portal VS Code Bottom Panel View Checklist (never clipped by overflow:hidden) */}
      {bottomViewMenuPos && (
        <div
          ref={bottomViewMenuRef}
          className="panel-view-menu"
          style={{ left: bottomViewMenuPos.left, bottom: bottomViewMenuPos.bottom }}
        >
          <div className="panel-view-menu-head">
            {locale === 'zh' ? '底部面板视图（点击打开/隐藏）' : 'Panel Views'}
          </div>
          {(
            [
              { id: 'attributes', label: t.tabAttributes },
              { id: 'charts', label: t.tabCharts },
              { id: 'problems', label: t.tabProblems },
              { id: 'output', label: t.tabConsole },
              { id: 'terminal', label: t.tabTerminal },
            ] as Array<{ id: BottomTab; label: string }>
          ).map((v) => {
            const isOpen = openBottomTabs.includes(v.id);
            return (
              <button
                key={v.id}
                type="button"
                className={`panel-view-opt ${isOpen ? 'open' : ''}`}
                onClick={() => {
                  if (isOpen) {
                    closeBottomView(v.id);
                  } else {
                    openBottomView(v.id);
                  }
                }}
              >
                <span className="panel-view-check">{isOpen ? <Check size={11} /> : null}</span>
                <span>{v.label}</span>
              </button>
            );
          })}
          <div className="popover-divider" />
          <button
            type="button"
            className="panel-view-opt"
            onClick={() => {
              setOpenBottomTabs(['attributes', 'charts', 'problems', 'output', 'terminal']);
              setBottomOpen(true);
              setBottomViewMenuPos(null);
            }}
          >
            <span className="panel-view-check" />
            <span>{locale === 'zh' ? '全部打开' : 'Show All Views'}</span>
          </button>
        </div>
      )}

      {/* Public Remote Sensing & Geographic Data Hub Modal */}
      <PublicDataHubModal
        open={publicDataHubOpen}
        isZh={locale === 'zh'}
        layers={layers}
        currentBounds={publicDataHubBounds}
        onLayersUpdated={(next) => {
          setLayers(next);
          if (next.length > 0) setActiveLayerId(next[next.length - 1].id);
        }}
        onOpenCodeInEditor={async (filename, code) => {
          try {
            await saveScript(filename, code);
            await refreshScripts();
          } catch {}
          setOpenTabs((prev) => [...prev.filter((x) => x.name !== filename), { name: filename, content: code, dirty: false }]);
          setActiveTabName(filename);
          setEditorOpen(true);
          if (layoutMode === 'map') setLayoutMode('split');
        }}
        onClose={() => setPublicDataHubOpen(false)}
      />

      {/* Scientific Accuracy, Spatial Block CV & Reproducibility Bundle Modal */}
      <AccuracyLabModal
        open={accuracyLabOpen}
        isZh={locale === 'zh'}
        layers={layers}
        activeCode={activeTabContentSafe}
        onClose={() => setAccuracyLabOpen(false)}
      />

      {/* Standalone 3D Startup Splash Animation */}
      <StartupSplash
        open={startupSplashOpen}
        locale={locale}
        engineReady={Boolean(engine)}
        kernelReady={agentKernelReady}
        onFinish={() => setStartupSplashOpen(false)}
      />

      {/* VS Code Command Palette Modal (Ctrl+K) */}
      {paletteOpen && (
        <div className="palette-backdrop" onClick={() => setPaletteOpen(false)}>
          <div className="palette-card" onClick={(e) => e.stopPropagation()}>
            <div className="palette-input-row">
              <Search size={14} color="var(--accent)" />
              <input
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder={t.commandPalettePlaceholder}
              />
            </div>
            <div className="palette-list">
              {paletteActions.length === 0 ? (
                <div className="empty-state" style={{ padding: 14 }}>
                  {t.commandPaletteEmpty}
                </div>
              ) : (
                paletteActions.map((act) => (
                  <button
                    key={act.id}
                    className="palette-item"
                    onClick={() => {
                      setPaletteOpen(false);
                      act.run();
                    }}
                  >
                    {act.label}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
