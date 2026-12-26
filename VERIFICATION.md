# Verification: Ronin Canvas (S10)

Independent review, wave 2, by the verify agent. Date: 2026-12-25.

**Verdict: verified with issues.** The build, the 143 tests and the performance claims of 0.1.0 were
reproduced from a fresh clone, and every screenshot is a real capture that matches its caption. The
review found five defects (keyboard, two ways to lose a stored drawing, Mermaid lines that took 20 to
38 s to read, and align with frames) and fixed them in 0.1.1, each with a test that fails on 0.1.0.
One medium and five low issues remain (listed at the end).

Wave 3 (2026-12-26, 0.1.2) fixed the medium issue and four of the five low ones; the fifth is kept by
decision. See "Wave 3 improvements", the last section of this file.

## Environment

Windows 11 Pro 10.0.26300, AMD Ryzen 9 7900X (24 logical cores), Git Bash, Node v24.21.0, npm 11.6.2,
git 2.46.2.windows.1, Google Chrome 159.0.8154.113 (headless, driven by playwright-core 1.66.1 from the
project's own lock file; ANGLE D3D11 on an NVIDIA RTX 5070 Ti). Vite 8.4.6 and TypeScript 7.1.2 from
the lock file. `source tools/env.sh` set `CHROME_PATH`; `bash tools/mem-guard.sh 3` answered "go"
(18 to 23 GB available) before every build, test run and browser session. Ports used: 47240 (dev
server), 47241 (`vite preview` started by the test harness), 47242 (the reviewer's own preview), 47249
(the harness's canary server), all on 127.0.0.1.

## What was read

README.md, ronin.project.json, STATUS.md, ARCHITECTURE.md, docs/screenshots/README.md, SECURITY.md,
docs/ACCESSIBILITY.md, docs/PERFORMANCE.md, docs/DECISIONS.md, docs/MERMAID.md, CHANGELOG.md,
CONTRIBUTING.md, CODE_OF_CONDUCT.md, THIRD_PARTY_NOTICES.md, the .github templates and workflow, the git
log, and the source: `src/core` (store, commands, schema, registry, routing, Mermaid parsers), `src/ui`
(app, chrome, panels, text editor, interaction), `src/persist/autosave.ts`, `src/export`, `src/render`
(scene, svg), the example plugin, the test harness, the e2e and unit tests, the benchmark scripts and
the build scripts.

## Commands run and their results

### 1. Newcomer check of the builder's final commit (0.1.0, f447c11)

| Command (from the project folder) | Result |
| --- | --- |
| `git clone . .scratch/review-clone` | commit f447c11 |
| `npm ci` (in the clone) | added 31 packages in 3 s; `node_modules` 104 MB |
| `npm run test:all` (in the clone) | build ok (1.9 s); unit 123 passed, 0 failed; end-to-end 20 passed, 0 failed (15.0 s); 18.7 s in all. The builder's 143 tests reproduced. |
| `sha256sum -c SHA256SUMS.txt` in `builds/ronin-canvas/` (the 0.1.0 release) | every file OK |
| `sha256sum` of the clone's `dist-single/ronin-canvas.html` | 8df3a2d7..., the same as the released file |
| `diff -r` of the clone's `dist/` and the release's `site/` | only `bench.html` and `assets/bench-BoekKWRq.js` differ, removed on purpose as BUILD.txt says |
| `git archive --format=tar.gz --prefix=ronin-canvas-0.1.0/ f447c11 \| sha256sum` | 4fddd69c..., the same as the released tarball |
| `node scripts/licenses.mjs --check` | "licences ok: 77 packages, none GPL, AGPL, LGPL or SSPL"; the licences in package.json match THIRD_PARTY_NOTICES.md (dagre, graphlib, marked, prismjs, rbush MIT; quickselect ISC; IBM Plex via @fontsource OFL-1.1; vite MIT; typescript and playwright-core Apache-2.0) |

### 2. Features, invalid input and error paths, in the built app

`npx vite preview --host 127.0.0.1 --port 47242` in the 0.1.0 clone, then two playwright-core scripts
in the installed Chrome (kept in the git-ignored scratch folder, deleted at the end; what they did is
below).

Keyboard and clipboard:

- Enter on the focused `?` button did not open the shortcut list (Space did). **Defect, fixed.**
- With a node selected, Enter on the focused Export button opened that node's text editor instead of
  the export dialog. **Defect, fixed.**
- ArrowRight on a focused toolbar button moved the selected node by 10; Delete with the focus on "Add a
  layer" deleted the selected node. Kept: these are the documented global shortcuts (open issue, low).
- Cut, sent as the browser's `cut` event: the node was copied as `application/x-ronin-canvas` and
  `text/plain` and deleted as one undo step ("Delete 1 item"); paste brought it back; two undos went
  back cleanly. No console errors. (Ctrl+X with the system clipboard was not tried.)

Files, autosave and Mermaid:

- Autosave, reload: the same nodes came back. Ctrl+S downloaded `ronin-swarm-architecture.rcanvas.json`
  (11,108 bytes).
- Refused with the open drawing kept, each with a message: the Swarm file cut in half, a newer
  version, a node whose `w` is the word "wide", an `x` of `1e400` (infinite once parsed), an empty
  file, binary garbage starting with a ZIP header, a file without layers. A connector to a missing
  node was repaired with a warning; a self-loop opened; a `__proto__` key was ignored (no prototype
  pollution); a node at x 9,999,999 and y -9,999,999, a million units wide, opened and fitted at 2%
  zoom.
- The notice for a newer file read "Nothing was changed.. The open drawing was not changed." **Fixed.**
- Previous with a damaged `previous` record: the app swapped the records before reading them, so
  IndexedDB held `current` = `{broken` and `previous` = the good drawing; the next New or Open would
  have archived the broken record over the good one. **Defect, fixed.**
- From reading `App.start()`: an autosave written by a newer format version was treated as damaged, and
  the first edit was autosaved over it. Confirmed by the new end-to-end test on 0.1.0 (below).
  **Defect, fixed.**
- Mermaid: errors carry line and column; `pie` is refused with a message; labels containing HTML
  import as plain text (31 nodes). No console errors in either script.

### 3. Measurements, rerun and compared

`node tests/perf/bench.mjs` in the 0.1.0 clone. The first run failed with only "vite preview exited
with 1": Vite 8 refuses a second `vite preview` of the same folder, and the reviewer's own preview on
47242 was still running. After stopping it, the run completed:

| Scenario (1,016 / 10,100 / 50,529 nodes) | Claimed | Rerun |
| --- | --- | --- |
| Pan at 100%, median (p95) | 1.2 ms each (1.7, 1.8, 1.7) | 1.0, 1.1, 0.9 ms (1.6, 1.6, 1.5) |
| Zoom, median; p95 | 4.2, 2.1, 1.4; 19.1, 23.1, 22.7 ms | 2.9, 1.6, 1.3; 15.3, 22.3, 20.1 ms |
| Pan with everything in view (WebGL2) | 0.4, 0.6, 0.4 ms | 0.3, 0.4, 0.3 ms |
| Move one node per frame | 1.4, 1.6, 1.8 ms | 1.4, 1.4, 1.6 ms |
| Raw geometry, Canvas 2D against WebGL2 | 25.5 against 0.3 ms | 23.7 against 0.3 ms |
| Scene index build | 5-7, 27-35, 146-210 ms | 4-5, 25-27, 113-127 ms |
| Heap without forced GC | 7-15, 19-35, 64-99 MB | up to 106.5 MB at 50,529 nodes (above the claimed range; manifest corrected) |

`node tests/perf/app-metrics.mjs` in the clone: ready 122.1, 137.7, 130.2 ms and first frame 172.8,
209.6, 247.0 ms (empty, Swarm, 10,100 nodes; claimed 102.8/148.6, 131.6/197.9, 121.4/242.4); heap after
garbage collection 3.1, 5.3, 12.9 MB (identical to the claim); autosave of the 10,100-node drawing
47.0 ms (claimed 43.5), reopening 144.2 ms (119.5), SVG export 771.8 ms (742.6); Mermaid 21.9, 7.2,
185.4 ms (21.0, 6.8, 172.0). Within the run-to-run spread the builder reports; the claims hold.

Mermaid at size (new, not claimed by the builder). In Node, on the 0.1.0 parser, one line of
`participant A<spaces>B` took 3.3 ms with 2,000 spaces, 36.7 ms with 8,000 and 558.6 ms with 32,000;
with 190,000 spaces `participant` took 30.2 s, `create participant` 30.7 s and `Note over<spaces>x`
without a colon 38.1 s; a dotted link label of 190,000 dots took 20.6 s (15.3 s when closed). After the
fix: 2.4, 1.6, 0.3 ms and 2.9 ms (35 ms closed). In Chrome, `app.parseMermaid(source)`, the call the
drawer makes after every pause in typing, took 63 ms for 300 generated nodes and links, 159 ms for
1,000, 543 ms for 2,999, 663 ms for 1,000 nodes in 10 subgraphs and 4,740 ms for 2,999 nodes in 10
subgraphs (open issue, medium; now in docs/MERMAID.md).

### 4. Fixes, and proof that the new tests catch the defects

| Command | Result |
| --- | --- |
| `npm run typecheck` | no errors |
| the new e2e test file run against the 0.1.0 build (in the 0.1.0 clone) | 20 passed, 3 failed: Enter on `?` timed out waiting for the shortcut list; `current` became `{broken`; the version 2 record was replaced by the edited drawing |
| `tests/unit/commands.test.ts` with the new align test, on 0.1.0 | 20 passed, 1 failed (the inner box at x -180 instead of 20) |
| the new Mermaid timing lines on the 0.1.0 parser | 7.5, 7.0, 8.1 s for three of the four sequence lines (the fourth, with "as", 1 ms); 3.9 and 3.4 s for the two flowchart lines; the tests allow 1 s |
| differential run of the 0.1.0 and fixed parsers | identical graphs and error messages for 60,000 random sequence statements, 60,000 random flowchart link statements and 80,000 structured link statements with labels made of `-`, `.`, `=`, `>`, `o`, `x`, quotes and spaces |
| `npm run test:all` on the final source | build ok; 127 unit tests passed, 0 failed; 23 end-to-end tests passed, 0 failed (`tests/last-run.txt`) |

### 5. Newcomer check of the fixed source (0.1.1, commit 4fd2fe8)

This commit holds all code of 0.1.1; the commit after it only changes documentation (this file,
ronin.project.json, STATUS.md and the review rerun in docs/PERFORMANCE.md).

| Command | Result |
| --- | --- |
| `git clone . .scratch/clone-c` | commit 4fd2fe8 |
| `npm ci --no-audit --no-fund` | added 31 packages in 3.1 s; `node_modules` 104 MB |
| `npm run test:all` | 22.0 s: build ok (1.8 s); unit 127 passed, 0 failed (1.1 s); end-to-end 23 passed, 0 failed (18.5 s) |
| `diff -r` of the clone's `dist/`, `cmp` of `dist-single/ronin-canvas.html` against the working tree's build | identical; single file sha256 3072e6d1... |
| `npm run dev` in the clone, opened in Chrome | "Local: http://127.0.0.1:47240/"; ready in 352 ms, version 0.1.1; B and a click placed one box; no console errors and no request to another host. The first attempt ran without `CHROME_PATH` in that shell, failed, and left the dev server running; the reviewer stopped that process tree by its PID (`taskkill /PID <pid> /T /F`) and the second attempt stopped its own server. |
| `npm run build && npm run preview` and the single file from disk | exercised by the end-to-end suite (the harness serves the build with `vite preview` on 47241; the single-file test opens `dist-single/ronin-canvas.html` over `file://`) |

### 6. Release

`builds/ronin-canvas/` was rebuilt from the final commit of this review (the one that adds this file)
in a fresh clone; the 0.1.0 artifacts there were replaced. `builds/ronin-canvas/BUILD.txt` names the
commit, the exact commands, the test results of that clone, the checks of the opened release and the
checksums.

## Screenshots checked

Every PNG was opened and looked at. All are real captures of the app in Chrome and match their captions.

| File | Real | Note |
| --- | --- | --- |
| `01-swarm-architecture.png` | yes | Swarm example fitted; frames, cylinders, routed connectors, note, SQL block, title block, overview. At this 50% fit the box labels are about 6 px and hard to read. |
| `02-note-and-code-block.png` | yes | Markdown note (selected, red-orange) and highlighted SQL with line numbers at 125%; inspector shows the note's source. |
| `03-stress-10000-minimap.png` | yes | 10,100-node scene at 55% with the overview; some labels wrap ("svc-0433" over "0"). |
| `03b-stress-10000-overview-webgl.png` | yes | Same scene at 6%, the status line says "overview". |
| `04-mermaid-import-beside-source.png` | yes | Drawer with the module map beside the result; 3 frames, 18 boxes, 15 connectors. The "change sets" connector label overlaps a frame tab; the source box does not wrap long lines. |
| `05-layers-panel.png` | yes | Hidden, active and locked layers with counts. |
| `06-exported-svg-in-chrome.png` | yes | The exported SVG (`06-swarm-architecture-export.svg`, also opened) rendered by Chrome from disk; matches the canvas. |
| `07-sequence-diagram.png` | yes | Actor, three participants, numbered messages, a note, loop and alt/else frames. |
| `08-plugin-service-status-fixture.png` | yes | Plugin node with fixture data, labelled FIXTURE DATA on the node, in its note and in the title. |
| `09-keyboard-focus.png` | yes | A node reached with Tab, dashed focus ring. |
| `review-enter-on-export-button.png` (new) | yes | Captured by the reviewer: Enter on the focused Export button opens the export dialog while the SQL block is selected. |
| `review-newer-autosave-kept.png` (new) | yes | Captured by the reviewer: a version 2 autosave is kept; the notice says so and the status line reads "Autosave off". |

The two new captures were made with `npm run build && node scripts/screenshots.mjs review` and are
listed in `docs/screenshots/README.md` and the manifest.

## Code review

- **Architecture.** Clear layers: `core` (document model, transactions with before and after images,
  commands, validation with limits, Mermaid parsers, routing) has no DOM; `render` (scene index with
  rbush, Canvas 2D painters, WebGL2 overview, SVG and PNG export) and `ui` sit on top; `persist` is
  one small IndexedDB class. Every edit is one store transaction, which is what makes undo, autosave,
  dirty regions and the live region consistent. Tests drive the real UI in the installed Chrome.
- **Performance.** The renderer's hot paths (culling, level of detail, pan by shifting, dirty regions,
  route budget per frame) are measured by a public benchmark whose numbers reproduced. Hot spots found:
  the Mermaid drawer's live check (above), quadratic backtracking in three Mermaid statement shapes
  (fixed), and a linear parent lookup per node in the JSON export of a selection (quadratic, low).
- **Security boundaries.** The built `index.html` carries `default-src 'none'; script-src 'self';
  connect-src 'none'; ...` and the single file a hash-based policy; `src/` has no `fetch`, XHR,
  WebSocket, EventSource, beacon, `eval` or `new Function`; the one `innerHTML` writes fixed icon markup
  from a table in `src/ui/dom.ts`. Documents are validated with limits before use; the canary e2e test
  proves no request leaves the page. The Mermaid freezes were the one hole in "a drawing that freezes
  the app" (SECURITY.md threat 3), now closed for the shapes found.
- **Licences.** Apache-2.0 for the project; all shipped dependencies MIT, ISC or OFL-1.1, listed with
  their texts in THIRD_PARTY_NOTICES.md; no copyleft package in the lock file.
- **Open-source files.** LICENSE, README, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, CHANGELOG, ROADMAP,
  ARCHITECTURE, THIRD_PARTY_NOTICES, issue and pull request templates, `.gitignore`, `.gitattributes`
  and a CI workflow (never run, as the manifest says) are present.
- **Design.** The brief's drafting-table look is met: vellum sheet, dot and cross grid, ink hairlines,
  a title block, one red-orange accent for the selection, IBM Plex Sans Condensed and Plex Mono, no
  rounded bubbles or gradients. Small flaws: labels are hard to read at the 50% fit of the screenshots,
  some stress labels wrap, one connector label overlaps a frame tab in 04.

## Fixes (commits in this repository)

| Commit | Fix | Test |
| --- | --- | --- |
| 377cb82 | Mermaid import reads `participant` / `create` aliases, `Note` lines and dotted link labels in linear time (20 to 38 s became under 3 ms at 190,000 characters) | unit: alias and note splits, labels made of link characters, timing at 90,000 characters |
| e355421 | Enter and Space press a focused button; Enter on the canvas still edits the label | e2e "presses a focused button with Enter ..." |
| 6526043 | Previous parses the stored drawing before swapping; a newer-version autosave is kept (`NewerVersionError`, `Autosave.suspend()`); the doubled "Nothing was changed" notice | unit: `NewerVersionError`; e2e "Previous leaves both autosaves ..." and "keeps an autosave written by a newer version ..." |
| 950ccf2 | Align and distribute place frames before their contents and shift each node from where it is | unit "aligns and distributes a frame and nodes inside it the same way in any selection order" |
| 807d8a6, 4fd2fe8 | Version 0.1.1; CHANGELOG, SECURITY, ACCESSIBILITY, MERMAID and ARCHITECTURE notes; two review screenshots | |
| (final) | This file, the manifest (claims corrected, review recorded), STATUS.md | |

Manifest corrections: test counts (150: 127 unit and 23 end-to-end); "a second tab autosaves once the
first is closed" becomes "once the first tab is closed and the second is reloaded" (the lock is taken
only at start-up); the benchmark heap range (up to 107 MB); cut moved from "not run" to "run once with
a synthetic event"; the newcomer check now names the reviewer's clone; new known limitations (the
Mermaid drawer's cost, global arrows and Delete); two screenshots; the review block.

## Not checked

- Ctrl+X with the system clipboard, drag and drop from a file manager, touch, a real trackpad.
- Browsers other than Chrome 159, systems other than Windows 11, device pixel ratios above 1.
- Screen readers; Windows high-contrast mode.
- Images whose header declares a very large size: `createImageBitmap` decodes them in full; what
  Chrome does with one was not tried.
- The builder's note that a `--test-name-pattern` run matching no test never exits was not reproduced
  (not tried, to avoid leaving a preview server and Chrome behind). Reproduced and fixed in wave 3.
- The GitHub Actions workflow.

## Open issues

| Severity | Issue |
| --- | --- |
| medium | The Mermaid drawer runs the whole import, dagre layout included, on the main thread after every pause in typing, and Insert runs it again: 4.7 s per check for 2,999 nodes in 10 subgraphs in Chrome, during which the page does not respond. Documented in docs/MERMAID.md; not fixed (a parse-only check or a worker would be the fix). |
| low | A damaged (not newer) `current` autosave is overwritten by the first edit after the start-up notice, so the unreadable record cannot be recovered by hand. |
| low | The export dialog does not catch errors other than `ExportError` (for example a failed `canvas.toBlob`): no notice, only a console error. Not triggered in testing. |
| low | The arrows and Delete act on the canvas selection while a toolbar or panel button has the focus. Kept as the documented global shortcuts; Enter and Space were fixed. |
| low | JSON export of a selection looks up each node's parent with a linear search (quadratic in the number of selected nodes). |
| low | `tests/perf/bench.mjs` hides `vite preview`'s own output when the preview fails to start, so Vite 8's lock against a second preview of the same folder shows only "vite preview exited with 1". |

## Processes

Every server the reviewer started was stopped: the preview on 47242 (stopped before the benchmark
rerun), the dev server on 47240 (both attempts, see section 5), and the previews and canary servers the
harness, the benchmark and the screenshot script start and stop themselves. At the end nothing listened
on 47240 to 47249. The scratch folders (`.scratch/`) were deleted.

## Wave 3 improvements

Date: 2026-12-26. Version 0.1.2. By the wave-3 improvement agent (TypeScript and front-end performance
roles), working from def014b, the last commit of the review above. Same machine, Node, Chrome,
playwright-core, Vite and TypeScript as in "Environment". Every server was bound to 127.0.0.1 on a port
from 47241 to 47249 (47241 the harness's preview, 47243 the release check, 47244 the drawer probe, 47245
and 47246 the start-up probe, 47249 the canary). `TMP`, `TEMP` and `TMPDIR` pointed at the git-ignored
`.scratch/tmp` for every run. The 0.1.1 build measured below (`.scratch/before-dist`) is byte-identical
to the 0.1.1 release site in `builds/ronin-canvas/site/` (`sha256sum` of every file; the copy also holds
the benchmark page, which the release leaves out) and to a fresh build of def014b.

**Result:** the medium issue and four of the five low issues of the review are fixed, and two defects of
the test scripts found on the way. Each fix has a test that fails on 0.1.1 and passes on 0.1.2. The fifth
low issue is kept by decision. `npm run test:all` on the final source: 141 unit and 34 end-to-end tests
passed, 0 failed.

### Changes, why, and the test that fails on 0.1.1

| Change | Why | Test (result on 0.1.1) |
| --- | --- | --- |
| The Mermaid drawer checks the source in a Web Worker (`src/workers/mermaid.worker.ts`, `src/ui/mermaid-jobs.ts`, `src/core/mermaid/protocol.ts`, `src/ui/start-mermaid-worker.ts`): parsing and dagre layout leave the page. A newer source terminates the busy worker; the same source joins the running job; the last outcome is kept and Insert reuses it. The worker measures text with the bytes of the fonts the page loaded (`OffscreenCanvas`, `FontFace`), so its layout is the page's. A layout that overflows the worker's stack is handed back to the page; a worker that cannot start, cannot measure or fails sends the job to the page. The status line says "Checking the diagram…" after 150 ms. Policy `worker-src blob:` (was `'none'`) in both builds. Decisions D13 to D18. | Open medium issue: each pause in typing ran the whole import on the main thread (4.7 s for 2,999 nodes in 10 subgraphs in the review), Insert ran it again, and the page did not respond meanwhile. | e2e "checks a large chart in the worker without blocking the page; ..." (fails: "the check blocked the page: its longest main-thread task took 3002 ms"); "lays out in the worker exactly as on the main thread ..." and "hands a chart ... back to the page" (fail: `app.newMermaidJobs is not a function`); "opens from disk ..." and "serves the site build with the same policy for workers" (fail: the policy says `worker-src 'none'`); unit `mermaid-jobs.test.ts`, 13 tests of the new module with a fake worker, every fallback included (the module does not exist in 0.1.1) |
| An unreadable `current` autosave is copied to a third record, `damaged`, at start-up, before anything is read or saved; the notice says so (`Autosave.keepDamaged()`, D19). | Low issue: the first edit, or the autosave of the previous drawing opened in its place, wrote over the record. | e2e "keeps a damaged autosave aside before anything is autosaved over it" (fails: `null !== '{damaged'`) |
| `exportFile` reports every failure: "Export failed: *reason*. Nothing was saved.", and the dialog stays open. | Low issue: an error other than `ExportError` (a `toBlob` that throws) escaped as an unhandled rejection, with no notice. | e2e "reports an export that fails for a reason of the browser's and keeps the dialog open" (fails: no notice within 5 s) |
| The JSON of a selection is built by `fragmentDocument()` (`src/core/commands.ts`) with a set of the exported ids, instead of a linear search for each node's parent. | Low issue: quadratic in the number of selected nodes. | e2e "exports a selection of 29,850 nodes as JSON in linear time, keeping only the parents it exports" (fails: "the export took 2149 ms", bound 1 s); unit "a fragment as a document of its own keeps a parent only when the parent comes with it" |
| `tests/perf/bench.mjs` starts the preview through the harness's `startPreview()`. The harness now waits for Vite's line "Local: http://127.0.0.1:47241/" (colour codes removed) instead of any output that names the port. | Low issue: the benchmark hid Vite's own message when the preview failed. Found on the way: Vite's error "Port 47241 is already in use" names the port too, so the harness took it for a started server. | e2e `scripts.e2e.test.mjs` "the preview start-up refuses a port that is already taken and gives Vite's reason" (fails: "Missing expected rejection") and "the benchmark shows Vite's own message when its preview cannot start" (fails: the output has only "vite preview exited with 1") |
| The end-to-end file's hooks: `before` keeps its promise; `after` waits for it and then stops the browser, the preview and the canary; a `before` that ends after `after` stops them itself. | The builder's note, not tried in wave 2, reproduced: a `--test-name-pattern` run that matches no test was still running after 90 s. Cause, shown with a scratch test file: with such a pattern Node 24's runner runs the root `after` hook while the asynchronous `before` is still starting the servers, which then keep the process alive. | e2e `scripts.e2e.test.mjs` "a run whose name pattern matches no test still ends, and leaves no server running" (fails: still running after 60 s and killed, `taskkill /T`; now ends in 1.1 to 1.6 s with code 0, and 47241 and 47249 are free) |
| `tests/e2e/.downloads/` deleted; the end-to-end run, `scripts/screenshots.mjs` and `tests/perf/app-metrics.mjs` remove it when they end (`removeDownloads()`, D21). | Task: an uncited scratch folder. `git grep -n "\.downloads" def014b` found it only in `.gitignore` and in `tests/e2e/harness.mjs`, which creates it: no document cited it. | No test: checked by hand, the folder is absent after the final `npm run test:all` |
| Version 0.1.2 in `package.json`, `package-lock.json` and `src/main.ts`. | New version for the release (D-026). | The release check reads it from the opened app (`BUILD.txt`) |

The nested test runs in `scripts.e2e.test.mjs` remove `NODE_TEST_CONTEXT` from the child's environment;
with it, the child `node --test` ran in 162 ms without starting a browser and the test proved nothing.

### Commands run and their results

**The 0.1.1 baseline and the new tests on it**

| Command | Result |
| --- | --- |
| `git clone . .scratch/old` | commit def014b (0.1.1) |
| `npm ci --prefer-offline` (in the clone) | added 31 packages in 4 s |
| `npm run build` (in the clone) | identical to `.scratch/before-dist`: `main-LYunGcTs.js` sha256 8d57add7..., `scene-hnfIoXTi.js` b14f774f... |
| the new tests of `app.e2e.test.mjs`, copied into the clone, run there | the large-chart, worker-layout, deep-chart, single-file and site-policy tests failed as in the table |
| `scripts.e2e.test.mjs` against 0.1.1's harness, benchmark and hooks | 3 of 3 failed as in the table; after the killed run nothing listened on 47241 or 47249 |
| the damaged-autosave, export-failure and large-selection tests, with the new harness, against the 0.1.1 build | 3 of 3 failed as in the table |
| `timeout 90 node --test --test-concurrency=1 --test-name-pattern=... tests/e2e/app.e2e.test.mjs`, a pattern that matches no test, before the fix | still running when `timeout` killed it at 90 s |
| with 47241 held by a scratch script: `node tests/perf/bench.mjs --quick` | 0.1.1: only "vite preview exited with 1"; 0.1.2: "Error: Port 47241 is already in use", exit code not 0 |

**Measurements before and after** (method and full tables in `docs/PERFORMANCE.md`, "The Mermaid drawer
on a large chart (wave 3, 0.1.2)"; raw results in `tests/perf/results/`)

`node tests/perf/mermaid-drawer.mjs --runs 3 --label before --dist .scratch/before-dist` and
`node tests/perf/mermaid-drawer.mjs --runs 3 --label after`: in Chrome 159 headless through
playwright-core, paste a generated flowchart of 2,997 nodes in 10 subgraphs (120,621 characters), type
three more lines key by key, then Insert; a Long Tasks observer, a requestAnimationFrame frame-gap probe
and the Event Timing API run in the page. Medians of 3 runs (single runs in brackets where they differ):

| Phase | Longest main-thread task, 0.1.1 | 0.1.2 | Longest input delay, 0.1.1 | 0.1.2 | Wall time, 0.1.1 | 0.1.2 |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| paste | 7,086 ms (5,883 to 7,828) | 51 ms (0 to 52) | 1.3 ms | 1.4 ms | 7.4 s to the result | 9.0 s to the result |
| typing | 11,804 ms (11,638 to 14,256), 3 long tasks | no task of 50 ms or more | 11,106 ms | 5.7 ms | 27.1 s to type, 11.6 s more to the result | 6.5 s to type, 13.0 s more to the result |
| Insert | 10,820 ms (9,839 to 12,376) | no task of 50 ms or more (53 ms in 1 run of 3) | 2.1 ms | 2.0 ms | 10.9 s | 0.1 s |

In 0.1.2 each run started 5 checks, cancelled 2, completed 3, reused 1 at Insert, used 3 workers and ran
none on the page; the worker's own time for the last check was 11.0, 13.2 and 13.3 s, about as long as
0.1.1's last key to result (14.0, 11.6, 11.4 s): the check is not faster, it no longer blocks the page.
Every run inserted 3,010 nodes and 2,999 connectors with no page error. The machine was shared with
other agents' builds; the same chart measured 4.4 to 6.8 s per check earlier the same day.

| Command | Result |
| --- | --- |
| `node tests/perf/startup.mjs --runs 15 .scratch/before-dist dist` (both builds in turns, one uncounted load each first) | 0.1.1: 584,734 bytes of scripts, ready 128.2 ms (113.9 to 164.7), DOMContentLoaded 100.2 ms, heap after GC 3.13 MB; 0.1.2: 804,623 bytes, 135.5 ms (122.1 to 193.8), 105.1 ms, 3.15 MB |
| a scratch script reading the worker's heap through the DevTools protocol (`Target.attachToTarget`, `HeapProfiler.collectGarbage`, `Runtime.getHeapUsage`) | no worker before the first check; after a check of 2,997 nodes in 10 subgraphs 1.73 MB used of a 5.77 MB heap, 3 s later 1.73 MB of 2.10 MB |
| a scratch script timing `app.exportFile` of a selection of flat boxes in the page, both builds, one run each | 20,000 nodes: 3,043 ms on 0.1.1, 20 ms on 0.1.2; 50,000: 10,078 ms and 60 ms |
| `ls -l dist/assets dist-single` after the final build | `main-BbWkENTM.js` 317,133 bytes, `scene-DWQ3DznS.js` 487,490, `main-BSdoVOm_.css` 11,814, `bench-CuhLT4Hn.js` 8,035 (benchmark page only); `ronin-canvas.html` 816,232 bytes (0.1.1: 596,292) |

**The final source**

| Command | Result |
| --- | --- |
| `npm run test:all` (writes `tests/last-run.txt`) | build ok (2.1 s, type check included); unit 141 passed, 0 failed (1.5 s); end-to-end 34 passed, 0 failed (38.0 s); the selection test logged "JSON export of the selection: 37 ms" |
| `ls tests/e2e/` after it | `app.e2e.test.mjs`, `harness.mjs`, `scripts.e2e.test.mjs`: no `.downloads` |
| `netstat -ano`, filtered for 127.0.0.1:47240 to 47249 | nothing listening |
| `npm run build && node scripts/screenshots.mjs 04 wave3` | `04-mermaid-import-beside-source.png` recaptured and three new files; see below |

**Screenshots checked.** Each PNG was opened and looked at; all are real captures of the 0.1.2 build in
Chrome and match their captions in `docs/screenshots/README.md` and the manifest:

| File | Note |
| --- | --- |
| `04-mermaid-import-beside-source.png` | Recaptured: the same picture as before, the drawer's result now coming from the worker. |
| `wave3-mermaid-checking-in-worker.png` (new) | The drawer while the worker checks 2,997 nodes in 10 subgraphs: dashed status line "Checking the diagram…"; meanwhile a box was placed on the canvas and labelled "Placed during the check" (the script fails if the check had already ended). |
| `wave3-damaged-autosave-kept.png` (new) | A cut-off autosave: the previous drawing is open and the notice says the unreadable record is kept as "damaged". |
| `wave3-export-failed.png` (new) | A PNG export whose `toBlob` throws (simulated by the script, as the notice says): "Export failed: ... Nothing was saved." with the dialog still open. |

**Release.** `builds/ronin-canvas/` is rebuilt from the commit that adds this section, in a fresh clone
(`npm ci`, `npm run test:all` in the clone), as 0.1.2: the single file, the site without the benchmark
page, the source archive made by `git archive`, LICENSE, THIRD_PARTY_NOTICES.md, SHA256SUMS.txt and
BUILD.txt; the 0.1.1 files are removed. `BUILD.txt` names the commit and the exact commands and records
the clone's test results and the check of the opened release (the single file from disk, the site from
a static server on 127.0.0.1:47243).

### Still open after wave 3

| Severity | Issue |
| --- | --- |
| low | The arrows and Delete act on the canvas selection while a toolbar or panel button has the focus. Kept by decision (D20): after a click on a tool or inspector button the focus stays on it, and nudging or deleting right after is the common case. The owner may decide otherwise. |
| low | A chart deeper than a worker's stack (a plain chain of about 1,000 nodes or more in Chrome 159) is laid out on the page, which does not respond while it works, as in 0.1.1 (D16). |
| low | The check of a very large chart still takes seconds in the worker (11 to 13 s for 3,000 nodes in 10 subgraphs on the busy machine); the page responds meanwhile and the status line says the check is running. |
| low | The page's scripts grew by 219,889 bytes (the worker's code is a second copy of dagre, marked, Prism and the parsers) and start-up by 7 ms at the median (D14). |
| low | A dropped `.mmd` file that the browser cannot read gives no notice: `file.text()` rejects with no catch in `bindDrop` (`src/ui/app.ts`). Found in wave 3, not fixed (it predates 0.1.2). |
| low | A stored autosave record with no text at all, which the app never writes, is still treated as no autosave and is written over by the next autosave (D19). |

