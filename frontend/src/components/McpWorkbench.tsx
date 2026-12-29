import { BlenderActions } from './BlenderShelf';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { nativeMcp, subscribeBridge, loadSpatialFilePath, mcpLayers } from '../api';
import type { NativeMcpItem, GeoLayer, ExecuteResult } from '../types';
import './mcpWorkbench.css';

type Field = {
  type?: string;
  enum?: string[];
  description?: string;
  default?: unknown;
  oneOf?: Field[];
  anyOf?: Field[];
};
type Tool = {
  name: string;
  description?: string;
  inputSchema: { properties?: Record<string, Field>; required?: string[] };
};
type Row = {
  uid: string;
  workspace: string;
  at: number;
  id: string;
  name: string;
  text: string;
  failed: boolean;
  files: string[];
  sync: boolean;
  pending?: boolean;
  jobId?: string;
  loadedFiles?: string[];
  importWarning?: string;
  mapViewHint?: ExecuteResult['mapViewHint'];
};
const examples: Record<string, Record<string, unknown>> = {
  gis_begin_task: { title: '读取当前地图', application: 'arcgis_pro' },
  gis_export_layout: { output_path: '{{output}}/layout.pdf' },
  gis_buffer_selected: { output_path: '{{output}}/buffer.shp' },
  gee_run_code: {
    code: "from geoai_rs_ext import initialize_gee\nee = initialize_gee()\nMap.setCenter(116.4, 39.9, 10)\nMap.addLayer(ee.Image('USGS/SRTMGL1_003'), {'min': 0, 'max': 1200}, 'SRTM DEM')",
  },
  gee_search_datasets: { query: 'sentinel' },
  gee_inspect_asset: { assetId: 'USGS/SRTMGL1_003' },
  gee_export_geotiff: { layerName: 'SRTM DEM', bounds: [116.39, 39.89, 116.41, 39.91], scale: 90 },
  blender_create_rs_scene: { sceneType: 'sar_geometry', outputPng: '{{output}}/render.png' },
  export: { target: 'artboard:0', format: 'svg', output_path: '{{output}}/artwork.svg' },
  run_code: {
    code: "import ee\nMap.addLayer(ee.Image('USGS/SRTMGL1_003'), {'min': 0, 'max': 1200}, 'SRTM DEM')",
  },
  export_pdf: { output_path: '{{output}}/illustrator.pdf' },
  arcpro_run_arcpy: { code: "import arcpy\nprint(arcpy.GetInstallInfo()['Version'])" },
};
function format(v: unknown) {
  return typeof v === 'string' ? v : (JSON.stringify(v) ?? '');
}
const eventName = 'studio-mcp-row';
export function McpReceiver({
  workspace,
  onLayers,
  notice,
}: {
  workspace: string;
  onLayers: (layers: GeoLayer[], hint: Row['mapViewHint'], keepView: boolean) => void;
  notice: (msg: string) => void;
}) {
  const handlers = React.useRef({ onLayers, notice });
  handlers.current = { onLayers, notice };
  useEffect(() => {
    if (!workspace) return;
    let live = true,
      request = 0;
    const stream = subscribeBridge();
    const seen = new Set<string>();
    const sync = async (row: Row) => {
      if (row.workspace !== workspace || !live || seen.has(row.uid)) return;
      seen.add(row.uid);
      window.dispatchEvent(new CustomEvent(eventName, { detail: row }));
      if (row.sync && !row.failed) {
        const sequence = ++request;
        try {
          const res = await mcpLayers();
          if (live && request === sequence) handlers.current.onLayers(res.layers, row.mapViewHint, row.id === 'gis-dual');
        } catch (e) {
          if (live) handlers.current.notice('图层同步失败 ' + String(e));
        }
      }
      handlers.current.notice(
        row.name + (row.failed ? ' 执行失败，详情见商城 MCP 结果'
          : row.pending ? ' 桌面端尚未完成，请查看作业状态'
          : row.importWarning ? ' 图层同步失败，详情见商城 MCP 结果'
          : row.sync ? ' 已返回图层' : ' 已返回，见商城 MCP 结果'),
      );
    };
    stream.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.event === 'studio_mcp_result') void sync(msg.row);
      } catch {}
    };
    const local = (e: Event) => void sync((e as CustomEvent<Row>).detail);
    window.addEventListener('studio-mcp-complete', local);
    return () => {
      live = false;
      stream.close();
      window.removeEventListener('studio-mcp-complete', local);
    };
  }, [workspace]);
  return null;
}
function Result({
  row,
  onMap,
  expanded = false,
}: {
  row: Row;
  expanded?: boolean;
  onMap: (l: GeoLayer) => void;
}) {
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ url: string; pdf: boolean; name: string } | null>(null);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  async function open(i: number) {
    try {
      const p = await nativeMcp<{ base64: string; type: string; name: string }>({
        method: 'preview',
        uid: row.uid,
        index: i,
      });
      const bytes = Uint8Array.from(atob(p.base64), (c) => c.charCodeAt(0));
      setPreview({
        url: URL.createObjectURL(new Blob([bytes], { type: p.type })),
        name: p.name,
        pdf: p.type === 'application/pdf',
      });
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <details className="mcp-result" open={expanded || row.failed || row.pending || row.files.length > 0}>
      <summary title={row.id}>
        {new Date(row.at).toLocaleTimeString()} · {row.name}{' '}
        <b>{row.failed ? '失败' : row.pending ? '等待桌面端' : row.importWarning ? '需检查图层' : row.sync ? '已返回图层' : '已返回'}</b>
      </summary>
      {row.pending && <div role="status">{row.jobId
        ? '请用 gis_get_job 查询作业 ' + row.jobId + '，无需重复提交。'
        : '桌面端正在启动，稍后请重新连接。'}</div>}
      {row.importWarning && <div role="alert">{row.importWarning}</div>}
      {row.failed && row.id === 'gis-dual' && row.text.includes('The project has no map') &&
        <div role="alert">请先打开工程，或用 gis_create_project 创建工程，再用 gis_create_map 创建地图。</div>}
      {row.failed && row.id === 'gis-dual' && row.text.includes('The input selection is empty') &&
        <div role="alert">当前图层没有选中要素。请先在桌面端选择要素，或运行 gis_select_features，再创建缓冲区。</div>}
      {row.files.map((f, i) => (
        <React.Fragment key={f}><div className="mcp-file">
          <span title={f}>{f.split(/[\\/]/).pop()}</span>
          {/\.(png|jpe?g|svg|webp|pdf)$/i.test(f) && <button onClick={() => void open(i)}>预览</button>}
          {/\.(geojson|shp|gpkg|tiff?|csv)$/i.test(f) && !(row.loadedFiles?.includes(f) ?? row.sync) && (
            <button
              onClick={() =>
                loadSpatialFilePath(f)
                  .then((r) => onMap(r.layer))
                  .catch((e) => setError(String(e)))
              }
            >
              加入地图
            </button>
          )}
          <button onClick={() => navigator.clipboard.writeText(f).catch((e) => setError(String(e)))}>
            复制路径
          </button>
        </div>
          {(row.id==='blender-mcp'||row.id==='mcp-for-blender')&&<BlenderActions row={row} index={i}/>}
        </React.Fragment>
      ))}
      <pre>{row.text}</pre>
      {error && <div role="alert">{error}</div>}
      {preview &&
        createPortal(
          <div className="studio-mcp-preview" role="dialog" aria-label="结果预览">
            <div>
              <strong>{preview.name}</strong>
              <a href={preview.url} download={preview.name}>
                下载
              </a>
              <button onClick={() => setPreview(null)}>关闭</button>
            </div>
            {preview.pdf ? (
              <iframe src={preview.url} title={preview.name} />
            ) : (
              <img src={preview.url} alt={preview.name} />
            )}
          </div>,
          document.body,
        )}
    </details>
  );
}
export function McpHistory({ onMap }: { onMap: (l: GeoLayer) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    let alive = true;
    const add = (items: Row[]) =>
      setRows((old) =>
        Array.from(new Map([...items, ...old].map((r) => [r.uid, r])).values())
          .sort((a, b) => b.at - a.at)
          .slice(0, 20),
      );
    void nativeMcp<{ rows: Row[] }>({ method: 'history' })
      .then((r) => {
        if (alive) add(r.rows);
      })
      .catch(() => {});
    const receive = (e: Event) => add([(e as CustomEvent<Row>).detail]);
    window.addEventListener(eventName, receive);
    return () => {
      alive = false;
      window.removeEventListener(eventName, receive);
    };
  }, []);
  if (!rows.length) return null;
  return (
    <section className="mcp-history">
      <strong>当前工程 · 最近返回</strong>
      {rows.map((row) => (
        <Result key={row.uid} row={row} onMap={onMap} />
      ))}
    </section>
  );
}
export function McpWorkbench({ item, onMap }: { item: NativeMcpItem; onMap: (l: GeoLayer) => void }) {
  const context = React.useRef<Record<string, string>>({});
  const idFields = ['task_id', 'job_id', 'session_id', ...(item.id === 'gis-dual' ? ['layer_id'] : [])];
  const [tools, setTools] = useState<Tool[]>([]),
    [tool, setTool] = useState<Tool>(),
    [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [last, setLast] = useState<Row>();
  const [raw, setRaw] = useState<string | null>(null);
  function select(t: Tool) {
    setTool(t);
    setRaw(null);
    setMessage('');
    const init: Record<string, string> = {};
    for (const [k, v] of Object.entries(t.inputSchema.properties || {})) {
      const value = examples[t.name]?.[k] ?? v.default;
      if (value != null) init[k] = format(value);
      if (idFields.includes(k) && context.current[k] && !(item.id === 'gis-dual' && k === 'session_id'))
        init[k] = context.current[k];
    }
    setValues(init);
  }
  async function connect() {
    if (tools.length) {
      setTools([]);
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const r = await nativeMcp<{ tools: Tool[] }>({ id: item.id, method: 'probe' });
      const first =
        r.tools.find((t) =>
          [
            'gis_list_sessions',
            'env_info',
            'blender_status',
            'gee_env_info',
            'get_document_info',
            'arcpro_status',
          ].includes(t.name),
        ) || r.tools[0];
      setTools(r.tools);
      select(first);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  const fields = tool?.inputSchema.properties || {};
  function parse() {
    if (raw !== null) return JSON.parse(raw);
    const obj: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      if (value === '') continue;
      const spec = fields[key];
      const types = (spec?.oneOf || spec?.anyOf || [spec])
        .map((f) => f?.type)
        .filter((k) => k && k !== 'null');
      const kind = types.includes('string') && !/^\s*[{[]/.test(value) ? 'string' : types[0];
      obj[key] = ['number', 'integer', 'array', 'object', 'boolean'].includes(kind || '')
        ? JSON.parse(value)
        : value;
    }
    return obj;
  }
  async function run() {
    if (!tool) return;
    setBusy(true);
    setMessage('');
    setLast(undefined);
    try {
      const args = parse();
      for (const key of tool.inputSchema.required || [])
        if (args?.[key] == null || args[key] === '') throw new Error('请填写 ' + key);
      const row = await nativeMcp<Row>({ id: item.id, method: 'call', name: tool.name, args });
      setLast(row);
      window.dispatchEvent(new CustomEvent('studio-mcp-complete', { detail: row }));
      try {
        if (row.failed) return;
        const data = JSON.parse(row.text);
        if (item.id === 'gis-dual' && tool.name === 'gis_end_task') {
          context.current = {};
          setValues({});
          return;
        }
        if (item.id === 'gis-dual' && ['gis_begin_task', 'gis_select_session'].includes(tool.name)) {
          context.current = {};
          if (data.state === 'active' && data.id) data.task_id = data.id;
        }
        if (item.id === 'gis-dual') {
          if (['gis_open_project', 'gis_create_project', 'gis_create_map'].includes(tool.name))
            delete context.current.layer_id;
          if (data.result?.layer_id) data.layer_id = data.result.layer_id;
          if (row.jobId) data.job_id = row.jobId;
        }
        for (const key of idFields) {
          const value = data[key] ?? args[key];
          if (typeof value === 'string' && value) context.current[key] = value;
        }
        setValues((v) => ({
          ...v,
          ...Object.fromEntries(
            idFields.filter((k) => typeof data[k] === 'string' && fields[k]
              && !(item.id === 'gis-dual' && k === 'session_id')).map((k) => [k, data[k]]),
          ),
        }));
      } catch {}
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mcp-workbench">
      <button type="button" onClick={connect} disabled={busy || !item.installedLocally}>
        {busy ? (item.id === 'gis-dual' ? '后台连接或处理中…' : '等待 MCP 返回…') : tools.length ? '收起工具' : '检测连接 · 查看工具'}
      </button>
      {!!tools.length && tool && (
        <fieldset disabled={busy}>
          <small>已连接 · {tools.length} 个工具{item.id === 'gis-dual' && ' · 后台运行'}</small>
          <select
            aria-label="选择 MCP 工具"
            value={tool.name}
            onChange={(e) => select(tools.find((t) => t.name === e.target.value)!)}
          >
            {tools.map((t) => (
              <option value={t.name} key={t.name}>
                {t.name}
              </option>
            ))}
          </select>
          <details>
            <summary>工具说明</summary>
            {tool.description}
          </details>
          {raw === null ? (
            Object.entries(fields).map(([k, v]) => {
              const opts =
                v.enum ||
                v.anyOf?.find((f) => f.enum)?.enum ||
                (v.type === 'boolean' ? ['true', 'false'] : null);
              const props = {
                'aria-label': k,
                value: values[k] ?? '',
                onChange: (
                  e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
                ) => {
                  const value = e.target.value;
                  setValues((old) => ({
                    ...old,
                    ...(item.id === 'gis-dual' && k === 'application' ? { session_id: '' } : {}),
                    [k]: value,
                  }));
                },
              };
              return (
                <label key={k} title={v.description}>
                  {k}
                  {tool.inputSchema.required?.includes(k) ? ' *' : ''}
                  {opts ? (
                    <select {...props}>
                      <option value="">请选择</option>
                      {opts.map((o) => (
                        <option key={String(o)}>{String(o)}</option>
                      ))}
                    </select>
                  ) : /code|script/i.test(k) || ['array', 'object'].includes(v.type || '') ? (
                    <textarea
                      {...props}
                      rows={/code|script/i.test(k) ? 7 : 2}
                      placeholder={v.description || v.type}
                    />
                  ) : (
                    <input {...props} placeholder={v.description || v.type} />
                  )}
                </label>
              );
            })
          ) : (
            <textarea aria-label="JSON 参数" rows={8} value={raw} onChange={(e) => setRaw(e.target.value)} />
          )}
          <small>输出路径可用 {'{{output}}'} 指向当前工程的独立结果目录。请核对脚本和目标文件后运行。</small>
          <div>
            <button
              onClick={() => {
                try {
                  if (raw === null) setRaw(JSON.stringify(parse(), null, 2));
                  else {
                    setValues(Object.fromEntries(Object.entries(parse()).map(([k, v]) => [k, format(v)])));
                    setRaw(null);
                  }
                } catch (e) {
                  setMessage(String(e));
                }
              }}
            >
              {raw === null ? 'JSON' : '表单'}
            </button>
            <button className="run-native-tool" disabled={!item.enabled || busy} onClick={run}>
              {item.enabled ? '运行并返回' : '请先启用'}
            </button>
          </div>
        </fieldset>
      )}
      {last && <Result key={last.uid} row={last} onMap={onMap} expanded />}
      {message && <div role="alert">{message}</div>}
    </div>
  );
}
