// Markdown notes. marked (MIT) only tokenizes; this module lays the tokens out as positioned text runs and
// decorations. There is no HTML path: raw HTML is shown as literal text, images are never loaded (only their
// alt text is shown), and links keep a target only when it is http, https or mailto.

import { lexer, type Token, type Tokens } from "marked";
import { highlightLines } from "./code.ts";
import { decodeEntities, flowText, safeHref, type Deco, type InkRole, type Span, type TextLayout, type TextRun } from "./layout.ts";
import { font, type FontSpec, type Measurer } from "./measure.ts";

export const MD_FONTS = {
  body: font("sans", 12, 400),
  italic: font("sans", 12, 400, true),
  bold: font("sans", 12, 600),
  boldItalic: font("sans", 12, 600, true),
  h1: font("sans", 17, 600),
  h2: font("sans", 14.5, 600),
  h3: font("sans", 12, 600),
  code: font("mono", 10.5, 400),
  codeItalic: font("mono", 10.5, 400, true),
} as const;

const LINE = 1.42;
const BLOCK_GAP = 6;
const LIST_INDENT = 14;
const MAX_SOURCE = 100_000;

interface Ctx {
  m: Measurer;
  y: number;
  runs: TextRun[];
  decos: Deco[];
  links: TextLayout["links"];
  maxY: number;
  truncated: boolean;
  width: number;
}

interface InlineStyle {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  href: string | null;
  link: boolean;
  size: "body" | "h1" | "h2" | "h3";
}

function pickFont(s: InlineStyle): FontSpec {
  if (s.size === "h1") return MD_FONTS.h1;
  if (s.size === "h2") return MD_FONTS.h2;
  if (s.size === "h3") return MD_FONTS.h3;
  if (s.bold && s.italic) return MD_FONTS.boldItalic;
  if (s.bold) return MD_FONTS.bold;
  if (s.italic) return MD_FONTS.italic;
  return MD_FONTS.body;
}

function inlineSpans(tokens: readonly Token[] | undefined, style: InlineStyle, ink: InkRole, out: Span[] = []): Span[] {
  if (!tokens) return out;
  for (const t of tokens) {
    switch (t.type) {
      case "text":
      case "escape": {
        const tt = t as Tokens.Text;
        if (tt.tokens && tt.tokens.length) inlineSpans(tt.tokens, style, ink, out);
        else out.push(span(decodeEntities(tt.text), style, ink));
        break;
      }
      case "strong":
        inlineSpans((t as Tokens.Strong).tokens, { ...style, bold: true }, ink, out);
        break;
      case "em":
        inlineSpans((t as Tokens.Em).tokens, { ...style, italic: true }, ink, out);
        break;
      case "del":
        inlineSpans((t as Tokens.Del).tokens, { ...style, strike: true }, ink, out);
        break;
      case "codespan":
        out.push({ text: (t as Tokens.Codespan).text, font: MD_FONTS.code, ink: "ink", boxed: true, href: style.href, underline: style.link && !!style.href, strike: style.strike });
        break;
      case "br":
        out.push(span("\n", style, ink));
        break;
      case "link": {
        const l = t as Tokens.Link;
        const href = safeHref(l.href);
        inlineSpans(l.tokens, { ...style, href, link: true }, href ? "link" : ink, out);
        break;
      }
      case "image": {
        const img = t as Tokens.Image;
        out.push({ text: `[image: ${decodeEntities(img.text || "no description")}]`, font: MD_FONTS.italic, ink: "muted" });
        break;
      }
      case "html": {
        const h = (t as Tokens.HTML).text;
        if (/^<br\s*\/?>$/i.test(h.trim())) out.push(span("\n", style, ink));
        else out.push({ text: h, font: MD_FONTS.code, ink: "muted" });
        break;
      }
      case "checkbox":
        break;
      default: {
        const raw = (t as { text?: string; raw?: string }).text ?? (t as { raw?: string }).raw ?? "";
        if (raw) out.push(span(decodeEntities(raw), style, ink));
      }
    }
  }
  return out;
}

function span(text: string, style: InlineStyle, ink: InkRole): Span {
  return { text, font: pickFont(style), ink, underline: style.link && !!style.href, strike: style.strike, href: style.href };
}

const BASE: InlineStyle = { bold: false, italic: false, strike: false, href: null, link: false, size: "body" };

