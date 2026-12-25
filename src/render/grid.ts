// The vellum sheet: a fine dot grid whose pitch steps by 5 with the zoom, with small crosses at every
// fifth dot, and the rulers' tick marks.

import type { Viewport } from "./viewport.ts";
import { PALETTE } from "./theme.ts";

export const GRID_BASE = 10;

/** Grid pitch in world units: the smallest 10·5^k that is at least `minPx` apart on screen. */
export function gridPitch(zoom: number, minPx = 13): number {
  let pitch = GRID_BASE;
  while (pitch * zoom < minPx) pitch *= 5;
  while (pitch / 5 >= GRID_BASE && (pitch / 5) * zoom >= minPx) pitch /= 5;
  return pitch;
}

export function drawGrid(ctx: CanvasRenderingContext2D, view: Viewport, exportBounds?: { x: number; y: number; w: number; h: number; scale: number }): void {
  const zoom = exportBounds ? exportBounds.scale : view.zoom;
  const ox = exportBounds ? exportBounds.x : view.x;
  const oy = exportBounds ? exportBounds.y : view.y;
  const width = exportBounds ? exportBounds.w * zoom : view.width;
  const height = exportBounds ? exportBounds.h * zoom : view.height;
  ctx.fillStyle = PALETTE.vellum;
  ctx.fillRect(0, 0, width, height);
  const pitch = gridPitch(zoom);
  const major = pitch * 5;
  const startX = Math.floor(ox / pitch) * pitch;
  const startY = Math.floor(oy / pitch) * pitch;
  const endX = ox + width / zoom;
  const endY = oy + height / zoom;
  const dot = 1.15;
  ctx.beginPath();
  for (let wx = startX; wx <= endX; wx += pitch) {
    const sx = Math.round((wx - ox) * zoom);
    const isMajorX = Math.abs(wx / major - Math.round(wx / major)) < 1e-6;
    for (let wy = startY; wy <= endY; wy += pitch) {
      const isMajorY = Math.abs(wy / major - Math.round(wy / major)) < 1e-6;
      if (isMajorX && isMajorY) continue;
      const sy = Math.round((wy - oy) * zoom);
      ctx.rect(sx - dot / 2, sy - dot / 2, dot, dot);
    }
  }
  ctx.fillStyle = PALETTE.grid;
  ctx.fill();
  // Crosses at major intersections.
  const majorStartX = Math.floor(ox / major) * major;
  const majorStartY = Math.floor(oy / major) * major;
  ctx.beginPath();
  const arm = 3.5;
  for (let wx = majorStartX; wx <= endX; wx += major) {
    const sx = Math.round((wx - ox) * zoom) + 0.5;
    for (let wy = majorStartY; wy <= endY; wy += major) {
      const sy = Math.round((wy - oy) * zoom) + 0.5;
      ctx.moveTo(sx - arm, sy);
      ctx.lineTo(sx + arm + 1, sy);
      ctx.moveTo(sx, sy - arm);
      ctx.lineTo(sx, sy + arm + 1);
    }
  }
  ctx.strokeStyle = PALETTE.gridMajor;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** Ruler along the top (horizontal) or left (vertical) edge of the sheet, in world units. */
export function drawRuler(ctx: CanvasRenderingContext2D, view: Viewport, horizontal: boolean, length: number, thickness: number): void {
  ctx.fillStyle = PALETTE.chrome;
  ctx.fillRect(0, 0, horizontal ? length : thickness, horizontal ? thickness : length);
  const zoom = view.zoom;
  const pitch = gridPitch(zoom, 9);
  const major = pitch * 5;
  const origin = horizontal ? view.x : view.y;
  const start = Math.floor(origin / pitch) * pitch;
  const end = origin + length / zoom;
  ctx.beginPath();
  ctx.font = '500 9px "IBM Plex Sans Condensed", sans-serif';
  ctx.fillStyle = PALETTE.ink2;
  ctx.textBaseline = "top";
  for (let w = start; w <= end; w += pitch) {
    const s = Math.round((w - origin) * zoom) + 0.5;
    const isMajor = Math.abs(w / major - Math.round(w / major)) < 1e-6;
    const tick = isMajor ? thickness * 0.55 : thickness * 0.22;
    if (horizontal) {
      ctx.moveTo(s, thickness);
      ctx.lineTo(s, thickness - tick);
    } else {
      ctx.moveTo(thickness, s);
      ctx.lineTo(thickness - tick, s);
    }
    if (isMajor) {
      const label = formatUnits(w);
      if (horizontal) ctx.fillText(label, s + 3, 2);
      else {
        ctx.save();
        ctx.translate(2, s - 3);
        ctx.rotate(-Math.PI / 2);
        ctx.textAlign = "left";
        ctx.fillText(label, 0, 0);
        ctx.restore();
      }
    }
  }
  ctx.strokeStyle = PALETTE.ink2;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = PALETTE.ink;
  if (horizontal) ctx.fillRect(0, thickness - 1, length, 1);
  else ctx.fillRect(thickness - 1, 0, 1, length);
}

function formatUnits(v: number): string {
  const r = Math.round(v);
  if (Math.abs(r) >= 10000) return `${Math.round(r / 1000)}k`;
  return String(r);
}

/** "1:2", "1:1", "2.5:1" — the drawing scale for the title block. */
export function scaleLabel(zoom: number): string {
  const fmt = (v: number) => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(v % 1 === 0 ? 0 : 1) : v.toFixed(2));
  if (Math.abs(zoom - 1) < 0.005) return "1:1";
  return zoom < 1 ? `1:${fmt(1 / zoom)}` : `${fmt(zoom)}:1`;
}
