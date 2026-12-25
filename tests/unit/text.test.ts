import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { highlightLines, layoutCode, normalizeLanguage } from "../../src/core/text/code.ts";
import { decodeEntities, flowText, safeHref } from "../../src/core/text/layout.ts";
import { layoutMarkdown } from "../../src/core/text/markdown.ts";
import { ApproxMeasurer, CachedMeasurer, font } from "../../src/core/text/measure.ts";

const m = new ApproxMeasurer();
const body = font("sans", 12);

function textOf(runs: Array<{ text: string }>): string {
  return runs.map((r) => r.text).join(" ");
}

describe("text flow", () => {
  it("wraps words at the width and keeps every word", () => {
    const r = flowText([{ text: "alpha beta gamma delta epsilon zeta eta theta", font: body, ink: "ink" }], m, { x: 0, y: 0, maxWidth: 60, lineHeight: 1.4 });
    assert.ok(r.lines > 1);
    for (const run of r.runs) assert.ok(run.x + run.w <= 60.01, `run "${run.text}" overflows`);
    assert.equal(r.runs.map((x) => x.text.trim()).join(" ").split(/\s+/).join(" "), "alpha beta gamma delta epsilon zeta eta theta");
  });

  it("breaks a word longer than the line between characters", () => {
    const r = flowText([{ text: "x".repeat(80), font: body, ink: "ink" }], m, { x: 0, y: 0, maxWidth: 50, lineHeight: 1.4 });
    assert.ok(r.lines >= 3);
    assert.equal(r.runs.map((x) => x.text).join(""), "x".repeat(80));
  });

  it("breaks a 10,000-character word with few measurements and never splits a surrogate pair", () => {
    let calls = 0;
    const counting = { width: (t: string, f: Parameters<typeof m.width>[1]) => (calls++, m.width(t, f)) };
    const word = "[".repeat(5000) + "x" + "]".repeat(5000);
    const r = flowText([{ text: word, font: body, ink: "ink" }], counting, { x: 0, y: 0, maxWidth: 200, lineHeight: 1.4 });
    assert.equal(r.runs.map((x) => x.text).join(""), word);
    for (const run of r.runs) assert.ok(run.x + run.w <= 200.01);
    // A linear scan needed millions of measurements here; the search needs a few dozen per line.
    assert.ok(calls < r.lines * 40, `${calls} measurements for ${r.lines} lines`);
    const emoji = "\u{1F4E6}".repeat(40);
    const e = flowText([{ text: emoji, font: body, ink: "ink" }], m, { x: 0, y: 0, maxWidth: 45, lineHeight: 1.4 });
    for (const run of e.runs) assert.ok(!/[\uD800-\uDBFF]$/.test(run.text) && !/^[\uDC00-\uDFFF]/.test(run.text), `split pair in ${JSON.stringify(run.text)}`);
    assert.equal(e.runs.map((x) => x.text).join(""), emoji);
  });

  it("honours hard line breaks and a maximum height", () => {
    const r = flowText([{ text: "a\nb\nc\nd\ne", font: body, ink: "ink" }], m, { x: 0, y: 0, maxWidth: 100, lineHeight: 1.5, maxY: 40 });
    assert.equal(r.truncated, true);
    assert.equal(r.lines, 2);
  });

  it("centres lines when asked", () => {
    const r = flowText([{ text: "hi", font: body, ink: "ink" }], m, { x: 0, y: 0, maxWidth: 100, lineHeight: 1.4, align: "center" });
    const run = r.runs[0]!;
    assert.ok(Math.abs(run.x + run.w / 2 - 50) < 0.01);
  });

  it("caches measurements", () => {
    let calls = 0;
    const cached = new CachedMeasurer({
      width: (t) => {
        calls++;
        return t.length;
      },
    });
    cached.width("abc", body);
    cached.width("abc", body);
    assert.equal(calls, 1);
  });
});

