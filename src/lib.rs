//! # webspice
//!
//! Parser library for LTspice `.asc` schematic files: reads a file, a byte
//! buffer, or a stream and returns the structured [Schematic] AST.
//! Additionally: LTspice symbol definitions (`.asy`) as [AsySymbol]
//! (section „Symbol-Rendering (.asy)" of the documentation).
//!
//! ```
//! use webspice::parse_bytes;
//!
//! let result = parse_bytes(b"VERSION 4\nWIRE 160 96 160 160\n");
//! assert!(result.is_ok());
//! ```
//!
//! Details: `docs/documentation.md` (Single Source of Truth).

#![deny(missing_docs)]

mod asy;
mod error;
mod model;
mod parser;

#[cfg(target_arch = "wasm32")]
mod wasm;

use std::io::BufRead;

pub use crate::asy::{AsyPin, AsySymbol, AsyText};
pub use crate::error::Error;
pub use crate::model::{
    Bustap, Flag, GraphicPrimitive, LineStyle, Orientation, Schematic, Sheet, Symbol,
    TextDirective, WindowSpec, Wire,
};

/// Reads a `.asc` file and parses it into a [Schematic].
pub fn parse_file<P: AsRef<std::path::Path>>(path: P) -> Result<Schematic, Error> {
    let data = std::fs::read(path.as_ref())?;
    parse_bytes(&data)
}

/// Parses `.asc` content from a `&[u8]` buffer.
///
/// UTF-16 is detected and decoded; otherwise valid UTF-8 stays unchanged
/// and invalid UTF-8 falls back losslessly to Windows-1252 (cp1252)
/// (e.g. `0xB5` = µ in `SYMATTR Value 10µ`). See documentation,
/// section „API".
pub fn parse_bytes(data: &[u8]) -> Result<Schematic, Error> {
    parse_str(&decode_bytes(data))
}

/// Parses `.asc` content from a `BufRead` stream.
///
/// Encoding as in [crate::parse_bytes].
pub fn parse_reader<R: BufRead>(mut reader: R) -> Result<Schematic, Error> {
    let mut buf = Vec::new();
    reader.read_to_end(&mut buf)?;
    parse_str(&decode_bytes(&buf))
}

/// Parses an LTspice symbol definition (`.asy`) from a `&[u8]` buffer
/// into an [AsySymbol].
///
/// Encoding as in [crate::parse_bytes] (UTF-16, UTF-8, cp1252 fallback);
/// for parsing rules see `docs/documentation.md`, section
/// „Symbol-Rendering (.asy)".
pub fn parse_asy_bytes(data: &[u8]) -> Result<AsySymbol, Error> {
    parse_asy_str(&decode_bytes(data))
}

/// Shared base for `.asy`: ignore BOM, split lines, and pass to
/// [crate::asy::parse_asy_lines] (line numbers 1-based).
fn parse_asy_str(text: &str) -> Result<AsySymbol, Error> {
    let text = text.trim_start_matches('\u{feff}');
    let lines = text
        .split('\n')
        .enumerate()
        .map(|(idx, line)| (idx + 1, line.to_string()));
    asy::parse_asy_lines(lines)
}

/// cp1252 mapping for bytes 0x80–0x9F (rest of the table identical to
/// Latin-1; the entries undefined in cp1252 map losslessly to C1 control
/// characters, as in the WHATWG encoding standard).
const CP1252_080_TO_09F: [char; 32] = [
    '\u{20AC}', // 0x80 €
    '\u{81}',   // 0x81 (undefined)
    '\u{201A}', // 0x82 ‚
    '\u{0192}', // 0x83 ƒ
    '\u{201E}', // 0x84 „
    '\u{2026}', // 0x85 …
    '\u{2020}', // 0x86 †
    '\u{2021}', // 0x87 ‡
    '\u{02C6}', // 0x88 ˆ
    '\u{2030}', // 0x89 ‰
    '\u{0160}', // 0x8A Š
    '\u{2039}', // 0x8B ‹
    '\u{0152}', // 0x8C Œ
    '\u{8D}',   // 0x8D (undefined)
    '\u{017D}', // 0x8E Ž
    '\u{8F}',   // 0x8F (undefined)
    '\u{90}',   // 0x90 (undefined)
    '\u{2018}', // 0x91 ‘
    '\u{2019}', // 0x92 ’
    '\u{201C}', // 0x93 „ (left, double)
    '\u{201D}', // 0x94 " (right, double)
    '\u{2022}', // 0x95 •
    '\u{2013}', // 0x96 –
    '\u{2014}', // 0x97 —
    '\u{02DC}', // 0x98 ˜
    '\u{2122}', // 0x99 ™
    '\u{0161}', // 0x9A š
    '\u{203A}', // 0x9B ›
    '\u{0153}', // 0x9C œ
    '\u{9D}',   // 0x9D (undefined)
    '\u{017E}', // 0x9E ž
    '\u{0178}', // 0x9F Ÿ
];

