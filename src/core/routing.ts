// Connector routing.
//
// Orthogonal: A* over a sparse orthogonal visibility grid. Grid lines are the obstacle outlines grown by a
// margin, the port stubs and the gaps between the two nodes; a cell crossing an obstacle is blocked. The
// cost is length plus a penalty per bend, so routes are short and straight, and never cross a node.
// Curved: the orthogonal route is shortened by line-of-sight ("string pulling") and smoothed with a
// Catmull-Rom spline; with a clear line of sight it is a single Bézier leaving each node square to its side.
// Straight: from outline to outline along the line between the centres.

import { boundsOfPoints, expandBounds, rectStrictlyContains, segmentCrossesRect, sideNormal, simplifyPolyline, unionBounds } from "./geometry.ts";
import { boundaryPoint, shapeSidePoint, type PathCmd, type ShapeKind } from "./shapes.ts";
import type { Bounds, Point, Rect, RouteKind, Side } from "./types.ts";

export interface RouteEnd {
  rect: Rect;
  shape: ShapeKind;
  side: Side;
  at: number;
  /** The side and position were chosen by the user (or an importer): straight routes start exactly there. */
  fixed?: boolean;
}

export interface RouteInput {
  kind: RouteKind;
  from: RouteEnd;
  to: RouteEnd;
  /** Nodes to go around (not the two ends). */
  obstacles: readonly Rect[];
  /** Both ends are the same node. */
  selfLoop?: boolean;
}

export interface Route {
  kind: RouteKind;
  /** The drawn path. */
  path: PathCmd[];
  /** A polyline following the path (curves sampled), for hit tests, bounds and label placement. */
  points: Point[];
  start: Point;
  end: Point;
  /** Direction pointing into the start node (for the start marker). */
  startAngle: number;
  /** Direction of travel arriving at the end node (for the end marker). */
  endAngle: number;
  bounds: Bounds;
  /** False when no clear orthogonal path was found and a simple fallback is drawn. */
  routed: boolean;
}

export const ROUTE_MARGIN = 14;
const BEND_PENALTY = 28;
const MAX_GRID_NODES = 40_000;

const DIRS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];

function sideDir(side: Side): number {
  return side === "e" ? 0 : side === "s" ? 1 : side === "w" ? 2 : 3;
}

/** Picks facing sides for two nodes: the axis with the larger gap between them wins. */
export function chooseSides(a: Rect, b: Rect): [Side, Side] {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const gapX = Math.abs(bcx - acx) - (a.w + b.w) / 2;
  const gapY = Math.abs(bcy - acy) - (a.h + b.h) / 2;
  if (gapX > gapY) return bcx >= acx ? ["e", "w"] : ["w", "e"];
  return bcy >= acy ? ["s", "n"] : ["n", "s"];
}

export function routeEdge(input: RouteInput): Route {
  if (input.selfLoop) return selfLoop(input);
  if (input.kind === "straight") return straight(input);
  const ortho = orthogonalPoints(input);
  if (input.kind === "orthogonal") return polylineRoute("orthogonal", ortho.points, ortho.routed);
  return curved(input, ortho.points, ortho.routed);
}

// ---- straight ----------------------------------------------------------------------------------------

