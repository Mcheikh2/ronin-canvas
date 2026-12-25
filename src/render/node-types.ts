// The drawing half of node types: how each built-in type looks on the canvas and in SVG. Plugins implement
// the same NodeTypeDefinition interface (see docs/PLUGINS.md and examples/plugins/).

import { boxSpec, codeSpec, frameSpec, imageSpec, LIFELINE_HEAD, lifelineSpec, NOTE_FOLD, NOTE_PAD_X, NOTE_PAD_Y, noteSpec, textSpec } from "../core/builtin-specs.ts";
import type { NodeTypeSpec } from "../core/registry.ts";
import { isShapeKind, pathToSvg, shapeDetail, shapePath, shapeTextArea, tracePath, type PathCmd, type ShapeKind } from "../core/shapes.ts";
import { languageLabel } from "../core/text/code.ts";
import { LABEL_FONT, LABEL_PAD_X, LABEL_PAD_Y } from "../core/text/label.ts";
import type { InkRole, TextRun } from "../core/text/layout.ts";
import { font, type Measurer } from "../core/text/measure.ts";
import type { Asset, CanvasNode, NodeStyle, Rect } from "../core/types.ts";
import { drawDecos, drawRuns, type DrawEnv, type LayoutCache } from "./draw-env.ts";
import { DASHES, esc, fontAttrs, n, svgDecos, svgRuns } from "./svg.ts";
import { FRAME_FILL_ALPHA, PALETTE, STROKE } from "./theme.ts";

export interface SvgEnv {
  m: Measurer;
  layouts: LayoutCache;
  asset(id: string): Asset | undefined;
  /** A document-unique id for clip paths and patterns. */
  uid(prefix: string): string;
}

export interface InspectorField {
  key: string;
  label: string;
  kind: "select" | "number" | "text" | "checkbox";
  options?: ReadonlyArray<{ value: string; label: string }>;
  min?: number;
  max?: number;
}

/** Host services a plugin action may use. Plugins never get the DOM or the network. */
export interface PluginHost {
  /** Opens a file picker and returns the text of the chosen file (or null if cancelled). */
  pickTextFile(accept: string, maxBytes: number): Promise<{ name: string; text: string } | null>;
  /** Replaces the node's data (validated by the type) as one undoable step. */
  updateData(nodeId: string, data: Record<string, unknown>, label: string): void;
  /** Shows a short message in the status line and the live region. */
  notify(message: string): void;
}

export interface NodeAction {
  id: string;
  label: string;
  run(node: CanvasNode, host: PluginHost): Promise<void> | void;
}

export interface NodeTypeDefinition extends NodeTypeSpec {
  /** Draws the node in world coordinates (the context transform is already set). */
  draw(node: CanvasNode, env: DrawEnv): void;
  /** Returns an SVG fragment in world coordinates. All document text must go through esc(). */
  svg(node: CanvasNode, env: SvgEnv): string;
  /** Extra inspector fields bound to node.data[key]. */
  fields?: readonly InspectorField[];
  actions?: readonly NodeAction[];
  /** After a text edit: the size the node should take to show its content, or null to keep it. */
  fitContent?(node: CanvasNode, layouts: LayoutCache): { w?: number; h?: number } | null;
}

// ---- shared painting ---------------------------------------------------------------------------------

export { LABEL_FONT };
const CAPTION_FONT = font("sans", 9.5, 600);
const SMALL_FONT = font("sans", 10, 400, true);
const MONO_SMALL = font("mono", 9.5, 400);

function dash(env: DrawEnv, stroke: NodeStyle["stroke"]): number[] {
  if (stroke === "dashed") return [env.line(6), env.line(4)];
  if (stroke === "dotted") return [env.line(1.5), env.line(3)];
  return [];
}

function snappedRect(env: DrawEnv, r: Rect, px: number): PathCmd[] {
  const x0 = env.snap(r.x, "x", px);
  const y0 = env.snap(r.y, "y", px);
  const x1 = env.snap(r.x + r.w, "x", px);
  const y1 = env.snap(r.y + r.h, "y", px);
  return [
    { op: "M", x: x0, y: y0 },
    { op: "L", x: x1, y: y0 },
    { op: "L", x: x1, y: y1 },
    { op: "L", x: x0, y: y1 },
    { op: "Z" },
  ];
}

