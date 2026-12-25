// The layers panel and the inspector. They are rebuilt when what they show changes; focus inside them is
// kept across rebuilds so typing in a field is never interrupted.

import { addLayer, deleteLayer, moveLayer, moveToLayer, updateLayer, type AlignMode } from "../core/commands.ts";
import { CODE_LANGUAGES } from "../core/text/code.ts";
import { FILL_STYLES, LINE_STYLES, MARKERS, ROUTE_KINDS, STROKE_STYLES, WEIGHTS, type CanvasEdge, type CanvasNode, type Id } from "../core/types.ts";
import { typeOf } from "../render/world.ts";
import type { App } from "./app.ts";
import { button, h } from "./dom.ts";

const keys = new WeakMap<HTMLElement, string>();

function keepFocus(container: HTMLElement, rebuild: () => void): void {
  const active = document.activeElement as HTMLElement | null;
  const field = active && container.contains(active) ? active.dataset["field"] : undefined;
  const sel = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? [active.selectionStart, active.selectionEnd] : null;
  rebuild();
  if (!field) return;
  const next = container.querySelector<HTMLElement>(`[data-field="${CSS.escape(field)}"]`);
  if (!next) return;
  next.focus({ preventScroll: true });
  const start = sel?.[0];
  if (start != null && (next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement)) {
    try {
      next.setSelectionRange(start, sel?.[1] ?? null);
    } catch {
      /* number inputs have no selection */
    }
  }
}

// ---- layers ----------------------------------------------------------------------------------------------

export function renderLayers(app: App, el: HTMLElement): void {
  const store = app.store;
  const counts = new Map<Id, number>();
  for (const n of store.nodes.values()) counts.set(n.layer, (counts.get(n.layer) ?? 0) + 1);
  const key = `${store.layers.map((l) => `${l.id}:${l.name}:${l.visible}:${l.locked}:${counts.get(l.id) ?? 0}`).join("|")}#${app.activeLayer}#${app.selection.nodes.length}`;
  if (keys.get(el) === key) return;
  keys.set(el, key);
  keepFocus(el, () => {
    el.textContent = "";
    const active = store.layerById(app.activeLayer);
    const head = h(
      "div",
      { class: "panel-head" },
      h("h2", { class: "panel-title", id: "layers-h" }, "LAYERS"),
      h(
        "div",
        { class: "panel-tools" },
        button("Add a layer", { icon: "plus", className: "btn icon-btn", onClick: () => {
          const l = app.run(() => addLayer(store, `Layer ${store.layers.length + 1}`));
          if (l) app.setActiveLayer(l.id);
        } }),
        button(`Move layer "${active?.name ?? ""}" up`, { icon: "up", className: "btn icon-btn", onClick: () => app.run(() => moveLayer(store, app.activeLayer, 1)) }),
        button(`Move layer "${active?.name ?? ""}" down`, { icon: "down", className: "btn icon-btn", onClick: () => app.run(() => moveLayer(store, app.activeLayer, -1)) }),
        button(`Delete layer "${active?.name ?? ""}" and everything on it`, { icon: "trash", className: "btn icon-btn", onClick: () => {
          const l = store.layerById(app.activeLayer);
          if (!l) return;
          const n = counts.get(l.id) ?? 0;
          if (n > 0 && !window.confirm(`Delete layer "${l.name}" and its ${n} node${n > 1 ? "s" : ""}? You can undo this.`)) return;
          app.run(() => deleteLayer(store, l.id));
        } }),
      ),
    );
    const list = h("ul", { class: "layer-list", role: "list" });
    for (let i = store.layers.length - 1; i >= 0; i--) {
      const l = store.layers[i]!;
      const isActive = l.id === app.activeLayer;
      const radio = h("input", { type: "radio", name: "active-layer", checked: isActive, "aria-label": `Draw on layer ${l.name}`, "data-field": `active:${l.id}` });
      radio.addEventListener("change", () => app.setActiveLayer(l.id));
      const vis = button(l.visible ? `Hide layer ${l.name}` : `Show layer ${l.name}`, { icon: l.visible ? "eye" : "eye-off", className: "btn icon-btn", pressed: l.visible, onClick: () => app.run(() => updateLayer(store, l.id, { visible: !l.visible })) });
      vis.dataset["field"] = `vis:${l.id}`;
      const lock = button(l.locked ? `Unlock layer ${l.name}` : `Lock layer ${l.name}`, { icon: l.locked ? "lock" : "unlock", className: "btn icon-btn", pressed: l.locked, onClick: () => app.run(() => updateLayer(store, l.id, { locked: !l.locked })) });
      lock.dataset["field"] = `lock:${l.id}`;
      const name = h("input", { class: "layer-name", type: "text", value: l.name, "aria-label": `Name of layer ${l.name}`, maxlength: 200, "data-field": `name:${l.id}` });
      name.addEventListener("change", () => {
        const v = name.value.trim();
        if (v && v !== l.name) app.run(() => updateLayer(store, l.id, { name: v }));
        else name.value = l.name;
      });
      name.addEventListener("focus", () => app.setActiveLayer(l.id));
      const row = h("li", { class: `layer-row${isActive ? " active" : ""}${l.visible ? "" : " hidden-layer"}${l.locked ? " locked-layer" : ""}` }, radio, vis, lock, name, h("span", { class: "layer-count", title: "Nodes on this layer" }, String(counts.get(l.id) ?? 0)));
      list.append(row);
    }
    const moveBtn = button(`Move the selection to layer ${active?.name ?? ""}`, { text: "Move selection here", className: "btn btn-line wide", onClick: () => {
      const n = app.run(() => moveToLayer(store, app.selection.nodes, app.activeLayer));
      if (n) app.announce(`Moved ${n} node${n > 1 ? "s" : ""} to ${active?.name ?? "the layer"}`);
    } });
    moveBtn.disabled = app.selection.nodes.length === 0;
    el.append(head, list, moveBtn);
  });
}

