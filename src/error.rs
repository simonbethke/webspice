//! Error type for reading and parsing LTspice `.asc` files.

/// Errors that occur while reading, parsing, or simulating (`.op` via `rgspice`,
/// task 33).
///
/// All variants that refer to a line carry the 1-based line number; the
/// `Display` string then starts with `line <n>`.
/// [`Error::Simulation`] carries the line info (if present) in the message
/// itself.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// An unexpected token was found at a position where something else
    /// was expected.
    #[error("line {line}: unexpected token {found:?}, expected {expected:?}")]
    UnexpectedToken {
        /// Line number (1-based)
        line: usize,
        /// Expected value or context (e.g. end of line), freely phrased
        expected: String,
        /// Token actually found
        found: String,
    },

    /// A required field or token is missing.
    #[error("line {line}: {token}: missing field {field:?}")]
    MissingField {
        /// Line number (1-based)
        line: usize,
        /// Affected line keyword, e.g. `"WIRE"`
        token: &'static str,
        /// Name of the missing field
        field: String,
    },

    /// A numeric value was not a valid `i32` value (or out of range).
    #[error("line {line}: invalid number {found:?} for field {field:?}")]
    InvalidNumber {
        /// Line number (1-based)
        line: usize,
        /// Name of the field
        field: String,
        /// Raw token that was found
        found: String,
    },

    /// A singleton token is semantically invalid
    /// (Orientation, LineStyle, Alignment).
    #[error("line {line}: {token}: invalid {field} {found:?}")]
    InvalidToken {
        /// Line number (1-based)
        line: usize,
        /// Affected line keyword
        token: &'static str,
        /// Field, e.g. `"orientation"`
        field: String,
        /// Token found
        found: String,
    },

    /// `SYMATTR` without a preceding active `SYMBOL`.
    #[error("line {line}: SYMATTR without a preceding SYMBOL")]
    OrphanedSymAttr {
        /// Line number (1-based)
        line: usize,
    },

    /// `.asy`: The first non-empty line is not a `Version` line
    /// (empty file: line 1).
    #[error("line {line}: missing required Version line")]
    MissingVersion {
        /// Line number (1-based) of the first non-empty line
        line: usize,
    },

    /// `.asy`: `PINATTR` without a preceding `PIN`.
    #[error("line {line}: PINATTR without a preceding PIN")]
    OrphanedPinAttr {
        /// Line number (1-based)
        line: usize,
    },

    /// Filesystem error while reading the file.
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    /// JSON serialization error.
    ///
    /// Not reachable in practice (all AST types are serializable);
    /// present so that `schematic_to_json` can get by without `unwrap()`.
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),

    /// Task 33: `rgspice` simulation error.
    ///
    /// The string carries the stable English rgspice message verbatim
    /// (possibly incl. ` (line N)`); `Display` = `simulation: <message>`.
    /// No separate line field — the line (if present) is part of the
    /// message.
    #[error("simulation: {0}")]
    Simulation(String),
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_line_number(err: &Error, line: usize) {
        let msg = err.to_string();
        assert!(
            msg.contains(&format!("line {line}")),
            "display must contain the line number, got: {msg:?}"
        );
    }

    /// All line-related variants show the line number.
    #[test]
    fn display_contains_line_numbers() {
        assert_line_number(
            &Error::UnexpectedToken {
                line: 12,
                expected: "end of line".into(),
                found: "x4".into(),
            },
            12,
        );
        assert_line_number(
            &Error::MissingField {
                line: 7,
                token: "WIRE",
                field: "x2".into(),
            },
            7,
        );
        assert_line_number(
            &Error::InvalidNumber {
                line: 3,
                field: "y1".into(),
                found: "abc".into(),
            },
            3,
        );
        assert_line_number(
            &Error::InvalidToken {
                line: 5,
                token: "SYMBOL",
                field: "orientation".into(),
                found: "R45".into(),
            },
            5,
        );
        assert_line_number(&Error::OrphanedSymAttr { line: 9 }, 9);
    }

    /// Variants without a line number are still sensibly displayable.
    #[test]
    fn non_line_variants_display() {
        assert!(!Error::Io(std::io::Error::other("boom"))
            .to_string()
            .is_empty());
        // `serde_json::Error` cannot be constructed directly — produce it
        // from invalid JSON.
        let serde_err = serde_json::from_str::<serde_json::Value>("not json").unwrap_err();
        assert!(Error::Json(serde_err).to_string().starts_with("json: "));
        let sim = Error::Simulation("no analysis specified (line 2)".to_string());
        assert_eq!(
            sim.to_string(),
            "simulation: no analysis specified (line 2)"
        );
    }
}
