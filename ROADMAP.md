# Roadmap

What could come next, roughly in order of value. Nothing here is promised or scheduled; it is what the
current limitations point to (see the README's "Known limitations").

## Next

- **Outline view** for screen readers and keyboard users: a tree of frames, nodes and connectors that
  can be navigated and edited, mirroring the canvas.
- **Faster mid-zoom frames.** Between 20% and about 40% zoom a full redraw takes up to about 20 ms (p95),
  mostly Canvas 2D rasterisation. Drawing simple boxes and connectors there with the WebGL2 painter too
  would remove most of it.
- **Connectors from the keyboard**: choose a target node and side without a pointer.
- **Copy as Mermaid**: export flowcharts back to Mermaid text.

## Later

- Mermaid class and state diagrams.
- Incremental autosave (only changed records) for drawings far beyond 10,000 nodes.
- High-contrast (`forced-colors`) theme for the canvas.
- A packaged desktop build (the single-file HTML already runs offline from disk).
- Plugins loaded at runtime from a signed, reviewed bundle, if a safe boundary can be designed; today
  plugins are compiled in on purpose (see SECURITY.md).

## Not planned

- Accounts, cloud sync, telemetry or any network feature in the core app.
- Rendering HTML from documents.
