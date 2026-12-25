// The application shell: top bar, tool tray, stage (rulers, canvas, overview, title block), side panels,
// status line, the Mermaid drawer and the dialogs. Built with DOM calls; document text is only ever set
// through textContent or value.

import { MermaidError, type MermaidImport } from "../core/mermaid/index.ts";
import type { DocMeta } from "../core/types.ts";
import type { App } from "./app.ts";
import { TOOLS, type ToolId } from "./app.ts";
import { button, h, pickFile } from "./dom.ts";
import { CancelledError } from "./mermaid-jobs.ts";

export interface Shell {
  root: HTMLElement;
  stage: HTMLElement;
  host: HTMLElement;
  rulerTop: HTMLCanvasElement;
  rulerLeft: HTMLCanvasElement;
  minimap: HTMLCanvasElement;
  /** Panels that float over the bottom of the sheet (fitting the drawing keeps clear of them). */
  minimapWrap: HTMLElement;
  titleBlock: HTMLElement;
  layers: HTMLElement;
  inspector: HTMLElement;
  toolButtons: Map<ToolId, HTMLButtonElement>;
  titleInput: HTMLInputElement;
  announcer: HTMLElement;
  emptyState: HTMLElement;
  status: { hint: HTMLElement; selection: HTMLElement; pointer: HTMLElement; zoom: HTMLElement; frame: HTMLElement; save: HTMLElement };
  updateTitleBlock(meta: DocMeta, scale: string): void;
  setUndoState(undo: string | null, redo: string | null): void;
  showNotice(message: string, kind: "info" | "error"): void;
  anyDialogOpen(): boolean;
  openExport(): void;
  openHelp(): void;
  toggleMinimap(): void;
  openMermaid(source?: string): void;
}

const SAMPLE_MERMAID = `flowchart LR
  client([Browser]) -->|HTTPS| gw[API gateway]
  subgraph services [Services]
    gw --> auth[Auth service]
    gw --> orders[Orders service]
    orders --> queue[[Job queue]]
  end
  orders --> db[(Orders DB)]
  auth -.-> cache[(Session cache)]
`;

