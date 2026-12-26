// End-to-end tests: the production build in the installed Google Chrome, driven through the real UI with
// playwright-core. Run `npm run build` first; CHROME_PATH must point at chrome.exe (no browser download).
//
//   npm run test:e2e

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { generateFlowchart } from "../perf/mermaid-gen.mjs";
import { CANARY, chooseFile, download, downloads, hostPoint, inApp, launch, noticeText, openApp, removeDownloads, root, session, startCanary, startPreview, toScreen, waitUntil } from "./harness.mjs";

let preview;
let canary;
let browser;
let starting = null;
let finished = false;

async function stopAll() {
  const [b, p, c] = [browser, preview, canary];
  browser = preview = canary = undefined;
  await b?.close();
  p?.stop();
  await c?.stop();
  removeDownloads();
}

before(async () => {
  starting = (async () => {
    preview = await startPreview();
    canary = await startCanary();
    browser = await launch();
  })();
  await starting;
  // When --test-name-pattern matches no test in this file, Node 24 runs `after` while this hook is still
  // starting the servers; they then kept the run alive for ever (seen in wave 3). Stop them here instead.
  if (finished) await stopAll();
});

after(async () => {
  finished = true;
  await starting?.catch(() => undefined);
  await stopAll();
});

/** Fails on console errors (CSP violations show up there), page errors and requests to other hosts. */
function assertClean(s) {
  assert.deepEqual(s.problems, [], "console or page errors");
  assert.deepEqual(s.outside, [], "requests outside the app");
}

const counts = (page) => inApp(page, (app) => ({ nodes: app.store.nodes.size, edges: app.store.edges.size }));

describe("drawing through the UI", () => {
  it("creates boxes, connects them, groups them, and undoes and redoes each step", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    // Box tool from the tool tray, then a click on the sheet (away from the empty-state panel).
    await page.getByRole("button", { name: "Box (B)" }).click();
    let p = await hostPoint(page, 140, 120);
    await page.mouse.click(p.x, p.y);
    assert.deepEqual(await counts(page), { nodes: 1, edges: 0 });
    // A new box opens its label editor; Enter keeps the text, Escape clears the selection.
    await page.keyboard.type("Web");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    // B from the keyboard picks the box tool again (the tool returns to Select after each placement).
    await page.keyboard.press("b");
    p = await hostPoint(page, 520, 120);
    await page.mouse.click(p.x, p.y);
    await page.keyboard.type("API");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    assert.deepEqual(await counts(page), { nodes: 2, edges: 0 });
    assert.deepEqual(await inApp(page, (app) => [...app.store.nodes.values()].map((n) => n.text).sort()), ["API", "Web"]);

    // Connect by dragging from the first box's east port to the second box.
    await page.keyboard.press("v");
    const [a, b] = await inApp(page, (app) => [...app.store.nodes.values()].sort((m, n) => m.x - n.x).map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h })));
    const zoom = await inApp(page, (app) => app.renderer.view.zoom);
    const aCenter = await toScreen(page, a.x + a.w / 2, a.y + a.h / 2);
    await page.mouse.move(aCenter.x, aCenter.y);
    const port = await toScreen(page, a.x + a.w + 10 / zoom, a.y + a.h / 2);
    const bCenter = await toScreen(page, b.x + b.w / 2, b.y + b.h / 2);
    await page.mouse.move(port.x, port.y);
    await page.mouse.down();
    await page.mouse.move((port.x + bCenter.x) / 2, port.y, { steps: 4 });
    await page.mouse.move(bCenter.x, bCenter.y, { steps: 4 });
    await page.mouse.up();
    assert.deepEqual(await counts(page), { nodes: 2, edges: 1 });
    const edge = await inApp(page, (app) => [...app.store.edges.values()][0]);
    assert.equal(edge.from.node, a.id);
    assert.equal(edge.to.node, b.id);

    // Select both with a marquee (left to right: inside) and group them with Ctrl+G.
    const m0 = await toScreen(page, a.x - 30, a.y - 30);
    const m1 = await toScreen(page, b.x + b.w + 30, b.y + b.h + 30);
    await page.mouse.move(m0.x, m0.y);
    await page.mouse.down();
    await page.mouse.move(m1.x, m1.y, { steps: 6 });
    await page.mouse.up();
    assert.equal(await inApp(page, (app) => app.selection.nodes.length), 2);
    await page.keyboard.press("Control+g");
    const groups = await inApp(page, (app) => new Set([...app.store.nodes.values()].map((n) => n.group)).size);
    const grouped = await inApp(page, (app) => [...app.store.nodes.values()].every((n) => n.group !== null));
    assert.ok(grouped && groups === 1, "both boxes are in one group");

    // Undo the group, the connector, the second label, then the second box; redo all four.
    await page.keyboard.press("Control+z");
    assert.ok(await inApp(page, (app) => [...app.store.nodes.values()].every((n) => n.group === null)), "group undone");
    await page.keyboard.press("Control+z");
    assert.deepEqual(await counts(page), { nodes: 2, edges: 0 });
    await page.keyboard.press("Control+z");
    assert.deepEqual(await inApp(page, (app) => [...app.store.nodes.values()].map((n) => n.text).sort()), ["Component", "Web"]);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await counts(page), { nodes: 1, edges: 0 });
    await page.keyboard.press("Control+Shift+z");
    await page.keyboard.press("Control+y");
    await page.keyboard.press("Control+Shift+z");
    await page.keyboard.press("Control+y");
    assert.deepEqual(await counts(page), { nodes: 2, edges: 1 });
    assert.ok(await inApp(page, (app) => [...app.store.nodes.values()].every((n) => n.group !== null)), "group redone");
    // The Undo button reflects the history.
    assert.equal(await page.getByRole("button", { name: "Undo" }).isEnabled(), true);
    assertClean(s);
    });
  });

  it("edits a label in place, moves with the arrow keys and walks nodes with Tab", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    // Double-click on empty paper places a box and opens its label editor.
    const p = await hostPoint(page, 160, 140);
    await page.mouse.dblclick(p.x, p.y);
    await page.keyboard.type("API gateway");
    await page.keyboard.press("Enter");
    const n = await inApp(page, (app) => [...app.store.nodes.values()][0]);
    assert.equal(n.text, "API gateway");
    // Arrow keys move the selection 10 units; Shift+arrow 50; one undo step each.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowDown");
    const moved = await inApp(page, (app) => [...app.store.nodes.values()][0]);
    assert.equal(moved.x - n.x, 10);
    assert.equal(moved.y - n.y, 50);
    // A second node, then Tab / Shift+Tab walk them in reading order.
    await page.keyboard.press("Escape");
    const q = await hostPoint(page, 560, 140);
    await page.mouse.dblclick(q.x, q.y);
    await page.keyboard.type("Orders");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    // Reach the canvas from the keyboard: Tab from the last tool. It shows a visible focus ring.
    await page.getByRole("button", { name: "Lifeline (L)" }).focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "canvas");
    const outline = await page.locator("#canvas").evaluate((el) => getComputedStyle(el).outlineStyle);
    assert.notEqual(outline, "none");
    // Inside the canvas, Tab and Shift+Tab walk the nodes in reading order.
    const selected = () => inApp(page, (app) => app.store.nodes.get(app.selection.nodes[0])?.text);
    await page.keyboard.press("Tab");
    const first = await selected();
    await page.keyboard.press("Tab");
    const second = await selected();
    assert.deepEqual([first, second].sort(), ["API gateway", "Orders"]);
    await page.keyboard.press("Shift+Tab");
    assert.equal(await selected(), first);
    // Alt+arrows go to the nearest node in that direction (Orders is to the right of API gateway).
    await page.keyboard.press(first === "Orders" ? "Alt+ArrowLeft" : "Alt+ArrowRight");
    assert.equal(await selected(), second);
    assertClean(s);
    });
  });
});

