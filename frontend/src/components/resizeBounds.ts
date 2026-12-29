export const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type Handle = (typeof handles)[number];
type Box = { x: number; y: number; w: number; h: number };

export function handleHint(c: Handle, zh = true) {
  if (c.length === 2) return zh ? '拖动调整宽高，按住 Shift 等比缩放' : 'Drag to resize · Shift locks ratio';
  if (c === 'w' || c === 'e') return zh ? '左右拖动调整宽度' : 'Drag to change width';
  return zh ? '上下拖动调整高度' : 'Drag to change height';
}

// Work in the caller's coordinates (mm for paper, CSS pixels for decorations).
export function resizedBox(
  box: Box,
  c: Handle,
  dx: number,
  dy: number,
  min: number,
  lock = false,
  limit?: { w: number; h: number },
): Box {
  const { x, y, w, h } = box;
  const west = c.includes('w'),
    north = c.includes('n');
  const horizontal = west || c.includes('e'),
    vertical = north || c.includes('s');
  const maxW = limit ? (west ? x + w : limit.w - x) : Infinity;
  const maxH = limit ? (north ? y + h : limit.h - y) : Infinity;
  const dw = west ? -dx : dx,
    dh = north ? -dy : dy;
  let width = horizontal ? Math.min(maxW, Math.max(min, w + dw)) : w;
  let height = vertical ? Math.min(maxH, Math.max(min, h + dh)) : h;
  if (lock && horizontal && vertical && w > 0 && h > 0) {
    const scale = 1 + (Math.abs(dw / w) > Math.abs(dh / h) ? dw / w : dh / h);
    const ratio = Math.min(maxW / w, maxH / h, Math.max(min / w, min / h, scale));
    width = w * ratio;
    height = h * ratio;
  }
  return { x: west ? x + w - width : x, y: north ? y + h - height : y, w: width, h: height };
}
