// The drawing's title block, as in an engineering drawing: title, drawing number, scale, revision, date,
// author. Drawn into exports (canvas and SVG) from one layout; the on-screen one is HTML (src/ui).

import { flowText, type TextRun } from "../core/text/layout.ts";
import { font, type Measurer } from "../core/text/measure.ts";
import type { DocMeta } from "../core/types.ts";
import { drawRuns, type DrawEnv } from "./draw-env.ts";
import { n, svgRuns } from "./svg.ts";
import { PALETTE } from "./theme.ts";

export const TITLE_BLOCK_W = 344;
export const TITLE_BLOCK_H = 92;

const CAPTION = font("sans", 7.5, 600);
const VALUE = font("sans", 11, 500);
const TITLE = font("sans", 15, 600);

interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
  caption: string;
  value: string;
  big?: boolean;
}

function cells(meta: DocMeta, scale: string): Cell[] {
  const W = TITLE_BLOCK_W;
  const q = W / 4;
  return [
    { x: 0, y: 0, w: W, h: 38, caption: "TITLE", value: meta.title || "Untitled drawing", big: true },
    { x: 0, y: 38, w: q, h: 32, caption: "DRAWING NO.", value: meta.drawingNo },
    { x: q, y: 38, w: q, h: 32, caption: "SCALE", value: scale },
    { x: 2 * q, y: 38, w: q, h: 32, caption: "REV", value: meta.revision },
    { x: 3 * q, y: 38, w: q, h: 32, caption: "DATE", value: (meta.modified || meta.created).slice(0, 10) },
    { x: 0, y: 70, w: 2 * q, h: 22, caption: "DRAWN BY", value: meta.drawnBy || "—" },
    { x: 2 * q, y: 70, w: 2 * q, h: 22, caption: "", value: "RONIN CANVAS" },
  ];
}

function cellRuns(c: Cell, m: Measurer): TextRun[] {
  const runs: TextRun[] = [];
  const inline = c.h < 26;
  if (c.caption) {
    const cap = flowText([{ text: c.caption, font: CAPTION, ink: "muted" }], m, { x: c.x + 6, y: c.y + (inline ? 7 : 4), maxWidth: c.w - 12, lineHeight: 1.2, align: "left", maxY: c.y + c.h, keepFirstLine: true });
    runs.push(...cap.runs);
  }
  const capW = inline && c.caption ? m.width(c.caption, CAPTION) + 10 : 0;
  const f = c.big ? TITLE : VALUE;
  const top = inline ? c.y + 5 : c.y + (c.big ? 15 : 14);
  const val = flowText([{ text: c.value.split("\n")[0] ?? "", font: f, ink: c.caption ? "ink" : "ink2" }], m, { x: c.x + 6 + capW, y: top, maxWidth: c.w - 12 - capW, lineHeight: 1.2, align: "left", maxY: top + f.size * 1.25, keepFirstLine: true });
  runs.push(...val.runs);
  return runs;
}

export function drawTitleBlock(env: DrawEnv, x: number, y: number, meta: DocMeta, scale: string): void {
  const ctx = env.ctx;
  ctx.save();
  ctx.fillStyle = PALETTE.paper;
  ctx.fillRect(x, y, TITLE_BLOCK_W, TITLE_BLOCK_H);
  ctx.strokeStyle = PALETTE.ink;
  ctx.setLineDash([]);
  for (const c of cells(meta, scale)) {
    ctx.lineWidth = env.line(1);
    ctx.strokeRect(x + c.x, y + c.y, c.w, c.h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + c.x, y + c.y, c.w, c.h);
    ctx.clip();
    drawRuns(env, cellRuns(c, env.m), x, y);
    ctx.restore();
  }
  ctx.lineWidth = env.line(2);
  ctx.strokeRect(x, y, TITLE_BLOCK_W, TITLE_BLOCK_H);
  ctx.restore();
}

export function titleBlockSvg(x: number, y: number, meta: DocMeta, scale: string, m: Measurer, uid: (p: string) => string): string {
  let out = `<g data-title-block="true"><rect x="${n(x)}" y="${n(y)}" width="${TITLE_BLOCK_W}" height="${TITLE_BLOCK_H}" fill="${PALETTE.paper}"/>`;
  for (const c of cells(meta, scale)) {
    const id = uid("tb");
    out += `<rect x="${n(x + c.x)}" y="${n(y + c.y)}" width="${n(c.w)}" height="${n(c.h)}" fill="none" stroke="${PALETTE.ink}" stroke-width="1"/>`;
    out += `<clipPath id="${id}"><rect x="${n(x + c.x)}" y="${n(y + c.y)}" width="${n(c.w)}" height="${n(c.h)}"/></clipPath><g clip-path="url(#${id})">${svgRuns(cellRuns(c, m), x, y)}</g>`;
  }
  out += `<rect x="${n(x)}" y="${n(y)}" width="${TITLE_BLOCK_W}" height="${TITLE_BLOCK_H}" fill="none" stroke="${PALETTE.ink}" stroke-width="2"/></g>`;
  return out;
}
