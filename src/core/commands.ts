// Named editing commands. Each one is a single transaction (one undo step) and keeps the document's rules:
// edges always join existing nodes, frames carry their contents, locked or hidden layers are not edited,
// and groups have at least two members.

import { makeEdge, makeLayer, makeNode, type EdgeInit, type NodeInit } from "./document.ts";
import { rectCenter, rectContainsPoint } from "./geometry.ts";
import { newId } from "./ids.ts";
import type { DocSnapshot, DocStore, TransactOptions, Transaction } from "./store.ts";
import type { CanvasEdge, CanvasNode, DocMeta, Fragment, Group, Id, Layer, Rect } from "./types.ts";

export class CommandError extends Error {}

function editableNodes(store: DocStore, ids: Iterable<Id>): CanvasNode[] {
  const out: CanvasNode[] = [];
  for (const id of ids) {
    const n = store.nodes.get(id);
    if (n && store.isNodeEditable(n)) out.push(n);
  }
  return out;
}

function nextZ(store: DocStore, layer: Id): number {
  return store.topZ(layer, "node");
}

/**
 * Frames before the nodes inside them, so that a node a selected frame carries is placed after the
 * frame has moved, whatever the order of the selection.
 */
function outerFirst(store: DocStore, nodes: CanvasNode[]): CanvasNode[] {
  const depth = (n: CanvasNode): number => {
    let d = 0;
    for (let p = n.parent; p && d <= store.nodes.size; p = store.nodes.get(p)?.parent ?? null) d++;
    return d;
  };
  return nodes.map((n) => ({ n, d: depth(n) })).sort((a, b) => a.d - b.d).map((e) => e.n);
}

function nextEdgeZ(store: DocStore, layer: Id): number {
  return store.topZ(layer, "edge");
}

function framesOf(store: DocStore): CanvasNode[] {
  const out: CanvasNode[] = [];
  for (const n of store.nodes.values()) if (n.type === "frame") out.push(n);
  return out;
}

// ---- nodes -------------------------------------------------------------------------------------------

export function addNode(store: DocStore, init: NodeInit, options?: TransactOptions): CanvasNode {
  const layer = store.layerById(init.layer);
  if (!layer) throw new CommandError(`layer ${init.layer} does not exist`);
  if (layer.locked) throw new CommandError(`layer "${layer.name}" is locked`);
  return store.transact(`Add ${init.type}`, (tx) => {
    const node = makeNode({ ...init, z: init.z ?? nextZ(store, init.layer) });
    if (store.nodes.has(node.id)) throw new CommandError(`node ${node.id} already exists`);
    tx.putNode(node);
    const frame = containingFrame(store, node, new Set([node.id]));
    if (frame && node.type !== "frame" && init.parent === undefined) tx.patchNode(node.id, { parent: frame.id });
    return tx.node(node.id)!;
  }, options);
}

export function updateNode(
  store: DocStore,
  id: Id,
  patch: Partial<Omit<CanvasNode, "id" | "layer" | "parent" | "group">>,
  label = "Edit",
  options?: TransactOptions,
): CanvasNode {
  const node = store.nodes.get(id);
  if (!node) throw new CommandError(`node ${id} does not exist`);
  if (!store.isNodeEditable(node)) throw new CommandError("the node's layer is locked or hidden");
  if (patch.w !== undefined && !(patch.w > 0)) throw new CommandError("width must be positive");
  if (patch.h !== undefined && !(patch.h > 0)) throw new CommandError("height must be positive");
  return store.transact(label, (tx) => tx.patchNode(id, patch), options);
}

/**
 * Moves nodes by (dx, dy). Frames carry their contents. After the move, each moved node is placed in the
 * smallest frame that contains its centre (or taken out of its frame).
 */
export function moveNodes(store: DocStore, ids: Iterable<Id>, dx: number, dy: number, options?: TransactOptions): number {
  const roots = editableNodes(store, ids);
  if (roots.length === 0 || (dx === 0 && dy === 0)) return 0;
  const moving = new Set<Id>();
  for (const n of roots) {
    moving.add(n.id);
    for (const d of store.descendantsOf(n.id)) moving.add(d);
  }
  const label = `Move ${roots.length === 1 ? "1 item" : `${roots.length} items`}`;
  store.transact(label, (tx) => {
    for (const id of moving) {
      const n = tx.node(id)!;
      if (!store.isNodeEditable(n)) continue;
      tx.patchNode(id, { x: n.x + dx, y: n.y + dy });
    }
    reparentNodes(tx, store, roots.map((r) => r.id), moving);
  }, options);
  return moving.size;
}

