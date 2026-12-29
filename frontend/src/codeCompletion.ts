import * as monaco from 'monaco-editor';
import type { UiLocale } from './i18n';
import type { GeoLayer } from './types';

export interface CodeCompletionContext {
  enabled: boolean;
  layers: GeoLayer[];
  locale: UiLocale;
}

interface SpecItem {
  label: string;
  insertText: string;
  detail: string;
  docZh: string;
  docEn: string;
  kind: monaco.languages.CompletionItemKind;
  snippet?: boolean;
}

const STUDIO_API_ITEMS: SpecItem[] = [
  {
    label: 'add_layer',
    insertText: 'add_layer(${1:gdf}, name="${2:layer_name}", color="${3:#3B82F6}", opacity=${4:0.55})',
    detail: 'studio.add_layer(gdf, name, color, opacity, color_by, cmap, method, classes)',
    docZh: '将 GeoDataFrame 推送至当前地图画布与左侧图层树。',
    docEn: 'Push a GeoDataFrame onto the live map canvas and layer tree.',
    kind: monaco.languages.CompletionItemKind.Method,
    snippet: true,
  },
  {
    label: 'add_raster',
    insertText: 'add_raster(${1:arr_or_path}, bounds=[${2:116.3, 39.85, 116.5, 40.0}], name="${3:raster_layer}", cmap="${4:RdYlGn}", opacity=${5:0.75})',
    detail: 'studio.add_raster(source, bounds=None, name=None, cmap="RdYlGn", opacity=0.78)',
    docZh: '将 GeoTIFF 路径或二维 NumPy 栅格数组渲染到地图画布。',
    docEn: 'Render a GeoTIFF file or 2D NumPy raster array on the map canvas.',
    kind: monaco.languages.CompletionItemKind.Method,
    snippet: true,
  },
  {
    label: 'get_layer',
    insertText: 'get_layer("${1:layer_name}")',
    detail: 'studio.get_layer(name: str) -> gpd.GeoDataFrame',
    docZh: '按名称读取当前地图画布中已加载矢量图层的 GeoDataFrame。',
    docEn: 'Return a loaded vector layer as a GeoPandas GeoDataFrame.',
    kind: monaco.languages.CompletionItemKind.Method,
    snippet: true,
  },
  {
    label: 'list_layers',
    insertText: 'list_layers()',
    detail: 'studio.list_layers() -> list[str]',
    docZh: '列出当前地图画布中所有图层的名称。',
    docEn: 'List all layer names currently loaded on the map.',
    kind: monaco.languages.CompletionItemKind.Method,
  },
  {
    label: 'clear_layers',
    insertText: 'clear_layers()',
    detail: 'studio.clear_layers() -> None',
    docZh: '清空当前地图画布中的所有图层。',
    docEn: 'Remove all layers from the current map canvas.',
    kind: monaco.languages.CompletionItemKind.Method,
  },
  {
    label: 'remove_layer',
    insertText: 'remove_layer("${1:layer_name}")',
    detail: 'studio.remove_layer(name: str) -> None',
    docZh: '按名称从地图画布中移除指定图层。',
    docEn: 'Remove a single layer by name from the map canvas.',
    kind: monaco.languages.CompletionItemKind.Method,
    snippet: true,
  },
];

