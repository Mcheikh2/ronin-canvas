// Line breaking for styled text. The output is a list of positioned runs that the canvas renderer and the
// SVG exporter draw identically.

import type { FontSpec, Measurer } from "./measure.ts";

/** Colour roles; the theme maps them to inks (render/theme.ts) and the SVG exporter to the same values. */
export type InkRole =
  | "ink"
  | "ink2"
  | "muted"
  | "link"
  | "paper"
  | "kw"
  | "str"
  | "com"
  | "num"
  | "fn"
  | "op"
  | "punc"
  | "type"
  | "attr";

export interface Span {
  text: string;
  font: FontSpec;
  ink: InkRole;
  underline?: boolean;
  strike?: boolean;
  /** A vetted link target (http, https or mailto) or null. */
  href?: string | null;
  /** Draw a light box behind the run (inline code). */
  boxed?: boolean;
}

export interface TextRun {
  text: string;
  x: number;
  /** Baseline. */
  y: number;
  w: number;
  font: FontSpec;
  ink: InkRole;
  underline: boolean;
  strike: boolean;
  href: string | null;
  boxed: boolean;
}

export type Deco =
  | { kind: "rule"; x: number; y: number; w: number }
  | { kind: "bar"; x: number; y: number; h: number }
  | { kind: "box"; x: number; y: number; w: number; h: number }
  | { kind: "check"; x: number; y: number; size: number; checked: boolean }
  | { kind: "cell"; x: number; y: number; w: number; h: number; header: boolean };

export interface TextLayout {
  runs: TextRun[];
  decos: Deco[];
  width: number;
  height: number;
  links: Array<{ x: number; y: number; w: number; h: number; href: string }>;
  /** True when the content was cut to fit a maximum height. */
  truncated: boolean;
}

export function emptyLayout(): TextLayout {
  return { runs: [], decos: [], width: 0, height: 0, links: [], truncated: false };
}

interface Piece {
  text: string;
  span: Span;
  space: boolean;
  newline: boolean;
}

function splitSpans(spans: readonly Span[]): Piece[] {
  const out: Piece[] = [];
  for (const span of spans) {
    const parts = span.text.split(/(\n| +)/);
    for (const part of parts) {
      if (part === "") continue;
      if (part === "\n") out.push({ text: "", span, space: false, newline: true });
      else if (part.trim() === "") out.push({ text: " ", span, space: true, newline: false });
      else out.push({ text: part, span, space: false, newline: false });
    }
  }
  return out;
}

export interface FlowOptions {
  x: number;
  y: number;
  maxWidth: number;
  /** Line height as a multiple of the largest font size on the line. */
  lineHeight: number;
  align?: "left" | "center";
  /** Indent of lines after the first (hanging indent for list items). */
  hangingIndent?: number;
  /** Stop adding lines below this y (content is cut). */
  maxY?: number;
  /** Keep the first line even when it does not fit under maxY (labels). */
  keepFirstLine?: boolean;
}

export interface FlowResult {
  runs: TextRun[];
  /** y just below the last line. */
  bottom: number;
  width: number;
  lines: number;
  truncated: boolean;
}

/**
 * The longest prefix of `text` (at least one character) no wider than `room`. Text width grows with
 * length, so an exponential probe followed by a binary search needs O(log n) measurements: a linear
 * scan made a 10,000-character word take half a minute to lay out. A surrogate pair is never split.
 */
export function fittingPrefix(text: string, f: FontSpec, room: number, m: Measurer): number {
  const fits = (n: number) => m.width(text.slice(0, n), f) <= room;
  if (text.length <= 1 || !fits(1)) return Math.min(1, text.length);
  let lo = 1;
  let hi = 2;
  while (hi < text.length && fits(hi)) {
    lo = hi;
    hi *= 2;
  }
  hi = Math.min(hi, text.length);
  if (fits(hi)) lo = hi;
  else {
    // fits(lo) holds and fits(hi) does not.
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
  }
  const last = text.charCodeAt(lo - 1);
  if (lo > 1 && lo < text.length && last >= 0xd800 && last <= 0xdbff) lo--;
  return lo;
}

/**
 * Greedy line filling. Words longer than the line are broken between characters. Leading spaces of a line
 * are dropped. Runs of the same style on one line are merged.
 */
