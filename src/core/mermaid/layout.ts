// Lays out a parsed flowchart with dagre and turns it into a document fragment: nodes become boxes of the
// matching shape, subgraphs become frames that own their contents, links become orthogonal connectors.

import { Graph, layout } from "@dagrejs/dagre";
import { makeEdge, makeNode } from "../document.ts";
import { snap } from "../geometry.ts";
import { EDGE_LABEL_FONT, measureLabel, sizeForLabel } from "../text/label.ts";
import { flowText } from "../text/layout.ts";
import type { Measurer } from "../text/measure.ts";
import type { Bounds, CanvasEdge, CanvasNode, Fragment, Id } from "../types.ts";
import type { FlowchartGraph } from "./flowchart.ts";

export const FRAME_PAD = 20;
export const FRAME_TITLE_SPACE = 22;

export interface LayoutResult {
  fragment: Fragment;
  bounds: Bounds;
}

const LAYER_PLACEHOLDER = "layer-import";

function edgeLabelSize(text: string, m: Measurer): { width: number; height: number } {
  if (!text) return { width: 0, height: 0 };
  const r = flowText([{ text, font: EDGE_LABEL_FONT, ink: "ink" }], m, { x: 0, y: 0, maxWidth: 180, lineHeight: 1.25, align: "left" });
  let w = 0;
  for (const run of r.runs) w = Math.max(w, run.x + run.w);
  return { width: Math.ceil(w) + 12, height: Math.ceil(r.bottom) + 6 };
}