export function buildShell(root: HTMLElement, app: App): Shell {
  root.textContent = "";
  root.classList.add("rc-app");

  // ---- top bar ----------------------------------------------------------------------------------------
  const titleInput = h("input", { class: "title-input", type: "text", "aria-label": "Drawing title", maxlength: 200, spellcheck: "false" });
  titleInput.addEventListener("change", () => app.setMeta({ title: titleInput.value.trim() || "Untitled drawing" }));
  titleInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      titleInput.blur();
      app.host.focus();
    }
  });
  const undoBtn = button("Undo", { text: "Undo", title: "Undo (Ctrl+Z)", onClick: () => app.undo() });
  const redoBtn = button("Redo", { text: "Redo", title: "Redo (Ctrl+Shift+Z)", onClick: () => app.redo() });
  const zoomLabel = button("Zoom to 100%", { text: "100%", className: "btn zoom-readout", title: "Zoom to 100% (0)", onClick: () => app.zoomTo(1) });
  const group = (label: string, ...items: HTMLElement[]) => h("div", { class: "tb-group", role: "group", "aria-label": label }, h("span", { class: "tb-caption", "aria-hidden": "true" }, label), ...items);
  const topbar = h(
    "header",
    { class: "topbar" },
    h("div", { class: "wordmark" }, h("span", { class: "wm-1" }, "RONIN"), h("span", { class: "wm-2" }, "CANVAS")),
    titleInput,
    group(
      "File",
      button("New drawing", { text: "New", onClick: () => void app.newDrawing() }),
      button("Open a drawing file", { text: "Open", title: "Open a .rcanvas.json file (Ctrl+O)", onClick: () => void app.openFile() }),
      button("Save to a file", { text: "Save", title: "Save a .rcanvas.json file (Ctrl+S)", onClick: () => app.saveFile() }),
      button("Restore the previous drawing", { text: "Previous", title: "Swap with the drawing that was open before (kept in this browser)", onClick: () => void app.restorePrevious() }),
    ),
    group(
      "Import",
      button("Import Mermaid", { text: "Mermaid", title: "Import a Mermaid flowchart or sequence diagram", onClick: () => shell.openMermaid() }),
      button("Insert an image", { text: "Image", title: "Insert a PNG, JPEG, GIF or WebP image", onClick: () => void app.insertImageAt(centerWorld()) }),
    ),
    group("Export", button("Export", { text: "Export…", title: "Export SVG, PNG or JSON (Ctrl+E)", onClick: () => shell.openExport() })),
    group("Edit", undoBtn, redoBtn),
    group(
      "View",
      button("Zoom out", { icon: "minus", title: "Zoom out (-)", onClick: () => app.zoomBy(0.8) }),
      zoomLabel,
      button("Zoom in", { icon: "plus", title: "Zoom in (+)", onClick: () => app.zoomBy(1.25) }),
      button("Fit the drawing", { text: "Fit", title: "Fit the drawing in the window (Shift+1)", onClick: () => app.fitToContent() }),
    ),
    button("Keyboard shortcuts", { text: "?", className: "btn help-btn", title: "Keyboard shortcuts (?)", onClick: () => shell.openHelp() }),
  );
  const centerWorld = () => app.view.toWorld(app.view.width / 2, app.view.height / 2);

  // ---- tool tray --------------------------------------------------------------------------------------
  const toolButtons = new Map<ToolId, HTMLButtonElement>();
  const tray = h("nav", { class: "tools", "aria-label": "Tools" });
  for (const t of TOOLS) {
    const b = button(`${t.label} (${t.key})`, { icon: t.icon, className: "tool", title: `${t.label} — ${t.key}`, pressed: false, onClick: () => app.setTool(t.id) });
    b.append(h("span", { class: "tool-key", "aria-hidden": "true" }, t.key));
    toolButtons.set(t.id, b);
    tray.append(b);
  }

  // ---- stage ------------------------------------------------------------------------------------------
  const rulerTop = h("canvas", { class: "ruler ruler-top", "aria-hidden": "true" });
  const rulerLeft = h("canvas", { class: "ruler ruler-left", "aria-hidden": "true" });
  const corner = h("div", { class: "ruler-corner", "aria-hidden": "true" }, "U");
  const host = h("div", {
    class: "canvas-host",
    id: "canvas",
    tabindex: 0,
    role: "application",
    "aria-roledescription": "drawing canvas",
    "aria-label": "Drawing canvas",
    "aria-describedby": "canvas-help",
  });
  const canvasHelp = h("p", { id: "canvas-help", class: "sr-only" }, "Tab and Shift+Tab move between nodes in reading order; Alt and the arrow keys move to the nearest node in that direction. Arrow keys move the selection, Enter edits its text, Delete removes it. Press question mark for all shortcuts.");
  const minimap = h("canvas", { class: "minimap", role: "img", "aria-label": "Overview of the whole drawing. Click or drag to move the view." });
  const minimapWrap = h("div", { class: "minimap-wrap" }, h("div", { class: "panel-caption" }, "OVERVIEW"), minimap);
  const tb = {
    title: h("div", { class: "tb-value tb-title" }),
    no: h("div", { class: "tb-value" }),
    scale: h("div", { class: "tb-value" }),
    rev: h("div", { class: "tb-value" }),
    date: h("div", { class: "tb-value" }),
    by: h("div", { class: "tb-value" }),
  };
  const cell = (cls: string, caption: string, value: HTMLElement) => h("div", { class: `tb-cell ${cls}` }, h("div", { class: "tb-cap" }, caption), value);
  const titleBlock = h(
    "section",
    { class: "title-block", "aria-label": "Title block" },
    cell("tb-wide", "TITLE", tb.title),
    cell("", "DRAWING NO.", tb.no),
    cell("", "SCALE", tb.scale),
    cell("", "REV", tb.rev),
    cell("", "DATE", tb.date),
    cell("tb-half", "DRAWN BY", tb.by),
    h("div", { class: "tb-cell tb-half tb-brand" }, h("div", { class: "tb-value" }, "RONIN CANVAS")),
  );
  const exampleButtons = app.options.examples.map((ex) => button(`Open example: ${ex.label}`, { text: ex.label, className: "btn btn-line", onClick: () => void app.openExample(ex.id) }));
  const emptyState = h(
    "section",
    { class: "empty-state", "aria-label": "Empty drawing" },
    h("h2", {}, "Empty sheet"),
    h("p", {}, "Pick a tool on the left (B box, N note, K code, F frame, C connector) and click on the sheet, double-click to place a box, or import a Mermaid diagram."),
    h("div", { class: "empty-actions" }, button("Import Mermaid", { text: "Import Mermaid…", className: "btn btn-line", onClick: () => shell.openMermaid() }), ...exampleButtons),
  );
  const notice = h("div", { class: "notice", role: "status", hidden: true });
  const noticeText = h("span", { class: "notice-text" });
  const noticeClose = button("Dismiss message", { icon: "close", className: "btn icon-btn", onClick: () => (notice.hidden = true) });
  notice.append(noticeText, noticeClose);
  const stage = h("main", { class: "stage", "aria-label": "Drawing" }, corner, rulerTop, rulerLeft, host, canvasHelp, emptyState, minimapWrap, titleBlock, notice);

  // ---- side panels ------------------------------------------------------------------------------------
  const layers = h("section", { class: "panel layers", "aria-labelledby": "layers-h" });
  const inspector = h("section", { class: "panel inspector", "aria-labelledby": "inspector-h" });
  const side = h("aside", { class: "side", "aria-label": "Layers and inspector" }, layers, inspector);

  // ---- mermaid drawer ---------------------------------------------------------------------------------
  const mmSource = h("textarea", { class: "mm-source", "aria-label": "Mermaid source", spellcheck: "false", wrap: "off" });
  mmSource.value = SAMPLE_MERMAID;
  const mmStatus = h("div", { class: "mm-status", role: "status", "aria-live": "polite" });
  const mmInsert = button("Insert the diagram", { text: "Insert", className: "btn btn-solid", title: "Insert (Ctrl+Enter)", onClick: () => void insertMermaid() });
  const mmLoad = button("Load a Mermaid file", { text: "Load .mmd…", className: "btn btn-line", onClick: () => void loadMermaidFile() });
  const mmClose = button("Close the Mermaid drawer", { icon: "close", className: "btn icon-btn", onClick: () => closeDrawer() });
  const drawer = h(
    "aside",
    { class: "drawer", "aria-labelledby": "mm-h", hidden: true },
    h("div", { class: "panel-head" }, h("h2", { id: "mm-h", class: "panel-title" }, "MERMAID IMPORT"), mmClose),
    h("p", { class: "mm-help" }, "Flowcharts (graph / flowchart, all directions, shapes, link styles, labels, subgraphs) and sequence diagrams. See docs/MERMAID.md for the exact subset."),
    mmSource,
    mmStatus,
    h("div", { class: "mm-actions" }, mmInsert, mmLoad),
  );
  // The check and Insert run in the Mermaid worker (app.mermaidJobs), so the page keeps responding while a
  // large chart is laid out. The newest source wins: a check still running for an older source is stopped.
  // Insert takes the check's result when it is for the same source, or waits for that check.
  let parseTimer: ReturnType<typeof setTimeout> | null = null;
  let busyTimer: ReturnType<typeof setTimeout> | null = null;
  let inserting = false;
  const setStatus = (kind: "" | "ok" | "bad" | "busy", text: string) => {
    mmStatus.className = kind ? `mm-status ${kind}` : "mm-status";
    mmStatus.textContent = text;
  };
  const showResult = (r: MermaidImport) => {
    const s = r.stats;
    setStatus("ok", `${r.kind === "flowchart" ? "Flowchart" : "Sequence diagram"}: ${s.nodes} ${r.kind === "flowchart" ? "nodes" : "participants"}, ${s.edges} ${r.kind === "flowchart" ? "links" : "messages"}, ${s.frames} frames.`);
    for (const w of r.warnings.slice(0, 6)) mmStatus.append(h("div", { class: "mm-warn" }, `Line ${w.line}: ${w.message}`));
  };
  const showError = (err: unknown) => setStatus("bad", err instanceof MermaidError ? `Error at ${err.message}` : `Error: ${(err as Error).message}`);
  const stopBusy = () => {
    if (busyTimer) clearTimeout(busyTimer);
    busyTimer = null;
  };
  /** Says that a job is running once it has taken 150 ms, so quick checks never flicker. */
  const showBusySoon = (src: string, text: string) => {
    stopBusy();
    busyTimer = setTimeout(() => {
      busyTimer = null;
      if (mmSource.value === src && app.mermaidJobs.busy) setStatus("busy", text);
    }, 150);
  };
  const checkMermaid = () => {
    if (parseTimer) clearTimeout(parseTimer);
    parseTimer = null;
    const src = mmSource.value;
    if (!src.trim()) {
      app.mermaidJobs.cancel();
      stopBusy();
      setStatus("", "Paste or type Mermaid source.");
      return;
    }
    showBusySoon(src, "Checking the diagram…");
    app.mermaidJobs.run(src).then(
      (r) => {
        if (mmSource.value !== src) return;
        stopBusy();
        showResult(r);
      },
      (err: unknown) => {
        if (err instanceof CancelledError || mmSource.value !== src) return;
        stopBusy();
        showError(err);
      },
    );
  };
  mmSource.addEventListener("input", () => {
    if (parseTimer) clearTimeout(parseTimer);
    parseTimer = setTimeout(checkMermaid, 250);
  });
  mmSource.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void insertMermaid();
    }
    if (e.key === "Escape") closeDrawer();
  });
  const insertMermaid = async () => {
    if (inserting) return;
    const src = mmSource.value;
    if (!src.trim()) {
      checkMermaid();
      return;
    }
    // This job is the check of the source as it stands, too.
    if (parseTimer) clearTimeout(parseTimer);
    parseTimer = null;
    inserting = true;
    showBusySoon(src, "Laying out the diagram to insert it…");
    try {
      const r = await app.mermaidJobs.run(src);
      stopBusy();
      if (mmSource.value === src) showResult(r);
      if (app.insertImport(r)) app.host.focus();
    } catch (err) {
      stopBusy();
      if (err instanceof CancelledError) {
        app.notice("Insert stopped: the Mermaid source changed before its layout was ready. Nothing was inserted.");
      } else {
        app.mermaidFailed(err);
        if (mmSource.value === src) showError(err);
      }
    } finally {
      inserting = false;
    }
  };
  const loadMermaidFile = async () => {
    const f = await pickFile(".mmd,.mermaid,.md,.txt,text/plain");
    if (!f) return;
    if (f.size > 1_000_000) {
      app.notice(`"${f.name}" is larger than 1 MB.`, "error");
      return;
    }
    mmSource.value = await f.text();
    checkMermaid();
  };
  const closeDrawer = () => {
    drawer.hidden = true;
    root.classList.remove("drawer-open");
    app.renderer.schedule();
    app.host.focus();
  };

  // ---- status bar -------------------------------------------------------------------------------------
  const status = {
    hint: h("span", { class: "st-hint" }),
    selection: h("span", { class: "st-sel" }),
    pointer: h("span", { class: "st-ptr" }, "x 0  y 0"),
    zoom: h("span", { class: "st-zoom" }, "100%"),
    frame: h("span", { class: "st-frame" }),
    save: h("span", { class: "st-save" }),
  };
  const statusBar = h("footer", { class: "statusbar" }, status.hint, status.selection, status.pointer, status.zoom, status.frame, status.save);
  const announcer = h("div", { class: "sr-only", "aria-live": "polite", "aria-atomic": "true" });

  // ---- dialogs ----------------------------------------------------------------------------------------
  const exportDialog = buildExportDialog(app);
  const helpDialog = buildHelpDialog();

  root.append(topbar, tray, drawer, stage, side, statusBar, announcer, exportDialog.el, helpDialog);

  // Overview: click or drag to move the view.
  let minimapCollapsed = false;

  const shell: Shell = {
    root,
    stage,
    host,
    rulerTop,
    rulerLeft,
    minimap,
    minimapWrap,
    titleBlock,
    layers,
    inspector,
    toolButtons,
    titleInput,
    announcer,
    emptyState,
    status,
    updateTitleBlock(meta, scale) {
      tb.title.textContent = meta.title;
      tb.no.textContent = meta.drawingNo;
      tb.scale.textContent = scale;
      tb.rev.textContent = meta.revision;
      tb.date.textContent = (meta.modified || meta.created).slice(0, 10);
      tb.by.textContent = meta.drawnBy || "—";
      zoomLabel.querySelector(".btn-text")!.textContent = `${Math.round(app.view.zoom * 100)}%`;
    },
    setUndoState(undo, redo) {
      undoBtn.disabled = !undo;
      redoBtn.disabled = !redo;
      undoBtn.title = undo ? `Undo ${undo.toLowerCase()} (Ctrl+Z)` : "Nothing to undo";
      redoBtn.title = redo ? `Redo ${redo.toLowerCase()} (Ctrl+Shift+Z)` : "Nothing to redo";
    },
    showNotice(message, kind) {
      noticeText.textContent = message;
      notice.dataset["kind"] = kind;
      notice.hidden = false;
      const shownAt = Date.now();
      notice.dataset["shown"] = String(shownAt);
      if (kind === "info") {
        setTimeout(() => {
          if (notice.dataset["shown"] === String(shownAt)) notice.hidden = true;
        }, 7000);
      }
    },
    anyDialogOpen() {
      return exportDialog.el.open || helpDialog.open;
    },
    openExport() {
      exportDialog.open();
    },
    openHelp() {
      helpDialog.showModal();
    },
    toggleMinimap() {
      minimapCollapsed = !minimapCollapsed;
      minimapWrap.hidden = minimapCollapsed;
      app.announce(minimapCollapsed ? "Overview hidden" : "Overview shown");
    },
    openMermaid(source) {
      if (source !== undefined) mmSource.value = source;
      drawer.hidden = false;
      root.classList.add("drawer-open");
      app.renderer.schedule();
      checkMermaid();
      mmSource.focus();
    },
  };
  return shell;
}

