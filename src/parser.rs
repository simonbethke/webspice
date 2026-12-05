//! Line state machine for LTspice `.asc` files.
//!
//! Current state (task 05): `VERSION`, `SHEET`, `WIRE`, `FLAG`, `BUSTAP`,
//! `SYMBOL`, `SYMATTR`, `TEXT`, `LINE`, `RECTANGLE`, `CIRCLE`, `ARC` are
//! parsed. Task 06 (hardening & integration) follows (see `tasks/tasklog.md`).

use std::cmp::Ordering;
use std::collections::HashMap;

use crate::error::Error;
use crate::model::{
    Bustap, Flag, GraphicPrimitive, LineStyle, Orientation, Schematic, Sheet, Symbol,
    TextDirective, WindowSpec, Wire,
};

/// Converts the sequence `(line number, line)` into a [Schematic].
///
/// Empty lines are skipped. Unknown keywords (e.g. `IOPIN`, `DATAFLAG`)
/// are stored raw (roundtrip) in `Symbol.extras` when a symbol is open,
/// otherwise in `Schematic.extras` — never an error (forward compatibility,
/// specification §6.3).
///
/// `SYMATTR` and `WINDOW` lines belong to the most recently declared
/// `SYMBOL` (state `current`); only known structural keywords (`SYMBOL`,
/// `VERSION`, `SHEET`, `WIRE`, `FLAG`, `BUSTAP`, `TEXT`, `LINE`,
/// `RECTANGLE`, `CIRCLE`, `ARC`) and the end of file close an open symbol
/// (flush), see `docs/documentation.md` (§ format reference).
pub(crate) fn parse_lines<I>(lines: I) -> Result<Schematic, Error>
where
    I: IntoIterator<Item = (usize, String)>,
{
    let mut schematic = Schematic::default();
    let mut current: Option<Symbol> = None;
    for (line_no, line) in lines {
        let mut tokens = line.split_whitespace();
        let Some(keyword) = tokens.next() else {
            continue; // empty line
        };

        if keyword == "SYMATTR" {
            let Some(sym) = current.as_mut() else {
                return Err(Error::OrphanedSymAttr { line: line_no });
            };
            let (key, value) = symattr_key_value(line_no, line.as_str())?;
            sym.attributes.insert(key, value);
            continue;
        }

        // Unknown keywords and `WINDOW`: stay in symbol scope,
        // they do not close the open symbol.
        if !is_structural_keyword(keyword) {
            let raw = line.trim_end().to_string();
            if let Some(sym) = current.as_mut() {
                if keyword == "WINDOW" {
                    if let Some(win) = window_spec(line_no, tokens) {
                        sym.windows.push(win);
                        continue;
                    }
                }
                sym.extras.push(raw);
            } else {
                schematic.extras.push(raw);
            }
            continue;
        }

        // Known structural keywords close an open symbol.
        if let Some(sym) = current.take() {
            schematic.symbols.push(sym);
        }

        match keyword {
            "VERSION" => {
                let args: Vec<&str> = tokens.collect();
                expect_arg_count(line_no, "VERSION", &args, 1)?;
                schematic.version = Some(args[0].to_string());
            }
            "SHEET" => {
                let args: Vec<&str> = tokens.collect();
                expect_arg_count(line_no, "SHEET", &args, 3)?;
                let page = int32(line_no, "page", args[0])?;
                let width = int32(line_no, "width", args[1])?;
                let height = int32(line_no, "height", args[2])?;
                if page < 1 {
                    return Err(invalid_number(line_no, "page", args[0]));
                }
                if width < 0 || height < 0 {
                    let (field, tok) = if width < 0 {
                        ("width", args[1])
                    } else {
                        ("height", args[2])
                    };
                    return Err(invalid_number(line_no, field, tok));
                }
                schematic.sheet = Some(Sheet {
                    page,
                    width,
                    height,
                });
            }
            "WIRE" => {
                let args: Vec<&str> = tokens.collect();
                expect_arg_count(line_no, "WIRE", &args, 4)?;
                schematic.wires.push(Wire {
                    x1: int32(line_no, "x1", args[0])?,
                    y1: int32(line_no, "y1", args[1])?,
                    x2: int32(line_no, "x2", args[2])?,
                    y2: int32(line_no, "y2", args[3])?,
                });
            }
            "FLAG" => {
                let args: Vec<&str> = tokens.collect();
                expect_arg_count(line_no, "FLAG", &args, 3)?;
                schematic.flags.push(Flag {
                    x: int32(line_no, "x", args[0])?,
                    y: int32(line_no, "y", args[1])?,
                    name: args[2].to_string(),
                });
            }
            "BUSTAP" => {
                let args: Vec<&str> = tokens.collect();
                expect_arg_count(line_no, "BUSTAP", &args, 2)?;
                schematic.bustaps.push(Bustap {
                    x: int32(line_no, "x", args[0])?,
                    y: int32(line_no, "y", args[1])?,
                });
            }
            "SYMBOL" => {
                let args: Vec<&str> = tokens.collect();
                expect_arg_count(line_no, "SYMBOL", &args, 4)?;
                let orientation =
                    Orientation::from_token(args[3]).ok_or_else(|| Error::InvalidToken {
                        line: line_no,
                        token: "SYMBOL",
                        field: String::from("orientation"),
                        found: args[3].to_string(),
                    })?;
                current = Some(Symbol {
                    name: args[0].to_string(),
                    x: int32(line_no, "x", args[1])?,
                    y: int32(line_no, "y", args[2])?,
                    orientation,
                    attributes: HashMap::new(),
                    windows: Vec::new(),
                    extras: Vec::new(),
                });
            }
            "TEXT" => {
                // At least 5 arguments (x, y, align, size, content);
                // no upper limit on top — content contains whitespace.
                let args: Vec<&str> = tokens.collect();
                if args.len() < 5 {
                    let field = match args.len() {
                        0 => "x",
                        1 => "y",
                        2 => "align",
                        _ if args.len() < 4 => "size",
                        _ => "content",
                    };
                    return Err(Error::MissingField {
                        line: line_no,
                        token: "TEXT",
                        field: field.to_string(),
                    });
                }
                let x = int32(line_no, "x", args[0])?;
                let y = int32(line_no, "y", args[1])?;
                if !matches!(args[2], "Left" | "Center" | "Right") {
                    return Err(Error::InvalidToken {
                        line: line_no,
                        token: "TEXT",
                        field: String::from("align"),
                        found: args[2].to_string(),
                    });
                }
                let size = int32(line_no, "size", args[3])?;
                if size < 1 {
                    return Err(invalid_number(line_no, "size", args[3]));
                }
                // The count check above guarantees there are 5 tokens.
                let text = payload_after(line.as_str(), 5).ok_or_else(|| Error::MissingField {
                    line: line_no,
                    token: "TEXT",
                    field: String::from("content"),
                })?;
                schematic.texts.push(TextDirective {
                    x,
                    y,
                    align: args[2].to_string(),
                    size,
                    is_command: text.starts_with('!'),
                    text: text.to_string(),
                });
            }
            "LINE" => {
                let args: Vec<&str> = tokens.collect();
                let (style, c, flag) = graphic_args(line_no, "LINE", &args, 4)?;
                schematic.graphics.push(GraphicPrimitive::Line {
                    style,
                    x1: c[0],
                    y1: c[1],
                    x2: c[2],
                    y2: c[3],
                    flag,
                });
            }
            "RECTANGLE" => {
                let args: Vec<&str> = tokens.collect();
                let (style, c, flag) = graphic_args(line_no, "RECTANGLE", &args, 4)?;
                schematic.graphics.push(GraphicPrimitive::Rectangle {
                    style,
                    x1: c[0],
                    y1: c[1],
                    x2: c[2],
                    y2: c[3],
                    flag,
                });
            }
            "CIRCLE" => {
                let args: Vec<&str> = tokens.collect();
                let (style, c, flag) = graphic_args(line_no, "CIRCLE", &args, 4)?;
                schematic.graphics.push(GraphicPrimitive::Circle {
                    style,
                    x1: c[0],
                    y1: c[1],
                    x2: c[2],
                    y2: c[3],
                    flag,
                });
            }
            "ARC" => {
                let args: Vec<&str> = tokens.collect();
                let (style, c, flag) = graphic_args(line_no, "ARC", &args, 8)?;
                schematic.graphics.push(GraphicPrimitive::Arc {
                    style,
                    x1: c[0],
                    y1: c[1],
                    x2: c[2],
                    y2: c[3],
                    x3: c[4],
                    y3: c[5],
                    x4: c[6],
                    y4: c[7],
                    flag,
                });
            }
            // Unreachable: all non-structural keywords (incl. `WINDOW`)
            // were already stored raw above.
            _ => {}
        }
    }
    // End of file: flush the open symbol.
    if let Some(sym) = current.take() {
        schematic.symbols.push(sym);
    }
    Ok(schematic)
}

