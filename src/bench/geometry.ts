// The renderer-choice benchmark: the same geometry (node rectangles, filled and outlined, plus straight
// connector lines) drawn by a Canvas 2D path renderer and by a WebGL2 renderer. Both redraw everything each
// frame; only the view transform changes. This isolates raw drawing cost from everything else the real
// renderer does (text, shapes, routing, culling, level of detail).

export interface Geometry {
  rects: Float32Array; // x, y, w, h
  lines: Float32Array; // x1, y1, x2, y2
}

export interface GeometryRenderer {
  readonly name: string;
  draw(view: { x: number; y: number; zoom: number }): void;
  /** Forces the drawing to reach pixels (1-pixel read-back) so timings include the GPU or rasterizer. */
  sync(): void;
  dispose(): void;
}

export class Canvas2DGeometry implements GeometryRenderer {
  readonly name = "Canvas 2D";
  private readonly ctx: CanvasRenderingContext2D;
  private readonly fills = new Path2D();
  private readonly outlines = new Path2D();
  private readonly lines = new Path2D();
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement, g: Geometry) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("no Canvas 2D");
    this.ctx = ctx;
    for (let i = 0; i < g.rects.length; i += 4) {
      this.fills.rect(g.rects[i]!, g.rects[i + 1]!, g.rects[i + 2]!, g.rects[i + 3]!);
      this.outlines.rect(g.rects[i]!, g.rects[i + 1]!, g.rects[i + 2]!, g.rects[i + 3]!);
    }
    for (let i = 0; i < g.lines.length; i += 4) {
      this.lines.moveTo(g.lines[i]!, g.lines[i + 1]!);
      this.lines.lineTo(g.lines[i + 2]!, g.lines[i + 3]!);
    }
  }

  draw(view: { x: number; y: number; zoom: number }): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#e2e7df";
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const s = view.zoom;
    ctx.setTransform(s, 0, 0, s, -view.x * s, -view.y * s);
    ctx.lineWidth = 1 / s;
    ctx.strokeStyle = "rgba(24,33,46,0.6)";
    ctx.stroke(this.lines);
    ctx.fillStyle = "#eef1ea";
    ctx.fill(this.fills);
    ctx.strokeStyle = "#18212e";
    ctx.stroke(this.outlines);
  }

  sync(): void {
    this.ctx.getImageData(0, 0, 1, 1);
  }

  dispose(): void {}
}

const VS = `#version 300 es
in vec2 a_pos;
uniform vec3 u_view; // x, y, zoom
uniform vec2 u_size;
void main() {
  vec2 p = (a_pos - u_view.xy) * u_view.z;
  gl_Position = vec4(p.x / u_size.x * 2.0 - 1.0, 1.0 - p.y / u_size.y * 2.0, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
uniform vec4 u_color;
out vec4 color;
void main() { color = u_color; }`;

export class WebGL2Geometry implements GeometryRenderer {
  readonly name = "WebGL2";
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly fillBuf: WebGLBuffer;
  private readonly lineBuf: WebGLBuffer;
  private readonly outlineBuf: WebGLBuffer;
  private readonly counts: { fill: number; line: number; outline: number };
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement, g: Geometry) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader error");
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link error");
    this.program = p;
    const n = g.rects.length / 4;
    const fill = new Float32Array(n * 12);
    const outline = new Float32Array(n * 16);
    for (let i = 0; i < n; i++) {
      const x = g.rects[i * 4]!;
      const y = g.rects[i * 4 + 1]!;
      const w = g.rects[i * 4 + 2]!;
      const h = g.rects[i * 4 + 3]!;
      fill.set([x, y, x + w, y, x, y + h, x + w, y, x + w, y + h, x, y + h], i * 12);
      outline.set([x, y, x + w, y, x + w, y, x + w, y + h, x + w, y + h, x, y + h, x, y + h, x, y], i * 16);
    }
    const upload = (data: Float32Array) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return b;
    };
    this.fillBuf = upload(fill);
    this.outlineBuf = upload(outline);
    this.lineBuf = upload(g.lines);
    this.counts = { fill: n * 6, outline: n * 8, line: g.lines.length / 2 };
  }

  draw(view: { x: number; y: number; zoom: number }): void {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0xe2 / 255, 0xe7 / 255, 0xdf / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const loc = gl.getAttribLocation(this.program, "a_pos");
    gl.uniform3f(gl.getUniformLocation(this.program, "u_view"), view.x, view.y, view.zoom);
    gl.uniform2f(gl.getUniformLocation(this.program, "u_size"), this.canvas.width, this.canvas.height);
    const color = gl.getUniformLocation(this.program, "u_color");
    const pass = (buf: WebGLBuffer, mode: number, count: number, rgba: [number, number, number, number]) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      gl.uniform4f(color, ...rgba);
      gl.drawArrays(mode, 0, count);
    };
    pass(this.lineBuf, gl.LINES, this.counts.line, [24 / 255, 33 / 255, 46 / 255, 0.6]);
    pass(this.fillBuf, gl.TRIANGLES, this.counts.fill, [0xee / 255, 0xf1 / 255, 0xea / 255, 1]);
    pass(this.outlineBuf, gl.LINES, this.counts.outline, [24 / 255, 33 / 255, 46 / 255, 1]);
  }

  sync(): void {
    const px = new Uint8Array(4);
    this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, px);
  }

  dispose(): void {
    const ext = this.gl.getExtension("WEBGL_lose_context");
    ext?.loseContext();
  }

  rendererInfo(): string {
    const gl = this.gl;
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    return dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  }
}
