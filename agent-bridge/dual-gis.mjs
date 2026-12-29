import { setTimeout as sleep } from 'node:timers/promises';

const running = job => ['queued', 'running'].includes(job?.status);
const failed = job => ['failed', 'session_unavailable', 'cancelled', 'canceled'].includes(job?.status);
const startup = ['gis_begin_task', 'gis_select_session', 'gis_open_application'];

const launch = ['gis_begin_task', 'gis_open_application'];

// The upstream connector defaults to bringing a desktop window to the front.
// Publish the Studio policy consistently to forms and to the agent relay.
export function studioGisInfo(info) {
  return {
    ...info,
    instructions: '在 GIS Studio 中，ArcGIS Pro 和 ArcMap 使用后台模式。每个新任务先用 gis_begin_task 绑定目标，后续沿用 task_id，通过 gis_select_session 切换应用。多个实例时指定 session_id。先读取 gis_get_context，再按原生图层 ID 操作。通用处理先查询工具及参数。若作业仍在运行，通过 gis_get_job 查询，勿重复提交。完成后用 gis_end_task 结束。',
    tools: info.tools.map(tool => {
      if (!launch.includes(tool.name)) return tool;
      const schema = tool.inputSchema;
      const { execution_mode, ...properties } = schema.properties;
      return {
        ...tool,
        description: tool.name === 'gis_begin_task'
          ? '创建后台任务，绑定 ArcMap 或 ArcGIS Pro。多个实例时指定 session_id。'
          : '后台启动目标 GIS。已有实例保留当前工程，project_path 仅用于启动新实例。',
        inputSchema: { ...schema, properties, required: (schema.required || []).filter(k => k !== 'execution_mode') },
      };
    }),
  };
}

function dataOf(reply) {
  if (reply.structuredContent) return reply.structuredContent;
  try { return JSON.parse(reply.content?.[0]?.text); } catch { return null; }
}

// Cold starts can take longer than the native connector's 2 s handshake.
// Retry the binding only once the chosen application advertises a live session.
export async function callDualGis(session, name, args, { wait = sleep, budget = 120000 } = {}) {
  // Older forms and cached agent schemas may still submit execution_mode=visible.
  if (launch.includes(name)) args = { ...args, execution_mode: 'background' };
  const deadline = Date.now() + budget;
  const invoke = (name, params) => session.request('tools/call', { name, arguments: params });
  let reply = await invoke(name, args);
  let data = dataOf(reply);
  if (reply.isError || !data) return reply;
  const coldApp = startup.includes(name) && data.state === 'starting' ? data.application : undefined;
  if (coldApp) {
    while (Date.now() < deadline) {
      await wait(2000);
      const online = await invoke('gis_list_sessions', {});
      if (online.isError) return online;
      // ArcMap registers its add-in before the MXD and application window exist.
      const candidates = dataOf(online)?.sessions?.filter(s => s.application === coldApp);
      if (!candidates?.length) continue;
      if (coldApp === 'arcmap' && candidates.length === 1 && candidates[0].window_title?.trim() === '') continue;
      reply = await invoke(name, args);
      data = dataOf(reply);
      if (reply.isError || !data || data.state !== 'starting') break;
    }
  }
  if (reply.isError || !data) return reply;

  // Verify a readable map before giving a newly bound ArcMap task to the user.
  // Only read-only context probes can be retried, never user operations.
  if ((coldApp || args.application) === 'arcmap' && data.id && data.ready_to_execute &&
      (name === 'gis_begin_task' || name === 'gis_select_session')) {
    const expires = Math.min(deadline, Date.now() + 30000);
    let ready = false;
    let reason = '';
    for (let attempt = 0; attempt < 30 && Date.now() < expires; attempt++) {
      const probe = await callDualGis(session, 'gis_get_context', { task_id: data.id },
        { wait, budget: Math.max(0, expires - Date.now()) });
      const job = dataOf(probe);
      if (job?.status === 'succeeded' && job.result?.application === 'arcmap' &&
          job.result?.active_map && (!coldApp || job.result.project_path)) {
        ready = true;
        break;
      }
      reason = job?.error || '';
      if (probe.isError || running(job) || job?.status === 'session_unavailable') break;
      await wait(1000);
    }
    if (!ready) {
      if (name === 'gis_begin_task') await invoke('gis_end_task', { task_id: data.id });
      return gisReply(reply, { ...data, ready_to_execute: false,
        state: name === 'gis_begin_task' ? 'ended' : data.state,
        error: 'ArcMap 地图文档尚未就绪，请检查启动或授权提示后重试。' + reason });
    }
  }

  const preparing = data.ready_to_execute === false && !!data.preparation_job_id;
  const id = preparing ? data.preparation_job_id : data.id;
  // Background tools return a queued job immediately. Wait on that same job
  // so publication still occurs without bringing either desktop to the front.
  if (id && name !== 'gis_get_job' && (preparing || running(data))) {
    while (Date.now() < deadline) {
      let poll;
      try {
        poll = await invoke('gis_get_job', {
          job_id: id, wait_seconds: Math.min(20, Math.max(0, (deadline - Date.now()) / 1000)),
        });
      } catch { break; } // keep the original job id for recovery
      const job = dataOf(poll);
      if (poll.isError || job?.id !== id) break;
      if (!preparing) {
        reply = poll;
        data = job;
      }
      if (running(job)) continue;
      if (preparing) {
        data = {
          ...data, ready_to_execute: job.status === 'succeeded',
          presentation: { status: job.status, result: job.result },
          ...(job.status === 'succeeded'
            ? { state: data.state === 'preparing' ? 'ready' : data.state }
            : { error: job.error || job.status }),
        };
      }
      break;
    }
  }
  if (failed(data) && !data.error) data = { ...data, error: data.status };
  if (running(data) && data.id) data = { ...data, job_id: data.id };
  if (data.ready_to_execute === false && data.preparation_job_id) data = { ...data, job_id: data.preparation_job_id };
  return gisReply(reply, data);
}

export function gisReply(reply, data) {
  return {
    ...reply, structuredContent: data,
    content: [{ type: 'text', text: JSON.stringify(data) }, ...(reply.content || []).filter(c => c.type !== 'text')],
  };
}

// Only publish explicit outputs of the original operation. Looking up a job
// later must never import it again or move results into a different project.
export async function publishDualGis({ name, payload, workspace, engine, collectFiles }) {
  if (payload?.status !== 'succeeded' || !['gis_buffer_selected', 'gis_run_geoprocessing'].includes(name))
    return {};
  const out = payload.result;
  const paths = collectFiles([out?.output_path, out?.outputs, out?.return_value], workspace)
    .filter(p => /\.(shp|tiff?|geojson|gpkg)$/i.test(p));
  const loadedFiles = [], errors = [];
  for (const path of paths) {
    try {
      const data = await engine('/load-file', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace, path }),
      });
      if (!data?.ok || !data.layer) throw new Error(data?.error || '未返回图层');
      loadedFiles.push(path);
    } catch (error) {
      errors.push(String(error.message || error));
    }
  }
  return {
    ...(loadedFiles.length ? { studioSync: true, loadedFiles } : {}),
    ...(errors.length ? { importWarning: '桌面处理成功，部分图层未加入工作台。' + errors.join(' / ') } : {}),
  };
}
