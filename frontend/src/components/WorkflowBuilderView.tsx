import { FlowPopup, type FlowContext, type FlowChoice, type MenuPlace } from './WorkflowPopup';
import { Ellipsis, Unlink, Copy, CircleHelp, MousePointer2, X } from 'lucide-react';
import './workflowLinks.css';
import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import {
  Play,
  Workflow,
  Undo2,
  Redo2,
  Plus,
  Minus,
  Maximize,
  Library,
  Trash2,
  FileCode2,
  Map as MapIcon,
  Database,
  SlidersHorizontal,
  ArrowRight,
  Search,
  ChevronRight,
  Network,
  CheckCircle2,
  AlertCircle,
  PanelLeft,
  PanelRight,
  Link2,
} from 'lucide-react';
import {
  aiGenerateWorkflowApi,
  compileWorkflowApi,
  runWorkflowApi,
  type WorkflowNode,
  type WorkflowEdge,
} from '../api';
import type { GeoLayer, ToolboxToolDef, ToolboxParamSpec, AnalyticsResultPayload } from '../types';
import * as form from './toolboxForm';
import { CrsField } from './CrsField';
import './studio.css';

type Graph = { title: string; nodes: WorkflowNode[]; edges: WorkflowEdge[] };
type Props = {
  layers: GeoLayer[];
  tools: ToolboxToolDef[];
  isZh: boolean;
  draft: unknown;
  onDraft: (k: string, v: unknown) => void;
  onLibrary: () => void;
  onReports: (items: AnalyticsResultPayload[]) => void;
  onLayersUpdated: (layers: GeoLayer[]) => void;
  onOpenCodeInEditor: (file: string, code: string) => Promise<void>;
  onOpenAccuracyLab: () => void;
  onOpenCartography: () => void;
};
type Status = Awaited<ReturnType<typeof runWorkflowApi>>['nodeResults'][number];
const categoryNames: Record<string, string> = {
  geoai_cv: '遥感分类与验证',
  vector: '矢量分析',
  rs: '遥感与栅格',
  terrain_3d: '地形与三维',
  data_analysis: '数据分析',
  analytics: '空间统计',
  vector_analysis: '矢量分析',
  raster_rs: '遥感与栅格',
  terrain3d: '地形与三维',
  data_analytics: '空间统计',
};
const short = (s: string) => s.split(/\s+[(（]/)[0];
const toolFor = (n: WorkflowNode | undefined, tools: ToolboxToolDef[]) =>
  tools.find((t) => 'tool/' + t.id === n?.type);
const labelFor = (n: WorkflowNode) =>
  String(n.params.layer || n.params.path || n.params.output_name || n.params.index_type || '');
const keygen = () => crypto.randomUUID();
const input = (type: string, label: string, id = keygen() as string): WorkflowNode => ({
  id,
  label,
  type,
  category: 'input',
  params: {},
  x: 0,
  y: 0,
});
function arrange(g: Graph): Graph {
  const ranks = new Map<string, number>();
  for (let i = 0; i < g.nodes.length; i++) {
    for (const n of g.nodes) {
      const parents = g.edges.filter((e) => e.target === n.id).map((e) => e.source);
      if (parents.every((p) => ranks.has(p)))
        ranks.set(n.id, Math.max(-1, ...parents.map((p) => ranks.get(p)!)) + 1);
    }
  }
  if (ranks.size !== g.nodes.length) throw Error('无法连接，流程中存在循环依赖');
  const groups = Array.from(new Set(ranks.values())).map((rank) =>
    g.nodes.filter((n) => ranks.get(n.id) === rank),
  );
  const rows = Math.max(...groups.map((group) => group.length));
  return {
    ...g,
    nodes: g.nodes.map((n) => {
      const group = groups.find((row) => row.includes(n))!;
      return {
        ...n,
        x: 26 + ranks.get(n.id)! * 248,
        y: 30 + (group.indexOf(n) + (rows - group.length) / 2) * 142,
      };
    }),
  };
}
const example: Graph = { title: '未命名工作流', nodes: [], edges: [] };
const NODE_W = 192,
  NODE_H = 104,
  PORT_Y = 86;
export function WorkflowBuilderView({
  isZh,
  draft,
  onDraft,
  layers,
  tools,
  onLibrary,
  onReports,
  onLayersUpdated,
  onOpenCodeInEditor,
  onOpenAccuracyLab,
  onOpenCartography,
}: Props) {
  const [graph, setGraph] = useState<Graph>(() => ((draft as Graph)?.nodes ? (draft as Graph) : example));
  const { nodes, edges, title } = graph;
  const undo = useRef<Graph[]>([]),
    redo = useRef<Graph[]>([]);
  const [selection, select] = useState(nodes[0]?.id || '');
  const [source, setSource] = useState('');
  const [popup, setPopup] = useState<FlowContext | null>(null);
  const [tip, setTip] = useState<(MenuPlace & { hit?: string }) | null>(null);
  const plane = useRef<HTMLDivElement>(null);
  const wire = useRef<{ id: string; at: MenuPlace; moved: boolean } | null>(null);
  const ignoreClick = useRef(false);
  const [query, search] = useState('');
  const [left, setLeft] = useState(true),
    [right, setRight] = useState(true);
  const [busy, setBusy] = useState(false),
    [message, showToast] = useState('');
  const [log, setLog] = useState<Status[]>([]),
    [expanded, expand] = useState(false);
  const [zoom, setZoom] = useState(() => Number((draft as Graph & {zoom?:number})?.zoom) || 0);
  const [size, setSize] = useState([800, 500]);
  const viewport = useRef<HTMLDivElement>(null);
  const node = nodes.find((n) => n.id === selection);
  const edge = edges.find((e) => e.id === selection);
  const tool = toolFor(node, tools);
  const W = Math.max(350, ...nodes.map((n) => n.x + NODE_W + 26)),
    H = Math.max(220, ...nodes.map((n) => n.y + NODE_H + 28));
  const fit = Math.max(0.05, Math.min(1.2, (size[0] - 12) / W, (size[1] - 12) / H));
  const scale = zoom || Math.max(0.82, fit);
  const drag = useRef<{ id: string; x: number; y: number; before: Graph } | null>(null);
  useLayoutEffect(() => {
    const el = viewport.current!;
    const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    onDraft('workflow', { ...graph, zoom });
  }, [graph, zoom, onDraft]);
  function commit(g: Graph, previous = graph) {
    if (busy) return;
    undo.current = [...undo.current.slice(-49), previous];
    redo.current = [];
    setGraph(g);
    setLog([]);
    showToast('');
    setSource('');
    setPopup(null);
    setTip(null);
  }
  function history(back: boolean) {
    if (busy) return;
    const src = back ? undo : redo,
      dest = back ? redo : undo;
    const snapshot = src.current.pop();
    if (snapshot) {
      dest.current.push(graph);
      setGraph(snapshot);
      setLog([]);
      showToast('');
      setSource('');
      setPopup(null);
      setTip(null);
    }
  }
  function patch(p: Partial<WorkflowNode>) {
    commit({ ...graph, nodes: nodes.map((n) => (n === node ? { ...n, ...p } : n)) });
  }
  function setParam(k: string, v: unknown) {
    if (!node) return;
    let label = node.label;
    if (k === 'index_type' && /^[A-Z]+ 指数$/.test(label)) label = String(v) + ' 指数';
    if (k === 'classifier' && ['随机森林分类', '监督分类'].includes(label))
      label = v === 'rf' ? '随机森林分类' : '监督分类';
    patch({ label, params: tool ? form.update(tool, node.params, k, v) : { ...node.params, [k]: v } });
  }
  function add(n: WorkflowNode, at?: MenuPlace) {
    const x = at ? Math.max(16, at.x) : 26;
    let y = at ? Math.max(12, at.y) : 30;
    while (nodes.some((m) => Math.abs(m.y - y) < NODE_H + 10 && Math.abs(m.x - x) < NODE_W + 22))
      y += NODE_H + 22;
    commit({ ...graph, nodes: [...nodes, { ...n, x, y }] });
    select(n.id);
    setRight(true);
    setZoom(0);
    requestAnimationFrame(() =>
      Array.from(plane.current?.querySelectorAll<HTMLElement>('[data-node]') || [])
        .find((el) => el.dataset.node === n.id)
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    );
  }
  function addTool(t: ToolboxToolDef, at?: MenuPlace) {
    const params = form.initial(t, []);
    for (const p of t.paramsSchema)
      if (['output_name', 'mask_name'].includes(p.key) && params[p.key])
        params[p.key] = form.outputName(String(params[p.key]), layers);
    add(
      {
        ...input('tool/' + t.id, short(t.name)),
        params,
        category:
          t.id.startsWith('cv_') || t.id.startsWith('dl_')
            ? 'ml'
            : t.id.startsWith('da_')
              ? 'eval'
              : t.id.startsWith('rs_')
                ? 'feature'
                : 'prep',
      },
      at,
    );
  }
  const named = (id?: string) => nodes.find((n) => n.id === id);
  const anchor = (e: { clientX: number; clientY: number }) => ({ x: e.clientX, y: e.clientY });
  function xy(p: MenuPlace) {
    const r = plane.current?.getBoundingClientRect();
    return r && r.width ? { x: (p.x - r.left) / scale, y: (p.y - r.top) / scale } : { x: 26, y: 30 };
  }
  function centerOf(id: string) {
    const rect = Array.from(plane.current?.querySelectorAll<HTMLElement>('[data-node]') || [])
      .find((el) => el.dataset.node === id)
      ?.getBoundingClientRect();
    return rect
      ? { x: rect.left + rect.width * 0.6, y: rect.bottom }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  }
  function abortLink() {
    setSource('');
    setTip(null);
    wire.current = null;
    showToast('');
    setPopup(null);
  }
  function begin(id: string) {
    if (busy) return;
    if (source === id) {
      abortLink();
      return;
    }
    setSource(id);
    setTip(null);
    showToast('');
    select(id);
    setPopup(null);
    viewport.current?.focus({ preventScroll: true });
  }
  const kind = (n: WorkflowNode) =>
    n.type === 'load_vector'
      ? 'vector_layer'
      : [
            'load_raster',
            'tool/rs_spectral_indices',
            'tool/cv_lulc_supervised',
            'tool/cv_lcz_classify',
            'tool/rs_extract_mask',
            'tool/rs_reproject',
          ].includes(n.type)
        ? 'raster_layer'
        : '';
  const terminal = (n: WorkflowNode) => n.type === 'tool/cv_accuracy' && !toolFor(n, tools)?.isCustom;
  function inputs(n: WorkflowNode) {
    const t = toolFor(n, tools);
    return t ? form.visible(t, paramsFor(n, t), false).filter(form.isLayer) : [];
  }
  const assigned = (to: string, key: string) => edges.find((e) => e.target === to && e.targetKey === key);
  function cycle(from: string, to: string) {
    const seen = new Set([to]),
      todo = [to];
    while (todo.length) {
      const id = todo.pop()!;
      if (id === from) return true;
      for (const e of edges)
        if (e.source === id && !seen.has(e.target)) {
          seen.add(e.target);
          todo.push(e.target);
        }
    }
    return false;
  }
  function options(start: WorkflowNode, target: WorkflowNode) {
    if (start === target || terminal(start) || target.category === 'input' || cycle(start.id, target.id))
      return [];
    const type = kind(start);
    return inputs(target).filter((p) => !type || p.type === 'layer' || p.type === type);
  }
  function labelPort(e: WorkflowEdge) {
    return (
      toolFor(named(e.target), tools)?.paramsSchema.find((p) => p.key === e.targetKey)?.label ||
      e.targetKey ||
      '输入'
    );
  }
  function connect(from: string, to: string, port?: string, at = centerOf(to), replace = false) {
    if (busy) return;
    const start = named(from),
      target = named(to);
    setTip(null);
    if (!start || !target || from === to) return showToast('节点不能连接自身，请选择另一个工具。');
    if (terminal(start)) return showToast('该工具只生成报告，不能作为图层输入。');
    if (target.category === 'input') return showToast('数据源只有输出，请连接到工具左侧的「输入」。');
    if (cycle(from, to)) return showToast('连接会形成循环，请改选下游节点。');
    const ports = options(start, target).filter((p) => !port || port === p.key);
    if (!ports.length)
      return showToast(
        !inputs(target).length
          ? '此节点没有可接收图层的输入。'
          : (kind(start) === 'raster_layer' ? '栅格' : '矢量') + '与目标输入类型不符，请选择匹配的图层。',
      );
    const free = ports.filter((p) => !assigned(to, p.key) && !target.params[p.key]);
    if (!port && (ports.length > 1 || !free.length)) {
      setSource(from);
      setPopup({ ...at, mode: 'port', id: to, from });
      return;
    }
    const p = ports[0],
      old = assigned(to, p.key);
    if (old?.source === from) return showToast('这条连线已经存在。右键点击连线可以更换上游或断开。');
    if (!replace && (old || target.params[p.key])) {
      setPopup({ ...at, mode: 'port', id: to, from });
      return;
    }
    const g = {
      ...graph,
      nodes: nodes.map((n) =>
        n === target ? { ...n, params: form.update(toolFor(n, tools)!, n.params, p.key, '') } : n,
      ),
      edges: [
        ...edges.filter((e) => e !== old),
        { id: keygen(), source: from, target: to, targetKey: p.key },
      ],
    };
    commit(g);
    select(to);
    setRight(true);
    showToast(
      '已连接「' +
        start.label +
        '」→「' +
        target.label +
        '」的' +
        p.label +
        '。' +
        (!kind(start) ? '运行时会核对输出图层类型。' : ''),
    );
  }
  function wireDown(e: React.PointerEvent<HTMLButtonElement>, n: WorkflowNode) {
    if (busy || e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    wire.current = { id: n.id, at: anchor(e), moved: false };
    ignoreClick.current = false;
  }
  function wireMove(e: React.PointerEvent) {
    const w = wire.current;
    if (busy || popup) return;
    if (w && !w.moved) {
      if (Math.hypot(w.at.x - e.clientX, w.at.y - e.clientY) < 4) return;
      w.moved = true;
      setSource(w.id);
      select(w.id);
      showToast('');
    }
    if (source || w?.moved) {
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-node]')
        ?.dataset.node;
      setTip({ ...xy(anchor(e)), hit });
    }
  }
  function wireUp(e: React.PointerEvent) {
    const w = wire.current;
    wire.current = null;
    if (!w?.moved) return;
    e.stopPropagation();
    ignoreClick.current = true;
    const dest = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-node]')
      ?.dataset.node;
    if (dest) connect(w.id, dest, undefined, anchor(e));
    else {
      abortLink();
      showToast('未连接。可把输出拖到目标节点，或依次点击「输出」和「输入」。');
    }
  }
  function duplicate(n: WorkflowNode) {
    const params = { ...n.params };
    for (const k of ['output_name', 'mask_name']) {
      if (!params[k]) continue;
      let i = 2,
        name = String(params[k]) + '_' + i;
      while (nodes.some((m) => m.params[k] === name) || layers.some((l) => l.name === name))
        name = String(params[k]) + '_' + ++i;
      params[k] = name;
    }
    add({ ...n, id: keygen(), label: n.label + ' 副本', params }, { x: n.x + 24, y: n.y + NODE_H + 22 });
  }
  function renderPopup() {
    if (!popup || busy) return null;
    const { mode, id, from, replace } = popup;
    const n = named(id),
      line = edges.find((e) => e.id === id);
    let choices: FlowChoice[] = [],
      title = '',
      note = '',
      filter = false;
    const open = (mode: FlowContext['mode'], id?: string, replace?: string) =>
      setPopup({ ...popup, mode, id, replace });
    const focus = (id: string) => {
      abortLink();
      select(id);
      setRight(true);
    };
    const unlink = (e: WorkflowEdge): FlowChoice => ({
      label: '断开 · ' + labelPort(e),
      hint: named(e.source)?.label,
      icon: <Unlink />,
      danger: true,
      action: () => remove(e.id),
    });
    if (mode === 'guide') {
      title = '节点怎么连？';
      choices = [{ label: '知道了', action: () => {} }];
    } else if (mode === 'canvas') {
      title = '在这里添加';
      choices = [
        {
          label: '栅格影像',
          icon: <Database />,
          action: () => add(input('load_raster', '栅格影像'), xy(popup)),
        },
        {
          label: '矢量图层',
          icon: <Database />,
          action: () => add(input('load_vector', '矢量图层'), xy(popup)),
        },
        { label: '搜索分析工具', icon: <Search />, action: () => open('tools') },
        {
          label: '自动布局',
          icon: <Network />,
          action: () => {
            commit(arrange(graph));
            setZoom(0);
          },
        },
        { label: '适应全部节点', icon: <Maximize />, action: () => setZoom(fit) },
        { label: '连线指南', icon: <CircleHelp />, action: () => open('guide') },
      ];
    } else if (mode === 'tools') {
      title = '添加分析工具';
      filter = true;
      choices = tools.map((t) => ({
        label: t.name,
        hint: t.subcategory,
        icon: <Plus />,
        action: () => addTool(t, xy(popup)),
      }));
    } else if (mode === 'node' && n) {
      title = n.label;
      choices.push({ label: '编辑节点参数', icon: <SlidersHorizontal />, action: () => focus(n.id) });
      if (!terminal(n)) {
        choices.push({ label: '从这里开始连线', icon: <Link2 />, action: () => begin(n.id) });
        choices.push({ label: '选择下游节点', icon: <ArrowRight />, action: () => open('downstream', n.id) });
      }
      if (n.category !== 'input')
        choices.push({ label: '查看或更换输入', icon: <Workflow />, action: () => open('upstream', n.id) });
      choices.push({ label: '复制节点', icon: <Copy />, action: () => duplicate(n) });
      choices.push({
        label: '删除节点',
        hint: '同时删除相关连线，可撤销',
        icon: <Trash2 />,
        danger: true,
        action: () => remove(n.id),
      });
    } else if (mode === 'edge' && line) {
      title = named(line.source)?.label + ' → ' + named(line.target)?.label;
      note = '接入参数 · ' + labelPort(line);
      choices = [
        { label: '查看连接属性', icon: <Link2 />, action: () => focus(line.id) },
        { label: '更换上游', icon: <Workflow />, action: () => open('upstream', line.target, line.id) },
        { label: '编辑目标节点', icon: <SlidersHorizontal />, action: () => focus(line.target) },
        { ...unlink(line), label: '断开连接' },
      ];
    } else if (mode === 'port' && n && from && named(from)) {
      title = '选择接入参数';
      note = named(from)!.label + ' → ' + n.label;
      choices = options(named(from)!, n).map((p) => {
        const old = assigned(n.id, p.key),
          value = named(old?.source)?.label || String(n.params[p.key] || '');
        return {
          label: p.label,
          hint:
            old?.source === from
              ? '已连接'
              : value
                ? '替换现有输入 · ' + value
                : '空闲 · ' +
                  (p.type === 'vector_layer' ? '矢量' : p.type === 'raster_layer' ? '栅格' : '图层'),
          icon: <Link2 />,
          disabled: old?.source === from,
          action: () => connect(from, n.id, p.key, popup, true),
        };
      });
      if (choices.every((c) => c.disabled))
        choices.push({
          label: '管理已有连接',
          action: () => {
            abortLink();
            open('upstream', n.id);
          },
        });
    } else if (mode === 'upstream' && n) {
      const old = edges.find((e) => e.id === replace);
      title = old ? '更换上游 · ' + labelPort(old) : '输入 · ' + n.label;
      if (!old) choices.push(...edges.filter((e) => e.target === n.id).map(unlink));
      for (const a of nodes) {
        for (const p of options(a, n)) {
          const prior = assigned(n.id, p.key);
          if (prior?.source === a.id || (old && old.targetKey !== p.key)) continue;
          const current = named(prior?.source)?.label || String(n.params[p.key] || '');
          choices.push({
            label: a.label + ' → ' + p.label,
            hint: current ? '替换 · ' + current : '可接入',
            icon: <Link2 />,
            action: () => connect(a.id, n.id, p.key, popup, true),
          });
        }
      }
      if (!choices.some((c) => !c.danger)) note = '没有其他匹配的上游。可以先从左侧添加数据源。';
      filter = choices.length > 7;
    } else if (mode === 'downstream' && n) {
      title = '连接到下游';
      for (const b of nodes) {
        const choicesFor = options(n, b).filter((p) => assigned(b.id, p.key)?.source !== n.id);
        if (choicesFor.length)
          choices.push({
            label: b.label,
            hint: choicesFor.map((p) => p.label).join('、'),
            icon: <ArrowRight />,
            action: () => connect(n.id, b.id, undefined, popup),
          });
      }
      if (!choices.length) note = '当前没有新的接收节点，请先添加分析工具。';
      filter = choices.length > 7;
    } else return null;
    return (
      <FlowPopup
        key={mode}
        point={popup}
        title={title}
        note={note}
        choices={choices}
        close={() => {
          setPopup(null);
          viewport.current?.focus({ preventScroll: true });
        }}
        cancel={() => {
          abortLink();
          viewport.current?.focus({ preventScroll: true });
        }}
        filter={filter}
      >
        {mode === 'guide' && (
          <div className="flow-steps">
            <div>
              <b>1</b>
              <span>左键点数据源右下角的「输出」。可接收结果的节点会亮起。</span>
            </div>
            <div>
              <b>2</b>
              <span>
                点目标工具左下角的「输入」，或从输出拖线到目标。出现多个参数时，选本次要接入的一项。
              </span>
            </div>
            <div>
              <b>3</b>
              <span>点「输入」也可以直接选上游。右键连线可以断开或改接，右键空白处能加节点。</span>
            </div>
            <p>
              例如将多光谱影像接入分类工具的影像参数，再把训练样本接入样本参数。精度评价要用独立验证样本。
            </p>
            <small>Esc 取消连线　Delete 删除　Ctrl+Z 撤销</small>
          </div>
        )}
      </FlowPopup>
    );
  }
  const linkStart = named(source);
  const linking = linkStart
    ? nodes.map((n) => ({ n, ports: options(linkStart, n) })).filter((a) => a.ports.length)
    : [];
  function remove(id: string) {
    commit({
      ...graph,
      nodes: nodes.filter((n) => n.id !== id),
      edges: edges.filter((e) => ![e.id, e.source, e.target].includes(id)),
    });
    if (id === selection || edge?.source === id || edge?.target === id) select('');
  }
  function paramsFor(n: WorkflowNode, t: ToolboxToolDef) {
    const v = { ...form.initial(t, []), ...n.params };
    for (const e of edges.filter((e) => e.target === n.id && e.targetKey)) {
      const parent = nodes.find((src) => src.id === e.source)!;
      if (!parent) continue;
      v[e.targetKey!] = parent.params.layer || parent.params.output_name || '@' + parent.id;
    }
    return v;
  }
  const params = node && tool ? paramsFor(node, tool) : {};
  function control(p: ToolboxParamSpec) {
    const k = p.key,
      v = params[k],
      str = String(v ?? '');
    const set = (x: unknown) => setParam(k, x);
    const linked = edges.find((e) => e.target === selection && e.targetKey === k);
    if (linked)
      return (
        <button className="flow-linked" title="点击断开连线" onClick={() => remove(linked.id)}>
          <Link2 size={13} />
          {nodes.find((n) => n.id === linked.source)?.label} ×
        </button>
      );
    if (form.isLayer(p))
      return (
        <select
          value={str}
          onChange={(e) =>
            e.target.value.startsWith('node:')
              ? connect(e.target.value.slice(5), selection, k)
              : set(e.target.value)
          }
        >
          <option value="">选择图层或上游节点</option>
          {layers
            .filter((l) => form.matches(tool!, p, l))
            .map((l) => (
              <option key={l.id}>{l.name}</option>
            ))}
          <optgroup label="连接上游">
            {nodes
              .filter((n) => node && options(n, node).some((port) => port.key === p.key))
              .map((n) => (
                <option key={n.id} value={'node:' + n.id}>
                  {n.label}
                </option>
              ))}
          </optgroup>
        </select>
      );
    if (p.type === 'crs') return <CrsField value={v} specialOptions={p.specialOptions} onChange={set} />;
    if (p.type === 'boolean')
      return <input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} />;
    if (p.type === 'select')
      return (
        <select value={str} onChange={(e) => set(e.target.value)}>
          {p.options?.map((o) =>
            typeof o === 'string' ? (
              <option key={o}>{o}</option>
            ) : (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ),
          )}
        </select>
      );
    if (form.isField(p)) {
      const cols = form.fields(p, params, layers),
        multi = p.type === 'fields_multi';
      if (cols.length)
        return (
          <select
            multiple={multi}
            value={multi ? (Array.isArray(v) ? v : []) : str}
            onChange={(e) =>
              set(multi ? Array.from(e.target.selectedOptions, (o) => o.value) : e.target.value)
            }
          >
            {!multi && <option value="">选择字段</option>}
            {cols.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        );
      return (
        <input
          placeholder={multi ? '上游字段名，以逗号分隔' : '上游字段名'}
          value={str}
          onChange={(e) => set(multi ? e.target.value.split(',') : e.target.value)}
        />
      );
    }
    const number = p.type === 'number';
    return (
      <input
        value={str}
        type={number ? 'number' : 'text'}
        min={p.min}
        max={p.max}
        step={p.step || 'any'}
        placeholder={p.placeholder}
        onChange={(e) => set(number && e.target.value !== '' ? Number(e.target.value) : e.target.value)}
      />
    );
  }
  const [template, setTemplate] = useState('');
  async function preset(prompt: string) {
    if (!prompt || busy) return;
    if (prompt === '新建') {
      commit({ title: '未命名工作流', nodes: [], edges: [] });
      select('');
      return;
    }
    try {
      if (!/热岛|温度|lst|语义|分割|unet|建筑|变化|多期|change|指数|ndvi|ndbi|ndwi|分类/i.test(prompt))
        return showToast('没有匹配的流程模板，请选择模板或从左侧添加工具');
      const data = await aiGenerateWorkflowApi(prompt);
      const g = arrange({
        title: data.title,
        nodes: data.nodes.map((n) => {
          const def = toolFor(n, tools);
          if (!def) return n;
          const defaults = form.initial(def, []);
          if (defaults.output_name)
            defaults.output_name = form.outputName(String(defaults.output_name), layers);
          return { ...n, params: { ...defaults, ...n.params } };
        }),
        edges: data.edges,
      });
      commit(g);
      select(g.nodes[0].id);
      setZoom(0);
    } catch (e) {
      showToast(String(e));
    }
  }
  async function run(code = false) {
    setBusy(true);
    showToast('');
    setSource('');
    setPopup(null);
    setTip(null);
    try {
      if (code) {
        const value = await compileWorkflowApi(graph);
        await onOpenCodeInEditor('workflow_' + Date.now() + '.py', value.code);
        return;
      }
      setLog([]);
      expand(true);
      const res = await runWorkflowApi(graph);
      setLog(res.nodeResults);
      if (!res.ok) {
        showToast((res.error || '运行失败') + ' · 本次结果未提交');
        return;
      }
      onLayersUpdated(
        res.layers.map((l) => {
          const old = layers.find((x) => x.id === l.id);
          return old ? { ...l, style: old.style, visible: old.visible } : l;
        }),
      );
      if (res.reports?.length) onReports(res.reports);
      showToast(
        '运行完成 · 新增 ' +
          (res.layers.length - layers.length) +
          ' 个图层，' +
          (res.reports?.length || 0) +
          ' 份报告',
      );
    } catch (e) {
      showToast(String(e));
    } finally {
      setBusy(false);
    }
  }

  const CATEGORY_META: Record<
    WorkflowNode['category'],
    { labelZh: string; color: string; bg: string; printFill: string; printStroke: string }
  > = {
    input: {
      labelZh: '数据源',
      color: '#38BDF8',
      bg: 'rgba(14,165,233,0.16)',
      printFill: '#E0F2FE',
      printStroke: '#0284C7',
    },
    prep: {
      labelZh: '预处理',
      color: '#818CF8',
      bg: 'rgba(99,102,241,0.16)',
      printFill: '#EEF2FF',
      printStroke: '#4F46E5',
    },
    feature: {
      labelZh: '特征指数',
      color: '#34D399',
      bg: 'rgba(16,185,129,0.16)',
      printFill: '#DCFCE7',
      printStroke: '#059669',
    },
    ml: {
      labelZh: '智能建模',
      color: '#C084FC',
      bg: 'rgba(168,85,247,0.16)',
      printFill: '#F3E8FF',
      printStroke: '#7C3AED',
    },
    eval: {
      labelZh: '精度检验',
      color: '#FBBF24',
      bg: 'rgba(245,158,11,0.16)',
      printFill: '#FEF3C7',
      printStroke: '#D97706',
    },
    output: {
      labelZh: '出版成图',
      color: '#FB7185',
      bg: 'rgba(244,63,94,0.16)',
      printFill: '#FFE4E6',
      printStroke: '#E11D48',
    },
  };

  const buildFlowchartSvg = () => {
    const pad = 42;
    const maxX = Math.max(820, ...nodes.map((n) => n.x + NODE_W)) + pad;
    const maxY = Math.max(360, ...nodes.map((n) => n.y + NODE_H)) + pad + 26;
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const parts: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${maxX}" height="${maxY}" viewBox="0 0 ${maxX} ${maxY}">`,
      `<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#334155"/></marker></defs>`,
      `<rect x="0" y="0" width="${maxX}" height="${maxY}" fill="#FFFFFF"/>`,
      `<text x="${maxX / 2}" y="30" text-anchor="middle" font-family="Times New Roman, SimSun, Arial, sans-serif" font-size="16" font-weight="700" fill="#0F172A">${esc(title)}</text>`,
    ];
    for (const e of edges) {
      const s = nodes.find((n) => n.id === e.source);
      const t = nodes.find((n) => n.id === e.target);
      if (!s || !t) continue;
      const x1 = s.x + NODE_W;
      const y1 = s.y + 34 + NODE_H / 2;
      const x2 = t.x;
      const y2 = t.y + 34 + NODE_H / 2;
      const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
      parts.push(
        `<path d="M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}" fill="none" stroke="#334155" stroke-width="1.6" marker-end="url(#arr)"/>`,
      );
    }
    for (const n of nodes) {
      const meta = CATEGORY_META[n.category] || CATEGORY_META.prep;
      const ny = n.y + 34;
      const pTxt = Object.entries(n.params || {})
        .slice(0, 2)
        .map(([k, v]) => `${k}: ${String(v).slice(0, 18)}`)
        .join(' · ');
      parts.push(`<g>`);
      parts.push(
        `<rect x="${n.x}" y="${ny}" width="${NODE_W}" height="${NODE_H}" rx="7" fill="${meta.printFill}" stroke="${meta.printStroke}" stroke-width="1.5"/>`,
      );
      parts.push(
        `<rect x="${n.x}" y="${ny}" width="${NODE_W}" height="20" rx="7" fill="${meta.printStroke}"/>`,
      );
      parts.push(
        `<text x="${n.x + 10}" y="${ny + 14}" font-family="Arial, SimHei, sans-serif" font-size="9.5" font-weight="700" fill="#FFFFFF">${esc(meta.labelZh)}</text>`,
      );
      parts.push(
        `<text x="${n.x + NODE_W / 2}" y="${ny + 39}" text-anchor="middle" font-family="Times New Roman, SimSun, Arial, sans-serif" font-size="11.5" font-weight="700" fill="#0F172A">${esc(n.label)}</text>`,
      );
      if (pTxt) {
        parts.push(
          `<text x="${n.x + NODE_W / 2}" y="${ny + 56}" text-anchor="middle" font-family="Consolas, Arial, sans-serif" font-size="9" fill="#475569">${esc(pTxt)}</text>`,
        );
      }
      parts.push(`</g>`);
    }
    parts.push(`</svg>`);
    return { svg: parts.join('\n'), width: maxX, height: maxY };
  };

  const handleExportFlowchartSvg = () => {
    const { svg } = buildFlowchartSvg();
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `method-flowchart-${Date.now()}.svg`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(isZh ? '已导出可编辑 SCI 论文技术路线图（矢量 SVG）' : 'Exported Vector Method Flowchart SVG');
  };

  const handleExportFlowchartPng = () => {
    const { svg, width, height } = buildFlowchartSvg();
    const img = new Image();
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      const scale = 3;
      const canvas = document.createElement('canvas');
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        const a = document.createElement('a');
        a.href = canvas.toDataURL('image/png');
        a.download = `method-flowchart-${Date.now()}.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
      showToast(isZh ? '已导出技术路线图 PNG' : 'Exported Flowchart PNG');
    };
    img.src = url;
  };

  const cats = Array.from(new Set(tools.map((t) => t.category)));
  const matches = tools.filter((t) => !query.trim() || form.rank(t, query) > 0);
  const field = (p: ToolboxParamSpec) => (
    <div className="flow-field" key={p.key} title={p.help || p.label}>
      <span>
        {short(p.label)}
        {form.required(tool!, p) && <b> *</b>}
      </span>
      {control(p)}
    </div>
  );
  const specs = tool ? form.visible(tool, params, false) : [];
  return (
    <div
      className="flow-ui"
      onKeyDown={(e) => {
        if (busy || ['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) return;
        if (e.key === 'Escape') {
          abortLink();
          e.preventDefault();
          return;
        }
        if (e.ctrlKey && ['z', 'y'].includes(e.key)) {
          e.preventDefault();
          history(e.key === 'z');
        }
        if (e.key === 'Delete' && selection) remove(selection);
      }}
      tabIndex={0}
    >
      <div className="flow-head">
        <Workflow size={18} color="var(--accent)" />
        <strong>空间建模</strong>
        <input
          aria-label="工作流名称"
          value={title}
          disabled={busy}
          onChange={(e) => commit({ ...graph, title: e.target.value })}
        />
        <button onClick={onLibrary}>
          <Library />
          分析结果
        </button>
        <button onClick={onOpenAccuracyLab}>精度验证</button>
        <button onClick={onOpenCartography}>
          <MapIcon />
          制图室
        </button>
        <button onClick={() => run(true)} disabled={busy || !nodes.length}>
          <FileCode2 />
          生成 Python
        </button>
        <button className="flow-go" onClick={() => run()} disabled={busy || !nodes.length}>
          <Play />
          {busy ? '运行中' : '运行工作流'}
        </button>
      </div>
      <div className="flow-actions">
        <button title="显示或收起节点库" onClick={() => setLeft(!left)}>
          <PanelLeft />
        </button>
        <button disabled={busy} onClick={() => preset('新建')}>
          <Plus />
          新建
        </button>
        <select disabled={busy} aria-label="工作流模板" value="" onChange={(e) => preset(e.target.value)}>
          <option value="">应用模板…</option>
          {['监督分类与验证', '遥感指数', '两期变化检测', '地表温度与热岛', '语义分割'].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <button title="撤销" disabled={busy || !undo.current.length} onClick={() => history(true)}>
          <Undo2 />
        </button>
        <button title="重做" disabled={busy || !redo.current.length} onClick={() => history(false)}>
          <Redo2 />
        </button>
        <button
          disabled={busy}
          onClick={() => {
            commit(arrange(graph));
            setZoom(0);
          }}
        >
          <Network />
          自动布局
        </button>
        <button title="缩小" onClick={() => setZoom(Math.max(0.15, scale / 1.2))}>
          <Minus />
        </button>
        {Math.round(scale * 100)}%
        <button title="放大" onClick={() => setZoom(Math.min(2.5, scale * 1.2))}>
          <Plus />
        </button>
        <button onClick={() => setZoom(fit)} title="适应全部节点">
          <Maximize />
          全图
        </button>
        <span style={{ flex: 1 }} />
        <select
          aria-label="导出技术路线图"
          value=""
          onChange={(e) =>
            e.target.value === 'svg' ? handleExportFlowchartSvg() : handleExportFlowchartPng()
          }
        >
          <option value="">导出路线图</option>
          <option value="svg">SVG 矢量图</option>
          <option value="png">PNG 图片</option>
        </select>
        <button title="显示或收起参数" onClick={() => setRight(!right)}>
          <PanelRight />
        </button>
      </div>
      <div className="flow-main">
        {left && (
          <aside className="flow-shelf">
            <h3>
              <Database />
              节点库 <small>{tools.length} 个工具</small>
            </h3>
            <div className="flow-search">
              <Search size={15} />
              <input
                aria-label="搜索节点"
                placeholder="搜索工具或指数"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </div>
            <div className="flow-list">
              {!query && (
                <>
                  <small>数据源</small>
                  {['raster', 'vector'].map((k, i) => (
                    <button
                      key={k}
                      disabled={busy}
                      onClick={() => add(input('load_' + k, i ? '矢量图层' : '栅格影像'))}
                    >
                      <Database />
                      {i ? '矢量图层' : '栅格影像'}
                      <Plus />
                    </button>
                  ))}
                </>
              )}
              {cats.map((cat) => {
                const group = matches.filter((t) => t.category === cat);
                return (
                  !!group.length && (
                    <details key={cat + !!query} open={!!query || cat === cats[0]}>
                      <summary>
                        {categoryNames[cat] || cat}
                        <small>{group.length}</small>
                      </summary>
                      {group.map((t) => (
                        <button
                          disabled={busy}
                          title={t.name + ' · ' + t.desc}
                          key={t.id}
                          onClick={() => addTool(t)}
                        >
                          <span>{short(t.name)}</span>
                          <Plus />
                        </button>
                      ))}
                    </details>
                  )
                );
              })}
              {!matches.length && <small>{tools.length ? '未找到匹配工具' : '等待分析引擎连接'}</small>}
            </div>
            <form
              className="flow-search"
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy) void preset(template);
              }}
            >
              <input
                aria-label="关键词匹配模板"
                placeholder="按关键词匹配模板"
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
              />
              <button title="套用匹配的模板">
                <ArrowRight />
              </button>
            </form>
          </aside>
        )}
        <main>
          <div className={'flow-guide ' + (linkStart ? 'connecting' : '')}>
            {linkStart ? (
              <>
                <Link2 size={15} />
                <span>
                  <strong>{linkStart.label}</strong>
                  {' · '}
                  {linking.length ? '选择亮起的输入，或点击目标节点' : '没有匹配的下游，请先添加工具'}
                </span>
                <button
                  disabled={!linking.length}
                  onClick={(e) => setPopup({ ...anchor(e), id: linkStart.id, mode: 'downstream' })}
                >
                  选择下游
                </button>
                <button onClick={abortLink}>
                  <X />
                  取消 Esc
                </button>
              </>
            ) : (
              <>
                <MousePointer2 size={14} />
                <span>
                  左键点 <b>输出</b> → <b>输入</b>，或拖线连接<i>　右键查看更多操作</i>
                </span>
                <button onClick={(e) => setPopup({ ...anchor(e), mode: 'guide' })}>
                  <CircleHelp />
                  连线指南
                </button>
              </>
            )}
          </div>
          <div
            className="flow-viewport"
            tabIndex={-1}
            onContextMenu={(e) => {
              e.preventDefault();
              if (busy) return;
              const el = e.target as Element;
              const target = el.closest<HTMLElement>('[data-node]')?.dataset.node;
              const line = el.closest('[data-edge]')?.getAttribute('data-edge');
              abortLink();
              select(target || line || '');
              setPopup({
                ...anchor(e),
                mode: target ? 'node' : line ? 'edge' : 'canvas',
                id: target || line || undefined,
              });
            }}
            onDoubleClick={(e) => {
              if (!busy && !(e.target as Element).closest('[data-node],[data-edge]'))
                setPopup({ ...anchor(e), mode: 'tools' });
            }}
            onPointerLeave={() => {
              if (!wire.current) setTip(null);
            }}
            onScroll={() => {
              setTip(null);
              setPopup(null);
            }}
            ref={viewport}
            onClick={() => {
              select('');
              if (source) abortLink();
            }}
            onPointerMove={(e) => {
              wireMove(e);
              const d = drag.current;
              if (!d || busy) return;
              const box = e.currentTarget.getBoundingClientRect();
              if (e.clientY < box.top + 18) e.currentTarget.scrollTop -= 24;
              if (e.clientX < box.left + 18) e.currentTarget.scrollLeft -= 24;
              const dx = (e.clientX + e.currentTarget.scrollLeft - d.x) / scale,
                dy = (e.clientY + e.currentTarget.scrollTop - d.y) / scale;
              if (Math.abs(dx) + Math.abs(dy) < 3) return;
              if (!zoom) setZoom(scale);
              setGraph({
                ...graph,
                nodes: d.before.nodes.map((n) =>
                  n.id === d.id ? { ...n, x: Math.max(10, n.x + dx), y: Math.max(5, n.y + dy) } : n,
                ),
              });
            }}
            onLostPointerCapture={() => {
              if (drag.current && drag.current.before !== graph) commit(graph, drag.current.before);
              drag.current = null;
            }}
          >
            {!nodes.length && (
              <div className="flow-empty">
                <Workflow size={38} />
                <strong>创建空间分析工作流</strong>
                <span>从左侧添加数据源和分析工具，或选择一个模板</span>
              </div>
            )}
            <div
              style={{
                width: W * scale,
                height: H * scale,
                margin: 0,
                alignSelf: 'flex-start',
                position: 'relative',
                flexShrink: 0,
                overflow: 'hidden',
              }}
            >
              <div
                ref={plane}
                style={{
                  transform: 'scale(' + scale + ')',
                  transformOrigin: '0 0',
                  width: W,
                  height: H,
                  position: 'absolute',
                }}
              >
                <svg width={W} height={H}>
                  <defs>
                    <marker
                      id="flowTip"
                      viewBox="0 0 8 8"
                      refX="7"
                      refY="4"
                      markerWidth="5"
                      markerHeight="5"
                      orient="auto"
                    >
                      <path fill="#589edb" d="M0 0 L8 4 L0 8Z" />
                    </marker>
                  </defs>
                  {edges.map((e) => {
                    const a = nodes.find((n) => n.id === e.source),
                      b = nodes.find((n) => n.id === e.target);
                    if (!a || !b) return null;
                    const x = a.x + NODE_W + 6,
                      y = a.y + PORT_Y,
                      X = b.x - 8,
                      Y = b.y + PORT_Y,
                      dx = Math.max(30, Math.abs(X - x) * 0.5);
                    const lanes = edges.filter((line) => line.target === e.target);
                    const endY =
                      Y + (lanes.indexOf(e) - (lanes.length - 1) / 2) * Math.min(7, 18 / lanes.length);
                    const d =
                      X - x > 280
                        ? 'M ' +
                          x +
                          ' ' +
                          y +
                          ' H ' +
                          (X - 32) +
                          ' Q ' +
                          (X - 17) +
                          ' ' +
                          y +
                          ' ' +
                          (X - 17) +
                          ' ' +
                          (y + Math.sign(endY - y) * Math.min(15, Math.abs(y - endY))) +
                          ' V ' +
                          endY +
                          ' H ' +
                          X
                        : 'M ' +
                          x +
                          ' ' +
                          y +
                          ' C ' +
                          (x + dx) +
                          ' ' +
                          y +
                          ' ' +
                          (X - dx) +
                          ' ' +
                          endY +
                          ' ' +
                          X +
                          ' ' +
                          endY;
                    return (
                      <g
                        key={e.id}
                        data-edge={e.id}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          select(e.id);
                          setRight(true);
                          abortLink();
                        }}
                        style={{ cursor: 'pointer' }}
                      >
                        <title>{a.label + ' → ' + b.label + ' · ' + labelPort(e) + '　右键更换或断开'}</title>
                        <path d={d} stroke="transparent" strokeWidth="15" fill="none" />
                        <path
                          d={d}
                          stroke={e === edge ? '#fcad39' : '#589edb'}
                          strokeWidth={e === edge ? 3 : 2}
                          markerEnd="url(#flowTip)"
                          fill="none"
                        />
                      </g>
                    );
                  })}
                  {linkStart && tip && !popup && (
                    <path
                      className="flow-wire"
                      d={
                        'M' +
                        (linkStart.x + NODE_W) +
                        ' ' +
                        (linkStart.y + PORT_Y) +
                        ' C' +
                        (linkStart.x + NODE_W + 52) +
                        ' ' +
                        (linkStart.y + PORT_Y) +
                        ' ' +
                        (tip.x - 52) +
                        ' ' +
                        tip.y +
                        ' ' +
                        tip.x +
                        ' ' +
                        tip.y
                      }
                      markerEnd="url(#flowTip)"
                    />
                  )}
                </svg>
                {nodes.map((n) => {
                  const status = log.find((r) => r.nodeId === n.id),
                    color = CATEGORY_META[n.category].color;
                  const possible = linking.find((item) => item.n === n);
                  const occupied = possible?.ports.every((p) => assigned(n.id, p.key) || n.params[p.key]);
                  const livePorts = inputs(n);
                  const count = livePorts.filter((p) => assigned(n.id, p.key) || n.params[p.key]).length;
                  const total = livePorts.length;
                  const missing = n.category === 'input' && !labelFor(n);
                  return (
                    <div
                      key={n.id}
                      data-node={n.id}
                      className={
                        'flow-node ' +
                        (selection === n.id ? 'chosen ' : '') +
                        (source === n.id
                          ? 'linking'
                          : possible
                            ? 'receiving ' + (tip?.hit === n.id ? 'hover-wire' : '')
                            : source
                              ? 'unavailable'
                              : '')
                      }
                      style={{ left: n.x, top: n.y, width: NODE_W, height: NODE_H, borderLeftColor: color }}
                      onPointerDown={(e) => {
                        if (busy || e.button || (e.target as Element).closest('button')) return;
                        if (source) return;
                        viewport.current?.focus({ preventScroll: true });
                        e.currentTarget.setPointerCapture(e.pointerId);
                        drag.current = {
                          id: n.id,
                          x: e.clientX + (viewport.current?.scrollLeft || 0),
                          y: e.clientY + (viewport.current?.scrollTop || 0),
                          before: graph,
                        };
                        select(n.id);
                        setRight(true);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (source && source !== n.id) connect(source, n.id, undefined, anchor(e));
                        else {
                          select(n.id);
                          setRight(true);
                        }
                      }}
                    >
                      <button
                        type="button"
                        aria-label={n.label + ' 更多操作'}
                        className="flow-more"
                        title="节点操作，也可右键节点"
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          abortLink();
                          select(n.id);
                          setPopup({ ...anchor(e), id: n.id, mode: 'node' });
                        }}
                      >
                        <Ellipsis />
                      </button>
                      <div style={{ color, paddingRight: 18 }}>
                        {CATEGORY_META[n.category].labelZh}
                        {status && (
                          <span
                            style={{ color: status.status === 'done' ? 'var(--success)' : 'var(--warning)' }}
                          >
                            {status.status === 'done'
                              ? '已计算'
                              : status.status === 'skipped'
                                ? '已跳过'
                                : '失败'}
                          </span>
                        )}
                      </div>
                      <strong title={n.label}>{short(n.label)}</strong>
                      <small style={{ color: missing ? 'var(--warning)' : undefined }}>
                        {possible
                          ? (occupied ? '改接 · ' : '接入 · ') +
                            possible.ports.map((p) => short(p.label)).join('、')
                          : labelFor(n) ||
                            (missing ? '待选择图层' : toolFor(n, tools)?.subcategory || '配置参数')}
                      </small>
                      {n.category !== 'input' && (
                        <button
                          className="flow-port in"
                          disabled={busy}
                          aria-label={n.label + ' 输入'}
                          title={
                            possible
                              ? '接入 ' + possible.ports.map((p) => p.label).join('、')
                              : '点此选择上游，查看或更换现有输入'
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            if (source) connect(source, n.id, undefined, anchor(e));
                            else {
                              select(n.id);
                              setPopup({ ...anchor(e), mode: 'upstream', id: n.id });
                            }
                          }}
                        >
                          <i />
                          {possible ? (occupied ? '改接' : '接入') : '输入'}
                          {total > 0 && !possible ? ' ' + count + '/' + total : ''}
                        </button>
                      )}
                      {n.category === 'input' && (
                        <span className="flow-data-kind">{kind(n) === 'raster_layer' ? '栅格' : '矢量'}</span>
                      )}
                      {terminal(n) ? (
                        <span className="flow-report">报告</span>
                      ) : (
                        <button
                          className="flow-port out"
                          disabled={busy}
                          aria-pressed={source === n.id}
                          aria-label={n.label + ' 输出'}
                          title="点击后选择目标输入，或拖线到下游工具"
                          onPointerDown={(e) => wireDown(e, n)}
                          onPointerUp={wireUp}
                          onPointerCancel={abortLink}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (ignoreClick.current && e.detail !== 0) {
                              ignoreClick.current = false;
                              return;
                            }
                            begin(n.id);
                          }}
                        >
                          {source === n.id ? '取消' : '输出'}
                          <i />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          {renderPopup()}
          <button className="flow-log" onClick={() => expand(!expanded)}>
            <ChevronRight style={{ transform: expanded ? 'rotate(90deg)' : '' }} />
            运行记录 · {nodes.length} 个节点 · {edges.length} 条连接
          </button>
          {message && (
            <div role="status" className="flow-info">
              {message}
            </div>
          )}
          {expanded && (
            <div className="flow-messages">
              {!log.length && (busy ? '正在计算…' : '暂无运行记录')}
              {log.map((r) => (
                <button key={r.nodeId} onClick={() => select(r.nodeId)}>
                  {r.status === 'done' ? (
                    <CheckCircle2 color="var(--success)" />
                  ) : (
                    <AlertCircle color="var(--warning)" />
                  )}
                  {r.label} · {r.summary} · {r.elapsedMs} ms
                </button>
              ))}
            </div>
          )}
        </main>
        {right && (
          <aside className="flow-inspector">
            <h3>
              <SlidersHorizontal />
              {edge ? '连接属性' : '节点参数'}
            </h3>
            <fieldset disabled={busy} key={selection}>
              {node ? (
                <>
                  <div className="flow-shortcuts">
                    {node.category !== 'input' && (
                      <button onClick={(e) => setPopup({ ...anchor(e), mode: 'upstream', id: node.id })}>
                        <Link2 />
                        查看输入
                      </button>
                    )}
                    {!terminal(node) && (
                      <button onClick={() => begin(node.id)}>
                        <ArrowRight />
                        {source === node.id ? '取消连线' : '连接下游'}
                      </button>
                    )}
                  </div>
                  <div className="flow-field">
                    <span>节点名称</span>
                    <input value={node.label} onChange={(e) => patch({ label: e.target.value })} />
                  </div>
                  {node.category === 'input' ? (
                    <>
                      <div className="flow-field">
                        <span>{node.type === 'load_vector' ? '矢量图层' : '栅格影像'}</span>
                        <select
                          value={String(node.params.layer || '')}
                          onChange={(e) => patch({ params: { layer: e.target.value } })}
                        >
                          <option value="">选择工作区图层</option>
                          {layers
                            .filter((l) => 'load_' + l.layerType === node.type)
                            .map((l) => (
                              <option key={l.id}>{l.name}</option>
                            ))}
                        </select>
                      </div>
                      {!node.params.layer && (
                        <div className="flow-field">
                          <span>或从文件加载</span>
                          <input
                            placeholder="工作区相对路径或完整路径"
                            value={String(node.params.path || '')}
                            onChange={(e) => setParam('path', e.target.value)}
                          />
                        </div>
                      )}
                      {layers
                        .filter((l) => l.name === node.params.layer)
                        .map((l) => (
                          <p key={l.id}>
                            {l.crs} ·{' '}
                            {l.raster ? l.raster.stats.bandCount + ' 个波段' : l.featureCount + ' 个要素'}
                          </p>
                        ))}
                      <p>点「输出」再点下游的「输入」。右键节点可以复制、改接或删除。</p>
                    </>
                  ) : tool ? (
                    <>
                      <details>
                        <summary>工具说明</summary>
                        <p>{tool.desc}</p>
                      </details>
                      {specs.filter((p) => !p.advanced).map(field)}
                      {specs.some((p) => p.advanced) && (
                        <details>
                          <summary>高级参数与环境</summary>
                          {specs.filter((p) => p.advanced).map(field)}
                        </details>
                      )}
                    </>
                  ) : (
                    <p>该节点暂不可用，请检查引擎连接。</p>
                  )}
                </>
              ) : edge ? (
                <>
                  <p>
                    {nodes.find((n) => n.id === edge.source)?.label} →{' '}
                    {nodes.find((n) => n.id === edge.target)?.label} · {labelPort(edge)}
                  </p>
                  <button
                    className="flow-linked"
                    onClick={(e) =>
                      setPopup({ ...anchor(e), mode: 'upstream', id: edge.target, replace: edge.id })
                    }
                  >
                    <Workflow />
                    更换上游
                  </button>
                </>
              ) : (
                <p>
                  选择节点查看输入条件、参数和输出图层。运行前请确认数据源，使用独立验证样本评价分类精度。
                </p>
              )}
              {(node || edge) && (
                <button className="flow-delete" onClick={() => remove(selection)}>
                  <Trash2 />
                  {edge ? '断开连接' : '移除节点'}
                </button>
              )}
            </fieldset>
          </aside>
        )}
      </div>
    </div>
  );
}
