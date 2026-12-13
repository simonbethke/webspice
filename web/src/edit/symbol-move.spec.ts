/**
 * Unit tests — symbol drag logic (Task 59, docs „Symbol drag
 * (Task 59)" + „Required test cases" → „From Task 59").
 *
 * `attachedWireEnds()` / `moveSymbolsWithWires()` are pure (no DOM, no
 * I/O) → direct tests with synthetic ASTs + `AsySymbol`s (same builder
 * style as `sim/netlist.spec.ts`). All symbols are R0, so the pin world
 * position is simply `(s.x + px, s.y + py)` (`toWorld`).
 */

import { AsyPin, AsySymbol, Schematic, Symbol } from '../types/ast';
import {
  attachedWireEnds,
  moveSymbolsWithWires,
  rerouteWirePoints,
} from './symbol-move';

// ---------------------------------------------------------------------------
// Builder helpers (synthetic data)
// ---------------------------------------------------------------------------

function pin(x: number, y: number): AsyPin {
  return { x, y, justification: 'NONE', offset: 0, properties: {} };
}

/** `AsySymbol` with two horizontal pins `(0,0)`, `(50,0)`. */
function hAsy(): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [],
    graphics: [],
    texts: [],
    pins: [pin(0, 0), pin(50, 0)],
  };
}

function sym(name: string, x: number, y: number): Symbol {
  return { name, x, y, orientation: 'R0', attributes: {}, windows: [] };
}

function ast(partial: Partial<Schematic> = {}): Schematic {
  return {
    version: null,
    sheet: null,
    wires: [],
    flags: [],
    bustaps: [],
    symbols: [],
    texts: [],
    graphics: [],
    ...partial,
  };
}

function lib(extra: [string, AsySymbol][] = []): Map<string, AsySymbol> {
  return new Map<string, AsySymbol>([
    ['res', hAsy()],
    ...extra,
  ]);
}

// ---------------------------------------------------------------------------
// attachedWireEnds
// ---------------------------------------------------------------------------

describe('attachedWireEnds', () => {
  it('attaches a wire end within PIN_TOLERANCE of a pin (world)', () => {
    // res at (100, 200): pins at (100,200) and (150,200).
    const a = ast({
      symbols: [sym('res', 100, 200)],
      wires: [{ x1: 100, y1: 200, x2: 60, y2: 200 }],
    });
    expect(attachedWireEnds(a, lib(), [0])).toEqual([{ wireIndex: 0, end: 1 }]);
  });

  it('attaches both ends when both pins belong to the symbol', () => {
    const a = ast({
      symbols: [sym('res', 100, 200)],
      wires: [{ x1: 100, y1: 200, x2: 150, y2: 200 }],
    });
    expect(attachedWireEnds(a, lib(), [0])).toEqual([
      { wireIndex: 0, end: 1 },
      { wireIndex: 0, end: 2 },
    ]);
  });

  it('leaves ends beyond the tolerance unattached', () => {
    const a = ast({
      symbols: [sym('res', 100, 200)],
      // 2 units from the pin (100,200) — PIN_TOLERANCE is 1 (LE).
      wires: [{ x1: 102, y1: 200, x2: 60, y2: 200 }],
    });
    expect(attachedWireEnds(a, lib(), [0])).toEqual([]);
  });

  it('an unresolved symbol contributes no pins', () => {
    const a = ast({
      symbols: [sym('mystery', 100, 200)],
      wires: [{ x1: 100, y1: 200, x2: 150, y2: 200 }],
    });
    // `mystery` is not in the library → no pins → nothing attached.
    expect(attachedWireEnds(a, lib(), [0])).toEqual([]);
    expect(attachedWireEnds(a, undefined, [0])).toEqual([]);
  });

  it('merges the attachments of multiple symbols', () => {
    const a = ast({
      symbols: [sym('res', 0, 0), sym('res', 200, 0)],
      wires: [
        { x1: 0, y1: 0, x2: 200, y2: 0 }, // both ends attached (two symbols)
        { x1: 500, y1: 500, x2: 600, y2: 500 }, // untouched
      ],
    });
    expect(attachedWireEnds(a, lib(), [0, 1])).toEqual([
      { wireIndex: 0, end: 1 },
      { wireIndex: 0, end: 2 },
    ]);
  });

  it('an end attached to two pins is listed once', () => {
    // Two symbols whose pins coincide at (100,200).
    const a = ast({
      symbols: [sym('res', 100, 200), sym('res', 50, 200)],
      wires: [{ x1: 100, y1: 200, x2: 20, y2: 200 }],
    });
    expect(attachedWireEnds(a, lib(), [0, 1])).toEqual([{ wireIndex: 0, end: 1 }]);
  });
});

