# Architecture

Ronin Canvas is a single-page web app written in TypeScript and built with Vite. It has no server: the
built app is static files (or one self-contained HTML file) that run in a browser, keep the drawing in
the browser's IndexedDB, and read or write files only when the user picks them.

```mermaid
flowchart LR
  subgraph core["src/core — no DOM, unit tested in Node"]
    types[types + ids] --> store[DocStore<br/>transactions, undo/redo]
    store --> commands[commands<br/>named edits]
    schema[schema<br/>versioned file, validation] --> store
    routing[routing<br/>A* orthogonal, curves]
    text[text<br/>wrap, markdown, Prism]
    mermaid[mermaid<br/>lexer, parser, dagre layout]
    registry[node type registry]
  end
  subgraph render["src/render — Canvas 2D and WebGL2"]
    scene[Scene<br/>rbush indexes, route cache] --> world[drawWorld<br/>culling, LOD, batching]
    world --> renderer[Renderer<br/>layered canvases, shift, dirty regions]
    scene --> overview[Overview painter<br/>WebGL2 below 20% zoom]
    overview --> renderer
    nodetypes[node types<br/>draw + SVG]
  end
  subgraph ui["src/ui — DOM"]
    app[App] --> interact[pointer + keyboard]
    app --> panels[layers, inspector, minimap,<br/>mermaid drawer, title block]
    app --> jobs[MermaidJobs<br/>latest source wins]
  end
  jobs -- source, page fonts --> worker[src/workers<br/>Mermaid check off the main thread]
  worker --> mermaid
  store -- change sets --> scene
  routing --> scene
  registry --> nodetypes
  app --> commands
  app --> persist[persist<br/>IndexedDB autosave, files]
  app --> exporters[export<br/>SVG, PNG, JSON]
```

## Layers of the code

| Folder | What it holds | Depends on |
| --- | --- | --- |
| `src/core/` | The document model, commands, file format, router, text layout, Mermaid import, the node type registry. No DOM; runs in Node for the unit tests. | `@dagrejs/dagre`, `marked` (lexer only), `prismjs` |
| `src/render/` | Everything that draws: the scene (indexes and caches), the per-type painters, connectors, grid, the screen renderer. | `core`, `rbush` |
| `src/ui/` | The app shell: tools, pointer and keyboard handling, panels, dialogs, the live region; `mermaid-jobs.ts` runs the drawer's checks in the worker. | `core`, `render` |
| `src/workers/` | The Mermaid worker: the whole import (parse, measure, dagre layout) for the drawer, off the page's main thread. Bundled into the page and started from a `blob:` URL. | `core`, `render/measurer` |
| `src/persist/`, `src/export/` | IndexedDB autosave, file open and save, SVG and PNG export. | `core`, `render` |
| `src/plugins.ts`, `examples/plugins/` | The list of compiled-in plugin node types, and the example plugin. | `render/node-types` |
| `src/bench/`, `bench.html` | The rendering benchmark page (Canvas 2D against a WebGL2 test renderer). | `render` |

## The document model

A drawing is a set of immutable records: **nodes** (box, note, code, frame, text, image, lifeline, or a
plugin type), **connectors** (edges between two nodes), **groups**, **layers**, **assets** (image bytes,
content-addressed) and **meta** (title, drawing number, revision). Types live in `src/core/types.ts`.

