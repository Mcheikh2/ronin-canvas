// Captures the screenshots in docs/screenshots/ from the production build (vite preview on 127.0.0.1:47241)
// in the installed Google Chrome (CHROME_PATH), through the same harness as the end-to-end tests.
//
//   npm run build && node scripts/screenshots.mjs            # all
//   node scripts/screenshots.mjs 01 04                       # only the shots whose names start with these

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chooseFile, inApp, launch, openApp, removeDownloads, root, startPreview, waitUntil } from "../tests/e2e/harness.mjs";
import { generateFlowchart } from "../tests/perf/mermaid-gen.mjs";

const out = join(root, "docs", "screenshots");
const only = process.argv.slice(2);
const VIEW = { width: 1600, height: 1000 };
const want = (name) => only.length === 0 || only.some((p) => name.startsWith(p));

/** Waits until routing has finished and no frame is pending. */
async function settle(page) {
  let quiet = 0;
  for (let i = 0; i < 200 && quiet < 4; i++) {
    await page.waitForTimeout(60);
    const busy = await inApp(page, (app) => app.renderer.lastStats.pendingRoutes > 0);
    quiet = busy ? 0 : quiet + 1;
  }
  await page.waitForTimeout(250);
}

async function shot(page, name, clip) {
  await page.screenshot({ path: join(out, name), ...(clip ? { clip } : {}) });
  console.log(`wrote docs/screenshots/${name}`);
}