// ---------------------------------------------------------------------------
// rerouteWirePoints
// ---------------------------------------------------------------------------

describe('rerouteWirePoints', () => {
  it('a horizontal original keeps the horizontal segment at the moved end', () => {
    // P=(0,0) → F=(100,0); move P by (10,20): path P' → (F.x, P'.y) → F.
    expect(rerouteWirePoints([{ x: 0, y: 0 }, { x: 100, y: 0 }], 1, 10, 20)).toEqual([
      { x: 10, y: 20 },
      { x: 100, y: 20 },
      { x: 100, y: 0 },
    ]);
  });

  it('a vertical original keeps the vertical segment at the moved end', () => {
    // End 2 = (0,100) moves by (20,10) → M=(20,110); fixed F=(0,0).
    // Vertical → elbow (M.x, F.y): path F → (M.x, F.y) → M — the
    // segment at the moved end (elbow → M) stays vertical.
    expect(rerouteWirePoints([{ x: 0, y: 0 }, { x: 0, y: 100 }], 2, 20, 10)).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 110 },
    ]);
  });

  it('a diagonal original takes the larger-extent axis (x here)', () => {
    // P=(0,0) → F=(100,40): spanX=100 > spanY=40 → horizontal.
    expect(rerouteWirePoints([{ x: 0, y: 0 }, { x: 100, y: 40 }], 1, 5, 60)).toEqual([
      { x: 5, y: 60 },
      { x: 100, y: 60 },
      { x: 100, y: 40 },
    ]);
  });

  it('a diagonal original takes the larger-extent axis (y here)', () => {
    // P=(0,0) → F=(40,100): spanY=100 > spanX=40 → vertical.
    expect(rerouteWirePoints([{ x: 0, y: 0 }, { x: 40, y: 100 }], 1, 60, 5)).toEqual([
      { x: 60, y: 5 },
      { x: 60, y: 100 },
      { x: 40, y: 100 },
    ]);
  });

  it('aligned ends → straight (no elbow), either end moved', () => {
    // Move (10, 0) keeps y aligned (horizontal); move (0, 20) keeps x.
    expect(
      rerouteWirePoints([{ x: 0, y: 0 }, { x: 100, y: 0 }], 1, 10, 0)
    ).toEqual([{ x: 10, y: 0 }, { x: 100, y: 0 }]);
    expect(
      rerouteWirePoints([{ x: 0, y: 0 }, { x: 0, y: 100 }], 2, 0, 20)
    ).toEqual([{ x: 0, y: 0 }, { x: 0, y: 120 }]);
  });
});

// ---------------------------------------------------------------------------
// moveSymbolsWithWires
// ---------------------------------------------------------------------------

