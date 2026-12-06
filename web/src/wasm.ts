/**
 * Lazy WASM loader: loads the glue module and the wasm binary at runtime
 * relative to the site root (document.baseURI) and initializes exactly once.
 *
 * The glue is deliberately NOT bundled (dynamic import of a
 * runtime URL): this keeps the binary URL stable at
 * `<site>/wasm/wasm_bg.wasm`, independent of the bundle location.
 */

interface WasmApi {
  parse: (bytes: Uint8Array | number[]) => string;
  parse_asy: (bytes: Uint8Array | number[]) => string;
  simulate_op: (netlist: string) => string;
  simulate_op_collect: (netlist: string) => string;
}

interface WasmModule extends WasmApi {
  default?: (input?: unknown) => Promise<unknown>;
}

let ready: Promise<WasmApi> | null = null;

function resolveUrl(pathName: string): string {
  const base = typeof document !== 'undefined' ? document.baseURI : 'http://localhost:8080/';
  return new URL(pathName, base).href;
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
 * Runs the `.op` simulation with rgspice R10 multi-error collection
 * (Task 40); success JSON is identical to [`simulateOp`]. Errors throw
 * a JS **array** of display strings (each `simulation: …`) — callers
 * distinguish via `Array.isArray(e)`.
 */
export function simulateOpCollect(netlist: string): Promise<string> {
  return ensureWasm().then((api) => api.simulate_op_collect(netlist));
}
