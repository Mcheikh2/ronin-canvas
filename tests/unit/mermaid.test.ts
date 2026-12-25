import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { insertFragment } from "../../src/core/commands.ts";
import { createEmptyDocument } from "../../src/core/document.ts";
import { MermaidError } from "../../src/core/mermaid/common.ts";
import { parseFlowchart } from "../../src/core/mermaid/flowchart.ts";
import { importMermaid } from "../../src/core/mermaid/index.ts";
import { parseSequence, splitAlias } from "../../src/core/mermaid/sequence.ts";
import { BUILTIN_SPECS, NOTE_PAD_X, NOTE_PAD_Y } from "../../src/core/builtin-specs.ts";
import { layoutMarkdown } from "../../src/core/text/markdown.ts";
import { NodeTypeRegistry } from "../../src/core/registry.ts";
import { parseDocument, stringify } from "../../src/core/schema.ts";
import { DocStore } from "../../src/core/store.ts";
import { ApproxMeasurer } from "../../src/core/text/measure.ts";

const m = new ApproxMeasurer();
const types = new NodeTypeRegistry();
for (const s of BUILTIN_SPECS) types.register(s);

function edgeSummary(src: string) {
  return parseFlowchart(src).edges.map((e) => `${e.from}>${e.to}:${e.line}:${e.startMarker}/${e.endMarker}:${e.length}${e.invisible ? ":inv" : ""}${e.label ? `:"${e.label}"` : ""}`);
}

function expectError(fn: () => unknown, line: number, pattern: RegExp) {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof MermaidError, `expected a MermaidError, got ${String(err)}`);
    assert.equal(err.line, line, `line of "${err.message}"`);
    assert.match(err.message, pattern);
    return true;
  });
}

