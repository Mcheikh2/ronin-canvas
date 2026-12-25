// Copies the IBM Plex woff2 files Ronin Canvas uses (latin subset) and their OFL licence texts from the
// @fontsource packages into src/assets/fonts/. Run once after changing the font list: npm run vendor-fonts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "src", "assets", "fonts");
fs.mkdirSync(out, { recursive: true });

const sets = [
  { pkg: "@fontsource/ibm-plex-sans-condensed", prefix: "ibm-plex-sans-condensed-latin", files: ["400-normal", "400-italic", "500-normal", "600-normal"], licence: "OFL-IBMPlexSansCondensed.txt" },
  { pkg: "@fontsource/ibm-plex-mono", prefix: "ibm-plex-mono-latin", files: ["400-normal", "400-italic", "500-normal"], licence: "OFL-IBMPlexMono.txt" },
];
for (const s of sets) {
  const dir = path.join(root, "node_modules", ...s.pkg.split("/"));
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  for (const f of s.files) {
    const name = `${s.prefix}-${f}.woff2`;
    fs.copyFileSync(path.join(dir, "files", name), path.join(out, name));
    console.log(`copied ${name} from ${s.pkg}@${meta.version} (${meta.license})`);
  }
  fs.copyFileSync(path.join(dir, "LICENSE"), path.join(out, s.licence));
}
