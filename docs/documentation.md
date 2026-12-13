# webspice — Documentation

Single source of truth for the `webspice` library (LTspice `.asc` parser).

- Agent/project rules: `AGENTS.md`
- Format specifications (reference): `docs/spec/ltspice_asc_format_specification.md`
  (sections 1–6), `docs/spec/ltspice_asy_specification.md`,
  `docs/spec/ltspice_model_spcification.md` (LTspice model files, Task 32)
- Task queue: `tasks/tasklog.md`

## Purpose & Scope
`webspice` reads LTspice schematic files (`.asc`, UTF-8 or Windows-1252) and delivers
the structured AST `Schematic` (see section "Model / AST").

- In scope: line parsing, AST, error reporting (with line numbers);
  rendering happens in the web frontend (see „Web-Frontend (MVP)");
  `.op` simulation of the loaded circuit via `rgspice` in the browser
  (Task 33, see section „Simulation (Task 33)")
- **Not** in scope: CLI, SPICE analyses other than `.op`
  (`.tran`/`.dc`/`.ac` — `rgspice` stages S1–S2), schematic editing,
  changes to the `rgspice` crate (read-only integration)
- Current status: **Tasks 01–12 + 14, 15 completed** (parsing, robustness,
  WASM, web frontend MVP, `.asy` symbol rendering, LTspice appearance,
  LTspice reference corrections, LTspice comparison 2, GitHub Pages deployment,
  user symbol library (directory/zip → IndexedDB));
  backlog (unnumbered, not next up): build+deploy via
  GitHub Actions — see tasklog.

## Project Structure
- `src/` — Rust library (parser, AST, errors); `src/wasm.rs` = WASM export
- `tests/fixtures/*.asc` — integration fixtures (`.asc`); the
  `.asy` integration tests are hermetic (inline synthetic content
  in `tests/integration.rs`, no fixture files; see „Required test
  cases", block „From Task 09")
- `sym/` — original LTspice symbol corpus (~4800 `.asy`), read-only
- `web/` — web frontend (Stencil + TypeScript), see „Web-Frontend (MVP)" → „Structure"
- `docs/documentation.md` — this file; `docs/spec/` — format specifications
- `tasks/` — task queue (`tasklog.md` + one file per open task)
- `AGENTS.md` — agent rules; `README.md` (English, for GitHub);
  `LICENSE` (MIT) + `THIRD-PARTY-LICENSES.md` (BSD-3 notice for rgspice/ngspice
  in the WASM bundle; see Changelog 2026-12-07 „README/license")
- Example schematics in the root (e.g. `Lumex.asc`, `jtk3.asc`) are
  **git-ignored** (`/*.asc`, local only); the test fixtures under
  `tests/fixtures/` remain tracked. Throwaway directories like `tmp/`
  are not committed (`tmp/` ignored).

## API

| Function | Purpose |
|---|---|
| `parse_file(path) -> Result<Schematic, Error>` | reads a file and parses it |
| `parse_bytes(data: &[u8]) -> Result<Schematic, Error>` | parses a byte buffer |
| `parse_reader(reader: impl BufRead) -> Result<Schematic, Error>` | parses from a stream |
| `schematic_to_json(&Schematic) -> Result<String, Error>` | serializes the AST as a JSON string (web export, see „WASM / Web-Export") |
| `parse_asy_bytes(data: &[u8]) -> Result<AsySymbol, Error>` | parses an LTspice symbol definition (`.asy`; see „Symbol Rendering (.asy)") |
| `asy_to_json(&AsySymbol) -> Result<String, Error>` | serializes `AsySymbol` as a JSON string (web export) |
| `simulate_op(netlist: &str) -> Result<String, Error>` | `.op` simulation of a SPICE netlist via `rgspice_sim::simulate`, returns the JSON-serialized `SimulationResult` (Task 33; see „Simulation (Task 33)") |
| `simulate_op_collect(netlist: &str) -> Result<String, Vec<Error>>` | like `simulate_op`, but with rgspice R10 multi-error collection (`rgspice_sim::simulate_collect`): on error a `Vec` of `Error::Simulation` (all collected rgspice messages; Task 40; see „Simulation (Task 33)") |
| `simulate_op_progress(netlist: &str, on_progress: impl FnMut(f64, f64, usize)) -> Result<String, Error>` | like `simulate_op`, but with rgspice R22 `.tran` progress callback (`rgspice_sim::simulate_with_progress`): `on_progress` receives every sample as `(time, tstop, points)` — first at t = 0, then ≥ 1 % of `Tstop` apart (≤ 101 samples); `.op` never fires; fail-fast single error (Task 50; see „Simulation (Task 33)") |

- Line numbers in errors are **1-based**
- Empty lines are skipped; unknown tokens (e.g. `IOPIN`, `DATAFLAG`)
  are preserved raw (roundtrip) and do not close an open symbol
  (forward compatibility)
- CRLF and LF are equivalent; arguments are separated by arbitrary
  ASCII whitespace (including tabs)
- A UTF-8 BOM at the start of the file is ignored
- UTF-16 input is detected and decoded: BOM `FF FE`/`FE FF` directly,
  BOM-free via NUL signature (first sample: in ≥ 75 % of the byte pairs
  the byte of one side lies on `0x00` and significantly more than on the
  other side) → UTF-16LE/BE (BOM character at the start of the text is ignored like
  other BOMs). Unrecognizable/invalid UTF-16 falls back to the
  fallback below. Rationale: `sym/` contains 99 BOM-free UTF-16LE
  files (see „Symbol Corpora") that LTspice reads on Windows
- Non-UTF-8 input (e.g. Windows-1252 `0xB5` = µ — LTspice standard under
  Windows) is decoded byte-for-byte **losslessly as Windows-1252 (cp1252) to
  Unicode** and continues to parse without errors; valid UTF-8 remains
  unchanged (0x80–0x9F per cp1252 table, undefined entries 0x81, 0x8D,
  0x8F, 0x90, 0x9D map losslessly to C1 control characters). The fallback
  applies to the entire input, not to individual bytes
- No `unsafe`, no `unwrap()`/`expect()` except in tests

## Format Reference
Keyword = first token of the line, written in uppercase, case-sensitive:

| Token | Form | Target field |
|---|---|---|
| `VERSION` | `<major[.minor]>` | `Schematic.version` |
| `SHEET` | `<page> <width> <height>` | `Schematic.sheet` |
| `WIRE` | `<x1> <y1> <x2> <y2>` | `Schematic.wires` |
| `FLAG` | `<x> <y> <net>` (`0` = Ground) | `Schematic.flags` |
| `BUSTAP` | `<x> <y>` | `Schematic.bustaps` |
| `SYMBOL` | `<type> <x> <y> <orientation>` | `Schematic.symbols` |
| `SYMATTR` | `<key> <value…>` | `Symbol.attributes` |
| `WINDOW` | `<index> <x> <y> <attr-Name> <visible>` | `Symbol.windows` |
| `TEXT` | `<x> <y> <align> <size> <content…>` | `Schematic.texts` |
| `LINE` / `RECTANGLE` / `CIRCLE` | `<style> <x1> <y1> <x2> <y2> [flag]` | `Schematic.graphics` |
| `ARC` | `<style> <x1>…<y4>` (8 coordinates) `[flag]` | `Schematic.graphics` |

- Coordinates: `i32`; origin top-left, `+X` right, `+Y` down
- Orientation tokens: `R0 R90 R180 R270 M0 M90 M180 M270`
- Style tokens: `Normal Dotted Dashed Bold`
- Alignment tokens: `Left Center Right`
- Too few arguments → `MissingField`; too many → `UnexpectedToken`
  (both with line number)
- `LINE`/`RECTANGLE`/`CIRCLE`/`ARC`: at most one optional numeric
  trailing flag (`<flag>`, e.g. `2` or `4`) after the coordinates →
  `flag: Option<i32>` (meaning is not interpreted); no flag = `None`
  (real LTspice files write these flags); a second additional token →
  `UnexpectedToken`, non-numeric flag → `InvalidNumber`
- `SHEET`: `page >= 1`, `width`/`height` non-negative (otherwise `InvalidNumber`)
- `TEXT`: `!` prefix = SPICE directive → `is_command = true`; `;` prefix = comment;
  free text → `is_command = false`. The prefix is always kept in the `text` field.
  `size >= 1` (otherwise `InvalidNumber`)
- `TEXT` content = rest of the line after `size`, verbatim (trimmed front/back,
  inner whitespace preserved); therefore `TEXT` may have more than 5 arguments
  (no "too many" error, unlike the tokens with a fixed number of arguments)
- `SYMATTR` values may contain spaces: value = rest of the line after the
  key, verbatim (trimmed front/back, inner whitespace preserved)
- `SYMATTR` always belongs to the last declared `SYMBOL`; only a
  known non-SYMATTR keyword (SYMBOL, VERSION, SHEET, WIRE, FLAG,
  BUSTAP, TEXT, LINE, RECTANGLE, CIRCLE, ARC) or the end of the file closes
  the open symbol (flush); `WINDOW` lines and unknown tokens remain
  in the symbol scope
- `WINDOW` in the symbol scope → typed as `Symbol.windows`; `WINDOW` outside
  the scope or with a deviating structure (≠ 5 fields) stays raw in
  `extras`
- Unknown tokens in the symbol scope → raw in `Symbol.extras`; without an open
  symbol → raw in `Schematic.extras` (roundtrip preservation)
- `SYMATTR` without an active SYMBOL → `OrphanedSymAttr`
- Duplicate `SYMATTR` keys: last value wins

## Model / AST
- `Schematic { version: Option<String>, sheet: Option<Sheet>, wires, flags, bustaps, symbols, texts, graphics, extras }`
- `Sheet { page, width, height }`, `Wire { x1, y1, x2, y2 }`
- `Flag { x, y, name }`, `Bustap { x, y }`
- `Symbol { name, x, y, orientation: Orientation, attributes: HashMap<String, String>,
  windows: Vec<WindowSpec>, extras: Vec<String> }`
  (`attributes` = SYMATTR key→value, last value wins)
- `WindowSpec { index: i32, x: i32, y: i32, name: String, visible: i32 }`
  (= one `WINDOW` line)
- `Symbol.extras` / `Schematic.extras` = unknown lines, raw (roundtrip
  preservation; `Symbol.extras` in the symbol scope, `Schematic.extras` without an open symbol)
- `TextDirective { x, y, align: String, size: i32, is_command: bool, text: String }`
- `GraphicPrimitive::{Line, Rectangle, Circle, Arc}` — all with `style: LineStyle` + coordinates
  + `flag: Option<i32>` (optional numeric trailing flag; `None` = not present)
- `Orientation::{R0, R90, R180, R270, M0, M90, M180, M270}` (with `from_token`)
- `LineStyle::{Normal, Dotted, Dashed, Bold}` (with `from_token`)
- all types: `Debug, Clone, PartialEq`

**Deliberate deviations from the AST blueprint of the spec (§5):**
1. `Symbol.orientation` is an `Orientation` enum instead of `String`
   — type-safe and exhausts the 8 valid tokens.
2. `Schematic.bustaps: Vec<Bustap>` — the AST blueprint of the spec has no
   `BUSTAP` field, but §3.2 defines the token; the data must be storable.

## Errors
`Error` variants (all line-related ones have a 1-based line number,
`Display` then starts with `line <n>`):

| Variant | Meaning |
|---|---|
| `UnexpectedToken { line, expected, found }` | unexpected token at a position |
| `MissingField { line, token, field }` | required field/token missing |
| `InvalidNumber { line, field, found }` | number not valid / out of range |
| `InvalidToken { line, token, field, found }` | singleton token invalid (Orientation, Style, Alignment) |
| `OrphanedSymAttr { line }` | SYMATTR without a previously active SYMBOL |
| `MissingVersion { line }` | `.asy`: the first non-empty line is not a `Version` line |
| `OrphanedPinAttr { line }` | `.asy`: `PINATTR` without a preceding `PIN` |
| `Io(std::io::Error)` | file/stream error |
| `Simulation(String)` | Task 33: `rgspice` simulation error, message verbatim (stable English sentences, possibly incl. ` (line N)`); no dedicated line field |

`Simulation` example: rgspice `Error { message: "no analysis specified —
only '.op' is supported", line: None }`
→ `Error::Simulation("no analysis specified — only '.op' is supported".into())`
→ Display: `simulation: no analysis specified — only '.op' is supported`

Example: `Error::InvalidNumber { line: 3, field: "y1", found: "abc" }`
→ `line 3: invalid number "abc" for field "y1"`

## Symbol Rendering (.asy)

### Overview

Symbol definitions are stored in LTspice as separate ASCII files `.asy`
(corpus under `sym/`, see section „Symbol Corpora"). Webspice parses them
into `AsySymbol` and thereby draws **real symbol geometry** instead of the
placeholder boxes from
Task 08 on the schematic. The format basis is
`docs/spec/ltspice_asy_specification.md`; where the real corpus practice goes beyond the
specification (e.g. `PINNAME` forms like `+`, `-`, `NC+`),
what is described in this section applies.

### Parsing (`parse_asy_bytes`)

- Keywords are **case-insensitive**.
- The first non-empty line **must** be `Version …` → otherwise
  `MissingVersion { line }` (empty file: `line 1`).
- Line types (others are **silently ignored** — no
  roundtrip variant for `.asy`):
  - `SYMBOLTYPE <token>`: only `CELL` or `BLOCK` (case-insensitive,
    stored verbatim), otherwise `InvalidToken` (corpus: 4126× `CELL` /
    581× `BLOCK`).
  - `SYMATTR <key> <value…>`: `AsySymbol.properties[key] = value` verbatim,
    duplicates: last wins (as in `.asc`).
  - `WINDOW <index> <x> <y> <just> [<n>]` (4 or 5 arguments — in
    contrast to `.asc`, the size field `<n>` may be missing in `.asy`):
    → `WindowSpec { index, x, y, name: <just>, visible: <n> }` in
    `AsySymbol.windows`; missing `<n>` → default `visible: 2` (LTspice
    practice: in `.asy` the size field is treated like `2` — KiCad
    import doc „Font Size Mapping"; corpus convention `2`);
    `<just>` verbatim (corpus: `Left`, `Center`, `Top`, `Bottom`,
    `Right`, `Invisible`), present `<n>` integer verbatim
    (corpus: `0`–`5`); any other missing argument → `MissingField`,
    6th.+ argument → `UnexpectedToken`, invalid numbers → `InvalidNumber`
    (corpus: 9509 WINDOW lines, of which 9508 with 5 fields, 1 with 4 —
    `Contrib/Wurth/Optoelectronics/IR+UV-LED/WL-SIRW.asy`).
  - `LINE|RECTANGLE|CIRCLE <style> x1 y1 x2 y2 [width]`: →
    `GraphicPrimitive` (same shape as in `.asc`); `ARC <style>` + 3
    coordinate pairs. Style tokens: `Normal` and `Wide` (→
    `LineStyle::Bold`, i.e. `stroke-width:2` on the web); `Dotted`/`Dashed`
    are rejected in `.asy` (`LineStyle` error → `InvalidToken`).
    Too few arguments → `MissingField`, too many → `UnexpectedToken`
    (each with line number).
  - `TEXT <x> <y> <just> <n> <text…>`: → `AsyText { x, y, justification,
    text }`; `text` verbatim to the end of the line (incl. `!`/`;` prefix); the
    numeric size `<n>` is read but not stored
    (JSON contract from the specification). Tolerated short form `<x> <y>
    <text…>` without just/n (a 4-argument line counts as a short form if
    the 4th argument is not a number — otherwise as full form without text →
    `MissingField`).
  - `PIN <x> <y> <just> <offset> [name]` (exactly 4 or 5 arguments): →
    `AsyPin { x, y, justification, offset, name, properties }`; the
    justification is a free string (corpus uses `NONE`); `name` verbatim (also `+`,
    `-`, `NC+`). Too few arguments → `MissingField`; non-numeric coordinate/`offset` → `InvalidNumber` (`field` = argument name).
  - `PINATTR <key> <value…>`: binds to the **last** `PIN` →
    `AsyPin.properties[key]` (duplicates: last wins); without a
    preceding `PIN` → `OrphanedPinAttr { line }`.
- New `Error` variants for `.asy`: `MissingVersion { line }`,
  `OrphanedPinAttr { line }` (Display starts like all line-related ones with
  `line <n>`); `InvalidToken`, `MissingField`, `UnexpectedToken` and
  `InvalidNumber` are reused with line number.

### Resolution & Rendering (Web)

- **Key:** name of the `.asc`-`SYMBOL` ↔ **file name (basename, without
  extension, case-insensitive)** of the `.asy`.
- **Basename lookup for path-`SYMBOL` names** (since bugfix 2026-12-04):
  `SYMBOL` arguments in LTspice files are often path-qualified
  (e.g. `SYMBOL Misc\\triode`; single backslash or `/` also possible),
  while library lookups point to the basename (`triode`). All
  lookups — grid points/unconnected pins/schematic body (`render.ts`),
  viewer resolution status (`app-root.tsx`), netlist (`netlist.ts`) —
  therefore search by the **last path segment** (after `\` or `/`),
  case-insensitive (helper `symbolLookupKey` in `render.ts`); if the
  last segment is empty, the full trimmed name is used. The **display**
  (`symbol.name`) keeps the full name, and the netlist error message for
  unresolvable symbols also names the full name.
- **Priority:** (1) single `.asy` uploaded by the user
  (filepicker/drop, session — highest), (2) user symbol library in
  IndexedDB (section „User Symbol Library (Web)"; Task 15),
  (3) placeholder box (Task 08). The static short library was removed with
  Task 15 (no `.asy` in build/output/commit anymore); `sym/`
  has **no** `gnd.asy` → FLAG `0` remains a code-drawn ground symbol.

- **Geometry:** in the local frame of the `SYMBOL` — `translate(x y)` plus
  orientation transform (same mapping for resolved `.asy` symbols
  and placeholder box; empirically derived and verified via pin↔wire endpoints
  in `jtk3.asc`, bugfix 2026-11-13): `R0` → none,
  `R90` → `rotate(90)`, `R180` → `rotate(180)`, `R270` → `rotate(270)`,
  `M0` → `scale(-1 1)`, `M90` → `rotate(-90) scale(-1 1)`,
  `M180` → `rotate(-180) scale(-1 1)`, `M270` → `rotate(-270) scale(-1 1)`
  — i.e. `Mθ` = reflection at the local y-axis followed by
  counter-rotation; local coordinates: `M0` `(x,y)→(−x,y)`,
  `M90` `(x,y)→(y,x)`, `M180` `(x,y)→(x,−y)`, `M270` `(x,y)→(−y,−x)`.
  `viewBox` = bounding box of the content (Task 10): FLAG `0`
   (ground symbol) extends below by +18 LE (rod length).
- **ARC (Task 18, redo 2026-11-27):** `.asy`-`ARC`
  (`<style> x1 y1 x2 y2 x3 y3 x4 y4`) is an **arc of an ellipse**
  (LTspice specification): `(x1,y1)/(x2,y2)` = bounding-box rectangle of the
  ellipse → center `(cx,cy)` = box middle, `rx = |x2−x1|/2`,
  `ry = |y2−y1|/2`; `(x3,y3)/(x4,y4)` = **start/end angle vectors** —
  only the direction counts (the length is ignored), arc points on the
  ellipse: `(cx + rx·cosθ, cy + ry·sinθ)` with `θ = atan2(y−cy, x−cx)`.
  Rendering: `<path>` = `M x3' y3' A rx ry 0 <large> <sweep> x4' y4'`;
  convention (fixed on the 7 LED/ind arcs against the LTspice reference images
  `ref-led2.png`/`ref-ind.png` via navy-pixel mask):
  `sweep = 0` — the arc runs from the start to the end vector **counterclockwise
  (screen, y-down)**; `large = 1` exactly when the
  drawn (CCW) angle range between the vectors is > 180°.
  Both flags are computed from the data — no per-arc
  flag table. All 7 arcs from `sym/LED.asy` (4× 153.43°, `large=0`)
  and `sym/ind.asy` (270°, 225°, 225°, `large=1`) are thus reproduced
  pixel-exactly against the reference. Degenerate case (zero width or
  zero height of the bbox): chord as a straight line `M x3 y3 L x4 y4`.
  Content-viewBox: the **literal** bbox rectangle
  `[min(x1,x2) … max(x1,x2)] × [min(y1,y2) … max(y1,y2)]` flows into the
  bounds (as with `CIRCLE`); the degenerate case uses the
  chord endpoints.
- Instance `WINDOW` positions (world) are additionally
  included in the bounding box (Task 11: do not
  clip window labels).
- **Upright text (Task 10):** all text elements (`.asy`-`TEXT`,
  `Value`, `InstName`, fallback box label) remain readable at every
  orientation: text wrapper `<g>` = `translate(lx ly)` +
  counter-rotation (inverse of the orientation rotation; reflections
  without rotation): `R0` → none, `R90` → `rotate(-90)`,
  `R180` → `rotate(-180)`, `R270` → `rotate(-270)`, `M0` →
  `scale(-1 1)`, `M90` → `matrix(0 1 1 0 0 0)`, `M180` → `scale(1 -1)`,
  `M270` → `matrix(0 -1 -1 0 0 0)`. Vertical `.asy`-`TEXT`
  (`*V` justification) combine counter-rotation with
  `rotate(-90)`. Graphics and pins stay in the orientation transform
  (geometry point above; fix 2026-11-13 still valid).
- **Render configuration (Task 10):** all variable
  rendering values (font, size, bold, stroke width, colors,
  view flags) come from **one** config file
  (`web/src/render/render-config.json`; TS interface `RenderConfig`
  in `render.ts`). `renderSchematic(ast, host, symbols?, config?)` —
  optional last parameter, default = JSON import (for that
  `resolveJsonModule: true` in `web/tsconfig.json`); `render.ts`
  stays pure; tests may pass ad-hoc configs. Mapping:
  wires → `wireColor`; `.asy` graphics, `.asc` graphics,
  fallback box frame, ground symbol → `symbolColor`;
  `Value`/`InstName`, `.asy`-`TEXT`, `.asc`-`TEXT` → `textColor`
  (default `#ECE5DA` since Task 26 — light text on dark canvas,
  previously `#000000`; see „Theme (Task 26)");
  net labels → `netlabelColor`; `BUSTAP` → `pinColor`;
  grid points → `gridPointColor`; unconnected-pin markers →
  `unconnectedPinColor`; DATAFLAG schematic labels (see „Result Display
  on the Schematic") → `dataFlagColor`; stroke: `penThickness` (Bold = 2×).
   **Plot keys (Task 47)**: `plotColors` (array of waveform colors,
    cycled per curve), `plotGridColor`, `plotAxisColor`,
    `plotTextColor`, `plotFontSize`, `plotZeroLineDash` (dash pattern
    of the horizontal 0 V line, default `"6 4"`; 2026-12-13) — consumed
    by the pure plot module
    `web/src/sim/plot.ts` (plot in the read-only result tab, see
    "Behavior of `<app-root>`" → "Plot in the result tab (Task 52)");
   theme-consistent dark copper/amber
   (see "Theme (Task 26)" palette).
   **Default colors (as of 2026-11-29):** `wireColor`, `symbolColor`,
   `netlabelColor`, `pinColor` = `#FFA12E` (copper orange, noticeably
   brighter per user request; gradient `#0000C0` → `#D56802` → `#FFA12E`);
   `gridPointColor` (junction squares) = a slightly brighter tone of the same
   orange, `#FFBE5C` (previously `#FC881C`); `unconnectedPinColor` =
   `#C00000` (unchanged); `dataFlagColor` = `#FFBE5C` (2026-12-06,
   same tone as `gridPointColor`). The background grid is **not** a
   RenderConfig value, but lives in the viewport `<g>` of the
   component (SVG `<pattern>` + `<rect>` grid, see
   „Background grid (2026-11-29)").
- **Font/TEXT sizes (Task 10, weight Task 11):** all texts:
  `font-family` and `font-weight` (only if `fontBold`) from the config
  (replaces `monospace`). **Weight (Task 11):** `InstName`, `Value`,
  `.asc`-`TEXT` → bold per config; **`SpiceLine` and `.asy`-`TEXT` →
  non-bold** (override). `.asc`-`TEXT`: deterministic rule
  `fontSize·size/3`, rounded to 1 decimal (default: size 4 →
  13.3 > component label 10 > size 2 → 6.7); all other texts:
  `fontSize`. **Prefix strip (Task 11):** `.asc`-`TEXT` starting with `;`
  or `!` → the first character is stripped when rendering (AST and
  `is_command` remain unchanged; lines without a prefix render unchanged).
- **Labels via WINDOW slots (Task 11):** InstName/Value/SpiceLine are
  placed at the position of the `WINDOW` slot (Rust parser
  (`.asc`) and `.asy` parser both provide `windows`):
  slot `0` → `attributes['InstName'] ?? '?'` — **always** rendered
  (except `Invisible`), without window: default `(0,0)`, `start`;
  slot `3` → `attributes['Value'] ?? asy SYMATTR Value` — **only if
  window 3 exists** (and not `Invisible`), otherwise skipped,
  **no fallback render**; slot `39` →
  `attributes['SpiceLine'] ?? asy SYMATTR SpiceLine` — **only if
  window 39 exists** (and not `Invisible`), otherwise skipped,
  **no fallback render**. Resolution per slot (highest first):
  instance `WINDOW` in the `.asc` → `WINDOW` in the `.asy` → renderer default.
  Other slot indices are parsed but not rendered (distribution
  see „Symbol Corpora"); the last `WINDOW` field
  (`<n>`) is the LTspice text size — in `.asc`: `0` = field
  hidden, in `.asy` treated like `2` (see „Parsing
  (`parse_asy_bytes`)"); in the web renderer without visibility effect,
  the only hiding signal remains the token `Invisible`. **Justification (edge model, Task 14):**
  plain horizontal tokens name the right/left text edge at the
  anchor, `V` tokens name the world edge of the text block at the anchor — both
  coincide for `Left`/`Right`: `Left` → `text-anchor: end` (right
  text edge at the anchor, text grows to the left), `VLeft` → `start`,
  `Right` → `start` (left text edge at the anchor, text grows to the
  right), `VRight` → `end`, `Center`/`VCenter` → `middle`; all
  horizontal tokens `dominant-baseline: central`. Vertical:
  `Top`/`VTop` → `middle` + `text-after-edge` (text **above** the
  anchor), `Bottom`/`VBottom` → `middle` + `text-before-edge` (text
  **below** the anchor); `Invisible` → slot label is not
  rendered (no fallback). **no rotation** (rotation applies only
  to `.asy`-`TEXT` with `*V` justification); 90°/270°-rotated
  components render InstName/Value **horizontally** (only
  position/justification/size/color, no text direction).
  Placeholder box remains only a fallback; all labels **upright**
  (upright text point above) in `textColor`.
- **Pins:** no pin dots at normal rendering; pins only feed
  into the junction and unconnected rule (pin endpoints
  via the orientation mapping into world coordinates, see geometry).
- **TEXT:** `.asy`-`TEXT` is rendered in the local frame at `(x, y)` with
  LTspice anchor mapping (`Left*` → `start`, `Center*` →
  `middle`, `Right*` → `end`; `*V` → vertical shift,
  otherwise vertical centering) — **upright** (counter-rotation;
  `*V` additionally `rotate(-90)`) in `textColor`.
- **Flags (Task 10):** FLAG `0` → LTspice ground symbol (vertical
  line + three diminishing horizontal bars, rod length 18,
  bar half-widths 9/6/3) in `symbolColor`; all other
  FLAG names → **net label**: net name as `<text>` in
  `netlabelColor`.
- **Grid points (Task 11, size Task 14):** toggle `showGridPoints` — filled
  `gridPointSize`×`gridPointSize` squares (default 6, config
  `gridPointSize`) in `gridPointColor` **only at real junctions**:
  > 2 connection ends at the exact point; connection ends = both
  wire endpoints + resolved pin world ends (pins via the
  orientation mapping); 2-wire corner and pin+wire (2 ends each) →
  **no** point; flags/BUSTAP/text are not counted.
- **Background grid (2026-11-29, user request):** follows the schematic —
   second requirement on 2026-11-29 (the static grid should
   "travel further" and "move along with the schematic
   when zooming and panning"): the earlier CSS `background-image` grid on
   `.canvas` has been removed; instead the component appends after
   each new `renderSchematic()` an SVG `<pattern>`
   (`patternUnits="userSpaceOnUse"`, tile 50×50 world units (5× area per user request),
   one 1-px `non-scaling-stroke` line) + a
   `<rect class="plan-grid" fill="url(#…)">` as the first children
   of the viewport `<g>` — they thus carry exactly the same
   pan/zoom transform (`translate(…) scale(k)`) as the schematic and
   lie below all schematic elements. Pattern line color `#38220E`
   (very very dark orange, very dark tone of the copper orange)
   on canvas background `#12100D`. The rectangle covers the
   visible world region (**visible viewBox region**
   minus `t`, divided by `k`) plus 25 % margin each — pure function
   `gridRect(vb, t, k)` in `viewport.ts` — and is reset on every
   `applyTransform()`; the grid therefore travels with the schematic at every
   zoom level and always extends beyond the visible
   section.
   **Letterbox fix (Task 30, 2026-11-30):** The visible
   viewBox region with `preserveAspectRatio="xMidYMid meet"`
   is **not** always the set `viewBox`: if the
   element aspect ratio deviates from the viewBox, the element shows more in the
   "longer" dimension (letterbox) — before, the grid only covered the
   viewBox band (exactly its aspect ratio, e.g. 4:3;
   on portrait displays bare canvas background above/below).
   Now the *visible* region is computed from the client size of the
   SVG element — pure function `visibleViewBox(vb, ew,
   eh)` in `viewport.ts` (scale `s = min(ew/vw, eh/vh)`, visible
   extent `ew/s` resp. `eh/s`, centered; fallback = `vb`
   unchanged if element or viewBox size is non-finite/≤ 0
   (e.g. jsdom without layout)) — and `applyGridRect()` passes it
   to `gridRect`; a `window` `resize` listener
   (`onWindowResize` → `applyGridRect()`, attached in `componentDidLoad`,
   detached in `componentWillUnmount`) resets the
   grid rect on window resize/rotation (no re-render
   needed). The grid thus covers the **entire** visible
   canvas area in every aspect ratio.
   Like the canvas background color it is a theme value of the
   component (`app-root.tsx`), **not** a RenderConfig value
   (no render.ts code path, `render.ts` stays pure).
- **Unconnected pins (Task 11):** toggle `markUnconnectedPins` —
   filled circles (radius 2) in `unconnectedPinColor` at every pin endpoint of a
   resolved `.asy` symbol where no wire endpoint lies within
   ≤ 1 LE (pin coordinate via the orientation mapping
   from the geometry point into world coordinates).
- **Out of scope** (task-specific): `SYMKEY`, parameter binding,
   window slots outside {0,3,39} — these are **parsed**, but
   not rendered (distribution see „Symbol Corpora"),
   full `DRAW` variants,
   symbol editor, `.lib`/`.inc` parsing.

### JSON Format `AsySymbol` (WASM contract)

- `parse_asy(bytes) → String` (JSON of `AsySymbol`); error handling as
  for `parse()` (`throw` with the `Display` string):
  `{ version, symbolType, properties{}, windows[], graphics[], texts[],
    pins[] }` with
  - `window`: `WindowSpec` (see `.asc` format),
  - `graphic`: `GraphicPrimitive` (see `.asc` format),
  - `text`: `{ x, y, justification, text }`,
  - `pin`: `{ x, y, justification, offset, name?, properties{} }`
      (`name` is missing if the `PIN` line had no name).

## Symbol Corpora
Two LTspice symbol corpora (`.asy`) exist; **neither is ever bundled in the
web build** (see „Build / Run (npm, from `web/`)"):

- `sym/` (repository root): upstream LTspice symbol corpus, **4806 `.asy`
  files**, in 59 directories; **read-only** (AGENTS.md, „Git and
  files"), gitignored (not committed). Serves corpus coverage:
  integration test `tests/corpus_asy.rs` (see „Required test cases") and
  GUI evidence (captured from runtime, never from the build).
- `web/webspice-symbols/`: curated **65 `.asy`** files (incl.
  generic versions from `sym/`), also gitignored. Local
  import source for the „User Symbol Library (Web)" — the name match
  with the IndexedDB `webspice-symbols` is a **coincidence**, no
  code relation. Exception `triode` (2026-12-07): instead of the generic
  version (Task 15, `Prefix Q`, JFET look) now the **LTspice original**
  `sym/Misc/triode.asy` (`Prefix X`, pins Plate/Grid/Cathode,
  „subcircuit macromodel") — tube symbols emit `X` subckt
  lines with `Value` as the subckt name (ground truth `Lumex.net`);
  see Changelog 2026-12-07.

**Encodings in `sym/`** (all 4806 parse): 3980 valid UTF-8, 727
Windows-1252 (cp1252, e.g. `0xB5` = µ), 99 **BOM-free UTF-16LE**
(e.g. `ADC/AD4130-8.asy`) — UTF-16 detection see „API" above.

**Rendering scope (fixed):** Exactly the window slots
0 (InstName), 3 (Value) and 39 (SpiceLine) are rendered at the correct position with
correct justification. All other window slots and additional
SYMATTRs (`SpiceModel`, `Value2`, `SpiceLine2`, `Prefix`, `Description`,
`ModelFile`, …) are **parsed** (stored in `properties`/`windows`)
and **never** appear as text on the canvas (see „Symbol
Rendering (.asy)").

**Slot distribution in `sym/`**: 9509 `WINDOW` lines = 9508 well-formed
5-field lines + 1 four-field line (`Contrib/Wurth/Optoelectronics/
IR+UV-LED/WL-SIRW.asy`, line 19 — after parser change `visible: 2`
default, see „Parsing"). Distribution of the 5-field lines per slot
(≤ 1 window per slot per file):

| Slot | Name       | Files |
| ---- | ---------- | ----: |
| 0    | InstName   |    4788 |
| 1    | Type       |        2 |
| 3    | Value      |    3706 |
| 38   | SpiceModel |     807 |
| 39   | SpiceLine  |      81 |
| 40   | SpiceLine2 |      26 |
| 123  | Value2     |      98 |

(Sum = 9508; incl. `WL-SIRW`: InstName slots = 4789, total = 9509)

## WASM / Web-Export
Browser export of the library (wasm32), consumed by the web frontend (section
"Web-Frontend (MVP)"):

- Target `wasm32-unknown-unknown`; build:
  `npm run build-wasm` in `web/` (wasm-pack + `normalize-wasm.cjs`,
  output `web/wasm/`, see section "Web-Frontend (MVP)")
  (wasm-pack ≥ 0.14; `rustup target add wasm32-unknown-unknown` required)
- `[lib] crate-type = ["cdylib", "rlib"]` (WASM export requires `cdylib`;
  `rlib` remains for Rust consumers)
- Dependencies: `serde` (derive) + `serde_json` (host & wasm);
  `rgspice-sim` = Cargo **git dependency**
  `{ git = "https://github.com/simonbethke/rgspice", branch = "main",
  subdirectory = "rgspice-sim" }` (Task 33, explicit user request;
  read-only, no transitive dependencies,
  see "Simulation (Task 33)"); `wasm-bindgen` **only** in the
  `[target.'cfg(target_arch = "wasm32")'.dependencies]`; plus
  `js-sys = "0.3"` (Task 50, same wasm32 target block — the
  `simulate_op_progress` callback parameter is a `js_sys::Function`,
  since wasm-bindgen cannot marshal a bare `dyn FnMut`)
- WASM export: `parse(bytes: &[u8]) -> Result<String, Error>` (`src/wasm.rs`)
  = `parse_bytes` + `schematic_to_json`
- WASM export: `parse_asy(bytes: &[u8]) -> Result<String, Error>`
  (`src/wasm.rs`) = `parse_asy_bytes` + `asy_to_json`
  (JSON contract: section "Symbol Rendering (.asy)")
- WASM export: `simulate_op(netlist: &str) -> Result<String, JsValue>`
  (`src/wasm.rs`) = core function `simulate_op` in `src/lib.rs`
  (`rgspice_sim::simulate` + `serde_json::to_string`); since Task 47
  the netlist may also be a `.tran` deck (the export name is
  historical); JSON contract: section "Simulation (Task 33)"
- WASM export: `simulate_op_collect(netlist: &str) -> Result<String, JsValue>`
  (`src/wasm.rs`, Task 40) = core function `simulate_op_collect` in
  `src/lib.rs` (`rgspice_sim::simulate_collect`, rgspice R10); name
  historical like `simulate_op` (Task 47); success JSON
  identical to `simulate_op`; `Err` throws a **JS array of `Display` strings**
  (`JsValue::from(Vec<String>)`, each `simulation: <message>`) — deviation from
  the single-string throw of the other exports (error contract below).
  **Task 50**: the export stays, but the UI run path no longer uses it
  (fail-fast decision, see below)
- WASM export: `simulate_op_progress(netlist: &str, on_progress: js_sys::Function) -> Result<String, JsValue>`
  (`src/wasm.rs`, Task 50) = core function `simulate_op_progress` in
  `src/lib.rs` (`rgspice_sim::simulate_with_progress`, rgspice R22): the
  JS callback receives every `.tran` progress sample as `(time, tstop,
  points)` — first sample at t = 0 (points = 0), then whenever the
  simulated time advanced by ≥ 1 % of `Tstop` (≤ 101 samples per run;
  no final sample exactly at `Tstop` guaranteed); `.op` decks never
  invoke the callback; success JSON identical to `simulate_op` (shared
  builder); `Err` throws a **single** `Display` string (fail-fast —
  Task 50 user decision 2026-12-11). The callback parameter is a
  `js_sys::Function` (new dep `js-sys = "0.3"`, wasm32 target block)
  because wasm-bindgen cannot marshal a bare `dyn FnMut` (user decision
  2026-12-11). **This is the export the UI run
  path uses** (the worker forwards the samples as progress messages,
  see „Simulation (Task 33)" → „Runs in a Web Worker")
- **JSON contract** (single source of truth; `web/wasm/wasm.d.ts` carries only the
  function signature, the AST types are mirrored in `web/src/types/ast.ts`):
  - Keys = exact Rust field names, snake_case;
    optional `version`/`sheet` = `null` when absent
  - Unit enums (`orientation`, `style`) = token string (`"R90"`, `"Dashed"`)
  - `Symbol.attributes` = JSON object (key→value)
  - `GraphicPrimitive` = `{"Line"|"Rectangle"|"Circle"|"Arc": {…fields}}`;
    all variants carry `flag: i32 | null`
  - Numbers = i32
  - `Symbol.windows` = array of `{index, x, y, name: String, visible}`;
    `Symbol.extras` / `Schematic.extras` = array of raw lines (string)
- **Error contract**: `Err` is thrown as a `Display` string as a JS value
  (e.g. `line 3: invalid number …`); frontend catches in `catch (e) {
  message = String(e) }`. Exception (Task 40): `simulate_op_collect` throws
  a JS **array** of `Display` strings (each `simulation: <message>`) —
  the export keeps that contract, but since Task 50 the UI run path no
  longer calls it (fail-fast decision: runs use `simulate_op_progress`
  with single-string errors; the multi-error display survives only for
  netlist-generator errors, which are pure TS and never reach WASM).
  `parse_file` remains host-only.

## Simulation (Task 33): Analysis via `rgspice` (Task 47: `.op` + `.tran`)
The simulation of the loaded circuit (`.op` operating point or, since
Task 47, `.tran` transient) runs **in the browser**:
the web frontend generates a SPICE netlist from the AST + resolved `.asy`
symbols (pure TS function, see "Netlist-Generator" below) and calls
the WASM export, which executes the local crate `rgspice`.
Task 47: the analysis that runs is the one the **schematic declares**
(`!.tran …` → transient, otherwise `.op` operating point; user
decision: no entry dialog, parameters come from the schematic).

- **Integration**: Cargo **git dependency** (explicit part of the
  user request despite the "no new dependencies" rule; switched
  from the local path to the GitHub repo since 2026-12-07) — only from the
  facade:
  `rgspice-sim = { git = "https://github.com/simonbethke/rgspice",
  branch = "main", subdirectory = "rgspice-sim" }` (the crate lives in the
  subdirectory `rgspice-sim` of the repo). `rgspice`
  itself remains unchanged (read-only integration), has **no**
  external dependencies and compiles for `wasm32-unknown-unknown`.
- **Supported: `.op` and `.tran`** (rgspice stages S1–S3 + T1a/T1b:
  linear R/C/L/V/I, nonlinear D/Q/S with `.model`, controlled sources
  H/E/G/F and `.param` (T1a), subcircuits `.subckt`/`.ends` + `X`
  instances with named parameter binding and parse-time expansion
  (T1b), transient analysis `.tran <Tstep> <Tstop> [<tstart> [<tmax>
  [<Uic>]]]` (S3, commit `a897a92`)). `.op` and `.tran` are
  **mutually exclusive** in rgspice — if a deck contains both, the
  rgspice error surfaces (the generator does **not** filter silently;
  Task 47 decision). Not supported: `.ac`, `.dc`, `.noise`, `.tf` →
  clear English rgspice error (stable strings, spec:
  `D:/rust/rgspice/docs/spec.md`). The netlist generator discards
  these four analysis directives silently beforehand (see
  "Netlist-Generator" → "`.op` synthesis").
- **File inlining (`.include`/`.inc`/`.lib`)**: The netlist generator
  replaces include directives **inline** with the content of the matching
  model file from the IDB `models` store (key = lowercased basename with
  extension; see "User Symbol Library (Web)"); nested includes
  in the model file content are expanded recursively, each file at most
  once per run (cycle **and** duplicate protection: a second call
  of an already expanded file discards the directive). Filename
  without extension → fallback extensions `.lib`/`.sub`/`.mod`/`.cir`. No
  match (or no models passed) → the directive remains
  unchanged → rgspice error `include file not found '<name>'`
  downstream, **no** generator error. If the embedded content
  contains several `.subckt` definitions with the same name, the
  generator discards all but the first (see "Netlist-Generator" →
  **Subcircuit deduplication**). Every line of the embedded content
  goes through the same **comment stripping** as schematic directives
  (see "Netlist-Generator" → **comment stripping**).
- **Subcircuit resolution from the model store** (bugfix 2026-12-04):
  X-line subcircuit names (e.g. `pot`, `pot_log` from block symbols
  whose `.subckt` body is in no source) are resolved
  **automatically** from the imported models — even without
  a `.lib` directive in the schematic (the user schematics `Lumex.asc` etc. have
  only `!.inc MaxTubes.lib` comments): if a `.subckt`
  definition is missing in the directives, the generator searches for the
  **first** model file from the `models` store (map insertion order =
  import order) that defines the name, and inlines its
  content (as with file inlining: nested
  includes, comment stripping, `expandedFiles` protection). No match
  (or no models passed) → the name remains undefined →
  rgspice error `unknown subcircuit '<name>'` downstream, **no**
  generator error. Mechanics: see "Netlist-Generator" →
  **Subcircuit resolution from models**.
- **Block symbol extraction** (bugfix 2026-12-05): The `.subckt` body
  of block symbols (asy `SpiceLine` parameter-only, see
  "Netlist-Generator") can be present in the model store as an LTspice
  **schematic** (captured via `lib/sim/` **or pairing** next to the
  block `.asy`, e.g. `pot_log.asc`; see "Model Files (Task 32)"). `onSimulateOp`
  runs an **asynchronous pre-pass**
  `extractBlockSubckts(models, symbols)` (`web/src/sim/block-extract.ts`,
  pure core) before the netlist generation: such `.asc` models are parsed (WASM `parse`), their
  body extracted as `.subckt` text and the matching `models`
  entry **replaced** (IDB remains unchanged; the extraction happens
  per simulation run). `generateNetlist` remains pure/synchronous and
  receives the prepared map. Mechanics: see "Hierarchy (Block Symbols)".
- **WASM exports** (`src/wasm.rs`): `simulate_op(netlist: &str)
  -> Result<String, JsValue>` = core function `simulate_op` in
  `src/lib.rs` (`rgspice_sim::simulate` + `serde_json::to_string`);
  `Err` is thrown to JS as a `Display` string as with `parse`/`parse_asy`
  (error contract see "WASM / Web-Export"). Additionally
  `simulate_op_collect` (Task 40) = core function
  `simulate_op_collect` (`rgspice_sim::simulate_collect`, rgspice R10):
  collects **all** rgspice errors of a netlist (deck-line order,
  dedup by `(message, line)`, cap 50; solver errors remain single errors
  = `Vec` with one element); success JSON identical to `simulate_op`
  (shared internal JSON builder); `Err` throws a JS **array** of
  `Display` strings. It served the UI until Task 50 (user motivation:
  `Lumex.asc` showed errors one by one) and stays as export/helper —
  **unused in the app path** since then (fail-fast decision). And
  `simulate_op_progress(netlist, on_progress)` (Task 50) = core function
  `simulate_op_progress` (`rgspice_sim::simulate_with_progress`, rgspice
  R22): same result JSON, plus a progress callback `(time, tstop,
  points)` per `.tran` sample (first at t = 0, then ≥ 1 % of `Tstop`
  apart, ≤ 101 samples; `.op` never fires); errors are **fail-fast**
  single strings (user decision 2026-12-11 — the multi-error list was
  dropped for sim runs; generator errors keep their list). **This is
  the export the UI run path calls.** **Naming (Task 47)**: all exports
  keep their historical `_op` names even though `rgspice_sim::simulate`/
  `simulate_collect`/`simulate_with_progress` run `.tran` decks too
  (S3) — thin wrappers, no rename cascade; documented in
  `src/lib.rs`/`src/wasm.rs`.
- **JSON contract `SimulationResult`** (TS mirror:
  `web/src/types/sim.ts`, no `any`):
  `{"title": string | null, "times": number[], "waveforms":
  [{"name": string, "points": number[]}], "warnings": string[]}`.
  **Task 47 (contract change)**: `times` = time stamp per sample in
  rgspice order (`.tran`: the transient time points; `.op`: `[0.0]` —
  exactly one sample). For `.op` exactly **one**
  sample per waveform. Order: first all `v(<node>)`
  (order of appearance, incl. `v(0)` = 0), then all `i(<name>)`
  (netlist order).
- **Errors**: rgspice errors pass through as a new webspice `Error`
  variant `Simulation(String)` (Display = `simulation: <message>` or
  `simulation: <message> (line N)`; see "Errors"). `simulate_op` throws the
  first error as a string (like all WASM `Err`s); `simulate_op_collect`
  (Task 40) throws a JS array of all collected `Display` strings;
  `simulate_op_progress` (Task 50, **used by the UI run path**) is
  **fail-fast**: a single `simulation: …` string, shown as one error
  block (user decision 2026-12-11 — the Task-40 list display was
  dropped for sim runs; it survives only for netlist-generator
  errors, see "Behavior of `<app-root>`" → "Error dialog"; since
  Task 52 the run error surfaces via the job's result button →
  error dialog).
- **Runs in a Web Worker** (2026-12-10, user request: the live timer
  should keep ticking during a run): `.tran` runs can take minutes; the
  former synchronous simulation call blocked the main thread and froze
  the UI — including the simulation dialog's live timer. `web/src/wasm.ts`
  therefore executes the simulation in a **module worker** created from a
  blob URL: the worker statically imports the same runtime glue
  (`wasm/wasm.js`) and initializes it with the explicit binary URL
  (`wasm/wasm_bg.wasm`) — identical to the main-thread `ensureWasm`, no
  bundling. One shared worker per page (the WASM init is cached inside);
  runs carry a numeric request id (echoed back by the worker) so
  overlapping runs resolve independently. The worker calls
  `simulate_op_progress` (Task 50) and posts **intermediate progress
  messages** `{ok: true, id, progress: {time, tstop, points}}` (one per
  rgspice sample; the run stays pending) plus the final
  `{ok: true, id, json}`; on error it posts `{ok: false, id, error}` —
  a **single** `simulation: …` string (fail-fast, Task 50; the former
  `errors` array is gone). A worker-level failure (e. g. glue not
  loadable) rejects the run and the next run creates a fresh worker. If
  `Worker` is unavailable or creation throws (e. g. test environment),
  the TS wrapper `simulateOpProgress(netlist, onProgress?)` falls back
  to the synchronous main-thread call (the callback then fires during
  the blocking run). Parsing (`parse`/`parse_asy`) and netlist
  generation stay on the main thread (fast); no Rust/JSON result-contract
  change (the progress message is worker-protocol only).
- **Known limitation (rgspice R20/R24 — resolved 2026-12-12 in
  `69a8c53`):** transient runs of stiff circuits with large
  inductances used to fail in rgspice with
  `simulation: timestep too small during '.tran' — …` even though
  the schematic is valid. Real example: `Lumex.asc` (1600 H
  output-transformer windings). R20 root causes, both fixed in
  rgspice: the sticky `eval_error` (non-sticky since `bec4610`) and
  the missing `Rser` application in `.tran` (k=1 push-pull
  differential mode sees `L − M = 0`; fixed in `fc49474`). R24 root
  cause (fixed in `69a8c53`): rgspice's builtin PWRS had derivative 0
  for a negative argument, while C differentiates `pwrs(x,a) =
  sgn(x)·pow(x,a)` as a product — the E182CC output-tube plate
  current received a residual but no restoring transconductance while
  `v(7) < 0` during commutation, so Newton walked the plate nodes
  away. The full `Lumex.asc` deck (`.tran 0 5 4995m`, **default
  options**) now completes — verified end-to-end in the webspice
  browser on 2026-12-12 (wasm built against `69a8c53`, ~395 s wall).
  The wall-time gap vs the C reference (64.3 s) is closed: rgspice R24
  (compiled expression evaluator + value-driven sparse refactor) brings
  the full-deck native wall time to 60.74 s — below the 68–85 s LTspice
  band and below the corrected-C baseline, trajectory bit-identical to
  the pre-fix code. The dependency pin moved to `1e2588c` (R24 perf +
  R25 PWRS value semantics settled — LTspice-faithful `sgn(x)·|x|^a`,
  replacing the temporary C-compat experiment that `69a8c53` still
  carried — plus the R26/R27 closures), wasm rebuilt against it. The
  webspice generator passes `.options` through
  verbatim (not in the drop-set), so a schematic can still declare
  e.g. `!.options method=gear trtol=1` as a TEXT directive. Note:
  since rgspice `R21` (`2d990bc7`) `K` lines **are** stamped in
  `.tran` (pairwise, C-faithful), coupled transformers no longer
  simulate decoupled — the earlier „validation only" state (R11/R16)
  is obsolete.

### Result Display on the Schematic (2026-12-06, user request)
The `.op` result **no longer** appears as a table in a result window
(user: "the result should not be displayed in an illegible dialog"),
but — as in LTspice — **directly on the schematic**: since Task 52
that schematic is the **read-only result tab** (plan snapshot +
result; see "Asynchrone Simulations-Aufträge (Task 52)"), not the live
main plan.

- **DATAFLAG parsing** (`web/src/sim/dataflag.ts`, PURE): `DATAFLAG x y
  "expr"` lines live in `Schematic.extras` (the parser records unknown
  lines raw, see "Required test cases" → bugfix 2026-11-12);
  `parseDataFlags(extras: string[])` extracts `{x, y, expr}` in
  file order (quoted expression; without quotes → rest of the line;
  missing/invalid coordinates → line dropped). TS mirror
  `Schematic.extras?: string[]` in `web/src/types/ast.ts` is
  **optional** (Rust serializes `extras` unconditionally; optional for
  robustness against fixtures/older payloads, runtime guard
  `?? []`). No Rust change, no JSON/WASM contract.
- **Expr evaluation** (`evalDataFlag(expr, value) → number | null`):
  recursive-descent parser, **no** `eval`; grammar: `+ - * /`
  (normal precedence), parentheses, unary minus, number literals, `$` =
  node voltage at the DATAFLAG point, functions `round`, `floor`,
  `ceil`, `abs`, `min`, `max`, `sqrt` (whitelist; unknown function /
  syntax error / division by 0 / non-finite result → `null` →
  display stays `???`). `$` resolution: net name via
  `netsFromAst(ast).nameAt(x, y)` (the same sanitization as in the
  netlist generation), look-up of the waveform `v(<name>)` in the simulation result.
  Bugfix 2026-12-07: the net name for a DATAFLAG point comes via
  `Nets.nameAtPoint(x, y)` instead of `nameAt` — if the point lies
  **in the middle of a wire segment** (not an endpoint), the net of the segment
  is returned (endpoint union); otherwise as before `nameAt` (isolated).
  The union-find connectivity itself remains unchanged (a pin in the
  middle of a wire stays separate without BUSTAP). Before, every
  midpoint point got an isolated auto name that did not exist in the
  simulation result → label stayed `???` (real case:
  `Lumex.asc` DATAFLAGs at (1760, −48) and (1696, 624)).
- **Schematic labels** (read-only result tab since Task 52,
  `[data-result-labels]` in the tab's viewport `<g>`): per
  DATAFLAG one `<text>` — without result or
  without value: `???` (LTspice placeholder); with result: formatted
  evaluation value **with unit** (`<value> V`; all DATAFLAG values
  are node voltages — `formatDataFlagValue`: integer → integer,
  otherwise up to 4 decimal places, trailing zeros trimmed;
  e.g. `round($*10)/10` at 2.236 V → `2.2 V`). Net not in result
  or evaluation `null` → stays `???` (without unit). **Sample choice**:
  `.op` labels show the value at the **last** time point
  (`points[points.length - 1]`) — exactly one sample, so ≙ `points[0]`
  (Task 47). The `.tran` result tab (2026-12-13 user request) shows
  the **operating-point** value instead: the t = 0 sample (`points[0]`
  when `times[0] === 0`) — rgspice solves the pre-transient op and
  dumps t=0 as the first sample of a `.tran` run without `uic`
  (`Tstart` gates output only), so this is the `.op` solution (matches
  the standalone `.op` within convergence tolerance). No t = 0 sample
  (`uic` or `Tstart > 0`) → `???` (rgspice does not export the
  pre-transient op for those decks). Color via
  render config `dataFlagColor` (see "Render configuration"). The layer
  is built when the result tab opens (the result exists by then — the
  labels carry their values directly; since Task 52 there are no
  labels on the live main plan anymore).
- **Label alignment** (2026-12-06, user request): from the wires whose
  segment contains the DATAFLAG point (endpoints counted,
  degenerate ignored), the direction **from the point to the other end**
  is derived: wire runs only to the **right** → `text-anchor: end`
  (text sits left of the point); only to the **left** → `text-anchor:
  start`; otherwise (only vertical, both horizontal directions, horizontal +
  vertical, no wire) → `text-anchor: middle`. Vertically the
  text stays **above** the point (`y - 2`, as before).
- **Hover hints** (read-only result tab since Task 52): invisible hover targets
  (`<g data-sim-hits>` in the tab's viewport `<g>`: per wire a stroke-transparent
  line (stroke width 10, `pointer-events: stroke`) + per FLAG a circle
  (r 8)); on hover the tooltip `[data-sim-hint]` (HTML `<div>`,
  near the mouse, clamped at the tab's edges) shows the net name
  and `v(<name>) = <value> V` (3 decimal places; same
  last-time-point rule as the labels, Task 47) — only if a
  result exists. The hint continues to show **only the voltage**;
  rgspice `.op` does deliver component currents `i(<name>)` as well (see
  "JSON contract `SimulationResult`"), a current hint remains a
  follow-up — the currents have been in the
  operating-point report since 2026-12-07 (below; in the result tab
  since Task 52). Without result
  → no hint.
- **Run state in the task bar** (Task 52; replaces the simulation
  dialog with timer of 2026-12-07; Task 54 follow-up: **no timer** —
  the ticking text „sprang"): the run no longer opens a dialog —
  the `<ws-taskbar>` (docked in the status bar, left half — Task 53
  follow-up, previously bottom right) shows the running job: busy text
  „Rechnet …" (i18n `taskBusy`) + progress bar — **indeterminate**
  until the first `.tran` progress sample, then **determinate**
  (`time/tstop` width) with a small **percent text of fixed width**
  (`37 %`, language-neutral, no i18n key; `.op` runs never receive a
  sample → indeterminate, no percent). At the end the bar shows the
  finished state („Fertig" / „Done", i18n `taskDone`) with the
  **duration** (i18n `taskDuration`: „Dauer: {time}" / „Duration:
  {time}") — **no result button in the bar** (Task 54: the result
  buttons live only in the drop-up list rows); failed jobs show
  „Fehler" / „Error" (`taskError`) — details in "Asynchrone
  Simulations-Aufträge (Task 52)". The end value still comes out
  exactly via the `performance.now()` difference (also in the worker
  fallback, where no interval could tick anyway).
- **Simulation progress (Task 50, rgspice R22; Task 52: in the task
  bar; Task 54: no timer text)**: the first `.tran` progress sample
  turns the bar fill **determinate** (inline width = `time / tstop`,
  0 % at the first sample) and shows a small **percent text**
  (`<round(ratio·100)> %` — language-neutral, fixed-width slot, no
  i18n key) beside it. The former simulated-time text
  `t = <time> / <tstop> <unit>` and the wall-clock timer are **gone**
  (Task 54, user request: the ticking text „sprang"). A final sample
  exactly at `Tstop` is not guaranteed (rgspice R22), so the bar can
  stop slightly short of the end — on success the running state is
  replaced by the finished state anyway. `.op` runs never receive a
  sample → indeterminate bar, no percent text.
- **No result table window**: the result table
  (`[data-sim-table]`/`[data-sim-row]`) has been removed (2026-12-06) —
  schematic labels + hover hints (result tab) are the result display.
- **Operating-point report in the result tab** (2026-12-07,
  user request "result instead of netlist": replaces the netlist box from
  the same day; comparison format of the LTspice error log file
  `Lumex_op_ltspice.txt`; moved from the simulation dialog to the
  result tab in Task 52): on **success** (`.op`) the tab shows the
  report in a scrollable box (`section.sim-tab-report` → heading i18n
  `simOpPoint`, de/en "Operating Point" + `pre[data-sim-tab-report]`),
  **not** red (theme text color, monospace, own scroll area).
  **Lines**: one per waveform from the `SimulationResult`, in
  rgspice order (first all `v(<node>)` in
  order of appearance incl. `v(0)`, then all `i(<name>)` in
  netlist order), per-line format
  `V(<node>): <value> voltage` or `I(<name>): <value>
  device_current` — the waveform name starts **uppercase**
  (rgspice delivers `v(…)`/`i(…)` lowercase). **Number format**
  (`formatOpNumber`, pure in `web/src/sim/op-report.ts`) like the
  LTspice error log: up to **6 significant digits**,
  trailing zeros trimmed (`224.7`, `320`, `0`);
  exponent form when the decimal exponent is < −4 or ≥ 6
  (`8.94684e-005`, `1.23457e+006`), otherwise decimal form
  (`0.000113092`); exponent with sign and **at least 3
  digits** (`e-005`, `e-020`); negative sign as `-`.
  **Limitation**: rgspice does not deliver subcircuit pin currents
  (`Ix(<subckt>:<pin>) … subckt_current` in the LTspice report) —
  follow-up requirement in `D:/rust/rgspice/docs/open-tasks.md`
  (R17; rgspice read-only). On **run errors** the error dialog shows
  the fail-fast message instead (see "Asynchrone Simulations-Aufträge
  (Task 52)" → "Error dialog").
- **Copy result** (2026-12-12) is **out of scope since Task 52** (the
  simulation dialog is gone): `formatTranCsv` stays in
  `web/src/sim/op-report.ts` (pure, tested; unused in the app path —
  like `simulate_op_collect`).

### Asynchrone Simulations-Aufträge (Task 52)

Since Task 52 a simulation run is an **asynchronous job** ("Auftrag"):
the Simulation menu no longer runs a blocking dialog flow, but submits
a job to a FIFO queue that executes on the existing shared Web Worker
(the formalized simulation service of `web/src/wasm.ts` — no external
service), managed by a **task bar** docked in the **status bar** (left
half; Task 53 follow-up, previously a fixed box at the bottom right).
Results are shown in **read-only result tabs** (plan snapshot + result),
the old simulation dialog (`data-sim`) is **gone**. UI never blocks;
jobs run serially (one rgspice run at a time); **RAM only** — the
history is lost on reload (IndexedDB persistence is a later step); no
cancellation and no parallel runs in v1.

- **Job object** (`web/src/types/sim.ts`, no `any`):
  `SimJob = { id: string; createdAt: number; status: SimJobStatus;
  netlist: string; snapshot: Schematic; result?: SimulationResult;
  error?: string }` with `SimJobStatus = 'queued' | 'running' |
  'done' | 'error'`. `netlist` is generated at submit time by the
  existing TS generator (`generateNetlist`, incl. block extraction +
  models from IDB); `snapshot` = **deep copy of the AST** at job time
  (read-only, decoupled from the live drawing); `error` = the single
  fail-fast `simulation: …` string (run errors only — generator errors
  never create a job, see "Error dialog" below).
- **Job queue** (`web/src/sim/job-queue.ts`, PURE like `netlist.ts`):
  `JobQueue` class with an **injected** `run` function (the app-root
  adapter calls `simulateOpProgress(netlist, onProgress?)`) and an
  `onChange(jobs)` callback (fired after every state change; the
  app-root re-renders the task bar from it). `submit(netlist, snapshot)`
  appends a `queued` job and pumps: exactly one job at a time
  (`running`), then `done` (result attached) or `error` (message
  attached); the next queued job starts automatically (FIFO). Progress
  samples are forwarded per job via `onJobProgress(jobId, progress)`
  (the task bar's determinate bar + percent text, Task 54 — the former
  `t = …` text is gone). Job ids: `job-<n>` (submission counter,
  RAM-only).
- **Task bar** (`<ws-taskbar>`, `web/src/components/core/ws-taskbar/`,
  `shadow: true`, presentation-only like `ws-toolbar`/`ws-dialog` —
  state comes in as props, actions leave as events): **docked in the
  status bar, left half** (Task 53 follow-up, user request 2026-12-12:
  „Progress links, Daten rechts"; previously a fixed box at the bottom
  right — the box styling (background/border/shadow) is gone, the status
  bar provides the surface), visible as soon as at least one job exists.
  Shows the active or last finished job (status text + duration slot on
  finished) and the progress bar: **indeterminate** until the first
  `.tran` progress sample, then **determinate** (`time/tstop` width) +
  a small fixed-width percent text (`37 %`) — **no timer text while
  running** (Task 54, user request: the ticking text „sprang"; the
  wall-clock interval and the `t = …` text are gone). `.op` runs never
  receive a sample → indeterminate, no percent. With no job running the
  progress track is **hidden** (`progress` prop `undefined`). The list
  icon toggles a **drop-up list** of all jobs — an **overlay above the
  status bar** (absolutely positioned, the status bar height stays
  constant; newest first: `Auftrag {n}` label
  (i18n `taskJob`) **followed by the analyzed directive** (`.tran 0 10m`
  / `.op` — first analysis line of the job's netlist, Task 54:
  `firstAnalysisLine()` in `netlist.ts`), status text —
  `taskQueued`/`taskBusy`/`taskDone`/
  `taskError` — and `Dauer: {time}` (i18n `taskDuration`) on finished
  jobs, plus a **result button** per finished/failed row (i18n
  `taskResult`) — the result buttons live **only in the rows** (Task 54:
  the bar's result button is gone). The drop-up list never shows a
  horizontal scrollbar (user follow-up 2026-12-13): `.taskbar-list`
  has `overflow-x: hidden`, and an over-long analyzed directive is
  truncated with an ellipsis (`.taskbar-analysis` is the shrinkable
  item: `min-width: 0` + `text-overflow: ellipsis`; label/status/
  duration/button stay `nowrap`). Errors
  show only the status „Fehler" in bar/list; the result button of a
  failed job opens the **error dialog**. Props: `jobs` (rows, newest
  first), `activeText`, `timerText` (duration slot; empty while running
  — Task 54), `progress` (ratio `0…1` =
  determinate, `null` = indeterminate, `undefined` = track hidden — no
  job running), `pctText` (small percent text, `''` = none — determinate
  runs only, Task 54), `listAria` (icon `aria-label`, i18n
  `taskListAria`), `resultText` (result-button label, i18n `taskResult`);
  event `taskbar-action` with `detail: { jobId, action: 'result' }`.
- **Completion toast** (Task 54 follow-up, user request: a notification
  at the bottom right when a result is done): when a job transitions to
  `done`, a **toast** appears at the bottom right of the viewer (above
  the status bar, `z-index:50`; static overlay `[data-toast]` in
  app-root): heading i18n `toastResultDone` (de „Ergebnis fertig" / en
  „Result ready") + job line (`Auftrag {n}` + analyzed directive, e. g.
  `.tran 0 10m`), primary button „Zeigen" (i18n `toastShow`) opens (or
  focuses) that job's result tab, ✕ (i18n `closeAria`) dismisses it.
  Auto-dismiss after ~8 s; a new completion replaces the toast (only
  one at a time). **No toast for `error`** (errors stay reachable via
  the row result button).
- **Tab model**: **one editable main tab** (the current plan, state
  unchanged) + **N read-only result tabs** (snapshot + result) — no
  multiple editable tabs in v1. The **tab bar** sits below the menu bar
  (between toolbar and canvas): main tab = file name (fallback i18n
  `tabPlan`, de/en „Plan"; 2026-12-13 bugfix: the tab bar is rebuilt
  after a successful load — the file name shows immediately instead of
  the fallback staying until the next tab/language event), result
  tabs = i18n `tabResult` („Ergebnis
  {n}" / „Result {n}", n = job ordinal) + ✕. Result tabs close via ✕
  in the tab — the job's result **stays in the task list** (list =
  source, tab = view); closing the active result tab switches back to
  the main tab. The **`.result-panels` container hides while the main
  tab is active** (Task 54 follow-up: with `flex: 1` it occupied the
  top half of the viewer while a result tab existed but was inactive,
  so the editable tab only worked in its bottom half — `[hidden]` +
  CSS override `.result-panels[hidden] { display: none; }`, because
  `display: flex` overrides the UA `[hidden]` rule). Submit happens
  **only from the active editable tab**;
  result tabs submit nothing. The result button of a job **focuses an
  already open result tab** instead of creating a duplicate.
- **Read-only result viewer** (one result tab per finished job; since
  Task 56 the panel is the `<ws-result-panel>` component — section "Result
  panel component (Task 56)"):
  `<svg>` rendered with the pure `renderSchematic(snapshot,
  svgEl, symbols, defaultConfig)` (viewport `<g>`); symbol resolution
  uses the **current** symbol map (library/session overrides apply).
  The snapshot plan is **pan/zoomable** (Task 53 follow-up, user
  request 2026-12-12; previously static — v1): `attachResultPanZoom()`
  (`web/src/components/core/ws-result-panel/result-pan-zoom.ts`, moved
  from `app-root/` in Task 56; returns the handle `{detach, isDragging,
  rightClickCancel, resetView}`) wires the
  same gesture model as `<ws-canvas>` on the result SVG — free drag
  pan with the 4 px start threshold (a press without a move stays a
  click on the hit targets), wheel zoom around the cursor (factor
  1.25, `k` clamped 0.1…50), 2-finger pinch, **middle-button rect
  zoom** (2026-12-13 user request: middle-click + drag spans a
  selection rectangle — **raw rect** from the press corner to the
  pointer, see „Plot zoom/pan/units" → "Rect-select zoom"; release
  centers the rect: contain fit against the **visible viewBox**
  (2026-12-13 bugfix — letterbox-aware: `vis =
  visibleViewBox(vb, elementW, elementH)`, `k1 = min(vis.w/worldW,
  vis.h/worldH)`; previously the raw `viewBox`, which fit the wrong
  frame whenever the element aspect deviated from the viewBox) +
  the rect world-center to the viewBox center. **Clip-aware frame
  (2026-12-13 bugfix, kept as a defensive fallback):** if the
  schematic svg is ever taller than its wrapper
  `.result-schematic-area` (e.g. a min-height overflow state) — then
  the frame is the **clipped visible region** (`clippedVisibleViewBox(vb,
  elementW, elementH, clipTop, clipHeight)` from the wrapper ∩ svg
  rect, top-anchored) and the rect world-center goes to the middle
  of that region instead of the middle of the hidden svg (otherwise
  the zoom lands in the wrong area). Unclipped (`.op` panel, or the
  wrapper ≥ svg) → the frame equals the plain visible viewBox (center
  = viewBox center, as before).
  The overlay is `[data-result-selection]`) — with the **same pure
  math** (`ws-canvas/viewport.ts`: `panDelta`/`zoomTarget`/`pinchStep`/
  `clampK`); the transform lives on the viewport `<g>`
  (`translate(t) scale(k)`), so labels/hit layers move with the plan.
  The snapshot carries the **plan grid** (Task 54 follow-up): the same
  `<pattern>` (50×50 world units, 1-px `non-scaling-stroke` `#38220E`)
  + `<rect class="plan-grid">` as first children of the viewport `<g>`
  as `<ws-canvas>`; the bounds follow every transform change via
  `gridRect(visibleViewBox(…))` + a `ResizeObserver` (jsdom-guarded);
  the **pattern id is unique per panel** (`plan-grid-<n>`, module
  counter — several result panels share one shadow tree).
  `.op`: DATAFLAG labels (last time point, see "Result Display on the
  Schematic") + hover hints +
  **operating-point report** (`formatOpReport`, moved from the old
  simulation dialog) + warnings section. `.tran`: **plot section on
  top** (pure `plot.ts`, receives the **filtered** result — only the
  clicked nets; empty selection shows the click hint i18n `plotHint`)
  + schematic with hit layer below: net clicks toggle the curve
  `v(<net>)`, legend clicks remove it again (clicks change only the
  display, the plan stays read-only) + `[data-result-labels]`
  (DATAFLAG labels with the **operating-point** values — t = 0 sample,
  `???` without a t=0 dump; 2026-12-13 user request, see "Result
  Display on the Schematic") + warnings section. The plot
  renders at the **full panel width** (Task 53 follow-up, user request
  2026-12-12 — previously a fixed 720 px with letterboxing): the
  measured element width (`plotSvg.clientWidth`, fallback `PLOT_WIDTH`
  without layout, e. g. jsdom) is passed to `renderPlot`; a
  `ResizeObserver` re-renders on width changes (absent in jsdom → the
  fallback render stays). Since Task 56 all of this (width measuring,
  `ResizeObserver`, view state, gestures) lives in the `<ws-plot>`
  component (section "Plot component (Task 56)"). The tab panel keeps
  the imperative build (the app root does not re-render) — now inside
  `<ws-result-panel>`.
- **Hover highlight + cursor rules** (Task 55, user request
  2026-12-13; whole-net + subtler in the same-day follow-up):
  hovering **any target of a net highlights the whole net** (follow-up
  user request: the single hovered wire segment used to brighten only,
  and the white band looked too blocky). `pointerover`/`pointerout` on
  the hit layer (`[data-result-hits]`, grouped by `data-net`) fill the
  highlight layer `[data-result-net-highlight]` — inside the viewport
  `<g>` (moves with the plan), below the hit targets, `pointer-events:
  none`: one overlay per hit target of the net — wire segments as
  **thin** bright lines (stroke `#FFFFFF`, `stroke-opacity: 0.5`,
  `stroke-width: 3`, round caps), FLAG circles as faint discs (fill
  `#FFFFFF`, `fill-opacity: 0.18`) — subtler than the former
  single-segment CSS `:hover` white band (removed). The layer is
  rebuilt on net change; moving between targets of the same net keeps
  it (no rebuild), leaving the layer clears it. `.op` targets keep
  their look (hover hints only). Cursor (2026-12-13 user request —
  unified rules for plan and plot): idle the cursor is a plain arrow
  (`default`) on both svgs; hovering a `.tran` hit target → `copy`;
  during a **pan drag** the cursor is a **hand** (`grab`, the
  `panning` class lands on the first ≥1 px move — a plain click never
  changes the cursor); during a **rect-zoom drag** the cursor is a
  **crosshair** (`.rect-drag` class, same ≥1 px timing); over the
  split-pane divider → `row-resize`. **Space-pan is removed from
  everywhere** (plot + schematic): no key listeners, no `space-pan`
  class, no click suppression — clicks toggle nets/legend entries at
  any time (`.op` hit targets keep their look and the default cursor).
   **Main tab (same-day follow-up, user request):** `<ws-canvas>`
   mirrors these rules — the canvas cursor is `default` when idle (the
   former permanent `grab` is gone), `grab` **only during a drag** (the
   `panning` class lands on the first ≥ 1 px move, not on pointerdown —
   a plain click never changes the cursor; the former `grabbing` while
   panning is gone); the second finger of a pinch adds the class
   immediately (a pinch is unambiguous drag input). Pan still arms at
   the 4 px threshold (Task 48) — only the cursor timing changed.
   **Rect zoom (2026-12-13 follow-up):** the main canvas joins the
   gesture model — middle-click + drag spans the raw rect (overlay
   `[data-canvas-selection]`, `.rect-drag` crosshair from the first
   ≥ 1 px move, right-click cancels); release contain-fits + centers
   the rect (see "Canvas component (Task 45)" → Viewport).
- **Draggable plot/schematic divider** (Task 55, user request
  2026-12-13; same-day follow-up: single margin-like drag area +
  working drag; Task 56: lives in `<ws-result-panel>` — the drag logic
  moved verbatim, section "Result panel component (Task 56)"): the
  `.tran` panel separates the plot and the schematic
  with a draggable divider (`[data-result-divider]`,
  `role="separator"`, cursor `row-resize`, pointer capture). Dragging
  vertically resizes the plot section — the plot re-renders with the
  new height (`renderPlot(..., width, height)`, the height parameter
  already existed); clamped to ≥ 100 px and to the panel height minus
  the schematic `min-height` (240 px) when the panel has a layout.
  **Layout (follow-up):** the divider is a **single margin-like area**
  — 8 px tall (consistent with the panel's 8 px padding, follow-up
  2026-12-13: the panel padding is now `8px` on all sides — formerly
  `8px 12px`), no visible line (the former 2 px `::after` line is
  gone), and its negative vertical margins cancel the panel row gap so
  plot → divider → schematic read as one plain 8 px margin. The drag
  works because the flex layout is now deterministic: the plot is
   `flex: none` (its `height` attribute **is** its rendered height — it
   never shrinks; the former flex-shrink made the plot compress to fit
   the panel, so dragging changed nothing visible), the schematic sits
   in a **clip wrapper** `.result-schematic-area` (`flex: 1 1 0`,
   `min-height: 240px`, `overflow: hidden`) that fills the remaining
   height, and the panel scrolls (`overflow: auto`) when the minimums
   no longer fit. **The plan height follows the divider (2026-12-13
   user report, superseding the earlier freeze/no-rescale rule):** the
   schematic svg keeps its CSS sizing (`flex: 1 1 0`, `min-height:
   240px`) and the drag applies **no inline styles** to it — dragging
   the divider down shrinks the plan, dragging up enlarges it; the
   plan rescales via `preserveAspectRatio="xMidYMid meet"` (letter-
   boxed, like any canvas resize). No clipping mid-drag, no empty
   band below the plan. (The former rule froze the schematic height
   on the first real-layout drag — inline `flex: none` + measured px —
   which pushed the plan out of the viewport when dragging down and
   left an empty band when dragging up; that freeze is removed.) The
   clip wrapper `.result-schematic-area` stays: it fills the remaining
   height, its `overflow: hidden` only matters when the 240 px
   minimums no longer fit (the panel scrolls then), and the clip-aware
   rect-zoom frame remains as a defensive fallback. The `.op` panel
   has no divider. No i18n keys (no text).
- **Plot zoom/pan/units** (2026-12-13, user request: "the user should
   have every possibility to zoom into the graph"); gesture-model
   follow-up the same day — the `.tran` plot and the result schematic
   share one gesture model: **left-click + drag pans**, **middle-click
   + drag zooms into a rectangle**, **mouse wheel / two-finger pinch
   zooms**, right-click cancels a running drag, double-click resets
   (plot); **Space-pan is removed from everywhere**. The rect zoom
   draws the **raw rect** from the press corner to the pointer (all
   four directions; a degenerate drag zooms nothing) and centers it on
   release; the wheel uses **one uniform factor for both axes**
   (plot region: zoom-out **unbounded** — the view may pass the data
   range on both x sides, the background grid stops at the full data
   range; exceptions: the y-axis-strip wheel zooms y freely, the
   x-axis-strip wheel stays clamped to the full time width); the
   axes follow the visible range
   (ticks recomputed over it), clipped curve parts are drawn as
   separate chunks (never connected across gaps), the time axis is
   rebased to 0 and unit-scaled (the 4.995 s…5 s graph reads 0.0 ms …
   5.0 ms), the y axis gets the same magnitude prefix (`mV` for a
   ±5 mV band), the unit stands after **every** tick number (`4.8 V`,
   `1.5 ms`; `V`/`A` from the curve names); a dashed horizontal
   **0 V line** is drawn across the full plot width whenever 0 lies
   in the visible y range — full rules in "Behavior of
   `<app-root>`" → "Plot in the result tab"; wiring: `ws-plot/
   plot-gestures.ts` (mirrors `ws-result-panel/result-pan-zoom.ts`;
   both moved with their components in Task 56).
- **Error dialog** (`<ws-dialog>`, `[data-sim-error-dialog]`, title
  i18n `taskErrorTitle`, de „Simulations-Fehler" / en „Simulation
  error"): two contents — **run errors** (a job finished `error`): the
  single fail-fast `simulation: …` string; **generator errors**
  (`extractBlockSubckts`/`generateNetlist` fail at submit, **no job is
  created**): the multi-error list under the `simNetlistErrors` heading
  (one `li[data-sim-error-line]` per error, AST order — reused from the
  old simulation dialog). Opened via the result button of a failed job
  (bar/list) and directly on a generator error. The error dialog is the
  **topmost** window of the Escape chain (Fehler → Export → Bibliothek
  → Settings → Info → menus — replaces the old simulation dialog's
  position; `syncEscapeTargets()`).
- **i18n (Task 52)**: new keys `taskQueued`, `taskBusy`, `taskDone`,
  `taskError`, `taskDuration`, `taskJob`, `taskResult`, `taskListAria`,
  `tabPlan`, `tabResult`, `taskErrorTitle`; **removed** (simulation
  dialog gone): `simTitle`, `simOk`, `simCopyResult`, `simCopied`,
  `simBusy`, `simDuration`; **kept**: `simWarnings`, `simOpPoint`,
  `plotTitle`, `plotHint`, `simNetlistErrors`, `closeAria`. „Ergebnis
  kopieren" (2026-12-12) is **out of scope** — `formatTranCsv` stays in
  `op-report.ts` (unused in the app path, like `simulate_op_collect`).

### Netlist-Generator (`web/src/sim/netlist.ts`, PURE)
`generateNetlist(ast: Schematic, symbols: Map<string, AsySymbol>,
models?: ReadonlyMap<string, string>) → NetlistResult` with
`NetlistResult = { ok: true; netlist: string } | { ok: false; errors:
string[] }` — no browser globals (pattern like `render.ts`/`viewport.ts`).
`models` = IDB `models` store as a map (key = lowercased basename **with**
extension → file content verbatim; see "File inlining" above); omitted
include directives remain unchanged. Error `errors` = **stable
English messages** (no i18n, like rgspice errors); the UI frames them
in the translation. **Multi-error collection (Task 39)**: the generator
does not abort at the first error, but **collects all** errors —
the affected instance line is skipped (no partial line), and it continues
with the next instance; order = AST order
(first-use order of the symbols), duplicates are avoided;
the message texts remain unchanged (see the individual error cases
below; a single error = old behavior, list with one entry).
The shared emitter `emitComponentLines` (`ComponentLinesResult`) and
the block extraction `extractBlockSubckts` (`BlockExtractResult`)
collect analogously (`errors: string[]`). Rules:

- **Title line** (Task 50): every generated netlist starts with a fixed
  title line `webspice` (line 1) — LTspice convention (a netlist begins
  with its title). rgspice (since `fc49474`) drops the first deck line
  as the title unless it is a dot-statement, so without it the first
  component line of every netlist would be lost. The schematic name is
  not available to the pure generator, so the title is fixed; the JSON
  contract field `title` stays `null` (rgspice sets it only via a
  `.title` directive).
- **Component lines** (symbol order = AST order):
  `SpiceLine` = `s.attributes['SpiceLine'] ?? asy.properties['SpiceLine']`
  (same fallback chain as the slot-39 rendering, see "Resolution &
  Rendering (Web)"). If the result of the chain is missing or empty,
  the component line is **synthesized** (see **Synthesis** below).
  The first token of the chosen line determines the path: if it
  contains a `?` → substitution (see **InstName**); if it contains an `=` →
  **parameter-only** (see **Parameter-only SpiceLines**); otherwise
  explicit named line (see **Pin↔Token mapping**).
- **InstName** (explicit line): from `attributes['InstName']`.
  If the first `SpiceLine` token (name entry, e.g. `R?`) contains a
  `?`, the **entire** token is replaced by the instance name
  (LTspice semantics: `R?` + InstName `R1` → `R1`, not `RR1`). `?`
  present, but no `InstName` attribute → error
  `SpiceLine requires an InstName for instance (symbol "<name>")`.
  No `?` → line unchanged.
- **Pin↔Token mapping** (explicit line): the k-th pin (order
  of the `.asy` `pins` array) ↔ the k-th token **after** the name entry
  of the component line (for `V? 1 0 5` thus `1`→pin 1, `0`→pin 2; `5`
  remains a parameter). Fewer node tokens than pins → error
  `SpiceLine has fewer node references than pins for instance "<…>"`.
  (No bus pins in the corpus — all `PIN` lines count; see
  "Symbol Rendering (.asy)" → parsing.)
- **Synthesis** (Task 34; missing/empty `SpiceLine`, LTspice-like):
  line = device token + node references (pin order) + `Value`:
  - **Device token** (Task 37): derived from the `.asy` `Prefix`
    (`asy.properties['Prefix']`, trimmed). Ground truth
    (`XVIIx64.exe -netlist` probe, 2026-12-05): the prefix is **prepended
    verbatim and unconditionally** to the instance name (`V1a` +
    `Prefix X` → `XV1a`; `X9` → `XX9`).
    - `Prefix` = `X` → **X line** (subcircuit instance): `X<InstName>`
      + nodes + subcircuit name = `Value` (→ `referenced.add(...)`
      for the model store resolution, consistent with the
      Task 35 block handling); `Value` missing/empty → **no**
      name token, **no** generator error (rgspice error
      downstream).
    - `Prefix` = `J` → **J line**: `J<InstName>` + nodes + `Value`
      (if not empty) as model token (rgspice R8, JFET).
      Divergence from LTspice (user decision 2026-12-05): the
      only `Prefix J` symbol in the corpus and LTspice library is
      `Misc\jumper` (jumper wire — LTspice emits **no** line and
      wires both pins to one net; real JFET symbols carry
      `Prefix JN`/`JP`, which rgspice does not know). The jumper fails
      downstream (no regression: before, `InstName` verbatim);
      net wiring (jumper = wire) is a follow-up candidate.
    - `Prefix` missing/empty/other value → **unchanged**:
      `InstName` verbatim (standard symbols `R`, `C`, `V` … remain
      as before Task 37).
  - **InstName** from `attributes['InstName']`; missing/empty → error
    `SpiceLine requires an InstName for instance (symbol "<name>")`
    (same message as the `?` case of explicit lines).
  - **Pin order**: stable sorting of the pins by numeric
    `SpiceOrder` (pin `properties['SpiceOrder']`); if a pin has no
    valid numeric value (missing/empty/non-numeric) →
    fallback to the order of the `.asy` `pins` array. (Corpus:
    all pins with pins carry `SpiceOrder`.)
  - **Nodes**: pin world coordinate → net name (the same `toWorld`
    mapping + union find as the Pin↔Token mapping of explicit lines).
  - **Value**: first non-empty (trimmed) of
    `attributes['Value']`, `asy.properties['Value']`, verbatim as
    last token (no prefix, no quoting); in **both** sources
    empty/missing → line **without** value token — SPICE error
    downstream (e.g. in rgspice), **no** generator error.
- **Parameter-only SpiceLines (Task 35)**: first token of the chosen
  `SpiceLine` contains an `=` (no `?`) → pure parameter list, no
  name entry. Path by symbol type:
  - **Block symbol** (asy `SpiceLine` not empty and its first
    token contains `=`; e.g. `pot`, `spst`, `capmeter`) → **X line**:
    `X<InstName>` (prefix **always** `X`, even without a `Prefix` attribute)
    + nodes in `pinOrder()` order (as in synthesis) +
    - `Prefix` = `X`: subcircuit name = `Value` (first non-empty
      of instance `Value` attribute, `.asy` `Value` property,
      trimmed); missing → **no** name token (SPICE error
      downstream, **no** generator error). Then the `SpiceLine`
      tokens verbatim (no `params:`).
    - otherwise: subcircuit name = **symbol name** (`s.name`) +
      `params:` clause = `Value` (if not empty, first) +
      `SpiceLine` tokens.
  - **no block symbol** (asy without `SpiceLine` or asy `SpiceLine`
    named; parameters only at instance level) → **append**: synthesis
    (`InstName` + nodes in `pinOrder()` order + `Value`) +
    `SpiceLine` tokens appended verbatim (value not duplicated).
  - `InstName` is mandatory in **both** paths; missing/empty → error
    `SpiceLine requires an InstName for instance (symbol "<name>")`
    (LTspice delivers an empty netlist without InstName). webspice
    emits **no** `.subckt` block for block symbols in the generator
    itself — the body comes from the model store: as an `.asc`
    simulation model file (`lib/sim/` or paired next to the
    block `.asy`) it is extracted upfront as `.subckt`
    (see "Hierarchy (Block Symbols)"), otherwise a `.subckt`
    definition must be present in the directives/models (if it is
    missing, the simulation fails downstream with `simulation: …`,
    **no** generator error).
  - Examples (LTspice ground truth, `XVIIx64.exe -netlist`):
    `XR9 1 2 3 pot params: R=1Meg Val=50`, `XP10 4 5 6 pot params:
    R=2Meg R=1Meg Val=50` (instance `Value` first in `params:`),
    `XC41 9 10 11 12 13 capometer current=1m freq=3Meg C=.5µ Q=.25`
    (`Prefix X`, name = `Value`), `L4 OUT 0 1m Rser=100` (append).
- **Connectivity**: union find over world coordinates — wire endpoints,
  FLAG positions, BUSTAP positions and pin world coordinates (pin local
  `(px, py)` → world via the same orientation mapping as `render.ts`,
  `toWorld` is exported from `render.ts`; all inputs integer ⇒
  **exact** coordinate equality, no tolerance).
- **Net names**: FLAG name (trimmed): `0` → reference node `0`;
  otherwise the shared helper `sanitizeNetName` (export from
  `netlist.ts`) replaces every character outside `[A-Za-z0-9_.]` with
  `_`+code point in hex (injective, e.g. `+` → `_2b`, `-` → `_2d`,
  `+5V` → `_2b5V`; LTspice keeps illegal characters literally as
  net names — verified via `-netlist` probe — but rgspice only allows
  `[A-Za-z0-9_.]` as node names, hence mapping instead of
  removal). Empty trimmed name → unlabeled. **Flags with
  the same trimmed name are the same net** (LTspice behavior,
  bugfix 2026-12-06): before naming, all flag positions
  of the same name are united — even if their wire stretches are physically
  separate (with the old rule "first FLAG wins" several
  `0` flags on unconnected segments produced separate roots, e.g. in
  `Lumex.asc` the bias net was galvanically isolated → `.op` did not
  converge). A name conflict remains only if **different**
  raw names map to the same sanitized name (e.g. `A-B` and
  `A_2dB`): there the first FLAG in AST order wins, the
  later root is auto-numbered.
  Unlabeled nets receive sequential `1`, `2`, … in **AST order** (wires,
  then flags, then bustaps, in the order they appear in the AST) so that
  multiple `netsFromAst` calls on the same AST always produce identical
  numbering (names taken: `0` and all FLAG names).
- **`.op` synthesis** (Task 47: `.tran` pass-through): all `TEXT` with
  `is_command` are taken over as
  SPICE statements in AST order (the leading `!` is removed).
  **Unsupported analysis directives are discarded by
  the generator silently** (user decision 2026-12-05, shrunk in
  Task 47): first
  token case-insensitively `.ac`, `.dc`, `.noise` or `.tf` →
  line dropped (rgspice supports only `.op` and `.tran` since S3).
  **`.tran` passes through unchanged** (Task 47): `!.tran <Tstep>
  <Tstop> …` reaches rgspice verbatim (like `.param`); if a `.tran`
  directive is present, **no `.op` is appended** (the analysis the
  schematic declares runs; user decision Task 47). `.op` + `.tran`
  both present → both go into the netlist, rgspice rejects the deck
  with its "mutually exclusive" error (no silent filtering).
  **`K` lines (mutual inductance) pass
  through unchanged** (Task 38, because rgspice R11 is done): rgspice
  parses/validates `Kn ind1 ind2 <k>` (k ∈ −1..1, forward references to
  declared `L` devices allowed), but does not stamp them — for `.op`
  K is numerically irrelevant (inductors are DC shorts,
  `op.rs`); a deck with and without a `K` line delivers identical
  results. Before Task 38 the generator still discarded `K` lines
  silently. The analysis filtering
  also applies to lines of embedded model file contents
  (shared emit path). If there is neither a `.op` nor a `.tran`
  statement among them (case-insensitive, first token), `.op` is
  **appended** (fallback: no analysis declared → operating point;
  user decision Task 47). Several
  `.op` → rgspice error (`.op` at most once).
- **`hasTranDirective(netlist: string): boolean`** (Task 47, PURE
  export of `netlist.ts`): scans the **final netlist** line by line
  (comment-stripped lines, first token case-insensitive `.tran`) and
  reports whether a transient analysis is declared. The app root uses
  it **after** `generateNetlist()` to decide plot section vs.
  operating point report in the result tab (directive-based, not
  result-based; user decision Task 47).
- **Include inlining** (bugfix 2026-12-04): directives with
  `.include`/`.inc`/`.lib` as first token (case-insensitive) are
  replaced by the model file content from `models` (lookup:
  filename lowercased; without extension → fallback `.lib`/`.sub`/`.mod`/
  `.cir`; surrounding quotes `"`/`'` are removed for the
  lookup). The embedded content is processed line by line
  (nested includes are expanded recursively; each file at most **once** per
  `generateNetlist()` run — a second call of an already expanded file
  (cycle/duplicate) discards the directive; empty lines are dropped,
  `*` comments remain verbatim). No match or `models`
  omitted → directive goes unchanged into the netlist (rgspice error
  `include file not found` downstream, no generator error). Without the
  `models` parameter the behavior remains fully
  backward compatible.
- **Subcircuit resolution from models** (bugfix 2026-12-04): during
  the component line generation the generator collects the subcircuit names of all
  X lines: `Prefix X` path → first `Value` token (if the value is missing,
  there is no name → unresolvable); without `Prefix X` → the
  symbol name, as written (the X line uses `s.name` literally).
  After the directives phase (include expansion + comment stripping)
  the `.subckt` names defined in the directives are collected
  (keyword matching case-insensitive, name case-sensitive literally —
  same semantics as rgspice/deduplication) and for each **missing**
  name the **first** model file from `models` (map insertion
  order = import order) is searched whose content defines the name via a
  `.subckt` line (`*`/`;` comment lines are
  skipped); the **entire** file content is inlined
  (every line goes through `emitDirective`: nested includes,
  comment stripping; `expandedFiles` protection — an already
  inlined file is not inlined again). The resolution
  repeats until stable (newly inlined files can
  define further missing names). After that deduplication and
  `.op` synthesis run as before. No match or `models` omitted →
  the name remains undefined (rgspice error `unknown subcircuit
  '<name>'` downstream, no generator error, backward compatible).
  Background: the user schematics contain no `.lib` directive (only
  `!.inc MaxTubes.lib` comments) — without this resolution the
  imported model library never reaches the netlist.
- **Comment stripping (`;`)** (bugfix 2026-12-04): every
  directive line loses everything from the first `;` **outside** a
  `"` string — LTspice semantics ("the semicolon `;` can start a comment in the
  middle of a line"). Background: rgspice only knows
  `*` comment lines and splits `;` in `.param` lines as
  pair separator (T1a) — inline comments (e.g.
  `.param PRIML=392.5 ; TOTAL PRIMARY L (FROM SPECS).`) would otherwise lead to
  `invalid .param line`. The stripping applies to schematic `TEXT` directives
  **and** recursively to every line of the embedded model file content
  (bugfix precedence include inlining: fix in the generator, no
  rgspice change). A `;` inside quotes is preserved
  (unterminated `"` protects the rest of the line); if the line
  becomes empty after the stripping (pure comment), it is dropped. Side effect:
  `;` comments on other directives (e.g. `.op ; Hinweis`) are
  likewise cleanly removed.
- **Subcircuit deduplication** (bugfix 2026-12-04): after the inlining,
  the generator discards `.subckt` blocks whose name has already been seen in the
  final directives list — **first definition wins**
  — and namely the complete block from the `.subckt` line to the
  matching `.ends` (inclusive; nested blocks via depth counter).
  Keyword matching (`.subckt`/`.ends`) is case-insensitive (rgspice
  uses `eq_ignore_ascii_case`); the subcircuit **name** itself is
  compared **case-sensitively** (rgspice `HashMap` over literal
  names) and left unchanged. Background: tube libraries
  (Koren-Tubes family) define some subcircuit (e.g. `ECL802T`)
  twice; rgspice rejects duplicates (`duplicate subcircuit name
  '<name>' (line N)`), old LTspice (XVII) tolerated them
  silently, new LTspice (24.x) throws an error (workaround
  via `.options allow_ambiguous_models`). The deduplication makes the
  netlist acceptable for rgspice without losing the first defined variant.
- **Unresolvable symbols** (name not in `symbols` — lookup exact,
  then lowercased with **basename fallback** (last path segment after `\`
  or `/`, since bugfix 2026-12-04; e.g. `Misc\\triode` finds the
  entry `triode`), because the library keys are lowercased, see
  "User Symbol Library (Web)" — i.e. placeholder box):
  pin count unknown → connectivity not
  determinable → error
  `unresolved symbol "<name>" (instance "<InstName>")` (first
  instance in AST order). **Resolvable** symbols **without pins**
  are skipped without a component line.

### Simulation Command Dialog (Task 58): context menu „Edit" + dialog
User request 2026-12-13: right-clicking a SPICE directive in the main
plan adds an **Edit** entry to the context menu; selecting it opens the
dialog „Edit Simulation Command" (model:
`docs/spec/ltspice_edit_simulation_command_dokumentation.md`) —
initially with only the tabs `Transient` (`.tran`) and `DC op pnt`
(`.op`); `.ac`/`.dc`/`.noise`/`.tf` are out of scope (the tab list is
built so adding them later is trivial).

- **Directive marking (`render.ts`, `ascTextEl`)**: every `is_command`
  TEXT gets `data-directive="1"` + `data-directive-index="<n>"` (index
  in `ast.texts`) — pure data channel, like `data-sel` (no JSON
  contract change). Free text (`;`/no prefix) and other elements carry
  neither attribute.
- **`<ws-canvas>`**: new prop `directiveContextItems?:
  (directiveIndex: number) => ContextMenuItem[]` (plain data channel,
  no `@Watch` — the consumer decides **per directive**; no logic or
  texts in the component). `contextmenu` hit test:
  `closest('[data-directive]')` → on a hit the menu opens with
  `contextItems` **plus** the callback's entries (merged); on a miss
  the unchanged menu. On a directive hit `<ws-canvas>` re-fires the
  `context-select` from its host with `{ id, directiveIndex }` (the
  original menu event is stopped there — the menu itself only knows
  the id). The drag-cancel skip (`rightClickCanceled`) runs before the
  hit test and is unchanged.
- **`<app-root>`**: listens for `context-select` on `<ws-canvas>`.
  `directiveContextItems` callback: the directive's **first token**
  (leading `!` stripped, `;` comment stripped like the netlist
  generator, case-insensitive) `.tran`/`.op` → entry
  `{ id: 'edit-directive' }` (label „Bearbeiten…"/„Edit…", i18n
  `ctxEditDirective`), otherwise an **empty** array (`.lib`, `.param`,
  … → only „Zoom to fit view"). `edit-directive` → the dialog opens
  with the TEXT at `directiveIndex`.
- **Dialog** (`<ws-dialog class="simcmd-overlay" data-sim-cmd>`;
  Escape chain: **topmost** — above Fehler → Export → Bibliothek →
  Settings → Info; backdrop click does not close; ✕/Cancel/Escape
  discard without changes):
  - **Tab bar**: `Transient` + `DC op pnt`.
  - **Constant size across tabs** (user request 2026-12-13): the card
    must not resize when switching tabs. Both tab pages sit in one grid
    cell (`.simcmd-pages`, `display: grid`, each page `grid-area: 1/1`),
    so the page area always keeps the height of the tallest page (the
    Transient page); the inactive page stays in the layout but is hidden
    with `visibility: hidden` (CSS override of the `hidden` attribute's
    `display: none` — the attribute itself stays, `visibility: hidden`
    also removes it from the a11y tree and blocks pointer events).
  - **Transient tab** (spec 2.1): fields `Stop time` (`Tstop`,
    required), `Time to start saving data` (`Tstart`), `Maximum
    Timestep` (`Tmaxstep`); checkboxes `startup`, `steady`,
    `nodiscard` (only enabled while `steady` is checked — unchecking
    `steady` clears `nodiscard`), `step`, `uic`; short description
    (i18n de/en).
  - **`DC op pnt` tab** (spec 2.6): no fields, description text only.
  - **Lower area**: static syntax line (`.tran <Tprint> <Tstop>
    [<Tstart> [<Tmaxstep>]] [<option> [<option>] ...]` / `.op`) +
    **editable text field** with the generated directive + `OK`/
    `Cancel` buttons (`ws-button`).
- **Field ↔ text field (last change wins)**:
  - a **field change** (input/change) regenerates the text field from
    the fields and clears the invalid state;
  - a **text field change** validates live: parse fails → class
    `.sim-cmd-invalid` (red, theme color) + `OK` disabled. On leaving
    (blur/tab switch) a **valid** text field is parsed and fills the
    fields (parsed kind ≠ current tab → tab switch); a parse error on
    leaving keeps the fields untouched and the text field red (no
    silent reset). Changing a control above heals the invalid state
    (regeneration).
- **`.tran` generation** (LTspice convention, `Tprint = 0` fixed):
  `.tran 0 <Tstop> [<Tstart> [<Tmaxstep>]] [<options> …]` — trailing
  empty fields are omitted; `Tstart` is written as `0` when `Tmaxstep`
  is set but `Tstart` is empty (positional necessity); options in
  fixed order (`startup steady nodiscard step uic`), `nodiscard` only
  with `steady`.
- **Parsing/pre-fill** (`parseSimCommand`, case-insensitive, comment
  stripping like the netlist generator): `.tran` → Transient tab
  (unknown/empty values → empty field), `.op` → DC op pnt. The dialog
  only opens for `.tran`/`.op` (first token), so parsing there always
  yields a kind.
- **Validation (minimal)**: `Tstop` missing/invalid → inline error
  (i18n `simCmdErrTstop`), the dialog stays open, `OK` disabled;
  `.op` is always valid. No further checks (e. g. `Tstart > Tstop`).
- **OK**: the current text field content is written **in place** into
  the AST — `texts[directiveIndex].text = '!' + <text field>` (the `!`
  prefix is re-added; `x`/`y`/`align`/`size`/`is_command` stay) — and
  the plan re-renders (`refreshSchematic()`); the netlist generator
  runs over the updated AST at the next simulation run.
- **Pure logic** (`web/src/sim/sim-command.ts`, no browser globals —
  same rule as `netlist.ts`): `parseSimCommand(text)`,
  `formatSimCommand(state)`, `isValidTstop(value)`,
  `SIM_COMMAND_SYNTAX` (the syntax lines).

### Hierarchy (Block Symbols) (`web/src/sim/block-extract.ts`, pure core)
Block symbols (asy `SpiceLine` parameter-only, see "Netlist-Generator")
reference subcircuits whose bodies are **not** in the `.asy`,
but as LTspice **schematics** (`lib/sim/` or paired `.asc` directly
next to the block `.asy`, e.g. `lib/sym/pot_log.asc`: two
resistors `{Ra}`/`{Rb}` + three `!.param` directives). The import
collects such files verbatim (see "Model Files (Task 32)"). At
`.op` simulation time, `onSimulateOp` runs `extractBlockSubckts(models, symbols)`
**before** the netlist generation (asynchronous;
pure core, WASM `parse` injected by the caller):

- **Candidate detection**: every `models` entry (map insertion
  order = import order) is parsed as an `.asc` schematic;
  first non-empty line of the raw text is `Version 4` → schematic, otherwise
  (parse error, foreign content) → entry remains unchanged.
- **Symbol lookup**: basename of the entry **without**
  extension (lowercased) is searched in the complete library symbol map
  (`symbols`) — e.g. `pot_log.asc` → `pot_log` (the
  `.asy`); no match → entry remains unchanged.
- **Ports**: the pins of the symbol in `pinOrder()` order (the same
  stable `SpiceOrder` sorting as the synthesis); per pin the
  name is read via `properties['PinName']` (corpus key; fallback: the
  optional `name` field of the `PIN` token) and matched
  **case-insensitively against the sanitized net labels of the child schematic**
  (FLAG names via `netsFromAst`, i.e. `sanitizeNetName(pinName)` is compared —
  pin `+` matches the FLAG `+` whose name is `_2b`). Pin without
  name or without matching label →
  stable English error `block subcircuit '<name>' pin <k> has no
  net label '<PinName>'` or `… pin <k> has no name` (the UI frames
  it). The ports of the `.subckt` head = the **matched
  sanitized FLAG names** (not the raw pin names — this way
  body nets and ports always agree; rgspice node names are
  case-sensitive) in `pinOrder()` order (the X line uses
  the same order → positional binding).
- **Body**: `.subckt <name> <ports…>` + all component lines of the
  child schematic (the same rules as "Netlist-Generator":
  synthesis/explicit/parameter-only; nets via the shared
  net machine `netsFromAst`) + the child directives (TEXT
  `is_command`, leading `!` removed, `;` stripping as in the
  generator) + `.ends`. An `.op` directive of the child schematic is
  **removed** from the body (the outer schematic already has one);
  `!.param` lines are **preserved** as body formulas (LTspice
  `!` = directive; binding via the `params:` clause of the X line).
- **Recursion**: if the child schematic itself contains block symbols,
  these are expanded with the same mechanism; cycle → error
  `recursive block '<name>'`.
- **Result**: the `models` map entry (key = lowercased basename
  **with** `.asc` extension) is **replaced** by the extracted `.subckt`
  text — the IDB remains untouched (extraction per
  simulation run). `generateNetlist` then resolves the X-line subcircuit name
  from the model store as usual (see "Netlist-Generator"
  → **Subcircuit resolution from models**).
## Web-Frontend (MVP)
Language convention: code (comments, test descriptions, error messages)
is English; this documentation remains German (Task 41).

Stencil v4 + TypeScript in `web/`; build output `web/www/`
(GH-Pages-ready, Task 12). `index.html` mounts `<app-root>` — the
application root (Task 46) directly orchestrates `<ws-toolbar>`,
`<ws-canvas>`, the `<ws-dialog>` instances and the status bar;
rendering runs through the pure function
`renderSchematic(ast, host, symbols?, config?)` (SVG DOM, testable without
a browser; theme/typography/toggles from `render-config.json`, see
"Render configuration" under "Symbol Rendering (.asy)").

### Structure
```
web/
├── package.json  stencil.config.ts  tsconfig.json
├── index.html                          # mounts <app-root>
├── normalize-wasm.cjs                  # normalize WASM build → web/wasm/
├── copy-index.cjs                      # copy index.html → web/www/ (after stencil build)
├── build-info.cjs                      # Task 54: writes src/build-info.ts (version + build time) before the stencil build
├── wasm/                               # normalized WASM package (committed)
├── splash/                             # splash hero image splash.png (Task 25; 1600×800, 2:1, final image; see "Start Experience")
├── webspice-symbols/                   # local import source (untracked, gitignored; see "User Symbol Library (Web)")
└── src/
    ├── wasm.ts                         # lazy WASM loader (once, cached; Task 33: + `simulateOp()`; Task 40: + `simulateOpCollect()`; Task 50: run path = `simulateOpProgress(netlist, onProgress?)` with worker progress messages, single-string errors)
    ├── i18n.ts                         # Task 31: i18n (de/en) — translation table, `resolveLanguage()`/`setLanguage()`, locale mapping, plural helper, `{key}` formatter; 2026-12-13: selection status keys (`selectionOne`/`selectionMany`); Task 58: simulation command dialog keys (`ctxEditDirective`, `simCmd*`)
    ├── build-info.ts                   # Task 54 (generated by `build-info.cjs`, committed): `BUILD_VERSION`, `BUILD_TIME` — splash version line
    ├── types/ast.ts                    # TS interfaces = JSON contract (section "WASM / Web-Export")
    ├── types/sim.ts                    # Task 33: TS interfaces `SimulationResult`/`Waveform` = JSON contract (section "Simulation (Task 33)"; Task 47: + `times`; Task 50: + `SimProgress` worker-protocol type; Task 52: + `SimJob`/`SimJobStatus` job types — section "Asynchrone Simulations-Aufträge (Task 52)")
    ├── sim/
    │   ├── netlist.ts                  # Task 33: PURE netlist generator (AST + symbols → SPICE netlist; rules see "Simulation (Task 33)" → "Netlist-Generator"; shared net machine `netsFromAst`/`emitComponentLines`; Task 47: `.tran` pass-through + `hasTranDirective()`)
    │   ├── netlist.spec.ts             # Task 33: unit tests (connectivity, net naming, SpiceLine/`?`, `.op` synthesis, error cases; Task 34: SpiceLine synthesis; Task 47: `.tran` pass-through, `hasTranDirective`)
    │   ├── sim-command.ts              # Task 58: PURE `.tran`/`.op` command logic (`parseSimCommand`, `formatSimCommand`, `isValidTstop`, `SIM_COMMAND_SYNTAX`; see "Simulation Command Dialog (Task 58)")
    │   ├── sim-command.spec.ts         # Task 58: unit tests (parse full/partial/empty `.tran`, `.op`, case, comments, unknown → null; format omission/option order/`nodiscard`↔`steady`; round trip)
    │   ├── plot.ts                     # Task 47: PURE SVG waveform plot (SimulationResult → axes/grid/polylines/legend; 2026-12-13: + `PlotView` zoom, time rebase + `pickTimeUnit`, y-unit scaling (`pickValueUnit`, `yUnitScale`), visible-range ticks, polyline clipping, grid clipped to the full data range, `plotPixelToData`, unit suffixes on the tick texts; render values from render-config.json; see "Behavior of `<app-root>`" → "Plot in the result tab")
    │   ├── plot.spec.ts                # Task 47: unit tests (nice ticks, degenerate ranges, polyline colors, legend, empty result; 2026-12-13: zoom view, rebase/units, y-unit scaling, pixel mapping, clipped chunks → one polyline per chunk, grid clip)
    │   ├── block-extract.ts            # Bugfix 2026-12-05: block symbol extraction (PURE; schematic → `.subckt` text; see "Hierarchy (Block Symbols)")
    │   ├── block-extract.spec.ts       # Bugfix 2026-12-05: unit tests (parsed AST injected; see "Required test cases")
    │   ├── job-queue.ts                # Task 52: FIFO job queue (PURE; `JobQueue` with injected `run` + `onChange`/`onJobProgress`; serial execution, RAM-only; see "Asynchrone Simulations-Aufträge (Task 52)")
    │   └── job-queue.spec.ts           # Task 52: unit tests (FIFO order, status transitions, progress forwarding, errors, multiple submits)
    ├── symbol-library/                 # Task 15: user symbol library (directory/zip/archive → IndexedDB, Task 27: merge)
    │   ├── idb.ts                      # IndexedDB wrapper (DB `webspice-symbols` v2, stores `symbols`/`models`/`meta`; Task 27: `mergeLibrary()`; Task 32: `models` store + v1→v2 migration)
    │   ├── zip.ts                      # pure zip reader (EOCD + central directory; store + deflate-raw)
    │   ├── symbol-library.ts           # import orchestration (directory/zip/archive → IDB merge; parse at import; Task 32: model capture)
    │   ├── archive.ts                  # JSON library archive, PURE (export/import, round-trip; Task 32: v2 = symbols + models, v1-compatible)
    │   ├── symbol-library.spec.ts      # unit tests (synthetic zip fixtures, in-memory IDB fake, priority, merge; Task 36: `onProgress`)
    │   ├── archive.spec.ts             # Task 27: unit tests (round-trip, invalid entries, format/version)
    │   ├── pin-direction.ts            # Task 36: PURE pin direction just in time (`pinDirection`/`pinDirections`; no storage)
    │   ├── pin-direction.spec.ts       # Task 36: unit tests (directions, diagonals, no line)
    │   ├── export.ts                   # Task 36: PURE export grouping (`symbolCategory`, `groupLibraryForExport` incl. model mapping)
    │   └── export.spec.ts              # Task 36: unit tests (categories, model mapping)
    ├── render/
    │   ├── render-config.json          # LTspice theme/toggles (JSON, Task 10; default config for render.ts; Task 47: + plot keys)
    │   ├── render.ts                   # PURE: AST → SVG DOM (Task 27: + `renderSymbolPreview()`); 2026-12-13: selection markers `data-sel`/`data-sel-label` on symbols + `.asc` TEXTs (object selection); Task 58: `data-directive`/`data-directive-index` on `is_command` TEXTs (directive context menu)
    │   └── render.spec.ts              # jsdom unit tests (incl. `renderSymbolPreview`, Task 27)
    └── components/core/
        ├── app-root/                   # Task 46: application root `<app-root>` (section "Behavior of `<app-root>`") — orchestrates ws-toolbar + ws-canvas + ws-dialog instances + status bar; engine (ensureWasm/simulateOpProgress, Task 50), state, i18n, splash/wizard; Task 56: composition + state bridge only (tab bar → `<ws-tab-bar>`, plot → `<ws-plot>`, result panels → `<ws-result-panel>`)
        │   ├── app-root.tsx           # <app-root> (renamed from <schematic-viewer>, Task 46): Start Experience: splash (hero strip, Task 25) + setup wizard (directory/zip) + no-file notice (supersedes Task 23/20) + menu bar via `<ws-toolbar>` (Task 44) + settings window (library, Task 22) + library window (Task 27), DropZone, status, error panel; drawing area (SVG host, pan/zoom) via `<ws-canvas>` (Task 45); Task 52: tab bar + `<ws-taskbar>` wiring (job submission, progress, result buttons) + error dialog (simulation dialog + plot pane removed); Task 56: no imperative markup building left — tab-bar prop sync, result panels as `<ws-result-panel>` hosts; 2026-12-13: object selection — the status bar gains a center span fed by `canvas-selection` (i18n selection texts); Task 58: simulation command dialog — `context-select` listener on `<ws-canvas>`, „Edit" entry for `.tran`/`.op` directives, „Edit Simulation Command" dialog (topmost of the Escape chain)
        │   ├── app-root.css           # viewer styles; Task 56: tab styles moved to `ws-tab-bar.css`, plot/divider/result-content styles moved to `ws-plot.css`/`ws-result-panel.css` (host rules — `.result-panel`, `[data-result-panels]` — stay here)
        │   └── app-root.spec.ts       # spec tests: Start Experience: splash + wizard + no-file (Task 25, supersedes 23/20), menu + settings (Task 22), library window + merge + archive (Task 27), simulation menu + jobs/task bar/result tabs/errors (Task 52, replaces the Task 33 simulation-dialog tests); button queries match `button` and `ws-button` (Task 42); pan/zoom/pinch/plan-grid tests moved to `ws-canvas.spec.ts` (Task 45); Task 56: tab-bar queries route through the `<ws-tab-bar>` shadow root, result-panel content queries through `panel.shadowRoot` (hosts keep `data-tab-bar`/`data-result-panel`/`data-job-id`)
        ├── ws-button/                  # Task 42: reusable button component (section "Button component (Task 42)")
        │   ├── ws-button.tsx          # <ws-button>: shadow-DOM button — variants primary/secondary, label via slot, props disabled/buttonTitle/type, focusButton() forwarding, programmatic-click guard while disabled
        │   ├── ws-button.css          # base + variant styles (deduplicated from the viewer CSS)
        │   └── ws-button.spec.ts      # unit tests (variant classes, disabled, buttonTitle, slot text, click guard, focusButton)
        ├── ws-dialog/                  # Task 43: reusable dialog component (section "Dialog component (Task 43)")
        │   ├── ws-dialog.tsx          # <ws-dialog>: shadow-DOM dialog — card/header/✕/drag/footer, props open/dialogTitle/headerDraggable/closable/escapeClose/footer/closeLabel/labelledby, event dialog-close
        │   ├── ws-dialog.css          # shared card/header/✕ styles (deduplicated from the viewer CSS)
        │   └── ws-dialog.spec.ts      # unit tests (open/close, ✕, escape gate, drag start/clamp/reset, slots)
        ├── ws-toolbar/                 # Task 44: reusable toolbar component (section "Toolbar component (Task 44)")
        │   ├── ws-toolbar.tsx         # <ws-toolbar>: shadow-DOM menu bar — props menus (ToolbarMenu[]) + escapeClose, event menu-action; open/close (toggle, outside click, Escape) internal
        │   ├── ws-toolbar.css         # menu bar styles (moved from the viewer CSS)
        │   └── ws-toolbar.spec.ts     # unit tests (open/toggle, outside click, Escape gate, menu-action payload, separator, disabled item)
        ├── ws-canvas/                 # Task 45: reusable canvas component (section "Canvas component (Task 45)")
        │   ├── ws-canvas.tsx          # <ws-canvas>: shadow-DOM SVG host + pan/zoom viewport + plan grid + middle-drag rect zoom (2026-12-13 follow-up, raw rect + centered contain-fit release, right-click cancel) + right-click context menu (2026-12-13 user request, prop contextItems, zoom-fit → fitView; Task 58: prop directiveContextItems callback + `[data-directive]` hit test, enriched `context-select` re-fire) + object selection (2026-12-13 user request: click/Ctrl+click selects `[data-sel]` elements — geometric bbox hit-testing + world-space union dashed rect inside the viewport `<g>`, event `canvas-selection`) — props ast/renderConfig/symbols/contextItems/directiveContextItems (symbols/contextItems/directiveContextItems = data channels, no @Watch), @Method() requestRender/zoomIn/zoomOut/resetView/fitView/getViewportElement, events canvas-zoom/canvas-pan-end/canvas-selection/context-select ({id, directiveIndex?})
        │   ├── ws-canvas.css          # :host + svg/panning/rect-drag styles (moved from the viewer CSS) + `sel-glow` (selection glow, 2026-12-13)
        │   ├── viewport.ts            # PURE: pan/zoom viewport math (Task 17, + pinchStep Task 21, + gridRect 2026-11-29, + visibleViewBox Task 30, + clippedVisibleViewBox 2026-12-13 bugfix: clip-wrapper-aware rect-zoom frame) — moved here from schematic-viewer/ (Task 45)
        │   ├── viewport.spec.ts       # unit tests: pan delta, zoom anchor, fit (Task 17), pinchStep (Task 21), gridRect (user request 2026-11-29), visibleViewBox (Task 30)
        │   ├── ws-canvas.spec.ts      # unit tests: host rendering via `ast` prop, transform preserved on requestRender, zoom clamping, free pan, pinch, middle-drag rect zoom (raw rect, centered release, cancel), plan grid, context menu (open/zoom-fit/drag-cancel suppression, 2026-12-13; Task 58: directive hit → merged directive items + enriched re-fire), object selection (click/Ctrl+click/clear/glow, 2026-12-13), rubber-band selection (Ctrl+drag, additive glow, 2026-12-13), events (Task 45)
        ├── ws-taskbar/                 # Task 52: task bar component (section "Asynchrone Simulations-Aufträge (Task 52)" → "Task bar")
        │   ├── ws-taskbar.tsx         # <ws-taskbar>: shadow-DOM task bar (docked in the status bar, left half — Task 53 follow-up) — props jobs/activeText/timerText/progress/pctText, event taskbar-action ({jobId, action}); drop-up job list (icon toggle, overlay above the bar; label + analysis text), progress bar (indeterminate/determinate + percent), result buttons in the rows only (Task 54)
        │   ├── ws-taskbar.css         # task bar + list styles (in-flow host, list = absolute overlay above the bar)
        │   └── ws-taskbar.spec.ts     # unit tests (bar text/progress states, list toggle, row rendering, taskbar-action payload, result buttons)
        ├── ws-tab-bar/                 # Task 56: reusable tab bar component (section "Tab bar component (Task 56)")
        │   ├── ws-tab-bar.tsx         # <ws-tab-bar>: shadow-DOM tab bar — declarative (like `<ws-taskbar>`): props mainLabel/tabs ({id,label}[])/activeTab/closeLabel, events tab-activate/tab-close ({id}); the app root keeps the tab state and syncs the props imperatively
        │   ├── ws-tab-bar.css         # tab bar styles (moved unchanged from app-root.css)
        │   └── ws-tab-bar.spec.ts     # unit tests (main + result tabs from props, active class, event payloads, ✕ label, label sync on language change)
        ├── ws-plot/                    # Task 56: reusable plot host component (section "Plot component (Task 56)")
        │   ├── ws-plot.tsx            # <ws-plot>: shadow-DOM `.tran` plot host (`<svg data-result-plot class="result-plot">`) — ws-canvas pattern: props result (@Watch → render)/renderConfig/emptyText/height (@Watch)/contextItems, @Method requestRender/resetView, event plot-legend-click ({curve}); owns the plot view state (PlotView | null) + ResizeObserver + its own `<ws-context-menu>` (zoom-fit)
        │   ├── ws-plot.css            # plot host + cursor styles (`.result-plot` rules moved from app-root.css)
        │   ├── plot-gestures.ts       # 2026-12-13: `.tran` plot gestures — left-drag pan + middle-drag rect zoom (raw rect, centered "cover" release, right-click cancel) + wheel zoom (uniform factor; plot region: zoom-out unbounded, y free; axis-region strips) + two-finger pinch (same uniform model) + double-click reset; Space-pan removed; Task 56: moved here from app-root/, attach returns the handle `{detach, isDragging, rightClickCancel}` (one-shot flag: a right-button press during a running drag cancels it and suppresses the context menu — Task 57 interplay); pure math stays in `sim/plot.ts` (see "Plot in the result tab" → "Plot zoom/pan/units")
        │   ├── plot-gestures.spec.ts  # 2026-12-13: unit tests (raw-rect zoom + centered release, uniform-factor wheel with unbounded zoom-out, y-free plot region, right-click cancel, axis-region wheel, 4 px threshold, legend-entry guard, reset, detach); Task 56: handle contract (`detach`/`isDragging`/`rightClickCancel`)
        │   └── ws-plot.spec.ts        # Task 56: unit tests (render via `result` prop, `height`/`emptyText`, view persists across result changes, legend-click event, context menu open/zoom-fit, right-click-during-drag suppresses the menu)
        ├── ws-result-panel/            # Task 56: reusable result tab panel component (section "Result panel component (Task 56)")
        │   ├── ws-result-panel.tsx    # <ws-result-panel>: shadow-DOM result panel — the whole `buildResultPanel` content, imperatively built (no declarative restructure): `.tran` = `<ws-plot>` + `[data-result-divider]` (drag clamps) + `.result-schematic-area` with the schematic + DATAFLAG labels (t=0/operating-point values); `.op` = schematic + DATAFLAG labels + hit targets + hover hint + OP report + warnings; props job/symbols/renderConfig + resolved texts; owns the net selection; hosts its own `<ws-context-menu>` for the schematic (zoom-fit)
        │   ├── ws-result-panel.css    # panel content styles (divider/hit/labels/hint/report/warnings moved from app-root.css; the `.result-panel` host rule stays in app-root.css)
        │   ├── result-pan-zoom.ts     # Task 53 follow-up: pan/zoom gestures (drag/wheel/pinch) for the result-tab schematic SVG — same model + pure math as `<ws-canvas>` (`ws-canvas/viewport.ts`), 4 px click threshold; 2026-12-13: middle-drag rect zoom (raw rect, centered contain-fit release), Space-pan removed; 2026-12-13 bugfix: rect-zoom frame = clipped visible region (wrapper ∩ svg, `clippedVisibleViewBox`); Task 56: moved here from app-root/, attach returns the handle `{detach, isDragging, rightClickCancel, resetView}` (reset = initial view k=1/tx=0/ty=0)
        │   ├── result-pan-zoom.spec.ts # unit tests (pan/wheel/pinch, rect zoom + clip-aware fit, detach); Task 56: handle contract (`detach`/`isDragging`/`rightClickCancel`/`resetView`)
        │   └── ws-result-panel.spec.ts # Task 56: unit tests (.tran/.op structure + child order, net-click toggle re-renders the plot, legend-click removes, divider clamps, hover whole-net highlight, schematic context menu zoom-fit, right-click-during-drag suppresses the menu)
        └── ws-context-menu/            # Task 56: reusable context menu component (section "Context menu component (Task 56)")
            ├── ws-context-menu.tsx    # <ws-context-menu>: shadow-DOM generic right-click menu — @Method openAt(x, y, items {id,label}[])/close(), event context-select ({id}); fixed position with viewport clamp; closes on select/outside pointerdown (outside check via composedPath()[0] — retargeting-safe, 2026-12-13 bugfix)/Escape; no hardcoded text (the consumer supplies the items and decides when to open)
            ├── ws-context-menu.css    # menu styles (dark theme, consistent with the app)
            └── ws-context-menu.spec.ts # unit tests (openAt renders items + position, selection event + close, outside click, retargeting regression — composedPath()[0] keeps an item click open, Escape, close(), viewport clamp)
```

### Button component (Task 42): `<ws-button>`
Reusable Stencil button (`web/src/components/core/ws-button/`, `shadow: true`)
that replaces the standard-look `<button>` elements of `<app-root>`.

- **Props**: `variant?: 'primary' | 'secondary'` (default `'secondary'`; the
  inner `<button>` carries the class `btn-primary` / `btn-secondary`),
  `disabled?: boolean`, `buttonTitle?: string` (attribute `button-title`;
  named `buttonTitle` on purpose: `title` is a reserved public name —
  native `HTMLElement.prototype.title`), `type?: 'button' | 'submit'`
  (default `'button'`). The label is light-DOM content projected through a
  `<slot>` inside the inner button; `data-i18n` on the host keeps working —
  `applyLanguage()` replaces the slot content with the translated text node.
- **Styles** live in `ws-button.css` (deduplicated from
  `app-root.css`): base `padding: 6px 12px`, `font-size: 14px`,
  `border: 1px solid #332E27`, `border-radius: 6px`; secondary
  `background: #1E1B17; color: #ECE5DA`; primary
  `background: #E18D1A; border-color: #B97413; color: #1A130B`, and the
  disabled primary `background`/`border-color: #3A352C`, `color: #A29888`.
  Deliberately **not** styled: `font-family` (the UA button font is kept —
  the former raw buttons used it too), hover, and cursor — so the converted
  buttons look exactly like before (only deviation: `.sim-close` gains the
  `6px` radius the old flat-button rule never gave it). A disabled
  secondary keeps its colors
  (no `:disabled` rule), matching the previous Settings „Export…" behavior.
- **Shadow-DOM behavior**: `:host([hidden]) { display: none }` keeps the
  imperative `hidden` toggling working (the `:host` display rule would
  otherwise override the UA `[hidden]` rule); `focusButton()` is a
  component method that forwards focus to the inner button (the host is
  not natively focusable — the viewer focuses the splash CTA and the
  wizard CTAs through it; named `focusButton` on purpose: `focus` is a
  reserved public name — native `HTMLElement.prototype.focus`); a
  document-level capture-phase guard suppresses **programmatic** clicks
  (`host.click()`) while `disabled`, matching native button semantics
  (clicks on a disabled inner button never dispatch anyway).
- **Events**: clicks bubble from the inner button to the host (retargeted);
  all handlers stay in the viewer.
- **Exceptions — 18 raw `<button>` remain** (documented, see task log):
  the 5 menu titles + 10 menu items (custom menu styling: full-width rows,
  hover highlight, `font-family: inherit`) and the 3 skip links („Später" —
  link look: no surface, underlined). The 6 `.dialog-close-x` ✕ buttons were
  replaced by `<ws-dialog closable>` (Task 43).
  v1 has only the primary/secondary variants. Task 44 decided to **keep**
  the menu buttons as raw `<button>`s — now inside `<ws-toolbar>` (the menu
  styling needs full-width rows, hover highlight and `font-family: inherit`,
  which `<ws-button>` deliberately does not provide; see
  „Toolbar component (Task 44)").

### Dialog component (Task 43): `<ws-dialog>`
Reusable Stencil dialog component (`web/src/components/core/ws-dialog/`,
`shadow: true`) — presentation and interaction of the viewer dialogs (card,
header, ✕, drag, footer). The viewer keeps the state: which dialog is open,
the Escape chain, and the close handlers.

- **Props**:
  - `open: boolean` (default `false`, reflected as the host attribute `open`) —
    the host is `display:none` while closed (replaces the old
    `overlay.hidden` toggling).
  - `dialogTitle?: string` (attribute `dialog-title`) — header title, already
    resolved by the viewer (`applyLanguage()` sets the prop imperatively; the
    dialog host carries no `data-i18n`, which would destroy the slotted
    content). Named `dialogTitle` on purpose: a prop called `title` would
    collide with the native `HTMLElement.prototype.title`.
  - `headerDraggable?: boolean` (attribute `header-draggable`, default
    `true`) — header drag enabled; named `headerDraggable` on purpose:
    `draggable` is a reserved public name.
  - `closable?: boolean` (default `false`) — render the ✕ close button;
    clicking it fires `dialog-close`.
  - `escapeClose?: boolean` — viewer permission gate for the Escape key: while
    `open && escapeClose`, an Escape keydown fires `dialog-close`. The viewer
    syncs this flag to the topmost open dialog of the Escape chain
    (Simulation → Export → Bibliothek → Settings → Info); dialogs outside the
    chain (splash, wizard) never set it.
  - `footer?: boolean` (default `false`) — render the footer container and show
    the `footer` slot.
  - `closeLabel?: string` — aria-label of the ✕ button, resolved by the viewer
    (i18n `closeAria`: „Schließen"/„Close").
  - `labelledby?: string` — sets `aria-labelledby` on the card directly instead
    of the internal header id (used by the splash, whose label is the hero
    heading inside the default slot).
- **Slots**: default slot = dialog body (projected children become direct
  grid/flex items of the card via `display: contents` — the library grid spans
  and the wizard step layout keep working); `footer` slot = action row (used
  together with `footer`).
- **Event**: `dialog-close` (bubbles, composed) — fired by the ✕ button and by
  a consumed Escape keydown; the viewer maps it to the dialog's close handler.
  Backdrop clicks never close a dialog (Task 20).
- **Header (Task 28, moved here)**: `dialogTitle` renders in `.dialog-header`
  (plain div, as before); the card is `role="dialog" aria-modal="true"` and
  labelled by the header via an internal id (`aria-labelledby`).
- **Drag (Task 28, moved here)**: pointerdown on the header (primary button,
  not on a button inside the header) starts the drag; window-level
  `pointermove` offsets the card (`transform: translate3d(x, y, 0)`,
  `.is-dragging` — cursor `grabbing`, ✕ `pointer-events:none`);
  `pointerup`/`pointercancel` ends it (offset preserved; a second drag
  continues from it). Clamped to the overlay:
  `max(0, (host.clientWidth − card.clientWidth) / 2)` (analogous for height).
  The drag state lives in the component (one offset per instance);
  `@Watch('open')` resets the offset when the dialog closes, so every close
  path (✕, footer button, Escape chain) re-centres. Pointer events are handled
  on window (no pointer capture needed; jsdom-testable).
- **Escape chain (viewer-synced, Task 44 update)**: the menus live in
  `<ws-toolbar>`, which handles Escape itself (document keydown in
  `connectedCallback`), gated by its `escapeClose` prop. `syncEscapeTargets()`
  syncs both sides: the **topmost** open chain dialog gets
  `escapeClose = true` (it fires `dialog-close`), the toolbar gets
  `escapeClose = false` while any chain dialog is open (so the menus never
  react to the same Escape). The viewer itself no longer registers a document
  keydown listener.
- **Per-dialog styling**: the component ships the shared card/header/✕ styles
  (`ws-dialog.css`: card background `#1E1B17`, border `#332E27`, radius 8px,
  shadow, padding `16px 20px 12px`) plus the per-dialog card variants keyed
  by the host attribute `data-variant` (`settings` 440, `info` 380,
  `library` 720 + grid, `export`/`sim` 420, `wizard` 480 + 3:2 aspect,
  `splash` 720 + radius 12 + padding 0 + overflow hidden — the card lives in
  the component shadow root, so the viewer cannot style it directly).
  Host-level styles (z-index: splash 10, settings/info 30, others 40; the
  opaque splash background `#141210`) stay in `app-root.css` and
  target the host via its classes (`ws-dialog.splash-overlay { … }` —
  element+class specificity beats the component's `:host` rules).
- **Splash**: the splash overlay is a `ws-dialog` without header, ✕, and footer
  (only `open`); its ARIA contract (Task 26: `role="dialog"` +
  `aria-labelledby` pointing at the internal hero heading) is kept by the
  viewer via the `labelledby` prop.
- The component is presentation-only: no state, no i18n, no schematic logic.
  Used by `<app-root>` only.

### Toolbar component (Task 44): `<ws-toolbar>`
Reusable Stencil toolbar component (`web/src/components/core/ws-toolbar/`,
`shadow: true`) — the menu bar (File · Edit · View · Simulation · Help)
extracted from `<app-root>`. The viewer keeps the state: the menu
model (labels + actions) and the action handlers; the component owns the
open/close state of the menus.

- **Props**:
  - `menus: ToolbarMenu[]` (default `[]`) — the menu model:
    `{ name: string; label: string; items: ToolbarMenuItem[] }` with
    `ToolbarMenuItem = { action?: string; label?: string; separator?: boolean;
    disabled?: boolean }`. Labels are **already resolved** by the viewer
    (the viewer translates — the component has no i18n; on language change
    `applyLanguage()` rebuilds the prop, which re-renders the toolbar; the
    open state survives because the panel visibility is imperative).
    `separator: true` items render as `.menu-separator` rows (no button);
    `disabled` maps to the item button's `disabled` attribute (the viewer
    rebuilds the prop when a schematic loads/unloads — `syncSimMenu()`).
  - `escapeClose?: boolean` (default `true`) — the viewer's Escape gate,
    analogous to `<ws-dialog>`: `syncEscapeTargets()` sets it to `false`
    while a chain dialog (Simulation → Export → Bibliothek → Settings → Info)
    is open, so the menus never react to the same Escape as a dialog.
- **Event**: `menu-action` (bubbles, composed) — fired on a click of an
  **enabled** item, `detail: { action: string }` (the item's `action`
  identifier, e. g. `fileOpen`, `simulateOp`); the menu closes itself
  **before** the dispatch. The viewer maps the actions 1:1 to its existing
  handlers (the handlers keep their logic, minus the old `closeMenus()`
  calls).
- **Open/close (internal)**:
  - Title click **toggles** that menu; opening another menu closes the
    current one (exactly one panel open, as before).
  - Click **outside** the toolbar closes the open menu (document `click`
    listener; the real click point is `ev.composedPath()[0]`, checked
    against the host and its shadow root — the same retargeting-safe
    approach as the old viewer listener).
  - **Escape** closes the open menu, but only while `escapeClose`
    (document `keydown` listener, registered in `connectedCallback` — the
    toolbar is the first child of the viewer, so its listener runs before
    the `<ws-dialog>` listeners on the same dispatch; the `escapeClose`
    gate makes the order irrelevant anyway).
  - Panel visibility is toggled **imperatively** (`hidden` attribute, no
    re-render — like the old viewer implementation); the `openName` field
    stays the source of truth so prop-change re-renders (language switch,
    disabled sync) re-apply the same visibility.
- **Menu buttons stay raw `<button>`s** (decision, see „Button component
  (Task 42)" → exceptions): the menu styling needs full-width rows, hover
  highlight and `font-family: inherit`; `<ws-button>` v1 (primary/secondary
  variants only) does not provide these.
- **Styles** move from `app-root.css` to `ws-toolbar.css`
  (`.menubar`, `.menu`, `.menu-title`, `.menu-panel`, `.menu-item`,
  `.menu-separator` + hover rules — identical values, so the look is
  unchanged: titles/items pure white `#FFFFFF`, hover `#2A251E`, panel
  background `#1E1B17`, border `#332E27`); plus `:host { display: block }`
  (the host is the flex item of `.viewer`). The `.menu-panel` z-index 20
  still participates in the viewer's stacking context (the host creates no
  stacking context).
- The component is presentation-only: no i18n, no schematic logic. Used by
  `<app-root>` only. The splash stays viewer/app state (Task 43),
  not toolbar state.

### Canvas component (Task 45): `<ws-canvas>`
Reusable Stencil canvas component (`web/src/components/core/ws-canvas/`,
`shadow: true`) — the drawing area extracted from `<app-root>`:
the SVG host, the pan/zoom viewport and the plan grid. The component does
**not** render autonomously: it exposes imperative rendering — the pure
`renderSchematic()` from `render.ts` (unchanged) runs on its own shadow
SVG; only the host reference moves from viewer to canvas.

- **Props**:
  - `ast: Schematic | null` (default `null`) — the parsed schematic;
    `@Watch` → `requestRender()` (synchronous on assignment). `null` =
    nothing rendered (empty host).
  - `renderConfig?: RenderConfig` — `@Watch` → `requestRender()`; passed
    through to `renderSchematic()` (omitted = the `render.ts` default).
- **Prop** `symbols?: Map<string, AsySymbol>` — the symbol resolution
  map, a prop **without** `@Watch` (pure data channel): Stencil only
  exposes *decorated* members on the host element, so a plain class field
  would never be settable from outside (`hostEl.symbols = …` would not
  reach the instance); and without a watcher the assignment triggers no
  render, keeping the single-render contract — the viewer sets `symbols`
  and `ast` together (load, symbol-library change) and two reactive inputs
  would render twice. The consumer sets `symbols` **before** assigning
  `ast` or calling `requestRender()`.
- **Rendering**: `requestRender()` = `renderSchematic(ast, svg, symbols,
  renderConfig)` on the shadow SVG + plan-grid install + `contentBox(ast)`
  + re-apply of the current transform (the fresh viewport `<g>` starts
  untransformed). Called from the `@Watch` handlers and explicitly. The
  viewer appends its sim layers after `await requestRender()` via
  `getViewportElement()` (rendering empties the host, so the layers are
  rebuilt after every render — existing viewer behavior).
- **Viewport** (moved from the viewer; **rect zoom added 2026-12-13**):
  free-drag pan with the primary button (cursor rules: "Behavior of
  `<app-root>`" → "Hover highlight + cursor rules" — `grab` only during a
  drag, 1:1 at every zoom factor), wheel zoom around the cursor, 2-finger
  pinch (Task 21 rules: distance ratio → `k`, midpoint anchor + pan, 3+
  pointers ignored, seamless 2→1 handoff), `k` clamped to 0.1…50,
  `transform: translate(…) scale(k)` on `<g class="viewport">`. The pure
  math stays in `viewport.ts` (moved to `ws-canvas/`, unchanged) — the
  component only wires DOM events to it. **Middle-button rect zoom**
  (2026-12-13 follow-up; the main plan joins the gesture model):
  middle-click + drag spans the **raw rect** (press corner → pointer,
  overlay `[data-canvas-selection]`, `.rect-drag` crosshair from the
  first ≥ 1 px move, 4 px arm threshold, late capture — a plain click
  stays a click on a net; right-click during the drag cancels it); on
  release the rect **centers**: `k1 = clampK(min(vis.w/worldW,
  vis.h/worldH))` with `vis` = the **visible viewBox**
  (`visibleViewBox(parseViewBox(), elementW, elementH)` — 2026-12-13
  bugfix: letterbox-aware; previously the raw viewBox, whose frame
  deviates from the visible region whenever the element aspect does),
  the rect world-center moves to the viewBox center
  (`t = vbCenter − k1·worldCenter`) — a small drawn square ends up
  completely visible. `setViewport` applies the transform and fires
  `canvas-zoom`; the fit basis is the **visible** viewBox (the grid
  already uses the same `visibleViewBox`; `fitView()` keeps the
  configured viewBox).
- **Context menu** (2026-12-13 user request — the main plan joins the
  result views, docs „Context menu component (Task 56)"):
  **Prop** `contextItems?: ContextMenuItem[]` (plain data channel, no
  `@Watch` — the consumer sets it once, like `symbols`); the component
  hosts its own imperative `<ws-context-menu>` (created in
  `componentDidLoad` into the shadow root, plot pattern — no declarative
  host). `contextmenu` on the shadow svg → `preventDefault`, skipped
  while a right-button press just canceled a running drag (one-shot
  flag, set in the existing button-2 drag-cancel branch, mirrored from
  `result-pan-zoom.ts` / `<ws-result-panel>`); otherwise
  `openAt(ev.clientX, ev.clientY, contextItems)`. Selecting `zoom-fit` →
  `fitView()` (content fit — analogous to „An Fenster anpassen"; the
  user wording „Zoom to fit view" asks for fitting all content, not the
  k=1 reset) + `close()`. The menu host is removed in
  `componentWillUnmount`. **Directive entries** (Task 58, docs „Simulation
  Command Dialog (Task 58)"): prop `directiveContextItems?:
  (directiveIndex: number) => ContextMenuItem[]` (plain data channel);
  `contextmenu` hit test `closest('[data-directive]')` — on a hit the
  menu opens with `contextItems` + the callback entries (the consumer
  decides per directive), and the `context-select` is re-fired from the
  host with `{ id, directiveIndex }` (the original event is stopped);
  on a miss everything stays as before.
- **Object selection** (2026-12-13 user request): a left click on a circuit
  symbol or an `.asc`-TEXT directive selects it — scope: resolved `.asy`
  symbols, fallback boxes and `.asc` texts only (wires/flags/graphics stay
  unselectable). `renderSchematic()` marks the selectable elements with
  `data-sel="symbol"`/`data-sel="text"` + `data-sel-label` (symbol:
  `InstName`; text: the displayed text) — a pure data channel, no
  contract change. Click semantics (only when the pointer never armed a
  pan — a plain click stays a click, Task 48 threshold): hit-testing is
  **geometric**, not paint-based — the click point (converted to world
  coordinates) is tested against the world-space bounding box of every
  `[data-sel]` element and the **smallest-area** containing box wins, so
  the entire rectangle around a symbol is clickable (not only its thin
  strokes). Click → the selection is that element; **Ctrl+click** →
  toggles membership (multi-select); a click outside every selectable
  box → clears the selection. Visual feedback: every selected element
  carries the class `sel-glow` (CSS `drop-shadow` glow, four warm
  layers — pale core → orange halo, `ws-canvas.css`) — the glow is
  the **only** visual selection feedback (user decision 2026-12-13:
  the former white dashed union rect `[data-canvas-sel-rect]` was
  removed). The hit test uses world-space boxes computed from
  `getBoundingClientRect()` (client px) mapped back through
  `clientToViewBox()` and the viewport transform (`world = (root − t)/k`)
  — **not** `getBBox()`, whose local box excludes the element's own
  `transform` (that bug placed the rect near the origin); boxes without
  a usable, non-degenerate box (e.g. jsdom/mock-doc) are skipped. Any
  selection change fires
  `canvas-selection` (`detail: { labels: string[] }`, bubbles, composed);
  a re-render clears the selection (the elements are gone) and fires the
  event with an empty list — **exception**: after a symbol-drag commit
  `<ws-canvas>` restores the selection by `data-sym-index` (section
  „Symbol drag (Task 59)", follow-up 2026-12-13). The consumer
  (`<app-root>`) shows the
  selection in the status-bar center (i18n `selectionOne`/`selectionMany`:
  „Ausgewählt: R27"/„Selected: R27", „Ausgewählt: n Objekte"/„Selected: n
  items").
- **Rubber-band selection** (user request 2026-12-13, revised the same
  day): **Ctrl/Cmd + left press + drag** draws a selection rectangle
  instead of panning — it also **wins over the symbol drag** on an
  already selected symbol (user decision 2026-12-13). The drag overlay
  is the same dashed `[data-canvas-selection]` rect as the rect zoom
  (raw rect, press corner → pointer, arms at the 4 px threshold,
  `rect-drag` crosshair from the first ≥ 1 px move). **Live feedback
  while dragging (additive, user decision 2026-12-13)**: the glow set
  is the **union** of the current selection and every `[data-sel]`
  element whose world-space bbox **intersects** the rectangle (touching
  counts — not only full containment); the intersected elements carry
  the real selection glow `sel-glow` right away, elements leaving the
  rect lose it again — updated on every move. On release: the
  selection becomes that union (`setSelection` — `canvas-selection`
  follows the existing contract; no event when the union equals the
  current selection). Elements without a usable box (jsdom) are
  skipped. A Ctrl/Cmd press+release below the threshold stays the
  Ctrl+click toggle; a right-button press or pointercancel removes the
  overlay and the preview glow (the existing selection keeps its
  glow). Touch is unaffected (no Ctrl on touch; pinch/pan unchanged).
- **Public methods** — all `@Method() async` (Stencil only proxies
  *decorated* members onto the host element, in the lazy build and in the
  spec-test env alike; plain class methods would be invisible to consumers
  — same pattern as `ws-button.focusButton()`): `zoomIn()` / `zoomOut()` (center
  anchor, factor 1.25 / 1÷1.25), `resetView()` (k = 1, content centered),
  `fitView()` (fit all content into the viewBox) — the viewer's View-menu
  handlers call these; plus `requestRender()`. The method bodies are fully
  synchronous, so the DOM work is done when the call returns; the returned
  Promise only wraps the instance-promise hop of the host proxy.
- **`getViewportElement(): Promise<SVGElement | null>`** (`@Method()` —
  getters cannot be host-exposed) — the rendered `<g class="viewport">`
  (`null` before the first render). The viewer used to append
  `<g data-sim-labels>` / `<g data-sim-hits>` into it (sim layers on
  the main plan); since Task 52 the result display lives in the
  read-only result tabs — the method stays (public API, tested) but
  has no consumer anymore.
- **Events** (bubbles, composed): `canvas-zoom` (`detail: { k }`, fired on
  every effective `k` change), `canvas-pan-end` (fired when a pan
  gesture completes — all pointers up) and `canvas-selection`
  (`detail: { labels: string[] }`, object selection — fired on every
  selection change, empty list = cleared). `canvas-click` omitted in v1
  (no consumer yet).
- **Plan grid + resize (moved with the component)**: `<pattern id="plan-grid">`
  + `<rect class="plan-grid">` as the FIRST children of the viewport `<g>`
  after EVERY render (user request 2026-11-29, Task 30 letterbox fix);
  bounds via `gridRect(visibleViewBox(parseViewBox(), element size), t, k)`;
  window `resize` listener (registered in `componentDidLoad`, removed in
  `componentWillUnmount`) recomputes the bounds — no re-render.
- **Styles**: `ws-canvas.css` — `:host { display: block; width: 100%;
  height: 100% }` (the host is the filling child of the viewer's `.canvas`
  div) + the `svg` rules moved from `app-root.css` (`display:block`,
  100 %×100 %, `touch-action:none`, `user-select:none`; cursor:
  `default` when idle, `svg.panning { cursor:grab }` only during a drag —
  cursor rules, "Behavior of `<app-root>`" → "Hover highlight + cursor
  rules") + `svg.rect-drag { cursor:crosshair }` (2026-12-13 follow-up,
  the rect-zoom drag cursor). The viewer's remaining SVG (the library
  preview) keeps the declarations
  the former generic `svg` rule provided, now scoped to `.library-preview`
  (values unchanged). The `.canvas` wrapper (drop target, no-file
  watermark, sim hint) stays in the viewer; `<ws-canvas>` fills it.
- **`renderSymbolPreview` stays in the viewer** (decision): the library
  preview is a small standalone SVG host without viewport, grid or pan —
  routing it through `<ws-canvas>` would add a preview mode without any
  reuse of viewport state, so the viewer keeps calling the pure function
  directly.
- **Zoom status feedback**: the status bar has no zoom display (no i18n
  key; the acceptance of this task requires a pixel-identical status bar),
  so the viewer does **not** consume `canvas-zoom` in v1 — the event is
  the hook for future status feedback.
- The component holds no schematic/model data (the viewer keeps the AST and
  passes it via props) and no i18n. Used by `<app-root>` only.

### Symbol drag (Task 59): moving selected symbols, wires follow
User request 2026-12-13: symbols in the editable view (main plan canvas)
can be dragged **when selected**; the wires must follow and stay
connected. User decisions (question, 2026-12-13): wire behaviour
„endpoints follow + chained" (only wire ends attached to a dragged
symbol's pin move; connectivity in this model is pure endpoint
coincidence — wire end ↔ wire end / pin — so all existing connections
stay intact); interaction „only selected symbols, free move" (no grid
snap; drag on empty/unselected space stays the existing pan).
**Follow-up 2026-12-13 (user)**: (1) dragged wires run **orthogonally
only** — an attached wire is rerouted with one elbow („umbiegen mit
Knick", LTspice-style) instead of becoming a diagonal straight line;
this applies **only to drag rerouting** (existing `.asc` wires keep
their geometry, diagonal ones included); (2) the **selection survives
the drag commit** (mouse-up) — the dragged symbols stay selected.

- **Wire model extension** (`web/src/types/ast.ts`): `Wire` gains the
  **optional** `via?: Array<{ x; y }>` — elbow points between the two
  ends; the wire path is `(x1,y1) → via[0..n] → (x2,y2)`. This is a
  **web-side-only extension**: the Rust parser never emits `via`
  (parser output/JSON contract from WASM unchanged), and connectivity,
  junctions and the netlist keep using the two **ends** only — elbows
  never create or break connections.
- **Pure logic** (`web/src/edit/symbol-move.ts`, no browser globals —
  same rule as `netlist.ts`/`sim-command.ts`):
  - `attachedWireEnds(ast, symbols, symbolIndices)`: every wire end
    within `PIN_TOLERANCE` (LE, exported from `render.ts`) of any pin
    world position (`toWorld`, resolved `.asy` only — unresolved symbols
    have no pins) of a listed symbol; unresolved symbols contribute
    nothing.
  - `rerouteWirePoints(points, movedEnd, dx, dy)`: the orthogonal
    rerouting — the moved end goes to `end + (dx,dy)`, the other end
    stays; the segment at the moved end **keeps the wire's original
    axis** (horizontal original → path `P → (F.x, P.y) → F`, vertical
    original → `P → (P.x, F.y) → F`; a diagonal original takes the
    larger-extent axis); if the moved and the fixed end align (equal x
    or y) the wire is straight again (no elbow). One elbow at most.
  - `moveSymbolsWithWires(ast, symbols, symbolIndices, dx, dy)`: moves
    the listed symbols (`x`/`y` += delta); a wire with **one** attached
    end is rerouted orthogonally (above — an existing `via` is rebuilt
    as the new L-path); a wire with **both** ends attached translates
    rigidly (all points, `via` included — shape unchanged). Attachment
    is computed **before** the move; mutates the AST in place and
    returns the affected wire indices.
- **DOM data channel (`render.ts`)**: every wire renders as one
  `<polyline points="x1,y1 via… x2,y2">` (replacing the `<line>`;
  straight wires simply carry two points) carrying
  `data-wire-index="<n>"` (index in `ast.wires`); symbol `<g>`s
  (resolved **and** fallback) carry `data-sym-index="<n>"` (index in
  `ast.symbols`) — pure data channels like `data-directive`/`data-sel`,
  no JSON/WASM contract change.
- **`<ws-canvas>` drag gesture**: a left-button press **inside the
  geometric bbox** (same hit test as the selection click — smallest
  containing `[data-sel]` box, the whole symbol rectangle is
  pressable, not only its strokes; 2026-12-13 follow-up: the original
  `closest()`-on-target test only fired on the thin strokes, so a press
  in a symbol's empty middle panned the plan) of an **already selected**
  symbol (`data-sel="symbol"`, `sel-glow`) starts a symbol-drag
  candidate — **no pan bookkeeping** for that press (the press either
  drags the symbol or pans the plan, never both). A press on
  unselected/empty space stays the pan. A press+release below the 4 px
  threshold remains a plain selection click. The first move ≥
  `PAN_START_THRESHOLD_PX` arms the drag (pointer capture,
  `svg.symbol-drag { cursor: move }`): every further move applies the
  **cumulative world delta** (`clientToViewBox` difference ÷ `k`)
  directly to the DOM — the symbol `<g>`s get
  `transform="translate(dx dy) <original>"` prepended (world-space
  shift), the attached wire `<polyline>`s are **rerouted orthogonally
  live** with the same `rerouteWirePoints` rule (attachment + original
  points snapshotted at drag start via `attachedWireEnds`), and the
  selection rect refreshes (`updateSelRect`). The AST is **not**
  touched during the drag.
- **Commit**: an armed release fires `symbol-drag-end` from the host
  (bubbles, composed; `detail: { indices: number[]; dx: number;
  dy: number }` — the cumulative world delta). `<app-root>` applies
  `moveSymbolsWithWires(...)` to its AST and re-renders
  (`refreshSchematic()`), so junctions, unconnected-pin markers and the
  netlist generator see the new state. **Selection survives** (follow-up
  2026-12-13): `<ws-canvas>` remembers the dragged symbols'
  `data-sym-index`es at commit and re-applies the selection
  (`sel-glow` + `canvas-selection` with the same labels) right after
  the commit re-render — the general „a re-render clears the
  selection" contract is unchanged for every other re-render.
  A right-button press cancels the drag (like rect/pan): the symbol
  transforms and wire geometries are restored from the drag-start
  snapshot, no event.
- **Known consequences** (existing contracts, unchanged): grid points
  (junctions) and unconnected-pin circles stay at their old positions
  **during** the drag (they are re-rendered on commit; elbows never
  count as connection ends); flags/texts/graphics/BUSTAPs never move
  (only wires follow, as requested); no undo (the viewer has none).
  The result panel's wire hit targets and `pointOnWire` (DATAFLAG
  naming) are polyline-aware — they walk the `via` segments.

### Tab bar component (Task 56): `<ws-tab-bar>`
Reusable Stencil tab bar (`web/src/components/core/ws-tab-bar/`, `shadow: true`),
extracted from the imperative `renderTabBar()` of `<app-root>` (user request
2026-12-13). **Declarative** like `<ws-taskbar>`/`<ws-toolbar>` — the tab bar
carries no imperative SVG, so a Stencil re-render is safe:

- **Props** (the app root sets them imperatively on the host element — the app
  root itself does not re-render):
  - `mainLabel: string` — the editable main tab label (file name, fallback
    i18n `tabPlan`, resolved by the app root).
  - `tabs: TabBarItem[]` — the result tabs, `{ id: string; label: string }`
    (label = i18n `tabResult` „Ergebnis {n}" / „Result {n}", n = job ordinal),
    in job order.
  - `activeTab: string` — id of the active tab (`'main'` or a job id).
  - `closeLabel: string` — aria label of the ✕ buttons (resolved by the app
    root).
- **Events**: `tab-activate` and `tab-close`, both `detail: { id: string }` —
  the app root keeps the tab state (source of truth = job/tab state, Task 52);
  the component only renders and reports.
- **Render contract**: the shadow root renders `.tab-bar` (flex row): the main
  tab (`button.tab`, no ✕ — the only editable one) + one `.tab` per result tab
  (`button.tab-label` + `button.tab-close` ✕); the active tab carries
  `.tab--active`. Rebuilt from the props on every change (language change =
  new labels via prop sync — the `renderTabBar()` call sites become prop
  assignments).
- **Host attribute**: the app root puts `data-tab-bar` on the `<ws-tab-bar>`
  host (the spec queries the host inside the app shadow — the host keeps the
  attribute).
- **Styles**: `ws-tab-bar.css` — the `.tab-bar`/`.tab`/`.tab--active`/
  `.tab-label`/`.tab-close` rules moved **unchanged** from `app-root.css` (no
  CSS behavior change); `:host { display: block }` inside the viewer flex
  column.
- Presentation-only: no state, no i18n (texts arrive resolved). Used by
  `<app-root>` only.

### Plot component (Task 56): `<ws-plot>`
Reusable Stencil plot host (`web/src/components/core/ws-plot/`, `shadow: true`),
extracted from the plot section of `buildResultPanel()` — **ws-canvas pattern**
(imperative render contract, pure module unchanged):

- **Shadow content**: `<svg data-result-plot class="result-plot">` (attributes
  and class unchanged — data-attribute contract) + its own `<ws-context-menu>`
  — both created **imperatively** in `componentDidLoad()` (ws-canvas pattern;
  declarative children would be recreated by re-renders and lose the menu
  state).
- **Props**:
  - `result: SimulationResult | null` — **data channel with `@Watch`** →
    `requestRender()`; the consumer passes the **filtered** result (only the
    selected waveforms, same `times`).
  - `renderConfig: RenderConfig` — data channel (no `@Watch`; read at the next
    render).
  - `emptyText: string` — placeholder shown when nothing can be drawn
    (i18n `plotHint`, resolved by the consumer; `@Watch` → re-render).
  - `height: number` — plot height in px, **`@Watch` → `requestRender()`**;
    default `PLOT_HEIGHT`; the divider drag of `<ws-result-panel>` sets it.
  - `contextItems: ContextMenuItem[]` — context menu entries (currently only
    „Zoom to fit view", i18n `ctxZoomFit`; the component has no hardcoded text).
- **Render contract**: `@Method requestRender()` calls the **pure**
  `renderPlot(result, svg, config, emptyText, width, height, view)`
  (`sim/plot.ts` unchanged, like `render.ts` for `<ws-canvas>`); width =
  measured `svg.clientWidth` with the `PLOT_WIDTH` fallback (no layout, e. g.
  jsdom); a `ResizeObserver` on the svg (jsdom-guarded) re-renders on width
  changes — the full-panel-width rule (Task 53 follow-up) moves with the
  component. No `@State`: prop changes never rebuild the DOM outside the SVG
  content.
- **View state**: the component owns `view: PlotView | null` (raw data
  coordinates; `null` = full range) — it **persists across result changes**
  (per result tab); invalid views fall back to the full range (pure model).
- **Gestures**: `plot-gestures.ts` moved into this folder (stays
  DOM-attach-DOM, no Stencil). `attachPlotGestures(svg, host, config)` now
  returns a **handle** `{ detach(), isDragging(), rightClickCancel() }`
  instead of the plain detach function. `rightClickCancel()` is a **one-shot
  flag**: set when a right-button (`button: 2`) pointerdown **cancels a
  running drag**, consumed by the `contextmenu` handler — Task 57 interplay:
  right-click during a running drag = cancel, **no menu**; the menu opens only
  on a right-click without a running drag.
- **Context menu**: `contextmenu` on the svg → `preventDefault` (the browser
  menu is suppressed); skipped while `rightClickCancel()` is set; otherwise
  `openAt(clientX, clientY, contextItems)`. Selecting `zoom-fit` →
  `resetView()` (= full data range, the same as the double-click reset) +
  `close()`. The action stays inside the component (it owns the view).
- **Events**: `plot-legend-click` (`detail: { curve: string }`) — a click on a
  legend entry (`[data-legend-entry]`); `<ws-result-panel>` toggles the curve
  off. Net clicks stay with the result panel (not in this component).
- **Methods**: `@Method requestRender()`, `@Method resetView()` (view = null
  + render).
- **Styles**: `ws-plot.css` — the `.result-plot` cursor rules moved from
  `app-root.css` (idle `default`, `panning` → `grab`, `rect-drag` →
  `crosshair` — "Hover highlight + cursor rules") scoped to the shadow svg;
  `:host { display: block }`.
- The component holds no simulation data of its own (the consumer passes the
  filtered result) and no i18n. Used by `<ws-result-panel>` only.

### Result panel component (Task 56): `<ws-result-panel>`
Reusable Stencil result tab panel (`web/src/components/core/ws-result-panel/`,
`shadow: true`), extracted from `buildResultPanel()` — the panel **keeps the
imperative render contract** (no declarative restructure, task scope):

- **Host**: the consumer (`<app-root>`) renders `<ws-result-panel>` hosts
  inside the `[data-result-panels]` container; the host keeps the class
  `result-panel` + the attribute `data-result-panel` (value = job id; the
  spec queries it inside the app shadow — `data-job-id` lives on the
  taskbar row) and the `[hidden]` toggling stays
  with the app root. The `.result-panel` host CSS rule stays in
  `app-root.css`.
- **Props**: `job: SimJob` (id + result + directive kind), `symbols:
  Map<string, AsySymbol>` (data channel — symbol resolution for the
  snapshot, same type as the `<ws-canvas>` `symbols` prop),
  `renderConfig: RenderConfig` (data channel), and the resolved
  texts `plotHint`, `simOpPoint`, `warningsTitle`, `contextItems`
  (the component has no i18n — same contract as `<ws-taskbar>`).
  Language change: `applyLanguage()` re-syncs the resolved texts of the
  open panels (the content lives in the panel shadow — `data-i18n` does
  not reach it); the panel applies the new texts to the built content
  (report/warnings headings, `<ws-plot>` `emptyText` + forwarded
  `contextItems`) — no rebuild, the read-only views stay.
- **Content** (built imperatively into the shadow root, as before):
  - `.tran`: `<ws-plot>` on top + `[data-result-divider]` (`role="separator"`,
    cursor `row-resize`, pointer capture) + `.result-schematic-area` clip
    wrapper with the schematic svg (`renderSchematic(snapshot, …)` — the
    snapshot plan is pan/zoomable via the moved `result-pan-zoom.ts`). The
    divider drag moves **verbatim** from `app-root.tsx`: the clamps
    (plot ≥ 100 px, panel height − 240 px schematic minimum) and the
    plan-height-follows-divider rule (the schematic carries no inline
    styles — its CSS `flex: 1 1 0` makes its height follow the
    wrapper) — full rules in "Read-only result viewer" → "Draggable
    plot/schematic divider". Dragging sets the `height` prop of
    `<ws-plot>` (`@Watch` → plot re-render). The snapshot carries
    `[data-result-labels]` too — DATAFLAG labels with the
    **operating-point** values (t = 0 sample; `???` without a t=0
    dump; 2026-12-13 user request).
  - `.op`: schematic + `[data-result-labels]` (DATAFLAG labels, last time
    point) + `[data-result-hits]` + `[data-result-net-highlight]` + hover hint
    (`.sim-hint`) + `[data-sim-report]` (operating-point report) +
    `[data-sim-warnings]`; **no divider**.
  - `.tran` also carries the hit targets + the whole-net highlight layer
    (hover rules unchanged — "Hover highlight + cursor rules").
- **Interaction**: a net click on a `.tran` hit target **toggles** `v(<net>)`
  in the selection the panel owns → the panel recomputes the filtered result
  and sets it on the `<ws-plot>` `result` prop (`@Watch` → re-render); a
  `plot-legend-click` removes the curve the same way. Hovering a target fills
  `[data-result-net-highlight]` (whole net, thin lines + faint discs).
- **Context menu**: the panel hosts its own `<ws-context-menu>` for the
  schematic — `contextmenu` on the schematic svg → `preventDefault`, skipped
  while `rightClickCancel()` is set (right-click during a drag = cancel,
  Task 57 interplay), otherwise `openAt(…, contextItems)`; selecting
  `zoom-fit` → `resetView()` on the pan/zoom handle (initial view, k=1/
  tx=0/ty=0) + `close()`.
- **Gestures**: `result-pan-zoom.ts` moved into this folder (stays
  DOM-attach-DOM). `attachResultPanZoom(svg, viewport)` now returns a handle
  `{ detach(), isDragging(), rightClickCancel(), resetView() }` instead of the
  plain detach function; the gesture model itself is unchanged ("Read-only
  result viewer").
- **Styles**: `ws-result-panel.css` — the content rules moved from
  `app-root.css` unchanged (divider, `.result-schematic-area`, hit targets,
  `.sim-hint`, `.sim-report`, `.sim-warnings`, highlight layer).
- Used by `<app-root>` only.

### Context menu component (Task 56): `<ws-context-menu>`
Generic right-click context menu (`web/src/components/core/ws-context-menu/`,
`shadow: true`; user request 2026-12-13):

- **No hardcoded content**: the entries come with each open — `@Method
  openAt(x: number, y: number, items: ContextMenuItem[])` with
  `ContextMenuItem = { id: string; label: string }`. The component knows
  neither what was clicked nor which actions exist (the consumer decides; the
  first entry is „Zoom to fit view" — **new i18n key `ctxZoomFit`, de/en
  identical „Zoom to fit view"** (user wording, like `tabPlan` identical in
  both languages); the label is resolved by the consumer, the component has no
  text).
- **Imperative content** (no `@State`, ws-canvas pattern): `openAt()` builds
  the menu div (one `button[role=menuitem]` per entry) directly into the
  shadow root — **no re-render, no update-queue side effects** (a state-driven
  menu would be destroyed by consumer re-renders in the spec environment and
  risks the same in production diffing). `render()` returns an empty host.
- **Position**: fixed at the viewport coordinates `(x, y)`, **clamped to the
  viewport** — the size is measured right after the insertion (synchronous
  layout in the browser; no layout in jsdom/spec → no clamp).
- **Closing**: selecting an entry, an outside `pointerdown` on the
  document, Escape (`keydown` while open); `@Method close()` closes
  programmatically (removes the menu div + the document listeners). The
  outside check uses `ev.composedPath()[0]` (host + shadow root count as
  inside) — **never `ev.target`**: on a click on a menu item the real
  target is retargeted to the consumer host across the shadow boundary,
  which made the old `el.contains(ev.target)` check false and closed the
  menu on the item's pointerdown, before the `click` could select the
  entry (so no action ever ran with a real mouse). Same pattern as
  `<ws-toolbar>` `onDocClick` ("Toolbar component (Task 44)").
- **Event**: `context-select` (`detail: { id: string }`) on selection — the
  action lives with the consumer (e. g. `zoom-fit` → the plot/schematic resets
  its view).
- **Suppression**: the consumer suppresses the `contextmenu` default itself
  and decides **when** to open — `<ws-plot>` and `<ws-result-panel>` skip the
  menu when a right-button press just canceled a running drag (Task 57
  interplay: right-click during a drag = cancel, no menu).
- **Not part of the Escape chain** of `<app-root>`: while open the component
  consumes Escape itself; when closed it intercepts nothing.
- **Styles**: `ws-context-menu.css` (dark menu, hover states, consistent with
  the app theme). Used by `<ws-plot>` and `<ws-result-panel>`.

### Behavior of `<app-root>`
- **Menu bar (Task 22, Task 33, Task 44)** instead of a toolbar:
  `File · Edit · View · Simulation · Help`
  above the canvas (Simulation de „Simulation" / en „Simulate"). Since
  Task 44 the menu bar is the `<ws-toolbar>` component (see
  „Toolbar component (Task 44)"): the viewer builds the `menus` prop
  (`buildMenus()`, labels via `tr()`), receives `menu-action` and runs the
  known handlers 1:1; open/close (toggle, outside click, Escape) is internal
  to the component, Escape gated by the `escapeClose` prop that
  `syncEscapeTargets()` syncs. The dropzone (canvas as drop target) remains; the
  visible dropzone hint line has been removed (user request 2026-11-28).
  Menu titles and entries receive a **hover highlight** (user request);
  the texts are **pure white** (`#FFFFFF`) — the titles already, and since
  user request 2026-11-29 also the entries in the open panel
  (previously UA button color `black` on a dark background).
  Open by clicking a menu item; close by clicking outside
  **or** Escape — not modal, does not block the canvas.
  - **File**: „Open…" (hidden `<input accept=".asc">`, existing
    `onFileChange`/`loadFile` path), „Open Symbol…" (hidden
    `<input accept=".asy">`, existing `loadAsyFile` path), separator,
    „Bibliothek…" (opens the library window, Task 27),
    „Settings…" (opens the settings window).
  - **Edit**: placeholder (opens empty, no entries yet, Task 23+).
  - **View**: „Hinein zoomen", „Heraus zoomen", „1:1",
    „An Fenster anpassen" (replaces the old zoom buttons `+`/`−`/`1:1`/`Fit`).
  - **Simulation** (Task 33, renamed item Task 47): „Analyse starten" /
    en „Run analysis" (i18n key `menuRunAnalysis`, previously
    `menuSimulateOp` „`.op`-Analyse starten") — only **active** when a
    schematic is loaded
    (otherwise `disabled`; clicking without a schematic does nothing);
    since Task 52 it **submits a job** from the active editable tab:
    block extraction + `generateNetlist()` (see "Simulation (Task 33)"
    → "Netlist-Generator"; generator errors open the **error dialog**
    with the error list, **no job is created**) → `JobQueue.submit()`
    (FIFO, see "Asynchrone Simulations-Aufträge (Task 52)") → the task
    bar shows the running state; the result appears as a **read-only
    result tab** (opened via the task bar's result button). Task 47:
    the run executes whatever the schematic declares — `.tran`
    (transient) or `.op` (fallback).
  - **Help**: „Info" → small modal window (project info).
  - All menu texts (titles + entries) are i18n-cross-translatable (Task 31;
    Task 44: via the `menus` prop — `applyLanguage()` rebuilds it, because
    `data-i18n` does not reach into the toolbar's shadow root).
- **Language / i18n (Task 31)**: the entire UI supports **German** and
  **English**.
  - **Determination** (`resolveLanguage()` in `i18n.ts`): localStorage
    (`webspice.language`) takes priority, otherwise `navigator.language`
    (`en*` → English, otherwise German).
  - **Selection**: new settings section **„Sprache"** with `<select
    data-language-select>` (options `de`/`en`, labels „Deutsch"/"English")
    — the selection calls imperative `applyLanguage()`, which sets all UI texts
    (menu, status, splash, wizard, settings, library & info windows,
    no-file notice) to the new language and persists the value in
    localStorage (`setLanguage()`).
  - **No `@State`**: the language is a field initializer
    (`private language = resolveLanguage()`, set before the first render);
    switching is imperative (`applyLanguage()`), because a re-render would remove
    the imperatively rendered SVG.
  - **Plural**: English `1 symbol` / `n symbols`; German always plural
    `n Symbole` (helper function `pluralSymbol(lang, n)`); Task 32
    analogous for models: `pluralModel(lang, n)` — en `1 model`/
    `n models`, de always `n Modelle`.
  - **Date format**: `toLocaleDateString(localeOf(lang))` with
    `de-DE` or `en-US` (instead of hard-coded `de-DE`); affected: settings status
    (`importiert: …`) and import dates in the library list.
  - **Status line**: the central `renderStatus()` forms the status from the
    current state (schematic loaded → full parse status from
    stored `lastFile`, otherwise `libraryTail() + resolutionTail()`);
    on language change it is re-formed.
- **Dialog header / drag (Task 28, Task 43)**: header row, ✕ button and drag
  now live in `<ws-dialog>` (see "Dialog component (Task 43)"). The viewer only
  sets `open` (replaces `overlay.hidden`), passes `dialogTitle`/`closeLabel` via
  `applyLanguage()`, syncs `escapeClose` to the topmost chain dialog
  (`syncEscapeTargets()`, after every open/close), and handles `dialog-close`
  with the dialog's close handler. The **splash** (Task 25) remains **fixed and
  centered** — no header, no ✕, no drag.
- **Settings window (Task 22, Task 27, Task 28, Task 29)**: modal dialog
  (`<ws-dialog class="settings-overlay">`, Task 43)
  with one section **„Bibliothek"** — status line
  (`Bibliothek: <source> · <n> Symbole` including the import date or
  `keine Symbol-Bibliothek` + import date, if available; Task 32:
  with imported models additionally ` · <m> Modelle`), note line
  `.settings-note` (Task 27, Task 32): „Der Import ergänzt die
  Bibliothek; Symbole und Modelle mit gleichem Namen werden
  überschrieben" (same wording as wizard step 1), actions (Task 29: **exclusively**)
  „Datei importieren…" (clicks the hidden `<input>` with
  `accept=".zip,.json"`, `data-import-file-input`; `onImportFileChange`
  routes by file extension: `.zip` → `importFromZip`, `.json` →
  `importFromArchive` (merge, `archiveSuccess` line), other extensions
  → ignored (no import, no error)), „Verzeichnis…" (only if
  `canPickDirectory`; Task 36: picks the directory and opens the
  import wizard on step 2 with the source — import +
  progress bar run in the wizard, see "Start Experience (Task 25)")
  and „Export…" (Task 36: opens the **export window** with
  categories, see "User Symbol Library (Web)" → export;
  **disabled** for an empty library, Task 27, renamed in Task 29);
  „Bibliothek
  entfernen" (the only full reset) is **separated** in its own row
  `.settings-actions-remove` (separator + spacing, Task 29). Alongside it, a
  second section **„Sprache"** (Task 31): `<select data-language-select>`
  with the options `de`/`en` (labels „Deutsch"/"English") — the selection calls
  imperative `applyLanguage()` (all UI texts + localStorage, see
  "Language / i18n (Task 31)"). Close via
  ✕ (header, Task 28), button, **or** Escape; **backdrop click does not close**
  (Task-20 decision).
- **Library window (Task 27, `<ws-dialog class="library-overlay">` /
  `[data-library]`, Task 43)**: modal window with the same conventions as the
  settings window (Task 22): close via Escape,
   ✕ (header, Task 28) + „Schließen" button; **backdrop click does not close** (Task-20
   decision); A11y `role="dialog"` pattern as for settings; theme per
   "Theme (Task 26)". Content (top to bottom): title „Bibliothek" +
   status line (wording like the status bar; `<n>` =
   library size), search field `[data-library-search]`
   (case-insensitive substring match on the symbol name,
   live filtering on `input`), list `[data-library-list]` — one row
   `[data-library-row]` per symbol (data via `data-*`: `name`,
   `source`, `imported`), sorted by name ascending; row content
   = **name**, source label, import date (via `localeOf(lang)`, `de-DE`/`en-US`, same format as
   in settings); empty library → placeholder row „keine Symbole".
   Row click → preview `[data-library-preview]`: SVG of the
   selected symbol (new **pure** function `renderSymbolPreview()`
   in `render.ts`: geometry like the symbol rendering
   (`line`/`rectangle`/`circle`/`arc` + `TEXT`), **without rotation**,
   viewBox = bounding box of the geometry ± 10 px, without geometry 100×100).
   The list shows the current IDB state (it is read when opening —
   the same source the viewer loads at app start). Open via
   File → „Bibliothek…" and via the settings button „Bibliothek
   ansehen…"; in the second case it sits **above** the open
   settings window (`z-index` above `z-30`, like settings above the
   splash); settings remains open underneath; Escape chain (Task 33
   adds the simulation dialog as the topmost window — since Task 52
   the **error dialog** takes that position;
   Task 36 adds the export window above settings; Task 48 drops the
   plot window from the chain — the plot pane is no dialog):
   Fehler → Export → Bibliothek → Settings → Info → menus.
- **Tab bar (Task 52, `[data-tab-bar]`, Task 56: `<ws-tab-bar>`)**: below the
  menu bar (between toolbar and canvas in the `.viewer` flex column): **one
  editable main tab** (the current plan — file name, fallback i18n `tabPlan`,
  de/en „Plan"; the label updates immediately after a successful load —
  2026-12-13 bugfix) + **N read-only result tabs** (i18n `tabResult`: „Ergebnis
  {n}" / „Result {n}", n = job ordinal, + ✕). Since Task 56 the bar is the
  `<ws-tab-bar>` component (declarative — props `mainLabel`/`tabs`/`activeTab`/
  `closeLabel`, events `tab-activate`/`tab-close`; the app root syncs the
  props, the host keeps `data-tab-bar`; section "Tab bar component
  (Task 56)"). Tab switching is
  imperative (the app root does not re-render): the main tab shows
  `<ws-canvas>` (state unchanged), a result tab shows its panel
  (static snapshot SVG + result content, read-only). Closing a result
  tab (✕) switches back to the main tab; the job's result **stays in
  the task list** (list = source, tab = view). The result button of a
  finished/failed job **focuses an already open result tab** instead of
  creating a duplicate. Details: "Asynchrone Simulations-Aufträge
  (Task 52)" → "Tab model".
- **Task bar (Task 52, `<ws-taskbar>`)**: fixed at the **bottom
  right** — running/finished state (status text + timer/duration slot),
  progress bar (indeterminate → determinate on the first `.tran`
  progress sample — Task 50 mechanics) and the **drop-up job list**
  (icon toggle; newest first, result button per finished/failed row).
  Details: "Asynchrone Simulations-Aufträge (Task 52)" → "Task bar".
- **Error dialog (Task 52, `[data-sim-error-dialog]`, `<ws-dialog>`)**:
  **run errors** (a job finished `error`, opened via its result button
  in the task bar list/bar): the single fail-fast `simulation: …`
  string; **generator errors** at submit (block extraction or
  `generateNetlist` fails — **no job is created**): the multi-error
  list under the „Netlist-Fehler (N)" / "Netlist errors (N)" heading
  (`simNetlistErrors`, counter `count`), one `li[data-sim-error-line]`
  per error (AST order, `textContent`) — reused from the old
  simulation dialog. The error dialog is the **topmost** window of the
  Escape chain (Fehler → Export → Bibliothek → Settings → Info →
  menus). **Replaces the simulation dialog (Task 33, gone since
  Task 52)** — with it: the running state (busy text + live timer +
  indeterminate bar, now in the task bar), the duration line, the „OK"
  footer button, the report box (now in the result tab), the „Copy
  result" button (out of scope) and the `max-height: min(75vh, 100%)`
  card. No uncaught exception, no separate error panel.
- **Plot in the result tab (Task 52; replaces the plot pane of
  Task 48)**: the plot pane (`[data-plot-pane]`, split pane between
  toolbar and canvas) is **gone** — the `.tran` plot lives in the
  **read-only result tab**: plot section on top + schematic with hit
  layer below (the tab is read-only — no pan/zoom, clicks only change
  the display). The app root decides via `hasTranDirective(netlist)`
  (directive-based, not result-based; user decision) which content the
  tab shows. **Not a dialog**, not part of the Escape chain. Since Task
  56 the panel is the `<ws-result-panel>` component and the plot host
  is the `<ws-plot>` component (sections "Result panel component
  (Task 56)" / "Plot component (Task 56)"). **Right-click** (without a
  running drag) opens the context menu — single entry „Zoom to fit
  view" (i18n `ctxZoomFit`) resets the plot (full data range, like the
  double-click reset) or the schematic (initial view); a right-click
  **during a running drag stays a cancel** (no menu — Task 57
  interplay, section "Context menu component (Task 56)").
  - **Only clicked nets are plotted** (unchanged from Task 48): a click
    on a wire or FLAG in the tab's schematic (hit layer `<g
    data-sim-hits>` — the targets carry `data-net`) **toggles** that
    net: the waveform `v(<net>)` is added to the plot, a re-click on
    the same net removes the curve again.
    **Legend entries are clickable** (2026-12-12, user request): a
    click on a legend entry (color swatch or name — `<g
    data-legend-entry data-curve="v(<net>)">`) removes that curve —
    the same toggle as a re-click on the net; the tab stays open (an
    empty selection shows the click hint again). Clicks elsewhere in
    the plot SVG do nothing. The pointer cursor is an interaction
    affordance, not a render-config value.
  - The tab opens **empty** (plot section shows the hint text, i18n
    `plotHint`, de „Netz in der Skematik anklicken" / en „Click a net
    in the schematic").
  - **Hover highlight + cursor** (Task 55 + same-day follow-up):
    hovering any target of a net highlights **the whole net** (thin
    bright overlay layer — see "Read-only result viewer" → "Hover
    highlight + cursor rules") and shows the `copy` cursor; the
    schematic itself uses `default`.
  - **Draggable divider** (Task 55) between the plot and the
    schematic resizes the plot section vertically (plot re-render with
    the new height); the plan height **follows the divider** (the
    schematic keeps its CSS flex sizing — no inline styles;
    superseding the earlier freeze/no-rescale rule, mechanism in
    "Read-only result viewer" → "Draggable plot/schematic divider").
  - **Plot zoom/pan/units** (2026-12-13, user request: "the user should
    have every possibility to zoom into the graph"; gesture-model
    follow-up the same day — plot and result schematic share **one
    gesture model**):
    - **Gesture model** (unified for plot + result schematic; the main
      editable plan joined with the 2026-12-13 follow-up —
      "Canvas component (Task 45)" → Viewport): **left-click +
      drag pans**, **middle-click + drag zooms into a rectangle**,
      **mouse wheel / two-finger pinch zooms**, right-click cancels a
      running drag, double-click resets (plot). **Space-pan is removed
      from everywhere** (no key listeners, no `space-pan` class, no
      click suppression).
    - **Pan** (left-click + drag): moves the visible section 1:1 with
      the pointer (both axes — the **content follows the pointer**:
      dragging right lowers `xMin`, dragging **down raises**
      `yMin`/`yMax`, screen y being inverted against the data y).
      Panning is **unbounded** (double-click resets). The gesture arms
      after a 4 px move (a plain click stays a click on the legend
      entry); the `panning` class (`grab` cursor) lands on the first
      ≥ 1 px move.
    - **Rect-select zoom** (**middle-click + drag**, 2026-12-13
      gesture-model follow-up — it replaces the left-button rect and
      the middle-button pan; **new raw-rect rule**, 2026-12-13 user
      follow-up): middle-click + drag spans a rectangle (overlay
      `[data-plot-selection]`, dashed; `preventDefault` on pointerdown
      suppresses the browser auto-scroll; a drag starting on a legend
      entry still counts — the middle button is not a legend action).
      The rectangle rule (2026-12-13 follow-up, replaces the former
      "viewport aspect + never shrunk" rule):
      - the overlay always shows the **raw rect from the press corner
        to the pointer** (no aspect lock, no dimension clamping — all
        four drag directions),
      - a **degenerate drag** (one dimension 0, e. g. a purely
        horizontal drag) draws no overlay → the release zooms
        **nothing** (like a click),
      - on release the rect's **center goes to the view center**: the
        plot takes the rect's data range as the new view (the rect
        fills the plot — literal "cover", automatically centered;
        the uniform-k views of schematic/main plan contain-fit +
        center instead, see their sections), **safety-clamped to the
        full data range** (the press point may lie in an axis margin →
        extrapolated coordinates outside the data).
      The gesture arms after a 4 px move; the `rect-drag` class
      (`crosshair` cursor) runs from the first ≥ 1 px move until
      release/cancel.
    - **Right-click cancels** (2026-12-13 follow-up): a right-button
      press (`button: 2`) **during a running drag cancels it** — the
      selection overlay is removed and the release zooms nothing (a
      running pan drag ends without further view updates).
    - **Mouse-wheel zoom** (2026-12-13 follow-up; **uniform factor**,
      2026-12-13 user follow-up): scrolling over the plot zooms
      **centered on the cursor** with **one uniform factor for both
      axes** — the aspect ratio of the zoom factor never changes via
      the wheel (up = zoom in, down = zoom out, continuous factor per
      normalized delta — pixel/line/page modes, per-event delta
      capped). The listener is `passive: false` + `preventDefault`
      (the page must not scroll); the wheel is ignored while a drag is
      running. A degenerate result (span at or below a relative
      epsilon, `MIN_VIEW_RELATIVE_SPAN`) is refused, so the view never
      collapses.
      - **Zoom-out unbounded, plot region** (2026-12-13 follow-up —
        replaces the x-side room limit): zoom-in and zoom-out apply
        the uniform factor **as-is** — the view may pass the full
        data range on both x sides (the background grid stops at the
        data boundary and marks where the plot ends; see "Content"
        below). The former `limitZoomOut` (`f_max` formula, no-op at
        the wall) is removed. **y is never clamped in the plot
        region** — vertical zooming may pass the curve's max ranges
        (explicit user request).
      - **Axis-region zoom** (2026-12-13 follow-up): the cursor over
        the **y-axis strip** (left margin — where the y tick labels
        are, `x < margins.left`) scales **only y** (x untouched); over
        the **x-axis strip** (bottom margin — where the x tick labels
        are, `y > height − margins.bottom`) **only x**; anywhere else
        (plot rect, top/right margins) both axes. The bottom-left
        corner belongs to the y-axis strip (checked first). The anchor
        is the cursor data point (extrapolated outside the plot rect),
        so the zoomed axis keeps the cursor fixed.
      - **Per-region zoom-out limits**: the y-axis-strip wheel zooms
        y **freely** — out beyond the data range included (explicit
        user exception, 2026-12-13); the x-axis-strip wheel stays
        **clamped to the full time width** (the original rule); the
        plot-region wheel zooms **unbounded** on both axes (uniform
        factor; the grid clip marks the data boundary).
    - **Two-finger pinch** (2026-12-13 gesture-model follow-up, new
      in the plot; **uniform model**, 2026-12-13 user follow-up): the
      **same two-pointer model as `result-pan-zoom.ts`** — the pointer
      map tracks all active pointers, the second pointer starts the
      pinch (both captured immediately), the distance ratio
      (`zoomFactor = 1/r`) scales **both axes with the same factor**
      (fingers apart = zoom in) anchored at the pinch midpoint, and
      the midpoint shift pans 1:1. Implemented **locally in
      `plot-gestures.ts`** (the plot zooms a data-coordinate view, not
      an SVG `k/tx/ty` transform — the `viewport.ts` pure functions do
      not apply; the math is duplicated, not shared). The pinch zoom
      follows the **same unbounded uniform rule** as the plot-region
      wheel (the factor applies as-is on both axes, anchor = the
      previous-midpoint data point; no edge-clamp slide).
      A third pointer is ignored; lifting one finger ends the pinch
      (the remaining one becomes a pan).
    - **Double-click** resets to the full data range.
    - **0 V line** (2026-12-13 user request): a **horizontal, dashed**
      line at `y = 0` across the **full plot width**, drawn in the
      **background** (after the grid lines, below axes/curves/labels —
      element `[data-plot-zero-line]`). It is drawn **whenever 0 lies
      in the visible y range** (`yMin ≤ 0 ≤ yMax`) — independent of
      tick snapping and of the edge case `yMax === 0` (the line then
      sits exactly on the plot top edge and stays visible). Colors:
      `plotGridColor`; dash pattern: render-config key
      `plotZeroLineDash` (default `"6 4"`).
    - **Axes follow the visible range**: ticks are recomputed over the
      visible range on every render — the labels move with the
      section, and higher zoom levels add new ticks in the gaps;
      curve parts outside the visible range are clipped (polyline
      clipping in data coordinates). **Clipped curves never connect
      across gaps** (2026-12-13 bugfix: the visible pieces used to be
      concatenated into one polyline, so a straight line was drawn
      through the clipped region whenever both sides of a gap were
      visible): the visible parts form **separate chunks** — each
      chunk is one contiguous polyline drawn as its own `<polyline>`,
      so the curve simply stops at the plot boundary.
    - **Axis units + time rebase**: the time stamps are **rebased to 0**
      at the first `times` entry (a run from 4.995 s to 5 s reads
      0.0 ms … 5.0 ms) and scaled to the unit matching the **visible**
      time span (`pickTimeUnit`: `s`/`ms`/`µs`/`ns`/`ps`, powers of
      1000). The unit stands after **every tick number** (2026-12-13
      follow-up — the standalone axis labels are gone): x tick texts
      read e. g. `1.5 ms`, y tick texts e. g. `4.8 V`; there is **no**
      separate `[data-plot-units]` label anymore. The y unit is `V`
      when all curves are voltage (`v(...)`), `A` when all are current
      (`i(...)`), and none (plain numbers) when mixed; the x unit
      follows the visible span (changes with zoom level). The model
      tick labels (`PlotTick.label`, `formatOpNumber`) stay plain
      numbers — the unit is appended at render time.
      - **y-unit scaling** (2026-12-13 follow-up): the y unit gets a
        **magnitude prefix** like the x unit — `pickValueUnit(base,
        magnitude)` walks the powers-of-1000 ladder (`V`/`mV`/`µV`/
        `nV`/`pV`, `A`/`mA`/`µA`/`nA`/`pA`; magnitude = the largest
        absolute value of the **visible** y range, same 1e-9 tolerance
        as `pickTimeUnit`; non-finite/≤ 0 → no scaling). The model
        carries `yUnitScale` (1/1e3/1e6/1e9/1e12, same semantics as
        `TimeUnit.scale`) and the **prefixed**
        `yUnitLabel` (`mV`, `mA`, …); y tick **positions stay raw**
        (waveform units), only the tick **numbers** are scaled at
        render time (`formatOpNumber(tick.value × yUnitScale)`) —
        a ±5 mV band reads `−5 mV … 5 mV` instead of `0.005 V …
        0.005 V`. Mixed curves keep the unscaled plain numbers (no
        unit, scale 1). `niceTicks` snaps a tick within the step's
        float noise of zero to exactly `0` (the accumulated
        `v += step` would otherwise render it as exponential noise,
        e. g. `-2.77556e-014 mV`).
    - The view state (raw data coordinates: seconds + waveform units)
      is kept **per result tab**; `null` = full range. Invalid views
      (non-finite, empty span) fall back to the full range. Since Task 56
      the view state lives in the `<ws-plot>` component (one instance per
      `.tran` panel) and the gesture wiring in
      `web/src/components/core/ws-plot/plot-gestures.ts` (attach returns
      the handle `{detach, isDragging, rightClickCancel}`; mirrors
      `ws-result-panel/result-pan-zoom.ts`); the selection-rectangle colors
      live there too (interaction affordance, like the plan grid in
      `result-pan-zoom.ts` — not render-config values).
  - Content: one SVG waveform plot built by the **pure** module
    `web/src/sim/plot.ts` (it receives only the **filtered** result —
    the selected waveforms, same `times`):
    - x-axis = time (rebased to 0 + unit-scaled, see above),
      y-axis = waveform values; **shared** y scale over all curves
      (min/max across all curves, with headroom).
    - **Nice ticks** (1/2/5×10ⁿ step selection) for both axes,
      computed over the **visible** range (zoom); x-axis targets ~12
      ticks regardless of plot width (LTspice-like); the tick step
      adapts to the time range, so short ranges get fine-grained ticks;
      degenerate ranges handled without NaN/Infinity: a **y** range at
      or below `1e-9 × max(|min|, |max|, 1)` — covers `min == max`
      **and** float-noise ranges (solver noise around a constant value,
      e. g. 1e-15 around 5 V, which would otherwise stretch across the
      whole plot with every tick label rounding to the same number) →
      centered ±0.5 range; `x min == max` → centered unit range; no
      waveforms or `times.length <= 1` → placeholder text instead of a
      plot (the tab passes the click hint as `emptyText`).
    - One `<polyline>` per **visible chunk** of a waveform (a curve
      clipped by the view yields one `<polyline>` per chunk, all
      carrying `data-curve`; unclipped curves have exactly one
      chunk), color from the `plotColors` palette (cycled over the
      **selected** curves); legend row per waveform (color swatch +
      name).
    - Grid lines, axes, tick labels (number + unit suffix), legend
      text: colors/font size from `render-config.json`
      (`plotGridColor`, `plotAxisColor`, `plotTextColor`,
      `plotFontSize`; see "Render configuration") — no render values
      hardcoded in `plot.ts`.
    - **Grid clip** (2026-12-13 follow-up): `[data-plot-grid]` is
      clipped to the **x-projection of `PlotModel.fullRange`** via a
      `<clipPath>` rect (unique id per plot, module counter like the
      plan-grid pattern id in `result-pan-zoom.ts`); whenever the view
      passes the data range (zoom-out or pan) the background grid stops
      at the data boundary — the visible mark that the plot ends there.
      The clip applies always (harmless when the view stays inside the
      data); x tick labels outside the range remain.
  - `.op` result tabs show **no plot section** (the operating point
    report + DATAFLAG labels + hover hints); each result tab owns its
    selection (no shared state between tabs).
- Schematic labels/hover hints: live in the **read-only result tabs**
  since Task 52 (the main plan carries no sim layers anymore) — details
  see "Result Display on the Schematic". (The separate
  progress spinner `[data-sim-busy]` has been dropped since 2026-12-07 —
  run display is part of the task bar since Task 52.)
- Loading a `.asc` via „Open…" (File menu) + dropzone; loading:
  `file.arrayBuffer()` → `Uint8Array` → WASM `parse()` → `JSON.parse`
- `.asy` symbol resolution (sections "Symbol Rendering (.asy)" and
  "User Symbol Library (Web)"): at start the
  user symbol library is loaded from IndexedDB into the `symbols` map
  (empty DB → placeholder boxes, no error state); an `.asy` loaded via
  file picker/drop replaces the entry with the same
  name (highest priority, this session only)
- `.json` drop (Task 27): library archive import (merge, see
  "User Symbol Library (Web)" → "Export (JSON library archive)");
  only the **first** dropped file; invalid archive → error panel,
  library unchanged
- Status line: file name, bytes, parse duration (ms),
  counts wires/flags/bustaps/symbols/texts/graphics, plus
  symbol resolution: `<resolved>/<total>`, and at the end the
  library label (`Bibliothek: <source> · <n> Symbole`; Task 32:
  with imported models ` · <m> Modelle` additionally, or
  `keine Symbol-Bibliothek` if none imported; `<n>` =
  library size, i.e. **all** stored symbols —
  union of all imports, Task 27) — as a
  **status bar at the very bottom** of the viewer area (directly after
  the canvas in the DOM, like in desktop applications; user request 2026-11-28,
  previously it sat directly below the menu bar). Layout (Task 53
  follow-up, user request 2026-12-12): a flex row — the **task bar on
  the left** (`.status` > `<ws-taskbar>`, never shrinks), the parse
  data **on the right** (`.status-data`, `margin-left: auto`, wraps);
  the task bar's drop-up list is an overlay above the bar (the status
  bar height stays constant). **Selection display** (2026-12-13 user
  request): a center span (`.status-selection`, `flex: 1`, centered)
  between task bar and parse data shows the object selection from
  `<ws-canvas>` (`canvas-selection` event) — one element:
  „Ausgewählt: R27"/„Selected: R27" (i18n `selectionOne`), several:
  „Ausgewählt: n Objekte"/„Selected: n items" (`selectionMany`);
  empty (no selection) = no text.
- Library management (Task 15, since Task 22 in the settings window,
  see above): „Datei importieren…" (`.zip`/`.json`, Task 29),
  „Verzeichnis…" (only if `showDirectoryPicker` exists) and
  „Export…" (Task 27, JSON archive, renamed in Task 29) as well as
  „Bibliothek entfernen" (the only full reset, separate row
  `.settings-actions-remove`, Task 29); **all** imports merge
  (upsert, Task 27; Task 32: also models);
  status after import: `Bibliothek: <source> · <n> Symbole`
  (`<n>` = library size; Task 32: ` · <m> Modelle` additionally);
  app start: empty DB →
  `keine Symbol-Bibliothek`, otherwise the library label; details
  see section "User Symbol Library (Web)"
- Error panel: red block with `String(e)` (the thrown string contains
  `line N: …`, see the error contract in "WASM / Web-Export");
  the last successful rendering remains visible
- `viewBox` = bounding box of all elements ± 10 px; without elements =
  SHEET size; without SHEET = 100×100; plus FLAG `0` (ground symbol) +18
  line units below (Task 10, see "Geometry")
- Pan/zoom: **free drag pan** with mouse/stylus/touch (primary button;
  Space key **not** required — the Space gating from Task 17 was removed,
  Task 19): drag with button 0 starts a pan (cursor `grab`),
  pointer-up ends it; dragging moves the view **1:1 with the mouse**,
  regardless of the zoom factor and everywhere on the canvas (including the
  dark margins, theme Task 26); non-primary buttons (1/2) do not pan
  (Task 17/19).
  Wheel around the cursor; zoom actions in the **View menu** („Hinein zoomen"/
  „Heraus zoomen"/„1:1"/„An Fenster anpassen", Task 22 — replaces the
   old toolbar buttons `+`/`−`/`1:1`/`Fit`);
  implemented as `transform: translate(…) scale(k)` on
  `<g class="viewport">` (k clamped to 0.1 … 50). The viewport
  math (pan delta, zoom target, fit/center) lives in the pure
  `viewport.ts` function (see "Structure"); wheel zoom keeps the
  cursor point fixed (invariant `(r−t)/k` across zoom steps, Task 17).
  Since Task 45 the SVG host, the pointer/wheel handlers and the viewport
  state live in the `<ws-canvas>` component (see „Canvas component
  (Task 45)"): the viewer passes the AST via the `ast` prop and delegates
  the View-menu actions (`zoomIn`/`zoomOut`/`resetView`/`fitView`) to the
  canvas's public methods; the `canvas-zoom`/`canvas-pan-end` events are
  the outward hooks (unused in v1 — no zoom display in the status bar).
- **Pinch zoom (touch, Task 21)**: two fingers on the canvas —
  `k` from the **distance ratio** of the two active pointers between
  gesture steps, anchor point = **midpoint** of both fingers;
  a simultaneous movement of the midpoint **pans** the
  view along with it (both components in one gesture, like on
  standard touch surfaces). One finger = free pan (unchanged from Tasks
  17/19); three or more pointers are ignored (no abort/no NaN —
  the first two remain the gesture). `pointerup`/`pointercancel`
  ends the pinch; if exactly one finger remains, it keeps panning
  seamlessly (new starting point, no jumps). `k` is clamped to
  0.1 … 50 as everywhere (`clampK`); the anchor applies to the *actually
  clamped* ratio value (no anchor drift at the clamp boundary).
  The pure function `pinchStep(t, k0, prevMid, mid, k1)` in
  `viewport.ts` (see "Structure") provides the new translation
  `t' = mid − (k1/k0)·(prevMid − t)` (invariant: the content point
  under the old midpoint stays under the new one). The pointer
  state map `pointerId → {x,y}` is shared by the pan and pinch paths;
  `setPointerCapture` per finger. During the gesture `svg.panning`
  (cursor `grabbing`) — no new cursor states.

### Start Experience (Task 25): Splash + Setup Wizard + No-File Notice
- **Trigger (new, supersedes Task 23):** The splash appears **always** at
  app start (regardless of whether IndexedDB contains a library).
  The **wizard** opens additionally, and exactly then, when
  `libraryMeta === null` (no library imported) — it sits **above**
  the splash; Task 36: the wizard is also **available on demand** via
  Settings → „Verzeichnis…" (step 2, source
  preselected, see "Close / Reopen" below) and then sits
  **above** the settings window — `z-index:40` (splash `z-10`,
  settings `z-30`, wizard `z-40`).
  The Task-22 settings window is **not** used for the setup path
  (it remains reachable via File → „Settings…"; the splash covers
  the menu bar, so settings is not reachable in the start state).
- **Splash card** (≈ 5:4, width `min(720px,100%)` — 720 px on a wide
  viewport, 100 % in narrow views, Task 26), centered over the
  **entire** `.viewer` (including menu bar + status line),
   **fixed** (Task 28: no header, no ✕, no drag —
   see "Dialog component (Task 43)"),
   **dark theme** (Task 26, see "Theme" below):
  - **Upper image strip** ("hero", `aspect-ratio: 2/1` ≈ the upper
    60–70%): `splash/splash.png` (1600×800 px, 2:1), `object-fit:cover`,
    resolved relative to the document base within the shadow DOM
    (`deploy.spec.ts` scans only `index.html` — no guard change). Style:
    dark (near-black), copper/amber circuit motifs,
    **no text**;
    `onerror` fallback: on failure the strip is hidden
    (the card remains readable with the CSS surface layout).
  - **Lower CSS surface** (≈ 40%): app name „webspice", claim
    („LTspice-Schematics im Browser — .asc öffnen, .asy-Symbole
    importieren").
  - **Footer line** (Task 54 follow-up, user request: one line —
    „Später" left, „Schematic öffnen" right; the former `.splash-actions`
    block with the two buttons is gone):
    - **„Später"** (subtle link, left) — ends the entire
      start experience (splash **and** wizard) — session-only, **no**
      IDB flag: the viewer continues in the empty-library state
      (status `keine Symbol-Bibliothek`); `ast === null` → the
      no-file notice becomes visible. At the next app start the splash
      appears again. No backdrop click, no Escape dismissal; the
      wizard also does **not** participate in the Escape chain.
    - **„Schematic öffnen"** (primary, right) — path-identical to
      File→„Open…" (hidden `.asc` `<input>` + `onFileChange`/`loadFile`);
      **visible only when a library is loaded** (`libraryMeta !== null`,
      `syncSplashOpen()`). With no library **neither** „Schematic öffnen"
      **nor** a setup button appears (Task 54: the „Bibliothek einrichten"
      button is gone entirely — the wizard opens automatically above the
      splash anyway; reopening it after „Später" is only possible via
      Settings → „Verzeichnis…").
  - **Version line** (Task 54 follow-up): a small language-neutral line
    under the claim text — `v<version> · Build <YYYY-MM-DD HH:mm>` —
    from `web/src/build-info.ts` (generated by `web/build-info.cjs` at
    build time: version = `package.json` version, build time = local
    build moment; committed so the tests compile without a build).
- **Setup wizard** (3 steps, imperative refs / no `@State`,
  `data-wizard`); card in **3:2** format (aspect ratio; width
  `min(480px, 100%)`, `min-height: 320px`, footer at the card bottom;
  buttons **flat** — 1 px normal border, `border-radius: 6px`,
  no UA-3D look; user request 2026-11-29; Task 28:
   header row with ✕ button at top right — closes
   via `closeWizard()` like „Später"/„Fertig" — and drag via the
   header row (both in `<ws-dialog>`, Task 43, see "Dialog component"):
  - **Step 1 — welcome/explanation:** short description (which
    files: `.asy` catalog; directory or zip file; the import
    **adds to** the existing library (merge) — symbols and
    models with the same name are overwritten, Task 27/32).
    Footer: „Später" as a **subtle link**
    (no button, like the splash footer line „Später") **left**, primary
    CTA „Weiter" **right-aligned** (`.wizard-footer { justify-content:
    space-between; }`, Task 54 follow-up; single-button footers stay
    left).
  - **Step 2 — choose source:** „Verzeichnis wählen…" (only if
    `canPickDirectory`, `showDirectoryPicker()`; `AbortError` → silent,
    wizard stays on step 2) **or** „Zip-Datei wählen…" (its own
    hidden zip `<input>` in the wizard, separate from the settings zip input;
    `importFromZip(file)`). Selection → `wizardSource`
    (`{kind:'dir',handle}`; the zip path does **not** set `wizardSource`
    — it cleans up a previously chosen directory source again, so that
    the zip import shows the throbber instead of the
    progress bar) **as well as** the display-only label
    `wizardSourceLabel` (`dir.name` or zip `file.name`). Shown as the line „Quelle: `<name>`"
    (`data-wizard-source`): **below the selection buttons** (before the choice:
    placeholder „Noch keine Quelle gewählt") and as the **first line**
    of step 3 (covers the zip fast path) — Task 26: the
    source selection is visible. „Import starten"
    becomes **active** only when `wizardSource !== null`. Footer
    `[Zurück | Import starten]` — „Zurück" as a **secondary**
    button (dark surface + border, no UA white surface) **left**,
    „Import starten" **right-aligned** (Task 54 footer rule).
  - **Step 3 — progress + result (Task 26, Task 36:
    progress bar):** „Import läuft…"
    + visible progress: **directory import** → bar
    `[data-wizard-progress]` with `done/total` + percentage (fill
    `width: %`; `total` = number of found `.asy` files;
    callback `onProgress` from `importFromDirectory()`); **zip import**
    → throbber `.wizard-throbber` (`data-wizard-throbber`, three
    pulsing dots, `.is-active`). Both exactly as long as
    `wizardStep === 3` **and** there is still no result
    (`wizardResult === null`); the first line is at the same time the
    source line „Quelle: `<source>`" (also covers the zip fast
    path).
    **Success**: „Erfolgreich: `<n>` Symbole aus `<source>`"
    (Task 32: with imported models ` · <m> Modelle` additionally)
    + footer `data-wizard-foot-ok` with primary „Fertig" button
    (`data-wizard-cta`) — `onWizardDone` closes **only the wizard**
    (`closeWizard()`); the splash stays open; **no auto-close**
    (the Task-25 `setTimeout` of 1.2 s has been removed). Status line
    `Bibliothek: <source> · <n> Symbole` (Task 32: ` · <m> Modelle`
    additionally), IDB populated,
    the splash footer's „Schematic öffnen" becomes visible
    (`syncSplashOpen`, `libraryMeta !== null`).
    **Error**: red line `String(err)` in step 3, footer
    `[Zurück | Später]` (Zurück → step 2, secondary button,
    left; „Später" as a **subtle link** like in the splash, right —
    Task 54 footer rule;
    Später = end start experience; without `data-wizard-cta` —
    stays clickable during a running import, but is
    hidden in that state); plus the **main** error
    panel — always set, regardless of which path.
- **Error model (new):** `setError` (main error panel) is **always**
  set; on the wizard path the step-3 line appears additionally.
  The Task-23 `[data-splash-error]` line (splash footer line) has been
  **removed** — in the new flow the combination
  „splash visible + settings open" is not reachable.
- **No-file notice (new):** if the start experience was ended without a loaded
  schematic (or no schematic is loaded) and
  `ast === null`, the canvas shows a centered notice
  „keine Datei geladen" (`pointer-events:none`) — large (≈64 px,
  `#ECE5DA`) and very faint (`opacity: 0.1`);
  user request 2026-11-29, previously 14 px / `#A29888` at full opacity. A successful `.asc` load
  hides it; loading a single `.asy` does **not** (semantically: no
  *schematic* loaded).
- **Close / Reopen (Task 26):** „Fertig" (wizard step 3)
  closes **only the wizard**; the splash stays open (applies
   identically to the header ✕, Task 28). The
  **settings** import path (file: zip/JSON) continues to close
  **all** overlays on success (splash + settings). Task 36: if the
  wizard was opened from Settings → „Verzeichnis…", completing it
  („Fertig"/„Später"/✕) closes **only the wizard** — the
  settings remain **open** (the status line is updated after the import);
  „Später" here does **not** end the start experience
  (internal flag `wizardFromSettings`); the first-run flow remains
  unchanged. No automatic reopening after
  „Bibliothek entfernen" — the splash is not reopened;
  „Bibliothek einrichten" is however visible/active again (i.e.
  `libraryMeta === null` → button rendered), since app start remains
  the only trigger.
- A11y: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` on the
  app name (splash); wizard accordingly (own A11y ref, title);
  when shown, the primary CTA (splash or „Weiter" in the wizard)
  receives focus.
- Implementation: static overlays `.splash-overlay` (`[data-splash]`,
  `[hidden]`, `z-index:10`) and `.wizard-overlay` (`[data-wizard]`,
  `[hidden]`, `z-index:40` (Task 36; previously 20 — the wizard also sits
  above the settings window `z-30`)), both above `.viewer` (`.viewer`
  `position:relative`); toggled imperatively via refs from `componentDidLoad`
  (no `@State` — a re-render would overwrite imperatively
  rendered content). `web/splash/splash.png` is
  copied to `www/splash/` via the Stencil copy rule (new `copy` entry
  in `stencil.config.ts`; `www/` then contains `splash/` alongside
  `wasm/`/`build/`/`index.html`).

### Theme (Task 26): dark copper/amber theme
- **Scope (user request „Alles komplett dunkel"):** the entire
  `<app-root>` frontend — menu bar, hover, status line,
  canvas (dark margins), no-file notice, error panel, splash
  overlay/card, wizard, settings, info window; plus the
  document page (`web/index.html` body styles) and the
  canvas text color (`render-config.json` `textColor`).
- **Palette** (copper/amber tones, taken from `web/splash/splash.png`
  via pixel histogram): app background (splash overlay, body)
  `#141210`; primary text `#ECE5DA`, muted (claims/status/labels)
  `#A29888`; surfaces (cards) `#1E1B17`; borders/dividers
  `#332E27`; **primary accent (all CTAs) `#E18D1A`** with dark
  button text `#1A130B`; hero fallback + canvas `#12100D`, canvas
  schematic grid pattern `#38220E` (1-px lines on a
  50-world-unit grid in the SVG viewport, follows the schematic, see
  "Background grid (2026-11-29)");
  menu/item hover `#2A251E` (replaces `#d9e6d9`); disabled CTA
  `#3A352C` (replaces `#b9cabc`); error lines on dark background
  `#FF8A80` (legible); **error panel background remains `#C62828`**,
  panel text light (`#FFD6D6`).
- **Splash width:** `min(720px, 100%)` — 720 px on a wider viewport,
  100 % in narrow views (previously `min(480px,100%)`);
  hero aspect unchanged at 2:1.
- **Menu bar titles (File/Edit/View/Help):** pure white `#FFFFFF`
  (user request 2026-11-29, `.menu-title`; previously inherited from the `.menubar`
  text `#ECE5DA`); menu panel items, hover, and all other texts
  remain `#ECE5DA`/`#A29888`.
- **Canvas texts:** `render-config.json` → `textColor` `#ECE5DA`
  (light text on dark canvas; previously `#000000`); all other
  config values and the rendering mapping remain unchanged —
  see "Render configuration".
- Implemented in `app-root.css` (all surfaces/buttons/overlays mentioned above) — no new dependencies, no
  `any`; `render.ts` stays pure.
### User Symbol Library (Web, Task 15; Models: Task 32)

The static short library is removed (Task 15): symbols come
exclusively from the user symbol library (IndexedDB) or a
single upload (session). Task 32: the library additionally holds
**LTspice model files** (verbatim, no SPICE parsing; structure see
`docs/spec/ltspice_model_spcification.md`) — model import/export
only via directory, zip, and archive import, **no** single-
model upload. Code layout: `web/src/symbol-library/`
(see "Structure"). Original LTspice symbols (`sym/`) and the local
corpus copy (`web/webspice-symbols/`) are **never** bundled in the web build
(see "Symbol Corpora") — import always happens at runtime.

**Sources (import)**
1. **Local directory** — File System Access API
   `window.showDirectoryPicker()` (Chromium, Secure Context). Not
   available → Settings action „Verzeichnis…" hidden (the
   file-import action is always available). Task 36: the
   Settings action „Verzeichnis…" no longer starts the import directly,
   but opens the import wizard on step 2 with the chosen
   source (see "Start Experience (Task 25)") — the import runs there with
   a progress bar. All entries recursively;
   accepted are `.asy` files (symbols) **as well as**
   model files (Task 32, see "Model Files (Task 32)").
2. **Zip archive** (`.zip`, Settings „Datei importieren…", Task 29) —
   same content as for the directory (symbols **and** models,
   nested folders allowed, e.g. a complete LTspice-
   `sym` tree). Extraction **in the browser,
   without a new npm dependency** (`zip.ts`): manual parsing of
   `EOCD` + `Central Directory`; methods 0 (store) and 8 (deflate)
   via `DecompressionStream('deflate-raw')`.
3. **Single `.asy` file** (existing picker/drop zone) — session
   swap, **highest priority**; semantics unchanged.
4. **JSON library archive** (`.json`, Task 27, Task 29) — Settings
   „Datei importieren…" (shared zip/json picker with
   `accept=".zip,.json"`, routing by file extension) or drop zone
   (canvas, only the first file); format see "Export (JSON-
   library archive)" below (v2: symbols + models, v1: only
   symbols); import = merge (upsert, see "Import semantics").

**Zip limits (v1):** classic zip — **no zip64, no
encryption, no Data Descriptors**; entries with other
methods (e.g. BZIP2) are skipped and counted in `skipped`.
Missing/invalid EOCD → clear error (error panel), no
uncaught exception.

**Model Files (Task 32)**
- LTspice model files are imported **verbatim** (no
  SPICE parsing; structure/extensions see `docs/spec/
  ltspice_model_spcification.md`):
  - `lib/cmp/` folder: `*.dio, *.bjt, *.jft, *.mos, *.res, *.cap,
    *.ind, *.bead`
  - `lib/sub/` folder: `*.sub, *.lib, *.mod, *.cir`
  - **Top level** (directly in the import root, project-local next to
    the `.asc`): the **union** of the `lib/cmp/` and `lib/sub/` extensions
    (model **and** subcircuit files).
  - `lib/sim/` folder: `*.asc` (**simulation model files**:
    LTspice schematics of block symbols like `pot_log`; see
    "Hierarchy (Block Symbols)"). Captured verbatim like the other
    model files; parsed/expanded only at `.op`-
    simulation. Top-level `.asc` remains a schematic (not a model) —
    **except** if it is paired (next bullet).
  - **Pairing rule (bugfix 2026-12-05, LTspice convention)**: every
    `*.asc` whose lowercased basename (without extension) matches a
    `*.asy` file **in the same folder** is a
    simulation model (section 4) — regardless of folder (e.g.
    `lib/sym/pot_log.asc` + `lib/sym/pot_log.asy`). That is
    LTspice's distribution convention for hierarchical symbols
    (`.asy` without `SYMATTR Prefix` + schematic `.asc` next to it in the
    symbol folder). Pairing is **file-existence-based** (not
    parse-based): a defective `.asy` still activates the pair;
    extraction leaves the entry unchanged later if the
    symbol is missing. Pairing is case-insensitive (folder + basename).
    Unpaired `.asc` remain schematics/ignored (e.g. the
    `examples/Educational/` schematics or jig test schematics, whose `.asy`
    live in other folders).
  Extension matching is case-insensitive; **only** these places
  count — model files in other folders (e.g. `lib/dio/`,
  any sub-folders) are ignored, as is everything outside
  the walk.
- Library key (`StoredModel.name`) = **basename with extension,
  lowercased** (SPICE references model files by filename,
  e.g. `.include standard.dio`). Collision (same key from
  `lib/cmp/`, `lib/sub/`, top level, `lib/sim/`, or pairing):
  walk order decides — `lib/cmp` (alphabetical) →
  `lib/sub` (alphabetical) → top level (alphabetical) → `lib/sim`
  (alphabetical) → paired `.asc` (alphabetical), **later
  entry wins** (as for symbols).
- `raw` = raw file content unchanged; `source`/`importedAt`
  as for symbols; models are **not** parsed and not
  rendered (no own UI appearance except the counters).

**Cache (IndexedDB, `idb.ts`)**
- DB `webspice-symbols` (version 2, Task 32; upgrade v1 → v2 creates
  the `models` store, existing symbols are preserved)
- ObjectStore `symbols`, keyPath `name`; key = basename of the `.asy`
  (without extension, lowercased):
  `{ name: string, raw: string (`.asy` source text), symbol: AsySymbol
    (parsed via WASM `parseAsy()`), source: string (import label),
    importedAt: number (epoch ms) }` — on load, the
    parsed `symbol` is used directly (no parsing needed); `raw`
    remains for later use;
- ObjectStore `models`, keyPath `name` (Task 32); key = basename
  **with extension**, lowercased (see "Model Files (Task 32)"):
  `{ name: string, raw: string (model file content, verbatim),
    source: string (import label), importedAt: number (epoch ms) }`
  — no parsing, `raw` is passed on at export;
- ObjectStore `meta`, key `meta`:
  `{ source, importedAt, total, parsed, skipped, models,
    schemaVersion: 1 }` — statistics of the **last import run**
  (Task 27; Task 32: `models` = number of model files
  imported in that run); `total`/`parsed`/`skipped`/`models`
  are **not** library sizes (the library size = number
  of entries in the respective store).

**Import semantics (`symbol-library.ts`, Task 27: merge, Task 32: models)**
- Import = **merge (upsert by name)**: a single `readwrite` transaction
  over all ObjectStores — `mergeLibrary(symbols, models, meta)` in
  `idb.ts` writes all new entries (same names overwrite
  the existing entry **as a whole**: symbols `symbol`/`raw`/
  `source`/`importedAt`, models `raw`/`source`/`importedAt`), all
  remaining entries are preserved, `meta` is set; no `clear()`
  (Task 15 was "complete replacement").
- `meta` = statistics of the **last import run** (`source`,
  `importedAt`, `total`/`parsed`/`skipped`/`models` of exactly this
  run); `schemaVersion` stays `1`. Status bar, settings window
  and wizard show `<n> Symbole` = **library size** (union
  of all stored symbols) — on a fresh import into the empty
  library identical to `meta.parsed`; **additionally** (Task 32)
  ` · <m> Modelle` (plural via `pluralModel`, see "Language / i18n
  (Task 31)") if the library holds models — affected:
  status line, settings status, wizard success line,
  `archiveSuccess` line, library window status line and
  export status.
- Task 36: `importFromDirectory()` optionally accepts
  `onProgress(done, total)` — called after every parsed `.asy`
  (`total` = number of `.asy` files found in the walk);
  wizard step 3 derives the progress bar from it (see
  "Start Experience (Task 25)").
- „Bibliothek entfernen" = **only full reset** (empties **all**
  ObjectStores: `symbols`, `models`, `meta`).
- Unparseable files/entries are skipped and
  counted in `skipped` (no hard error — real corpora can
  contain defective files).
- After import: `navigator.storage?.persist?.()` (best-effort).
- App start: open DB; `meta` present → load all `symbols` into the
  viewer's `symbols` map (before first render) + load all
  `models` into the viewer (counters/export only, no rendering)
  + status line `Bibliothek: <source> · <n> Symbole` (Task 32:
  ` · <m> Modelle` additionally); no `meta` → status line
  `keine Symbol-Bibliothek` (a loaded schematic shows
  placeholder boxes), no error state. Additionally the
  start experience (splash **always**; wizard + „Bibliothek einrichten"
  only without an imported library — see section "Start Experience
  (Task 25)").
- Errors (defective zip, I/O, IDB): existing error panel
  (`String(err)`); the previous state (library, last
  rendering) stays visible.

**Export (JSON library archive, Task 27, Task 32: v2 + models)**
- **Format** (self-describing, deliberately no re-packaged
  `.asy`; round-trip property — the exported archive can be imported again):
  ```json
  { "format": "webspice-library",
    "version": 2,
    "exportedAt": <epoch ms>,
    "symbols": [ { "name", "raw", "symbol", "source", "importedAt" } ],
    "models":  [ { "name", "raw", "source", "importedAt" } ] }
  ```
  `name` = library key (lowercase), `raw` = `.asy` source text
  or model content (verbatim), `source`/`importedAt` =
  per-entry labels, `symbol` = `AsySymbol` JSON per the existing
  WASM contract (**no** change there). **Version 2** (Task 32):
  new `models` list (missing/empty list = no models).
  **Version 1** (Task 27, without `models`) remains readable on import
  — imported as a model-free library (backward
  compatibility).
- **Implementation**: pure functions in `archive.ts` (see
  "Structure"): `libraryToArchive(symbols, models, exportedAt)` →
  JSON string (version 2); `archiveToLibrary(json)` →
  `{symbols, models, skipped}` — validates `format`/`version`
  (accepts **1 and 2**)/entries; invalid **entries** (e.g.
  `symbol` not an object, `name` empty; for models `name`/`raw`
  invalid) are skipped and counted in `skipped` (no throw);
  wrong `format`, `version` ≠ 1/2, or 0 valid entries
  in total (symbols **and** models) → clear, catchable `Error`
  (existing error panel, library unchanged). An archive with
  0 symbols but ≥ 1 valid model is a **valid** import.
- **Export (Task 36: export window with categories)**:
  Settings button „Export…" (Task 27, renamed in Task 29; **disabled**
  only with 0 symbols **and** 0 models, Task 32) opens, instead of the
  direct download, the **export window** (`<ws-dialog
  class="export-overlay">` / `[data-export]`, Task 43; Task-28
  conventions: header + ✕ + drag, footer, Escape, theme; **backdrop click does not close**;
  `role="dialog"` a11y pattern like settings; sits **above** the
  settings window, `z-index:40`; Escape chain see "Behavior of
  `<app-root>`" → library window). Content: one line per
  **category**
  (checkbox, **checked by default** + label + counter `N Symbole ·
  M Modelle`):
  - **Category** = the first **three letters** (a–z) of the
    **lowercased** symbol name; digits and special characters
    are **skipped** (not counted): `resistor` → `res`
    (display `RES`), `1n4148` → `n`, `ad823` → `ad`, `x` → `x`;
    0 letters → own group with fallback label „Sonstige".
  - **Model mapping**: a model belongs to the category of the
    symbol whose `properties['SpiceModel']` (lowercased,
    basename only for paths) matches the model name (match on
    the model key, with or without extension); if several
    categories reference the same model → **alphabetically first** category;
    unassigned models → own group „Modelle".
  Footer: **„Exportieren"** (disabled if no category
  is checked) + „Schließen". „Exportieren" → `libraryToArchive()`
  (only selected categories: their symbols + models) → `Blob` +
  `URL.createObjectURL` + `a[download]`; suggested filename
  `webspice-bibliothek-v2.json`; export status
  `Bibliothek exportiert (N Symbole · M Modelle)` (model counter only
  if M > 0). The **archive format does not change** — categories
  are pure UI selection. Pure logic in `export.ts`
  (`symbolCategory(name)`, `groupLibraryForExport(symbols, models)`);
  i18n de/en (titles, buttons, „Modelle"/„Sonstige", progress).
- **Import**: Settings button „Datei importieren…" (hidden
  `<input accept=".zip,.json">`, Task 29; `.json` branch via
  `onImportFileChange`) or drop zone (`.json` branch, only the first
  file) → merge import (upsert, see "Import semantics"); success status
  `Erfolgreich: N Symbole aus <Dateiname>` (N = valid
  symbol entries of the archive; Task 32: ` · M Modelle` additionally
  if M > 0), status line shows the new library size.
- **Round-trip**: an exported v2 archive can be imported again after
  „Bibliothek entfernen" (identical library incl.
  models); v1 archive import remains possible (without models) —
  tested (see "Required test cases") + GUI evidence (see "Evidence").

### AST → SVG mapping
| AST element | SVG |
|---|---|
| `wire` | `<polyline points="(x1,y1) (via…) (x2,y2)">` stroke `wireColor`, `stroke-width` = `penThickness` (every wire — straight ones carry two points; `via` elbows only from symbol-drag rerouting, section „Symbol drag (Task 59)") |
| `flag` | Name `0` → ground symbol (vertical bar + three decreasing bars) in `symbolColor`, `penThickness`; otherwise **net label**: `<text>` with net name in `netlabelColor`, font per "Render configuration" |
| `bustap` | `<rect>` 4×4 filled `pinColor` |
| `text` | `<text>` at (x,y); `font-family`/`-weight`/`-size` from the config; `.asc`-`TEXT`: `font-size` = `fontSize·size/3` (1 decimal; size 4 clearly larger, size 2 clearly smaller than component labels); fill `textColor`; `align` (`Left`/`Center`/`Right`) → `text-anchor` (`start`/`middle`/`end`); **weight (Task 11):** `.asc`-`TEXT` bold per config, `.asy`-`TEXT` non-bold; **prefix strip (Task 11):** `.asc`-`TEXT` with leading `;`/`!` → first character is stripped for display (AST/`is_command` unchanged) |
| `line` (graphic) | `<line>` stroke `symbolColor`; `Bold` → `stroke-width: penThickness·2`, `Dashed` → `stroke-dasharray:6 3`, `Dotted` → `stroke-dasharray:2 2`, `Normal`/unknown → `penThickness` |
| `rectangle` | `<rect x=min(x1,x2) y=min(y1,y2) w=\|x2-x1\| h=\|y2-y1\|>`, without fill |
| `circle` | `<ellipse cx=(x1+x2)/2 cy=(y1+y2)/2 rx=\|x2-x1\|/2 ry=\|y2-y1\|/2>` |
| `arc` | `<path>` = `M x3' y3' A rx ry 0 <large> <sweep> x4' y4'` — arc of the BBox ellipse: center = box center, `rx = |x2−x1|/2`, `ry = |y2−y1|/2`; start/end point = point on the ellipse in vector direction `(x3,y3)` and `(x4,y4)` (only the direction matters); `sweep = 0` (CCW, screen), `large` = drawn angular range > 180° — both computed from the data (see "Resolution & Rendering (Web)" → ARC (Task 18)); zero width/height of the BBox → straight line `M x3 y3 L x4 y4` |
| `symbol` (resolved) | `<g translate(x,y) [Orientation-Transform]>` with the transform per the "Geometry" bullet under "Resolution & Rendering (Web)" + geometry of the resolving `.asy`: primitives like `line`/`rectangle`/`circle`/`arc` (style `Bold` = `Wide` → `penThickness·2`), stroke `symbolColor`; no pin points; `.asy`-`TEXT` like `text` (anchor mapping, **upright**, `textColor`); labels per bullet "**Labels via WINDOW-Slots (Task 11)**" (slot 0/3/39, `.asy` fallback, skip rules, window justification, SpiceLine non-bold) — **upright** |
| `symbol` (fallback) | placeholder: `<g translate(x,y) [Orientation-Transform]>` with `<rect 32×14>` centered, border `symbolColor`; label = `InstName` (from `attributes`), else `Value`, else `?` — **upright**; orientation transform per the "Geometry" bullet — only if no `.asy` is resolvable |
| `grid-points` (Task 11) | filled `gridPointSize`×`gridPointSize` squares (default 6) in `gridPointColor` **only at real junctions** (> 2 connection ends at the exact point: wire ends + resolved pin world ends) — if `showGridPoints` |
| `unconnected-pins` (Task 11) | filled circles (radius 2) `unconnectedPinColor` at pin endpoints (world coordinates) without wire endpoint ≤ 1 LE — if `markUnconnectedPins` |

### Build / Run (npm, from `web/`)
| Script | Effect |
|---|---|
| `npm run build-wasm` | `wasm-pack build --target web --release` + `normalize-wasm.cjs` → `web/wasm/{wasm.js,wasm_bg.wasm,wasm.d.ts}` |
| `npm run build` | `build-wasm` + `stencil build` + `copy-index.cjs` → output `web/www/` (incl. `index.html`, `build/`, `wasm/`, `splash/` — **no** .asy files and no symbol directory, Task 15; see "Symbol Corpora") |
| `npm run dev` | `build` + `serve -l 8080 www` |
| `npm run serve` | static server `serve -l 8080 www` |
| `npm run test` | `stencil test --spec` (unit tests for `render.ts`, `symbol-library/`, `deploy`) |

Rebuild scripts (outside of npm): `web/build.ps1` (Windows) and
`web/build.sh` (bash) — idempotent, run `npm run build`
(build-wasm + stencil build + index copy) in one invocation **and** then
create `web/www/.nojekyll`; details: section "Deployment".

### Deployment (GitHub Pages, Task 12)

Publishing the build output `web/www/` via GitHub Pages
("Deploy from branch") — without CI (CI item is in the backlog, see tasklog).

- **Branch `gh-pages`**: content = contents of `web/www/` in the **branch root**
  (via `git subtree push`). Rationale: Pages' branch deployment only serves
  `/ (root)` or `/docs` of a branch — `web/www/` on the other hand lives on
  `main` under `web/www/` and `/docs` is taken (format specifications),
  hence a dedicated branch with the build output as root.
- **Publish order**: (1) rebuild via `web/build.ps1`/`web/build.sh`,
  (2) commit `web/www/` on `main`, (3) user pushes:
  `git subtree push --prefix web/www origin gh-pages`
  (the agent does not commit/push, AGENTS.md §Git and files),
  (4) once in GitHub: Settings → Pages → Source = "Deploy from
  branch", branch `gh-pages`, folder `/ (root)`.
- **`.nojekyll`**: must be created in `web/www/.nojekyll` **by the build
  script** (not by hand), because `stencil build` rewrites `www/`
  (otherwise Jekyll would filter `.wasm`/dot files).
- **Relative-path audit**: the site runs under `/<user>/<repo>/`,
  hence only **relative** resource references are allowed:
  - `web/index.html`: `src="./build/ascviewer.esm.js"` (no `/build/…`),
  - Stencil ESM bundle: relative `./p-…` imports, `resourcesUrl` from
    `import.meta.url` (bundle-internal, no change needed),
  - WASM (`web/src/wasm.ts`): resolved relative to `document.baseURI`,
  - CSS: no absolute `url()`/fonts.
  Guard test: `web/src/deploy.spec.ts` (asserts that `index.html`
  carries no absolute `src="/…"`, `href="/…"`, `url(/…)` references).
- **Git**: `web/.gitignore` no longer ignores `www/` (build output is
  committed; created only via the build script); root `.gitignore`: `target/`.
- **Acceptance**: public URL `https://<user>.github.io/<repo>/` loads
  without console errors; `wasm/wasm_bg.wasm` is not served with 404;
  an `.asc` fixture loads and renders; screenshot of the live page →
  "Evidence (GUI acceptance)".

### Evidence (GUI acceptance)
- `web/screenshots/mvp-success.png` — valid fixture: wires/flags/texts/
  graphics + symbol boxes visible
- `web/screenshots/mvp-error.png` — error fixture: error panel with
  line number, last rendering stays visible
- `web/screenshots/symbols-asy.png` — Task 09: `jtk3.asc` with short library:
  R/C/D/… draw real `.asy` geometry (status line „Symbole: 188/192");
  missing entries (`fuse`, `L7809`) remain placeholder boxes
- `web/screenshots/symbols-asy-fixed.png` — bugfix 2026-11-13:
  mirrored symbols (R11/R13 `M0`, C10 `M180`) sit exactly in the
  wire gaps (previously too far right/down)
- `web/screenshots/ltspice-look.png` — Task 10: `jtk3.asc` +
  short library in LTspice look against the reference screenshot:
  TREBLE/BASS/VOLUME/MID (R180/M180) **upright** readable, blue
  wires/netlabels/ground symbol, junction dots (grid dots),
  markers on unconnected pins, Tahoma bold in
  `render-config.json` sizes
- `web/screenshots/ltspice-fidelity.png` — Task 11: `jtk3.asc` tonstack
  faithful to LTspice — `InstName`/`Value`/`SpiceLine` at window-slot position
  (slot 0/3/39) with window justification, only junction dots (no
  48-LE midpoints), US zigzag resistor, round unconnected-pin markers,
  `SpiceLine`+`.asy`-TEXT non-bold vs. bold `InstName`/`Value`
- `web/screenshots/ltspice-fidelity.png` (comparison detail, jtk3.asc):
  `VTop` label centered above the anchor / `VBottom` label centered below the anchor
  (Task 14 baseline), (R24: `R24`/`100k` both x-centered), `res` as
  European rectangle (standard library = `sym/` originals; `current`
  added), junction dots only at > 2 connection ends
  (2-wire corner without dot), V3b Value (`WINDOW … Invisible`) missing,
  no pin dots
- `web/screenshots/ltspice-fidelity2.png` — Task 14 (LTspice comparison 2,
  jtk3.asc D1/D2/C30): black InstName/Value + `.asc`-TEXT
  (default `fontSize` 10, size 4 → 13.3), C30/D1 right-aligned
  (right text edge at the anchor), D2 label horizontal, junction squares
  `6`×`6`, no text selection during pan/zoom (`user-select: none`)
- `web/screenshots/ltspice-fidelity2-r24.png` — Task 14, R24 detail
  (jtk3.asc): `R24`/`100k` horizontal and black on the rotated (R90)
  EU rectangle resistor (counter-rotation of the window labels), `.asc`-TEXT
  (`TREBLE`/`BASS`) black vs. netlabel (`CHAN-C`) in netlabelColor
- `web/screenshots/gh-pages-local-subpath.png` — Task 12, local subpath check
  (`web/` as server root, app under `/www/`, as on GitHub Pages):
  `jtk3.asc` rendered (status `… symbols: 192 … Symbole: 188/192`,
  619 wires/42 flags), all 27 resources (bundle, `wasm_bg.wasm`,
  18× `.asy`, `.nojekyll`) with 200, no console errors
- `web/screenshots/gh-pages-live.png` — Task 12, live acceptance
  (https://simonbethke.github.io/webspice/): `jtk3.asc` rendered
  (status `… symbols: 192 … Symbole: 188/192`), all 26 requests with 200
  (bundle, `wasm.js`, 18× `.asy`), no console errors
- `web/screenshots/gh-pages-live-2026-11-28.png` — live acceptance after re-publish (2026-11-28,
  Tasks 15–20 on https://simonbethke.github.io/webspice/): start with empty
  IDB → centered Task-20 prompt „Keine Symbol-Bibliothek geladen" with
  „Verzeichnis öffnen" (primary), „Zip bereitstellen", „Später"; status line
  `keine Symbol-Bibliothek`; toolbar `.asc`/`.asy` + „Verzeichnis…"; no
  console errors; note: shortly after the subtree push there was still a
  CDN cache stale state (404 on old chunk names), after cache propagation
  fully functional
- `web/screenshots/gh-pages-live-2026-12-13.jpeg` — live acceptance after
  the Task-55 publish (2026-12-13, subtree push `d21996a` on
  https://simonbethke.github.io/webspice/): page loads (app-root
  hydrated), `wasm/wasm_bg.wasm` 200 (`application/wasm`), `.nojekyll`
  200, fixture `.asc` loads and renders on the canvas (8 line elements,
  status `… Parse: 267 ms … symbols: 0/2` — empty IDB on the github.io
  origin → placeholder symbols, expected). Note: not visually verifiable
  (no image input), verification via DOM/HTTP values.
- `web/screenshots/gh-pages-live-012-2026-12-13.jpeg` — live acceptance
   after the 0.1.2 publish (2026-12-13, subtree push `39ad836` on
   https://simonbethke.github.io/webspice/): page loads (app-root
   hydrated), `wasm/wasm_bg.wasm` 200, `.nojekyll` 200, new build chunk
   `p-bf357210.entry.js` 200, `wasm/package.json` reports 0.1.2,
   fixture `resistor-bridge.asc` loads and renders (status
   `… Parse: 276 ms … wires: 2 … symbols: 1 …`, canvas svg viewBox fit to
   content, 18 elements), footer `v0.1.2 · Build 2026-12-13 17:41`, no
   console errors. Note: not visually verifiable (no image input),
   verification via DOM/HTTP values.
- `web/screenshots/task15-01-keine-bibliothek.png` — Task 15 (local
  symbol library, fresh browser profile/empty IDB): `jtk3.asc` without
  library → all 192 symbols as placeholder boxes, status line
  `… Symbole: 0/192 · keine Symbol-Bibliothek`; toolbar with „Verzeichnis…",
  „Zip…", „Bibliothek entfernen"; no error state
- `web/screenshots/task15-02-zip-import-192.png` — Task 15: after zip import
  of the local corpus (`web/webspice-symbols/`, 65 `.asy`, incl. generic
  `fuse`/`L7809`/`triode`/`EuropeanPolcap`/`EuropeanResistor`) — `jtk3.asc`
  fully resolved: `Bibliothek: symbols.zip · 65 Symbole · Symbole:
  192/192`, schematic with real `.asy` geometry (LTspice look)
- `web/screenshots/task15-03-reload-persistenz.png` — Task 15: reload —
  the library comes from IndexedDB (no re-import needed), app-start
  status line already shows `Bibliothek: symbols.zip · 65 Symbole`
- `web/screenshots/task15-04-reload-192.png` — Task 15: `jtk3.asc` loaded again
  after reload → `… Symbole: 192/192 · Bibliothek: symbols.zip · 65
  Symbole` (persistence of the resolution across reload)
- `web/screenshots/task17-pan-1to1.png` — Task 17 (space pan 1:1 + stable
  zoom anchor): `resistor-bridge.asc` in default rendering (k=1, cursor
  `default`); behavior verified in the browser: 100 px drag = 100 px
  content path at k=0.8/1/1.5625 (also starting in the white margin), cursor sequence
  `default` → `grab` (Space) → `grabbing` (drag), touch pan without Space,
  wheel zoom with exactly fixed cursor anchor (drift ≤ 8.5·10⁻¹⁴ with real
  (integer) cursor coordinates, two cursor positions, in/down),
  clamp k to 0.1 … 50

- `web/screenshots/task18-01-led-arcs.png` — Task 18 (`.asy`-ARC fidelity,
  redo 2026-11-27, bbox ellipse model): `LED1` (LED, R0) zoomed in —
  light arrows as **4 elliptical arcs** (`rx = ry = 8`, 153.43°, `large=0`)
  + diode; matched pixel-exactly against `ref-led2.png`
- `web/screenshots/task18-02-coil-led-arcs.png` — Task 18 (redo): `L1`
  (ind, **3 major arcs** 270°/225°/225°, `large=1`, `sweep=0`) + `LED2`
  (LED, M0 — mirroring) zoomed in; matched pixel-exactly
  against `ref-ind.png`; both ARC sets exactly as in the LTspice reference pair

- `web/screenshots/task19-pan-freidrag.png` — Task 19 (space gating
  removed): loaded schematic, canvas cursor `grab` **without**
  holding the Space key; drag behavior (cursor `grabbing`, 1:1-
  content path) verified in the browser

- `web/screenshots/task20-prompt-start.png` — Task 20 (start prompt):
  empty IndexedDB after reload → centered dialog window
  „Keine Symbol-Bibliothek geladen" over the canvas, buttons
  „Verzeichnis öffnen" + „Zip bereitstellen", small „Später"-
  link at the bottom; status line `keine Symbol-Bibliothek`
- `web/screenshots/task20-prompt-skip.png` — Task 20: after clicking
  „Später" the dialog is hidden, viewer in the empty-
  library state (toolbar + status `keine Symbol-Bibliothek`)
- `web/screenshots/task21-pinch-zoom.png` — Task 21 (pinch zoom):
  loaded schematic zoomed via a synthetic 2-finger pinch sequence
  (dispatched touch pointer events); transform on
  `<g class="viewport">` mirrors the distance ratio
  (100→200 ⇒ k ×2), anchor = midpoint of both fingers
- `web/screenshots/task22-01-menubar.png` — Task 22: menu bar
  `File · Edit · View · Help` opened, hover highlight on menu titles;
  hint line gone, canvas fills, status bar at the very bottom; toolbar
  (`Filepicker`+library buttons+zoom group) gone
- `web/screenshots/task22-02-file-menu.png` — Task 22: „File" opens
  the File menu with „Open…", „Open Symbol…", divider, „Settings…"
- `web/screenshots/task22-03-settings.png` — Task 22: settings window
  (`.settings-overlay`) with „Bibliothek" section — status line
  (`Bibliothek: <source> · <n> Symbole` incl. import date) + actions
  „Verzeichnis…" (if `canPickDirectory`), „Zip…",
  „Bibliothek entfernen" (superseded by Task 29)
- `web/screenshots/task22-04-view-menu.png` — Task 22: „View" opens
  the View menu („Hinein zoomen", „Heraus zoomen", „1:1",
  „An Fenster anpassen")
- `web/screenshots/task23-01-splash.png` — Task 23 (splash screen):
  empty IndexedDB after reload → splash over the entire `.viewer`
  (incl. menu bar + status line): tinted white background + soft
  card with app name „webspice", claim and inline SVG logo; actions
  „Bibliothek einrichten" (primary), „Schematic öffnen", quiet „Später"
  in the footer; status line `keine Symbol-Bibliothek`
- `web/screenshots/task23-02-splash-settings.png` — Task 23:
  „Bibliothek einrichten" → settings window (library section) lies
  over the still-open splash (settings `z-index:30` over
  splash `z-index:10`), both layers visible
- `web/screenshots/task23-03-splash-error.png` — Task 23:
  failed zip import („defekte Zip-Datei") → red error line
  in the splash card footer next to „Später"; behavior on bad import:
  splash **and** settings stay open (this defined behavior
  is evidenced by spec test (e) and DOM check, see below); the
  settings window was closed in this screenshot before the capture
  so that the error line is not covered;
  main error panel unchanged
- `web/screenshots/task25-01-splash-wizard.png` — Task 25:
  fresh IndexedDB → splash (hero strip `splash/splash.png` 2:1,
  app name, claim; actions „Schematic öffnen", „Bibliothek einrichten",
  „Später") **and** setup wizard step 1 („Später" + „Weiter")
  visible at the same time; status line `keine Symbol-Bibliothek`;
  no-file hint and error panel hidden
- `web/screenshots/task25-02-wizard-step2.png` — Task 25:
  „Weiter" → wizard step 2 with „Quellen" selection („Verzeichnis wählen…",
  „Zip-Datei wählen…") + footer „Zurück" / „Import starten"
  (disabled, as long as no directory is chosen); „Zurück" leads back
  to step 1; splash stays open
- `web/screenshots/task25-03-wizard-zip-error.png` — Task 25:
  wizard step 2 → zip file (corrupt zip) → step 3: status line
  empty, red error line `Error: defekte Zip-Datei:
  EOCD-Endungs-Record nicht gefunden`, footer „Zurück" / „Später";
  **splash and wizard stay open**, main error panel shows the same
  text
- `web/screenshots/task25-04-wizard-zip-success.png` — Task 25:
  „Zurück" → step 2 → valid zip (2 symbols) → step 3 status
  `Erfolgreich: 2 Symbole aus mylib.zip`, error line + error footer
  hidden; after 1200 ms the wizard **and** splash close together:
  no-file hint `keine Datei geladen` visible, status line
  `Bibliothek: mylib.zip · 2 Symbole`, IndexedDB: `diode`/`res`
  (source `mylib.zip`) + `meta` `{source, total:2, parsed:2, skipped:0,
  schemaVersion:1}`
- `web/screenshots/task25-05-splash-skip-nofile.png` — Task 25:
  emptied IndexedDB + reload → new splash + wizard (step 1);
  splash „Später" → both overlays closed, no-file hint
  visible, status line `keine Symbol-Bibliothek`, IndexedDB without
  entries (0 symbols, 0 meta), no errors
- `web/screenshots/task25-06-library-preloaded-splash.png` — Task 25:
  library re-imported via settings → „Zip…" (overlays closed beforehand);
  after reload: splash **visible**, wizard **hidden**,
  „Bibliothek einrichten" button in the splash card **hidden**
  (`libraryMeta !== null`), status line `Bibliothek: mylib.zip ·
  2 Symbole`
- `web/screenshots/task25-07-schematic-loaded.png` — Task 25:
  splash open → `.asc` loaded (same input as via
  „Schematic öffnen"; picker switch via spec test (h)) →
  splash + wizard closed, no-file hint gone, schematic rendered
  (`res` symbol from the imported library: R1/1k, wires, flags,
  V1), status line `resistor-bridge.asc · … · Symbole: 1/1 ·
  Bibliothek: mylib.zip · 2 Symbole`
- `web/screenshots/task26-01-splash-dark.png` — Task 26: dark
  splash (card `#1E1B17` on `#141210` overlay, width 720 px,
  copper CTA `#E18D1A`, hero strip), wizard step 1 dark above it
- `web/screenshots/task26-02-wizard-step2-source.png` — Task 26:
  wizard step 2 with chosen source — line „Quelle: …"
  (`data-wizard-source`) visible
- `web/screenshots/task26-03-wizard-step3-throbber.png` — Task 26:
  step 3 during the import — throbber (three pulsing dots,
  `.is-active`) + „Import läuft…", source line at the top
- `web/screenshots/task26-04-wizard-success-fertig.png` — Task 26:
  step 3 after success — „Erfolgreich: N Symbole aus …" +
  footer with „Fertig" button (no auto-close)
- `web/screenshots/task26-05-post-fertig.png` — Task 26: after
  „Fertig" — wizard closed, **splash stays open**,
  „Bibliothek einrichten" hidden, status line
  `Bibliothek: … · N Symbole`
- `web/screenshots/task26-06-canvas-dark.png` — Task 26: loaded
  `.asc` on dark canvas (`#12100D`) with light text
  (`textColor` `#ECE5DA`), blue wires/netlabels
- `web/screenshots/menu-titles-white.png` — (2026-11-29)
  menu bar titles File/Edit/View/Help in pure white `#FFFFFF`
  (computed `rgb(255,255,255)` in the real browser; remaining texts
  `#ECE5DA`), dark canvas + status line `Bibliothek: …`
- `web/screenshots/orange-plan.png` — (2026-11-29) schematic colors per
  user request: wires/netlabels/symbols in `#D56802` (previously blue
  `#0000C0`), junction squares slightly lighter `#FC881C` (verified in the real
  browser: computed stroke/fill values), dark canvas
  `#12100D`
- `web/screenshots/brighter-orange-grid.png` — (2026-11-29)
  schematic colors significantly lighter + background grid (`jtk3.asc`):
  wires/netlabels/symbols `#FFA12E` (computed stroke verified),
  junction squares `#FFBE5C` (computed fill verified); new
  canvas background grid `#38220E` in the 10-px grid via
  `background-image`/`background-size` on `.canvas` (computed
  styles verified) on `#12100D`
- `web/screenshots/grid-follows-plan.png` — (2026-11-29)
   schematic grid moves with the schematic (user request, `jtk3.asc`): SVG-
   `<pattern>` grid (50-unit grid, `#38220E`) in the viewport `<g>` —
   verified in the real browser: grid-`<rect>` edge values follow exactly
   the viewport transform at zoom/pan steps (grid moves with),
   grid covers the visible section plus margin; schematic colors
   unchanged `#FFA12E`
- `web/screenshots/wizard-flat-ui.png` — (2026-11-29)
   wizard look (user request „Bibliothek einrichten"), step 1:
   card 3:2, footer left-grouped at the card bottom, „Später" as
   quiet link (underlined, `#A29888`), „Weiter" flat (1 px border,
   `border-radius: 6px`)
- `web/screenshots/wizard-flat-schritt2.png` — (2026-11-29)
   wizard step 2: „Zurück" as secondary button (dark surface
   `#1E1B17` + border, left directly before „Import starten"), „Import
   starten" disabled/matte (no source yet)
- `web/screenshots/menu-nofile-flat.png` — (2026-11-29)
   open File panel with **pure white** menu entries (`#FFFFFF`)
   on dark panel; large matte no-file watermark „keine
   Datei geladen" (64 px, `#ECE5DA`, `opacity: 0.1`)
- `web/screenshots/sym-corpora-ad4695-wlsirw.png` — (2026-11-29)
   Symbol Corpora evidence (section "Symbol Corpora"):
   `corpus-evidence.zip` (2 symbols: `AD4695` from `sym/ADC/` resp.
   `WL-SIRW` from `sym/Contrib/Wurth/Optoelectronics/IR+UV-LED/`) imported
   into the IDB via setup wizard (settings dialog: „Bibliothek:
   corpus-evidence.zip · 2 Symbole · importiert: 29.11.2026");
   `corpus-evidence.asc` (110 B: `SHEET 1 880 680`,
   `SYMBOL AD4695 0 0 R0` + `InstName U1`, `SYMBOL WL-SIRW 600 0 R0`
   + `InstName D`) opened — status line `corpus-evidence.asc ·
   110 bytes · … symbols: 2, texts: 0, graphics: 0 · Symbole: 2/2 ·
   Bibliothek: corpus-evidence.zip · 2 Symbole`. AD4695: body,
   pins (`#C00000`), `U1`, `AD4695` (Value) and the complete
   SpiceLine `OSR=1 SEQ_EN=0 CNV_FREQ_NOISE=0` (header protrudes from the
   left body edge — window position of the `.asy`);
   WL-SIRW (`.asy` with the 4-field `WINDOW` line) complete
   with LED geometry, radiation arcs and `D`; no further texts
   in the canvas. Framing: viewport/zoom state (viewBox
   `-175 -308 890 465`, set manually = View state as via
   user action), rendered content unchanged.
- `web/screenshots/task27-01-library-window.png` — Task 27
  (library window): window „Bibliothek" with status line,
  list with ≥ 3 symbols from **two** sources (sorted, source +
  import date per row) and selected row with visible
  SVG preview in `[data-library-preview]`
- `web/screenshots/task27-02-library-search.png` — Task 27:
  library window with filled search field — list filtered to the
  matching rows
- `web/screenshots/task27-03-settings-actions.png` — Task 27:
  settings window, section „Bibliothek" with the new buttons
  „Bibliothek ansehen…", „Bibliothek exportieren…" (disabled with an
  empty library) and „Archiv importieren…" next to the
  existing actions (superseded by Task 29)
- `web/screenshots/task27-04-roundtrip.png` — Task 27
  (round trip): exported archive re-imported after „Bibliothek entfernen"
  → status line `Bibliothek: … · N Symbole`
  (N = previous size) and identical list in the library window
- `web/screenshots/task28-01-settings-dragged.png` — Task 28
  (dialog header: drag + ✕): settings window **dragged out of the
  centering via the header** (transform offset visible),
  ✕ button top right in the header row
- `web/screenshots/task28-02-wizard-dragged.png` — Task 28:
  wizard card dragged over the splash, ✕ visible
- `web/screenshots/task28-03-library-dragged.png` — Task 28:
  library window dragged, ✕ visible
- `web/screenshots/task29-01-settings.png` — Task 29: settings window,
  section „Bibliothek" tidied up — exclusively „Datei
  importieren…", „Verzeichnis…", „Export…" (export **disabled** with an
  empty library) + separate „Bibliothek entfernen" row
  (divider); „Bibliothek ansehen…", „Zip…", „Archiv importieren…"
  no longer present
- `web/screenshots/task30-01-grid-portrait.png` — Task 30:
  portrait browser (750×1000), `resistor-bridge.asc` loaded —
  background grid covers the **entire** canvas area (also the
  letterbox areas top/bottom; verified programmatically:
  screen bbox of the `.plan-grid` rect ⊇ canvas element bbox)

- `web/screenshots/task31-01-german.png` — Task 31: German UI (auto-detect
  `de-DE`): menu bar `Datei · Bearbeiten · Anzeige · Hilfe`, splash
  („Schematic öffnen", „Bibliothek einrichten", „Später"), status
  `keine Symbol-Bibliothek`.
- `web/screenshots/task31-02-english.png` — Task 31: English UI (selector
  `en`): menu bar `File · Edit · View · Help`, splash („Open schematic",
  „Set up library", „Later"), status `no symbol library`.
- `web/screenshots/task31-03-settings-language.png` — Task 31: settings window
  with new section „Sprache" (`data-language-select`, options „Deutsch"/
  „English") and library section.
- `web/screenshots/task32-01-import-models.png` — Task 32: drop of a
  v2-JSON archive (1 symbol `diode` + 2 models `standard.dio`/`opamp.sub`,
  verbatim `raw`) onto the canvas — status line
  `Erfolgreich: 1 Symbole · 2 Modelle aus task32-evidence-archive.json ·
  Bibliothek: task32-evidence-archive.json · 1 Symbole · 2 Modelle`
- `web/screenshots/task32-02-library-window.png` — Task 32:
  library window (File → „Bibliothek…"): status
  `Bibliothek: task32-evidence-archive.json · 1 Symbole · 2 Modelle`,
  `diode` entry (source `gui-evidence`)
- `web/screenshots/task32-03-export.png` — Task 32: settings „Export…" —
  status `Bibliothek exportiert (1 Symbole · 2 Modelle)`, download
  `webspice-bibliothek-v2.json` (content checked: `version: 2`, symbol incl.
  `raw` + AST, both models verbatim)
- `web/screenshots/task32-04-reimport.png` — Task 32: re-import of the
  exported file (round trip) — status `Erfolgreich: 1 Symbole ·
  2 Modelle aus webspice-bibliothek-v2.json · Bibliothek:
  webspice-bibliothek-v2.json · 1 Symbole · 2 Modelle`
- `web/screenshots/task33-01-simulation-menu.png` — Task 33:
  opened simulation menu (de) with entry „`.op`-Analyse starten"
  (loaded reference circuit V1/R1 in the background)
- `web/screenshots/task33-02-sim-results.png` — Task 33:
  simulation results window (`.op` analysis) of the reference circuit
  (`V1 1 0 5`, `R1 1 0 1k`): table with `v(1)=5.00000`,
  `i(R1)=0.00500000`, `i(V1)=-0.00500000` (rgspice reference values;
  `v(0)` = 0)
- `web/screenshots/task33-03-sim-error.png` — Task 33: error case in the
  results window — circuit **without reference node** (no FLAG `0`),
  rgspice error block `simulation: circuit has no reference node '0'
  (or 'gnd')` (red, no exception; generator errors appear
  analogously as `Netlist error: …`)
- `web/screenshots/task34-01-sim-synthesized.png` — Task 34:
  simulation results window (`.op` analysis) of a circuit from
  standard symbols **without** `SpiceLine` (`voltage` + `res` from the
  `sym/` corpus, imported as `task34-lib.zip`; `.asc` with `V1`
  (`SYMATTR Value DC 5`) and `R1` (`SYMATTR Value 2k`)) — the
  component lines (`V1 1 0 DC 5`, `R1 1 0 2k`) are synthesized
  (InstName + nodes in SpiceOrder sequence + Value); table with
  `v(1)=5.00000`, `v(0)=0.00000`, `i(V1)=-0.00250000`,
  `i(R1)=0.00250000` (rgspice; 5 V / 2 kΩ = 2.5 mA)
 - `web/screenshots/task35-01-simulation-pot.png` — Task 35:
   simulation results window (`.op` analysis) of a pot schematic
   (block symbol `pot` without `Prefix`/`Value`, instances `R9` and `P10`
   with `Value R=2Meg`; `pot.asy` from `sym/` imported as session symbol) —
   **no** `Netlist-Fehler` (previously: `SpiceLine has
   fewer node references than pins for instance "…"`); the X lines
   (`XR9 1 2 3 pot params: R=1Meg Val=50`, `XP10 4 5 6 pot params:
   R=2Meg R=1Meg Val=50`) are generated; rgspice error block
   `simulation: unrecognized device 'XR9' (line 1)` (S1 limitation:
   no subcircuits)
  - `web/screenshots/task36-01-wizard-progress-bar.png` — Task 36:
    wizard step 3 during a directory import (large
    `sym/` corpus) — progress bar with `done/total` + percent
    (throbber hidden)
  - `web/screenshots/task36-02-settings-opens-wizard.png` — Task 36:
    settings → „Verzeichnis…" → wizard (step 2, source
    preselected) **over** the open settings window
  - `web/screenshots/task36-03-export-categories.png` — Task 36:
    export window with category rows (checkboxes checked by
    default, counter `N Symbole · M Modelle`) over the
    settings
  - `web/screenshots/task36-04-export-selected.png` — Task 36:
    selection restricted (only one category checked)
- `web/screenshots/task39-01-sim-multi-error.png` — Task 39:
  error block of the simulation results window with **two**
  generator errors (de): circuit with two unknown symbols
  (`bogus`/`F1`, `nada`/`F2`, no symbol library) →
  heading `Netlist-Fehler (2)` + list with both errors in
  AST order (`unresolved symbol "bogus" (instance "F1")`,
  `unresolved symbol "nada" (instance "F2")`); DOM-verified:
  `[data-sim-error]` with `ul[data-sim-errors]` and 2×
  `li[data-sim-error-line]`; note: screenshot not visually
  verifiable (no image input), verification via DOM structure
- `web/screenshots/task40-01-sim-run-errors.jpeg` — Task 40:
  simulation results window (de) with rgspice multi-error list
  (`simulate_op_collect`, rgspice R10): `Lumex.asc` + `libtest.zip`
  → heading `Simulations-Fehler (20)` + list of **all** 20
  rgspice messages in deck-line order (incl.
  `unknown subcircuit 'pot_log' (line 4)`, `invalid value '320V'
  (line 31)`, `not a valid device line: 'K1 L1 L2 L5 1' (line 1634)`)
  — previously fail-fast (`simulate_op`) would have shown only the first message;
  DOM-verified: `[data-sim-error]` with
  `ul[data-sim-errors]` and 20× `li[data-sim-error-line]`, no
  `[data-sim-table]`; note: screenshot not visually verifiable
  (no image input), verification via DOM structure
- `web/screenshots/task42-before-splash.png`,
  `task42-after-splash.png`, `task42-before-menu.png`,
  `task42-after-menu.png`, `task42-before-settings.png`,
  `task42-after-settings.png`, `task42-before-info.png`,
  `task42-after-info.png` — Task 42 (`<ws-button>` conversion):
  before/after pairs (splash, file menu, Settings, Info) taken
  from the pre-conversion build and the converted build
  (identical viewport/state); **all four pairs are byte-identical
  (matching SHA-256 hashes)** — the converted `<ws-button>`
  buttons are visually indistinguishable. Additionally verified
  per button via computed styles (background, color, border,
  padding, font-size/family, cursor, border-radius): all 19
  converted buttons match; single deviation (documented in the
  task log): `.sim-close` previously had no border-radius (the
  old flat-button base rule did not cover `.sim-window`), now a
  consistent `6px` like all other buttons — only visible after a
  finished simulation. Note: screenshots not visually verifiable
  (no image input); verification via hash comparison + computed
  styles
- `web/screenshots/no-sheet-frame.png` — 2026-12-04 bugfix
  (SHEET sheet frame removed): `Lumex.asc` loaded — schematic without
  overlapping frame rectangle (previously: `<rect>` (0,0, 2872×1160)
  in `wireColor` right in the middle of the schematic); DOM-verified: no
  2872×1160 frame anymore, remaining `<rect>` = 102× 32×14 fallback-
  boxes + 1 plan-grid `<rect>` (pattern fill, Task 30) + 89
  junction squares (6×6); note: screenshot was not visually
  verifiable (no image input), verification via DOM geometry
- `web/screenshots/lumex-basename-fix.png` — 2026-12-04 bugfix
  (basename lookup for path-qualified `SYMBOL` names): `Lumex.asc`
  with imported library `webspice-symbols` (65 symbols) — status
  line `Symbole: 102/102` (previously: 12× `Misc\triode` as
  placeholder boxes); DOM-verified: 0× 32×14 fallback-boxes, 873
  `<line>` + 19 `<path>` (real `.asy` geometry); note: screenshot
  not visually verifiable (no image input), verification via
  status line + DOM audit
- `web/screenshots/task37-lumex-prefix-synthesis.png` — 2026-12-05
  Task 37 (prefix-based synthesis): `Lumex.asc` with minimal
  library (8 symbols, `triode` from `sym/Misc/` with `Prefix X`) —
  rendering correct (status line `Symbole: 102/102`, 0 fallback-boxes),
  `.op` analysis shows `simulation: include file not found 'MaxTubes.lib'
  (line 103)`: the triodes (`Misc\triode`, `V1a`/`Value 12AX7`)
  now produce `XV…` lines instead of the previously broken
  `V1a 1 2 3 12AX7` line; the error is solely due to the not
  resolvable `!.inc MaxTubes.lib` (file exists nowhere in the repo,
  inlining is a follow-up). Note: screenshot not visually
  verifiable (no image input), verification via DOM status
- `web/screenshots/task38-lumex-k-passthrough.png` — 2026-12-05
  Task 38 (`K` lines passed through): `Lumex.asc` with minimal
  library (8 symbols) — `.op` analysis unchanged as before Task 38
  (`simulation: include file not found 'MaxTubes.lib' (line 103)`:
  the error is due to the unresolvable include, not to the now
  passed-through `!K1`/`!K2` lines; rgspice R11 does not stamp `K`,
  the `.op` result is thereby unchanged). Note: screenshot not
   visually verifiable (no image input), verification via DOM status
- `web/screenshots/lumex-flag-merge-op.png` — 2026-12-06 bugfix
   (FLAG merge): `Lumex.asc` with imported models (`maxtubes.lib`,
   `pot.asc`, `pot_log.asc`), 65-symbol corpus + LTspice symbol import
   (`Misc\triode` as `Prefix X`) — `.op` analysis **converges**,
   no `[data-sim-error]`, result table with 297 rows
   (DOM-verified): `v(B1)=320.000`, `v(B2)=292.801`, `v(B3)=265.603`,
   `v(BIAS)=-15.0000` — identical to the offline
   FLAG merge proof (`merged-full.net`). Note: screenshot not
   visually verifiable (no image input), verification via DOM values
- `web/screenshots/dataflag-labels-op.jpeg` — 2026-12-06 DATAFLAG labels
   + hover hints + throbber: synthetic test schematic (V1 5 V + R1 1 k,
   3× `DATAFLAG` at wire endpoints) — before `.op` three `???` labels,
   afterwards `5` / `2.2361` / `0`; throbber `[data-sim-busy]` visible on click,
   afterwards hidden; without warnings the sim window
   stays closed (no `[data-sim-table]`); hover hint on the wire and on the
   FLAG circle = net `1` + `v(1) = 5.000 V` (DOM-verified),
   `pointerout` hides it. Note: `Lumex.asc` itself cannot run `.op` in
   the app (external `12AX7` subckt via `MaxTubes.lib`
   not resolvable), hence test schematic instead of Lumex; screenshot not
   visually verifiable (no image input), verification via DOM values
- `web/screenshots/dataflag-labels-progress.jpeg` — 2026-12-06
   label alignment + ` V` suffix + progress card (test schematic):
   labels before `.op` = `???` with `text-anchor` following the wire direction
   (`middle`/`start`/`middle`), afterwards `5 V` / `2.2361 V` / `0 V`;
   progress card `[data-sim-busy]` visible during the run
   (`.sim-busy-card` + `.sim-busy-bar-fill`, text „rechne …"),
   afterwards hidden (DOM-verified). Screenshot not visually
   verifiable (no image input), verification via DOM values
- `web/screenshots/lumex-dataflag-midwire-op.jpeg` — 2026-12-07
   bugfix DATAFLAG in the middle of a wire (`nameAtPoint`): `Lumex.asc`
   (library `lumex-library.zip`: 65 symbols incl. `triode` with
   `Prefix X`, 3 models `MaxTubes.lib`/`pot.asc`/`pot_log.asc`) —
   `.op` converges without error block, **27/27** DATAFLAG labels
   resolved (previously 25/27; the two midpoint (1760, −48) and
   (1696, 624) now `40.9 V` instead of `???`, samples `1.3 V`,
   `180.4 V`, `266 V`), status line `Symbole: 102/102`
   (DOM-verified). Note: screenshot not visually verifiable
   (no image input), verification via DOM values

- `web/screenshots/simdialog-2026-12-07-success.jpeg` — 2026-12-07
   simulation dialog with timer (user request): reference circuit
   (synthetic schematic `op-ref.asc`: V1 5 V + R1 1 k, library
   `evidence` = `res`/`voltage` from `sym/`) — after the `.op` run
   the dialog stays **open** with duration line `Dauer: 0,0 s` +
   footer „OK"; no `[data-sim-table]` (DOM-verified:
   `[data-sim-duration]`, `[data-sim-ok]` visible). The running
   state (`.sim-run` with live timer) elapses before the first
   screenshot (WASM run < 100 ms) — covered by the unit test
   with `hold` (~300 ms). Note: screenshot not visually verifiable
   (no image input), verification via DOM state
- `web/screenshots/simdialog-2026-12-07-error.jpeg` — 2026-12-07:
   same dialog in the error case (schematic `op-err.asc`: R1 without
   `InstName`) — error block „Netlist-Fehler (1)"
   (`SpiceLine requires an InstName for instance (symbol "res")`)
   **below** the duration line, „OK" visible (DOM-verified: body =
   `[data-sim-duration]` + `[data-sim-error]`); `.sim-window` is limited to
   `max-height: min(75vh, 100%)` + `overflow-y: auto`
   (stylesheet, user request 75 % viewport height). Note:
   screenshot not visually verifiable (no image input), verification
   via DOM state
- `web/screenshots/simdialog-netlist-2026-12-07.jpeg` — 2026-12-07
   netlist in the simulation dialog on success (user request):
   reference circuit `op-ref.asc` (synthetic: V1 5 V + R1 1 k +
   `!.op`; library `op-ref-library.zip` = `res`/`voltage` from
   `web/webspice-symbols/`) — after the `.op` run the open
   dialog shows duration `0,0 s` + netlist box: heading „Netlist" +
   `[data-sim-netlist]` with the generator output verbatim
   (`V1 1 0 5\nR1 1 0 1k\n.op`), **not red**
   (`color: rgb(236,229,218)` = `#ECE5DA`, monospace,
   `overflow: auto`, `max-height: 30vh`), no error block
   (DOM-verified). Note: screenshot not visually verifiable
   (no image input), verification via DOM state
- `web/screenshots/simdialog-opreport-2026-12-07.jpeg` — 2026-12-07
   operating point report in the simulation dialog on success:
   reference circuit `op-ref.asc` (V1 5 V + R1 1 k), library
   `op-symbols.zip` (`res`/`voltage`) — after the `.op` run the
   dialog shows duration `0,0 s` + section „Operating Point" with
   `[data-sim-report]`: `V(1): 5 voltage`, `V(0): 0 voltage`,
   `I(V1): -0.005 device_current`, `I(R1): 0.005 device_current`
   (rgspice order), „OK" button visible, no error block
   (DOM-verified). Note: screenshot not visually verifiable
   (no image input), verification via DOM state
- `web/screenshots/task43-settings.png` — Task 43 (`<ws-dialog>`):
    Settings dialog rendered by the new shared component (host overlay
    + shadow card): DOM-verified in the browser — `open` reflected on
    the host, header `.dialog-title` „Einstellungen", ✕
    `.dialog-close-x` (`aria-label="Schließen"`), card `role="dialog"`
    + `aria-labelledby="ws-dialog-title"`, footer slot with the five
    `<ws-button>`s incl. „Schließen"; ✕ click closes the dialog
    (`open` → false, browser-verified). Note: screenshot not visually
    verifiable (no image input), verification via DOM state
- `web/screenshots/task43-simulation.png` — Task 43: simulation dialog
    after a successful `.op` run (minimal circuit `V1` 5 V + `.op`,
    session symbol `voltage`): header „.op-Analyse" + ✕, duration
    `0,0 s`, „Operating Point" section (`V(1): 5 voltage`,
    `V(0): 0 voltage`, `I(V1): 0 device_current`), „OK" button;
    Escape chain browser-verified: with the sim dialog open (topmost
    of the chain), Escape fires `dialog-close` and closes it
    (`open` → false). Note: screenshot not visually verifiable
    (no image input), verification via DOM state
- `web/screenshots/task44-toolbar-open-menu.jpeg` — Task 44
     (`<ws-toolbar>`): menu bar rendered by the new shared component
     (titles Datei/Bearbeiten/Anzeige/Simulation/Hilfe inside the
     `<ws-toolbar>` shadow root); „Datei" clicked → panel open with
     the file entries (accessibility list under the „Datei" title,
     browser-verified). Note: screenshot not visually verifiable
     (no image input), verification via DOM/accessibility state
- `web/screenshots/task45-canvas-lumex.jpeg` — Task 45 (`<ws-canvas>`):
     Lumex.asc loaded through the new canvas component (symbol library
     `webspice-symbols` imported as zip first): status
     „Lumex.asc · 19228 bytes · … wires: 315, flags: 84, … symbols: 102
     … Symbole: 102/102 · Bibliothek: … 65 Symbole", rendering inside
     the `<ws-canvas>` shadow SVG (viewBox `-362 -778 2964 1734`,
     0 fallback boxes — all 102 symbols resolved, plan grid `<defs>` +
     `<rect class="plan-grid">` as FIRST children of `<g class="viewport">`,
     transform `translate(0 0) scale(1)` after load/reset), identical
     state to `lumex-basename-fix.png` (pre-extraction) — `render.ts`
     unchanged, viewport math moved unchanged. Browser-verified: wheel
     zoom (`canvas-zoom` k = 1.25, anchor invariant), free pan
     (`svg.panning` + 1:1 move, `canvas-pan-end`), public methods
     `zoomIn`/`zoomOut`/`resetView`/`fitView`/`getViewportElement`.
     Note: screenshot not visually verifiable (no image input),
     verification via DOM state
- `web/screenshots/task45-canvas-lumex-zoomed.jpeg` — Task 45, same
     schematic zoomed to k = 1.5625 (`transform: translate(-630
     -50.0625) scale(1.5625)`, two `zoomIn()` calls): grid + plan carry
     the same transform (grid follows the plan)
- `web/screenshots/task46-app-root-splash.png` — Task 46 (`<app-root>`):
     app start in the renamed component — splash overlay open (hero +
     „webspice" + CTAs), wizard on top (empty IDB), status
     „keine Symbol-Bibliothek"; DOM-verified (`[data-splash]` visible,
     no console errors). Note: the task acceptance asked for a light +
     dark screenshot pair, but the app has only the dark theme (Task 26,
     no light variant, no toggle) — dark only, user decision 2026-12-08
- `web/screenshots/task46-app-root-app.png` — Task 46: the overall app
     after „Später" (start experience ended): menu bar (via
     `<ws-toolbar>`), empty canvas with no-file watermark, status bar at
     the very bottom; splash + wizard hidden (DOM-verified)
- `web/screenshots/task46-app-root-schematic.png` — Task 46: `jtk3.asc`
     dropped onto the canvas → rendered inside `<ws-canvas>`; status
     „jtk3.asc · 40791 bytes · Parse: 91 ms · wires: 619, flags: 42 …
     symbols: 192 … Symbole: 0/192 · keine Symbol-Bibliothek" (no
     library imported → placeholders), 2397 SVG nodes, no console
     errors. Note: screenshots not visually verifiable (no image
     input), verification via DOM state
- `web/screenshots/task47-01-tran-plot.jpeg` — Task 47: reference
     circuit (`V1` 5 V + `R1` 1k, session library imported from
     `tmp/op-ref-library.zip`) with `.tran 20u 10m`; „Analyse starten" →
     plot window (`<ws-dialog data-plot>`) open **above** the still-open
     simulation dialog, 4 polylines (`v(1)`, `v(0)`, `i(V1)`, `i(R1)`) +
     legend in the plot SVG, DATAFLAG label „5 V" (last timepoint value),
     sim dialog „Dauer: 0,0 s"; no console errors. Note: screenshot not
     visually verifiable (no image input), verification via DOM state
- `web/screenshots/task48-01-split-pane-plot.jpeg` — Task 48: reference
     circuit (`V1` 5 V + `R1` 1k, library from `tmp/op-ref-library.zip`)
     with `.tran 20u 10m`; „Analyse starten" → split pane open in the
     upper area (**empty**, hint „Netz in der Skematik anklicken"), the
     schematic stays parallel below; net clicks on the hit layer add
     `v(1)` and `v(0)` (2 polylines + legend); live-verified: toggle
     (re-click removes and re-adds the curve), ✕ closes the pane, a net
     click re-opens it with the clicked net; sim dialog closed after the
     run; no app console errors (only a CORS artifact of the evidence
     file-injection helper). Note: screenshot not visually verifiable (no
     image input), verification via DOM state
- `web/screenshots/sim-timer-ticking-2026-12-10-a.png` +
     `web/screenshots/sim-timer-ticking-2026-12-10-b.png` — 2026-12-10
     simulation in a Web Worker (user request: the live timer keeps
     ticking during a run): E2E run on `op-ref-tran10.asc` (V1 5 V ∥
     R1 1 k, `!.tran 1u 10`, 10 M steps) with the 65-symbol library
     (Zip import) — both screenshots show the simulation dialog
     mid-run („rechne …" + progress bar + live timer); DOM timer reads
     during the run: „2,0 s" at t ≈ 2.0 s (immediately before a),
     „4,6 s" at t ≈ 4.8 s (immediately before b) — strictly
     increasing, while the former synchronous call froze the timer at
     „0,0 s". Note: screenshots not visually verifiable (no image
     input), verification via DOM values. The run later ended in the
     pre-existing `RuntimeError: unreachable` of the 10 M-step deck
     (reproduces in Node without the worker — not worker-related;
     5 M-step decks complete)
- `web/screenshots/sim-progress-tran-2026-12-11.png` — 2026-12-11
      Task 50 (`.tran` progress, rgspice R22): E2E run of a 5 M-step
      deck (V1 5 V ∥ R1 1 k, `!.tran 1u 5`) with the 2-symbol reference
      library (Zip import) — the screenshot shows the simulation dialog
      **mid-run** with the determinate bar + simulated-time text;
      DOM-verified around the capture: `t = 1 / 5 s` with fill width
      `20%` and class `sim-busy-bar-fill--determinate` (immediately
      before) resp. `t = 4,7 / 5 s` / `94%` (immediately after) — the
      captured frame lies between, both states per „Result Display on
      the Plan" → „Simulation progress (Task 50, rgspice R22)". The run
      completed cleanly („Dauer: 7,0 s", plot pane open, no console
      errors). Note: screenshot not visually verifiable (no image
      input), verification via DOM values.
- `web/screenshots/r24-lumex-029-wasm-complete.jpeg` — 2026-12-12
      rgspice R24 (`69a8c53`, PWRS-derivative fix): E2E run of the
      short `lumex-029.asc` deck (`!.tran 100u 0.29 0`) with the
      `lumex-library.zip` library (8 symbols + 3 models: `MaxTubes.lib`,
      `pot.asc`, `pot_log.asc`), wasm built against `69a8c53` — run
      completed („Dauer: 35,3 s"), no `timestep too small`. DOM-verified.
- `web/screenshots/r24-lumex-full-deck-wasm-complete.jpeg` — 2026-12-12
      the **full** `Lumex.asc` deck (`.tran 0 5 4995m`, default options,
      1600 H output-transformer windings) in the browser: run completed
      („Dauer: 394,9 s"), plot pane open (Transientanalyse), no error
      element. Previously this deck failed with `timestep too small`
      (R20, rgspice `fc49474`). DOM-verified.
- `web/screenshots/r24-lumex-full-deck-trace-vB1.jpeg` — 2026-12-12
      same full-deck run, waveform plotted: net click on `B1` (hit layer,
      340 nets) added curve `v(B1)` to the plot pane; axis values ≈
      319,6–320,4 V over t = 4,996–5 s — waveform data present and
      plottable. DOM-verified. Note: screenshots not visually verifiable
      (no image input), verification via DOM state.
- `web/screenshots/plot-legend-remove-2026-12-12.jpeg` — 2026-12-12
      Legend click removal (user request): E2E in the browser on
      `tran-ref.asc` (`.tran 20u 10m`, reference library
      `op-ref-library.zip` = `voltage` + `res`, run duration 0.1 s) —
      net clicks added `v(1)` and `v(0)` (2 polylines + 2 legend
      entries, DOM-verified); a click on legend entry `v(1)` then
      removed that curve — remaining: curve `v(0)` + legend entry
      `v(0)`, pane stayed open, no empty placeholder (the state the
      screenshot shows). The schematic re-click toggle is covered by
      `app-root.spec.ts`. Note: screenshot not visually verifiable
      (no image input), before/after verified via DOM values.
- `web/screenshots/simdialog-copyresult-2026-12-12.jpeg` — 2026-12-12
       „Copy result" button (user request): E2E in the browser on
       `op-ref.asc` (`.op`, reference library `op-ref-library.zip`) —
       after the run the dialog footer shows „Ergebnis kopieren"
       (`[data-sim-copy]`, next to „OK", DOM-verified); the click wrote
       the report text verbatim to the clipboard (captured at
       `navigator.clipboard.writeText`: `V(1): 5 voltage` … matching
       `[data-sim-report]`), the label switched to „Kopiert" and
       reverted after 1.5 s; no console errors. The `.tran` CSV copy
       and the hidden-while-running/error states are covered by
       `app-root.spec.ts`. Note: screenshot not visually verifiable
       (no image input), verification via DOM values.
- `web/screenshots/task52-01-taskbar-done-2026-12-12.jpeg` — 2026-12-12
       Task 52 (async simulation jobs): E2E in the browser with the
       divider circuit (`teiler.asc`: V1 5 V, R1 = R2 = 1 k, 2-symbol
       Zip library `res`+`voltage`) — two runs submitted; the task bar
       (bottom right) shows „Fertig" + „Dauer: 0,0 s" with the progress
       track hidden (DOM-verified: `tb.jobs` = 2, `activeText` = „Fertig",
       `timerText` = „Dauer: 0,0 s", `progress` = undefined). Note:
       screenshot not visually verifiable (no image input), verification
       via DOM values.
- `web/screenshots/task52-02-taskbar-list-2026-12-12.jpeg` — 2026-12-12
       same session, drop-up job list open (icon toggle): rows „Auftrag 2"
       / „Auftrag 1" (newest first, each „Fertig" + „Dauer: 0,0 s" +
       „Ergebnis" button; DOM-verified incl. `listAria` = „Auftragsliste").
       Note: screenshot not visually verifiable (no image input).
- `web/screenshots/task52-03-result-tab-2026-12-12.jpeg` — 2026-12-12
       same session, result tab opened via the bar result button: tab bar
       shows the main tab „teiler.asc" + the active read-only tab
       „Ergebnis 1" (✕ present), the canvas is hidden and the result panel
       visible (DOM-verified). Panel content: snapshot schematic + hit
       layer, DATAFLAG label „5 V" (`text-anchor: middle` at (200, 174),
       net `out`), OP report „Operating Point" with the physically correct
       divider values (`V(out): 5`, `V(mid): 2.5`, `I(R1): 0.0025`, …).
       Note: screenshot not visually verifiable (no image input),
       verification via DOM values.

- `web/screenshots/task53-01-result-tab-tran-2026-12-12.png` — 2026-12-12
        Task 53 follow-up (full-page, `.tran` result tab of the divider
        circuit `teiler-tran.asc`: `.tran 0 10m`, DATAFLAG, 2-symbol Zip
        library): tab labels without UA button box (computed style
        `background-color: rgba(0, 0, 0, 0)`, `border: none`), result panel
        without horizontal scrollbar (`scrollWidth` 800 = `clientWidth`
        800), plot at the full panel width (viewBox `0 0 774 400` =
        measured `clientWidth` 774, no letterboxing), snapshot schematic
        with grab cursor + `touch-action: none` + `box-sizing:
        border-box` (no scrollbar), status bar as flex row with the docked
        task bar (left) + parse data (right). Pan/zoom verified live:
        wheel → viewport `<g>` transform `scale(1.25)` anchored at the
        cursor, drag pan 1:1, net click still toggles the `v(out)` curve.
        The `.op` sibling panel (job „Auftrag 3", plain `teiler.asc`)
        re-checked in the same session: DATAFLAG label „5 V", OP report,
        hover hint `v(out) = 5.000 V` on `pointermove`, pan/zoom transform
        — all coexist with the gesture layer. Note: screenshot not
        visually verifiable (no image input), verification via DOM values.
- `web/screenshots/task53-02-status-bar-taskbar-list-2026-12-12.png` —
        2026-12-12 same session, viewport with the drop-up job list open:
        rows „Auftrag 2 · Fertig · Dauer: 0,0 s · Ergebnis" + „Auftrag 1 ·
        Fehler"; the list is `position: absolute` (overlay, z-index 40)
        above the docked task bar; the status bar height stays constant
        (55 px measured with list open and closed). The list bottom lies
        ~12 px inside the status bar top (the task bar is vertically
        centered in the 55 px bar) — accepted as the standard dropdown
        look. Note: screenshot not visually verifiable (no image input),
        verification via DOM values.
- `web/screenshots/task54-01-splash-2026-12-13.png` — 2026-12-13
        Task 54 (splash, library loaded): version line under the claim
        `v0.1.0 · Build 2026-12-13 00:07` (`.splash-version`), footer
        `.splash-footer` with „Später" (`.splash-skip`, left) +
        „Schematic öffnen" (`.splash-primary`, right); no
        `[data-splash-setup]`, no `.splash-actions` (Task 54 items 8/9/10).
        Note: screenshot not visually verifiable (no image input),
        verification via DOM values.
- `web/screenshots/task54-02-toast-2026-12-13.png` — 2026-12-13
        Task 54 (completion toast, bottom right): heading „Ergebnis
        fertig", job line „Auftrag 3 · .tran 0 10m 0 20u"
        (`[data-toast-job]`), „Zeigen" + ✕ buttons; captured right after
        the job finished (`done` only — the later `error` run produced no
        toast, `hidden: true`). Note: not visually verifiable (no image
        input), verification via DOM values.
- `web/screenshots/task54-03-taskbar-list-2026-12-13.png` — 2026-12-13
        Task 54 (drop-up job list): rows with label „Auftrag 3" +
        analysis text „.tran 0 10m 0 20u" (`.taskbar-analysis`) + status
        „Fertig" + duration + result button (`.taskbar-row-result`);
        the task bar itself has **no** result button
        (`.taskbar-bar-result` absent, Task 54 item 5). Note: not
        visually verifiable (no image input), verification via DOM values.
- `web/screenshots/task54-04-result-tab-grid-2026-12-13.png` — 2026-12-13
        Task 54 (result tab, plan grid): `rect.plan-grid` filled with
        `url(#plan-grid-1)`, `<defs>` + `<rect>` as the **first children**
        of the viewport `<g>` (below all plan elements), grid bounds set
        from the visible viewBox; canvas hidden while the result tab is
        active (Task 54 item 1). Note: not visually verifiable (no image
        input), verification via DOM values.
- `web/screenshots/task54-05-main-tab-full-canvas-2026-12-13.png` —
        2026-12-13 Task 54 (main tab after a result tab existed):
        `.result-panels` `display: none` (computed) + `hidden`, canvas
        spans the full viewer height (rect top 61 → bottom 1201, i.e. the
        editable tab is no longer limited to the bottom half — Task 54
        item 2). Note: not visually verifiable (no image input),
        verification via DOM values.
- `web/screenshots/task54-06-running-progress-2026-12-13.png` —
        2026-12-13 Task 54 (running `.tran` job): status „Rechnet …",
        determinate progress bar (fill width `12 %`→`46 %` during the
        capture, `taskbar-progress-fill--determinate`) + fixed-width
        percent text `.taskbar-pct` („12 %" / „46 %"), **no** wall-clock
        timer (`.taskbar-timer` absent while running; the duration text
        only appears on finish, Task 54 item 3). Note: not visually
        verifiable (no image input), verification via DOM values.
- `web/screenshots/task54-07-no-library-wizard-splash-2026-12-13.png` —
        2026-12-13 Task 54 (no-library start state, after „Bibliothek
        entfernen" + reload): splash without library → `.splash-primary`
        `hidden` (no „Schematic öffnen"), no `[data-splash-setup]`, no
        `.splash-actions` (item 8); wizard auto-opens, step 1 footer
        `.wizard-footer` `display: flex; justify-content: space-between`
        with „Später" (`.wizard-skip`, left edge) + „Weiter"
        (`.wizard-primary`, right edge), both vertically centered
        (item 7). Library restored afterwards via the wizard Zip import
        (`demo-symbols.zip`, IDB `res`+`voltage` re-verified). Note: not
        visually verifiable (no image input), verification via DOM values.
- `web/screenshots/task55-01-hover-brighten-2026-12-13.jpeg` — 2026-12-13
        Task 55 (hover highlight, `.tran` result tab): pointer over the
        wire `out` hit target (`line.result-hit`) → `matches(':hover')`
        true, computed `stroke: rgb(255, 255, 255)` + `stroke-opacity:
        0.55` (brightening overlay), computed cursor `copy`. Note: not
        visually verifiable (no image input), verification via DOM values.
- `web/screenshots/task55-02-divider-resized-2026-12-13.jpeg` — 2026-12-13
        Task 55 (draggable divider): after a divider drag the plot
        re-rendered with the new height (plot `height` 400 → 300, viewBox
        `0 0 774 400` → `0 0 774 300`); DOM order plot → divider →
        schematic (`role="separator"`). Clamping verified live: drag
        beyond the bounds → height 100 (min) and 892 (panel height −
        offsetTop − 240 schematic min-height); `pointerup` ends the drag
        (further moves do nothing). Note: not visually verifiable (no
        image input), verification via DOM values.
- `web/screenshots/task55-04-panning-2026-12-13.jpeg` — 2026-12-13
        Task 55 (cursor rules, captured mid-drag): after a ≥1 px move on
        the result schematic the svg carries `panning` (computed cursor
        `grab`) and the plan panned with the pointer; a plain click
        (press + release in place) never sets the class. Space-held pan
        mode verified live (keydown → `space-pan` + computed cursor
        `grab` on schematic and hit targets, click does not toggle the
        curve, keyup removes the class) — **no separate screenshot**:
        the state differs from `task55-02` only by the cursor (not
        captured in a screenshot) and the `space-pan` class. Note: not
        visually verifiable (no image input), verification via DOM values.
- `web/screenshots/net-hover-highlight-2026-12-13.jpeg` — 2026-12-13
        Follow-up on Task 55 (whole-net hover highlight, `.tran` result
        tab): `teiler-tran.asc` (voltage divider; library re-imported via
        the wizard zip `demo-symbols.zip` → `res` + `voltage`) loaded,
        `.tran 0 10m 0 20u` run to „Ergebnis fertig", result tab opened
        from the taskbar; `pointerover` on the first segment of net `0`
        (wire (160,256)–(160,376)) → `[data-result-net-highlight]` holds
        **all** targets of the net: both wire segments ((160,256)–(160,376)
        and (160,376)–(256,376)) as `<line>` (`stroke #FFFFFF`,
        `stroke-opacity 0.5`, `stroke-width 3`, round caps) plus the FLAG
        disc (`circle cx 200 cy 376 r 8`, `fill #FFFFFF`, `fill-opacity
        0.18`), all `pointer-events: none`. Verified live: moving within
        the net (segment 1 → 2) keeps the layer; `pointerout` with the
        related target inside the hit layer does not clear; `pointerout`
        to the outside clears (0 children). The `v(out)` curve (net click)
        is visible in the plot; all highlights lie inside the viewport
        (y 636–1003 of 1242). Note: not visually verifiable (no image
        input), verification via DOM values.
- `web/screenshots/divider-margin-drag-2026-12-13.jpeg` — 2026-12-13
        User follow-up (divider redesign + working drag + main-tab
        cursor): `teiler-tran.asc` (library via wizard zip
        `demo-symbols.zip`), `.tran 0 10m 0 20u` run, result tab opened;
        the divider was dragged down (plot height 400 → 508). New
        layout verified live via DOM: plot `flex: none` — rendered
        height = `height` attribute (400 px initial, 508 px after the
        drag; formerly the flex-compressed plot made the drag invisible:
        attribute 400 but rendered 218 px and **shrinking** when dragging
        down); divider = single 16 px margin-like area (no line, negative
        vertical margins cancel the panel row gap → 0 px gaps plot →
        divider → schematic); schematic `flex: 1 1 0` fills the rest
        (708 px, min 240 px); drag cases: up → 131 px, min clamp 100 px,
        max clamp 892 px (schematic exactly 240 px), `pointerup` ends the
        drag. Main tab (`<ws-canvas>`) cursor verified live: idle
        `default`; plain click never changes it; first ≥ 1 px move →
        `grab` (class `panning`); 0.9 px move stays `default`; pointerup
        back to `default`. Note: not visually verifiable (no image
        input), verification via DOM values.

- `web/screenshots/plot-rectselect-zoom-2026-12-13.jpeg` — 2026-12-13
        User request (plot zoom/pan/units): `rc-demo.asc` (synthetic RC
        circuit — V1 5 V, R1 1k, C1 1µ, nets `Vcc`/`Vmid`/`0`; library
        `lumex-symbols.zip` with 8 symbols), `.tran 0 5 4995m` run,
        result tab opened, nets Vcc + Vmid clicked; rect select (30–65 %
        of the plot width) zoomed into the selection: x-axis re-ticked
        to 1.4…3.0 ms step 0.2 (adaptive ticks over the visible range),
        y-axis 4.8/5/5.2, units `ms` + `V` kept; double-click resets to
        the full range (verified: ticks back to 0…4.5 ms / 4.6…5.4).
        Space-pan verified live (keydown → `space-pan` + grab cursor,
        drag pans, keyup removes the class) — no separate screenshot
        (state differs only by class/cursor). Note: not visually
        verifiable (no image input), verification via DOM values.
- `web/screenshots/plot-degenerate-fix-2026-12-13.jpeg` — 2026-12-13
        Bugfix (found during the plot-zoom GUI verification): near-
        degenerate y range — v(Vcc)/v(Vmid) flat at 5 V (transient
        starts at the operating point; span 0 or solver noise ≤ 1e-14);
        before the fix the noise-wide range stretched over the whole
        plot and every y tick label rounded to "5". After the fix
        (`span <= 1e-9 × max(|min|,|max|,1)` → centered ±0.5): y-axis
        4.6/4.8/5/5.2/5.4, both curves flat at mid height (5 V), x-axis
        0…4.5 ms (rebased at the first stamp 4.995 s), units `ms` + `V`
        — full-range state after the double-click reset. Note: not
        visually verifiable (no image input), verification via DOM
        values.
- `web/screenshots/plot-units-taskbar-2026-12-13.jpeg` — 2026-12-13
        User follow-up (mouse-wheel zoom + pan direction + units on the
        tick numbers + taskbar scrollbar): `rc-demo.asc` (synthetic RC
        circuit — V1 5 V, R1 1k, C1 1µ, nets `Vcc`/`Vmid`/`0`; library
        `lumex-symbols.zip`, 8 symbols), `.tran 0 5 4995m` run, result tab
        opened, nets Vcc + Vmid clicked; the viewport shows the result plot
        (base view after the double-click reset) and the taskbar drop-up
        list. Units on ticks verified live: y ticks `4.6 V … 5.4 V`, x
        ticks `0 ms … 4.5 ms`, no `[data-plot-units]` group. Wheel zoom
        verified live: `deltaY -600` (pixel mode) at the plot-area centre
        zoomed both axes cursor-centred (y 4.8…5.2 V, x 1.6…3.4 ms),
        `defaultPrevented` true, double-click restored the base range.
        Vertical pan verified live: Space → `space-pan`, 60 px down-drag →
        `panning`, `yMin` 4.6→4.8 / `yMax` 5.4→5.6 (content follows the
        pointer), x unchanged, keyup clears the class. Taskbar list verified
        live: `scrollWidth 360 == clientWidth 360` (no horizontal
        scrollbar), `.taskbar-analysis` shrinks with an ellipsis. Note: not
        visually verifiable (no image input), verification via DOM values.
- `web/screenshots/plot-clip-chunks-2026-12-13.jpeg` — 2026-12-13
        Bugfix (clipped chunks) + user request (middle-button pan):
        `sine-demo.asc` (synthetic sine circuit — V1 `SINE(0 5 1k)`,
        R1 1k, net `OUT`; library `lumex-symbols.zip`, 8 symbols),
        `.tran 0 2m 0 1u` run, result tab opened, net OUT clicked →
        `v(OUT)` (±5 V, 1 kHz). Rect-select zoom into the y band at
        the +5 V peak (ticks 4.4…5 V): `v(OUT)` renders as **two
        separate `<polyline>` chunks** (160 points / 64 px span each —
        the sine leaves and re-enters the band at the two peaks);
        before the fix one polyline connected the chunks across the
        clipped region. Middle-button pan verified live: pointerdown
        `button: 1` **without Space** → `defaultPrevented` true (no
        auto-scroll), `panning` class during the 60 px drag, x ticks
        shifted 0.2…1 ms → 0…0.8 ms (content follows the pointer),
        class cleared on release, both chunks still drawn. Note: not
        visually verifiable (no image input), verification via DOM
        values.
- `web/screenshots/plot-yunits-aspect-axiszoom-2026-12-13.jpeg` —
        2026-12-13 User follow-up (y-unit scaling + aspect-locked
        rect-select + axis-region wheel): `sine-demo.asc` (synthetic
        sine circuit — V1 `SINE(0 5 1k)`, R1 1k, net `OUT`; library
        `lumex-symbols.zip`, 8 symbols), `.tran 0 2m 0 1u` run, result
        tab opened, net OUT clicked → `v(OUT)` (±5 V, 1 kHz, 0…2 ms).
        30 px rect-select at the plot centre (y = 0) → overlay
        29.92×14.06 px (aspect-locked, plotW/plotH ≈ 2.128), release
        zooms into the band −0.45…0 V → y ticks render **mV**
        (`-400 mV`…`0 mV`, zero tick snapped — no float-drift noise),
        x ticks `1000 µs`…`1080 µs`. Wheel over the y-axis strip
        (clientX < left margin) scaled only y (x labels unchanged);
        over the x-axis strip (clientY > bottom margin) only x.
        Right-button press during a running select drag removed the
        overlay and the release zoomed nothing (view unchanged). Note:
        not visually verifiable (no image input), verification via DOM
        values.
- `web/screenshots/plot-gestures-zeroline-2026-12-13.jpeg` —
        2026-12-13 Task 57 (unified gesture model + 0 V line +
        divider without rescale): `sine-demo.asc` (synthetic sine
        circuit — V1 `SINE(0 5 1k)`, R1 1k, `.tran 1u 5m`; library
        `sym.zip`, 60 symbols), job „Fertig", net 1 clicked →
        `v(1)` curve + dashed 0 V line (`6 4` dash, grid color, full
        plot width, centered at y = 192; DOM order grid → zero →
        axes). Left drag pans 1:1 with the pointer (content follows,
        `panning` → `grab` cursor), double-click resets to the full
        range; middle drag rect-zooms into the spanned region
        (`rect-drag` → `crosshair`, overlay during the drag, removed
        on release); a purely horizontal middle drag (degenerate)
        zooms nothing and shows no overlay; wheel zooms both axes
        clamped to the full data range (zoom-out from the full range
        = no-op); wheel over the y-axis strip scales only y beyond
        the data range (−4…4 V → −10…10 V ticks), over the x-axis
        strip stays clamped; right-click during a running rect drag
        removes the overlay and the release zooms nothing; divider
        drag re-renders the plot at the new height (400 → 350 →
        254 px) while the schematic keeps its frozen height (inline
        `flex` + 1435 px, viewBox unchanged — no rescale) clipped by
        `.result-schematic-area`; net hover cursor `copy`, divider
        `row-resize`; Space is a no-op (pan mode removed);
        schematic middle-drag rect-zoom + right-click cancel verified
        (zoom transform applied, cancel keeps it). Note: not
        visually verifiable (no image input), verification via DOM
        values.

- Gesture-model follow-up 2026-12-13 (5 points: raw-rect zoom on all
        three views + uniform wheel factor + y-free plot region) —
        **DOM-based verification, no screenshot taken**: `rc-sine.asc`
        (V1 `SINE(0 5 100)` + R1 1k, `.tran 0 10m`; library `sym.zip`,
        60 symbols), job „Fertig", net 1 clicked → `v(1)` sine;
        plot middle-drag rect zoom (overlay `[data-plot-selection]`,
        `rect-drag` class, release view = the rect's data range
        clamped to the full range, overlay removed on release);
        result-schematic middle-drag rect zoom (`[data-result-selection]`,
        release `translate(-1803.6 -1147.4) scale(9.93)` = contain fit
        `min(136/13.7, 163/9.13)`, rect centered); ws-canvas middle-drag
        rect zoom (`[data-canvas-selection]`, `rect-drag` class,
        release `translate(-1346 -653.3) scale(8)`, `canvas-zoom`
        fired with k = 8); wheel zoom-in uniform (x span 10 ms → 6 ms),
        double-click reset. The then-verified x-side zoom-out wall
        (zoom-out from the full range = no-op) was superseded the same
        day — see the next entry.
- `web/screenshots/plot-grid-clip-2026-12-13.jpeg` —
        2026-12-13 user follow-up (unbounded zoom-out + grid stops at
        the data range): `rc-sine.asc` (V1 `SINE(0 5 100)` + R1 1k,
        `.tran 0 10m`; library `sym.zip`, 60 symbols), job „Fertig",
        net 1 clicked → `v(1)` sine (0…10 ms). Three plot-region
        wheel-down steps (factor ~2.46 each) zoomed **past the data
        range** (x ticks −60…80 ms): the grid `<g>` carries
        `clip-path: url(#plot-grid-clip-N)` (unique id per plot,
        module counter) and its `<clipPath>` rect starts exactly at
        the „0 ms" tick (x = 369.02) with the width of the 10 ms data
        span (46.91 px = 10 ms × 4.69 px/ms) — the background grid
        stops at the data boundary while the axes/labels keep their
        full visible range. Wheel zoom-in + double-click reset
        verified beforehand; y was already free. Note: the screenshot
        could not be visually inspected (no image input); the clip
        geometry was verified via DOM values.
- `web/screenshots/rect-zoom-letterbox-2026-12-13.jpeg` — bugfix
        2026-12-13 (main-tab label + rect-zoom visible fit), live at
        `localhost:8080` with `rc-sine.asc` (V1 `SINE(0 5 100)` + R1
        1k + C1 1µ, `.tran 0 10m`; library `sym.zip`): (1) after the
        `.asc` load the main tab `.tab-label` reads **`rc-sine.asc`**
        immediately (before the fix it kept the „Plan" fallback); also
        verified after a reload (the app restores the last file).
        (2) Result tab (`.tran`), **letterbox state** — schematic
        element 784×716 px (aspect 1.095) vs viewBox `70 143 228 267`
        (aspect 0.854): a middle-drag rect zoom released
        `translate(-212.177 -201.800) scale(1.9545)` — **exactly** the
        visible-fit math (`vis` = 292.36×267 from
        `visibleViewBox`), while the old raw-viewBox fit would have
        given `scale(1.5243)` + `translate(-124.97 -96.51)` (28 % lower
        zoom, offset center = the reported "springt die Zoomstufe /
        falscher Aspect Ratio"). Also verified **after a divider drag**
        (plot height 400 → 284 px, schematic frozen at 916 px, then
        438 px): the rect-zoom release there matches the visible-fit
        math exactly (`scale(1.9557)`, `translate(-204.42 -156.85)`).
        Note: the screenshot could not be visually inspected (no image
        input); the transforms above were read from the DOM and
        recomputed independently.
- `web/screenshots/divider-freeze-rectzoom-2026-12-13.jpeg` — bugfixes
        2026-12-13 (divider freeze order + clip-aware rect-zoom), live
        at `localhost:8080` with `rc-sine.asc` (V1 `SINE(0 5 100)` + R1
        1k + C1 1µ, `.tran 0 10m`; library `sym.zip`, 60 symbols):
        (1) **divider drag, no zoom jump** — baseline svg 784×716 px,
        viewBox `134 79 216 331`, CTM 2.1571; the first `pointermove`
        froze `style.height: 714px` (`flex: 0 0 auto`) — the **stretched**
        height — and the CTM stayed 2.1511 (712/331, content height)
        through the whole drag (+40/+100/+200 px, plot 400 → 604 px);
        before the fix the same drag froze 1198 px (the inflated
        intrinsic-aspect height) and the CTM jumped to 3.6133 (the
        reported "Plan springt auf vergrößerte Zoomstufe"). (2)
        **clip-aware rect-zoom** in the dragged state (svg 714 px in a
        512 px clip wrapper): a middle-drag rect (120×100 px at the
        visible-area top) released `scale(5.1057)` — the **clipped**
        fit (`vis.h` 237.4 from the 512 px band; the unclipped fit
        would give 6.515) — and the rect world-center landed at the
        **visible-area center** (error 0.13 viewBox units ≈ the 2 px
        svg border; the old full-svg frame would have been off by 46.8
        units into the hidden lower part). Note: the screenshot could
        not be visually inspected (no image input); all numbers above
        were read from the DOM (CTM, `style.height`, transform, world
        points) and recomputed independently.
- `web/screenshots/gh-pages-live-013-2026-12-13.jpeg` — deployment
        0.1.3 live on GitHub Pages: splash version line reads
        **`v0.1.3 · Build 2026-12-13 18:21`** (read from the DOM of
        the live page). Independently verified: the served
        `build/index.esm.js` contains the 0.1.3 build info and
        `.nojekyll` answers 200. Note: the screenshot could not be
        visually inspected (no image input).
- `web/screenshots/task56-result-panel-2026-12-13.jpeg` — Task 56
        (Stencil components: tab bar / plot host / result panel +
        divider), live at `localhost:8080` with `tmp/tran-ref.asc`
        (V1 5 V + R1 1k, `.tran 20u 10m`; library
        `webspice-task56-symbols.zip`, 3 symbols): `.tran` run via
        toolbar „Simulation → Analyse starten", result tab opened via
        taskbar „Ergebnis", net `1` clicked → the `<ws-result-panel>`
        shows the tab bar (`tran-ref.asc` + `Ergebnis 1`), the
        `<ws-plot>` with the curve (y-ticks 4.6–5.4 V, x-ticks 0–6 ms
        in `[data-plot-labels]`), the `[data-result-divider]` at
        y ≈ 469 px (plot svg 784×400 px, schematic 784×708 px below
        it). Panel shadow children in order `<ws-plot>` +
        `[data-result-divider]` + `.result-schematic-area` (DOM).
        Note: not visually verifiable (no image input), verification
        via DOM values.
- `web/screenshots/task56-context-menu-plot-2026-12-13.jpeg` —
        Task 56, the `<ws-context-menu>` open on the plot: right-click
        (synthetic `contextmenu` at 45 %/40 % of the plot svg) opens
        the menu (inside the `<ws-plot>` shadow) with the single entry
        „Zoom to fit view" at (360 px, 229 px) — inside the 800×1242
        viewport. End-to-end (DOM): wheel zoom re-ticks the visible
        range (4.8–5.1 V / 3–4.5 ms), right-click → menu → select →
        menu closes and the ticks return to the base view (identical
        tick list); Escape closes the menu. The menu div lands one
        animation frame after the event (the Stencil lazy `@Method`
        proxy defers `openAt` by a frame — imperceptible in use).
        Note: not visually verifiable (no image input), verification
        via DOM values.
- `web/screenshots/task56-context-menu-schematic-2026-12-13.jpeg` —
        Task 56, the `<ws-context-menu>` open on the **result-panel
        schematic**: right-click on `[data-result-schematic]` opens
        the menu (in the panel shadow) with „Zoom to fit view" at
        (400 px, 554 px), fully inside the 800×1242 viewport (clamp
        not needed). Selecting the entry calls `resetView()` (the
        viewport `<g>` gets `translate(0 0) scale(1)`) and closes the
        menu; after a completed pan the menu still opens (verified:
        the one-shot `rightClickCancel()` flag stays unset when the
        pan ended cleanly). Note: not visually verifiable (no image
        input), verification via DOM values.
- `web/screenshots/task56-divider-drag-2026-12-13.jpeg` — Task 56,
        the **divider-drag state** in `<ws-result-panel>`: after a
        pointer drag up, the plot svg shrank 400 → **160 px**
        (`<ws-plot>` `height` prop 160), the divider moved to
        y ≈ 229 px, and the schematic **froze without rescale**
        (`flex: 0 0 auto`, inline height 706 px — the clip wrapper
        keeps the plan scale). Note: not visually verifiable (no
        image input), verification via DOM values.
- `web/screenshots/divider-height-follows-2026-12-13.jpeg` — 2026-12-13
        User report (divider): **the plan height follows the divider**
        (supersedes the freeze/no-rescale rule). Live at
        `localhost:8080`, `tmp/tran-ref.asc`, `.tran` result panel:
        after dragging the divider DOWN (y 553 → 700) the plot grew
        400 → 547 px and the schematic shrank 624 → **477 px**; after
        dragging UP (y → 300) the plot clamped at 147 px and the
        schematic grew to **877 px** — the schematic bottom equals the
        wrapper bottom (**gap 0 px**, no empty band). The schematic
        svg carried **no inline `flex`/`height`** at any point (CSS
        `flex: 1 1 0` follows the wrapper; the plan rescales via
        `xMidYMid meet`, viewBox unchanged `14 -50 112 274`). The
        screenshot shows the mid state (plot 307 px, divider y ≈ 460,
        schematic 717 px). Note: not visually verifiable (no image
        input), verification via DOM values.
- `web/screenshots/tran-op-dataflag-labels-2026-12-13.jpeg` — 2026-12-13
        User request (`.tran` operating-point display): the `.tran`
        result tab carries `[data-result-labels]` with the operating
        point values. Live at `localhost:8080`, `tmp/tran-ref.asc`
        (V1 5 V + R1 1 k, `.tran 20u 10m`, `DATAFLAG 80 116
        "round($*10)/10"`), `.tran` result panel: the DATAFLAG label
        on net `1` shows **`5 V`** — the t = 0 (op) sample; the panel
        carries plot + divider + schematic, no `[data-sim-report]`
        (the report stays `.op`-only). The t=0-vs-last distinction is
        covered by the unit tests (`app-root.spec.ts`: t=0 sample 5 V
        → `5 V` instead of the last point 2.501 V → `2.5 V`; no t=0
        dump → `???`). Note: not visually verifiable (no image
        input), verification via DOM values.
- `web/screenshots/context-menu-zoom-fit-2026-12-13.jpeg` —
        2026-12-13 user report (context menu broken): the **main
        plan** (zoomed, `scale(1.35)`) with the open context menu
        („Zoom to fit view"). Live at `localhost:8080`,
        `tmp/tran-ref.asc`, all three surfaces verified with
        retargeting-faithful events (composed `pointerdown`,
        document-level target = `<app-root>` — the real-mouse
        condition that broke the menu before): (1) **main plan** —
        `contextmenu` opens the hosted menu (the component had no
        handler at all before), selecting the entry applies the
        `fitView()` transform (content fit, equal to a direct
        `fitView()` call); (2) **result schematic** — zoomed
        (`scale(1.25)`) → menu → entry click → `translate(0 0)
        scale(1)` (initial view); (3) **plot** — zoomed → menu →
        entry click → the x ticks return to the full range (0…5 ms).
        In all three the menu stayed open through the item's
        pointerdown (the retargeting bug closed it before the
        `click`). Note: not visually verifiable (no image input),
        verification via DOM values (transforms, tick texts, menu
        state).

- `web/screenshots/object-selection-multi-2026-12-13.jpeg` — object
  selection (2026-12-13 user request), real browser (Chromium via the
  in-app browser) with `tests/fixtures/resistor-bridge.asc` loaded: R1
  symbol + `.tran 10m` directive Ctrl+clicked → both elements glow
  (`sel-glow`), ONE dashed white low-opacity rect spans the union bbox,
  status-bar center „Ausgewählt: 2 Objekte"; a plain click selects only
  that element („Ausgewählt: R1"), a click on empty space clears
  (glow/rect/status gone). Note: not visually verifiable (no image
  input), verification via DOM values (`sel-glow` classes,
  `[data-canvas-sel-rect]` attributes, `.status-selection` text).
  **Superseded in part by 0.2.13** (union rect removed — glow is the
  only feedback; the click/selection semantics are unchanged).

- `web/screenshots/selection-bbox-click-2026-12-13.jpeg` — object
  selection bugfix (2026-12-13 user report), real browser (Chromium via
  the in-app browser) with `tests/fixtures/resistor-bridge.asc` loaded,
  R1 selected by a click **8 px inside its bbox corner, off any stroke**:
  the dashed rect's client box equals the symbol's client box expanded by
  exactly the pad (41.4 px = `SEL_RECT_PAD` 6 × scale on every side —
  the rect sits ON the symbol, the old `getBBox` bug had placed it near
  the origin), glow on R1, status „Ausgewählt: R1"; a click on empty
  space cleared first (glow/rect/status gone). Note: not visually
  verifiable (no image input), verification via DOM values
  (`getBoundingClientRect` of symbol vs. rect, `sel-glow`,
  `.status-selection`). **Superseded by 0.2.13** (the union rect was
  removed; the world-space hit test is unchanged).

- `web/screenshots/selection-glow-warm-2026-12-13.jpeg` — selection
  glow color (2026-12-13 user request), real browser (Chromium via the
  in-app browser) with `tests/fixtures/resistor-bridge.asc` loaded, R1
  selected: `getComputedStyle` of the glowing symbol returns exactly the
  four requested layers (`rgb(255,240,210)` 1 px → `rgb(255,165,50)` 3 px
  → `rgba(255,120,15,.95)` 7 px → `rgba(240,90,0,.75)` 16 px), status
  „Ausgewählt: R1", union rect present (removed in 0.2.13 — the glow layers are unchanged). Note: not visually verifiable
  (no image input), verification via computed style values.

- `web/screenshots/simcmd-context-menu-2026-12-13.jpeg` — Task 58,
  real browser (Chromium via the in-app browser) with a synthetic
  schematic (`tmp/simcmd-ref.asc`, `!.tran 20u 10m` + `!.op`):
  right-click on the `.tran` directive → context menu with
  „Zoom to fit view" + „Bearbeiten…" (DOM-verified: menu entries).
  Note: not visually verifiable (no image input), verification via DOM
  values (menu item labels).

- `web/screenshots/simcmd-dialog-tran-2026-12-13.jpeg` — Task 58,
  „Edit Simulation Command" opened from that menu: Transient tab
  active, `Stop time` = `10m`, text field regenerated to
  `.tran 0 10m`, `OK` enabled (DOM-verified: field/text values).

- `web/screenshots/simcmd-ok-updated-2026-12-13.jpeg` — Task 58,
  `Stop time` changed to `5m` (text regenerated to `.tran 0 5m`) +
  `OK`: dialog closed, the directive re-rendered in place as
  `.tran 0 5m` (DOM-verified: `[data-directive]` texts).

- `web/screenshots/simcmd-tab-size-stable-tran-2026-12-13.jpeg` +
  `web/screenshots/simcmd-tab-size-stable-op-2026-12-13.jpeg` — Task 58
  follow-up (constant dialog size), real browser (Chromium via the
  in-app browser) with the same synthetic schematic: the dialog card on
  the `Transient` tab and on the `DC op pnt` tab — `.card`
  `getBoundingClientRect()` identical on both tabs (727.1 × 526 px, same
  top/left; also after switching back). The inactive page is
  `visibility: hidden` (computed style verified), the `hidden` attribute
  toggles as before. Note: not visually verifiable (no image input),
  verification via DOM-measured card rects + computed visibility.

- `web/screenshots/task59-symbol-drag-2026-12-13.png` — Task 59
  (symbol drag), real browser (Chromium via the in-app browser) with
  `sym/res.asy` injected as a session override + a synthetic
  `drag59.asc` (`res` at (224,96), two wires on the pins): a click
  selected the symbol (status „Ausgewählt: R1"), then a synthetic drag
  (+80/+60 client px): during the drag the symbol `<g>` carried
  `translate(18 13.5) translate(224 96)` (live DOM delta) and both
  wire ends followed; after the armed release (commit) the symbol sat
  at `translate(242 109.5)`, wire0 ran (258,125.5)–(160,112), wire1
  (258,205.5)–(320,192) — the attached ends exactly on the new pin
  positions, the free ends unchanged, the selection cleared
  (re-render). The screenshot shows the final state (splash still
  reads v0.2.8, taken before the version bump). Note: not visually
  verifiable (no image input), verification via DOM values (transforms,
  wire `x1/y1/x2/y2`, status text).
- `web/screenshots/task59-drag-bbox-fix-2026-12-13.png` — Task 59
  follow-up (drag hit test), real browser (Chromium via the in-app
  browser), same setup as above: after selecting R1, a drag started
  with the press target on the **SVG** (the symbol's empty middle, not
  on a stroke): the drag armed (`symbol-drag` cursor), the symbol
  followed live (`translate(18 13.5) translate(224 96)`) with both wire
  ends, and the **viewport transform stayed `translate(0 0) scale(1)`**
  (no pan); after the release the symbol sat at `translate(242 109.5)`,
  the attached wire ends on the new pins (258, 125.5) / (258, 205.5).
  Note: not visually verifiable (no image input), verification via DOM
  values (symbol transform, wire coords, viewport transform).
- Task 59 follow-up (orthogonal rerouting + selection survives the
  commit, 2026-12-13): **no screenshot captured** — the in-app browser
  reported „needs a visible tab" at verification time (desktop window
  not visible), so this round has DOM-based verification only. Same
  setup (`res` + two wires): select R1 → drag +80/+60 with the press on
  the SVG → during the drag both attached wires rerouted orthogonally
  live (`256,124 160,124 160,112` / `256,204 320,204 320,192`, elbows
  at the fixed-end x), viewport transform stayed `translate(0 0)
  scale(1)`; after the release the symbol sat at `translate(240, 108)`,
  the wires kept their orthogonal `<polyline>` points, and the
  **selection survived** (`sel-glow` back on, status „Ausgewählt: R1").

- `web/screenshots/rubber-band-selection-0.2.12.jpeg` — rubber-band
  selection (user request 2026-12-13), real browser (Chromium via the
  in-app browser): `sym/res.asy` injected + synthetic `band.asc` (two
  `res` at (40,40)/(140,40) + one wire). Ctrl+left press on empty
  space did not pan; the armed drag drew the dashed overlay and
  live-highlighted only the intersected symbol (`sel-preview` on R27,
  not R28); growing the rect over both symbols previewed both; the
  release **replaced** the selection (`sel-glow` on R27+R28, preview
  classes gone, overlay gone, union rect `[data-canvas-sel-rect]`
  present, status „Ausgewählt: 2 Objekte"). The screenshot shows the
  final state (both symbols selected). Note: not visually verifiable
  (no image input), verification via DOM values (classes, overlay
  attrs, status text). **Superseded by 0.2.13** (replace → additive,
  `sel-preview` → `sel-glow`, union rect removed).
- `web/screenshots/rubber-band-additive-0.2.13.jpeg` — rubber-band
  follow-up (2026-12-13), real browser (Chromium via the in-app
  browser): `sym/res.asy` injected + synthetic `band.asc` (two `res`
  R27/R28 + one TEXT „Hello"). A = R27 plain click, B = R28
  Ctrl+click → both glowed; Ctrl+drag a rect over B+C (R28 + Hello,
  not covering A): **during the drag** (before mouse-up) the glow was
  the union — A kept its glow, B and C joined with the real selection
  glow `sel-glow` (the screenshot shows exactly this drag state); the
  release kept the union (A, B, C all `sel-glow`, overlay gone, no
  `[data-canvas-sel-rect]` anywhere, status „Ausgewählt: 3 Objekte").
  Note: not visually verifiable (no image input), verification via DOM
  values (classes, overlay attrs, status text).

### Limitations
- `.asy`: no `SYMKEY`-/parameter binding (window slots are all
  **parsed**, only {0,3,39} are rendered — see „Symbol Corpora"),
  no `DRAW` variants, no `.lib`/`.inc`
- no multi-page (SHEET > 1), no hover/click interaction, no
  netlist **export** (the netlist generation from Task 33 is only
  an internal step of the `.op` simulation, not a user-facing feature)
- web symbol library (Task 15): no Zip64, no encrypted zips, no
  data descriptor special cases (unsupported entries = skipped + counted);
- directory import only where `window.showDirectoryPicker` exists
- library window (Task 27): v1 = only list + search + preview —
  no per-symbol export/deletion (management stays in the
  settings window); archive: no zip export
  (re-packaging of the `raw` texts), multiple archive drop = only the
  first file

## Required test cases
**From Task 01**
- `parse_bytes(b"")` → empty `Schematic`
- Content consisting only of whitespace → empty `Schematic`
- Unknown token in any line → kept raw (`Symbol.extras` in the symbol
  scope, otherwise `Schematic.extras`), no error
- CRLF ≡ LF (same parser result)
- Tab-separated arguments ≡ space-separated
- Non-UTF-8 input (e. g. cp1252 `0xB5` = µ in `10µ`) → Windows-1252 decoding,
  parsing continues without error (lossless; undefined cp1252 bytes
  0x81/0x8D/0x8F/0x90/0x9D → C1 control characters)
- `Display` of all line-related error variants contains `line <n>`

**From Task 02**
- `VERSION 4` → `version = Some("4")`; `VERSION 4.1` → `Some("4.1")`
- `SHEET 1 880 680` → `sheet = Some(Sheet { page: 1, width: 880, height: 680 })`
- `WIRE 160 96 224 96` → `wires` contains the correct value
- `FLAG 160 96 0` → `flags` contains `name == "0"` (ground)
- `BUSTAP 160 96` → point in `bustaps`
- Mixed file with all 5 tokens → all fields filled
- Error cases (each with line number): `VERSION a b` → `UnexpectedToken`;
  `SHEET 1 880` → `MissingField`; `SHEET 0 …` / negative width/height →
  `InvalidNumber`; `WIRE 1 2 abc 4` → `InvalidNumber`;
  `FLAG 1 2 net extra` → `UnexpectedToken`

**From Task 03**
- SYMBOL + 3× SYMATTR (`InstName`, `Value`, `SpiceLine`) → attribute map correct
- Two consecutive symbols → attributes do not mix
- SYMBOL without attributes → empty map
- SYMBOL as the last line → EOF flush works
- `SYMATTR` without an active SYMBOL → `OrphanedSymAttr` (with line number)
- SYMATTR value with spaces → verbatim (inner ones remain)
- SYMBOL with 3 or 5 successors → `MissingField` / `UnexpectedToken`
- Orientation `R45` → `InvalidToken`; all 8 valid tokens parse
- Duplicated SYMATTR keys → last value wins

**From Task 04**
- `!` directive (e. g. `!.tran 10m`) → `is_command == true`, text verbatim
- `;` comment → `is_command == false`
- Free text without a prefix → `is_command == false`
- Multiple spaces in the content are preserved
- All three alignment tokens (`Left`/`Center`/`Right`)
- `size` or `content` missing → `MissingField` with line number
- Invalid `align` (`top`) → `InvalidToken`
- A TEXT line after an open SYMBOL closes the symbol

**From Task 05**
- All 4 primitives × all 4 styles (16 cases, check fields exactly)
- ARC with 7 successors → `MissingField` with line number;
  `LINE`/`RECTANGLE`/`CIRCLE`/`ARC` with exactly one numeric trailing flag →
  `flag` set; ≥ 2 additional tokens → `UnexpectedToken`
- Invalid style (`DottedD`) → `InvalidToken`
- Negative coordinates are accepted (syntax check only)
- A graphic line after an open SYMBOL closes the symbol

**From Task 06**
- UTF-8 BOM at the start of the file → ignored (parsing continues normally)
- File with only a BOM → empty schematic
- Umlauts/special characters in TEXT and FLAG contents are preserved
- Empty file → empty schematic; a very long line (~100k characters) parses
  without hanging
- Integration: every fixture from `tests/fixtures/*.asc` parses via `parse_file`
  with the expected structures
- Error fixtures → exact error variant with the expected line number

**Bugfix 2026-11-12 (`WINDOW` / unknown tokens)**
- `SYMBOL` + `WINDOW` + `SYMATTR` (order of real files) → the
  `SYMATTR` line belongs to the symbol; `Symbol.windows` contains the
  `WINDOW` entries
- Unknown token (e. g. `IOPIN`, `DATAFLAG`) between `SYMBOL` and
  `SYMATTR` → no error, no `OrphanedSymAttr`, line kept raw in
  `Symbol.extras`
- Unknown line without an open symbol → kept raw in `Schematic.extras`
- Deformed `WINDOW` line (wrong argument count) → kept raw in
  `Symbol.extras`, no error

**From Task 09 (`.asy` symbols)**
- Synthetic `.asy`: `Version`, `SYMBOLTYPE CELL`/`BLOCK`, `SYMATTR`,
  `WINDOW` (`<index> <x> <y> <just> <n>`, e. g. `0 31 40 Left 2`),
  `LINE`/`RECTANGLE`/`CIRCLE`/`ARC`
  (styles `Normal` + `Wide` → `LineStyle::Bold`), `TEXT` (content with
  spaces), `PIN` (with and without name, including `+`/`-`), `PINATTR`
  chain (last one wins) → `AsySymbol` with exactly the expected fields
- Missing `Version` line (first non-empty line) → `MissingVersion`,
  empty file → `line 1`
- `PINATTR` without a preceding `PIN` (e. g. line 5) →
  `OrphanedPinAttr { line: 5 }`
- `SYMBOLTYPE GURU` → `InvalidToken`; `WINDOW 0 1 2 Left` (4 arguments)
  → `MissingField`; `WINDOW 0 1 2 Left 2 3` (6) → `UnexpectedToken`;
  `WINDOW 0 x 2 Left 1` → `InvalidNumber`; `PIN` with 3 arguments →
  `MissingField`; `LINE Normal 1 2` → `MissingField`;
  `Dotted`/`Dashed` style → `InvalidToken`
- UTF-8 BOM at the start of the file → ignored; unknown lines → silently
  ignored
- Case-insensitive keywords: `line normal …`, `symattr …` parse
- Integration (hermetic since Task 16): inline synthetic `.asy` contents
  in `tests/integration.rs` — `res`, `cap`, `diode`, `npn`, `pot`,
  `pot_log`, `opamp`, `EuropeanPolcap`, `EuropeanResistor` (each one
  minimal content with exactly the features under test, no fixture files,
  AGENTS.md §Testing) via `parse_asy_bytes`; `asy_to_json` → expected JSON
- Web renderer: orientation transform per token — `R0` → no additional
  transform, `R90` → `rotate(90)`, `R180` → `rotate(180)`,
  `R270` → `rotate(270)`, `M0` → `scale(-1 1)`, `M90` →
  `rotate(-90) scale(-1 1)`, `M180` → `rotate(-180) scale(-1 1)`,
  `M270` → `rotate(-270) scale(-1 1)`; the same transform for the
  resolved `.asy` symbol and the fallback box
- GUI: `web/screenshots/symbols-asy.png` — real `.asy` geometry for
  R/C/op-amp + fallback box for a missing symbol

**From Task 10 (Web renderer, `render.spec.ts`)**
- Upright text: text wrapper (Value/InstName, `.asy` text, fallback label)
  at all 8 orientations — counter-rotation strings: `R0` → none,
  `R90` → `rotate(-90)`, `R180` → `rotate(-180)`, `R270` →
  `rotate(-270)`, `M0` → `scale(-1 1)`, `M90` → `matrix(0 1 1 0 0 0)`,
  `M180` → `scale(1 -1)`, `M270` → `matrix(0 -1 -1 0 0 0)`; vertical
  `V` texts combine counter-rotation + `rotate(-90)`;
  **Acceptance:** `M180` potentiometer (MID) → text transforms contain
  neither `180` nor `scale(-1 …)` (free of mirroring)
- Config: ad-hoc `RenderConfig` changes the corresponding
  SVG attributes — `fontFamily`, `fontSize`, `fontBold` (font-weight),
  `wireColor`/`penThickness`, `symbolColor`, `textColor`,
  `netlabelColor`, `pinColor`, `gridPointSize` (junction-square
  edge length), `gridPointColor`, `unconnectedPinColor`, toggles
- `.asc` `TEXT` size rule: size 4 → clearly larger, size 2 → clearly
  smaller than the component label (rule `fontSize·size/3`, 1 decimal)
- Ground symbol for `FLAG 0` (bar + 3 decreasing bars, `symbolColor`,
  viewBox +18 LE at the bottom); other `FLAG` names → netlabel text
  (`netlabelColor`)
- Grid points (Task 11): only junctions (> 2 connection ends at the
  exact point; wire ends + resolved pin world ends);
  with `showGridPoints: false` → none
- Unconnected pin → circle marker (radius 2, `unconnectedPinColor`),
  connected pin (wire endpoint ≤ 1 LE) → no marker;
  with `markUnconnectedPins: false` → none
- No SHEET page frame in the SVG, even when a SHEET is present
  (Bugfix 2026-12-04 — LTspice does not draw a page frame;
  `showTitleBlocks` removed)
- Default config = JSON import (`render-config.json`): Tahoma/10/
  bold; labels `textColor` `#ECE5DA` (Task 26; previously `#000000`),
  wires/symbols/netlabels/BUSTAP `#FFA12E` (user request 2026-11-29,
  progression `#0000C0` → `#D56802` → `#FFA12E`), junction squares
  `#FFBE5C` (noticeably lighter orange tone, previously `#FC881C`),
  `unconnectedPinColor` `#C00000`; `gridPointSize` 6; toggles on
- GUI: `web/screenshots/ltspice-look.png` — `jtk3.asc` +
  short library: TREBLE/BASS/VOLUME/MID upright, blue
  wires/netlabels/ground symbol, node points, bold Tahoma

**From Task 11 (Web renderer, `render.spec.ts`)**
- Window slots: `InstName` (slot 0) / `Value` (slot 3) / `SpiceLine`
  (slot 39) at the window position with window justification (Task-14
  edge model) — `Left` → `end`+`central`, `VLeft` → `start`+`central`,
  `Center`/`VCenter` → `middle`+`central`, `Right` → `start`+`central`,
  `VRight` → `end`+`central`,
  `Top`/`VTop` → `middle`+`text-after-edge` (text above the anchor),
  `Bottom`/`VBottom` → `middle`+`text-before-edge` (text below the
  anchor); **no rotation** (in contrast to `.asy` `TEXT`);
  instance `WINDOW` overrides `.asy` `WINDOW`
- `.asy` window fallback: instance without its own `WINDOW`
  (e. g. `R23`/`R13`, `res`) → `Value`/`SpiceLine` from the `.asy`
  (`WINDOW` + `SYMATTR`)
- Skip rule: `Value`/`SpiceLine` without a findable window (instance
  **and** `.asy`) → not rendered; `InstName` without a window →
  default position (0,0), `start`; resolved window `Invisible`
  → slot label is not rendered (no fallback render)
- `.asc` `TEXT` prefix stripping: lines with a leading `;` or `!` render
  without the first character; lines without a prefix unchanged;
  `is_command` in the AST stays `true` for `!` lines
- Grid points (junction matrix): 3-wire T → point; crossing
  (4 ends) → point; pin+pin+wire (3 ends) → point; 2-wire corner
  (2 ends) → **no** point; pin+1 wire (2 ends) → **no**
  point; free wire end (1) → **no** point; flag/BUSTAP/text
  do not count as connection ends; `showGridPoints: false` →
  no points
- Weight: `SpiceLine` and `.asy` `TEXT` → `font-weight: normal`;
  `InstName`/`Value`/`.asc` `TEXT` bold (config `fontBold`)
- Unconnected pins: marker = `<circle>` (radius 2), no `<rect>`;
  no pin `<circle>` dots in the symbol rendering (pin endpoints
  are used only by the junction and unconnected rules)
- GUI: `web/screenshots/ltspice-fidelity.png` — `jtk3.asc` tone stack
  vs. LTspice reference: label+SpiceLine at window position, junction points,
  zigzag resistor, round pin markers, bold/thin contrast
- GUI: `web/screenshots/ltspice-fidelity.png` (fidelity details) —
  (`jtk3.asc`): VTop label centered above, VBottom label centered
  below the anchor (R24: `R24`/`100k` both x-centered), `res` as a
  European rectangle (standard library = `sym/` originals),
  junction matrix as above (T/crossing → point, 2 wires → no point),
  V3b value (`Invisible`) missing, no pin points

**From Task 14 (LTspice appearance alignment 2, `render.spec.ts`)**
- Window justification (edge model): plain `Left` → `text-anchor: end`
  (right text edge at the anchor, text grows to the left), plain `Right` →
  `start` (left text edge at the anchor, text grows to the right),
  `VLeft` → `start`, `VRight` → `end`, `Center`/`VCenter` → `middle`
  (all horizontal tokens `dominant-baseline: central`);
  `Top`/`VTop` → `middle` + `text-after-edge` (text above the anchor),
  `Bottom`/`VBottom` → `middle` + `text-before-edge` (text below the anchor)
  — 4 alignment cases: C30 `M0`/`Left`→`end`; D1 `R180` name `Left`→
  `end` + value `VRight`→`end`; D2 `R270` `VTop`/`VBottom`→`middle`+
  baselines; R24 `R90` `VBottom`/`VTop`→`middle`+baselines
- 90°/270°-rotated components: InstName/Value stay **horizontal**
  (only position/justification/size/color, no text direction; no
  additional text rotation transform)
- Colors: `textColor` for InstName/Value/`.asc`-
  TEXT/`.asy`-TEXT (current default `#ECE5DA`, Task 26;
  originally `#000000`); netlabels/BUSTAP/flags/pins/wires/symbols
  = `netlabelColor`/`symbolColor`/`wireColor`/`pinColor` (current
  default `#FFA12E`, user request 2026-11-29, progression `#0000C0` →
  `#D56802`), junction squares `gridPointColor` = `#FFBE5C`
  (noticeably lighter orange tone)
- Font size: default `fontSize` `10`; `.asc` `TEXT` rule
  `fontSize·size/3` scales with it (size 4 → 13.3, size 2 → 6.7);
  netlabels/InstName/Value/`.asy` TEXT → `10`
- Grid point size: new config `gridPointSize` default `6` (previously
  hardcoded `3`); junction squares `6`×`6`, position `p.x-3`/`p.y-3`
- Viewer: `user-select: none` (no text selection during pan/zoom;
  `app-root.css`)
- GUI: `web/screenshots/ltspice-fidelity2.png` — `jtk3.asc` (D1/D2/
  C30/`INPUT1`), comparison with the `image.png` reference: black
  InstName/Value, smaller `.asc` TEXT sizes (13.3 instead of 37.3),
  C30/D1 right-aligned (right text edge at the anchor), junction squares
  `6`×`6`, no text selection during pan

**From Task 12 (Deployment)**
- `web/index.html` contains no absolute resource references
  (`src="/…"`, `href="/…"`, `url(/…)`), since the site is served under
  `/<user>/<repo>/` (guard test: `web/src/deploy.spec.ts`)
- Rebuild script creates `www/.nojekyll` (idempotent; the build script
  creates it after every `npm run build`, see section "Deployment")

**From Task 15 (User Symbol Library)**
- Zip: valid store + deflate archive (synthetic fixture: `deflateRawSync` +
  hand-assembled Central Directory/EOCD) → `.asy` entries parsed, nested
  paths; foreign files are skipped + counted
- Zip: no/valid EOCD → clear, caught error message; unsupported
  method → entries skipped + counted, the others are parsed
- IDB (in-memory fake): merge (import B after A → union; shared
  names carry B's `source`/`importedAt`/`symbol`, Task 27); `clear()`
  → empty + `meta` gone; app start: library loaded before the first render
- Priority assertion: single `.asy` upload > library > placeholder
- Directory import (handle fake: nested + `.asx` + faulty `.asy`):
  only valid `.asy` in the map; `total`/`parsed`/`skipped` correct
- Build: `web/www/` contains no `.asy` files and no symbol directory
  after `npm run build`

**From Task 17 (Pan/Zoom viewport, `viewport.spec.ts` + `app-root.spec.ts`)**
- Pan delta: `panDelta(dxp,dyPx,pxPerUnit)` = Δt in viewBox units;
  100 px drag → ~100 px content movement on screen at every k
  (scale-independent, task regression)
- Zoom anchor: `zoomTarget(t0,k0,k1,r)` → invariant `(r−t')/k1 = (r−t0)/k0`
  across multiple wheel zoom steps (k0 ≠ 1 = the regression case)
- Fit/center: `fitZoom(vb,box)` = `min(vb.w/cw, vb.h/ch)`;
  `centerContent(vbCx,vbCy,k,ccx,ccy)` maps the content center onto the
  viewBox center
- Free pan start/end (spec tests `app-root.spec.ts`,
  Task 19 — replaces the former space-gating block):
  - Mouse `pointerdown` (button 0, **no** space) → pan starts
    (`panning` class set, `lastClient` set)
  - `pointerdown` with button 1 or 2 → no pan
  - Touch `pointerdown` (button 0) → pan starts
  - `pointerup` ends the pan (`panning` class removed, `lastClient` null)
  - stubbed `getScreenCTM` (scale 2): 100 px drag = 50 Δtx at
    k=2 without space (scale independence, regression step)
   - Schematic grid (2026-11-29, `viewport.spec.ts`): `gridRect(vb, t, k)` =
     visible world region (visible viewBox region minus `t`,
     divided by `k`) plus 25 % margin on each side; non-finite input →
     finite rectangle values (no NaN);
   - `visibleViewBox` (Task 30, `viewport.spec.ts`): same
     element/viewBox aspect ratio → `vb` unchanged;
     portrait element → visible height grows, width unchanged
     (centered offset); landscape → the reverse; 0×0/non-finite
     element size → fallback `vb` unchanged (no NaN);
   - Schematic grid integration (Task 30, `app-root.spec.ts`):
     stubbed `getBoundingClientRect()` — portrait element
     (300×500, viewBox 100×100, k=1, t=0) → grid height ≈ 250
     (letterbox, instead of 150); jsdom 0×0 fallback → 150×150
     (old behavior); `window` resize after size-stub change
     (500×300) → rectangle updated (width ≈ 250, height ≈ 150)

**From Task 18 (`.asy` arc fidelity, `render.spec.ts`)** — BBox ellipse model:
- LED (`sym/LED.asy`, real corpus data, 4 arcs — all `large=0`,
  `sweep=0`, `rx = ry = 8`):
  - `ARC Normal 40 20 56 36 56 28 40 24`
    → `M 56 28 A 8 8 0 0 0 40.8446 24.4223` (center (48,28); endpoint
    = ellipse point in the vector direction `(-8,-4)`)
  - `ARC Normal 56 20 72 36 56 28 72 32`
    → `M 56 28 A 8 8 0 0 0 71.1554 31.5777` (center (64,28))
  - `ARC Normal 40 36 56 52 56 44 40 40`
    → `M 56 44 A 8 8 0 0 0 40.8446 40.4223` (center (48,44))
  - `ARC Normal 56 36 72 52 56 44 72 48`
    → `M 56 44 A 8 8 0 0 0 71.1554 47.5777` (center (64,44))
- Coil (`sym/ind.asy`, real corpus data, 3 major arcs — all
  `large=1`, `sweep=0`, `rx = ry = 16`):
  - `ARC Normal 0 40 32 72 4 68 4 44`
    → `M (16−8√2) (56+8√2) A 16 16 0 1 0 (16−8√2) (56−8√2)` (center
    (16,56), CCW angular range 270°)
  - `ARC Normal 0 64 32 96 16 96 4 68`
    → `M 16 96 A 16 16 0 1 0 (16−8√2) (80−8√2)` (center (16,80), CCW
    angular range 225°)
  - `ARC Normal 0 16 32 48 4 44 16 16`
    → `M (16−8√2) (32+8√2) A 16 16 0 1 0 16 16` (center (16,32), CCW
    angular range 225°)
- All 7 arcs: start/end points lie **on the ellipse** in the direction of
  the vectors; `sweep = 0` (CCW on the screen) and `large` = CCW
  angular range > 180° — both computed from the data, no
  per-arc flag table (regression: swapped `large`/`sweep`
  and `rx ≠ ry` must be noticeable)
- P3/P4 are angle vectors: radial scaling of `(x3,y3)/(x4,y4)`
  (direction unchanged) must **not** change the output — same
  arc, identical `d` (regression for "only the direction matters")
- Degenerate (x1 = x2 or y1 = y2, zero radius): line
  `M x3 y3 L x4 y4` (no NaN in the `d` attribute)
- Content box: the **literal** BBox rectangle `[x1 … x2] × [y1 … y2]`
  determines the bounds (as for `CIRCLE`), not the arc points

**From Task 25 (Start Experience: Splash + Wizard + No-File,
`app-root.spec.ts`)** — replaces the Task-23 block (import
semantics unchanged, trigger/display/error model new):
- (a) Empty library DB → **Splash and Wizard** visible (wizard at
  step 1) with app name, claim, hero `<img>` (relative path
  `splash/splash.png`), buttons (incl. „Bibliothek einrichten",
  „Schematic öffnen", „Später"); status line `keine Symbol-Bibliothek`;
  error panel hidden.
- (b) „Später" → **Splash and Wizard** `hidden`, no-file notice
  visible (no schematic loaded), status `keine Symbol-Bibliothek`;
  no IDB write access (skip is session-only).
- (c) „Weiter" → wizard step 2 („Verzeichnis wählen…"/„Zip-Datei
  wählen…", „Import starten" initially **disabled**); „Zurück" →
  step 1.
- (d) Choose directory (fake `showDirectoryPicker`) → **source line
  „Quelle: mylib"** (`data-wizard-source`) visible, „Import starten"
  enabled → successful import (fake IDB) → step 3 „Erfolgreich:
  …" + **`data-wizard-foot-ok` with „Fertig" button**; „Fertig" →
  **only the wizard is closed** (splash stays visible),
  „Bibliothek einrichten" is hidden (`libraryMeta !== null`),
  status line `Bibliothek: mylib · 2 Symbole`, IDB contains the new
  entries + `meta`; **no auto-close** (Task 26, `setTimeout`
  removed).
- (e) Zip (wizard): corrupt zip → step-3 error line `String(err)`
  **and** main error panel; wizard stays open (step 3);
  „Zurück" → step 2. Zip success → source line shows the
  zip file name (`Quelle: mylib.zip`), success line +
  `data-wizard-foot-ok`/„Fertig" (no auto-close — task d).
- (f) Pre-populated library DB (meta + symbols) → splash is visible
  from the start (new trigger), **wizard is `hidden`** and
  „Bibliothek einrichten" is **not** in the DOM.
- (g) `showDirectoryPicker` abort in the wizard (user closes the picker) →
  wizard stays at step 2, no selection, no error line.
- (h) „Schematic öffnen" clicks the hidden `.asc` `<input>`
  (spy on `input.click`).
- (i) No auto-reopen: on a pre-populated DB „Bibliothek entfernen"
  (settings) → IDB emptied, splash stays `hidden` (the trigger is
  exclusively the app start).
- (j) Existing suites (Pan/Pinch/Import/menu — including Task-22
  „Settings bleibt offen" reversed) stay green; `npm run test` +
  `npm run build` green.
- **From Task 26 (dark theme + wizard UX): additionally new** —
  (1) **Source display**: step 2 without selection →
  `data-wizard-source` = „Noch keine Quelle gewählt"; after directory
  or zip selection → „Quelle: `dir.name`"/„Quelle: `file.name`";
  `wizardSourceLabel` is reset in `openWizard`/`closeWizard`;
  the line is also the first line of step 3.
  (2) **Throbber**: `.wizard-throbber`/`data-wizard-throbber`
  `.is-active` exactly when `wizardStep === 3` **and**
  `wizardResult === null` (import running), afterwards (success/error)
  inactive; base CSS `display:none`, `.is-active` → `display:flex`
  (Task 36: only for **zip** import, i. e. `wizardSource === null`;
  directory import → progress bar, throbber inactive).
  (3) **„Fertig"**: `data-wizard-foot-ok` visible only on success;
  click → `onWizardDone` closes **only** the wizard (splash stays
  visible, „Bibliothek einrichten" hidden); on error,
  `data-wizard-foot-ok` is **not** visible (there `[Zurück | Später]`
  remains).
  (4) **No auto-close**: on the wizard success path,
  `endStartExperience` is no longer called (Task-25 `setTimeout`
  1.2 s removed); the settings path still closes
  all overlays on success.

**From Task 21 (Pinch zoom)** — 2-finger gesture, mathematics in
`viewport.spec.ts` (pure) + pointer sequences in `app-root.spec.ts`:
- `viewport.spec.ts` / `pinchStep(t, k0, prevMid, mid, k1)`:
  - (a) Anchor invariance: when `mid === prevMid`, `(mid−t)/k` stays
    constant across the zoom step (zoom keeps the midpoint fixed —
    analogous to the wheel anchor test, Task 17);
  - (b) pure midpoint shift (distance constant ⇒
    `k1 = k0`) → pure translation by the midpoint difference;
  - (c) combined: distance *and* midpoint change → sum of both
    effects (hand calculation as reference in the test);
  - (d) Clamp limits: `k1 = MIN_K`/`MAX_K` relative to `k0` → the
    anchor applies to the *actual* ratio `k1/k0` (no
    anchor drift under clamping);
  - (e) Degenerate inputs: non-finite values → `clampK`
    normalizes, no NaN in the result.
- `app-root.spec.ts` (synthetic `pointerType: 'touch'`
  events, stable `pointerId`s):
  - (a) two `pointerdown` → `pointermove` of both fingers (distance
    100→200) → `k` doubles (±tolerance), `transform` on
    `<g class="viewport">` updated;
  - (b) two fingers, only midpoint shift (distance constant)
    → `k` unchanged, translation = midpoint delta (1:1 like pan);
  - (c) `pointerup` of one finger → pinch ends, remaining finger
    keeps panning (next move changes `t`, `k` stays stable);
  - (d) `pointercancel` of both fingers → clean end state,
    `svg.panning` class removed;
  - (e) a third `pointerdown` changes nothing about `k`/`t` (the first
    two pointers remain the gesture);
  - (f) existing one-finger pan tests (Tasks 17/19) and
    start-experience tests (Task 25) stay green.

**From Task 22 (Menu bar + Settings, `app-root.spec.ts`)** —
menu and settings logic:
- (a) „File" open (click) shows the File menu (`hidden=false`,
  entries „Open…"/„Open Symbol…"/„Settings…" visible); click
  outside closes it; `keydown` Escape (`Escape`) closes it.
- (b) „Open…" clicks the hidden `.asc` `<input>` (spy on
  `input.click`); „Open Symbol…" clicks the hidden `.asy` `<input>`.
- (c) „Settings…" opens `.settings-overlay` (`hidden=false`,
  library section visible); Escape closes it, the close button
  closes it; **backdrop click leaves it open** (Task-20
  decision).
- (d) Settings „Datei importieren…" clicks the hidden
  `<input>` (`accept=".zip,.json"`, Task 29); „Verzeichnis…" calls
  the `chooseDirectory` path (`showDirectoryPicker` fake as in
  Task 20); „Bibliothek entfernen" empties the IDB (fake IDB as in
  Task 15/20) — afterwards status `keine Symbol-Bibliothek`.
- (e) all existing suites (Pan/Pinch/Splash/Import) stay green;
  `npm run test` + `npm run build` green.
- (f) **User customizations (2026-11-28)**: dropzone hint line
  (`.hint-row`) does **not** exist in the shadow tree; `.status` follows
  `.canvas` directly in the DOM (status bar at the bottom); hover
  highlight is pure CSS (no DOM test).

**From Task 27 (Library window + merge + archive,
`app-root.spec.ts` / `symbol-library.spec.ts` /
`archive.spec.ts` / `render.spec.ts`):**
- Merge (`symbol-library.spec.ts`): import A, then B (shared
  name) → union; the overwritten entry carries B's
  `source`/`importedAt`/`symbol`; A-only entries intact; `meta` =
  last run (run statistics, countable); old "full replacement"
  expectation replaced (never weaken).
- Archive (`archive.spec.ts`): round-trip
  `archiveToSymbols(libraryToArchive(X)) == X` (all fields
  including `raw`); invalid entries (e. g. `symbol` not an object,
  `name` empty) → counted as `skipped`, no throw; wrong
  `format` field or foreign `version` → `Error`; 0 valid entries
  (empty `symbols`) → `Error`.
- Preview (`render.spec.ts`): `renderSymbolPreview` — synthetic
  symbol (`line`/`rectangle`/`circle`/`arc` + `TEXT`): primitives
  present (type), texts without rotation (no rotation transform),
  viewBox = geometry BBox ± 10 px, without geometry → 100×100,
  colors/thicknesses from the passed-in config (not hardcoded).
- Library window (`app-root.spec.ts`): File menu
  „Bibliothek…" present → opens `[data-library]`; rows with
  `data-name`/`data-source`/`data-imported` (sorted ascending,
  count); search field filters live (case-insensitive substring);
  row click → `[data-library-preview]` with `<svg>` (viewBox per the
  render tests); empty library → placeholder row „keine Symbole".
- Settings (Task 29): „Export…" disabled when the library is empty /
  enabled with symbols (JSON download,
  `webspice-bibliothek-v1.json`); „Datei importieren…" with `.json` →
  merge (status counter = union; list contains entries from both
  sources); invalid archive → error panel, IDB state unchanged
  (fake IDB); „Bibliothek ansehen…" no longer exists (removed in
  Task 29); Escape chain library → settings simulated via DOM
  (library first, then settings).
- Drop `.json`: valid archive → merge; junk JSON → error panel,
  IDB state unchanged.

**2026-11-29, User request (Symbol Corpora / WL-SIRW)** — WINDOW
tolerance + corpus coverage:
- (a) 4-field `WINDOW` lines (`WINDOW 0 17 -44 Left` — real
  case `sym/Contrib/Wurth/Optoelectronics/IR+UV-LED/WL-SIRW.asy`,
  line 19; only `x`/`y`/justification, no size field) → parse
  **succeeds**, `visible = 2` (default; rationale: KiCad "Font
  Size Mapping" — `.asy` size 0 is treated as 2; corpus
  convention `2`). 3-field `WINDOW` lines → `MissingField`;
  6-field and longer → `UnexpectedToken`.
- (b) **Corpus test `tests/corpus_asy.rs`**: all `.asy` under
  `sym/` (4806 files) parse without errors; 9509 `WINDOW`s in
  total (slot 0: 4789 incl. `WL-SIRW`, 1: 2, 3: 3706, 38: 807, 39: 81,
  40: 26, 123: 98); missing `sym/` (e. g. CI without corpus) →
  test is skipped, not failed.
- (c) **Render coverage `render.spec.ts` (hermetic/synthetic)**:
  `AsySymbol` with `properties` `{SpiceModel, Value2, SpiceLine2,
  Prefix, Description, ModelFile}` + windows in slots 0/3/38/39/40/
  123 + `texts` + instancing `.asc` → exactly the label texts of
  slots 0/3/39 are produced; none of the metadata strings appears in
  a text node (parsed, not rendered).
- (d) **UTF-16 decoding**: BOM-free UTF-16LE and UTF-16BE (e. g.
  real line `Version 4` as `V\0e\0r\0…` or `\0V\0e…`) parse
  without errors; UTF-16 with BOM (`FF FE`/`FE FF`) likewise; UTF-8 and
  cp1252 behavior remain unchanged (existing tests).
- (e) **GUI evidence**: after `npm run build-wasm` (the shipped
  `web/wasm/` still carries the old 5-argument parser until then):
  single `.asy` upload (`sym/ADC/AD4695.asy`: `Value`+`SpiceLine`
  visible, `SpiceLine2`/`Description` **not** visible;
  `WL-SIRW.asy`: `InstName` `D` at (17, −44), `SpiceModel` **not**
  visible) with a minimal instancing `.asc`; screenshot(s) in
  `web/screenshots/`, see "Evidence (GUI acceptance)".
**From Task 28 (dialog header: drag + ✕; since Task 43 these tests live in
`ws-dialog.spec.ts` at component level, `app-root.spec.ts` keeps the
integration parts — ✕/footer close paths per dialog, splash without header):**
- All 4 dialogs (settings, library, info, wizard) have a
  `.dialog-header` (title + `.dialog-close-x` with
  `aria-label` = `closeLabel`, „Schließen"); the footer „Schließen" button
  remains present.
- ✕ closes every window (fires `dialog-close` → same path as the footer
  button); wizard ✕ → wizard hidden, **splash stays open** (Task-26
  semantics).
- Drag: `pointerdown` (button 0) on the `.dialog-header` +
  `pointermove` on window → `transform: translate3d(…)` on the
  card (offset = pointer delta); clamp to the overlay bounds
  (`max(0, (host − card) / 2)` per axis); `pointerup` ends
  (offset remains); a second drag continues from the current offset.
- `pointerdown` on the ✕ button or a non-primary button (1)
  start **no** drag.
- `pointercancel` ends the drag (`.is-dragging` removed,
  transform stays stable).
- Offset reset on close (all paths, via `@Watch('open')`): reopen → no
  transform (centered).
- Splash: **no** header, **no** `.dialog-close-x`
  (fixed centered).

**From Task 29 (settings „Bibliothek" section cleaned up,
`app-root.spec.ts`):**
- `.settings-actions` contains **exactly** „Datei importieren…",
  „Verzeichnis…" (shim → `canPickDirectory`), „Export…" (in this
  order); „Bibliothek entfernen" in `.settings-actions-remove`
  (set apart); „Bibliothek ansehen…", „Zip…", „Archiv importieren…"
  not in the shadow tree.
- „Datei importieren…": clicks `input[data-import-file-input]`
  (`accept=".zip,.json"`; settings stays open); routing by
  file extension — `.zip` (synthetic zip) → `importFromZip` (settings
  closes, status/IDB like zip import), `.json` → `importFromArchive`
  (merge, `archiveSuccess` line), foreign extension (`.txt`) → ignored
  (no import, no error, settings stays open).
- **From Task 31 (i18n: German + English, `app-root.spec.ts`)**:
  - Auto-detection: `navigator.language = 'en-US'` + empty localStorage →
    UI is English (menu titles `File`, `Settings…`, `Open schematic`,
    `no symbol library` in status); `navigator.language = 'de-DE'` + empty
    localStorage → UI is German (menu titles `Datei`, `Einstellungen…`,
    `Schematic öffnen`, `keine Symbol-Bibliothek` in status).
  - Persistence: `setLanguage('en')` →
    `localStorage.getItem('webspice.language') === 'en'`; new page with
    stored `en` + `navigator.language = 'de-DE'` → English (stored
    value takes precedence over `navigator.language`); vice versa for `de`.
  - Selector: open settings, set `data-language-select` to `en` →
    `applyLanguage()` → all UI texts English (menu, buttons, status,
    wizard, settings title `Settings`, library title `Library`); back
    to `de` → German; select value stays in sync with the active language.
  - Language switch: already rendered SVG/canvas content is preserved
    (no re-render, no loss of imperative SVG content).
  - Plural: English `1 symbol` / `n symbols` (library status), German
    always `n Symbole`.
  - Date format: English `en-US` format vs. German `de-DE` format in
    settings status (`importiert: …`) and library list import dates.

**From Task 32 (model import + archive v2, `archive.spec.ts` /
`symbol-library.spec.ts` / `app-root.spec.ts`):**
- `archive.spec.ts`: `ARCHIVE_VERSION === 2`; round-trip
  `archiveToLibrary(libraryToArchive(X, M, t))` == X + M (all fields
  incl. `raw`, `version: 2`); **v1 archive** (without `models`) →
  import with empty model set, no errors; invalid
  model entries (`name` empty, `raw` not a string) → `skipped`
  counted, valid entries lost; `version: 3` → `Error`;
  0 valid entries (empty `symbols` **and** `models`) → `Error`,
  but empty `symbols` + ≥ 1 valid model → **no** error.
- `symbol-library.spec.ts`: directory with `.asy` + `lib/cmp/
  standard.dio` + `lib/sub/mylib.sub` + top-level `extra.cir` →
  symbols **and** models (key = basename **with extension**,
  lowercased; `raw` verbatim; `meta.models` counted); model
  extensions in other folders (e.g. `lib/dio/x.dio`,
  `foo/x.dio`) **and** foreign extensions at top-level
  **ignored**; collisions → walk order (`lib/cmp` →
  `lib/sub` → top-level → `lib/sim` → pairing, each
  alphabetically), later entry wins; zip with the same
  structure → same models (entry path); re-import (directory/
  zip/archive) → merge by name (same model name overwrites
  as a whole, others remain); IDB migration v1 → v2: v1 DB with
  symbols + `meta` → `loadLibrary()` opens version 2, symbols
  preserved, `models` store exists (empty); `clearLibrary()`
  also empties `models`.
- `app-root.spec.ts`: import with symbols + models →
  status line `Bibliothek: mylib · 1 Symbole · 1 Modelle`,
  wizard success `Erfolgreich: 1 Symbole · 1 Modelle aus mylib`,
  `archiveSuccess` line with model counter; model-only import
  (0 symbols, ≥ 1 model) → status `Bibliothek: mylib ·
  0 Symbole · 2 Modelle`, export button **enabled**,
  download name `webspice-bibliothek-v2.json`, export status
  `Bibliothek exportiert (0 Symbole · 2 Modelle)`; library without
  models → existing strings unchanged (regression); i18n:
  en `1 model`/`n models`, de always `n Modelle`.

**From Task 33 (`.op` simulation via `rgspice`, `src/lib.rs` tests /
`netlist.spec.ts` / `app-root.spec.ts`):**
- Rust `src/lib.rs` unit tests for `simulate_op`: reference case
  `V1 1 0 5` + `R1 1 0 1k` → JSON with `title: null`, `warnings: []`,
  waves in rgspice order: `v(1)` = 5, `v(0)` = 0, then
  `i(R1)` ≈ +5e-3, `i(V1)` ≈ −5e-3 (1 sample each); error pass-through:
  rgspice message verbatim in `Error::Simulation`
  (e.g. `no analysis specified — only '.op' is supported`),
  `Display` = `simulation: <message>`; rgspice `line` info stays
  contained in the message (`… (line N)`).
- `netlist.spec.ts` (pure, synthetic ASTs + `AsySymbol`s):
  - Reference circuit (V/R, FLAG `0` + FLAG/numbered net) → netlist
    contains the component lines (AST order) with correct
    node names, `0` as reference node, and `.op`; unlabeled
    nets auto-numbered in first-use order.
  - `.op` synthesis: no `!`-TEXT → `.op` is appended;
    existing `!.op` → **not** duplicated; `!.tran 0 1m` →
    discarded (since Bugfix 2026-12-05, see „From Bugfix 2026-12-05
    (analysis/K filter)").
  - SpiceLine (explicit): `?` + `InstName` → substitution; `?` without
    `InstName` → error; no `?` → line unchanged; fewer
    node tokens (after the name entry) than pins → error.
  - Connectivity: wire end ↔ pin world coordinate (orientation
    mapping incl. R90/M0, exact coordinates); FLAG on
    a wire segment names the net; FLAG `0` → reference node;
    flags with the same name → **merged** (one net, even for physically
    separate roots, Bugfix 2026-12-06); conflict only for
    different raw names with the same sanitized name → first
    FLAG (AST order) wins;
    BUSTAP as connection point; unresolvable symbols (not in
    `symbols`) → error; resolved symbol without pins →
    skipped (no component line).
- `app-root.spec.ts`:
  - Menu: title „Simulation" (de) / „Simulate" (en) between View
    and Help; entry „`.op`-Analyse starten" / „Run .op analysis";
    `disabled` without a loaded schematic, active after loading.
  - Simulation dialog: reference schematic + cached
    `simulateOp()` (stub, like the WASM mocks of the existing
    tests) → the dialog stays open and shows duration + OK + on
    success the operating point report `[data-sim-report]`
    (`V(1): 5.001 voltage`, `I(R1): 0.005 device_current`,
    `I(V1): -0.005 device_current` from the reference result,
    no `.sim-error`); `warnings` section only with
    entries; generator errors (e.g.
    missing `InstName` during synthesis, see „From Task 34") and
    rgspice errors (`simulation: …`) → error block in the dialog, no
    exception; closing via ✕ / footer / Escape (Task-28 conventions).
    **Superseded by Task 52** (simulation dialog gone; the result
    display moved to the read-only result tab, errors to the error
    dialog — coverage in „**From Task 52**" below).
  - i18n: all new strings for `de` **and** `en` in `i18n.ts`
    (menu title/entry, window title, footer, error frame,
    warnings).

**From 2026-12-07 (simulation dialog with timer + duration,
`app-root.spec.ts`; user request „Timer + Dauer + OK,
max. 75 % Höhe" — **superseded by Task 52**: the simulation dialog is
gone; the running-state/timer/duration mechanics live in the task bar
now, coverage in the „**From Task 52**" tests below):**
- Run start: the dialog opens **immediately** in the running state —
  `.sim-run` with busy text (`simBusy`), `[data-sim-timer]`
  (format `1,2 s`/`1.2 s`) and `.sim-busy-bar-fill`; „OK"
  (`[data-sim-ok]`) hidden.
- Run end (success/warning/error): the running state is gone;
  `[data-sim-duration]` shows the duration (de „Dauer: X,X s",
  en „Duration: X.X s"); „OK" shown; the dialog stays
  **open** (also on success without warnings — previously: window
  closed). Error/warning contents appear below the duration line.
- Timer live: during a run (WASM mock `hold` waits ~300 ms)
  `[data-sim-timer]` ticks (> `0,0 s`); after end no
  leftover interval (duration final).
- Closing **during** the run (✕): the dialog stays closed at the end
  (no re-popping up); afterwards a new run opens it again.
- Hygiene: after a failed run a successful run
  cleans up the body (no stale `[data-sim-error]`; body = only
  duration line).
- CSS: `.sim-window` `max-height: min(75vh, 100%)` +
  `overflow-y: auto` (many error messages scrollable) — covered via
  DOM/stylesheet inspection, no jsdom layout test.

**From 2026-12-07 (operating point report instead of netlist box,
`op-report.spec.ts` / `app-root.spec.ts`; user request
„Ergebnis statt Netlist", comparison format `Lumex_op_ltspice.txt`):**
- `op-report.spec.ts` (pure, synthetic `SimulationResult`s):
  `formatOpNumber` — integer without decimal places (`320`, `-15`,
  `0`); up to 6 significant digits, trailing zeros
  trimmed (`224.7`, `5.001`); decimal vs. exponent boundary
  (exponent −4 → decimal `0.000113092`, −5 → exponent
  `8.94684e-005`; exponent 5 → decimal, 6 → exponent
  `1.23457e+006`); exponent zero-padded to at least 3 digits
  (`e-005`, `e-020`, `e+006`); mantissa zeros trimmed;
  negative sign. `formatOpReport` — one line per wave in
  rgspice order, wave name uppercased (`v(1)` →
  `V(1): 5.001 voltage`, `i(V1)` → `I(V1): -0.005 device_current`).
- `app-root.spec.ts`: the success test checks
  `[data-sim-report]` instead of the removed netlist box
  (`[data-sim-netlist]` no longer exists), heading
  „Operating Point", no `.sim-error`.

**From Task 34 (SpiceLine synthesis, `netlist.spec.ts` /
`app-root.spec.ts`):**
- `netlist.spec.ts` (pure, synthetic ASTs + `AsySymbol`s):
  missing **or empty** `SpiceLine` (both sources) →
  synthetic line: `InstName` + node references in
  **`SpiceOrder` order** (stable sort by numeric
  pin `SpiceOrder`; fallback to the pin array order if a pin
  has no valid numeric value) + `Value` (instance `Value`
  attribute before `.asy` `Value` property, each trimmed; in
  both sources empty/missing → line **without** value token, **no**
  generator error); missing/empty `InstName` in the synthesis path →
  error `SpiceLine requires an InstName for instance (symbol
  "<name>")`; explicit `SpiceLine` lines remain unchanged
  (there is no `missing SpiceLine` error anymore).
- `app-root.spec.ts`: generator error fixtures = `res` without
  `SpiceLine` + instance **without** `InstName` → error block
  `Netlist-Fehler: SpiceLine requires an InstName for instance (symbol
  "res")` (de) or `Netlist error: …` (en); synthesis success:
  `res` instance without `SpiceLine` (with `InstName` + `Value`) →
  netlist `V1 1 0 5` + `R1 1 0 2k` to `simulateOp`.

**From Task 35 (parameter-only SpiceLines, `netlist.spec.ts`):**
- `netlist.spec.ts` (pure, synthetic ASTs + `AsySymbol`s):
  - Block symbol (asy `SpiceLine R=1Meg Val=50`, without `Prefix`, without
    `Value`) → `XR9 1 2 3 pot params: R=1Meg Val=50` (X prefix,
    subcircuit name = symbol name, `params:` clause).
  - Block symbol + instance `Value R=2Meg` →
    `XP10 1 2 3 pot params: R=2Meg R=1Meg Val=50` (value first).
  - Block symbol + instance `SpiceLine` override (`R=2Meg`) →
    `XR9 1 2 3 pot params: R=2Meg` (tokens of the chosen line).
  - Block symbol with `Prefix X` + `Value` (capmeter, 5 pins) →
    `XC41 9 10 11 12 13 capometer current=1m freq=3Meg C=.5µ Q=.25`
    (name = `Value`, tokens verbatim, no `params:`, `µ` verbatim).
  - Block symbol with `Prefix X` **without** `Value` → `XX1 1 0 R=1k`
    (no name token, **no** generator error).
  - no block symbol, asy without `SpiceLine`, instance `SpiceLine
    Rser=100` + `Value 1m` → `L4 1 0 1m Rser=100` (append); without
    `Value` → `L4 1 0 Rser=100`.
  - Block symbol without `InstName` → error `SpiceLine requires an
    InstName for instance (symbol "pot")`.

**From Task 36 (import/export UX, `pin-direction.spec.ts`,
`export.spec.ts`, `symbol-library.spec.ts`, `app-root.spec.ts`):**
- `pin-direction.spec.ts` (pure, synthetic `AsySymbol`s):
  - Axis-parallel line per direction: `right`/`left`/`up`/`down`
    (direction = vector from the other endpoint to the pin position;
    `up` = dy < 0 in the screen system).
  - Diagonal line (dx ≠ 0 and dy ≠ 0) → `null` (ignored).
  - No line at the pin position → `null`.
  - Multiple matching lines → first in `graphics`
    order wins.
  - Epsilon: endpoint within ~1e-7 distance counts as a hit.
  - `pinDirections()` returns an array over all pins.
- `export.spec.ts` (pure):
  - `symbolCategory`: `resistor` → `res`, `voltage` → `vol`,
    `1n4148` → `n`, `ad823` → `ad`, `my-sym` → `mys`, `x` → `x`,
    `123` → `""`, uppercase input (`AD4130`) → `ad`.
  - `groupLibraryForExport`: group per category (sorting,
    counter), model mapping via `SpiceModel` (with and without extension,
    with path), model in multiple categories → first alphabetically,
    unassigned model → group „Modelle", empty inputs.
- `symbol-library.spec.ts`: `importFromDirectory(..., onProgress)` —
  callback is called per `.asy` with increasing `done` and constant
  `total` (= number of found `.asy`); without callback
  unchanged behavior.
- `app-root.spec.ts`:
  - Settings „Verzeichnis…" → wizard opens at step 2
    (source preselected) **over** the settings window;
    `AbortError` → wizard stays at step 1, no error.
  - Directory import mid-run (wizard step 3): synchronously after
    „Import starten" → throbber inactive, bar hidden; after
    the `onProgress` callback → bar visible (`done/total (pct %)`,
    fill `width: %`); hidden after success.
  - Wizard completion from settings („Fertig"/„Später") closes only
    the wizard, settings stays open.
  - „Export…" opens the export window (category rows with
    checkboxes, checked by default, counter); Escape closes first
    the export window, then settings (chain order).
  - „Exportieren" loads only the selected categories (symbol/
    model counts in the download JSON); „Exportieren" is disabled
    when no category is checked.

**From Bugfix 2026-12-04 (basename lookup for path-`SYMBOL` names,
`render.spec.ts`, `netlist.spec.ts`, `app-root.spec.ts`):**
- `renderSchematic` with `SYMBOL Misc\\triode` (double backslash as in
  LTspice exports; also single backslash `Misc\triode` and `/` variant
  `Misc/triode`) + library entry `triode` → symbol is rendered
  as resolved (no placeholder box).
- Grid points/unconnected pins: pins of the path-qualified symbol
  contribute to the junction matrix and pin markers (lookup as above).
- `symbolLookupKey('Misc\\triode')` → `triode`; if the last segment
  remains empty (e.g. `'Misc\\'`) → full trimmed name; plain names
  unchanged.
- `generateNetlist` with path-qualified symbol name + library entry
  `triode` → resolved (component line instead of error); unresolvable name →
  error message still names the **full** name.
- Viewer resolution status (`Symbole: n/n`) counts path-qualified
  symbols as resolved.

**Bugfix 2026-12-04 (include inlining from the model store,
`netlist.spec.ts`):**
- `!.lib MaxTubes.lib` + `models` map with key `maxtubes.lib` →
  directive is replaced by the file content (verbatim, line by line);
  `.include` and `.inc` likewise; non-includes (e.g. `.param`, `.op`)
  remain unchanged.
- Filename without extension (`!.lib maxtubes`) → fallback extensions
  `.lib`/`.sub`/`.mod`/`.cir` (first in hit order).
- Enclosing quotes (`!.lib "MaxTubes.lib"`,
  `!.inc 'x.lib'`) → are removed for the lookup.
- Nesting: model file content itself contains an
  include directive → expanded recursively; cycle (`a.lib`
  included `b.lib`, `b.lib` included `a.lib`) → each file embedded only once,
  no infinite recursion.
- No hit (file not in `models`) or `models` omitted →
  directive remains unchanged in the netlist (rgspice error downstream,
  **no** generator error).

**Bugfix 2026-12-04 (subcircuit deduplication, `netlist.spec.ts`):**
- Embedded model file content defines a `.subckt` block twice
  (same name, e.g. `ECL802T`) → second block (from `.subckt` line
  to the associated `.ends` inclusive) is dropped, first is kept;
  the netlist text contains the name only once.
- Case variant (`.subckt Foo` + `.subckt foo`) → both kept (rgspice
  compares subcircuit names case-sensitively); exact case duplicate → second
  block discarded.
- Different subcircuit names → unchanged (nothing discarded).
- Duplicate spread across two different model files → second block
  is also dropped (dedupe works on the entire final
  directive list, regardless of the source of the blocks).
- Nested duplicate block (inner `.subckt` inside the discarded block)
  → outer `.subckt` line to the associated `.ends` including all
  inner `.ends` dropped (depth counter).
- `.op` synthesis untouched: dedupe runs before the `.op` check; if
  `.op` is missing, it is still appended.

**Bugfix 2026-12-04 (comment stripping, `netlist.spec.ts`):**
- Bug case `!.param PRIML=392.5 ; TOTAL PRIMARY L (FROM SPECS).` →
  `.param PRIML=392.5` (inline comment removed, line without remaining token).
- Pure comment line (`; hello` as TEXT directive) → dropped
  entirely; `!.op ; Hinweis` → `.op` (and counts as an existing `.op`,
  no second one appended).
- Model file content with `;` inline comments → comments are
  removed line by line (applies recursively also to nested includes).
- `;` inside `"` strings (e.g. `.param X="a;b"`) → preserved
  unchanged; unterminated `"` protects the rest of the line.
- Include directive with trailing comment (`!.lib MaxTubes.lib ; note`) →
  is still inlined (comment comes before the filename lookup).

**Bugfix 2026-12-04 (subcircuit resolution from models,
`netlist.spec.ts`):**
- X line without `Prefix X` (subcircuit name = symbol name, e.g. `pot_log`)
  + model that defines the subcircuit → `.subckt` block is inlined
  (directive phase, before deduplication), X line
  unchanged.
- `Prefix X` + `Value` = subcircuit name → same resolution; `Prefix X`
  without `Value` token → no name, no resolution (rgspice error
  downstream).
- Name in no model file → unchanged (rgspice `unknown
  subcircuit` downstream); without `models` parameter → unchanged
  (backward compatible).
- Multiple files define the name → first in map order
  wins; name already defined (also by an inlined `.lib`
  include) → no inlining.
- Model file with `;` comments and nested `.include` →
  regular inlining path (stripping + recursion via
  `emitDirective`).
- If an inlined file (directly or via its
  nested `.include`) defines a **further** missing name →
  that one also resolves; both `.subckt` definitions are in the
  netlist (stability retry).

**Bugfix 2026-12-05 (`lib/sim` import + block symbol extraction,
`symbol-library.spec.ts` / `block-extract.spec.ts`):**
- `symbol-library.spec.ts`: directory with `lib/sim/pot_log.asc` →
  the `.asc` is captured verbatim as a model (key `pot_log.asc`,
  section 3 of the walk order); top-level `.asc` remains a schematic
  (**no** model — `asc` is not in the top-level extensions);
  `.asc` in other folders (`lib/dio/x.asc`, `foo/x.asc`) ignored.
- `block-extract.spec.ts` (pure core, parsed AST injected):
  - Schematic like `pot_log.asc` (resistors `{Ra}`/`{Rb}`, `!.param` TEXTs,
    FLAGs `1`/`2`/`3`) + symbol `pot_log` (3 pins, `PinName`/
    `SpiceOrder` 1–3) → `.subckt pot_log 1 2 3` block: component lines
    with net names, `.param` lines without `!` kept, `.op` of the child
    schematic removed, `.ends` at the end; the `models` entry is
    replaced, the input map otherwise unchanged.
  - No schematic (first non-empty line ≠ `Version 4`, parse error)
    or symbol basename not in `symbols` → entry unchanged.
  - Pin without `PinName` → error `block subcircuit '<name>' pin <k>
    has no name`; pin without matching net label → error
    `block subcircuit '<name>' pin <k> has no net label '<PinName>'`
    (k = 1-based position in `pinOrder()` order).
  - Port order = `pinOrder()` (SpiceOrder sorting), not
    the order of the `pins` array.
  - Child schematic contains its own block symbol → recursive
    expansion; cycle (schematic `a` contains `b`, `b` contains `a`) →
    error `recursive block '<name>'`.
  - `netsFromAst` (extracted from `netlist.ts`, shared
    net machine): net names/auto-numbering as in the generator —
    generator tests still cover the semantics.

**Bugfix 2026-12-05 (pairing rule, `symbol-library.spec.ts`):**
- `symbol-library.spec.ts`:
  - Directory with `lib/sym/pot_log.asc` + `lib/sym/pot_log.asy`
    (same folder) → the `.asc` is captured as a model (key
    `pot_log.asc`, section 4) **and** the symbol `pot_log`
    is stored; top-level pair `foo.asc` + `foo.asy` → model;
    case-insensitive pairing (`POT_LOG.ASC` + `pot_log.asy`).
  - `.asc` whose same-named `.asy` is in a **different** folder
    (jig pattern: `examples/jigs/x.asc` + `lib/sym/x.asy`) →
    **ignored** (remains schematic); broken `.asy` (`PARSE_ERROR`)
    still activates the pair (file-existence-based, not
    parse-based) → model captured, symbol not stored.
  - Collision `lib/sim/pot.asc` + paired `lib/sym/pot.asc`
    (+ `lib/sym/pot.asy`) → later entry (section 4) wins.
  - Zip variant: `lib/sym/pot_log.asc` + `lib/sym/pot_log.asy` →
    model (entry path).

**Bugfix 2026-12-05 (net names with illegal characters,
`netlist.spec.ts` / `block-extract.spec.ts`):**
- `netlist.spec.ts`: `sanitizeNetName` (unit): legal characters
  unchanged, `+` → `_2b`, `-` → `_2d`, `+5V` → `_2b5V`, `0` → `0`;
  FLAG `a b!` → `a_20b_21` and FLAG `---` → `_2d_2d_2d` (mapping,
  not removal; no "nothing left" case anymore).
- `netlist.spec.ts`: FLAGs `+`/`-` (fuse2 pattern) → component line with
  `_2b`/`_2d` as node names.
- `block-extract.spec.ts`: schematic with `+`/`-` FLAGs (fuse2 pattern) +
  pins `+`(1)/`-`(2) → `.subckt fuse2 _2b _2d` + body lines +
  `.ends`; pin `A` matches flag `a` (case-insensitive) → port is `a`
  (sanitized flag name, not the raw pin name).

**Bugfix 2026-12-05 (analysis filter in the netlist generator,
`netlist.spec.ts`; Task 38: `K` lines pass through):**
- `!.tran 0 1m` → line discarded (silent filtering, see
  „Netlist-Generator" → „`.op` synthesis"); `.op` is appended,
  since no `.op` directive remains.
- `.ac 1 100` / `.dc V1 0 5` / `.noise V1` / `.tf V1` → likewise
  discarded; case irrelevant (`.TRAN`, `.Ac` …).
- Non-analysis directives remain untouched: `!.param X=5`,
  `!.op`, unresolvable `!.inc missing.lib` (stays verbatim, rgspice
  reports the error).
- `K` lines (from Task 38): `!K1 L1 L2 1` and `!k2 L1 L2 1` →
  **passed through** (rgspice R11; numerically irrelevant for `.op`);
  a bare `k` also passed through (rgspice validation error
  downstream).
- Inlining: `.lib` expansion from a model file with
  `.tran`/`K` lines → `.tran` dropped, `K` and `.model` lines
  remain; `.op` synthesis untouched.

**From Task 37 (prefix-based synthesis, `netlist.spec.ts`):**
- Triode synthesis (`Prefix X`, `InstName V1a`, `Value 12AX7`, 3 pins)
  → `XV1a <pin nodes> 12AX7` (prefix unconditionally before the verbatim
  instance name; value = subcircuit name and in `referenced`).
- `Prefix X` + InstName that already starts with `X` (`X9`) → `XX9 …`
  (unconditional prepending, verified via `-netlist` probe).
- `Prefix X` without `Value` → `XV1a <nodes>` without name token, **no**
  generator error.
- `Prefix J` (jumper, 2 pins, without `Value`) → `JW1 <nodes> <nodes>`.
- Prefix missing / empty / other value (e.g. `R`) → `InstName`
  verbatim unchanged (no prefix added).
- `Lumex`-near fixture (`Misc\\triode`, `InstName V1a`, `Value
  12AX7`) → X line instead of `V1a …` (the Task-37 defect case).

**From Task 39 (multi-error collection in the netlist generator,
`netlist.spec.ts` / `block-extract.spec.ts` /
`app-root.spec.ts`):**
- `netlist.spec.ts`: two or more broken instances → `errors`
  contains **all** messages in AST order (no early
  return); broken instances produce no component line,
  valid instances around them are still emitted.
- `netlist.spec.ts`: single error → `errors` is a list
  with one entry (wording as before Task 39).
- `block-extract.spec.ts`: multiple faulty entries → all
  errors collected (deduplicated), entries stay verbatim.
- `app-root.spec.ts` (de + en): fixture with multiple
  generator errors → error block with heading
  „Netlist-Fehler (N)" / "Netlist errors (N)" and one line
  per error.

**From Task 40 (`simulate_op_collect`, rgspice R10 bridge,
`src/lib.rs` tests / `app-root.spec.ts`):**
- Rust `src/lib.rs` unit tests for `simulate_op_collect` (the export
  stays, Task 50): (1) success case → JSON **identical** to
  `simulate_op` (shared builder); (2) netlist with multiple parse
  errors → `Err` with **all** collected messages (count, line
  order, each with `(line N)`); (3) solver error (e.g. missing
  `.op`) → `Vec` of one element (rgspice semantics).
- `app-root.spec.ts`: the Task-40 web tests (mock `simulateOpCollect`,
  array throw → „Simulations-Fehler (2)" list) were **replaced by
  Task 50** (fail-fast run path; see „From Task 50" below) — the Rust
  collect tests above stay.

**From 2026-12-06 (result display on the schematic,
`dataflag.spec.ts` / `app-root.spec.ts`; the **viewer bullets** below
are superseded by Task 52 — labels/hover hints/progress live in the
read-only result tab and the task bar now, coverage in „**From
Task 52**"; the pure-module bullets stay):**
- `parseDataFlags`: `DATAFLAG x y "expr"` → `{x, y, expr}` in
  file order; unquoted expression → rest of the line; other
  extras (`IOPIN`, `WINDOW`, defect lines) ignored; missing/invalid
  coordinates → line dropped; no DATAFLAG → empty list.
- `evalDataFlag`: `round($*10)/10` with `$=320.04` → `320`; `round($)`
  with `$=-15.0` → `-15`; precedence/parentheses (`2+3*4` → `14`, `(2+3)*4`
  → `20`); unary minus (`-$*2`); `min`/`max` (2 arguments);
  unknown function (`foo($)`), syntax error (`2+`), division by 0
  → `null`.
- `formatDataFlagValue`: integer → integer string; `320.0` → `320`;
  `0.123456` → `0.1235` (4 decimal places, trailing zeros
  trimmed).
- Viewer: DATAFLAG in `extras` → `<g data-sim-labels>` after the schematic
  load with one `???` text per DATAFLAG; after successful `.op`:
  DATAFLAG on a net with result → formatted value **with
  ` V` suffix**; net not in result → `???` (without suffix).
- `netsFromAst`/`nameAtPoint` (Bugfix 2026-12-07): DATAFLAG in `extras`
  **in the middle of a wire segment** → `nameAtPoint` returns the
  net name of the segment (endpoint union); point **without** wire beneath
  it → like `nameAt` (isolated, own auto-name); `nameAt` itself
  unchanged (pin in the middle of the wire remains separate without BUSTAP,
  generated netlist identical with/without DATAFLAG in `extras`).
- Viewer (Bugfix 2026-12-07): DATAFLAG in the middle of a wire → after
  successful `.op` the segment net value (not `???`).
- Viewer: after a failed run (error block in the window body)
  and a successful run **without** warnings → window closed
  **and** body cleared (no `[data-sim-error]` left in the DOM).
- Viewer (label alignment, 2026-12-06): wire only to the right of the point →
  `text-anchor: end`; only left → `start`; vertical/both directions/
  no wire → `middle`.
- Viewer: success → simulation window stays closed
  (`[data-sim]` hidden), no result table; success with `warnings` →
  window opens only with warnings section.
- Viewer: progress card `[data-sim-busy]` (with bar element) visible
  during the run, hidden after success and after error.
- Viewer: hover targets (`[data-sim-hits]`) per wire/FLAG present; hover
  over a net with result → `[data-sim-hint]` visible with net
  name + `v(…) = …`; without result → hidden.

**From Task 42 (`ws-button`, `ws-button.spec.ts`):**
- Default variant → inner button class `btn-secondary` (and no
  `btn-primary`); `variant="primary"` → `btn-primary`.
- Slot text: host `textContent` = label; `buttonTitle` prop → inner button
  `title` attribute; `type` defaults to `button`, `submit` passes through.
- `disabled`: prop/attribute → inner button `disabled`; programmatic
  `host.click()` while disabled → handler **not** called (click guard);
  enabled → handler called (click bubbles to the host).
- `focusButton()` forwards focus to the inner button (the inner button is
  focused after `host.focusButton()`).
- Viewer spec: `buttonIn`/`buttonByLabel` match `button` **and**
  `ws-button`; the converted buttons keep their classes/data attributes on
  the host (`wizard-primary` class check, `[data-wizard-start]`,
  `[data-export-run]`, `[data-library-export]`, `[data-sim-ok]`,
  `[data-splash] .splash-primary`); the raw
  exceptions (menu titles/items, skip links) are unaffected.
  (`[data-sim-ok]` is gone with the simulation dialog — Task 52;
  `[data-splash-setup]` is gone with the setup button — Task 54.)

**From Task 43 (`ws-dialog`, `ws-dialog.spec.ts`):**
- Open/close: `open` prop reflects as the host attribute; host `display:none`
  while closed; card `role="dialog" aria-modal="true"`; `dialogTitle` renders in
  `.dialog-header` and the card is labelled by it (`aria-labelledby`).
- ✕: rendered only with `closable`; `aria-label` = `closeLabel`; click fires
  `dialog-close`.
- Escape: keydown fires `dialog-close` only while `open && escapeClose`;
  otherwise nothing (viewer chain gate).
- Drag: `pointerdown` on `.dialog-header` (button 0, not on a button) →
  `pointermove` on window sets `transform: translate3d(…)` +
  `.is-dragging`; clamp `max(0, (host − card) / 2)` per axis; `pointerup`
  ends (offset kept); second drag continues; ✕/non-primary button start no
  drag; `pointercancel` ends; closing (`open` → false) resets the offset
  (reopen → no transform).
- `headerDraggable=false` → header pointerdown starts no drag.
- Slots: default slot content and `footer` slot render inside the card
  (`display: contents` on the slot wrappers).
- Viewer spec (integration): all 7 overlays are `<ws-dialog>` hosts;
  `dialog-close` maps to the right close handler per dialog; Escape chain
  unchanged (Simulation → Export → Bibliothek → Settings → Info → menus;
  wizard/splash never receive `escapeClose`); backdrop click closes nothing;
  wizard ✕ leaves the splash open; `applyLanguage()` updates dialog
  `dialogTitle`/`closeLabel` props. The language-switch test awaits
  `page.waitForChanges()` after the select change (not the plain `flush()`):
  the dialog titles live on the `ws-dialog` children and their re-render is
  queued via `requestAnimationFrame`, which the jsdom `setTimeout` flush does
  not drain.

**From Task 44 (`ws-toolbar`, `ws-toolbar.spec.ts`):**
- Rendering: one `.menu-title` per menu in order; panel `data-menu-panel`
  per menu; `separator: true` item → `.menu-separator` row (no button);
  `disabled` item → the item button carries the `disabled` attribute;
  empty `items` → openable empty panel.
- Open/close: title click opens the panel (others stay hidden); clicking a
  second title switches; clicking the open title again closes (toggle).
- Outside click: a click outside the toolbar closes the open menu; clicks
  inside (title/item) never close via the document listener.
- Escape: keydown closes the open menu while `escapeClose`; with
  `escapeClose = false` the menu stays open (viewer chain gate).
- `menu-action`: clicking an enabled item fires the event with
  `detail.action` = the item's action and closes the menu; a disabled item
  fires nothing.
- Prop change: rebuilding `menus` (new labels) re-renders the titles/items
  and re-applies the open visibility (`openName` survives); `waitForChanges()`
  needed (re-render queued via `requestAnimationFrame`).
- Viewer spec (integration): `menu-action` maps 1:1 to the old handlers
  („Open…"/„Open Symbol…" click the hidden inputs, „Settings…" opens the
  settings window, view actions zoom, „Info" opens the info window,
  simulate runs `.op`); the Simulation entry is `disabled` without a
  schematic and active after `.asc` load (prop rebuild — the test awaits
  `page.waitForChanges()`); the Escape chain (settings open + menu open:
  first Escape closes settings, menu stays; second closes the menu) and the
  backdrop-click-closes-menu behavior unchanged; language switch rebuilds
  the menu labels.

**From Task 45 (`ws-canvas`, `ws-canvas.spec.ts`; migrated from `viewport.spec.ts`
+ viewer spec):**
- `viewport.spec.ts` (pure math, moved unchanged to `ws-canvas/`): pan
  delta, zoom anchor/target, fit/center, `pinchStep`, `gridRect`,
  `visibleViewBox` — all existing tests, imports retargeted.
- Host rendering: setting the `ast` prop renders into the shadow SVG
  (viewport `<g>` with the plan content, viewBox set); `ast = null` →
  empty host; `requestRender()` re-renders and **preserves the current
  transform** (k/tx/ty re-applied on the fresh viewport `<g>`).
- `symbols` data channel: without a map the instance symbol renders as the
  fallback box; after assigning `host.symbols` (`.asy` map) +
  `requestRender()` the resolved symbol renders (fallback gone) — the
  assignment itself triggers no render (no `@Watch`).
- Stencil re-render safety: the imperatively rendered SVG content survives
  a prop-change re-render (`page.waitForChanges()`).
- Zoom: wheel around the cursor (anchor invariant), `k` clamped to 0.1…50
  (both boundaries), `zoomIn`/`zoomOut`/`resetView`/`fitView` public
  methods, `canvas-zoom` event fires with the effective `k` (and not when
  `k` is unchanged, e. g. at the clamp boundary).
- Pan: free drag (pointerdown button 0 → `svg.panning` + 1:1 move;
  pointerup ends + `canvas-pan-end`), non-primary buttons do not pan,
  2→1 pinch handoff without jumps.
- Pinch: distance ratio → `k` with midpoint anchor, midpoint movement
  pans, degenerate start (distance 0) initializes on the first move,
  `pointercancel` ends like `pointerup`, 3+ pointers ignored.
- Plan grid: pattern + rect are the FIRST children of the viewport `<g>`
  after every render; grid bounds cover the visible region (letterbox:
  element aspect ≠ viewBox aspect); window resize recomputes the bounds.
- Context menu (2026-12-13 user request): `contextmenu` on the svg opens
  the hosted menu with `contextItems` (position at the click); selecting
  `zoom-fit` applies the `fitView()` effect (content fit) + closes; a
  right-button press that cancels a running rect drag skips the menu
  (one-shot flag, consumed on the `contextmenu`).
- Viewer spec (integration): the View-menu actions reach the canvas
  (`ws-canvas` public methods); the viewer no longer owns the SVG host
  (the `.canvas` div contains `<ws-canvas>`); the sim layers are appended
  into the element from `canvas.getViewportElement()` and survive a refresh.

**From Task 47 (`.tran` analysis + plot, `netlist.spec.ts` /
`plot.spec.ts` / `app-root.spec.ts` / `src/lib.rs` tests):**
- `netlist.spec.ts`: `!.tran 0 1m` **passes through** (no longer
  discarded); with `.tran` present **no `.op` is appended**; `.op` +
  `.tran` both present → both in the netlist (rgspice rejects the deck
  downstream); `.ac`/`.dc`/`.noise`/`.tf` stay in the drop-set (still
  discarded, `.op` appended); filter still applies to embedded model
  file contents; `hasTranDirective`: `.tran` line → true, no `.tran` →
  false, case-insensitive (`.TRAN`), `;` comment after the directive
  still counts, empty netlist → false.
- `plot.spec.ts` (pure, jsdom): nice ticks — step from {1, 2, 5}×10ⁿ
  for a synthetic range (e. g. 0…1e-3 → step 2e-4 or similar stable
  choice); degenerate: `min == max` → finite centered range (no
  NaN/Infinity in any attribute); no waveforms / `times.length <= 1` →
  placeholder (the passed `emptyText` argument), no polylines; polyline count =
  waveform count, colors cycle through `plotColors`; legend has one
  entry per waveform with the curve color.
- `app-root.spec.ts`: Simulation menu entry label „Analyse starten" /
  „Run analysis" (i18n `menuRunAnalysis`); DATAFLAG label shows
  the **last** sample value for a multi-sample result. The plot-UI
  cases moved to „From Task 48" (pane instead of dialog).
- Rust `src/lib.rs`: `simulation_json` includes `times` (`.op` →
  `[0.0]`; transient deck → the time stamps); existing error
  pass-through tests unchanged (rgspice message
  `no analysis specified — only '.op' is supported` stays valid for
  decks without any analysis directive).

**From Task 48 (split-pane plot, `app-root.spec.ts` /
`ws-canvas.spec.ts` tests):**
- `app-root.spec.ts`: **superseded by Task 52** — the plot pane is
  gone; the equivalent coverage (net-click toggle, legend-click
  removal, empty-selection hint) lives in the read-only result tab
  tests, see "**From Task 52**" below.
- `ws-canvas.spec.ts`: pan-start threshold (Task 48) — pointerdown
  alone arms/captures nothing; a move below 4 px neither pans nor
  captures (a plain click stays a click); the first move at/above
  4 px pans with the full delta from the press position (no jump);
  the 2-finger pinch captures both pointers on the 2nd pointerdown.

**2026-12-10 (simulation in a Web Worker, `wasm.spec.ts`; message
protocol updated by Task 50, see below):**
- Fake `Worker` injected into `globalThis` (jsdom has no workers):
  the run wrapper creates a module worker from a blob URL and posts
  `{id, netlist}`; `{ok: true, json}` reply resolves with the JSON
  string; worker `error` event → pending runs reject, the worker is
  terminated, the next run creates a fresh one; overlapping runs resolve
  independently by id (out-of-order replies); `Worker` undefined →
  fallback to the main-thread `ensureWasm` path.

**From Task 50 (simulation progress, rgspice R22,
`src/lib.rs` tests / `wasm.spec.ts` / `app-root.spec.ts`):**
- Rust `src/lib.rs` unit tests for `simulate_op_progress`:
  (1) `.tran` deck → first sample `(0, Tstop, 0)`, `tstop` ≈ the deck's
  `Tstop` (**approximate** compare — unit-suffix parsing can land one
  ulp off), time monotone non-decreasing, ≤ 101 samples, success JSON
  **identical** to `simulate_op` (shared builder); (2) `.op` deck →
  callback never fires, JSON identical to `simulate_op`; (3) parse
  error → single `Error::Simulation` (fail-fast), **0** samples.
- `wasm.spec.ts`: `simulateOpProgress` posts `{id, netlist}`; a
  `{ok: true, id, progress: {time, tstop, points}}` reply forwards to
  `onProgress` and keeps the run pending; `{ok: false, id, error}`
  rejects with exactly that **single string** (fail-fast error
  contract); the worker-error/duplicate-run/main-thread-fallback cases
  as above.
- `app-root.spec.ts`: **superseded by Task 52** — the progress
  mechanics (determinate bar + `t = …` text on the first sample,
  wall-clock timer while no sample arrives) moved from the simulation
  dialog to the task bar; the coverage lives in the Task 52 tests
  below. The Rust and `wasm.spec.ts` cases above are unchanged.

**From 2026-12-12 (Copy result button, `op-report.spec.ts`; user
request „copy result to clipboard" — the app-root part is superseded
by Task 52, the button is gone):**
- `op-report.spec.ts` (pure, synthetic `SimulationResult`s):
  `formatTranCsv` — header `time,<waveform names>` + one row per time
  sample (numbers via `String()`, decimal point); waveforms without
  samples skipped; missing sample → empty cell; empty `times` → header
  line only. (The function stays in `op-report.ts`, unused in the app
  path since Task 52.)

**From Task 52 (async simulation jobs, `job-queue.spec.ts` /
`ws-taskbar.spec.ts` / `app-root.spec.ts`):**
- `job-queue.spec.ts` (pure, injected `run`): FIFO order (submits run
  in submission order, one at a time — a held run keeps the next job
  `queued`); status transitions `queued → running → done` (result
  attached) and `queued → running → error` (message attached); a
  failing job does **not** block the queue (the next job still runs);
  progress forwarded per job (`onJobProgress(jobId, progress)` with
  the running job's id); `onChange` fired on every state change; job
  fields (`id`, `createdAt`, `netlist`, `snapshot`) stored as
  submitted; multiple submits while running all queue up.
- `ws-taskbar.spec.ts`: bar renders `activeText` + `timerText`
  (duration slot); progress `null` → indeterminate fill, ratio →
  determinate inline width + `pctText` shown, `undefined` → track
  hidden; list hidden by default, icon toggles it (drop-up); one row
  per job (newest first as given: label, analysis text, status text,
  duration); result button per `done`/`error` row fires
  `taskbar-action` with `{jobId, action: 'result'}`; **no result
  button in the bar** (Task 54); empty `jobs` → bar hidden.
- `app-root.spec.ts` (replaces the Task 33 simulation-dialog suite):
  - Submit: „Analyse starten" creates a job (netlist + deep-copied
    snapshot) and shows the running state in the task bar (busy text +
    indeterminate bar — **no timer**, Task 54); the task bar's list
    shows the job (`taskQueued`/`taskBusy`/`taskDone`/`taskError`
    texts).
  - `.tran` progress: the first sample switches the bar to the
    determinate fill (`time/tstop`) + percent text (Task 54 — no
    `t = …` text, no wall clock); a held `.op`-style run (no samples)
    stays indeterminate without percent.
  - Result tab: the result button of a **done** job opens a read-only
    tab (`tabResult` label) showing the snapshot SVG (`renderSchematic`
    of the snapshot, not the live AST) — `.op`: DATAFLAG labels with
    values + hover hints + OP report (`formatOpReport`) + warnings;
    `.tran`: plot section (empty → `plotHint`) + net-click toggle
    (`v(<net>)` curve/legend) + legend-click removal + DATAFLAG labels
    with the **operating-point** values (t = 0 sample; no t = 0 dump
    → `???`); the result
    button of an **open** job focuses the existing tab (no duplicate);
    ✕ closes the tab (switches back to the main tab), the job stays in
    the task list.
  - Errors: a **run error** (single fail-fast string) → job status
    `error` + the result button opens the **error dialog** with the
    verbatim message; a **generator error** (multi-error list) opens
    the error dialog with the `simNetlistErrors` heading + one
    `li[data-sim-error-line]` per error and creates **no job**; the
    error dialog is topmost in the Escape chain (first Escape closes
    it).
  - The main plan carries **no** sim layers anymore (no DATAFLAG
    labels/hover hints/hit layer after a run — the result display
    lives in the result tabs); the simulation dialog markup is gone.

**From Task 54 (UI follow-ups, `result-pan-zoom.spec.ts` /
`netlist.spec.ts` / `ws-taskbar.spec.ts` / `app-root.spec.ts`):**
- `netlist.spec.ts` (`firstAnalysisLine`): returns the first
  analysis-directive line of a netlist (`.tran 0 10m` / `.op`,
  case-insensitive keyword, trimmed), `null` when none; `.op`
  synthesis never adds the directive line to the netlist itself —
  the helper reads the **job netlist** lines only.
- `result-pan-zoom.spec.ts`: the snapshot `<svg>` carries a
  `<pattern>` + `.plan-grid` rect as first children of the viewport
  `<g>`; the pattern id is unique per panel (two panels → two ids);
  the grid rect bounds follow a transform change (`gridRect`).
- `ws-taskbar.spec.ts`: row renders label + `analysisText`;
  determinate progress renders `pctText`, indeterminate/hidden
  progress render no percent; **no** `.taskbar-bar-result` element.
- `app-root.spec.ts`:
  - **Main-tab label on load** (2026-12-13 bugfix): after a successful
    `.asc` load the main tab `.tab-label` shows the **file name** (the
    tab bar is rebuilt by `loadFile` — previously it kept the `tabPlan`
    fallback until the next tab/language event).
  - Result tab open + switch to the main tab → `.result-panels`
    container `hidden` (canvas gets the full viewer again).
  - Task bar while running: no timer text (no `timerText` content
    while `running`); `.tran` sample → `progress` ratio + `pctText`
    (`37 %`-style); finished job → duration text stays.
  - List rows carry the analysis text (`firstAnalysisLine` of the
    job netlist) after the label.
  - Completion toast: job `done` → `[data-toast]` visible with the
    job line; „Zeigen" opens/focuses the result tab; ✕ and auto-
    dismiss (~8 s) hide it; `error` → no toast; a second completion
    replaces the first toast.
  - Splash: no library → neither the footer primary „Schematic
    öffnen" nor a setup button; library loaded → footer primary
    visible; the version line renders `v<version> · Build …`.
  - Result panel snapshot shows the plan grid (pattern + rect
    present inside the viewport `<g>`).

**From Task 55 (result hover/cursor/divider, `result-pan-zoom.spec.ts` /
`app-root.spec.ts`):**
- `result-pan-zoom.spec.ts`:
  - The `panning` class (grab cursor) lands on the first ≥1 px move
    (not on pointerdown) and is removed on pointerup; a plain click
    never sets it.
  - **Middle-button rect zoom** (2026-12-13 gesture-model follow-up;
    **raw-rect rule**, 2026-12-13 user follow-up): `pointerdown` with
    `button: 1` starts a rect drag — the overlay
    `[data-result-selection]` always shows the **raw rect from the
    press corner to the pointer** (no aspect lock; `.rect-drag` class =
    crosshair cursor from the first ≥1 px move) and is removed on
    release; the release centers the rect: contain fit
    `k1 = min(vis.w/worldW, vis.h/worldH)` against the **visible
    viewBox** (`vis = visibleViewBox(vb, elementW, elementH)` —
    2026-12-13 bugfix; a letterboxed element — stubbed
    `getBoundingClientRect` — fits the enlarged visible frame, not the
    raw viewBox) + the rect world-center to the
    viewBox center (the same rule as the plot/main-plan rect); a
    **degenerate drag** (one dimension 0) zooms nothing; a right-button
    press during the drag cancels it.
   - **Clip-aware rect-zoom frame** (2026-12-13 bugfix, user report):
     when the svg sits in a clip wrapper `.result-schematic-area`
     (`.tran` panels) that is **shorter than the svg** (a divider drag
     froze the svg taller than the wrapper), the fit frame + the
     centering target are the **clipped visible region** —
     `clippedVisibleViewBox(vb, elementW, elementH, clipTop,
     clipHeight)` from the wrapper ∩ svg rect — so the rect world-center
     lands in the middle of what is actually visible, not in the middle
     of the hidden lower part (test: wrapper 400 px tall over a 600 px
     svg, stubbed rects → the fit uses the clipped height and the
     center is the clipped-region center). Unclipped (no wrapper, or
     wrapper ≥ svg) → the frame equals the plain visible viewBox.
- `app-root.spec.ts`:
  - `.tran` result panel: `[data-result-divider]` between plot and
    schematic (`role="separator"`); the schematic sits in the clip
    wrapper `.result-schematic-area`; `.op` panel: no divider, no
    wrapper.
  - Divider drag (pointerdown + pointermove with stubbed rects)
    resizes the plot: the plot `height` attribute changes to the new
    value (clamped ≥ 100 px and to the panel-height limit);
    `pointerup` ends the drag.
  - **The plan height follows the divider (2026-12-13 user report):**
    a divider drag (pointerdown + pointermove) applies **no inline
    styles** to the schematic svg (`style.flex`/`style.height` stay
    empty) — the height follows the wrapper via the CSS `flex: 1 1 0`
    (the former freeze — inline `flex: none` + measured px on the
    first drag — is gone; it pushed the plan out of the viewport when
    dragging down and left an empty band when dragging up). The
    visual follow behavior is GUI-verified (screenshot in the docs
    evidence).
  - The `.tran` hit targets carry the `result-hit` class (hover
    highlight + `copy` cursor); the `.op` hit targets do not.
  - `.tran` hover (whole-net highlight, follow-up 2026-12-13):
    `pointerover` on a hit target fills `[data-result-net-highlight]`
    with one overlay per hit target **of that net** (multi-segment
    nets highlight completely; other nets stay dark); hovering another
    target of the same net keeps the layer (same nodes, no rebuild);
    `pointerout` with the related target outside the layer clears it.
  - Clicks on hit targets toggle the curve at any time — there is no
    Space mode anymore (2026-12-13: the `space-pan` suppression tests
    are removed).
- `<ws-canvas>` cursor rules (main-tab follow-up 2026-12-13,
  `ws-canvas.spec.ts`):
  - Pointerdown alone does **not** add the `panning` class (idle cursor
    `default`); the first ≥ 1 px move adds it (grab cursor), a move
    below 1 px does not; pointerup/cancel removes it.
  - The second pointerdown of a pinch adds the `panning` class
    immediately; pan arming still happens at the 4 px threshold.
  - **Middle-drag rect zoom** (2026-12-13 follow-up): `pointerdown`
    with `button: 1` starts the rect drag (overlay
    `[data-canvas-selection]`, `.rect-drag` crosshair from the first
    ≥ 1 px move, 4 px arm threshold, late capture); the overlay shows
    the **raw rect** (press corner → pointer); the release
    contain-fits the rect into the **visible viewBox** (letterbox-aware,
    2026-12-13 bugfix) and centers it (`setViewport`
    → `canvas-zoom`); a **degenerate drag** zooms nothing; a
    right-button press during the drag cancels it; after a rect drag a
    plain click on a net wire still selects it (no click suppression).

**From 2026-12-13 (plot zoom/pan/units, `plot.spec.ts` /
`plot-gestures.spec.ts` / `app-root.spec.ts`):**
- `plot.spec.ts` (pure, jsdom):
  - `pickTimeUnit`: span 5e-3 s → `ms` (scale 1e3); 2 s → `s`; 3e-6 s
    → `µs`; 4e-9 s → `ns`; non-positive span → `s` fallback.
  - Time rebase: a result starting at 4.995 s → x labels read 0 … 5
    (`xOrigin` = first stamp, unit `ms`); `xMin`/`xMax` in display
    coordinates.
  - View: `buildPlotModel(..., view)` → ticks only inside the view
    range (the zoomed section shows new, finer ticks — labels move
    with the section); curve points clipped to the view (none outside);
    invalid view (empty span / non-finite) → full-range fallback.
  - **`fullRange`** (2026-12-13 gesture-model follow-up): the model
    carries the full raw data range incl. the 5 % y headroom and the
    degenerate ±0.5 handling — also while a zoomed view is active (the
    grid clip is bounded by it; the wheel/pinch zoom-out is unbounded
    and may pass it).
  - **0 V line** (2026-12-13 user request): `renderPlot` draws
    `[data-plot-zero-line]` (horizontal, dashed via
    `plotZeroLineDash`, full plot width, `plotGridColor`) exactly when
    `yMin ≤ 0 ≤ yMax` — including the edge case `yMax === 0` (line on
    the plot top edge); no element when 0 lies outside the visible y
    range; the line is drawn **after** the grid and **before** the
    axes/curves/labels (background).
  - **Grid clip** (2026-12-13 follow-up): `renderPlot` gives
    `[data-plot-grid]` a `clip-path` referencing a `<clipPath>` rect
    whose x bounds are the **mapped `fullRange` x projection** (a view
    wider than the data clips the grid to the data span; unique id per
    plot — two plots in one host document get different ids); the clip
    rect is present even when the view stays inside the data.
  - Clipped chunks (2026-12-13 bugfix): a waveform that leaves and
    re-enters a narrow y band several times → `PlotCurve.points` is an
    array of **chunks** (one per contiguous visible piece, each fully
    inside the view); `renderPlot` draws **one `<polyline>` per chunk**
    (`data-curve` on each) — no polyline connects two chunks across a
    clipped gap.
  - Units render (2026-12-13 follow-up): the unit stands after every
    tick number — y tick texts end in ` V` (voltage curves) / ` A`
    (current-only) / plain numbers (mixed), x tick texts end in the
    time unit (e. g. ` ms`); there is **no** `[data-plot-units]`
    element anymore.
  - `pickValueUnit` (2026-12-13 follow-up): magnitude 5e-3 → `mV`
    (scale 1e3); 2 → `V` (scale 1); 3e-6 → `µV`; 4e-9 → `nV`;
    2e-3 with base `A` → `mA`; non-finite/≤ 0 magnitude → scale 1,
    label = base. Model: a ±0.005 V waveform → `yUnitScale` 1e3,
    `yUnitLabel` `mV`; a ±0.002 A waveform → `mA`; mixed curves →
    scale 1, label `null`. Render: y tick **texts** are scaled
    (`formatOpNumber(tick.value × yUnitScale)`) while tick positions
    stay raw — e. g. points 0…0.01 V render `0 mV` … `10 mV`. A zero
    tick snaps to exactly `0` (no float-drift exponential noise like
    `-2.77556e-014 mV`).
  - Near-degenerate y range (float noise, e. g. points `5` and
    `4.999999999999994`) → treated as degenerate: `yMin`/`yMax` =
    value ±0.5; y tick labels stay distinct (no repeated identical
    label from 1e-15-step ticks).
  - `plotPixelToData`: stubbed rect → the domain corners/center map
    correctly (y inverted); a 0×0 rect (jsdom, no layout) → `null`.
- `plot-gestures.spec.ts` (2026-12-13 gesture model):
  - **Left-drag pan**: `pointerdown` with `button: 0` + drag ≥ 4 px
    translates the view (dragging right lowers `xMin`, dragging
    **down raises** `yMin`/`yMax` — content follows the pointer);
    the `panning` class lands on the first ≥1 px move; a drag below
    4 px → no `setView`; a drag starting on a `[data-legend-entry]`
    is still ignored (the legend click keeps working).
  - **Middle-drag rect zoom** (2026-12-13 gesture model; **raw-rect
    rule**, 2026-12-13 user follow-up): `pointerdown` with `button: 1`
    starts the rect mode (`.rect-drag` crosshair class from the first
    ≥1 px move; `preventDefault` — no auto-scroll; a drag starting on
    a legend entry counts too). The overlay `[data-plot-selection]`
    always shows the **raw rect from the press corner to the pointer**
    (no aspect lock, no dimension clamping); a **degenerate drag** (one
    dimension 0, e. g. purely horizontal) draws no overlay → the
    release zooms **nothing**; on release the rect's **center goes to
    the view center** — the rect's data range becomes the new view
    ("cover", the rect fills the plot) and the view is
    **safety-clamped to the full data range**.
  - Right-click cancel: `pointerdown` with `button: 2` **during a
    running drag** removes the overlay and the release zooms nothing;
    the same during a running pan drag ends it without further view
    updates. Without a running drag the right button does nothing.
  - **Two-finger pinch**: the second pointer starts the pinch (both
    captured immediately, `panning` class); the distance ratio
    (`zoomFactor = 1/r`) scales **both axes with one uniform factor**
    anchored at the midpoint (fingers apart = zoom in), the midpoint
    shift pans 1:1; a third pointer is ignored; lifting one finger
    ends the pinch; the pinch zoom-out follows the **unbounded uniform
    rule** — the factor applies as-is on both axes, the view may pass
    the data range.
  - Mouse wheel: `wheel` → `setView` with a cursor-centered zoom (the
    data point under the cursor keeps its position; scroll up shrinks
    the span, scroll down grows it); `preventDefault` runs (the page
    does not scroll); line/page delta modes normalize to pixels; the
    wheel during a running drag is ignored; `detach()` removes the
    wheel listener too.
  - **Uniform wheel factor, unbounded zoom-out** (2026-12-13 user
    follow-up): the plot-region wheel applies **one uniform factor to
    both axes**; zoom-in and zoom-out apply the factor **as-is** — the
    view may pass the full data range on both x sides (the grid clip
    marks the data boundary); **y is never clamped in the plot region**
    (y may pass the curve's max ranges — no per-axis edge clamp, no
    window slide, no no-op wall).
  - Axis-region wheel: the cursor over the y-axis strip (`clientX`
    inside the left margin) scales **only y** (x unchanged, y anchored
    at the cursor data point) and zooms y **freely — out beyond the
    data range included** (user exception); over the x-axis strip
    (`clientY` inside the bottom margin) **only x**, **clamped to the
    full time width**; the bottom-left corner belongs to the y strip.
  - Double-click → `setView(null)` (reset to the full range).
  - **No Space handling**: no `keydown`/`keyup` listeners on
    `document`, no `space-pan` class (the Space tests are removed).
  - `detach()` removes the listeners (a later drag does nothing).
- `app-root.spec.ts`: `.tran` result tab — the plot svg carries the
  gesture wiring: a middle-drag rect selection re-renders the plot with
  the zoomed section — **raw rect, centered release** (2026-12-13
  follow-up: the x tick labels fall inside the rect's x span and end in
  the visible-span unit; every tick text carries its unit suffix, no
  `[data-plot-units]`).

**From Task 56 (`ws-tab-bar.spec.ts` / `ws-plot.spec.ts` /
`ws-result-panel.spec.ts` / `ws-context-menu.spec.ts`, moved gesture
specs, `app-root.spec.ts`):**
- `ws-tab-bar.spec.ts`: renders the main tab + one `.tab` per result tab
  from the props (`mainLabel`/`tabs`); `.tab--active` on the active tab;
  `tab-activate`/`tab-close` carry `{ id }` (main tab fires only
  `tab-activate`, no ✕; result tabs both); the ✕ buttons carry
  `closeLabel`; new props (language change) re-render the labels
  (declarative prop sync).
- `ws-context-menu.spec.ts`: `openAt(x, y, items)` renders one entry per
  item (label + order, fixed position at the coordinates); selecting an
  entry fires `context-select` `{ id }` and closes; outside
  `pointerdown` closes; Escape closes (only while open); `close()`
  closes; the viewport clamp keeps the menu inside (stubbed menu size;
  no clamp without layout, e. g. jsdom). **Retargeting regression**
  (2026-12-13 user report): a composed `pointerdown` whose
  `composedPath()[0]` lies inside the menu shadow root (as a real click
  on an entry produces, retargeted at the document) does **not** close
  the menu — the outside check reads `composedPath()[0]`, never
  `ev.target`.
- `ws-plot.spec.ts`: renders via the `result` prop (`@Watch` →
  `renderPlot` content: polylines + legend; `emptyText` placeholder when
  nothing is drawn); the `height` prop sets the svg height attribute
  (`@Watch` → re-render); the view **persists across result changes**
  (zoomed → new filtered result stays zoomed); a legend click fires
  `plot-legend-click` `{ curve }`; `contextmenu` on the svg opens the
  menu with `contextItems`, selecting `zoom-fit` resets the view
  (full-range ticks again) + closes; a right-click **during a running
  drag** (`rightClickCancel()` set) does **not** open the menu;
  `resetView()` → full range.
- `ws-result-panel.spec.ts`: `.tran` panel structure — shadow children
  in order: `<ws-plot>` + `[data-result-divider]` +
  `.result-schematic-area` (with `[data-result-schematic]`); `.op` panel
  — labels (`[data-result-labels]`) + report (`[data-sim-report]`) +
  warnings (`[data-sim-warnings]`), **no divider**; a net click toggles
  `v(<net>)` (the plot re-renders with/without the curve), a
  `plot-legend-click` removes it; divider drag: clamps (≥ 100 px, panel
  height − 240 px) + no inline styles on the schematic (the plan
  height follows the divider); hover fills `[data-result-net-highlight]` (whole net);
  the schematic context menu `zoom-fit` → initial view (k=1/tx=0/ty=0);
  right-click during a drag = cancel, no menu.
- Moved specs (`ws-plot/plot-gestures.spec.ts`,
  `ws-result-panel/result-pan-zoom.spec.ts`): `attach…` returns the
  **handle** — `detach()` via the handle removes all listeners;
  `isDragging()` true while a drag runs; `rightClickCancel()` is
  one-shot (set when a right-button press cancels a running drag,
  consumed on read); `resetView()` (result-pan-zoom) restores the
  initial view (k=1/tx=0/ty=0). The gesture behaviour tests are
  unchanged.
- `app-root.spec.ts` (migration, assertions unchanged or minimally
  adapted): the tab-bar queries route through the `<ws-tab-bar>` shadow
  root (`[data-tab-bar]` stays on the host); result-panel content
  queries go through `panel.shadowRoot` (`[data-result-panel]`/
  `[data-job-id]` stay on the host, `[hidden]` assertions stay on the
  host); the plot svg is reached through the `<ws-plot>` shadow root;
  tab switching, divider drag/clamps, plot gestures and net clicks
  behave as before.

**From object selection (2026-12-13 user request, `render.spec.ts` /
`ws-canvas.spec.ts` / `app-root.spec.ts`):**
- `render.spec.ts`: a resolved `.asy` symbol and a fallback box each carry
  `data-sel="symbol"` + `data-sel-label` = `InstName`; an `.asc` text
  carries `data-sel="text"` + label = the displayed text (leading
  `;`/`!` stripped); wires/flags/graphics carry **no** `data-sel`.
- `ws-canvas.spec.ts`:
  - plain click on a symbol selects it: class `sel-glow` on the element
    (`getBoundingClientRect` stub, client px = scale × world box),
    `canvas-selection` fires with the label;
  - the hit test maps client px through the CTM into world coordinates
    (CTM scale 2: a click at the client center selects the symbol whose
    **world** box contains the world point — transform-aware);
  - a click **inside the symbol's bounding rectangle but off its strokes**
    selects the symbol (geometric hit-testing, smallest-area box wins);
    overlapping boxes resolve to the smallest containing box;
  - a second plain click replaces the selection (one glow, on the new
    element);
  - Ctrl+click adds/toggles: two selected elements glow; Ctrl+click on
    a selected element removes it again;
  - a click on empty space clears (no glow, event with empty list);
  - a pan drag (≥ 4 px) selects nothing; a re-render clears the
    selection (and fires the event with an empty list).
- `app-root.spec.ts`: a `canvas-selection` event updates the status-bar
  center span (one label → `selectionOne` text, several → `selectionMany`
  count text, empty → no text); a language change re-renders the
  selection text in the new language.

**From Task 58 (`sim-command.spec.ts` / `render.spec.ts` /
`ws-canvas.spec.ts` / `app-root.spec.ts`):**
- `sim-command.spec.ts`: parsing — `.tran` full (`.tran 0 5 4995m 1u
  startup uic`), partial (missing `Tstart`/`Tmaxstep` → empty), options
  in any order/case, `;` comments stripped, leading `!` tolerated,
  unknown directive (`.lib`, `.param`, garbage) → `null`;
  `isValidTstop` (plain, suffix `m`/`u`/`meg`/… → valid; empty/text →
  invalid); formatting — empty trailing fields omitted, `Tstart`
  positional `0` when `Tmaxstep` set, options in fixed order
  (`startup steady nodiscard step uic`), `nodiscard` dropped without
  `steady`, `Tprint = 0` fixed; round trip parse → format → parse.
- `render.spec.ts`: an `is_command` TEXT carries `data-directive="1"` +
  `data-directive-index` = its index in `ast.texts`; free text carries
  neither.
- `ws-canvas.spec.ts`: right-click on a `[data-directive]` element opens
  the menu with `contextItems` **plus** the `directiveContextItems`
  callback entries (callback receives the `data-directive-index`);
  selecting an entry re-fires `context-select` from the host with
  `{ id, directiveIndex }` (the original menu event does not reach the
  host); right-click without a directive hit → unchanged (plain
  `contextItems`, event untouched); the drag-cancel skip stays.
- `app-root.spec.ts`: `context-select` `{ id: 'edit-directive',
  directiveIndex }` opens the dialog with the parsed directive
  (`.tran 20u 10m` → Transient tab, `Tstop = 10m` pre-filled, text
  field regenerated); a `.lib` directive gets **no** edit entry (the
  `directiveContextItems` callback returns `[]`); `OK` writes the
  directive in place (`texts[i].text` = `!` + text field, position/
  `align`/`size` kept) + re-renders; `Cancel`/✕/Escape change nothing;
  invalid text field → `.sim-cmd-invalid` + `OK` disabled, a field
  change above heals the state (text regenerated, `OK` enabled);
  `Tstop` empty → inline error, `OK` disabled; both tab pages sit in one
  `.simcmd-pages` grid container (constant dialog size across tabs).

**From Task 59 (`symbol-move.spec.ts` / `render.spec.ts` /
`ws-canvas.spec.ts` / `app-root.spec.ts` / `netlist.spec.ts`):**
- `symbol-move.spec.ts`: `attachedWireEnds` — wire ends within
  `PIN_TOLERANCE` (LE) of a listed symbol's pin (world, `toWorld`) are
  attached (both ends when both pins belong to the symbol); ends beyond
  the tolerance stay unattached; unresolved symbols (no `.asy`) contribute
  no pins; multiple symbols merge. `rerouteWirePoints` — horizontal
  original → elbow `(F.x, P.y)`, vertical original → elbow `(P.x, F.y)`,
  diagonal original → larger-extent axis, aligned ends → straight (no
  elbow). `moveSymbolsWithWires` — listed symbols' `x`/`y` += delta, a
  one-ended wire is rerouted orthogonally (`via` set/removed, existing
  `via` rebuilt), a two-ended wire translates rigidly (`via` included),
  unattached ends stay, affected wire indices returned; attachment
  computed before the move.
- `render.spec.ts`: every wire renders as one `<polyline>` carrying
  `data-wire-index` = index in `ast.wires` (two points when straight,
  `via` points between the ends when bent); symbol `<g>`s (resolved
  **and** fallback) carry `data-sym-index` = index in `ast.symbols`.
- `ws-canvas.spec.ts`: press + move ≥ 4 px on an **already selected**
  symbol arms the drag — symbol `<g>` transforms get
  `translate(dx dy) <original>` prepended (cumulative world delta), the
  attached wire `<polyline>`s reroute orthogonally live, an armed
  release fires `symbol-drag-end` `{ indices, dx, dy }` from the host;
  a press below the threshold stays a selection click (no event); a
  press on an **unselected** symbol pans as before (no drag); a
  right-button press cancels the drag (transforms/wire geometries
  restored from the snapshot, no event); after the commit the next
  render **restores the selection** by `data-sym-index` (`sel-glow`
  back on, `canvas-selection` re-fired).
- `app-root.spec.ts`: `symbol-drag-end` → the AST symbols move, the
  attached wires reroute orthogonally (`moveSymbolsWithWires`), the
  schematic re-renders and the dragged symbols stay selected.
- `netlist.spec.ts`: `pointOnWire` walks the `via` segments — a point
  on an elbow leg of a bent wire names its net.

**Rubber-band selection (user request 2026-12-13, `ws-canvas.spec.ts`):**
- Ctrl+left press on empty space does NOT pan; a ≥ 4 px move arms the
  rubber band (dashed `[data-canvas-selection]` overlay) and every
  moved frame live-highlights — with the REAL selection glow
  (`sel-glow`) — the `[data-sel]` elements whose bbox **intersects**
  the rect (touching counts; elements leaving the rect lose the glow
  again). The glow set is the UNION of the current selection and the
  intersected elements (additive, user decision 2026-12-13).
- The release keeps that union as the selection (`canvas-selection`
  labels; no event when the union equals the selection); a Ctrl
  press+release below the threshold stays the Ctrl+click toggle; a
  Ctrl+drag on an already selected symbol draws the rect (no symbol
  drag, no `symbol-drag-end`); a right-button press or pointercancel
  cancels (overlay gone, preview glow removed, the previous selection
  keeps its glow); pinch/touch unaffected.

### Changelog
- 2026-12-13 - User request (rubber-band follow-up, same day): (1) the
  live highlight uses the **real selection glow** (`sel-glow`) instead
  of the separate `sel-preview` class (removed from `ws-canvas.css`);
  (2) the rubber band is **additive** (user change of mind): the glow
  set during the drag is the **union** of the current selection and the
  intersected elements — with A+B already selected, a rect around B+C
  shows A, B and C glowing before mouse-up, and A, B and C stay
  selected after the release (`setSelection` union; no event when
  nothing is added); a cancel (right button/pointercancel) removes the
  preview glow, the existing selection keeps its glow; (3) the white
  dashed **union rect** `[data-canvas-sel-rect]` around all selected
  elements was **removed** (user decision) — `sel-glow` is the only
  visual selection feedback; the rubber-band drag overlay
  (`[data-canvas-selection]`) stays. Tests: `ws-canvas.spec.ts` —
  rubber-band block reworked (additive glow, union on release, cancel
  keeps the selection), object-selection tests no longer assert the
  union rect (the CTM test now verifies the hit test's world mapping).
  GUI: `rubber-band-additive-0.2.13.jpeg` (see „Evidence (GUI
  acceptance)"; DOM verification, no image input). Docs: „Object
  selection", „Required test cases". Version 0.2.13.
- 2026-12-13 - User request: **rubber-band selection** — Ctrl/Cmd +
  left press + drag draws a selection rectangle instead of panning
  (user decisions: it **wins over the symbol drag** on an already
  selected symbol; the release **replaces** the selection). The
  overlay reuses the rect-zoom `[data-canvas-selection]` rect (raw
  rect, 4 px arm threshold, `rect-drag` crosshair); **live preview**
  while dragging: every `[data-sel]` element whose world-space bbox
  **intersects** the rect (touching counts, not full containment —
  user clarification) carries the new `sel-preview` class
  (`ws-canvas.css`, dim single-layer glow); on release the selection
  is set to the intersected elements (`setSelection` — `sel-glow` +
  union rect + `canvas-selection` per the existing contract), below
  the threshold a Ctrl press+release stays the Ctrl+click toggle, a
  right-button press or `pointercancel` cancels (overlay + preview
  gone, selection untouched); touch/pinch unaffected. Tests:
  `ws-canvas.spec.ts` (new „rubber-band selection" block: no pan,
  arm + live preview incl. touching, release replaces, toggle below
  threshold, rect wins over the symbol drag, right-button/
  pointercancel cancel). GUI: `rubber-band-selection-0.2.12.jpeg`
  (see „Evidence (GUI acceptance)"; DOM verification, no image
  input). Docs: „Object selection" → „Rubber-band selection",
  „Required test cases". Version 0.2.12.
- 2026-12-13 - User request (Task 59 follow-up): (1) the **selection
  survives the drag commit** (mouse-up) — `<ws-canvas>` remembers the
  dragged `data-sym-index`es and re-applies `sel-glow` +
  `canvas-selection` right after the commit re-render (the general
  „re-render clears the selection" contract stays for other
  re-renders); (2) wires reroute **orthogonally** during a drag
  („Umbiegen mit Knick", LTspice-style, only during the drag —
  existing `.asc` wires keep their geometry): `Wire` gains the
  web-side-only optional `via` (elbow points; the Rust parser never
  emits it, connectivity/junctions/netlist use the two ends only),
  `rerouteWirePoints` builds the L-path (segment at the moved end
  keeps the wire's original axis, aligned ends → straight, one elbow
  at most), a two-ended wire translates rigidly (`via` included).
  Every wire now renders as one `<polyline points>` (straight = two
  points); `pointOnWire` and the result panel's wire hit targets +
  hover overlays walk the `via` segments. Tests: `symbol-move.spec.ts`
  (reroute + via cases), `render.spec.ts` (polyline), `ws-canvas.spec.ts`
  (live reroute, sticky selection), `app-root.spec.ts` (full gesture,
  selection kept), `netlist.spec.ts` (elbow leg), `ws-result-panel.spec.ts`
  (polyline overlays). GUI: DOM-verified (no screenshot — browser window
  not visible; see „Evidence (GUI acceptance)"). Docs: „Symbol drag
  (Task 59)", render table, „Object selection", „Required test cases".
  Version 0.2.11.
- 2026-12-13 - User report (Task 59 follow-up): dragging a selected
  symbol panned the plan instead of moving the symbol. Cause: the drag
  candidate used `closest('[data-sel="symbol"]')` on the event **target**
  — it only fired when the press landed on the symbol's thin strokes,
  while the selection click uses the geometric bbox test (the whole
  symbol rectangle is pressable); a press in the symbol's empty middle
  therefore fell through to the pan. Fix: `onPointerDown` runs the same
  geometric hit test (`selectionHitAt`, extracted from
  `handleSelectionClick`) — a press inside the bbox of an **already
  selected** symbol starts the drag with no pan bookkeeping (a press
  either drags the symbol or pans the plan, never both). Tests: new
  `ws-canvas.spec.ts` case (press on the SVG in the bbox → drag, no
  pan); the 1:1-pan test's CTM stub gained `inverse()` (the pointerdown
  hit test reads it). GUI: `task59-drag-bbox-fix-2026-12-13.png` (see
  „Evidence (GUI acceptance)"; DOM verification, no image input). Docs:
  „Symbol drag (Task 59)". Version 0.2.10.
- 2026-12-13 - User request (Task 59): **drag selected symbols** in the
  main plan — attached wire ends follow and stay connected (straight
  lines). A press on an **already selected** symbol starts a drag
  candidate; it arms at the 4 px `PAN_START_THRESHOLD_PX` (a plain click
  stays a selection click); press on empty/unselected space stays a pan.
  Free move (no grid snap); flags/texts/graphics/BUSTAPs never move;
  right-button press or `pointercancel` cancels (snapshot restored, no
  event). Attachment: a wire end within `PIN_TOLERANCE` of a dragged
  symbol's pin (world coords via `toWorld`, resolved `.asy` pins only)
  moves with the symbol — chains stay connected because connectivity is
  endpoint coincidence. `<ws-canvas>` does the live DOM updates
  (`translate(dx dy)` prepended to the symbol `<g>` transforms, attached
  wire `<line>` ends re-set, selection rect refreshed) and fires
  `symbol-drag-end` `{ indices, dx, dy }` (bubbles, composed) on the
  armed release; `<app-root>` applies `moveSymbolsWithWires()` to the AST
  + re-render (clears selection — existing DOM-based selection contract;
  no undo). Pure logic in `web/src/edit/symbol-move.ts`; `render.ts`
  exports `PIN_TOLERANCE` + `data-wire-index`/`data-sym-index` channels.
  Known/documented consequences: junctions + unconnected-pin circles are
  stale during the drag (fixed on the commit re-render). Tests:
  `symbol-move.spec.ts` (13), `render.spec.ts` (data channels),
  `ws-canvas.spec.ts` (5 drag tests), `app-root.spec.ts` (commit
  handler, 2). GUI: `task59-symbol-drag-2026-12-13.png` (see „Evidence
  (GUI acceptance)"; DOM verification, no image input). Docs: „Symbol
  drag (Task 59)", „Required test cases". Version 0.2.9.
- 2026-12-13 - User request (Task 58 follow-up): the „Edit Simulation
  Command" dialog must not change size when switching between the
  `Transient` and `DC op pnt` tabs. Both tab pages now sit in one grid
  container (`.simcmd-pages`, `display: grid`, each page `grid-area: 1/1`)
  — the page area always keeps the height of the tallest page; the
  inactive page is hidden with `visibility: hidden` (CSS override of the
  `hidden` attribute, attribute kept; no a11y/pointer impact). Tests:
  `app-root.spec.ts` (pages share the grid container + `hidden` toggle
  unchanged). GUI: `simcmd-tab-size-stable-…` (card rect identical on
  both tabs; DOM-measured). Docs: „Simulation Command Dialog (Task 58)".
  Version 0.2.8.
- 2026-12-13 - User request (Task 58): right-click on a SPICE directive
  in the main plan → context menu „Edit" entry → dialog „Edit
  Simulation Command" (tabs `Transient` + `DC op pnt` only, per
  `docs/spec/ltspice_edit_simulation_command_dokumentation.md`).
  `render.ts` marks `is_command` TEXTs with `data-directive` +
  `data-directive-index`; `<ws-canvas>` gains the prop
  `directiveContextItems` (callback, consumer decides per directive) +
  `[data-directive]` hit test + enriched `context-select` re-fire
  `{ id, directiveIndex }`; `<app-root>` shows the edit entry only for
  `.tran`/`.op` directives (first token) and opens the dialog — field ↔
  text field „last change wins", invalid text field red (`.sim-cmd-invalid`)
  with `OK` disabled until healed, minimal validation (`Tstop`), `OK`
  writes the directive in place into the AST + re-render. Pure logic in
  `web/src/sim/sim-command.ts`. New i18n keys (`ctxEditDirective`,
  `simCmd*`). Tests: `sim-command.spec.ts` (parse/format/validate),
  `render.spec.ts` (`data-directive`), `ws-canvas.spec.ts` (directive
  hit → merged items + enriched re-fire), `app-root.spec.ts` (dialog
  open/pre-fill, `.lib` → no entry, OK in place, Cancel/✕/Escape,
  invalid → red + `OK` disabled + heal, empty `Tstop` error, `.op`
  blur → tab switch). GUI: screenshots `simcmd-context-menu-…`,
  `simcmd-dialog-tran-…`, `simcmd-ok-updated-…` (see „Evidence (GUI
  acceptance)"; DOM verification, no image input). Docs: „Simulation
  Command Dialog (Task 58)", „Canvas component (Task 45)", „Structure",
  „Required test cases". Version 0.2.7.
- 2026-12-13 - User request (selection glow color): `.sel-glow` changes
  from the single white `drop-shadow(0 0 3px #FFFFFF)` to a four-layer
  warm glow: `drop-shadow(0 0 1px rgba(255,240,210,1))
  drop-shadow(0 0 3px rgba(255,165,50,1)) drop-shadow(0 0 7px
  rgba(255,120,15,0.95)) drop-shadow(0 0 16px rgba(240,90,0,0.75))`
  (web/src/components/core/ws-canvas/ws-canvas.css). Class mechanics,
  semantics and the white union rect are unchanged. Version 0.2.6.
- 2026-12-13 - User report (object-selection bugs, 2 points): (1) **The
  selection rect sat far from the selected symbol**: the union rect was
  built from `getBBox()`, which returns the element's **local** box and
  excludes the symbol `<g>`'s own `transform` — the rect landed near the
  viewBox origin. Fix: world-space boxes are computed from
  `getBoundingClientRect()` (client px) mapped back through
  `clientToViewBox()` and the viewport transform (`world = (root − t)/k`).
  (2) **Clicking required too-precise aim**: hit-testing used
  `closest('[data-sel]')`, which only hits painted strokes. Fix:
  geometric hit-testing — the click point (world coords) is tested against
  the world-space bbox of every `[data-sel]` element, smallest-area
  containing box wins, so the **entire rectangle around a symbol** is
  clickable; a click outside every box clears the selection. Tests:
  `ws-canvas.spec.ts` (rect at the transformed world position,
  off-stroke click inside the bbox selects, overlapping boxes resolve to
  the smallest). GUI: screenshot `selection-bbox-click-2026-12-13.jpeg`
  (see „Evidence (GUI acceptance)"; DOM verification, no image input).
  Docs: „Object selection", „Required test cases". Version 0.2.5.
- 2026-12-13 - User request (object selection on the main plan): a left
  click **selects circuit symbols and `.asc` directives** (scope: resolved
  `.asy` symbols, fallback boxes, `.asc` texts — wires/flags/graphics stay
  unselectable). `renderSchematic()` marks them with `data-sel` +
  `data-sel-label` (pure data channel, no contract change); `<ws-canvas>`
  handles the click semantics (plain click = select, Ctrl+click =
  toggle/add, click on empty space = clear — only when the pointer never
  armed a pan, so pan drags and rect drags stay unaffected); visual
  feedback = `sel-glow` class (CSS `drop-shadow`) on every selected
  element + **one** dashed white low-opacity rect (`[data-canvas-sel-rect]`)
  spanning the union bbox of all selected elements inside the viewport
  `<g>` (pans/zooms with the plan; skipped without a usable `getBBox`).
  New event `canvas-selection` `{labels}`; a re-render clears the
  selection. `<app-root>` shows it in a new **status-bar center span**
  (`.status-selection`, `flex: 1`, centered) with new i18n keys
  `selectionOne`/`selectionMany` (de „Ausgewählt: R27" / „Ausgewählt: n
  Objekte", en „Selected: R27" / „Selected: n items"), re-synced on
  language change. Web only, no Rust changes, no new dependencies. Tests:
  `render.spec.ts` (data attributes), `ws-canvas.spec.ts` (click/Ctrl+
  click/clear/glow/union rect/pan-drag guard/re-render clear),
  `app-root.spec.ts` (status span + language sync). GUI: screenshot
  `object-selection-multi-2026-12-13.jpeg` (see „Evidence (GUI
  acceptance)"; DOM verification, no image input). Docs: „Canvas
  component (Task 45)" → „Object selection", „Behavior of `<app-root>`"
  (status bar), „Structure", „Required test cases". Version 0.2.4.
- 2026-12-13 - User report (context menu broken, 3 points): (1) **Retargeting
  bug — „Zoom to fit" did nothing with a real mouse**: the document
  `pointerdown` listener of `<ws-context-menu>` checked `ev.target`,
  which the browser **retargets** to the consumer host across the shadow
  boundary — on a click on a menu item the check was false, the menu
  closed on the item's pointerdown, and the `click` never selected the
  entry (plot + result schematic: menu opened, action never ran). Fix:
  the outside check reads `composedPath()[0]` (host + shadow root count
  as inside), same pattern as `<ws-toolbar>` `onDocClick`. (2) **Main
  plan had no context menu at all** (no `contextmenu` handler in
  `<ws-canvas>`): the component now hosts its own `<ws-context-menu>`
  (plot pattern, created in `componentDidLoad`) — new prop
  `contextItems` (plain data channel, no `@Watch`); `contextmenu` →
  `preventDefault` + `openAt(clientX, clientY, contextItems)`, skipped
  while a right-button press just canceled a running drag (one-shot
  flag in the existing button-2 drag-cancel branch); selecting
  `zoom-fit` → `fitView()` (content fit — analogous to „An Fenster
  anpassen"). (3) `<app-root>` passes `contextItems` to the declarative
  `<ws-canvas>` and re-syncs them on a language change (like the result
  panels). Web only, no Rust changes, no new dependencies. Tests:
  `ws-context-menu.spec.ts` (retargeting regression — composed pointerdown
  with the real path keeps the menu open), `ws-canvas.spec.ts` (menu
  opens with `contextItems`; `zoom-fit` = the `fitView()` effect;
  drag-cancel suppression, one-shot). GUI evidence:
  `context-menu-zoom-fit-2026-12-13.jpeg` (all three surfaces verified
  live with retargeting-faithful events, see „Evidence (GUI
  acceptance)"). Version 0.2.3.
- 2026-12-13 - User request (`.tran` operating-point display): the
  `.tran` result tab now carries **DATAFLAG labels with the operating
  point values** — the t = 0 sample (`points[0]` when `times[0] === 0`)
  is the DC operating-point solution (rgspice solves the pre-transient
  op and dumps t=0 first on `.tran` runs without `uic`; `Tstart` gates
  output only — verified empirically, matches the standalone `.op`
  within convergence tolerance). No t = 0 sample (`uic` or
  `Tstart > 0`) → labels stay `???` (rgspice does not export the
  pre-transient op for those decks). Same label rendering as `.op`
  (anchor, `dataFlagColor`, unit suffix). Tests: `.tran` result tab
  labels (t=0 value; `???` without t=0) in `app-root.spec.ts`.
  Evidence: screenshot `tran-op-dataflag-labels-2026-12-13.jpeg`.
  Version 0.2.2.
- 2026-12-13 - User report (split divider): **the plan height follows
  the divider drag** — supersedes the freeze/no-rescale rule that came
  with the draggable divider. Symptoms: dragging down pushed the plan
  down without changing its height (its lower part got clipped by the
  wrapper), dragging up left an empty band below the plan. Cause: the
  divider drag froze the schematic height on the first real-layout
  move (inline `flex: none` + measured px), so the svg kept a fixed
  height while `.result-schematic-area` filled the remaining space.
  Fix: the freeze is removed — the schematic keeps its CSS sizing
  (`flex: 1 1 0`, `min-height: 240px`, no inline styles), its height
  follows the wrapper, and the plan rescales via
  `preserveAspectRatio="xMidYMid meet"`. Clamps unchanged (plot
  ≥ 100 px, panel height − 240 px); the clip wrapper stays (min-height
  edge case; the clip-aware rect-zoom frame remains as a defensive
  fallback). Tests: the two freeze tests replaced by a
  no-inline-styles assertion (`ws-result-panel.spec.ts`,
  `app-root.spec.ts`). Evidence: screenshot
  `divider-height-follows-2026-12-13.jpeg`. Version 0.2.1.
- 2026-12-13 - Task 56 (Stencil components: plot host, tab bar,
  result pane/split divider + context menu, user request): the
  imperative markup building left `<app-root>` — four reusable Stencil
  components (`shadow: true`), `app-root.tsx` keeps composition + state
  bridge only: (1) **`<ws-tab-bar>`** — declarative (props
  `mainLabel`/`tabs`/`activeTab`/`closeLabel`, events
  `tab-activate`/`tab-close` `{id}`); `renderTabBar()` becomes a prop
  sync, the host keeps `[data-tab-bar]`. (2) **`<ws-plot>`** —
  ws-canvas pattern: shadow `<svg data-result-plot class="result-plot">`,
  props `result`/`emptyText`/`height` (@Watch)/`renderConfig`/
  `contextItems`, `@Method requestRender`/`resetView`, event
  `plot-legend-click` `{curve}`; owns the plot view state
  (`PlotView | null`) + the width `ResizeObserver`; `plot-gestures.ts`
  moved here — attach returns the handle `{detach, isDragging,
  rightClickCancel}` (one-shot flag: a right-button press during a
  running drag cancels the drag and suppresses the context menu —
  Task 57 interplay). (3) **`<ws-result-panel>`** — the whole
  `buildResultPanel` content (schematic render, hit targets, whole-net
  highlight, DATAFLAG labels, hover hint, OP report, warnings, divider
  drag incl. the measure-before-freeze order and clamps), imperatively
  built like before; props `job`/`symbols`/`renderConfig` + resolved
  texts; `result-pan-zoom.ts` moved here — the handle adds `resetView`
  (initial view); hosts its own `<ws-context-menu>` for the schematic.
  (4) **`<ws-context-menu>`** — generic (`@Method openAt(x, y,
  items)`/`close()`, event `context-select` `{id}`, viewport clamp,
  closes on select/outside click/Escape, no hardcoded text); first
  entry **„Zoom to fit view"** (new i18n key `ctxZoomFit`, de/en
  identical — user wording) in the plot (full data range, like the
  double-click reset) and the result schematic (initial view); the main
  plan (`<ws-canvas>`) is **not** touched (task scope). The
  data-attribute contract is unchanged (`data-tab-bar`,
  `data-result-panels`/`data-result-panel`/`data-job-id`,
  `data-result-plot`, `data-result-divider`, `data-result-schematic`,
  … stay on the same elements — the spec queries route through the new
  shadow roots); the pure modules (`sim/plot.ts`, `render.ts`) are
  unchanged; no CSS behavior change (styles moved with the components,
  host rules stay with the consumer); no new dependencies, no Rust, no
  JSON/WASM contract. Tests: four new spec files + the moved gesture
  specs (handle contract); `app-root.spec.ts` migrated (shadow-root
  queries), assertions unchanged or minimally adapted. Docs: four new
  component sections, „Structure", „Behavior of `<app-root>`", „Read-only
  result viewer", „Required test cases", „Evidence (GUI acceptance)".
  GUI evidence: `task56-result-panel-2026-12-13.jpeg` (tab bar + plot +
  divider + schematic), `task56-context-menu-plot-2026-12-13.jpeg`
  (plot menu + zoom/reset end-to-end),
  `task56-context-menu-schematic-2026-12-13.jpeg` (schematic menu),
  `task56-divider-drag-2026-12-13.jpeg` (plot 400 → 160 px, schematic
  frozen) — all DOM-verified. Version 0.2.0 (user-requested minor
  jump from 0.1.x).
- 2026-12-13 - Deployment: 0.1.3 published on GitHub Pages (rebuild
  via `web/build.ps1` incl. `.nojekyll`, commit `6fc864c`, subtree
  push `f12061f` to `gh-pages`); live acceptance evidence
  `gh-pages-live-013-2026-12-13.jpeg` (splash `v0.1.3`, served
  `index.esm.js` + `.nojekyll` verified).
- 2026-12-13 - Bugfixes (user report, 2 points): (1) **Divider drag
   no longer enlarges the plan** — the height freeze in the divider
   `pointermove` applied `flex: none` **before** measuring
   `schematic.clientHeight`; that style change drops the flex-stretch
   sizing and the svg jumps to its intrinsic aspect-ratio height (no
   CSS height pin), so the freeze captured the inflated height and the
   plan visibly zoomed in on the first drag. The freeze now measures
   first (guarded `> 0`) and applies the styles after. (2) **Rect-zoom
   targets the clipped visible region** — after such a freeze the svg
   can be taller than its clip wrapper `.result-schematic-area`; the
   release fit/centering used the full svg rect, so the rect
   world-center could land in the hidden lower part (wrong area). New
   pure `clippedVisibleViewBox(vb, ew, eh, clipTop, clipHeight)` in
   `ws-canvas/viewport.ts`; the rect release fits + centers against
   the wrapper ∩ svg rect (top-anchored; unclipped → identical to the
   plain visible viewBox). Tests: `app-root.spec.ts` (dynamic
   `clientHeight` stub — frozen height = stretched height),
   `result-pan-zoom.spec.ts` (clip-aware fit/centering),
   `viewport.spec.ts` (`clippedVisibleViewBox` unit tests). GUI
   evidence: `divider-freeze-rectzoom-2026-12-13.jpeg`. Version 0.1.3.
- 2026-12-13 - Deployment: 0.1.2 published on GitHub Pages (rebuild via
  `web/build.ps1` incl. `.nojekyll`, commit `87e0ad8`, subtree push
  `39ad836` to `gh-pages`); live acceptance evidence
  `gh-pages-live-012-2026-12-13.jpeg`.
- 2026-12-13 - Bugfixes (user report, 2 points): (1) **Main-tab label
  updates on load** — after a successful `.asc` load the tab bar is
  rebuilt, so the main tab shows the file name immediately (previously
  it kept the `tabPlan` fallback „Plan" until the next tab/language
  event). (2) **Rect-zoom fits the visible viewBox** — the contain fit
  of the middle-drag rect zoom (result schematic + main plan) used the
  raw `viewBox`; with `preserveAspectRatio="xMidYMid meet"` and a
  deviating element aspect the **visible** region is larger (letterbox),
  so the fit frame was wrong (wrong aspect / jumpy zoom level,
  especially after a divider drag changed the schematic area). Both
  rect-zoom implementations now fit `min(vis.w/worldW, vis.h/worldH)`
  with `vis = visibleViewBox(parseViewBox(), elementW, elementH)`; the
  centering target (viewBox center) is unchanged (= visible center).
  `fitView()`/`resetView` keep the configured viewBox (out of scope,
  not reported). Tests: `app-root.spec.ts` (main-tab label = file name
  after load), `result-pan-zoom.spec.ts` + `ws-canvas.spec.ts`
  (letterbox rect-zoom fits the enlarged visible frame). GUI evidence:
  `rect-zoom-letterbox-2026-12-13.jpeg` (see „Evidence (GUI
  acceptance)"). Version 0.1.2.
- 2026-12-13 - User request (plot follow-up, 2 points): (1) **Zoom-out
  without x-side limit** — the plot-region wheel/pinch zoom-out is no
  longer limited by the x-side room to the full data range: the uniform
  factor applies **as-is** in both directions, the view may pass the data
  range on both x sides (y was already free); `limitZoomOut` is removed.
  The x-axis strip keeps its full-time-width clamp, the rect zoom keeps
  its safety clamp, pan stays unbounded. (2) **Grid stops at the data
  range** — `renderPlot` clips the background grid (`[data-plot-grid]`)
  to the **x-projection of `PlotModel.fullRange`** (unique `<clipPath>`
  id per plot, module counter like the plan-grid pattern id): whenever
  the view passes the data range (zoom-out or pan) the grid ends at the
  data boundary — the visible mark that the plot ends there. Versioning
  rule added (`AGENTS.md`): patch bump per task. Docs: "Plot
  zoom/pan/units", "Required test cases", Structure.
- 2026-12-13 - User request (gesture follow-up, 5 points): (1) **Rect
  zoom on the main (editable) plan** — `<ws-canvas>` joins the gesture
  model: middle-click + drag spans the **raw rect** (overlay
  `[data-canvas-selection]`, `.rect-drag` crosshair from the first ≥ 1
  px move, 4 px arm threshold, late capture; right-click cancels); the
  release contain-fits the rect into the viewBox and centers it
  (`k1 = min(vb.w/worldW, vb.h/worldH)`, rect world-center → viewBox
  center — a small drawn square ends up completely visible) via
  `setViewport` (fires `canvas-zoom`); fit basis = the configured
  viewBox (`parseViewBox()`), same as `fitView()`. (2) **Uniform wheel
  factor** (plot region) — the mouse wheel applies **one uniform factor
  to both axes** (the aspect ratio of the zoom factor never changes via
  the wheel); zoom-in applies as-is, zoom-out is limited by the **x-side
  room** (`f_max = min((ax − xMin_full)/dL, (xMax_full − ax)/dR)` with
  `dL = ax − xMin`, `dR = xMax − ax`; non-positive sides skipped, a
  numerator ≤ 0 ⇒ no zoom-out allowed); if the limited factor reaches
  ≤ 1 → **no-op** (fixes "only the remaining axis zooms" at the
  zoom-out wall). (3) **y free in the plot region** — the plot-region
  wheel no longer clamps y to the data range (y may pass the curve's max
  ranges); the former per-axis edge clamp / window slide is removed from
  the plot region; the y-axis strip stays free, the x-axis strip keeps
  its full-time-width clamp. (4) **New rect rule** (all three views:
  plot, result schematic, main plan) — the overlay always shows the
  **raw rectangle** from the press corner to the pointer (no aspect
  lock, no dimension clamping); a degenerate drag (one dimension 0) → no
  overlay, no zoom; on release the rect's **center goes to the view
  center**: the plot takes the rect's data range as the new view
  ("cover", safety-clamped to the full data range), the uniform-k views
  (schematic, main plan) contain-fit the rect + center it. (5) **Pinch**
  adopts the same uniform model (factor limited by the x-side room, y
  free, no edge-clamp slide; pan still applies when the zoom is
  blocked). Removed helpers: `plotAspect()` (`plot-gestures.ts`),
  `rectAspect()` (`result-pan-zoom.ts`). Docs: "Plot zoom/pan/units",
  "Read-only result viewer", "Canvas component (Task 45)", cursor rules,
  "Required test cases", Structure.
- 2026-12-13 - User request (plot/plan follow-up, 5 points — task 57):
  (1) **Unified gesture model** — plot and result schematic:
  left-click + drag **pans**, middle-click + drag **zooms into a
  rectangle**, wheel / two-finger pinch **zooms**, right-click cancels
  a running drag, double-click resets (plot); the plot gains two-finger
  pinch (local copy of the `result-pan-zoom.ts` two-pointer model —
  the `viewport.ts` pure functions do not apply to a data-coordinate
  view); **Space-pan is removed from everywhere** (no key listeners, no
  `space-pan` class, no click suppression). The schematic gains the
  middle-drag rect zoom (overlay `[data-result-selection]`, mapped onto
  the view transform `k`/`tx`/`ty`). (2) **Zoom-out limit** — the
  plot-region wheel zoom-out clamps to the full data range
  (`PlotModel.fullRange`, edge clamp per axis); exceptions: the
  y-axis-strip wheel zooms y **freely** (user exception), the
  x-axis-strip wheel stays clamped to the full time width; the rect
  zoom is safety-clamped; pan stays unbounded. (3) **New rect rule**
  (replaces "expanded — never shrunk") — the rectangle keeps the
  viewport aspect, **no dimension grows beyond the mouse offset**
  (`w = min(|dx|, |dy| × aspect)`, `h = w / aspect`), anchored at the
  **top-left of the press/cursor box** (all four directions); a
  degenerate drag (one dimension 0) zooms nothing. (4) **0 V line** —
  horizontal, dashed (`plotZeroLineDash`, default `"6 4"`; color
  `plotGridColor`), full plot width, background layer
  (`[data-plot-zero-line]`), drawn whenever 0 lies in the visible y
  range (edge case `yMax === 0` included). (5) **Divider without
  rescale** — the divider drag never rescales the plan: the plot is
  `flex: none`, the schematic sits in a clip wrapper
  `.result-schematic-area` (`flex: 1 1 0`, `min-height: 240px`,
  `overflow: hidden`); on the first divider drag with a real layout
  the schematic height freezes (inline `flex: none` + measured px),
  the wrapper clips — dragging down pushes the plan out of the
  viewport, dragging up reveals empty space. Cursor rules: idle arrow,
  net hover `copy`, pan drag `grab`, rect drag `crosshair`
  (`.rect-drag`), divider `row-resize`. Docs: "Plot zoom/pan/units"
  (gesture model, zoom limits, rect rule, 0 V line), "Read-only result
  viewer" (cursor rules, divider no-rescale), "Render configuration"
  (`plotZeroLineDash`), "Required test cases", "Evidence (GUI
  acceptance)" (screenshot `plot-gestures-zeroline-2026-12-13.jpeg`),
  Structure.
- 2026-12-13 - User request (plot, 3 follow-up items): (1) **y-unit
  scaling** — the y unit gets a magnitude prefix like the x unit
  (`pickValueUnit`: V/mV/µV/nV/pV, A/mA/µA/nA/pA over the **visible**
  y range; `PlotModel.yUnitScale`; y tick positions stay raw, only the
  tick numbers are scaled at render time; mixed curves unscaled).
  (2) **Viewport-aspect-locked rect-select** — the selection rectangle
  always carries the plot-rect aspect (the drag rectangle is expanded,
  never shrunk, anchored at the press point; release zooms into the
  locked rectangle); a right-button press during a running drag
  **cancels** it (overlay removed, release zooms nothing). (3)
  **Axis-region wheel zoom** — the cursor over the y-axis strip (left
  margin) scales only y, over the x-axis strip (bottom margin) only x;
  anchor = cursor data point (bottom-left corner = y strip). Plus a
  bugfix found during GUI verification: `niceTicks` snaps a zero tick
  within the step's float noise to exactly `0` (previously it rendered
  as exponential drift noise like `-2.77556e-014 mV`). Web only,
  no Rust, no i18n keys, no JSON/WASM contract, no new dependencies.
  Tests: `plot.spec.ts` (`pickValueUnit`, `yUnitScale` in the model,
  scaled tick texts), `plot-gestures.spec.ts` (aspect lock,
  right-click cancel, axis-region wheel). Docs: "Behavior of
  `<app-root>`" → "Plot in the result tab" → "Plot zoom/pan/units",
  "Required test cases".
- 2026-12-13 - Bugfix + user request (plot): (1) **Clipped curves no
  longer connect across gaps** — when a zoomed view clipped a curve
  (e. g. a sine leaving and re-entering the visible y band), the
  visible pieces were concatenated into a single point list, so
  `renderPlot` drew one polyline that connected them with a straight
  line through the clipped region whenever both sides of a gap were
  visible; `clipPolyline` now returns **chunks** (`PlotCurve.points`
  = array of contiguous visible polylines in display coordinates) and
  `renderPlot` draws one `<polyline>` per chunk (all with
  `data-curve`) — the curve stops at the plot boundary. (2)
  **Middle-button pan** — dragging with the middle mouse button pans
  the plot **without Space** (button 1 → pan mode directly, anywhere
  including over legend entries; `preventDefault` on pointerdown stops
  the browser auto-scroll; right-button presses stay ignored); Space
  pan unchanged. Web only, no Rust, no i18n keys, no JSON/WASM
  contract, no new dependencies. Tests: `plot.spec.ts` (chunk clipping
  on the model + one polyline per chunk on the render),
  `plot-gestures.spec.ts` (middle-button pan without Space, legend
  override, right button ignored). Docs: "Behavior of `<app-root>`" →
  "Plot in the result tab" → "Plot zoom/pan/units", "Required test
  cases".
- 2026-12-13 - User follow-up (4 items on the plot + task bar):
  (1) **Mouse-wheel zoom** — scrolling over the `.tran` plot zooms
  **cursor-centered** on both axes (up = in, down = out, continuous
  factor; pixel/line/page deltas normalized); the listener is
  `passive: false` + `preventDefault` (the page does not scroll) and
  is ignored while a drag runs; zoom is unbounded like panning,
  degenerate spans are refused (double-click resets). (2) **Vertical
  pan fixed** — dragging down moved the plot the wrong way: the
  screen-y inversion was applied a second time; the pan mapping now
  moves the content with the pointer (dragging down raises
  `yMin`/`yMax`; the x branch was already correct). (3) **Units after
  every tick number** — the standalone `[data-plot-units]` labels are
  gone; the render appends the unit to each tick text (`4.8 V`,
  `1.5 ms`; y unit `V`/`A`/none from the curve names, x unit from the
  visible span — changes with zoom); the model tick labels stay plain
  numbers. (4) **Task bar drop-up list** — no horizontal scrollbar
  anymore: `.taskbar-list` gets `overflow-x: hidden`, over-long
  analyzed directives are ellipsized via the shrinkable
  `.taskbar-analysis`. Web only, no Rust, no i18n keys, no JSON/WASM
  contract, no new dependencies. Tests: `plot-gestures.spec.ts`
  (wheel zoom + pan direction), `plot.spec.ts` (unit suffixes on the
  tick texts, no units group). Docs: "Behavior of `<app-root>`" →
  "Plot in the result tab", "Asynchrone Simulations-Aufträge (Task
  52)" → "Task bar", "Required test cases", "Evidence (GUI
  acceptance)".
- 2026-12-13 - Bugfix (found during the plot-zoom GUI verification):
  **near-degenerate y range** — a waveform pair whose values differ only
  by float noise (e. g. constant 5 V with solver noise 1e-15, as
  produced when the transient starts at the operating point) made
  `buildPlotModel` pad only the strictly-equal case; the 1e-15-wide
  range stretched over the whole plot (a flat line looked like a
  full-height sweep) and the 1e-15-step y ticks all rounded to the same
  label (`formatOpNumber` keeps 6 significant digits → "5" four times).
  Fix: the y degeneracy check is now `span <= 1e-9 × max(|min|,|max|,1)`
  → centered ±0.5 range (same as `min == max` before); genuine small
  signals (mV ripple on a V rail) stay unaffected. Test in
  `plot.spec.ts`; docs section "Behavior of `<app-root>`" → "Plot in
  the result tab" updated. GUI: screenshots
  `plot-degenerate-fix-2026-12-13.jpeg` (fixed full-range plot) and
  `plot-rectselect-zoom-2026-12-13.jpeg` (rect-select zoom), see
  "Evidence (GUI acceptance)". No render-config values involved.
- 2026-12-13 - User request (plot zoom/pan/units: "the user should have
  every possibility to zoom into the graph"): (1) **Rect-select zoom** —
  left-click + drag spans a dashed rectangle (`[data-plot-selection]`),
  releasing zooms into it (both axes); arms after a 4 px move (a plain
  click stays a click); drags starting on a legend entry are ignored.
  (2) **Space pan** — holding Space → `grab` cursor (class `space-pan`),
  dragging pans the visible section 1:1; mirrors the schematic Space
  rules (document-level listeners, ignored on interactive elements);
  legend clicks are ignored while Space is held. (3) **Double-click**
  resets to the full range. (4) **Axes follow the visible range** —
  ticks are recomputed over the visible range on every render (labels
  move with the section; higher zoom levels add new ticks in the gaps);
  curve parts outside the visible range are clipped (polyline clipping
  in data coordinates). (5) **Axis units + time rebase** — the time
  stamps are rebased to 0 at the first `times` entry (the 4.995 s…5 s
  graph reads 0.0 ms … 5.0 ms) and scaled to the unit matching the
  visible span (`pickTimeUnit`: `s`/`ms`/`µs`/`ns`/`ps`); the y-axis is
  labeled `V` (all voltage) / `A` (all current) / none (mixed); unit
  labels live in `[data-plot-units]` (x: bottom-right inside the plot,
  above the curves; y: above the y-axis). (6) **New module**
  `plot-gestures.ts` (attach/detach, mirrors `result-pan-zoom.ts`);
  `plot.ts` gains `PlotView`, `pickTimeUnit`, `plotMarginsFor`,
  `plotPixelToData`, visible-range ticks + clipping (still PURE); the
  view state (raw coordinates) is kept per result tab (`null` = full
  range, invalid views fall back). Web only, no Rust, no i18n keys, no
  JSON/WASM contract, no new dependencies. Tests: `plot.spec.ts` (new
  cases), `plot-gestures.spec.ts` (new), `app-root.spec.ts` (wiring).
  Docs: "Plot in the result tab", "Read-only result viewer", "Required
  test cases", "Structure", "Evidence (GUI acceptance)".
- 2026-12-13 - User follow-up (spacing consistency): `.result-panel`
  padding `8px 12px` → `8px` (all sides); the divider drag area is now
  **8 px** tall (was 16 px) — consistent with the 8 px padding; the
  negative vertical margins still cancel the panel row gap, so
  plot → divider → schematic read as one plain 8 px margin. CSS + docs
  only, no logic change. Docs: "Draggable plot/schematic divider",
  "Evidence (GUI acceptance)".
- 2026-12-13 - User follow-up (3 parts): (1) **Main-tab cursor** —
  `<ws-canvas>` mirrors the Task-55 cursor rules: the canvas cursor is
  `default` when idle (permanent `grab` gone), `grab` only during a
  drag — the `panning` class lands on the first ≥ 1 px move (not on
  pointerdown), the second pinch finger adds it immediately; the former
  `grabbing` is gone. Pan arming unchanged (4 px, Task 48). (2)
  **Divider drag fixed** — root cause: `.result-panel` is a flex
  column and the plot svg (flex item, shrinkable) was **compressed by
  flex** to fit the panel (rendered height ≠ `height` attribute), so
  dragging changed nothing visible; the plot is now `flex: none` (the
  attribute is the rendered height), the schematic `flex: 1 1 0`
  (fills the rest, min 240 px), panel scrolls when the minimums do not
  fit. (3) **Divider redesign** — single margin-like drag area: 16 px,
  no visible line (the 2 px `::after` line removed), negative vertical
  margins cancel the panel row gap → plot/divider/schematic read as one
  plain margin. Web only, no Rust, no i18n keys, no JSON/WASM contract.
  Tests: `ws-canvas.spec.ts` (cursor timing), `app-root.spec.ts`
  (divider drag unchanged contract). Docs: "Hover highlight + cursor
  rules", "Draggable plot/schematic divider", "Required test cases" →
  "From Task 55", "Evidence (GUI acceptance)".
- 2026-12-13 - Follow-up on Task 55 (user request: hovering brightened
  only the single wire segment under the cursor, and the white band
  looked too blocky): **whole-net hover highlight** — in `app-root.tsx`
  (`.tran` panel): `pointerover`/`pointerout` on the hit layer
  (`[data-result-hits]`, grouped by `data-net`) fill the new layer
  `[data-result-net-highlight]` (inside the viewport `<g>`, below the
  hit targets, `pointer-events: none`): one overlay per hit target of
  the net — wire segments as **thin** bright lines (stroke `#FFFFFF`,
  `stroke-opacity: 0.5`, `stroke-width: 3`, round caps), FLAG circles
  as faint discs (fill `#FFFFFF`, `fill-opacity: 0.18`) — so hovering
  any part of a net highlights **the whole net**, with a much subtler
  look; the old single-segment CSS `:hover` brightening is removed.
  The layer rebuilds only on net change; moving within the layer keeps
  the highlight, leaving clears it. `.op` panels unchanged (hover
  hints only). Web only, no Rust changes, no i18n keys, no
  JSON/WASM contract. Tests: `app-root.spec.ts` (whole-net highlight,
  keep/clear behavior). Docs: "Read-only result viewer" → "Hover
  highlight + cursor rules", "Plot in the result tab", "Required test
  cases" → "From Task 55", "Evidence (GUI acceptance)".
- 2026-12-13 - Task 55 (result-tab follow-ups, user request: hover
  effect on clickable nets + cursor rules + draggable divider): (1)
  **Hover highlight** — the `.tran` hit targets (class `result-hit`)
  brighten on CSS `:hover` (translucent white overlay stroke/fill on
  the transparent targets); `.op` targets unchanged. (2) **Cursor** —
  `.result-schematic` lost the always-on `grab` (now `default`);
  `copy` over `.tran` hit targets; the `panning` class (→ `grab`)
  lands on the first ≥1 px drag move instead of pointerdown; holding
  **Space** adds `space-pan` (→ `grab` on the whole schematic) and
  the net-toggle click handler ignores clicks (document-level
  keydown/keyup, ignored on interactive elements, removed on detach).
  (3) **Draggable divider** — `[data-result-divider]` (`role="separator"`,
  `row-resize`, pointer capture) between plot and schematic of the
  `.tran` panel; dragging re-renders the plot with the new height
  (`renderPlot` height parameter, clamped ≥ 100 px and to the panel
  height minus the schematic `min-height`). Web only, no Rust changes,
  no i18n keys, no JSON/WASM contract. Tests: `result-pan-zoom.spec.ts`
  (Space pan mode, ≥1 px `panning` timing), `app-root.spec.ts`
  (divider presence/drag/clamping, `result-hit` class, Space click
  suppression). Docs: "Read-only result viewer", "Plot in the result
  tab", "Required test cases" → "From Task 55", "Evidence (GUI
  acceptance)".
- 2026-12-12 - Task 54 (UI-Follow-ups; User-Feedback auf Task 53,
  10 Punkte): (1) **Plan-Grid in Ergebnis-Tabs** — `result-pan-zoom.ts`
  installiert/pflegt dasselbe Grid wie `<ws-canvas>` (50×50-`<pattern>`,
  `#38220E`, `non-scaling-stroke`, erste Kinder des Viewport-`<g>`;
  Bounds via `gridRect(visibleViewBox(…))` bei Transform + Resize;
  eindeutige Pattern-ID pro Panel). (2) **Obere Hälfte inaktiv bei
  offenem Ergebnis-Tab** — `.result-panels` (`flex:1`) blieb sichtbar,
  nur das innere Panel wurde `hidden` → Container jetzt bei
  Plan-Tab `hidden` + `.result-panels[hidden]{display:none}`.
  (3) **Kein Timer in der Taskbar** — Echtzeit-Timer und `t = …`-Text
  entfallen (User: „der text springt"); neu: Balken (`.tran`:
  determiniert `time/tstop` + kleine Prozent-Zahl fester Breite;
  `.op`: unbestimmter Balken ohne Prozent); `formatSimProgress`,
  Wall-Clock-Intervall, `taskWallText`/`taskSimText` raus; neuer
  Prop `pctText`. (4) **Analyse-Text pro Job** —
  `firstAnalysisLine(netlist)` in `netlist.ts`; neue Zeile
  „Auftrag n · .tran 0 10m" (Feld `analysisText`). (5) **Result-Button
  nur in der Drop-up-Liste** — `.taskbar-bar-result` entfällt.
  (6) **Completion-Toast** — rechts unten bei Auftrags-Abschluss
  (`done`): Heading + Auftrag/Zeilzeile, „Zeigen" öffnet/fokussiert
  den Result-Tab, ✕, Auto-Dismiss ~8 s; i18n `toastResultDone`/
  `toastShow`. (7) **Wizard-Footer** — `justify-content:
  space-between`: „Später"/„Zurück" links, Primär-Button rechts.
  (8) **Splash ohne Bibliothek** — weder „Schematic öffnen" noch
  „Bibliothek einrichten" (Button + i18n-Key `splashSetup` entfallen;
  `syncSetupButton` → `syncSplashOpen`). (9) **Splash-Footer** — eine
  Zeile: „Später" links, „Schematic öffnen" rechts (nur mit
  Bibliothek); `.splash-actions` entfällt. (10) **Version + Build im
  Splash** — `web/build-info.cjs` generiert `web/src/build-info.ts`
  (Version aus `package.json`, lokale Build-Zeit `YYYY-MM-DD HH:mm`;
  committet); Zeile `v<version> · Build <…>` unter dem Claim. Docs:
  „Run state in the task bar", „Simulation progress", Job-Queue-,
  Taskbar-, Tab-Modell-, Read-only-Viewer-, Start-Experience-,
  „Required test cases"- und „Structure"-Abschnitt in Sync.
- 2026-12-12 - Task 53 (Ergebnis-Tab-Follow-ups; User-Feedback auf
  Task 52): (1) **Tab-Titel ohne Kasten** — `.tab-label` war ein
  ungestyler `<button>` (UA-Default `buttonface` + outset-Border);
  Button-Reset (transparent, no border, inherit). (2) **Überflüssige
  Scrollbar in Ergebnis-Tabs** — `.result-schematic`/`.result-plot`
  (`width: 100%` + Border bei `content-box`) überliefen horizontal um
  2 px; `box-sizing: border-box`. (3) **Plan in Ergebnis-Tabs
  pan/zoombar** — neues `web/src/components/core/app-root/
  result-pan-zoom.ts` (`attachResultPanZoom`): Drag-Pan mit 4-px-
  Schwelle (Klicks auf Netz-Ziele bleiben), Wheel-Zoom um den Cursor
  (Faktor 1.25, `k` 0.1…50), 2-Finger-Pinch — gleiche Gesten + pure
  Mathik wie `<ws-canvas>` (`ws-canvas/viewport.ts`); Transform auf
  dem Viewport-`<g>`, Labels/Hit-Layer bewegen sich mit. (4) **Plot
  volle Breite** — das Ergebnis-Plot misst die Elementbreite
  (`plotSvg.clientWidth`, Fallback `PLOT_WIDTH` ohne Layout) und
  reicht sie an `renderPlot` weiter; `ResizeObserver` re-rendert bei
  Größenänderung (vorher fest 720 px → Letterbox). (5) **Taskbar in
  der Status-Bar** — `<ws-taskbar>` verliert die fixe Position unten
  rechts (Kasten-Stil entfällt) und dockt **links in die Status-Bar**;
  die Status-Bar wird eine Flex-Zeile (`.status` > Taskbar +
  `.status-data` rechts, `margin-left: auto`); Drop-up-Liste =
  Overlay über der Leiste (Höhe konstant); `.status[hidden] { display:
  none }` (flex überschlägt die UA-`[hidden]`-Regel). Tests:
  `app-root.spec.ts` (Status-Bar-Struktur, Result-Pan/Zoom),
  `result-pan-zoom.spec.ts`. Docs: „Asynchrone Simulations-Aufträge
  (Task 52)", Statuszeile, „Run state in the task bar", Structure.
- 2026-12-12 - Task 52 (asynchrone Simulations-Aufträge: Job-Queue,
  Task-Leiste, Ergebnis-Tabs; User-Request): Simulation läuft als
  asynchrone „Aufträge" — FIFO-Queue (`web/src/sim/job-queue.ts`,
  PURE, injizierter `run`-Adapter auf `simulateOpProgress`, seriell,
  RAM-only) über den bestehenden geteilten Worker; Auftrag =
  `{id, createdAt, status, netlist, snapshot, result?|error?}`
  (`SimJob`/`SimJobStatus` in `types/sim.ts`; `snapshot` = Tiefkopie
  des AST zum Auftragzeitpunkt). Neue `<ws-taskbar>`-Komponente
  (unten rechts: Running-/Fertig-/Fehler-Zustand, Timer,
  Fortschrittsbalken indeterminate→determinate bei ersterem
  `.tran`-Sample — Task-50-Mechanik; Drop-up-Liste aller Aufträge,
  Result-Button pro Auftrag). Tab-Modell in `<app-root>`: ein
  editierbarer Haupt-Tab + N **read-only Ergebnis-Tabs**
  (Snapshot-SVG via `renderSchematic` + Ergebnis-Layer: `.op` =
  DATAFLAG-Labels + Hover-Hints + OP-Report; `.tran` = Plot oben +
  Netz-Klicks/Legend-Klicks unten) — Tab-Leiste unter der Menüleiste,
  Ergebnis-Tabs per ✕ schließen (Liste = Quelle, Tab = Ansicht),
  Result-Button fokussiert vorhandene Tabs. **Simulations-Dialog
  entfällt** (Running-State/Timer/Report/Kopieren; i18n-Keys
  `simTitle`/`simOk`/`simCopyResult`/`simCopied`/`simBusy`/
  `simDuration` entfernt, neue `task*`/`tab*`-Keys); Fehler-Dialog
  (`[data-sim-error-dialog]`, topmost in der Escape-Kette) für
  Run-Fehler (fail-fast-String) und Generator-Fehler (Liste, kein
  Auftrag). Der Haupt-Plan trägt keine Sim-Layer mehr (keine
  DATAFLAG-Labels/Hover-Hints/Plot-Pane auf dem Live-Plan). Tests:
  `job-queue.spec.ts`, `ws-taskbar.spec.ts`, `app-root.spec.ts`
  (Sim-Dialog-Suite ersetzt). Docs: neuer Abschnitt „Asynchrone
  Simulations-Aufträge (Task 52)"; „Result Display on the
  Schematic", „Behavior of `<app-root>`", „Structure", „Required
  test cases" aktualisiert.
- 2026-12-12 - Increased x-axis tick density in plots (user request):
  the x-axis now targets ~12 ticks (instead of 6) to provide denser tick
  marks, especially for short time ranges (< 5ms). The tick step adapts
  to the time range, not the pixel width, matching LTspice's behavior.
  Docs: „Plot pane (Task 48)" updated.
- 2026-12-12 - Deterministic auto-numbering for unlabeled nets (bugfix):
  UI and simulation previously used different first-use orders to assign
  auto-numbers to unlabeled nets, causing the same physical net to get
  different numbers in the UI (`data-net`) vs. the simulation (`v(…)`).
  This led to wrong voltage values when clicking/hovering wires or
  displaying DATAFLAG labels. Fix: `netsFromAst` now assigns auto-numbers
  deterministically in **AST order** (wires, then flags, then bustaps, in
  the order they appear in the AST), making the numbering independent of
  the order in which `nameAt` is called. This preserves the original
  numbering scheme which was closer to LTspice's than geometric sorting.
  Tests: `netlist.spec.ts` (deterministic auto-numbering tests).
  Docs: „Netlist-Generator" → „Net-Namen" updated.
- 2026-12-12 - „Copy result" button in the simulation dialog (user
  request): the footer gets a second button next to „OK"
  (`[data-sim-copy]`, i18n `simCopyResult`/`simCopied`), shown on
  success only (hidden while running / on errors). `.op` copies the
  operating-point report text; `.tran` copies all waveforms as CSV
  (new pure `formatTranCsv` in `web/src/sim/op-report.ts`). Clipboard:
  Web Clipboard API with textarea + `execCommand('copy')` fallback;
  label feedback „Kopiert"/„Copied" for 1.5 s. Tests:
  `op-report.spec.ts`, `app-root.spec.ts`. Docs: „Simulation dialog"
  bullet + „From 2026-12-12" test cases.
- 2026-12-12 - Plot legend entries are clickable (user request): a
  click on a legend entry (color swatch or name) removes that curve —
  the same toggle as a re-click on the net in the schematic. Pure
  `plot.ts` wraps each legend entry in `<g data-legend-entry
  data-curve="v(<net>)">` with a pointer cursor (interaction
  affordance, not a render-config value); `app-root.tsx` adds a
  delegated click listener on the plot SVG that maps the curve name
  back to the net and drops it from the selection, then re-renders.
  Removing the last curve re-shows the click hint; the pane stays
  open. Tests: `plot.spec.ts` (legend entry attributes),
  `app-root.spec.ts` (legend click removes the curve). Browser E2E on
  `tran-ref.asc` (run 0.1 s): net clicks add both curves, legend
  click removes `v(1)` — evidence
  `plot-legend-remove-2026-12-12.jpeg` („Evidence (GUI acceptance)").
  Docs: „Plot pane (Task 48)" + „From Task 48" test cases.
- 2026-12-12 - rgspice dependency updated from `69a8c53` to `1e2588c`
  (`cargo update -p rgspice-sim` + `npm run build`, wasm rebuilt against
  `1e2588c`). Closes the open rgspice follow-ups: R24 wall time (compiled
  expression evaluator + value-driven sparse refactor; full deck native
  60.74 s — below the 68–85 s LTspice band and the 64.3 s C reference,
  trajectory bit-identical to the pre-fix code), R25 (PWRS value semantics
  settled: LTspice-faithful `sgn(x)·|x|^a` replaces the temporary
  C-compat experiment that `69a8c53` still carried — Lumex waveforms shift
  slightly; the remaining `PWR` divergence vs LTspice is a deliberate,
  documented rgspice divergence), R26 (the four env-gated R24 diagnostics
  removed; trajectory fidelity measured — bounded chaotic drift, no code
  change), R27 (point density closed C-faithful, no code change). No
  webspice code change (dependency pin only). Docs: „Known limitation"
  (R20/R24) updated.
- 2026-12-12 - rgspice auf `69a8c53` aktualisiert (R24: PWRS-Derivat-
  Abgleich, C-genau als Produkt `sgn(a)·POW(a,b)` in
  `differentiate.rs`) via `cargo update -p rgspice-sim` +
  `npm run build` (wasm gegen `69a8c53`); `Lumex.asc` (`.tran 0 5
  4995m`, **Default-Optionen**) end-to-end im Browser verifiziert:
  Bibliothek `lumex-library.zip` (8 Symbole cap/polcap/res/ind2/
  voltage/triode/pot/pot_log + 3 Modelle MaxTubes.lib/pot.asc/
  pot_log.asc) importiert, alle 102 Symbole aufgelöst, Lauf
  abgeschlossen („Dauer: 394,9 s"), Plot-Pane mit Kurve `v(B1)`
  (~319,6–320,4 V über t = 4,996–5 s). Vorher: „timestep too small"
  bei Tstop ≥ 0,1. Docs: „Known limitation" (R20/R24) aktualisiert;
  verbleibendes rgspice-Follow-up: Wandlzeit-Lücke (nativ 288,5 s vs.
  C-Referenz 64,3 s). GUI-Evidenz: `r24-lumex-029-wasm-complete.jpeg`,
  `r24-lumex-full-deck-wasm-complete.jpeg`,
  `r24-lumex-full-deck-trace-vB1.jpeg` (siehe „Evidence (GUI
  acceptance)"). Kein webspice-Code-Change (nur Dependency-Pin).
- 2026-12-11 - „Known limitation" (rgspice R20) synchronisiert mit der
      R20-Resolution in rgspice (`fc49474`, bereits in Task 50 gepinnt):
      beide Root Causes fix (sticky `eval_error` → `bec4610`; fehlendes
      `Rser` in `.tran` → `fc49474`); verbleibend: plain trap fährt den
      physikalischen, drive-locked Limit Cycle der Lumex-Endstufe nicht
      ein — Arbeits-Konfigurationen `maxord=1` bzw.
      `method=gear trtol=1` (vollständige Decks, lange Laufzeiten);
      `.options` geht im Netlist-Generator unverändert durch, kann als
      TEXT-Direktive deklariert werden. Kein Code-Change (User-Report
      „Dauer: 18,5 s + timestep too small" mit Default-Optionen =
      dokumentiertes Verhalten).
- 2026-12-11 - Task 50 (simulation progress: determinate bar + simulated time, rgspice R22, user request: long `.tran` runs showed only a wall-clock timer + indeterminate bar): (1) **rgspice dependency** updated to `fc49474` (R22 `simulate_with_progress` + the title-line rule: the first physical deck line is dropped as the title unless it is a dot-statement; error line numbers are physical) via `cargo update -p rgspice-sim`. (2) **Rust/WASM**: new core function `simulate_op_progress(netlist, on_progress)` (`src/lib.rs`, wraps `rgspice_sim::simulate_with_progress`) + WASM export `simulate_op_progress(netlist, on_progress: js_sys::Function)` — the callback receives every `.tran` sample as `(time, tstop, points)` (first at t = 0, then ≥ 1 % of `Tstop` apart, ≤ 101 samples; `.op` never fires); **new dependency `js-sys = "0.3"`** in the wasm32 target block (0.3.107 pins `wasm-bindgen =0.2.130` exactly) because wasm-bindgen cannot marshal a bare `dyn FnMut` (user decision 2026-12-11 — the `&mut dyn FnMut` design failed the wasm32 build); **fail-fast** (user decision 2026-12-11): errors are single `simulation: …` display strings, `simulate_op_collect` stays as export/helper but is unused in the app path (the Task-40 multi-error list is dropped for sim runs; generator errors keep theirs). (3) **Worker protocol** (`web/src/wasm.ts`): intermediate `{ ok: true, id, progress: { time, tstop, points } }` messages keep the run pending, final `{ ok: true, id, json }`, error `{ ok: false, id, error }` (single string); TS wrapper `simulateOpProgress(netlist, onProgress?)` replaces `simulateOpCollect` in the app path (worker + main-thread fallback). (4) **UI** (`app-root.tsx` + CSS): the first progress sample switches the running state from wall-clock to simulated time — `[data-sim-timer]` shows `t = <time> / <tstop> <unit>` (unit scaled from `Tstop`: s/ms/µs/ns, ~3 significant digits, locale decimal separator, language-neutral — **no new i18n keys**), the 100 ms interval stops, and the bar fill turns determinate (`.sim-busy-bar-fill--determinate`: animation off, inline width = `time / tstop` clamped 0…100 %); `.op` runs never receive a sample → wall clock + indeterminate bar remain; the dead i18n key `simRunErrors` (de/en + interface) removed, `showSimErrors` serves `simNetlistErrors` only. (5) **Tests**: Rust — `simulate_op_progress` sample contract / `.op`-never-fires / parse-error-single (title-line decks); web — `wasm.spec.ts` (progress forwarding keeps the run pending, single-string rejection, stale-id ignore, worker-error/fallback as before), `app-root.spec.ts` (determinate bar + `t = …` text + stopped wall clock, ns unit scaling + reset on the next run, fail-fast coverage replacing the Task-40 array-throw test), `netlist.spec.ts` title-prefix expectations. GUI evidence: `sim-progress-tran-2026-12-11.png` (see „Evidence (GUI acceptance)"). Docs: API table, „WASM / Web-Export", „Simulation (Task 33)" (exports, worker protocol, errors), „Result Display on the Plan" → „Simulation progress (Task 50, rgspice R22)", „Required test cases", file tree.
- 2026-12-11 - Title-line fix (forced by the rgspice `fc49474` title rule, part of Task 50): every generated netlist now **starts with the fixed title line `webspice`** (`NETLIST_TITLE` in `web/src/sim/netlist.ts`) — rgspice drops the first physical deck line as the title unless it is a dot-statement, so without it the first component line of every netlist would be lost; the schematic name is not available to the pure generator, hence the fixed title (user: „Mach es doch einfach wie ltspice"); the JSON contract field `title` stays `null` (rgspice sets it only via a `.title` directive). Tests: `netlist.spec.ts` (all success expectations prefixed), `app-root.spec.ts` (three `simState.calls` expectations), Rust test decks that start with a device line carry a title line. Docs: „Netlist-Generator" → title-line bullet.
- 2026-12-11 - Task 48 (Split-Pane-Plot: Kurven nur für angeklickte
      Nets, User-Request): Der Plot ist kein Dialog mehr
      (`<ws-dialog data-plot>`, Task 47) sondern ein **Pane im oberen
      Bereich** der App (`[data-plot-pane]`, zwischen Toolbar und
      Canvas — die Skematik bleibt parallel sichtbar); Header = Titel
      (`plotTitle`) + ✕ oben rechts (`closeAria`); das Pane ist **kein
      Dialog** und nicht Teil der Escape-Kette (Kette seither:
      Simulation → Export → Bibliothek → Settings → Info → Menüs).
      **Nur angeklickte Nets werden geplottet**: Klick auf Draht/FLAG
      (Hit-Layer `data-net`) toggelt `v(<net>)` im Plot (erneuter Klick
      auf dasselbe Netz entfernt die Kurve); das Pane öffnet nach dem
      `.tran`-Lauf **leer** (Hinweis i18n `plotHint`, neuer Key;
      `plotEmpty`/`plotClose` entfallen), ✕ schließt es, ein Netz-Klick
      öffnet es erneut (bei vorhandenem `.tran`-Ergebnis); jeder neue
      Lauf setzt das Pane zurück (geschlossen + Auswahl geleert). `plot.ts`
      bleibt **unverändert** (PURE) — es erhält das gefilterte Result
      (nur die gewählten Wellenformen, gleiche `times`). `ws-canvas`:
      Pan-Start verzögert — der Pointer wird erst nach ≥ 4 px Bewegung
      armed/captured, damit Klicks auf Drähte klickbar bleiben
      (delegierter `click`-Handler auf der Hit-Layer-Gruppe). Tests:
      `app-root.spec.ts` (Pane öffnen/schließen, Klick → Kurve, Toggle,
      Wieder-Öffnen, Escape-Kette ohne Plot), `ws-canvas.spec.ts` (Pan-
      Schwelle). Doku: „Plot pane (Task 48)", „Required test cases" →
      „From Task 48". GUI-Evidenz: `task48-01-split-pane-plot.jpeg`
      (siehe „Evidence (GUI acceptance)")
- 2026-12-11 - rgspice updated to `2d990bc7` (R19 Tstep=0 + R20
      sticky-eval fix + R21 `K` stamping) via `cargo update -p rgspice-sim`
      + `npm run build-wasm` + `npm run build` (wasm 546,925 bytes,
      SHA-256 `2625c3f5…` hash-verified in the browser), then the
      `Lumex.asc` `.tran` deck run end-to-end in the browser with the
      model store loaded (`MaxTubes.lib` + `pot`/`pot_log`, 3 models):
      **R19 verified** (`.tran 0 5 4995m` accepted, run starts — no
      TSTEP error); **the full deck still fails** with `timestep too
      small` (21.8 s wall for Tstep=0, 34.9 s for the `100u` baseline —
      pre-fix ~8 s, so the fix changes the trajectory but does not close
      the deck); the failure point is **unchanged** (`.tran 100u 0.05 0`
      completes in 11.2 s, `.tran 100u 0.1 0` fails — same late-onset
      boundary as the pre-fix T-bisection). R20 therefore stays open
      (rgspice `docs/open-tasks.md` R20 entry updated with the
      verification); R21 remains verified by its unit tests only (the
      full deck never completes, so no end-to-end `v(OUT1)`/`v(OUT2)`
      check). Also: `Lumex.asc` re-repaired — the 2026-12-10 repair had
      been lost (the file is local-only/git-ignored and got re-corrupted;
      HEAD never contained it): 7× U+FFFD in `SYMATTR Value` lines
      replaced with ASCII `u` (robust under the app's UTF-8 decode path,
      verified by the runs above). `jtk3.asc` still carries 22× U+FFFD
      (text/labels only, no values; the desktop reference copy is
      corrupted too — repair needs the user's intact original).
- 2026-12-10 - Simulation runs in a Web Worker (user request: the
     simulation dialog's live timer should keep ticking during a run):
     `web/src/wasm.ts` now executes `simulate_op_collect` in a module
     worker (blob URL, statically importing the runtime glue with the
     explicit binary URL); one shared worker per page, numeric
     request-id routing, error contract (array of `simulation: …`
     strings) unchanged, main-thread fallback when `Worker` is
     unavailable. The main thread stays free → the live timer ticks,
     the UI stays responsive. Tests: `web/src/wasm.spec.ts` (5 tests);
     docs „Simulation (Task 33)" → „Runs in a Web Worker", „Required
     test cases"; GUI evidence: „Evidence (GUI acceptance)" →
     `sim-timer-ticking-2026-12-10-a/b.png`.
- 2026-12-10 - User report (`.tran` run of `Lumex.asc`):
     `simulation: timestep too small during '.tran' — …` — **diagnosis:
     rgspice transient-analysis limitation, not a schematic/netlist/model
     error** (no code change). End-to-end reproduction with the real WASM +
     netlist generator + user models (MaxTubes.lib, pot/pot_log); LTspice
     XVII reference completes the same deck (with and without `K` lines);
     bisection isolates the trigger to the tube output stage + 1600 H
     output-transformer windings; the failure is late-onset (~50–100 ms
     simulated time), not directive-related (all `.tran` parameter variants
     fail) and not mitigated by any `.options` lever. No user-side
     workaround found. Recorded in rgspice `docs/open-tasks.md` (R20);
     docs note added under „Simulation (Task 33)".
- 2026-12-10 - User report (recurring `simulation: invalid value`
     errors, 7× in `Lumex.asc`): **root cause = corrupted `.asc` files
     on disk, not the app**. An external editor re-saved `Lumex.asc` and
     `jtk3.asc` on 2026-12-10 18:21 with lossy UTF-8 decoding: the
     cp1252 µ byte `0xB5` in `SYMATTR Value` lines became U+FFFD
     (`EF BF BD`) — rgspice rejects U+FFFD in values. The app load path
     uses `file.arrayBuffer()` since the initial import (verified in git
     history), so no lossy build ever existed; the U+FFFD came from the
     file bytes. Repair (byte-surgical, no code change): `Lumex.asc`
     7× `EF BF BD` → `0xB5` (only non-ASCII bytes in the file);
     `jtk3.asc` 22× → 19× µ (`0xB5`), 1× ü (`0xFC`, "Würth Elektronik"),
     1× Ü (`0xDC`, "Berechnungen zu AÜ"), 1× ² (`0xB2`, "(nPri / nSek)²")
     — byte composition verified against the intact originals
     (`C:\Users\simon\Desktop\jtk3.asc`, `Lumex_edited.asc`). Verified
     end-to-end with the real WASM + netlist generator: the corrupted
     state reproduces the user's 7 errors exactly (netlist lines
     26/34/35/56/70/85/93, values 1/22/22/1/22/1000/1000); the repaired
     files give 0 invalid-value errors; `jtk3.asc` parses identically to
     the intact original (µ=19, U+FFFD=0, 192 symbols). The 2026-12-07
     entry below („come exclusively from test harnesses") described the
     harness case only — for the user-facing errors the file corruption
     was the cause. User advice: open `.asc` files as Windows-1252/
     Latin-1, never re-save them as UTF-8.
- 2026-12-10 - Stencil build warnings about „reserved public names"
    removed (user request): `ws-button` prop `title` → `buttonTitle`
    (attribute `button-title`), `ws-button` method `focus()` →
    `focusButton()`, `ws-dialog` prop `draggable` → `headerDraggable`
    (attribute `header-draggable`) — same collision-avoidance as the
    existing `dialogTitle` (Stencil reserves public names that collide
    with native prototype members). No consumer used the old names;
    `<app-root>` focuses the splash/wizard CTAs via `focusButton()`
    (`ButtonRef` gained the optional `focusButton`); no behavior or
    visual change. `components.d.ts` regenerated. Docs: „Button
    component (Task 42)", „Dialog component (Task 43)". Tests:
    `ws-button.spec.ts`, `ws-dialog.spec.ts` renamed accordingly.
- 2026-12-10 - Task 47 (`.tran` transient analysis + plot window,
    user request after rgspice S3 implemented `.tran`; rgspice
    `a897a92f` pulled via `cargo update -p rgspice-sim`; Web, Rust/WASM
    and GUI all landed together): (1) **JSON/WASM contract change**:
    `SimulationResult` gains `times: number[]` (time stamp per sample;
    `.op` → `[0.0]`; `.tran` → the transient time points) — Rust
    `simulation_json` serializes it, TS mirror `web/src/types/sim.ts`
    updated. WASM export names stay
    `simulate_op`/`simulate_op_collect` (historical; they wrap
    `rgspice_sim::simulate`/`simulate_collect`, which now also run
    `.tran`). (2) **Netlist generator** (`web/src/sim/netlist.ts`):
    `.tran` passes through (drop-set shrinks to `.ac`/`.dc`/`.noise`/
    `.tf`); `.op` appended only when no `.tran` present; `.op`+`.tran`
    both present → both go into the netlist (rgspice "mutually
    exclusive" error surfaces, no silent filtering); new PURE export
    `hasTranDirective(netlist)` (first token `.tran`, case-insensitive,
    comment-stripped). (3) **Plot module** (new `web/src/sim/plot.ts`,
    PURE + `plot.spec.ts`): SVG waveform plot — x = `times`, shared y
    scale, nice ticks (1/2/5×10ⁿ), `<polyline>` per waveform with
    `plotColors` palette cycling, legend, grid/axes/labels from
    `render-config.json` (new keys `plotColors`, `plotGridColor`,
    `plotAxisColor`, `plotTextColor`, `plotFontSize`); degenerate
    ranges (min==max, empty waveforms, ≤1 time point) → placeholder,
    no NaN/Infinity. (4) **App root**: Simulation menu entry renamed
    („`.op`-Analyse starten" → „Analyse starten", i18n `menuRunAnalysis`,
    toolbar action `runAnalysis`, handler `onRunAnalysis`); the run
    executes what the schematic declares (`.tran` or `.op` fallback,
    user decision: no entry dialog); on `.tran` success the new plot
    dialog `[data-plot]` opens **above** the still-open simulation
    dialog (Task-28/43 conventions, Escape chain Plot → Simulation →
    Export → Bibliothek → Settings → Info → menus); DATAFLAG labels +
    hover hints show the **last** time-point value (`.op` unchanged:
    one sample). Docs: "Simulation (Task 33)", "WASM / Web-Export",
    "Netlist-Generator" (`.op` synthesis + `hasTranDirective`),
    "Behavior of `<app-root>`" (menu item, plot window, Escape chain),
    "Result Display on the Schematic" (sample choice), "Render
    configuration" (plot keys), "Structure", "Required test cases".
    Tests: `netlist.spec.ts` (`.tran` pass-through, `.op`-append rule,
    `hasTranDirective`), `plot.spec.ts` (new), `app-root.spec.ts`
    (menu label, `.tran` flow, Escape chain); Rust tests
    (`simulate_op_tran_returns_time_stamps`, `times == [0.0]` for `.op`);
    GUI evidence `task47-01-tran-plot.jpeg` (see „Evidence (GUI
    acceptance)").
- 2026-12-08 - `rgspice` Git-Dependency refreshed (`cargo update -p
    rgspice-sim`, `ec215e03` → `915aba28`): rgspice changed its
    no-analysis error message to `no analysis specified — only '.op' is
    supported` (was `… — stage S1 supports only '.op'`). Verbatim
    pass-through expectations updated (Rust tests in `src/lib.rs`,
    mock string in `app-root.spec.ts`, doc examples); no contract change.
- 2026-12-08 - Task 46 (`app-root` Application-Root): the monolith
    `<schematic-viewer>` **becomes the application itself**: the component
    moves from `web/src/components/core/schematic-viewer/` to
    `web/src/components/core/app-root/` (tag `schematic-viewer` →
    `app-root`, class `SchematicViewer` → `AppRoot`, files renamed
    accordingly); the trivial wrapper `web/src/app.tsx` (its only content
    was `<schematic-viewer>`) is deleted — `index.html` keeps mounting
    `<app-root>` unchanged. **Decision: rename instead of a thin
    compatibility shell** — after Tasks 42–45 the monolith already is the
    application (composition of `<ws-toolbar>` + `<ws-canvas>` +
    `<ws-dialog>` instances + status bar + engine + state); a second shell
    layer would add indirection without any benefit, and no external
    consumer of the `schematic-viewer` tag exists. All behavior, styles and
    tests are unchanged (rename only); the spec file moves along
    (`app-root.spec.ts`). Engine/status/i18n/splash were already in the
    monolith and move with it (no separate extraction needed). Docs:
    "Structure" final, section „Behavior of `<schematic-viewer>`" renamed
    to „Behavior of `<app-root>`", references updated (changelog entries
    keep the historical name). GUI evidence: screenshots
    `task46-app-root-*.png` (see „Evidence (GUI acceptance)"); the app has
    only the dark theme (Task 26, no light variant, no toggle), so the
    requested light-theme screenshot does not exist — dark only.
    Web only, no Rust changes, no new dependencies, no JSON/WASM contract.
- 2026-12-08 - Task 45 (`ws-canvas`): the drawing area moves out of the
    `<schematic-viewer>` monolith into the new reusable Stencil component
    `ws-canvas` (`web/src/components/core/ws-canvas/`, `shadow: true`).
    The component owns the SVG host (shadow DOM), the pan/zoom viewport
    (free drag, wheel, pinch — behavior unchanged) and the plan grid;
    `render.ts` stays pure, only the host reference moves viewer→canvas.
    Props: `ast: Schematic | null` + `renderConfig?: RenderConfig`
    (`@Watch` → `requestRender()`) + `symbols?: Map<string, AsySymbol>`
    (data channel, **no** `@Watch`: a plain class field would not be
    exposed on the host element at all — Stencil only proxies decorated
    members; without a watcher the assignment triggers no render, so the
    single-render contract stays: the consumer sets `symbols` **before**
    `ast`/`requestRender()`). Public methods (all `@Method() async` —
    Stencil only exposes decorated members on the host element, lazy build
    and spec env alike): `requestRender()`
    (`renderSchematic` + grid + `contentBox` + re-apply of the current
    transform), `zoomIn()`/`zoomOut()` (center, 1.25), `resetView()`
    (1:1 centered), `fitView()`;
    `getViewportElement(): Promise<SVGElement | null>` (the viewer
    appends the sim label/hit layers into it). Events (bubbles, composed):
    `canvas-zoom` (`detail: { k }`, every effective k change) and
    `canvas-pan-end`; `canvas-click` omitted in v1 (no consumer). The
    window-resize listener moves with the component. Styles: `ws-canvas.css`
    (`:host` block/100 % + the `svg`/`svg.panning` rules moved from
    `schematic-viewer.css`, values unchanged); the `.canvas` wrapper
    (dropzone, no-file watermark, sim hint) stays in the viewer.
    `viewport.ts` + `viewport.spec.ts` move to `ws-canvas/` (unchanged);
    the component pan/zoom/pinch/plan-grid tests migrate from the viewer
    spec to the new `ws-canvas.spec.ts` (retargeted to the canvas shadow
    root) + new tests (host rendering via `ast` prop, transform preserved
    on `requestRender`, SVG content survives a prop-change re-render,
    events). Viewer: removed the SVG host markup, the viewport state
    (k/tx/ty/panning/pointers/pinchState/svgEl/viewportEl/gridRectEl/box)
    and the handlers (pointer/wheel/resize, `zoomAt`/`zoomCenter`/
    `resetView`/`fitView`/`endPan`/`pinch*`/`parseViewBox`/
    `clientToViewBox`/`applyTransform`/`applyGridRect`/`installPlanGrid`);
    `loadFile`/`refreshSchematic` delegate to the canvas
    (`symbols` + `ast`/`requestRender`, sim layers via
    `getViewportElement()`), the View-menu handlers call the canvas methods.
    `renderSymbolPreview` stays in the viewer (decision: the library
    preview is a small standalone SVG without viewport/grid — see
    „Canvas component (Task 45)"). `canvas-zoom` is not consumed in v1
    (no zoom display in the status bar — acceptance requires it unchanged).
    GUI evidence: screenshots `task45-canvas-lumex.jpeg` (Lumex.asc, 1:1,
    „Symbole: 102/102") + `task45-canvas-lumex-zoomed.jpeg` (k = 1.5625,
    grid follows the plan) in `web/screenshots/` (see
    „Evidence (GUI acceptance)").
- 2026-12-08 - Task 44 (`ws-toolbar`): the menu bar moves out of the
    `<schematic-viewer>` monolith into the new reusable Stencil component
    `ws-toolbar` (`web/src/components/core/ws-toolbar/`, `shadow: true`).
    Props: `menus: ToolbarMenu[]` (`{ name, label, items }`, items
    `{ action?, label?, separator?, disabled? }`; labels already resolved by
    the viewer — the component has no i18n) and `escapeClose` (default true;
    the viewer's Escape-chain gate, synced by `syncEscapeTargets()` — false
    while a chain dialog is open). Event `menu-action` (bubbles, composed)
    with `detail.action`; the menu closes itself before the dispatch.
    Open/close is internal: title click toggles (one panel at a time),
    click outside closes (`composedPath()` check), Escape closes (gated);
    panel visibility stays imperative (`hidden` attribute, `openName` field),
    so prop-change re-renders (language switch via `applyLanguage()`,
    `syncSimMenu()` after schematic load) re-apply the same state. The
    menu styles (`.menubar`, `.menu`, `.menu-title`, `.menu-panel`,
    `.menu-item`, `.menu-separator` + hover) move from
    `schematic-viewer.css` to `ws-toolbar.css` (values unchanged). The menu
    buttons stay raw `<button>`s (full-width rows/hover/`font-family:
    inherit` — `<ws-button>` v1 does not provide them). Removed from the
    viewer: the menubar markup, `openMenu`/`closeMenus`/`onDocClick`/
    `onDocKeydown`, the document click + keydown listeners (incl.
    `componentWillLoad`), `menubarEl`, `simMenuBtnEl`; the viewer adds
    `buildMenus()`, `onMenuAction` (1:1 mapping to the existing handlers —
    the handlers drop their `closeMenus()` calls) and rebuilds the `menus`
    prop in `applyLanguage()`/`syncSimMenu()`; `syncEscapeTargets()` also
    syncs the toolbar gate. The splash stays viewer/app state. Tests: new
    `ws-toolbar.spec.ts` (open/toggle, outside click, Escape gate,
    `menu-action` payload, separator, disabled item, prop-change re-render);
    the viewer spec keeps the integration parts (action → handler wiring,
    Escape chain, backdrop click, language switch, Simulation disabled
    state) with the menu helpers re-routed through the toolbar's shadow root.
    GUI evidence: screenshot in `web/screenshots/` (see
    „Evidence (GUI acceptance)").
- 2026-12-08 - Task 43 (`ws-dialog`): new reusable Stencil dialog component
    (`web/src/components/core/ws-dialog/`, `shadow: true`; presentation +
    interaction only — the viewer keeps state: which dialog is open, Escape
    chain, close handlers). Props: `open` (reflected host attribute; host
    `display:none` while closed, replaces `overlay.hidden`), `dialogTitle`
    (attribute `dialog-title`; named so, not `title`, to avoid the native
    `HTMLElement.prototype.title` collision),
    `draggable` (default true), `closable` (✕ button), `escapeClose` (viewer
    gate: Escape fires `dialog-close` only while `open && escapeClose`),
    `footer` (footer container + `footer` slot), `closeLabel` (✕ aria-label),
    `labelledby` (splash ARIA pass-through). Event `dialog-close` (✕ +
    consumed Escape). Header (`.dialog-header`), ✕ (`.dialog-close-x`) and
    drag (Task 28) move from `<schematic-viewer>` into the component: one
    offset per instance, window-level pointermove/up/cancel, clamp
    `max(0, (host − card) / 2)`, `@Watch('open')` resets the offset on close
    (all close paths re-center). Shared card/header/✕ styles + per-dialog
    card variants (`data-variant` host attribute) move to `ws-dialog.css`;
    host-level styles (z-index, opaque splash background) stay in
    `schematic-viewer.css`. All 7 viewer overlays migrate
    (settings, export, info, library, simulation, splash, wizard) to
    `<ws-dialog>` hosts (classes/`data-*` kept); the viewer registers the
    Escape-chain keydown listener in `componentWillLoad()` (before the dialog
    hosts exist, so its handler runs first on the same dispatch) and syncs
    `escapeClose` to the topmost chain dialog (`syncEscapeTargets()`);
    `applyLanguage()` sets dialog `dialogTitle`/`closeLabel` imperatively (no
    `data-i18n` on dialog hosts).
    Removed from the viewer: drag code (`dialogOffsets`/`dialogDrag`,
    `onDialogHeaderPointerDown` etc.), `onWizardCloseX`/`onExportCloseX`,
    duplicated header/✕ markup. 18 raw `<button>` remain (menu titles/items,
    skip links). Tests: new `ws-dialog.spec.ts` (open/close, ✕, escape gate,
    drag start/clamp/reset, slots); Task-28 drag/✕ tests move there; viewer
    spec keeps the integration parts (close paths, Escape chain, splash ARIA).
    The viewer's language-switch test now awaits `page.waitForChanges()` after
    the select change: dialog titles live on the `ws-dialog` children and
    update reactively (re-render queued via `requestAnimationFrame`), which
    the plain jsdom `setTimeout` flush does not drain.
    GUI evidence: screenshots in `web/screenshots/` (see "Evidence (GUI
    acceptance)").
- 2026-12-08 - Task 42 (`ws-button`): new reusable Stencil button component
    (`web/src/components/core/ws-button/`, `shadow: true`; variants
    primary/secondary via `btn-primary`/`btn-secondary`, label via `<slot>`,
    props `disabled`/`title`/`type`, `focus()` forwarding to the inner
    button, `:host([hidden])` rule, document-capture click guard while
    disabled). Replaces the 19 standard-look `<button>` elements in
    `<schematic-viewer>` (splash, wizard, settings, library, export,
    simulation, info); the duplicated button rules (base/padding/font-size,
    secondary surface, primary accent, disabled primary) move to
    `ws-button.css` and are removed from `schematic-viewer.css` (the flat
    `… button` base rule is gone — every remaining raw button sets its own
    border). 24 raw `<button>` remain as documented exceptions (menu
    titles/items, skip links, `.dialog-close-x` — reasons in section
    "Button component (Task 42)" and the task log). Viewer spec:
    `buttonIn`/`buttonByLabel` match `button, ws-button`; before/after
    screenshots (splash, menus, dialogs) in `web/screenshots/`.
- 2026-12-08 - Documentation fully translated to English (user request):
    `docs/documentation.md` translated from German to English (all sections,
    required test cases, and changelog); section headings and cross-references
    renamed accordingly (e.g. „Symbol-Rendering (.asy)" → "Symbol Rendering
    (.asy)", „Evidence (GUI-Abnahme)" → "Evidence (GUI acceptance)",
    „Nutzer-Symbolbibliothek" → "User Symbol Library"); German UI labels,
    quoted user requests, error strings, and test-block identifiers kept
    verbatim; comments inside the structure-tree code block translated;
    section references in `AGENTS.md` updated. Content and semantics
    unchanged.
- 2026-12-08 - Code language completely switched to English (Task 41): all
    German comments and `it()`/`describe()` descriptions in `web/`
    as well as German test messages in Rust (`src/parser.rs`,
    `tests/corpus_asy.rs`, `tests/integration.rs`) translated; no
    logic, assert, or naming changes. Exceptions (deliberately German):
    values in `i18n.ts` (UI translations), assert strings that check real
    German UI output, German error messages in `zip.ts`/
    `archive.ts` (checked by the specs), status literals
    (e.g. `keine Symbol-Bibliothek`, `Import läuft…`), test data/fixtures
    and doc section names in quotes. Language convention:
    code (comments, test descriptions, error messages) is English,
    the docs remain German.
- 2026-12-07 - `build-wasm` switched from `--dev` to `--release`
    (user request „deutlich unter eine Sekunde" [clearly under one second]): measurements with rgspice
    R18 (Lumex netlist, native): Release 66 ms vs. Debug 1.10 s — the
    browser run (`--dev` WASM, ~4.5 s) was dominated by the
    unoptimized build (92% of the time in `load_exprs`, see R18 profiling
    in rgspice `docs/open-tasks.md`), not by WASM itself.
    Expected browser value after the switch: clearly under 1 s.
- 2026-12-07 - Operating-point report in the simulation dialog replaces
   the netlist box (user request „Ergebnis statt Netlist" [result instead
   of netlist]; comparison format of the LTspice error log file
   `Lumex_op_ltspice.txt`): on a successful `.op` run the dialog shows
   below the duration line `section.sim-report` +
   `pre[data-sim-report]` — per waveform one line
   `V(<node>): <Wert> voltage` / `I(<name>): <Wert> device_current`
   (rgspice order: `v(…)` first, then `i(…)`; waveform name
   uppercased), numbers up to 6 significant digits with
   trailing zeros cut, exponent form for exponent < −4 or ≥ 6,
   exponent at least 3 digits (`e-005`). New pure module
   `web/src/sim/op-report.ts` (`formatOpNumber`, `formatOpReport`) +
   `op-report.spec.ts`; i18n: `simNetlist` removed, `simOpPoint`
   (de/en „Operating Point") new; `showSimResult` without
   `netlist` parameter; CSS `.sim-netlist` → `.sim-report`.
   Limitation: no `Ix(<subckt>:<pin>)` lines (rgspice does not provide
   subckt pin currents; successor R17 in
   `D:/rust/rgspice/docs/open-tasks.md`, rgspice read-only). Docs:
   „Result Display on the Schematic", „Behavior of
   `<schematic-viewer>`" → „Simulation dialog", „Required test
   cases", „Evidence (GUI acceptance)" (screenshot
   `simdialog-opreport-2026-12-07.jpeg`); tests:
   `op-report.spec.ts` (13), `schematic-viewer.spec.ts`
   (total suite 443 green).
- 2026-12-07 - Netlist in the simulation dialog on success (user request):
    on a **successful** `.op` simulation the dialog shows below the
    duration line the generated netlist in a scrollable box
    (`section.sim-netlist` + `pre[data-sim-netlist]`, generator output
    verbatim) — **not red** (theme text color `#ECE5DA`, monospace,
    `max-height: 30vh` + `overflow: auto`); on errors still only
    the error block. New i18n key `simNetlist` (de/en „Netlist").
    No Rust change. Docs: „Result Display on the Schematic",
    „Behavior of `<schematic-viewer>`" → „Simulation dialog",
    „Required test cases", „Evidence (GUI acceptance)" (screenshot
    `simdialog-netlist-2026-12-07.jpeg`); tests:
    `schematic-viewer.spec.ts` (430 green).
- 2026-12-07 - Simulation dialog with timer + duration + „OK"
    (user request): busy card and simulation result window merged into
    **one** dialog — the `.op` run opens the dialog
    immediately in the Running state (busy text „rechne …" + live timer
    `[data-sim-timer]`, 100 ms interval, format `1,2 s`/`1.2 s` +
    indeterminate bar); at the end the dialog stays **open**
    (success/warning/error) with duration line `[data-sim-duration]`
    (i18n `simDuration`) + footer „OK" (`[data-sim-ok]`, i18n
    `simOk` replaces `simClose`); error/warning content is placed in the
    dialog below the box. Closing **during** the run (✕/Escape) →
    the dialog stays closed (no popping back up). `.sim-window`:
    `max-height: min(75vh, 100%)` (75% viewport height, error lists
    scrollable). Progress card `[data-sim-busy]` removed; the timer
    does not tick during the blocking WASM call (duration via
    `performance.now()` exact). No Rust change. Docs: „Result Display
    on the Schematic", „Behavior of `<schematic-viewer>`",
    „Required test cases", „Evidence (GUI acceptance)"; tests:
    `schematic-viewer.spec.ts` (429 green).
- 2026-12-07 - README/license (user request): new English `README.md`
   created (features, architecture, build, live demo link,
   screenshot `web/screenshots/gh-pages-live.png`); `LICENSE` (MIT,
   Copyright 2026 Simon Bethke) + `THIRD-PARTY-LICENSES.md` (BSD-3
   notice for rgspice/ngspice in the WASM bundle) added; `Cargo.toml`
   extended with `license = "MIT"` and `repository` (silences the
   wasm-pack warning „Optional fields missing"). No code change.
   Docs: "Project Structure".
- 2026-12-07 - Repo cleanup (user request): (1) example schematics in
   the root (`Lumex.asc`, `jtk3.asc`, `Elemetar_Terra_15W_MKII.asc`)
   untracked (`git rm --cached`, kept locally) and excluded via `/*.asc`
   in `.gitignore` — `tests/fixtures/*.asc` (integration
   fixtures) remain tracked; (2) throwaway directory `tmp/`
   (old notes + two one-off scripts from November 2026) removed and
   `tmp/` ignored; (3) root `splash/` with two Flux3 intermediate images
   (~3.6 MB, drafts for `web/splash/splash.png`) deleted entirely.
   No code change. Docs: "Project Structure".
- 2026-12-07 - User request (redirect the rgspice dependency from the local
   path to the GitHub repo): `Cargo.toml` —
   `rgspice-sim = { path = "D:/rust/rgspice/rgspice-sim" }` →
   `rgspice-sim = { git = "https://github.com/simonbethke/rgspice",
   branch = "main", subdirectory = "rgspice-sim" }` (the crate is in the
   subdirectory `rgspice-sim` of the repo; `Cargo.lock` is updated by
   Cargo). No code change. Docs: „WASM / Web-Export"
   (dependencies), „Simulation (Task 33)" (integration).
- 2026-12-07 - Bugfix (consequence of the Lumex run: 2 of 27 DATAFLAG labels
   remained `???`): (1) **DATAFLAG in the middle of a wire**: `netsFromAst`
   only knew exact union-find points (wire endpoints/FLAGs/BUSTAPs) —
   a DATAFLAG point without an endpoint at the same location got an isolated
   root and thus an auto name that did not exist in the simulation result
   (`Lumex.asc`: (1760, −48) and (1696, 624), both in the middle of
   segments `1712..1824` at y=−48 resp. `1648..1760` at y=624;
   `v(15)`/`v(44)` existed with 40.9 V). Fix: new `Nets.
   nameAtPoint(x, y)` — if a wire segment lies under the point
   (`pointOnWire`), its net (endpoint union) is returned,
   otherwise as `nameAt`; `simLabelFor` uses `nameAtPoint`. The union-find
   connectivity remains unchanged (a pin in the middle of a wire remains
   separate without a BUSTAP; generated netlist identical). Docs: „Result
   Display on the Schematic" → `$` resolution, „Required test cases".
   Tests: `netlist.spec.ts` (middle point → segment net; point without
   wire → isolated; netlist with/without DATAFLAG identical) +
   `schematic-viewer.spec.ts` (middle DATAFLAG → label value; old
   error block gone after success).
   (2) **Hygiene of old error blocks**: `showSimResult` emptied the
   window body only on warnings — after a failed run an
   `[data-sim-error]` block remained in the (hidden) window body even
   after a successful run (without warnings). Fix: the body is emptied
   in the success path without warnings. Docs: „Behavior of
   <schematic-viewer>" (simulation result window), „Required test
   cases". Test: `schematic-viewer.spec.ts` (error → success → body
   empty). Result in the browser: **27/27** DATAFLAG labels resolved
   (see „Evidence (GUI acceptance)").
- 2026-12-07 - User report (`.op` in `Lumex.asc`/`jtk3.asc` remains
   `???`; suspicion: µ encoding bug): **µ investigation: no bug** —
   the `invalid value '1?'` errors (U+FFFD) come exclusively from
   test harnesses that load schematics via `fetch().text()` (lossy
   UTF-8 decoding of the Latin-1 byte `0xB5`). With byte load
   (`file.arrayBuffer()`) the entire chain is clean, verified step by
   step: Rust cp1252 fallback (`0xB5` → U+00B5, existing
   unit test), WASM parse (`22µ` in the AST, browser-verified),
   Netlist-Generator (passes values through unchanged, confirmed via
   `encodeInto` capture), rgspice (`suffix_factor`
   accepts U+00B5). No code change. **Lumex `???`** = failed
   simulation (21 errors), two causes: (1) `web/webspice-symbols/
   triode.asy` was the generic version from Task 15 (`Prefix Q`,
   JFET look) → `Misc\triode` synthesized as `V4 34 35 36 12AX7`
   (invalid V source); replaced by the LTspice original
   `sym/Misc/triode.asy` (`Prefix X`, Plate/Grid/Cathode) →
   `XV4 … 12AX7` (ground truth `Lumex.net`; the rgspice side is already
   noted as a webspice task in `open-tasks.md` R8-e).
   (2) Missing models: `MaxTubes.lib` (`.SUBCKT 12AX7`/`E182CC`),
   `pot.asc`, `pot_log.asc` — all present locally (`D:\rust\_res\`,
   `sym\`) and imported via zip into the IDB `models` store (`.lib`
   top-level, paired top-level `.asc` — existing import rules,
   no code change). Result: `.op` converges, 25/27 DATAFLAG labels
   carry values; the 2 remaining `???` (mid-wire points) are
   fixed in the follow-up entry above (see „Evidence (GUI acceptance)").
   `jtk3.asc` requires additional models/symbols (follow-up).
- 2026-12-06 - User report (label alignment, unit, progress):
   (1) **Align + merge DATAFLAG labels**: alignment derived from the
   wire directions at the point — right only → `text-anchor: end`, left
   only → `start`, otherwise `middle` (text stays above the point); the
   label value gets a **` V` suffix** (`5 V`, `2.2 V` for `round($*10)/10`),
   `???` remains without a unit. (2) **Throbber → progress card**:
   `[data-sim-busy]` is now a small popup card with an animated
   indeterminate bar + `simBusy` text instead of a full-canvas overlay
   (real progress only possible with an rgspice callback — rgspice
   read-only, follow-up doc-side). Docs: „Result Display on the
   Schematic" (labels/alignment/progress), „Required test cases",
   „Evidence (GUI acceptance)" (screenshot `dataflag-labels-progress.jpeg`,
   DOM-verified). Tests: `dataflag.spec.ts` (7 `dataFlagTextAnchor`
   cases), `schematic-viewer.spec.ts` (`5 V` label + anchor, progress
   card with bar, hint `5.001 V`).
- 2026-12-06 - User request (result display like LTspice, throbber,
   hover hints): (1) **DATAFLAG result labels on the schematic**: new
   PURE module `web/src/sim/dataflag.ts` — `parseDataFlags(extras)`
   (from `Schematic.extras`, see bugfix 2026-11-12), `evalDataFlag(expr, value)`
   (recursive descent, no `eval`; `+ - * /`, parentheses, unary minus,
   `$` = node voltage, functions `round/floor/ceil/abs/min/max/sqrt`,
   error/÷0 → `null`), `formatDataFlagValue` (integer clean, otherwise
   4 decimal places); the viewer creates `<g data-sim-labels>` inside
   the viewport `<g>` (recreated on every schematic rendering, updated
   on every run): `???` until a value is there, then the evaluated value
   (color key `dataFlagColor` in `render-config.json`/`RenderConfig`).
   `$` resolution via `netsFromAst().nameAt` + waveform `v(<name>)`.
   (2) **Hover hints**: `<g data-sim-hits>` (stroke-transparent lines
   per wire + circles per FLAG, `pointer-events`), tooltip
   `[data-sim-hint]` (HTML in the canvas, clamped to the edge) with
   net name + `v(…) = <Wert> V` (3 decimal places) — only with a
   result; **currents reserved** (rgspice follow-up). (3) **Throbber**:
   `[data-sim-busy]` over the canvas during the `.op` run; double
   `requestAnimationFrame` (fallback `setTimeout(0)`) before the
   blocking WASM call; i18n key `simBusy` (de „rechne …"/en
   „calculating…"). (4) **Result window**: result table
   `[data-sim-table]`/`[data-sim-row]` removed — on success the window
   no longer opens, it only opens on `warnings` (warning section);
   errors unchanged. TS contract: `Schematic.extras?: string[]` in
   `web/src/types/ast.ts` (optional, runtime guard; Rust unchanged,
   no JSON/WASM contract, no new dependencies). Tests: new
   `dataflag.spec.ts` (parsing/evaluation/formatting),
   `schematic-viewer.spec.ts` — success tests rewritten (window stays
   closed, labels on the schematic), new cases throbber/hover/
   warnings dialog. Docs: new „Result Display on the Schematic",
   „Behavior of `<schematic-viewer>`", „Render configuration", „Required
   test cases", „Evidence (GUI acceptance)".
- 2026-12-06 - Bugfix FLAG net merging (same name = same net,
   LTspice behavior): `netsFromAst` in `web/src/sim/netlist.ts` merges
   before naming all flag positions with the same trimmed name; the old
   rule „first FLAG wins" (later flags auto-numbered) remains only for
   different raw names with the same sanitized name (e.g. `A-B` vs. `A_2dB`).
   User trigger: `Lumex.asc` showed
   `simulation: operating point did not converge` —
   seven `0` flags on unconnected wire segments → seven separate
   roots, bias net (V2/V3/R21/R22/C13/C14) galvanically isolated;
   offline netlist replica confirms: the merged variant converges
   (`v(B1)=320 V`). Docs: „Netlist-Generator" → „Net names", „Required
   test cases", „Evidence (GUI acceptance)".
- 2026-12-06 - Task 40 (`simulate_op_collect`: rgspice R10 multiple errors
   through to the UI): new core function `simulate_op_collect(netlist) ->
   Result<String, Vec<Error>>` in `src/lib.rs`
   (`rgspice_sim::simulate_collect`; success JSON via a shared internal
   builder identical to `simulate_op`, errors = `Vec` of
   `Error::Simulation`; `simulate_op` unchanged) + WASM export
   `simulate_op_collect` in `src/wasm.rs` (`Err` → JS-**array** of
   `Display` strings, deviation from the single-string contract,
   explicitly documented). Web: `simulateOpCollect()` in `wasm.ts`; the
   simulation result window now lists **all** rgspice errors
   („Simulations-Fehler (N)" / "Simulation errors (N)",
   `data-i18n="simRunErrors"`, pattern like the Task 39 generator list);
   a single-string throw remains a single block. User trigger: `Lumex.asc`
   showed rgspice errors individually (fail-fast). Docs: „API", „WASM /
   Web-Export" (error contract), „Simulation (Task 33)",
   „Simulation result window", „Required test cases", „Evidence
   (GUI acceptance)".
- 2026-12-05 - Task 38 (webspice part, pass through `K` lines):
   rgspice R11 (`K` mutual inductances) is done — the `isKLine`
   filter in `generateNetlist` is removed, `K` directives
   (`!K1 L1 L2 1` …) go into the netlist unchanged (rgspice parses/
   validates `Kn ind1 ind2 <k>`, k ∈ −1..1, does not stamp →
   `.op` results unchanged, including for `Lumex.asc`; its
   end state remains `include file not found 'MaxTubes.lib'`).
   The filter for non-`.op` analyses remains. Docs: „Netlist-Generator"
   → „`.op` synthesis", „Required test cases", „Evidence (GUI acceptance)".
- 2026-12-05 - Task 37 (prefix-based synthesis in the Netlist-Generator,
   R8(e)): the synthesis path derives the device token from the `.asy`
   `Prefix` instead of `InstName` verbatim — `Prefix X` → `X<InstName>`
   line (subcircuit name = `Value` → `referenced`; if `Value` is
   missing → no name token, no generator error), `Prefix J` →
   `J<InstName>` line (rgspice R8; divergence from LTspice documented:
   the only `Prefix J` symbol is the jumper = wire link, LTspice emits
   no line and wires the pins together — follow-up candidate net
   wiring; user decision 2026-12-05), prefix missing/empty/
   other value → unchanged (`InstName` verbatim). Ground truth
   via `XVIIx64.exe -netlist` probe: the prefix is always placed before
   the verbatim instance name (`V1a`→`XV1a`, `X9`→`XX9`);
   LTspice JFETs carry `Prefix JN`/`JP` (rgspice only knows `J`).
   The triodes in `Lumex.asc` are thus emitted as `XV1a …` lines
   (end of the `V1a` defect); the `.op` still fails downstream
   on `MaxTubes.lib` (include resolution from the model store =
   separate follow-up candidate). Docs: „Netlist-Generator" (synthesis),
   „Required test cases" (since Task 37), „Evidence (GUI acceptance)".
- 2026-12-05 - Task 39 (multiple-error collection in the Netlist-Generator):
   `generateNetlist`/`emitComponentLines` and `extractBlockSubckts`
   collect all errors instead of early return (result types with
   `errors: string[]`, AST order, deduplicated, wording
   unchanged); the simulation result window lists all
   generator errors („Netlist-Fehler (N)" / "Netlist errors (N)");
   rgspice remains single-error until R10.
- 2026-12-05 - User report (`.op` of `Lumex.asc` fails on
   `functional sources (e.g. 'SINE') are not yet implemented (line 1)`
   — `V1` carries `SYMATTR Value SINE(0 50m 1k)`): rgspice now evaluates
   functional sources at t=0 (`SIN`/`SINE`/`PULSE`/`EXP`/
   `PWL`/`SFFM`/`AM`; C-faithful via `vsrcload.c:75-377`: explicit
   `DC <v>` wins, otherwise the function value at t=0; `AC <v>` is
   parsed and ignored in `.op`; parenthesis grouping across
   whitespace tokens). User decision: extend the rgspice parser
   (same patterns as for `.model`/`10PF`, no normalization in the
   webspice generator — it passes `SINE(...)` through verbatim); its
   docs: `netlist-subset.md` „Functional sources (t=0 evaluation)" +
   required test cases 24–25, `spec.md`. No webspice code change —
   only behavior of the dependency rgspice. WASM rebuilt
   (`npm run build-wasm`, byte-verified); `npm run test` green (377).
   End-to-end check (disposable Node harness: WASM parse of
   `Lumex.asc` → `generateNetlist` → `simulate_op`): `V1 IN 0
   SINE(0 50m 1k)` is now parsed and simulated (t=0 → 0 V, like
   LTspice); the entire `.op` of `Lumex.asc` still fails afterwards
   on the triode lines (`V1a 1 2 3 12AX7` from the `triode` symbol,
   prefix `Q`) — the JFET is not part of the rgspice S1 subset
   (`netlist-subset.md` „Out of scope"), separate question raised
   with the user.
- 2026-12-05 - User report (`.op` of `Lumex.asc` fails on
   `invalid value '10PF'` — values in `MaxTubes.lib` carry a
   redundant unit letter after the SI suffix): rgspice parser
   extended (user decision as with the `.model` fix, no
   normalization in the webspice generator): a letter sequence after a
   single-character suffix is ignored as a redundant unit spelling,
   but only if it consists exclusively of ASCII letters
   (`10PF` = 10p, `100nF` = 100n; C-faithful via `inpeval.c:143-193`
   `default: break`, limited to letters, so that `1k*2`, `5k.`,
   `1k5m` remain errors). The mid-number form wins where it
   fits (`1k5` = 1.5e3); `Meg`/`Mil` must still terminate the
   token. No webspice code change — only behavior of the
   dependency rgspice (its docs: `netlist-subset.md`
   „Numeric values" + required test case 23, `spec.md`). WASM rebuilt
   (`npm run build-wasm`); `npm run test` green (377).
- 2026-12-05 - User report (`.op` of `Lumex.asc` fails on
   `unknown model type 'D(IS=1N'` — the IDB library `MaxTubes.lib`
   writes `.model` lines in LTspice style: upper-case type token,
   parameters in parentheses). User decision: extend the rgspice parser
   (no normalization in the webspice generator): on `.model`
   lines, split `(`/`)` into tokens (C-faithful via `INPgetTok`), the
   type token and parameter names are matched case-insensitively
   (deliberate divergence from the C `strcmp`; values keep their case:
   `1M` = 1e6 vs `1m` = 1e-3).
   No webspice code change — only behavior of the dependency rgspice
   (external repo `D:/rust/rgspice`; its docs:
   `netlist-subset.md`, `spec.md`, `open-tasks.md` R7). WASM rebuilt
   (`npm run build-wasm`); `npm run test` green (377).
- 2026-12-05 - User report (`Lumex.asc` `.op` simulation fails:
   `!.tran 0 5 4995m` → rgspice `unsupported statement '.tran'`;
   `!K1`/`!K2` → `unrecognized device 'K1'`): user decisions —
   (1) `generateNetlist` silently discards non-`.op` analysis directives
   (`.tran`/`.ac`/`.dc`/`.noise`/`.tf`, first token
   case-insensitive), (2) likewise `K` lines (first
   token `k` + at least one `[A-Za-z0-9_]` character); rgspice S1
   supports only `.op`, and K is numerically irrelevant for `.op`
   (inductances = DC shorts, `op.rs`). The filter runs in
   `emitDirective()` after the empty check → it also applies to
   embedded model file contents. Full `K` implementation
   (rgspice parser + stamp) noted as Task 37. Docs:
   „Netlist-Generator" → „`.op` synthesis", „Simulation (Task 33)",
   „Required test cases" ("Since bugfix 2026-12-05 (analysis/K filter)").
- 2026-12-05 - User report (simulation of `fuse2.asc` fails on
   `block subcircuit 'fuse2' pin 1 has no net label '+'`): LTspice
   keeps `+`/`-` as net names verbatim (ground-truth probe
   `XVIIx64.exe -netlist`: `R1 + - {Ra}`), rgspice only allows
   `[A-Za-z0-9_.]` as node names (`parser.rs` → `node()`). Until now
   webspice removed illegal characters from FLAG names (`+` → empty →
   discarded), so the ports were missing from `flagNames` and the
   matching failed. User decision: mapping in webspice (no
   rgspice change): new exported pure helper `sanitizeNetName`
   in `netlist.ts` — every illegal character → `_` + hex code point
   (injective, e.g. `+` → `_2b`); `netsFromAst` uses it (the
   empty-string case disappears, `0` needs no special case);
   `block-extract.ts` matches `sanitizeNetName(pinName)`
   case-insensitively against `nets.flagNames` and takes the
   **matched sanitized FLAG name** as the port (previously the raw
   pin name — incidentally fixes a latent case-mismatch bug, since
   rgspice node names are case-sensitive). Tests: `netlist.spec.ts`
   (mapping + old removal test updated),
   `block-extract.spec.ts` (fuse2 pattern, case mismatch). Docs:
   „Netlist-Generator" (net-names bullet), „Hierarchy
   (Block Symbols)" (ports bullet), „Required test cases".
- 2026-12-05 - User report (simulation of the user schematics fails
   **still** on `simulation: unknown subcircuit 'pot_log'`,
   although the LTspiceXVII folder was imported: the distribution
   has **no** `lib\sim\` directory — `pot_log.asc` + `pot_log.asy`
   are in `lib\sym\`; the pure `lib/sim` import rule captures
   nothing): user decision (pairing rule): an `.asc` whose
   basename matches an imported `.asy` symbol becomes a
   simulation model. Refinement based on corpus evidence: pairing
   **only in the same folder** (LTspice's distribution convention:
   hierarchical `.asy` without `SYMATTR Prefix` + schematic `.asc`
   next to it in the symbol folder) — a broader "any folder" rule would
   have captured 1158 `.asc` files in the user folder (mostly
   `examples\jigs\` test schematics whose `.asy` files are in other
   folders); the same-folder rule captures exactly the 6 real
   `lib\sym\` pairs (`fuse`, `fuse2`, `pot`, `pot_log`, `spdt`, `spst`).
   Implementation (Web only, no Rust changes — rgspice already accepts
   `params:` overrides for undeclared subckt parameters,
   test `t6_pot_log_body_expressions`): `symbol-library.ts` builds from
   all `.asy` entries (directory walk and zip) a set of pairing keys
   (folder + lowercased basename without extension);
   `modelSection()` returns for an `.asc` with a pair the new section
   `4`; walk order extended: `lib/cmp` → `lib/sub` → top-level
   → `lib/sim` → pairing (later entry wins); pairing based on
   file existence (not parse-based). Tests:
   `symbol-library.spec.ts` (pairing directory/zip, other folder
   ignored, broken `.asy`, collision). Docs: „Model Files
   (Task 32)" (fifth source + collision order), „Simulation
   (Task 33)", „Hierarchy (Block Symbols)", „Required test cases".
   The user must **re-import** the folder (the IDB `models` store
   is currently empty).
- 2026-12-05 - User report (bug 4: simulation of the user schematics
   fails on `simulation: unknown subcircuit 'pot_log'`, although the
   pot models are present as block-symbol schematics: `pot_log.asc` is
   in the project with `Version 4` + FLAGs `1`/`2`/`3` +
   `!.param Ra=R*((Valmin/100)**2.7179)` etc., but no import path
   captures `.asc` files and the Netlist-Generator emits no `.subckt`
   body for block symbols): user decision: the models **must come from
   the user library** (folder `lib/sim/`, automatic capture on
   import — no built-in synthesis fallback). Fix in two parts
   (Web only, no Rust changes, no JSON/WASM contract, no new
   dependencies): **(1) Import** (`symbol-library.ts`): new
   model section `lib/sim/` with `*.asc` (case-insensitive),
   walk order `lib/cmp` → `lib/sub` → top-level → `lib/sim`
   (later entry wins); top-level `.asc` remains a schematic.
   **(2) Extraction** (new: `web/src/sim/block-extract.ts`,
   `onSimulateOp`): asynchronous pre-pass `extractBlockSubckts(models, symbols)`
   before netlist generation — every `models` entry whose first
   non-empty line is `Version 4` and whose basename (without extension,
   lowercased) is in the symbol map is parsed as a child schematic
   (WASM `parse`, injected); ports = symbol pins in `pinOrder()` order,
   matched against the child schematic's net labels (case-insensitive);
   body = `.subckt <name> <ports…>` + component lines (shared
   net machine `netsFromAst`, factored out of `netlist.ts`) +
   child directives (`!`-stripping, `;`-stripping; `.op` removed,
   `!.param` kept as body formulas) + `.ends`; recursive
   expansion, cycle protection (`recursive block '<name>'`); the
   `models` map entry is replaced (IDB untouched), afterwards
   `generateNetlist` resolves the name from the model store as before
   (`generateNetlist` stays pure/synchronous). Tests:
   `symbol-library.spec.ts` (four locations), new `block-extract.spec.ts`
   (pure core with injected parse). Docs:
   „Model Files (Task 32)", „Simulation (Task 33)" (new bullet
   block-symbol extraction), new „Hierarchy (Block Symbols)",
   „Netlist-Generator" (X-lines bullet), „Required test cases".
   Note: requires rgspice R6 (iterative `.param` resolution,
   formulas per subckt instance; divergence: no SPICE suffixes inside
   `.param` expression values) — implemented separately.
- 2026-12-04 - User report (bug: simulation of the user schematics
   `Elemetar_Terra_15W_MKII.asc`/`Lumex.asc`/`jtk3.asc` fails on
   `simulation: unknown subcircuit 'pot_log'` — the schematics contain
   **no** `.lib` directives (only `!.inc MaxTubes.lib` comments), so the
   imported model library never reaches the netlist;
   user decision via question: the pot subckt models **must come from
   the user library** (no built-in synthesis fallback)):
   Fix (generator, Web only): `generateNetlist()` automatically resolves
   missing X-line subckt names from the IDB `models` store —
   during component line generation the subckt names of the
   X lines are collected (`Prefix X`: first `Value` token, if the value
   is missing, no name; without `Prefix X`: symbol name verbatim),
   after the directives phase, for each missing name the **first**
   model file (map insertion order = import order) that
   defines `.subckt <name>` is searched (keyword case-insensitive,
   name case-sensitive, `*`/`;` comment lines skipped), and its
   entire content is inlined (lines via `emitDirective`:
   nested includes, comment stripping, `expandedFiles` protection
   against double inclusion), repeated until stable; afterwards
   deduplication + `.op` synthesis as before. No match or
   `models` omitted → rgspice error `unknown subcircuit
   '<name>'` downstream (no generator error, backward compatible).
   Import/viewer unchanged (the Task 32 import already collects
   top-level `*.lib`/`*.sub`/`*.mod`/`*.cir` into the `models` store;
   `onSimulateOp` already passes the models through) — the user places
   the library file in the library directory and imports it,
   afterwards `pot`/`pot_log` (and all further missing
   subckt names) resolve automatically. Note: if the library
   uses `{…}` expressions in value positions (e.g. `{Rtot*(1-w)}`),
   rgspice continues to reject them (only simple parameter names —
   separate rgspice issue, not part of this fix). Web only, no
   Rust changes, no JSON/WASM contract, no new dependencies.
   Tests: `netlist.spec.ts` — new block `Subckt-Auflösung aus
   Modellen`. Docs: „Simulation (Task 33)" (new bullet subcircuit
   resolution from the model store), „Netlist-Generator" (new bullet
   subcircuit resolution from models), „Required test cases".
- 2026-12-04 - User report (Bug: simulation with embedded `MaxTubes.lib` contents fails on `simulation: invalid .param line: '.param PRIML=392.5 ; TOTAL PRIMARY L (FROM SPECS).' (line 1563)`): root cause = the line contains an LTspice inline comment starting at `;` (comes from the embedded model-file content; `PRIML` does not occur in any of the schematics); LTspice treats `;` anywhere in a line as the start of a comment ("the semicolon, `;`, can be used to start a comment in the middle of a line", LTspice help „General Structure and Conventions"), but rgspice only knows `*` comment lines and splits `;` in `.param` lines as a pairs separator (T1a, `parser.rs` `param_pairs`) — the bare token `TOTAL` (without `=`) triggers `invalid .param line`. Fix (generator, analogous to the include-inlining bugfix — no rgspice change, no WASM rebuild): new pure helper `stripSpiceComment(line)` in `web/src/sim/netlist.ts` (cuts from the first `;` **outside** a `"` string; quote status via toggle; an unterminated `"` protects the rest), applied in `emitDirective()` to **every** directive line (schematic TEXTs after `!` stripping and recursively every line of the embedded model-file content); if the line becomes empty afterwards (pure comment), it is dropped. Side effect: `;` comments on `.op` lines (rgspice accepts no `.op` arguments) are also cleanly removed. Web only, no Rust changes, no JSON/WASM contract, no new dependencies. Tests: `netlist.spec.ts` — new `Kommentar-Stripping` block (bug case `.param PRIML=… ; …` → clean; pure comment line dropped; `;` comments in the model-file content removed; `;` in quotes unchanged; include with trailing comment is inlined; `.op ; note` → `.op`). Docs: "Netlist-Generator" (new bullet comment stripping), "File inlining" (cross-ref), "Required test cases".
- 2026-12-04 - User report (Bug: simulation with embedded `MaxTubes.lib` fails on `simulation: duplicate subcircuit name 'ECL802T' (line 1160)`, although the schematic ran in older LTspice): root cause = the tube library (Koren-Tubes family) defines `.SUBCKT ECL802T` twice (identical blocks, calling `ECL85T`; verifiable in the public `Koren_Tubes.INC` at lines 729 + 741); the include inlining expands each file only once per run, so the duplicate comes from the library content itself. rgspice rejects duplicate `.subckt` names (`parser.rs`: case-sensitive `HashMap` over verbatim names, error at the second `.subckt` line), old LTspice (XVII) silently tolerated duplicates, new (24.x) throws `There is more than one sub-circuit definition with this name, which is ill-formed` (workaround via `.options allow_ambiguous_models`). The schematic does not instantiate `ECL802T` at all (the tubes are `6N2P-EV`/`6P1P-EV`) — rgspice rejects the duplicate **definition** even for an unused subcircuit. User decision via question: **generator discards duplicates (first definition wins)**. Fix: new pure helper `dedupeSubckts(directives)` in `web/src/sim/netlist.ts`, applied to the final directive list after inlining, before the `.op` synthesis: a `.subckt` block with an already-seen name is dropped entirely (from the `.subckt` line to the associated `.ends` inclusive; nested blocks via depth counter); keyword matching (`.subckt`/`.ends`) case-insensitive like rgspice (`eq_ignore_ascii_case`), subckt name compared **case-sensitively** and left verbatim (exact rgspice semantics, no over-eager removals). Web only, no Rust changes, no JSON/WASM contract, no new dependencies. Tests: `netlist.spec.ts` — duplicate in the embedded content → second block incl. `.ends` dropped, first stays; case variant → both stay; different names → unchanged; duplicate spread over two model files → second block dropped; nested duplicate block → whole outer block dropped; `.op` synthesis unaffected. Docs: "Simulation (Task 33)" (bullet File inlining + cross-reference), "Netlist-Generator" (new bullet Subckt deduplication), "Required test cases" (new bugfix block).
- 2026-12-04 - User report (Bug: simulation always fails with `simulation: include file not found 'MaxTubes.lib' (line 103)`, although `MaxTubes.lib` is in `lib/` and was imported as a model): root cause = the `!.lib` directive goes into the netlist unchanged as a text line, but rgspice in the browser cannot resolve file paths (no filesystem); the IDB `models` store (Task 32) had so far only been used for counters/export, never fed into the simulation. Fix: `generateNetlist()` receives an optional third parameter `models?: ReadonlyMap<string, string>` (IDB `models` store: lowercased basename with extension → content verbatim); include directives (`.include`/`.inc`/`.lib`, case-insensitive first token) are replaced **inline**: lookup by lowercased filename (without extension → fallback `.lib`/`.sub`/`.mod`/`.cir`; surrounding `"`/`'` removed), embedded content is processed recursively line by line (nested includes, cycle protection: each file at most once per run); no match or no `models` → directive stays unchanged (rgspice error `include file not found` downstream as before, no generator error; fully backwards-compatible without the third parameter). Viewer (`schematic-viewer.tsx`): `onSimulateOp` builds the map from `this.libraryModels` and passes it through. Web only, no Rust changes, no JSON/WASM contract, no new dependencies. Tests: `netlist.spec.ts` — new `Include-Einbindung` block (verbatim replacement, `.include`/`.inc`, extension fallback, quotes, recursion + cycle, no match/without `models` → unchanged). Docs: "Simulation (Task 33)" (new bullet File inlining, `.inc`/`.lib` removed from the not-supported list), "Netlist-Generator" (signature + bullet include inlining), "Required test cases".
- 2026-12-04 - User report (Bug: `Lumex.asc` renders triode symbols as placeholder boxes, `jtk3.asc` works): root cause = `Lumex.asc` references symbols path-qualified as `SYMBOL Misc\\triode` (12×, byte-verified: `Misc` + two 0x5C + `triode`; the parser stores `args[0]` verbatim), but the symbol lookup used the full name, while the library (`.asy` import) is indexed by basename (`triode`) → no match → placeholder. `jtk3.asc` uses plain `SYMBOL triode` and was therefore unaffected. Fix: new pure helper `symbolLookupKey(name)` in `render.ts` (last path segment after `\` or `/`, case-insensitive; empty last segment → full trimmed name), applied at all lookup sites: `render.ts` (`renderSchematic` symbol search, `gridPointEls`, `unconnectedPinEls`), `schematic-viewer.tsx` (`resolution()`), `netlist.ts` (symbol lookup; error message `unresolved symbol "<name>"` still names the full name). Display (`symbol.name`) unchanged full name. No JSON/WASM contract, no Rust change (parser stays verbatim), no new dependencies. `Elemetar_Terra_15W_MKII.asc` has the same pattern and benefits as well. Tests: `render.spec.ts` (double/single backslash + `/` variant resolve; pins count toward grid points/unconnected markers; helper unit tests), `netlist.spec.ts` (path-qualified resolves; error names the full name), `schematic-viewer.spec.ts` (resolution status counts path-qualified as resolved). GUI: screenshot `lumex-basename-fix.png` (Lumex schematic, `Symbole: 102/102`, see "Evidence (GUI acceptance)").
- 2026-12-04 - User report (Bug: an extra large rectangle always lies over every schematic — top-left corner roughly in the middle of the schematic, extending far down/right beyond the schematic; user decision via question: **complete removal** of the frame): root cause = the **SHEET sheet frame** from Task 10 (`render.ts`: `<rect>` (0,0, SHEET width × -height) in `wireColor` when `showTitleBlocks` + an existing SHEET) — LTspice draws **no** sheet frame (according to ADI the SHEET bounds only determine the default view/print area; elements may lie at negative coordinates or outside), for schematics with content outside the SHEET (negative coordinates, e.g. `Lumex.asc`) the (0,0) corner of the frame landed in the middle of the schematic and the frame covered it. Removed: SHEET frame block in `render.ts`, `RenderConfig.showTitleBlocks`, `"showTitleBlocks"` from `render-config.json`; `viewBoxFor` unchanged (the "without elements = SHEET size" fallback stays). No JSON/WASM contract, no Rust change. Tests: `render.spec.ts` — the two frame tests replaced by a regression test (existing SHEET + default config → no single `<rect>` in the output, except the 32×14 fallback boxes); all `showTitleBlocks` config lines removed. GUI: screenshot `no-sheet-frame.png` (Lumex schematic, see "Evidence (GUI acceptance)").
- 2026-12-03 - Task 36 (import/export UX, user request: progress display for the library import, pin direction just in time, export window with LTspice-like categories): (1) **Progress**: `importFromDirectory()` optionally accepts `onProgress(done, total)` (after each parsed `.asy`; `total` = found `.asy` files), wizard step 3 shows a progress bar `[data-wizard-progress]` for directory import (`done/total` + percent), for zip import the throbber (unchanged); Settings „Verzeichnis…" now opens the **wizard** at step 2 with the chosen source (instead of direct import, user decision) — `z-index` wizard 40 (above Settings `z-30`); completing from Settings closes only the wizard, Settings stays open, „Später" here does not end the start experience (flag `wizardFromSettings`). (2) **Pin direction** (user decision: no storage, just in time): new PURE `pin-direction.ts` — `pinDirection(symbol, pin)`/`pinDirections(symbol)` → `'up'|'right'|'down'|'left'|null`: first **axis-parallel** `Line` with an endpoint at the pin position (epsilon 1e-6), direction = vector from the other endpoint to the pin (`up` = dy < 0, screen system); diagonals ignored, no line → `null`; no IDB/AST/WASM contract change. (3) **Export window**: „Export…" opens `[data-export]`/`.export-overlay` (Task-28 conventions: `.dialog-header` + ✕ + drag, footer, Escape, theme, backdrop does not close; `z-index:40` above Settings; Escape chain simulation → export → library → Settings → info → menus) — rows per **category** (checkbox checked by default + label + counter `N Symbole · M Modelle`); category = **first three letters** of the lowercased symbol name (digits/special characters skipped, display uppercase, 0 letters → fallback label „Sonstige", user decision); **model mapping** via `properties['SpiceModel']` (lowercase, for paths basename only; match with/without extension; multiple categories → alphabetically first; unassigned → own group „Modelle", user decision); footer „Exportieren" (disabled without selection) + „Schließen"; export = `libraryToArchive` of the selected categories → `webspice-bibliothek-v2.json` (archive format **unchanged**); i18n de/en. New pure modules `pin-direction.ts`/`export.ts` (+ specs); `schematic-viewer.css`: `.wizard-progress` + `.export-overlay`. Web only, no Rust changes, no new dependencies, no JSON/WASM contract, `render.ts` unchanged (pure). Tests: `pin-direction.spec.ts`, `export.spec.ts` (new), `symbol-library.spec.ts` (`onProgress`), `schematic-viewer.spec.ts` (wizard from Settings, export window, Escape chain, selective export); see "Required test cases" → „Ab Task 36". GUI evidence: `task36-01-wizard-progress-bar.png`, `task36-02-settings-opens-wizard.png`, `task36-03-export-categories.png`, `task36-04-export-selected.png` (see "Evidence (GUI acceptance)").
- 2026-12-03 - Task 35 (parameter-only SpiceLines in the netlist generator, user report: `Netlist-Fehler: SpiceLine has fewer node references than pins for instance "C41"` — the schematic (with a `capmeter` instance) simulates in LTspice, webspice produced a generator error; root cause: parameter-only SpiceLines (first token = `key=value` parameter, no name entry; all 132 SpiceLine symbols of the corpus) were decomposed instead of being treated as a parameter list): `web/src/sim/netlist.ts` — the first token of the chosen `SpiceLine` (instance attribute → `.asy` property) classifies the path: `?` → substitution (unchanged), `=` → **parameter-only**, otherwise explicitly name-like (unchanged, fewer-tokens error stays). Parameter-only: **block symbol** (asy `SpiceLine` not empty, first token contains `=`) → **X line** `X<InstName>` (prefix always `X`, even without a `Prefix` attribute) + nodes in `pinOrder()` order + (with `Prefix X`: subcircuit name = `Value` (instance attribute before `.asy` property, trimmed; missing → no name token, SPICE error downstream), tokens verbatim, no `params:`; without `Prefix`: subcircuit name = symbol name + `params:` clause with `Value` first, then tokens); **no block symbol** → **append**: synthesis (`InstName` + nodes + `Value`) + `SpiceLine` tokens appended verbatim (Value not duplicated, e.g. `L4 OUT 0 1m Rser=100`). `InstName` is mandatory in both new paths (same error message as `?`/synthesis; LTspice delivers an empty netlist without InstName). webspice emits no `.subckt` block for block symbols (body compiles in LTspice, not in the `.asy`) → simulation fails downstream (`simulation: …`, S1 limitation), no generator error. Semantics verified per LTspice `-netlist` batch probes against the official library (X prefix even without `Prefix`, `params:` clause, `Value` first, µ = single byte in the netlist). Web only, no Rust changes, no new dependencies, no JSON/WASM contract, `render.ts` unchanged (pure). Tests: `netlist.spec.ts` — new `SpiceLine parameter-only (Task 35)` block (T1–T8 see "Required test cases"). GUI evidence: screenshot in `web/screenshots/` (simulation of a pot schematic → no netlist error, clean `simulation: …` from rgspice, S1 limitation; see "Evidence (GUI acceptance)"). Docs: "Netlist-Generator" (component-line path classification + new „Parameter-only SpiceLines" rule), "Required test cases" (from Task 35).
- 2026-12-03 - Task 34 (SpiceLine synthesis in the netlist generator for symbols without `SpiceLine`, user request: starting a simulation of own `.asc` schematics fails immediately with `Netlist-Fehler: missing SpiceLine for instance "R68" (symbol "res")` — standard symbols like `res`/`cap`/`ind`/`diode`/`npn`/`current`/`voltage` carry no `SpiceLine` SYMATTR, LTspice synthesizes the lines at simulation time; user decision via question: synthesize like LTspice): `web/src/sim/netlist.ts` — if the `SpiceLine` result of the fallback chain (instance attribute → `.asy` property) is missing or empty, the component line is **synthesized**: `InstName` (from `attributes['InstName']`; missing/empty → error `SpiceLine requires an InstName for instance (symbol "<name>")`, same message as the `?` case) + node references in **stable `SpiceOrder` order** (numeric pin `properties['SpiceOrder']`; fallback to the pin array order if a pin has no valid numeric value) + `Value` (first non-empty (trimmed) of instance `Value` attribute, `.asy` `Value` property, verbatim as the last token; empty/missing in both sources → line without value token → SPICE error downstream instead of generator error). Removed: generator error `missing SpiceLine for instance …`; explicit `SpiceLine` lines (token mapping, `?` substitution, fewer-tokens error) unchanged. Web only, no Rust changes, no new dependencies, no JSON/WASM contract, `render.ts` unchanged (pure). Tests: `netlist.spec.ts` — new `SpiceLine-Synthese` block (InstName+nodes+Value, Value attribute precedence over `.asy` Value, `.asy` Value fallback, without Value → parameterless without error, missing `InstName` → error, SpiceOrder sorting + fallback pin array order, empty attribute → synthesis); `schematic-viewer.spec.ts` — generator error fixtures reworked (`res` without `SpiceLine` + instance without `InstName` → `SpiceLine requires an InstName …`, de- and en-assertion) + new synthesis success test (netlist `V1 1 0 5\nR1 1 0 2k\n.op` to `simulateOp`). GUI evidence: `web/screenshots/task34-01-sim-synthesized.png` (see "Evidence (GUI acceptance)").
- 2026-12-03 - Task 33 (`.op` simulation of the loaded circuit via `rgspice` in the browser, user request: „bitte task 33 implementieren"): (1) **Integration**: Cargo **path dependency** `rgspice-sim = { path = "D:/rust/rgspice/rgspice-sim" }` (explicit part of the user request; read-only, no transitive dependencies, WASM-compatible); new core function `simulate_op(netlist: &str) -> Result<String, Error>` in `src/lib.rs` (`rgspice_sim::simulate` + `serde_json::to_string`) + new `Error` variant `Simulation(String)` (Display = `simulation: <message>`); WASM export `simulate_op` in `src/wasm.rs` in the existing `parse`/`parse_asy` pattern (`Err` → `JsValue::from_str(&e.to_string())`). (2) **Netlist generator** (new, web): `web/src/sim/netlist.ts` — pure `generateNetlist(ast, symbols)` → `NetlistResult`; component lines from `SpiceLine` (attribute → `.asy` fallback), `?` ↔ InstName, k-th pin ↔ k-th token after the name entry, union-find connectivity over exact world coordinates (wire ends/FLAGs/BUSTAPs/pins via `toWorld`, now exported from `render.ts`), net names from FLAGs (`0` = reference, sanitizing to `[A-Za-z0-9_.]`, first FLAG wins conflict, unlabeled nets auto-numbered), `.op` synthesis (if missing, it is appended; `!` TEXTs carried over unchanged), unresolvable symbols → clear error, pinless symbols → skipped; stable English error messages (UI frames i18n). (3) **UI**: new top-level menu **Simulation** (en **Simulate**) between View and Help with „`.op`-Analyse starten" / „Run .op analysis" (only active with a loaded schematic); simulation result window per Task-28 conventions (`.dialog-header` + drag + ✕, footer, Escape, theme) with table `v(…)`/`i(…)` (one `.op` sample per row, `toPrecision(6)`), `warnings` section and error block (generator error with i18n frame, rgspice error verbatim `simulation: …`); Escape chain extended around the topmost simulation window; i18n de/en; TS types `SimulationResult`/`Waveform` in `web/src/types/sim.ts` (no `any`), WASM loader + `simulateOp()`. Tests: `src/lib.rs` unit tests (reference values `v(1)=5`, `i(R1)=+5e-3`, `i(V1)=−5e-3`; error pass-through), `netlist.spec.ts`, `schematic-viewer.spec.ts` (menu, `disabled` gating, window, i18n, errors); new docs section "Simulation (Task 33)" + updates „Purpose & Scope", „API", „Errors", „WASM / Web-Export", „Web-Frontend" (structure/behavior), „Limitations". GUI evidence: `task33-01-simulation-menu.png`, `task33-02-sim-results.png`, `task33-03-sim-error.png` (see "Evidence (GUI acceptance)").
- 2026-12-02 - Task 32 (LTspice model files: model import + library export v2, user request 2026-12-02): the user symbol library additionally holds LTspice **model files** (verbatim, no SPICE parsing; locations/extensions see `docs/spec/ltspice_model_spcification.md`): `lib/cmp/` (`*.dio,*.bjt,*.jft,*.mos,*.res,*.cap,*.ind,*.bead`), `lib/sub/` (`*.sub,*.lib,*.mod,*.cir`), top level (**union** of cmp and sub extensions) — directory **and** zip import (zip per entry path). IDB: DB `webspice-symbols` **v2** — new object store `models` (keyPath `name` = basename **with extension**, lowercased; `StoredModel {name, raw, source, importedAt}`), `onupgradeneeded` migrates v1 → v2 (symbols are preserved); `LibraryMeta` + `models` counter (last run); `loadLibrary()` → `{symbols, models, meta}`, `mergeLibrary(symbols, models, meta)`, `clearLibrary()` also empties `models`. Archive v2 (`archive.ts`): `ARCHIVE_VERSION = 2`, `libraryToArchive(symbols, models, exportedAt)` → `{format, version:2, exportedAt, symbols, models}`; `archiveToSymbols` → `archiveToLibrary(json)` → `{symbols, models, skipped}`; import accepts **v1 and v2** (v1 without `models` → empty model set), `version` ≠ 1/2 or 0 valid entries total → `Error`, 0 symbols + ≥ 1 valid model = **valid** import; round-trip (symbols + models). UI (i18n de/en): `pluralModel(lang, n)` (en `1 model`/`n models`, de always `n Modelle`); counter ` · <m> Modelle` (only when m > 0) in status line, Settings status, wizard success line, `archiveSuccess` line, library window status and export status `Bibliothek exportiert (N Symbole · M Modelle)`; export filename `webspice-bibliothek-v2.json`, export button **enabled** with symbols **or** models; note line „Symbole **und Modelle** mit gleichem Namen werden überschrieben". Collision rule: walk `lib/cmp` → `lib/sub` → top level (each alphabetically), later entry wins. Tests: `archive.spec.ts` (v2 round-trip, v1 import, invalid model entries, version 3 → Error, model-only valid), `symbol-library.spec.ts` (model matching directory/zip, collision, migration v1 → v2, `clearLibrary`), `schematic-viewer.spec.ts` (counters, model-only export, en/de plural). Web only, no Rust/WASM changes, no new dependencies, `render.ts`/`ast.ts` unchanged, `archive.ts` stays pure. GUI evidence: screenshots `task32-*.png` (see "Evidence (GUI acceptance)").
- 2026-12-01 - Task 31 (i18n: German + English, user request 2026-12-01: „Kannst du das frontend so umbauen, dass es sowohl deutsche als auch englische sprache unterstützt?"): new file `web/src/i18n.ts` — flat translation table (`translations: Record<Language, Translations>`, `de`/`en`), `resolveLanguage()` (localStorage `webspice.language` takes precedence, otherwise `navigator.language`: `en*` → `en`, else `de`), `setLanguage()`, `localeOf()` (`de-DE`/`en-US`), `pluralSymbol(lang, n)` (en: `1 symbol`/`n symbols`; de: always `n Symbole`), `format()` (`{key}` placeholder). `schematic-viewer.tsx`: language as field initializer (`private language = resolveLanguage()`, before the first render) + imperative `applyLanguage()` (all UI texts: menu, status, splash, wizard, Settings, library & info windows, no-file, aria-labels), no `@State` (a re-render would remove the imperatively rendered SVG); new Settings section „Sprache" (`<select data-language-select>`, persisted); central `renderStatus()` + `lastFile` field so the parse status is rebuilt on language switch (identical to the earlier German output); date format `toLocaleDateString(localeOf(lang))` in Settings status and library list instead of hard-coded `de-DE`; all static JSX strings via `this.tr(...)`/`this.fmt(...)`. Tests: `schematic-viewer.spec.ts` — „Ab Task 31" block (auto-detection en/de, persistence, select toggle, both languages, SVG survives language switch, plural, date format); existing English assertions (menu titles) adapted to German (default). GUI: screenshots `task31-01-german.png`, `task31-02-english.png`, `task31-03-settings-language.png`. Web only, no Rust changes, no new dependencies, no JSON/WASM contract, `render.ts` unchanged (pure).
- 2026-11-30 - Task 30 (background grid covers the entire canvas area, user request 2026-11-30: „bei Hochkant-Bildschirmen wird das Grid nur 4:3 gerendert"): root cause — `applyGridRect()` passed the `viewBox` attribute to `gridRect(vb, t, k)`, which treated it as the visible region; but the SVG renders with `preserveAspectRatio="xMidYMid meet"`, and if the element aspect ratio deviates, the element shows more in the longer dimension (letterbox) — the grid rectangle was therefore always exactly viewBox aspect ratio + 25 % margin each (on portrait displays a centered 4:3 band, bare canvas background above/below). Fix: new pure function `visibleViewBox(vb, ew, eh)` in `viewport.ts` — visible viewBox region from element client size (scale `s = min(ew/vw, eh/vh)`, visible extent `ew/s` resp. `eh/s`, centered; fallback = `vb` unchanged for non-finite/≤ 0 sizes, e.g. jsdom without layout); `applyGridRect()` reads `svgEl.getBoundingClientRect()` and passes `visibleViewBox(…)` to the unchanged `gridRect` — the grid thus covers the entire visible canvas area (incl. letterbox) plus 25 % margin each in every aspect ratio. New `window` `resize` listener (`onWindowResize` → `applyGridRect()`, attached in `componentDidLoad`, detached in `componentWillUnmount`) — grid bounds re-set on window resize/rotation (no re-render needed). Web only, no Rust changes; `render.ts` unchanged (pure), grid stays a component theme value (no RenderConfig value), no `any`, no new dependencies. Tests: `viewport.spec.ts` — `visibleViewBox` block (same aspect ratio → unchanged; portrait 100×90 over vb 100×60 → `{0, −15, 100, 90}`; landscape 150×60 → `{−25, 0, 150, 60}`; 0×0/NaN → fallback, no NaN); `schematic-viewer.spec.ts` — „Ab Task 30" block (stubbed `getBoundingClientRect()`: portrait 300×500, vb 100×100, k=1, t=0 → grid height ≈ 250, y ≈ −75 instead of 150/−25; jsdom 0×0 → 150×150 fallback; `window` resize after stub switch 500×300 → width ≈ 250, height ≈ 150). GUI evidence: `task30-01-grid-portrait.png` (portrait 750×1000, `resistor-bridge.asc`; grid rect BBox ⊇ canvas element BBox, programmatically verified; see "Evidence (GUI acceptance)").
- 2026-11-30 - Task 29 (Settings „Bibliothek" section tidied up, user request 2026-11-30): Settings actions are **exclusively** „Datei importieren…", „Verzeichnis…" (only `canPickDirectory`) and „Export…" (renaming of „Bibliothek exportieren…", handler/disabled logic unchanged) — a new hidden `<input>` with `accept=".zip,.json"` (`data-import-file-input`) replaces the separate `.zip`/`.json` inputs; `onImportFileChange` routes by file extension: `.zip` → `importFromZip`, `.json` → `importFromArchive` (merge, `archiveSuccess` line), other extensions → ignored (no import, no error). „Bibliothek entfernen" stands set apart in its own row `.settings-actions-remove` (flex row, `margin-top`/`padding-top` 12 px, `border-top: 1px solid #332E27`; button selector `.settings-actions button, .settings-actions-remove button`). Removed: „Zip…" (`zipInputEl`/`onZipChange`/`openZipPicker`), „Archiv importieren…" (`archiveInputEl`/`onArchiveChange`/`openArchivePicker`), „Bibliothek ansehen…" (`onSettingsOpenLibrary`) — the library window remains reachable via File → „Bibliothek…"; Escape chain code unchanged, state „library + Settings open" no longer reachable via the UI. Wizard zip input and DropZone paths unchanged. Web only, no Rust changes; `render.ts` unchanged (pure), no `any`, no new dependencies. Tests: `schematic-viewer.spec.ts` — structure test (exactly 3 buttons, remove row, „Bibliothek ansehen…" absent), „Datei importieren…" clicks `input[data-import-file-input]`, new routing tests (`.zip` → zip import incl. Settings close/status/IDB; `.txt` → ignored, Settings stays open), „Export…" label; „Bibliothek ansehen…" test removed, Escape chain test simulates the state via DOM. GUI evidence: `task29-01-settings.png` (see "Evidence (GUI acceptance)").
- 2026-11-30 - Task 28 (draggable dialog windows + ✕, user request 2026-11-30): all dialog windows **except splash** (Settings, library, info, wizard) get a common header row `.dialog-header` (title + ✕ button `.dialog-close-x`, `aria-label="Schließen"`, top right — closes via the same path as the footer „Schließen" button, which stays) and drag over the header: `pointerdown` (primary button, not on ✕) → window-level `pointermove`/`pointerup`/`pointercancel` (no `setPointerCapture`, jsdom-testable) → `transform: translate3d(x, y, 0)` on the card; offset per card imperatively (`Map<Element, {x, y}>`, no `@State`), clamped to the overlay (`max(0, (overlay.clientWidth − card.clientWidth) / 2`, analogous height); during the drag `.is-dragging` (cursor `grabbing`, ✕ `pointer-events:none`); a second drag continues from the current offset. Offset reset on **all** close paths (footer button, ✕, Escape, wizard „Fertig"/„Später") → next opening centered. Splash stays fixed centered (no `.dialog-header`, no ✕, no drag); Escape chain and backdrop behavior unchanged. CSS: `.dialog-header` (flex row, `cursor:grab`, `touch-action:none`, 8 px spacing — title margins neutralized), `.library-window .dialog-header { grid-column: 1 / -1 }` (grid window). Web only, no Rust changes; `render.ts` unchanged (pure), no `any`, no new dependencies. Tests: `schematic-viewer.spec.ts` Task-28 block (header/✕ in all 4 dialogs, ✕ closes every window — wizard ✕ leaves splash open —, drag transform, overlay clamp, ✕/button 1 do not start a drag, `pointercancel` ends, offset continuation, reset on closing, splash without header/✕). GUI evidence: `task28-01-settings-dragged.png`, `task28-02-wizard-dragged.png`, `task28-03-library-dragged.png` (see "Evidence (GUI acceptance)").
- 2026-11-29 - Task 27 (library browser + merge import + library export, user request 2026-11-29): (1) **Merge semantics** (replaces the „complete replacement" of Task 15): all library imports (directory, zip, archive) **upsert by name** — same names are overwritten as a whole (`symbol`/`raw`/`source`/`importedAt`), all others are preserved; `idb.ts` receives `mergeLibrary()` (upsert, no `clear()`, one `readwrite` transaction over both stores); `meta` = statistics of the last import run; `<n> Symbole` in status bar/Settings/wizard = **library size** (union of the stored symbols — for a fresh import into the empty library = `meta.parsed`); „Bibliothek entfernen" remains the only full reset; single-`.asy` session replacement unchanged. Wording: wizard step 1 + Settings „ergänzt die Bibliothek; Symbole mit gleichem Namen werden überschrieben". (2) **Library window** (`[data-library]`/`.library-overlay`): title + status line, search field (case-insensitive substring, live), list (`data-name`/`data-source`/`data-imported`, sorted ascending, „keine Symbole" placeholder), preview of the selected symbol (new pure `renderSymbolPreview()` in `render.ts`: geometry like symbol rendering, **without rotation**, viewBox = BBox ±10 px / 100×100); open via File → „Bibliothek…" and Settings button „Bibliothek ansehen…" (over open Settings, `z-index` above `z-30`); close via Escape + „Schließen", backdrop does not close. (3) **JSON library archive** (new format, round-trip): `archive.ts` (pure) `libraryToArchive(symbols, exportedAt)` / `archiveToSymbols(json)` — contract `{format:"webspice-library", version:1, exportedAt, symbols:[{name,raw,symbol,source,importedAt}]}`; invalid entries skipped + counted, wrong `format`/`version` or 0 valid entries → catchable `Error`. Settings: „Bibliothek exportieren…" (blob + `a[download]`, `webspice-bibliothek-v1.json`, disabled with empty library) + „Archiv importieren…" (hidden `.json` `<input>` → merge); DropZone: new `.json` branch (merge, only the first file). (4) **Tests**: `symbol-library.spec.ts` full-replacement → merge expectations; new `archive.spec.ts` (round-trip, `skipped` entries, format/version errors, empty `symbols`); `render.spec.ts` preview tests; `schematic-viewer.spec.ts` Task-27 block (menu entry, rows/sorting/search/preview/empty, export disabled/enabled, archive import merge, drop `.json`, „Bibliothek ansehen…" over open Settings, Escape chain). (5) **GUI evidence**: `task27-01…04` in „Evidence (GUI acceptance)". Docs: „Structure", „Behavior", „Start Experience" (wizard wording), „User Symbol Library (Web)" (merge, source 4, „Export (JSON library archive)"), „Limitations", „Required test cases" — in sync.
- 2026-11-29 - User request (symbol corpora / WL-SIRW): (1) **WINDOW tolerance**: `parse_asy_bytes` accepts 4-field `WINDOW` lines (without Size field, sole occurrence in the corpus: `sym/…/WL-SIRW.asy`, line 19); missing field = LTspice text size → **default `visible: 2`** (corpus convention 2; KiCad "Font Size Mapping": `.asy` size 0 counts as 2; renderer ignores the field). `MissingField` stays for 3 fields, `UnexpectedToken` for 6+. This makes parsing of the entire `sym/` corpus (4806 `.asy`) error-free; previously the file was a hard parse error and `skipped` in the web import. (2) **New docs sections**: „Symbol Corpora" (both corpora, never-bundle policy, rendering scope fixed to slots 0/3/39, slot table 4806/9509) + pointers in „Build / Run", „User Symbol Library (Web)", „Limitations", „Out-of-Scope". (3) Wrong „group differentiator" statement in the resolution & rendering section replaced (window field = LTspice text size; `Invisible` = sole visibility switch). (4) **Tests**: `.asy` unit tests (4-field → `visible: 2`; 3-field → `MissingField`; 6+ → `UnexpectedToken`; previous „4-field → Err" test flipped), new corpus integration test `tests/corpus_asy.rs` (4806 files, 9509 windows, slot distribution; skip-safe), `render.spec.ts` synthetics: metadata `SYMATTR`s + window slots 0/3/38/39/40/123 → only 0/3/39 as text, no metadata strings. (5) **UTF-16 support**: decoding path in `lib.rs` now additionally recognizes UTF-16LE/BE alongside UTF-8/cp1252 — BOM (`FF FE`/`FE FF`) directly, BOM-free via NUL signature (≥ 75 % of the pairs in the first probe); reason: `sym/` contains 99 BOM-free UTF-16LE files (e.g. `ADC/AD4130-8.asy`), which previously failed with `MissingVersion` and were `skipped` in the web import; this makes parsing of the entire corpus (4806) possible. (6) **GUI evidence**: after `npm run build-wasm` single-`.asy` upload `sym/ADC/AD4695.asy` (Value+SpiceLine visible; SpiceLine2/Description not) + `WL-SIRW.asy` (InstName `D`, SpiceModel not); screenshot `web/screenshots/sym-corpora-ad4695-wlsirw.png`. Docs: „API" (encodings), „Parsing", „Resolution & Rendering", „Overview", „Out-of-Scope", **new** „Symbol Corpora", „Required test cases", „Evidence (GUI acceptance)" — in sync.
- 2026-11-29 - User request (menu text / no-file / wizard look / flat buttons): (1) **Menu panel entries**: `.menu-item` text now **pure white** (`#FFFFFF`) — previously UA button color `black` on the dark panel. (2) **No-file watermark** „keine Datei geladen": considerably **larger** (≈64 px instead of 14 px) and **much more muted** (`opacity: 0.1`, `#ECE5DA`). (3) **Wizard card**: format **3:2** (aspect-ratio; width `min(480px,100%)`, `min-height:320px`), flex column — footer at the card bottom (`margin-top:auto`). (4) **Wizard „Später"** (step 1 **and** 3): no longer a button, **quiet link** like in the splash (`.wizard-skip`: underlined, `#A29888`, no surface); step-3 „Später" loses `data-wizard-cta` (stays clickable while an import is running, but is hidden there anyway). (5) **Wizard „Zurück"** (step 2/3): gets `wizard-quiet` (dark surface `#1E1B17` + border; previously UA-button white surface); wizard footers are **left-grouped** (`justify-content:flex-start`), buttons directly next to each other. (6) **Flat buttons**: splash/wizard/Settings/info buttons get a 1 px „normal" border (instead of UA outset) + `border-radius: 6px` — the link rule lifts `.splash-skip`/`.wizard-skip` again. Docs: „Menu Bar (Task 22)", „Start Experience (Task 25)" (wizard footer + no-file), „Evidence (GUI acceptance)" (new screenshot `wizard-flat-ui.png`) — in sync.
- 2026-11-29 - Schematic grid follows the schematic (user request: grid
   should extend further and wander along with the schematic when
   zooming/panning): CSS `background-image` raster removed from
   `.canvas`; instead `schematic-viewer.tsx` adds an SVG
   `<pattern>` after each `renderSchematic()` (50×50 world units,
   1-px `non-scaling-stroke` line, `#38220E`) + a grid `<rect>` as
   the first children of the viewport `<g>` — same transform as the
   schematic, under all schematic elements, covers the visible world
   region + 25 % margin; new pure function `gridRect` in
   `viewport.ts` + unit tests in `viewport.spec.ts`;
   `render-config.json`/`render.spec.ts` unchanged (no RenderConfig
   value). Docs: „Render configuration", „Background Grid
   (2026-11-29)", „Theme (Task 26)", „Required test cases",
   „Evidence (GUI acceptance)" — in sync.
- 2026-11-29 - Schematic colors considerably lighter (user request) + very
  dark orange background grid on the canvas:
  `render-config.json` `wireColor`/`symbolColor`/`netlabelColor`/
  `pinColor` `#D56802` → `#FFA12E`, `gridPointColor` (junction
  squares) `#FC881C` → `#FFBE5C`; `.canvas` (schematic-viewer.css)
  carries in addition to `background: #12100D` a `background-image`
  grid (1-px lines, vertical + horizontal, 10-px raster) in
  gaaanz dark orange `#38220E` — CSS theme (no RenderConfig
  value), screen raster (does not follow pan/zoom), under the
  SVG schematic. `render.spec.ts` assertions in sync. Docs:
  „Render configuration", „Required test cases", „Theme (Task 26)",
  „Evidence (GUI acceptance)" — in sync.
- 2026-11-29 - Schematic colors: blue `#0000C0` → copper orange `#D56802`
  (user request): `render-config.json` `wireColor`, `symbolColor`,
  `netlabelColor`, `pinColor` → `#D56802`; junction squares
  (`gridPointColor`) slightly lighter → `#FC881C`; `unconnectedPinColor`
  `#C00000` unchanged. `render.spec.ts` in sync (default config,
  wire/netlabel/BUSTAP/symbol assertions, junction filter,
  ad-hoc `symbolColor` → `#333333`). Docs: „Render configuration",
  „Required test cases", „Evidence (GUI acceptance)" — in sync.
- 2026-11-29 - Menu bar titles white (user request „Textfarbe
  File/Edit/View/Help auf weiß"): `.menu-title` in
  `schematic-viewer.css` with `color: #FFFFFF` (previously inherited from the
  `.menubar` text `#ECE5DA`); panel items and remaining texts unchanged.
  Docs: „Theme (Task 26)", „Evidence (GUI acceptance)"
  (`web/screenshots/menu-titles-white.png`) — in sync.
- 2026-11-29 - Task 26 (dark theme + wizard UX): user request
  „Alles komplett dunkel" + three wizard shortcomings. (1) **Theme**
  (see „Theme (Task 26)"): entire frontend dark — app background
  `#141210`, cards `#1E1B17`, text `#ECE5DA`/muted `#A29888`,
  borders `#332E27`, **copper CTAs `#E18D1A`** (text `#1A130B`),
  hover `#2A251E`, canvas `#12100D`, disabled CTA `#3A352C`,
  error reds `#FF8A80` (panel base `#C62828` stays) — replaces the
  green button palette; palette from `web/splash/splash.png`
  (pixel histogram); `render-config.json` `textColor` `#000000` →
  `#ECE5DA`; `web/index.html` body styles dark. (2) **Splash width**
  `min(720px, 100%)` (previously 480 px). (3) **Wizard source display**:
  new display-only field `wizardSourceLabel` (`dir.name`/
  `file.name`) → line „Quelle: …" (`data-wizard-source`) in step 2
  (before: no visible selection) and as the first line of step 3;
  reset in `openWizard`/`closeWizard`. (4) **Progress**:
  `.wizard-throbber` (`data-wizard-throbber`, three pulsing dots,
  `.is-active`) active exactly when `wizardStep === 3 && wizardResult ===
  null`. (5) **Success**: `data-wizard-foot-ok` with „Fertig" button
  (`data-wizard-cta`) — `onWizardDone` = `closeWizard()` **only the
  wizard**, the splash stays open, „Bibliothek einrichten"
  hidden (`libraryMeta !== null`); the Task-25 `setTimeout`
  `endStartExperience(1200 ms)` from the wizard path is **removed**
  (no auto-close); error footer `[Zurück | Später]` unchanged;
  Settings path still closes all overlays on success. Spec:
  Task-25 block (d)/(e) + new Task-26 tests (source display,
  throbber, „Fertig", no auto-close) in `schematic-viewer.spec.ts`;
  `render.spec.ts` `textColor` assertions `#ECE5DA`. GUI: 6
  screenshots `web/screenshots/task26-01…06-*.png` (see „Evidence
  (GUI acceptance)").
- 2026-11-28 - Task 25 (start experience: splash + setup wizard +
  no-file hint): replaces the Task-23 splash — (1) **Trigger**: the
  splash appears **always** at app start (previously only with empty IDB);
  (2) **Presentation**: Photoshop-like card with hero image
  `splash/splash.png` (repo root; in the build to `web/www/splash/`,
  1600×800, `object-fit:cover`, `onerror` fallback hides the
  strip) instead of inline-SVG glyph;
  app name + claim; buttons: „Schematic öffnen" (primary CTA),
  „Bibliothek einrichten" (only in the DOM when `libraryMeta === null`),
  „Später" (ends splash **and** wizard, session-only);
  `[data-splash-error]` line removed from JSX + CSS; (3) **new
  setup wizard** (`[data-wizard]`, `z-index:20`, imperative, no
  `@State`): step 1 welcome `[Später|Weiter]`; step 2
  „Verzeichnis wählen…"/„Zip-Datei wählen…" (own
  `data-wizard-zip` input, separate from the Settings input) + „Import
  starten" (only active with `wizardSource`); step 3 „Import
  läuft…" → success „Erfolgreich: N Symbole aus source" with
  auto-close after ~1.2 s (`endStartExperience()`) or error
  (`String(err)`, red line + `[Zurück|Später]`); (4) **error
  model**: main error panel (`setError`) is set on **every**
  failed import, wizard additionally shows the step-3 line;
  `finalizeImport(p, {fromWizard})`; (5) **new no-file hint**:
  „keine Datei geladen" centered over `.canvas`
  (`pointer-events:none`), visible exactly when the start experience
  is closed and `ast === null`; `.asc` loading hides it,
  `.asy` loading does not; (6) layers: splash `z-10`, wizard `z-20`,
  Settings `z-30`; neither splash nor wizard in the Escape chain;
  a11y `role="dialog"`/`aria-modal`/`aria-labelledby`, focus on
  primary CTA resp. „Weiter". Spec: Task-23 block in
  `schematic-viewer.spec.ts` replaced by the Task-25 block (a)–(i)
  (see „Required test cases"). GUI: 7 screenshots
  `web/screenshots/task25-01…07-*.png` (GUI acceptance 2026-11-29;
  see „Evidence (GUI acceptance)").
- 2026-11-28 - Task 23 (splash screen): the Task-20 start prompt
  (`.prompt-overlay`) is replaced by a full-screen splash screen
  (`.splash-overlay`) — trigger and import semantics
  unchanged (only app start, empty IDB). New presentation:
  tinted white over the entire `.viewer` (incl. menu bar +
  status line) + soft card with app name „webspice", claim and
  inline-SVG logo. Actions: „Bibliothek einrichten" (primary CTA →
  opens the Task-22 Settings window above it, splash stays open),
  „Schematic öffnen" (`.asc` picker = File→Open path), quiet „Später"
  (session-only). Successful import closes **splash and
  Settings**; failed import → red `[data-splash-error]` line in the
  splash footer, both stay open; picker abort stays silent;
  no Escape/backdrop (splash not part of the Escape chain); a11y
  `role="dialog"` + `aria-modal` + `aria-labelledby` + focus on the
  primary CTA; imperative via refs, no `@State`. Code: CSS
  `.prompt-*` → `.splash-*`; TSX `*Prompt*` identifiers →
  `*Splash*` (`splashEl`/`splashErrorEl`/`splashCtaEl`, `onSplash*`);
  spec helper `splashOf`/`splashErrorOf`. **Behavior change (per
  task):** Task-22 spec „Verzeichnis…"/„Zip…" success: previously
  „Settings stays open (success)", now „splash **and** Settings
  closed" (assertion in the Task-22 test flipped accordingly).
  GUI: three new screenshots in `web/screenshots/` (empty IDB,
  see „Evidence (GUI acceptance)").
- 2026-11-28 - Task 22 (follow-up, user request): three visual/
  layout adjustments to the menu bar — (1) **hover highlight** for
  menu titles and entries (CSS `:hover`), (2) **visible
  dropzone hint row removed** (`.hint-row` from JSX + `.hint`/
  `.hint-row` CSS removed; the canvas stays the drop target,
  `onDragOver`/`onDrop` unchanged), (3) **status line to the very
  bottom** — as in desktop applications: in the JSX/shadow DOM
  directly **after** `.canvas` (there `.canvas` = `flex:1` fills
  the space between menu bar and status bar; CSS: `.status` gets
  `border-top` instead of `border-bottom`), previously it lay
  directly below the menu bar. Spec: test "alte Toolbar-Buttons …"
  additionally checks `.hint-row === null` and `.canvas`
  `nextElementSibling` = `.status`. GUI: 4 existing screenshots re-captured.
- 2026-11-28 - Task 22: menu bar + Settings window — user request:
  the toolbar row (`.asc laden`/`.asy laden` + library buttons +
  zoom group) is replaced by a classic menu bar
  `File · Edit · View · Help` (confirmed 2026-11-28); the
  `.asy` loading and import logic is moved into a Settings window
  in the process. Implementation: `schematic-viewer.tsx` — static
  `.menubar` (4 top-level items, toggled imperatively: click opens
  the own menu, click outside or `Escape` closes; not modal,
  no canvas block; no `@State` per the Task-20 convention).
  File menu: „Open…" → hidden `.asc` `<input>` (existing
  `onFileChange`/`loadFile` path), „Open Symbol…" → hidden
  `.asy` `<input>` (existing `loadAsyFile` path), separator,
  „Settings…". Edit = placeholder (empty menu content). View menu:
  „Hinein zoomen"/„Heraus zoomen"/„1:1"/„An Fenster anpassen"
  (replace the zoom buttons). Help menu: „Info" → small
  modal window. Settings window: `.settings-overlay` (modal, `hidden`
  + toggled imperatively) with a section „Bibliothek" — status
  (`Bibliothek: <source> · <n> Symbole` resp. `keine Symbol-Bibliothek`,
  `importedAt` indication), actions „Verzeichnis…" (only when
  `canPickDirectory`), „Zip…" (clicks the existing `.zip` `<input>`),
  „Bibliothek entfernen" — exactly the existing handlers
  `chooseDirectory`/`openZipPicker`/`removeLibrary`; close button +
  `Escape` close, **backdrop click does not close** (Task-20
  decision). Toolbar markup + `.library`/`.zoom` CSS gone,
  dropzone hint row + status line stay. Spec: new
  self-contained `describe` in `schematic-viewer.spec.ts` (a–e:
  menu open/close, `input.click` spies for Open/Open Symbol,
  Settings overlay off/on/Escape/button/backdrop, library actions)
  — existing suites (pan/pinch/prompt/import) green; `npm run test` +
  `npm run build` green. No Rust changes. GUI:
  `web/screenshots/task22-01-menubar.png`, `task22-02-file-menu.png`,
  `task22-03-settings.png`, `task22-04-view-menu.png` → „Evidence
  (GUI acceptance)". Docs: „Structure", „Behavior of
  `<schematic-viewer>`" (menu bar + Settings window, pan/zoom),
  „Start Prompt (Task 20)", „Required test cases" („Ab Task 22"),
  „Evidence", changelog — in sync.
- 2026-11-28 - Task 21: pinch zoom (touch) — user request: „auf touch
  funktioniert pinch-zoom nicht. Das muss behoben werden." Root cause:
  `schematic-viewer` tracked only one pointer state
  (`panning` + `lastClient`), a second finger triggered a second,
  disturbing pan; `touch-action: none` was already in the CSS — so
  the gesture detection was missing, not the CSS block. Implementation: (1) new
  pure function `pinchStep(t, k0, prevMid, mid, k1)` in `viewport.ts`
  — `t' = mid − (k1/k0)·(prevMid − t)` (the content point under the
  old midpoint stays under the new one; `k1` already comes clamped via
  `clampK`, the anchor applies to the actually clamped
  ratio value); (2) component: pointer state map
  `pointerId → {x,y}` replaces `lastClient` (shared by pan and
  pinch path), `setPointerCapture` per finger; 2 fingers = zoom via
  distance ratio around the midpoint + pan, 1 finger = free pan
  (existing Tasks 17/19), 3+ pointers ignored, `pointerup`/
  `pointercancel` ends the pinch, a remaining finger becomes
  the seamless new pan starting point. Spec: `pinchStep` (a–e) in
  `viewport.spec.ts`, controlled touch pointer sequences (a–f) in
  `schematic-viewer.spec.ts` (existing Tasks 17/19/20 suites stay
  green). `npm run test` / `npm run build` green; no Rust changes.
  GUI: `web/screenshots/task21-pinch-zoom.png` → „Evidence (GUI acceptance)"
  (2-finger pinch via dispatched pointer events, transform check).
- 2026-11-28 - Publish/deployment (user request): complete
  main state (Tasks 15–20, incl. gh-pages-ready `web/www/` rebuild via
  `web/build.ps1`, `.nojekyll` via build) pushed to `main` (commit
  `853b52a`) and re-published via `git subtree push --prefix web/www origin gh-pages`
  — force push needed there, since the old gh-pages tip
  (`8fc9b5c`, only „webspice-symbols entfernt" commits, whose only
  extra content was a root `.gitignore` with a `webspice-symbols/` marker)
  was not an ancestor of the new split tip; tree comparison showed
  content equivalence, no content loss. Live acceptance on
  https://simonbethke.github.io/webspice/ (new browser profile/empty
  IDB): Task-20 prompt with „Verzeichnis öffnen"/„Zip bereitstellen"/
  „Später", status `keine Symbol-Bibliothek`, no console errors
  (screenshot `web/screenshots/gh-pages-live-2026-11-28.png`, see
  „Evidence (GUI acceptance)"). Short after the push a
  CDN cache old state ran (404 on old chunk names, mixed
  entry/chunk version), after cache propagation everything correct.
- 2026-11-27 - Task 20: start prompt (web) — user request: at app
  start without a symbol library in IndexedDB show a centered dialog
  window with the options „Verzeichnis öffnen" / „Zip bereitstellen";
  small „Später" link below as skip path (session-only, no
  IDB flag), then normal `.asc` flow. Implementation: static
  `.prompt-overlay` in the `.viewer` (absolute, `[hidden]`,
  `position:relative` on `.viewer`), imperative via refs from
  `componentDidLoad` (no `@State`); trigger = `startLibrary()`
  success branch at `libraryMeta === null`; import success = prompt
  is hidden, failure = prompt stays open + red `data-prompt-
  error` line in the dialog (next to „Später"), AbortError = prompt
  open, without error line. Spec: own
  self-contained `describe` block in `schematic-viewer.spec.ts` (fake
  IDB + `showDirectoryPicker` shim on the MockWindow prototype level — otherwise Stencil's `resetWindow()` would remove it at every `newSpecPage` — `File`/`FileHandle` doubles), 7 `it`s (6
  cases see „Required test cases", successful and defective zip as separate `it`s each). `npm run test` 98/98, `npm run build`
  clean; no Rust changes. GUI: `web/screenshots/task20-prompt-
  start.png` + `task20-prompt-skip.png`. Docs: „Structure", new
  section „Start Prompt (Task 20)", „User Symbol Library (Web)"
  (import semantics), „Required test cases", evidence, changelog.
- 2026-11-27 - Task 19: reworks the space gating (Task 17) — user request:
  panning should work without the space bar. Panning is now **free drag**
  (primary button, mouse/pen/touch, without space). Removed: space
  keydown/keyup handlers (incl. `e.repeat` and text-field guard),
  `spaceHeld` state, `setSpaceHeld`, `isTextFieldTarget`, `onWindowBlur`
  and the `svg.space-held` CSS rule; svg base cursor is now `grab`
  (previously `default`), `grabbing` during drag unchanged. Spec: space
  tests replaced by free-drag tests (button 0 starts pan, buttons
  1/2 do not, touch yes, `pointerup` ended it). `npm run test` /
  `npm run build` clean; no Rust changes. GUI:
  `web/screenshots/task19-pan-freidrag.png` (cursor `grab` without space,
  drag confirmed in the browser) → "Evidence (GUI acceptance)". Docs:
  "Structure", "Behavior of <schematic-viewer>" (pan/zoom), "Required test
  cases", "Evidence", changelog.
- 2026-11-27 - Task 18 redo: `.asy` ARC rendering switches to the
  LTspice BBox ellipse model (replaces the circumscribed-circle model of
  the original Task 18): `(x1,y1)/(x2,y2)` = ellipse bounding box
  (center = box center, `rx = |x2−x1|/2`, `ry = |y2−y1|/2`),
  `(x3,y3)/(x4,y4)` = start/end angle vectors (only direction counts),
  arc points on the ellipse `(cx+rx·cosθ, cy+ry·sinθ)`; `sweep = 0`
  (CCW on the screen), `large` = drawn CCW angle range > 180° —
  both computed from the data (`arcEllipse`/`arcFlags`); degenerate
  box (zero width/height) → chord as a straight line; `graphicBBox` uses the
  literal BBox rectangle. All 7 `ARC` primitives from `sym/LED.asy`
  (4× minor) and `sym/ind.asy` (3× major) pixel-exact against the
  LTspice reference images `ref-led2.png`/`ref-ind.png` (navy-pixel mask).
  Regression: `render.spec.ts` (7 fixed paths, radial
  scaling P3/P4 → identical `d`, degenerate chord, content box =
  BBox rectangle). `npm run test`/`npm run build` clean. GUI: 2 new
  screenshots → „Evidence (GUI acceptance)". Docs: „Resolution & Rendering
  (Web)" (ARC section), „AST → SVG mapping" (ARC line), „Required
  test cases", „Evidence", changelog.
- 2026-11-27 - Task 18: `.asy` ARC rendering fidelity (web) — `ARC` primitives
  were output as an arc with the wrong start point/radius + hardcoded
  flags (light arrows/coil bulges crooked and straight-wrong).
  Fix in `web/src/render/render.ts`: circumscribed circle through points 1, 3, 4
  (`arcCircle`, degenerate → `M x3 y3 L x4 y4`), drawn side =
  chord side from point 2 (chord-side cross product, `arcFlags`),
  output arc `M x3 y3 A r r 0 <large> <sweep> x4 y4`; `graphicBBox` uses
  the fitted full circle (no clipping). All 9 corpus arcs (LED×4,
  ind×3, AmericanPolcap, FerriteBead) exact, `large`=0 for each.
  Regression: `render.spec.ts` (LED/coil with real `.asy` arcs, ind1
  exact `M 4 68 A 20 20 0 0 0 4 44`, degenerate collinear, major arc,
  content box = full circle). `npm run test` 97/97 (incl. 5 new
  arc fidelity tests); `npm run build` OK. GUI acceptance: `jtk3.asc` + local library in the
  browser compared against the LTspice reference pair (diode `LED1`, coil `L1`/`LED2`);
  screenshots → "Evidence (GUI acceptance)". Docs:
  "Symbol Rendering" (ARC section), "AST → SVG mapping" (ARC line),
  "Required test cases", "Evidence (GUI acceptance)", changelog.
- 2026-11-27 - Task 17: pan 1:1 with the mouse, gated on space (mouse/pen;
  touch without space), cursor feedback `default`/`grab`/`grabbing`; wheel
  zoom anchor exactly under the cursor stable. Root cause: the viewport
  transform sat on the SVG root → root CTM contained k → client→Δ was multiplied with
  k (pan "only in the schematic", speed-distorted) + wheel
  anchor drift. Fix: `renderSchematic` (web/src/render/render.ts) hung all
  layers under exactly one `<g class="viewport">`; root CTM is now pure
  viewBox scaling S → Δvx = Δclient/S. Pure viewport module
  `web/src/components/core/schematic-viewer/viewport.ts` (panDelta,
  zoomTarget with invariant `(r−t)/k`, clampK 0.1 … 50, centerContent,
  fitZoom) + `schematic-viewer.tsx` (space gating incl. text-field guard and
  `e.repeat`, keyup/blur pan abort, wheel with `preventDefault` at the cursor,
  buttons `1:1`/`Fit`/`+`/`−`). Browser acceptance: 1:1 at k=0.8/1/1.5625
  (also start in the white margin), wheel anchor drift ≤ 8.5·10⁻¹⁴ (two cursors,
  pure/down), clamp 50/0.1; `npm run test` 92/92; screenshot →
  "Evidence (GUI acceptance)". Docs: "Structure", "Behavior of <schematic-viewer>"
  (pan/zoom), "Required test cases", evidence, changelog.
- 2026-11-27 - Task 16: `.asy` integration tests hermetic via
  inline synthetic data (AGENTS.md §Testing) — the 9 fixture files in
  `tests/asy-fixtures/` are replaced by inline `.asy` strings in
  `tests/integration.rs` (`parse_asy_bytes`); directory removed from the
  working tree (`.gitignore` entry stays as protection).
  Code: `tests/integration.rs`; docs „Project Structure" + „Required test
  cases"; AGENTS.md (Testing).
- 2026-11-27 - Task-15 completion: status line carries the library label also
  on `.asc` loading and at app start (`Bibliothek: <source> · <n>
  Symbole` resp. `keine Symbol-Bibliothek` with empty DB); local
  import source `web/webspice-symbols/` supplemented with generic versions of the symbols
  missing in `sym/` (`fuse`, `L7809`, `triode`, `EuropeanPolcap`,
  `EuropeanResistor` — version-4 format, parser-compatible). Code:
  `web/src/components/core/schematic-viewer/schematic-viewer.tsx`; docs
  „Behavior" + „User Symbol Library (Web)".
- 2026-11-26 - User symbol library (Task 15): library via
  directory/zip import in IndexedDB (`webspice-symbols` v1; import = full replacement;
  store + deflate-raw via `DecompressionStream`); static short library and
  the `web/www/` copy removed; priority: single `.asy` > library > placeholder
- 2026-11-14 — GitHub Pages deployment (Task 12): **relative-path audit**
  (`web/index.html`: `src="/build/…"` → `src="./build/ascviewer.esm.js"`;
  bundle/WASM/symbol fetch were already relative); **rebuild scripts**
  `web/build.ps1` / `web/build.sh` (idempotent, one call:
  `npm run build` + generates `www/.nojekyll`); **guard test**
  `web/src/deploy.spec.ts` (no absolute resource references in
  `index.html`); `web/.gitignore` no longer
  ignores `www/` (build output is committed) + `www/` comment, root `.gitignore`
  (`target/`); local subpath check: `jtk3.asc` renders, all 27
  resources 200, no console errors (see „Evidence").
  Publish (user): `git subtree push --prefix web/www origin gh-pages` +
  Pages settings, see section „Deployment"; **live acceptance:** page live under
  https://simonbethke.github.io/webspice/ — `jtk3.asc` rendered
  (symbols 188/192), all 26 requests with 200, no console errors
  (see „Evidence": `gh-pages-live.png`).
- 2026-11-13 — LTspice look alignment 2 (jtk3.asc, `image.png` reference;
  Task 14): (1) **window justification edge model**: plain `Left` →
  `end` (right text edge at the anchor, text grows to the left), plain `Right`
  → `start` (left text edge at the anchor); `VLeft`/`VRight`/`Center`/
  `VCenter` unchanged; `Top`/`VTop` and `Bottom`/`VBottom` → `middle`
  + baselines flipped (`Top` → `text-after-edge` = text above anchor,
  `Bottom` → `text-before-edge` = text below anchor); this makes C30/D1
  right-aligned like LTspice, D2/R24 correctly positioned; 90°/270°
  components render labels horizontally (only position/justification/size/
  color, no text direction). (2) **Colors**: `textColor` `#000080` →
  `#000000` (InstName/Value/`.asc` TEXT/`.asy` TEXT); netlabels/BUS/
  pins/wires/symbols stay `#0000C0` family. (3) **Font size**:
  `fontSize` `28` → `10` (default; `.asc` `TEXT` rule `fontSize·size/3`
  scales with: 37.3→13.3, 18.7→6.7, 93.3→33.3). (4) **Grid point
  size**: new config-controlled `gridPointSize` (default `6`, previously
  hardcoded `3`). (5) **Viewer**: `schematic-viewer.css` `user-select:
  none` (no text selection during pan/zoom). Code:
  `web/src/render/render-config.json`, `web/src/render/render.ts`
  (`RenderConfig` interface + `gridPointSize`, `windowAnchor`,
  `windowBaseline`, `gridPointEls`), `web/src/render/render.spec.ts`
  (assertions + new Task-14 tests),
  `web/src/components/core/schematic-viewer/schematic-viewer.css`;
  `web/screenshots/ltspice-fidelity2.png` new; Rust unchanged.
- 2026-11-13 — Docs cleanup: specifications moved to `docs/spec/`, section
  „Project Structure" new, „Required test cases" to the end (before changelog),
  state at Task 11, typos/indentation; `AGENTS.md` new
  (webspice-specific, template remnants removed). Code unchanged.
- 2026-11-13 — LTspice alignment (jtk3.asc, 3 deviations):
  (1) **window justification edge model**: the token names the
  text edge at the anchor point — `Top`/`VTop` → `middle` +
  `text-before-edge` (text below anchor), `Bottom`/`VBottom` →
  `middle` + `text-after-edge` (text above anchor), `Left`/`VLeft` →
  `start`+`central`, `Center`/`VCenter` → `middle`+`central`,
  `Right`/`VRight` → `end`+`central`; this makes
  `Top`/`Bottom` labels now horizontally centered (previously
  `start`); `Invisible` → slot label is not rendered (no
  fallback), real case jtk3 V3b (`WINDOW 3 31 47 Invisible 2`).
  (2) **Pins**: pin dots (`<circle r=2>` in `pinColor`) removed,
  `pinColor` now only for `BUSTAP`; pins feed into the junction and
  unconnected rule.
  (3) **Junction matrix**: grid points only with > 2 connection ends
  at the exact point (wire ends + resolved pin world ends);
  2-wire corner and pin+wire (2 ends) → no point (behavior
  changes compared to „≥ 2 ends" + non-collinearity);
  flag/BUSTAP/text are not counted.
  (4) **Standard library**: `web/webspice-symbols/res.asy` →
  `sym/res.asy` (European rectangle, byte-identical to
  `EuropeanResistor.asy`; local-frame BBox identical),
  `current.asy` added from `sym/`; `sym/` has no `gnd.asy` →
  FLAG `0` stays code-drawn.
  Code: `web/src/render/render.ts`, `web/src/render/render.spec.ts`,
  `web/webspice-symbols/res.asy`,
  `web/webspice-symbols/current.asy`; Rust unchanged.
- 2026-11-13 — Task 11: LTspice reference corrections in the web renderer.
  (1) **Labels via WINDOW slots**: `InstName` (slot 0) / `Value` (slot 3) /
  `SpiceLine` (slot 39) are rendered at the instance `WINDOW` position with
  window justification (horizontal `Left`/`Center`/`Right` →
  `start`/`middle`/`end`; vertical `VTop`/`VBottom` →
  `text-before-edge`/`text-after-edge`, else `central`; no rotation);
  fallback to `.asy` `WINDOW` + `SYMATTR Value`/`SpiceLine`;
  `Value`/`SpiceLine` without a findable window (instance **and** `.asy`)
  → not rendered; `InstName` without window → default (0,0), `start`.
  (2) **`.asc` `TEXT` prefix strip**: leading `;`/`!` is stripped for the
  display (AST/`is_command` unchanged).
  (3) **Weight**: `SpiceLine` and `.asy` `TEXT` → `font-weight: normal`;
  `InstName`/`Value`/`.asc` `TEXT` stay bold (config `fontBold`).
  (4) **Grid points → junctions**: `showGridPoints` now marks only real
  junctions (≥ 2 wire endpoints at the same point); the 48-LE interior-point rule
  is removed; `GRID_STEP` inner loop removed.
  (5) **Unconnected pins** → filled circles (radius 2) instead of 3×3 squares.
  (6) **`res.asy`** → US zigzag (zigzag lines instead of rectangle).
  Code: `web/src/types/ast.ts` (`Symbol.windows: WindowSpec[]`),
  `web/src/render/render.ts`, `web/src/render/render.spec.ts`,
  `web/webspice-symbols/res.asy`; Rust unchanged.
- 2026-11-13 — Bugfix (Task 10): `COUNTER_ROT` for `M90`/`M270` was a
  4-argument matrix (`matrix(0 1 1 0)`), which browsers discard as an
  invalid `transform`; now the full 6-argument form
  `matrix(0 1 1 0 0 0)` resp. `matrix(0 -1 -1 0 0 0)` (mathematics unchanged,
  `render.spec.ts` checked along)
- 2026-11-13 — Task 10: LTspice look in the web renderer, entirely
  config-controlled (`web/src/render/render-config.json`, TS interface
  `RenderConfig` in `render.ts`; `renderSchematic(..., config?)` with
  JSON default, `resolveJsonModule`): (1) **Upright text** in
  rotated/mirrored symbols — `.asy` `TEXT`, `Value`, `InstName`,
  fallback label are counter-rotated per orientation (graphics+pins
  stay in the orientation transform), vertical texts combine with
  `rotate(-90)`; (2) theme/typography from the config (Tahoma bold,
  blue `#0000C0`, stroke `penThickness`, bold = 2×); (3) `FLAG 0` →
  LTspice ground symbol, other flags → **netlabels**; `BUSTAP`/pin points
  in config colors; `.asc` `TEXT` size rule `fontSize·size/3`;
  (4) toggles: `showGridPoints` (nodes + 48-LE interiors),
  `markUnconnectedPins` (pin endpoints without wire ≤ 1 LE),
  `showTitleBlocks` (SHEET frame, outside the viewBox);
  tests in `render.spec.ts` updated/extended, new
  evidence `web/screenshots/ltspice-look.png`
- 2026-11-13 — Bugfix: `.asc` orientations `M0`/`M90`/`M180`/`M270` are
  now mirrored instead of mapped to 0° (before, mirrored symbols,
  e.g. R11/R13 `M0` and C10 `M180` in `jtk3.asc`, ended up too far
  right/down); mapping derived empirically from pin↔wire endpoints,
  docs („Geometry", AST→SVG table, limitations), tests and evidence
  `web/screenshots/symbols-asy-fixed.png` updated
- 2026-11-12 — Task 09: symbol rendering via `.asy` (new section
  „Symbol Rendering (.asy)"): `parse_asy_bytes`/`asy_to_json` + WASM
  `parse_asy`, AST `AsySymbol`/`AsyText`/`AsyPin`, `Wide` → `LineStyle::Bold`,
  new errors `MissingVersion`/`OrphanedPinAttr`, web: short library
  `web/webspice-symbols/` + `.asy` replace via filepicker/drop, tests in
  `tests/asy-fixtures/`, GUI evidence `web/screenshots/symbols-asy.png`
- 2026-11-12 — Bugfix: optional numeric trailing flag on
  `LINE`/`RECTANGLE`/`CIRCLE`/`ARC` lines is tolerated and stored as
  `flag: Option<i32>` in the `GraphicPrimitive` (real LTspice files
  write e.g. `RECTANGLE Normal … 2`); `jtk3.asc` thus parses completely
- 2026-11-12 — Bugfix: `WINDOW` lines and unknown tokens (`IOPIN`,
  `DATAFLAG`, …) no longer close the open symbol; `WINDOW` → typed into
  `Symbol.windows`, unknown lines → raw into `Symbol.extras` /
  `Schematic.extras` (roundtrip); real files with
  `SYMBOL`/`WINDOW`/`SYMATTR` order (e.g. `jtk3.asc`) now parse
- 2026-11-12 — Bugfix: non-UTF-8 input is decoded losslessly as
  Windows-1252 (cp1252) (e.g. `0xB5` = µ in `SYMATTR Value 10µ`);
  `Error::InvalidUtf8` removed
- 2026-11-12 — Task 08: web frontend MVP (Stencil v4 + TS in `web/`):
  `schematic-viewer` (filepicker/drop, status line, error panel, pan/zoom),
  pure `render.ts` (AST → SVG DOM), normalized WASM package `web/wasm/`,
  GUI evidence in `web/screenshots/`
- 2026-11-11 — Task 07: WASM export `parse(bytes)→JSON`, `serde`/`serde_json` deps,
  `schematic_to_json` host API, JSON & error contract for the web frontend
- 2026-11-11 — Task 06: robustness (UTF-8 BOM is ignored),
  integration tests with fixtures, final acceptance
- 2026-11-11 — Task 05: graphical primitives `LINE`/`RECTANGLE`/`CIRCLE`/`ARC`
  (with `LineStyle::from_token`, argument validation)
- 2026-11-11 — Task 04: parsing of `TEXT` (verbatim content incl. `!`/`;` prefix,
  `is_command`, `align`/`size` validation)
- 2026-11-11 — Task 03: SYMBOL/SYMATTR state machine (flush, `OrphanedSymAttr`,
  verbatim values, duplicate rule "last wins")
- 2026-11-11 — Task 02: parsing of `VERSION`, `SHEET`, `WIRE`, `FLAG`, `BUSTAP`
  (incl. argument and value validation)
- 2026-11-11 — initial: skeleton (API, error model, AST, parser loop);
  token logic follows in Task 02–05