describe("mermaid flowchart parser", () => {
  it("reads every direction keyword", () => {
    assert.equal(parseFlowchart("flowchart TD\nA").direction, "TB");
    assert.equal(parseFlowchart("graph TB\nA").direction, "TB");
    assert.equal(parseFlowchart("flowchart LR\nA").direction, "LR");
    assert.equal(parseFlowchart("flowchart RL\nA").direction, "RL");
    assert.equal(parseFlowchart("flowchart BT\nA").direction, "BT");
    assert.equal(parseFlowchart("flowchart\nA").direction, "TB");
  });

  it("maps every node shape", () => {
    const g = parseFlowchart(
      "flowchart TD\n a[rect]\n b(round)\n c([stadium])\n d[[sub]]\n e[(db)]\n f((circle))\n g(((double)))\n h>flag]\n i{decide}\n j{{hex}}\n k[/in/]\n l[\\out\\]\n m[/trap\\]\n n[\\inv/]",
    );
    const shapes = Object.fromEntries([...g.nodes.values()].map((n) => [n.id, n.shape]));
    assert.deepEqual(shapes, {
      a: "rect", b: "chamfer", c: "stadium", d: "subroutine", e: "cylinder", f: "circle", g: "doublecircle",
      h: "asymmetric", i: "diamond", j: "hexagon", k: "parallelogram", l: "parallelogram-alt", m: "trapezoid", n: "trapezoid-alt",
    });
    assert.equal(g.nodes.get("i")!.label, "decide");
  });

  it("reads link styles, markers and lengths", () => {
    assert.deepEqual(edgeSummary("flowchart LR\nA-->B\nA---B\nA-.->B\nA-.-B\nA==>B\nA===B\nA--oB2\nA --x C\nA<-->B\nA o--o B\nA x--x B\nA--->B\nA~~~B"), [
      "A>B:solid:none/arrow:1",
      "A>B:solid:none/none:1",
      "A>B:dashed:none/arrow:1",
      "A>B:dashed:none/none:1",
      "A>B:thick:none/arrow:1",
      "A>B:thick:none/none:1",
      "A>B2:solid:none/circle:1",
      "A>C:solid:none/cross:1",
      "A>B:solid:arrow/arrow:1",
      "A>B:solid:circle/circle:1",
      "A>B:solid:cross/cross:1",
      "A>B:solid:none/arrow:2",
      "A>B:solid:none/none:1:inv",
    ]);
  });

  it("reads labels made of link characters, and long ones in linear time (review, wave 2)", () => {
    assert.deepEqual(edgeSummary("flowchart LR\nA-. wait... .->B\nA-- a-b -->C\nA== a=b ==>D\nA-. ... .-E"), [
      'A>B:dashed:none/arrow:1:"wait..."',
      'A>C:solid:none/arrow:1:"a-b"',
      'A>D:thick:none/arrow:1:"a=b"',
      'A>E:dashed:none/none:1:"..."',
    ]);
    // Every dot of a long dotted label was tried as the start of the closing ".->": 20 s for 190,000 dots.
    const dots = ".".repeat(90_000);
    for (const src of [`flowchart LR\nA -. x${dots}x`, `flowchart LR\nA -. x${dots}x .-> B`]) {
      const t = performance.now();
      try {
        parseFlowchart(src);
      } catch (err) {
        assert.ok(err instanceof MermaidError, String(err));
      }
      const ms = performance.now() - t;
      assert.ok(ms < 1000, `${src.slice(13, 30)}... took ${ms.toFixed(0)} ms`);
    }
  });

  it("reads both label syntaxes, chains and ampersands", () => {
    assert.deepEqual(edgeSummary("flowchart LR\nA-- yes -->B\nA-->|no|C\nA-. maybe .->D\nA== must ==>E\nA -- not now --- F"), [
      'A>B:solid:none/arrow:1:"yes"',
      'A>C:solid:none/arrow:1:"no"',
      'A>D:dashed:none/arrow:1:"maybe"',
      'A>E:thick:none/arrow:1:"must"',
      'A>F:solid:none/none:1:"not now"',
    ]);
    assert.deepEqual(edgeSummary("flowchart LR\nA --> B --> C\nX & Y --> Z & W"), [
      "A>B:solid:none/arrow:1",
      "B>C:solid:none/arrow:1",
      "X>Z:solid:none/arrow:1",
      "X>W:solid:none/arrow:1",
      "Y>Z:solid:none/arrow:1",
      "Y>W:solid:none/arrow:1",
    ]);
  });

  it("decodes labels without ever producing HTML", () => {
    const g = parseFlowchart('flowchart TD\nA["a ; b [c] #quot;q#quot; #35;1"]\nB[one<br/>two<br>three]\nC[<b>bold</b> &amp; &lt;tag&gt;]\nD["`markdown string`"]');
    assert.equal(g.nodes.get("A")!.label, 'a ; b [c] "q" #1');
    assert.equal(g.nodes.get("B")!.label, "one\ntwo\nthree");
    assert.equal(g.nodes.get("C")!.label, "bold & <tag>");
    assert.equal(g.nodes.get("D")!.label, "markdown string");
    assert.ok(g.warnings.some((w) => /plain text/.test(w.message)));
  });

  it("keeps ids with dashes and dots apart from links", () => {
    const g = parseFlowchart("flowchart LR\napi-gateway --> auth.v2\nx-1-.->y");
    assert.deepEqual([...g.nodes.keys()], ["api-gateway", "auth.v2", "x-1", "y"]);
  });

  it("splits statements on semicolons and ignores comments", () => {
    const g = parseFlowchart("%% leading comment\nflowchart LR; A-->B; B-->C %% trailing\n%% A-->Z\n");
    assert.equal(g.edges.length, 2);
    assert.ok(!g.nodes.has("Z"));
  });

  it("nests subgraphs and links to them", () => {
    const g = parseFlowchart("flowchart TB\nsubgraph outer [Outer box]\n  subgraph inner\n    A --> B\n  end\n  C\nend\nD --> outer\nsubgraph \"Quoted title\"\n  E\nend");
    assert.equal(g.subgraphs.get("outer")!.title, "Outer box");
    assert.equal(g.subgraphs.get("inner")!.parent, "outer");
    assert.equal(g.nodes.get("A")!.parent, "inner");
    assert.equal(g.nodes.get("C")!.parent, "outer");
    assert.equal(g.nodes.get("D")!.parent, null);
    assert.ok(!g.nodes.has("outer"), "a bare reference to a subgraph is not a node");
    assert.equal(g.subgraphs.get("Quoted_title")!.title, "Quoted title");
    assert.equal(g.nodes.get("E")!.parent, "Quoted_title");
  });

  it("a node first mentioned outside joins the subgraph that lists it", () => {
    const g = parseFlowchart("flowchart LR\nA --> B\nsubgraph S\n  B\nend\nsubgraph T\n  B --> C\nend");
    assert.equal(g.nodes.get("B")!.parent, "S");
    assert.equal(g.nodes.get("C")!.parent, "T");
  });

  it("reads the @{ shape } syntax", () => {
    const g = parseFlowchart('flowchart LR\nA@{ shape: cyl, label: "Orders DB" }\nB@{ shape: comet }');
    assert.equal(g.nodes.get("A")!.shape, "cylinder");
    assert.equal(g.nodes.get("A")!.label, "Orders DB");
    assert.equal(g.nodes.get("B")!.shape, "rect");
    assert.ok(g.warnings.some((w) => /comet/.test(w.message)));
  });

  it("warns about styling and click statements without failing", () => {
    const g = parseFlowchart("flowchart LR\nA:::hot --> B\nclassDef hot fill:#f00\nclass A hot\nstyle B fill:#0f0\nlinkStyle 0 stroke:#00f\nclick A callback");
    assert.equal(g.edges.length, 1);
    const text = g.warnings.map((w) => w.message).join("\n");
    assert.match(text, /class names/);
    assert.match(text, /not imported/);
    assert.match(text, /click handlers/);
    assert.ok(g.warnings.every((w) => w.line >= 2));
  });

  it("reports errors with the line and column", () => {
    expectError(() => parseFlowchart("flowchart LR\nA --> B\nsubgraph S\nC"), 4, /not closed with "end"/);
    expectError(() => parseFlowchart("flowchart LR\nA[open label\nB"), 2, /not closed/);
    expectError(() => parseFlowchart("flowchart XY\nA"), 1, /unknown direction/);
    expectError(() => parseFlowchart("flowchart LR\nA --> B C"), 2, /unexpected "C"/);
    expectError(() => parseFlowchart("flowchart LR\nA -->"), 2, /needs a node after it/);
    expectError(() => parseFlowchart("flowchart LR\nend"), 2, /without a matching/);
    expectError(() => parseFlowchart("pie title Pets\n"), 1, /expected "flowchart" or "graph"/);
    expectError(() => parseFlowchart("flowchart LR\nA -- dangling label B"), 2, /not followed by the rest of the link/);
    const err = (() => {
      try {
        parseFlowchart("flowchart LR\n  A --> B ]");
      } catch (e) {
        return e as MermaidError;
      }
      return null;
    })();
    assert.ok(err);
    assert.equal(err.column, 11);
  });

  it("refuses sources over the size limit", () => {
    assert.throws(() => parseFlowchart("flowchart LR\n" + "A-->B\n".repeat(40_000)), /longer than/);
  });

  it("survives random damage without crashing (errors are MermaidErrors)", () => {
    const base = readFileSync(new URL("../../examples/mermaid/ronin-swarm-architecture.mmd", import.meta.url), "utf8");
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const junk = "[](){}<>|-=.~&;:\"'`#%\n ox";
    for (let round = 0; round < 300; round++) {
      const chars = base.split("");
      const edits = 1 + Math.floor(rnd() * 6);
      for (let k = 0; k < edits; k++) {
        const at = Math.floor(rnd() * chars.length);
        if (rnd() < 0.5) chars.splice(at, 1);
        else chars.splice(at, 0, junk.charAt(Math.floor(rnd() * junk.length)));
      }
      try {
        const r = importMermaid(chars.join(""), m);
        for (const e of r.fragment.edges) {
          assert.ok(r.fragment.nodes.some((n) => n.id === e.from.node));
          assert.ok(r.fragment.nodes.some((n) => n.id === e.to.node));
        }
      } catch (err) {
        assert.ok(err instanceof MermaidError, `round ${round}: ${String(err)}`);
      }
    }
  });
});

