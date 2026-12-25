# Contributing to Ronin Canvas

Thank you for helping. This page says how to set up, what to run before a pull request, and the few
rules the code keeps.

## Set up

You need Node.js 24 or newer and, for the end-to-end tests, Google Chrome.

```sh
git clone <your fork> ronin-canvas
cd ronin-canvas
npm ci
npm run dev          # http://127.0.0.1:47240
```

## Before a pull request

```sh
npm run build                     # type check, app build, single-file build
npm test                          # unit tests (Node's test runner, no browser)
CHROME_PATH=/path/to/chrome npm run test:e2e   # end to end in your installed Chrome
node scripts/licenses.mjs --check # when dependencies changed
```

`npm run test:all` runs the build, the unit tests and the end-to-end tests in order and writes the whole
output to `tests/last-run.txt`. No browser is ever downloaded: the tests drive the Chrome you point
`CHROME_PATH` at. If you change drawing or performance, also run `npm run bench` and say what changed.

## Where things go

- `src/core/` has no DOM and runs in Node: the document model, commands, routing, text layout, the file
  format and the Mermaid importer. Unit tests live in `tests/unit/`.
- `src/render/` draws (Canvas 2D, WebGL2 overview, SVG). `src/ui/` is the app shell.
- Read `ARCHITECTURE.md` first, and `docs/DECISIONS.md` for why things are the way they are.

## Rules the code keeps

- **Documents are data.** Nothing in a file, a Mermaid source or the clipboard may become HTML, script or
  a network request. Markdown is drawn from tokens; SVG export escapes all text. See `SECURITY.md`.
- **Every change goes through a transaction** (`src/core/store.ts`), so it can be undone and the
  renderer and autosave see it.
- **Validate untrusted input with limits** and name the place of an error (field path, or line and
  column for Mermaid).
- **Changing the file format** means raising `FORMAT_VERSION` in `src/core/schema.ts` and adding a
  migration from the previous version, with a test.
- **New dependencies** must be under a permissive licence (MIT, BSD, ISC, Apache-2.0 or similar); no GPL,
  AGPL or LGPL. Add them to `THIRD_PARTY_NOTICES.md`.
- **Look and feel**: one accent colour, used only for selection; hairlines; IBM Plex. Keep text contrast
  at 4.5:1 or more (`tests/unit/contrast.test.ts` checks the palette).
- **Numbers in docs are measured**, with the method and the machine; anything not measured says so.

## Reporting bugs and proposing features

Use the issue templates. For security problems, see `SECURITY.md`. Everyone taking part follows the
`CODE_OF_CONDUCT.md`.

By contributing you agree that your contribution is licensed under the Apache License 2.0.
