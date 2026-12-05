//! Parser for LTspice `.asy` symbol definition files (Task 09).
//!
//! Parses `Version`, `SYMBOLTYPE`, `SYMATTR`, `WINDOW`, `LINE`,
//! `RECTANGLE`, `CIRCLE`, `ARC`, `TEXT`, `PIN`, `PINATTR` into [AsySymbol];
//! unknown lines (e.g. `DRAW`, `ATTRDEF`, `SYMKEY`, `IOPIN`) are silently
//! ignored — there is **no** roundtrip variant for `.asy` files (unlike
//! `.asc`).
//!
//! Contract: `docs/documentation.md`, section "Symbol-Rendering (.asy)";
//! format basis: `ltspice_asy_specification.md`.

use std::collections::HashMap;

use serde::Serialize;

use crate::error::Error;
use crate::model::{GraphicPrimitive, WindowSpec};

/// A fully parsed LTspice symbol (`.asy` file).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AsySymbol {
    /// Version string from the mandatory `Version` line (e.g. `"4"`).
    pub version: String,
    /// Token from the `SYMBOLTYPE` line (`"CELL"`/`"BLOCK"`, verbatim);
    /// `None` if no `SYMBOLTYPE` line is present.
    #[serde(rename = "symbolType")]
    pub symbol_type: Option<String>,
    /// `SYMATTR` key→value (duplicates: last value wins).
    pub properties: HashMap<String, String>,
    /// `WINDOW` lines (visibility slots).
    pub windows: Vec<WindowSpec>,
    /// Graphic primitives (`LINE`, `RECTANGLE`, `CIRCLE`, `ARC`).
    pub graphics: Vec<GraphicPrimitive>,
    /// Text lines (`TEXT`).
    pub texts: Vec<AsyText>,
    /// Pin definitions (`PIN`) including bound `PINATTR` properties.
    pub pins: Vec<AsyPin>,
}

/// A `TEXT` line from a `.asy` file.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AsyText {
    /// Position X.
    pub x: i32,
    /// Position Y.
    pub y: i32,
    /// Justification verbatim (`Left`, `Center`, `Right`, …);
    /// empty for the tolerated short form.
    pub justification: String,
    /// The full text up to end of line (verbatim).
    pub text: String,
}

/// A `PIN` line from a `.asy` file including `PINATTR` properties.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AsyPin {
    /// Position X.
    pub x: i32,
    /// Position Y.
    pub y: i32,
    /// Justification verbatim (the corpus mostly uses `NONE`).
    pub justification: String,
    /// Pin offset.
    pub offset: i32,
    /// Optional pin name verbatim (e.g. `+`, `-`, `NC+`);
    /// `None` if the `PIN` line had no name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// `PINATTR` key→value (duplicates: last value wins).
    pub properties: HashMap<String, String>,
}

