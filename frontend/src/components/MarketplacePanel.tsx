import {McpHistory,McpWorkbench} from './McpWorkbench';
import {importOfficeCopy} from '../api';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  BookOpen,
  Bot,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Cpu,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  LogIn,
  PackageOpen,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Store,
  Trash2,
} from 'lucide-react';
import {
  exportOfficeReportApi,
  getAgentSettings,
  getSkillLibraryCatalog,
  installSkillLibraryPack,
  kernelCommand,
  listNativeMcps, listExternalAgentPlugins,
  saveAgentSettings,
  saveExternalAgentPluginConfig,
  toggleNativeMcp,
  triggerBase64Download,
  type SkillPackItem,
} from '../api';
import type { I18nStrings, UiLocale } from '../i18n';
import { AgentBrandIcon } from './AgentBrandIcon';
import type {
  ExternalAgentPlugin,
  LocalEnvironments,
  McpServerConfig,
  McpServerStatus,
  NativeMcpItem,
  SkillEntry,
} from '../types';

interface MarketplacePanelProps {
  t: I18nStrings;
  locale: UiLocale;
  kernelReady: boolean;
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
  onOpenSampleNotebook: () => void;
  onCreateNotebook: () => void;
  onOpenSampleR: () => void;
  onCreateRScript: () => void;
  onOpenInterpreterPicker: () => void;
  onOpenDocument:(name:string)=>void;
  onMcpMap:(layer:import('../types').GeoLayer)=>void;

  activeLayerName?: string | null;
}

type MktCat = 'agents' | 'skills' | 'mcp' | 'office';

