import type { Point } from "./geometry";

export type GraphInterpolation = "smooth" | "straight";

const SAMPLES_PER_SPAN = 24;

/**
 * Monotone cubic (Fritsch–Carlson) interpolation through points sorted by x.
 * Where the trend changes direction the curve is flat, so a marked point that is
 * higher or lower than both neighbours becomes an extremum, without overshoot.
 */
const monotoneCurve = (points: Point[]): Point[] => {
  const n = points.length,
    h = points.slice(1).map((p, i) => p.x - points[i].x),
    d = points.slice(1).map((p, i) => (p.y - points[i].y) / h[i]);
  if (n === 2) return points;
  const m: number[] = Array(n).fill(0);
  for (let k = 1; k < n - 1; k += 1) {
    if (d[k - 1] * d[k] <= 0) continue;
    const w1 = 2 * h[k] + h[k - 1], w2 = h[k] + 2 * h[k - 1];
    m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k]);
  }
  const edge = (h0: number, h1: number, d0: number, d1: number) => {
    let value = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
    if (Math.sign(value) !== Math.sign(d0)) value = 0;
    else if (Math.sign(d0) !== Math.sign(d1) && Math.abs(value) > Math.abs(3 * d0)) value = 3 * d0;
    return value;
  };
  m[0] = edge(h[0], h[1], d[0], d[1]);
  m[n - 1] = edge(h[n - 2], h[n - 3], d[n - 2], d[n - 3]);
  const result: Point[] = [points[0]];
  for (let k = 0; k < n - 1; k += 1) {
    const a = points[k], b = points[k + 1];
    for (let i = 1; i <= SAMPLES_PER_SPAN; i += 1) {
      const t = i / SAMPLES_PER_SPAN, t2 = t * t, t3 = t2 * t;
      result.push({
        x: a.x + t * h[k],
        y: (2 * t3 - 3 * t2 + 1) * a.y + (t3 - 2 * t2 + t) * h[k] * m[k]
          + (-2 * t3 + 3 * t2) * b.y + (t3 - t2) * h[k] * m[k + 1],
      });
    }
  }
  return result;
};

/** Smooth curve in the given order, for points that do not describe a function of x. */
const catmullRom = (points: Point[]): Point[] => {
  if (points.length === 2) return points;
  const result: Point[] = [points[0]];
  for (let k = 0; k < points.length - 1; k += 1) {
    const p0 = points[k - 1] ?? points[k], p1 = points[k], p2 = points[k + 1], p3 = points[k + 2] ?? p2;
    for (let i = 1; i <= SAMPLES_PER_SPAN; i += 1) {
      const t = i / SAMPLES_PER_SPAN, t2 = t * t, t3 = t2 * t;
      const at = (a: number, b: number, c: number, e: number) =>
        0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - e) * t2 + (3 * b - a - 3 * c + e) * t3);
      result.push({ x: at(p0.x, p1.x, p2.x, p3.x), y: at(p0.y, p1.y, p2.y, p3.y) });
    }
  }
  return result;
};

/**
 * Points of a continuous graph through the marked points. The points are ordered by x
 * as a function graph; if two of them share an x value, the order of marking is kept.
 */
export function graphThroughPoints(marked: Point[], interpolation: GraphInterpolation): Point[] {
  if (marked.length < 2) return marked.map((p) => ({ x: p.x, y: p.y }));
  const sorted = [...marked].map((p) => ({ x: p.x, y: p.y })).sort((a, b) => a.x - b.x);
  const isFunction = sorted.every((p, i) => i === 0 || p.x - sorted[i - 1].x > 1e-9);
  const ordered = isFunction ? sorted : marked.map((p) => ({ x: p.x, y: p.y }));
  if (interpolation === "straight") return ordered;
  return isFunction ? monotoneCurve(ordered) : catmullRom(ordered);
}
