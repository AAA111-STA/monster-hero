import { styledSvg } from './svgComponents';
import type { ElementStyle } from './ElementFormat';
import DOMPurify from 'dompurify';
import { PDFDocument } from 'pdf-lib';
import { printPng, printTiff, renderPaper } from './layoutExport';

export type FigureSource = { title: string; dataUrl: string; newBoard?: boolean };
export type Rect = { x: number; y: number; w: number; h: number };
export type Kind = 'figure' | 'text' | 'box' | 'arrow';
export type Piece = Rect & {
  id: string;
  kind: Kind;
  name: string;
  src?: string;
  spatial?: import('./spatialFigure').MapSpec;
  ratio?: number;
  stretch?: boolean;
  textScaleX?: number;
  tag?: string;
  color: string;
  size: number;
  font: string;
  bold?: boolean;
  effects?: Record<string, ElementStyle>;
  appearance?: ElementStyle;
  hidden?: boolean;
  locked?: boolean;
  group?: string;
  reverse?: boolean;
  flip?: boolean;
};
export type Artboard = {
  name: string;
  w: number;
  h: number;
  gap: number;
  margin: number;
  cols: number;
  tagSize: number;
  layout?: 'grid' | 'left' | 'right' | 'top' | 'bottom';
  leadRatio?: number;
  tagStyle?: 'lower' | 'upper' | 'number' | 'plain';
  tagStart?: number;
  tagFont?: string;
  numbered?: boolean;
  panels: Piece[];
};
export const newDoc = (): Artboard => ({
  name: '组合图 01',
  w: 178,
  h: 132,
  gap: 4,
  margin: 5,
  cols: 2,
  tagSize: 10,
  panels: [],
});
export {printFonts as fonts} from './printFonts';
import {printFonts as fonts} from './printFonts';
export const uid = () => 'p' + crypto.randomUUID().replaceAll('-', '');
export const round = (v: number) => Math.round(v * 100) / 100;
export const pt = (v: number) => (v * 25.4) / 72;
export function bounds(ps: Rect[]): Rect {
  const x = Math.min(...ps.map((i) => i.x)),
    y = Math.min(...ps.map((i) => i.y));
  return { x, y, w: Math.max(...ps.map((i) => i.x + i.w)) - x, h: Math.max(...ps.map((i) => i.y + i.h)) - y };
}
export function fitted(p: Piece): Rect {
  const offset = p.tag ? pt(p.size) * 1.22 : 0;
  const h = Math.max(0.01, p.h - offset),
    w = p.w,
    r = p.ratio || 1;
  if(p.stretch) return {x:p.x, y:p.y+offset, w,h};
  const iw = Math.min(w, h * r),
    ih = iw / r;
  return { x: p.x + (w - iw) / 2, y: p.y + offset + (h - ih) / 2, w: iw, h: ih };
}
export function piece(kind: Kind, r: Rect, name: string): Piece {
  return {
    ...r,
    id: uid(),
    kind,
    name,
    font: fonts[0],
    size: kind === 'text' ? 10 : kind === 'figure' ? 10 : 1,
    color: '#000000',
  };
}
export function textTransform(p:Piece){
 return p.kind==='text' && p.textScaleX && p.textScaleX!==1 ? 'translate('+p.x+' 0) scale('+p.textScaleX+' 1) translate('+(-p.x)+' 0)' : undefined;
}
export function textRect(p: Piece): Piece {
  if (p.kind !== 'text') return p;
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font =
    (p.appearance?.italic ? 'italic ' : '') +
    (p.bold ? 'bold ' : '') +
    '100px "' +
    p.font +
    '", "Microsoft YaHei",sans-serif';
  const lines = p.name.split('\n'),
    a = p.appearance || {};
  const em = Math.max(
    ...lines.map(
      (s) =>
        ctx.measureText(s).width / 100 +
        (a.tracking || 0) * Array.from(s).length +
        (a.word || 0) * (s.match(/ /g)?.length || 0),
    ),
  );
  return {
    ...p,
    w: Math.max(0.5, round((em * pt(p.size) + 0.4) * (p.textScaleX || 1))),
    h: round(pt(p.size) * (1.3 + (lines.length - 1) * (a.leading || 1.2))),
  };
}
export function tagName(n: number, doc: Artboard) {
  if (doc.numbered === false) return '';
  n += (doc.tagStart || 1) - 1;
  if (doc.tagStyle === 'number') return '(' + (n + 1) + ')';
  let s = '';
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return doc.tagStyle === 'plain' ? s : '(' + (doc.tagStyle === 'upper' ? s.toUpperCase() : s) + ')';
}
export function grid(doc: Artboard, items: Piece[]) {
  if (!items.length) return doc;
  const { margin, gap } = doc;
  const area = { x: margin, y: margin, w: doc.w - 2 * margin, h: doc.h - 2 * margin };
  const boxes: Rect[] = [];
  const layout = doc.layout || 'grid';
  const side = layout === 'left' || layout === 'right';
  if (layout !== 'grid' && items.length > 1) {
    const dimension = side ? 'w' : 'h',
      pos = side ? 'x' : 'y';
    const lead = { ...area };
    const available = area[dimension] - gap;
    lead[dimension] = (available * (doc.leadRatio ?? 55)) / 100;
    area[dimension] = available - lead[dimension];
    if (layout === 'right' || layout === 'bottom') lead[pos] += area[dimension] + gap;
    else area[pos] += lead[dimension] + gap;
    boxes.push(lead);
  }
  const count = items.length - boxes.length;
  const cols = Math.min(count, side ? Math.ceil(count / 3) : doc.cols);
  const rows = Math.ceil(count / cols);
  const w = (area.w - (cols - 1) * gap) / cols,
    h = (area.h - (rows - 1) * gap) / rows;
  for (let i = 0; i < count; i++)
    boxes.push({ x: area.x + (i % cols) * (w + gap), y: area.y + Math.floor(i / cols) * (h + gap), w, h });
  if (boxes.some((b) => b.w < 6 || b.h < 6 + (doc.numbered === false ? 0 : pt(doc.tagSize) * 1.22)))
    throw Error('画板放不下所有子图，请增大画板或减小间距。');
  const positions = new Map(
    items.map((p, i) => {
      const { x, y, w, h } = boxes[i];
      return [
        p.id,
        {
          x: round(x),
          y: round(y),
          w: round(w),
          h: round(h),
          tag: tagName(i, doc),
          size: doc.tagSize,
          font: doc.tagFont || p.font,
        },
      ];
    }),
  );
  return {
    ...doc,
    panels: doc.panels.map((p) => (positions.has(p.id) ? { ...p, ...positions.get(p.id) } : p)),
  };
}
export function dataText(url: string) {
  const k = url.indexOf(',');
  if (url.slice(0, k).includes(';base64'))
    return new TextDecoder().decode(Uint8Array.from(atob(url.slice(k + 1)), (c) => c.charCodeAt(0)));
  return decodeURIComponent(url.slice(k + 1));
}
export const isSVG = (src: string) => /^data:image\/svg\+xml[;,]/i.test(src);
const raster = /^data:image\/(png|jpeg|webp);base64,[A-Za-z\d+/=\s]+$/i;
const asSvg = (text: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
const escapeXml = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const serialize = (n: Element) => new XMLSerializer().serializeToString(n);
export function svgDoc(src: string) {
  const d = new DOMParser().parseFromString(src, 'image/svg+xml');
  if (d.documentElement.localName !== 'svg' || d.querySelector('parsererror'))
    throw Error('SVG 文件格式无效');
  return d.documentElement;
}
export function cleanSVG(input: string) {
  const source = svgDoc(input);
  // Some Illustrator exports store all stroke and fill properties in local .st0/.st1 rules.
  // Inline the graphical subset on the detached SVG before stripping stylesheet elements.
  const visual =
    /^(?:stroke(?:-width|-linecap|-linejoin|-dasharray|-dashoffset|-opacity|-miterlimit)?|fill(?:-opacity|-rule)?|color|opacity|font(?:-size|-family|-weight|-style)?|letter-spacing|text-anchor|dominant-baseline|clip-path|clip-rule|stop-color|stop-opacity|display|visibility)$/;
  const local = new Map<Element, Map<string, string>>();
  for (const style of source.querySelectorAll('style')) {
    const rules = new CSSStyleSheet();
    rules.replaceSync(style.textContent || '');
    for (const rule of Array.from(rules.cssRules)) {
      if (!(rule instanceof CSSStyleRule) || !/^([.#\w*,-]|\s)+$/.test(rule.selectorText)) continue;
      let nodes;
      try {
        nodes = source.querySelectorAll(rule.selectorText);
      } catch {
        continue;
      }
      for (const el of nodes) {
        if (!(el instanceof SVGElement)) continue;
        for (const prop of Array.from(rule.style)) {
          if (!visual.test(prop) || el.style.getPropertyValue(prop)) continue;
          const value = rule.style.getPropertyValue(prop);
          if (/url\s*\(/i.test(value) && !/^url\(["']?#[\w.-]+["']?\)$/.test(value)) continue;
          if (!local.has(el)) local.set(el, new Map());
          local.get(el)!.set(prop, value);
        }
      }
    }
  }
  for (const [el, properties] of local) for (const [key, v] of properties) el.setAttribute(key, v);
  // Only self-contained graphic content is allowed in the exported SVG.
  const out = svgDoc(
    DOMPurify.sanitize(serialize(source), {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ['script', 'foreignObject', 'animate', 'animateTransform', 'set', 'a', 'style'],
      KEEP_CONTENT: true,
      ADD_TAGS: ['image', 'use'],
      ADD_ATTR: ['href', 'xlink:href', 'xmlns:xlink', 'xml:space'],
    }),
  );
  for (const node of [out, ...out.querySelectorAll('*')]) {
    for (const attr of [...node.attributes]) {
      const val = attr.value.trim();
      if (
        (attr.localName === 'href' &&
          !val.startsWith('#') &&
          !(node.localName === 'image' && raster.test(val))) ||
        /url\s*\(\s*['"]?(?![#'"])/i.test(val) ||
        /(@import|javascript\s*:|expression\s*\()/i.test(val)
      ) {
        node.removeAttributeNode(attr);
      }
    }
  }
  // Never replace an existing viewport by the size on paper, e.g. 178 mm represents
  // 712 layout units in the cartography studio.
  const original = source.getAttribute('viewBox');
  if (original && /^[0-9eE+.,\s-]+$/.test(original)) out.setAttribute('viewBox', original);
  if (!out.hasAttribute('viewBox')) {
    const w = parseFloat(out.getAttribute('width') || ''),
      h = parseFloat(out.getAttribute('height') || '');
    if (w > 0 && h > 0) out.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
  }
  const v = out
    .getAttribute('viewBox')
    ?.split(/[\s,]+/)
    .map(Number);
  if (v && v.length === 4 && v[2] > 0 && v[3] > 0) {
    out.setAttribute('width', String(v[2]));
    out.setAttribute('height', String(v[3]));
  }
  return asSvg(serialize(out));
}
export function svgLabels(src: string) {
  return [...svgDoc(dataText(src)).querySelectorAll('text')]
    .filter((n) => !n.childElementCount)
    .map((t) => t.textContent || '');
}
export function setSvgLabel(src: string, index: number, value: string) {
  const doc = svgDoc(dataText(src));
  const tag = [...doc.querySelectorAll('text')].filter((n) => !n.childElementCount)[index];
  if (tag) tag.textContent = value;
  return asSvg(serialize(doc));
}
export async function toPanel(source: FigureSource, doc: Artboard) {
  let src = source.dataUrl.trim();
  if (isSVG(src) || src.startsWith('<')) src = cleanSVG(isSVG(src) ? dataText(src) : src);
  else if (!raster.test(src)) throw Error('请选择本地 SVG、PNG、JPEG 或 WebP 文件。');
  const image = new Image();
  image.src = src;
  await image.decode();
  const ratio = image.naturalWidth / image.naturalHeight;
  if (!Number.isFinite(ratio) || ratio <= 0) throw Error('无法确定图像尺寸');
  const w = Math.min(doc.w * 0.65, doc.h * 0.75 * ratio),
    h = w / ratio;
  return {
    ...piece(
      'figure',
      { x: round((doc.w - w) / 2), y: round((doc.h - h) / 2), w: round(w), h: round(h) },
      source.title,
    ),
    src,
    ratio,
    size: doc.tagSize,
  };
}
export async function readFigure(file: File): Promise<FigureSource> {
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name))
    return { title: file.name, dataUrl: await file.text() };
  const dataUrl = await new Promise<string>((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(String(reader.result));
    reader.onerror = () => fail(Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
  return { title: file.name || '剪贴板图像', dataUrl };
}

export function arrowPath(p: Piece) {
  const dx = p.reverse ? -p.w : p.w,
    dy = p.flip ? -p.h : p.h;
  const x = p.x + (p.reverse ? p.w : 0),
    y = p.y + (p.flip ? p.h : 0);
  const a = Math.atan2(dy, dx),
    q = Math.min(Math.hypot(dx, dy) * 0.5, Math.max(2, pt(p.size) * 6));
  const wing = (angle: number) =>
    [x + dx - q * Math.cos(a + angle), y + dy - q * Math.sin(a + angle)].join(' ');
  return (
    'M' +
    x +
    ' ' +
    y +
    'l' +
    dx +
    ' ' +
    dy +
    'M' +
    wing(0.46) +
    'L' +
    (x + dx) +
    ' ' +
    (y + dy) +
    ' ' +
    wing(-0.46)
  );
}
export function artwork(d: Artboard) {
  const content = d.panels
    .filter((p) => !p.hidden)
    .map((p, i) => {
      const line = 'stroke="' + escapeXml(p.color) + '" stroke-width="' + pt(p.size) + '" fill="none"';
      const title = '<title>' + escapeXml(p.name) + '</title>';
      const a = p.appearance || {};
      const txt = (s: string, tag = false) =>
        s
          .split('\n')
          .map(
            (line, i) =>
              '<text ' + (textTransform(p)?'transform="'+textTransform(p)+'" ':'') + 'x="' +
              p.x +
              '" y="' +
              (p.y + pt(p.size) * (1 + i * (a.leading || 1.2))) +
              '" font-family="' +
              escapeXml(p.font) +
              ', Microsoft YaHei, sans-serif" font-size="' +
              pt(p.size) +
              '" fill="' +
              escapeXml(p.color) +
              '" font-style="' +
              (a.italic ? 'italic' : 'normal') +
              '" letter-spacing="' +
              (a.tracking || 0) +
              'em" word-spacing="' +
              (a.word || 0) +
              'em" font-weight="' +
              (p.bold || tag ? 'bold' : 'normal') +
              '">' +
              escapeXml(line) +
              '</text>',
          )
          .join('');
      let g = '';
      if (p.kind === 'figure' && p.src) {
        const f = fitted(p);
        if (isSVG(p.src)) {
          // Namespace clip paths and gradients, since plotting libraries often reuse the same IDs.
          const svg = svgDoc(dataText(cleanSVG(styledSvg(dataText(p.src), p.effects))));
          const ids = new Map<string, string>();
          for (const el of [svg, ...svg.querySelectorAll('[id]')]) {
            if (el.id) {
              const key = 'fg' + i + '_' + ids.size;
              ids.set(el.id, key);
              el.id = key;
            }
          }
          for (const el of [svg, ...svg.querySelectorAll('*')])
            for (const a of [...el.attributes]) {
              if (a.localName === 'href' && a.value.startsWith('#'))
                a.value = '#' + (ids.get(a.value.slice(1)) || 'missing');
              else if (a.value.includes('url('))
                a.value = a.value.replace(
                  /url\(\s*['"]?#([^'")]+)['"]?\s*\)/g,
                  (_, id) => 'url(#' + (ids.get(id) || 'missing') + ')',
                );
            }
          for (const [k, v] of Object.entries({ x: f.x, y: f.y, width: f.w, height: f.h }))
            svg.setAttribute(k, String(v));
          if(p.stretch)svg.setAttribute('preserveAspectRatio','none');
          g = serialize(svg);
        } else if (raster.test(p.src))
          g =
            '<image '+ (p.stretch?'preserveAspectRatio="none" ':'')+'x="' +
            f.x +
            '" y="' +
            f.y +
            '" width="' +
            f.w +
            '" height="' +
            f.h +
            '" href="' +
            p.src +
            '"/>';
        if (a.weight)
          g +=
            '<rect x="' +
            p.x +
            '" y="' +
            p.y +
            '" width="' +
            p.w +
            '" height="' +
            p.h +
            '" fill="none" stroke="' +
            escapeXml(a.line || '#000000') +
            '" stroke-width="' +
            pt(a.weight) +
            '"/>';
        if (p.tag) g += txt(p.tag, true);
      } else if (p.kind === 'text') g = txt(p.name);
      else if (p.kind === 'box')
        g = '<rect x="' + p.x + '" y="' + p.y + '" width="' + p.w + '" height="' + p.h + '" ' + line + '/>';
      else if (p.kind === 'arrow') g = '<path d="' + arrowPath(p) + '" ' + line + '/>';
      return '<g id="panel' + (i + 1) + '" opacity="' + (a.opacity ?? 100) / 100 + '">' + title + g + '</g>';
    })
    .join('');
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    d.w +
    'mm" height="' +
    d.h +
    'mm" viewBox="0 0 ' +
    d.w +
    ' ' +
    d.h +
    '"><rect width="100%" height="100%" fill="white"/>' +
    content +
    '</svg>'
  );
}
export async function exportFigures(
  docs: Artboard[],
  format: 'svg' | 'pdf' | 'png' | 'tif',
  dpi: number,
  progress: (s: string) => void,
) {
  await document.fonts.ready;
  const visible = docs.filter((doc) => doc.panels.some((p) => !p.hidden));
  if (!visible.length) throw Error('请先在画板上放置图件。');
  const clipped = visible.filter((doc) =>
    doc.panels.some(
      (p) =>
        !p.hidden && (p.x < -0.02 || p.y < -0.02 || p.x + p.w > doc.w + 0.02 || p.y + p.h > doc.h + 0.02),
    ),
  );
  const hints = [];
  if (visible.length < docs.length) hints.push('跳过 ' + (docs.length - visible.length) + ' 个空白图版。');
  if (clipped.length) hints.push(clipped.length + ' 张图版含有越界对象，导出时将被裁切。');
  if (hints.length && !confirm(hints.join('\n') + '\n继续导出吗？')) return;
  if (format !== 'svg' && visible.some((doc) => doc.w * doc.h * (dpi / 25.4) ** 2 > 90000000))
    throw Error('图版像素数太大，请降低分辨率。');
  const filename = (doc: Artboard) => (doc.name || '分析组合图').replace(/[\\/:*?"<>|]/g, '-').slice(0, 100);
  const pdf = format === 'pdf' ? await PDFDocument.create() : null;
  const zip = docs.length > 1 && !pdf ? new (await import('jszip')).default() : null;
  let output: Blob | undefined;
  for (const [i, doc] of visible.entries()) {
    progress('生成中 ' + (i + 1) + ' / ' + visible.length);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const source = artwork(doc);
    let blob: Blob;
    if (format === 'svg') blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    else {
      const canvas = await renderPaper(source, doc.w, doc.h, dpi);
      blob = await (format==='tif'?printTiff:printPng)(canvas,dpi);
      canvas.width = canvas.height = 1;
    }
    if (pdf) {
      const page = pdf.addPage([(doc.w * 72) / 25.4, (doc.h * 72) / 25.4]);
      const img = await pdf.embedPng(await blob.arrayBuffer());
      page.drawImage(img, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
      await img.embed();
    } else if (zip) zip.file(String(i + 1).padStart(2, '0') + '-' + filename(doc) + '.' + format, blob);
    else output = blob;
  }
  if (pdf)
    output = new Blob([new Uint8Array(await pdf.save({ useObjectStreams: false }))], {
      type: 'application/pdf',
    });
  if (zip)
    output = await zip.generateAsync({ type: 'blob', compression: format === 'svg' ? 'DEFLATE' : 'STORE' });
  if (!output) throw Error('没有可导出的图版。');
  const link = document.createElement('a');
  link.download = (docs.length > 1 ? '分析组合图合集' : filename(visible[0])) + '.' + (zip ? 'zip' : format);
  link.href = URL.createObjectURL(output);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 20000);
}