/** The smallest frame (not in `exclude`) on a visible layer whose rectangle contains the node's centre. */
export function containingFrame(store: DocStore, node: CanvasNode, exclude: ReadonlySet<Id>, frames: readonly CanvasNode[] = framesOf(store)): CanvasNode | null {
  const c = rectCenter(node);
  let best: CanvasNode | null = null;
  for (const listed of frames) {
    const f = store.nodes.get(listed.id);
    if (!f || exclude.has(f.id) || f.id === node.id) continue;
    const layer = store.layerById(f.layer);
    if (!layer?.visible) continue;
    if (!rectContainsPoint(f, c)) continue;
    if (!best || f.w * f.h < best.w * best.h) best = f;
  }
  return best;
}

function reparentNodes(tx: Transaction, store: DocStore, roots: Id[], moving: ReadonlySet<Id>): void {
  const frames = framesOf(store);
  for (const id of roots) {
    const n = tx.node(id);
    if (!n) continue;
    const exclude = new Set<Id>(moving);
    for (const d of store.descendantsOf(id)) exclude.add(d);
    const frame = containingFrame(store, n, exclude, frames);
    const parent = frame ? frame.id : null;
    if (parent !== n.parent) tx.patchNode(id, { parent });
  }
}

export function resizeNode(store: DocStore, id: Id, rect: Rect, options?: TransactOptions): CanvasNode {
  const node = store.nodes.get(id);
  if (!node) throw new CommandError(`node ${id} does not exist`);
  if (!store.isNodeEditable(node)) throw new CommandError("the node's layer is locked or hidden");
  const w = Math.max(8, rect.w);
  const h = Math.max(8, rect.h);
  return store.transact("Resize", (tx) => tx.patchNode(id, { x: rect.x, y: rect.y, w, h }), options);
}

/** Deletes nodes and edges. Frames take their contents with them; edges of deleted nodes go too. */
export function deleteItems(store: DocStore, nodeIds: Iterable<Id>, edgeIds: Iterable<Id> = [], options?: TransactOptions): { nodes: number; edges: number } {
  const nodes = new Set<Id>();
  for (const n of editableNodes(store, nodeIds)) {
    nodes.add(n.id);
    for (const d of store.descendantsOf(n.id)) {
      const dn = store.nodes.get(d);
      if (dn && store.isNodeEditable(dn)) nodes.add(d);
    }
  }
  const edges = new Set<Id>();
  for (const id of edgeIds) {
    const e = store.edges.get(id);
    if (e && store.isEdgeEditable(e)) edges.add(id);
  }
  for (const n of nodes) for (const e of store.edgesOf(n)) edges.add(e);
  if (nodes.size === 0 && edges.size === 0) return { nodes: 0, edges: 0 };
  const total = nodes.size + edges.size;
  store.transact(`Delete ${total === 1 ? "1 item" : `${total} items`}`, (tx) => {
    const touchedGroups = new Set<Id>();
    for (const e of edges) tx.removeEdge(e);
    for (const id of nodes) {
      const n = tx.node(id);
      if (!n) continue;
      if (n.group) touchedGroups.add(n.group);
      // Children of a deleted frame that stay (locked layers) move up to the frame's parent.
      for (const child of [...store.childrenOf(id)]) {
        if (!nodes.has(child)) tx.patchNode(child, { parent: n.parent && !nodes.has(n.parent) ? n.parent : null });
      }
      tx.removeNode(id);
    }
    dissolveSmallGroups(tx, store, touchedGroups);
  }, options);
  return { nodes: nodes.size, edges: edges.size };
}

function dissolveSmallGroups(tx: Transaction, store: DocStore, groups: Iterable<Id>): void {
  for (const g of groups) {
    const members = [...store.membersOf(g)];
    if (members.length >= 2) continue;
    for (const m of members) tx.patchNode(m, { group: null });
    tx.removeGroup(g);
  }
}

// ---- edges -------------------------------------------------------------------------------------------

