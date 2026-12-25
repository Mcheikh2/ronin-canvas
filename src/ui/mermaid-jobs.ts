// Runs Mermaid imports in a worker (src/workers/mermaid.worker.ts), so the page keeps responding while dagre
// lays out a large chart. One MermaidJobs runs one job at a time:
//
// - a job for another source stops the job that is running: its worker is terminated (a layout that has
//   started cannot be interrupted) and its promise rejects with CancelledError;
// - a job for the source that is being worked on joins that job;
// - the last outcome is kept, so Insert reuses the drawer's check instead of running the import again.
//
// Where no worker can run (no Worker or OffscreenCanvas, no fonts in workers, a worker that fails to
// start or stops with an error), jobs run on the main thread, as every import did before 0.1.2.

import { fromWire, type FontFaceData, type FromWorker, type ToWorker } from "../core/mermaid/protocol.ts";
import type { MermaidImport } from "../core/mermaid/index.ts";

/** What MermaidJobs needs of a Worker (a fake one in the unit tests). */
export interface WorkerLike {
  postMessage(message: ToWorker): void;
  terminate(): void;
  onmessage: ((e: { data: FromWorker }) => void) | null;
  onerror: ((e: { message?: string; preventDefault?: () => void }) => void) | null;
  onmessageerror: (() => void) | null;
}

/** The promise of a job that a job for another source replaced before it finished. */
export class CancelledError extends Error {
  constructor() {
    super("replaced by a newer import");
    this.name = "CancelledError";
  }
}

export interface MermaidJobsOptions {
  /** Starts a worker; null when this browser cannot run one. */
  createWorker: (() => WorkerLike) | null;
  /** The font files the page loaded, for the worker's text measurement. */
  fonts: () => FontFaceData[];
  /** The same import on the main thread (the fallback). */
  mainThread: (source: string) => MermaidImport;
  warn?: (message: string) => void;
}

export interface MermaidJobStats {
  /** Jobs started: sent to a worker or run on the main thread. */
  started: number;
  completed: number;
  failed: number;
  /** Jobs stopped because a job for another source came. */
  cancelled: number;
  /** Calls answered from the kept outcome, without a job. */
  reused: number;
  /** Calls for the source of the running job, which joined it. */
  joined: number;
  /** Workers started. */
  workers: number;
  /** Jobs run on the main thread. */
  mainThread: number;
  /** Jobs the worker handed back because its stack ran out (run on the main thread). */
  deep: number;
}

type Outcome = { ok: true; result: MermaidImport } | { ok: false; error: Error };

interface Job {
  id: number;
  source: string;
  promise: Promise<MermaidImport>;
  resolve: (result: MermaidImport) => void;
  reject: (error: Error) => void;
}

export class MermaidJobs {
  readonly stats: MermaidJobStats = { started: 0, completed: 0, failed: 0, cancelled: 0, reused: 0, joined: 0, workers: 0, mainThread: 0, deep: 0 };
  /** Why jobs run on the main thread, or null while they run in a worker. */
  fallbackReason: string | null;
  /** Time the worker spent on the last job it finished, in ms. */
  lastWorkerMs: number | null = null;
  private readonly options: MermaidJobsOptions;
  private worker: WorkerLike | null = null;
  private current: Job | null = null;
  private kept: ({ source: string } & Outcome) | null = null;
  private nextId = 1;

  constructor(options: MermaidJobsOptions) {
    this.options = options;
    this.fallbackReason = options.createWorker ? null : "this browser cannot run the import in a worker";
  }

  /** True while a job runs. */
  get busy(): boolean {
    return this.current !== null;
  }

  /**
   * The import of `source`: the kept outcome when it is for the same source, the running job when that is,
   * or a new job, which stops the running one.
   */
  run(source: string): Promise<MermaidImport> {
    const kept = this.kept;
    if (kept && kept.source === source) {
      this.stats.reused++;
      return kept.ok ? Promise.resolve(kept.result) : Promise.reject(kept.error);
    }
    const running = this.current;
    if (running && running.source === source) {
      this.stats.joined++;
      return running.promise;
    }
    this.cancel();
    return this.start(source);
  }