function hatch(ctx: CanvasRenderingContext2D, env: DrawEnv, r: Rect): void {
  const step = 7;
  ctx.beginPath();
  for (let d = -r.h; d < r.w; d += step) {
    ctx.moveTo(r.x + d, r.y + r.h);
    ctx.lineTo(r.x + d + r.h, r.y);
  }
  ctx.strokeStyle = PALETTE.hatch;
  ctx.lineWidth = env.line(0.75);
  ctx.setLineDash([]);
  ctx.stroke();
}

function paint(env: DrawEnv, outline: PathCmd[], style: NodeStyle, bounds: Rect, detail: PathCmd[] = []): void {
  const { ctx } = env;
  ctx.beginPath();
  tracePath(ctx, outline);
  if (style.fill === "paper" || style.fill === "hatch") {
    ctx.fillStyle = PALETTE.paper;
    ctx.fill();
  } else if (style.fill === "ink") {
    ctx.fillStyle = PALETTE.ink;
    ctx.fill();
  }
  if (style.fill === "hatch") {
    ctx.save();
    ctx.beginPath();
    tracePath(ctx, outline);
    ctx.clip();
    hatch(ctx, env, bounds);
    ctx.restore();
  }
  if (style.stroke !== "none") {
    ctx.beginPath();
    tracePath(ctx, outline);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = env.line(STROKE[style.weight]);
    ctx.setLineDash(dash(env, style.stroke));
    ctx.lineJoin = "miter";
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (detail.length) {
    ctx.beginPath();
    tracePath(ctx, detail);
    ctx.strokeStyle = style.fill === "ink" ? PALETTE.paper : PALETTE.ink;
    ctx.lineWidth = env.line(STROKE[style.weight]);
    ctx.stroke();
  }
}

function svgPaint(env: SvgEnv, outline: PathCmd[], style: NodeStyle, bounds: Rect, detail: PathCmd[] = []): string {
  const d = pathToSvg(outline);
  let out = "";
  const fill = style.fill === "paper" || style.fill === "hatch" ? PALETTE.paper : style.fill === "ink" ? PALETTE.ink : "none";
  out += `<path d="${d}" fill="${fill}"/>`;
  if (style.fill === "hatch") {
    const clip = env.uid("clip");
    let lines = "";
    for (let k = -bounds.h; k < bounds.w; k += 7) lines += `M${n(bounds.x + k)} ${n(bounds.y + bounds.h)}L${n(bounds.x + k + bounds.h)} ${n(bounds.y)}`;
    out += `<clipPath id="${clip}"><path d="${d}"/></clipPath><path d="${lines}" clip-path="url(#${clip})" stroke="${PALETTE.hatch}" stroke-width="0.75" fill="none"/>`;
  }
  if (style.stroke !== "none") {
    const da = DASHES[style.stroke] ? ` stroke-dasharray="${DASHES[style.stroke]}"` : "";
    out += `<path d="${d}" fill="none" stroke="${PALETTE.ink}" stroke-width="${STROKE[style.weight]}"${da}/>`;
  }
  if (detail.length) out += `<path d="${pathToSvg(detail)}" fill="none" stroke="${style.fill === "ink" ? PALETTE.paper : PALETTE.ink}" stroke-width="${STROKE[style.weight]}"/>`;
  return out;
}

function shapeOf(node: CanvasNode): ShapeKind {
  const s = node.data["shape"];
  return isShapeKind(s) ? s : "rect";
}

function labelInk(node: CanvasNode): InkRole {
  return node.style.fill === "ink" ? "paper" : "ink";
}

function labelLayout(node: CanvasNode, layouts: LayoutCache, area: Rect): { runs: TextRun[]; ox: number; oy: number; truncated: boolean } {
  const padX = LABEL_PAD_X;
  const padY = LABEL_PAD_Y;
  const w = Math.max(4, area.w - 2 * padX);
  const h = Math.max(4, area.h - 2 * padY);
  const lay = layouts.labelFor(node, LABEL_FONT, w, h, "center", labelInk(node));
  return { runs: lay.runs, ox: area.x + padX, oy: area.y + padY + Math.max(0, (h - lay.height) / 2), truncated: lay.truncated };
}

function clipRect(ctx: CanvasRenderingContext2D, r: Rect): void {
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
}

function svgClip(env: SvgEnv, r: Rect, body: string): string {
  const id = env.uid("clip");
  return `<clipPath id="${id}"><rect x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.h)}"/></clipPath><g clip-path="url(#${id})">${body}</g>`;
}

// ---- box ---------------------------------------------------------------------------------------------

const box: NodeTypeDefinition = {
  ...boxSpec,
  draw(node, env) {
    const shape = shapeOf(node);
    const outline = shape === "rect" && node.style.weight === "hair" ? snappedRect(env, node, 1) : shapePath(shape, node);
    paint(env, outline, node.style, node, shapeDetail(shape, node));
    if (!node.text) return;
    const area = shapeTextArea(shape, node);
    const l = labelLayout(node, env.layouts, area);
    env.ctx.save();
    clipRect(env.ctx, node);
    drawRuns(env, l.runs, l.ox, l.oy);
    env.ctx.restore();
  },
  svg(node, env) {
    const shape = shapeOf(node);
    let out = svgPaint(env, shapePath(shape, node), node.style, node, shapeDetail(shape, node));
    if (node.text) {
      const l = labelLayout(node, env.layouts, shapeTextArea(shape, node));
      out += l.truncated ? svgClip(env, node, svgRuns(l.runs, l.ox, l.oy)) : svgRuns(l.runs, l.ox, l.oy);
    }
    return out;
  },
  fields: [
    {
      key: "shape",
      label: "Shape",
      kind: "select",
      options: [
        { value: "rect", label: "Rectangle" },
        { value: "chamfer", label: "Chamfered" },
        { value: "stadium", label: "Stadium" },
        { value: "subroutine", label: "Subroutine" },
        { value: "cylinder", label: "Store (cylinder)" },
        { value: "circle", label: "Circle" },
        { value: "doublecircle", label: "Double circle" },
        { value: "diamond", label: "Decision" },
        { value: "hexagon", label: "Hexagon" },
        { value: "parallelogram", label: "Input / output" },
        { value: "parallelogram-alt", label: "Input / output (left)" },
        { value: "trapezoid", label: "Trapezoid" },
        { value: "trapezoid-alt", label: "Trapezoid (inverted)" },
        { value: "asymmetric", label: "Flag" },
        { value: "document", label: "Document" },
      ],
    },
  ],
  fitContent(node, layouts) {
    const area = shapeTextArea(shapeOf(node), node);
    const lay = layouts.labelFor(node, LABEL_FONT, Math.max(4, area.w - 16), 10_000, "center", labelInk(node));
    const need = lay.height + 8 + (node.h - area.h);
    return need > node.h ? { h: Math.ceil(need / 4) * 4 } : null;
  },
};

// ---- note --------------------------------------------------------------------------------------------

const FOLD = NOTE_FOLD;

function noteOutline(r: Rect): PathCmd[] {
  return [
    { op: "M", x: r.x, y: r.y },
    { op: "L", x: r.x + r.w - FOLD, y: r.y },
    { op: "L", x: r.x + r.w, y: r.y + FOLD },
    { op: "L", x: r.x + r.w, y: r.y + r.h },
    { op: "L", x: r.x, y: r.y + r.h },
    { op: "Z" },
  ];
}

function foldPath(r: Rect): PathCmd[] {
  return [
    { op: "M", x: r.x + r.w - FOLD, y: r.y },
    { op: "L", x: r.x + r.w - FOLD, y: r.y + FOLD },
    { op: "L", x: r.x + r.w, y: r.y + FOLD },
    { op: "Z" },
  ];
}

const note: NodeTypeDefinition = {
  ...noteSpec,
  draw(node, env) {
    const { ctx } = env;
    paint(env, noteOutline(node), { ...node.style, fill: node.style.fill === "none" ? "none" : "paper" }, node);
    ctx.beginPath();
    tracePath(ctx, foldPath(node));
    ctx.fillStyle = PALETTE.paperCode;
    ctx.fill();
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = env.line(STROKE.hair);
    ctx.stroke();
    const layout = env.layouts.markdownFor(node, Math.max(10, node.w - 2 * NOTE_PAD_X), Math.max(10, node.h - 2 * NOTE_PAD_Y));
    ctx.save();
    clipRect(ctx, node);
    drawDecos(env, layout.decos, node.x + NOTE_PAD_X, node.y + NOTE_PAD_Y);
    drawRuns(env, layout.runs, node.x + NOTE_PAD_X, node.y + NOTE_PAD_Y);
    ctx.restore();
    if (layout.truncated) {
      env.setFont(SMALL_FONT);
      ctx.fillStyle = PALETTE.muted;
      ctx.textAlign = "right";
      ctx.fillText("\u2026 more", node.x + node.w - 6, node.y + node.h - 4);
      ctx.textAlign = "left";
    }
  },
  svg(node, env) {
    let out = svgPaint(env, noteOutline(node), { ...node.style, fill: node.style.fill === "none" ? "none" : "paper" }, node);
    out += `<path d="${pathToSvg(foldPath(node))}" fill="${PALETTE.paperCode}" stroke="${PALETTE.ink}" stroke-width="1"/>`;
    const layout = env.layouts.markdownFor(node, Math.max(10, node.w - 2 * NOTE_PAD_X), Math.max(10, node.h - 2 * NOTE_PAD_Y));
    out += svgClip(env, node, svgDecos(layout.decos, node.x + NOTE_PAD_X, node.y + NOTE_PAD_Y) + svgRuns(layout.runs, node.x + NOTE_PAD_X, node.y + NOTE_PAD_Y));
    if (layout.truncated) out += `<text x="${n(node.x + node.w - 6)}" y="${n(node.y + node.h - 4)}" text-anchor="end" ${fontAttrs(SMALL_FONT)} fill="${PALETTE.muted}">\u2026 more</text>`;
    return out;
  },
  fitContent(node, layouts) {
    const layout = layouts.markdownFor(node, Math.max(10, node.w - 2 * NOTE_PAD_X), 100_000);
    const h = Math.min(4000, Math.max(48, Math.ceil((layout.height + 2 * NOTE_PAD_Y + 2) / 4) * 4));
    return h !== node.h ? { h } : null;
  },
};

// ---- code --------------------------------------------------------------------------------------------

const CODE_HEADER = 20;
const CODE_PAD = 6;

const code: NodeTypeDefinition = {
  ...codeSpec,
  draw(node, env) {
    const { ctx } = env;
    const body = snappedRect(env, node, 1);
    ctx.beginPath();
    tracePath(ctx, body);
    ctx.fillStyle = PALETTE.paperCode;
    ctx.fill();
    ctx.fillStyle = PALETTE.chrome;
    ctx.fillRect(node.x, node.y, node.w, CODE_HEADER);
    const layout = env.layouts.codeFor(node);
    env.setFont(CAPTION_FONT);
    ctx.fillStyle = PALETTE.ink2;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(languageLabel(String(node.data["language"] ?? "plain")).toUpperCase(), node.x + 8, node.y + 13.5);
    ctx.textAlign = "right";
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText(`${layout.lines} LN`, node.x + node.w - 8, node.y + 13.5);
    ctx.textAlign = "left";
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = env.line(STROKE.hair);
    const hy = env.snap(node.y + CODE_HEADER, "y");
    const gx = env.snap(node.x + CODE_PAD + layout.gutter - 5, "x");
    ctx.beginPath();
    ctx.moveTo(node.x, hy);
    ctx.lineTo(node.x + node.w, hy);
    ctx.moveTo(gx, hy);
    ctx.lineTo(gx, node.y + node.h);
    ctx.strokeStyle = PALETTE.rule;
    ctx.stroke();
    ctx.save();
    clipRect(ctx, { x: node.x, y: node.y + CODE_HEADER, w: node.w, h: node.h - CODE_HEADER });
    drawRuns(env, layout.runs, node.x + CODE_PAD, node.y + CODE_HEADER + CODE_PAD - 1);
    ctx.restore();
    ctx.beginPath();
    tracePath(ctx, body);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = env.line(STROKE[node.style.weight]);
    ctx.setLineDash(dash(env, node.style.stroke === "none" ? "solid" : node.style.stroke));
    ctx.stroke();
    ctx.setLineDash([]);
  },
  svg(node, env) {
    const layout = env.layouts.codeFor(node);
    let out = `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}" fill="${PALETTE.paperCode}"/>`;
    out += `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${CODE_HEADER}" fill="${PALETTE.chrome}"/>`;
    out += `<text x="${n(node.x + 8)}" y="${n(node.y + 13.5)}" ${fontAttrs(CAPTION_FONT)} fill="${PALETTE.ink2}">${esc(languageLabel(String(node.data["language"] ?? "plain")).toUpperCase())}</text>`;
    out += `<text x="${n(node.x + node.w - 8)}" y="${n(node.y + 13.5)}" text-anchor="end" ${fontAttrs(CAPTION_FONT)} fill="${PALETTE.muted}">${layout.lines} LN</text>`;
    const gx = node.x + CODE_PAD + layout.gutter - 5;
    out += `<path d="M${n(node.x)} ${n(node.y + CODE_HEADER)}H${n(node.x + node.w)}M${n(gx)} ${n(node.y + CODE_HEADER)}V${n(node.y + node.h)}" stroke="${PALETTE.rule}" stroke-width="1" fill="none"/>`;
    out += svgClip(env, { x: node.x, y: node.y + CODE_HEADER, w: node.w, h: node.h - CODE_HEADER }, svgRuns(layout.runs, node.x + CODE_PAD, node.y + CODE_HEADER + CODE_PAD - 1));
    const da = DASHES[node.style.stroke] ? ` stroke-dasharray="${DASHES[node.style.stroke]}"` : "";
    out += `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}" fill="none" stroke="${PALETTE.ink}" stroke-width="${STROKE[node.style.weight]}"${da}/>`;
    return out;
  },
  fields: [
    {
      key: "language",
      label: "Language",
      kind: "select",
      options: [
        "plain",
        "typescript",
        "javascript",
        "json",
        "python",
        "rust",
        "go",
        "java",
        "c",
        "cpp",
        "csharp",
        "sql",
        "bash",
        "yaml",
        "toml",
        "docker",
        "markup",
        "css",
        "diff",
      ].map((v) => ({ value: v, label: languageLabel(v) })),
    },
  ],
  fitContent(node, layouts) {
    const layout = layouts.codeFor(node);
    const w = Math.min(1200, Math.max(node.w, Math.ceil(layout.contentWidth + layout.gutter + 2 * CODE_PAD + 8)));
    const h = Math.min(6000, Math.max(48, Math.ceil(CODE_HEADER + layout.height + 2 * CODE_PAD)));
    return w !== node.w || h !== node.h ? { w, h } : null;
  },
};

// ---- frame -------------------------------------------------------------------------------------------

const FRAME_TAB_H = 18;
const FRAME_FONT = font("sans", 10, 600);
const TICK = 10;

function frameTitle(node: CanvasNode): string {
  return (node.text || "Frame").toUpperCase().replace(/\s+/g, " ").slice(0, 120);
}

const frame: NodeTypeDefinition = {
  ...frameSpec,
  draw(node, env) {
    const { ctx } = env;
    const outline = snappedRect(env, node, 1);
    if (node.style.fill === "paper") {
      ctx.beginPath();
      tracePath(ctx, outline);
      ctx.globalAlpha = FRAME_FILL_ALPHA;
      ctx.fillStyle = PALETTE.paper;
      ctx.fill();
      ctx.globalAlpha = 1;
    } else if (node.style.fill === "hatch") {
      ctx.save();
      clipRect(ctx, node);
      hatch(ctx, env, node);
      ctx.restore();
    }
    ctx.beginPath();
    tracePath(ctx, outline);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = env.line(STROKE[node.style.weight]);
    ctx.setLineDash(dash(env, node.style.stroke === "none" ? "solid" : node.style.stroke));
    ctx.stroke();
    ctx.setLineDash([]);
    // Corner ticks: heavier strokes along the corners, like registration marks.
    const t = Math.min(TICK, node.w / 4, node.h / 4);
    ctx.beginPath();
    for (const [cx, cy, sx, sy] of [
      [node.x, node.y, 1, 1],
      [node.x + node.w, node.y, -1, 1],
      [node.x + node.w, node.y + node.h, -1, -1],
      [node.x, node.y + node.h, 1, -1],
    ] as const) {
      ctx.moveTo(cx + sx * t, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * t);
    }
    ctx.lineWidth = env.line(2.2);
    ctx.lineCap = "butt";
    ctx.lineJoin = "miter";
    ctx.stroke();
    // Title tab.
    const title = frameTitle(node);
    const tw = Math.min(node.w, env.m.width(title, FRAME_FONT) + 16);
    ctx.fillStyle = PALETTE.ink;
    ctx.fillRect(node.x, node.y, tw, FRAME_TAB_H);
    if (FRAME_TAB_H * env.zoom >= 7) {
      ctx.save();
      clipRect(ctx, { x: node.x, y: node.y, w: tw, h: FRAME_TAB_H });
      env.setFont(FRAME_FONT);
      ctx.fillStyle = PALETTE.paper;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(title, node.x + 8, node.y + 12.6);
      ctx.restore();
    }
  },
  svg(node, env) {
    let out = "";
    if (node.style.fill === "paper") out += `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}" fill="${PALETTE.paper}" fill-opacity="${FRAME_FILL_ALPHA}"/>`;
    const da = DASHES[node.style.stroke] ? ` stroke-dasharray="${DASHES[node.style.stroke]}"` : "";
    out += `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}" fill="none" stroke="${PALETTE.ink}" stroke-width="${STROKE[node.style.weight]}"${da}/>`;
    const t = Math.min(TICK, node.w / 4, node.h / 4);
    let d = "";
    for (const [cx, cy, sx, sy] of [
      [node.x, node.y, 1, 1],
      [node.x + node.w, node.y, -1, 1],
      [node.x + node.w, node.y + node.h, -1, -1],
      [node.x, node.y + node.h, 1, -1],
    ] as const) d += `M${n(cx + sx * t)} ${n(cy)}L${n(cx)} ${n(cy)}L${n(cx)} ${n(cy + sy * t)}`;
    out += `<path d="${d}" fill="none" stroke="${PALETTE.ink}" stroke-width="2.2"/>`;
    const title = frameTitle(node);
    const tw = Math.min(node.w, env.m.width(title, FRAME_FONT) + 16);
    out += `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(tw)}" height="${FRAME_TAB_H}" fill="${PALETTE.ink}"/>`;
    out += svgClip(env, { x: node.x, y: node.y, w: tw, h: FRAME_TAB_H }, `<text x="${n(node.x + 8)}" y="${n(node.y + 12.6)}" ${fontAttrs(FRAME_FONT)} fill="${PALETTE.paper}">${esc(title)}</text>`);
    return out;
  },
};

// ---- text --------------------------------------------------------------------------------------------

function textFont(node: CanvasNode) {
  const size = typeof node.data["size"] === "number" ? (node.data["size"] as number) : 14;
  return font("sans", size, 400);
}

const text: NodeTypeDefinition = {
  ...textSpec,
  draw(node, env) {
    const lay = env.layouts.labelFor(node, textFont(node), node.w, node.h, "left");
    env.ctx.save();
    clipRect(env.ctx, { x: node.x - 2, y: node.y - 2, w: node.w + 4, h: node.h + 4 });
    drawRuns(env, lay.runs, node.x, node.y);
    env.ctx.restore();
  },
  svg(node, env) {
    const lay = env.layouts.labelFor(node, textFont(node), node.w, node.h, "left");
    return svgRuns(lay.runs, node.x, node.y);
  },
  fields: [{ key: "size", label: "Size", kind: "number", min: 8, max: 96 }],
  fitContent(node, layouts) {
    const lay = layouts.labelFor(node, textFont(node), node.w, 100_000, "left");
    const h = Math.max(textFont(node).size * 1.4, Math.ceil(lay.height));
    return Math.abs(h - node.h) > 0.5 ? { h } : null;
  },
};

// ---- image -------------------------------------------------------------------------------------------

const CAPTION_H = 18;

function imageArea(node: CanvasNode): Rect {
  return node.text ? { x: node.x, y: node.y, w: node.w, h: Math.max(4, node.h - CAPTION_H) } : node;
}

function containRect(area: Rect, iw: number, ih: number): Rect {
  const s = Math.min(area.w / iw, area.h / ih);
  const w = iw * s;
  const h = ih * s;
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

const image: NodeTypeDefinition = {
  ...imageSpec,
  draw(node, env) {
    const { ctx } = env;
    const area = imageArea(node);
    const asset = typeof node.data["asset"] === "string" ? env.assetOf(node.data["asset"] as string) : undefined;
    const bmp = asset ? env.assets.get(asset) : "failed";
    if (bmp && bmp !== "failed") {
      const r = containRect(area, bmp.width, bmp.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bmp, r.x, r.y, r.w, r.h);
    } else {
      ctx.fillStyle = PALETTE.paper;
      ctx.fillRect(area.x, area.y, area.w, area.h);
      ctx.save();
      clipRect(ctx, area);
      hatch(ctx, env, area);
      ctx.restore();
      env.setFont(CAPTION_FONT);
      ctx.fillStyle = PALETTE.ink2;
      ctx.textAlign = "center";
      ctx.fillText(bmp === "failed" ? "IMAGE MISSING" : "DECODING IMAGE", area.x + area.w / 2, area.y + area.h / 2 + 3);
      ctx.textAlign = "left";
    }
    if (node.text) {
      ctx.fillStyle = PALETTE.paper;
      ctx.fillRect(node.x, node.y + node.h - CAPTION_H, node.w, CAPTION_H);
      const lay = env.layouts.labelFor(node, SMALL_FONT, node.w - 12, CAPTION_H, "left", "ink2");
      ctx.save();
      clipRect(ctx, { x: node.x, y: node.y + node.h - CAPTION_H, w: node.w, h: CAPTION_H });
      drawRuns(env, lay.runs, node.x + 6, node.y + node.h - CAPTION_H + 1);
      ctx.restore();
    }
    ctx.beginPath();
    tracePath(ctx, snappedRect(env, node, 1));
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = env.line(STROKE[node.style.weight]);
    if (node.style.stroke !== "none") ctx.stroke();
  },
  svg(node, env) {
    const area = imageArea(node);
    const asset = typeof node.data["asset"] === "string" ? env.asset(node.data["asset"] as string) : undefined;
    let out = "";
    if (asset) {
      const r = containRect(area, asset.w, asset.h);
      out += `<image x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.h)}" preserveAspectRatio="none" href="data:${asset.mime};base64,${asset.data}"/>`;
    } else {
      out += `<rect x="${n(area.x)}" y="${n(area.y)}" width="${n(area.w)}" height="${n(area.h)}" fill="${PALETTE.paper}"/>`;
      out += `<text x="${n(area.x + area.w / 2)}" y="${n(area.y + area.h / 2 + 3)}" text-anchor="middle" ${fontAttrs(CAPTION_FONT)} fill="${PALETTE.ink2}">IMAGE MISSING</text>`;
    }
    if (node.text) {
      const lay = env.layouts.labelFor(node, SMALL_FONT, node.w - 12, CAPTION_H, "left", "ink2");
      out += `<rect x="${n(node.x)}" y="${n(node.y + node.h - CAPTION_H)}" width="${n(node.w)}" height="${CAPTION_H}" fill="${PALETTE.paper}"/>`;
      out += svgRuns(lay.runs, node.x + 6, node.y + node.h - CAPTION_H + 1);
    }
    if (node.style.stroke !== "none") out += `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}" fill="none" stroke="${PALETTE.ink}" stroke-width="${STROKE[node.style.weight]}"/>`;
    return out;
  },
};

// ---- lifeline ----------------------------------------------------------------------------------------

export { LIFELINE_HEAD };

const lifeline: NodeTypeDefinition = {
  ...lifelineSpec,
  draw(node, env) {
    const { ctx } = env;
    const head: Rect = { x: node.x, y: node.y, w: node.w, h: LIFELINE_HEAD };
    const cx = env.snap(node.x + node.w / 2, "x");
    ctx.beginPath();
    ctx.moveTo(cx, node.y + LIFELINE_HEAD);
    ctx.lineTo(cx, node.y + node.h);
    ctx.strokeStyle = PALETTE.ink2;
    ctx.lineWidth = env.line(STROKE.hair);
    ctx.setLineDash([env.line(5), env.line(4)]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(cx - 10, node.y + node.h);
    ctx.lineTo(cx + 10, node.y + node.h);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = env.line(STROKE.medium);
    ctx.stroke();
    paint(env, snappedRect(env, head, 1), node.style, head);
    const actor = node.data["actor"] === true;
    const area = actor ? { ...head, y: head.y + 7, h: head.h - 7 } : head;
    if (actor) {
      env.setFont(font("sans", 7.5, 600));
      ctx.fillStyle = PALETTE.muted;
      ctx.textAlign = "center";
      ctx.fillText("ACTOR", node.x + node.w / 2, node.y + 9.5);
      ctx.textAlign = "left";
    }
    const l = labelLayout(node, env.layouts, area);
    ctx.save();
    clipRect(ctx, head);
    drawRuns(env, l.runs, l.ox, l.oy);
    ctx.restore();
  },
  svg(node, env) {
    const head: Rect = { x: node.x, y: node.y, w: node.w, h: LIFELINE_HEAD };
    const cx = node.x + node.w / 2;
    let out = `<path d="M${n(cx)} ${n(node.y + LIFELINE_HEAD)}V${n(node.y + node.h)}" stroke="${PALETTE.ink2}" stroke-width="1" stroke-dasharray="5 4" fill="none"/>`;
    out += `<path d="M${n(cx - 10)} ${n(node.y + node.h)}H${n(cx + 10)}" stroke="${PALETTE.ink}" stroke-width="1.6"/>`;
    out += svgPaint(env, shapePath("rect", head), node.style, head);
    const actor = node.data["actor"] === true;
    if (actor) out += `<text x="${n(cx)}" y="${n(node.y + 9.5)}" text-anchor="middle" ${fontAttrs(font("sans", 7.5, 600))} fill="${PALETTE.muted}">ACTOR</text>`;
    const l = labelLayout(node, env.layouts, actor ? { ...head, y: head.y + 7, h: head.h - 7 } : head);
    out += svgRuns(l.runs, l.ox, l.oy);
    return out;
  },
  fields: [{ key: "actor", label: "Actor", kind: "checkbox" }],
};

// ---- placeholder for types that are not installed ---------------------------------------------------

export function unknownType(type: string): NodeTypeDefinition {
  return {
    type,
    label: `${type} (not installed)`,
    defaultSize: { w: 160, h: 80 },
    defaultData: () => ({}),
    validateData: (raw) => raw as Record<string, unknown>,
    textMode: "none",
    obstacle: true,
    draw(node, env) {
      const { ctx } = env;
      ctx.fillStyle = PALETTE.paper;
      ctx.fillRect(node.x, node.y, node.w, node.h);
      ctx.save();
      clipRect(ctx, node);
      hatch(ctx, env, node);
      env.setFont(MONO_SMALL);
      ctx.fillStyle = PALETTE.ink;
      ctx.fillText(`${type}`, node.x + 6, node.y + 14);
      env.setFont(SMALL_FONT);
      ctx.fillText("node type not installed", node.x + 6, node.y + 28);
      ctx.restore();
      ctx.strokeStyle = PALETTE.ink;
      ctx.setLineDash([env.line(4), env.line(3)]);
      ctx.lineWidth = env.line(1);
      ctx.strokeRect(node.x, node.y, node.w, node.h);
      ctx.setLineDash([]);
    },
    svg(node) {
      return `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}" fill="${PALETTE.paper}" stroke="${PALETTE.ink}" stroke-dasharray="4 3"/><text x="${n(node.x + 6)}" y="${n(node.y + 14)}" ${fontAttrs(MONO_SMALL)} fill="${PALETTE.ink}">${esc(type)}</text>`;
    },
  };
}

export const BUILTIN_TYPES: readonly NodeTypeDefinition[] = [box, note, code, frame, text, image, lifeline];
