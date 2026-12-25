// The example plugin (service-status node) and the registry contract it relies on: status files are
// untrusted input, validated field by field; a drawing with damaged plugin data opens with the data reset.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { DataError, NodeTypeRegistry } from "../../src/core/registry.ts";
import { parseDocument, stringify } from "../../src/core/schema.ts";
import { createEmptyDocument } from "../../src/core/document.ts";
import { createRegistry } from "../../src/plugins.ts";
import { MAX_FILE_BYTES, MAX_SERVICES, parseStatusFile, serviceStatusType, validateStatusData } from "../../examples/plugins/service-status/service-status.ts";

const fixture = readFileSync(new URL("../../examples/plugins/service-status/status.fixture.json", import.meta.url), "utf8");

describe("service-status plugin", () => {
  it("reads the fixture file and marks it as fixture data", () => {
    const d = parseStatusFile("status.fixture.json", fixture, new Date("2026-12-25T10:00:00Z"));
    assert.equal(d.services.length, 5);
    assert.equal(d.fixture, true);
    assert.equal(d.source, "status.fixture.json");
    assert.equal(d.loadedAt, "2026-12-25T10:00:00.000Z");
    assert.deepEqual(d.services.map((s) => s.status), ["up", "up", "degraded", "down", "unknown"]);
  });

  it("rejects malformed files with a reason", () => {
    const cases: Array<[string, RegExp]> = [
      ["{ nope", /not valid JSON/],
      ["[1, 2]", /must be an object/],
      [JSON.stringify({ services: "all good" }), /services must be a list/],
      [JSON.stringify({ services: Array.from({ length: MAX_SERVICES + 1 }, (_, i) => ({ name: `s${i}`, status: "up" })) }), /at most 40/],
      [JSON.stringify({ services: [{ name: "x", status: "exploded" }] }), /status must be one of/],
      [JSON.stringify({ services: [{ name: "", status: "up" }] }), /has no name/],
      [JSON.stringify({ services: [{ name: "x".repeat(81), status: "up" }] }), /longer than 80/],
      [JSON.stringify({ services: [{ name: "x", status: "up", detail: 42 }] }), /must be text/],
      [JSON.stringify({ services: [], fixture: "yes" }), /fixture must be true or false/],
      ["x".repeat(MAX_FILE_BYTES + 1), /larger than 256 KB/],
    ];
    for (const [text, reason] of cases) {
      assert.throws(() => parseStatusFile("status.json", text), (err: unknown) => err instanceof DataError && reason.test(err.message), `expected ${reason} for ${text.slice(0, 40)}`);
    }
  });

  it("keeps markup in names as plain text", () => {
    const d = validateStatusData({ services: [{ name: "<img src=x onerror=alert(1)>", status: "down" }] });
    assert.equal(d.services[0]!.name, "<img src=x onerror=alert(1)>");
  });

  it("is registered next to the built-in types and its defaults pass its own validator", () => {
    const reg = createRegistry();
    assert.ok(reg.has("example.service-status"));
    assert.ok(reg.has("box") && reg.has("note") && reg.has("code") && reg.has("frame"));
    assert.deepEqual(serviceStatusType.validateData(serviceStatusType.defaultData()), serviceStatusType.defaultData());
  });

  it("refuses bad registrations", () => {
    const reg = new NodeTypeRegistry();
    assert.throws(() => reg.register({ ...serviceStatusType, type: "Bad Name" }), /invalid node type name/);
    reg.register(serviceStatusType);
    assert.throws(() => reg.register(serviceStatusType), /already registered/);
    assert.throws(() => new NodeTypeRegistry().register({ ...serviceStatusType, type: "x.zero", defaultSize: { w: 0, h: 10 } }), /positive default size/);
    assert.throws(() => new NodeTypeRegistry().register({ ...serviceStatusType, type: "x.bad-defaults", defaultData: () => ({ services: "no" }) }), DataError);
  });

  it("a drawing with damaged plugin data opens with the data reset and a warning", () => {
    const reg = createRegistry();
    const doc = createEmptyDocument();
    const layer = doc.layers[0]!.id;
    const node = { id: "status1", type: "example.service-status", layer, x: 0, y: 0, w: 300, h: 190, z: 1, parent: null, group: null, text: "Prod", style: { stroke: "solid", fill: "paper", weight: "hair" }, data: { services: [{ name: "api", status: "on fire" }] } } as const;
    const text = stringify({ ...doc, nodes: [node] } as never);
    const loaded = parseDocument(text, reg);
    assert.equal(loaded.warnings.length, 1);
    assert.match(loaded.warnings[0]!, /settings were reset/);
    assert.deepEqual([...loaded.snapshot.nodes][0]!.data, serviceStatusType.defaultData());
    // A drawing naming a type this build does not have keeps the node as a placeholder.
    const unknown = stringify({ ...doc, nodes: [{ ...node, id: "u1", type: "someone.else", data: { anything: [1, 2] } }] } as never);
    const u = parseDocument(unknown, reg);
    assert.match(u.warnings.join(" "), /not installed/);
    assert.deepEqual([...u.snapshot.nodes][0]!.data, { anything: [1, 2] });
  });
});
