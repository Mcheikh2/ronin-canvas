# Screenshots

Every image here is a capture of the running app (the production build served by `vite preview` on
127.0.0.1:47241) in the installed Google Chrome 159, headless, in a 1600 x 1000 window, made by
`scripts/screenshots.mjs` through the same harness as the end-to-end tests. Nothing is mocked or drawn
by hand. Captured 2026-12-25.

Exact command for all of them (from the project folder, with `CHROME_PATH` set to Chrome):

```sh
npm run build && node scripts/screenshots.mjs
```

One shot or a few: `node scripts/screenshots.mjs 04 07` (names starting with those prefixes).

| File | What it shows | How it was set up (in `scripts/screenshots.mjs`) |
| --- | --- | --- |
| `01-swarm-architecture.png` | The architecture of Ronin Swarm (a real RONIN Labs system, redrawn from its `ARCHITECTURE.md`): packages as frames, the runtime as boxes, stores as cylinders, orthogonal connectors routed around boxes, a markdown note and an SQL code block linked by a curved dashed connector, the title block and the overview. | `#example=swarm`, fitted to the window |
| `02-note-and-code-block.png` | The markdown note (heading, bold, inline code, list, task list, italic) and the SQL code block with Prism highlighting and line numbers, at 125%; the note is selected (red-orange, the only accent colour) and the inspector shows its markdown source. | `#example=swarm`, zoom to the note and the code block, select the note |
| `03-stress-10000-minimap.png` | The generated stress scene (10,100 nodes, 20,000 connectors, made by `stressScene` in `src/examples.ts`) at 55%, with the overview in the bottom left marking the visible part. The status line shows the last frame time. | `#example=stress`, fit, then zoom to 55% |
| `03b-stress-10000-overview-webgl.png` | The same scene fitted to the window (6%): drawn by the WebGL2 overview painter; the status line says "overview". | `#example=stress`, fit |
| `04-mermaid-import-beside-source.png` | The Mermaid drawer with `examples/mermaid/ronin-canvas-modules.mmd` (this project's module map, from `ARCHITECTURE.md` as of 0.1.1) beside the diagram it produced: three subgraphs as frames, 18 boxes, 15 connectors. Recaptured 2026-12-26 from 0.1.2, where the check runs in the worker; the picture is the same. | empty drawing, Mermaid, Load .mmd, wait for the check, Insert |
| `05-layers-panel.png` | The layers panel: a hidden layer "Review comments" (its note is not drawn), the active layer "Annotations", the locked layer "Architecture", with node counts. | `#example=swarm`, add, rename and hide a layer, lock Architecture, choose Annotations |
| `06-swarm-architecture-export.svg` | The SVG exported from the Swarm example (title block on, fonts embedded, vellum background). | `app.exportSvgText(...)`, the same code as Export, SVG |
| `06-exported-svg-in-chrome.png` | That SVG file opened in Chrome from disk (`file://`) at its own size: the export matches the canvas, with the title block at scale 1:1. | the file above, opened in a new page |
| `07-sequence-diagram.png` | `examples/mermaid/autosave-sequence.mmd` imported: an actor and three participants, numbered messages, a note, and loop / alt / else blocks as frames. | `#example=sequence` |
| `08-plugin-service-status-fixture.png` | The example plugin node `example.service-status` showing fixture data from `status.fixture.json` (labelled FIXTURE DATA on the node, in its note and in the title), selected, with its Load status JSON and Clear data actions in the inspector. | `#example=plugin`, select the node, 125% |
| `09-keyboard-focus.png` | Keyboard navigation: the canvas reached with Tab from the toolbar, then a node chosen with Tab; the focused node has a dashed focus ring and is selected. | `#example=swarm`, focus the last tool, Tab five times, zoom to 100% |

## Review captures (independent review, wave 2)

Captured 2026-12-25 by the reviewer from the build of the fixed source (0.1.1), with the same script,
viewport and browser as above. Both were opened and checked by eye after capture. Exact command:

```sh
npm run build && node scripts/screenshots.mjs review
```

| File | What it shows | How it was set up (in `scripts/screenshots.mjs`) |
| --- | --- | --- |
| `review-enter-on-export-button.png` | The Swarm example with the SQL code block selected (red-orange, inspector on the right) and the export dialog open, reached by pressing Enter on the focused Export button. Before the review fix, Enter there opened the code block's text editor instead. | `#example=swarm`, select the code block, focus Export, press Enter |
| `review-newer-autosave-kept.png` | A tab whose autosave was written by a newer format version (version 2, written into IndexedDB by the script): the notice says the stored drawing is kept and this tab does not autosave, and the status line reads "Autosave off". Before the review fix the tab started a new drawing and autosaved over it. | empty page, a version 2 `current` record put into IndexedDB, reload |

## Wave 3 captures (0.1.2)

Captured 2026-12-26 from the 0.1.2 build, with the same script, viewport and browser as above, and each
opened and checked by eye after capture. Exact command:

```sh
npm run build && node scripts/screenshots.mjs 04 wave3
```

| File | What it shows | How it was set up (in `scripts/screenshots.mjs`) |
| --- | --- | --- |
| `wave3-mermaid-checking-in-worker.png` | The Mermaid drawer while the worker checks a generated chart of 2,997 nodes in 10 subgraphs (`tests/perf/mermaid-gen.mjs`): the status line reads "Checking the diagram…" with a dashed border. Meanwhile a box was placed and labelled "Placed during the check" on the page and is selected, with the inspector showing it. In 0.1.1 the page did not respond during such a check. | empty drawing, Mermaid, paste the generated source, wait for the busy status, Box tool, click, type, Enter; captured only if the check is still running |
| `wave3-damaged-autosave-kept.png` | A tab whose autosaved drawing is damaged (cut-off JSON put into IndexedDB by the script): the previous autosave is open, and the notice says the unreadable record is kept in this browser's storage as "damaged". In 0.1.1 the next autosave wrote over it. | empty page, a readable `previous` and a damaged `current` record put into IndexedDB, reload |
| `wave3-export-failed.png` | The export dialog still open after a PNG export failed for a reason of the browser's (simulated by the script, which makes `toBlob` throw, as the notice says): "Export failed: ... Nothing was saved." In 0.1.1 this failure gave no notice. | `#example=swarm`, `HTMLCanvasElement.prototype.toBlob` replaced by one that throws, Ctrl+E, PNG, Export |

The script fails if a page logs an error. Each PNG was opened and checked by eye after capture (not
blank, fully drawn, routing finished: the script waits until no connector route is pending).

## Wave 3 verification capture (0.1.2)

Captured 2026-12-26 by the wave-3 verifier from the released single file
(`builds/ronin-canvas/ronin-canvas.html`, 0.1.2, sha256 31886a74...), opened from disk in Chrome 159
headless at 1440x900 with the studio's capture tool. It was opened and checked by eye after capture.
The steps file was in the verifier's scratch folder, since deleted; its steps are listed below. Exact
command, from the project root:

```sh
node "$RONIN_ROOT/tools/shot-web.mjs" --file ../../builds/ronin-canvas/ronin-canvas.html --steps review-w3-steps.json --width 1440 --height 900
```

| File | What it shows | Steps |
| --- | --- | --- |
| `review-w3-insert-stopped.png` | A defect the verification found in 0.1.2 (low, open). An Insert of a generated chart of 2,000 nodes in 10 subgraphs was stopped because the source changed while its layout ran. The notice says so ("Insert stopped: ... Nothing was inserted."), and the sheet is still empty. But the drawer's status line still reads "Laying out the diagram to insert it…". It keeps saying so until the check of the new source ends (`VERIFICATION.md`, "Wave 3 verification"). | Mermaid; paste the generated source (value + input event); Insert; 400 ms later append the line `n1999 --> extra[Typed during Insert]` (value + input event); wait for the notice; shot. shot-web reported no console errors |
