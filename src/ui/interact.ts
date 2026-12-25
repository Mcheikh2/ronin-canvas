// Pointer interaction on the canvas: select, move, marquee, resize, pan, create, connect. While dragging,
// the moved items are hidden from the document canvas and drawn on the overlay, so a drag costs the same
// in any size of drawing.

import { snap } from "../core/geometry.ts";
import type { CanvasEdge, CanvasNode, Id, Point, Rect, Side } from "../core/types.ts";
import type { DrawEnv } from "../render/draw-env.ts";
import { drawEdge } from "../render/edges.ts";
import { PALETTE } from "../render/theme.ts";
import { labelGround, typeOf } from "../render/world.ts";
import type { App, ToolId } from "./app.ts";
import { handlePoint, HANDLES, hitEdge, hitHandle, hitNode, hitPort, nodesInRect, edgesInRect, portPoint, SIDES, type Handle } from "./hit.ts";

const DRAG_THRESHOLD = 3;
export const GRID_SNAP = 10;
const MAX_LIVE_ROUTES = 150;

type Drag =
  | { kind: "pan"; last: Point }
  | { kind: "pending-move"; start: Point; startWorld: Point; ids: Id[] }
  | { kind: "move"; startWorld: Point; ids: Id[]; moving: Set<Id>; edges: CanvasEdge[]; dx: number; dy: number }
  | { kind: "marquee"; startWorld: Point; now: Point; additive: boolean }
  | { kind: "resize"; id: Id; handle: Handle; orig: Rect; rect: Rect; edges: CanvasEdge[] }
  | { kind: "create"; type: string; startWorld: Point; now: Point }
  | { kind: "connect"; from: Id; fromSide: Side | null; now: Point; target: Id | null; targetSide: Side | null };

export class Controller {
  private readonly app: App;
  private drag: Drag | null = null;
  private pointerId: number | null = null;
  hover: Id | null = null;
  private spaceDown = false;
  lastPointerWorld: Point = { x: 0, y: 0 };

