// Mermaid import entry point: detects the diagram type, parses, lays out and returns a fragment ready to be
// inserted with insertFragment(). Errors carry a line and column; nothing is inserted when parsing fails.

import type { Measurer } from "../text/measure.ts";
import type { Bounds, Fragment } from "../types.ts";
import { detectDiagram, MermaidError, stripFrontMatter, type MermaidWarning } from "./common.ts";
import { parseFlowchart } from "./flowchart.ts";
import { layoutFlowchart, type LayoutHooks } from "./layout.ts";
import { layoutSequence, parseSequence } from "./sequence.ts";

export { MermaidError, type MermaidWarning } from "./common.ts";
export type { LayoutHooks } from "./layout.ts";

export interface MermaidImport {
  kind: "flowchart" | "sequence";
  title: string | null;
  fragment: Fragment;
  bounds: Bounds;
  warnings: MermaidWarning[];
  stats: { nodes: number; edges: number; frames: number };
}

/** The placeholder layer id used in returned fragments; insertFragment() puts everything on a real layer. */
export const IMPORT_LAYER = "layer-import";

export function importMermaid(source: string, m: Measurer, hooks: LayoutHooks = {}): MermaidImport {
  const { body, title } = stripFrontMatter(source);
  const found = detectDiagram(body);
  if (!found.kind) {
    if (!found.keyword) throw new MermaidError(1, 1, "the source is empty");
    throw new MermaidError(found.line, 1, `"${found.keyword}" diagrams are not supported; Ronin Canvas imports flowcharts ("flowchart" or "graph") and sequence diagrams ("sequenceDiagram")`);
  }
  if (found.kind === "flowchart") {
    const graph = parseFlowchart(body, title);
    const { fragment, bounds, warnings } = layoutFlowchart(graph, m, hooks);
    return {
      kind: "flowchart",
      title,
      fragment,
      bounds,
      warnings: [...graph.warnings, ...warnings].sort((x, y) => x.line - y.line),
      stats: { nodes: graph.nodes.size, edges: fragment.edges.length, frames: graph.subgraphs.size },
    };
  }
  const seq = parseSequence(body);
  const { fragment, bounds } = layoutSequence(seq, m);
  return {
    kind: "sequence",
    title,
    fragment,
    bounds,
    warnings: seq.warnings,
    stats: { nodes: seq.participants.length, edges: fragment.edges.length, frames: fragment.nodes.filter((n) => n.type === "frame").length },
  };
}
