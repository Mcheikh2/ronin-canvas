// The application: one drawing, its renderer, the tools and panels, persistence and import/export. Every
// edit goes through a command in src/core/commands.ts, wrapped by run() so a refused command shows its
// reason instead of throwing.

import {
  addEdge,
  addNode,
  align,
  CommandError,
  deleteItems,
  distribute,
  duplicate,
  expandGroups,
  extractFragment,
  fragmentDocument,
  groupNodes,
  insertFragment,
  moveNodes,
  reorder,
  resizeNode,
  ungroup,
  updateEdge,
  updateMeta,
  updateNode,
  type AlignMode,
  type ZOp,
} from "../core/commands.ts";
import { createEmptyDocument } from "../core/document.ts";
import { expandBounds, rectBounds, unionBounds } from "../core/geometry.ts";
import { newId } from "../core/ids.ts";
import { importMermaid, MermaidError, type MermaidImport } from "../core/mermaid/index.ts";
import { DataError, type NodeTypeRegistry } from "../core/registry.ts";
import { FILE_EXTENSION, LIMITS, NewerVersionError, parseDocument, stringify, type LoadResult } from "../core/schema.ts";
import { StoreError, type ChangeSet, type ChangeSource, DocStore } from "../core/store.ts";
import type { Measurer } from "../core/text/measure.ts";
import type { Asset, Bounds, CanvasNode, DocMeta, Fragment, Id, Point, Rect, RouteKind, Side } from "../core/types.ts";
import { ExportError, exportPng, exportSvg, pngLimitProblem, pngScaleProblem, pngSize, type ExportBackground } from "../export/export.ts";
import { Autosave, type AutosaveState } from "../persist/autosave.ts";
import type { DrawEnv } from "../render/draw-env.ts";
import { loadedFontFaces } from "../render/fonts.ts";
import { drawRuler, scaleLabel } from "../render/grid.ts";
import type { NodeTypeDefinition, PluginHost } from "../render/node-types.ts";
import { Renderer, type FrameStats } from "../render/renderer.ts";
import { Scene } from "../render/scene.ts";
import { PALETTE } from "../render/theme.ts";
import { typeOf } from "../render/world.ts";
import type { Example } from "../examples.ts";
import { buildShell, type Shell } from "./chrome.ts";
import { download, pickFile, slugify } from "./dom.ts";
import { Controller, GRID_SNAP, TOOL_TYPES } from "./interact.ts";
import { CancelledError, MermaidJobs, type WorkerLike } from "./mermaid-jobs.ts";
import { Minimap } from "./minimap.ts";
import { renderInspector, renderLayers } from "./panels.ts";
import { Selection } from "./selection.ts";
import { TextEditor } from "./text-editor.ts";

export type ToolId = "select" | "hand" | "box" | "note" | "code" | "frame" | "text" | "connector" | "image" | "lifeline";

export const TOOLS: ReadonlyArray<{ id: ToolId; label: string; key: string; icon: string; hint: string }> = [
  { id: "select", label: "Select", key: "V", icon: "select", hint: "Click to select, drag to move, drag on empty paper to select an area (left to right: inside; right to left: touching)." },
  { id: "hand", label: "Pan", key: "H", icon: "hand", hint: "Drag to move the sheet. Space or the middle button pans with any tool." },
  { id: "box", label: "Box", key: "B", icon: "box", hint: "Click to place a box, or drag to size it. Change its shape in the inspector." },
  { id: "note", label: "Note", key: "N", icon: "note", hint: "Click to place a Markdown note." },
  { id: "code", label: "Code block", key: "K", icon: "code", hint: "Click to place a code block; set its language in the inspector." },
  { id: "frame", label: "Frame", key: "F", icon: "frame", hint: "Drag to draw a frame. Nodes dropped inside move with it." },
  { id: "text", label: "Text", key: "T", icon: "text", hint: "Click to place free text." },
  { id: "connector", label: "Connector", key: "C", icon: "connector", hint: "Drag from one node to another. With two nodes selected, C connects them." },
  { id: "image", label: "Image", key: "I", icon: "image", hint: "Click where the image should go, then pick a PNG, JPEG, GIF or WebP file." },
  { id: "lifeline", label: "Lifeline", key: "L", icon: "lifeline", hint: "Click to place a sequence-diagram lifeline." },
];

/** The keys that press a focused control (see App.controlOwnsKey). */
const ACTIVATION_KEYS: ReadonlySet<string> = new Set(["Enter", " "]);
/** Elements that a focused Enter or Space presses. */
const FOCUSABLE_CONTROL = "button, a[href], summary, [role='button'], [role='radio'], [role='checkbox'], [role='switch'], [role='tab'], [role='menuitem'], [role='option']";

/** An error's message as a clause for a notice: no final full stop, and the validator's own "Nothing was changed." left to the caller. */
function reason(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\s*Nothing was changed\.$/, "").replace(/\.$/, "");
}

export interface AppOptions {
  types: NodeTypeRegistry<NodeTypeDefinition>;
  measurer: Measurer;
  /** Use IndexedDB autosave (off in the benchmark page). */
  autosave: boolean;
  examples: readonly Example[];
  /** Starts a Mermaid worker (src/ui/start-mermaid-worker.ts); without one, imports run on the main thread. */
  mermaidWorker?: (() => WorkerLike) | null;
}

export class App {
  readonly store: DocStore;
  readonly scene: Scene;
  readonly renderer: Renderer;
  readonly types: NodeTypeRegistry<NodeTypeDefinition>;
  readonly m: Measurer;
  readonly selection = new Selection();
  readonly shell: Shell;
  readonly controller: Controller;
  readonly minimap: Minimap;
  readonly autosave = new Autosave();
  readonly editor: TextEditor;
  readonly options: AppOptions;
  /** The Mermaid drawer's imports: its check after each pause in typing, and Insert, which reuses it. */
  readonly mermaidJobs: MermaidJobs;
  tool: ToolId = "select";
  activeLayer: Id;
  defaultRoute: RouteKind = "orthogonal";
  private panelsPending = false;
  private keyboardFocus: Id | null = null;
  private keyboardMode = false;
  private clipboard: Fragment | null = null;
  /** The plain text written with `clipboard`, to tell this page's copy from text copied elsewhere later. */
  private clipboardText = "";
  private lastFrame: FrameStats | null = null;
  private autosaveEnabled = false;

