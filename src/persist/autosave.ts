// Autosave to IndexedDB. Two records: `current` (written 800 ms after the last change) and `previous` (the
// drawing that was open before the last New / Open / example, so replacing a drawing never loses one).
// A third, `damaged`, keeps the last `current` record that could not be opened at start-up, so the next
// autosave does not destroy it. A Web Lock keeps two tabs from overwriting each other's autosave.

const DB_NAME = "ronin-canvas";
const STORE = "drawings";
const DB_VERSION = 1;

export interface SavedDrawing {
  json: string;
  savedAt: string;
  title: string;
}

export type AutosaveState = "idle" | "pending" | "saving" | "saved" | "failed" | "off";

export type RecordKey = "current" | "previous" | "damaged";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction was aborted"));
  });
}

export class Autosave {
  private db: IDBDatabase | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pendingJson: (() => { json: string; title: string }) | null = null;
  private releaseLock: (() => void) | null = null;
  state: AutosaveState = "idle";
  lastSavedAt: Date | null = null;
  lastError: string | null = null;
  /** True when another tab holds the autosave; this tab then does not write. */
  readOnly = false;
  onState: (state: AutosaveState) => void = () => {};
  delayMs = 800;

  async open(): Promise<void> {
    if (typeof indexedDB === "undefined") throw new Error("this browser has no IndexedDB");
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
    };
    this.db = await req(r);
    this.db.onversionchange = () => this.db?.close();
    await this.takeLock();
  }

  private async takeLock(): Promise<void> {
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    if (!locks) return;
    await new Promise<void>((resolve) => {
      void locks
        .request("ronin-canvas-autosave", { ifAvailable: true }, (lock) => {
          if (!lock) {
            this.readOnly = true;
            this.setState("off");
            resolve();
            return undefined;
          }
          resolve();
          // Hold the lock for the life of the page.
          return new Promise<void>((release) => (this.releaseLock = release));
        })
        .catch(() => resolve());
    });
  }

  private setState(s: AutosaveState): void {
    this.state = s;
    this.onState(s);
  }

  /**
   * Stops this tab from writing for the rest of its life, for example because the stored drawing was written
   * by a newer build: it cannot be read here, but it is not damaged and must not be overwritten.
   */
  suspend(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pendingJson = null;
    this.readOnly = true;
    this.setState("off");
  }

  async read(key: RecordKey): Promise<SavedDrawing | null> {
    if (!this.db) return null;
    const tx = this.db.transaction(STORE, "readonly");
    const v = (await req(tx.objectStore(STORE).get(key))) as SavedDrawing | undefined;
    return v && typeof v.json === "string" ? v : null;
  }

  /** Schedules a save; `get` is called when the save runs, so rapid edits serialize once. */
  schedule(get: () => { json: string; title: string }): void {
    if (this.readOnly || !this.db) return;
    this.pendingJson = get;
    if (this.timer) clearTimeout(this.timer);
    this.setState("pending");
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  /** Writes the pending save now (also on page hide). */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const get = this.pendingJson;
    this.pendingJson = null;
    if (!get || !this.db || this.readOnly) return;
    this.setState("saving");
    try {
      const { json, title } = get();
      const tx = this.db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ json, title, savedAt: new Date().toISOString() } satisfies SavedDrawing, "current");
      await txDone(tx);
      this.lastSavedAt = new Date();
      this.lastError = null;
      this.setState("saved");
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.setState("failed");
    }
  }

  /**
   * When the `current` record could not be opened at start-up (and was not written by a newer build, which
   * suspends the autosave instead): copies it to `damaged`, replacing an older one, before anything is
   * autosaved over it. Returns whether a record was kept.
   */
  async keepDamaged(): Promise<boolean> {
    if (!this.db || this.readOnly) return false;
    const tx = this.db.transaction(STORE, "readwrite");
    const st = tx.objectStore(STORE);
    const cur = await req(st.get("current"));
    if (cur !== undefined) st.put(cur, "damaged");
    await txDone(tx);
    return cur !== undefined;
  }

  /** Before another drawing replaces the open one: keep the current record as `previous`. */
  async archiveCurrent(): Promise<void> {
    if (!this.db || this.readOnly) return;
    await this.flush();
    const tx = this.db.transaction(STORE, "readwrite");
    const st = tx.objectStore(STORE);
    const cur = (await req(st.get("current"))) as SavedDrawing | undefined;
    if (cur) st.put(cur, "previous");
    await txDone(tx);
  }

  /** Swaps `current` and `previous`; returns the drawing to open, or null when there is none. */
  async swapPrevious(): Promise<SavedDrawing | null> {
    if (!this.db || this.readOnly) return null;
    await this.flush();
    const tx = this.db.transaction(STORE, "readwrite");
    const st = tx.objectStore(STORE);
    const cur = (await req(st.get("current"))) as SavedDrawing | undefined;
    const prev = (await req(st.get("previous"))) as SavedDrawing | undefined;
    if (!prev) {
      await txDone(tx);
      return null;
    }
    st.put(prev, "current");
    if (cur) st.put(cur, "previous");
    await txDone(tx);
    return prev;
  }

  close(): void {
    this.releaseLock?.();
    this.db?.close();
  }
}
