// DocStore holds one document and applies every edit as a transaction. A transaction records the state of
// each entity it touches before the first change and after the last, so undo and redo are exact and cheap
// (they swap object references). Listeners receive the change set to update indexes and redraw regions.

import type { Asset, CanvasEdge, CanvasNode, DocMeta, Group, Id, Layer } from "./types.ts";

export type ChangeSource = "edit" | "undo" | "redo" | "load";

export interface EntityChange<T> {
  before: T | undefined;
  after: T | undefined;
}

export interface ChangeSet {
  nodes: Map<Id, EntityChange<CanvasNode>>;
  edges: Map<Id, EntityChange<CanvasEdge>>;
  groups: Map<Id, EntityChange<Group>>;
  assets: Map<Id, EntityChange<Asset>>;
  layers: EntityChange<readonly Layer[]> | null;
  meta: EntityChange<DocMeta> | null;
}

export interface DocSnapshot {
  meta: DocMeta;
  layers: readonly Layer[];
  nodes: Iterable<CanvasNode>;
  edges: Iterable<CanvasEdge>;
  groups: Iterable<Group>;
  assets: Iterable<Asset>;
}

export interface HistoryEntry {
  label: string;
  changes: ChangeSet;
  mergeKey: string | null;
  time: number;
  selectionBefore: readonly Id[];
  selectionAfter: readonly Id[];
}

export interface TransactOptions {
  /** Consecutive transactions with the same key within MERGE_WINDOW_MS become one undo step. */
  mergeKey?: string;
  selectionBefore?: readonly Id[];
  selectionAfter?: readonly Id[];
  /** Apply without recording an undo step (used for derived data such as plugin refreshes). */
  record?: boolean;
}

export type ChangeListener = (changes: ChangeSet, source: ChangeSource) => void;

export const MERGE_WINDOW_MS = 1000;
export const HISTORY_LIMIT = 300;

export function emptyChangeSet(): ChangeSet {
  return { nodes: new Map(), edges: new Map(), groups: new Map(), assets: new Map(), layers: null, meta: null };
}

export function changeSetIsEmpty(cs: ChangeSet): boolean {
  return cs.nodes.size === 0 && cs.edges.size === 0 && cs.groups.size === 0 && cs.assets.size === 0 && !cs.layers && !cs.meta;
}

export class StoreError extends Error {}

export class Transaction {
  readonly changes: ChangeSet = emptyChangeSet();
  private readonly store: DocStore;

  constructor(store: DocStore) {
    this.store = store;
  }

  get doc(): DocStore {
    return this.store;
  }

  node(id: Id): CanvasNode | undefined {
    return this.store.nodes.get(id);
  }

  edge(id: Id): CanvasEdge | undefined {
    return this.store.edges.get(id);
  }

  putNode(node: CanvasNode): CanvasNode {
    if (!this.store.layerById(node.layer)) throw new StoreError(`layer ${node.layer} does not exist`);
    if (node.parent !== null && node.parent === node.id) throw new StoreError("a node cannot be its own parent");
    if (!(node.w > 0 && node.h > 0) || !Number.isFinite(node.x) || !Number.isFinite(node.y)) {
      throw new StoreError(`node ${node.id} has an invalid rectangle`);
    }
    const c = this.changes.nodes.get(node.id);
    if (!c) this.changes.nodes.set(node.id, { before: this.store.nodes.get(node.id), after: undefined });
    this.store.applyNode(node.id, node);
    return node;
  }

  patchNode(id: Id, patch: Partial<Omit<CanvasNode, "id">>): CanvasNode {
    const current = this.store.nodes.get(id);
    if (!current) throw new StoreError(`node ${id} does not exist`);
    return this.putNode({ ...current, ...patch, id });
  }

  removeNode(id: Id): void {
    if (!this.store.nodes.has(id)) return;
    if (!this.changes.nodes.has(id)) this.changes.nodes.set(id, { before: this.store.nodes.get(id), after: undefined });
    this.store.applyNode(id, undefined);
  }

