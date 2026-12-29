import type { Map as MapView } from 'maplibre-gl';
import type { GeoLayer } from '../types';
import { computeGraduatedBreaks, computeUniqueBreaks, lineDashFor } from '../symbology';

const xml = (s: unknown) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const fixed = (n: number) => Number(n.toFixed(4));
const size = (n: string) => parseFloat(n) || 0;

export function metersPerPixel(zoom: number, lat: number) {
  // MapLibre has a 512-pixel world at z=0. WGS84 distance along the central parallel.
  const phi = (lat * Math.PI) / 180;
  return (
    (2 * Math.PI * 6378137 * Math.cos(phi)) /
    Math.sqrt(1 - 0.00669437999014 * Math.sin(phi) ** 2) /
    (512 * 2 ** zoom)
  );
}
export function paperScale(zoom: number, lat: number, scale: number, unit: string) {
  const mpp = metersPerPixel(zoom, lat);
  const factor = unit === 'mi' ? 1609.344 : 1;
  const target = (mpp * 114 * scale) / factor;
  const power = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 5, 10].reduce((a, b) =>
    Math.abs(b * power - target) < Math.abs(a * power - target) ? b : a,
  );
  const dist = step * power * factor;
  const suffix = unit === 'mi' ? 'mi' : unit === 'm' || (unit === 'auto' && dist < 1000) ? 'm' : 'km';
  const n = dist / (suffix === 'mi' ? 1609.344 : suffix === 'm' ? 1 : 1000);
  return {
    px: dist / mpp,
    halfLabel: String(+(n / 2).toPrecision(6)),
    label: String(+n.toPrecision(6)) + ' ' + suffix,
    nominalScale: '1 ∶ ' + Math.round(mpp * 4000).toLocaleString(),
  };
}

function features(map: MapView, layer: GeoLayer) {
  const style = layer.style,
    grad = computeGraduatedBreaks(layer),
    unique = computeUniqueBreaks(layer);
  const xy = (coord: number[]) => {
    const pt = map.project([coord[0], coord[1]]);
    return fixed(pt.x) + ' ' + fixed(pt.y);
  };
  const line = (coords: number[][]) => 'M' + coords.map(xy).join('L');
  const dash = lineDashFor(style.lineStyle)
    ?.map((n) => n * style.strokeWidth)
    .join(' ');
  return (
    '<g data-layer="' +
    xml(layer.name) +
    '">' +
    (layer.geojson?.features || [])
      .map((f) => {
        const val = f.properties?.[style.field || ''];
        const color = xml(
          grad
            ? ([...grad.breaks].reverse().find((b) => Number(val) >= b.min) || grad.breaks[0]).color
            : unique?.breaks.find((b) => b.value === String(val))?.color || style.color,
        );
        const geometry = (type: string, c: any): string => {
          if (type.startsWith('Multi')) return c.map((v: any) => geometry(type.slice(5), v)).join('');
          if (type === 'Point') {
            const [x, y] = xy(c).split(' ');
            return (
              '<circle cx="' +
              x +
              '" cy="' +
              y +
              '" r="' +
              (style.pointSize || 4.5) +
              '" fill="' +
              color +
              '" fill-opacity=".95" stroke="' +
              xml(style.pointStrokeColor || '#14161A') +
              '" stroke-width="1.4"/>'
            );
          }
          if (!['LineString', 'Polygon'].includes(type)) throw Error('暂不支持该几何类型，请先拆分图层');
          const poly = type === 'Polygon';
          const path = poly ? c.map((ring: number[][]) => line(ring) + 'Z').join('') : line(c);
          const stroke = poly ? xml(style.strokeColor || (grad || unique ? '#14161A' : style.color)) : color;
          return (
            '<path d="' +
            path +
            '" fill="' +
            (poly ? color : 'none') +
            '" fill-rule="evenodd" fill-opacity="' +
            style.opacity +
            '" stroke="' +
            stroke +
            '" stroke-opacity="' +
            (poly ? (style.strokeOpacity ?? (grad || unique?.breaks?.length ? 0.65 : 0.92)) : style.opacity) +
            '" stroke-width="' +
            style.strokeWidth +
            '" ' +
            (dash && !poly ? 'stroke-dasharray="' + dash + '"' : '') +
            '/>'
          );
        };
        return f.geometry?.coordinates ? geometry(f.geometry.type, f.geometry.coordinates) : '';
      })
      .join('') +
    '</g>'
  );
}

