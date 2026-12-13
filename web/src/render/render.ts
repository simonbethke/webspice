/**
 * Web SVG renderer: converts the Schematic AST (types/ast.ts) plus optional
 * resolved .asy symbols into an SVG on the host element.
 *
 * Pure logic: no I/O, no browser API beyond DOM generation,
 * deterministic.
 *
 * Theme/typography/toggles: `RenderConfig` (default = `render-config.json`,
 * `defaultConfig`). See docs/documentation.md "Resolution & Rendering (Web)".
 */

import type {
  ArcGraphic,
  AsySymbol,
  AsyText,
  GraphicPrimitive,
  LineStyle,
  Orientation,
  Schematic,
  Symbol,
  TextDirective,
  Wire,
  WindowSpec,
} from '../types/ast';

import renderConfigJson from './render-config.json';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** FLAG name that means the LTspice ground symbol (Task 10). */
function flagIsGround(name: string): boolean {
  return name.trim() === '0';
}

/** Ground symbol: bar below the flag position (LE). */
const GROUND_H = 18;
/** Unconnected pins: wire endpoint distance threshold (LE). */
export const PIN_TOLERANCE = 1;

/**
 * Render configuration (Task 10): theme, typography, and display toggles.
 * Values come from `render-config.json` (default config `defaultConfig`).
 */
export interface RenderConfig {
  fontFamily: string;
  fontSize: number;
  fontBold: boolean;
  penThickness: number;
  wireColor: string;
  symbolColor: string;
  textColor: string;
  netlabelColor: string;
  pinColor: string;
  gridPointSize: number;
  gridPointColor: string;
  unconnectedPinColor: string;
  /** Color of the DATAFLAG result labels on the plan (2026-12-06). */
  dataFlagColor: string;
  /** Plot window (Task 47): waveform colors, cycled per curve. */
  plotColors: string[];
  /** Plot window (Task 47): grid lines. */
  plotGridColor: string;
  /** Plot window (Task 47): axis lines. */
  plotAxisColor: string;
  /** Plot window (Task 47): tick/legend/placeholder text. */
  plotTextColor: string;
  /** Plot window (Task 47): tick label font size (px). */
  plotFontSize: number;
  /** Plot (2026-12-13): dash pattern of the horizontal 0 V line. */
  plotZeroLineDash: string;
  markUnconnectedPins: boolean;
  showGridPoints: boolean;
}

/** Default config: embedded `render-config.json`. */
export const defaultConfig: RenderConfig = renderConfigJson as RenderConfig;

// ---------------------------------------------------------------------------
// Content box / viewBox
// ---------------------------------------------------------------------------

// Placeholder symbol box (Task 08): 32×14 around the symbol anchor (±16 / ±7).
const PLACEHOLDER_HALF_W = 16;
const PLACEHOLDER_HALF_H = 7;

/** Axis-aligned bounding box (LE units). */
export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Bounding box of all content elements (excluding the SHEET frame), `null` if empty. */
export function contentBox(ast: Schematic): Box | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let has = false;
  const upd = (x: number, y: number) => {
    has = true;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const w of ast.wires) {
    upd(w.x1, w.y1);
    upd(w.x2, w.y2);
  }
  for (const f of ast.flags) {
    upd(f.x, f.y);
    if (flagIsGround(f.name)) {
      // Ground symbol extends 18 LE below the flag position (Task 10).
      if (f.y + GROUND_H > maxY) maxY = f.y + GROUND_H;
    }
  }
  for (const b of ast.bustaps) {
    upd(b.x, b.y);
  }
  for (const s of ast.symbols) {
    upd(s.x - PLACEHOLDER_HALF_W, s.y - PLACEHOLDER_HALF_H);
    upd(s.x + PLACEHOLDER_HALF_W, s.y + PLACEHOLDER_HALF_H);
    for (const w of s.windows) {
      // Task 11: window label positions are content (no clipping).
      const p = toWorld(s, w.x, w.y);
      upd(p.x, p.y);
    }
  }
  for (const t of ast.texts) {
    upd(t.x, t.y);
  }
  for (const g of ast.graphics) {
    graphicBBox(g, (x: number, y: number) => upd(x, y));
  }

  if (!has) return null;
  return { minX, minY, maxX, maxY };
}

/** viewBox string: content box ±10, otherwise SHEET size, otherwise 100×100. */
export function viewBoxFor(ast: Schematic): string {
  const box = contentBox(ast);
  if (box) {
    const x = box.minX - 10;
    const y = box.minY - 10;
    const w = box.maxX - box.minX + 20;
    const h = box.maxY - box.minY + 20;
    return `${x} ${y} ${w} ${h}`;
  }
  if (ast.sheet) {
    return `0 0 ${ast.sheet.width} ${ast.sheet.height}`;
  }
  return '0 0 100 100';
}

