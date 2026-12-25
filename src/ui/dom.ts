// Small DOM helpers. All text goes in through textContent or attribute setters, never innerHTML, except
// the fixed icon markup below which contains no document data.

type Attrs = Record<string, string | number | boolean | null | undefined>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (k === "text") el.textContent = String(v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

/** Fixed 20×20 hairline icons for the tool tray (static markup, no document data). */
const ICONS: Record<string, string> = {
  select: '<path d="M5 3 L5 16 L8.6 12.6 L11 17.5 L13 16.6 L10.7 11.8 L15.5 11.5 Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="miter"/>',
  hand: '<path d="M6 10 V5.5 a1.2 1.2 0 0 1 2.4 0 V9 M8.4 9 V4 a1.2 1.2 0 0 1 2.4 0 V9 M10.8 9 V4.6 a1.2 1.2 0 0 1 2.4 0 V9.5 M13.2 9.5 V6.6 a1.2 1.2 0 0 1 2.4 0 V12 c0 3 -2 5 -5 5 h-1 c-2 0 -3 -1 -4 -2.6 L3.6 11 a1.2 1.2 0 0 1 2 -1.2 L6 10.4" fill="none" stroke="currentColor" stroke-width="1.1"/>',
  box: '<rect x="3.5" y="5.5" width="13" height="9" fill="none" stroke="currentColor" stroke-width="1.2"/>',
  note: '<path d="M3.5 3.5 H16.5 V12.5 L12.5 16.5 H3.5 Z M12.5 16.5 V12.5 H16.5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M6 7 H14 M6 9.5 H12 M6 12 H10" stroke="currentColor" stroke-width="1"/>',
  code: '<path d="M7.5 5.5 L3.5 10 L7.5 14.5 M12.5 5.5 L16.5 10 L12.5 14.5 M11 4.5 L9 15.5" fill="none" stroke="currentColor" stroke-width="1.2"/>',
  frame: '<path d="M3.5 6.5 H16.5 V16.5 H3.5 Z" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="3.5" y="3.5" width="7" height="3" fill="currentColor"/>',
  text: '<path d="M4.5 5.5 V4 H15.5 V5.5 M10 4 V16 M7.5 16 H12.5" fill="none" stroke="currentColor" stroke-width="1.3"/>',
  connector: '<rect x="2.5" y="3.5" width="5" height="4" fill="none" stroke="currentColor" stroke-width="1.1"/><rect x="12.5" y="12.5" width="5" height="4" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M7.5 5.5 H10 V14.5 H12.2" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M10.6 12.7 L12.6 14.5 L10.6 16.3" fill="none" stroke="currentColor" stroke-width="1.1"/>',
  image: '<rect x="3.5" y="4.5" width="13" height="11" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M3.5 13.5 L8 9 L11 12 L13 10 L16.5 13.5" fill="none" stroke="currentColor" stroke-width="1.1"/><circle cx="12.5" cy="7.5" r="1.2" fill="none" stroke="currentColor"/>',
  lifeline: '<rect x="5.5" y="2.5" width="9" height="5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M10 8 V17.5" stroke="currentColor" stroke-width="1.1" stroke-dasharray="2 1.6"/>',
  eye: '<path d="M2.5 10 C5 6 15 6 17.5 10 C15 14 5 14 2.5 10 Z" fill="none" stroke="currentColor" stroke-width="1.1"/><circle cx="10" cy="10" r="2.2" fill="currentColor"/>',
  "eye-off": '<path d="M2.5 10 C5 6 15 6 17.5 10 C15 14 5 14 2.5 10 Z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="2 1.5"/><path d="M4 16 L16 4" stroke="currentColor" stroke-width="1.2"/>',
  lock: '<rect x="5" y="9" width="10" height="7.5" fill="currentColor"/><path d="M7 9 V6.5 a3 3 0 0 1 6 0 V9" fill="none" stroke="currentColor" stroke-width="1.3"/>',
  unlock: '<rect x="5" y="9" width="10" height="7.5" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M7 9 V6.5 a3 3 0 0 1 6 0" fill="none" stroke="currentColor" stroke-width="1.1"/>',
  up: '<path d="M10 4.5 V15.5 M5.5 9 L10 4.5 L14.5 9" fill="none" stroke="currentColor" stroke-width="1.2"/>',
  down: '<path d="M10 4.5 V15.5 M5.5 11 L10 15.5 L14.5 11" fill="none" stroke="currentColor" stroke-width="1.2"/>',
  plus: '<path d="M10 4 V16 M4 10 H16" stroke="currentColor" stroke-width="1.3"/>',
  minus: '<path d="M4 10 H16" stroke="currentColor" stroke-width="1.3"/>',
  trash: '<path d="M4.5 6 H15.5 M8 6 V4 H12 V6 M6 6 L6.8 16.5 H13.2 L14 6" fill="none" stroke="currentColor" stroke-width="1.1"/>',
  close: '<path d="M5 5 L15 15 M15 5 L5 15" stroke="currentColor" stroke-width="1.3"/>',
};

export function icon(name: string): SVGSVGElement {
  const wrap = document.createElement("span");
  // Static markup from the table above only.
  wrap.innerHTML = `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">${ICONS[name] ?? ""}</svg>`;
  return wrap.firstElementChild as SVGSVGElement;
}

export function button(label: string, opts: { icon?: string; title?: string; className?: string; pressed?: boolean; onClick?: (e: MouseEvent) => void; text?: string } = {}): HTMLButtonElement {
  const b = h("button", { type: "button", class: opts.className ?? "btn", "aria-label": label, title: opts.title ?? label });
  if (opts.icon) b.append(icon(opts.icon));
  if (opts.text !== undefined) b.append(h("span", { class: "btn-text" }, opts.text));
  if (opts.pressed !== undefined) b.setAttribute("aria-pressed", String(opts.pressed));
  if (opts.onClick) b.addEventListener("click", opts.onClick);
  return b;
}

/** Triggers a download of `data` as a file (works from file:// too). */
export function download(name: string, data: Blob): void {
  const url = URL.createObjectURL(data);
  const a = h("a", { href: url, download: name });
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Opens a file picker; resolves with the chosen file or null. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept });
    input.style.display = "none";
    document.body.append(input);
    let done = false;
    const finish = (f: File | null) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(f);
    };
    input.addEventListener("change", () => finish(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => finish(null));
    input.click();
  });
}

export function slugify(title: string): string {
  const s = title
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .slice(0, 60);
  return s || "drawing";
}
