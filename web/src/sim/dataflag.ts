/**
 * DATAFLAG result labels on the schematic (2026-12-06, docs „Ergebnis-
 * Darstellung auf dem Plan"). PURE module — no browser globals, no DOM.
 *
 * LTspice `DATAFLAG x y "expr"` lines are kept verbatim in
 * `Schematic.extras` by the parser (unrecognized lines, docs „Required
 * test cases" → Bugfix 2026-11-12). This module extracts them, evaluates
 * their expressions (`$` = net voltage at the DATAFLAG point) and formats
 * the result. No `eval` anywhere: a small recursive-descent parser.
 */

/** One parsed `DATAFLAG` line (file order preserved). */
export interface DataFlag {
  x: number;
  y: number;
  /** Expression verbatim, e.g. `round($*10)/10`. */
  expr: string;
}

/**
 * Extracts `DATAFLAG x y "expr"` entries from `Schematic.extras`.
 * Quoted expression: between the first and last `"` of the remainder;
 * without quotes: the whole remainder. Missing/invalid coordinates or a
 * missing expression → line is skipped (robust, never throws).
 */
export function parseDataFlags(extras: readonly string[]): DataFlag[] {
  const out: DataFlag[] = [];
  for (const raw of extras) {
    const line = raw.trim();
    if (!/^DATAFLAG\s/.test(line)) continue;
    const body = line.slice('DATAFLAG'.length).trimStart();
    // Coordinates: first two whitespace-separated tokens.
    const coords = body.split(/\s+/);
    if (coords.length < 3) continue;
    const x = Number(coords[0]);
    const y = Number(coords[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    // Expression: the full remainder after the coordinates (the quoted
    // form may contain spaces).
    const tail = body.slice(coords[0].length + 1 + coords[1].length + 1);
    let expr: string;
    const qStart = tail.indexOf('"');
    if (qStart !== -1) {
      const qEnd = tail.lastIndexOf('"');
      expr = qEnd > qStart ? tail.slice(qStart + 1, qEnd) : tail.slice(qStart + 1);
    } else {
      expr = tail;
    }
    if (expr.trim() === '') continue;
    out.push({ x, y, expr });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Label placement (2026-12-06, User-Request: Ausrichtung nach Wire-Richtung)
// ---------------------------------------------------------------------------

/** Wire segment shape used by `dataFlagTextAnchor` (subset of `Wire`). */
export interface DataFlagWire {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * `text-anchor` for the label of a DATAFLAG at `(x, y)`, derived from the
 * wire directions at that point (docs „Ergebnis-Darstellung auf dem Plan"
 * → „Label-Ausrichtung"): the wire runs **only right** of the point →
 * `end` (text sits left of it); **only left** → `start`; anything else
 * (vertical only, both horizontal directions, horizontal + vertical, no
 * wire, interior point) → `middle`. Degenerate (zero-length) wires are
 * ignored.
 */
export function dataFlagTextAnchor(
  x: number,
  y: number,
  wires: readonly DataFlagWire[]
): 'start' | 'middle' | 'end' {
  let left = false;
  let right = false;
  let vertical = false;
  for (const w of wires) {
    const dx = w.x2 - w.x1;
    const dy = w.y2 - w.y1;
    if (dx === 0 && dy === 0) continue; // degenerate
    // Point on the segment? (wires are axis-aligned in practice; the
    // collinearity + bounding-box test also covers diagonals)
    const minX = Math.min(w.x1, w.x2);
    const maxX = Math.max(w.x1, w.x2);
    const minY = Math.min(w.y1, w.y2);
    const maxY = Math.max(w.y1, w.y2);
    if (x < minX || x > maxX || y < minY || y > maxY) continue;
    const cross = (x - w.x1) * dy - (y - w.y1) * dx;
    if (cross !== 0) continue;
    if (dy === 0) {
      // Horizontal wire: directions from the point towards both ends.
      if (x < maxX) right = true;
      if (x > minX) left = true;
    } else {
      vertical = true;
    }
  }
  if (right && !left && !vertical) return 'end';
  if (left && !right && !vertical) return 'start';
  return 'middle';
}

// ---------------------------------------------------------------------------
// Expression evaluation (recursive descent, whitelisted functions)
// ---------------------------------------------------------------------------

/** Functions allowed in a DATAFLAG expression (docs whitelist). */
const DATAFLAG_FUNCTIONS = new Set(['round', 'floor', 'ceil', 'abs', 'min', 'max', 'sqrt']);

/** Arithmetic token types of the tokenizer. */
type Token =
  | { kind: 'num'; value: number }
  | { kind: 'ident'; name: string }
  | { kind: 'dollar' }
  | { kind: 'op'; op: '+' | '-' | '*' | '/' }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'comma' };

/** Tokenizer; any unexpected character makes the parse fail (`null`). */
function tokenize(expr: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '$') {
      tokens.push({ kind: 'dollar' });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma' });
      i += 1;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ kind: 'op', op: ch });
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const m = /^\d*\.?\d+(?:[eE][+-]?\d+)?/.exec(expr.slice(i));
      if (m === null || !Number.isFinite(Number(m[0]))) return null;
      tokens.push({ kind: 'num', value: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z_0-9]*/.exec(expr.slice(i));
      if (m === null) return null;
      tokens.push({ kind: 'ident', name: m[0] });
      i += m[0].length;
      continue;
    }
    return null;
  }
  return tokens;
}

/** Recursive-descent parser/evaluator over the token stream. */
class ExprParser {
  private pos = 0;

  constructor(
    private readonly tokens: Token[],
    /** `$` replacement: the net voltage at the DATAFLAG point. */
    private readonly value: number
  ) {}

  /** Parses the whole expression; `null` on any syntax error. */
  parse(): number | null {
    const v = this.parseExpr();
    if (v === null || this.pos !== this.tokens.length) return null;
    return v;
  }

  private peek(): Token | null {
    return this.pos < this.tokens.length ? this.tokens[this.pos] : null;
  }

  /** expr := term (('+' | '-') term)* */
  private parseExpr(): number | null {
    let left = this.parseTerm();
    if (left === null) return null;
    for (;;) {
      const t = this.peek();
      if (t === null || t.kind !== 'op' || (t.op !== '+' && t.op !== '-')) break;
      this.pos += 1;
      const right = this.parseTerm();
      if (right === null) return null;
      left = t.op === '+' ? left + right : left - right;
    }
    return left;
  }

  /** term := factor (('*' | '/') factor)* */
  private parseTerm(): number | null {
    let left = this.parseFactor();
    if (left === null) return null;
    for (;;) {
      const t = this.peek();
      if (t === null || t.kind !== 'op' || (t.op !== '*' && t.op !== '/')) break;
      this.pos += 1;
      const right = this.parseFactor();
      if (right === null) return null;
      if (t.op === '*') {
        left = left * right;
      } else {
        // Division by zero → whole expression fails (docs: `null`).
        if (right === 0) return null;
        left = left / right;
      }
    }
    return left;
  }

  /** factor := '-' factor | number | '(' expr ')' | '$' | fn '(' args ')' */
  private parseFactor(): number | null {
    const t = this.peek();
    if (t === null) return null;
    if (t.kind === 'op' && t.op === '-') {
      this.pos += 1;
      const v = this.parseFactor();
      return v === null ? null : -v;
    }
    this.pos += 1;
    if (t.kind === 'num') return t.value;
    if (t.kind === 'dollar') return this.value;
    if (t.kind === 'lparen') {
      const v = this.parseExpr();
      if (v === null) return null;
      const close = this.peek();
      if (close === null || close.kind !== 'rparen') return null;
      this.pos += 1;
      return v;
    }
    if (t.kind === 'ident') {
      if (!DATAFLAG_FUNCTIONS.has(t.name)) return null;
      const open = this.peek();
      if (open === null || open.kind !== 'lparen') return null;
      this.pos += 1;
      const args: number[] = [];
      const close0 = this.peek();
      if (close0 !== null && close0.kind === 'rparen') {
        // Empty argument list: only allowed for nothing (all fns need args).
        return null;
      }
      for (;;) {
        const a = this.parseExpr();
        if (a === null) return null;
        args.push(a);
        const sep = this.peek();
        if (sep === null) return null;
        if (sep.kind === 'rparen') {
          this.pos += 1;
          break;
        }
        if (sep.kind === 'comma') {
          this.pos += 1;
          continue;
        }
        return null;
      }
      return applyFunction(t.name, args);
    }
    return null;
  }
}

/** Applies a whitelisted function; wrong argument count → `null`. */
function applyFunction(name: string, args: number[]): number | null {
  const arity = name === 'min' || name === 'max' ? 2 : 1;
  if (args.length !== arity) return null;
  let out: number;
  switch (name) {
    case 'round':
      out = Math.round(args[0]);
      break;
    case 'floor':
      out = Math.floor(args[0]);
      break;
    case 'ceil':
      out = Math.ceil(args[0]);
      break;
    case 'abs':
      out = Math.abs(args[0]);
      break;
    case 'min':
      out = Math.min(args[0], args[1]);
      break;
    case 'max':
      out = Math.max(args[0], args[1]);
      break;
    default:
      out = Math.sqrt(args[0]);
      break;
  }
  return Number.isFinite(out) ? out : null;
}

/**
 * Evaluates a DATAFLAG expression with `$` bound to `value` (the net
 * voltage). Returns `null` on syntax errors, unknown functions, division
 * by zero or a non-finite result (label stays `???`).
 */
export function evalDataFlag(expr: string, value: number): number | null {
  const tokens = tokenize(expr);
  if (tokens === null || tokens.length === 0) return null;
  const v = new ExprParser(tokens, value).parse();
  return v !== null && Number.isFinite(v) ? v : null;
}

// ---------------------------------------------------------------------------
// Result formatting
// ---------------------------------------------------------------------------

/**
 * Formats an evaluated DATAFLAG value: integers stay integers, otherwise
 * up to 4 decimal places with trailing zeros trimmed (e.g. `320` →
 * `320`, `0.123456` → `0.1235`, `5` → `5`).
 */
export function formatDataFlagValue(v: number): string {
  if (!Number.isFinite(v)) return '???';
  if (Number.isInteger(v)) return String(v);
  const rounded = Math.round(v * 10000) / 10000;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(4).replace(/0+$/, '');
}