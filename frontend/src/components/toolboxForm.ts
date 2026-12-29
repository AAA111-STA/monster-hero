import type { GeoLayer, ToolboxParamSpec as Spec, ToolboxToolDef as Tool } from '../types';

export type Values = Record<string, unknown>;
export type Columns = Pick<GeoLayer, 'columns' | 'numericColumns'>;
export type Saved = {
  params: Values;
  code?: string;
  prefix: string;
  persist: boolean;
  file: boolean;
  editor: boolean;
};
export type RecordItem = {
  id: string;
  time: number;
  ok: boolean;
  elapsed: number;
  params: Values;
  path?: string | null;
};
export const drafts = new Map<string, Saved>();
export const historyKey = (root?: string) => 'gis.toolbox.history.' + (root || '');
export function recent(root?: string): RecordItem[] {
  try {
    const data = JSON.parse(localStorage.getItem(historyKey(root)) || '[]');
    return Array.isArray(data) ? data.filter((r) => r && r.params && r.id) : [];
  } catch {
    return [];
  }
}
export function remember(root: string | undefined, record: RecordItem) {
  try {
    localStorage.setItem(historyKey(root), JSON.stringify([record, ...recent(root)].slice(0, 30)));
  } catch {}
}
export function nameOf(t: Tool, zh: boolean) {
  if (!zh) return t.nameEn || t.name;
  if (t.modelId) return t.name;
  if (t.id === 'rs_spectral_indices') return '多光谱指数计算 · NDVI 等';
  return t.name.replace(/\s+[(（][^()（）]+[）)]$/, '');
}
export function rank(t: Tool, query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  const titles = [t.name, t.nameEn, t.id].join(' ').toLowerCase();
  const opts = t.paramsSchema.flatMap((p) =>
    (p.options || []).map((o) => (typeof o === 'string' ? o : o.value + ' ' + o.label)),
  );
  const search = [t.desc, t.subcategory, ...t.paramsSchema.map((p) => p.label), ...opts]
    .join(' ')
    .toLowerCase();
  let n = 0;
  for (const q of terms) {
    if (titles.startsWith(q)) n += 8;
    else if (titles.includes(q)) n += 5;
    else if (search.includes(q)) n++;
    else return 0;
  }
  return n;
}
export const isLayer = (sp: Spec) => ['vector_layer', 'raster_layer', 'layer'].includes(sp.type);
export const isField = (sp: Spec) => sp.type === 'field' || sp.type === 'fields_multi';
export const hasTables = (tool: Tool) => tool.paramsSchema.some((p) => p.type === 'table_path');
export const envParam = (sp: Spec) =>
  sp.advanced &&
  (sp.type === 'crs' ||
    !!sp.group?.includes('环境') ||
    ['font_preset', 'chart_lang', 'dpi'].includes(sp.key));
export const isBand = (p: Spec) =>
  p.type === 'number' && /^(?:b_(?:blue|green|red|nir|swir[12])|[rgb]_band|band)$/.test(p.key);