/// Splits `SYMATTR <key> <value…>` into key and value.
///
/// The value comes from the original line (trimmed front/back) so inner
/// whitespace is preserved.
fn symattr_key_value(line_no: usize, line: &str) -> Result<(String, String), Error> {
    // The keyword match guarantees that the line starts with `SYMATTR`
    // (any preceding whitespace separation does not matter).
    let rest = line
        .trim_start()
        .strip_prefix("SYMATTR")
        .map(str::trim_start)
        .unwrap_or_default();
    let Some(idx) = rest.find(char::is_whitespace) else {
        let field = if rest.is_empty() { "key" } else { "value" };
        return Err(Error::MissingField {
            line: line_no,
            token: "SYMATTR",
            field: String::from(field),
        });
    };
    Ok((rest[..idx].to_string(), rest[idx..].trim().to_string()))
}

/// Returns the rest of the line after the first `n` tokens, trimmed at the
/// front and back; inner whitespace is preserved.
///
/// Returns `None` if the line contains fewer than `n` tokens.
fn payload_after(line: &str, n: usize) -> Option<&str> {
    let mut rest = line.trim_start();
    for _ in 0..n {
        let token = rest.split(char::is_whitespace).find(|t| !t.is_empty())?;
        let after = &rest[token.len()..];
        if after.is_empty() {
            return None;
        }
        rest = after.trim_start();
    }
    Some(rest.trim_end())
}

