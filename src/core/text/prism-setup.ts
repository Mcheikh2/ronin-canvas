// Must be imported before "prismjs": stops Prism from highlighting the page on load and from listening for
// worker messages. Ronin Canvas only calls Prism.tokenize on strings.
const g = globalThis as { Prism?: { manual?: boolean; disableWorkerMessageHandler?: boolean } };
g.Prism = { ...(g.Prism ?? {}), manual: true, disableWorkerMessageHandler: true };
export {};
