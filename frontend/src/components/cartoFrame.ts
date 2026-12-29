import type { Map as MapView } from 'maplibre-gl';
import { metersPerPixel } from './layoutExport';

export type FrameBox = { x: number; y: number; w: number; h: number };
export type PaperSize = { widthMm: number; heightMm: number };
export type Viewpoint = { center: [number, number]; zoom: number };
export type CameraLock = 'none' | 'center' | 'scale' | 'both' | 'extent';
export type FrameSpec = {
  id: string;
  name: string;
  box?: FrameBox;
  view?: Viewpoint;
  // Viewport spans in the z=0 world. Keep the original spans when the frame aspect changes.
  spans?: [number, number];
  lock: CameraLock;
  binding?: string[];
  extentOf?: string;
  label?: string;
  color?: string;
  frameColor?: string;
  lineWidth?: number;
  opacity?: number;
  extentWidth?: number;
};
export type FramePlan = {
  frames: FrameSpec[];
  scaleId: string;
  legendId: string;
  standaloneView?: Viewpoint;
};
export const mainId = 'main';
export const defaultFrames = (): FramePlan => ({
  frames: [{ id: mainId, name: '主地图框', lock: 'none' }],
  scaleId: mainId,
  legendId: mainId,
});
export const minFrame = 15;
export const roundMm = (value: number) => Math.round(value * 10) / 10;
const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
export function onPaper(rect: FrameBox, paper: PaperSize): FrameBox {
  const w = clamp(roundMm(rect.w), minFrame, paper.widthMm);
  const h = clamp(roundMm(rect.h), minFrame, paper.heightMm);
  return {
    x: roundMm(clamp(rect.x, 0, paper.widthMm - w)),
    y: roundMm(clamp(rect.y, 0, paper.heightMm - h)),
    w,
    h,
  };
}
export function pageBox(el: Element, sheet: Element, paper: PaperSize): FrameBox {
  const r = el.getBoundingClientRect(),
    p = sheet.getBoundingClientRect();
  return {
    x: roundMm(((r.left - p.left) / p.width) * paper.widthMm),
    y: roundMm(((r.top - p.top) / p.height) * paper.heightMm),
    w: roundMm((r.width / p.width) * paper.widthMm),
    h: roundMm((r.height / p.height) * paper.heightMm),
  };
}
export function rectStyle(box: FrameBox) {
  return {
    position: 'absolute' as const,
    margin: 0,
    left: box.x * 4,
    top: box.y * 4,
    width: box.w * 4,
    height: box.h * 4,
  };
}

export function parseFramePlan(raw: unknown): FramePlan {
  const plan = raw as FramePlan;
  if (!Array.isArray(plan?.frames) || plan.frames[0]?.id !== mainId || plan.frames.length > 4)
    return defaultFrames();
  const ids = new Set<string>();
  const frames: FrameSpec[] = [];
  for (const f of plan.frames) {
    if (!f || typeof f.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(f.id) || ids.has(f.id))
      return defaultFrames();
    ids.add(f.id);
    const b = f.box,
      v = f.view;
    const box =
      b && [b.x, b.y, b.w, b.h].every(Number.isFinite) ? { x: b.x, y: b.y, w: b.w, h: b.h } : undefined;
    const view =
      f.id !== mainId &&
      v &&
      Array.isArray(v.center) &&
      v.center.length === 2 &&
      v.center.every(Number.isFinite) &&
      Math.abs(v.center[1]) <= 85.052 &&
      Number.isFinite(v.zoom) &&
      v.zoom >= -2 &&
      v.zoom <= 22
        ? v
        : undefined;
    if (f.id !== mainId && !(box && view)) return defaultFrames();
    const spans =
      Array.isArray(f.spans) && f.spans.length === 2 && f.spans.every((v) => Number.isFinite(v) && v > 0)
        ? f.spans
        : undefined;
    frames.push({
      id: f.id,
      name: typeof f.name === 'string' ? f.name.slice(0, 32) : '地图框',
      box,
      view,
      lock:
        f.lock === 'extent' && spans
          ? 'extent'
          : ['center', 'scale', 'both'].includes(f.lock)
            ? f.lock
            : 'none',
      spans,
      binding: Array.isArray(f.binding) ? f.binding.filter((x) => typeof x === 'string') : undefined,
      label: typeof f.label === 'string' ? f.label.slice(0, 30) : undefined,
      extentOf: typeof f.extentOf === 'string' ? f.extentOf : undefined,
      frameColor: f.frameColor && /^#[0-9a-f]{6}$/i.test(f.frameColor) ? f.frameColor : undefined,
      lineWidth:
        typeof f.lineWidth === 'number' && f.lineWidth >= 0 && f.lineWidth <= 8 ? f.lineWidth : undefined,
      opacity: typeof f.opacity === 'number' && f.opacity >= 0 && f.opacity <= 100 ? f.opacity : undefined,
      extentWidth:
        typeof f.extentWidth === 'number' && f.extentWidth > 0 && f.extentWidth <= 8
          ? f.extentWidth
          : undefined,
      color: f.color && /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : undefined,
    });
  }
  const v = plan.standaloneView;
  return {
    frames,
    standaloneView:
      v &&
      Array.isArray(v.center) &&
      v.center.length === 2 &&
      v.center.every(Number.isFinite) &&
      Math.abs(v.center[1]) < 85.052 &&
      Number.isFinite(v.zoom) &&
      v.zoom >= -2 &&
      v.zoom <= 22
        ? v
        : undefined,
    scaleId: ids.has(plan.scaleId) ? plan.scaleId : mainId,
    legendId: ids.has(plan.legendId) ? plan.legendId : mainId,
  };
}

export function viewpoint(map: MapView): Viewpoint {
  const c = map.getCenter();
  return { center: [c.lng, c.lat], zoom: map.getZoom() };
}
export const denominator = ({ center, zoom }: Viewpoint) => metersPerPixel(zoom, center[1]) * 4000;
export const zoomAtScale = (lat: number, scale: number) => Math.log2((metersPerPixel(0, lat) * 4000) / scale);

export function configureFrame(map: MapView, active: boolean, lock: CameraLock = 'none') {
  const fixedCenter = lock === 'center' || lock === 'both' || lock === 'extent',
    fixedScale = lock === 'scale' || lock === 'both';
  const center = map.getCenter(),
    scale = denominator(viewpoint(map));
  map.transformCameraUpdate =
    lock === 'none'
      ? null
      : (next) => {
          const at = fixedCenter ? center : next.center;
          return {
            center: at,
            zoom: fixedScale ? zoomAtScale(at.lat, scale) : next.zoom,
            bearing: 0,
            pitch: 0,
          };
        };
  map.keyboard.disable();
  map.boxZoom.disable();
  map.dragRotate.disable();
  if (active && !fixedCenter) map.dragPan.enable();
  else map.dragPan.disable();
  if (active && !fixedScale && lock !== 'extent') {
    map.scrollZoom.enable(fixedCenter ? { around: 'center' } : undefined);
    map.doubleClickZoom.enable();
    map.touchZoomRotate.enable();
    map.touchZoomRotate.disableRotation();
    map.touchPitch.disable();
  } else {
    map.scrollZoom.disable();
    map.doubleClickZoom.disable();
    map.touchZoomRotate.disable();
    map.touchPitch.disable();
  }
}
