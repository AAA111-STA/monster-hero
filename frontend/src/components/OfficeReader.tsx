import React, { useEffect, useState, useRef } from 'react';
import { readWorkspaceBinary } from '../api';
import DOMPurify from 'dompurify';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import * as pdf from 'pdfjs-dist';
import './officeReader.css';

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const tags = (n: Document | Element | undefined, k: string) =>
  Array.from(n?.getElementsByTagNameNS('*', k) || []);
const attr = (el: Element | undefined, key: string) => Number(el?.getAttribute(key) || 0);
const relId = (e: Element, key: string) =>
  e.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', key) || '';
async function relationships(zip: JSZip, path: string) {
  const rels = new Map<string, string>();
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  const file = zip.file(dir + '_rels/' + path.slice(dir.length) + '.rels');
  if (file)
    for (const rel of tags(xml(await file.async('string')), 'Relationship')) {
      const target = rel.getAttribute('Target') || '';
      if (rel.getAttribute('TargetMode') === 'External' || !target || target.includes(':')) continue;
      const normalized = new URL(target, 'https://local.invalid/' + dir).pathname.slice(1);
      rels.set(rel.getAttribute('Id') || '', decodeURIComponent(normalized));
    }
  return rels;
}
async function deck(zip: JSZip) {
  const file = 'ppt/presentation.xml';
  const presentation = xml(await zip.file(file)!.async('string'));
  const rels = await relationships(zip, file);
  const size = tags(presentation, 'sldSz')[0];
  const paths = tags(presentation, 'sldId')
    .map((n) => rels.get(relId(n, 'id')) || '')
    .filter((s) => zip.file(s));
  if (!paths.length) throw new Error('未找到幻灯片');
  return { zip, paths, w: attr(size, 'cx') || 12192000, h: attr(size, 'cy') || 6858000 };
}
type Deck = Awaited<ReturnType<typeof deck>>;
function Slide({ book, page }: { book: Deck; page: number }) {
  const [nodes, setNodes] = useState<React.ReactNode[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    setNodes([]);
    setErr('');
    (async () => {
      const path = book.paths[page - 1],
        doc = xml(await book.zip.file(path)!.async('string'));
      const rels = await relationships(book.zip, path);
      const result: React.ReactNode[] = [];
      let idx = 0;
      for (const node of Array.from(doc.getElementsByTagName('*')).filter((n) =>
        ['sp', 'pic', 'graphicFrame'].includes(n.localName),
      )) {
        const tr = tags(node, 'xfrm')[0],
          off = tags(tr, 'off')[0],
          ext = tags(tr, 'ext')[0];
        const title = ['title', 'ctrTitle'].includes(tags(node, 'ph')[0]?.getAttribute('type') || '');
        const style: React.CSSProperties = {
          position: 'absolute',
          overflow: 'hidden',
          left: off ? (100 * attr(off, 'x')) / book.w + '%' : '6%',
          top: off ? (100 * attr(off, 'y')) / book.h + '%' : title ? '5%' : '24%',
          width: ext ? (100 * attr(ext, 'cx')) / book.w + '%' : '88%',
          height: ext ? (100 * attr(ext, 'cy')) / book.h + '%' : title ? '18%' : '70%',
          transform: tr ? 'rotate(' + attr(tr, 'rot') / 60000 + 'deg)' : undefined,
        };
        const img = tags(node, 'blip')[0];
        const media = img ? rels.get(relId(img, 'embed')) : undefined;
        if (media && /\.(png|jpe?g|gif|webp)$/i.test(media)) {
          const bytes = await book.zip.file(media)?.async('base64');
          if (bytes)
            result.push(
              <img
                key={idx++}
                alt="幻灯片插图"
                style={style}
                src={'data:image/' + media.split('.').pop() + ';base64,' + bytes}
              />,
            );
          continue;
        }
        const paras = tags(node, 'p');
        const fill = Array.from(tags(node, 'spPr')[0]?.children || []).find(
          (n) => n.localName === 'solidFill',
        );
        const color = tags(fill, 'srgbClr')[0]?.getAttribute('val');
        if (color) style.background = '#' + color;
        if (!paras.length && !color) continue;
        result.push(
          <div key={idx++} style={style}>
            {paras.map((p, j) => {
              const align = tags(p, 'pPr')[0]?.getAttribute('algn');
              return (
                <div
                  key={j}
                  style={{ textAlign: align === 'ctr' ? 'center' : align === 'r' ? 'right' : 'left' }}
                >
                  {tags(p, 't').map((t, k) => {
                    const run = tags(t.parentElement || undefined, 'rPr')[0];
                    const pt = attr(run, 'sz') / 100 || (title ? 32 : 18);
                    const c = tags(run, 'srgbClr')[0]?.getAttribute('val');
                    return (
                      <span
                        key={k}
                        style={{
                          fontSize: ((pt * 12700) / book.w) * 100 + 'cqw',
                          color: c ? '#' + c : undefined,
                          fontWeight: title || attr(run, 'b') ? 700 : 400,
                        }}
                      >
                        {t.textContent}
                      </span>
                    );
                  })}
                </div>
              );
            })}
          </div>,
        );
      }
      if (live) setNodes(result);
    })().catch((e) => {
      if (live) setErr(String(e));
    });
    return () => {
      live = false;
    };
  }, [book, page]);
  return (
    <div className="office-slide" style={{ aspectRatio: book.w + '/' + book.h }}>
      {err || nodes}
    </div>
  );
}
function Sheet({
  book,
  sheet,
  start,
  page,
  query,
}: {
  book: XLSX.WorkBook;
  sheet: string;
  start: number;
  page: number;
  query: string;
}) {
  const ws = book.Sheets[sheet];
  if (!ws) return null;
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  const cols = Math.min(128, range.e.c + 1 - start);
  const rows = Array.from(
    { length: Math.max(0, Math.min(100, range.e.r + 1 - (page - 1) * 100)) },
    (_, i) => i + (page - 1) * 100,
  );
  return (
    <>
      <table>
        <thead>
          <tr>
            <th>#</th>
            {Array.from({ length: cols }, (_, i) => (
              <th key={i}>{XLSX.utils.encode_col(start + i)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r}>
              <th>{r + 1}</th>
              {Array.from({ length: cols }, (_, c) => {
                const cell = ws[XLSX.utils.encode_cell({ r, c: start + c })];
                const s = cell ? XLSX.utils.format_cell(cell) || (cell.f ? '=' + cell.f : '') : '';
                return (
                  <td
                    key={c}
                    title={cell?.f ? '=' + cell.f : s}
                    className={query && s.toLowerCase().includes(query.toLowerCase()) ? 'found' : ''}
                  >
                    {s}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {range.e.c >= cols && <small>当前预览前 128 列</small>}
    </>
  );
}
type Position={page:number;scale:number;sheet:string;start:number};
export function OfficeReader({ name, position, onPosition }: { name: string; position?:Position; onPosition?:(value:Position)=>void }) {
  const [scale, setScale] = useState(position?.scale??100),
    [page, setPage] = useState(position?.page??1),
    [sheet, setSheet] = useState(''),
    [start, setStart] = useState(position?.start??0),
    [query, setQuery] = useState('');
  const [doc, setDoc] = useState<pdf.PDFDocumentProxy>(),
    [book, setBook] = useState<XLSX.WorkBook>(),
    [ppt, setPpt] = useState<Deck>(),
    [html, setHtml] = useState<string>();
  const [error, setError] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const callback = useRef(onPosition);
  callback.current = onPosition;
  useEffect(()=>{
    if(doc||book||ppt||html!==undefined)callback.current?.({page,scale,sheet,start});
  },[doc,book,ppt,html,page,scale,sheet,start]);
  useEffect(() => {
    let live = true,
      task: ReturnType<typeof pdf.getDocument> | undefined;
    (async () => {
      const r = await readWorkspaceBinary(name);
      if (!live) return;
      const data = Uint8Array.from(atob(r.contentBase64), (c) => c.charCodeAt(0));
      if (/\.pdf$/i.test(name)) {
        task = pdf.getDocument({ data });
        const document = await task.promise;
        if (live) setDoc(document);
      } else if (/\.xlsx?$/i.test(name)) {
        const wb = XLSX.read(data, { type: 'array', cellFormula: true });
        setBook(wb);
        const sheet=position?.sheet&&wb.Sheets[position.sheet]?position.sheet:wb.SheetNames[0];
        setSheet(sheet);
        if((position?.start??0)>XLSX.utils.decode_range(wb.Sheets[sheet]?.['!ref']||'A1').e.c)setStart(0);
      } else if (/\.pptx$/i.test(name)) {
        const out = await deck(await JSZip.loadAsync(data));
        if (live) setPpt(out);
      } else {
        const mammoth = await import('mammoth');
        const out = await mammoth.convertToHtml({ arrayBuffer: data.buffer });
        const safe = DOMPurify.sanitize(out.value, {
          ALLOWED_TAGS: [
            'p',
            'h1',
            'h2',
            'h3',
            'h4',
            'h5',
            'h6',
            'br',
            'sup',
            'sub',
            'ol',
            'ul',
            'li',
            'img',
            'em',
            'strong',
            'u',
            's',
            'table',
            'thead',
            'tbody',
            'tr',
            'th',
            'td',
            'blockquote',
            'pre',
            'code',
          ],
          ALLOWED_ATTR: ['src', 'alt', 'rowspan', 'colspan'],
          ALLOWED_URI_REGEXP: /^data:image\/(png|jpeg|gif|webp);base64,/i,
        });
        if (live) setHtml(safe);
      }
    })().catch((e) => {
      if (live) setError(String(e));
    });
    return () => {
      live = false;
      void task?.destroy().catch(() => {});
    };
  }, [name]);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
    if (!doc) return;
    if(page>doc.numPages){setPage(doc.numPages);return;}
    let live = true,
      task: pdf.RenderTask | undefined;
    (async () => {
      const pg = await doc.getPage(page);
      const c = canvas.current;
      if (!live || !c) return;
      const viewport = pg.getViewport({ scale: (1.5 * scale) / 100 });
      const ratio = Math.min(1, Math.sqrt(12000000 / (viewport.width * viewport.height)));
      const vp = pg.getViewport({ scale: ((1.5 * scale) / 100) * ratio });
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      c.style.width = viewport.width / 1.5 + 'px';
      task = pg.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp });
      await task.promise;
    })().catch((e) => {
      if (live) setError(String(e));
    });
    return () => {
      live = false;
      task?.cancel();
    };
  }, [doc, page, scale, sheet, start]);
  const columns = book ? XLSX.utils.decode_range(book.Sheets[sheet]?.['!ref'] || 'A1').e.c + 1 : 0;
  const pages =
    doc?.numPages ||
    ppt?.paths.length ||
    (book ? Math.ceil((XLSX.utils.decode_range(book.Sheets[sheet]?.['!ref'] || 'A1').e.r + 1) / 100) : 1);
  return (
    <div className="office-reader">
      <div className="reader-controls">
        {book && (
          <>
            <select
              aria-label="工作表"
              value={sheet}
              onChange={(e) => {
                setSheet(e.target.value);
                setStart(0);
                setPage(1);
              }}
            >
              {book.SheetNames.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            {columns > 128 && (
              <select aria-label="列范围" value={start} onChange={(e) => setStart(Number(e.target.value))}>
                {Array.from({ length: Math.ceil(columns / 128) }, (_, i) => (
                  <option value={128 * i} key={i}>
                    {XLSX.utils.encode_col(i * 128)} –{' '}
                    {XLSX.utils.encode_col(Math.min((i + 1) * 128, columns) - 1)}
                  </option>
                ))}
              </select>
            )}
            <input
              aria-label="页内查找"
              placeholder="页内高亮"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </>
        )}
        {html === undefined && (
          <>
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
              上一页
            </button>
            <span>
              {page} / {pages}
            </span>
            <button disabled={page >= pages} onClick={() => setPage(page + 1)}>
              下一页
            </button>
          </>
        )}
        <button onClick={() => setScale((v) => Math.max(v - 10, 30))}>−</button>
        <button onClick={() => setScale(100)}>{scale}%</button>
        <button onClick={() => setScale((v) => Math.min(v + 10, 300))}>＋</button>
        <small>
          {ppt
            ? '简化预览 · 母版、图表与动画可能有差异'
            : book
              ? '每页 100 行 · 公式使用文件缓存值'
              : html !== undefined
                ? '内容预览 · 排版可能与 Word 有差异'
                : '只读预览'}
        </small>
      </div>
      <div ref={scroll} className="reader-scroll">
        {error ? (
          <div role="alert">{error}</div>
        ) : doc ? (
          <canvas ref={canvas} />
        ) : (
          <div style={{ width: scale + '%', margin: 'auto' }}>
            {ppt ? (
              <Slide book={ppt} page={page} />
            ) : book ? (
              <div style={{ fontSize: scale * 0.13 + 'px' }}>
                <Sheet start={start} book={book} sheet={sheet} page={page} query={query} />
              </div>
            ) : html !== undefined ? (
              <article style={{ fontSize: scale * 0.16 + 'px' }} dangerouslySetInnerHTML={{ __html: html }} />
            ) : (
              '正在打开文档…'
            )}
          </div>
        )}
      </div>
    </div>
  );
}