/// Creates an [Error::InvalidNumber] for a defective numeric value.
fn invalid_number(line: usize, field: &str, found: &str) -> Error {
    Error::InvalidNumber {
        line,
        field: field.to_string(),
        found: found.to_string(),
    }
}

/// Parses `<style> <coordinates…> [flag]` for the graphic tokens
/// (`LINE`, `RECTANGLE`, `CIRCLE`, `ARC`) and checks the argument count.
/// An optional numeric trailing flag (e.g. `2`) is allowed and returned
/// as `Some`; a second extra token is `UnexpectedToken`, a non-numeric
/// flag is `InvalidNumber`.
fn graphic_args(
    line_no: usize,
    keyword: &'static str,
    args: &[&str],
    n_coords: usize,
) -> Result<(LineStyle, [i32; 8], Option<i32>), Error> {
    let base = 1 + n_coords;
    if args.len() > base + 1 {
        // `args.len() > base + 1` → index `base + 1` is valid.
        return Err(Error::UnexpectedToken {
            line: line_no,
            expected: String::from("end of line"),
            found: args[base + 1].to_string(),
        });
    }
    if args.len() < base {
        return Err(Error::MissingField {
            line: line_no,
            token: keyword,
            field: format!("argument {base}"),
        });
    }
    let style = LineStyle::from_token(args[0]).ok_or_else(|| Error::InvalidToken {
        line: line_no,
        token: keyword,
        field: String::from("style"),
        found: args[0].to_string(),
    })?;
    let mut coords = [0_i32; 8];
    for (i, tok) in args[1..=n_coords].iter().enumerate() {
        let field = match i {
            0 => "x1",
            1 => "y1",
            2 => "x2",
            3 => "y2",
            4 => "x3",
            5 => "y3",
            6 => "x4",
            _ => "y4",
        };
        coords[i] = int32(line_no, field, tok)?;
    }
    let flag = args
        .get(base)
        .map(|tok| int32(line_no, "flag", tok))
        .transpose()?;
    Ok((style, coords, flag))
}

/// Parses a coordinate/size argument as `i32`.
///
/// Parse and range errors are converted to [Error::InvalidNumber].
fn int32(line: usize, field: &str, tok: &str) -> Result<i32, Error> {
    tok.parse::<i32>()
        .map_err(|_| invalid_number(line, field, tok))
}

/// Checks that a line has exactly `n` arguments (after the keyword).
///
/// Too few → [Error::MissingField], too many → [Error::UnexpectedToken]
/// (both with line number).
fn expect_arg_count(
    line: usize,
    token: &'static str,
    args: &[&str],
    n: usize,
) -> Result<(), Error> {
    match args.len().cmp(&n) {
        Ordering::Less => Err(Error::MissingField {
            line,
            token,
            field: format!("argument {n}"),
        }),
        Ordering::Greater => Err(Error::UnexpectedToken {
            line,
            expected: String::from("end of line"),
            found: args.get(n).copied().unwrap_or_default().to_string(),
        }),
        Ordering::Equal => Ok(()),
    }
}

/// Known structural keywords that close an open symbol.
///
/// All other keywords (e.g. `WINDOW`, `IOPIN`, `DATAFLAG`) stay in symbol
/// scope and are stored raw (roundtrip).
fn is_structural_keyword(keyword: &str) -> bool {
    matches!(
        keyword,
        "VERSION"
            | "SHEET"
            | "WIRE"
            | "FLAG"
            | "BUSTAP"
            | "SYMBOL"
            | "TEXT"
            | "LINE"
            | "RECTANGLE"
            | "CIRCLE"
            | "ARC"
    )
}

