/**
 * Unit tests for the DATAFLAG result labels (2026-12-06, docs „Ergebnis-
 * Darstellung auf dem Plan" + „Required test cases" → „Ab 2026-12-06").
 *
 * `dataflag.ts` is PURE (no DOM, no I/O): direct tests with synthetic
 * `extras` lines and expressions.
 */

import {
  dataFlagTextAnchor,
  evalDataFlag,
  formatDataFlagValue,
  parseDataFlags,
} from './dataflag';

describe('parseDataFlags', () => {
  it('extracts {x, y, expr} in file order', () => {
    const flags = parseDataFlags([
      'DATAFLAG 464 320 "round($*10)/10"',
      'DATAFLAG 112 96 "round($)"',
    ]);
    expect(flags).toEqual([
      { x: 464, y: 320, expr: 'round($*10)/10' },
      { x: 112, y: 96, expr: 'round($)' },
    ]);
  });

  it('unquoted expression → rest of the line (spaces kept)', () => {
    expect(parseDataFlags(['DATAFLAG 0 0 $*2'])).toEqual([{ x: 0, y: 0, expr: '$*2' }]);
  });

  it('ignores other extras (IOPIN, WINDOW, comments, defect lines)', () => {
    const flags = parseDataFlags([
      'IOPIN: 160 96',
      'WINDOW 0 24 24 Left 0',
      'DATAFLG 1 2 "x"',
      'DATAFLAG',
      'DATAFLAG 1 2',
      'DATAFLAG a b "x"',
      '  DATAFLAG 8 16 "-$"',
    ]);
    expect(flags).toEqual([{ x: 8, y: 16, expr: '-$' }]);
  });

  it('no DATAFLAG lines → empty list', () => {
    expect(parseDataFlags(['VERSION 4', 'WIRE 0 0 8 0'])).toEqual([]);
    expect(parseDataFlags([])).toEqual([]);
  });
});

describe('evalDataFlag', () => {
  it('round($*10)/10 with $=320.04 → 320', () => {
    expect(evalDataFlag('round($*10)/10', 320.04)).toBe(320);
  });

  it('round($) with $=-15.0 → -15', () => {
    expect(evalDataFlag('round($)', -15)).toBe(-15);
  });

  it('precedence and parentheses', () => {
    expect(evalDataFlag('2+3*4', 0)).toBe(14);
    expect(evalDataFlag('(2+3)*4', 0)).toBe(20);
  });

  it('unary minus', () => {
    expect(evalDataFlag('-$*2', 1.5)).toBe(-3);
  });

  it('min/max with two arguments', () => {
    expect(evalDataFlag('min($,3)', 7)).toBe(3);
    expect(evalDataFlag('max($,3)', 7)).toBe(7);
  });

  it('errors → null', () => {
    expect(evalDataFlag('foo($)', 1)).toBeNull(); // unknown function
    expect(evalDataFlag('2+', 1)).toBeNull(); // syntax error
    expect(evalDataFlag('1/0', 1)).toBeNull(); // division by zero
    expect(evalDataFlag('', 1)).toBeNull(); // empty
    expect(evalDataFlag('sqrt(-1)', 0)).toBeNull(); // non-finite
    expect(evalDataFlag('min($)', 1)).toBeNull(); // wrong arity
  });
});

describe('formatDataFlagValue', () => {
  it('integers stay integers', () => {
    expect(formatDataFlagValue(320)).toBe('320');
    expect(formatDataFlagValue(320.0)).toBe('320');
  });

  it('non-integers: 4 decimals, trailing zeros trimmed', () => {
    expect(formatDataFlagValue(0.123456)).toBe('0.1235');
    expect(formatDataFlagValue(0.5)).toBe('0.5');
    expect(formatDataFlagValue(-2.25)).toBe('-2.25');
  });

  it('non-finite → placeholder', () => {
    expect(formatDataFlagValue(NaN)).toBe('???');
    expect(formatDataFlagValue(Infinity)).toBe('???');
  });
});

describe('dataFlagTextAnchor', () => {
  it('wire only to the right → end (text sits left of the point)', () => {
    expect(dataFlagTextAnchor(100, 100, [{ x1: 100, y1: 100, x2: 160, y2: 100 }])).toBe('end');
    // Wire stored the other way round (point is still the left end).
    expect(dataFlagTextAnchor(100, 100, [{ x1: 160, y1: 100, x2: 100, y2: 100 }])).toBe('end');
  });

  it('wire only to the left → start (text sits right of the point)', () => {
    expect(dataFlagTextAnchor(160, 100, [{ x1: 100, y1: 100, x2: 160, y2: 100 }])).toBe('start');
  });

  it('both horizontal directions → middle', () => {
    const wires = [
      { x1: 100, y1: 100, x2: 60, y2: 100 },
      { x1: 100, y1: 100, x2: 160, y2: 100 },
    ];
    expect(dataFlagTextAnchor(100, 100, wires)).toBe('middle');
  });

  it('vertical wire (either direction) → middle', () => {
    expect(dataFlagTextAnchor(100, 120, [{ x1: 100, y1: 100, x2: 100, y2: 150 }])).toBe('middle');
    expect(dataFlagTextAnchor(100, 120, [{ x1: 100, y1: 150, x2: 100, y2: 100 }])).toBe('middle');
  });

  it('horizontal + vertical at the point → middle', () => {
    const wires = [
      { x1: 100, y1: 100, x2: 160, y2: 100 },
      { x1: 100, y1: 100, x2: 100, y2: 150 },
    ];
    expect(dataFlagTextAnchor(100, 100, wires)).toBe('middle');
  });

  it('no wire / point not on any segment → middle', () => {
    expect(dataFlagTextAnchor(100, 100, [])).toBe('middle');
    // Point off the wire (not collinear) → the wire does not count.
    expect(dataFlagTextAnchor(100, 110, [{ x1: 60, y1: 100, x2: 160, y2: 100 }])).toBe('middle');
    // Point beyond the wire end → not on the segment.
    expect(dataFlagTextAnchor(200, 100, [{ x1: 60, y1: 100, x2: 160, y2: 100 }])).toBe('middle');
  });

  it('degenerate (zero-length) wires are ignored', () => {
    expect(
      dataFlagTextAnchor(100, 100, [
        { x1: 100, y1: 100, x2: 100, y2: 100 },
        { x1: 100, y1: 100, x2: 160, y2: 100 },
      ])
    ).toBe('end');
  });
});