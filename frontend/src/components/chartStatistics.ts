export type Row = Record<string, unknown>;
export function numeric(x: unknown) {
  if (typeof x !== 'number' && (typeof x !== 'string' || !x.trim())) return NaN;
  const n = Number(x);
  return Number.isFinite(n) ? n : NaN;
}
export function series(rows: Row[], field: string) {
  return rows
    .map((row) => numeric(row[field]))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
}
export function linear(rows: Row[], a: string, b: string) {
  const points: { x: number; y: number }[] = [];
  let mx = 0,
    my = 0,
    xx = 0,
    yy = 0,
    xy = 0;
  for (const row of rows) {
    const x = numeric(row[a]),
      y = numeric(row[b]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push({ x, y });
    const dx = x - mx,
      dy = y - my;
    mx += dx / points.length;
    my += dy / points.length;
    xx += dx * (x - mx);
    yy += dy * (y - my);
    xy += dx * (y - my);
  }
  const value = xy / Math.sqrt(xx) / Math.sqrt(yy);
  const r = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : null;
  const slope = xx > 0 ? xy / xx : null;
  return { points, r, slope, mx, my };
}
export function histogram(data: number[], bins: number) {
  if (!data.length || data[0] === data[data.length - 1]) return [];
  const groups = Array<number>(bins).fill(0);
  const min = data[0],
    span = data[data.length - 1] - min;
  for (const x of data) groups[Math.min(bins - 1, Math.floor(((x - min) / span) * bins))]++;
  let sum = 0;
  return groups.map((count, i) => ({
    count,
    p: (sum += count) / data.length,
    start: min + (span * i) / bins,
    end: min + (span * (i + 1)) / bins,
  }));
}