/// Parses a `WINDOW` line in symbol scope
/// (`<index> <x> <y> <name> <visible>`).
///
/// Returns `None` for malformed structure (≠ 5 fields or non-numeric
/// values) — the line is then stored raw.
fn window_spec<'a>(
    line_no: usize,
    mut tokens: impl Iterator<Item = &'a str>,
) -> Option<WindowSpec> {
    let index = int32(line_no, "index", tokens.next()?).ok()?;
    let x = int32(line_no, "x", tokens.next()?).ok()?;
    let y = int32(line_no, "y", tokens.next()?).ok()?;
    let name = tokens.next()?.to_string();
    let visible = int32(line_no, "visible", tokens.next()?).ok()?;
    if tokens.next().is_some() {
        return None;
    }
    Some(WindowSpec {
        index,
        x,
        y,
        name,
        visible,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Builds the `(line_number, line)` pairs of an input string.
    fn lines_of<'a>(input: &'a str) -> impl Iterator<Item = (usize, String)> + 'a {
        input
            .split('\n')
            .enumerate()
            .map(|(i, l)| (i + 1, l.to_string()))
    }

    /// Parses a string directly into a Schematic (test shorthand).
    fn parse(input: &str) -> Result<Schematic, Error> {
        parse_lines(lines_of(input))
    }

    /// Line number of a line-based error value.
    fn err_line(err: &Error) -> usize {
        match err {
            Error::UnexpectedToken { line, .. }
            | Error::MissingField { line, .. }
            | Error::InvalidNumber { line, .. }
            | Error::OrphanedSymAttr { line }
            | Error::InvalidToken { line, .. } => *line,
            _ => panic!("erwarte zeilenbezogenen Fehler, aber {err:?}"),
        }
    }

    /// `VERSION` stores simple versions and `Major.Minor`.
    #[test]
    fn version_is_stored() {
        assert_eq!(parse("VERSION 4").unwrap().version.as_deref(), Some("4"));
        assert_eq!(
            parse("VERSION 4.1").unwrap().version.as_deref(),
            Some("4.1")
        );
    }

    /// `VERSION` with more than one argument → `UnexpectedToken`.
    #[test]
    fn version_rejects_extra_args() {
        let err = parse("VERSION 4 extra").unwrap_err();
        assert!(matches!(err, Error::UnexpectedToken { .. }));
        assert_eq!(err_line(&err), 1);
    }

    /// `SHEET` fills in the canvas definition.
    #[test]
    fn sheet_is_stored() {
        assert_eq!(
            parse("SHEET 1 880 680").unwrap().sheet,
            Some(Sheet {
                page: 1,
                width: 880,
                height: 680,
            })
        );
    }

    /// `SHEET` with too few arguments → `MissingField` with the line number.
    #[test]
    fn sheet_rejects_missing_args() {
        let err = parse("VERSION 4\nSHEET 1 880").unwrap_err();
        assert!(matches!(err, Error::MissingField { .. }));
        assert_eq!(err_line(&err), 2);
    }

    /// `SHEET`: `page >= 1`, `width`/`height` not negative.
    #[test]
    fn sheet_validates_ranges() {
        assert!(matches!(
            parse("SHEET 0 880 680").unwrap_err(),
            Error::InvalidNumber { .. }
        ));
        assert!(matches!(
            parse("SHEET 1 -880 680").unwrap_err(),
            Error::InvalidNumber { .. }
        ));
        assert!(matches!(
            parse("SHEET 1 880 -680").unwrap_err(),
            Error::InvalidNumber { .. }
        ));
    }

    /// `WIRE` fills `wires`.
    #[test]
    fn wire_is_stored() {
        assert_eq!(
            parse("WIRE 160 96 224 96").unwrap().wires,
            vec![Wire {
                x1: 160,
                y1: 96,
                x2: 224,
                y2: 96
            }]
        );
    }

    /// `WIRE` with a non-numeric coordinate → `InvalidNumber`.
    #[test]
    fn wire_rejects_bad_number() {
        let err = parse("WIRE 1 2 abc 4").unwrap_err();
        assert!(matches!(err, Error::InvalidNumber { .. }));
        assert_eq!(err_line(&err), 1);
    }

    /// `FLAG` stores the name, including Ground `"0"`.
    #[test]
    fn flag_is_stored() {
        assert_eq!(
            parse("FLAG 160 96 0").unwrap().flags,
            vec![Flag {
                x: 160,
                y: 96,
                name: "0".to_string()
            }]
        );
    }

    /// `FLAG` with too many arguments → `UnexpectedToken`.
    #[test]
    fn flag_rejects_extra_args() {
        let err = parse("FLAG 160 96 Vin extra").unwrap_err();
        assert!(matches!(err, Error::UnexpectedToken { .. }));
    }

    /// `BUSTAP` fills `bustaps`.
    #[test]
    fn bustap_is_stored() {
        assert_eq!(
            parse("BUSTAP 160 96").unwrap().bustaps,
            vec![Bustap { x: 160, y: 96 }]
        );
    }

    /// `BUSTAP` with too few arguments → `MissingField`.
    #[test]
    fn bustap_rejects_missing_arg() {
        let err = parse("BUSTAP 160").unwrap_err();
        assert!(matches!(err, Error::MissingField { .. }));
    }

    /// Mixed file: meta and topology tokens end up in the correct fields.
    #[test]
    fn mixed_meta_and_topology() {
        let s = parse(
            "VERSION 4\nSHEET 1 880 680\nWIRE 160 96 224 96\n\
             FLAG 160 96 Vin\nFLAG 224 96 0\nBUSTAP 320 64\n",
        )
        .unwrap();
        assert_eq!(s.version.as_deref(), Some("4"));
        assert_eq!(
            s.sheet,
            Some(Sheet {
                page: 1,
                width: 880,
                height: 680
            })
        );
        assert_eq!(s.wires.len(), 1);
        assert_eq!(s.flags.len(), 2);
        assert_eq!(s.bustaps, vec![Bustap { x: 320, y: 64 }]);
    }

    /// SYMBOL + SYMATTR: attributes attach to the symbol; values are verbatim.
    #[test]
    fn symbol_collects_symattr() {
        let s = parse(
            "SYMBOL res 160 96 R0\n\
             SYMATTR InstName R1\n\
             SYMATTR Value 10k\n\
             SYMATTR SpiceLine model=ideal temp=25\n",
        )
        .unwrap();
        assert_eq!(s.symbols.len(), 1);
        let sym = &s.symbols[0];
        assert_eq!(sym.name, "res");
        assert_eq!(sym.x, 160);
        assert_eq!(sym.y, 96);
        assert_eq!(sym.orientation, Orientation::R0);
        assert_eq!(
            sym.attributes.get("InstName").map(String::as_str),
            Some("R1")
        );
        assert_eq!(sym.attributes.get("Value").map(String::as_str), Some("10k"));
        assert_eq!(
            sym.attributes.get("SpiceLine").map(String::as_str),
            Some("model=ideal temp=25")
        );
    }

    /// Two consecutive symbols: attributes do not mix.
    #[test]
    fn symbols_do_not_mix_attributes() {
        let s = parse(
            "SYMBOL res 160 96 R0\n\
             SYMATTR InstName R1\n\
             SYMBOL cap 320 96 M180\n\
             SYMATTR Value 100n\n",
        )
        .unwrap();
        assert_eq!(s.symbols.len(), 2);
        assert_eq!(
            s.symbols[0].attributes.get("InstName").map(String::as_str),
            Some("R1")
        );
        assert_eq!(s.symbols[0].attributes.len(), 1);
        assert_eq!(s.symbols[1].name, "cap");
        assert_eq!(s.symbols[1].orientation, Orientation::M180);
        assert_eq!(
            s.symbols[1].attributes.get("Value").map(String::as_str),
            Some("100n")
        );
    }

    /// SYMBOL without attributes → empty attribute map.
    #[test]
    fn symbol_without_attributes() {
        let s = parse("SYMBOL npn 80 40 R90").unwrap();
        assert_eq!(s.symbols.len(), 1);
        assert!(s.symbols[0].attributes.is_empty());
        assert_eq!(s.symbols[0].orientation, Orientation::R90);
    }

    /// SYMBOL as the last line → EOF flush works.
    #[test]
    fn eof_flushes_open_symbol() {
        let s = parse("SHEET 1 880 680\nSYMBOL res 160 96 R0\nSYMATTR InstName R9\n").unwrap();
        assert_eq!(s.symbols.len(), 1);
        assert_eq!(
            s.symbols[0].attributes.get("InstName").map(String::as_str),
            Some("R9")
        );
    }

    /// `SYMATTR` without an active SYMBOL → `OrphanedSymAttr` with the line number.
    #[test]
    fn orphaned_symattr_is_an_error() {
        let err = parse("VERSION 4\nSYMATTR Value 1k").unwrap_err();
        assert!(matches!(err, Error::OrphanedSymAttr { line: 2 }));
    }

    /// `SYMATTR` as the first line → `OrphanedSymAttr` on line 1.
    #[test]
    fn orphaned_symattr_first_line() {
        let err = parse("SYMATTR Value 1k").unwrap_err();
        assert!(matches!(err, Error::OrphanedSymAttr { line: 1 }));
    }

    /// Known structural lines (WIRE, SYMBOL, …) close the open symbol.
    #[test]
    fn non_symattr_lines_close_open_symbol() {
        let s = parse(
            "SYMBOL res 160 96 R0\n\
             SYMATTR InstName R1\n\
             WIRE 1 2 3 4\n\
             SYMBOL cap 320 96 R0\n\
             SYMATTR Value 100n\n",
        )
        .unwrap();
        assert_eq!(s.symbols.len(), 2);
        assert_eq!(s.wires.len(), 1);
    }

    /// SYMATTR values keep inner whitespace (verbatim).
    #[test]
    fn symattr_value_keeps_inner_whitespace() {
        let s = parse("SYMBOL res 0 0 R0\nSYMATTR SpiceLine   model=ideal   temp=25\n").unwrap();
        let sym = &s.symbols[0];
        assert_eq!(
            sym.attributes.get("SpiceLine").map(String::as_str),
            Some("model=ideal   temp=25")
        );
    }

    /// Duplicate SYMATTR keys: the last value wins.
    #[test]
    fn duplicate_symattr_keys_last_wins() {
        let s = parse("SYMBOL res 0 0 R0\nSYMATTR Value 1k\nSYMATTR Value 2k\n").unwrap();
        let sym = &s.symbols[0];
        assert_eq!(sym.attributes.len(), 1);
        assert_eq!(sym.attributes.get("Value").map(String::as_str), Some("2k"));
    }

    /// SYMBOL with too few or too many trailing tokens → error.
    #[test]
    fn symbol_arg_count_is_enforced() {
        let err = parse("SYMBOL res 160 96").unwrap_err();
        assert!(matches!(err, Error::MissingField { .. }));
        let err = parse("SYMBOL res 160 96 R0 extra").unwrap_err();
        assert!(matches!(err, Error::UnexpectedToken { .. }));
    }

    /// Unknown orientation → `InvalidToken` with the line number.
    #[test]
    fn symbol_invalid_orientation() {
        let err = parse("SYMBOL res 160 96 R45").unwrap_err();
        assert!(matches!(err, Error::InvalidToken { line: 1, .. }));
    }

    /// All 8 valid orientation tokens parse.
    #[test]
    fn all_orientations_parse() {
        for tok in ["R0", "R90", "R180", "R270", "M0", "M90", "M180", "M270"] {
            let s = parse(&format!("SYMBOL res 1 2 {tok}")).unwrap();
            assert_eq!(s.symbols.len(), 1);
            assert_eq!(s.symbols[0].name, "res");
        }
    }

    /// `!` directive: `is_command == true`, text verbatim including the prefix.
    #[test]
    fn text_command_directive() {
        let s = parse("TEXT 160 96 Left 4 !.tran 10m").unwrap();
        assert_eq!(s.texts.len(), 1);
        let text = &s.texts[0];
        assert_eq!(text.x, 160);
        assert_eq!(text.y, 96);
        assert_eq!(text.align, "Left");
        assert_eq!(text.size, 4);
        assert!(text.is_command);
        assert_eq!(text.text, "!.tran 10m");
    }

    /// `;` comment → not a command line.
    #[test]
    fn text_comment_is_not_command() {
        let s = parse("TEXT 0 0 Right 2 ; Anmerkung hier").unwrap();
        let text = &s.texts[0];
        assert!(!text.is_command);
        assert_eq!(text.align, "Right");
        assert_eq!(text.text, "; Anmerkung hier");
    }

    /// Plain text without prefix → not a command line.
    #[test]
    fn text_plain_is_not_command() {
        let s = parse("TEXT 0 0 Center 1 some label").unwrap();
        let text = &s.texts[0];
        assert!(!text.is_command);
        assert_eq!(text.align, "Center");
        assert_eq!(text.text, "some label");
    }

    /// Multiple spaces inside the content are preserved (verbatim).
    #[test]
    fn text_content_keeps_inner_whitespace() {
        let s = parse("TEXT 0 0 Left 1 a   b    c").unwrap();
        assert_eq!(s.texts[0].text, "a   b    c");
    }

    /// `size` or `content` missing → `MissingField` with the line number.
    #[test]
    fn text_missing_fields() {
        let err = parse("VERSION 4\nTEXT 0 0 Left").unwrap_err();
        assert!(matches!(err, Error::MissingField { .. }));
        assert_eq!(err_line(&err), 2);
        let err = parse("TEXT 0 0 Left 4").unwrap_err();
        assert!(matches!(err, Error::MissingField { .. }));
    }

    /// Invalid `align` → `InvalidToken` with the line number.
    #[test]
    fn text_invalid_align() {
        let err = parse("TEXT 0 0 top 4 hello").unwrap_err();
        assert!(matches!(err, Error::InvalidToken { line: 1, .. }));
    }

    /// Invalid `size` (non-numeric or `< 1`) → `InvalidNumber`.
    #[test]
    fn text_invalid_size() {
        assert!(matches!(
            parse("TEXT 0 0 Left 0 hello").unwrap_err(),
            Error::InvalidNumber { .. }
        ));
        assert!(matches!(
            parse("TEXT 0 0 Left abc hello").unwrap_err(),
            Error::InvalidNumber { .. }
        ));
    }

    /// Graphic primitives: all 4 styles per primitive, fields exact.
    #[test]
    fn line_all_styles() {
        for (tok, style) in [
            ("Normal", LineStyle::Normal),
            ("Dotted", LineStyle::Dotted),
            ("Dashed", LineStyle::Dashed),
            ("Bold", LineStyle::Bold),
        ] {
            let s = parse(&format!("LINE {tok} 0 0 10 20")).unwrap();
            assert_eq!(
                s.graphics,
                vec![GraphicPrimitive::Line {
                    style,
                    x1: 0,
                    y1: 0,
                    x2: 10,
                    y2: 20,
                    flag: None
                }]
            );
        }
    }

    /// `RECTANGLE` in all 4 styles (coordinates stay unchanged).
    #[test]
    fn rectangle_all_styles() {
        for (tok, style) in [
            ("Normal", LineStyle::Normal),
            ("Dotted", LineStyle::Dotted),
            ("Dashed", LineStyle::Dashed),
            ("Bold", LineStyle::Bold),
        ] {
            let s = parse(&format!("RECTANGLE {tok} 0 0 10 20")).unwrap();
            assert_eq!(
                s.graphics,
                vec![GraphicPrimitive::Rectangle {
                    style,
                    x1: 0,
                    y1: 0,
                    x2: 10,
                    y2: 20,
                    flag: None
                }]
            );
        }
    }

    /// `CIRCLE` in all 4 styles (bounding box stays unchanged).
    #[test]
    fn circle_all_styles() {
        for (tok, style) in [
            ("Normal", LineStyle::Normal),
            ("Dotted", LineStyle::Dotted),
            ("Dashed", LineStyle::Dashed),
            ("Bold", LineStyle::Bold),
        ] {
            let s = parse(&format!("CIRCLE {tok} 0 0 10 20")).unwrap();
            assert_eq!(
                s.graphics,
                vec![GraphicPrimitive::Circle {
                    style,
                    x1: 0,
                    y1: 0,
                    x2: 10,
                    y2: 20,
                    flag: None
                }]
            );
        }
    }

    /// `ARC` in all 4 styles (8 coordinates exact).
    #[test]
    fn arc_all_styles() {
        for (tok, style) in [
            ("Normal", LineStyle::Normal),
            ("Dotted", LineStyle::Dotted),
            ("Dashed", LineStyle::Dashed),
            ("Bold", LineStyle::Bold),
        ] {
            let s = parse(&format!("ARC {tok} 1 2 3 4 5 6 7 8")).unwrap();
            assert_eq!(
                s.graphics,
                vec![GraphicPrimitive::Arc {
                    style,
                    x1: 1,
                    y1: 2,
                    x2: 3,
                    y2: 4,
                    x3: 5,
                    y3: 6,
                    x4: 7,
                    y4: 8,
                    flag: None
                }]
            );
        }
    }

    /// ARC with too few trailing tokens → `MissingField`; the 9th number is the
    /// optional closing flag; the 10th number → `UnexpectedToken`.
    #[test]
    fn arc_arg_count_and_flag_are_enforced() {
        let err = parse("VERSION 4\nARC Normal 1 2 3 4 5 6 7").unwrap_err();
        assert!(matches!(err, Error::MissingField { .. }));
        assert_eq!(err_line(&err), 2);
        let s = parse("ARC Normal 1 2 3 4 5 6 7 8 9").unwrap();
        assert_eq!(
            s.graphics,
            vec![GraphicPrimitive::Arc {
                style: LineStyle::Normal,
                x1: 1,
                y1: 2,
                x2: 3,
                y2: 4,
                x3: 5,
                y3: 6,
                x4: 7,
                y4: 8,
                flag: Some(9)
            }]
        );
        let err = parse("ARC Normal 1 2 3 4 5 6 7 8 9 10").unwrap_err();
        assert!(matches!(err, Error::UnexpectedToken { line: 1, .. }));
    }

    /// Invalid style (`DottedD`) → `InvalidToken` with the line number.
    #[test]
    fn graphics_invalid_style() {
        let err = parse("LINE DottedD 0 0 1 1").unwrap_err();
        assert!(matches!(err, Error::InvalidToken { line: 1, .. }));
    }

    /// Negative coordinates are accepted (syntax check only).
    #[test]
    fn graphics_accept_negative_coords() {
        let s = parse("RECTANGLE Bold -5 -10 -1 -1").unwrap();
        assert_eq!(
            s.graphics,
            vec![GraphicPrimitive::Rectangle {
                style: LineStyle::Bold,
                x1: -5,
                y1: -10,
                x2: -1,
                y2: -1,
                flag: None
            }]
        );
    }

    /// A numeric closing flag on `LINE`/`RECTANGLE`/`CIRCLE` is kept as
    /// `flag: Some(..)` (real LTspice files write e.g. 2/4).
    #[test]
    fn graphics_trailing_flags_are_kept() {
        let s = parse("LINE Normal 1 2 3 4 2\nRECTANGLE Dashed 0 0 5 5 4\nCIRCLE Bold 0 0 4 4 0")
            .unwrap();
        assert_eq!(
            s.graphics,
            vec![
                GraphicPrimitive::Line {
                    style: LineStyle::Normal,
                    x1: 1,
                    y1: 2,
                    x2: 3,
                    y2: 4,
                    flag: Some(2)
                },
                GraphicPrimitive::Rectangle {
                    style: LineStyle::Dashed,
                    x1: 0,
                    y1: 0,
                    x2: 5,
                    y2: 5,
                    flag: Some(4)
                },
                GraphicPrimitive::Circle {
                    style: LineStyle::Bold,
                    x1: 0,
                    y1: 0,
                    x2: 4,
                    y2: 4,
                    flag: Some(0)
                }
            ]
        );
    }

    /// Non-numeric closing flag → `InvalidNumber` with the line number.
    #[test]
    fn graphics_non_numeric_flag_is_invalid_number() {
        let err = parse("LINE Normal 1 2 3 4 abc").unwrap_err();
        assert!(matches!(err, Error::InvalidNumber { line: 1, .. }));
    }

    /// Two extra trailing tokens → `UnexpectedToken`.
    #[test]
    fn graphics_two_trailing_tokens_are_rejected() {
        let err = parse("LINE Normal 1 2 3 4 2 3").unwrap_err();
        assert!(matches!(err, Error::UnexpectedToken { line: 1, .. }));
    }

    /// A graphic line after an open SYMBOL closes the symbol.
    #[test]
    fn graphics_line_closes_open_symbol() {
        let s = parse("SYMBOL res 1 2 R0\nSYMATTR InstName R1\nLINE Normal 0 0 5 5\n").unwrap();
        assert_eq!(s.symbols.len(), 1);
        assert_eq!(
            s.symbols[0].attributes.get("InstName").map(String::as_str),
            Some("R1")
        );
        assert_eq!(s.graphics.len(), 1);
    }

    /// A TEXT line after an open SYMBOL closes the symbol.
    #[test]
    fn text_line_closes_open_symbol() {
        let s = parse(
            "SYMBOL res 160 96 R0\n\
             SYMATTR InstName R1\n\
             TEXT 0 0 Left 4 caption text\n",
        )
        .unwrap();
        assert_eq!(s.symbols.len(), 1);
        assert_eq!(
            s.symbols[0].attributes.get("InstName").map(String::as_str),
            Some("R1")
        );
        assert_eq!(s.texts.len(), 1);
    }

    /// WINDOW lines between SYMBOL and SYMATTR do not close the symbol and
    /// land typed in `Symbol.windows`.
    #[test]
    fn window_lines_between_symbol_and_symattr() {
        let s = parse(
            "SYMBOL res 160 96 R0\n\
             WINDOW 1 60 70 Value 1\n\
             WINDOW 3 60 70 SpiceLine 0\n\
             SYMATTR InstName R1\n\
             SYMATTR Value 10k\n",
        )
        .unwrap();
        assert_eq!(s.symbols.len(), 1);
        let sym = &s.symbols[0];
        assert_eq!(
            sym.windows,
            vec![
                WindowSpec {
                    index: 1,
                    x: 60,
                    y: 70,
                    name: "Value".to_string(),
                    visible: 1
                },
                WindowSpec {
                    index: 3,
                    x: 60,
                    y: 70,
                    name: "SpiceLine".to_string(),
                    visible: 0
                }
            ]
        );
        assert_eq!(
            sym.attributes.get("InstName").map(String::as_str),
            Some("R1")
        );
        assert_eq!(sym.attributes.get("Value").map(String::as_str), Some("10k"));
        assert!(sym.extras.is_empty());
        assert!(s.extras.is_empty());
    }

    /// Unknown tokens between SYMBOL and SYMATTR: no error, kept raw in
    /// `Symbol.extras`.
    #[test]
    fn unknown_lines_in_symbol_scope_are_kept() {
        let s = parse(
            "SYMBOL npn 480 64 R0\n\
             IOPIN 16 32 left 255\n\
             DATAFLAG 480 64 2\n\
             SYMATTR InstName Q1\n",
        )
        .unwrap();
        assert_eq!(s.symbols.len(), 1);
        let sym = &s.symbols[0];
        assert_eq!(
            sym.extras,
            vec!["IOPIN 16 32 left 255", "DATAFLAG 480 64 2"]
        );
        assert_eq!(
            sym.attributes.get("InstName").map(String::as_str),
            Some("Q1")
        );
        assert!(s.extras.is_empty());
    }

    /// Unknown lines without an open symbol land raw in `Schematic.extras`.
    #[test]
    fn unknown_lines_outside_symbol_scope_are_kept() {
        let s = parse("IOPIN 16 32 left 255\nVERSION 4\nDATAFLAG 480 64 2\n").unwrap();
        assert_eq!(s.extras, vec!["IOPIN 16 32 left 255", "DATAFLAG 480 64 2"]);
        assert!(s.symbols.is_empty());
        assert_eq!(s.version.as_deref(), Some("4"));
    }

    /// Malformed WINDOW in symbol scope (≠ 5 fields) → raw in
    /// `Symbol.extras`, no error.
    #[test]
    fn malformed_window_is_kept_raw() {
        let s = parse("SYMBOL res 160 96 R0\nWINDOW 1 2 3\nSYMATTR InstName R1\n").unwrap();
        let sym = &s.symbols[0];
        assert!(sym.windows.is_empty());
        assert_eq!(sym.extras, vec!["WINDOW 1 2 3"]);
        assert_eq!(
            sym.attributes.get("InstName").map(String::as_str),
            Some("R1")
        );
    }

    /// WINDOW outside symbol scope → raw in `Schematic.extras`.
    #[test]
    fn window_outside_symbol_scope_is_kept_raw() {
        let s = parse("WINDOW 1 60 70 Value 1\nSYMBOL res 160 96 R0\n").unwrap();
        assert_eq!(s.extras, vec!["WINDOW 1 60 70 Value 1"]);
        assert!(s.symbols[0].windows.is_empty());
        assert!(s.symbols[0].extras.is_empty());
    }
}
