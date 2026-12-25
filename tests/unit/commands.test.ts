import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addEdge,
  addLayer,
  addNode,
  align,
  CommandError,
  deleteItems,
  deleteLayer,
  distribute,
  duplicate,
  expandGroups,
  extractFragment,
  fragmentDocument,
  groupNodes,
  insertFragment,
  moveLayer,
  moveNodes,
  moveToLayer,
  reorder,
  ungroup,
  updateLayer,
  updateNode,
} from "../../src/core/commands.ts";
import { createEmptyDocument } from "../../src/core/document.ts";
import { DocStore } from "../../src/core/store.ts";

const L = "layer-drawing";

function fresh(): DocStore {
  return new DocStore(createEmptyDocument(new Date("2026-12-25T10:00:00Z")));
}

function box(s: DocStore, id: string, x: number, y: number, w = 100, h = 60, layer = L) {
  return addNode(s, { id, type: "box", layer, x, y, w, h, text: id });
}

describe("commands: nodes and frames", () => {
  it("adding a node inside a frame makes it a child of the frame", () => {
    const s = fresh();
    addNode(s, { id: "f", type: "frame", layer: L, x: 0, y: 0, w: 400, h: 300, text: "Frame" });
    box(s, "a", 50, 50);
    assert.equal(s.nodes.get("a")!.parent, "f");
    box(s, "b", 600, 50);
    assert.equal(s.nodes.get("b")!.parent, null);
  });

  it("moving a frame carries its contents and is one undo step", () => {
    const s = fresh();
    addNode(s, { id: "f", type: "frame", layer: L, x: 0, y: 0, w: 400, h: 300 });
    box(s, "a", 50, 50);
    const steps = s.historySize.undo;
    moveNodes(s, ["f"], 100, 20);
    assert.equal(s.nodes.get("f")!.x, 100);
    assert.equal(s.nodes.get("a")!.x, 150);
    assert.equal(s.nodes.get("a")!.y, 70);
    assert.equal(s.historySize.undo, steps + 1);
    s.undo();
    assert.equal(s.nodes.get("a")!.x, 50);
  });

  it("dragging a node out of a frame and into another reparents it", () => {
    const s = fresh();
    addNode(s, { id: "f1", type: "frame", layer: L, x: 0, y: 0, w: 300, h: 300 });
    addNode(s, { id: "f2", type: "frame", layer: L, x: 500, y: 0, w: 300, h: 300 });
    box(s, "a", 50, 50);
    moveNodes(s, ["a"], 500, 0);
    assert.equal(s.nodes.get("a")!.parent, "f2");
    moveNodes(s, ["a"], 0, 1000);
    assert.equal(s.nodes.get("a")!.parent, null);
  });

  it("nested frames pick the smallest containing frame", () => {
    const s = fresh();
    addNode(s, { id: "outer", type: "frame", layer: L, x: 0, y: 0, w: 1000, h: 1000 });
    addNode(s, { id: "inner", type: "frame", layer: L, x: 100, y: 100, w: 300, h: 300 });
    box(s, "a", 150, 150);
    assert.equal(s.nodes.get("a")!.parent, "inner");
    moveNodes(s, ["inner"], 0, 0);
  });

  it("deleting a frame deletes its contents and their connectors; undo restores all", () => {
    const s = fresh();
    addNode(s, { id: "f", type: "frame", layer: L, x: 0, y: 0, w: 400, h: 300 });
    box(s, "a", 20, 20);
    box(s, "b", 200, 20);
    box(s, "c", 800, 20);
    addEdge(s, { id: "ab", layer: L, from: "a", to: "b" });
    addEdge(s, { id: "bc", layer: L, from: "b", to: "c" });
    const result = deleteItems(s, ["f"]);
    assert.deepEqual(result, { nodes: 3, edges: 2 });
    assert.deepEqual([...s.nodes.keys()], ["c"]);
    assert.equal(s.edges.size, 0);
    s.undo();
    assert.equal(s.nodes.size, 4);
    assert.equal(s.edges.size, 2);
    assert.equal(s.nodes.get("a")!.parent, "f");
  });

  it("refuses edits on a locked layer and ignores locked items in bulk commands", () => {
    const s = fresh();
    box(s, "a", 0, 0);
    updateLayer(s, L, { locked: true });
    assert.throws(() => updateNode(s, "a", { text: "x" }), CommandError);
    assert.throws(() => box(s, "b", 0, 0), CommandError);
    assert.equal(moveNodes(s, ["a"], 10, 10), 0);
    assert.deepEqual(deleteItems(s, ["a"]), { nodes: 0, edges: 0 });
    assert.equal(s.nodes.get("a")!.x, 0);
  });

  it("refuses non-positive sizes", () => {
    const s = fresh();
    box(s, "a", 0, 0);
    assert.throws(() => updateNode(s, "a", { w: 0 }), CommandError);
    assert.throws(() => updateNode(s, "a", { h: -5 }), CommandError);
  });
});

