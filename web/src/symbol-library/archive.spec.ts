/**
 * Unit tests for the JSON library archive (Task 27, Task 32: v2 + models; docs
 * „Nutzer-Symbolbibliothek (Web)“ → „Export (JSON-Bibliotheks-Archiv)“ +
 * „Required test cases“ → „Ab Task 27“ / „Ab Task 32“).
 *
 * `archive.ts` is pure (no DOM, no I/O) → direct tests with synthetic
 * `StoredSymbol`-`StoredModel` arrays.
 */

import { AsySymbol } from '../types/ast';
import { StoredModel, StoredSymbol } from './idb';
import { ARCHIVE_FORMAT, ARCHIVE_VERSION, archiveToLibrary, libraryToArchive } from './archive';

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

function modelEntries(names: readonly string[], source: string, importedAt: number): StoredModel[] {
  return names.map((name) => ({
    name,
    raw: `.model ${name} D (n=1)\n`,
    source,
    importedAt,
  }));
}

describe('archive.ts (Task 27, Task 32)', () => {
  describe('Round-trip', () => {
    it('archiveToLibrary(libraryToArchive(X)) == X (alle Felder inkl. `raw`)', () => {
      const symbols = entries(['diode', 'cap', 'res'], 'korpus-a', 12345);
      const json = libraryToArchive(symbols, [], 999);
      const { symbols: back, skipped } = archiveToLibrary(json);
      expect(skipped).toBe(0);
      expect(back).toEqual(symbols);
    });

    it('v2-Round-trip: Symbole UND Modelle überleben (alle Felder inkl. `raw`)', () => {
      const symbols = entries(['diode', 'cap'], 'korpus-a', 12345);
      const models = modelEntries(['standard.dio', 'mylib.sub'], 'korpus-a', 54321);
      const json = libraryToArchive(symbols, models, 999);
      const { symbols: backSymbols, models: backModels, skipped } = archiveToLibrary(json);
      expect(skipped).toBe(0);
      expect(backSymbols).toEqual(symbols);
      expect(backModels).toEqual(models);
    });

    it('`format`/`version` sind die dokumentierten Konstanten (Task 32: v2)', () => {
      expect(ARCHIVE_FORMAT).toBe('webspice-library');
      expect(ARCHIVE_VERSION).toBe(2);
      const parsed = JSON.parse(
        libraryToArchive(entries(['a'], 's', 1), [], 2),
      ) as { format: string; version: number };
      expect(parsed.format).toBe(ARCHIVE_FORMAT);
      expect(parsed.version).toBe(ARCHIVE_VERSION);
    });

    it('`exportedAt` wird übergeben (deterministisch)', () => {
      const parsed = JSON.parse(libraryToArchive(entries(['a'], 's', 1), [], 42)) as {
        exportedAt: number;
      };
      expect(parsed.exportedAt).toBe(42);
    });

    it('leere Bibliothek → gültiges Archiv mit leeren `symbols`/`models` (Export-Seite wirft nicht)', () => {
      const json = libraryToArchive([], [], 1);
      const parsed = JSON.parse(json) as { symbols: unknown; models: unknown };
      expect(parsed.symbols).toEqual([]);
      expect(parsed.models).toEqual([]);
      // Re-import of an empty archive = no import (no hard error needed
      // in the Viewer — `archiveToLibrary` throws clearly, see below).
      expect(() => archiveToLibrary(json)).toThrow();
    });
  });

  describe('Eintrags-Validierung', () => {
    it('ungültige Einträge (symbol kein Objekt, `name` leer) → `skipped`, kein Wurf', () => {
      const good = entries(['diode'], 's', 1);
      const json = JSON.stringify({
        format: 'webspice-library',
        version: 2,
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
      const { symbols, skipped } = archiveToLibrary(json);
      expect(skipped).toBe(6);
      expect(symbols).toEqual(good);
    });

    it('ungültige Modell-Einträge → `skipped` (inkl. `name` leer, `raw`/`importedAt` falscher Typ), kein Wurf', () => {
      const good = modelEntries(['standard.dio'], 's', 1);
      const json = JSON.stringify({
        format: 'webspice-library',
        version: 2,
        exportedAt: 1,
        symbols: [],
        models: [
          ...good,
          { name: '', raw: '.model a D (n=1)', source: 's', importedAt: 1 },
          { name: 'x.dio', raw: 5, source: 's', importedAt: 1 },
          { name: 'y.dio', raw: '.model y D (n=1)', source: 's', importedAt: 'keine-zahl' },
          { name: 'z.sub', raw: '.subckt z\n.ends', source: null, importedAt: 1 },
          'kein-objekt',
        ],
      });
      const { symbols, models, skipped } = archiveToLibrary(json);
      expect(symbols).toEqual([]);
      expect(models).toEqual(good);
      expect(skipped).toBe(5);
    });

    it('`models` vorhanden aber kein Array → Error', () => {
      expect(() =>
        archiveToLibrary(
          JSON.stringify({
            format: 'webspice-library',
            version: 2,
            exportedAt: 1,
            symbols: entries(['a'], 's', 1),
            models: 'kein-array',
          }),
        ),
      ).toThrow(/models/);
    });
  });

  describe('Format-/Versions-Fehler (klare, abfängbare `Error`)', () => {
    it('kein gültiges JSON → Error', () => {
      expect(() => archiveToLibrary('gar kein json')).toThrow(/kein gültiges JSON/);
      expect(() => archiveToLibrary('')).toThrow(/kein gültiges JSON/);
    });

    it('falsches `format`-Feld bzw. fremde `version` (≠ 1/2) → Error', () => {
      const symbols = [{ name: 'a', raw: 'r', symbol: minimalSymbol(), source: 's', importedAt: 1 }];
      expect(() =>
        archiveToLibrary(
          JSON.stringify({ format: 'anderes', version: 1, exportedAt: 1, symbols }),
        ),
      ).toThrow(/format/);
      expect(() =>
        archiveToLibrary(
          JSON.stringify({ format: 'webspice-library', version: 3, exportedAt: 1, symbols }),
        ),
      ).toThrow(/version/);
      // Non-object root (Array/String/Null) → also an Error.
      expect(() => archiveToLibrary(JSON.stringify([1, 2]))).toThrow(/format/);
      expect(() => archiveToLibrary('null')).toThrow(/format/);
    });

    it('v1-Archiv (ohne `models`) → gültiger Import, leere Modellmenge (Rückwärts-kompatibilität)', () => {
      const symbols = entries(['diode'], 'alt', 7);
      const json = JSON.stringify({
        format: 'webspice-library',
        version: 1,
        exportedAt: 7,
        symbols,
      });
      const { symbols: back, models, skipped } = archiveToLibrary(json);
      expect(skipped).toBe(0);
      expect(back).toEqual(symbols);
      expect(models).toEqual([]);
    });

    it('`symbols` kein Array → Error', () => {
      expect(() =>
        archiveToLibrary(JSON.stringify({ format: 'webspice-library', version: 2, exportedAt: 1 })),
      ).toThrow(/symbols/);
    });

    it('0 gültige Einträge gesamt (Symbole UND Modelle leer/ungültig) → Error', () => {
      expect(() =>
        archiveToLibrary(
          JSON.stringify({
            format: 'webspice-library',
            version: 2,
            exportedAt: 1,
            symbols: [],
            models: [],
          }),
        ),
      ).toThrow(/keine gültigen Einträge/);
      // Only invalid entries → also 0 valid → Error.
      expect(() =>
        archiveToLibrary(
          JSON.stringify({
            format: 'webspice-library',
            version: 2,
            exportedAt: 1,
            symbols: [{ name: '', raw: 'r', symbol: {}, source: 's', importedAt: 1 }],
            models: [{ name: '', raw: '.model a D (n=1)', source: 's', importedAt: 1 }],
          }),
        ),
      ).toThrow(/keine gültigen Einträge/);
    });

    it('0 Symbole, aber ≥ 1 gültiges Modell → gültiger Import (kein Error)', () => {
      const models = modelEntries(['standard.dio', 'mylib.sub'], 's', 1);
      const json = JSON.stringify({
        format: 'webspice-library',
        version: 2,
        exportedAt: 1,
        symbols: [],
        models,
      });
      const { symbols, models: back, skipped } = archiveToLibrary(json);
      expect(skipped).toBe(0);
      expect(symbols).toEqual([]);
      expect(back).toEqual(models);
    });
  });
});
