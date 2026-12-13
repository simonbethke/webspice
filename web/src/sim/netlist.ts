/**
 * Netlist generator (Task 33): loaded `.asc` AST + resolved `.asy`
 * symbols → SPICE `.op` netlist for `rgspice` (WASM `simulate_op`).
 *
 * PURE: no browser globals (pattern like `render.ts`/`viewport.ts`).
 * Error messages are **stable English strings** (no i18n; the UI
 * frames them into the translation). Rules: docs
 * "Simulation (Task 33)" → "Netlist generator".
 */

import type { AsyPin, AsySymbol, Schematic, Symbol, Wire } from '../types/ast';
import { symbolLookupKey, toWorld, wirePoints } from '../render/render';

/** Generator result: netlist text or the collected error messages
 *  (Task 39: all errors, AST order, deduplicated; docs
 *  „Netlist-Generator" → „Mehrfehler-Sammlung (Task 39)"). */
export type NetlistResult = { ok: true; netlist: string } | { ok: false; errors: string[] };

/** Union-Find over world-coordinate points (key `x:y`, exact/integer). */
class UnionFind {
  private parent = new Map<string, string>();

  /** Unknown points are their own root (otherwise `find` loops forever). */
  private ensure(p: string): void {
    if (!this.parent.has(p)) this.parent.set(p, p);
  }