// ---------------------------------------------------------------------------
// Transformations
// ---------------------------------------------------------------------------

/**
 * Orientation → local coordinate matrix `[a b c d]` for
 * `world = (x + a·px + b·py, y + c·px + d·py)`. Derived empirically
 * (docs "Geometry"), identical for resolved .asy and fallback symbols.
 */
const ORIENT_MATRIX: Record<Orientation, [number, number, number, number]> = {
  R0: [1, 0, 0, 1],
  R90: [0, -1, 1, 0],
  R180: [-1, 0, 0, -1],
  R270: [0, 1, -1, 0],
  M0: [-1, 0, 0, 1],
  M90: [0, 1, 1, 0],
  M180: [1, 0, 0, -1],
  M270: [0, -1, -1, 0],
};

/** Local symbol coordinate `(px,py)` → world `(x,y)` incl. position offset. */
export function toWorld(s: Symbol, px: number, py: number): { x: number; y: number } {
  const [a, b, c, d] = ORIENT_MATRIX[s.orientation];
  return { x: s.x + a * px + b * py, y: s.y + c * px + d * py };
}

/**
 * Lookup key for a `.asc` `SYMBOL` name (Bugfix 2026-12-04): LTspice files
 * often qualify symbol names with a path (`Misc\\triode`, single backslash
 * or `/` also possible), while the symbol library is indexed by basename
 * (`triode`). Takes the last path segment after `\` or `/`; an empty last
 * segment falls back to the full trimmed name (defensive). Callers lowercase
 * the result for the map key (library keys are lowercased).
 */
export function symbolLookupKey(name: string): string {
  const trimmed = name.trim();
  const segment = trimmed.slice(
    Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/')) + 1
  );
  return segment === '' ? trimmed : segment;
}

/** SVG `transform` of the symbol group element (graphics + pins). */
function symbolTransform(s: Symbol): string {
  const rot: Record<Orientation, string> = {
    R0: '',
    R90: 'rotate(90)',
    R180: 'rotate(180)',
    R270: 'rotate(270)',
    M0: '',
    M90: 'rotate(-90)',
    M180: 'rotate(-180)',
    M270: 'rotate(-270)',
  };
  const parts = [`translate(${s.x} ${s.y})`, rot[s.orientation]];
  if (s.orientation[0] === 'M') parts.push('scale(-1 1)');
  return parts.filter(Boolean).join(' ');
}

/**
 * Counter-rotation of the text wrapper (Task 10 upright text): inverse of the
 * orientation rotation so text stays readable. `M` mirror without
 * rotation → pure mirror; `M` with rotation → matrix.
 */
const COUNTER_ROT: Record<Orientation, string> = {
  R0: '',
  R90: 'rotate(-90)',
  R180: 'rotate(-180)',
  R270: 'rotate(-270)',
  M0: 'scale(-1 1)',
  M90: 'matrix(0 1 1 0 0 0)',
  M180: 'scale(1 -1)',
  M270: 'matrix(0 -1 -1 0 0 0)',
};

/** Text wrapper `transform` at local position `(lx,ly)` in the symbol local frame. */
function textWrapper(
  s: Symbol,
  lx: number,
  ly: number,
  vertical: boolean
): string {
  const parts = [
    `translate(${lx} ${ly})`,
    COUNTER_ROT[s.orientation],
    vertical ? 'rotate(-90)' : '',
  ];
  return parts.filter(Boolean).join(' ');
}

// ---------------------------------------------------------------------------
// SVG element helpers
// ---------------------------------------------------------------------------

