import type { Schematic } from './ast';

/**
 * TypeScript mirror of the rgspice simulation JSON contract (Task 33).
 * Corresponds exactly to the serialization fields of `simulate_op`
 * (docs "Simulation (Task 33)" → "JSON contract `SimulationResult`").
 */

/** One result waveform; for `.op` exactly one sample in `points`. */
export interface Waveform {
  /** Waveform name, e. g. `v(2)` (node voltage) or `i(R1)` (component/source current). */
  name: string;
  /** Samples; for `.op` exactly one entry. */
  points: number[];
}

/** Result of the simulation (WASM function `simulate_op`; since Task 47 also `.tran` decks). */
export interface SimulationResult {
  /** Netlist title (`*` comment), `null` if not present. */
  title: string | null;
  /** Time stamp per sample (Task 47): `.tran` → the transient time points, `.op` → `[0.0]`. */
  times: number[];
  /** First all `v(<node>)` (order of appearance, incl. `v(0)`), then all `i(<name>)` (netlist order). */
  waveforms: Waveform[];
  /** Non-blocking hints; empty on a clean run. */
  warnings: string[];
}

/**
 * One `.tran` progress sample (Task 50, rgspice R22): the simulation
 * worker forwards each sample as `{ ok: true, id, progress }` (the run
 * stays pending). `time` is the simulated time (seconds), `tstop` the
 * deck's `Tstop` (constant for the run), `points` the timepoints dumped
 * so far. Docs „Simulation (Task 33)" → „Runs in a Web Worker".
 */
export interface SimProgress {
  /** Simulated time of the sample (seconds); first sample is 0. */
  time: number;
  /** The deck's `Tstop` (seconds) — constant for the whole run. */
  tstop: number;
  /** Timepoints dumped so far. */
  points: number;
}

/**
 * Job lifecycle status (Task 52): submitted → `queued`, picked up by the
 * queue → `running`, finished with a result → `done`, finished with an
 * error → `error` (docs "Asynchrone Simulations-Aufträge (Task 52)").
 */
export type SimJobStatus = 'queued' | 'running' | 'done' | 'error';

/**
 * One asynchronous simulation job (Task 52; RAM only — the history is
 * lost on reload). `netlist` is generated at submit time; `snapshot` is
 * a **deep copy** of the schematic AST at job time (read-only, decoupled
 * from the live drawing); exactly one of `result`/`error` is set once
 * the job is finished.
 */
export interface SimJob {
  /** Unique job id (`job-<n>`, submission counter). */
  id: string;
  /** Submission timestamp (`Date.now()`, milliseconds). */
  createdAt: number;
  /** Current lifecycle status. */
  status: SimJobStatus;
  /** The SPICE netlist to run (generated at submit time). */
  netlist: string;
  /** Deep-copied schematic AST at job time (read-only snapshot). */
  snapshot: Schematic;
  /** Simulation result — set when `status === 'done'`. */
  result?: SimulationResult;
  /** Fail-fast error string (`simulation: …`) — set when `status === 'error'`. */
  error?: string;
}
