import type {
  AgentBridgeHealth,
  AgentSettingsData,
  AttachmentUploadResult,
  CatalogResult,
  EngineStatus,
  ExecuteResult,
  ExternalAgentPlugin,
  GeeDatasetItem,
  GeoLayer,
  LibraryItem,
  LocalEnvironments,
  MlShapResult,
  NativeMcpItem,
  PixelSpectrumResult,
  SavedConversation,
  ScriptEntry,
  VaultItem,
  VaultItemDetail,
  WeatherInfo,
  WorkProject,
  WorkspaceVariable,
} from './types';
import type { LearningProject, LearningProjectSummary, LearningScene } from './learning/types';

interface WailsAppBridge {
  GetWorkspacePath: () => Promise<string>;
  SetPendingChanges?: (pending: boolean) => Promise<void>;
  GetEngineRuntime?: () => Promise<{
    url: string;
    token: string;
    error?: string;
    bridgeUrl?: string;
    bridgeError?: string;
    engineProxy?: string;
    bridgeProxy?: string;
  }>;
  GetEngineStatus: () => Promise<string>;
  ExecutePython: (code: string, reset: boolean) => Promise<string>;
  ResetKernel: () => Promise<string>;
  PickSpatialFile?: () => Promise<string>;
  LoadVectorFileDialog: () => Promise<string>;
  ListScripts: () => Promise<ScriptEntry[]>;
  ReadScript: (name: string) => Promise<string>;
  SaveScript: (name: string, content: string) => Promise<void>;
  CreateScript: (name: string) => Promise<string>;
}

interface WailsRuntimeBridge {
  EventsOn?: (eventName: string, callback: (...data: unknown[]) => void) => () => void;
  EventsOff?: (eventName: string, ...additionalEventNames: string[]) => void;
}

declare global {
  interface Window {
    go?: {
      main?: {
        App?: WailsAppBridge;
      };
    };
    runtime?: WailsRuntimeBridge;
  }
}

// Local-only, explicit preview profile. Never accept an arbitrary endpoint from the URL.
export const mapPreview = import.meta.env.DEV && typeof window !== 'undefined'
  && window.location.origin==='http://127.0.0.1:5280' && !window.go?.main?.App
  && new URLSearchParams(window.location.search).get('preview')==='map';
export let ENGINE_URL = mapPreview?'http://127.0.0.1:18769':'http://127.0.0.1:18765';
export const integrationPreview=import.meta.env.DEV && typeof window!=='undefined' && !window.go?.main?.App &&
 window.location.origin==='http://127.0.0.1:5280' && new URLSearchParams(location.search).get('preview')==='plugins';
if(integrationPreview)ENGINE_URL='http://127.0.0.1:18769';
export let AGENT_BRIDGE_URL = integrationPreview?'http://127.0.0.1:18770':'http://127.0.0.1:18766';
export const betaPreview=import.meta.env.DEV && typeof window!=='undefined' && !window.go?.main?.App &&
  window.location.origin==='http://127.0.0.1:5280' && new URLSearchParams(location.search).get('preview')==='beta';
if(betaPreview){
  ENGINE_URL='http://127.0.0.1:18771';
  AGENT_BRIDGE_URL='http://127.0.0.1:18772';
}
export let AGENT_BRIDGE_DIRECT_URL = AGENT_BRIDGE_URL;
let DESKTOP_PROXY_MODE = false;
let ENGINE_TOKEN = '';
const fileVersions = new Map<string,string>();
let workspace = '';
let projectRevision: string | undefined;
let savedLayers:GeoLayer[] | undefined;
let sessionEpoch = 0;
let writes: Promise<unknown> = Promise.resolve();
export function bindWorkspace(path:string) {
  fileVersions.clear();
  workspace = path;
  projectRevision = undefined;
  savedLayers=undefined;
  sessionEpoch++;
}
export const fileRevision = (name:string) => fileVersions.get(name) || 'missing';
export const recoverRevision = (name:string, version:string) => fileVersions.set(name,version);
export const currentWorkspace = () => workspace;
export interface ProjectUi {
  tabs?:string[]; active?:string; activeLayer?:string|null; studios?:Record<string, unknown>;
  drafts?:Record<string,{content:string;revision:string}>; resume?:unknown;
}
export interface ProjectSession {
  workspace:string; layers:GeoLayer[]; warnings:string[]; ui:ProjectUi;
  revision?:string; canRestoreReset?:boolean; activeJob?:StudioJob|null;
}
export const loadProject = ()=>fetchJson<ProjectSession>(ENGINE_URL+'/project');
const recoveryKey=()=> 'studio-recovery:'+ENGINE_URL+':'+workspace;
export function rememberClosingSession(ui:ProjectUi){
  try {localStorage.setItem(recoveryKey(), JSON.stringify({revision:projectRevision,ui}));} catch {}
}
export function beginProject(state:ProjectSession){
  if(state.workspace!==workspace)throw new Error('工程目录已切换，请刷新。');
  projectRevision=state.revision;
  try {
    const last=JSON.parse(localStorage.getItem(recoveryKey())||'null');
    if(last && last.revision===projectRevision && last.ui)return last.ui as ProjectUi;
  }catch{}
  return state.ui || {};
}
function serialized<T>(write:()=>Promise<T>):Promise<T>{
  const epoch=sessionEpoch;
  const pending=writes.then(()=>{
    if(epoch!==sessionEpoch)throw new Error('工作区已切换');
    return write();
  });
  writes=pending.catch(()=>{});
  return pending;
}
export function saveProject(path:string, layers:GeoLayer[], ui:ProjectUi,confirm=false) {
  return serialized(async()=>{
    if(path!==workspace)throw new Error('工作区已切换');
    const result=await fetchJson<{revision?:string}>(ENGINE_URL+'/project/save',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({workspace:path,revision:projectRevision,sessionOnly:savedLayers===layers,confirm,ui:{...ui,layers:layers.map(({id,visible,style})=>({id,visible,style}))}})});
    if(path===workspace) {
      projectRevision=result.revision;
      savedLayers=layers;
      try { localStorage.removeItem(recoveryKey()); }catch{}
    }
    return result;
  });
}

let engineRuntimePromise: Promise<void> | null = null;
let ENGINE_RUNTIME_ERROR = '';

function getWails(): WailsAppBridge | undefined {
  return window.go?.main?.App;
}

export function getEngineRuntimeError(): string {
  return ENGINE_RUNTIME_ERROR;
}

export async function initializeEngineRuntime(): Promise<void> {
  if (engineRuntimePromise) return engineRuntimePromise;
  engineRuntimePromise = (async () => {
    const w = getWails();
    if (!w?.GetEngineRuntime) return;
    try {
      const rt = await w.GetEngineRuntime();
      const pageOrigin =
        typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)
          ? window.location.origin.replace(/\/$/, '')
          : '';
      if (rt?.bridgeUrl) AGENT_BRIDGE_DIRECT_URL = rt.bridgeUrl.replace(/\/$/, '');
      if (rt?.engineProxy && pageOrigin) {
        ENGINE_URL = `${pageOrigin}${rt.engineProxy}`;
        DESKTOP_PROXY_MODE = true;
      } else if (rt?.url) {
        ENGINE_URL = rt.url.replace(/\/$/, '');
      }
      if (rt?.token) ENGINE_TOKEN = rt.token;
      if (rt?.bridgeProxy && pageOrigin) {
        AGENT_BRIDGE_URL = `${pageOrigin}${rt.bridgeProxy}`;
        DESKTOP_PROXY_MODE = true;
      } else if (rt?.bridgeUrl) {
        AGENT_BRIDGE_URL = rt.bridgeUrl.replace(/\/$/, '');
      }
      if (rt?.bridgeError) ENGINE_RUNTIME_ERROR = rt.bridgeError;
      if (rt?.error) {
        ENGINE_RUNTIME_ERROR = rt.error;
        const bridge = w as any;
        if (bridge?.GetWorkspacePath) {
          // Engine startup errors are also surfaced through GetEngineStatus; keep default URL as fallback.
          console.warn('[engine] runtime startup issue:', rt.error);
        }
      }
    } catch (e) {
      ENGINE_RUNTIME_ERROR = String(e);
    }
  })();
  return engineRuntimePromise;
}

export function localHeaders(url: string, init?: HeadersInit) {
  const headers = new Headers(init);
  if (ENGINE_TOKEN && [ENGINE_URL, AGENT_BRIDGE_URL].some(root => url.startsWith(root + '/'))) {
    headers.set('X-GIS-Token', ENGINE_TOKEN);
  }
  return headers;
}

// A single authenticated SSE connection (or native Wails event relay in desktop mode) multiplexes bridge events to all panels.
const listeners = new Set<{ onmessage: null | ((ev: MessageEvent<string>) => void) }>();
let stream: AbortController | null = null;
let nativeBridgeOff: (() => void) | null = null;

function dispatchBridgeEvent(raw: string) {
  const ev = new MessageEvent<string>('message', { data: raw });
  for (const listener of listeners) {
    try {
      listener.onmessage?.(ev);
    } catch (e) {
      console.warn(e);
    }
  }
}