function buildExportDialog(app: App): { el: HTMLDialogElement; open(): void } {
  const fmt = (v: string, label: string, checked = false) => h("label", { class: "radio" }, h("input", { type: "radio", name: "ex-format", value: v, checked }), ` ${label}`);
  const formats = h("fieldset", {}, h("legend", {}, "Format"), fmt("svg", "SVG (vector)", true), fmt("png", "PNG (image)"), fmt("json", "JSON (Ronin Canvas file)"));
  const scope = h("fieldset", {}, h("legend", {}, "What"), h("label", { class: "radio" }, h("input", { type: "radio", name: "ex-scope", value: "all", checked: true }), " Whole drawing (visible layers)"), h("label", { class: "radio" }, h("input", { type: "radio", name: "ex-scope", value: "selection" }), " Selection only"));
  const scaleInput = h("input", { type: "number", min: 0.1, max: 64, step: "any", value: 2, id: "ex-scale" });
  const bgSelect = h("select", { id: "ex-bg" }, h("option", { value: "vellum" }, "Vellum"), h("option", { value: "paper" }, "White paper"), h("option", { value: "none" }, "Transparent"));
  const titleBlock = h("input", { type: "checkbox", id: "ex-tb", checked: true });
  const fonts = h("input", { type: "checkbox", id: "ex-fonts", checked: true });
  const sizeLine = h("p", { class: "ex-size", role: "status" });
  const options = h(
    "fieldset",
    {},
    h("legend", {}, "Options"),
    h("label", { class: "field", for: "ex-scale" }, "PNG scale ", scaleInput),
    h("label", { class: "field", for: "ex-bg" }, "Background ", bgSelect),
    h("label", { class: "check" }, titleBlock, " Title block"),
    h("label", { class: "check" }, fonts, " Embed fonts in SVG (about 120 KB)"),
  );
  const go = h("button", { type: "submit", class: "btn btn-solid", value: "export" }, "Export");
  const cancel = h("button", { type: "button", class: "btn btn-line" }, "Cancel");
  const form = h("form", { method: "dialog" }, h("h2", { class: "dlg-title" }, "EXPORT"), formats, scope, options, sizeLine, h("div", { class: "dlg-actions" }, cancel, go));
  const el = h("dialog", { class: "dialog export-dialog", "aria-labelledby": "ex-title" }, form);
  form.querySelector("h2")!.id = "ex-title";
  const read = () => {
    const format = (form.querySelector<HTMLInputElement>('input[name="ex-format"]:checked')?.value ?? "svg") as "svg" | "png" | "json";
    const selectionOnly = form.querySelector<HTMLInputElement>('input[name="ex-scope"]:checked')?.value === "selection";
    const scale = Number(scaleInput.value);
    return { format, selectionOnly, scale: Number.isFinite(scale) ? scale : 1, titleBlock: titleBlock.checked, embedFonts: fonts.checked, background: bgSelect.value as "vellum" | "paper" | "none" };
  };
  const update = () => {
    const o = read();
    scaleInput.disabled = o.format !== "png";
    fonts.disabled = o.format !== "svg";
    bgSelect.disabled = o.format === "json";
    titleBlock.disabled = o.format === "json";
    if (o.format === "png") {
      const d = app.pngDimensions(o);
      sizeLine.textContent = d.problem ? `Cannot export: ${d.problem}` : `${d.width.toLocaleString("en")} × ${d.height.toLocaleString("en")} pixels`;
      go.disabled = !!d.problem;
    } else {
      sizeLine.textContent = "";
      go.disabled = false;
    }
  };
  form.addEventListener("input", update);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const o = read();
    void app.exportFile(o.format, o).then((ok) => {
      if (ok) el.close();
    });
  });
  cancel.addEventListener("click", () => el.close());
  el.addEventListener("close", () => app.host.focus());
  return {
    el,
    open() {
      const sel = form.querySelector<HTMLInputElement>('input[name="ex-scope"][value="selection"]')!;
      sel.disabled = app.selection.nodes.length === 0;
      if (sel.disabled) form.querySelector<HTMLInputElement>('input[name="ex-scope"][value="all"]')!.checked = true;
      update();
      el.showModal();
    },
  };
}

