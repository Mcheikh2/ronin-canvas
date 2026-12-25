// Scene: the document plus everything derived from it for drawing and hit testing — spatial indexes,
// draw order, connector routes and port positions. It listens to the store and turns each change set into
// the world regions that must be redrawn.

import { expandBounds, rectBounds, unionBounds } from "../core/geometry.ts";
import { attachRect, drawnUnderConnectors } from "../core/builtin-specs.ts";
import type { NodeTypeRegistry, NodeTypeSpec } from "../core/registry.ts";
import { chooseSides, routeEdge, ROUTE_MARGIN, type Route } from "../core/routing.ts";
import { isShapeKind, type ShapeKind } from "../core/shapes.ts";
import type { ChangeSet, ChangeSource, DocStore } from "../core/store.ts";
import type { Bounds, CanvasEdge, CanvasNode, Id, Rect, Side } from "../core/types.ts";
import { SpatialIndex } from "./spatial.ts";

interface CachedRoute {
  route: Route;
  from: CanvasNode;
  to: CanvasNode;
  edge: CanvasEdge;
  region: Bounds;
}

export interface Port {
  side: Side;
  at: number;
}

const MAX_OBSTACLES = 80;

export function nodeShape(n: CanvasNode): ShapeKind {
  const s = n.data["shape"];
  return n.type === "box" && isShapeKind(s) ? s : "rect";
}

export class Scene {
  readonly store: DocStore;
  readonly types: NodeTypeRegistry<NodeTypeSpec>;
  readonly nodeIndex = new SpatialIndex();
  readonly edgeIndex = new SpatialIndex();
  private readonly routes = new Map<Id, CachedRoute>();
  private readonly routeRegions = new SpatialIndex();
  private portCache = new Map<Id, { revision: number; ports: Map<Id, Port> }>();
  private layerOrder = new Map<Id, number>();
  /** Edges whose route was computed since the last call to takeFreshRouteBounds(). */
  private freshRouteBounds: Bounds[] = [];
  routeComputations = 0;

  constructor(store: DocStore, types: NodeTypeRegistry<NodeTypeSpec>) {
    this.store = store;
    this.types = types;
    this.rebuild();
  }

  // ---- indexing ----------------------------------------------------------------------------------------

  rebuild(): void {
    this.routes.clear();
    this.routeRegions.clear();
    this.portCache.clear();
    this.refreshLayerOrder();
    this.nodeIndex.load([...this.store.nodes.values()].map((n) => ({ id: n.id, ...rectBounds(n) })));
    this.edgeIndex.load([...this.store.edges.values()].map((e) => ({ id: e.id, ...this.estimateEdgeBounds(e) })));
  }

  private refreshLayerOrder(): void {
    this.layerOrder = new Map(this.store.layers.map((l, i) => [l.id, i]));
  }

  layerRank(layer: Id): number {
    return this.layerOrder.get(layer) ?? -1;
  }

  isLayerVisible(layer: Id): boolean {
    return this.store.layerById(layer)?.visible ?? false;
  }

  /** Applies a change set; returns the world regions that changed on screen. */
  apply(cs: ChangeSet, source: ChangeSource): { dirty: Bounds[]; full: boolean } {
    if (source === "load") {
      this.rebuild();
      return { dirty: [], full: true };
    }
    const dirty: Bounds[] = [];
    let full = false;
    if (cs.layers) {
      this.refreshLayerOrder();
      // Visibility, lock and order changes can affect everything on a layer: redraw all, re-route all.
      full = true;
      this.routes.clear();
      this.routeRegions.clear();
    }
    const touchedNodes = new Set<Id>();
    for (const [id, c] of cs.nodes) {
      touchedNodes.add(id);
      if (c.before) dirty.push(expandBounds(rectBounds(c.before), 4));
      if (c.after) {
        dirty.push(expandBounds(rectBounds(c.after), 4));
        this.nodeIndex.upsert(id, rectBounds(c.after));
      } else {
        this.nodeIndex.remove(id);
      }
      // Obstacles moved: routes passing near the old or new place must be recomputed.
      const geometryChanged = !c.before || !c.after || c.before.x !== c.after.x || c.before.y !== c.after.y || c.before.w !== c.after.w || c.before.h !== c.after.h || c.before.layer !== c.after.layer || c.before.type !== c.after.type;
      if (geometryChanged) {
        for (const b of [c.before, c.after]) {
          if (!b) continue;
          for (const hit of this.routeRegions.search(rectBounds(b))) this.invalidateRoute(hit.id, dirty);
        }
      }
    }
    // Connectors of changed nodes, and of their neighbours (port order depends on neighbour positions).
    const affectedEdges = new Set<Id>();
    for (const id of touchedNodes) {
      for (const e of this.store.edgesOf(id)) {
        affectedEdges.add(e);
        const edge = this.store.edges.get(e);
        if (!edge) continue;
        const other = edge.from.node === id ? edge.to.node : edge.from.node;
        for (const e2 of this.store.edgesOf(other)) affectedEdges.add(e2);
      }
    }
    for (const [id, c] of cs.edges) {
      affectedEdges.add(id);
      if (c.before) {
        const old = this.edgeIndex.get(id);
        if (old) dirty.push(old);
      }
      if (!c.after) {
        this.invalidateRoute(id, dirty);
        this.edgeIndex.remove(id);
      }
      for (const end of [c.before?.from.node, c.before?.to.node, c.after?.from.node, c.after?.to.node]) {
        if (!end) continue;
        for (const e2 of this.store.edgesOf(end)) affectedEdges.add(e2);
      }
    }
    for (const id of affectedEdges) {
      const edge = this.store.edges.get(id);
      this.invalidateRoute(id, dirty);
      if (edge) {
        const est = this.estimateEdgeBounds(edge);
        this.edgeIndex.upsert(id, est);
        dirty.push(est);
      }
    }
    if (cs.nodes.size || cs.edges.size) this.portCache.clear();
    return { dirty, full };
  }

