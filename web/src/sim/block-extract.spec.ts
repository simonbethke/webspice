/**
 * Unit tests block-symbol extraction (Bugfix 2026-12-05, docs
 * „Hierarchie (Block-Symbole)" → „Required test cases" → „Bugfix
 * 2026-12-05 (`lib/sim`-Import + Block-Symbol-Extraktion)").
 *
 * `extractBlockSubckts()` is pure (no DOM, no I/O) → direct tests with
 * synthetic ASTs + `AsySymbol`s; the `.asc` parser is injected
 * (`PlanParser`). `netsFromAst` semantics are covered by the generator
 * tests (docs: „Generator-Tests decken die Semantik weiter ab").
 */

import { AsyPin, AsySymbol, Orientation, Schematic, Symbol, TextDirective } from '../types/ast';
import { extractBlockSubckts, BlockExtractResult } from './block-extract';

// ---------------------------------------------------------------------------
// Builder helpers (synthetic data, copied from `netlist.spec.ts`)
// ---------------------------------------------------------------------------

function pin(
  x: number,
  y: number,
  properties: Record<string, string> = {},
  name?: string,
): AsyPin {
  return { x, y, justification: 'NONE', offset: 0, ...(name === undefined ? {} : { name }), properties };
}

function asy(pins: AsyPin[], properties: Record<string, string> = {}): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties,
    windows: [],
    graphics: [],
    texts: [],
    pins,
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

/** Injected `.asc` parser: raw text → AST from `plans`, records calls. */
function planParser(plans: Map<string, Schematic>): {
  parse: (raw: string) => Schematic | null;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    parse: (raw: string) => {
      calls.push(raw);
      return plans.get(raw) ?? null;
    },
    calls,
  };
}

function expectOk(r: BlockExtractResult): Map<string, string> {
  // `=== false` narrowing: the project tsconfig has no `strict`, and TS
  // only narrows discriminated unions via equality without `strictNullChecks`.
  expect(r.ok === false ? `unexpected error: ${r.errors.join(' | ')}` : '').toBe('');
  return r.ok === true ? r.models : new Map();
}

