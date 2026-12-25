// Example plugin: a "service status" node fed by a local JSON file the user picks. It shows how a custom
// node type validates its data, draws itself on the canvas and in SVG, adds inspector fields and an
// action, and labels where its data came from. It never touches the network: the file is read only when
// the user picks it, through the narrow PluginHost.
//
// Register it with registry.register(serviceStatusType) (see src/plugins.ts and docs/PLUGINS.md).

import { asRecord, DataError } from "../../../src/core/registry.ts";
import { flowText, type TextRun } from "../../../src/core/text/layout.ts";
import { font } from "../../../src/core/text/measure.ts";
import type { CanvasNode } from "../../../src/core/types.ts";
import { drawRuns, type DrawEnv } from "../../../src/render/draw-env.ts";
import type { NodeTypeDefinition, SvgEnv } from "../../../src/render/node-types.ts";
import { esc, n, svgRuns } from "../../../src/render/svg.ts";
import { PALETTE } from "../../../src/render/theme.ts";

export type ServiceState = "up" | "degraded" | "down" | "unknown";
export interface ServiceRow {
  name: string;
  status: ServiceState;
  detail: string;
}
export interface ServiceStatusData {
  services: ServiceRow[];
  /** File name the data was loaded from ("" before any load). */
  source: string;
  loadedAt: string;
  /** True when the file says it holds fixture (made-up) data. */
  fixture: boolean;
}

export const MAX_SERVICES = 40;
export const MAX_FILE_BYTES = 256 * 1024;
const STATES: readonly ServiceState[] = ["up", "degraded", "down", "unknown"];
const HEADER = 22;
const ROW = 22;
const FOOTER = 30;
const TITLE_FONT = font("sans", 10, 600);
const NAME_FONT = font("sans", 12, 500);
const STATE_FONT = font("sans", 9.5, 600);
const DETAIL_FONT = font("mono", 9.5, 400);
const FOOT_FONT = font("sans", 9, 400, true);

function str(v: unknown, field: string, max: number): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new DataError(`${field} must be text`);
  if (v.length > max) throw new DataError(`${field} is longer than ${max} characters`);
  return v;
}

/** Validates node data (also used for the files the user loads). Throws DataError with a reason. */
export function validateStatusData(raw: unknown): ServiceStatusData {
  const r = asRecord(raw);
  const list = r["services"] ?? [];
  if (!Array.isArray(list)) throw new DataError("services must be a list");
  if (list.length > MAX_SERVICES) throw new DataError(`at most ${MAX_SERVICES} services`);
  const services = list.map((item, i): ServiceRow => {
    const o = asRecord(item);
    const name = str(o["name"], `services[${i}].name`, 80).trim();
    if (!name) throw new DataError(`services[${i}] has no name`);
    const status = String(o["status"] ?? "unknown").toLowerCase();
    if (!STATES.includes(status as ServiceState)) throw new DataError(`services[${i}].status must be one of ${STATES.join(", ")}`);
    return { name, status: status as ServiceState, detail: str(o["detail"], `services[${i}].detail`, 120) };
  });
  const fixture = r["fixture"];
  if (fixture !== undefined && typeof fixture !== "boolean") throw new DataError("fixture must be true or false");
  return { services, source: str(r["source"], "source", 200), loadedAt: str(r["loadedAt"], "loadedAt", 40), fixture: fixture === true };
}

function dataOf(node: CanvasNode): ServiceStatusData {
  try {
    return validateStatusData(node.data);
  } catch {
    return { services: [], source: "", loadedAt: "", fixture: false };
  }
}

interface Layout {
  runs: TextRun[];
  glyphs: Array<{ x: number; y: number; state: ServiceState }>;
  rows: number;
}

