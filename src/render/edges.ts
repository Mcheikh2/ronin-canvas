// Connectors: line styles, end markers and labels, on the canvas and in SVG.

import { pointAlongPolyline } from "../core/geometry.ts";
import type { Route } from "../core/routing.ts";
import { pathToSvg, tracePath } from "../core/shapes.ts";
import { flowText, type TextRun } from "../core/text/layout.ts";
import { EDGE_LABEL_FONT } from "../core/text/label.ts";
import type { Measurer } from "../core/text/measure.ts";
import type { CanvasEdge, Marker, Point } from "../core/types.ts";
import type { DrawEnv } from "./draw-env.ts";
import { esc, n, svgRuns } from "./svg.ts";
import { PALETTE } from "./theme.ts";

export { EDGE_LABEL_FONT };
const MARK_L = 9;
const MARK_W = 7;
const CIRCLE_R = 3.6;

export function edgeWidth(edge: CanvasEdge): number {
  return edge.line === "thick" ? 2.4 : 1.1;
}

function dashFor(edge: CanvasEdge, unit: (px: number) => number): number[] {
  if (edge.line === "dashed") return [unit(7), unit(4)];
  if (edge.line === "dotted") return [unit(1.6), unit(3)];
  return [];
}

export interface EdgeLabel {
  x: number;
  y: number;
  w: number;
  h: number;
  runs: TextRun[];
}