  putEdge(edge: CanvasEdge): CanvasEdge {
    if (!this.store.nodes.has(edge.from.node) || !this.store.nodes.has(edge.to.node)) {
      throw new StoreError(`edge ${edge.id} connects a node that does not exist`);
    }
    if (!this.store.layerById(edge.layer)) throw new StoreError(`layer ${edge.layer} does not exist`);
    if (!this.changes.edges.has(edge.id)) this.changes.edges.set(edge.id, { before: this.store.edges.get(edge.id), after: undefined });
    this.store.applyEdge(edge.id, edge);
    return edge;
  }

  patchEdge(id: Id, patch: Partial<Omit<CanvasEdge, "id">>): CanvasEdge {
    const current = this.store.edges.get(id);
    if (!current) throw new StoreError(`edge ${id} does not exist`);
    return this.putEdge({ ...current, ...patch, id });
  }

  removeEdge(id: Id): void {
    if (!this.store.edges.has(id)) return;
    if (!this.changes.edges.has(id)) this.changes.edges.set(id, { before: this.store.edges.get(id), after: undefined });
    this.store.applyEdge(id, undefined);
  }

  putGroup(group: Group): void {
    if (!this.changes.groups.has(group.id)) this.changes.groups.set(group.id, { before: this.store.groups.get(group.id), after: undefined });
    this.store.applyGroup(group.id, group);
  }

  removeGroup(id: Id): void {
    if (!this.store.groups.has(id)) return;
    if (!this.changes.groups.has(id)) this.changes.groups.set(id, { before: this.store.groups.get(id), after: undefined });
    this.store.applyGroup(id, undefined);
  }

  putAsset(asset: Asset): void {
    if (!this.changes.assets.has(asset.id)) this.changes.assets.set(asset.id, { before: this.store.assets.get(asset.id), after: undefined });
    this.store.applyAsset(asset.id, asset);
  }

  removeAsset(id: Id): void {
    if (!this.store.assets.has(id)) return;
    if (!this.changes.assets.has(id)) this.changes.assets.set(id, { before: this.store.assets.get(id), after: undefined });
    this.store.applyAsset(id, undefined);
  }

  setLayers(layers: readonly Layer[]): void {
    if (layers.length === 0) throw new StoreError("a document needs at least one layer");
    const ids = new Set(layers.map((l) => l.id));
    if (ids.size !== layers.length) throw new StoreError("layer ids must be unique");
    if (!this.changes.layers) this.changes.layers = { before: this.store.layers, after: undefined };
    this.store.applyLayers(layers);
  }

  setMeta(patch: Partial<DocMeta>): void {
    if (!this.changes.meta) this.changes.meta = { before: this.store.meta, after: undefined };
    this.store.applyMeta({ ...this.store.meta, ...patch });
  }

  /** Fills in the "after" side and drops entities that ended where they started. */
  finish(): ChangeSet {
    const cs = this.changes;
    for (const [id, c] of cs.nodes) {
      c.after = this.store.nodes.get(id);
      if (c.after === c.before) cs.nodes.delete(id);
    }
    for (const [id, c] of cs.edges) {
      c.after = this.store.edges.get(id);
      if (c.after === c.before) cs.edges.delete(id);
    }
    for (const [id, c] of cs.groups) {
      c.after = this.store.groups.get(id);
      if (c.after === c.before) cs.groups.delete(id);
    }
    for (const [id, c] of cs.assets) {
      c.after = this.store.assets.get(id);
      if (c.after === c.before) cs.assets.delete(id);
    }
    if (cs.layers) {
      cs.layers.after = this.store.layers;
      if (cs.layers.after === cs.layers.before) cs.layers = null;
    }
    if (cs.meta) {
      cs.meta.after = this.store.meta;
      if (cs.meta.after === cs.meta.before) cs.meta = null;
    }
    return cs;
  }
}

export class DocStore {
  meta: DocMeta;
  layers: readonly Layer[];
  readonly nodes = new Map<Id, CanvasNode>();
  readonly edges = new Map<Id, CanvasEdge>();
  readonly groups = new Map<Id, Group>();
  readonly assets = new Map<Id, Asset>();

