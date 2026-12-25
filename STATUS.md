# Ronin Canvas — status

Updated 2026-12-25. Status: **incomplete** (work started today).

## Plan

1. Research competitors and open-source implementations (`../../research/ronin-canvas.md`).
2. `ARCHITECTURE.md`: modules, data flow, decisions.
3. Document model: entities, transactions, undo/redo with grouped edits, layers, groups, frames.
4. Renderer: Canvas 2D with rbush culling, level of detail, layered canvases and dirty-region redraw;
   a WebGL2 renderer measured against it at 10,000 nodes and 20,000 connectors.
5. Interaction: select, move, resize, create, connect, edit text, pan and zoom, keyboard navigation.
6. Connectors: straight, orthogonal and curved, routed around nodes.
7. Markdown notes and code blocks drawn on the canvas (no HTML path).
8. Minimap, layers panel, inspector, title block.
9. Persistence: IndexedDB autosave, versioned JSON files with validation.
10. Mermaid flowchart import (own parser, dagre layout); sequence diagrams if time allows.
11. Exports: SVG, PNG at any scale (within the browser's canvas limit), JSON.
12. Custom node registry and an example plugin node.
13. Tests: unit, end to end (playwright-core + system Chrome), performance benchmark.
14. Screenshots, documentation, open-source package, release zip.

## Next steps

- Research, then scaffold the Vite + TypeScript project.
