import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  ExternalLink,
  Gauge,
  KeyRound,
  LogIn,
  Play,
  RefreshCw,
  Send,
  Settings,
  Shield,
  Sparkles,
  SquarePen,
  Terminal,
  Trash2,
  Wifi,
  Wrench,
  X,
} from 'lucide-react';
import {
  AGENT_BRIDGE_URL, subscribeBridge,
  fetchExternalPluginModelsApi,
  getExternalAgentQuotaApi,
  kernelCommand,
  listExternalAgentPlugins,
  listExternalAgentSessionsApi,
  loginExternalAgentPlugin,
  cancelExternalAgentLogin,
  submitExternalAgentLoginCode,
  openExternalDesktopAppApi,
  readExternalAgentSessionApi,
  runExternalAgentPluginStream,
  saveExternalAgentPluginConfig,
  testExternalAgentPluginApi,
  type ExternalAgentSessionSummary,
  type ExternalAgentStreamEvent,
  type ExternalAgentToolCall,
} from '../api';
import type { UiLocale } from '../i18n';
import type { ExternalAgentPlugin, ExternalAgentQuota } from '../types';
import { MarkdownContent } from './MarkdownContent';
import { AgentBrandIcon } from './AgentBrandIcon';

interface ExternalAgentPanelProps {
  plugin: ExternalAgentPlugin;
  locale: UiLocale;
  onPluginUpdated: (plugins: ExternalAgentPlugin[]) => void;
  onApplyCode: (code: string, runNow: boolean) => void;
}

interface ExtMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  codeBlock?: string | null;
  mode?: string;
  timestamp: string;
  /** 思考过程（与原生智能体内核一致的折叠思考框） */
  thinking?: string;
  /** 工具执行过程（开始/完成/失败步骤） */
  tools?: ExternalAgentToolCall[];
  /** 是否仍在流式执行中 */
  streaming?: boolean;
}

function extractCode(text: string): string | null {
  const m = text.match(/```(?:python|py|r)?\s*\n([\s\S]*?)```/i);
  return m ? m[1].trim() : null;
}

function formatRelativeAge(mtimeMs: number, isZh: boolean): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - mtimeMs) / 1000));
  if (diffSec < 60) return isZh ? '刚刚' : 'just now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return isZh ? `${min} 分钟前` : `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return isZh ? `${hr} 小时前` : `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 30) return isZh ? `${days} 天前` : `${days}d ago`;
  const mo = Math.floor(days / 30);
  return isZh ? `${mo} 个月前` : `${mo}mo ago`;
}

