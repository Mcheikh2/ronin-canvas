// Shape outlines for box nodes, as path commands that both the canvas renderer and the SVG exporter use.
// Curves are cubic Béziers only (no arcs), so one path description serves both outputs exactly.

import type { Point, Rect, Side } from "./types.ts";

export type ShapeKind =
  | "rect"
  | "chamfer"
  | "stadium"
  | "subroutine"
  | "cylinder"
  | "circle"
  | "doublecircle"
  | "asymmetric"
  | "diamond"
  | "hexagon"
  | "parallelogram"
  | "parallelogram-alt"
  | "trapezoid"
  | "trapezoid-alt"
  | "document";

export const SHAPE_KINDS: readonly ShapeKind[] = [
  "rect",
  "chamfer",
  "stadium",
  "subroutine",
  "cylinder",
  "circle",
  "doublecircle",
  "asymmetric",
  "diamond",
  "hexagon",
  "parallelogram",
  "parallelogram-alt",
  "trapezoid",
  "trapezoid-alt",
  "document",
];

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: "Rectangle",
  chamfer: "Chamfered",
  stadium: "Stadium",
  subroutine: "Subroutine",
  cylinder: "Store (cylinder)",
  circle: "Circle",
  doublecircle: "Double circle",
  asymmetric: "Flag",
  diamond: "Decision",
  hexagon: "Hexagon",
  parallelogram: "Input / output",
  "parallelogram-alt": "Input / output (left)",
  trapezoid: "Trapezoid",
  "trapezoid-alt": "Trapezoid (inverted)",
  document: "Document",
};

export function isShapeKind(v: unknown): v is ShapeKind {
  return typeof v === "string" && (SHAPE_KINDS as readonly string[]).includes(v);
}

export type PathCmd =
  | { op: "M"; x: number; y: number }
  | { op: "L"; x: number; y: number }
  | { op: "C"; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: "Z" };

const K = 0.5522847498; // cubic approximation of a quarter circle

function ellipse(cx: number, cy: number, rx: number, ry: number): PathCmd[] {
  return [
    { op: "M", x: cx + rx, y: cy },
    { op: "C", x1: cx + rx, y1: cy + ry * K, x2: cx + rx * K, y2: cy + ry, x: cx, y: cy + ry },
    { op: "C", x1: cx - rx * K, y1: cy + ry, x2: cx - rx, y2: cy + ry * K, x: cx - rx, y: cy },
    { op: "C", x1: cx - rx, y1: cy - ry * K, x2: cx - rx * K, y2: cy - ry, x: cx, y: cy - ry },
    { op: "C", x1: cx + rx * K, y1: cy - ry, x2: cx + rx, y2: cy - ry * K, x: cx + rx, y: cy },
    { op: "Z" },
  ];
}

function polygon(points: Point[]): PathCmd[] {
  const out: PathCmd[] = [];
  points.forEach((p, i) => out.push({ op: i === 0 ? "M" : "L", x: p.x, y: p.y }));
  out.push({ op: "Z" });
  return out;
}

function cylinderCap(r: Rect): number {
  return Math.min(r.h * 0.18, 14);
}

