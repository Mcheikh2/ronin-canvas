// The overview: every node as an outline, scaled to fit, with the visible area marked. The drawing part is
// cached and redrawn at most four times a second while the document changes; moving the view only
// redraws the frame on top. Click or drag to move the view there.

import { LIFELINE_HEAD } from "../core/builtin-specs.ts";
import type { Bounds } from "../core/types.ts";
import { PALETTE } from "../render/theme.ts";
import type { App } from "./app.ts";

const THROTTLE_MS = 250;

export class Minimap {
  private readonly app: App;
  private readonly canvas: HTMLCanvasElement;
  private readonly cache = document.createElement("canvas");
  private bounds: Bounds | null = null;
  private scale = 1;
  private ox = 0;
  private oy = 0;
  private dirty = true;
  private lastDraw = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dragging = false;
  lastDrawMs = 0;

  constructor(app: App, canvas: HTMLCanvasElement) {
    this.app = app;
    this.canvas = canvas;
    canvas.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      canvas.setPointerCapture(e.pointerId);
      this.jump(e);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (this.dragging) this.jump(e);
    });
    canvas.addEventListener("pointerup", (e) => {
      this.dragging = false;
      canvas.releasePointerCapture(e.pointerId);
    });
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => this.invalidate()).observe(canvas);
    this.invalidate();
  }

  invalidate(): void {
    this.dirty = true;
    const wait = Math.max(0, THROTTLE_MS - (performance.now() - this.lastDraw));
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.redraw();
    }, wait);
  }

  viewChanged(): void {
    this.present();
  }

  private size(): { w: number; h: number; dpr: number } {
    const r = this.canvas.getBoundingClientRect();
    return { w: Math.max(1, Math.round(r.width)), h: Math.max(1, Math.round(r.height)), dpr: Math.max(1, Math.min(2, window.devicePixelRatio || 1)) };
  }

  private redraw(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const t0 = performance.now();
    const { w, h, dpr } = this.size();
    this.cache.width = this.canvas.width = Math.round(w * dpr);
    this.cache.height = this.canvas.height = Math.round(h * dpr);
    const ctx = this.cache.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PALETTE.paper;
    ctx.fillRect(0, 0, this.cache.width, this.cache.height);
    const b = this.app.scene.contentBounds();
    this.bounds = b;
    if (b) {
      const pad = 8;
      const bw = Math.max(1, b.maxX - b.minX);
      const bh = Math.max(1, b.maxY - b.minY);
      this.scale = Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh);
      this.ox = pad + ((w - 2 * pad) - bw * this.scale) / 2 - b.minX * this.scale;
      this.oy = pad + ((h - 2 * pad) - bh * this.scale) / 2 - b.minY * this.scale;
      ctx.setTransform(dpr * this.scale, 0, 0, dpr * this.scale, dpr * this.ox, dpr * this.oy);
      const frames = new Path2D();
      const solid = new Path2D();
      for (const n of this.app.store.nodes.values()) {
        if (!this.app.scene.isLayerVisible(n.layer)) continue;
        if (n.type === "frame") frames.rect(n.x, n.y, n.w, n.h);
        else if (n.type === "lifeline") {
          // The head box and a one-pixel line, not a solid column.
          const head = Math.min(LIFELINE_HEAD, n.h);
          solid.rect(n.x, n.y, n.w, head);
          solid.rect(n.x + n.w / 2 - 0.5 / this.scale, n.y + head, 1 / this.scale, n.h - head);
        } else solid.rect(n.x, n.y, n.w, n.h);
      }
      ctx.lineWidth = 1 / this.scale;
      ctx.strokeStyle = PALETTE.rule;
      ctx.stroke(frames);
      ctx.fillStyle = "rgba(24, 33, 46, 0.55)";
      ctx.fill(solid);
    }
    this.lastDraw = performance.now();
    this.lastDrawMs = this.lastDraw - t0;
    this.present();
  }

  /** Copies the cached drawing and marks the visible area. */
  private present(): void {
    const ctx = this.canvas.getContext("2d");
    if (!ctx || this.cache.width === 0) return;
    const { dpr } = this.size();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.cache, 0, 0);
    if (!this.bounds) return;
    const v = this.app.view.worldBounds();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const x = v.minX * this.scale + this.ox;
    const y = v.minY * this.scale + this.oy;
    const w = (v.maxX - v.minX) * this.scale;
    const hh = (v.maxY - v.minY) * this.scale;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.max(3, Math.round(w)), Math.max(3, Math.round(hh)));
  }

  private jump(e: PointerEvent): void {
    if (!this.bounds) return;
    const r = this.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left;
    const sy = e.clientY - r.top;
    this.app.view.centerOn({ x: (sx - this.ox) / this.scale, y: (sy - this.oy) / this.scale });
    this.app.viewChanged();
  }
}
