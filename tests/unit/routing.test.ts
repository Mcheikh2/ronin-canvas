import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseSides, polylineCrossesRects, routeEdge, type RouteEnd } from "../../src/core/routing.ts";
import { boundaryPoint, shapeSidePoint } from "../../src/core/shapes.ts";
import type { Point, Rect } from "../../src/core/types.ts";

function end(rect: Rect, side: RouteEnd["side"], at = 0.5): RouteEnd {
  return { rect, shape: "rect", side, at };
}

function isOrthogonal(points: readonly Point[]): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (Math.abs(a.x - b.x) > 1e-6 && Math.abs(a.y - b.y) > 1e-6) return false;
  }
  return true;
}

const A: Rect = { x: 0, y: 0, w: 100, h: 60 };
const B: Rect = { x: 400, y: 0, w: 100, h: 60 };

describe("router: orthogonal", () => {
  it("routes facing nodes with one straight segment", () => {
    const r = routeEdge({ kind: "orthogonal", from: end(A, "e"), to: end(B, "w"), obstacles: [] });
    assert.ok(r.routed);
    assert.deepEqual(r.points, [{ x: 100, y: 30 }, { x: 400, y: 30 }]);
    assert.equal(r.endAngle, 0);
  });

  it("goes around an obstacle in the way without crossing it", () => {
    const wall: Rect = { x: 200, y: -100, w: 60, h: 260 };
    const r = routeEdge({ kind: "orthogonal", from: end(A, "e"), to: end(B, "w"), obstacles: [wall] });
    assert.ok(r.routed);
    assert.ok(isOrthogonal(r.points), "only horizontal and vertical segments");
    assert.equal(polylineCrossesRects(r.points, [wall, A, B]), false);
    assert.deepEqual(r.points[0], { x: 100, y: 30 });
    assert.deepEqual(r.points[r.points.length - 1], { x: 400, y: 30 });
  });

  it("finds a path through a corridor between obstacles", () => {
    const top: Rect = { x: 180, y: -300, w: 80, h: 310 };
    const bottom: Rect = { x: 180, y: 60, w: 80, h: 300 };
    const r = routeEdge({ kind: "orthogonal", from: end(A, "e"), to: end(B, "w"), obstacles: [top, bottom] });
    assert.ok(r.routed);
    assert.equal(polylineCrossesRects(r.points, [top, bottom]), false);
  });

  it("keeps bends low: an L-shaped layout gets one bend", () => {
    const C: Rect = { x: 400, y: 300, w: 100, h: 60 };
    const r = routeEdge({ kind: "orthogonal", from: end(A, "e"), to: end(C, "n"), obstacles: [] });
    assert.ok(isOrthogonal(r.points));
    assert.equal(r.points.length, 3, JSON.stringify(r.points));
  });

  it("enters the target square to its side", () => {
    const C: Rect = { x: 300, y: 300, w: 100, h: 60 };
    const r = routeEdge({ kind: "orthogonal", from: end(A, "s"), to: end(C, "w"), obstacles: [] });
    const n = r.points.length;
    const last = r.points[n - 1]!;
    const prev = r.points[n - 2]!;
    assert.equal(last.y, prev.y, "last segment is horizontal");
    assert.ok(prev.x < last.x, "arrives moving right, into the west side");
  });

  it("falls back to a simple route when the target is walled in, and says so", () => {
    const C: Rect = { x: 400, y: 0, w: 100, h: 60 };
    const walls: Rect[] = [
      { x: 360, y: -40, w: 180, h: 20 },
      { x: 360, y: 80, w: 180, h: 20 },
      { x: 360, y: -40, w: 20, h: 140 },
      { x: 520, y: -40, w: 20, h: 140 },
    ];
    const r = routeEdge({ kind: "orthogonal", from: end(A, "e"), to: end(C, "w"), obstacles: walls });
    assert.equal(r.routed, false);
    assert.ok(isOrthogonal(r.points));
  });

  it("routes self loops out and back on one side", () => {
    const r = routeEdge({ kind: "orthogonal", from: end(A, "e", 0.3), to: end(A, "e", 0.7), obstacles: [], selfLoop: true });
    assert.equal(r.points.length, 4);
    assert.ok(isOrthogonal(r.points));
    assert.ok(r.points[1]!.x > 100);
  });
});

describe("router: curved and straight", () => {
  it("a curved connector with clear sight is one Bézier leaving square to its side", () => {
    const r = routeEdge({ kind: "curved", from: end(A, "e"), to: end(B, "w"), obstacles: [] });
    assert.equal(r.path.filter((c) => c.op === "C").length, 1);
    const c = r.path[1]!;
    assert.equal(c.op, "C");
    if (c.op === "C") assert.equal(c.y1, 30, "first control point is level with the port");
  });

  it("a curved connector around an obstacle avoids its interior at the sample points", () => {
    const wall: Rect = { x: 200, y: -120, w: 60, h: 300 };
    const r = routeEdge({ kind: "curved", from: end(A, "e"), to: end(B, "w"), obstacles: [wall] });
    assert.ok(r.path.filter((c) => c.op === "C").length >= 2);
    const inside = r.points.filter((p) => p.x > wall.x && p.x < wall.x + wall.w && p.y > wall.y && p.y < wall.y + wall.h);
    assert.equal(inside.length, 0, `samples inside the wall: ${JSON.stringify(inside)}`);
  });

  it("a straight connector runs outline to outline along the centre line", () => {
    const r = routeEdge({ kind: "straight", from: end(A, "e"), to: end(B, "w"), obstacles: [] });
    assert.deepEqual(r.points, [{ x: 100, y: 30 }, { x: 400, y: 30 }]);
  });
});

describe("router: helpers", () => {
  it("chooses facing sides by the larger gap", () => {
    assert.deepEqual(chooseSides(A, B), ["e", "w"]);
    assert.deepEqual(chooseSides(B, A), ["w", "e"]);
    assert.deepEqual(chooseSides(A, { x: 0, y: 300, w: 100, h: 60 }), ["s", "n"]);
    assert.deepEqual(chooseSides(A, { x: 20, y: -300, w: 100, h: 60 }), ["n", "s"]);
  });

  it("finds outline points of non-rectangular shapes", () => {
    const d: Rect = { x: 0, y: 0, w: 100, h: 100 };
    const p = boundaryPoint("diamond", d, { x: 200, y: 200 });
    assert.ok(Math.abs(p.x - 75) < 1e-6 && Math.abs(p.y - 75) < 1e-6, JSON.stringify(p));
    const left = shapeSidePoint("parallelogram", { x: 0, y: 0, w: 100, h: 40 }, "w");
    assert.ok(left.x > 0 && left.x < 20, `parallelogram port sits on the slanted edge: ${left.x}`);
    const top = shapeSidePoint("circle", d, "n");
    assert.ok(Math.abs(top.y) < 1 && Math.abs(top.x - 50) < 1e-6);
  });
});
