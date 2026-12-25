// The Mermaid worker's protocol and the page's job runner (src/ui/mermaid-jobs.ts), with fake workers that
// answer with the same runImportJob() the real worker runs. The real worker in Chrome is exercised by the
// end-to-end tests ("Mermaid import").

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MermaidError } from "../../src/core/mermaid/common.ts";
import { importMermaid, type MermaidImport } from "../../src/core/mermaid/index.ts";
import { fromWire, runImportJob, toWire, type FromWorker, type ToWorker } from "../../src/core/mermaid/protocol.ts";
import { ApproxMeasurer, CachedMeasurer } from "../../src/core/text/measure.ts";
import { CancelledError, MermaidJobs, type WorkerLike } from "../../src/ui/mermaid-jobs.ts";

const m = new CachedMeasurer(new ApproxMeasurer());
const A = "flowchart LR\n  A[Load balancer] --> B{{Gateway}}\n  B -->|REST| C[(Orders DB)]";
const B = "flowchart TD\n  X --> Y\n  Y --> Z";
const BAD = "flowchart TD\n  A --> B ]";

/** A plain chain of `n` nodes: dagre recurses along it, so a long one runs out of stack. */
const chain = (n: number) => ["flowchart TD", ...Array.from({ length: n - 1 }, (_, i) => `  n${i} --> n${i + 1}`)].join("\n");

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  onmessageerror: WorkerLike["onmessageerror"] = null;
  readonly received: ToWorker[] = [];
  terminated = false;
  /** Answers every import like the real worker, in a later task. */
  private readonly auto: boolean;
  constructor(auto: boolean) {
    this.auto = auto;
  }
  postMessage(message: ToWorker): void {
    this.received.push(message);
    if (this.auto && message.type === "import") setTimeout(() => this.reply(runImportJob(message.id, message.source, m)), 0);
  }
  reply(message: FromWorker): void {
    if (!this.terminated) this.onmessage?.({ data: message });
  }
  terminate(): void {
    this.terminated = true;
  }
  get imports(): Array<Extract<ToWorker, { type: "import" }>> {
    return this.received.filter((r): r is Extract<ToWorker, { type: "import" }> => r.type === "import");
  }
}

function setup(opts: { auto?: boolean; createWorker?: (() => WorkerLike) | null } = {}) {
  const workers: FakeWorker[] = [];
  const warnings: string[] = [];
  const main: string[] = [];
  const jobs = new MermaidJobs({
    createWorker:
      opts.createWorker === undefined
        ? () => {
            const w = new FakeWorker(opts.auto ?? true);
            workers.push(w);
            return w;
          }
        : opts.createWorker,
    fonts: () => [],
    mainThread: (source) => {
      main.push(source);
      return importMermaid(source, m);
    },
    warn: (w) => warnings.push(w),
  });
  return { jobs, workers, warnings, main };
}

const shape = (r: MermaidImport) => ({ kind: r.kind, stats: r.stats, bounds: r.bounds, nodes: r.fragment.nodes.map((n) => [n.id, n.x, n.y, n.w, n.h, n.text]) });

describe("Mermaid worker protocol", () => {
  it("answers with the import, or with the error as data that is built again with its line and column", () => {
    const ok = runImportJob(7, A, m);
    assert.equal(ok.type, "result");
    assert.ok(ok.type === "result" && ok.ok && ok.id === 7);
    assert.deepEqual(shape(ok.result), shape(importMermaid(A, m)));
    const bad = runImportJob(8, BAD, m);
    assert.ok(bad.type === "result" && !bad.ok);
    const err = fromWire(bad.error);
    assert.ok(err instanceof MermaidError);
    assert.equal(err.line, 2);
    assert.equal(err.column, 11);
    assert.throws(() => importMermaid(BAD, m), (e: unknown) => e instanceof MermaidError && e.message === err.message);
    // Other errors keep their message; a MermaidError keeps its reason.
    assert.equal(fromWire(toWire(new Error("boom"))).message, "boom");
    assert.equal(new MermaidError(3, 4, "why").reason, "why");
  });

  it("hands a chart back as 'deep' when the layout runs out of stack", () => {
    // In Node a plain chain of 2,999 nodes overflows dagre's recursion (both the nested and the flat try).
    const r = runImportJob(9, chain(2999), m);
    assert.equal(r.type, "deep");
    // The same source on the main thread fails with the layout's own error, as before.
    assert.throws(() => importMermaid(chain(2999), m), /the layout engine could not place this chart/);
  });
});