describe("markdown notes are sanitised by construction", () => {
  it("shows raw HTML as literal text and never as markup", () => {
    const l = layoutMarkdown('<img src=x onerror="alert(1)">\n\n<script>alert(2)</script>', 300, m);
    const all = textOf(l.runs);
    assert.match(all, /<img src=x onerror="alert\(1\)">/);
    assert.match(all, /<script>alert\(2\)<\/script>/);
    assert.equal(l.links.length, 0);
  });

  it("drops javascript:, data: and relative link targets but keeps the text", () => {
    const l = layoutMarkdown("[a](javascript:alert(1)) [b](data:text/html,x) [c](/local) [d](https://ronin.example/docs) [e](mailto:team@ronin.example)", 400, m);
    assert.deepEqual(l.links.map((x) => x.href), ["https://ronin.example/docs", "mailto:team@ronin.example"]);
    const all = textOf(l.runs);
    for (const t of ["a", "b", "c", "d", "e"]) assert.ok(all.includes(t));
  });

  it("never loads images: only their alt text is shown", () => {
    const l = layoutMarkdown("![tracking pixel](https://tracker.example/p.png)", 300, m);
    assert.match(textOf(l.runs), /\[image: tracking pixel\]/);
    assert.equal(l.links.length, 0);
  });

  it("decodes entities to plain characters", () => {
    assert.equal(decodeEntities("a &amp; b &lt;c&gt; &#x41;&#66; &#0; &#xD800000;"), "a & b <c> AB \ufffd \ufffd");
    const l = layoutMarkdown("Fish &amp; chips", 300, m);
    assert.equal(textOf(l.runs), "Fish & chips");
  });

  it("vets link targets", () => {
    assert.equal(safeHref("https://x.example/a?b=1"), "https://x.example/a?b=1");
    assert.equal(safeHref(" JAVASCRIPT:alert(1)"), null);
    assert.equal(safeHref("https://x.example/\u0000"), null);
    assert.equal(safeHref("//x.example"), null);
    assert.equal(safeHref("mailto:a@b.example"), "mailto:a@b.example");
  });

  it("lays out headings, lists, task lists, quotes, rules, code and tables", () => {
    const src = [
      "# Gateway",
      "Handles **auth** and _routing_ with `jwt`.",
      "",
      "- first",
      "- [x] done",
      "- [ ] open",
      "",
      "1. one",
      "2. two",
      "",
      "> quoted",
      "",
      "---",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "| svc | port |",
      "|---|---|",
      "| api | 8080 |",
    ].join("\n");
    const l = layoutMarkdown(src, 260, m);
    const all = textOf(l.runs);
    for (const word of ["Gateway", "auth", "routing", "jwt", "first", "done", "open", "1.", "2.", "quoted", "const", "svc", "8080"]) {
      assert.ok(all.includes(word), `missing ${word} in ${all}`);
    }
    const kinds = new Set<string>(l.decos.map((d) => d.kind));
    for (const k of ["rule", "check", "bar", "box", "cell"]) assert.ok(kinds.has(k), `missing deco ${k}`);
    assert.equal(l.decos.filter((d) => d.kind === "check" && d.checked).length, 1);
    assert.ok(l.runs.some((r) => r.boxed && r.text === "jwt"));
    assert.ok(l.height > 100);
    for (const r of l.runs) assert.ok(r.x + r.w <= 260.5, `"${r.text}" runs past the note width`);
  });

  it("cuts content at the maximum height and says so", () => {
    const l = layoutMarkdown(Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n\n"), 200, m, 120);
    assert.equal(l.truncated, true);
    assert.ok(l.height <= 120);
  });

  it("survives hostile input sizes", () => {
    const l = layoutMarkdown("[".repeat(5000) + "x" + "]".repeat(5000), 200, m, 400);
    assert.ok(l.runs.length > 0);
    // marked overflows its stack on 5,000 nested quotes; the note falls back to plain text.
    const q = layoutMarkdown("> ".repeat(5000) + "deep", 200, m, 400);
    assert.ok(q.runs.length > 0);
  });
});

describe("code blocks", () => {
  it("normalises language names", () => {
    assert.equal(normalizeLanguage("TS"), "typescript");
    assert.equal(normalizeLanguage("yml"), "yaml");
    assert.equal(normalizeLanguage("brainfuck"), "plain");
    assert.equal(normalizeLanguage(undefined), "plain");
  });

  it("colours tokens and keeps the text exactly", () => {
    const code = "// claim a task\nconst rows = db.run(\"UPDATE tasks SET status = 'running'\");\nreturn 42;";
    const lines = highlightLines(code, "typescript");
    assert.equal(lines.length, 3);
    assert.equal(lines.map((l) => l.map((t) => t.text).join("")).join("\n"), code);
    const inks = new Set<string>(lines.flat().map((t) => t.ink));
    for (const ink of ["com", "kw", "str", "num"]) assert.ok(inks.has(ink), `missing ${ink}`);
  });

  it("lays out a gutter with line numbers", () => {
    const l = layoutCode("a\nb\nc", "plain", m);
    assert.equal(l.lines, 3);
    const numbers = l.runs.filter((r) => r.ink === "muted").map((r) => r.text);
    assert.deepEqual(numbers, ["1", "2", "3"]);
    assert.ok(l.gutter > 0);
  });

  it("plain text keeps markup characters as text", () => {
    const lines = highlightLines("<b>not bold</b>", "plain");
    assert.equal(lines[0]![0]!.text, "<b>not bold</b>");
  });
});
