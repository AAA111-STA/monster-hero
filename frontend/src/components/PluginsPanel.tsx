import React, { useCallback, useEffect, useState } from 'react';
import {
  Blocks,
  BookOpen,
  FileCode2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Server,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { getAgentSettings, kernelCommand, saveAgentSettings } from '../api';
import type { I18nStrings } from '../i18n';
import type { LocalEnvironments, McpServerConfig, McpServerStatus, SkillEntry } from '../types';

interface PluginsPanelProps {
  t: I18nStrings;
  kernelReady: boolean;
  environments: LocalEnvironments | null;
  jupyterPluginEnabled: boolean;
  rPluginEnabled: boolean;
  onToggleJupyterPlugin: () => void;
  onToggleRPlugin: () => void;
  onOpenSampleNotebook: () => void;
  onCreateNotebook: () => void;
  onOpenSampleR: () => void;
  onCreateRScript: () => void;
  onOpenInterpreterPicker: () => void;
}

export const PluginsPanel: React.FC<PluginsPanelProps> = ({
  t,
  kernelReady,
  environments,
  jupyterPluginEnabled,
  rPluginEnabled,
  onToggleJupyterPlugin,
  onToggleRPlugin,
  onOpenSampleNotebook,
  onCreateNotebook,
  onOpenSampleR,
  onCreateRScript,
  onOpenInterpreterPicker,
}) => {
  const [subTab, setSubTab] = useState<'workbench' | 'skills' | 'mcp'>('workbench');
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [servers, setServers] = useState<McpServerStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Inline install forms
  const [showSkillForm, setShowSkillForm] = useState(false);
  const [skillSource, setSkillSource] = useState('');
  const [skillSubdir, setSkillSubdir] = useState('');

  const [showMcpForm, setShowMcpForm] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpType, setMcpType] = useState<'stdio' | 'http'>('stdio');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');

  const refresh = useCallback(async () => {
    if (!kernelReady) return;
    setLoading(true);
    setError(null);
    try {
      const [skRes, mcpRes] = await Promise.all([
        kernelCommand<{ skills?: SkillEntry[] }>('list_skills'),
        kernelCommand<{ servers?: McpServerStatus[] }>('list_mcp'),
      ]);
      setSkills(skRes.result?.skills || []);
      setServers(mcpRes.result?.servers || []);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [kernelReady]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggleSkill = async (skill: SkillEntry) => {
    setLoading(true);
    try {
      await kernelCommand('set_skill_enabled', { name: skill.name, enabled: !skill.enabled });
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const removeSkill = async (name: string) => {
    setLoading(true);
    try {
      await kernelCommand('remove_skill', { name });
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const installSkill = async () => {
    const source = skillSource.trim();
    if (!source) return;
    setLoading(true);
    setError(null);
    try {
      const payload: Record<string, string> = { source };
      if (skillSubdir.trim()) payload.subdirectory = skillSubdir.trim();
      await kernelCommand('install_skill', { skill: payload }, 240000);
      setSkillSource('');
      setSkillSubdir('');
      setShowSkillForm(false);
      await refresh();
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
          : {
              name,
              type: 'http',
              url: mcpUrl.trim(),
              enabled: true,
            };

      await kernelCommand('configure_mcp', { server: serverConfig }, 120000);
      const settings = await getAgentSettings();
      const next = [...(settings.mcpServers || []).filter((s) => s.name !== name), serverConfig];
      await saveAgentSettings({ mcpServers: next });
      setMcpName('');
      setMcpArgs('');
      setMcpUrl('');
      setShowMcpForm(false);
      await refresh();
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
      const settings = await getAgentSettings();
      const next = (settings.mcpServers || []).map((s) =>
        s.name === srv.name ? { ...s, enabled: nextEnabled } : s
      );
      await saveAgentSettings({ mcpServers: next });
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const removeMcp = async (name: string) => {
    setLoading(true);
    try {
      await kernelCommand('remove_mcp', { name });
      const settings = await getAgentSettings();
      const next = (settings.mcpServers || []).filter((s) => s.name !== name);
      await saveAgentSettings({ mcpServers: next });
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Blocks size={13} />
          <span>{t.pluginsTitle}</span>
        </span>
        <div style={{ display: 'flex', gap: 2 }}>
          <button
            className="icon-btn"
            disabled={loading || !kernelReady}
            onClick={() => void refresh()}
            title={t.pluginsRefresh}
          >
            <RefreshCw size={13} />
          </button>
          <button
            className="icon-btn"
            disabled={!kernelReady}
            onClick={() => {
              if (subTab === 'skills') setShowSkillForm((v) => !v);
              else setShowMcpForm((v) => !v);
            }}
            title={subTab === 'skills' ? t.pluginsInstallSkill : t.pluginsAddMcp}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      <div className="sidebar-toolbar">
        <div className="seg-group" style={{ width: '100%' }}>
          <button
            className={`seg-btn ${subTab === 'workbench' ? 'active' : ''}`}
            onClick={() => setSubTab('workbench')}
          >
            <Blocks size={11} />
            <span>{t.pluginsTabWorkbench}</span>
          </button>
          <button
            className={`seg-btn ${subTab === 'skills' ? 'active' : ''}`}
            onClick={() => setSubTab('skills')}
          >
            <Sparkles size={11} />
            <span>{t.pluginsTabSkills}</span>
          </button>
          <button
            className={`seg-btn ${subTab === 'mcp' ? 'active' : ''}`}
            onClick={() => setSubTab('mcp')}
          >
            <Server size={11} />
            <span>{t.pluginsTabMcp}</span>
          </button>
        </div>
      </div>

      <div className="sidebar-content">
        {subTab === 'workbench' && (
          <>
            {/* Plugin 1: Jupyter Notebook (.ipynb) */}
            <div className="layer-card">
              <div className="layer-card-top">
                <BookOpen size={14} color={jupyterPluginEnabled ? '#F59E0B' : 'var(--text-muted)'} />
                <span className="layer-name">{t.pluginJupyterTitle}</span>
                <div className="layer-controls">
                  <button
                    className="icon-btn"
                    onClick={onToggleJupyterPlugin}
                    title={jupyterPluginEnabled ? t.pluginsDisabled : t.pluginsEnabled}
                  >
                    <Power size={13} color={jupyterPluginEnabled ? 'var(--success)' : 'var(--text-muted)'} />
                  </button>
                </div>
              </div>
              <div className="plugin-desc">{t.pluginJupyterDesc}</div>
              <div className="layer-meta" style={{ flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
                <span className={`layer-type-tag ${jupyterPluginEnabled ? 'raster' : 'vector'}`}>
                  {jupyterPluginEnabled ? t.pluginsEnabled : t.pluginsDisabled}
                </span>
                <span className="interp-badge kind-jup">
                  {environments ? `${environments.jupyterKernels.length} Kernels` : 'Jupyter'}
                </span>
                <span className="interp-badge kind-conda">
                  {environments ? `${environments.pythonEnvironments.length} Python` : 'Python'}
                </span>
              </div>
              {jupyterPluginEnabled && (
                <div style={{ display: 'flex', gap: 5, marginTop: 7 }}>
                  <button className="btn btn-primary compact-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={onOpenSampleNotebook}>
                    <Play size={11} />
                    <span>{t.pluginOpenDemo}</span>
                  </button>
                  <button className="btn compact-btn" onClick={onCreateNotebook}>
                    <Plus size={11} />
                    <span>.ipynb</span>
                  </button>
                </div>
              )}
            </div>

            {/* Plugin 2: R Spatial Analysis (.R) */}
            <div className="layer-card">
              <div className="layer-card-top">
                <FileCode2 size={14} color={rPluginEnabled ? '#3B82F6' : 'var(--text-muted)'} />
                <span className="layer-name">{t.pluginRTitle}</span>
                <div className="layer-controls">
                  <button
                    className="icon-btn"
                    onClick={onToggleRPlugin}
                    title={rPluginEnabled ? t.pluginsDisabled : t.pluginsEnabled}
                  >
                    <Power size={13} color={rPluginEnabled ? 'var(--success)' : 'var(--text-muted)'} />
                  </button>
                </div>
              </div>
              <div className="plugin-desc">{t.pluginRDesc}</div>
              <div className="layer-meta" style={{ flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
                <span className={`layer-type-tag ${rPluginEnabled ? 'raster' : 'vector'}`}>
                  {rPluginEnabled ? t.pluginsEnabled : t.pluginsDisabled}
                </span>
                {environments?.rEnvironments[0] ? (
                  <span className="interp-badge kind-r">
                    R {environments.rEnvironments[0].version} · {environments.rEnvironments[0].packages.slice(0, 3).join('/')}
                  </span>
                ) : (
                  <span className="interp-badge">Rscript</span>
                )}
              </div>
              {rPluginEnabled && (
                <div style={{ display: 'flex', gap: 5, marginTop: 7 }}>
                  <button className="btn btn-primary compact-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={onOpenSampleR}>
                    <Play size={11} />
                    <span>{t.pluginOpenDemo}</span>
                  </button>
                  <button className="btn compact-btn" onClick={onCreateRScript}>
                    <Plus size={11} />
                    <span>.R</span>
                  </button>
                </div>
              )}
            </div>

            <button
              className="btn compact-btn"
              style={{ width: '100%', justifyContent: 'center', marginTop: 4 }}
              onClick={onOpenInterpreterPicker}
            >
              {t.interpTitle.split('（')[0]}
            </button>
          </>
        )}

        {subTab !== 'workbench' && !kernelReady && <div className="empty-state">{t.pluginsKernelOffline}</div>}
        {error && <div className="inline-error">{error}</div>}

        {kernelReady && subTab === 'skills' && (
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
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }} onClick={() => void installSkill()} disabled={loading}>
                    {t.pluginsConfirm}
                  </button>
                  <button className="btn" onClick={() => setShowSkillForm(false)}>
                    {t.pluginsCancel}
                  </button>
                </div>
              </div>
            )}

            {skills.length === 0 ? (
              <div className="empty-state">{t.pluginsEmptySkills}</div>
            ) : (
              skills.map((skill) => (
                <div key={skill.name} className="layer-card">
                  <div className="layer-card-top">
                    <Sparkles size={13} color={skill.enabled ? 'var(--accent)' : 'var(--text-muted)'} />
                    <span className="layer-name" title={skill.name}>
                      {skill.name}
                    </span>
                    <div className="layer-controls">
                      <button
                        className="icon-btn"
                        onClick={() => void toggleSkill(skill)}
                        title={skill.enabled ? t.pluginsDisabled : t.pluginsEnabled}
                      >
                        <Power size={13} color={skill.enabled ? 'var(--success)' : 'var(--text-muted)'} />
                      </button>
                      {!skill.bundled && (
                        <button
                          className="icon-btn"
                          onClick={() => void removeSkill(skill.name)}
                          title={t.pluginsDelete}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                  {skill.description && <div className="plugin-desc">{skill.description}</div>}
                  <div className="layer-meta">
                    <span className={`layer-type-tag ${skill.enabled ? 'raster' : 'vector'}`}>
                      {skill.enabled ? t.pluginsEnabled : t.pluginsDisabled}
                    </span>
                  </div>
                </div>
              ))
            )}
          </>
        )}

        {kernelReady && subTab === 'mcp' && (
          <>
            {showMcpForm && (
              <div className="inline-form">
                <div className="prop-label">{t.pluginsAddMcp}</div>
                <input
                  className="prop-input"
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  placeholder={t.pluginsMcpName}
                />
                <select
                  className="prop-select"
                  value={mcpType}
                  onChange={(e) => setMcpType(e.target.value as 'stdio' | 'http')}
                >
                  <option value="stdio">STDIO</option>
                  <option value="http">HTTP / SSE</option>
                </select>
                {mcpType === 'stdio' ? (
                  <>
                    <input
                      className="prop-input"
                      value={mcpCommand}
                      onChange={(e) => setMcpCommand(e.target.value)}
                      placeholder={t.pluginsMcpCommand}
                    />
                    <input
                      className="prop-input"
                      value={mcpArgs}
                      onChange={(e) => setMcpArgs(e.target.value)}
                      placeholder={t.pluginsMcpArgs}
                    />
                  </>
                ) : (
                  <input
                    className="prop-input"
                    value={mcpUrl}
                    onChange={(e) => setMcpUrl(e.target.value)}
                    placeholder={t.pluginsMcpUrl}
                  />
                )}
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }} onClick={() => void addMcpServer()} disabled={loading}>
                    {t.pluginsConfirm}
                  </button>
                  <button className="btn" onClick={() => setShowMcpForm(false)}>
                    {t.pluginsCancel}
                  </button>
                </div>
              </div>
            )}

            {servers.length === 0 ? (
              <div className="empty-state">{t.pluginsEmptyMcp}</div>
            ) : (
              servers.map((srv) => (
                <div key={srv.name} className="layer-card">
                  <div className="layer-card-top">
                    <Server
                      size={13}
                      color={
                        srv.status === 'connected'
                          ? 'var(--success)'
                          : srv.status === 'error'
                          ? 'var(--danger)'
                          : 'var(--text-muted)'
                      }
                    />
                    <span className="layer-name" title={srv.name}>
                      {srv.name}
                    </span>
                    <div className="layer-controls">
                      <button className="icon-btn" onClick={() => void toggleMcp(srv)}>
                        <Power size={13} color={srv.status === 'connected' ? 'var(--success)' : 'var(--text-muted)'} />
                      </button>
                      <button className="icon-btn" onClick={() => void removeMcp(srv.name)} title={t.pluginsDelete}>
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  {srv.error && <div className="inline-error" style={{ marginTop: 4 }}>{srv.error}</div>}
                  <div className="layer-meta">
                    <span className={`layer-type-tag ${srv.status === 'connected' ? 'raster' : 'vector'}`}>
                      {srv.status === 'connected'
                        ? t.pluginsConnected
                        : srv.status === 'error'
                        ? t.pluginsError
                        : t.pluginsDisabled}
                    </span>
                    <span>{t.pluginsToolsCount(srv.tools?.length || 0)}</span>
                  </div>
                </div>
              ))
            )}
          </>
        )}
      </div>
    </aside>
  );
};