async function streamEvents(signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      const url = AGENT_BRIDGE_URL + '/events';
      const response = await fetch(url, { signal, headers: localHeaders(url) });
      if (!response.ok || !response.body) throw new Error(String(response.status));
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      while (!signal.aborted) {
        const part = await reader.read();
        if (part.done) break;
        buf += part.value;
        const frames = buf.split(/\r?\n\r?\n/);
        buf = frames.pop() || '';
        for (const frame of frames) {
          if (!frame.startsWith('data:')) continue;
          dispatchBridgeEvent(frame.slice(5).trim());
        }
      }
    } catch { /* A restarted bridge can be reconnected. */ }
    if (!signal.aborted) await new Promise((r) => setTimeout(r, 1500));
  }
}

export function subscribeBridge() {
  const listener = {
    onmessage: null as null | ((ev: MessageEvent<string>) => void),
    close() {
      listeners.delete(listener);
      if (!listeners.size) {
        stream?.abort();
        stream = null;
        nativeBridgeOff?.();
        nativeBridgeOff = null;
      }
    },
  };
  listeners.add(listener);
  if (DESKTOP_PROXY_MODE) {
    if (!nativeBridgeOff && typeof window !== 'undefined' && window.runtime?.EventsOn) {
      nativeBridgeOff = window.runtime.EventsOn('studio-bridge', (raw: unknown) => {
        if (typeof raw === 'string' && raw) dispatchBridgeEvent(raw);
      });
    }
  } else if (!stream) {
    stream = new AbortController();
    void streamEvents(stream.signal);
  }
  return listener;
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers=localHeaders(url,init?.headers);
  const scoped=projectRevision && url.startsWith(ENGINE_URL+'/') && init?.method==='POST';
  const epoch=sessionEpoch;
  if(scoped)headers.set('X-GIS-Workspace',encodeURIComponent(workspace));
  const res = await fetch(url, { ...init, headers });
  if(scoped && epoch!==sessionEpoch)throw new Error('原工程请求已结束，未应用到新工程。');
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as T;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/* --------------------- Spatial Python Engine API --------------------- */

export async function getEngineStatus(): Promise<EngineStatus> {
  const w = getWails();
  if (w) return JSON.parse(await w.GetEngineStatus()) as EngineStatus;
  return fetchJson<EngineStatus>(`${ENGINE_URL}/health`);
}

export async function executePython(code: string, reset = false, pythonPath?: string): Promise<ExecuteResult> {
  const w = getWails();
  if (w && !pythonPath && !projectRevision) return JSON.parse(await w.ExecutePython(code, reset)) as ExecuteResult;
  return fetchJson<ExecuteResult>(`${ENGINE_URL}/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, reset, pythonPath }),
  });
}

export async function executeR(code: string, rPath?: string): Promise<ExecuteResult> {
  return fetchJson<ExecuteResult>(`${ENGINE_URL}/execute-r`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, rPath }),
  });
}

export async function executeNotebookCell(opts: {
  code: string;
  language?: 'python' | 'r';
  pythonPath?: string;
  rPath?: string;
  reset?: boolean;
}): Promise<ExecuteResult> {
  return fetchJson<ExecuteResult>(`${ENGINE_URL}/notebook/execute-cell`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
}

export async function discoverEnvironments(refresh = false): Promise<LocalEnvironments> {
  return fetchJson<LocalEnvironments>(`${ENGINE_URL}/environments${refresh ? '?refresh=1' : ''}`);
}

export async function selectEnvironment(payload: {
  pythonPath?: string;
  rPath?: string;
}): Promise<LocalEnvironments> {
  return fetchJson<LocalEnvironments>(`${ENGINE_URL}/environments/select`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function getPythonVariables(): Promise<WorkspaceVariable[]> {
  const data = await fetchJson<{ variables?: WorkspaceVariable[] }>(`${ENGINE_URL}/variables`);
  return data.variables || [];
}

export interface JupyterKernelSpecInfo {
  name: string;
  displayName: string;
  language: string;
  pythonPath: string;
  resourceDir?: string;
}

export interface JupyterKernelStatus {
  ok: boolean;
  state: 'stopped' | 'starting' | 'idle' | 'busy' | 'error';
  alive: boolean;
  kernelName: string;
  displayName: string;
  pythonPath: string;
  executionCount: number;
  error?: string | null;
  kernels: JupyterKernelSpecInfo[];
}

export interface JupyterCellOutput {
  output_type: 'stream' | 'display_data' | 'execute_result' | 'error';
  name?: 'stdout' | 'stderr';
  text?: string;
  image?: string;
  execution_count?: number;
  data?: {
    'text/plain'?: string;
    'text/html'?: string;
    'image/png'?: string;
    'image/svg+xml'?: string;
  };
  ename?: string;
  evalue?: string;
  traceback?: string;
}

export interface JupyterExecuteResult {
  ok: boolean;
  executionCount: number | null;
  outputs: JupyterCellOutput[];
  stdout: string;
  images: string[];
  error: string | null;
  elapsedMs: number;
  kernelName: string;
  displayName: string;
  state: 'stopped' | 'starting' | 'idle' | 'busy' | 'error';
  layers?: GeoLayer[];
  mapViewHint?: ExecuteResult['mapViewHint'];
}

export async function getJupyterKernelStatusApi(): Promise<JupyterKernelStatus> {
  return fetchJson<JupyterKernelStatus>(`${ENGINE_URL}/jupyter/kernels`);
}

export async function startJupyterKernelApi(params: {
  kernelName?: string;
  pythonPath?: string;
}): Promise<JupyterKernelStatus> {
  return fetchJson<JupyterKernelStatus>(`${ENGINE_URL}/jupyter/kernel/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function executeJupyterCellApi(params: {
  code: string;
  kernelName?: string;
  pythonPath?: string;
}): Promise<JupyterExecuteResult> {
  return fetchJson<JupyterExecuteResult>(`${ENGINE_URL}/jupyter/kernel/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function interruptJupyterKernelApi(): Promise<JupyterKernelStatus> {
  return fetchJson<JupyterKernelStatus>(`${ENGINE_URL}/jupyter/kernel/interrupt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
}

export async function restartJupyterKernelApi(): Promise<JupyterKernelStatus> {
  return fetchJson<JupyterKernelStatus>(`${ENGINE_URL}/jupyter/kernel/restart`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
}

export async function shutdownJupyterKernelApi(): Promise<JupyterKernelStatus> {
  return fetchJson<JupyterKernelStatus>(`${ENGINE_URL}/jupyter/kernel/shutdown`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
}

export async function getJupyterVariablesApi(): Promise<WorkspaceVariable[]> {
  const data = await fetchJson<{ variables?: WorkspaceVariable[] }>(`${ENGINE_URL}/jupyter/kernel/variables`);
  return data.variables || [];
}

export async function getWorkspaceInfo(): Promise<{ path: string; name: string; isDefault: boolean; defaultPath: string }> {
  return fetchJson(`${ENGINE_URL}/workspace`);
}

export async function setWorkspaceDir(
  folderPath: string | null
): Promise<{ path: string; name: string; isDefault: boolean; defaultPath: string; scripts: ScriptEntry[] } & ProjectSession> {
  return fetchJson(`${ENGINE_URL}/workspace`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: folderPath, workspace }),
  });
}

export async function getWorkspaceCatalog(root?: string): Promise<CatalogResult> {
  const qs = root ? `?root=${encodeURIComponent(root)}` : '';
  return fetchJson<CatalogResult>(`${ENGINE_URL}/catalog${qs}`);
}

async function spatialRequest<T>(route:string, params: Record<string,unknown>):Promise<T>{
  const run = (sourceCrs?:string)=>fetchJson<T>(ENGINE_URL+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...params,sourceCrs})});
  try{return await run();}catch(e){
    if(!/缺少源坐标系|栅格缺少坐标系|矢量数据没有坐标系|坐标超出|坐标列 .*没有可用/.test(String(e)))throw e;
    const {askCrs}=await import('./components/SpatialReference');
    const crs=await askCrs({message:String(e).replace(/^Error: /,'')});
    if(!crs) throw e;
    return run(crs);
  }
}
export async function loadSpatialFilePath(
  path: string,
  name?: string,
  subLayer?: string
): Promise<{ ok: boolean; layer: GeoLayer; layers: GeoLayer[]; variableName: string; elapsedMs: number }> {
  return spatialRequest('/load-file',{path,name,subLayer});
}

export async function reorderLayersApi(order: string[]): Promise<{ ok: boolean; layers: GeoLayer[] }> {
  return fetchJson(`${ENGINE_URL}/layers/reorder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order }),
  });
}

export async function removeLayerApi(layerId: string): Promise<{ ok: boolean; layers: GeoLayer[] }> {
  return fetchJson(`${ENGINE_URL}/layers/remove`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ layerId }),
  });
}

export async function renameLayerApi(layerId: string, name: string): Promise<{ ok: boolean; layers: GeoLayer[] }> {
  return fetchJson(`${ENGINE_URL}/layers/rename`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ layerId, name }),
  });
}

export async function syncAgentWorkspace(researchRoot: string): Promise<{ ok: boolean; researchRoot: string }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/workspace/select`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ researchRoot }),
  });
}

