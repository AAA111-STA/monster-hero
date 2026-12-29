import type { ClassificationMethod, ColorRampId, GeoLayer } from './types';

export type RampCategory =
  | '遥感常用'
  | '地形/高程'
  | '植被/指数'
  | '热力/红外'
  | '感知均匀'
  | '发散'
  | '顺序'
  | '分类'
  | '灰度'
  | '自定义';

export interface RampDef {
  id: string;
  label: string;
  category: RampCategory;
  colors: string[];
  description?: string;
  custom?: boolean;
}

/** 遥感与 GIS 常用色带库（内置官方经典色带 + 遥感专题色带） */
const BUILTIN_RAMPS: RampDef[] = [
  // ---------- 遥感常用 ----------
  { id: 'NDVI', label: 'NDVI 植被指数', category: '植被/指数', description: '棕—黄—绿，低值裸土/高值茂密植被', colors: ['#7F3B08', '#B35806', '#E08214', '#FDB863', '#FEE0B6', '#FFFFBF', '#D9EF8B', '#A6D96A', '#66BD63', '#1A9850', '#006837'] },
  { id: 'NDWI', label: 'NDWI 水体指数', category: '植被/指数', description: '棕—白—蓝绿，突出水体', colors: ['#8C510A', '#BF812D', '#DFC27D', '#F6E8C3', '#F5F5F5', '#C7EAE5', '#80CDC1', '#35978F', '#01665E'] },
  { id: 'EVI', label: 'EVI 增强植被', category: '植被/指数', colors: ['#A6611A', '#DFC27D', '#F5F5F5', '#A6DBA0', '#1B7837'] },
  { id: 'SAVI', label: 'SAVI 土壤调节植被', category: '植被/指数', colors: ['#D7191C', '#FDAE61', '#FFFFBF', '#A6D96A', '#1A9641'] },
  { id: 'NDBI', label: 'NDBI 建筑指数', category: '植被/指数', description: '浅—深红，高值建设用地', colors: ['#FFF5EB', '#FEE6CE', '#FDD0A2', '#FDAE6B', '#FD8D3C', '#F16913', '#D94801', '#A63603', '#7F2704'] },
  { id: 'DEM', label: 'DEM 高程分层设色', category: '地形/高程', description: '绿—黄—棕—雪白，经典地形渲染', colors: ['#0B6623', '#2E8B57', '#7FBF7F', '#C7E9B4', '#EDF8B1', '#FFF7BC', '#FEC44F', '#D95F0E', '#993404', '#7A4B2A', '#FFFFFF'] },
  { id: 'Terrain', label: 'Terrain 地形', category: '地形/高程', colors: ['#333399', '#0099CC', '#66CCFF', '#008000', '#66CC33', '#FFFF99', '#CC9966', '#996633', '#FFFFFF'] },
  { id: 'GistEarth', label: 'Gist Earth 全球地形', category: '地形/高程', colors: ['#000000', '#0D1B3E', '#274E6E', '#3B7A57', '#6B8E23', '#B8860B', '#D2B48C', '#F5F5DC', '#FFFFFF'] },
  { id: 'Bathymetry', label: 'Bathymetry 水深', category: '地形/高程', colors: ['#000033', '#003366', '#006699', '#3399CC', '#66CCCC', '#99E6E6', '#CCFFFF'] },
  { id: 'Slope', label: '坡度（缓→陡）', category: '地形/高程', colors: ['#00A600', '#E6E600', '#F2A900', '#E60000', '#8B0000', '#4D004D'] },
  { id: 'Hillshade', label: 'Hillshade 晕渲', category: '灰度', colors: ['#000000', '#3C3C3C', '#808080', '#BFBFBF', '#FFFFFF'] },
  { id: 'Thermal', label: 'Thermal 热红外温度', category: '热力/红外', description: '黑—蓝—紫—红—黄—白，经典热成像', colors: ['#000010', '#0000FF', '#6A00B0', '#FF0000', '#FF7F00', '#FFFF00', '#FFFFFF'] },
  { id: 'LST', label: 'LST 地表温度', category: '热力/红外', colors: ['#313695', '#4575B4', '#74ADD1', '#ABD9E9', '#FFFFBF', '#FEE090', '#FDAE61', '#F46D43', '#D73027', '#A50026'] },
  { id: 'Thermal_IR', label: '红外热成像（Inferno）', category: '热力/红外', colors: ['#000004', '#320A5E', '#781C6D', '#BB3754', '#ED6925', '#FBB61A', '#FCFFA4'] },
  { id: 'Fire', label: 'Fire 火点/热异常', category: '热力/红外', colors: ['#000000', '#4D0000', '#B30000', '#FF4500', '#FFD700', '#FFFFFF'] },
  { id: 'SAR', label: 'SAR 后向散射强度', category: '遥感常用', description: '黑—白雷达强度（dB）', colors: ['#000000', '#2B2B2B', '#5C5C5C', '#8F8F8F', '#C4C4C4', '#FFFFFF'] },
  { id: 'SAR_dB', label: 'SAR dB（反向）', category: '遥感常用', colors: ['#F7F7F7', '#BDBDBD', '#737373', '#2B2B2B', '#000000'] },
  { id: 'InSAR', label: 'InSAR 相位（循环）', category: '遥感常用', colors: ['#000080', '#0000FF', '#00FFFF', '#80FF80', '#FFFF00', '#FF8000', '#FF0000', '#FF00FF', '#800080', '#000080'] },
  { id: 'Landsat_FCC', label: 'Landsat 假彩色（植被红）', category: '遥感常用', colors: ['#000000', '#2E0854', '#7F0000', '#CC0000', '#FF3300', '#FFB000', '#FFFF66', '#FFFFFF'] },
  { id: 'WorldCover', label: 'ESA WorldCover 土地覆被', category: '分类', description: '11 类：林地/灌丛/草地/农田/建设用地/裸地/冰雪/水体/湿地/红树林/苔原', colors: ['#006400', '#FFBB22', '#FFFF4C', '#F096FF', '#FA0000', '#B4B4B4', '#F0F0F0', '#0032C8', '#0096A0', '#F4A460', '#87CEEB'] },
  { id: 'NLCD', label: 'NLCD 土地覆被', category: '分类', colors: ['#466B9F', '#D1DEF8', '#DEC5C5', '#D99282', '#EB0000', '#AB0000', '#B3AC9F', '#68AB5F', '#1C5F2C', '#B5C58F', '#CCB879', '#BFBFBF', '#DCD939', '#AB6C28', '#B8D9EB', '#6C9FB8'] },
  { id: 'IGBP', label: 'IGBP 17 类地表覆盖', category: '分类', colors: ['#05450A', '#086A10', '#54A708', '#78D203', '#009900', '#C6B044', '#DCD159', '#DAE050', '#FBFF13', '#B6FF05', '#27FF87', '#C24F44', '#A5A5A5', '#FF6D4D', '#69FFF8', '#F9FFA4', '#1C0D02'] },

  // ---------- 感知均匀 ----------
  { id: 'Viridis', label: 'Viridis', category: '感知均匀', colors: ['#440154', '#482878', '#3E4A89', '#31688E', '#26828E', '#1F9E89', '#35B779', '#6DCD59', '#B4DE2C', '#FDE725'] },
  { id: 'Plasma', label: 'Plasma', category: '感知均匀', colors: ['#0D0887', '#41049D', '#6A00A8', '#8F0DA4', '#B12A90', '#CC4778', '#E16462', '#F2844B', '#FCA636', '#FCCE25', '#F0F921'] },
  { id: 'Inferno', label: 'Inferno', category: '感知均匀', colors: ['#000004', '#1B0C41', '#4A0C6B', '#781C6D', '#A52C60', '#CF4446', '#ED6925', '#FB9B06', '#F7D13D', '#FCFFA4'] },
  { id: 'Magma', label: 'Magma', category: '感知均匀', colors: ['#000004', '#1B0C41', '#4A0C6B', '#781C6D', '#A52C60', '#CF4446', '#ED6925', '#FB9B06', '#F7D13D', '#FCFDBF'] },
  { id: 'Cividis', label: 'Cividis（色盲友好）', category: '感知均匀', colors: ['#00204D', '#00306F', '#39486B', '#5D5C64', '#7A7A6E', '#979789', '#B5B68F', '#D4D5A1', '#F5F5B0'] },
  { id: 'Turbo', label: 'Turbo 高对比彩虹', category: '感知均匀', colors: ['#30123B', '#4145AB', '#4675ED', '#39A2FC', '#1BCFD5', '#24E8A5', '#62FC6B', '#A2FC3C', '#D9E520', '#F9BA38', '#F68231', '#E14C25', '#B9251A', '#7A0403'] },
  { id: 'Rainbow', label: 'Rainbow 彩虹', category: '感知均匀', colors: ['#6E40AA', '#4C6EDB', '#2A93F8', '#1DB7C9', '#1ED68B', '#4AE94F', '#8DF32B', '#D1F226', '#F9D423', '#F8A236', '#EC6A4C', '#D23D6A', '#A33088'] },
  { id: 'Jet', label: 'Jet 经典伪彩色', category: '感知均匀', colors: ['#00007F', '#0000FF', '#007FFF', '#00FFFF', '#7FFF7F', '#FFFF00', '#FF7F00', '#FF0000', '#7F0000'] },

  // ---------- 发散 ----------
  { id: 'RdYlGn', label: 'RdYlGn 红—黄—绿', category: '发散', colors: ['#A50026', '#D73027', '#F46D43', '#FDAE61', '#FEE08B', '#FFFFBF', '#D9EF8B', '#A6D96A', '#66BD63', '#1A9850', '#006837'] },
  { id: 'RdYlBu', label: 'RdYlBu 红—黄—蓝', category: '发散', colors: ['#A50026', '#D73027', '#F46D43', '#FDAE61', '#FEE090', '#FFFFBF', '#E0F3F8', '#ABD9E9', '#74ADD1', '#4575B4', '#313695'] },
  { id: 'RdBu', label: 'RdBu 红—蓝', category: '发散', colors: ['#67001F', '#B2182B', '#D6604D', '#F4A582', '#FDDBC7', '#F7F7F7', '#D1E5F0', '#92C5DE', '#4393C3', '#2166AC', '#053061'] },
  { id: 'Coolwarm', label: 'Coolwarm 冷暖', category: '发散', colors: ['#3B4CC0', '#6788EE', '#9ABBFF', '#C9D7F0', '#EDD1C2', '#F7A889', '#E26952', '#B40426'] },
  { id: 'Spectral', label: 'Spectral 光谱发散', category: '发散', colors: ['#9E0142', '#D53E4F', '#F46D43', '#FDAE61', '#FEE08B', '#FFFFBF', '#E6F598', '#ABDDA4', '#66C2A5', '#3288BD', '#5E4FA2'] },
  { id: 'PiYG', label: 'PiYG 粉—绿', category: '发散', colors: ['#8E0152', '#C51B7D', '#DE77AE', '#F1B6DA', '#FDE0EF', '#F7F7F7', '#E6F5D0', '#B8E186', '#7FBC41', '#4D9221', '#276419'] },
  { id: 'PRGn', label: 'PRGn 紫—绿', category: '发散', colors: ['#40004B', '#762A83', '#9970AB', '#C2A5CF', '#E7D4E8', '#F7F7F7', '#D9F0D3', '#A6DBA0', '#5AAE61', '#1B7837', '#00441B'] },
  { id: 'BrBG', label: 'BrBG 棕—青', category: '发散', colors: ['#543005', '#8C510A', '#BF812D', '#DFC27D', '#F6E8C3', '#F5F5F5', '#C7EAE5', '#80CDC1', '#35978F', '#01665E', '#003C30'] },
  { id: 'RdGy', label: 'RdGy 红—灰', category: '发散', colors: ['#67001F', '#B2182B', '#D6604D', '#F4A582', '#FDDBC7', '#FFFFFF', '#E0E0E0', '#BABABA', '#878787', '#4D4D4D', '#1A1A1A'] },
  { id: 'PuOr', label: 'PuOr 紫—橙', category: '发散', colors: ['#2D004B', '#542788', '#8073AC', '#B2ABD2', '#D8DAEB', '#F7F7F7', '#FEE0B6', '#FDB863', '#E08214', '#B35806', '#7F3B08'] },
  { id: 'Seismic', label: 'Seismic 蓝—白—红', category: '发散', colors: ['#00004D', '#0000FF', '#8080FF', '#FFFFFF', '#FF8080', '#FF0000', '#4D0000'] },

  // ---------- 顺序 ----------
  { id: 'Blues', label: 'Blues 蓝', category: '顺序', colors: ['#F7FBFF', '#DEEBF7', '#C6DBEF', '#9ECAE1', '#6BAED6', '#4292C6', '#2171B5', '#08519C', '#08306B'] },
  { id: 'Greens', label: 'Greens 绿', category: '顺序', colors: ['#F7FCF5', '#E5F5E0', '#C7E9C0', '#A1D99B', '#74C476', '#41AB5D', '#238B45', '#006D2C', '#00441B'] },
  { id: 'Reds', label: 'Reds 红', category: '顺序', colors: ['#FFF5F0', '#FEE0D2', '#FCBBA1', '#FC9272', '#FB6A4A', '#EF3B2C', '#CB181D', '#A50F15', '#67000D'] },
  { id: 'Oranges', label: 'Oranges 橙', category: '顺序', colors: ['#FFF5EB', '#FEE6CE', '#FDD0A2', '#FDAE6B', '#FD8D3C', '#F16913', '#D94801', '#A63603', '#7F2704'] },
  { id: 'Purples', label: 'Purples 紫', category: '顺序', colors: ['#FCFBFD', '#EFEDF5', '#DADAEB', '#BCBDDC', '#9E9AC8', '#807DBA', '#6A51A3', '#54278F', '#3F007D'] },
  { id: 'YlOrRd', label: 'YlOrRd 黄—橙—红', category: '顺序', colors: ['#FFFFCC', '#FFEDA0', '#FED976', '#FEB24C', '#FD8D3C', '#FC4E2A', '#E31A1C', '#BD0026', '#800026'] },
  { id: 'YlOrBr', label: 'YlOrBr 黄—橙—棕', category: '顺序', colors: ['#FFFFE5', '#FFF7BC', '#FEE391', '#FEC44F', '#FE9929', '#EC7014', '#CC4C02', '#993404', '#662506'] },
  { id: 'YlGnBu', label: 'YlGnBu 黄—绿—蓝', category: '顺序', colors: ['#FFFFD9', '#EDF8B1', '#C7E9B4', '#7FCDBB', '#41B6C4', '#1D91C0', '#225EA8', '#253494', '#081D58'] },
  { id: 'YlGn', label: 'YlGn 黄—绿', category: '顺序', colors: ['#FFFFE5', '#F7FCB9', '#D9F0A3', '#ADDD8E', '#78C679', '#41AB5D', '#238443', '#006837', '#004529'] },
  { id: 'OrRd', label: 'OrRd 橙—红', category: '顺序', colors: ['#FFF7EC', '#FEE8C8', '#FDD49E', '#FDBB84', '#FC8D59', '#EF6548', '#D7301F', '#B30000', '#7F0000'] },
  { id: 'PuBuGn', label: 'PuBuGn 紫—蓝—绿', category: '顺序', colors: ['#FFF7FB', '#ECE2F0', '#D0D1E6', '#A6BDDB', '#67A9CF', '#3690C0', '#02818A', '#016C59', '#014636'] },
  { id: 'BuGn', label: 'BuGn 蓝—绿', category: '顺序', colors: ['#F7FCFD', '#E5F5F9', '#CCECE6', '#99D8C9', '#66C2A4', '#41AE76', '#238B45', '#006D2C', '#00441B'] },
  { id: 'BuPu', label: 'BuPu 蓝—紫', category: '顺序', colors: ['#F7FCFD', '#E0ECF4', '#BFD3E6', '#9EBCDA', '#8C96C6', '#8C6BB1', '#88419D', '#810F7C', '#4D004B'] },
  { id: 'GnBu', label: 'GnBu 绿—蓝', category: '顺序', colors: ['#F7FCF0', '#E0F3DB', '#CCEBC5', '#A8DDD4', '#7BCCC4', '#4EB3D3', '#2B8CBE', '#0868AC', '#084081'] },
  { id: 'Hot', label: 'Hot 黑—红—黄—白', category: '顺序', colors: ['#000000', '#B30000', '#FF0000', '#FF8000', '#FFFF00', '#FFFFFF'] },
  { id: 'Copper', label: 'Copper 铜色', category: '顺序', colors: ['#000000', '#3D2415', '#7A4626', '#B86B36', '#F59445', '#FFC966'] },

  // ---------- 灰度 ----------
  { id: 'Grays', label: 'Grays 灰度（白→黑）', category: '灰度', colors: ['#FFFFFF', '#D9D9D9', '#B3B3B3', '#8C8C8C', '#666666', '#404040', '#1A1A1A', '#000000'] },
  { id: 'Greys', label: 'Greys 灰度（黑→白）', category: '灰度', colors: ['#000000', '#1A1A1A', '#404040', '#666666', '#8C8C8C', '#B3B3B3', '#D9D9D9', '#FFFFFF'] },

  // ---------- 分类（用于唯一值 / 土地覆被） ----------
  { id: 'Tab10', label: 'Tab10 分类（10 色）', category: '分类', colors: ['#1F77B4', '#FF7F0E', '#2CA02C', '#D62728', '#9467BD', '#8C564B', '#E377C2', '#7F7F7F', '#BCBD22', '#17BECF'] },
  { id: 'Tab20', label: 'Tab20 分类（20 色）', category: '分类', colors: ['#1F77B4', '#AEC7E8', '#FF7F0E', '#FFBB78', '#2CA02C', '#98DF8A', '#D62728', '#FF9896', '#9467BD', '#C5B0D5', '#8C564B', '#C49C94', '#E377C2', '#F7B6D2', '#7F7F7F', '#C7C7C7', '#BCBD22', '#DBDB8D', '#17BECF', '#9EDAE5'] },
  { id: 'Set1', label: 'Set1 分类（9 色）', category: '分类', colors: ['#E41A1C', '#377EB8', '#4DAF4A', '#984EA3', '#FF7F00', '#FFFF33', '#A65628', '#F781BF', '#999999'] },
  { id: 'Set2', label: 'Set2 分类（8 色）', category: '分类', colors: ['#66C2A5', '#FC8D62', '#8DA0CB', '#E78AC3', '#A6D854', '#FFD92F', '#E5C494', '#B3B3B3'] },
  { id: 'Set3', label: 'Set3 分类（12 色）', category: '分类', colors: ['#8DD3C7', '#FFFFB3', '#BEBADA', '#FB8072', '#80B1D3', '#FDB462', '#B3DE69', '#FCCDE5', '#D9D9D9', '#BC80BD', '#CCEBC5', '#FFED6F'] },
  { id: 'Paired', label: 'Paired 配对（12 色）', category: '分类', colors: ['#A6CEE3', '#1F78B4', '#B2DF8A', '#33A02C', '#FB9A99', '#E31A1C', '#FDBF6F', '#FF7F00', '#CAB2D6', '#6A3D9A', '#FFFF99', '#B15928'] },
  { id: 'Dark2', label: 'Dark2 分类（8 色）', category: '分类', colors: ['#1B9E77', '#D95F02', '#7570B3', '#E7298A', '#66A61E', '#E6AB02', '#A6761D', '#666666'] },
  { id: 'Accent', label: 'Accent 强调色（8 色）', category: '分类', colors: ['#7FC97F', '#BEAED4', '#FDC086', '#FFFF99', '#386CB0', '#F0027F', '#BF5B17', '#666666'] },
  { id: 'Pastel1', label: 'Pastel1 粉彩（9 色）', category: '分类', colors: ['#FBB4AE', '#B3CDE3', '#CCEBC5', '#DECBE4', '#FED9A6', '#FFFFCC', '#E5D8BD', '#FDDAEC', '#F2F2F2'] },
];

