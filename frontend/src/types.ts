export type ColorRampId = string;
export type ClassificationMethod = 'quantile' | 'equal' | 'jenks' | 'stddev' | 'geometric';
export type VectorLineStyle = 'solid' | 'dash' | 'dot' | 'dashdot' | 'longdash';
export type VectorPointShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'star';

export interface LayerStyle {
  color: string;
  strokeColor?: string;
  opacity: number;
  strokeWidth: number;
  strokeOpacity?: number;
  lineStyle?: VectorLineStyle;
  pointSize?: number;
  pointShape?: VectorPointShape;
  pointStrokeColor?: string;
  mode: 'solid' | 'graduated' | 'unique' | 'raster' | 'tile';
  field?: string | null;
  ramp?: ColorRampId | string;
  invertRamp?: boolean;
  method?: ClassificationMethod;
  classes?: number;
  extrudeField?: string | null;
  extrudeScale?: number;
  extrudeCurve?: 'linear' | 'sqrt' | 'log';
  // 栅格渲染参数（单波段 / RGB）
  rasterMode?: 'single' | 'rgb';
  rasterBand?: number;
  rgbBands?: number[];
  rasterCmap?: string;
  rasterStretch?: 'p2_98' | 'p1_99' | 'minmax' | 'std2' | 'std3';
  rasterGamma?: number;
  rasterInvert?: boolean;
}

export interface CatalogNode {
  name: string;
  path: string;
  subLayer?: string;
  kind: 'folder' | 'vector' | 'raster' | 'gdb' | 'table';
  ext: string;
  size: number;
  children?: CatalogNode[];
}

export interface CatalogResult {
  root: string;
  name: string;
  totalDatasets: number;
  tree: CatalogNode[];
}

export interface RasterLegendStop {
  value: number;
  color: string;
  label?: string;
  pixels?: number;
}

export interface RasterStats {
  min: number;
  max: number;
  mean: number;
  std: number;
  p02: number;
  p98: number;
  width: number;
  height: number;
  cmap: string;
  renderMode?: 'rgb' | 'single' | 'categorical';
  rgbBands?: number[];
  stretch?: string;
  bandCount?: number;
  bandNames?: string[];
  legend: RasterLegendStop[];
  histogram: Array<{ binStart: number; binEnd: number; count: number }>;
}

export interface SpatialReference {
  code: string|null; name:string; kind:'projected'|'geographic'; datum:string|null; unit:string; axes:string[]; wkt:string; origin:string; warnings:string[];
}
export interface GeoLayer {
  pendingTile?: boolean;
  geeLayer?: boolean;
  spatialReference?:SpatialReference;
  id: string;
  name: string;
  layerType: 'vector' | 'raster' | 'tile' | 'table';
  visible: boolean;
  geomType: 'point' | 'line' | 'polygon' | 'mixed' | 'raster' | 'tile' | 'table';
  crs: string;
  featureCount: number;
  bounds: [number, number, number, number] | null;
  columns: string[];
  numericColumns?: string[];
  columnStats?: Record<string, { min: number; max: number; mean: number; std: number }>;
  rows: Record<string, unknown>[];
  style: LayerStyle;
  dataKind?: string;
  message?: string;
  tileUrl?: string;
  geojson?: {
    type: 'FeatureCollection';
    features: Array<{
      type: 'Feature';
      id?: number;
      properties: Record<string, unknown>;
      geometry: {
        type: string;
        coordinates: unknown;
      };
    }>;
  };
  raster?: {
    imageUrl: string;
    stats: RasterStats;
  };
}

export interface EngineStatus {
  status: string;
  python: string;
  geopandas: string;
  shapely: string;
  pyproj: string;
  rasterio: string | null;
  layerCount: number;
  activePythonPath?: string;
  activeRPath?: string;
}

export interface WorkspaceVariable {
  name: string;
  type: string;
  size: string;
  preview: string;
}

export interface ExecuteResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  error: string | null;
  elapsedMs: number;
  layers: GeoLayer[];
  images?: string[];
  workspace?: WorkspaceVariable[];
  interpreter?: string;
  mapViewHint?: {
    center?: [number, number];
    bounds?: [number, number, number, number];
    zoom?: number;
    basemap?: string;
    geeUsed?: boolean;
  } | null;
}

export interface PythonEnvironment {
  id: string;
  path: string;
  version: string;
  kind: 'anaconda' | 'conda' | 'arcgis' | 'qgis' | 'venv' | 'system' | string;
  envName: string;
  displayName: string;
  isEngineDefault: boolean;
  hasGeopandas: boolean;
  hasJupyter: boolean;
  hasMatplotlib: boolean;
  jupyterKernels?: string[];
}

