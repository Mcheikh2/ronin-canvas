// The camera: which part of the infinite sheet is on screen, and at what scale.

import type { Bounds, Point } from "../core/types.ts";

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 8;

export class Viewport {
  /** World coordinate at the left and top edge of the view. */
  x = 0;
  y = 0;
  /** CSS pixels per world unit. */
  zoom = 1;
  /** Size of the view in CSS pixels. */
  width = 1;
  height = 1;
  dpr = 1;

  toScreen(p: Point): Point {
    return { x: (p.x - this.x) * this.zoom, y: (p.y - this.y) * this.zoom };
  }

  toWorld(sx: number, sy: number): Point {
    return { x: this.x + sx / this.zoom, y: this.y + sy / this.zoom };
  }

  /** The world rectangle on screen, grown by `marginPx` screen pixels. */
  worldBounds(marginPx = 0): Bounds {
    const m = marginPx / this.zoom;
    return { minX: this.x - m, minY: this.y - m, maxX: this.x + this.width / this.zoom + m, maxY: this.y + this.height / this.zoom + m };
  }

  /** Zooms by `factor` keeping the world point under the screen point (sx, sy) fixed. */
  zoomAt(sx: number, sy: number, factor: number): void {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * factor));
    const w = this.toWorld(sx, sy);
    this.zoom = next;
    this.x = w.x - sx / next;
    this.y = w.y - sy / next;
  }

  /**
   * Pans by a screen distance. The move is rounded to whole device pixels so the renderer can shift the
   * previous frame instead of redrawing it.
   */
  panBy(dxScreen: number, dyScreen: number): void {
    const dx = Math.round(dxScreen * this.dpr) / this.dpr;
    const dy = Math.round(dyScreen * this.dpr) / this.dpr;
    this.x -= dx / this.zoom;
    this.y -= dy / this.zoom;
  }

  /** Shows the bounds with a margin, at most at `maxZoom`. */
  /**
   * Fits `b` into the view with a margin, inside the part of the view not covered by panels that float
   * over it (`insets`, in CSS pixels).
   */
  fit(b: Bounds, marginPx = 48, maxZoom = 1.5, insets: { top?: number; right?: number; bottom?: number; left?: number } = {}): void {
    const t = insets.top ?? 0;
    const r = insets.right ?? 0;
    const bo = insets.bottom ?? 0;
    const l = insets.left ?? 0;
    const areaW = Math.max(40, this.width - l - r);
    const areaH = Math.max(40, this.height - t - bo);
    const w = Math.max(1, b.maxX - b.minX);
    const h = Math.max(1, b.maxY - b.minY);
    const zx = (areaW - 2 * marginPx) / w;
    const zy = (areaH - 2 * marginPx) / h;
    this.zoom = Math.min(maxZoom, Math.max(MIN_ZOOM, Math.min(zx, zy)));
    this.x = (b.minX + b.maxX) / 2 - (l + areaW / 2) / this.zoom;
    this.y = (b.minY + b.maxY) / 2 - (t + areaH / 2) / this.zoom;
  }

  centerOn(p: Point): void {
    this.x = p.x - this.width / 2 / this.zoom;
    this.y = p.y - this.height / 2 / this.zoom;
  }

  snapshot(): { x: number; y: number; zoom: number } {
    return { x: this.x, y: this.y, zoom: this.zoom };
  }
}