  private invalidateRoute(id: Id, dirty: Bounds[]): void {
    const cached = this.routes.get(id);
    if (!cached) return;
    dirty.push(expandBounds(cached.route.bounds, 24));
    this.routes.delete(id);
    this.routeRegions.remove(id);
  }

  /** A conservative box for a connector that has not been routed yet. */
  estimateEdgeBounds(e: CanvasEdge): Bounds {
    const a = this.store.nodes.get(e.from.node);
    const b = this.store.nodes.get(e.to.node);
    if (!a || !b) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    const cached = this.routes.get(e.id);
    const base = unionBounds(rectBounds(a), rectBounds(b));
    return expandBounds(cached ? unionBounds(base, cached.route.bounds) : base, ROUTE_MARGIN * 2 + 24);
  }

  takeFreshRouteBounds(): Bounds[] {
    const out = this.freshRouteBounds;
    this.freshRouteBounds = [];
    return out;
  }

  // ---- queries -----------------------------------------------------------------------------------------

  /** Nodes whose bounds meet `b`, on visible layers. */
  nodesIn(b: Bounds): CanvasNode[] {
    const out: CanvasNode[] = [];
    for (const hit of this.nodeIndex.search(b)) {
      const n = this.store.nodes.get(hit.id);
      if (n && this.isLayerVisible(n.layer)) out.push(n);
    }
    return out;
  }

  edgesIn(b: Bounds): CanvasEdge[] {
    const out: CanvasEdge[] = [];
    for (const hit of this.edgeIndex.search(b)) {
      const e = this.store.edges.get(hit.id);
      if (e && this.isLayerVisible(e.layer)) out.push(e);
    }
    return out;
  }

  /** Bounds of everything on visible layers (or null when empty). */
  contentBounds(includeHidden = false): Bounds | null {
    let b: Bounds | null = null;
    for (const n of this.store.nodes.values()) {
      if (!includeHidden && !this.isLayerVisible(n.layer)) continue;
      b = b ? unionBounds(b, rectBounds(n)) : rectBounds(n);
    }
    if (!b) return null;
    for (const e of this.store.edges.values()) {
      if (!includeHidden && !this.isLayerVisible(e.layer)) continue;
      const r = this.routes.get(e.id);
      if (r) b = unionBounds(b, r.route.bounds);
    }
    return b;
  }

  // ---- routing -----------------------------------------------------------------------------------------

  cachedRoute(edge: CanvasEdge): Route | null {
    const c = this.routes.get(edge.id);
    if (!c) return null;
    const from = this.store.nodes.get(edge.from.node);
    const to = this.store.nodes.get(edge.to.node);
    if (c.edge !== edge || c.from !== from || c.to !== to) return null;
    return c.route;
  }

  /** The route of a connector, computing and caching it when needed. */
  route(edge: CanvasEdge, overrides?: ReadonlyMap<Id, CanvasNode>): Route {
    if (!overrides || (!overrides.has(edge.from.node) && !overrides.has(edge.to.node))) {
      const cached = this.cachedRoute(edge);
      if (cached) return cached;
    }
    const from = overrides?.get(edge.from.node) ?? this.store.nodes.get(edge.from.node)!;
    const to = overrides?.get(edge.to.node) ?? this.store.nodes.get(edge.to.node)!;
    const selfLoop = from.id === to.id;
    const fromPort = this.portFor(from, edge, "from", to, overrides);
    const toPort = selfLoop ? { side: fromPort.side, at: edge.to.at ?? Math.min(0.95, fromPort.at + 0.3) } : this.portFor(to, edge, "to", from, overrides);
    const region = this.routeRegion(from, to);
    const obstacles = edge.route === "straight" || selfLoop ? [] : this.obstaclesFor(region, from, to, overrides);
    const fromRect = attachRect(from);
    const toRect = attachRect(to);
    const route = routeEdge({
      kind: edge.route,
      from: { rect: fromRect, shape: fromRect === from ? nodeShape(from) : "rect", side: fromPort.side, at: fromPort.at, fixed: edge.from.side !== null },
      to: { rect: toRect, shape: toRect === to ? nodeShape(to) : "rect", side: toPort.side, at: toPort.at, fixed: edge.to.side !== null },
      obstacles,
      selfLoop,
    });
    this.routeComputations++;
    if (!overrides || (!overrides.has(from.id) && !overrides.has(to.id))) {
      this.routes.set(edge.id, { route, from, to, edge, region });
      this.routeRegions.upsert(edge.id, region);
      const b = expandBounds(unionBounds(route.bounds, this.estimateEdgeBounds(edge)), 24);
      this.edgeIndex.upsert(edge.id, expandBounds(route.bounds, 30));
      this.freshRouteBounds.push(b);
    }
    return route;
  }