- **Every change is a transaction.** `DocStore.transact(label, fn)` records the before and after of each
  record it touches. If `fn` throws, everything it changed is rolled back, so a failed command never
  leaves half an edit behind. A finished transaction becomes one undo step; transactions with the same
  merge key inside one second (nudging with the arrow keys, typing in a field, stepping through one
  connector field's choices) merge into one step.
- **Commands** (`src/core/commands.ts`) are the only way the UI edits a drawing. Each is one transaction
  and keeps the rules: connectors always join existing nodes; deleting a node deletes its connectors;
  moving a frame moves what is inside it; a node dropped inside a frame becomes its child; groups have at
  least two members; locked or hidden layers are not edited.
- **Frames and groups are different things.** A frame is a node that owns the nodes inside it (parent
  links) and is drawn as a titled sheet area; Mermaid subgraphs become frames. A group is a selection
  that sticks: clicking one member selects all of them. Layers are ordered, can be hidden and locked, and
  every node and connector belongs to exactly one.
- **The store keeps secondary indexes** (connectors of a node, children of a frame, members of a group,
  top z per layer) so commands are not linear scans of the whole drawing.

## The file format

`*.rcanvas.json` is versioned JSON (`format: "ronin-canvas"`, `version: 1`), written by
`src/core/schema.ts`. Loading never trusts the file: every field is checked against the schema and the
limits in `LIMITS`; damaged parts are repaired where the meaning is clear (a connector to a missing node
is dropped, a parent that is not a frame is cleared, a frame cycle is cut) and every repair is reported as
a warning. A file from a newer version is refused without touching the open drawing. Unknown node types
are kept, drawn as a hatched placeholder, and written back unchanged, so a drawing that uses a plugin
survives a round trip through a build without the plugin.

## Rendering

The renderer (`src/render/renderer.ts`) draws with Canvas 2D on three stacked canvases, plus a WebGL2
canvas for the overview:

1. **Background**: vellum and the dot grid. Cheap; redrawn whenever the view moves.
2. **Document**: the drawing. On **pan** the previous frame is moved by whole device pixels and only
   the uncovered strips are drawn. On an **edit** only the dirty regions (the before and after boxes of
   the changed records and of the connectors whose route changed) are cleared and redrawn, clipped. A
   full redraw happens on zoom, resize, or when the dirty area passes 60% of the screen.
3. **Overlay**: selection, handles, ports, the marquee, and the items being dragged. While dragging,
   the dragged items are hidden from the document canvas and drawn here, so a drag never redraws the
   drawing.

What is drawn comes from **rbush** spatial indexes (one for nodes, one for connectors), queried with the
visible world rectangle, so the cost of a frame depends on what is on screen, not on the drawing size.

**Level of detail.** Below 20% zoom (`FAR_ZOOM`) the whole drawing is drawn by the **overview
painter** (`src/render/far-gl.ts`): node outlines, fills, frame tabs, greeked text and straight connector
centre lines are uploaded once into WebGL2 vertex buffers and drawn in six passes, so a pan or zoom there
only changes two uniforms. The buffers are rebuilt when the document changes. Without WebGL2 (or after a
lost context) the same picture is drawn with Canvas 2D as two batched paths. Above 20%, nodes smaller
than 7 screen pixels are batched as outlines, text is dropped when 11 px text would be under 5 px on
screen (connectors are then stroked in batches by style), and frame titles disappear when their tab is
under 7 pixels high.

**Order within a layer.** Frames and sequence lifelines are drawn first, then connectors, then the other
nodes, so messages lie on top of lifelines and boxes on top of connectors. A connector label is boxed in
the colour of what is under it (the sheet, lightened by each paper-filled frame below), so it breaks the
line without showing as a patch.

**Connector routes** are computed on demand and cached per connector. A route is invalidated when one
of its ends changes, when a neighbour of an end changes (ports on a side are spread in the order of the
nodes they lead to), or when a node moves into or out of the region the route was planned in (a third
rbush index holds those regions). Each frame spends at most 6 ms computing routes; connectors still
waiting are drawn as straight stand-ins and redrawn in the following frames.

**Canvas 2D or WebGL2.** The choice was measured. `bench.html` draws 10,000 rectangles and 20,000 lines
with Canvas 2D and with WebGL2: with everything on screen Canvas 2D needs 25.5 ms a frame and WebGL2
0.3 ms; at 100% zoom 1.3 ms against 0.2 ms. Detail (text, markdown, code, routed connectors) is
therefore drawn with Canvas 2D and the overview with WebGL2. With the whole renderer, panning at 100%
costs a median 1.2 ms per frame at 1,016, 10,100 and 50,529 nodes, and panning the overview 0.4 to
0.6 ms. Method and all numbers: `docs/PERFORMANCE.md`; the decision: `docs/DECISIONS.md`.

## The router

`src/core/routing.ts` routes three kinds of connector:

- **Orthogonal**: A* over a sparse orthogonal visibility grid built from the obstacle outlines (inflated
  by a 14 unit margin), with a bend penalty so routes prefer few corners. If no path exists at that
  margin it retries at 7 and 3.5; if there is still none it returns a three-segment fallback and marks
  the route `routed: false`. The grid is capped at 40,000 points.
- **Curved**: one cubic Bézier when the straight line between the ports is clear, otherwise the
  orthogonal path string-pulled and smoothed with a Catmull-Rom spline.
- **Straight**: outline to outline.

Ends attach to the node outline (shape-aware: a diamond's port is on the diamond, not its box).

## Text

Text never goes through HTML. Labels are wrapped with a measured greedy line breaker
(`src/core/text/layout.ts`). Notes are Markdown: `marked`'s **lexer** produces tokens that are laid out
by our own code into positioned runs; raw HTML in a note is shown as literal text, images are shown as
`[image: alt]` and never loaded, and links keep only `http`, `https` and `mailto` targets. Code blocks
are tokenised with Prism (only its tokenizer; no DOM) and laid out with line numbers. The same layouts
feed the canvas painter and the SVG exporter, so the screen and the export match.

## Mermaid import

`src/core/mermaid/` has its own lexer and parser for the supported subset (see `docs/MERMAID.md`),
producing a graph that is sized with the text measurer, laid out with dagre and turned into a fragment of
the document model. A subgraph that no link crosses is laid out on its own (in its own `direction`) and
placed as one block; the others are dagre clusters, and if dagre fails on them the scope is laid out
flat with a warning. Sequence diagrams are laid out by our own code: lifelines in columns wide enough for
their messages and notes, one row per message, blocks as frames. Unsupported statements are reported as
warnings with their line number; syntax errors stop the import with a line and column, and nothing is
inserted.

Since 0.1.2 the drawer does not import on the page. `src/ui/mermaid-jobs.ts` (`MermaidJobs`) sends the
source to `src/workers/mermaid.worker.ts`, which runs the same `importMermaid` and posts the result back
(`src/core/mermaid/protocol.ts` defines the messages). The worker measures text with an
`OffscreenCanvas` and the very font files the page loaded (sent to it once, as bytes), so its layout is
the page's to the last unit (e2e "lays out in the worker exactly as on the main thread ..."). The latest
source wins: a check for another source stops the busy worker (a running dagre layout cannot be
interrupted) and starts a new one; a check for the same source joins the running one; the last outcome
is kept, so Insert reuses it. When a layout overflows the worker's stack (dagre recurses along the
longest path; a worker's stack is smaller than the page's) the worker answers "deep" and that one job
runs on the page. If the worker cannot start or fails, the jobs fall back to the page for good, with a
console warning. Vite bundles the worker into the page's script (`?worker&inline`), so the single-file
build has it too; the Content Security Policy allows `worker-src blob:` for it.

## Plugins (custom node types)

A node type is a `NodeTypeDefinition` (`src/render/node-types.ts`): a name, a default size, a data
validator, a canvas painter, an SVG writer, optional inspector fields and optional actions. Types are
registered in a `NodeTypeRegistry` at start-up; plugins are compiled in (`src/plugins.ts`), never loaded
from a drawing, so opening a file can never run code. Plugin actions get a narrow host (pick a text
file, update the node's data as one undoable step, show a message) and no DOM or network. See
`docs/PLUGINS.md` and `examples/plugins/service-status/`.

## Persistence and export

- **Autosave**: 800 ms after the last change (and when the page is hidden) the drawing is written to
  IndexedDB as `current`. Before New, Open or an example replaces the drawing, `current` is kept as
  `previous` (the **Previous** button reopens it). At start-up a damaged `current` falls back to
  `previous` with a notice, after it has been copied to a third record, `damaged`, so the next autosave
  cannot destroy it (0.1.2). A Web Lock makes a second tab read-only for autosave. Previous parses the
  stored drawing before it swaps the two records, so an unreadable one never becomes `current`. A
  `current` written by a newer format version (`NewerVersionError` from the validator) is not damaged:
  the tab keeps it, stops autosaving (`Autosave.suspend()`) and says so.
- **Files**: Save downloads `*.rcanvas.json`; Open reads a picked or dropped file through the validator.
- **Export**: SVG is written from the model (not traced from the canvas), with all text escaped and
  optionally the fonts embedded; PNG is drawn by the same painters into an offscreen canvas at any scale
  up to the browser's canvas limits (the exporter refuses sizes past 16,384 px a side or 268 million
  pixels and says so); JSON is the file format.

## Security boundaries

See `SECURITY.md`. In short: the production build carries a Content Security Policy with
`connect-src 'none'` and no remote sources, the fonts are inside the bundle, documents carry data only,
and nothing in a document is turned into HTML.
