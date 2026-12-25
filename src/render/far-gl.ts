// The overview painter. Below FAR_ZOOM every node is reduced to an outline and every connector to a straight
// line between centres (world.ts draws that picture with Canvas 2D). At that level Canvas 2D has to rebuild
// and stroke one path per frame for everything on screen: the benchmark measured 43 ms per frame for
// 10,000 boxes and 20,000 connectors, against 0.5 ms for WebGL2 drawing from buffers built once
// (docs/PERFORMANCE.md, docs/DECISIONS.md). So the overview is drawn here, from buffers rebuilt only when
// the document changes, and every closer view stays on Canvas 2D, which draws text, markdown, code and
// routed connectors. Without WebGL2, or after a lost context, the renderer uses the Canvas 2D path.

import type { CanvasNode, Id } from "../core/types.ts";
import type { Scene } from "./scene.ts";
import { PALETTE } from "./theme.ts";
import type { Viewport } from "./viewport.ts";

const VERTEX = `#version 300 es
in vec2 p;
uniform vec2 u_origin;
uniform vec2 u_scale;
void main() {
  vec2 c = (p - u_origin) * u_scale;
  gl_Position = vec4(c.x - 1.0, 1.0 - c.y, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
uniform vec4 u_color;
out vec4 o;
void main() { o = u_color; }`;

type Rgba = readonly [number, number, number, number];

function hex(c: string, alpha = 1): Rgba {
  const n = parseInt(c.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha];
}

/** Draw order and colours match the Canvas 2D overview in world.ts. */
const PASSES = [
  { key: "edges", mode: "lines", color: hex(PALETTE.ink, 0.35) },
  { key: "frames", mode: "lines", color: hex(PALETTE.ink) },
  { key: "tabs", mode: "triangles", color: hex(PALETTE.ink) },
  { key: "fills", mode: "triangles", color: hex(PALETTE.paper) },
  { key: "strokes", mode: "lines", color: hex(PALETTE.ink) },
  { key: "greek", mode: "lines", color: hex(PALETTE.ink, 0.3) },
] as const;

type PassKey = (typeof PASSES)[number]["key"];

/** A growable list of 2D points. */
class Points {
  data = new Float32Array(4096);
  length = 0;
  push(x: number, y: number): void {
    if (this.length + 2 > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = x;
    this.data[this.length++] = y;
  }
  rectLines(x: number, y: number, w: number, h: number): void {
    this.push(x, y);
    this.push(x + w, y);
    this.push(x + w, y);
    this.push(x + w, y + h);
    this.push(x + w, y + h);
    this.push(x, y + h);
    this.push(x, y + h);
    this.push(x, y);
  }
  rectFill(x: number, y: number, w: number, h: number): void {
    this.push(x, y);
    this.push(x + w, y);
    this.push(x, y + h);
    this.push(x + w, y);
    this.push(x + w, y + h);
    this.push(x, y + h);
  }
}

export interface OverviewStats {
  nodes: number;
  edges: number;
}

export class OverviewPainter {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private buffers = new Map<PassKey, { buffer: WebGLBuffer; count: number }>();
  private uOrigin: WebGLUniformLocation | null = null;
  private uScale: WebGLUniformLocation | null = null;
  private uColor: WebGLUniformLocation | null = null;
  private lost = false;
  private stale = true;
  private counts: OverviewStats = { nodes: 0, edges: 0 };
  /** Called when the context is lost or restored, so the renderer can redraw with the right path. */
  onChange: (() => void) | null = null;

  /** Returns null when WebGL2 is not available. */
  static create(canvas: HTMLCanvasElement): OverviewPainter | null {
    const p = new OverviewPainter(canvas);
    return p.init() ? p : null;
  }

