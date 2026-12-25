# Ronin Canvas

An infinite drafting table for technical diagrams. Architecture drawings, markdown notes and code blocks
on one sheet, connectors that route themselves around boxes, Mermaid import, SVG and PNG export. It runs
in the browser, keeps everything on your machine, and draws with its own renderer, fast enough for
drawings of tens of thousands of nodes.

![The architecture of Ronin Swarm drawn in Ronin Canvas](docs/screenshots/01-swarm-architecture.png)

*The architecture of Ronin Swarm (from its `ARCHITECTURE.md`), with a note and a code block. Frames hold
packages, connectors route around boxes, the title block and the overview sit at the bottom.*

## What it does

- **Diagrams**: boxes in 15 shapes, frames that carry their contents, free text, images, sequence
  lifelines, groups, layers (lock, hide, reorder, move items between them), align and distribute.
- **Connectors**: straight, orthogonal (routed around nodes with A*) or curved (bending around them),
  with labels, dashes, thickness and end markers (arrow, open arrow, circle, cross). Routes update as you move things.
- **Notes and code**: markdown notes (headings, lists, task lists, tables, quotes, code, links) and code
  blocks highlighted in 18 languages, both drawn on the canvas, never as HTML.
- **Mermaid import**: flowcharts and sequence diagrams, read by its own parser, laid out with dagre,
  turned into ordinary editable nodes. Errors name the line and column. See
  [docs/MERMAID.md](docs/MERMAID.md) for the exact subset.
- **Export**: SVG (fonts embedded if you want), PNG at any scale up to the browser's canvas limit, JSON;
  the whole drawing or the selection, with or without the title block.
- **Never lose work**: autosave to the browser's IndexedDB, the previous drawing kept whenever you start
  another one, versioned `.rcanvas.json` files that are checked when opened.
- **Undo everything**: every change is one step (typing and nudges merge), redo too.
- **Large drawings**: panning at 100% takes a median 1.2 ms per frame at 50,529 nodes and 100,000
  connectors on the test machine; below 20% zoom a WebGL2 painter draws the whole drawing. Method and
  numbers: [docs/PERFORMANCE.md](docs/PERFORMANCE.md).
- **Custom node types**: a registry for your own nodes; an example plugin shows service status from a
  local JSON file ([docs/PLUGINS.md](docs/PLUGINS.md)).
- **Keyboard and screen readers**: Tab through nodes, Alt+arrows to the nearest node, a live region that
  says what happened, named controls ([docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md)).
- **Private by construction**: a Content Security Policy forbids every network request; documents are
  data only ([SECURITY.md](SECURITY.md)).

| | |
| --- | --- |
| ![Markdown note and SQL code block](docs/screenshots/02-note-and-code-block.png) | ![Mermaid source beside the imported diagram](docs/screenshots/04-mermaid-import-beside-source.png) |
| A markdown note and a highlighted code block | Mermaid source beside the diagram it produced |
| ![Sequence diagram imported from Mermaid](docs/screenshots/07-sequence-diagram.png) | ![10,100-node stress scene with the overview](docs/screenshots/03-stress-10000-minimap.png) |
| A sequence diagram with loop and alt blocks | 10,100 generated nodes; the overview marks the view |
| ![Layers panel with a hidden and a locked layer](docs/screenshots/05-layers-panel.png) | ![Example plugin node with fixture data](docs/screenshots/08-plugin-service-status-fixture.png) |
| Layers: hidden, active, locked | The example plugin, showing made-up fixture data |

The exported SVG of the first drawing, opened in Chrome:
[docs/screenshots/06-exported-svg-in-chrome.png](docs/screenshots/06-exported-svg-in-chrome.png). All
screenshots, and how each was made: [docs/screenshots/README.md](docs/screenshots/README.md).

## Install and run

You need Node.js 24 or newer (to build) and a current Chromium-based browser (to use it).

```sh
npm ci
npm run dev                       # http://127.0.0.1:47240, with hot reload (no CSP in dev)
```

The production build:

```sh
npm run build                     # type check, dist/ (site) and dist-single/ronin-canvas.html
npm run preview                   # http://127.0.0.1:47241
```

`dist-single/ronin-canvas.html` is the whole app in one file (about 800 KB, fonts included): open it
from disk, no server needed. The release folder (`builds/ronin-canvas/` in the RONIN Labs workspace)
holds that file, the `site/` folder for any static web server, the licences and checksums.

Try the examples from the empty sheet (after **New**), or with an address ending in
`#example=swarm`, `#example=sequence`, `#example=plugin` or `#example=stress`.

## Using it

