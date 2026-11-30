/**
 * JSON-Bibliotheks-Archiv (Task 27, docs „Nutzer-Symbolbibliothek (Web)"
 * → „Export (JSON-Bibliotheks-Archiv, Task 27)").
 *
 * Selbstbeschreibendes Round-trip-Format (bewusst kein re-paketiertes
 * `.asy`): exportierte Bibliotheken lassen sich später wieder importieren.
 * PURE — kein DOM, keine I/O: beide Funktionen arbeiten auf Strings bzw.
 * Arrays und werfen bei strukturell ungültigen Archiven einen klaren,
 * abfängbaren `Error` (Viewer → bestehendes Fehler-Panel).
 */

import { AsySymbol } from '../types/ast';
import { StoredSymbol } from './idb';

/** `format`-Feld des Archivs (exakter Wert in `archive.spec.ts` gesichert). */
export const ARCHIVE_FORMAT = 'webspice-library';
/** `version` des Archiv-Formats (nur `1`; `version ≥ 2` = out of scope). */
export const ARCHIVE_VERSION = 1;

/** Root-Objekt des Archivs (s. docs „Export (JSON-Bibliotheks-Archiv)"). */
export interface LibraryArchive {
  format: string;
  version: number;
  /** Export-Zeitpunkt (epoch ms). */
  exportedAt: number;
  /** Alle Bibliotheks-Einträge (Reihenfolge = Import-Reihenfolge). */
  symbols: Array<{
    name: string;
    raw: string;
    symbol: AsySymbol;
    source: string;
    importedAt: number;
  }>;
}

/**
 * Serialisiert die Bibliothek als Archiv-JSON-String (2-SP-Zeilen,
 * `JSON.stringify`-Output). `exportedAt` wird vom Rufer übergeben
 * (Testbarkeit — keine impliziten Zeit-Abhängigkeiten).
 */
export function libraryToArchive(symbols: readonly StoredSymbol[], exportedAt: number): string {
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
  };
  return JSON.stringify(archive, null, 2);
}

/**
 * Parst ein Archiv-JSON und validiert es (docs „Export (JSON-Bibliotheks-Archiv)"):
 * - `JSON.parse`-Fehler, falsches `format`-Feld, fremde `version`,
 *   kein Objekt-Root oder `symbols` kein Array → `Error` (abfängbar);
 * - ungültige **Einträge** (`name` leer/nicht String, `raw`/`source`
 *   nicht String, `importedAt` keine endliche Zahl, `symbol` kein
 *   Objekt) → übersprungen und in `skipped` gezählt (kein Wurf);
 * - 0 gültige Einträge → `Error` (leeres/abgesagtes Archiv ist kein
 *   Import — die Bibliothek bleibt unverändert).
 *
 * @returns `{ symbols, skipped }` (`symbols` nur die gültigen Einträge)
 */
export function archiveToSymbols(json: string): { symbols: StoredSymbol[]; skipped: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Bibliotheks-Archiv: kein gültiges JSON');
  }
  if (!isRecord(parsed) || parsed.format !== ARCHIVE_FORMAT || parsed.version !== ARCHIVE_VERSION) {
    throw new Error(
      `Bibliotheks-Archiv: erwartet format "${ARCHIVE_FORMAT}" version ${ARCHIVE_VERSION}`,
    );
  }
  if (!Array.isArray(parsed.symbols)) {
    throw new Error('Bibliotheks-Archiv: "symbols" fehlt oder ist kein Array');
  }
  const symbols: StoredSymbol[] = [];
  let skipped = 0;
  for (const entry of parsed.symbols) {
    // Einträge werden einzeln validiert; ungültige Einträge werden
    // übersprungen (`skipped`), nicht geworfen (docs „Export …").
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
  if (symbols.length === 0) {
    throw new Error('Bibliotheks-Archiv: keine gültigen Symbole');
  }
  return { symbols, skipped };
}

/** Strukturierte Prüfung: `unknown` ist ein (nicht-null) Objekt. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `AsySymbol`-Prüfung: Objekt-Root genügt (Einzel-Felder des geparsten
 * Symbols werden vom Renderer/der WASM-Parse-Layer validiert; hier zählt
 * nur die Archiv-Struktur).
 */
function isAsySymbol(value: unknown): value is AsySymbol {
  return isRecord(value);
}
