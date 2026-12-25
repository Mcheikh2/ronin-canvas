// The screen renderer: three stacked canvases.
//   background — vellum and dot grid, redrawn when the view moves (cheap)
//   document   — the drawing; redrawn in full on zoom, shifted on pan (only the uncovered strips are
//                drawn), and redrawn only in the dirty regions of an edit
//   overlay    — selection, handles, previews of dragged items; redrawn on pointer moves
// Below FAR_ZOOM the document is drawn by the WebGL2 overview painter (far-gl.ts) on a fourth canvas
// under the document canvas, from buffers rebuilt only when the document changes.
// Items being dragged are hidden from the document canvas and drawn on the overlay, so a drag in a large
// drawing never redraws the drawing.

import { expandBounds, rectBounds, unionBounds } from "../core/geometry.ts";
import type { NodeTypeRegistry } from "../core/registry.ts";
import type { Measurer } from "../core/text/measure.ts";
import type { Bounds, Id } from "../core/types.ts";
import { AssetCache, LayoutCache, makeEnv, type DrawEnv } from "./draw-env.ts";
import { OverviewPainter } from "./far-gl.ts";
import { drawGrid } from "./grid.ts";
import type { NodeTypeDefinition } from "./node-types.ts";
import type { Scene } from "./scene.ts";
import { Viewport } from "./viewport.ts";
import { drawWorld, FAR_ZOOM, type WorldDrawStats } from "./world.ts";

export type FrameMode = "none" | "full" | "shift" | "dirty" | "overview";

export interface FrameStats {
  mode: FrameMode;
  ms: number;
  nodes: number;
  edges: number;
  batched: number;
  routesComputed: number;
  pendingRoutes: number;
  dirtyRegions: number;
  time: number;
}

const ROUTE_BUDGET_MS = 6;

interface DeviceRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class Renderer {
  readonly view = new Viewport();
  readonly layouts: LayoutCache;
  readonly assets = new AssetCache();
  readonly scene: Scene;
  readonly types: NodeTypeRegistry<NodeTypeDefinition>;
  readonly measurer: Measurer;
  readonly host: HTMLElement;
  private readonly bg: HTMLCanvasElement;
  private readonly doc: HTMLCanvasElement;
  private readonly overlay: HTMLCanvasElement;
  private readonly bgCtx: CanvasRenderingContext2D;
  private readonly docCtx: CanvasRenderingContext2D;
  private readonly ovCtx: CanvasRenderingContext2D;
  private hidden = new Set<Id>();
  private dirty: Bounds[] = [];
  private fullPending = true;
  private overlayPending = true;
  private last = { x: NaN, y: NaN, zoom: NaN, w: 0, h: 0, dpr: 0 };
  private raf = 0;
  private resizeObserver: ResizeObserver | null = null;
  /** Disables the pan shift and dirty regions (for the benchmark's comparison runs). */
  alwaysFull = false;
  /** Draw the far overview with WebGL2 when available (the benchmark turns it off to compare). */
  useWebGL = true;
  private overview: OverviewPainter | null = null;
  private overviewFailed = false;
  private overviewShown = false;
  overlayPainter: ((env: DrawEnv) => void) | null = null;
  onFrame: ((stats: FrameStats) => void) | null = null;
  lastStats: FrameStats = { mode: "none", ms: 0, nodes: 0, edges: 0, batched: 0, routesComputed: 0, pendingRoutes: 0, dirtyRegions: 0, time: 0 };