function layout(node: CanvasNode, env: { m: SvgEnv["m"] }): Layout {
  const d = dataOf(node);
  const m = env.m;
  const runs: TextRun[] = [];
  const title = `SERVICE STATUS${node.text ? ` · ${node.text.toUpperCase()}` : ""}`;
  runs.push(...flowText([{ text: title, font: TITLE_FONT, ink: "paper" }], m, { x: node.x + 8, y: node.y + 5, maxWidth: node.w - 16, lineHeight: 1.2, maxY: node.y + HEADER, keepFirstLine: true }).runs);
  const glyphs: Layout["glyphs"] = [];
  const maxRows = Math.max(0, Math.floor((node.h - HEADER - FOOTER - 6) / ROW));
  const shown = d.services.slice(0, maxRows);
  shown.forEach((s, i) => {
    const y = node.y + HEADER + 6 + i * ROW;
    glyphs.push({ x: node.x + 10, y: y + 4, state: s.status });
    const stateW = 64;
    runs.push(...flowText([{ text: s.name, font: NAME_FONT, ink: "ink" }], m, { x: node.x + 30, y: y + 1, maxWidth: node.w - 40 - stateW - (s.detail ? 70 : 0), lineHeight: 1.2, maxY: y + ROW, keepFirstLine: true }).runs);
    if (s.detail) runs.push(...flowText([{ text: s.detail, font: DETAIL_FONT, ink: "muted" }], m, { x: node.x + node.w - stateW - 78, y: y + 3, maxWidth: 70, lineHeight: 1.2, maxY: y + ROW, keepFirstLine: true }).runs);
    runs.push(...flowText([{ text: s.status.toUpperCase(), font: STATE_FONT, ink: s.status === "up" ? "ink2" : "ink" }], m, { x: node.x + node.w - stateW - 6, y: y + 3, maxWidth: stateW, lineHeight: 1.2, maxY: y + ROW, keepFirstLine: true }).runs);
  });
  if (d.services.length > shown.length) runs.push(...flowText([{ text: `+ ${d.services.length - shown.length} more (make the node taller)`, font: FOOT_FONT, ink: "muted" }], m, { x: node.x + 30, y: node.y + HEADER + 6 + shown.length * ROW, maxWidth: node.w - 40, lineHeight: 1.2 }).runs);
  const foot = d.source
    ? `${d.fixture ? "FIXTURE DATA · " : ""}from ${d.source}${d.loadedAt ? ` · loaded ${d.loadedAt.slice(0, 16).replace("T", " ")}` : ""}`
    : "No data yet: select the node and use Load status JSON in the inspector.";
  runs.push(...flowText([{ text: foot, font: FOOT_FONT, ink: d.fixture ? "ink" : "muted" }], m, { x: node.x + 8, y: node.y + node.h - FOOTER + 6, maxWidth: node.w - 16, lineHeight: 1.25, maxY: node.y + node.h - 2, keepFirstLine: true }).runs);
  return { runs, glyphs, rows: shown.length };
}

/** Status glyphs that do not rely on colour: filled, half, crossed, dashed. */
function glyphPath(state: ServiceState): { fill: string | null; stroke: string; dashed: boolean } {
  return { fill: state === "up" ? "full" : state === "degraded" ? "half" : null, stroke: state === "down" ? "cross" : "box", dashed: state === "unknown" };
}

const G = 12;

function drawGlyph(env: DrawEnv, x: number, y: number, state: ServiceState): void {
  const ctx = env.ctx;
  const g = glyphPath(state);
  ctx.strokeStyle = PALETTE.ink;
  ctx.fillStyle = PALETTE.ink;
  ctx.lineWidth = env.line(1.2);
  ctx.setLineDash(g.dashed ? [env.line(2), env.line(2)] : []);
  ctx.strokeRect(x, y, G, G);
  ctx.setLineDash([]);
  if (g.fill === "full") ctx.fillRect(x, y, G, G);
  if (g.fill === "half") {
    ctx.beginPath();
    ctx.moveTo(x, y + G);
    ctx.lineTo(x + G, y);
    ctx.lineTo(x + G, y + G);
    ctx.closePath();
    ctx.fill();
  }
  if (g.stroke === "cross") {
    ctx.beginPath();
    ctx.moveTo(x + 2, y + 2);
    ctx.lineTo(x + G - 2, y + G - 2);
    ctx.moveTo(x + G - 2, y + 2);
    ctx.lineTo(x + 2, y + G - 2);
    ctx.stroke();
  }
}

function glyphSvg(x: number, y: number, state: ServiceState): string {
  const g = glyphPath(state);
  let out = `<rect x="${n(x)}" y="${n(y)}" width="${G}" height="${G}" fill="${g.fill === "full" ? PALETTE.ink : "none"}" stroke="${PALETTE.ink}" stroke-width="1.2"${g.dashed ? ' stroke-dasharray="2 2"' : ""}/>`;
  if (g.fill === "half") out += `<path d="M${n(x)} ${n(y + G)}L${n(x + G)} ${n(y)}L${n(x + G)} ${n(y + G)}Z" fill="${PALETTE.ink}"/>`;
  if (g.stroke === "cross") out += `<path d="M${n(x + 2)} ${n(y + 2)}L${n(x + G - 2)} ${n(y + G - 2)}M${n(x + G - 2)} ${n(y + 2)}L${n(x + 2)} ${n(y + G - 2)}" stroke="${PALETTE.ink}" stroke-width="1.2"/>`;
  return out;
}

