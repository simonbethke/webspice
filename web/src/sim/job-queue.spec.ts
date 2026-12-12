/**
 * Unit tests for the simulation job queue (Task 52; docs „Asynchrone
 * Simulations-Aufträge (Task 52)" → „Job queue" + „Required test
 * cases" → „Ab Task 52").
 *
 * `job-queue.ts` is PURE (no DOM, no I/O): direct tests with an
 * injected `run` function (deferred promises for the held runs) and
 * synthetic schematics/netlists.
 */

import { JobQueue } from './job-queue';
import type { JobRunner } from './job-queue';
import type { SimJob, SimProgress, SimulationResult } from '../types/sim';
import type { Schematic } from '../types/ast';

/** Minimal synthetic schematic (the queue treats it as an opaque value). */
function snapshot(marker: string): Schematic {
  return {
    version: null,
    sheet: null,
    wires: [],
    flags: [],
    bustaps: [],
    symbols: [],
    texts: [],
    graphics: [],
    extras: [`; ${marker}`],
  };
}

/** Minimal synthetic result. */
function result(wave: string, value: number): SimulationResult {
  return {
    title: null,
    times: [0],
    waveforms: [{ name: wave, points: [value] }],
    warnings: [],
  };
}

/** A deferred run promise (the test resolves/rejects it by hand). */
interface DeferredRun {
  runner: JobRunner;
  /** Netlists handed to the runner, in call order. */
  calls: string[];
  /** Fires a progress sample on the `index`-th run call. */
  progress(index: number, sample: SimProgress): void;
  resolve(index: number, result: SimulationResult): void;
  reject(index: number, error: unknown): void;
}

function deferredRun(): DeferredRun {
  const calls: string[] = [];
  const resolvers: Array<(r: SimulationResult) => void> = [];
  const rejecters: Array<(e: unknown) => void> = [];
  const onProgress: Array<(p: SimProgress) => void> = [];
  const runner: JobRunner = (netlist, emit) =>
    new Promise<SimulationResult>((resolve, reject) => {
      calls.push(netlist);
      resolvers.push(resolve);
      rejecters.push(reject);
      onProgress.push(emit);
    });
  return {
    runner,
    calls,
    progress: (index, sample) => onProgress[index]?.(sample),
    resolve: (index, r) => resolvers[index]?.(r),
    reject: (index, e) => rejecters[index]?.(e),
  };
}