function center(r: Rect): Point {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

function straight(input: RouteInput): Route {
  const { from, to } = input;
  const start = from.fixed ? shapeSidePoint(from.shape, from.rect, from.side, from.at) : boundaryPoint(from.shape, from.rect, center(to.rect));
  const end = to.fixed ? shapeSidePoint(to.shape, to.rect, to.side, to.at) : boundaryPoint(to.shape, to.rect, center(from.rect));
  return polylineRoute("straight", [start, end], true);
}

function polylineRoute(kind: RouteKind, pts: Point[], routed: boolean): Route {
  const points = pts.length >= 2 ? pts : [pts[0] ?? { x: 0, y: 0 }, pts[0] ?? { x: 0, y: 0 }];
  const path: PathCmd[] = points.map((p, i) => ({ op: i === 0 ? "M" : "L", x: p.x, y: p.y }) as PathCmd);
  const a = points[0]!;
  const b = points[1]!;
  const y = points[points.length - 2]!;
  const z = points[points.length - 1]!;
  return {
    kind,
    path,
    points,
    start: a,
    end: z,
    startAngle: Math.atan2(a.y - b.y, a.x - b.x),
    endAngle: Math.atan2(z.y - y.y, z.x - y.x),
    bounds: boundsOfPoints(points),
    routed,
  };
}

// ---- orthogonal --------------------------------------------------------------------------------------

interface Port {
  point: Point;
  stub: Point;
  dir: number;
}

function makePort(end: RouteEnd, margin: number): Port {
  const point = shapeSidePoint(end.shape, end.rect, end.side, end.at);
  // The stub leaves the bounding box by the margin, even where the outline is set back (diamonds, circles).
  const r = end.rect;
  const stub =
    end.side === "e"
      ? { x: r.x + r.w + margin, y: point.y }
      : end.side === "w"
        ? { x: r.x - margin, y: point.y }
        : end.side === "s"
          ? { x: point.x, y: r.y + r.h + margin }
          : { x: point.x, y: r.y - margin };
  return { point, stub, dir: sideDir(end.side) };
}

function inflate(r: Rect, m: number): Rect {
  return { x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m };
}

function uniqSorted(values: number[]): number[] {
  values.sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of values) {
    const r = Math.round(v * 1000) / 1000;
    if (out.length === 0 || r - out[out.length - 1]! > 1e-6) out.push(r);
  }
  return out;
}

function lowerIndex(arr: readonly number[], v: number): number {
  // first index with arr[i] >= v
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function indexOf(arr: readonly number[], v: number): number {
  const i = lowerIndex(arr, Math.round(v * 1000) / 1000 - 1e-6);
  return i < arr.length && Math.abs(arr[i]! - v) < 1e-3 ? i : -1;
}

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(key: number, val: number): void {
    const k = this.keys;
    const v = this.vals;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!;
      v[i] = v[p]!;
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): number {
    const k = this.keys;
    const v = this.vals;
    const top = v[0]!;
    const lastK = k.pop()!;
    const lastV = v.pop()!;
    const n = k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && k[r]! < k[l]! ? r : l;
        if (k[c]! >= lastK) break;
        k[i] = k[c]!;
        v[i] = v[c]!;
        i = c;
      }
      k[i] = lastK;
      v[i] = lastV;
    }
    return top;
  }
}

export function orthogonalPoints(input: RouteInput): { points: Point[]; routed: boolean } {
  for (const margin of [ROUTE_MARGIN, ROUTE_MARGIN / 2, ROUTE_MARGIN / 4]) {
    const pts = astarRoute(input, margin);
    if (pts) return { points: pts, routed: true };
  }
  return { points: fallbackRoute(input), routed: false };
}