const CUSTOM_RAMPS_KEY = 'gis_studio_custom_ramps_v1';

function normalizeHex(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let s = input.trim();
  if (!s) return null;
  if (!s.startsWith('#')) {
    if (/^[0-9a-fA-F]{3}$/.test(s)) s = '#' + s;
    else if (/^[0-9a-fA-F]{6}$/.test(s)) s = '#' + s;
    else if (/^[0-9a-fA-F]{8}$/.test(s)) s = '#' + s.slice(0, 6);
    else return null;
  }
  const h = s.slice(1);
  if (h.length === 3) return '#' + h.split('').map((c) => c + c).join('').toUpperCase();
  if (h.length >= 6) return '#' + h.slice(0, 6).toUpperCase();
  return null;
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function parseColorToken(tok: string): string | null {
  const t = tok.trim().replace(/^['"]|['"]$/g, '');
  const direct = normalizeHex(t);
  if (direct) return direct;
  // rgb(r,g,b) / r,g,b / r/g/b
  const rgbM = t.match(/^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)/i);
  if (rgbM) return rgbToHex(Number(rgbM[1]), Number(rgbM[2]), Number(rgbM[3]));
  const sep = t.includes('/') ? '/' : t.includes(',') ? ',' : ' ';
  const parts = t.split(sep).map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 3 && parts.slice(0, 3).every((x) => /^-?\d+(\.\d+)?$/.test(x))) {
    let nums = parts.slice(0, 3).map(Number);
    if (nums.every((n) => n >= 0 && n <= 1) && nums.some((n) => n > 0 && n < 1)) {
      nums = nums.map((n) => Math.round(n * 255));
    }
    if (nums.every((n) => n >= 0 && n <= 255)) return rgbToHex(nums[0], nums[1], nums[2]);
  }
  return null;
}

function dedupeColors(colors: string[]): string[] {
  const out: string[] = [];
  for (const c of colors) {
    const h = normalizeHex(c);
    if (!h) continue;
    if (out.length && out[out.length - 1] === h) continue;
    out.push(h);
  }
  return out;
}

/** 解析用户导入的色带文件（.json / .cpt / .clr / .txt / .csv / .ggr） */
export function parseColorRampFile(filename: string, text: string): { name: string; colors: string[] }[] {
  const baseName = filename.replace(/\.[^.]+$/, '').trim() || '自定义色带';
  const ext = (filename.split('.').pop() || '').toLowerCase();
  const results: { name: string; colors: string[] }[] = [];
  const push = (name: string, colors: string[]) => {
    const clean = dedupeColors(colors);
    if (clean.length >= 2) results.push({ name: name.trim() || baseName, colors: clean.slice(0, 64) });
  };

  if (ext === 'json') {
    try {
      const j = JSON.parse(text);
      const visit = (node: unknown, fallbackName: string) => {
        if (!node) return;
        if (Array.isArray(node)) {
          if (node.length && node.every((x) => typeof x === 'string')) {
            push(fallbackName, node.map((x) => normalizeHex(x) || parseColorToken(x) || '').filter((x): x is string => Boolean(x)));
          } else {
            // [ {stops:[...]}, ... ] 或 [{name, colors}]
            if (node.every((x) => x && typeof x === 'object' && !Array.isArray(x) && ('colors' in (x as object) || 'stops' in (x as object)))) {
              for (const item of node) visit(item, (item as { name?: string }).name || fallbackName);
            } else {
              const cols = node.map((x) => {
                if (typeof x === 'string') return parseColorToken(x) || '';
                if (Array.isArray(x)) {
                  // [pos, color] 或 [r,g,b]
                  if (x.length >= 4 && typeof x[1] === 'string') return parseColorToken(x[1]) || '';
                  return parseColorToken(x.slice(0, 3).map(String).join(','));
                }
                if (x && typeof x === 'object') {
                  const o = x as Record<string, unknown>;
                  return parseColorToken(String(o.color || o.hex || o.value || o.c || '')) || '';
                }
                return '';
              }).filter((x): x is string => Boolean(x));
              push(fallbackName, cols);
            }
          }
          return;
        }
        if (typeof node === 'object') {
          const o = node as Record<string, unknown>;
          const nm = String(o.name || o.title || o.id || fallbackName);
          const cols = o.colors || o.stops || o.cpt || o.palette || o.ramp;
          if (cols) visit(cols, nm);
          for (const key of ['ramps', 'palettes', 'colormaps']) {
            if (Array.isArray(o[key])) visit(o[key], nm);
          }
        }
      };
      const rootName = (j && typeof j === 'object' && !Array.isArray(j) && (j as { name?: string }).name) || baseName;
      visit(j, String(rootName));
    } catch {
      // fall through to text parser
    }
  }

  if (!results.length && ext === 'cpt') {
    const cols: string[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;
      const tokens = line.split(/\s+/);
      // GMT CPT: z0 color0 [z1 color1 [z2]]
      for (const tok of tokens) {
        if (tok.includes('/')) {
          const c = parseColorToken(tok);
          if (c) cols.push(c);
        }
      }
      if (cols.length === 0) {
        for (const tok of tokens) {
          if (/^#?[0-9a-fA-F]{6}$/.test(tok)) {
            const c = normalizeHex(tok);
            if (c) cols.push(c);
          }
        }
      }
    }
    push(baseName, cols);
  }

  if (!results.length && (ext === 'clr' || ext === 'txt' || ext === 'csv')) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('//') && !/^[a-zA-Z_]/.test(l));
    const tokenRows = lines.map((l) => l.split(/[\s,;]+/).filter(Boolean));
    const numericRows = tokenRows.map((toks) => toks.map(Number));
    // GDAL .clr：每行 `value R G B`
    const isGdalClr =
      numericRows.length >= 2 &&
      numericRows.every((nums) => nums.length === 4 && nums.every((n) => Number.isFinite(n)) && nums.slice(1).every((n) => n >= 0 && n <= 255));
    if (isGdalClr) {
      push(baseName, numericRows.map((nums) => rgbToHex(nums[1], nums[2], nums[3])));
    } else {
      const cols: string[] = [];
      for (const toks of tokenRows) {
        const hexes = toks.filter((t) => /^#[0-9a-fA-F]{3,8}$/.test(t));
        if (hexes.length) {
          hexes.forEach((h) => {
            const c = normalizeHex(h);
            if (c) cols.push(c);
          });
          continue;
        }
        const nums = toks.map(Number);
        if (nums.length >= 3 && nums.slice(0, 3).every((n) => Number.isFinite(n)) && nums.slice(0, 3).every((n) => n >= 0 && n <= 255)) {
          cols.push(rgbToHex(nums[0], nums[1], nums[2]));
          continue;
        }
        for (const tok of toks) {
          const c = parseColorToken(tok);
          if (c) cols.push(c);
        }
      }
      push(baseName, cols);
    }
  }

  if (!results.length && ext === 'ggr') {
    const cols: string[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith('Bands')) continue;
      const nums = line.split(/\s+/).map(Number);
      if (nums.length >= 9 && nums.slice(3, 6).every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) {
        cols.push(rgbToHex(nums[3] * 255, nums[4] * 255, nums[5] * 255));
        if (nums.length >= 9 && nums.slice(6, 9).every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) {
          cols.push(rgbToHex(nums[6] * 255, nums[7] * 255, nums[8] * 255));
        }
      }
    }
    push(baseName, cols);
  }

  // 通用兜底：任意格式提取 #hex / rgb() 色值
  if (!results.length) {
    const cols: string[] = [];
    const hexMatches = text.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || [];
    hexMatches.forEach((h) => {
      const c = normalizeHex(h);
      if (c) cols.push(c);
    });
    if (cols.length < 2) {
      for (const line of text.split(/\r?\n/)) {
        const c = parseColorToken(line);
        if (c) cols.push(c);
      }
    }
    push(baseName, cols);
  }

  return results;
}

