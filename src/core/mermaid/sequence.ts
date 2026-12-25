// Parser and layout for Mermaid sequence diagrams (the subset in docs/MERMAID.md). Participants become
// lifelines, messages become straight connectors fixed to the lifelines at their row, notes become note
// nodes and loop / alt / opt / par / critical / break / rect blocks become frames (one per section).

import { attachRect, LIFELINE_HEAD, NOTE_FOLD, NOTE_PAD_X, NOTE_PAD_Y } from "../builtin-specs.ts";
import { makeEdge, makeNode } from "../document.ts";
import { EDGE_LABEL_FONT, measureLabel } from "../text/label.ts";
import { flowText } from "../text/layout.ts";
import { layoutMarkdown } from "../text/markdown.ts";
import type { Measurer } from "../text/measure.ts";
import type { Bounds, CanvasEdge, CanvasNode, Fragment, LineStyle, Marker } from "../types.ts";
import { decodeLabel, MAX_SOURCE_CHARS, MermaidError, type MermaidWarning } from "./common.ts";

export interface SeqParticipant {
  id: string;
  label: string;
  actor: boolean;
}

export type SeqItem =
  | { kind: "message"; from: string; to: string; text: string; line: LineStyle; endMarker: Marker; startMarker: Marker; sourceLine: number }
  | { kind: "note"; placement: "left" | "right" | "over"; actors: string[]; text: string; sourceLine: number }
  | { kind: "open"; block: string; text: string; sourceLine: number }
  | { kind: "section"; block: string; text: string; sourceLine: number }
  | { kind: "close"; sourceLine: number };

export interface SequenceGraph {
  kind: "sequence";
  participants: SeqParticipant[];
  items: SeqItem[];
  autonumber: boolean;
  warnings: MermaidWarning[];
}

export const MAX_SEQ_ITEMS = 2000;
const BLOCKS = new Set(["loop", "alt", "opt", "par", "critical", "break", "rect"]);
const SECTIONS: Record<string, string> = { else: "alt", and: "par", option: "critical" };
const ARROWS: ReadonlyArray<{ token: string; line: LineStyle; end: Marker; start: Marker }> = [
  { token: "<<-->>", line: "dashed", end: "arrow", start: "arrow" },
  { token: "<<->>", line: "solid", end: "arrow", start: "arrow" },
  { token: "-->>", line: "dashed", end: "arrow", start: "none" },
  { token: "->>", line: "solid", end: "arrow", start: "none" },
  { token: "--x", line: "dashed", end: "cross", start: "none" },
  { token: "-x", line: "solid", end: "cross", start: "none" },
  { token: "--)", line: "dashed", end: "open", start: "none" },
  { token: "-)", line: "solid", end: "open", start: "none" },
  { token: "-->", line: "dashed", end: "none", start: "none" },
  { token: "->", line: "solid", end: "none", start: "none" },
];

/**
 * Splits `name as label` at the first " as " between whitespace, in linear time: the look-behind lets the
 * whitespace run match only where it starts. The former /^(.+?)(?:\s+as\s+(.+))?$/ tried every split of a
 * long run of spaces and took 30 s on a line of 190,000 spaces. `text` is trimmed; null when it is empty.
 */
export function splitAlias(text: string): { name: string; label: string | null } | null {
  if (!text) return null;
  const m = /(?<!\s)\s+as\s+/.exec(text);
  if (!m || m.index === 0 || m.index + m[0].length >= text.length) return { name: text, label: null };
  return { name: text.slice(0, m.index), label: text.slice(m.index + m[0].length) };
}