const GPD_ITEMS: SpecItem[] = [
  {
    label: 'read_file',
    insertText: 'read_file("${1:data.geojson}")',
    detail: 'geopandas.read_file(filename, layer=None)',
    docZh: '读取 Shapefile、GeoJSON、GeoPackage 或 FileGDB 要素类。',
    docEn: 'Read Shapefile, GeoJSON, GeoPackage, or FileGDB feature class.',
    kind: monaco.languages.CompletionItemKind.Function,
    snippet: true,
  },
  {
    label: 'GeoDataFrame',
    insertText: 'GeoDataFrame(${1:data}, geometry=${2:geometry}, crs="${3:EPSG:4326}")',
    detail: 'geopandas.GeoDataFrame(data, geometry=None, crs=None)',
    docZh: '创建包含几何列与坐标系的 GeoDataFrame。',
    docEn: 'Construct a GeoDataFrame with geometry column and CRS.',
    kind: monaco.languages.CompletionItemKind.Class,
    snippet: true,
  },
  {
    label: 'sjoin',
    insertText: 'sjoin(${1:left_df}, ${2:right_df}, how="${3:inner}", predicate="${4:intersects}")',
    detail: 'geopandas.sjoin(left_df, right_df, how="inner", predicate="intersects")',
    docZh: '基于空间拓扑关系（intersects/within/contains）执行空间连接。',
    docEn: 'Spatial join between two GeoDataFrames.',
    kind: monaco.languages.CompletionItemKind.Function,
    snippet: true,
  },
  {
    label: 'sjoin_nearest',
    insertText: 'sjoin_nearest(${1:left_df}, ${2:right_df}, distance_col="${3:dist_m}")',
    detail: 'geopandas.sjoin_nearest(left_df, right_df, how="inner", max_distance=None)',
    docZh: '基于最近邻距离执行空间连接。',
    docEn: 'Nearest-neighbor spatial join between two GeoDataFrames.',
    kind: monaco.languages.CompletionItemKind.Function,
    snippet: true,
  },
  {
    label: 'overlay',
    insertText: 'overlay(${1:df1}, ${2:df2}, how="${3:intersection}")',
    detail: 'geopandas.overlay(df1, df2, how="intersection")',
    docZh: '对两个面图层执行叠加分析（intersection/union/difference）。',
    docEn: 'Spatial overlay between two GeoDataFrames.',
    kind: monaco.languages.CompletionItemKind.Function,
    snippet: true,
  },
  {
    label: 'clip',
    insertText: 'clip(${1:gdf}, ${2:mask})',
    detail: 'geopandas.clip(gdf, mask, keep_geom_type=False)',
    docZh: '按研究区边界裁剪矢量图层。',
    docEn: 'Clip vector features to a mask polygon boundary.',
    kind: monaco.languages.CompletionItemKind.Function,
    snippet: true,
  },
  {
    label: 'points_from_xy',
    insertText: 'points_from_xy(${1:df["lon"]}, ${2:df["lat"]}, crs="${3:EPSG:4326}")',
    detail: 'geopandas.points_from_xy(x, y, z=None, crs=None)',
    docZh: '由经纬度列批量构建点几何数组。',
    docEn: 'Generate Point geometries from x and y coordinate arrays.',
    kind: monaco.languages.CompletionItemKind.Function,
    snippet: true,
  },
];

