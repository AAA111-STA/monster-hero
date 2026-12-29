import React from 'react';
import { formatCoordLabel, type CoordFormat, type GraticuleSides } from './cartographyStyles';

export const defaultGrid = {
  line: 'solid',
  width: 0.75,
  ink: '',
  vertical: false,
  lonStep: 0,
  latStep: 0,
  precision: -1,
  ticks: false,
  offset: 3,
};
export type GridAppearance = typeof defaultGrid;
type Tick = { pct: number; label: string };
export function ticksFor(bounds: number[], count: number, format: CoordFormat, options: GridAppearance) {
  const [w, s, e, n] = bounds;
  const merc = (d: number) => Math.asinh(Math.tan((d * Math.PI) / 180));
  const top = merc(n),
    bottom = merc(s);
  const pcts = count === 3 ? [18, 50, 82] : count === 4 ? [14, 38, 62, 86] : [10, 30, 50, 70, 90];
  const ticks = (lo: number, hi: number, step: number, lon: boolean): Tick[] => {
    const span = hi - lo;
    if (!Number.isFinite(span) || span <= 0) return [];
    const delta = step || span / count;
    const d =
      options.precision >= 0
        ? options.precision
        : Math.min(8, Math.max(0, Math.ceil(-Math.log10(delta)) + 1));
    const label = (v: number) => formatCoordLabel(v, lon, d, format);
    if (!step)
      return pcts.map((pct) => ({
        pct,
        label: label(
          lon
            ? lo + (span * pct) / 100
            : (Math.atan(Math.sinh(top + ((bottom - top) * pct) / 100)) * 180) / Math.PI,
        ),
      }));
    if (delta <= 0 || span / delta > 100) return [];
    const start = Math.ceil(lo / delta - 1e-8);
    return Array.from({ length: Math.max(0, Math.floor(hi / delta + 1e-8) - start + 1) }, (_, i) => {
      const v = (start + i) * delta;
      return { pct: 100 * (lon ? (v - w) / (e - w) : (merc(v) - top) / (bottom - top)), label: label(v) };
    }).filter((t) => t.pct > 0.1 && t.pct < 99.9);
  };
  return { lonTicks: ticks(w, e, options.lonStep, true), latTicks: ticks(s, n, options.latStep, false) };
}
type Grid = ReturnType<typeof ticksFor>;
export function GridAxes({
  grid,
  sides,
  options,
  style,
  ticks,
  select,
  format,
}: {
  format?: string;
  grid: Grid;
  sides: GraticuleSides;
  options: GridAppearance;
  style: React.CSSProperties;
  ticks: boolean;
  select: () => void;
}) {
  return (
    <>
      {(['top', 'bottom', 'left', 'right'] as const).map((side) => {
        const horiz = side === 'top' || side === 'bottom';
        if (
          sides !== 'four' &&
          (side === 'top'
            ? ['bl', 'br'].includes(sides)
            : side === 'bottom'
              ? ['tl', 'tr'].includes(sides)
              : side === 'left'
                ? ['tr', 'br'].includes(sides)
                : !['tr', 'br'].includes(sides))
        )
          return null;
        const pos = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }[side];
        const rotate = !horiz && options.vertical;
        return (
          <div
            key={side}
            data-format={format}
            className={'grat-axis grat-' + side}
            style={{
              ...style,
              [pos]: 'calc(100% + ' + (options.offset + (ticks ? 4 : 0)) + 'px)',
              ...(horiz ? {} : { ...(side === 'left' ? { left: 'auto' } : {}), width: 0, top: 0, bottom: 0 }),
            }}
          >
            {(horiz ? grid.lonTicks : grid.latTicks).map((t, i) => (
              <span
                key={i}
                title="单击设置经纬度字体、字号和格网"
                onClick={(e) => {
                  e.stopPropagation();
                  select();
                }}
                style={{
                  position: 'absolute',
                  whiteSpace: 'nowrap',
                  ...(horiz
                    ? { left: t.pct + '%' }
                    : {
                        top: t.pct + '%',
                        ...(rotate ? { display: 'flex', width: 0, justifyContent: 'center' } : {}),
                        transform: 'translateY(-50%)',
                        [pos]: rotate ? '0.65em' : 0,
                      }),
                }}
              >
                <b
                  style={{
                    display: 'block',
                    fontWeight: 'inherit',
                    transform: rotate ? 'rotate(-90deg)' : undefined,
                    flexShrink: 0,
                    width: rotate ? 'max-content' : undefined,
                  }}
                  data-grid-rotation={rotate ? -90 : undefined}
                >
                  {t.label}
                </b>
                {ticks && (
                  <i
                    style={{
                      position: 'absolute',
                      background: 'currentColor',
                      width: horiz ? 1 : 4,
                      height: horiz ? 4 : 1,
                      ...(horiz ? { left: '50%' } : { top: '50%' }),
                      [side]: 'calc(100% + ' + options.offset + 'px)',
                    }}
                  />
                )}
              </span>
            ))}
          </div>
        );
      })}
    </>
  );
}
export function GridLines({
  grid,
  options,
  color,
  opacity,
  cross,
}: {
  grid: Grid;
  options: GridAppearance;
  color: string;
  opacity: number;
  cross: boolean;
}) {
  const mode = cross ? 'cross' : options.line;
  const dash = ({ dashed: '6 3', dotted: '1 3', dashdot: '7 3 1 3' } as Record<string, string>)[mode];
  return (
    <div className="grat-grid-lines">
      <svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
        <g
          stroke={options.ink || color}
          strokeWidth={options.width}
          opacity={opacity}
          strokeDasharray={dash}
          fill="none"
        >
          {mode === 'cross' || mode === 'point' ? (
            grid.lonTicks.map((x, i) =>
              grid.latTicks.map((y, j) =>
                mode === 'cross' ? (
                  <svg
                    key={i + '-' + j}
                    x={x.pct + '%'}
                    y={y.pct + '%'}
                    width="9"
                    height="9"
                    overflow="visible"
                  >
                    <path d="M-4 0H4M0 -4V4" />
                  </svg>
                ) : (
                  <circle
                    key={i + '-' + j}
                    cx={x.pct + '%'}
                    cy={y.pct + '%'}
                    r={options.width}
                    fill={options.ink || color}
                  />
                ),
              ),
            )
          ) : (
            <>
              {grid.lonTicks.map((t, i) => (
                <line key={i} className="grat-line-v" x1={t.pct + '%'} x2={t.pct + '%'} y1="0" y2="100%" />
              ))}
              {grid.latTicks.map((t, i) => (
                <line key={i} className="grat-line-h" x1="0" x2="100%" y1={t.pct + '%'} y2={t.pct + '%'} />
              ))}
            </>
          )}
        </g>
      </svg>
    </div>
  );
}