Not checked, because it needs what this machine or this task does not have: other browsers (Edge,
Firefox, Safari) and systems, device scales above 1, touch and a real trackpad, the system clipboard and
drag and drop from a file manager, screen readers, the GitHub Actions workflow (no remote), and a
browser without worker support (the fallbacks are unit-tested with a fake worker only).

### Processes and scratch (wave 3)

Every server started in this wave was stopped: the harness, the probes and the screenshot script start
and stop their own servers and browser. After the final test run `netstat` showed nothing listening on
47240 to 47249, and no process whose command line names this project was running. The release check that
follows the commit stops its own static server; then `.scratch/` (the 0.1.1 clone and build, the release
clone, the calibration scripts, `tmp`) is deleted and the ports are checked again.

## Wave 3 verification

Date: 2026-12-26. By the independent verifier of wave 3 (software QA engineer and front-end performance
reviewer roles), who did not make the changes above. Checked: commit b79b825 (0.1.2) against its parent
def014b (0.1.1), and the release in `builds/ronin-canvas/`. Same machine and tools as in "Environment"
(Chrome 159.0.8154.113 headless through playwright-core 1.66.1, Node 24.21.0). `TMP`, `TEMP` and `TMPDIR`
pointed at the git-ignored `.scratch/vw3/tmp` for every run. Servers only on 127.0.0.1, on this project's
ports: 47241 and 47249 (the test harness), 47243 (release check and journeys), 47244 (drawer probe), 47245
and 47246 (start-up probe), 47247 (the verifier's heartbeat probe). Other agents' builds ran on the machine
the whole time, so timings vary between runs.

The verification ran in three sittings: the studio's runs stopped twice (about 01:15 and 02:00), and the
third sitting continued from the raw logs the first two left in `.scratch/vw3/out/`. Results from those
sittings are marked "(earlier sitting)"; they are tool output, not notes, and the third sitting repeated
the measurements and the full test run itself.

**Verdict: verified with issues.** Every claimed change is real. Each fix's test fails on 0.1.1 and
passes on 0.1.2. The medium issue (the page blocked for seconds) is gone: the builder's probe and the
verifier's own probe both show it. The release matches its commit byte for byte and runs from a scratch
copy. The verification found one new low defect: after a stopped Insert, the drawer's status line is
wrong for several seconds (see "Found by the verification"). It also found one flaky end-to-end test,
flaky since 0.1.1, and fixed the test only. No regression was found in the main user journeys.

### Commands run and their results

| Command | Result |
| --- | --- |
| `git clone . .scratch/vw3/final` (b79b825), `npm ci --prefer-offline`, `npm run test:all` | npm ci 5.8 s, 31 packages. Build ok (2.4 s). Unit tests: 141 passed, 0 failed. End-to-end: 34 passed, 0 failed (35.3 s). The selection test logged "JSON export of the selection: 33 ms"; the name-pattern run ended after 1,207 ms; no `tests/e2e/.downloads/` was left |
| (earlier sitting) `npm run test:all` in two other clones of b79b825 | One run passed 141 unit and 34 end-to-end tests. The other passed 141 unit and 33 end-to-end tests, with 1 failure: "presses a focused button with Enter even with a node selected; ..." (`'' !== 'canvas'` right after Escape). See "Flaky test" below |
| `diff -r` and `cmp` of the clone's `dist/` and `dist-single/ronin-canvas.html` against `builds/ronin-canvas/` | the single file is byte-identical; `site/` equals `dist/` except `bench.html` and `assets/bench-CuhLT4Hn.js`, which the release leaves out on purpose. The working tree's build is identical too |
| `sha256sum -c SHA256SUMS.txt` in a scratch copy of `builds/ronin-canvas/` | all 8 files OK; the copy matches the earlier sitting's copy |
| `git archive --format=tar.gz --prefix=ronin-canvas-0.1.2/ b79b825`, `cmp` with `ronin-canvas-0.1.2-src.tar.gz` | byte-identical (sha256 23ae5552...), 150 files, as many as `git ls-tree -r b79b825`; LICENSE and THIRD_PARTY_NOTICES.md inside the archive and beside it; package.json and `src/main.ts` say 0.1.2 |
| verifier's release check (playwright-core): the single file from disk, then `site/` from a static server on 127.0.0.1:47243 | both opened as 0.1.2 (ready 274 and 208 ms) with `worker-src blob:` and `connect-src 'none'`. The drawer checked its sample in a worker ("Flowchart: 7 nodes, 6 links, 1 frames."; 1 worker, 0 jobs on the page, no fallback), and Insert reused that check (reused 1, 8 nodes). A worker started from a `blob:` URL inside the page failed to fetch 127.0.0.1:47249 ("Failed to fetch"), and the listener there received nothing. No console error or warning, no request outside `file:`, `blob:`, `data:` or the static server |
| the new unit tests (`commands.test.ts` part, `mermaid-jobs.test.ts`) copied into a clone of def014b, `node --test` | both files fail on 0.1.1: "does not provide an export named 'fragmentDocument'", and `src/core/mermaid/protocol.ts` not found |
| `npm run test:all` in the working tree with the test fix below (alongside the journeys, so slower) | build ok; 141 unit and 34 end-to-end tests passed, 0 failed (end-to-end 139.4 s) |
| `npm run test:all` in the working tree after the docs, nothing else of the verifier running (`tests/last-run.txt`) | build ok (8.5 s); 141 unit and 34 end-to-end tests passed, 0 failed (60.8 s); JSON selection 37 ms; no `tests/e2e/.downloads/` left |
| after the verification commit ddc60c9: `git clone` into scratch, `npm ci --prefer-offline`, `npm run test:all`, `cmp`/`diff -r` with `builds/ronin-canvas/` | npm ci 42 s (31 packages, busy machine); build ok (7.4 s); 141 unit and 34 end-to-end tests passed, 0 failed (78.2 s); its single file is byte-identical to the released one and its `dist/` to `site/` apart from the benchmark page, so the release is also what the final source builds |

### Each change: its test on 0.1.1 and on 0.1.2

Method (earlier sitting): `.scratch/vw3/old` was a clone of def014b with 0.1.1's build. The 0.1.2
end-to-end tests were copied into it unchanged, with the 0.1.2 harness beside them as `harness-w3.mjs`,
and run against the 0.1.1 build. The 0.1.2 script tests were copied too and run against 0.1.1's own
harness and `bench.mjs`. "On 0.1.2" means the fresh clone of b79b825 above.

| Change | On 0.1.1 (the test, failing) | On 0.1.2 | Verdict |
| --- | --- | --- | --- |
| The Mermaid drawer checks in a Web Worker; a newer source stops an older check; Insert reuses the check (medium) | "checks a large chart in the worker without blocking the page; ..." failed: "the check blocked the page: its longest main-thread task took 3805 ms" (the builder saw 3,002 ms). "lays out in the worker exactly as on the main thread ..." and "hands a chart ... back to the page" failed: `app.newMermaidJobs is not a function`. "opens from disk (file://) ..." and "serves the site build with the same policy for workers" failed: the policy says `worker-src 'none'` | all pass | confirmed |
| A damaged `current` autosave is copied to `damaged` (low) | failed: `null !== '{damaged'` | passes | confirmed |
| Export failures other than `ExportError` are reported (low) | failed: no notice within 5 s | passes | confirmed |
| JSON export of a selection in linear time (low) | failed: "the export took 2288 ms" (1 s bound); the unit test file does not load (no `fragmentDocument`) | passes; 33 ms | confirmed |
| `bench.mjs` shows Vite's own error (low) | failed: only "vite preview exited with 1" | passes | confirmed |
| The harness refuses a port that is already taken (found on the way) | failed: "Missing expected rejection" | passes | confirmed |
| A run whose name pattern matches no test ends (found on the way) | failed: "still running after 60 s" | passes; the run ended after 1,207 ms in the fresh clone, 2,889 ms in the final run and 3,664 ms in an earlier sitting (busier machine; the builder measured 1.1 to 1.6 s) | confirmed |
| `tests/e2e/.downloads/` deleted and removed after each run (task) | `git grep -n "\.downloads" def014b`: only `.gitignore` and `tests/e2e/harness.mjs` | the folder is absent from the working tree; neither the fresh clone's full run nor the verifier's runs left one | confirmed |
| Version 0.1.2 (task) | - | `package.json`, `package-lock.json` and `src/main.ts`; the released single file and site report 0.1.2 | confirmed |

### The medium issue, measured again

The builder's probe, `tests/perf/mermaid-drawer.mjs` (pastes 2,997 nodes in 10 subgraphs, types 3 more
lines key by key, then clicks Insert; Long Tasks API, frame gaps and Event Timing in the page), was run
on both builds. The 0.1.1 build is def014b's, built in the clone; its main script hash is the same as in
the builder's notes (`main-LYunGcTs.js`, 8d57add7...). Raw results:
`tests/perf/results/mermaid-drawer-verify-*.json` (earlier sitting, 3 runs each) and
`mermaid-drawer-verify2-*.json` (this sitting, 1 run each).

