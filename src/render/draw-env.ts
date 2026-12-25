// What a node type receives when it draws: the context, the scale, measurement, caches and helpers that keep
// hairlines crisp and text consistent between the screen, PNG export and SVG export.

import { layoutCode, type CodeLayout } from "../core/text/code.ts";
import { LABEL_LINE_HEIGHT } from "../core/text/label.ts";
import { flowText, type Deco, type TextLayout, type TextRun } from "../core/text/layout.ts";
import { layoutMarkdown } from "../core/text/markdown.ts";
import { cssFont, type FontSpec, type Measurer } from "../core/text/measure.ts";
import type { Asset, CanvasNode, Id } from "../core/types.ts";
import { inkColor, PALETTE, STROKE } from "./theme.ts";

export interface DrawEnv {
  ctx: CanvasRenderingContext2D;
  /** CSS pixels per world unit (or output pixels per unit when exporting). */
  zoom: number;
  /** Device pixels per CSS pixel. */
  dpr: number;
  m: Measurer;
  layouts: LayoutCache;
  assets: AssetCache;
  /** Looks up an embedded image of the document. */
  assetOf(id: string): Asset | undefined;
  /** True when drawing an export: no screen-only aids. */
  exporting: boolean;
  /** World x or y moved so a line of `px` CSS pixels lands on whole device pixels. */
  snap(v: number, axis: "x" | "y", px?: number): number;
  /** A line width in world units that shows as `px` CSS pixels on screen (never thinner when zoomed out). */
  line(px: number): number;
  setFont(f: FontSpec): void;
}

/** Call after the world transform is set: the snap uses the transform at that moment. */
export function makeSnap(ctx: CanvasRenderingContext2D, zoom: number, dpr: number): DrawEnv["snap"] {
  const t = ctx.getTransform();
  return (v, axis, px = 1) => {
    const s = axis === "x" ? t.a : t.d;
    const off = axis === "x" ? t.e : t.f;
    const lw = Math.max(1, Math.round(px * dpr * Math.max(1, zoom)));
    const half = lw % 2 === 1 ? 0.5 : 0;
    return (Math.round(v * s + off - half) + half - off) / s;
  };
}

export function makeEnv(ctx: CanvasRenderingContext2D, zoom: number, dpr: number, m: Measurer, layouts: LayoutCache, assets: AssetCache, assetOf: (id: string) => Asset | undefined, exporting: boolean): DrawEnv {
  // Setting ctx.font parses a CSS font, so it is skipped when the font is already set. ctx.restore() can
  // bring back an older font behind our back, so the skip also checks the context still holds the font
  // this function last set (read back in the browser's own spelling).
  let wanted = "";
  let held = "";
  return {
    ctx,
    zoom,
    dpr,
    m,
    layouts,
    assets,
    assetOf,
    exporting,
    snap: makeSnap(ctx, zoom, dpr),
    line: (px) => (px * Math.max(1, zoom)) / zoom,
    setFont(f) {
      const css = cssFont(f);
      if (css === wanted && ctx.font === held) return;
      ctx.font = css;
      wanted = css;
      held = ctx.font;
    },
  };
}

export function strokeWidth(weight: "hair" | "medium" | "heavy"): number {
  return STROKE[weight];
}

/** Draws positioned text runs (from flowText, markdown or code layout) offset by (ox, oy). */
export function drawRuns(env: DrawEnv, runs: readonly TextRun[], ox: number, oy: number, inkOverride?: string): void {
  const { ctx } = env;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  for (const r of runs) {
    if (r.boxed) {
      ctx.fillStyle = PALETTE.paperCode;
      ctx.fillRect(ox + r.x - 1.5, oy + r.y - r.font.size * 0.92, r.w + 3, r.font.size * 1.25);
    }
  }
  for (const r of runs) {
    env.setFont(r.font);
    const color = inkOverride ?? inkColor(r.ink);
    ctx.fillStyle = color;
    ctx.fillText(r.text, ox + r.x, oy + r.y);
    if (r.underline || r.strike) {
      ctx.fillStyle = color;
      const t = Math.max(0.6, r.font.size / 14);
      const y = r.underline ? oy + r.y + r.font.size * 0.14 : oy + r.y - r.font.size * 0.3;
      ctx.fillRect(ox + r.x, y, r.w, t);
    }
  }
}

