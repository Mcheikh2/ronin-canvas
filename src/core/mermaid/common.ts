// Shared pieces of the Mermaid importer: errors with positions, warnings, label text decoding and the
// cursor every parser reads through.

import { decodeEntities } from "../text/layout.ts";

export const MAX_SOURCE_CHARS = 200_000;

export class MermaidError extends Error {
  readonly line: number;
  readonly column: number;
  /** The message without its position, so the error can be sent from the worker and built again. */
  readonly reason: string;
  constructor(line: number, column: number, message: string) {
    super(`line ${line}, column ${column}: ${message}`);
    this.line = line;
    this.column = column;
    this.reason = message;
  }
}

/**
 * True for the error a JavaScript engine throws when the call stack runs out (dagre recurses along the
 * chart's longest path; a worker's stack is smaller than the page's).
 */
export function isStackOverflow(err: unknown): boolean {
  return err instanceof RangeError && /call stack|too much recursion/i.test(err.message);
}

export interface MermaidWarning {
  line: number;
  message: string;
}

/** A cursor over the source with line and column lookup. */
export class Cursor {
  readonly src: string;
  pos = 0;
  private readonly lineStarts: number[] = [0];

  constructor(src: string) {
    this.src = src;
    for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) this.lineStarts.push(i + 1);
  }

  get eof(): boolean {
    return this.pos >= this.src.length;
  }

  peek(offset = 0): string {
    return this.src.charAt(this.pos + offset);
  }

  startsWith(s: string): boolean {
    return this.src.startsWith(s, this.pos);
  }

  /** Matches a sticky regular expression at the cursor (does not move). */
  match(re: RegExp): RegExpExecArray | null {
    re.lastIndex = this.pos;
    return re.exec(this.src);
  }

  lineOf(pos = this.pos): number {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  }

  columnOf(pos = this.pos): number {
    return pos - this.lineStarts[this.lineOf(pos) - 1]! + 1;
  }

  error(message: string, pos = this.pos): MermaidError {
    return new MermaidError(this.lineOf(pos), this.columnOf(pos), message);
  }

  /** Skips spaces and tabs (not newlines). */
  skipInline(): void {
    while (this.pos < this.src.length) {
      const c = this.src.charCodeAt(this.pos);
      if (c === 32 || c === 9 || c === 13) this.pos++;
      else break;
    }
  }

  /** Skips to the end of the current line (leaving the newline). */
  skipLine(): void {
    const nl = this.src.indexOf("\n", this.pos);
    this.pos = nl === -1 ? this.src.length : nl;
  }

  /** What is left on this line, for error messages. */
  restOfLine(max = 24): string {
    const nl = this.src.indexOf("\n", this.pos);
    const s = this.src.slice(this.pos, nl === -1 ? this.src.length : nl).trim();
    return s.length > max ? `${s.slice(0, max)}…` : s;
  }
}

const MERMAID_NAMED: Record<string, string> = { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'", nbsp: "\u00a0", num: "#", semi: ";" };

/** Formatting tags Mermaid would render; here they are dropped and their text kept. */
const FORMAT_TAG = /<\/?(?:b|i|u|em|strong|small|sub|sup|span|code|s|del|mark)(?:\s[^<>]*)?>/gi;

/**
 * Turns label source into plain text: quotes and Markdown-string backticks removed, `<br>` to newlines,
 * Mermaid's `#name;` / `#123;` codes and HTML entities decoded, formatting tags dropped. Nothing is ever
 * interpreted as HTML.
 */
export function decodeLabel(raw: string, warn?: (message: string) => void): string {
  let s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1);
  if (s.length >= 2 && s.startsWith("`") && s.endsWith("`")) s = s.slice(1, -1);
  s = s.replace(/<br\s*\/?>/gi, "\n");
  if (FORMAT_TAG.test(s)) {
    warn?.("HTML formatting in labels is imported as plain text");
    s = s.replace(FORMAT_TAG, "");
  }
  FORMAT_TAG.lastIndex = 0;
  s = s.replace(/#(\d{1,7}|[a-zA-Z]{2,8});/g, (whole, code: string) => {
    if (/^\d+$/.test(code)) {
      const cp = Number(code);
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : "\ufffd";
    }
    return MERMAID_NAMED[code.toLowerCase()] ?? whole;
  });
  s = decodeEntities(s);
  return s
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .trim();
}

/** Removes a YAML front-matter block (`---` … `---`) and returns its title, keeping line numbers. */
export function stripFrontMatter(src: string): { body: string; title: string | null } {
  const m = /^\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  if (!m) return { body: src, title: null };
  const title = /^title:\s*(.+)$/m.exec(m[1]!)?.[1]?.trim().replace(/^["']|["']$/g, "") ?? null;
  const blank = m[0].replace(/[^\n]/g, "");
  return { body: blank + src.slice(m[0].length), title };
}

export type DiagramKind = "flowchart" | "sequence";

/** Finds the diagram type from the first statement, skipping comments, directives and blank lines. */
export function detectDiagram(src: string): { kind: DiagramKind | null; keyword: string; line: number } {
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (!t || t.startsWith("%%")) continue;
    const word = /^[A-Za-z][\w-]*/.exec(t)?.[0] ?? t.slice(0, 20);
    if (word === "flowchart" || word === "graph" || word === "flowchart-elk") return { kind: "flowchart", keyword: word, line: i + 1 };
    if (word === "sequenceDiagram") return { kind: "sequence", keyword: word, line: i + 1 };
    return { kind: null, keyword: word, line: i + 1 };
  }
  return { kind: null, keyword: "", line: 1 };
}
