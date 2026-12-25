import { CachedMeasurer, cssFont, type FontSpec, type Measurer } from "../core/text/measure.ts";

/** Measures with the canvas text engine, so layouts match what fillText draws. */
export class CanvasMeasurer implements Measurer {
  private readonly ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  private current = "";

  constructor() {
    const ctx = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(4, 4).getContext("2d") : document.createElement("canvas").getContext("2d");
    if (!ctx) throw new Error("this browser cannot measure text on a canvas");
    this.ctx = ctx;
  }

  width(text: string, f: FontSpec): number {
    const css = cssFont(f);
    if (css !== this.current) {
      this.ctx.font = css;
      this.current = css;
    }
    return this.ctx.measureText(text).width;
  }
}

export function createMeasurer(): CachedMeasurer {
  return new CachedMeasurer(new CanvasMeasurer());
}
