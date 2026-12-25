// Example drawings offered on an empty sheet (and used by the screenshots and the benchmark). They are
// generated here from bundled sources, so no example needs a network request.

import { createEmptyDocument, makeEdge, makeLayer, makeNode } from "./core/document.ts";
import { importMermaid } from "./core/mermaid/index.ts";
import type { DocSnapshot } from "./core/store.ts";
import type { Measurer } from "./core/text/measure.ts";
import type { CanvasEdge, CanvasNode } from "./core/types.ts";
import swarmSource from "../examples/mermaid/ronin-swarm-architecture.mmd?raw";
import sequenceSource from "../examples/mermaid/autosave-sequence.mmd?raw";
import statusFixture from "../examples/plugins/service-status/status.fixture.json?raw";
import { parseStatusFile } from "../examples/plugins/service-status/service-status.ts";

export type ExampleData = { kind: "file"; text: string } | { kind: "mermaid"; text: string } | { kind: "snapshot"; snapshot: DocSnapshot };

export interface Example {
  id: string;
  label: string;
  load(m: Measurer): Promise<ExampleData>;
}

const NOTE = `## How a task is claimed
Free worker slots take **ready** tasks in run order. A claim is one
\`UPDATE … RETURNING\` inside \`BEGIN IMMEDIATE\`, so two engine
processes never take the same task.

- leases: 10 s, renewed by the heartbeat
- a lost lease sends the task back to *ready*
- [x] fenced writes (lease owner + attempt)

Source: *ARCHITECTURE.md* of Ronin Swarm.`;

const CODE = `-- Illustration of the claim step described in
-- Ronin Swarm's ARCHITECTURE.md (not its source).
BEGIN IMMEDIATE;
UPDATE tasks
   SET status = 'running',
       lease_owner = :instance,
       lease_expires_at = :now + 10000,
       attempt = attempt + 1
 WHERE id IN (SELECT id FROM candidates LIMIT :free_slots)
   AND status = 'ready'
RETURNING id, attempt;
COMMIT;`;

/** Ronin Swarm's architecture: its Mermaid diagram laid out, plus notes and a code block on a second layer. */
export function swarmArchitecture(m: Measurer): DocSnapshot {
  const doc = createEmptyDocument();
  const arch = makeLayer("Architecture", "layer-architecture");
  const notes = makeLayer("Annotations", "layer-annotations");
  const imported = importMermaid(swarmSource, m);
  const nodes: CanvasNode[] = imported.fragment.nodes.map((n) => ({ ...n, layer: arch.id }));
  const edges: CanvasEdge[] = imported.fragment.edges.map((e) => ({ ...e, layer: arch.id }));
  const b = imported.bounds;
  // The note and the code block stand side by side under the diagram.
  const below = Math.ceil((b.maxY + 70) / 10) * 10;
  nodes.push(
    makeNode({ id: "note-claim", type: "note", layer: notes.id, x: b.minX, y: below, w: 420, h: 236, text: NOTE, z: 1 }),
    makeNode({ id: "code-claim", type: "code", layer: notes.id, x: b.minX + 450, y: below, w: 440, h: 236, text: CODE, data: { language: "sql" }, z: 2 }),
    makeNode({ id: "text-caption", type: "text", layer: notes.id, x: b.minX, y: b.minY - 70, w: 760, h: 40, text: "RONIN SWARM — PACKAGES AND RUNTIME", data: { size: 22 }, z: 3 }),
  );
  const scheduler = nodes.find((n) => n.type === "box" && n.text === "Scheduler tick");
  if (scheduler) edges.push(makeEdge({ id: "e-note", layer: notes.id, from: "note-claim", to: scheduler.id, route: "curved", line: "dashed", endMarker: "open", label: "explains", z: 1 }));
  return {
    ...doc,
    meta: { ...doc.meta, title: "Ronin Swarm — architecture", drawingNo: "RS-ARCH-01", revision: "B", drawnBy: "RONIN Labs" },
    layers: [arch, notes],
    nodes,
    edges,
  };
}

