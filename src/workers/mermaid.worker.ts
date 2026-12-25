// The Mermaid worker: parses and lays out Mermaid source away from the page's main thread, so the drawer's
// check and Insert never freeze the page (dagre needs seconds for the largest charts). The page starts it
// through src/ui/start-mermaid-worker.ts and drives it with MermaidJobs (src/ui/mermaid-jobs.ts).
//
// Text is measured with an OffscreenCanvas and the font files the page itself loaded (sent in the "fonts"
// message), so boxes come out the same size as on the main thread; tests/e2e compares the two. Without
// OffscreenCanvas or fonts in workers the worker answers "unavailable", and the page imports on its main
// thread as before.

import { runImportJob, type FontFaceData, type FromWorker, type ToWorker } from "../core/mermaid/protocol.ts";
import type { Measurer } from "../core/text/measure.ts";
import { createMeasurer } from "../render/measurer.ts";

interface WorkerScope {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker): void;
  fonts?: FontFaceSet;
}

const scope = self as unknown as WorkerScope;
let measurer: Promise<Measurer | string> = Promise.resolve("the page sent no fonts");

/** Loads the page's fonts into this worker and returns a measurer, or why none can be made. */
async function prepare(faces: FontFaceData[]): Promise<Measurer | string> {
  if (typeof OffscreenCanvas === "undefined") return "this browser has no OffscreenCanvas in workers";
  const fonts = scope.fonts;
  if (typeof FontFace === "undefined" || !fonts) return "this browser cannot load fonts in workers";
  try {
    const loaded = faces.map((f) => new FontFace(f.family, f.data, { weight: f.weight, style: f.style }));
    for (const face of loaded) fonts.add(face);
    await Promise.all(loaded.map((face) => face.load()));
    return createMeasurer();
  } catch (err) {
    return `the worker could not load the fonts (${err instanceof Error ? err.message : String(err)})`;
  }
}

// Messages arrive in order: "fonts" first, then one "import" at a time (MermaidJobs stops this worker
// instead of sending a second job while one runs).
scope.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "fonts") {
    measurer = prepare(msg.faces);
  } else if (msg.type === "import") {
    void measurer.then((m) => scope.postMessage(typeof m === "string" ? { type: "unavailable", id: msg.id, reason: m } : runImportJob(msg.id, msg.source, m)));
  }
};