describe("mermaid import and layout", () => {
  const swarm = readFileSync(new URL("../../examples/mermaid/ronin-swarm-architecture.mmd", import.meta.url), "utf8");

  it("imports the Ronin Swarm architecture diagram", () => {
    const r = importMermaid(swarm, m);
    assert.equal(r.kind, "flowchart");
    assert.equal(r.stats.frames, 4);
    assert.equal(r.stats.nodes, 22);
    assert.equal(r.fragment.edges.length, 13);
    const byText = new Map(r.fragment.nodes.map((n) => [n.text, n]));
    assert.equal(byText.get("swarm.db\nnode:sqlite WAL")!.data["shape"], "cylinder");
    assert.equal(byText.get("runs/<id>/ws, artifacts")!.data["shape"], "cylinder");
    const label = r.fragment.edges.find((e) => e.label === "fetch / EventSource");
    assert.ok(label, "the labelled link between subgraphs is kept");
    const web = byText.get("packages/web (Vite + React)")!;
    const server = byText.get("packages/server")!;
    assert.equal(web.type, "frame");
    assert.equal(label!.from.node, web.id);
    assert.equal(label!.to.node, server.id);
  });

  it("lays out without overlaps and with frames around their contents", () => {
    const r = importMermaid(swarm, m);
    const boxes = r.fragment.nodes.filter((n) => n.type === "box");
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        assert.ok(!overlap, `${a.text} overlaps ${b.text}`);
      }
    }
    const byId = new Map(r.fragment.nodes.map((n) => [n.id, n]));
    for (const n of r.fragment.nodes) {
      if (!n.parent) continue;
      const f = byId.get(n.parent)!;
      assert.equal(f.type, "frame");
      assert.ok(n.x >= f.x && n.y >= f.y && n.x + n.w <= f.x + f.w && n.y + n.h <= f.y + f.h, `${n.text} is inside ${f.text}`);
    }
    // Left to right: the web frame is left of the engine frame.
    const frames = r.fragment.nodes.filter((n) => n.type === "frame");
    const web = frames.find((f) => f.text.startsWith("packages/web"))!;
    const engine = frames.find((f) => f.text === "packages/engine")!;
    const server = frames.find((f) => f.text === "packages/server")!;
    assert.ok(web.x + web.w <= server.x, "web is left of server");
    assert.ok(server.x + server.w <= engine.x, "server is left of engine");
  });

  it("lays out a subgraph no link crosses on its own, in its own direction", () => {
    const src = "flowchart LR\n  subgraph S [Stack]\n    direction TB\n    a --> b --> c\n  end\n  x --> S";
    const r = importMermaid(src, m);
    const at = (t: string) => r.fragment.nodes.find((n) => n.text === t)!;
    // TB inside: a above b above c, roughly in one column.
    assert.ok(at("a").y < at("b").y && at("b").y < at("c").y);
    assert.ok(Math.abs(at("a").x - at("c").x) < 8);
    // LR outside: x is left of the frame.
    const frame = at("Stack");
    assert.ok(at("x").x + at("x").w <= frame.x);
    assert.deepEqual(r.warnings, []);
    // A link crossing the subgraph keeps the chart's direction and says why.
    const crossed = importMermaid("flowchart LR\n  subgraph S\n    direction TB\n    a --> b\n  end\n  x --> a", m);
    assert.match(crossed.warnings.map((w) => w.message).join(" "), /direction TB.*not used because links cross/);
    assert.equal(crossed.warnings[0]!.line, 2);
  });

  it("keeps nested self-contained subgraphs inside their frames", () => {
    const src = "flowchart TB\n  subgraph outer [Outer]\n    subgraph inner [Inner]\n      direction LR\n      p --> q\n    end\n    r\n  end\n  start --> outer";
    const r = importMermaid(src, m);
    const byText = (t: string) => r.fragment.nodes.find((n) => n.text === t)!;
    const contains = (f: { x: number; y: number; w: number; h: number }, n: { x: number; y: number; w: number; h: number }) => n.x >= f.x && n.y >= f.y && n.x + n.w <= f.x + f.w && n.y + n.h <= f.y + f.h;
    assert.ok(contains(byText("Inner"), byText("p")) && contains(byText("Inner"), byText("q")));
    assert.ok(contains(byText("Outer"), byText("Inner")) && contains(byText("Outer"), byText("r")));
    assert.ok(byText("p").x + byText("p").w <= byText("q").x, "LR inside the inner frame");
    assert.ok(byText("start").y + byText("start").h <= byText("Outer").y, "TB outside");
  });

  it("inserts into a document that saves and reloads cleanly", () => {
    const store = new DocStore(createEmptyDocument());
    const layer = store.layers[0]!.id;
    const r = importMermaid(swarm, m);
    const ids = insertFragment(store, r.fragment, { layer, label: "Import Mermaid" });
    assert.equal(ids.length, r.fragment.nodes.length);
    assert.equal(store.edges.size, 13);
    const loaded = parseDocument(stringify(store.snapshot()), types);
    assert.equal(loaded.warnings.length, 0, loaded.warnings.join("; "));
    assert.equal([...loaded.snapshot.nodes].length, 26);
    store.undo();
    assert.equal(store.nodes.size, 0, "the import is one undo step");
  });

  it("names unsupported diagram types", () => {
    expectError(() => importMermaid("stateDiagram-v2\n[*] --> A", m), 1, /"stateDiagram-v2" diagrams are not supported/);
    expectError(() => importMermaid("   \n%% only a comment\n", m), 1, /empty/);
  });

  it("reads the front-matter title and keeps line numbers", () => {
    const r = importMermaid("---\ntitle: Payments\n---\nflowchart LR\nA-->B", m);
    assert.equal(r.title, "Payments");
    expectError(() => importMermaid("---\ntitle: X\n---\nflowchart LR\nA-->", m), 5, /needs a node/);
  });
});

