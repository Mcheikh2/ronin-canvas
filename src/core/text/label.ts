// Node labels: the font and padding shared by the box painter and by importers that size nodes to fit.

import { shapeTextArea, type ShapeKind } from "../shapes.ts";
import { flowText } from "./layout.ts";
import { font, type Measurer } from "./measure.ts";

export const LABEL_FONT = font("sans", 13, 500);
/** Connector labels. */
export const EDGE_LABEL_FONT = font("sans", 11, 400);
export const LABEL_LINE_HEIGHT = 1.3;
export const LABEL_PAD_X = 8;
export const LABEL_PAD_Y = 4;

/** The size of a wrapped label (without padding). */
export function measureLabel(text: string, m: Measurer, maxWidth: number): { w: number; h: number } {
  const r = flowText([{ text, font: LABEL_FONT, ink: "ink" }], m, { x: 0, y: 0, maxWidth, lineHeight: LABEL_LINE_HEIGHT, align: "left" });
  let w = 0;
  for (const run of r.runs) w = Math.max(w, run.x + run.w);
  return { w: Math.ceil(w), h: Math.ceil(r.bottom) };
}

/**
 * The smallest node size (on a 4-unit step) whose text area holds the label, starting from a minimum size.
 * Works for every shape because it grows the box and asks the shape for its text area.
 */
export function sizeForLabel(shape: ShapeKind, text: string, m: Measurer, opts: { minW?: number; minH?: number; maxTextWidth?: number } = {}): { w: number; h: number } {
  const maxText = opts.maxTextWidth ?? 200;
  const t = text ? measureLabel(text, m, maxText) : { w: 0, h: 0 };
  const needW = t.w + 2 * LABEL_PAD_X + 6;
  const needH = t.h + 2 * LABEL_PAD_Y + 6;
  let w = Math.max(opts.minW ?? 96, needW);
  let h = Math.max(opts.minH ?? 44, needH);
  if (shape === "circle" || shape === "doublecircle") w = h = Math.max(w, h);
  for (let i = 0; i < 60; i++) {
    const area = shapeTextArea(shape, { x: 0, y: 0, w, h });
    const okW = area.w >= needW - 0.5;
    const okH = area.h >= needH - 0.5;
    if (okW && okH) break;
    if (shape === "circle" || shape === "doublecircle") {
      w += 4;
      h += 4;
      continue;
    }
    if (!okW) w += 4;
    if (!okH) h += 4;
  }
  return { w: Math.ceil(w / 4) * 4, h: Math.ceil(h / 4) * 4 };
}