  /** Stops the running job, if any: its promise rejects with CancelledError. */
  cancel(): void {
    const job = this.current;
    if (!job) return;
    this.current = null;
    this.stats.cancelled++;
    this.stopWorker();
    job.reject(new CancelledError());
  }

  /** Forgets the kept outcome (its memory goes back to the page). */
  forget(): void {
    this.kept = null;
  }

  /** Stops everything; a later run() starts a new worker. */
  dispose(): void {
    this.cancel();
    this.stopWorker();
    this.kept = null;
  }

  private start(source: string): Promise<MermaidImport> {
    let resolve!: (result: MermaidImport) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<MermaidImport>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // Callers handle the outcome; a cancelled job nobody waits for must not count as unhandled.
    promise.catch(() => undefined);
    const job: Job = { id: this.nextId++, source, promise, resolve, reject };
    this.current = job;
    this.stats.started++;
    const worker = this.ensureWorker();
    if (worker) worker.postMessage({ type: "import", id: job.id, source });
    else this.runOnMainThread(job);
    return promise;
  }

  private settle(job: Job, outcome: Outcome): void {
    if (this.current !== job) return;
    this.current = null;
    this.kept = { source: job.source, ...outcome };
    if (outcome.ok) {
      this.stats.completed++;
      job.resolve(outcome.result);
    } else {
      this.stats.failed++;
      job.reject(outcome.error);
    }
  }

  private runOnMainThread(job: Job): void {
    this.stats.mainThread++;
    // In a task of its own, as the drawer's check always ran, so the page can paint first.
    setTimeout(() => {
      if (this.current !== job) return;
      let outcome: Outcome;
      try {
        outcome = { ok: true, result: this.options.mainThread(job.source) };
      } catch (err) {
        outcome = { ok: false, error: err instanceof Error ? err : new Error(String(err)) };
      }
      this.settle(job, outcome);
    }, 0);
  }

  private ensureWorker(): WorkerLike | null {
    if (this.worker) return this.worker;
    if (this.fallbackReason !== null || !this.options.createWorker) return null;
    let w: WorkerLike | null = null;
    try {
      const created = this.options.createWorker();
      w = created;
      created.onmessage = (e) => this.onMessage(created, e.data);
      created.onerror = (e) => {
        e.preventDefault?.();
        this.workerFailed(created, `the worker stopped with an error (${e.message || "no message"})`);
      };
      created.onmessageerror = () => this.workerFailed(created, "a message from the worker could not be read");
      created.postMessage({ type: "fonts", faces: this.options.fonts() });
    } catch (err) {
      w?.terminate();
      this.useMainThread(`the worker could not start (${err instanceof Error ? err.message : String(err)})`);
      return null;
    }
    this.worker = w;
    this.stats.workers++;
    return w;
  }

  private onMessage(w: WorkerLike, msg: FromWorker): void {
    if (w !== this.worker) return; // a worker stopped since
    const job = this.current;
    if (!job || msg.id !== job.id) return; // an answer nobody waits for
    if (msg.type === "unavailable") {
      this.workerFailed(w, msg.reason);
      return;
    }
    this.lastWorkerMs = msg.ms;
    if (msg.type === "deep") {
      // This chart needs the page's larger stack; later jobs still go to the worker.
      this.stats.deep++;
      this.runOnMainThread(job);
      return;
    }
    this.settle(job, msg.ok ? { ok: true, result: msg.result } : { ok: false, error: fromWire(msg.error) });
  }

  /** The worker cannot do the job: this job and every later one run on the main thread. */
  private workerFailed(w: WorkerLike, reason: string): void {
    if (w !== this.worker) return;
    this.stopWorker();
    this.useMainThread(reason);
    const job = this.current;
    if (job) this.runOnMainThread(job);
  }

  private useMainThread(reason: string): void {
    this.fallbackReason = reason;
    (this.options.warn ?? ((m) => console.warn(m)))(`Ronin Canvas: Mermaid imports run on the page's main thread from now on: ${reason}.`);
  }

  private stopWorker(): void {
    const w = this.worker;
    if (!w) return;
    this.worker = null;
    w.onmessage = null;
    w.onerror = null;
    w.onmessageerror = null;
    w.terminate();
  }
}
