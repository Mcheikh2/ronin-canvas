// The file format: versioned JSON ("format": "ronin-canvas", "version": 1). Every file is untrusted:
// loading checks every field the renderer relies on, repairs what can be repaired with a warning, and refuses
// the rest with a message that names the place. A failed load never touches the open document.

import { isValidId } from "./ids.ts";
import { cloneJson, DataError, TYPE_NAME, type NodeTypeSpec } from "./registry.ts";
import type { DocSnapshot } from "./store.ts";
import {
  FILL_STYLES,
  LINE_STYLES,
  MARKERS,
  ROUTE_KINDS,
  SIDES,
  STROKE_STYLES,
  WEIGHTS,
  type Asset,
  type CanvasEdge,
  type CanvasNode,
  type DocMeta,
  type EdgeEnd,
  type Group,
  type Id,
  type Layer,
  type NodeStyle,
} from "./types.ts";

export const FORMAT = "ronin-canvas";
export const FORMAT_VERSION = 1;
export const FILE_EXTENSION = ".rcanvas.json";

export const LIMITS = {
  fileBytes: 200 * 1024 * 1024,
  layers: 256,
  nodes: 250_000,
  edges: 500_000,
  groups: 100_000,
  assets: 2_000,
  assetBytes: 20 * 1024 * 1024,
  text: 200_000,
  label: 10_000,
  name: 200,
  coordinate: 10_000_000,
  size: 1_000_000,
} as const;

export class DocumentError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(path ? `${path}: ${message}` : message);
    this.path = path;
  }
}

/** A file (or autosave) written by a newer build: it is not damaged, so it must never be overwritten. */
export class NewerVersionError extends DocumentError {
  readonly version: number;
  constructor(version: number) {
    super("", `this file was written by a newer Ronin Canvas (format version ${version}); this build reads versions up to ${FORMAT_VERSION}. Nothing was changed.`);
    this.version = version;
  }
}

export interface FileV1 {
  format: typeof FORMAT;
  version: 1;
  meta: DocMeta;
  layers: Layer[];
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: Group[];
  assets: Asset[];
}

export interface LoadResult {
  snapshot: DocSnapshot;
  warnings: string[];
}

/** Lookup of node types for data validation (the app's registry, or a test stub). */
export interface TypeLookup {
  get(type: string): Pick<NodeTypeSpec, "validateData" | "defaultData"> | undefined;
}

/**
 * Upgrades older files step by step. Version 1 is the first format, so the table is empty; a future
 * version 2 adds `1: (file) => file2` here and keeps reading version 1 files.
 */
export const MIGRATIONS: Record<number, (file: Record<string, unknown>) => Record<string, unknown>> = {};

export function serialize(snapshot: DocSnapshot, now = new Date()): FileV1 {
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    meta: { ...snapshot.meta, modified: now.toISOString() },
    layers: [...snapshot.layers],
    nodes: [...snapshot.nodes],
    edges: [...snapshot.edges],
    groups: [...snapshot.groups],
    assets: [...snapshot.assets],
  };
}

export function stringify(snapshot: DocSnapshot, now = new Date()): string {
  return JSON.stringify(serialize(snapshot, now));
}

/** Parses file text. Throws DocumentError for anything that is not a readable Ronin Canvas file. */
export function parseDocument(text: string, types: TypeLookup): LoadResult {
  if (text.length > LIMITS.fileBytes) throw new DocumentError("", `the file is larger than ${LIMITS.fileBytes / 1024 / 1024} MB`);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new DocumentError("", `the file is not valid JSON (${msg}); it may be truncated or damaged`);
  }
  return validateDocument(raw, types);
}

type Rec = Record<string, unknown>;

function rec(v: unknown, path: string): Rec {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new DocumentError(path, "must be an object");
  return v as Rec;
}

function arr(v: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(v)) throw new DocumentError(path, "must be a list");
  if (v.length > max) throw new DocumentError(path, `has ${v.length} entries; the limit is ${max}`);
  return v;
}

function str(v: unknown, path: string, max: number): string {
  if (typeof v !== "string") throw new DocumentError(path, "must be text");
  if (v.length > max) throw new DocumentError(path, `is longer than ${max} characters`);
  return v;
}