/** Lays out the graph; coordinates start near (0, 0). The layer id is a placeholder the caller replaces. */
export function layoutFlowchart(graph: FlowchartGraph, m: Measurer): LayoutResult {
  const g = new Graph({ compound: true, multigraph: true });
  g.setGraph({ rankdir: graph.direction, nodesep: 44, ranksep: 64, edgesep: 24, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));

  const ids = new Map<string, Id>();
  let counter = 0;
  const idFor = (key: string) => {
    let id = ids.get(key);
    if (!id) {
      id = `${key.startsWith("sg:") ? "f" : "n"}${counter++}`;
      ids.set(key, id);
    }
    return id;
  };

  const sizes = new Map<string, { w: number; h: number }>();
  for (const node of graph.nodes.values()) {
    const size = sizeForLabel(node.shape, node.label, m, { minW: 104, minH: 48, maxTextWidth: 200 });
    sizes.set(node.id, size);
    g.setNode(`n:${node.id}`, { width: size.w, height: size.h });
  }
  const childCount = new Map<string, number>();
  for (const node of graph.nodes.values()) if (node.parent) childCount.set(node.parent, (childCount.get(node.parent) ?? 0) + 1);
  for (const sg of graph.subgraphs.values()) if (sg.parent) childCount.set(sg.parent, (childCount.get(sg.parent) ?? 0) + 1);
  for (const sg of graph.subgraphs.values()) {
    const empty = !childCount.get(sg.id);
    const title = measureLabel(sg.title, m, 400);
    g.setNode(`sg:${sg.id}`, empty ? { width: Math.max(160, title.w + 40), height: 72 } : {});
  }
  for (const node of graph.nodes.values()) if (node.parent) g.setParent(`n:${node.id}`, `sg:${node.parent}`);
  for (const sg of graph.subgraphs.values()) if (sg.parent) g.setParent(`sg:${sg.id}`, `sg:${sg.parent}`);

  // dagre cannot link to a cluster: a link to a subgraph is laid out against its first node.
  const representative = (id: string): string => {
    if (graph.nodes.has(id)) return `n:${id}`;
    if (!childCount.get(id)) return `sg:${id}`;
    for (const node of graph.nodes.values()) if (node.parent === id) return `n:${node.id}`;
    for (const sg of graph.subgraphs.values()) if (sg.parent === id) return representative(sg.id);
    return `sg:${id}`;
  };
  graph.edges.forEach((e, i) => {
    const label = edgeLabelSize(e.label, m);
    g.setEdge(representative(e.from), representative(e.to), { minlen: e.length, weight: e.invisible ? 1 : 2, width: label.width, height: label.height, labelpos: "c" }, `e${i}`);
  });

  layout(g);

  const nodes: CanvasNode[] = [];
  const rects = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (const node of graph.nodes.values()) {
    const ln = g.node(`n:${node.id}`) as { x: number; y: number };
    const size = sizes.get(node.id)!;
    const r = { x: snap(ln.x - size.w / 2, 4), y: snap(ln.y - size.h / 2, 4), w: size.w, h: size.h };
    rects.set(`n:${node.id}`, r);
  }
  // Frames from the inside out: each frame wraps its children (and keeps room for its title tab).
  const depth = (id: string): number => {
    let d = 0;
    let p = graph.subgraphs.get(id)?.parent ?? null;
    while (p && d < 64) {
      d++;
      p = graph.subgraphs.get(p)?.parent ?? null;
    }
    return d;
  };
  const sgs = [...graph.subgraphs.values()].sort((a, b) => depth(b.id) - depth(a.id));
  for (const sg of sgs) {
    let b: Bounds | null = null;
    const add = (r: { x: number; y: number; w: number; h: number }) => {
      b = b ? { minX: Math.min(b.minX, r.x), minY: Math.min(b.minY, r.y), maxX: Math.max(b.maxX, r.x + r.w), maxY: Math.max(b.maxY, r.y + r.h) } : { minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h };
    };
    for (const node of graph.nodes.values()) if (node.parent === sg.id) add(rects.get(`n:${node.id}`)!);
    for (const child of graph.subgraphs.values()) if (child.parent === sg.id && rects.has(`sg:${child.id}`)) add(rects.get(`sg:${child.id}`)!);
    let r: { x: number; y: number; w: number; h: number };
    const bb = b as Bounds | null;
    if (bb) {
      const title = measureLabel(sg.title, m, 400);
      const x = bb.minX - FRAME_PAD;
      const y = bb.minY - FRAME_PAD - FRAME_TITLE_SPACE;
      r = { x, y, w: Math.max(bb.maxX - bb.minX + 2 * FRAME_PAD, title.w + 40), h: bb.maxY - bb.minY + 2 * FRAME_PAD + FRAME_TITLE_SPACE };
    } else {
      const ln = g.node(`sg:${sg.id}`) as { x: number; y: number; width: number; height: number };
      r = { x: ln.x - ln.width / 2, y: ln.y - ln.height / 2, w: ln.width, h: ln.height };
    }
    rects.set(`sg:${sg.id}`, { x: snap(r.x, 4), y: snap(r.y, 4), w: Math.ceil(r.w / 4) * 4, h: Math.ceil(r.h / 4) * 4 });
  }

  let z = 0;
  const outerFirst = [...sgs].reverse();
  for (const sg of outerFirst) {
    const r = rects.get(`sg:${sg.id}`)!;
    nodes.push(makeNode({ id: idFor(`sg:${sg.id}`), type: "frame", layer: LAYER_PLACEHOLDER, ...r, z: z++, text: sg.title, parent: sg.parent ? idFor(`sg:${sg.parent}`) : null }));
  }
  for (const node of graph.nodes.values()) {
    const r = rects.get(`n:${node.id}`)!;
    nodes.push(makeNode({ id: idFor(`n:${node.id}`), type: "box", layer: LAYER_PLACEHOLDER, ...r, z: z++, text: node.label, data: { shape: node.shape }, parent: node.parent ? idFor(`sg:${node.parent}`) : null }));
  }
  const endId = (id: string) => (graph.nodes.has(id) ? idFor(`n:${id}`) : idFor(`sg:${id}`));
  const edges: CanvasEdge[] = [];
  let ez = 0;
  for (const e of graph.edges) {
    if (e.invisible) continue;
    edges.push(makeEdge({ layer: LAYER_PLACEHOLDER, from: endId(e.from), to: endId(e.to), z: ez++, route: "orthogonal", line: e.line, startMarker: e.startMarker, endMarker: e.endMarker, label: e.label }));
  }

  let bounds: Bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  if (nodes.length) {
    bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const n of nodes) {
      bounds.minX = Math.min(bounds.minX, n.x);
      bounds.minY = Math.min(bounds.minY, n.y);
      bounds.maxX = Math.max(bounds.maxX, n.x + n.w);
      bounds.maxY = Math.max(bounds.maxY, n.y + n.h);
    }
  }
  return { fragment: { nodes, edges, groups: [], assets: [] }, bounds };
}
