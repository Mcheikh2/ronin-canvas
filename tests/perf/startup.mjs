// Start-up of two builds of the app, measured in turns so that a busy machine slows both alike. Added in
// wave 3 to weigh the cost of the Mermaid worker, whose code the page now carries (the main script grew
// from 98 KB to 317 KB).
//
//   npm run build && node tests/perf/startup.mjs [--runs 15] <folder A> <folder B>
//   e.g. node tests/perf/startup.mjs --runs 15 dist ../old-build/dist
//
// Each folder is served by a minimal static file server (127.0.0.1:47245 and 47246); the installed Chrome
// (CHROME_PATH, headless) opens an empty drawing in a fresh browser context, A then B, --runs times. Per
// load: when the page marked itself ready (0 = navigation start, as tests/perf/app-metrics.mjs records it),
// DOMContentLoaded, and the JS heap after a garbage collection (Chrome DevTools Protocol). Prints the
// median and the range of each, and writes tests/perf/results/startup-<date>.json.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const runsAt = args.indexOf("--runs");
const RUNS = runsAt >= 0 ? Number(args.splice(runsAt, 2)[1]) : 15;
const folders = args.map((a) => resolve(root, a));
const chromePath = process.env.CHROME_PATH;
if (!chromePath || !existsSync(chromePath)) {
  console.error("Set CHROME_PATH to the installed Google Chrome (no browser is downloaded).");
  process.exit(2);
}
if (folders.length !== 2 || folders.some((f) => !existsSync(join(f, "index.html"))) || !(RUNS > 0)) {
  console.error("Usage: node tests/perf/startup.mjs [--runs 15] <built folder A> <built folder B>");
  process.exit(2);
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml" };
function serve(dir, port) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const file = resolve(dir, `.${path.endsWith("/") ? `${path}index.html` : path}`);
    if (!(file === dir || file.startsWith(dir + sep)) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(readFileSync(file));
  });
  return new Promise((r, j) => {
    server.once("error", j);
    server.listen(port, "127.0.0.1", () => r(server));
  });
}

async function load(browser, url) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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
  await page.goto(url);
  await page.waitForSelector("html[data-ready]", { timeout: 30000 });
  const t = await page.evaluate(() => ({ version: window.roninCanvas.version, readyAtMs: window.__readyAt, domContentLoadedMs: performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd }));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("Performance.enable");
  const heap = (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? NaN;
  await ctx.close();
  if (errors.length) throw new Error(`${url}: ${errors.join("; ")}`);
  return { ...t, heapUsedMb: heap / 1048576 };
}

const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const r = (x) => Math.round(x * 100) / 100;
  return { median: r(s[Math.floor(s.length / 2)]), min: r(s[0]), max: r(s[s.length - 1]) };
};

const ports = [47245, 47246];
const servers = await Promise.all(folders.map((f, i) => serve(f, ports[i])));
const browser = await chromium.launch({ executablePath: chromePath, headless: true });
const rows = folders.map(() => []);
try {
  // One load of each first, not counted: the first page of a fresh browser is slower for both.
  for (let i = 0; i < 2; i++) await load(browser, `http://127.0.0.1:${ports[i]}/`);
  for (let run = 0; run < RUNS; run++) for (let i = 0; i < 2; i++) rows[i].push(await load(browser, `http://127.0.0.1:${ports[i]}/`));
} finally {
  await browser.close().catch(() => undefined);
  await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
}

const results = {
  date: new Date().toISOString(),
  runs: RUNS,
  chrome: browser.version(),
  machine: { cpus: os.cpus()[0]?.model?.trim(), cores: os.cpus().length, platform: `${os.platform()} ${os.release()}`, node: process.version },
  builds: folders.map((f, i) => ({
    folder: relative(root, f).split(sep).join("/"),
    version: rows[i][0]?.version,
    // The page's scripts as served (the benchmark page's own script left out).
    scriptBytes: readdirSync(join(f, "assets")).filter((n) => n.endsWith(".js") && !n.startsWith("bench")).reduce((sum, n) => sum + statSync(join(f, "assets", n)).size, 0),
    readyAtMs: stats(rows[i].map((r) => r.readyAtMs)),
    domContentLoadedMs: stats(rows[i].map((r) => r.domContentLoadedMs)),
    heapUsedMb: stats(rows[i].map((r) => r.heapUsedMb)),
    loads: rows[i],
  })),
};
const dir = join(root, "tests", "perf", "results");
mkdirSync(dir, { recursive: true });
const file = join(dir, `startup-${results.date.slice(0, 10)}.json`);
writeFileSync(file, JSON.stringify(results, null, 2) + "\n");

console.log(`Start-up, ${RUNS} loads of each build in turns, Chrome ${results.chrome}, headless`);
console.log("| build | version | script bytes | ready ms (median, range) | DOMContentLoaded ms | JS heap MB after GC |");
console.log("| --- | --- | --- | --- | --- | --- |");
for (const b of results.builds) {
  const f = (s) => `${s.median} (${s.min} to ${s.max})`;
  console.log(`| ${b.folder} | ${b.version} | ${b.scriptBytes.toLocaleString("en")} | ${f(b.readyAtMs)} | ${f(b.domContentLoadedMs)} | ${f(b.heapUsedMb)} |`);
}
console.log(`Wrote ${file.slice(root.length + 1)}`);
