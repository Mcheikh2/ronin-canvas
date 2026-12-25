// The benchmark page (bench.html). tests/perf/bench.mjs opens it in Chrome and calls window.runBench()
// with one configuration at a time. Every number it reports is measured here, in the page, with
// performance.now(); "to pixels" timings end with a 1-pixel read-back that waits for the drawing to land.

import { moveNodes } from "../core/commands.ts";
import { DocStore } from "../core/store.ts";
import { stressScene } from "../examples.ts";
import { createRegistry } from "../plugins.ts";
import { loadFonts } from "../render/fonts.ts";
import { createMeasurer } from "../render/measurer.ts";
import { FAR_ZOOM } from "../render/world.ts";
import { Renderer } from "../render/renderer.ts";
import { Scene } from "../render/scene.ts";
import { Canvas2DGeometry, WebGL2Geometry, type Geometry, type GeometryRenderer } from "./geometry.ts";

export interface Stats {
  frames: number;
  mean: number;
  median: number;
  p95: number;
  max: number;
}

function stats(samples: number[]): Stats {
  const s = [...samples].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] ?? 0;
  const r = (v: number) => Math.round(v * 100) / 100;
  return { frames: s.length, mean: r(s.reduce((a, b) => a + b, 0) / Math.max(1, s.length)), median: r(q(0.5)), p95: r(q(0.95)), max: r(s[s.length - 1] ?? 0) };
}

const W = 1280;
const H = 800;

function makeHost(): HTMLDivElement {
  document.getElementById("bench-host")?.remove();
  const host = document.createElement("div");
  host.id = "bench-host";
  host.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;overflow:hidden;background:#e2e7df`;
  document.body.append(host);
  return host;
}

function geometryOf(n: number): Geometry {
  const snap = stressScene(n, { frames: false, route: "straight" });
  const nodes = [...snap.nodes];
  const byId = new Map(nodes.map((nd) => [nd.id, nd]));
  const rects = new Float32Array(nodes.length * 4);
  nodes.forEach((nd, i) => rects.set([nd.x, nd.y, nd.w, nd.h], i * 4));
  const edges = [...snap.edges];
  const lines = new Float32Array(edges.length * 4);
  edges.forEach((e, i) => {
    const a = byId.get(e.from.node)!;
    const b = byId.get(e.to.node)!;
    lines.set([a.x + a.w / 2, a.y + a.h / 2, b.x + b.w / 2, b.y + b.h / 2], i * 4);
  });
  return { rects, lines };
}

function boundsOfRects(g: Geometry) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < g.rects.length; i += 4) {
    minX = Math.min(minX, g.rects[i]!);
    minY = Math.min(minY, g.rects[i + 1]!);
    maxX = Math.max(maxX, g.rects[i]! + g.rects[i + 2]!);
    maxY = Math.max(maxY, g.rects[i + 1]! + g.rects[i + 3]!);
  }
  return { minX, minY, maxX, maxY };
}

export interface GeometryConfig {
  kind: "geometry";
  renderer: "canvas" | "webgl";
  nodes: number;
  view: "fit" | "detail";
  motion: "pan" | "zoom";
  frames: number;
}

async function geometryBench(cfg: GeometryConfig) {
  const host = makeHost();
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  host.append(canvas);
  const g = geometryOf(cfg.nodes);
  const t0 = performance.now();
  const r: GeometryRenderer = cfg.renderer === "webgl" ? new WebGL2Geometry(canvas, g) : new Canvas2DGeometry(canvas, g);
  const setupMs = performance.now() - t0;
  const b = boundsOfRects(g);
  const fitZoom = Math.min(W / (b.maxX - b.minX), H / (b.maxY - b.minY)) * 0.95;
  const view = cfg.view === "fit" ? { zoom: fitZoom, x: b.minX - 20 / fitZoom, y: b.minY - 20 / fitZoom } : { zoom: 1, x: (b.minX + b.maxX) / 2 - W / 2, y: (b.minY + b.maxY) / 2 - H / 2 };
  for (let i = 0; i < 5; i++) {
    r.draw(view);
    r.sync();
  }
  const submit: number[] = [];
  const pixels: number[] = [];
  for (let i = 0; i < cfg.frames; i++) {
    if (cfg.motion === "pan") view.x += 6 / view.zoom;
    else view.zoom *= i < cfg.frames / 2 ? 1.01 : 1 / 1.01;
    const a = performance.now();
    r.draw(view);
    const b2 = performance.now();
    r.sync();
    const c = performance.now();
    submit.push(b2 - a);
    pixels.push(c - a);
  }
  const info = r instanceof WebGL2Geometry ? r.rendererInfo() : "";
  r.dispose();
  host.remove();
  return { config: cfg, rects: g.rects.length / 4, lines: g.lines.length / 4, setupMs: Math.round(setupMs), submit: stats(submit), toPixels: stats(pixels), glRenderer: info };
}

export interface RendererConfig {
  kind: "renderer";
  nodes: number;
  /**
   * pan-detail: 100% zoom, pan 8 px right and 3 px down per frame (shift + strips);
   * pan-detail-full: the same with every frame redrawn in full (no shift, no dirty regions);
   * pan-far / pan-far-2d: the whole drawing on screen, panned (WebGL2 overview / Canvas 2D overview);
   * zoom / zoom-2d: from the whole drawing to 150% and back (WebGL2 / Canvas 2D below FAR_ZOOM);
   * edit: one box moved 10 px per frame at 100% (dirty regions).
   */
  scenario: "pan-detail" | "pan-detail-full" | "pan-far" | "pan-far-2d" | "zoom" | "zoom-2d" | "edit";
  frames: number;
  /** Also return every frame (zoom, time, mode, items drawn). */
  trace?: boolean;
}

