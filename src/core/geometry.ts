import type { Bounds, Point, Rect, Side } from "./types.ts";

export const EMPTY_BOUNDS: Bounds = Object.freeze({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });

export function rectBounds(r: Rect): Bounds {
  return { minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h };
}

export function boundsRect(b: Bounds): Rect {
  return { x: b.minX, y: b.minY, w: b.maxX - b.minX, h: b.maxY - b.minY };
}

export function isEmptyBounds(b: Bounds): boolean {
  return !(b.maxX >= b.minX && b.maxY >= b.minY);
}

export function unionBounds(a: Bounds, b: Bounds): Bounds {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

export function expandBounds(b: Bounds, by: number): Bounds {
  return { minX: b.minX - by, minY: b.minY - by, maxX: b.maxX + by, maxY: b.maxY + by };
}

export function boundsOfPoints(points: readonly Point[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function boundsContain(outer: Bounds, inner: Bounds): boolean {
  return inner.minX >= outer.minX && inner.maxX <= outer.maxX && inner.minY >= outer.minY && inner.maxY <= outer.maxY;
}

export function rectContainsPoint(r: Rect, p: Point): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

export function rectCenter(r: Rect): Point {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

export function inflateRect(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by };
}

/** True when the point is strictly inside the rectangle (the border does not count). */
export function rectStrictlyContains(r: Rect, x: number, y: number, eps = 1e-6): boolean {
  return x > r.x + eps && x < r.x + r.w - eps && y > r.y + eps && y < r.y + r.h - eps;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return distance(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Does the segment a-b pass through the interior of the rectangle? (Liang-Barsky clipping.) */
export function segmentCrossesRect(a: Point, b: Point, r: Rect, eps = 1e-6): boolean {
  const minX = r.x + eps;
  const minY = r.y + eps;
  const maxX = r.x + r.w - eps;
  const maxY = r.y + r.h - eps;
  if (maxX <= minX || maxY <= minY) return false;
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q > 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (!clip(-dx, a.x - minX)) return false;
  if (!clip(dx, maxX - a.x)) return false;
  if (!clip(-dy, a.y - minY)) return false;
  if (!clip(dy, maxY - a.y)) return false;
  return t1 - t0 > 1e-9;
}

export function sideNormal(side: Side): Point {
  switch (side) {
    case "n":
      return { x: 0, y: -1 };
    case "e":
      return { x: 1, y: 0 };
    case "s":
      return { x: 0, y: 1 };
    case "w":
      return { x: -1, y: 0 };
  }
}

/** A point on the side of a rectangle; `at` runs from 0 to 1 (left to right, top to bottom). */
export function sidePoint(r: Rect, side: Side, at = 0.5): Point {
  switch (side) {
    case "n":
      return { x: r.x + r.w * at, y: r.y };
    case "s":
      return { x: r.x + r.w * at, y: r.y + r.h };
    case "e":
      return { x: r.x + r.w, y: r.y + r.h * at };
    case "w":
      return { x: r.x, y: r.y + r.h * at };
  }
}

/** Total length of a polyline and the point at a fraction of it. */
export function polylineLength(points: readonly Point[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) len += distance(points[i - 1]!, points[i]!);
  return len;
}

export function pointAlongPolyline(points: readonly Point[], fraction: number): { point: Point; angle: number } {
  if (points.length === 0) return { point: { x: 0, y: 0 }, angle: 0 };
  if (points.length === 1) return { point: points[0]!, angle: 0 };
  const total = polylineLength(points);
  let target = total * Math.max(0, Math.min(1, fraction));
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const seg = distance(a, b);
    if (target <= seg || i === points.length - 1) {
      const t = seg === 0 ? 0 : Math.min(1, target / seg);
      return { point: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    target -= seg;
  }
  const last = points[points.length - 1]!;
  return { point: last, angle: 0 };
}

/** Removes repeated points and middle points of straight runs. */
export function simplifyPolyline(points: readonly Point[], eps = 1e-6): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < eps && Math.abs(last.y - p.y) < eps) continue;
    out.push(p);
  }
  if (out.length < 3) return out;
  const result: Point[] = [out[0]!];
  for (let i = 1; i < out.length - 1; i++) {
    const a = result[result.length - 1]!;
    const b = out[i]!;
    const c = out[i + 1]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    if (Math.abs(cross) < eps && dot >= 0) continue;
    result.push(b);
  }
  result.push(out[out.length - 1]!);
  return result;
}

export function snap(value: number, step: number): number {
  return Math.round(value / step) * step;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}