export function flowText(spans: readonly Span[], m: Measurer, opt: FlowOptions): FlowResult {
  const pieces = splitSpans(spans);
  const runs: TextRun[] = [];
  let lineRuns: TextRun[] = [];
  let lineWidth = 0;
  let lineMax = 0;
  let y = opt.y;
  let lines = 0;
  let maxWidth = 0;
  let truncated = false;
  const indent = (first: boolean) => (first ? 0 : opt.hangingIndent ?? 0);
  let firstLine = true;
  const avail = () => Math.max(4, opt.maxWidth - indent(firstLine));

  const flush = (force: boolean) => {
    if (!force && lineRuns.length === 0) return;
    const size = lineMax || spans[0]?.font.size || 12;
    const lh = size * opt.lineHeight;
    if (opt.maxY !== undefined && y + lh > opt.maxY + 0.01 && (lines > 0 || !opt.keepFirstLine)) {
      truncated = true;
      lineRuns = [];
      return;
    }
    const baseline = y + lh * 0.5 + size * 0.36;
    // Drop trailing spaces from the line.
    while (lineRuns.length && lineRuns[lineRuns.length - 1]!.text.trim() === "") {
      lineWidth -= lineRuns.pop()!.w;
    }
    const tail = lineRuns[lineRuns.length - 1];
    if (tail && tail.text.endsWith(" ")) {
      const trimmed = tail.text.replace(/ +$/, "");
      const cut = m.width(" ", tail.font) * (tail.text.length - trimmed.length);
      tail.text = trimmed;
      tail.w -= cut;
      lineWidth -= cut;
    }
    const shift = opt.align === "center" ? (avail() - lineWidth) / 2 : 0;
    for (const r of lineRuns) {
      r.y = baseline;
      r.x += shift;
      runs.push(r);
    }
    maxWidth = Math.max(maxWidth, lineWidth + indent(firstLine));
    y += lh;
    lines++;
    lineRuns = [];
    lineWidth = 0;
    lineMax = 0;
    firstLine = false;
  };

  const place = (text: string, span: Span, w: number) => {
    const x0 = opt.x + indent(firstLine) + lineWidth;
    const prev = lineRuns[lineRuns.length - 1];
    if (prev && prev.font === span.font && prev.ink === span.ink && prev.href === (span.href ?? null) && prev.underline === !!span.underline && prev.strike === !!span.strike && prev.boxed === !!span.boxed) {
      prev.text += text;
      prev.w += w;
    } else {
      lineRuns.push({ text, x: x0, y: 0, w, font: span.font, ink: span.ink, underline: !!span.underline, strike: !!span.strike, href: span.href ?? null, boxed: !!span.boxed });
    }
    lineWidth += w;
    if (span.font.size > lineMax) lineMax = span.font.size;
  };

  for (const p of pieces) {
    if (truncated) break;
    if (p.newline) {
      if (lineRuns.length === 0) lineMax = p.span.font.size;
      flush(true);
      continue;
    }
    if (p.space) {
      if (lineRuns.length === 0) continue;
      place(" ", p.span, m.width(" ", p.span.font));
      continue;
    }
    let w = m.width(p.text, p.span.font);
    if (lineWidth + w <= avail() + 0.01) {
      place(p.text, p.span, w);
      continue;
    }
    if (lineRuns.length > 0) flush(false);
    if (truncated) break;
    if (w <= avail() + 0.01) {
      place(p.text, p.span, w);
      continue;
    }
    // Break a long word between characters.
    let rest = p.text;
    while (rest.length && !truncated) {
      const n = fittingPrefix(rest, p.span.font, avail() - lineWidth + 0.01, m);
      if (n === 1 && lineWidth > 0 && m.width(rest.slice(0, 1), p.span.font) > avail() - lineWidth) {
        flush(false);
        continue;
      }
      const chunk = rest.slice(0, n);
      w = m.width(chunk, p.span.font);
      place(chunk, p.span, w);
      rest = rest.slice(n);
      if (rest.length) flush(false);
    }
  }
  if (!truncated) flush(false);
  return { runs, bottom: y, width: maxWidth, lines, truncated };
}

/** Decodes the HTML entities that commonly appear in markdown and Mermaid text. Output is plain text. */
export function decodeEntities(text: string): string {
  if (!text.includes("&") && !text.includes("#")) return text;
  return text
    .replace(/&#x([0-9a-f]{1,8});/gi, (_, hex: string) => safeChar(parseInt(hex, 16)))
    .replace(/&#(\d{1,10});/g, (_, dec: string) => safeChar(parseInt(dec, 10)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp|mdash|ndash|hellip|rarr|larr|times|middot);/g, (_, name: string) => NAMED[name] ?? _);
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  rarr: "\u2192",
  larr: "\u2190",
  times: "\u00d7",
  middot: "\u00b7",
};

function safeChar(code: number): string {
  // No control characters (except tab and newline) and nothing outside Unicode.
  if (!Number.isFinite(code) || code > 0x10ffff || (code < 0x20 && code !== 9 && code !== 10) || (code >= 0x7f && code < 0xa0)) return "\ufffd";
  return String.fromCodePoint(code);
}

/** Only these link targets are kept; everything else is shown as plain text. */
export function safeHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) return null;
  if (/^https?:\/\/[^/?#\s]+/i.test(trimmed)) return trimmed;
  if (/^mailto:[^\s]+@[^\s]+$/i.test(trimmed)) return trimmed;
  return null;
}
