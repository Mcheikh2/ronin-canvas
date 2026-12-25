// Lists every installed npm package with the licence its own package.json declares, and fails when one of
// them is GPL, AGPL, LGPL or SSPL (the project ships under Apache-2.0 and takes none of those).
//
//   node scripts/licenses.mjs            # Markdown table on stdout (pasted into THIRD_PARTY_NOTICES.md)
//   node scripts/licenses.mjs --check    # only the check; exit code 1 on a refused licence

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
const REFUSED = /\b(A?GPL|LGPL|SSPL)\b/i;

const rows = [];
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path) continue;
  let license = entry.license ?? "not declared";
  let installed = true;
  try {
    const pj = JSON.parse(readFileSync(join(root, path, "package.json"), "utf8"));
    if (typeof pj.license === "string") license = pj.license;
    else if (Array.isArray(pj.licenses)) license = pj.licenses.map((l) => l.type).join(" OR ");
  } catch {
    installed = false; // an optional package for another platform
  }
  rows.push({ name: path.replace(/^.*node_modules\//, ""), version: entry.version, license, use: entry.dev ? "development" : "shipped in the app", installed });
}
rows.sort((a, b) => (a.use === b.use ? a.name.localeCompare(b.name) : a.use === "shipped in the app" ? -1 : 1));

const refused = rows.filter((r) => REFUSED.test(r.license));
if (!process.argv.includes("--check")) {
  console.log("| Package | Version | Licence (from its package.json) | Use |");
  console.log("| --- | --- | --- | --- |");
  for (const r of rows) console.log(`| ${r.name} | ${r.version} | ${r.license} | ${r.use}${r.installed ? "" : " (optional, not installed on this platform; licence from package-lock.json)"} |`);
  console.log(`\n${rows.length} packages.`);
}
if (refused.length) {
  console.error(`Refused licences: ${refused.map((r) => `${r.name} (${r.license})`).join(", ")}`);
  process.exit(1);
}
if (process.argv.includes("--check")) console.log(`licences ok: ${rows.length} packages, none GPL, AGPL, LGPL or SSPL`);
