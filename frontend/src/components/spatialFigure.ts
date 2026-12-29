import type { GeoLayer } from '../types';

export type SpatialRequest = { layer: string; field?: string };
export type Method = 'auto' | 'signed' | 'equal' | 'quantile' | 'category' | 'manual';
export const comparisons = {
  lt: '<',
  lte: '≤',
  gt: '>',
  gte: '≥',
  abs: '绝对值 ≥',
  eq: '等于',
  ne: '不等于',
};
export type MapCondition = {
  field: string;
  op: keyof typeof comparisons;
  value: string;
  mode: 'outline' | 'fade' | 'filter';
};
export type MapSpec = {
  condition?: MapCondition;
  reverse?: boolean;
  layerId: string;
  layer: string;
  field: string;
  title: string;
  method: Method;
  palette: keyof typeof palettes;
  levels: number;
  cuts: string;
  sharedFields: string[];
  legend: boolean;
  colorBar?: boolean;
  scaleUnit?: 'auto' | 'm' | 'km' | 'mi';
  scaleStyle?: 'line' | 'blocks';
  northStyle?: 'split' | 'solid' | 'ring';
  north: boolean;
  scale: boolean;
  symbol: number;
};
export const palettes = {
  auto: [] as string[],
  diverging: ['#2166ac', '#67a9cf', '#d1e5f0', '#f7f7f7', '#fddbc7', '#ef8a62', '#b2182b'],
  teal: ['#f7fcfd', '#ccece6', '#66c2a4', '#238b8d', '#005824'],
  purple: ['#fff7ec', '#fdd49e', '#fc8d59', '#d7301f', '#7f0000'],
  viridis: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'],
  classes: [
    '#3373ac',
    '#db634a',
    '#279981',
    '#e4b23d',
    '#9561a9',
    '#539fb7',
    '#b94781',
    '#6c8f47',
    '#d58951',
    '#63748c',
    '#96594c',
    '#808542',
  ],
};
const missing = '#d1d5db';
const esc = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const empty = (v: unknown) =>
  v == null || String(v).trim() === '' || (typeof v === 'number' && !Number.isFinite(v));
const num = (v: unknown) => (empty(v) || !['string', 'number'].includes(typeof v) ? NaN : Number(v));
function ramp(colors: string[], n: number) {
  if (n <= 1) return [colors[Math.floor(colors.length / 2)]];
  return Array.from({ length: n }, (_, i) => {
    const k = (i * (colors.length - 1)) / (n - 1),
      low = Math.floor(k),
      high = Math.ceil(k);
    return (
      '#' +
      [1, 3, 5]
        .map((j) => {
          const a = parseInt(colors[low].slice(j, j + 2), 16),
            b = parseInt(colors[high].slice(j, j + 2), 16);
          return Math.round(a + (b - a) * (k - low))
            .toString(16)
            .padStart(2, '0');
        })
        .join('')
    );
  });
}
export const categoryName = (s: string) =>
  /lisa_(code|type|class)|cluster(_?id)?$|class(_?id)?$|分区类型|类别|聚类|类型|分组|分区编码/i.test(s);
export const signedName = (s: string) =>
  /^(beta[_\d]|b_|coef|t_|gi_?z|gi_bin|lisa_i)|resid|_beta|残差|系数|局部贡献|shap_/i.test(s);