  constructor(host: HTMLElement, scene: Scene, types: NodeTypeRegistry<NodeTypeDefinition>, measurer: Measurer) {
    this.host = host;
    this.scene = scene;
    this.types = types;
    this.measurer = measurer;
    this.layouts = new LayoutCache(measurer);
    const make = (cls: string) => {
      const c = document.createElement("canvas");
      c.className = `rc-layer ${cls}`;
      c.setAttribute("aria-hidden", "true");
      host.appendChild(c);
      const ctx = c.getContext("2d", { alpha: cls !== "rc-bg" });
      if (!ctx) throw new Error("Canvas 2D is not available in this browser");
      return [c, ctx] as const;
    };
    [this.bg, this.bgCtx] = make("rc-bg");
    [this.doc, this.docCtx] = make("rc-doc");
    [this.overlay, this.ovCtx] = make("rc-overlay");
    this.assets.onReady = () => this.invalidateAll();
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.schedule());
      this.resizeObserver.observe(host);
    }
    this.syncSize();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.bg.remove();
    this.doc.remove();
    this.overlay.remove();
    if (this.overview) {
      this.overview.onChange = null;
      this.overview.destroy();
    }
  }

  /** The WebGL2 overview painter, created on first use; null when WebGL2 is not available. */
  private overviewPainter(): OverviewPainter | null {
    if (this.overview || this.overviewFailed) return this.overview;
    const c = document.createElement("canvas");
    c.className = "rc-layer rc-gl";
    c.setAttribute("aria-hidden", "true");
    this.host.insertBefore(c, this.doc);
    const p = OverviewPainter.create(c);
    if (!p) {
      c.remove();
      this.overviewFailed = true;
      return null;
    }
    p.onChange = () => this.invalidateAll();
    this.overview = p;
    return p;
  }

  /** True while the WebGL2 overview painter shows the document. */
  get overviewActive(): boolean {
    return this.overviewShown;
  }

  /** Waits until the GPU has drawn the last frame (benchmarks only). */
  finish(): void {
    this.docCtx.getImageData(0, 0, 1, 1);
    if (this.overviewShown) this.overview?.finish();
  }

  // ---- invalidation --------------------------------------------------------------------------------

  schedule(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.frame();
    });
  }

  invalidateAll(): void {
    this.fullPending = true;
    this.overview?.markStale();
    this.overlayPending = true;
    this.schedule();
  }

  invalidate(regions: readonly Bounds[]): void {
    if (regions.length === 0) return;
    for (const r of regions) this.dirty.push(r);
    this.overview?.markStale();
    this.schedule();
  }

  /** Redraws regions of the Canvas 2D document without a document change. */
  private redrawRegions(regions: readonly Bounds[]): void {
    for (const r of regions) this.dirty.push(r);
    this.schedule();
  }

  invalidateOverlay(): void {
    this.overlayPending = true;
    this.schedule();
  }

  /** Items drawn by the overlay instead of the document canvas (during a drag). */
  setHidden(ids: Iterable<Id>): void {
    const next = new Set(ids);
    const changed: Bounds[] = [];
    for (const id of this.hidden) if (!next.has(id)) changed.push(...this.itemBounds(id));
    for (const id of next) if (!this.hidden.has(id)) changed.push(...this.itemBounds(id));
    this.hidden = next;
    this.invalidate(changed);
    this.invalidateOverlay();
  }

  get hiddenIds(): ReadonlySet<Id> {
    return this.hidden;
  }

  private itemBounds(id: Id): Bounds[] {
    const n = this.scene.store.nodes.get(id);
    if (n) return [expandBounds(rectBounds(n), 6)];
    const e = this.scene.edgeIndex.get(id);
    return e ? [expandBounds(e, 6)] : [];
  }

  // ---- frames --------------------------------------------------------------------------------------

  private syncSize(): boolean {
    const rect = this.host.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    this.view.width = w;
    this.view.height = h;
    this.view.dpr = dpr;
    if (w === this.last.w && h === this.last.h && dpr === this.last.dpr) return false;
    for (const c of [this.bg, this.doc, this.overlay]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    }
    return true;
  }

  private worldTransform(ctx: CanvasRenderingContext2D): void {
    const v = this.view;
    const s = v.zoom * v.dpr;
    ctx.setTransform(s, 0, 0, s, -v.x * s, -v.y * s);
  }

  private env(ctx: CanvasRenderingContext2D, exporting = false): DrawEnv {
    return makeEnv(ctx, this.view.zoom, this.view.dpr, this.measurer, this.layouts, this.assets, (id) => this.scene.store.assets.get(id), exporting);
  }

  /** Renders a frame now (also used by tests and the benchmark). */
  frame(): FrameStats {
    const t0 = performance.now();
    const resized = this.syncSize();
    const v = this.view;
    const last = this.last;
    const viewMoved = v.x !== last.x || v.y !== last.y || v.zoom !== last.zoom;
    if (resized || viewMoved || this.fullPending) this.drawBackground();

    let mode: FrameMode = "none";
    const total: WorldDrawStats = { nodes: 0, edges: 0, batched: 0, routesComputed: 0, pendingRoutes: [] };
    const add = (s: WorldDrawStats) => {
      total.nodes += s.nodes;
      total.edges += s.edges;
      total.batched += s.batched;
      total.routesComputed += s.routesComputed;
      total.pendingRoutes.push(...s.pendingRoutes);
    };
    let dirtyRegions = 0;
    const zoomChanged = v.zoom !== last.zoom || v.dpr !== last.dpr;
    const painter = this.useWebGL && v.zoom < FAR_ZOOM ? this.overviewPainter() : null;
    if (painter?.usable) {
      if (!this.overviewShown || this.fullPending || resized || viewMoved || this.dirty.length) {
        const s = painter.draw(this.scene, v, this.hidden);
        if (s) {
          total.nodes = s.nodes;
          total.edges = s.edges;
          total.batched = s.nodes;
          mode = "overview";
        }
        if (!this.overviewShown) {
          this.docCtx.setTransform(1, 0, 0, 1, 0, 0);
          this.docCtx.clearRect(0, 0, this.doc.width, this.doc.height);
          this.overviewShown = true;
        }
      }
      this.dirty = [];
    } else {
      if (this.overviewShown) {
        this.overview?.clear();
        this.overviewShown = false;
        this.fullPending = true;
      }
      this.frameDocument(resized, zoomChanged, total, (m) => (mode = m), (n) => (dirtyRegions = n));
    }

    if (this.overlayPending || viewMoved || resized) this.drawOverlay();
    this.last = { x: v.x, y: v.y, zoom: v.zoom, w: v.width, h: v.height, dpr: v.dpr };
    this.fullPending = false;
    this.overlayPending = false;
    const stats: FrameStats = {
      mode,
      ms: performance.now() - t0,
      nodes: total.nodes,
      edges: total.edges,
      batched: total.batched,
      routesComputed: total.routesComputed,
      pendingRoutes: total.pendingRoutes.length,
      dirtyRegions,
      time: t0,
    };
    this.lastStats = stats;
    this.onFrame?.(stats);
    return stats;
  }

  /** The Canvas 2D document pass: full, shifted by a pan, or only the dirty regions. */
  private frameDocument(resized: boolean, zoomChanged: boolean, total: WorldDrawStats, setMode: (m: FrameMode) => void, setDirtyRegions: (n: number) => void): void {
    const v = this.view;
    const last = this.last;
    let mode: FrameMode = "none";
    const add = (s: WorldDrawStats) => {
      total.nodes += s.nodes;
      total.edges += s.edges;
      total.batched += s.batched;
      total.routesComputed += s.routesComputed;
      total.pendingRoutes.push(...s.pendingRoutes);
    };
    if (this.fullPending || resized || zoomChanged || this.alwaysFull) {
      add(this.drawDocFull());
      mode = "full";
    } else if (v.x !== last.x || v.y !== last.y) {
      const dx = (last.x - v.x) * v.zoom * v.dpr;
      const dy = (last.y - v.y) * v.zoom * v.dpr;
      const rx = Math.round(dx);
      const ry = Math.round(dy);
      if (Math.abs(dx - rx) < 0.01 && Math.abs(dy - ry) < 0.01 && Math.abs(rx) < this.doc.width && Math.abs(ry) < this.doc.height) {
        this.shiftDoc(rx, ry);
        mode = "shift";
      } else {
        add(this.drawDocFull());
        mode = "full";
      }
    }
    if (mode !== "full" && this.dirty.length) {
      const rects = this.dirtyDeviceRects();
      if (rects === null) {
        add(this.drawDocFull());
        mode = "full";
      } else {
        for (const r of rects) add(this.drawDocRegion(r));
        setDirtyRegions(rects.length);
        if (mode === "none") mode = "dirty";
      }
    }
    this.dirty = [];
    setMode(mode);
    // Routes computed during a clipped pass may reach outside the clip: draw them whole next frame.
    const fresh = this.scene.takeFreshRouteBounds();
    // (Route work does not change the overview's straight lines, so its buffers stay valid.)
    if (mode !== "full" && fresh.length) this.redrawRegions(fresh);
    if (total.pendingRoutes.length) this.redrawRegions(total.pendingRoutes);
  }

  private drawBackground(): void {
    const ctx = this.bgCtx;
    ctx.setTransform(this.view.dpr, 0, 0, this.view.dpr, 0, 0);
    drawGrid(ctx, this.view);
  }

  private drawDocFull(): WorldDrawStats {
    const ctx = this.docCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.doc.width, this.doc.height);
    this.worldTransform(ctx);
    const env = this.env(ctx);
    return drawWorld(this.scene, this.types, env, this.view.worldBounds(2), { hidden: this.hidden, routeBudgetMs: ROUTE_BUDGET_MS, far: this.view.zoom < FAR_ZOOM });
  }

  /** Moves the previous frame by whole device pixels and queues the uncovered strips. */
  private shiftDoc(dx: number, dy: number): void {
    const ctx = this.docCtx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(this.doc, dx, dy);
    ctx.restore();
    const W = this.doc.width;
    const H = this.doc.height;
    const strips: DeviceRect[] = [];
    // A vertical strip for the horizontal move, and a horizontal strip beside it for the vertical move.
    const sx = dx > 0 ? dx : 0;
    const sw = W - Math.abs(dx);
    if (dx > 0) strips.push({ x: 0, y: 0, w: dx, h: H });
    if (dx < 0) strips.push({ x: W + dx, y: 0, w: -dx, h: H });
    if (dy > 0) strips.push({ x: sx, y: 0, w: sw, h: dy });
    if (dy < 0) strips.push({ x: sx, y: H + dy, w: sw, h: -dy });
    for (const s of strips) this.dirty.push(this.deviceToWorld(s));
  }

  private deviceToWorld(r: DeviceRect): Bounds {
    const v = this.view;
    const s = v.zoom * v.dpr;
    return { minX: v.x + r.x / s, minY: v.y + r.y / s, maxX: v.x + (r.x + r.w) / s, maxY: v.y + (r.y + r.h) / s };
  }

  /** Dirty world regions as device rectangles, merged; null when a full redraw is cheaper. */
  private dirtyDeviceRects(): DeviceRect[] | null {
    const v = this.view;
    const s = v.zoom * v.dpr;
    const W = this.doc.width;
    const H = this.doc.height;
    if (this.dirty.length > 64) return null;
    let rects: DeviceRect[] = [];
    for (const b of this.dirty) {
      const x0 = Math.max(0, Math.floor((b.minX - v.x) * s) - 2);
      const y0 = Math.max(0, Math.floor((b.minY - v.y) * s) - 2);
      const x1 = Math.min(W, Math.ceil((b.maxX - v.x) * s) + 2);
      const y1 = Math.min(H, Math.ceil((b.maxY - v.y) * s) + 2);
      if (x1 <= x0 || y1 <= y0) continue;
      rects.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
    // Merge touching rectangles when their bounding box costs no more than drawing both (two strips at a
    // right angle stay apart: their bounding box would be the whole canvas). Overlapping regions that stay
    // apart are simply drawn twice, which gives the same pixels.
    let merged = true;
    while (merged && rects.length > 1) {
      merged = false;
      outer: for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i]!;
          const b = rects[j]!;
          if (a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h) {
            const x = Math.min(a.x, b.x);
            const y = Math.min(a.y, b.y);
            const w = Math.max(a.x + a.w, b.x + b.w) - x;
            const h = Math.max(a.y + a.h, b.y + b.h) - y;
            if (w * h > a.w * a.h + b.w * b.h) continue;
            rects[i] = { x, y, w, h };
            rects.splice(j, 1);
            merged = true;
            break outer;
          }
        }
      }
    }
    const area = rects.reduce((sum, r) => sum + r.w * r.h, 0);
    if (area > W * H * 0.6 || rects.length > 24) return null;
    rects = rects.filter((r) => r.w > 0 && r.h > 0);
    return rects;
  }

  private drawDocRegion(r: DeviceRect): WorldDrawStats {
    const ctx = this.docCtx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(r.x, r.y, r.w, r.h);
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    this.worldTransform(ctx);
    const env = this.env(ctx);
    const world = expandBounds(this.deviceToWorld(r), 1 / this.view.zoom);
    const stats = drawWorld(this.scene, this.types, env, world, { hidden: this.hidden, routeBudgetMs: ROUTE_BUDGET_MS, far: this.view.zoom < FAR_ZOOM });
    ctx.restore();
    return stats;
  }

  private drawOverlay(): void {
    const ctx = this.ovCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    if (!this.overlayPainter) return;
    this.worldTransform(ctx);
    this.overlayPainter(this.env(ctx));
  }

  // ---- helpers for the UI --------------------------------------------------------------------------

  /** Union of the bounds of the given nodes (world), or null. */
  boundsOf(ids: Iterable<Id>): Bounds | null {
    let b: Bounds | null = null;
    for (const id of ids) {
      const n = this.scene.store.nodes.get(id);
      if (!n) continue;
      b = b ? unionBounds(b, rectBounds(n)) : rectBounds(n);
    }
    return b;
  }

  get documentCanvas(): HTMLCanvasElement {
    return this.doc;
  }
}