/** Where a label sits: the middle of the longest straight segment (clear of corners), or the middle of a curve. */
export function labelAnchor(route: Route): Point {
  if (route.kind === "curved" || route.points.length < 2) return pointAlongPolyline(route.points, 0.5).point;
  let best = 0;
  let at = route.points[0]!;
  for (let i = 1; i < route.points.length; i++) {
    const a = route.points[i - 1]!;
    const b = route.points[i]!;
    const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (len > best + 0.5) {
      best = len;
      at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }
  return at;
}

export function edgeLabel(edge: CanvasEdge, route: Route, m: Measurer): EdgeLabel | null {
  if (!edge.label) return null;
  const mid = labelAnchor(route);
  const r = flowText([{ text: edge.label, font: EDGE_LABEL_FONT, ink: "ink2" }], m, { x: 0, y: 0, maxWidth: 180, lineHeight: 1.25, align: "center" });
  if (r.runs.length === 0) return null;
  // The runs are centred in maxWidth; the box hugs the text itself.
  const minX = Math.min(...r.runs.map((x) => x.x));
  const w = Math.max(...r.runs.map((x) => x.x + x.w)) - minX;
  const padX = 4;
  const padY = 2;
  const box = { x: mid.x - w / 2 - padX, y: mid.y - r.bottom / 2 - padY, w: w + 2 * padX, h: r.bottom + 2 * padY };
  const runs = r.runs.map((run) => ({ ...run, x: run.x - minX + box.x + padX, y: run.y + box.y + padY }));
  return { ...box, runs };
}

function markerPoints(at: Point, angle: number): { tip: Point; left: Point; right: Point; back: Point } {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const back = { x: at.x - dx * MARK_L, y: at.y - dy * MARK_L };
  const px = -dy * (MARK_W / 2);
  const py = dx * (MARK_W / 2);
  return { tip: at, left: { x: back.x + px, y: back.y + py }, right: { x: back.x - px, y: back.y - py }, back };
}

function drawMarker(env: DrawEnv, at: Point, angle: number, kind: Marker, color: string, width: number): void {
  if (kind === "none") return;
  const { ctx } = env;
  const p = markerPoints(at, angle);
  ctx.setLineDash([]);
  if (kind === "arrow") {
    ctx.beginPath();
    ctx.moveTo(p.tip.x, p.tip.y);
    ctx.lineTo(p.left.x, p.left.y);
    ctx.lineTo(p.right.x, p.right.y);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  } else if (kind === "open") {
    ctx.beginPath();
    ctx.moveTo(p.left.x, p.left.y);
    ctx.lineTo(p.tip.x, p.tip.y);
    ctx.lineTo(p.right.x, p.right.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  } else if (kind === "circle") {
    const c = { x: at.x - Math.cos(angle) * CIRCLE_R, y: at.y - Math.sin(angle) * CIRCLE_R };
    ctx.beginPath();
    ctx.arc(c.x, c.y, CIRCLE_R, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.vellum;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  } else if (kind === "cross") {
    const c = { x: at.x - Math.cos(angle) * 6, y: at.y - Math.sin(angle) * 6 };
    const s = 3.6;
    ctx.beginPath();
    ctx.moveTo(c.x - s, c.y - s);
    ctx.lineTo(c.x + s, c.y + s);
    ctx.moveTo(c.x - s, c.y + s);
    ctx.lineTo(c.x + s, c.y - s);
    ctx.strokeStyle = color;
    ctx.lineWidth = width * 1.2;
    ctx.stroke();
  }
}

/**
 * Draws a connector. `ground` is the colour under its label (the sheet, lightened by filled frames below):
 * the label's box is painted in it to break the line without showing as a patch.
 */
export function drawEdge(env: DrawEnv, edge: CanvasEdge, route: Route, color: string = PALETTE.ink, extraWidth = 0, withLabel = true, ground: string = PALETTE.vellum): void {
  const { ctx } = env;
  const width = env.line(edgeWidth(edge) + extraWidth);
  ctx.beginPath();
  tracePath(ctx, route.path);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = "miter";
  ctx.lineCap = "butt";
  ctx.setLineDash(dashFor(edge, env.line));
  ctx.stroke();
  ctx.setLineDash([]);
  drawMarker(env, route.end, route.endAngle, edge.endMarker, color, width);
  drawMarker(env, route.start, route.startAngle, edge.startMarker, color, width);
  if (withLabel && edge.label && 11 * env.zoom >= 5) {
    const label = edgeLabel(edge, route, env.m);
    if (label) {
      ctx.fillStyle = ground;
      ctx.fillRect(label.x, label.y, label.w, label.h);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      for (const r of label.runs) {
        env.setFont(r.font);
        ctx.fillStyle = PALETTE.ink2;
        ctx.fillText(r.text, r.x, r.y);
      }
    }
  }
}

/**
 * Connectors drawn together: one stroke per line style and one fill for every arrowhead. Used when
 * connector labels are hidden (zoomed out), where per-connector state changes dominated the frame; the
 * pixels are the same as drawing them one by one in ink. Other marker kinds are drawn one by one.
 */
export class EdgeBatch {
  private lines = new Map<string, { path: Path2D; width: number; dash: number[] }>();
  private arrows: Path2D | null = null;
  private rest: Array<{ at: Point; angle: number; kind: Marker; width: number }> = [];

  add(env: DrawEnv, edge: CanvasEdge, route: Route): void {
    const width = env.line(edgeWidth(edge));
    const dash = dashFor(edge, env.line);
    const key = `${width}|${dash.join(",")}`;
    let g = this.lines.get(key);
    if (!g) {
      g = { path: new Path2D(), width, dash };
      this.lines.set(key, g);
    }
    tracePath(g.path, route.path);
    this.marker(route.end, route.endAngle, edge.endMarker, width);
    this.marker(route.start, route.startAngle, edge.startMarker, width);
  }

  private marker(at: Point, angle: number, kind: Marker, width: number): void {
    if (kind === "none") return;
    if (kind !== "arrow") {
      this.rest.push({ at, angle, kind, width });
      return;
    }
    const p = markerPoints(at, angle);
    this.arrows ??= new Path2D();
    this.arrows.moveTo(p.tip.x, p.tip.y);
    this.arrows.lineTo(p.left.x, p.left.y);
    this.arrows.lineTo(p.right.x, p.right.y);
    this.arrows.closePath();
  }

  flush(env: DrawEnv): void {
    const { ctx } = env;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineJoin = "miter";
    ctx.lineCap = "butt";
    for (const g of this.lines.values()) {
      ctx.lineWidth = g.width;
      ctx.setLineDash(g.dash);
      ctx.stroke(g.path);
    }
    ctx.setLineDash([]);
    if (this.arrows) {
      ctx.fillStyle = PALETTE.ink;
      ctx.fill(this.arrows);
    }
    for (const m of this.rest) drawMarker(env, m.at, m.angle, m.kind, PALETTE.ink, m.width);
    this.lines.clear();
    this.arrows = null;
    this.rest = [];
  }
}

function svgMarker(at: Point, angle: number, kind: Marker, color: string, width: number): string {
  if (kind === "none") return "";
  const p = markerPoints(at, angle);
  if (kind === "arrow") return `<path d="M${n(p.tip.x)} ${n(p.tip.y)}L${n(p.left.x)} ${n(p.left.y)}L${n(p.right.x)} ${n(p.right.y)}Z" fill="${color}"/>`;
  if (kind === "open") return `<path d="M${n(p.left.x)} ${n(p.left.y)}L${n(p.tip.x)} ${n(p.tip.y)}L${n(p.right.x)} ${n(p.right.y)}" fill="none" stroke="${color}" stroke-width="${n(width)}"/>`;
  if (kind === "circle") {
    const c = { x: at.x - Math.cos(angle) * CIRCLE_R, y: at.y - Math.sin(angle) * CIRCLE_R };
    return `<circle cx="${n(c.x)}" cy="${n(c.y)}" r="${CIRCLE_R}" fill="${PALETTE.vellum}" stroke="${color}" stroke-width="${n(width)}"/>`;
  }
  const c = { x: at.x - Math.cos(angle) * 6, y: at.y - Math.sin(angle) * 6 };
  const s = 3.6;
  return `<path d="M${n(c.x - s)} ${n(c.y - s)}L${n(c.x + s)} ${n(c.y + s)}M${n(c.x - s)} ${n(c.y + s)}L${n(c.x + s)} ${n(c.y - s)}" stroke="${color}" stroke-width="${n(width * 1.2)}"/>`;
}

export function edgeSvg(edge: CanvasEdge, route: Route, m: Measurer, ground: string = PALETTE.vellum): string {
  const width = edgeWidth(edge);
  const dash = edge.line === "dashed" ? ' stroke-dasharray="7 4"' : edge.line === "dotted" ? ' stroke-dasharray="1.6 3"' : "";
  let out = `<path d="${pathToSvg(route.path)}" fill="none" stroke="${PALETTE.ink}" stroke-width="${n(width)}"${dash}/>`;
  out += svgMarker(route.end, route.endAngle, edge.endMarker, PALETTE.ink, width);
  out += svgMarker(route.start, route.startAngle, edge.startMarker, PALETTE.ink, width);
  const label = edgeLabel(edge, route, m);
  if (label) {
    out += `<rect x="${n(label.x)}" y="${n(label.y)}" width="${n(label.w)}" height="${n(label.h)}" fill="${ground}"/>`;
    out += svgRuns(label.runs, 0, 0, PALETTE.ink2);
  }
  return `<g data-edge="${esc(edge.id)}">${out}</g>`;
}
