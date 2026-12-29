export interface VariableRoleResult {
  target: string;
  features: string[];
  auto: boolean;
  excluded: string[];
  reason: string;
}

const AUX_EXACT = new Set([
  'fid', '_fid', 'objectid', 'oid', 'id', 'index', 'idx', 'serial', 'no', 'num',
  'gid', 'gridid', 'grid_id', 'grid', 'rowid', 'rownum', '编号', '序号', '唯一编号',
  'lon', 'lng', 'long', 'longitude', 'lat', 'latitude', 'x', 'y', '经度', '纬度',
  '东经', '北纬', 'x坐标', 'y坐标', 'xcoord', 'ycoord', 'centroidx', 'centroidy',
]);

const AUX_PATTERN = /(^|_)(area|perimeter|length|width|height|centroid|center|geometry|geom|shapearea|shapelength|area_?km2|area_?m2|lon|lat|longitude|latitude|coordinate|coords|xcoord|ycoord)($|_)/i;
const AUX_CN_PATTERN = /(面积|周长|经度|纬度|坐标|质心|编号|序号|索引)/;
const TARGET_NAME_PATTERN = /(lst|land_?surface_?temp|surface_?temp|air_?temp|temperature|^temp$|_temp$|pm2[._]?5|pm10|aqi|ndvi|evi|ndwi|ndbi|salinity|moisture|soil_?moisture|soil_?water|yield|production|biomass|density|population|^pop$|_pop$|rainfall|precipitation|^precip$|evap|^et$|chlorophyll|chla|^doc$|^tss$|^tp$|^tn$|^ph$|^soc$|organic|nitrogen|carbon|groundwater|runoff|ndvi_|lst_)/i;
const TARGET_CN_PATTERN = /(地表温度|地面温度|温度|气温|降水量|降雨|湿度|土壤水分|土壤湿度|产量|生物量|人口|密度|植被指数|叶绿素|蒸散|径流|地下水|有机碳|全氮|全磷|ph值|盐度)/i;
const FEATURE_LIKE_PATTERN = /^(x\d+|band_?\d+|b\d+|波段\d*|var\d+|feature_?\d+|index_\d+|f\d+)$/i;

function normKey(name: string): string {
  return String(name || '').trim().toLowerCase().replace(/[\s\-()（）\[\]°:：]/g, '');
}

export function isAuxiliaryColumn(name: string): boolean {
  const raw = String(name || '').trim().toLowerCase();
  const key = normKey(raw);
  if (!raw) return true;
  if (AUX_EXACT.has(raw) || AUX_EXACT.has(key)) return true;
  if (AUX_PATTERN.test(raw) || AUX_CN_PATTERN.test(raw)) return true;
  return false;
}

export function isTargetLikeName(name: string): boolean {
  const raw = String(name || '').trim();
  return TARGET_NAME_PATTERN.test(raw) || TARGET_CN_PATTERN.test(raw);
}

function isFeatureLikeName(name: string): boolean {
  return FEATURE_LIKE_PATTERN.test(String(name || '').trim()) || /^(x|b|band|波段|var|feature)/i.test(String(name || '').trim()) && /\d/.test(String(name || '').trim());
}

function isNonConstant(name: string, columnStats?: Record<string, { min: number; max: number; mean: number; std: number }>): boolean {
  const st = columnStats?.[name];
  if (!st) return true;
  if (!Number.isFinite(st.std)) return true;
  if (st.std > 1e-12) return true;
  if (Number.isFinite(st.max) && Number.isFinite(st.min) && st.max - st.min > 1e-12) return true;
  return false;
}

/**
 * 智能识别建模变量角色：
 * 1) 排除 FID/ID、经纬度、X/Y、面积/周长/质心等辅助列；
 * 2) 排除常量列（标准差为 0）；
 * 3) 优先按遥感/地学常见因变量名称（LST、NDVI、PM2.5、温度、降水、产量、人口密度等）选择 Y；
 * 4) 若没有命中关键词，优先选择末列（常见“特征在前、目标在后”的数据表布局），且不会选择 X1/波段 这类明显特征列；
 * 5) 其余有效数值列作为自变量 X。
 */
export function detectVariableRoles(
  numericColumns: string[],
  columnStats?: Record<string, { min: number; max: number; mean: number; std: number }>,
  options?: { previousTarget?: string; previousFeatures?: string[]; preferPrevious?: boolean }
): VariableRoleResult {
  const unique = Array.from(new Set((numericColumns || []).map((c) => String(c))));
  const excluded = unique.filter((c) => isAuxiliaryColumn(c) || !isNonConstant(c, columnStats));
  const usable = unique.filter((c) => !isAuxiliaryColumn(c) && isNonConstant(c, columnStats));
  const pool = usable.length ? usable : unique.filter((c) => !isAuxiliaryColumn(c));
  const finalPool = pool.length ? pool : unique;

  if (!finalPool.length) {
    return { target: '', features: [], auto: false, excluded, reason: '当前数据没有可用的数值字段。' };
  }

  let target = '';
  let auto = false;
  const prevTarget = options?.previousTarget && finalPool.includes(options.previousTarget) ? options.previousTarget : '';
  if (prevTarget && options?.preferPrevious) {
    target = prevTarget;
  } else {
    const lastOriginal = finalPool[finalPool.length - 1];
    const scored = finalPool.map((col) => {
      let score = 0;
      const namedTarget = isTargetLikeName(col);
      const featureLike = isFeatureLikeName(col);
      if (namedTarget) score += 120;
      if (featureLike) score -= 90;
      if (col === lastOriginal) score += 35;
      if (col === lastOriginal && !featureLike) score += 10;
      if (!namedTarget && !featureLike) score += 8;
      if (isNonConstant(col, columnStats)) score += 5;
      return { col, score };
    });
    scored.sort((a, b) => b.score - a.score);
    target = scored[0].col;
    auto = true;
  }

  const validPrevFeatures = (options?.previousFeatures || []).filter((c) => c !== target && finalPool.includes(c));
  let features: string[];
  if (!auto && validPrevFeatures.length) {
    features = validPrevFeatures;
  } else {
    features = finalPool.filter((c) => c !== target);
    if (!features.length && validPrevFeatures.length) features = validPrevFeatures;
  }

  const targetRule = isTargetLikeName(target)
    ? `命中因变量关键词「${target}」`
    : target === finalPool[finalPool.length - 1] && !isFeatureLikeName(target)
      ? `按“目标变量位于末列”规则选中「${target}」`
      : `自动选中「${target}」`;
  const reason = `${targetRule}；自变量默认使用其余 ${features.length} 个有效数值列${excluded.length ? `；已排除 ${excluded.length} 个编号/坐标/面积/常量辅助列` : ''}。`;
  return { target, features, auto, excluded, reason };
}