export function fieldLabel(s: string) {
  if (/^beta_/i.test(s)) return 'β (' + s.slice(5) + ')';
  if (/^t_/.test(s)) return 't (' + s.slice(2) + ')';
  return (
    (
      {
        gwr_local_R2: '局部 R²',
        local_R2: '局部 R²',
        local_r2: '局部 R²',
        gwr_pred: 'GWR 预测值',
        gwr_resid: 'GWR 残差',
        ols_std_resid: '标准化残差',
        GiZScore: 'Gi* Z 得分',
        Gi_Bin: 'Gi* 置信分级',
        lisa_code: 'LISA 聚类编码',
        lisa_I: '局部 Moran I',
        cluster_id: '聚类分区',
      } as Record<string, string>
    )[s] || s
  );
}
export function values(layer: GeoLayer, field: string) {
  return (layer.geojson?.features || []).map((f) => f.properties?.[field]);
}
const fmt = (v: number) => String(+v.toPrecision(4));
export function classify(layer: GeoLayer, spec: MapSpec) {
  const fields = spec.sharedFields.length > 1 ? spec.sharedFields : [spec.field];
  if (fields.some((f) => !layer.columns.includes(f))) throw Error('关联字段已变化，请重新选择字段。');
  const all = fields.flatMap((field) => values(layer, field));
  const valid = all.filter((x) => !empty(x));
  if (!valid.length) throw Error('字段没有有效值');
  const numeric = valid.every((v) => Number.isFinite(num(v)));
  const nums = numeric ? valid.map(num).sort((a, b) => a - b) : [];
  const min = nums[0],
    max = nums[nums.length - 1];
  const method =
    spec.method !== 'auto'
      ? spec.method
      : !numeric || fields.some(categoryName)
        ? 'category'
        : (min < 0 && max > 0) || fields.some(signedName)
          ? 'signed'
          : 'equal';
  const palette =
    spec.palette === 'auto'
      ? method === 'category'
        ? 'classes'
        : method === 'signed'
          ? 'diverging'
          : 'teal'
      : spec.palette;
  const colorsFor = (n: number) =>
    palette === 'classes' ? palettes.classes.slice(0, n) : ramp(palettes[palette], n);
  let labels: string[] = [],
    colors: string[] = [],
    index: (v: unknown) => number;
  if (method === 'category') {
    const keys = Array.from(new Set(valid.map(String))).sort((a, b) =>
      a.localeCompare(b, 'zh', { numeric: true }),
    );
    if (keys.length > 12) throw Error('唯一值超过 12 种。请先合并类别或改用数值分级。');
    labels = keys;
    colors = colorsFor(keys.length);
    index = (v) => keys.indexOf(String(v));
  } else {
    if (!numeric) throw Error('包含文本类别，请使用唯一值着色。');
    if (min === max && method !== 'manual') {
      labels = [fmt(min)];
      colors = [
        method === 'signed'
          ? palettes[palette][
              min < 0 ? 0 : min > 0 ? palettes[palette].length - 1 : Math.floor(palettes[palette].length / 2)
            ]
          : colorsFor(5)[3],
      ];
      index = () => 0;
    } else if (method === 'signed') {
      const n = Math.floor(spec.levels / 2),
        bound = Math.max(-min, max);
      colors = colorsFor(n * 2 + 1);
      for (let i = n; i > 0; i--)
        labels.push('[' + fmt((-bound * i) / n) + ', ' + fmt((-bound * (i - 1)) / n) + ')');
      labels.push('0');
      for (let i = 1; i <= n; i++)
        labels.push('(' + fmt((bound * (i - 1)) / n) + ', ' + fmt((bound * i) / n) + ']');
      index = (v) => {
        const value = num(v);
        if (value === 0) return n;
        let bin = 1;
        while (bin < n && Math.abs(value) > (bound * bin) / n) bin++;
        return n + Math.sign(value) * bin;
      };
    } else {
      let breaks: number[];
      if (method === 'manual') {
        breaks = spec.cuts
          .trim()
          .split(/[，,\s]+/)
          .map(num);
        if (
          !breaks.length ||
          breaks.length > 9 ||
          breaks.some((x, i) => !Number.isFinite(x) || (i > 0 && x <= breaks[i - 1]))
        )
          throw Error('请输入 1 到 9 个严格递增的内部分界值。');
      } else {
        breaks = Array.from(
          new Set(
            Array.from({ length: spec.levels - 1 }, (_, i) => {
              const p = (i + 1) / spec.levels;
              if (method === 'equal') return min + (max - min) * p;
              const z = p * (nums.length - 1),
                a = Math.floor(z),
                b = Math.ceil(z);
              return nums[a] + (nums[b] - nums[a]) * (z - a);
            }),
          ),
        ).filter((x) => x < max);
      }
      // Closely spaced estimates need more significant digits to keep legend intervals distinct.
      let digits = 4;
      while (digits < 17 && new Set(breaks.map((n) => +n.toPrecision(digits))).size < breaks.length) digits++;
      const ticks = breaks.map((n) => String(method === 'manual' ? n : +n.toPrecision(digits)));
      labels = ticks.map((b, i) => (i ? '(' + ticks[i - 1] + ', ' + b + ']' : '≤ ' + b));
      labels.push('> ' + ticks[ticks.length - 1]);
      colors = colorsFor(labels.length);
      index = (v) => {
        const i = breaks.findIndex((c) => num(v) <= c);
        return i < 0 ? breaks.length : i;
      };
    }
  }
  if (spec.reverse) colors.reverse();
  const hasNoData = all.length > valid.length;
  if (hasNoData) {
    colors.push(missing);
    labels.push('无数据');
  }
  return {
    method,
    labels,
    colors,
    color: (v: unknown) => (empty(v) ? missing : colors[index(v)] || missing),
  };
}