describe("accessibility", () => {
  it("gives every control a name in the accessibility tree, in every panel and dialog", async () => {
    await session(browser, { hash: "#example=swarm" }, async (s) => {
      const { page } = s;
      await waitUntil(page, (app) => app.store.nodes.size > 20);
      const cdp = await page.context().newCDPSession(page);
      const ROLES = new Set(["button", "textbox", "combobox", "checkbox", "radio", "spinbutton", "slider", "link", "menuitem", "tab", "switch", "listbox", "searchbox"]);
      const missing = [];
      let checked = 0;
      const audit = async (state) => {
        const { nodes } = await cdp.send("Accessibility.getFullAXTree");
        for (const n of nodes) {
          if (n.ignored || !ROLES.has(n.role?.value)) continue;
          checked++;
          if (!String(n.name?.value ?? "").trim()) missing.push(`${state}: unnamed ${n.role.value}`);
        }
      };
      await audit("sheet with the Swarm example");
      await inApp(page, (app) => app.selection.set([[...app.store.nodes.values()].find((n) => n.type === "code").id]));
      await page.waitForSelector(".inspector select");
      await audit("inspector of a code block");
      await inApp(page, (app) => app.selection.set([[...app.store.edges.values()][0].id]));
      await page.waitForTimeout(150);
      await audit("inspector of a connector");
      await page.getByRole("button", { name: "Import Mermaid" }).first().click();
      await audit("Mermaid drawer");
      await page.keyboard.press("Escape");
      await page.locator("#canvas").focus();
      await page.keyboard.press("Control+e");
      await audit("export dialog");
      await page.keyboard.press("Escape");
      await page.locator("#canvas").focus();
      await page.keyboard.press("?");
      await audit("keyboard shortcuts");
      assert.ok(checked > 60, `audited ${checked} controls`);
      assert.deepEqual(missing, []);
      assertClean(s);
    });
  });

  it("presses a focused button with Enter even with a node selected; on the canvas Enter still edits the label", async () => {
    await session(browser, {}, async (s) => {
      const { page } = s;
      const p = await hostPoint(page, 160, 140);
      await page.mouse.dblclick(p.x, p.y);
      await page.keyboard.type("Selected");
      await page.keyboard.press("Enter");
      assert.equal(await inApp(page, (app) => app.selection.nodes.length), 1);
      const editing = () => inApp(page, (app) => app.editor.active);
      // Enter on the focused "?" button opens the shortcut list, not the label editor (review, wave 2).
      await page.getByRole("button", { name: "Keyboard shortcuts" }).focus();
      await page.keyboard.press("Enter");
      await page.waitForSelector("dialog.help-dialog[open]", { timeout: 2000 });
      assert.equal(await editing(), false);
      await page.keyboard.press("Escape");
      // Enter on the focused Export button opens the export dialog.
      await page.getByRole("button", { name: "Export", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.waitForSelector("dialog.export-dialog[open]", { timeout: 2000 });
      assert.equal(await editing(), false);
      await page.keyboard.press("Escape");
      // Closing a dialog gives the focus back to the canvas, where Enter edits the selected node's label.
      // The dialog's close event, which moves the focus, comes in a task after Escape: wait for it (wave-3
      // verification: asked at once, the focus was still on Export in 8 of 80 tries on 0.1.1 and on 0.1.2).
      await page.waitForFunction(() => document.activeElement?.id === "canvas", null, { timeout: 2000 }).catch(() => undefined);
      assert.equal(await page.evaluate(() => document.activeElement?.id), "canvas");
      await page.keyboard.press("Enter");
      assert.equal(await editing(), true);
      await page.keyboard.press("Escape");
      assert.equal(await inApp(page, (app) => [...app.store.nodes.values()][0].text), "Selected");
      assertClean(s);
    });
  });
});

/** Writes a record straight into the app's IndexedDB store, as another build or a damaged disk would. */
function putRecord(page, key, record) {
  return page.evaluate(({ key, record }) => new Promise((resolve, reject) => {
    const r = indexedDB.open("ronin-canvas", 1);
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const tx = r.result.transaction("drawings", "readwrite");
      tx.objectStore("drawings").put(record, key);
      tx.oncomplete = () => {
        r.result.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  }), { key, record });
}

const storedJson = (page, key) => page.evaluate(async (k) => (await window.roninCanvas.app.autosave.read(k))?.json ?? null, key);

describe("persistence", () => {
  it("autosaves to IndexedDB, survives a reload, and saves and opens a file", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    const p = await hostPoint(page, 160, 140);
    await page.mouse.dblclick(p.x, p.y);
    await page.keyboard.type("Survives reload");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector(".st-save")?.textContent?.startsWith("Saved in this browser"), null, { timeout: 5000 });

    // Reload: the drawing comes back from IndexedDB.
    await page.reload();
    await page.waitForSelector("html[data-ready]");
    await waitUntil(page, (app) => app.store.nodes.size === 1, null, { what: "autosaved drawing" });
    assert.equal(await inApp(page, (app) => [...app.store.nodes.values()][0].text), "Survives reload");

    // Save a file, start a new drawing, open the file again.
    const saved = await download(page, () => page.getByRole("button", { name: "Save to a file" }).click());
    assert.match(saved.name, /\.rcanvas\.json$/);
    const json = JSON.parse(saved.text());
    assert.equal(json.format, "ronin-canvas");
    assert.equal(json.version, 1);
    assert.equal(json.nodes.length, 1);
    await page.getByRole("button", { name: "New drawing" }).click();
    await waitUntil(page, (app) => app.store.nodes.size === 0, null, { what: "new drawing" });
    await chooseFile(page, () => page.getByRole("button", { name: "Open a drawing file" }).click(), saved.path);
    await waitUntil(page, (app) => app.store.nodes.size === 1, null, { what: "opened file" });
    assert.equal(await inApp(page, (app) => [...app.store.nodes.values()][0].text), "Survives reload");

    // "Previous" swaps back to the drawing that was open before (the empty one).
    await page.getByRole("button", { name: "Restore the previous drawing" }).click();
    await waitUntil(page, (app) => app.store.nodes.size === 0, null, { what: "previous drawing" });
    assertClean(s);
    });
  });

  it("refuses damaged files and keeps the open drawing", async () => {
    await session(browser, { hash: "#example=swarm" }, async (s) => {
    const { page } = s;
    await waitUntil(page, (app) => app.store.nodes.size > 20, null, { what: "example" });
    const before = await counts(page);
    const bad = [
      ["not-json.rcanvas.json", "{ this is not json"],
      ["wrong-format.rcanvas.json", JSON.stringify({ format: "excalidraw", version: 2, nodes: [] })],
      ["future.rcanvas.json", JSON.stringify({ format: "ronin-canvas", version: 99, layers: [], nodes: [], edges: [] })],
      ["huge-text.rcanvas.json", JSON.stringify({ format: "ronin-canvas", version: 1, meta: {}, layers: [{ id: "l", name: "L", visible: true, locked: false }], nodes: [{ id: "n", type: "box", layer: "l", x: 0, y: 0, w: 10, h: 10, text: "x".repeat(300_000) }], edges: [] })],
    ];
    for (const [name, text] of bad) {
      const file = join(downloads, name);
      writeFileSync(file, text);
      await chooseFile(page, () => page.getByRole("button", { name: "Open a drawing file" }).click(), file);
      await page.waitForFunction(() => document.querySelector(".notice:not([hidden])")?.textContent?.includes("was not opened"), null, { timeout: 5000 });
      assert.match(await noticeText(page), /was not opened: .+The open drawing was not changed/);
      assert.deepEqual(await counts(page), before, `${name} must not change the drawing`);
      await page.getByRole("button", { name: "Dismiss message" }).click();
    }
    assertClean(s);
    });
  });

  it("Previous leaves both autosaves as they are when the previous one cannot be read", async () => {
    await session(browser, {}, async (s) => {
      const { page } = s;
      const p = await hostPoint(page, 160, 140);
      await page.mouse.dblclick(p.x, p.y);
      await page.keyboard.type("Open now");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.querySelector(".st-save")?.textContent?.startsWith("Saved in this browser"), null, { timeout: 5000 });
      await putRecord(page, "previous", { json: "{broken", title: "Damaged", savedAt: new Date().toISOString() });
      const current = await storedJson(page, "current");
      assert.match(current, /Open now/);
      await page.getByRole("button", { name: "Restore the previous drawing" }).click();
      await page.waitForFunction(() => document.querySelector(".notice:not([hidden])")?.textContent?.includes("could not be read"), null, { timeout: 5000 });
      // Before the review fix (wave 2) the records were swapped first, so "{broken" became current and the
      // next New or Open archived it over the only stored copy of the open drawing.
      assert.equal(await storedJson(page, "current"), current);
      assert.equal(await storedJson(page, "previous"), "{broken");
      assert.equal(await inApp(page, (app) => [...app.store.nodes.values()].map((n) => n.text).join()), "Open now");
      assert.match(await noticeText(page), /The previous drawing could not be read \(.+\)\. Nothing was changed\./);
      assertClean(s);
    });
  });

  it("keeps an autosave written by a newer version: the tab says so, does not autosave and never writes over it", async () => {
    await session(browser, {}, async (s) => {
      const { page } = s;
      assert.equal(await page.locator(".st-save").textContent(), "", "nothing waits to be autosaved");
      const newer = JSON.stringify({ format: "ronin-canvas", version: 2, meta: { title: "From a newer build" }, layers: [], nodes: [], edges: [] });
      await putRecord(page, "current", { json: newer, title: "From a newer build", savedAt: new Date().toISOString() });
      await page.reload();
      await page.waitForSelector("html[data-ready]");
      const startNotice = await noticeText(page);
      const startState = await page.locator(".st-save").textContent();
      // Edits, New and Previous leave the stored drawing alone. Before the review fix (wave 2) the first edit
      // was autosaved over it.
      const p = await hostPoint(page, 160, 140);
      await page.mouse.dblclick(p.x, p.y);
      await page.keyboard.type("Not written over it");
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "New drawing" }).click();
      await page.getByRole("button", { name: "Restore the previous drawing" }).click();
      const previousNotice = await noticeText(page);
      await page.waitForTimeout(1500); // the autosave delay is 800 ms
      assert.equal(await storedJson(page, "current"), newer);
      assert.equal(await storedJson(page, "previous"), null);
      assert.match(startNotice, /written by a newer Ronin Canvas \(format version 2\).+It is kept as it is: this tab does not autosave/);
      assert.equal(startState, "Autosave off");
      assert.match(previousNotice, /This tab does not autosave/);
      assertClean(s);
    });
  });

  it("keeps a damaged autosave aside before anything is autosaved over it", async () => {
    await session(browser, {}, async (s) => {
      const { page } = s;
      const earlier = JSON.stringify({ format: "ronin-canvas", version: 1, meta: { title: "Earlier drawing" }, layers: [{ id: "l", name: "Drawing", visible: true, locked: false }], nodes: [{ id: "n", type: "box", layer: "l", x: 0, y: 0, w: 160, h: 80, text: "Earlier" }], edges: [] });
      await putRecord(page, "previous", { json: earlier, title: "Earlier drawing", savedAt: new Date().toISOString() });
      await putRecord(page, "current", { json: "{damaged", title: "Damaged", savedAt: new Date().toISOString() });
      await page.reload();
      await page.waitForSelector("html[data-ready]");
      const notice = await noticeText(page);
      await waitUntil(page, (app) => app.store.nodes.size === 1, null, { what: "the previous drawing" });
      // Opening the previous drawing is autosaved 800 ms later, and so is the first edit.
      await page.keyboard.press("b");
      const p = await hostPoint(page, 80, 80);
      await page.mouse.click(p.x, p.y);
      await page.keyboard.type("After the notice");
      await page.keyboard.press("Enter");
      let current = "";
      for (let i = 0; i < 50 && !current.includes("After the notice"); i++) {
        await page.waitForTimeout(100);
        current = (await storedJson(page, "current")) ?? "";
      }
      assert.match(current, /After the notice/);
      // Before 0.1.2 nothing kept it: that autosave wrote over the only copy.
      assert.equal(await storedJson(page, "damaged"), "{damaged");
      assert.match(notice, /The autosaved drawing could not be read \(.+\)\. The previous autosave was opened instead\. The unreadable record is kept in this browser's storage as "damaged"/);
      assertClean(s);
    });
  });
});

