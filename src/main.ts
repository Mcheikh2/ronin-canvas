// Entry point of the app page.

import "./styles/app.css";
import { EXAMPLES } from "./examples.ts";
import { createRegistry } from "./plugins.ts";
import { loadFonts } from "./render/fonts.ts";
import { createMeasurer } from "./render/measurer.ts";
import { App } from "./ui/app.ts";
import { canRunMermaidWorker, startMermaidWorker } from "./ui/start-mermaid-worker.ts";

export const VERSION = "0.1.2";

async function main(): Promise<void> {
  const root = document.getElementById("app");
  if (!root) throw new Error("missing #app");
  const t0 = performance.now();
  await loadFonts();
  const types = createRegistry();
  const mermaidWorker = canRunMermaidWorker() ? startMermaidWorker : null;
  const app = new App(root, { types, measurer: createMeasurer(), autosave: true, examples: EXAMPLES, mermaidWorker });
  await app.start();
  const ready = performance.now() - t0;
  // An automation handle for tests and scripts (read the state, open examples). Documents never reach it.
  Object.assign(window, { roninCanvas: { version: VERSION, app, readyMs: ready } });
  document.documentElement.dataset["ready"] = "true";
  const hash = new URLSearchParams(location.hash.slice(1));
  const example = hash.get("example");
  if (example) await app.openExample(example);
}

main().catch((err: unknown) => {
  const root = document.getElementById("app");
  const msg = document.createElement("pre");
  msg.className = "fatal";
  msg.textContent = `Ronin Canvas could not start: ${err instanceof Error ? err.message : String(err)}`;
  root?.replaceChildren(msg);
  console.error(err);
});
