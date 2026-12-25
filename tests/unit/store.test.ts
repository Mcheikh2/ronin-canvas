import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEmptyDocument, makeEdge, makeNode } from "../../src/core/document.ts";
import { DocStore, StoreError, type ChangeSet, type ChangeSource } from "../../src/core/store.ts";

function store(): DocStore {
  return new DocStore(createEmptyDocument(new Date("2026-12-25T10:00:00Z")));
}

const L = "layer-drawing";

describe("DocStore transactions", () => {
  it("applies a transaction and records one undo step", () => {
    const s = store();
    s.transact("Add", (tx) => {
      tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 0, y: 0, w: 100, h: 50 }));
      tx.putNode(makeNode({ id: "b", type: "box", layer: L, x: 200, y: 0, w: 100, h: 50 }));
    });
    assert.equal(s.nodes.size, 2);
    assert.equal(s.historySize.undo, 1);
    assert.equal(s.undoLabel, "Add");
  });

  it("undo and redo restore the exact objects", () => {
    const s = store();
    s.transact("Add", (tx) => tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 0, y: 0, w: 100, h: 50 })));
    const original = s.nodes.get("a")!;
    s.transact("Move", (tx) => tx.patchNode("a", { x: 40 }));
    const moved = s.nodes.get("a")!;
    assert.equal(moved.x, 40);
    s.undo();
    assert.equal(s.nodes.get("a"), original);
    s.redo();
    assert.equal(s.nodes.get("a"), moved);
    s.undo();
    s.undo();
    assert.equal(s.nodes.size, 0);
    assert.equal(s.canUndo, false);
    s.redo();
    assert.equal(s.nodes.get("a"), original);
  });

  it("a new edit clears the redo stack", () => {
    const s = store();
    s.transact("Add", (tx) => tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 0, y: 0, w: 10, h: 10 })));
    s.undo();
    assert.equal(s.canRedo, true);
    s.transact("Add other", (tx) => tx.putNode(makeNode({ id: "b", type: "box", layer: L, x: 0, y: 0, w: 10, h: 10 })));
    assert.equal(s.canRedo, false);
  });

  it("rolls back every change when the transaction throws", () => {
    const s = store();
    s.transact("Add", (tx) => tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 0, y: 0, w: 10, h: 10 })));
    const before = s.nodes.get("a");
    assert.throws(
      () =>
        s.transact("Broken", (tx) => {
          tx.patchNode("a", { x: 99 });
          tx.putNode(makeNode({ id: "b", type: "box", layer: L, x: 0, y: 0, w: 10, h: 10 }));
          tx.putEdge(makeEdge({ id: "e", layer: L, from: "a", to: "missing" }));
        }),
      StoreError,
    );
    assert.equal(s.nodes.get("a"), before);
    assert.equal(s.nodes.has("b"), false);
    assert.equal(s.edges.size, 0);
    assert.equal(s.historySize.undo, 1);
  });

  it("refuses nodes on a missing layer and invalid rectangles", () => {
    const s = store();
    assert.throws(() => s.transact("x", (tx) => tx.putNode(makeNode({ type: "box", layer: "nope", x: 0, y: 0, w: 1, h: 1 }))), StoreError);
    assert.throws(() => s.transact("x", (tx) => tx.putNode(makeNode({ type: "box", layer: L, x: 0, y: 0, w: 0, h: 1 }))), StoreError);
    assert.throws(() => s.transact("x", (tx) => tx.putNode(makeNode({ type: "box", layer: L, x: NaN, y: 0, w: 5, h: 1 }))), StoreError);
    assert.equal(s.nodes.size, 0);
  });

  it("merges consecutive transactions with the same merge key", () => {
    const s = store();
    s.transact("Add", (tx) => tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 0, y: 0, w: 10, h: 10 })));
    for (let i = 1; i <= 5; i++) s.transact("Nudge", (tx) => tx.patchNode("a", { x: i }), { mergeKey: "nudge:a" });
    assert.equal(s.historySize.undo, 2);
    s.undo();
    assert.equal(s.nodes.get("a")!.x, 0);
    s.redo();
    assert.equal(s.nodes.get("a")!.x, 5);
  });

  it("breakMerge stops merging", () => {
    const s = store();
    s.transact("Add", (tx) => tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 0, y: 0, w: 10, h: 10 })));
    s.transact("Nudge", (tx) => tx.patchNode("a", { x: 1 }), { mergeKey: "k" });
    s.breakMerge();
    s.transact("Nudge", (tx) => tx.patchNode("a", { x: 2 }), { mergeKey: "k" });
    assert.equal(s.historySize.undo, 3);
  });

  it("drops no-op changes and records nothing for an empty transaction", () => {
    const s = store();
    s.transact("Add", (tx) => tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 0, y: 0, w: 10, h: 10 })));
    const node = s.nodes.get("a")!;
    s.transact("Nothing", (tx) => {
      tx.patchNode("a", { x: 50 });
      tx.putNode(node);
    });
    assert.equal(s.historySize.undo, 1);
  });

  it("keeps the edge and child indexes in step through undo and redo", () => {
    const s = store();
    s.transact("Add", (tx) => {
      tx.putNode(makeNode({ id: "f", type: "frame", layer: L, x: 0, y: 0, w: 500, h: 500 }));
      tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 10, y: 10, w: 10, h: 10, parent: "f" }));
      tx.putNode(makeNode({ id: "b", type: "box", layer: L, x: 100, y: 10, w: 10, h: 10, parent: "f" }));
      tx.putEdge(makeEdge({ id: "e", layer: L, from: "a", to: "b" }));
    });
    assert.deepEqual([...s.childrenOf("f")].sort(), ["a", "b"]);
    assert.deepEqual([...s.edgesOf("a")], ["e"]);
    s.transact("Remove", (tx) => {
      tx.removeEdge("e");
      tx.removeNode("a");
    });
    assert.deepEqual([...s.childrenOf("f")], ["b"]);
    assert.equal(s.edgesOf("b").size, 0);
    s.undo();
    assert.deepEqual([...s.childrenOf("f")].sort(), ["a", "b"]);
    assert.deepEqual([...s.edgesOf("b")], ["e"]);
    assert.deepEqual(s.descendantsOf("f").sort(), ["a", "b"]);
  });

  it("notifies listeners with the source of each change", () => {
    const s = store();
    const seen: Array<[ChangeSource, number]> = [];
    s.subscribe((cs: ChangeSet, source) => seen.push([source, cs.nodes.size]));
    s.transact("Add", (tx) => tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 0, y: 0, w: 10, h: 10 })));
    s.undo();
    s.redo();
    s.replaceAll(createEmptyDocument());
    assert.deepEqual(seen, [
      ["edit", 1],
      ["undo", 1],
      ["redo", 1],
      ["load", 1],
    ]);
    assert.equal(s.canUndo, false);
  });

  it("a transaction with record: false changes the document without an undo step", () => {
    const s = store();
    s.transact("Add", (tx) => tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 0, y: 0, w: 10, h: 10 })));
    s.transact("Refresh", (tx) => tx.patchNode("a", { text: "fresh" }), { record: false });
    assert.equal(s.nodes.get("a")!.text, "fresh");
    assert.equal(s.historySize.undo, 1);
  });

  it("caps the history", () => {
    const s = store();
    s.transact("Add", (tx) => tx.putNode(makeNode({ id: "a", type: "box", layer: L, x: 0, y: 0, w: 10, h: 10 })));
    for (let i = 0; i < 400; i++) s.transact("Move", (tx) => tx.patchNode("a", { x: i + 1 }));
    assert.equal(s.historySize.undo, 300);
  });
});
