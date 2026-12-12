/**
 * Unit tests for the operating-point report formatter (2026-12-07, docs
 * „Ergebnis-Darstellung auf dem Plan" → „Operating-Point-Report im
 * Simulations-Dialog" + „Required test cases" → „Ab 2026-12-07").
 *
 * `op-report.ts` is PURE (no DOM, no I/O): direct tests with synthetic
 * numbers and `SimulationResult`s. The number format mirrors the
 * LTspice error-log report (`Lumex_op_ltspice.txt`): 6 significant
 * digits, trailing zeros stripped, exponential when the decimal
 * exponent is < −4 or ≥ 6, exponent zero-padded to 3 digits.
 */

import { formatOpNumber, formatOpReport, formatTranCsv } from './op-report';
import type { SimulationResult } from '../types/sim';

describe('formatOpNumber', () => {
  it('zero → `0` (also -0)', () => {
    expect(formatOpNumber(0)).toBe('0');
    expect(formatOpNumber(-0)).toBe('0');
  });

  it('integers without decimals (`320`, `-15`)', () => {
    expect(formatOpNumber(320)).toBe('320');
    expect(formatOpNumber(-15)).toBe('-15');
  });

  it('up to 6 significant digits, trailing zeros stripped', () => {
    expect(formatOpNumber(5.001)).toBe('5.001');
    expect(formatOpNumber(224.7)).toBe('224.7');
    expect(formatOpNumber(1.2345678)).toBe('1.23457');
    expect(formatOpNumber(1234.56789)).toBe('1234.57');
  });

  it('decimal exponent -4 → decimal form (`0.000113092`)', () => {
    expect(formatOpNumber(0.000113092)).toBe('0.000113092');
    expect(formatOpNumber(0.0001)).toBe('0.0001');
  });

  it('decimal exponent -5 → exponential form (`8.94684e-005`)', () => {
    expect(formatOpNumber(0.0000894684)).toBe('8.94684e-005');
    expect(formatOpNumber(1.0013e-9)).toBe('1.0013e-009');
    expect(formatOpNumber(9.0169e-20)).toBe('9.0169e-020');
  });

  it('decimal exponent 5 → decimal form; 6 → exponential (`1.23457e+006`)', () => {
    expect(formatOpNumber(12345.6789)).toBe('12345.7');
    expect(formatOpNumber(1234567)).toBe('1.23457e+006');
  });

  it('exponent zero-padded to at least 3 digits; mantissa zeros stripped', () => {
    expect(formatOpNumber(1e-5)).toBe('1e-005');
    expect(formatOpNumber(1e-12)).toBe('1e-012');
    expect(formatOpNumber(1e6)).toBe('1e+006');
  });

  it('negative values keep the `-` prefix', () => {
    expect(formatOpNumber(-0.005)).toBe('-0.005');
    expect(formatOpNumber(-0.0000894684)).toBe('-8.94684e-005');
  });

  it('non-finite values pass through (defensive)', () => {
    expect(formatOpNumber(NaN)).toBe('NaN');
    expect(formatOpNumber(Infinity)).toBe('Infinity');
  });
});

describe('formatOpReport', () => {
  /** Reference result shape (spec `REFERENCE_SIM_JSON`: rgspice order). */
  const result = (waveforms: SimulationResult['waveforms']): SimulationResult => ({
    title: null,
    times: [0],
    waveforms,
    warnings: [],
  });

  it('one line per waveform, rgspice order, names capitalized (reference result)', () => {
    const text = formatOpReport(
      result([
        { name: 'v(1)', points: [5.001] },
        { name: 'v(0)', points: [0] },
        { name: 'i(R1)', points: [0.005] },
        { name: 'i(V1)', points: [-0.005] },
      ]),
    );
    expect(text).toBe(
      [
        'V(1): 5.001 voltage',
        'V(0): 0 voltage',
        'I(R1): 0.005 device_current',
        'I(V1): -0.005 device_current',
      ].join('\n'),
    );
  });

  it('unit suffix follows the waveform kind; unknown prefix → no suffix', () => {
    const text = formatOpReport(
      result([
        { name: 'v(2)', points: [224.7] },
        { name: 'i(L1)', points: [1e-9] },
        { name: 'wx(1)', points: [1] },
      ]),
    );
    expect(text).toBe(
      ['V(2): 224.7 voltage', 'I(L1): 1e-009 device_current', 'Wx(1): 1'].join('\n'),
    );
  });

  it('waveforms without samples are skipped (never throws)', () => {
    const text = formatOpReport(
      result([
        { name: 'v(1)', points: [] },
        { name: 'v(2)', points: [2] },
      ]),
    );
    expect(text).toBe('V(2): 2 voltage');
  });

  it('no waveforms → empty string', () => {
    expect(formatOpReport(result([]))).toBe('');
  });
});

describe('formatTranCsv', () => {
  /** `.tran` result shape (spec `TRAN_SIM_JSON`: 3 samples, 2 waves). */
  const tranResult = (
    times: number[],
    waveforms: SimulationResult['waveforms'],
  ): SimulationResult => ({ title: null, times, waveforms, warnings: [] });

  it('header `time,<names>` + one row per sample (numbers via String())', () => {
    const csv = formatTranCsv(
      tranResult([0, 0.0005, 0.001], [
        { name: 'v(1)', points: [5, 4.2, 2.501] },
        { name: 'v(0)', points: [0, 0, 0] },
      ]),
    );
    expect(csv).toBe(
      ['time,v(1),v(0)', '0,5,0', '0.0005,4.2,0', '0.001,2.501,0'].join('\n'),
    );
  });

  it('waveforms without samples are skipped (not in the header either)', () => {
    const csv = formatTranCsv(
      tranResult([0, 1], [
        { name: 'v(1)', points: [] },
        { name: 'i(R1)', points: [1, 2] },
      ]),
    );
    expect(csv).toBe(['time,i(R1)', '0,1', '1,2'].join('\n'));
  });

  it('missing samples → empty cell (defensive)', () => {
    const csv = formatTranCsv(
      tranResult([0, 1, 2], [{ name: 'v(1)', points: [7] }]),
    );
    expect(csv).toBe(['time,v(1)', '0,7', '1,', '2,'].join('\n'));
  });

  it('empty `times` → header line only', () => {
    const csv = formatTranCsv(
      tranResult([], [{ name: 'v(1)', points: [1] }]),
    );
    expect(csv).toBe('time,v(1)');
  });
});