import { fetchJson, ENGINE_URL } from '../api';
import { svgDoc, type FigureSource } from './figureDocument';
import { plotXml } from './PlotEditor';
import { renderPaper, printPng } from './layoutExport';

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.download = name.replace(/[<>:"/\\|?*]/g, '_');
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export async function exportPlot(figure: FigureSource, format: string, dpi: number) {
  const root = svgDoc(plotXml(figure));
  const box = root
    .getAttribute('viewBox')!
    .split(/[\s,]+/)
    .map(Number);
  const [, , w, h] = box;
  if (!(w > 0 && h > 0)) throw Error('无法读取图件尺寸');
  for (const node of root.querySelectorAll('[data-scale],[data-transform],[data-current]')) {
    for (const name of ['scale', 'transform', 'current', 'shift-x', 'shift-y', 'leading', 'line-offset'])
      node.removeAttribute('data-' + name);
  }
  // A dark UI or an edited Matplotlib canvas must not become the paper colour.
  root.style.backgroundColor='white';
  const background = root.querySelector('#figure_1 > #patch_1 > path, :scope > rect[width="100%"][height="100%"]');
  if(background instanceof SVGElement) {
    background.style.removeProperty('fill');
    background.setAttribute('fill','#ffffff');
  }
  const paper=document.createElementNS('http://www.w3.org/2000/svg','rect');
  for(const [k,v] of Object.entries({x:box[0],y:box[1],width:w,height:h,fill:'#ffffff'}))paper.setAttribute(k,String(v));
  root.prepend(paper);
  const xml = (unit = '') => {
    root.setAttribute('width', w + unit);
    root.setAttribute('height', h + unit);
    return new XMLSerializer().serializeToString(root);
  };
  const filename = figure.title + '.' + format;
  if (format === 'svg') return download(new Blob([xml('pt')], { type: 'image/svg+xml' }), filename);
  let png;
  if (format === 'png' || format === 'tif') {
    if (!Number.isInteger(dpi) || dpi < 72 || dpi > 1200) throw Error('请设置 72 至 1200 之间的整数 DPI');
    if (w * h * (dpi / 72) ** 2 > 48000000 || (Math.max(w, h) * dpi) / 72 > 20000)
      throw Error('当前图件太大，请降低 DPI。');
    const canvas = await renderPaper(xml(), (w * 25.4) / 72, (h * 25.4) / 72, dpi);
    if (format === 'png') return download(await printPng(canvas, dpi), filename);
    png = canvas.toDataURL().split(',')[1];
  }
  const result = await fetchJson<{ base64: string }>(ENGINE_URL + '/mh-analytics/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format,
      editedSvg: format === 'tif' ? '' : xml(format === 'ai' ? 'pt' : ''),
      dpi,
      png,
    }),
  });
  if (!result.base64) throw Error('图件导出失败');
  const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0));
  download(
    new Blob([bytes], {
      type: format === 'tif' ? 'image/tiff' : format === 'pdf' ? 'application/pdf' : 'application/postscript',
    }),
    filename,
  );
}
