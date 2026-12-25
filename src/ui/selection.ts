// The selection: node and connector ids, in the order they were picked (so "connect the two selected
// nodes" knows which comes first). It is not part of the document, but undo steps remember it.

import type { Id } from "../core/types.ts";

export class Selection {
  private nodeIds: Id[] = [];
  private edgeIds: Id[] = [];
  private listeners = new Set<() => void>();

  get nodes(): readonly Id[] {
    return this.nodeIds;
  }

  get edges(): readonly Id[] {
    return this.edgeIds;
  }

  get size(): number {
    return this.nodeIds.length + this.edgeIds.length;
  }

  get isEmpty(): boolean {
    return this.size === 0;
  }

  has(id: Id): boolean {
    return this.nodeIds.includes(id) || this.edgeIds.includes(id);
  }

  hasNode(id: Id): boolean {
    return this.nodeIds.includes(id);
  }

  /** All ids (nodes first), as stored in undo steps. */
  all(): Id[] {
    return [...this.nodeIds, ...this.edgeIds];
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  set(nodes: Iterable<Id>, edges: Iterable<Id> = []): void {
    const n = [...new Set(nodes)];
    const e = [...new Set(edges)];
    if (n.length === this.nodeIds.length && e.length === this.edgeIds.length && n.every((id, i) => this.nodeIds[i] === id) && e.every((id, i) => this.edgeIds[i] === id)) return;
    this.nodeIds = n;
    this.edgeIds = e;
    this.emit();
  }

  /** Restores a selection saved as one list, keeping only ids that still exist. */
  restore(ids: readonly Id[], isNode: (id: Id) => boolean, isEdge: (id: Id) => boolean): void {
    this.set(ids.filter(isNode), ids.filter(isEdge));
  }

  add(nodes: Iterable<Id>, edges: Iterable<Id> = []): void {
    this.set([...this.nodeIds, ...nodes], [...this.edgeIds, ...edges]);
  }

  toggle(nodes: readonly Id[], edges: readonly Id[] = []): void {
    const allIn = nodes.every((id) => this.nodeIds.includes(id)) && edges.every((id) => this.edgeIds.includes(id));
    if (allIn) this.set(this.nodeIds.filter((id) => !nodes.includes(id)), this.edgeIds.filter((id) => !edges.includes(id)));
    else this.add(nodes, edges);
  }

  clear(): void {
    this.set([], []);
  }

  /** Drops ids that no longer exist. */
  prune(isNode: (id: Id) => boolean, isEdge: (id: Id) => boolean): void {
    const n = this.nodeIds.filter(isNode);
    const e = this.edgeIds.filter(isEdge);
    if (n.length !== this.nodeIds.length || e.length !== this.edgeIds.length) this.set(n, e);
  }
}
