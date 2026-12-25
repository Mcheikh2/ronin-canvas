// Helpers for writing SVG. Every piece of text from a document passes through esc(), which also removes
// characters that XML 1.0 does not allow, so an export is always well-formed.

import { FONT_STACKS } from "../core/text/measure.ts";
import type { Deco, TextRun } from "../core/text/layout.ts";
import { inkColor, PALETTE } from "./theme.ts";

// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function esc(s: string): string {
  return s
    .replace(INVALID_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function n(v: number): string {
  const s = v.toFixed(2);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

export function fontAttrs(font: TextRun["font"]): string {
  const family = FONT_STACKS[font.family].replace(/"/g, "'");
  return `font-family="${esc(family)}" font-size="${n(font.size)}" font-weight="${font.weight}"${font.italic ? ' font-style="italic"' : ""}`;
}

export function svgRuns(runs: readonly TextRun[], ox: number, oy: number, fillOverride?: string): string {
  let out = "";
  for (const r of runs) {
    if (r.boxed) out += `<rect x="${n(ox + r.x - 1.5)}" y="${n(oy + r.y - r.font.size * 0.92)}" width="${n(r.w + 3)}" height="${n(r.font.size * 1.25)}" fill="${PALETTE.paperCode}"/>`;
  }
  for (const r of runs) {
    if (!r.text) continue;
    const fill = fillOverride ?? inkColor(r.ink);
    const deco = r.underline ? ' text-decoration="underline"' : r.strike ? ' text-decoration="line-through"' : "";
    out += `<text x="${n(ox + r.x)}" y="${n(oy + r.y)}" ${fontAttrs(r.font)} fill="${fill}"${deco} xml:space="preserve">${esc(r.text)}</text>`;
  }
  return out;
}

export function svgDecos(decos: readonly Deco[], ox: number, oy: number): string {
  let out = "";
  for (const d of decos) {
    switch (d.kind) {
      case "rule":
        out += `<rect x="${n(ox + d.x)}" y="${n(oy + d.y)}" width="${n(d.w)}" height="1" fill="${PALETTE.ink2}"/>`;
        break;
      case "bar":
        out += `<rect x="${n(ox + d.x)}" y="${n(oy + d.y)}" width="2" height="${n(d.h)}" fill="${PALETTE.ink2}"/>`;
        break;
      case "box":
        out += `<rect x="${n(ox + d.x)}" y="${n(oy + d.y)}" width="${n(d.w)}" height="${n(d.h)}" fill="${PALETTE.paperCode}" stroke="${PALETTE.rule}" stroke-width="1"/>`;
        break;
      case "check":
        out += `<rect x="${n(ox + d.x)}" y="${n(oy + d.y)}" width="${n(d.size)}" height="${n(d.size)}" fill="none" stroke="${PALETTE.ink}" stroke-width="1"/>`;
        if (d.checked) out += `<path d="M${n(ox + d.x + 1.5)} ${n(oy + d.y + d.size * 0.55)}L${n(ox + d.x + d.size * 0.42)} ${n(oy + d.y + d.size - 1.6)}L${n(ox + d.x + d.size - 1.2)} ${n(oy + d.y + 1.4)}" fill="none" stroke="${PALETTE.ink}" stroke-width="1.3"/>`;
        break;
      case "cell":
        out += `<rect x="${n(ox + d.x)}" y="${n(oy + d.y)}" width="${n(d.w)}" height="${n(d.h)}" fill="${d.header ? PALETTE.paperCode : "none"}" stroke="${PALETTE.rule}" stroke-width="1"/>`;
        break;
    }
  }
  return out;
}

export const DASHES: Record<string, string> = {
  solid: "",
  dashed: "6 4",
  dotted: "1.5 3",
  none: "",
};
