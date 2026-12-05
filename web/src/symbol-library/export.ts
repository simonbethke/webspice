/**
 * Export grouping (Task 36) — PURE (no DOM, no I/O).
 *
 * Grouping of the user symbol library for the export window:
 * - **category** = the first three letters (a–z) of the lowercased
 *   symbol name; digits and special characters are skipped (not
 *   counted) — LTspice-like categorization.
 * - **model mapping**: a model belongs to the category of the symbol
 *   whose `SpiceModel` property it references; if several categories
 *   reference the same model, the alphabetically first wins;
 *   unassigned models land in their own „Modelle" group.
 *
 * The grouping is pure UI choice — the archive format (v2) does not
 * change.
 */
import type { StoredModel, StoredSymbol } from './idb';

/** Group kind: symbol category, fallback without letters, unassigned models. */
export type ExportGroupKind = 'category' | 'other' | 'models';

/** One export group (one row in the export window). */
export interface ExportGroup {
  kind: ExportGroupKind;
  /** `kind === 'category'`: the first up to three letters (lowercase). */
  key: string;
  symbols: StoredSymbol[];
  models: StoredModel[];
}

/**
 * Category of a symbol name: the first three letters (a–z) of the
 * lowercased name; digits and special characters are skipped
 * (not counted). `resistor` → `res`, `1n4148` → `n`, `ad823` → `ad`,
 * `123` → `""`.
 */
export function symbolCategory(name: string): string {
  const lower = name.toLowerCase();
  let out = '';
  for (const ch of lower) {
    if (ch >= 'a' && ch <= 'z') {
      out += ch;
      if (out.length === 3) break;
    }
  }
  return out;
}

/**
 * Does the `SpiceModel` value reference a model? Lowercase comparison;
 * for paths only the base name; match on the model key (with or without
 * extension).
 */
export function spiceModelReferences(spiceModel: string | undefined, modelName: string): boolean {
  if (!spiceModel) return false;
  let ref = spiceModel.trim().toLowerCase();
  if (ref === '') return false;
  const slash = Math.max(ref.lastIndexOf('/'), ref.lastIndexOf('\\'));
  if (slash >= 0) ref = ref.slice(slash + 1);
  const dot = modelName.lastIndexOf('.');
  const base = dot > 0 ? modelName.slice(0, dot) : '';
  return ref === modelName || (base !== '' && ref === base);
}

/**
 * Split the library into export groups. Order: category groups
 * ascending by key, then (if present) the „other" group (symbols
 * without letters), then the „models" group (unassigned models).
 * Empty inputs → empty array.
 */
export function groupLibraryForExport(symbols: readonly StoredSymbol[], models: readonly StoredModel[]): ExportGroup[] {
  const groups = new Map<string, ExportGroup>();

  const groupFor = (key: string, kind: ExportGroupKind): ExportGroup => {
    let g = groups.get(key);
    if (!g) {
      g = { kind, key, symbols: [], models: [] };
      groups.set(key, g);
    }
    return g;
  };

  const keyOf = (s: StoredSymbol): string => symbolCategory(s.name);

  for (const s of symbols) {
    groupFor(keyOf(s) || 'other', keyOf(s) === '' ? 'other' : 'category').symbols.push(s);
  }

  for (const m of models) {
    const referenced = new Set<string>();
    for (const s of symbols) {
      const spiceModel = s.symbol?.properties?.['SpiceModel'];
      if (spiceModelReferences(spiceModel, m.name)) referenced.add(keyOf(s) || 'other');
    }
    if (referenced.size === 0) {
      groupFor('models', 'models').models.push(m);
      continue;
    }
    // Several categories → alphabetically first.
    const target = [...referenced].sort()[0];
    groupFor(target, target === 'other' ? 'other' : 'category').models.push(m);
  }

  const list = [...groups.values()];
  list.sort((a, b) => {
    if (a.kind === b.kind) return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    // Order: category → other → models.
    const order = { category: 0, other: 1, models: 2 } as const;
    return order[a.kind] - order[b.kind];
  });
  return list;
}
