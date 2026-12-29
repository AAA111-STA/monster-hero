import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Edit3,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  Monitor,
  Play,
  Plus,
  Power,
  RefreshCw,
  Save,
  Server,
  Square,
  Terminal,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import {
  deleteRemoteSshHostApi,
  execRemoteSshApi,
  execRemoteWslApi,
  listRemoteSshDirApi,
  listRemoteSshHostsApi,
  listRemoteWslDistrosApi,
  probeRemoteSshHostApi,
  readSshConfigRawApi,
  remoteWslActionApi,
  runScriptInWslApi,
  runScriptOnSshApi,
  saveSshConfigRawApi,
  upsertRemoteSshHostApi,
} from '../api';
import type { UiLocale } from '../i18n';
import type { RemoteDirEntry, RemoteSshHost, RemoteWslDistro } from '../types';

interface RemoteExplorerPanelProps {
  locale: UiLocale;
  activeScriptName: string;
  activeScriptContent: string;
  onLogToOutput?: (title: string, text: string) => void;
}

type RemoteTargetMode = 'ssh' | 'wsl';

export const RemoteExplorerPanel: React.FC<RemoteExplorerPanelProps> = ({
  locale,
  activeScriptName,
  activeScriptContent,
  onLogToOutput,
}) => {
  const isZh = locale === 'zh';
  const [targetMode, setTargetMode] = useState<RemoteTargetMode>('ssh');
  const [modeMenuOpen, setModeMenuOpen] = useState(false);

  // SSH state
  const [sshHosts, setSshHosts] = useState<RemoteSshHost[]>([]);
  const [sshConfigPath, setSshConfigPath] = useState('~/.ssh/config');
  const [sshAvailable, setSshAvailable] = useState(true);
  const [sshLoading, setSshLoading] = useState(false);
  const [showAddSsh, setShowAddSsh] = useState(false);
  const [newAlias, setNewAlias] = useState('');
  const [newHostName, setNewHostName] = useState('');
  const [newUser, setNewUser] = useState('root');
  const [newPort, setNewPort] = useState('22');
  const [newIdentity, setNewIdentity] = useState('');
  const [newProxyJump, setNewProxyJump] = useState('');
  const [sshFormErr, setSshFormErr] = useState('');

  // Raw ~/.ssh/config editor
  const [editingRawConfig, setEditingRawConfig] = useState(false);
  const [rawConfigText, setRawConfigText] = useState('');
  const [rawSaveMsg, setRawSaveMsg] = useState('');

  // WSL state
  const [wslDistros, setWslDistros] = useState<RemoteWslDistro[]>([]);
  const [wslAvailable, setWslAvailable] = useState(true);
  const [wslLoading, setWslLoading] = useState(false);

  // Active expanded target (probe info + directory listing + quick terminal)
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [probeBusy, setProbeBusy] = useState<string>('');
  const [probeMap, setProbeMap] = useState<
    Record<string, { ok: boolean; info: Record<string, string>; elapsedMs?: number; hint?: string; stderr?: string }>
  >({});
  const [dirMap, setDirMap] = useState<Record<string, { cwd: string; entries: RemoteDirEntry[]; error?: string }>>({});
  const [cmdInput, setCmdInput] = useState('');
  const [cmdRunning, setCmdRunning] = useState(false);
  const [cmdOutput, setCmdOutput] = useState<string>('');

  const loadSsh = useCallback(async () => {
    setSshLoading(true);
    try {
      const res = await listRemoteSshHostsApi();
      setSshHosts(res.hosts || []);
      setSshConfigPath(res.configPath || '~/.ssh/config');
      setSshAvailable(res.sshAvailable);
    } catch {
      setSshHosts([]);
    } finally {
      setSshLoading(false);
    }
  }, []);

  const loadWsl = useCallback(async () => {
    setWslLoading(true);
    try {
      const res = await listRemoteWslDistrosApi();
      setWslDistros(res.distros || []);
      setWslAvailable(res.wslAvailable);
    } catch {
      setWslDistros([]);
    } finally {
      setWslLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSsh();
    void loadWsl();
  }, [loadSsh, loadWsl]);

  const handleAddSsh = async (e: React.FormEvent) => {
    e.preventDefault();
    setSshFormErr('');
    if (!newAlias.trim() || !newHostName.trim()) {
      setSshFormErr(isZh ? '请填写主机别名与 IP/域名' : 'Alias and HostName are required.');
      return;
    }
    try {
      const res = await upsertRemoteSshHostApi({
        alias: newAlias.trim(),
        hostName: newHostName.trim(),
        user: newUser.trim() || undefined,
        port: Number(newPort) || 22,
        identityFile: newIdentity.trim() || undefined,
        proxyJump: newProxyJump.trim() || undefined,
      });
      setSshHosts(res.hosts || []);
      setShowAddSsh(false);
      setNewAlias('');
      setNewHostName('');
      setNewIdentity('');
      setNewProxyJump('');
    } catch (err) {
      setSshFormErr(String(err instanceof Error ? err.message : err));
    }
  };

  const handleOpenRawConfig = async () => {
    if (editingRawConfig) {
      setEditingRawConfig(false);
      return;
    }
    try {
      const res = await readSshConfigRawApi();
      setRawConfigText(res.content || '');
      setRawSaveMsg('');
      setEditingRawConfig(true);
    } catch {}
  };

  const handleSaveRawConfig = async () => {
    try {
      const res = await saveSshConfigRawApi(rawConfigText);
      setSshHosts(res.hosts || []);
      setRawSaveMsg(isZh ? '已保存 ~/.ssh/config' : 'Saved config');
    } catch (err) {
      setRawSaveMsg(String(err instanceof Error ? err.message : err));
    }
  };

  const handleProbeSsh = async (alias: string) => {
    const key = `ssh:${alias}`;
    setSelectedKey(key);
    setProbeBusy(key);
    try {
      const res = await probeRemoteSshHostApi(alias);
      setProbeMap((prev) => ({
        ...prev,
        [key]: { ok: res.ok, info: res.info || {}, elapsedMs: res.elapsedMs, hint: res.hint, stderr: res.stderr },
      }));
      if (res.ok) {
        const lsRes = await listRemoteSshDirApi(alias, '~');
        setDirMap((prev) => ({ ...prev, [key]: { cwd: lsRes.cwd, entries: lsRes.entries || [], error: lsRes.error } }));
      }
    } catch (err) {
      setProbeMap((prev) => ({
        ...prev,
        [key]: { ok: false, info: {}, stderr: String(err instanceof Error ? err.message : err) },
      }));
    } finally {
      setProbeBusy('');
    }
  };

  const handleBrowseSshDir = async (alias: string, remotePath: string) => {
    const key = `ssh:${alias}`;
    setProbeBusy(key);
    try {
      const res = await listRemoteSshDirApi(alias, remotePath);
      setDirMap((prev) => ({ ...prev, [key]: { cwd: res.cwd, entries: res.entries || [], error: res.error } }));
    } finally {
      setProbeBusy('');
    }
  };

  const handleProbeWsl = async (distro: string) => {
    const key = `wsl:${distro}`;
    setSelectedKey(key);
    setProbeBusy(key);
    try {
      const res = await remoteWslActionApi(distro, 'probe');
      setProbeMap((prev) => ({
        ...prev,
        [key]: { ok: res.ok, info: res.info || {}, stderr: res.stderr },
      }));
      const lsRes = await remoteWslActionApi(distro, 'ls', '~');
      setDirMap((prev) => ({ ...prev, [key]: { cwd: lsRes.cwd || '~', entries: lsRes.entries || [], error: lsRes.error } }));
      void loadWsl();
    } catch (err) {
      setProbeMap((prev) => ({
        ...prev,
        [key]: { ok: false, info: {}, stderr: String(err instanceof Error ? err.message : err) },
      }));
    } finally {
      setProbeBusy('');
    }
  };

  const handleWslPower = async (distro: string, action: 'start' | 'terminate') => {
    setProbeBusy(`wsl:${distro}`);
    try {
      const res = await remoteWslActionApi(distro, action);
      if (res.distros) setWslDistros(res.distros);
      else void loadWsl();
    } finally {
      setProbeBusy('');
    }
  };

  const handleBrowseWslDir = async (distro: string, targetPath: string) => {
    const key = `wsl:${distro}`;
    setProbeBusy(key);
    try {
      const res = await remoteWslActionApi(distro, 'ls', targetPath);
      setDirMap((prev) => ({ ...prev, [key]: { cwd: res.cwd || targetPath, entries: res.entries || [], error: res.error } }));
    } finally {
      setProbeBusy('');
    }
  };

  const handleRunCommand = async () => {
    if (!selectedKey || !cmdInput.trim()) return;
    setCmdRunning(true);
    try {
      const [kind, target] = selectedKey.split(':', 2);
      const cwd = dirMap[selectedKey]?.cwd;
      const res =
        kind === 'ssh'
          ? await execRemoteSshApi(target, cmdInput.trim(), cwd)
          : await execRemoteWslApi(target, cmdInput.trim(), cwd);
      const merged = [
        `$ [${kind.toUpperCase()} · ${target}] ${cmdInput.trim()} (${res.elapsedMs} ms, exit=${res.exitCode})`,
        res.stdout,
        res.stderr ? `[STDERR]\n${res.stderr}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      setCmdOutput(merged);
      onLogToOutput?.(`远程执行 (${target})`, merged);
      setCmdInput('');
    } catch (err) {
      setCmdOutput(String(err instanceof Error ? err.message : err));
    } finally {
      setCmdRunning(false);
    }
  };

  const handleRunActiveScriptRemote = async (kind: 'ssh' | 'wsl', target: string) => {
    if (!activeScriptContent.trim()) return;
    setSelectedKey(`${kind}:${target}`);
    setCmdRunning(true);
    try {
      const res =
        kind === 'ssh'
          ? await runScriptOnSshApi({ alias: target, scriptName: activeScriptName, content: activeScriptContent })
          : await runScriptInWslApi({ distro: target, scriptName: activeScriptName, content: activeScriptContent });
      const merged = [
        `▶ [${kind.toUpperCase()} · ${target}] 运行 ${activeScriptName} → ${res.remoteFile || ''} (${res.elapsedMs} ms, exit=${res.exitCode})`,
        res.stdout,
        res.stderr ? `[STDERR]\n${res.stderr}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      setCmdOutput(merged);
      onLogToOutput?.(`远程脚本运行 (${target})`, merged);
    } catch (err) {
      setCmdOutput(String(err instanceof Error ? err.message : err));
    } finally {
      setCmdRunning(false);
    }
  };

  const renderTargetDetails = (kind: 'ssh' | 'wsl', target: string) => {
    const key = `${kind}:${target}`;
    if (selectedKey !== key) return null;
    const probe = probeMap[key];
    const dir = dirMap[key];
    const parentPath = dir?.cwd && dir.cwd !== '/' ? dir.cwd.replace(/\/[^/]+\/?$/, '') || '/' : '/';

    return (
      <div className="rem-detail-box">
        {/* Live Probe Info Card */}
        {probe && (
          <div className={`rem-probe-card ${probe.ok ? 'ok' : 'err'}`}>
            {probe.ok ? (
              <>
                <div className="rem-probe-row">
                  <Wifi size={11} color="#34D399" />
                  <span>{probe.info.user || 'user'}@{probe.info.host || target}</span>
                  {probe.elapsedMs && <span className="rem-ms">{probe.elapsedMs}ms</span>}
                </div>
                {probe.info.os && <div className="rem-probe-meta">OS: {probe.info.os}</div>}
                {probe.info.py && <div className="rem-probe-meta">Python: {probe.info.py}</div>}
                {probe.info.gpu && probe.info.gpu !== 'none' && (
                  <div className="rem-probe-gpu">
                    <Cpu size={11} />
                    <span>{probe.info.gpu}</span>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="rem-probe-err">{probe.stderr || (isZh ? '连接失败' : 'Connection failed')}</div>
                {probe.hint && <div className="rem-probe-hint">{probe.hint}</div>}
              </>
            )}
          </div>
        )}

        {/* Quick Run Current Script on Remote / WSL */}
        <div className="rem-quick-actions">
          <button
            type="button"
            className="rem-run-script-btn"
            disabled={cmdRunning || !activeScriptName.toLowerCase().endsWith('.py')}
            onClick={() => void handleRunActiveScriptRemote(kind, target)}
            title={isZh ? `将当前脚本 ${activeScriptName} 同步至 ${target} 执行` : 'Run active Python script remotely'}
          >
            {cmdRunning ? <Loader2 size={11} className="spin" /> : <Play size={11} />}
            <span>{isZh ? `远程运行 ${activeScriptName.split('/').pop()}` : `Run ${activeScriptName}`}</span>
          </button>
        </div>

        {/* Remote Directory Browser */}
        {dir && (
          <div className="rem-dir-box">
            <div className="rem-dir-head">
              <FolderOpen size={11} />
              <span className="rem-dir-path" title={dir.cwd}>
                {dir.cwd}
              </span>
              {dir.cwd !== '/' && (
                <button
                  type="button"
                  className="rem-tiny-btn"
                  onClick={() => (kind === 'ssh' ? void handleBrowseSshDir(target, parentPath) : void handleBrowseWslDir(target, parentPath))}
                >
                  ..
                </button>
              )}
            </div>
            <div className="rem-dir-list">
              {dir.entries.slice(0, 24).map((en) => (
                <button
                  key={en.path}
                  type="button"
                  className="rem-dir-item"
                  onClick={() => {
                    if (en.isDir) {
                      if (kind === 'ssh') void handleBrowseSshDir(target, en.path);
                      else void handleBrowseWslDir(target, en.path);
                    }
                  }}
                >
                  {en.isDir ? <Folder size={11} color="#F59E0B" /> : <FileText size={11} color="#94A3B8" />}
                  <span className="rem-dir-name">{en.name}</span>
                </button>
              ))}
              {dir.entries.length === 0 && (
                <div className="rem-dir-empty">{dir.error || (isZh ? '(空目录)' : '(Empty)')}</div>
              )}
            </div>
          </div>
        )}

        {/* Inline Remote Shell Command Bar */}
        <div className="rem-cmd-row">
          <Terminal size={12} className="rem-cmd-icon" />
          <input
            type="text"
            className="rem-cmd-input"
            value={cmdInput}
            placeholder={isZh ? '输入远程 Shell 命令 (如 nvidia-smi / ls)...' : 'Run remote shell command...'}
            onChange={(e) => setCmdInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleRunCommand();
            }}
          />
          <button type="button" className="rem-tiny-btn" disabled={cmdRunning} onClick={() => void handleRunCommand()}>
            {cmdRunning ? <Loader2 size={11} className="spin" /> : '↵'}
          </button>
        </div>

        {cmdOutput && <pre className="rem-cmd-out">{cmdOutput}</pre>}
      </div>
    );
  };

  return (
    <aside className="sidebar rem-sidebar">
      {/* VS Code Remote Explorer Header with Target Type Switcher Dropdown */}
      <div className="rem-header">
        <span className="rem-title">{isZh ? '远程资源管理器' : 'REMOTE EXPLORER'}</span>
        <div className="rem-mode-wrap">
          <button
            type="button"
            className="rem-mode-select"
            onClick={() => setModeMenuOpen((v) => !v)}
          >
            <span>{targetMode === 'ssh' ? (isZh ? 'SSH 连接目标' : 'SSH Targets') : isZh ? 'WSL 连接目标' : 'WSL Targets'}</span>
            <ChevronDown size={12} />
          </button>
          {modeMenuOpen && (
            <div className="rem-mode-menu">
              <button
                type="button"
                className={`rem-mode-opt ${targetMode === 'ssh' ? 'active' : ''}`}
                onClick={() => {
                  setTargetMode('ssh');
                  setModeMenuOpen(false);
                }}
              >
                <Server size={12} />
                <span>{isZh ? 'SSH 连接目标' : 'SSH Targets'}</span>
              </button>
              <button
                type="button"
                className={`rem-mode-opt ${targetMode === 'wsl' ? 'active' : ''}`}
                onClick={() => {
                  setTargetMode('wsl');
                  setModeMenuOpen(false);
                }}
              >
                <Monitor size={12} />
                <span>{isZh ? 'WSL 连接目标' : 'WSL Targets'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Sub-Section Header (Matches VS Code Remote Explorer) */}
      <div className="rem-section-bar">
        <span className="rem-section-label">
          {targetMode === 'ssh'
            ? isZh ? `SSH 连接目标 (${sshHosts.length})` : `SSH TARGETS (${sshHosts.length})`
            : isZh ? `WSL 连接目标 (${wslDistros.length})` : `WSL TARGETS (${wslDistros.length})`}
        </span>
        <div className="rem-section-acts">
          {targetMode === 'ssh' && (
            <>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setEditingRawConfig(false);
                  setShowAddSsh((v) => !v);
                }}
                title={isZh ? '新增 SSH 连接主机' : 'Add New SSH Host'}
              >
                <Plus size={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => void handleOpenRawConfig()}
                title={isZh ? '直接编辑 ~/.ssh/config' : 'Edit ~/.ssh/config'}
              >
                <Edit3 size={13} />
              </button>
            </>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => (targetMode === 'ssh' ? void loadSsh() : void loadWsl())}
            title={isZh ? '刷新列表' : 'Refresh'}
          >
            <RefreshCw size={13} className={sshLoading || wslLoading ? 'spin' : ''} />
          </button>
        </div>
      </div>

      <div className="rem-content">
        {targetMode === 'ssh' ? (
          <>
            {/* Inline Add SSH Host Form */}
            {showAddSsh && (
              <form className="rem-add-form" onSubmit={(e) => void handleAddSsh(e)}>
                <div className="rem-add-head">
                  <strong>{isZh ? '新增 SSH 远程服务器' : 'Add SSH Host'}</strong>
                  <button type="button" className="icon-btn" onClick={() => setShowAddSsh(false)}>
                    <X size={12} />
                  </button>
                </div>
                <input
                  className="rem-field"
                  placeholder={isZh ? '别名 (如 lab-gpu-4090)' : 'Host Alias'}
                  value={newAlias}
                  onChange={(e) => setNewAlias(e.target.value)}
                />
                <input
                  className="rem-field"
                  placeholder={isZh ? 'IP 或域名 (如 192.168.1.100)' : 'HostName / IP'}
                  value={newHostName}
                  onChange={(e) => setNewHostName(e.target.value)}
                />
                <div className="rem-field-row">
                  <input
                    className="rem-field"
                    placeholder={isZh ? '用户名 (root)' : 'User'}
                    value={newUser}
                    onChange={(e) => setNewUser(e.target.value)}
                  />
                  <input
                    className="rem-field"
                    style={{ width: 68 }}
                    placeholder="22"
                    value={newPort}
                    onChange={(e) => setNewPort(e.target.value)}
                  />
                </div>
                <input
                  className="rem-field"
                  placeholder={isZh ? '私钥路径 (可选，如 ~/.ssh/id_rsa)' : 'IdentityFile (optional)'}
                  value={newIdentity}
                  onChange={(e) => setNewIdentity(e.target.value)}
                />
                <input
                  className="rem-field"
                  placeholder={isZh ? '跳板机 ProxyJump (可选)' : 'ProxyJump (optional)'}
                  value={newProxyJump}
                  onChange={(e) => setNewProxyJump(e.target.value)}
                />
                {sshFormErr && <div className="rem-form-err">{sshFormErr}</div>}
                <button type="submit" className="rem-save-btn">
                  <Save size={12} />
                  <span>{isZh ? '写入 ~/.ssh/config' : 'Save to ~/.ssh/config'}</span>
                </button>
              </form>
            )}

            {/* Raw ~/.ssh/config Editor */}
            {editingRawConfig && (
              <div className="rem-raw-box">
                <div className="rem-add-head">
                  <span style={{ fontSize: 11, opacity: 0.78 }}>{sshConfigPath}</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button type="button" className="rem-tiny-btn accent" onClick={() => void handleSaveRawConfig()}>
                      {isZh ? '保存' : 'Save'}
                    </button>
                    <button type="button" className="rem-tiny-btn" onClick={() => setEditingRawConfig(false)}>
                      ×
                    </button>
                  </div>
                </div>
                <textarea
                  className="rem-raw-textarea"
                  value={rawConfigText}
                  onChange={(e) => setRawConfigText(e.target.value)}
                  spellCheck={false}
                />
                {rawSaveMsg && <div className="rem-save-note">✓ {rawSaveMsg}</div>}
              </div>
            )}

            {/* SSH Hosts List */}
            {sshHosts.length === 0 ? (
              <div className="rem-empty">
                <Server size={22} opacity={0.45} />
                <div className="rem-empty-title">{isZh ? '暂无 SSH 连接目标' : 'No SSH Targets'}</div>
                <div className="rem-empty-desc">
                  {sshAvailable
                    ? isZh
                      ? `点击上方「+」添加实验室 Linux / GPU 服务器（自动读写 ${sshConfigPath}），即可远程探测显卡、浏览目录与提交脚本运行。`
                      : `Click "+" above to configure SSH hosts in ${sshConfigPath}.`
                    : isZh
                    ? '未检测到本机 OpenSSH 客户端，请先启用 Windows OpenSSH。'
                    : 'OpenSSH client not found.'}
                </div>
                <button type="button" className="rem-empty-cta" onClick={() => setShowAddSsh(true)}>
                  <Plus size={12} />
                  <span>{isZh ? '添加 SSH 服务器' : 'Add SSH Host'}</span>
                </button>
              </div>
            ) : (
              <div className="rem-list">
                {sshHosts.map((h) => {
                  const key = `ssh:${h.alias}`;
                  const expanded = selectedKey === key;
                  const busy = probeBusy === key;
                  const probe = probeMap[key];
                  return (
                    <div key={h.alias} className={`rem-item-wrap ${expanded ? 'expanded' : ''}`}>
                      <div
                        className="rem-item-row"
                        onClick={() => {
                          if (expanded) setSelectedKey('');
                          else void handleProbeSsh(h.alias);
                        }}
                      >
                        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <Server size={13} color={probe?.ok ? '#34D399' : '#38BDF8'} style={{ flexShrink: 0 }} />
                        <div className="rem-item-info">
                          <span className="rem-item-name">{h.alias}</span>
                          <span className="rem-item-sub">
                            {h.user ? `${h.user}@` : ''}
                            {h.hostName}
                            {h.port !== 22 ? `:${h.port}` : ''}
                          </span>
                        </div>
                        <div className="rem-item-acts" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="icon-btn"
                            title={isZh ? '连接探测 OS / GPU / 目录' : 'Connect & Probe'}
                            onClick={() => void handleProbeSsh(h.alias)}
                          >
                            {busy ? <Loader2 size={12} className="spin" /> : <Wifi size={12} />}
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title={isZh ? '删除主机配置' : 'Remove Host'}
                            onClick={() => void deleteRemoteSshHostApi(h.alias).then((r) => setSshHosts(r.hosts || []))}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                      {renderTargetDetails('ssh', h.alias)}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          /* WSL Targets List */
          <>
            {wslDistros.length === 0 ? (
              <div className="rem-empty">
                <Monitor size={22} opacity={0.45} />
                <div className="rem-empty-title">{isZh ? '未检测到 WSL 发行版' : 'No WSL Distributions'}</div>
                <div className="rem-empty-desc">
                  {wslAvailable
                    ? isZh
                      ? '本机已启用 WSL，但尚未安装 Linux 发行版（可在终端运行 wsl --install Ubuntu）。'
                      : 'WSL is available but no distributions are installed.'
                    : isZh
                    ? '当前系统未检测到 wsl.exe。'
                    : 'wsl.exe not found.'}
                </div>
              </div>
            ) : (
              <div className="rem-list">
                {wslDistros.map((d) => {
                  const key = `wsl:${d.name}`;
                  const expanded = selectedKey === key;
                  const busy = probeBusy === key;
                  const isRunning = d.state.toLowerCase() === 'running';
                  return (
                    <div key={d.name} className={`rem-item-wrap ${expanded ? 'expanded' : ''}`}>
                      <div
                        className="rem-item-row"
                        onClick={() => {
                          if (expanded) setSelectedKey('');
                          else void handleProbeWsl(d.name);
                        }}
                      >
                        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <Monitor size={13} color={isRunning ? '#34D399' : '#94A3B8'} style={{ flexShrink: 0 }} />
                        <div className="rem-item-info">
                          <span className="rem-item-name">
                            {d.name} {d.isDefault && <em className="rem-def-tag">默认</em>}
                          </span>
                          <span className="rem-item-sub">
                            WSL {d.version} ·{' '}
                            <span style={{ color: isRunning ? '#34D399' : '#94A3B8' }}>
                              {isRunning ? (isZh ? '运行中' : 'Running') : isZh ? '已停止' : 'Stopped'}
                            </span>
                          </span>
                        </div>
                        <div className="rem-item-acts" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="icon-btn"
                            title={isRunning ? (isZh ? '停止 WSL 实例' : 'Terminate WSL') : isZh ? '启动 WSL 实例' : 'Start WSL'}
                            onClick={() => void handleWslPower(d.name, isRunning ? 'terminate' : 'start')}
                          >
                            {busy ? <Loader2 size={12} className="spin" /> : isRunning ? <Square size={11} /> : <Power size={12} />}
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            title={isZh ? '连接探测并浏览 WSL 目录' : 'Connect & Browse'}
                            onClick={() => void handleProbeWsl(d.name)}
                          >
                            <FolderOpen size={12} />
                          </button>
                        </div>
                      </div>
                      {renderTargetDetails('wsl', d.name)}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