/// Converts the sequence `(line number, line)` into an [AsySymbol].
///
/// Rules (see `docs/documentation.md`, „Symbol-Rendering (.asy)"):
/// - Keywords are case-insensitive.
/// - The first non-empty line must be `Version <n>`, otherwise
///   [Error::MissingVersion] (empty file: line 1).
/// - `PINATTR` binds to the most recently defined `PIN`, otherwise
///   [Error::OrphanedPinAttr].
/// - Unknown lines are silently ignored.
pub(crate) fn parse_asy_lines<I>(lines: I) -> Result<AsySymbol, Error>
where
    I: IntoIterator<Item = (usize, String)>,
{
    let mut sym = AsySymbol {
        version: String::new(),
        symbol_type: None,
        properties: HashMap::new(),
        windows: Vec::new(),
        graphics: Vec::new(),
        texts: Vec::new(),
        pins: Vec::new(),
    };
    let mut version_seen = false;
    for (line_no, line) in lines {
        let mut tokens = line.split_whitespace();
        let Some(word) = tokens.next() else {
            continue; // empty line
        };
        if !version_seen {
            // The first non-empty line must be `Version <n>`.
            if !word.eq_ignore_ascii_case("Version") {
                return Err(Error::MissingVersion { line: line_no });
            }
            sym.version = version_arg(line_no, tokens)?;
            version_seen = true;
            continue;
        }
        let key = word.to_ascii_lowercase();
        match key.as_str() {
            "version" => {
                sym.version = version_arg(line_no, tokens)?;
            }
            "symboltype" => {
                let args: Vec<&str> = tokens.collect();
                if args.is_empty() {
                    return Err(Error::MissingField {
                        line: line_no,
                        token: "SYMBOLTYPE",
                        field: String::from("type"),
                    });
                }
                if args.len() > 1 {
                    return Err(Error::UnexpectedToken {
                        line: line_no,
                        expected: String::from("end of line"),
                        found: args[1].to_string(),
                    });
                }
                if !(args[0].eq_ignore_ascii_case("CELL") || args[0].eq_ignore_ascii_case("BLOCK"))
                {
                    return Err(Error::InvalidToken {
                        line: line_no,
                        token: "SYMBOLTYPE",
                        field: String::from("type"),
                        found: args[0].to_string(),
                    });
                }
                sym.symbol_type = Some(args[0].to_string());
            }
            "symattr" => {
                let (key, value) = key_value(line_no, "SYMATTR", &line)?;
                sym.properties.insert(key, value);
            }
            "window" => {
                // `WINDOW <index> <x> <y> <just> [<n>]`: as in `.asc`
                // (4 or 5 arguments). The fifth field is the LTspice text
                // size; in `.asy` it may be missing (only in the corpus
                // `sym/…/WL-SIRW.asy`) — then the KiCad "Font Size Mapping"
                // equivalent applies: size 0 → `2`, hence default
                // `visible: 2` (corpus convention `2`; `just` ∈
                // Left/Center/Top/Bottom/Right, `n` ∈ 0..=5).
                let args: Vec<&str> = tokens.collect();
                if args.len() < 4 {
                    let field = match args.len() {
                        0 => "index",
                        1 => "x",
                        2 => "y",
                        _ => "justification",
                    };
                    return Err(Error::MissingField {
                        line: line_no,
                        token: "WINDOW",
                        field: field.to_string(),
                    });
                }
                if args.len() > 5 {
                    return Err(Error::UnexpectedToken {
                        line: line_no,
                        expected: String::from("end of line"),
                        found: args[5].to_string(),
                    });
                }
                sym.windows.push(WindowSpec {
                    index: int32(line_no, "index", args[0])?,
                    x: int32(line_no, "x", args[1])?,
                    y: int32(line_no, "y", args[2])?,
                    name: args[3].to_string(),
                    visible: if args.len() == 5 {
                        int32(line_no, "visible", args[4])?
                    } else {
                        2
                    },
                });
            }
            "line" | "rectangle" | "circle" | "arc" => {
                let keyword = match key.as_str() {
                    "line" => "LINE",
                    "rectangle" => "RECTANGLE",
                    "circle" => "CIRCLE",
                    _ => "ARC",
                };
                let n_coords = if keyword == "ARC" { 8usize } else { 4 };
                let args: Vec<&str> = tokens.collect();
                let (style, c, width) = graphic_args(line_no, keyword, &args, n_coords)?;
                let primitive = match keyword {
                    "LINE" => GraphicPrimitive::Line {
                        style,
                        x1: c[0],
                        y1: c[1],
                        x2: c[2],
                        y2: c[3],
                        flag: width,
                    },
                    "RECTANGLE" => GraphicPrimitive::Rectangle {
                        style,
                        x1: c[0],
                        y1: c[1],
                        x2: c[2],
                        y2: c[3],
                        flag: width,
                    },
                    "CIRCLE" => GraphicPrimitive::Circle {
                        style,
                        x1: c[0],
                        y1: c[1],
                        x2: c[2],
                        y2: c[3],
                        flag: width,
                    },
                    _ => GraphicPrimitive::Arc {
                        style,
                        x1: c[0],
                        y1: c[1],
                        x2: c[2],
                        y2: c[3],
                        x3: c[4],
                        y3: c[5],
                        x4: c[6],
                        y4: c[7],
                        flag: width,
                    },
                };
                sym.graphics.push(primitive);
            }
            "text" => {
                let args: Vec<&str> = tokens.collect();
                if args.len() < 2 {
                    let field = if args.is_empty() { "x" } else { "y" };
                    return Err(Error::MissingField {
                        line: line_no,
                        token: "TEXT",
                        field: field.to_string(),
                    });
                }
                if args.len() == 2 {
                    return Err(Error::MissingField {
                        line: line_no,
                        token: "TEXT",
                        field: String::from("text"),
                    });
                }
                let x = int32(line_no, "x", args[0])?;
                let y = int32(line_no, "y", args[1])?;
                // Forms: 3 arguments = tolerated short form `<x> <y>
                // <text…>`; 4 arguments = full form if the 4th argument is a
                // size (`n`) — otherwise short form; ≥ 5 arguments = full
                // form `<x> <y> <just> <n> <text…>`.
                let short = match args.len() {
                    3 => true,
                    4 => args[3].parse::<i32>().is_err(),
                    _ => false,
                };
                if short {
                    let text = payload_after(&line, 3).ok_or_else(|| Error::MissingField {
                        line: line_no,
                        token: "TEXT",
                        field: String::from("text"),
                    })?;
                    sym.texts.push(AsyText {
                        x,
                        y,
                        justification: String::new(),
                        text: text.to_string(),
                    });
                } else {
                    // Full form `<x> <y> <just> <n> <text…>`; the size
                    // `<n>` is parsed but not stored.
                    let justification = args[2].to_string();
                    int32(line_no, "n", args[3])?;
                    if args.len() < 5 {
                        return Err(Error::MissingField {
                            line: line_no,
                            token: "TEXT",
                            field: String::from("text"),
                        });
                    }
                    let text = payload_after(&line, 5).ok_or_else(|| Error::MissingField {
                        line: line_no,
                        token: "TEXT",
                        field: String::from("text"),
                    })?;
                    sym.texts.push(AsyText {
                        x,
                        y,
                        justification,
                        text: text.to_string(),
                    });
                }
            }
            "pin" => {
                let args: Vec<&str> = tokens.collect();
                if args.len() < 4 {
                    let field = match args.len() {
                        0 => "x",
                        1 => "y",
                        2 => "just",
                        _ => "offset",
                    };
                    return Err(Error::MissingField {
                        line: line_no,
                        token: "PIN",
                        field: field.to_string(),
                    });
                }
                if args.len() > 5 {
                    return Err(Error::UnexpectedToken {
                        line: line_no,
                        expected: String::from("end of line"),
                        found: args[5].to_string(),
                    });
                }
                sym.pins.push(AsyPin {
                    x: int32(line_no, "x", args[0])?,
                    y: int32(line_no, "y", args[1])?,
                    justification: args[2].to_string(),
                    offset: int32(line_no, "offset", args[3])?,
                    name: args.get(4).map(|s| s.to_string()),
                    properties: HashMap::new(),
                });
            }
            "pinattr" => {
                let (key, value) = key_value(line_no, "PINATTR", &line)?;
                let Some(pin) = sym.pins.last_mut() else {
                    return Err(Error::OrphanedPinAttr { line: line_no });
                };
                pin.properties.insert(key, value);
            }
            // Unknown lines (DRAW, ATTRDEF, SYMKEY, IOPIN, …) are silently
            // ignored — no roundtrip variant for `.asy`.
            _ => {}
        }
    }
    if !version_seen {
        return Err(Error::MissingVersion { line: 1 });
    }
    Ok(sym)
}

