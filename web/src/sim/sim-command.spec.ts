/**
 * Unit tests for the pure `.tran`/`.op` command logic (Task 58, docs
 * „Simulation Command Dialog (Task 58)" → „Required test cases" → „From
 * Task 58"). `parseSimCommand()`/`formatSimCommand()`/`isValidTstop()`
 * are pure (no DOM, no I/O) → direct tests with synthetic directive
 * texts.
 */

import {
  formatSimCommand,
  isValidTstop,
  parseSimCommand,
  SIM_COMMAND_SYNTAX,
  SimCommandState,
} from './sim-command';

// ---------------------------------------------------------------------------
// parseSimCommand
// ---------------------------------------------------------------------------

describe('parseSimCommand', () => {
  it('parses a full `.tran` (Tprint/Tstop/Tstart/Tmaxstep + options)', () => {
    const p = parseSimCommand('.tran 0 5 4995m 1u startup uic');
    expect(p).toEqual({
      kind: 'tran',
      tstop: '5',
      tstart: '4995m',
      tmaxstep: '1u',
      options: ['startup', 'uic'],
    });
  });

  it('parses a partial `.tran` — missing tokens stay empty strings', () => {
    expect(parseSimCommand('.tran 20u 10m')).toEqual({
      kind: 'tran',
      tstop: '10m',
      tstart: '',
      tmaxstep: '',
      options: [],
    });
    // Only `.tran` + Tprint → Tstop missing (invalid, but parseable).
    expect(parseSimCommand('.tran 0')).toMatchObject({ kind: 'tran', tstop: '' });
    // Bare `.tran` → everything empty.
    expect(parseSimCommand('.tran')).toMatchObject({ kind: 'tran', tstop: '' });
  });

  it('parses `.op` (with or without trailing content)', () => {
    expect(parseSimCommand('.op')).toEqual({ kind: 'op' });
    expect(parseSimCommand('!.op')).toEqual({ kind: 'op' });
  });

  it('is case-insensitive (keyword + option flags)', () => {
    // Options sit after the positional slots (Tprint/Tstop/Tstart/Tmaxstep)
    // — LTspice parses positionally, `STEADY` in the Tstart slot would be
    // a value, not a flag.
    const p = parseSimCommand('.TRAN 0 10M 0 1U STEADY NODISCARD Step uIC');
    expect(p).toMatchObject({ kind: 'tran', tstop: '10M', tstart: '0', tmaxstep: '1U' });
    expect(p?.options).toEqual(['steady', 'nodiscard', 'step', 'uic']);
  });

  it('strips a leading `!` and `;` comments (like the netlist generator)', () => {
    expect(parseSimCommand('!.tran 0 5 ; run it')).toMatchObject({
      kind: 'tran',
      tstop: '5',
    });
    expect(parseSimCommand('.tran 0 5 ; startup behind comment')).toMatchObject({
      kind: 'tran',
      options: [],
    });
  });

  it('returns null for anything that is not `.tran`/`.op`', () => {
    expect(parseSimCommand('.lib MaxTubes.lib')).toBeNull();
    expect(parseSimCommand('.param R=1k')).toBeNull();
    expect(parseSimCommand('.ac dec 10 1 1meg')).toBeNull();
    expect(parseSimCommand('')).toBeNull();
    expect(parseSimCommand('   ')).toBeNull();
    expect(parseSimCommand('free text')).toBeNull();
  });

  it('ignores unknown tokens after the positional slots', () => {
    const p = parseSimCommand('.tran 0 5 1 1u weird startup');
    expect(p?.options).toEqual(['startup']);
  });
});

// ---------------------------------------------------------------------------
// isValidTstop (minimal validation)
// ---------------------------------------------------------------------------