describe("Mermaid import", () => {
  it("imports a flowchart from the drawer and shows errors with line and column", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    await page.getByRole("button", { name: "Import Mermaid" }).first().click();
    const source = page.getByRole("textbox", { name: "Mermaid source" });
    await source.fill("flowchart LR\n  subgraph edge [Edge]\n    LB[Load balancer] --> GW{{Gateway}}\n  end\n  GW -->|REST| SVC[(Orders DB)]\n  GW -.-> AUTH([Auth])");
    await page.waitForFunction(() => document.querySelector(".mm-status")?.textContent?.startsWith("Flowchart: 4 nodes, 3 links, 1 frames"), null, { timeout: 5000 });
    await page.getByRole("button", { name: "Insert the diagram" }).click();
    await waitUntil(page, (app) => app.store.nodes.size === 5, null, { what: "imported nodes" });
    const types = await inApp(page, (app) => [...app.store.nodes.values()].map((n) => `${n.type}:${n.data.shape ?? ""}:${n.text}`).sort());
    assert.deepEqual(types, ["box:cylinder:Orders DB", "box:hexagon:Gateway", "box:rect:Load balancer", "box:stadium:Auth", "frame::Edge"]);
    assert.equal((await counts(page)).edges, 3);
    // One undo step removes the whole import.
    await page.keyboard.press("Control+z");
    assert.deepEqual(await counts(page), { nodes: 0, edges: 0 });

    // A syntax error is reported with its position and nothing is inserted.
    await page.getByRole("button", { name: "Import Mermaid" }).first().click();
    await source.fill("flowchart TD\n  A --> B ]");
    await page.waitForFunction(() => document.querySelector(".mm-status.bad"), null, { timeout: 5000 });
    assert.match(await page.locator(".mm-status").textContent(), /line 2, column 11/);
    await page.getByRole("button", { name: "Insert the diagram" }).click();
    assert.deepEqual(await counts(page), { nodes: 0, edges: 0 });
    // Unsupported diagram types are named.
    await source.fill("pie title Pets\n  \"Dogs\" : 3");
    await page.waitForFunction(() => document.querySelector(".mm-status")?.textContent?.includes("not supported"), null, { timeout: 5000 });
    assertClean(s);
    });
  });

  it("imports a sequence diagram file through Load .mmd", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    await page.getByRole("button", { name: "Import Mermaid" }).first().click();
    await chooseFile(page, () => page.getByRole("button", { name: "Load a Mermaid file" }).click(), join(root, "examples", "mermaid", "autosave-sequence.mmd"));
    await page.waitForFunction(() => document.querySelector(".mm-status")?.textContent?.startsWith("Sequence diagram: 4 participants, 7 messages"), null, { timeout: 5000 });
    await page.getByRole("textbox", { name: "Mermaid source" }).focus();
    await page.keyboard.press("Control+Enter");
    await waitUntil(page, (app) => app.store.edges.size === 7, null, { what: "messages" });
    assert.equal(await inApp(page, (app) => [...app.store.nodes.values()].filter((n) => n.type === "lifeline").length), 4);
    assertClean(s);
    });
  });

  // 0.1.1 ran the drawer's check, dagre layout included, on the page's main thread after every pause in
  // typing, and Insert ran it again (wave-2 review: 4.7 s for 2,999 nodes in 10 subgraphs). On 0.1.1 this
  // test fails at its first assertion: the check of these 1,500 nodes is one main-thread task of over a
  // second.
  it("checks a large chart in the worker without blocking the page; a newer source stops the older check; Insert reuses the check", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    await page.getByRole("button", { name: "Import Mermaid" }).first().click();
    await page.waitForFunction(() => document.querySelector(".mm-status")?.textContent?.startsWith("Flowchart:"), null, { timeout: 10000 });
    await page.evaluate(() => {
      window.__longTasks = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__longTasks.push(Math.round(e.duration));
      }).observe({ type: "longtask" });
    });
    const longest = () => page.evaluate(() => Math.max(0, ...window.__longTasks));
    // A paste as the page sees one: the text box's value and the input event a paste sends.
    const paste = (text) =>
      page.evaluate((t) => {
        const box = document.querySelector(".mm-source");
        box.value = t;
        box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
      }, text);
    const big = generateFlowchart({ nodes: 1500, subgraphs: 10 });
    await paste(big.source);
    await page.waitForFunction(() => document.querySelector(".mm-status")?.textContent?.startsWith("Flowchart: 1500 nodes, 1499 links, 10 frames"), null, { timeout: 60000 });
    let worst = await longest();
    assert.ok(worst < 200, `the check blocked the page: its longest main-thread task took ${worst} ms`);

    // While the check of one source runs in the worker, a newer source stops it.
    await paste(`${big.source}\n  n1499 --> extra[Extra]`);
    await waitUntil(page, (app) => app.mermaidJobs.busy, null, { what: "the check of the changed source" });
    await paste(`${big.source}\n  n1499 --> extra[Extra]\n  extra --> more[More]`);
    await page.waitForFunction(() => document.querySelector(".mm-status")?.textContent?.startsWith("Flowchart: 1502 nodes, 1501 links, 10 frames"), null, { timeout: 60000 });
    const checked = await inApp(page, (app) => ({ ...app.mermaidJobs.stats }));
    assert.equal(checked.cancelled, 1, "the older check was stopped");
    assert.equal(checked.mainThread, 0, "every check ran in the worker");
    assert.equal(checked.workers, 2, "the stopped check's worker was replaced");

    // Insert takes the check's result: no new job, and no long task while 1,512 nodes go in.
    await page.getByRole("button", { name: "Insert the diagram" }).click();
    await waitUntil(page, (app) => app.store.nodes.size === 1512, null, { what: "the inserted chart" });
    const inserted = await inApp(page, (app) => ({ ...app.mermaidJobs.stats }));
    assert.equal(inserted.started, checked.started, "Insert started no job of its own");
    assert.equal(inserted.reused, checked.reused + 1, "Insert reused the check");
    await page.waitForTimeout(1200); // the drawing, connector routing and the autosave (0.8 s after a change)
    worst = await longest();
    assert.ok(worst < 200, `the longest main-thread task took ${worst} ms`);
    assert.equal(await inApp(page, (app) => app.store.edges.size), 1501);
    assertClean(s);
    });
  });

  it("lays out in the worker exactly as on the main thread, with the page's own fonts", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    const read = (name) => readFileSync(join(root, "examples", "mermaid", name), "utf8");
    const sources = {
      modules: read("ronin-canvas-modules.mmd"),
      swarm: read("ronin-swarm-architecture.mmd"),
      sequence: read("autosave-sequence.mmd"),
      labels: 'flowchart LR\n  A["A label long enough to wrap onto a second line"] -->|"an edge label"| B(Rounded)\n  B -.->|dotted| C{Decision?}\n  C ==> D[[Subroutine]]\n  subgraph S [A subgraph title, also measured]\n    D\n  end',
      generated: generateFlowchart({ nodes: 300, subgraphs: 3 }).source,
    };
    const out = await inApp(page, async (app, srcs) => {
      // Edge ids are random (newId); everything else must match to the last unit.
      const strip = (r) => JSON.stringify({ ...r, fragment: { ...r.fragment, edges: r.fragment.edges.map(({ id, ...e }) => e) } });
      const res = {};
      for (const [k, src] of Object.entries(srcs)) {
        const main = strip(app.parseMermaid(src));
        const jobs = app.newMermaidJobs();
        const worker = strip(await jobs.run(src));
        res[k] = { same: main === worker, chars: main.length, ...jobs.stats };
        jobs.dispose();
      }
      return res;
    }, sources);
    for (const [k, r] of Object.entries(out)) {
      assert.ok(r.same, `${k}: the worker's layout differs from the main thread's`);
      assert.equal(r.workers, 1, `${k}: ran in a worker`);
      assert.equal(r.mainThread, 0, `${k}: nothing ran on the main thread`);
    }
    assertClean(s);
    });
  });

  it("hands a chart whose layout needs more stack than a worker has back to the page", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    // A plain chain of 1,500 nodes: dagre recurses along it. In Chrome 159 a worker's stack overflowed from
    // about 1,000 nodes, the page's from about 2,100 (0.1.1 imported this chain on the page).
    const chain = ["flowchart TD", ...Array.from({ length: 1499 }, (_, i) => `  n${i} --> n${i + 1}`)].join("\n");
    const r = await inApp(page, async (app, src) => {
      const jobs = app.newMermaidJobs();
      const result = await jobs.run(src);
      const out = { nodes: result.stats.nodes, warnings: result.warnings.length, ...jobs.stats };
      jobs.dispose();
      return out;
    }, chain);
    assert.equal(r.nodes, 1500);
    assert.equal(r.warnings, 0, "laid out as on the page, not flattened");
    assert.equal(r.deep, 1, "the worker handed it back");
    assert.equal(r.mainThread, 1);
    assertClean(s);
    });
  });
});

