/**
 * Unit tests netlist generator (Task 33, docs "Simulation (Task 33)" →
 * "Netlist generator" + "Required test cases" → "From Task 33 on").
 *
 * `generateNetlist()` is pure (no DOM, no I/O) → direct tests with
 * synthetic ASTs + `AsySymbol`s. Library tabs are lowercased
 * (import convention), as in the viewer.
 */

import { AsyPin, AsySymbol, Orientation, Schematic, Symbol, TextDirective } from '../types/ast';
import { firstAnalysisLine, generateNetlist, hasTranDirective, NetlistResult, netsFromAst, sanitizeNetName } from './netlist';

// ---------------------------------------------------------------------------
// Builder helpers (synthetic data)
// ---------------------------------------------------------------------------

function pin(x: number, y: number, properties: Record<string, string> = {}): AsyPin {
  return { x, y, justification: 'NONE', offset: 0, properties };
}

/** `AsySymbol` with two horizontal pins `(0,0)`, `(50,0)` (R geometry). */
function hAsy(properties: Record<string, string> = {}): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties,
    windows: [],
    graphics: [],
    texts: [],
    pins: [pin(0, 0), pin(50, 0)],
  };
}

/** `AsySymbol` with two vertical pins `(0,0)`, `(0,50)` (source geometry). */
function vAsy(properties: Record<string, string> = {}): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties,
    windows: [],
    graphics: [],
    texts: [],
    pins: [pin(0, 0), pin(0, 50)],
  };
}

