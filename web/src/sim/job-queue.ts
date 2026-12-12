/**
 * Asynchronous simulation job queue (Task 52; docs „Asynchrone
 * Simulations-Aufträge (Task 52)" → „Job queue"). PURE module (no DOM,
 * no I/O, like `netlist.ts`): a FIFO queue over the simulation service
 * — exactly one job runs at a time (`queued → running → done | error`),
 * the next queued job starts automatically. The `run` function is
 * injected (the app-root adapter calls `simulateOpProgress(netlist,
 * onProgress?)` and parses the result JSON), so the queue stays free
 * of WASM/worker details. RAM only — the history is lost on reload.
 */

import type { SimJob, SimProgress, SimulationResult } from '../types/sim';
import type { Schematic } from '../types/ast';

/**
 * Runs one job's netlist. Resolves with the parsed simulation result;
 * rejects with the fail-fast error string (`simulation: …`). The
 * injected `onProgress` receives every `.tran` progress sample
 * (`.op` decks never fire it).
 */
export type JobRunner = (
  netlist: string,
  onProgress: (progress: SimProgress) => void,
) => Promise<SimulationResult>;

/**
 * Queue callbacks: `onChange` fires after every state change (the
 * app-root re-renders the task bar from it); `onJobProgress` forwards
 * each progress sample with the id of the running job.
 */
export interface JobQueueCallbacks {
  onChange?: (jobs: readonly SimJob[]) => void;
  onJobProgress?: (jobId: string, progress: SimProgress) => void;
}

/**
 * FIFO job queue for simulation runs (Task 52). `submit()` appends a
 * `queued` job and pumps the queue: one job at a time, serially; a
 * finished job (done or error) never blocks the queue — the next
 * queued job starts automatically.
 */
export class JobQueue {
  private readonly jobList: SimJob[] = [];
  private submitCount = 0;
  private running = false;
  private readonly run: JobRunner;
  private readonly callbacks: JobQueueCallbacks;

  constructor(run: JobRunner, callbacks: JobQueueCallbacks = {}) {
    this.run = run;
    this.callbacks = callbacks;
  }

  /** All jobs in submission order (a copy of the internal array). */
  get jobs(): readonly SimJob[] {
    return [...this.jobList];
  }

  /**
   * Submits a job: stores `netlist` + `snapshot` (the caller hands in a
   * deep copy of the AST at job time) as a `queued` job with id
   * `job-<n>` (submission counter) and pumps the queue.
   */
  submit(netlist: string, snapshot: Schematic): SimJob {
    this.submitCount += 1;
    const job: SimJob = {
      id: `job-${this.submitCount}`,
      createdAt: Date.now(),
      status: 'queued',
      netlist,
      snapshot,
    };
    this.jobList.push(job);
    this.emit();
    this.pump();
    return job;
  }

  /**
   * Starts the next queued job if none is running (FIFO: the first
   * `queued` job wins). Called after every submit and after every
   * finished job.
   */
  private pump(): void {
    if (this.running) return;
    const job = this.jobList.find((candidate) => candidate.status === 'queued');
    if (job === undefined) return;
    this.running = true;
    job.status = 'running';
    this.emit();
    this.run(job.netlist, (progress) => {
      this.callbacks.onJobProgress?.(job.id, progress);
    })
      .then(
        (result) => {
          job.result = result;
          job.status = 'done';
          this.settle();
        },
        (error: unknown) => {
          job.error = error instanceof Error ? error.message : String(error);
          job.status = 'error';
          this.settle();
        },
      )
      .catch(() => {
        // Defensive: `settle` never throws (callbacks are user code —
        // guard below); a rejected chain must not surface as an
        // unhandled rejection.
      });
  }

  /** Marks the queue idle, notifies the callbacks, pumps the next job. */
  private settle(): void {
    this.running = false;
    this.emit();
    this.pump();
  }

  /** Fires `onChange` (guarded: a throwing callback must not break the queue). */
  private emit(): void {
    try {
      this.callbacks.onChange?.(this.jobList);
    } catch {
      // Ignore callback errors — the queue state stays consistent.
    }
  }
}