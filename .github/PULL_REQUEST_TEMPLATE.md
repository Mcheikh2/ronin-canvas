## What this changes

## Why

## How it was checked

- [ ] `npm run build` (type check, app build, single-file build)
- [ ] `npm test` (unit tests)
- [ ] `npm run test:e2e` (end to end, needs Google Chrome at `CHROME_PATH`)
- [ ] `node scripts/licenses.mjs --check` if dependencies changed
- [ ] Screenshots or a benchmark run if drawing or performance changed (`npm run bench`)

## Notes for the reviewer

Anything not tested, any limitation, anything that changes the file format (bump the format version and
add a migration in `src/core/schema.ts`).