describe('JobQueue', () => {
  it('stores the submitted fields (id, createdAt, netlist, snapshot)', () => {
    const deferred = deferredRun();
    const queue = new JobQueue(deferred.runner);
    const snap = snapshot('a');
    const job = queue.submit('V1 1 0 5', snap);
    expect(job.id).toBe('job-1');
    expect(typeof job.createdAt).toBe('number');
    expect(job.createdAt).toBeGreaterThan(0);
    expect(job.netlist).toBe('V1 1 0 5');
    expect(job.snapshot).toBe(snap);
    // The pump starts the job synchronously (queue idle) → `running`.
    expect(job.status).toBe('running');
    expect(queue.jobs).toHaveLength(1);
    expect(queue.jobs[0]).toBe(job);
  });

  it('assigns increasing ids (job-<n>, submission counter)', () => {
    const deferred = deferredRun();
    const queue = new JobQueue(deferred.runner);
    const first = queue.submit('nl-1', snapshot('a'));
    const second = queue.submit('nl-2', snapshot('b'));
    expect(first.id).toBe('job-1');
    expect(second.id).toBe('job-2');
  });

  it('status transition: queued → running → done (result attached)', async () => {
    const deferred = deferredRun();
    const queue = new JobQueue(deferred.runner);
    const job = queue.submit('V1 1 0 5', snapshot('a'));
    expect(job.status).toBe('running'); // pump starts immediately (queue idle)
    const done = result('v(1)', 5);
    deferred.resolve(0, done);
    await Promise.resolve();
    expect(job.status).toBe('done');
    expect(job.result).toBe(done);
    expect(job.error).toBeUndefined();
  });

  it('status transition: queued → running → error (message attached)', async () => {
    const deferred = deferredRun();
    const queue = new JobQueue(deferred.runner);
    const job = queue.submit('V1 1 0 5', snapshot('a'));
    deferred.reject(0, 'simulation: no analysis specified');
    await Promise.resolve();
    expect(job.status).toBe('error');
    expect(job.error).toBe('simulation: no analysis specified');
    expect(job.result).toBeUndefined();
  });

  it('FIFO: submits run in submission order, one at a time', async () => {
    const deferred = deferredRun();
    const queue = new JobQueue(deferred.runner);
    const first = queue.submit('nl-1', snapshot('a'));
    const second = queue.submit('nl-2', snapshot('b'));
    const third = queue.submit('nl-3', snapshot('c'));
    // Only the first job runs; the rest stay queued.
    expect(first.status).toBe('running');
    expect(second.status).toBe('queued');
    expect(third.status).toBe('queued');
    expect(deferred.calls).toEqual(['nl-1']);
    // Finish the first → the second starts (FIFO).
    deferred.resolve(0, result('v(1)', 1));
    await Promise.resolve();
    expect(first.status).toBe('done');
    expect(second.status).toBe('running');
    expect(deferred.calls).toEqual(['nl-1', 'nl-2']);
    deferred.resolve(1, result('v(1)', 2));
    await Promise.resolve();
    expect(third.status).toBe('running');
    expect(deferred.calls).toEqual(['nl-1', 'nl-2', 'nl-3']);
  });

  it('a failing job does not block the queue (the next job still runs)', async () => {
    const deferred = deferredRun();
    const queue = new JobQueue(deferred.runner);
    const first = queue.submit('nl-1', snapshot('a'));
    const second = queue.submit('nl-2', snapshot('b'));
    deferred.reject(0, 'simulation: broken deck');
    await Promise.resolve();
    expect(first.status).toBe('error');
    expect(second.status).toBe('running');
    deferred.resolve(1, result('v(1)', 42));
    await Promise.resolve();
    expect(second.status).toBe('done');
    expect(second.result?.waveforms[0]?.points[0]).toBe(42);
  });

  it('multiple submits while running all queue up', () => {
    const deferred = deferredRun();
    const queue = new JobQueue(deferred.runner);
    queue.submit('nl-1', snapshot('a'));
    queue.submit('nl-2', snapshot('b'));
    queue.submit('nl-3', snapshot('c'));
    queue.submit('nl-4', snapshot('d'));
    expect(queue.jobs.map((job) => job.status)).toEqual([
      'running',
      'queued',
      'queued',
      'queued',
    ]);
  });

  it('progress is forwarded per job (onJobProgress with the running job id)', () => {
    const deferred = deferredRun();
    const seen: Array<{ jobId: string; progress: SimProgress }> = [];
    const queue = new JobQueue(deferred.runner, {
      onJobProgress: (jobId, progress) => seen.push({ jobId, progress }),
    });
    const first = queue.submit('nl-1', snapshot('a'));
    queue.submit('nl-2', snapshot('b'));
    const sample: SimProgress = { time: 0.001, tstop: 0.01, points: 2 };
    deferred.progress(0, sample);
    expect(seen).toEqual([{ jobId: first.id, progress: sample }]);
  });

  it('onChange fires on every state change', () => {
    const deferred = deferredRun();
    const snapshots: SimJob[][] = [];
    const queue = new JobQueue(deferred.runner, {
      // Copy the job objects at callback time (the queue mutates them
      // in place; the callback sees the state at the moment of the change).
      onChange: (jobs) => snapshots.push(jobs.map((job) => ({ ...job }))),
    });
    const job = queue.submit('nl-1', snapshot('a'));
    // submit → queued (1st), pump → running (2nd).
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]?.[0]?.status).toBe('queued');
    expect(snapshots[1]?.[0]?.status).toBe('running');
    deferred.resolve(0, result('v(1)', 5));
    return Promise.resolve().then(() => {
      // done → 3rd change.
      expect(snapshots).toHaveLength(3);
      expect(snapshots[2]?.[0]?.status).toBe('done');
      expect(job.status).toBe('done');
    });
  });

  it('a throwing onChange callback does not break the queue', async () => {
    const deferred = deferredRun();
    const queue = new JobQueue(deferred.runner, {
      onChange: () => {
        throw new Error('callback error');
      },
    });
    const job = queue.submit('nl-1', snapshot('a'));
    expect(job.status).toBe('running');
    deferred.resolve(0, result('v(1)', 5));
    await Promise.resolve();
    expect(job.status).toBe('done');
  });
});