function buildHelpDialog(): HTMLDialogElement {
  const rows: Array<[string, string]> = [
    ["V H B N K F T C I L", "Tools: select, pan, box, note, code, frame, text, connector, image, lifeline"],
    ["Drag on paper", "Select an area (left to right: inside; right to left: touching)"],
    ["Shift + click", "Add to or remove from the selection"],
    ["Ctrl + click", "Pick one member of a group"],
    ["Double-click", "Edit text; on empty paper, place a box"],
    ["Enter / Escape", "Edit the selected node's text / finish editing, clear the selection"],
    ["Tab / Shift + Tab", "Next / previous node in reading order"],
    ["Alt + arrows", "Move to the nearest node in that direction"],
    ["Arrows (Shift)", "Move the selection by 10 (50) units"],
    ["Alt while dragging", "Do not snap to the grid"],
    ["C with two nodes selected", "Connect them (first picked to second)"],
    ["Ctrl + Z / Ctrl + Shift + Z", "Undo / redo"],
    ["Ctrl + C, X, V, D", "Copy, cut, paste, duplicate"],
    ["Ctrl + G / Ctrl + Shift + G", "Group / ungroup"],
    ["[ ] / Shift + [ ]", "Send backward, bring forward / to the back, to the front"],
    ["Delete", "Delete the selection"],
    ["+ − 0 Shift+1 Shift+2", "Zoom in, out, 100%, fit drawing, fit selection"],
    ["Space + drag, middle button, wheel", "Pan; Ctrl + wheel zooms"],
    ["Ctrl + S / O / E", "Save file, open file, export"],
    ["M", "Show or hide the overview"],
  ];
  const table = h("table", { class: "keys" }, h("caption", { class: "sr-only" }, "Keyboard and mouse shortcuts"), h("tbody", {}, ...rows.map(([k, v]) => h("tr", {}, h("th", { scope: "row" }, k), h("td", {}, v)))));
  const close = h("button", { type: "submit", class: "btn btn-solid" }, "Close");
  const d = h("dialog", { class: "dialog help-dialog", "aria-labelledby": "help-title" }, h("form", { method: "dialog" }, h("h2", { class: "dlg-title", id: "help-title" }, "KEYBOARD AND MOUSE"), table, h("div", { class: "dlg-actions" }, close)));
  return d;
}
