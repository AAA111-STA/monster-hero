import React, { useEffect, useMemo, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  Eraser,
  ListTree,
  Play,
  PlayCircle,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Square,
  Table2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  executeJupyterCellApi,
  executeNotebookCell,
  getJupyterKernelStatusApi,
  getJupyterVariablesApi,
  interruptJupyterKernelApi,
  restartJupyterKernelApi,
  startJupyterKernelApi,
  type JupyterCellOutput,
  type JupyterKernelSpecInfo,
  type JupyterKernelStatus,
} from '../api';
import type { I18nStrings, UiTheme } from '../i18n';
import type { GeoLayer, LocalEnvironments, WorkspaceVariable } from '../types';

interface NbCell {
  id: string;
  cell_type: 'code' | 'markdown';
  language?: 'python' | 'r';
  source: string;
  execution_count: number | null;
  outputs: JupyterCellOutput[];
  elapsedMs?: number;
  lastOk?: boolean;
}

interface NotebookEditorProps {
  t: I18nStrings;
  theme: UiTheme;
  filename: string;
  rawJson: string;
  environments: LocalEnvironments | null;
  enabled: boolean;
  onChangeRaw: (nextJson: string) => void;
  onLayersUpdated: (layers: GeoLayer[]) => void;
  onMapViewHint?: (hint: import('../types').ExecuteResult['mapViewHint']) => void;
  onConsoleLog: (stdout: string, error: string | null, elapsedMs: number) => void;
  onOpenInterpreterPicker: () => void;
  runAllSignal?: number;
}

function parseNotebook(raw: string): { cells: NbCell[]; kernelName?: string; kernelDisplay?: string } {
  try {
    const parsed = JSON.parse(raw);
    const kspec = parsed?.metadata?.kernelspec || {};
    const kernelName = typeof kspec.name === 'string' ? kspec.name : undefined;
    const kernelDisplay = typeof kspec.display_name === 'string' ? kspec.display_name : undefined;

    if (Array.isArray(parsed?.cells) && parsed.cells.length > 0) {
      const cells: NbCell[] = parsed.cells.map((c: Record<string, unknown>, idx: number) => {
        const src = Array.isArray(c.source) ? c.source.join('') : String(c.source ?? '');
        const rawOuts = Array.isArray(c.outputs) ? c.outputs : [];
        const outputs: JupyterCellOutput[] = [];
        for (const o of rawOuts as Array<Record<string, unknown>>) {
          if (o.output_type === 'stream') {
            outputs.push({
              output_type: 'stream',
              name: o.name === 'stderr' ? 'stderr' : 'stdout',
              text: Array.isArray(o.text) ? o.text.join('') : String(o.text ?? ''),
            });
          } else if (o.output_type === 'display_data' || o.output_type === 'execute_result') {
            const data = (o.data || {}) as Record<string, unknown>;
            const mimeData: NonNullable<JupyterCellOutput['data']> = {};
            let imgUrl: string | undefined;
            if (typeof data['image/png'] === 'string') {
              const p = data['image/png'];
              imgUrl = p.startsWith('data:') ? p : `data:image/png;base64,${p}`;
              mimeData['image/png'] = imgUrl;
            }
            if (data['image/svg+xml']) {
              mimeData['image/svg+xml'] = Array.isArray(data['image/svg+xml'])
                ? data['image/svg+xml'].join('')
                : String(data['image/svg+xml']);
            }
            if (data['text/html']) {
              mimeData['text/html'] = Array.isArray(data['text/html'])
                ? data['text/html'].join('')
                : String(data['text/html']);
            }
            if (data['text/plain']) {
              mimeData['text/plain'] = Array.isArray(data['text/plain'])
                ? data['text/plain'].join('')
                : String(data['text/plain']);
            }
            outputs.push({
              output_type: o.output_type,
              execution_count: typeof o.execution_count === 'number' ? o.execution_count : undefined,
              image: imgUrl,
              text: mimeData['text/plain'],
              data: mimeData,
            });
          } else if (o.output_type === 'error') {
            const tb = Array.isArray(o.traceback) ? o.traceback.join('\n') : String(o.traceback || o.evalue || '');
            outputs.push({
              output_type: 'error',
              ename: String(o.ename || 'Error'),
              evalue: String(o.evalue || ''),
              traceback: tb,
            });
          }
        }
        const meta = (c.metadata || {}) as Record<string, unknown>;
        return {
          id: String(c.id || `cell_${idx}_${Date.now()}`),
          cell_type: c.cell_type === 'markdown' ? 'markdown' : 'code',
          language: meta.gis_lang === 'r' ? 'r' : 'python',
          source: src,
          execution_count: typeof c.execution_count === 'number' ? c.execution_count : null,
          outputs,
        };
      });
      return { cells, kernelName, kernelDisplay };
    }
  } catch {
    // fallback below
  }
  return {
    cells: [
      {
        id: `cell_${Date.now()}`,
        cell_type: 'code',
        language: 'python',
        source: '',
        execution_count: null,
        outputs: [],
      },
    ],
  };
}

