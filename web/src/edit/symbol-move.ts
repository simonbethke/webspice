/**
 * Symbol drag (Task 59, docs „Symbol drag (Task 59)"): pure logic for
 * moving symbols with their attached wire ends — no browser globals
 * (same rule as `sim/netlist.ts` / `sim/sim-command.ts`).
 *
 * Wire attachment: a wire end belongs to a symbol when it lies within
 * `PIN_TOLERANCE` (LE) of one of the symbol's pin **world positions**
 * (`toWorld`, resolved `.asy` only — unresolved symbols have no pins).
 * Connectivity in the schematic model is pure endpoint coincidence
 * (wire end ↔ wire end / pin), so moving the attached ends keeps every
 * existing connection intact. A wire whose end moved is rerouted
 * **orthogonally** (one elbow, docs „Symbol drag (Task 59)" follow-up
 * 2026-12-13); a wire with both ends attached translates rigidly.
 */
import {
  PIN_TOLERANCE,
  symbolLookupKey,
  toWorld,
  wirePoints,
} from '../render/render';
import { AsySymbol, Schematic, Wire } from '../types/ast';

/** A wire path point. */
interface Pt {
  x: number;
  y: number;
}

/** One attached wire end (`end`: 1 = `(x1,y1)`, 2 = `(x2,y2)`). */
export interface AttachedWireEnd {
  wireIndex: number;
  end: 1 | 2;
}

/** Pin world positions of the listed symbols (resolved `.asy` only). */
function pinsOf(
  ast: Schematic,
  symbols: Map<string, AsySymbol> | undefined,
  symbolIndices: number[]
): Array<{ x: number; y: number }> {
  const pins: Array<{ x: number; y: number }> = [];
  if (symbols === undefined) return pins;
  for (const i of symbolIndices) {
    const s = ast.symbols[i];
    if (s === undefined) continue;
    const asy = symbols.get(symbolLookupKey(s.name).toLowerCase());
    if (asy === undefined) continue;
    for (const p of asy.pins) {
      pins.push(toWorld(s, p.x, p.y));
    }
  }
  return pins;
}

/**
 * Every wire end within `PIN_TOLERANCE` (LE) of any pin of a listed
 * symbol. An end attached to two pins is listed once (all dragged
 * symbols share the same delta, so the attachment is unambiguous).
 */
export function attachedWireEnds(
  ast: Schematic,
  symbols: Map<string, AsySymbol> | undefined,
  symbolIndices: number[]
): AttachedWireEnd[] {
  const pins = pinsOf(ast, symbols, symbolIndices);
  const result: AttachedWireEnd[] = [];
  if (pins.length === 0) return result;
  ast.wires.forEach((w: Wire, wireIndex: number) => {
    const ends: Array<[1 | 2, number, number]> = [
      [1, w.x1, w.y1],
      [2, w.x2, w.y2],
    ];
    for (const [end, x, y] of ends) {
      for (const p of pins) {
        if (Math.hypot(p.x - x, p.y - y) <= PIN_TOLERANCE) {
          result.push({ wireIndex, end });
          break;
        }
      }
    }
  });
  return result;
}

/**
 * Orthogonal rerouting of one wire path (docs „Symbol drag (Task 59)"):
 * the **moved end** goes to `end + (dx, dy)`, the other end stays. The
 * segment at the moved end keeps the wire's **original axis** — a
 * horizontal original → path `M → (F.x, M.y) → F`, a vertical original
 * → `M → (M.x, F.y) → F` (a diagonal original takes the larger-extent
 * axis of the original end span). When the moved and the fixed end
 * align (equal x or y) the wire is straight again (no elbow). One elbow
 * at most; `points` is the original path (`(x1,y1) → via… → (x2,y2)`).
 */
export function rerouteWirePoints(
  points: Array<Pt>,
  movedEnd: 1 | 2,
  dx: number,
  dy: number
): Array<Pt> {
  const P = movedEnd === 1 ? points[0] : points[points.length - 1];
  const F = movedEnd === 1 ? points[points.length - 1] : points[0];
  // Moved end after the delta (the elbow uses its coordinates, so the
  // segment at the moved end stays on the original axis).
  const M: Pt = { x: P.x + dx, y: P.y + dy };
  // Aligned ends → straight (no elbow).
  if (M.x === F.x || M.y === F.y) {
    return movedEnd === 1 ? [M, F] : [F, M];
  }
  // Original axis from the whole-wire span: horizontal when the x span
  // is the larger (or equal) one, else vertical.
  const spanX = Math.abs(points[points.length - 1].x - points[0].x);
  const spanY = Math.abs(points[points.length - 1].y - points[0].y);
  const horizontal = spanX >= spanY;
  const elbow: Pt = horizontal ? { x: F.x, y: M.y } : { x: M.x, y: F.y };
  return movedEnd === 1 ? [M, elbow, F] : [F, elbow, M];
}

/**
 * Move the listed symbols and their attached wire ends by `(dx, dy)` —
 * mutates the AST in place. The attachment is computed **before** the
 * move (pins at their old positions). A wire with **one** attached end
 * is rerouted orthogonally (`rerouteWirePoints` — an existing `via` is
 * rebuilt as the new L-path); a wire with **both** ends attached
 * translates rigidly (all points, `via` included — shape unchanged).
 * Returns the affected wire indices (sorted, unique).
 */
export function moveSymbolsWithWires(
  ast: Schematic,
  symbols: Map<string, AsySymbol> | undefined,
  symbolIndices: number[],
  dx: number,
  dy: number
): { wireIndices: number[] } {
  const ends = attachedWireEnds(ast, symbols, symbolIndices);
  for (const i of symbolIndices) {
    const s = ast.symbols[i];
    if (s === undefined) continue;
    s.x += dx;
    s.y += dy;
  }
  // Group the attached ends per wire.
  const byWire = new Map<number, { end1: boolean; end2: boolean }>();
  for (const { wireIndex, end } of ends) {
    const rec = byWire.get(wireIndex) ?? { end1: false, end2: false };
    if (end === 1) rec.end1 = true;
    else rec.end2 = true;
    byWire.set(wireIndex, rec);
  }
  for (const [wireIndex, rec] of byWire) {
    const w = ast.wires[wireIndex];
    if (w === undefined) continue;
    if (rec.end1 && rec.end2) {
      // Rigid translation: every path point moves, shape unchanged.
      w.x1 += dx;
      w.y1 += dy;
      w.x2 += dx;
      w.y2 += dy;
      if (w.via !== undefined) {
        for (const v of w.via) {
          v.x += dx;
          v.y += dy;
        }
      }
    } else {
      // One attached end → orthogonal reroute.
      const movedEnd: 1 | 2 = rec.end1 ? 1 : 2;
      const pts = rerouteWirePoints(wirePoints(w), movedEnd, dx, dy);
      w.x1 = pts[0].x;
      w.y1 = pts[0].y;
      w.x2 = pts[pts.length - 1].x;
      w.y2 = pts[pts.length - 1].y;
      if (pts.length > 2) {
        w.via = pts.slice(1, -1);
      } else {
        delete w.via;
      }
    }
  }
  return { wireIndices: Array.from(byWire.keys()).sort((a, b) => a - b) };
}