// ---- inspector -------------------------------------------------------------------------------------------

function selectField(label: string, field: string, value: string, options: ReadonlyArray<readonly [string, string]>, onChange: (v: string) => void): HTMLElement {
  const id = `f-${field.replace(/[^\w-]/g, "_")}`;
  const sel = h("select", { id, "data-field": field }, ...options.map(([v, t]) => h("option", { value: v, selected: v === value }, t)));
  sel.addEventListener("change", () => onChange(sel.value));
  return h("div", { class: "field-row" }, h("label", { for: id }, label), sel);
}

function textField(label: string, field: string, value: string, onChange: (v: string) => void, opts: { maxlength?: number } = {}): HTMLElement {
  const id = `f-${field.replace(/[^\w-]/g, "_")}`;
  const input = h("input", { id, type: "text", value, "data-field": field, maxlength: opts.maxlength ?? 200 });
  input.addEventListener("change", () => onChange(input.value));
  return h("div", { class: "field-row" }, h("label", { for: id }, label), input);
}

function numberField(label: string, field: string, value: number, onChange: (v: number) => void, min?: number): HTMLElement {
  const id = `f-${field.replace(/[^\w-]/g, "_")}`;
  const input = h("input", { id, type: "number", value: Math.round(value * 100) / 100, step: 1, "data-field": field, min: min ?? null });
  input.addEventListener("change", () => {
    const v = Number(input.value);
    if (Number.isFinite(v)) onChange(v);
  });
  return h("div", { class: "field-row num" }, h("label", { for: id }, label), input);
}

