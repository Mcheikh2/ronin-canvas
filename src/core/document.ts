import { newId } from "./ids.ts";
import type { DocSnapshot } from "./store.ts";
import {
  DEFAULT_NODE_STYLE,
  type CanvasEdge,
  type CanvasNode,
  type DocMeta,
  type EdgeEnd,
  type Id,
  type Layer,
  type NodeData,
  type NodeStyle,
} from "./types.ts";

export function todayIso(now = new Date()): string {
  return now.toISOString();
}

export function defaultMeta(now = new Date()): DocMeta {
  return {
    title: "Untitled drawing",
    drawingNo: "RC-0001",
    drawnBy: "",
    revision: "A",
    created: todayIso(now),
    modified: todayIso(now),
  };
}

export function makeLayer(name: string, id: Id = newId("l")): Layer {
  return { id, name, visible: true, locked: false };
}

export function createEmptyDocument(now = new Date()): DocSnapshot {
  return {
    meta: defaultMeta(now),
    layers: [makeLayer("Drawing", "layer-drawing")],
    nodes: [],
    edges: [],
    groups: [],
    assets: [],
  };
}

export interface NodeInit {
  id?: Id;
  type: string;
  layer: Id;
  x: number;
  y: number;
  w: number;
  h: number;
  z?: number;
  parent?: Id | null;
  group?: Id | null;
  text?: string;
  style?: Partial<NodeStyle>;
  data?: NodeData;
}

export function makeNode(init: NodeInit): CanvasNode {
  return {
    id: init.id ?? newId("n"),
    type: init.type,
    layer: init.layer,
    x: init.x,
    y: init.y,
    w: init.w,
    h: init.h,
    z: init.z ?? 0,
    parent: init.parent ?? null,
    group: init.group ?? null,
    text: init.text ?? "",
    style: { ...DEFAULT_NODE_STYLE, ...init.style },
    data: init.data ?? {},
  };
}

export interface EdgeInit {
  id?: Id;
  layer: Id;
  from: Id | EdgeEnd;
  to: Id | EdgeEnd;
  z?: number;
  route?: CanvasEdge["route"];
  line?: CanvasEdge["line"];
  startMarker?: CanvasEdge["startMarker"];
  endMarker?: CanvasEdge["endMarker"];
  label?: string;
}

export function makeEdgeEnd(end: Id | EdgeEnd): EdgeEnd {
  return typeof end === "string" ? { node: end, side: null, at: null } : end;
}

export function makeEdge(init: EdgeInit): CanvasEdge {
  return {
    id: init.id ?? newId("e"),
    layer: init.layer,
    z: init.z ?? 0,
    from: makeEdgeEnd(init.from),
    to: makeEdgeEnd(init.to),
    route: init.route ?? "orthogonal",
    line: init.line ?? "solid",
    startMarker: init.startMarker ?? "none",
    endMarker: init.endMarker ?? "arrow",
    label: init.label ?? "",
  };
}