describe("export", () => {
  it("exports a well-formed SVG with text escaped, a PNG at the chosen scale, and refuses oversized PNGs", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    const p = await hostPoint(page, 160, 140);
    await page.mouse.dblclick(p.x, p.y);
    const hostile = `<script>alert(1)</script> & "q" ]]> <img src=${CANARY}/label.png>`;
    await page.keyboard.type(hostile);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");

    await page.keyboard.press("Control+e");
    const dialog = page.locator("dialog.export-dialog");
    await dialog.waitFor({ state: "visible" });
    const svg = await download(page, () => dialog.getByRole("button", { name: "Export" }).click());
    assert.match(svg.name, /\.svg$/);
    const check = await page.evaluate((text) => {
      const doc = new DOMParser().parseFromString(text, "image/svg+xml");
      return {
        error: doc.querySelector("parsererror")?.textContent ?? null,
        root: doc.documentElement.nodeName,
        scripts: doc.querySelectorAll("script").length,
        images: doc.querySelectorAll("image").length,
        foreign: doc.querySelectorAll("foreignObject").length,
        handlers: [...doc.querySelectorAll("*")].some((el) => [...el.attributes].some((a) => a.name.startsWith("on"))),
        text: doc.documentElement.textContent,
      };
    }, svg.text());
    assert.equal(check.error, null);
    assert.equal(check.root, "svg");
    assert.equal(check.scripts, 0);
    assert.equal(check.images, 0);
    assert.equal(check.foreign, 0);
    assert.equal(check.handlers, false);
    assert.ok(check.text.includes("<script>alert(1)</script>"), "the label is kept as text");

    // PNG: 64x is refused before any pixels are made; 2x exports with the expected size.
    await page.keyboard.press("Control+e");
    await dialog.getByLabel("PNG (image)").check();
    const scale = dialog.locator("#ex-scale");
    await scale.fill("64");
    await page.waitForFunction(() => document.querySelector(".ex-size")?.textContent?.startsWith("Cannot export"), null, { timeout: 3000 });
    assert.equal(await dialog.getByRole("button", { name: "Export" }).isDisabled(), true);
    await scale.fill("0");
    await page.waitForFunction(() => document.querySelector(".ex-size")?.textContent === "Cannot export: the scale must be between 0.01 and 64", null, { timeout: 3000 });
    // A fractional scale is allowed (the input has no step).
    await scale.fill("2");
    const expected = await page.locator(".ex-size").textContent();
    const png = await download(page, () => dialog.getByRole("button", { name: "Export" }).click());
    const bytes = png.bytes();
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    const w = bytes.readUInt32BE(16);
    const h = bytes.readUInt32BE(20);
    assert.equal(`${w.toLocaleString("en")} × ${h.toLocaleString("en")} pixels`, expected);
    assertClean(s);
    });
  });

  it("reports an export that fails for a reason of the browser's and keeps the dialog open", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    const p = await hostPoint(page, 160, 140);
    await page.mouse.dblclick(p.x, p.y);
    await page.keyboard.type("Box");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    // Not one of the export's own checks (ExportError): the browser cannot encode the canvas.
    await page.evaluate(() => {
      HTMLCanvasElement.prototype.toBlob = function () {
        throw new DOMException("the canvas could not be encoded", "EncodingError");
      };
    });
    await page.keyboard.press("Control+e");
    const dialog = page.locator("dialog.export-dialog");
    await dialog.waitFor({ state: "visible" });
    await dialog.getByLabel("PNG (image)").check();
    await dialog.getByRole("button", { name: "Export" }).click();
    // Before 0.1.2 the error escaped as an unhandled rejection: no notice, only a page error.
    await page.waitForFunction(() => document.querySelector(".notice:not([hidden])")?.textContent?.includes("Export failed"), null, { timeout: 5000 });
    assert.match(await noticeText(page), /Export failed: the canvas could not be encoded\. Nothing was saved\./);
    assert.equal(await dialog.isVisible(), true, "the dialog stays open");
    assertClean(s);
    });
  });
});

