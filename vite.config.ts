import { defineConfig, type Plugin } from "vite";

// The production page refuses every network connection: diagrams never leave the machine (SECURITY.md).
// The dev server gets no policy because Vite's hot reload needs a WebSocket and inline scripts.
// Workers only from blob: URLs: the Mermaid worker is bundled into the page's own script and started from
// a blob (src/ui/start-mermaid-worker.ts); only the page's own script can make a blob URL, and a blob:
// worker inherits this policy, connect-src 'none' included.
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "worker-src blob:",
  "frame-src 'none'",
  "child-src 'none'",
  "object-src 'none'",
  "media-src 'none'",
  "manifest-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

function contentSecurityPolicy(): Plugin {
  return {
    name: "ronin-canvas-csp",
    apply: "build",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return html.replace("<!--csp-->", `<meta http-equiv="Content-Security-Policy" content="${CSP}">`);
      },
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [contentSecurityPolicy()],
  server: { host: "127.0.0.1", port: 47240, strictPort: true },
  preview: { host: "127.0.0.1", port: 47241, strictPort: true },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    target: "es2023",
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      input: { main: "index.html", bench: "bench.html" },
    },
  },
});
