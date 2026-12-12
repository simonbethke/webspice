/**
 * Operating-point report for the simulation dialog (2026-12-07, docs
 * „Ergebnis-Darstellung auf dem Plan" → „Operating-Point-Report im
 * Simulations-Dialog"). PURE module — no browser globals, no DOM.
 *
 * Two formatters for the simulation dialog's „Copy result" button
 * (2026-12-12): `formatOpReport` (the `.op` report text, LTspice
 * error-log style) and `formatTranCsv` (the `.tran` waveforms as CSV).
 *
 * `formatOpReport` formats the `.op` result (`SimulationResult` from
 * rgspice) like the LTspice error-log report (`Lumex_op_ltspice.txt`):
 * one line per waveform, `V(<node>): <value> voltage` / `I(<name>):
 * <value> device_current`, with the waveform name capitalized (rgspice
 * emits `v(…)`/`i(…)` lowercase). Number format follows the LTspice
 * report: up to 6 significant digits with trailing zeros stripped,
 * exponential form when the decimal exponent is < −4 or ≥ 6 (the C `%g`
 * rule), exponent zero-padded to at least 3 digits.
 */

import type { SimulationResult } from '../types/sim';

/**
 * Formats one number in the LTspice report style (module header).
 *
 * - `0` (and `-0`) → `0`;
 * - up to 6 significant digits, trailing zeros stripped (`224.7`,
 *   `320`, `5.001`);
 * - exponential form when the decimal exponent is < −4 or ≥ 6
 *   (`8.94684e-005`, `1.23457e+006`), decimal form otherwise
 *   (`0.000113092`);
 * - exponent with sign, zero-padded to at least 3 digits (`e-005`,
 *   `e-020`, `e+006`);
 * - negative values keep the `-` prefix.
 *
 * Non-finite values pass through as `String(value)` (defensive; the
 * solver does not produce them).
 */
export function formatOpNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return '0';
  // The decimal exponent comes from the exponential form — `toExponential`
  // rounds, so a value like 9.999995e-5 lands on exponent −4 (decimal).
  const sci = value.toExponential(5); // 1 + 5 fraction digits = 6 significant digits
  const eIndex = sci.indexOf('e');
  const exp = Number(sci.slice(eIndex + 1));
  if (exp < -4 || exp >= 6) {
    const mantissa = stripTrailingZeros(sci.slice(0, eIndex));
    return `${mantissa}e${padExponent(exp)}`;
  }
  // Decimal form: enough fraction digits for 6 significant digits total.
  return stripTrailingZeros(value.toFixed(Math.max(0, 5 - exp)));
}

/** Strips trailing zeros (and a dangling `.`) from a decimal string. */
function stripTrailingZeros(s: string): string {
  if (!s.includes('.')) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}

/** Exponent with sign, zero-padded to at least 3 digits (`-005`, `+006`). */
function padExponent(exp: number): string {
  const sign = exp < 0 ? '-' : '+';
  return `${sign}${Math.abs(exp).toString().padStart(3, '0')}`;
}

/**
 * Builds the report text: one line per waveform of the `SimulationResult`
 * (rgspice order: first all `v(<node>)` in order of appearance incl.
 * `v(0)`, then all `i(<name>)` in netlist order), joined with `\n`.
 * The waveform name is capitalized (`v(1)` → `V(1)`); the unit suffix
 * follows the LTspice report (`v(…)` → ` voltage`, `i(…)` →
 * ` device_current`). Waveforms with an unknown prefix keep their name
 * without a suffix (defensive). Waveforms without samples are skipped
 * (never throws).
 */
export function formatOpReport(result: SimulationResult): string {
  const lines: string[] = [];
  for (const waveform of result.waveforms) {
    if (waveform.points.length === 0) continue;
    const value = waveform.points[waveform.points.length - 1];
    const name = waveform.name;
    const lower = name.toLowerCase();
    let line = `${name.charAt(0).toUpperCase()}${name.slice(1)}: `;
    line += formatOpNumber(value);
    if (lower.startsWith('v(')) line += ' voltage';
    else if (lower.startsWith('i(')) line += ' device_current';
    lines.push(line);
  }
  return lines.join('\n');
}

/**
 * Builds a CSV export of a `.tran` result for the „Copy result" button
 * (2026-12-12, docs „Behavior of `<app-root>`" → „Copy result button").
 * Header `time,<waveform names>` (rgspice order), then one row per time
 * sample of `times`. Numbers use `String(value)` — decimal **point**,
 * locale-independent (spreadsheet-friendly). Waveforms without samples
 * are skipped (never in the header); a waveform with fewer samples than
 * `times` gets an empty cell for the missing rows (defensive). Empty
 * `times` → header line only (never throws).
 */
export function formatTranCsv(result: SimulationResult): string {
  const waveforms = result.waveforms.filter((w) => w.points.length > 0);
  const rows: string[] = [['time', ...waveforms.map((w) => w.name)].join(',')];
  for (let i = 0; i < result.times.length; i++) {
    const cells: string[] = [String(result.times[i])];
    for (const waveform of waveforms) {
      cells.push(i < waveform.points.length ? String(waveform.points[i]) : '');
    }
    rows.push(cells.join(','));
  }
  return rows.join('\n');
}