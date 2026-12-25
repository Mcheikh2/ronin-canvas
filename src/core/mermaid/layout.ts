// Lays out a parsed flowchart with dagre and turns it into a document fragment: nodes become boxes of the
// matching shape, subgraphs become frames that own their contents, links become orthogonal connectors.
//
// As in Mermaid's own renderer, a subgraph that no link crosses (links may end at the subgraph itself, or
// stay inside it) is laid out on its own, in its own "direction" if it has one, and then placed as a
// single block. That keeps such subgraphs compact. Subgraphs that links cross are laid out as dagre
// clusters together with the rest of the chart.

import { Graph, layout } from "@dagrejs/dagre";
import { makeEdge, makeNode } from "../document.ts";
import { snap } from "../geometry.ts";
import { EDGE_LABEL_FONT, measureLabel, sizeForLabel } from "../text/label.ts";
import { flowText } from "../text/layout.ts";
import type { Measurer } from "../text/measure.ts";
import type { Bounds, CanvasEdge, CanvasNode, Fragment, Id } from "../types.ts";
import { MermaidError, type MermaidWarning } from "./common.ts";
import type { Direction, FlowchartGraph } from "./flowchart.ts";

export const FRAME_PAD = 20;
export const FRAME_TITLE_SPACE = 22;