/// Detects whether `bytes` are UTF-16 and returns the BOM prefix length
/// (`2` with BOM, `0` otherwise) plus byte order (`true` = UTF-16LE).
///
/// Rule (docs, section „API"): BOM `FF FE`/`FE FF` detected directly;
/// otherwise BOM-free via NUL signature — in the first probe (up to 512
/// bytes) at least 75 % of the byte pairs have the byte of one side at
/// `0x00` and clearly more than on the other side. UTF-16LE has the NUL
/// bytes on the right pair side, UTF-16BE on the left.
fn detect_utf16(bytes: &[u8]) -> Option<(usize, bool)> {
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return Some((2, true));
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return Some((2, false));
    }
    let n_pairs = (bytes.len() / 2).min(256);
    if n_pairs < 8 {
        return None;
    }
    let probe = &bytes[..n_pairs * 2];
    let (left_zero, right_zero) = probe.chunks_exact(2).fold((0u32, 0u32), |(l, r), pair| {
        (l + u32::from(pair[0] == 0), r + u32::from(pair[1] == 0))
    });
    let (is_le, zeros, other) = if right_zero >= left_zero {
        (true, right_zero, left_zero)
    } else {
        (false, left_zero, right_zero)
    };
    if zeros * 4 >= n_pairs as u32 * 3 && zeros > other {
        return Some((0, is_le));
    }
    None
}

/// Decodes detected UTF-16 bytes (optionally with BOM) to text.
///
/// Invalid code units (isolated surrogates) yield `None`; the caller then
/// falls back to the UTF-8/cp1252 path. A dangling final unpaired byte is
/// discarded.
fn decode_utf16_bytes(bytes: &[u8], bom_len: usize, is_le: bool) -> Option<String> {
    let payload = &bytes[bom_len..];
    let n = (payload.len() / 2) * 2;
    let mut units = Vec::with_capacity(n / 2);
    for pair in payload[..n].chunks_exact(2) {
        let unit = if is_le {
            u16::from_le_bytes([pair[0], pair[1]])
        } else {
            u16::from_be_bytes([pair[0], pair[1]])
        };
        units.push(unit);
    }
    String::from_utf16(&units).ok()
}

/// Decodes input bytes to Unicode.
///
/// Order (docs, section „API"): first UTF-16 (BOM `FF FE`/`FE FF` or
/// BOM-free NUL signature; invalid UTF-16 falls through), then valid
/// UTF-8 stays unchanged, otherwise the whole input falls back losslessly
/// to Windows-1252 (cp1252): bytes 0x00–0x7F stay the same, 0x80–0x9F
/// follow [CP1252_080_TO_09F], 0xA0–0xFF are identical to Latin-1. All
/// 256 byte values map to valid `char`s, so the fallback is lossless.
fn decode_bytes(bytes: &[u8]) -> String {
    if let Some((bom_len, is_le)) = detect_utf16(bytes) {
        if let Some(text) = decode_utf16_bytes(bytes, bom_len, is_le) {
            return text;
        }
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_string();
    }
    bytes
        .iter()
        .map(|&b| {
            if (0x80..0xA0).contains(&b) {
                CP1252_080_TO_09F[(b - 0x80) as usize]
            } else {
                b as char
            }
        })
        .collect()
}

/// Serializes a [Schematic] as a JSON string.
///
/// The JSON contract (key names, `null` for missing fields, token strings
/// for enums) is documented in the "WASM / Web-Export" section of
/// `docs/documentation.md`; it is consumed by the web frontend.
pub fn schematic_to_json(s: &Schematic) -> Result<String, Error> {
    Ok(serde_json::to_string(s)?)
}

