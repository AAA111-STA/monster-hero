import { BlenderShelf } from './BlenderShelf';
import { editingOutsideCanvas } from './studioKeys';
import {StudyLayouts,studyBoxes,type StudyKind} from './StudyLayouts';
import { PaperViewButtons, usePaperViewport } from './PaperViewport';
import { FigureMapExtras } from './FigureMapExtras';
import { handles, handleHint, resizedBox, type Handle } from './resizeBounds';
import { JOURNAL_THEME_PRESETS } from './cartographyStyles';
import { fontLabel } from './printFonts';
import { ElementFormat } from './ElementFormat';
import { isTextPart, type PartHit, parts, hitPart, keyOf, readPart, partName, styledSvg } from './svgComponents';
import { dataText, svgDoc } from './figureDocument';
import { SpatialFigurePanel, type SpatialProps } from './SpatialFigurePanel';
import { spatialSVG, type MapSpec } from './spatialFigure';
import { Map as MapIcon } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  MousePointer2,
  Hand,
  Type,
  Square,
  MoveUpRight,
  ImagePlus,
  Layers,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  Trash2,
  Copy,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  LayoutGrid,
  FileDown,
  SlidersHorizontal,
  Images,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
  ChevronUp,
  ChevronDown,
  Magnet,
  Group,
  Ungroup,
  BookOpen,
  FileImage,
  Plus,
} from 'lucide-react';
import {
  type Artboard,
  type FigureSource,
  type Kind,
  type Piece,
  type Rect,
  arrowPath,
  bounds,
  exportFigures,
  fitted,
  textTransform,
  fonts,
  grid,
  isSVG,
  newDoc,
  piece,
  pt,
  readFigure,
  round,
  setSvgLabel,
  svgLabels,
  tagName,
  textRect,
  toPanel,
  uid,
} from './figureDocument';
import './figureStudio.css';