function section(title: string, ...children: Array<HTMLElement | null>): HTMLElement {
  return h("div", { class: "insp-section" }, h("h3", { class: "insp-title" }, title), ...children);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function renderInspector(app: App, el: HTMLElement): void {
  const store = app.store;
  const sel = app.selection;
  const single = sel.nodes.length === 1 && sel.edges.length === 0 ? store.nodes.get(sel.nodes[0]!) : undefined;
  const edge = sel.edges.length === 1 && sel.nodes.length === 0 ? store.edges.get(sel.edges[0]!) : undefined;
  const key = single ? `n:${single.id}:${store.revision}` : edge ? `e:${edge.id}:${store.revision}` : sel.isEmpty ? `doc:${store.revision}:${app.defaultRoute}` : `m:${sel.all().join(",")}:${store.layers.length}`;
  if (keys.get(el) === key) return;
  keys.set(el, key);
  keepFocus(el, () => {
    el.textContent = "";
    el.append(h("div", { class: "panel-head" }, h("h2", { class: "panel-title", id: "inspector-h" }, "INSPECTOR")));
    const body = h("div", { class: "insp-body" });
    if (single) nodeInspector(app, single, body);
    else if (edge) edgeInspector(app, edge, body);
    else if (sel.isEmpty) documentInspector(app, body);
    else multiInspector(app, body);
    el.append(body);
  });
}

function documentInspector(app: App, body: HTMLElement): void {
  const meta = app.store.meta;
  body.append(
    section(
      "DRAWING",
      textField("Title", "meta:title", meta.title, (v) => app.setMeta({ title: v.trim() || "Untitled drawing" })),
      textField("Drawing no.", "meta:no", meta.drawingNo, (v) => app.setMeta({ drawingNo: v.trim() || "RC-0001" }), { maxlength: 40 }),
      textField("Revision", "meta:rev", meta.revision, (v) => app.setMeta({ revision: v.trim() || "A" }), { maxlength: 20 }),
      textField("Drawn by", "meta:by", meta.drawnBy, (v) => app.setMeta({ drawnBy: v.trim() })),
    ),
    section(
      "NEW CONNECTORS",
      selectField("Route", "doc:route", app.defaultRoute, ROUTE_KINDS.map((r) => [r, cap(r)] as const), (v) => {
        app.defaultRoute = v as CanvasEdge["route"];
        app.schedulePanels();
      }),
    ),
    section(
      "CONTENTS",
      h("p", { class: "insp-stat" }, `${app.store.nodes.size.toLocaleString("en")} nodes, ${app.store.edges.size.toLocaleString("en")} connectors, ${app.store.layers.length} layer${app.store.layers.length > 1 ? "s" : ""}, ${app.store.groups.size} group${app.store.groups.size === 1 ? "" : "s"}.`),
      h("p", { class: "insp-hint" }, "Select something to edit it. Double-click on the sheet to place a box."),
    ),
  );
}

function nodeInspector(app: App, n: CanvasNode, body: HTMLElement): void {
  const spec = typeOf(app.types, n.type);
  const store = app.store;
  const editable = store.isNodeEditable(n);
  body.append(h("p", { class: "insp-kind" }, spec.label.toUpperCase(), h("span", { class: "insp-id" }, ` ${n.id}`)));
  if (!editable) body.append(h("p", { class: "insp-hint" }, "This node is on a locked or hidden layer."));
  if (spec.textMode !== "none") {
    const id = "f-text";
    const ta = h("textarea", { id, class: `insp-text${spec.textMode === "code" ? " mono" : ""}`, rows: spec.textMode === "label" ? 2 : 6, "data-field": `text:${n.id}`, spellcheck: spec.textMode === "code" ? "false" : "true" });
    ta.value = n.text;
    ta.disabled = !editable;
    ta.addEventListener("change", () => app.setNodeText(n.id, ta.value, `text:${n.id}`));
    const label = spec.textMode === "markdown" ? "Markdown" : spec.textMode === "code" ? "Code" : n.type === "frame" ? "Title" : "Label";
    body.append(section("TEXT", h("label", { for: id, class: "sr-only" }, label), ta, h("p", { class: "insp-hint" }, spec.textMode === "markdown" ? "Markdown: headings, lists, tasks, tables, code and links (drawn, never opened or fetched). HTML is shown as text." : "Enter on the canvas edits this in place.")));
  }
  const geo = (key: "x" | "y" | "w" | "h", label: string) =>
    numberField(label, `geo:${key}`, n[key], (v) => {
      if (key === "x" || key === "y") app.moveSelection([n.id], key === "x" ? v - n.x : 0, key === "y" ? v - n.y : 0);
      else app.resize(n.id, { x: n.x, y: n.y, w: key === "w" ? Math.max(spec.minSize?.w ?? 10, v) : n.w, h: key === "h" ? Math.max(spec.minSize?.h ?? 10, v) : n.h });
    }, key === "w" || key === "h" ? 1 : undefined);
  body.append(section("PLACE", h("div", { class: "grid2" }, geo("x", "X"), geo("y", "Y"), geo("w", "W"), geo("h", "H"))));
  if (n.type !== "text" && n.type !== "image") {
    body.append(
      section(
        "STYLE",
        selectField("Outline", "style:stroke", n.style.stroke, STROKE_STYLES.map((s) => [s, cap(s)] as const), (v) => app.updateNodeProps(n.id, { style: { ...n.style, stroke: v as CanvasNode["style"]["stroke"] } }, "Change outline")),
        selectField("Fill", "style:fill", n.style.fill, FILL_STYLES.map((s) => [s, s === "ink" ? "Solid ink" : cap(s)] as const), (v) => app.updateNodeProps(n.id, { style: { ...n.style, fill: v as CanvasNode["style"]["fill"] } }, "Change fill")),
        selectField("Weight", "style:weight", n.style.weight, WEIGHTS.map((s) => [s, s === "hair" ? "Hairline" : cap(s)] as const), (v) => app.updateNodeProps(n.id, { style: { ...n.style, weight: v as CanvasNode["style"]["weight"] } }, "Change line weight")),
      ),
    );
  }
  if (spec.fields?.length) {
    const rows = spec.fields.map((f) => {
      const value = n.data[f.key];
      if (f.kind === "select") {
        const options = f.options ?? (f.key === "language" ? CODE_LANGUAGES.map((l) => ({ value: l.id, label: l.label })) : []);
        return selectField(f.label, `data:${f.key}`, String(value ?? ""), options.map((o) => [o.value, o.label] as const), (v) => app.updateNodeData(n.id, { [f.key]: v }, `Change ${f.label.toLowerCase()}`));
      }
      if (f.kind === "checkbox") {
        const id = `f-data-${f.key}`;
        const cb = h("input", { type: "checkbox", id, checked: value === true, "data-field": `data:${f.key}` });
        cb.addEventListener("change", () => app.updateNodeData(n.id, { [f.key]: cb.checked }, `Change ${f.label.toLowerCase()}`));
        return h("div", { class: "field-row check" }, cb, h("label", { for: id }, f.label));
      }
      if (f.kind === "number") return numberField(f.label, `data:${f.key}`, Number(value ?? 0), (v) => app.updateNodeData(n.id, { [f.key]: Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, v)) }, `Change ${f.label.toLowerCase()}`));
      return textField(f.label, `data:${f.key}`, String(value ?? ""), (v) => app.updateNodeData(n.id, { [f.key]: v }, `Change ${f.label.toLowerCase()}`));
    });
    body.append(section(spec.label.toUpperCase(), ...rows));
  }
  if (spec.actions?.length) body.append(section("ACTIONS", ...spec.actions.map((a) => button(a.label, { text: a.label, className: "btn btn-line wide", onClick: () => void app.runAction(n.id, a.id) }))));
  body.append(arrangeSection(app, [n.id]));
}