export function matches(t: Tool, spec: Spec, l: GeoLayer) {
  if (['spatial_reference','define_projection'].includes(t.id))return ['vector','raster'].includes(l.layerType);
  if (t.modelId && spec.key === 'layer') return ['table', 'vector'].includes(l.layerType);
  if (spec.key === 'layer' && hasTables(t) && l.layerType === 'table') return true;
  return spec.type === 'layer' ? l.layerType !== 'tile' : spec.type === l.layerType + '_layer';
}
export function outputName(base: string, layers: GeoLayer[]) {
  let next = base;
  for (let i = 2; layers.some((l) => l.name === next); i++) next = base + '_' + i;
  return next;
}
export function initial(tool: Tool, layers: GeoLayer[], active?: string | null) {
  const params: Values = {};
  let first = true;
  for (const p of tool.paramsSchema) {
    const choice = p.options?.[0];
    let v =
      p.default ??
      (p.type === 'boolean'
        ? false
        : p.type === 'fields_multi'
          ? []
          : p.type === 'select'
            ? typeof choice === 'string'
              ? choice
              : choice?.value
            : '');
    if (isLayer(p) && first && (p.required || hasTables(tool))) {
      const list = layers.filter((l) => matches(tool, p, l));
      v = list.find((l) => l.id === active)?.name || (list.length === 1 ? list[0].name : '');
      first = false;
    }
    if (['output_name', 'mask_name'].includes(p.key) && v) v = outputName(String(v), layers);
    params[p.key] = v;
  }
  return params;
}
export function visible(tool: Tool, params: Values, file: boolean) {
  const active = (sp: Spec, level = 0): boolean => {
    if (
      tool.id === 'rs_clip_bbox' &&
      params.extent_layer &&
      ['west', 'south', 'east', 'north'].includes(sp.key)
    )
      return false;
    if (tool.id === 'dl_semantic_seg') {
      if (sp.key === 'num_classes') return !params.roi_layer;
      if (sp.key === 'class_field') return !!params.roi_layer;
    }
    if (!sp.when) return true;
    const source = tool.paramsSchema.find((p) => p.key === sp.when!.key);
    return (
      !!source &&
      level < tool.paramsSchema.length &&
      active(source, level + 1) &&
      sp.when.values.includes(params[source.key])
    );
  };
  return tool.paramsSchema.filter(
    (p) => active(p) && !(hasTables(tool) && p.key === (file ? 'layer' : 'table_path')),
  );
}
export function update(tool: Tool, params: Values, key: string, value: unknown) {
  const next = { ...params, [key]: value };
  for (const p of tool.paramsSchema) {
    if (isField(p) && ((p.sourceParam || 'layer') === key || key === 'table_path'))
      next[p.key] = p.type === 'fields_multi' ? [] : '';
    if (p.key === 'features' && key === 'target' && Array.isArray(next.features))
      next.features = next.features.filter((c) => c !== value);
  }
  if (tool.modelId) {
    if (key === 'target_field' && Array.isArray(next.feature_fields))
      next.feature_fields = next.feature_fields.filter((c) => c !== value);
    for (const name of ['explain_feature', 'explain_partner']) {
      if (!Array.isArray(next.feature_fields) || !next.feature_fields.includes(next[name])) next[name] = '';
    }
    if (key === 'explain_feature' && next.explain_partner === value) next.explain_partner = '';
  }
  return next;
}
export function fields(sp: Spec, params: Values, layers: GeoLayer[], table?: Columns) {
  const src = table || layers.find((l) => l.name === params[sp.sourceParam || 'layer']);
  return ((sp.numericOnly ? src?.numericColumns : src?.columns) || []).filter(
    (c) =>
      c !== '_fid' &&
      !(sp.key === 'feature_fields' && c === params.target_field) &&
      (!['explain_feature', 'explain_partner'].includes(sp.key) ||
        (Array.isArray(params.feature_fields) &&
          params.feature_fields.includes(c) &&
          (sp.key !== 'explain_partner' || c !== params.explain_feature))) &&
      !(sp.key === 'features' && c === params.target),
  );
}
export function required(tool: Tool, p: Spec) {
  return (
    !!p.required ||
    (tool.id === 'dl_semantic_seg' && p.key === 'class_field') ||
    (hasTables(tool) && ['layer', 'table_path'].includes(p.key)) ||
    (p.key === 'output_name' && !!p.default)
  );
}
export function errors(
  tool: Tool,
  specs: Spec[],
  params: Values,
  layers: GeoLayer[],
  zh: boolean,
  table?: Columns,
) {
  const issues: Record<string, string> = {};
  const seen = new Set<unknown>();
  const bands = new Set<number>();
  const bandCount = layers.find((l) => l.name === params.raster_layer)?.raster?.stats.bandCount;
  for (const p of specs) {
    const k = p.key,
      v = params[k],
      s = String(v ?? '').trim(),
      n = Number(v);
    if (!s) {
      if (required(tool, p)) issues[k] = zh ? '请填写此项' : 'Required';
      continue;
    }
    if (isLayer(p) && !layers.some((l) => l.name === v && matches(tool, p, l)))
      issues[k] = zh ? '图层已变更，请重新选择' : 'Layer unavailable';
    if (p.distinct) {
      if (seen.has(v)) issues[k] = zh ? '请选择不同的输入' : 'Choose a different input';
      seen.add(v);
    }
    if (['output_name', 'mask_name'].includes(k) && /[<>:"/\\|?*]/.test(s))
      issues[k] = zh ? '请仅填写名称，不含路径或保留符号' : 'Enter a name without a path';
    if (['output_name', 'mask_name'].includes(k) && layers.some((l) => l.name === s))
      issues[k] = zh ? '同名图层已存在' : 'Name already used';
    if (p.type === 'number') {
      if (!Number.isFinite(n) || n < (p.min ?? -Infinity) || n > (p.max ?? Infinity))
        issues[k] = (zh ? '允许范围 ' : 'Range ') + (p.min ?? '−∞') + ' – ' + (p.max ?? '∞');
      else if (p.step === 1 && !Number.isInteger(n)) issues[k] = zh ? '请输入整数' : 'Integer required';
      else if (isBand(p) && bandCount && n > bandCount)
        issues[k] = (zh ? '影像波段数 ' : 'Band count ') + bandCount;
      else if ((tool.id === 'rs_spectral_indices' || !!params.use_indices) && isBand(p) && n > 0) {
        if (bands.has(n)) issues[k] = zh ? '通道不能重复使用同一波段' : 'Duplicate band';
        bands.add(n);
      }
    }
    if (k === 'feature_fields' && Array.isArray(v) && v.length < (tool.minFeatures || 1))
      issues[k] = '请至少选择 ' + tool.minFeatures + ' 个自变量';
    if (isField(p)) {
      const cols = fields(p, params, layers, table);
      if ((Array.isArray(v) ? v : [v]).some((x) => !cols.includes(String(x))))
        issues[k] = zh ? '请重新选择可用字段' : 'Invalid field';
    }
  }
  return issues;
}
