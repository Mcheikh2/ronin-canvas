# Security

Ronin Canvas is a static web app that runs entirely in the browser. It has no server of its own, no
accounts, no telemetry and no network features. This page states its boundaries, how each one is
enforced, and which test exercises it.

## Reporting a problem

Open an issue on the project's tracker. If the details should not be public, open an issue asking the
maintainers for a private channel, without the details. Please include the browser, the build (dev,
`site/` folder or the single `ronin-canvas.html`) and, if you can, a file that shows the problem.

## What the app can reach

| Reach | When | Enforced by |
| --- | --- | --- |
| Its own files (scripts, styles, fonts) from the same origin | on load | the build; CSP `script-src 'self'`, `style-src 'self'`, `font-src 'self' data:` |
| IndexedDB of its own origin | autosave, 800 ms after a change and on page hide | the browser's same-origin storage |
| A file you pick | Open, Insert image, Load .mmd, a plugin's "Load status JSON..." | the browser's file picker; nothing is read without your choice |
| A file it gives you | Save, Export (SVG, PNG, JSON) | the browser's download; nothing is written elsewhere |
| The clipboard | on your copy, cut and paste | the browser's clipboard events |

## What it refuses

| Refused | How | Tested by |
| --- | --- | --- |
| Any network request from the page: `fetch`, XHR, WebSocket, EventSource, beacons | CSP `connect-src 'none'` and `default-src 'none'` | e2e "never fetches what notes, labels or imports point at": a canary server on 127.0.0.1:47249 records zero requests after a note with a remote image, a link, raw `<img>` and `<iframe>`, a Mermaid import with an image and a link in labels, and an SVG export; every e2e test also fails on any request that leaves the app's own server |
| Remote images | CSP `img-src 'self' data: blob:`; markdown images show their alt text only and are never loaded | the same canary test; unit test "never loads images: only their alt text is shown" |
| HTML from documents | markdown is laid out from marked's tokens and drawn on the canvas; raw HTML is shown as text; Mermaid labels are decoded to plain text | unit tests "shows raw HTML as literal text and never as markup", "decodes labels without ever producing HTML" |
| Script in links | link targets other than `http:`, `https:` and `mailto:` are dropped; links are drawn, never opened by the app | unit test "drops javascript:, data: and relative link targets but keeps the text" |
| Script in SVG exports | all text goes through one escaping function; the exporter writes no `<script>`, `<foreignObject>` or `on*` attributes; embedded images are written as `data:` URIs | e2e "exports a well-formed SVG ...": the exported file of a drawing with `<script>alert(1)</script>` in a label is parsed; it has no `<script>`, `<image>`, `<foreignObject>` or `on*` attribute and keeps the label as text; e2e "places a picked PNG as an image node ...": an image in the drawing is exported as a `data:image/png;base64` URI |
| Code in documents | a drawing names node types and carries data; code exists only in the build (built-in types and compiled-in plugins). An unknown type opens as a placeholder | unit tests in `schema.test.ts` and `plugin.test.ts` |
| Damaged or hostile files | every field is validated with limits (200 MB file, 250,000 nodes, 500,000 connectors, 200,000 characters of text per node, 20 MB per image); newer format versions are refused; dangling references are repaired with warnings; a failed open leaves the open drawing untouched | unit test "survives random damage: every mutation either loads consistently or fails with DocumentError"; e2e "refuses damaged files and keeps the open drawing" (not JSON, wrong format, version 99, oversized text) |
| Pasted data from other pages | clipboard content in Ronin Canvas's format goes through the same validator as files; a refused paste changes nothing | e2e "copies and pastes through clipboard events, refuses damaged data ...": a node whose `x` is a word and a payload that is not JSON are both refused with a message and the drawing keeps its nodes |
| Oversized exports | PNG scale between 0.01 and 64 and at most 16,384 pixels a side and 268 million pixels | e2e export test: scale 64 and scale 0 are refused with a message, scale 2 exports at the size the dialog announced |
| Frames, plugins in the page, forms | CSP `frame-src`, `child-src`, `object-src` and `form-action 'none'`, `base-uri 'none'` | the CSP is read back from the built page in the single-file e2e test; violations would show as console errors, which fail every e2e test |
| Workers other than the app's own | CSP `worker-src blob:` (since 0.1.2; it was `'none'`). The one worker is the Mermaid check, started from a `blob:` URL the page makes from its own bundled code (`src/workers/mermaid.worker.ts`, inlined at build time); no worker script is fetched, and a `blob:` worker inherits the page's policy, so `connect-src 'none'` holds inside it. `script-src` still allows no `blob:` scripts in the page | e2e "opens from disk (file://) with its CSP and draws" (reads `worker-src blob:;` back from the single file and imports a chart there through the worker) and "serves the site build with the same policy for workers"; the canary test "never fetches what notes, labels or imports point at" imports through the worker |
| Inline script | the built `index.html` has none; the single-file build allows exactly its own inline script and style by SHA-256 hash | e2e "opens from disk (file://) with its CSP and draws" |