const preview = await startPreview();
const browser = await launch();
const problems = [];
try {
  if (want("01")) {
    const s = await openApp(browser, { hash: "#example=swarm", viewport: VIEW });
    await waitUntil(s.page, (app) => app.store.nodes.size > 20);
    await settle(s.page);
    await shot(s.page, "01-swarm-architecture.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("02")) {
    const s = await openApp(browser, { hash: "#example=swarm", viewport: VIEW });
    const { page } = s;
    await waitUntil(page, (app) => app.store.nodes.size > 20);
    await inApp(page, (app) => {
      const ids = [...app.store.nodes.values()].filter((n) => n.type === "note" || n.type === "code").map((n) => n.id);
      app.selection.set(ids);
      app.zoomToSelection();
      app.selection.set([ids[0]]);
    });
    await settle(page);
    await shot(page, "02-note-and-code-block.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("03")) {
    const s = await openApp(browser, { hash: "#example=stress", viewport: VIEW });
    const { page } = s;
    await waitUntil(page, (app) => app.store.nodes.size > 10000, null, { timeout: 30000 });
    await inApp(page, (app) => {
      const v = app.renderer.view;
      app.fitToContent();
      // Zoom to 55% around a point a third of the way into the drawing.
      v.zoomAt(v.width * 0.36, v.height * 0.4, 0.55 / v.zoom);
      app.viewChanged();
    });
    await settle(page);
    await shot(page, "03-stress-10000-minimap.png");
    await inApp(page, (app) => app.fitToContent());
    await settle(page);
    await shot(page, "03b-stress-10000-overview-webgl.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("04")) {
    const s = await openApp(browser, { viewport: VIEW });
    const { page } = s;
    await page.getByRole("button", { name: "Import Mermaid" }).first().click();
    await chooseFile(page, () => page.getByRole("button", { name: "Load a Mermaid file" }).click(), join(root, "examples", "mermaid", "ronin-canvas-modules.mmd"));
    // The check runs in the worker: wait for the loaded file's result, not the sample's, then for Insert.
    await page.waitForFunction(() => document.querySelector(".mm-status")?.textContent?.startsWith("Flowchart: 18 nodes"));
    await page.getByRole("button", { name: "Insert the diagram" }).click();
    await waitUntil(page, (app) => app.store.nodes.size === 21, null, { what: "the imported module map" });
    await inApp(page, (app) => {
      app.setMeta({ title: "Ronin Canvas — module map", drawingNo: "RC-ARCH-01", revision: "A", drawnBy: "Mermaid import" });
      app.selection.clear();
      app.fitToContent();
    });
    await settle(page);
    await shot(page, "04-mermaid-import-beside-source.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("05")) {
    const s = await openApp(browser, { hash: "#example=swarm", viewport: VIEW });
    const { page } = s;
    await waitUntil(page, (app) => app.store.nodes.size > 20);
    // A review layer with one note, hidden; the architecture locked while annotating.
    await page.getByRole("button", { name: "Add a layer" }).click();
    await page.getByRole("textbox", { name: "Name of layer Layer 3" }).fill("Review comments");
    await page.keyboard.press("Enter");
    await inApp(page, (app) => {
      const n = app.createAt("note", { x: 0, y: 0 }, { x: -40, y: -260, w: 300, h: 120 });
      app.closeEditor(false);
      app.setNodeText(n.id, "**Review** — does the claim survive two workers racing on one row? Add the WAL note.");
      app.selection.clear();
    });
    await page.getByRole("button", { name: "Hide layer Review comments" }).click();
    await page.getByRole("button", { name: "Lock layer Architecture" }).click();
    await page.getByRole("radio", { name: "Draw on layer Annotations" }).check();
    await inApp(page, (app) => app.fitToContent());
    await settle(page);
    await shot(page, "05-layers-panel.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("06")) {
    const s = await openApp(browser, { hash: "#example=swarm", viewport: VIEW });
    const { page } = s;
    await waitUntil(page, (app) => app.store.nodes.size > 20);
    await settle(page);
    const svg = await inApp(page, (app) => app.exportSvgText({ selectionOnly: false, titleBlock: true, background: "vellum", embedFonts: true }));
    const file = join(out, "06-swarm-architecture-export.svg");
    writeFileSync(file, svg);
    console.log("wrote docs/screenshots/06-swarm-architecture-export.svg");
    problems.push(...s.problems);
    await s.ctx.close();
    // Open the exported file itself in Chrome and photograph it at its own size.
    const w = Number(/<svg[^>]*\swidth="([\d.]+)"/.exec(svg)?.[1] ?? 1600);
    const h = Number(/<svg[^>]*\sheight="([\d.]+)"/.exec(svg)?.[1] ?? 1000);
    const ctx = await browser.newContext({ viewport: { width: Math.min(2400, Math.ceil(w)), height: Math.min(1600, Math.ceil(h)) } });
    const p = await ctx.newPage();
    await p.goto(pathToFileURL(file).href);
    await p.waitForTimeout(500);
    await p.screenshot({ path: join(out, "06-exported-svg-in-chrome.png") });
    console.log("wrote docs/screenshots/06-exported-svg-in-chrome.png");
    await ctx.close();
  }

  if (want("07")) {
    const s = await openApp(browser, { hash: "#example=sequence", viewport: VIEW });
    await waitUntil(s.page, (app) => app.store.edges.size >= 7);
    await settle(s.page);
    await shot(s.page, "07-sequence-diagram.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("08")) {
    const s = await openApp(browser, { hash: "#example=plugin", viewport: VIEW });
    const { page } = s;
    await waitUntil(page, (app) => [...app.store.nodes.values()].some((n) => n.type === "example.service-status"));
    await inApp(page, (app) => {
      const n = [...app.store.nodes.values()].find((x) => x.type === "example.service-status");
      app.selection.set([n.id]);
      app.zoomTo(1.25);
      app.reveal(n.id);
    });
    await settle(page);
    await shot(page, "08-plugin-service-status-fixture.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("09")) {
    // Keyboard focus: the canvas reached with Tab, a node chosen with Tab (dashed focus ring).
    const s = await openApp(browser, { hash: "#example=swarm", viewport: VIEW });
    const { page } = s;
    await waitUntil(page, (app) => app.store.nodes.size > 20);
    await page.getByRole("button", { name: "Lifeline (L)" }).focus();
    await page.keyboard.press("Tab");
    for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
    // At 100% so the dashed focus ring reads at the size it has on screen.
    await inApp(page, (app) => {
      app.zoomTo(1);
      app.reveal(app.selection.nodes[0]);
    });
    await settle(page);
    await shot(page, "09-keyboard-focus.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("review-enter")) {
    // Review, wave 2: Enter on the focused Export button opens the export dialog with a node selected
    // (before the fix it opened that node's label editor).
    const s = await openApp(browser, { hash: "#example=swarm", viewport: VIEW });
    const { page } = s;
    await waitUntil(page, (app) => app.store.nodes.size > 20);
    await inApp(page, (app) => app.selection.set([[...app.store.nodes.values()].find((n) => n.type === "code").id]));
    await page.getByRole("button", { name: "Export", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector("dialog.export-dialog[open]");
    await settle(page);
    await shot(page, "review-enter-on-export-button.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("review-newer")) {
    // Review, wave 2: an autosave written by a newer format version is kept, and the tab stops autosaving.
    const s = await openApp(browser, { viewport: VIEW });
    const { page } = s;
    const newer = JSON.stringify({ format: "ronin-canvas", version: 2, meta: { title: "From a newer build" }, layers: [], nodes: [], edges: [] });
    await page.evaluate((json) => new Promise((resolve, reject) => {
      const r = indexedDB.open("ronin-canvas", 1);
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const tx = r.result.transaction("drawings", "readwrite");
        tx.objectStore("drawings").put({ json, title: "From a newer build", savedAt: new Date().toISOString() }, "current");
        tx.oncomplete = () => {
          r.result.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    }), newer);
    await page.reload();
    await page.waitForSelector("html[data-ready]");
    await settle(page);
    await shot(page, "review-newer-autosave-kept.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }
  if (want("wave3-mermaid")) {
    // Wave 3: the drawer checks 2,997 nodes in 10 subgraphs in the worker; meanwhile a box is placed and
    // labelled on the page. Captured while the check still runs.
    const s = await openApp(browser, { viewport: VIEW });
    const { page } = s;
    await page.getByRole("button", { name: "Import Mermaid" }).first().click();
    await page.waitForFunction(() => document.querySelector(".mm-status")?.textContent?.startsWith("Flowchart:"));
    await page.evaluate((text) => {
      const box = document.querySelector(".mm-source");
      box.value = text;
      box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
    }, generateFlowchart({ nodes: 2997, subgraphs: 10 }).source);
    await page.waitForFunction(() => document.querySelector(".mm-status.busy")?.textContent === "Checking the diagram…");
    await page.getByRole("button", { name: "Box (B)" }).click();
    const host = await page.locator("#canvas").boundingBox();
    await page.mouse.click(host.x + 260, host.y + 220);
    await page.keyboard.type("Placed during the check");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    if (!(await inApp(page, (app) => app.mermaidJobs.busy))) throw new Error("the check ended before the capture");
    await shot(page, "wave3-mermaid-checking-in-worker.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("wave3-damaged")) {
    // Wave 3: a damaged autosave is kept aside as "damaged" before anything is autosaved over it.
    const s = await openApp(browser, { viewport: VIEW });
    const { page } = s;
    const earlier = JSON.stringify({ format: "ronin-canvas", version: 1, meta: { title: "Earlier drawing" }, layers: [{ id: "l", name: "Drawing", visible: true, locked: false }], nodes: [{ id: "n", type: "box", layer: "l", x: 0, y: 0, w: 200, h: 90, text: "The previous autosave" }], edges: [] });
    await page.evaluate((records) => new Promise((resolve, reject) => {
      const r = indexedDB.open("ronin-canvas", 1);
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const tx = r.result.transaction("drawings", "readwrite");
        for (const [key, rec] of records) tx.objectStore("drawings").put(rec, key);
        tx.oncomplete = () => {
          r.result.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    }), [
      ["previous", { json: earlier, title: "Earlier drawing", savedAt: new Date().toISOString() }],
      ["current", { json: '{"format": "ronin-canvas", "version": 1, "nodes": [', title: "Damaged", savedAt: new Date().toISOString() }],
    ]);
    await page.reload();
    await page.waitForSelector("html[data-ready]");
    await settle(page);
    await shot(page, "wave3-damaged-autosave-kept.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }

  if (want("wave3-export")) {
    // Wave 3: an export that fails for a reason of the browser's (here a canvas it cannot encode) is reported,
    // and the dialog stays open.
    const s = await openApp(browser, { hash: "#example=swarm", viewport: VIEW });
    const { page } = s;
    await waitUntil(page, (app) => app.store.nodes.size > 20);
    await page.evaluate(() => {
      HTMLCanvasElement.prototype.toBlob = function () {
        throw new DOMException("the canvas could not be encoded (simulated by the screenshot script)", "EncodingError");
      };
    });
    await page.keyboard.press("Control+e");
    const dialog = page.locator("dialog.export-dialog");
    await dialog.waitFor({ state: "visible" });
    await dialog.getByLabel("PNG (image)").check();
    await dialog.getByRole("button", { name: "Export" }).click();
    await page.waitForFunction(() => document.querySelector(".notice:not([hidden])")?.textContent?.includes("Export failed"));
    await settle(page);
    await shot(page, "wave3-export-failed.png");
    problems.push(...s.problems);
    await s.ctx.close();
  }
} finally {
  await browser.close();
  preview.stop();
  removeDownloads();
}
if (problems.length) {
  console.error("Page problems while capturing:\n" + problems.join("\n"));
  process.exit(1);
}