function serializeNotebook(cells: NbCell[], kernelName: string, kernelDisplay: string): string {
  const nb = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: {
        display_name: kernelDisplay || 'Python 3',
        language: kernelName === 'ir' ? 'R' : 'python',
        name: kernelName || 'python3',
      },
      language_info: { name: kernelName === 'ir' ? 'R' : 'python' },
    },
    cells: cells.map((c) => {
      const lines =
        c.source === ''
          ? []
          : c.source.split('\n').map((ln, idx, arr) => (idx < arr.length - 1 ? `${ln}\n` : ln));
      if (c.cell_type === 'markdown') {
        return { cell_type: 'markdown', id: c.id, metadata: {}, source: lines };
      }
      return {
        cell_type: 'code',
        id: c.id,
        execution_count: c.execution_count,
        metadata: c.language === 'r' ? { gis_lang: 'r' } : {},
        source: lines,
        outputs: c.outputs.map((o) => {
          if (o.output_type === 'display_data' || o.output_type === 'execute_result') {
            const outData: Record<string, unknown> = {};
            if (o.data?.['image/png'] || o.image) {
              const rawImg = o.data?.['image/png'] || o.image || '';
              outData['image/png'] = rawImg.replace(/^data:image\/png;base64,/, '');
            }
            if (o.data?.['image/svg+xml']) outData['image/svg+xml'] = o.data['image/svg+xml'];
            if (o.data?.['text/html']) outData['text/html'] = o.data['text/html'];
            if (o.data?.['text/plain'] || o.text) outData['text/plain'] = o.data?.['text/plain'] || o.text;
            const rec: Record<string, unknown> = { output_type: o.output_type, data: outData, metadata: {} };
            if (o.output_type === 'execute_result') rec.execution_count = o.execution_count ?? c.execution_count;
            return rec;
          }
          if (o.output_type === 'error') {
            return {
              output_type: 'error',
              ename: o.ename || 'Error',
              evalue: o.evalue || '',
              traceback: (o.traceback || o.evalue || '').split('\n'),
            };
          }
          return { output_type: 'stream', name: o.name || 'stdout', text: [o.text || ''] };
        }),
      };
    }),
  };
  return JSON.stringify(nb, null, 2);
}