describe('isValidTstop', () => {
  it('accepts SPICE numbers with optional multiplier suffix', () => {
    for (const v of ['5', '10m', '20u', '4995m', '1.5', '.5', '3.', '1meg', '1k', '2G', '0.1n', '7f', '12t']) {
      expect(isValidTstop(v)).toBe(true);
    }
  });

  it('rejects empty and clearly non-numeric values', () => {
    for (const v of ['', '   ', 'abc', '5s', '10x', 'm5', '--3', '1,5']) {
      expect(isValidTstop(v)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// formatSimCommand
// ---------------------------------------------------------------------------

function tranState(partial: Partial<SimCommandState & { kind: 'tran' }> = {}): SimCommandState {
  return {
    kind: 'tran',
    tstop: '',
    tstart: '',
    tmaxstep: '',
    startup: false,
    steady: false,
    nodiscard: false,
    step: false,
    uic: false,
    ...partial,
  } as SimCommandState;
}

describe('formatSimCommand', () => {
  it('formats `.op`', () => {
    expect(formatSimCommand({ kind: 'op' })).toBe('.op');
  });

  it('uses the LTspice convention — fixed `Tprint = 0`, minimal fields', () => {
    expect(formatSimCommand(tranState({ tstop: '10m' }))).toBe('.tran 0 10m');
    expect(formatSimCommand(tranState({ tstop: '5', tstart: '4995m' }))).toBe(
      '.tran 0 5 4995m'
    );
    expect(
      formatSimCommand(tranState({ tstop: '5', tstart: '4995m', tmaxstep: '1u' }))
    ).toBe('.tran 0 5 4995m 1u');
  });

  it('omits trailing empty fields; `Tstart` becomes `0` when only `Tmaxstep` is set', () => {
    // Tmaxstep without Tstart: the positional `0` keeps Tmaxstep out of
    // the Tstart slot.
    expect(formatSimCommand(tranState({ tstop: '5', tmaxstep: '1u' }))).toBe(
      '.tran 0 5 0 1u'
    );
    // Both empty → nothing after Tstop.
    expect(formatSimCommand(tranState({ tstop: '5' }))).toBe('.tran 0 5');
  });

  it('appends options in the fixed order', () => {
    expect(
      formatSimCommand(
        tranState({ tstop: '5', uic: true, startup: true, steady: true, step: true })
      )
    ).toBe('.tran 0 5 startup steady step uic');
  });

  it('drops `nodiscard` without `steady`, keeps it with `steady`', () => {
    expect(formatSimCommand(tranState({ tstop: '5', nodiscard: true }))).toBe(
      '.tran 0 5'
    );
    expect(
      formatSimCommand(tranState({ tstop: '5', steady: true, nodiscard: true }))
    ).toBe('.tran 0 5 steady nodiscard');
  });
});

// ---------------------------------------------------------------------------
// Round trip
// ---------------------------------------------------------------------------

describe('parse → format → parse round trip', () => {
  it('keeps kind, fields and options stable', () => {
    const text = '.tran 0 5 4995m 1u startup steady nodiscard step uic';
    const parsed = parseSimCommand(text);
    expect(parsed).not.toBeNull();
    const state: SimCommandState =
      parsed?.kind === 'tran'
        ? {
            kind: 'tran',
            tstop: parsed.tstop ?? '',
            tstart: parsed.tstart ?? '',
            tmaxstep: parsed.tmaxstep ?? '',
            startup: parsed.options?.includes('startup') ?? false,
            steady: parsed.options?.includes('steady') ?? false,
            nodiscard: parsed.options?.includes('nodiscard') ?? false,
            step: parsed.options?.includes('step') ?? false,
            uic: parsed.options?.includes('uic') ?? false,
          }
        : { kind: 'op' };
    const formatted = formatSimCommand(state);
    // The options were already in the fixed order → identical text.
    expect(formatted).toBe(text);
    const reparsed = parseSimCommand(formatted);
    expect(reparsed).toEqual(parsed);
  });
});

// ---------------------------------------------------------------------------
// Syntax lines
// ---------------------------------------------------------------------------

describe('SIM_COMMAND_SYNTAX', () => {
  it('carries the spec syntax lines', () => {
    expect(SIM_COMMAND_SYNTAX.tran).toBe(
      '.tran <Tprint> <Tstop> [<Tstart> [<Tmaxstep>]] [<option> [<option>] ...]'
    );
    expect(SIM_COMMAND_SYNTAX.op).toBe('.op');
  });
});