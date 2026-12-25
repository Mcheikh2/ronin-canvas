// Builds dist-single/ronin-canvas.html: the whole app in one HTML file (script, styles and fonts inline),
// so it can be opened straight from disk (file://), where browsers refuse to load module scripts from
// separate files. The Content Security Policy is kept, with the inline script and style allowed by their
// SHA-256 hashes instead of 'self'.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist-single");

await build({
  root,
  configFile: join(root, "vite.config.ts"),
  logLevel: "warn",
  build: {
    outDir: out,
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    rolldownOptions: { input: join(root, "index.html"), output: { codeSplitting: false } },
  },
});

let html = readFileSync(join(out, "index.html"), "utf8");
const scriptTag = /<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"><\/script>/;
const styleTag = /<link rel="stylesheet" crossorigin href="\.\/(assets\/[^"]+\.css)">/;
const sm = scriptTag.exec(html);
const cm = styleTag.exec(html);
if (!sm) throw new Error("build-single: no module script found in index.html");
const js = readFileSync(join(out, sm[1]), "utf8").replace(/<\/script/gi, "<\\/script");
const css = cm ? readFileSync(join(out, cm[1]), "utf8") : "";
const hash = (s) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;
html = html.replace(sm[0], () => "");
if (cm) html = html.replace(cm[0], () => `<style>${css}</style>`);
html = html.replace("</body>", () => `<script type="module">${js}</script>\n</body>`);
html = html.replace("script-src 'self'", `script-src ${hash(js)}`);
if (cm) html = html.replace("style-src 'self'", `style-src ${hash(css)}`);
if (!html.includes("Content-Security-Policy")) throw new Error("build-single: the CSP meta tag is missing");
if (/<script[^>]+src=|<link[^>]+stylesheet/.test(html)) throw new Error("build-single: an external script or stylesheet is left");

const target = join(out, "ronin-canvas.html");
writeFileSync(target, html);
rmSync(join(out, "index.html"));
rmSync(join(out, "assets"), { recursive: true, force: true });
const left = readdirSync(out);
if (left.length !== 1) throw new Error(`build-single: unexpected files left: ${left.join(", ")}`);
console.log(`build-single: ${target} (${(statSync(target).size / 1024).toFixed(0)} KB)`);