/// Reads the mandatory argument of a `Version` line (exactly 1 token).
fn version_arg<'a>(
    line_no: usize,
    mut tokens: impl Iterator<Item = &'a str>,
) -> Result<String, Error> {
    let Some(arg) = tokens.next() else {
        return Err(Error::MissingField {
            line: line_no,
            token: "VERSION",
            field: String::from("version"),
        });
    };
    if tokens.next().is_some() {
        return Err(Error::UnexpectedToken {
            line: line_no,
            expected: String::from("end of line"),
            found: arg.to_string(),
        });
    }
    Ok(arg.to_string())
}

/// Splits `<keyword> <key> <value…>` into key and value (both verbatim;
/// the value comes from the original line so inner whitespace is preserved).
fn key_value(line_no: usize, keyword: &'static str, line: &str) -> Result<(String, String), Error> {
    // The keyword match guarantees that the (trimmed) line starts with the
    // keyword (case-insensitive).
    let trimmed = line.trim_start();
    let rest = trimmed
        .get(keyword.len()..)
        .unwrap_or_default()
        .trim_start();
    let Some(idx) = rest.find(char::is_whitespace) else {
        let field = if rest.is_empty() { "key" } else { "value" };
        return Err(Error::MissingField {
            line: line_no,
            token: keyword,
            field: field.to_string(),
        });
    };
    Ok((rest[..idx].to_string(), rest[idx..].trim().to_string()))
}