  find(p: string): string {
    this.ensure(p);
    let root = p;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root) ?? root;
    }
    // Path compression.
    let cur = p;
    while (cur !== root) {
      const next = this.parent.get(cur) ?? cur;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  union(a: string, b: string): void {
    this.ensure(a);
    this.ensure(b);
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

/** Point key of a world coordinate. */
function pointKey(x: number, y: number): string {
  return `${x}:${y}`;
}

/**
 * Is `(px,py)` on the wire path? The wire is one polyline
 * `(x1,y1) → via… → (x2,y2)` (`via` elbows only from symbol-drag
 * rerouting); each segment is tested like a straight wire —
 * axis-parallel: point on the segment (incl. ends); diagonal (LTspice
 * produces none): ends only.
 */
function pointOnWire(px: number, py: number, w: Wire): boolean {
  const pts = wirePoints(w);
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (a.x === b.x) {
      if (px === a.x && py >= Math.min(a.y, b.y) && py <= Math.max(a.y, b.y)) {
        return true;
      }
    } else if (a.y === b.y) {
      if (py === a.y && px >= Math.min(a.x, b.x) && px <= Math.max(a.x, b.x)) {
        return true;
      }
    } else if ((px === a.x && py === a.y) || (px === b.x && py === b.y)) {
      return true;
    }
  }
  return false;
}

/** InstName attribute of the instance (empty if not present). */
function instOf(s: Symbol): string {
  return s.attributes['InstName'] ?? '';
}

/** First non-empty (trimmed) of the passed strings, else `''`. */
function firstNonEmpty(...values: Array<string | undefined>): string {
  for (const v of values) {
    const t = (v ?? '').trim();
    if (t !== '') return t;
  }
  return '';
}

/** Fallback extensions when an include name has none (docs „Netlist-Generator"). */
const MODEL_EXT_FALLBACKS = ['.lib', '.sub', '.mod', '.cir'];

/**
 * Include directive → file name, else `null` (docs „Netlist-Generator"
 * → „Include-Einbindung"): first token `.include`/`.inc`/`.lib`
 * (case-insensitive), remainder = file name; surrounding quotes
 * (`"`/`'`) are stripped for the lookup.
 */
function includeFilename(directive: string): string | null {
  const trimmed = directive.trim();
  const tokens = trimmed.split(/\s+/);
  const first = (tokens[0] ?? '').toLowerCase();
  if (first !== '.include' && first !== '.inc' && first !== '.lib') return null;
  const rest = trimmed.slice(tokens[0].length).trim();
  if (rest === '') return null; // no file name → keep the directive verbatim
  const quote = rest[0];
  if (quote === '"' || quote === "'") {
    const end = rest.indexOf(quote, 1);
    if (end > 1) return rest.slice(1, end);
    return null; // unbalanced quote → keep verbatim
  }
  return rest.split(/\s+/)[0];
}

/** Model lookup: lowercased name, extension fallback (docs „Netlist-Generator"). */
function lookupModel(
  models: ReadonlyMap<string, string> | undefined,
  file: string,
): string | undefined {
  if (models === undefined) return undefined;
  const key = file.toLowerCase();
  const direct = models.get(key);
  if (direct !== undefined) return direct;
  if (!key.includes('.')) {
    for (const ext of MODEL_EXT_FALLBACKS) {
      const hit = models.get(key + ext);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

/**
 * Analysis directives rgspice does not support, silently dropped by the
 * generator (docs „Netlist-Generator" → „`.op`-Synthese"): since rgspice
 * S3 (Task 47) `.tran` is supported and passes through like `.param`;
 * only `.ac`/`.dc`/`.noise`/`.tf` remain in the drop-set. Compared
 * case-insensitively.
 */
const UNSUPPORTED_ANALYSES = new Set(['.ac', '.dc', '.noise', '.tf']);

/**
 * Subcircuit deduplication (docs „Netlist-Generator" → „Subckt-Deduplizierung"):
 * discards `.subckt` blocks whose name has already appeared — first definition wins.
 * A block spans from the `.subckt` line to the corresponding `.ends` (inclusive);
 * nested blocks are handled via a depth counter. Keyword matching
 * (`.subckt`/`.ends`) is case-insensitive (rgspice's `eq_ignore_ascii_case`);
 * subckt names are compared case-sensitively (rgspice uses a case-sensitive
 * HashMap on verbatim names) and kept as-is.
 */
function dedupeSubckts(directives: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  let skipDepth = 0;
  for (const d of directives) {
    const tokens = d.split(/\s+/);
    const kw = (tokens[0] ?? '').toLowerCase();
    if (skipDepth > 0) {
      if (kw === '.subckt') skipDepth += 1;
      else if (kw === '.ends') skipDepth -= 1;
      continue; // discard all lines inside the duplicate block
    }
    if (kw === '.subckt') {
      const name = tokens[1] ?? '';
      if (seen.has(name)) {
        skipDepth = 1; // discard from this line to the corresponding `.ends` (inclusive)
        continue;
      }
      seen.add(name);
    }
    kept.push(d);
  }
  return kept;
}

/**
 * LTspice end-of-line comment stripping (docs „Netlist-Generator" →
 * „Kommentar-Stripping"): LTspice treats `;` anywhere in a line as the
 * start of a comment; rgspice only knows `*` comment lines and splits `;`
 * in `.param` lines into pairs — inline comments would break parsing.
 * Everything from the first `;` **outside** a `"`-quoted string is
 * removed (quoted `;`, e. g. in `.param X="a;b"`, is preserved); an
 * unterminated quote protects the rest of the line.
 *
 * Shared with `block-extract.ts` (docs „Hierarchie (Block-Symbole)"
 * → „Körper": `;` stripping as in the generator).
 */
export function stripSpiceComment(line: string): string {
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ';' && !inQuotes) return line.slice(0, i);
  }
  return line;
}

/**
 * Does the model file content define `.subckt <name>`? Keyword match is
 * case-insensitive (rgspice's `eq_ignore_ascii_case`), the subckt name is
 * compared case-sensitively verbatim (rgspice's case-sensitive `HashMap`);
 * `*`- and `;`-comment lines are skipped (docs „Netlist-Generator" →
 * „Subckt-Auflösung aus Modellen").
 */
function definesSubckt(content: string, name: string): boolean {
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('*') || line.startsWith(';')) continue;
    const tokens = line.split(/\s+/);
    if ((tokens[0] ?? '').toLowerCase() !== '.subckt') continue;
    if (tokens[1] === name) return true;
  }
  return false;
}

