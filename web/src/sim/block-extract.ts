/**
 * Block-symbol extraction (docs „Hierarchie (Block-Symbole)"): `.asc`
 * model plans (e. g. `pot_log.asc` from `lib/sim/`) become `.subckt`
 * texts; the `models` Map entry is replaced (IDB untouched — extraction
 * runs per simulation).
 *
 * PURE: no browser globals; the `.asc` parse function is injected by the
 * caller (WASM `parse`). Error messages are **stable English strings**
 * (no i18n; the UI frames them). Rules: docs „Simulation (Task 33)" →
 * „Hierarchie (Block-Symbole)".
 */

import type { AsySymbol, Schematic } from '../types/ast';
import { emitComponentLines, netsFromAst, pinOrder, sanitizeNetName, stripSpiceComment } from './netlist';

/** Extraction result: replaced models map or the collected error
 *  messages (Task 39: all errors, deduplicated; docs „Hierarchie
 *  (Block-Symbole)" → „Mehrfehler-Sammlung"). */
export type BlockExtractResult =
  | { ok: true; models: Map<string, string> }
  | { ok: false; errors: string[] };

/**
 * Parses a raw `.asc` plan text into a `Schematic`; `null` on parse
 * failure (foreign content) → the entry stays unchanged. The caller
 * injects the WASM `parse` (docs „Hierarchie (Block-Symbole)").
 */
export type PlanParser = (raw: string) => Schematic | null;

/**
 * Is the raw model text an `.asc` plan? First non-empty (trimmed) line
 * is `Version 4` (docs „Hierarchie (Block-Symbole)" →
 * „Kandidaten-Erkennung"); anything else → entry unchanged.
 */
function isPlanText(raw: string): boolean {
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    return trimmed === 'Version 4';
  }
  return false;
}

/**
 * Plan base name without extension, lowercased (model key `pot_log.asc`
 * → symbol key `pot_log`; docs „Hierarchie (Block-Symbole)" →
 * „Symbol-Lookup"). The library symbol map keys are lowercased basenames
 * without extension (import convention).
 */
function planBaseName(key: string): string {
  return key.replace(/\.[^.]*$/, '').toLowerCase();
}

/**
 * Internal per-entry outcome of the recursive extraction: success carries
 * no payload (the replaced entry lives in the output map), failure carries
 * the collected error messages (Task 39; the failed entry stays verbatim).
 */
type ExtractOutcome = { ok: true } | { ok: false; errors: string[] };

/**
 * Runs the block-symbol extraction over a models map (docs
 * „Hierarchie (Block-Symbole)"): every `.asc` plan entry with a matching
 * library symbol becomes a `.subckt` text (ports = pin names in
 * `pinOrder()` order, matched case-insensitively against the plan's FLAG
 * labels; body = component lines + child directives without `.op`).
 *
 * Block symbols inside a child plan are expanded recursively (depth
 * first); a cycle → `recursive block '<name>'`. Entries that are no plan
 * (detection or parse failure, no symbol match) stay verbatim. Errors
 * are collected (Task 39): component, pin and recursion errors of every
 * entry, deduplicated; a failed entry stays verbatim, the loop continues.
 */
