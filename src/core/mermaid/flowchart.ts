// Parser for Mermaid flowcharts (`flowchart` / `graph`). It reads the subset listed in docs/MERMAID.md and
// produces a plain graph; layout and conversion to the document model happen in layout.ts.

import type { ShapeKind } from "../shapes.ts";
import type { LineStyle, Marker } from "../types.ts";
import { Cursor, decodeLabel, MAX_SOURCE_CHARS, type MermaidWarning } from "./common.ts";

export type Direction = "TB" | "BT" | "LR" | "RL";

export interface FlowNode {
  id: string;
  label: string;
  shape: ShapeKind;
  /** The subgraph the node belongs to, or null. */
  parent: string | null;
  line: number;
}

export interface FlowEdge {
  from: string;
  to: string;
  label: string;
  line: LineStyle;
  startMarker: Marker;
  endMarker: Marker;
  /** Extra rank span from longer arrows (`--->` is 2). */
  length: number;
  /** `~~~`: affects layout only, not drawn. */
  invisible: boolean;
  sourceLine: number;
}

export interface FlowSubgraph {
  id: string;
  title: string;
  parent: string | null;
  line: number;
  /** From a "direction" statement inside the subgraph; used when the subgraph is laid out on its own. */
  direction: Direction | null;
}

export interface FlowchartGraph {
  kind: "flowchart";
  direction: Direction;
  title: string | null;
  nodes: Map<string, FlowNode>;
  edges: FlowEdge[];
  subgraphs: Map<string, FlowSubgraph>;
  warnings: MermaidWarning[];
}

export const MAX_FLOW_NODES = 3000;
export const MAX_FLOW_EDGES = 6000;

const DIRECTIONS: Record<string, Direction> = { TB: "TB", TD: "TB", BT: "BT", LR: "LR", RL: "RL" };
const IGNORED = new Set(["classDef", "class", "style", "linkStyle", "click", "accTitle", "accDescr", "callback", "href"]);
const ID_START = /[\p{L}\p{N}_]/u;
const ID_CHAR = /[\p{L}\p{N}_]/u;

/** Opening delimiters, longest first, with how they close and the shape they make. */
const SHAPES: ReadonlyArray<{ open: string; close: string; shape: ShapeKind }> = [
  { open: "(((", close: ")))", shape: "doublecircle" },
  { open: "((", close: "))", shape: "circle" },
  { open: "([", close: "])", shape: "stadium" },
  { open: "[[", close: "]]", shape: "subroutine" },
  { open: "[(", close: ")]", shape: "cylinder" },
  { open: "{{", close: "}}", shape: "hexagon" },
  { open: "[/", close: "/]", shape: "parallelogram" },
  { open: "[\\", close: "\\]", shape: "parallelogram-alt" },
  { open: "(", close: ")", shape: "chamfer" },
  { open: "[", close: "]", shape: "rect" },
  { open: "{", close: "}", shape: "diamond" },
  { open: ">", close: "]", shape: "asymmetric" },
];

/** Shape names of the `A@{ shape: … }` syntax that map onto ours. */
const NAMED_SHAPES: Record<string, ShapeKind> = {
  rect: "rect", proc: "rect", process: "rect", rectangle: "rect",
  rounded: "chamfer", event: "chamfer",
  stadium: "stadium", pill: "stadium", terminal: "stadium",
  subproc: "subroutine", subprocess: "subroutine", subroutine: "subroutine", "fr-rect": "subroutine",
  cyl: "cylinder", cylinder: "cylinder", db: "cylinder", database: "cylinder",
  circle: "circle", circ: "circle",
  "dbl-circ": "doublecircle", "double-circle": "doublecircle",
  diam: "diamond", diamond: "diamond", decision: "diamond", question: "diamond",
  hex: "hexagon", hexagon: "hexagon", prepare: "hexagon",
  "lean-r": "parallelogram", "lean-right": "parallelogram", "in-out": "parallelogram",
  "lean-l": "parallelogram-alt", "lean-left": "parallelogram-alt", "out-in": "parallelogram-alt",
  "trap-b": "trapezoid", trapezoid: "trapezoid", priority: "trapezoid",
  "trap-t": "trapezoid-alt", "inv-trapezoid": "trapezoid-alt", manual: "trapezoid-alt",
  doc: "document", document: "document",
  flag: "asymmetric", "odd": "asymmetric",
};

interface LinkInfo {
  label: string;
  line: LineStyle;
  startMarker: Marker;
  endMarker: Marker;
  length: number;
  invisible: boolean;
}