describe("commands: connectors", () => {
  it("connects existing nodes and refuses missing ones", () => {
    const s = fresh();
    box(s, "a", 0, 0);
    box(s, "b", 300, 0);
    const e = addEdge(s, { layer: L, from: "a", to: "b", label: "calls" });
    assert.equal(s.edges.get(e.id)!.label, "calls");
    assert.throws(() => addEdge(s, { layer: L, from: "a", to: "zzz" }), CommandError);
  });

  it("deleting a node removes its connectors", () => {
    const s = fresh();
    box(s, "a", 0, 0);
    box(s, "b", 300, 0);
    addEdge(s, { id: "e", layer: L, from: "a", to: "b" });
    deleteItems(s, ["b"]);
    assert.equal(s.edges.size, 0);
  });
});

describe("commands: groups", () => {
  it("groups, expands and ungroups", () => {
    const s = fresh();
    box(s, "a", 0, 0);
    box(s, "b", 200, 0);
    box(s, "c", 400, 0);
    const g = groupNodes(s, ["a", "b"]);
    assert.deepEqual([...expandGroups(s, ["a"])].sort(), ["a", "b"]);
    assert.equal(ungroup(s, [g.id]), 1);
    assert.equal(s.nodes.get("a")!.group, null);
    assert.equal(s.groups.size, 0);
  });

  it("needs two members and dissolves groups that fall below two", () => {
    const s = fresh();
    box(s, "a", 0, 0);
    box(s, "b", 200, 0);
    assert.throws(() => groupNodes(s, ["a"]), CommandError);
    const g = groupNodes(s, ["a", "b"]);
    deleteItems(s, ["b"]);
    assert.equal(s.groups.has(g.id), false);
    assert.equal(s.nodes.get("a")!.group, null);
    s.undo();
    assert.equal(s.groups.has(g.id), true);
    assert.equal(s.nodes.get("b")!.group, g.id);
  });

  it("regrouping members of an old group dissolves the remainder", () => {
    const s = fresh();
    box(s, "a", 0, 0);
    box(s, "b", 200, 0);
    box(s, "c", 400, 0);
    const g1 = groupNodes(s, ["a", "b"]);
    groupNodes(s, ["b", "c"]);
    assert.equal(s.groups.has(g1.id), false);
    assert.equal(s.nodes.get("a")!.group, null);
  });
});

