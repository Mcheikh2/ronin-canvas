// Code blocks: Prism (MIT) tokenizes, this module turns tokens into positioned runs. No HTML is produced.

import "./prism-setup.ts";
import Prism from "prismjs";
import "prismjs/components/prism-typescript.js";
import "prismjs/components/prism-json.js";
import "prismjs/components/prism-python.js";
import "prismjs/components/prism-rust.js";
import "prismjs/components/prism-go.js";
import "prismjs/components/prism-java.js";
import "prismjs/components/prism-c.js";
import "prismjs/components/prism-cpp.js";
import "prismjs/components/prism-csharp.js";
import "prismjs/components/prism-sql.js";
import "prismjs/components/prism-bash.js";
import "prismjs/components/prism-yaml.js";
import "prismjs/components/prism-toml.js";
import "prismjs/components/prism-docker.js";
import "prismjs/components/prism-diff.js";
import type { InkRole, TextRun } from "./layout.ts";
import { font, type FontSpec, type Measurer } from "./measure.ts";

export const CODE_LANGUAGES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "plain", label: "Plain text" },
  { id: "typescript", label: "TypeScript" },
  { id: "javascript", label: "JavaScript" },
  { id: "json", label: "JSON" },
  { id: "python", label: "Python" },
  { id: "rust", label: "Rust" },
  { id: "go", label: "Go" },
  { id: "java", label: "Java" },
  { id: "c", label: "C" },
  { id: "cpp", label: "C++" },
  { id: "csharp", label: "C#" },
  { id: "sql", label: "SQL" },
  { id: "bash", label: "Shell" },
  { id: "yaml", label: "YAML" },
  { id: "toml", label: "TOML" },
  { id: "docker", label: "Dockerfile" },
  { id: "markup", label: "HTML / XML" },
  { id: "css", label: "CSS" },
  { id: "diff", label: "Diff" },
];

const ALIASES: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  py: "python",
  rs: "rust",
  golang: "go",
  "c++": "cpp",
  cs: "csharp",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  yml: "yaml",
  dockerfile: "docker",
  html: "markup",
  xml: "markup",
  svg: "markup",
  text: "plain",
  txt: "plain",
};

export function normalizeLanguage(lang: string | null | undefined): string {
  const l = (lang ?? "").trim().toLowerCase();
  if (!l) return "plain";
  const id = ALIASES[l] ?? l;
  return CODE_LANGUAGES.some((c) => c.id === id) ? id : "plain";
}

export function languageLabel(id: string): string {
  return CODE_LANGUAGES.find((c) => c.id === id)?.label ?? "Plain text";
}

const TOKEN_INK: Record<string, InkRole> = {
  keyword: "kw",
  boolean: "num",
  number: "num",
  constant: "num",
  string: "str",
  char: "str",
  "template-string": "str",
  "attr-value": "str",
  regex: "str",
  url: "str",
  comment: "com",
  prolog: "com",
  doctype: "com",
  cdata: "com",
  function: "fn",
  "function-name": "fn",
  "class-name": "type",
  builtin: "type",
  "type-annotation": "type",
  namespace: "type",
  tag: "kw",
  selector: "kw",
  "attr-name": "attr",
  property: "attr",
  key: "attr",
  operator: "op",
  punctuation: "punc",
  inserted: "fn",
  deleted: "kw",
  variable: "attr",
  "important": "kw",
};

export interface CodeToken {
  text: string;
  ink: InkRole;
}

/** Splits code into lines of coloured tokens. Unknown languages are plain text. */
export function highlightLines(code: string, language: string): CodeToken[][] {
  const lang = normalizeLanguage(language);
  const grammar = lang === "plain" ? undefined : Prism.languages[lang];
  const lines: CodeToken[][] = [[]];
  const push = (text: string, ink: InkRole) => {
    const parts = text.split("\n");
    parts.forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines[lines.length - 1]!.push({ text: part.replace(/\t/g, "  "), ink });
    });
  };
  if (!grammar) {
    push(code, "ink");
    return lines;
  }
  const walk = (stream: Array<string | Prism.Token> | string | Prism.Token, inherited: InkRole) => {
    if (typeof stream === "string") {
      push(stream, inherited);
      return;
    }
    if (Array.isArray(stream)) {
      for (const s of stream) walk(s, inherited);
      return;
    }
    const ink = TOKEN_INK[stream.type] ?? (Array.isArray(stream.alias) ? stream.alias.map((a) => TOKEN_INK[a]).find(Boolean) : stream.alias ? TOKEN_INK[stream.alias] : undefined) ?? inherited;
    walk(stream.content as Array<string | Prism.Token> | string | Prism.Token, ink);
  };
  walk(Prism.tokenize(code, grammar), "ink");
  return lines;
}

export const CODE_FONT: FontSpec = font("mono", 11, 400, false);
export const CODE_FONT_ITALIC: FontSpec = font("mono", 11, 400, true);
export const CODE_LINE_HEIGHT = 15.5;

export interface CodeLayout {
  runs: TextRun[];
  lines: number;
  /** Width of the widest line, without the gutter. */
  contentWidth: number;
  gutter: number;
  height: number;
}

/**
 * Lays out code with a line-number gutter. Long lines are not wrapped; the renderer clips them at the
 * node's edge. Comments are set in italic.
 */
export function layoutCode(code: string, language: string, m: Measurer, maxLines = 2000): CodeLayout {
  const lines = highlightLines(code, language).slice(0, maxLines);
  const digits = String(lines.length).length;
  const gutter = m.width("0".repeat(Math.max(2, digits)), CODE_FONT) + 14;
  const runs: TextRun[] = [];
  let contentWidth = 0;
  lines.forEach((tokens, i) => {
    const baseline = i * CODE_LINE_HEIGHT + CODE_LINE_HEIGHT * 0.5 + CODE_FONT.size * 0.36;
    const num = String(i + 1);
    runs.push({ text: num, x: gutter - 8 - m.width(num, CODE_FONT), y: baseline, w: m.width(num, CODE_FONT), font: CODE_FONT, ink: "muted", underline: false, strike: false, href: null, boxed: false });
    let x = gutter;
    for (const t of tokens) {
      const f = t.ink === "com" ? CODE_FONT_ITALIC : CODE_FONT;
      const w = m.width(t.text, f);
      runs.push({ text: t.text, x, y: baseline, w, font: f, ink: t.ink, underline: false, strike: false, href: null, boxed: false });
      x += w;
    }
    contentWidth = Math.max(contentWidth, x - gutter);
  });
  return { runs, lines: lines.length, contentWidth, gutter, height: lines.length * CODE_LINE_HEIGHT };
}
