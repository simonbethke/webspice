/**
 * Unit tests for the worker-backed `simulateOpProgress` (`wasm.ts`).
 *
 * jsdom has no `Worker`: a fake worker class is injected into
 * `globalThis` and replies with canned messages — the real WASM is
 * never loaded. The module state (the shared worker + the request-id
 * counter) persists across the tests of this file.
 */
import { simulateOpProgress } from './wasm';
import type { SimProgress } from './types/sim';

// jsdom may not implement `URL.createObjectURL`; the worker path only
// needs it to produce the blob URL handed to the (fake) Worker.
if (typeof URL.createObjectURL !== 'function') {
  (URL as unknown as { createObjectURL: () => string }).createObjectURL =
    () => 'blob:webspice-test';
}

/** Minimal `Worker` double: records posts, replies on demand. */
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  posted: Array<{ id?: number; netlist?: string }> = [];
  terminated = false;
  constructor(_url: string, _options?: WorkerOptions) {
    FakeWorker.instances.push(this);
  }
  postMessage(message: { id?: number; netlist?: string }): void {
    this.posted.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  /** Test helper: deliver a reply like the worker would. */
  reply(message: unknown): void {
    this.onmessage?.({ data: message } as MessageEvent);
  }
  /** Test helper: fire the worker-level `error` event. */
  fail(): void {
    this.onerror?.({ message: 'module load failed' } as ErrorEvent);
  }
}

function setWorkerConstructor(value: unknown): void {
  (globalThis as { Worker?: unknown }).Worker = value;
}

function lastWorker(): FakeWorker {
  return FakeWorker.instances[FakeWorker.instances.length - 1];
}

describe('simulateOpProgress (simulation worker)', () => {
  beforeEach(() => {
    // NOTE: the worker is module state shared across the tests (that is
    // the point) — `instances` must NOT be reset, `lastWorker()` then
    // always finds the worker the module currently holds.
    setWorkerConstructor(FakeWorker);
  });

  afterAll(() => {
    setWorkerConstructor(undefined);
  });

  it('posts {id, netlist} to the blob module worker and resolves on {ok, json}', async () => {
    const run = simulateOpProgress('webspice\nV1 1 0 5\n.tran 0 1m');
    const worker = lastWorker();
    expect(worker).toBeDefined();
    expect(worker.posted).toHaveLength(1);
    expect(worker.posted[0].netlist).toBe('webspice\nV1 1 0 5\n.tran 0 1m');
    expect(typeof worker.posted[0].id).toBe('number');
    worker.reply({ ok: true, id: worker.posted[0].id, json: '{"title":null}' });
    await expect(run).resolves.toBe('{"title":null}');
  });

  it('progress replies forward to onProgress; the run stays pending', async () => {
    const samples: SimProgress[] = [];
    const run = simulateOpProgress('nl-tran', (p) => samples.push(p));
    const worker = lastWorker();
    const id = worker.posted[worker.posted.length - 1].id;
    // Intermediate samples (rgspice R22 contract: first at t = 0).
    worker.reply({ ok: true, id, progress: { time: 0, tstop: 1e-3, points: 0 } });
    worker.reply({ ok: true, id, progress: { time: 5e-4, tstop: 1e-3, points: 50 } });
    // The run is still pending — no resolution yet.
    expect(samples).toEqual([
      { time: 0, tstop: 1e-3, points: 0 },
      { time: 5e-4, tstop: 1e-3, points: 50 },
    ]);
    let settled = false;
    void run.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    // The final message resolves it.
    worker.reply({ ok: true, id, json: 'OK' });
    await expect(run).resolves.toBe('OK');
  });

  it('rejects with the single fail-fast error string', async () => {
    const run = simulateOpProgress('bad deck');
    const worker = lastWorker();
    const msg = worker.posted[worker.posted.length - 1];
    worker.reply({ ok: false, id: msg.id, error: 'simulation: no analysis' });
    await expect(run).rejects.toBe('simulation: no analysis');
  });

  it('worker error event: pending run rejects, next run recreates the worker', async () => {
    const first = simulateOpProgress('nl-1');
    const worker = lastWorker();
    worker.fail();
    await expect(first).rejects.toThrow('simulation worker failed');
    expect(worker.terminated).toBe(true);
    // A fresh worker serves the next run (the old one is gone).
    const second = simulateOpProgress('nl-2');
    const worker2 = lastWorker();
    expect(worker2).not.toBe(worker);
    expect(worker2.posted).toHaveLength(1);
    expect(worker2.posted[0].netlist).toBe('nl-2');
    worker2.reply({ ok: true, id: worker2.posted[0].id, json: 'OK' });
    await expect(second).resolves.toBe('OK');
  });

  it('overlapping runs resolve independently by id (out-of-order replies)', async () => {
    const a = simulateOpProgress('nl-a');
    const b = simulateOpProgress('nl-b');
    const worker = lastWorker();
    const last = worker.posted.slice(-2);
    expect(last.map((m) => m.netlist)).toEqual(['nl-a', 'nl-b']);
    const [idA, idB] = last.map((m) => m.id);
    worker.reply({ ok: true, id: idB, json: 'B' });
    worker.reply({ ok: true, id: idA, json: 'A' });
    await expect(a).resolves.toBe('A');
    await expect(b).resolves.toBe('B');
  });

  it('progress of an already-settled run is ignored (stale id)', async () => {
    const run = simulateOpProgress('nl-x');
    const worker = lastWorker();
    const id = worker.posted[worker.posted.length - 1].id;
    worker.reply({ ok: true, id, json: 'X' });
    await expect(run).resolves.toBe('X');
    // A late progress message for the settled id must not throw.
    const samples: SimProgress[] = [];
    void samples;
    worker.reply({ ok: true, id, progress: { time: 1, tstop: 2, points: 3 } });
  });

  it('no Worker (test env / old browser): falls back to the main-thread path', async () => {
    // Clear the shared worker first (its error path resets the module
    // state), then remove the constructor: the next run must take the
    // main-thread path (an existing worker would keep being reused).
    lastWorker().fail();
    setWorkerConstructor(undefined);
    // The fallback resolves via `ensureWasm` — the runtime glue URL does
    // not exist in the test environment, so the call rejects there.
    await expect(simulateOpProgress('nl')).rejects.toThrow();
  });
});