describe("mermaid layout fallback", () => {
  it("lays out a large chart that dagre cannot nest, flat, with a warning and frames around their members", () => {
    // 300 nodes in four subgraphs with links across them: dagre 3.1.5 throws in its edge clipping here.
    const lines = ["flowchart LR"];
    for (let g = 0; g < 4; g++) {
      lines.push(`subgraph s${g}[Zone ${g}]`);
      for (let i = g; i < 300; i += 4) lines.push(`n${i}[Service ${i}]`);
      lines.push("end");
    }
    for (let i = 1; i < 300; i++) if (i % 10 !== 0) lines.push(`n${i - 1} --> n${i}`);
    for (let i = 0; i + 37 < 300; i += 9) lines.push(`n${i} -.-> n${i + 37}`);
    const r = importMermaid(lines.join("\n"), m);
    assert.equal(r.stats.nodes, 300);
    assert.ok(r.warnings.some((w) => /laid out flat/.test(w.message)), "the import says what it did");
    const byId = new Map(r.fragment.nodes.map((n) => [n.id, n]));
    for (const n of r.fragment.nodes) {
      if (!n.parent) continue;
      const f = byId.get(n.parent)!;
      assert.ok(n.x >= f.x && n.y >= f.y && n.x + n.w <= f.x + f.w && n.y + n.h <= f.y + f.h, `${n.text} inside ${f.text}`);
    }
  });
});