function arrangeSection(app: App, ids: readonly Id[]): HTMLElement {
  const store = app.store;
  const layerOptions = store.layers.map((l) => [l.id, l.name] as const);
  const first = store.nodes.get(ids[0]!);
  const grouped = ids.some((id) => store.nodes.get(id)?.group);
  const row = h(
    "div",
    { class: "btn-row" },
    button("Bring to front", { text: "Front", className: "btn btn-line", onClick: () => app.reorderSelection("front") }),
    button("Send to back", { text: "Back", className: "btn btn-line", onClick: () => app.reorderSelection("back") }),
    ids.length > 1 ? button("Group the selection", { text: "Group", className: "btn btn-line", onClick: () => app.groupSelection() }) : null,
    grouped ? button("Ungroup", { text: "Ungroup", className: "btn btn-line", onClick: () => app.ungroupSelection() }) : null,
    button("Duplicate", { text: "Duplicate", className: "btn btn-line", onClick: () => app.duplicateSelection() }),
    button("Delete", { text: "Delete", className: "btn btn-line danger", onClick: () => app.deleteSelection() }),
  );
  return section(
    "ARRANGE",
    row,
    selectField("Layer", "arrange:layer", first?.layer ?? "", layerOptions, (v) => app.run(() => moveToLayer(store, ids, v))),
  );
}

