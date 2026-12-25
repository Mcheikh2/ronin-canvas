// Data specifications of the built-in node types. Their drawing is in render/node-types.ts.

import { asRecord, DataError, optEnum, optNumber, optString, type NodeTypeSpec } from "./registry.ts";
import { SHAPE_KINDS, SHAPE_LABELS, type ShapeKind } from "./shapes.ts";
import { CODE_LANGUAGES, languageLabel, normalizeLanguage } from "./text/code.ts";
import type { CanvasNode, Rect } from "./types.ts";

const firstLine = (s: string, max = 60) => {
  const line = s.split("\n").find((l) => l.trim()) ?? "";
  const clean = line.replace(/^[#>\-*\s]+/, "").trim();
  return clean.length > max ? clean.slice(0, max - 1) + "\u2026" : clean;
};

export const boxSpec: NodeTypeSpec = {
  type: "box",
  label: "Box",
  defaultSize: { w: 160, h: 64 },
  minSize: { w: 24, h: 16 },
  defaultText: "Component",
  defaultData: () => ({ shape: "rect" }),
  validateData(raw) {
    const r = asRecord(raw);
    return { shape: optEnum<ShapeKind>(r, "shape", SHAPE_KINDS, "rect") };
  },
  textMode: "label",
  obstacle: true,
  describe: (n: CanvasNode) => `${SHAPE_LABELS[(n.data["shape"] as ShapeKind) ?? "rect"] ?? "Box"} "${firstLine(n.text) || "untitled"}"`,
};

export const noteSpec: NodeTypeSpec = {
  type: "note",
  label: "Markdown note",
  defaultSize: { w: 240, h: 140 },
  minSize: { w: 60, h: 40 },
  defaultText: "## Note\nWrite **markdown** here.",
  defaultData: () => ({}),
  validateData(raw) {
    asRecord(raw);
    return {};
  },
  textMode: "markdown",
  obstacle: true,
  describe: (n) => `Note "${firstLine(n.text) || "empty"}"`,
};

export const codeSpec: NodeTypeSpec = {
  type: "code",
  label: "Code block",
  defaultSize: { w: 320, h: 140 },
  minSize: { w: 80, h: 40 },
  defaultText: "// code",
  defaultData: () => ({ language: "typescript" }),
  validateData(raw) {
    const r = asRecord(raw);
    const lang = optString(r, "language", "plain", 40);
    const id = normalizeLanguage(lang);
    if (!CODE_LANGUAGES.some((c) => c.id === id)) throw new DataError("unknown language");
    return { language: id };
  },
  textMode: "code",
  obstacle: true,
  describe: (n) => `${languageLabel(String(n.data["language"] ?? "plain"))} code block, ${n.text.split("\n").length} lines`,
};

export const frameSpec: NodeTypeSpec = {
  type: "frame",
  label: "Frame",
  defaultSize: { w: 480, h: 320 },
  minSize: { w: 60, h: 40 },
  defaultText: "Frame",
  defaultData: () => ({}),
  validateData(raw) {
    asRecord(raw);
    return {};
  },
  textMode: "label",
  obstacle: false,
  describe: (n) => `Frame "${firstLine(n.text) || "untitled"}"`,
};

export const textSpec: NodeTypeSpec = {
  type: "text",
  label: "Text",
  defaultSize: { w: 200, h: 32 },
  minSize: { w: 20, h: 14 },
  defaultText: "Annotation",
  defaultData: () => ({ size: 14 }),
  validateData(raw) {
    const r = asRecord(raw);
    return { size: optNumber(r, "size", 14, 8, 96) };
  },
  textMode: "label",
  obstacle: false,
  describe: (n) => `Text "${firstLine(n.text) || "empty"}"`,
};

export const imageSpec: NodeTypeSpec = {
  type: "image",
  label: "Image",
  defaultSize: { w: 240, h: 160 },
  minSize: { w: 16, h: 16 },
  defaultText: "",
  defaultData: () => ({ asset: "" }),
  validateData(raw) {
    const r = asRecord(raw);
    const asset = optString(r, "asset", "", 80);
    if (asset && !/^a[0-9a-f]{16,64}$/.test(asset)) throw new DataError("asset must be an asset id");
    return { asset };
  },
  textMode: "label",
  obstacle: true,
  describe: (n) => `Image${n.text ? ` "${firstLine(n.text)}"` : ""}`,
};

/**
 * Node types drawn below connectors in their layer, like a sheet's backdrop: frames, and lifelines so the
 * messages of a sequence diagram lie on top of the dashed lines.
 */
export function drawnUnderConnectors(type: string): boolean {
  return type === "frame" || type === "lifeline";
}

/** Inner padding of a markdown note; render/node-types.ts draws with it and layouts size notes with it. */
export const NOTE_PAD_X = 12;
export const NOTE_PAD_Y = 10;
/** The folded corner of a note. */
export const NOTE_FOLD = 12;

/** Height of a lifeline's head box; messages attach to the line below it. */
export const LIFELINE_HEAD = 36;

/**
 * The rectangle connectors attach to. For a lifeline that is its centre line below the head, so messages
 * meet the dashed line; for everything else it is the node itself.
 */
export function attachRect(n: CanvasNode): Rect {
  if (n.type !== "lifeline") return n;
  const top = n.y + Math.min(LIFELINE_HEAD, n.h / 2);
  return { x: n.x + n.w / 2 - 0.5, y: top, w: 1, h: Math.max(1, n.y + n.h - top) };
}

/** A sequence-diagram participant: a head box and a dashed lifeline below it. */
export const lifelineSpec: NodeTypeSpec = {
  type: "lifeline",
  label: "Lifeline",
  defaultSize: { w: 140, h: 400 },
  minSize: { w: 40, h: 80 },
  defaultText: "Participant",
  defaultData: () => ({ actor: false }),
  validateData(raw) {
    const r = asRecord(raw);
    const actor = r["actor"];
    if (actor !== undefined && typeof actor !== "boolean") throw new DataError("actor must be true or false");
    return { actor: actor === true };
  },
  textMode: "label",
  obstacle: false,
  describe: (n) => `${n.data["actor"] ? "Actor" : "Participant"} "${firstLine(n.text) || "untitled"}"`,
};

export const BUILTIN_SPECS: readonly NodeTypeSpec[] = [boxSpec, noteSpec, codeSpec, frameSpec, textSpec, imageSpec, lifelineSpec];