describe("Mermaid jobs", () => {
  it("lays out in the worker and answers the same source again from the kept result, so Insert reuses the check", async () => {
    const { jobs, workers, main } = setup();
    const first = await jobs.run(A);
    assert.equal(workers.length, 1);
    assert.deepEqual(workers[0]!.received.map((r) => r.type), ["fonts", "import"], "the fonts go first");
    const again = await jobs.run(A);
    assert.equal(again, first, "the same import object");
    assert.equal(workers[0]!.imports.length, 1, "no second job");
    assert.deepEqual(main, []);
    assert.equal(jobs.stats.reused, 1);
    assert.equal(jobs.stats.completed, 1);
  });

  it("joins the running job when the same source is asked for again", async () => {
    const { jobs, workers } = setup({ auto: false });
    const p1 = jobs.run(A);
    const p2 = jobs.run(A);
    assert.equal(p1, p2);
    assert.equal(jobs.stats.joined, 1);
    const w = workers[0]!;
    w.reply(runImportJob(w.imports[0]!.id, A, m));
    assert.equal((await p1).stats.nodes, 3);
    assert.equal(w.imports.length, 1);
  });

  it("stops the running job when another source comes: its worker is terminated, its promise rejects, the new job runs in a new worker", async () => {
    const { jobs, workers } = setup({ auto: false });
    const old = jobs.run(A);
    assert.equal(jobs.busy, true);
    const late = workers[0]!.onmessage; // what the first worker would still call with an answer queued before it stopped
    const next = jobs.run(B);
    await assert.rejects(old, CancelledError);
    assert.equal(workers[0]!.terminated, true, "a running layout cannot be interrupted, so its worker is stopped");
    assert.equal(workers.length, 2);
    assert.deepEqual(workers[1]!.received.map((r) => (r.type === "import" ? r.source : r.type)), ["fonts", B]);
    // An answer from the stopped worker is ignored: it neither settles nor replaces the new job.
    late?.({ data: runImportJob(workers[0]!.imports[0]!.id, A, m) });
    assert.equal(jobs.busy, true);
    workers[1]!.reply(runImportJob(workers[1]!.imports[0]!.id, B, m));
    assert.equal((await next).stats.nodes, 3);
    assert.deepEqual(shape(await next), shape(importMermaid(B, m)));
    assert.equal(jobs.stats.cancelled, 1);
    assert.equal(jobs.stats.workers, 2);
  });

  it("an idle worker is kept for the next job", async () => {
    const { jobs, workers } = setup();
    await jobs.run(A);
    await jobs.run(B);
    assert.equal(workers.length, 1);
    assert.equal(workers[0]!.terminated, false);
    assert.equal(workers[0]!.imports.length, 2);
    jobs.dispose();
    assert.equal(workers[0]!.terminated, true);
  });

  it("rejects with the worker's MermaidError, line and column kept, and keeps that outcome too", async () => {
    const { jobs, workers } = setup();
    await assert.rejects(jobs.run(BAD), (err: unknown) => err instanceof MermaidError && err.line === 2 && err.column === 11);
    await assert.rejects(jobs.run(BAD), MermaidError);
    assert.equal(workers[0]!.imports.length, 1, "the second call is answered from the kept failure");
    assert.equal(jobs.stats.failed, 1);
  });

  it("cancel() rejects the running job; forget() drops the kept result", async () => {
    const { jobs, workers } = setup({ auto: false });
    const p = jobs.run(A);
    jobs.cancel();
    await assert.rejects(p, CancelledError);
    assert.equal(jobs.busy, false);
    jobs.cancel(); // nothing running: nothing happens
    assert.equal(jobs.stats.cancelled, 1);
    const q = jobs.run(A);
    workers[1]!.reply(runImportJob(workers[1]!.imports[0]!.id, A, m));
    await q;
    jobs.forget();
    void jobs.run(A);
    assert.equal(workers[1]!.imports.length, 2, "after forget() the same source runs again");
  });

  it("runs on the main thread where no worker can run", async () => {
    const { jobs, main } = setup({ createWorker: null });
    assert.notEqual(jobs.fallbackReason, null);
    const r = await jobs.run(A);
    assert.equal(r.stats.nodes, 3);
    assert.deepEqual(main, [A]);
    assert.equal(jobs.stats.mainThread, 1);
    assert.equal(jobs.stats.workers, 0);
  });

  it("runs on the main thread, with a warning, when the worker cannot start", async () => {
    const { jobs, main, warnings } = setup({
      createWorker: () => {
        throw new Error("blocked");
      },
    });
    assert.equal((await jobs.run(A)).stats.nodes, 3);
    assert.deepEqual(main, [A]);
    assert.match(warnings.join(" "), /could not start \(blocked\)/);
  });

  it("moves this job and every later one to the main thread when the worker cannot measure text", async () => {
    const { jobs, workers, main } = setup({ auto: false });
    const p = jobs.run(A);
    const w = workers[0]!;
    w.reply({ type: "unavailable", id: w.imports[0]!.id, reason: "this browser cannot load fonts in workers" });
    assert.equal((await p).stats.nodes, 3);
    assert.equal(w.terminated, true);
    assert.equal(jobs.fallbackReason, "this browser cannot load fonts in workers");
    await jobs.run(B);
    assert.deepEqual(main, [A, B]);
    assert.equal(workers.length, 1, "no new worker");
  });

  it("runs a job the worker hands back for its stack on the main thread, and still sends later jobs to the worker", async () => {
    const { jobs, workers, main } = setup({ auto: false });
    const p = jobs.run(A);
    const w = workers[0]!;
    w.reply({ type: "deep", id: w.imports[0]!.id, ms: 3 });
    assert.equal((await p).stats.nodes, 3);
    assert.deepEqual(main, [A]);
    assert.equal(jobs.stats.deep, 1);
    assert.equal(jobs.fallbackReason, null);
    const q = jobs.run(B);
    assert.equal(w.imports.length, 2, "the next job goes to the same worker");
    w.reply(runImportJob(w.imports[1]!.id, B, m));
    assert.equal((await q).stats.nodes, 3);
  });

  it("runs the job on the main thread when the worker stops with an error", async () => {
    const { jobs, workers, main, warnings } = setup({ auto: false });
    const p = jobs.run(A);
    let prevented = false;
    workers[0]!.onerror?.({ message: "out of memory", preventDefault: () => (prevented = true) });
    assert.equal((await p).stats.nodes, 3);
    assert.deepEqual(main, [A]);
    assert.equal(prevented, true, "the error is handled, not reported as uncaught");
    assert.match(warnings.join(" "), /out of memory/);
  });
});