type Layout = {
  paper: HTMLDivElement;
  maps: MapView[];
  layers: GeoLayer[];
  widthMm: number;
  heightMm: number;
  dpi: number;
};
export async function composeLayout({ paper, maps, layers, widthMm, heightMm, dpi }: Layout) {
  await document.fonts.ready;
  const width = widthMm * 4,
    height = heightMm * 4;
  const frame = paper.getBoundingClientRect();
  const sx = width / frame.width,
    sy = height / frame.height;
  const box = (r: DOMRect) => ({
    x: fixed((r.left - frame.left) * sx),
    y: fixed((r.top - frame.top) * sy),
    w: fixed(r.width * sx),
    h: fixed(r.height * sy),
  });
  const pos = (r: ReturnType<typeof box>) =>
    'x="' + r.x + '" y="' + r.y + '" width="' + r.w + '" height="' + r.h + '"';
  const parts = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      widthMm +
      'mm" height="' +
      heightMm +
      'mm" viewBox="0 0 ' +
      width +
      ' ' +
      height +
      '">',
    '<rect width="100%" height="100%" fill="#ffffff"/>',
  ];
  const preview=getComputedStyle(paper);
  const light=(color:string)=>{const rgb=color.match(/[\d.]+/g)?.map(Number);return rgb && rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722>155};
  const ink=(color:string)=>!light(preview.backgroundColor)&&light(color)?'#000000':color;
  const spans: string[] = [];
  // Keep every map at its actual position in the page's paint order. An inset
  // must cover geometries and extent marks underneath it, including in SVG.
  const mapSlots = new Map<MapView, number>();
  function draw(el: Element) {
    const map = maps.find((m) => m?.getContainer() === el);
    if (map) {
      mapSlots.set(map, spans.length);
      spans.push('');
      return;
    }
    if (el instanceof HTMLElement && Number(el.dataset.northRotation||el.dataset.gridRotation) && el.style.transform !== 'none') {
      const rotation = el.style.transform;
      try {
        el.style.transform = 'none';
        const r = box(el.getBoundingClientRect());
        spans.push(
          '<g transform="rotate(' +
            Number(el.dataset.northRotation||el.dataset.gridRotation) +
            ' ' +
            (r.x + r.w / 2) +
            ' ' +
            (r.y + r.h / 2) +
            ')">',
        );
        draw(el);
        spans.push('</g>');
      } finally {
        el.style.transform = rotation;
      }
      return;
    }
    const cs = getComputedStyle(el);
    if (
      el.matches(
        'button,input,[data-editor-only],.maplibregl-map,.carto-active-banner,[class*="resize-handle"],[class*="resize-badge"]',
      ) ||
      cs.display === 'none' ||
      cs.visibility === 'hidden'
    )
      return;
    const b = box(el.getBoundingClientRect());
    if (el instanceof HTMLImageElement && el.hasAttribute('data-render')) {
      if (!el.complete || !el.naturalWidth || !/^data:image\/(png|jpeg|webp);base64,/i.test(el.src))
        throw Error('渲染图未完全加载，请稍后再导出');
      spans.push('<image ' + pos(b) + ' preserveAspectRatio="none" href="' + xml(el.src) + '"/>');
      return;
    }
    if (el instanceof SVGSVGElement) {
      const clone = el.cloneNode(true) as SVGSVGElement;
      // SVG serialization does not carry the workbench stylesheet.
      const original = el.querySelectorAll('*');
      clone.querySelectorAll('*').forEach((item, i) => {
        const style = getComputedStyle(original[i]);
        if (item.localName === 'text') {
          for (const prop of [
            'fill',
            'font-family',
            'font-size',
            'font-weight',
            'font-style',
            'letter-spacing',
            'word-spacing',
          ])
            item.setAttribute(prop, style.getPropertyValue(prop));
        }
        if (item.hasAttribute('stroke') && style.stroke !== 'none') {
          item.setAttribute('stroke', style.stroke);
          item.setAttribute('stroke-width', style.strokeWidth);
        }
      });
      for (const [k, v] of Object.entries({ x: b.x, y: b.y, width: b.w, height: b.h }))
        clone.setAttribute(k, String(v));
      spans.push(new XMLSerializer().serializeToString(clone));
      return;
    }
    const decor = el.getAttribute('data-decor');
    const art = decor ? ' data-art="' + xml(decor === 'bar' ? 'colorbar' : decor) + '"' : '';
    spans.push('<g ' + art + ' class="' + xml(el.className) + '" opacity="' + cs.opacity + '">');
    if (
      cs.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
      !el.matches('.carto-map-frame,.carto-subplot-cell,.carto-subplot-overlay,.carto-neatline-outer')
    ) {
      spans.push(
        '<rect ' +
          pos(b) +
          ' rx="' +
          Math.min(size(cs.borderRadius), b.w / 2, b.h / 2) +
          '" fill="' +
          cs.backgroundColor +
          '"/>',
      );
    }
    if (cs.backgroundImage.includes('linear-gradient')) {
      const colors = cs.backgroundImage.match(/rgba?\([^)]+\)/g) || [];
      if (colors.length > 1) {
        const id = 'legend' + spans.length;
        spans.push(
          '<defs><linearGradient id="' +
            id +
            '" ' +
            (cs.backgroundImage.includes('180deg') ||
            (!cs.backgroundImage.match(/\d+deg/) && el.matches('.carto-key'))
              ? 'x2="0%" y2="100%"'
              : '') +
            '>' +
            colors
              .map((c, i) => '<stop offset="' + i / (colors.length - 1) + '" stop-color="' + c + '"/>')
              .join('') +
            '</linearGradient></defs><rect ' +
            pos(b) +
            ' fill="url(#' +
            id +
            ')"/>',
        );
      }
    }
    const border = size(cs.borderTopWidth);
    if (border && cs.borderTopStyle !== 'none')
      spans.push(
        '<rect ' + pos(b) + ' fill="none" stroke="' + ink(cs.borderTopColor) + '" stroke-width="' + border + '"/>',
      );
    for (const child of el.childNodes) {
      if (child instanceof Element) {
        draw(child);
        continue;
      }
      if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue;
      const range = document.createRange();
      let offset = 0;
      for (const line of child.textContent.split('\n')) {
        range.setStart(child, offset);
        range.setEnd(child, offset + line.length);
        offset += line.length + 1;
        if (!line.trim()) continue;
        const r = box(range.getBoundingClientRect());
        const northLabel = el.classList.contains('carto-north-n');
        const attrs = {
          x: northLabel ? b.x + b.w / 2 : r.x,
          ...(northLabel ? { 'text-anchor': 'middle' } : {}),
          y: r.y + r.h * 0.5,
          'dominant-baseline': 'central',
          'font-size': size(cs.fontSize),
          'font-weight': cs.fontWeight,
          'font-family': cs.fontFamily,
          'font-style': cs.fontStyle,
          'letter-spacing': size(cs.letterSpacing),
          'word-spacing': size(cs.wordSpacing),
          fill: el.closest('.carto-fig-chip,.style-dark_glass,.style-dark_banner')?cs.color:ink(cs.color),
        };
        spans.push(
          '<text ' +
            Object.entries(attrs)
              .map(([k, v]) => k + '="' + xml(v) + '"')
              .join(' ') +
            '>' +
            xml(line.trim()) +
            '</text>',
        );
      }
    }
    spans.push('</g>');
  }
  for (const el of paper.children) draw(el);
  for (const [i, map] of maps.entries()) {
    if (!map || !map.getContainer().isConnected || map.isMoving()) throw Error('请等待地图框加载并停止移动');
    const slot = mapSlots.get(map);
    if (slot === undefined) throw Error('地图框尚未显示，请稍后再试');
    const start = parts.length;
    const b = box(map.getContainer().getBoundingClientRect());
    const style = map.getStyle();
    const shown = style.layers.filter((l) => l.layout?.visibility !== 'none');
    const ids = new Set(shown.map((l) => ('source' in l ? l.source : null)));
    const vectors = layers.filter((l) => l.geojson && ids.has(l.id));
    const visible = shown.filter((l) => 'source' in l && vectors.some((v) => v.id === l.source));
    const clip = 'frame' + i;
    parts.push(
      '<defs><clipPath id="' +
        clip +
        '"><rect ' +
        pos(b) +
        '/></clipPath></defs><g id="MapFrame' +
        i +
        '" clip-path="url(#' +
        clip +
        ')">',
    );
    // Keep the raster backdrop separate so vector features remain individually editable.
    const original = map.getPixelRatio();
    try {
      for (const l of visible) map.setLayoutProperty(l.id, 'visibility', 'none');
      map.setPixelRatio(Math.min(dpi / 101.6, 4096 / Math.max(b.w, b.h)));
      await new Promise<void>((resolve) => {
        map.once('render', () => resolve());
        map.triggerRepaint();
      });
      parts.push(
        '<image ' +
          pos(b) +
          ' preserveAspectRatio="none" href="' +
          map.getCanvas().toDataURL('image/png') +
          '"/>',
      );
    } finally {
      for (const l of visible) if (map.getLayer(l.id)) map.setLayoutProperty(l.id, 'visibility', 'visible');
      map.setPixelRatio(original);
    }
    parts.push(
      '<g transform="translate(' +
        b.x +
        ' ' +
        b.y +
        ') scale(' +
        b.w / map.getContainer().clientWidth +
        ' ' +
        b.h / map.getContainer().clientHeight +
        ')">',
    );
    for (const layer of vectors) parts.push(features(map, layer));
    parts.push('</g></g>');
    spans[slot] = parts.splice(start).join('\n');
  }
  return [...parts, ...spans, '</svg>'].join('\n');
}

