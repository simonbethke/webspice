/**
 * Lazy WASM loader: loads the glue module and the wasm binary at runtime
 * relative to the site root (document.baseURI) and initializes exactly once.
 *
 * The glue is deliberately NOT bundled (dynamic import of a
 * runtime URL): this keeps the binary URL stable at
 * `<site>/wasm/wasm_bg.wasm`, independent of the bundle location.
 *
 * The long-running simulation (`simulate_op_progress`, Task 50)
 * additionally runs in a module worker (blob URL) that imports the same
 * runtime URLs, so the main thread stays responsive (UI + simulation
 * dialog live timer + progress samples). If workers are unavailable, the
 * call falls back to the main thread.
 */

import { SimProgress } from './types/sim';

interface WasmApi {
  parse: (bytes: Uint8Array | number[]) => string;
  parse_asy: (bytes: Uint8Array | number[]) => string;
  simulate_op: (netlist: string) => string;
  simulate_op_collect: (netlist: string) => string;
  simulate_op_progress: (
    netlist: string,
    onProgress: (time: number, tstop: number, points: number) => void,
  ) => string;
}

interface WasmModule extends WasmApi {
  default?: (input?: unknown) => Promise<unknown>;
}

let ready: Promise<WasmApi> | null = null;

function resolveUrl(pathName: string): string {
  const base = typeof document !== 'undefined' ? document.baseURI : 'http://localhost:8080/';
  return new URL(pathName, base).href;
}

/* ------------------------------------------------------------------ *
 * Simulation worker: `simulate_op_progress` runs off the main thread *
 * ------------------------------------------------------------------ */

interface WorkerReply {
  ok: boolean;
  id?: number;
  json?: string;
  /** Intermediate progress message (Task 50): the run stays pending. */
  progress?: SimProgress;
  /** Fail-fast error (Task 50): a single `simulation: …` string. */
  error?: string;
}

interface PendingRun {
  resolve: (json: string) => void;
  reject: (err: unknown) => void;
  /** Forwards progress samples while the run is pending (Task 50). */
  onProgress?: (progress: SimProgress) => void;
}

/** Shared simulation worker (one per page; the WASM init is cached inside). */
let simWorker: Worker | null = null;
/** Set when worker creation failed — future runs use the main thread. */
let simWorkerUnavailable = false;
let simWorkerSeq = 0;
const pendingSimRuns = new Map<number, PendingRun>();

/**
 * Worker source: statically imports the runtime glue and initializes it
 * with the explicit binary URL (same contract as [`ensureWasm`]); runs
 * `simulate_op_progress` (Task 50) and posts the result back, echoing
 * the request id. Every `.tran` progress sample is forwarded as an
 * intermediate `{ ok: true, id, progress }` message (the run stays
 * pending); errors are fail-fast single `simulation: …` strings. Plain
 * JS on purpose — the string passes through the bundler unchanged and
 * becomes the blob script.
 */
function simWorkerSource(glueUrl: string, wasmUrl: string): string {
  return [
    `import * as sim from ${JSON.stringify(glueUrl)};`,
    'let ready = null;',
    'self.onmessage = async (event) => {',
    '  const { id, netlist } = event.data || {};',
    '  try {',
    '    if (ready === null) {',
    `      ready = sim.default({ module_or_path: ${JSON.stringify(wasmUrl)} });`,
    '    }',
    '    await ready;',
    '    const json = sim.simulate_op_progress(netlist, (time, tstop, points) => {',
    '      self.postMessage({ ok: true, id, progress: { time, tstop, points } });',
    '    });',
    '    self.postMessage({ ok: true, id, json });',
    '  } catch (err) {',
    '    self.postMessage({ ok: false, id, error: String((err && err.message) || err) });',
    '  }',
    '};',
  ].join('\n');
}

