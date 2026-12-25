# Performance

All numbers on this page were measured on 2026-12-25 with the scripts named below, on one machine:
AMD Ryzen 9 7900X (24 logical cores), 64 GB, Windows 11 (build 26300), NVIDIA GeForce RTX 5070 Ti,
Google Chrome 159.0.8154.113 headless. They are one machine's numbers, not a promise for others; run the
scripts to get yours. Raw results: `tests/perf/results/latest.json` (renderer, full run),
`tests/perf/results/app-latest.json` (app), with dated copies.

## How the renderer is measured

`npm run build && npm run bench` (`tests/perf/bench.mjs`) serves the production build with `vite preview`
on 127.0.0.1:47241 and opens `bench.html` in the installed Chrome (`CHROME_PATH`; nothing is downloaded)
with `--use-angle=d3d11 --enable-gpu-rasterization --ignore-gpu-blocklist --enable-precise-memory-info`,
in a 1280 x 800 page at device scale 1. For each configuration the page (`src/bench/bench.ts`) builds the
stress scene, loads it into a fresh store and renderer, draws a first frame, lets connector routing
finish for what is on screen, then times 120 frames (60 for edits).

A frame's time runs from the start of `renderer.frame()` until its pixels have landed: the page then
reads back one pixel of the document canvas (`getImageData`) and calls `gl.finish()` on the WebGL2 canvas,
which waits for the GPU. It does not include the browser's compositing or the wait for the next display
refresh, so it measures the work Ronin Canvas does per frame.

The stress scene (`src/examples.ts`, `stressScene`) is a grid of zones (frames) holding boxes, notes and
code blocks, with two connectors per node: 1,016 nodes / 2,000 connectors, 10,100 / 20,000, and
50,529 / 100,000.

Scenarios:

- **pan-detail**: 100% zoom, the view moves 8 px right and 3 px down per frame. The renderer shifts the
  previous image by whole device pixels and draws only the two uncovered strips ("shift").
- **pan-detail-full**: the same motion with every frame redrawn in full (shift and dirty regions off),
  to show what the shift saves.
- **pan-far**: the whole drawing on screen (zoom below 20%), panned. Drawn by the WebGL2 overview
  painter from static buffers ("overview").
- **pan-far-2d**: the same with WebGL2 turned off: the Canvas 2D overview, shifted.
- **zoom**: from the whole drawing to 150% and back; every frame redraws everything. Below 20% the WebGL2
  overview draws; above it, Canvas 2D.
- **zoom-2d**: the same with WebGL2 turned off.
- **edit**: one node moved 10 units back and forth per frame; the renderer redraws the dirty regions
  of the node and its connectors, or the whole view when those regions are large ("dirty", "full").

## Renderer results (full run, 120 frames)