describe("layers", () => {
  it("adds a layer, hides it, locks it, reorders it, and a locked layer ignores clicks", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    await page.getByRole("button", { name: "Add a layer" }).click();
    assert.equal(await inApp(page, (app) => app.store.layers.length), 2);
    // Draw a box on the new (active) layer.
    await page.keyboard.press("b");
    const p = await hostPoint(page, 180, 150);
    await page.mouse.click(p.x, p.y);
    const layerId = await inApp(page, (app) => [...app.store.nodes.values()][0].layer);
    assert.equal(layerId, await inApp(page, (app) => app.store.layers[1].id));
    await page.keyboard.press("Escape");
    // Lock: clicking the box no longer selects it.
    await page.getByRole("button", { name: "Lock layer Layer 2" }).click();
    await page.mouse.click(p.x + 20, p.y + 10);
    assert.equal(await inApp(page, (app) => app.selection.nodes.length), 0);
    // Hide: the node is not drawn (the renderer reports nothing drawn) and the row is marked.
    await page.getByRole("button", { name: "Hide layer Layer 2" }).click();
    await waitUntil(page, (app) => app.renderer.lastStats.nodes === 0, null, { what: "hidden layer not drawn" });
    // The layers panel is refreshed on the next animation frame.
    await page.waitForSelector(".layer-row.hidden-layer", { timeout: 5000 });
    assert.equal(await page.locator(".layer-row.hidden-layer").count(), 1);
    // Reorder: move it below the first layer; undo restores the order.
    await page.getByRole("button", { name: 'Move layer "Layer 2" down' }).click();
    assert.equal(await inApp(page, (app) => app.store.layers[0].name), "Layer 2");
    await page.keyboard.press("Control+z");
    assert.equal(await inApp(page, (app) => app.store.layers[1].name), "Layer 2");
    assertClean(s);
    });
  });
});

describe("plugins and notes", () => {
  it("feeds the service-status node from a JSON file and rejects a bad one", async () => {
    await session(browser, { hash: "#example=plugin" }, async (s) => {
    const { page } = s;
    await waitUntil(page, (app) => [...app.store.nodes.values()].some((n) => n.type === "example.service-status"), null, { what: "plugin node" });
    const id = await inApp(page, (app) => [...app.store.nodes.values()].find((n) => n.type === "example.service-status").id);
    await inApp(page, (app, nid) => app.selection.set([nid]), id);
    await page.getByRole("button", { name: "Clear data" }).click();
    assert.equal(await inApp(page, (app, nid) => (app.store.nodes.get(nid).data.services ?? []).length, id), 0);
    await chooseFile(page, () => page.getByRole("button", { name: "Load status JSON…" }).click(), join(root, "examples", "plugins", "service-status", "status.fixture.json"));
    await waitUntil(page, (app, nid) => (app.store.nodes.get(nid).data.services ?? []).length === 5, id, { what: "status data" });
    assert.equal(await inApp(page, (app, nid) => app.store.nodes.get(nid).data.fixture, id), true);
    const bad = join(downloads, "bad-status.json");
    writeFileSync(bad, JSON.stringify({ services: [{ name: "x", status: "exploded" }] }));
    await chooseFile(page, () => page.getByRole("button", { name: "Load status JSON…" }).click(), bad);
    await page.waitForFunction(() => document.querySelector(".notice:not([hidden])"), null, { timeout: 5000 });
    assert.match(await noticeText(page), /status/i);
    assert.equal(await inApp(page, (app, nid) => (app.store.nodes.get(nid).data.services ?? []).length, id), 5);
    assertClean(s);
    });
  });

  it("never fetches what notes, labels or imports point at", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    const md = `# Links\n\n![pixel](${CANARY}/md-image.png)\n\n[link](${CANARY}/md-link) <img src="${CANARY}/md-html.png"> <iframe src="${CANARY}/frame"></iframe>`;
    await inApp(page, (app, text) => {
      const n = app.createAt("note", { x: 0, y: 0 }, { x: 0, y: 0, w: 320, h: 220 });
      app.setNodeText(n.id, text);
    }, md);
    await page.getByRole("button", { name: "Import Mermaid" }).first().click();
    await page.getByRole("textbox", { name: "Mermaid source" }).fill(`flowchart LR\n  A["<img src='${CANARY}/mm.png'>"] --> B[<a href='${CANARY}/mm-link'>x</a>]`);
    await page.getByRole("button", { name: "Insert the diagram" }).click();
    // Insert waits for the worker's layout: the export below must hold the imported labels.
    await waitUntil(page, (app) => app.store.nodes.size === 3, null, { what: "the imported nodes" });
    await page.keyboard.press("Control+e");
    await download(page, () => page.locator("dialog.export-dialog").getByRole("button", { name: "Export" }).click());
    await page.waitForTimeout(500);
    assert.deepEqual(canary.hits, [], "the canary server was never contacted");
    assertClean(s);
    });
  });

  it("holds a worker started from a blob: URL to the page's connect-src 'none'", async () => {
    // Since 0.1.2 the policy allows workers from blob: URLs (the Mermaid check). Such a worker inherits the
    // page's policy: one made here, from the test, cannot reach the canary server either.
    await session(browser, {}, async (s) => {
    const { page } = s;
    const outcome = await page.evaluate((url) => new Promise((resolve) => {
      const code = `fetch(${JSON.stringify(url)}).then(() => postMessage("fetched"), (e) => postMessage("refused: " + e.name))`;
      const w = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
      w.onmessage = (e) => {
        w.terminate();
        resolve(e.data);
      };
    }), `${CANARY}/from-a-worker`);
    assert.equal(outcome, "refused: TypeError");
    await page.waitForTimeout(300);
    assert.deepEqual(canary.hits, [], "the canary server was never contacted");
    // The browser reports the refused request as a policy violation, nothing else.
    assert.ok(s.problems.every((p) => /Content Security Policy|connect-src/.test(p)), JSON.stringify(s.problems));
    assert.deepEqual(s.outside, []);
    });
  });
});

describe("tools", () => {
  it("places a note, a code block, text and a lifeline by hand, draws a frame, and a box placed in the frame moves with it", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    const place = async (key, x, y, text) => {
      await page.keyboard.press(key);
      const p = await hostPoint(page, x, y);
      await page.mouse.click(p.x, p.y);
      await page.keyboard.type(text);
      await page.keyboard.press("Escape"); // commits the text
      await page.keyboard.press("Escape"); // clears the selection
    };
    await place("n", 140, 120, "# Plan\n\n- [x] draw");
    await place("k", 520, 120, "SELECT 1;");
    await place("t", 760, 560, "Free text");
    await place("l", 960, 120, "Client");
    const typed = await inApp(page, (app) => [...app.store.nodes.values()].map((n) => [n.type, n.text]).sort());
    assert.deepEqual(typed, [["code", "SELECT 1;"], ["lifeline", "Client"], ["note", "# Plan\n\n- [x] draw"], ["text", "Free text"]]);

    // A frame is drawn by dragging; a box placed inside it becomes its child and moves with it.
    await page.keyboard.press("f");
    const a = await hostPoint(page, 100, 320);
    const b = await hostPoint(page, 500, 720);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
    const frame = await inApp(page, (app) => [...app.store.nodes.values()].find((n) => n.type === "frame"));
    assert.ok(frame && Math.abs(frame.w - 400) <= 10 && Math.abs(frame.h - 400) <= 10, `frame ${JSON.stringify(frame && [frame.w, frame.h])}`);
    await page.keyboard.press("Escape");
    await page.keyboard.press("b");
    const c = await hostPoint(page, 300, 520);
    await page.mouse.click(c.x, c.y);
    await page.keyboard.type("Inside");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    const box = () => inApp(page, (app) => [...app.store.nodes.values()].find((n) => n.text === "Inside"));
    const b0 = await box();
    assert.equal(b0.parent, frame.id);
    await inApp(page, (app, id) => app.selection.set([id]), frame.id);
    await page.keyboard.press("ArrowRight");
    assert.equal((await box()).x, b0.x + 10, "the frame carries its box");
    await page.keyboard.press("Control+z");
    assert.equal((await box()).x, b0.x);
    assertClean(s);
    });
  });
});

