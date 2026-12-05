/**
 * Pin direction just in time (Task 36).
 *
 * Pure geometry on the parsed `AsySymbol`: determines for a pin which
 * compass direction the pin line points away from the symbol body.
 * The result is **not** stored (no IDB-/AST-/WASM contract change)
 * — it is computed ad-hoc when it is needed.
 *
 * Rule: the first **axis-parallel** `Line` in `graphics` order whose
 * one endpoint matches the pin position (epsilon 1e-6).
 * Direction = vector from the other endpoint to the pin position:
 * - x component only: `right` (dx > 0) or `left`
 * - y component only: `up` (dy < 0, screen coordinates) or `down`
 * Diagonal lines are ignored; without a matching line → `null`.
 */
import type { AsyPin, AsySymbol } from '../types/ast';

/** Geometric direction of a pin (screen coordinates, y down). */
export type PinDirection = 'up' | 'right' | 'down' | 'left';

/** Tolerance for endpoint matching (parser floating-point numbers). */
const EPSILON = 1e-6;

/**
 * Direction of a single pin of the symbol; `null` if no
 * axis-parallel line ends at the pin position.
 */
export function pinDirection(symbol: AsySymbol, pin: AsyPin): PinDirection | null {
  for (const graphic of symbol.graphics) {
    // Extern tagged enum: only the `Line` variant is of interest.
    if (!('Line' in graphic)) continue;
    const line = graphic.Line;

    const atStart = Math.abs(line.x1 - pin.x) <= EPSILON && Math.abs(line.y1 - pin.y) <= EPSILON;
    const atEnd = Math.abs(line.x2 - pin.x) <= EPSILON && Math.abs(line.y2 - pin.y) <= EPSILON;
    if (!atStart && !atEnd) continue;

    // Vector from the other endpoint to the pin (line points away from the body).
    const dx = pin.x - (atStart ? line.x2 : line.x1);
    const dy = pin.y - (atStart ? line.y2 : line.y1);

    if (Math.abs(dy) <= EPSILON && Math.abs(dx) > EPSILON) {
      return dx > 0 ? 'right' : 'left';
    }
    if (Math.abs(dx) <= EPSILON && Math.abs(dy) > EPSILON) {
      return dy < 0 ? 'up' : 'down';
    }
    // Diagonal line: ignored, check the next line.
  }
  return null;
}

/** Direction for all pins of the symbol (order = `symbol.pins`). */
export function pinDirections(symbol: AsySymbol): Array<PinDirection | null> {
  return symbol.pins.map((pin) => pinDirection(symbol, pin));
}
