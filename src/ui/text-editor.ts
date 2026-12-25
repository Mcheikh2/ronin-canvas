// In-place text editing: a plain textarea laid over the node (or the connector label). The text is stored
// as typed; it is never parsed as HTML.

import type { TextMode } from "../core/registry.ts";
import type { CanvasEdge, CanvasNode, Id } from "../core/types.ts";
import { labelAnchor } from "../render/edges.ts";
import type { App } from "./app.ts";
import { h } from "./dom.ts";

type Target = { kind: "node"; id: Id; mode: TextMode } | { kind: "edge"; id: Id };

export class TextEditor {
  private readonly app: App;
  private readonly ta: HTMLTextAreaElement;
  private target: Target | null = null;
  private original = "";

  constructor(app: App) {
    this.app = app;
    this.ta = h("textarea", { class: "text-editor", spellcheck: "true", "aria-label": "Edit text" });
    this.ta.hidden = true;
    app.shell.stage.append(this.ta);
    this.ta.addEventListener("keydown", (e) => this.onKey(e));
    this.ta.addEventListener("blur", () => this.close(true));
    this.ta.addEventListener("input", () => this.autoGrow());
  }

  get active(): boolean {
    return this.target !== null;
  }

  openNode(n: CanvasNode, mode: TextMode, selectAll: boolean): void {
    this.close(true);
    this.target = { kind: "node", id: n.id, mode };
    this.original = n.text;
    this.ta.value = n.text;
    this.ta.className = `text-editor mode-${mode}`;
    this.ta.setAttribute("aria-label", mode === "markdown" ? "Edit note (Markdown). Escape to finish." : mode === "code" ? "Edit code. Escape to finish." : "Edit label. Enter to finish, Shift+Enter for a new line.");
    this.show(selectAll);
  }

  openEdge(e: CanvasEdge): void {
    this.close(true);
    this.target = { kind: "edge", id: e.id };
    this.original = e.label;
    this.ta.value = e.label;
    this.ta.className = "text-editor mode-label edge-label";
    this.ta.setAttribute("aria-label", "Edit connector label. Enter to finish.");
    this.show(true);
  }

  private show(selectAll: boolean): void {
    this.ta.hidden = false;
    this.reposition();
    this.ta.focus({ preventScroll: true });
    if (selectAll) this.ta.select();
    else this.ta.setSelectionRange(this.ta.value.length, this.ta.value.length);
  }

  reposition(): void {
    const t = this.target;
    if (!t) return;
    const view = this.app.view;
    const hostRect = this.app.host.getBoundingClientRect();
    const stageRect = this.app.shell.stage.getBoundingClientRect();
    const ox = hostRect.left - stageRect.left;
    const oy = hostRect.top - stageRect.top;
    let x: number;
    let y: number;
    let w: number;
    let hgt: number;
    let fontPx: number;
    if (t.kind === "node") {
      const n = this.app.store.nodes.get(t.id);
      if (!n) return this.close(false);
      const p = view.toScreen({ x: n.x, y: n.y });
      x = p.x;
      y = p.y;
      w = Math.max(180, n.w * view.zoom);
      hgt = Math.max(t.mode === "label" ? 44 : 120, n.h * view.zoom);
      fontPx = t.mode === "label" ? 13 * view.zoom : t.mode === "code" ? 11 * view.zoom : 12 * view.zoom;
    } else {
      const e = this.app.store.edges.get(t.id);
      if (!e) return this.close(false);
      const mid = labelAnchor(this.app.scene.route(e));
      const p = view.toScreen(mid);
      w = 200;
      hgt = 40;
      x = p.x - w / 2;
      y = p.y - hgt / 2;
      fontPx = 11 * view.zoom;
    }
    const s = this.ta.style;
    s.left = `${Math.round(ox + x)}px`;
    s.top = `${Math.round(oy + y)}px`;
    s.width = `${Math.round(w)}px`;
    s.minHeight = `${Math.round(hgt)}px`;
    s.fontSize = `${Math.min(28, Math.max(12, fontPx)).toFixed(1)}px`;
    this.autoGrow();
  }

  private autoGrow(): void {
    this.ta.style.height = "auto";
    this.ta.style.height = `${this.ta.scrollHeight + 2}px`;
  }

  private onKey(e: KeyboardEvent): void {
    const t = this.target;
    if (!t) return;
    e.stopPropagation();
    const labelLike = t.kind === "edge" || t.mode === "label";
    if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey)) || (e.key === "Enter" && labelLike && !e.shiftKey)) {
      e.preventDefault();
      this.close(true);
      this.app.host.focus({ preventScroll: true });
      return;
    }
    if (e.key === "Tab" && t.kind === "node" && t.mode === "code") {
      e.preventDefault();
      const start = this.ta.selectionStart;
      const end = this.ta.selectionEnd;
      this.ta.setRangeText("  ", start, end, "end");
      this.autoGrow();
    }
  }

  close(commit: boolean): void {
    const t = this.target;
    if (!t) return;
    this.target = null;
    const value = this.ta.value;
    this.ta.hidden = true;
    if (!commit || value === this.original) return;
    if (t.kind === "node") this.app.setNodeText(t.id, value);
    else this.app.setEdgeLabel(t.id, value);
  }
}