/** Turns the text of a status file into node data, or throws DataError. */
export function parseStatusFile(name: string, text: string, now = new Date()): ServiceStatusData {
  if (text.length > MAX_FILE_BYTES) throw new DataError(`the file is larger than ${MAX_FILE_BYTES / 1024} KB`);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new DataError(`"${name}" is not valid JSON (${(err as Error).message})`);
  }
  const r = asRecord(raw);
  return validateStatusData({ services: r["services"], fixture: r["fixture"] ?? false, source: name.slice(0, 200), loadedAt: now.toISOString() });
}

export const serviceStatusType: NodeTypeDefinition = {
  type: "example.service-status",
  label: "Service status",
  defaultSize: { w: 300, h: 190 },
  minSize: { w: 180, h: 90 },
  defaultText: "Services",
  defaultData: () => ({ services: [], source: "", loadedAt: "", fixture: false }),
  validateData: (raw) => validateStatusData(raw) as unknown as Record<string, unknown>,
  textMode: "label",
  obstacle: true,
  describe: (node) => {
    const d = dataOf(node);
    const down = d.services.filter((s) => s.status === "down").length;
    return `Service status "${node.text}": ${d.services.length} services${down ? `, ${down} down` : ""}${d.fixture ? " (fixture data)" : ""}`;
  },
  draw(node, env) {
    const ctx = env.ctx;
    const x = env.snap(node.x, "x", 1);
    const y = env.snap(node.y, "y", 1);
    ctx.fillStyle = PALETTE.paper;
    ctx.fillRect(node.x, node.y, node.w, node.h);
    ctx.fillStyle = PALETTE.ink;
    ctx.fillRect(node.x, node.y, node.w, HEADER);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = env.line(1);
    ctx.setLineDash([]);
    ctx.strokeRect(x, y, node.w, node.h);
    ctx.beginPath();
    ctx.moveTo(node.x, node.y + node.h - FOOTER);
    ctx.lineTo(node.x + node.w, node.y + node.h - FOOTER);
    ctx.strokeStyle = PALETTE.rule;
    ctx.stroke();
    if (node.h * env.zoom < 24) return;
    const l = layout(node, env);
    ctx.save();
    ctx.beginPath();
    ctx.rect(node.x, node.y, node.w, node.h);
    ctx.clip();
    for (const g of l.glyphs) drawGlyph(env, g.x, g.y, g.state);
    drawRuns(env, l.runs, 0, 0);
    ctx.restore();
  },
  svg(node, env) {
    const l = layout(node, env);
    const clip = env.uid("ss");
    let out = `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}" fill="${PALETTE.paper}" stroke="${PALETTE.ink}" stroke-width="1"/>`;
    out += `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${HEADER}" fill="${PALETTE.ink}"/>`;
    out += `<path d="M${n(node.x)} ${n(node.y + node.h - FOOTER)}H${n(node.x + node.w)}" stroke="${PALETTE.rule}" stroke-width="1"/>`;
    out += `<clipPath id="${esc(clip)}"><rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}"/></clipPath><g clip-path="url(#${esc(clip)})">`;
    for (const g of l.glyphs) out += glyphSvg(g.x, g.y, g.state);
    out += `${svgRuns(l.runs, 0, 0)}</g>`;
    return out;
  },
  fitContent(node) {
    const d = dataOf(node);
    const need = HEADER + 6 + Math.max(1, d.services.length) * ROW + FOOTER + 6;
    return need > node.h ? { h: Math.ceil(need / 10) * 10 } : null;
  },
  actions: [
    {
      id: "load",
      label: "Load status JSON…",
      async run(node, host) {
        const file = await host.pickTextFile(".json,application/json", MAX_FILE_BYTES);
        if (!file) return;
        const data = parseStatusFile(file.name, file.text);
        host.updateData(node.id, data as unknown as Record<string, unknown>, "Load service status");
        const down = data.services.filter((s) => s.status === "down").length;
        host.notify(`Loaded ${data.services.length} services from ${file.name}${down ? `, ${down} down` : ""}${data.fixture ? " (the file marks itself as fixture data)" : ""}.`);
      },
    },
    {
      id: "clear",
      label: "Clear data",
      run(node, host) {
        host.updateData(node.id, { services: [], source: "", loadedAt: "", fixture: false }, "Clear service status");
      },
    },
  ],
};