describe("commands: order, layers, alignment", () => {
  it("brings to front and sends to back within a layer", () => {
    const s = fresh();
    box(s, "a", 0, 0);
    box(s, "b", 10, 10);
    box(s, "c", 20, 20);
    reorder(s, ["a"], "front");
    const z = (id: string) => s.nodes.get(id)!.z;
    assert.ok(z("a") > z("b") && z("a") > z("c"));
    reorder(s, ["c"], "back");
    assert.ok(z("c") < z("b") && z("c") < z("a"));
  });

  it("bring forward passes exactly one overlapping node", () => {
    const s = fresh();
    box(s, "a", 0, 0);
    box(s, "b", 10, 10);
    box(s, "c", 20, 20);
    reorder(s, ["a"], "forward");
    const z = (id: string) => s.nodes.get(id)!.z;
    assert.ok(z("a") > z("b"));
    assert.ok(z("a") < z("c"));
  });

  it("adds, reorders, hides and deletes layers", () => {
    const s = fresh();
    const top = addLayer(s, "Notes");
    assert.deepEqual(s.layers.map((l) => l.name), ["Drawing", "Notes"]);
    moveLayer(s, top.id, -1);
    assert.deepEqual(s.layers.map((l) => l.name), ["Notes", "Drawing"]);
    updateLayer(s, top.id, { visible: false });
    assert.equal(s.layerById(top.id)!.visible, false);
    box(s, "a", 0, 0);
    moveToLayer(s, ["a"], L);
    deleteLayer(s, top.id);
    assert.equal(s.layers.length, 1);
    assert.throws(() => deleteLayer(s, L), CommandError);
    assert.throws(() => updateLayer(s, L, { name: "  " }), CommandError);
  });

  it("deleting a layer deletes its items and the connectors that touch them", () => {
    const s = fresh();
    const other = addLayer(s, "Other");
    box(s, "a", 0, 0);
    box(s, "b", 300, 0, 100, 60, other.id);
    addEdge(s, { id: "e", layer: L, from: "a", to: "b" });
    deleteLayer(s, other.id);
    assert.deepEqual([...s.nodes.keys()], ["a"]);
    assert.equal(s.edges.size, 0);
    s.undo();
    assert.equal(s.nodes.size, 2);
    assert.equal(s.edges.size, 1);
    assert.equal(s.layers.length, 2);
  });

  it("moves nodes and the connectors between them to another layer", () => {
    const s = fresh();
    const other = addLayer(s, "Other");
    box(s, "a", 0, 0);
    box(s, "b", 300, 0);
    box(s, "c", 600, 0);
    addEdge(s, { id: "ab", layer: L, from: "a", to: "b" });
    addEdge(s, { id: "bc", layer: L, from: "b", to: "c" });
    assert.equal(moveToLayer(s, ["a", "b"], other.id), 2);
    assert.equal(s.edges.get("ab")!.layer, other.id);
    assert.equal(s.edges.get("bc")!.layer, L);
  });

  it("aligns and distributes", () => {
    const s = fresh();
    box(s, "a", 0, 0, 100, 50);
    box(s, "b", 130, 40, 100, 50);
    box(s, "c", 400, 90, 100, 50);
    align(s, ["a", "b", "c"], "top");
    assert.deepEqual(["a", "b", "c"].map((id) => s.nodes.get(id)!.y), [0, 0, 0]);
    distribute(s, ["a", "b", "c"], "horizontal");
    assert.deepEqual(["a", "b", "c"].map((id) => s.nodes.get(id)!.x), [0, 200, 400]);
  });

  it("aligns and distributes a frame and nodes inside it the same way in any selection order (review, wave 2)", () => {
    // Frame f holds frame g, which holds box e; box d is outside, to the left and below.
    const scene = () => {
      const s = fresh();
      addNode(s, { id: "f", type: "frame", layer: L, x: 200, y: 0, w: 400, h: 300 });
      addNode(s, { id: "g", type: "frame", layer: L, x: 300, y: 40, w: 200, h: 200, parent: "f" });
      box(s, "e", 320, 80, 80, 40);
      box(s, "d", 0, 400, 100, 60);
      assert.equal(s.nodes.get("g")!.parent, "f");
      assert.equal(s.nodes.get("e")!.parent, "g");
      return s;
    };
    const xs = (s: DocStore) => ["f", "g", "e", "d"].map((id) => s.nodes.get(id)!.x);
    // Before the fix (0.1.0) a node was shifted from where it was before the command, not from where the
    // outer frame had carried it: e ended at x -180, and with g selected first, g at -200, outside f.
    for (const order of [["f", "g", "d"], ["g", "f", "d"], ["d", "g", "f"]]) {
      const s = scene();
      align(s, order, "left");
      assert.deepEqual(xs(s), [0, 0, 20, 0], `align left, order ${order}`);
    }
    const spread = new Set<string>();
    for (const order of [["f", "g", "d"], ["g", "f", "d"], ["d", "g", "f"]]) {
      const s = scene();
      distribute(s, order, "vertical");
      spread.add(JSON.stringify(["f", "g", "e", "d"].map((id) => s.nodes.get(id)!.y)));
    }
    assert.equal(spread.size, 1, `distribute gave different results: ${[...spread].join(" / ")}`);
  });
});