let customRampsCache: RampDef[] | null = null;
export function loadCustomRamps(): RampDef[] {
  if (customRampsCache) return customRampsCache;
  try {
    const raw = localStorage.getItem(CUSTOM_RAMPS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    customRampsCache = (Array.isArray(arr) ? arr : [])
      .filter((r) => r && typeof r.id === 'string' && Array.isArray(r.colors))
      .map((r) => ({ id: r.id, label: r.label || r.id, category: '自定义' as RampCategory, colors: dedupeColors(r.colors), description: '用户导入色带', custom: true }));
  } catch {
    customRampsCache = [];
  }
  return customRampsCache;
}

export function saveCustomRamps(list: RampDef[]): void {
  customRampsCache = list;
  try {
    localStorage.setItem(
      CUSTOM_RAMPS_KEY,
      JSON.stringify(list.map((r) => ({ id: r.id, label: r.label, colors: r.colors })))
    );
  } catch {}
}

export function addCustomRamp(name: string, colors: string[]): RampDef | null {
  const clean = dedupeColors(colors);
  if (clean.length < 2) return null;
  const existing = [...loadCustomRamps()];
  const idBase = `custom:${name}`;
  let id = idBase;
  let n = 2;
  while (existing.some((r) => r.id === id)) id = `${idBase}-${n++}`;
  const def: RampDef = { id, label: name, category: '自定义', colors: clean, description: '用户导入色带', custom: true };
  existing.push(def);
  saveCustomRamps(existing);
  return def;
}

export function removeCustomRamp(id: string): void {
  saveCustomRamps(loadCustomRamps().filter((r) => r.id !== id));
}

export function getRampDefs(): RampDef[] {
  return [...BUILTIN_RAMPS, ...loadCustomRamps()];
}

export const COLOR_RAMPS: Record<string, string[]> = Object.fromEntries(
  BUILTIN_RAMPS.map((r) => [r.id, r.colors])
) as Record<string, string[]>;

export const RAMP_IDS: string[] = BUILTIN_RAMPS.map((r) => r.id);

export function getRampColors(rampId: string | undefined | null, colorsOverride?: string[]): string[] {
  if (colorsOverride && colorsOverride.length >= 2) return colorsOverride;
  const custom = loadCustomRamps().find((r) => r.id === rampId);
  if (custom) return custom.colors;
  if (rampId && COLOR_RAMPS[rampId]) return COLOR_RAMPS[rampId];
  return COLOR_RAMPS.Viridis;
}

export function rampGradientCss(colors: string[], invert = false): string {
  const c = invert ? [...colors].reverse() : colors;
  return `linear-gradient(90deg, ${c.join(', ')})`;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = normalizeHex(hex) || '#808080';
  return [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
}

/** 在色带中按位置均匀采样 N 个颜色 */
export function sampleRamp(
  rampId: string | undefined,
  count: number,
  invert = false,
  colorsOverride?: string[]
): string[] {
  let base = getRampColors(rampId, colorsOverride);
  if (invert) base = [...base].reverse();
  if (count <= 0) return [];
  if (count === 1) return [base[Math.floor(base.length / 2)]];
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const pos = t * (base.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(base.length - 1, Math.ceil(pos));
    const frac = pos - lo;
    const c1 = hexToRgb(base[lo]);
    const c2 = hexToRgb(base[hi]);
    out.push(
      rgbToHex(
        c1[0] + (c2[0] - c1[0]) * frac,
        c1[1] + (c2[1] - c1[1]) * frac,
        c1[2] + (c2[2] - c1[2]) * frac
      )
    );
  }
  return out;
}

export interface ClassBreak {
  min: number;
  max: number;
  color: string;
}

export interface UniqueBreak {
  value: string;
  label: string;
  color: string;
  count: number;
}

export function lineDashFor(style: string | undefined): number[] | null {
  switch (style) {
    case 'dash':
      return [3, 2];
    case 'dot':
      return [1, 2];
    case 'dashdot':
      return [3, 2, 1, 2];
    case 'longdash':
      return [6, 3];
    default:
      return null;
  }
}

function jenksThresholds(values: number[], classes: number): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const nAll = sorted.length;
  if (nAll === 0) return [];
  // 均匀抽样（最多 240 个）以保证前端实时计算流畅
  const MAX_SAMPLE = 240;
  const sample: number[] = [];
  if (nAll <= MAX_SAMPLE) sample.push(...sorted);
  else {
    for (let i = 0; i < MAX_SAMPLE; i++) {
      sample.push(sorted[Math.floor((i * (nAll - 1)) / (MAX_SAMPLE - 1))]);
    }
  }
  const n = sample.length;
  const k = Math.max(2, Math.min(classes, n));
  const prefix = new Array<number>(n + 1).fill(0);
  const prefixSq = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + sample[i];
    prefixSq[i + 1] = prefixSq[i] + sample[i] * sample[i];
  }
  const variance = (a: number, b: number) => {
    const cnt = b - a;
    if (cnt <= 0) return 0;
    const s = prefix[b] - prefix[a];
    const sq = prefixSq[b] - prefixSq[a];
    return sq - (s * s) / cnt;
  };
  const INF = Number.POSITIVE_INFINITY;
  const dp: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(INF));
  const split: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(0));
  dp[0][0] = 0;
  for (let c = 1; c <= k; c++) {
    for (let i = c; i <= n; i++) {
      for (let j = c - 1; j < i; j++) {
        if (dp[c - 1][j] === INF) continue;
        const cost = dp[c - 1][j] + variance(j, i);
        if (cost < dp[c][i]) {
          dp[c][i] = cost;
          split[c][i] = j;
        }
      }
    }
  }
  const starts: number[] = [];
  let i = n;
  for (let c = k; c >= 1; c--) {
    const j = split[c][i];
    starts.push(j);
    i = j;
  }
  starts.reverse();
  // starts[0]=0；各类下界（除第 1 类）即分类阈值
  return starts.slice(1).map((idx) => sample[Math.min(n - 1, idx)]);
}

