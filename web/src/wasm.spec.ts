/**
 * Unit tests for the worker-backed `simulateOpCollect` (`wasm.ts`).
 *
 * jsdom has no `Worker`: a fake worker class is injected into
 * `globalThis` and replies with canned messages — the real WASM is
 * never loaded. The module state (the shared worker + the request-id
 * counter) persists across the tests of this file.
 */
import { simulateOpCollect } from './wasm';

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

describe('simulateOpCollect (simulation worker)', () => {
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
    const run = simulateOpCollect('V1 1 0 5\n.op');
    const worker = lastWorker();
    expect(worker).toBeDefined();
    expect(worker.posted).toHaveLength(1);
    expect(worker.posted[0].netlist).toBe('V1 1 0 5\n.op');
    expect(typeof worker.posted[0].id).toBe('number');
    worker.reply({ ok: true, id: worker.posted[0].id, json: '{"title":null}' });
    await expect(run).resolves.toBe('{"title":null}');
  });

  it('rejects with the errors array (error contract)', async () => {
    const run = simulateOpCollect('bad deck');
    const worker = lastWorker();
    const msg = worker.posted[worker.posted.length - 1];
    worker.reply({ ok: false, id: msg.id, errors: ['simulation: a', 'simulation: b'] });
    await expect(run).rejects.toEqual(['simulation: a', 'simulation: b']);
  });

  it('worker error event: pending run rejects, next run recreates the worker', async () => {
    const first = simulateOpCollect('nl-1');
    const worker = lastWorker();
    worker.fail();
    await expect(first).rejects.toThrow('simulation worker failed');
    expect(worker.terminated).toBe(true);
    // A fresh worker serves the next run (the old one is gone).
    const second = simulateOpCollect('nl-2');
    const worker2 = lastWorker();
    expect(worker2).not.toBe(worker);
    expect(worker2.posted).toHaveLength(1);
    expect(worker2.posted[0].netlist).toBe('nl-2');
    worker2.reply({ ok: true, id: worker2.posted[0].id, json: 'OK' });
    await expect(second).resolves.toBe('OK');
  });

  it('overlapping runs resolve independently by id (out-of-order replies)', async () => {
    const a = simulateOpCollect('nl-a');
    const b = simulateOpCollect('nl-b');
    const worker = lastWorker();
    const last = worker.posted.slice(-2);
    expect(last.map((m) => m.netlist)).toEqual(['nl-a', 'nl-b']);
    const [idA, idB] = last.map((m) => m.id);
    worker.reply({ ok: true, id: idB, json: 'B' });
    worker.reply({ ok: true, id: idA, json: 'A' });
    await expect(a).resolves.toBe('A');
    await expect(b).resolves.toBe('B');
  });

  it('no Worker (test env / old browser): falls back to the main-thread path', async () => {
    // Clear the shared worker first (its error path resets the module
    // state), then remove the constructor: the next run must take the
    // main-thread path (an existing worker would keep being reused).
    lastWorker().fail();
    setWorkerConstructor(undefined);
    // The fallback resolves via `ensureWasm` — the runtime glue URL does
    // not exist in the test environment, so the call rejects there.
    await expect(simulateOpCollect('nl')).rejects.toThrow();
  });
});