function flow(ctx: Ctx, spans: Span[], x: number, width: number, opts: { hanging?: number; align?: "left" | "center" } = {}): number {
  if (ctx.truncated || spans.length === 0) return 0;
  const r = flowText(spans, ctx.m, { x, y: ctx.y, maxWidth: width, lineHeight: LINE, hangingIndent: opts.hanging, align: opts.align, maxY: ctx.maxY });
  for (const run of r.runs) {
    ctx.runs.push(run);
    if (run.href) ctx.links.push({ x: run.x, y: run.y - run.font.size, w: run.w, h: run.font.size * 1.3, href: run.href });
  }
  ctx.y = r.bottom;
  if (r.truncated) ctx.truncated = true;
  return r.width;
}

function blocks(ctx: Ctx, tokens: readonly Token[], x: number, width: number, inkDefault: InkRole = "ink"): void {
  let first = true;
  for (const t of tokens) {
    if (ctx.truncated) return;
    if (t.type === "space") continue;
    if (ctx.y >= ctx.maxY) {
      ctx.truncated = true;
      return;
    }
    if (!first) ctx.y += BLOCK_GAP;
    first = false;
    switch (t.type) {
      case "heading": {
        const h = t as Tokens.Heading;
        const size = h.depth === 1 ? "h1" : h.depth === 2 ? "h2" : "h3";
        const spans = inlineSpans(h.tokens, { ...BASE, size }, inkDefault);
        if (size === "h3") for (const s of spans) s.text = s.text.toUpperCase();
        flow(ctx, spans, x, width);
        if (h.depth === 1 && !ctx.truncated) {
          ctx.decos.push({ kind: "rule", x, y: ctx.y + 1, w: width });
          ctx.y += 3;
        }
        break;
      }
      case "paragraph":
        flow(ctx, inlineSpans((t as Tokens.Paragraph).tokens, BASE, inkDefault), x, width);
        break;
      case "text": {
        const tt = t as Tokens.Text;
        flow(ctx, tt.tokens ? inlineSpans(tt.tokens, BASE, inkDefault) : [span(decodeEntities(tt.text), BASE, inkDefault)], x, width);
        break;
      }
      case "blockquote": {
        const top = ctx.y;
        blocks(ctx, (t as Tokens.Blockquote).tokens, x + 10, width - 10, "ink2");
        ctx.decos.push({ kind: "bar", x: x + 2, y: top + 2, h: Math.max(4, ctx.y - top - 2) });
        break;
      }
      case "list":
        list(ctx, t as Tokens.List, x, width, inkDefault);
        break;
      case "code":
        codeBlock(ctx, t as Tokens.Code, x, width);
        break;
      case "hr":
        ctx.y += 3;
        ctx.decos.push({ kind: "rule", x, y: ctx.y, w: width });
        ctx.y += 4;
        break;
      case "table":
        table(ctx, t as Tokens.Table, x, width);
        break;
      case "html":
        flow(ctx, [{ text: (t as Tokens.HTML).text.replace(/\n$/, ""), font: MD_FONTS.code, ink: "muted" }], x, width);
        break;
      default: {
        const raw = (t as { raw?: string }).raw ?? "";
        if (raw.trim()) flow(ctx, [{ text: raw.trim(), font: MD_FONTS.body, ink: inkDefault }], x, width);
      }
    }
  }
}

function list(ctx: Ctx, l: Tokens.List, x: number, width: number, ink: InkRole): void {
  const start = typeof l.start === "number" ? l.start : 1;
  l.items.forEach((item, i) => {
    if (ctx.truncated) return;
    if (i > 0) ctx.y += l.loose ? BLOCK_GAP : 1;
    const marker = l.ordered ? `${start + i}.` : "\u2013";
    const lineTop = ctx.y;
    const markerFont = MD_FONTS.body;
    const markerW = ctx.m.width(marker, markerFont);
    const indent = l.ordered ? Math.max(LIST_INDENT, markerW + 5) : LIST_INDENT;
    let contentX = x + indent;
    if (item.task) {
      const size = 8;
      ctx.decos.push({ kind: "check", x: contentX, y: lineTop + (12 * LINE - size) / 2, size, checked: !!item.checked });
      contentX += size + 5;
    } else {
      ctx.runs.push({ text: marker, x: x + (l.ordered ? indent - 5 - markerW : 2), y: lineTop + 12 * LINE * 0.5 + 12 * 0.36, w: markerW, font: markerFont, ink: "ink2", underline: false, strike: false, href: null, boxed: false });
    }
    const inner = item.tokens.filter((t) => t.type !== "checkbox");
    blocks(ctx, inner, contentX, width - (contentX - x), ink);
    if (ctx.y === lineTop) ctx.y += 12 * LINE;
  });
}