/** Lazily creates the shared simulation worker (null = use main thread). */
function ensureSimWorker(): Worker | null {
  if (simWorkerUnavailable) return null;
  if (simWorker !== null) return simWorker;
  if (typeof Worker === 'undefined') return null;
  try {
    const source = simWorkerSource(
      resolveUrl('wasm/wasm.js'),
      resolveUrl('wasm/wasm_bg.wasm'),
    );
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    simWorker = new Worker(url, { type: 'module' });
    simWorker.onmessage = (event: MessageEvent) => {
      const reply = event.data as WorkerReply | undefined;
      if (reply === undefined || typeof reply.id !== 'number') return;
      const run = pendingSimRuns.get(reply.id);
      if (run === undefined) return;
      // Intermediate progress message (Task 50): forward it, the run
      // stays pending until the final `{ ok: true, json }` arrives.
      if (reply.progress !== undefined) {
        run.onProgress?.(reply.progress);
        return;
      }
      pendingSimRuns.delete(reply.id);
      if (reply.ok === true && typeof reply.json === 'string') {
        run.resolve(reply.json);
      } else {
        run.reject(reply.error ?? 'simulation failed');
      }
    };
    simWorker.onerror = () => {
      // Worker-level failure (e. g. the glue module not loadable): fail
      // the pending runs; the next run creates a fresh worker.
      const runs = [...pendingSimRuns.values()];
      pendingSimRuns.clear();
      simWorker?.terminate();
      simWorker = null;
      const err = new Error('simulation worker failed');
      for (const run of runs) run.reject(err);
    };
  } catch {
    simWorkerUnavailable = true;
    simWorker = null;
  }
  return simWorker;
}

/** Loads + initializes the WASM API exactly once (cached). */
export function ensureWasm(): Promise<WasmApi> {
  if (ready === null) {
    ready = (async () => {
      const mod = (await import(/* @vite-ignore */ resolveUrl('wasm/wasm.js'))) as WasmModule;
      const init = mod.default ?? (mod as unknown as () => Promise<unknown>);
      await init({ module_or_path: resolveUrl('wasm/wasm_bg.wasm') });
      return mod;
    })();
  }
  return ready;
}

/**
 * Parses the bytes of an `.asc` file and returns the schematic
 * as a JSON string (root object, fields per `types/ast.ts`).
 */
export function parseAsc(bytes: Uint8Array | number[]): Promise<string> {
  return ensureWasm().then((api) => api.parse(bytes));
}

/**
 * Parses the bytes of an `.asy` file (LTspice symbol definition) and
 * returns the `AsySymbol` as a JSON string (fields per `types/ast.ts`);
 * errors throw the `Display` string from the WASM side (e. g. `line 5: …`).
 */
export function parseAsy(bytes: Uint8Array | number[]): Promise<string> {
  return ensureWasm().then((api) => api.parse_asy(bytes));
}

/**
 * Runs the `.op` simulation of a SPICE netlist (Task 33) and
 * returns the `SimulationResult` as a JSON string (fields per
 * `types/sim.ts`); errors throw the `Display` string from the WASM
 * side (starts with `simulation: …`).
 */
export function simulateOp(netlist: string): Promise<string> {
  return ensureWasm().then((api) => api.simulate_op(netlist));
}

/**
 * Runs the simulation with rgspice R22 transient progress reporting
 * (Task 50); success JSON is identical to [`simulateOp`]. `onProgress`
 * receives every `.tran` progress sample as `{ time, tstop, points }`
 * (first at t = 0, then ≥ 1 % of `Tstop` apart, ≤ 101 samples; `.op`
 * decks never fire it). Errors are fail-fast: a single `simulation: …`
 * string (Task 50 user decision — the Task-40 multi-error array is gone
 * for the run path).
 *
 * Runs in the simulation worker (see „Simulation worker" above) so the
 * main thread stays responsive; falls back to the synchronous
 * main-thread call when workers are unavailable (the callback then
 * fires during the blocking run).
 */
export function simulateOpProgress(
  netlist: string,
  onProgress?: (progress: SimProgress) => void,
): Promise<string> {
  const worker = ensureSimWorker();
  if (worker === null) {
    return ensureWasm().then((api) =>
      api.simulate_op_progress(netlist, (time, tstop, points) => {
        onProgress?.({ time, tstop, points });
      }),
    );
  }
  const id = ++simWorkerSeq;
  return new Promise<string>((resolve, reject) => {
    pendingSimRuns.set(id, { resolve, reject, onProgress });
    try {
      worker.postMessage({ id, netlist });
    } catch (err) {
      pendingSimRuns.delete(id);
      reject(err);
    }
  });
}
