/**
 * TypeScript mirror of the schematic AST (JSON contract of the WASM API `parse`).
 * Corresponds exactly to the serialization fields in `src/model.rs`.
 */

/** Page/canvas definition (`SHEET`). */
export interface Sheet {
  page: number;
  width: number;
  height: number;
}

/** A wire between two points (`WIRE`). */
export interface Wire {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /**
   * Elbow points between the ends — the wire path is
   * `(x1,y1) → via[0..n] → (x2,y2)` (docs „Symbol drag (Task 59)").
   * **Web-side-only extension**: the Rust parser never emits `via`;
   * only the symbol-drag rerouting sets it. Connectivity, junctions
   * and the netlist use the two ends only.
   */
  via?: Array<{ x: number; y: number }>;
}

/** Named-net terminal (`FLAG`). */
export interface Flag {
  x: number;
  y: number;
  name: string;
}

/** Bus tap point (`BUSTAP`). */
export interface Bustap {
  x: number;
  y: number;
}

/** Symbol orientation (LTspice notation `R<n>` / `M<n>`). */
export type Orientation = 'R0' | 'R90' | 'R180' | 'R270' | 'M0' | 'M90' | 'M180' | 'M270';

/** A component symbol incl. attributes. */
export interface Symbol {
  name: string;
  x: number;
  y: number;
  orientation: Orientation;
  attributes: Record<string, string>;
  /** `WINDOW` slots of the instance (`Symbol.windows` in the Rust AST); empty if none. */
  windows: WindowSpec[];
}

/** Text/command directive (`TEXT`). */
export interface TextDirective {
  x: number;
  y: number;
  align: string;
  size: number;
  is_command: boolean;
  text: string;
}

/** Line style. */
export type LineStyle = 'Normal' | 'Bold' | 'Dashed' | 'Dotted';

interface GraphicBase {
  style: LineStyle;
  /** Optional numeric trailing flag of the source line (`.asc`/`.asy`); `null` if not present. */
  flag?: number | null;
}

/** Line primitives. */
export interface LineGraphic extends GraphicBase {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Rectangle primitives (assigned by diagonal endpoints). */
export interface RectangleGraphic extends GraphicBase {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Circle/ellipse primitives. */
export interface CircleGraphic extends GraphicBase {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Arc primitives. */
export interface ArcGraphic extends GraphicBase {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  x4: number;
  y4: number;
}

/**
 * Externally tagged enum: exactly one of the keys is set
 * (`{"Line": {…}}`, `{"Rectangle": {…}}`, …).
 */
export type GraphicPrimitive =
  | { Line: LineGraphic }
  | { Rectangle: RectangleGraphic }
  | { Circle: CircleGraphic }
  | { Arc: ArcGraphic };

/** The complete schematic (root object of the JSON AST). */
export interface Schematic {
  version: string | null;
  sheet: Sheet | null;
  wires: Wire[];
  flags: Flag[];
  bustaps: Bustap[];
  symbols: Symbol[];
  texts: TextDirective[];
  graphics: GraphicPrimitive[];
  /**
   * Unrecognized lines kept verbatim, in file order (`Schematic.extras` in
   * the Rust AST; e.g. LTspice `DATAFLAG` lines). Rust always serializes
   * this field, but it stays optional here for fixtures/older payloads —
   * runtime code must guard with `?? []`.
   */
  extras?: string[];
}

/** Window/attribute display slot (`WINDOW`), identical in `.asc` and `.asy`. */
export interface WindowSpec {
  index: number;
  x: number;
  y: number;
  /** Attribute/justification TOKEN verbatim (`name`). */
  name: string;
  /** Visibility flag as in the file. */
  visible: number;
}

/** `.asy` `TEXT` (section "Symbol Rendering (.asy)", JSON `AsySymbol`). */
export interface AsyText {
  x: number;
  y: number;
  /** LTspice justification verbatim (`Left`, `Center`, `VLeft`, …). */
  justification: string;
  /** Text content verbatim. */
  text: string;
}

/** `.asy` `PIN`; `name` is missing in the JSON if the `PIN` line had no name. */
export interface AsyPin {
  x: number;
  y: number;
  /** PIN justification verbatim (corpus: `NONE`). */
  justification: string;
  offset: number;
  name?: string;
  properties: Record<string, string>;
}

/**
 * Parsed LTspice symbol (`.asy`); JSON contract of the WASM API
 * `parse_asy` (section "Symbol Rendering (.asy)").
 */
export interface AsySymbol {
  version: string;
  /** `SYMBOLTYPE` token verbatim (`"CELL"`/`"BLOCK"`), `null` if not present. */
  symbolType: string | null;
  /** `SYMATTR` pairs verbatim (`Value`, `Prefix`, …). */
  properties: Record<string, string>;
  windows: WindowSpec[];
  graphics: GraphicPrimitive[];
  texts: AsyText[];
  pins: AsyPin[];
}
