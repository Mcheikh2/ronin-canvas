// Runs every check in order and writes the outcome to tests/last-run.txt:
//   1. npm run build   (type check, production build, single-file build; the e2e tests use both builds)
//   2. unit tests      (node --test, tests/unit)
//   3. end-to-end      (node --test, tests/e2e; system Chrome at CHROME_PATH)
// The benchmark is separate (npm run bench) because it takes minutes and its numbers depend on the machine.

import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const steps = [
  { name: "build", cmd: npm, args: ["run", "build"], shell: process.platform === "win32" },
  { name: "unit", cmd: process.execPath, args: ["--test", "--test-concurrency=4", "--test-reporter=spec", "tests/unit/**/*.test.ts"] },
  { name: "e2e", cmd: process.execPath, args: ["--test", "--test-concurrency=1", "--test-reporter=spec", "tests/e2e/*.e2e.test.mjs"] },
];

const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const out = [];
const summary = [];
let failed = false;
const started = new Date();
out.push(`Ronin Canvas, all checks, ${started.toISOString()}`);
out.push(`Node ${process.version}, ${os.platform()} ${os.release()}, ${os.cpus()[0]?.model?.trim()} (${os.cpus().length} logical cores)`);
out.push(`CHROME_PATH=${process.env.CHROME_PATH ?? "(not set)"}`);
out.push("");
for (const s of steps) {
  const t = Date.now();
  const r = spawnSync(s.cmd, s.args, { cwd: root, encoding: "utf8", shell: s.shell ?? false, env: process.env, maxBuffer: 64 * 1024 * 1024 });
  const ms = Date.now() - t;
  const text = strip(`${r.stdout ?? ""}${r.stderr ?? ""}`);
  const ok = r.status === 0;
  if (!ok) failed = true;
  const count = (k) => Number(new RegExp(`ℹ ${k} (\\d+)`).exec(text)?.[1] ?? NaN);
  const line = s.name === "build" ? `${s.name}: ${ok ? "ok" : "FAILED"} (${(ms / 1000).toFixed(1)} s)` : `${s.name}: ${count("pass")} passed, ${count("fail")} failed of ${count("tests")} (${(ms / 1000).toFixed(1)} s)${ok ? "" : " FAILED"}`;
  summary.push(line);
  console.log(line);
  out.push(`==== ${s.name}: ${[s.cmd === process.execPath ? "node" : "npm", ...s.args].join(" ")}`);
  out.push(text.trimEnd());
  out.push("");
  if (s.name === "build" && !ok) break;
}
out.splice(4, 0, "Summary:", ...summary.map((l) => `  ${l}`), "");
writeFileSync(join(root, "tests", "last-run.txt"), out.join("\n") + "\n");
console.log(`Wrote tests/last-run.txt${failed ? " (with failures)" : ""}`);
process.exit(failed ? 1 : 0);
