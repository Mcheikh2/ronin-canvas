# Verification: Ronin Canvas (S10)

Independent review, wave 2, by the verify agent. Date: 2026-12-25.

**Verdict: verified with issues.** The build, the 143 tests and the performance claims of 0.1.0 were
reproduced from a fresh clone, and every screenshot is a real capture that matches its caption. The
review found five defects (keyboard, two ways to lose a stored drawing, Mermaid lines that took 20 to
38 s to read, and align with frames) and fixed them in 0.1.1, each with a test that fails on 0.1.0.
One medium and five low issues remain (listed at the end).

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
  (not tried, to avoid leaving a preview server and Chrome behind).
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