| Run | Longest main-thread task, paste / typing / Insert | Longest input delay while typing | Insert, click to shapes | The final check |
| --- | --- | --- | --- | --- |
| builder, 0.1.1 (median of 3) | 7,086 / 11,804 / 10,820 ms | 11,106 ms | 10.9 s | 11.4 to 14.0 s, last key to result |
| verifier, earlier sitting, 0.1.1 (median of 3) | 7,236 / 11,519 / 11,060 ms | 11,285 ms | 11.1 s | 8.3 to 12.0 s, last key to result |
| verifier, this sitting, 0.1.1 (1 run) | 6,988 / 12,154 / 10,151 ms | 9,117 ms | 10.2 s | 11.9 s, last key to result |
| builder, 0.1.2 (median of 3) | 51 / none / none (53 ms worst) | 5.7 ms | 0.1 s | 11.0 to 13.3 s in the worker |
| verifier, earlier sitting, 0.1.2 (median of 3) | none / none / none in all 3 runs; longest frame gap 50 ms | 3.1 ms | 67 ms | 6.9 to 7.3 s in the worker |
| verifier, this sitting, 0.1.2 (1 run) | none / none / 54 ms; longest frame gap 78 ms | 4.1 ms | 121 ms | 15.8 s in the worker |

"None" means no task of 50 ms or more. In every 0.1.2 run the jobs ran in a worker (mainThread 0); each
run started 5 jobs, cancelled 2, completed 3 and reused 1 at Insert, as the builder reports.