export function parseSequence(source: string): SequenceGraph {
  if (source.length > MAX_SOURCE_CHARS) throw new MermaidError(1, 1, `the source is longer than ${MAX_SOURCE_CHARS.toLocaleString("en")} characters`);
  const graph: SequenceGraph = { kind: "sequence", participants: [], items: [], autonumber: false, warnings: [] };
  const byId = new Map<string, SeqParticipant>();
  const warned = new Set<string>();
  const warn = (line: number, message: string) => {
    if (warned.has(message)) return;
    warned.add(message);
    graph.warnings.push({ line, message });
  };
  const participant = (raw: string, line: number, col: number): string => {
    const id = raw.trim();
    if (!id) throw new MermaidError(line, col, "expected a participant name");
    if (!byId.has(id)) {
      const p = { id, label: id, actor: false };
      byId.set(id, p);
      graph.participants.push(p);
    }
    return id;
  };
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const open: Array<{ block: string; line: number }> = [];
  let headerSeen = false;
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i]!;
    const commentAt = raw.indexOf("%%");
    const text = (commentAt === -1 ? raw : raw.slice(0, commentAt)).trim().replace(/;$/, "").trim();
    if (!text) continue;
    const col = raw.indexOf(text.charAt(0)) + 1;
    if (!headerSeen) {
      if (text !== "sequenceDiagram") throw new MermaidError(lineNo, col, `expected "sequenceDiagram", found "${text.slice(0, 24)}"`);
      headerSeen = true;
      continue;
    }
    if (graph.items.length >= MAX_SEQ_ITEMS) throw new MermaidError(lineNo, col, `more than ${MAX_SEQ_ITEMS} statements`);
    const word = /^[A-Za-z]+/.exec(text)?.[0] ?? "";
    const rest = text.slice(word.length).trim();
    if (word === "participant" || word === "actor") {
      const m = splitAlias(rest);
      if (!m) throw new MermaidError(lineNo, col, `expected a name after "${word}"`);
      const id = participant(m.name, lineNo, col);
      const p = byId.get(id)!;
      if (m.label) p.label = decodeLabel(m.label, (msg) => warn(lineNo, msg));
      p.actor = word === "actor";
      continue;
    }
    if (word === "create" || word === "destroy") {
      warn(lineNo, `"${word}" is not imported; participants are drawn for the whole diagram`);
      const decl = /^(?:participant|actor)\s+/.exec(rest);
      const m = decl ? splitAlias(rest.slice(decl[0].length)) : null;
      if (m) participant(m.name, lineNo, col);
      continue;
    }
    if (word === "autonumber") {
      graph.autonumber = true;
      continue;
    }
    if (word === "activate" || word === "deactivate") {
      warn(lineNo, "activation bars are not drawn");
      continue;
    }
    if (word === "title" || word === "accTitle" || word === "accDescr" || word === "links" || word === "link" || word === "properties" || word === "details") {
      warn(lineNo, `"${word}" is not imported`);
      continue;
    }
    if (word === "box") {
      warn(lineNo, "participant boxes are not drawn");
      open.push({ block: "box", line: lineNo });
      continue;
    }
    if (BLOCKS.has(word)) {
      open.push({ block: word, line: lineNo });
      graph.items.push({ kind: "open", block: word, text: word === "rect" ? "" : decodeLabel(rest, (msg) => warn(lineNo, msg)), sourceLine: lineNo });
      continue;
    }
    if (word in SECTIONS) {
      const top = open[open.length - 1];
      if (!top || top.block !== SECTIONS[word]) throw new MermaidError(lineNo, col, `"${word}" is only allowed inside "${SECTIONS[word]}"`);
      graph.items.push({ kind: "section", block: word, text: decodeLabel(rest, (msg) => warn(lineNo, msg)), sourceLine: lineNo });
      continue;
    }
    if (word === "end" && !rest) {
      const top = open.pop();
      if (!top) throw new MermaidError(lineNo, col, '"end" without an open block');
      if (top.block !== "box") graph.items.push({ kind: "close", sourceLine: lineNo });
      continue;
    }
    if (/^note$/i.test(word)) {
      // Split at the first colon by hand: /^(left of|right of|over)\s+([^:]+):(.*)$/ backtracked through every
      // split of a long run of spaces when the colon was missing (38 s for 190,000 spaces).
      const colon = rest.indexOf(":");
      const head = colon === -1 ? null : /^(left of|right of|over)\s+([\s\S]+)$/i.exec(rest.slice(0, colon));
      const m = head ? [head[0], head[1]!, head[2]!, rest.slice(colon + 1)] : null;
      if (!m) throw new MermaidError(lineNo, col, 'expected "Note left of A: text", "Note right of A: text" or "Note over A[,B]: text"');
      const placement = m[1]!.toLowerCase().startsWith("left") ? "left" : m[1]!.toLowerCase().startsWith("right") ? "right" : "over";
      const actors = m[2]!.split(",").map((a) => participant(a, lineNo, col));
      if (actors.length > 2) throw new MermaidError(lineNo, col, "a note can span at most two participants");
      if (placement !== "over" && actors.length !== 1) throw new MermaidError(lineNo, col, `"${m[1]}" takes one participant`);
      graph.items.push({ kind: "note", placement, actors, text: decodeLabel(m[3]!, (msg) => warn(lineNo, msg)), sourceLine: lineNo });
      continue;
    }
    // A message: <from><arrow>[+|-]<to>: text
    const colon = text.indexOf(":");
    const head = colon === -1 ? text : text.slice(0, colon);
    let arrowAt = -1;
    let arrow: (typeof ARROWS)[number] | null = null;
    for (let k = 0; k < head.length && !arrow; k++) {
      for (const a of ARROWS) {
        if (head.startsWith(a.token, k)) {
          arrowAt = k;
          arrow = a;
          break;
        }
      }
    }
    if (!arrow) throw new MermaidError(lineNo, col, `not a statement Ronin Canvas understands: "${text.slice(0, 32)}"`);
    if (colon === -1) warn(lineNo, "a message without text (\": text\") is drawn without a label");
    const fromRaw = head.slice(0, arrowAt);
    let toRaw = head.slice(arrowAt + arrow.token.length).trim();
    if (toRaw.startsWith("+") || toRaw.startsWith("-")) {
      warn(lineNo, "activation bars are not drawn");
      toRaw = toRaw.slice(1);
    }
    const from = participant(fromRaw, lineNo, col);
    const to = participant(toRaw, lineNo, col + arrowAt + arrow.token.length);
    graph.items.push({ kind: "message", from, to, text: colon === -1 ? "" : decodeLabel(text.slice(colon + 1), (msg) => warn(lineNo, msg)), line: arrow.line, endMarker: arrow.end, startMarker: arrow.start, sourceLine: lineNo });
  }
  if (!headerSeen) throw new MermaidError(1, 1, 'expected "sequenceDiagram"');
  const unclosed = open[open.length - 1];
  if (unclosed) throw new MermaidError(unclosed.line, 1, `"${unclosed.block}" is not closed with "end"`);
  return graph;
}