function el(
  tag: string,
  attrs: Record<string, string>,
  text?: string
): SVGElement {
  const e = document.createElementNS(SVG_NS, tag);
  for (const k of Object.keys(attrs)) {
    e.setAttribute(k, attrs[k]);
  }
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * Font attributes from the config: `font-family`, `font-size`, `weight`.
 * Weight: `bold` override when set (Task 11: SpiceLine/`.asy` TEXT
 * non-bold), otherwise config `fontBold`.
 */
function fontAttrs(cfg: RenderConfig, bold?: boolean): Record<string, string> {
  const a: Record<string, string> = {
    'font-family': cfg.fontFamily,
    'font-size': String(cfg.fontSize),
    'font-weight': (bold === undefined ? cfg.fontBold : bold) ? 'bold' : 'normal',
  };
  return a;
}

/** `.asc` TEXT size: `fontSize·size/3` rounded to 1 decimal (Task 10). */
function ascTextSize(cfg: RenderConfig, size: number): string {
  const v = (cfg.fontSize * size) / 3;
  return String(Math.round(v * 10) / 10);
}

/** Stroke attributes per LineStyle (Bold = 2×, config stroke width/colors). */
function lineAttrs(
  style: LineStyle,
  cfg: RenderConfig,
  color: string
): Record<string, string> {
  const thickness = style === 'Bold' ? cfg.penThickness * 2 : cfg.penThickness;
  const dash =
    style === 'Dashed' ? '6 3' : style === 'Dotted' ? '2 2' : 'none';
  return {
    stroke: color,
    'stroke-width': String(thickness),
    'stroke-dasharray': dash,
    fill: 'none',
  };
}

/** Bounding box of a graphic primitive (for content box). */
function graphicBBox(
  g: GraphicPrimitive,
  upd: (x: number, y: number) => void
): void {
  const p =
    (g as { Line?: { x1: number; y1: number; x2: number; y2: number } }).Line ||
    (g as { Rectangle?: { x1: number; y1: number; x2: number; y2: number } })
      .Rectangle ||
    (g as { Circle?: { x1: number; y1: number; x2: number; y2: number } }).Circle;
  if (p) {
    upd(Math.min(p.x1, p.x2), Math.min(p.y1, p.y2));
    upd(Math.max(p.x1, p.x2), Math.max(p.y1, p.y2));
  }
  if ('Arc' in g) {
    const arc = g.Arc;
    // Task 18 (Redo): the literal BBox rectangle feeds into the bounds
    // (like CIRCLE); degenerate (zero width or zero height) →
    // chord endpoints (line fallback).
    if (arc.x1 !== arc.x2 && arc.y1 !== arc.y2) {
      upd(Math.min(arc.x1, arc.x2), Math.min(arc.y1, arc.y2));
      upd(Math.max(arc.x1, arc.x2), Math.max(arc.y1, arc.y2));
    } else {
      upd(Math.min(arc.x3, arc.x4), Math.min(arc.y3, arc.y4));
      upd(Math.max(arc.x3, arc.x4), Math.max(arc.y3, arc.y4));
    }
  }
}

/** .asy TEXT justification → SVG `text-anchor`: `Left*`→start, `Center*`→middle, `Right*`→end. */
function anchorFor(justification: string): 'start' | 'middle' | 'end' {
  const j = justification.toUpperCase();
  if (j.startsWith('CENTER') || j.startsWith('V-CENTER')) return 'middle';
  if (j.startsWith('RIGHT')) return 'end';
  return 'start';
}

/** Task 11: resolve window slot — instance `WINDOW` first, then `WINDOW` in the `.asy`. */
function windowFor(
  s: Symbol,
  asy: AsySymbol,
  slot: number
): WindowSpec | undefined {
  return (
    s.windows.find((w) => w.index === slot) ??
    asy.windows.find((w) => w.index === slot)
  );
}

/**
 * Window justification → SVG `text-anchor` (edge model, Task 14):
 * plain horizontal tokens name the text edge at the anchor point
 * (`Left` → right edge at the anchor = `end`, `Right` → left edge =
 * `start`), `V` tokens name the world edge of the text block (`VLeft` → `start`,
 * `VRight` → `end`). `Top`/`VTop`, `Bottom`/`VBottom`, and `Center`/
 * `VCenter` are therefore horizontally centered (`middle`).
 */
function windowAnchor(name: string): 'start' | 'middle' | 'end' {
  const j = name.toUpperCase();
  if (j.includes('TOP') || j.includes('BOTTOM') || j.includes('CENTER')) {
    return 'middle';
  }
  const isV = j.startsWith('V');
  const right = j.includes('RIGHT');
  if (isV) return right ? 'end' : 'start';
  return right ? 'start' : 'end';
}

/**
 * Window justification → SVG `dominant-baseline`: `Top`/`VTop` → text above
 * the anchor (`text-after-edge`), `Bottom`/`VBottom` → text below the anchor
 * (`text-before-edge`), otherwise `central`.
 */
function windowBaseline(name: string): string {
  const j = name.toUpperCase();
  if (j === 'TOP' || j === 'VTOP') return 'text-after-edge';
  if (j === 'BOTTOM' || j === 'VBOTTOM') return 'text-before-edge';
  return 'central';
}

/** Window `Invisible` → slot label is not rendered (no fallback). */
function windowInvisible(name: string): boolean {
  return name.trim().toUpperCase() === 'INVISIBLE';
}

// ---------------------------------------------------------------------------
// Single elements
// ---------------------------------------------------------------------------

/**
 * The wire's path points: `(x1,y1) → via[0..n] → (x2,y2)` (docs
 * „Symbol drag (Task 59)" — `via` elbows only from drag rerouting).
 */
export function wirePoints(w: Wire): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [{ x: w.x1, y: w.y1 }];
  if (w.via !== undefined) {
    for (const v of w.via) pts.push({ x: v.x, y: v.y });
  }
  pts.push({ x: w.x2, y: w.y2 });
  return pts;
}