/** A grid of `count` nodes with about two connectors each, in 10 × 10 clusters inside frames. */
export function stressScene(count: number, opts: { frames?: boolean; route?: CanvasEdge["route"] } = {}): DocSnapshot {
  const doc = createEmptyDocument();
  const layer = doc.layers[0]!.id;
  const side = Math.ceil(Math.sqrt(count));
  const cluster = 10;
  const cw = 170;
  const ch = 100;
  const gap = 140;
  const shapes = ["rect", "rect", "rect", "cylinder", "diamond", "chamfer", "stadium", "hexagon"];
  const nodes: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  const pos = (r: number, c: number) => ({ x: c * cw + Math.floor(c / cluster) * gap, y: r * ch + Math.floor(r / cluster) * gap });
  const id = (r: number, c: number) => `s${r}_${c}`;
  let z = 0;
  if (opts.frames !== false) {
    for (let fr = 0; fr < Math.ceil(side / cluster); fr++) {
      for (let fc = 0; fc < Math.ceil(side / cluster); fc++) {
        const p = pos(fr * cluster, fc * cluster);
        nodes.push(makeNode({ id: `f${fr}_${fc}`, type: "frame", layer, x: p.x - 30, y: p.y - 50, w: cluster * cw + 20, h: cluster * ch + 40, z: z++, text: `ZONE ${String.fromCharCode(65 + (fr % 26))}${fc + 1}` }));
      }
    }
  }
  let made = 0;
  for (let r = 0; r < side && made < count; r++) {
    for (let c = 0; c < side && made < count; c++) {
      const p = pos(r, c);
      const shape = shapes[(r * 7 + c * 3) % shapes.length]!;
      nodes.push(makeNode({ id: id(r, c), type: "box", layer, x: p.x, y: p.y, w: 120, h: 50, z: z++, text: `svc-${String(made).padStart(5, "0")}`, data: { shape }, parent: opts.frames !== false ? `f${Math.floor(r / cluster)}_${Math.floor(c / cluster)}` : null }));
      made++;
    }
  }
  const exists = (r: number, c: number) => r * side + c < count && r < side && c < side;
  let ez = 0;
  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) {
      if (!exists(r, c)) continue;
      if (exists(r, c + 1)) edges.push(makeEdge({ id: `h${r}_${c}`, layer, from: id(r, c), to: id(r, c + 1), z: ez++, route: opts.route ?? "orthogonal" }));
      if (exists(r + 1, c)) edges.push(makeEdge({ id: `v${r}_${c}`, layer, from: id(r, c), to: id(r + 1, c), z: ez++, route: opts.route ?? "orthogonal", line: (r + c) % 5 === 0 ? "dashed" : "solid" }));
    }
  }
  // Top up with diagonal links so the scene has exactly two connectors per node.
  for (let k = 0; edges.length < 2 * count && k < count; k++) {
    const r = Math.floor(k / side);
    const c = k % side;
    if (exists(r, c) && exists(r + 1, c + 1)) edges.push(makeEdge({ id: `d${r}_${c}`, layer, from: id(r, c), to: id(r + 1, c + 1), z: ez++, route: opts.route ?? "orthogonal", line: "dotted" }));
  }
  return { ...doc, meta: { ...doc.meta, title: `Stress scene — ${count.toLocaleString("en")} nodes (generated)`, drawingNo: "RC-STRESS", drawnBy: "generator" }, nodes, edges };
}

/** A small drawing with the example plugin node, fed by the bundled fixture file. */
export function pluginDemo(): DocSnapshot {
  const doc = createEmptyDocument();
  const layer = doc.layers[0]!.id;
  const data = parseStatusFile("status.fixture.json", statusFixture, new Date("2026-12-25T10:00:00Z"));
  const nodes = [
    makeNode({ id: "status", type: "example.service-status", layer, x: 0, y: 0, w: 320, h: 200, text: "Payments cluster", data: data as unknown as Record<string, unknown> }),
    makeNode({ id: "gw", type: "box", layer, x: -260, y: 70, w: 150, h: 56, text: "API gateway", data: { shape: "rect" } }),
    makeNode({ id: "note", type: "note", layer, x: 380, y: 0, w: 260, h: 150, text: "## Fixture data\nThe status node shows **made-up** values from `status.fixture.json`. Load your own file with *Load status JSON…* in the inspector." }),
  ];
  const edges = [makeEdge({ layer, from: "gw", to: "status", label: "health checks" })];
  return { ...doc, meta: { ...doc.meta, title: "Plugin example — service status (fixture data)", drawingNo: "RC-PLUGIN" }, nodes, edges };
}

export const EXAMPLES: readonly Example[] = [
  { id: "swarm", label: "Ronin Swarm architecture", load: async (m) => ({ kind: "snapshot", snapshot: swarmArchitecture(m) }) },
  { id: "sequence", label: "Sequence diagram", load: async () => ({ kind: "mermaid", text: sequenceSource }) },
  { id: "plugin", label: "Plugin: service status", load: async () => ({ kind: "snapshot", snapshot: pluginDemo() }) },
  { id: "stress", label: "Stress scene, 10,000 nodes", load: async () => ({ kind: "snapshot", snapshot: stressScene(10_000) }) },
];

export const MERMAID_SOURCES = { swarm: swarmSource, sequence: sequenceSource };