export interface JupyterKernelSpec {
  name: string;
  displayName: string;
  language: string;
  pythonPath: string;
  resourceDir: string;
}

export interface REnvironment {
  id: string;
  path: string;
  version: string;
  displayName: string;
  packages: string[];
  hasSf: boolean;
  hasTerra: boolean;
  hasGgplot2: boolean;
}

export interface LocalEnvironments {
  pythonEnvironments: PythonEnvironment[];
  jupyterKernels: JupyterKernelSpec[];
  rEnvironments: REnvironment[];
  jupyterAvailable: boolean;
  rAvailable: boolean;
  activePythonPath: string;
  activeRPath: string;
}

export interface ScriptEntry {
  name: string;
  path: string;
  size: number;
  kind?: string;
  coderKind?: 'trae' | 'qoder' | 'codex' | 'claude' | 'antigravity' | null;
}

export interface OpenTab {
  name: string;
  content: string;
  dirty: boolean;
}

/* ------------------ Monster Hero Agent Kernel Types ------------------ */

export type ModelProtocol =
  | 'openai-completions'
  | 'openai-responses'
  | 'ollama-chat'
  | 'anthropic-messages'
  | 'google-generative-ai';

export type ModelServiceType = 'cloud' | 'relay' | 'local';
export type ThinkingEffort = 'auto' | 'none' | 'low' | 'medium' | 'high';
export type PermissionMode = 'ask' | 'assist' | 'full';
export type HarnessId = 'deepseek' | 'codex';
export type FollowUpBehavior = 'steer' | 'followUp';

export interface AgentPreferences {
  showUsage: boolean;
  showContextUsage: boolean;
  colorfulWidgets: boolean;
  showWeather: boolean;
  weatherCity: string;
  followUpBehavior: FollowUpBehavior;
  speechLanguage: string;
}

export interface WeatherInfo {
  city: string;
  admin?: string;
  temperature: number | null;
  humidity: number | null;
  windSpeed: number | null;
  weatherCode: number;
  updatedAt: string;
}

export interface AttachmentUploadResult {
  id: string;
  fileName: string;
  path: string;
  sizeBytes: number;
  isImage: boolean;
}

export interface WorkProject {
  id: string;
  name: string;
  researchRoot: string;
  geodatabases?: string[];
}

export interface CodexAccountStatus {
  signedIn?: boolean;
  plan?: string;
  email?: string;
  models?: Array<{ id: string; isDefault?: boolean; efforts?: string[] }>;
  limits?: {
    primary?: { usedPercent?: number; windowDurationMins?: number; resetsAt?: number };
    secondary?: { usedPercent?: number; windowDurationMins?: number; resetsAt?: number };
  };
}

export interface ModelCostConfig {
  currency: '$' | '¥' | '€';
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite?: number;
}

export interface ModelProfile {
  profileId: string;
  profileName: string;
  serviceType: ModelServiceType;
  preset?: string;
  provider: string;
  modelId: string;
  baseUrl: string;
  apiKey: string;
  api: ModelProtocol;
  contextWindow: number;
  maxTokens: number;
  thinking: ThinkingEffort;
  supportsImages: boolean | null;
  cost?: ModelCostConfig;
}

export interface AgentSettingsData {
  harness: HarnessId;
  permissionMode: PermissionMode;
  activeProfileId: string | null;
  profiles: ModelProfile[];
  mcpServers: McpServerConfig[];
  researchRoot?: string;
  preferences?: AgentPreferences;
}

export interface SkillEntry {
  name: string;
  description?: string;
  enabled: boolean;
  source?: string;
  bundled?: boolean;
}

export interface McpServerConfig {
  name: string;
  type: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  enabled?: boolean;
}

export interface McpServerStatus {
  name: string;
  status: 'connected' | 'disabled' | 'error' | string;
  error?: string;
  tools?: Array<{ name: string; description?: string }>;
  enabled?: boolean;
}

export interface LibraryItem {
  id: string;
  title: string;
  fileName: string;
  kind: 'image' | 'document' | 'table' | 'other';
  sizeBytes: number;
  sha256?: string;
  addedUtc: string;
  path?: string;
  exists?: boolean;
}

export interface ChatReference {
  id: string;
  kind: 'layer' | 'script' | 'library' | 'attachment';
  name: string;
  meta?: string;
  path?: string;
  isImage?: boolean;
}