function num(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new DocumentError(path, "must be a finite number");
  if (v < min || v > max) throw new DocumentError(path, `must be between ${min} and ${max}`);
  return v;
}

function bool(v: unknown, path: string): boolean {
  if (typeof v !== "boolean") throw new DocumentError(path, "must be true or false");
  return v;
}

function oneOf<T extends string>(v: unknown, path: string, allowed: readonly T[]): T {
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) throw new DocumentError(path, `must be one of ${allowed.join(", ")}`);
  return v as T;
}

function id(v: unknown, path: string): Id {
  if (!isValidId(v)) throw new DocumentError(path, "must be an id (1 to 64 letters, digits, _ . : -)");
  return v;
}

export function validateDocument(input: unknown, types: TypeLookup): LoadResult {
  const warnings: string[] = [];
  let file = rec(input, "file");
  if (file["format"] !== FORMAT) throw new DocumentError("", 'this is not a Ronin Canvas file (no "format": "ronin-canvas")');
  const version = file["version"];
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) throw new DocumentError("version", "must be a whole number from 1");
  if (version > FORMAT_VERSION) throw new NewerVersionError(version);
  for (let v = version; v < FORMAT_VERSION; v++) {
    const step = MIGRATIONS[v];
    if (!step) throw new DocumentError("version", `no upgrade from version ${v}`);
    file = step(file);
    warnings.push(`upgraded the file from format version ${v} to ${v + 1}`);
  }
  for (const key of Object.keys(file)) {
    if (!["format", "version", "meta", "layers", "nodes", "edges", "groups", "assets"].includes(key)) warnings.push(`ignored unknown field "${key}"`);
  }

  // meta: missing details fall back to defaults; wrong types are errors.
  const m = rec(file["meta"] ?? {}, "meta");
  const metaStr = (key: keyof DocMeta, fallback: string, max: number = LIMITS.name) => {
    if (m[key] === undefined) {
      warnings.push(`meta.${key} was missing; set to "${fallback}"`);
      return fallback;
    }
    return str(m[key], `meta.${key}`, max);
  };
  const nowIso = new Date().toISOString();
  const meta: DocMeta = {
    title: metaStr("title", "Untitled drawing"),
    drawingNo: metaStr("drawingNo", "RC-0001", 40),
    drawnBy: metaStr("drawnBy", "", 80),
    revision: metaStr("revision", "A", 20),
    created: metaStr("created", nowIso, 40),
    modified: metaStr("modified", nowIso, 40),
  };

  // layers
  const layerList = arr(file["layers"], "layers", LIMITS.layers);
  if (layerList.length === 0) throw new DocumentError("layers", "a drawing needs at least one layer");
  const layers: Layer[] = [];
  const layerIds = new Set<Id>();
  layerList.forEach((l, i) => {
    const p = `layers[${i}]`;
    const r = rec(l, p);
    const layer: Layer = { id: id(r["id"], `${p}.id`), name: str(r["name"], `${p}.name`, LIMITS.name), visible: bool(r["visible"], `${p}.visible`), locked: bool(r["locked"], `${p}.locked`) };
    if (layerIds.has(layer.id)) throw new DocumentError(`${p}.id`, `duplicate layer id "${layer.id}"`);
    layerIds.add(layer.id);
    layers.push(layer);
  });

  // groups (membership is checked after nodes)
  const groupList = arr(file["groups"] ?? [], "groups", LIMITS.groups);
  const groups = new Map<Id, Group>();
  groupList.forEach((g, i) => {
    const p = `groups[${i}]`;
    const r = rec(g, p);
    const group: Group = { id: id(r["id"], `${p}.id`), name: r["name"] === undefined ? "" : str(r["name"], `${p}.name`, LIMITS.name) };
    if (groups.has(group.id)) throw new DocumentError(`${p}.id`, `duplicate group id "${group.id}"`);
    groups.set(group.id, group);
  });

  // assets
  const assetList = arr(file["assets"] ?? [], "assets", LIMITS.assets);
  const assets = new Map<Id, Asset>();
  assetList.forEach((a, i) => {
    const p = `assets[${i}]`;
    const r = rec(a, p);
    const data = str(r["data"], `${p}.data`, Math.ceil((LIMITS.assetBytes * 4) / 3) + 4);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4 !== 0) throw new DocumentError(`${p}.data`, "must be base64");
    const asset: Asset = {
      id: id(r["id"], `${p}.id`),
      mime: oneOf(r["mime"], `${p}.mime`, ["image/png", "image/jpeg", "image/gif", "image/webp"] as const),
      data,
      w: num(r["w"], `${p}.w`, 1, 50_000),
      h: num(r["h"], `${p}.h`, 1, 50_000),
    };
    if (assets.has(asset.id)) throw new DocumentError(`${p}.id`, `duplicate asset id "${asset.id}"`);
    assets.set(asset.id, asset);
  });

  // nodes
  const nodeList = arr(file["nodes"] ?? [], "nodes", LIMITS.nodes);
  const nodes = new Map<Id, CanvasNode>();
  nodeList.forEach((n, i) => {
    const p = `nodes[${i}]`;
    const r = rec(n, p);
    const nodeId = id(r["id"], `${p}.id`);
    if (nodes.has(nodeId)) throw new DocumentError(`${p}.id`, `duplicate node id "${nodeId}"`);
    const type = str(r["type"], `${p}.type`, 64);
    if (!TYPE_NAME.test(type)) throw new DocumentError(`${p}.type`, `"${type}" is not a valid type name`);
    const layer = id(r["layer"], `${p}.layer`);
    if (!layerIds.has(layer)) throw new DocumentError(`${p}.layer`, `layer "${layer}" does not exist`);
    const s = rec(r["style"] ?? {}, `${p}.style`);
    const style: NodeStyle = {
      stroke: s["stroke"] === undefined ? "solid" : oneOf(s["stroke"], `${p}.style.stroke`, STROKE_STYLES),
      fill: s["fill"] === undefined ? "paper" : oneOf(s["fill"], `${p}.style.fill`, FILL_STYLES),
      weight: s["weight"] === undefined ? "hair" : oneOf(s["weight"], `${p}.style.weight`, WEIGHTS),
    };
    let data: Record<string, unknown>;
    const spec = types.get(type);
    try {
      data = spec ? { ...spec.validateData(r["data"] ?? spec.defaultData()) } : (cloneJson(r["data"] ?? {}) as Record<string, unknown>);
      if (!spec && (data === null || typeof data !== "object" || Array.isArray(data))) throw new DataError("data must be an object");
    } catch (err) {
      if (!(err instanceof DataError)) throw err;
      if (!spec) throw new DocumentError(`${p}.data`, err.message);
      warnings.push(`${p} (${type}): ${err.message}; its settings were reset`);
      data = { ...spec.defaultData() };
    }
    if (!spec) warnings.push(`${p}: node type "${type}" is not installed; it is shown as a placeholder and kept unchanged`);
    const parent = r["parent"] === null || r["parent"] === undefined ? null : id(r["parent"], `${p}.parent`);
    const group = r["group"] === null || r["group"] === undefined ? null : id(r["group"], `${p}.group`);
    nodes.set(nodeId, {
      id: nodeId,
      type,
      layer,
      x: num(r["x"], `${p}.x`, -LIMITS.coordinate, LIMITS.coordinate),
      y: num(r["y"], `${p}.y`, -LIMITS.coordinate, LIMITS.coordinate),
      w: num(r["w"], `${p}.w`, 0.5, LIMITS.size),
      h: num(r["h"], `${p}.h`, 0.5, LIMITS.size),
      z: r["z"] === undefined ? i : num(r["z"], `${p}.z`, -1e12, 1e12),
      parent,
      group,
      text: r["text"] === undefined ? "" : str(r["text"], `${p}.text`, LIMITS.text),
      style,
      data,
    });
  });

  // parents: must exist and be frames; cycles are broken.
  for (const n of [...nodes.values()]) {
    if (n.parent === null) continue;
    const parent = nodes.get(n.parent);
    if (!parent || parent.type !== "frame" || parent.id === n.id) {
      warnings.push(`node "${n.id}": its frame "${n.parent}" is missing; it was taken out of the frame`);
      nodes.set(n.id, { ...n, parent: null });
    }
  }
  // Walk up from each node once (linear time even for long chains); a node met twice on one walk is a loop.
  const state = new Map<Id, 1 | 2>(); // 1 = on the current walk, 2 = known to reach a root
  for (const start of nodes.keys()) {
    if (state.get(start) === 2) continue;
    const path: Id[] = [];
    let cur: Id | null = start;
    while (cur !== null && state.get(cur) !== 2) {
      if (state.get(cur) === 1) {
        const looping = nodes.get(cur)!;
        warnings.push(`node "${cur}": frames contained each other in a loop; the loop was cut`);
        nodes.set(cur, { ...looping, parent: null });
        break;
      }
      state.set(cur, 1);
      path.push(cur);
      cur = nodes.get(cur)!.parent;
    }
    for (const p of path) state.set(p, 2);
  }

  // groups: members must exist; groups with fewer than two members are dissolved.
  const members = new Map<Id, Id[]>();
  for (const n of nodes.values()) {
    if (n.group === null) continue;
    if (!groups.has(n.group)) {
      warnings.push(`node "${n.id}": group "${n.group}" is missing; it was ungrouped`);
      nodes.set(n.id, { ...n, group: null });
      continue;
    }
    const list = members.get(n.group) ?? [];
    list.push(n.id);
    members.set(n.group, list);
  }
  for (const g of [...groups.keys()]) {
    const list = members.get(g) ?? [];
    if (list.length >= 2) continue;
    for (const nid of list) nodes.set(nid, { ...nodes.get(nid)!, group: null });
    groups.delete(g);
    warnings.push(`group "${g}" had fewer than two members and was dissolved`);
  }

  // image nodes must point at an asset that exists
  for (const n of nodes.values()) {
    const asset = n.data["asset"];
    if (n.type === "image" && typeof asset === "string" && asset !== "" && !assets.has(asset)) {
      warnings.push(`image "${n.id}": its picture "${asset}" is missing from the file`);
    }
  }

  // edges
  const edgeList = arr(file["edges"] ?? [], "edges", LIMITS.edges);
  const edges: CanvasEdge[] = [];
  const edgeIds = new Set<Id>();
  edgeList.forEach((e, i) => {
    const p = `edges[${i}]`;
    const r = rec(e, p);
    const edgeId = id(r["id"], `${p}.id`);
    if (edgeIds.has(edgeId)) throw new DocumentError(`${p}.id`, `duplicate connector id "${edgeId}"`);
    const end = (v: unknown, ep: string): EdgeEnd => {
      const er = rec(v, ep);
      return {
        node: id(er["node"], `${ep}.node`),
        side: er["side"] === null || er["side"] === undefined ? null : oneOf(er["side"], `${ep}.side`, SIDES),
        at: er["at"] === null || er["at"] === undefined ? null : num(er["at"], `${ep}.at`, 0, 1),
      };
    };
    const from = end(r["from"], `${p}.from`);
    const to = end(r["to"], `${p}.to`);
    if (!nodes.has(from.node) || !nodes.has(to.node)) {
      warnings.push(`${p}: connects a node that does not exist; the connector was removed`);
      return;
    }
    const layer = id(r["layer"], `${p}.layer`);
    if (!layerIds.has(layer)) throw new DocumentError(`${p}.layer`, `layer "${layer}" does not exist`);
    edgeIds.add(edgeId);
    edges.push({
      id: edgeId,
      layer,
      z: r["z"] === undefined ? i : num(r["z"], `${p}.z`, -1e12, 1e12),
      from,
      to,
      route: r["route"] === undefined ? "orthogonal" : oneOf(r["route"], `${p}.route`, ROUTE_KINDS),
      line: r["line"] === undefined ? "solid" : oneOf(r["line"], `${p}.line`, LINE_STYLES),
      startMarker: r["startMarker"] === undefined ? "none" : oneOf(r["startMarker"], `${p}.startMarker`, MARKERS),
      endMarker: r["endMarker"] === undefined ? "arrow" : oneOf(r["endMarker"], `${p}.endMarker`, MARKERS),
      label: r["label"] === undefined ? "" : str(r["label"], `${p}.label`, LIMITS.label),
    });
  });

  return {
    snapshot: { meta, layers, nodes: [...nodes.values()], edges, groups: [...groups.values()], assets: [...assets.values()] },
    warnings,
  };
}