| Nodes | Connectors | Scenario | Zoom | Frame median | p95 | max | How frames were drawn | Load | First frame | JS heap |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| 1,016 | 2,000 | pan-detail | 1 | 1.2 ms | 1.7 ms | 11.8 ms | shift 120 | 5 ms | 18 ms | 7.5 MB |
| 1,016 | 2,000 | pan-detail-full | 1 | 1.1 ms | 1.8 ms | 7.4 ms | full 120 | 5 ms | 16 ms | 10.9 MB |
| 1,016 | 2,000 | pan-far | 0.17 | 0.4 ms | 0.6 ms | 6.3 ms | overview 120 | 6 ms | 19 ms | 7.4 MB |
| 1,016 | 2,000 | pan-far-2d | 0.17 | 1.0 ms | 1.4 ms | 7.6 ms | shift 120 | 6 ms | 7 ms | 7.1 MB |
| 1,016 | 2,000 | zoom | 0.18 to 1.5 | 4.2 ms | 19.1 ms | 32.7 ms | overview 8, full 111 | 7 ms | 18 ms | 15.2 MB |
| 1,016 | 2,000 | zoom-2d | 0.18 to 1.5 | 3.2 ms | 18.0 ms | 32.2 ms | full 119 | 5 ms | 16 ms | 13.9 MB |
| 1,016 | 2,000 | edit | 1 | 1.4 ms | 2.5 ms | 7.8 ms | full 30, dirty 30 | 5 ms | 15 ms | 9.8 MB |
| 10,100 | 20,000 | pan-detail | 1 | 1.2 ms | 1.8 ms | 8.5 ms | shift 120 | 27 ms | 16 ms | 33.1 MB |
| 10,100 | 20,000 | pan-detail-full | 1 | 1.1 ms | 2.1 ms | 7.4 ms | full 120 | 28 ms | 15 ms | 28.1 MB |
| 10,100 | 20,000 | pan-far | 0.067 | 0.6 ms | 0.8 ms | 6.1 ms | overview 120 | 28 ms | 31 ms | 23.5 MB |
| 10,100 | 20,000 | pan-far-2d | 0.067 | 1.1 ms | 1.6 ms | 7.4 ms | shift 120 | 28 ms | 27 ms | 19.0 MB |
| 10,100 | 20,000 | zoom | 0.07 to 1.5 | 2.1 ms | 23.1 ms | 39.0 ms | overview 42, full 77 | 28 ms | 20 ms | 35.3 MB |
| 10,100 | 20,000 | zoom-2d | 0.07 to 1.5 | 5.0 ms | 23.6 ms | 35.2 ms | full 119 | 32 ms | 17 ms | 24.9 MB |
| 10,100 | 20,000 | edit | 1 | 1.6 ms | 3.1 ms | 10.4 ms | dirty 30, full 30 | 35 ms | 16 ms | 34.1 MB |
| 50,529 | 100,000 | pan-detail | 1 | 1.2 ms | 1.7 ms | 9.3 ms | shift 120 | 147 ms | 18 ms | 80.2 MB |
| 50,529 | 100,000 | pan-detail-full | 1 | 1.4 ms | 2.3 ms | 8.8 ms | full 120 | 163 ms | 17 ms | 63.5 MB |
| 50,529 | 100,000 | pan-far | 0.029 | 0.4 ms | 0.7 ms | 7.8 ms | overview 120 | 151 ms | 85 ms | 76.8 MB |
| 50,529 | 100,000 | pan-far-2d | 0.029 | 1.0 ms | 1.2 ms | 6.9 ms | shift 120 | 147 ms | 110 ms | 75.9 MB |
| 50,529 | 100,000 | zoom | 0.03 to 1.5 | 1.4 ms | 22.7 ms | 93.3 ms | overview 58, full 62 | 146 ms | 17 ms | 72.5 MB |
| 50,529 | 100,000 | zoom-2d | 0.03 to 1.5 | 8.3 ms | 76.7 ms | 103.2 ms | full 120 | 196 ms | 17 ms | 81.3 MB |
| 50,529 | 100,000 | edit | 1 | 1.8 ms | 3.6 ms | 13.7 ms | dirty 30, full 30 | 210 ms | 21 ms | 98.8 MB |

"Load" is building the scene index (rbush) for a fresh store; "first frame" includes building the WebGL2
buffers when the first frame is an overview. "JS heap" is `performance.memory.usedJSHeapSize` after the
run, without forcing a garbage collection, so it includes garbage; the app figures below force one.

Reading the table:

- At 100% zoom the frame time does not grow with the drawing: culling with rbush keeps the work to what
  is on screen. Panning at 50,529 nodes costs a median 1.2 ms.
- The far overview is where the drawing size shows. WebGL2 keeps panning there at 0.4 to 0.6 ms; the
  Canvas 2D overview needs about 1 ms per shifted frame, but 110 ms for its first full frame at 50,529
  nodes, and its zoom frames reach a p95 of 76.7 ms.
- Zooming redraws everything every frame. The slow frames (p95 around 20 ms at every size) are those
  between 20% and about 40% zoom, where many nodes are drawn in full by Canvas 2D; a CPU profile of those
  frames showed most of the time waiting for the GPU to rasterise the Canvas 2D drawing, not in
  JavaScript.

## Canvas 2D or WebGL2: the measurement behind the choice

The same page also draws a raw geometry test without the renderer: 10,000 rectangles and 20,000 lines,
once with Canvas 2D (one path per kind) and once with WebGL2 (static vertex buffers), 120 frames each.

| View and motion | Canvas 2D, to pixels | WebGL2, to pixels |
| --- | ---: | ---: |
| whole drawing in view, pan | 25.5 ms (p95 30.5) | 0.3 ms (p95 0.6) |
| whole drawing in view, zoom | 5.2 ms (p95 15.8) | 0.3 ms (p95 0.5) |
| 100% zoom, pan | 1.3 ms (p95 1.5) | 0.2 ms (p95 0.4) |
| 100% zoom, zoom | 1.3 ms (p95 1.8) | 0.2 ms (p95 0.4) |