export interface ToolActivity {
  callId: string;
  name: string;
  source?: 'host' | 'agent';
  arguments?: unknown;
  result?: unknown;
  status: 'running' | 'done' | 'error';
  isError?: boolean;
}

export interface PlanStepItem {
  step: string;
  status: 'pending' | 'in_progress' | 'completed' | string;
}

export interface ApprovalRequestItem {
  approvalId: string;
  toolName: string;
  summary?: string;
  arguments?: unknown;
}

export interface TurnMetrics {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  totalTokens?: number;
  precision?: string;
  cost?: { total?: number; currency?: string; source?: string };
  loopStats?: { cacheHitRatePct?: number };
  context?: {
    contextWindow?: number;
    usage?: { tokens?: number; contextWindow?: number; percent?: number } | null;
  };
}

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  tools?: ToolActivity[];
  plan?: PlanStepItem[];
  metrics?: TurnMetrics;
  references?: ChatReference[];
  codeBlock?: string | null;
  timestamp: string;
}

export interface SavedConversation {
  id: string;
  title: string;
  pinned?: boolean;
  updatedUtc: string;
  sessionFile?: string;
  messages: AgentChatMessage[];
}

export interface AgentBridgeHealth {
  ok: boolean;
  kernelReady: boolean;
  engine: string;
  harness: HarnessId;
  model: ModelProfile | null;
  permissions: { mode: PermissionMode };
  session?: { sessionId?: string; file?: string; cwd?: string } | null;
  lastError?: string | null;
}

export interface ExternalAgentQuotaWindow {
  usedPercent: number;
  remainingPercent: number;
  windowMinutes: number;
  resetsAt: number | null;
}

export interface ExternalAgentQuota {
  available: boolean;
  source: 'live_api' | 'session_cache' | 'none';
  planType?: string | null;
  accountEmail?: string | null;
  primary?: ExternalAgentQuotaWindow | null;
  secondary?: ExternalAgentQuotaWindow | null;
  credits?: { hasCredits: boolean; unlimited: boolean; balance: string } | null;
  contextWindow?: number | null;
  totalTokens?: number | null;
  updatedAt?: string | null;
}

export interface ExternalAgentPlugin {
  id: string;
  name: string;
  vendor: string;
  color: string;
  mode: 'cli_or_api' | 'api';
  descZh: string;
  descEn: string;
  loginUrl: string;
  loginButtonLabel?: string;
  defaultBaseUrl: string;
  defaultModel: string;
  installHint: string;
  enabled: boolean;
  cliDetected: boolean;
  cliPath: string;
  desktopAppPath?: string;
  baseUrl: string;
  modelId: string;
  availableModels?: string[];
  reasoningEffort?: string;
  agentMode?: string;
  nativeModes?: Array<{ id: string; label: string; sub: string }>;
  permissionMode?: string;
  nativePermissions?: Array<{ id: string; label: string; sub: string; color: string }>;
  quota?: ExternalAgentQuota | null;
  proxy?: string;
  hasApiKey: boolean;
  signedIn?: boolean;
  cliSignedIn?: boolean;
  authMethod?: 'cli_oauth' | 'desktop_session' | 'api_key' | 'none';
  accountLabel: string;
}

export interface NativeMcpItem {
  toolsCount?:number;
  hint?:string;
  id: string;
  name: string;
  nameEn: string;
  script: string;
  scriptPath: string;
  descZh: string;
  descEn: string;
  installedLocally: boolean;
  localPath: string;
  enabled: boolean;
}

export interface ScientificFigure {
  id: string;
  title: string;
  category: 'ml' | 'shap' | 'rs' | 'r' | 'python' | 'template';
  imageUrl: string; // data:image/png;base64,... or svg
  svgText?: string;
  sourceCode?: string;
  language?: 'python' | 'r';
  mappedLayerName?: string;
  metricsSummary?: string;
  createdAt: string;
}

export interface MlShapResult {
  ok: boolean;
  modelType: string;
  target: string;
  features: string[];
  sampleCount: number;
  metrics: {
    trainR2: number;
    testR2: number;
    trainRmse: number;
    testRmse: number;
    testMae: number;
  };
  topFeatures: Array<{ feature: string; importance: number; meanAbsShap: number }>;
  figures: ScientificFigure[];
  mappedLayers: string[];
  layers?: GeoLayer[];
  generatedCode?: string;
  shapEngine?: string;
  error?: string;
}