/**
 * Pin order for synthesized lines (Task 34): stable
 * sorting by numeric `SpiceOrder` (LTspice pin order).
 * If a pin has no valid numeric value (missing/empty/
 * non-numeric) → fallback to the order of the pin array.
 *
 * Shared with `block-extract.ts` (docs „Hierarchie (Block-Symbole)"
 * → „Ports": same order as the synthesis).
 */
export function pinOrder(pins: AsyPin[]): number[] {
  const orders = pins.map((p) => {
    const raw = p.properties['SpiceOrder'];
    if (raw === undefined || raw.trim() === '') return NaN;
    const n = Number(raw.trim());
    return Number.isFinite(n) ? n : NaN;
  });
  if (orders.some(Number.isNaN)) {
    return pins.map((_, i) => i);
  }
  return pins.map((_, i) => i).sort((a, b) => orders[a] - orders[b]);
}

/**
 * Shared net machinery (docs „Hierarchie (Block-Symbole)"): Union-Find
 * over exact world coordinates (wires, FLAGs, BUSTAPs), FLAG net names
 * (first FLAG wins conflicts) and auto-numbering of unlabeled nets
 * (first-use order of the component lines). Used by `generateNetlist`
 * and `block-extract.ts`.
 */
export interface Nets {
  /** Net name of a world coordinate (unlabeled → auto-numbered). */
  nameAt(x: number, y: number): string;
  /**
   * Net name for a measurement point (DATAFLAG; Bugfix 2026-12-07, docs
   * „Ergebnis-Darstellung auf dem Plan"): if a wire segment contains the
   * point (`pointOnWire`), the net of that segment (its endpoints are
   * unioned); otherwise like `nameAt` (isolated point → auto-numbered).
   * The union-find connectivity itself is unchanged — a pin in the middle
   * of a wire stays disconnected without a BUSTAP.
   */
  nameAtPoint(x: number, y: number): string;
  /** Sanitized FLAG net names (AST order, first FLAG wins conflicts). */
  readonly flagNames: string[];
}

/**
 * Maps characters outside rgspice's legal node-name set
 * `[A-Za-z0-9_.]` to `_` + hex code point (injective; e. g. `+` →
 * `_2b`, `-` → `_2d`, `+5V` → `_2b5V`). LTspice keeps illegal
 * characters verbatim as net names (verified via `-netlist` probe),
 * but rgspice rejects them — legal characters pass through unchanged.
 * Docs „Netlist-Generator" → Net-Namen. Shared with `block-extract.ts`
 * (docs „Hierarchie (Block-Symbole)" → Ports).
 */
export function sanitizeNetName(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (/[A-Za-z0-9_.]/.test(ch)) {
      out += ch;
    } else {
      const cp = raw.codePointAt(i);
      out += cp === undefined ? '_' : `_${cp.toString(16).padStart(2, '0')}`;
    }
  }
  return out;
}