function astarRoute(input: RouteInput, margin: number): Point[] | null {
  const src = makePort(input.from, margin);
  const dst = makePort(input.to, margin);
  const blockers: Rect[] = [inflate(input.from.rect, margin), inflate(input.to.rect, margin)];
  for (const o of input.obstacles) blockers.push(inflate(o, margin));
  // A stub inside another node's margin cannot be used at this margin.
  for (const b of blockers.slice(2)) {
    if (rectStrictlyContains(b, src.stub.x, src.stub.y) || rectStrictlyContains(b, dst.stub.x, dst.stub.y)) return null;
  }
  if (rectStrictlyContains(blockers[1]!, src.stub.x, src.stub.y) || rectStrictlyContains(blockers[0]!, dst.stub.x, dst.stub.y)) return null;

  const xsRaw: number[] = [src.stub.x, dst.stub.x, (src.stub.x + dst.stub.x) / 2];
  const ysRaw: number[] = [src.stub.y, dst.stub.y, (src.stub.y + dst.stub.y) / 2];
  let region = unionBounds(
    { minX: blockers[0]!.x, minY: blockers[0]!.y, maxX: blockers[0]!.x + blockers[0]!.w, maxY: blockers[0]!.y + blockers[0]!.h },
    { minX: blockers[1]!.x, minY: blockers[1]!.y, maxX: blockers[1]!.x + blockers[1]!.w, maxY: blockers[1]!.y + blockers[1]!.h },
  );
  for (const b of blockers) {
    xsRaw.push(b.x, b.x + b.w);
    ysRaw.push(b.y, b.y + b.h);
    region = unionBounds(region, { minX: b.x, minY: b.y, maxX: b.x + b.w, maxY: b.y + b.h });
  }
  // Gaps between the two end boxes give centred channels.
  const a = blockers[0]!;
  const b = blockers[1]!;
  if (a.x + a.w < b.x) xsRaw.push((a.x + a.w + b.x) / 2);
  if (b.x + b.w < a.x) xsRaw.push((b.x + b.w + a.x) / 2);
  if (a.y + a.h < b.y) ysRaw.push((a.y + a.h + b.y) / 2);
  if (b.y + b.h < a.y) ysRaw.push((b.y + b.h + a.y) / 2);
  const outer = expandBounds(region, margin * 2);
  xsRaw.push(outer.minX, outer.maxX);
  ysRaw.push(outer.minY, outer.maxY);

  const xs = uniqSorted(xsRaw);
  const ys = uniqSorted(ysRaw);
  const nx = xs.length;
  const ny = ys.length;
  if (nx * ny > MAX_GRID_NODES) return null;

  // Blocked nodes and blocked unit edges (h: between column i and i+1 on row j; v: row j and j+1 on column i).
  const blocked = new Uint8Array(nx * ny);
  const hBlocked = new Uint8Array(nx * ny);
  const vBlocked = new Uint8Array(nx * ny);
  for (const r of blockers) {
    const x0 = r.x;
    const x1 = r.x + r.w;
    const y0 = r.y;
    const y1 = r.y + r.h;
    const i0 = lowerIndex(xs, x0 - 1e-6);
    const i1 = lowerIndex(xs, x1 + 1e-6);
    const j0 = lowerIndex(ys, y0 - 1e-6);
    const j1 = lowerIndex(ys, y1 + 1e-6);
    for (let j = j0; j < j1 && j < ny; j++) {
      const yv = ys[j]!;
      const insideY = yv > y0 + 1e-6 && yv < y1 - 1e-6;
      for (let i = i0; i < i1 && i < nx; i++) {
        const xv = xs[i]!;
        const insideX = xv > x0 + 1e-6 && xv < x1 - 1e-6;
        const idx = j * nx + i;
        if (insideX && insideY) blocked[idx] = 1;
        // Horizontal unit edge (i, j) -> (i+1, j) is inside when the row is strictly inside and the span is covered.
        if (insideY && i + 1 < nx && xv >= x0 - 1e-6 && xs[i + 1]! <= x1 + 1e-6) hBlocked[idx] = 1;
        if (insideX && j + 1 < ny && yv >= y0 - 1e-6 && ys[j + 1]! <= y1 + 1e-6) vBlocked[idx] = 1;
      }
    }
  }

  const si = indexOf(xs, src.stub.x);
  const sj = indexOf(ys, src.stub.y);
  const ti = indexOf(xs, dst.stub.x);
  const tj = indexOf(ys, dst.stub.y);
  if (si < 0 || sj < 0 || ti < 0 || tj < 0) return null;
  const start = sj * nx + si;
  const goal = tj * nx + ti;
  if (blocked[start] || blocked[goal]) return null;

  const total = nx * ny * 4;
  const g = new Float64Array(total).fill(Infinity);
  const parent = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const heap = new MinHeap();
  const tx = dst.stub.x;
  const ty = dst.stub.y;
  const arriveDir = (dst.dir + 2) % 4; // the last move, stub -> port, goes into the node
  const h = (idx: number) => Math.abs(xs[idx % nx]! - tx) + Math.abs(ys[(idx / nx) | 0]! - ty);

  const s0 = start * 4 + src.dir;
  g[s0] = margin;
  heap.push(margin + h(start), s0);
  let found = -1;
  let bestGoal = Infinity;
  while (heap.size) {
    const state = heap.pop();
    if (closed[state]) continue;
    closed[state] = 1;
    const cost = g[state]!;
    if (cost >= bestGoal) break;
    const node = state >> 2;
    const dir = state & 3;
    if (node === goal) {
      const finalCost = cost + margin + (dir === arriveDir ? 0 : BEND_PENALTY);
      if (finalCost < bestGoal) {
        bestGoal = finalCost;
        found = state;
      }
      continue;
    }
    const i = node % nx;
    const j = (node / nx) | 0;
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (dir + 2) % 4) continue;
      let ni = i;
      let nj = j;
      if (nd === 0) {
        if (i + 1 >= nx || hBlocked[node]) continue;
        ni = i + 1;
      } else if (nd === 2) {
        if (i === 0 || hBlocked[node - 1]) continue;
        ni = i - 1;
      } else if (nd === 1) {
        if (j + 1 >= ny || vBlocked[node]) continue;
        nj = j + 1;
      } else {
        if (j === 0 || vBlocked[node - nx]) continue;
        nj = j - 1;
      }
      const next = nj * nx + ni;
      if (blocked[next]) continue;
      const step = Math.abs(xs[ni]! - xs[i]!) + Math.abs(ys[nj]! - ys[j]!);
      const nc = cost + step + (nd === dir ? 0 : BEND_PENALTY);
      const ns = next * 4 + nd;
      if (nc < g[ns]!) {
        g[ns] = nc;
        parent[ns] = state;
        heap.push(nc + h(next), ns);
      }
    }
  }
  if (found < 0) return null;
  const cells: Point[] = [];
  for (let s = found; s >= 0; s = parent[s]!) {
    const node = s >> 2;
    cells.push({ x: xs[node % nx]!, y: ys[(node / nx) | 0]! });
  }
  cells.reverse();
  return simplifyPolyline([src.point, ...cells, dst.point]);
}

