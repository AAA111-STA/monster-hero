import React from 'react';
import type { FrameBox } from './cartoFrame';
import './studyLayouts.css';

const studies = [
  { id: 'locator', title: '区位与主图', count: 3 },
  { id: 'cities', title: '双区对照', count: 4 },
  { id: 'detail', title: '研究区与局部', count: 4 },
  { id: 'time', title: '多期对比', count: 4 },
] as const;
export type StudyKind = (typeof studies)[number]['id'];

// Split physical rectangles so gutters are constant even in nested columns.
export function studyBoxes(type: StudyKind, area: FrameBox, n: number, gap: number) {
  const split = (b: FrameBox, horizontal: boolean, weights: number[]) => {
    const axis = horizontal ? 'x' : 'y',
      size = horizontal ? 'w' : 'h';
    let pos = b[axis];
    const unit = (b[size] - gap * (weights.length - 1)) / weights.reduce((x, y) => x + y, 0);
    return weights.map((weight) => {
      const part = { ...b, [axis]: pos, [size]: weight * unit };
      pos += weight * unit + gap;
      return part;
    });
  };
  const rows = (b: FrameBox, n: number) => split(b, false, Array(n).fill(1));
  const tiles = (b: FrameBox, n: number, cols: number) => {
    const lines = rows(b, Math.ceil(n / cols));
    return lines.flatMap((r, i) => split(r, true, Array(Math.min(cols, n - i * cols)).fill(1)));
  };
  if (type === 'locator') {
    const [left, main] = split(area, true, [28, 72]);
    return [...rows(left, n - 1), main];
  }
  if (type === 'cities') {
    const [left, right] = split(area, true, [43, 57]);
    return [...rows(left, 2), ...rows(right, n - 2)];
  }
  if (type === 'detail') {
    const [left, right] = split(area, true, [68, 32]);
    const [context, main] = split(left, false, [35, 65]);
    const side =
      n >= 7
        ? (() => {
            const [overview, below] = split(right, false, [35, 65]);
            return [overview, ...tiles(below, n - 4, 2)];
          })()
        : rows(right, n - 3);
    return [...split(context, true, [1, 1]), main, ...side];
  }
  const [left, right] = split(area, true, [31, 69]);
  return [...rows(left, n >= 6 ? 2 : 1), ...tiles(right, n - (n >= 6 ? 2 : 1), n >= 5 ? 3 : 2)];
}

export function StudyLayouts({ count, apply }: { count?: number; apply: (id: StudyKind) => void }) {
  return (
    <div className="study-layouts">
      <b>研究区构图</b>
      <div className="study-options">
        {studies.map((s) => {
          const n = count === undefined ? s.count : Math.max(count, s.count);
          const disabled = count !== undefined && count < s.count;
          return (
            <button
              key={s.id}
              type="button"
              disabled={disabled}
              title={disabled ? '至少需要 ' + s.count + ' 张图件' : s.title}
              onClick={() => apply(s.id)}
            >
              <svg width="62" height="35" viewBox="0 0 60 34" aria-hidden>
                {studyBoxes(s.id, { x: 1, y: 1, w: 58, h: 32 }, Math.min(n, 11), 1.7).map((b, i) => (
                  <rect
                    key={i}
                    x={b.x}
                    y={b.y}
                    width={b.w}
                    height={b.h}
                    fill="currentColor"
                    fillOpacity={i === 2 ? 0.32 : 0.08}
                    stroke="currentColor"
                    strokeWidth={0.7}
                  />
                ))}
              </svg>
              {s.title}
            </button>
          );
        })}
      </div>
      <small>
        {count === undefined
          ? '应用后可分别绑定图层、调整范围。比例尺跟随主图。'
          : '按图层顺序排版。区位与主图至少 3 张，其他布局至少 4 张。'}
      </small>
    </div>
  );
}
