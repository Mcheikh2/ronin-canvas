# Ronin Canvas — status

Updated 2026-12-26. Version 0.1.2. Status: **usable**, in Google Chrome on Windows (the only browser
and system it was tested on).

Reviewed 2026-12-25 by an independent verify agent (wave 2): **verified with issues**. The 0.1.0 build,
tests and measurements were reproduced from a fresh clone; five defects found in the review were fixed
in 0.1.1, each with a test that fails on 0.1.0; one medium and five low issues remained.

Wave 3 (2026-12-26, 0.1.2): the medium issue is fixed (the Mermaid drawer checks charts in a Web Worker;
the page's longest task while pasting, typing and inserting 3,000 nodes fell from 7 to 12 seconds to at
most 53 ms), and so are four of the five low issues; the fifth (global arrows and Delete) is kept by decision.
Two defects found on the way were fixed too: the test harness took Vite's "port in use" error for a
started server, and a test run whose name pattern matched no test never ended (the builder's note, not
tried in wave 2). Each fix has a test that fails on 0.1.1 and passes on 0.1.2. Details, commands and results in `VERIFICATION.md`,
"Wave 3 improvements".

Verified 2026-12-26 by an independent verify agent (wave 3): **verified with issues**. Each fix's test
fails on 0.1.1 and passes on 0.1.2. The worker change was measured again with the builder's probe and
with the verifier's own: on 0.1.2 no main-thread task was over 54 ms, against 7 to 12 s on 0.1.1. The
release matches commit b79b825 byte for byte. One new low defect: after an edit stops an Insert, the
drawer's status line says "Laying out the diagram to insert it…" until the new check ends. One test,
racy since 0.1.1, was fixed in the test only. Details in `VERIFICATION.md`, "Wave 3 verification".

Everything the brief asks for is built and exercised by a test, a script or a capture: diagrams with
nodes, frames, groups and layers; connectors routed around nodes; markdown notes, code blocks and images
drawn by the app's own renderer; pan, zoom and an overview; undo and redo; IndexedDB autosave and
versioned JSON files; Mermaid import (flowcharts and sequence diagrams); SVG, PNG and JSON export; a
custom node registry with an example plugin; and a renderer measured at 1,016, 10,100 and 50,529 nodes.

## Works (exercised)