/**
 * Wire → `<polyline points>` (wireColor; every wire — straight ones
 * carry two points); `index` = position in `ast.wires`
 * (`data-wire-index`, Task 59 drag — pure data channel).
 */
function wireEl(w: Wire, cfg: RenderConfig, index: number): SVGElement {
  const attrs: Record<string, string> = {
    points: wirePoints(w)
      .map((p) => `${p.x},${p.y}`)
      .join(' '),
    'data-wire-index': String(index),
  };
  Object.assign(attrs, lineAttrs('Normal', cfg, cfg.wireColor));
  return el('polyline', attrs);
}

/**
 * FLAG → ground symbol (name `0`) or netlabel text (Task 10).
 */
function flagEl(name: string, x: number, y: number, cfg: RenderConfig): SVGElement {
  if (flagIsGround(name)) {
    const g = document.createElementNS(SVG_NS, 'g');
    const a = lineAttrs('Normal', cfg, cfg.symbolColor);
    // Bar: (x,y) → (x,y+18)
    g.appendChild(el('line', { ...a, x1: String(x), y1: String(y), x2: String(x), y2: String(y + GROUND_H) }));
    // Three decreasing bars (half-widths 9/6/3), y+6, y+12, y+18.
    const bars: Array<[number, number]> = [
      [y + 6, 9],
      [y + 12, 6],
      [y + 18, 3],
    ];
    for (const [by, hw] of bars) {
      g.appendChild(
        el('line', { ...a, x1: String(x - hw), y1: String(by), x2: String(x + hw), y2: String(by) })
      );
    }
    return g;
  }
  // Netlabel: name as text in netlabelColor.
  return el(
    'text',
    {
      ...fontAttrs(cfg),
      x: String(x),
      y: String(y),
      fill: cfg.netlabelColor,
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      'pointer-events': 'none',
    },
    name
  );
}

/** BUSTAP → filled 4×4 square (pinColor). */
function bustapEl(x: number, y: number, cfg: RenderConfig): SVGElement {
  return el('rect', {
    x: String(x - 2),
    y: String(y - 2),
    width: '4',
    height: '4',
    fill: cfg.pinColor,
    stroke: 'none',
  });
}

/** `.asc` TEXT → `<text>` (size rule Task 10, textColor).
 *  `directiveIndex`: the index in `ast.texts` — `is_command` TEXTs carry
 *  `data-directive="1"` + `data-directive-index` (Task 58: the directive
 *  context menu hit-tests `[data-directive]` and the consumer resolves
 *  the TEXT; pure data channel, like `data-sel`). */
function ascTextEl(t: TextDirective, cfg: RenderConfig, directiveIndex: number): SVGElement {
  let text = t.text;
  // Task 11: leading `;`/`!` is stripped for display (AST unchanged).
  const head = text.charAt(0);
  if (head === ';' || head === '!') text = text.slice(1);
  const anchor =
    t.align.toUpperCase().startsWith('CENTER')
      ? 'middle'
      : t.align.toUpperCase().startsWith('RIGHT')
        ? 'end'
        : 'start';
  const textEl = el(
    'text',
    {
      ...fontAttrs(cfg),
      x: String(t.x),
      y: String(t.y),
      fill: cfg.textColor,
      'text-anchor': anchor,
      'dominant-baseline': 'central',
      'font-size': ascTextSize(cfg, t.size),
    },
    text
  );
  // Object selection (2026-12-13): the directive is selectable; the
  // label is the displayed text (leading `;`/`!` stripped, Task 11).
  textEl.setAttribute('data-sel', 'text');
  textEl.setAttribute('data-sel-label', text);
  // Task 58: SPICE directives are addressable for the context menu
  // (hit test + the consumer resolves the TEXT via the index).
  if (t.is_command) {
    textEl.setAttribute('data-directive', '1');
    textEl.setAttribute('data-directive-index', String(directiveIndex));
  }
  return textEl;
}

/**
 * Task 18 (Redo): `.asy` ARC = arc of an ellipse (LTspice specification):
 * `(x1,y1)/(x2,y2)` = bounding box of the ellipse → center = box middle,
 * `rx = |x2−x1|/2`, `ry = |y2−y1|/2`.
 */
function arcEllipse(a: ArcGraphic): {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
} {
  return {
    cx: (a.x1 + a.x2) / 2,
    cy: (a.y1 + a.y2) / 2,
    rx: Math.abs(a.x2 - a.x1) / 2,
    ry: Math.abs(a.y2 - a.y1) / 2,
  };
}

/**
 * Task 18 (Redo): arc point on the ellipse in the vector direction — only the
 * direction of `(px,py)` from the center matters (the length is ignored):
 * `θ = atan2`, point = `(cx + rx·cosθ, cy + ry·sinθ)`.
 */
