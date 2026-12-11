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
