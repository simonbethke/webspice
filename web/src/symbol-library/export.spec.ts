/**
 * Unit tests for export grouping (Task 36; docs „Nutzer-Symbolbibliothek
 * (Web)“ → „Export (Task 36: Export-Fenster mit Kategorien)“ +
 * „Required test cases“ → „Ab Task 36“).
 *
 * `export.ts` is pure (no DOM, no I/O) → direct tests with synthetic
 * `StoredSymbol`-`StoredModel` arrays.
 */

import type { AsySymbol } from '../types/ast';
import type { StoredModel, StoredSymbol } from './idb';
import { groupLibraryForExport, spiceModelReferences, symbolCategory } from './export';

function symbol(name: string, spiceModel?: string): StoredSymbol {
  const symbolJson: AsySymbol = {
    version: '4',
    symbolType: 'CELL',
    properties: spiceModel === undefined ? {} : { SpiceModel: spiceModel },
    windows: [],
    graphics: [],
    texts: [],
    pins: [],
  };
  return { name, raw: `// ${name}\n`, symbol: symbolJson, source: 'korpus', importedAt: 1 };
}

function model(name: string): StoredModel {
  return { name, raw: `.model ${name}\n`, source: 'korpus', importedAt: 1 };
}

describe('export.ts (Task 36)', () => {
  describe('symbolCategory', () => {
    it('first three letters (lowercase)', () => {
      expect(symbolCategory('resistor')).toBe('res');
      expect(symbolCategory('voltage')).toBe('vol');
    });

    it('digits/special characters are skipped, not counted', () => {
      expect(symbolCategory('1n4148')).toBe('n');
      expect(symbolCategory('ad823')).toBe('ad');
      expect(symbolCategory('my-sym')).toBe('mys');
    });

    it('fewer than three letters', () => {
      expect(symbolCategory('x')).toBe('x');
      expect(symbolCategory('r1')).toBe('r');
    });

    it('no letters → empty string', () => {
      expect(symbolCategory('123')).toBe('');
      expect(symbolCategory('-_')).toBe('');
      expect(symbolCategory('')).toBe('');
    });

    it('uppercase input is lowercased', () => {
      expect(symbolCategory('AD4130')).toBe('ad');
      expect(symbolCategory('RESISTOR')).toBe('res');
    });
  });

  describe('spiceModelReferences', () => {
    const m = 'standard.dio';

    it('exact key match (lowercase)', () => {
      expect(spiceModelReferences('standard.dio', m)).toBe(true);
    });

    it('case-insensitive', () => {
      expect(spiceModelReferences('STANDARD.DIO', m)).toBe(true);
    });

    it('match without extension', () => {
      expect(spiceModelReferences('standard', m)).toBe(true);
    });

    it('path → basename only', () => {
      expect(spiceModelReferences('lib/cmp/standard.dio', m)).toBe(true);
      expect(spiceModelReferences('lib\\sub\\standard.dio', m)).toBe(true);
    });

    it('no match', () => {
      expect(spiceModelReferences('other.dio', m)).toBe(false);
      expect(spiceModelReferences('standar', m)).toBe(false);
    });

    it('undefined/empty → false', () => {
      expect(spiceModelReferences(undefined, m)).toBe(false);
      expect(spiceModelReferences('  ', m)).toBe(false);
    });

    it('model without extension: exact match only', () => {
      expect(spiceModelReferences('mylib', 'mylib')).toBe(true);
      expect(spiceModelReferences('mylib.sub', 'mylib')).toBe(false);
    });
  });

  describe('groupLibraryForExport', () => {
    it('empty inputs → empty array', () => {
      expect(groupLibraryForExport([], [])).toEqual([]);
    });

    it('one group per category, sorted ascending', () => {
      const groups = groupLibraryForExport([symbol('cap'), symbol('resistor'), symbol('voltage')], []);
      expect(groups.map((g) => g.key)).toEqual(['cap', 'res', 'vol']);
      expect(groups.every((g) => g.kind === 'category' && g.symbols.length === 1 && g.models.length === 0)).toBe(true);
    });

    it('model mapping via SpiceModel (exact key)', () => {
      const groups = groupLibraryForExport([symbol('diode', 'standard.dio')], [model('standard.dio')]);
      expect(groups).toHaveLength(1);
      expect(groups[0].key).toBe('dio');
      expect(groups[0].models).toHaveLength(1);
      expect(groups[0].models[0].name).toBe('standard.dio');
    });

    it('model mapping without extension and with path', () => {
      const g1 = groupLibraryForExport([symbol('sub1', 'mylib.sub')], [model('mylib.sub')]);
      expect(g1[0].key).toBe('sub');
      const g2 = groupLibraryForExport([symbol('sub2', 'lib/sub/mylib.sub')], [model('mylib.sub')]);
      expect(g2[0].key).toBe('sub');
    });

    it('model in multiple categories → alphabetically first', () => {
      const groups = groupLibraryForExport(
        [symbol('zeta-sym', 'shared.sub'), symbol('alpha-sym', 'shared.sub')],
        [model('shared.sub')],
      );
      const withModel = groups.find((g) => g.models.length > 0);
      expect(withModel?.key).toBe('alp');
    });

    it('unassigned model → own "models" group (at the end)', () => {
      const groups = groupLibraryForExport([symbol('cap')], [model('orphan.dio')]);
      expect(groups.map((g) => g.kind)).toEqual(['category', 'models']);
      expect(groups[1].key).toBe('models');
      expect(groups[1].models[0].name).toBe('orphan.dio');
    });

    it('symbol without letters → "other" group (after the categories)', () => {
      const groups = groupLibraryForExport([symbol('123'), symbol('cap')], []);
      expect(groups.map((g) => [g.kind, g.key])).toEqual([
        ['category', 'cap'],
        ['other', 'other'],
      ]);
    });

    it('symbol and model sets are distributed completely (no duplicates)', () => {
      const symbols = [symbol('res1', 'm1.lib'), symbol('res2', 'm2.lib'), symbol('cap1', 'm1.lib')];
      const models = [model('m1.lib'), model('m2.lib'), model('m3.lib')];
      const groups = groupLibraryForExport(symbols, models);
      const allSymbols = groups.flatMap((g) => g.symbols);
      const allModels = groups.flatMap((g) => g.models);
      expect(allSymbols).toHaveLength(3);
      expect(allModels).toHaveLength(3);
      expect(new Set(allModels.map((m) => m.name)).size).toBe(3);
      // m1.lib is referenced by cap+res → alphabetically first category.
      const g1 = groups.find((g) => g.models.some((m) => m.name === 'm1.lib'));
      expect(g1?.key).toBe('cap');
    });
  });
});