export function addEdge(store: DocStore, init: EdgeInit, options?: TransactOptions): CanvasEdge {
  const edge = makeEdge({ ...init, z: init.z ?? nextEdgeZ(store, init.layer) });
  const a = store.nodes.get(edge.from.node);
  const b = store.nodes.get(edge.to.node);
  if (!a || !b) throw new CommandError("both ends of a connector must be existing nodes");
  const layer = store.layerById(edge.layer);
  if (!layer) throw new CommandError(`layer ${edge.layer} does not exist`);
  if (layer.locked) throw new CommandError(`layer "${layer.name}" is locked`);
  return store.transact("Connect", (tx) => tx.putEdge(edge), options);
}

export function updateEdge(store: DocStore, id: Id, patch: Partial<Omit<CanvasEdge, "id">>, label = "Edit connector", options?: TransactOptions): CanvasEdge {
  const edge = store.edges.get(id);
  if (!edge) throw new CommandError(`connector ${id} does not exist`);
  if (!store.isEdgeEditable(edge)) throw new CommandError("the connector's layer is locked or hidden");
  return store.transact(label, (tx) => tx.patchEdge(id, patch), options);
}

// ---- groups ------------------------------------------------------------------------------------------

export function groupNodes(store: DocStore, ids: Iterable<Id>, name = "", options?: TransactOptions): Group {
  const nodes = editableNodes(store, ids);
  if (nodes.length < 2) throw new CommandError("select at least two items to group");
  const group: Group = { id: newId("g"), name };
  store.transact("Group", (tx) => {
    const previous = new Set<Id>();
    tx.putGroup(group);
    for (const n of nodes) {
      if (n.group) previous.add(n.group);
      tx.patchNode(n.id, { group: group.id });
    }
    dissolveSmallGroups(tx, store, previous);
  }, options);
  return group;
}

export function ungroup(store: DocStore, groupIds: Iterable<Id>, options?: TransactOptions): number {
  const groups = [...new Set(groupIds)].filter((g) => store.groups.has(g));
  if (groups.length === 0) return 0;
  store.transact("Ungroup", (tx) => {
    for (const g of groups) {
      for (const m of [...store.membersOf(g)]) tx.patchNode(m, { group: null });
      tx.removeGroup(g);
    }
  }, options);
  return groups.length;
}

/** Expands a set of node ids with every member of their groups. */
export function expandGroups(store: DocStore, ids: Iterable<Id>): Set<Id> {
  const out = new Set<Id>();
  for (const id of ids) {
    out.add(id);
    const n = store.nodes.get(id);
    if (n?.group) for (const m of store.membersOf(n.group)) out.add(m);
  }
  return out;
}

// ---- order -------------------------------------------------------------------------------------------

export type ZOp = "front" | "back" | "forward" | "backward";

export function reorder(store: DocStore, ids: Iterable<Id>, op: ZOp, options?: TransactOptions): void {
  const nodes = editableNodes(store, ids).sort((a, b) => a.z - b.z);
  if (nodes.length === 0) return;
  const label = { front: "Bring to front", back: "Send to back", forward: "Bring forward", backward: "Send backward" }[op];
  store.transact(label, (tx) => {
    const byLayer = new Map<Id, CanvasNode[]>();
    for (const n of nodes) {
      const list = byLayer.get(n.layer) ?? [];
      list.push(n);
      byLayer.set(n.layer, list);
    }
    for (const [layer, selected] of byLayer) {
      const selectedIds = new Set(selected.map((n) => n.id));
      const others = [...store.nodes.values()].filter((n) => n.layer === layer && !selectedIds.has(n.id)).sort((a, b) => a.z - b.z);
      const minZ = others.length ? others[0]!.z : 0;
      const maxZ = others.length ? others[others.length - 1]!.z : 0;
      if (op === "front") selected.forEach((n, i) => tx.patchNode(n.id, { z: maxZ + 1 + i }));
      else if (op === "back") selected.forEach((n, i) => tx.patchNode(n.id, { z: minZ - selected.length + i }));
      else {
        for (const n of op === "forward" ? [...selected].reverse() : selected) {
          const cur = tx.node(n.id)!;
          const overlapping = others.filter((o) => o.x < cur.x + cur.w && o.x + o.w > cur.x && o.y < cur.y + cur.h && o.y + o.h > cur.y);
          if (op === "forward") {
            const above = overlapping.filter((o) => o.z > cur.z);
            if (above.length === 0) continue;
            const target = above[0]!;
            const next = others.find((o) => o.z > target.z);
            tx.patchNode(n.id, { z: next ? (target.z + next.z) / 2 : target.z + 1 });
          } else {
            const below = overlapping.filter((o) => o.z < cur.z);
            if (below.length === 0) continue;
            const target = below[below.length - 1]!;
            const prev = [...others].reverse().find((o) => o.z < target.z);
            tx.patchNode(n.id, { z: prev ? (target.z + prev.z) / 2 : target.z - 1 });
          }
        }
      }
    }
  }, options);
}

