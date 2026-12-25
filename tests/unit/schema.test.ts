import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BUILTIN_SPECS } from "../../src/core/builtin-specs.ts";
import { addEdge, addNode, groupNodes } from "../../src/core/commands.ts";
import { createEmptyDocument } from "../../src/core/document.ts";
import { NodeTypeRegistry } from "../../src/core/registry.ts";
import { DocumentError, FORMAT_VERSION, MIGRATIONS, NewerVersionError, parseDocument, serialize, stringify, validateDocument } from "../../src/core/schema.ts";
import { DocStore } from "../../src/core/store.ts";

const registry = new NodeTypeRegistry();
for (const s of BUILTIN_SPECS) registry.register(s);
const L = "layer-drawing";

function sample(): DocStore {
  const s = new DocStore(createEmptyDocument(new Date("2026-12-25T10:00:00Z")));
  addNode(s, { id: "f", type: "frame", layer: L, x: 0, y: 0, w: 800, h: 400, text: "Engine" });
  addNode(s, { id: "a", type: "box", layer: L, x: 20, y: 40, w: 120, h: 60, text: "Scheduler", data: { shape: "rect" } });
  addNode(s, { id: "b", type: "box", layer: L, x: 300, y: 40, w: 120, h: 60, text: "Store", data: { shape: "cylinder" } });
  addNode(s, { id: "n", type: "note", layer: L, x: 20, y: 200, w: 200, h: 100, text: "# Note\n**bold**" });
  addNode(s, { id: "c", type: "code", layer: L, x: 300, y: 200, w: 300, h: 100, text: "SELECT 1;", data: { language: "sql" } });
  addEdge(s, { id: "e1", layer: L, from: "a", to: "b", label: "claims", route: "curved" });
  groupNodes(s, ["n", "c"], "docs");
  return s;
}

function file(): Record<string, unknown> {
  return JSON.parse(stringify(sample().snapshot(), new Date("2026-12-25T11:00:00Z")));
}

/** The loaded snapshot keeps every rule the store and renderer rely on. */
function assertConsistent(snapshot: ReturnType<typeof parseDocument>["snapshot"]): void {
  const nodes = new Map([...snapshot.nodes].map((n) => [n.id, n]));
  const layers = new Set(snapshot.layers.map((l) => l.id));
  const groups = new Set([...snapshot.groups].map((g) => g.id));
  for (const n of nodes.values()) {
    assert.ok(layers.has(n.layer));
    assert.ok(n.w > 0 && n.h > 0 && Number.isFinite(n.x) && Number.isFinite(n.y));
    if (n.parent) assert.equal(nodes.get(n.parent)?.type, "frame");
    if (n.group) assert.ok(groups.has(n.group));
  }
  for (const e of snapshot.edges) assert.ok(nodes.has(e.from.node) && nodes.has(e.to.node));
}

