// The drafting table: pale grey-green vellum, blue-black ink, one red-orange reserved for selection.
// Every colour used on the canvas and in exports comes from here (contrast is checked by
// tests/unit/contrast.test.ts).

import type { InkRole } from "../core/text/layout.ts";

export const PALETTE = {
  /** The sheet. */
  vellum: "#E2E7DF",
  /** Instrument panels around the sheet. */
  chrome: "#D6DCD3",
  chromeDeep: "#C9D0C6",
  /** Fill of boxes and notes: a lighter slip of paper on the vellum. */
  paper: "#EEF1EA",
  /** Fill of code blocks. */
  paperCode: "#E7EBE4",
  ink: "#18212E",
  ink2: "#384454",
  muted: "#4B5662",
  rule: "#8C978E",
  grid: "rgba(24, 33, 46, 0.20)",
  gridMajor: "rgba(24, 33, 46, 0.40)",
  hatch: "rgba(24, 33, 46, 0.42)",
  shadowLine: "rgba(24, 33, 46, 0.10)",
  /** Selection only. */
  select: "#D2451A",
  selectSoft: "rgba(210, 69, 26, 0.10)",
  link: "#1B4778",
  kw: "#1B4778",
  str: "#7A431A",
  com: "#55665A",
  num: "#0D5E56",
  fn: "#2A3F66",
  op: "#3E4856",
  punc: "#4B5662",
  type: "#245560",
  attr: "#5E4A1E",
} as const;

/** Opacity of the paper fill of a frame: the sheet shows through it. */
export const FRAME_FILL_ALPHA = 0.45;

/** The colour of `base` (a #rrggbb colour) under `count` paper-filled frames. */
export function underFrames(base: string, count: number): string {
  if (count <= 0) return base;
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const paper = rgb(PALETTE.paper);
  let c = rgb(base);
  for (let k = 0; k < count; k++) c = c.map((v, i) => paper[i]! * FRAME_FILL_ALPHA + v * (1 - FRAME_FILL_ALPHA));
  return ("#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")).toUpperCase();
}

export function inkColor(role: InkRole): string {
  switch (role) {
    case "ink":
      return PALETTE.ink;
    case "ink2":
      return PALETTE.ink2;
    case "muted":
      return PALETTE.muted;
    case "link":
      return PALETTE.link;
    case "paper":
      return PALETTE.paper;
    default:
      return PALETTE[role];
  }
}

/** Line widths in CSS pixels on screen; exports scale them with the drawing. */
export const STROKE = {
  hair: 1,
  medium: 1.6,
  heavy: 2.4,
} as const;