The verifier's own probe uses no Long Tasks API, so it does not share the builder's method. A
`setTimeout(10 ms)` heartbeat in the page records the largest gap between its callbacks. The driver also
calls `page.evaluate` every 100 ms and records the longest round trip, which waits for any long task. The
steps are the same: paste, type one line key by key, then Insert. One run per build, in both sittings:

| Build | Largest heartbeat gap, paste / typing / Insert | Longest evaluate round trip | Insert, click to shapes |
| --- | --- | --- | --- |
| 0.1.1 (earlier sitting / this sitting) | 5,818 / 9,091 / 11,487 ms; 8,643 / 11,468 / 12,965 ms | up to 11,382 ms; up to 12,900 ms | 11.5 s; 13.0 s |
| 0.1.2 (earlier sitting / this sitting) | 40 / 23 / 66 ms; 62 / 25 / 73 ms | up to 37 ms; up to 14 ms | 76 ms; 83 ms |

The claim holds: the page no longer blocks, and Insert no longer runs the import again. The check itself
is not faster. Its time in the worker ranged from 6.9 to 15.8 s across these runs, depending on the
machine's load; the builder's "11 to 13 s" is within that range but narrower.

Start-up: `node tests/perf/startup.mjs --runs 15 <0.1.1 dist> dist` (raw:
`tests/perf/results/startup-verify-2026-12-26.json`) gave ready 113.1 ms (0.1.1) against 120.7 ms (0.1.2)
at the median, DOMContentLoaded 85.8 against 93.7 ms, heap after GC 3.13 against 3.15 MB, and scripts of
584,734 against 804,623 bytes. The builder measured 128.2 against 135.5 ms: the same 7 ms difference.