// ---- layout ------------------------------------------------------------------------------------------

const LAYER = "layer-import";
const ROW = 44;
const NOTE_TEXT_MAX = 220;
/** Space between a note and the lifeline it is beside, and between a note and the next lifeline. */
const NOTE_GAP = 14;

function textBlock(text: string, m: Measurer, maxWidth: number): { w: number; h: number } {
  if (!text) return { w: 0, h: 0 };
  const r = flowText([{ text, font: EDGE_LABEL_FONT, ink: "ink" }], m, { x: 0, y: 0, maxWidth, lineHeight: 1.25, align: "left" });
  let w = 0;
  for (const run of r.runs) w = Math.max(w, run.x + run.w);
  return { w: Math.ceil(w), h: Math.ceil(r.bottom) };
}

/** The size of a note node that shows `text` without cutting it, laid out as the note type lays it out. */
function noteSize(text: string, m: Measurer): { w: number; h: number } {
  const wide = layoutMarkdown(text, NOTE_TEXT_MAX, m);
  const textW = Math.min(NOTE_TEXT_MAX, Math.ceil(wide.width) + 2);
  const lay = layoutMarkdown(text, textW, m);
  return {
    w: Math.max(80, Math.ceil((textW + 2 * NOTE_PAD_X + NOTE_FOLD / 2) / 4) * 4),
    h: Math.max(40, Math.ceil((lay.height + 2 * NOTE_PAD_Y + 2) / 4) * 4),
  };
}