  private routeRegion(a: Rect, b: Rect): Bounds {
    const u = unionBounds(rectBounds(a), rectBounds(b));
    const span = Math.max(u.maxX - u.minX, u.maxY - u.minY);
    return expandBounds(u, Math.max(80, span * 0.3));
  }

  private obstaclesFor(region: Bounds, from: CanvasNode, to: CanvasNode, overrides?: ReadonlyMap<Id, CanvasNode>): Rect[] {
    const fromB = expandBounds(rectBounds(from), ROUTE_MARGIN);
    const toB = expandBounds(rectBounds(to), ROUTE_MARGIN);
    const out: Rect[] = [];
    const consider = (n: CanvasNode) => {
      if (n.id === from.id || n.id === to.id) return;
      const spec = this.types.get(n.type);
      if (spec && !spec.obstacle) return;
      if (!this.isLayerVisible(n.layer)) return;
      const b = rectBounds(n);
      // Nodes touching an end cannot be avoided; ignore them rather than fail.
      if (b.minX < fromB.maxX && b.maxX > fromB.minX && b.minY < fromB.maxY && b.maxY > fromB.minY) return;
      if (b.minX < toB.maxX && b.maxX > toB.minX && b.minY < toB.maxY && b.maxY > toB.minY) return;
      out.push(n);
    };
    for (const hit of this.nodeIndex.search(region)) {
      if (overrides?.has(hit.id)) continue;
      const n = this.store.nodes.get(hit.id);
      if (n) consider(n);
      if (out.length > MAX_OBSTACLES) break;
    }
    if (overrides) {
      for (const n of overrides.values()) {
        const b = rectBounds(n);
        if (b.maxX >= region.minX && b.minX <= region.maxX && b.maxY >= region.minY && b.minY <= region.maxY) consider(n);
      }
    }
    return out;
  }

  /**
   * Where a connector attaches to a node. Fixed sides are kept; automatic ends face the other node, and the
   * ends that share a side are spread evenly along it in the order of the nodes they lead to.
   */
  portFor(node: CanvasNode, edge: CanvasEdge, which: "from" | "to", other: CanvasNode, overrides?: ReadonlyMap<Id, CanvasNode>): Port {
    const end = edge[which];
    if (end.side) return { side: end.side, at: end.at ?? 0.5 };
    if (overrides && overrides.size) {
      const [sa] = chooseSides(node, other);
      return { side: sa, at: 0.5 };
    }
    let cached = this.portCache.get(node.id);
    if (!cached || cached.revision !== this.store.revision) {
      cached = { revision: this.store.revision, ports: this.distributePorts(node) };
      this.portCache.set(node.id, cached);
    }
    const key = `${edge.id}:${which}`;
    const p = cached.ports.get(key);
    if (p) return p;
    const [sa] = chooseSides(node, other);
    return { side: sa, at: 0.5 };
  }

  private distributePorts(node: CanvasNode): Map<Id, Port> {
    const bySide = new Map<Side, Array<{ key: string; order: number }>>();
    for (const eid of this.store.edgesOf(node.id)) {
      const e = this.store.edges.get(eid);
      if (!e) continue;
      for (const which of ["from", "to"] as const) {
        if (e[which].node !== node.id || e[which].side) continue;
        const otherId = which === "from" ? e.to.node : e.from.node;
        if (otherId === node.id) continue;
        const other = this.store.nodes.get(otherId);
        if (!other) continue;
        const [side] = chooseSides(node, other);
        const ocx = other.x + other.w / 2;
        const ocy = other.y + other.h / 2;
        const list = bySide.get(side) ?? [];
        list.push({ key: `${e.id}:${which}`, order: side === "n" || side === "s" ? ocx : ocy });
        bySide.set(side, list);
      }
    }
    const out = new Map<Id, Port>();
    for (const [side, list] of bySide) {
      list.sort((a, b) => a.order - b.order);
      list.forEach((item, i) => out.set(item.key, { side, at: (i + 1) / (list.length + 1) }));
    }
    return out;
  }

  /** Draw order inside a layer: frames, then connectors, then other nodes; each by z. */
  sortNodes(nodes: CanvasNode[]): CanvasNode[] {
    return nodes.sort((a, b) => {
      const la = this.layerRank(a.layer);
      const lb = this.layerRank(b.layer);
      if (la !== lb) return la - lb;
      const fa = drawnUnderConnectors(a.type) ? 0 : 1;
      const fb = drawnUnderConnectors(b.type) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return a.z - b.z;
    });
  }
}