Conclusion (recorded in `docs/DECISIONS.md`): at detail zoom, where text, markdown, code and routed
connectors are drawn, Canvas 2D costs about a millisecond and gives text measurement, clipping and
crisp hairlines for free; WebGL2 would need its own text and path rendering. At overview zoom, where
everything is on screen and no text is drawn, WebGL2 is two orders of magnitude faster. Ronin Canvas
therefore draws detail with Canvas 2D and the overview (below 20% zoom) with WebGL2, falling back to
Canvas 2D when WebGL2 is not available.

## App startup, memory and throughput

`npm run build && node tests/perf/app-metrics.mjs` opens the production build in a fresh browser context
(its own empty IndexedDB) five times per case and reports medians. Times are from navigation start, in
the page's own clock. "Ready" is when the page sets `data-ready` (fonts loaded, app built, autosave
opened); "app start" is the app's own part of that (from the start of `main()`); "first frame" is two
animation frames after the drawing is in the store. The heap is `JSHeapUsedSize` from the DevTools
protocol after a forced garbage collection.

| Startup | DOMContentLoaded | ready | app start | first frame | JS heap after GC |
| --- | ---: | ---: | ---: | ---: | ---: |
| empty drawing | 76.9 ms | 102.8 ms | 49.9 ms | 148.6 ms | 3.1 MB |
| Ronin Swarm example (29 nodes, 14 connectors) | 83.6 ms | 131.6 ms | 53.1 ms | 197.9 ms | 5.3 MB |
| stress example (10,100 nodes, 20,000 connectors) | 83.1 ms | 121.4 ms | 54.4 ms | 242.4 ms | 12.9 MB |

| Operation (in the page, 10,100-node drawing open) | time | size |
| --- | ---: | --- |
| autosave (serialise + one IndexedDB write) | 43.5 ms | 6.55 MB of JSON |
| open that JSON again (parse + validate + keep the previous drawing + replace + fit) | 119.5 ms | 6.55 MB |
| SVG export, text only, no embedded fonts | 742.6 ms | 8.61 MB |
| Mermaid import, `examples/mermaid/ronin-canvas-modules.mmd` | 21.0 ms | 18 nodes, 15 connectors |
| Mermaid import, `examples/mermaid/autosave-sequence.mmd` | 6.8 ms | 4 participants, 7 messages |
| Mermaid import, generated flowchart | 172.0 ms | 300 nodes, 300 links, 4 subgraphs |

That is about 150 MB/s for autosave serialisation and 55 MB/s for opening a file. The machine was
shared with other build processes while this ran, and these timings move with that load: an earlier
run of the same script on the same day measured 10 to 30% less for the operations (for example 524.6 ms
for the SVG export and 99.5 ms for opening the file), with the same startup times within 10%. The generated
300-node chart is the case where dagre fails on nested subgraphs and the import falls back to a flat
layout (see `docs/MERMAID.md`); the time includes both attempts.

## Rerun in the independent review (wave 2, 2026-12-25)

Same machine and browser, from a fresh clone of 0.1.0 (f447c11), `node tests/perf/bench.mjs` and
`node tests/perf/app-metrics.mjs`. The claims above hold within the run-to-run spread:

- Pan at 100%: median 1.0, 1.1, 0.9 ms (p95 1.6, 1.6, 1.5) at 1,016, 10,100, 50,529 nodes. Zoom:
  median 2.9, 1.6, 1.3 ms, p95 15.3, 22.3, 20.1 ms. Pan with everything in view: 0.3, 0.4, 0.3 ms.
  Moving one node: 1.4, 1.4, 1.6 ms. Raw geometry: Canvas 2D 23.7 ms against WebGL2 0.3 ms.
- Scene index build 4-5, 25-27, 113-127 ms. The heap without a forced collection reached 106.5 MB at
  50,529 nodes, above the 98.8 MB of the table.
- Startup: ready 122.1, 137.7, 130.2 ms and first frame 172.8, 209.6, 247.0 ms; heap after collection
  3.1, 5.3, 12.9 MB. Autosave 47.0 ms, reopening 144.2 ms, SVG export 771.8 ms; Mermaid 21.9, 7.2,
  185.4 ms.

Mermaid at size, measured in the review on 0.1.1 in Chrome (`app.parseMermaid`, the call the drawer
made after each pause in typing): 63 ms for 300 generated nodes and links, 159 ms for 1,000, 543 ms for
2,999; with the nodes in 10 subgraphs, 663 ms for 1,000 and 4,740 ms for 2,999. See `docs/MERMAID.md`.

## The Mermaid drawer on a large chart (wave 3, 0.1.2)