/// Serializes an [AsySymbol] as a JSON string (web export).
///
/// The JSON contract (key names, missing pin names) is documented in the
/// section „JSON-Format `AsySymbol` (WASM-Vertrag)" of
/// `docs/documentation.md`.
pub fn asy_to_json(symbol: &AsySymbol) -> Result<String, Error> {
    Ok(serde_json::to_string(symbol)?)
}

/// Runs the simulation of a SPICE netlist via `rgspice-sim` and returns
/// the result as a JSON string (web export, task 33).
///
/// Since rgspice S3 (task 47) the analysis is whatever the deck declares
/// (`.op` or `.tran`); the historical name `simulate_op` is kept (the
/// WASM export names must not churn — see docs „Simulation (Task 47)").
///
/// The JSON contract (`title`, `times`, `waveforms`, `warnings`; one time
/// stamp per sample — `.op` → `[0.0]`, `.tran` → the transient time
/// points; first all `v(<node>)`, then all `i(<name>)`) is documented in
/// the section „Simulation (Task 33)" of `docs/documentation.md`. rgspice
/// errors (stable English messages) pass through as [Error::Simulation].
pub fn simulate_op(netlist: &str) -> Result<String, Error> {
    let result = rgspice_sim::simulate(netlist).map_err(|e| Error::Simulation(e.to_string()))?;
    simulation_json(&result)
}

/// Task 40: like [`simulate_op`], but with rgspice R10 multi-error
/// collection ([`rgspice_sim::simulate_collect`]): every parse error of the
/// netlist is collected (deck-line order, deduplicated by `(message, line)`,
/// capped at 50) instead of the first one aborting; solver errors stay
/// single-error (one-element `Vec`, as from [`simulate_op`]).
///
/// On success the JSON string is identical to [`simulate_op`] (shared
/// [simulation_json] builder). On error the returned `Vec` holds one
/// [Error::Simulation] per collected rgspice error (message verbatim, incl.
/// ` (line N)`); the WASM export throws them as a JS array of display
/// strings (contract: docs „WASM / Web-Export" → „Fehler-Vertrag").
pub fn simulate_op_collect(netlist: &str) -> Result<String, Vec<Error>> {
    match rgspice_sim::simulate_collect(netlist) {
        Ok(result) => simulation_json(&result).map_err(|e| vec![e]),
        Err(errors) => Err(errors
            .into_iter()
            .map(|e| Error::Simulation(e.to_string()))
            .collect()),
    }
}

/// Task 50: like [`simulate_op`], but with rgspice R22 transient progress
/// reporting ([`rgspice_sim::simulate_with_progress`]): `on_progress` is
/// invoked once before the first step (t = 0 — the consumer learns
/// `Tstop` immediately) and then whenever the simulated time has advanced
/// by at least 1 % of `Tstop` (at most 101 samples per run; a final
/// sample exactly at `Tstop` is not guaranteed). `.op` decks never invoke
/// the callback; it observes only and cannot abort the run.
///
/// On success the JSON string is identical to [`simulate_op`] (shared
/// [simulation_json] builder). Fail-fast (Task 50 user decision,
/// 2026-12-11): rgspice errors pass through as a single
/// [Error::Simulation] — multi-error collection stays with
/// [`simulate_op_collect`], which the app path no longer uses.
pub fn simulate_op_progress(
    netlist: &str,
    mut on_progress: impl FnMut(f64, f64, usize),
) -> Result<String, Error> {
    let result =
        rgspice_sim::simulate_with_progress(netlist, &mut |p: rgspice_sim::TranProgress| {
            on_progress(p.time, p.tstop, p.points)
        })
        .map_err(|e| Error::Simulation(e.to_string()))?;
    simulation_json(&result)
}

/// Serializes a `rgspice` [rgspice_sim::SimulationResult] as the JSON
/// contract string (`title`, `times`, `waveforms`, `warnings`).
/// `rgspice-sim` has no serde dependency — the JSON is built manually
/// (field names = JSON contract, see docs „Simulation (Task 33)").
fn simulation_json(result: &rgspice_sim::SimulationResult) -> Result<String, Error> {
    let waveforms: Vec<serde_json::Value> = result
        .waveforms
        .iter()
        .map(|w| {
            serde_json::json!({
                "name": w.name,
                "points": w.points,
            })
        })
        .collect();
    let json = serde_json::json!({
        "title": result.title,
        "times": result.times,
        "waveforms": waveforms,
        "warnings": result.warnings,
    });
    Ok(serde_json::to_string(&json)?)
}

