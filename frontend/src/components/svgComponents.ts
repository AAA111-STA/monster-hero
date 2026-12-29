import type { ElementStyle } from './ElementFormat';

export const partNames: Record<string, string> = {
  title: '图题',
  colorbar: '颜色条',
  footer: '页脚',
  inset: '定位图',
  chart: '统计图',
  scale: '比例尺',
  north: '指北针',
  legend: '颜色条与图例',
  geom: '地图要素',
  note: '筛选标记',
  text: '文字',
  tspan: '文字片段',
  path: '路径',
  rect: '矩形',
  circle: '圆',
  line: '线条',
  ellipse: '椭圆',
  polygon: '面',
  polyline: '折线',
  image: '图像',
  use: '符号',
};
const primitives = 'text,tspan,path,rect,circle,line,ellipse,polygon,polyline,image,use';
const selector = '[data-art],' + primitives;
// Append individual members after the existing top-level keys. Saved effects on
// ungrouped objects retain their original indices when a group is opened.
export function parts(root: Element) {
  const primary: Element[] = [],
    members: Element[] = [];
  for (const el of root.querySelectorAll(selector)) {
    if (el.closest('defs,clipPath,mask,pattern,marker,symbol')) continue;
    if (el.localName === 'tspan' || el.parentElement?.closest('[data-art]')) members.push(el);
    else primary.push(el);
  }
  const all = primary.concat(members);
  const seen = new Set<string>();
  all.forEach((el, i) => {
    const name = el.getAttribute('data-art');
    keyLookup.set(el, name && !seen.has(name) ? name : el.localName + '-' + i);
    if (name) seen.add(name);
  });
  return all;
}
const keyLookup = new WeakMap<Element, string>();
export const keyOf = (el: Element, i: number) => keyLookup.get(el) || el.localName + '-' + i;
export const isTextPart = (el?: Element | null) => el?.localName === 'text' || el?.localName === 'tspan';
export const partName = (key: string) => partNames[key.split('-')[0]] || '图内组件';
export function readPart(el: Element) {
  const text = isTextPart(el) ? el : el.querySelector('text');
  const shape = el.matches(primitives) ? el : el.querySelector('path,rect,circle,line,polyline,polygon,use');
  const read = (node: Element | null, name: string): string => {
    for (let n: Element | null = node; n; n = n.parentElement) {
      const v = (n as SVGElement).style?.getPropertyValue(name) || n.getAttribute(name);
      if (v) return v;
    }
    return '';
  };
  const ink = (v: string) => {
    if (/^#[0-9a-f]{6}$/i.test(v)) return v;
    if (/^#[0-9a-f]{3}$/i.test(v))
      return (
        '#' +
        v
          .slice(1)
          .split('')
          .map((x) => x + x)
          .join('')
      );
    if (!v || v === 'none' || v.startsWith('url') || !CSS.supports('color', v)) return undefined;
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.fillStyle = v;
    return ctx.fillStyle.startsWith('#') ? ctx.fillStyle : undefined;
  };
  const family = read(text, 'font-family').split(',')[0].replace(/['"]/g, '').trim();
  return {
    font: family || undefined,
    size: parseFloat(read(text, 'font-size')) || undefined,
    bold: ['700', 'bold', '800', '900'].includes(read(text, 'font-weight')),
    italic: read(text, 'font-style') === 'italic',
    ink: ink(read(text, 'fill')),
    weight: parseFloat(read(shape, 'stroke-width')) || undefined,
    opacity: Math.round(Number((el as SVGElement).style?.opacity || el.getAttribute('opacity') || 1) * 100),
    line: ink(read(shape, 'stroke')),
    fill: ink(read(shape, 'fill')),
  };
}
export type PartHit = { key: string; box?: { x: number; y: number; w: number; h: number }; detail?: string };
// Create a temporary, geometry-only hit surface. Never attach the imported SVG or its styles to the page.
export function hitPart(root: Element, u: number, v: number, aspect?: number): PartHit {
  if (u < 0 || u > 1 || v < 0 || v > 1) return { key: '' };
  const nodes = new Map(parts(root).map((n, i) => [n, keyOf(n, i)]));
  const host = document.createElement('div');
  const vb = root.getAttribute('viewBox')?.split(/[ ,]+/).map(Number);
  const ratio = vb
    ? vb[2] / vb[3]
    : parseFloat(root.getAttribute('width') || '') / parseFloat(root.getAttribute('height') || '');
  const w = 1000,
    h = w / (aspect || ratio || 1);
  host.style.cssText =
    'position:fixed;opacity:0;z-index:2147483647;pointer-events:auto;overflow:hidden;width:' +
    w +
    'px;height:' +
    h +
    'px;left:' +
    (10 - u * w) +
    'px;top:' +
    (10 - v * h) +
    'px';
  const shadow = host.attachShadow({ mode: 'closed' });
  const shapes = new Map<string, Element>();
  for (const ref of root.querySelectorAll('defs [id]')) shapes.set('#' + ref.id, ref);
  const copy = (el: Element, parent: Node, depth = 0) => {
    if (depth > 128) return;
    if (!/^(svg|g|text|tspan|path|line|rect|circle|ellipse|polyline|polygon|image|use)$/.test(el.localName))
      return;
    const clone = document.createElementNS(
      'http://www.w3.org/2000/svg',
      el.localName === 'use' ? 'g' : el.localName === 'image' ? 'rect' : el.localName,
    );
    for (const a of el.attributes)
      if (
        /^(x|y|x1|x2|y1|y2|dx|dy|viewBox|width|height|d|r|cx|cy|rx|ry|points|transform|font-size|font-family|font-weight|font-style|letter-spacing|word-spacing|dominant-baseline|text-anchor|stroke-width|fill-rule|preserveAspectRatio)$/.test(
          a.name,
        )
      )
        clone.setAttribute(a.name, a.value);
    const style = (el as SVGElement).style;
    for (const prop of [
      'font-size',
      'font-family',
      'font-weight',
      'font-style',
      'text-anchor',
      'letter-spacing',
      'word-spacing',
      'dominant-baseline',
      'stroke-width',
      'visibility',
      'display',
    ]) {
      const value = style?.getPropertyValue(prop);
      if (value) clone.setAttribute(prop, value);
    }
    if (el.localName === 'use') {
      const ref = shapes.get(el.getAttribute('href') || el.getAttribute('xlink:href') || '');
      if (ref && ref.matches('path,circle,rect,ellipse,polygon,polyline,line')) {
        clone.setAttribute(
          'transform',
          (el.getAttribute('transform') || '') +
            ' translate(' +
            (parseFloat(el.getAttribute('x') || '') || 0) +
            ' ' +
            (parseFloat(el.getAttribute('y') || '') || 0) +
            ')',
        );
        copy(ref, clone, depth + 1);
      }
    }
    const key = nodes.get(el);
    if (key) clone.setAttribute('data-key', key);
    if (isTextPart(el)) clone.setAttribute('pointer-events', 'bounding-box');
    if (
      el.localName === 'line' ||
      el.getAttribute('fill') === 'none' ||
      (el as SVGElement).style?.fill === 'none'
    ) {
      clone.setAttribute('fill', 'none');
      clone.setAttribute('stroke', 'black');
      clone.setAttribute(
        'stroke-width',
        String(Math.max(3, parseFloat(el.getAttribute('stroke-width') || '1'))),
      );
    }
    for (const c of el.childNodes)
      if (c instanceof Element) copy(c, clone, depth + 1);
      else if (c.nodeType === 3) clone.append(c.textContent || '');
    parent.appendChild(clone);
  };
  copy(root, shadow);
  const svg = shadow.firstElementChild;
  if (!svg) return { key: '' };
  if (aspect) svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  document.body.append(host);
  try {
    const leaf = shadow.elementFromPoint(10, 10)?.closest('[data-key]');
    if (!leaf) return { key: '' };
    const icon = leaf.closest('[data-key="north"],[data-key="scale"]');
    const target = icon && !isTextPart(leaf) ? icon : leaf;
    const r = target.getBoundingClientRect(),
      parent = svg.getBoundingClientRect();
    return {
      key: target.getAttribute('data-key')!,
      detail: target !== leaf ? leaf.getAttribute('data-key')! : undefined,
      box: { x: (r.x - parent.x) / w, y: (r.y - parent.y) / h, w: r.width / w, h: r.height / h },
    };
  } finally {
    host.remove();
  }
}
export function applyPart(el: Element, key: string, s: ElementStyle) {
  const set = (node: Element, name: string, v: string | number | undefined) => {
    if (v == null) return;
    (node as SVGElement).style?.removeProperty(name);
    node.setAttribute(name, String(v));
  };
  if (s.opacity != null) set(el, 'opacity', s.opacity / 100);
  const original = el.getAttribute('transform') || '';
  if (s.dx || s.dy || s.zoom) {
    const [x, y] = key === 'north' ? [453, 25] : key === 'legend' ? [316, 47] : [0, 0];
    const scale =
      s.zoom && ['north', 'legend'].includes(key)
        ? ' translate(' + x + ' ' + y + ') scale(' + s.zoom / 100 + ') translate(' + -x + ' ' + -y + ') '
        : ' ';
    set(el, 'transform', 'translate(' + (s.dx || 0) + ' ' + (s.dy || 0) + ')' + scale + original);
  }
  for (const item of [el, ...el.querySelectorAll(primitives)]) {
    if (isTextPart(item)) {
      set(item, 'font-family', s.font);
      set(item, 'font-size', s.size);
      set(item, 'fill', s.ink);
      if (s.bold != null) set(item, 'font-weight', s.bold ? 'bold' : 'normal');
      if (s.italic != null) set(item, 'font-style', s.italic ? 'italic' : 'normal');
      if (s.tracking != null) set(item, 'letter-spacing', s.tracking + 'em');
      if (s.word != null) set(item, 'word-spacing', s.word + 'em');
    } else if (item.matches('path,line,rect,polygon,circle,ellipse,polyline,use')) {
      set(item, 'stroke', s.line);
      set(item, 'stroke-width', s.weight);
      if (
        s.weight &&
        !s.line &&
        (!item.hasAttribute('stroke') || item.getAttribute('stroke') === 'none') &&
        !(item as SVGElement).style?.stroke &&
        key.includes('-')
      )
        set(item, 'stroke', '#000000');
      if (!key.includes('-') && key === 'north' && item.getAttribute('fill') === '#000')
        set(item, 'fill', s.fill);
      if (key.includes('-') || item === el) set(item, 'fill', s.fill);
    }
  }
  if (key === 'legend' && s.leading != null) {
    const rects = el.querySelectorAll('rect'),
      texts = el.querySelectorAll('text');
    const step = (s.size || 14) * s.leading;
    if (rects.length === texts.length)
      rects.forEach((r, i) => {
        const y = 47 + i * step;
        set(r, 'y', y);
        set(r, 'height', Math.max(1, step - (el.getAttribute('data-bar') === 'true' ? 0 : 2)));
        set(texts[i], 'y', y + step * 0.76);
      });
  }
}
export function styledSvg(source: string, styles: Record<string, ElementStyle> | undefined) {
  if (!styles || !Object.keys(styles).length) return source;
  const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  parts(root).forEach((node, i) => {
    const key = keyOf(node, i);
    if (Object.hasOwn(styles, key)) applyPart(node, key, styles[key]);
  });
  return new XMLSerializer().serializeToString(root);
}