function markerOf(c: string | undefined): Marker {
  return c === "<" || c === ">" ? "arrow" : c === "o" ? "circle" : c === "x" ? "cross" : "none";
}

export function parseFlowchart(source: string, title: string | null = null): FlowchartGraph {
  if (source.length > MAX_SOURCE_CHARS) throw new Cursor("").error(`the source is longer than ${MAX_SOURCE_CHARS.toLocaleString("en")} characters`);
  const cur = new Cursor(source.replace(/\r\n?/g, "\n"));
  const graph: FlowchartGraph = { kind: "flowchart", direction: "TB", title, nodes: new Map(), edges: [], subgraphs: new Map(), warnings: [] };
  const warned = new Set<string>();
  const warn = (message: string, line = cur.lineOf()) => {
    const key = `${line}|${message}`;
    if (warned.has(key)) return;
    warned.add(key);
    graph.warnings.push({ line, message });
  };
  const stack: string[] = [];
  /** Nodes whose subgraph was set by a mention inside a subgraph block. */
  const placed = new Set<string>();
  /** Ids only ever referenced bare (no shape); may turn out to be subgraph ids. */
  const bare = new Set<string>();

  // ---- header -------------------------------------------------------------------------------------------
  skipBlankAndComments(cur);
  const head = cur.match(/(flowchart-elk|flowchart|graph)\b/y);
  if (!head) throw cur.error(`expected "flowchart" or "graph", found "${cur.restOfLine()}"`);
  if (head[1] === "flowchart-elk") warn("the ELK layout is not available; the diagram is laid out with dagre");
  cur.pos += head[0].length;
  cur.skipInline();
  const dir = cur.match(/([A-Za-z]{2})\b/y);
  if (dir) {
    const d = DIRECTIONS[dir[1]!.toUpperCase()];
    if (!d) throw cur.error(`unknown direction "${dir[1]}" (use TB, TD, BT, LR or RL)`);
    graph.direction = d;
    cur.pos += dir[0].length;
  } else if (cur.peek() === ">" || cur.peek() === "<" || cur.peek() === "^" || cur.peek() === "v") {
    const map: Record<string, Direction> = { ">": "LR", "<": "RL", "^": "BT", v: "TB" };
    graph.direction = map[cur.peek()]!;
    cur.pos++;
  }
  endStatement(cur);

  // ---- statements ---------------------------------------------------------------------------------------
  while (!cur.eof) {
    cur.skipInline();
    const c = cur.peek();
    if (c === "\n" || c === ";") {
      cur.pos++;
      continue;
    }
    if (cur.startsWith("%%")) {
      cur.skipLine();
      continue;
    }
    if (cur.eof) break;
    const kw = cur.match(/([A-Za-z]+)(?=[\s;:]|$)/y);
    const word = kw?.[1] ?? "";
    if (word === "subgraph") {
      cur.pos += word.length;
      openSubgraph();
      continue;
    }
    if (word === "end") {
      cur.pos += 3;
      if (!stack.length) throw cur.error('"end" without a matching "subgraph"', cur.pos - 3);
      stack.pop();
      endStatement(cur);
      continue;
    }
    if (word === "direction") {
      cur.pos += word.length;
      cur.skipInline();
      const d = cur.match(/([A-Za-z]{2})\b/y);
      if (!d || !DIRECTIONS[d[1]!.toUpperCase()]) throw cur.error("expected a direction after \"direction\"");
      cur.pos += d[0].length;
      const open = stack[stack.length - 1];
      if (open) graph.subgraphs.get(open)!.direction = DIRECTIONS[d[1]!.toUpperCase()]!;
      else warn("\"direction\" outside a subgraph is ignored; the first line sets the chart's direction");
      endStatement(cur);
      continue;
    }
    if (IGNORED.has(word)) {
      const line = cur.lineOf();
      if (word === "click" || word === "callback" || word === "href") warn("click handlers and links on nodes are not imported", line);
      else if (word === "accTitle" || word === "accDescr") warn(`${word} is not imported`, line);
      else warn(`${word} statements (colours and classes) are not imported; the drawing style is used`, line);
      if (word === "accDescr" && cur.src.slice(cur.pos).match(/^accDescr\s*\{/)) {
        const close = cur.src.indexOf("}", cur.pos);
        cur.pos = close === -1 ? cur.src.length : close + 1;
      } else {
        cur.skipLine();
      }
      continue;
    }
    parseChain();
  }
  if (stack.length) throw cur.error(`subgraph "${stack[stack.length - 1]}" is not closed with "end"`);

  // Ids referenced bare that name a subgraph are subgraph references, not nodes.
  for (const id of bare) if (graph.subgraphs.has(id)) graph.nodes.delete(id);
  for (const e of graph.edges) {
    for (const end of [e.from, e.to]) {
      if (!graph.nodes.has(end) && !graph.subgraphs.has(end)) throw cur.error(`internal: unknown end ${end}`);
    }
  }
  if (graph.nodes.size === 0 && graph.subgraphs.size === 0) warn("the chart has no nodes", 1);
  return graph;

  // ---- helpers (closures over the parse state) ------------------------------------------------------------

  function openSubgraph(): void {
    const line = cur.lineOf();
    cur.skipInline();
    const restStart = cur.pos;
    const nl = cur.src.indexOf("\n", cur.pos);
    const end = nl === -1 ? cur.src.length : nl;
    let rest = cur.src.slice(cur.pos, end);
    const comment = rest.indexOf("%%");
    if (comment !== -1) rest = rest.slice(0, comment);
    rest = rest.trim();
    if (!rest) throw cur.error("a subgraph needs a name", restStart);
    let id: string;
    let title: string;
    const bracket = /^([^\s[\]"]+)\s*\[(.*)\]$/.exec(rest);
    if (bracket) {
      id = bracket[1]!;
      title = decodeLabel(bracket[2]!, (m) => warn(m, line));
    } else if (/^".*"$/.test(rest)) {
      title = decodeLabel(rest, (m) => warn(m, line));
      id = title.replace(/\s+/g, "_");
    } else {
      title = decodeLabel(rest, (m) => warn(m, line));
      id = /^\S+$/.test(rest) ? rest : rest.replace(/\s+/g, "_");
    }
    if (graph.subgraphs.has(id)) throw cur.error(`subgraph "${id}" is defined twice`, restStart);
    graph.subgraphs.set(id, { id, title: title || id, parent: stack[stack.length - 1] ?? null, line, direction: null });
    stack.push(id);
    cur.pos = end;
  }

  function parseChain(): void {
    let left = parseGroup();
    for (;;) {
      cur.skipInline();
      const link = parseLink();
      if (!link) break;
      cur.skipInline();
      if (cur.eof || cur.peek() === "\n" || cur.peek() === ";") throw cur.error("a link needs a node after it");
      const right = parseGroup();
      for (const a of left) {
        for (const b of right) {
          if (graph.edges.length >= MAX_FLOW_EDGES) throw cur.error(`more than ${MAX_FLOW_EDGES} links`);
          graph.edges.push({ from: a, to: b, ...link, sourceLine: cur.lineOf() });
        }
      }
      left = right;
    }
    endStatement(cur);
  }

  function parseGroup(): string[] {
    const ids = [parseNodeRef()];
    for (;;) {
      const save = cur.pos;
      cur.skipInline();
      if (cur.peek() !== "&") {
        cur.pos = save;
        break;
      }
      cur.pos++;
      cur.skipInline();
      ids.push(parseNodeRef());
    }
    return ids;
  }

  function readId(): string | null {
    const start = cur.pos;
    if (!ID_START.test(cur.peek())) return null;
    cur.pos++;
    while (!cur.eof) {
      const ch = cur.peek();
      if (ID_CHAR.test(ch)) {
        cur.pos++;
        continue;
      }
      // A dash or dot inside an id is allowed when a word character follows ("api-gateway", "v1.2").
      if ((ch === "-" || ch === ".") && ID_CHAR.test(cur.peek(1)) && !(ch === "-" && (cur.peek(1) === "-" || cur.peek(1) === "."))) {
        cur.pos++;
        continue;
      }
      break;
    }
    return cur.src.slice(start, cur.pos);
  }

  function parseNodeRef(): string {
    const at = cur.pos;
    const id = readId();
    if (!id) throw cur.error(cur.eof ? "unexpected end of the chart" : `expected a node id, found "${cur.restOfLine()}"`);
    if (id === "end" || id === "subgraph") throw cur.error(`"${id}" is a keyword and cannot be a node id here`, at);
    const line = cur.lineOf(at);
    let label: string | null = null;
    let shape: ShapeKind | null = null;
    if (cur.startsWith("@{")) {
      const close = cur.src.indexOf("}", cur.pos);
      if (close === -1) throw cur.error('"@{" is not closed with "}"');
      const body = cur.src.slice(cur.pos + 2, close);
      cur.pos = close + 1;
      const shapeName = /(?:^|[,\s])shape\s*:\s*["']?([\w-]+)/.exec(body)?.[1];
      const labelText = /(?:^|[,\s])label\s*:\s*("(?:[^"\\]|\\.)*"|'[^']*'|[^,}]+)/.exec(body)?.[1];
      if (shapeName) {
        const s = NAMED_SHAPES[shapeName.toLowerCase()];
        if (!s) warn(`shape "${shapeName}" is not supported; a rectangle is used`, line);
        shape = s ?? "rect";
      }
      label = labelText !== undefined ? decodeLabel(labelText.replace(/^'|'$/g, ""), (m) => warn(m, line)) : null;
      if (label === null && shape === null) shape = "rect";
    } else {
      for (const sh of SHAPES) {
        if (!cur.startsWith(sh.open)) continue;
        // `[/` and `[\` close with either slash: the pair decides the shape.
        cur.pos += sh.open.length;
        const text = readShapeText(sh.open, sh.close);
        label = decodeLabel(text.text, (m) => warn(m, line));
        shape = sh.shape;
        if (sh.open === "[/" && text.close === "\\]") shape = "trapezoid";
        if (sh.open === "[\\" && text.close === "/]") shape = "trapezoid-alt";
        break;
      }
    }
    if (cur.startsWith(":::")) {
      cur.pos += 3;
      readId();
      warn("class names (:::name) are not imported", line);
    }
    let node = graph.nodes.get(id);
    if (!node) {
      if (graph.nodes.size >= MAX_FLOW_NODES) throw cur.error(`more than ${MAX_FLOW_NODES} nodes`, at);
      node = { id, label: label ?? id, shape: shape ?? "rect", parent: null, line };
      graph.nodes.set(id, node);
      if (shape === null) bare.add(id);
    } else if (shape !== null || label !== null) {
      if (label !== null) node.label = label;
      if (shape !== null) node.shape = shape;
      bare.delete(id);
    }
    const inside = stack[stack.length - 1];
    if (inside && !placed.has(id) && !graph.subgraphs.has(id)) {
      node.parent = inside;
      placed.add(id);
    }
    return id;
  }

  function readShapeText(open: string, close: string): { text: string; close: string } {
    const start = cur.pos;
    cur.skipInline();
    if (cur.peek() === '"') {
      const q = cur.pos;
      cur.pos++;
      while (!cur.eof && cur.peek() !== '"') cur.pos++;
      if (cur.eof) throw cur.error("a quoted label is not closed", q);
      cur.pos++;
      const text = cur.src.slice(q, cur.pos);
      cur.skipInline();
      const closes = open === "[/" || open === "[\\" ? ["/]", "\\]"] : [close];
      const found = closes.find((c) => cur.startsWith(c));
      if (!found) throw cur.error(`expected "${close}" after the label`);
      cur.pos += found.length;
      return { text, close: found };
    }
    const closes = open === "[/" || open === "[\\" ? ["/]", "\\]"] : [close];
    let best = -1;
    let bestClose = close;
    for (const c of closes) {
      const i = cur.src.indexOf(c, start);
      if (i !== -1 && (best === -1 || i < best)) {
        best = i;
        bestClose = c;
      }
    }
    const nl = cur.src.indexOf("\n", start);
    if (best === -1 || (nl !== -1 && nl < best)) throw cur.error(`the label opened with "${open}" is not closed with "${close}"`, start - open.length);
    cur.pos = best + bestClose.length;
    return { text: cur.src.slice(start, best), close: bestClose };
  }

  function parseLink(): LinkInfo | null {
    const at = cur.pos;
    const inv = cur.match(/~~~+/y);
    if (inv) {
      cur.pos += inv[0].length;
      return { label: "", line: "solid", startMarker: "none", endMarker: "none", length: Math.max(1, inv[0].length - 2), invisible: true };
    }
    // Plain and labelled links of the three families: normal (-), dotted (-.-) and thick (=).
    const normal = cur.match(/([<ox])?(-{2,})([>ox]?)/y);
    const dotted = cur.match(/([<ox])?-(\.+)-([>ox]?)/y);
    const thick = cur.match(/([<ox])?(={2,})([>ox=]?)/y);
    let info: LinkInfo | null = null;
    // As in Mermaid, "o" or "x" right after a link is always a marker: "A---oB" is a circle end to "B".
    const endOf = (m: RegExpExecArray): string => m[3] ?? "";
    if (dotted) {
      const end = endOf(dotted);
      cur.pos += (dotted[1] ? 1 : 0) + 2 + dotted[2]!.length + end.length;
      info = { label: "", line: "dashed", startMarker: markerOf(dotted[1]), endMarker: markerOf(end || undefined), length: dotted[2]!.length, invisible: false };
    } else if (normal) {
      const dashes = normal[2]!.length;
      const end = endOf(normal);
      if (dashes === 2 && end === "") {
        // `A-- text -->B`: a label between two halves.
        cur.pos += (normal[1] ? 1 : 0) + 2;
        info = labelled(/(-{2,})([>ox-])/y, "solid", markerOf(normal[1]), at);
      } else {
        cur.pos += (normal[1] ? 1 : 0) + dashes + end.length;
        info = { label: "", line: "solid", startMarker: markerOf(normal[1]), endMarker: markerOf(end || undefined), length: Math.max(1, end ? dashes - 1 : dashes - 2), invisible: false };
      }
    } else if (cur.match(/([<ox])?-\.(?!\.*-)/y)) {
      const m = cur.match(/([<ox])?-\./y)!;
      cur.pos += m[0].length;
      info = labelled(/(\.+)-([>ox]?)/y, "dashed", markerOf(m[1]), at);
    } else if (thick) {
      const eqs = thick[2]!.length;
      const end = endOf(thick);
      if (eqs === 2 && end === "") {
        cur.pos += (thick[1] ? 1 : 0) + 2;
        info = labelled(/(={2,})([>ox]?)/y, "thick", markerOf(thick[1]), at);
      } else {
        cur.pos += (thick[1] ? 1 : 0) + eqs + end.length;
        info = { label: "", line: "thick", startMarker: markerOf(thick[1]), endMarker: markerOf(end || undefined), length: Math.max(1, end ? eqs - 1 : eqs - 2), invisible: false };
      }
    }
    if (!info) return null;
    // `-->|label|`
    const save = cur.pos;
    cur.skipInline();
    if (cur.peek() === "|") {
      const close = cur.src.indexOf("|", cur.pos + 1);
      const nl = cur.src.indexOf("\n", cur.pos + 1);
      if (close === -1 || (nl !== -1 && nl < close)) throw cur.error('a link label opened with "|" is not closed');
      const line = cur.lineOf();
      info.label = decodeLabel(cur.src.slice(cur.pos + 1, close), (m) => warn(m, line));
      cur.pos = close + 1;
    } else {
      cur.pos = save;
    }
    return info;
  }

  function labelled(closeRe: RegExp, line: LineStyle, startMarker: Marker, at: number): LinkInfo {
    // Read the label up to the closing half, outside quotes, on this line.
    const start = cur.pos;
    let i = start;
    let inQuote = false;
    for (; i < cur.src.length; i++) {
      const ch = cur.src.charAt(i);
      if (ch === "\n") break;
      if (ch === '"') inQuote = !inQuote;
      if (inQuote) continue;
      closeRe.lastIndex = i;
      const m = closeRe.exec(cur.src);
      if (m && i > start) {
        const labelLine = cur.lineOf(start);
        const label = decodeLabel(cur.src.slice(start, i), (msg) => warn(msg, labelLine));
        cur.pos = i + m[0].length;
        const endChar = m[2] ?? "";
        const isEnd = endChar === ">" || endChar === "o" || endChar === "x";
        const run = m[1]!.length + (endChar === "-" ? 1 : 0);
        const length = line === "dashed" ? m[1]!.length : isEnd ? run - 1 : run - 2;
        return { label, line, startMarker, endMarker: isEnd ? markerOf(endChar) : "none", length: Math.max(1, length), invisible: false };
      }
      // Each closing half starts with a run of one character ("--", ".-", "=="), so where it does not match,
      // it does not match later in the same run either (the run only gets shorter): skip the run. Trying
      // every dot of a long dotted label took 20 s for 190,000 dots.
      if (!m && ch !== '"') while (cur.src.charAt(i + 1) === ch) i++;
    }
    throw cur.error("a link label is not followed by the rest of the link (for example \"-- text -->\")", at);
  }
}

function skipBlankAndComments(cur: Cursor): void {
  for (;;) {
    while (!cur.eof && /\s/.test(cur.peek())) cur.pos++;
    if (cur.startsWith("%%")) {
      cur.skipLine();
      continue;
    }
    return;
  }
}

/** A statement ends at a newline, a semicolon, a comment or the end of the source. */
function endStatement(cur: Cursor): void {
  cur.skipInline();
  if (cur.eof) return;
  const c = cur.peek();
  if (c === "\n" || c === ";") {
    cur.pos++;
    return;
  }
  if (cur.startsWith("%%")) {
    cur.skipLine();
    return;
  }
  throw cur.error(`unexpected "${cur.restOfLine()}"`);
}