export interface VaultItem {
  id: string;
  title: string;
  category: 'rs_classify' | 'rs_segment' | 'rs_index' | 'fishnet' | 'ml_shap' | 'figure' | '3d_render' | 'blender' | 'spatial' | 'script' | string;
  summary: string;
  createdAt: string;
  starred: boolean;
  tags: string[];
  filePath: string;
  scriptPath: string;
  previewPath: string;
  previewUrl?: string;
  layerName: string;
  layerType: string;
  language: string;
  metrics: Record<string, unknown>;
  files: string[];
  sizeBytes: number;
  hasCode: boolean;
  hasPreview: boolean;
}

export interface VaultItemDetail extends VaultItem {
  sourceCode: string;
  tablePreview?: {
    columns: string[];
    totalRows: number;
    rows: Record<string, unknown>[];
  } | null;
}

export interface PixelSpectrumResult {
  ok: boolean;
  layerName: string;
  lon: number;
  lat: number;
  row: number;
  col: number;
  bands: Array<{
    band: number;
    name: string;
    wavelengthNm: number | null;
    value: number;
    mean3x3: number;
    std3x3: number;
  }>;
  indices: Record<string, number>;
}

export interface DrawnRoiFeature {
  id: string;
  class_id: number;
  class_name: string;
  color: string;
  coordinates: [number, number][];
}

export interface GeeDatasetItem {
  id: string;
  name: string;
  category: string;
  vis: Record<string, unknown>;
  desc: string;
}

/* --------------------- Upgradable 5-Category Toolbox & Analytics --------------------- */

export type ToolboxCategoryId = 'geoai_cv' | 'vector' | 'rs' | 'terrain_3d' | 'analytics' | 'projection' | 'data_analysis';

export interface ToolboxCategory {
  id: ToolboxCategoryId;
  name: string;
  nameEn: string;
  color: string;
  count: number;
}

export interface ToolboxParamOption {
  value: string;
  label: string;
}

export interface ToolboxParamSpec {
  when?: {key: string; values: unknown[]};
  distinct?: boolean;
  numericOnly?: boolean;
  key: string;
  label: string;
  type:
    | 'vector_layer'
    | 'raster_layer'
    | 'layer'
    | 'field'
    | 'fields_multi'
    | 'table_path'
    | 'number'
    | 'text'
    | 'select'
    | 'boolean'
    | 'crs';
  required?: boolean;
  default?: unknown;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  sourceParam?: string;
  options?: Array<string | ToolboxParamOption>;
  /** 坐标系参数（type='crs'）的特殊选项：auto_utm / layer_a / 空值留原坐标系等 */
  specialOptions?: Array<string | ToolboxParamOption>;
  group?: string;
  advanced?: boolean;
  help?: string;
}

/** ArcGIS Pro 原生空间参考（来自 ArcPy ListSpatialReferences 离线导出） */
export interface CrsCatalogItem {
  wkid: number;
  name: string;
  label: string;
  type: 'Geographic' | 'Projected' | string;
  projection?: string;
  linearUnit?: string;
  angularUnit?: string;
  datum?: string;
  path?: string;
  supported?: boolean;
  via?: 'epsg' | 'wkt' | string;
}

export interface CrsCatalogResponse {
  ok: boolean;
  source: string;
  arcgisVersion?: string;
  generatedAt?: string;
  total: number;
  supportedCount: number;
  commonWkids: number[];
  items: CrsCatalogItem[];
}

export interface ToolboxToolDef {
  modelId?: string;
  minFeatures?: number;
  id: string;
  category: ToolboxCategoryId;
  subcategory: string;
  name: string;
  nameEn: string;
  desc: string;
  paramsSchema: ToolboxParamSpec[];
  code: string;
  defaultCode: string;
  isCustom: boolean;
  isUpgraded: boolean;
  author?: string;
  updatedAt?: string | null;
}

export interface ToolboxCatalogResponse {
  ok: boolean;
  categories: ToolboxCategory[];
  tools: ToolboxToolDef[];
  totalCount: number;
  customCount: number;
  upgradedCount: number;
}

export interface AnalyticsMapFieldSpec {
  field: string;
  label: string;
  ramp?: string;
  mode?: '2d' | '3d';
}

export interface AnalyticsResultPayload {
  warnings?: string[];
  log?: string;
  toolId?: string;
  toolName?: string;
  title: string;
  subtitle?: string;
  metrics: Array<{ label: string; value: string | number; badge?: string; tone?: 'info' | 'good' | 'warn' | 'accent' }>;
  figures: Array<{ title: string; dataUrl: string; caption?: string }>;
  table?: {
    columns: string[];
    rows: Record<string, unknown>[];
  };
  mapLayer?: string | null;
  mapFields?: AnalyticsMapFieldSpec[];
  sourceCode?: string;
  createdAt?: string;
}