// ---- layers ------------------------------------------------------------------------------------------

export function addLayer(store: DocStore, name: string, options?: TransactOptions): Layer {
  const layer = makeLayer(name.trim() || `Layer ${store.layers.length + 1}`);
  store.transact("Add layer", (tx) => tx.setLayers([...store.layers, layer]), options);
  return layer;
}

export function updateLayer(store: DocStore, id: Id, patch: Partial<Omit<Layer, "id">>, options?: TransactOptions): void {
  const index = store.layerIndex(id);
  if (index < 0) throw new CommandError(`layer ${id} does not exist`);
  const current = store.layers[index]!;
  const next = { ...current, ...patch, id };
  if (next.name.trim() === "") throw new CommandError("a layer needs a name");
  const label = patch.visible !== undefined ? (patch.visible ? "Show layer" : "Hide layer") : patch.locked !== undefined ? (patch.locked ? "Lock layer" : "Unlock layer") : "Rename layer";
  store.transact(label, (tx) => {
    const layers = [...store.layers];
    layers[index] = next;
    tx.setLayers(layers);
  }, options);
}

/** Moves a layer up (towards the top of the drawing) or down by `delta` places. */
export function moveLayer(store: DocStore, id: Id, delta: number, options?: TransactOptions): boolean {
  const index = store.layerIndex(id);
  if (index < 0) throw new CommandError(`layer ${id} does not exist`);
  const target = Math.max(0, Math.min(store.layers.length - 1, index + delta));
  if (target === index) return false;
  store.transact(delta > 0 ? "Raise layer" : "Lower layer", (tx) => {
    const layers = [...store.layers];
    const [layer] = layers.splice(index, 1);
    layers.splice(target, 0, layer!);
    tx.setLayers(layers);
  }, options);
  return true;
}

/** Deletes a layer and everything on it. The last layer cannot be deleted. */
export function deleteLayer(store: DocStore, id: Id, options?: TransactOptions): void {
  if (store.layers.length <= 1) throw new CommandError("a drawing needs at least one layer");
  if (store.layerIndex(id) < 0) throw new CommandError(`layer ${id} does not exist`);
  store.transact("Delete layer", (tx) => {
    const nodes = [...store.nodes.values()].filter((n) => n.layer === id).map((n) => n.id);
    const nodeSet = new Set(nodes);
    const groups = new Set<Id>();
    for (const e of [...store.edges.values()]) {
      if (e.layer === id || nodeSet.has(e.from.node) || nodeSet.has(e.to.node)) tx.removeEdge(e.id);
    }
    for (const nid of nodes) {
      const n = tx.node(nid)!;
      if (n.group) groups.add(n.group);
      for (const child of [...store.childrenOf(nid)]) if (!nodeSet.has(child)) tx.patchNode(child, { parent: null });
      tx.removeNode(nid);
    }
    dissolveSmallGroups(tx, store, groups);
    tx.setLayers(store.layers.filter((l) => l.id !== id));
  }, options);
}

/** Moves nodes (and the connectors between them) to another layer. */
export function moveToLayer(store: DocStore, ids: Iterable<Id>, layerId: Id, options?: TransactOptions): number {
  const layer = store.layerById(layerId);
  if (!layer) throw new CommandError(`layer ${layerId} does not exist`);
  if (layer.locked) throw new CommandError(`layer "${layer.name}" is locked`);
  const nodes = editableNodes(store, ids).filter((n) => n.layer !== layerId);
  if (nodes.length === 0) return 0;
  const set = new Set(nodes.map((n) => n.id));
  store.transact(`Move to layer ${layer.name}`, (tx) => {
    let z = nextZ(store, layerId);
    for (const n of nodes) tx.patchNode(n.id, { layer: layerId, z: z++ });
    for (const e of store.edges.values()) {
      if (set.has(e.from.node) && set.has(e.to.node) && e.layer !== layerId) tx.patchEdge(e.id, { layer: layerId });
    }
  }, options);
  return nodes.length;
}