### Regression journeys (driven by the verifier)

A playwright-core script drove the released `site/` from a static server on 127.0.0.1:47243, through the
UI, with a fresh browser context for each journey. All four passed, with no console error, no page error
and no request outside the app:

| Journey | What happened |
| --- | --- |
| Draw, connect, group, undo, redo | Box tool, click, type "Web"; B, click, type "API"; Ctrl+A selected 2 nodes; C made 1 connector; Ctrl+A, Ctrl+G made 1 group; Ctrl+Z twice took the group and the connector away; Ctrl+Shift+Z twice brought both back |
| The page responds during a check; Insert twice | A pasted chart of 2,000 nodes in 10 subgraphs took 4.8 s to check in the worker. Meanwhile a box was placed with B and a click, then labelled, in 224 ms (458 ms in the first try), while the status line still read "Checking the diagram…". Insert took 94 ms (140 ms) and reused the check. A second Insert added 2,010 more nodes, none sharing an id with the first copy. Undo took only the second copy away and left the first unchanged (its nodes compared as JSON). Jobs: 2 started, 2 reused, 0 on the page |
| A source changed while Insert waits | Insert clicked at once on a new 2,000-node chart, then a line typed into the source: the notice "Insert stopped: the Mermaid source changed before its layout was ready. Nothing was inserted.", 0 nodes inserted, then the new source's check ended ("Flowchart: 2001 nodes, 2000 links, 10 frames."); 1 job cancelled, 0 on the page |
| Export and autosave | The Swarm example (`#example=swarm`): Export to SVG (210,179 bytes), PNG at 2x (556,514 bytes) and JSON of the whole drawing (11,118 bytes), each a download; after a reload the autosave restored the same 29 nodes and 14 connectors |