export const NotebookEditor: React.FC<NotebookEditorProps> = ({
  t,
  theme,
  filename,
  rawJson,
  environments,
  enabled,
  onChangeRaw,
  onLayersUpdated,
  onMapViewHint,
  onConsoleLog,
  onOpenInterpreterPicker,
  runAllSignal,
}) => {
  const initial = useMemo(() => parseNotebook(rawJson), [filename]);
  const [cells, setCells] = useState<NbCell[]>(initial.cells);
  const [activeCellId, setActiveCellId] = useState<string | null>(initial.cells[0]?.id ?? null);
  const [runningCellId, setRunningCellId] = useState<string | null>(null);
  const [editingMdId, setEditingMdId] = useState<string | null>(null);
  const [collapsedOutputs, setCollapsedOutputs] = useState<Record<string, boolean>>({});
  const [showVariables, setShowVariables] = useState(false);
  const [showOutline, setShowOutline] = useState(false);
  const [variables, setVariables] = useState<WorkspaceVariable[]>([]);

  // Real Jupyter Kernel (jupyter_client.KernelManager) + VS Code Quick-Pick Kernel Selector
  const [kernelStatus, setKernelStatus] = useState<JupyterKernelStatus | null>(null);
  const [selectedKernelName, setSelectedKernelName] = useState<string>(initial.kernelName || '');
  const [kernelPickerOpen, setKernelPickerOpen] = useState(false);
  const [kernelFilter, setKernelFilter] = useState('');
  const [kernelSwitching, setKernelSwitching] = useState(false);
  const [kernelError, setKernelError] = useState<string | null>(null);

  const cellsRef = useRef<NbCell[]>(cells);
  cellsRef.current = cells;
  const selectedKernelRef = useRef<string>(selectedKernelName);
  selectedKernelRef.current = selectedKernelName;

  useEffect(() => {
    const parsed = parseNotebook(rawJson);
    setCells(parsed.cells);
    setActiveCellId(parsed.cells[0]?.id ?? null);
    setEditingMdId(null);
    if (parsed.kernelName) setSelectedKernelName(parsed.kernelName);
  }, [filename]);

  // Load real installed Jupyter kernelspecs & live kernel state
  useEffect(() => {
    let mounted = true;
    void getJupyterKernelStatusApi()
      .then((st) => {
        if (!mounted) return;
        setKernelStatus(st);
        if (!selectedKernelRef.current && st.kernelName) {
          setSelectedKernelName(st.kernelName);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const kernelOptions = useMemo(() => {
    const list: Array<{
      value: string;
      label: string;
      detail: string;
      group: 'Jupyter 内核 (kernelspec)' | 'Python / Conda 环境' | 'R 语言内核';
      kernelName?: string;
      pythonPath?: string;
    }> = [];
    const seenPy = new Set<string>();
    const specs: JupyterKernelSpecInfo[] = kernelStatus?.kernels || [];
    for (const k of specs) {
      list.push({
        value: `ks:${k.name}`,
        label: k.displayName,
        detail: k.pythonPath || k.name,
        group: 'Jupyter 内核 (kernelspec)',
        kernelName: k.name,
        pythonPath: k.pythonPath,
      });
      if (k.pythonPath) seenPy.add(k.pythonPath.toLowerCase());
    }
    for (const py of environments?.pythonEnvironments || []) {
      if (seenPy.has(py.path.toLowerCase())) continue;
      list.push({
        value: `py:${py.path}`,
        label: py.displayName,
        detail: py.path,
        group: 'Python / Conda 环境',
        pythonPath: py.path,
      });
    }
    if (environments?.rAvailable && environments.activeRPath) {
      list.push({
        value: 'r:ir',
        label: `R ${environments.rEnvironments[0]?.version || ''}`.trim(),
        detail: environments.activeRPath,
        group: 'R 语言内核',
      });
    }
    return list;
  }, [kernelStatus, environments]);

  const activeKernelOption = useMemo(() => {
    if (!selectedKernelName) return null;
    if (selectedKernelName === 'ir') return kernelOptions.find((o) => o.value === 'r:ir') || null;
    return (
      kernelOptions.find((o) => o.kernelName === selectedKernelName) ||
      kernelOptions.find((o) => o.value === selectedKernelName) ||
      null
    );
  }, [kernelOptions, selectedKernelName]);

  const activeKernelDisplay = activeKernelOption?.label || kernelStatus?.displayName || '';
  const isKernelAlive = Boolean(kernelStatus?.alive) || selectedKernelName === 'ir';

  const commitCells = (next: NbCell[], kName?: string, kDisp?: string) => {
    setCells(next);
    const kn = kName ?? (activeKernelOption?.kernelName || selectedKernelName || 'python3');
    const kd = kDisp ?? (activeKernelDisplay || 'Python 3');
    onChangeRaw(serializeNotebook(next, kn, kd));
  };

  const refreshVars = async () => {
    try {
      const vars = await getJupyterVariablesApi();
      setVariables(vars);
    } catch {}
  };

  const handleSelectKernel = async (opt: (typeof kernelOptions)[number]) => {
    setKernelPickerOpen(false);
    setKernelFilter('');
    setKernelError(null);
    if (opt.value === 'r:ir') {
      setSelectedKernelName('ir');
      commitCells(cellsRef.current, 'ir', opt.label);
      return;
    }
    setKernelSwitching(true);
    try {
      const st = await startJupyterKernelApi({
        kernelName: opt.kernelName,
        pythonPath: opt.pythonPath,
      });
      setKernelStatus(st);
      setSelectedKernelName(st.kernelName || opt.kernelName || opt.value);
      commitCells(cellsRef.current, st.kernelName || opt.kernelName || 'python3', st.displayName || opt.label);
    } catch (err) {
      setKernelError(String(err instanceof Error ? err.message : err));
    } finally {
      setKernelSwitching(false);
    }
  };

  const insertCellAt = (index: number, type: 'code' | 'markdown') => {
    const next: NbCell = {
      id: `cell_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      cell_type: type,
      language: selectedKernelName === 'ir' ? 'r' : 'python',
      source: '',
      execution_count: null,
      outputs: [],
    };
    const arr = [...cellsRef.current];
    arr.splice(index, 0, next);
    commitCells(arr);
    setActiveCellId(next.id);
    if (type === 'markdown') setEditingMdId(next.id);
  };

  const splitCellAtMiddle = (idx: number) => {
    const c = cellsRef.current[idx];
    if (!c) return;
    const lines = c.source.split('\n');
    const cut = Math.max(1, Math.floor(lines.length / 2));
    const topSrc = lines.slice(0, cut).join('\n');
    const botSrc = lines.slice(cut).join('\n');
    const second: NbCell = {
      id: `cell_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      cell_type: c.cell_type,
      language: c.language,
      source: botSrc,
      execution_count: null,
      outputs: [],
    };
    const arr = [...cellsRef.current];
    arr[idx] = { ...c, source: topSrc };
    arr.splice(idx + 1, 0, second);
    commitCells(arr);
    setActiveCellId(second.id);
  };

  const runSingleCell = async (
    cellId: string,
    opts?: { advance?: boolean; currentList?: NbCell[] }
  ): Promise<NbCell[]> => {
    const list = opts?.currentList || cellsRef.current;
    const idx = list.findIndex((c) => c.id === cellId);
    const target = idx >= 0 ? list[idx] : null;
    if (!target) return list;

    if (target.cell_type === 'markdown') {
      setEditingMdId(null);
      if (opts?.advance) {
        if (idx + 1 < list.length) setActiveCellId(list[idx + 1].id);
        else insertCellAt(list.length, 'code');
      }
      return list;
    }

    setActiveCellId(cellId);
    setRunningCellId(cellId);
    setKernelError(null);
    const useR = selectedKernelName === 'ir' || target.language === 'r';

    try {
      let updated: NbCell[];
      if (useR) {
        const res = await executeNotebookCell({
          code: target.source,
          language: 'r',
          rPath: environments?.activeRPath || undefined,
        });
        const outs: JupyterCellOutput[] = [];
        if (res.stdout?.trim()) outs.push({ output_type: 'stream', name: 'stdout', text: res.stdout });
        for (const img of res.images || []) outs.push({ output_type: 'display_data', image: img, data: { 'image/png': img } });
        if (res.error) outs.push({ output_type: 'error', ename: 'RError', evalue: res.error, traceback: res.error });
        const nextCount = (target.execution_count || 0) + 1;
        updated = list.map((c) =>
          c.id === cellId ? { ...c, execution_count: nextCount, outputs: outs, elapsedMs: res.elapsedMs, lastOk: res.ok } : c
        );
        commitCells(updated);
        if (Array.isArray(res.layers)) onLayersUpdated(res.layers);
        onConsoleLog(res.stdout || '', res.error || null, res.elapsedMs);
        if (res.workspace) setVariables(res.workspace);
      } else {
        // Real Jupyter ZMQ ipykernel execution!
        const res = await executeJupyterCellApi({
          code: target.source,
          kernelName: activeKernelOption?.kernelName || selectedKernelName || undefined,
          pythonPath: activeKernelOption?.pythonPath,
        });
        setKernelStatus((prev) =>
          prev
            ? {
                ...prev,
                state: res.state,
                alive: true,
                kernelName: res.kernelName || prev.kernelName,
                displayName: res.displayName || prev.displayName,
                executionCount: res.executionCount ?? prev.executionCount,
              }
            : prev
        );
        if (res.kernelName && !selectedKernelRef.current) setSelectedKernelName(res.kernelName);
        updated = list.map((c) =>
          c.id === cellId
            ? {
                ...c,
                execution_count: res.executionCount,
                outputs: res.outputs || [],
                elapsedMs: res.elapsedMs,
                lastOk: res.ok,
              }
            : c
        );
        commitCells(updated);
        if (Array.isArray(res.layers)) onLayersUpdated(res.layers);
        if (res.mapViewHint) onMapViewHint?.(res.mapViewHint);
        onConsoleLog(res.stdout || '', res.error || null, res.elapsedMs);
        if (showVariables) void refreshVars();
      }

      if (opts?.advance) {
        if (idx + 1 < updated.length) {
          setActiveCellId(updated[idx + 1].id);
        } else {
          const arr = [...updated];
          const nextCell: NbCell = {
            id: `cell_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            cell_type: 'code',
            language: selectedKernelName === 'ir' ? 'r' : 'python',
            source: '',
            execution_count: null,
            outputs: [],
          };
          arr.push(nextCell);
          commitCells(arr);
          setActiveCellId(nextCell.id);
          return arr;
        }
      }
      return updated;
    } catch (err) {
      const errText = String(err instanceof Error ? err.message : err);
      setKernelError(errText);
      const updated = list.map((c) =>
        c.id === cellId
          ? {
              ...c,
              lastOk: false,
              outputs: [{ output_type: 'error' as const, ename: 'KernelError', evalue: errText, traceback: errText }],
            }
          : c
      );
      commitCells(updated);
      return updated;
    } finally {
      setRunningCellId(null);
    }
  };

  const runAllCells = async () => {
    let working = cellsRef.current;
    for (const cell of [...working]) {
      if (cell.cell_type === 'code') {
        working = await runSingleCell(cell.id, { currentList: working });
      }
    }
  };

  const runAboveCells = async (cellIndex: number) => {
    let working = cellsRef.current;
    for (let i = 0; i < cellIndex; i++) {
      if (working[i]?.cell_type === 'code') {
        working = await runSingleCell(working[i].id, { currentList: working });
      }
    }
  };

  const runBelowCells = async (cellIndex: number) => {
    let working = cellsRef.current;
    for (let i = cellIndex; i < working.length; i++) {
      if (working[i]?.cell_type === 'code') {
        working = await runSingleCell(working[i].id, { currentList: working });
      }
    }
  };

  const handleInterruptKernel = async () => {
    try {
      const st = await interruptJupyterKernelApi();
      setKernelStatus(st);
    } catch (err) {
      setKernelError(String(err instanceof Error ? err.message : err));
    }
  };

  const handleRestartKernel = async () => {
    setKernelSwitching(true);
    setKernelError(null);
    try {
      const st = await restartJupyterKernelApi();
      setKernelStatus(st);
      setVariables([]);
      commitCells(cellsRef.current.map((c) => ({ ...c, execution_count: null, elapsedMs: undefined, lastOk: undefined })));
    } catch (err) {
      setKernelError(String(err instanceof Error ? err.message : err));
    } finally {
      setKernelSwitching(false);
    }
  };

  useEffect(() => {
    if (runAllSignal && runAllSignal > 0 && enabled) {
      void runAllCells();
    }
  }, [runAllSignal]);

  const moveCell = (idx: number, dir: -1 | 1) => {
    const swap = idx + dir;
    if (swap < 0 || swap >= cells.length) return;
    const next = [...cells];
    const tmp = next[idx];
    next[idx] = next[swap];
    next[swap] = tmp;
    commitCells(next);
  };

  const renderInlineMd = (text: string) => {
    const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**')) return <strong key={idx}>{part.slice(2, -2)}</strong>;
      if (part.startsWith('`') && part.endsWith('`')) return <code key={idx} className="nb-inline-code">{part.slice(1, -1)}</code>;
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  const outlineItems = useMemo(
    () =>
      cells.map((c, idx) => {
        const firstLine = c.source.split('\n').find((l) => l.trim()) || (c.cell_type === 'markdown' ? 'Markdown' : `Cell ${idx + 1}`);
        return { id: c.id, type: c.cell_type, title: firstLine.replace(/^#+\s*/, '').slice(0, 42) };
      }),
    [cells]
  );

  const filteredKernels = useMemo(() => {
    const q = kernelFilter.trim().toLowerCase();
    if (!q) return kernelOptions;
    return kernelOptions.filter(
      (k) => k.label.toLowerCase().includes(q) || k.detail.toLowerCase().includes(q) || k.group.toLowerCase().includes(q)
    );
  }, [kernelOptions, kernelFilter]);

  if (!enabled) {
    return (
      <div className="empty-state" style={{ padding: 28 }}>
        {t.pluginDisabledNotice}
      </div>
    );
  }

  return (
    <div className="vsc-nb-shell" onClick={() => kernelPickerOpen && setKernelPickerOpen(false)}>
      {/* 1:1 Authentic VS Code Single-Row Notebook Toolbar */}
      <div className="vsc-nb-toolbar">
        <div className="vsc-nb-tb-left">
          <button className="vsc-nb-tb-btn" onClick={() => insertCellAt(cells.length, 'code')}>
            <Plus size={13} />
            <span>代码</span>
          </button>
          <button className="vsc-nb-tb-btn" onClick={() => insertCellAt(cells.length, 'markdown')}>
            <Plus size={13} />
            <span>Markdown</span>
          </button>
          <span className="vsc-nb-tb-sep" />
          <button
            className="vsc-nb-tb-btn"
            disabled={runningCellId !== null || kernelSwitching}
            onClick={() => void runAllCells()}
          >
            <PlayCircle size={13} />
            <span>全部运行</span>
          </button>
          {runningCellId !== null ? (
            <button className="vsc-nb-tb-btn warn" onClick={() => void handleInterruptKernel()} title="中断内核执行">
              <Square size={11} />
              <span>中断</span>
            </button>
          ) : (
            <button
              className="vsc-nb-tb-btn"
              disabled={kernelSwitching}
              onClick={() => void handleRestartKernel()}
              title="重启 Jupyter 内核"
            >
              <RotateCcw size={12} />
              <span>重启</span>
            </button>
          )}
          <button
            className="vsc-nb-tb-btn"
            onClick={() =>
              commitCells(cells.map((c) => ({ ...c, outputs: [], execution_count: null, elapsedMs: undefined, lastOk: undefined })))
            }
          >
            <Eraser size={12} />
            <span>清除所有输出</span>
          </button>
          <span className="vsc-nb-tb-sep" />
          <button
            className={`vsc-nb-tb-btn ${showVariables ? 'active' : ''}`}
            onClick={() => {
              setShowVariables((v) => !v);
              void refreshVars();
            }}
          >
            <Table2 size={12} />
            <span>变量</span>
          </button>
          <button className={`vsc-nb-tb-btn ${showOutline ? 'active' : ''}`} onClick={() => setShowOutline((v) => !v)}>
            <ListTree size={12} />
            <span>大纲</span>
          </button>
        </div>

        {/* Exact VS Code Top-Right `选择内核` / Active Real Jupyter Kernel Picker */}
        <div className="vsc-nb-kernel-anchor" onClick={(e) => e.stopPropagation()}>
          <button
            className={`vsc-nb-kernel-btn ${kernelPickerOpen ? 'open' : ''}`}
            onClick={() => {
              setKernelPickerOpen((v) => !v);
              void getJupyterKernelStatusApi().then((st) => setKernelStatus(st)).catch(() => {});
            }}
            title="选择真实 Jupyter 内核（ipykernel / Conda / GDAL / GEE / R）"
          >
            <Cpu size={13} />
            <span>
              {kernelSwitching
                ? '正在连接内核...'
                : activeKernelDisplay
                ? activeKernelDisplay
                : '选择内核'}
            </span>
            {activeKernelDisplay && (
              <span
                className={`vsc-kernel-dot ${runningCellId ? 'busy' : isKernelAlive ? 'ready' : 'idle'}`}
              />
            )}
          </button>

          {/* Authentic VS Code Command-Palette Style Kernel Quick-Pick */}
          {kernelPickerOpen && (
            <div className="vsc-kernel-quickpick">
              <div className="vsc-qp-search">
                <Search size={12} color="var(--text-muted)" />
                <input
                  autoFocus
                  placeholder="搜索本机 Jupyter 内核 / Conda / Python 环境..."
                  value={kernelFilter}
                  onChange={(e) => setKernelFilter(e.target.value)}
                />
                <button className="icon-btn" onClick={() => setKernelPickerOpen(false)}>
                  <X size={12} />
                </button>
              </div>
              <div className="vsc-qp-list">
                {(['Jupyter 内核 (kernelspec)', 'Python / Conda 环境', 'R 语言内核'] as const).map((grp) => {
                  const items = filteredKernels.filter((k) => k.group === grp);
                  if (items.length === 0) return null;
                  return (
                    <div key={grp} className="vsc-qp-group">
                      <div className="vsc-qp-group-title">{grp}</div>
                      {items.map((opt) => {
                        const isSel = activeKernelOption?.value === opt.value;
                        return (
                          <button
                            key={opt.value}
                            className={`vsc-qp-item ${isSel ? 'selected' : ''}`}
                            onClick={() => void handleSelectKernel(opt)}
                          >
                            <div className="vsc-qp-item-main">
                              <span className="vsc-qp-item-name">{opt.label}</span>
                              {isSel && <Check size={12} color="#38BDF8" />}
                            </div>
                            <span className="vsc-qp-item-path">{opt.detail}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
                {filteredKernels.length === 0 && (
                  <div className="vsc-qp-empty">未匹配到内核</div>
                )}
              </div>
              <div className="vsc-qp-foot">
                <button
                  onClick={() => {
                    setKernelPickerOpen(false);
                    onOpenInterpreterPicker();
                  }}
                >
                  管理全部本机解释器与环境...
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {kernelError && (
        <div className="jp-kernel-error-bar">
          <span>{kernelError}</span>
          <button onClick={() => setKernelError(null)}>×</button>
        </div>
      )}

      {/* Collapsible Live Kernel Variables Drawer */}
      {showVariables && (
        <div className="vscode-var-drawer">
          <div className="vscode-var-header">
            <span>{activeKernelDisplay || 'Jupyter 内核'} · 变量 ({variables.length})</span>
            <button className="vscode-nb-btn" onClick={() => void refreshVars()}>
              <RotateCcw size={10} />
            </button>
          </div>
          {variables.length === 0 ? (
            <div className="vscode-var-empty">{t.nbVariablesEmpty}</div>
          ) : (
            <table className="vscode-var-table">
              <thead>
                <tr>
                  <th>{t.nbColName}</th>
                  <th>{t.nbColType}</th>
                  <th>{t.nbColSize}</th>
                  <th>{t.nbColValue}</th>
                </tr>
              </thead>
              <tbody>
                {variables.map((v) => (
                  <tr key={v.name}>
                    <td className="var-name">{v.name}</td>
                    <td className="var-type">{v.type}</td>
                    <td className="var-size">{v.size || '—'}</td>
                    <td className="var-prev">{v.preview}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Main VS Code Notebook Workspace (+ Optional Outline) */}
      <div className="vscode-nb-workspace">
        {showOutline && (
          <div className="vscode-nb-outline">
            <div className="vscode-outline-title">大纲</div>
            {outlineItems.map((it) => (
              <button
                key={it.id}
                className={`vscode-outline-item ${activeCellId === it.id ? 'active' : ''}`}
                onClick={() => {
                  setActiveCellId(it.id);
                  document.getElementById(`nbcell-${it.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }}
              >
                <span className={`outline-dot ${it.type}`} />
                <span>{it.title}</span>
              </button>
            ))}
          </div>
        )}

        <div className="vsc-nb-cells-scroll">
          {cells.map((cell, idx) => {
            const isActive = activeCellId === cell.id;
            const isRunning = runningCellId === cell.id;
            const lineCount = Math.max(1, cell.source.split('\n').length);
            const editorHeight = Math.min(420, Math.max(32, lineCount * 19 + 14));
            const isOutCollapsed = Boolean(collapsedOutputs[cell.id]);

            return (
              <React.Fragment key={cell.id}>
                {/* VS Code Hover Inserter Line */}
                <div className="vsc-cell-inserter">
                  <div className="vsc-inserter-line" />
                  <div className="vsc-inserter-btns">
                    <button onClick={() => insertCellAt(idx, 'code')}>+ 代码</button>
                    <button onClick={() => insertCellAt(idx, 'markdown')}>+ Markdown</button>
                  </div>
                </div>

                {/* Exact VS Code Cell Row */}
                <div
                  id={`nbcell-${cell.id}`}
                  className={`vsc-cell ${cell.cell_type} ${isActive ? 'focused' : ''} ${isRunning ? 'running' : ''}`}
                  onClick={() => setActiveCellId(cell.id)}
                >
                  {/* Signature VS Code Far-Left 3px Blue Active Bar */}
                  <div className="vsc-cell-accent" />

                  {/* Exact VS Code Left Play Gutter (▷ + subtle [n] only when run) */}
                  <div className="vsc-cell-gutter">
                    {cell.cell_type === 'code' ? (
                      <>
                        <button
                          className="vsc-play-btn"
                          disabled={runningCellId !== null || kernelSwitching}
                          title="执行单元格 (Shift+Enter)"
                          onClick={(e) => {
                            e.stopPropagation();
                            void runSingleCell(cell.id, { advance: false });
                          }}
                        >
                          <Play size={13} strokeWidth={1.8} />
                        </button>
                        {(isRunning || cell.execution_count !== null) && (
                          <span className="vsc-exec-idx">[{isRunning ? '*' : cell.execution_count}]</span>
                        )}
                      </>
                    ) : (
                      <span className="vsc-exec-idx">MD</span>
                    )}
                  </div>

                  {/* Cell Main Box + Floating Top-Right Pill Toolbar (EXACT VS Code screenshot!) */}
                  <div className="vsc-cell-main">
                    <div className="vsc-cell-float-pill">
                      {cell.cell_type === 'code' && (
                        <>
                          <button
                            title="执行上方单元格"
                            onClick={(e) => {
                              e.stopPropagation();
                              void runAboveCells(idx);
                            }}
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            title="执行此单元格及下方单元格"
                            onClick={(e) => {
                              e.stopPropagation();
                              void runBelowCells(idx);
                            }}
                          >
                            <ArrowDown size={12} />
                          </button>
                          <button
                            title="拆分单元格"
                            onClick={(e) => {
                              e.stopPropagation();
                              splitCellAtMiddle(idx);
                            }}
                          >
                            <Scissors size={12} />
                          </button>
                        </>
                      )}
                      {idx > 0 && (
                        <button
                          title="上移单元格"
                          onClick={(e) => {
                            e.stopPropagation();
                            moveCell(idx, -1);
                          }}
                        >
                          <ChevronDown size={12} style={{ transform: 'rotate(180deg)' }} />
                        </button>
                      )}
                      {idx < cells.length - 1 && (
                        <button
                          title="下移单元格"
                          onClick={(e) => {
                            e.stopPropagation();
                            moveCell(idx, 1);
                          }}
                        >
                          <ChevronDown size={12} />
                        </button>
                      )}
                      {cell.outputs.length > 0 && (
                        <button
                          title="清除单元格输出"
                          onClick={(e) => {
                            e.stopPropagation();
                            commitCells(cells.map((c) => (c.id === cell.id ? { ...c, outputs: [] } : c)));
                          }}
                        >
                          <Eraser size={12} />
                        </button>
                      )}
                      <button
                        className="danger"
                        title="删除单元格"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (cells.length > 1) {
                            const next = cells.filter((c) => c.id !== cell.id);
                            commitCells(next);
                            if (activeCellId === cell.id) setActiveCellId(next[Math.min(idx, next.length - 1)]?.id ?? null);
                          } else {
                            commitCells([{ ...cell, source: '', outputs: [], execution_count: null }]);
                          }
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>

                    {cell.cell_type === 'markdown' ? (
                      editingMdId === cell.id ? (
                        <div className="vsc-code-box">
                          <textarea
                            autoFocus
                            className="jp-md-textarea"
                            style={{ border: 'none', background: 'transparent' }}
                            rows={Math.min(14, Math.max(2, lineCount + 1))}
                            value={cell.source}
                            placeholder="输入 Markdown，按 Shift+Enter 渲染..."
                            onChange={(e) =>
                              commitCells(cells.map((c) => (c.id === cell.id ? { ...c, source: e.target.value } : c)))
                            }
                            onBlur={() => setEditingMdId(null)}
                            onKeyDown={(e) => {
                              if (e.shiftKey && e.key === 'Enter') {
                                e.preventDefault();
                                setEditingMdId(null);
                              }
                            }}
                          />
                          <div className="vsc-cell-status-row">
                            <span />
                            <span className="vsc-lang-tag">Markdown</span>
                          </div>
                        </div>
                      ) : (
                        <div
                          className="jp-md-rendered"
                          onDoubleClick={() => setEditingMdId(cell.id)}
                          title="双击编辑 Markdown"
                        >
                          {cell.source.trim() === '' ? (
                            <span className="jp-md-placeholder">双击输入 Markdown...</span>
                          ) : (
                            cell.source.split('\n').map((ln, i) => {
                              if (ln.startsWith('# ')) return <h1 key={i}>{renderInlineMd(ln.slice(2))}</h1>;
                              if (ln.startsWith('## ')) return <h2 key={i}>{renderInlineMd(ln.slice(3))}</h2>;
                              if (ln.startsWith('### ')) return <h3 key={i}>{renderInlineMd(ln.slice(4))}</h3>;
                              return <p key={i}>{ln ? renderInlineMd(ln) : '\u00A0'}</p>;
                            })
                          )}
                        </div>
                      )
                    ) : (
                      <div className="vsc-code-box">
                        <Editor
                          height={editorHeight}
                          language={selectedKernelName === 'ir' || cell.language === 'r' ? 'r' : 'python'}
                          theme={theme === 'light' ? 'gis-studio-light' : 'gis-studio-dark'}
                          value={cell.source}
                          onChange={(v) =>
                            commitCells(cells.map((c) => (c.id === cell.id ? { ...c, source: v ?? '' } : c)))
                          }
                          onMount={(ed, m) => {
                            ed.onDidFocusEditorWidget(() => setActiveCellId(cell.id));
                            ed.addCommand(m.KeyMod.Shift | m.KeyCode.Enter, () => {
                              void runSingleCell(cell.id, { advance: true });
                            });
                            ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => {
                              void runSingleCell(cell.id, { advance: false });
                            });
                          }}
                          options={{
                            fontFamily: "'JetBrains Mono', 'Cascadia Code', 'Consolas', monospace",
                            fontSize: 12.5,
                            lineHeight: 19,
                            minimap: { enabled: false },
                            scrollBeyondLastLine: false,
                            scrollbar: { vertical: 'hidden', handleMouseWheel: false },
                            overviewRulerLanes: 0,
                            lineNumbers: 'off',
                            glyphMargin: false,
                            folding: false,
                            renderLineHighlight: 'line',
                            padding: { top: 8, bottom: 2 },
                            automaticLayout: true,
                          }}
                        />
                        {/* Exact VS Code Bottom-Right Language Indicator (`Python` / `R`) + Left Execution Time */}
                        <div className="vsc-cell-status-row">
                          <div>
                            {cell.elapsedMs !== undefined && (
                              <span className={`vsc-cell-timing ${cell.lastOk === false ? 'err' : 'ok'}`}>
                                {cell.lastOk === false ? <XCircle size={11} /> : <Check size={11} />}
                                <span>{(cell.elapsedMs / 1000).toFixed(1)}s</span>
                              </span>
                            )}
                          </div>
                          <button
                            className="vsc-lang-tag"
                            title="切换此单元格语言 (Python / R)"
                            onClick={(e) => {
                              e.stopPropagation();
                              commitCells(
                                cells.map((c) =>
                                  c.id === cell.id ? { ...c, language: c.language === 'r' ? 'python' : 'r' } : c
                                )
                              );
                            }}
                          >
                            {selectedKernelName === 'ir' || cell.language === 'r' ? 'R' : 'Python'}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Rich Real Jupyter Output Block (HTML DataFrame / SVG / PNG / Stream / Error) */}
                    {cell.outputs.length > 0 && (
                      <div className="vsc-cell-output">
                        <button
                          className="vsc-out-collapse"
                          title={isOutCollapsed ? '展开输出' : '折叠输出'}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCollapsedOutputs((p) => ({ ...p, [cell.id]: !p[cell.id] }));
                          }}
                        >
                          {isOutCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                        </button>
                        {!isOutCollapsed ? (
                          <div className="vsc-out-body">
                            {cell.outputs.map((out, oIdx) => {
                              if (out.output_type === 'error') {
                                return (
                                  <pre key={oIdx} className="jp-output-error">
                                    {out.traceback || `${out.ename}: ${out.evalue}`}
                                  </pre>
                                );
                              }
                              if (out.output_type === 'stream') {
                                return (
                                  <pre key={oIdx} className={`jp-output-stream ${out.name === 'stderr' ? 'stderr' : 'stdout'}`}>
                                    {out.text}
                                  </pre>
                                );
                              }
                              if (out.data?.['image/png'] || out.image) {
                                return (
                                  <div key={oIdx} className="nb-output-img-wrap">
                                    <img
                                      src={out.data?.['image/png'] || out.image}
                                      alt="Jupyter output"
                                      className="nb-output-img"
                                    />
                                    <a
                                      href={out.data?.['image/png'] || out.image}
                                      download={`notebook-cell-${idx + 1}-${oIdx + 1}.png`}
                                      className="nb-img-dl"
                                    >
                                      <Download size={11} /> PNG
                                    </a>
                                  </div>
                                );
                              }
                              if (out.data?.['image/svg+xml']) {
                                return (
                                  <div
                                    key={oIdx}
                                    className="jp-svg-output"
                                    dangerouslySetInnerHTML={{ __html: out.data['image/svg+xml'] }}
                                  />
                                );
                              }
                              if (out.data?.['text/html']) {
                                return (
                                  <div
                                    key={oIdx}
                                    className="jp-html-output"
                                    dangerouslySetInnerHTML={{ __html: out.data['text/html'] }}
                                  />
                                );
                              }
                              return (
                                <pre key={oIdx} className="jp-output-plain">
                                  {out.data?.['text/plain'] || out.text || ''}
                                </pre>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="jp-output-collapsed-hint">已折叠 {cell.outputs.length} 条输出</div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </React.Fragment>
            );
          })}

          {/* Final Hover/Bottom Inserter */}
          <div className="vsc-cell-inserter always">
            <div className="vsc-inserter-line" />
            <div className="vsc-inserter-btns">
              <button onClick={() => insertCellAt(cells.length, 'code')}>+ 代码</button>
              <button onClick={() => insertCellAt(cells.length, 'markdown')}>+ Markdown</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