function arcPoint(
  e: { cx: number; cy: number; rx: number; ry: number },
  px: number,
  py: number
): { x: number; y: number } {
  const th = Math.atan2(py - e.cy, px - e.cx);
  return { x: e.cx + e.rx * Math.cos(th), y: e.cy + e.ry * Math.sin(th) };
}

/**
 * Task 18 (Redo): SVG `large-arc`/`sweep` flags — convention (pinned by the 7
 * LED/ind arcs against the LTspice reference images `ref-led2.png`/`ref-ind.png`):
 * the arc runs from the start to the end vector **counterclockwise (screen, y-down)**
 * → `sweep = 0`; `large = 1` exactly when the drawn CCW angle range > 180°.
 * Both values are computed from the data (no per-arc flag table). Screen
 * y-down: decreasing `atan2` angle = CCW → range = θ3 − θ4 (mod 2π).
 */
function arcFlags(
  e: { cx: number; cy: number },
  x3: number,
  y3: number,
  x4: number,
  y4: number
): { large: 0 | 1; sweep: 0 | 1 } {
  const TWO_PI = Math.PI * 2;
  const t3 = Math.atan2(y3 - e.cy, x3 - e.cx);
  const t4 = Math.atan2(y4 - e.cy, x4 - e.cx);
  let span = t3 - t4;
  while (span < 0) span += TWO_PI;
  while (span >= TWO_PI) span -= TWO_PI;
  return { large: span > Math.PI ? 1 : 0, sweep: 0 };
}

/** .asc graphic primitive → SVG element (symbolColor). */
function graphicEl(g: GraphicPrimitive, cfg: RenderConfig): SVGElement {
  if ('Line' in g) {
    const L = g.Line;
    return el('line', {
      ...lineAttrs(L.style, cfg, cfg.symbolColor),
      x1: String(L.x1),
      y1: String(L.y1),
      x2: String(L.x2),
      y2: String(L.y2),
    });
  }
  if ('Rectangle' in g) {
    const R = g.Rectangle;
    return el('rect', {
      ...lineAttrs(R.style, cfg, cfg.symbolColor),
      x: String(Math.min(R.x1, R.x2)),
      y: String(Math.min(R.y1, R.y2)),
      width: String(Math.abs(R.x2 - R.x1)),
      height: String(Math.abs(R.y2 - R.y1)),
    });
  }
  if ('Circle' in g) {
    const C = g.Circle;
    return el('ellipse', {
      ...lineAttrs(C.style, cfg, cfg.symbolColor),
      cx: String((C.x1 + C.x2) / 2),
      cy: String((C.y1 + C.y2) / 2),
      rx: String(Math.abs(C.x2 - C.x1) / 2),
      ry: String(Math.abs(C.y2 - C.y1) / 2),
    });
  }
  if ('Arc' in g) {
    const A = g.Arc;
    // Task 18 (Redo): ARC = arc of the BBox ellipse; P3/P4 =
    // start/end angle vectors (only the direction counts); degenerate
    // BBox (zero width or zero height) → chord as a line.
    const e = arcEllipse(A);
    if (e.rx === 0 || e.ry === 0) {
      return el('path', {
        ...lineAttrs(A.style, cfg, cfg.symbolColor),
        d: `M ${A.x3} ${A.y3} L ${A.x4} ${A.y4}`,
      });
    }
    const p3 = arcPoint(e, A.x3, A.y3);
    const p4 = arcPoint(e, A.x4, A.y4);
    const fl = arcFlags(e, A.x3, A.y3, A.x4, A.y4);
    return el('path', {
      ...lineAttrs(A.style, cfg, cfg.symbolColor),
      d: `M ${p3.x} ${p3.y} A ${e.rx} ${e.ry} 0 ${fl.large} ${fl.sweep} ${p4.x} ${p4.y}`,
    });
  }
  return document.createElementNS(SVG_NS, 'g');
}

// ---------------------------------------------------------------------------
// Symbols
// ---------------------------------------------------------------------------

/**
 * Text wrapper grouping (upright, Task 10): `<g transform="translate(lx ly)
 * [Counter] [rotate(-90)]">` plus `<text x=0 y=0>` — text stays readable at
 * any orientation; graphics/pins stay in the orientation transform.
 */
/** Task 11: `uprightText` options (weight/baseline override). */
interface UprightTextOpts {
  /** Vertical text (`.asy` `*V` justification). */
  vertical?: boolean;
  /** Weight override (`undefined` = config `fontBold`). */
  bold?: boolean;
  /** `dominant-baseline` (default: `central`). */
  baseline?: string;
}