/** Builds the net machinery from a schematic (docs „Netlist-Generator"). */
export function netsFromAst(ast: Schematic): Nets {
  const uf = new UnionFind();
  for (const w of ast.wires) {
    uf.union(pointKey(w.x1, w.y1), pointKey(w.x2, w.y2));
  }
  const attach = (x: number, y: number): void => {
    const k = pointKey(x, y);
    for (const w of ast.wires) {
      if (pointOnWire(x, y, w)) {
        uf.union(k, pointKey(w.x1, w.y1));
        break;
      }
    }
  };
  for (const f of ast.flags) attach(f.x, f.y);
  for (const b of ast.bustaps) attach(b.x, b.y);

  // --- Net names from FLAGs (same-name flags union, LTspice-style) ------
  // Flags with the same trimmed name are the same net even when their
  // wires are physically disconnected (docs „Netlist-Generator" →
  // „Net-Namen"): union all flag points of one name BEFORE naming.
  const firstPointByName = new Map<string, string>();
  for (const f of ast.flags) {
    const trimmed = f.name.trim();
    if (trimmed === '') continue;
    const k = pointKey(f.x, f.y);
    const first = firstPointByName.get(trimmed);
    if (first === undefined) firstPointByName.set(trimmed, k);
    else uf.union(first, k);
  }
  const nameToRoot = new Map<string, string>();
  const rootToName = new Map<string, string>();
  const flagNames: string[] = [];
  for (const f of ast.flags) {
    const root = uf.find(pointKey(f.x, f.y));
    const trimmed = f.name.trim();
    if (trimmed === '') continue;
    const sanitized = sanitizeNetName(trimmed);
    // Remaining conflict: different RAW names mapping to the same
    // sanitized name → first FLAG (AST order) wins, later root gets an
    // auto number. Same raw names already share one root above.
    if (rootToName.has(root) || nameToRoot.has(sanitized)) continue;
    nameToRoot.set(sanitized, root);
    rootToName.set(root, sanitized);
    flagNames.push(sanitized);
  }

  // --- Deterministic auto numbers for unlabeled nets --------------------
  // Collect all roots that have points (from wires, flags, bustaps)
  // and assign numbers in AST order (not geometric order) to match
  // the old UI numbering which was closer to LTspice's scheme.
  const rootOrder: string[] = [];
  const seenRoots = new Set<string>();
  
  // Process wires in AST order
  for (const w of ast.wires) {
    const root1 = uf.find(pointKey(w.x1, w.y1));
    const root2 = uf.find(pointKey(w.x2, w.y2));
    if (!seenRoots.has(root1)) {
      seenRoots.add(root1);
      rootOrder.push(root1);
    }
    if (!seenRoots.has(root2)) {
      seenRoots.add(root2);
      rootOrder.push(root2);
    }
  }
  
  // Process flags in AST order
  for (const f of ast.flags) {
    const root = uf.find(pointKey(f.x, f.y));
    if (!seenRoots.has(root)) {
      seenRoots.add(root);
      rootOrder.push(root);
    }
  }
  
  // Process bustaps in AST order
  for (const b of ast.bustaps) {
    const root = uf.find(pointKey(b.x, b.y));
    if (!seenRoots.has(root)) {
      seenRoots.add(root);
      rootOrder.push(root);
    }
  }

  // Assign numbers in AST order
  const used = new Set<string>(nameToRoot.keys());
  used.add('0');
  let next = 1;
  const auto = new Map<string, string>();
  for (const root of rootOrder) {
    // Skip roots that already have a name from flags
    if (rootToName.has(root)) continue;
    
    while (used.has(String(next))) next += 1;
    const num = String(next);
    used.add(num);
    auto.set(root, num);
  }

  // Fallback for nets without points (isolated pins) - use lazy numbering
  const nameFor = (root: string): string => {
    const named = rootToName.get(root);
    if (named !== undefined) return named;
    const cached = auto.get(root);
    if (cached !== undefined) return cached;
    // Fallback: isolated pin net, use lazy numbering
    while (used.has(String(next))) next += 1;
    const num = String(next);
    used.add(num);
    auto.set(root, num);
    return num;
  };

  return {
    nameAt: (x: number, y: number): string => nameFor(uf.find(pointKey(x, y))),
    nameAtPoint: (x: number, y: number): string => {
      for (const w of ast.wires) {
        if (pointOnWire(x, y, w)) return nameFor(uf.find(pointKey(w.x1, w.y1)));
      }
      return nameFor(uf.find(pointKey(x, y)));
    },
    flagNames,
  };
}

/** Component-lines result: emitted lines + referenced subckt names,
 *  or the collected error messages (Task 39, docs „Netlist-Generator"
 *  → „Mehrfehler-Sammlung (Task 39)"). */
export type ComponentLinesResult =
  | { ok: true; lines: string[]; referenced: Set<string> }
  | { ok: false; errors: string[] };

/**
 * Emits the component lines of a schematic in AST order (docs
 * „Netlist-Generator": `SpiceLine` attribute → `.asy` fallback, first
 * `?` → InstName, parameter-only lines, synthesis). Shared by
 * `generateNetlist` and `block-extract.ts` (docs „Hierarchie
 * (Block-Symbole)" → „Körper": same rules as „Netlist-Generator").
 * `referenced` collects the subckt names of block-symbol X lines.
 * Errors (Task 39): collected instead of fail-fast — the affected
 * instance line is skipped (no partial line), the loop continues with
 * the next instance; messages unchanged, AST order, deduplicated.
 */