  private constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
      this.onChange?.();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.lost = !this.init();
      this.stale = true;
      this.onChange?.();
    });
  }

  get usable(): boolean {
    return !this.lost && this.gl !== null && !this.gl.isContextLost();
  }

  private init(): boolean {
    const gl = this.canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false });
    if (!gl) return false;
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = shader(gl.VERTEX_SHADER, VERTEX);
    const fs = shader(gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram();
    if (!vs || !fs || !program) return false;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, "p");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    this.gl = gl;
    this.program = program;
    this.uOrigin = gl.getUniformLocation(program, "u_origin");
    this.uScale = gl.getUniformLocation(program, "u_scale");
    this.uColor = gl.getUniformLocation(program, "u_color");
    this.vao = gl.createVertexArray();
    this.buffers.clear();
    for (const pass of PASSES) {
      const buffer = gl.createBuffer();
      if (!buffer) return false;
      this.buffers.set(pass.key, { buffer, count: 0 });
    }
    return true;
  }

  /** The document changed: rebuild the buffers before the next draw. */
  markStale(): void {
    this.stale = true;
  }

  private rebuild(scene: Scene, hidden: ReadonlySet<Id>): void {
    const gl = this.gl!;
    const pts: Record<PassKey, Points> = { edges: new Points(), frames: new Points(), tabs: new Points(), fills: new Points(), strokes: new Points(), greek: new Points() };
    const all = { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity };
    const store = scene.store;
    let edges = 0;
    for (const e of scene.edgesIn(all)) {
      if (hidden.has(e.id)) continue;
      const a = store.nodes.get(e.from.node);
      const b = store.nodes.get(e.to.node);
      if (!a || !b) continue;
      pts.edges.push(a.x + a.w / 2, a.y + a.h / 2);
      pts.edges.push(b.x + b.w / 2, b.y + b.h / 2);
      edges++;
    }
    let nodes = 0;
    const list: CanvasNode[] = scene.nodesIn(all).filter((n) => !hidden.has(n.id));
    for (const n of list) {
      nodes++;
      if (n.type === "frame") {
        pts.frames.rectLines(n.x, n.y, n.w, n.h);
        pts.tabs.rectFill(n.x, n.y, Math.min(n.w, 90), 18);
        continue;
      }
      if (n.type === "text" || n.type === "lifeline") {
        if (n.type === "lifeline") pts.strokes.rectLines(n.x, n.y, n.w, Math.min(n.h, 36));
        const y = n.y + n.h * 0.41;
        pts.greek.push(n.x, y);
        pts.greek.push(n.x + n.w * 0.8, y);
        continue;
      }
      pts.fills.rectFill(n.x, n.y, n.w, n.h);
      pts.strokes.rectLines(n.x, n.y, n.w, n.h);
      if (n.type === "note" || n.type === "code") {
        const lines = Math.min(6, Math.floor((n.h - 16) / 18));
        for (let i = 0; i < lines; i++) {
          const y = n.y + 15 + i * 18;
          pts.greek.push(n.x + 10, y);
          pts.greek.push(n.x + 10 + (n.w - 20) * (i % 3 === 2 ? 0.55 : 0.85), y);
        }
      }
    }
    for (const pass of PASSES) {
      const slot = this.buffers.get(pass.key)!;
      const p = pts[pass.key];
      gl.bindBuffer(gl.ARRAY_BUFFER, slot.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, p.data.subarray(0, p.length), gl.STATIC_DRAW);
      slot.count = p.length / 2;
    }
    this.counts = { nodes, edges };
    this.stale = false;
  }

  /** Draws the overview for the view. Returns null if WebGL2 cannot be used now (the caller falls back). */
  draw(scene: Scene, view: Viewport, hidden: ReadonlySet<Id>): OverviewStats | null {
    if (!this.usable) return null;
    const gl = this.gl!;
    const w = Math.round(view.width * view.dpr);
    const h = Math.round(view.height * view.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.canvas.style.width = `${view.width}px`;
      this.canvas.style.height = `${view.height}px`;
    }
    if (this.stale) this.rebuild(scene, hidden);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.program);
    gl.uniform2f(this.uOrigin, view.x, view.y);
    gl.uniform2f(this.uScale, (2 * view.zoom) / view.width, (2 * view.zoom) / view.height);
    gl.bindVertexArray(this.vao);
    gl.enableVertexAttribArray(0);
    for (const pass of PASSES) {
      const slot = this.buffers.get(pass.key)!;
      if (slot.count === 0) continue;
      const [r, g, b, a] = pass.color;
      gl.uniform4f(this.uColor, r * a, g * a, b * a, a);
      gl.bindBuffer(gl.ARRAY_BUFFER, slot.buffer);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(pass.mode === "lines" ? gl.LINES : gl.TRIANGLES, 0, slot.count);
    }
    return this.counts;
  }

  clear(): void {
    if (!this.usable) return;
    const gl = this.gl!;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Waits for the GPU (benchmarks only). */
  finish(): void {
    if (!this.usable) return;
    const px = new Uint8Array(4);
    this.gl!.readPixels(0, 0, 1, 1, this.gl!.RGBA, this.gl!.UNSIGNED_BYTE, px);
  }

  destroy(): void {
    this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    this.canvas.remove();
  }
}