  constructor(root: HTMLElement, options: AppOptions) {
    this.options = options;
    this.types = options.types;
    this.m = options.measurer;
    this.mermaidJobs = this.newMermaidJobs();
    this.store = new DocStore(createEmptyDocument());
    this.activeLayer = this.store.layers[0]!.id;
    this.scene = new Scene(this.store, this.types);
    this.shell = buildShell(root, this);
    this.renderer = new Renderer(this.shell.host, this.scene, this.types, this.m);
    this.controller = new Controller(this);
    this.renderer.overlayPainter = (env) => this.controller.paint(env);
    this.renderer.onFrame = (s) => this.onFrame(s);
    this.minimap = new Minimap(this, this.shell.minimap);
    this.editor = new TextEditor(this);
    this.store.subscribe((cs, source) => this.onChange(cs, source));
    this.selection.subscribe(() => this.onSelectionChange());
    this.bindKeys();
    this.bindClipboard();
    this.bindDrop();
    window.addEventListener("pagehide", () => void this.autosave.flush());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void this.autosave.flush();
    });
    this.autosave.onState = (s) => this.showSaveState(s);
    this.refreshPanels();
    this.setTool("select");
  }

  get host(): HTMLElement {
    return this.shell.host;
  }

  get view() {
    return this.renderer.view;
  }

  /** Loads the autosaved drawing (or falls back with a notice). */
  async start(): Promise<void> {
    if (!this.options.autosave) {
      this.fitToContent();
      return;
    }
    try {
      await this.autosave.open();
      this.autosaveEnabled = true;
    } catch (err) {
      this.notice(`Autosave is off: ${(err as Error).message}. Save your drawing to a file.`, "error");
      this.showSaveState("off");
    }
    if (this.autosave.readOnly) this.notice("This drawing is open in another tab, so this tab does not autosave. Close the other tab, then reload.", "error");
    const cur = await this.autosave.read("current").catch(() => null);
    if (cur) {
      try {
        this.loadText(cur.json, "autosave");
      } catch (err) {
        // A drawing written by a newer build is not damaged: this tab must never autosave over it.
        const newer = err instanceof NewerVersionError ? err : null;
        if (newer) this.autosave.suspend();
        // A damaged record is copied aside before anything is loaded, since loading the previous drawing (or
        // the first edit) schedules an autosave over `current`. Before 0.1.2 it was lost that way.
        const kept = newer ? false : await this.autosave.keepDamaged().catch(() => false);
        const prev = await this.autosave.read("previous").catch(() => null);
        let restored = false;
        if (prev) {
          try {
            this.loadText(prev.json, "autosave");
            restored = true;
          } catch {
            /* both damaged */
          }
        }
        if (newer) {
          this.notice(`The drawing autosaved in this browser was written by a newer Ronin Canvas (format version ${newer.version}), which this build cannot read. It is kept as it is: this tab does not autosave. ${restored ? "The previous autosave is shown instead. " : ""}Save your work here to a file.`, "error");
        } else {
          this.notice(`The autosaved drawing could not be read (${(err as Error).message}). ${restored ? "The previous autosave was opened instead." : "A new drawing was started."}${kept ? ' The unreadable record is kept in this browser\'s storage as "damaged" until another one replaces it.' : ""}`, "error");
        }
      }
    }
    this.fitToContent();
  }

  // ---- change handling ------------------------------------------------------------------------------

  private onChange(cs: ChangeSet, source: ChangeSource): void {
    const { dirty, full } = this.scene.apply(cs, source);
    if (full) this.renderer.invalidateAll();
    else this.renderer.invalidate(dirty);
    this.renderer.invalidateOverlay();
    if (!this.store.layerById(this.activeLayer)) this.activeLayer = this.store.layers[this.store.layers.length - 1]!.id;
    this.selection.prune((id) => this.store.nodes.has(id), (id) => this.store.edges.has(id));
    this.minimap.invalidate();
    this.schedulePanels();
    if (this.autosaveEnabled) this.autosave.schedule(() => ({ json: stringify(this.store.snapshot()), title: this.store.meta.title }));
  }

  private onSelectionChange(): void {
    this.renderer.invalidateOverlay();
    this.schedulePanels();
    const s = this.selection;
    if (s.nodes.length === 1 && s.edges.length === 0) {
      const n = this.store.nodes.get(s.nodes[0]!);
      if (n) this.announce(`${this.describe(n)} selected`);
    } else if (s.size > 1) this.announce(`${s.nodes.length} nodes and ${s.edges.length} connectors selected`);
    else if (s.edges.length === 1) this.announce("Connector selected");
  }

  schedulePanels(): void {
    if (this.panelsPending) return;
    this.panelsPending = true;
    requestAnimationFrame(() => {
      this.panelsPending = false;
      this.refreshPanels();
    });
  }

  refreshPanels(): void {
    renderLayers(this, this.shell.layers);
    renderInspector(this, this.shell.inspector);
    this.shell.updateTitleBlock(this.store.meta, scaleLabel(this.view.zoom));
    this.shell.setUndoState(this.store.undoLabel, this.store.redoLabel);
    if (document.activeElement !== this.shell.titleInput) this.shell.titleInput.value = this.store.meta.title;
    this.shell.emptyState.hidden = this.store.nodes.size > 0;
    const s = this.selection;
    this.shell.status.selection.textContent = s.isEmpty ? `${this.store.nodes.size.toLocaleString("en")} nodes · ${this.store.edges.size.toLocaleString("en")} connectors` : `${s.nodes.length} selected${s.edges.length ? ` + ${s.edges.length} connector${s.edges.length > 1 ? "s" : ""}` : ""}`;
  }

  viewChanged(): void {
    this.renderer.schedule();
    this.minimap.viewChanged();
    this.drawRulers();
    this.shell.updateTitleBlock(this.store.meta, scaleLabel(this.view.zoom));
    this.shell.status.zoom.textContent = `${Math.round(this.view.zoom * 100)}%`;
    this.editor.reposition();
  }

  private onFrame(s: FrameStats): void {
    if (s.mode !== "none") this.lastFrame = s;
    if (s.mode !== "none") this.shell.status.frame.textContent = `frame ${s.ms.toFixed(1)} ms · ${s.mode}${s.pendingRoutes ? ` · ${s.pendingRoutes} routes queued` : ""}`;
    if (s.mode === "full" || s.mode === "shift") this.drawRulers();
  }

  drawRulers(): void {
    const { rulerTop, rulerLeft } = this.shell;
    const dpr = this.view.dpr;
    for (const [c, horizontal] of [[rulerTop, true], [rulerLeft, false]] as const) {
      const r = c.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width));
      const h = Math.max(1, Math.round(r.height));
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const ctx = c.getContext("2d");
      if (!ctx) continue;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawRuler(ctx, this.view, horizontal, horizontal ? w : h, horizontal ? h : w);
    }
  }

  setPointerReadout(w: Point): void {
    this.shell.status.pointer.textContent = `x ${Math.round(w.x)}  y ${Math.round(w.y)}`;
  }

  // ---- messages -------------------------------------------------------------------------------------

  announce(message: string): void {
    const live = this.shell.announcer;
    live.textContent = "";
    // A fresh text node makes screen readers announce repeated messages too.
    requestAnimationFrame(() => (live.textContent = message));
  }

  notice(message: string, kind: "info" | "error" = "info"): void {
    this.shell.showNotice(message, kind);
    this.announce(message);
  }

  status(message: string): void {
    this.shell.status.hint.textContent = message;
  }

  private showSaveState(s: AutosaveState): void {
    const el = this.shell.status.save;
    const t = this.autosave.lastSavedAt;
    const time = t ? t.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
    el.textContent =
      s === "saved" ? `Saved in this browser ${time}` :
      s === "saving" ? "Saving…" :
      s === "pending" ? "Unsaved changes" :
      s === "failed" ? `Autosave failed: ${this.autosave.lastError ?? "unknown error"}` :
      s === "off" ? "Autosave off" : "";
    el.dataset["state"] = s;
  }

  describe(n: CanvasNode): string {
    const spec = typeOf(this.types, n.type);
    return spec.describe ? spec.describe(n) : `${spec.label}${n.text ? ` "${n.text.split("\n")[0]}"` : ""}`;
  }

  // ---- commands -------------------------------------------------------------------------------------

  /** Runs an edit; a refused command (locked layer, bad value) shows its reason and changes nothing. */
  run<T>(fn: () => T): T | null {
    try {
      return fn();
    } catch (err) {
      if (err instanceof CommandError || err instanceof StoreError || err instanceof DataError) {
        this.notice(`Not done: ${err.message}`, "error");
        return null;
      }
      throw err;
    }
  }

  private selOpts(after?: readonly Id[], mergeKey?: string) {
    return { selectionBefore: this.selection.all(), selectionAfter: after ?? this.selection.all(), ...(mergeKey ? { mergeKey } : {}) };
  }

  setTool(tool: ToolId): void {
    this.tool = tool;
    for (const [id, b] of this.shell.toolButtons) b.setAttribute("aria-pressed", String(id === tool));
    const t = TOOLS.find((x) => x.id === tool);
    if (t) this.status(t.hint);
    this.controller.updateCursor();
    this.renderer.invalidateOverlay();
  }

  setActiveLayer(id: Id): void {
    if (!this.store.layerById(id)) return;
    this.activeLayer = id;
    this.schedulePanels();
  }

  /** The layer new items go on: the active one, or the top unlocked visible one. */
  private targetLayer(): Id | null {
    const active = this.store.layerById(this.activeLayer);
    if (active && !active.locked && active.visible) return active.id;
    for (let i = this.store.layers.length - 1; i >= 0; i--) {
      const l = this.store.layers[i]!;
      if (!l.locked && l.visible) return l.id;
    }
    return null;
  }

  createAt(type: string, at: Point, rect: Rect | null, extra: Partial<CanvasNode> = {}): CanvasNode | null {
    const layer = this.targetLayer();
    if (!layer) {
      this.notice("Every layer is locked or hidden. Unlock or show a layer to draw on it.", "error");
      return null;
    }
    const spec = typeOf(this.types, type);
    const size = rect ? { w: rect.w, h: rect.h } : spec.defaultSize;
    const x = rect ? rect.x : Math.round((at.x - size.w / 2) / GRID_SNAP) * GRID_SNAP;
    const y = rect ? rect.y : Math.round((at.y - size.h / 2) / GRID_SNAP) * GRID_SNAP;
    const node = this.run(() =>
      addNode(this.store, { type, layer, x, y, w: size.w, h: size.h, text: extra.text ?? spec.defaultText ?? "", data: (extra.data as Record<string, unknown>) ?? spec.defaultData() }, this.selOpts()),
    );
    if (!node) return null;
    this.selection.set([node.id]);
    this.setTool("select");
    this.announce(`${spec.label} added`);
    if (spec.textMode !== "none" && type !== "frame" && type !== "image") this.editText(node.id, true);
    return node;
  }

  connect(from: Id, to: Id, side: Side | null = null): void {
    const layer = this.targetLayer();
    if (!layer) return;
    const edge = this.run(() => addEdge(this.store, { layer, from, to: side ? { node: to, side, at: 0.5 } : to, route: this.defaultRoute }, this.selOpts()));
    if (edge) {
      this.selection.set([], [edge.id]);
      this.announce("Connector added");
    }
  }

  connectSelected(): boolean {
    const n = this.selection.nodes;
    if (n.length !== 2) return false;
    this.connect(n[0]!, n[1]!);
    return true;
  }

  moveSelection(ids: readonly Id[], dx: number, dy: number, mergeKey?: string): void {
    const count = this.run(() => moveNodes(this.store, ids, dx, dy, this.selOpts(undefined, mergeKey)));
    if (count && !mergeKey) this.announce(`Moved ${count} node${count > 1 ? "s" : ""}`);
  }

  resize(id: Id, rect: Rect): void {
    this.run(() => resizeNode(this.store, id, rect, this.selOpts()));
  }

  deleteSelection(): void {
    if (this.selection.isEmpty) return;
    const r = this.run(() => deleteItems(this.store, this.selection.nodes, this.selection.edges, this.selOpts([])));
    if (r) {
      this.selection.clear();
      this.announce(`Deleted ${r.nodes} node${r.nodes === 1 ? "" : "s"} and ${r.edges} connector${r.edges === 1 ? "" : "s"}`);
    }
  }

  duplicateSelection(): void {
    const layer = this.targetLayer();
    if (!layer || this.selection.nodes.length === 0) return;
    const ids = this.run(() => duplicate(this.store, this.selection.nodes, layer, 20, this.selOpts()));
    if (ids) this.selection.set(ids);
  }

  groupSelection(): void {
    if (this.selection.nodes.length < 2) {
      this.notice("Select two or more nodes to group them.");
      return;
    }
    const g = this.run(() => groupNodes(this.store, this.selection.nodes, "", this.selOpts()));
    if (g) this.announce(`Grouped ${this.selection.nodes.length} nodes`);
  }

  ungroupSelection(): void {
    const groups = new Set<Id>();
    for (const id of this.selection.nodes) {
      const g = this.store.nodes.get(id)?.group;
      if (g) groups.add(g);
    }
    if (groups.size === 0) return;
    this.run(() => ungroup(this.store, groups, this.selOpts()));
    this.announce("Ungrouped");
  }

  expandGroup(id: Id): Set<Id> {
    return expandGroups(this.store, [id]);
  }

  expandGroups(ids: Iterable<Id>): Set<Id> {
    return expandGroups(this.store, ids);
  }

  reorderSelection(op: ZOp): void {
    if (this.selection.nodes.length === 0) return;
    this.run(() => reorder(this.store, this.selection.nodes, op, this.selOpts()));
  }

  alignSelection(mode: AlignMode): void {
    this.run(() => align(this.store, this.selection.nodes, mode, this.selOpts()));
  }

  distributeSelection(axis: "horizontal" | "vertical"): void {
    this.run(() => distribute(this.store, this.selection.nodes, axis, this.selOpts()));
  }

  updateNodeData(id: Id, patch: Record<string, unknown>, label: string): void {
    const n = this.store.nodes.get(id);
    if (!n) return;
    const spec = typeOf(this.types, n.type);
    this.run(() => {
      const data = spec.validateData({ ...n.data, ...patch });
      updateNode(this.store, id, { data }, label, this.selOpts(undefined, `data:${id}`));
    });
  }

  setNodeText(id: Id, text: string, mergeKey?: string): void {
    const n = this.store.nodes.get(id);
    if (!n || n.text === text) return;
    const spec = typeOf(this.types, n.type);
    if (text.length > LIMITS.text) {
      this.notice(`The text is longer than ${LIMITS.text.toLocaleString("en")} characters and was not changed.`, "error");
      return;
    }
    this.run(() =>
      this.store.transact("Edit text", () => {
        const next = updateNode(this.store, id, { text }, "Edit text");
        const fit = spec.fitContent?.(next, this.renderer.layouts);
        if (fit && (fit.w || fit.h)) resizeNode(this.store, id, { x: next.x, y: next.y, w: fit.w ?? next.w, h: fit.h ?? next.h });
      }, this.selOpts(undefined, mergeKey)),
    );
  }

  setEdgeLabel(id: Id, label: string): void {
    const e = this.store.edges.get(id);
    if (!e || e.label === label) return;
    if (label.length > LIMITS.label) {
      this.notice(`Connector labels are limited to ${LIMITS.label.toLocaleString("en")} characters.`, "error");
      return;
    }
    this.run(() => updateEdge(this.store, id, { label }, "Edit label", this.selOpts()));
  }

  updateEdgeProps(id: Id, patch: Parameters<typeof updateEdge>[2]): void {
    // Quick changes to the same field merge (arrowing through a list of routes is one step); a change to
    // another field, such as the line after the route, is a step of its own.
    const fields = Object.keys(patch).sort().join(",");
    this.run(() => updateEdge(this.store, id, patch, "Edit connector", this.selOpts(undefined, `edge:${id}:${fields}`)));
  }

  updateNodeProps(id: Id, patch: Parameters<typeof updateNode>[2], label: string, mergeKey?: string): void {
    this.run(() => updateNode(this.store, id, patch, label, this.selOpts(undefined, mergeKey)));
  }

  setMeta(patch: Partial<DocMeta>): void {
    this.run(() => updateMeta(this.store, patch, { mergeKey: "meta" }));
  }

  undo(): void {
    if (this.editor.active) return;
    const entry = this.store.undo();
    if (!entry) return;
    this.selection.restore(entry.selectionBefore, (id) => this.store.nodes.has(id), (id) => this.store.edges.has(id));
    this.announce(`Undid ${entry.label.toLowerCase()}`);
  }

  redo(): void {
    if (this.editor.active) return;
    const entry = this.store.redo();
    if (!entry) return;
    this.selection.restore(entry.selectionAfter, (id) => this.store.nodes.has(id), (id) => this.store.edges.has(id));
    this.announce(`Redid ${entry.label.toLowerCase()}`);
  }

  selectAll(): void {
    const nodes: Id[] = [];
    for (const n of this.store.nodes.values()) if (this.store.isNodeEditable(n)) nodes.push(n.id);
    this.selection.set(nodes);
  }

  // ---- view -----------------------------------------------------------------------------------------

  zoomBy(factor: number): void {
    this.view.zoomAt(this.view.width / 2, this.view.height / 2, factor);
    this.viewChanged();
  }

  zoomTo(z: number): void {
    this.zoomBy(z / this.view.zoom);
  }

  /** Screen rectangles (relative to the canvas) of the panels that float over the sheet. */
  private overlayRects(): Array<{ x: number; y: number; w: number; h: number }> {
    const host = this.shell.host.getBoundingClientRect();
    const out = [];
    for (const el of [this.shell.minimapWrap, this.shell.titleBlock]) {
      if (el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push({ x: r.left - host.left, y: r.top - host.top, w: r.width, h: r.height });
    }
    return out;
  }

  /** Room taken by the overview and the title block, which float over the bottom of the sheet. */
  private overlayInsets(): { bottom: number } {
    let top = this.view.height;
    for (const r of this.overlayRects()) top = Math.min(top, r.y);
    return { bottom: Math.max(0, this.view.height - top) };
  }

  /** True when a node (or a connector's box) would be drawn under a floating panel in the current view. */
  private overlaysHideContent(): boolean {
    for (const r of this.overlayRects()) {
      const a = this.view.toWorld(r.x, r.y);
      const b = this.view.toWorld(r.x + r.w, r.y + r.h);
      const area = { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y };
      if (this.scene.nodesIn(area).length || this.scene.edgesIn(area).length) return true;
    }
    return false;
  }

  /** Fits the drawing in the window, using the whole sheet unless that would put content under a panel. */
  fitToContent(): void {
    const b = this.scene.contentBounds();
    if (b) {
      this.view.fit(b, 40, 1);
      if (this.overlaysHideContent()) this.view.fit(b, 40, 1, this.overlayInsets());
    }
    else {
      this.view.zoom = 1;
      this.view.centerOn({ x: 0, y: 0 });
    }
    this.viewChanged();
  }

  zoomToSelection(): void {
    const b = this.renderer.boundsOf(this.selection.nodes);
    if (!b) return;
    this.view.fit(b, 64, 2, this.overlayInsets());
    this.viewChanged();
  }

  /** Scrolls the shortest way that shows the node clear of the floating panels (keyboard navigation). */
  reveal(id: Id): void {
    const n = this.store.nodes.get(id);
    if (!n) return;
    if (this.view.scrollIntoView(n, 40, this.overlayInsets())) this.viewChanged();
  }

  // ---- text editing ---------------------------------------------------------------------------------

  editText(id: Id, isNew = false): void {
    const n = this.store.nodes.get(id);
    if (!n || !this.store.isNodeEditable(n)) return;
    const spec = typeOf(this.types, n.type);
    if (spec.textMode === "none") return;
    this.editor.openNode(n, spec.textMode, isNew);
  }

  editEdgeLabel(id: Id): void {
    const e = this.store.edges.get(id);
    if (!e || !this.store.isEdgeEditable(e)) return;
    this.editor.openEdge(e);
  }

  closeEditor(commit: boolean): void {
    this.editor.close(commit);
  }

  isTyping(e: Event): boolean {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    return t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable;
  }

  /**
   * True when the key presses a focused control other than the canvas (a toolbar or panel button, a link):
   * Enter and Space must press the button, not edit the selected node's label. Enter edits the label when
   * the canvas has the focus, or nothing has. The other shortcuts (arrows, Delete) stay global.
   */
  controlOwnsKey(e: KeyboardEvent): boolean {
    if (!ACTIVATION_KEYS.has(e.key)) return false;
    const t = e.target;
    if (!(t instanceof Element) || t === this.host || t === document.body || t === document.documentElement) return false;
    return t.closest(FOCUSABLE_CONTROL) !== null;
  }

  // ---- keyboard -------------------------------------------------------------------------------------

  private bindKeys(): void {
    window.addEventListener("keydown", (e) => {
      if (e.defaultPrevented) return;
      const mod = e.ctrlKey || e.metaKey;
      // Global shortcuts that work everywhere except inside text fields.
      if (this.isTyping(e) && !(mod && (e.key === "s" || e.key === "o"))) return;
      if (this.shell.anyDialogOpen()) return;
      if (!mod && this.controlOwnsKey(e)) return;
      const k = e.key;
      const handled = this.handleKey(e, k, mod);
      if (handled) e.preventDefault();
    });
    this.host.addEventListener("focus", () => {
      this.keyboardMode = true;
      this.renderer.invalidateOverlay();
    });
    this.host.addEventListener("blur", () => {
      this.keyboardMode = false;
      this.renderer.invalidateOverlay();
    });
    this.host.addEventListener("keydown", (e) => {
      if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey) return;
      // Tab walks through the nodes in reading order; past the last one it leaves the canvas.
      const order = this.readingOrder();
      if (order.length === 0) return;
      const cur = this.selection.nodes.length === 1 ? order.indexOf(this.selection.nodes[0]!) : -1;
      const next = e.shiftKey ? (cur === -1 ? order.length - 1 : cur - 1) : cur + 1;
      if (next < 0 || next >= order.length) return;
      e.preventDefault();
      this.focusNode(order[next]!);
    });
  }

  private readingOrder(): Id[] {
    const nodes = [...this.store.nodes.values()].filter((n) => this.scene.isLayerVisible(n.layer));
    nodes.sort((a, b) => Math.round(a.y / 40) - Math.round(b.y / 40) || a.x - b.x);
    return nodes.map((n) => n.id);
  }

  focusNode(id: Id): void {
    this.keyboardFocus = id;
    this.selection.set([id]);
    this.reveal(id);
    this.renderer.invalidateOverlay();
  }

  private moveFocus(dir: "left" | "right" | "up" | "down"): void {
    const curId = this.selection.nodes[0] ?? this.keyboardFocus;
    const cur = curId ? this.store.nodes.get(curId) : undefined;
    if (!cur) {
      const first = this.readingOrder()[0];
      if (first) this.focusNode(first);
      return;
    }
    const cx = cur.x + cur.w / 2;
    const cy = cur.y + cur.h / 2;
    let best: CanvasNode | null = null;
    let bestScore = Infinity;
    const search = expandBounds(rectBounds(cur), 4000);
    for (const n of this.scene.nodesIn(search)) {
      if (n.id === cur.id) continue;
      const dx = n.x + n.w / 2 - cx;
      const dy = n.y + n.h / 2 - cy;
      const along = dir === "left" ? -dx : dir === "right" ? dx : dir === "up" ? -dy : dy;
      const across = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
      if (along <= 1) continue;
      const score = along + across * 2;
      if (score < bestScore) {
        bestScore = score;
        best = n;
      }
    }
    if (best) this.focusNode(best.id);
  }

  paintKeyboardFocus(env: DrawEnv): void {
    if (!this.keyboardMode || !this.keyboardFocus) return;
    const n = this.store.nodes.get(this.keyboardFocus);
    if (!n || !this.selection.hasNode(n.id)) return;
    const g = 7 / env.zoom;
    env.ctx.strokeStyle = PALETTE.ink;
    env.ctx.lineWidth = 2 / env.zoom;
    env.ctx.setLineDash([4 / env.zoom, 3 / env.zoom]);
    env.ctx.strokeRect(n.x - g, n.y - g, n.w + 2 * g, n.h + 2 * g);
    env.ctx.setLineDash([]);
  }

  private handleKey(e: KeyboardEvent, k: string, mod: boolean): boolean {
    const shift = e.shiftKey;
    if (mod) {
      switch (k.toLowerCase()) {
        case "z":
          if (shift) this.redo();
          else this.undo();
          return true;
        case "y":
          this.redo();
          return true;
        case "a":
          this.selectAll();
          return true;
        case "d":
          this.duplicateSelection();
          return true;
        case "g":
          if (shift) this.ungroupSelection();
          else this.groupSelection();
          return true;
        case "s":
          this.saveFile();
          return true;
        case "o":
          void this.openFile();
          return true;
        case "e":
          this.shell.openExport();
          return true;
        case "0":
          this.zoomTo(1);
          return true;
        case "=":
        case "+":
          this.zoomBy(1.25);
          return true;
        case "-":
          this.zoomBy(0.8);
          return true;
        default:
          return false;
      }
    }
    if (e.altKey && k.startsWith("Arrow")) {
      this.moveFocus(k === "ArrowLeft" ? "left" : k === "ArrowRight" ? "right" : k === "ArrowUp" ? "up" : "down");
      return true;
    }
    if (k.startsWith("Arrow") && this.selection.nodes.length) {
      const step = shift ? GRID_SNAP * 5 : GRID_SNAP;
      const dx = k === "ArrowLeft" ? -step : k === "ArrowRight" ? step : 0;
      const dy = k === "ArrowUp" ? -step : k === "ArrowDown" ? step : 0;
      this.moveSelection(this.selection.nodes, dx, dy, "nudge");
      return true;
    }
    switch (k) {
      case "Delete":
      case "Backspace":
        this.deleteSelection();
        return true;
      case "Escape":
        if (this.controller.dragging) this.controller.cancel();
        else if (this.tool !== "select") this.setTool("select");
        else this.selection.clear();
        return true;
      case "Enter": {
        const only = this.selection.nodes.length === 1 ? this.selection.nodes[0] : null;
        if (only) this.editText(only);
        else if (this.selection.edges.length === 1) this.editEdgeLabel(this.selection.edges[0]!);
        return true;
      }
      case "[":
        this.reorderSelection(shift ? "back" : "backward");
        return true;
      case "]":
        this.reorderSelection(shift ? "front" : "forward");
        return true;
      case "{":
        this.reorderSelection("back");
        return true;
      case "}":
        this.reorderSelection("front");
        return true;
      case "+":
      case "=":
        this.zoomBy(1.25);
        return true;
      case "-":
      case "_":
        this.zoomBy(0.8);
        return true;
      case "!":
        this.fitToContent();
        return true;
      case "@":
        this.zoomToSelection();
        return true;
      case "?":
        this.shell.openHelp();
        return true;
      case "m":
      case "M":
        this.shell.toggleMinimap();
        return true;
      default:
        break;
    }
    if (k === "0" && !shift) {
      this.zoomTo(1);
      return true;
    }
    const upper = k.length === 1 ? k.toUpperCase() : "";
    if (upper === "C" && this.connectSelected()) return true;
    const tool = TOOLS.find((t) => t.key === upper);
    if (tool && !e.altKey) {
      this.setTool(tool.id);
      return true;
    }
    return false;
  }

  // ---- clipboard ------------------------------------------------------------------------------------

  private bindClipboard(): void {
    const MIME = "application/x-ronin-canvas";
    // Writes the selection to the clipboard: the fragment as JSON, and its labels as plain text.
    const put = (e: ClipboardEvent): Fragment => {
      const frag = extractFragment(this.store, this.selection.nodes);
      const plain = frag.nodes.map((n) => n.text).filter(Boolean).join("\n");
      this.clipboard = frag;
      this.clipboardText = plain.trim();
      e.clipboardData?.setData(MIME, JSON.stringify(frag));
      e.clipboardData?.setData("text/plain", plain);
      e.preventDefault();
      return frag;
    };
    document.addEventListener("copy", (e) => {
      if (this.isTyping(e) || this.selection.nodes.length === 0) return;
      const frag = put(e);
      this.announce(`Copied ${frag.nodes.length} node${frag.nodes.length > 1 ? "s" : ""}`);
    });
    document.addEventListener("cut", (e) => {
      if (this.isTyping(e) || this.selection.nodes.length === 0) return;
      put(e);
      this.deleteSelection();
    });
    document.addEventListener("paste", (e) => {
      if (this.isTyping(e)) return;
      const data = e.clipboardData;
      const file = data ? [...data.files].find((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type)) : undefined;
      if (file) {
        e.preventDefault();
        void this.insertImageFile(file, this.controller.lastPointerWorld);
        return;
      }
      let frag: Fragment | null = null;
      const raw = data?.getData(MIME);
      const text = data?.getData("text/plain")?.trim() ?? "";
      if (raw) {
        try {
          frag = this.fragmentFromClipboard(raw);
        } catch (err) {
          this.notice(`Paste refused: ${(err as Error).message}`, "error");
          return;
        }
      } else if (this.clipboard && (text === "" || text === this.clipboardText)) {
        // This page's own copy, for browsers that drop the custom type. Text copied in another program
        // since then is newer: it is pasted below as text, or imported when it is Mermaid.
        frag = this.clipboard;
      } else {
        if (text && /^(flowchart|graph|sequenceDiagram)\b/.test(text)) {
          e.preventDefault();
          void this.insertMermaid(text);
          return;
        }
        if (text) {
          e.preventDefault();
          this.createAt("text", this.controller.lastPointerWorld, null, { text: text.slice(0, LIMITS.text) });
        }
        return;
      }
      e.preventDefault();
      if (frag) this.pasteFragment(frag);
    });
  }

  /** Clipboard data from another tab is untrusted: it goes through the file validator. */
  private fragmentFromClipboard(raw: string): Fragment {
    if (raw.length > 50_000_000) throw new Error("the clipboard data is too large");
    const parsed = JSON.parse(raw) as Partial<Fragment>;
    const meta = createEmptyDocument().meta;
    const file = {
      format: "ronin-canvas",
      version: 1,
      meta,
      layers: [{ id: "layer-clip", name: "Clip", visible: true, locked: false }],
      nodes: (parsed.nodes ?? []).map((n) => ({ ...n, layer: "layer-clip" })),
      edges: (parsed.edges ?? []).map((e) => ({ ...e, layer: "layer-clip" })),
      groups: parsed.groups ?? [],
      assets: parsed.assets ?? [],
    };
    const loaded = parseDocument(JSON.stringify(file), this.types);
    return { nodes: [...loaded.snapshot.nodes], edges: [...loaded.snapshot.edges], groups: [...loaded.snapshot.groups], assets: [...loaded.snapshot.assets] };
  }

  pasteFragment(frag: Fragment): void {
    const layer = this.targetLayer();
    if (!layer || frag.nodes.length === 0) return;
    let b: Bounds | null = null;
    for (const n of frag.nodes) b = b ? unionBounds(b, rectBounds(n)) : rectBounds(n);
    const p = this.controller.lastPointerWorld;
    const inView = (() => {
      const v = this.view.worldBounds();
      return p.x > v.minX && p.x < v.maxX && p.y > v.minY && p.y < v.maxY;
    })();
    const target = inView ? p : { x: this.view.x + this.view.width / 2 / this.view.zoom, y: this.view.y + this.view.height / 2 / this.view.zoom };
    const dx = Math.round((target.x - (b!.minX + b!.maxX) / 2) / GRID_SNAP) * GRID_SNAP;
    const dy = Math.round((target.y - (b!.minY + b!.maxY) / 2) / GRID_SNAP) * GRID_SNAP;
    const ids = this.run(() => insertFragment(this.store, frag, { dx, dy, layer, label: "Paste" }, this.selOpts()));
    if (ids) {
      this.selection.set(ids);
      this.announce(`Pasted ${ids.length} node${ids.length > 1 ? "s" : ""}`);
    }
  }

  // ---- files ----------------------------------------------------------------------------------------

  private bindDrop(): void {
    const host = this.shell.stage;
    host.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    });
    host.addEventListener("drop", (e) => {
      const file = e.dataTransfer?.files[0];
      if (!file) return;
      e.preventDefault();
      const r = this.host.getBoundingClientRect();
      const at = this.view.toWorld(e.clientX - r.left, e.clientY - r.top);
      if (/^image\/(png|jpeg|gif|webp)$/.test(file.type)) void this.insertImageFile(file, at);
      else if (/\.(mmd|mermaid)$/i.test(file.name)) void file.text().then((t) => this.insertMermaid(t));
      else void this.openFileObject(file);
    });
  }

  /** Replaces the open drawing; the autosave of the old one is kept as "previous". */
  async replaceDocument(text: string, origin: string): Promise<boolean> {
    let loaded;
    try {
      loaded = parseDocument(text, this.types);
    } catch (err) {
      this.notice(`${origin} was not opened: ${reason(err)}. The open drawing was not changed.`, "error");
      return false;
    }
    if (this.autosaveEnabled) await this.autosave.archiveCurrent().catch(() => undefined);
    this.editor.close(false);
    this.selection.clear();
    this.store.replaceAll(loaded.snapshot);
    this.activeLayer = this.store.layers[this.store.layers.length - 1]!.id;
    this.fitToContent();
    if (loaded.warnings.length) this.notice(`${origin} opened with ${loaded.warnings.length} repair${loaded.warnings.length > 1 ? "s" : ""}: ${loaded.warnings.slice(0, 3).join("; ")}${loaded.warnings.length > 3 ? "; …" : ""}`, "error");
    else this.announce(`${origin} opened`);
    return true;
  }

  private loadText(text: string, origin: string): void {
    const loaded = parseDocument(text, this.types);
    this.store.replaceAll(loaded.snapshot);
    this.activeLayer = this.store.layers[this.store.layers.length - 1]!.id;
    if (loaded.warnings.length) this.notice(`The ${origin} opened with repairs: ${loaded.warnings.slice(0, 3).join("; ")}`, "error");
  }

  async newDrawing(): Promise<void> {
    if (this.autosaveEnabled) await this.autosave.archiveCurrent().catch(() => undefined);
    this.editor.close(false);
    this.selection.clear();
    this.store.replaceAll(createEmptyDocument());
    this.activeLayer = this.store.layers[0]!.id;
    this.fitToContent();
    this.notice("New drawing. The previous one is kept: File, Restore previous.");
  }

  async restorePrevious(): Promise<void> {
    if (this.autosaveEnabled && this.autosave.readOnly) {
      this.notice("This tab does not autosave, so it cannot swap drawings in this browser's storage.", "error");
      return;
    }
    const prev = this.autosaveEnabled ? await this.autosave.read("previous").catch(() => null) : null;
    if (!prev) {
      this.notice("There is no previous drawing in this browser.");
      return;
    }
    // Read it before swapping: a record this build cannot read must never become "current", where the next
    // New or Open would archive it over the only copy of the drawing that is open now.
    let loaded: LoadResult;
    try {
      loaded = parseDocument(prev.json, this.types);
    } catch (err) {
      this.notice(`The previous drawing could not be read (${reason(err)}). Nothing was changed.`, "error");
      return;
    }
    if (!(await this.autosave.swapPrevious())) {
      this.notice("There is no previous drawing in this browser.");
      return;
    }
    this.editor.close(false);
    this.selection.clear();
    this.store.replaceAll(loaded.snapshot);
    this.activeLayer = this.store.layers[this.store.layers.length - 1]!.id;
    this.fitToContent();
    const saved = typeof prev.savedAt === "string" ? ` (saved ${prev.savedAt.slice(0, 16).replace("T", " ")})` : "";
    const repairs = loaded.warnings.length ? ` It opened with repairs: ${loaded.warnings.slice(0, 3).join("; ")}.` : "";
    this.notice(`Restored "${loaded.snapshot.meta.title}"${saved}. The drawing it replaced is now the previous one.${repairs}`, repairs ? "error" : "info");
  }

  saveFile(): void {
    const json = stringify(this.store.snapshot());
    download(`${slugify(this.store.meta.title)}${FILE_EXTENSION}`, new Blob([json], { type: "application/json" }));
    this.announce("Drawing saved to a file");
  }

  async openFile(): Promise<void> {
    const file = await pickFile(".json,application/json");
    if (file) await this.openFileObject(file);
  }

  async openFileObject(file: File): Promise<void> {
    if (file.size > LIMITS.fileBytes) {
      this.notice(`"${file.name}" is ${(file.size / 1e6).toFixed(0)} MB; the limit is ${LIMITS.fileBytes / 1e6} MB. The open drawing was not changed.`, "error");
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch (err) {
      this.notice(`"${file.name}" could not be read: ${(err as Error).message}`, "error");
      return;
    }
    await this.replaceDocument(text, `"${file.name}"`);
  }

  async openExample(id: string): Promise<void> {
    const ex = this.options.examples.find((x) => x.id === id);
    if (!ex) return;
    const data = await ex.load(this.m);
    if (data.kind === "file") {
      await this.replaceDocument(data.text, ex.label);
      return;
    }
    if (this.autosaveEnabled) await this.autosave.archiveCurrent().catch(() => undefined);
    this.editor.close(false);
    this.selection.clear();
    if (data.kind === "snapshot") {
      this.store.replaceAll(data.snapshot);
      this.activeLayer = this.store.layers[this.store.layers.length - 1]!.id;
    } else {
      const doc = createEmptyDocument();
      this.store.replaceAll({ ...doc, meta: { ...doc.meta, title: ex.label } });
      this.activeLayer = this.store.layers[0]!.id;
      // A bundled example of a few participants: imported on the main thread, at once (7 ms measured).
      this.importOnMainThread(data.text, { record: false });
      this.selection.clear();
    }
    this.fitToContent();
    this.announce(`Opened the example "${ex.label}"`);
  }

  // ---- images ---------------------------------------------------------------------------------------

  async insertImageAt(at: Point): Promise<void> {
    const file = await pickFile("image/png,image/jpeg,image/gif,image/webp");
    if (file) await this.insertImageFile(file, at);
    this.setTool("select");
  }

  async insertImageFile(file: File, at: Point): Promise<void> {
    const mime = file.type as Asset["mime"];
    if (!/^image\/(png|jpeg|gif|webp)$/.test(mime)) {
      this.notice(`"${file.name}" is not a PNG, JPEG, GIF or WebP image.`, "error");
      return;
    }
    if (file.size > LIMITS.assetBytes) {
      this.notice(`"${file.name}" is larger than ${LIMITS.assetBytes / 1e6} MB.`, "error");
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
    } catch {
      this.notice(`"${file.name}" could not be decoded as an image.`, "error");
      return;
    }
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const id = `a${[...hash.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const asset: Asset = { id, mime, data: btoa(bin), w: bmp.width, h: bmp.height };
    bmp.close();
    const layer = this.targetLayer();
    if (!layer) return;
    const scale = Math.min(1, 480 / Math.max(asset.w, asset.h));
    const w = Math.max(40, Math.round(asset.w * scale));
    const h = Math.max(40, Math.round(asset.h * scale)) + 18;
    const nodeId = newId("n");
    this.run(() =>
      this.store.transact("Add image", (tx) => {
        if (!this.store.assets.has(asset.id)) tx.putAsset(asset);
        addNode(this.store, { id: nodeId, type: "image", layer, x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2), w, h, text: file.name.slice(0, 200), data: { asset: asset.id } });
      }, this.selOpts([nodeId])),
    );
    if (this.store.nodes.has(nodeId)) this.selection.set([nodeId]);
  }

  // ---- mermaid --------------------------------------------------------------------------------------

  /** Imports on the main thread (the benchmark, tests and the fallback where no worker can run). */
  parseMermaid(source: string): MermaidImport {
    return importMermaid(source, this.m);
  }

  /** A set of Mermaid jobs with a worker of its own (see src/ui/mermaid-jobs.ts). */
  newMermaidJobs(): MermaidJobs {
    return new MermaidJobs({ createWorker: this.options.mermaidWorker ?? null, fonts: loadedFontFaces, mainThread: (s) => this.parseMermaid(s) });
  }

  /** The notice for an import that failed. */
  mermaidFailed(err: unknown): void {
    const msg = err instanceof MermaidError ? err.message : `unexpected error: ${(err as Error).message}`;
    this.notice(`Mermaid import failed at ${msg}. Nothing was inserted.`, "error");
  }

  /**
   * Imports Mermaid source next to the drawing, laid out in a worker of its own (pasted text and dropped
   * files: each import runs to the end, so none stops the drawer's check or another paste). Resolves to
   * false, with a message, when it does not parse.
   */
  async insertMermaid(source: string, opts: { record?: boolean } = {}): Promise<boolean> {
    const jobs = this.newMermaidJobs();
    try {
      const result = await jobs.run(source);
      return this.insertImport(result, opts);
    } catch (err) {
      if (!(err instanceof CancelledError)) this.mermaidFailed(err);
      return false;
    } finally {
      jobs.dispose();
    }
  }

  /** Imports and inserts on the main thread, at once; false (with a message) when it does not parse. */
  importOnMainThread(source: string, opts: { record?: boolean } = {}): boolean {
    let result: MermaidImport;
    try {
      result = this.parseMermaid(source);
    } catch (err) {
      this.mermaidFailed(err);
      return false;
    }
    return this.insertImport(result, opts);
  }

  /** Inserts an import's shapes to the right of the drawing, selected and in view. */
  insertImport(result: MermaidImport, opts: { record?: boolean } = {}): boolean {
    const layer = this.targetLayer();
    if (!layer) {
      this.notice("Every layer is locked or hidden; nothing was inserted.", "error");
      return false;
    }
    const content = this.scene.contentBounds(true);
    const b = result.bounds;
    const dx = content ? Math.round((content.maxX + 120 - b.minX) / GRID_SNAP) * GRID_SNAP : -Math.round((b.minX + b.maxX) / 2);
    const dy = content ? Math.round((content.minY - b.minY) / GRID_SNAP) * GRID_SNAP : -Math.round((b.minY + b.maxY) / 2);
    const ids = this.run(() => insertFragment(this.store, result.fragment, { dx, dy, layer, label: "Import Mermaid" }, { ...this.selOpts(), record: opts.record ?? true }));
    if (!ids) return false;
    if (result.title && this.store.meta.title === "Untitled drawing") this.setMeta({ title: result.title });
    this.selection.set(ids);
    const moved = { minX: b.minX + dx, minY: b.minY + dy, maxX: b.maxX + dx, maxY: b.maxY + dy };
    this.view.fit(moved, 64, 1);
    this.viewChanged();
    const s = result.stats;
    const warn = result.warnings.length ? ` ${result.warnings.length} note${result.warnings.length > 1 ? "s" : ""}: ${result.warnings.slice(0, 2).map((w) => `line ${w.line}: ${w.message}`).join("; ")}` : "";
    this.notice(`Imported a ${result.kind === "flowchart" ? "flowchart" : "sequence diagram"}: ${s.nodes} ${result.kind === "flowchart" ? "nodes" : "participants"}, ${s.edges} ${result.kind === "flowchart" ? "links" : "messages"}, ${s.frames} frames.${warn}`);
    return true;
  }

  // ---- export ---------------------------------------------------------------------------------------

  private exportContext() {
    return { scene: this.scene, types: this.types, m: this.m, layouts: this.renderer.layouts, assets: this.renderer.assets };
  }

  exportSvgText(opts: { selectionOnly: boolean; titleBlock: boolean; background: ExportBackground; embedFonts: boolean }): string {
    return exportSvg(this.exportContext(), { only: opts.selectionOnly ? new Set(this.selection.nodes) : null, titleBlock: opts.titleBlock, background: opts.background, embedFonts: opts.embedFonts });
  }

  pngDimensions(opts: { selectionOnly: boolean; titleBlock: boolean; scale: number }): { width: number; height: number; problem: string | null } {
    const scaleProblem = pngScaleProblem(opts.scale);
    if (scaleProblem) return { width: 0, height: 0, problem: scaleProblem };
    try {
      const s = pngSize(this.exportContext(), { only: opts.selectionOnly ? new Set(this.selection.nodes) : null, titleBlock: opts.titleBlock, background: "none", scale: opts.scale });
      return { ...s, problem: pngLimitProblem(s.width, s.height) };
    } catch (err) {
      return { width: 0, height: 0, problem: (err as Error).message };
    }
  }

  async exportFile(format: "svg" | "png" | "json", opts: { selectionOnly: boolean; titleBlock: boolean; background: ExportBackground; embedFonts: boolean; scale: number }): Promise<boolean> {
    const base = slugify(this.store.meta.title);
    try {
      if (format === "json") {
        if (opts.selectionOnly) {
          const snap = fragmentDocument(this.store.meta, createEmptyDocument().layers[0]!, extractFragment(this.store, this.selection.nodes));
          download(`${base}-selection${FILE_EXTENSION}`, new Blob([stringify(snap)], { type: "application/json" }));
        } else download(`${base}${FILE_EXTENSION}`, new Blob([stringify(this.store.snapshot())], { type: "application/json" }));
      } else if (format === "svg") {
        const svg = this.exportSvgText(opts);
        download(`${base}.svg`, new Blob([svg], { type: "image/svg+xml" }));
      } else {
        const blob = await exportPng(this.exportContext(), { only: opts.selectionOnly ? new Set(this.selection.nodes) : null, titleBlock: opts.titleBlock, background: opts.background, scale: opts.scale });
        download(`${base}${opts.scale !== 1 ? `@${opts.scale}x` : ""}.png`, blob);
      }
      this.announce(`Exported ${format.toUpperCase()}`);
      return true;
    } catch (err) {
      if (err instanceof ExportError) {
        this.notice(`Export refused: ${err.message}`, "error");
        return false;
      }
      // Any other failure (a canvas the browser cannot encode, a file it cannot make) is reported as well:
      // the dialog stays open and nothing was saved. Before 0.1.2 it escaped as an unhandled rejection.
      this.notice(`Export failed: ${reason(err)}. Nothing was saved.`, "error");
      return false;
    }
  }

  // ---- plugins --------------------------------------------------------------------------------------

  pluginHost(): PluginHost {
    return {
      pickTextFile: async (accept, maxBytes) => {
        const f = await pickFile(accept);
        if (!f) return null;
        if (f.size > maxBytes) throw new DataError(`"${f.name}" is larger than ${Math.round(maxBytes / 1024)} KB`);
        return { name: f.name, text: await f.text() };
      },
      updateData: (nodeId, data, label) => this.updateNodeData(nodeId, data, label),
      notify: (message) => this.notice(message),
    };
  }

  async runAction(nodeId: Id, actionId: string): Promise<void> {
    const n = this.store.nodes.get(nodeId);
    if (!n) return;
    const action = typeOf(this.types, n.type).actions?.find((a) => a.id === actionId);
    if (!action) return;
    try {
      await action.run(n, this.pluginHost());
    } catch (err) {
      this.notice(`${action.label}: ${(err as Error).message}`, "error");
    }
  }

  /** Statistics for the benchmark and tests. */
  get stats() {
    return { nodes: this.store.nodes.size, edges: this.store.edges.size, lastFrame: this.lastFrame, routeComputations: this.scene.routeComputations };
  }

  toolForType(type: string): ToolId | null {
    for (const [tool, t] of Object.entries(TOOL_TYPES)) if (t === type) return tool as ToolId;
    return null;
  }
}