function formatResetTimestamp(epochSec: number | null | undefined, isZh: boolean): string {
  if (!epochSec) return '';
  const d = new Date(epochSec * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const mo = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return isZh ? `${y}年${mo}月${day}日 ${hh}:${mm}` : `${y}-${String(mo).padStart(2, '0')}-${String(day).padStart(2, '0')} ${hh}:${mm}`;
}

export const ExternalAgentPanel: React.FC<ExternalAgentPanelProps> = ({
  plugin,
  locale,
  onPluginUpdated,
  onApplyCode,
}) => {
  const isZh = locale === 'zh';
  const msgStoreRef = useRef<Record<string, ExtMsg[]>>({});
  const pollTimerRef = useRef<number | null>(null);
  const prevSignedInRef = useRef(plugin.signedIn);

  const [messages, setMessages] = useState<ExtMsg[]>([]);
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ExternalAgentSessionSummary[]>([]);
  const [totalSessions, setTotalSessions] = useState(0);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const [quotaPopoverOpen, setQuotaPopoverOpen] = useState(false);
  const [loadingSession, setLoadingSession] = useState(false);

  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loginWaiting, setLoginWaiting] = useState(false);
  const [deviceCode, setDeviceCode] = useState<string | null>(null);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [loginQrDataUrl, setLoginQrDataUrl] = useState<string | null>(null);
  const [loginNeedsCodeInput, setLoginNeedsCodeInput] = useState(false);
  const [loginCodeInput, setLoginCodeInput] = useState('');
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const [modelDraft, setModelDraft] = useState(plugin.modelId);
  const [baseUrlDraft, setBaseUrlDraft] = useState(plugin.baseUrl || plugin.defaultBaseUrl);
  const [proxyDraft, setProxyDraft] = useState(plugin.proxy || '');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [configTab, setConfigTab] = useState<'official' | 'api'>(plugin.hasApiKey ? 'api' : 'official');
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testingApi, setTestingApi] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [openMenu, setOpenMenu] = useState<'none' | 'model' | 'mode' | 'perm'>('none');

  const nativeModes = plugin.nativeModes || [];
  const [agentMode, setAgentMode] = useState<string>(plugin.agentMode || plugin.reasoningEffort || nativeModes[0]?.id || 'high');
  const activeModeObj = nativeModes.find((m) => m.id === agentMode) || nativeModes[0] || null;

  const nativePerms = plugin.nativePermissions || [
    { id: 'workspace-write', label: '默认权限', sub: '当前工作区可读写', color: '#38BDF8' },
    { id: 'full-access', label: '完全访问', sub: '完全免审批自动执行', color: '#F59E0B' },
    { id: 'read-only', label: '只读模式', sub: '仅读取分析，不修改文件', color: '#94A3B8' },
  ];
  const [permissionMode, setPermissionMode] = useState<string>(plugin.permissionMode || nativePerms[0].id);
  const activePermObj = nativePerms.find((p) => p.id === permissionMode) || nativePerms[0];

  const [liveQuota, setLiveQuota] = useState<ExternalAgentQuota | null>(plugin.quota || null);
  const [quotaLoading, setQuotaLoading] = useState(false);

  const allModels = Array.from(
    new Set(
      fetchedModels.length > 0
        ? [modelDraft, ...fetchedModels]
        : [
            ...(modelDraft ? [modelDraft] : []),
            ...(plugin.availableModels || []),
            ...(plugin.availableModels?.length ? [] : [plugin.defaultModel]),
          ]
    )
  ).filter(Boolean);

  const stopLoginPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const refreshSessions = async (pluginId: string) => {
    try {
      const r = await listExternalAgentSessionsApi(pluginId);
      setSessions(r.sessions || []);
      setTotalSessions(r.total || 0);
    } catch {
      setSessions([]);
      setTotalSessions(0);
    }
  };

  const refreshQuota = async (pluginId: string, live = true) => {
    if (pluginId !== 'codex') {
      setLiveQuota(null);
      return;
    }
    setQuotaLoading(true);
    try {
      const q = await getExternalAgentQuotaApi('codex', live);
      setLiveQuota(q);
    } catch {
      // keep existing
    } finally {
      setQuotaLoading(false);
    }
  };

  useEffect(() => {
    stopLoginPolling();
    prevSignedInRef.current = plugin.signedIn;
    setMessages(msgStoreRef.current[plugin.id] || []);
    setActiveSessionId(null);
    setModelDraft(plugin.modelId || plugin.defaultModel);
    setBaseUrlDraft(plugin.baseUrl || plugin.defaultBaseUrl);
    setProxyDraft(plugin.proxy || '');
    setApiKeyDraft('');
    setFetchedModels([]);
    setConfigTab(plugin.hasApiKey ? 'api' : 'official');
    setOpenMenu('none');
    setAgentMode(plugin.agentMode || plugin.reasoningEffort || plugin.nativeModes?.[0]?.id || 'high');
    setPermissionMode(plugin.permissionMode || plugin.nativePermissions?.[0]?.id || 'workspace-write');
    setShowAllSessions(false);
    setHistoryDrawerOpen(false);
    setAccountDrawerOpen(false);
    setQuotaPopoverOpen(false);
    setLoginWaiting(false);
    setDeviceCode(null);
    setLoginUrl(null);
    setLoginQrDataUrl(null);
    setLoginNeedsCodeInput(false);
    setLoginCodeInput('');
    setStatusBanner(null);
    setLiveQuota(plugin.quota || null);
    void refreshSessions(plugin.id);
    if (plugin.id === 'codex' && plugin.signedIn) {
      void refreshQuota('codex', true);
    }
    return () => stopLoginPolling();
  }, [plugin.id]);

  // 官方账号已登录时立即结束等待态；若由未登录变为已登录（任意智能体，含后台监听/轮询/SSE 推送），
  // 立即提示登录成功并自动刷新账号信息与（Codex）配额，工作台无需手动刷新。
  useEffect(() => {
    setModelDraft(plugin.modelId || plugin.defaultModel);
    setProxyDraft(plugin.proxy || '');
    if (plugin.quota) setLiveQuota(plugin.quota);
  }, [plugin.modelId, plugin.proxy, plugin.quota]);

  useEffect(() => {
    const wasSignedIn = prevSignedInRef.current;
    prevSignedInRef.current = plugin.signedIn;
    if (!plugin.signedIn) return;
    stopLoginPolling();
    setLoginWaiting(false);
    setDeviceCode(null);
    setLoginUrl(null);
    setLoginQrDataUrl(null);
    setLoginNeedsCodeInput(false);
    setLoginCodeInput('');
    if (!wasSignedIn) {
      setStatusBanner({
        ok: true,
        text: isZh
          ? `登录成功，工作台已自动刷新：${plugin.accountLabel || plugin.name}`
          : `Signed in — workbench refreshed automatically (${plugin.accountLabel || plugin.name})`,
      });
      if (plugin.id === 'codex') void refreshQuota('codex', true);
    }
  }, [plugin.signedIn]);

  // 登录结果由智能体网关事件推送（覆盖全部智能体）：成功时立刻刷新并结束等待态，失败/取消立即给出明确反馈
  const handleRefreshRef = useRef<(silent?: boolean) => Promise<void>>(async () => {});
  useEffect(() => {
    const es = subscribeBridge();
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type !== 'event') return;
        // 所有智能体通用：后台监听/其他窗口修改账号状态后广播完整插件列表，工作台自动同步
        if (msg.event === 'agent_plugins_updated' && Array.isArray(msg.plugins)) {
          const list = msg.plugins as ExternalAgentPlugin[];
          onPluginUpdated(list);
          const mine = list.find((p) => p.id === plugin.id);
          if (mine?.signedIn) {
            stopLoginPolling();
            setLoginWaiting(false);
            setDeviceCode(null);
            setLoginUrl(null);
            setLoginQrDataUrl(null);
            setLoginNeedsCodeInput(false);
            setLoginCodeInput('');
          }
          return;
        }
        if (msg.event === 'agent_login_completed' && msg.pluginId === plugin.id) {
          stopLoginPolling();
          setLoginWaiting(false);
          setDeviceCode(null);
          setLoginUrl(null);
          setLoginQrDataUrl(null);
          setLoginNeedsCodeInput(false);
          setLoginCodeInput('');
          if (msg.success) {
            setStatusBanner({
              ok: true,
              text: isZh
                ? `登录成功，工作台已自动刷新：${String(msg.accountLabel || plugin.name)}`
                : `Signed in — workbench refreshed (${String(msg.accountLabel || plugin.name)})`,
            });
          }
          void handleRefreshRef.current(true);
          return;
        }
        if (plugin.id !== 'deepseek-harness') return;
        if (msg.event === 'deepseek_login') {
          stopLoginPolling();
          setLoginWaiting(false);
          setLoginUrl(null);
          if (msg.success) {
            setStatusBanner({ ok: true, text: isZh ? 'DeepSeek 官方账号登录成功，正在同步账户信息与原生模型…' : 'DeepSeek signed in, syncing models…' });
            void handleRefreshRef.current(true);
          } else if (msg.cancelled) {
            setStatusBanner({ ok: false, text: isZh ? '已取消 DeepSeek 账号登录' : 'Sign-in cancelled' });
          } else {
            setStatusBanner({ ok: false, text: String(msg.error || (isZh ? 'DeepSeek 登录未完成' : 'Sign-in failed')) });
          }
          return;
        }
        if (msg.event === 'deepseek_account_updated') {
          stopLoginPolling();
          setLoginWaiting(false);
          setLoginUrl(null);
          void handleRefreshRef.current(true);
          setStatusBanner({ ok: true, text: isZh ? 'DeepSeek 官方账号已同步（额度与原生模型已就绪）' : 'DeepSeek account & models synced' });
        }
      } catch {
        // 忽略无法解析的事件帧
      }
    };
    return () => es.close();
  }, [plugin.id, isZh]);

  // 浏览器切回工作台窗口时立即检测一次登录状态（兜底任意插件 OAuth 回跳）
  useEffect(() => {
    if (plugin.signedIn && !loginWaiting) return;
    const onResume = () => {
      if (document.visibilityState === 'hidden') return;
      void handleRefreshRef.current(true);
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [plugin.id, plugin.signedIn, loginWaiting]);

  const updatePluginMessages = (updater: (prev: ExtMsg[]) => ExtMsg[]) => {
    setMessages((prev) => {
      const next = updater(prev);
      msgStoreRef.current[plugin.id] = next;
      return next;
    });
  };

  const handleOpenSession = async (s: ExternalAgentSessionSummary) => {
    setLoadingSession(true);
    setHistoryDrawerOpen(false);
    try {
      const r = await readExternalAgentSessionApi(plugin.id, s.id);
      const loaded: ExtMsg[] = (r.messages || []).map((m) => ({
        ...m,
        codeBlock: m.role === 'assistant' ? extractCode(m.text) : null,
      }));
      setActiveSessionId(s.id);
      updatePluginMessages(() => loaded);
    } catch {
      // ignore
    } finally {
      setLoadingSession(false);
    }
  };

  const handleNewChat = () => {
    setActiveSessionId(null);
    setHistoryDrawerOpen(false);
    setStatusBanner(null);
    updatePluginMessages(() => []);
    void refreshSessions(plugin.id);
  };

  const handleRefreshStatus = async (silent = false) => {
    try {
      const latest = await listExternalAgentPlugins();
      onPluginUpdated(latest);
      const hit = latest.find((p) => p.id === plugin.id);
      if (hit?.signedIn) {
        stopLoginPolling();
        setLoginWaiting(false);
        setDeviceCode(null);
        if (!silent) {
          setStatusBanner({ ok: true, text: isZh ? `已登录：${hit.accountLabel}` : `Signed in: ${hit.accountLabel}` });
        }
        if (plugin.id === 'codex') void refreshQuota('codex', true);
      } else if (!silent) {
        setStatusBanner({
          ok: false,
          text: isZh ? '暂未检测到账号凭据，请在弹出的官方登录窗口完成授权后重试。' : 'Not signed in yet.',
        });
      }
    } catch (e) {
      if (!silent) setStatusBanner({ ok: false, text: String(e) });
    }
  };
  handleRefreshRef.current = handleRefreshStatus;

  /** DeepSeek 官方账号退出：清空网关凭据后立即刷新插件与模型状态 */
  const handleDeepSeekLogout = async () => {
    setStatusBanner(null);
    stopLoginPolling();
    setLoginWaiting(false);
    try {
      await kernelCommand('deepseek_logout', {});
      const latest = await listExternalAgentPlugins();
      onPluginUpdated(latest);
      setStatusBanner({ ok: true, text: isZh ? '已退出 DeepSeek 官方账号' : 'Signed out of DeepSeek' });
    } catch (e) {
      setStatusBanner({ ok: false, text: String(e instanceof Error ? e.message : e) });
    }
  };

  const handleTriggerOfficialLogin = async () => {
    setStatusBanner(null);
    setLoginWaiting(true);
    setDeviceCode(null);
    setLoginUrl(null);
    setLoginQrDataUrl(null);
    setLoginNeedsCodeInput(false);
    setLoginCodeInput('');
    try {
      if (proxyDraft.trim() !== (plugin.proxy || '')) {
        const updated = await saveExternalAgentPluginConfig({ id: plugin.id, enabled: true, proxy: proxyDraft.trim() });
        onPluginUpdated(updated);
      }
      const res = await loginExternalAgentPlugin(plugin.id, proxyDraft.trim() || undefined);
      setStatusBanner({ ok: res.ok, text: res.message });
      if (!res.ok) {
        // 网关明确拒绝时立即结束等待，避免界面一直停在「等待授权」
        setLoginWaiting(false);
        setLoginUrl(null);
        setLoginQrDataUrl(null);
        setLoginNeedsCodeInput(false);
        return;
      }
      if (res.deviceCode) setDeviceCode(res.deviceCode);
      if (res.url) {
        setLoginUrl(res.url);
      }
      if (res.qrDataUrl) setLoginQrDataUrl(res.qrDataUrl);
      if (res.needsCodeInput) setLoginNeedsCodeInput(true);
      if (res.polling) {
        stopLoginPolling();
        // 先立即检查一次：本机客户端可能早已登录，只是工作台此前未识别
        void handleRefreshStatus(true);
        let ticks = 0;
        pollTimerRef.current = window.setInterval(() => {
          ticks += 1;
          void handleRefreshStatus(true);
          if (ticks >= 240) {
            stopLoginPolling();
            setLoginWaiting(false);
          }
        }, 2500);
      }
    } catch (e) {
      setLoginWaiting(false);
      setStatusBanner({ ok: false, text: String(e instanceof Error ? e.message : e) });
    }
  };

  const handleSubmitLoginCode = async () => {
    const code = loginCodeInput.trim();
    if (!code) {
      setStatusBanner({ ok: false, text: isZh ? '请先粘贴浏览器授权页显示的授权码或回调链接。' : 'Paste the authorization code first.' });
      return;
    }
    setLoginSubmitting(true);
    try {
      const res = await submitExternalAgentLoginCode(plugin.id, code);
      setStatusBanner({ ok: res.ok, text: res.message });
      if (res.ok) setLoginCodeInput('');
    } catch (e) {
      setStatusBanner({ ok: false, text: String(e instanceof Error ? e.message : e) });
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handleCancelLoginModal = async () => {
    try { await cancelExternalAgentLogin(plugin.id); } catch {}
    stopLoginPolling();
    setLoginWaiting(false);
    setLoginQrDataUrl(null);
    setLoginNeedsCodeInput(false);
    setLoginCodeInput('');
    setLoginUrl(null);
    setDeviceCode(null);
    setStatusBanner({ ok: false, text: isZh ? '已取消本次登录。' : 'Sign-in cancelled.' });
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setStatusBanner(null);
    try {
      const res = await fetchExternalPluginModelsApi({
        id: plugin.id,
        baseUrl: baseUrlDraft.trim(),
        apiKey: apiKeyDraft.trim() || undefined,
      });
      const list = res.models || [];
      setFetchedModels(list);
      if (list.length) {
        if (!list.includes(modelDraft)) setModelDraft(list[0]);
        const latest = await listExternalAgentPlugins();
        onPluginUpdated(latest);
        setStatusBanner({ ok: true, text: isZh ? `已拉取全部 ${list.length} 个真实可用模型` : `Loaded ${list.length} models` });
      } else {
        setStatusBanner({ ok: false, text: isZh ? '接口未返回模型列表，请检查地址或手动填写模型 ID' : 'No models returned' });
      }
    } catch (e) {
      setStatusBanner({ ok: false, text: String(e instanceof Error ? e.message : e) });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleSaveApiConfig = async (runTest: boolean) => {
    setTestingApi(true);
    setStatusBanner(null);
    try {
      const next = await saveExternalAgentPluginConfig({
        id: plugin.id,
        enabled: true,
        baseUrl: baseUrlDraft.trim(),
        modelId: modelDraft.trim(),
        proxy: proxyDraft.trim(),
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
      });
      onPluginUpdated(next);
      const sentKey = apiKeyDraft.trim();
      setApiKeyDraft('');
      if (runTest) {
        const tr = await testExternalAgentPluginApi({
          id: plugin.id,
          baseUrl: baseUrlDraft.trim(),
          modelId: modelDraft.trim(),
          proxy: proxyDraft.trim(),
          ...(sentKey ? { apiKey: sentKey } : {}),
        });
        setStatusBanner({ ok: tr.ok, text: tr.message });
      } else {
        setStatusBanner({ ok: true, text: isZh ? '第三方 API 配置已保存，可直接执行任务。' : 'API config saved.' });
      }
    } catch (e) {
      setStatusBanner({ ok: false, text: String(e instanceof Error ? e.message : e) });
    } finally {
      setTestingApi(false);
    }
  };

  const handleClearApiConfig = async () => {
    try {
      const next = await saveExternalAgentPluginConfig({
        id: plugin.id,
        apiKey: '',
        baseUrl: plugin.defaultBaseUrl,
      });
      onPluginUpdated(next);
      setFetchedModels([]);
      setBaseUrlDraft(plugin.defaultBaseUrl);
      setConfigTab('official');
      setStatusBanner({ ok: true, text: isZh ? '已清除第三方 API，切回官方原生模式。' : 'Reverted to official mode.' });
    } catch (e) {
      setStatusBanner({ ok: false, text: String(e) });
    }
  };

  const handleSaveProxy = async () => {
    try {
      const updated = await saveExternalAgentPluginConfig({ id: plugin.id, proxy: proxyDraft.trim() });
      onPluginUpdated(updated);
      setStatusBanner({ ok: true, text: isZh ? '代理设置已保存' : 'Proxy saved' });
    } catch (e) {
      setStatusBanner({ ok: false, text: String(e) });
    }
  };

  const handleSend = async () => {
    const q = input.trim();
    if (!q || busy) return;
    setInput('');
    setStatusBanner(null);
    setHistoryDrawerOpen(false);
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const historyPayload = messages.slice(-10).map((m) => ({ role: m.role, content: m.text }));
    const assistantId = `a_${Date.now() + 1}`;
    updatePluginMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, role: 'user', text: q, timestamp: now },
      { id: assistantId, role: 'assistant', text: '', thinking: '', tools: [], streaming: true, timestamp: now },
    ]);
    setBusy(true);
    const patchAssistant = (updater: (m: ExtMsg) => ExtMsg) => {
      updatePluginMessages((prev) => prev.map((m) => (m.id === assistantId ? updater(m) : m)));
    };
    try {
      const res = await runExternalAgentPluginStream(
        {
          id: plugin.id,
          prompt: q,
          modelId: modelDraft.trim() || undefined,
          history: historyPayload,
          reasoningEffort: agentMode,
          sessionId: activeSessionId || undefined,
          permissionMode,
        },
        (evt: ExternalAgentStreamEvent) => {
          switch (evt.type) {
            case 'thinking':
              if (evt.text) patchAssistant((m) => ({ ...m, thinking: (m.thinking || '') + String(evt.text) }));
              break;
            case 'text':
              if (evt.text) patchAssistant((m) => ({ ...m, text: (m.text || '') + String(evt.text) }));
              break;
            case 'tool_start':
              patchAssistant((m) => {
                const tools = [...(m.tools || [])];
                const entry: ExternalAgentToolCall = {
                  callId: String(evt.callId || `tool_${Date.now()}`),
                  name: String(evt.name || 'tool'),
                  arguments: evt.arguments,
                  status: 'running',
                };
                const idx = tools.findIndex((t) => t.callId === entry.callId);
                if (idx >= 0) tools[idx] = entry;
                else tools.push(entry);
                return { ...m, tools };
              });
              break;
            case 'tool_end':
              patchAssistant((m) => ({
                ...m,
                tools: (m.tools || []).map((t) =>
                  t.callId === String(evt.callId)
                    ? {
                        ...t,
                        result: typeof evt.result === 'string' ? evt.result : JSON.stringify(evt.result ?? ''),
                        isError: Boolean(evt.isError),
                        status: evt.isError ? ('error' as const) : ('done' as const),
                      }
                    : t
                ),
              }));
              break;
            default:
              break;
          }
        }
      );
      if (res.sessionId) setActiveSessionId(res.sessionId);
      patchAssistant((m) => {
        const finalText = res.text || m.text || '(empty)';
        return {
          ...m,
          text: finalText,
          codeBlock: extractCode(finalText),
          mode: res.mcpAttached ? `${res.mode} + GIS MCP` : res.mode,
          streaming: false,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
      });
      void refreshSessions(plugin.id);
      if (plugin.id === 'codex') void refreshQuota('codex', true);
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e).replace(/^Error:\s*/i, '');
      setStatusBanner({ ok: false, text: msg });
      // 失败且没有任何过程/回复时移除空白占位气泡；否则保留已流出的思考与执行步骤
      updatePluginMessages((prev) => {
        const target = prev.find((m) => m.id === assistantId);
        if (target && !target.text && !target.thinking && !(target.tools && target.tools.length)) {
          return prev.filter((m) => m.id !== assistantId);
        }
        return prev.map((m) => (m.id === assistantId ? { ...m, streaming: false } : m));
      });
    } finally {
      setBusy(false);
    }
  };

  const visibleRecent = showAllSessions ? sessions : sessions.slice(0, 3);

  // Check if Codex weekly/5h limit is currently exhausted (not yet past resetsAt)
  const nowSec = Math.floor(Date.now() / 1000);
  const codexPrimaryExhausted =
    plugin.id === 'codex' &&
    liveQuota?.primary &&
    liveQuota.primary.usedPercent >= 100 &&
    (!liveQuota.primary.resetsAt || liveQuota.primary.resetsAt > nowSec);
  const codexSecondaryExhausted =
    plugin.id === 'codex' &&
    liveQuota?.secondary &&
    liveQuota.secondary.usedPercent >= 100 &&
    (!liveQuota.secondary.resetsAt || liveQuota.secondary.resetsAt > nowSec);
  const codexLimitExhausted = Boolean(codexSecondaryExhausted || codexPrimaryExhausted);
  const codexExhaustedResetAt = codexSecondaryExhausted
    ? liveQuota?.secondary?.resetsAt
    : liveQuota?.primary?.resetsAt;

  return (
    <div className="agent-pane vsc-ext-pane">
      {/* 1:1 Authentic VS Code Agent Sub-Header: clean `聊天 ●` + optional Codex quota pill, never clipping right actions! */}
      <div className="vsc-ext-subheader">
        <div className="vsc-ext-sub-left" style={{ minWidth: 0, overflow: 'hidden' }}>
          <span style={{ flexShrink: 0 }}>{isZh ? '聊天' : 'Chat'}</span>
          <span
            className={`vsc-ext-auth-dot ${plugin.signedIn ? 'ok' : 'warn'}`}
            title={plugin.accountLabel || (plugin.signedIn ? '已登录' : '未登录')}
          />
          {/* Live Codex Quota Pill right in the header! */}
          {plugin.id === 'codex' && plugin.signedIn && liveQuota?.available && (
            <button
              type="button"
              className={`codex-quota-pill ${codexLimitExhausted ? 'exhausted' : ''}`}
              onClick={() => {
                setQuotaPopoverOpen((v) => !v);
                setAccountDrawerOpen(false);
                setHistoryDrawerOpen(false);
              }}
              title={isZh ? '查看 Codex 实时账号额度与重置时间' : 'View Codex Account Quota'}
            >
              <Gauge size={11} />
              <span>
                {liveQuota.planType ? `${liveQuota.planType.toUpperCase()} · ` : ''}
                {liveQuota.primary ? `5h ${liveQuota.primary.remainingPercent}%` : ''}
                {liveQuota.secondary ? ` · 7d ${liveQuota.secondary.remainingPercent}%` : ''}
              </span>
            </button>
          )}
        </div>
        <div className="vsc-ext-sub-actions" style={{ flexShrink: 0 }}>
          <button
            type="button"
            className={`icon-btn ${historyDrawerOpen ? 'active' : ''}`}
            onClick={() => {
              setHistoryDrawerOpen((v) => !v);
              setAccountDrawerOpen(false);
              setQuotaPopoverOpen(false);
              void refreshSessions(plugin.id);
            }}
            title={isZh ? `历史会话 (${totalSessions})` : `History (${totalSessions})`}
          >
            <Clock size={13} />
          </button>
          <button
            type="button"
            className={`icon-btn ${accountDrawerOpen ? 'active' : ''}`}
            onClick={() => {
              setAccountDrawerOpen((v) => !v);
              setHistoryDrawerOpen(false);
              setQuotaPopoverOpen(false);
            }}
            title={isZh ? '账号与原生设置' : 'Account & Settings'}
          >
            <Settings size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={handleNewChat}
            title={isZh ? '新建会话' : 'New Chat'}
          >
            <SquarePen size={13} />
          </button>
        </div>
      </div>

      {/* Codex Live Quota Detail Card (toggled from header pill) */}
      {plugin.id === 'codex' && quotaPopoverOpen && liveQuota && (
        <div className="codex-quota-card">
          <div className="codex-quota-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <Gauge size={13} color="#10A37F" />
              <span>Codex 账号额度</span>
              {liveQuota.planType && (
                <span className="interp-badge kind-conda">{liveQuota.planType.toUpperCase()}</span>
              )}
            </span>
            <div style={{ display: 'inline-flex', gap: 4 }}>
              <button
                type="button"
                className="icon-btn"
                disabled={quotaLoading}
                onClick={() => void refreshQuota('codex', true)}
                title="实时刷新额度"
              >
                <RefreshCw size={12} className={quotaLoading ? 'spin' : ''} />
              </button>
              <button type="button" className="icon-btn" onClick={() => setQuotaPopoverOpen(false)}>
                <X size={12} />
              </button>
            </div>
          </div>
          {liveQuota.accountEmail && (
            <div className="codex-quota-sub">{liveQuota.accountEmail}</div>
          )}
          {liveQuota.primary && (
            <div className="codex-quota-row">
              <div className="codex-quota-row-top">
                <span>5 小时速率窗口</span>
                <span className="mono">
                  剩余 {liveQuota.primary.remainingPercent}%（已用 {liveQuota.primary.usedPercent}%）
                </span>
              </div>
              <div className="codex-quota-bar">
                <div
                  className={`codex-quota-fill ${liveQuota.primary.usedPercent >= 90 ? 'danger' : liveQuota.primary.usedPercent >= 70 ? 'warn' : ''}`}
                  style={{ width: `${liveQuota.primary.usedPercent}%` }}
                />
              </div>
              {liveQuota.primary.resetsAt && (
                <div className="codex-quota-reset">重置时间：{formatResetTimestamp(liveQuota.primary.resetsAt, isZh)}</div>
              )}
            </div>
          )}
          {liveQuota.secondary && (
            <div className="codex-quota-row">
              <div className="codex-quota-row-top">
                <span>7 天周期额度</span>
                <span className="mono">
                  剩余 {liveQuota.secondary.remainingPercent}%（已用 {liveQuota.secondary.usedPercent}%）
                </span>
              </div>
              <div className="codex-quota-bar">
                <div
                  className={`codex-quota-fill ${liveQuota.secondary.usedPercent >= 90 ? 'danger' : liveQuota.secondary.usedPercent >= 70 ? 'warn' : ''}`}
                  style={{ width: `${liveQuota.secondary.usedPercent}%` }}
                />
              </div>
              {liveQuota.secondary.resetsAt && (
                <div className="codex-quota-reset">重置时间：{formatResetTimestamp(liveQuota.secondary.resetsAt, isZh)}</div>
              )}
            </div>
          )}
          <div className="codex-quota-foot">
            <span>
              来源：{liveQuota.source === 'live_api' ? 'OpenAI 实时接口' : '本机 Codex 会话实时同步'}
            </span>
            {liveQuota.credits && (
              <span>附加额度：{liveQuota.credits.unlimited ? '无限' : `$${liveQuota.credits.balance}`}</span>
            )}
          </div>
        </div>
      )}

      {/* Collapsible Full History Drawer */}
      {historyDrawerOpen && (
        <div className="vsc-ext-history-drawer">
          <div className="vsc-ext-history-head">
            <span>
              {plugin.name} · {isZh ? `本地会话 (${totalSessions})` : `Threads (${totalSessions})`}
            </span>
            <button className="icon-btn" onClick={() => setHistoryDrawerOpen(false)}>
              <X size={12} />
            </button>
          </div>
          {sessions.length === 0 ? (
            <div className="vsc-ext-history-empty">{isZh ? '暂无历史会话' : 'No threads yet'}</div>
          ) : (
            <div className="vsc-ext-thread-list" style={{ maxHeight: 240, overflowY: 'auto' }}>
              {sessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`vsc-ext-thread-row ${activeSessionId === s.id ? 'active' : ''}`}
                  onClick={() => void handleOpenSession(s)}
                >
                  <span className="vsc-ext-thread-title" title={s.title}>
                    {s.title}
                  </span>
                  <span className="vsc-ext-thread-age">{formatRelativeAge(s.mtimeMs, isZh)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Two-Mode Account & Settings Drawer: Tab 1 Official Native Account/CLI | Tab 2 Third-Party API / Relay (All 8 Agents!) */}
      {accountDrawerOpen && (
        <div className="ext-agent-config">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <div style={{ display: 'inline-flex', gap: 4 }}>
              <button
                type="button"
                className={`btn compact-btn ${configTab === 'official' ? 'btn-primary' : ''}`}
                onClick={() => setConfigTab('official')}
              >
                <Terminal size={11} />
                <span>官方账号</span>
              </button>
              <button
                type="button"
                className={`btn compact-btn ${configTab === 'api' ? 'btn-primary' : ''}`}
                onClick={() => setConfigTab('api')}
              >
                <KeyRound size={11} />
                <span>第三方 API / 中转站</span>
              </button>
            </div>
            <button className="icon-btn" onClick={() => setAccountDrawerOpen(false)}>
              <X size={12} />
            </button>
          </div>

          {configTab === 'official' ? (
            <>
              <div
                style={{
                  padding: '7px 9px',
                  borderRadius: 6,
                  fontSize: 11.5,
                  background: plugin.signedIn ? 'rgba(16,185,129,0.1)' : 'rgba(148,163,184,0.08)',
                  border: `1px solid ${plugin.signedIn ? 'rgba(16,185,129,0.32)' : 'var(--border-subtle)'}`,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 7,
                  marginBottom: 8,
                }}
              >
                <CheckCircle2 size={14} color={plugin.signedIn ? '#34D399' : '#94A3B8'} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {plugin.accountLabel}
                  </div>
                  {(plugin.cliPath || plugin.desktopAppPath) && (
                    <div style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {plugin.cliPath || plugin.desktopAppPath}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary compact-btn"
                  onClick={() => void handleTriggerOfficialLogin()}
                >
                  <LogIn size={11} />
                  <span>{plugin.signedIn ? '切换 / 重新登录' : plugin.loginButtonLabel || `登录 ${plugin.name}`}</span>
                </button>
                {plugin.desktopAppPath && !['trae', 'doubao'].includes(plugin.id) && (
                  <button
                    type="button"
                    className="btn compact-btn"
                    onClick={async () => {
                      try {
                        const r = await openExternalDesktopAppApi(plugin.id);
                        setStatusBanner({ ok: r.ok, text: r.message });
                      } catch (e) {
                        setStatusBanner({ ok: false, text: String(e) });
                      }
                    }}
                  >
                    <ExternalLink size={11} />
                    <span>打开客户端</span>
                  </button>
                )}
                <button type="button" className="btn compact-btn" onClick={() => void handleRefreshStatus(false)}>
                  <RefreshCw size={11} />
                  <span>刷新状态</span>
                </button>
                {plugin.id === 'deepseek-harness' && plugin.signedIn && (
                  <button type="button" className="btn compact-btn" onClick={() => void handleDeepSeekLogout()}>
                    <LogIn size={11} style={{ transform: 'rotate(180deg)' }} />
                    <span>退出登录</span>
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  className="prop-input"
                  style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 11, height: 26 }}
                  placeholder="本地代理（可选，如 http://127.0.0.1:7890）"
                  value={proxyDraft}
                  onChange={(e) => setProxyDraft(e.target.value)}
                />
                <button type="button" className="btn compact-btn" onClick={() => void handleSaveProxy()}>
                  保存代理
                </button>
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className="tb-field">
                <span className="prop-label">API Base URL（官方或任意第三方中转站）</span>
                <input
                  className="prop-input"
                  style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}
                  value={baseUrlDraft}
                  onChange={(e) => setBaseUrlDraft(e.target.value)}
                  placeholder="https://api.example.com/v1"
                />
              </label>

              <label className="tb-field">
                <span className="prop-label">
                  API Key{plugin.hasApiKey ? '（已保存，留空保持不变）' : ''}
                </span>
                <input
                  className="prop-input"
                  type="password"
                  style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}
                  placeholder={plugin.hasApiKey ? '••••••••••••••••' : 'sk-...'}
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                />
              </label>

              <label className="tb-field">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span className="prop-label">模型 ID（共 {allModels.length} 个）</span>
                  <button
                    type="button"
                    className="btn compact-btn"
                    style={{ height: 19, padding: '0 6px', fontSize: 10 }}
                    disabled={fetchingModels}
                    onClick={() => void handleFetchModels()}
                  >
                    <RefreshCw size={10} className={fetchingModels ? 'spin' : ''} />
                    <span>{fetchingModels ? '拉取中...' : '自动拉取全部模型'}</span>
                  </button>
                </div>
                <input
                  className="prop-input"
                  style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}
                  value={modelDraft}
                  onChange={(e) => setModelDraft(e.target.value)}
                  placeholder="点击右上角拉取或手动输入模型 ID"
                />
              </label>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 2 }}>
                {plugin.hasApiKey ? (
                  <button type="button" className="btn compact-btn" onClick={() => void handleClearApiConfig()} title="清除第三方 Key 并恢复官方模式">
                    <Trash2 size={11} />
                    <span>切回官方</span>
                  </button>
                ) : (
                  <span />
                )}
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  <button type="button" className="btn compact-btn" disabled={testingApi} onClick={() => void handleSaveApiConfig(false)}>
                    仅保存
                  </button>
                  <button type="button" className="btn btn-primary compact-btn" disabled={testingApi} onClick={() => void handleSaveApiConfig(true)}>
                    <Wifi size={11} />
                    <span>{testingApi ? '验证中...' : '测试并保存'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Status Notice Banner */}
      {statusBanner && (
        <div
          style={{
            margin: '6px 10px 0',
            padding: '7px 9px',
            borderRadius: 6,
            fontSize: 11,
            lineHeight: 1.5,
            background: statusBanner.ok ? 'rgba(16,185,129,0.12)' : 'rgba(244,63,94,0.12)',
            border: `1px solid ${statusBanner.ok ? 'rgba(16,185,129,0.32)' : 'rgba(244,63,94,0.32)'}`,
            color: statusBanner.ok ? '#34D399' : '#FDA4AF',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 6,
          }}
        >
          <div style={{ flex: 1 }}>
            {statusBanner.text}
            {deviceCode && (
              <div style={{ marginTop: 4, fontFamily: 'var(--font-mono)', fontSize: 13, fontWeight: 700, color: '#F8FAFC', letterSpacing: 1.5 }}>
                授权码：{deviceCode}
              </div>
            )}
            {loginUrl && (
              <div style={{ marginTop: 6 }}>
                <a
                  href={loginUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary compact-btn"
                  style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                >
                  <ExternalLink size={11} />
                  <span>{isZh ? '在浏览器打开官方授权页' : 'Open Official Sign-In Page'}</span>
                </a>
              </div>
            )}
          </div>
          <button className="icon-btn" onClick={() => setStatusBanner(null)}>
            <X size={11} />
          </button>
        </div>
      )}

      {/* Main Stage: Clean Native Sign-In Screen (when NOT signed in) OR Authentic VS Code Chat Stage */}
      {!plugin.signedIn ? (
        <div className="vsc-native-login-stage">
          <div className="vsc-native-login-card">
            <div className="vsc-native-login-logo">
              <AgentBrandIcon id={plugin.id} size={42} />
            </div>
            <div className="vsc-native-login-title">{plugin.name}</div>
            <div className="vsc-native-login-desc">{isZh ? plugin.descZh : plugin.descEn}</div>

            <button
              type="button"
              className="vsc-native-login-btn"
              style={{ background: plugin.color, opacity: loginWaiting ? 0.86 : 1 }}
              disabled={loginWaiting && plugin.id === 'deepseek-harness'}
              onClick={() => void handleTriggerOfficialLogin()}
            >
              <ExternalLink size={14} />
              <span>
                {loginWaiting
                  ? isZh
                    ? '等待浏览器官方授权完成...'
                    : 'Waiting for browser sign-in...'
                  : plugin.loginButtonLabel || (isZh ? `使用 ${plugin.name} 账号登录` : `Sign in with ${plugin.name}`)}
              </span>
            </button>

            {loginWaiting && plugin.id === 'deepseek-harness' && (
              <button
                type="button"
                className="vsc-native-login-secondary"
                onClick={() => void handleTriggerOfficialLogin()}
              >
                <RefreshCw size={11} />
                <span>{isZh ? '页面异常？取消旧授权并重新弹出登录页' : 'Restart sign-in'}</span>
              </button>
            )}

            {!plugin.cliDetected && !plugin.desktopAppPath && plugin.installHint && (
              <div
                style={{
                  width: '100%',
                  padding: '6px 8px',
                  borderRadius: 6,
                  background: 'var(--bg-elevated)',
                  border: '1px dashed var(--border-strong)',
                  fontSize: 10.5,
                  color: 'var(--text-secondary)',
                  textAlign: 'left',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <span style={{ fontFamily: 'var(--font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {plugin.installHint}
                </span>
                <button
                  type="button"
                  className="btn compact-btn"
                  style={{ height: 20, padding: '0 6px', fontSize: 10, flexShrink: 0 }}
                  onClick={() => {
                    void navigator.clipboard?.writeText(plugin.installHint);
                    setStatusBanner({ ok: true, text: isZh ? `已复制安装命令：${plugin.installHint}` : `Copied: ${plugin.installHint}` });
                  }}
                >
                  {isZh ? '复制' : 'Copy'}
                </button>
              </div>
            )}

            <button
              type="button"
              className="vsc-native-login-secondary"
              onClick={() => void handleRefreshStatus(false)}
            >
              <RefreshCw size={11} className={loginWaiting ? 'spin' : ''} />
              <span>{isZh ? '已完成登录？立即同步本机账号' : 'Already signed in? Refresh status'}</span>
            </button>

            <button
              type="button"
              className="vsc-native-login-secondary"
              onClick={() => {
                setConfigTab('api');
                setAccountDrawerOpen(true);
              }}
            >
              <KeyRound size={11} />
              <span>{isZh ? '或配置第三方 API / 中转站接入' : 'Or configure 3rd-party API'}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="agent-messages" style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
            {loadingSession ? (
              <div style={{ padding: 24, textAlign: 'center', fontSize: 11.5, color: 'var(--text-muted)' }}>
                {isZh ? '正在读取本地会话记录...' : 'Loading thread...'}
              </div>
            ) : messages.length === 0 ? (
              <div className="vsc-ext-empty-stage">
                {sessions.length > 0 && (
                  <div className="vsc-ext-recent-block">
                    <div className="vsc-ext-thread-list">
                      {visibleRecent.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className="vsc-ext-thread-row"
                          onClick={() => void handleOpenSession(s)}
                        >
                          <span className="vsc-ext-thread-title" title={s.title}>
                            {s.title}
                          </span>
                          <span className="vsc-ext-thread-age">{formatRelativeAge(s.mtimeMs, isZh)}</span>
                        </button>
                      ))}
                    </div>
                    {totalSessions > 3 && (
                      <button
                        type="button"
                        className="vsc-ext-show-all"
                        onClick={() => setShowAllSessions((v) => !v)}
                      >
                        {showAllSessions
                          ? isZh
                            ? '收起'
                            : 'Show less'
                          : isZh
                          ? `查看全部（${totalSessions} 个）`
                          : `View all (${totalSessions})`}
                      </button>
                    )}
                  </div>
                )}

                <div className="vsc-ext-watermark">
                  <div style={{ opacity: 0.25 }}>
                    <AgentBrandIcon id={plugin.id} size={42} monochrome />
                  </div>
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={`agent-msg ${m.role}`}>
                  <div className="agent-msg-meta">
                    <span>{m.role === 'user' ? (isZh ? '你' : 'You') : plugin.name}</span>
                    <span>{m.timestamp}</span>
                  </div>

                  {/* 思考过程：与原生 Monster Hero 内核一致的折叠思考框 */}
                  {m.role === 'assistant' && m.thinking && (
                    <div className="thinking-box">
                      <button
                        type="button"
                        className="thinking-toggle"
                        onClick={() => setExpandedThinking((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                      >
                        {expandedThinking[m.id] ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <span>{isZh ? '思考过程' : 'Thinking'}</span>
                      </button>
                      {expandedThinking[m.id] && <div className="thinking-body">{m.thinking}</div>}
                    </div>
                  )}

                  {/* 执行过程：工具调用步骤卡片（运行中 / 完成 / 失败） */}
                  {m.role === 'assistant' && m.tools && m.tools.length > 0 && (
                    <div className="tool-list">
                      {m.tools.map((tl) => {
                        const open = Boolean(expandedTools[tl.callId]);
                        return (
                          <div key={tl.callId} className={`tool-card ${tl.status}`}>
                            <button
                              type="button"
                              className="tool-card-head"
                              onClick={() => setExpandedTools((prev) => ({ ...prev, [tl.callId]: !prev[tl.callId] }))}
                            >
                              <Wrench size={11} />
                              <span className="tool-card-name">{tl.name}</span>
                              <span className="tool-card-status">
                                {tl.status === 'running'
                                  ? isZh
                                    ? '执行中…'
                                    : 'Running'
                                  : tl.status === 'error'
                                  ? isZh
                                    ? '失败'
                                    : 'Failed'
                                  : isZh
                                  ? '完成'
                                  : 'Done'}
                              </span>
                              {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                            </button>
                            {open && (
                              <pre className="tool-card-body">
                                {JSON.stringify({ arguments: tl.arguments, result: tl.result }, null, 2)}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {m.role === 'assistant' && m.streaming && !m.text && (
                    <div className="activity-pill" style={{ marginBottom: 6, display: 'inline-flex' }}>
                      {isZh ? '正在思考与执行…' : 'Thinking & executing…'}
                    </div>
                  )}

                  {(m.text || m.role === 'user') && (
                    <div className="agent-msg-body">
                      {m.role === 'assistant' ? <MarkdownContent text={m.text} /> : m.text}
                    </div>
                  )}
                  {m.codeBlock && (
                    <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                      <button className="btn compact-btn" onClick={() => onApplyCode(m.codeBlock!, false)}>
                        <Code2 size={11} />
                        <span>{isZh ? '插入编辑器' : 'Insert'}</span>
                      </button>
                      <button className="btn btn-primary compact-btn" onClick={() => onApplyCode(m.codeBlock!, true)}>
                        <Play size={11} />
                        <span>{isZh ? '写入并运行' : 'Apply & Run'}</span>
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* 1:1 VS Code Codex Rate Limit Exhausted Banner (when real weekly/5h quota reaches 100%) */}
          {codexLimitExhausted && (
            <div className="codex-limit-banner">
              <div className="codex-limit-title">
                <AlertCircle size={14} color="#94A3B8" />
                <span>你的 Codex 消息额度已用完</span>
              </div>
              <div className="codex-limit-desc">
                {codexExhaustedResetAt
                  ? `你的速率限制将于 ${formatResetTimestamp(codexExhaustedResetAt, isZh)} 重置。`
                  : '当前周期消息额度已用尽，请等待重置或查看额度详情。'}
              </div>
              <div className="codex-limit-actions">
                <button
                  type="button"
                  className="btn btn-primary compact-btn"
                  onClick={() => setQuotaPopoverOpen(true)}
                >
                  查看额度
                </button>
                <button
                  type="button"
                  className="btn compact-btn"
                  disabled={quotaLoading}
                  onClick={() => void refreshQuota('codex', true)}
                >
                  {quotaLoading ? '刷新中...' : '刷新状态'}
                </button>
              </div>
            </div>
          )}

          {/* 1:1 VS Code Extension Full-Width Composer (ALL Dark Custom Popovers — ZERO native white <select>!) */}
          <div className="agent-composer-wrap" onClick={() => openMenu !== 'none' && setOpenMenu('none')}>
            <div className="agent-composer-box">
              <textarea
                rows={2}
                placeholder={
                  isZh
                    ? `向 ${plugin.name} 提问，在当前 GIS 工作区分析并生成代码...`
                    : `Ask ${plugin.name} in the active GIS workspace...`
                }
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
              />
              <div className="agent-composer-bar">
                <div className="agent-composer-left">
                  {/* 1. Native Model Picker Dark Upward Popover */}
                  <div className="popover-anchor" style={{ flex: '0 1 auto', minWidth: 0 }} onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`composer-pill model-pill-wide ${openMenu === 'model' ? 'active' : ''}`}
                      style={{ maxWidth: 132 }}
                      onClick={() => setOpenMenu((m) => (m === 'model' ? 'none' : 'model'))}
                      title={isZh ? `当前模型：${modelDraft}（点击切换）` : `Model: ${modelDraft}`}
                    >
                      <span style={{ flexShrink: 0, display: 'inline-flex' }}>
                        <AgentBrandIcon id={plugin.id} size={13} />
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                        {modelDraft || plugin.defaultModel || (plugin.signedIn ? '默认模型' : '登录后加载模型')}
                      </span>
                      <ChevronDown size={11} style={{ flexShrink: 0, opacity: 0.75 }} />
                    </button>

                    {openMenu === 'model' && (
                      <div
                        className="floating-popover"
                        style={{ left: 0, bottom: 'calc(100% + 8px)', width: 244, zIndex: 95, padding: 6 }}
                      >
                        <div
                          style={{
                            padding: '3px 6px 5px',
                            borderBottom: '1px solid var(--border-subtle)',
                            marginBottom: 4,
                            fontSize: 10.5,
                            color: 'var(--text-muted)',
                            fontWeight: 600,
                          }}
                        >
                          {plugin.name} {plugin.hasApiKey ? 'API 模型' : '原生模型'}（{allModels.length}）
                        </div>
                        <div style={{ maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
                          {allModels.length === 0 && (
                            <div style={{ padding: '8px 8px', fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                              {plugin.signedIn
                                ? '该账号暂未返回模型列表，执行时使用 CLI 默认模型'
                                : '请先点击登录，登录成功后自动读取真实模型 ID'}
                            </div>
                          )}
                          {allModels.map((mid) => {
                            const isCur = mid === modelDraft;
                            return (
                              <button
                                key={mid}
                                type="button"
                                className={`popover-action ${isCur ? 'active' : ''}`}
                                style={{ justifyContent: 'space-between', fontFamily: 'var(--font-mono)', fontSize: 11 }}
                                onClick={async () => {
                                  setModelDraft(mid);
                                  setOpenMenu('none');
                                  try {
                                    const updated = await saveExternalAgentPluginConfig({ id: plugin.id, modelId: mid });
                                    onPluginUpdated(updated);
                                  } catch {}
                                }}
                              >
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{mid}</span>
                                {isCur && <Check size={11} color="#38BDF8" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 2. Per-Agent Native Mode / Reasoning Effort Dark Upward Popover */}
                  {activeModeObj && nativeModes.length > 0 && (
                    <div className="popover-anchor" style={{ flex: '0 0 auto' }} onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className={`composer-pill ${openMenu === 'mode' ? 'active' : ''}`}
                        style={{ padding: '0 6px', fontSize: 10.5, gap: 3 }}
                        onClick={() => setOpenMenu((m) => (m === 'mode' ? 'none' : 'mode'))}
                        title={`${plugin.name} 模式：${activeModeObj.sub}`}
                      >
                        {plugin.id !== 'codex' && <Sparkles size={10} opacity={0.8} />}
                        <span>{activeModeObj.label}</span>
                        <ChevronDown size={10} style={{ opacity: 0.7 }} />
                      </button>

                      {openMenu === 'mode' && (
                        <div
                          className="floating-popover"
                          style={{ left: 0, bottom: 'calc(100% + 8px)', width: 196, zIndex: 95, padding: 5 }}
                        >
                          <div
                            style={{
                              fontSize: 10,
                              fontWeight: 600,
                              color: 'var(--text-muted)',
                              padding: '3px 6px 5px',
                              borderBottom: '1px solid var(--border-subtle)',
                              marginBottom: 4,
                            }}
                          >
                            {plugin.id === 'codex' ? '推理强度' : `${plugin.name} 原生模式`}
                          </div>
                          {nativeModes.map((md) => (
                            <button
                              key={md.id}
                              type="button"
                              className={`popover-action ${agentMode === md.id ? 'active' : ''}`}
                              style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 1, padding: '5px 7px' }}
                              onClick={async () => {
                                setAgentMode(md.id);
                                setOpenMenu('none');
                                try {
                                  const updated = await saveExternalAgentPluginConfig({
                                    id: plugin.id,
                                    agentMode: md.id,
                                    reasoningEffort: md.id,
                                  });
                                  onPluginUpdated(updated);
                                } catch {}
                              }}
                            >
                              <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, fontWeight: 500 }}>
                                <span>{md.label}</span>
                                {agentMode === md.id && <Check size={11} color="#38BDF8" />}
                              </div>
                              <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{md.sub}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 3. Dynamic Native Permission Mode Dark Upward Popover */}
                  <div className="popover-anchor" style={{ flex: '0 0 auto' }} onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`composer-pill ${openMenu === 'perm' ? 'active' : ''}`}
                      style={{ padding: '0 6px', fontSize: 10.5, gap: 3 }}
                      onClick={() => setOpenMenu((m) => (m === 'perm' ? 'none' : 'perm'))}
                      title={`${plugin.name} 原生权限：${activePermObj.sub}`}
                    >
                      <Shield size={10} color={activePermObj.color} />
                      <span>{activePermObj.label}</span>
                      <ChevronDown size={10} style={{ opacity: 0.7 }} />
                    </button>

                    {openMenu === 'perm' && (
                      <div
                        className="floating-popover"
                        style={{ right: 0, left: 'auto', bottom: 'calc(100% + 8px)', width: 244, zIndex: 95, padding: 5 }}
                      >
                        <div
                          style={{
                            fontSize: 10,
                            fontWeight: 600,
                            color: 'var(--text-muted)',
                            padding: '3px 6px 5px',
                            borderBottom: '1px solid var(--border-subtle)',
                            marginBottom: 4,
                          }}
                        >
                          {plugin.name} 原生权限
                        </div>
                        {nativePerms.map((pm) => (
                          <button
                            key={pm.id}
                            type="button"
                            className={`popover-action ${permissionMode === pm.id ? 'active' : ''}`}
                            style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2, padding: '6px 7px' }}
                            onClick={async () => {
                              setPermissionMode(pm.id);
                              setOpenMenu('none');
                              try {
                                const updated = await saveExternalAgentPluginConfig({ id: plugin.id, permissionMode: pm.id });
                                onPluginUpdated(updated);
                              } catch {}
                            }}
                          >
                            <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, fontWeight: 600 }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                <Shield size={11} color={pm.color} />
                                {pm.label}
                              </span>
                              {permissionMode === pm.id && <Check size={11} color="#38BDF8" />}
                            </div>
                            <span style={{ fontSize: 10, color: 'var(--text-muted)', lineHeight: 1.4, textAlign: 'left' }}>{pm.sub}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="agent-composer-right">
                  <button
                    type="button"
                    className="btn btn-primary compact-btn"
                    style={{ width: 28, height: 26, padding: 0, justifyContent: 'center', borderRadius: 6 }}
                    disabled={busy || !input.trim()}
                    onClick={() => void handleSend()}
                    title={isZh ? '发送 (Enter)' : 'Send (Enter)'}
                  >
                    <Send size={13} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* 官方 CLI 登录弹窗：豆包显示扫码二维码，Trae 显示浏览器授权 + 授权码输入 */}
      {(loginQrDataUrl || (loginNeedsCodeInput && loginWaiting)) && (
        <div className="ext-login-modal-backdrop" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
          <div className="ext-login-modal">
            <div className="ext-login-modal-head">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
                <AgentBrandIcon id={plugin.id} size={20} />
                <span>{plugin.id === 'doubao' ? '豆包官方账号扫码登录' : plugin.id === 'trae' ? 'Trae 国内版账号登录' : `${plugin.name} 登录`}</span>
              </span>
              <button type="button" className="icon-btn" onClick={() => void handleCancelLoginModal()} title={isZh ? '取消登录' : 'Cancel'}>
                <X size={13} />
              </button>
            </div>

            {loginQrDataUrl && (
              <>
                <div className="ext-login-qr-wrap">
                  <img src={loginQrDataUrl} alt="登录二维码" className="ext-login-qr" />
                </div>
                <div className="ext-login-hint">
                  {isZh
                    ? '请打开手机豆包 App → 扫一扫，扫描上方二维码并在手机上确认登录。扫码成功后此弹窗会自动关闭并刷新账号与模型 ID。'
                    : 'Scan the QR code with the Doubao mobile app and confirm sign-in. This dialog closes automatically once signed in.'}
                </div>
              </>
            )}

            {loginNeedsCodeInput && (
              <>
                <div className="ext-login-hint" style={{ marginTop: 0 }}>
                  {isZh
                    ? '已在浏览器打开 Trae 国内版官方授权页。登录完成后，如果页面显示了授权码 / 回调地址，请复制粘贴到下面并提交；若浏览器已自动回调，工作台会自动识别。'
                    : 'The Trae CN authorization page has opened in your browser. If it shows an authorization code or callback URL, paste it below and submit.'}
                </div>
                {loginUrl && (
                  <a
                    href={loginUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn compact-btn"
                    style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5, marginBottom: 8 }}
                  >
                    <ExternalLink size={11} />
                    <span>{isZh ? '重新在浏览器打开授权页' : 'Reopen authorization page'}</span>
                  </a>
                )}
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="prop-input"
                    style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 11 }}
                    placeholder={isZh ? '粘贴浏览器里的授权码或回调链接' : 'Paste authorization code or callback URL'}
                    value={loginCodeInput}
                    onChange={(e) => setLoginCodeInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void handleSubmitLoginCode(); }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary compact-btn"
                    disabled={loginSubmitting || !loginCodeInput.trim()}
                    onClick={() => void handleSubmitLoginCode()}
                  >
                    {loginSubmitting ? (isZh ? '验证中…' : 'Verifying…') : isZh ? '提交授权码' : 'Submit'}
                  </button>
                </div>
              </>
            )}

            <div className="ext-login-status">
              <RefreshCw size={11} className={loginWaiting ? 'spin' : ''} />
              <span>{loginWaiting ? (isZh ? '等待官方登录完成，工作台会自动刷新…' : 'Waiting for official sign-in…') : isZh ? '登录已完成' : 'Signed in'}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
