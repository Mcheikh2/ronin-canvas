// Draws the document content that falls inside a world rectangle. Used for the screen (full frames,
// dirty regions and the strips uncovered by a pan) and for PNG export, so all of them look the same.
//
// Level of detail: below FAR_ZOOM everything is drawn as batched outlines (one fill and one stroke for all
// nodes, one stroke for all connectors) without text; above it, nodes smaller than SMALL_PX on screen are
// batched the same way, and the rest are drawn in full by their node type.

import { drawnUnderConnectors } from "../core/builtin-specs.ts";
import type { NodeTypeRegistry } from "../core/registry.ts";
import type { Bounds, CanvasEdge, CanvasNode, Id } from "../core/types.ts";
import type { Route } from "../core/routing.ts";
import { drawEdge, EdgeBatch, labelAnchor } from "./edges.ts";
import type { DrawEnv } from "./draw-env.ts";
import { unknownType, type NodeTypeDefinition } from "./node-types.ts";
import type { Scene } from "./scene.ts";
import { PALETTE, underFrames } from "./theme.ts";

export const FAR_ZOOM = 0.2;
const SMALL_PX = 7;

export interface WorldDrawOptions {
  hidden?: ReadonlySet<Id>;
  /** Milliseconds this pass may spend computing new connector routes (Infinity for exports). */
  routeBudgetMs: number;
  /** Treat as far zoom (batched outlines only). */
  far: boolean;
  /** Colour of the sheet under the drawing (#rrggbb); connector labels are boxed in it. Default: vellum. */
  sheet?: string;
}

export interface WorldDrawStats {
  nodes: number;
  edges: number;
  batched: number;
  routesComputed: number;
  pendingRoutes: Bounds[];
}

const unknownCache = new Map<string, NodeTypeDefinition>();

export function typeOf(types: NodeTypeRegistry<NodeTypeDefinition>, type: string): NodeTypeDefinition {
  const t = types.get(type);
  if (t) return t;
  let u = unknownCache.get(type);
  if (!u) {
    u = unknownType(type);
    unknownCache.set(type, u);
  }
  return u;
}

class Batch {
  fill = new Path2D();
  stroke = new Path2D();
  frames = new Path2D();
  tabs = new Path2D();
  greek = new Path2D();
  count = 0;
  empty = true;

  add(n: CanvasNode, zoom: number): void {
    this.empty = false;
    this.count++;
    if (n.type === "frame") {
      this.frames.rect(n.x, n.y, n.w, n.h);
      if (n.w * zoom > 30) this.tabs.rect(n.x, n.y, Math.min(n.w, 90), 18);
      return;
    }
    if (n.type === "text" || n.type === "lifeline") {
      if (n.type === "lifeline") this.stroke.rect(n.x, n.y, n.w, Math.min(n.h, 36));
      this.greek.rect(n.x, n.y + n.h * 0.35, n.w * 0.8, Math.max(1 / zoom, n.h * 0.12));
      return;
    }
    this.fill.rect(n.x, n.y, n.w, n.h);
    this.stroke.rect(n.x, n.y, n.w, n.h);
    if ((n.type === "note" || n.type === "code") && n.h * zoom > 6) {
      const lines = Math.min(6, Math.floor((n.h - 16) / 18));
      for (let i = 0; i < lines; i++) this.greek.rect(n.x + 10, n.y + 14 + i * 18, (n.w - 20) * (i % 3 === 2 ? 0.55 : 0.85), Math.max(1.2 / zoom, 3));
    }
  }

  flush(ctx: CanvasRenderingContext2D, zoom: number): void {
    if (this.empty) return;
    const hair = 1 / zoom;
    ctx.lineWidth = hair;
    ctx.setLineDash([]);
    ctx.strokeStyle = PALETTE.ink;
    ctx.stroke(this.frames);
    ctx.fillStyle = PALETTE.ink;
    ctx.fill(this.tabs);
    ctx.fillStyle = PALETTE.paper;
    ctx.fill(this.fill);
    ctx.stroke(this.stroke);
    ctx.fillStyle = "rgba(24, 33, 46, 0.30)";
    ctx.fill(this.greek);
    this.fill = new Path2D();
    this.stroke = new Path2D();
    this.frames = new Path2D();
    this.tabs = new Path2D();
    this.greek = new Path2D();
    this.empty = true;
  }
}

/**
 * The colour under a connector's label: `sheet` lightened by each paper-filled frame drawn below the label
 * (in the connector's layer or a lower one).
 */
export function labelGround(scene: Scene, edge: CanvasEdge, route: Route, sheet: string, hidden?: ReadonlySet<Id>): string {
  if (!edge.label) return sheet;
  const p = labelAnchor(route);
  const rank = scene.layerRank(edge.layer);
  let count = 0;
  for (const f of scene.nodesIn({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y })) {
    if (f.type !== "frame" || f.style.fill !== "paper" || hidden?.has(f.id) || !scene.isLayerVisible(f.layer)) continue;
    if (scene.layerRank(f.layer) > rank) continue;
    if (p.x >= f.x && p.x <= f.x + f.w && p.y >= f.y && p.y <= f.y + f.h) count++;
  }
  return underFrames(sheet, count);
}