// ---- document ----------------------------------------------------------------------------------------

export function updateMeta(store: DocStore, patch: Partial<typeof store.meta>, options?: TransactOptions): void {
  store.transact("Edit drawing details", (tx) => tx.setMeta(patch), options);
}

// ---- alignment ---------------------------------------------------------------------------------------

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";

export function align(store: DocStore, ids: Iterable<Id>, mode: AlignMode, options?: TransactOptions): void {
  const nodes = editableNodes(store, ids);
  if (nodes.length < 2) return;
  const minX = Math.min(...nodes.map((n) => n.x));
  const maxX = Math.max(...nodes.map((n) => n.x + n.w));
  const minY = Math.min(...nodes.map((n) => n.y));
  const maxY = Math.max(...nodes.map((n) => n.y + n.h));
  store.transact(`Align ${mode}`, (tx) => {
    for (const n of outerFirst(store, nodes)) {
      // Where it is now: a selected frame aligned before it may have carried it.
      const cur = tx.node(n.id)!;
      let { x, y } = cur;
      if (mode === "left") x = minX;
      if (mode === "right") x = maxX - n.w;
      if (mode === "center") x = (minX + maxX) / 2 - n.w / 2;
      if (mode === "top") y = minY;
      if (mode === "bottom") y = maxY - n.h;
      if (mode === "middle") y = (minY + maxY) / 2 - n.h / 2;
      if (x !== cur.x || y !== cur.y) {
        const dx = x - cur.x;
        const dy = y - cur.y;
        tx.patchNode(n.id, { x, y });
        for (const d of store.descendantsOf(n.id)) {
          const dn = tx.node(d)!;
          tx.patchNode(d, { x: dn.x + dx, y: dn.y + dy });
        }
      }
    }
  }, options);
}

export function distribute(store: DocStore, ids: Iterable<Id>, axis: "horizontal" | "vertical", options?: TransactOptions): void {
  const nodes = editableNodes(store, ids);
  if (nodes.length < 3) return;
  const horizontal = axis === "horizontal";
  nodes.sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
  const first = nodes[0]!;
  const last = nodes[nodes.length - 1]!;
  const span = horizontal ? last.x + last.w - first.x : last.y + last.h - first.y;
  const sizes = nodes.reduce((s, n) => s + (horizontal ? n.w : n.h), 0);
  const gap = (span - sizes) / (nodes.length - 1);
  const target = new Map<Id, number>();
  let pos = horizontal ? first.x : first.y;
  for (const n of nodes) {
    target.set(n.id, pos);
    pos += (horizontal ? n.w : n.h) + gap;
  }
  store.transact(`Distribute ${axis}ly`, (tx) => {
    for (const n of outerFirst(store, nodes)) {
      // Where it is now: a selected frame placed before it may have carried it.
      const cur = tx.node(n.id)!;
      const delta = target.get(n.id)! - (horizontal ? cur.x : cur.y);
      if (delta !== 0) {
        tx.patchNode(n.id, horizontal ? { x: cur.x + delta } : { y: cur.y + delta });
        for (const d of store.descendantsOf(n.id)) {
          const dn = tx.node(d)!;
          tx.patchNode(d, horizontal ? { x: dn.x + delta } : { y: dn.y + delta });
        }
      }
    }
  }, options);
}

// ---- fragments: copy, paste, duplicate, import ---------------------------------------------------------

/** Copies nodes (with frame contents), the connectors between them, their groups and images. */
export function extractFragment(store: DocStore, ids: Iterable<Id>): Fragment {
  const nodeIds = new Set<Id>();
  for (const id of ids) {
    if (!store.nodes.has(id)) continue;
    nodeIds.add(id);
    for (const d of store.descendantsOf(id)) nodeIds.add(d);
  }
  const nodes = [...nodeIds].map((id) => store.nodes.get(id)!);
  const edges = [...store.edges.values()].filter((e) => nodeIds.has(e.from.node) && nodeIds.has(e.to.node));
  const groupIds = new Set(nodes.map((n) => n.group).filter((g): g is Id => g !== null));
  const groups = [...groupIds].map((g) => store.groups.get(g)).filter((g): g is Group => !!g);
  const assetIds = new Set(nodes.map((n) => (typeof n.data["asset"] === "string" ? (n.data["asset"] as string) : null)).filter((a): a is Id => a !== null));
  const assets = [...assetIds].map((a) => store.assets.get(a)).filter((a) => !!a) as Fragment["assets"];
  return { nodes, edges, groups, assets };
}