export function drawDecos(env: DrawEnv, decos: readonly Deco[], ox: number, oy: number): void {
  const { ctx } = env;
  const lw = env.line(1);
  for (const d of decos) {
    switch (d.kind) {
      case "rule":
        ctx.fillStyle = PALETTE.ink2;
        ctx.fillRect(ox + d.x, oy + d.y, d.w, lw);
        break;
      case "bar":
        ctx.fillStyle = PALETTE.ink2;
        ctx.fillRect(ox + d.x, oy + d.y, Math.max(lw, 2), d.h);
        break;
      case "box":
        ctx.fillStyle = PALETTE.paperCode;
        ctx.fillRect(ox + d.x, oy + d.y, d.w, d.h);
        ctx.strokeStyle = PALETTE.rule;
        ctx.lineWidth = lw;
        ctx.strokeRect(ox + d.x, oy + d.y, d.w, d.h);
        break;
      case "check":
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = lw;
        ctx.strokeRect(ox + d.x, oy + d.y, d.size, d.size);
        if (d.checked) {
          ctx.beginPath();
          ctx.moveTo(ox + d.x + 1.5, oy + d.y + d.size * 0.55);
          ctx.lineTo(ox + d.x + d.size * 0.42, oy + d.y + d.size - 1.6);
          ctx.lineTo(ox + d.x + d.size - 1.2, oy + d.y + 1.4);
          ctx.lineWidth = Math.max(lw, 1.3);
          ctx.stroke();
        }
        break;
      case "cell":
        if (d.header) {
          ctx.fillStyle = PALETTE.paperCode;
          ctx.fillRect(ox + d.x, oy + d.y, d.w, d.h);
        }
        ctx.strokeStyle = PALETTE.rule;
        ctx.lineWidth = lw;
        ctx.strokeRect(ox + d.x, oy + d.y, d.w, d.h);
        break;
    }
  }
}

// ---- caches ------------------------------------------------------------------------------------------

/** Text layouts keyed by node object: nodes are immutable, so a changed node is a new key. */
export class LayoutCache {
  private markdown = new WeakMap<CanvasNode, { width: number; maxH: number; layout: TextLayout }>();
  private code = new WeakMap<CanvasNode, CodeLayout>();
  private labels = new WeakMap<CanvasNode, { key: string; runs: TextRun[]; height: number; truncated: boolean }>();
  private readonly m: Measurer;

  constructor(m: Measurer) {
    this.m = m;
  }

  get measurer(): Measurer {
    return this.m;
  }

  markdownFor(node: CanvasNode, width: number, maxH: number): TextLayout {
    const c = this.markdown.get(node);
    if (c && c.width === width && c.maxH === maxH) return c.layout;
    const layout = layoutMarkdown(node.text, width, this.m, maxH);
    this.markdown.set(node, { width, maxH, layout });
    return layout;
  }

  codeFor(node: CanvasNode): CodeLayout {
    let c = this.code.get(node);
    if (!c) {
      c = layoutCode(node.text, String(node.data["language"] ?? "plain"), this.m);
      this.code.set(node, c);
    }
    return c;
  }

  /** A wrapped, centred (or left-aligned) label inside a box. */
  labelFor(node: CanvasNode, font: FontSpec, width: number, maxH: number, align: "center" | "left", ink: TextRun["ink"] = "ink"): { runs: TextRun[]; height: number; truncated: boolean } {
    const key = `${font.size}|${font.weight}|${width}|${maxH}|${align}|${ink}`;
    const c = this.labels.get(node);
    if (c && c.key === key) return c;
    const r = flowText([{ text: node.text, font, ink }], this.m, { x: 0, y: 0, maxWidth: width, lineHeight: LABEL_LINE_HEIGHT, align, maxY: maxH, keepFirstLine: true });
    const entry = { key, runs: r.runs, height: r.bottom, truncated: r.truncated };
    this.labels.set(node, entry);
    return entry;
  }

  clear(): void {
    this.markdown = new WeakMap();
    this.code = new WeakMap();
    this.labels = new WeakMap();
  }
}

/** Decoded images for image nodes. Decoding is asynchronous; `onReady` asks for a redraw. */
export class AssetCache {
  private readonly bitmaps = new Map<Id, ImageBitmap | "loading" | "failed">();
  onReady: (assetId: Id) => void = () => {};

  get(asset: Asset | undefined): ImageBitmap | null | "failed" {
    if (!asset) return "failed";
    const b = this.bitmaps.get(asset.id);
    if (b === "failed") return "failed";
    if (b && b !== "loading") return b;
    if (!b && typeof createImageBitmap === "function") {
      this.bitmaps.set(asset.id, "loading");
      const bytes = Uint8Array.from(atob(asset.data), (c) => c.charCodeAt(0));
      createImageBitmap(new Blob([bytes], { type: asset.mime }))
        .then((bmp) => {
          this.bitmaps.set(asset.id, bmp);
          this.onReady(asset.id);
        })
        .catch(() => {
          this.bitmaps.set(asset.id, "failed");
          this.onReady(asset.id);
        });
    }
    return null;
  }

  /** Waits until the given assets are decoded (exports). */
  async ready(assets: Iterable<Asset>): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const a of assets) {
      if (this.bitmaps.get(a.id) instanceof ImageBitmap) continue;
      waits.push(
        (async () => {
          try {
            const bytes = Uint8Array.from(atob(a.data), (c) => c.charCodeAt(0));
            this.bitmaps.set(a.id, await createImageBitmap(new Blob([bytes], { type: a.mime })));
          } catch {
            this.bitmaps.set(a.id, "failed");
          }
        })(),
      );
    }
    await Promise.all(waits);
  }
}
