// Contrast of every text and line colour against the surfaces it is drawn on (WCAG 2.2 relative luminance).
// Text needs 4.5:1 (AA, normal size); lines, icons and the selection colour need 3:1 (non-text contrast).
// The CSS custom properties in src/styles/app.css must equal the canvas palette.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PALETTE } from "../../src/render/theme.ts";

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const SURFACES = { vellum: PALETTE.vellum, paper: PALETTE.paper, chrome: PALETTE.chrome, chromeDeep: PALETTE.chromeDeep } as const;

describe("palette contrast", () => {
  it("body text and secondary text reach 4.5:1 on every surface", () => {
    for (const [name, bg] of Object.entries(SURFACES)) {
      for (const fg of ["ink", "ink2", "muted"] as const) {
        const r = contrast(PALETTE[fg], bg);
        assert.ok(r >= 4.5, `${fg} on ${name}: ${r.toFixed(2)}:1`);
      }
    }
  });

  it("paper text on an ink fill (pressed buttons, error notices, frame tabs) reaches 4.5:1", () => {
    for (const fg of [PALETTE.paper, PALETTE.vellum]) assert.ok(contrast(fg, PALETTE.ink) >= 4.5);
  });

  it("links and every code token colour reach 4.5:1 on code and note fills", () => {
    for (const bg of [PALETTE.paperCode, PALETTE.paper]) {
      for (const role of ["link", "kw", "str", "com", "num", "fn", "op", "punc", "type", "attr"] as const) {
        const r = contrast(PALETTE[role], bg);
        assert.ok(r >= 4.5, `${role} on ${bg}: ${r.toFixed(2)}:1`);
      }
    }
  });

  it("the selection colour and rules reach 3:1 against the sheet (non-text contrast)", () => {
    assert.ok(contrast(PALETTE.select, PALETTE.vellum) >= 3, `select ${contrast(PALETTE.select, PALETTE.vellum).toFixed(2)}`);
    assert.ok(contrast(PALETTE.select, PALETTE.paper) >= 3);
    assert.ok(contrast(PALETTE.ink, PALETTE.vellum) >= 3);
  });

  it("the stylesheet uses the same colours as the canvas", () => {
    const css = readFileSync(new URL("../../src/styles/app.css", import.meta.url), "utf8");
    const v = (name: string) => new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css)?.[1]?.toUpperCase();
    assert.equal(v("vellum"), PALETTE.vellum);
    assert.equal(v("paper"), PALETTE.paper);
    assert.equal(v("ink"), PALETTE.ink);
    assert.equal(v("ink2"), PALETTE.ink2);
    assert.equal(v("muted"), PALETTE.muted);
    assert.equal(v("select"), PALETTE.select);
    assert.equal(v("chrome"), PALETTE.chrome);
  });
});