export function resetKernel(){
  return serialized(async()=>{
    const state=await fetchJson<ProjectSession>(ENGINE_URL+'/reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspace,revision:projectRevision})});
    projectRevision=state.revision;
    return state;
  });
}
export function restoreBeforeReset(){
  return serialized(()=>fetchJson<{layers:GeoLayer[];activeLayer?:string}>(ENGINE_URL+'/project/restore-reset',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspace,revision:projectRevision})
  }));
}

export async function listScripts(): Promise<ScriptEntry[]> {
  const data = await fetchJson<{ scripts: ScriptEntry[] }>(`${ENGINE_URL}/scripts`);
  return data.scripts || [];
}

export async function readWorkspaceText(name:string):Promise<string> {
  const root=workspace;
  const data=await fetchJson<{content:string;revision:string}>(`${ENGINE_URL}/scripts/${encodeURIComponent(name)}`);
  if(root!==workspace)throw new Error('工作区已切换');
  fileVersions.set(name,data.revision);
  return data.content;
}
export async function readWorkspaceBinary(name:string) {
  const root=workspace;
  const data=await fetchJson<{name:string;contentBase64:string;size:number;revision:string}>(ENGINE_URL+'/workspace/file/read-binary',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,workspace})
  });
  if(root!==workspace)throw new Error('工作区已切换');
  fileVersions.set(name,data.revision);
  return data;
}
async function writeFile(name:string, body:object,binary:boolean){
  const root=workspace;
  const result=await fetchJson<{revision:string}>(ENGINE_URL+(binary?'/workspace/file/save-binary':'/scripts/save'),{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name,workspace,revision:fileVersions.get(name),...body})});
  if(root===workspace) fileVersions.set(name,result.revision);
}
export const saveWorkspaceText=(name:string,content:string)=>writeFile(name,{content},false);
export const saveWorkspaceBinary=(name:string,contentBase64:string)=>writeFile(name,{contentBase64},true);
export const saveBinaryCopy=(name:string,contentBase64:string)=>writeFile(name,{contentBase64,revision:'missing'},true);
export const readScript=readWorkspaceText;
export const saveScript=saveWorkspaceText;

export async function createScript(
  name: string,
  opts?: { content?: string; template?: string }
): Promise<{ name: string; content: string; kind?: string; coderKind?: string | null }> {
  return fetchJson<{ name: string; content: string; kind?: string; coderKind?: string | null }>(
    `${ENGINE_URL}/scripts/create`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, workspace, content: opts?.content, template: opts?.template }),
    }
  );
}

export async function openInExternalEditorApi(
  editor: 'trae' | 'qoder' | 'code' | 'auto' = 'auto',
  file?: string
): Promise<{ ok: boolean; editor?: string; path?: string; message: string }> {
  return fetchJson(`${ENGINE_URL}/workspace/open-external-editor`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ editor, file }),
  });
}

export async function deleteScript(name: string): Promise<void> {
  await fetchJson(`${ENGINE_URL}/scripts/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, workspace }),
  });
}

export async function uploadSpatialFile(
  file: File
): Promise<{ layer: GeoLayer; variableName: string; elapsedMs: number; dataKind?: string; message?: string }> {
  const contentBase64 = await fileToBase64(file);
  return spatialRequest('/upload-layer',{filename:file.name,contentBase64});
}

export async function exportVectorLayer(
  layerId: string,
  format: 'geojson' | 'gpkg'
): Promise<{ filename: string; mime: string; contentBase64: string }> {
  return fetchJson(`${ENGINE_URL}/export-layer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ layerId, format }),
  });
}

export async function loadVectorFileDialog(): Promise<{
  layer: GeoLayer;
  variableName: string;
  elapsedMs: number;
} | null> {
  const w = getWails();
  if (!w) return null;
  if (w.PickSpatialFile) {const path=await w.PickSpatialFile();return path ? loadSpatialFilePath(path) : null;}
  const raw = await w.LoadVectorFileDialog();
  if (!raw) return null;
  return JSON.parse(raw);
}

/* ---------------- Monster Hero Agent Kernel Bridge API --------------- */

export async function getAgentBridgeHealth(): Promise<AgentBridgeHealth> {
  return fetchJson<AgentBridgeHealth>(`${AGENT_BRIDGE_URL}/health`);
}

export async function kernelCommand<T = Record<string, unknown>>(
  type: string,
  body: Record<string, unknown> = {},
  timeoutMs = 120000
): Promise<{ id: string; success: boolean; result: T }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/kernel/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, body, timeoutMs }),
  });
}

/* ---------------- Built-in Skill Marketplace (local GitHub library) --------------- */

export interface SkillPackSkill {
  name: string;
  description: string;
  relPath: string;
  sizeMB: number;
  installed: boolean;
  enabled: boolean;
}

export interface SkillPackItem {
  id: string;
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
  tags: string[];
  color: string;
  repoUrl: string;
  totalSkills: number;
  invalidCount: number;
  installedCount: number;
  skills: SkillPackSkill[];
}

export async function getSkillLibraryCatalog(): Promise<{ packs: SkillPackItem[] }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/skills/library-catalog`);
}

export async function installSkillLibraryPack(
  packId: string,
  skillNames?: string[]
): Promise<{ ok: boolean; packId: string; installed: string[]; skipped: string[]; failed: Array<{ name: string; error: string }>; total: number }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/skills/library-install`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ packId, skillNames }),
  });
}

export async function getAgentSettings(): Promise<AgentSettingsData> {
  return fetchJson<AgentSettingsData>(`${AGENT_BRIDGE_URL}/settings`);
}

/** Ask the configured workbench agent model to generate a declarative 3D teaching scene. */
export async function generateLearningSceneApi(params: {
  prompt: string;
  locale: 'zh' | 'en';
  currentScene?: LearningScene | null;
}): Promise<{ ok: boolean; scene: LearningScene; model?: string }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/learning/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function listLearningProjectsApi(): Promise<LearningProjectSummary[]> {
  const data = await fetchJson<{ ok: boolean; projects: LearningProjectSummary[] }>(`${AGENT_BRIDGE_URL}/learning/projects`);
  return data.projects || [];
}

export async function createLearningProjectApi(name: string, description = ''): Promise<LearningProjectSummary> {
  const data = await fetchJson<{ ok: boolean; project: LearningProjectSummary }>(`${AGENT_BRIDGE_URL}/learning/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description }),
  });
  return data.project;
}

export async function getLearningProjectApi(id: string): Promise<{ project: LearningProject; summary: LearningProjectSummary }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/learning/projects/${encodeURIComponent(id)}`);
}

export async function updateLearningProjectApi(
  id: string,
  patch: { name?: string; description?: string; activeSceneId?: string }
): Promise<{ ok: boolean; project: LearningProject; summary: LearningProjectSummary }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/learning/projects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export async function deleteLearningProjectApi(id: string): Promise<{ ok: boolean }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/learning/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function createLearningSceneApi(
  projectId: string,
  payload: { scene?: Partial<LearningScene>; title?: string; prompt?: string }
): Promise<{ ok: boolean; sceneId: string; scene: LearningScene; summary?: LearningProjectSummary }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/learning/projects/${encodeURIComponent(projectId)}/scenes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function updateLearningSceneApi(
  projectId: string,
  sceneId: string,
  scene: LearningScene
): Promise<{ ok: boolean; scene: LearningScene; summary?: LearningProjectSummary }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/learning/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scene }),
  });
}

export async function deleteLearningSceneApi(projectId: string, sceneId: string): Promise<{ ok: boolean }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/learning/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}`, {
    method: 'DELETE',
  });
}

export async function saveAgentSettings(patch: Partial<AgentSettingsData>): Promise<AgentSettingsData> {
  return fetchJson<AgentSettingsData>(`${AGENT_BRIDGE_URL}/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

/* ---------------------- Research Library API ------------------------- */

export async function searchLibraryItems(query = '', kind = ''): Promise<{ items: LibraryItem[]; total: number }> {
  const params = new URLSearchParams();
  if (query) params.set('query', query);
  if (kind) params.set('kind', kind);
  return fetchJson(`${AGENT_BRIDGE_URL}/library?${params.toString()}`);
}

export async function importLibraryFile(file: File): Promise<{ item: LibraryItem }> {
  const contentBase64 = await fileToBase64(file);
  return fetchJson(`${AGENT_BRIDGE_URL}/library/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, contentBase64 }),
  });
}

export async function removeLibraryItem(id: string): Promise<void> {
  await fetchJson(`${AGENT_BRIDGE_URL}/library/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/* --------------------- Conversation Store API ------------------------ */

export async function listConversations(): Promise<SavedConversation[]> {
  const data = await fetchJson<{ conversations: SavedConversation[] }>(`${AGENT_BRIDGE_URL}/conversations`);
  return data.conversations || [];
}

export async function saveConversation(conv: SavedConversation): Promise<SavedConversation> {
  const data = await fetchJson<{ conversation: SavedConversation }>(`${AGENT_BRIDGE_URL}/conversations/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(conv),
  });
  return data.conversation;
}

export async function deleteConversation(id: string): Promise<void> {
  await fetchJson(`${AGENT_BRIDGE_URL}/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function uploadChatAttachment(file: File): Promise<AttachmentUploadResult> {
  const contentBase64 = await fileToBase64(file);
  const data = await fetchJson<{ attachment: AttachmentUploadResult }>(`${AGENT_BRIDGE_URL}/attachments/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, contentBase64 }),
  });
  return data.attachment;
}

export async function fetchWeather(city: string): Promise<WeatherInfo> {
  return fetchJson<WeatherInfo>(`${AGENT_BRIDGE_URL}/weather?city=${encodeURIComponent(city)}`);
}

export async function selectResearchRoot(researchRoot: string): Promise<{ ok: boolean; researchRoot: string }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/workspace/select`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ researchRoot }),
  });
}

export async function listWorkProjects(): Promise<{ activeId: string | null; projects: WorkProject[] }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/projects`);
}

export async function browseWindowsFolder(initialDir?: string): Promise<{ path: string | null }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/projects/browse-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initialDir }),
  });
}

export async function saveWorkProject(
  name: string,
  researchRoot: string
): Promise<{ activeId: string | null; projects: WorkProject[]; project: WorkProject }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/projects/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, researchRoot }),
  });
}

export async function selectWorkProject(
  projectId: string | null
): Promise<{ activeId: string | null; projects: WorkProject[] }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/projects/select`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId }),
  });
}

