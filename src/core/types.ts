// The document model. Entities are plain immutable objects: every change replaces an object instead of
// mutating it, so undo can keep references and caches can be keyed by object identity.

export type Id = string;

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** rbush-compatible bounds. */
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type Side = "n" | "e" | "s" | "w";
export type StrokeStyle = "solid" | "dashed" | "dotted" | "none";
export type FillStyle = "none" | "paper" | "hatch" | "ink";
export type Weight = "hair" | "medium" | "heavy";
export type RouteKind = "orthogonal" | "curved" | "straight";
export type Marker = "none" | "arrow" | "open" | "circle" | "cross";
export type LineStyle = "solid" | "dashed" | "dotted" | "thick";

export const SIDES: readonly Side[] = ["n", "e", "s", "w"];
export const STROKE_STYLES: readonly StrokeStyle[] = ["solid", "dashed", "dotted", "none"];
export const FILL_STYLES: readonly FillStyle[] = ["none", "paper", "hatch", "ink"];
export const WEIGHTS: readonly Weight[] = ["hair", "medium", "heavy"];
export const ROUTE_KINDS: readonly RouteKind[] = ["orthogonal", "curved", "straight"];
export const MARKERS: readonly Marker[] = ["none", "arrow", "open", "circle", "cross"];
export const LINE_STYLES: readonly LineStyle[] = ["solid", "dashed", "dotted", "thick"];

export interface NodeStyle {
  stroke: StrokeStyle;
  fill: FillStyle;
  weight: Weight;
}

/** Type-specific node data. Each node type validates its own data (see registry.ts). */
export type NodeData = Readonly<Record<string, unknown>>;

export interface CanvasNode {
  readonly id: Id;
  /** Registered node type, e.g. "box", "note", "code", "frame", or a plugin's "example.service-status". */
  readonly type: string;
  readonly layer: Id;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Order inside the layer; higher draws later. */
  readonly z: number;
  /** The frame that contains this node, or null. */
  readonly parent: Id | null;
  /** The group this node belongs to, or null. */
  readonly group: Id | null;
  /** The node's main text: a label, markdown source or code, depending on the type. */
  readonly text: string;
  readonly style: NodeStyle;
  readonly data: NodeData;
}

export interface EdgeEnd {
  readonly node: Id;
  /** Fixed side, or null to let the router choose. */
  readonly side: Side | null;
  /** Position along the side from 0 to 1, or null for the middle. */
  readonly at: number | null;
}

export interface CanvasEdge {
  readonly id: Id;
  readonly layer: Id;
  readonly z: number;
  readonly from: EdgeEnd;
  readonly to: EdgeEnd;
  readonly route: RouteKind;
  readonly line: LineStyle;
  readonly startMarker: Marker;
  readonly endMarker: Marker;
  readonly label: string;
}

export interface Layer {
  readonly id: Id;
  readonly name: string;
  readonly visible: boolean;
  readonly locked: boolean;
}

export interface Group {
  readonly id: Id;
  readonly name: string;
}

/** An embedded raster image (base64), shared by image nodes that show the same picture. */
export interface Asset {
  readonly id: Id;
  readonly mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  readonly data: string;
  readonly w: number;
  readonly h: number;
}

export interface DocMeta {
  readonly title: string;
  readonly drawingNo: string;
  readonly drawnBy: string;
  readonly revision: string;
  readonly created: string;
  readonly modified: string;
}

/** A self-contained set of entities with their own ids: clipboard content, an import result, a template. */
export interface Fragment {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: Group[];
  assets: Asset[];
}

export const DEFAULT_NODE_STYLE: NodeStyle = Object.freeze({ stroke: "solid", fill: "paper", weight: "hair" });
