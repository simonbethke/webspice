//! Browser export (wasm32-unknown-unknown only).
//!
//! Export functions: [`parse`] (`.asc` bytes → JSON of the [Schematic] AST),
//! [`parse_asy`] (`.asy` bytes → JSON of the [AsySymbol] AST) and
//! [`simulate_op`] (SPICE netlist → JSON of the `.op` simulation result,
//! Task 33) (contract: `docs/documentation.md`, sections "WASM /
//! Web-Export" and "Simulation (Task 33)"). Errors throw the `Display`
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

/// Runs the `.op` simulation of a SPICE netlist via `rgspice-sim` and
/// returns the result as a JSON string (Task 33).
///
/// Errors (stable English rgspice messages, Display = `simulation: …`)
/// are thrown as `Display` strings like in [`parse`]; frontend:
/// `catch (e) { message = String(e) }`.
#[wasm_bindgen]
pub fn simulate_op(netlist: &str) -> Result<String, JsValue> {
    crate::simulate_op(netlist).map_err(|e| JsValue::from_str(&e.to_string()))
}