export async function deleteWorkProject(
  projectId: string
): Promise<{ activeId: string | null; projects: WorkProject[] }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/projects/${encodeURIComponent(projectId)}`, {
    method: 'DELETE',
  });
}

export async function listExternalAgentPlugins(): Promise<ExternalAgentPlugin[]> {
  const data = await fetchJson<{ plugins: ExternalAgentPlugin[] }>(`${AGENT_BRIDGE_URL}/agent-plugins`);
  return data.plugins || [];
}

export async function saveExternalAgentPluginConfig(patch: {
  id: string;
  enabled?: boolean;
  cliPath?: string;
  baseUrl?: string;
  modelId?: string;
  reasoningEffort?: string;
  agentMode?: string;
  permissionMode?: string;
  proxy?: string;
  apiKey?: string;
  accountLabel?: string;
}): Promise<ExternalAgentPlugin[]> {
  const data = await fetchJson<{ plugins: ExternalAgentPlugin[] }>(`${AGENT_BRIDGE_URL}/agent-plugins/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return data.plugins || [];
}

export async function getExternalAgentQuotaApi(id: string, live = true): Promise<import('./types').ExternalAgentQuota> {
  return fetchJson(`${AGENT_BRIDGE_URL}/agent-plugins/quota?id=${encodeURIComponent(id)}&live=${live ? '1' : '0'}`);
}

export async function loginExternalAgentPlugin(
  id: string,
  proxy?: string
): Promise<{
  ok: boolean;
  message: string;
  url?: string;
  deviceCode?: string;
  polling?: boolean;
  launchedApp?: boolean;
  launchedTerminal?: boolean;
  cliLogin?: boolean;
  needsCodeInput?: boolean;
  qrDataUrl?: string;
  qrPath?: string;
}> {
  return fetchJson(`${AGENT_BRIDGE_URL}/agent-plugins/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, proxy }),
  });
}

export async function submitExternalAgentLoginCode(id: string, code: string): Promise<{ ok: boolean; message: string }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/agent-plugins/login-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, code }),
  });
}

export async function cancelExternalAgentLogin(id: string): Promise<{ ok: boolean }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/agent-plugins/login-cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  });
}

export async function openExternalDesktopAppApi(
  id: string
): Promise<{ ok: boolean; message: string; path?: string; url?: string }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/agent-plugins/open-app`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  });
}

export async function testExternalAgentPluginApi(params: {
  id: string;
  baseUrl?: string;
  apiKey?: string;
  modelId?: string;
  cliPath?: string;
  proxy?: string;
}): Promise<{ ok: boolean; signedIn: boolean; mode: string; latencyMs?: number; message: string }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/agent-plugins/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function fetchExternalPluginModelsApi(params: {
  id: string;
  baseUrl: string;
  apiKey?: string;
}): Promise<{ ok: boolean; models: string[] }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/agent-plugins/fetch-models`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export interface ExternalAgentSessionSummary {
  id: string;
  title: string;
  updatedAt: string;
  mtimeMs: number;
  source: string;
}

export async function listExternalAgentSessionsApi(id: string): Promise<{
  ok: boolean;
  total: number;
  sessions: ExternalAgentSessionSummary[];
}> {
  return fetchJson(`${AGENT_BRIDGE_URL}/agent-plugins/sessions?id=${encodeURIComponent(id)}`);
}

export async function readExternalAgentSessionApi(
  id: string,
  sessionId: string
): Promise<{ ok: boolean; title?: string; messages: Array<{ id: string; role: 'user' | 'assistant'; text: string; timestamp: string; thinking?: string; tools?: ExternalAgentToolCall[] }> }> {
  return fetchJson(
    `${AGENT_BRIDGE_URL}/agent-plugins/session?id=${encodeURIComponent(id)}&sessionId=${encodeURIComponent(sessionId)}`
  );
}

export async function runExternalAgentPlugin(
  id: string,
  prompt: string,
  modelId?: string,
  history?: Array<{ role: 'user' | 'assistant'; content: string }>,
  reasoningEffort?: string,
  sessionId?: string,
  permissionMode?: string
): Promise<{ ok: boolean; mode: string; text: string; model?: string; cliPath?: string; mcpAttached?: boolean; sessionId?: string }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/agent-plugins/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, prompt, modelId, history, reasoningEffort, sessionId, permissionMode }),
  });
}

export interface ExternalAgentRunResult {
  ok: boolean;
  mode: string;
  text: string;
  model?: string;
  cliPath?: string;
  mcpAttached?: boolean;
  sessionId?: string;
  toolsUsed?: string[];
}

export interface ExternalAgentToolCall {
  callId: string;
  name: string;
  arguments?: unknown;
  result?: string;
  isError?: boolean;
  status: 'running' | 'done' | 'error';
}

export interface ExternalAgentStreamEvent {
  type: 'thinking' | 'text' | 'tool_start' | 'tool_end' | 'done' | 'error' | 'status';
  text?: string;
  callId?: string;
  name?: string;
  arguments?: unknown;
  result?: string | ExternalAgentRunResult;
  isError?: boolean;
  message?: string;
}

/** 流式执行外部智能体：实时回传思考过程、工具调用与回复增量（NDJSON 流） */
export async function runExternalAgentPluginStream(
  params: {
    id: string;
    prompt: string;
    modelId?: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    reasoningEffort?: string;
    sessionId?: string;
    permissionMode?: string;
  },
  onEvent: (evt: ExternalAgentStreamEvent) => void
): Promise<ExternalAgentRunResult> {
  const url = `${AGENT_BRIDGE_URL}/agent-plugins/run-stream`;
  const headers = localHeaders(url, { 'Content-Type': 'application/json' });
  let finalResult: ExternalAgentRunResult | null = null;
  let streamError = '';
  const consumeLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let evt: ExternalAgentStreamEvent;
    try {
      evt = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (evt.type === 'done' && evt.result && typeof evt.result === 'object') {
      finalResult = evt.result as ExternalAgentRunResult;
      return;
    }
    if (evt.type === 'error') {
      streamError = String(evt.message || '外部智能体执行失败');
      onEvent(evt);
      return;
    }
    onEvent(evt);
  };

  let stopNativeStream: (() => void) | null = null;
  if (DESKTOP_PROXY_MODE && typeof window !== 'undefined' && window.runtime?.EventsOn) {
    const streamId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    headers.set('X-GIS-Stream', streamId);
    stopNativeStream = window.runtime.EventsOn(`studio-stream-${streamId}`, (raw: unknown) => {
      if (typeof raw === 'string') consumeLine(raw);
    });
  }

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    if (!resp.ok || !resp.body) {
      let detail = `HTTP ${resp.status}`;
      try {
        const j = await resp.json();
        detail = j?.error || j?.message || detail;
      } catch {}
      throw new Error(detail);
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        consumeLine(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    buf += decoder.decode();
    if (buf.trim()) consumeLine(buf);
    if (streamError) throw new Error(streamError);
    if (!finalResult) throw new Error('外部智能体未返回结果（连接可能已中断）');
    return finalResult;
  } finally {
    stopNativeStream?.();
  }
}

let nativeCalls = 0;
export async function nativeMcp<T>(body:Record<string,unknown>){
  const active=body.method==='call';
  const notify=()=>window.dispatchEvent(new CustomEvent('gis-native-calls',{detail:nativeCalls}));
  if(active){nativeCalls++;notify();}
  try {
    return await fetchJson<T>(AGENT_BRIDGE_URL+'/mcp/dispatch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,workspace})});
  } finally {
    if(active){nativeCalls--;notify();}
  }
}
export const mcpLayers=()=>fetchJson<{layers:GeoLayer[]}>(ENGINE_URL+'/layers');
export const importOfficeCopy=async(file:File)=>{
  if(!/\.(docx|pptx|xlsx|xls|pdf)$/i.test(file.name))throw new Error('请选择 PDF、Word、Excel 或 PowerPoint 文件');
  if(!file.size || file.size>120*1024*1024)throw new Error('请选择非空且不超过 120 MB 的文档');
  const name='documents/'+crypto.randomUUID().slice(0,8)+'-'+file.name.replace(/[<>:"|?*]/g,'_');
  const root=workspace;
  const bytes=await fileToBase64(file);
  if(root!==workspace)throw new Error('工作区已切换');
  await saveBinaryCopy(name,bytes);
  if(root!==workspace)throw new Error('工作区已切换');
  return name;
}
export async function listNativeMcps(): Promise<NativeMcpItem[]> {
  const data = await fetchJson<{ servers: NativeMcpItem[] }>(`${AGENT_BRIDGE_URL}/mcp/native-status`);
  return data.servers || [];
}

export async function toggleNativeMcp(id: string, enabled: boolean): Promise<NativeMcpItem[]> {
  const data = await fetchJson<{ servers: NativeMcpItem[] }>(`${AGENT_BRIDGE_URL}/mcp/native-toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, enabled }),
  });
  return data.servers || [];
}