type Tool = 'select' | 'hand' | 'text' | 'box' | 'arrow';
type Props = {
  spatial: SpatialProps;
  draft: unknown;
  onDraft: (k: string, v: unknown) => void;
  sources: FigureSource[];
  queued: FigureSource | null;
  consume: () => void;
  back: () => void;
};
type XY = { x: number; y: number };
type Action = 'move' | 'pan' | 'marquee' | 'shape' | Handle;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(x, hi));
const relative = (a: XY, b: XY) => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y),
});
const aligns = [
  ['左对齐', AlignStartVertical],
  ['水平居中', AlignCenterVertical],
  ['右对齐', AlignEndVertical],
  ['顶端对齐', AlignStartHorizontal],
  ['垂直居中', AlignCenterHorizontal],
  ['底端对齐', AlignEndHorizontal],
  ['水平等间距', AlignHorizontalSpaceBetween],
  ['垂直等间距', AlignVerticalSpaceBetween],
] as const;
const tools = [
  ['select', '选择 V', MousePointer2],
  ['hand', '抓手 H', Hand],
  ['text', '文字 T', Type],
  ['box', '矩形框 R', Square],
  ['arrow', '引线 A', MoveUpRight],
] as const;
const presets = [
  ['期刊双栏', 178, 132],
  ['期刊单栏', 85, 110],
  ['正方形', 180, 180],
  ['A4 横向', 297, 210],
  ['A4 纵向', 210, 297],
  ...JOURNAL_THEME_PRESETS.map(t=>[t.journal+' '+t.labelZh,t.width,t.height] as const),
] as const;
function NumberBox({
  name,
  value,
  set,
  min = -999,
  max = 999,
}: {
  name: string;
  value: number;
  set: (n: number) => void;
  min?: number;
  max?: number;
}) {
  const [edit, change] = useState<string | null>(null);
  return (
    <input
      type="number"
      aria-label={name}
      step=".1"
      min={min}
      max={max}
      value={edit ?? round(value)}
      onChange={(e) => change(e.target.value)}
      onBlur={() => {
        if (edit !== null && edit.trim() && Number.isFinite(+edit)) set(round(clamp(+edit, min, max)));
        change(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') change(null);
      }}
    />
  );
}
function SvgLetters({ src, onUpdate }: { src: string; onUpdate: (value: string) => void }) {
  const texts = useMemo(() => svgLabels(src), [src]);
  const [index, choose] = useState(0);
  if (!texts.length) return <small>没有可直接修改的 SVG 文本。转曲文字可在矢量软件中编辑路径。</small>;
  return (
    <section>
      <b>图内文字 · {texts.length}</b>
      <select aria-label="选择图内文字" value={index} onChange={(e) => choose(+e.target.value)}>
        {texts.map((s, i) => (
          <option key={i} value={i}>
            {i + 1}　{s.slice(0, 25)}
          </option>
        ))}
      </select>
      <input
        aria-label="修改图内文字"
        key={index + src.length + texts[index]}
        defaultValue={texts[index]}
        onBlur={(e) => {
          if (e.target.value !== texts[index]) onUpdate(setSvgLabel(src, index, e.target.value));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </section>
  );
}
function ArtworkPiece({ p }: { p: Piece }) {
  const f = fitted(p);
  const a = p.appearance || {};
  const source = useMemo(
    () =>
      p.src && isSVG(p.src) && p.effects
        ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(styledSvg(dataText(p.src), p.effects))
        : p.src,
    [p.effects, p.src],
  );
  const letters = (value: string, tag = false) =>
    value.split('\n').map((line, i) => (
      <text
        key={i}
        transform={textTransform(p)}
        x={p.x}
        y={p.y + pt(p.size) * (1 + i * (a.leading || 1.2))}
        fontSize={pt(p.size)}
        fontFamily={p.font + ', Microsoft YaHei, sans-serif'}
        fill={p.color}
        fontWeight={p.bold || tag ? 'bold' : 'normal'}
        fontStyle={a.italic ? 'italic' : 'normal'}
        letterSpacing={(a.tracking || 0) + 'em'}
        wordSpacing={(a.word || 0) + 'em'}
      >
        {line}
      </text>
    ));
  if (p.kind === 'figure')
    return (
      <>
        <image preserveAspectRatio={p.stretch?'none':'xMidYMid meet'} x={f.x} y={f.y} width={f.w} height={f.h} href={source} />
        {a.weight ? (
          <rect
            x={p.x}
            y={p.y}
            width={p.w}
            height={p.h}
            stroke={a.line || '#000'}
            strokeWidth={pt(a.weight)}
            fill="none"
          />
        ) : null}
        {p.tag && letters(p.tag, true)}
      </>
    );
  if (p.kind === 'text') return letters(p.name);
  if (p.kind === 'arrow')
    return <path d={arrowPath(p)} stroke={p.color} strokeWidth={pt(p.size)} fill="none" />;
  return (
    <rect x={p.x} y={p.y} width={p.w} height={p.h} stroke={p.color} strokeWidth={pt(p.size)} fill="none" />
  );
}
export function FigureStudioView({ draft, onDraft, sources, queued, consume, back, spatial }: Props) {
  type Sheet = { id: string; doc: Artboard };
  type Book = { active: string; sheets: Sheet[]; assets?: string[] };
  const [book, setBook] = useState<Book>(() => {
    const loaded = draft as Book;
    if (Array.isArray(loaded?.sheets) && loaded.sheets.length && loaded.sheets.every((s) => s.doc?.panels)) {
      const sheets = loaded.sheets.map((s) => ({
        ...s,
        doc: {
          ...s.doc,
          panels: s.doc.panels.map((p) =>
            p.src?.startsWith('asset:') ? { ...p, src: loaded.assets?.[Number(p.src.slice(6))] } : p,
          ),
        },
      }));
      return { active: sheets.find((s) => s.id === loaded.active)?.id || sheets[0].id, sheets };
    }
    const doc = Array.isArray((draft as Artboard)?.panels) ? (draft as Artboard) : newDoc();
    return { active: 'board1', sheets: [{ id: 'board1', doc }] };
  });
  const timelines = useRef(new Map<string, { past: Artboard[]; future: Artboard[] }>());
  const [doc, write] = useState(() => book.sheets.find((s) => s.id === book.active)!.doc);
  function saveBook(current: Book) {
    setBook(current);
    const assets: string[] = [];
    const seen = new Map<string, number>();
    const sheets = current.sheets.map((s) => ({
      ...s,
      doc: {
        ...s.doc,
        panels: s.doc.panels.map((p) => {
          if (!p.src) return p;
          let index = seen.get(p.src);
          if (index === undefined) {
            index = assets.push(p.src) - 1;
            seen.set(p.src, index);
          }
          return { ...p, src: 'asset:' + index };
        }),
      },
    }));
    onDraft('figures', { active: current.active, sheets, assets });
  }
  function saveCurrent(next: Artboard) {
    saveBook({ ...book, sheets: book.sheets.map((s) => (s.id === book.active ? { ...s, doc: next } : s)) });
  }
  function chooseBoard(sheets: Sheet[], id: string) {
    if (busy || drag.current) return;
    if (sheets.some((s) => s.id === book.active))
      timelines.current.set(book.active, { past: undo.current, future: redo.current });
    else timelines.current.delete(book.active);
    const target = sheets.find((s) => s.id === id)!;
    const timeline = timelines.current.get(id);
    undo.current = timeline?.past || [];
    redo.current = timeline?.future || [];
    write(target.doc);
    setComponent({id:'',key:''});editPart('');
    saveBook({ active: id, sheets });
    paper.setView('fill');
    pick([]);
    switchTab('props');
    chooseTool('select');
  }
  function makeBoard(duplicate: boolean) {
    const id = uid();
    let n = book.sheets.length + 1;
    while (book.sheets.some((s) => s.doc.name === '组合图 ' + String(n).padStart(2, '0'))) n++;
    const next = {
      ...doc,
      name: '组合图 ' + String(n).padStart(2, '0'),
      panels: duplicate ? doc.panels : [],
    };
    chooseBoard([...book.sheets, { id, doc: next }], id);
  }
  function deleteBoard() {
    if (book.sheets.length === 1 || !confirm('删除图版「' + doc.name + '」及其排版内容？该操作无法撤销。'))
      return;
    const sheets = book.sheets.filter((s) => s.id !== book.active);
    chooseBoard(sheets, sheets[0].id);
  }
  const [ids, pick] = useState<string[]>([]);
  const [tab, switchTab] = useState<'props' | 'layers' | 'sources' | 'geo'>(
    spatial.request ? 'geo' : 'props',
  );
  const [tool, chooseTool] = useState<Tool>('select');
  const paper = usePaperViewport(doc.w, doc.h);
  const { stage, scale, zoom, px } = paper;
  const [snap, toggleSnap] = useState(true);
  const [dpi, setDpi] = useState(300);
  const [format, setFormat] = useState<'svg' | 'png' | 'pdf' | 'tif'>('svg');
  const [msg, tell] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragOver, hover] = useState(false);
  const [space, hold] = useState(false);
  const [overlay, preview] = useState<Rect | null>(null);
  const [guides, guide] = useState<{ x?: number; y?: number }>({});
  const [cursor, track] = useState<XY | null>(null);
  const undo = useRef<Artboard[]>([]),
    redo = useRef<Artboard[]>([]);
  const sheet = useRef<SVGSVGElement>(null),
    input = useRef<HTMLInputElement>(null);
  const inline = useRef<HTMLTextAreaElement>(null);
  const drag = useRef<{
    action: Action;
    start: XY;
    doc: Artboard;
    pieces: Piece[];
    shift: boolean;
    client: XY;
    scroll: XY;
    shape?: Piece;
  } | null>(null);
  const once = useRef<FigureSource | null>(null);
  const editor = useRef(doc);
  editor.current = doc;
  const shown = doc.panels.filter((o) => !o.hidden);
  const selected = shown.filter((o) => !o.locked && ids.includes(o.id));
  const first = selected.length === 1 ? selected[0] : null;
  const [component, setComponent] = useState<PartHit & {id:string}>({ id: '', key: '' });
  const [inlinePart,editPart]=useState('');
  const activeKey = component.id === first?.id ? component.key : '';
  const artParts = useMemo(
    () => (first?.src && isSVG(first.src) ? parts(svgDoc(dataText(first.src))) : []),
    [first?.src],
  );
  const part = artParts.find((el, i) => keyOf(el, i) === activeKey);
  const hasSvgText = isTextPart(part) || !!part?.querySelector('text');
  const textPart = isTextPart(part) && !part?.childElementCount;
  const groupPart=part?.parentElement?.closest('[data-art]')?.getAttribute('data-art');
  const selectedBounds=component.box&&first&&part?fitted(first):null;
  const mark=selectedBounds&&component.box?{
    x:selectedBounds.x+component.box.x*selectedBounds.w,
    y:selectedBounds.y+component.box.y*selectedBounds.h,
    w:component.box.w*selectedBounds.w,
    h:component.box.h*selectedBounds.h
  }:null;
  function setPartText(text:string){
    if(!textPart||!first?.src||!part||part.textContent===text)return;
    const root=svgDoc(dataText(first.src));
    const label=parts(root).find((n,i)=>keyOf(n,i)===activeKey);
    if(!label || !isTextPart(label)||label.childElementCount)return;
    label.textContent=text;
    update(first.id,{src:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(root))});
  }
  const box = selected.length ? bounds(selected) : null;
  const images = shown.filter((p) => p.kind === 'figure' && !p.locked);
  const activeImages = images.filter((p) => ids.includes(p.id));
  const gridTargets = activeImages.length > 1 ? activeImages : images;
  const numbered = doc.numbered !== false;
  const [progress, setProgress] = useState('');
  useEffect(() => {
    const el = stage.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
    };
  }, [scale, zoom, stage]);
  useEffect(() => {
    if (msg) {
      const id = setTimeout(() => tell(''), 4200);
      return () => clearTimeout(id);
    }
  }, [msg]);
  function commit(next: Artboard, previous = doc) {
    if (next === previous) return;
    undo.current = [...undo.current.slice(-49), previous];
    redo.current = [];
    write(next);
    saveCurrent(next);
  }
  function patch(part: Partial<Artboard>) {
    commit({ ...doc, ...part });
  }
  function update(id: string, part: Partial<Piece>) {
    patch({ panels: doc.panels.map((i) => (i.id === id ? textRect({ ...i, ...part }) : i)) });
  }
  function history(backward = true) {
    if (drag.current) return;
    const src = backward ? undo : redo,
      dest = backward ? redo : undo;
    const prior = src.current.pop();
    if (!prior) return;
    dest.current.push(doc);
    setComponent({id:'',key:''});editPart('');
    write(prior);
    saveCurrent(prior);
    pick([]);
  }
  function select(ps: Piece[], more = false) {
    const gs = new Set(ps.map((i) => i.group).filter(Boolean));
    const target = shown
      .filter((p) => !p.locked && (ps.some((i) => i.id === p.id) || (!!p.group && gs.has(p.group))))
      .map((i) => i.id);
    const add = more
      ? target.every((id) => ids.includes(id))
        ? ids.filter((id) => !target.includes(id))
        : [...new Set([...ids, ...target])]
      : target;
    pick(add);
    return shown.filter((i) => !i.locked && add.includes(i.id));
  }
  function applyStudy(kind:StudyKind){
    const margin=doc.margin;
    const boxes=studyBoxes(kind,{x:margin,y:margin,w:doc.w-2*margin,h:doc.h-2*margin},gridTargets.length,doc.gap);
    if(boxes.some(b=>b.w<6||b.h<6+pt(doc.tagSize)*1.22)){tell('画板过小，请减小间距或增大画板。');return;}
    const placements=new Map(gridTargets.map((p,i)=>[p.id,{...boxes[i],tag:tagName(i,doc),size:doc.tagSize,font:doc.tagFont||p.font,stretch:false}]));
    patch({panels:doc.panels.map(p=>placements.has(p.id)?{...p,...placements.get(p.id)}:p)});
    pick(gridTargets.map(p=>p.id));
    paper.setView('fill');
  }
  function arrange(cmd: number) {
    if (!box || !selected.length) return;
    const target =
      selected.length === 1
        ? { x: doc.margin, y: doc.margin, w: doc.w - doc.margin * 2, h: doc.h - doc.margin * 2 }
        : box;
    const horizontal = cmd < 3 || cmd === 6,
      key = horizontal ? 'x' : 'y',
      size = horizontal ? 'w' : 'h';
    const sorted = selected.slice().sort((a, b) => a[key] - b[key]);
    const gap = (target[size] - sorted.reduce((n, p) => n + p[size], 0)) / (sorted.length - 1);
    let offset = target[key];
    const changed = new Map(
      sorted.map((p) => {
        const n = cmd >= 6 ? offset : target[key] + ((target[size] - p[size]) * (cmd % 3)) / 2;
        offset += p[size] + gap;
        return [p.id, { ...p, [key]: round(n) }];
      }),
    );
    patch({ panels: doc.panels.map((i) => changed.get(i.id) || i) });
  }
  function reTag() {
    const changed = new Map(
      gridTargets.map((p, i) => [
        p.id,
        { ...p, tag: tagName(i, doc), size: doc.tagSize, font: doc.tagFont || p.font },
      ]),
    );
    patch({ panels: doc.panels.map((p) => changed.get(p.id) || p) });
  }
  function sameSize(dimension: 'w' | 'h' | 'both') {
    const ref = activeImages[0];
    if (!ref) return;
    patch({
      panels: doc.panels.map((p) =>
        activeImages.includes(p)
          ? { ...p, w: dimension === 'h' ? p.w : ref.w, h: dimension === 'w' ? p.h : ref.h }
          : p,
      ),
    });
  }
  function autoLayout() {
    try {
      commit(grid(doc, gridTargets));
      pick(gridTargets.map((i) => i.id));
    } catch (e) {
      tell(String(e));
    }
  }
  function deleteSelection() {
    if(!first?.src||!part) { remove(); return; }
    const root=svgDoc(dataText(first.src));
    const before=parts(root);
    const keys=new Map(before.map((el,i)=>[el,keyOf(el,i)]));
    const node=before.find(el=>keys.get(el)===activeKey);
    if(!node)return;
    node.remove();
    // Re-index saved overrides by node identity after deleting an SVG primitive.
    const effects:NonNullable<Piece['effects']>={};
    parts(root).forEach((el,i)=>{
      const effect=first.effects?.[keys.get(el)!];
      if(effect)effects[keyOf(el,i)]=effect;
    });
    update(first.id,{src:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(root)), effects});
    setComponent({id:'',key:''});editPart('');pick([]);
    tell('已删除图内组件，可按 Ctrl+Z 撤销');
  }
  function remove() {
    if (!selected.length) return;
    patch({ panels: doc.panels.filter((i) => !selected.includes(i)) });
    pick([]);
  }
  function copy() {
    if (!selected.length) return;
    const group = uid();
    const copies = selected.map((i) => ({
      ...i,
      x: i.x + 3,
      y: i.y + 3,
      id: uid(),
      group: i.group ? group : undefined,
    }));
    patch({ panels: [...doc.panels, ...copies] });
    pick(copies.map((i) => i.id));
  }
  function group(link: boolean) {
    const id = link ? uid() : undefined;
    patch({ panels: doc.panels.map((i) => (selected.includes(i) ? { ...i, group: id } : i)) });
  }
  function layerMove(p: Piece, by: number) {
    const list = doc.panels.slice(),
      idx = list.indexOf(p);
    if (idx + by < 0 || idx + by >= list.length) return;
    list.splice(idx, 1);
    list.splice(idx + by, 0, p);
    patch({ panels: list });
  }
  function transform(ps: Piece[], from: Rect, to: Rect, original = doc, stretch=false) {
    const sx = to.w / Math.max(0.0001, from.w),
      sy = to.h / Math.max(0.0001, from.h);
    return {
      ...original,
      panels: original.panels.map((p) =>
        ps.includes(p)
          ? textRect({
              ...p,
              x: round(to.x + (p.x - from.x) * sx),
              y: round(to.y + (p.y - from.y) * sy),
              w: round(p.w * sx),
              h: round(p.h * sy),
              size: p.kind === 'text' ? Math.max(0.1, round(p.size * sy)) : p.size,
              textScaleX:p.kind==='text' && sx!==sy ? (p.textScaleX||1)*sx/sy:p.textScaleX,
              stretch:p.kind==='figure' && stretch && (sx!==1 || sy!==1) ? true : p.stretch,
            })
          : p,
      ),
    };
  }
  function replaceFiles() {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = '.svg,.png,.webp,.jpg,.jpeg';
    picker.multiple = activeImages.length > 1;
    picker.onchange = async () => {
      const files = Array.from(picker.files || []);
      if (files.length !== activeImages.length) {
        tell('请选择 ' + activeImages.length + ' 张图，按图层创建顺序逐一替换。');
        return;
      }
      setBusy(true);
      try {
        const replacements = new Map<string, Piece>();
        for (const [index, old] of activeImages.entries()) {
          const incoming = await toPanel(await readFigure(files[index]), doc);
          replacements.set(old.id, {
            ...old,
            spatial: undefined,
            effects: undefined,
            src: incoming.src,
            ratio: incoming.ratio,
            name: incoming.name,
          });
        }
        const current = editor.current;
        setComponent({id:'',key:''});
        commit({ ...current, panels: current.panels.map((i) => replacements.get(i.id) || i) }, current);
        tell('已保留原有位置、框尺寸和角标。');
      } catch (e) {
        tell(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    };
    picker.click();
  }
  async function mapsToBoard(configs: MapSpec[], replace?: string) {
    if (busy || !configs.length) return;
    setBusy(true);
    try {
      const added: Piece[] = [];
      for (const config of configs) {
        const source = spatial.layers.find((l) => l.id === config.layerId);
        if (!source) throw Error('未找到所选图层。');
        const svg = spatialSVG(source, config);
        added.push({
          ...piece('figure', { x: 0, y: 0, w: 0, h: 0 }, config.title),
          src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg),
          ratio: 480 / 310,
          spatial: config,
          size: doc.tagSize,
        });
      }
      if (replace) {
        const p = added[0];
        update(replace, { src: p.src, ratio: p.ratio, spatial: p.spatial, name: p.name });
      } else {
        const old = editor.current;
        const next = { ...old, panels: [...old.panels, ...added] };
        const available = next.panels.filter((p) => p.kind === 'figure' && !p.locked && !p.hidden);
        if (
          available.length !== added.length &&
          !window.confirm('置入地图后将按当前网格重排可见且未锁定的子图。继续吗？')
        )
          return;
        commit(grid(next, available), old);
        pick(added.map((p) => p.id));
      }
      switchTab('props');
      chooseTool('select');
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function add(input: Array<FigureSource | File>, fromResult = false) {
    if (busy || !input.length) return;
    setBusy(true);
    const added: Piece[] = [],
      failed: string[] = [];
    try {
      for (const file of input) {
        try {
          added.push(await toPanel(file instanceof File ? await readFigure(file) : file, editor.current));
        } catch (e) {
          failed.push(
            (file instanceof File ? file.name : file.title) +
              ' · ' +
              (e instanceof Error ? e.message : String(e)),
          );
        }
      }
      if (added.length) {
        const original = editor.current;
        if (fromResult && original.panels.length) {
          const id = uid();
          const base = added[0].name;
          let name = base;
          for (let n = 2; book.sheets.some((s) => s.doc.name === name); n++) name = base + ' ' + n;
          const next = { ...original, name, panels: added };
          chooseBoard([...book.sheets, { id, doc: next }], id);
          pick(added.map((i) => i.id));
          tell('已为分析结果新建图版，原图版保留在左下角的列表中。');
          return;
        }
        let next = { ...original, panels: [...original.panels, ...added] };
        if (added.length > 1) {
          try {
            next = grid(next, added);
          } catch (e) {
            failed.push(String(e));
          }
        } else if (original.panels.some((p) => p.kind === 'figure')) {
          const i = original.panels.filter((p) => p.kind === 'figure').length;
          added[0].x = round((i % 2) * original.w * 0.26 + original.margin);
          added[0].y = round((i % 3) * original.h * 0.075 + original.margin);
        }
        commit(next, original);
        pick(added.map((i) => i.id));
        switchTab('props');
        chooseTool('select');
      }
      if (failed.length) tell(failed[0]);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (queued && queued !== once.current) {
      once.current = queued;
      consume();
      void add([queued], !!queued.newBoard);
    }
  }, [queued]);
  function pos(e: React.PointerEvent): XY {
    const r = sheet.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * doc.w) / r.width, y: ((e.clientY - r.top) * doc.h) / r.height };
  }
  function start(e: React.PointerEvent<SVGSVGElement>) {
    if (busy || drag.current || e.button === 2) return;
    if(inlinePart){(document.activeElement as HTMLElement)?.blur();return;}
    const target = e.target as Element;
    const p = shown.find((i) => i.id === target.closest('[data-piece]')?.getAttribute('data-piece'));
    const handle = target.getAttribute('data-handle') as Action | null;
    const at = pos(e);
    let action: Action = 'marquee',
      ps = selected,
      shape: Piece | undefined;
    if (space || tool === 'hand' || e.button === 1) action = 'pan';
    else if (tool === 'text') {
      const obj = textRect(piece('text', { ...at, w: 20, h: 5 }, '添加文字'));
      patch({ panels: [...doc.panels, obj] });
      pick([obj.id]);
      switchTab('props');
      chooseTool('select');
      requestAnimationFrame(() => inline.current?.select());
      return;
    } else if (tool === 'box' || tool === 'arrow') {
      action = 'shape';
      shape = piece(tool, { ...at, w: 1, h: 1 }, tool === 'box' ? '矩形框' : '引线');
      pick([shape.id]);
    } else if (handle) {
      action = handle;
    } else if (p && !p.locked) {
      if (e.shiftKey || e.ctrlKey) {
        select([p], true);
        return;
      }
      if (!selected.includes(p)) ps = select([p]);
      if (tab !== 'layers') switchTab('props');
      action = 'move';
    } else if (!e.shiftKey) pick([]);
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      action,
      doc,
      pieces: ps,
      start: at,
      shape,
      shift: e.shiftKey,
      client: { x: e.clientX, y: e.clientY },
      scroll: { x: stage.current!.scrollLeft, y: stage.current!.scrollTop },
    };
  }
  function move(e: React.PointerEvent<SVGSVGElement>) {
    const at = pos(e);
    track(at);
    const d = drag.current;
    if (!d) return;
    if (d.action === 'pan') {
      stage.current!.scrollTo(d.scroll.x - e.clientX + d.client.x, d.scroll.y - e.clientY + d.client.y);
      return;
    }
    if (d.action === 'marquee') {
      preview(relative(d.start, at));
      return;
    }
    if (d.shape) {
      const b = relative(d.start, at);
      const shape = {
        ...d.shape,
        ...b,
        w: Math.max(0.05, b.w),
        h: Math.max(0.05, b.h),
        flip: at.y < d.start.y,
        reverse: at.x < d.start.x,
      };
      write({ ...d.doc, panels: [...d.doc.panels, shape] });
      return;
    }
    if (!d.pieces.length) return;
    const b = bounds(d.pieces);
    const dx = at.x - d.start.x,
      dy = at.y - d.start.y;
    const next = { ...b };
    if (d.action === 'move') {
      next.x += dx;
      next.y += dy;
      const aligned: { x?: number; y?: number } = {};
      if (snap && !e.altKey)
        for (const axis of ['x', 'y'] as const) {
          const size = axis === 'x' ? 'w' : 'h';
          const marks = [
            doc.margin,
            doc[size] / 2,
            doc[size] - doc.margin,
            ...d.doc.panels
              .filter((p) => !p.hidden && !d.pieces.includes(p))
              .flatMap((p) => [p[axis], p[axis] + p[size] / 2, p[axis] + p[size]]),
          ];
          let delta = 5 / px;
          for (const m of marks)
            for (const z of [0, 0.5, 1]) {
              const diff = m - next[axis] - b[size] * z;
              if (Math.abs(diff) < Math.abs(delta)) {
                delta = diff;
                aligned[axis] = m;
              }
            }
          if (aligned[axis] != null) next[axis] += delta;
        }
      guide(aligned);
    } else {
      if(d.action==='shape')return;
      Object.assign(next,resizedBox(b,d.action,dx,dy,0.5,e.shiftKey));
    }
    write(transform(d.pieces, b, next, d.doc, d.action.length===1));
  }
  function end(e: React.PointerEvent<SVGSVGElement>) {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.action === 'marquee') {
      const r = relative(d.start, pos(e));
      if (r.w * px > 2 || r.h * px > 2)
        select(
          shown.filter((p) => p.x + p.w >= r.x && p.x <= r.x + r.w && p.y + p.h >= r.y && p.y <= r.y + r.h),
          d.shift,
        );
    } else if (d.action !== 'pan') {
      if (d.doc !== doc && Math.hypot(e.clientX - d.client.x, e.clientY - d.client.y) > 1) commit(doc, d.doc);
      else {
        write(d.doc);
        if (d.action === 'move') {
          const at = pos(e);
          const hit = d.pieces
            .slice()
            .reverse()
            .find((p) => p.x <= at.x && p.x + p.w >= at.x && p.y <= at.y && p.y + p.h >= at.y);
          if (hit?.src && isSVG(hit.src)) {
            const r = fitted(hit);
            const root = svgDoc(styledSvg(dataText(hit.src), hit.effects));
            const result=hitPart(root,(at.x-r.x)/r.w,(at.y-r.y)/r.h,hit.stretch?r.w/r.h:undefined);
            setComponent({id:hit.id,...result});
            switchTab('props');
            requestAnimationFrame(() => {
              const pane = stage.current?.closest('.fig-studio')?.querySelector('.fig-side');
              if (pane) pane.scrollTop = 0;
            });
          }
        }
        if (d.action === 'move' && d.pieces.length > 1) {
          const at = pos(e);
          const hit = d.pieces
            .slice()
            .reverse()
            .find((p) => p.x <= at.x && p.x + p.w >= at.x && p.y <= at.y && p.y + p.h >= at.y);
          if (hit) select([hit]);
        }
      }
      if (d.shape) {
        chooseTool('select');
        switchTab('props');
      }
    }
    preview(null);
    guide({});
  }
  function cancel() {
    setComponent({id:'',key:''});editPart('');
    if (drag.current) write(drag.current.doc);
    drag.current = null;
    preview(null);
    guide({});
    chooseTool('select');
    pick([]);
  }
  function doExport(all = false) {
    if (busy) return;
    setBusy(true);
    exportFigures(
      all ? book.sheets.map((s) => (s.id === book.active ? doc : s.doc)) : [doc],
      format,
      dpi,
      setProgress,
    )
      .catch((e) => tell(e.message))
      .finally(() => {
        setBusy(false);
        setProgress('');
      });
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (editingOutsideCanvas(e,'.fig-studio'))
        return;
      const k = e.key.toLowerCase(),
        ctrl = e.ctrlKey || e.metaKey;
      if (k === 'escape') {
        cancel();
        return;
      }
      if (busy || drag.current) return;
      if (ctrl && k === 'z') history(!e.shiftKey);
      else if (ctrl && k === 'y') history(false);
      else if (ctrl && k === 'a') select(shown);
      else if (ctrl && k === 'd') copy();
      else if (ctrl && k === 'g') group(!e.shiftKey);
      else if (ctrl && k === '0') paper.setView('fit');
      else if ((k === 'delete' || k === 'backspace') && !ctrl && !e.repeat && selected.length) deleteSelection();
      else if (k === ' ') hold(true);
      else if (k.startsWith('arrow') && box) {
        const n = e.shiftKey ? 1 : 0.1;
        commit(
          transform(selected, box, {
            ...box,
            x: box.x + (k === 'arrowleft' ? -n : k === 'arrowright' ? n : 0),
            y: box.y + (k === 'arrowup' ? -n : k === 'arrowdown' ? n : 0),
          }),
        );
      } else if (!ctrl && ['v', 'h', 't', 'r', 'a'].includes(k))
        chooseTool(tools[['v', 'h', 't', 'r', 'a'].indexOf(k)][0]);
      else return;
      e.preventDefault();
    };
    const release = () => hold(false);
    const paste = (e: ClipboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input,textarea')) return;
      const list = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
      if (list.length) {
        e.preventDefault();
        void add(list);
      }
    };
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', release);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', release);
      window.removeEventListener('paste', paste);
    };
  });

  const importFiles = () => input.current?.click();
  const btn = (
    title: string,
    Icon: typeof MousePointer2,
    callback: () => void,
    disabled = false,
    active = false,
  ) => (
    <button
      key={title}
      title={title}
      aria-label={title}
      className={active ? 'on' : ''}
      disabled={disabled}
      onClick={callback}
    >
      <Icon size={15} />
    </button>
  );
  const axis = (n: number) => Array.from({ length: Math.floor(n / 5) + 1 }, (_, i) => i * 5);
  const panelName =
    first?.kind === 'figure'
      ? '图件'
      : first?.kind === 'text'
        ? '文字'
        : first?.kind === 'box'
          ? '矩形框'
          : '引线';
  return (
    <div
      className="fig-studio"
      onDragOver={(e) => {
        e.stopPropagation();
        e.preventDefault();
        hover(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hover(false);
      }}
      onDrop={(e) => {
        e.stopPropagation();
        e.preventDefault();
        hover(false);
        void add([...e.dataTransfer.files]);
      }}
    >
      <input
        hidden
        ref={input}
        type="file"
        multiple
        accept=".png,.svg,.jpeg,.jpg,.webp"
        onChange={(e) => {
          void add([...(e.target.files || [])]);
          e.target.value = '';
        }}
      />
      <header className="fig-top">
        <button onClick={back} disabled={busy} title="返回制图室">
          <ArrowLeft size={14} />
          制图室
        </button>
        <strong>
          <LayoutGrid size={15} />
          分析图排版
        </strong>
        <input
          className="fig-title"
          aria-label="图版名称"
          value={doc.name}
          onChange={(e) => patch({ name: e.target.value })}
        />
        <div className="fig-row">
          {btn('撤销 Ctrl+Z', Undo2, () => history(), !undo.current.length)}
          {btn('重做 Ctrl+Y', Redo2, () => history(false), !redo.current.length)}
        </div>
        <div className="fig-spacer" />
        <BlenderShelf target="figures"/>
        <button onClick={importFiles} disabled={busy}>
          <ImagePlus size={14} />
          置入图件
        </button>
        <button onClick={() => switchTab('geo')} className={tab === 'geo' ? 'on' : ''}>
          <MapIcon size={14} />
          空间分布图
        </button>
        <button onClick={() => switchTab('sources')} className={tab === 'sources' ? 'on' : ''}>
          <Images size={14} />
          分析结果 {sources.length || ''}
        </button>
        <select
          aria-label="导出格式"
          value={format}
          onChange={(e) => setFormat(e.target.value as typeof format)}
        >
          <option value="svg">SVG</option>
          <option value="png">PNG</option>
          <option value="tif">TIFF</option>
          <option value="pdf">PDF</option>
        </select>
        {format !== 'svg' && (
          <select aria-label="导出分辨率" value={dpi} onChange={(e) => setDpi(+e.target.value)}>
            <option value={300}>300 DPI</option>
            <option value={600}>600 DPI</option>
          </select>
        )}
        <button className="primary" disabled={busy || !shown.length} onClick={() => doExport()}>
          <FileDown size={14} />
          {busy ? progress || '处理中' : '导出图版'}
        </button>
        {book.sheets.length > 1 && (
          <button
            onClick={() => doExport(true)}
            disabled={busy}
            title={format === 'pdf' ? '多页 PDF' : '按图版顺序导出 ZIP'}
          >
            导出全部
          </button>
        )}
      </header>
      <div className="fig-controls">
        <select
          aria-label="画板预设"
          value={presets.findIndex(([, w, h]) => doc.w === w && doc.h === h)}
          onChange={(e) => {
            const p = presets[+e.target.value];
            if (!p)return;
            const journal=JOURNAL_THEME_PRESETS.find(t=>t.width===p[1]&&t.height===p[2]);
            if(!journal){patch({w:p[1],h:p[2]});paper.setView('fill');return;}
            const ratio=Math.min(p[1]/doc.w,p[2]/doc.h);
            const resized=transform(doc.panels,{x:0,y:0,w:doc.w,h:doc.h},{x:(p[1]-doc.w*ratio)/2,y:(p[2]-doc.h*ratio)/2,w:doc.w*ratio,h:doc.h*ratio});
            patch({w:p[1],h:p[2],tagFont:'Arial',tagSize:journal.size,panels:resized.panels.map(item=>item.kind==='figure'?{...item,font:'Arial',size:journal.size}:item)});
            setDpi(journal.dpi);
            paper.setView('fill');
            tell(journal.journal+' · 已调整画板和角标，图内字体请按原图核对');

          }}
        >
          <option value="-1" disabled>
            自定义画板
          </option>
          {presets.map(([label, w, h], i) => (
            <option key={i} value={i}>
              {label} · {w} × {h}
            </option>
          ))}
        </select>
        <span>对齐</span>
        <div className="fig-row">
          {aligns.slice(0, 6).map(([t, I], i) => btn(t, I, () => arrange(i), !box))}
        </div>
        <span>分布</span>
        <div className="fig-row">
          {aligns.slice(6).map(([t, I], i) => btn(t, I, () => arrange(i + 6), selected.length < 3))}
        </div>
        <div className="fig-row">
          {btn('编组 Ctrl+G', Group, () => group(true), selected.length < 2)}
          {btn('取消编组 Ctrl+Shift+G', Ungroup, () => group(false), !selected.some((i) => i.group))}
          {btn('原位复制并偏移 Ctrl+D', Copy, copy, !box)}
          {btn(part?'删除图内组件 Delete':'删除所选图件 Delete', Trash2, deleteSelection, !box)}
        </div>
        {activeImages.length > 0 && (
          <button disabled={busy} onClick={replaceFiles} title="按图件顺序替换并保留版式">
            {activeImages.length > 1 ? '批量替换' : '替换图件'}
          </button>
        )}
        <div className="fig-spacer" />
        <button
          onClick={() => toggleSnap(!snap)}
          className={snap ? 'on' : ''}
          title="拖动时对齐页边距、中心与其他对象。按 Alt 临时关闭"
        >
          <Magnet size={13} />
          智能参考线
        </button>
      </div>
      <main>
        <nav>
          {tools.map(([k, name, I]) => btn(name, I, () => chooseTool(k), false, tool === k))}
          {btn('从本地置入图件', ImagePlus, importFiles, busy)}
          <div className="fig-spacer" />
          {btn('放大', ZoomIn, () => zoom(scale * 1.25))}
          {btn('缩小', ZoomOut, () => zoom(scale / 1.25))}
          {btn('适合画板 Ctrl+0', Maximize2, () => paper.setView('fit'))}
        </nav>
        <div className="fig-viewport" data-paper-view={paper.view}>
          <div className="fig-mm">mm</div>
          <div className="fig-axis top">
            {axis(doc.w).map((n) => (
              <span key={n} style={{ left: n * px }}>
                {n % (px < 3 ? 20 : 10) === 0 ? n : ''}
              </span>
            ))}
          </div>
          <div className="fig-axis left">
            {axis(doc.h).map((n) => (
              <span key={n} style={{ top: n * px }}>
                {n % (px < 3 ? 20 : 10) === 0 ? n : ''}
              </span>
            ))}
          </div>
          <div className="fig-paste" ref={stage}>
            <div className="fig-paper" style={{ width: paper.width, height: paper.height }}>
              <svg
                ref={sheet}
                className="fig-board"
                width="100%"
                height="100%"
                viewBox={'0 0 ' + doc.w + ' ' + doc.h}
                style={{
                  cursor:
                    space || tool === 'hand'
                      ? 'grab'
                      : tool === 'select'
                        ? 'default'
                        : tool === 'text'
                          ? 'text'
                          : 'crosshair',
                }}
                onDoubleClick={()=>{
                  if(!first)return;
                  switchTab('props');
                  if(textPart&&mark)editPart(activeKey);
                  else requestAnimationFrame(()=>inline.current?.select());
                }}
                onPointerDown={start}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={cancel}
                onPointerLeave={() => track(null)}
              >
                <rect width={doc.w} height={doc.h} fill="white" />
                <rect
                  x={doc.margin}
                  y={doc.margin}
                  width={Math.max(0, doc.w - 2 * doc.margin)}
                  height={Math.max(0, doc.h - 2 * doc.margin)}
                  fill="none"
                  stroke="#93bcd4"
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray="4 4"
                  opacity=".75"
                  pointerEvents="none"
                />
                {shown.map((p) => (
                  <g
                    key={p.id}
                    data-piece={p.id}
                    style={{
                      pointerEvents: p.locked ? 'none' : 'auto',
                      cursor: tool === 'select' && !space ? 'move' : 'inherit',
                    }}

                  >
                    <g opacity={(p.appearance?.opacity ?? 100) / 100}>
                      <ArtworkPiece p={p} />
                    </g>
                    {p.kind !== 'box' && p.kind !== 'arrow' && (
                      <rect x={p.x} y={p.y} width={p.w} height={p.h} fill="transparent" />
                    )}
                    {p.kind === 'arrow' && (
                      <path
                        d={arrowPath(p)}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={Math.max(pt(p.size), 6 / px)}
                      />
                    )}
                    {selected.includes(p) && (
                      <rect
                        x={p.x}
                        y={p.y}
                        width={p.w}
                        height={p.h}
                        fill="none"
                        vectorEffect="non-scaling-stroke"
                        stroke="#0284db"
                      />
                    )}
                  </g>
                ))}
                {overlay && (
                  <rect
                    x={overlay.x}
                    y={overlay.y}
                    width={overlay.w}
                    height={overlay.h}
                    fill="#0284db19"
                    vectorEffect="non-scaling-stroke"
                    stroke="#0284db"
                    strokeDasharray="4 3"
                  />
                )}
                {guides.x != null && (
                  <line
                    x1={guides.x}
                    x2={guides.x}
                    y1={0}
                    y2={doc.h}
                    stroke="#e03baf"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {guides.y != null && (
                  <line
                    y1={guides.y}
                    y2={guides.y}
                    x1={0}
                    x2={doc.w}
                    stroke="#e03baf"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {box && tool === 'select' && (
                  <>
                    <rect
                      x={box.x}
                      y={box.y}
                      width={box.w}
                      height={box.h}
                      stroke="#0284db"
                      vectorEffect="non-scaling-stroke"
                      fill="none"
                      pointerEvents="none"
                    />
                    {mark && !drag.current && (
                      <rect className="figure-part-outline" x={mark.x-2/px} y={mark.y-2/px} width={mark.w+4/px} height={mark.h+4/px}
                       stroke="#087dcc" strokeWidth={1.25} strokeDasharray="4 2" fill="#1b9fff14" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
                    )}
                    {handles.map((c) => (
                      <rect
                        key={c}
                        data-handle={c}
                        x={box.x + (c.includes('e') ? box.w : c.includes('w')?0:box.w/2) - 4 / px}
                        y={box.y + (c.includes('s') ? box.h : c.includes('n')?0:box.h/2) - 4 / px}
                        width={8 / px}
                        height={8 / px}
                        fill="white"
                        stroke="#0284db"
                        vectorEffect="non-scaling-stroke"
                        style={{ cursor: c + '-resize' }}
                      ><title>{handleHint(c)}</title></rect>
                    ))}
                  </>
                )}
              </svg>
              {inlinePart&&inlinePart===activeKey&&textPart&&part&&mark&&(
                <input aria-label="图内原位改字" className="fig-inline-label" autoFocus defaultValue={part.textContent||''}
                  style={{left:Math.max(0,Math.min(paper.width-Math.max(140,mark.w*px+18),mark.x*px-3)),top:Math.max(0,mark.y*px-4),width:Math.max(140,mark.w*px+18),fontSize:Math.max(12,Math.min(36,mark.h*px*0.83))}}
                  onFocus={e=>e.target.select()}
                  onBlur={e=>{if(!e.currentTarget.dataset.cancel)setPartText(e.target.value);editPart('')}}
                  onKeyDown={e=>{
                    if(e.nativeEvent.isComposing)return;
                    if(e.key==='Escape'){e.currentTarget.dataset.cancel='yes';editPart('')}
                    if(e.key==='Enter')e.currentTarget.blur()
                  }}/>
              )}
              {!doc.panels.length && tool === 'select' && (
                <div className="fig-empty">
                  <FileImage size={32} strokeWidth={1.4} />
                  <b>将分析图拖到画板</b>
                  <span>支持多选或粘贴，SVG 可保留矢量图形</span>
                  <div>
                    <button onClick={importFiles}>从本地置入</button>
                    <button onClick={() => switchTab('sources')}>选择分析结果</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        <aside>
          <div className="fig-tabs">
            <button className={tab === 'props' ? 'on' : ''} onClick={() => switchTab('props')}>
              <SlidersHorizontal size={13} />
              属性
            </button>
            <button className={tab === 'layers' ? 'on' : ''} onClick={() => switchTab('layers')}>
              <Layers size={13} />
              图层
            </button>
            <button className={tab === 'geo' ? 'on' : ''} onClick={() => switchTab('geo')}>
              <MapIcon size={13} />
              地图
            </button>
            <button className={tab === 'sources' ? 'on' : ''} onClick={() => switchTab('sources')}>
              <Images size={13} />
              图源
            </button>
          </div>
          <div className="fig-side" key={tab}>
            {tab === 'geo' && (
              <SpatialFigurePanel
                key={first?.id || 'new'}
                {...spatial}
                editing={first?.spatial ? first : null}
                insert={mapsToBoard}
                busy={busy}
              />
            )}
            {tab === 'props' && (
              <>
                {first?.kind==='figure' && <label className="fig-check">
                  <input type="checkbox" checked={!!first.stretch} onChange={e=>update(first.id,{stretch:e.target.checked})}/>拉伸图件以填满图框
                </label>}
                {first?.stretch && <small>非等比拉伸会改变图形比例，地图请核对比例尺。</small>}
                {first?.kind === 'figure' && first.src && (!first.spatial || !first.spatial.field) && (
                  <FigureMapExtras
                    key={'extras-' + first.id}
                    item={first}
                    apply={(src, key) => {
                      update(first.id, { src });
                      setComponent({ id: first.id, key });
                    }}
                  />
                )}
                {first && artParts.length > 0 && (
                  <section>
                    <select
                      aria-label="图内组件"
                      value={part ? activeKey : ''}
                      onChange={(e) => setComponent({ id: first.id, key: e.target.value })}
                    >
                      <option value="">整幅图 · 点击图内元素编辑</option>
                      {artParts.map((el, i) => {
                        const k = keyOf(el, i);
                        if (
                          (i > 180 && !el.hasAttribute('data-art') && k !== activeKey && !isTextPart(el))
                        )
                          return null;
                        return (
                          <option key={k} value={k}>
                            {partName(k)}
                            {k.includes('-') ? ' ' + (i + 1) + ' ' + (el.textContent || '').slice(0, 16) : ''}
                          </option>
                        );
                      })}
                    </select>
                    {groupPart&&<button className="fig-action" onClick={()=>setComponent({id:first.id,key:groupPart})}>编辑整组 · {partName(groupPart)}</button>}
                    {component.detail&&activeKey&&<button className="fig-action" onClick={()=>setComponent({id:first.id,key:component.detail!})}>单独编辑 · {partName(component.detail)}</button>}
                    {!part&&<small>单击图中文字、线条或色块即可编辑，双击文字原位修改。</small>}
                    {part && (
                      <ElementFormat
                        key={activeKey}
                        title={partName(activeKey)}
                        text={hasSvgText}
                        leading={activeKey === 'legend'}
                        line={
                          !['title', 'note'].includes(activeKey) &&
                          !isTextPart(part) &&
                          part.localName !== 'image'
                        }
                        fill={
                          activeKey === 'north' ||
                          (activeKey.includes('-') && !hasSvgText && !['image','line','polyline'].includes(part.localName))
                        }
                        position={activeKey !== 'geom'}
                        zoom={['legend', 'north'].includes(activeKey)}
                        value={first.effects?.[activeKey] || {}}
                        defaults={readPart(part)}
                        set={(v) => update(first.id, { effects: { ...first.effects, [activeKey]: v } })}
                      >
                        {textPart&& <input aria-label="所选组件文字" value={part.textContent||''} onChange={e=>setPartText(e.target.value)}/>}
                      </ElementFormat>
                    )}
                    {first.spatial && (
                      <button className="fig-action" onClick={() => switchTab('geo')}>
                        编辑空间分布图
                      </button>
                    )}
                  </section>
                )}
                {first && (
                  <section>
                    <ElementFormat
                      key={first.id}
                      title={first.kind === 'text' ? '文字排印' : first.kind === 'figure' ? '图框' : '线条'}
                      text={first.kind === 'text'}
                      line={first.kind !== 'text'}
                      unit="pt"
                      defaults={
                        first.kind === 'text' ? { size: 10 } : { weight: first.kind === 'figure' ? 0 : 1 }
                      }
                      value={{
                        ...first.appearance,
                        ...(first.kind === 'text'
                          ? { font: first.font, size: first.size, ink: first.color, bold: first.bold }
                          : first.kind === 'figure'
                            ? {}
                            : { weight: first.size, line: first.color }),
                      }}
                      set={(v) =>
                        update(first.id, {
                          appearance: v,
                          ...(first.kind === 'text'
                            ? {
                                font: v.font || fonts[0],
                                size: v.size || 10,
                                bold: v.bold,
                                color: v.ink || '#000000',
                              }
                            : first.kind === 'figure'
                              ? {}
                              : { size: v.weight ?? 1, color: v.line || '#000000' }),
                        })
                      }
                    />
                  </section>
                )}
                <section>
                  <b>
                    <LayoutGrid size={13} />
                    子图排列{' '}
                    <small>
                      {activeImages.length > 1
                        ? '选中 ' + activeImages.length + ' 张'
                        : '全部 ' + images.length + ' 张'}
                    </small>
                  </b>
                  <details className="fig-study"><summary>研究区构图</summary><StudyLayouts count={gridTargets.length} apply={applyStudy}/></details>
                  <select
                    aria-label="子图版式"
                    value={doc.layout || 'grid'}
                    onChange={(e) => patch({ layout: e.target.value as Artboard['layout'] })}
                  >
                    <option value="grid">等宽网格</option>
                    <option value="left">左侧主图 · 右侧小图</option>
                    <option value="right">右侧主图 · 左侧小图</option>
                    <option value="top">上方主图 · 下方小图</option>
                    <option value="bottom">下方主图 · 上方小图</option>
                  </select>
                  {doc.layout && doc.layout !== 'grid' && (
                    <>
                      <label>
                        主图占比
                        <input
                          type="range"
                          aria-label="主图占比"
                          value={doc.leadRatio ?? 55}
                          min={30}
                          max={75}
                          onChange={(e) => patch({ leadRatio: +e.target.value })}
                        />
                        {doc.leadRatio ?? 55}%
                      </label>
                      <small>首图为主图，左右版式每列最多放三幅小图。</small>
                    </>
                  )}
                  <div className="fig-duo">
                    <label>
                      列数
                      <NumberBox
                        name="排版列数"
                        min={1}
                        max={12}
                        value={doc.cols}
                        set={(n) => patch({ cols: Math.round(n) })}
                      />
                    </label>
                    <label>
                      间距
                      <NumberBox
                        name="子图间距"
                        min={0}
                        max={50}
                        value={doc.gap}
                        set={(n) => patch({ gap: n })}
                      />
                    </label>
                    <label>
                      页边距
                      <NumberBox
                        name="页边距"
                        min={0}
                        max={Math.min(doc.w, doc.h) / 2 - 3}
                        value={doc.margin}
                        set={(n) => patch({ margin: n })}
                      />
                    </label>
                    <label>
                      角标 pt
                      <NumberBox
                        name="角标字号"
                        min={0.1}
                        max={1024}
                        value={doc.tagSize}
                        set={(n) => patch({ tagSize: n })}
                      />
                    </label>
                  </div>
                  <label className="fig-check">
                    <input
                      type="checkbox"
                      checked={numbered}
                      onChange={(e) => patch({ numbered: e.target.checked })}
                    />
                    自动编号　{[0, 1, 2].map((n) => tagName(n, doc)).join('　')}
                  </label>
                  <details className="fig-details">
                    <summary>编号样式与起始序号</summary>
                    <div>
                      <div className="fig-duo">
                        <select
                          aria-label="编号样式"
                          value={doc.tagStyle || 'lower'}
                          onChange={(e) => patch({ tagStyle: e.target.value as Artboard['tagStyle'] })}
                        >
                          <option value="lower">(a) (b) (c)</option>
                          <option value="upper">(A) (B) (C)</option>
                          <option value="number">(1) (2) (3)</option>
                          <option value="plain">a　b　c</option>
                        </select>
                        <label>
                          从
                          <NumberBox
                            name="编号起点"
                            min={1}
                            max={999}
                            value={doc.tagStart ?? 1}
                            set={(n) => patch({ tagStart: Math.round(n) })}
                          />
                          起
                        </label>
                      </div>
                      <select
                        aria-label="编号字体"
                        value={doc.tagFont || ''}
                        onChange={(e) => patch({ tagFont: e.target.value })}
                      >
                        <option value="">保留各图字体</option>
                        {fonts.map((font) => (
                          <option key={font} value={font}>{fontLabel(font)}</option>
                        ))}
                      </select>
                      <button disabled={!gridTargets.length} onClick={reTag}>
                        {numbered ? '仅更新编号' : '仅清除编号'}
                      </button>
                    </div>
                  </details>
                  <button className="fig-action" disabled={!gridTargets.length} onClick={autoLayout}>
                    {doc.layout && doc.layout !== 'grid' ? '应用主图版式' : '应用网格排版'}
                  </button>
                </section>
                {box && (
                  <section>
                    <b>
                      {first ? panelName : '已选 ' + selected.length + ' 个对象'}
                      <small>位置与尺寸 · mm</small>
                    </b>
                    {first && (
                      <textarea
                        rows={first.kind === 'text' ? 3 : 1}
                        ref={inline}
                        aria-label="对象名称或文字"
                        maxLength={800}
                        value={first.name}
                        onChange={(e) => update(first.id, { name: e.target.value })}
                      />
                    )}
                    <div className="fig-duo">
                      {(['x', 'y', 'w', 'h'] as const).map((k, i) => (
                        <label key={k}>
                          {['X', 'Y', '宽', '高'][i]}
                          <NumberBox
                            name={'对象' + k}
                            value={box[k]}
                            min={i < 2 ? -999 : 0.1}
                            set={(n) => {
                              const b = { ...box, [k]: n };
                              if (first?.kind === 'text' && i === 2) b.h = (box.h * n) / box.w;
                              commit(transform(selected, box, b));
                            }}
                          />
                        </label>
                      ))}
                    </div>
                    {activeImages.length > 1 && (
                      <>
                        <div className="fig-selectors">
                          <button onClick={() => sameSize('w')}>等宽</button>
                          <button onClick={() => sameSize('h')}>等高</button>
                          <button onClick={() => sameSize('both')}>统一尺寸</button>
                        </div>
                        <small>以「{activeImages[0].name}」的图框为准，保持各图原始比例。</small>
                      </>
                    )}
                    {first?.kind === 'figure' && (
                      <label>
                        角标
                        <input
                          aria-label="子图角标"
                          maxLength={24}
                          value={first.tag || ''}
                          placeholder="留空隐藏"
                          onChange={(e) => update(first.id, { tag: e.target.value })}
                        />
                      </label>
                    )}
                    {first?.kind === 'figure' && (
                      <>
                        <div className="fig-duo">
                          <label>
                            角标 pt
                            <NumberBox
                              name="对象字号或线宽"
                              value={first.size}
                              min={0.1}
                              max={1024}
                              set={(n) => update(first.id, { size: n })}
                            />
                          </label>
                          <label>
                            颜色
                            <input
                              type="color"
                              value={first.color}
                              onChange={(e) => update(first.id, { color: e.target.value })}
                            />
                          </label>
                        </div>
                        <select
                          aria-label="字体"
                          value={first.font}
                          onChange={(e) => update(first.id, { font: e.target.value })}
                        >
                          {fonts.map((f) => (
                            <option key={f} value={f}>{fontLabel(f)}</option>
                          ))}
                        </select>
                        <small>拖动边中点可单向拉伸，按住 Shift 拖角等比缩放。</small>
                      </>
                    )}
                  </section>
                )}
                {first?.src && isSVG(first.src) && (
                  <SvgLetters
                    key={'letters-' + first.id}
                    src={first.src}
                    onUpdate={(src) => update(first.id, { src })}
                  />
                )}
                <section>
                  <b>
                    画板 <small>mm</small>
                  </b>
                  <div className="fig-duo">
                    <label>
                      宽<NumberBox name="画板宽" value={doc.w} min={30} max={600} set={(w) => patch({ w })} />
                    </label>
                    <label>
                      高<NumberBox name="画板高" value={doc.h} min={30} max={600} set={(h) => patch({ h })} />
                    </label>
                  </div>
                  <small>更改纸张尺寸后，可重新应用网格排版。参考线不会导出。</small>
                </section>
                <section>
                  <b>
                    <BookOpen size={13} />
                    操作提示
                  </b>
                  <small>
                    框选或按 Shift 多选，拖角点调整尺寸。方向键微移 0.1 mm，按住 Shift 移动 1
                    mm。单选时对齐页边距。
                  </small>
                  <small>SVG 可保留矢量内容，位图按原分辨率置入。PDF 使用整页图像。</small>
                </section>
              </>
            )}
            {tab === 'layers' && (
              <section>
                <b>
                  图层 <small>上方对象优先显示</small>
                </b>
                {!doc.panels.length && <small>置入图件或添加文字后，图层会出现在这里。</small>}
                {doc.panels
                  .slice()
                  .reverse()
                  .map((p, i) => (
                    <div key={p.id} className={'fig-layer ' + (selected.includes(p) ? 'selected' : '')}>
                      {btn(p.hidden ? '显示' : '隐藏', p.hidden ? EyeOff : Eye, () =>
                        update(p.id, { hidden: !p.hidden }),
                      )}
                      {btn(p.locked ? '解锁' : '锁定', p.locked ? Lock : Unlock, () =>
                        update(p.id, { locked: !p.locked }),
                      )}
                      <button
                        className="fig-layer-name"
                        onClick={(e) => select([p], e.shiftKey)}
                        title={p.name}
                        disabled={p.locked || p.hidden}
                      >
                        {p.group ? '▣ ' : ''}
                        {p.name || '未命名'}
                      </button>
                      {btn('上移', ChevronUp, () => layerMove(p, 1), !i || p.locked)}
                      {btn(
                        '下移',
                        ChevronDown,
                        () => layerMove(p, -1),
                        i === doc.panels.length - 1 || p.locked,
                      )}
                    </div>
                  ))}
              </section>
            )}
            {tab === 'sources' && (
              <>
                <section>
                  <b>
                    本次分析 <small>{sources.length} 张</small>
                  </b>
                  {!sources.length ? (
                    <small>
                      尚未收到图件。可从模型结果窗口点击「加入排版」，或在制图室的「导出与模板」中加入地图。
                    </small>
                  ) : (
                    <button className="fig-action" onClick={() => add(sources)} disabled={busy}>
                      全部置入画板
                    </button>
                  )}
                  {sources.map((s, i) => (
                    <button key={i} className="fig-source" disabled={busy} onClick={() => add([s])}>
                      {s.dataUrl.startsWith('data:image/') ? (
                        <img src={s.dataUrl} alt="" />
                      ) : (
                        <FileImage size={28} />
                      )}
                      <span>{s.title}</span>
                      <Plus size={14} />
                    </button>
                  ))}
                </section>
                <section>
                  <button onClick={importFiles} disabled={busy}>
                    <ImagePlus size={14} />
                    置入本地图件
                  </button>
                  <small>SVG · PNG · JPEG · WebP</small>
                </section>
              </>
            )}
          </div>
        </aside>
      </main>
      <footer>
        <div className="fig-pages">
          <select
            aria-label="切换图版"
            disabled={busy}
            value={book.active}
            onChange={(e) => chooseBoard(book.sheets, e.target.value)}
          >
            {book.sheets.map((s, i) => (
              <option key={s.id} value={s.id}>
                {i + 1} / {book.sheets.length}　{s.doc.name || '未命名'}
              </option>
            ))}
          </select>
          {btn('新建图版', Plus, () => makeBoard(false), busy)}
          {btn('复制图版', Copy, () => makeBoard(true), busy)}
          {btn('删除当前图版', Trash2, deleteBoard, busy || book.sheets.length === 1)}
        </div>
        <PaperViewButtons paper={paper} />
        <span>{Math.round(scale * 100)}%</span>
        <span>
          {doc.w} × {doc.h} mm
        </span>
        <span>
          {selected.length ? '选中 ' + selected.length + ' 个对象' : '共 ' + doc.panels.length + ' 个对象'}
        </span>
        <span>{cursor ? round(cursor.x) + ' , ' + round(cursor.y) + ' mm' : ''}</span>
        <div className="fig-spacer" />
        <span>
          {format === 'svg'
            ? '可编辑 SVG'
            : Math.round((doc.w * dpi) / 25.4) + ' × ' + Math.round((doc.h * dpi) / 25.4) + ' px'}
        </span>
      </footer>
      {dragOver && <div className="fig-drop">松开以置入图件</div>}
      {msg && (
        <div role="status" className="fig-msg">
          {msg}
        </div>
      )}
    </div>
  );
}
