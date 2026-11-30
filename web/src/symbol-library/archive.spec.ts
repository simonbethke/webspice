/**
 * Unit-Tests JSON-Bibliotheks-Archiv (Task 27; docs „Nutzer-Symbolbibliothek
 * (Web)“ → „Export (JSON-Bibliotheks-Archiv, Task 27)“ + „Required test
 * cases“ → „Ab Task 27“).
 *
 * `archive.ts` ist pure (kein DOM, keine I/O) → direkte Tests mit
 * synthetischen `StoredSymbol`-Arrays.
 */

import { AsySymbol } from '../types/ast';
import { StoredSymbol } from './idb';
import { ARCHIVE_FORMAT, ARCHIVE_VERSION, archiveToSymbols, libraryToArchive } from './archive';

function minimalSymbol(symbolType: string = 'CELL'): AsySymbol {
  return {
    version: '4',
    symbolType,
    properties: { Value: '1N4148' },
    windows: [],
    graphics: [],
    texts: [],
    pins: [],
  };
}

function entries(names: readonly string[], source: string, importedAt: number): StoredSymbol[] {
  return names.map((name) => ({
    name,
    raw: `// ${name}.asy (Raw)`,
    symbol: minimalSymbol(),
    source,
    importedAt,
  }));
}

describe('archive.ts (Task 27)', () => {
  describe('Round-trip', () => {
    it('archiveToSymbols(libraryToArchive(X)) == X (alle Felder inkl. `raw`)', () => {
      const symbols = entries(['diode', 'cap', 'res'], 'korpus-a', 12345);
      const json = libraryToArchive(symbols, 999);
      const { symbols: back, skipped } = archiveToSymbols(json);
      expect(skipped).toBe(0);
      expect(back).toEqual(symbols);
    });

    it('`format`/`version` sind die dokumentierten Konstanten', () => {
      expect(ARCHIVE_FORMAT).toBe('webspice-library');
      expect(ARCHIVE_VERSION).toBe(1);
      const parsed = JSON.parse(libraryToArchive(entries(['a'], 's', 1), 2)) as {
        format: string;
        version: number;
      };
      expect(parsed.format).toBe(ARCHIVE_FORMAT);
      expect(parsed.version).toBe(ARCHIVE_VERSION);
    });

    it('`exportedAt` wird übergeben (deterministisch)', () => {
      const parsed = JSON.parse(libraryToArchive(entries(['a'], 's', 1), 42)) as {
        exportedAt: number;
      };
      expect(parsed.exportedAt).toBe(42);
    });

    it('leere Bibliothek → gültiges Archiv mit leeren `symbols` (Export-Seite wirft nicht)', () => {
      const json = libraryToArchive([], 1);
      const parsed = JSON.parse(json) as { symbols: unknown };
      expect(parsed.symbols).toEqual([]);
      // Re-Import leeren Archivs = kein Import (kein harter Fehler im
      // Viewer nötig — `archiveToSymbols` wirft klar, s. unten).
      expect(() => archiveToSymbols(json)).toThrow();
    });
  });

  describe('Eintrags-Validierung', () => {
    it('ungültige Einträge (symbol kein Objekt, `name` leer) → `skipped`, kein Wurf', () => {
      const good = entries(['diode'], 's', 1);
      const json = JSON.stringify({
        format: 'webspice-library',
        version: 1,
        exportedAt: 1,
        symbols: [
          ...good,
          { name: '', raw: 'r', symbol: minimalSymbol(), source: 's', importedAt: 1 },
          { name: 'x', raw: 'r', symbol: 'kein-objekt', source: 's', importedAt: 1 },
          { name: 'y', raw: 5, symbol: minimalSymbol(), source: 's', importedAt: 1 },
          { name: 'z', raw: 'r', symbol: minimalSymbol(), source: 's', importedAt: 'keine-zahl' },
          { name: 'w', raw: 'r', symbol: null, source: 's', importedAt: 1 },
          'kein-objekt',
        ],
      });
      const { symbols, skipped } = archiveToSymbols(json);
      expect(skipped).toBe(6);
      expect(symbols).toEqual(good);
    });
  });

  describe('Format-/Versions-Fehler (klare, abfängbare `Error`)', () => {
    it('kein gültiges JSON → Error', () => {
      expect(() => archiveToSymbols('gar kein json')).toThrow(/kein gültiges JSON/);
      expect(() => archiveToSymbols('')).toThrow(/kein gültiges JSON/);
    });

    it('falsches `format`-Feld bzw. fremde `version` → Error', () => {
      const symbols = [{ name: 'a', raw: 'r', symbol: minimalSymbol(), source: 's', importedAt: 1 }];
      expect(() =>
        archiveToSymbols(
          JSON.stringify({ format: 'anderes', version: 1, exportedAt: 1, symbols }),
        ),
      ).toThrow(/format/);
      expect(() =>
        archiveToSymbols(
          JSON.stringify({ format: 'webspice-library', version: 2, exportedAt: 1, symbols }),
        ),
      ).toThrow(/version/);
      // Kein Objekt-Root (Array/String/Null) → ebenfalls Error.
      expect(() => archiveToSymbols(JSON.stringify([1, 2]))).toThrow(/format/);
      expect(() => archiveToSymbols('null')).toThrow(/format/);
    });

    it('`symbols` kein Array → Error', () => {
      expect(() =>
        archiveToSymbols(JSON.stringify({ format: 'webspice-library', version: 1, exportedAt: 1 })),
      ).toThrow(/symbols/);
    });

    it('0 gültige Einträge (leeres `symbols`) → Error', () => {
      expect(() =>
        archiveToSymbols(
          JSON.stringify({ format: 'webspice-library', version: 1, exportedAt: 1, symbols: [] }),
        ),
      ).toThrow(/keine gültigen Symbole/);
      // Nur ungültige Einträge → ebenfalls 0 gültig → Error.
      expect(() =>
        archiveToSymbols(
          JSON.stringify({
            format: 'webspice-library',
            version: 1,
            exportedAt: 1,
            symbols: [{ name: '', raw: 'r', symbol: {}, source: 's', importedAt: 1 }],
          }),
        ),
      ).toThrow(/keine gültigen Symbole/);
    });
  });
});