describe('moveSymbolsWithWires', () => {
  it('moves the listed symbols and reroutes their attached wire orthogonally', () => {
    const a = ast({
      symbols: [sym('res', 100, 200)],
      wires: [{ x1: 100, y1: 200, x2: 60, y2: 200 }],
    });
    const res = moveSymbolsWithWires(a, lib(), [0], 10, -5);
    expect(a.symbols[0].x).toBe(110);
    expect(a.symbols[0].y).toBe(195);
    // Horizontal original → elbow (F.x, M.y); the free end stays.
    expect(a.wires[0]).toEqual({
      x1: 110,
      y1: 195,
      x2: 60,
      y2: 200,
      via: [{ x: 60, y: 195 }],
    });
    expect(res.wireIndices).toEqual([0]);
  });

  it('a wire with both ends attached moves rigidly', () => {
    const a = ast({
      symbols: [sym('res', 100, 200)],
      wires: [{ x1: 100, y1: 200, x2: 150, y2: 200 }],
    });
    moveSymbolsWithWires(a, lib(), [0], 7, 3);
    expect(a.wires[0]).toEqual({ x1: 107, y1: 203, x2: 157, y2: 203 });
  });

  it('a rigid wire translates its `via` too (shape unchanged)', () => {
    const a = ast({
      symbols: [sym('res', 100, 200)],
      wires: [
        {
          x1: 100,
          y1: 200,
          x2: 150,
          y2: 200,
          via: [{ x: 150, y: 180 }],
        },
      ],
    });
    moveSymbolsWithWires(a, lib(), [0], 7, 3);
    expect(a.wires[0]).toEqual({
      x1: 107,
      y1: 203,
      x2: 157,
      y2: 203,
      via: [{ x: 157, y: 183 }],
    });
  });

  it('a one-ended wire rebuilds an existing `via` as the new L-path', () => {
    const a = ast({
      symbols: [sym('res', 100, 200)],
      // Stale elbow from an earlier drag: the reroute replaces it.
      wires: [
        {
          x1: 100,
          y1: 200,
          x2: 60,
          y2: 200,
          via: [{ x: 80, y: 150 }],
        },
      ],
    });
    moveSymbolsWithWires(a, lib(), [0], 10, 0);
    // M=(110,200) aligns with F=(60,200) on y → straight, no elbow.
    expect(a.wires[0]).toEqual({ x1: 110, y1: 200, x2: 60, y2: 200 });
    expect(a.wires[0].via).toBeUndefined();
  });

  it('unattached ends stay put', () => {
    const a = ast({
      symbols: [sym('res', 100, 200)],
      // End 1 is 2 units from the pin (beyond tolerance) → unattached;
      // end 2 sits exactly on the pin.
      wires: [{ x1: 102, y1: 200, x2: 100, y2: 200 }],
    });
    const res = moveSymbolsWithWires(a, lib(), [0], 10, 0);
    expect(a.wires[0]).toEqual({ x1: 102, y1: 200, x2: 110, y2: 200 });
    expect(res.wireIndices).toEqual([0]);
  });

  it('the attachment is computed before the move', () => {
    // The end sits on the pin at the OLD position; after a large move the
    // end still follows (the pins no longer coincide afterwards).
    const a = ast({
      symbols: [sym('res', 0, 0)],
      wires: [{ x1: 0, y1: 0, x2: -40, y2: 0 }],
    });
    moveSymbolsWithWires(a, lib(), [0], 100, 100);
    expect(a.wires[0]).toEqual({
      x1: 100,
      y1: 100,
      x2: -40,
      y2: 0,
      via: [{ x: -40, y: 100 }],
    });
  });

  it('moves only the listed symbols (multi-selection shares the delta)', () => {
    const a = ast({
      symbols: [sym('res', 0, 0), sym('res', 200, 0), sym('res', 400, 0)],
      wires: [{ x1: 0, y1: 0, x2: 200, y2: 0 }],
    });
    const res = moveSymbolsWithWires(a, lib(), [0, 2], 5, 5);
    expect(a.symbols[0]).toMatchObject({ x: 5, y: 5 });
    expect(a.symbols[1]).toMatchObject({ x: 200, y: 0 }); // not listed
    expect(a.symbols[2]).toMatchObject({ x: 405, y: 5 });
    expect(a.wires[0]).toEqual({
      x1: 5,
      y1: 5,
      x2: 200,
      y2: 0,
      via: [{ x: 200, y: 5 }],
    });
    expect(res.wireIndices).toEqual([0]);
  });

  it('returns sorted unique wire indices', () => {
    const a = ast({
      symbols: [sym('res', 0, 0), sym('res', 200, 0)],
      wires: [
        { x1: 300, y1: 300, x2: 200, y2: 0 }, // end 2 attached (symbol 1)
        { x1: 0, y1: 0, x2: 500, y2: 500 }, // end 1 attached (symbol 0)
        { x1: 10, y1: 10, x2: 20, y2: 20 }, // untouched
      ],
    });
    const res = moveSymbolsWithWires(a, lib(), [0, 1], 1, 1);
    expect(res.wireIndices).toEqual([0, 1]);
  });

  it('an unresolved symbol moves without any wire following', () => {
    const a = ast({
      symbols: [sym('mystery', 100, 200)],
      wires: [{ x1: 100, y1: 200, x2: 60, y2: 200 }],
    });
    const res = moveSymbolsWithWires(a, lib(), [0], 10, 10);
    expect(a.symbols[0]).toMatchObject({ x: 110, y: 210 });
    expect(a.wires[0]).toEqual({ x1: 100, y1: 200, x2: 60, y2: 200 });
    expect(res.wireIndices).toEqual([]);
  });
});