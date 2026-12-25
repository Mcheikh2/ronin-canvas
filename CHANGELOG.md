# Changelog

All notable changes to Ronin Canvas. The format follows Keep a Changelog; versions follow Semantic
Versioning.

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