| Feature | Exercised by |
| --- | --- |
| Boxes (15 shapes), notes, code blocks, text, lifelines and frames placed by hand; labels edited in place | e2e "drawing through the UI", "tools" |
| Frames carry their contents; nested frames; reparenting; locked layers refuse edits | unit `commands.test.ts`; e2e "tools" (a box placed in a drawn frame moves with it) |
| Connectors: drag from a port or C for two nodes; straight, orthogonal (A*, around nodes) and curved (around nodes); labels, line styles, five end markers, reverse | unit `routing.test.ts`; e2e "drawing through the UI", "inspector" |
| Groups (Ctrl+G), align, distribute, order; a frame and nodes inside it aligned together give the same result in any selection order (fixed in 0.1.1) | unit `commands.test.ts`; e2e (group, Align Top) |
| Layers: add, rename, hide, lock, reorder, move items; a locked layer ignores clicks | unit; e2e "layers"; screenshot 05 |
| Undo and redo, one step per change (typing, nudges and one field's quick changes merge) | unit `store.test.ts`; e2e "drawing through the UI", "resize, pan and zoom", "inspector", "tools" |
| Resize with handles; wheel pan; Ctrl+wheel zoom about the pointer; 0, +, - keys | e2e "resize, pan and zoom" |
| Overview (minimap): shows the view, click and drag move it | e2e "overview and two tabs"; screenshots 01, 03 |
| Markdown notes, sanitised by construction (HTML shown as text, unsafe links dropped, images never loaded) | unit `text.test.ts`; e2e "never fetches ..."; screenshot 02 |
| Code blocks highlighted by Prism (18 languages), line numbers | unit; screenshot 02 |
| Images: PNG, JPEG, GIF or WebP picked, pasted or dropped; drawn, embedded in the file and the SVG; broken files refused | e2e "places a picked PNG ...", "copies and pastes ..." (PNGs only) |
| Autosave to IndexedDB, reload, Previous drawing, save and open `.rcanvas.json`, damaged files refused; Previous refuses an unreadable stored drawing and changes nothing; an autosave written by a newer version is kept and the tab stops autosaving (both fixed in 0.1.1); an unreadable autosave is copied to a `damaged` record before anything is saved over it (fixed in 0.1.2) | e2e "persistence"; unit `schema.test.ts` (random damage, `NewerVersionError`); screenshot wave3-damaged-autosave-kept |
| Two tabs: the second does not autosave and says so; once the first is closed, the second autosaves after a reload | e2e "a second tab ..." |
| Clipboard copy and paste (validated like files); text copied elsewhere later wins over the page's own copy | e2e "copies and pastes through clipboard events ..." |
| Dropped files: drawing files, Mermaid files, images | e2e (same test) |
| Mermaid import: flowcharts (TD, TB, LR, RL, BT; shapes; link styles; labels; subgraphs) and sequence diagrams; dagre layout; errors with line and column; each line read in linear time (fixed in 0.1.1) | unit `mermaid.test.ts` (with timing tests); e2e "Mermaid import"; screenshots 04, 07 |
| The Mermaid drawer checks in a Web Worker (0.1.2): no main-thread task of 200 ms or more while 1,500 nodes are checked and inserted (e2e), none over 53 ms with 3,000 (probe); a newer source stops an older check; Insert reuses the check; the worker's layout equals the page's; a chart too deep for the worker's stack is laid out on the page; the single file runs the worker under its CSP | unit `mermaid-jobs.test.ts`; e2e "checks a large chart in the worker ...", "lays out in the worker exactly as on the main thread ...", "hands a chart ... back to the page", "opens from disk ..."; `tests/perf/mermaid-drawer.mjs`; screenshot wave3-mermaid-checking-in-worker |
| Export: SVG (fonts embedded or not, title block or not, background or transparent, selection only), PNG at a chosen scale with size limits, JSON; a failure of the browser's is reported and the dialog stays open (0.1.2); JSON of a 29,850-node selection in well under a second (0.1.2) | e2e "export", "export options"; screenshots 06, wave3-export-failed |
| Custom node registry and the example plugin `example.service-status` (fixture data, labelled as such) | unit `plugin.test.ts`; e2e "feeds the service-status node ..."; screenshot 08 |
| Large drawings: rbush culling, level of detail, pan by shifting, dirty regions, WebGL2 overview | `npm run bench` (docs/PERFORMANCE.md); screenshots 03, 03b |
| Accessibility: named controls, keyboard navigation of nodes, Enter and Space press a focused button (fixed in 0.1.1), focus ring, contrast | e2e "accessibility", "edits a label in place ...", "presses a focused button with Enter ..."; unit `contrast.test.ts`; screenshots 09, review-enter-on-export-button |
| No network: CSP `connect-src 'none'`; nothing in notes, labels or imports is fetched; a worker started from a `blob:` URL cannot fetch either | e2e canary server on 127.0.0.1:47249 |
| Single-file build runs from disk with its CSP | e2e "single-file build" |

## Written but not exercised

- The operating system's clipboard and drag and drop from a file manager: the tests send the browser's
  clipboard and drop events with the data directly. Cut was run once in the review with the browser's
  `cut` event (copied and deleted as one undo step), never with Ctrl+X and the system clipboard.
- Touch input and a real trackpad pinch (Chrome turns a pinch into Ctrl+wheel, which is tested).
- Browsers other than Chrome 159 (Edge, Firefox, Safari) and systems other than Windows 11.
- Device pixel ratios above 1 (high-DPI screens): every test, capture and benchmark ran at 1.
- Screen readers: only Chrome's accessibility tree was checked.
- The GitHub Actions workflow (`.github/workflows/ci.yml`) has never run.
- Images whose header declares a very large size: `createImageBitmap` decodes them in full; what Chrome
  does with one was not tried.
- The Mermaid jobs' fallbacks to the page (no worker support, a worker that cannot start or fails, no
  `OffscreenCanvas` or fonts in the worker) are unit-tested with a fake worker; no browser without worker
  support was tried.

## Known limitations

- Between 20% and about 40% zoom a full redraw can take about 20 ms (p95) on the test machine.
- The drawing is a canvas: screen readers get node descriptions and announcements, not an outline.
- Ports cannot be chosen from the keyboard (C connects two selected nodes).
- Mermaid: flowcharts and sequence diagrams only; styling, click and activation statements are skipped
  with a warning. Large charts whose subgraphs are crossed by links may be laid out flat, with frames
  that overlap other boxes (the import says so).
