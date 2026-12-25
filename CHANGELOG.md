# Changelog

All notable changes to Ronin Canvas. The format follows Keep a Changelog; versions follow Semantic
Versioning.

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
- Tests: 123 unit tests, 16 end-to-end tests in the installed Chrome, a scripted renderer benchmark and
  app metrics.
