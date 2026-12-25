// Shared set-up for the end-to-end tests: the production build served by `vite preview` on 127.0.0.1:47241,
// the installed Google Chrome driven by playwright-core (CHROME_PATH; no browser is downloaded), and a
// canary server on 127.0.0.1:47249 that records every request it receives. Tests put canary URLs into
// notes, labels and imports; the canary must stay silent, which shows the page never fetched them.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PORT = 47241;
export const CANARY_PORT = 47249;
export const BASE = `http://127.0.0.1:${PORT}/`;
export const CANARY = `http://127.0.0.1:${CANARY_PORT}`;
/** Files the tests download or write for the page to open; made by launch(), removed by removeDownloads(). */
export const downloads = join(root, "tests", "e2e", ".downloads");

export function requireChrome() {
  const p = process.env.CHROME_PATH;
  if (!p || !existsSync(p)) throw new Error("Set CHROME_PATH to the installed Google Chrome (the tests never download a browser).");
  return p;
}

export async function startPreview() {
  if (!existsSync(join(root, "dist", "index.html"))) throw new Error("dist/ is missing: run npm run build first");
  const server = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let raw = "";
  // Vite colours its output; the messages below carry it without the colour codes.
  const log = () => raw.replace(/\x1b\[[0-9;]*m/g, "");
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`vite preview did not start:\n${log()}`)), 20000);
    const onData = (d) => {
      raw += String(d);
      // Ready means the "Local: http://127.0.0.1:47241/" line. Vite's error for a port in use names the port
      // too, and before 0.1.2 that error was taken for a server that had started.
      if (/Local:\s+http:\/\/127\.0\.0\.1:(\d+)\//.exec(log())?.[1] === String(PORT)) {
        clearTimeout(t);
        resolve();
      }
    };
    server.stdout.on("data", onData);
    server.stderr.on("data", onData);
    server.on("exit", (code) => {
      clearTimeout(t);
      reject(new Error(`vite preview exited with ${code}:\n${log()}`));
    });
  });
  return { stop: () => server.kill() };
}

export async function startCanary() {
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    res.writeHead(204);
    res.end();
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(CANARY_PORT, "127.0.0.1", resolve);
  });
  return { hits, stop: () => new Promise((r) => server.close(r)) };
}

export async function launch() {
  mkdirSync(downloads, { recursive: true });
  return chromium.launch({ executablePath: requireChrome(), headless: true });
}

/** Removes the downloads folder at the end of a run, so no scratch stays behind (wave 3). */
export function removeDownloads() {
  rmSync(downloads, { recursive: true, force: true });
}

/**
 * Opens the app in a fresh browser context (its own IndexedDB) and records console errors, page errors and
 * every request that leaves the preview server.
 */
export async function openApp(browser, { hash = "", context = null, url = null, viewport = { width: 1440, height: 900 } } = {}) {
  const ctx = context ?? (await browser.newContext({ acceptDownloads: true, viewport }));
  const page = await ctx.newPage();
  const problems = [];
  const outside = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("request", (r) => {
    const u = r.url();
    if (!u.startsWith(BASE) && !u.startsWith("data:") && !u.startsWith("blob:") && !u.startsWith("file:")) outside.push(u);
  });
  await page.goto(url ?? BASE + hash);
  await page.waitForSelector("html[data-ready]", { timeout: 20000 });
  return { ctx, page, problems, outside };
}

/**
 * Runs `fn(app, arg)` in the page, where `app` is the running application (window.roninCanvas.app). `fn` is
 * a function written in these test files (never outside input); `arg` travels as JSON. The expression is
 * evaluated through the DevTools protocol, so the page's CSP (no eval) still holds for the app itself.
 */
export function inApp(page, fn, arg) {
  return page.evaluate(`(${fn.toString()})(window.roninCanvas.app, ${JSON.stringify(arg ?? null)})`);
}

/** Screen position of a world point. */
export function toScreen(page, x, y) {
  return inApp(page, (app, p) => {
    const r = app.host.getBoundingClientRect();
    const v = app.renderer.view;
    return { x: r.left + (p.x - v.x) * v.zoom, y: r.top + (p.y - v.y) * v.zoom };
  }, { x, y });
}

/** Screen position of a point given relative to the canvas host's top-left corner. */
export async function hostPoint(page, dx, dy) {
  const box = await page.locator("#canvas").boundingBox();
  return { x: box.x + dx, y: box.y + dy };
}

export async function waitUntil(page, fn, arg, { timeout = 10000, what = "condition" } = {}) {
  const start = Date.now();
  for (;;) {
    if (await inApp(page, fn, arg)) return;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${what}`);
    await page.waitForTimeout(50);
  }
}

export async function download(page, action) {
  const [dl] = await Promise.all([page.waitForEvent("download"), action()]);
  const target = join(downloads, dl.suggestedFilename());
  await dl.saveAs(target);
  return { name: dl.suggestedFilename(), path: target, text: () => readFileSync(target, "utf8"), bytes: () => readFileSync(target) };
}

export async function chooseFile(page, action, files) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), action()]);
  await chooser.setFiles(files);
}

/** The visible text of the notice banner (empty when hidden). */
export function noticeText(page) {
  return page.evaluate(() => {
    const n = document.querySelector(".notice");
    return n && !n.hidden ? n.textContent : "";
  });
}

/** Opens the app, runs `body(session)`, closes the context; a failure carries the page's errors and notice. */
export async function session(browser, opts, body) {
  const s = await openApp(browser, opts);
  try {
    await body(s);
  } catch (err) {
    const notice = await noticeText(s.page).catch(() => "");
    const where = (err.stack ?? "").split("\n").find((l) => l.includes(".e2e.test.mjs")) ?? "";
    throw new Error(`${err.message}\n  at test line: ${where.trim()}\n  page problems: ${JSON.stringify(s.problems)}\n  outside requests: ${JSON.stringify(s.outside)}\n  notice: ${notice}`, { cause: err });
  } finally {
    await s.ctx.close();
  }
}