### Found by the verification

**Flaky test, since 0.1.1 (fixed in the test).** "presses a focused button with Enter even with a node
selected; ..." (added in e355421, 0.1.1) asks where the focus is right after Escape closes the export
dialog. The app moves the focus to the canvas in the dialog's `close` event (`src/ui/chrome.ts`), and
that event comes in a later task than Escape. The verifier repeated the test's steps 40 times per build,
twice: right after Escape the focus was still on the Export button in 4 + 4 of 80 tries on 0.1.1 and in
6 + 2 of 80 on 0.1.2. 200 ms later it was on the canvas in all 160. So 0.1.2 did not cause this; the
test is racy. The test now waits up to 2 s for the focus before its assertion. Afterwards the test passed
16 runs out of 16 (`--test-name-pattern`) and in both later full runs. Only the test changed. The app and
the release are unchanged.

**New low defect in 0.1.2 (not fixed).** After an edit of the source stops an Insert, the drawer's status
line keeps saying "Laying out the diagram to insert it…" until the new source's check ends. Meanwhile the
notice says the insert was stopped and nothing was inserted. Measured on the released single file:
2,000 nodes in 10 subgraphs, Insert at once, a line typed 400 ms later. The notice showed at 269 ms. The
status line read "Laying out the diagram to insert it…" (busy) until 3,855 ms, then gave the new result.
No "Checking the diagram…" was shown. With 3,000 nodes this lasts as long as a check (7 to 16 s above).
Cause: the `catch` of `insertMermaid` in `src/ui/chrome.ts` calls `stopBusy()` for a `CancelledError` too,
and so cancels the busy timer that the newer check has just started. The likely fix is one line: leave
the status line to the job that replaced the insert, with no `stopBusy()` on `CancelledError`. It is not
fixed here, because a change to the app needs a new release (D-026); it is left for the owner.
Screenshot: `docs/screenshots/review-w3-insert-stopped.png`.