/// Shared base: ignore BOM, split lines, and pass to
/// [crate::parser::parse_lines] (line numbers 1-based).
fn parse_str(text: &str) -> Result<Schematic, Error> {
    let text = text.trim_start_matches('\u{feff}');
    let lines = text
        .split('\n')
        .enumerate()
        .map(|(idx, line)| (idx + 1, line.to_string()));
    parser::parse_lines(lines)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Empty input buffer → empty schematic.
    #[test]
    fn empty_input_yields_empty_schematic() {
        let s = parse_bytes(b"").unwrap();
        assert_eq!(s, Schematic::default());
    }

    /// Whitespace-only content → empty schematic.
    #[test]
    fn whitespace_only_input_yields_empty_schematic() {
        let s = parse_bytes(b"   \n\t\n  \r\n").unwrap();
        assert_eq!(s, Schematic::default());
    }

    /// Unknown tokens are kept raw in `Schematic.extras`.
    #[test]
    fn unknown_tokens_are_kept_raw() {
        let s = parse_bytes(b"FOOBAR 1 2 3\nNEWTON 99\n").unwrap();
        assert_eq!(
            s,
            Schematic {
                extras: vec!["FOOBAR 1 2 3".to_string(), "NEWTON 99".to_string()],
                ..Default::default()
            }
        );
    }

    /// CRLF and LF produce the same result.
    #[test]
    fn crlf_and_lf_are_equivalent() {
        let lf = parse_bytes(b"VERSION 4\nSHEET 1 880 680\n").unwrap();
        let crlf = parse_bytes(b"VERSION 4\r\nSHEET 1 880 680\r\n").unwrap();
        assert_eq!(lf, crlf);
    }

    /// Tab-separated arguments are treated like spaces.
    #[test]
    fn tab_separated_args_accepted() {
        let s = parse_bytes(b"SHEET\t1\t880\t680").unwrap();
        assert_eq!(
            s.sheet,
            Some(Sheet {
                page: 1,
                width: 880,
                height: 680
            })
        );
    }

    /// cp1252 `0xB5` = µ — real LTspice case (`SYMATTR Value 10µ`).
    #[test]
    fn cp1252_micro_sign_in_value_decodes() {
        let s = parse_bytes(b"SYMBOL res 200 100 R0\nSYMATTR Value 10\xB5\n").unwrap();
        assert_eq!(
            s.symbols[0].attributes.get("Value").map(String::as_str),
            Some("10\u{B5}")
        );
    }

    /// cp1252-specific characters from 0x80–0x9F (€, •, „, ", —).
    #[test]
    fn cp1252_specific_characters_decode() {
        let s = parse_bytes(b"TEXT 0 0 Left 1 A\x80B\x95D\x93E\x94F\x97\n").unwrap();
        assert_eq!(
            s.texts[0].text.as_str(),
            "A\u{20AC}B\u{2022}D\u{201C}E\u{201D}F\u{2014}"
        );
    }

    /// Undefined cp1252 byte (0x81) and high bytes (0xFF) decode
    /// losslessly without error (C1 control character / U+00FF).
    #[test]
    fn high_bytes_decode_losslessly_without_error() {
        let s = parse_bytes(&[0x81, 0xFF, 0xFE]).unwrap();
        assert_eq!(
            s,
            Schematic {
                extras: vec!["\u{81}\u{FF}\u{FE}".to_string()],
                ..Default::default()
            }
        );
    }

    /// Non-existent file → `Io` error.
    #[test]
    fn missing_file_is_io_error() {
        let err = parse_file("definitely/not/here.asc").unwrap_err();
        assert!(matches!(err, Error::Io(_)));
    }

    /// UTF-8 BOM at the start of the file is ignored.
    #[test]
    fn bom_at_start_is_ignored() {
        let mut with_bom = vec![0xEFu8, 0xBB, 0xBF];
        with_bom.extend_from_slice(b"VERSION 4\nWIRE 1 2 3 4\n");
        let without = b"VERSION 4\nWIRE 1 2 3 4\n".to_vec();
        assert_eq!(
            parse_bytes(&with_bom).unwrap(),
            parse_bytes(&without).unwrap()
        );
    }

    /// File with only a BOM → empty schematic.
    #[test]
    fn bom_only_yields_empty_schematic() {
        let s = parse_bytes(&[0xEF, 0xBB, 0xBF]).unwrap();
        assert_eq!(s, Schematic::default());
    }

    /// Test helper: ASCII text as BOM-free UTF-16 bytes (LE/BE).
    fn utf16_bytes(content: &str, is_le: bool) -> Vec<u8> {
        let units = content.encode_utf16();
        let mut out = Vec::with_capacity(content.chars().count() * 2);
        for u in units {
            if is_le {
                out.extend_from_slice(&u.to_le_bytes());
            } else {
                out.extend_from_slice(&u.to_be_bytes());
            }
        }
        out
    }

    /// BOM-free UTF-16LE is detected and decoded (corpus scenario,
    /// see `sym/ADC/AD4130-8.asy`).
    #[test]
    fn utf16le_without_bom_parses() {
        let content = "VERSION 4\nWIRE 1 2 3 4\n";
        assert_eq!(
            parse_bytes(&utf16_bytes(content, true)).unwrap(),
            parse_bytes(content.as_bytes()).unwrap()
        );
    }

    /// BOM-free UTF-16BE is detected and decoded.
    #[test]
    fn utf16be_without_bom_parses() {
        let content = "VERSION 4\nWIRE 1 2 3 4\n";
        assert_eq!(
            parse_bytes(&utf16_bytes(content, false)).unwrap(),
            parse_bytes(content.as_bytes()).unwrap()
        );
    }

    /// UTF-16LE with BOM (`FF FE`) parses; the BOM character is ignored.
    #[test]
    fn utf16le_with_bom_parses() {
        let content = "VERSION 4\nWIRE 1 2 3 4\n";
        let mut bytes = vec![0xFFu8, 0xFE];
        bytes.extend(utf16_bytes(content, true));
        assert_eq!(
            parse_bytes(&bytes).unwrap(),
            parse_bytes(content.as_bytes()).unwrap()
        );
    }

    /// UTF-16BE with BOM (`FE FF`) parses; the BOM character is ignored.
    #[test]
    fn utf16be_with_bom_parses() {
        let content = "VERSION 4\nWIRE 1 2 3 4\n";
        let mut bytes = vec![0xFEu8, 0xFF];
        bytes.extend(utf16_bytes(content, false));
        assert_eq!(
            parse_bytes(&bytes).unwrap(),
            parse_bytes(content.as_bytes()).unwrap()
        );
    }

    /// BOM-free UTF-16LE on the `.asy` parse path (corpus scenario with a
    /// `Version` line).
    #[test]
    fn asy_utf16le_without_bom_parses() {
        let content = "Version 4\nSYMATTR Name R\n";
        assert_eq!(
            parse_asy_bytes(&utf16_bytes(content, true)).unwrap(),
            parse_asy_bytes(content.as_bytes()).unwrap()
        );
    }

    /// Invalid UTF-16 (isolated surrogate) with NUL signature falls back
    /// to UTF-8/cp1252 instead of panicking.
    #[test]
    fn invalid_utf16_with_nul_signature_falls_back() {
        // 7×'A' as UTF-16LE + isolated surrogate 0xD800: 8 pairs, all
        // right bytes NUL (100 % ≥ 75 %) → detected as UTF-16LE, but
        // invalid → fallback (the bytes are valid UTF-8).
        let mut bytes: Vec<u8> = "AAAAAAA"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        bytes.extend_from_slice(&[0xD8u8, 0x00]);
        let err = parse_asy_bytes(&bytes).unwrap_err();
        assert!(matches!(err, Error::MissingVersion { .. }));
    }

    /// Very long line (~100k characters) parses without hanging.
    #[test]
    fn very_long_line_parses() {
        let content = "a".repeat(100_000);
        let line = format!("TEXT 0 0 Left 1 {content}");
        let s = parse_bytes(line.as_bytes()).unwrap();
        assert_eq!(s.texts.len(), 1);
        assert_eq!(s.texts[0].text.len(), 100_000);
    }

    /// `parse_reader` and `parse_bytes` produce the same result.
    #[test]
    fn parse_reader_matches_parse_bytes() {
        let input = "VERSION 4\nWIRE 1 2 3 4\n";
        let from_reader = parse_reader(std::io::Cursor::new(input.as_bytes())).unwrap();
        let from_bytes = parse_bytes(input.as_bytes()).unwrap();
        assert_eq!(from_reader, from_bytes);
    }

    /// Empty schematic → exact, stable JSON string.
    #[test]
    fn empty_schematic_serializes_to_expected_json() {
        let s = Schematic::default();
        let json = schematic_to_json(&s).unwrap();
        assert_eq!(
            json,
            r#"{"version":null,"sheet":null,"wires":[],"flags":[],"bustaps":[],"symbols":[],"texts":[],"graphics":[],"extras":[]}"#
        );
    }

    /// Mixed schematic → JSON structure matches the AST exactly
    /// (field by field, incl. enum token strings and attributes object).
    #[test]
    fn mixed_schematic_serializes_to_expected_json_shape() {
        let input = [
            "VERSION 4.1",
            "SHEET 1 880 680",
            "WIRE 160 96 224 96",
            "FLAG 160 96 net1",
            "BUSTAP 300 200",
            "SYMBOL res 200 100 R90",
            "SYMATTR InstName R1",
            "SYMATTR Value 1k",
            "TEXT 10 20 Left 1 !.tran 10m",
            "LINE Normal 0 0 10 10 2",
            "RECTANGLE Dotted 100 100 200 150",
            "CIRCLE Bold 50 50 80 70",
            "ARC Dashed 0 0 100 50 0 25 100 25",
        ]
        .join("\n");
        let s = parse_bytes(input.as_bytes()).unwrap();
        let value: serde_json::Value =
            serde_json::from_str(&schematic_to_json(&s).unwrap()).unwrap();

        let expected = serde_json::json!({
            "version": "4.1",
            "sheet": { "page": 1, "width": 880, "height": 680 },
            "wires": [{ "x1": 160, "y1": 96, "x2": 224, "y2": 96 }],
            "flags": [{ "x": 160, "y": 96, "name": "net1" }],
            "bustaps": [{ "x": 300, "y": 200 }],
            "symbols": [{
                "name": "res",
                "x": 200,
                "y": 100,
                "orientation": "R90",
                "attributes": { "InstName": "R1", "Value": "1k" },
                "windows": [],
                "extras": []
            }],
            "texts": [{
                "x": 10, "y": 20, "align": "Left", "size": 1,
                "is_command": true, "text": "!.tran 10m"
            }],
            "graphics": [
                { "Line": { "style": "Normal", "x1": 0, "y1": 0, "x2": 10, "y2": 10, "flag": 2 } },
                { "Rectangle": { "style": "Dotted", "x1": 100, "y1": 100, "x2": 200, "y2": 150, "flag": null } },
                { "Circle": { "style": "Bold", "x1": 50, "y1": 50, "x2": 80, "y2": 70, "flag": null } },
                { "Arc": { "style": "Dashed", "x1": 0, "y1": 0, "x2": 100, "y2": 50,
                          "x3": 0, "y3": 25, "x4": 100, "y4": 25, "flag": null } }
            ],
            "extras": []
        });
        assert_eq!(value, expected);
    }

    /// Missing `version`/`sheet` land as JSON `null` (not absent).
    #[test]
    fn missing_optional_fields_serialize_as_null() {
        let s = parse_bytes(b"WIRE 1 2 3 4\n").unwrap();
        let value: serde_json::Value =
            serde_json::from_str(&schematic_to_json(&s).unwrap()).unwrap();
        assert!(value["version"].is_null());
        assert!(value["sheet"].is_null());
    }

    /// Task 33: `.op` reference case — waveforms in rgspice order
    /// (all `v(…)` first, then all `i(…)`), exactly one sample each,
    /// values = rgspice reference (`v(1)=5`, `i(R1)=+5e-3`, `i(V1)=−5e-3`).
    #[test]
    fn simulate_op_reference_case() {
        let json = simulate_op(".op\nR1 1 0 1k\nV1 1 0 5\n").unwrap();
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert!(value["title"].is_null());
        assert_eq!(value["warnings"], serde_json::json!([]));
        // Task 47 (contract change): `times` = one stamp per sample.
        assert_eq!(value["times"], serde_json::json!([0.0]));
        let names: Vec<&str> = value["waveforms"]
            .as_array()
            .unwrap()
            .iter()
            .map(|w| w["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, vec!["v(1)", "v(0)", "i(R1)", "i(V1)"]);
        fn pts(w: &serde_json::Value) -> &Vec<serde_json::Value> {
            w["points"].as_array().unwrap()
        }
        let waves = value["waveforms"].as_array().unwrap();
        assert_eq!(pts(&waves[0]), serde_json::json!([5.0]).as_array().unwrap());
        assert_eq!(pts(&waves[1]), serde_json::json!([0.0]).as_array().unwrap());
        assert!((pts(&waves[2])[0].as_f64().unwrap() - 5e-3).abs() < 1e-12);
        assert!((pts(&waves[3])[0].as_f64().unwrap() + 5e-3).abs() < 1e-12);
    }

    /// Task 47: a `.tran` deck runs through the same exports — `times`
    /// carries the transient time stamps (t = 0 … Tstop), every waveform
    /// has one sample per stamp; the resistive deck keeps `v(1) = 5`.
    /// Line 1 is the deck title (rgspice `fc49474`: the first line is
    /// dropped as title unless it is a dot-statement — LTspice
    /// convention), like the netlist generator emits.
    #[test]
    fn simulate_op_tran_returns_time_stamps() {
        let json = simulate_op("* tran deck\nV1 1 0 5\nR1 1 0 1k\n.tran 1u 10u\n").unwrap();
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();
        let times = value["times"].as_array().unwrap();
        assert!(times.len() > 1, "expected multiple stamps: {value}");
        assert_eq!(times[0].as_f64().unwrap(), 0.0);
        let last = times[times.len() - 1].as_f64().unwrap();
        assert!((last - 1e-5).abs() < 1e-12, "Tstop missing: {last}");
        for w in value["waveforms"].as_array().unwrap() {
            assert_eq!(
                w["points"].as_array().unwrap().len(),
                times.len(),
                "waveform {} length mismatch",
                w["name"].as_str().unwrap()
            );
        }
        let waves = value["waveforms"].as_array().unwrap();
        assert_eq!(waves[0]["name"].as_str().unwrap(), "v(1)");
        assert!((waves[0]["points"][0].as_f64().unwrap() - 5.0).abs() < 1e-9);
    }

    /// Task 33: rgspice errors pass through verbatim as `Error::Simulation`;
    /// `Display` starts with `simulation: `.
    #[test]
    fn simulate_op_passes_rgspice_errors_through() {
        let err = simulate_op("* no analysis\nR1 1 0 1k\n").unwrap_err();
        match &err {
            Error::Simulation(msg) => {
                assert_eq!(msg, "no analysis specified — only '.op' is supported")
            }
            other => panic!("expected Simulation, got {other:?}"),
        }
        assert_eq!(
            err.to_string(),
            "simulation: no analysis specified — only '.op' is supported"
        );
    }

    /// Task 33: rgspice errors with line info keep ` (line N)`.
    #[test]
    fn simulate_op_keeps_line_info() {
        // `R1 1 0` without a resistance value → rgspice reports the line.
        let err = simulate_op(".op\nR1 1 0\n").unwrap_err();
        let msg = match &err {
            Error::Simulation(msg) => msg,
            other => panic!("expected Simulation, got {other:?}"),
        };
        assert!(msg.contains("(line 2)"), "got: {msg:?}");
        assert!(err.to_string().starts_with("simulation: "));
    }

    /// Task 40: `simulate_op_collect` returns the same JSON as
    /// `simulate_op` on success (shared builder).
    #[test]
    fn simulate_op_collect_matches_simulate_op_on_success() {
        let netlist = ".op\nR1 1 0 1k\nV1 1 0 5\n";
        assert_eq!(
            simulate_op_collect(netlist).unwrap(),
            simulate_op(netlist).unwrap()
        );
    }

    /// Task 40: multiple parse errors are collected (deck-line order, each
    /// message verbatim with ` (line N)`), not just the first one.
    #[test]
    fn simulate_op_collect_gathers_all_parse_errors() {
        // Mirrors the rgspice `t10_multiple_syntax_errors_in_line_order`
        // reference deck (rgspice-core/src/tests.rs).
        let errs = simulate_op_collect("R1 1 0 1k\nV1 1 0 xyz\nR2 2 0\nV2 2 0 5\n.foo bar\n")
            .expect_err("expected collected errors");
        let msgs: Vec<String> = errs
            .iter()
            .map(|e| match e {
                Error::Simulation(msg) => msg.clone(),
                other => panic!("expected Simulation, got {other:?}"),
            })
            .collect();
        assert_eq!(
            msgs,
            vec![
                "invalid value 'xyz' (line 2)",
                "not a valid device line: 'R2 2 0' (line 3)",
                "unsupported statement '.foo' (not yet implemented) (line 5)",
            ]
        );
        // Display framing per entry: `simulation: <message>`.
        assert!(errs[0].to_string().starts_with("simulation: "));
    }

    /// Task 40: solver errors stay single-error (one-element `Vec`).
    #[test]
    fn simulate_op_collect_solver_error_is_single() {
        // Parse succeeds; the solver rejects the deck because no `.op`
        // is specified → one-element Vec (rgspice collect semantics).
        let errs = simulate_op_collect("R1 1 0 1k\nV1 1 0 5\n").unwrap_err();
        assert_eq!(errs.len(), 1, "got: {errs:?}");
        match &errs[0] {
            Error::Simulation(msg) => {
                assert_eq!(msg, "no analysis specified — only '.op' is supported")
            }
            other => panic!("expected Simulation, got {other:?}"),
        }
    }

    /// Task 50: `.tran` progress — first sample at t = 0 with
    /// points = 0, `tstop` ≈ the deck's `Tstop`, time monotone
    /// non-decreasing, at most 101 samples; success JSON identical to
    /// `simulate_op` (shared builder).
    #[test]
    fn simulate_op_progress_reports_tran_samples() {
        let netlist = "* tran progress\nV1 1 0 5\nR1 1 0 1k\n.tran 1u 10u\n";
        let mut samples: Vec<(f64, f64, usize)> = Vec::new();
        let json = simulate_op_progress(netlist, |time, tstop, points| {
            samples.push((time, tstop, points));
        })
        .unwrap();
        assert!(!samples.is_empty(), "expected at least the t = 0 sample");
        // First sample: t = 0, points = 0 (rgspice R22 contract).
        assert_eq!(samples[0].0, 0.0);
        assert_eq!(samples[0].2, 0);
        // `tstop` constant ≈ 10 µs — unit-suffix parsing can land one
        // ulp off 10e-6, so compare approximately.
        for &(time, tstop, _) in &samples {
            assert!((tstop - 1e-5).abs() < 1e-15, "tstop drift: {tstop}");
            assert!(
                time >= 0.0 && time <= tstop + 1e-15,
                "time out of range: {time}"
            );
        }
        // Monotone non-decreasing simulated time.
        for pair in samples.windows(2) {
            assert!(
                pair[1].0 >= pair[0].0,
                "non-monotonic: {:?} then {:?}",
                pair[0],
                pair[1]
            );
        }
        assert!(samples.len() <= 101, "too many samples: {}", samples.len());
        // Success JSON identical to `simulate_op` (shared builder).
        assert_eq!(json, simulate_op(netlist).unwrap());
    }

    /// Task 50: `.op` decks never invoke the progress callback (no
    /// transient samples); success JSON identical to `simulate_op`.
    #[test]
    fn simulate_op_progress_op_never_fires() {
        let netlist = ".op\nR1 1 0 1k\nV1 1 0 5\n";
        let mut count = 0;
        let json = simulate_op_progress(netlist, |_, _, _| count += 1).unwrap();
        assert_eq!(count, 0);
        assert_eq!(json, simulate_op(netlist).unwrap());
    }

    /// Task 50: fail-fast — a parse error surfaces as a single
    /// `Error::Simulation` (first error, verbatim with `(line N)`) and
    /// no progress sample fires.
    #[test]
    fn simulate_op_progress_parse_error_is_single() {
        let mut count = 0;
        let err = simulate_op_progress("* bad deck\nR1 1 0 1k\nV1 1 0 xyz\nR2 2 0\n", |_, _, _| {
            count += 1
        })
        .unwrap_err();
        assert_eq!(count, 0);
        match &err {
            Error::Simulation(msg) => assert!(msg.contains("(line 3)"), "got: {msg:?}"),
            other => panic!("expected Simulation, got {other:?}"),
        }
    }
}