/**
 * A fragment as a document of its own (Export, JSON, "Selection only"): every node and connector on the one
 * layer given, and a node's parent kept only when the parent is in the fragment too. Linear in the
 * fragment's size: 0.1.1 searched the node list for each node's parent (quadratic).
 */
export function fragmentDocument(meta: DocMeta, layer: Layer, fragment: Fragment): DocSnapshot {
  const inside = new Set<Id>(fragment.nodes.map((n) => n.id));
  return {
    meta: { ...meta },
    layers: [layer],
    nodes: fragment.nodes.map((n) => ({ ...n, layer: layer.id, parent: n.parent !== null && inside.has(n.parent) ? n.parent : null })),
    edges: fragment.edges.map((e) => ({ ...e, layer: layer.id })),
    groups: fragment.groups,
    assets: fragment.assets,
  };
}

export interface InsertOptions {
  dx?: number;
  dy?: number;
  /** Put every node and edge on this layer (default: the active layer passed by the caller). */
  layer: Id;
  label?: string;
}

/**
 * Inserts a fragment with fresh ids. References inside the fragment (parents, groups, connector ends) are
 * remapped; references to things outside the fragment are dropped. Returns the new node ids.
 */
export function insertFragment(store: DocStore, fragment: Fragment, opts: InsertOptions, options?: TransactOptions): Id[] {
  const layer = store.layerById(opts.layer);
  if (!layer) throw new CommandError(`layer ${opts.layer} does not exist`);
  if (layer.locked) throw new CommandError(`layer "${layer.name}" is locked`);
  const dx = opts.dx ?? 0;
  const dy = opts.dy ?? 0;
  const nodeMap = new Map<Id, Id>();
  const groupMap = new Map<Id, Id>();
  for (const n of fragment.nodes) nodeMap.set(n.id, newId("n"));
  for (const g of fragment.groups) groupMap.set(g.id, newId("g"));
  const ids: Id[] = [];
  store.transact(opts.label ?? "Paste", (tx) => {
    for (const a of fragment.assets) if (!store.assets.has(a.id)) tx.putAsset(a);
    const groupCounts = new Map<Id, number>();
    for (const n of fragment.nodes) if (n.group && groupMap.has(n.group)) groupCounts.set(n.group, (groupCounts.get(n.group) ?? 0) + 1);
    for (const g of fragment.groups) if ((groupCounts.get(g.id) ?? 0) >= 2) tx.putGroup({ id: groupMap.get(g.id)!, name: g.name });
    let z = nextZ(store, opts.layer);
    const ordered = [...fragment.nodes].sort((a, b) => a.z - b.z);
    for (const n of ordered) {
      const id = nodeMap.get(n.id)!;
      const group = n.group && (groupCounts.get(n.group) ?? 0) >= 2 ? groupMap.get(n.group)! : null;
      tx.putNode({ ...n, id, layer: opts.layer, x: n.x + dx, y: n.y + dy, z: z++, parent: null, group });
      ids.push(id);
    }
    for (const n of fragment.nodes) {
      if (n.parent && nodeMap.has(n.parent)) tx.patchNode(nodeMap.get(n.id)!, { parent: nodeMap.get(n.parent)! });
    }
    let ez = nextEdgeZ(store, opts.layer);
    for (const e of fragment.edges) {
      const from = nodeMap.get(e.from.node);
      const to = nodeMap.get(e.to.node);
      if (!from || !to) continue;
      tx.putEdge({ ...e, id: newId("e"), layer: opts.layer, z: ez++, from: { ...e.from, node: from }, to: { ...e.to, node: to } });
    }
  }, options);
  return ids;
}

export function duplicate(store: DocStore, ids: Iterable<Id>, layer: Id, offset = 16, options?: TransactOptions): Id[] {
  const fragment = extractFragment(store, ids);
  if (fragment.nodes.length === 0) return [];
  return insertFragment(store, fragment, { dx: offset, dy: offset, layer, label: "Duplicate" }, options);
}