describe("file format", () => {
  it("round-trips a document exactly", () => {
    const s = sample();
    const text = stringify(s.snapshot(), new Date("2026-12-25T11:00:00Z"));
    const { snapshot, warnings } = parseDocument(text, registry);
    assert.deepEqual(warnings, []);
    const again = new DocStore(snapshot);
    assert.deepEqual([...again.nodes.values()], [...s.nodes.values()]);
    assert.deepEqual([...again.edges.values()], [...s.edges.values()]);
    assert.deepEqual([...again.groups.values()], [...s.groups.values()]);
    assert.equal(again.meta.modified, "2026-12-25T11:00:00.000Z");
    assert.equal(again.nodes.get("a")!.parent, "f");
  });

  it("refuses text that is not JSON (a truncated file) with a clear message", () => {
    const text = stringify(sample().snapshot());
    assert.throws(() => parseDocument(text.slice(0, Math.floor(text.length / 2)), registry), (e: unknown) => e instanceof DocumentError && /not valid JSON.*truncated/.test(e.message));
  });

  it("refuses other JSON files", () => {
    assert.throws(() => parseDocument('{"hello": 1}', registry), /not a Ronin Canvas file/);
    assert.throws(() => parseDocument("[]", registry), DocumentError);
    assert.throws(() => parseDocument("null", registry), DocumentError);
  });

  it("refuses files from a newer version and says nothing was changed", () => {
    const f = file();
    f["version"] = FORMAT_VERSION + 1;
    assert.throws(() => validateDocument(f, registry), (e: unknown) => e instanceof DocumentError && /newer Ronin Canvas.*Nothing was changed/.test(e.message));
    // Its own type, so the app can tell a newer autosave (keep it, never overwrite) from a damaged one.
    assert.throws(() => validateDocument(f, registry), (e: unknown) => e instanceof NewerVersionError && e.version === FORMAT_VERSION + 1);
    assert.throws(() => parseDocument("{broken", registry), (e: unknown) => e instanceof DocumentError && !(e instanceof NewerVersionError));
  });

  it("refuses version numbers that are not whole numbers from 1 (version 1 is the first format)", () => {
    for (const v of [0, 0.5, -1, "1", null]) {
      const f = file();
      f["version"] = v;
      assert.throws(() => validateDocument(f, registry), /version: must be a whole number from 1/, String(v));
    }
    assert.deepEqual(Object.keys(MIGRATIONS), [], "no migrations exist yet");
  });

  it("names the place of a wrong-typed field", () => {
    const f = file();
    (f["nodes"] as Array<Record<string, unknown>>)[1]!["x"] = "12";
    assert.throws(() => validateDocument(f, registry), (e: unknown) => e instanceof DocumentError && e.path === "nodes[1].x");
    const g = file();
    (g["edges"] as Array<Record<string, unknown>>)[0]!["route"] = "zigzag";
    assert.throws(() => validateDocument(g, registry), /edges\[0\]\.route: must be one of orthogonal, curved, straight/);
    const h = file();
    (h["layers"] as unknown[]).length = 0;
    assert.throws(() => validateDocument(h, registry), /at least one layer/);
  });

  it("refuses non-finite numbers, negative sizes and invalid ids", () => {
    for (const [field, value] of [["w", -5], ["h", 0], ["y", 1e300], ["id", "has space"], ["id", "<script>"]] as const) {
      const f = file();
      (f["nodes"] as Array<Record<string, unknown>>)[0]![field] = value;
      assert.throws(() => validateDocument(f, registry), DocumentError, `${field}=${value}`);
    }
  });

  it("repairs dangling references with warnings instead of failing", () => {
    const f = file();
    const nodes = f["nodes"] as Array<Record<string, unknown>>;
    nodes.find((n) => n["id"] === "a")!["parent"] = "ghost";
    nodes.find((n) => n["id"] === "b")!["group"] = "ghost-group";
    (f["edges"] as Array<Record<string, unknown>>).push({ id: "dangling", layer: L, from: { node: "a" }, to: { node: "nobody" } });
    const { snapshot, warnings } = validateDocument(f, registry);
    assertConsistent(snapshot);
    assert.ok(warnings.some((w) => /frame "ghost" is missing/.test(w)));
    assert.ok(warnings.some((w) => /group "ghost-group" is missing/.test(w)));
    assert.ok(warnings.some((w) => /connector was removed/.test(w)));
    assert.equal([...snapshot.edges].length, 1);
  });

  it("cuts frame loops and parents that are not frames", () => {
    const f = file();
    const nodes = f["nodes"] as Array<Record<string, unknown>>;
    nodes.push({ id: "f2", type: "frame", layer: L, x: 0, y: 0, w: 10, h: 10, parent: "f3" });
    nodes.push({ id: "f3", type: "frame", layer: L, x: 0, y: 0, w: 10, h: 10, parent: "f2" });
    nodes.find((n) => n["id"] === "b")!["parent"] = "a";
    const { snapshot, warnings } = validateDocument(f, registry);
    assertConsistent(snapshot);
    assert.ok(warnings.some((w) => /loop/.test(w)));
    assert.equal([...snapshot.nodes].find((n) => n.id === "b")!.parent, null);
  });

  it("handles a long chain of nested frames in linear time", () => {
    const f = file();
    const nodes = f["nodes"] as Array<Record<string, unknown>>;
    for (let i = 0; i < 20000; i++) nodes.push({ id: `c${i}`, type: "frame", layer: L, x: 0, y: 0, w: 10, h: 10, parent: i ? `c${i - 1}` : null });
    const t0 = performance.now();
    const { snapshot } = validateDocument(f, registry);
    assert.ok(performance.now() - t0 < 3000);
    assertConsistent(snapshot);
  });

  it("resets invalid data of a known type with a warning", () => {
    const f = file();
    (f["nodes"] as Array<Record<string, unknown>>).find((n) => n["id"] === "b")!["data"] = { shape: "blob" };
    const { snapshot, warnings } = validateDocument(f, registry);
    assert.equal([...snapshot.nodes].find((n) => n.id === "b")!.data["shape"], "rect");
    assert.ok(warnings.some((w) => /settings were reset/.test(w)));
  });

  it("keeps nodes of types that are not installed, with their data, and drops prototype keys", () => {
    const f = file();
    (f["nodes"] as Array<Record<string, unknown>>).push(JSON.parse('{"id":"p","type":"acme.widget","layer":"layer-drawing","x":0,"y":0,"w":10,"h":10,"data":{"k":[1,2,{"x":"y"}],"__proto__":{"polluted":true}}}'));
    const { snapshot, warnings } = validateDocument(f, registry);
    const p = [...snapshot.nodes].find((n) => n.id === "p")!;
    assert.deepEqual(p.data, { k: [1, 2, { x: "y" }] });
    assert.equal(({} as Record<string, unknown>)["polluted"], undefined);
    assert.ok(warnings.some((w) => /not installed/.test(w)));
  });

  it("dissolves groups with fewer than two members", () => {
    const f = file();
    (f["groups"] as unknown[]).push({ id: "lonely", name: "" });
    (f["nodes"] as Array<Record<string, unknown>>).find((n) => n["id"] === "a")!["group"] = "lonely";
    const { snapshot, warnings } = validateDocument(f, registry);
    assert.equal([...snapshot.groups].some((g) => g.id === "lonely"), false);
    assert.ok(warnings.some((w) => /dissolved/.test(w)));
  });

  it("fills missing meta fields with defaults and warns", () => {
    const f = file();
    delete (f["meta"] as Record<string, unknown>)["drawingNo"];
    const { snapshot, warnings } = validateDocument(f, registry);
    assert.equal(snapshot.meta.drawingNo, "RC-0001");
    assert.ok(warnings.some((w) => /meta.drawingNo/.test(w)));
  });

  it("refuses bad image assets", () => {
    const f = file();
    (f["assets"] as unknown[]).push({ id: "a0123456789abcdef", mime: "image/svg+xml", data: "", w: 1, h: 1 });
    assert.throws(() => validateDocument(f, registry), /mime/);
    const g = file();
    (g["assets"] as unknown[]).push({ id: "a0123456789abcdef", mime: "image/png", data: "not base64!", w: 1, h: 1 });
    assert.throws(() => validateDocument(g, registry), /base64/);
  });

  it("survives random damage: every mutation either loads consistently or fails with DocumentError", () => {
    const base = JSON.stringify(file());
    let seed = 12345;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const junk = [null, 0, -1, 1e309, "", "x", [], {}, true, "layer-drawing", "f"];
    let loaded = 0;
    let refused = 0;
    for (let round = 0; round < 400; round++) {
      const doc = JSON.parse(base);
      // Pick a random path and replace or delete the value there.
      let target: Record<string, unknown> | unknown[] = doc;
      for (let depth = 0; depth < 4; depth++) {
        const keys = Object.keys(target);
        if (keys.length === 0) break;
        const k = keys[Math.floor(rand() * keys.length)]!;
        const v = (target as Record<string, unknown>)[k];
        if (v && typeof v === "object" && rand() < 0.7) {
          target = v as Record<string, unknown>;
          continue;
        }
        if (rand() < 0.3 && !Array.isArray(target)) delete (target as Record<string, unknown>)[k];
        else (target as Record<string, unknown>)[k] = junk[Math.floor(rand() * junk.length)];
        break;
      }
      try {
        const { snapshot } = validateDocument(doc, registry);
        assertConsistent(snapshot);
        new DocStore(snapshot);
        loaded++;
      } catch (err) {
        assert.ok(err instanceof DocumentError, `unexpected ${String(err)}`);
        refused++;
      }
    }
    assert.ok(loaded > 0 && refused > 0, `loaded ${loaded}, refused ${refused}`);
  });

  it("serialize produces the declared shape", () => {
    const f = serialize(sample().snapshot());
    assert.equal(f.format, "ronin-canvas");
    assert.equal(f.version, 1);
    assert.equal(f.nodes.length, 5);
  });
});