function codeBlock(ctx: Ctx, c: Tokens.Code, x: number, width: number): void {
  const lines = highlightLines(c.text, c.lang ?? "");
  const pad = 5;
  const top = ctx.y;
  ctx.y += pad;
  const lh = MD_FONTS.code.size * 1.45;
  for (const tokens of lines) {
    if (ctx.y + lh > ctx.maxY) {
      ctx.truncated = true;
      break;
    }
    // Wrap code by characters so nothing is hidden inside a note.
    const spans: Span[] = tokens.map((t) => ({ text: t.text, font: t.ink === "com" ? MD_FONTS.codeItalic : MD_FONTS.code, ink: t.ink }));
    if (spans.length === 0) {
      ctx.y += lh;
      continue;
    }
    const r = flowText(spans.map((s) => ({ ...s, text: s.text.replace(/ /g, "\u00a0") })), ctx.m, { x: x + pad, y: ctx.y, maxWidth: width - 2 * pad, lineHeight: 1.45, maxY: ctx.maxY });
    for (const run of r.runs) ctx.runs.push({ ...run, text: run.text.replace(/\u00a0/g, " ") });
    ctx.y = r.bottom;
    if (r.truncated) {
      ctx.truncated = true;
      break;
    }
  }
  ctx.y += pad;
  ctx.decos.push({ kind: "box", x, y: top, w: width, h: ctx.y - top });
}

function table(ctx: Ctx, t: Tokens.Table, x: number, width: number): void {
  const cols = t.header.length;
  if (cols === 0) return;
  const pad = 4;
  const natural = new Array<number>(cols).fill(0);
  const cellSpans = (cell: Tokens.TableCell, header: boolean) => inlineSpans(cell.tokens, { ...BASE, bold: header }, "ink");
  const measureRow = (row: Tokens.TableCell[], header: boolean) =>
    row.forEach((cell, i) => {
      if (i >= cols) return;
      const w = cellSpans(cell, header).reduce((s, sp) => s + ctx.m.width(sp.text, sp.font), 0);
      natural[i] = Math.max(natural[i]!, w + 2 * pad);
    });
  measureRow(t.header, true);
  for (const row of t.rows) measureRow(row, false);
  const total = natural.reduce((a, b) => a + b, 0);
  const widths = total <= width ? natural : natural.map((w) => Math.max(24, (w / total) * width));
  const drawRow = (row: Tokens.TableCell[], header: boolean) => {
    if (ctx.truncated) return;
    const top = ctx.y;
    let bottom = top;
    let cx = x;
    const pending: Array<{ x: number; w: number }> = [];
    for (let i = 0; i < cols; i++) {
      const cell = row[i];
      const w = widths[i]!;
      if (cell) {
        const r = flowText(cellSpans(cell, header), ctx.m, { x: cx + pad, y: top + 2, maxWidth: w - 2 * pad, lineHeight: LINE, maxY: ctx.maxY });
        ctx.runs.push(...r.runs);
        bottom = Math.max(bottom, r.bottom + 2);
        if (r.truncated) ctx.truncated = true;
      }
      pending.push({ x: cx, w });
      cx += w;
    }
    for (const p of pending) ctx.decos.push({ kind: "cell", x: p.x, y: top, w: p.w, h: bottom - top, header });
    ctx.y = bottom;
  };
  drawRow(t.header, true);
  for (const row of t.rows) drawRow(row, false);
}

/** Lays out markdown into a box `width` wide. Content below `maxHeight` is cut and `truncated` is set. */
export function layoutMarkdown(source: string, width: number, m: Measurer, maxHeight = Infinity): TextLayout {
  const src = source.length > MAX_SOURCE ? source.slice(0, MAX_SOURCE) : source;
  let tokens: Token[];
  try {
    tokens = lexer(src, { gfm: true, breaks: true });
  } catch {
    tokens = [{ type: "paragraph", raw: src, text: src, tokens: [{ type: "text", raw: src, text: src }] } as Token];
  }
  const ctx: Ctx = { m, y: 0, runs: [], decos: [], links: [], maxY: maxHeight, truncated: source.length > MAX_SOURCE, width };
  blocks(ctx, tokens, 0, Math.max(10, width));
  let w = 0;
  for (const r of ctx.runs) w = Math.max(w, r.x + r.w);
  return { runs: ctx.runs, decos: ctx.decos, width: w, height: ctx.y, links: ctx.links, truncated: ctx.truncated };
}