  private readonly edgesOfNode = new Map<Id, Set<Id>>();
  private readonly childrenOfNode = new Map<Id, Set<Id>>();
  private readonly membersOfGroup = new Map<Id, Set<Id>>();
  /** Highest z seen per layer (never lowered, so new items always land on top). */
  private readonly maxNodeZ = new Map<Id, number>();
  private readonly maxEdgeZ = new Map<Id, number>();
  private readonly listeners = new Set<ChangeListener>();
  private readonly undoStack: HistoryEntry[] = [];
  private readonly redoStack: HistoryEntry[] = [];
  private active: Transaction | null = null;
  /** Increases on every applied change; caches compare it to know when to rebuild. */
  revision = 0;

  constructor(snapshot: DocSnapshot) {
    this.meta = snapshot.meta;
    this.layers = snapshot.layers;
    this.loadEntities(snapshot);
  }

  // ---- reading -------------------------------------------------------------------------------------

  layerById(id: Id): Layer | undefined {
    return this.layers.find((l) => l.id === id);
  }

  layerIndex(id: Id): number {
    return this.layers.findIndex((l) => l.id === id);
  }

  /** A z value above every node (or edge) of the layer. */
  topZ(layer: Id, kind: "node" | "edge" = "node"): number {
    return ((kind === "node" ? this.maxNodeZ : this.maxEdgeZ).get(layer) ?? 0) + 1;
  }

  edgesOf(nodeId: Id): ReadonlySet<Id> {
    return this.edgesOfNode.get(nodeId) ?? EMPTY_SET;
  }

  childrenOf(nodeId: Id): ReadonlySet<Id> {
    return this.childrenOfNode.get(nodeId) ?? EMPTY_SET;
  }

  membersOf(groupId: Id): ReadonlySet<Id> {
    return this.membersOfGroup.get(groupId) ?? EMPTY_SET;
  }

  /** All descendants of a frame (children, their children, ...). */
  descendantsOf(nodeId: Id): Id[] {
    const out: Id[] = [];
    const stack = [nodeId];
    const seen = new Set<Id>([nodeId]);
    while (stack.length) {
      const id = stack.pop()!;
      for (const child of this.childrenOf(id)) {
        if (seen.has(child)) continue;
        seen.add(child);
        out.push(child);
        stack.push(child);
      }
    }
    return out;
  }

  isNodeEditable(node: CanvasNode): boolean {
    const layer = this.layerById(node.layer);
    return !!layer && layer.visible && !layer.locked;
  }

  isEdgeEditable(edge: CanvasEdge): boolean {
    const layer = this.layerById(edge.layer);
    return !!layer && layer.visible && !layer.locked;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoLabel(): string | null {
    return this.undoStack[this.undoStack.length - 1]?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.redoStack[this.redoStack.length - 1]?.label ?? null;
  }

  get historySize(): { undo: number; redo: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length };
  }

  snapshot(): DocSnapshot {
    return {
      meta: this.meta,
      layers: this.layers,
      nodes: [...this.nodes.values()],
      edges: [...this.edges.values()],
      groups: [...this.groups.values()],
      assets: [...this.assets.values()],
    };
  }

  // ---- events --------------------------------------------------------------------------------------

  subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(cs: ChangeSet, source: ChangeSource): void {
    for (const l of this.listeners) l(cs, source);
  }

  // ---- writing -------------------------------------------------------------------------------------

  /**
   * Runs `fn` as one transaction. If it throws, every change it made is rolled back and the error is
   * rethrown, so a failed command never leaves a half-applied document.
   */
  transact<T>(label: string, fn: (tx: Transaction) => T, options: TransactOptions = {}): T {
    if (this.active) return fn(this.active);
    const tx = new Transaction(this);
    this.active = tx;
    let result: T;
    try {
      result = fn(tx);
    } catch (err) {
      this.active = null;
      this.rollback(tx.changes);
      throw err;
    }
    this.active = null;
    const cs = tx.finish();
    if (changeSetIsEmpty(cs)) return result;
    if (options.record !== false) this.record(label, cs, options);
    this.emit(cs, "edit");
    return result;
  }

  get inTransaction(): boolean {
    return this.active !== null;
  }

