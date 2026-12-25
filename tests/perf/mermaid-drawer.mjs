// How responsive the page stays while the Mermaid drawer checks and inserts a large flowchart. This was the
// open medium issue of the wave-2 review: the drawer ran the whole import, dagre layout included, on the
// main thread after every pause in typing, and Insert ran it again.
//
//   npm run build && node tests/perf/mermaid-drawer.mjs [--dist dist] [--nodes 2997] [--subgraphs 10]
//                                                         [--typed 3] [--runs 1] [--label after]
//
// It serves a built app folder (dist/ by default) with a minimal static file server on 127.0.0.1:47244
// (not vite preview, so a copy of an older build can be measured the same way), drives the installed
// Chrome (CHROME_PATH, headless) with playwright-core, and in each run, in a fresh browser context:
//   paste   opens the Mermaid drawer and pastes a generated flowchart into it (tests/perf/mermaid-gen.mjs:
//           a binary tree of --nodes boxes in --subgraphs subgraphs that its links cross), then waits
//           until the drawer shows the check's result. The paste sets the text box's value and sends the
//           input event a paste sends (inputType "insertFromPaste"): Playwright's fill() took 33.7 s
//           for a chart of this kind in Chrome 159 even when the check itself took 0.6 s, a cost of the tool's
//           own text insertion that would hide the app's;
//   typing  types --typed more lines key by key, 60 ms apart, pausing 400 ms after each line, so the
//           drawer starts a check after each pause while the next keys arrive; then waits until the
//           drawer shows the result for the final source (--nodes + --typed nodes);
//   insert  clicks Insert, waits until the nodes are in the drawing, then 2.5 s more (drawing, connector
//           routing and the autosave, which runs 0.8 s after a change).
// In the page, from before the first step:
//   - a PerformanceObserver records long tasks (Long Tasks API: main-thread tasks of 50 ms or more);
//   - a requestAnimationFrame loop records the gaps between frames (a frame-gap probe);
//   - the Event Timing API records key and input events that took 16 ms or more from the key press to
//     the next paint, with their input delay (from the key press to the start of its handler).
// Results per phase: longest task, number of long tasks, total blocking time (the sum of each long task's
// time over 50 ms), longest frame gap, longest input delay and event duration, and how long the drawer
// took to show its result or Insert to finish. Each run also records the start-up cost of the build (time
// from navigation to the page marking itself ready, and the JS heap after a garbage collection, through the
// Chrome DevTools Protocol), since moving the import into a worker makes the page's script larger. The
// table ends with the median of each figure over the runs. Written to stdout and tests/perf/results/.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { generateFlowchart, typedLines } from "./mermaid-gen.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PORT = 47244;
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
};
const dist = resolve(root, arg("dist", "dist"));
const NODES = Number(arg("nodes", "2997"));
const SUBGRAPHS = Number(arg("subgraphs", "10"));
const TYPED = Number(arg("typed", "3"));
const RUNS = Number(arg("runs", "1"));
const LABEL = arg("label", "run");
const chromePath = process.env.CHROME_PATH;
if (!chromePath || !existsSync(chromePath)) {
  console.error("Set CHROME_PATH to the installed Google Chrome (no browser is downloaded).");
  process.exit(2);
}
if (!existsSync(join(dist, "index.html"))) {
  console.error(`No index.html in ${dist}: run npm run build first`);
  process.exit(2);
}

// ---- a minimal static file server for the built folder -------------------------------------------------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  const file = resolve(dist, `.${path.endsWith("/") ? `${path}index.html` : path}`);
  if (!(file === dist || file.startsWith(dist + sep)) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
  res.end(readFileSync(file));
});
await new Promise((r, j) => {
  server.once("error", j);
  server.listen(PORT, "127.0.0.1", r);
});

