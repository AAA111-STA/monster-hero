import { BlenderShelf } from './BlenderShelf';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  CircleHelp,
  Code2,
  Copy,
  Eye,
  EyeOff,
  Expand,
  Focus,
  FolderKanban,
  FolderOpen,
  Grid,
    Loader2,
  MousePointer2,
  Move,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Triangle,
  X,
} from 'lucide-react';
import {
  AGENT_BRIDGE_URL, subscribeBridge,
  createLearningProjectApi,
  createLearningSceneApi,
  deleteLearningProjectApi,
  deleteLearningSceneApi,
  getLearningProjectApi,
  listLearningProjectsApi,
  updateLearningProjectApi,
  updateLearningSceneApi,
} from '../api';
import type { PixelSpectrumResult } from '../types';
import type { UiLocale } from '../i18n';
import { LEARNING_SUBJECT_LABELS, cloneScene } from '../learning/examples';
import { evalNumber, evalVec3 } from '../learning/expr';
import type {
  LearningObject,
  LearningProject,
  LearningProjectSummary,
  LearningScene,
  LearningStep,
} from '../learning/types';
import {
  LearningSceneCanvas,
  type LearningSceneCanvasHandle,
  type ViewportShadingMode,
  type ViewportTransformMode,
} from './LearningSceneCanvas';

export type MechanismTopicId = string;

export interface LearningAgentContext {
  projectId: string;
  projectName: string;
  projectDescription?: string;
  activeSceneTitle?: string;
  sceneCount: number;
}

type AddPrimitiveType = 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane';
type BottomTab = 'steps' | 'vars' | 'formulas' | 'quiz';

interface MechanismLabViewProps {
  locale: UiLocale;
  activeTopic: MechanismTopicId;
  onSelectTopic: (topic: MechanismTopicId) => void;
  probedSpectrum?: PixelSpectrumResult | null;
  onInsertCode?: (code: string, title?: string) => void;
  onRunCode?: (code: string) => void;
  blenderPick?: {uid:string;index:number}|null;
  consumeBlender?:()=>void;
  onBlenderRendered?: () => void;
  onContextChange?: (ctx: LearningAgentContext | null) => void;
  onAskAgent?: (prompt: string) => void;
}

function defaultVarValues(scene: LearningScene): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of scene.variables || []) out[v.key] = v.value;
  return out;
}

function fmtVal(v: number, step?: number): string {
  if (!Number.isFinite(v)) return '0';
  const s = Math.abs(step || 0.1);
  if (s < 1) return v.toFixed(2).replace(/\.?0+$/, '');
  return String(Math.round(v * 10) / 10);
}

