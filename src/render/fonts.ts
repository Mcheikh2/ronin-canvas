// IBM Plex (SIL OFL 1.1) is bundled into the JavaScript as base64 and registered with the FontFace API,
// so the page needs no font requests (the content security policy refuses all connections) and SVG exports
// can embed the same files.

import sansRegular from "../assets/fonts/ibm-plex-sans-condensed-latin-400-normal.woff2?inline";
import sansItalic from "../assets/fonts/ibm-plex-sans-condensed-latin-400-italic.woff2?inline";
import sansMedium from "../assets/fonts/ibm-plex-sans-condensed-latin-500-normal.woff2?inline";
import sansSemibold from "../assets/fonts/ibm-plex-sans-condensed-latin-600-normal.woff2?inline";
import monoRegular from "../assets/fonts/ibm-plex-mono-latin-400-normal.woff2?inline";
import monoItalic from "../assets/fonts/ibm-plex-mono-latin-400-italic.woff2?inline";
import monoMedium from "../assets/fonts/ibm-plex-mono-latin-500-normal.woff2?inline";
import type { FontFaceData } from "../core/mermaid/protocol.ts";

export interface BundledFont {
  family: "IBM Plex Sans Condensed" | "IBM Plex Mono";
  weight: "400" | "500" | "600";
  style: "normal" | "italic";
  dataUrl: string;
}

export const BUNDLED_FONTS: readonly BundledFont[] = [
  { family: "IBM Plex Sans Condensed", weight: "400", style: "normal", dataUrl: sansRegular },
  { family: "IBM Plex Sans Condensed", weight: "400", style: "italic", dataUrl: sansItalic },
  { family: "IBM Plex Sans Condensed", weight: "500", style: "normal", dataUrl: sansMedium },
  { family: "IBM Plex Sans Condensed", weight: "600", style: "normal", dataUrl: sansSemibold },
  { family: "IBM Plex Mono", weight: "400", style: "normal", dataUrl: monoRegular },
  { family: "IBM Plex Mono", weight: "400", style: "italic", dataUrl: monoItalic },
  { family: "IBM Plex Mono", weight: "500", style: "normal", dataUrl: monoMedium },
];

function dataUrlBytes(url: string): ArrayBuffer {
  const comma = url.indexOf(",");
  const bin = atob(url.slice(comma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

let loading: Promise<void> | null = null;
/** The faces that loaded in the page, with their bytes: the Mermaid worker measures with exactly these. */
let loadedFaces: FontFaceData[] = [];

/** Registers and loads every bundled face once. Resolves even if a face fails (the fallback stack is used). */
export function loadFonts(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const bytes = BUNDLED_FONTS.map((f) => dataUrlBytes(f.dataUrl));
    const faces = BUNDLED_FONTS.map((f, i) => new FontFace(f.family, bytes[i]!, { weight: f.weight, style: f.style }));
    for (const face of faces) document.fonts.add(face);
    const results = await Promise.allSettled(faces.map((f) => f.load()));
    loadedFaces = BUNDLED_FONTS.flatMap((f, i) => (results[i]!.status === "fulfilled" ? [{ family: f.family, weight: f.weight, style: f.style, data: bytes[i]! }] : []));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) console.warn(`ronin-canvas: ${failed} bundled font face(s) failed to load; using fallback fonts`);
  })();
  return loading;
}

/** The bundled faces the page loaded, for the Mermaid worker (postMessage copies the bytes). */
export function loadedFontFaces(): FontFaceData[] {
  return loadedFaces;
}

/** @font-face rules with embedded data, for self-contained SVG exports. */
export function embeddedFontCss(): string {
  return BUNDLED_FONTS.map((f) => `@font-face{font-family:"${f.family}";font-weight:${f.weight};font-style:${f.style};src:url(${f.dataUrl}) format("woff2")}`).join("");
}