export function emitComponentLines(
  ast: Schematic,
  symbols: ReadonlyMap<string, AsySymbol>,
  nets: Nets,
): ComponentLinesResult {
  const lines: string[] = [];
  const referenced = new Set<string>();
  /** Collected error messages (Task 39); deduplicated, AST order. */
  const errors: string[] = [];
  /** Collect one error (skip the instance line, continue with the next). */
  const fail = (message: string): void => {
    if (!errors.includes(message)) errors.push(message);
  };
  /** Node names of the pins in `pinOrder()` order (synthesis/Task 35). */
  const nodesFor = (inst: Symbol, asy: AsySymbol): string[] =>
    pinOrder(asy.pins).map((k) => {
      const w = toWorld(inst, asy.pins[k].x, asy.pins[k].y);
      return nets.nameAt(w.x, w.y);
    });
  /** Value token (empty if missing/empty in both sources). */
  const valueTokens = (inst: Symbol, asy: AsySymbol): string[] => {
    const value = firstNonEmpty(inst.attributes['Value'], asy.properties['Value']);
    return value === '' ? [] : [value];
  };
  for (const s of ast.symbols) {
    // Library tabs are lowercased (import + session `.asy`);
    // `.asc` `SYMBOL` names are case-sensitive → lookup exact, then
    // lowercased basename (path-qualified names, Bugfix 2026-12-04).
    const asy =
      symbols.get(s.name) ?? symbols.get(symbolLookupKey(s.name).toLowerCase());
    if (asy === undefined) {
      fail(`unresolved symbol "${s.name}" (instance "${instOf(s) || s.name}")`);
      continue;
    }
    if (asy.pins.length === 0) continue; // decorative symbol, no pins
    const spiceLine = s.attributes['SpiceLine'] ?? asy.properties['SpiceLine'];
    if (spiceLine === undefined || spiceLine.trim() === '') {
      // Synthesis (Task 34, LTspice-like): device token + node references
      // (pin order) + Value (missing in both sources → without
      // value token, then SPICE error downstream, no generator error).
      const inst = instOf(s).trim();
      if (inst === '') {
        fail(`SpiceLine requires an InstName for instance (symbol "${s.name}")`);
        continue;
      }
      // Device token from the `.asy` Prefix (Task 37; LTspice ground
      // truth via `-netlist` probe 2026-12-05): the prefix is prepended
      // unconditionally to the verbatim InstName (`V1a` + X → `XV1a`,
      // `X9` → `XX9`). X → subcircuit line (name = Value, `referenced`
      // like the Task-35 block handling); J → JFET line (rgspice R8;
      // divergence from LTspice documented: the only `Prefix J` symbol
      // is the jumper/wire, which LTspice nets together — follow-up);
      // missing/other → InstName verbatim (unchanged).
      const prefix = (asy.properties['Prefix'] ?? '').trim();
      const vt = valueTokens(s, asy);
      if (prefix === 'X') {
        if (vt.length > 0) referenced.add(vt[0]);
        lines.push(['X' + inst, ...nodesFor(s, asy), ...vt].join(' '));
      } else if (prefix === 'J') {
        lines.push(['J' + inst, ...nodesFor(s, asy), ...vt].join(' '));
      } else {
        lines.push([inst, ...nodesFor(s, asy), ...vt].join(' '));
      }
      continue;
    }
    const tokens = spiceLine.trim().split(/\s+/).filter((t) => t !== '');
    let deviceToken = tokens[0];
    if (deviceToken.includes('?')) {
      const inst = instOf(s);
      if (inst === '') {
        fail(`SpiceLine requires an InstName for instance (symbol "${s.name}")`);
        continue;
      }
      // LTspice semantics: the entire first token (e. g. `R?`) is replaced by
      // the instance name (`R1`), not just the `?`.
      deviceToken = inst;
    } else if (deviceToken.includes('=')) {
      // Parameter-only SpiceLine (Task 35): no name entry, the first
      // token is a `key=value` parameter.
      const inst = instOf(s).trim();
      if (inst === '') {
        fail(`SpiceLine requires an InstName for instance (symbol "${s.name}")`);
        continue;
      }
      const nodeNames = nodesFor(s, asy);
      const asyLine = (asy.properties['SpiceLine'] ?? '').trim();
      const isBlock = asyLine !== '' && asyLine.split(/\s+/)[0].includes('=');
      if (isBlock) {
        // Block symbol: X line (subcircuit instance, prefix always `X`).
        // `.subckt` body is resolved from `models` (auto-resolution
        // after the directive phase; docs „Netlist-Generator" →
        // „Subckt-Auflösung aus Modellen") — no match → rgspice
        // `unknown subcircuit` downstream, no generator error.
        const prefix = (asy.properties['Prefix'] ?? '').trim();
        if (prefix === 'X') {
          // Subcircuit name = Value (missing → no name token),
          // tokens verbatim, no `params:`.
          const vt = valueTokens(s, asy);
          if (vt.length > 0) referenced.add(vt[0]);
          lines.push(['X' + inst, ...nodeNames, ...vt, ...tokens].join(' '));
        } else {
          // Subcircuit name = symbol name, `params:` clause: Value first.
          referenced.add(s.name);
          lines.push(
            ['X' + inst, ...nodeNames, s.name, 'params:', ...valueTokens(s, asy), ...tokens].join(' '),
          );
        }
      } else {
        // Not a block symbol: synthesis + appended parameters (Value is
        // not duplicated).
        lines.push([inst, ...nodeNames, ...valueTokens(s, asy), ...tokens].join(' '));
      }
      continue;
    }
    const rest = tokens.slice(1);
    if (rest.length < asy.pins.length) {
      fail(
        `SpiceLine has fewer node references than pins for instance "${
          instOf(s) || deviceToken
        }"`,
      );
      continue;
    }
    const nodeNames = rest.map((t, k) => {
      if (k >= asy.pins.length) return t; // parameters (e. g. value) verbatim
      const p = asy.pins[k];
      const w = toWorld(s, p.x, p.y);
      return nets.nameAt(w.x, w.y);
    });
    lines.push([deviceToken, ...nodeNames].join(' '));
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, lines, referenced };
}

