//! AST types for LTspice schematics.
//!
//! The basis is `ltspice_asc_format_specification.md` (section 5);
//! the deliberate deviations documented there are listed in the
//! "Model / AST" section of `docs/documentation.md`.

use serde::Serialize;
use std::collections::HashMap;

/// A fully parsed LTspice schematic (`.asc` file).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Schematic {
    /// Format version from `VERSION`, e.g. `Some("4")`.
    pub version: Option<String>,
    /// Page/canvas definition from `SHEET`.
    pub sheet: Option<Sheet>,
    /// Wires (`WIRE`).
    pub wires: Vec<Wire>,
    /// Named nets/terminals (`FLAG`); `name == "0"` is ground.
    pub flags: Vec<Flag>,
    /// Bus tap points (`BUSTAP`).
    pub bustaps: Vec<Bustap>,
    /// Component symbols incl. their `SYMATTR` attributes.
    pub symbols: Vec<Symbol>,
    /// Text blocks (`TEXT`), incl. SPICE directives and comments.
    pub texts: Vec<TextDirective>,
    /// Graphic (non-electrical) primitives.
    pub graphics: Vec<GraphicPrimitive>,
    /// Unknown lines without an open symbol (raw, roundtrip preservation).
    pub extras: Vec<String>,
}

/// Page/canvas definition (`SHEET`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Sheet {
    /// Page number.
    pub page: i32,
    /// Canvas width.
    pub width: i32,
    /// Canvas height.
    pub height: i32,
}

/// A wire between two points (`WIRE`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Wire {
    /// Start point X.
    pub x1: i32,
    /// Start point Y.
    pub y1: i32,
    /// End point X.
    pub x2: i32,
    /// End point Y.
    pub y2: i32,
}

/// Named-net terminal (`FLAG`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Flag {
    /// Position X.
    pub x: i32,
    /// Position Y.
    pub y: i32,
    /// Name of the net; `"0"` is the explicit ground.
    pub name: String,
}

/// Bus tap point (`BUSTAP`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Bustap {
    /// Position X.
    pub x: i32,
    /// Position Y.
    pub y: i32,
}

/// A component symbol incl. attributes.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Symbol {
    /// Symbol type (e.g. `res`, `cap`, `npn`).
    pub name: String,
    /// X of the anchor position.
    pub x: i32,
    /// Y of the anchor position.
    pub y: i32,
    /// Rotation / mirroring.
    pub orientation: Orientation,
    /// `SYMATTR` attributes (e.g. `InstName`, `Value`, `SpiceLine`);
    /// for duplicates the last value wins.
    pub attributes: HashMap<String, String>,
    /// Window/attribute display slots (`WINDOW` lines) in symbol scope.
    pub windows: Vec<WindowSpec>,
    /// Unknown lines in symbol scope (raw, roundtrip preservation).
    pub extras: Vec<String>,
}

/// Window/attribute display slot in symbol scope (`WINDOW`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WindowSpec {
    /// Window index from the `WINDOW` line.
    pub index: i32,
    /// X of the anchor position.
    pub x: i32,
    /// Y of the anchor position.
    pub y: i32,
    /// Attribute name that the window displays.
    pub name: String,
    /// Visibility flag as in the file (`0`/`1`).
    pub visible: i32,
}

/// Rotation / mirroring of a symbol (spec. §2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Orientation {
    /// No rotation (0°).
    R0,
    /// 90° clockwise.
    R90,
    /// 180°.
    R180,
    /// 270° clockwise.
    R270,
    /// Mirrored horizontally, no rotation.
    M0,
    /// Mirrored horizontally, then 90° clockwise.
    M90,
    /// Mirrored horizontally, then 180°.
    M180,
    /// Mirrored horizontally, then 270° clockwise.
    M270,
}

impl Orientation {
    /// Creates an [Orientation] from a token (`R0`, `M270`, …).
    ///
    /// Returns `None` for unknown tokens.
    pub fn from_token(token: &str) -> Option<Self> {
        Some(match token {
            "R0" => Self::R0,
            "R90" => Self::R90,
            "R180" => Self::R180,
            "R270" => Self::R270,
            "M0" => Self::M0,
            "M90" => Self::M90,
            "M180" => Self::M180,
            "M270" => Self::M270,
            _ => return None,
        })
    }
}

/// A text block (`TEXT`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TextDirective {
    /// Position X.
    pub x: i32,
    /// Position Y.
    pub y: i32,
    /// Alignment (`Left`, `Center`, `Right`).
    pub align: String,
    /// Font size (typically 1–4).
    pub size: i32,
    /// `true` if the text starts with `!` (SPICE directive).
    pub is_command: bool,
    /// The full text incl. the `!`/`;` prefix.
    pub text: String,
}

impl LineStyle {
    /// Creates a [LineStyle] from a token (`Normal`, `Bold`, …).
    ///
    /// Returns `None` for unknown tokens.
    pub fn from_token(token: &str) -> Option<Self> {
        Some(match token {
            "Normal" => Self::Normal,
            "Dotted" => Self::Dotted,
            "Dashed" => Self::Dashed,
            "Bold" => Self::Bold,
            _ => return None,
        })
    }
}

/// Line style for graphic primitives.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum LineStyle {
    /// Solid, thin line.
    Normal,
    /// Dotted line.
    Dotted,
    /// Dashed line.
    Dashed,
    /// Solid, thick line.
    Bold,
}

/// Graphic (non-electrical) primitives
/// (`LINE`, `RECTANGLE`, `CIRCLE`, `ARC`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub enum GraphicPrimitive {
    /// Straight line.
    Line {
        /// Line style.
        style: LineStyle,
        /// Start point X.
        x1: i32,
        /// Start point Y.
        y1: i32,
        /// End point X.
        x2: i32,
        /// End point Y.
        y2: i32,
        /// Optional numeric trailing flag (e.g. `2`), `None` = not present.
        flag: Option<i32>,
    },
    /// Rectangle; corner points as in the file (no normalization,
    /// that remains the renderer layer's job).
    Rectangle {
        /// Line style.
        style: LineStyle,
        /// Corner 1 X.
        x1: i32,
        /// Corner 1 Y.
        y1: i32,
        /// Corner 2 X.
        x2: i32,
        /// Corner 2 Y.
        y2: i32,
        /// Optional numeric trailing flag (e.g. `2`), `None` = not present.
        flag: Option<i32>,
    },
    /// Circle/ellipse, specified by bounding box.
    Circle {
        /// Line style.
        style: LineStyle,
        /// Corner 1 X.
        x1: i32,
        /// Corner 1 Y.
        y1: i32,
        /// Corner 2 X.
        x2: i32,
        /// Corner 2 Y.
        y2: i32,
        /// Optional numeric trailing flag (e.g. `4`), `None` = not present.
        flag: Option<i32>,
    },
    /// Elliptical arc: bounding box plus start/end ray points.
    Arc {
        /// Line style.
        style: LineStyle,
        /// Bounding box, corner 1 X.
        x1: i32,
        /// Bounding box, corner 1 Y.
        y1: i32,
        /// Bounding box, corner 2 X.
        x2: i32,
        /// Bounding box, corner 2 Y.
        y2: i32,
        /// Start ray point X.
        x3: i32,
        /// Start ray point Y.
        y3: i32,
        /// End ray point X.
        x4: i32,
        /// End ray point Y.
        y4: i32,
        /// Optional numeric trailing flag, `None` = not present.
        flag: Option<i32>,
    },
}