export const MarketplacePanel: React.FC<MarketplacePanelProps> = ({
  t,
  locale,
  kernelReady,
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
  onOpenSampleNotebook,
  onCreateNotebook,
  onOpenSampleR,
  onCreateRScript,
  onOpenInterpreterPicker,
  onOpenDocument,onMcpMap,
  activeLayerName,
}) => {
  const isZh = locale === 'zh';
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<MktCat>('agents');
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [servers, setServers] = useState<McpServerStatus[]>([]);
  const [nativeMcps, setNativeMcps] = useState<NativeMcpItem[]>([]);
  const [skillPacks, setSkillPacks] = useState<SkillPackItem[]>([]);
  const [expandedPacks, setExpandedPacks] = useState<Record<string, boolean>>({});
  const [installingPack, setInstallingPack] = useState<string | null>(null);
  const [installingSkill, setInstallingSkill] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Install Skill / Add MCP inline forms
  const [showSkillForm, setShowSkillForm] = useState(false);
  const [skillSource, setSkillSource] = useState('');
  const [skillSubdir, setSkillSubdir] = useState('');
  const [showMcpForm, setShowMcpForm] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpType, setMcpType] = useState<'stdio' | 'http'>('stdio');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const updates = [
        listNativeMcps().then(setNativeMcps),
        listExternalAgentPlugins().then(onExternalAgentsUpdated),
        getSkillLibraryCatalog().then(r=>setSkillPacks(r.packs || [])),
      ];
      if (kernelReady) updates.push(
        kernelCommand<{ skills?: SkillEntry[] }>('list_skills').then(r=>setSkills(r.result?.skills || [])),
        kernelCommand<{ servers?: McpServerStatus[] }>('list_mcp').then(r=>setServers(r.result?.servers || [])),
      );
      const failed = (await Promise.allSettled(updates)).find(r=>r.status==='rejected');
      if(failed?.status==='rejected') setError((isZh?'部分插件未能加载，已保留现有列表。点击刷新重试。':'Some plugins failed to load. Refresh to retry. ') + String(failed.reason));
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [kernelReady]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const toggleExternalAgent = async (plugin: ExternalAgentPlugin) => {
    setLoading(true);
    setNotice(null);
    try {
      const next = await saveExternalAgentPluginConfig({ id: plugin.id, enabled: !plugin.enabled });
      onExternalAgentsUpdated(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleLoginAgent = async (plugin: ExternalAgentPlugin) => {
    setNotice(null);
    try {
      if (!plugin.enabled) {
        const next = await saveExternalAgentPluginConfig({ id: plugin.id, enabled: true });
        onExternalAgentsUpdated(next);
      }
      onOpenExternalAgent(plugin.id);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleToggleNativeMcp = async (item: NativeMcpItem) => {
    setLoading(true);
    setError(null);
    try {
      const updated = await toggleNativeMcp(item.id, !item.enabled);
      setNativeMcps(updated);
      await loadAll();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const toggleSkill = async (sk: SkillEntry) => {
    setLoading(true);
    try {
      await kernelCommand('set_skill_enabled', { name: sk.name, enabled: !sk.enabled });
      await loadAll();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const installSkill = async () => {
    if (!skillSource.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const payload: Record<string, string> = { source: skillSource.trim() };
      if (skillSubdir.trim()) payload.subdirectory = skillSubdir.trim();
      await kernelCommand('install_skill', { skill: payload }, 240000);
      setSkillSource('');
      setSkillSubdir('');
      setShowSkillForm(false);
      await loadAll();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const addMcpServer = async () => {
    const name = mcpName.trim();
    if (!name) return;
    setLoading(true);
    setError(null);
    try {
      const serverConfig: McpServerConfig =
        mcpType === 'stdio'
          ? {
              name,
              type: 'stdio',
              command: mcpCommand.trim() || 'node',
              args: mcpArgs
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
              enabled: true,
            }
          : { name, type: 'http', url: mcpUrl.trim(), enabled: true };
      await kernelCommand('configure_mcp', { server: serverConfig }, 120000);
      const settings = await getAgentSettings();
      const next = [...(settings.mcpServers || []).filter((s) => s.name !== name), serverConfig];
      await saveAgentSettings({ mcpServers: next });
      setMcpName('');
      setMcpArgs('');
      setMcpUrl('');
      setShowMcpForm(false);
      await loadAll();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const toggleMcp = async (srv: McpServerStatus) => {
    setLoading(true);
    try {
      const nextEnabled = srv.status !== 'connected';
      await kernelCommand('set_mcp_enabled', { name: srv.name, enabled: nextEnabled });
      await loadAll();
    } finally {
      setLoading(false);
    }
  };

  const removeMcp = async (name: string) => {
    setLoading(true);
    try {
      await kernelCommand('remove_mcp', { name });
      const settings = await getAgentSettings();
      await saveAgentSettings({ mcpServers: (settings.mcpServers || []).filter((s) => s.name !== name) });
      await loadAll();
    } finally {
      setLoading(false);
    }
  };

  const installFromLibrary = async (pack: SkillPackItem, skillNames?: string[]) => {
    if (!kernelReady) return;
    const single = skillNames && skillNames.length === 1 ? skillNames[0] : null;
    if (single) setInstallingSkill(`${pack.id}:${single}`);
    else setInstallingPack(pack.id);
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await installSkillLibraryPack(pack.id, skillNames);
      const parts: string[] = [];
      if (res.installed.length) parts.push(`${isZh ? '已安装' : 'Installed'} ${res.installed.length}`);
      if (res.skipped.length) parts.push(`${isZh ? '已存在' : 'Skipped'} ${res.skipped.length}`);
      if (res.failed.length) parts.push(`${isZh ? '失败' : 'Failed'} ${res.failed.length}`);
      setNotice(
        isZh
          ? `【${pack.titleZh}】${parts.join(' · ')}，智能体现已可调用这些技能。`
          : `[${pack.titleEn}] ${parts.join(' · ')}. Agents can now use these skills.`
      );
      if (res.failed.length) setError(res.failed.map((f) => `${f.name}: ${f.error}`).join(' | '));
      await loadAll();
    } catch (e) {
      setError(String(e));
    } finally {
      setInstallingPack(null);
      setInstallingSkill(null);
      setLoading(false);
    }
  };

  const handleExportOffice = async (format: 'docx' | 'xlsx') => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await exportOfficeReportApi({
        format,
        layerName: activeLayerName || undefined,
        title: isZh ? 'GIS 与遥感空间分析报告' : 'GIS & Remote Sensing Analysis Report',
      });
      triggerBase64Download(res.filename, res.mime, res.contentBase64);
      setNotice(isZh ? `已导出 ${res.filename}` : `Exported ${res.filename}`);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const q = query.trim().toLowerCase();

  // Core IDE Extensions placed under 智能体插件
  const coreAgentExtensions = useMemo(
    () => [
      {
        id: 'ext-completion',
        icon: <Code2 size={16} color="#06B6D4" />,
        title: t.pluginCompletionTitle,
        publisher: t.mktPubCore,
        version: 'v1.0.0',
        desc: t.pluginCompletionDesc,
        enabled: codeCompletionEnabled,
        badge: 'Python · R',
        onToggle: onToggleCodeCompletion,
        onOpen: null as (() => void) | null,
        onSecondary: null as (() => void) | null,
        secondaryLabel: '',
      },
      {
        id: 'ext-jupyter',
        icon: <BookOpen size={16} color="#F59E0B" />,
        title: t.pluginJupyterTitle,
        publisher: t.mktPubJupyter,
        version: 'v1.2.0',
        desc: t.pluginJupyterDesc,
        enabled: jupyterPluginEnabled,
        badge: environments ? t.mktKernelsCount(environments.jupyterKernels.length) : 'Jupyter',
        onToggle: onToggleJupyterPlugin,
        onOpen: onOpenSampleNotebook,
        onSecondary: onCreateNotebook,
        secondaryLabel: '+ .ipynb',
      },
      {
        id: 'ext-r',
        icon: <FileCode2 size={16} color="#3B82F6" />,
        title: t.pluginRTitle,
        publisher: t.mktPubR,
        version: 'v1.2.0',
        desc: t.pluginRDesc,
        enabled: rPluginEnabled,
        badge: environments?.rEnvironments[0] ? `R ${environments.rEnvironments[0].version}` : 'Rscript',
        onToggle: onToggleRPlugin,
        onOpen: onOpenSampleR,
        onSecondary: onCreateRScript,
        secondaryLabel: '+ .R',
      },
      {
        id: 'ext-py-env',
        icon: <Cpu size={16} color="#10B981" />,
        title: t.mktPythonMgrTitle,
        publisher: t.mktPubCore,
        version: 'v1.0.0',
        desc: t.mktPythonMgrDesc,
        enabled: true,
        badge: environments ? t.mktEnvsCount(environments.pythonEnvironments.length) : 'Python',
        onToggle: null as (() => void) | null,
        onOpen: onOpenInterpreterPicker,
        onSecondary: null as (() => void) | null,
        secondaryLabel: '',
      },
    ],
    [
      codeCompletionEnabled,
      environments,
      jupyterPluginEnabled,
      onCreateNotebook,
      onCreateRScript,
      onOpenInterpreterPicker,
      onOpenSampleNotebook,
      onOpenSampleR,
      onToggleCodeCompletion,
      onToggleJupyterPlugin,
      onToggleRPlugin,
      rPluginEnabled,
      t,
    ]
  );

  const filePicker=React.useRef<HTMLInputElement>(null);
  const officePlugins = [
    {id:'docx', icon:<FileText size={16}/>, title:isZh?'Word 空间分析报告':'Word analysis report', desc:isZh?'使用当前图层生成 Word 报告。':'Export layer analysis to DOCX.', run:()=>void handleExportOffice('docx')},
    {id:'xlsx', icon:<FileSpreadsheet size={16}/>, title:isZh?'Excel 数据报表':'Excel tables', desc:isZh?'导出图层属性表和描述统计。':'Export attributes and summary statistics.', run:()=>void handleExportOffice('xlsx')},
  ].filter(c=>!q || [c.title,c.desc,c.id].join(' ').toLowerCase().includes(q));
  const visibleExternalAgents = externalAgents.filter(
    (p) => !q || p.name.toLowerCase().includes(q) || p.vendor.toLowerCase().includes(q) || p.descZh.toLowerCase().includes(q)
  );
  const visibleCoreExts = coreAgentExtensions.filter(
    (c) => !q || c.title.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q)
  );
  const visibleSkills = skills.filter(
    (s) => !q || s.name.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q)
  );
  const visibleSkillPacks = skillPacks.filter(
    (p) =>
      !q ||
      p.titleZh.toLowerCase().includes(q) ||
      p.titleEn.toLowerCase().includes(q) ||
      p.descZh.toLowerCase().includes(q) ||
      p.tags.some((tag) => tag.toLowerCase().includes(q)) ||
      p.skills.some((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
  );
  const visibleNativeMcps = nativeMcps.filter(
    (m) => !q || m.name.toLowerCase().includes(q) || m.descZh.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
  );
  const nativeIds = new Set(nativeMcps.map((m) => m.id));
  const visibleCustomServers = servers.filter((s) => !nativeIds.has(s.name) && (!q || s.name.toLowerCase().includes(q)));
  const catTabs: Array<[MktCat, string]> = [
    ['agents', isZh ? '智能体插件' : 'Agents'],
    ['skills', 'Skill'],
    ['mcp', 'MCP'],
    ['office', isZh ? '办公插件' : 'Office'],
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Store size={13} />
          <span>{t.dockMarketplace}</span>
        </span>
        <div style={{ display: 'flex', gap: 2 }}>
          <button className="icon-btn" onClick={() => void loadAll()} disabled={loading} title={t.pluginsRefresh}>
            <RefreshCw size={12} className={loading ? 'spin' : ''} />
          </button>
          {(category === 'skills' || category === 'mcp') && (
            <button
              className="icon-btn"
              disabled={!kernelReady}
              onClick={() => {
                if (category === 'mcp') setShowMcpForm((v) => !v);
                else setShowSkillForm((v) => !v);
              }}
              title={category === 'mcp' ? t.pluginsAddMcp : t.pluginsInstallSkill}
            >
              <Plus size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Search + 4 Exact Marketplace Categories */}
      <div className="mkt-top">
        <div className="sidebar-search">
          <Search size={12} color="var(--text-muted)" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.mktSearchPlaceholder} />
        </div>

        <div className="mkt-cats">
          {catTabs.map(([id, label]) => (
            <button
              key={id}
              className={`mkt-cat-chip ${category === id ? 'active' : ''}`}
              onClick={() => setCategory(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mkt-list">
        {error && <div className="inline-error">{error}</div>}
        {notice && <div className="popover-note" style={{ marginBottom: 6 }}>{notice}</div>}

        {/* Category 1: 智能体插件 (8 External VS Code–style Agents + Core IDE Plugins) */}
        {category === 'agents' && (
          <>
            <div className="interp-section-label" style={{ paddingLeft: 2 }}>
              <Bot size={11} style={{ verticalAlign: '-1.5px', marginRight: 4 }} />
              {isZh ? `第三方智能体扩展 (${visibleExternalAgents.length})` : `External Agent Extensions (${visibleExternalAgents.length})`}
            </div>
            {visibleExternalAgents.map((p) => (
              <div key={p.id} className="mkt-card">
                <div
                  className="mkt-card-icon"
                  style={{
                    background: `${p.color}18`,
                    borderColor: `${p.color}48`,
                    color: p.color,
                  }}
                >
                  <AgentBrandIcon id={p.id} size={20} />
                </div>
                <div className="mkt-card-body">
                  <div className="mkt-card-head">
                    <span className="mkt-card-title">{p.name}</span>
                    <span className={`interp-badge ${p.signedIn ? 'kind-conda' : 'kind-default'}`}>
                      {p.signedIn
                        ? p.quota?.planType
                          ? `已登录 · ${p.quota.planType.toUpperCase()}`
                          : isZh
                          ? '已登录'
                          : 'Signed In'
                        : isZh
                        ? '未登录'
                        : 'Sign In'}
                    </span>
                  </div>
                  <div className="mkt-publisher">
                    <BadgeCheck size={11} color={p.color} />
                    <span>{p.vendor}</span>
                    {p.cliDetected && (
                      <span className="interp-badge kind-jup" style={{ marginLeft: 4 }}>
                        {isZh ? '本机已就绪' : 'Detected'}
                      </span>
                    )}
                  </div>
                  <div className="mkt-desc">{isZh ? p.descZh : p.descEn}</div>
                  <div className="mkt-actions">
                    <button
                      className={`btn compact-btn ${p.enabled ? '' : 'btn-primary'}`}
                      onClick={() => void toggleExternalAgent(p)}
                      disabled={loading}
                      title={
                        p.enabled
                          ? isZh
                            ? '已安装：顶部栏已显示该智能体图标（点击可卸载）'
                            : 'Installed (click to uninstall)'
                          : isZh
                          ? '安装后顶部工具栏将显示官方小图标'
                          : 'Install extension'
                      }
                    >
                      <Power size={10} color={p.enabled ? 'var(--success)' : 'currentColor'} />
                      <span>{p.enabled ? (isZh ? '已安装' : 'Installed') : isZh ? '安装' : 'Install'}</span>
                    </button>
                    {p.enabled ? (
                      <button className="btn btn-primary compact-btn" onClick={() => onOpenExternalAgent(p.id)}>
                        <span>{isZh ? '打开' : 'Open'}</span>
                      </button>
                    ) : (
                      <button className="btn compact-btn" onClick={() => void handleLoginAgent(p)}>
                        <LogIn size={10} />
                        <span>{isZh ? '安装并打开' : 'Install & Open'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}

            <div className="interp-section-label" style={{ paddingLeft: 2, marginTop: 6 }}>
              <Cpu size={11} style={{ verticalAlign: '-1.5px', marginRight: 4 }} />
              {isZh ? '编程与解释器扩展' : 'Coding & Kernel Extensions'}
            </div>
            {visibleCoreExts.map((card) => (
              <div key={card.id} className="mkt-card">
                <div className="mkt-card-icon">{card.icon}</div>
                <div className="mkt-card-body">
                  <div className="mkt-card-head">
                    <span className="mkt-card-title">{card.title}</span>
                    <span className="mkt-ver">{card.version}</span>
                  </div>
                  <div className="mkt-publisher">
                    <BadgeCheck size={11} color="var(--accent)" />
                    <span>{card.publisher}</span>
                    <span className="interp-badge kind-jup">{card.badge}</span>
                  </div>
                  <div className="mkt-desc">{card.desc}</div>
                  <div className="mkt-actions">
                    {card.onOpen && (
                      <button className="btn btn-primary compact-btn" onClick={card.onOpen}>
                        {t.mktOpen}
                      </button>
                    )}
                    {card.onSecondary && (
                      <button className="btn compact-btn" onClick={card.onSecondary}>
                        {card.secondaryLabel}
                      </button>
                    )}
                    {card.onToggle && (
                      <button className="btn compact-btn" onClick={card.onToggle}>
                        <Power size={10} color={card.enabled ? 'var(--success)' : 'var(--text-muted)'} />
                        <span>{card.enabled ? t.mktDisable : t.mktEnable}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </>
        )}

        {/* Category 2: Skill */}
        {category === 'skills' && (
          <>
            {showSkillForm && (
              <div className="inline-form">
                <div className="prop-label">{t.pluginsInstallSkill}</div>
                <input
                  className="prop-input"
                  value={skillSource}
                  onChange={(e) => setSkillSource(e.target.value)}
                  placeholder={t.pluginsSkillSourcePlaceholder}
                />
                <input
                  className="prop-input"
                  value={skillSubdir}
                  onChange={(e) => setSkillSubdir(e.target.value)}
                  placeholder={t.pluginsSkillSubdirPlaceholder}
                />
                <div style={{ display: 'flex', gap: 5 }}>
                  <button
                    className="btn btn-primary compact-btn"
                    style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => void installSkill()}
                    disabled={loading}
                  >
                    {t.pluginsConfirm}
                  </button>
                  <button className="btn compact-btn" onClick={() => setShowSkillForm(false)}>
                    {t.pluginsCancel}
                  </button>
                </div>
              </div>
            )}

            {visibleSkillPacks.length > 0 && (
              <>
                <div className="interp-section-label" style={{ paddingLeft: 2, marginBottom: 4 }}>
                  <PackageOpen size={11} style={{ verticalAlign: '-1.5px', marginRight: 4 }} />
                  {isZh ? `GitHub 3D 生成技能库 (${visibleSkillPacks.length})` : `GitHub 3D Skill Library (${visibleSkillPacks.length})`}
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.55, margin: '0 2px 8px' }}>
                  {isZh
                    ? '精选 3D 教学动画 / Blender / Three.js / Cesium / CAD 技能。一键安装后自动注册到工作台智能体内核，内置智能体与外部智能体均可直接调用。'
                    : 'Curated 3D teaching animation, Blender, Three.js, Cesium and CAD skills. One click registers them into the workbench agent kernel for both built-in and external agents.'}
                </div>
                {visibleSkillPacks.map((pack) => {
                  const allInstalled = pack.totalSkills > 0 && pack.installedCount >= pack.totalSkills;
                  const expanded = Boolean(expandedPacks[pack.id]);
                  const matches = q && expanded ? pack.skills.filter(sk =>
                    sk.name.toLowerCase().includes(q) || sk.description.toLowerCase().includes(q)
                  ) : [];
                  const shown = matches.length ? matches : pack.skills;
                  const busy = installingPack === pack.id;
                  return (
                    <div key={pack.id} className="mkt-card">
                      <div className="mkt-card-icon" style={{ background: `${pack.color}1A`, borderColor: `${pack.color}55`, color: pack.color }}>
                        <PackageOpen size={18} />
                      </div>
                      <div className="mkt-card-body">
                        <div className="mkt-card-head">
                          <span className="mkt-card-title">{isZh ? pack.titleZh : pack.titleEn}</span>
                          <span className={`interp-badge ${allInstalled ? 'kind-conda' : 'kind-default'}`}>
                            {allInstalled
                              ? isZh ? '已全部安装' : 'Installed'
                              : pack.installedCount > 0
                              ? `${pack.installedCount}/${pack.totalSkills}`
                              : `${pack.totalSkills} ${isZh ? '个技能' : 'skills'}`}
                          </span>
                        </div>
                        <div className="mkt-publisher" style={{ flexWrap: 'wrap', rowGap: 2 }}>
                          <BadgeCheck size={11} color={pack.color} />
                          <span>{pack.repoUrl.replace(/^https?:\/\/(www\.)?github\.com\//, 'github.com/')}</span>
                          {pack.tags.map((tag) => (
                            <span key={tag} className="interp-badge kind-jup">{tag}</span>
                          ))}
                        </div>
                        <div className="mkt-desc">{isZh ? pack.descZh : pack.descEn}</div>
                        <div className="mkt-actions">
                          <button
                            className={`btn compact-btn ${allInstalled ? '' : 'btn-primary'}`}
                            disabled={!kernelReady || loading || allInstalled}
                            onClick={() => void installFromLibrary(pack)}
                            title={isZh ? '安装该技能包内全部可安装技能到工作台智能体内核' : 'Install all installable skills into the agent kernel'}
                          >
                            {allInstalled ? <CheckCircle2 size={11} color="var(--success)" /> : <Download size={11} />}
                            <span>
                              {busy
                                ? isZh ? '安装中…' : 'Installing…'
                                : allInstalled
                                ? isZh ? '已安装' : 'Installed'
                                : pack.installedCount > 0
                                ? isZh ? `安装剩余 ${pack.totalSkills - pack.installedCount} 个` : `Install ${pack.totalSkills - pack.installedCount} more`
                                : pack.totalSkills > 1
                                ? isZh ? `一键安装全部 ${pack.totalSkills} 个` : `Install all ${pack.totalSkills}`
                                : isZh ? '一键安装' : 'Install'}
                            </span>
                          </button>
                          {pack.totalSkills > 0 && (
                            <button
                              className="btn compact-btn"
                              onClick={() => setExpandedPacks((prev) => ({ ...prev, [pack.id]: !prev[pack.id] }))}
                            >
                              {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                              <span>{expanded ? (isZh ? '收起清单' : 'Hide list') : isZh ? '查看技能清单' : 'View skills'}</span>
                            </button>
                          )}
                        </div>
                        {expanded && (
                          <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {shown.map((sk) => {
                              const rowBusy = installingSkill === `${pack.id}:${sk.name}`;
                              return (
                                <div className="mkt-skill-entry" key={sk.name} style={{ border: '1px solid var(--border-subtle, rgba(148,163,184,0.18))', borderRadius: 6, padding: '5px 7px', display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-primary)' }}>{sk.name}</div>
                                    <div style={{ fontSize: 10, color: 'var(--text-muted)', lineHeight: 1.45, marginTop: 1, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                      {sk.description}
                                    </div>
                                  </div>
                                  <button
                                    className="btn compact-btn"
                                    style={{ flexShrink: 0, height: 20, fontSize: 10 }}
                                    disabled={!kernelReady || loading || sk.installed}
                                    onClick={() => void installFromLibrary(pack, [sk.name])}
                                  >
                                    {sk.installed ? (isZh ? '已装' : 'OK') : rowBusy ? '…' : isZh ? '安装' : 'Get'}
                                  </button>
                                </div>
                              );
                            })}
                            {pack.invalidCount > 0 && (
                              <div style={{ fontSize: 10, color: 'var(--text-muted)', padding: '2px 2px 0' }}>
                                {isZh
                                  ? `另有 ${pack.invalidCount} 个条目因不符合内核技能规范或超过 32 MiB 限制未列入。`
                                  : `${pack.invalidCount} entries skipped (non-conforming metadata or >32 MiB kernel limit).`}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div className="interp-section-label" style={{ paddingLeft: 2, marginTop: 10, marginBottom: 4 }}>
                  <Sparkles size={11} style={{ verticalAlign: '-1.5px', marginRight: 4 }} />
                  {isZh ? `工作台智能体已安装 Skills (${visibleSkills.length})` : `Installed Agent Skills (${visibleSkills.length})`}
                </div>
              </>
            )}

            <div className="interp-section-label" style={{ paddingLeft: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                <Sparkles size={11} style={{ verticalAlign: '-1.5px', marginRight: 4 }} />
                Skill ({visibleSkills.length})
              </span>
              <button className="vscode-nb-btn" style={{ height: 18, fontSize: 10 }} onClick={() => setShowSkillForm((v) => !v)}>
                + {t.pluginsInstallSkill}
              </button>
            </div>
            {visibleSkills.map((sk) => (
              <div key={sk.name} className="mkt-card compact">
                <div className="mkt-card-icon small">
                  <Sparkles size={13} color={sk.enabled ? 'var(--accent)' : 'var(--text-muted)'} />
                </div>
                <div className="mkt-card-body">
                  <div className="mkt-card-head">
                    <span className="mkt-card-title">{sk.name}</span>
                    <button className="btn compact-btn" onClick={() => void toggleSkill(sk)} disabled={loading}>
                      <Power size={10} color={sk.enabled ? 'var(--success)' : 'var(--text-muted)'} />
                      <span>{sk.enabled ? t.pluginsEnabled : t.pluginsDisabled}</span>
                    </button>
                  </div>
                  {sk.description && <div className="mkt-desc">{sk.description}</div>}
                </div>
              </div>
            ))}
          </>
        )}

        {/* Category 3: MCP (native and custom services) */}
        {category === 'mcp' && (
          <>
            <McpHistory onMap={onMcpMap}/>
            {showMcpForm && (
              <div className="inline-form">
                <div className="prop-label">{t.pluginsAddMcp}</div>
                <input className="prop-input" value={mcpName} onChange={(e) => setMcpName(e.target.value)} placeholder={t.pluginsMcpName} />
                <select className="prop-select" value={mcpType} onChange={(e) => setMcpType(e.target.value as 'stdio' | 'http')}>
                  <option value="stdio">STDIO</option>
                  <option value="http">HTTP / SSE</option>
                </select>
                {mcpType === 'stdio' ? (
                  <>
                    <input className="prop-input" value={mcpCommand} onChange={(e) => setMcpCommand(e.target.value)} placeholder={t.pluginsMcpCommand} />
                    <input className="prop-input" value={mcpArgs} onChange={(e) => setMcpArgs(e.target.value)} placeholder={t.pluginsMcpArgs} />
                  </>
                ) : (
                  <input className="prop-input" value={mcpUrl} onChange={(e) => setMcpUrl(e.target.value)} placeholder={t.pluginsMcpUrl} />
                )}
                <div style={{ display: 'flex', gap: 5 }}>
                  <button className="btn btn-primary compact-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => void addMcpServer()} disabled={loading}>
                    {t.pluginsConfirm}
                  </button>
                  <button className="btn compact-btn" onClick={() => setShowMcpForm(false)}>
                    {t.pluginsCancel}
                  </button>
                </div>
              </div>
            )}

            <div className="interp-section-label" style={{ paddingLeft: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                <Server size={11} style={{ verticalAlign: '-1.5px', marginRight: 4 }} />
                {isZh ? `本机 MCP 服务 (${visibleNativeMcps.length})` : `Local MCP services (${visibleNativeMcps.length})`}
              </span>
              <button className="vscode-nb-btn" style={{ height: 18, fontSize: 10 }} onClick={() => setShowMcpForm((v) => !v)}>
                + {t.pluginsAddMcp}
              </button>
            </div>
            {visibleNativeMcps.map((item) => (
              <div key={item.id} data-mcp={item.id} className="mkt-card">
                <div className="mkt-card-icon small">
                  <Server size={14} color={item.enabled ? 'var(--success)' : 'var(--accent)'} />
                </div>
                <div className="mkt-card-body">
                  <div className="mkt-card-head">
                    <span className="mkt-card-title">{isZh ? item.name : item.nameEn}</span>
                    <span className={`interp-badge ${item.installedLocally ? 'kind-conda' : 'kind-default'}`}>
                      {item.toolsCount ? (isZh?'已连接 · ':'Connected · ')+item.toolsCount : item.installedLocally ? (isZh ? '待检测' : 'Available') : isZh ? '未安装' : 'Not Found'}
                    </span>
                  </div>
                  <div className="mkt-desc">{isZh ? item.descZh : item.descEn}</div>
                  {item.localPath && (
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, color: 'var(--text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.localPath}>
                      {item.localPath}
                    </div>
                  )}
                  <div className="mkt-actions">
                    <button
                      className={`btn compact-btn ${item.enabled ? '' : 'btn-primary'}`}
                      onClick={() => void handleToggleNativeMcp(item)}
                      disabled={loading||(!item.enabled&&!item.installedLocally)}
                    >
                      <Power size={10} color={item.enabled ? 'var(--success)' : undefined} />
                      <span>{item.enabled ? t.mktDisable : t.mktEnable}</span>
                    </button>
                  </div>
                  {item.hint&&<div className="mkt-desc">{item.hint}</div>}
                  <McpWorkbench item={item} onMap={onMcpMap}/>
                </div>
              </div>
            ))}

            {visibleCustomServers.length > 0 && (
              <>
                <div className="interp-section-label" style={{ paddingLeft: 2, marginTop: 6 }}>
                  {isZh ? `自定义 MCP (${visibleCustomServers.length})` : `Custom MCP (${visibleCustomServers.length})`}
                </div>
                {visibleCustomServers.map((srv) => (
                  <div key={srv.name} className="mkt-card compact">
                    <div className="mkt-card-icon small">
                      <Server size={13} color={srv.status === 'connected' ? 'var(--success)' : 'var(--text-muted)'} />
                    </div>
                    <div className="mkt-card-body">
                      <div className="mkt-card-head">
                        <span className="mkt-card-title">{srv.name}</span>
                        <div style={{ display: 'flex', gap: 3 }}>
                          <button className="icon-btn" onClick={() => void toggleMcp(srv)}>
                            <Power size={12} color={srv.status === 'connected' ? 'var(--success)' : 'var(--text-muted)'} />
                          </button>
                          <button className="icon-btn" onClick={() => void removeMcp(srv.name)}>
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </>
            )}
          </>
        )}

        {category==='office'&&<section className="mcp-office-open">
          <strong>{isZh?'文档查看':'Documents'}</strong>
          <p>PDF · Word (.docx) · Excel (.xlsx / .xls) · PowerPoint (.pptx)</p>
          <input hidden type="file" accept=".pdf,.docx,.xlsx,.xls,.pptx" ref={filePicker} onChange={async e=>{
            const file=e.currentTarget.files?.[0]; e.currentTarget.value='';if(!file)return;
            setError(null);setLoading(true);
            try{onOpenDocument(await importOfficeCopy(file))}catch(error){setError(String(error))}finally{setLoading(false)}
          }}/>
          <button disabled={loading} onClick={()=>filePicker.current?.click()}>{isZh?'打开本地文档':'Open local file'}</button>
          <small>{isZh?'副本保存到当前工程 documents 目录，原件保留。':'A copy is stored in the project documents folder.'}</small>
        </section>}
        {category==='office' && officePlugins.map(c=>(
          <div className="mkt-card" key={c.id}>
            <div className="mkt-card-icon">{c.icon}</div>
            <div className="mkt-card-body">
              <div className="mkt-card-head"><span className="mkt-card-title">{c.title}</span></div>
              <div className="mkt-desc">{c.desc}</div>
              <div className="mkt-actions"><button className="btn compact-btn btn-primary" disabled={loading} onClick={c.run}>{t.mktOpen}</button></div>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
};