function sym(
  name: string,
  x: number,
  y: number,
  orientation: Orientation,
  attributes: Record<string, string> = {},
): Symbol {
  return { name, x, y, orientation, attributes, windows: [] };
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

function cmd(text: string): TextDirective {
  return { x: 0, y: 0, align: 'Left', size: 1, is_command: true, text };
}

/** Library like in the viewer (tabs lowercased). */
function lib(extra: [string, AsySymbol][] = []): Map<string, AsySymbol> {
  return new Map<string, AsySymbol>([
    ['res', hAsy({ SpiceLine: 'R? 0 0 1k' })],
    ['volt', vAsy({ SpiceLine: 'V? 0 0 5' })],
    ...extra,
  ]);
}

/** Reference circuit `V1 1 0 5` + `R1 1 0 1k` (Task-33 reference case). */
function reference(): Schematic {
  return ast({
    wires: [
      { x1: 100, y1: 100, x2: 100, y2: 150 },
      { x1: 150, y1: 100, x2: 150, y2: 200 },
      { x1: 150, y1: 200, x2: 100, y2: 200 },
    ],
    flags: [
      { x: 100, y: 120, name: '1' },
      { x: 120, y: 200, name: '0' },
    ],
    symbols: [
      sym('volt', 100, 150, 'R0', { InstName: 'V1', SpiceLine: 'V? 0 0 5' }),
      sym('res', 100, 100, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' }),
    ],
  });
}

/** Single resistor between FLAG `1` (left pin) and FLAG `0` (right pin). */
function singleRes(
  symbolName = 'res',
  attributes: Record<string, string> = { InstName: 'R1', SpiceLine: 'R? 0 0 1k' },
): Schematic {
  return ast({
    flags: [
      { x: 100, y: 100, name: '1' },
      { x: 150, y: 100, name: '0' },
    ],
    symbols: [sym(symbolName, 100, 100, 'R0', attributes)],
  });
}

function expectOk(r: NetlistResult): string {
  expect(r.ok).toBe(true);
  return r.ok ? r.netlist : '';
}

function expectErr(r: NetlistResult): string[] {
  expect(r.ok).toBe(false);
  return r.ok === true ? [] : r.errors;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('netlist.ts (Task 33)', () => {
  describe('Reference circuit (V/R)', () => {
    it('component lines in AST order, correct node names, `0` = reference, `.op` appended', () => {
      const nl = expectOk(generateNetlist(reference(), lib()));
      expect(nl).toBe('webspice\nV1 1 0 5\nR1 1 0 1k\n.op');
    });

    it('unlabeled nets auto-numbered (first use at the V line → `2`)', () => {
      const astRef = reference();
      astRef.flags = [{ x: 100, y: 120, name: '1' }];
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl).toBe('webspice\nV1 1 2 5\nR1 1 2 1k\n.op');
    });

    it('FLAG on wire segment names the net (FLAG `1` at (100,120) on the vertical)', () => {
      // Already covered by the reference case: both component pins on the
      // wired segment carry the name of the FLAG that lies on the segment.
      const nl = expectOk(generateNetlist(reference(), lib()));
      expect(nl).toContain('V1 1 0 5');
      expect(nl).toContain('R1 1 0 1k');
    });
  });

  describe('.op synthesis', () => {
    it('no `!` TEXTs → `.op` is appended', () => {
      const nl = expectOk(generateNetlist(singleRes(), lib()));
      expect(nl.split('\n')).toEqual(['webspice', 'R1 1 0 1k', '.op']);
    });

    it('existing `!.op` → not duplicated', () => {
      const astRef = singleRes();
      astRef.texts = [cmd('!.op')];
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl.split('\n').filter((l) => l === '.op')).toEqual(['.op']);
      expect(nl).toBe('webspice\nR1 1 0 1k\n.op');
    });

    it('`!.tran 0 1m` → passes through (Task 47), no `.op` appended', () => {
      const astRef = singleRes();
      astRef.texts = [cmd('!.tran 0 1m')];
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl).toBe('webspice\nR1 1 0 1k\n.tran 0 1m');
    });

    it('non-command TEXT is ignored', () => {
      const astRef = singleRes();
      astRef.texts = [{ x: 0, y: 0, align: 'Left', size: 1, is_command: false, text: '.op' }];
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl).toBe('webspice\nR1 1 0 1k\n.op');
    });
  });

  describe('Analysis filter (K lines pass through, Task 38)', () => {
    function withTexts(texts: TextDirective[]): Schematic {
      const a = singleRes();
      a.texts = texts;
      return a;
    }

    it('.ac/.dc/.noise/.tf directives are discarded, `.op` appended', () => {
      const nl = expectOk(
        generateNetlist(
          withTexts([cmd('!.ac 1 100'), cmd('!.dc V1 0 5'), cmd('!.noise V1'), cmd('!.tf V1')]),
          lib(),
        ),
      );
      expect(nl).toBe('webspice\nR1 1 0 1k\n.op');
    });

    it('filter is case-insensitive (`.Ac` dropped); `.TRAN` passes through (Task 47)', () => {
      const nl = expectOk(
        generateNetlist(withTexts([cmd('!.TRAN 0 1m'), cmd('!.Ac 1 100')]), lib()),
      );
      expect(nl).toBe('webspice\nR1 1 0 1k\n.TRAN 0 1m');
    });

    it('non-analysis directives stay untouched (`.param`, `.op`, unresolvable include)', () => {
      const nl = expectOk(
        generateNetlist(
          withTexts([cmd('!.param X=5'), cmd('!.op'), cmd('!.inc missing.lib')]),
          lib(),
        ),
      );
      expect(nl).toBe('webspice\nR1 1 0 1k\n.param X=5\n.op\n.inc missing.lib');
    });

    it('`K` lines pass through (rgspice R11, Task 38), bare `k` too', () => {
      const nl = expectOk(
        generateNetlist(withTexts([cmd('!K1 L1 L2 1'), cmd('!k2 L1 L2 1')]), lib()),
      );
      expect(nl).toBe('webspice\nR1 1 0 1k\nK1 L1 L2 1\nk2 L1 L2 1\n.op');
      const bare = expectOk(generateNetlist(withTexts([cmd('!k')]), lib()));
      expect(bare).toBe('webspice\nR1 1 0 1k\nk\n.op');
    });

    it('analysis filter applies to embedded model file contents, `K` and `.tran` pass through (Task 47)', () => {
      const m = new Map([['m.lib', '.tran 0 1m\nK1 L1 L2 1\n.model N1 NPN']]);
      const nl = expectOk(
        generateNetlist(withTexts([cmd('!.lib m.lib')]), lib(), m),
      );
      expect(nl).toBe('webspice\nR1 1 0 1k\n.tran 0 1m\nK1 L1 L2 1\n.model N1 NPN');
    });
  });

  describe('.tran pass-through + hasTranDirective (Task 47)', () => {
    function withTexts(texts: TextDirective[]): Schematic {
      const a = singleRes();
      a.texts = texts;
      return a;
    }

    it('`.tran` present → no `.op` appended (transient run)', () => {
      const nl = expectOk(
        generateNetlist(withTexts([cmd('!.tran 0 1m 0 1u')]), lib()),
      );
      expect(nl.split('\n')).toEqual(['webspice', 'R1 1 0 1k', '.tran 0 1m 0 1u']);
      expect(hasTranDirective(nl)).toBe(true);
    });

    it('`.op` + `.tran` both present → both stay (rgspice rejects the deck downstream)', () => {
      const nl = expectOk(
        generateNetlist(withTexts([cmd('!.op'), cmd('!.tran 0 1m')]), lib()),
      );
      expect(nl).toBe('webspice\nR1 1 0 1k\n.op\n.tran 0 1m');
      expect(hasTranDirective(nl)).toBe(true);
    });

    it('`.ac`/`.dc`/`.noise`/`.tf` still dropped, `.op` appended (no `.tran`)', () => {
      const nl = expectOk(
        generateNetlist(
          withTexts([cmd('!.ac 1 100'), cmd('!.dc V1 0 5'), cmd('!.noise V1'), cmd('!.tf V1')]),
          lib(),
        ),
      );
      expect(nl).toBe('webspice\nR1 1 0 1k\n.op');
      expect(hasTranDirective(nl)).toBe(false);
    });

    it('`;` comment after a `.tran` directive does not hide it', () => {
      expect(hasTranDirective('R1 1 0 1k\n.tran 0 1m ; transient')).toBe(true);
    });

    it('case-insensitive first token (`.TRAN`)', () => {
      expect(hasTranDirective('.TRAN 0 1m')).toBe(true);
    });

    it('`*` comment lines and empty lines are skipped', () => {
      expect(hasTranDirective('* .tran 0 1m\n\nR1 1 0 1k')).toBe(false);
      expect(hasTranDirective('* header\n.tran 0 1m')).toBe(true);
    });

    it('no `.tran` → false (empty netlist, `.op`-only netlist)', () => {
      expect(hasTranDirective('')).toBe(false);
      expect(hasTranDirective('R1 1 0 1k\n.op')).toBe(false);
    });
  });

  describe('firstAnalysisLine (Task 54)', () => {
    it('returns the first analysis directive line (trimmed)', () => {
      expect(firstAnalysisLine('webspice\nR1 1 0 1k\n.tran 0 10m')).toBe('.tran 0 10m');
      expect(firstAnalysisLine('* header\nV1 1 0 5\n.op')).toBe('.op');
    });

    it('`.op` synthesis never appears via the helper — job netlists only', () => {
      // `generateNetlist` appends `.op` to the netlist text, but the
      // helper reads the lines as given; a netlist without a directive
      // line yields null.
      expect(firstAnalysisLine('webspice\nR1 1 0 1k')).toBeNull();
      expect(firstAnalysisLine('')).toBeNull();
    });

    it('case-insensitive keyword + `;` comment stripped', () => {
      expect(firstAnalysisLine('.TRAN 0 1m ; transient')).toBe('.TRAN 0 1m');
      expect(firstAnalysisLine('R1 1 0 1k\n.AC dec 10 1 1k')).toBe('.AC dec 10 1 1k');
    });

    it('`*` comment lines and empty lines are skipped', () => {
      expect(firstAnalysisLine('* .tran 0 1m\n\n.op')).toBe('.op');
      expect(firstAnalysisLine('* .tran 0 1m')).toBeNull();
    });

    it('first match wins (`.dc` before `.tran`)', () => {
      expect(firstAnalysisLine('.dc V1 0 5\n.tran 0 1m')).toBe('.dc V1 0 5');
    });
  });

  describe('SpiceLine', () => {
    it('`?` + InstName → substitution of the first `?`', () => {
      const astRef = singleRes();
      astRef.symbols[0].attributes = { InstName: 'R7', SpiceLine: 'R? 0 0 1k' };
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl.split('\n')[1]).toBe('R7 1 0 1k');
    });

    it('`?` without InstName attribute → error', () => {
      const astRef = singleRes('res', { SpiceLine: 'R? 0 0 1k' });
      const errors = expectErr(generateNetlist(astRef, lib()));
      expect(errors).toEqual(['SpiceLine requires an InstName for instance (symbol "res")']);
    });

    it('no `?` → line unchanged (names stay, node tokens are mapped)', () => {
      const astRef = singleRes('res', { SpiceLine: 'R4 0 0 2k' });
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl.split('\n')[1]).toBe('R4 1 0 2k');
    });

    it('fallback: `.asy` property `SpiceLine` is used when the attribute is missing', () => {
      const astRef = singleRes('res', { InstName: 'R1' });
      const nl = expectOk(generateNetlist(astRef, lib())); // lib: res has `R? 0 0 1k` as property
      expect(nl.split('\n')[1]).toBe('R1 1 0 1k');
    });

    it('attribute takes precedence over the `.asy` property', () => {
      const astRef = singleRes('res', { InstName: 'R1', SpiceLine: 'R1 0 0 1k' });
      const symbols = new Map<string, AsySymbol>([['res', hAsy({ SpiceLine: 'RX 0 0 9' })]]);
      const nl = expectOk(generateNetlist(astRef, symbols));
      expect(nl.split('\n')[1]).toBe('R1 1 0 1k');
    });

    it('fewer node tokens (after the name entry) than pins → error', () => {
      const astRef = singleRes('res', { InstName: 'R1', SpiceLine: 'R1 0' });
      const errors = expectErr(generateNetlist(astRef, lib()));
      expect(errors).toEqual(['SpiceLine has fewer node references than pins for instance "R1"']);
    });

    it('parameters after the pin tokens stay verbatim (`5` in `V1 1 0 5`)', () => {
      const nl = expectOk(generateNetlist(reference(), lib()));
      expect(nl).toContain('V1 1 0 5');
    });
  });

  describe('SpiceLine synthesis (Task 34: missing/empty SpiceLine)', () => {
    it('InstName + nodes + Value (instance attribute) → synthetic line', () => {
      const astRef = singleRes('res', { InstName: 'R1', Value: '2k' });
      const symbols = new Map<string, AsySymbol>([['res', hAsy()]]);
      const nl = expectOk(generateNetlist(astRef, symbols));
      expect(nl.split('\n')[1]).toBe('R1 1 0 2k');
    });

    it('Value fallback: `.asy` property when the instance attribute is missing', () => {
      const astRef = singleRes('res', { InstName: 'R1' });
      const symbols = new Map<string, AsySymbol>([['res', hAsy({ Value: '5k' })]]);
      const nl = expectOk(generateNetlist(astRef, symbols));
      expect(nl.split('\n')[1]).toBe('R1 1 0 5k');
    });

    it('instance `Value` attribute takes precedence over the `.asy` Value', () => {
      const astRef = singleRes('res', { InstName: 'R1', Value: '2k' });
      const symbols = new Map<string, AsySymbol>([['res', hAsy({ Value: '5k' })]]);
      const nl = expectOk(generateNetlist(astRef, symbols));
      expect(nl.split('\n')[1]).toBe('R1 1 0 2k');
    });

    it('Value missing in both sources → line without value token (no generator error)', () => {
      const astRef = singleRes('res', { InstName: 'R1' });
      const symbols = new Map<string, AsySymbol>([['res', hAsy()]]);
      const nl = expectOk(generateNetlist(astRef, symbols));
      expect(nl.split('\n')[1]).toBe('R1 1 0');
    });

    it('missing InstName in the synthesis path → error (like the `?` case)', () => {
      const astRef = singleRes('res', { Value: '2k' });
      const symbols = new Map<string, AsySymbol>([['res', hAsy()]]);
      const errors = expectErr(generateNetlist(astRef, symbols));
      expect(errors).toEqual(['SpiceLine requires an InstName for instance (symbol "res")']);
    });

    it('nodes in SpiceOrder order (stable sorting by numeric value)', () => {
      const asy: AsySymbol = {
        version: '4',
        symbolType: 'CELL',
        properties: { Value: '3k' },
        windows: [],
        graphics: [],
        texts: [],
        // Pin array: (0,0)=net `1` with order 2, (50,0)=net `0` with order 1
        // → sorted: (50,0) first, then (0,0).
        pins: [pin(0, 0, { SpiceOrder: '2' }), pin(50, 0, { SpiceOrder: '1' })],
      };
      const astRef = singleRes('res', { InstName: 'R1' });
      const nl = expectOk(generateNetlist(astRef, new Map<string, AsySymbol>([['res', asy]])));
      expect(nl.split('\n')[1]).toBe('R1 0 1 3k');
    });

    it('SpiceOrder incomplete (one pin without) → fallback to pin array order', () => {
      const asy: AsySymbol = {
        version: '4',
        symbolType: 'CELL',
        properties: {},
        windows: [],
        graphics: [],
        texts: [],
        pins: [pin(0, 0, { SpiceOrder: '1' }), pin(50, 0)],
      };
      const astRef = singleRes('res', { InstName: 'R1' });
      const nl = expectOk(generateNetlist(astRef, new Map<string, AsySymbol>([['res', asy]])));
      expect(nl.split('\n')[1]).toBe('R1 1 0');
    });

    it('equal SpiceOrder values → stable sorting (array order kept)', () => {
      const asy: AsySymbol = {
        version: '4',
        symbolType: 'CELL',
        properties: {},
        windows: [],
        graphics: [],
        texts: [],
        pins: [pin(0, 0, { SpiceOrder: '1' }), pin(50, 0, { SpiceOrder: '1' })],
      };
      const astRef = singleRes('res', { InstName: 'R1' });
      const nl = expectOk(generateNetlist(astRef, new Map<string, AsySymbol>([['res', asy]])));
      expect(nl.split('\n')[1]).toBe('R1 1 0');
    });

    it('empty SpiceLine attribute (`.asy` without SpiceLine) → synthesis', () => {
      const astRef = singleRes('res', { InstName: 'R1', Value: '2k', SpiceLine: '' });
      const symbols = new Map<string, AsySymbol>([['res', hAsy()]]);
      const nl = expectOk(generateNetlist(astRef, symbols));
      expect(nl.split('\n')[1]).toBe('R1 1 0 2k');
    });
  });

  describe('SpiceLine parameter-only (Task 35)', () => {
    /** 3-pin `AsySymbol` like `pot` (block symbol, without `Prefix`/`Value`). */
    function potAsy(properties: Record<string, string> = {}): AsySymbol {
      return {
        version: '4',
        symbolType: 'CELL',
        properties: { SpiceLine: 'R=1Meg Val=50', ...properties },
        windows: [],
        graphics: [],
        texts: [],
        pins: [
          pin(0, 0, { SpiceOrder: '1' }),
          pin(10, 0, { SpiceOrder: '2' }),
          pin(20, 0, { SpiceOrder: '3' }),
        ],
      };
    }

    /** Pot plan: 3 FLAGs under the pins of the symbol at (100,100)/R0. */
    function potPlan(attributes: Record<string, string> = { InstName: 'R9' }): Schematic {
      return ast({
        flags: [
          { x: 100, y: 100, name: '1' },
          { x: 110, y: 100, name: '2' },
          { x: 120, y: 100, name: '3' },
        ],
        symbols: [sym('pot', 100, 100, 'R0', attributes)],
      });
    }

    const potLib = (): Map<string, AsySymbol> =>
      new Map<string, AsySymbol>([['pot', potAsy()]]);

    it('block symbol without Prefix/Value → X line with symbol name + params:', () => {
      const nl = expectOk(generateNetlist(potPlan(), potLib()));
      expect(nl.split('\n')[1]).toBe('XR9 1 2 3 pot params: R=1Meg Val=50');
    });

    it('block symbol + instance Value → Value first in params:', () => {
      const nl = expectOk(generateNetlist(potPlan({ InstName: 'P10', Value: 'R=2Meg' }), potLib()));
      expect(nl.split('\n')[1]).toBe('XP10 1 2 3 pot params: R=2Meg R=1Meg Val=50');
    });

    it('instance SpiceLine override replaces the asy line (tokens of the chosen line)', () => {
      const nl = expectOk(generateNetlist(potPlan({ InstName: 'R9', SpiceLine: 'R=2Meg' }), potLib()));
      expect(nl.split('\n')[1]).toBe('XR9 1 2 3 pot params: R=2Meg');
    });

    it('block symbol without InstName → error', () => {
      const errors = expectErr(generateNetlist(potPlan({}), potLib()));
      expect(errors).toEqual(['SpiceLine requires an InstName for instance (symbol "pot")']);
    });

    it('Prefix X + Value (capmeter, 5 pins) → name = Value, tokens verbatim (µ verbatim)', () => {
      const asy: AsySymbol = {
        version: '4',
        symbolType: 'CELL',
        properties: {
          SpiceLine: 'current=1m freq=3Meg C=.5µ Q=.25',
          Value: 'capometer',
          Prefix: 'X',
        },
        windows: [],
        graphics: [],
        texts: [],
        pins: [
          pin(0, 0, { SpiceOrder: '1' }),
          pin(10, 0, { SpiceOrder: '2' }),
          pin(20, 0, { SpiceOrder: '3' }),
          pin(30, 0, { SpiceOrder: '4' }),
          pin(40, 0, { SpiceOrder: '5' }),
        ],
      };
      const a = ast({
        flags: [
          { x: 100, y: 100, name: '9' },
          { x: 110, y: 100, name: '10' },
          { x: 120, y: 100, name: '11' },
          { x: 130, y: 100, name: '12' },
          { x: 140, y: 100, name: '13' },
        ],
        symbols: [sym('capmeter', 100, 100, 'R0', { InstName: 'C41' })],
      });
      const nl = expectOk(generateNetlist(a, new Map<string, AsySymbol>([['capmeter', asy]])));
      expect(nl.split('\n')[1]).toBe(
        'XC41 9 10 11 12 13 capometer current=1m freq=3Meg C=.5µ Q=.25',
      );
    });

    it('Prefix X without Value → no name token (no generator error)', () => {
      const symbols = new Map<string, AsySymbol>([['blk', hAsy({ SpiceLine: 'R=1k', Prefix: 'X' })]]);
      const nl = expectOk(generateNetlist(singleRes('blk', { InstName: 'X1' }), symbols));
      expect(nl.split('\n')[1]).toBe('XX1 1 0 R=1k');
    });

    it('no block symbol, asy without SpiceLine: synthesis + tokens appended (Value stays)', () => {
      const symbols = new Map<string, AsySymbol>([['ind', hAsy()]]);
      const nl = expectOk(
        generateNetlist(
          singleRes('ind', { InstName: 'L4', Value: '1m', SpiceLine: 'Rser=100' }),
          symbols,
        ),
      );
      expect(nl.split('\n')[1]).toBe('L4 1 0 1m Rser=100');
    });

    it('no block symbol, asy without SpiceLine, without Value → synthesis + tokens', () => {
      const symbols = new Map<string, AsySymbol>([['ind', hAsy()]]);
      const nl = expectOk(
        generateNetlist(singleRes('ind', { InstName: 'L4', SpiceLine: 'Rser=100' }), symbols),
      );
      expect(nl.split('\n')[1]).toBe('L4 1 0 Rser=100');
    });
  });

  describe('Prefix-based synthesis (Task 37)', () => {
    /** 3-pin `AsySymbol` like `triode` (Plate/Grid/Cathode), pins horizontal. */
    function triodeAsy(properties: Record<string, string> = {}): AsySymbol {
      return {
        version: '4',
        symbolType: 'CELL',
        properties,
        windows: [],
        graphics: [],
        texts: [],
        pins: [
          pin(0, 0, { SpiceOrder: '1' }),
          pin(10, 0, { SpiceOrder: '2' }),
          pin(20, 0, { SpiceOrder: '3' }),
        ],
      };
    }

    /** Triode plan: symbol at (100,100)/R0, FLAGs under the three pins. */
    function triodePlan(
      name: string,
      attributes: Record<string, string>,
    ): Schematic {
      return ast({
        flags: [
          { x: 100, y: 100, name: 'P' },
          { x: 110, y: 100, name: 'G' },
          { x: 120, y: 100, name: 'K' },
        ],
        symbols: [sym(name, 100, 100, 'R0', attributes)],
      });
    }

    it('`Prefix X` + `InstName V1a` + `Value 12AX7` → `XV1a … 12AX7` (Value = subcircuit name)', () => {
      const symbols = new Map<string, AsySymbol>([
        ['triode', triodeAsy({ Prefix: 'X', Value: 'Triode' })],
      ]);
      const nl = expectOk(
        generateNetlist(triodePlan('triode', { InstName: 'V1a', Value: '12AX7' }), symbols),
      );
      expect(nl.split('\n')[1]).toBe('XV1a P G K 12AX7');
    });

    it('`Prefix X`: prefix unconditionally before an InstName that already starts with `X` (`X9` → `XX9`; probe ground truth)', () => {
      const symbols = new Map<string, AsySymbol>([
        ['triode', triodeAsy({ Prefix: 'X', Value: 'Triode' })],
      ]);
      const nl = expectOk(
        generateNetlist(triodePlan('triode', { InstName: 'X9', Value: '12AX7' }), symbols),
      );
      expect(nl.split('\n')[1]).toBe('XX9 P G K 12AX7');
    });

    it('`Prefix X` without `Value` → no name token, no generator error', () => {
      const symbols = new Map<string, AsySymbol>([
        ['triode', triodeAsy({ Prefix: 'X' })],
      ]);
      const nl = expectOk(generateNetlist(triodePlan('triode', { InstName: 'V1a' }), symbols));
      expect(nl.split('\n')[1]).toBe('XV1a P G K');
    });

    it('`Prefix X`: Value fallback to the `.asy` property (without instance attribute) → `… Triode`', () => {
      const symbols = new Map<string, AsySymbol>([
        ['triode', triodeAsy({ Prefix: 'X', Value: 'Triode' })],
      ]);
      const nl = expectOk(generateNetlist(triodePlan('triode', { InstName: 'V1a' }), symbols));
      expect(nl.split('\n')[1]).toBe('XV1a P G K Triode');
    });

    it('`Prefix X` (synthesis, without SpiceLine): Value lands in `referenced` → subckt resolved from models', () => {
      const symbols = new Map<string, AsySymbol>([
        ['triode', triodeAsy({ Prefix: 'X', Value: 'Triode' })],
      ]);
      const m = new Map<string, string>([
        ['tubes.lib', '.subckt 12AX7 P G K\nE1 P 0 K 0 100\n.ends 12AX7'],
      ]);
      const nl = expectOk(
        generateNetlist(
          triodePlan('triode', { InstName: 'V1a', Value: '12AX7' }),
          symbols,
          m,
        ),
      );
      expect(nl).toBe(
        'webspice\nXV1a P G K 12AX7\n.subckt 12AX7 P G K\nE1 P 0 K 0 100\n.ends 12AX7\n.op',
      );
    });

    it('`Prefix J` (jumper, 2 pins, without Value) → `JW1 1 0`', () => {
      const symbols = new Map<string, AsySymbol>([
        ['jumper', hAsy({ Prefix: 'J' })],
      ]);
      const nl = expectOk(
        generateNetlist(singleRes('jumper', { InstName: 'W1' }), symbols),
      );
      expect(nl.split('\n')[1]).toBe('JW1 1 0');
    });

    it('without `Prefix` → unchanged: InstName verbatim (`V1a P G K 12AX7`)', () => {
      const symbols = new Map<string, AsySymbol>([
        ['triode', triodeAsy({ Value: 'Triode' })],
      ]);
      const nl = expectOk(
        generateNetlist(triodePlan('triode', { InstName: 'V1a', Value: '12AX7' }), symbols),
      );
      expect(nl.split('\n')[1]).toBe('V1a P G K 12AX7');
    });

    it('other `Prefix` (e.g. `Q`) → unchanged: InstName verbatim', () => {
      const symbols = new Map<string, AsySymbol>([
        ['triode', triodeAsy({ Prefix: 'Q', Value: 'Triode' })],
      ]);
      const nl = expectOk(
        generateNetlist(triodePlan('triode', { InstName: 'V1a', Value: '12AX7' }), symbols),
      );
      expect(nl.split('\n')[1]).toBe('V1a P G K 12AX7');
    });

    it('Lumex-like fixture: `SYMBOL Misc\\triode` (base-name lookup `triode`) → `XV1a … 12AX7`', () => {
      const symbols = new Map<string, AsySymbol>([
        ['triode', triodeAsy({ Prefix: 'X', Value: 'Triode' })],
      ]);
      const nl = expectOk(
        generateNetlist(
          triodePlan('Misc\\\\triode', { InstName: 'V1a', Value: '12AX7' }),
          symbols,
        ),
      );
      expect(nl.split('\n')[1]).toBe('XV1a P G K 12AX7');
    });
  });

  describe('Connectivity (orientation mapping, exact coordinates)', () => {
    it('R90: pin (50,0) → world (x, y+50); FLAGs name the nets', () => {
      const astRef = ast({
        wires: [
          { x1: 200, y1: 100, x2: 100, y2: 100 },
          { x1: 200, y1: 150, x2: 100, y2: 150 },
        ],
        flags: [
          { x: 150, y: 100, name: 'a' },
          { x: 150, y: 150, name: '0' },
        ],
        symbols: [sym('res', 200, 100, 'R90', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' })],
      });
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl.split('\n')[1]).toBe('R1 a 0 1k');
    });

    it('M0: pin (50,0) → world (x−50, y); FLAGs directly on the pin points (without wires)', () => {
      const astRef = ast({
        flags: [
          { x: 300, y: 300, name: 'm' },
          { x: 250, y: 300, name: '0' },
        ],
        symbols: [sym('res', 300, 300, 'M0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' })],
      });
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl.split('\n')[1]).toBe('R1 m 0 1k');
    });

    it('FLAG `0` is taken over as reference node `0`', () => {
      const nl = expectOk(generateNetlist(reference(), lib()));
      expect(nl).toContain('V1 1 0 5');
      expect(nl).toContain('R1 1 0 1k');
    });

    it('BUSTAP connects a point on the wire segment to the net (pin in the wire middle)', () => {
      const astRef = ast({
        wires: [{ x1: 100, y1: 100, x2: 200, y2: 100 }],
        bustaps: [{ x: 150, y: 100 }],
        flags: [
          { x: 100, y: 100, name: 't' },
          { x: 150, y: 150, name: '0' },
        ],
        symbols: [sym('volt', 150, 100, 'R0', { InstName: 'V1', SpiceLine: 'V? 0 0 5' })],
      });
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl.split('\n')[1]).toBe('V1 t 0 5');
    });

    it('without BUSTAP a pin in the wire middle stays disconnected (exact coordinates, no tolerance)', () => {
      const astRef = ast({
        wires: [{ x1: 100, y1: 100, x2: 200, y2: 100 }],
        flags: [
          { x: 100, y: 100, name: 't' },
          { x: 150, y: 150, name: '0' },
        ],
        symbols: [sym('volt', 150, 100, 'R0', { InstName: 'V1', SpiceLine: 'V? 0 0 5' })],
      });
      const nl = expectOk(generateNetlist(astRef, lib()));
      // Pin 1 = own (unlabeled) net → auto `1`; net `t` is not used.
      expect(nl.split('\n')[1]).toBe('V1 1 0 5');
    });

    it('flags with the same name on separate roots → one net (LTspice merge, bugfix 2026-12-06)', () => {
      const astRef = ast({
        flags: [
          { x: 100, y: 100, name: 'x' },
          { x: 100, y: 200, name: 'x' },
        ],
        symbols: [
          sym('res', 100, 100, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' }),
          sym('res', 100, 200, 'R0', { InstName: 'R2', SpiceLine: 'R? 0 0 1k' }),
        ],
      });
      const nl = expectOk(generateNetlist(astRef, lib()));
      // Both `x` flags union → one net `x`: R1-pin1 and R2-pin1 share it;
      // the disconnected pin nets stay separate (auto `1`, `2`).
      expect(nl).toBe('webspice\nR1 x 1 1k\nR2 x 2 1k\n.op');
    });

    it('conflict only with different raw names having the same sanitized name → first FLAG wins', () => {
      const astRef = ast({
        flags: [
          { x: 100, y: 100, name: 'A-B' },
          { x: 100, y: 200, name: 'A_2dB' },
        ],
        symbols: [
          sym('res', 100, 100, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' }),
          sym('res', 100, 200, 'R0', { InstName: 'R2', SpiceLine: 'R? 0 0 1k' }),
        ],
      });
      const nl = expectOk(generateNetlist(astRef, lib()));
      // `A-B` sanitizes to `A_2dB` (first FLAG wins the name); the
      // literal `A_2dB` net is on another root → auto-numbered.
      // With deterministic numbering (sorted by y, then x):
      // - (100,200) conflict net gets auto-number 1
      // - (150,100) gets auto-number 2
      // - (150,200) gets auto-number 3
      expect(nl).toBe('webspice\nR1 A_2dB 2 1k\nR2 1 3 1k\n.op');
    });

    it('illegal characters in FLAG names are mapped (`_`+hex code point, injective)', () => {
      const astRef = ast({
        flags: [
          { x: 100, y: 100, name: 'a b!' },
          { x: 150, y: 100, name: '---' },
        ],
        symbols: [sym('res', 100, 100, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' })],
      });
      const nl = expectOk(generateNetlist(astRef, lib()));
      // `a b!` → `a_20b_21` (Space 0x20, `!` 0x21); `---` → `_2d_2d_2d`.
      expect(nl.split('\n')[1]).toBe('R1 a_20b_21 _2d_2d_2d 1k');
    });

    it('FLAGs `+`/`-` (fuse2 pattern) → node names `_2b`/`_2d` (rgspice-legal)', () => {
      const astRef = ast({
        flags: [
          { x: 100, y: 100, name: '+' },
          { x: 150, y: 100, name: '-' },
        ],
        symbols: [sym('res', 100, 100, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' })],
      });
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl.split('\n')[1]).toBe('R1 _2b _2d 1k');
    });

    it('DATAFLAG in the middle of a wire → net name of the segment (bugfix 2026-12-07)', () => {
      const astRef = ast({
        wires: [{ x1: 100, y1: 100, x2: 200, y2: 100 }],
        flags: [{ x: 100, y: 100, name: 't' }],
        extras: ['DATAFLAG 150 100 "round($)"'],
      });
      const nets = netsFromAst(astRef);
      // Before the bugfix: `nameAt` at the middle point → isolated
      // auto name, not `t`.
      expect(nets.nameAt(150, 100)).not.toBe('t');
      expect(nets.nameAtPoint(150, 100)).toBe('t');
    });

    it('DATAFLAG on an elbow leg of a rerouted wire names the wire net (Task 59 drag)', () => {
      // Wire (100,100) → (200,100) with the drag elbow (200,150):
      // the leg (200,100)→(200,150) is a vertical segment — a point
      // on it belongs to the same net (pointOnWire walks the `via`).
      const astRef = ast({
        wires: [
          { x1: 100, y1: 100, x2: 200, y2: 100, via: [{ x: 200, y: 150 }] },
        ],
        flags: [{ x: 100, y: 100, name: 't' }],
        extras: ['DATAFLAG 200 130 "round($)"'],
      });
      const nets = netsFromAst(astRef);
      expect(nets.nameAtPoint(200, 130)).toBe('t');
      // And a point beyond the path stays isolated.
      expect(nets.nameAtPoint(250, 130)).not.toBe('t');
    });

    it('DATAFLAG without a wire under the point stays isolated (own auto name)', () => {
      const astRef = ast({
        wires: [{ x1: 100, y1: 100, x2: 200, y2: 100 }],
        flags: [{ x: 100, y: 100, name: 't' }],
        extras: ['DATAFLAG 400 400 "round($)"'],
      });
      const nets = netsFromAst(astRef);
      expect(nets.nameAtPoint(400, 400)).not.toBe('t');
      expect(nets.nameAtPoint(400, 400)).toBe(nets.nameAt(400, 400));
    });

    it('DATAFLAG in `extras` does not change the generated netlist (pins/flags are endpoints)', () => {
      const base = ast({
        wires: [{ x1: 100, y1: 100, x2: 200, y2: 100 }],
        flags: [
          { x: 100, y: 100, name: 't' },
          { x: 200, y: 100, name: '0' },
        ],
        symbols: [sym('volt', 150, 100, 'R0', { InstName: 'V1', SpiceLine: 'V? 0 0 5' })],
      });
      const withFlag = ast({ ...base, extras: ['DATAFLAG 150 100 "round($)"'] });
      expect(expectOk(generateNetlist(withFlag, lib()))).toBe(
        expectOk(generateNetlist(base, lib())),
      );
    });
  });

  describe('sanitizeNetName (bugfix 2026-12-05, docs „Netlist-Generator" → net names)', () => {
    it('legal characters stay unchanged', () => {
      expect(sanitizeNetName('out1')).toBe('out1');
      expect(sanitizeNetName('N_1.2')).toBe('N_1.2');
      expect(sanitizeNetName('0')).toBe('0');
    });

    it('illegal characters → `_`+hex code point (injective)', () => {
      expect(sanitizeNetName('+')).toBe('_2b');
      expect(sanitizeNetName('-')).toBe('_2d');
      expect(sanitizeNetName('+5V')).toBe('_2b5V');
      expect(sanitizeNetName('a b!')).toBe('a_20b_21');
    });
  });

  describe('Symbol resolution', () => {
    it('unresolvable symbol (not in `symbols`) → error with instance name', () => {
      const astRef = singleRes('foo', { InstName: 'F1', SpiceLine: 'F? 0 0 1' });
      const errors = expectErr(generateNetlist(astRef, lib()));
      expect(errors).toEqual(['unresolved symbol "foo" (instance "F1")']);
    });

    it('unresolvable symbol without InstName → instance name = symbol name', () => {
      const astRef = singleRes('foo', { SpiceLine: 'F? 0 0 1' });
      const errors = expectErr(generateNetlist(astRef, lib()));
      expect(errors).toEqual(['unresolved symbol "foo" (instance "foo")']);
    });

    it('mixed case: `.asc` name `Res` resolves via the lowercase key `res`', () => {
      const astRef = singleRes('Res');
      const nl = expectOk(generateNetlist(astRef, lib()));
      expect(nl.split('\n')[1]).toBe('R1 1 0 1k');
    });

    it('path-qualified name `Misc\\triode` resolves via the library base name `triode`', () => {
      const astRef = singleRes('Misc\\\\triode', {
        InstName: 'X1',
        SpiceLine: 'T? 0 0 1k',
      });
      const libTriode = lib([['triode', hAsy({ SpiceLine: 'T? 0 0 1k' })]]);
      const nl = expectOk(generateNetlist(astRef, libTriode));
      expect(nl.split('\n')[1]).toBe('X1 1 0 1k');
    });

    it('unresolvable path name → error message names the full name', () => {
      const astRef = singleRes('Misc\\\\foo', {
        InstName: 'F1',
        SpiceLine: 'F? 0 0 1',
      });
      const errors = expectErr(generateNetlist(astRef, lib()));
      expect(errors).toEqual(['unresolved symbol "Misc\\\\foo" (instance "F1")']);
    });

    it('resolved symbol without pins → skipped (no component line)', () => {
      const gnd: AsySymbol = {
        version: '4',
        symbolType: 'CELL',
        properties: {},
        windows: [],
        graphics: [],
        texts: [],
        pins: [],
      };
      const astRef = ast({
        flags: [
          { x: 100, y: 100, name: '1' },
          { x: 150, y: 100, name: '0' },
        ],
        symbols: [
          sym('gnd', 150, 120, 'R0', { InstName: 'G1' }),
          sym('res', 100, 100, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' }),
        ],
      });
      const nl = expectOk(generateNetlist(astRef, lib([['gnd', gnd]])));
      expect(nl).toBe('webspice\nR1 1 0 1k\n.op');
    });
  });

  // Bugfix 2026-12-04: inline expansion of `.include`/`.inc`/`.lib`
  // directives from the `models` map (docs „Simulation (Task 33)" →
  // „Datei-Einbindung"; „Required test cases" → „Bugfix 2026-12-04").
  describe('Include embedding (models)', () => {
    /** Model map like the IDB `models` store (lowercased name → raw). */
    function models(extra: [string, string][] = []): Map<string, string> {
      return new Map<string, string>(extra);
    }

    function withLib(directive: string): Schematic {
      return ast({ texts: [cmd('!' + directive)] });
    }

    it('`.lib` directive is replaced by the model file content (verbatim)', () => {
      const a = withLib('.lib MaxTubes.lib');
      const m = models([['maxtubes.lib', '.model NT904 NPN(IS=1E-14)']]);
      const nl = expectOk(generateNetlist(a, lib(), m));
      expect(nl).toBe('webspice\n.model NT904 NPN(IS=1E-14)\n.op');
    });

    it('`.include` and `.inc` are replaced likewise; non-includes stay unchanged', () => {
      const a = ast({
        texts: [cmd('!.include extra.lib'), cmd('!.inc more.lib'), cmd('!.param X=5')],
      });
      const m = models([
        ['extra.lib', '.model D1 D'],
        ['more.lib', '.model D2 D'],
      ]);
      const nl = expectOk(generateNetlist(a, lib(), m));
      expect(nl).toBe('webspice\n.model D1 D\n.model D2 D\n.param X=5\n.op');
    });

    it('file name without extension → fallback extensions `.lib`/`.sub`/`.mod`/`.cir`', () => {
      const a = withLib('.lib maxtubes');
      const m = models([['maxtubes.mod', '.SUBCKT X 1 2 .ENDS']]);
      const nl = expectOk(generateNetlist(a, lib(), m));
      expect(nl).toBe('webspice\n.SUBCKT X 1 2 .ENDS\n.op');
    });

    it('surrounding quotes are removed for the lookup', () => {
      const m = models([['maxtubes.lib', '.model Q1 NPN']]);
      const a = withLib('.lib "MaxTubes.lib"');
      expect(expectOk(generateNetlist(a, lib(), m))).toContain('.model Q1 NPN');
      const b = withLib(".inc 'maxtubes.lib'");
      expect(expectOk(generateNetlist(b, lib(), m))).toContain('.model Q1 NPN');
    });

    it('nested includes are expanded recursively', () => {
      const m = models([
        ['outer.lib', '.include inner.lib\n.model TOP NPN'],
        ['inner.lib', '.model INNER NPN'],
      ]);
      const nl = expectOk(generateNetlist(withLib('.lib outer.lib'), lib(), m));
      expect(nl).toBe('webspice\n.model INNER NPN\n.model TOP NPN\n.op');
    });

    it('cycle (a includes b, b includes a) → each file only once, no infinite loop', () => {
      const m = models([
        ['a.lib', '.include b.lib\n.model A NPN'],
        ['b.lib', '.include a.lib\n.model B NPN'],
      ]);
      const nl = expectOk(generateNetlist(withLib('.lib a.lib'), lib(), m));
      expect(nl).toBe('webspice\n.model B NPN\n.model A NPN\n.op');
    });

    it('no match → directive stays unchanged (rgspice error downstream)', () => {
      const a = withLib('.lib missing.lib');
      const m = models([['other.lib', '.model X NPN']]);
      const nl = expectOk(generateNetlist(a, lib(), m));
      expect(nl).toBe('webspice\n.lib missing.lib\n.op');
    });

    it('without the `models` parameter → directive unchanged (backwards compatible)', () => {
      const nl = expectOk(generateNetlist(withLib('.lib MaxTubes.lib'), lib()));
      expect(nl).toBe('webspice\n.lib MaxTubes.lib\n.op');
    });
  });

  describe('Subckt deduplication (duplicates in model file contents)', () => {
    /** Model map like the IDB `models` store (lowercased name → raw). */
    function models(extra: [string, string][] = []): Map<string, string> {
      return new Map<string, string>(extra);
    }

    function withLib(file: string): Schematic {
      return ast({ texts: [cmd('!.lib ' + file)] });
    }

    it('exact duplicate → second block (through `.ends` incl.) is dropped, first stays', () => {
      const content = [
        '.subckt ECL802T 1 2',
        'X1 1 2 ECL85T',
        '.ends ECL802T',
        '.model NT904 NPN',
        '.subckt ECL802T 1 2',
        'X2 1 2 ECL85T',
        '.ends ECL802T',
      ].join('\n');
      const m = models([['tubes.lib', content]]);
      const nl = expectOk(generateNetlist(withLib('tubes.lib'), lib(), m));
      expect(nl).toBe(
        ['webspice', '.subckt ECL802T 1 2', 'X1 1 2 ECL85T', '.ends ECL802T', '.model NT904 NPN', '.op'].join('\n'),
      );
      expect(nl.match(/\.subckt ECL802T/g)).toHaveLength(1);
    });

    it('case variant (`.subckt Foo` + `.subckt foo`) → both stay (case-sensitive comparison)', () => {
      const content = [
        '.subckt Foo 1 2',
        'R1 1 2 1k',
        '.ends',
        '.subckt foo 1 2',
        'R2 1 2 1k',
        '.ends',
      ].join('\n');
      const m = models([['tubes.lib', content]]);
      const nl = expectOk(generateNetlist(withLib('tubes.lib'), lib(), m));
      expect(nl).toBe(
        ['webspice', '.subckt Foo 1 2', 'R1 1 2 1k', '.ends', '.subckt foo 1 2', 'R2 1 2 1k', '.ends', '.op'].join('\n'),
      );
    });

    it('different subckt names → unchanged (nothing dropped)', () => {
      const content = ['.subckt A 1 2', 'R1 1 2 1k', '.ends', '.subckt B 1 2', 'R2 1 2 2k', '.ends'].join('\n');
      const m = models([['tubes.lib', content]]);
      const nl = expectOk(generateNetlist(withLib('tubes.lib'), lib(), m));
      expect(nl).toBe('webspice\n' + content + '\n.op');
    });

    it('duplicate spread across two model files → second block dropped (final list)', () => {
      const m = models([
        ['a.lib', '.subckt Dup 1 2\nR1 1 2 1k\n.ends'],
        ['b.lib', '.subckt Dup 3 4\nR2 3 4 2k\n.ends'],
      ]);
      const a = ast({ texts: [cmd('!.lib a.lib'), cmd('!.lib b.lib')] });
      const nl = expectOk(generateNetlist(a, lib(), m));
      expect(nl).toBe('webspice\n.subckt Dup 1 2\nR1 1 2 1k\n.ends\n.op');
    });

    it('nested duplicate block → whole outer block incl. all inner `.ends` dropped', () => {
      const content = [
        '.subckt Dup 1 2',
        'R1 1 2 1k',
        '.ends',
        '.subckt Outer 3 4',
        '.subckt Dup 5 6', // duplicate (Dup already seen) → block is dropped
        'R2 5 6 2k',
        '.subckt Inner 7 8', // inside the dropped block
        'R3 7 8 3k',
        '.ends', // Inner-`.ends` → depth counter, not the end of the dropping
        '.ends', // Dup-`.ends` → end of the dropped block
        '.ends', // Outer-`.ends` → kept
      ].join('\n');
      const m = models([['tubes.lib', content]]);
      const nl = expectOk(generateNetlist(withLib('tubes.lib'), lib(), m));
      expect(nl).toBe(
        ['webspice', '.subckt Dup 1 2', 'R1 1 2 1k', '.ends', '.subckt Outer 3 4', '.ends', '.op'].join('\n'),
      );
    });

    it('`.op` synthesis untouched: dedupe runs before the `.op` check, missing `.op` → appended', () => {
      const content = ['.subckt Dup 1 2', '.ends', '.subckt Dup 1 2', '.ends'].join('\n');
      const m = models([['tubes.lib', content]]);
      const nl = expectOk(generateNetlist(withLib('tubes.lib'), lib(), m));
      expect(nl).toBe('webspice\n.subckt Dup 1 2\n.ends\n.op');
    });
  });

  // Bugfix 2026-12-04: LTspice `;` end-of-line comments stripped from
  // every directive line (docs „Netlist-Generator" → „Kommentar-Stripping";
  // „Required test cases" → „Bugfix 2026-12-04 (Kommentar-Stripping …)").
  describe('Kommentar-Stripping (`;`)', () => {
    /** Model map like the IDB `models` store (lowercased name → raw). */
    function models(extra: [string, string][] = []): Map<string, string> {
      return new Map<string, string>(extra);
    }

    it('bug case: inline comment after `.param` is removed', () => {
      const a = ast({
        texts: [cmd('!.param PRIML=392.5 ; TOTAL PRIMARY L (FROM SPECS).')],
      });
      const nl = expectOk(generateNetlist(a, lib()));
      expect(nl).toBe('webspice\n.param PRIML=392.5\n.op');
    });

    it('pure comment line is dropped; `.op ; Hinweis` counts as an existing `.op`', () => {
      const a = ast({ texts: [cmd('; hello'), cmd('!.op ; Hinweis')] });
      const nl = expectOk(generateNetlist(a, lib()));
      expect(nl).toBe('webspice\n.op');
    });

    it('`;` comments in model file content are removed (also nested)', () => {
      const m = models([
        ['outer.lib', '; header comment\n.model TOP NPN ; top tube\n.lib inner.lib'],
        ['inner.lib', '.model INNER NPN ; inner ; keep first'],
      ]);
      const a = ast({ texts: [cmd('!.lib outer.lib')] });
      const nl = expectOk(generateNetlist(a, lib(), m));
      expect(nl).toBe('webspice\n.model TOP NPN\n.model INNER NPN\n.op');
    });

    it('`;` inside quotes is kept; an unterminated quote protects the rest', () => {
      const a = ast({ texts: [cmd('!.param X="a;b"'), cmd('!.param Y="c;d')] });
      const nl = expectOk(generateNetlist(a, lib()));
      expect(nl).toBe('webspice\n.param X="a;b"\n.param Y="c;d\n.op');
    });

    it('include directive with a trailing comment is embedded (stripping before the lookup)', () => {
      const m = models([['maxtubes.lib', '.model Q1 NPN']]);
      const a = ast({ texts: [cmd('!.lib MaxTubes.lib ; note')] });
      const nl = expectOk(generateNetlist(a, lib(), m));
      expect(nl).toBe('webspice\n.model Q1 NPN\n.op');
    });
  });

  // Bugfix 2026-12-04: auto-resolution of X-line subckt names from the
  // `models` store (docs „Netlist-Generator" → „Subckt-Auflösung aus
  // Modellen"; „Required test cases" → „Bugfix 2026-12-04 (Subckt-Auflösung
  // aus Modellen, `netlist.spec.ts`)").
  describe('subckt resolution from models (docs „Subckt-Auflösung aus Modellen")', () => {
    /** Model map like the IDB `models` store (lowercased name → raw). */
    function models(extra: [string, string][] = []): Map<string, string> {
      return new Map<string, string>(extra);
    }

    /** 3-pin block symbol `pot_log` (without `Prefix`/`Value`). */
    function potAsy(): AsySymbol {
      return {
        version: '4',
        symbolType: 'CELL',
        properties: { SpiceLine: 'R=1Meg Val=50' },
        windows: [],
        graphics: [],
        texts: [],
        pins: [
          pin(0, 0, { SpiceOrder: '1' }),
          pin(10, 0, { SpiceOrder: '2' }),
          pin(20, 0, { SpiceOrder: '3' }),
        ],
      };
    }

    const potLogLib = (extra: [string, AsySymbol][] = []): Map<string, AsySymbol> =>
      new Map<string, AsySymbol>([['pot_log', potAsy()], ...extra]);

    /** Plan with a `pot_log` instance `RB1` on FLAGs 1/2/3. */
    function potLogPlan(
      attributes: Record<string, string> = { InstName: 'RB1' },
      extra: Partial<Schematic> = {},
    ): Schematic {
      return ast({
        flags: [
          { x: 100, y: 100, name: '1' },
          { x: 110, y: 100, name: '2' },
          { x: 120, y: 100, name: '3' },
        ],
        symbols: [sym('pot_log', 100, 100, 'R0', attributes)],
        ...extra,
      });
    }

    it('X line without Prefix X (name = symbol name) + model → .subckt block inline', () => {
      const content = ['.subckt pot_log 1 2 3', '.param Rtot=1Meg', '.ends pot_log'].join('\n');
      const m = models([['pot.lib', content]]);
      const nl = expectOk(generateNetlist(potLogPlan(), potLogLib(), m));
      expect(nl).toBe('webspice\nXRB1' + ' 1 2 3 pot_log params: R=1Meg Val=50\n' + content + '\n.op');
    });

    it('Prefix X + Value = subckt name → resolution', () => {
      const symbols = new Map<string, AsySymbol>([
        ['myblk', hAsy({ SpiceLine: 'R=1k', Prefix: 'X', Value: 'myblk' })],
      ]);
      const m = models([['blk.lib', '.subckt myblk 1 2\nR1 1 2 10k\n.ends myblk']]);
      const nl = expectOk(generateNetlist(singleRes('myblk', { InstName: 'U1' }), symbols, m));
      expect(nl).toBe(
        'webspice\nXU1 1 0 myblk R=1k\n.subckt myblk 1 2\nR1 1 2 10k\n.ends myblk\n.op',
      );
    });

    it('Prefix X without Value → no name, no resolution', () => {
      const symbols = new Map<string, AsySymbol>([
        ['blk', hAsy({ SpiceLine: 'R=1k', Prefix: 'X' })],
      ]);
      // blk.lib defines `.subckt blk` — but the X line carries no name.
      const m = models([['blk.lib', '.subckt blk 1 2\n.ends blk']]);
      const nl = expectOk(generateNetlist(singleRes('blk', { InstName: 'X1' }), symbols, m));
      expect(nl).toBe('webspice\nXX1 1 0 R=1k\n.op');
    });

    it('name in no model file → unchanged (rgspice `unknown subcircuit` downstream)', () => {
      const m = models([['other.lib', '.subckt somethingelse 1 2\n.ends']]);
      const nl = expectOk(generateNetlist(potLogPlan(), potLogLib(), m));
      expect(nl).toBe('webspice\nXRB1' + ' 1 2 3 pot_log params: R=1Meg Val=50\n.op');
    });

    it('without the `models` parameter → unchanged (backwards compatible)', () => {
      const nl = expectOk(generateNetlist(potLogPlan(), potLogLib()));
      expect(nl).toBe('webspice\nXRB1' + ' 1 2 3 pot_log params: R=1Meg Val=50\n.op');
    });

    it('several files define the name → first in map order wins', () => {
      const m = models([
        ['first.lib', '.subckt pot_log 1 2 3\nRA 1 2 3 1k\n.ends'],
        ['second.lib', '.subckt pot_log 1 2 3\nRB 1 2 3 2k\n.ends'],
      ]);
      const nl = expectOk(generateNetlist(potLogPlan(), potLogLib(), m));
      expect(nl).toContain('RA 1 2 3 1k');
      expect(nl).not.toContain('RB 1 2 3 2k');
    });

    it('name already defined (via .lib include) → no auto-embedding', () => {
      const m = models([
        ['a.lib', '.subckt pot_log 1 2 3\nRA 1 2 3 1k\n.ends'],
        ['b.lib', '.subckt pot_log 1 2 3\nRB 1 2 3 2k\n.ends'],
      ]);
      // Auto-resolution would pick a.lib first — but the `.lib b.lib`
      // include already defined the name → b.lib stays, a.lib never inlined.
      const a = potLogPlan({ InstName: 'RB1' }, { texts: [cmd('!.lib b.lib')] });
      const nl = expectOk(generateNetlist(a, potLogLib(), m));
      expect(nl).toContain('RB 1 2 3 2k');
      expect(nl).not.toContain('RA 1 2 3 1k');
    });

    it('model file with `;` comments + nested .include → regular embedding path', () => {
      const m = models([
        [
          'pot.lib',
          '; pot library ; header\n.subckt pot_log 1 2 3 ; the pot\n.include pot_extra.lib\n.ends pot_log',
        ],
        ['pot_extra.lib', '.model POTMOD RES'],
      ]);
      const nl = expectOk(generateNetlist(potLogPlan(), potLogLib(), m));
      expect(nl).toBe(
        'webspice\n' +
          'XRB1' +
          ' 1 2 3 pot_log params: R=1Meg Val=50\n' +
          '.subckt pot_log 1 2 3\n.model POTMOD RES\n.ends pot_log\n.op',
      );
    });

    it('nested .include defines another missing name → both resolved', () => {
      const m = models([
        ['amps.lib', '.subckt pot_log 1 2 3\n.include tubes.lib\n.ends pot_log'],
        ['tubes.lib', '.subckt tubes 4 0\nR9 4 0 10k\n.ends tubes'],
      ]);
      const symbols = potLogLib([['tubes', hAsy({ SpiceLine: 'Rload=10k' })]]);
      const a = ast({
        flags: [
          { x: 100, y: 100, name: '1' },
          { x: 110, y: 100, name: '2' },
          { x: 120, y: 100, name: '3' },
          { x: 200, y: 100, name: '4' },
          { x: 250, y: 100, name: '0' },
        ],
        symbols: [
          sym('pot_log', 100, 100, 'R0', { InstName: 'RB1' }),
          sym('tubes', 200, 100, 'R0', { InstName: 'V9' }),
        ],
      });
      const nl = expectOk(generateNetlist(a, symbols, m));
      expect(nl).toBe(
        [
          'webspice',
          'XRB1' + ' 1 2 3 pot_log params: R=1Meg Val=50',
          'XV9 4 0 tubes params: Rload=10k',
          '.subckt pot_log 1 2 3',
          '.subckt tubes 4 0',
          'R9 4 0 10k',
          '.ends tubes',
          '.ends pot_log',
          '.op',
        ].join('\n'),
      );
    });
  });

  describe('Multi-error collection (Task 39)', () => {
    it('collects all errors in AST order (unresolved + missing InstName)', () => {
      const a = ast({
        symbols: [
          sym('foo', 100, 100, 'R0', { InstName: 'F1' }),
          sym('res', 200, 100, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' }),
          sym('res', 300, 100, 'R0', { SpiceLine: 'R? 0 0 1k' }),
        ],
      });
      const errors = expectErr(generateNetlist(a, lib()));
      expect(errors).toEqual([
        'unresolved symbol "foo" (instance "F1")',
        'SpiceLine requires an InstName for instance (symbol "res")',
      ]);
    });

    it('faulty instance is skipped and processing continues; without it the valid line is emitted', () => {
      // Faulty instance first, valid instance after → only the faulty error.
      const faulty = ast({
        symbols: [
          sym('foo', 100, 100, 'R0', { InstName: 'F1' }),
          sym('res', 200, 100, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' }),
        ],
      });
      expect(expectErr(generateNetlist(faulty, lib()))).toEqual([
        'unresolved symbol "foo" (instance "F1")',
      ]);
      // Same AST without the faulty instance → the valid line is emitted.
      expect(expectOk(generateNetlist(singleRes(), lib()))).toBe('webspice\nR1 1 0 1k\n.op');
    });

    it('single error = previous behaviour (one-entry list, same wording)', () => {
      const errors = expectErr(
        generateNetlist(singleRes('res', { SpiceLine: 'R? 0 0 1k' }), lib()),
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toBe(
        'SpiceLine requires an InstName for instance (symbol "res")',
      );
    });

    it('identical errors from several instances are deduplicated', () => {
      const a = ast({
        symbols: [
          sym('res', 100, 100, 'R0', { SpiceLine: 'R? 0 0 1k' }),
          sym('res', 200, 100, 'R0', { SpiceLine: 'R? 0 0 1k' }),
        ],
      });
      const errors = expectErr(generateNetlist(a, lib()));
      expect(errors).toEqual([
        'SpiceLine requires an InstName for instance (symbol "res")',
      ]);
    });
  });

  describe('Deterministic auto-numbering (Bugfix 2026-12-12)', () => {
    /**
     * Test case: UI and simulation use different first-use orders, but
     * must produce the same auto-numbering for the same nets.
     *
     * Setup: two unlabeled nets (no FLAGs), with components that
     * reference them in different orders.
     */
    it('multiple `netsFromAst` calls produce identical numbering regardless of use order', () => {
      // Circuit: two resistors, each on an unlabeled net.
      // Net A: (100,100)-(150,100), Net B: (100,200)-(150,200)
      // Both nets are unlabeled (no FLAGs), so both need auto-numbering.
      const a = ast({
        wires: [
          { x1: 100, y1: 100, x2: 150, y2: 100 }, // Net A (unlabeled)
          { x1: 100, y1: 200, x2: 150, y2: 200 }, // Net B (unlabeled)
        ],
        symbols: [
          sym('res', 100, 100, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' }),
          sym('res', 100, 200, 'R0', { InstName: 'R2', SpiceLine: 'R? 0 0 2k' }),
        ],
      });

      // First instance (simulating UI): use in wire order (A then B)
      const nets1 = netsFromAst(a);
      const netA1 = nets1.nameAt(100, 100);
      const netB1 = nets1.nameAt(100, 200);

      // Second instance (simulating simulation): use in reverse order (B then A)
      const nets2 = netsFromAst(a);
      const netB2 = nets2.nameAt(100, 200);
      const netA2 = nets2.nameAt(100, 100);

      // Both instances must produce the same numbering
      expect(netA1).toBe(netA2);
      expect(netB1).toBe(netB2);
    });

    it('auto-numbering is stable across multiple calls on the same AST', () => {
      const a = ast({
        wires: [
          { x1: 100, y1: 100, x2: 150, y2: 100 },
          { x1: 100, y1: 200, x2: 150, y2: 200 },
          { x1: 100, y1: 300, x2: 150, y2: 300 },
        ],
        symbols: [
          sym('res', 100, 100, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' }),
          sym('res', 100, 200, 'R0', { InstName: 'R2', SpiceLine: 'R? 0 0 2k' }),
          sym('res', 100, 300, 'R0', { InstName: 'R3', SpiceLine: 'R? 0 0 3k' }),
        ],
      });

      // Call netsFromAst three times, each time querying nets in different orders
      const nets1 = netsFromAst(a);
      const nets2 = netsFromAst(a);
      const nets3 = netsFromAst(a);

      // Query the same positions in each instance, but in different orders
      const netA1 = nets1.nameAt(100, 100);
      const netB1 = nets1.nameAt(100, 200);
      const netC1 = nets1.nameAt(100, 300);

      const netC2 = nets2.nameAt(100, 300);
      const netA2 = nets2.nameAt(100, 100);
      const netB2 = nets2.nameAt(100, 200);

      const netB3 = nets3.nameAt(100, 200);
      const netC3 = nets3.nameAt(100, 300);
      const netA3 = nets3.nameAt(100, 100);

      // All three instances must produce the same numbering for the same nets
      expect(netA1).toBe(netA2);
      expect(netA1).toBe(netA3);
      expect(netB1).toBe(netB2);
      expect(netB1).toBe(netB3);
      expect(netC1).toBe(netC2);
      expect(netC1).toBe(netC3);
    });
  });
});