export function computeGraduatedBreaks(
  layer: GeoLayer
): { breaks: ClassBreak[]; expression: unknown } | null {
  if (layer.layerType !== 'vector' || layer.style.mode !== 'graduated' || !layer.style.field) {
    return null;
  }
  const field = layer.style.field;
  const values: number[] = [];
  for (const f of layer.geojson?.features || []) {
    const v = Number(f.properties?.[field]);
    if (Number.isFinite(v)) values.push(v);
  }
  if (values.length === 0) return null;
  values.sort((a, b) => a - b);

  const classes = Math.max(2, Math.min(20, layer.style.classes || 5));
  const method: ClassificationMethod = layer.style.method || 'quantile';
  const minVal = values[0];
  const maxVal = values[values.length - 1];
  const colors = sampleRamp(layer.style.ramp, classes, Boolean(layer.style.invertRamp));

  if (maxVal <= minVal) {
    return {
      breaks: [{ min: minVal, max: maxVal, color: colors[Math.floor(colors.length / 2)] }],
      expression: colors[Math.floor(colors.length / 2)],
    };
  }

  let thresholdCandidates: number[] = [];
  if (method === 'equal') {
    const step = (maxVal - minVal) / classes;
    for (let i = 1; i < classes; i++) thresholdCandidates.push(minVal + step * i);
  } else if (method === 'jenks') {
    thresholdCandidates = jenksThresholds(values, classes);
  } else if (method === 'stddev') {
    let mean = 0;
    for (const v of values) mean += v;
    mean /= values.length;
    let varianceSum = 0;
    for (const v of values) varianceSum += (v - mean) * (v - mean);
    const std = Math.sqrt(varianceSum / values.length) || (maxVal - minVal) / classes;
    for (let i = 1; i < classes; i++) {
      thresholdCandidates.push(mean + (i - classes / 2) * std);
    }
  } else if (method === 'geometric') {
    if (minVal > 0) {
      const ratio = Math.pow(maxVal / minVal, 1 / classes);
      for (let i = 1; i < classes; i++) thresholdCandidates.push(minVal * Math.pow(ratio, i));
    } else {
      const step = (maxVal - minVal) / classes;
      for (let i = 1; i < classes; i++) thresholdCandidates.push(minVal + step * i);
    }
  } else {
    // quantile
    for (let i = 1; i < classes; i++) {
      const idx = Math.min(values.length - 1, Math.floor((i / classes) * values.length));
      thresholdCandidates.push(values[idx]);
    }
  }

  thresholdCandidates = thresholdCandidates
    .filter((t) => Number.isFinite(t) && t > minVal && t < maxVal)
    .sort((a, b) => a - b);

  // Ensure strictly increasing thresholds for MapLibre `step` expression
  const uniqueThresholds: number[] = [];
  for (const th of thresholdCandidates) {
    const rounded = Number(th.toFixed(4));
    if (uniqueThresholds.length === 0 || rounded > uniqueThresholds[uniqueThresholds.length - 1]) {
      uniqueThresholds.push(rounded);
    }
  }
  const usedColors = sampleRamp(layer.style.ramp, uniqueThresholds.length + 1, Boolean(layer.style.invertRamp));

  if (uniqueThresholds.length === 0) {
    const c = usedColors[0] || colors[0];
    return { breaks: [{ min: minVal, max: maxVal, color: c }], expression: c };
  }

  const breaks: ClassBreak[] = [];
  for (let i = 0; i < usedColors.length; i++) {
    const bMin = i === 0 ? minVal : uniqueThresholds[i - 1];
    const bMax = i < uniqueThresholds.length ? uniqueThresholds[i] : maxVal;
    breaks.push({ min: Number(bMin.toFixed(3)), max: Number(bMax.toFixed(3)), color: usedColors[i] });
  }

  const expr: unknown[] = ['step', ['to-number', ['get', field], minVal], usedColors[0]];
  for (let i = 0; i < uniqueThresholds.length; i++) {
    expr.push(uniqueThresholds[i], usedColors[i + 1]);
  }
  return { breaks, expression: expr };
}

