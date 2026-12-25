// Hit testing in world coordinates: which node, connector, handle or port is under the pointer. Uses the
// scene's spatial indexes, so it costs the same in a drawing of 50 or 50,000 items.

import { distanceToSegment, sidePoint } from "../core/geometry.ts";
import type { Bounds, CanvasEdge, CanvasNode, Id, Point, Side } from "../core/types.ts";
import type { Scene } from "../render/scene.ts";

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
export const SIDES: readonly Side[] = ["n", "e", "s", "w"];

const FRAME_TAB_H = 18;

function pointBounds(p: Point, r: number): Bounds {
  return { minX: p.x - r, minY: p.y - r, maxX: p.x + r, maxY: p.y + r };
}

function editableLayer(scene: Scene, layer: Id): boolean {
  const l = scene.store.layerById(layer);
  return !!l && l.visible && !l.locked;
}

/**
 * The topmost selectable node under `p`. Frames are picked by their title tab or their border band, so a
 * drag inside a frame selects what is in it.
 */
export function hitNode(scene: Scene, p: Point, zoom: number, opts: { includeLocked?: boolean } = {}): CanvasNode | null {
  const tol = 4 / zoom;
  const band = 6 / zoom;
  const candidates = scene.nodesIn(pointBounds(p, tol)).filter((n) => opts.includeLocked || editableLayer(scene, n.layer));
  scene.sortNodes(candidates);
  for (let i = candidates.length - 1; i >= 0; i--) {
    const n = candidates[i]!;
    const inside = p.x >= n.x - tol && p.x <= n.x + n.w + tol && p.y >= n.y - tol && p.y <= n.y + n.h + tol;
    if (!inside) continue;
    if (n.type === "frame") {
      const onTab = p.y <= n.y + FRAME_TAB_H && p.x <= n.x + Math.min(n.w, 220);
      const onBorder = p.x < n.x + band || p.x > n.x + n.w - band || p.y < n.y + band || p.y > n.y + n.h - band;
      if (onTab || onBorder) return n;
      continue;
    }
    if (n.type === "lifeline") {
      // The head box, or near the dashed line.
      const onHead = p.y <= n.y + 36;
      const onLine = Math.abs(p.x - (n.x + n.w / 2)) <= 8 / zoom;
      if (onHead || onLine) return n;
      continue;
    }
    return n;
  }
  return null;
}

/** The connector whose drawn path passes within a few screen pixels of `p`. */
export function hitEdge(scene: Scene, p: Point, zoom: number): CanvasEdge | null {
  const tol = 6 / zoom;
  let best: CanvasEdge | null = null;
  let bestD = tol;
  for (const e of scene.edgesIn(pointBounds(p, tol))) {
    if (!editableLayer(scene, e.layer)) continue;
    const route = scene.cachedRoute(e) ?? scene.route(e);
    const pts = route.points;
    for (let i = 1; i < pts.length; i++) {
      const d = distanceToSegment(p, pts[i - 1]!, pts[i]!);
      if (d <= bestD) {
        bestD = d;
        best = e;
      }
    }
  }
  return best;
}

export function handlePoint(n: { x: number; y: number; w: number; h: number }, h: Handle): Point {
  const x = h.includes("w") ? n.x : h.includes("e") ? n.x + n.w : n.x + n.w / 2;
  const y = h.startsWith("n") ? n.y : h.startsWith("s") ? n.y + n.h : n.y + n.h / 2;
  return { x, y };
}

export function hitHandle(n: CanvasNode, p: Point, zoom: number): Handle | null {
  const r = 6 / zoom;
  for (const h of HANDLES) {
    const q = handlePoint(n, h);
    if (Math.abs(p.x - q.x) <= r && Math.abs(p.y - q.y) <= r) return h;
  }
  return null;
}

/** Port positions: the middle of each side, a little outside the outline. */
export function portPoint(n: CanvasNode, side: Side, zoom: number): Point {
  const q = sidePoint(n, side, 0.5);
  const out = 10 / zoom;
  return { x: q.x + (side === "e" ? out : side === "w" ? -out : 0), y: q.y + (side === "s" ? out : side === "n" ? -out : 0) };
}

export function hitPort(n: CanvasNode, p: Point, zoom: number): Side | null {
  const r = 7 / zoom;
  for (const s of SIDES) {
    const q = portPoint(n, s, zoom);
    if (Math.hypot(p.x - q.x, p.y - q.y) <= r) return s;
  }
  return null;
}

/** Nodes inside a rectangle: fully inside (window) or touching it (crossing), as in CAD tools. */
export function nodesInRect(scene: Scene, b: Bounds, crossing: boolean): CanvasNode[] {
  const out: CanvasNode[] = [];
  for (const n of scene.nodesIn(b)) {
    if (!editableLayer(scene, n.layer)) continue;
    const inside = n.x >= b.minX && n.y >= b.minY && n.x + n.w <= b.maxX && n.y + n.h <= b.maxY;
    if (crossing || inside) out.push(n);
  }
  return out;
}

export function edgesInRect(scene: Scene, b: Bounds): CanvasEdge[] {
  const out: CanvasEdge[] = [];
  for (const e of scene.edgesIn(b)) {
    if (!editableLayer(scene, e.layer)) continue;
    const route = scene.cachedRoute(e);
    if (!route) continue;
    const rb = route.bounds;
    if (rb.minX >= b.minX && rb.minY >= b.minY && rb.maxX <= b.maxX && rb.maxY <= b.maxY) out.push(e);
  }
  return out;
}