export interface LayoutResult {
  fragment: Fragment;
  bounds: Bounds;
  warnings: MermaidWarning[];
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const LAYER_PLACEHOLDER = "layer-import";

function edgeLabelSize(text: string, m: Measurer): { width: number; height: number } {
  if (!text) return { width: 0, height: 0 };
  const r = flowText([{ text, font: EDGE_LABEL_FONT, ink: "ink" }], m, { x: 0, y: 0, maxWidth: 180, lineHeight: 1.25, align: "left" });
  let w = 0;
  for (const run of r.runs) w = Math.max(w, run.x + run.w);
  return { width: Math.ceil(w) + 12, height: Math.ceil(r.bottom) + 6 };
}

export interface LayoutHooks {
  /**
   * Told of every error dagre throws, also of one the layout recovers from by laying the chart out flat. The
   * Mermaid worker uses it to notice a stack overflow, which the page's larger stack may not have.
   */
  onEngineError?: (err: unknown) => void;
}

/** Lays out the graph; coordinates start near (0, 0). The layer id is a placeholder the caller replaces. */
export function layoutFlowchart(graph: FlowchartGraph, m: Measurer, hooks: LayoutHooks = {}): LayoutResult {
  const warnings: MermaidWarning[] = [];
  const sizes = new Map<string, { w: number; h: number }>();
  for (const node of graph.nodes.values()) sizes.set(node.id, sizeForLabel(node.shape, node.label, m, { minW: 104, minH: 48, maxTextWidth: 200 }));

  // Containment: the chain of subgraphs around every node and subgraph.
  const parentOf = (id: string): string | null => graph.nodes.get(id)?.parent ?? graph.subgraphs.get(id)?.parent ?? null;
  const ancestors = (id: string): string[] => {
    const out: string[] = [];
    let p = parentOf(id);
    while (p && out.length < 64) {
      out.push(p);
      p = graph.subgraphs.get(p)?.parent ?? null;
    }
    return out;
  };
  const inside = (id: string, sg: string) => id === sg || ancestors(id).includes(sg);
  const childrenOf = (scope: string | null) => ({
    nodes: [...graph.nodes.values()].filter((n) => n.parent === scope).map((n) => n.id),
    subgraphs: [...graph.subgraphs.values()].filter((s) => s.parent === scope).map((s) => s.id),
  });
  // A subgraph is self-contained when no link has one end strictly inside it and the other outside it.
  const selfContained = new Map<string, boolean>();
  for (const sg of graph.subgraphs.keys()) {
    const crossed = graph.edges.some((e) => {
      const a = e.from !== sg && inside(e.from, sg);
      const b = e.to !== sg && inside(e.to, sg);
      return (a && !inside(e.to, sg)) || (b && !inside(e.from, sg));
    });
    selfContained.set(sg, !crossed);
    const dir = graph.subgraphs.get(sg)!.direction;
    if (crossed && dir) warnings.push({ line: graph.subgraphs.get(sg)!.line, message: `"direction ${dir}" in subgraph "${sg}" is not used because links cross the subgraph (as in Mermaid)` });
  }

  const rects = new Map<string, Rect>(); // keys "n:<id>" and "sg:<id>", absolute after placement
  const titleW = (sg: string) => measureLabel(graph.subgraphs.get(sg)!.title, m, 400).w + 40;

  /**
   * Lays out everything directly or indirectly inside `scope` (null = the whole chart), except the
   * contents of self-contained subgraphs, which are laid out by their own call. Positions are relative.
   * Returns the size of the content.
   *
   * dagre can fail on large charts whose subgraphs links cross ("Not possible to find intersection inside
   * of the rectangle", in its edge clipping, which this layout does not use). Then the scope is laid out
   * again with those subgraphs flattened: their frames are drawn around their members afterwards and may
   * overlap other boxes, and the import says so.
   */
  let flattened = false;
  const layoutScope = (scope: string | null, direction: Direction, out: Map<string, Rect>): { w: number; h: number } => {
    try {
      return layoutScopeWith(scope, direction, out, true);
    } catch (err) {
      if (!(err instanceof Error) || err instanceof MermaidError) throw err;
      hooks.onEngineError?.(err);
      if (!flattened) warnings.push({ line: 1, message: `the layout engine failed on the subgraphs (${err.message}); they were laid out flat and their frames may overlap other boxes` });
      flattened = true;
      try {
        return layoutScopeWith(scope, direction, out, false);
      } catch (again) {
        hooks.onEngineError?.(again);
        throw new MermaidError(1, 1, `the layout engine could not place this chart (${again instanceof Error ? again.message : String(again)})`);
      }
    }
  };
  const layoutScopeWith = (scope: string | null, direction: Direction, out: Map<string, Rect>, nest: boolean): { w: number; h: number } => {
    const g = new Graph({ compound: true, multigraph: true });
    g.setGraph({ rankdir: direction, nodesep: 44, ranksep: 64, edgesep: 24, marginx: 0, marginy: 0 });
    g.setDefaultEdgeLabel(() => ({}));
    const blocks = new Map<string, Map<string, Rect>>(); // self-contained subgraph -> its inner layout
    const clusters: string[] = [];
    const visit = (parent: string | null, gParent: string | null) => {
      const c = childrenOf(parent);
      for (const id of c.nodes) {
        const size = sizes.get(id)!;
        g.setNode(`n:${id}`, { width: size.w, height: size.h });
        if (gParent) g.setParent(`n:${id}`, gParent);
      }
      for (const sg of c.subgraphs) {
        const kids = childrenOf(sg);
        const empty = kids.nodes.length === 0 && kids.subgraphs.length === 0;
        if (empty) {
          g.setNode(`sg:${sg}`, { width: Math.max(160, titleW(sg)), height: 72 });
        } else if (selfContained.get(sg)) {
          const inner = new Map<string, Rect>();
          const size = layoutScope(sg, graph.subgraphs.get(sg)!.direction ?? direction, inner);
          blocks.set(sg, inner);
          g.setNode(`sg:${sg}`, { width: Math.max(size.w + 2 * FRAME_PAD, titleW(sg)), height: size.h + 2 * FRAME_PAD + FRAME_TITLE_SPACE });
        } else if (nest) {
          g.setNode(`sg:${sg}`, {});
          clusters.push(sg);
          visit(sg, `sg:${sg}`);
        } else {
          // Flattened: the members join this level; the frame is drawn around them afterwards.
          clusters.push(sg);
          visit(sg, gParent);
          continue;
        }
        if (gParent) g.setParent(`sg:${sg}`, gParent);
      }
    };
    visit(scope, null);

    // The graph node that stands for an id at this level: itself, or the block that holds it. Clusters
    // have no node of their own (dagre cannot link to a cluster); see clusterEnds.
    const standIn = (id: string): string | null => {
      if (scope !== null && !inside(id, scope)) return null;
      if (id === scope) return null;
      for (const a of [id, ...ancestors(id)]) {
        if (a === scope) break;
        if (blocks.has(a)) return `sg:${a}`;
      }
      if (graph.nodes.has(id)) return `n:${id}`;
      if (!clusters.includes(id)) return `sg:${id}`;
      return null;
    };
    // Graph nodes inside a cluster, and the links among them.
    const membersOf = (sg: string): string[] => g.nodes().filter((k) => !k.startsWith("sg:") || !clusters.includes(k.slice(3))).filter((k) => inside(k.slice(k.indexOf(":") + 1), sg) && k !== `sg:${sg}`);
    const plain = graph.edges.map((e) => [standIn(e.from), standIn(e.to)] as const);
    // A link to a cluster is laid out as links to every member that nothing inside the cluster points at
    // (a link from a cluster: from every member that points at nothing inside it), so the whole cluster
    // lands on the far side of the link instead of only its first member.
    const clusterEnds = (sg: string, role: "from" | "to"): string[] => {
      const members = membersOf(sg);
      const set = new Set(members);
      const ends = members.filter((k) => !plain.some(([a, b]) => a && b && set.has(a) && set.has(b) && (role === "to" ? b === k : a === k)));
      return ends.length ? ends : members.slice(0, 1);
    };
    const endsFor = (id: string, role: "from" | "to"): string[] => {
      if (clusters.includes(id) && id !== scope && (scope === null || inside(id, scope))) return clusterEnds(id, role);
      const s = standIn(id);
      return s ? [s] : [];
    };
    graph.edges.forEach((e, i) => {
      const from = endsFor(e.from, "from");
      const to = endsFor(e.to, "to");
      const label = edgeLabelSize(e.label, m);
      let first = true;
      for (const a of from) {
        for (const b of to) {
          if (a === b) continue;
          g.setEdge(a, b, first ? { minlen: e.length, weight: e.invisible ? 1 : 2, width: label.width, height: label.height, labelpos: "c" } : { minlen: e.length, weight: 1 }, `e${i}:${a}:${b}`);
          first = false;
        }
      }
    });

    layout(g);

    const local = new Map<string, Rect>();
    for (const key of g.nodes()) {
      if (key.startsWith("sg:") && clusters.includes(key.slice(3))) continue;
      const ln = g.node(key) as { x: number; y: number; width: number; height: number };
      local.set(key, { x: ln.x - ln.width / 2, y: ln.y - ln.height / 2, w: ln.width, h: ln.height });
    }
    // Clusters wrap their members, from the inside out.
    const depthOf = (sg: string) => ancestors(sg).length;
    for (const sg of [...clusters].sort((a, b) => depthOf(b) - depthOf(a))) {
      let b: Bounds | null = null;
      const kids = childrenOf(sg);
      for (const key of [...kids.nodes.map((k) => `n:${k}`), ...kids.subgraphs.map((k) => `sg:${k}`)]) {
        const r = local.get(key);
        if (!r) continue;
        b = b ? { minX: Math.min(b.minX, r.x), minY: Math.min(b.minY, r.y), maxX: Math.max(b.maxX, r.x + r.w), maxY: Math.max(b.maxY, r.y + r.h) } : { minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h };
      }
      const bb = b as Bounds | null;
      if (!bb) continue;
      local.set(`sg:${sg}`, { x: bb.minX - FRAME_PAD, y: bb.minY - FRAME_PAD - FRAME_TITLE_SPACE, w: Math.max(bb.maxX - bb.minX + 2 * FRAME_PAD, titleW(sg)), h: bb.maxY - bb.minY + 2 * FRAME_PAD + FRAME_TITLE_SPACE });
    }
    // Normalise to (0, 0), then place each self-contained block's contents inside its frame.
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of local.values()) {
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.w);
      maxY = Math.max(maxY, r.y + r.h);
    }
    if (!Number.isFinite(minX)) return { w: 0, h: 0 };
    for (const [key, r] of local) out.set(key, { x: r.x - minX, y: r.y - minY, w: r.w, h: r.h });
    for (const [sg, inner] of blocks) {
      const frame = out.get(`sg:${sg}`)!;
      let iw = 0;
      for (const r of inner.values()) iw = Math.max(iw, r.x + r.w);
      // Centre the contents when the title made the frame wider than they are.
      const ox = frame.x + FRAME_PAD + Math.max(0, (frame.w - 2 * FRAME_PAD - iw) / 2);
      const oy = frame.y + FRAME_PAD + FRAME_TITLE_SPACE;
      for (const [key, r] of inner) out.set(key, { x: r.x + ox, y: r.y + oy, w: r.w, h: r.h });
    }
    return { w: maxX - minX, h: maxY - minY };
  };

  layoutScope(null, graph.direction, rects);

  // Snap to the 4-unit grid; frames grow outwards so they still hold their contents.
  for (const [key, r] of rects) {
    if (key.startsWith("n:")) {
      rects.set(key, { x: snap(r.x, 4), y: snap(r.y, 4), w: r.w, h: r.h });
    } else {
      const x = Math.floor(r.x / 4) * 4;
      const y = Math.floor(r.y / 4) * 4;
      rects.set(key, { x, y, w: Math.ceil((r.x + r.w - x) / 4) * 4, h: Math.ceil((r.y + r.h - y) / 4) * 4 });
    }
  }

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
  const nodes: CanvasNode[] = [];
  let z = 0;
  const outerFirst = [...graph.subgraphs.values()].sort((a, b) => ancestors(a.id).length - ancestors(b.id).length);
  for (const sg of outerFirst) {
    const r = rects.get(`sg:${sg.id}`);
    if (!r) continue;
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
  return { fragment: { nodes, edges, groups: [], assets: [] }, bounds, warnings };
}