/** A three-segment route between the ports, used when no clear path exists. */
function fallbackRoute(input: RouteInput): Point[] {
  const src = makePort(input.from, ROUTE_MARGIN);
  const dst = makePort(input.to, ROUTE_MARGIN);
  const horizontalStart = src.dir % 2 === 0;
  const pts: Point[] = [src.point, src.stub];
  if (horizontalStart) {
    const mx = (src.stub.x + dst.stub.x) / 2;
    pts.push({ x: mx, y: src.stub.y }, { x: mx, y: dst.stub.y });
  } else {
    const my = (src.stub.y + dst.stub.y) / 2;
    pts.push({ x: src.stub.x, y: my }, { x: dst.stub.x, y: my });
  }
  pts.push(dst.stub, dst.point);
  return simplifyPolyline(pts);
}

// ---- curved ------------------------------------------------------------------------------------------

function cubicPoint(p0: Point, c1: Point, c2: Point, p1: Point, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * p0.x + b * c1.x + c * c2.x + d * p1.x, y: a * p0.y + b * c1.y + c * c2.y + d * p1.y };
}

function curveRoute(segments: Array<[Point, Point, Point, Point]>, routed: boolean): Route {
  const path: PathCmd[] = [];
  const points: Point[] = [];
  segments.forEach(([p0, c1, c2, p1], i) => {
    if (i === 0) {
      path.push({ op: "M", x: p0.x, y: p0.y });
      points.push(p0);
    }
    path.push({ op: "C", x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: p1.x, y: p1.y });
    for (let k = 1; k <= 12; k++) points.push(cubicPoint(p0, c1, c2, p1, k / 12));
  });
  const first = segments[0]!;
  const last = segments[segments.length - 1]!;
  const startTangent = distanceSq(first[1], first[0]) > 1e-6 ? first[1] : first[2];
  const endTangent = distanceSq(last[2], last[3]) > 1e-6 ? last[2] : last[1];
  return {
    kind: "curved",
    path,
    points,
    start: first[0],
    end: last[3],
    startAngle: Math.atan2(first[0].y - startTangent.y, first[0].x - startTangent.x),
    endAngle: Math.atan2(last[3].y - endTangent.y, last[3].x - endTangent.x),
    bounds: boundsOfPoints(points),
    routed,
  };
}

function distanceSq(a: Point, b: Point): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

function clearSight(a: Point, b: Point, obstacles: readonly Rect[], pad: number): boolean {
  for (const o of obstacles) if (segmentCrossesRect(a, b, inflate(o, pad))) return false;
  return true;
}