describe("mermaid sequence diagrams", () => {
  const src = readFileSync(new URL("../../examples/mermaid/autosave-sequence.mmd", import.meta.url), "utf8");

  it("parses participants, messages, notes and blocks", () => {
    const g = parseSequence(src.replace(/^%%.*\n/, ""));
    assert.deepEqual(g.participants.map((p) => [p.id, p.label, p.actor]), [
      ["U", "Person drawing", true],
      ["UI", "Canvas UI", false],
      ["S", "DocStore", false],
      ["IDB", "IndexedDB", false],
    ]);
    const kinds = g.items.map((i) => i.kind).join(",");
    assert.equal(kinds, "message,message,message,note,open,message,open,message,section,message,message,close,close");
    const err = g.items.find((i) => i.kind === "message" && i.endMarker === "cross");
    assert.ok(err);
    assert.equal(g.autonumber, true);
  });

  it("lays out lifelines with messages fixed to their rows", () => {
    const r = importMermaid(src, m);
    assert.equal(r.kind, "sequence");
    const lifelines = r.fragment.nodes.filter((n) => n.type === "lifeline");
    assert.equal(lifelines.length, 4);
    for (let i = 1; i < lifelines.length; i++) assert.ok(lifelines[i]!.x > lifelines[i - 1]!.x + lifelines[i - 1]!.w, "columns do not overlap");
    assert.equal(r.fragment.edges.length, 7);
    let lastAt = -1;
    for (const e of r.fragment.edges) {
      assert.equal(e.route, "straight");
      assert.ok(e.from.side && e.to.side, "message ends are fixed");
      assert.ok(e.from.at! > lastAt, "messages go down the page in order");
      lastAt = e.from.at!;
    }
    assert.match(r.fragment.edges[0]!.label, /^1\. drags a box$/);
    const frames = r.fragment.nodes.filter((n) => n.type === "frame").map((f) => f.text);
    assert.deepEqual(frames.sort(), ["ALT · write succeeds", "ELSE · quota exceeded or blocked", "LOOP · every change, debounced 800 ms"]);
    assert.equal(r.fragment.nodes.filter((n) => n.type === "note").length, 1);
  });

  it("sizes notes to show their whole text, clear of the next lifeline", () => {
    const text = "redraws only the dirty regions, then writes the change set to IndexedDB after a quiet spell";
    const r = importMermaid(`sequenceDiagram\nparticipant A\nparticipant B\nA->>B: hi\nNote right of A: ${text}`, m);
    const note = r.fragment.nodes.find((n) => n.type === "note")!;
    const lay = layoutMarkdown(note.text, note.w - 2 * NOTE_PAD_X, m, note.h - 2 * NOTE_PAD_Y);
    assert.equal(lay.truncated, false, "the note type draws all of it");
    const [a, b] = r.fragment.nodes.filter((n) => n.type === "lifeline");
    assert.ok(note.x > a!.x + a!.w / 2, "right of A's line");
    assert.ok(note.x + note.w < b!.x + b!.w / 2, "and short of B's line");
  });

  it("gives the sections of one block the same left and right edges", () => {
    const r = importMermaid("sequenceDiagram\nparticipant A\nparticipant B\nparticipant C\nalt ok\nB->>C: done\nelse failed\nB->>A: error\nend", m);
    const [alt, other] = r.fragment.nodes.filter((n) => n.type === "frame");
    assert.ok(alt && other);
    assert.equal(alt.x, other.x);
    assert.equal(alt.w, other.w);
    assert.ok(other.y >= alt.y + alt.h - 1, "stacked, not overlapping");
  });

  it("reports sequence errors with line numbers", () => {
    expectError(() => parseSequence("sequenceDiagram\nA->>B: hi\nelse nope"), 3, /only allowed inside "alt"/);
    expectError(() => parseSequence("sequenceDiagram\nloop forever\nA->>B: hi"), 2, /not closed/);
    expectError(() => parseSequence("sequenceDiagram\nA says hello"), 2, /not a statement/);
    expectError(() => parseSequence("sequenceDiagram\nNote over A,B,C: too many"), 2, /at most two/);
    expectError(() => parseSequence("sequenceDiagram\nNote over A no colon"), 2, /expected "Note left of A/);
    expectError(() => parseSequence("sequenceDiagram\nparticipant"), 2, /expected a name after "participant"/);
  });

  // Review 2026-12-25: these statements used regular expressions that backtracked through every split of a
  // long run of spaces (30 to 38 s for one line of 190,000 spaces, inside the 200,000-character limit).
  it("splits participant aliases as before, at the first whitespace-delimited \"as\"", () => {
    const cases: Array<[string, { name: string; label: string | null } | null]> = [
      ["", null],
      ["A", { name: "A", label: null }],
      ["A as Alice", { name: "A", label: "Alice" }],
      ["A   as \t Alice Smith", { name: "A", label: "Alice Smith" }],
      ["A as as B", { name: "A", label: "as B" }],
      ["A asx as B", { name: "A asx", label: "B" }],
      ["A asB", { name: "A asB", label: null }],
      ["as B", { name: "as B", label: null }],
      ["Web server as Front end", { name: "Web server", label: "Front end" }],
    ];
    for (const [text, expected] of cases) assert.deepEqual(splitAlias(text), expected, JSON.stringify(text));
    const g = parseSequence("sequenceDiagram\nparticipant W as Web  as  front\nactor U\nNote LEFT OF U: hi: there\ncreate participant X as Ex\nU->>W: go");
    assert.deepEqual(g.participants.map((p) => [p.id, p.label, p.actor]), [["W", "Web as front", false], ["U", "U", true], ["X", "X", false]]);
    const note = g.items.find((i) => i.kind === "note");
    assert.ok(note && note.kind === "note");
    assert.equal(note.placement, "left");
    assert.equal(note.text, "hi: there");
  });

  it("reads statements with long runs of spaces in linear time", () => {
    const spaces = " ".repeat(90_000);
    for (const line of [`participant A${spaces}B`, `create participant A${spaces}B`, `Note over${spaces}x`, `participant A${spaces}as${spaces}B`]) {
      const t = performance.now();
      try {
        parseSequence(`sequenceDiagram\n${line}`);
      } catch (err) {
        assert.ok(err instanceof MermaidError, String(err));
      }
      const ms = performance.now() - t;
      assert.ok(ms < 1000, `${line.slice(0, 20)}... took ${ms.toFixed(0)} ms`);
    }
  });
});