  constructor(app: App) {
    this.app = app;
    const host = app.host;
    host.addEventListener("pointerdown", (e) => this.onDown(e));
    host.addEventListener("pointermove", (e) => this.onMove(e));
    host.addEventListener("pointerup", (e) => this.onUp(e));
    host.addEventListener("pointercancel", () => this.cancel());
    host.addEventListener("dblclick", (e) => this.onDoubleClick(e));
    host.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    host.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("keydown", (e) => {
      if (e.code === "Space" && !this.app.isTyping(e)) {
        this.spaceDown = true;
        this.updateCursor();
      }
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        this.spaceDown = false;
        this.updateCursor();
      }
    });
  }

  get dragging(): boolean {
    return this.drag !== null && this.drag.kind !== "pending-move";
  }

  private local(e: PointerEvent | MouseEvent | WheelEvent): Point {
    const r = this.app.host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private world(e: PointerEvent | MouseEvent): Point {
    const p = this.local(e);
    return this.app.view.toWorld(p.x, p.y);
  }

  private get zoom(): number {
    return this.app.view.zoom;
  }

  // ---- pointer down -----------------------------------------------------------------------------------

  private onDown(e: PointerEvent): void {
    if (this.drag) return;
    this.app.closeEditor(true);
    this.app.host.focus({ preventScroll: true });
    const w = this.world(e);
    this.lastPointerWorld = w;
    const tool = this.app.tool;
    if (e.button === 1 || (e.button === 0 && (this.spaceDown || tool === "hand"))) {
      this.begin(e, { kind: "pan", last: this.local(e) });
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    const sel = this.app.selection;
    if (tool === "select") {
      // Handles and ports of the selection come first.
      const only = sel.nodes.length === 1 && sel.edges.length === 0 ? this.app.store.nodes.get(sel.nodes[0]!) : undefined;
      if (only && this.app.store.isNodeEditable(only)) {
        const handle = hitHandle(only, w, this.zoom);
        if (handle) {
          this.begin(e, { kind: "resize", id: only.id, handle, orig: { x: only.x, y: only.y, w: only.w, h: only.h }, rect: { x: only.x, y: only.y, w: only.w, h: only.h }, edges: this.edgesOf([only.id]) });
          this.app.renderer.setHidden([only.id, ...this.edgesOf([only.id]).map((x) => x.id)]);
          return;
        }
      }
      const portNode = this.hover ? this.app.store.nodes.get(this.hover) : undefined;
      if (portNode && this.app.store.isNodeEditable(portNode)) {
        const side = hitPort(portNode, w, this.zoom);
        if (side) {
          this.begin(e, { kind: "connect", from: portNode.id, fromSide: null, now: w, target: null, targetSide: null });
          return;
        }
      }
      const node = hitNode(this.app.scene, w, this.zoom);
      if (node) {
        const ids = e.ctrlKey || e.metaKey ? [node.id] : [...this.app.expandGroup(node.id)];
        if (e.shiftKey) sel.toggle(ids);
        else if (!sel.hasNode(node.id)) sel.set(ids);
        if (sel.hasNode(node.id)) this.begin(e, { kind: "pending-move", start: this.local(e), startWorld: w, ids: [...sel.nodes] });
        return;
      }
      const edge = hitEdge(this.app.scene, w, this.zoom);
      if (edge) {
        if (e.shiftKey) sel.toggle([], [edge.id]);
        else sel.set([], [edge.id]);
        return;
      }
      if (!e.shiftKey) sel.clear();
      this.begin(e, { kind: "marquee", startWorld: w, now: w, additive: e.shiftKey });
      return;
    }
    if (tool === "connector") {
      const node = hitNode(this.app.scene, w, this.zoom);
      if (node) this.begin(e, { kind: "connect", from: node.id, fromSide: null, now: w, target: null, targetSide: null });
      return;
    }
    if (tool === "image") {
      void this.app.insertImageAt(w);
      return;
    }
    const type = TOOL_TYPES[tool];
    if (type) this.begin(e, { kind: "create", type, startWorld: w, now: w });
  }

  private begin(e: PointerEvent, drag: Drag): void {
    this.drag = drag;
    this.pointerId = e.pointerId;
    try {
      this.app.host.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer may already be gone */
    }
    this.app.renderer.invalidateOverlay();
  }

  // ---- pointer move -----------------------------------------------------------------------------------

  private onMove(e: PointerEvent): void {
    const w = this.world(e);
    this.lastPointerWorld = w;
    this.app.setPointerReadout(w);
    const d = this.drag;
    if (!d) {
      this.updateHover(w);
      return;
    }
    if (e.pointerId !== this.pointerId) return;
    switch (d.kind) {
      case "pan": {
        const p = this.local(e);
        this.app.view.panBy(p.x - d.last.x, p.y - d.last.y);
        d.last = p;
        this.app.viewChanged();
        break;
      }
      case "pending-move": {
        const p = this.local(e);
        if (Math.hypot(p.x - d.start.x, p.y - d.start.y) < DRAG_THRESHOLD) return;
        this.startMove(d.startWorld, d.ids);
        this.onMove(e);
        return;
      }
      case "move": {
        let dx = w.x - d.startWorld.x;
        let dy = w.y - d.startWorld.y;
        if (!e.altKey) {
          // Snap the moved group's top-left corner to the grid.
          const anchor = this.anchorOf(d.ids);
          if (anchor) {
            dx = snap(anchor.x + dx, GRID_SNAP) - anchor.x;
            dy = snap(anchor.y + dy, GRID_SNAP) - anchor.y;
          }
        }
        if (e.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        d.dx = dx;
        d.dy = dy;
        this.app.renderer.invalidateOverlay();
        break;
      }
      case "marquee":
        d.now = w;
        this.app.renderer.invalidateOverlay();
        break;
      case "resize":
        d.rect = this.resizeRect(d, w, e.shiftKey, e.altKey);
        this.app.renderer.invalidateOverlay();
        break;
      case "create":
        d.now = w;
        this.app.renderer.invalidateOverlay();
        break;
      case "connect": {
        d.now = w;
        const target = hitNode(this.app.scene, w, this.zoom);
        d.target = target && target.id !== d.from ? target.id : target && e.altKey ? target.id : null;
        d.targetSide = target ? nearestSide(target, w, this.zoom) : null;
        this.app.renderer.invalidateOverlay();
        break;
      }
    }
  }

  private anchorOf(ids: readonly Id[]): Point | null {
    let x = Infinity;
    let y = Infinity;
    for (const id of ids) {
      const n = this.app.store.nodes.get(id);
      if (!n) continue;
      x = Math.min(x, n.x);
      y = Math.min(y, n.y);
    }
    return Number.isFinite(x) ? { x, y } : null;
  }

  private startMove(startWorld: Point, ids: Id[]): void {
    const store = this.app.store;
    const editable = ids.filter((id) => {
      const n = store.nodes.get(id);
      return n && store.isNodeEditable(n);
    });
    if (editable.length === 0) {
      this.drag = null;
      return;
    }
    const moving = new Set<Id>(editable);
    for (const id of editable) {
      const n = store.nodes.get(id)!;
      if (n.type === "frame") for (const dsc of store.descendantsOf(id)) moving.add(dsc);
    }
    const edges = this.edgesOf(moving);
    this.drag = { kind: "move", startWorld, ids: editable, moving, edges, dx: 0, dy: 0 };
    this.app.renderer.setHidden([...moving, ...edges.map((e) => e.id)]);
  }

  private edgesOf(ids: Iterable<Id>): CanvasEdge[] {
    const out = new Map<Id, CanvasEdge>();
    for (const id of ids) {
      for (const eid of this.app.store.edgesOf(id)) {
        const e = this.app.store.edges.get(eid);
        if (e && this.app.scene.isLayerVisible(e.layer)) out.set(eid, e);
      }
    }
    return [...out.values()];
  }

  private resizeRect(d: Extract<Drag, { kind: "resize" }>, w: Point, keepRatio: boolean, free: boolean): Rect {
    const o = d.orig;
    const node = this.app.store.nodes.get(d.id);
    const spec = node ? typeOf(this.app.types, node.type) : null;
    const min = spec?.minSize ?? { w: 20, h: 20 };
    let x0 = o.x;
    let y0 = o.y;
    let x1 = o.x + o.w;
    let y1 = o.y + o.h;
    const px = free ? w.x : snap(w.x, GRID_SNAP);
    const py = free ? w.y : snap(w.y, GRID_SNAP);
    if (d.handle.includes("w")) x0 = Math.min(px, x1 - min.w);
    if (d.handle.includes("e")) x1 = Math.max(px, x0 + min.w);
    if (d.handle.startsWith("n")) y0 = Math.min(py, y1 - min.h);
    if (d.handle.startsWith("s")) y1 = Math.max(py, y0 + min.h);
    if (keepRatio && o.w > 0 && o.h > 0) {
      const ratio = o.w / o.h;
      const wNew = x1 - x0;
      const hNew = y1 - y0;
      if (wNew / hNew > ratio) {
        const hh = wNew / ratio;
        if (d.handle.startsWith("n")) y0 = y1 - hh;
        else y1 = y0 + hh;
      } else {
        const ww = hNew * ratio;
        if (d.handle.includes("w")) x0 = x1 - ww;
        else x1 = x0 + ww;
      }
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  private updateHover(w: Point): void {
    const tool = this.app.tool;
    let next: Id | null = null;
    if (tool === "select" || tool === "connector") {
      // Keep the hover while the pointer is over the hovered node's ports.
      const cur = this.hover ? this.app.store.nodes.get(this.hover) : undefined;
      if (cur && tool === "select" && hitPort(cur, w, this.zoom)) next = cur.id;
      else next = hitNode(this.app.scene, w, this.zoom)?.id ?? null;
    }
    if (next !== this.hover) {
      this.hover = next;
      this.app.renderer.invalidateOverlay();
    }
    this.updateCursor(w);
  }

  updateCursor(w: Point = this.lastPointerWorld): void {
    const host = this.app.host;
    const tool = this.app.tool;
    if (this.spaceDown || tool === "hand") {
      host.style.cursor = this.drag?.kind === "pan" ? "grabbing" : "grab";
      return;
    }
    if (tool !== "select") {
      host.style.cursor = "crosshair";
      return;
    }
    const sel = this.app.selection;
    const only = sel.nodes.length === 1 && sel.edges.length === 0 ? this.app.store.nodes.get(sel.nodes[0]!) : undefined;
    const handle = only ? hitHandle(only, w, this.zoom) : null;
    if (handle) {
      host.style.cursor = handle === "n" || handle === "s" ? "ns-resize" : handle === "e" || handle === "w" ? "ew-resize" : handle === "nw" || handle === "se" ? "nwse-resize" : "nesw-resize";
      return;
    }
    const hov = this.hover ? this.app.store.nodes.get(this.hover) : undefined;
    if (hov && hitPort(hov, w, this.zoom)) {
      host.style.cursor = "crosshair";
      return;
    }
    host.style.cursor = this.hover ? "move" : "default";
  }

  // ---- pointer up -------------------------------------------------------------------------------------

  private onUp(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== this.pointerId) return;
    this.drag = null;
    this.pointerId = null;
    try {
      this.app.host.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    const app = this.app;
    switch (d.kind) {
      case "move":
        app.renderer.setHidden([]);
        if (d.dx !== 0 || d.dy !== 0) app.moveSelection(d.ids, d.dx, d.dy);
        break;
      case "marquee": {
        const b = { minX: Math.min(d.startWorld.x, d.now.x), minY: Math.min(d.startWorld.y, d.now.y), maxX: Math.max(d.startWorld.x, d.now.x), maxY: Math.max(d.startWorld.y, d.now.y) };
        if ((b.maxX - b.minX) * this.zoom > 2 || (b.maxY - b.minY) * this.zoom > 2) {
          const crossing = d.now.x < d.startWorld.x;
          const nodes = nodesInRect(app.scene, b, crossing).map((n) => n.id);
          const edges = edgesInRect(app.scene, b).map((x) => x.id);
          const expanded = [...app.expandGroups(nodes)];
          if (d.additive) app.selection.add(expanded, edges);
          else app.selection.set(expanded, edges);
        }
        break;
      }
      case "resize":
        app.renderer.setHidden([]);
        if (d.rect.x !== d.orig.x || d.rect.y !== d.orig.y || d.rect.w !== d.orig.w || d.rect.h !== d.orig.h) app.resize(d.id, d.rect);
        break;
      case "create": {
        const dragged = Math.abs(d.now.x - d.startWorld.x) * this.zoom > 4 || Math.abs(d.now.y - d.startWorld.y) * this.zoom > 4;
        const rect = dragged ? normRect(d.startWorld, d.now, !e.altKey) : null;
        app.createAt(d.type, d.startWorld, rect);
        break;
      }
      case "connect":
        if (d.target) app.connect(d.from, d.target, d.targetSide && e.shiftKey ? d.targetSide : null);
        break;
      default:
        break;
    }
    app.renderer.invalidateOverlay();
    this.updateCursor();
  }

  cancel(): void {
    if (!this.drag) return;
    this.drag = null;
    this.pointerId = null;
    this.app.renderer.setHidden([]);
    this.app.renderer.invalidateOverlay();
  }

  private onDoubleClick(e: MouseEvent): void {
    if (this.app.tool !== "select") return;
    const w = this.world(e);
    const node = hitNode(this.app.scene, w, this.zoom);
    if (node) {
      this.app.selection.set([node.id]);
      this.app.editText(node.id);
      return;
    }
    const edge = hitEdge(this.app.scene, w, this.zoom);
    if (edge) {
      this.app.selection.set([], [edge.id]);
      this.app.editEdgeLabel(edge.id);
      return;
    }
    this.app.createAt("box", w, null);
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const p = this.local(e);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * unit * 0.0022);
      this.app.view.zoomAt(p.x, p.y, factor);
    } else if (e.shiftKey && e.deltaX === 0) {
      this.app.view.panBy(-e.deltaY * unit, 0);
    } else {
      this.app.view.panBy(-e.deltaX * unit, -e.deltaY * unit);
    }
    this.app.viewChanged();
  }

  // ---- overlay ----------------------------------------------------------------------------------------

  paint(env: DrawEnv): void {
    const app = this.app;
    const ctx = env.ctx;
    const store = app.store;
    const d = this.drag;
    const zoom = env.zoom;
    const px = (v: number) => v / zoom;

    // Items being dragged, drawn at their new place.
    if (d?.kind === "move") {
      const overrides = new Map<Id, CanvasNode>();
      for (const id of d.moving) {
        const n = store.nodes.get(id);
        if (n) overrides.set(id, { ...n, x: n.x + d.dx, y: n.y + d.dy });
      }
      this.paintEdges(env, d.edges, overrides);
      const order = app.scene.sortNodes([...overrides.values()]);
      for (const n of order) typeOf(app.types, n.type).draw(n, env);
      for (const n of order) if (d.ids.includes(n.id)) selectionBox(env, n);
    } else if (d?.kind === "resize") {
      const n = store.nodes.get(d.id);
      if (n) {
        const moved = { ...n, ...d.rect };
        this.paintEdges(env, d.edges, new Map([[n.id, moved]]));
        typeOf(app.types, n.type).draw(moved, env);
        selectionBox(env, moved);
        dimension(env, moved);
      }
    }

    // Hover outline and ports.
    const hov = this.hover ? store.nodes.get(this.hover) : undefined;
    if (hov && !d && !app.selection.hasNode(hov.id)) {
      ctx.strokeStyle = PALETTE.ink2;
      ctx.lineWidth = px(1);
      ctx.setLineDash([px(3), px(3)]);
      ctx.strokeRect(hov.x - px(3), hov.y - px(3), hov.w + px(6), hov.h + px(6));
      ctx.setLineDash([]);
    }
    if (hov && !d && store.isNodeEditable(hov) && (app.tool === "select" || app.tool === "connector") && hov.type !== "frame") {
      for (const s of SIDES) {
        const q = portPoint(hov, s, zoom);
        ctx.beginPath();
        ctx.arc(q.x, q.y, px(4), 0, Math.PI * 2);
        ctx.fillStyle = PALETTE.paper;
        ctx.fill();
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = px(1.2);
        ctx.stroke();
      }
    }

    // Selection.
    if (!(d?.kind === "move") && !(d?.kind === "resize")) {
      for (const id of app.selection.nodes) {
        const n = store.nodes.get(id);
        if (n) selectionBox(env, n);
      }
      const only = app.selection.nodes.length === 1 && app.selection.edges.length === 0 ? store.nodes.get(app.selection.nodes[0]!) : undefined;
      if (only && store.isNodeEditable(only)) {
        for (const h of HANDLES) {
          const q = handlePoint(only, h);
          const s = px(7);
          ctx.fillStyle = PALETTE.paper;
          ctx.fillRect(q.x - s / 2, q.y - s / 2, s, s);
          ctx.strokeStyle = PALETTE.select;
          ctx.lineWidth = px(1.2);
          ctx.strokeRect(q.x - s / 2, q.y - s / 2, s, s);
        }
      }
    }
    for (const id of app.selection.edges) {
      const e = store.edges.get(id);
      if (!e) continue;
      drawEdge(env, e, app.scene.route(e), PALETTE.select, 0.8, false);
    }

    if (d?.kind === "marquee") {
      const x = Math.min(d.startWorld.x, d.now.x);
      const y = Math.min(d.startWorld.y, d.now.y);
      const crossing = d.now.x < d.startWorld.x;
      ctx.fillStyle = PALETTE.selectSoft;
      ctx.fillRect(x, y, Math.abs(d.now.x - d.startWorld.x), Math.abs(d.now.y - d.startWorld.y));
      ctx.strokeStyle = PALETTE.select;
      ctx.lineWidth = px(1);
      ctx.setLineDash(crossing ? [px(5), px(3)] : []);
      ctx.strokeRect(x, y, Math.abs(d.now.x - d.startWorld.x), Math.abs(d.now.y - d.startWorld.y));
      ctx.setLineDash([]);
    }
    if (d?.kind === "create") {
      const r = normRect(d.startWorld, d.now, true);
      ctx.strokeStyle = PALETTE.select;
      ctx.lineWidth = px(1);
      ctx.setLineDash([px(4), px(3)]);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.setLineDash([]);
      dimension(env, r);
    }
    if (d?.kind === "connect") {
      const from = store.nodes.get(d.from);
      if (from) {
        const target = d.target ? store.nodes.get(d.target) : undefined;
        if (target) {
          selectionBox(env, target);
          const ghost = { id: "__preview__", layer: app.activeLayer, z: 0, from: { node: from.id, side: null, at: null }, to: { node: target.id, side: null, at: null }, route: app.defaultRoute, line: "solid", startMarker: "none", endMarker: "arrow", label: "" } as CanvasEdge;
          drawEdge(env, ghost, app.scene.route(ghost, new Map([[from.id, from]])), PALETTE.select, 0, false);
        } else {
          const c = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
          ctx.strokeStyle = PALETTE.select;
          ctx.lineWidth = px(1.2);
          ctx.setLineDash([px(5), px(4)]);
          ctx.beginPath();
          ctx.moveTo(c.x, c.y);
          ctx.lineTo(d.now.x, d.now.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
    app.paintKeyboardFocus(env);
  }

  private paintEdges(env: DrawEnv, edges: CanvasEdge[], overrides: Map<Id, CanvasNode>): void {
    const app = this.app;
    const live = edges.length <= MAX_LIVE_ROUTES;
    for (const e of edges) {
      if (live) {
        const route = app.scene.route(e, overrides);
        drawEdge(env, e, route, PALETTE.ink, 0, true, labelGround(app.scene, e, route, PALETTE.vellum));
        continue;
      }
      const a = overrides.get(e.from.node) ?? app.store.nodes.get(e.from.node);
      const b = overrides.get(e.to.node) ?? app.store.nodes.get(e.to.node);
      if (!a || !b) continue;
      env.ctx.strokeStyle = PALETTE.ink2;
      env.ctx.lineWidth = env.line(1);
      env.ctx.beginPath();
      env.ctx.moveTo(a.x + a.w / 2, a.y + a.h / 2);
      env.ctx.lineTo(b.x + b.w / 2, b.y + b.h / 2);
      env.ctx.stroke();
    }
  }
}

export const TOOL_TYPES: Partial<Record<ToolId, string>> = { box: "box", note: "note", code: "code", frame: "frame", text: "text", lifeline: "lifeline" };

function normRect(a: Point, b: Point, snapped: boolean): Rect {
  const s = (v: number) => (snapped ? snap(v, GRID_SNAP) : v);
  const x0 = s(Math.min(a.x, b.x));
  const y0 = s(Math.min(a.y, b.y));
  const x1 = s(Math.max(a.x, b.x));
  const y1 = s(Math.max(a.y, b.y));
  return { x: x0, y: y0, w: Math.max(GRID_SNAP, x1 - x0), h: Math.max(GRID_SNAP, y1 - y0) };
}

function nearestSide(n: CanvasNode, p: Point, zoom: number): Side | null {
  const side = hitPort(n, p, zoom);
  if (side) return side;
  const dx = (p.x - (n.x + n.w / 2)) / Math.max(1, n.w);
  const dy = (p.y - (n.y + n.h / 2)) / Math.max(1, n.h);
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "e" : "w") : dy > 0 ? "s" : "n";
}

function selectionBox(env: DrawEnv, r: Rect): void {
  const ctx = env.ctx;
  const g = 3 / env.zoom;
  ctx.strokeStyle = PALETTE.select;
  ctx.lineWidth = 1.5 / env.zoom;
  ctx.setLineDash([]);
  ctx.strokeRect(r.x - g, r.y - g, r.w + 2 * g, r.h + 2 * g);
}

/** Size readout next to a box being drawn or resized, in drawing units. */
function dimension(env: DrawEnv, r: Rect): void {
  const ctx = env.ctx;
  const z = env.zoom;
  const text = `${Math.round(r.w)} × ${Math.round(r.h)}`;
  ctx.font = `500 ${11 / z}px "IBM Plex Sans Condensed", "Arial Narrow", sans-serif`;
  const w = ctx.measureText(text).width;
  const x = r.x + r.w - w;
  const y = r.y + r.h + 16 / z;
  ctx.fillStyle = PALETTE.paper;
  ctx.fillRect(x - 3 / z, y - 11 / z, w + 6 / z, 14 / z);
  ctx.fillStyle = PALETTE.select;
  ctx.fillText(text, x, y);
}
