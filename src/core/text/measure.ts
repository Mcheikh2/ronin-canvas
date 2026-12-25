// Fonts and text measurement. Layout code takes a Measurer, so the same layout runs in the browser
// (canvas measureText) and in Node tests (a deterministic approximation).

export type FontFamily = "sans" | "mono";

export interface FontSpec {
  readonly family: FontFamily;
  readonly size: number;
  readonly weight: 400 | 500 | 600;
  readonly italic: boolean;
}

export interface Measurer {
  width(text: string, font: FontSpec): number;
}

export const FONT_STACKS: Record<FontFamily, string> = {
  sans: '"IBM Plex Sans Condensed", "Arial Narrow", sans-serif',
  mono: '"IBM Plex Mono", Consolas, monospace',
};

export function font(family: FontFamily, size: number, weight: 400 | 500 | 600 = 400, italic = false): FontSpec {
  return { family, size, weight, italic };
}

export function fontKey(f: FontSpec): string {
  return `${f.family}|${f.size}|${f.weight}|${f.italic ? 1 : 0}`;
}

/** A CSS font shorthand, optionally at another pixel size (the renderer draws text at screen size). */
export function cssFont(f: FontSpec, px = f.size): string {
  return `${f.italic ? "italic " : ""}${f.weight} ${px}px ${FONT_STACKS[f.family]}`;
}

/**
 * Deterministic widths for tests and for code that runs without a canvas. Proportions roughly follow IBM
 * Plex Sans Condensed (narrow) and IBM Plex Mono (0.6 em per character).
 */
export class ApproxMeasurer implements Measurer {
  width(text: string, f: FontSpec): number {
    if (f.family === "mono") return text.length * f.size * 0.6;
    let w = 0;
    for (const ch of text) {
      if (ch === " ") w += 0.25;
      else if ("il.,:;'|!".includes(ch)) w += 0.22;
      else if ("mwMW".includes(ch)) w += 0.72;
      else if (ch >= "A" && ch <= "Z") w += 0.56;
      else w += 0.46;
    }
    return w * f.size * (f.weight >= 600 ? 1.04 : 1);
  }
}

/** Wraps a measurer with a cache; text measurement is the most repeated call in layout. */
export class CachedMeasurer implements Measurer {
  private readonly cache = new Map<string, number>();
  private readonly inner: Measurer;
  private readonly limit: number;

  constructor(inner: Measurer, limit = 200_000) {
    this.inner = inner;
    this.limit = limit;
  }

  width(text: string, f: FontSpec): number {
    const key = fontKey(f) + "\u0000" + text;
    let w = this.cache.get(key);
    if (w === undefined) {
      if (this.cache.size >= this.limit) this.cache.clear();
      w = this.inner.width(text, f);
      this.cache.set(key, w);
    }
    return w;
  }
}