describe("inspector", () => {
  it("edits the title block, a connector's route, line, marker and label, reverses it, and aligns two boxes", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    // Nothing selected: the sheet inspector edits the title block.
    const title = page.locator("#f-meta_title");
    await title.fill("Pump station");
    await title.press("Enter");
    assert.equal(await inApp(page, (app) => app.store.meta.title), "Pump station");
    // Panels and the title block are refreshed on the next animation frame.
    await page.waitForFunction(() => document.querySelector(".title-block")?.textContent?.includes("Pump station"), null, { timeout: 5000 });
    await page.locator("#canvas").focus(); // keys go to the drawing again, not to the title field

    for (const [x, y, label] of [[160, 140, "Intake"], [560, 200, "Filter"]]) {
      await page.keyboard.press("b");
      const p = await hostPoint(page, x, y);
      await page.mouse.click(p.x, p.y);
      await page.keyboard.type(label);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
    }
    await page.keyboard.press("Control+a");
    await page.keyboard.press("c"); // connects the two selected boxes and selects the new connector
    const edge = () => inApp(page, (app) => {
      const e = [...app.store.edges.values()][0];
      const name = (id) => app.store.nodes.get(id).text;
      return { route: e.route, line: e.line, start: e.startMarker, end: e.endMarker, label: e.label, from: name(e.from.node), to: name(e.to.node) };
    });
    const e0 = await edge();
    await page.locator("#f-edge_route").selectOption("curved");
    await page.locator("#f-edge_line").selectOption("dashed");
    await page.locator("#f-edge_end").selectOption("circle");
    await page.locator("#f-edge_label").fill("raw water");
    await page.locator("#f-edge_label").press("Enter");
    const e1 = await edge();
    assert.deepEqual([e1.route, e1.line, e1.end, e1.label], ["curved", "dashed", "circle", "raw water"]);
    await page.getByRole("button", { name: "Reverse the direction" }).click();
    const e2 = await edge();
    assert.deepEqual([e2.from, e2.to, e2.start, e2.end], [e1.to, e1.from, e1.end, e1.start]);
    // Undo walks back one inspector change at a time.
    await page.keyboard.press("Control+z");
    assert.deepEqual(await edge(), e1);
    for (let i = 0; i < 4; i++) await page.keyboard.press("Control+z");
    assert.deepEqual(await edge(), e0);

    // Two boxes selected: Align Top gives them the same top edge.
    await inApp(page, (app) => app.selection.set([...app.store.nodes.keys()]));
    await page.getByRole("button", { name: "Align Top" }).click();
    const tops = await inApp(page, (app) => [...app.store.nodes.values()].map((n) => n.y));
    assert.equal(new Set(tops).size, 1, `tops ${tops}`);
    assertClean(s);
    });
  });
});

describe("export options", () => {
  it("exports the selection only, with or without the title block, fonts and background, as SVG, PNG and JSON", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    for (const [x, label] of [[520, "Leave"], [160, "Keep"]]) {
      await page.keyboard.press("b");
      const p = await hostPoint(page, x, 140);
      await page.mouse.click(p.x, p.y);
      await page.keyboard.type(label);
      await page.keyboard.press("Enter");
    }
    // "Keep" was placed last and is still selected.
    assert.deepEqual(await inApp(page, (app) => app.selection.nodes.map((id) => app.store.nodes.get(id).text)), ["Keep"]);
    const dialog = page.locator("dialog.export-dialog");
    const open = async () => {
      await page.keyboard.press("Control+e");
      await dialog.waitFor({ state: "visible" });
    };
    const parseSvg = (text) => page.evaluate((t) => {
      const doc = new DOMParser().parseFromString(t, "image/svg+xml");
      const first = doc.documentElement.firstElementChild;
      return {
        error: doc.querySelector("parsererror")?.textContent ?? null,
        text: doc.documentElement.textContent,
        fonts: (doc.querySelector("style")?.textContent ?? "").includes("@font-face"),
        titleBlock: doc.querySelector("[data-title-block]") !== null,
        background: [...doc.documentElement.children].some((el) => el.tagName === "rect" && /^#(E2E7DF|EEF1EA)$/i.test(el.getAttribute("fill") ?? "")),
        firstTag: first?.tagName ?? null,
      };
    }, text);

    // Defaults: the whole drawing, title block, embedded fonts, vellum background.
    await open();
    const full = await parseSvg((await download(page, () => dialog.getByRole("button", { name: "Export" }).click())).text());
    assert.equal(full.error, null);
    assert.ok(full.text.includes("Keep") && full.text.includes("Leave"));
    assert.deepEqual([full.fonts, full.titleBlock, full.background], [true, true, true]);

    // Selection only, no title block, no fonts, transparent.
    await open();
    await dialog.getByLabel("Selection only").check();
    await dialog.getByLabel("Title block").uncheck();
    await dialog.getByLabel("Embed fonts in SVG (about 120 KB)").uncheck();
    await dialog.locator("#ex-bg").selectOption("none");
    const bare = await parseSvg((await download(page, () => dialog.getByRole("button", { name: "Export" }).click())).text());
    assert.equal(bare.error, null);
    assert.ok(bare.text.includes("Keep") && !bare.text.includes("Leave"), "only the selection");
    assert.deepEqual([bare.fonts, bare.titleBlock, bare.background], [false, false, false]);

    // PNG of the selection on a transparent background, at scale 1: the size the dialog announced, clear corners.
    await open();
    await dialog.getByLabel("PNG (image)").check();
    await dialog.locator("#ex-scale").fill("1");
    const announced = (await dialog.locator(".ex-size").textContent()).match(/([\d,]+) × ([\d,]+)/).slice(1).map((v) => Number(v.replace(/,/g, "")));
    const png = await download(page, () => dialog.getByRole("button", { name: "Export" }).click());
    const px = await page.evaluate(async (bytes) => {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext("2d");
      g.drawImage(bmp, 0, 0);
      return { w: bmp.width, h: bmp.height, cornerAlpha: g.getImageData(0, 0, 1, 1).data[3] };
    }, [...png.bytes()]);
    assert.deepEqual([px.w, px.h], announced);
    assert.equal(px.cornerAlpha, 0, "transparent background");

    // JSON of the selection: a drawing file holding only "Keep".
    await open();
    await dialog.getByLabel("JSON (Ronin Canvas file)").check();
    const json = await download(page, () => dialog.getByRole("button", { name: "Export" }).click());
    assert.match(json.name, /-selection\.rcanvas\.json$/);
    assert.deepEqual(JSON.parse(json.text()).nodes.map((n) => n.text), ["Keep"]);
    assertClean(s);
    });
  });

  it("exports a selection of 29,850 nodes as JSON in linear time, keeping only the parents it exports", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    // 300 frames of 99 boxes, opened as a file. Selected: frames 0 to 149 (their boxes come with them) and
    // the boxes of frames 150 to 299 without their frames.
    const picked = await inApp(page, async (app) => {
      const nodes = [];
      for (let f = 0; f < 300; f++) {
        const fx = (f % 20) * 2200;
        const fy = Math.floor(f / 20) * 1500;
        nodes.push({ id: `f${f}`, type: "frame", layer: "l", x: fx, y: fy, w: 2100, h: 1400, text: `Frame ${f}` });
        for (let i = 0; i < 99; i++) nodes.push({ id: `f${f}b${i}`, type: "box", layer: "l", parent: `f${f}`, x: fx + 20 + (i % 11) * 180, y: fy + 60 + Math.floor(i / 11) * 140, w: 140, h: 80, text: `Box ${f}.${i}` });
      }
      const text = JSON.stringify({ format: "ronin-canvas", version: 1, meta: { title: "Large selection" }, layers: [{ id: "l", name: "Drawing", visible: true, locked: false }], nodes, edges: [] });
      await app.openFileObject(new File([text], "large.rcanvas.json", { type: "application/json" }));
      const ids = [];
      for (let f = 0; f < 300; f++) {
        if (f < 150) ids.push(`f${f}`);
        else for (let i = 0; i < 99; i++) ids.push(`f${f}b${i}`);
      }
      app.selection.set(ids);
      return { nodes: app.store.nodes.size, selected: app.selection.nodes.length };
    });
    assert.deepEqual(picked, { nodes: 30000, selected: 150 + 150 * 99 });
    const file = await download(page, () =>
      inApp(page, async (app) => {
        const t0 = performance.now();
        await app.exportFile("json", { selectionOnly: true, titleBlock: true, background: "vellum", embedFonts: false, scale: 1 });
        window.__exportMs = performance.now() - t0;
      }),
    );
    const ms = await page.evaluate(() => window.__exportMs);
    const doc = JSON.parse(file.text());
    assert.equal(doc.nodes.length, 150 + 150 * 99 * 2);
    const wrong = doc.nodes.filter((n) => {
      const f = /^f(\d+)b/.exec(n.id);
      if (!f) return n.parent !== null;
      return Number(f[1]) < 150 ? n.parent !== `f${f[1]}` : n.parent !== null;
    });
    assert.deepEqual(wrong.slice(0, 3), [], "a box keeps its frame only when the frame is exported too");
    // 0.1.1 searched the node list for each node's parent: 2.1 s for this selection in Chrome 159.
    console.log(`  JSON export of the selection: ${Math.round(ms)} ms`);
    assert.ok(ms < 1000, `the export took ${Math.round(ms)} ms`);
    assertClean(s);
    });
  });
});