export async function runRender3dApi(params: {
  layerName: string;
  heightField?: string;
  colorField?: string;
  ramp?: string;
  scale?: number;
  curve?: 'linear' | 'sqrt' | 'log';
  convertToGrid?: boolean;
  gridSizeMeters?: number;
  gridShape?: 'hex' | 'square';
  gridResolution?: number;
  band?: number;
}): Promise<{ ok: boolean; layer: GeoLayer; layers: GeoLayer[]; generatedCode?: string; vaultItem?: VaultItem }> {
  return fetchJson(`${ENGINE_URL}/analysis/render-3d`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function runFishnetExtractApi(params: {
  boundaryLayer: string;
  cellSizeMeters: number;
  gridShape: 'square' | 'hex';
  sourceLayers: string[];
  outputName?: string;
  scaleMode?: 'native_pixel' | 'custom';
  pixelSourceLayer?: string;
}): Promise<{
  ok: boolean;
  layer: GeoLayer;
  layers: GeoLayer[];
  extractedRasters?: string[];
  extractedVectors?: string[];
  extractedColumns?: string[];
  generatedCode?: string;
  vaultItem?: VaultItem;
  scaleMode?: string;
  effectiveCellMeters?: number;
  nativePixelSource?: string | null;
  nativePixelSizeMeters?: number | null;
  nativePixelSourceSize?: { width: number; height: number } | null;
  message?: string | null;
}> {
  return fetchJson(`${ENGINE_URL}/analysis/fishnet`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function inspectTableFileApi(file: File, sheetName?: string): Promise<{
  ok: boolean;
  filename: string;
  sheets: string[];
  rowCount: number;
  columns: string[];
  numericColumns: string[];
  preview: Record<string, unknown>[];
  contentBase64: string;
}> {
  const contentBase64 = await fileToBase64(file);
  const res = await fetchJson<{
    ok: boolean;
    filename: string;
    sheets: string[];
    rowCount: number;
    columns: string[];
    numericColumns: string[];
    preview: Record<string, unknown>[];
  }>(`${ENGINE_URL}/analysis/inspect-table`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, contentBase64, sheetName }),
  });
  return { ...res, contentBase64 };
}

export async function runMlShapApi(params: {
  layerName?: string;
  filePath?: string;
  csvText?: string;
  fileContentBase64?: string;
  filename?: string;
  sheetName?: string;
  datasetName?: string;
  target: string;
  features?: string[];
  modelType: 'xgboost' | 'random_forest' | 'lightgbm' | 'pytorch_mlp' | 'ridge';
  splitMode?: 'random' | 'spatial_cv';
  testSize?: number;
  mapToCanvas?: boolean;
}): Promise<MlShapResult & { vaultItem?: VaultItem }> {
  return fetchJson(`${ENGINE_URL}/analysis/ml-shap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function getGeeStatusApi(): Promise<{
  installed: boolean;
  authenticated: boolean;
  project: string;
  proxy: string;
  version?: string;
  geemapVersion?: string;
  pythonVersion?: string;
  datasets?: GeeDatasetItem[];
}> {
  return fetchJson(`${ENGINE_URL}/gee/status`);
}

export async function saveGeeConfigApi(cfg: { project?: string; proxy?: string }): Promise<{
  ok: boolean;
  project: string;
  proxy: string;
}> {
  return fetchJson(`${ENGINE_URL}/gee/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),
  });
}