Since 0.1.2 the drawer's check runs in a Web Worker (`src/workers/mermaid.worker.ts`). How responsive the
page stays is measured by `tests/perf/mermaid-drawer.mjs`:

```sh
npm run build
node tests/perf/mermaid-drawer.mjs --runs 3 --label after                          # this build
node tests/perf/mermaid-drawer.mjs --runs 3 --label before --dist <0.1.1 dist>     # an older build
```

It serves a built folder on 127.0.0.1:47244 and drives the installed Chrome. In each run, in a fresh
context: open the drawer and paste a generated flowchart (`tests/perf/mermaid-gen.mjs`: a binary tree of
2,997 boxes in 10 subgraphs that its links cross, 120,621 characters of source; the paste sets the text
box and sends the input event a paste sends), wait for the drawer's result; type three more lines key by key, 60 ms
apart with a 400 ms pause after each line, and wait for the result for 3,000 nodes; click Insert and wait
until the nodes are in the drawing, then 2.5 s more. In the page a PerformanceObserver records long tasks
(Long Tasks API, 50 ms or more), a requestAnimationFrame loop records frame gaps over 20 ms, and the
Event Timing API records key and input events of 16 ms or more. Results: medians of 3 runs, Chrome 159
headless, the machine shared with other agents' builds (2026-12-26).

| Phase | Longest main-thread task | Total blocking time | Longest frame gap | Longest input delay | Longest event | Wall time |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| paste, 0.1.1 | 7,086 ms | 7,036 ms | 7,080 ms | 1.3 ms | 32 ms | 7.4 s to the result |
| paste, 0.1.2 | 51 ms | 1 ms | 50 ms | 1.4 ms | 16 ms | 9.0 s to the result |
| typing, 0.1.1 | 11,804 ms | 34,500 ms | 11,809 ms | 11,106 ms | 11,120 ms | 27.1 s to type, then 11.6 s to the result |
| typing, 0.1.2 | none of 50 ms | 0 ms | none over 20 ms | 5.7 ms | 24 ms | 6.5 s to type, then 13.0 s to the result |
| Insert, 0.1.1 | 10,820 ms | 10,770 ms | 10,853 ms | 2.1 ms | 10,872 ms | 10.9 s |
| Insert, 0.1.2 | none of 50 ms (53 ms in 1 of 3 runs) | 0 ms | 72 ms | 2.0 ms | 88 ms | 0.1 s |

In 0.1.1 each check was one task as long as the import, every key pressed during a check waited for it
(11.1 s of input delay), and Insert ran the import again. In 0.1.2 the page never waits for the check; the
check itself takes about as long in the worker (the worker's own time for the last check: 11.0, 13.2 and
13.3 s; 0.1.1's last key to result: 14.0, 11.6 and 11.4 s), the drawer cancelled two stale checks per run
and Insert reused the last one. Inserting 3,010 nodes and 2,999 connectors still happens on the page
(about 0.1 s). The raw numbers are in `tests/perf/results/mermaid-drawer-before.json` and
`mermaid-drawer-after.json`. The same chart measured 4.4 to 6.8 s per check earlier the same day: the
absolute times move with the load of the machine, the difference between the builds does not.

The page now carries the worker's code. `node tests/perf/startup.mjs --runs 15 <0.1.1 dist> dist` loads an
empty drawing from each build in turns (15 loads each after one uncounted load; ready time from
navigation start, heap after a forced collection):

| Build | Page scripts | Ready (median, range) | DOMContentLoaded (median) | JS heap after GC |
| --- | ---: | ---: | ---: | ---: |
| 0.1.1 | 584,734 bytes | 128.2 ms (113.9 to 164.7) | 100.2 ms | 3.13 MB |
| 0.1.2 | 804,623 bytes | 135.5 ms (122.1 to 193.8) | 105.1 ms | 3.15 MB |

The worker starts when the drawer is first used, not at start-up (the DevTools protocol lists no worker
before the first check). Its heap after it checked 2,997 nodes in 10 subgraphs, read through the protocol
(`Runtime.getHeapUsage` in the worker after `HeapProfiler.collectGarbage`): 1.73 MB used, a total heap of
5.77 MB that shrank to 2.10 MB 3 s later. It is kept for the next check rather than started again
(measured once, with a scratch script, in wave 3).

## Not measured

- Frame times on other GPUs, integrated graphics, other browsers, or at device scale 2 (high-DPI).
- Time to interactive on a cold disk cache or over a network (the app is served locally).
- PNG export time (it depends on the scale chosen; the size limits are in `src/export/export.ts`).
- Memory over a long editing session.
