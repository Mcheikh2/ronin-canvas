# Changelog

All notable changes to Ronin Canvas. The format follows Keep a Changelog; versions follow Semantic
Versioning.

## [Unreleased]

### Tests

- The end-to-end test "presses a focused button with Enter even with a node selected; ..." waits for the
  export dialog's close event to move the focus before it checks where the focus is. Asked at once, the focus
  was still on the Export button in 8 of 80 tries on 0.1.1 and on 0.1.2 alike, and the test failed in one
  of the verification's full runs (wave-3 verification, `docs/DECISIONS.md` D22). The app is unchanged.

## [0.1.2] - 2026-12-26

Wave 3 improvements; see `VERIFICATION.md`, "Wave 3 improvements".

### Changed

- The Mermaid drawer checks the source in a Web Worker (parsing and dagre layout), so the page stays
  responsive while a large chart is checked. For 2,997 nodes in 10 subgraphs in Chrome 159, the longest
  main-thread task while pasting, typing and inserting went from 7.1 s, 11.8 s and 10.8 s to 51 ms,
  under 50 ms and under 50 ms (medians of 3 runs, `tests/perf/mermaid-drawer.mjs`).
- A newer source stops the check of an older one (the busy worker is replaced), and Insert reuses the
  check of the same source instead of running the import again: Insert of that chart took 10.9 s and
  now takes about 0.1 s.
- While a check takes longer than 150 ms, the drawer's status line says so ("Checking the diagram…",
  dashed border).
- A chart whose layout needs more stack than a worker has (a plain chain of about 1,000 nodes or more)
  is handed back to the page and laid out there, as 0.1.1 did.
- Content Security Policy: `worker-src blob:` (was `'none'`) in both builds, for the worker the page
  starts from its own code; `connect-src 'none'` holds inside the worker too.
- The page carries the worker's code: 804,623 bytes of JavaScript in the site build (was 584,734) and
  816,232 bytes for the single file (was 596,292). Start-up: ready after 135.5 ms instead of 128.2 ms
  (medians of 15 loads in turns, `tests/perf/startup.mjs`).

### Fixed

- A damaged autosave (not one written by a newer version) is copied to a `damaged` record before
  anything is autosaved over it, and the start-up notice says so. It used to be overwritten by the first
  edit, or 0.8 s after start-up when the previous drawing was opened in its place.
- An export that fails for a reason of the browser's (for example a canvas it cannot encode) shows
  "Export failed: ... Nothing was saved." and the dialog stays open. It used to escape as an unhandled
  rejection, with no notice.
- Exporting a selection as JSON is linear in the size of the selection: 29,850 selected nodes took 2.1 s
  and now take 37 ms (50,000 flat nodes: 10.1 s, now 60 ms).
- Test and benchmark scripts: the preview start-up waits for Vite's "Local:" line (Vite's error for a
  port in use names the port too and was taken for a server that had started); `tests/perf/bench.mjs`
  shows Vite's own message when the preview cannot start; a `--test-name-pattern` run that matches no
  end-to-end test ends, where it used to run for ever with the preview, the canary server and Chrome
  open; the end-to-end run removes its `tests/e2e/.downloads/` folder when it ends.

### Added

- `tests/perf/mermaid-drawer.mjs` (responsiveness of the page while the drawer works: long tasks, frame
  gaps, event timing), `tests/perf/mermaid-gen.mjs` (the generated charts) and `tests/perf/startup.mjs`
  (start-up of two builds, measured in turns).

### Tests

- 141 unit tests and 34 end-to-end tests (from 127 and 23). On 0.1.1, the new responsiveness test
  fails at its first assertion (the check of 1,500 nodes was one 3,002 ms task), and so do the worker,
  policy, damaged-autosave, export-failure and large-selection tests and the three script tests. A new
  test shows that a worker started from a `blob:` URL cannot fetch either (`connect-src 'none'`).

## [0.1.1] - 2026-12-25

Fixes from the independent review (wave 2); see `VERIFICATION.md`.

### Fixed

- Enter on a focused toolbar or panel button presses it. With a node selected it used to open that
  node's label editor instead (Enter on the Export button), and on the `?` button it did nothing.
- Previous reads the stored previous drawing before swapping. A damaged record used to be swapped in
  anyway, so the next New or Open archived it over the only stored copy of the open drawing.
- An autosave written by a newer format version is kept: the tab says so and stops autosaving. It used
  to be treated as damaged, and the first edit was autosaved over it.
- Mermaid import reads long runs of spaces and dots in linear time. A `participant`, `create` or
  `Note` line with 190,000 spaces took 30 to 38 s, and a dotted link label of 190,000 dots 20 s.
- The notice for a file from a newer version no longer reads "Nothing was changed.. The open drawing
  was not changed."
- Align and distribute with a frame and the frames or nodes inside it selected together: a node the
  frame had already carried was shifted again, so the contents of an inner frame were misplaced and,
  depending on the selection order, an inner frame could end outside its frame. The result no longer
  depends on the selection order.

### Tests

- 127 unit tests and 23 end-to-end tests (from 123 and 20). The three new end-to-end tests and the new
  align test fail on 0.1.0. On the 0.1.0 parser, five of the six lines the new timing tests read took
  3.4 to 8.1 s each (the limit is 1 s).

## [0.1.0] - 2026-12-25

First release.

### Added

- Infinite sheet with pan and zoom (2% to 800%), rulers, a dot grid, a title block and a minimap.
- Node types: box (15 shapes), markdown note, code block (18 languages and plain text, Prism tokens), frame, text,
  image, sequence lifeline; a registry for custom node types and an example plugin (service status fed
  by a local JSON file, with fixture data marked as such).
- Connectors: straight, orthogonal (routed around nodes) and curved (bending around obstacles), with
  labels, line styles and markers.
- Selection, move, resize, duplicate, align, distribute, z-order, groups, frames that carry their
  contents, layers with lock, hide, reorder and move-selection-to-layer.
- Undo and redo of every change, with typing and nudges merged into one step.
- Autosave to IndexedDB with a "previous drawing" record; save and open versioned `.rcanvas.json`
  files with validation, repair warnings and refusal of newer versions.
- Mermaid import with its own parser: flowcharts (all directions, shapes, link styles and labels,
  subgraphs, subgraph directions) and sequence diagrams (participants, actors, messages, notes, blocks),
  laid out with dagre; errors with line and column.
- Export to SVG (escaped text, optional embedded fonts), PNG at a chosen scale (with size limits) and
  JSON, of the drawing or the selection, with or without the title block.
- Renderer: layered canvases, rbush culling, level of detail, pan by shifting the previous image, dirty
  regions, a connector routing budget per frame, and a WebGL2 overview below 20% zoom.
- Keyboard navigation of nodes (Tab, Alt+arrows), live-region announcements, a shortcut list.
- Strict Content Security Policy in the build (`connect-src 'none'`) and a single-file build that runs
  from disk.
- Tests: 123 unit tests, 20 end-to-end tests in the installed Chrome, a scripted renderer benchmark and
  app metrics.
