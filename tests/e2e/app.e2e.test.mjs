// End-to-end tests: the production build in the installed Google Chrome, driven through the real UI with
// playwright-core. Run `npm run build` first; CHROME_PATH must point at chrome.exe (no browser download).
//
//   npm run test:e2e

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { CANARY, chooseFile, download, downloads, hostPoint, inApp, launch, noticeText, root, session, startCanary, startPreview, toScreen, waitUntil } from "./harness.mjs";

let preview;
let canary;
let browser;

before(async () => {
  preview = await startPreview();
  canary = await startCanary();
  browser = await launch();
});

after(async () => {
  await browser?.close();
  preview?.stop();
  await canary?.stop();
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
});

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
    await page.keyboard.press("Control+e");
    await download(page, () => page.locator("dialog.export-dialog").getByRole("button", { name: "Export" }).click());
    await page.waitForTimeout(500);
    assert.deepEqual(canary.hits, [], "the canary server was never contacted");
    assertClean(s);
    });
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
    await page.keyboard.press("b");
    const p = await hostPoint(page, 160, 140);
    await page.mouse.click(p.x, p.y);
    assert.equal((await counts(page)).nodes, 1);
    assertClean(s);
    });
  });
});