/// Returns the rest of the line after the first `n` tokens, trimmed at the
/// front and back; inner whitespace is preserved.
///
/// Returns `None` if the line has fewer than `n` non-empty tokens.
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

/// Parses `<style> <coordinates…> [width]` for the graphic tokens
/// (`LINE`, `RECTANGLE`, `CIRCLE`, `ARC`) in `.asy` files.
///
/// Style tokens: `Normal` and `Wide` (→ `LineStyle::Bold`); `Dotted`/`Dashed`
/// are rejected in `.asy` ([Error::InvalidToken]). The optional numeric
/// trailing argument is the `width`; a second extra token is
/// [Error::UnexpectedToken].
fn graphic_args(
    line_no: usize,
    keyword: &'static str,
    args: &[&str],
    n_coords: usize,
) -> Result<(crate::model::LineStyle, [i32; 8], Option<i32>), Error> {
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
    let style = match args[0] {
        s if s.eq_ignore_ascii_case("Normal") => crate::model::LineStyle::Normal,
        s if s.eq_ignore_ascii_case("Wide") => crate::model::LineStyle::Bold,
        _ => {
            return Err(Error::InvalidToken {
                line: line_no,
                token: keyword,
                field: String::from("style"),
                found: args[0].to_string(),
            })
        }
    };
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
    let width = args
        .get(base)
        .map(|tok| int32(line_no, "width", tok))
        .transpose()?;
    Ok((style, coords, width))
}