/** 唯一值（分类）配色：按字段取值分配调色板颜色 */
export function computeUniqueBreaks(
  layer: GeoLayer
): { breaks: UniqueBreak[]; expression: unknown } | null {
  if (layer.layerType !== 'vector' || layer.style.mode !== 'unique' || !layer.style.field) return null;
  const field = layer.style.field;
  const freq = new Map<string, number>();
  for (const f of layer.geojson?.features || []) {
    const raw = f.properties?.[field];
    const val = raw == null ? '(空)' : String(raw);
    freq.set(val, (freq.get(val) || 0) + 1);
  }
  if (freq.size === 0) return null;
  const sorted = Array.from(freq.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const MAX_VALUES = 64;
  const top = sorted.slice(0, MAX_VALUES);
  let palette = getRampColors(layer.style.ramp || 'Tab10');
  if (layer.style.invertRamp) palette = [...palette].reverse();
  const breaks: UniqueBreak[] = top.map(([val, cnt], i) => ({
    value: val,
    label: val,
    color: palette[i % palette.length],
    count: cnt,
  }));
  const expr: unknown[] = ['match', ['to-string', ['coalesce', ['get', field], '']]];
  for (const b of breaks) {
    expr.push(b.value, b.color);
  }
  expr.push(layer.style.color || palette[0] || '#3B82F6');
  return { breaks, expression: expr };
}

export type ColorRampName = ColorRampId;