function uprightText(
  s: Symbol,
  lx: number,
  ly: number,
  text: string,
  anchor: 'start' | 'middle' | 'end',
  cfg: RenderConfig,
  opts: UprightTextOpts = {}
): SVGElement {
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('transform', textWrapper(s, lx, ly, opts.vertical === true));
  const t = el(
    'text',
    {
      ...fontAttrs(cfg, opts.bold),
      x: '0',
      y: '0',
      fill: cfg.textColor,
      'text-anchor': anchor,
      'dominant-baseline': opts.baseline ?? 'central',
    },
    text
  );
  g.appendChild(t);
  return g;
}

/**
 * Resolved `.asy` symbol (local frame): graphics, pins, .asy TEXT,
 * InstName + Value — upright text (Task 10). `index` = position in
 * `ast.symbols` (`data-sym-index`, Task 59 drag — pure data channel).
 */
function asySymbolEl(
  s: Symbol,
  asy: AsySymbol,
  cfg: RenderConfig,
  index: number
): SVGElement {
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('transform', symbolTransform(s));
  // Object selection (2026-12-13): selectable as a whole; the label is
  // the instance name (slot-0 `InstName` attribute).
  g.setAttribute('data-sel', 'symbol');
  g.setAttribute('data-sel-label', s.attributes['InstName'] ?? '?');
  g.setAttribute('data-sym-index', String(index));

  // Graphics (local frame, orientation transform via group transform).
  for (const gr of asy.graphics) {
    g.appendChild(graphicEl(gr, cfg));
  }

  // .asy TEXT (upright, anchor mapping; `*V` justification → rotated).
  // Task 11: weight non-bold (override, ignore config `fontBold`).
  for (const t of asy.texts as AsyText[]) {
    const vertical = t.justification.toUpperCase().includes('V');
    g.appendChild(
      uprightText(
        s,
        t.x,
        t.y,
        t.text,
        anchorFor(t.justification),
        cfg,
        { vertical, bold: false }
      )
    );
  }

  // Window slots (Task 11): slot 0 → InstName, slot 3 → Value,
  // slot 39 → SpiceLine. Position resolution per slot:
  // instance `WINDOW` → `.asy` `WINDOW` (InstName without window: default (0,0)).
  // Resolved `Invisible` → slot label is not rendered (no fallback).
  const w0 = windowFor(s, asy, 0);
  if (w0 === undefined || !windowInvisible(w0.name)) {
    g.appendChild(
      uprightText(
        s,
        w0?.x ?? 0,
        w0?.y ?? 0,
        s.attributes['InstName'] ?? '?',
        w0 !== undefined ? windowAnchor(w0.name) : 'start',
        cfg,
        w0 !== undefined ? { baseline: windowBaseline(w0.name) } : {}
      )
    );
  }

  const w3 = windowFor(s, asy, 3);
  if (w3 !== undefined && !windowInvisible(w3.name)) {
    const val = s.attributes['Value'] ?? asy.properties['Value'];
    if (val !== undefined) {
      g.appendChild(
        uprightText(
          s,
          w3.x,
          w3.y,
          val,
          windowAnchor(w3.name),
          cfg,
          { baseline: windowBaseline(w3.name) }
        )
      );
    }
  }

  const w39 = windowFor(s, asy, 39);
  if (w39 !== undefined && !windowInvisible(w39.name)) {
    const spice = s.attributes['SpiceLine'] ?? asy.properties['SpiceLine'];
    if (spice !== undefined) {
      g.appendChild(
        uprightText(
          s,
          w39.x,
          w39.y,
          spice,
          windowAnchor(w39.name),
          cfg,
          { bold: false, baseline: windowBaseline(w39.name) }
        )
      );
    }
  }

  return g;
}

/** Fallback box (32×14) + upright label (Task 08/10); `index` = position
 *  in `ast.symbols` (`data-sym-index`, Task 59 drag). */
function fallbackSymbolEl(s: Symbol, cfg: RenderConfig, index: number): SVGElement {
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('transform', symbolTransform(s));
  // Object selection (2026-12-13): selectable like a resolved symbol.
  g.setAttribute('data-sel', 'symbol');
  g.setAttribute('data-sel-label', s.attributes['InstName'] ?? s.attributes['Value'] ?? '?');
  g.setAttribute('data-sym-index', String(index));
  g.appendChild(
    el('rect', {
      ...lineAttrs('Normal', cfg, cfg.symbolColor),
      x: String(-PLACEHOLDER_HALF_W),
      y: String(-PLACEHOLDER_HALF_H),
      width: String(PLACEHOLDER_HALF_W * 2),
      height: String(PLACEHOLDER_HALF_H * 2),
    })
  );
  const label = s.attributes['InstName'] ?? s.attributes['Value'] ?? '?';
  g.appendChild(uprightText(s, 0, 0, label, 'middle', cfg));
  return g;
}