export function layoutSequence(graph: SequenceGraph, m: Measurer): { fragment: Fragment; bounds: Bounds } {
  const parts = graph.participants;
  const index = new Map(parts.map((p, i) => [p.id, i]));
  const widths = parts.map((p) => Math.max(120, Math.ceil((measureLabel(p.label, m, 220).w + 32) / 4) * 4));
  // Column gaps: wide enough for the heads and for the longest label of a message between neighbours.
  const gaps = parts.map((_, i) => (i === 0 ? 0 : Math.max(widths[i - 1]! / 2 + widths[i]! / 2 + 40, 180)));
  const noteSizes = new Map<SeqItem, { w: number; h: number }>();
  const widen = (i: number, need: number) => {
    if (i > 0 && i < parts.length) gaps[i] = Math.max(gaps[i]!, need);
  };
  for (const item of graph.items) {
    if (item.kind !== "note") continue;
    const size = noteSize(item.text, m);
    noteSizes.set(item, size);
    const at = index.get(item.actors[0]!)!;
    if (item.placement === "right") widen(at + 1, NOTE_GAP + size.w + NOTE_GAP);
    else if (item.placement === "left") widen(at, NOTE_GAP + size.w + NOTE_GAP);
    else if (item.actors.length === 1) {
      widen(at, size.w / 2 + NOTE_GAP);
      widen(at + 1, size.w / 2 + NOTE_GAP);
    }
  }
  let number = 0;
  for (const item of graph.items) {
    if (item.kind !== "message") continue;
    const a = index.get(item.from)!;
    const b = index.get(item.to)!;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const label = (graph.autonumber ? `${++number}. ` : "") + item.text;
    const need = textBlock(label, m, 260).w + 48;
    if (hi > lo) {
      let span = 0;
      for (let k = lo + 1; k <= hi; k++) span += gaps[k]!;
      if (span < need) gaps[hi] = gaps[hi]! + (need - span);
    } else if (lo + 1 < parts.length) {
      gaps[lo + 1] = Math.max(gaps[lo + 1]!, need + widths[lo]! / 2);
    }
  }
  const cx: number[] = [];
  let x = widths[0] ? widths[0] / 2 : 0;
  parts.forEach((_, i) => {
    if (i > 0) x += gaps[i]!;
    cx.push(x);
  });

  // Rows.
  let y = LIFELINE_HEAD + 28;
  number = 0;
  interface Pending { block: string; text: string; top: number; lo: number; hi: number; group: number[] }
  const stack: Pending[] = [];
  const frames: Array<{ x: number; y: number; w: number; h: number; text: string; depth: number }> = [];
  const messages: Array<{ from: number; to: number; y: number; y2: number; text: string; item: Extract<SeqItem, { kind: "message" }> }> = [];
  const notes: Array<{ x: number; y: number; w: number; h: number; text: string }> = [];
  const touch = (i: number) => {
    for (const s of stack) {
      s.lo = Math.min(s.lo, i);
      s.hi = Math.max(s.hi, i);
    }
  };
  const closeFrame = (p: Pending, bottom: number) => {
    const lo = p.lo === Infinity ? 0 : p.lo;
    const hi = p.hi === -Infinity ? parts.length - 1 : p.hi;
    const left = cx[lo]! - Math.max(widths[lo]! / 2, 60) - 8 + stack.length * 6;
    const right = cx[hi]! + Math.max(widths[hi]! / 2, 60) + 8 - stack.length * 6;
    p.group.push(frames.length);
    frames.push({ x: left, y: p.top, w: Math.max(80, right - left), h: Math.max(40, bottom - p.top), text: p.text, depth: stack.length });
  };
  // The sections of one block (alt / else, par / and, critical / option) share their left and right edges.
  const align = (group: number[]) => {
    const fs = group.map((g) => frames[g]!);
    const left = Math.min(...fs.map((f) => f.x));
    const right = Math.max(...fs.map((f) => f.x + f.w));
    for (const f of fs) {
      f.x = left;
      f.w = right - left;
    }
  };
  for (const item of graph.items) {
    if (item.kind === "message") {
      const a = index.get(item.from)!;
      const b = index.get(item.to)!;
      touch(a);
      touch(b);
      const label = (graph.autonumber ? `${++number}. ` : "") + item.text;
      const tb = textBlock(label, m, 260);
      const extra = Math.max(0, tb.h - 14);
      if (a === b) {
        y += extra;
        messages.push({ from: a, to: b, y, y2: y + 24, text: label, item });
        y += ROW + 24;
      } else {
        y += extra;
        messages.push({ from: a, to: b, y, y2: y, text: label, item });
        y += ROW;
      }
    } else if (item.kind === "note") {
      const idx = item.actors.map((id) => index.get(id)!);
      idx.forEach(touch);
      const { w, h } = noteSizes.get(item) ?? noteSize(item.text, m);
      let nx: number;
      let nw = w;
      if (item.placement === "left") nx = cx[idx[0]!]! - NOTE_GAP - w;
      else if (item.placement === "right") nx = cx[idx[0]!]! + NOTE_GAP;
      else {
        const lo = Math.min(...idx);
        const hi = Math.max(...idx);
        nw = lo === hi ? w : Math.max(w, cx[hi]! - cx[lo]! + 60);
        nx = (cx[lo]! + cx[hi]!) / 2 - nw / 2;
      }
      notes.push({ x: nx, y: y - 12, w: nw, h, text: item.text });
      y += h + 16;
    } else if (item.kind === "open") {
      stack.push({ block: item.block, text: blockTitle(item.block, item.text), top: y - 22, lo: Infinity, hi: -Infinity, group: [] });
      y += 30;
    } else if (item.kind === "section") {
      const top = stack.pop();
      if (top) {
        closeFrame(top, y - 14);
        stack.push({ block: top.block, text: blockTitle(item.block, item.text), top: y - 14, lo: top.lo, hi: top.hi, group: top.group });
      }
      y += 26;
    } else if (item.kind === "close") {
      const top = stack.pop();
      if (top) {
        closeFrame(top, y - 6);
        align(top.group);
      }
      y += 18;
    }
  }
  const height = Math.max(160, y + 20);

  const nodes: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  let z = 0;
  frames.sort((a, b) => a.depth - b.depth);
  frames.forEach((f, i) => nodes.push(makeNode({ id: `f${i}`, type: "frame", layer: LAYER, x: Math.round(f.x), y: Math.round(f.y), w: Math.round(f.w), h: Math.round(f.h), z: z++, text: f.text })));
  const lifelines = parts.map((p, i) => {
    const n = makeNode({ id: `p${i}`, type: "lifeline", layer: LAYER, x: Math.round(cx[i]! - widths[i]! / 2), y: 0, w: widths[i]!, h: Math.round(height), z: z++, text: p.label, data: { actor: p.actor } });
    nodes.push(n);
    return n;
  });
  notes.forEach((n, i) => nodes.push(makeNode({ id: `t${i}`, type: "note", layer: LAYER, x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h), z: z++, text: n.text })));
  let ez = 0;
  for (const msg of messages) {
    const a = lifelines[msg.from]!;
    const b = lifelines[msg.to]!;
    const ra = attachRect(a);
    const rb = attachRect(b);
    const atA = (msg.y - ra.y) / ra.h;
    const atB = (msg.y2 - rb.y) / rb.h;
    const rightward = msg.to >= msg.from;
    const fromSide = msg.from === msg.to ? "e" : rightward ? "e" : "w";
    const toSide = msg.from === msg.to ? "e" : rightward ? "w" : "e";
    edges.push(makeEdge({
      layer: LAYER,
      from: { node: a.id, side: fromSide, at: atA },
      to: { node: b.id, side: toSide, at: atB },
      z: ez++,
      route: "straight",
      line: msg.item.line,
      startMarker: msg.item.startMarker,
      endMarker: msg.item.endMarker,
      label: msg.text,
    }));
  }
  let bounds: Bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  if (nodes.length) {
    bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const n of nodes) {
      bounds.minX = Math.min(bounds.minX, n.x);
      bounds.minY = Math.min(bounds.minY, n.y);
      bounds.maxX = Math.max(bounds.maxX, n.x + n.w);
      bounds.maxY = Math.max(bounds.maxY, n.y + n.h);
    }
  }
  return { fragment: { nodes, edges, groups: [], assets: [] }, bounds };
}

function blockTitle(block: string, text: string): string {
  const name = block === "rect" ? "" : block.toUpperCase();
  return [name, text].filter(Boolean).join(" · ") || "BLOCK";
}