type XY = [number, number];
function project(coord: unknown): XY {
  if (
    !Array.isArray(coord) ||
    !Number.isFinite(coord[0]) ||
    !Number.isFinite(coord[1]) ||
    Math.abs(coord[1]) > 85.05113 ||
    Math.abs(coord[0]) > 180
  )
    throw Error('坐标超出 Web Mercator 显示范围。');
  return [(coord[0] * Math.PI) / 180, -Math.asinh(Math.tan((coord[1] * Math.PI) / 180))];
}
function visit(c: unknown, fn: (p: XY) => void) {
  if (!Array.isArray(c)) throw Error('图层中有不支持的几何。');
  if (typeof c[0] === 'number') fn(project(c));
  else for (const v of c) visit(v, fn);
}
const nice = (v: number) => {
  const power = 10 ** Math.floor(Math.log10(v));
  return [5, 2, 1].find((n) => power * n <= v)! * power;
};
const compact = (v: number) => String(Math.round(v * 1000) / 1000);
function drawLegend(labels: string[], colors: string[], bar = false) {
  const step = Math.min(24, 218 / labels.length);
  return labels
    .map((label, i) => {
      const y = 47 + i * step;
      const length = Array.from(label).reduce((l, c) => l + (c.charCodeAt(0) > 255 ? 14 : 7.8), 0);
      return (
        '<rect x="316" y="' +
        y +
        '" width="19" height="' +
        (bar ? step : Math.min(15, step - 2)) +
        '" fill="' +
        esc(colors[i]) +
        '" stroke="#555" stroke-width=".35"/>' +
        '<text x="342" y="' +
        (y + 12) +
        '" font-size="14" ' +
        (length > 127 ? 'textLength="125" lengthAdjust="spacingAndGlyphs"' : '') +
        '>' +
        esc(label) +
        '</text>'
      );
    })
    .join('');
}
function selectByField(layer: GeoLayer, rule: MapCondition) {
  if (!layer.columns.includes(rule.field)) throw Error('筛选字段已变化，请重新选择。');
  const text = rule.value.trim();
  const limit = num(text);
  const equality = rule.op === 'eq' || rule.op === 'ne';
  if (!text || (!equality && !Number.isFinite(limit)) || (rule.op === 'abs' && limit < 0))
    throw Error('请填写有效的筛选值，绝对值阈值必须非负。');
  const matches = values(layer, rule.field).map((v) => {
    if (empty(v)) return false;
    if (equality) {
      const equal = typeof v === 'number' ? v === limit : String(v).trim() === text;
      return rule.op === 'eq' ? equal : !equal;
    }
    const value = num(v);
    if (!Number.isFinite(value)) throw Error('筛选字段包含文本，请使用等于或不等于。');
    switch (rule.op) {
      case 'abs':
        return Math.abs(value) >= limit;
      case 'lt':
        return value < limit;
      case 'lte':
        return value <= limit;
      case 'gt':
        return value > limit;
      case 'gte':
        return value >= limit;
      default:
        throw Error('请选择筛选条件。');
    }
  });
  const count = matches.filter(Boolean).length;
  if (!count) throw Error('没有符合条件的要素，请检查字段或阈值。');
  const action = { outline: '加粗', fade: '突出', filter: '仅显示' }[rule.mode];
  const expr = rule.op === 'abs' ? '|' + rule.field + '| ≥' : rule.field + ' ' + comparisons[rule.op];
  const label = action + ' ' + expr + ' ' + text + '  (n=' + count + '/' + matches.length + ')';
  const width = Array.from(label).reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 14 : 7.7), 0);
  return {
    matches,
    note:
      '<text x="164" y="295" font-size="14" ' +
      (width > 306 ? 'textLength="305" lengthAdjust="spacingAndGlyphs"' : '') +
      '>' +
      esc(label) +
      '</text>',
  };
}
export function spatialSVG(layer: GeoLayer, spec: MapSpec): string {
  const features = layer.geojson?.features || [];
  const raster = layer.layerType === 'raster' ? layer.raster : null;
  const rect = (x: number, y: number, w: number, h: number) =>
    'x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"';
  let body = '',
    legend = '',
    bar = '',
    note = '';
  if (raster) {
    const stops = raster.stats.legend || [];
    if (!/^data:image\/(png|jpeg|webp);base64,/i.test(raster.imageUrl)) throw Error('当前栅格预览不可用。');
    const categorical = raster.stats.renderMode === 'categorical';
    const show =
      spec.legend &&
      stops.length > 0 &&
      raster.stats.renderMode !== 'rgb' &&
      (!categorical || stops.length <= 12);
    body =
      '<image ' +
      rect(8, 39, show ? 292 : 464, 261) +
      ' href="' +
      raster.imageUrl +
      '" preserveAspectRatio="xMidYMid meet"/>';
    if (show) {
      if (categorical)
        legend = drawLegend(
          stops.map((s) => s.label || String(s.value)),
          stops.map((s) => s.color),
        );
      else {
        legend =
          '<defs><linearGradient id="rasterRamp" x1="0" x2="0" y1="0" y2="1">' +
          stops
            .map(
              (st, i) =>
                '<stop offset="' +
                i / Math.max(1, stops.length - 1) +
                '" stop-color="' +
                esc(st.color) +
                '"/>',
            )
            .join('') +
          '</linearGradient></defs><rect x="316" y="48" width="19" height="215" stroke="#000" stroke-width="0.45" fill="url(#rasterRamp)"/>';
        const interval = Math.max(1, Math.ceil(stops.length / 10));
        legend += stops
          .map((st, i) =>
            i % interval && i !== stops.length - 1
              ? ''
              : '<text x="343" y="' +
                (53 + (215 * i) / Math.max(1, stops.length - 1)) +
                '" font-size="14">' +
                esc(st.label || String(st.value)) +
                '</text>',
          )
          .join('');
      }
    }
  } else {
    if (!features.length || features.length !== layer.featureCount)
      throw Error('请先加载包含完整几何的空间结果图层。');
    const style = classify(layer, spec);
    const selection = spec.condition && selectByField(layer, spec.condition);
    if (selection) note = selection.note;
    if (!values(layer, spec.field).some((v) => !empty(v))) throw Error(spec.field + ' 没有有效值。');
    let west = Infinity,
      south = -Infinity,
      east = -Infinity,
      north = Infinity;
    for (const f of features)
      visit(f.geometry?.coordinates, ([x, y]) => {
        west = Math.min(west, x);
        east = Math.max(east, x);
        north = Math.min(north, y);
        south = Math.max(south, y);
      });
    const dx = east - west,
      dy = south - north;
    if (!Number.isFinite(dx) || dx > Math.PI) throw Error('几何为空或跨越日期变更线，需先处理投影范围。');
    const width = spec.legend ? 284 : 448,
      height = spec.scale || selection ? 210 : 250;
    const k = dx || dy ? Math.min(width / dx, height / dy) : 1;
    const xy = (c: unknown) => {
      const [x, y] = project(c);
      return (
        compact(16 + width / 2 + (x - (west + east) / 2) * k) +
        ' ' +
        compact(44 + height / 2 + (y - (south + north) / 2) * k)
      );
    };
    const line = (arr: unknown[]) => 'M' + arr.map(xy).join('L');
    function shape(type: string, coords: unknown, color: string, strong: boolean): string {
      if (!Array.isArray(coords)) throw Error('存在无效几何，请先检查数据。');
      if (type.startsWith('Multi')) return coords.map((c) => shape(type.slice(5), c, color, strong)).join('');
      if (type === 'Point') {
        const [x, y] = xy(coords).split(' ');
        return (
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="' +
          spec.symbol +
          '" fill="' +
          color +
          '" stroke="#171b20" stroke-width="' +
          (strong ? 1.65 : 0.35) +
          '"/>'
        );
      }
      if (type === 'LineString')
        return (
          '<path d="' +
          line(coords) +
          '" fill="none" stroke="' +
          color +
          '" stroke-width="' +
          (Math.max(0.45, spec.symbol * 0.65) + (strong ? 2 : 0)) +
          '"/>'
        );
      if (type === 'Polygon')
        return (
          '<path d="' +
          coords.map((c) => line(c) + 'Z').join('') +
          '" fill-rule="evenodd" fill="' +
          color +
          '" stroke="#353b43" stroke-width="' +
          compact(0.13 * spec.symbol + (strong ? 1.45 : 0)) +
          '"/>'
        );
      throw Error('请将复合几何拆成点、线或面图层后再制图。');
    }
    body = features
      .map((f, i) => {
        const match = selection?.matches[i];
        if (!match && spec.condition?.mode === 'filter') return '';
        const geom = shape(
          f.geometry.type,
          f.geometry.coordinates,
          style.color(f.properties?.[spec.field]),
          !!match && spec.condition?.mode === 'outline',
        );
        return !match && spec.condition?.mode === 'fade' ? '<g opacity="0.18">' + geom + '</g>' : geom;
      })
      .join('');
    if (spec.legend) legend = drawLegend(style.labels, style.colors, spec.colorBar);
    if (spec.scale && (dx || dy)) {
      const lat = Math.atan(Math.sinh(-(north + south) / 2));
      const metres = (6378137 * Math.cos(lat)) / Math.sqrt(1 - 0.00669437999014 * Math.sin(lat) ** 2) / k;
      const unit = spec.scaleUnit || 'auto',
        factor = unit === 'mi' ? 1609.344 : 1;
      const n = nice((metres * 112) / factor) * factor,
        length = n / metres;
      const caption =
        unit === 'mi'
          ? fmt(n / factor) + ' mi'
          : unit === 'km' || (unit === 'auto' && n >= 1000)
            ? fmt(n / 1000) + ' km'
            : fmt(n) + ' m';
      const type = spec.scaleStyle === 'blocks';
      bar = type
        ? Array.from(
            { length: 4 },
            (_, i) =>
              '<rect ' +
              rect(17 + (i * length) / 4, 273, length / 4, 7) +
              ' fill="' +
              (i % 2 ? '#fff' : '#000') +
              '" stroke="#000" stroke-width=".9"/>',
          ).join('')
        : '<path d="M17 275v6h' + compact(length) + 'v-6" fill="none" stroke="#000" stroke-width="1.6"/>';
      bar +=
        '<text x="17" y="297" font-size="14">0</text><text x="' +
        compact(17 + length) +
        '" y="297" font-size="14" text-anchor="middle">' +
        caption +
        '</text>';
    }
  }
  const title = spec.title;
  const group = (id: string, value: string) =>
    value
      ? '<g data-art="' +
        id +
        '"' +
        (id === 'legend' && spec.colorBar ? ' data-bar="true"' : '') +
        '>' +
        value +
        '</g>'
      : '';
  const north =
    spec.north && !raster
      ? '<text x="453" y="16" font-size="14" text-anchor="middle" font-weight="bold">N</text>' +
        (spec.northStyle === 'ring' ? '<circle cx="453" cy="31" r="12" fill="none" stroke="#000"/>' : '') +
        (spec.northStyle === 'solid'
          ? '<path d="M453 19L446 39L453 35L460 39Z" stroke="#000" fill="#000"/>'
          : '<path d="M453 19L446 39L453 35L460 39Z" stroke="#000" fill="#fff"/><path d="M453 19L446 39L453 35Z" fill="#000"/>')
      : '';
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="310" viewBox="0 0 480 310" font-family="Arial,Microsoft YaHei,sans-serif" fill="#000">' +
    '<rect width="480" height="310" fill="#fff"/>' +
    group(
      'title',
      '<text x="14" y="24" font-weight="bold" font-size="18" ' +
        (title.length > 23 ? 'textLength="398" lengthAdjust="spacingAndGlyphs"' : '') +
        '>' +
        esc(title) +
        '</text>',
    ) +
    '<g data-art="geom" stroke-linejoin="round">' +
    body +
    '</g>' +
    group('legend', legend) +
    group('scale', bar ? '<g>' + bar + '</g>' : '') +
    group('note', note) +
    group('north', north ? '<g>' + north + '</g>' : '') +
    '</svg>'
  );
}
