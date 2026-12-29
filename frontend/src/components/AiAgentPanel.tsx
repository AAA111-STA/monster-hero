import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  CloudSun,
  Code2,
  Copy,
  Cpu,
  Download,
  FileArchive,
  FolderGit2,
  FolderOpen,
  GitFork,
  History,
  Info,
  KeyRound,
  Mic,
  MicOff,
  Paperclip,
  Pencil,
  Pin,
  Play,
  Plus,
  Quote,
  RefreshCw,
  Send,
  Shield,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  AGENT_BRIDGE_URL, subscribeBridge,
  browseWindowsFolder,
  deleteConversation,
  deleteWorkProject,
  fetchWeather,
  getAgentSettings,
  kernelCommand,
  listConversations,
  listWorkProjects,
  saveAgentSettings,
  saveConversation,
  saveWorkProject,
  selectWorkProject,
  triggerTextDownload,
  uploadChatAttachment,
} from '../api';
import type { I18nStrings, UiLocale, UiTheme } from '../i18n';
import type {
  AgentChatMessage,
  AgentPreferences,
  AgentSettingsData,
  ApprovalRequestItem,
  ChatReference,
  CodexAccountStatus,
  GeoLayer,
  HarnessId,
  LibraryItem,
  ModelProfile,
  PermissionMode,
  PlanStepItem,
  SavedConversation,
  ScriptEntry,
  ScientificFigure,
  ToolActivity,
  TurnMetrics,
  WeatherInfo,
  WorkProject,
} from '../types';
import { AgentSettingsModal } from './AgentSettingsModal';
import { ModelSettingsModal } from './ModelSettingsModal';
import { MonsterHeroIcon } from './MonsterHeroIcon';
import { MarkdownContent } from './MarkdownContent';

interface AiAgentPanelProps {
  t: I18nStrings;
  locale: UiLocale;
  theme: UiTheme;
  kernelReady: boolean;
  workspaceName: string;
  workspacePath: string;
  layers: GeoLayer[];
  scripts: ScriptEntry[];
  libraryItems: LibraryItem[];
  activeScript: string;
  currentCode: string;
  externalPrompt: string | null;
  pendingReference: ChatReference | null;
  onConsumeExternalPrompt: () => void;
  onConsumePendingReference: () => void;
  onApplyCode: (code: string, runNow: boolean) => void;
  onHostLayersUpdated: (layers: GeoLayer[], elapsedMs?: number, switch3d?: boolean) => void;
  onHostFiguresUpdated?: (figures: ScientificFigure[]) => void;
  onHostScriptsUpdated: () => void;
  onHostToolboxUpdated?: (toolId?: string, action?: string) => void;
  onHostAnalyticsUpdated?: (analytics: import('../types').AnalyticsResultPayload) => void;
  onChangeLocale: (next: UiLocale) => void;
  onChangeTheme: (next: UiTheme) => void;
  onOpenPluginsSidebar: () => void;
  onOpenFolder: () => void;
  openSettingsSignal?: number;
  /** Active Knowledge Project when the user is inside the Generative 3D Learning Studio. */
  learningProjectContext?: {
    projectId: string;
    projectName: string;
    projectDescription?: string;
    activeSceneTitle?: string;
    sceneCount: number;
  } | null;
}

const DEFAULT_PREFS: AgentPreferences = {
  showUsage: true,
  showContextUsage: true,
  colorfulWidgets: true,
  showWeather: true,
  weatherCity: '北京',
  followUpBehavior: 'steer',
  speechLanguage: 'zh-CN',
};

function extractPythonBlock(text: string): string | null {
  const m = text.match(/```(?:python|py)?\s*\n([\s\S]*?)```/i);
  return m ? m[1].trim() : null;
}