async function rendererBench(cfg: RendererConfig) {
  await loadFonts();
  const host = makeHost();
  const heap0 = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
  const tBuild = performance.now();
  const snapshot = stressScene(cfg.nodes);
  const buildMs = performance.now() - tBuild;
  const tLoad = performance.now();
  const types = createRegistry();
  const store = new DocStore(snapshot);
  const scene = new Scene(store, types);
  const loadMs = performance.now() - tLoad;
  const renderer = new Renderer(host, scene, types, createMeasurer());
  store.subscribe((cs, source) => {
    const { dirty, full } = scene.apply(cs, source);
    if (full) renderer.invalidateAll();
    else renderer.invalidate(dirty);
  });
  const content = scene.contentBounds()!;
  const v = renderer.view;
  if (cfg.scenario === "pan-far-2d" || cfg.scenario === "zoom-2d") renderer.useWebGL = false;
  const sync = () => renderer.finish();
  const tFirst = performance.now();
  if (cfg.scenario === "pan-far" || cfg.scenario === "pan-far-2d") v.fit(content, 20, 1);
  else {
    v.zoom = 1;
    v.centerOn({ x: (content.minX + content.maxX) / 2, y: (content.minY + content.maxY) / 2 });
  }
  renderer.invalidateAll();
  let first = renderer.frame();
  sync();
  const firstFrameMs = performance.now() - tFirst;
  const firstStats = { ...first };
  // Let routing finish for what is on screen (routes are computed within a budget per frame).
  let settle = 0;
  while (first.pendingRoutes > 0 && settle < 400) {
    first = renderer.frame();
    settle++;
  }
  if (cfg.scenario === "pan-detail-full") renderer.alwaysFull = true;
  const samples: number[] = [];
  const modes: Record<string, number> = {};
  const nodeIds = [...store.nodes.values()].filter((n) => n.type === "box").map((n) => n.id);
  const target = (() => {
    const vb = v.worldBounds();
    return [...store.nodes.values()].find((n) => n.type === "box" && n.x > vb.minX + 100 && n.y > vb.minY + 100 && n.x < vb.maxX - 200 && n.y < vb.maxY - 200)?.id ?? nodeIds[0]!;
  })();
  const trace: Array<Record<string, number | string>> = [];
  for (let i = 0; i < cfg.frames; i++) {
    if (cfg.scenario === "pan-detail" || cfg.scenario === "pan-detail-full") v.panBy(-8, -3);
    else if (cfg.scenario === "pan-far" || cfg.scenario === "pan-far-2d") v.panBy(-8, -3);
    else if (cfg.scenario === "zoom" || cfg.scenario === "zoom-2d") {
      // From the far overview to 150% and back: every frame is a full redraw.
      const t = i / (cfg.frames - 1);
      const s = t < 0.5 ? t * 2 : 2 - t * 2;
      const fit = Math.min(W / (content.maxX - content.minX), H / (content.maxY - content.minY));
      const zTarget = fit * Math.pow(1.5 / fit, s);
      v.zoomAt(W / 2, H / 2, zTarget / v.zoom);
    } else if (cfg.scenario === "edit") {
      moveNodes(store, [target], i % 2 === 0 ? 10 : -10, 0);
    }
    const a = performance.now();
    const st = renderer.frame();
    sync();
    samples.push(performance.now() - a);
    modes[st.mode] = (modes[st.mode] ?? 0) + 1;
    if (cfg.trace) trace.push({ zoom: Math.round(v.zoom * 1000) / 1000, ms: Math.round((performance.now() - a) * 10) / 10, mode: st.mode, nodes: st.nodes, edges: st.edges, batched: st.batched, routes: st.routesComputed, pending: st.pendingRoutes });
  }
  const heap1 = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
  const result = {
    config: cfg,
    nodes: store.nodes.size,
    edges: store.edges.size,
    buildMs: Math.round(buildMs),
    loadMs: Math.round(loadMs),
    firstFrameMs: Math.round(firstFrameMs),
    firstFrame: { mode: firstStats.mode, nodesDrawn: firstStats.nodes, edgesDrawn: firstStats.edges, routesComputed: firstStats.routesComputed },
    settleFrames: settle,
    zoom: Math.round(v.zoom * 1000) / 1000,
    farLod: v.zoom < FAR_ZOOM,
    frame: stats(samples),
    modes,
    routeComputations: scene.routeComputations,
    heapMB: heap1 !== null ? Math.round(heap1 / 1e5) / 10 : null,
    heapBeforeMB: heap0 !== null ? Math.round(heap0 / 1e5) / 10 : null,
    ...(cfg.trace ? { trace } : {}),
  };
  renderer.destroy();
  host.remove();
  return result;
}

async function runBench(cfg: GeometryConfig | RendererConfig) {
  return cfg.kind === "geometry" ? geometryBench(cfg) : rendererBench(cfg);
}

Object.assign(window, { runBench });
document.documentElement.dataset["ready"] = "true";
