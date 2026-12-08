/**
 * Unit tests for pin direction just in time (Task 36; docs
 * „Nutzer-Symbolbibliothek (Web)“ + „Required test cases“ → „Ab Task 36“).
 *
 * `pin-direction.ts` is pure (no DOM, no I/O) → direct tests with
 * synthetic `AsySymbol`s.
 */

import type { AsyPin, AsySymbol, GraphicPrimitive, LineStyle } from '../types/ast';
import { pinDirection, pinDirections } from './pin-direction';

function line(x1: number, y1: number, x2: number, y2: number, style: LineStyle = 'Normal'): GraphicPrimitive {
  return { Line: { style, x1, y1, x2, y2 } };
}

function symbol(graphics: GraphicPrimitive[], pins: AsyPin[]): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [],
    graphics,
    texts: [],
    pins,
  };
}

function pin(x: number, y: number, name: string): AsyPin {
  return { x, y, justification: 'NONE', offset: 0, name, properties: {} };
}

describe('pin-direction.ts (Task 36)', () => {
  it('right: line ends at the right of the pin (body on the left)', () => {
    const s = symbol([line(50, 50, 100, 50)], [pin(100, 50, '1')]);
    expect(pinDirection(s, s.pins[0])).toBe('right');
  });

  it('left: line ends at the left of the pin (body on the right)', () => {
    const s = symbol([line(100, 50, 50, 50)], [pin(50, 50, '1')]);
    expect(pinDirection(s, s.pins[0])).toBe('left');
  });

  it('up: line ends at the top of the pin (dy < 0, screen coordinates)', () => {
    const s = symbol([line(50, 50, 50, 10)], [pin(50, 10, '1')]);
    expect(pinDirection(s, s.pins[0])).toBe('up');
  });

  it('down: line ends at the bottom of the pin (dy > 0)', () => {
    const s = symbol([line(50, 10, 50, 50)], [pin(50, 50, '1')]);
    expect(pinDirection(s, s.pins[0])).toBe('down');
  });

  it('pin at the start endpoint (x1/y1) of the line: vector from the other endpoint', () => {
    // Pin at x1/y1, line goes right away from the pin → body on the right → 'left'?
    // No: pin at x1, other endpoint x2 > x1 → vector points left.
    const s = symbol([line(50, 50, 100, 50)], [pin(50, 50, '1')]);
    expect(pinDirection(s, s.pins[0])).toBe('left');
  });

  it('diagonal line is ignored → null', () => {
    const s = symbol([line(50, 50, 100, 80)], [pin(100, 80, '1')]);
    expect(pinDirection(s, s.pins[0])).toBeNull();
  });

  it('no line at the pin position → null', () => {
    const s = symbol([line(50, 50, 100, 50)], [pin(7, 7, '1')]);
    expect(pinDirection(s, s.pins[0])).toBeNull();
  });

  it('empty graphics → null', () => {
    const s = symbol([], [pin(50, 50, '1')]);
    expect(pinDirection(s, s.pins[0])).toBeNull();
  });

  it('multiple matching lines: first in graphics order wins', () => {
    const s = symbol([line(50, 50, 100, 50), line(100, 50, 100, 90)], [pin(100, 50, '1')]);
    expect(pinDirection(s, s.pins[0])).toBe('right');
  });

  it('diagonal line before a matching one: the diagonal is skipped', () => {
    const s = symbol([line(120, 80, 100, 50), line(50, 50, 100, 50)], [pin(100, 50, '1')]);
    expect(pinDirection(s, s.pins[0])).toBe('right');
  });

  it('epsilon: endpoint within ~1e-7 distance counts as a hit', () => {
    const s = symbol([line(50, 50, 100 - 1e-7, 50)], [pin(100, 50, '1')]);
    expect(pinDirection(s, s.pins[0])).toBe('right');
  });

  it('epsilon: distance above epsilon is not a hit → null', () => {
    const s = symbol([line(50, 50, 99.999, 50)], [pin(100, 50, '1')]);
    expect(pinDirection(s, s.pins[0])).toBeNull();
  });

  it('non-line primitives (Rectangle/Circle/Arc) are ignored', () => {
    const s = symbol(
      [
        { Rectangle: { style: 'Normal', x1: 50, y1: 50, x2: 100, y2: 50 } },
        { Circle: { style: 'Normal', x1: 50, y1: 50, x2: 100, y2: 50 } },
        { Arc: { style: 'Normal', x1: 50, y1: 50, x2: 100, y2: 50, x3: 60, y3: 60, x4: 70, y4: 70 } },
      ],
      [pin(100, 50, '1')],
    );
    expect(pinDirection(s, s.pins[0])).toBeNull();
  });

  it('pinDirections() returns an array over all pins (order)', () => {
    const s = symbol(
      [
        line(0, 50, 50, 50), // Pin (50,50): right
        line(50, 50, 100, 50), // Pin (100,50): right
        line(50, 50, 50, 0), // Pin (50,0): up
      ],
      [pin(50, 50, 'a'), pin(100, 50, 'b'), pin(50, 0, 'c'), pin(9, 9, 'd')],
    );
    expect(pinDirections(s)).toEqual(['right', 'right', 'up', null]);
  });
});