// ---------------------------------------------------------------------------
// Grid points + unconnected pins (Task 10)
// ---------------------------------------------------------------------------

/**
 * Grid points = junctions (LTspice parity): filled 3×3 squares
 * (gridPointColor), only when > 2 connection ends at the exact point.
 * Connection ends = both wire endpoints + resolved pin world ends
 * (pins via the orientation mapping); flag/BUSTAP/text are not
 * counted. 2-wire corner and pin+1 wire (2 ends each) → no point.
 */
function gridPointEls(
  ast: Schematic,
  symbols: Map<string, AsySymbol> | undefined,
  cfg: RenderConfig
): SVGElement[] {
  interface Pt {
    x: number;
    y: number;
    n: number;
  }
  const pts = new Map<string, Pt>();
  const key = (x: number, y: number) => `${Math.round(x * 100)}:${Math.round(y * 100)}`;
  const addEnd = (x: number, y: number) => {
    const k = key(x, y);
    const e = pts.get(k);
    if (e === undefined) {
      pts.set(k, { x, y, n: 1 });
    } else {
      e.n += 1;
    }
  };

  for (const w of ast.wires) {
    addEnd(w.x1, w.y1);
    addEnd(w.x2, w.y2);
  }
  if (symbols !== undefined) {
    for (const s of ast.symbols) {
      const asy = symbols.get(symbolLookupKey(s.name).toLowerCase());
      if (asy === undefined) continue;
      for (const p of asy.pins) {
        const w = toWorld(s, p.x, p.y);
        addEnd(w.x, w.y);
      }
    }
  }

  const els: SVGElement[] = [];
  for (const p of pts.values()) {
    if (p.n <= 2) continue;
    const h = cfg.gridPointSize / 2;
    els.push(
      el('rect', {
        x: String(p.x - h),
        y: String(p.y - h),
        width: String(cfg.gridPointSize),
        height: String(cfg.gridPointSize),
        fill: cfg.gridPointColor,
        stroke: 'none',
      })
    );
  }
  return els;
}