/// Parses a coordinate/size argument as `i32`.
///
/// Parse and range errors are converted to [Error::InvalidNumber].
fn int32(line: usize, field: &str, tok: &str) -> Result<i32, Error> {
    tok.parse::<i32>().map_err(|_| Error::InvalidNumber {
        line,
        field: field.to_string(),
        found: tok.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::LineStyle;

    /// Produces the `(line number, line)` pairs of an input string.
    fn lines_of<'a>(input: &'a str) -> impl Iterator<Item = (usize, String)> + 'a {
        input
            .split('\n')
            .enumerate()
            .map(|(i, l)| (i + 1, l.to_string()))
    }

    /// Parses a string directly into an [AsySymbol] (test shortcut).
    fn parse(input: &str) -> Result<AsySymbol, Error> {
        parse_asy_lines(lines_of(input))
    }

    /// The first non-empty line must be `Version` (empty file: line 1).
    #[test]
    fn missing_version_is_an_error() {
        let err = parse("").unwrap_err();
        assert!(matches!(err, Error::MissingVersion { line: 1 }));
        let err = parse("\n\n").unwrap_err();
        assert!(matches!(err, Error::MissingVersion { line: 1 }));
        let err = parse("SYMATTR Value 1k").unwrap_err();
        assert!(matches!(err, Error::MissingVersion { line: 1 }));
        // First non-empty line on line 3 → error on line 3.
        let err = parse("\n\nSYMATTR Value 1k").unwrap_err();
        assert!(matches!(err, Error::MissingVersion { line: 3 }));
    }

    /// `Version` with a differing argument count → error cases.
    #[test]
    fn version_arg_count_is_enforced() {
        let err = parse("VERSION").unwrap_err();
        assert!(matches!(err, Error::MissingField { .. }));
        let err = parse("VERSION 4 extra").unwrap_err();
        assert!(matches!(err, Error::UnexpectedToken { line: 1, .. }));
    }

    /// `SYMBOLTYPE`: only `CELL`/`BLOCK` (case-insensitive, verbatim).
    #[test]
    fn symboltype_is_cell_or_block() {
        assert_eq!(
            parse("Version 4\nSYMBOLTYPE cell")
                .unwrap()
                .symbol_type
                .as_deref(),
            Some("cell")
        );
        assert_eq!(
            parse("Version 4\nSYMBOLTYPE BLOCK")
                .unwrap()
                .symbol_type
                .as_deref(),
            Some("BLOCK")
        );
        assert_eq!(parse("Version 4").unwrap().symbol_type.as_deref(), None);
        let err = parse("Version 4\nSYMBOLTYPE GURU").unwrap_err();
        assert!(matches!(err, Error::InvalidToken { line: 2, .. }));
        let err = parse("Version 4\nSYMBOLTYPE").unwrap_err();
        assert!(matches!(err, Error::MissingField { line: 2, .. }));
        let err = parse("Version 4\nSYMBOLTYPE CELL extra").unwrap_err();
        assert!(matches!(err, Error::UnexpectedToken { line: 2, .. }));
    }

    /// `SYMATTR` stores key→value verbatim; last value wins.
    #[test]
    fn symattr_properties() {
        let s =
            parse("Version 4\nSYMATTR VALUE 1k\nSYMATTR VALUE 2k\nSYMATTR SpiceLine  temp = 25\n")
                .unwrap();
        assert_eq!(s.properties.len(), 2);
        assert_eq!(s.properties.get("VALUE").map(String::as_str), Some("2k"));
        assert_eq!(
            s.properties.get("SpiceLine").map(String::as_str),
            Some("temp = 25")
        );
        let err = parse("Version 4\nSYMATTR Value").unwrap_err();
        assert!(matches!(err, Error::MissingField { line: 2, .. }));
    }

    /// `WINDOW <index> <x> <y> <just> <n>`: exactly 5 arguments as in `.asc`;
    /// `(just)` arrives as `name`, `(n)` verbatim into `visible`.
    #[test]
    fn window_parses_five_tokens() {
        let s = parse("Version 4\nWINDOW 0 31 40 Left 2\nWINDOW 39 -64 64 Center 1\n").unwrap();
        assert_eq!(
            s.windows,
            vec![
                WindowSpec {
                    index: 0,
                    x: 31,
                    y: 40,
                    name: "Left".to_string(),
                    visible: 2
                },
                WindowSpec {
                    index: 39,
                    x: -64,
                    y: 64,
                    name: "Center".to_string(),
                    visible: 1
                }
            ]
        );
        let err = parse("Version 4\nWINDOW 1 60 70").unwrap_err();
        assert!(matches!(
            err,
            Error::MissingField {
                line: 2,
                field,
                ..
            } if field == "justification"
        ));
        let err = parse("Version 4\nWINDOW 1 60 70 Left 2 3").unwrap_err();
        assert!(matches!(err, Error::UnexpectedToken { line: 2, .. }));
        let err = parse("Version 4\nWINDOW 1 x 70 Left 2").unwrap_err();
        assert!(matches!(err, Error::InvalidNumber { line: 2, .. }));
    }

    /// `.asy`-`WINDOW` may omit the size field `<n>` (the only corpus
    /// exception `sym/…/WL-SIRW.asy`): 4 arguments → `visible` default
    /// `2` (KiCad "Font Size Mapping": `.asy` size 0 counts as 2).
    /// (3- and 6+/missing-field error cases: `window_parses_five_tokens`.)
    #[test]
    fn window_four_args_defaults_visible_two() {
        let s = parse("Version 4\nWINDOW 0 17 -44 Left\n").unwrap();
        assert_eq!(
            s.windows,
            vec![WindowSpec {
                index: 0,
                x: 17,
                y: -44,
                name: "Left".to_string(),
                visible: 2
            }]
        );
    }

    /// Graphic primitives: `Normal` + `Wide` (→ `Bold`); `Dotted`/`Dashed`
    /// are rejected.
    #[test]
    fn graphics_styles() {
        for (tok, style) in [("Normal", LineStyle::Normal), ("Wide", LineStyle::Bold)] {
            let s = parse(&format!("Version 4\nLINE {tok} 0 0 10 20")).unwrap();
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
        for tok in ["Dotted", "Dashed"] {
            let err = parse(&format!("Version 4\nLINE {tok} 0 0 10 20")).unwrap_err();
            assert!(matches!(err, Error::InvalidToken { line: 2, .. }));
        }
    }

    /// The optional trailing `width` argument is stored as `flag`.
    #[test]
    fn graphics_width_flag_is_kept() {
        let s = parse("Version 4\nLINE Normal 1 2 3 4 2\nARC Wide 1 2 3 4 5 6 7 8 1\n").unwrap();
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
                GraphicPrimitive::Arc {
                    style: LineStyle::Bold,
                    x1: 1,
                    y1: 2,
                    x2: 3,
                    y2: 4,
                    x3: 5,
                    y3: 6,
                    x4: 7,
                    y4: 8,
                    flag: Some(1)
                }
            ]
        );
        let err = parse("Version 4\nLINE Normal 1 2").unwrap_err();
        assert!(matches!(err, Error::MissingField { line: 2, .. }));
        let err = parse("Version 4\nLINE Normal 1 2 3 4 2 3").unwrap_err();
        assert!(matches!(err, Error::UnexpectedToken { line: 2, .. }));
        let err = parse("Version 4\nLINE Normal 1 2 a b").unwrap_err();
        assert!(matches!(err, Error::InvalidNumber { line: 2, .. }));
    }

    /// `TEXT` full form: just + n (parsed) + text verbatim (inner whitespace).
    #[test]
    fn text_full_form() {
        let s = parse("Version 4\nTEXT 16 40 Left 4 hello   world !dir").unwrap();
        assert_eq!(
            s.texts,
            vec![AsyText {
                x: 16,
                y: 40,
                justification: "Left".to_string(),
                text: "hello   world !dir".to_string()
            }]
        );
        // Tolerated short form `<x> <y> <text…>` (just = empty).
        let s = parse("Version 4\nTEXT 5 20 a label").unwrap();
        assert_eq!(
            s.texts,
            vec![AsyText {
                x: 5,
                y: 20,
                justification: String::new(),
                text: "a label".to_string()
            }]
        );
        // Three-argument short form.
        let s = parse("Version 4\nTEXT 30 40 hello world").unwrap();
        assert_eq!(s.texts[0].text, "hello world");
        let err = parse("Version 4\nTEXT 1 2").unwrap_err();
        assert!(matches!(err, Error::MissingField { line: 2, .. }));
        let err = parse("Version 4\nTEXT 1 2 Left 4").unwrap_err();
        assert!(matches!(err, Error::MissingField { line: 2, .. }));
        let err = parse("Version 4\nTEXT 1 2 Left abc hello").unwrap_err();
        assert!(matches!(err, Error::InvalidNumber { line: 2, .. }));
    }

    /// `PIN` with and without name; `+`/`-`/`NC+` verbatim; exactly 4/5 arguments.
    #[test]
    fn pin_with_and_without_name() {
        let s = parse("Version 4\nPIN -5 20 NONE 0 +\nPIN 5 20 NC+ 4 -\nPIN 0 0 NONE 0\n").unwrap();
        assert_eq!(
            s.pins,
            vec![
                AsyPin {
                    x: -5,
                    y: 20,
                    justification: "NONE".to_string(),
                    offset: 0,
                    name: Some("+".to_string()),
                    properties: HashMap::new()
                },
                AsyPin {
                    x: 5,
                    y: 20,
                    justification: "NC+".to_string(),
                    offset: 4,
                    name: Some("-".to_string()),
                    properties: HashMap::new()
                },
                AsyPin {
                    x: 0,
                    y: 0,
                    justification: "NONE".to_string(),
                    offset: 0,
                    name: None,
                    properties: HashMap::new()
                }
            ]
        );
        let err = parse("Version 4\nPIN 1 2 NONE").unwrap_err();
        assert!(matches!(err, Error::MissingField { line: 2, .. }));
        let err = parse("Version 4\nPIN 1 2 NONE 0 a b").unwrap_err();
        assert!(matches!(err, Error::UnexpectedToken { line: 2, .. }));
        let err = parse("Version 4\nPIN a 2 NONE 0").unwrap_err();
        assert!(matches!(err, Error::InvalidNumber { line: 2, .. }));
    }

    /// `PINATTR` binds to the last pin; duplicates: last wins;
    /// without pin → [Error::OrphanedPinAttr] with line number.
    #[test]
    fn pinattr_binds_to_last_pin() {
        let s = parse(
            "Version 4\n\
             PIN 1 2 NONE 0 A\n\
             PINATTR SPICEORDER 1\n\
             PINATTR SPICEORDER 2\n\
             PIN 3 4 RIGHT 0 B\n\
             PINATTR NAME my pin\n",
        )
        .unwrap();
        assert_eq!(s.pins.len(), 2);
        assert_eq!(
            s.pins[0].properties.get("SPICEORDER").map(String::as_str),
            Some("2")
        );
        assert_eq!(
            s.pins[1].properties.get("NAME").map(String::as_str),
            Some("my pin")
        );
        let err = parse("Version 4\nPINATTR SPICEORDER 1").unwrap_err();
        assert!(matches!(err, Error::OrphanedPinAttr { line: 2 }));
        let err = parse("Version 4\nPIN 1 2 NONE 0\nPINATTR NAME").unwrap_err();
        assert!(matches!(err, Error::MissingField { line: 3, .. }));
    }

    /// Unknown lines (DRAW, ATTRDEF, SYMKEY, IOPIN, …) → ignored.
    #[test]
    fn unknown_lines_are_ignored() {
        let s = parse(
            "Version 4\n\
             SYMATTR NAME res\n\
             DRAW 0 0 -10 22 0 22 2\n\
             ATTRDEF 0\n\
             ATTRNAME VALUE\n\
             SYMKEY 0 10 0\n\
             PIN 10 22 NONE 0\n",
        )
        .unwrap();
        assert!(s.properties.contains_key("NAME"));
        assert!(s.texts.is_empty());
        assert!(s.pins.len() == 1);
    }

    /// Keywords are case-insensitive.
    #[test]
    fn keywords_are_case_insensitive() {
        let s = parse("VERSION 4\nsymboltype CELL\nline normal 0 0 1 1\npin 5 2 none 0").unwrap();
        assert_eq!(s.version, "4");
        assert_eq!(s.symbol_type.as_deref(), Some("CELL"));
        assert_eq!(s.graphics.len(), 1);
        assert_eq!(s.pins.len(), 1);
        assert_eq!(s.pins[0].justification, "none");
    }

    /// Complete synthetic file: all fields together.
    #[test]
    fn full_synthetic_file() {
        let s = parse(
            "Version 4\n\
             SYMBOLTYPE CELL\n\
             SYMATTR NAME res\n\
             WINDOW 1 32 38 Left 2\n\
             LINE Normal 0 22 10 22\n\
             RECTANGLE Wide 10 10 40 34 2\n\
             CIRCLE Normal 50 0 60 10\n\
             ARC Wide 1 2 3 4 5 6 7 8\n\
             TEXT 16 40 Left 4 1kΩ\n\
             PIN 0 22 NONE 0 +\n\
             PINATTR SPICEORDER 1\n\
             PIN 50 22 NONE 0 -\n",
        )
        .unwrap();
        assert_eq!(s.version, "4");
        assert_eq!(s.symbol_type.as_deref(), Some("CELL"));
        assert_eq!(s.properties.get("NAME").map(String::as_str), Some("res"));
        assert_eq!(s.windows.len(), 1);
        assert_eq!(s.graphics.len(), 4);
        assert_eq!(s.texts.len(), 1);
        assert_eq!(s.texts[0].text, "1kΩ");
        assert_eq!(s.pins.len(), 2);
        assert!(s.pins[0].name.is_some());
        // `PINATTR` binds to the last `PIN` (here: pin 0).
        assert!(s.pins[0].properties.contains_key("SPICEORDER"));
        assert!(!s.pins[1].properties.contains_key("SPICEORDER"));
    }
}
