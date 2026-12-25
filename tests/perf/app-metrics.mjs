// Startup, memory and throughput of the app itself (the renderer has its own benchmark, bench.mjs). Serves
// the production build with `vite preview` on 127.0.0.1:47241 and drives the installed Google Chrome
// (CHROME_PATH, headless) through the end-to-end harness. Each figure is the median of RUNS fresh browser
// contexts (each with its own empty IndexedDB).
//
//   npm run build && node tests/perf/app-metrics.mjs
//
// Results: tests/perf/results/app-latest.json (and a dated copy) plus a Markdown table on stdout.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { BASE, inApp, launch, removeDownloads, root, startPreview } from "../e2e/harness.mjs";

const RUNS = 5;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

/** A generated flowchart: `n` nodes in chains of ten, with cross links, in four subgraphs. */
function bigFlowchart(n) {
  const lines = ["flowchart LR"];
  for (let g = 0; g < 4; g++) {
    lines.push(`  subgraph s${g}[Zone ${g}]`);
    for (let i = g; i < n; i += 4) lines.push(`    n${i}[Service ${i}]`);
    lines.push("  end");
  }
  for (let i = 1; i < n; i++) if (i % 10 !== 0) lines.push(`  n${i - 1} --> n${i}`);
  for (let i = 0; i + 37 < n; i += 9) lines.push(`  n${i} -. calls .-> n${i + 37}`);
  return lines.join("\n");
}

async function open(browser, hash, waitFor) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // Record when the page marks itself ready, in the page's own clock (0 = navigation start).
  await ctx.addInitScript(() => {
    new MutationObserver((_, obs) => {
      if (document.documentElement?.dataset["ready"]) {
        window.__readyAt = performance.now();
        obs.disconnect();
      }
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-ready"] });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + hash);
  await page.waitForSelector("html[data-ready]", { timeout: 30000 });
  if (waitFor) await page.waitForFunction(waitFor, null, { timeout: 60000, polling: 5 });
  // Two animation frames: the first full frame of the drawing has been painted.
  const shownAt = await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now())))));
  const t = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const store = window.roninCanvas.app.store;
    return { dcl: nav.domContentLoadedEventEnd, readyAt: window.__readyAt, readyMs: window.roninCanvas.readyMs, nodes: store.nodes.size, edges: store.edges.size };
  });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("Performance.enable");
  const { metrics } = await cdp.send("Performance.getMetrics");
  const heap = metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? NaN;
  return { ctx, page, errors, shownAt, heapMb: heap / 1048576, ...t };
}

const preview = await startPreview();
const browser = await launch();
const version = await browser.version();
const results = { date: new Date().toISOString(), runs: RUNS, chrome: version, cpu: os.cpus()[0]?.model, cores: os.cpus().length, memGb: Math.round(os.totalmem() / 2 ** 30), platform: `${os.platform()} ${os.release()}`, startup: {}, operations: {} };
const problems = [];

