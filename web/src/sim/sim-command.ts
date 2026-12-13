import { stripSpiceComment } from './netlist';

/**
 * Task 58 (docs „Simulation Command Dialog (Task 58)"): PURE `.tran`/`.op`
 * simulation-command logic for the „Edit Simulation Command" dialog —
 * parsing of an existing directive text, formatting of the dialog state,
 * and the minimal validation. No browser globals (same rule as
 * `netlist.ts`): everything here runs in the unit tests unchanged.
 */

/** The two analyses the dialog covers (Task 58; `.ac`/`.dc`/`.noise`/`.tf`
 *  are out of scope). */
export type SimCommandKind = 'tran' | 'op';

/** Parsed directive: the kind plus whatever the text carries. Fields are
 *  empty strings when the text omits them (unknown/empty → empty). */
export interface ParsedSimCommand {
  kind: SimCommandKind;
  /** `.tran` only: stop time (`Tstop`) — required for validity. */
  tstop?: string;
  /** `.tran` only: time to start saving data (`Tstart`). */
  tstart?: string;
  /** `.tran` only: maximum timestep (`Tmaxstep`). */
  tmaxstep?: string;
  /** Recognized option flags, in the order they appeared (case preserved
   *  as the canonical lowercase flag names). */
  options?: string[];
}

/** The Transient tab state of the dialog (all fields are raw strings —
 *  SPICE values like `10m`/`4995m` are never converted). */
export interface SimTranState {
  kind: 'tran';
  tstop: string;
  tstart: string;
  tmaxstep: string;
  startup: boolean;
  steady: boolean;
  nodiscard: boolean;
  step: boolean;
  uic: boolean;
}

/** The `DC op pnt` tab state (no parameters — spec 2.6). */
export interface SimOpState {
  kind: 'op';
}

export type SimCommandState = SimTranState | SimOpState;

/** The recognized Transient option flags, in the fixed generation order
 *  (`nodiscard` only with `steady` — enforced in `formatSimCommand` and
 *  by the dialog). */
const TRAN_OPTION_ORDER = ['startup', 'steady', 'nodiscard', 'step', 'uic'] as const;

/** Static syntax lines of the dialog's lower area (spec sections 2.1/2.6;
 *  the label „Syntax:" comes from i18n, the lines themselves are
 *  language-independent). */
export const SIM_COMMAND_SYNTAX: Record<SimCommandKind, string> = {
  tran: '.tran <Tprint> <Tstop> [<Tstart> [<Tmaxstep>]] [<option> [<option>] ...]',
  op: '.op',
};

/**
 * Parses a directive text (with or without the leading `!`, `;` comments
 * stripped like the netlist generator) into the dialog state. The first
 * token decides the kind, case-insensitively: `.tran` → Transient,
 * `.op` → DC op pnt; anything else (`.lib`, `.param`, garbage, empty) →
 * `null`. Parsing is **lenient**: `.tran` tokens map positionally
 * (`Tprint`, `Tstop`, `Tstart`, `Tmaxstep`), missing tokens stay empty
 * strings; option flags are recognized wherever they appear (case
 * insensitive), unknown tokens are ignored. Validity is a separate check
 * (`isValidTstop` + the dialog's field state).
 */
export function parseSimCommand(text: string): ParsedSimCommand | null {
  // Leading `!` (the AST stores directives verbatim including the prefix)
  // and `;` end-of-line comments (shared with the netlist generator).
  const cleaned = stripSpiceComment(text.replace(/^!/, '')).trim();
  const tokens = cleaned.split(/\s+/).filter((t) => t !== '');
  const first = (tokens[0] ?? '').toLowerCase();
  if (first === '.op') return { kind: 'op' };
  if (first !== '.tran') return null;
  const parsed: ParsedSimCommand = {
    kind: 'tran',
    // `.tran <Tprint> <Tstop> [<Tstart> [<Tmaxstep>]]`: Tprint is not a
    // dialog field (LTspice generation fixes it to `0`), so only the
    // positional slots from Tstop on are read.
    tstop: tokens[2] ?? '',
    tstart: tokens[3] ?? '',
    tmaxstep: tokens[4] ?? '',
    options: [],
  };
  for (const token of tokens.slice(5)) {
    const lower = token.toLowerCase();
    if ((TRAN_OPTION_ORDER as readonly string[]).includes(lower)) {
      parsed.options?.push(lower);
    }
  }
  return parsed;
}

/**
 * Minimal validation of a `Tstop` value (Task 58): a SPICE number —
 * digits with an optional decimal point plus an optional multiplier
 * suffix (`f p n u m k meg g t`, case-insensitive; `M` = milli as in
 * SPICE). Empty or clearly non-numeric values are invalid; no further
 * checks (e. g. `Tstart > Tstop` are out of scope).
 */
export function isValidTstop(value: string): boolean {
  const v = value.trim();
  if (v === '') return false;
  return /^(\d+(\.\d*)?|\.\d+)(meg|[fgpnumkgt])?$/i.test(v);
}

/**
 * Formats the dialog state into the directive text (without the leading
 * `!` — the dialog re-adds it when writing the AST).
 *
 * `.tran` follows the LTspice convention with the fixed `Tprint = 0`:
 * `.tran 0 <Tstop> [<Tstart> [<Tmaxstep>]] [<options> …]` — trailing
 * empty fields are omitted; `Tstart` is written as `0` when `Tmaxstep`
 * is set but `Tstart` is empty (positional necessity — otherwise
 * `Tmaxstep` would land in the `Tstart` slot). Options follow the fixed
 * order `startup steady nodiscard step uic`; `nodiscard` is dropped
 * without `steady` (the flag is meaningless on its own).
 */
export function formatSimCommand(state: SimCommandState): string {
  if (state.kind === 'op') return '.op';
  const parts = ['.tran', '0', state.tstop.trim()];
  const tstart = state.tstart.trim();
  const tmaxstep = state.tmaxstep.trim();
  if (tstart !== '') {
    parts.push(tstart);
    if (tmaxstep !== '') parts.push(tmaxstep);
  } else if (tmaxstep !== '') {
    parts.push('0', tmaxstep); // positional placeholder for Tstart
  }
  if (state.startup) parts.push('startup');
  if (state.steady) {
    parts.push('steady');
    if (state.nodiscard) parts.push('nodiscard');
  }
  if (state.step) parts.push('step');
  if (state.uic) parts.push('uic');
  return parts.join(' ');
}