export interface ToolboxRunResult {
  outputPath?: string | null;
  ok: boolean;
  toolId: string;
  toolName: string;
  params: Record<string, unknown>;
  sourceCode: string;
  stdout: string;
  stderr: string;
  error: string | null;
  elapsedMs: number;
  images: string[];
  analytics: AnalyticsResultPayload | null;
  layers: GeoLayer[];
  mapViewHint?: ExecuteResult['mapViewHint'];
}

export interface QuickLayerStatsHistogramBin {
  binStart: number;
  binEnd: number;
  count: number;
  pct: number;
  cumPct: number;
}

export interface QuickLayerStatsResponse {
  ok: boolean;
  layerId: string;
  layerName: string;
  layerType: 'vector' | 'raster' | 'tile' | 'table';
  geomType?: string;
  crs?: string;
  featureCount?: number;
  width?: number;
  height?: number;
  bandCount?: number;
  bandNames?: string[];
  activeBand?: number;
  numericFields?: string[];
  categoricalFields?: string[];
  allFields?: string[];
  activeField?: string | null;
  fieldKind?: 'numeric' | 'categorical' | 'none';
  isCategorical?: boolean;
  bins?: number;
  message?: string;
  summary?: Record<string, number | string | null>;
  boxplot?: {
    min: number;
    whiskerLow: number;
    q1: number;
    median: number;
    q3: number;
    whiskerHigh: number;
    max: number;
    outlierCount: number;
    outliers: number[];
  };
  histogram?: QuickLayerStatsHistogramBin[];
  categories?: Array<{ value?: number; label: string; count: number; pct: number; color?: string }>;
  scatter?: {
    xField: string;
    yField: string;
    n: number;
    slope: number;
    intercept: number;
    r: number;
    r2: number;
    pValue: number | null;
    points: Array<{ x: number; y: number }>;
  };
}

export type AnalyticsModelCategoryId = 'stats' | 'ml' | 'dl' | 'xai';

export interface AnalyticsModelCategory {
  id: AnalyticsModelCategoryId;
  name: string;
  nameEn: string;
  color: string;
  count: number;
}

export interface AnalyticsModelDef {
  id: string;
  category: AnalyticsModelCategoryId;
  badge: string;
  name: string;
  nameEn: string;
  tagline: string;
  tags: string[];
  accent: string;
  iconKey: string;
  supportsTarget: boolean;
  minFeatures: number;
  paramsSchema: ToolboxParamSpec[];
  code: string;
  defaultCode: string;
  isUpgraded: boolean;
  updatedAt?: string | null;
}

export interface AnalyticsModelsCatalogResponse {
  ok: boolean;
  categories: AnalyticsModelCategory[];
  models: AnalyticsModelDef[];
  totalCount: number;
}

export interface AnalyticsModelRunResult {
  ok: boolean;
  modelId: string;
  modelName: string;
  params: Record<string, unknown>;
  sourceCode: string;
  stdout: string;
  stderr: string;
  error: string | null;
  elapsedMs: number;
  analytics: AnalyticsResultPayload | null;
  layers: GeoLayer[];
  mapViewHint?: ExecuteResult['mapViewHint'];
}

export interface RemoteSshHost {
  alias: string;
  hostName: string;
  user: string;
  port: number;
  identityFile: string;
  proxyJump: string;
  source?: string;
}

export interface RemoteWslDistro {
  name: string;
  state: string;
  version: string;
  isDefault: boolean;
}

export interface RemoteDirEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
}

export type ActivityTab =
  | 'explorer'
  | 'search'
  | 'layers'
  | 'toolbox'
  | 'cartography'
  | 'figures'
  | 'workflow'
  | 'remote'
  | 'mechanism'
  | 'library'
  | 'r_panel'
  | 'plugins';
export type RightTab = 'agent' | 'catalog' | 'vault' | 'symbology';
export type BottomTab = 'attributes' | 'charts' | 'problems' | 'output' | 'terminal';
export type BasemapId =
  | 'carto-dark'
  | 'carto-light'
  | 'osm'
  | import('./components/esriBasemaps').EsriId
  | 'opentopo'
  | 'google-road'
  | 'google-sat'
  | 'google-ter'
  | 'tianditu-vec'
  | 'tianditu-img'
  | 'tianditu-ter'
  | 'amap-vec'
  | 'amap-img'
  | 'baidu-vec'
  | 'baidu-img'
  | 'custom-xyz';
export type LayoutMode = 'split' | 'code' | 'map';