## Precise limits of these claims

- **CSP does not cover WebRTC.** `connect-src` does not stop `RTCPeerConnection`. Ronin Canvas never
  creates one (there is no WebRTC code in `src/`), but the CSP alone would not prevent a compiled-in
  plugin from doing so. Review plugins as you review any dependency.
- **Navigation is not blocked by CSP.** The app never navigates away or opens windows; links in notes
  are drawn but not opened.
- **The CSP is a `<meta>` tag.** It protects the page as built. A server that serves the files may add
  stricter headers; a server that rewrites the HTML can remove it.
- **The dev server (`npm run dev`) runs without the CSP** (Vite needs inline scripts for hot reload). Use
  the production build or the single file for anything that matters.
- **Plugins are trusted code.** The `PluginHost` interface gives a plugin a file picker, a data update
  and a notice; it is a convention, not a sandbox. A plugin is part of the build.
- **Autosave is not encrypted.** IndexedDB holds the drawing in plain JSON in the browser profile, like
  any site data.
- **Embedded images are kept as data in the drawing** (PNG, JPEG, GIF, WebP; decoded by the browser
  with `createImageBitmap`). Image decoding bugs in the browser are outside this project's control.

## Threat model

Assets: the drawings you make (their text and images) and the machine you open them on.

Trusted: the build you run (its code, its compiled-in plugins), your browser.

Untrusted: every drawing file, every Mermaid source, every clipboard payload, every image and every JSON
file a plugin reads. They may come from anyone.

Threats considered, and the answer:

1. *A drawing that runs code when opened* (script in markdown, SVG, labels, type definitions): documents
   are data only; text is never interpreted as HTML; types come from the build.
2. *A drawing that leaks itself or your network* (tracking pixels, link prefetch, CSS loads):
   `connect-src 'none'`, `img-src 'self' data: blob:`, markdown images never fetched; tested with a
   canary server.
3. *A drawing that crashes or freezes the app* (huge numbers, deep nesting, giant words, cycles of
   frames): limits on every field, linear-time repair of frame cycles, measured text layout for a
   10,000-character word (unit tests); a failed open keeps the current drawing. A Mermaid source is
   read in time linear in the length of each line: before 0.1.1 one line of 190,000 spaces or dots
   took 20 to 38 s (found and fixed in the review, wave 2; unit tests time each such line at 90,000
   characters). A valid but large flowchart still takes seconds to lay out; since 0.1.2 that happens
   in a Web Worker, so the page keeps responding (e2e "checks a large chart in the worker without
   blocking the page ..."), except for a chart deeper than a worker's stack, which the page lays out
   itself as before (see `docs/MERMAID.md`).
4. *An exported SVG that carries script into another tool*: escaped text and a fixed set of elements,
   checked by parsing the export in the e2e test.
5. *Losing work*: autosave plus a `previous` record kept whenever New, Open or an example replaces the
   drawing; a Web Lock keeps two tabs from overwriting each other's autosave (e2e "a second tab does not
   autosave over the first ...": the second tab says so, its edit is not written, and it autosaves again
   once the first tab is closed and it is reloaded). Previous reads the stored drawing before it swaps
   the two records, so a damaged one is never made current; an autosave written by a newer format
   version is kept, and the tab stops autosaving and says so (e2e "Previous leaves both autosaves as
   they are ..." and "keeps an autosave written by a newer version ...", added in the review, wave 2).
   Since 0.1.2 an autosave that cannot be read is copied to a `damaged` record before anything is
   autosaved over it (e2e "keeps a damaged autosave aside ..."); only the latest such record is kept.

Out of scope: a malicious browser extension, a compromised build or dependency, physical access to
the machine.
