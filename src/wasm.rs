//! Browser export (wasm32-unknown-unknown only).
//!
//! Export functions: [`parse`] (`.asc` bytes → JSON of the [Schematic] AST),
//! [`parse_asy`] (`.asy` bytes → JSON of the [AsySymbol] AST),
//! [`simulate_op`] (SPICE netlist → JSON of the simulation result —
//! `.op` or `.tran`, Task 33/47; the historical export name is kept, the
//! analysis is whatever the deck declares), [`simulate_op_collect`] (same, with rgspice R10
//! multi-error collection, Task 40; its errors throw a JS array of
//! display strings; unused in the app path since Task 50) and
//! [`simulate_op_progress`] (same, with rgspice R22 `.tran` progress
//! callback, Task 50 — the export the UI run path uses; fail-fast
//! single-string errors) (contract: `docs/documentation.md`, sections
//! "WASM / Web-Export" and "Simulation (Task 33)"). Errors throw the `Display`
//! string as a JS value; the frontend catches it in `catch`.

use wasm_bindgen::prelude::*;

use crate::{asy_to_json, parse_asy_bytes, parse_bytes, schematic_to_json, AsySymbol, Schematic};

/// Parses `.asc` bytes and returns the [crate::Schematic] as a JSON string.
///
/// Errors (e.g. `line 3: invalid number …`) are thrown as `Display` strings;
/// frontend: `catch (e) { message = String(e) }`.
#[wasm_bindgen]
pub fn parse(bytes: &[u8]) -> Result<String, JsValue> {
    let schematic: Schematic = parse_bytes(bytes).map_err(|e| JsValue::from_str(&e.to_string()))?;
    schematic_to_json(&schematic).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Parses `.asy` bytes (LTspice symbol editor file) and returns the
/// [crate::AsySymbol] as a JSON string.
///
/// Errors (e.g. `line 1: missing required Version line`) are thrown as
/// `Display` strings like in [`parse`]; frontend: `catch (e) {
/// message = String(e) }`.
#[wasm_bindgen]
pub fn parse_asy(bytes: &[u8]) -> Result<String, JsValue> {
    let symbol: AsySymbol =
        parse_asy_bytes(bytes).map_err(|e| JsValue::from_str(&e.to_string()))?;
    asy_to_json(&symbol).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Runs the simulation of a SPICE netlist via `rgspice-sim` (`.op` or
/// `.tran`, Task 47) and returns the result as a JSON string (Task 33).
/// The export name is historical (Task 47 decision: no rename churn).
///
/// Errors (stable English rgspice messages, Display = `simulation: …`)
/// are thrown as `Display` strings like in [`parse`]; frontend:
/// `catch (e) { message = String(e) }`.
#[wasm_bindgen]
pub fn simulate_op(netlist: &str) -> Result<String, JsValue> {
    crate::simulate_op(netlist).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Runs the simulation of a SPICE netlist (`.op` or `.tran`, Task 47)
/// with rgspice R10 multi-error collection
/// ([`crate::simulate_op_collect`], Task 40) and returns the result as a
/// JSON string (identical to [`simulate_op`]).
///
/// Errors are thrown as a JS **array** of `Display` strings (each
/// `simulation: …`) — a deviation from the single-string error contract of
/// the other exports (contract: docs „WASM / Web-Export" →
/// „Fehler-Vertrag"); the frontend distinguishes via `Array.isArray(e)`.
#[wasm_bindgen]
pub fn simulate_op_collect(netlist: &str) -> Result<String, JsValue> {
    crate::simulate_op_collect(netlist).map_err(|errors| {
        JsValue::from(
            errors
                .into_iter()
                .map(|e| e.to_string())
                .collect::<Vec<String>>(),
        )
    })
}

/// Runs the simulation of a SPICE netlist (`.op` or `.tran`, Task 47)
/// with rgspice R22 transient progress reporting
/// ([`crate::simulate_op_progress`], Task 50) and returns the result as
/// a JSON string (identical to [`simulate_op`]).
///
/// `on_progress` is a JS function invoked once before the first step
/// (t = 0 — the consumer learns `Tstop` immediately) and then whenever
/// the simulated time has advanced by at least 1 % of `Tstop` (at most
/// 101 samples per run; a final sample exactly at `Tstop` is not
/// guaranteed); `.op` decks never invoke the callback. The callback
/// observes only — it cannot abort the run, and a throwing callback is
/// ignored (progress is cosmetic). The parameter is a
/// [`js_sys::Function`] because wasm-bindgen cannot marshal a bare
/// `dyn FnMut` (Task 50 user decision).
///
/// Fail-fast (Task 50 user decision): errors are thrown as a single
/// `Display` string (`simulation: …`) like in [`parse`] — the UI run
/// path uses this export (contract: docs „WASM / Web-Export").
#[wasm_bindgen]
pub fn simulate_op_progress(
    netlist: &str,
    on_progress: js_sys::Function,
) -> Result<String, JsValue> {
    crate::simulate_op_progress(netlist, |time, tstop, points| {
        // Best-effort: a throwing progress callback must not abort the
        // run (it observes only), so the `Result` is ignored.
        let args = js_sys::Array::new();
        args.push(&JsValue::from_f64(time));
        args.push(&JsValue::from_f64(tstop));
        args.push(&JsValue::from_f64(points as f64));
        let _ = on_progress.apply(&JsValue::UNDEFINED, &args);
    })
    .map_err(|e| JsValue::from_str(&e.to_string()))
}
