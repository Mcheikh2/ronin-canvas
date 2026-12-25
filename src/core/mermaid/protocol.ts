// Messages between the page and the Mermaid worker (src/workers/mermaid.worker.ts), and the job the worker
// runs. Free of DOM and worker globals, so the same code runs in the Node tests.

import type { Measurer } from "../text/measure.ts";
import { isStackOverflow, MermaidError } from "./common.ts";
import { importMermaid, type MermaidImport } from "./index.ts";

/** A bundled font face, sent to the worker so it measures text with the same fonts as the page. */
export interface FontFaceData {
  family: string;
  weight: string;
  style: string;
  data: ArrayBuffer;
}

export type ToWorker = { type: "fonts"; faces: FontFaceData[] } | { type: "import"; id: number; source: string };

/** A failed import as data. A MermaidError keeps its line, column and reason. */
export interface WireError {
  mermaid: boolean;
  line: number;
  column: number;
  reason: string;
}

export type FromWorker =
  | { type: "result"; id: number; ok: true; result: MermaidImport; ms: number }
  | { type: "result"; id: number; ok: false; error: WireError; ms: number }
  /**
   * The layout ran out of stack in the worker (dagre recurses along the chart's longest path, and a
   * worker's stack is smaller than the page's: in Chrome 159 a plain chain of 1,000 nodes overflows in a
   * worker and 2,100 do not on the page). The page runs this job itself, as 0.1.1 did, so the outcome is
   * the same as before: the import, or the same error.
   */
  | { type: "deep"; id: number; ms: number }
  /** The worker cannot measure text as the page does (no OffscreenCanvas or no fonts in workers). */
  | { type: "unavailable"; id: number; reason: string };

export function toWire(err: unknown): WireError {
  if (err instanceof MermaidError) return { mermaid: true, line: err.line, column: err.column, reason: err.reason };
  return { mermaid: false, line: 0, column: 0, reason: err instanceof Error ? err.message : String(err) };
}

export function fromWire(e: WireError): Error {
  return e.mermaid ? new MermaidError(e.line, e.column, e.reason) : new Error(e.reason);
}

/**
 * Imports `source` and answers as the worker does: the import, the error as data, or "deep" when the stack
 * ran out anywhere in the job, also where the layout recovered by laying the chart out flat (the page,
 * with its larger stack, might not have needed to). Never throws.
 */
export function runImportJob(id: number, source: string, m: Measurer, now: () => number = () => performance.now()): FromWorker {
  const t0 = now();
  let deep = false;
  const onEngineError = (err: unknown) => {
    if (isStackOverflow(err)) deep = true;
  };
  try {
    const result = importMermaid(source, m, { onEngineError });
    return deep ? { type: "deep", id, ms: now() - t0 } : { type: "result", id, ok: true, result, ms: now() - t0 };
  } catch (err) {
    if (deep || isStackOverflow(err)) return { type: "deep", id, ms: now() - t0 };
    return { type: "result", id, ok: false, error: toWire(err), ms: now() - t0 };
  }
}