const NP_ITEMS: SpecItem[] = [
  { label: 'array', insertText: 'array(${1:[]})', detail: 'numpy.array(object)', docZh: '创建 NumPy 数组。', docEn: 'Create a NumPy array.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'linspace', insertText: 'linspace(${1:0}, ${2:1}, ${3:100})', detail: 'numpy.linspace(start, stop, num=50)', docZh: '生成等间距一维数组。', docEn: 'Return evenly spaced numbers over an interval.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'meshgrid', insertText: 'meshgrid(${1:x}, ${2:y})', detail: 'numpy.meshgrid(*xi)', docZh: '生成二维规则网格坐标矩阵。', docEn: 'Return coordinate matrices from coordinate vectors.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'where', insertText: 'where(${1:cond}, ${2:x}, ${3:y})', detail: 'numpy.where(condition, x, y)', docZh: '按条件筛选像元或数组元素。', docEn: 'Choose elements depending on condition.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'nanmean', insertText: 'nanmean(${1:arr})', detail: 'numpy.nanmean(a, axis=None)', docZh: '忽略 NaN 计算均值。', docEn: 'Compute arithmetic mean ignoring NaNs.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'clip', insertText: 'clip(${1:arr}, ${2:a_min}, ${3:a_max})', detail: 'numpy.clip(a, a_min, a_max)', docZh: '将数组值裁剪至指定区间。', docEn: 'Clip array values to [a_min, a_max].', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
];

const PD_ITEMS: SpecItem[] = [
  { label: 'read_csv', insertText: 'read_csv("${1:data.csv}")', detail: 'pandas.read_csv(filepath_or_buffer)', docZh: '读取 CSV 表格数据。', docEn: 'Read a CSV file into a DataFrame.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'read_excel', insertText: 'read_excel("${1:data.xlsx}")', detail: 'pandas.read_excel(io)', docZh: '读取 Excel 表格数据。', docEn: 'Read an Excel file into a DataFrame.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'DataFrame', insertText: 'DataFrame(${1:{}})', detail: 'pandas.DataFrame(data)', docZh: '构造二维表格 DataFrame。', docEn: 'Construct a two-dimensional DataFrame.', kind: monaco.languages.CompletionItemKind.Class, snippet: true },
  { label: 'merge', insertText: 'merge(${1:left}, ${2:right}, on="${3:id}", how="${4:left}")', detail: 'pandas.merge(left, right, how="inner", on=None)', docZh: '按公共主键连接两个属性表。', docEn: 'Merge two DataFrames on key columns.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
];

const RASTERIO_ITEMS: SpecItem[] = [
  { label: 'open', insertText: 'open("${1:dem.tif}")', detail: 'rasterio.open(fp, mode="r")', docZh: '打开 GeoTIFF / 栅格数据集。', docEn: 'Open a GeoTIFF / raster dataset.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
];

const GDF_METHOD_ITEMS: SpecItem[] = [
  { label: 'to_crs', insertText: 'to_crs("${1:EPSG:32650}")', detail: 'GeoDataFrame.to_crs(crs)', docZh: '将矢量图层重投影至目标坐标系（如 UTM 公制投影）。', docEn: 'Reproject geometries to a target CRS.', kind: monaco.languages.CompletionItemKind.Method, snippet: true },
  { label: 'buffer', insertText: 'buffer(${1:1000})', detail: 'GeoSeries.buffer(distance)', docZh: '生成指定距离缓冲区（请先重投影至公制投影）。', docEn: 'Compute geometry buffer at given distance.', kind: monaco.languages.CompletionItemKind.Method, snippet: true },
  { label: 'dissolve', insertText: 'dissolve(by="${1:field}", aggfunc="${2:sum}")', detail: 'GeoDataFrame.dissolve(by=None, aggfunc="first")', docZh: '按属性字段融合相邻几何要素。', docEn: 'Dissolve geometries by attribute column.', kind: monaco.languages.CompletionItemKind.Method, snippet: true },
  { label: 'to_file', insertText: 'to_file("${1:output.gpkg}", driver="${2:GPKG}")', detail: 'GeoDataFrame.to_file(filename, driver=None)', docZh: '导出为 GeoPackage / Shapefile / GeoJSON。', docEn: 'Write GeoDataFrame to GeoPackage / Shapefile / GeoJSON.', kind: monaco.languages.CompletionItemKind.Method, snippet: true },
  { label: 'estimate_utm_crs', insertText: 'estimate_utm_crs()', detail: 'GeoDataFrame.estimate_utm_crs()', docZh: '自动估算当前图层对应的最佳 UTM 投影坐标系。', docEn: 'Estimate the appropriate UTM CRS for the dataset.', kind: monaco.languages.CompletionItemKind.Method },
  { label: 'centroid', insertText: 'centroid', detail: 'GeoSeries.centroid', docZh: '计算几何质心点。', docEn: 'Return geometric centroid of each feature.', kind: monaco.languages.CompletionItemKind.Property },
  { label: 'area', insertText: 'area', detail: 'GeoSeries.area', docZh: '计算面要素面积（单位取决于坐标系）。', docEn: 'Return area of each geometry in CRS units.', kind: monaco.languages.CompletionItemKind.Property },
  { label: 'length', insertText: 'length', detail: 'GeoSeries.length', docZh: '计算线长度或面周长。', docEn: 'Return length/perimeter of each geometry.', kind: monaco.languages.CompletionItemKind.Property },
  { label: 'geometry', insertText: 'geometry', detail: 'GeoDataFrame.geometry', docZh: '访问当前活动几何列。', docEn: 'Active geometry GeoSeries.', kind: monaco.languages.CompletionItemKind.Property },
  { label: 'total_bounds', insertText: 'total_bounds', detail: 'GeoDataFrame.total_bounds -> [minx, miny, maxx, maxy]', docZh: '获取图层整体空间外接矩形范围。', docEn: 'Total bounding box [minx, miny, maxx, maxy].', kind: monaco.languages.CompletionItemKind.Property },
];

const PYTHON_TOP_ITEMS: SpecItem[] = [
  { label: 'studio', insertText: 'studio', detail: 'GIS Studio Bridge Object', docZh: 'GIS 工作台内置地图与图层桥接对象。', docEn: 'GIS Studio live map & layer bridge object.', kind: monaco.languages.CompletionItemKind.Module },
  { label: 'geopandas', insertText: 'import geopandas as gpd', detail: 'import geopandas as gpd', docZh: '导入 GeoPandas 矢量空间分析库。', docEn: 'Import GeoPandas vector GIS library.', kind: monaco.languages.CompletionItemKind.Snippet, snippet: true },
  { label: 'rasterio', insertText: 'import rasterio\nimport numpy as np', detail: 'import rasterio & numpy', docZh: '导入 Rasterio 与 NumPy 栅格遥感分析库。', docEn: 'Import Rasterio and NumPy raster libraries.', kind: monaco.languages.CompletionItemKind.Snippet, snippet: true },
  {
    label: 'gis-buffer',
    insertText:
      'lyr = studio.get_layer("${1:layer_name}")\nutm = lyr.estimate_utm_crs()\nbuf = lyr.to_crs(utm).copy()\nbuf["geometry"] = buf.geometry.buffer(${2:1000})\nstudio.add_layer(buf, name="${3:buffer_result}", color="#3B82F6", opacity=0.38)',
    detail: 'Snippet: UTM Metric Buffer',
    docZh: '代码模板：自动估算 UTM 投影并生成公制缓冲区后推送上图。',
    docEn: 'Snippet: Auto-UTM metric buffer and push to map.',
    kind: monaco.languages.CompletionItemKind.Snippet,
    snippet: true,
  },
  {
    label: 'gis-choropleth',
    insertText:
      'studio.add_layer(${1:gdf}, name="${2:thematic_map}", color_by="${3:value}", cmap="${4:RdYlGn}", method="${5:quantile}", classes=${6:5}, opacity=${7:0.7})',
    detail: 'Snippet: Graduated Choropleth Layer',
    docZh: '代码模板：按数值字段分级设色渲染专题图层。',
    docEn: 'Snippet: Render graduated choropleth thematic layer.',
    kind: monaco.languages.CompletionItemKind.Snippet,
    snippet: true,
  },
  {
    label: 'gis-ndvi',
    insertText:
      'with rasterio.open("${1:sentinel2.tif}") as src:\n    red = src.read(${2:3}).astype("float32")\n    nir = src.read(${3:4}).astype("float32")\n    ndvi = np.where((nir + red) == 0, np.nan, (nir - red) / (nir + red))\n    bounds = list(src.bounds)\nstudio.add_raster(ndvi, bounds=bounds, name="${4:NDVI}", cmap="RdYlGn", opacity=0.78)',
    detail: 'Snippet: NDVI Raster Calculation',
    docZh: '代码模板：读取红光与近红外波段计算 NDVI 并伪彩色上图。',
    docEn: 'Snippet: Compute NDVI from Red/NIR bands and push raster to map.',
    kind: monaco.languages.CompletionItemKind.Snippet,
    snippet: true,
  },
  {
    label: 'gis-sjoin',
    insertText:
      'joined = gpd.sjoin(${1:points_gdf}, ${2:polygons_gdf}, how="inner", predicate="within")\nstudio.add_layer(joined, name="${3:spatial_join}", color="#F59E0B", opacity=0.8)',
    detail: 'Snippet: Spatial Join (Point in Polygon)',
    docZh: '代码模板：执行点面空间连接并将结果推送到地图。',
    docEn: 'Snippet: Point-in-polygon spatial join and push to map.',
    kind: monaco.languages.CompletionItemKind.Snippet,
    snippet: true,
  },
];

const R_SPATIAL_ITEMS: SpecItem[] = [
  { label: 'studio_push_layer', insertText: 'studio_push_layer(${1:sf_obj}, name = "${2:r_layer}", color = "${3:#3B82F6}", opacity = ${4:0.6})', detail: 'studio_push_layer(sf_obj, name, color, opacity)', docZh: '将 R 的 sf 空间对象直接推送到 GIS 工作台地图画布。', docEn: 'Push an R sf object directly to the GIS Studio map canvas.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'st_read', insertText: 'st_read("${1:data.geojson}")', detail: 'sf::st_read(dsn, layer)', docZh: '读取矢量空间数据为 sf 对象。', docEn: 'Read vector spatial data into an sf object.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'st_write', insertText: 'st_write(${1:sf_obj}, "${2:out.gpkg}", delete_dsn = TRUE)', detail: 'sf::st_write(obj, dsn)', docZh: '导出 sf 对象为矢量文件。', docEn: 'Write an sf object to disk.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'st_transform', insertText: 'st_transform(${1:sf_obj}, crs = ${2:32650})', detail: 'sf::st_transform(x, crs)', docZh: '对 sf 对象执行投影坐标转换。', docEn: 'Transform coordinates of an sf object.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'st_buffer', insertText: 'st_buffer(${1:sf_obj}, dist = ${2:1000})', detail: 'sf::st_buffer(x, dist)', docZh: '构建空间缓冲区。', docEn: 'Compute geometric buffer around sf features.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'st_intersection', insertText: 'st_intersection(${1:x}, ${2:y})', detail: 'sf::st_intersection(x, y)', docZh: '计算两个空间图层的几何交集。', docEn: 'Compute geometric intersection of two sf layers.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'st_join', insertText: 'st_join(${1:x}, ${2:y}, join = st_intersects)', detail: 'sf::st_join(x, y, join = st_intersects)', docZh: '执行 sf 空间连接。', docEn: 'Spatial join between sf objects.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'st_area', insertText: 'st_area(${1:sf_obj})', detail: 'sf::st_area(x)', docZh: '计算面要素面积。', docEn: 'Compute area of polygon geometries.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'st_centroid', insertText: 'st_centroid(${1:sf_obj})', detail: 'sf::st_centroid(x)', docZh: '提取几何质心。', docEn: 'Compute geometric centroids.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'st_as_sf', insertText: 'st_as_sf(${1:df}, coords = c("${2:lon}", "${3:lat}"), crs = ${4:4326})', detail: 'sf::st_as_sf(x, coords, crs)', docZh: '将含经纬度列的数据框转为 sf 点图层。', docEn: 'Convert a data frame with coordinate columns to sf.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'rast', insertText: 'rast("${1:dem.tif}")', detail: 'terra::rast(x)', docZh: '使用 terra 读取栅格影像或 DEM。', docEn: 'Read a raster dataset with terra.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'vect', insertText: 'vect("${1:data.shp}")', detail: 'terra::vect(x)', docZh: '使用 terra 读取矢量数据。', docEn: 'Read a vector dataset with terra.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'extract', insertText: 'extract(${1:raster_obj}, ${2:vect_obj}, fun = mean, na.rm = TRUE)', detail: 'terra::extract(x, y, fun)', docZh: '按点或面提取栅格像元值 / 分区统计。', docEn: 'Extract raster values by points or polygons.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'poly2nb', insertText: 'poly2nb(${1:sf_obj}, queen = TRUE)', detail: 'spdep::poly2nb(pl, queen = TRUE)', docZh: '构建多边形空间邻接矩阵（Queen/Rook）。', docEn: 'Construct neighbors list from polygon list.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'nb2listw', insertText: 'nb2listw(${1:nb}, style = "W", zero.policy = TRUE)', detail: 'spdep::nb2listw(neighbours, style = "W")', docZh: '将邻接列表转为空间权重矩阵。', docEn: 'Create spatial weights list from neighbors.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'moran.test', insertText: 'moran.test(${1:sf_obj$value}, ${2:lw}, zero.policy = TRUE)', detail: 'spdep::moran.test(x, listw)', docZh: '计算全局 Moran I 空间自相关检验。', docEn: 'Global Moran I spatial autocorrelation test.', kind: monaco.languages.CompletionItemKind.Function, snippet: true },
  { label: 'ggplot', insertText: 'ggplot(${1:sf_obj}) +\n  geom_sf(aes(fill = ${2:value}), color = "white", linewidth = 0.25) +\n  scale_fill_viridis_c() +\n  theme_minimal()', detail: 'ggplot2::ggplot() + geom_sf()', docZh: '创建科研级空间专题地图（ggplot2 + sf）。', docEn: 'Build a thematic spatial plot with ggplot2 + geom_sf.', kind: monaco.languages.CompletionItemKind.Snippet, snippet: true },
];

function toCompletionItems(
  specs: SpecItem[],
  range: monaco.IRange,
  locale: UiLocale
): monaco.languages.CompletionItem[] {
  const isZh = locale === 'zh';
  return specs.map((item) => ({
    label: item.label,
    kind: item.kind,
    detail: item.detail,
    documentation: { value: isZh ? item.docZh : item.docEn },
    insertText: item.insertText,
    insertTextRules: item.snippet
      ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
      : undefined,
    range,
  }));
}

function extractDocumentIdentifiers(model: monaco.editor.ITextModel, currentWord: string): string[] {
  const text = model.getValue();
  const seen = new Set<string>();
  const re = /\b([A-Za-z_][A-Za-z0-9_]{2,})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const id = m[1];
    if (id !== currentWord) seen.add(id);
    if (seen.size >= 160) break;
  }
  return Array.from(seen);
}

/**
 * Install dynamic GIS & Scientific Computing IntelliSense for Monaco (Python & R).
 * Live-reads active layers, attribute columns, and toggle state via `getContext()`.
 */
export function installGisCodeCompletion(
  getContext: () => CodeCompletionContext
): monaco.IDisposable {
  const disposables: monaco.IDisposable[] = [];

  // 1. Python Completion Provider
  disposables.push(
    monaco.languages.registerCompletionItemProvider('python', {
      triggerCharacters: ['.', '"', "'", '['],
      provideCompletionItems(model, position) {
        const ctx = getContext();
        if (!ctx.enabled) return { suggestions: [] };

        const word = model.getWordUntilPosition(position);
        const range: monaco.IRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);

        // Live layer name completion inside studio.get_layer("..." or remove_layer("..."
        if (/(?:get_layer|remove_layer)\(\s*["'][^"']*$/.test(linePrefix)) {
          return {
            suggestions: ctx.layers.map((lyr) => ({
              label: lyr.name,
              kind: monaco.languages.CompletionItemKind.Value,
              detail: `${lyr.geomType || lyr.layerType} · ${lyr.featureCount} · ${lyr.crs}`,
              insertText: lyr.name,
              range,
            })),
          };
        }

        // Live column/field completion inside df["..." or color_by="...
        if (/(?:\[\s*["']|color_by\s*=\s*["']|by\s*=\s*["'])[^"']*$/.test(linePrefix)) {
          const seenCols = new Map<string, string>();
          for (const lyr of ctx.layers) {
            for (const col of lyr.columns || []) {
              if (!seenCols.has(col)) seenCols.set(col, lyr.name);
            }
          }
          if (seenCols.size > 0) {
            return {
              suggestions: Array.from(seenCols.entries()).map(([col, lyrName]) => ({
                label: col,
                kind: monaco.languages.CompletionItemKind.Field,
                detail: `${ctx.locale === 'zh' ? '图层字段' : 'Layer column'} (${lyrName})`,
                insertText: col,
                range,
              })),
            };
          }
        }

        // Member dot completions
        if (/\bstudio\.\w*$/.test(linePrefix)) {
          return { suggestions: toCompletionItems(STUDIO_API_ITEMS, range, ctx.locale) };
        }
        if (/\b(?:gpd|geopandas)\.\w*$/.test(linePrefix)) {
          return { suggestions: toCompletionItems(GPD_ITEMS, range, ctx.locale) };
        }
        if (/\b(?:np|numpy)\.\w*$/.test(linePrefix)) {
          return { suggestions: toCompletionItems(NP_ITEMS, range, ctx.locale) };
        }
        if (/\b(?:pd|pandas)\.\w*$/.test(linePrefix)) {
          return { suggestions: toCompletionItems(PD_ITEMS, range, ctx.locale) };
        }
        if (/\brasterio\.\w*$/.test(linePrefix)) {
          return { suggestions: toCompletionItems(RASTERIO_ITEMS, range, ctx.locale) };
        }
        if (/[A-Za-z_][A-Za-z0-9_]*\.\w*$/.test(linePrefix)) {
          return { suggestions: toCompletionItems(GDF_METHOD_ITEMS, range, ctx.locale) };
        }

        // Top-level GIS APIs, snippets + live document identifiers
        const base = toCompletionItems(
          [...PYTHON_TOP_ITEMS, ...STUDIO_API_ITEMS.map((s) => ({ ...s, label: `studio.${s.label}`, insertText: `studio.${s.insertText}` }))],
          range,
          ctx.locale
        );
        const docIds = extractDocumentIdentifiers(model, word.word).map<monaco.languages.CompletionItem>((id) => ({
          label: id,
          kind: monaco.languages.CompletionItemKind.Variable,
          detail: ctx.locale === 'zh' ? '当前脚本标识符' : 'Document symbol',
          insertText: id,
          range,
        }));

        return { suggestions: [...base, ...docIds] };
      },
    })
  );

  // 2. R Spatial Completion Provider
  disposables.push(
    monaco.languages.registerCompletionItemProvider('r', {
      triggerCharacters: ['.', '$', '"', "'"],
      provideCompletionItems(model, position) {
        const ctx = getContext();
        if (!ctx.enabled) return { suggestions: [] };

        const word = model.getWordUntilPosition(position);
        const range: monaco.IRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);

        // Live column completion after `$` in R
        if (/[A-Za-z_][A-Za-z0-9_.]*\$\w*$/.test(linePrefix)) {
          const seenCols = new Map<string, string>();
          for (const lyr of ctx.layers) {
            for (const col of lyr.columns || []) {
              if (!seenCols.has(col)) seenCols.set(col, lyr.name);
            }
          }
          return {
            suggestions: Array.from(seenCols.entries()).map(([col, lyrName]) => ({
              label: col,
              kind: monaco.languages.CompletionItemKind.Field,
              detail: `${ctx.locale === 'zh' ? '图层字段' : 'Column'} (${lyrName})`,
              insertText: col,
              range,
            })),
          };
        }

        const base = toCompletionItems(R_SPATIAL_ITEMS, range, ctx.locale);
        const docIds = extractDocumentIdentifiers(model, word.word).map<monaco.languages.CompletionItem>((id) => ({
          label: id,
          kind: monaco.languages.CompletionItemKind.Variable,
          detail: ctx.locale === 'zh' ? '当前脚本标识符' : 'Document symbol',
          insertText: id,
          range,
        }));
        return { suggestions: [...base, ...docIds] };
      },
    })
  );

  // 3. Hover Documentation Provider (Python & R)
  const allHoverMap = new Map<string, SpecItem>();
  for (const item of [...STUDIO_API_ITEMS, ...GPD_ITEMS, ...NP_ITEMS, ...PD_ITEMS, ...GDF_METHOD_ITEMS, ...R_SPATIAL_ITEMS]) {
    allHoverMap.set(item.label, item);
  }

  for (const lang of ['python', 'r'] as const) {
    disposables.push(
      monaco.languages.registerHoverProvider(lang, {
        provideHover(model, position) {
          const ctx = getContext();
          if (!ctx.enabled) return null;
          const w = model.getWordAtPosition(position);
          if (!w) return null;
          const spec = allHoverMap.get(w.word);
          if (!spec) return null;
          return {
            range: new monaco.Range(position.lineNumber, w.startColumn, position.lineNumber, w.endColumn),
            contents: [
              { value: `\`\`\`${lang}\n${spec.detail}\n\`\`\`` },
              { value: ctx.locale === 'zh' ? spec.docZh : spec.docEn },
            ],
          };
        },
      })
    );
  }

  return {
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
