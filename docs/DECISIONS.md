# Decisions

Each entry says what was decided, why, and what would change it. All dated 2026-12-25 (the project was
built in one day by one agent; there was nobody to ask, so the reasons are written down instead).

## D1. Own renderer, no canvas library

**Decided:** Ronin Canvas draws with its own renderer (`src/render/`). No tldraw (excluded by the brief),
no Excalidraw code or look, no Konva, Pixi or Fabric.
**Why:** the brief asks for control over level of detail, dirty regions and large drawings, and the look
(hairlines, title block, vellum) needs exact control of every stroke. A scene-graph library would sit
between the document and the pixels and cost memory per node.
**Would change if:** text shaping needs grew beyond what Canvas 2D gives (right-to-left, complex scripts).

## D2. Canvas 2D for detail, WebGL2 for the overview

**Decided:** everything at or above 20% zoom is drawn with Canvas 2D; below 20% the whole drawing is drawn
by a WebGL2 overview painter from static buffers (`src/render/far-gl.ts`), with Canvas 2D as fallback.
**Why (measured, `docs/PERFORMANCE.md`):** with 10,000 rectangles and 20,000 lines, Canvas 2D needs
25.5 ms per frame when everything is on screen and WebGL2 0.3 ms; at 100% zoom Canvas 2D needs 1.3 ms
and WebGL2 0.2 ms. Detail zoom is where text, markdown, code and routed connectors are drawn, which Canvas
2D does well (measurement, clipping, fonts); the overview has no text, which is where WebGL2 wins. The
renderer at 50,529 nodes pans the overview at 0.4 ms (WebGL2) against about 1 ms shifted and 110 ms for a
first full frame (Canvas 2D).
**Would change if:** mid-zoom frames (20% to 40%, p95 about 20 ms, mostly Canvas 2D rasterisation)
became the main complaint; drawing simple boxes there with WebGL2 too is the next step.

## D3. Spatial index, layers of canvases, shift and dirty regions

**Decided:** rbush (MIT) indexes node and connector bounds for culling and hit-testing. Three stacked
canvases: background (grid), document, overlay (selection, handles, drag previews). Panning shifts the
previous document image by whole device pixels and draws only the uncovered strips; edits redraw dirty
rectangles, merged only when merging costs less area than drawing them apart.
**Why:** frame time at 100% zoom stays at a median of 1.2 ms from 1,016 to 50,529 nodes.

## D4. Level of detail

**Decided:** below 20% zoom: outlines only (WebGL2 overview). Above it: nodes smaller than 7 screen
pixels are batched as outlines; connector labels and node text are hidden when 11 px text would be
smaller than 5 px; connectors without labels are stroked in batches by style. Connector routing has a
budget of 6 ms per frame; routes not ready yet are drawn as straight stand-ins and replaced on the next
frames.

## D5. Document model: transactions and commands

**Decided:** a `DocStore` (`src/core/store.ts`) changes only through transactions that record exact
before/after objects. Commands (`src/core/commands.ts`) are functions over transactions. A merge key
joins consecutive edits (typing, nudging) into one undo step. Undo and redo restore the exact objects.
**Why:** grouped edits, reliable undo of multi-part changes (deleting a frame and its contents and their
connectors), and one change set per transaction for the renderer's dirty regions and the autosave.

## D6. Connectors routed by the app

**Decided:** orthogonal connectors use A* over a sparse grid of obstacle edges with a bend penalty;
curved connectors are cubic Béziers that leave square to their side and bend around obstacles; straight
connectors run outline to outline. Routes are cached per connector and invalidated by the store's
change sets.

## D7. Markdown and code without HTML

**Decided:** marked (MIT) is used only as a lexer; Ronin Canvas lays out the tokens itself and draws them
on the canvas. Raw HTML is shown as text; links keep only `http:`, `https:` and `mailto:` targets;
images show their alt text and are never fetched. Code is highlighted with Prism (MIT) tokens, drawn the
same way.
**Why:** a note's text can never become markup or a network request, on screen or in SVG export.

## D8. Persistence: IndexedDB autosave and a versioned JSON file

**Decided:** autosave writes the whole document to IndexedDB 800 ms after the last change (and on page
hide), keeping the drawing that was open before the last New / Open / example as `previous`. Files are
JSON with `"format": "ronin-canvas"` and `"version": 1`; the loader validates every field, repairs
dangling references with warnings, refuses newer versions without touching the open drawing, and has a
place for migrations. A Web Lock stops two tabs from overwriting each other's autosave.
**Why:** whole-document saves take 39 ms at 10,100 nodes (6.55 MB), so incremental storage is not needed
yet.

## D9. Mermaid: own parser, dagre layout

**Decided:** flowcharts and sequence diagrams are parsed by our own code (`src/core/mermaid/`), with
line and column in every error. Flowcharts are laid out with dagre (MIT): subgraphs no link crosses are
laid out on their own (honouring their `direction`) and placed as blocks; others are dagre clusters; if
dagre fails on clusters, the chart is laid out flat with a warning. Sequence diagrams are laid out by our
own code.
**Why:** running Mermaid itself would bring an HTML renderer (and DOMPurify) into the page and produce
SVG rather than editable nodes.

## D10. Security boundary: data-only documents, strict CSP

**Decided:** the production build sets a Content Security Policy with `connect-src 'none'` and
`default-src 'none'`; the single-file build allows its inline script and style by SHA-256 hash. Documents
carry data only; plugins are compiled in. Clipboard data from other tabs goes through the same
validator as files. See `SECURITY.md`.

## D11. Fonts and look

**Decided:** IBM Plex Sans Condensed and IBM Plex Mono (OFL-1.1), bundled. The sheet is a pale grey-green
vellum with a dot grid, ink is blue-black, the selection is the only red-orange. Frames have registration
ticks at their corners; every drawing has a title block with drawing number, revision, scale and date.
Contrast of every text colour on every surface is checked by `tests/unit/contrast.test.ts` (4.5:1 for
text, 3:1 for the selection and rules).

## D12. Tests drive the installed Chrome

**Decided:** end-to-end tests and benchmarks use playwright-core with the Google Chrome already installed
(`CHROME_PATH`); no browser is downloaded. Servers bind to 127.0.0.1 only.