describe("resize, pan and zoom", () => {
  it("resizes with a handle as one undo step, pans with the wheel, and zooms with Ctrl+wheel and the keys", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    await page.keyboard.press("b");
    const p = await hostPoint(page, 200, 160);
    await page.mouse.click(p.x, p.y);
    await page.keyboard.type("Resize me");
    await page.keyboard.press("Enter");
    const rect = () => inApp(page, (app) => {
      const n = [...app.store.nodes.values()][0];
      return { x: n.x, y: n.y, w: n.w, h: n.h };
    });
    const r0 = await rect();
    // Drag the south-east handle of the selected box 80 px right and 40 px down (100% zoom).
    const se = await toScreen(page, r0.x + r0.w, r0.y + r0.h);
    await page.mouse.move(se.x, se.y);
    await page.mouse.down();
    await page.mouse.move(se.x + 80, se.y + 40, { steps: 6 });
    await page.mouse.up();
    const r1 = await rect();
    assert.equal(r1.x, r0.x);
    assert.equal(r1.y, r0.y);
    assert.ok(Math.abs(r1.w - (r0.w + 80)) <= 10 && Math.abs(r1.h - (r0.h + 40)) <= 10, `resized to ${r1.w} x ${r1.h} from ${r0.w} x ${r0.h}`);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await rect(), r0);
    await page.keyboard.press("Escape");

    const view = () => inApp(page, (app) => {
      const v = app.renderer.view;
      return { x: v.x, y: v.y, zoom: v.zoom };
    });
    const worldUnder = (pt) => inApp(page, (app, q) => {
      const r = app.host.getBoundingClientRect();
      const v = app.renderer.view;
      return { x: v.x + (q.x - r.left) / v.zoom, y: v.y + (q.y - r.top) / v.zoom };
    }, pt);
    const c = await hostPoint(page, 600, 420);
    await page.mouse.move(c.x, c.y);
    const v0 = await view();
    await page.mouse.wheel(0, 120);
    await waitUntil(page, (app, y) => app.renderer.view.y !== y, v0.y, { what: "wheel pan" });
    const v1 = await view();
    assert.ok(Math.abs(v1.y - v0.y - 120 / v0.zoom) < 0.01 && v1.x === v0.x && v1.zoom === v0.zoom, `wheel pan ${JSON.stringify([v0, v1])}`);

    // Ctrl+wheel zooms in about the pointer: the drawing point under it stays under it.
    const under = await worldUnder(c);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -200);
    await page.keyboard.up("Control");
    await waitUntil(page, (app, z) => app.renderer.view.zoom > z, v1.zoom, { what: "Ctrl+wheel zoom" });
    const stay = await worldUnder(c);
    assert.ok(Math.abs(stay.x - under.x) < 0.01 && Math.abs(stay.y - under.y) < 0.01, "the point under the pointer stays put");

    // Keys: 0 is 100%, - zooms out by 0.8, + zooms in by 1.25.
    await page.keyboard.press("0");
    assert.equal((await view()).zoom, 1);
    await page.keyboard.press("-");
    assert.ok(Math.abs((await view()).zoom - 0.8) < 1e-9);
    await page.keyboard.press("+");
    assert.ok(Math.abs((await view()).zoom - 1) < 1e-9);
    assertClean(s);
    });
  });
});

describe("images, clipboard and dropped files", () => {
  it("places a picked PNG as an image node that is drawn, saved and exported, and refuses a broken image", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    // Test data made here: a 30 x 20 PNG of one colour, encoded by the page's own canvas.
    const bytes = await page.evaluate(async () => {
      const c = document.createElement("canvas");
      c.width = 30;
      c.height = 20;
      const g = c.getContext("2d");
      g.fillStyle = "#2f6f4f";
      g.fillRect(0, 0, 30, 20);
      const blob = await new Promise((r) => c.toBlob(r, "image/png"));
      return [...new Uint8Array(await blob.arrayBuffer())];
    });
    const png = join(downloads, "test-image-30x20.png");
    writeFileSync(png, Buffer.from(bytes));

    await page.keyboard.press("i");
    const p = await hostPoint(page, 200, 160); // clear of the empty-sheet panel in the middle
    await chooseFile(page, () => page.mouse.click(p.x, p.y), png);
    await waitUntil(page, (app) => [...app.store.nodes.values()].some((n) => n.type === "image"), null, { what: "image node" });
    const info = await inApp(page, (app) => {
      const n = [...app.store.nodes.values()].find((x) => x.type === "image");
      const a = app.store.assets.get(n.data.asset);
      return { text: n.text, mime: a.mime, w: a.w, h: a.h, centre: { x: n.x + n.w / 2, y: n.y + (n.h - 18) / 2 } };
    });
    assert.deepEqual([info.text, info.mime, info.w, info.h], ["test-image-30x20.png", "image/png", 30, 20]);
    // The picture itself is on the drawing layer: the pixel at its centre has the PNG's colour.
    await waitUntil(page, (app, q) => {
      const c = document.querySelector("canvas.rc-doc");
      const r = app.host.getBoundingClientRect();
      const v = app.renderer.view;
      const dpr = c.width / r.width;
      const d = c.getContext("2d").getImageData(Math.round((q.x - v.x) * v.zoom * dpr), Math.round((q.y - v.y) * v.zoom * dpr), 1, 1).data;
      return Math.abs(d[0] - 0x2f) < 8 && Math.abs(d[1] - 0x6f) < 8 && Math.abs(d[2] - 0x4f) < 8;
    }, info.centre, { what: "the image's pixels on the canvas" });

    // The file carries the image bytes; the SVG export embeds them as a data: URI.
    const saved = await download(page, () => page.getByRole("button", { name: "Save to a file" }).click());
    const json = JSON.parse(saved.text());
    assert.equal(json.assets.length, 1);
    assert.equal(json.assets[0].data, Buffer.from(bytes).toString("base64"));
    await page.keyboard.press("Control+e");
    const dialog = page.locator("dialog.export-dialog");
    await dialog.waitFor({ state: "visible" });
    const svg = await download(page, () => dialog.getByRole("button", { name: "Export" }).click());
    assert.match(svg.text(), /<image [^>]*href="data:image\/png;base64,/);

    // A file named .png that is not an image is refused with a message; nothing is added.
    const broken = join(downloads, "not-really.png");
    writeFileSync(broken, "this is text, not a PNG");
    await page.keyboard.press("i");
    const q = await hostPoint(page, 700, 120);
    await chooseFile(page, () => page.mouse.click(q.x, q.y), broken);
    await page.waitForFunction(() => /could not be decoded/.test(document.querySelector(".notice")?.textContent ?? ""), null, { timeout: 5000 });
    assert.equal((await counts(page)).nodes, 1);
    assertClean(s);
    });
  });

  it("copies and pastes through clipboard events, refuses damaged data, prefers newer text, and opens dropped files", async () => {
    await session(browser, {}, async (s) => {
    const { page } = s;
    for (const [x, label] of [[160, "One"], [460, "Two"]]) {
      await page.keyboard.press("b");
      const p = await hostPoint(page, x, 160);
      await page.mouse.click(p.x, p.y);
      await page.keyboard.type(label);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
    }
    await page.keyboard.press("Control+a");
    const texts = () => inApp(page, (app) => [...app.store.nodes.values()].map((n) => n.text).sort());
    const ids = () => inApp(page, (app) => [...app.store.nodes.keys()]);
    // Clipboard events as the browser sends them, carrying the data a copy elsewhere would have left.
    const clip = (type, data) => page.evaluate(([type, data]) => {
      const dt = new DataTransfer();
      for (const [k, v] of Object.entries(data ?? {})) dt.setData(k, v);
      document.dispatchEvent(new ClipboardEvent(type, { clipboardData: dt, bubbles: true, cancelable: true }));
      return Object.fromEntries(dt.types.map((t) => [t, dt.getData(t)]));
    }, [type, data]);
    const MIME = "application/x-ronin-canvas";

    const copied = await clip("copy");
    assert.equal(copied["text/plain"], "One\nTwo");
    assert.equal(JSON.parse(copied[MIME]).nodes.length, 2);
    const before = await ids();
    await clip("paste", { [MIME]: copied[MIME] });
    assert.deepEqual(await texts(), ["One", "One", "Two", "Two"]);
    assert.equal((await ids()).filter((id) => !before.includes(id)).length, 2, "pasted nodes get fresh ids");

    // Damaged data under the app's own type is refused with a reason, and nothing changes.
    await clip("paste", { [MIME]: JSON.stringify({ nodes: [{ id: "x", type: "box", x: "left", y: 0, w: 10, h: 10 }] }) });
    assert.match(await noticeText(page), /Paste refused/);
    await clip("paste", { [MIME]: "{ not json" });
    assert.match(await noticeText(page), /Paste refused/);
    assert.equal((await counts(page)).nodes, 4);

    // Text copied in another program after the copy above is newer: Mermaid text is imported, not the old copy.
    await clip("paste", { "text/plain": "flowchart LR\n  Pa --> Qb" });
    await waitUntil(page, (app) => app.store.nodes.size === 6, null, { what: "pasted Mermaid" });
    assert.ok((await texts()).includes("Pa") && (await texts()).includes("Qb"));
    // A paste that carries no data falls back to this page's own copy.
    await clip("paste", {});
    assert.equal((await texts()).filter((t) => t === "One").length, 3);

    // Dropped files: Mermaid is imported, a drawing file replaces the drawing, a damaged one is refused.
    const drop = (name, type, content) => page.evaluate(([name, type, content]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([content], name, { type }));
      const r = document.querySelector("#canvas").getBoundingClientRect();
      document.querySelector("main.stage").dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 300, clientY: r.top + 300 }));
    }, [name, type, content]);
    const n0 = (await counts(page)).nodes;
    await drop("chart.mmd", "", "flowchart TD\n  Dropped1 --> Dropped2");
    await waitUntil(page, (app, n) => app.store.nodes.size === n + 2, n0, { what: "dropped Mermaid" });
    const file = { format: "ronin-canvas", version: 1, meta: {}, layers: [{ id: "l", name: "L", visible: true, locked: false }], nodes: [{ id: "n1", type: "box", layer: "l", x: 0, y: 0, w: 160, h: 60, text: "From a dropped file" }], edges: [] };
    await drop("dropped.rcanvas.json", "application/json", JSON.stringify(file));
    await waitUntil(page, (app) => app.store.nodes.size === 1, null, { what: "dropped drawing file" });
    assert.deepEqual(await texts(), ["From a dropped file"]);
    await drop("damaged.rcanvas.json", "application/json", '{"format":"ronin-canvas","version":1,"nodes":[');
    await page.waitForFunction(() => /was not opened/.test(document.querySelector(".notice")?.textContent ?? ""), null, { timeout: 5000 });
    assert.deepEqual(await texts(), ["From a dropped file"]);

    // Images arrive the same way: one dropped and one pasted, both PNGs made by the page's own canvas.
    const imageEvent = (kind) => page.evaluate(async (kind) => {
      const c = document.createElement("canvas");
      c.width = 24;
      c.height = 16;
      c.getContext("2d").fillRect(0, 0, 24, 16);
      const blob = await new Promise((r) => c.toBlob(r, "image/png"));
      const dt = new DataTransfer();
      dt.items.add(new File([blob], `${kind}.png`, { type: "image/png" }));
      if (kind === "dropped") {
        const r = document.querySelector("#canvas").getBoundingClientRect();
        document.querySelector("main.stage").dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 500, clientY: r.top + 300 }));
      } else document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    }, kind);
    await imageEvent("dropped");
    await imageEvent("pasted");
    await waitUntil(page, (app) => [...app.store.nodes.values()].filter((n) => n.type === "image").length === 2, null, { what: "dropped and pasted images" });
    assert.deepEqual((await texts()).filter((t) => t.endsWith(".png")), ["dropped.png", "pasted.png"]);
    assertClean(s);
    });
  });
});

