// Starts the Mermaid worker (src/workers/mermaid.worker.ts). Vite bundles the worker into this module as
// text (`?worker&inline`) and starts it from a blob: URL. That works in the single-file build, which has no
// other files to load a worker from, and a blob: worker inherits the page's Content Security Policy, so
// `connect-src 'none'` holds inside it too. The policy allows workers from blob: URLs only (vite.config.ts).

import MermaidWorker from "../workers/mermaid.worker.ts?worker&inline";
import type { WorkerLike } from "./mermaid-jobs.ts";

/** True when this browser can run the worker: Worker and OffscreenCanvas (the worker checks its fonts). */
export function canRunMermaidWorker(): boolean {
  return typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" && typeof Blob !== "undefined";
}

export function startMermaidWorker(): WorkerLike {
  return new MermaidWorker({ name: "ronin-canvas-mermaid" }) as unknown as WorkerLike;
}