  private record(label: string, cs: ChangeSet, options: TransactOptions): void {
    this.redoStack.length = 0;
    const now = Date.now();
    const top = this.undoStack[this.undoStack.length - 1];
    if (options.mergeKey && top && top.mergeKey === options.mergeKey && now - top.time <= MERGE_WINDOW_MS) {
      mergeInto(top.changes, cs);
      top.time = now;
      top.selectionAfter = options.selectionAfter ?? top.selectionAfter;
      return;
    }
    this.undoStack.push({
      label,
      changes: cs,
      mergeKey: options.mergeKey ?? null,
      time: now,
      selectionBefore: options.selectionBefore ?? [],
      selectionAfter: options.selectionAfter ?? options.selectionBefore ?? [],
    });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
  }

  /** Stops the next transaction from merging into the last undo step. */
  breakMerge(): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (top) top.mergeKey = null;
  }

  undo(): HistoryEntry | null {
    if (this.active) throw new StoreError("cannot undo inside a transaction");
    const entry = this.undoStack.pop();
    if (!entry) return null;
    const applied = this.applyChangeSet(entry.changes, "before");
    this.redoStack.push(entry);
    this.emit(applied, "undo");
    return entry;
  }

  redo(): HistoryEntry | null {
    if (this.active) throw new StoreError("cannot redo inside a transaction");
    const entry = this.redoStack.pop();
    if (!entry) return null;
    const applied = this.applyChangeSet(entry.changes, "after");
    this.undoStack.push(entry);
    this.emit(applied, "redo");
    return entry;
  }

  /** Replaces the whole document (file load, autosave restore). Clears the history. */
  replaceAll(snapshot: DocSnapshot): void {
    if (this.active) throw new StoreError("cannot load inside a transaction");
    const before = emptyChangeSet();
    for (const [id, n] of this.nodes) before.nodes.set(id, { before: n, after: undefined });
    for (const [id, e] of this.edges) before.edges.set(id, { before: e, after: undefined });
    this.nodes.clear();
    this.edges.clear();
    this.groups.clear();
    this.assets.clear();
    this.edgesOfNode.clear();
    this.childrenOfNode.clear();
    this.membersOfGroup.clear();
    this.maxNodeZ.clear();
    this.maxEdgeZ.clear();
    this.meta = snapshot.meta;
    this.layers = snapshot.layers;
    this.loadEntities(snapshot);
    for (const [id, n] of this.nodes) {
      const c = before.nodes.get(id);
      if (c) c.after = n;
      else before.nodes.set(id, { before: undefined, after: n });
    }
    for (const [id, e] of this.edges) {
      const c = before.edges.get(id);
      if (c) c.after = e;
      else before.edges.set(id, { before: undefined, after: e });
    }
    before.layers = { before: undefined, after: this.layers };
    before.meta = { before: undefined, after: this.meta };
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.revision++;
    this.emit(before, "load");
  }

  private loadEntities(snapshot: DocSnapshot): void {
    for (const a of snapshot.assets) this.assets.set(a.id, a);
    for (const g of snapshot.groups) this.groups.set(g.id, g);
    for (const n of snapshot.nodes) this.applyNode(n.id, n);
    for (const e of snapshot.edges) this.applyEdge(e.id, e);
  }

  private applyChangeSet(cs: ChangeSet, side: "before" | "after"): ChangeSet {
    const out = emptyChangeSet();
    const other = side === "before" ? "after" : "before";
    // Layers first so restored nodes find their layer; edges are removed before nodes and added after them.
    if (cs.layers) {
      this.applyLayers(cs.layers[side] ?? this.layers);
      out.layers = { before: cs.layers[other], after: cs.layers[side] };
    }
    if (cs.meta) {
      this.applyMeta(cs.meta[side] ?? this.meta);
      out.meta = { before: cs.meta[other], after: cs.meta[side] };
    }
    for (const [id, c] of cs.assets) {
      this.applyAsset(id, c[side]);
      out.assets.set(id, { before: c[other], after: c[side] });
    }
    for (const [id, c] of cs.groups) {
      this.applyGroup(id, c[side]);
      out.groups.set(id, { before: c[other], after: c[side] });
    }
    for (const [id, c] of cs.edges) {
      if (c[side] === undefined) {
        this.applyEdge(id, undefined);
        out.edges.set(id, { before: c[other], after: undefined });
      }
    }
    for (const [id, c] of cs.nodes) {
      this.applyNode(id, c[side]);
      out.nodes.set(id, { before: c[other], after: c[side] });
    }
    for (const [id, c] of cs.edges) {
      if (c[side] !== undefined) {
        this.applyEdge(id, c[side]);
        out.edges.set(id, { before: c[other], after: c[side] });
      }
    }
    return out;
  }

  private rollback(cs: ChangeSet): void {
    // A transaction's "after" values are not filled in yet; restoring "before" undoes it.
    if (cs.layers?.before) this.applyLayers(cs.layers.before);
    if (cs.meta?.before) this.applyMeta(cs.meta.before);
    for (const id of cs.edges.keys()) this.applyEdge(id, undefined);
    for (const [id, c] of cs.nodes) this.applyNode(id, c.before);
    for (const [id, c] of cs.edges) if (c.before) this.applyEdge(id, c.before);
    for (const [id, c] of cs.groups) this.applyGroup(id, c.before);
    for (const [id, c] of cs.assets) this.applyAsset(id, c.before);
  }

  // ---- raw application (keeps the secondary indexes in step) -----------------------------------------

  applyNode(id: Id, node: CanvasNode | undefined): void {
    const old = this.nodes.get(id);
    if (old) {
      if (old.parent) this.childrenOfNode.get(old.parent)?.delete(id);
      if (old.group) this.membersOfGroup.get(old.group)?.delete(id);
    }
    if (node) {
      this.nodes.set(id, node);
      if (node.z > (this.maxNodeZ.get(node.layer) ?? -Infinity)) this.maxNodeZ.set(node.layer, node.z);
      if (node.parent) addTo(this.childrenOfNode, node.parent, id);
      if (node.group) addTo(this.membersOfGroup, node.group, id);
    } else {
      this.nodes.delete(id);
    }
    this.revision++;
  }

  applyEdge(id: Id, edge: CanvasEdge | undefined): void {
    const old = this.edges.get(id);
    if (old) {
      this.edgesOfNode.get(old.from.node)?.delete(id);
      this.edgesOfNode.get(old.to.node)?.delete(id);
    }
    if (edge) {
      this.edges.set(id, edge);
      if (edge.z > (this.maxEdgeZ.get(edge.layer) ?? -Infinity)) this.maxEdgeZ.set(edge.layer, edge.z);
      addTo(this.edgesOfNode, edge.from.node, id);
      addTo(this.edgesOfNode, edge.to.node, id);
    } else {
      this.edges.delete(id);
    }
    this.revision++;
  }

  applyGroup(id: Id, group: Group | undefined): void {
    if (group) this.groups.set(id, group);
    else this.groups.delete(id);
    this.revision++;
  }

  applyAsset(id: Id, asset: Asset | undefined): void {
    if (asset) this.assets.set(id, asset);
    else this.assets.delete(id);
    this.revision++;
  }

  applyLayers(layers: readonly Layer[]): void {
    this.layers = layers;
    this.revision++;
  }

  applyMeta(meta: DocMeta): void {
    this.meta = meta;
    this.revision++;
  }
}

const EMPTY_SET: ReadonlySet<Id> = new Set();

function addTo(map: Map<Id, Set<Id>>, key: Id, value: Id): void {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(value);
}

function mergeInto(target: ChangeSet, next: ChangeSet): void {
  const mergeMap = <T>(a: Map<Id, EntityChange<T>>, b: Map<Id, EntityChange<T>>): void => {
    for (const [id, c] of b) {
      const prev = a.get(id);
      if (prev) prev.after = c.after;
      else a.set(id, { before: c.before, after: c.after });
    }
  };
  mergeMap(target.nodes, next.nodes);
  mergeMap(target.edges, next.edges);
  mergeMap(target.groups, next.groups);
  mergeMap(target.assets, next.assets);
  if (next.layers) target.layers = target.layers ? { before: target.layers.before, after: next.layers.after } : next.layers;
  if (next.meta) target.meta = target.meta ? { before: target.meta.before, after: next.meta.after } : next.meta;
}
