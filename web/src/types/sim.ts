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
