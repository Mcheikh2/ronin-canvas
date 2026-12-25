// Exports: SVG written from the model (vector, text kept as text, every string escaped), PNG drawn by the
// same painters as the screen into an offscreen canvas at any scale the browser can hold, and JSON (the
// file format). Hidden layers are left out of SVG and PNG.

import { expandBounds, rectBounds, unionBounds } from "../core/geometry.ts";
import { drawnUnderConnectors } from "../core/builtin-specs.ts";
import type { NodeTypeRegistry } from "../core/registry.ts";
import type { Measurer } from "../core/text/measure.ts";
import type { Bounds, CanvasEdge, CanvasNode, Id } from "../core/types.ts";
import { makeEnv, type AssetCache, type LayoutCache } from "../render/draw-env.ts";
import { edgeSvg } from "../render/edges.ts";
import { embeddedFontCss } from "../render/fonts.ts";
import type { NodeTypeDefinition, SvgEnv } from "../render/node-types.ts";
import type { Scene } from "../render/scene.ts";
import { esc, n } from "../render/svg.ts";
import { PALETTE } from "../render/theme.ts";
import { drawTitleBlock, TITLE_BLOCK_H, TITLE_BLOCK_W, titleBlockSvg } from "../render/title-block.ts";
import { drawWorld, labelGround, typeOf } from "../render/world.ts";
import { scaleLabel } from "../render/grid.ts";

/** Chrome's limits for one canvas: 16,384 px a side and 268,435,456 pixels in all. */
export const MAX_CANVAS_SIDE = 16_384;
export const MAX_CANVAS_AREA = 268_435_456;
export const SHEET_MARGIN = 40;

export type ExportBackground = "vellum" | "paper" | "none";

export interface ExportOptions {
  /** Node ids to export (their connectors come along); null exports every visible layer. */
  only: ReadonlySet<Id> | null;
  titleBlock: boolean;
  background: ExportBackground;
}

export interface ExportContext {
  scene: Scene;
  types: NodeTypeRegistry<NodeTypeDefinition>;
  m: Measurer;
  layouts: LayoutCache;
  assets: AssetCache;
}

export class ExportError extends Error {}

interface Plan {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** The sheet: content plus margin (plus room for the title block). */
  sheet: Bounds;
  titleAt: { x: number; y: number } | null;
}

function plan(ctx: ExportContext, opts: ExportOptions): Plan {
  const { scene } = ctx;
  const store = scene.store;
  const visible = (layer: Id) => scene.isLayerVisible(layer);
  let nodes = [...store.nodes.values()].filter((nd) => visible(nd.layer));
  if (opts.only) {
    const keep = new Set<Id>();
    for (const id of opts.only) {
      if (!store.nodes.has(id)) continue;
      keep.add(id);
      for (const d of store.descendantsOf(id)) keep.add(d);
    }
    nodes = nodes.filter((nd) => keep.has(nd.id));
  }
  if (nodes.length === 0) throw new ExportError(opts.only ? "nothing selected is on a visible layer" : "the drawing is empty (or every layer is hidden)");
  const ids = new Set(nodes.map((nd) => nd.id));
  const edges = [...store.edges.values()].filter((e) => visible(e.layer) && ids.has(e.from.node) && ids.has(e.to.node));
  let b = rectBounds(nodes[0]!);
  for (const nd of nodes) b = unionBounds(b, rectBounds(nd));
  for (const e of edges) b = unionBounds(b, scene.route(e).bounds);
  let sheet = expandBounds(b, SHEET_MARGIN);
  let titleAt: Plan["titleAt"] = null;
  if (opts.titleBlock) {
    // Below the drawing, right-aligned, as on a sheet.
    const w = Math.max(sheet.maxX - sheet.minX, TITLE_BLOCK_W + 2 * SHEET_MARGIN);
    sheet = { minX: sheet.maxX - w, minY: sheet.minY, maxX: sheet.maxX, maxY: sheet.maxY + TITLE_BLOCK_H + SHEET_MARGIN / 2 };
    titleAt = { x: sheet.maxX - SHEET_MARGIN / 2 - TITLE_BLOCK_W, y: sheet.maxY - SHEET_MARGIN / 2 - TITLE_BLOCK_H };
  }
  return { nodes, edges, sheet, titleAt };
}