function curved(input: RouteInput, ortho: Point[], routed: boolean): Route {
  const start = ortho[0]!;
  const end = ortho[ortho.length - 1]!;
  const startSide = ortho.length >= 2 ? dirSide(ortho[0]!, ortho[1]!) : input.from.side;
  const endSide = ortho.length >= 2 ? dirSide(ortho[ortho.length - 1]!, ortho[ortho.length - 2]!) : input.to.side;
  const n0 = sideNormal(startSide);
  const n1 = sideNormal(endSide);
  const span = Math.sqrt(distanceSq(start, end));
  const k = Math.max(24, Math.min(180, span * 0.4));
  const obstacles = [...input.obstacles];
  const pad = ROUTE_MARGIN / 2;
  const s0 = { x: start.x + n0.x * ROUTE_MARGIN, y: start.y + n0.y * ROUTE_MARGIN };
  const s1 = { x: end.x + n1.x * ROUTE_MARGIN, y: end.y + n1.y * ROUTE_MARGIN };
  if (!routed || ortho.length <= 4 || clearSight(s0, s1, obstacles, pad)) {
    return curveRoute([[start, { x: start.x + n0.x * k, y: start.y + n0.y * k }, { x: end.x + n1.x * k, y: end.y + n1.y * k }, end]], routed);
  }
  // String-pull the orthogonal route, then smooth it through the remaining waypoints.
  const inner = ortho.slice(1, -1);
  const way: Point[] = [inner[0]!];
  let i = 0;
  while (i < inner.length - 1) {
    let j = inner.length - 1;
    while (j > i + 1 && !clearSight(inner[i]!, inner[j]!, obstacles, pad)) j--;
    way.push(inner[j]!);
    i = j;
  }
  const pts = [start, ...way, end];
  const segs: Array<[Point, Point, Point, Point]> = [];
  for (let s = 0; s < pts.length - 1; s++) {
    const p0 = pts[s]!;
    const p1 = pts[s + 1]!;
    const len = Math.sqrt(distanceSq(p0, p1));
    const prev = s === 0 ? { x: p0.x - n0.x * len, y: p0.y - n0.y * len } : pts[s - 1]!;
    const next = s === pts.length - 2 ? { x: p1.x - n1.x * len, y: p1.y - n1.y * len } : pts[s + 2]!;
    const c1 = { x: p0.x + (p1.x - prev.x) / 6, y: p0.y + (p1.y - prev.y) / 6 };
    const c2 = { x: p1.x - (next.x - p0.x) / 6, y: p1.y - (next.y - p0.y) / 6 };
    segs.push([p0, c1, c2, p1]);
  }
  return curveRoute(segs, routed);
}

function dirSide(from: Point, to: Point): Side {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "e" : "w";
  return dy >= 0 ? "s" : "n";
}

// ---- self loops --------------------------------------------------------------------------------------

function selfLoop(input: RouteInput): Route {
  const r = input.from.rect;
  const side = input.from.side;
  const a1 = input.from.at;
  const a2 = input.to.side === side && input.to.at !== a1 ? input.to.at : Math.min(0.95, a1 + 0.35);
  const p1 = shapeSidePoint(input.from.shape, r, side, a1);
  const p2 = shapeSidePoint(input.from.shape, r, side, a2);
  const n = sideNormal(side);
  const out = 26;
  if (input.kind === "curved") {
    return curveRoute([[p1, { x: p1.x + n.x * out * 1.6, y: p1.y + n.y * out * 1.6 }, { x: p2.x + n.x * out * 1.6, y: p2.y + n.y * out * 1.6 }, p2]], true);
  }
  const q1 = { x: p1.x + n.x * out, y: p1.y + n.y * out };
  const q2 = { x: p2.x + n.x * out, y: p2.y + n.y * out };
  if (side === "e" || side === "w") q2.x = q1.x;
  else q2.y = q1.y;
  return polylineRoute(input.kind, [p1, q1, q2, p2], true);
}

/** Bounds of a route grown to include its markers and label slack. */
export function routeBounds(route: Route, pad = 10): Bounds {
  return expandBounds(route.bounds, pad);
}

/** For tests and diagnostics: does any segment of the polyline pass through a rectangle's interior? */
export function polylineCrossesRects(points: readonly Point[], rects: readonly Rect[]): boolean {
  for (let i = 1; i < points.length; i++) {
    for (const r of rects) if (segmentCrossesRect(points[i - 1]!, points[i]!, r)) return true;
  }
  return false;
}