function multiInspector(app: App, body: HTMLElement): void {
  const sel = app.selection;
  body.append(h("p", { class: "insp-kind" }, `${sel.nodes.length} NODES${sel.edges.length ? `, ${sel.edges.length} CONNECTORS` : ""}`));
  if (sel.nodes.length >= 2) {
    const alignBtn = (mode: AlignMode, label: string) => button(`Align ${label}`, { text: label, className: "btn btn-line", onClick: () => app.alignSelection(mode) });
    body.append(
      section(
        "ALIGN",
        h("div", { class: "btn-row" }, alignBtn("left", "Left"), alignBtn("center", "Centre"), alignBtn("right", "Right")),
        h("div", { class: "btn-row" }, alignBtn("top", "Top"), alignBtn("middle", "Middle"), alignBtn("bottom", "Bottom")),
        h("div", { class: "btn-row" }, button("Distribute horizontally", { text: "Space across", className: "btn btn-line", onClick: () => app.distributeSelection("horizontal") }), button("Distribute vertically", { text: "Space down", className: "btn btn-line", onClick: () => app.distributeSelection("vertical") })),
      ),
    );
  }
  if (sel.nodes.length === 2) body.append(section("CONNECT", button("Connect the two selected nodes", { text: "Connect first → second (C)", className: "btn btn-line wide", onClick: () => app.connectSelected() })));
  if (sel.nodes.length) body.append(arrangeSection(app, sel.nodes));
  else body.append(section("ARRANGE", button("Delete", { text: "Delete", className: "btn btn-line danger", onClick: () => app.deleteSelection() })));
}

function edgeInspector(app: App, e: CanvasEdge, body: HTMLElement): void {
  const from = app.store.nodes.get(e.from.node);
  const to = app.store.nodes.get(e.to.node);
  const name = (n: CanvasNode | undefined) => (n ? (n.text.split("\n")[0] || typeOf(app.types, n.type).label).slice(0, 40) : "?");
  body.append(h("p", { class: "insp-kind" }, "CONNECTOR", h("span", { class: "insp-id" }, ` ${e.id}`)));
  body.append(h("p", { class: "insp-stat" }, `From "${name(from)}" to "${name(to)}"`));
  const markerLabel = (m: string) => (m === "none" ? "None" : m === "arrow" ? "Arrow" : m === "open" ? "Open arrow" : m === "circle" ? "Circle" : "Cross");
  body.append(
    section(
      "CONNECTOR",
      textField("Label", "edge:label", e.label, (v) => app.setEdgeLabel(e.id, v), { maxlength: 10_000 }),
      selectField("Route", "edge:route", e.route, ROUTE_KINDS.map((r) => [r, cap(r)] as const), (v) => app.updateEdgeProps(e.id, { route: v as CanvasEdge["route"] })),
      selectField("Line", "edge:line", e.line, LINE_STYLES.map((s) => [s, cap(s)] as const), (v) => app.updateEdgeProps(e.id, { line: v as CanvasEdge["line"] })),
      selectField("Start", "edge:start", e.startMarker, MARKERS.map((m) => [m, markerLabel(m)] as const), (v) => app.updateEdgeProps(e.id, { startMarker: v as CanvasEdge["startMarker"] })),
      selectField("End", "edge:end", e.endMarker, MARKERS.map((m) => [m, markerLabel(m)] as const), (v) => app.updateEdgeProps(e.id, { endMarker: v as CanvasEdge["endMarker"] })),
      h(
        "div",
        { class: "btn-row" },
        button("Reverse the direction", { text: "Reverse", className: "btn btn-line", onClick: () => app.updateEdgeProps(e.id, { from: e.to, to: e.from, startMarker: e.endMarker, endMarker: e.startMarker }) }),
        button("Let the ends choose their sides", { text: "Free ends", className: "btn btn-line", onClick: () => app.updateEdgeProps(e.id, { from: { ...e.from, side: null, at: null }, to: { ...e.to, side: null, at: null } }) }),
        button("Delete the connector", { text: "Delete", className: "btn btn-line danger", onClick: () => app.deleteSelection() }),
      ),
    ),
  );
}
