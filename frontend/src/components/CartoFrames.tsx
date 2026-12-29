import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Map as MapView } from 'maplibre-gl';
import { Frame, Plus, RotateCcw, Trash2, Link2 } from 'lucide-react';
import type { GeoLayer } from '../types';
import {
  type FramePlan,
  type FrameSpec,
  type FrameBox,
  type PaperSize,
  type Viewpoint,
  type CameraLock,
  denominator,
  zoomAtScale,
  onPaper,
  pageBox,
  mainId,
  minFrame,
  rectStyle,
  roundMm,
  viewpoint,
} from './cartoFrame';
import './cartoFrames.css';

import { handles as frameHandles, handleHint, resizedBox, type Handle } from './resizeBounds';
type DragType = 'move' | Handle | 'new';
export function useLayoutFrames(
  paper: PaperSize,
  sheet: React.RefObject<HTMLDivElement>,
  mainBox: React.RefObject<HTMLDivElement>,
  primary: React.RefObject<MapView>,
  plan: FramePlan,
  setPlan: React.Dispatch<React.SetStateAction<FramePlan>>,
  single: boolean,
  live: Viewpoint,
  activated: boolean,
  setActive: (value: boolean) => void,
  select: () => void,
  toast: (msg: string) => void,
) {
  const [chosen, setChosen] = useState(mainId);
  const [drawing, setDrawing] = useState(false);
  const [preview, setPreview] = useState<FrameBox | null>(null);
  const [auto, setAuto] = useState<FrameBox>({ x: 0, y: 0, w: 100, h: 80 });
  const maps = useRef(new Map<string, MapView>());
  const frame = plan.frames.find((f) => single && f.id === chosen) || plan.frames[0];
  const main = plan.frames[0];
  const currentView = frame.view || live;
  const getMap = React.useCallback(
    (id: string) => (id === mainId ? primary.current : maps.current.get(id)),
    [primary],
  );
  const viewOf = (id: string) => plan.frames.find((f) => f.id === id)?.view || live;
  const box = onPaper(frame.box || auto, paper);
  const scaleLock = frame.lock === 'scale' || frame.lock === 'both' || frame.lock === 'extent';
  useEffect(() => {
    if (!single || !plan.frames.some((f) => f.lock === 'extent')) return;
    const stops: (() => void)[] = [];
    const ready = requestAnimationFrame(() => {
      for (const f of plan.frames) {
        const map = getMap(f.id),
          spans = f.spans;
        if (!map || f.lock !== 'extent' || !spans) continue;
        function fit() {
          if (!map || !spans) return;
          const { clientWidth: w, clientHeight: h } = map.getContainer();
          if (!w || !h) return;
          const zoom = Math.max(
            map.getMinZoom(),
            Math.min(map.getMaxZoom(), Math.log2(Math.min(w / spans[0], h / spans[1]))),
          );
          if (Math.abs(zoom - map.getZoom()) > 1e-7) map.jumpTo({ zoom });
        }
        map.on('resize', fit);
        stops.push(() => {
          map.off('resize', fit);
        });
        fit();
      }
    });
    return () => {
      cancelAnimationFrame(ready);
      stops.forEach((stop) => stop());
    };
  }, [plan.frames, single, getMap]);
  function pick(id: string, activate = false) {
    setChosen(id);
    setDrawing(false);
    select();
    setActive(activate);
  }
  useLayoutEffect(() => {
    const el = mainBox.current?.parentElement,
      p = sheet.current;
    if (!el || !p || main.box) return;
    const measure = () => {
      const val = pageBox(el, p, paper);
      setAuto((old) => (JSON.stringify(old) === JSON.stringify(val) ? old : val));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(p);
    return () => observer.disconnect();
  }, [main.box, paper, sheet, mainBox, single]);
  useEffect(() => {
    if (!single) {
      setChosen(mainId);
      setDrawing(false);
    }
    if (activated) setDrawing(false);
  }, [single, activated]);
  useEffect(() => {
    if (!drawing) return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawing(false);
        setPreview(null);
      }
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [drawing]);

  function update(patch: Partial<FrameSpec>, id = frame.id) {
    setPlan((old) => ({ ...old, frames: old.frames.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  }
  function remove() {
    if (frame.id === mainId) return;
    const id = frame.id;
    setPlan((old) => ({
      frames: old.frames
        .filter((f) => f.id !== id)
        .map((f) => (f.extentOf === id ? { ...f, extentOf: undefined } : f)),
      scaleId: old.scaleId === id ? mainId : old.scaleId,
      legendId: old.legendId === id ? mainId : old.legendId,
    }));
    pick(mainId);
  }
  function switchLock(lock: CameraLock) {
    const map = getMap(frame.id);
    if (!map) return;
    map.stop();
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const z = 2 ** map.getZoom();
    update({ lock, spans: lock === 'extent' ? [w / z, h / z] : undefined });
  }
  function saveView(id: string, map: MapView) {
    const view = viewpoint(map);
    setPlan((old) => {
      const before = old.frames.find((f) => f.id === id)?.view;
      if (
        !before ||
        (Math.abs(view.zoom - before.zoom) < 1e-8 &&
          Math.abs(view.center[0] - before.center[0]) < 1e-8 &&
          Math.abs(view.center[1] - before.center[1]) < 1e-8)
      )
        return old;
      return { ...old, frames: old.frames.map((f) => (f.id === id ? { ...f, view } : f)) };
    });
  }
  function register(id: string, map: MapView | null) {
    if (!map) {
      maps.current.delete(id);
      return;
    }
    maps.current.set(id, map);
    map.on('moveend', () => saveView(id, map));
  }
  function setScale(value: number) {
    const map = getMap(frame.id);
    if (!map || scaleLock) return;
    const zoom = zoomAtScale(map.getCenter().lat, value);
    if (!Number.isFinite(zoom) || zoom < map.getMinZoom() || zoom > map.getMaxZoom()) {
      toast('该比例尺超出当前投影可显示范围');
      return;
    }
    map.jumpTo({ zoom });
    if (Math.abs(map.getZoom() - zoom) > 0.0001) toast('受地图范围限制，已使用可显示的比例尺');
  }
  function begin() {
    if (!single || plan.frames.length >= 4) return;
    select();
    setActive(false);
    setDrawing(!drawing);
  }
  function add(rect: FrameBox) {
    const id = 'f' + Date.now();
    const source = getMap(frame.id);
    const view = source ? viewpoint(source) : currentView;
    // Initially show the selected view with room around the study area.
    const factor = Math.min(rect.w / box.w, rect.h / box.h);
    const next: FrameSpec = {
      id,
      box: rect,
      name: '地图框 ' + (plan.frames.length + 1),
      lock: 'none',
      binding: frame.binding,
      view: { center: view.center, zoom: Math.max(-2, Math.min(22, view.zoom + Math.log2(factor) - 0.85)) },
      extentOf: frame.id,
    };
    setPlan((old) => ({ ...old, frames: [...old.frames, next] }));
    pick(id);
  }
  const dragRef = useRef<(() => void) | null>(null);
  useEffect(() => () => dragRef.current?.(), []);
  function drag(e: React.MouseEvent, kind: DragType, target = frame) {
    if (e.button !== 0 || !single || activated || !sheet.current) return;
    e.preventDefault();
    e.stopPropagation();
    if (kind !== 'new') pick(target.id);
    const r = sheet.current.getBoundingClientRect();
    const px = r.width / paper.widthMm;
    const orig = onPaper(target.box || auto, paper);
    const x = (e.clientX - r.left) / px,
      y = (e.clientY - r.top) / px;
    let last: FrameBox | null = null;
    function move(ev: MouseEvent) {
      const dx = (ev.clientX - e.clientX) / px,
        dy = (ev.clientY - e.clientY) / px;
      if (!last && Math.hypot(dx, dy) * px < 3) return;
      const { x: l, y: t } = orig;
      if (kind === 'new') {
        const endX = Math.min(paper.widthMm, Math.max(0, x + dx)),
          endY = Math.min(paper.heightMm, Math.max(0, y + dy));
        last = { x: Math.min(x, endX), y: Math.min(y, endY), w: Math.abs(endX - x), h: Math.abs(endY - y) };
      } else if (kind === 'move') {
        last = onPaper({ ...orig, x: l + dx, y: t + dy }, paper);
      } else {
        last = onPaper(resizedBox(orig,kind,dx,dy,minFrame,ev.shiftKey,{w:paper.widthMm,h:paper.heightMm}),paper);
      }
      setPreview(last);
    }
    function cleanup() {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', cleanup);
      setPreview(null);
      dragRef.current = null;
    }
    function key(ev: KeyboardEvent) {
      if (ev.key === 'Escape') cleanup();
    }
    function end() {
      cleanup();
      if (!last) return;
      // Mouseup over a different child synthesizes a click on the common
      // ancestor. Keep the resized frame selected instead of selecting the grid.
      const stopClick = (event:MouseEvent)=>event.stopPropagation();
      window.addEventListener('click', stopClick, {capture:true,once:true});
      setTimeout(()=>window.removeEventListener('click',stopClick,true),0);
      if (kind === 'new') {
        if (last.w < minFrame || last.h < minFrame) {
          toast('地图框的宽和高至少需要 15 mm');
          return;
        }
        add(onPaper(last, paper));
      } else update({ box: last }, target.id);
    }
    dragRef.current = cleanup;
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', cleanup);
  }
  function setBox(b: FrameBox) {
    update({ box: onPaper(b, paper) });
  }
  function handles(id: string) {
    if (!single || activated || frame.id !== id || drawing) return null;
    return frameHandles.map((c) => (
      <button
        key={c}
        type="button"
        aria-label={'调整图框 ' + c}
        title={handleHint(c)}
        data-handle={c}
        className={'carto-resize-handle h-' + c}
        onMouseDown={(e) => drag(e, c)}
        onClick={(e) => e.stopPropagation()}
      />
    ));
  }
  const guide = (
    <>
      {drawing && (
        <button type="button" aria-label="绘制地图框" className="cf-draw" onMouseDown={(e) => drag(e, 'new')}>
          <span>拖动绘制地图框　Esc 取消</span>
        </button>
      )}
      {preview && (
        <div data-editor-only="" className="cf-preview" style={rectStyle(preview)}>
          <span>
            {roundMm(preview.w)} × {roundMm(preview.h)} mm
          </span>
        </div>
      )}
    </>
  );
  return {
    frame,
    main,
    box,
    plan,
    setPlan,
    scaleLock,
    activated,
    viewOf,
    currentView,
    pick,
    update,
    remove,
    switchLock,
    register,
    setScale,
    begin,
    drag,
    setBox,
    handles,
    guide,
    drawing,
    getMap,
    preview,
  };
}
type Frames = ReturnType<typeof useLayoutFrames>;

// Use actual camera bounds and MapLibre projection, including the panel's real content size.
export function ExtentIndicator({ frame, getMap }: { frame: FrameSpec; getMap: Frames['getMap'] }) {
  const [rect, setRect] = useState<number[] | null>(null);
  useEffect(() => {
    let raf = 0;
    let stop = () => {};
    // All sibling maps register in their mount effects before the first paint.
    function connect() {
      const dst = getMap(frame.id),
        src = frame.extentOf ? getMap(frame.extentOf) : null;
      if (!dst || !src || dst === src) {
        setRect(null);
        return;
      }
      function refresh() {
        if (!src || !dst) return;
        const b = src.getBounds(),
          w = dst.getContainer().clientWidth,
          h = dst.getContainer().clientHeight;
        const offset = 360 * Math.round((dst.getCenter().lng - b.getCenter().lng) / 360);
        const tl = dst.project([b.getWest() + offset, b.getNorth()]),
          br = dst.project([b.getEast() + offset, b.getSouth()]);
        if (!w || !h || br.x < 0 || br.y < 0 || tl.x > w || tl.y > h) {
          setRect(null);
          return;
        }
        setRect([w, h, tl.x, tl.y, br.x - tl.x, br.y - tl.y]);
      }
      function schedule() {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(refresh);
      }
      for (const m of [src, dst]) {
        m.on('move', schedule);
        m.on('resize', schedule);
      }
      refresh();
      stop = () => {
        for (const m of [src, dst]) {
          m.off('move', schedule);
          m.off('resize', schedule);
        }
      };
    }
    raf = requestAnimationFrame(connect);
    return () => {
      cancelAnimationFrame(raf);
      stop();
    };
  }, [frame.id, frame.extentOf, getMap]);
  if (!rect || !frame.extentOf) return null;
  const [w, h, x, y, rw, rh] = rect;
  return (
    <svg
      className="cf-extent"
      data-source={frame.extentOf}
      width="100%"
      height="100%"
      viewBox={'0 0 ' + w + ' ' + h}
      overflow="hidden"
      preserveAspectRatio="none"
    >
      <rect
        x={x}
        y={y}
        width={rw}
        height={rh}
        stroke="white"
        strokeWidth={(frame.extentWidth ?? 1.6) + 1.4}
        fill="none"
      />
      <rect
        x={x}
        y={y}
        width={rw}
        height={rh}
        stroke={frame.color || '#cf3328'}
        strokeWidth={frame.extentWidth ?? 1.6}
        fill="none"
      />
    </svg>
  );
}

function Field({
  label,
  value,
  commit,
  disabled = false,
}: {
  label: string;
  value: number;
  commit: (n: number) => void;
  disabled?: boolean;
}) {
  const [edit, setEdit] = useState<string | null>(null);
  return (
    <input
      className="carto-input"
      inputMode="decimal"
      aria-label={label}
      disabled={disabled}
      value={edit ?? value}
      onChange={(e) => setEdit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setEdit(null);
          e.stopPropagation();
        }
      }}
      onBlur={() => {
        if (edit !== null) {
          const v = Number(
            edit
              .trim()
              .replace(/^1\s*[:：∶]/, '')
              .replace(/[,，\s]/g, ''),
          );
          if (edit.trim() && Number.isFinite(v)) commit(v);
          setEdit(null);
        }
      }}
    />
  );
}
export function FramePicker({ frames, kind }: { frames: Frames; kind: 'scaleId' | 'legendId' }) {
  const { plan, setPlan } = frames;
  if (plan.frames.length < 2) return null;
  return (
    <label className="carto-field">
      关联地图框
      <select
        className="carto-input"
        aria-label="关联地图框"
        value={plan[kind]}
        onChange={(e) => setPlan({ ...plan, [kind]: e.target.value })}
      >
        {plan.frames.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
    </label>
  );
}
export function FrameInspector({
  frames: f,
  layers,
  fit,
}: {
  frames: Frames;
  layers: GeoLayer[];
  fit: () => void;
}) {
  const { frame, box, plan } = f;
  const primary = frame.id === mainId;
  const allowed = layers.filter((l) => l.layerType !== 'table' && l.visible);
  const bound = frame.binding ?? allowed.map((l) => l.id);
  return (
    <div key={frame.id} className="cf-inspector">
      <div className="carto-prop-card">
        <div className="cf-heading">
          <Frame size={13} />
          <input
            aria-label="地图框名称"
            className="carto-input"
            maxLength={32}
            value={frame.name}
            onChange={(e) => f.update({ name: e.target.value })}
            onBlur={() => {
              if (!frame.name.trim()) f.update({ name: '地图框' });
            }}
          />
          {!primary && (
            <button type="button" title="删除此地图框" onClick={f.remove}>
              <Trash2 size={14} />
            </button>
          )}
        </div>
        <div className="cf-pair">
          <label className="carto-field">
            比例尺分母
            <Field
              label="比例尺分母"
              value={Math.round(denominator(f.currentView))}
              commit={f.setScale}
              disabled={f.scaleLock}
            />
          </label>
          <label className="carto-field">
            地图框约束
            <select
              className="carto-input"
              aria-label="地图框约束"
              value={frame.lock}
              onChange={(e) => f.switchLock(e.target.value as CameraLock)}
            >
              <option value="none">无约束</option>
              <option value="scale">固定比例</option>
              <option value="center">固定中心</option>
              <option value="both">固定中心和比例</option>
              <option value="extent">固定范围</option>
            </select>
          </label>
        </div>
        <div className="cf-pair">
          <button type="button" className="carto-full-btn" onClick={() => f.pick(frame.id, !f.activated)}>
            {f.activated ? '完成漫游' : '激活地图框'}
          </button>
          <button type="button" className="carto-full-btn" disabled={frame.lock !== 'none'} onClick={fit}>
            缩放至图层
          </button>
        </div>
      </div>
      <div className="carto-prop-card">
        <div className="cf-heading">
          <b>位置和大小 · mm</b>
          {primary && (
            <button type="button" title="恢复自动布局" onClick={() => f.update({ box: undefined })}>
              <RotateCcw size={11} />
              {frame.box ? '恢复自动' : '自动'}
            </button>
          )}
        </div>
        <div className="cf-pair">
          {(['x', 'y', 'w', 'h'] as const).map((key, i) => {
            const name = ['X', 'Y', '宽', '高'][i];
            return (
              <label className="cf-inline" key={key}>
                {name}
                <Field
                  label={'图框' + name}
                  value={box[key]}
                  commit={(n) => f.setBox({ ...box, [key]: n })}
                />
              </label>
            );
          })}
        </div>
        <small>以纸张左上角为原点，向右、向下为正。</small>
        <details className="cf-format">
          <summary>边框与不透明度</summary>
          <div className="element-format">
            <label>
              框线宽度
              <input
                type="range"
                aria-label="图框线宽"
                min="0"
                max="8"
                step=".1"
                value={frame.lineWidth ?? 1}
                onChange={(e) => f.update({ lineWidth: +e.target.value })}
              />
              <output>{frame.lineWidth == null ? '跟随' : frame.lineWidth + ' px'}</output>
            </label>
            <label>
              不透明度
              <input
                type="range"
                aria-label="图框不透明度"
                min="0"
                max="100"
                value={frame.opacity ?? 100}
                onChange={(e) => f.update({ opacity: +e.target.value })}
              />
              <output>{frame.opacity ?? 100}%</output>
            </label>
            <div className="ef-row">
              <label>
                框线颜色
                <input
                  type="color"
                  aria-label="图框线色"
                  value={frame.frameColor || '#0f172a'}
                  onChange={(e) => f.update({ frameColor: e.target.value })}
                />
              </label>
              <button
                onClick={() => f.update({ frameColor: undefined, lineWidth: undefined, opacity: undefined })}
              >
                恢复默认
              </button>
            </div>
          </div>
        </details>
        {plan.frames.length > 1 && (
          <label className="cf-inline">
            角标
            <input
              className="carto-input"
              aria-label="地图框角标"
              maxLength={30}
              placeholder="留空隐藏"
              value={frame.label || ''}
              onChange={(e) => f.update({ label: e.target.value })}
            />
          </label>
        )}
      </div>
      {plan.frames.length > 1 && (
        <div className="carto-prop-card">
          <div className="cf-heading">
            <Link2 size={13} />
            <b>范围指示器</b>
            <input
              type="color"
              aria-label="范围框颜色"
              value={frame.color || '#cf3328'}
              onChange={(e) => f.update({ color: e.target.value })}
            />
          </div>
          <select
            className="carto-input"
            aria-label="范围指示器"
            value={frame.extentOf || ''}
            onChange={(e) => f.update({ extentOf: e.target.value || undefined })}
          >
            <option value="">不显示</option>
            {plan.frames
              .filter((i) => i.id !== frame.id)
              .map((i) => (
                <option key={i.id} value={i.id}>
                  显示「{i.name}」范围
                </option>
              ))}
          </select>{' '}
          {frame.extentOf && (
            <label className="cf-inline">
              指示线宽
              <input
                aria-label="范围指示线宽"
                type="range"
                min=".2"
                max="8"
                step=".1"
                value={frame.extentWidth ?? 1.6}
                onChange={(e) => f.update({ extentWidth: +e.target.value })}
              />
              {frame.extentWidth ?? 1.6} px
            </label>
          )}
        </div>
      )}
      <div className="carto-prop-card">
        <div className="cf-heading">
          <b>图框可见图层</b>
          <button type="button" onClick={() => f.update({ binding: undefined })}>
            {frame.binding ? '恢复跟随' : '跟随内容窗格'}
          </button>
        </div>
        {allowed.length === 0 && <small>请先在内容窗格中打开图层。</small>}
        {allowed.map((l) => (
          <label key={l.id} className="cf-layer">
            <input
              type="checkbox"
              checked={bound.includes(l.id)}
              onChange={(e) =>
                f.update({ binding: e.target.checked ? [...bound, l.id] : bound.filter((x) => x !== l.id) })
              }
            />
            {l.name}
          </label>
        ))}
      </div>
      <button type="button" className="carto-full-btn" disabled={plan.frames.length >= 4} onClick={f.begin}>
        <Plus size={13} />
        {f.drawing ? '取消绘制' : plan.frames.length >= 4 ? '当前版面已有 4 个地图框' : '插入独立地图框'}
      </button>
    </div>
  );
}