/**
 * Generates the SPICE `.op` netlist for the circuit.
 *
 * - Component lines: `SpiceLine` (attribute → `.asy` fallback), first `?`
 *   → InstName, k-th pin ↔ k-th token after the name entry;
 *   first `=` → parameter-only (Task 35): block symbols → X line
 *   (subcircuit name = `Value` with `Prefix X`, otherwise symbol name +
 *   `params:` clause), otherwise synthesis + appended tokens;
 *   if the line is missing or empty → synthesis (Task 34):
 *   `InstName` + nodes in SpiceOrder order + `Value`
 *   (missing in both sources → without value token, SPICE error downstream).
 * - Connectivity: Union-Find over exact world coordinates
 *   (wire ends, FLAGs, BUSTAPs, pin world coordinates via `toWorld`).
 * - Net names: FLAG `0` = reference; names restricted to `[A-Za-z0-9_.]`;
 *   on conflict the first FLAG wins (AST order);
 *   unlabeled nets auto-numbered (`1`, `2`, …) in
 *   first-use order of the component lines.
 * - `.op`/`.tran` (Task 47): `is_command` TEXTs (without `!`) in AST order;
 *   every directive
 *   line (schematic TEXTs and inlined model content, recursively) loses
 *   everything from the first unquoted `;` (LTspice end-of-line comment;
 *   docs „Netlist-Generator" → „Kommentar-Stripping"), lines empty after
 *   stripping are dropped; unsupported analysis directives (`.ac`/`.dc`/
 *   `.noise`/`.tf`, first token case-insensitive) are silently
 *   dropped (docs „Netlist-Generator" → „`.op`-Synthese"); `.tran`
 *   passes through verbatim (rgspice S3); `K`
 *   mutual-inductance lines pass through verbatim (rgspice R11, task 38); include
 *   directives (`.include`/`.inc`/`.lib`) are expanded inline from
 *   `models` (docs „Simulation (Task 33)" → „Datei-Einbindung");
 *   duplicate `.subckt` blocks are dropped (first definition wins;
 *   docs „Netlist-Generator" → „Subckt-Deduplizierung"); if neither a
 *   `.op` nor a `.tran` directive is present, `.op` is appended
 *   (fallback: no analysis declared → operating point).
 *   X-line subckt names without a `.subckt` definition are resolved from
 *   `models` (first defining file in Map insertion order; docs
 *   „Netlist-Generator" → „Subckt-Auflösung aus Modellen").
 *
 * Every netlist starts with a **title line** (line 1, [NETLIST_TITLE]):
 * LTspice convention — and rgspice (since `fc49474`) drops the first deck
 * line as title unless it is a dot-statement, so without it the first
 * component line would be lost. The schematic name is not available to the
 * pure generator, so the title is fixed.
 */