export function drawWorld(scene: Scene, types: NodeTypeRegistry<NodeTypeDefinition>, env: DrawEnv, bounds: Bounds, opts: WorldDrawOptions): WorldDrawStats {
  const { ctx, zoom } = env;
  const hidden = opts.hidden;
  const stats: WorldDrawStats = { nodes: 0, edges: 0, batched: 0, routesComputed: 0, pendingRoutes: [] };
  const nodes = scene.nodesIn(bounds);
  const edges = scene.edgesIn(bounds);
  const store = scene.store;

  if (opts.far) {
    // One pass: connectors first (straight, between centres), then every node as an outline.
    const lines = new Path2D();
    let edgeCount = 0;
    for (const e of edges) {
      if (hidden?.has(e.id)) continue;
      const a = store.nodes.get(e.from.node);
      const b = store.nodes.get(e.to.node);
      if (!a || !b) continue;
      lines.moveTo(a.x + a.w / 2, a.y + a.h / 2);
      lines.lineTo(b.x + b.w / 2, b.y + b.h / 2);
      edgeCount++;
    }
    ctx.strokeStyle = "rgba(24, 33, 46, 0.35)";
    ctx.lineWidth = 1 / zoom;
    ctx.setLineDash([]);
    ctx.stroke(lines);
    const batch = new Batch();
    scene.sortNodes(nodes);
    for (const n of nodes) if (!hidden?.has(n.id)) batch.add(n, zoom);
    batch.flush(ctx, zoom);
    stats.nodes = batch.count;
    stats.batched = batch.count;
    stats.edges = edgeCount;
    return stats;
  }

  const layerCount = store.layers.length;
  const nodeBuckets: CanvasNode[][] = Array.from({ length: layerCount }, () => []);
  const edgeBuckets: CanvasEdge[][] = Array.from({ length: layerCount }, () => []);
  for (const n of nodes) {
    if (hidden?.has(n.id)) continue;
    const rank = scene.layerRank(n.layer);
    if (rank >= 0) nodeBuckets[rank]!.push(n);
  }
  for (const e of edges) {
    if (hidden?.has(e.id)) continue;
    const rank = scene.layerRank(e.layer);
    if (rank >= 0) edgeBuckets[rank]!.push(e);
  }

  let routeTime = 0;
  const batch = new Batch();
  // Straight stand-ins for connectors not routed yet, stroked once per layer.
  let standIns: Path2D | null = null;
  // Without labels (zoomed out) connectors are stroked together.
  const edgeBatch = 11 * zoom < 5 ? new EdgeBatch() : null;
  for (let li = 0; li < layerCount; li++) {
    const bucket = nodeBuckets[li]!;
    if (bucket.length === 0 && edgeBuckets[li]!.length === 0) continue;
    scene.sortNodes(bucket);
    let i = 0;
    // Frames and lifelines first, below the connectors.
    for (; i < bucket.length && drawnUnderConnectors(bucket[i]!.type); i++) {
      const f = bucket[i]!;
      if (Math.min(f.w, f.h) * zoom < SMALL_PX) batch.add(f, zoom);
      else typeOf(types, f.type).draw(f, env);
      stats.nodes++;
    }
    batch.flush(ctx, zoom);
    // Connectors.
    const layerEdges = edgeBuckets[li]!.sort((a, b) => a.z - b.z);
    for (const e of layerEdges) {
      const a = store.nodes.get(e.from.node);
      const b = store.nodes.get(e.to.node);
      if (!a || !b) continue;
      let route = scene.cachedRoute(e);
      if (!route) {
        if (routeTime < opts.routeBudgetMs) {
          const t0 = performance.now();
          route = scene.route(e);
          routeTime += performance.now() - t0;
          stats.routesComputed++;
        } else {
          // Out of budget this frame: a straight stand-in now, the routed line on a following frame.
          stats.pendingRoutes.push(scene.estimateEdgeBounds(e));
          standIns ??= new Path2D();
          standIns.moveTo(a.x + a.w / 2, a.y + a.h / 2);
          standIns.lineTo(b.x + b.w / 2, b.y + b.h / 2);
          continue;
        }
      }
      if (edgeBatch) edgeBatch.add(env, e, route);
      else drawEdge(env, e, route, PALETTE.ink, 0, true, labelGround(scene, e, route, opts.sheet ?? PALETTE.vellum, hidden));
      stats.edges++;
    }
    edgeBatch?.flush(env);
    if (standIns) {
      ctx.strokeStyle = "rgba(24, 33, 46, 0.35)";
      ctx.lineWidth = env.line(1);
      ctx.setLineDash([]);
      ctx.stroke(standIns);
      standIns = null;
    }
    // Other nodes.
    for (; i < bucket.length; i++) {
      const n = bucket[i]!;
      if (Math.min(n.w, n.h) * zoom < SMALL_PX) {
        batch.add(n, zoom);
        stats.batched++;
      } else {
        typeOf(types, n.type).draw(n, env);
      }
      stats.nodes++;
    }
    batch.flush(ctx, zoom);
  }
  return stats;
}