/** The outline polygon (curves sampled), used for intersections and hit tests. */
export function shapePolygon(shape: ShapeKind, r: Rect): Point[] {
  const { x, y, w, h } = r;
  const cx = x + w / 2;
  const cy = y + h / 2;
  switch (shape) {
    case "diamond":
      return [
        { x: cx, y },
        { x: x + w, y: cy },
        { x: cx, y: y + h },
        { x, y: cy },
      ];
    case "hexagon": {
      const s = Math.min(w * 0.25, h * 0.5);
      return [
        { x: x + s, y },
        { x: x + w - s, y },
        { x: x + w, y: cy },
        { x: x + w - s, y: y + h },
        { x: x + s, y: y + h },
        { x, y: cy },
      ];
    }
    case "parallelogram":
    case "parallelogram-alt": {
      const s = Math.min(w * 0.2, h * 0.6);
      return shape === "parallelogram"
        ? [{ x: x + s, y }, { x: x + w, y }, { x: x + w - s, y: y + h }, { x, y: y + h }]
        : [{ x, y }, { x: x + w - s, y }, { x: x + w, y: y + h }, { x: x + s, y: y + h }];
    }
    case "trapezoid":
    case "trapezoid-alt": {
      const s = Math.min(w * 0.2, h * 0.6);
      return shape === "trapezoid"
        ? [{ x: x + s, y }, { x: x + w - s, y }, { x: x + w, y: y + h }, { x, y: y + h }]
        : [{ x, y }, { x: x + w, y }, { x: x + w - s, y: y + h }, { x: x + s, y: y + h }];
    }
    case "asymmetric": {
      const s = Math.min(w * 0.18, h * 0.5);
      return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x: x + s, y: cy }];
    }
    case "chamfer": {
      const c = Math.min(8, w / 4, h / 4);
      return [
        { x: x + c, y },
        { x: x + w - c, y },
        { x: x + w, y: y + c },
        { x: x + w, y: y + h - c },
        { x: x + w - c, y: y + h },
        { x: x + c, y: y + h },
        { x, y: y + h - c },
        { x, y: y + c },
      ];
    }
    case "circle":
    case "doublecircle":
    case "stadium": {
      const pts: Point[] = [];
      if (shape === "stadium") {
        const rr = Math.min(h / 2, w / 2);
        for (let i = 0; i <= 12; i++) {
          const a = -Math.PI / 2 + (Math.PI * i) / 12;
          pts.push({ x: x + w - rr + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
        }
        for (let i = 0; i <= 12; i++) {
          const a = Math.PI / 2 + (Math.PI * i) / 12;
          pts.push({ x: x + rr + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
        }
        return pts;
      }
      for (let i = 0; i < 32; i++) {
        const a = (Math.PI * 2 * i) / 32;
        pts.push({ x: cx + Math.cos(a) * (w / 2), y: cy + Math.sin(a) * (h / 2) });
      }
      return pts;
    }
    default:
      return [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ];
  }
}

/** The outline to fill and stroke. */
export function shapePath(shape: ShapeKind, r: Rect): PathCmd[] {
  const { x, y, w, h } = r;
  switch (shape) {
    case "circle":
    case "doublecircle":
      return ellipse(x + w / 2, y + h / 2, w / 2, h / 2);
    case "stadium": {
      const rr = Math.min(h / 2, w / 2);
      const cy = y + h / 2;
      return [
        { op: "M", x: x + rr, y },
        { op: "L", x: x + w - rr, y },
        { op: "C", x1: x + w - rr + rr * K, y1: y, x2: x + w, y2: cy - rr * K, x: x + w, y: cy },
        { op: "C", x1: x + w, y1: cy + rr * K, x2: x + w - rr + rr * K, y2: y + h, x: x + w - rr, y: y + h },
        { op: "L", x: x + rr, y: y + h },
        { op: "C", x1: x + rr - rr * K, y1: y + h, x2: x, y2: cy + rr * K, x, y: cy },
        { op: "C", x1: x, y1: cy - rr * K, x2: x + rr - rr * K, y2: y, x: x + rr, y },
        { op: "Z" },
      ];
    }
    case "cylinder": {
      const c = cylinderCap(r);
      const rx = w / 2;
      const cx = x + w / 2;
      return [
        { op: "M", x, y: y + c },
        { op: "C", x1: x, y1: y + c - c * K, x2: cx - rx * K, y2: y, x: cx, y },
        { op: "C", x1: cx + rx * K, y1: y, x2: x + w, y2: y + c - c * K, x: x + w, y: y + c },
        { op: "L", x: x + w, y: y + h - c },
        { op: "C", x1: x + w, y1: y + h - c + c * K, x2: cx + rx * K, y2: y + h, x: cx, y: y + h },
        { op: "C", x1: cx - rx * K, y1: y + h, x2: x, y2: y + h - c + c * K, x, y: y + h - c },
        { op: "Z" },
      ];
    }
    case "document": {
      const wave = Math.min(h * 0.12, 10);
      return [
        { op: "M", x, y },
        { op: "L", x: x + w, y },
        { op: "L", x: x + w, y: y + h - wave },
        { op: "C", x1: x + w * 0.75, y1: y + h - wave * 2.4, x2: x + w * 0.25, y2: y + h + wave * 0.4, x, y: y + h - wave },
        { op: "Z" },
      ];
    }
    default:
      return polygon(shapePolygon(shape, r));
  }
}

/** Extra strokes drawn over the outline (no fill): the cylinder's front lip, the subroutine bars. */
export function shapeDetail(shape: ShapeKind, r: Rect): PathCmd[] {
  const { x, y, w, h } = r;
  switch (shape) {
    case "cylinder": {
      const c = cylinderCap(r);
      const rx = w / 2;
      const cx = x + w / 2;
      return [
        { op: "M", x, y: y + c },
        { op: "C", x1: x, y1: y + c + c * K, x2: cx - rx * K, y2: y + 2 * c, x: cx, y: y + 2 * c },
        { op: "C", x1: cx + rx * K, y1: y + 2 * c, x2: x + w, y2: y + c + c * K, x: x + w, y: y + c },
      ];
    }
    case "subroutine": {
      const inset = Math.min(8, w / 8);
      return [
        { op: "M", x: x + inset, y },
        { op: "L", x: x + inset, y: y + h },
        { op: "M", x: x + w - inset, y },
        { op: "L", x: x + w - inset, y: y + h },
      ];
    }
    case "doublecircle": {
      const g = Math.min(5, w / 10, h / 10);
      return ellipse(x + w / 2, y + h / 2, w / 2 - g, h / 2 - g);
    }
    default:
      return [];
  }
}

/** The area where a label fits inside the shape. */
export function shapeTextArea(shape: ShapeKind, r: Rect): Rect {
  const { x, y, w, h } = r;
  switch (shape) {
    case "diamond":
      return { x: x + w * 0.22, y: y + h * 0.22, w: w * 0.56, h: h * 0.56 };
    case "circle":
    case "doublecircle":
      return { x: x + w * 0.15, y: y + h * 0.15, w: w * 0.7, h: h * 0.7 };
    case "hexagon":
    case "parallelogram":
    case "parallelogram-alt":
    case "trapezoid":
    case "trapezoid-alt": {
      const s = Math.min(w * 0.2, h * 0.6);
      return { x: x + s, y, w: Math.max(4, w - 2 * s), h };
    }
    case "cylinder": {
      const c = cylinderCap(r);
      return { x, y: y + 2 * c, w, h: Math.max(4, h - 3 * c) };
    }
    case "subroutine": {
      const inset = Math.min(8, w / 8);
      return { x: x + inset, y, w: w - 2 * inset, h };
    }
    case "asymmetric": {
      const s = Math.min(w * 0.18, h * 0.5);
      return { x: x + s, y, w: w - s, h };
    }
    case "document":
      return { x, y, w, h: h - Math.min(h * 0.12, 10) };
    default:
      return r;
  }
}

/** Where a ray from the centre towards `toward` leaves the shape. */
export function boundaryPoint(shape: ShapeKind, r: Rect, toward: Point): Point {
  const c = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const poly = shapePolygon(shape, r);
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const t = raySegment(c.x, c.y, dx, dy, a, b);
    if (t !== null && t < best) best = t;
  }
  if (!Number.isFinite(best)) return c;
  return { x: c.x + dx * best, y: c.y + dy * best };
}

function raySegment(ox: number, oy: number, dx: number, dy: number, a: Point, b: Point): number | null {
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const denom = dx * ey - dy * ex;
  if (Math.abs(denom) < 1e-12) return null;
  const t = ((a.x - ox) * ey - (a.y - oy) * ex) / denom;
  const u = ((a.x - ox) * dy - (a.y - oy) * dx) / denom;
  if (t < 0 || u < -1e-9 || u > 1 + 1e-9) return null;
  return t;
}

/**
 * The attachment point on a side of a shape: the outermost point of the outline on the line through the
 * side's point at `at`, so ports sit on slanted or curved edges, not on the bounding box.
 */
export function shapeSidePoint(shape: ShapeKind, r: Rect, side: Side, at = 0.5): Point {
  const horizontal = side === "e" || side === "w";
  const coord = horizontal ? r.y + r.h * at : r.x + r.w * at;
  const poly = shapePolygon(shape, r);
  let best: number | null = null;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const lo = horizontal ? Math.min(a.y, b.y) : Math.min(a.x, b.x);
    const hi = horizontal ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
    if (coord < lo - 1e-9 || coord > hi + 1e-9) continue;
    let v: number;
    if (horizontal) {
      if (Math.abs(b.y - a.y) < 1e-12) v = side === "e" ? Math.max(a.x, b.x) : Math.min(a.x, b.x);
      else v = a.x + ((coord - a.y) / (b.y - a.y)) * (b.x - a.x);
    } else {
      if (Math.abs(b.x - a.x) < 1e-12) v = side === "s" ? Math.max(a.y, b.y) : Math.min(a.y, b.y);
      else v = a.y + ((coord - a.x) / (b.x - a.x)) * (b.y - a.y);
    }
    if (best === null || ((side === "e" || side === "s") ? v > best : v < best)) best = v;
  }
  if (best === null) {
    return horizontal ? { x: side === "e" ? r.x + r.w : r.x, y: coord } : { x: coord, y: side === "s" ? r.y + r.h : r.y };
  }
  return horizontal ? { x: best, y: coord } : { x: coord, y: best };
}

export function pathToSvg(cmds: readonly PathCmd[], round = 2): string {
  const f = (v: number) => {
    const s = v.toFixed(round);
    return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
  };
  let d = "";
  for (const c of cmds) {
    if (c.op === "Z") d += "Z";
    else if (c.op === "C") d += `C${f(c.x1)} ${f(c.y1)} ${f(c.x2)} ${f(c.y2)} ${f(c.x)} ${f(c.y)}`;
    else d += `${c.op}${f(c.x)} ${f(c.y)}`;
  }
  return d;
}

/** Replays path commands on anything with the CanvasPath interface (a context or a Path2D). */
export function tracePath(target: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void; closePath(): void }, cmds: readonly PathCmd[]): void {
  for (const c of cmds) {
    if (c.op === "M") target.moveTo(c.x, c.y);
    else if (c.op === "L") target.lineTo(c.x, c.y);
    else if (c.op === "C") target.bezierCurveTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y);
    else target.closePath();
  }
}