const NETLIST_TITLE = 'webspice';

export function generateNetlist(
  ast: Schematic,
  symbols: Map<string, AsySymbol>,
  models?: ReadonlyMap<string, string>
): NetlistResult {
  // --- Connectivity + net names (shared machinery, docs „Netlist-Generator")
  const nets = netsFromAst(ast);

  // --- Component lines (AST order; shared emitter) -----------------------
  const comp = emitComponentLines(ast, symbols, nets);
  if (comp.ok === false) return { ok: false, errors: comp.errors };
  const lines = comp.lines;
  /** Subckt names referenced by X lines (auto-resolution from `models`,
   *  docs „Netlist-Generator" → „Subckt-Auflösung aus Modellen"). */
  const referencedSubckts = comp.referenced;

  // --- Directives (is_command TEXTs) + `.op` synthesis ------------------
  // Include directives are expanded inline from `models` (docs
  // „Simulation (Task 33)" → „Datei-Einbindung"); each file at most once
  // per run (cycle/duplicate protection: a repeat include is dropped).
  // No match (or no `models`) → the directive stays verbatim (rgspice
  // `include file not found` downstream).
  const directives: string[] = [];
  const expandedFiles = new Set<string>();
  const emitDirective = (text: string): void => {
    // LTspice `;` end-of-line comments (docs „Netlist-Generator" →
    // „Kommentar-Stripping"): strip before the include lookup and keep
    // the cleaned line; a pure comment line drops out entirely.
    const stripped = stripSpiceComment(text).trim();
    if (stripped === '') return;
    // Unsupported analysis directives are silently dropped (docs
    // „Netlist-Generator" → „`.op`-Synthese"); the check runs here
    // so inlined model-file content goes through the same filter.
    // `.tran` passes through (Task 47); `K` lines pass through verbatim
    // (rgspice R11, task 38).
    const firstToken = (stripped.split(/\s+/)[0] ?? '').toLowerCase();
    if (UNSUPPORTED_ANALYSES.has(firstToken)) return;
    const file = includeFilename(stripped);
    if (file !== null) {
      const key = file.toLowerCase();
      const content = lookupModel(models, file);
      if (content !== undefined) {
        if (expandedFiles.has(key)) return; // already expanded → drop
        expandedFiles.add(key);
        for (const line of content.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (trimmed !== '') emitDirective(trimmed);
        }
        return;
      }
    }
    directives.push(stripped);
  };
  for (const t of ast.texts) {
    if (!t.is_command) continue;
    const d = t.text.replace(/^!/, '').trim();
    if (d !== '') emitDirective(d);
  }

  // --- Subckt auto-resolution from `models` (Bugfix 2026-12-04) ---------
  // X lines reference subckt names (e. g. `pot`, `pot_log`); plans without
  // `.lib` directives never bring a `.subckt` definition into the netlist.
  // For each missing name inline the first model file (Map insertion order
  // = import order) that defines it — docs „Netlist-Generator" →
  // „Subckt-Auflösung aus Modellen". No match (or no `models`) → the name
  // stays undefined (rgspice `unknown subcircuit` downstream).
  if (models !== undefined && referencedSubckts.size > 0) {
    const defined = new Set<string>();
    const collectDefined = (): void => {
      for (const dir of directives) {
        const t0 = dir.split(/\s+/);
        if ((t0[0] ?? '').toLowerCase() === '.subckt') {
          const name = t0[1];
          if (name !== undefined) defined.add(name);
        }
      }
    };
    collectDefined();
    // Repeat until stable: an inlined file may define more missing names.
    for (;;) {
      let resolvedAny = false;
      for (const name of referencedSubckts) {
        if (defined.has(name)) continue;
        for (const [key, content] of models) {
          if (expandedFiles.has(key)) continue; // already inlined or dropped
          if (!definesSubckt(content, name)) continue;
          expandedFiles.add(key);
          for (const line of content.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (trimmed !== '') emitDirective(trimmed);
          }
          collectDefined();
          resolvedAny = true;
          break;
        }
      }
      if (!resolvedAny) break;
    }
  }

  // Dedupe `.subckt` blocks (first definition wins; docs „Netlist-Generator"
  // → „Subckt-Deduplizierung"), before `.op` synthesis.
  const deduped = dedupeSubckts(directives);
  // `.op` synthesis (Task 47): appended only when the schematic declares
  // no analysis at all — a `.tran` directive means a transient run (the
  // user decision: the run executes what the schematic declares, no
  // entry dialog). `.op` + `.tran` both present → both stay in the
  // netlist; rgspice rejects the deck (mutually exclusive), no silent
  // filtering.
  let hasOp = false;
  let hasTran = false;
  for (const d of deduped) {
    const kw = d.split(/\s+/)[0]?.toLowerCase();
    if (kw === '.op') hasOp = true;
    else if (kw === '.tran') hasTran = true;
    if (hasOp && hasTran) break;
  }
  if (!hasOp && !hasTran) deduped.push('.op');

  return { ok: true, netlist: [NETLIST_TITLE, ...lines, ...deduped].join('\n') };
}

