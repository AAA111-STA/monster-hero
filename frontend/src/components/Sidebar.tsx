import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Atom,
  BarChart3,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Crosshair,
  Download,
  ExternalLink,
  FolderOpen,
  Layers,
  Map as MapIcon,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  Sparkles,
  Table2,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { I18nStrings, UiLocale } from '../i18n';
import { COLOR_RAMPS, computeGraduatedBreaks, computeUniqueBreaks, getRampColors } from '../symbology';
import type {
  ActivityTab,
  CatalogNode,
  CatalogResult,
  ExternalAgentPlugin,
  GeoLayer,
  LibraryItem,
  LocalEnvironments,
  ScriptEntry,
  ToolboxCatalogResponse,
  ToolboxRunResult,
  ToolboxToolDef,
  WorkspaceVariable,
} from '../types';
import { CATALOG_DRAG_MIME } from './DataCatalogPanel';
import type { GeoAiTabId } from './GeoAiWorkflowModal';
import { LibraryPanel } from './LibraryPanel';
import { MarketplacePanel } from './MarketplacePanel';
import type { MechanismTopicId } from './MechanismLabView';
import { RSidebarPanel } from './RSidebarPanel';
import { RemoteExplorerPanel } from './RemoteExplorerPanel';
import { SearchPanel } from './SearchPanel';
import { type SpatialToolDef } from './ToolboxModal';
import { ToolboxPanel } from './ToolboxPanel';

interface SidebarProps {
  displayCrs:string; onMapSettings:()=>void;
  t: I18nStrings;
  locale: UiLocale;
  tab: ActivityTab;
  kernelReady: boolean;
  workspaceName: string;
  scripts: ScriptEntry[];
  activeScript: string;
  activeScriptContent?: string;
  layers: GeoLayer[];
  activeLayerId: string | null;
  onOpenScript: (name: string) => void;
  onCreateScript: (extOrPath?: string, template?: string) => void;
  onDeleteScript: (name: string) => void;
  onOpenInExternalEditor?: (editor: 'trae' | 'qoder' | 'code' | 'auto') => void;
  onRemoteLog?: (title: string, text: string) => void;
  onOpenFolder: () => void;
  onImportVector: () => void;
  onImportToolLayer: (file:File)=>Promise<GeoLayer>;
  onSelectLayer: (id: string) => void;
  onOpenSymbology: (id: string) => void;
  onToggleLayer: (id: string) => void;
  onZoomLayer: (layer: GeoLayer) => void;
  onExportLayer: (layerId: string, format: 'geojson' | 'gpkg') => void;
  onRemoveLayer: (id: string) => void;
  onReorderLayers: (fromIdx: number, toIdx: number) => void;
  onRenameLayer: (id: string, nextName: string) => void;
  onDropCatalogItem: (item: Pick<CatalogNode, 'path' | 'name' | 'subLayer'>) => void;
  onOpenSpatialTool: (tool: SpatialToolDef) => void;
  onInsertSnippet: (snippet: string) => void;
  onCiteLibraryItem: (item: LibraryItem) => void;
  onLibraryItemsChange: (items: LibraryItem[]) => void;
  environments: LocalEnvironments | null;
  jupyterPluginEnabled: boolean;
  rPluginEnabled: boolean;
  codeCompletionEnabled: boolean;
  externalAgents: ExternalAgentPlugin[];
  onExternalAgentsUpdated: (next: ExternalAgentPlugin[]) => void;
  onOpenExternalAgent: (pluginId: string) => void;
  onToggleJupyterPlugin: () => void;
  onToggleRPlugin: () => void;
  onToggleCodeCompletion: () => void;
  onOpenInterpreterPicker: () => void;
  onMcpMap:(layer:GeoLayer)=>void;

  onOpenGeoAiModal: (tab: GeoAiTabId) => void;
  activeMechanismTopic: MechanismTopicId;
  onSelectMechanismTopic: (id: MechanismTopicId) => void;
  rWorkspace: WorkspaceVariable[];
  rPlotHistory: string[];
  rPlotIdx: number;
  onSetRPlotIdx: (idx: number) => void;
  // Plan-A Upgradable 5-Category Toolbox & Floating Stats/Analytics Launchers
  toolboxCatalog: ToolboxCatalogResponse | null;
  toolboxLoading: boolean;
  workspaceCatalog: CatalogResult | null;
  selectedToolId: string | null;
  dockedToolDraft?: { toolId: string; params: Record<string, unknown>; code: string } | null;
  onSelectToolId: (id: string | null) => void;
  onRefreshToolbox: () => void;
  onToolboxCatalogUpdated: (cat: ToolboxCatalogResponse) => void;
  onPopOutTool: (tool: ToolboxToolDef, params: Record<string, unknown>, draftCode: string) => void;
  onToolRunComplete: (res: ToolboxRunResult) => void;
  onOpenCodeInEditor: (filename: string, code: string) => void;
  onAskAgentUpgrade: (prompt: string) => void;
  onOpenQuickStats: (layerId?: string) => void;
  onOpenAnalyticsWin: () => void;
}

const SNIPPET_CODES = [
  `\n# Metric Buffer Analysis\nlyr = studio.get_layer(studio.list_layers()[0])\nlyr_utm = lyr.to_crs("EPSG:32650")\nlyr_utm["geometry"] = lyr_utm.geometry.buffer(1000)\nstudio.add_layer(lyr_utm, name="Buffer_1000m", color="#3B82F6", opacity=0.3)\n`,
  `\n# Graduated Choropleth Layer\nstudio.add_layer(\n    gdf,\n    name="Thematic_Map",\n    color_by="value",\n    cmap="RdYlGn",\n    method="quantile",\n    classes=5,\n    opacity=0.65,\n)\n`,
  `\n# Pseudo-color Raster Surface (or pass a .tif file path)\ny = np.linspace(-1, 1, 160)\nx = np.linspace(-1, 1, 160)\nxx, yy = np.meshgrid(x, y)\nndvi = np.clip(0.55 + 0.35 * np.exp(-(xx**2 + yy**2) * 2.2), -0.2, 0.95)\nstudio.add_raster(ndvi, bounds=[116.32, 39.86, 116.47, 39.97], name="NDVI_Surface", cmap="RdYlGn", opacity=0.72)\n`,
  `\n# Planar Area Calculation\nproj = gdf.to_crs("EPSG:32650")\nproj["area_km2"] = (proj.geometry.area / 1e6).round(4)\nprint(proj[["area_km2"]].describe())\nstudio.add_layer(proj, name="Area_Result", color="#8B5CF6", opacity=0.35)\n`,
  `\n# Point-in-Polygon Spatial Join\njoined = gpd.sjoin(points_gdf, zones_gdf, how="inner", predicate="within")\nprint(f"Matched features: {len(joined)}")\nstudio.add_layer(joined, name="Spatial_Join", color="#F59E0B", opacity=0.8)\n`,
];