try {
  const scenarios = [
    { name: "empty drawing", hash: "", waitFor: null },
    { name: "Ronin Swarm example", hash: "#example=swarm", waitFor: "window.roninCanvas && window.roninCanvas.app.store.nodes.size > 20" },
    { name: "stress example", hash: "#example=stress", waitFor: "window.roninCanvas && window.roninCanvas.app.store.nodes.size > 10000" },
  ];
  for (const sc of scenarios) {
    const rows = [];
    for (let i = 0; i < RUNS; i++) {
      const o = await open(browser, sc.hash, sc.waitFor);
      rows.push(o);
      problems.push(...o.errors);
      await o.ctx.close();
    }
    results.startup[sc.name] = {
      nodes: rows[0].nodes,
      connectors: rows[0].edges,
      domContentLoadedMs: median(rows.map((r) => r.dcl)),
      readyMs: median(rows.map((r) => r.readyAt)),
      appStartMs: median(rows.map((r) => r.readyMs)),
      firstFrameMs: median(rows.map((r) => r.shownAt)),
      heapMb: median(rows.map((r) => r.heapMb)),
    };
  }

  // Operations, timed inside the page.
  const modules = readFileSync(join(root, "examples", "mermaid", "ronin-canvas-modules.mmd"), "utf8");
  const sequence = readFileSync(join(root, "examples", "mermaid", "autosave-sequence.mmd"), "utf8");
  const big = bigFlowchart(300);
  const ops = {};
  for (let i = 0; i < RUNS; i++) {
    const o = await open(browser, "#example=stress", scenarios[2].waitFor);
    const r = await inApp(o.page, async (app, src) => {
      const time = async (fn) => {
        const t0 = performance.now();
        const v = await fn();
        return { ms: performance.now() - t0, v };
      };
      // Autosave of the 10k drawing: serialise + one IndexedDB write.
      app.setMeta({ revision: "B" });
      const save = await time(() => app.autosave.flush());
      const rec = await app.autosave.read("current");
      const json = rec ? rec.json : "";
      const svg = await time(() => app.exportSvgText({ selectionOnly: false, titleBlock: true, background: "vellum", embedFonts: false }));
      // Open the same file again: parse, validate, keep the open drawing as "previous", replace, fit.
      const reopen = await time(() => app.replaceDocument(json, "bench"));
      const mm = {};
      for (const [k, text] of Object.entries(src)) {
        const t = await time(() => app.parseMermaid(text));
        mm[k] = { ms: t.ms, nodes: t.v.stats.nodes, edges: t.v.stats.edges };
      }
      return { saveMs: save.ms, jsonBytes: json.length, svgMs: svg.ms, svgBytes: svg.v.length, reopenMs: reopen.ms, reopened: reopen.v, mermaid: mm };
    }, { modules, sequence, generated300: big });
    problems.push(...o.errors);
    (ops.list ??= []).push(r);
    await o.ctx.close();
  }
  const L = ops.list;
  results.operations = {
    "autosave of the 10k drawing (serialise + IndexedDB write)": { ms: median(L.map((x) => x.saveMs)), bytes: L[0].jsonBytes },
    "open the 10k drawing's JSON (parse + validate + replace)": { ms: median(L.map((x) => x.reopenMs)), bytes: L[0].jsonBytes, ok: L.every((x) => x.reopened) },
    "SVG export of the 10k drawing (text, no embedded fonts)": { ms: median(L.map((x) => x.svgMs)), bytes: L[0].svgBytes },
    "Mermaid import: examples/mermaid/ronin-canvas-modules.mmd": { ms: median(L.map((x) => x.mermaid.modules.ms)), nodes: L[0].mermaid.modules.nodes, edges: L[0].mermaid.modules.edges },
    "Mermaid import: examples/mermaid/autosave-sequence.mmd": { ms: median(L.map((x) => x.mermaid.sequence.ms)), nodes: L[0].mermaid.sequence.nodes, edges: L[0].mermaid.sequence.edges },
    "Mermaid import: generated flowchart (300 nodes, 4 subgraphs)": { ms: median(L.map((x) => x.mermaid.generated300.ms)), nodes: L[0].mermaid.generated300.nodes, edges: L[0].mermaid.generated300.edges },
  };
} finally {
  await browser.close();
  preview.stop();
  removeDownloads();
}

const dir = join(root, "tests", "perf", "results");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "app-latest.json"), JSON.stringify(results, null, 2) + "\n");
writeFileSync(join(dir, `app-${results.date.slice(0, 10)}.json`), JSON.stringify(results, null, 2) + "\n");

const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "not recorded");
console.log(`\nChrome ${results.chrome}, ${results.cpu} (${results.cores} logical cores), ${results.memGb} GB, ${results.platform}; median of ${RUNS} runs\n`);
console.log("| Startup | DOMContentLoaded | ready | app start | first frame | JS heap after GC |");
console.log("| --- | ---: | ---: | ---: | ---: | ---: |");
for (const [k, v] of Object.entries(results.startup)) console.log(`| ${k} (${v.nodes.toLocaleString("en")} nodes, ${v.connectors.toLocaleString("en")} connectors) | ${f(v.domContentLoadedMs)} ms | ${f(v.readyMs)} ms | ${f(v.appStartMs)} ms | ${f(v.firstFrameMs)} ms | ${f(v.heapMb)} MB |`);
console.log("\n| Operation | time | size |");
console.log("| --- | ---: | --- |");
for (const [k, v] of Object.entries(results.operations)) {
  const size = v.bytes ? `${(v.bytes / 1048576).toFixed(2)} MB` : `${v.nodes} nodes, ${v.edges} connectors`;
  console.log(`| ${k} | ${f(v.ms)} ms | ${size} |`);
}
if (problems.length) {
  console.error("\nPage errors:\n" + problems.join("\n"));
  process.exit(1);
}