function sortForDrawing(scene: Scene, nodes: CanvasNode[], edges: CanvasEdge[]): Array<{ kind: "node"; node: CanvasNode } | { kind: "edge"; edge: CanvasEdge }> {
  const out: Array<{ kind: "node"; node: CanvasNode } | { kind: "edge"; edge: CanvasEdge }> = [];
  const byLayer = new Map<Id, { frames: CanvasNode[]; others: CanvasNode[]; edges: CanvasEdge[] }>();
  const bucket = (layer: Id) => {
    let b = byLayer.get(layer);
    if (!b) byLayer.set(layer, (b = { frames: [], others: [], edges: [] }));
    return b;
  };
  for (const nd of nodes) (drawnUnderConnectors(nd.type) ? bucket(nd.layer).frames : bucket(nd.layer).others).push(nd);
  for (const e of edges) bucket(e.layer).edges.push(e);
  for (const layer of scene.store.layers) {
    const b = byLayer.get(layer.id);
    if (!b) continue;
    for (const f of b.frames.sort((a, c) => a.z - c.z)) out.push({ kind: "node", node: f });
    for (const e of b.edges.sort((a, c) => a.z - c.z)) out.push({ kind: "edge", edge: e });
    for (const o of b.others.sort((a, c) => a.z - c.z)) out.push({ kind: "node", node: o });
  }
  return out;
}

export interface SvgOptions extends ExportOptions {
  embedFonts: boolean;
}

/** A standalone SVG document of the drawing (or of the selection). */
export function exportSvg(ctx: ExportContext, opts: SvgOptions): string {
  const p = plan(ctx, opts);
  const { scene, m } = ctx;
  const store = scene.store;
  const w = p.sheet.maxX - p.sheet.minX;
  const h = p.sheet.maxY - p.sheet.minY;
  let counter = 0;
  const env: SvgEnv = {
    m,
    layouts: ctx.layouts,
    asset: (id) => store.assets.get(id),
    uid: (prefix) => `${prefix}${++counter}`,
  };
  const parts: string[] = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>\n`);
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}" viewBox="${n(p.sheet.minX)} ${n(p.sheet.minY)} ${n(w)} ${n(h)}" font-family="'IBM Plex Sans Condensed', 'Arial Narrow', sans-serif">`);
  parts.push(`<title>${esc(store.meta.title)}</title>`);
  parts.push(`<desc>${esc(`Drawing ${store.meta.drawingNo}, revision ${store.meta.revision}. Exported from Ronin Canvas.`)}</desc>`);
  if (opts.embedFonts) parts.push(`<defs><style>${embeddedFontCss()}</style></defs>`);
  if (opts.background !== "none") parts.push(`<rect x="${n(p.sheet.minX)}" y="${n(p.sheet.minY)}" width="${n(w)}" height="${n(h)}" fill="${opts.background === "vellum" ? PALETTE.vellum : PALETTE.paper}"/>`);
  for (const item of sortForDrawing(scene, p.nodes, p.edges)) {
    if (item.kind === "edge") {
      const route = scene.route(item.edge);
      parts.push(edgeSvg(item.edge, route, m, labelGround(scene, item.edge, route, opts.background === "paper" ? PALETTE.paper : PALETTE.vellum)));
    } else {
      const nd = item.node;
      parts.push(`<g data-node="${esc(nd.id)}" data-type="${esc(nd.type)}">${typeOf(ctx.types, nd.type).svg(nd, env)}</g>`);
    }
  }
  if (p.titleAt) parts.push(titleBlockSvg(p.titleAt.x, p.titleAt.y, store.meta, "1:1", m, env.uid));
  parts.push(`</svg>\n`);
  return parts.join("");
}