describe("overview and two tabs", () => {
  it("moves the view to the point clicked or dragged in the overview", async () => {
    await session(browser, { hash: "#example=swarm" }, async (s) => {
    const { page } = s;
    await waitUntil(page, (app) => app.minimap.bounds !== null, null, { what: "overview drawn" });
    const box = await page.locator("canvas.minimap").boundingBox();
    const centre = () => inApp(page, (app) => {
      const v = app.renderer.view;
      return { x: v.x + v.width / 2 / v.zoom, y: v.y + v.height / 2 / v.zoom };
    });
    const worldAt = (sx, sy) => inApp(page, (app, q) => {
      const m = app.minimap;
      return { x: (q.sx - m.ox) / m.scale, y: (q.sy - m.oy) / m.scale };
    }, { sx, sy });
    const near = (a, b) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;
    const start = await centre();
    const want = await worldAt(box.width * 0.2, box.height * 0.5);
    await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.5);
    const now = await centre();
    assert.ok(near(now, want), `view centre ${JSON.stringify(now)} should be ${JSON.stringify(want)}`);
    assert.ok(Math.hypot(now.x - start.x, now.y - start.y) > 50, "the view moved");
    // Dragging keeps the view centred under the pointer.
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 5 });
    const mid = await centre();
    const wantMid = await worldAt(box.width * 0.7, box.height * 0.6);
    await page.mouse.up();
    assert.ok(near(mid, wantMid), "the view follows the drag");
    assertClean(s);
    });
  });

  it("a second tab does not autosave over the first, says so, and autosaves once the first is closed", async () => {
    const first = await openApp(browser, {});
    try {
      const second = await openApp(browser, { context: first.ctx });
      assert.equal(await inApp(first.page, (app) => app.autosave.readOnly), false);
      assert.equal(await inApp(second.page, (app) => app.autosave.readOnly), true);
      assert.match(await noticeText(second.page), /open in another tab/);
      assert.equal(await second.page.locator(".st-save").textContent(), "Autosave off");

      // An edit in the second tab is not written to the profile's IndexedDB.
      const p = await hostPoint(second.page, 160, 140);
      await second.page.mouse.dblclick(p.x, p.y);
      await second.page.keyboard.type("Second tab");
      await second.page.keyboard.press("Enter");
      await second.page.waitForTimeout(1500); // the autosave delay is 800 ms
      const stored = await first.page.evaluate(async () => {
        const r = await window.roninCanvas.app.autosave.read("current");
        return r ? JSON.parse(r.json).nodes.map((n) => n.text) : [];
      });
      assert.deepEqual(stored, []);

      // Once the first tab is closed its lock is released: the second tab, reloaded, autosaves again.
      await first.page.close();
      let held = -1;
      for (let i = 0; i < 100 && held !== 0; i++) {
        if (i > 0) await second.page.waitForTimeout(100);
        held = await second.page.evaluate(async () => (await navigator.locks.query()).held.length);
      }
      assert.equal(held, 0, "the closed tab's Web Lock was released");
      await second.page.reload();
      await second.page.waitForSelector("html[data-ready]");
      assert.equal(await inApp(second.page, (app) => app.autosave.readOnly), false);
      const q = await hostPoint(second.page, 160, 140);
      await second.page.mouse.dblclick(q.x, q.y);
      await second.page.keyboard.type("Now saved");
      await second.page.keyboard.press("Enter");
      await second.page.waitForFunction(() => document.querySelector(".st-save")?.textContent?.startsWith("Saved in this browser"), null, { timeout: 5000 });
      assertClean(first);
      assertClean(second);
    } finally {
      await first.ctx.close();
    }
  });
});

describe("single-file build", () => {
  it("opens from disk (file://) with its CSP and draws", async () => {
    const file = join(root, "dist-single", "ronin-canvas.html");
    await session(browser, { url: `file:///${file.replace(/\\/g, "/")}` }, async (s) => {
    const { page } = s;
    const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? "");
    assert.match(csp, /script-src 'sha256-/);
    assert.match(csp, /connect-src 'none'/);
    assert.match(csp, /worker-src blob:;/, "workers only from blob: URLs");
    await page.keyboard.press("b");
    const p = await hostPoint(page, 160, 140);
    await page.mouse.click(p.x, p.y);
    assert.equal((await counts(page)).nodes, 1);
    // The Mermaid worker starts from a blob: URL inside the page's policy, also from disk.
    await page.getByRole("button", { name: "Import Mermaid" }).first().click();
    await page.waitForFunction(() => document.querySelector(".mm-status")?.textContent?.startsWith("Flowchart:"), null, { timeout: 10000 });
    await page.getByRole("button", { name: "Insert the diagram" }).click();
    await waitUntil(page, (app) => app.store.nodes.size > 1, null, { what: "the imported sample" });
    const jobs = await inApp(page, (app) => ({ ...app.mermaidJobs.stats, fallback: app.mermaidJobs.fallbackReason }));
    assert.equal(jobs.workers, 1);
    assert.equal(jobs.mainThread, 0);
    assert.equal(jobs.fallback, null);
    assertClean(s);
    });
  });

  it("serves the site build with the same policy for workers", async () => {
    const html = readFileSync(join(root, "dist", "index.html"), "utf8");
    assert.match(html, /worker-src blob:;/);
    assert.match(html, /script-src 'self'/);
    assert.match(html, /connect-src 'none'/);
  });
});