describe("commands: fragments", () => {
  it("duplicates nodes with fresh ids, keeping inner connectors, frames and groups", () => {
    const s = fresh();
    addNode(s, { id: "f", type: "frame", layer: L, x: 0, y: 0, w: 600, h: 300 });
    box(s, "a", 20, 20);
    box(s, "b", 300, 20);
    addEdge(s, { id: "ab", layer: L, from: "a", to: "b" });
    groupNodes(s, ["a", "b"]);
    const ids = duplicate(s, ["f"], L, 1000);
    assert.equal(ids.length, 3);
    assert.equal(s.nodes.size, 6);
    assert.equal(s.edges.size, 2);
    assert.equal(s.groups.size, 2);
    const copies = ids.map((id) => s.nodes.get(id)!);
    const frame = copies.find((n) => n.type === "frame")!;
    for (const c of copies.filter((n) => n.type !== "frame")) assert.equal(c.parent, frame.id);
    assert.ok(copies.every((n) => !["f", "a", "b"].includes(n.id)));
  });

  it("a fragment pasted into another document drops references it does not carry", () => {
    const a = fresh();
    box(a, "x", 0, 0);
    box(a, "y", 200, 0);
    addEdge(a, { layer: L, from: "x", to: "y" });
    const fragment = extractFragment(a, ["x"]);
    assert.equal(fragment.edges.length, 0);
    const b = fresh();
    const ids = insertFragment(b, fragment, { layer: L, dx: 5, dy: 5 });
    assert.equal(ids.length, 1);
    assert.equal(b.nodes.get(ids[0]!)!.x, 5);
  });

  it("a fragment as a document of its own keeps a parent only when the parent comes with it", () => {
    const s = fresh();
    const second = addLayer(s, "Second").id;
    addNode(s, { id: "f", type: "frame", layer: L, x: 0, y: 0, w: 400, h: 300, text: "Frame" });
    box(s, "in", 50, 50);
    addNode(s, { id: "g", type: "frame", layer: second, x: 1000, y: 0, w: 400, h: 300, text: "Other" });
    addNode(s, { id: "out", type: "box", layer: second, x: 1050, y: 50, w: 100, h: 60, text: "out" });
    addEdge(s, { layer: L, from: "in", to: "out" });
    assert.equal(s.nodes.get("out")!.parent, "g");
    const layer = createEmptyDocument().layers[0]!;
    const doc = fragmentDocument(s.meta, layer, extractFragment(s, ["f", "out"]));
    const nodes = [...doc.nodes];
    assert.deepEqual(nodes.map((n) => [n.id, n.parent, n.layer]).sort(), [["f", null, layer.id], ["in", "f", layer.id], ["out", null, layer.id]]);
    assert.deepEqual([...doc.edges].map((e) => e.layer), [layer.id]);
    assert.deepEqual(doc.layers, [layer]);
    assert.notEqual(doc.meta, s.meta, "a copy of the title block");
  });
});