| Key | Does |
| --- | --- |
| V, H, B, N, K, F, T, C, I, L | tools: select, pan, box, note, code, frame, text, connector, image, lifeline |
| Double-click the sheet | place a box and type its label |
| Enter | edit the selected node's text or connector's label |
| Space + drag, middle button, wheel (Shift + wheel: sideways) | pan; Ctrl + wheel or a trackpad pinch zooms |
| + / -, 0, !, @ | zoom in / out, 100%, fit the drawing, fit the selection |
| C with two nodes selected | connect them |
| Arrows, Shift + arrows | move the selection 10 or 50 units |
| Tab, Shift+Tab, Alt + arrows | walk nodes in reading order; go to the nearest node in a direction |
| Ctrl+G, Ctrl+Shift+G | group, ungroup |
| [ ] { } | backward, forward, to back, to front |
| Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y | undo, redo |
| Ctrl+S, Ctrl+O, Ctrl+E | save a file, open a file, export |
| M, ? | show or hide the overview; the list of shortcuts |

## Configuration

There is no configuration file and there are no environment variables for the app. What you can set:

- **Ports**: `npm run dev` uses 127.0.0.1:47240 and `npm run preview` 127.0.0.1:47241 (in
  `package.json`); both bind to the loopback address only.
- **Per drawing**: title, drawing number, revision and author (the title block); the default route
  style of new connectors (inspector, with nothing selected).
- **Plugins**: compiled in through `src/plugins.ts`.
- **Tests and benchmarks**: `CHROME_PATH` must point at an installed Google Chrome.

## Platforms and system requirements

- Tested in Google Chrome 159 on Windows 11 (x64). Other Chromium browsers (Edge) should behave the
  same but were not tested; Firefox and Safari were not tested.
- WebGL2 is optional; without it the overview is drawn with Canvas 2D.
- The Mermaid drawer checks charts in a Web Worker, which needs `OffscreenCanvas` and fonts in workers;
  without them the check runs on the page, as before 0.1.2.
- Memory: the 10,100-node stress drawing uses about 13 MB of JavaScript heap after garbage collection;
  the 50,529-node one 64 to 99 MB in the benchmark, measured without forcing a collection (see
  docs/PERFORMANCE.md).
- Building: Node.js 24 or newer, about 105 MB for `node_modules`.

## Known limitations

- The drawing is a canvas: screen readers get node descriptions and announcements, not a navigable
  outline of the whole diagram.
- Between 20% and about 40% zoom, full redraws can take around 20 ms (p95) on the test machine.
- Connectors are created with the pointer (or C for two selected nodes); ports cannot be chosen from the
  keyboard.
- Mermaid: flowcharts and sequence diagrams only; styling, clicks and activation bars are skipped.
  Large charts whose subgraphs links cross may be laid out flat, with overlapping frames (the import
  says so). A check of a large chart takes seconds (in a worker: the page keeps responding), and a chart
  deeper than a worker's stack (a plain chain of about 1,000 nodes or more) is laid out on the page,
  which does not respond while it works.
- The arrows and Delete act on the selection even while a toolbar or panel button has the focus.
- Links in notes are drawn but not opened.
- Autosave keeps one drawing (plus the previous one) per browser profile; use files for more.
- Two tabs: the second one does not autosave (it says so).
- PNG export is limited to 16,384 pixels a side and 268 million pixels by browsers.

## Tests

```sh
npm test                 # unit tests (Node's test runner)
npm run test:e2e         # end to end in your Chrome (CHROME_PATH); run npm run build first
npm run test:all         # build + unit + e2e, full log in tests/last-run.txt
npm run bench            # renderer benchmark (tests/perf/results/)
node tests/perf/app-metrics.mjs   # startup, memory, autosave, import timings
node tests/perf/mermaid-drawer.mjs  # how responsive the page stays while the Mermaid drawer works
node tests/perf/startup.mjs dist <other build>   # start-up of two builds, in turns
```

The last full run is in [tests/last-run.txt](tests/last-run.txt).

## Contributing, security, licence

- How to contribute: [CONTRIBUTING.md](CONTRIBUTING.md); code of conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- How it is built: [ARCHITECTURE.md](ARCHITECTURE.md), [docs/DECISIONS.md](docs/DECISIONS.md).
- Security boundaries and how to report a problem: [SECURITY.md](SECURITY.md).
- What may come next: [ROADMAP.md](ROADMAP.md); what changed: [CHANGELOG.md](CHANGELOG.md).
- Licence: Apache License 2.0 ([LICENSE](LICENSE)). Third-party components and fonts:
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