function fmtTime(iso?: string, isZh = true): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diff = Date.now() - d.getTime();
  if (diff < 60_000) return isZh ? '刚刚' : 'just now';
  if (diff < 3_600_000) return isZh ? `${Math.round(diff / 60_000)} 分钟前` : `${Math.round(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return isZh ? `${Math.round(diff / 3_600_000)} 小时前` : `${Math.round(diff / 3_600_000)}h ago`;
  return d.toLocaleDateString(isZh ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric' });
}

function safeHex(v: unknown, fallback = '#60A5FA'): string {
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
    if (/^#[0-9a-fA-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return fallback;
}

function round3(v: number): number {
  return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0;
}

function objectLabel(o: LearningObject, idx: number, isZh: boolean): string {
  if (o.name) return String(o.name);
  if (o.id) return String(o.id);
  return `${isZh ? '对象' : 'Object'} ${idx + 1}`;
}

function ObjectTypeIcon({ type, color, size = 12 }: { type: string; color?: string; size?: number }) {
  const t = String(type || '').toLowerCase();
  const style = { color, flexShrink: 0 } as React.CSSProperties;
  if (t === 'sphere') return <Circle size={size} style={style} />;
  if (t === 'plane') return <Square size={size} style={style} />;
  if (t === 'cone') return <Triangle size={size} style={style} />;
  if (t === 'cylinder' || t === 'torus') return <Sliders size={size} style={style} />;
  if (t === 'label') return <Sparkles size={size} style={style} />;
  return <Box size={size} style={style} />;
}

const NumField: React.FC<{ value: number; onCommit: (n: number) => void; step?: number }> = ({ value, onCommit, step = 0.1 }) => {
  const fmt = (v: number) => (Number.isFinite(v) ? String(round3(v)) : '0');
  const [draft, setDraft] = useState(fmt(value));
  useEffect(() => {
    setDraft(fmt(value));
  }, [value]);
  return (
    <input
      className="blender-num-input"
      type="number"
      step={step}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(n)) onCommit(n);
      }}
      onBlur={() => setDraft(fmt(value))}
    />
  );
};

export const MechanismLabView: React.FC<MechanismLabViewProps> = ({
  locale,
  activeTopic,
  blenderPick,consumeBlender,
  onSelectTopic,
  probedSpectrum,
  onInsertCode,
  onContextChange,
  onAskAgent,
}) => {
  const isZh = locale === 'zh';

  const [projects, setProjects] = useState<LearningProjectSummary[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [activeProject, setActiveProject] = useState<LearningProject | null>(null);
  const [projectLoading, setProjectLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [currentSceneId, setCurrentSceneId] = useState<string | null>(null);
  const [scene, setScene] = useState<LearningScene | null>(null);
  const [varValues, setVarValues] = useState<Record<string, number>>({});
  const [stepIndex, setStepIndex] = useState(0);
  const [focusMode, setFocusMode] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [quizChoice, setQuizChoice] = useState<number | null>(null);
  const [bottomTab, setBottomTab] = useState<BottomTab>('steps');
  const [bottomOpen, setBottomOpen] = useState(true);
  const [stats, setStats] = useState<{ objects: number; visible: number }>({ objects: 0, visible: 0 });
  const [toast, setToast] = useState<string | null>(null);

  // Blender-style modeling workspace state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [transformMode, setTransformMode] = useState<ViewportTransformMode>('select');
  const [shading, setShading] = useState<ViewportShadingMode>('material');
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const [showNewModal, setShowNewModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const playDirRef = useRef(1);
  const sceneKeyRef = useRef(0);
  const lastOpenedRef = useRef('');
  const activeProjectRef = useRef<LearningProject | null>(null);
  activeProjectRef.current = activeProject;
  const currentSceneIdRef = useRef<string | null>(currentSceneId);
  currentSceneIdRef.current = currentSceneId;
  const sceneRef = useRef<LearningScene | null>(scene);
  sceneRef.current = scene;
  const saveTimerRef = useRef<number | null>(null);
  const canvasRef = useRef<LearningSceneCanvasHandle | null>(null);
  const onContextChangeRef = useRef(onContextChange);
  onContextChangeRef.current = onContextChange;
  const activeTopicRef = useRef(activeTopic);
  activeTopicRef.current = activeTopic;

  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((cur) => (cur === text ? null : cur)), 3200);
  }, []);

  const blankScene = useMemo<LearningScene>(
    () => ({
      title: isZh ? '未命名 3D 场景' : 'Untitled 3D Scene',
      subtitle: '',
      subject: 'other',
      summary: '',
      background: '#0b1220',
      camera: { position: [9, 7, 11], target: [0, 1.5, 0], fov: 45 },
      lights: [
        { position: [10, 18, 12], intensity: 1.3, color: '#fff7e0' },
        { position: [-12, 8, -8], intensity: 0.48, color: '#93c5fd' },
      ],
      variables: [],
      objects: [],
      steps: [],
      formulaCards: [],
      quiz: null,
    }),
    [isZh]
  );

  const applyProject = useCallback(
    (project: LearningProject, preferredSceneId?: string | null) => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setActiveProject(project);
      const scenes = Array.isArray(project.scenes) ? project.scenes : [];
      const target =
        scenes.find((s) => s.id === preferredSceneId) ||
        scenes.find((s) => s.id === project.activeSceneId) ||
        scenes[scenes.length - 1] ||
        null;
      const nextSceneId = target?.id || null;
      currentSceneIdRef.current = nextSceneId;
      setCurrentSceneId(nextSceneId);
      setLoadError(null);
      setPlaying(false);
      setQuizChoice(null);
      setStepIndex(0);
      setSaveState('idle');
      let nextScene: LearningScene | null = null;
      if (target?.scene) {
        const cloned = cloneScene(target.scene);
        nextScene = cloned;
        setScene(cloned);
        setVarValues(defaultVarValues(cloned));
        setStats({ objects: cloned.objects.length, visible: cloned.objects.length });
      } else {
        nextScene = null;
        setScene(null);
        setVarValues({});
        setStats({ objects: 0, visible: 0 });
      }
      sceneRef.current = nextScene;
      setSelectedId((prev) => (prev && nextScene?.objects.some((o) => o.id === prev) ? prev : null));
      sceneKeyRef.current += 1;
    },
    []
  );

  const openProject = useCallback(
    async (id: string, syncTopic = true) => {
      const pid = String(id || '').trim();
      if (!pid) return;
      setProjectLoading(true);
      setLoadError(null);
      try {
        const res = await getLearningProjectApi(pid);
        lastOpenedRef.current = pid;
        applyProject(res.project);
        if (syncTopic && activeTopicRef.current !== pid) onSelectTopic(pid);
      } catch (e) {
        setLoadError(String((e as Error)?.message || e));
        setActiveProject(null);
        setScene(null);
        setCurrentSceneId(null);
        sceneRef.current = null;
        currentSceneIdRef.current = null;
      } finally {
        setProjectLoading(false);
      }
    },
    [applyProject, onSelectTopic]
  );

  const refreshProjectList = useCallback(async () => {
    try {
      const list = await listLearningProjectsApi();
      setProjects(list);
      return list;
    } catch {
      return null;
    }
  }, []);

  // Initial load: no demo content, open the last active project if it still exists.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setProjectsLoading(true);
      try {
        const list = await listLearningProjectsApi();
        if (cancelled) return;
        setProjects(list);
        const requested = String(activeTopic || '').trim();
        const targetId = (requested && list.some((p) => p.id === requested) ? requested : list[0]?.id) || '';
        if (targetId) {
          await openProject(targetId, targetId !== requested);
        } else if (requested) {
          onSelectTopic('');
        }
      } catch (e) {
        if (!cancelled) setLoadError(String((e as Error)?.message || e));
      } finally {
        if (!cancelled) setProjectsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External navigation (e.g. agent gis_ui_navigate) → open project by id
  useEffect(() => {
    const pid = String(activeTopic || '').trim();
    if (!pid || pid === lastOpenedRef.current) return;
    if (!projects.some((p) => p.id === pid)) return;
    void openProject(pid, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTopic, projects]);

  // Listen to workbench agent host tools creating projects / generating scenes (ignore our own manual-edit echoes)
  useEffect(() => {
    const es = subscribeBridge();
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type !== 'event') return;
        if (msg.event !== 'host_learning_scene_updated' && msg.event !== 'host_learning_projects_updated') return;
        if (msg.source === 'manual-edit') return;
        void (async () => {
          const list = await listLearningProjectsApi().catch(() => null);
          if (list) setProjects(list);
          const currentId = activeProjectRef.current?.id || '';
          const eventProjectId = String(msg.projectId || '');
          if (msg.event === 'host_learning_scene_updated' && eventProjectId && eventProjectId === currentId) {
            const res = await getLearningProjectApi(eventProjectId).catch(() => null);
            if (res) applyProject(res.project, msg.sceneId || null);
            return;
          }
          if (!currentId && eventProjectId && list?.some((p) => p.id === eventProjectId)) {
            await openProject(eventProjectId, true);
            return;
          }
          if (currentId && eventProjectId === currentId) {
            const res = await getLearningProjectApi(currentId).catch(() => null);
            if (res) applyProject(res.project, res.project.activeSceneId || null);
          } else if (currentId && !list?.some((p) => p.id === currentId)) {
            const next = list?.[0];
            if (next) await openProject(next.id, true);
            else {
              setActiveProject(null);
              setScene(null);
              setCurrentSceneId(null);
              sceneRef.current = null;
              currentSceneIdRef.current = null;
              onSelectTopic('');
            }
          }
        })();
      } catch {
        // ignore malformed SSE chunk
      }
    };
    return () => es.close();
  }, [applyProject, openProject, onSelectTopic]);

  // Send active project context to the native workbench agent panel
  useEffect(() => {
    if (!activeProject) {
      onContextChangeRef.current?.(null);
      return;
    }
    onContextChangeRef.current?.({
      projectId: activeProject.id,
      projectName: activeProject.name,
      projectDescription: activeProject.description || '',
      activeSceneTitle: scene?.title || '',
      sceneCount: activeProject.scenes.length,
    });
  }, [activeProject?.id, activeProject?.name, activeProject?.description, activeProject?.scenes.length, scene?.title]);

  /* ----------------------------- Manual scene persistence ----------------------------- */

  const persistSceneNow = useCallback(
    async (nextScene: LearningScene) => {
      const proj = activeProjectRef.current;
      if (!proj) return;
      setSaveState('saving');
      try {
        const now = new Date().toISOString();
        if (currentSceneIdRef.current) {
          const sid = currentSceneIdRef.current;
          await updateLearningSceneApi(proj.id, sid, nextScene);
          setActiveProject((prev) =>
            prev
              ? {
                  ...prev,
                  activeSceneId: sid,
                  scenes: prev.scenes.map((s) =>
                    s.id === sid ? { ...s, title: nextScene.title, scene: nextScene, updatedAt: now } : s
                  ),
                }
              : prev
          );
        } else {
          const res = await createLearningSceneApi(proj.id, {
            scene: nextScene,
            prompt: isZh ? '手动创建 / 手动建模' : 'Manual modeling',
          });
          currentSceneIdRef.current = res.sceneId;
          setCurrentSceneId(res.sceneId);
          setActiveProject((prev) =>
            prev
              ? {
                  ...prev,
                  activeSceneId: res.sceneId,
                  scenes: [
                    ...prev.scenes,
                    {
                      id: res.sceneId,
                      title: nextScene.title,
                      prompt: '',
                      model: 'manual',
                      createdAt: now,
                      updatedAt: now,
                      scene: nextScene,
                    },
                  ],
                }
              : prev
          );
        }
        await refreshProjectList();
        setSaveState('saved');
        window.setTimeout(() => setSaveState((cur) => (cur === 'saved' ? 'idle' : cur)), 1800);
      } catch (e) {
        setSaveState('error');
        showToast(String((e as Error)?.message || e));
      }
    },
    [isZh, refreshProjectList, showToast]
  );

  const queueSceneSave = useCallback(
    (nextScene: LearningScene) => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      setSaveState('saving');
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void persistSceneNow(nextScene);
      }, 650);
    },
    [persistSceneNow]
  );

  const mutateScene = useCallback(
    (updater: (draft: LearningScene) => LearningScene, save = true) => {
      const base = sceneRef.current ? cloneScene(sceneRef.current) : cloneScene(blankScene);
      const next = updater(base);
      sceneRef.current = next;
      setScene(next);
      if (save) queueSceneSave(next);
    },
    [blankScene, queueSceneSave]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  /* ----------------------------- Project operations ----------------------------- */

  const handleCreateProject = async () => {
    const name = newName.trim();
    if (!name || creating) return;
    setCreating(true);
    setModalError(null);
    try {
      const summary = await createLearningProjectApi(name, newDesc.trim());
      const res = await getLearningProjectApi(summary.id);
      await refreshProjectList();
      lastOpenedRef.current = summary.id;
      applyProject(res.project);
      onSelectTopic(summary.id);
      setShowNewModal(false);
      setNewName('');
      setNewDesc('');
      showToast(isZh ? `已创建知识项目「${summary.name}」` : `Created project “${summary.name}”`);
    } catch (e) {
      setModalError(String((e as Error)?.message || e));
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteProject = async (project: LearningProjectSummary) => {
    const ok = window.confirm(
      isZh
        ? `删除知识项目「${project.name}」及其中 ${project.sceneCount} 个可视化？此操作不可恢复。`
        : `Delete project “${project.name}” and its ${project.sceneCount} visualizations?`
    );
    if (!ok) return;
    try {
      await deleteLearningProjectApi(project.id);
      const list = (await refreshProjectList()) || [];
      if (activeProject?.id === project.id) {
        const next = list[0];
        if (next) await openProject(next.id, true);
        else {
          lastOpenedRef.current = '';
          setActiveProject(null);
          setScene(null);
          sceneRef.current = null;
          setCurrentSceneId(null);
          currentSceneIdRef.current = null;
          setSelectedId(null);
          onSelectTopic('');
        }
      }
    } catch (e) {
      showToast(String((e as Error)?.message || e));
    }
  };

  const handleRenameProject = async () => {
    if (!activeProject) return;
    const next = window.prompt(isZh ? '重命名知识项目' : 'Rename knowledge project', activeProject.name);
    if (!next || !next.trim() || next.trim() === activeProject.name) return;
    try {
      const res = await updateLearningProjectApi(activeProject.id, { name: next.trim() });
      applyProject(res.project, currentSceneIdRef.current);
      await refreshProjectList();
    } catch (e) {
      showToast(String((e as Error)?.message || e));
    }
  };

  const selectScene = async (sceneId: string) => {
    if (!activeProject) return;
    const entry = activeProject.scenes.find((s) => s.id === sceneId);
    if (!entry) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const cloned = cloneScene(entry.scene);
    currentSceneIdRef.current = sceneId;
    sceneRef.current = cloned;
    setCurrentSceneId(sceneId);
    setScene(cloned);
    setVarValues(defaultVarValues(entry.scene));
    setStepIndex(0);
    setQuizChoice(null);
    setPlaying(false);
    setBottomTab('steps');
    setSaveState('idle');
    setSelectedId((prev) => (prev && cloned.objects.some((o) => o.id === prev) ? prev : null));
    setStats({ objects: entry.scene.objects.length, visible: entry.scene.objects.length });
    sceneKeyRef.current += 1;
    setActiveProject((prev) => (prev ? { ...prev, activeSceneId: sceneId } : prev));
    setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? { ...p, activeSceneId: sceneId } : p)));
    try {
      await updateLearningProjectApi(activeProject.id, { activeSceneId: sceneId });
    } catch {}
  };

  const handleDeleteScene = async (sceneId: string) => {
    if (!activeProject) return;
    const entry = activeProject.scenes.find((s) => s.id === sceneId);
    const ok = window.confirm(
      isZh ? `删除可视化「${entry?.scene?.title || entry?.title || '未命名'}」？` : 'Delete this visualization?'
    );
    if (!ok) return;
    try {
      await deleteLearningSceneApi(activeProject.id, sceneId);
      const res = await getLearningProjectApi(activeProject.id);
      applyProject(res.project);
      await refreshProjectList();
    } catch (e) {
      showToast(String((e as Error)?.message || e));
    }
  };

  /* ----------------------------- Blender-style model editing ----------------------------- */

  const selectedObject = useMemo(() => {
    if (!scene || !selectedId) return null;
    return scene.objects.find((o, idx) => String(o.id || o.type || idx) === selectedId) || null;
  }, [scene, selectedId]);

  const handleTransformEnd = useCallback(
    (
      id: string,
      patch: { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }
    ) => {
      mutateScene((sc) => ({
        ...sc,
        objects: sc.objects.map((o, idx) =>
          String(o.id || o.type || idx) === id
            ? {
                ...o,
                position: patch.position.map(round3),
                rotation: patch.rotation.map(round3),
                scale: patch.scale.map(round3),
              }
            : o
        ),
      }));
    },
    [mutateScene]
  );

  const updateSelectedObject = useCallback(
    (patch: Partial<LearningObject>) => {
      if (!selectedId) return;
      mutateScene((sc) => ({
        ...sc,
        objects: sc.objects.map((o, idx) => (String(o.id || o.type || idx) === selectedId ? { ...o, ...patch } : o)),
      }));
    },
    [mutateScene, selectedId]
  );

  const handleSelectFromOutliner = (id: string) => {
    setSelectedId(id);
  };

  const toggleObjectHidden = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    mutateScene((sc) => ({
      ...sc,
      objects: sc.objects.map((o, idx) => {
        const oid = String(o.id || o.type || idx);
        return oid === id ? { ...o, hidden: !o.hidden } : o;
      }),
    }));
    if (selectedId === id) setSelectedId(null);
  };

  const addPrimitive = (type: AddPrimitiveType) => {
    if (!activeProject) {
      setAddMenuOpen(false);
      setShowNewModal(true);
      return;
    }
    const count = sceneRef.current?.objects.length || 0;
    const id = `${type}_${Math.random().toString(36).slice(2, 6)}`;
    const labels: Record<AddPrimitiveType, string> = isZh
      ? { box: '立方体', sphere: '球体', cylinder: '圆柱体', cone: '圆锥体', torus: '圆环', plane: '平面' }
      : { box: 'Cube', sphere: 'Sphere', cylinder: 'Cylinder', cone: 'Cone', torus: 'Torus', plane: 'Plane' };
    const colors: Record<AddPrimitiveType, string> = {
      box: '#60A5FA',
      sphere: '#F59E0B',
      cylinder: '#34D399',
      cone: '#F472B6',
      torus: '#A78BFA',
      plane: '#94A3B8',
    };
    const offset = ((count % 5) - 2) * 1.7;
    const pos: [number, number, number] = type === 'plane' ? [0, 0.01, 0] : [offset, type === 'sphere' ? 1 : 0.75, 0];
    const dims: Partial<LearningObject> =
      type === 'box'
        ? { width: 1.4, height: 1.4, depth: 1.4 }
        : type === 'sphere'
        ? { radius: 0.8 }
        : type === 'cylinder'
        ? { radius: 0.65, height: 1.6 }
        : type === 'cone'
        ? { radius: 0.7, height: 1.5 }
        : type === 'torus'
        ? { radius: 0.8, tube: 0.22 }
        : { width: 4, height: 4 };
    const obj: LearningObject = {
      id,
      name: `${labels[type]}_${count + 1}`,
      type,
      position: pos,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      color: colors[type],
      opacity: type === 'plane' ? 0.55 : 1,
      roughness: 0.55,
      metalness: 0.08,
      ...dims,
    };
    mutateScene((sc) => ({ ...sc, objects: [...sc.objects, obj] }));
    setSelectedId(id);
    setTransformMode('translate');
    setAddMenuOpen(false);
    setBottomTab('steps');
  };

  const duplicateSelected = () => {
    if (!selectedObject || !selectedId) return;
    const newId = `${selectedObject.type || 'obj'}_${Math.random().toString(36).slice(2, 6)}`;
    const pos = evalVec3(selectedObject.position, varValues, [0, 0, 0]);
    const copy: LearningObject = {
      ...cloneScene({ ...blankScene, objects: [selectedObject] }).objects[0],
      id: newId,
      name: `${selectedObject.name || selectedObject.id || selectedObject.type} ${isZh ? '副本' : 'copy'}`,
      position: [round3(pos[0] + 1), round3(pos[1]), round3(pos[2])],
    };
    mutateScene((sc) => ({ ...sc, objects: [...sc.objects, copy] }));
    setSelectedId(newId);
  };

  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    mutateScene((sc) => ({ ...sc, objects: sc.objects.filter((o, idx) => String(o.id || o.type || idx) !== selectedId) }));
    setSelectedId(null);
    setTransformMode('select');
  }, [mutateScene, selectedId]);

  // Blender-like keyboard shortcuts (G / R / S / Esc / Delete / Home)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (!activeProject) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === 'Escape') {
        setTransformMode('select');
        setAddMenuOpen(false);
        setSelectedId(null);
      } else if (e.key === 'g' || e.key === 'G') setTransformMode('translate');
      else if (e.key === 'r' || e.key === 'R') setTransformMode('rotate');
      else if (e.key === 's' || e.key === 'S') setTransformMode('scale');
      else if (e.key === 'Home') {
        e.preventDefault();
        canvasRef.current?.frameAll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeProject, selectedId, deleteSelected]);

  const steps: LearningStep[] = useMemo(() => {
    if (!scene) return [];
    return scene.steps && scene.steps.length
      ? scene.steps
      : scene.summary
      ? [{ title: isZh ? '概览' : 'Overview', explanation: scene.summary, focus: [] }]
      : [];
  }, [scene, isZh]);

  const safeStepIndex = Math.min(stepIndex, Math.max(0, steps.length - 1));
  const currentStep = steps[safeStepIndex];
  const focusIds = focusMode && currentStep?.focus?.length ? currentStep.focus : [];
  const subjectMeta = LEARNING_SUBJECT_LABELS[(scene?.subject || 'other') as string] || LEARNING_SUBJECT_LABELS.other;

  const selectStep = useCallback(
    (idx: number) => {
      const nextIdx = Math.max(0, Math.min(steps.length - 1, idx));
      setStepIndex(nextIdx);
      setPlaying(false);
      setBottomTab('steps');
      setBottomOpen(true);
      const st = steps[nextIdx];
      if (st?.variables && Object.keys(st.variables).length) {
        setVarValues((prev) => ({ ...prev, ...st.variables }));
      }
      setQuizChoice(null);
    },
    [steps]
  );

  // Auto-play animation over the first variable
  useEffect(() => {
    if (!playing || !scene?.variables || !scene.variables.length) return;
    const v = scene.variables[0];
    const tick = Math.max(0.001, v.step || (v.max - v.min) / 100);
    const timer = window.setInterval(() => {
      setVarValues((prev) => {
        const cur = prev[v.key] ?? v.value;
        const span = Math.max(1e-6, v.max - v.min);
        let next = cur + playDirRef.current * tick * Math.max(1, Math.round(span / 60 / tick));
        if (next >= v.max) {
          next = v.max;
          playDirRef.current = -1;
        }
        if (next <= v.min) {
          next = v.min;
          playDirRef.current = 1;
        }
        return { ...prev, [v.key]: Number(next.toFixed(4)) };
      });
    }, 60);
    return () => window.clearInterval(timer);
  }, [playing, scene]);

  const resetVariables = () => {
    if (!scene) return;
    setPlaying(false);
    setVarValues(defaultVarValues(scene));
    setQuizChoice(null);
  };

  const exportJson = () => {
    if (!scene || !activeProject) return;
    const payload = JSON.stringify(
      { project: { id: activeProject.id, name: activeProject.name, description: activeProject.description }, scene },
      null,
      2
    );
    if (onInsertCode) {
      onInsertCode(`# GIS Studio 3D Learning Scene JSON\n"""${payload}"""\n`, 'learning_scene.json');
      showToast(isZh ? '已把场景 JSON 发送到代码编辑器' : 'Scene JSON sent to code editor');
    } else {
      void navigator.clipboard?.writeText(payload).catch(() => {});
      showToast(isZh ? '场景 JSON 已复制到剪贴板' : 'Scene JSON copied to clipboard');
    }
  };

  const starterPrompts = isZh
    ? [
        '把傅里叶变换拆成 3D 动画，解释每个符号和公式',
        '用 3D 讲清楚遥感中的电磁波谱与大气窗口',
        '可视化 SHAP 值如何把模型预测拆解成特征贡献',
      ]
    : [
        'Visualize the Fourier transform in 3D and explain every symbol',
        'Explain the electromagnetic spectrum and atmospheric windows in 3D',
        'Visualize how SHAP values decompose a model prediction',
      ];

  const canvasScene = scene || blankScene;
  const objectsForOutliner = scene?.objects || [];
  const hasInsight = Boolean(
    scene && (steps.length > 0 || (scene.variables?.length || 0) > 0 || (scene.formulaCards?.length || 0) > 0 || scene.quiz)
  );
  const selPos = selectedObject ? evalVec3(selectedObject.position, varValues, [0, 0, 0]) : [0, 0, 0];
  const selRot = selectedObject ? evalVec3(selectedObject.rotation, varValues, [0, 0, 0]) : [0, 0, 0];
  const selScale = selectedObject ? evalVec3(selectedObject.scale, varValues, [1, 1, 1]) : [1, 1, 1];
  const selOpacity = selectedObject ? Math.max(0, Math.min(1, evalNumber(selectedObject.opacity, varValues, 1))) : 1;
  const selColor = safeHex(selectedObject?.color, '#60A5FA');

  const setSelectedVector = (field: 'position' | 'rotation' | 'scale', idx: number, val: number) => {
    const cur = [...(field === 'position' ? selPos : field === 'rotation' ? selRot : selScale)].map(round3);
    cur[idx] = round3(val);
    updateSelectedObject({ [field]: cur });
  };

  const addMenuItems: Array<{ type: AddPrimitiveType; labelZh: string; labelEn: string }> = [
    { type: 'box', labelZh: '立方体', labelEn: 'Cube' },
    { type: 'sphere', labelZh: '球体', labelEn: 'Sphere' },
    { type: 'cylinder', labelZh: '圆柱体', labelEn: 'Cylinder' },
    { type: 'cone', labelZh: '圆锥体', labelEn: 'Cone' },
    { type: 'torus', labelZh: '圆环', labelEn: 'Torus' },
    { type: 'plane', labelZh: '平面', labelEn: 'Plane' },
  ];

  return (
    <div className="learning-studio learning-projects-studio">
      {/* Column 1: Knowledge Projects + visualizations inside the active project */}
      <aside className="learning-library learning-project-pane">
        <div className="learning-library-head">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
            <FolderKanban size={13} color="var(--accent)" />
            {isZh ? '知识项目' : 'Knowledge Projects'}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <span className="learning-mini-badge">{projects.length}</span>
            <button
              className="btn compact-btn learning-new-project-btn"
              onClick={() => {
                setModalError(null);
                setShowNewModal(true);
              }}
              title={isZh ? '新建一个知识项目' : 'New knowledge project'}
            >
              <Plus size={11} />
              <span>{isZh ? '新建' : 'New'}</span>
            </button>
          </div>
        </div>

        <BlenderShelf target="mechanism" initial={blenderPick} consume={consumeBlender}/>
        <div className="learning-library-scroll">
          {projectsLoading && (
            <div className="learning-empty-hint" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Loader2 size={11} className="spin" />
              <span>{isZh ? '正在读取知识项目…' : 'Loading projects…'}</span>
            </div>
          )}
          {!projectsLoading && projects.length === 0 && (
            <div className="learning-empty-hint">
              {isZh
                ? '还没有知识项目。新建一个项目，中间就是 Blender 风格的 3D 建模工作区——你可以手动建模，也可以在右侧让智能体生成 3D 讲解。'
                : 'No projects yet. Create one to open the Blender-style 3D modeling workspace on the right.'}
            </div>
          )}
          {projects.map((p) => {
            const active = activeProject?.id === p.id;
            return (
              <div key={p.id} className={`learning-project-item ${active ? 'active' : ''}`}>
                <button
                  className="learning-project-main"
                  onClick={() => {
                    if (!active) void openProject(p.id, true);
                  }}
                  title={p.description || p.name}
                >
                  <span className="learning-project-name">
                    <FolderOpen size={12} />
                    <span>{p.name}</span>
                  </span>
                  {p.description && <span className="learning-project-desc">{p.description}</span>}
                  <span className="learning-project-meta">
                    {isZh ? `${p.sceneCount} 个可视化` : `${p.sceneCount} visualization${p.sceneCount === 1 ? '' : 's'}`}
                    {p.updatedAt ? ` · ${fmtTime(p.updatedAt, isZh)}` : ''}
                  </span>
                </button>
                <button
                  className="icon-btn learning-project-del"
                  title={isZh ? '删除项目' : 'Delete project'}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteProject(p);
                  }}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            );
          })}
        </div>

        {activeProject && (
          <div className="learning-project-scenes">
            <div className="learning-project-scenes-head">
              <span>
                {isZh ? '项目内的 3D 场景' : '3D Scenes'} ({activeProject.scenes.length})
              </span>
            </div>
            <div className="learning-project-scenes-list">
              {!currentSceneId && (
                <div className="learning-scene-item active">
                  <button className="learning-scene-main" title={isZh ? '当前草稿场景（编辑后自动保存）' : 'Draft scene'}>
                    <span className="learning-scene-dot" style={{ background: '#f59e0b' }} />
                    <span className="learning-scene-title">
                      {scene?.title || (isZh ? '未命名 3D 场景（草稿）' : 'Untitled 3D Scene (draft)')}
                    </span>
                  </button>
                </div>
              )}
              {activeProject.scenes.length === 0 && currentSceneId && (
                <div className="learning-empty-hint" style={{ padding: '4px 6px' }}>
                  {isZh ? '项目还没有已保存的场景。' : 'No saved scenes yet.'}
                </div>
              )}
              {activeProject.scenes.map((entry) => {
                const meta = LEARNING_SUBJECT_LABELS[(entry.scene?.subject || 'other') as string] || LEARNING_SUBJECT_LABELS.other;
                const isCur = entry.id === currentSceneId;
                return (
                  <div key={entry.id} className={`learning-scene-item ${isCur ? 'active' : ''}`}>
                    <button
                      className="learning-scene-main"
                      onClick={() => void selectScene(entry.id)}
                      title={entry.scene?.title || entry.title}
                    >
                      <span className="learning-scene-dot" style={{ background: meta.color }} />
                      <span className="learning-scene-title">{entry.scene?.title || entry.title || (isZh ? '未命名可视化' : 'Untitled')}</span>
                    </button>
                    <button
                      className="icon-btn learning-scene-del"
                      title={isZh ? '删除场景' : 'Delete scene'}
                      onClick={() => void handleDeleteScene(entry.id)}
                    >
                      <Trash2 size={10} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

              </aside>

      {/* Column 2: Blender-style 3D Modeling Workspace (always visible) */}
      <section className="learning-stage blender-stage">
        {/* Viewport top bar */}
        <header className="blender-topbar">
          <div className="blender-topbar-left">
            <span className="blender-editor-icon">
              <Box size={12} />
            </span>
            <span className="blender-editor-name">{isZh ? '3D 视图' : '3D Viewport'}</span>
            <span className="blender-topbar-sep" />
            {activeProject ? (
              <>
                <span className="blender-topbar-project" title={activeProject.name}>
                  <FolderOpen size={11} />
                  <span>{activeProject.name}</span>
                </span>
                {scene && (
                  <>
                    <span className="blender-topbar-slash">/</span>
                    <strong className="blender-topbar-scene" title={scene.title}>
                      {scene.title}
                    </strong>
                  </>
                )}
              </>
            ) : (
              <span className="blender-topbar-project muted">{isZh ? '未选择项目' : 'No project'}</span>
            )}
          </div>
          <div className="blender-topbar-center">
            <span className="blender-mode-badge">
              {selectedObject ? objectLabel(selectedObject, 0, isZh) : isZh ? '物体模式' : 'Object Mode'}
            </span>
          </div>
          <div className="blender-topbar-right">
            <div className="blender-shading-group" title={isZh ? '视图着色方式' : 'Viewport shading'}>
              <button className={shading === 'wireframe' ? 'active' : ''} onClick={() => setShading('wireframe')}>
                {isZh ? '线框' : 'Wire'}
              </button>
              <button className={shading === 'solid' ? 'active' : ''} onClick={() => setShading('solid')}>
                {isZh ? '实体' : 'Solid'}
              </button>
              <button className={shading === 'material' ? 'active' : ''} onClick={() => setShading('material')}>
                {isZh ? '材质' : 'Material'}
              </button>
            </div>
            <button
              className={`blender-topbtn ${showGrid ? 'active' : ''}`}
              onClick={() => setShowGrid((v) => !v)}
              title={isZh ? '显示/隐藏网格' : 'Toggle grid'}
            >
              <Grid size={11} />
            </button>
            <button
              className={`blender-topbtn ${showAxes ? 'active' : ''}`}
              onClick={() => setShowAxes((v) => !v)}
              title={isZh ? '显示/隐藏坐标轴' : 'Toggle axes'}
            >
              {isZh ? '轴' : 'Axes'}
            </button>
            {scene && (
              <button className="blender-topbtn" onClick={resetVariables} title={isZh ? '恢复初始参数' : 'Reset variables'}>
                <RotateCcw size={11} />
              </button>
            )}
            {scene && (
              <button className="blender-topbtn" onClick={exportJson} title={isZh ? '导出场景 JSON' : 'Export scene JSON'}>
                <Code2 size={11} />
              </button>
            )}
            {activeProject && (
              <span className={`blender-save-state ${saveState}`} title={isZh ? '手动建模修改会自动保存到知识项目' : 'Manual edits auto-save to the project'}>
                {saveState === 'saving' ? (
                  <Loader2 size={10} className="spin" />
                ) : saveState === 'saved' ? (
                  <CheckCircle2 size={10} />
                ) : saveState === 'error' ? (
                  <X size={10} />
                ) : (
                  <Save size={10} />
                )}
                <span>
                  {saveState === 'saving'
                    ? isZh
                      ? '保存中'
                      : 'Saving'
                    : saveState === 'saved'
                    ? isZh
                      ? '已保存'
                      : 'Saved'
                    : saveState === 'error'
                    ? isZh
                      ? '保存失败'
                      : 'Save failed'
                    : isZh
                    ? '自动保存'
                    : 'Auto save'}
                </span>
              </span>
            )}
          </div>
        </header>

        {loadError && (
          <div className="learning-gen-error" style={{ margin: '8px 12px 0' }}>
            {loadError}
          </div>
        )}

        <div className="blender-workspace">
          {/* Blender-like left tool shelf */}
          <aside className="blender-toolbar">
            <button
              className={`blender-tool ${transformMode === 'select' ? 'active' : ''}`}
              onClick={() => setTransformMode('select')}
              title={`${isZh ? '选择' : 'Select'} (Esc)`}
            >
              <MousePointer2 size={15} />
            </button>
            <button
              className={`blender-tool ${transformMode === 'translate' ? 'active' : ''}`}
              onClick={() => setTransformMode('translate')}
              title={`${isZh ? '移动' : 'Move'} (G)`}
              disabled={!selectedObject}
            >
              <Move size={15} />
            </button>
            <button
              className={`blender-tool ${transformMode === 'rotate' ? 'active' : ''}`}
              onClick={() => setTransformMode('rotate')}
              title={`${isZh ? '旋转' : 'Rotate'} (R)`}
              disabled={!selectedObject}
            >
              <RefreshCw size={15} />
            </button>
            <button
              className={`blender-tool ${transformMode === 'scale' ? 'active' : ''}`}
              onClick={() => setTransformMode('scale')}
              title={`${isZh ? '缩放' : 'Scale'} (S)`}
              disabled={!selectedObject}
            >
              <Expand size={15} />
            </button>
            <div className="blender-tool-sep" />
            <div className="blender-add-wrap">
              <button
                className={`blender-tool blender-tool-add ${addMenuOpen ? 'active' : ''}`}
                onClick={() => (activeProject ? setAddMenuOpen((v) => !v) : setShowNewModal(true))}
                title={isZh ? '添加基本体' : 'Add primitive'}
              >
                <Plus size={17} />
              </button>
              {addMenuOpen && (
                <div className="blender-add-menu">
                  <div className="blender-add-menu-title">{isZh ? '添加基本体' : 'Add Primitive'}</div>
                  {addMenuItems.map((item) => (
                    <button
                      key={item.type}
                      className="blender-add-menu-item"
                      onClick={(e) => {
                        e.stopPropagation();
                        addPrimitive(item.type);
                      }}
                    >
                      <ObjectTypeIcon type={item.type} color="#93c5fd" size={13} />
                      <span>{isZh ? item.labelZh : item.labelEn}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="blender-tool-sep" />
            <button
              className="blender-tool"
              onClick={() => canvasRef.current?.frameAll()}
              title={isZh ? '框选全部 (Home)' : 'Frame all (Home)'}
            >
              <Focus size={15} />
            </button>
            <button
              className="blender-tool"
              disabled={!selectedObject}
              onClick={deleteSelected}
              title={isZh ? '删除选中对象 (Delete)' : 'Delete selected'}
            >
              <Trash2 size={15} />
            </button>
          </aside>

          {/* 3D Viewport */}
          <div className="blender-viewport">
            <LearningSceneCanvas
              ref={canvasRef}
              key={`${activeProject?.id || 'no-project'}-${currentSceneId || 'draft'}-${sceneKeyRef.current}`}
              scene={canvasScene}
              variables={varValues}
              focusIds={focusIds}
              stepCamera={scene ? currentStep?.camera || null : null}
              selectedId={selectedId}
              transformMode={transformMode}
              shading={shading}
              showGrid={showGrid}
              showAxes={showAxes}
              editable={Boolean(activeProject)}
              onSelect={(id) => setSelectedId(id)}
              onTransformEnd={handleTransformEnd}
              onSceneStats={setStats}
            />

            {/* Viewport top-left info */}
            <div className="blender-vp-info top-left">
              <span>{isZh ? '用户透视' : 'User Perspective'}</span>
              {playing && <span className="learning-live-dot">● {isZh ? '动态演示中' : 'Animating'}</span>}
            </div>

            {/* Blender navigation gizmo (top-right) */}
            <div className="blender-view-gizmo">
              <div className="blender-gizmo-axes" title={isZh ? '点击坐标轴切换视图' : 'Click an axis to align view'}>
                <button className="gizmo-axis gizmo-x" onClick={() => canvasRef.current?.setView('right')} title={isZh ? 'X 轴 · 右视图' : 'X axis view'}>
                  X
                </button>
                <button className="gizmo-axis gizmo-y" onClick={() => canvasRef.current?.setView('top')} title={isZh ? 'Y 轴 · 顶视图' : 'Y axis view'}>
                  Y
                </button>
                <button className="gizmo-axis gizmo-z" onClick={() => canvasRef.current?.setView('front')} title={isZh ? 'Z 轴 · 前视图' : 'Z axis view'}>
                  Z
                </button>
              </div>
              <div className="blender-view-presets">
                <button onClick={() => canvasRef.current?.setView('top')}>{isZh ? '顶' : 'Top'}</button>
                <button onClick={() => canvasRef.current?.setView('front')}>{isZh ? '前' : 'Front'}</button>
                <button onClick={() => canvasRef.current?.setView('right')}>{isZh ? '右' : 'Right'}</button>
                <button onClick={() => canvasRef.current?.setView('perspective')}>{isZh ? '透视' : 'Persp'}</button>
              </div>
            </div>

            {/* Viewport bottom info */}
            <div className="blender-vp-info bottom-left">
              <span>
                {isZh
                  ? `物体 ${stats.visible}/${stats.objects}`
                  : `Objects ${stats.visible}/${stats.objects}`}
              </span>
              {selectedObject ? (
                <span className="blender-vp-selected">
                  {isZh ? '选中' : 'Selected'}: {objectLabel(selectedObject, 0, isZh)}
                </span>
              ) : null}
            </div>
            <div className="blender-vp-info bottom-right">
              {probedSpectrum ? (
                <span>{isZh ? `像元探针：${probedSpectrum.lon.toFixed(4)}, ${probedSpectrum.lat.toFixed(4)}` : 'Pixel probe linked'}</span>
              ) : (
                <span>{isZh ? '左键旋转 · 右键平移 · 滚轮缩放 · 点击选择' : 'Drag rotate · Right-drag pan · Wheel zoom · Click select'}</span>
              )}
            </div>

            {/* Loading overlay */}
            {projectLoading && (
              <div className="blender-loading-overlay">
                <Loader2 size={20} className="spin" color="#93c5fd" />
                <span>{isZh ? '正在打开知识项目…' : 'Opening project…'}</span>
              </div>
            )}

            {/* Empty overlays — the modeling viewport always stays visible underneath */}
            {!projectLoading && !activeProject && (
              <div className="blender-empty-overlay">
                <div className="blender-empty-card">
                  <div className="blender-empty-icon">
                    <FolderKanban size={20} />
                  </div>
                  <div className="blender-empty-title">{isZh ? '先新建一个知识项目' : 'Create a knowledge project first'}</div>
                  <div className="blender-empty-desc">
                    {isZh
                      ? '每个知识项目都自带这个 Blender 风格三维建模工作区：可以手动添加与编辑模型，也可以在右侧让智能体结合 Skills / MCP 生成 3D 原理图与公式讲解。'
                      : 'Every knowledge project opens this Blender-style 3D modeling workspace where you or the right-side agent can build scenes.'}
                  </div>
                  <button
                    className="btn btn-primary compact-btn"
                    onClick={() => {
                      setModalError(null);
                      setShowNewModal(true);
                    }}
                  >
                    <Plus size={12} />
                    <span>{isZh ? '新建知识项目' : 'New Knowledge Project'}</span>
                  </button>
                </div>
              </div>
            )}
            {!projectLoading && activeProject && !scene && (
              <div className="blender-empty-overlay subtle">
                <div className="blender-empty-card">
                  <div className="blender-empty-icon">
                    <Box size={20} />
                  </div>
                  <div className="blender-empty-title">{isZh ? '空场景 · 开始三维建模' : 'Empty Scene · Start Modeling'}</div>
                  <div className="blender-empty-desc">
                    {isZh
                      ? '用左侧工具栏「＋」添加基本体并拖动坐标轴变换；或者直接在右侧告诉智能体你想理解的概念、机理或公式，它会生成完整 3D 讲解场景。'
                      : 'Use the “+” tool to add primitives and drag the gizmo, or ask the agent on the right to generate a 3D explanation.'}
                  </div>
                  {onAskAgent && (
                    <div className="blender-empty-prompts">
                      {starterPrompts.map((p) => (
                        <button key={p} className="blender-empty-prompt" onClick={() => onAskAgent(p)} title={p}>
                          <Sparkles size={10} />
                          <span>{p}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Blender-like right sidebar: Outliner + Properties */}
          <aside className="blender-right">
            <div className="blender-outliner">
              <div className="blender-panel-head">
                <span>{isZh ? '大纲视图' : 'Outliner'}</span>
                <span className="blender-panel-count">{objectsForOutliner.length}</span>
              </div>
              <div className="blender-outliner-list">
                <div className="blender-outliner-scene-row">
                  <FolderOpen size={11} />
                  <span>{activeProject ? activeProject.name : isZh ? '未选择项目' : 'No project'}</span>
                </div>
                {activeProject && objectsForOutliner.length === 0 && (
                  <div className="blender-panel-empty">{isZh ? '空场景（暂无对象）' : 'Empty scene (no objects)'}</div>
                )}
                {objectsForOutliner.map((o, idx) => {
                  const oid = String(o.id || o.type || idx);
                  const name = objectLabel(o, idx, isZh);
                  return (
                    <div
                      key={oid}
                      className={`blender-outliner-item ${selectedId === oid ? 'active' : ''} ${o.hidden ? 'hidden' : ''}`}
                      onClick={() => handleSelectFromOutliner(oid)}
                    >
                      <span className="blender-outliner-type">
                        <ObjectTypeIcon type={String(o.type || '')} color={safeHex(o.color, '#93c5fd')} />
                      </span>
                      <span className="blender-outliner-name">{name}</span>
                      <button
                        className="blender-outliner-eye"
                        onClick={(e) => toggleObjectHidden(oid, e)}
                        title={o.hidden ? (isZh ? '显示对象' : 'Show') : isZh ? '隐藏对象' : 'Hide'}
                      >
                        {o.hidden ? <EyeOff size={11} /> : <Eye size={11} />}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="blender-properties">
              <div className="blender-panel-head">
                <span>{isZh ? '属性' : 'Properties'}</span>
                <span className="blender-panel-count">
                  {selectedObject ? String(selectedObject.type || 'object') : isZh ? '场景' : 'Scene'}
                </span>
              </div>
              <div className="blender-properties-body">
                {!activeProject ? (
                  <div className="blender-panel-empty">{isZh ? '新建项目后可编辑对象属性' : 'Create a project to edit properties'}</div>
                ) : (
                  <>
                    {scene && (
                      <div className="blender-prop-section">
                        <div className="blender-prop-title">{isZh ? '场景' : 'Scene'}</div>
                        <div className="blender-prop-row">
                          <span>{isZh ? '标题' : 'Title'}</span>
                          <input
                            className="blender-prop-input"
                            value={scene.title}
                            onChange={(e) => mutateScene((sc) => ({ ...sc, title: e.target.value }))}
                          />
                        </div>
                      </div>
                    )}

                    {selectedObject ? (
                      <>
                        <div className="blender-prop-section">
                          <div className="blender-prop-title">{isZh ? '对象' : 'Object'}</div>
                          <div className="blender-prop-row">
                            <span>{isZh ? '名称' : 'Name'}</span>
                            <input
                              className="blender-prop-input"
                              value={String(selectedObject.name || selectedObject.id || '')}
                              onChange={(e) => updateSelectedObject({ name: e.target.value })}
                            />
                          </div>
                          <div className="blender-prop-row">
                            <span>{isZh ? '类型' : 'Type'}</span>
                            <span className="blender-prop-readonly">{String(selectedObject.type || '')}</span>
                          </div>
                        </div>

                        <div className="blender-prop-section">
                          <div className="blender-prop-title">{isZh ? '变换' : 'Transform'}</div>
                          {(
                            [
                              { key: 'position', label: isZh ? '位置' : 'Location', values: selPos, step: 0.1 },
                              { key: 'rotation', label: isZh ? '旋转°' : 'Rotation°', values: selRot, step: 5 },
                              { key: 'scale', label: isZh ? '缩放' : 'Scale', values: selScale, step: 0.05 },
                            ] as const
                          ).map((row) => (
                            <div key={row.key} className="blender-vec-row">
                              <span className="blender-vec-label">{row.label}</span>
                              <div className="blender-vec-inputs">
                                {[0, 1, 2].map((idx) => (
                                  <div key={idx} className={`blender-axis-field axis-${['x', 'y', 'z'][idx]}`}>
                                    <span>{['X', 'Y', 'Z'][idx]}</span>
                                    <NumField
                                      value={row.values[idx]}
                                      step={row.step}
                                      onCommit={(n) => setSelectedVector(row.key, idx, n)}
                                    />
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="blender-prop-section">
                          <div className="blender-prop-title">{isZh ? '外观' : 'Appearance'}</div>
                          <div className="blender-prop-row">
                            <span>{isZh ? '颜色' : 'Color'}</span>
                            <div className="blender-color-row">
                              <input
                                type="color"
                                className="blender-color-input"
                                value={selColor}
                                onChange={(e) => updateSelectedObject({ color: e.target.value })}
                              />
                              <span className="blender-color-hex">{selColor.toUpperCase()}</span>
                            </div>
                          </div>
                          <div className="blender-vec-row">
                            <span className="blender-vec-label">{isZh ? '不透明度' : 'Opacity'}</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.01}
                                value={selOpacity}
                                className="learning-range"
                                style={{ flex: 1, accentColor: selColor }}
                                onChange={(e) => updateSelectedObject({ opacity: Number(e.target.value) })}
                              />
                              <span className="blender-num-readout">{Math.round(selOpacity * 100)}%</span>
                            </div>
                          </div>
                          <label className="blender-check-row">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedObject.wireframe)}
                              onChange={(e) => updateSelectedObject({ wireframe: e.target.checked })}
                            />
                            <span>{isZh ? '线框显示' : 'Wireframe'}</span>
                          </label>
                        </div>

                        <div className="blender-prop-actions">
                          <button className="btn compact-btn" onClick={duplicateSelected}>
                            <Copy size={11} />
                            <span>{isZh ? '复制' : 'Duplicate'}</span>
                          </button>
                          <button className="btn compact-btn blender-danger-btn" onClick={deleteSelected}>
                            <Trash2 size={11} />
                            <span>{isZh ? '删除' : 'Delete'}</span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="blender-prop-empty">
                        <div className="blender-prop-empty-title">{isZh ? '未选中对象' : 'No object selected'}</div>
                        <div className="blender-prop-empty-desc">
                          {isZh
                            ? '在视图中点击模型，或在左侧「＋」添加基本体。选中后可用移动 / 旋转 / 缩放工具（快捷键 G / R / S）调整。'
                            : 'Click an object in the viewport or add one with “+”. Use G / R / S to transform it.'}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </aside>
        </div>

        {/* Blender-style timeline: step timeline when the scene has explanation steps, ruler otherwise */}
        {scene && steps.length > 0 ? (
          <div className="learning-timeline blender-timeline">
            <button className="btn compact-btn" disabled={safeStepIndex <= 0} onClick={() => selectStep(safeStepIndex - 1)} title={isZh ? '上一步' : 'Previous'}>
              <ChevronLeft size={12} />
            </button>
            <div className="learning-step-track">
              {steps.map((st, idx) => (
                <button
                  key={`${idx}-${st.title}`}
                  className={`learning-step-pill ${idx === safeStepIndex ? 'active' : ''}`}
                  onClick={() => selectStep(idx)}
                  title={st.title}
                >
                  <span className="learning-step-num">{idx + 1}</span>
                  <span className="learning-step-name">{st.title}</span>
                </button>
              ))}
            </div>
            <button className="btn compact-btn" disabled={safeStepIndex >= steps.length - 1} onClick={() => selectStep(safeStepIndex + 1)} title={isZh ? '下一步' : 'Next'}>
              <ChevronRight size={12} />
            </button>
            <button className={`btn compact-btn ${playing ? 'btn-primary' : ''}`} onClick={() => setPlaying((p) => !p)} title={isZh ? '自动扫描第一个参数' : 'Auto animate'}>
              {playing ? <Pause size={11} /> : <Play size={11} />}
              <span>{playing ? (isZh ? '暂停' : 'Pause') : isZh ? '演示' : 'Play'}</span>
            </button>
          </div>
        ) : (
          <div className="blender-timeline blender-timeline-empty">
            <span className="blender-timeline-label">{isZh ? '时间轴' : 'Timeline'}</span>
            <div className="blender-timeline-ruler" />
            <span className="blender-timeline-hint">
              {scene
                ? isZh
                  ? '手动建模模式 · 让右侧智能体生成讲解后会在这里出现分步时间轴'
                  : 'Manual modeling · explanation steps appear here after the agent generates them'
                : isZh
                ? '空场景时间轴 · 添加对象或让智能体生成场景'
                : 'Empty scene timeline'}
            </span>
          </div>
        )}

        {/* Learning explanation drawer (steps / variables / formulas / quiz) */}
        {hasInsight && scene && (
          <div className={`learning-bottom-panel ${bottomOpen ? 'open' : 'closed'}`}>
            <div className="learning-bottom-tabs">
              <button className={`learning-bottom-tab ${bottomTab === 'steps' ? 'active' : ''}`} onClick={() => setBottomTab('steps')}>
                <BookOpen size={11} />
                <span>{isZh ? '步骤讲解' : 'Steps'}</span>
              </button>
              <button
                className={`learning-bottom-tab ${bottomTab === 'vars' ? 'active' : ''}`}
                onClick={() => {
                  setBottomTab('vars');
                  setBottomOpen(true);
                }}
              >
                <Sparkles size={11} />
                <span>{isZh ? `可调参数 (${scene.variables?.length || 0})` : `Variables (${scene.variables?.length || 0})`}</span>
              </button>
              <button
                className={`learning-bottom-tab ${bottomTab === 'formulas' ? 'active' : ''}`}
                onClick={() => {
                  setBottomTab('formulas');
                  setBottomOpen(true);
                }}
              >
                <Code2 size={11} />
                <span>{isZh ? `公式卡片 (${scene.formulaCards?.length || 0})` : `Formulas (${scene.formulaCards?.length || 0})`}</span>
              </button>
              {scene.quiz && (
                <button
                  className={`learning-bottom-tab ${bottomTab === 'quiz' ? 'active' : ''}`}
                  onClick={() => {
                    setBottomTab('quiz');
                    setBottomOpen(true);
                  }}
                >
                  <CircleHelp size={11} />
                  <span>{isZh ? '理解检验' : 'Quiz'}</span>
                </button>
              )}
              {!bottomOpen && currentStep && (
                <span className="learning-bottom-collapsed-title">
                  {isZh ? `第 ${safeStepIndex + 1} / ${steps.length} 步` : `Step ${safeStepIndex + 1} / ${steps.length}`} · {currentStep.title}
                </span>
              )}
              <div style={{ flex: 1 }} />
              <button
                className="icon-btn"
                onClick={() => setBottomOpen((v) => !v)}
                title={bottomOpen ? (isZh ? '收起讲解面板' : 'Collapse panel') : isZh ? '展开讲解面板' : 'Expand panel'}
              >
                {bottomOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
              </button>
            </div>

            {bottomOpen && (
              <div className="learning-bottom-body">
                {bottomTab === 'steps' && currentStep && (
                  <div className="learning-bottom-steps">
                    <div className="learning-step-card-head">
                      <span className="learning-section-label" style={{ margin: 0 }}>
                        {isZh ? `第 ${safeStepIndex + 1} / ${steps.length} 步` : `Step ${safeStepIndex + 1} / ${steps.length}`}
                      </span>
                      <span className="learning-step-title-inline">{currentStep.title}</span>
                    </div>
                    <div className="learning-explanation">{currentStep.explanation}</div>
                    {currentStep.formula && (
                      <div className="learning-formula-box">
                        <span className="learning-formula-tag">{isZh ? '关键关系' : 'Key relation'}</span>
                        <code>{currentStep.formula}</code>
                      </div>
                    )}
                    {currentStep.takeaway && (
                      <div className="learning-takeaway">
                        <CheckCircle2 size={12} color="var(--success)" style={{ flexShrink: 0, marginTop: 1 }} />
                        <span>{currentStep.takeaway}</span>
                      </div>
                    )}
                  </div>
                )}

                {bottomTab === 'vars' && (
                  <div className="learning-bottom-vars">
                    {!scene.variables || scene.variables.length === 0 ? (
                      <div className="learning-empty-hint">{isZh ? '这张可视化没有可调参数。' : 'This visualization has no adjustable variables.'}</div>
                    ) : (
                      scene.variables.map((v) => {
                        const cur = varValues[v.key] ?? v.value;
                        const pct = ((cur - v.min) / Math.max(1e-9, v.max - v.min)) * 100;
                        return (
                          <div key={v.key} className="learning-var-row">
                            <div className="learning-var-head">
                              <span>{v.label}</span>
                              <span className="learning-var-value">
                                {fmtVal(cur, v.step)}
                                {v.unit ? ` ${v.unit}` : ''}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={v.min}
                              max={v.max}
                              step={v.step || (v.max - v.min) / 100}
                              value={cur}
                              onChange={(e) => {
                                setPlaying(false);
                                setVarValues((prev) => ({ ...prev, [v.key]: Number(e.target.value) }));
                              }}
                              style={{
                                accentColor: subjectMeta.color,
                                background: `linear-gradient(to right, ${subjectMeta.color} ${pct}%, var(--border-strong) ${pct}%)`,
                              }}
                              className="learning-range"
                            />
                            <div className="learning-var-bounds">
                              <span>{fmtVal(v.min, v.step)}</span>
                              <span>{fmtVal(v.max, v.step)}</span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {bottomTab === 'formulas' && (
                  <div className="learning-bottom-formulas">
                    {!scene.formulaCards || scene.formulaCards.length === 0 ? (
                      <div className="learning-empty-hint">{isZh ? '这张可视化还没有公式卡片，可以让右侧智能体补充推导公式。' : 'No formula cards yet — ask the agent to add derivations.'}</div>
                    ) : (
                      scene.formulaCards.map((f, idx) => (
                        <div key={`${idx}-${f.title || f.formula}`} className="learning-formula-card">
                          {f.title && <div className="learning-formula-card-title">{f.title}</div>}
                          <code className="learning-formula-card-code">{f.formula}</code>
                          {f.note && <div className="learning-formula-card-note">{f.note}</div>}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {bottomTab === 'quiz' && scene.quiz && (
                  <div className="learning-bottom-quiz">
                    <div className="learning-quiz-question">{scene.quiz.question}</div>
                    <div className="learning-quiz-options">
                      {scene.quiz.options.map((opt, idx) => {
                        const chosen = quizChoice === idx;
                        const isCorrect = idx === scene.quiz!.answer;
                        const showState = quizChoice !== null;
                        const cls = showState ? (isCorrect ? 'correct' : chosen ? 'wrong' : '') : '';
                        return (
                          <button
                            key={`${idx}-${opt}`}
                            className={`learning-quiz-option ${cls}`}
                            disabled={showState}
                            onClick={() => setQuizChoice(idx)}
                          >
                            <span className="learning-quiz-letter">{String.fromCharCode(65 + idx)}</span>
                            <span>{opt}</span>
                            {showState && isCorrect && <CheckCircle2 size={12} color="var(--success)" />}
                          </button>
                        );
                      })}
                    </div>
                    {quizChoice !== null && (
                      <div className={`learning-quiz-feedback ${quizChoice === scene.quiz.answer ? 'ok' : 'bad'}`}>
                        <div style={{ fontWeight: 600, marginBottom: 3 }}>
                          {quizChoice === scene.quiz.answer ? (isZh ? '回答正确！' : 'Correct!') : isZh ? '再想想～ 正确答案已标出' : 'Not quite — correct answer highlighted.'}
                        </div>
                        {scene.quiz.explanation && <div>{scene.quiz.explanation}</div>}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {toast && (
        <div className="learning-toast">
          <CheckCircle2 size={12} color="var(--success)" />
          <span>{toast}</span>
        </div>
      )}

      {showNewModal && (
        <div
          className="learning-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !creating) setShowNewModal(false);
          }}
        >
          <div className="learning-modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="learning-modal-head">
              <span>
                <FolderKanban size={14} color="var(--accent)" />
                {isZh ? '新建知识项目' : 'New Knowledge Project'}
              </span>
              <button className="icon-btn" disabled={creating} onClick={() => setShowNewModal(false)}>
                <X size={13} />
              </button>
            </div>
            <div className="learning-modal-body">
              <label className="learning-modal-label">{isZh ? '项目名称' : 'Project name'}</label>
              <input
                className="prop-input learning-modal-input"
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={isZh ? '例如：遥感物理基础、城市热岛机理、论文公式推导' : 'e.g. Remote Sensing Physics'}
                maxLength={80}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreateProject();
                }}
              />
              <label className="learning-modal-label" style={{ marginTop: 10 }}>
                {isZh ? '这个项目想弄懂什么？（可选）' : 'What do you want to understand? (optional)'}
              </label>
              <textarea
                className="prop-input learning-modal-textarea"
                rows={3}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder={isZh ? '例如：把植被遥感、热红外辐射传输和常见公式都用 3D 图讲明白' : 'e.g. Visualize vegetation remote sensing, thermal radiative transfer and key formulas'}
                maxLength={600}
              />
              <div className="learning-modal-hint">
                <Bot size={11} />
                <span>{isZh ? '创建后会直接打开 Blender 风格 3D 建模视图；在右侧对工作台智能体说出你不理解的知识点即可生成模型与公式讲解。' : 'After creating, the Blender-style 3D modeling view opens immediately.'}</span>
              </div>
              {modalError && <div className="learning-gen-error">{modalError}</div>}
            </div>
            <div className="learning-modal-actions">
              <button className="btn compact-btn" disabled={creating} onClick={() => setShowNewModal(false)}>
                {isZh ? '取消' : 'Cancel'}
              </button>
              <button className="btn btn-primary compact-btn" disabled={creating || !newName.trim()} onClick={() => void handleCreateProject()}>
                {creating ? <Loader2 size={12} className="spin" /> : <Plus size={12} />}
                <span>{creating ? (isZh ? '创建中…' : 'Creating…') : isZh ? '创建项目' : 'Create Project'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MechanismLabView;