function expectErr(r: BlockExtractResult): string[] {
  expect(r.ok).toBe(false);
  return r.ok === true ? [] : r.errors;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('block-extract.ts (Bugfix 2026-12-05)', () => {
  describe('pot_log-Plan → `.subckt`-Block', () => {
    // Plan wie `pot_log.asc`: zwei Resistoren `{Ra}`/`{Rb}` (Synthese,
    // Value aus dem Instanz-Attribut), `!.param`-TEXTs + `!.op`,
    // FLAGs `1`/`2`/`3`. Geometrie wie die echte Datei (res-Pins
    // (16,16)/(16,96), Instanzen (192,48)/(192,160) R0).
    const POT_LOG_RAW = [
      'Version 4',
      'SHEET 1 880 680',
      'WIRE 208 48 160 48',
      'WIRE 208 64 208 48',
      'WIRE 208 160 208 144',
      'WIRE 208 160 160 160',
      'WIRE 208 176 208 160',
      'WIRE 208 272 208 256',
      'WIRE 208 272 160 272',
      'FLAG 160 48 1',
      'FLAG 160 160 2',
      'FLAG 160 272 3',
      'SYMBOL res 192 48 R0',
      'SYMATTR InstName R1',
      'SYMATTR Value {Ra}',
      'SYMBOL res 192 160 R0',
      'SYMATTR InstName R2',
      'SYMATTR Value {Rb}',
      'TEXT 288 96 Left 2 !.param Ra=R*((Valmin/100)**2.7179)',
      'TEXT 304 96 Left 2 !.op',
      'TEXT 304 208 Left 2 !.param Rb=R*(1-((Valmin/100)**2.7179))',
      'TEXT 440 -24 Left 2 !.param Valmin=Val+0.01',
    ].join('\n');

    const POT_LOG_AST = ast({
      wires: [
        { x1: 208, y1: 48, x2: 160, y2: 48 },
        { x1: 208, y1: 64, x2: 208, y2: 48 },
        { x1: 208, y1: 160, x2: 208, y2: 144 },
        { x1: 208, y1: 160, x2: 160, y2: 160 },
        { x1: 208, y1: 176, x2: 208, y2: 160 },
        { x1: 208, y1: 272, x2: 208, y2: 256 },
        { x1: 208, y1: 272, x2: 160, y2: 272 },
      ],
      flags: [
        { x: 160, y: 48, name: '1' },
        { x: 160, y: 160, name: '2' },
        { x: 160, y: 272, name: '3' },
      ],
      symbols: [
        sym('res', 192, 48, 'R0', { InstName: 'R1', Value: '{Ra}' }),
        sym('res', 192, 160, 'R0', { InstName: 'R2', Value: '{Rb}' }),
      ],
      texts: [
        cmd('!.param Ra=R*((Valmin/100)**2.7179)'),
        cmd('!.op'),
        cmd('!.param Rb=R*(1-((Valmin/100)**2.7179))'),
        cmd('!.param Valmin=Val+0.01'),
      ],
    });

    const symbols = new Map<string, AsySymbol>([
      ['res', asy([pin(16, 16), pin(16, 96)])],
      [
        'pot_log',
        asy([
          pin(16, 16, { PinName: '1', SpiceOrder: '1' }),
          pin(-32, 64, { PinName: '2', SpiceOrder: '2' }),
          pin(16, 112, { PinName: '3', SpiceOrder: '3' }),
        ]),
      ],
    ]);

    it('ersetzt den Eintrag durch den `.subckt`-Text (Ports, Bauteil-Zeilen, `.param` ohne `!`, `.op` entfernt, `.ends`)', () => {
      const models = new Map<string, string>([
        ['pot_log.asc', POT_LOG_RAW],
        ['other.lib', '.subckt other 1 0\nR1 1 0 1k\n.ends other'],
      ]);
      const { parse } = planParser(new Map([[POT_LOG_RAW, POT_LOG_AST]]));
      const out = expectOk(extractBlockSubckts(models, symbols, parse));
      expect(out.get('pot_log.asc')).toBe(
        [
          '.subckt pot_log 1 2 3',
          'R1 1 2 {Ra}',
          'R2 2 3 {Rb}',
          '.param Ra=R*((Valmin/100)**2.7179)',
          '.param Rb=R*(1-((Valmin/100)**2.7179))',
          '.param Valmin=Val+0.01',
          '.ends pot_log',
        ].join('\n'),
      );
    });

    it('lässt andere Einträge unverändert und die Eingabe-Map unangetastet', () => {
      const other = '.subckt other 1 0\nR1 1 0 1k\n.ends other';
      const models = new Map<string, string>([
        ['pot_log.asc', POT_LOG_RAW],
        ['other.lib', other],
      ]);
      const { parse } = planParser(new Map([[POT_LOG_RAW, POT_LOG_AST]]));
      const out = expectOk(extractBlockSubckts(models, symbols, parse));
      expect(out.get('other.lib')).toBe(other);
      // Eingabe-Map unverändert (Extraktion erzeugt eine Kopie).
      expect(models.get('pot_log.asc')).toBe(POT_LOG_RAW);
      expect(models.size).toBe(2);
    });
  });

  describe('Einträge ohne Plan bleiben unverändert', () => {
    const symbols = new Map<string, AsySymbol>([
      ['blk', asy([pin(0, 0, { PinName: '1', SpiceOrder: '1' }), pin(50, 0, { PinName: '2', SpiceOrder: '2' })])],
    ]);

    it('erste Nicht-Leere-Zeile ≠ `Version 4` → unverändert, Parser nicht aufgerufen', () => {
      const raw = '.subckt blk 1 2\nR1 1 2 1k\n.ends blk';
      const models = new Map<string, string>([['blk.lib', raw]]);
      const { parse, calls } = planParser(new Map());
      const out = expectOk(extractBlockSubckts(models, symbols, parse));
      expect(out.get('blk.lib')).toBe(raw);
      expect(calls).toEqual([]);
    });

    it('Parse-Fehler (Parser → `null`) → unverändert', () => {
      const raw = 'Version 4\nSHEET 1 880 680\n';
      const models = new Map<string, string>([['blk.asc', raw]]);
      const { parse } = planParser(new Map()); // kein AST für `raw`
      const out = expectOk(extractBlockSubckts(models, symbols, parse));
      expect(out.get('blk.asc')).toBe(raw);
    });

    it('Symbol-Basename nicht in `symbols` → unverändert', () => {
      const raw = 'Version 4\n';
      const models = new Map<string, string>([['nosym.asc', raw]]);
      const { parse } = planParser(new Map([[raw, ast()]]));
      const out = expectOk(extractBlockSubckts(models, symbols, parse)); // kein `nosym`
      expect(out.get('nosym.asc')).toBe(raw);
    });
  });

  describe('Pin-Fehler (stabiler englischer Fehler, das UI rahmt ihn ein)', () => {
    const baseFlags = [{ x: 0, y: 0, name: '1' }, { x: 50, y: 0, name: '2' }];

    it('Pin ohne `PinName`/`name` → `block subcircuit … has no name` (k = 1-basierte `pinOrder()`-Position)', () => {
      const symbols = new Map<string, AsySymbol>([
        [
          'blk',
          asy([
            pin(0, 0, { PinName: '1', SpiceOrder: '1' }),
            pin(50, 0, { SpiceOrder: '2' }), // kein PinName, kein name
          ]),
        ],
      ]);
      const raw = 'Version 4\n';
      const models = new Map<string, string>([['blk.asc', raw]]);
      const { parse } = planParser(new Map([[raw, ast({ flags: baseFlags })]]));
      expect(expectErr(extractBlockSubckts(models, symbols, parse))).toEqual([
        `block subcircuit 'blk' pin 2 has no name`,
      ]);
    });

    it('Fallback: Pin ohne `PinName`-Property, aber mit `name`-Feld → Name wird genutzt', () => {
      const symbols = new Map<string, AsySymbol>([
        [
          'blk',
          asy([
            pin(0, 0, { PinName: '1', SpiceOrder: '1' }),
            pin(50, 0, { SpiceOrder: '2' }, '2'),
          ]),
        ],
      ]);
      const raw = 'Version 4\n';
      const models = new Map<string, string>([['blk.asc', raw]]);
      const { parse } = planParser(new Map([[raw, ast({ flags: baseFlags })]]));
      const out = expectOk(extractBlockSubckts(models, symbols, parse));
      expect(out.get('blk.asc')).toBe('.subckt blk 1 2\n.ends blk');
    });

    it('Pin ohne passendes Net-Label → `block subcircuit … has no net label …`', () => {
      const symbols = new Map<string, AsySymbol>([
        [
          'blk2',
          asy([
            pin(0, 0, { PinName: '1', SpiceOrder: '1' }),
            pin(50, 0, { PinName: 'Z', SpiceOrder: '2' }),
          ]),
        ],
      ]);
      const raw = 'Version 4\n';
      const models = new Map<string, string>([['blk2.asc', raw]]);
      // Nur FLAG `1` im Plan → `Z` hat kein Label.
      const { parse } = planParser(new Map([[raw, ast({ flags: [{ x: 0, y: 0, name: '1' }] })]]));
      expect(expectErr(extractBlockSubckts(models, symbols, parse))).toEqual([
        `block subcircuit 'blk2' pin 2 has no net label 'Z'`,
      ]);
    });

    it('Pin-Name-Match ist case-insensitiv (Pin `A` ↔ FLAG `a`) → Port = gematchter FLAG-Name `a`', () => {
      const symbols = new Map<string, AsySymbol>([
        [
          'blk3',
          asy([
            pin(0, 0, { PinName: 'A', SpiceOrder: '1' }),
            pin(50, 0, { PinName: 'B', SpiceOrder: '2' }),
          ]),
        ],
      ]);
      const raw = 'Version 4\n';
      const models = new Map<string, string>([['blk3.asc', raw]]);
      const { parse } = planParser(
        new Map([[raw, ast({ flags: [{ x: 0, y: 0, name: 'a' }, { x: 50, y: 0, name: 'b' }] })]]),
      );
      const out = expectOk(extractBlockSubckts(models, symbols, parse));
      // Ports = die gesanitizten FLAG-Namen (rgspice-Knotennamen sind
      // case-sensitiv → der rohe Pin-Name `A` wäre falsch).
      expect(out.get('blk3.asc')).toBe('.subckt blk3 a b\n.ends blk3');
    });
  });

  describe('`+`/`-`-FLAGs (fuse2-Muster) → gesanitizte Ports', () => {
    // Plan wie `fuse2.asc`: Resistor zwischen FLAG `+` und FLAG `-`.
    const FUSE2_RAW = 'Version 4\nSHEET 1 880 680\n';
    const FUSE2_AST = ast({
      flags: [
        { x: 100, y: 64, name: '+' },
        { x: 150, y: 64, name: '-' },
      ],
      symbols: [sym('res', 100, 64, 'R0', { InstName: 'R1', SpiceLine: 'R? 0 0 1k' })],
    });
    const symbols = new Map<string, AsySymbol>([
      ['res', asy([pin(0, 0), pin(50, 0)])],
      [
        'fuse2',
        asy([
          pin(0, 0, { PinName: '+', SpiceOrder: '1' }),
          pin(0, 50, { PinName: '-', SpiceOrder: '2' }),
        ]),
      ],
    ]);

    it('Pins `+`(1)/`-`(2) → `.subckt fuse2 _2b _2d` + Körperzeile + `.ends`', () => {
      const models = new Map<string, string>([['fuse2.asc', FUSE2_RAW]]);
      const { parse } = planParser(new Map([[FUSE2_RAW, FUSE2_AST]]));
      const out = expectOk(extractBlockSubckts(models, symbols, parse));
      expect(out.get('fuse2.asc')).toBe(
        ['.subckt fuse2 _2b _2d', 'R1 _2b _2d 1k', '.ends fuse2'].join('\n'),
      );
    });
  });

  describe('Port-Reihenfolge = `pinOrder()` (SpiceOrder-Sortierung), nicht Array-Reihenfolge', () => {
    it('Pins-Array 3/1/2 → Ports 1 2 3', () => {
      const symbols = new Map<string, AsySymbol>([
        [
          'blk',
          asy([
            pin(0, 0, { PinName: '3', SpiceOrder: '3' }),
            pin(25, 0, { PinName: '1', SpiceOrder: '1' }),
            pin(50, 0, { PinName: '2', SpiceOrder: '2' }),
          ]),
        ],
      ]);
      const raw = 'Version 4\n';
      const models = new Map<string, string>([['blk.asc', raw]]);
      const { parse } = planParser(
        new Map([
          [
            raw,
            ast({
              flags: [
                { x: 25, y: 0, name: '1' },
                { x: 50, y: 0, name: '2' },
                { x: 0, y: 0, name: '3' },
              ],
            }),
          ],
        ]),
      );
      const out = expectOk(extractBlockSubckts(models, symbols, parse));
      expect(out.get('blk.asc')).toBe('.subckt blk 1 2 3\n.ends blk');
    });
  });

  describe('Rekursion über Block-Symbole im Kind-Plan', () => {
    // Block-Symbol-asy: parameter-only `SpiceLine` → X-Zeile,
    // `referenced` = Symbol-Name (kein `Prefix X`).
    const blockAsy = (name: string): AsySymbol =>
      asy(
        [
          pin(0, 0, { PinName: name === 'inner' ? '1' : 'a', SpiceOrder: '1' }),
          pin(50, 0, { PinName: name === 'inner' ? '0' : 'b', SpiceOrder: '2' }),
        ],
        { SpiceLine: 'K=1' },
      );

    it('Kind-Plan mit eigenem Block-Symbol → beide Einträge ersetzt (tiefen-first)', () => {
      const symbols = new Map<string, AsySymbol>([
        ['res', asy([pin(16, 16), pin(16, 96)])],
        ['inner', blockAsy('inner')],
        ['outer', blockAsy('outer')],
      ]);
      // inner.asc: R1 zwischen FLAG `1`/`0` (res@(200,200) R0 → Pins
      // (216,216)/(216,296)). Raws unterscheiden sich (Parser-Map-Keys).
      const INNER_RAW = 'Version 4\nSHEET 1 880 680\n';
      const INNER_AST = ast({
        flags: [
          { x: 216, y: 216, name: '1' },
          { x: 216, y: 296, name: '0' },
        ],
        symbols: [sym('res', 200, 200, 'R0', { InstName: 'R1', Value: '1k' })],
      });
      // outer.asc: Block-Symbol `inner`@(200,200) R0 → Pins
      // (200,200)/(250,200), FLAGs `a`/`b`. InstName `X1` → Emitter-
      // Zeile `XX1 …` (Prefix-Verhalten wie „Netlist-Generator",
      // s. netlist.spec `XX1 1 0 R=1k`).
      const OUTER_RAW = 'Version 4\nSHEET 2 990 770\n';
      const OUTER_AST = ast({
        flags: [
          { x: 200, y: 200, name: 'a' },
          { x: 250, y: 200, name: 'b' },
        ],
        symbols: [sym('inner', 200, 200, 'R0', { InstName: 'X1' })],
      });
      const models = new Map<string, string>([
        ['outer.asc', OUTER_RAW],
        ['inner.asc', INNER_RAW],
      ]);
      const { parse } = planParser(
        new Map([
          [OUTER_RAW, OUTER_AST],
          [INNER_RAW, INNER_AST],
        ]),
      );
      const out = expectOk(extractBlockSubckts(models, symbols, parse));
      expect(out.get('inner.asc')).toBe(['.subckt inner 1 0', 'R1 1 0 1k', '.ends inner'].join('\n'));
      expect(out.get('outer.asc')).toBe(
        ['.subckt outer a b', 'XX1 a b inner params: K=1', '.ends outer'].join('\n'),
      );
    });

    it('Zyklus (Plan `a` enthält `b`, `b` enthält `a`) → `recursive block …`', () => {
      // Beide Block-Symbole: Pins PinName `p`/`q`, parameter-only
      // `SpiceLine` → X-Zeile, `referenced` = Symbol-Name.
      const cycAsy = (): AsySymbol =>
        asy(
          [
            pin(0, 0, { PinName: 'p', SpiceOrder: '1' }),
            pin(50, 0, { PinName: 'q', SpiceOrder: '2' }),
          ],
          { SpiceLine: 'K=1' },
        );
      const symbols = new Map<string, AsySymbol>([
        ['a', cycAsy()],
        ['b', cycAsy()],
      ]);
      const A_RAW = 'Version 4\nSHEET 1 880 680\n';
      const B_RAW = 'Version 4\nSHEET 2 990 770\n';
      const plans = new Map<string, Schematic>([
        [
          A_RAW,
          ast({
            flags: [
              { x: 100, y: 100, name: 'p' },
              { x: 150, y: 100, name: 'q' },
            ],
            symbols: [sym('b', 100, 100, 'R0', { InstName: 'X1' })],
          }),
        ],
        [
          B_RAW,
          ast({
            flags: [
              { x: 100, y: 100, name: 'p' },
              { x: 150, y: 100, name: 'q' },
            ],
            symbols: [sym('a', 100, 100, 'R0', { InstName: 'X2' })],
          }),
        ],
      ]);
      const models = new Map<string, string>([
        ['a.asc', A_RAW],
        ['b.asc', B_RAW],
      ]);
      const { parse } = planParser(plans);
      expect(expectErr(extractBlockSubckts(models, symbols, parse))).toEqual([`recursive block 'a'`]);
    });
  });

  describe('Mehrfehler-Sammlung (Task 39)', () => {
    it('Sammelt mehrere Generator-Fehler eines Block-Plans (comp.errors)', () => {
      const symbols = new Map<string, AsySymbol>([
        ['blk5', asy([pin(0, 0, { PinName: '1', SpiceOrder: '1' })], { SpiceLine: 'K=1' })],
      ]);
      const raw = 'Version 4\n';
      const models = new Map<string, string>([['blk5.asc', raw]]);
      const plan = ast({
        flags: [{ x: 0, y: 0, name: '1' }],
        symbols: [
          sym('foo', 100, 100, 'R0', { InstName: 'F1' }),
          sym('bar', 200, 100, 'R0', { InstName: 'B1' }),
        ],
      });
      const { parse } = planParser(new Map([[raw, plan]]));
      expect(expectErr(extractBlockSubckts(models, symbols, parse))).toEqual([
        'unresolved symbol "foo" (instance "F1")',
        'unresolved symbol "bar" (instance "B1")',
      ]);
    });

    it('Sammelt mehrere Pin-Fehler eines Eintrags (Reihenfolge: pinOrder)', () => {
      const symbols = new Map<string, AsySymbol>([
        [
          'blk4',
          asy([
            pin(0, 0, { PinName: '1', SpiceOrder: '1' }),
            pin(50, 0, { SpiceOrder: '2' }), // kein PinName, kein name
            pin(100, 0, { PinName: 'Z', SpiceOrder: '3' }), // kein Net-Label
          ]),
        ],
      ]);
      const raw = 'Version 4\n';
      const models = new Map<string, string>([['blk4.asc', raw]]);
      // Nur FLAG `1` im Plan → Pin 3 (`Z`) hat kein Label.
      const { parse } = planParser(new Map([[raw, ast({ flags: [{ x: 0, y: 0, name: '1' }] })]]));
      expect(expectErr(extractBlockSubckts(models, symbols, parse))).toEqual([
        `block subcircuit 'blk4' pin 2 has no name`,
        `block subcircuit 'blk4' pin 3 has no net label 'Z'`,
      ]);
    });

    it('Sammelt Fehler über mehrere Einträge (alle werden verarbeitet)', () => {
      const symbols = new Map<string, AsySymbol>([
        ['bad1', asy([pin(0, 0, { SpiceOrder: '1' })])], // kein Name
        ['bad2', asy([pin(0, 0, { PinName: 'X', SpiceOrder: '1' })])], // kein Label
      ]);
      const raw1 = 'Version 4\n';
      const raw2 = 'Version 4\nSHEET 2 880 680\n';
      const models = new Map<string, string>([
        ['bad1.asc', raw1],
        ['bad2.asc', raw2],
      ]);
      const { parse } = planParser(
        new Map([
          [raw1, ast({ flags: [] })],
          [raw2, ast({ flags: [] })],
        ]),
      );
      expect(expectErr(extractBlockSubckts(models, symbols, parse))).toEqual([
        `block subcircuit 'bad1' pin 1 has no name`,
        `block subcircuit 'bad2' pin 1 has no net label 'X'`,
      ]);
    });

    it('Dedupliziert identische Fehler über Einträge hinweg', () => {
      const blk = () =>
        asy([pin(0, 0, { PinName: '1', SpiceOrder: '1' })], { SpiceLine: 'K=1' });
      const symbols = new Map<string, AsySymbol>([
        ['e1', blk()],
        ['e2', blk()],
      ]);
      const raw1 = 'Version 4\n';
      const raw2 = 'Version 4\nSHEET 2 880 680\n';
      const badPlan = (): Schematic =>
        ast({
          flags: [{ x: 0, y: 0, name: '1' }],
          symbols: [sym('foo', 100, 100, 'R0', { InstName: 'F1' })],
        });
      const models = new Map<string, string>([
        ['e1.asc', raw1],
        ['e2.asc', raw2],
      ]);
      const { parse } = planParser(
        new Map([
          [raw1, badPlan()],
          [raw2, badPlan()],
        ]),
      );
      expect(expectErr(extractBlockSubckts(models, symbols, parse))).toEqual([
        'unresolved symbol "foo" (instance "F1")',
      ]);
    });
  });
});