// ---- the probe that runs in the page -----------------------------------------------------------------
function installProbe() {
  const probe = { marks: [{ name: "start", t: performance.now() }], longtasks: [], gaps: [], frames: 0, events: [] };
  window.__probe = probe;
  probe.mark = (name) => probe.marks.push({ name, t: performance.now() });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) probe.longtasks.push({ start: e.startTime, dur: e.duration });
  }).observe({ type: "longtask" });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (!/^(key|input|beforeinput|pointer|mouse|click)/.test(e.name)) continue;
      probe.events.push({ name: e.name, start: e.startTime, dur: e.duration, delay: e.processingStart - e.startTime });
    }
  }).observe({ type: "event", durationThreshold: 16 });
  let last = performance.now();
  const tick = (t) => {
    probe.frames++;
    if (t - last > 20) probe.gaps.push({ start: last, dur: t - last });
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function summarise(p) {
  // marks: start, paste, typing, insert, end; a phase runs from its own mark to the next one.
  const phases = [];
  for (let i = 1; i < p.marks.length - 1; i++) phases.push({ name: p.marks[i].name, from: p.marks[i].t, to: p.marks[i + 1].t });
  const within = (x, ph) => x >= ph.from && x < ph.to;
  return phases.map((ph) => {
    const lt = p.longtasks.filter((e) => within(e.start, ph));
    const gaps = p.gaps.filter((g) => within(g.start, ph));
    const ev = p.events.filter((e) => within(e.start, ph));
    const r1 = (x) => Math.round(x * 10) / 10;
    return {
      phase: ph.name,
      longestTaskMs: lt.length ? r1(Math.max(...lt.map((e) => e.dur))) : 0,
      longTasks: lt.length,
      totalBlockingMs: r1(lt.reduce((s, e) => s + Math.max(0, e.dur - 50), 0)),
      longestFrameGapMs: gaps.length ? r1(Math.max(...gaps.map((g) => g.dur))) : 0,
      longestInputDelayMs: ev.length ? r1(Math.max(...ev.map((e) => e.delay))) : 0,
      longestEventMs: ev.length ? r1(Math.max(...ev.map((e) => e.dur))) : 0,
      slowEvents: ev.length,
    };
  });
}

const flags = ["--enable-precise-memory-info"];
const browser = await chromium.launch({ executablePath: chromePath, headless: true, args: flags });
const gen = generateFlowchart({ nodes: NODES, subgraphs: SUBGRAPHS });
const typed = typedLines(NODES, TYPED);
const finalNodes = NODES + TYPED;
const runs = [];

try {
  for (let run = 0; run < RUNS; run++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // When the page marks itself ready, in the page's own clock (0 = navigation start), as app-metrics.mjs.
    await ctx.addInitScript(() => {
      new MutationObserver((_, obs) => {
        if (document.documentElement?.dataset["ready"]) {
          window.__readyAt = performance.now();
          obs.disconnect();
        }
      }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-ready"] });
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(300000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console: ${m.text()}`);
    });
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForSelector("html[data-ready]", { timeout: 30000 });
    const version = await page.evaluate(() => window.roninCanvas.version);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("Performance.enable");
    const heapUsed = (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? NaN;
    const startup = await page.evaluate(() => ({ readyAtMs: Math.round(window.__readyAt), domContentLoadedMs: Math.round(performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd) }));
    startup.heapUsedMb = Math.round((heapUsed / 1048576) * 100) / 100;
    await cdp.detach();
    await page.evaluate(installProbe);
    await page.waitForTimeout(300);
    const status = (n) => page.waitForFunction((x) => document.querySelector(".mm-status")?.textContent?.startsWith(`Flowchart: ${x} nodes`), n, { timeout: 300000, polling: 50 });
    const wall = {};

    // paste
    await page.evaluate(() => window.__probe.mark("paste"));
    await page.getByRole("button", { name: "Import Mermaid" }).first().click();
    const source = page.getByRole("textbox", { name: "Mermaid source" });
    await source.waitFor({ state: "visible" });
    let t = Date.now();
    await page.evaluate((text) => {
      const box = document.querySelector(".mm-source");
      box.focus();
      box.value = text;
      box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
    }, gen.source);
    await status(NODES);
    wall.pasteToResultMs = Date.now() - t;

    // typing
    await page.evaluate(() => window.__probe.mark("typing"));
    await source.focus();
    await page.keyboard.press("Control+End");
    t = Date.now();
    for (const line of typed) {
      await page.keyboard.type(line, { delay: 60 });
      await page.waitForTimeout(400);
    }
    const typedAt = Date.now();
    wall.typingMs = typedAt - t;
    await status(finalNodes);
    wall.lastKeyToResultMs = Date.now() - typedAt;

    // insert
    await page.evaluate(() => window.__probe.mark("insert"));
    t = Date.now();
    await page.getByRole("button", { name: "Insert the diagram" }).click();
    await page.waitForFunction((n) => window.roninCanvas.app.store.nodes.size >= n, finalNodes + SUBGRAPHS, { timeout: 300000, polling: 20 });
    wall.insertMs = Date.now() - t;
    await page.waitForTimeout(2500);
    await page.evaluate(() => window.__probe.mark("end"));
    const raw = await page.evaluate(() => {
      const p = window.__probe;
      const jobs = window.roninCanvas.app.mermaidJobs?.stats ?? null;
      const lastWorkerMs = window.roninCanvas.app.mermaidJobs?.lastWorkerMs ?? null;
      return { marks: p.marks, longtasks: p.longtasks, gaps: p.gaps, frames: p.frames, events: p.events, jobs, lastWorkerMs, nodes: window.roninCanvas.app.store.nodes.size, edges: window.roninCanvas.app.store.edges.size };
    });
    const phases = summarise(raw);
    runs.push({ run, version, startup, wall, phases, frames: raw.frames, jobs: raw.jobs, lastWorkerMs: raw.lastWorkerMs === null ? null : Math.round(raw.lastWorkerMs), nodes: raw.nodes, edges: raw.edges, errors });
    await ctx.close();
    console.error(`run ${run + 1}/${RUNS}: version ${version}, ${raw.nodes} nodes and ${raw.edges} connectors inserted; errors: ${errors.length}`);
  }
} finally {
  await browser.close().catch(() => undefined);
  await new Promise((r) => server.close(r));
}

const median = (xs) => {
  const s = xs.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const medians = {
  startup: Object.fromEntries(["readyAtMs", "domContentLoadedMs", "heapUsedMb"].map((k) => [k, median(runs.map((r) => r.startup[k]))])),
  wall: Object.fromEntries(["pasteToResultMs", "typingMs", "lastKeyToResultMs", "insertMs"].map((k) => [k, median(runs.map((r) => r.wall[k]))])),
  lastWorkerMs: median(runs.map((r) => r.lastWorkerMs)),
  phases: (runs[0]?.phases ?? []).map((p0, i) => Object.fromEntries(Object.keys(p0).map((k) => [k, k === "phase" ? p0.phase : median(runs.map((r) => r.phases[i]?.[k]))]))),
};
const out = {
  date: new Date().toISOString(),
  label: LABEL,
  dist: relative(root, dist).split(sep).join("/"),
  chart: { nodes: NODES, subgraphs: SUBGRAPHS, links: gen.links, typedLines: TYPED, finalNodes, sourceChars: gen.source.length },
  machine: { cpus: os.cpus()[0]?.model?.trim(), cores: os.cpus().length, platform: `${os.platform()} ${os.release()}`, node: process.version },
  chrome: browser.version(),
  headless: true,
  medians,
  runs,
};
const dir = join(root, "tests", "perf", "results");
mkdirSync(dir, { recursive: true });
const file = join(dir, `mermaid-drawer-${LABEL}.json`);
writeFileSync(file, JSON.stringify(out, null, 2) + "\n");

console.log(`Mermaid drawer probe (${LABEL}): version ${runs[0]?.version}, ${NODES} + ${TYPED} typed nodes in ${SUBGRAPHS} subgraphs, Chrome ${out.chrome}`);
console.log("| run | phase | longest task ms | long tasks | blocking ms | longest frame gap ms | longest input delay ms | longest event ms | wall ms |");
console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const r of runs) {
  for (const p of r.phases) {
    const wallMs = p.phase === "paste" ? r.wall.pasteToResultMs : p.phase === "typing" ? `${r.wall.typingMs} typing + ${r.wall.lastKeyToResultMs} to result` : p.phase === "insert" ? r.wall.insertMs : "";
    console.log(`| ${r.run + 1} | ${p.phase} | ${p.longestTaskMs} | ${p.longTasks} | ${p.totalBlockingMs} | ${p.longestFrameGapMs} | ${p.longestInputDelayMs} | ${p.longestEventMs} | ${wallMs} |`);
  }
  if (r.jobs) console.log(`|  | worker jobs | ${JSON.stringify(r.jobs)} | | | | | | |`);
  if (r.errors.length) console.log(`|  | errors | ${r.errors.join("; ")} | | | | | | |`);
}
const mw = medians.wall;
for (const p of medians.phases) {
  const wallMs = p.phase === "paste" ? mw.pasteToResultMs : p.phase === "typing" ? `${mw.typingMs} typing + ${mw.lastKeyToResultMs} to result` : p.phase === "insert" ? mw.insertMs : "";
  console.log(`| median | ${p.phase} | ${p.longestTaskMs} | ${p.longTasks} | ${p.totalBlockingMs} | ${p.longestFrameGapMs} | ${p.longestInputDelayMs} | ${p.longestEventMs} | ${wallMs} |`);
}
console.log(`Start-up (median): ready ${medians.startup.readyAtMs} ms after navigation, DOMContentLoaded ${medians.startup.domContentLoadedMs} ms, JS heap ${medians.startup.heapUsedMb} MB after GC; last import in the worker: ${medians.lastWorkerMs ?? "none"} ms`);
console.log(`Wrote ${file.slice(root.length + 1)}`);