export async function renderPaper(svg: string, w: number, h: number, dpi: number) {
  const out = document.createElement('canvas');
  out.width = Math.round((w * dpi) / 25.4);
  out.height = Math.round((h * dpi) / 25.4);
  const src = svg.replace(
    /width="[^"]+mm" height="[^"]+mm"/,
    'width="' + out.width + '" height="' + out.height + '"',
  );
  const url = URL.createObjectURL(new Blob([src], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const ctx = out.getContext('2d');
    if (!ctx) throw Error('画布初始化失败');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0,0,out.width,out.height);
    ctx.drawImage(img, 0, 0, out.width, out.height);
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// PNG pHYs stores pixels per metre. Replace the browser's default 96 DPI metadata.
export async function printPng(canvas: HTMLCanvasElement, dpi: number) {
  const blob = await new Promise<Blob>((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(Error('PNG 编码失败')))),
  );
  const data = new Uint8Array(await blob.arrayBuffer()),
    view = new DataView(data.buffer);
  const chunk = new Uint8Array(21),
    dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9);
  chunk.set([112, 72, 89, 115], 4);
  dv.setUint32(8, Math.round(dpi / 0.0254));
  dv.setUint32(12, Math.round(dpi / 0.0254));
  chunk[16] = 1;
  let crc = -1;
  for (const byte of chunk.slice(4, 17)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  dv.setUint32(17, ~crc);
  const pieces = [data.slice(0, 33), chunk];
  for (let i = 33; i < data.length; ) {
    const next = i + 12 + view.getUint32(i);
    if (view.getUint32(i + 4) !== 0x70485973) pieces.push(data.slice(i, next));
    i = next;
  }
  return new Blob(pieces, { type: 'image/png' });
}

// Use the same lossless encoder as the analysis result window.
export async function printTiff(canvas:HTMLCanvasElement,dpi:number){
 const {fetchJson, ENGINE_URL}=await import('../api');
 const data=await fetchJson<{base64:string}>(ENGINE_URL+'/mh-analytics/export',{
  method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({format:'tif',dpi,editedSvg:'',png:canvas.toDataURL('image/png').split(',')[1]})
 });
 if(!data.base64)throw Error('TIFF 导出失败');
 return new Blob([Uint8Array.from(atob(data.base64),c=>c.charCodeAt(0))],{type:'image/tiff'});
}