**Notes from the code review (no defect).**
- The kept outcome that Insert reuses is shared between inserts. This is safe because the document model
  is immutable (`readonly` fields, patches make new objects) and `insertFragment` gives every node and
  connector a new id. The second journey checked both.
- Closing the drawer does not stop a running check, so the worker finishes it. `MermaidJobs.forget()` is
  never called, so the last import stays in the page's memory until the next check.

### Still open after the verification

| Severity | Issue |
| --- | --- |
| medium | Needs other machines or the user: tested only in Chrome 159 on Windows 11 at device scale 1. Not tried: other browsers, touch, the system clipboard, a file manager's drag and drop, screen readers, and a browser without worker support (the fallbacks are unit-tested with a fake worker). The GitHub Actions workflow has never run (no remote). |
| low | New in 0.1.2: after an edit stops an Insert, the status line says "Laying out the diagram to insert it…" until the new check ends, while the notice says nothing was inserted (above). |
| low | The arrows and Delete act on the canvas selection while a toolbar or panel button has the focus (kept by decision, `docs/DECISIONS.md` D20). |
| low | A chart deeper than a worker's stack (a plain chain of about 1,000 nodes or more) is laid out on the page, which does not respond while it works, as in 0.1.1 (D16). |
| low | A check of a large chart still takes seconds in the worker (6.9 to 15.8 s for 3,000 nodes in 10 subgraphs in these runs); the page responds meanwhile. |
| low | 219,889 bytes more script (804,623 instead of 584,734 bytes) and about 7 ms more start-up at the median (D14). |
| low | A dropped `.mmd` file that the browser cannot read gives no notice: `bindDrop` in `src/ui/app.ts` calls `file.text()` with no `catch` (checked in the code). |
| low | A stored autosave record with no text at all, which the app never writes, is treated as no autosave and written over (D19). |
| low | The status line says "1 frames" for a single frame (seen in the release check: "Flowchart: 7 nodes, 6 links, 1 frames."). |

### Processes and scratch (verification)

Every probe, journey and check script started its own static server and browser and stopped them. The
test harness did the same. At the end `netstat` showed nothing listening on 127.0.0.1:47240 to 47249, and
no process whose command line names this project was running. `.scratch/vw3/` (the clones, the release
copy, the scripts, `tmp`) was deleted. Its numbers are in the tables above, and the drawer and start-up
raw results were copied to `tests/perf/results/`.