/**
 * Whether a netlist declares a transient analysis (Task 47; docs
 * „Netlist-Generator" → „`hasTranDirective`"). Scans the **final**
 * netlist line by line: `;` comments are stripped (same rule as the
 * generator), `*` comment lines are skipped, and the first token of the
 * remaining line is compared case-insensitively against `.tran`.
 * The app root uses this after `generateNetlist()` to decide between
 * the plot window (`.tran`) and the operating point report (`.op`) —
 * directive-based, not result-based (user decision Task 47).
 */
export function hasTranDirective(netlist: string): boolean {
  for (const raw of netlist.split(/\r?\n/)) {
    const line = stripSpiceComment(raw).trim();
    if (line === '' || line.startsWith('*')) continue;
    if ((line.split(/\s+/)[0] ?? '').toLowerCase() === '.tran') return true;
  }
  return false;
}

/** SPICE analysis keywords (Task 54): the directive set
 *  `firstAnalysisLine` scans for. */
const ANALYSIS_KEYWORDS = new Set([
  '.op',
  '.ac',
  '.dc',
  '.tran',
  '.noise',
  '.tf',
  '.sp',
]);

/**
 * First analysis directive line of a netlist (Task 54; docs „Task
 * bar"): the trimmed line whose first token (case-insensitive) is an
 * analysis keyword (`.tran 0 10m` / `.op` / `.ac` / …), `null` when the
 * netlist has none. Same comment rule as `hasTranDirective` (`;`
 * comments stripped, `*` lines skipped). The task bar shows this
 * behind the job label — what was analyzed.
 */
export function firstAnalysisLine(netlist: string): string | null {
  for (const raw of netlist.split(/\r?\n/)) {
    const line = stripSpiceComment(raw).trim();
    if (line === '' || line.startsWith('*')) continue;
    const kw = (line.split(/\s+/)[0] ?? '').toLowerCase();
    if (ANALYSIS_KEYWORDS.has(kw)) return line;
  }
  return null;
}