/** Wire endpoint within tolerance (LE) of point `(x,y)`? */
function wireEndpointNear(
  wires: Wire[],
  x: number,
  y: number
): boolean {
  for (const w of wires) {
    if (
      Math.hypot(w.x1 - x, w.y1 - y) <= PIN_TOLERANCE ||
      Math.hypot(w.x2 - x, w.y2 - y) <= PIN_TOLERANCE
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Unconnected pins (Task 10, circles Task 11): filled circle (radius 2,
 * unconnectedPinColor) at every pin endpoint of a resolved .asy symbol
 * that has no wire endpoint within PIN_TOLERANCE LE.
 * Pin→world via orientation mapping.
 */
function unconnectedPinEls(
  ast: Schematic,
  symbols: Map<string, AsySymbol>,
  cfg: RenderConfig
): SVGElement[] {
  const els: SVGElement[] = [];
  for (const s of ast.symbols) {
    const key = symbolLookupKey(s.name).toLowerCase();
    const asy = symbols.get(key);
    if (!asy) continue;
    for (const p of asy.pins) {
      const w = toWorld(s, p.x, p.y);
      if (!wireEndpointNear(ast.wires, w.x, w.y)) {
        els.push(
          el('circle', {
            cx: String(w.x),
            cy: String(w.y),
            r: '2',
            fill: cfg.unconnectedPinColor,
            stroke: 'none',
          })
        );
      }
    }
  }
  return els;
}

// ---------------------------------------------------------------------------
// Main renderer
// ---------------------------------------------------------------------------

/**
 * Render the Schematic AST into the host element (SVG frame) — the content is
 * placed in a single `<g class="viewport">` under the host and **that** is
 * returned. The viewer applies the pan/zoom transform
 * (`translate(…) scale(k)`) to this `<g>` (Task 17); this keeps the
 * `getScreenCTM()` of the SVG root a pure viewBox mapping
 * (no viewport transformation) so pan/zoom/anchor math is
 * 1:1 with the mouse regardless of the zoom factor (docs "Behavior").
 *
 * Order: (1) wires, (2) flags (ground symbol/netlabel), (3) BUSTAPs,
 * (4) `.asc` TEXTs, (5) `.asc` graphics, (6) symbols (resolved .asy or
 * fallback box), (7) grid points, (8) unconnected pin markers.
 *
 * - `symbols`: resolved .asy symbols (key = basename, case-insensitive);
 *   missing keys → fallback box.
 * - `config`: render configuration (default = `defaultConfig`,
 *   i.e. `render-config.json`).
 */
export function renderSchematic(
  ast: Schematic,
  host: SVGElement,
  symbols?: Map<string, AsySymbol>,
  config: RenderConfig = defaultConfig
): SVGElement {
  const cfg = config;
  host.innerHTML = '';
  host.setAttribute('viewBox', viewBoxFor(ast));

  // Viewport `<g>` (Task 17): only child of the host, carrier of the
  // pan/zoom transform — `svg.getScreenCTM()` stays pure (viewBox).
  const viewport = el('g', { class: 'viewport' });

  // (1) Wires (`data-wire-index` = index in `ast.wires`, Task 59).
  ast.wires.forEach((w, i) => viewport.appendChild(wireEl(w, cfg, i)));

  // (2) Flags (ground symbol or netlabel).
  for (const f of ast.flags) viewport.appendChild(flagEl(f.name, f.x, f.y, cfg));

  // (3) BUSTAPs.
  for (const b of ast.bustaps) viewport.appendChild(bustapEl(b.x, b.y, cfg));

  // (4) .asc-TEXTs (index = `data-directive-index`, Task 58).
  ast.texts.forEach((t, i) => viewport.appendChild(ascTextEl(t, cfg, i)));

  // (5) .asc graphics.
  for (const g of ast.graphics) viewport.appendChild(graphicEl(g, cfg));

  // (6) Symbols (resolved .asy or fallback box; `data-sym-index` = index
  // in `ast.symbols`, Task 59).
  ast.symbols.forEach((s, i) => {
    const key = symbolLookupKey(s.name).toLowerCase();
    const asy = symbols?.get(key);
    viewport.appendChild(
      asy !== undefined ? asySymbolEl(s, asy, cfg, i) : fallbackSymbolEl(s, cfg, i)
    );
  });

  // (7) Grid points (only when > 2 connection ends: wire ends + pins).
  if (cfg.showGridPoints) {
    for (const e of gridPointEls(ast, symbols, cfg)) viewport.appendChild(e);
  }

  // (8) Unconnected pins.
  if (cfg.markUnconnectedPins && symbols) {
    for (const e of unconnectedPinEls(ast, symbols, cfg)) viewport.appendChild(e);
  }

  host.appendChild(viewport);
  return viewport;
}

// ---------------------------------------------------------------------------
// Symbol preview (Task 27, library window)
// ---------------------------------------------------------------------------

/** Preview `viewBox` padding around the geometry (docs "Required test cases"). */
const PREVIEW_PAD = 10;
/** `viewBox` without geometry: 100×100 at (0,0). */
const PREVIEW_EMPTY_W = 100;
const PREVIEW_EMPTY_H = 100;

/**
 * Preview of a single `.asy` symbol (Task 27, library window):
 * geometry like the schematic symbol rendering — `graphicEl` per primitive
 * (local frame, **without** rotation/orientation transform) — plus `.asy`
 * `TEXT` as standalone `<text>` at `(x, y)` (no `uprightText`, which needs a
 * schematic `Symbol` instance context). Pins/window slots are
 * **not** rendered (preview = shape + label of the symbol).
 *
 * `viewBox` = bounding box of the **geometry** ± `PREVIEW_PAD` px; without
 * geometry `0 0 100 100` (docs "Required test cases" → "From Task 27").
 *
 * @returns viewport `<g>` (only child of `host`)
 */
export function renderSymbolPreview(
  asy: AsySymbol,
  host: SVGElement,
  config: RenderConfig = defaultConfig
): SVGElement {
  const cfg = config;
  host.innerHTML = '';

  // BBox of the geometry (`graphics` only; text does not contribute).
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const g of asy.graphics) {
    graphicBBox(g, (x, y): void => {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    });
  }
  const has = Number.isFinite(minX) && Number.isFinite(maxY);
  const vx = has ? minX - PREVIEW_PAD : 0;
  const vy = has ? minY - PREVIEW_PAD : 0;
  const vw = has ? maxX - minX + PREVIEW_PAD * 2 : PREVIEW_EMPTY_W;
  const vh = has ? maxY - minY + PREVIEW_PAD * 2 : PREVIEW_EMPTY_H;
  host.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);

  const viewport = el('g', { class: 'viewport' });

  // Geometry (local frame; without rotation — preview shows the symbol
  // in its `.asy` definition).
  for (const g of asy.graphics) {
    viewport.appendChild(graphicEl(g, cfg));
  }

  // `.asy` TEXT: standalone `<text>` without rotation, non-bold like in
  // the schematic (Task 11), `textColor`.
  for (const t of asy.texts as AsyText[]) {
    viewport.appendChild(
      el(
        'text',
        {
          ...fontAttrs(cfg, false),
          x: String(t.x),
          y: String(t.y),
          fill: cfg.textColor,
          'text-anchor': anchorFor(t.justification),
          'dominant-baseline': 'central',
          'pointer-events': 'none',
        },
        t.text
      )
    );
  }

  host.appendChild(viewport);
  return viewport;
}
