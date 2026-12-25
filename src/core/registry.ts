// Node types. A type names its data shape (defaults and a validator that runs on every loaded file), how its
// text is edited, and whether connectors route around it. Drawing lives in the renderer's half of a
// definition (render/node-types.ts); plugins supply both halves through the same interface.

import type { CanvasNode, NodeData } from "./types.ts";

export class DataError extends Error {}

export type TextMode = "label" | "markdown" | "code" | "none";

export interface NodeTypeSpec {
  /** Unique name: lower case letters, digits, dots and dashes, e.g. "box" or "example.service-status". */
  readonly type: string;
  /** Human name shown in menus and to screen readers. */
  readonly label: string;
  readonly defaultSize: { readonly w: number; readonly h: number };
  readonly minSize?: { readonly w: number; readonly h: number };
  readonly defaultText?: string;
  defaultData(): NodeData;
  /** Checks data from a file or the clipboard (untrusted). Returns clean data or throws DataError. */
  validateData(raw: unknown): NodeData;
  readonly textMode: TextMode;
  /** Connectors route around nodes of this type. */
  readonly obstacle: boolean;
  /** A one-line description for the live region and the outline. */
  describe?(node: CanvasNode): string;
}

export const TYPE_NAME = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/;

export class NodeTypeRegistry<T extends NodeTypeSpec = NodeTypeSpec> {
  private readonly types = new Map<string, T>();

  register(def: T): void {
    if (!TYPE_NAME.test(def.type) || def.type.length > 64) throw new Error(`invalid node type name "${def.type}"`);
    if (this.types.has(def.type)) throw new Error(`node type "${def.type}" is already registered`);
    if (!(def.defaultSize.w > 0 && def.defaultSize.h > 0)) throw new Error(`node type "${def.type}" needs a positive default size`);
    // The defaults must pass the type's own validator.
    def.validateData(def.defaultData());
    this.types.set(def.type, def);
  }

  get(type: string): T | undefined {
    return this.types.get(type);
  }

  has(type: string): boolean {
    return this.types.has(type);
  }

  list(): T[] {
    return [...this.types.values()];
  }
}

// ---- validation helpers for data validators ---------------------------------------------------------

export function asRecord(raw: unknown, what = "data"): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new DataError(`${what} must be an object`);
  return raw as Record<string, unknown>;
}

export function optString(rec: Record<string, unknown>, key: string, fallback: string, max = 10_000): string {
  const v = rec[key];
  if (v === undefined) return fallback;
  if (typeof v !== "string") throw new DataError(`${key} must be text`);
  if (v.length > max) throw new DataError(`${key} is longer than ${max} characters`);
  return v;
}

export function optEnum<T extends string>(rec: Record<string, unknown>, key: string, allowed: readonly T[], fallback: T): T {
  const v = rec[key];
  if (v === undefined) return fallback;
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) throw new DataError(`${key} must be one of ${allowed.join(", ")}`);
  return v as T;
}

export function optNumber(rec: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  const v = rec[key];
  if (v === undefined) return fallback;
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new DataError(`${key} must be a number from ${min} to ${max}`);
  return v;
}

/**
 * Copies JSON-like data, refusing anything that is not plain JSON and dropping keys that could reach object
 * prototypes. Used for the data of node types that are not installed, so it survives a round trip.
 */
export function cloneJson(raw: unknown, depth = 0, budget = { n: 0 }): unknown {
  if (++budget.n > 50_000) throw new DataError("data is too large");
  if (depth > 16) throw new DataError("data is nested too deeply");
  if (raw === null || typeof raw === "boolean") return raw;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) throw new DataError("data contains a non-finite number");
    return raw;
  }
  if (typeof raw === "string") {
    if (raw.length > 1_000_000) throw new DataError("data contains a string that is too long");
    return raw;
  }
  if (Array.isArray(raw)) return raw.map((v) => cloneJson(v, depth + 1, budget));
  if (typeof raw === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      out[k] = cloneJson(v, depth + 1, budget);
    }
    return out;
  }
  throw new DataError("data contains a value that is not JSON");
}
