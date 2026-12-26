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

## D13. The Mermaid drawer checks in a Web Worker (wave 3, 0.1.2)

**Decided:** the drawer's check runs the whole import (parse, text measurement, dagre layout) in a
dedicated worker (`src/workers/mermaid.worker.ts`), driven by `MermaidJobs` (`src/ui/mermaid-jobs.ts`).
The latest source wins: a check for another source terminates the busy worker and starts a new one,
because a running dagre layout cannot be interrupted; a check for the same source joins the running one;
the last outcome is kept and Insert reuses it.
**Why:** in 0.1.1 the check was one main-thread task as long as the import (4.7 s for 2,999 nodes in 10
subgraphs in the review, 5.9 to 14.3 s on a busy machine in wave 3), during which keys and clicks
waited, and Insert ran it again. A parse-only check on the page would still have needed the layout at
Insert, and the layout is the slow part.
**Rejected:** cancelling cooperatively inside dagre (it has no hook for that); keeping the check on the
page in slices (dagre's layout is one call); laying out again at Insert (doubles the cost for nothing).

## D14. The worker is bundled into the page and allowed by `worker-src blob:`

**Decided:** the worker is imported with Vite's `?worker&inline`: its code is a string in the page's
script, turned into a `blob:` URL when the drawer first needs it. The policy of both builds says
`worker-src blob:` instead of `'none'`.
**Why:** the single-file build must work from `file://`, where a worker cannot be loaded from a separate
file; one way for both builds keeps them alike. A `blob:` worker inherits the page's policy, so
`connect-src 'none'` holds inside it (e2e "holds a worker started from a blob: URL to the page's
connect-src 'none'"), and the page's `script-src` still allows no `blob:` scripts. Vite's fallback to a
`data:` URL is not allowed by the policy and is not needed in Chrome.
**Cost:** the code both sides need (dagre, marked, Prism and the parsers) is in the page's script twice,
once for the page and once inside the worker's string: 584,734 bytes of scripts became 804,623 and the
single file grew from 596,292 to 816,232 bytes. Measured start-up cost: 7 ms at the median of 15 loads
(128.2 to 135.5 ms); heap after start-up unchanged (3.13 to 3.15 MB). Accepted; a separate worker file for
the site build only would save the bytes there but split the builds' behaviour and policy.

## D15. The worker measures text with the page's own font files

**Decided:** after `loadFonts()` the page keeps the bytes of the fonts it loaded (`loadedFontFaces()`)
and sends them to the worker once; the worker registers them as `FontFace`s and measures with an
`OffscreenCanvas`, through the same `createMeasurer()` as the page.
**Why:** node sizes, and so the whole layout, depend on text widths; with other fonts the worker's
layout would differ from the page's. An e2e test compares both layouts, as JSON, for five charts.
Where `OffscreenCanvas`, `FontFace` or the worker's `fonts` is missing, the jobs fall back to the page.

## D16. A chart too deep for a worker's stack is laid out on the page

**Decided:** when dagre overflows the worker's stack, even where `layoutFlowchart` would recover by
laying the chart out flat, the worker answers "deep" and the page runs that one job itself; later jobs
use the worker again.
**Why:** a worker's stack is smaller than the page's: in Chrome 159 a plain chain overflowed in the worker
from about 1,000 nodes and on the page from about 2,100. Without the hand-back such charts would be laid
out flat (worse) or fail where 0.1.1 succeeded. Their check blocks the page as in 0.1.1; a layout that
needs no recursion this deep would be a change to dagre, not done.

## D17. The worker stays alive between checks

**Decided:** the worker is started on the first check and kept until a newer source replaces a busy one
or the page closes; Mermaid text pasted on the canvas and dropped `.mmd` files get a worker of their own,
stopped when their import is done.
**Why:** measured after a 3,000-node check: 1.73 MB of heap used, 2.10 MB of total heap 3 s later. Starting
a worker means turning the code string into a `blob:` URL, compiling it and loading the fonts again; not
worth saving 2 MB. No idle timeout.

## D18. Opening the built-in Mermaid examples stays on the page

**Decided:** opening the bundled Mermaid example (the sequence diagram) imports on the main thread
(`importOnMainThread`), into the new drawing, with no undo step.
**Why:** it is small (7 ms on the page), and opening an example should not depend on a worker starting.

## D19. A damaged autosave is copied aside, not kept in place

**Decided:** when `current` cannot be opened at start-up (and was not written by a newer version), it is
copied to a third record, `damaged`, before anything else happens; only the latest damaged record is kept.
**Why:** opening the previous drawing in its place, or the first edit, schedules an autosave of
`current`; the damaged record was lost that way (wave-2 review). Suspending the autosave, as for a newer
version, would stop saving the drawing the user goes on with. A record that is not even a stored drawing
(no text at all) is still treated as no autosave; the app never writes one.

## D20. Arrows and Delete stay global shortcuts

**Decided:** not changed in wave 3: the arrows and Delete act on the canvas selection even while a toolbar
or panel button has the focus (Enter and Space are left to the button since 0.1.1).
**Why:** after a click on a tool or an inspector button the focus stays on that button, and nudging or
deleting the selection right after is the common case; taking those keys away from the canvas would
change how the app is used. That is a product decision for the owner, recorded as an open low issue.

## D21. Test scratch is removed at the end of a run

**Decided:** the end-to-end run, the screenshot script and `tests/perf/app-metrics.mjs` delete
`tests/e2e/.downloads/` when they finish (`removeDownloads()` in the harness); the folder exists only while
a run needs it.
**Why:** the folder was an uncited leftover of every run (wave-2 summary). The files in it are made by the
tests themselves and checked in the same run.

## D22. The wave-3 verification fixes a racy test and leaves an app defect for the next release

**Decided (wave-3 verifier):** the end-to-end test "presses a focused button with Enter even with a node
selected; ..." now waits up to 2 s for the focus to reach the canvas after Escape closes the export
dialog, before it asserts. The drawer's status line after a stopped Insert is wrong for a few seconds (it
says "Laying out the diagram to insert it…" while the notice says the insert was stopped). That is
recorded as a low open issue, with its cause and a fix, and is not fixed in the verification.
**Why:** the dialog's `close` event, which moves the focus, comes in a later task than Escape. Asked at
once, the focus was still on the Export button in 8 of 80 tries on 0.1.1 and in 8 of 80 on 0.1.2, and on
the canvas 200 ms later in all 160. The app behaves correctly; the test was racy, so a test-only change
fixes it and the 0.1.2 release stays valid. Any change to the app, even one line, needs a new release
number and a rebuild (studio rule D-026). The verification's role is to check 0.1.2, not to ship 0.1.3.
