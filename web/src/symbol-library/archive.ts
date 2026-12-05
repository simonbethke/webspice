/**
 * JSON library archive (Task 27, Task 32: v2 + models; docs
 * „Nutzer-Symbolbibliothek (Web)" → „Export (JSON-Bibliotheks-Archiv)").
 *
 * Self-describing round-trip format (deliberately not a re-packaged
 * `.asy`): exported libraries can be re-imported later.
 * Exports **version 2** (`symbols` + `models`); import accepts
 * **versions 1 and 2** (v1 without `models` = library without models,
 * backwards compatibility).
 * PURE — no DOM, no I/O: both functions work on strings or arrays and
 * throw a clear, catchable `Error` for structurally invalid archives
 * (Viewer → existing error panel).
 */

import { AsySymbol } from '../types/ast';
import { StoredModel, StoredSymbol } from './idb';

/** `format` field of the archive (exact value secured in `archive.spec.ts`). */
export const ARCHIVE_FORMAT = 'webspice-library';
/** `version` of the exported archive format (Task 32: `2`; import accepts `1` and `2`). */
export const ARCHIVE_VERSION = 2;

/** Root object of the archive (see docs „Export (JSON-Bibliotheks-Archiv)"). */
export interface LibraryArchive {
  format: string;
  version: number;
  /** Export timestamp (epoch ms). */
  exportedAt: number;
  /** All symbol entries (order = import order). */
  symbols: Array<{
    name: string;
    raw: string;
    symbol: AsySymbol;
    source: string;
    importedAt: number;
  }>;
  /** All model entries (Task 32; v1 archives do not have this field). */
  models: Array<{
    name: string;
    raw: string;
    source: string;
    importedAt: number;
  }>;
}

/**
 * Serializes the library as archive JSON string (2-space lines,
 * `JSON.stringify` output, version 2). `exportedAt` is passed by the
 * caller (testability — no implicit time dependencies).
 */
export function libraryToArchive(
  symbols: readonly StoredSymbol[],
  models: readonly StoredModel[],
  exportedAt: number,
): string {
  const archive: LibraryArchive = {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    exportedAt,
    symbols: symbols.map((s) => ({
      name: s.name,
      raw: s.raw,
      symbol: s.symbol,
      source: s.source,
      importedAt: s.importedAt,
    })),
    models: models.map((m) => ({
      name: m.name,
      raw: m.raw,
      source: m.source,
      importedAt: m.importedAt,
    })),
  };
  return JSON.stringify(archive, null, 2);
}

/**
 * Parses an archive JSON and validates it (docs „Export (JSON-Bibliotheks-Archiv)"):
 * - `JSON.parse` errors, wrong `format` field, `version` ≠ 1/2,
 *   non-object root or `symbols` not an array → `Error` (catchable);
 * - `models` (version 2) optional; v1 archives lack it → empty
 *   model set;
 * - invalid **entries** (symbols: `name` empty/not a string, `raw`/
 *   `source` not a string, `importedAt` not a finite number, `symbol`
 *   not an object; models: `name` empty/not a string, `raw`/`source`
 *   not a string, `importedAt` not a finite number) → skipped and
 *   counted in `skipped` (no throw);
 * - 0 valid entries **in total** (symbols and models) → `Error`
 *   (empty/corrupt archive is not an import — the library stays
 *   unchanged). An archive with 0 symbols but ≥ 1 valid model
 *   is a **valid** import.
 *
 * @returns `{ symbols, models, skipped }` (only the valid entries)
 */
export function archiveToLibrary(json: string): {
  symbols: StoredSymbol[];
  models: StoredModel[];
  skipped: number;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Bibliotheks-Archiv: kein gültiges JSON');
  }
  if (
    !isRecord(parsed) ||
    parsed.format !== ARCHIVE_FORMAT ||
    (parsed.version !== 1 && parsed.version !== ARCHIVE_VERSION)
  ) {
    throw new Error(
      `Bibliotheks-Archiv: erwartet format "${ARCHIVE_FORMAT}" version 1 oder ${ARCHIVE_VERSION}`,
    );
  }
  if (!Array.isArray(parsed.symbols)) {
    throw new Error('Bibliotheks-Archiv: "symbols" fehlt oder ist kein Array');
  }
  const rawModels: unknown = parsed.models;
  if (rawModels !== undefined && !Array.isArray(rawModels)) {
    throw new Error('Bibliotheks-Archiv: "models" ist kein Array');
  }
  const symbols: StoredSymbol[] = [];
  const models: StoredModel[] = [];
  let skipped = 0;
  for (const entry of parsed.symbols) {
    // Entries are validated individually; invalid entries are
    // skipped (`skipped`), not thrown (docs „Export …").
    if (
      !isRecord(entry) ||
      typeof entry.name !== 'string' ||
      entry.name.length === 0 ||
      typeof entry.raw !== 'string' ||
      typeof entry.source !== 'string' ||
      typeof entry.importedAt !== 'number' ||
      !Number.isFinite(entry.importedAt) ||
      !isAsySymbol(entry.symbol)
    ) {
      skipped += 1;
      continue;
    }
    symbols.push({
      name: entry.name,
      raw: entry.raw,
      symbol: entry.symbol,
      source: entry.source,
      importedAt: entry.importedAt,
    });
  }
  for (const entry of Array.isArray(rawModels) ? rawModels : []) {
    if (
      !isRecord(entry) ||
      typeof entry.name !== 'string' ||
      entry.name.length === 0 ||
      typeof entry.raw !== 'string' ||
      typeof entry.source !== 'string' ||
      typeof entry.importedAt !== 'number' ||
      !Number.isFinite(entry.importedAt)
    ) {
      skipped += 1;
      continue;
    }
    models.push({
      name: entry.name,
      raw: entry.raw,
      source: entry.source,
      importedAt: entry.importedAt,
    });
  }
  if (symbols.length === 0 && models.length === 0) {
    throw new Error('Bibliotheks-Archiv: keine gültigen Einträge');
  }
  return { symbols, models, skipped };
}

/** Structural check: `unknown` is a (non-null) object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `AsySymbol` check: object root suffices (individual fields of the parsed
 * symbol are validated by the renderer / the WASM parse layer; here only
 * the archive structure counts).
 */
function isAsySymbol(value: unknown): value is AsySymbol {
  return isRecord(value);
}