export interface PngOptions extends ExportOptions {
  scale: number;
}

export function pngSize(ctx: ExportContext, opts: PngOptions): { width: number; height: number } {
  const p = plan(ctx, opts);
  return { width: Math.ceil((p.sheet.maxX - p.sheet.minX) * opts.scale), height: Math.ceil((p.sheet.maxY - p.sheet.minY) * opts.scale) };
}

export const MIN_PNG_SCALE = 0.01;
export const MAX_PNG_SCALE = 64;

/** Returns a reason when a PNG scale is out of range (or not a number). */
export function pngScaleProblem(scale: number): string | null {
  return scale >= MIN_PNG_SCALE && scale <= MAX_PNG_SCALE ? null : `the scale must be between ${MIN_PNG_SCALE} and ${MAX_PNG_SCALE}`;
}

/** Checks a PNG size against the browser's canvas limits; returns a reason when it is too large. */
export function pngLimitProblem(width: number, height: number): string | null {
  if (!(width > 0 && height > 0)) return "the image would be empty";
  if (width > MAX_CANVAS_SIDE || height > MAX_CANVAS_SIDE) return `the image would be ${width.toLocaleString("en")} × ${height.toLocaleString("en")} pixels; browsers allow at most ${MAX_CANVAS_SIDE.toLocaleString("en")} pixels a side. Use a smaller scale or export the selection.`;
  if (width * height > MAX_CANVAS_AREA) return `the image would have ${(width * height).toLocaleString("en")} pixels; browsers allow at most ${MAX_CANVAS_AREA.toLocaleString("en")}. Use a smaller scale or export the selection.`;
  return null;
}

/** Draws the drawing into a new canvas and returns PNG bytes. */
export async function exportPng(ctx: ExportContext, opts: PngOptions): Promise<Blob> {
  const scaleProblem = pngScaleProblem(opts.scale);
  if (scaleProblem) throw new ExportError(scaleProblem);
  const p = plan(ctx, opts);
  const { scene } = ctx;
  const width = Math.ceil((p.sheet.maxX - p.sheet.minX) * opts.scale);
  const height = Math.ceil((p.sheet.maxY - p.sheet.minY) * opts.scale);
  const problem = pngLimitProblem(width, height);
  if (problem) throw new ExportError(problem);
  await ctx.assets.ready(p.nodes.flatMap((nd) => {
    const a = typeof nd.data["asset"] === "string" ? scene.store.assets.get(nd.data["asset"] as string) : undefined;
    return a ? [a] : [];
  }));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const c2d = canvas.getContext("2d");
  if (!c2d) throw new ExportError("the browser could not create a canvas of that size");
  if (opts.background !== "none") {
    c2d.fillStyle = opts.background === "vellum" ? PALETTE.vellum : PALETTE.paper;
    c2d.fillRect(0, 0, width, height);
  }
  c2d.setTransform(opts.scale, 0, 0, opts.scale, -p.sheet.minX * opts.scale, -p.sheet.minY * opts.scale);
  const env = makeEnv(c2d, opts.scale, 1, ctx.m, ctx.layouts, ctx.assets, (id) => scene.store.assets.get(id), true);
  const keep = new Set<Id>([...p.nodes.map((nd) => nd.id), ...p.edges.map((e) => e.id)]);
  const hidden = new Set<Id>();
  if (opts.only) {
    for (const id of scene.store.nodes.keys()) if (!keep.has(id)) hidden.add(id);
    for (const id of scene.store.edges.keys()) if (!keep.has(id)) hidden.add(id);
  }
  drawWorld(scene, ctx.types, env, p.sheet, { hidden, routeBudgetMs: Infinity, far: false, sheet: opts.background === "paper" ? PALETTE.paper : PALETTE.vellum });
  if (p.titleAt) drawTitleBlock(env, p.titleAt.x, p.titleAt.y, scene.store.meta, scaleLabel(1));
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new ExportError("the browser could not encode the PNG (the image may be too large for this machine's memory)");
  return blob;
}