export async function buildGeeScriptApi(params: {
  datasetId: string;
  bounds?: [number, number, number, number];
  startDate?: string;
  endDate?: string;
  layerName?: string;
  project?: string;
}): Promise<{ ok: boolean; code: string }> {
  return fetchJson(`${ENGINE_URL}/gee/build-script`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function syncGeeRoiApi(params: {
  type: 'Polygon' | 'Point' | 'LineString' | 'Rectangle';
  coordinates: unknown;
  varName?: string;
}): Promise<{ ok: boolean; varName?: string; code: string; syncedToKernel: boolean }> {
  return fetchJson(`${ENGINE_URL}/gee/sync-roi`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function updateGeeLayerVisApi(params: {
  layerName: string;
  visParams: Record<string, unknown>;
}): Promise<{ ok: boolean; layer: GeoLayer; layers: GeoLayer[] }> {
  return fetchJson(`${ENGINE_URL}/gee/update-vis`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function convertGeeJsToPyApi(code: string): Promise<{ ok: boolean; code: string }> {
  return fetchJson(`${ENGINE_URL}/gee/js-to-py`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
}

export async function authenticateGeeApi(params: {
  project?: string;
  proxy?: string;
  force?: boolean;
}): Promise<{ ok: boolean; launched: boolean; message: string }> {
  return fetchJson(`${ENGINE_URL}/gee/authenticate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function testGeeConnectionApi(params: {
  project?: string;
  proxy?: string;
}): Promise<{
  ok: boolean;
  connected: boolean;
  authenticated: boolean;
  project?: string;
  latencyMs?: number;
  message?: string;
  error?: string;
}> {
  return fetchJson(`${ENGINE_URL}/gee/test-connection`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function inspectGeePointApi(params: {
  lon: number;
  lat: number;
  scale?: number;
}): Promise<{ ok: boolean; lon: number; lat: number; layers: Record<string, Record<string, unknown>> }> {
  return fetchJson(`${ENGINE_URL}/gee/inspect-point`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function exportGeeGeoTiffApi(params: {
  layerName: string;
  bounds?: [number, number, number, number];
  scale?: number;
}): Promise<{ ok: boolean; path: string; layers: GeoLayer[] }> {
  return fetchJson(`${ENGINE_URL}/gee/export-geotiff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function addCustomTileLayerApi(params: {
  tileUrl: string;
  name: string;
  opacity?: number;
}): Promise<{ ok: boolean; layer: GeoLayer; layers: GeoLayer[] }> {
  return fetchJson(`${ENGINE_URL}/analysis/add-tile-layer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

/* --------------------- Real Multi-Band Remote Sensing API --------------------- */

export async function restyleRasterLayerApi(params: {
  layerName: string;
  renderMode: 'rgb' | 'single';
  rgbBands?: number[];
  stretch?: 'p2_98' | 'p1_99' | 'minmax' | 'std2' | 'std3';
  band?: number;
  cmap?: string;
  rampColors?: string[];
  gamma?: number;
  invert?: boolean;
}): Promise<{ ok: boolean; layer: GeoLayer; layers: GeoLayer[] }> {
  return fetchJson(`${ENGINE_URL}/rs/raster-style`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function inspectPixelSpectrumApi(params: {
  layerName?: string;
  lon: number;
  lat: number;
}): Promise<PixelSpectrumResult> {
  return fetchJson(`${ENGINE_URL}/rs/pixel-spectrum`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function computeRsIndexApi(params: {
  rasterLayer: string;
  operation: 'NDVI' | 'NDWI' | 'MNDWI' | 'NDBI' | 'EVI' | 'BSI' | 'PCA1' | 'TEXTURE';
  bandMap?: { blue?: number; green?: number; red?: number; nir?: number; swir?: number };
  outputName?: string;
}): Promise<{ ok: boolean; layer: GeoLayer; layers: GeoLayer[]; generatedCode: string; vaultItem?: VaultItem }> {
  return fetchJson(`${ENGINE_URL}/rs/compute-index`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function runRsClassificationApi(params: {
  rasterLayer: string;
  mode: 'lcz' | 'lulc';
  classifier: 'rf' | 'xgb' | 'svm' | 'mlp';
  roiLayerName?: string;
  roiGeojson?: Record<string, unknown>;
  classField?: string;
  addIndices?: boolean;
  postFilter?: boolean;
  vectorize?: boolean;
  outputName?: string;
}): Promise<{
  ok: boolean;
  mode: string;
  classifier: string;
  oa: number;
  kappa: number;
  trainPixels: number;
  valPixels: number;
  features: string[];
  classStats: Array<{ classId: number; className: string; color: string; pixels: number; areaKm2: number; percent: number; pa: number; ua: number; f1: number }>;
  confusionMatrix: number[][];
  figure: import('./types').ScientificFigure;
  layer: GeoLayer;
  vectorLayerName?: string | null;
  layers: GeoLayer[];
  generatedCode: string;
  vaultItem?: VaultItem;
}> {
  return fetchJson(`${ENGINE_URL}/rs/classify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function runRsSegmentationApi(params: {
  rasterLayer: string;
  task: 'semantic_seg' | 'object_detect';
  modelSource: 'unet_roi' | 'custom_weights';
  weightsPath?: string;
  roiLayerName?: string;
  roiGeojson?: Record<string, unknown>;
  classField?: string;
  tileSize?: number;
  overlap?: number;
  epochs?: number;
  device?: 'auto' | 'cpu';
  vectorize?: boolean;
  outputName?: string;
}): Promise<{
  ok: boolean;
  task: string;
  model: string;
  device: string;
  lossHistory: number[];
  accHistory: number[];
  objectCount: number;
  figure?: import('./types').ScientificFigure | null;
  layer: GeoLayer;
  vectorLayerName?: string | null;
  layers: GeoLayer[];
  generatedCode: string;
  vaultItem?: VaultItem;
}> {
  return fetchJson(`${ENGINE_URL}/rs/segment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

/* --------------------- Results Vault (右侧结果仓库) API --------------------- */

export async function listVaultItemsApi(category = 'all', q = ''): Promise<VaultItem[]> {
  const qs = new URLSearchParams();
  if (category && category !== 'all') qs.set('category', category);
  if (q.trim()) qs.set('q', q.trim());
  const data = await fetchJson<{ items: VaultItem[] }>(`${ENGINE_URL}/vault/items${qs.toString() ? `?${qs}` : ''}`);
  return data.items || [];
}

export async function getVaultItemDetailApi(id: string): Promise<VaultItemDetail> {
  const data = await fetchJson<{ item: VaultItemDetail }>(`${ENGINE_URL}/vault/item?id=${encodeURIComponent(id)}`);
  return data.item;
}

export async function saveVaultItemApi(payload: {
  title: string;
  category: string;
  summary?: string;
  filePath?: string;
  layerName?: string;
  layerType?: string;
  previewDataUrl?: string;
  metrics?: Record<string, unknown>;
  sourceCode?: string;
  language?: string;
  tags?: string[];
}): Promise<VaultItem> {
  const data = await fetchJson<{ item: VaultItem }>(`${ENGINE_URL}/vault/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return data.item;
}

export async function updateVaultItemApi(payload: {
  id: string;
  title?: string;
  starred?: boolean;
  tags?: string[];
}): Promise<VaultItem> {
  const data = await fetchJson<{ item: VaultItem }>(`${ENGINE_URL}/vault/update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return data.item;
}

export async function deleteVaultItemApi(id: string): Promise<{ ok: boolean }> {
  return fetchJson(`${ENGINE_URL}/vault/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  });
}

export async function loadVaultItemToMapApi(id: string): Promise<{ ok: boolean; layer: GeoLayer; layers: GeoLayer[] }> {
  return fetchJson(`${ENGINE_URL}/vault/load-to-map`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  });
}

export async function exportVaultZipApi(ids: string[]): Promise<{
  ok: boolean;
  filename: string;
  mime: string;
  contentBase64: string;
  count: number;
}> {
  return fetchJson(`${ENGINE_URL}/vault/export-zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
}

/* --------------------- Blender 3D MCP Live API --------------------- */

export async function getBlenderSceneScriptApi(params: {
  sceneType?: 'radiative_transfer' | 'lcz_canyon' | 'sar_geometry';
  params?: Record<string, unknown>;
  layerPath?: string;
  layerName?: string;
}): Promise<{ ok: boolean; code: string; blenderPath?: string | null }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/blender/script`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function renderBlenderSceneApi(params: {
  sceneType?: 'radiative_transfer' | 'lcz_canyon' | 'sar_geometry';
  params?: Record<string, unknown>;
  customCode?: string;
}): Promise<{ ok: boolean; imageDataUrl?: string; outputPath?: string; code: string; error?: string; stdout?: string }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/blender/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function exportOfficeReportApi(params: {
  format: 'docx' | 'xlsx';
  title?: string;
  layerName?: string;
  summaryText?: string;
}): Promise<{ ok: boolean; filename: string; mime: string; contentBase64: string }> {
  return fetchJson(`${ENGINE_URL}/export/office`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export function triggerBase64Download(filename: string, mime: string, b64: string): void {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function triggerTextDownload(filename: string, text: string, mime = 'text/markdown;charset=utf-8'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ---------------- Upgradable 5-Category Toolbox & Layer Quick Stats API ---------------- */

export async function getToolboxCatalogApi(): Promise<import('./types').ToolboxCatalogResponse> {
  return fetchJson(`${ENGINE_URL}/toolbox/catalog`);
}

/* ---------------- ArcGIS Pro Native Coordinate Systems (CRS catalog) ---------------- */
let crsCatalogCache: import('./types').CrsCatalogResponse | null = null;
let crsCatalogPromise: Promise<import('./types').CrsCatalogResponse> | null = null;

export async function getCrsCatalogApi(force = false): Promise<import('./types').CrsCatalogResponse> {
  if (crsCatalogCache && !force) return crsCatalogCache;
  if (!crsCatalogPromise || force) {
    crsCatalogPromise = fetchJson<import('./types').CrsCatalogResponse>(`${ENGINE_URL}/crs/catalog`).then((data) => {
      crsCatalogCache = data;
      return data;
    });
  }
  return crsCatalogPromise;
}

export async function resolveCrsApi(value: string): Promise<{ ok: boolean; input: string; label: string; resolved: string }> {
  return fetchJson(`${ENGINE_URL}/crs/resolve?value=${encodeURIComponent(value)}`);
}

export async function renderToolboxCodeApi(
  toolId: string,
  params: Record<string, unknown>,
  code?: string
): Promise<{ ok: boolean; toolId: string; toolName: string; code: string; bodyCode: string }> {
  return fetchJson(`${ENGINE_URL}/toolbox/render-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ toolId, params, code }),
  });
}

export type StudioJob = {id:string;phase:string;elapsed:number;status:string;error?:string};
type JobResponse<T> = StudioJob & {result?:T};
function jobUpdate(job:StudioJob|null) {window.dispatchEvent(new CustomEvent('gis-job',{detail:job}));}
const postJob = <T>(path:string,body:object)=>fetchJson<T>(ENGINE_URL+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
export const cancelJob=(id:string)=>postJob('/jobs/cancel',{id});
let activeJob=false;
export async function followActiveJob(initial:StudioJob,changed:(job:StudioJob|null)=>void, stopped:()=>boolean){
  let job=initial;
  while(!stopped() && ['running','cancelling','committing'].includes(job.status)){
    changed(job);
    await new Promise(r=>setTimeout(r,650));
    if(stopped())return;
    job=await fetchJson<StudioJob>(ENGINE_URL+'/jobs/status?id='+encodeURIComponent(job.id));
  }
  if(stopped())return;
  if(job.status==='failed')throw new Error(job.error||'上次任务执行失败');
  return loadProject();
}
async function runJob<T>(kind:string,payload:object):Promise<T>{
  if(activeJob)throw new Error('请等待当前任务完成或取消。');
  activeJob=true;
  try {
    let job=await postJob<JobResponse<T>>('/jobs/start',{kind,payload});
    while (['running','cancelling','committing'].includes(job.status)) {
      jobUpdate(job);
      await new Promise(r=>setTimeout(r,500));
      const url = ENGINE_URL+'/jobs/status?id='+encodeURIComponent(job.id);
      for (let retry=0; ; retry++) {
        try {
          job=await fetchJson<JobResponse<T>>(url);
          break;
        } catch (error) {
          if (retry >= 2 || !(error instanceof TypeError || error instanceof SyntaxError)) throw error;
          await new Promise(r=>setTimeout(r,500*(retry+1)));
        }
      }
    }
    if(job.status!=='done' || !job.result)throw new Error(job.error||'任务执行失败');
    return job.result;
  } finally {activeJob=false;jobUpdate(null);}
}
export function readTableFields(path: string) {
  return fetchJson<{ columns: string[]; numericColumns: string[] }>(ENGINE_URL + '/toolbox/table-fields', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
  });
}

export async function runToolboxToolApi(payload: {
  replay?: boolean;
  environment?: { export: boolean; prefix: string };
  toolId: string;
  params: Record<string, unknown>;
  code?: string;
}): Promise<import('./types').ToolboxRunResult> {
  return runJob('tool',payload);
}

export async function saveToolboxOverrideApi(
  toolId: string,
  code: string
): Promise<{ ok: boolean; tool: import('./types').ToolboxToolDef; catalog: import('./types').ToolboxCatalogResponse }> {
  return fetchJson(`${ENGINE_URL}/toolbox/save-override`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ toolId, code, updatedBy: 'user' }),
  });
}

export async function resetToolboxOverrideApi(
  toolId: string
): Promise<{ ok: boolean; tool: import('./types').ToolboxToolDef; catalog: import('./types').ToolboxCatalogResponse }> {
  return fetchJson(`${ENGINE_URL}/toolbox/reset-override`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ toolId }),
  });
}

export async function saveCustomToolboxToolApi(payload: {
  id?: string;
  name: string;
  nameEn?: string;
  category: import('./types').ToolboxCategoryId;
  subcategory?: string;
  desc?: string;
  paramsSchema?: import('./types').ToolboxParamSpec[];
  code: string;
  author?: string;
}): Promise<{ ok: boolean; tool: import('./types').ToolboxToolDef; catalog: import('./types').ToolboxCatalogResponse }> {
  return fetchJson(`${ENGINE_URL}/toolbox/custom/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function deleteCustomToolboxToolApi(
  toolId: string
): Promise<{ ok: boolean; deletedId: string; catalog: import('./types').ToolboxCatalogResponse }> {
  return fetchJson(`${ENGINE_URL}/toolbox/custom/${encodeURIComponent(toolId)}`, {
    method: 'DELETE',
  });
}

export async function getLayerQuickStatsApi(
  layerId: string,
  opts: { field?: string; yField?: string; band?: number; bins?: number } = {}
): Promise<import('./types').QuickLayerStatsResponse> {
  const qs = new URLSearchParams();
  if (opts.field) qs.set('field', opts.field);
  if (opts.yField) qs.set('yField', opts.yField);
  if (opts.band != null) qs.set('band', String(opts.band));
  if (opts.bins != null) qs.set('bins', String(opts.bins));
  return fetchJson(`${ENGINE_URL}/layers/${encodeURIComponent(layerId)}/quick-stats${qs.toString() ? `?${qs}` : ''}`);
}

export interface MhLayerAnalyticsResponse {
  ok: boolean;
  layerId: string;
  layerName: string;
  layerType: 'vector' | 'raster';
  mode?: string;
  allFields?: string[];
  numericFields?: string[];
  categoricalFields?: string[];
  activeField?: string;
  yField?: string;
  groupField?: string;
  bandCount?: number;
  bandNames?: string[];
  activeBand?: number;
  dataKind?: string;
  analyticsSpec: Record<string, unknown>;
}

export async function getLayerMhAnalyticsApi(
  layerId: string,
  opts: {
    mode?: 'auto' | 'distribution' | 'correlation' | 'category';
    field?: string;
    yField?: string;
    groupField?: string;
    fields?: string[];
    band?: number;
    bins?: number;
    dataKind?: 'auto' | 'continuous' | 'categorical';
    where?: string;
  } = {}
): Promise<MhLayerAnalyticsResponse> {
  const qs = new URLSearchParams();
  if (opts.mode) qs.set('mode', opts.mode);
  if (opts.field) qs.set('field', opts.field);
  if (opts.yField) qs.set('yField', opts.yField);
  if (opts.groupField) qs.set('groupField', opts.groupField);
  if (opts.fields && opts.fields.length) qs.set('fields', opts.fields.join(','));
  if (opts.band != null) qs.set('band', String(opts.band));
  if (opts.bins != null) qs.set('bins', String(opts.bins));
  if (opts.dataKind) qs.set('dataKind', opts.dataKind);
  if (opts.where) qs.set('where', opts.where);
  return fetchJson(`${ENGINE_URL}/layers/${encodeURIComponent(layerId)}/mh-analytics${qs.toString() ? `?${qs}` : ''}`);
}

export async function exportMhFigureApi(payload: {
  format: 'pdf' | 'png' | 'tiff';
  svg: string;
  widthMm?: number;
  heightMm?: number;
  dpi?: number;
  defaultName?: string;
}): Promise<{ ok: boolean; filename: string; mime: string; contentBase64: string; elements?: number }> {
  return fetchJson(`${ENGINE_URL}/mh-analytics/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/* ------------------ 3D Model Gallery & Pop-Out Workbench APIs ------------------ */

export async function listAnalyticsModelsApi(): Promise<import('./types').AnalyticsModelsCatalogResponse> {
  return fetchJson(`${ENGINE_URL}/analytics/models`);
}

export async function runAnalyticsModelApi(payload: {
  modelId: string;
  params: Record<string, unknown>;
  code?: string;
}): Promise<import('./types').AnalyticsModelRunResult> {
  return runJob('model',payload);
}

export async function saveAnalyticsModelOverrideApi(
  modelId: string,
  code: string
): Promise<{ ok: boolean; model: import('./types').AnalyticsModelDef }> {
  return fetchJson(`${ENGINE_URL}/analytics/models/save-override`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ modelId, code }),
  });
}

export async function resetAnalyticsModelOverrideApi(
  modelId: string
): Promise<{ ok: boolean; model: import('./types').AnalyticsModelDef }> {
  return fetchJson(`${ENGINE_URL}/analytics/models/reset-override`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ modelId }),
  });
}

/* ------------------ Remote Explorer (SSH + WSL) APIs ------------------ */

export async function listRemoteSshHostsApi(): Promise<{
  ok: boolean;
  configPath: string;
  sshAvailable: boolean;
  hosts: import('./types').RemoteSshHost[];
}> {
  return fetchJson(`${ENGINE_URL}/remote/ssh/hosts`);
}

export async function readSshConfigRawApi(): Promise<{ ok: boolean; path: string; exists: boolean; content: string }> {
  return fetchJson(`${ENGINE_URL}/remote/ssh/config-raw`);
}

export async function saveSshConfigRawApi(content: string): Promise<{ ok: boolean; path: string; hosts: import('./types').RemoteSshHost[] }> {
  return fetchJson(`${ENGINE_URL}/remote/ssh/config-raw`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
}

export async function upsertRemoteSshHostApi(host: {
  alias: string;
  hostName: string;
  user?: string;
  port?: number;
  identityFile?: string;
  proxyJump?: string;
}): Promise<{ ok: boolean; alias: string; hosts: import('./types').RemoteSshHost[] }> {
  return fetchJson(`${ENGINE_URL}/remote/ssh/hosts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(host),
  });
}

export async function deleteRemoteSshHostApi(alias: string): Promise<{ ok: boolean; hosts: import('./types').RemoteSshHost[] }> {
  return fetchJson(`${ENGINE_URL}/remote/ssh/hosts/${encodeURIComponent(alias)}`, { method: 'DELETE' });
}

export async function probeRemoteSshHostApi(alias: string): Promise<{
  ok: boolean;
  alias: string;
  elapsedMs: number;
  info: Record<string, string>;
  stdout: string;
  stderr: string;
  hint?: string;
}> {
  return fetchJson(`${ENGINE_URL}/remote/ssh/probe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ alias }),
  });
}

export async function listRemoteSshDirApi(alias: string, path = '~'): Promise<{
  ok: boolean;
  alias: string;
  cwd: string;
  entries: import('./types').RemoteDirEntry[];
  error?: string;
}> {
  return fetchJson(`${ENGINE_URL}/remote/ssh/ls`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ alias, path }),
  });
}

export async function execRemoteSshApi(alias: string, command: string, cwd?: string): Promise<{
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  elapsedMs: number;
}> {
  return fetchJson(`${ENGINE_URL}/remote/ssh/exec`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ alias, command, cwd }),
  });
}

export async function runScriptOnSshApi(payload: {
  alias: string;
  scriptName: string;
  content: string;
  pythonBin?: string;
  remoteDir?: string;
}): Promise<{ ok: boolean; remoteFile?: string; exitCode: number; stdout: string; stderr: string; elapsedMs: number }> {
  return fetchJson(`${ENGINE_URL}/remote/ssh/run-script`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function listRemoteWslDistrosApi(): Promise<{
  ok: boolean;
  wslAvailable: boolean;
  distros: import('./types').RemoteWslDistro[];
  message?: string;
  error?: string;
}> {
  return fetchJson(`${ENGINE_URL}/remote/wsl/distros`);
}

export async function remoteWslActionApi(
  distro: string,
  action: 'probe' | 'start' | 'terminate' | 'ls',
  path = '~'
): Promise<{
  ok: boolean;
  distro: string;
  info?: Record<string, string>;
  cwd?: string;
  entries?: import('./types').RemoteDirEntry[];
  distros?: import('./types').RemoteWslDistro[];
  stdout?: string;
  stderr?: string;
  error?: string;
}> {
  return fetchJson(`${ENGINE_URL}/remote/wsl/action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ distro, action, path }),
  });
}

export async function execRemoteWslApi(distro: string, command: string, cwd?: string): Promise<{
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  elapsedMs: number;
}> {
  return fetchJson(`${ENGINE_URL}/remote/wsl/exec`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ distro, command, cwd }),
  });
}

export async function runScriptInWslApi(payload: {
  distro: string;
  scriptName: string;
  content: string;
  pythonBin?: string;
}): Promise<{ ok: boolean; remoteFile?: string; exitCode: number; stdout: string; stderr: string; elapsedMs: number }> {
  return fetchJson(`${ENGINE_URL}/remote/wsl/run-script`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/* --------------------------- Local User Accounts --------------------------- */

export type AuthAccountType = 'username' | 'phone' | 'email' | 'qq' | 'wechat';

export interface UserProfile {
  id: string;
  username: string;
  account?: string;
  accountType?: AuthAccountType;
  displayName: string;
  bio: string;
  avatar: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AuthResult {
  ok: boolean;
  token: string;
  user: UserProfile;
}

function authHeaders(token?: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

export async function registerUserApi(payload: {
  accountType: AuthAccountType;
  account: string;
  password: string;
  displayName?: string;
}): Promise<AuthResult> {
  return fetchJson<AuthResult>(`${AGENT_BRIDGE_URL}/auth/register`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
}

export async function loginUserApi(payload: { account: string; password: string }): Promise<AuthResult> {
  return fetchJson<AuthResult>(`${AGENT_BRIDGE_URL}/auth/login`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
}

export async function getCurrentUserApi(token: string): Promise<{ ok: boolean; user: UserProfile }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/auth/me`, { headers: authHeaders(token) });
}

export async function logoutUserApi(token: string): Promise<{ ok: boolean }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/auth/logout`, {
    method: 'POST',
    headers: authHeaders(token),
    body: '{}',
  });
}

export async function updateUserProfileApi(
  token: string,
  payload: { displayName?: string; bio?: string; avatar?: string }
): Promise<{ ok: boolean; user: UserProfile }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/auth/profile`, {
    method: 'PATCH',
    headers: authHeaders(token),
    body: JSON.stringify(payload),
  });
}

/* ------------------------- QQ / WeChat OAuth login ------------------------- */

export type OAuthProviderKey = 'qq' | 'wechat';

export interface OAuthProviderConfig {
  provider: OAuthProviderKey;
  configured: boolean;
  appId: string;
  redirectUri: string;
  hasSecret: boolean;
}

export interface OAuthStartResult {
  ok: boolean;
  provider?: OAuthProviderKey;
  state?: string;
  url?: string;
  redirectUri?: string;
  needsConfig?: boolean;
  code?: string;
  message?: string;
  error?: string;
  providers?: Record<OAuthProviderKey, OAuthProviderConfig>;
}

export async function startOAuthLoginApi(provider: OAuthProviderKey, mode: 'qr' | 'browser' = 'qr'): Promise<OAuthStartResult> {
  return fetchJson<OAuthStartResult>(`${AGENT_BRIDGE_URL}/auth/oauth/start`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ provider, mode }),
  });
}

export async function getOAuthLoginStatusApi(state: string): Promise<{
  ok: boolean;
  status: 'pending' | 'ok' | 'error' | 'expired';
  token?: string;
  user?: UserProfile;
  message?: string;
}> {
  return fetchJson(`${AGENT_BRIDGE_URL}/auth/oauth/status?state=${encodeURIComponent(state)}`, {
    headers: authHeaders(),
  });
}

export async function completeOAuthLoginApi(provider: OAuthProviderKey, callbackUrl: string): Promise<AuthResult> {
  return fetchJson<AuthResult>(`${AGENT_BRIDGE_URL}/auth/oauth/complete`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ provider, callbackUrl }),
  });
}

export async function getOAuthConfigApi(): Promise<{ ok: boolean; providers: Record<OAuthProviderKey, OAuthProviderConfig> }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/auth/oauth/config`, { headers: authHeaders() });
}

export async function saveOAuthConfigApi(payload: {
  provider: OAuthProviderKey;
  appId: string;
  appSecret: string;
  redirectUri: string;
}): Promise<{ ok: boolean; providers: Record<OAuthProviderKey, OAuthProviderConfig> }> {
  return fetchJson(`${AGENT_BRIDGE_URL}/auth/oauth/config`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
}

/* ==================== Scientific Research Lab APIs (Samples / DataHub / Workflow / Accuracy) ==================== */

export interface SampleClassStat {
  classId: number;
  name: string;
  color: string;
  sampleCount: number;
  pixelCount: number;
  areaKm2: number;
  meanSpectrum: number[];
  stdSpectrum: number[];
}

export interface SampleSeparabilityResult {
  ok: boolean;
  hasRaster: boolean;
  rasterName?: string | null;
  bandNames: string[];
  classStats: SampleClassStat[];
  jmLabels: string[];
  jmMatrix: number[][];
  minJm?: number | null;
  balanceScore: number;
  note: string;
}

export async function computeSampleSeparabilityApi(payload: {
  samples: Array<Record<string, unknown>>;
  classes: Array<{ id: number; name: string; color: string }>;
  rasterLayerId?: string | null;
}): Promise<SampleSeparabilityResult> {
  return fetchJson(`${ENGINE_URL}/samples/separability`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function exportTrainingSamplesApi(payload: {
  samples: Array<Record<string, unknown>>;
  classes: Array<{ id: number; name: string; color: string }>;
  format: 'gpkg' | 'geojson' | 'shp' | 'geotiff_mask' | 'coco' | 'yolo';
  name: string;
  rasterLayerId?: string | null;
  loadToMap?: boolean;
}): Promise<{ ok: boolean; format: string; path: string; count: number; message: string; layers: import('./types').GeoLayer[] }> {
  return fetchJson(`${ENGINE_URL}/samples/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export interface PublicDataScene {
  id: string;
  title: string;
  datetime: string;
  cloudCover: number | null;
  collection: string;
  bbox: number[];
  thumbnail: string | null;
  assetUrl: string | null;
  osmCategory?: string;
  bands: string[];
  geometry?: Record<string, unknown>;
}

export interface PublicDataSearchResult {
  ok: boolean;
  online: boolean;
  source: string;
  collectionLabel?: string;
  items: PublicDataScene[];
  pythonScript: string;
  message: string;
}

export async function searchPublicDatasetsApi(payload: {
  source: 'sentinel2' | 'landsat' | 'cop_dem' | 'worldcover' | 'osm';
  bbox: [number, number, number, number];
  startDate?: string;
  endDate?: string;
  maxCloud?: number;
  osmCategory?: string;
  limit?: number;
}): Promise<PublicDataSearchResult> {
  return fetchJson(`${ENGINE_URL}/datahub/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function fetchPublicDatasetApi(payload: {
  source: string;
  bbox: [number, number, number, number];
  osmCategory?: string;
  mode?: 'clip' | 'footprint';
  sceneId?: string;
  assetUrl?: string | null;
  datetime?: string;
  cloudCover?: number | null;
  geometry?: Record<string, unknown>;
}): Promise<{ ok: boolean; path?: string; count?: number; message: string; layers: import('./types').GeoLayer[] }> {
  return fetchJson(`${ENGINE_URL}/datahub/fetch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export interface WorkflowNode {
  id: string;
  type: string;
  category: 'input' | 'prep' | 'feature' | 'ml' | 'eval' | 'output';
  label: string;
  x: number;
  y: number;
  params: Record<string, unknown>;
}

export interface WorkflowEdge {
  targetKey?: string;
  id: string;
  source: string;
  target: string;
}

export async function compileWorkflowApi(payload: {
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}): Promise<{ ok: boolean; code: string; order: string[] }> {
  return fetchJson(`${ENGINE_URL}/workflow/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function runWorkflowApi(payload: {
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}): Promise<{
  ok: boolean;
  nodeResults: Array<{ nodeId: string; label: string; status: 'done' | 'error' | 'skipped'; elapsedMs: number; summary: string }>;
  error?:string; reports?:import('./types').AnalyticsResultPayload[];
  code: string;
  layers: import('./types').GeoLayer[];
}> {
  return runJob('workflow',payload);
}

export async function aiGenerateWorkflowApi(prompt: string): Promise<{
  ok: boolean;
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}> {
  return fetchJson(`${ENGINE_URL}/workflow/ai-generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
}

export interface ConfusionAccuracyResult {
  ok: boolean;
  sourceDesc: string;
  totalSamples: number;
  labels: string[];
  matrix: number[][];
  oa: number;
  kappa: number;
  macroF1: number;
  weightedF1: number;
  perClass: Array<{
    label: string;
    support: number;
    predicted: number;
    pa: number;
    ua: number;
    f1: number;
    omission: number;
    commission: number;
  }>;
  latexTable: string;
  markdownTable: string;
}

export async function computeConfusionAccuracyApi(payload: {
  layerId?: string;
  trueField?: string;
  predField?: string;
  rasterPredLayerId?: string;
}): Promise<ConfusionAccuracyResult> {
  return fetchJson(`${ENGINE_URL}/accuracy/confusion`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export interface SpatialCvResult {
  ok: boolean;
  sourceDesc: string;
  nSamples: number;
  kFolds: number;
  blockGrid: number;
  randomCv: { r2: number; rmse: number; mae: number; folds: Array<{ fold: number; r2: number; rmse: number }> };
  spatialCv: { r2: number; rmse: number; mae: number; folds: Array<{ fold: number; r2: number; rmse: number }> };
  leakageGapR2: number;
  moran: { I: number; expectedI: number; zScore: number; pValue: number; significant?: boolean; points: Array<{ x: number; y: number }> };
  riskLevel: 'high' | 'medium' | 'low';
  verdict: string;
}

export async function computeSpatialCvApi(payload: {
  layerId?: string;
  targetField?: string;
  featureFields?: string[];
  kFolds?: number;
  blockGrid?: number;
  modelType?: 'rf' | 'ridge' | 'gbr';
}): Promise<SpatialCvResult> {
  return fetchJson(`${ENGINE_URL}/accuracy/spatial-cv`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function exportReproBundleApi(payload: {
  title: string;
  randomSeed: number;
  accuracySummary?: Record<string, unknown>;
  spatialCvSummary?: Record<string, unknown>;
  scriptCode?: string;
  notes?: string;
}): Promise<{
  ok: boolean;
  filename: string;
  path: string;
  sizeBytes: number;
  base64Zip: string;
  methodsDraftZh: string;
  methodsDraftEn: string;
}> {
  return fetchJson(`${ENGINE_URL}/accuracy/repro-bundle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}
