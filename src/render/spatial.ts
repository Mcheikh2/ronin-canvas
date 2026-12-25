// R-tree (rbush, MIT) indexes of node and connector bounds, kept in step with the document through change
// sets. Viewport culling, hit tests, marquee selection and route invalidation all query these.

import RBush from "rbush";
import type { Bounds, Id } from "../core/types.ts";

export interface IndexItem extends Bounds {
  id: Id;
}

export class SpatialIndex {
  private tree = new RBush<IndexItem>(16);
  private readonly items = new Map<Id, IndexItem>();

  get size(): number {
    return this.items.size;
  }

  clear(): void {
    this.tree.clear();
    this.items.clear();
  }

  /** Bulk-loads (much faster than inserting one by one). Replaces the contents. */
  load(entries: Iterable<IndexItem>): void {
    this.clear();
    const list: IndexItem[] = [];
    for (const e of entries) {
      list.push(e);
      this.items.set(e.id, e);
    }
    this.tree.load(list);
  }

  upsert(id: Id, b: Bounds): void {
    const old = this.items.get(id);
    if (old) {
      if (old.minX === b.minX && old.minY === b.minY && old.maxX === b.maxX && old.maxY === b.maxY) return;
      this.tree.remove(old);
    }
    const item: IndexItem = { id, minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    this.items.set(id, item);
    this.tree.insert(item);
  }

  remove(id: Id): void {
    const old = this.items.get(id);
    if (!old) return;
    this.tree.remove(old);
    this.items.delete(id);
  }

  get(id: Id): IndexItem | undefined {
    return this.items.get(id);
  }

  search(b: Bounds): IndexItem[] {
    return this.tree.search(b);
  }

  collides(b: Bounds): boolean {
    return this.tree.collides(b);
  }

  all(): IterableIterator<IndexItem> {
    return this.items.values();
  }
}
