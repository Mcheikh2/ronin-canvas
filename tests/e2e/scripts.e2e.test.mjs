// Checks of the test and benchmark scripts themselves (wave 3). Each one failed before 0.1.2: the preview
// start-up took Vite's "port in use" error for a server that had started, the benchmark hid Vite's
// message, and a run whose --test-name-pattern matched no end-to-end test never ended.
//
//   npm run build && npm run test:e2e

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { CANARY_PORT, PORT, root, startPreview } from "./harness.mjs";

/** Holds 127.0.0.1:`port` with a server of its own while `body` runs. */
async function holdPort(port, body) {
  const server = createServer((req, res) => res.end());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  try {
    return await body();
  } finally {
    await new Promise((r) => server.close(r));
  }
}

/**
 * Runs node with `args` in the project folder; after `ms` it stops the process and everything it started.
 * The test runner's own variable is left out, so a nested `node --test` runs as it does from a shell.
 */
function runNode(args, ms) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
      else child.kill("SIGKILL");
    }, ms);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, out, timedOut, ms: Date.now() - started });
    });
  });
}

/** True when nothing listens on 127.0.0.1:`port`. */
function portFree(port) {
  return new Promise((resolve) => {
    const s = createServer();
    s.once("error", () => resolve(false));
    s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });
}

describe("test and benchmark scripts", () => {
  it("the preview start-up refuses a port that is already taken and gives Vite's reason", async () => {
    await holdPort(PORT, () => assert.rejects(startPreview(), /Port 47241 is already in use/));
  });

  it("the benchmark shows Vite's own message when its preview cannot start", async () => {
    const r = await holdPort(PORT, () => runNode(["tests/perf/bench.mjs", "--quick"], 60000));
    assert.equal(r.timedOut, false, `still running after 60 s:\n${r.out}`);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /Port 47241 is already in use/);
  });

  it("a run whose name pattern matches no test still ends, and leaves no server running", async () => {
    const r = await runNode(["--test", "--test-concurrency=1", "--test-name-pattern=no test has this name", "tests/e2e/app.e2e.test.mjs"], 60000);
    assert.equal(r.timedOut, false, `still running after 60 s:\n${r.out}`);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /ℹ tests 1\b/, "the file ran (as one test without subtests)");
    console.log(`  the run ended after ${r.ms} ms`);
    assert.equal(await portFree(PORT), true, "the preview was stopped");
    assert.equal(await portFree(CANARY_PORT), true, "the canary server was stopped");
  });
});
