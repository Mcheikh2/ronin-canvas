// The camera, connector labels and the colour under them: small pieces of the renderer that run in Node.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { makeEdge } from "../../src/core/document.ts";
import type { Route } from "../../src/core/routing.ts";
import { ApproxMeasurer } from "../../src/core/text/measure.ts";
import { edgeLabel } from "../../src/render/edges.ts";
import { PALETTE, underFrames } from "../../src/render/theme.ts";
import { Viewport } from "../../src/render/viewport.ts";

const m = new ApproxMeasurer();

function view(): Viewport {
  const v = new Viewport();
  v.width = 1000;
  v.height = 800;
  v.zoom = 1;
  return v;
}

describe("viewport", () => {
  it("scrolls the shortest way to show a rectangle, and not at all when it is in view", () => {
    const v = view();
    assert.equal(v.scrollIntoView({ x: 100, y: 100, w: 50, h: 50 }, 40), false);
    assert.ok(v.scrollIntoView({ x: 1100, y: 100, w: 50, h: 50 }, 40));
    // The right edge lands 40 px inside the view; y is untouched.
    assert.equal(v.x + v.width - 40, 1150);
    assert.equal(v.y, 0);
  });

  it("keeps clear of panels given as insets and centres what is larger than the view", () => {
    const v = view();
    v.scrollIntoView({ x: 100, y: 700, w: 50, h: 50 }, 40, { bottom: 200 });
    assert.equal(v.y + v.height - 200 - 40, 750);
    const w = view();
    w.scrollIntoView({ x: 0, y: 0, w: 4000, h: 100 }, 40);
    assert.equal(w.x + w.width / 2, 2000);
  });

  it("fits bounds inside the area the insets leave", () => {
    const v = view();
    v.fit({ minX: 0, minY: 0, maxX: 400, maxY: 400 }, 40, 1, { bottom: 200 });
    // 600 px of height left, 40 px margins: 520 / 400 is above maxZoom 1.
    assert.equal(v.zoom, 1);
    const centreY = v.y + (800 - 200) / 2;
    assert.equal(centreY, 200);
  });
});

describe("connector labels", () => {
  const route: Route = { kind: "straight", points: [{ x: 0, y: 100 }, { x: 600, y: 100 }], path: [], start: { x: 0, y: 100 }, end: { x: 600, y: 100 }, startAngle: Math.PI, endAngle: 0, bounds: { minX: 0, minY: 100, maxX: 600, maxY: 100 } } as unknown as Route;

  it("boxes a short label tightly, centred on the line", () => {
    const e = makeEdge({ layer: "l", from: "a", to: "b", label: "5. done" });
    const label = edgeLabel(e, route, m)!;
    const text = m.width("5. done", label.runs[0]!.font);
    assert.ok(Math.abs(label.w - (text + 8)) < 0.01, `box ${label.w} for text ${text}`);
    assert.ok(Math.abs(label.x + label.w / 2 - 300) < 0.01, "centred on the middle of the line");
    assert.ok(Math.abs(label.runs[0]!.x - (label.x + 4)) < 0.01, "text starts at the padding");
  });

  it("has no box for an empty label", () => {
    const e = makeEdge({ layer: "l", from: "a", to: "b", label: "" });
    assert.equal(edgeLabel(e, route, m), null);
  });
});

describe("label ground", () => {
  it("is the sheet itself outside frames and lightens once per filled frame", () => {
    assert.equal(underFrames(PALETTE.vellum, 0), PALETTE.vellum);
    const one = underFrames(PALETTE.vellum, 1);
    const two = underFrames(PALETTE.vellum, 2);
    const lum = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16);
    assert.ok(lum(one) > lum(PALETTE.vellum) && lum(two) > lum(one) && lum(two) <= lum(PALETTE.paper));
    assert.equal(underFrames(PALETTE.paper, 3), PALETTE.paper);
  });
});