export function extractBlockSubckts(
  models: ReadonlyMap<string, string>,
  symbols: ReadonlyMap<string, AsySymbol>,
  parsePlan: PlanParser,
): BlockExtractResult {
  const out = new Map(models);
  const processed = new Set<string>();
  // Plan base name (lowercased) → entry key, for the recursion lookup of
  // X-line references (first entry wins, Map insertion order).
  const planKeyByName = new Map<string, string>();
  for (const [key, raw] of models) {
    if (!isPlanText(raw)) continue;
    const name = planBaseName(key);
    if (!planKeyByName.has(name)) planKeyByName.set(name, key);
  }

  const extract = (key: string, raw: string, stack: string[]): ExtractOutcome => {
    const name = planBaseName(key);
    // Recursion guard (docs „Hierarchie (Block-Symbole)" → „Rekursion").
    if (stack.includes(name)) {
      return { ok: false, errors: [`recursive block '${name}'`] };
    }
    const ast = parsePlan(raw);
    if (ast === null) return { ok: true }; // parse failure → unchanged
    const asy = symbols.get(name);
    if (asy === undefined) return { ok: true }; // no symbol → unchanged
    stack.push(name);
    processed.add(key);

    /** Collected errors of this entry (Task 39); the entry stays verbatim. */
    const errors: string[] = [];
    /** Fail this entry: pop the recursion stack, return the collected errors. */
    const fail = (): ExtractOutcome => {
      stack.pop();
      return { ok: false, errors };
    };

    // --- Component lines (shared emitter, docs „Körper") ----------------
    const nets = netsFromAst(ast);
    const comp = emitComponentLines(ast, symbols, nets);
    const compLines: string[] = comp.ok === true ? comp.lines : [];
    const referenced: Set<string> = comp.ok === true ? comp.referenced : new Set();
    if (comp.ok === false) errors.push(...comp.errors);

    // --- Ports: pin names in `pinOrder()` order, matched case-insensitively
    //     against the child plan's SANITIZED FLAG names (`sanitizeNetName`,
    //     docs „Hierarchie (Block-Symbole)" → Ports); the port is the matched
    //     sanitized flag name (rgspice node names are case-sensitive) -------
    const ports: string[] = [];
    const order = pinOrder(asy.pins);
    for (let k = 0; k < order.length; k += 1) {
      const pin = asy.pins[order[k]];
      const pinName = (pin.properties['PinName'] ?? pin.name ?? '').trim();
      if (pinName === '') {
        errors.push(`block subcircuit '${name}' pin ${k + 1} has no name`);
        continue;
      }
      const sanitizedPin = sanitizeNetName(pinName).toLowerCase();
      const matched = nets.flagNames.find((f) => f.toLowerCase() === sanitizedPin);
      if (matched === undefined) {
        errors.push(`block subcircuit '${name}' pin ${k + 1} has no net label '${pinName}'`);
        continue;
      }
      ports.push(matched);
    }

    if (errors.length > 0) return fail();

    // --- Directives: child TEXTs (`is_command`, leading `!` removed,
    //     `;`-stripping like the generator); the child `.op` is dropped
    //     (the outer plan has its own), `!.param` lines stay (docs
    //     „Hierarchie (Block-Symbole)" → „Körper") -----------------------
    const directives: string[] = [];
    for (const t of ast.texts) {
      if (!t.is_command) continue;
      const d = stripSpiceComment(t.text.replace(/^!/, '')).trim();
      if (d === '') continue;
      if ((d.split(/\s+/)[0] ?? '').toLowerCase() === '.op') continue;
      directives.push(d);
    }

    // --- Recursion: X-line references that are block plans themselves
    //     are expanded depth-first (cycle guard via `stack`) ------------
    for (const ref of referenced) {
      const refKey = planKeyByName.get(ref.toLowerCase());
      if (refKey === undefined) continue;
      const refRaw = models.get(refKey);
      if (refRaw === undefined) continue;
      const sub = extract(refKey, refRaw, stack);
      if (sub.ok === false) {
        errors.push(...sub.errors);
        return fail();
      }
    }
    stack.pop();

    const body = [`.subckt ${name} ${ports.join(' ')}`, ...compLines, ...directives, `.ends ${name}`].join(
      '\n',
    );
    out.set(key, body);
    return { ok: true };
  };

  /** Collected across entries (Task 39), deduplicated; a failed entry
   *  stays verbatim, the loop continues with the next entry. */
  const allErrors: string[] = [];
  for (const [key, raw] of models) {
    if (processed.has(key)) continue; // already expanded via recursion
    if (!isPlanText(raw)) continue;
    const result = extract(key, raw, []);
    if (result.ok === false) {
      for (const e of result.errors) {
        if (!allErrors.includes(e)) allErrors.push(e);
      }
    }
  }
  if (allErrors.length > 0) return { ok: false, errors: allErrors };
  return { ok: true, models: out };
}