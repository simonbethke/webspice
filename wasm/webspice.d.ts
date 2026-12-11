/* tslint:disable */
/* eslint-disable */

/**
 * Parses `.asc` bytes and returns the [crate::Schematic] as a JSON string.
 *
 * Errors (e.g. `line 3: invalid number …`) are thrown as `Display` strings;
 * frontend: `catch (e) { message = String(e) }`.
 */
export function parse(bytes: Uint8Array | number[]): string;

/**
 * Parses `.asy` bytes (LTspice symbol editor file) and returns the
 * [crate::AsySymbol] as a JSON string.
 *
 * Errors (e.g. `line 1: missing required Version line`) are thrown as
 * `Display` strings like in [`parse`]; frontend: `catch (e) {
 * message = String(e) }`.
 */
export function parse_asy(bytes: Uint8Array | number[]): string;

/**
 * Runs the simulation of a SPICE netlist via `rgspice-sim` (`.op` or
 * `.tran`, Task 47) and returns the result as a JSON string (Task 33).
 * The export name is historical (Task 47 decision: no rename churn).
 *
 * Errors (stable English rgspice messages, Display = `simulation: …`)
 * are thrown as `Display` strings like in [`parse`]; frontend:
 * `catch (e) { message = String(e) }`.
 */
export function simulate_op(netlist: string): string;

/**
 * Runs the simulation of a SPICE netlist (`.op` or `.tran`, Task 47)
 * with rgspice R10 multi-error collection
 * ([`crate::simulate_op_collect`], Task 40) and returns the result as a
 * JSON string (identical to [`simulate_op`]).
 *
 * Errors are thrown as a JS **array** of `Display` strings (each
 * `simulation: …`) — a deviation from the single-string error contract of
 * the other exports (contract: docs „WASM / Web-Export" →
 * „Fehler-Vertrag"); the frontend distinguishes via `Array.isArray(e)`.
 */
export function simulate_op_collect(netlist: string): string;

/**
 * Runs the simulation of a SPICE netlist (`.op` or `.tran`, Task 47)
 * with rgspice R22 transient progress reporting
 * ([`crate::simulate_op_progress`], Task 50) and returns the result as
 * a JSON string (identical to [`simulate_op`]).
 *
 * `on_progress` is a JS function invoked once before the first step
 * (t = 0 — the consumer learns `Tstop` immediately) and then whenever
 * the simulated time has advanced by at least 1 % of `Tstop` (at most
 * 101 samples per run; a final sample exactly at `Tstop` is not
 * guaranteed); `.op` decks never invoke the callback. The callback
 * observes only — it cannot abort the run, and a throwing callback is
 * ignored (progress is cosmetic). The parameter is a
 * [`js_sys::Function`] because wasm-bindgen cannot marshal a bare
 * `dyn FnMut` (Task 50 user decision).
 *
 * Fail-fast (Task 50 user decision): errors are thrown as a single
 * `Display` string (`simulation: …`) like in [`parse`] — the UI run
 * path uses this export (contract: docs „WASM / Web-Export").
 */
export function simulate_op_progress(netlist: string, on_progress: Function): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly parse: (a: number, b: number) => [number, number, number, number];
    readonly parse_asy: (a: number, b: number) => [number, number, number, number];
    readonly simulate_op: (a: number, b: number) => [number, number, number, number];
    readonly simulate_op_collect: (a: number, b: number) => [number, number, number, number];
    readonly simulate_op_progress: (a: number, b: number, c: any) => [number, number, number, number];
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