function formatTokens(n?: number): string {
  if (!n) return '0';
  if (n < 1000) return String(n);
  if (n < 1000000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1000000).toFixed(2)}M`;
}

function weatherCodeLabel(code: number, locale: UiLocale): string {
  if (code === 0) return locale === 'zh' ? '晴' : 'Clear';
  if (code <= 3) return locale === 'zh' ? '多云' : 'Cloudy';
  if (code <= 48) return locale === 'zh' ? '雾' : 'Fog';
  if (code <= 67) return locale === 'zh' ? '雨' : 'Rain';
  if (code <= 77) return locale === 'zh' ? '雪' : 'Snow';
  return locale === 'zh' ? '阵雨' : 'Showers';
}

export const AiAgentPanel: React.FC<AiAgentPanelProps> = ({
  t,
  locale,
  theme,
  kernelReady,
  workspaceName,
  workspacePath,
  layers,
  scripts,
  libraryItems,
  activeScript,
  currentCode,
  externalPrompt,
  pendingReference,
  onConsumeExternalPrompt,
  onConsumePendingReference,
  onApplyCode,
  onHostLayersUpdated,
  onHostFiguresUpdated,
  onHostScriptsUpdated,
  onHostToolboxUpdated,
  onHostAnalyticsUpdated,
  onChangeLocale,
  onChangeTheme,
  onOpenPluginsSidebar,
  onOpenFolder,
  openSettingsSignal,
  learningProjectContext,
}) => {
  const [settings, setSettings] = useState<AgentSettingsData>({
    harness: 'deepseek',
    permissionMode: 'ask',
    activeProfileId: null,
    profiles: [],
    mcpServers: [],
    preferences: DEFAULT_PREFS,
  });
  const [modelModalOpen, setModelModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [conversations, setConversations] = useState<SavedConversation[]>([]);
  const [convId, setConvId] = useState<string>(() => `conv_${Date.now().toString(36)}`);
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);
  const [bookmarks, setBookmarks] = useState<Record<string, boolean>>({});
  const [references, setReferences] = useState<ChatReference[]>([]);
  const [input, setInput] = useState('');
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activityText, setActivityText] = useState<string>('');
  const [approval, setApproval] = useState<ApprovalRequestItem | null>(null);
  const [latestPercent, setLatestPercent] = useState<number | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [weather, setWeather] = useState<WeatherInfo | null>(null);
  const [nowClock, setNowClock] = useState<Date>(() => new Date());

  // Real WorkProjects (ProjectChooser) + Harness/Codex/DeepSeek Popover State
  const [projects, setProjects] = useState<WorkProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectSearch, setProjectSearch] = useState('');
  const [createProjOpen, setCreateProjOpen] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjFolder, setNewProjFolder] = useState('');
  const [browsingFolder, setBrowsingFolder] = useState(false);

  const [harnessMenuOpen, setHarnessMenuOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [discoveredRelayModels, setDiscoveredRelayModels] = useState<string[]>([]);
  const [discoveringRelay, setDiscoveringRelay] = useState(false);
  const [relayDiscoverNote, setRelayDiscoverNote] = useState<string | null>(null);
  const [relaySearch, setRelaySearch] = useState('');
  const [codexSelectedModel, setCodexSelectedModel] = useState<string>('gpt-5.3-codex');
  const [codexAccount, setCodexAccount] = useState<CodexAccountStatus | null>(null);
  const [codexLoginPending, setCodexLoginPending] = useState(false);
  const [codexLoginUrl, setCodexLoginUrl] = useState<string | null>(null);
  const [deepseekAccount, setDeepseekAccount] = useState<{
    signedIn?: boolean;
    account?: { name?: string | null; contact?: string | null } | null;
    wallets?: Array<{ currency: string; balance: string }>;
  } | null>(null);
  const [deepseekLoginPending, setDeepseekLoginPending] = useState(false);
  const [deepseekLoginUrl, setDeepseekLoginUrl] = useState<string | null>(null);
  const [harnessBusy, setHarnessBusy] = useState(false);
  const [harnessMessage, setHarnessMessage] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const msgDomRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const speechRef = useRef<{ stop?: () => void } | null>(null);
  const messagesRef = useRef<AgentChatMessage[]>(messages);
  messagesRef.current = messages;
  const convIdRef = useRef(convId);
  convIdRef.current = convId;

  const prefs = useMemo(
    () => ({ ...DEFAULT_PREFS, ...(settings.preferences || {}) }),
    [settings.preferences]
  );

  const activeProfile = useMemo(
    () => settings.profiles.find((p) => p.profileId === settings.activeProfileId) || null,
    [settings]
  );

  // Open 5-category Settings modal ONLY when signal strictly increments (never on tab remount!)
  const lastHandledSettingsRef = useRef<number>(openSettingsSignal || 0);
  useEffect(() => {
    const next = openSettingsSignal || 0;
    if (next > lastHandledSettingsRef.current) {
      lastHandledSettingsRef.current = next;
      setSettingsModalOpen(true);
    }
  }, [openSettingsSignal]);

  // Live clock for Welcome WeatherBanner
  useEffect(() => {
    const id = setInterval(() => setNowClock(new Date()), 30000);
    return () => clearInterval(id);
  }, []);

  // Load weather for configured city
  useEffect(() => {
    if (!prefs.showWeather) return;
    let cancelled = false;
    void (async () => {
      try {
        const w = await fetchWeather(prefs.weatherCity || '北京');
        if (!cancelled) setWeather(w);
      } catch {
        // offline fallback
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [prefs.showWeather, prefs.weatherCity]);

  // Load persisted settings, projects, conversation history & live account statuses
  useEffect(() => {
    void (async () => {
      try {
        const [s, convs, projStore] = await Promise.all([
          getAgentSettings(),
          listConversations(),
          listWorkProjects(),
        ]);
        setSettings(s);
        setConversations(convs);
        setProjects(projStore.projects || []);
        setActiveProjectId(projStore.activeId ?? null);
      } catch {
        // bridge starting up
      }
      if (kernelReady) {
        kernelCommand<{ signedIn?: boolean; account?: { name?: string | null; contact?: string | null }; wallets?: Array<{ currency: string; balance: string }> }>('deepseek_status', {}, 15000)
          .then((r) => { if (r.result) setDeepseekAccount(r.result); })
          .catch(() => {});
        kernelCommand<CodexAccountStatus>('codex_status', { background: true }, 15000)
          .then((r) => { if (r.result) setCodexAccount(r.result); })
          .catch(() => {});
      }
    })();
  }, [kernelReady]);

  // Sync UI language to Monster Hero Agent Kernel
  useEffect(() => {
    if (!kernelReady) return;
    void kernelCommand('set_language', { uiLanguage: locale }).catch(() => {});
  }, [kernelReady, locale]);

  // Consume cited Library items
  useEffect(() => {
    if (!pendingReference) return;
    setReferences((prev) => (prev.some((r) => r.id === pendingReference.id) ? prev : [...prev, pendingReference]));
    onConsumePendingReference();
  }, [pendingReference, onConsumePendingReference]);

  // Auto-scroll on streaming updates
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy, approval]);

  const persistConversation = useCallback(
    async (nextMessages: AgentChatMessage[], idOverride?: string) => {
      if (!nextMessages.length) return;
      const firstUser = nextMessages.find((m) => m.role === 'user');
      const title = (firstUser?.content || t.agentNewTask).slice(0, 36);
      const id = idOverride || convIdRef.current;
      try {
        let sessionFile: string | undefined;
        try {
          const st = await kernelCommand<{ file?: string }>('session_state', {}, 8000);
          if (st.result?.file) sessionFile = st.result.file;
        } catch {}
        await saveConversation({
          id,
          title,
          updatedUtc: new Date().toISOString(),
          sessionFile,
          messages: nextMessages,
        });
        const convs = await listConversations();
        setConversations(convs);
      } catch {
        // ignore transient write errors
      }
    },
    [t.agentNewTask]
  );

  const mutateLastAssistant = useCallback((updater: (msg: AgentChatMessage) => AgentChatMessage) => {
    setMessages((prev) => {
      const next = [...prev];
      const last = next[next.length - 1];
      if (last && last.role === 'assistant') {
        next[next.length - 1] = updater(last);
        return next;
      }
      const fresh: AgentChatMessage = {
        id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        content: '',
        thinking: '',
        tools: [],
        plan: [],
        timestamp: new Date().toLocaleTimeString(),
      };
      next.push(updater(fresh));
      return next;
    });
  }, []);

  // Subscribe to Monster Hero Agent Kernel real-time SSE stream
  useEffect(() => {
    const es = subscribeBridge();
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type !== 'event') return;

        switch (msg.event) {
          case 'host_layers_updated':
            if (Array.isArray(msg.layers)) onHostLayersUpdated(msg.layers, msg.elapsedMs, Boolean(msg.switch3d));
            break;
          case 'host_figures_updated':
            if (Array.isArray(msg.figures)) onHostFiguresUpdated?.(msg.figures);
            break;
          case 'host_scripts_updated':
            onHostScriptsUpdated();
            break;
          case 'host_toolbox_updated':
            onHostToolboxUpdated?.(msg.toolId, msg.action);
            break;
          case 'host_analytics_updated':
            if (msg.analytics) onHostAnalyticsUpdated?.(msg.analytics);
            break;
          case 'run_start':
            setBusy(true);
            setStatusError(null);
            if (msg.runId) setActiveRunId(msg.runId);
            break;
          case 'activity':
            if (msg.text) setActivityText(String(msg.text));
            break;
          case 'thinking_delta':
            if (msg.text) {
              mutateLastAssistant((m) => ({ ...m, thinking: (m.thinking || '') + String(msg.text) }));
            }
            break;
          case 'message_delta':
            if (msg.text) {
              mutateLastAssistant((m) => {
                const content = (m.content || '') + String(msg.text);
                return { ...m, content, codeBlock: extractPythonBlock(content) };
              });
            }
            break;
          case 'message_retracted':
            mutateLastAssistant((m) => ({ ...m, content: '', codeBlock: null }));
            break;
          case 'message_complete':
            if (msg.text) {
              mutateLastAssistant((m) => {
                const content = String(msg.text);
                return { ...m, content, codeBlock: extractPythonBlock(content) };
              });
            }
            break;
          case 'tool_start':
            mutateLastAssistant((m) => {
              const tools = [...(m.tools || [])];
              const idx = tools.findIndex((item) => item.callId === msg.callId);
              const entry: ToolActivity = {
                callId: String(msg.callId || Date.now()),
                name: String(msg.name || 'tool'),
                source: msg.source,
                arguments: msg.arguments,
                status: 'running',
              };
              if (idx >= 0) tools[idx] = entry;
              else tools.push(entry);
              return { ...m, tools };
            });
            break;
          case 'tool_end':
            mutateLastAssistant((m) => {
              const tools = (m.tools || []).map((item) =>
                item.callId === msg.callId
                  ? {
                      ...item,
                      result: msg.result,
                      isError: Boolean(msg.isError),
                      status: (msg.isError ? 'error' : 'done') as ToolActivity['status'],
                    }
                  : item
              );
              return { ...m, tools };
            });
            break;
          case 'plan_update':
            if (Array.isArray(msg.plan)) {
              mutateLastAssistant((m) => ({ ...m, plan: msg.plan as PlanStepItem[] }));
            }
            break;
          case 'approval_request':
            setApproval({
              approvalId: String(msg.approvalId),
              toolName: String(msg.toolName || msg.name || 'tool'),
              summary: msg.summary || msg.reason || '',
              arguments: msg.arguments,
            });
            break;
          case 'run_metrics': {
            const metrics = msg as TurnMetrics;
            if (metrics.context?.usage?.percent != null) {
              setLatestPercent(Math.round(metrics.context.usage.percent));
            }
            mutateLastAssistant((m) => ({ ...m, metrics }));
            break;
          }
          case 'error':
            if (msg.message) setStatusError(String(msg.message));
            break;
          case 'deepseek_login':
            setDeepseekLoginPending(false);
            setDeepseekLoginUrl(null);
            if (msg.success) {
              // 浏览器授权完成后立即回读账号状态与模型档案，避免工作台停留在「未登录」
              void kernelCommand<{
                signedIn?: boolean;
                account?: { name?: string | null; contact?: string | null } | null;
                wallets?: Array<{ currency: string; balance: string }>;
              }>('deepseek_status', {}, 15000)
                .then((r) => {
                  if (r.result) setDeepseekAccount(r.result);
                })
                .catch(() => {});
              void getAgentSettings()
                .then((s) => setSettings(s))
                .catch(() => {});
              setHarnessMessage(locale === 'zh' ? 'DeepSeek 官方账号已登录' : 'DeepSeek account signed in');
            } else if (msg.error) {
              setHarnessMessage(String(msg.error));
            }
            break;
          case 'deepseek_account_updated':
            setDeepseekLoginPending(false);
            setDeepseekLoginUrl(null);
            setDeepseekAccount({ signedIn: msg.signedIn, account: msg.account, wallets: msg.wallets });
            void getAgentSettings().then((s) => setSettings(s)).catch(() => {});
            setHarnessMessage(locale === 'zh' ? 'DeepSeek 官方账号已登录' : 'DeepSeek account signed in');
            break;
          case 'codex_signed_out':
            setCodexAccount({ signedIn: false });
            break;
          case 'account/login/completed':
            setCodexLoginPending(false);
            setCodexLoginUrl(null);
            if (msg.success) {
              void kernelCommand<CodexAccountStatus>('codex_status', { background: false }, 20000)
                .then((r) => setCodexAccount(r.result || { signedIn: true }))
                .catch(() => {});
              setHarnessMessage(locale === 'zh' ? 'Codex ChatGPT 账户登录成功' : 'Codex signed in');
            } else if (msg.error) {
              setHarnessMessage(String(msg.error));
            }
            break;
          case 'run_end':
            setBusy(false);
            setActiveRunId(null);
            setActivityText('');
            setApproval(null);
            setTimeout(() => {
              void persistConversation(messagesRef.current);
            }, 80);
            break;
          default:
            break;
        }
      } catch {
        // ignore malformed SSE chunk
      }
    };
    return () => es.close();
  }, [mutateLastAssistant, onHostLayersUpdated, onHostScriptsUpdated, persistConversation]);

  const handleSend = useCallback(
    async (promptOverride?: string, oppositeFollowUp = false) => {
      const text = (promptOverride ?? input).trim();
      if (!text) return;

      if (settings.harness !== 'codex' && !activeProfile) {
        setModelModalOpen(true);
        return;
      }
      if (!kernelReady) {
        setStatusError(t.agentKernelStatusOffline);
        return;
      }

      if (busy && activeRunId) {
        const defaultBehavior = prefs.followUpBehavior || 'steer';
        const behavior = oppositeFollowUp
          ? defaultBehavior === 'steer'
            ? 'followUp'
            : 'steer'
          : defaultBehavior;
        try {
          await kernelCommand('queue_message', { runId: activeRunId, text, behavior });
          setInput('');
        } catch (e) {
          setStatusError(String(e));
        }
        return;
      }

      if (!promptOverride) setInput('');
      setEditingMsgId(null);
      setStatusError(null);

      const usedRefs = [...references];
      setReferences([]);

      const userMsg: AgentChatMessage = {
        id: `u_${Date.now()}`,
        role: 'user',
        content: text,
        references: usedRefs,
        timestamp: new Date().toLocaleTimeString(),
      };
      const assistantPlaceholder: AgentChatMessage = {
        id: `a_${Date.now() + 1}`,
        role: 'assistant',
        content: '',
        thinking: '',
        tools: [],
        plan: [],
        timestamp: new Date().toLocaleTimeString(),
      };
      setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
      setBusy(true);

      const imageAttachments = usedRefs
        .filter((r) => r.isImage && r.path)
        .map((r) => r.path as string);

      const hostContext = {
        uiLanguage: locale,
        activeScript,
        researchRoot: settings.researchRoot,
        currentEditorCodeSnippet: currentCode.slice(0, 2400),
        layers: layers.map((l) => ({
          id: l.id,
          name: l.name,
          layerType: l.layerType,
          geomType: l.geomType,
          crs: l.crs,
          featureCount: l.featureCount,
          columns: l.columns,
        })),
        references: usedRefs,
        imageAttachments,
        learningStudio: learningProjectContext
          ? {
              mode: 'generative-3d-learning-studio',
              activeProjectId: learningProjectContext.projectId,
              projectName: learningProjectContext.projectName,
              projectDescription: learningProjectContext.projectDescription || '',
              sceneCount: learningProjectContext.sceneCount,
              activeSceneTitle: learningProjectContext.activeSceneTitle || '',
              mandate:
                '用户正在「生成式 3D 学习台」的当前知识项目中与你对话。用户指定 Blender 时优先调用已启用的 Blender MCP，内置场景可返回 PNG 和 GLB。提醒用户从学习台的 Blender 结果查看、旋转和置入图件。其他情况下，只要用户要求可视化 / 画出来 / 讲清楚 / 理解某个概念、原理、机制、公式、结构或过程，或者要求修改、细化、扩展当前 3D 画面，你必须调用 learning_generate_scene 工具（它会自动生成可交互 3D 场景 + 分步讲解 + 公式卡片并保存到当前知识项目、即时显示在左侧画布）。mode="replace" 表示基于当前场景改进重绘，mode="new" 表示新建一张可视化；projectId 使用上面的 activeProjectId。可以先结合插件商城已启用的 Skills / MCP 与用户讨论、拆解公式，再调用该工具。调用成功后用简洁语言说明画面看什么、可调哪些参数、公式含义，不要把场景 JSON 再输出给用户。',
            }
          : undefined,
      };

      try {
        if (settings.harness !== 'codex' && activeProfile) {
          await kernelCommand('configure_model', { model: activeProfile }, 20000);
        }
        const res = await kernelCommand('prompt', { text, context: hostContext }, 30000);
        if (res.id) setActiveRunId(res.id);
      } catch (e) {
        setBusy(false);
        setStatusError(String(e));
        mutateLastAssistant((m) => ({ ...m, content: String(e) }));
      }
    },
    [
      activeProfile,
      activeRunId,
      activeScript,
      busy,
      currentCode,
      input,
      kernelReady,
      layers,
      learningProjectContext,
      locale,
      mutateLastAssistant,
      prefs.followUpBehavior,
      references,
      settings.harness,
      settings.researchRoot,
      t.agentKernelStatusOffline,
    ]
  );

  useEffect(() => {
    if (!externalPrompt) return;
    const p = externalPrompt;
    onConsumeExternalPrompt();
    void handleSend(p);
  }, [externalPrompt, handleSend, onConsumeExternalPrompt]);

  const handleStop = async () => {
    try {
      await kernelCommand('abort');
      setBusy(false);
      setApproval(null);
    } catch (e) {
      setStatusError(String(e));
    }
  };

  const handleNewTask = async () => {
    if (busy) await handleStop();
    try {
      if (kernelReady) await kernelCommand('new_session');
    } catch {
      // ok
    }
    setConvId(`conv_${Date.now().toString(36)}`);
    setMessages([]);
    setBookmarks({});
    setReferences([]);
    setEditingMsgId(null);
    setLatestPercent(null);
    setStatusError(null);
    setApproval(null);
  };

  const handleFork = async () => {
    if (busy || !messages.length) return;
    try {
      await kernelCommand('fork_session');
      const nextId = `conv_${Date.now().toString(36)}`;
      setConvId(nextId);
      await persistConversation(messages, nextId);
    } catch (e) {
      setStatusError(String(e));
    }
  };

  const handleExportMd = () => {
    if (!messages.length) return;
    const lines = messages.map((m) => {
      const header = `## ${m.role === 'user' ? t.agentRoleUser : t.agentRoleAssistant} (${m.timestamp})`;
      const toolsText =
        m.tools && m.tools.length
          ? '\n' + m.tools.map((tl) => `- \`${tl.name}\` [${tl.status}]`).join('\n')
          : '';
      return `${header}${toolsText}\n\n${m.content}`;
    });
    triggerTextDownload(`gis-studio-chat-${convId}.md`, lines.join('\n\n---\n\n'));
  };

  const handleSwitchHarness = async (harness: HarnessId) => {
    if (busy || harnessBusy) return;
    setHarnessBusy(true);
    setHarnessMessage(null);
    try {
      const saved = await saveAgentSettings({ harness });
      setSettings(saved);
      if (kernelReady) {
        await kernelCommand('initialize', { harness }, 60000);
        if (harness === 'codex') {
          try {
            const st = await kernelCommand<CodexAccountStatus>('codex_status', { background: true }, 20000);
            setCodexAccount(st.result || null);
          } catch (e) {
            setHarnessMessage(String(e));
          }
        }
      }
    } catch (e) {
      setStatusError(String(e));
      setHarnessMessage(String(e));
    } finally {
      setHarnessBusy(false);
    }
  };

  const handleCodexAction = async (
    cmd: 'codex_status' | 'codex_login' | 'codex_login_cancel' | 'codex_logout'
  ) => {
    if (!kernelReady || harnessBusy) return;
    setHarnessBusy(true);
    setHarnessMessage(null);
    if (cmd === 'codex_login') setCodexLoginPending(true);
    try {
      const res = await kernelCommand<CodexAccountStatus & { url?: string; authUrl?: string; message?: string }>(
        cmd,
        cmd === 'codex_status' ? { background: false } : {},
        60000
      );
      if (cmd === 'codex_logout') {
        setCodexAccount({ signedIn: false });
        setCodexLoginUrl(null);
        setHarnessMessage(locale === 'zh' ? '已退出 Codex 账户' : 'Signed out of Codex');
      } else if (cmd === 'codex_login_cancel') {
        setCodexLoginPending(false);
        setCodexLoginUrl(null);
      } else if (res.result) {
        const loginUrl = res.result.url || res.result.authUrl;
        if (loginUrl) {
          setCodexLoginUrl(loginUrl);
          setHarnessMessage(
            locale === 'zh'
              ? '已在系统浏览器打开 ChatGPT 登录页，完成授权后自动生效'
              : 'Opened ChatGPT sign-in page in your browser'
          );
        }
        if (res.result.signedIn !== undefined) {
          setCodexAccount(res.result);
          setCodexLoginPending(false);
          setCodexLoginUrl(null);
          setHarnessMessage(
            res.result.signedIn
              ? `ChatGPT ${res.result.plan || ''} · ${res.result.email || ''}`
              : t.agentCodexNotSignedIn
          );
        }
        if (res.result.message) setHarnessMessage(res.result.message);
      }
    } catch (e) {
      setCodexLoginPending(false);
      setCodexLoginUrl(null);
      setHarnessMessage(String(e));
    } finally {
      setHarnessBusy(false);
    }
  };

  const handleDeepSeekAction = async (
    cmd: 'deepseek_status' | 'deepseek_login' | 'deepseek_login_cancel' | 'deepseek_logout'
  ) => {
    if (!kernelReady || harnessBusy) return;
    setHarnessBusy(true);
    setHarnessMessage(null);
    if (cmd === 'deepseek_login') setDeepseekLoginPending(true);
    try {
      const res = await kernelCommand<{
        url?: string;
        signedIn?: boolean;
        account?: { name?: string | null; contact?: string | null } | null;
        wallets?: Array<{ currency: string; balance: string }>;
        error?: string;
      }>(cmd, {}, 45000);
      if (cmd === 'deepseek_logout') {
        setDeepseekAccount({ signedIn: false });
        setDeepseekLoginPending(false);
        setDeepseekLoginUrl(null);
        setSettings(await getAgentSettings());
        setHarnessMessage(locale === 'zh' ? '已退出 DeepSeek 官方账户' : 'Signed out of DeepSeek');
      } else if (cmd === 'deepseek_login_cancel') {
        setDeepseekLoginPending(false);
        setDeepseekLoginUrl(null);
      } else if (res.result?.url) {
        setDeepseekLoginUrl(res.result.url);
        setHarnessMessage(
          locale === 'zh'
            ? '已在系统浏览器打开 DeepSeek 授权登录页，完成授权后将自动同步模型与余额'
            : 'Opened DeepSeek sign-in page in browser'
        );
      } else if (res.result) {
        setDeepseekAccount(res.result);
        setDeepseekLoginPending(false);
        const w = (res.result.wallets || []).map((x) => `${x.currency} ${x.balance}`).join(' / ');
        setHarnessMessage(
          res.result.signedIn
            ? `DeepSeek: ${res.result.account?.contact || res.result.account?.name || 'OK'}${w ? ` (${w})` : ''}`
            : res.result.error || (locale === 'zh' ? '尚未登录 DeepSeek 官方账户' : 'Not signed in to DeepSeek')
        );
      }
    } catch (e) {
      setDeepseekLoginPending(false);
      setDeepseekLoginUrl(null);
      setHarnessMessage(String(e));
    } finally {
      setHarnessBusy(false);
    }
  };

  const handleSelectProject = async (projectId: string | null) => {
    if (busy) return;
    setProjectMenuOpen(false);
    try {
      const store = await selectWorkProject(projectId);
      setProjects(store.projects || []);
      setActiveProjectId(store.activeId ?? null);
      const active = (store.projects || []).find((p) => p.id === store.activeId);
      setSettings((prev) => ({ ...prev, researchRoot: active?.researchRoot || '' }));
    } catch (e) {
      setStatusError(String(e));
    }
  };

  const handleBrowseFolder = async () => {
    if (browsingFolder) return;
    setBrowsingFolder(true);
    try {
      const res = await browseWindowsFolder(newProjFolder || settings.researchRoot || undefined);
      if (res.path) {
        setNewProjFolder(res.path);
        if (!newProjName.trim()) {
          const parts = res.path.replace(/[\\/]+$/, '').split(/[\\/]/);
          setNewProjName(parts[parts.length - 1] || res.path);
        }
      }
    } catch (e) {
      setStatusError(String(e));
    } finally {
      setBrowsingFolder(false);
    }
  };

  const handleCreateProject = async () => {
    if (!newProjFolder.trim()) return;
    try {
      const store = await saveWorkProject(newProjName.trim(), newProjFolder.trim());
      setProjects(store.projects || []);
      setActiveProjectId(store.activeId ?? null);
      setSettings((prev) => ({ ...prev, researchRoot: store.project.researchRoot }));
      setCreateProjOpen(false);
      setNewProjName('');
      setNewProjFolder('');
    } catch (e) {
      setStatusError(String(e));
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    try {
      const store = await deleteWorkProject(projectId);
      setProjects(store.projects || []);
      setActiveProjectId(store.activeId ?? null);
    } catch (e) {
      setStatusError(String(e));
    }
  };

  const handlePermissionChange = async (mode: PermissionMode) => {
    try {
      const saved = await saveAgentSettings({ permissionMode: mode });
      setSettings(saved);
      if (kernelReady) await kernelCommand('set_permissions', { permissions: { mode } });
    } catch (e) {
      setStatusError(String(e));
    }
  };

  const handleSaveSettingsPatch = async (patch: Partial<AgentSettingsData>) => {
    const saved = await saveAgentSettings(patch);
    setSettings(saved);
  };

  const handleSaveModelProfile = async (profile: ModelProfile, activate: boolean) => {
    const nextProfiles = [
      ...settings.profiles.filter((p) => p.profileId !== profile.profileId),
      profile,
    ];
    const saved = await saveAgentSettings({
      profiles: nextProfiles,
      activeProfileId: activate ? profile.profileId : settings.activeProfileId,
    });
    setSettings(saved);
    if (activate && kernelReady) {
      await kernelCommand('configure_model', { model: profile }, 20000);
    }
  };

  const handleDeleteModelProfile = async (profileId: string) => {
    const nextProfiles = settings.profiles.filter((p) => p.profileId !== profileId);
    const nextActive =
      settings.activeProfileId === profileId ? nextProfiles[0]?.profileId || null : settings.activeProfileId;
    const saved = await saveAgentSettings({ profiles: nextProfiles, activeProfileId: nextActive });
    setSettings(saved);
  };

  const handleApproval = async (allow: boolean) => {
    if (!approval) return;
    try {
      await kernelCommand('approval_response', { approvalId: approval.approvalId, allow });
      setApproval(null);
    } catch (e) {
      setStatusError(String(e));
    }
  };

  const handleUploadAttachments = async (files: FileList | File[]) => {
    for (const file of Array.from(files)) {
      try {
        const att = await uploadChatAttachment(file);
        setReferences((prev) => [
          ...prev,
          {
            id: `att:${att.id}`,
            kind: 'attachment',
            name: att.fileName,
            path: att.path,
            isImage: att.isImage,
          },
        ]);
      } catch (e) {
        setStatusError(String(e));
      }
    }
  };

  const handleToggleVoice = () => {
    if (recording) {
      speechRef.current?.stop?.();
      setRecording(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setStatusError(t.agentVoiceUnsupported);
      return;
    }
    const rec = new SR();
    rec.lang = prefs.speechLanguage || (locale === 'zh' ? 'zh-CN' : 'en-US');
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const text = ev.results?.[0]?.[0]?.transcript || '';
      if (text) setInput((prev) => (prev ? `${prev} ${text}` : text));
    };
    rec.onerror = () => setRecording(false);
    rec.onend = () => setRecording(false);
    speechRef.current = rec;
    setRecording(true);
    rec.start();
  };

  const handlePickWeatherCity = async () => {
    const next = window.prompt(t.settingsWeatherCity, prefs.weatherCity || '北京');
    if (!next || !next.trim()) return;
    await handleSaveSettingsPatch({ preferences: { ...prefs, weatherCity: next.trim() } });
  };

  const handleUnderstandProject = () => {
    const summaryPrompt =
      locale === 'zh'
        ? '请检查当前工程目录、已加载地图图层（含坐标系与要素数）、工作区脚本与资料库，给我一份简洁的结构化工程概况。'
        : 'Inspect the active workspace directory, loaded map layers (CRS & feature counts), scripts, and research library, then summarize the project status.';
    void handleSend(summaryPrompt);
  };

  // Artifacts collected from current conversation (Outputs & Sources)
  const artifacts = useMemo(() => {
    const outputs: string[] = [];
    const sources: string[] = [];
    for (const m of messages) {
      for (const r of m.references || []) {
        const label = `${r.name}${r.path ? ` (${r.path})` : ''}`;
        if (!sources.includes(label)) sources.push(label);
      }
      for (const tl of m.tools || []) {
        if (tl.status === 'done') {
          const tag = `${tl.name}`;
          if (!outputs.includes(tag)) outputs.push(tag);
        }
      }
    }
    return { outputs, sources };
  }, [messages]);

  const userTurnAnchors = useMemo(
    () => messages.filter((m) => m.role === 'user'),
    [messages]
  );

  // @ mention candidates across Layers, Scripts, and Library
  const mentionCandidates = useMemo<ChatReference[]>(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    const list: ChatReference[] = [
      ...layers.map((l) => ({
        id: `layer:${l.id}`,
        kind: 'layer' as const,
        name: l.name,
        meta: `${l.crs} · ${l.featureCount}`,
      })),
      ...scripts.map((s) => ({
        id: `script:${s.name}`,
        kind: 'script' as const,
        name: s.name,
      })),
      ...libraryItems.map((it) => ({
        id: `library:${it.id}`,
        kind: 'library' as const,
        name: it.title,
        path: it.path,
      })),
    ];
    return list.filter((item) => !q || item.name.toLowerCase().includes(q)).slice(0, 8);
  }, [mentionQuery, layers, scripts, libraryItems]);

  const handleInputChange = (val: string) => {
    setInput(val);
    const m = val.match(/(?:^|\s)@([^\s@]*)$/);
    setMentionQuery(m ? m[1] : null);
  };

  const pickMention = (ref: ChatReference) => {
    setReferences((prev) => (prev.some((r) => r.id === ref.id) ? prev : [...prev, ref]));
    setInput((prev) => prev.replace(/(?:^|\s)@([^\s@]*)$/, ' ').trimStart());
    setMentionQuery(null);
  };

  const refKindTag = (kind: ChatReference['kind']) => {
    if (kind === 'layer') return t.agentCiteLayer;
    if (kind === 'script') return t.agentCiteScript;
    if (kind === 'attachment') return t.agentCiteAttachment;
    return t.agentCiteLibrary;
  };

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [projects, activeProjectId]
  );

  const projectLabel = activeProject ? activeProject.name : t.agentProjectBtn;

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    return q
      ? projects.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.researchRoot.toLowerCase().includes(q)
        )
      : projects;
  }, [projects, projectSearch]);

  const filteredConvs = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return q ? conversations.filter((c) => c.title.toLowerCase().includes(q)) : conversations;
  }, [conversations, historyQuery]);

  const renderComposer = () => (
    <div className="agent-composer-wrap">
      <input
        ref={attachInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleUploadAttachments(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {mentionQuery !== null && mentionCandidates.length > 0 && (
        <div className="mention-popup">
          {mentionCandidates.map((cand) => (
            <button key={cand.id} className="mention-item" onClick={() => pickMention(cand)}>
              <span className="layer-type-tag vector">{refKindTag(cand.kind)}</span>
              <span className="mention-name">{cand.name}</span>
            </button>
          ))}
        </div>
      )}

      {references.length > 0 && (
        <div className="ref-chips-row">
          {references.map((r) => (
            <span key={r.id} className="ref-chip">
              <span className="ref-chip-kind">{refKindTag(r.kind)}</span>
              <span>{r.name}</span>
              <button
                className="ref-chip-close"
                onClick={() => setReferences((prev) => prev.filter((x) => x.id !== r.id))}
              >
                <X size={10} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="agent-composer-box">
        {editingMsgId && <div className="editing-banner">{t.agentEditingHint}</div>}
        <textarea
          rows={messages.length === 0 ? 3 : 2}
          value={input}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend(undefined, e.ctrlKey || e.metaKey);
            }
          }}
          placeholder={busy ? t.agentRunningPlaceholder : t.agentInputPlaceholder}
        />
        <div className="agent-composer-bar">
          <div className="agent-composer-left">
            <button
              className="composer-icon-btn"
              onClick={() => attachInputRef.current?.click()}
              title={t.agentAttachBtn}
            >
              <Paperclip size={13} />
            </button>

            <select
              className="composer-select"
              value={settings.permissionMode}
              onChange={(e) => void handlePermissionChange(e.target.value as PermissionMode)}
              title={t.settingsCatPermissions}
            >
              <option value="ask">{t.agentPermAsk}</option>
              <option value="assist">{t.agentPermAssist}</option>
              <option value="full">{t.agentPermFull}</option>
            </select>

            <button
              className={`composer-icon-btn ${recording ? 'active-icon' : ''}`}
              onClick={handleToggleVoice}
              title={recording ? t.agentVoiceStop : t.agentVoiceStart}
            >
              {recording ? <MicOff size={13} color="var(--danger)" /> : <Mic size={13} />}
            </button>
          </div>

          <div className="agent-composer-right">
            {editingMsgId && (
              <button
                type="button"
                className="composer-pill"
                onClick={() => {
                  setEditingMsgId(null);
                  setInput('');
                }}
              >
                {t.agentCancelEdit}
              </button>
            )}
            {/* 模型与 API / 中转站配置合并为同一入口，固定在发送按钮左侧 */}
            <div className="popover-anchor" style={{ minWidth: 0, maxWidth: 190, display: 'flex' }}>
            <button
              className={`composer-pill model-pill-wide ${modelMenuOpen ? 'open' : ''}`}
              onClick={async () => {
                const willOpen = !modelMenuOpen;
                setModelMenuOpen(willOpen);
                setHarnessMenuOpen(false);
                if (!willOpen || !kernelReady) return;
                if (activeProfile && discoveredRelayModels.length === 0) {
                  const isOfficialDs =
                    activeProfile.profileId === 'deepseek_official_account' && deepseekAccount?.signedIn;
                  const canAutoFetch =
                    isOfficialDs ||
                    activeProfile.serviceType === 'local' ||
                    Boolean(activeProfile.apiKey?.trim());
                  if (canAutoFetch && activeProfile.baseUrl) {
                    setDiscoveringRelay(true);
                    setRelayDiscoverNote(null);
                    try {
                      const res = isOfficialDs
                        ? await kernelCommand<{ models?: Array<string | { id?: string; modelId?: string }> }>(
                            'deepseek_models',
                            {},
                            20000
                          )
                        : await kernelCommand<{ models?: Array<string | { id?: string; modelId?: string }> }>(
                            'discover_models',
                            { model: activeProfile },
                            20000
                          );
                      const ids = (res.result?.models || [])
                        .map((m) => (typeof m === 'string' ? m : m.id || m.modelId || ''))
                        .filter(Boolean);
                      setDiscoveredRelayModels(ids);
                      if (ids.length > 0) {
                        setRelayDiscoverNote(
                          locale === 'zh' ? `已实时识别 ${ids.length} 个模型 ID` : `Loaded ${ids.length} live model IDs`
                        );
                      }
                    } catch (err) {
                      setRelayDiscoverNote(String(err).replace(/^Error:\s*/i, ''));
                    } finally {
                      setDiscoveringRelay(false);
                    }
                  }
                }
              }}
              title={t.agentModelConfig}
            >
              <Cpu size={11} style={{ flexShrink: 0 }} />
              <span
                className="composer-pill-text"
                style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}
                title={activeProfile?.modelId || t.agentNoModel}
              >
                {activeProfile ? activeProfile.modelId || activeProfile.profileName : t.agentNoModel}
              </span>
              <ChevronDown size={10} style={{ flexShrink: 0 }} />
            </button>

            {modelMenuOpen && (
              <div className="floating-popover right" style={{ width: 282, bottom: 'calc(100% + 6px)', top: 'auto' }}>
                <>
                  <div className="popover-meta" style={{ fontWeight: 600 }}>
                    {t.modelProfiles}
                  </div>
                  <div className="popover-list" style={{ maxHeight: 136 }}>
                    {settings.profiles.length === 0 ? (
                      <div className="popover-empty">{t.agentNoModel}</div>
                    ) : (
                        settings.profiles.map((p) => (
                          <button
                            key={p.profileId}
                            className={`popover-item ${p.profileId === settings.activeProfileId ? 'active' : ''}`}
                            onClick={async () => {
                              setModelMenuOpen(false);
                              setDiscoveredRelayModels([]);
                              setRelayDiscoverNote(null);
                              await handleSaveModelProfile(p, true);
                            }}
                            title={`${p.modelId} (${p.profileName})`}
                          >
                            <span className="popover-item-text" style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, fontWeight: 500 }}>
                                {p.modelId}
                              </span>
                              {p.profileName && p.profileName !== p.modelId && (
                                <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                                  {p.profileName}
                                </span>
                              )}
                            </span>
                            {p.profileId === settings.activeProfileId && <Check size={12} color="var(--accent)" />}
                          </button>
                        ))
                      )}
                    </div>

                    {activeProfile?.baseUrl && (
                      <>
                        <div className="popover-divider" />
                        <button
                          className="popover-action"
                          disabled={discoveringRelay || !kernelReady}
                          onClick={async () => {
                            setDiscoveringRelay(true);
                            setRelayDiscoverNote(null);
                            try {
                              const isOfficialDs =
                                activeProfile.profileId === 'deepseek_official_account' && deepseekAccount?.signedIn;
                              const res = isOfficialDs
                                ? await kernelCommand<{
                                    models?: Array<string | { id?: string; modelId?: string }>;
                                  }>('deepseek_models', {}, 25000)
                                : await kernelCommand<{
                                    models?: Array<string | { id?: string; modelId?: string }>;
                                  }>('discover_models', { model: activeProfile }, 25000);
                              const ids = (res.result?.models || [])
                                .map((m) => (typeof m === 'string' ? m : m.id || m.modelId || ''))
                                .filter(Boolean);
                              setDiscoveredRelayModels(ids);
                              setRelaySearch('');
                              setRelayDiscoverNote(
                                ids.length > 0
                                  ? locale === 'zh'
                                    ? `已识别 ${ids.length} 个可用模型 ID`
                                    : `Discovered ${ids.length} model IDs`
                                  : locale === 'zh'
                                  ? '接口未返回模型列表，请检查服务地址或密钥'
                                  : 'No models returned by endpoint'
                              );
                            } catch (err) {
                              setRelayDiscoverNote(String(err).replace(/^Error:\s*/i, ''));
                            } finally {
                              setDiscoveringRelay(false);
                            }
                          }}
                        >
                          <RefreshCw size={11} className={discoveringRelay ? 'spin' : ''} />
                          <span>
                            {discoveringRelay
                              ? t.modelDiscovering
                              : locale === 'zh'
                              ? '自动识别当前接口 / 中转站模型 ID'
                              : 'Auto-Discover Endpoint Model IDs'}
                          </span>
                        </button>

                        {relayDiscoverNote && <div className="popover-note">{relayDiscoverNote}</div>}

                        {discoveredRelayModels.length > 0 && (
                          <>
                            {discoveredRelayModels.length > 6 && (
                              <input
                                className="prop-input"
                                style={{ marginTop: 5, height: 24, fontSize: 11, fontFamily: 'var(--font-mono)' }}
                                value={relaySearch}
                                onChange={(e) => setRelaySearch(e.target.value)}
                                placeholder={locale === 'zh' ? '筛选模型 ID…' : 'Filter model IDs…'}
                              />
                            )}
                            <div className="popover-list" style={{ maxHeight: 165, marginTop: 4 }}>
                              {discoveredRelayModels
                                .filter(
                                  (mid) =>
                                    !relaySearch.trim() ||
                                    mid.toLowerCase().includes(relaySearch.trim().toLowerCase())
                                )
                                .map((mid) => (
                                  <button
                                    key={mid}
                                    className={`popover-item ${activeProfile.modelId === mid ? 'active' : ''}`}
                                    onClick={async () => {
                                      setModelMenuOpen(false);
                                      await handleSaveModelProfile({ ...activeProfile, modelId: mid }, true);
                                    }}
                                    title={mid}
                                  >
                                    <span
                                      className="popover-item-text"
                                      style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}
                                    >
                                      {mid}
                                    </span>
                                    {activeProfile.modelId === mid && <Check size={12} color="var(--accent)" />}
                                  </button>
                                ))}
                            </div>
                          </>
                        )}
                      </>
                    )}

                    <div className="popover-divider" />
                    {/* 模型、账号与接口配置统一收敛到这一个入口，避免底部出现两个重复按钮 */}
                    <button
                      className="popover-action"
                      onClick={() => {
                        setModelMenuOpen(false);
                        setModelModalOpen(true);
                      }}
                    >
                      <KeyRound size={12} />
                      <span>{locale === 'zh' ? '配置 API / 中转站与模型' : 'Configure API / Relay & Models'}</span>
                    </button>

                  </>
              </div>
            )}
          </div>
            {prefs.showContextUsage && (
              <div className="ctx-ring" title={t.agentContextUsageTitle}>
                <svg width="15" height="15" viewBox="0 0 18 18">
                  <circle cx="9" cy="9" r="6.5" fill="none" stroke="var(--border-strong)" strokeWidth="2" />
                  {latestPercent !== null && (
                    <circle
                      cx="9"
                      cy="9"
                      r="6.5"
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth="2"
                      strokeDasharray={`${Math.min(100, latestPercent) * 0.408} 41`}
                      transform="rotate(-90 9 9)"
                    />
                  )}
                </svg>
                {latestPercent !== null && <span>{latestPercent}%</span>}
              </div>
            )}

            {busy ? (
              <>
                {input.trim() && (
                  <button
                    className="btn compact-btn"
                    onClick={() => void handleSend(undefined, false)}
                  >
                    {prefs.followUpBehavior === 'followUp' ? t.agentQueue : t.agentSteer}
                  </button>
                )}
                <button className="composer-send-btn danger" onClick={() => void handleStop()} title={t.agentStop}>
                  <Square size={11} />
                </button>
              </>
            ) : (
              <button
                className="composer-send-btn"
                onClick={() => void handleSend()}
                disabled={!input.trim()}
                title={t.agentSend}
              >
                <Send size={12} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="agent-pane">
      {/* Monster Hero Header Bar */}
      <div className="agent-header-bar">
        <button className="btn compact-btn" onClick={() => void handleNewTask()} title={t.agentNewTask}>
          <Plus size={12} />
          <span>{t.agentNewTask}</span>
        </button>

        <div className="agent-header-actions">
          <button
            className={`btn compact-btn agent-head-ghost ${historyOpen ? 'active-icon' : ''}`}
            onClick={() => {
              setHistoryOpen((v) => !v);
              setArtifactsOpen(false);
            }}
            title={t.agentHistory}
          >
            <History size={12} />
            <span>{t.agentHistory}</span>
          </button>
          {messages.length > 0 && (
            <button
              className="icon-btn"
              onClick={handleExportMd}
              title={t.agentExport}
            >
              <Download size={12} />
            </button>
          )}
        </div>
      </div>

      {learningProjectContext && (
        <div
          className="agent-learning-context"
          title={
            learningProjectContext.projectDescription ||
            (locale === 'zh' ? '当前知识项目：智能体生成的可视化会保存到这里' : 'Active knowledge project')
          }
        >
          <FolderOpen size={11} />
          <span className="agent-learning-context-tag">{locale === 'zh' ? '知识项目' : 'Project'}</span>
          <strong className="agent-learning-context-name">{learningProjectContext.projectName}</strong>
          {learningProjectContext.activeSceneTitle && (
            <span className="agent-learning-context-scene">· {learningProjectContext.activeSceneTitle}</span>
          )}
        </div>
      )}

      {/* Conversation History Drawer */}
      {historyOpen && (
        <div className="history-drawer">
          <input
            className="prop-input"
            style={{ marginBottom: 6, height: 24 }}
            value={historyQuery}
            onChange={(e) => setHistoryQuery(e.target.value)}
            placeholder={t.agentHistory}
          />
          {filteredConvs.length === 0 ? (
            <div className="empty-state" style={{ padding: 10 }}>
              {t.agentHistoryEmpty}
            </div>
          ) : (
            filteredConvs.map((c) => (
              <div
                key={c.id}
                className={`list-item ${c.id === convId ? 'active' : ''}`}
                onClick={async () => {
                  if (busy) return;
                  setConvId(c.id);
                  setMessages(c.messages || []);
                  setHistoryOpen(false);
                  if (kernelReady) {
                    const historyTurns = (c.messages || [])
                      .filter((m) => m.content?.trim())
                      .map((m) => ({ role: m.role, content: m.content }));
                    try {
                      await kernelCommand(
                        'initialize',
                        {
                          harness: settings.harness,
                          sessionFile: c.sessionFile || null,
                          history: c.sessionFile ? undefined : historyTurns,
                        },
                        30000
                      );
                    } catch {
                      // fallback to fresh session if old sessionFile was removed
                    }
                  }
                }}
              >
                <span className="list-item-label" title={c.title}>
                  {c.pinned ? '★ ' : ''}
                  {c.title}
                </span>
                <button
                  className="icon-btn list-item-action"
                  onClick={async (e) => {
                    e.stopPropagation();
                    await saveConversation({ ...c, pinned: !c.pinned });
                    setConversations(await listConversations());
                  }}
                  title={c.pinned ? t.agentUnpin : t.agentPin}
                >
                  <Pin size={11} />
                </button>
                <button
                  className="icon-btn list-item-action"
                  onClick={async (e) => {
                    e.stopPropagation();
                    await deleteConversation(c.id);
                    setConversations(await listConversations());
                  }}
                  title={t.agentDeleteConv}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {/* Artifacts (Outputs & Sources) Drawer */}
      {artifactsOpen && (
        <div className="history-drawer">
          <div className="prop-label">{t.agentArtifactsOutputs}</div>
          {artifacts.outputs.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>{t.agentArtifactsEmpty}</div>
          ) : (
            artifacts.outputs.map((item) => (
              <div key={item} className="list-item" style={{ padding: '3px 6px', fontSize: 11 }}>
                <Wrench size={11} />
                <span className="list-item-label">{item}</span>
              </div>
            ))
          )}
          <div className="prop-label" style={{ marginTop: 6 }}>
            {t.agentArtifactsSources}
          </div>
          {artifacts.sources.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t.agentArtifactsEmpty}</div>
          ) : (
            artifacts.sources.map((src) => (
              <div key={src} className="list-item" style={{ padding: '3px 6px', fontSize: 11 }}>
                <Paperclip size={11} />
                <span className="list-item-label">{src}</span>
              </div>
            ))
          )}
        </div>
      )}

      {/* Vertically Centered Welcome State vs Active Conversation Stream */}
      {messages.length === 0 ? (
        <div className="agent-welcome">
          <div className="agent-welcome-inner">
            {prefs.showWeather && (
              <button
                className="weather-banner"
                onClick={() => void handlePickWeatherCity()}
                title={t.agentWeatherCityHint}
              >
                <CloudSun size={13} color="var(--accent)" />
                <span>
                  {nowClock.toLocaleDateString(locale === 'zh' ? 'zh-CN' : 'en-US', {
                    month: 'short',
                    day: 'numeric',
                    weekday: 'short',
                  })}{' '}
                  {nowClock.toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
                {weather && (
                  <>
                    <span>·</span>
                    <span>
                      {weather.city}{' '}
                      {weather.temperature !== null ? `${Math.round(weather.temperature)}°C` : ''}{' '}
                      {weatherCodeLabel(weather.weatherCode, locale)}
                    </span>
                  </>
                )}
              </button>
            )}

            <div className="agent-welcome-top">
              <div className="agent-welcome-icon monster-hero-badge">
                <MonsterHeroIcon size={40} />
              </div>
              <h2 className="agent-welcome-title">{t.agentWelcomeHeading}</h2>
            </div>

            {renderComposer()}

            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button className="mini-chip" onClick={handleUnderstandProject}>
                <Info size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                <span>{t.agentUnderstandProject}</span>
              </button>
            </div>

            <div className="task-suggestions">
              <div className="prop-label" style={{ marginBottom: 6 }}>
                {t.agentQuickHeading}
              </div>
              <div className="task-grid">
                {t.agentQuickTasks.map((task) => (
                  <button
                    key={task.title}
                    className="task-card"
                    onClick={() => setInput(task.prompt)}
                  >
                    {task.title}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="agent-stream-shell">
            {/* Vertical Conversation Navigator Rail (Port of ConversationNavigator.cs) */}
            {userTurnAnchors.length > 0 && (
              <div className="conv-nav-rail">
                {userTurnAnchors.map((anchor) => {
                  const marked = Boolean(bookmarks[anchor.id]);
                  return (
                    <button
                      key={anchor.id}
                      className={`conv-nav-dot ${marked ? 'bookmarked' : ''}`}
                      title={anchor.content.slice(0, 60)}
                      onClick={() =>
                        msgDomRefs.current[anchor.id]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                      }
                    />
                  );
                })}
              </div>
            )}

            <div className="agent-messages">
              {messages.map((m) => (
                <div
                  key={m.id}
                  ref={(el) => {
                    msgDomRefs.current[m.id] = el;
                  }}
                  className={`agent-msg ${m.role}`}
                >
                  <div className="agent-msg-meta">
                    <span>{m.role === 'user' ? t.agentRoleUser : t.agentRoleAssistant}</span>
                    <div className="msg-hover-actions">
                      {m.role === 'user' && !busy && (
                        <>
                          <button
                            className="icon-btn"
                            onClick={() =>
                              setBookmarks((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                            }
                            title={t.agentBookmarkMsg}
                          >
                            <Bookmark size={11} color={bookmarks[m.id] ? 'var(--accent)' : undefined} />
                          </button>
                          <button
                            className="icon-btn"
                            onClick={() => {
                              setEditingMsgId(m.id);
                              setInput(m.content);
                            }}
                            title={t.agentEditMsg}
                          >
                            <Pencil size={11} />
                          </button>
                        </>
                      )}
                      {m.content && (
                        <>
                          <button
                            className="icon-btn"
                            onClick={() =>
                              setInput((prev) => `${prev ? prev + '\n' : ''}> ${m.content.slice(0, 240)}\n`)
                            }
                            title={t.agentQuoteMsg}
                          >
                            <Quote size={11} />
                          </button>
                          <button
                            className="icon-btn"
                            onClick={() => void navigator.clipboard?.writeText(m.content)}
                            title={t.agentCopyMsg}
                          >
                            <Copy size={11} />
                          </button>
                        </>
                      )}
                      <span>{m.timestamp}</span>
                    </div>
                  </div>

                  {m.references && m.references.length > 0 && (
                    <div className="ref-chips-row" style={{ marginBottom: 6 }}>
                      {m.references.map((r) => (
                        <span key={r.id} className="ref-chip">
                          <span className="ref-chip-kind">{refKindTag(r.kind)}</span>
                          <span>{r.name}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {m.thinking && (
                    <div className="thinking-box">
                      <button
                        className="thinking-toggle"
                        onClick={() =>
                          setExpandedThinking((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                        }
                      >
                        {expandedThinking[m.id] ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <span>{t.agentThinking}</span>
                      </button>
                      {expandedThinking[m.id] && <div className="thinking-body">{m.thinking}</div>}
                    </div>
                  )}

                  {m.plan && m.plan.length > 0 && (
                    <div className="plan-box">
                      <div className="prop-label">{t.agentPlanTitle}</div>
                      {m.plan.map((p, idx) => (
                        <div key={idx} className="plan-row">
                          <span className={`plan-dot ${p.status}`} />
                          <span>{p.step}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {m.tools && m.tools.length > 0 && (
                    <div className="tool-list">
                      {m.tools.map((tl) => {
                        const open = Boolean(expandedTools[tl.callId]);
                        return (
                          <div key={tl.callId} className={`tool-card ${tl.status}`}>
                            <button
                              className="tool-card-head"
                              onClick={() =>
                                setExpandedTools((prev) => ({ ...prev, [tl.callId]: !open }))
                              }
                            >
                              <Wrench size={11} />
                              <span className="tool-card-name">{tl.name}</span>
                              <span className="tool-card-status">
                                {tl.status === 'running'
                                  ? t.agentToolRunning
                                  : tl.status === 'error'
                                  ? t.agentToolError
                                  : t.agentToolDone}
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

                  {m.content && (
                    <div className="agent-msg-body">
                      {m.role === 'assistant' ? <MarkdownContent text={m.content} /> : m.content}
                    </div>
                  )}

                  {m.codeBlock && (
                    <div className="agent-code-actions">
                      <button className="btn compact-btn" onClick={() => onApplyCode(m.codeBlock!, false)}>
                        <Code2 size={12} />
                        <span>{t.agentInsertCode}</span>
                      </button>
                      <button className="btn btn-primary compact-btn" onClick={() => onApplyCode(m.codeBlock!, true)}>
                        <Play size={12} />
                        <span>{t.agentApplyRun}</span>
                      </button>
                    </div>
                  )}

                  {prefs.showUsage && m.metrics && (
                    <div className="metrics-line">
                      <span>
                        {t.agentMetricsTokens(
                          formatTokens(m.metrics.inputTokens),
                          formatTokens(m.metrics.outputTokens)
                        )}
                      </span>
                      {m.metrics.loopStats?.cacheHitRatePct != null && (
                        <span>{t.agentMetricsCache(m.metrics.loopStats.cacheHitRatePct.toFixed(0))}</span>
                      )}
                      {m.metrics.cost?.total ? (
                        <span>
                          {t.agentMetricsCost(
                            `${m.metrics.cost.currency || '$'}${m.metrics.cost.total.toFixed(4)}`
                          )}
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
              ))}

              {approval && (
                <div className="approval-card">
                  <div className="approval-title">
                    <Shield size={13} color="var(--warning)" />
                    <span>{t.agentApprovalTitle}</span>
                  </div>
                  <div className="approval-meta">{approval.toolName}</div>
                  {approval.summary && <div className="approval-summary">{approval.summary}</div>}
                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    <button className="btn btn-primary compact-btn" onClick={() => void handleApproval(true)}>
                      <Check size={12} />
                      <span>{t.agentApprove}</span>
                    </button>
                    <button className="btn compact-btn" onClick={() => void handleApproval(false)}>
                      <X size={12} />
                      <span>{t.agentDeny}</span>
                    </button>
                  </div>
                </div>
              )}

              {busy && activityText && <div className="activity-pill">{activityText}</div>}
              {statusError && <div className="inline-error">{statusError}</div>}
              <div ref={endRef} />
            </div>
          </div>

          {renderComposer()}
        </>
      )}

      <ModelSettingsModal
        t={t}
        open={modelModalOpen}
        profiles={settings.profiles}
        activeProfileId={settings.activeProfileId}
        onClose={() => setModelModalOpen(false)}
        onSaveProfile={handleSaveModelProfile}
        onDeleteProfile={handleDeleteModelProfile}
      />

      <AgentSettingsModal
        t={t}
        open={settingsModalOpen}
        locale={locale}
        theme={theme}
        settings={settings}
        activeProfile={activeProfile}
        kernelReady={kernelReady}
        onClose={() => setSettingsModalOpen(false)}
        onSaveSettings={handleSaveSettingsPatch}
        onChangeLocale={onChangeLocale}
        onChangeTheme={onChangeTheme}
        onOpenModels={() => setModelModalOpen(true)}
        onOpenPlugins={onOpenPluginsSidebar}
      />

      {/* Create Research Project Modal (1:1 Port of CreateProjectDialog.cs) */}
      {createProjOpen && (
        <div className="modal-backdrop" onClick={() => setCreateProjOpen(false)}>
          <div className="modal-card" style={{ width: 'min(460px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>{t.agentProjectModalTitle}</span>
              <button className="icon-btn" onClick={() => setCreateProjOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="modal-form">
              <label className="form-field">
                <span>{t.agentProjectNameLabel}</span>
                <input
                  className="prop-input"
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  placeholder={t.agentProjectNameLabel}
                />
              </label>
              <label className="form-field">
                <span>{t.agentProjectFolderLabel}</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="prop-input"
                    value={newProjFolder}
                    onChange={(e) => setNewProjFolder(e.target.value)}
                    placeholder="C:\Workspace\my_gis_project"
                  />
                  <button
                    className="btn"
                    disabled={browsingFolder}
                    onClick={() => void handleBrowseFolder()}
                  >
                    <FolderOpen size={13} />
                    <span>{t.agentProjectBrowse}</span>
                  </button>
                </div>
              </label>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setCreateProjOpen(false)}>
                {t.modelClose}
              </button>
              <button
                className="btn btn-primary"
                disabled={!newProjFolder.trim()}
                onClick={() => void handleCreateProject()}
              >
                {t.agentProjectCreateBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
