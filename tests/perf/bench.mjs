// Rendering benchmark, scripted in Chrome with playwright-core (system Chrome at CHROME_PATH; no browser
// download). It serves the production build (dist/) with `vite preview` on 127.0.0.1:47241, opens
// bench.html once per configuration and records what the page measures.
//
//   npm run build && npm run bench            # all configurations
//   node tests/perf/bench.mjs --quick         # fewer frames, for a smoke run
//
// Results: tests/perf/results/latest.json (and a dated copy) plus a Markdown table on stdout.

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PORT = 47241;
const quick = process.argv.includes("--quick");
const chromePath = process.env.CHROME_PATH;
if (!chromePath || !existsSync(chromePath)) {
  console.error("Set CHROME_PATH to the installed Google Chrome (no browser is downloaded).");
  process.exit(2);
}
if (!existsSync(join(root, "dist", "bench.html"))) {
  console.error("Build first: npm run build");
  process.exit(2);
}

const server = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
const stop = () => {
  if (!server.killed) server.kill();
};
process.on("exit", stop);
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("vite preview did not start")), 20000);
  server.stdout.on("data", (d) => {
    if (String(d).includes(String(PORT))) {
      clearTimeout(t);
      resolve();
    }
  });
  server.on("exit", (code) => reject(new Error(`vite preview exited with ${code}`)));
});

const flags = ["--use-angle=d3d11", "--enable-gpu-rasterization", "--ignore-gpu-blocklist", "--enable-precise-memory-info"];
const browser = await chromium.launch({ executablePath: chromePath, headless: true, args: flags });
const url = `http://127.0.0.1:${PORT}/bench.html`;

async function run(cfg) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector("html[data-ready]");
  const result = await page.evaluate((c) => window.runBench(c), cfg);
  await page.close();
  if (errors.length) throw new Error(errors.join("; "));
  return result;
}

const frames = quick ? 30 : 120;
const results = { date: new Date().toISOString(), quick, machine: { cpus: os.cpus()[0]?.model, cores: os.cpus().length, memGB: Math.round(os.totalmem() / 1e9), platform: `${os.platform()} ${os.release()}` }, chrome: browser.version(), flags, headless: true, geometry: [], renderer: [] };

for (const view of ["fit", "detail"]) {
  for (const motion of ["pan", "zoom"]) {
    for (const renderer of ["canvas", "webgl"]) {
      const r = await run({ kind: "geometry", renderer, nodes: 10000, view, motion, frames });
      results.geometry.push(r);
      console.error(`geometry ${renderer} ${view} ${motion}: median ${r.toPixels.median} ms to pixels`);
    }
  }
}
for (const nodes of [1000, 10000, 50000]) {
  for (const scenario of ["pan-detail", "pan-detail-full", "pan-far", "pan-far-2d", "zoom", "zoom-2d", "edit"]) {
    const r = await run({ kind: "renderer", nodes, scenario, frames: scenario === "edit" ? Math.round(frames / 2) : frames });
    results.renderer.push(r);
    console.error(`renderer ${nodes} ${scenario}: median ${r.frame.median} ms, p95 ${r.frame.p95} ms`);
  }
}
await browser.close();
stop();

const dir = join(root, "tests", "perf", "results");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "latest.json"), JSON.stringify(results, null, 2));
writeFileSync(join(dir, `bench-${results.date.slice(0, 10)}${quick ? "-quick" : ""}.json`), JSON.stringify(results, null, 2));

const gl = results.geometry.find((g) => g.glRenderer)?.glRenderer ?? "";
const lines = [];
lines.push(`Chrome ${results.chrome}, headless, flags ${flags.join(" ")}; WebGL renderer string: ${gl}`);
lines.push(`Machine: ${results.machine.cpus}, ${results.machine.cores} logical cores, ${results.machine.memGB} GB, ${results.machine.platform}`);
lines.push("");
lines.push("| Geometry test (10,000 rects, 20,000 lines) | Renderer | Submit median ms | To pixels median ms | To pixels p95 ms |");
lines.push("| --- | --- | ---: | ---: | ---: |");
for (const g of results.geometry) lines.push(`| ${g.config.view} view, ${g.config.motion} | ${g.config.renderer === "webgl" ? "WebGL2" : "Canvas 2D"} | ${g.submit.median} | ${g.toPixels.median} | ${g.toPixels.p95} |`);
lines.push("");
lines.push("| Nodes | Connectors | Scenario | Zoom | Frame median ms | p95 ms | max ms | Modes | Load ms | First frame ms | Heap MB |");
lines.push("| ---: | ---: | --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: |");
for (const r of results.renderer) lines.push(`| ${r.nodes.toLocaleString("en")} | ${r.edges.toLocaleString("en")} | ${r.config.scenario} | ${r.zoom} | ${r.frame.median} | ${r.frame.p95} | ${r.frame.max} | ${Object.entries(r.modes).map(([k, v]) => `${k} ${v}`).join(", ")} | ${r.loadMs} | ${r.firstFrameMs} | ${r.heapMB ?? "n/a"} |`);
console.log(lines.join("\n"));