- Autosave keeps one drawing and the previous one per browser profile.
- PNG export is limited by the browser to 16,384 pixels a side and 268 million pixels.
- A Mermaid check of a large chart takes seconds (in the worker since 0.1.2, so the page responds), and a
  chart deeper than a worker's stack (a plain chain of about 1,000 nodes or more) is laid out on the
  page, which does not respond while it works (`docs/MERMAID.md`).
- The page carries the worker's code: 219,889 bytes more script (804,623 instead of 584,734), 7 ms more
  start-up at the median of 15 loads.
- The arrows and Delete act on the selection while a toolbar or panel button has the focus; only Enter
  and Space are left to the button (kept by decision, `docs/DECISIONS.md` D20).
- After an edit of the Mermaid source stops an Insert, the drawer's status line keeps saying "Laying out
  the diagram to insert it…" until the check of the new source ends; the notice says correctly that
  nothing was inserted (found in the wave-3 verification, not fixed).

## Verification run on 2026-12-26 (wave 3, 0.1.2)

- Fresh clone of b79b825: `npm ci` (31 packages, 5.8 s), `npm run test:all`: build ok, 141 unit and 34
  end-to-end tests passed, 0 failed.
- The new tests on a clone of def014b (0.1.1): every one failed as `VERIFICATION.md` says.
- `node tests/perf/mermaid-drawer.mjs` on both builds (3 + 3 runs, then 1 + 1), a heartbeat probe of
  the verifier's own, and `node tests/perf/startup.mjs --runs 15`: raw results
  `tests/perf/results/*verify*`.
- The release: checksums, the source archive against `git archive` of b79b825, a rebuild compared byte
  for byte, the single file from disk and the site from 127.0.0.1:47243.
- Four journeys through the UI of the released site; one capture, `review-w3-insert-stopped.png`.
- After the test fix, `npm run test:all` again (`tests/last-run.txt`).

## Run on 2026-12-26 (wave 3, 0.1.2)

- `npm run test:all`: build ok, 141 unit tests passed, 34 end-to-end tests passed, 0 failed
  (`tests/last-run.txt`).
- `node tests/perf/mermaid-drawer.mjs` on the 0.1.1 and 0.1.2 builds (3 runs each) and
  `node tests/perf/startup.mjs --runs 15` on both: numbers and method in `docs/PERFORMANCE.md`.
- The new test of each fix, run against 0.1.1 from a fresh clone of def014b, failed (`VERIFICATION.md`).
- `node scripts/screenshots.mjs 04 wave3`: screenshot 04 and three new captures, checked by eye.
- Release: `builds/ronin-canvas/` rebuilt from the final commit as 0.1.2; its `BUILD.txt` names the
  commit, the commands and the checksums.

## Run on 2026-12-25

In the review (0.1.1, see `VERIFICATION.md`):

- `npm run test:all`: build ok, 127 unit tests passed, 23 end-to-end tests passed, 0 failed
  (`tests/last-run.txt`).
- Newcomer check: a fresh `git clone` of commit 4fd2fe8, `npm ci` (31 packages, 3.1 s) and
  `npm run test:all` (22.0 s, all passed); the clone's build was byte-identical to the working tree's.
  `npm run dev` from the clone served the app on 127.0.0.1:47240 and placed a box.
- `npm run build && node scripts/screenshots.mjs review`: two review captures, checked by eye.
- Release: `builds/ronin-canvas/` rebuilt from the final commit; its `BUILD.txt` names the commit, the
  commands and the checksums.

By the builder (0.1.0):

- `npm run test:all`: build ok, 123 unit tests passed, 20 end-to-end tests passed, 0 failed (its log
  in `tests/last-run.txt` has since been replaced by the review's run).
- `npm run bench` and `node tests/perf/app-metrics.mjs`: numbers and method in `docs/PERFORMANCE.md`.
- `node scripts/licenses.mjs --check`: 77 packages in the lock file, none GPL, AGPL, LGPL or SSPL.
- `npm run build && node scripts/screenshots.mjs`: 10 PNGs and one SVG, each opened and checked.
- Newcomer check: a fresh `git clone` of commit fcdc55e into a git-ignored scratch folder, then
  `npm ci` (31 packages installed, 3.0 s) and `npm run test:all` (build ok, 123 unit and 20 end-to-end
  tests passed, 20.9 s). The clone's `dist/` and `dist-single/ronin-canvas.html` were byte-identical to
  the working tree's build of the same commit. The scratch clone was deleted afterwards.

## Next steps

See `ROADMAP.md`: an outline view for screen readers, WebGL2 drawing for mid-zoom frames, connectors
from the keyboard, copy as Mermaid.