function getLayerSwatchBackground(layer: GeoLayer): string {
  if (layer.layerType === 'raster' && layer.raster?.stats.legend?.length) {
    return `linear-gradient(90deg, ${layer.raster.stats.legend.map((s) => s.color).join(', ')})`;
  }
  if (layer.style.mode === 'graduated' || layer.style.mode === 'unique') {
    const colors = getRampColors(layer.style.ramp || (layer.style.mode === 'unique' ? 'Tab10' : 'Viridis'));
    const ordered = layer.style.invertRamp ? [...colors].reverse() : colors;
    return `linear-gradient(90deg, ${ordered.join(', ')})`;
  }
  return layer.style.color;
}

/** Authentic ArcGIS Pro / QGIS Geometry Symbol Patch SVG */
const GisSymbolPatch: React.FC<{ layer: GeoLayer; colorOverride?: string; compact?: boolean }> = ({
  layer,
  colorOverride,
  compact = false,
}) => {
  const w = compact ? 14 : 18;
  const h = compact ? 11 : 12;
  const fill = colorOverride || layer.style.color || '#3B82F6';
  const stroke = fill;
  const fillOpacity = Math.max(0.28, Math.min(1, layer.style.opacity ?? 0.55));

  if (layer.layerType === 'raster') {
    const stops = layer.raster?.stats.legend?.map((s) => s.color) || COLOR_RAMPS.Viridis;
    return (
      <svg width={w} height={h} viewBox="0 0 16 12" className="gis-sym-svg" aria-hidden="true">
        <rect x="0.5" y="0.5" width="7.2" height="5.2" fill={stops[0] || '#2563EB'} stroke="rgba(255,255,255,0.22)" strokeWidth="0.6" />
        <rect x="8.3" y="0.5" width="7.2" height="5.2" fill={stops[Math.floor(stops.length / 2)] || '#10B981'} stroke="rgba(255,255,255,0.22)" strokeWidth="0.6" />
        <rect x="0.5" y="6.3" width="7.2" height="5.2" fill={stops[Math.max(0, stops.length - 2)] || '#F59E0B'} stroke="rgba(255,255,255,0.22)" strokeWidth="0.6" />
        <rect x="8.3" y="6.3" width="7.2" height="5.2" fill={stops[stops.length - 1] || '#EF4444'} stroke="rgba(255,255,255,0.22)" strokeWidth="0.6" />
      </svg>
    );
  }

  if (layer.geomType === 'point') {
    return (
      <svg width={w} height={h} viewBox="0 0 18 12" className="gis-sym-svg" aria-hidden="true">
        <circle cx="9" cy="6" r={compact ? 4 : 4.4} fill={fill} fillOpacity={0.92} stroke={stroke === fill ? '#ffffff' : stroke} strokeWidth="1.2" />
      </svg>
    );
  }

  if (layer.geomType === 'line') {
    return (
      <svg width={w} height={h} viewBox="0 0 18 12" className="gis-sym-svg" aria-hidden="true">
        <polyline
          points="1.5,9.5 6.5,3.5 11.5,8.5 16.5,2.5"
          fill="none"
          stroke={fill}
          strokeWidth={Math.min(3, Math.max(1.8, layer.style.strokeWidth || 2))}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Polygon / mixed
  return (
    <svg width={w} height={h} viewBox="0 0 18 12" className="gis-sym-svg" aria-hidden="true">
      <rect
        x="1"
        y="1"
        width="16"
        height="10"
        rx="1.2"
        fill={fill}
        fillOpacity={fillOpacity}
        stroke={stroke}
        strokeWidth="1.35"
      />
    </svg>
  );
};

export const Sidebar: React.FC<SidebarProps> = ({
  t,
  locale,displayCrs,onMapSettings,
  tab,
  kernelReady,
  workspaceName,
  scripts,
  activeScript,
  activeScriptContent = '',
  layers,
  activeLayerId,
  onOpenScript,
  onCreateScript,
  onDeleteScript,
  onOpenInExternalEditor,
  onRemoteLog,
  onOpenFolder,
  onImportVector, onImportToolLayer,
  onSelectLayer,
  onOpenSymbology,
  onToggleLayer,
  onZoomLayer,
  onExportLayer,
  onRemoveLayer,
  onReorderLayers,
  onRenameLayer,
  onDropCatalogItem,
  onOpenSpatialTool,
  onInsertSnippet,
  onCiteLibraryItem,
  onLibraryItemsChange,
  environments,
  jupyterPluginEnabled,
  rPluginEnabled,
  codeCompletionEnabled,
  externalAgents,
  onExternalAgentsUpdated,
  onOpenExternalAgent,
  onToggleJupyterPlugin,
  onToggleRPlugin,
  onToggleCodeCompletion,
  onOpenInterpreterPicker,
  onMcpMap,
  onOpenGeoAiModal,
  activeMechanismTopic,
  onSelectMechanismTopic,
  rWorkspace,
  rPlotHistory,
  rPlotIdx,
  onSetRPlotIdx,
  toolboxCatalog,
  toolboxLoading,
  workspaceCatalog,
  selectedToolId,
  dockedToolDraft,
  onSelectToolId,
  onRefreshToolbox,
  onToolboxCatalogUpdated,
  onPopOutTool,
  onToolRunComplete,
  onOpenCodeInEditor,
  onAskAgentUpgrade,
  onOpenQuickStats,
  onOpenAnalyticsWin,
}) => {
  const [dragLayerIdx, setDragLayerIdx] = useState<number | null>(null);
  const [overLayerIdx, setOverLayerIdx] = useState<number | null>(null);
  const [dropPosition, setDropPosition] = useState<'above' | 'below'>('above');
  const [catalogDropActive, setCatalogDropActive] = useState(false);
  const [mapFrameOpen, setMapFrameOpen] = useState(true);
  const [collapsedLegends, setCollapsedLegends] = useState<Record<string, boolean>>({});
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; layer: GeoLayer; idx: number } | null>(null);
  const [newFileMenuOpen, setNewFileMenuOpen] = useState(false);
  const [customFilePrompt, setCustomFilePrompt] = useState(false);
  const [customFileName, setCustomFileName] = useState('');
  const [coderSectionOpen, setCoderSectionOpen] = useState(true);
  const newFileAnchorRef = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!newFileMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (newFileAnchorRef.current && !newFileAnchorRef.current.contains(e.target as Node)) {
        setNewFileMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [newFileMenuOpen]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [ctxMenu]);
  if (tab === 'search') {
    return <SearchPanel t={t} scripts={scripts} onOpenScript={onOpenScript} />;
  }

  if (tab === 'remote') {
    return (
      <RemoteExplorerPanel
        locale={locale}
        activeScriptName={activeScript}
        activeScriptContent={activeScriptContent}
        onLogToOutput={onRemoteLog}
      />
    );
  }

  if (tab === 'library') {
    return (
      <LibraryPanel
        t={t}
        onCiteItem={onCiteLibraryItem}
        onItemsChange={onLibraryItemsChange}
      />
    );
  }

  if (tab === 'r_panel') {
    return (
      <RSidebarPanel
        t={t}
        environments={environments}
        rWorkspace={rWorkspace}
        rPlotHistory={rPlotHistory}
        rPlotIdx={rPlotIdx}
        scripts={scripts}
        onSetPlotIdx={onSetRPlotIdx}
        onOpenScript={onOpenScript}
        onCreateRScript={() => onCreateScript('.R')}
        onInsertCode={onInsertSnippet}
        onOpenInterpreterPicker={onOpenInterpreterPicker}
      />
    );
  }

  if (tab === 'mechanism') {
    const isZh = locale === 'zh';
    return (
      <aside className="sidebar">
        <div className="sidebar-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Atom size={13} color="var(--accent)" />
            <span>{isZh ? '生成式 3D 学习台' : 'Generative 3D Learning Studio'}</span>
          </span>
        </div>
        <div className="sidebar-content" style={{ padding: '10px 10px' }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.6 }}>
            {isZh
              ? '知识项目面板显示在学习台工作区左侧，用于新建项目和管理项目内的 3D 可视化。'
              : 'The knowledge-project panel is shown inside the Learning Studio workspace.'}
          </div>
        </div>
      </aside>
    );
  }

  if (tab === 'plugins') {
    const activeLayerObj = layers.find((l) => l.id === activeLayerId);
    return (
      <MarketplacePanel
        t={t}
        locale={locale}
        kernelReady={kernelReady}
        environments={environments}
        jupyterPluginEnabled={jupyterPluginEnabled}
        rPluginEnabled={rPluginEnabled}
        codeCompletionEnabled={codeCompletionEnabled}
        externalAgents={externalAgents}
        onExternalAgentsUpdated={onExternalAgentsUpdated}
        onOpenExternalAgent={onOpenExternalAgent}
        onToggleJupyterPlugin={onToggleJupyterPlugin}
        onToggleRPlugin={onToggleRPlugin}
        onToggleCodeCompletion={onToggleCodeCompletion}
        onOpenSampleNotebook={() => onOpenScript('04_gis_notebook.ipynb')}
        onCreateNotebook={() => onCreateScript('.ipynb')}
        onOpenSampleR={() => onOpenScript('05_r_spatial_analysis.R')}
        onCreateRScript={() => onCreateScript('.R')}
        onOpenInterpreterPicker={onOpenInterpreterPicker}
        onOpenDocument={onOpenScript} onMcpMap={onMcpMap}
        activeLayerName={activeLayerObj?.name || null}
      />
    );
  }

  if (tab === 'explorer') {
    const isZh = locale === 'zh';
    const coderFiles = scripts.filter((s) => Boolean(s.coderKind));
    const regularFiles = scripts.filter((s) => !s.coderKind);

    const fileBadge = (s: ScriptEntry): { text: string; color: string } => {
      if (s.coderKind === 'trae') return { text: 'TRAE', color: '#34D399' };
      if (s.coderKind === 'qoder') return { text: 'QODER', color: '#10B981' };
      if (s.coderKind === 'codex') return { text: 'CODEX', color: '#38BDF8' };
      if (s.coderKind === 'claude') return { text: 'CLAUDE', color: '#F97316' };
      if (s.coderKind === 'antigravity') return { text: 'AGY', color: '#A78BFA' };
      const low = s.name.toLowerCase();
      if (low.endsWith('.ipynb')) return { text: 'NB', color: '#F59E0B' };
      if (low.endsWith('.r')) return { text: 'R', color: '#60A5FA' };
      if (low.endsWith('.md')) return { text: 'MD', color: '#94A3B8' };
      if (low.endsWith('.ts') || low.endsWith('.tsx')) return { text: 'TS', color: '#3B82F6' };
      if (low.endsWith('.js') || low.endsWith('.jsx')) return { text: 'JS', color: '#FACC15' };
      if (low.endsWith('.html') || low.endsWith('.htm')) return { text: 'HTML', color: '#F97316' };
      if (low.endsWith('.css') || low.endsWith('.scss')) return { text: 'CSS', color: '#38BDF8' };
      if (low.endsWith('.cpp') || low.endsWith('.cc') || low.endsWith('.h') || low.endsWith('.hpp')) return { text: 'C++', color: '#A855F7' };
      if (low.endsWith('.c')) return { text: 'C', color: '#818CF8' };
      if (low.endsWith('.java')) return { text: 'JAVA', color: '#EF4444' };
      if (low.endsWith('.go')) return { text: 'GO', color: '#06B6D4' };
      if (low.endsWith('.rs')) return { text: 'RS', color: '#EA580C' };
      if (low.endsWith('.sh') || low.endsWith('.bash') || low.endsWith('.ps1')) return { text: 'SH', color: '#22C55E' };
      if (low.endsWith('.json')) return { text: 'JSON', color: '#EAB308' };
      if (low.endsWith('.yaml') || low.endsWith('.yml')) return { text: 'YAML', color: '#EC4899' };
      if (low.endsWith('.sql')) return { text: 'SQL', color: '#2DD4BF' };
      return { text: 'PY', color: 'var(--accent)' };
    };

    const triggerCreateTemplate = (relPath: string, tplId?: string) => {
      setNewFileMenuOpen(false);
      onCreateScript(relPath, tplId);
    };

    const submitCustomFile = (e: React.FormEvent) => {
      e.preventDefault();
      const cleaned = customFileName.trim();
      if (!cleaned) return;
      setCustomFilePrompt(false);
      setCustomFileName('');
      onCreateScript(cleaned);
    };

    const renderFileRow = (s: ScriptEntry) => {
      const b = fileBadge(s);
      return (
        <div
          key={s.name}
          className={`list-item ${activeScript === s.name ? 'active' : ''}`}
          onClick={() => onOpenScript(s.name)}
        >
          <span className="file-ext-badge" style={{ color: b.color, borderColor: b.color }}>
            {b.text}
          </span>
          <span className="list-item-label" title={s.name}>
            {s.name}
          </span>
          {scripts.length > 1 && (
            <button
              className="icon-btn list-item-action"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteScript(s.name);
              }}
              title={t.deleteScriptTitle}
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
      );
    };

    return (
      <aside className="sidebar">
        <div ref={newFileAnchorRef} className="sidebar-header" style={{ position: 'relative' }}>
          <span title={workspaceName}>{workspaceName || t.scriptsTitle}</span>
          <div style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
            <button
              className={`icon-btn ${newFileMenuOpen ? 'active' : ''}`}
              onClick={() => {
                setCustomFilePrompt(false);
                setNewFileMenuOpen((v) => !v);
              }}
              title={isZh ? '新建脚本 / Trae & Qoder 编码文件 / 任意多语言文件' : 'New File / Trae & Qoder Config'}
            >
              <Plus size={14} />
            </button>
            {jupyterPluginEnabled && (
              <button className="icon-btn" onClick={() => onCreateScript('.ipynb')} title={t.nbNewNotebook}>
                <span style={{ fontSize: 9.5, fontWeight: 700, color: '#F59E0B' }}>NB</span>
              </button>
            )}
            {rPluginEnabled && (
              <button className="icon-btn" onClick={() => onCreateScript('.R')} title={t.nbNewRScript}>
                <span style={{ fontSize: 10, fontWeight: 700, color: '#60A5FA' }}>R</span>
              </button>
            )}
            <button className="icon-btn" onClick={onOpenFolder} title={t.catalogOpenFolder}>
              <FolderOpen size={14} />
            </button>
          </div>

          {/* Categorized Smart-New File Popover (Scripts + Trae/Qoder/Codex/Claude + Custom Path) */}
          {newFileMenuOpen && (
            <div className="exp-new-menu">
              <div className="exp-new-group">{isZh ? '科研脚本' : 'Research Scripts'}</div>
              <button type="button" className="exp-new-item" onClick={() => triggerCreateTemplate('.py')}>
                <span className="exp-dot" style={{ background: '#3B82F6' }} />
                <span>Python 空间分析脚本 (.py)</span>
              </button>
              <button type="button" className="exp-new-item" onClick={() => triggerCreateTemplate('.ipynb')}>
                <span className="exp-dot" style={{ background: '#F59E0B' }} />
                <span>Jupyter Notebook (.ipynb)</span>
              </button>
              <button type="button" className="exp-new-item" onClick={() => triggerCreateTemplate('.R')}>
                <span className="exp-dot" style={{ background: '#60A5FA' }} />
                <span>R 空间统计脚本 (.R)</span>
              </button>

              <div className="exp-new-group">{isZh ? 'Trae / Qoder 编码器文件' : 'Trae / Qoder Coder Files'}</div>
              <button
                type="button"
                className="exp-new-item"
                onClick={() => triggerCreateTemplate('.trae/rules/project_rules.md', 'trae_rule')}
              >
                <span className="exp-pill trae">TRAE</span>
                <span>{isZh ? 'Trae 项目规则 (.trae/rules/project_rules.md)' : 'Trae Project Rules'}</span>
              </button>
              <button
                type="button"
                className="exp-new-item"
                onClick={() => triggerCreateTemplate(`.trae/skills/gis_skill_${Date.now() % 100}/SKILL.md`, 'trae_skill')}
              >
                <span className="exp-pill trae">TRAE</span>
                <span>{isZh ? 'Trae 技能文件 (.trae/skills/.../SKILL.md)' : 'Trae Skill File'}</span>
              </button>
              <button
                type="button"
                className="exp-new-item"
                onClick={() => triggerCreateTemplate('.qoder/rules/gis_rules.md', 'qoder_rule')}
              >
                <span className="exp-pill qoder">QODER</span>
                <span>{isZh ? 'Qoder 规则文件 (.qoder/rules/gis_rules.md)' : 'Qoder Rules'}</span>
              </button>
              <button
                type="button"
                className="exp-new-item"
                onClick={() => triggerCreateTemplate(`.qoder/quests/quest_${Date.now() % 100}.md`, 'qoder_quest')}
              >
                <span className="exp-pill qoder">QODER</span>
                <span>{isZh ? 'Qoder Quest 任务规范 (.qoder/quests/...)' : 'Qoder Quest Spec'}</span>
              </button>
              <button
                type="button"
                className="exp-new-item"
                onClick={() => triggerCreateTemplate(`.qoder/skills/qoder_gis_${Date.now() % 100}/SKILL.md`, 'qoder_skill')}
              >
                <span className="exp-pill qoder">QODER</span>
                <span>{isZh ? 'Qoder 技能文件 (.qoder/skills/.../SKILL.md)' : 'Qoder Skill'}</span>
              </button>
              <button
                type="button"
                className="exp-new-item"
                onClick={() => triggerCreateTemplate('AGENTS.md', 'agents_md')}
              >
                <span className="exp-pill codex">AGENTS</span>
                <span>{isZh ? 'Codex / 通用智能体指令 (AGENTS.md)' : 'AGENTS.md (Codex)'}</span>
              </button>
              <button
                type="button"
                className="exp-new-item"
                onClick={() => triggerCreateTemplate('CLAUDE.md', 'claude_md')}
              >
                <span className="exp-pill claude">CLAUDE</span>
                <span>{isZh ? 'Claude Code 项目说明 (CLAUDE.md)' : 'CLAUDE.md'}</span>
              </button>

              <div className="exp-new-group">{isZh ? '多语言代码文件' : 'Multi-Language Code'}</div>
              <div className="exp-lang-grid">
                {[
                  { ext: '.ts', lbl: 'TS', col: '#3B82F6' },
                  { ext: '.js', lbl: 'JS', col: '#EAB308' },
                  { ext: '.html', lbl: 'HTML', col: '#F97316' },
                  { ext: '.css', lbl: 'CSS', col: '#38BDF8' },
                  { ext: '.cpp', lbl: 'C++', col: '#A855F7' },
                  { ext: '.java', lbl: 'Java', col: '#EF4444' },
                  { ext: '.sh', lbl: 'Shell', col: '#22C55E' },
                  { ext: '.json', lbl: 'JSON', col: '#F59E0B' },
                  { ext: '.sql', lbl: 'SQL', col: '#2DD4BF' },
                  { ext: '.yaml', lbl: 'YAML', col: '#EC4899' },
                  { ext: '.go', lbl: 'Go', col: '#06B6D4' },
                  { ext: '.md', lbl: 'MD', col: '#94A3B8' },
                ].map((lg) => (
                  <button
                    key={lg.ext}
                    type="button"
                    className="exp-lang-btn"
                    style={{ borderColor: `${lg.col}55`, color: lg.col }}
                    onClick={() => triggerCreateTemplate(lg.ext)}
                    title={isZh ? `新建 ${lg.lbl} 文件 (${lg.ext})` : `New ${lg.lbl} file`}
                  >
                    {lg.lbl}
                  </button>
                ))}
              </div>

              <div className="exp-new-group">{isZh ? '自定义与外部联动' : 'Custom & External IDE'}</div>
              <button
                type="button"
                className="exp-new-item"
                onClick={() => {
                  setNewFileMenuOpen(false);
                  setCustomFilePrompt(true);
                }}
              >
                <Plus size={12} />
                <span>{isZh ? '新建任意路径/语言文件 (.ts/.yaml/.sql/.md)...' : 'Custom Path / File...'}</span>
              </button>
              {onOpenInExternalEditor && (
                <div className="exp-ext-row">
                  <button
                    type="button"
                    className="exp-ext-btn"
                    onClick={() => {
                      setNewFileMenuOpen(false);
                      onOpenInExternalEditor('trae');
                    }}
                  >
                    <ExternalLink size={11} />
                    <span>Trae 打开</span>
                  </button>
                  <button
                    type="button"
                    className="exp-ext-btn"
                    onClick={() => {
                      setNewFileMenuOpen(false);
                      onOpenInExternalEditor('qoder');
                    }}
                  >
                    <ExternalLink size={11} />
                    <span>Qoder 打开</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Always-Visible Trae / Qoder / Codex / Claude & Multi-Language Quick Creator Strip */}
        <div className="exp-coder-strip">
          <div className="exp-coder-strip-head">
            <span>{isZh ? 'AI 编码器 & 多语言文件' : 'AI Coder & Multi-Lang'}</span>
            {onOpenInExternalEditor && (
              <div className="exp-coder-ide-links">
                <button
                  type="button"
                  className="exp-ide-mini"
                  onClick={() => onOpenInExternalEditor('trae')}
                  title={isZh ? '用本地 Trae IDE 打开工作区' : 'Open in Trae'}
                >
                  <ExternalLink size={10} />
                  <span>Trae</span>
                </button>
                <button
                  type="button"
                  className="exp-ide-mini"
                  onClick={() => onOpenInExternalEditor('qoder')}
                  title={isZh ? '用本地 Qoder IDE 打开工作区' : 'Open in Qoder'}
                >
                  <ExternalLink size={10} />
                  <span>Qoder</span>
                </button>
              </div>
            )}
          </div>
          <div className="exp-coder-quick-grid">
            <button
              type="button"
              className="exp-quick-chip trae"
              onClick={() => triggerCreateTemplate('.trae/rules/project_rules.md', 'trae_rule')}
              title=".trae/rules/project_rules.md"
            >
              + Trae 规则
            </button>
            <button
              type="button"
              className="exp-quick-chip qoder"
              onClick={() => triggerCreateTemplate('.qoder/rules/gis_rules.md', 'qoder_rule')}
              title=".qoder/rules/gis_rules.md"
            >
              + Qoder 规则
            </button>
            <button
              type="button"
              className="exp-quick-chip qoder"
              onClick={() => triggerCreateTemplate(`.qoder/quests/quest_${Date.now() % 100}.md`, 'qoder_quest')}
              title=".qoder/quests/..."
            >
              + Qoder Quest
            </button>
            <button
              type="button"
              className="exp-quick-chip codex"
              onClick={() => triggerCreateTemplate('AGENTS.md', 'agents_md')}
              title="AGENTS.md (Codex)"
            >
              + AGENTS.md
            </button>
            <button
              type="button"
              className="exp-quick-chip claude"
              onClick={() => triggerCreateTemplate('CLAUDE.md', 'claude_md')}
              title="CLAUDE.md (Claude Code)"
            >
              + CLAUDE.md
            </button>
            <button
              type="button"
              className="exp-quick-chip multi"
              onClick={() => {
                setNewFileMenuOpen(false);
                setCustomFilePrompt((v) => !v);
              }}
              title={isZh ? '展开多语言一键新建 (TS/JS/HTML/C++/Java/Shell/JSON) 与自定义路径' : 'Multi-Language & Custom Path'}
            >
              + 多语言代码 ▾
            </button>
          </div>
          {/* Direct One-Click Multi-Language Code Bar (TS / JS / HTML / C++ / Java / Shell / JSON / SQL) */}
          <div className="exp-lang-strip">
            {[
              { ext: '.ts', lbl: 'TS', col: '#60A5FA' },
              { ext: '.js', lbl: 'JS', col: '#FACC15' },
              { ext: '.html', lbl: 'HTML', col: '#FB923C' },
              { ext: '.cpp', lbl: 'C++', col: '#C084FC' },
              { ext: '.java', lbl: 'Java', col: '#F87171' },
              { ext: '.sh', lbl: 'Shell', col: '#4ADE80' },
              { ext: '.json', lbl: 'JSON', col: '#FBBF24' },
              { ext: '.sql', lbl: 'SQL', col: '#2DD4BF' },
            ].map((lg) => (
              <button
                key={lg.ext}
                type="button"
                className="exp-lang-pill"
                style={{ color: lg.col, borderColor: `${lg.col}44` }}
                onClick={() => triggerCreateTemplate(lg.ext)}
                title={isZh ? `一键新建 ${lg.lbl} 代码文件 (${lg.ext})` : `New ${lg.lbl} (${lg.ext})`}
              >
                {lg.lbl}
              </button>
            ))}
          </div>
        </div>

        {/* Inline Custom File Path Creator */}
        {customFilePrompt && (
          <form className="exp-custom-form" onSubmit={submitCustomFile}>
            <input
              autoFocus
              className="exp-custom-input"
              placeholder={isZh ? '如 .trae/skills/demo/SKILL.md 或 src/app.ts' : 'e.g. .trae/rules/ml.md or src/app.ts'}
              value={customFileName}
              onChange={(e) => setCustomFileName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setCustomFilePrompt(false);
              }}
            />
            <button type="submit" className="exp-custom-ok">
              {isZh ? '创建' : 'Create'}
            </button>
          </form>
        )}

        <div className="sidebar-content">
          {/* Dedicated Collapsible AI Coder Config Section (Trae / Qoder / Codex / Claude) */}
          <div className="exp-coder-section">
            <button
              type="button"
              className="exp-section-head"
              onClick={() => setCoderSectionOpen((v) => !v)}
            >
              {coderSectionOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <span>{isZh ? `AI 编码器配置 (${coderFiles.length})` : `AI Coder Files (${coderFiles.length})`}</span>
            </button>
            {coderSectionOpen &&
              (coderFiles.length > 0 ? (
                coderFiles.map(renderFileRow)
              ) : (
                <div className="exp-coder-empty">
                  {isZh ? '点击上方标签即可一键创建 Trae / Qoder / AGENTS / CLAUDE 规则文件' : 'Click buttons above to create coder files'}
                </div>
              ))}
          </div>

          {regularFiles.length === 0 && coderFiles.length === 0 ? (
            <div className="empty-state">{t.scriptsEmpty}</div>
          ) : (
            regularFiles.map(renderFileRow)
          )}
        </div>
      </aside>
    );
  }

  if (tab === 'layers') {
    const isZh = locale === 'zh';
    const typeLabel = (layer: GeoLayer) => {
      if (layer.layerType === 'raster') return t.typeRaster;
      if (layer.geomType === 'polygon') return t.typePolygon;
      if (layer.geomType === 'line') return t.typeLine;
      if (layer.geomType === 'point') return t.typePoint;
      return t.typeMixed;
    };

    const selectedIdx = layers.findIndex((l) => l.id === activeLayerId);
    const selectedLayer = selectedIdx >= 0 ? layers[selectedIdx] : null;
    const allCollapsed = layers.length > 0 && layers.every((l) => collapsedLegends[l.id]);


    const toggleAllLegends = () => {
      if (allCollapsed) {
        setCollapsedLegends({});
      } else {
        const next: Record<string, boolean> = {};
        for (const l of layers) next[l.id] = true;
        setCollapsedLegends(next);
      }
    };

    const openContextMenu = (e: React.MouseEvent, layer: GeoLayer, idx: number) => {
      e.preventDefault();
      e.stopPropagation();
      onSelectLayer(layer.id);
      const menuW = 178;
      const menuH = 340;
      const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
      const y = Math.max(6,Math.min(e.clientY, window.innerHeight - menuH - 8));
      setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), layer, idx });
    };

    return (
      <aside className="sidebar">
        <div className="sidebar-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Layers size={13} />
            <span>
              {t.layersTitle} ({layers.length})
            </span>
          </span>
          <button className="icon-btn" onClick={onImportVector} title={t.importTooltip}>
            <Plus size={14} />
          </button>
        </div>

        {/* Native Desktop GIS TOC Micro-Toolbar (ArcGIS Pro / QGIS Style) */}
        <div className="gis-toc-toolbar">
          <button className="gis-toc-tb-btn" onClick={onImportVector} title={t.importTooltip}>
            <FolderOpen size={13} />
          </button>
          <span className="gis-toc-tb-sep" />
          <button
            className="gis-toc-tb-btn"
            disabled={!selectedLayer || selectedIdx <= 0}
            onClick={() => selectedLayer && onReorderLayers(selectedIdx, selectedIdx - 1)}
            title={t.layerMoveUp}
          >
            <ArrowUp size={13} />
          </button>
          <button
            className="gis-toc-tb-btn"
            disabled={!selectedLayer || selectedIdx >= layers.length - 1}
            onClick={() => selectedLayer && onReorderLayers(selectedIdx, selectedIdx + 1)}
            title={t.layerMoveDown}
          >
            <ArrowDown size={13} />
          </button>
          <span className="gis-toc-tb-sep" />
          <button
            className="gis-toc-tb-btn"
            disabled={!selectedLayer}
            onClick={() => selectedLayer && onZoomLayer(selectedLayer)}
            title={t.zoomExtent}
          >
            <Crosshair size={13} />
          </button>
          <button
            className="gis-toc-tb-btn"
            disabled={!selectedLayer}
            onClick={() => selectedLayer && onOpenSymbology(selectedLayer.id)}
            title={t.openSymbology}
          >
            <Palette size={13} />
          </button>
          <button
            className="gis-toc-tb-btn"
            disabled={!selectedLayer || selectedLayer.layerType === 'raster'}
            onClick={() => selectedLayer && onSelectLayer(selectedLayer.id)}
            title={t.openAttributes}
          >
            <Table2 size={13} />
          </button>
          <button
            className="gis-toc-tb-btn"
            disabled={!selectedLayer || selectedLayer.layerType === 'tile'}
            onClick={() => selectedLayer && onOpenQuickStats(selectedLayer.id)}
            title={isZh ? '打开图层快速统计小窗（直方图/箱线图/分类占比）' : 'Quick Layer Statistics'}
          >
            <BarChart3 size={13} color="#38BDF8" />
          </button>
          <button
            className="gis-toc-tb-btn danger"
            disabled={!selectedLayer}
            onClick={() => selectedLayer && onRemoveLayer(selectedLayer.id)}
            title={t.removeLayer}
          >
            <Trash2 size={13} />
          </button>
          <div style={{ flex: 1 }} />
          <button
            className="gis-toc-tb-btn"
            disabled={layers.length === 0}
            onClick={toggleAllLegends}
            title={
              allCollapsed
                ? isZh
                  ? '展开所有图层图例'
                  : 'Expand all legends'
                : isZh
                ? '折叠所有图层图例'
                : 'Collapse all legends'
            }
          >
            {allCollapsed ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
          </button>
        </div>

        {/* Native GIS Table of Contents Tree */}
        <div
          className={`gis-toc-tree ${catalogDropActive ? 'drop-active' : ''}`}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(CATALOG_DRAG_MIME)) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              setCatalogDropActive(true);
            }
          }}
          onDragLeave={() => setCatalogDropActive(false)}
          onDrop={(e) => {
            const raw = e.dataTransfer.getData(CATALOG_DRAG_MIME);
            setCatalogDropActive(false);
            if (raw) {
              e.preventDefault();
              try {
                const parsed = JSON.parse(raw);
                if (parsed?.path) onDropCatalogItem(parsed);
              } catch {}
            }
          }}
        >
          {catalogDropActive && <div className="catalog-drop-banner">{t.catalogDropHere}</div>}

          {/* Data Frame Root Node (ArcGIS Pro Contents / ArcMap Data Frame) */}
          <div
            className="gis-toc-root"
            onClick={() => setMapFrameOpen((v) => !v)}
            title={isZh ? '数据框（右键图层可打开快捷操作菜单，拖拽调整叠置顺序）' : 'Map Data Frame'}
          >
            <span className="gis-toc-chevron">
              {mapFrameOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </span>
            <MapIcon size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
            <span className="gis-toc-root-title">{isZh ? '地图' : 'Map'}</span>
            <button type="button" className="gis-toc-root-crs" title={isZh?'地图属性 · 设置整张地图的显示坐标系':'Map properties'} onClick={e=>{e.stopPropagation();onMapSettings()}}>{displayCrs} ▾</button>
          </div>

          {mapFrameOpen && (
            <div className="gis-toc-children">
              {layers.length === 0 ? (
                <div className="gis-toc-empty">{t.layersEmpty}</div>
              ) : (
                layers.map((layer, idx) => {
                  const isRaster = layer.layerType === 'raster';
                  const isSelected = activeLayerId === layer.id;
                  const legendOpen = !collapsedLegends[layer.id];
                  const grad = !isRaster && layer.style.mode === 'graduated' ? computeGraduatedBreaks(layer) : null;
                  const uniq = !isRaster && layer.style.mode === 'unique' ? computeUniqueBreaks(layer) : null;
                  const isDragOver = overLayerIdx === idx && dragLayerIdx !== null && dragLayerIdx !== idx;

                  return (
                    <div
                      key={layer.id}
                      className={`gis-toc-node ${isDragOver ? `drop-${dropPosition}` : ''}`}
                      onDragOver={(e) => {
                        if (dragLayerIdx !== null && dragLayerIdx !== idx) {
                          e.preventDefault();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setDropPosition(e.clientY - rect.top > rect.height / 2 ? 'below' : 'above');
                          setOverLayerIdx(idx);
                        }
                      }}
                      onDrop={(e) => {
                        if (dragLayerIdx !== null && dragLayerIdx !== idx) {
                          e.preventDefault();
                          e.stopPropagation();
                          onReorderLayers(dragLayerIdx, idx);
                        }
                        setDragLayerIdx(null);
                        setOverLayerIdx(null);
                      }}
                    >
                      {/* Primary Layer Row */}
                      <div
                        draggable
                        onDragStart={(e) => {
                          setDragLayerIdx(idx);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/gis-layer-idx', String(idx));
                        }}
                        onDragEnd={() => {
                          setDragLayerIdx(null);
                          setOverLayerIdx(null);
                        }}
                        className={`gis-toc-row ${isSelected ? 'selected' : ''} ${!layer.visible ? 'dimmed' : ''}`}
                        onClick={() => onSelectLayer(layer.id)}
                        onContextMenu={(e) => openContextMenu(e, layer, idx)}
                      >
                        <button
                          className="gis-toc-chevron"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCollapsedLegends((prev) => ({ ...prev, [layer.id]: !prev[layer.id] }));
                          }}
                          title={legendOpen ? (isZh ? '折叠图例' : 'Collapse legend') : isZh ? '展开图例' : 'Expand legend'}
                        >
                          {legendOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                        </button>

                        {/* Authentic Desktop GIS Visibility Checkbox */}
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={layer.visible}
                          className={`gis-toc-check ${layer.visible ? 'checked' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleLayer(layer.id);
                          }}
                          title={layer.visible ? t.hideLayer : t.showLayer}
                        >
                          {layer.visible && <Check size={9} strokeWidth={3} />}
                        </button>

                        {/* Geometry-accurate Symbol Icon (Click -> Symbology) */}
                        <button
                          className="gis-toc-sym-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenSymbology(layer.id);
                          }}
                          title={t.openSymbology}
                        >
                          <GisSymbolPatch layer={layer} compact />
                        </button>

                        <span
                          className="gis-toc-name"
                          title={`${layer.name} · ${layer.featureCount.toLocaleString()} ${isRaster ? t.unitPx : t.unitFeat} · ${layer.spatialReference?.code||layer.crs} ${layer.spatialReference?.name||''} ${layer.spatialReference?.warnings?.join(' ')||''}`}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            const next = window.prompt(t.layerRename, layer.name);
                            if (next && next.trim()) onRenameLayer(layer.id, next.trim());
                          }}
                        >
                          {layer.name}
                        </span>

                        {Boolean(layer.style.extrudeField) && (
                          <span className="gis-toc-3d-badge" title="3D">
                            3D
                          </span>
                        )}

                        <span className="gis-toc-count">{layer.featureCount.toLocaleString()}</span>

                        <button
                          className="gis-toc-more"
                          onClick={(e) => openContextMenu(e, layer, idx)}
                          title={isZh ? '图层操作菜单（或右键单击）' : 'Layer actions (or right-click)'}
                        >
                          <MoreHorizontal size={13} />
                        </button>
                      </div>

                      {/* Collapsible Inline Legend Tree (ArcGIS Pro / QGIS Signature) */}
                      {legendOpen && (
                        <div className="gis-toc-legend">
                          {isRaster ? (
                            layer.raster?.stats?.renderMode === 'categorical' ? (
                              <div className="gis-toc-legend-classes" style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                {(layer.raster.stats.legend || []).map((st) => (
                                  <div key={String(st.value)} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5 }}>
                                    <span style={{ width: 11, height: 11, borderRadius: 2, background: st.color, border: '1px solid rgba(255,255,255,0.2)', flexShrink: 0 }} />
                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{st.label || `Class ${st.value}`}</span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div
                                className="gis-toc-legend-raster"
                                onClick={() => onOpenSymbology(layer.id)}
                                title={t.openSymbology}
                              >
                                <div
                                  className="gis-toc-ramp-bar"
                                  style={{ background: getLayerSwatchBackground(layer) }}
                                />
                                <div className="gis-toc-ramp-labels">
                                  <span>
                                    {layer.raster?.stats.renderMode === 'rgb'
                                      ? layer.raster.stats.cmap
                                      : layer.raster?.stats.min !== undefined
                                      ? Number(layer.raster.stats.min).toFixed(2)
                                      : isZh
                                      ? '低'
                                      : 'Low'}
                                  </span>
                                  <span>
                                    {layer.raster?.stats.renderMode === 'rgb'
                                      ? `${layer.raster.stats.bandCount || 3} Bands`
                                      : layer.style.ramp || 'Viridis'}
                                  </span>
                                  <span>
                                    {layer.raster?.stats.renderMode === 'rgb'
                                      ? ''
                                      : layer.raster?.stats.max !== undefined
                                      ? Number(layer.raster.stats.max).toFixed(2)
                                      : isZh
                                      ? '高'
                                      : 'High'}
                                  </span>
                                </div>
                              </div>
                            )
                          ) : grad && grad.breaks.length > 0 ? (
                            <div className="gis-toc-legend-grad">
                              <div className="gis-toc-legend-field">{layer.style.field}</div>
                              {grad.breaks.map((b, bi) => (
                                <div
                                  key={bi}
                                  className="gis-toc-legend-item"
                                  onClick={() => onOpenSymbology(layer.id)}
                                  title={t.openSymbology}
                                >
                                  <GisSymbolPatch layer={layer} colorOverride={b.color} />
                                  <span className="gis-toc-legend-text">
                                    {b.min} – {b.max}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : uniq && uniq.breaks.length > 0 ? (
                            <div className="gis-toc-legend-grad">
                              <div className="gis-toc-legend-field">{layer.style.field} · 唯一值</div>
                              {uniq.breaks.slice(0, 24).map((b) => (
                                <div
                                  key={b.value}
                                  className="gis-toc-legend-item"
                                  onClick={() => onOpenSymbology(layer.id)}
                                  title={t.openSymbology}
                                >
                                  <GisSymbolPatch layer={layer} colorOverride={b.color} />
                                  <span className="gis-toc-legend-text">
                                    {b.label} ({b.count})
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div
                              className="gis-toc-legend-item"
                              onClick={() => onOpenSymbology(layer.id)}
                              title={t.openSymbology}
                            >
                              <GisSymbolPatch layer={layer} />
                              <span className="gis-toc-legend-text">
                                {typeLabel(layer)}
                                {layer.style.extrudeField
                                  ? ` · 3D ${layer.style.extrudeField}`
                                  : ` · ${Math.round((layer.style.opacity ?? 0.5) * 100)}%`}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Authentic Native GIS Right-Click Context Menu */}
        {ctxMenu && (
          <div
            className="gis-toc-ctx"
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="gis-toc-ctx-item"
              onClick={() => {
                onZoomLayer(ctxMenu.layer);
                setCtxMenu(null);
              }}
            >
              <Crosshair size={12} />
              <span>{t.zoomExtent}</span>
            </button>
            {ctxMenu.layer.layerType !== 'raster' && (
              <button
                className="gis-toc-ctx-item"
                onClick={() => {
                  onSelectLayer(ctxMenu.layer.id);
                  setCtxMenu(null);
                }}
              >
                <Table2 size={12} />
                <span>{t.openAttributes}</span>
              </button>
            )}
            <button
              className="gis-toc-ctx-item"
              onClick={() => {
                onOpenSymbology(ctxMenu.layer.id);
                setCtxMenu(null);
              }}
            >
              <Palette size={12} />
              <span>{t.openSymbology}</span>
            </button>
            {ctxMenu.layer.layerType !== 'tile' && (
              <button
                className="gis-toc-ctx-item"
                onClick={() => {
                  onOpenQuickStats(ctxMenu.layer.id);
                  setCtxMenu(null);
                }}
              >
                <BarChart3 size={12} color="#38BDF8" />
                <span>{isZh ? '图层快速统计小窗...' : 'Quick Layer Stats...'}</span>
              </button>
            )}
            <div className="gis-toc-ctx-sep" />
            <button
              className="gis-toc-ctx-item"
              disabled={ctxMenu.idx === 0}
              onClick={() => {
                onReorderLayers(ctxMenu.idx, ctxMenu.idx - 1);
                setCtxMenu(null);
              }}
            >
              <ArrowUp size={12} />
              <span>{t.layerMoveUp}</span>
            </button>
            <button
              className="gis-toc-ctx-item"
              disabled={ctxMenu.idx >= layers.length - 1}
              onClick={() => {
                onReorderLayers(ctxMenu.idx, ctxMenu.idx + 1);
                setCtxMenu(null);
              }}
            >
              <ArrowDown size={12} />
              <span>{t.layerMoveDown}</span>
            </button>
            <div className="gis-toc-ctx-sep" />
            <button
              className="gis-toc-ctx-item"
              onClick={() => {
                const target = ctxMenu.layer;
                setCtxMenu(null);
                const next = window.prompt(t.layerRename, target.name);
                if (next && next.trim()) onRenameLayer(target.id, next.trim());
              }}
            >
              <Pencil size={12} />
              <span>{t.layerRename}</span>
            </button>
            {ctxMenu.layer.layerType !== 'raster' && (
              <button
                className="gis-toc-ctx-item"
                onClick={() => {
                  onExportLayer(ctxMenu.layer.id, 'geojson');
                  setCtxMenu(null);
                }}
              >
                <Download size={12} />
                <span>{t.exportGeoJson}</span>
              </button>
            )}
            <div className="gis-toc-ctx-sep" />
            <button
              className="gis-toc-ctx-item danger"
              onClick={() => {
                onRemoveLayer(ctxMenu.layer.id);
                setCtxMenu(null);
              }}
            >
              <Trash2 size={12} />
              <span>{t.removeLayer}</span>
            </button>
          </div>
        )}
      </aside>
    );
  }

  // Plan-A Upgradable 5-Category Spatial, RS & Data Analytics (GeoAI) Toolbox
  void onOpenSpatialTool;
  void onOpenGeoAiModal;
  return (
    <ToolboxPanel activeLayerId={activeLayerId} onImportToolLayer={onImportToolLayer}
      locale={locale}
      toolboxCatalog={toolboxCatalog}
      loading={toolboxLoading}
      layers={layers}
      workspaceCatalog={workspaceCatalog}
      selectedToolId={selectedToolId}
      dockedDraft={dockedToolDraft}
      onSelectToolId={onSelectToolId}
      onRefreshCatalog={onRefreshToolbox}
      onCatalogUpdated={onToolboxCatalogUpdated}
      onPopOutTool={onPopOutTool}
      onToolRunComplete={onToolRunComplete}
      onOpenCodeInEditor={onOpenCodeInEditor}
      onAskAgentUpgrade={onAskAgentUpgrade}
      onOpenQuickStats={() => onOpenQuickStats(activeLayerId || undefined)}
      onOpenAnalyticsWin={onOpenAnalyticsWin}
    />
  );
};
