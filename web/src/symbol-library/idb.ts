/**
 * IndexedDB wrapper for the user symbol library (Task 15, docs
 * „Nutzer-Symbolbibliothek (Web)" → „Cache (IndexedDB)").
 *
 * DB `webspice-symbols` (Version 2, Task 32) with ObjectStore `symbols`
 * (keyPath `name`), ObjectStore `models` (keyPath `name`, Task 32) and
 * ObjectStore `meta` (Key `meta`). The v1 → v2 upgrade creates `models`;
 * existing symbols are preserved.
 * Import is a **merge (upsert by name)** in a `readwrite` transaction
 * over all stores (Task 27; same names are overwritten as a whole,
 * all remaining entries are preserved).
 * No `any`; errors are thrown as `Error` (no `unwrap` analogue).
 */

import { AsySymbol } from '../types/ast';

/** DB name (docs „Cache (IndexedDB)"; exact value secured in `symbol-library.spec.ts`). */
export const SYMBOLS_DB_NAME = 'webspice-symbols';

/** DB version (Task 32: v2 = new `models` store, v1 → v2 migration in `onupgradeneeded`). */
export const SYMBOLS_DB_VERSION = 2;

/** A stored library entry (Value of the `symbols` store). */
export interface StoredSymbol {
  /** Basename of the `.asy` (without extension, lowercased) — also the key. */
  name: string;
  /** `.asy` source text (kept for later use). */
  raw: string;
  /** Parsed symbol (WASM `parseAsy()` at import) — directly usable. */
  symbol: AsySymbol;
  /** Import label (directory/zip file name). */
  source: string;
  /** Import timestamp (epoch ms). */
  importedAt: number;
}

/** A stored LTspice model (Value of the `models` store, Task 32). */
export interface StoredModel {
  /** Basename **with extension**, lowercased (SPICE references by file name) — also the key. */
  name: string;
  /** Model file content **verbatim** (no SPICE parsing). */
  raw: string;
  /** Import label (directory/zip file name). */
  source: string;
  /** Import timestamp (epoch ms). */
  importedAt: number;
}

/** `{ source, importedAt, total, parsed, skipped, models, schemaVersion }`. */
export interface LibraryMeta {
  source: string;
  importedAt: number;
  /** All recorded files incl. foreign files and unsupported zip methods. */
  total: number;
  /** Parsed + stored valid `.asy` files. */
  parsed: number;
  /** Skipped entries = `total - parsed`. */
  skipped: number;
  /** Model files imported in this run (Task 32). */
  models: number;
  schemaVersion: number;
}

/** Load result; `meta === null` means: no import yet (→ placeholder boxes). */
export interface LibraryLoad {
  symbols: StoredSymbol[];
  models: StoredModel[];
  meta: LibraryMeta | null;
}

/**
 * Opens the library DB (version 2) and creates the ObjectStores
 * if needed — the v1 → v2 upgrade creates `models` without touching
 * the existing symbols. `indexedDB` is referenced at runtime so the
 * function also works in test environments with an in-memory fake.
 */
export function openSymbolsDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(SYMBOLS_DB_NAME, SYMBOLS_DB_VERSION);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    request.onupgradeneeded = (): void => {
      const db = request.result;
      if (!db.objectStoreNames.contains('symbols')) {
        db.createObjectStore('symbols', { keyPath: 'name' });
      }
      if (!db.objectStoreNames.contains('models')) {
        db.createObjectStore('models', { keyPath: 'name' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta');
      }
    };
    request.onsuccess = (): void => resolve(request.result);
    request.onerror = (): void =>
      reject(request.error ?? new Error('IndexedDB: Datenbank konnte nicht geöffnet werden'));
    request.onblocked = (): void => {
      // Open references (e.g. an old tab) block the upgrade:
      // no hard error — `onsuccess`/`onerror` still decide.
    };
  });
}

/**
 * Merge import (docs „Import-Semantik", Task 27/32): write all passed
 * symbols **and** models (upsert — same names overwrite the existing
 * entry as a whole) + `meta` — in one `readwrite` transaction over all
 * ObjectStores. All other stored entries are preserved (no `clear()`;
 * „Bibliothek entfernen" = the only full reset).
 */
export async function mergeLibrary(
  symbols: readonly StoredSymbol[],
  models: readonly StoredModel[],
  meta: LibraryMeta,
): Promise<void> {
  const db = await openSymbolsDB();
  try {
    const tx = db.transaction(['symbols', 'models', 'meta'], 'readwrite');
    const symbolStore = tx.objectStore('symbols');
    for (const entry of symbols) {
      symbolStore.put(entry);
    }
    const modelStore = tx.objectStore('models');
    for (const entry of models) {
      modelStore.put(entry);
    }
    tx.objectStore('meta').put(meta, 'meta');
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

/** Reads symbols + models + `meta` (read-only); `meta` is `null` if never imported. */
export async function loadLibrary(): Promise<LibraryLoad> {
  const db = await openSymbolsDB();
  try {
    const tx = db.transaction(['symbols', 'models', 'meta'], 'readonly');
    const symbolStore = tx.objectStore('symbols');
    const modelStore = tx.objectStore('models');
    const metaStore = tx.objectStore('meta');
    const [symbols, models, rawMeta] = await Promise.all([
      requestDone<StoredSymbol[]>(symbolStore.getAll() as IDBRequest<StoredSymbol[]>),
      requestDone<StoredModel[]>(modelStore.getAll() as IDBRequest<StoredModel[]>),
      requestDone<LibraryMeta | undefined>(metaStore.get('meta') as IDBRequest<LibraryMeta | undefined>),
    ]);
    return { symbols, models, meta: rawMeta === undefined ? null : rawMeta };
  } finally {
    db.close();
  }
}

/** Clears **all** ObjectStores („Bibliothek entfernen", docs UI; Task 32: also `models`). */
export async function clearLibrary(): Promise<void> {
  const db = await openSymbolsDB();
  try {
    const tx = db.transaction(['symbols', 'models', 'meta'], 'readwrite');
    tx.objectStore('symbols').clear();
    tx.objectStore('models').clear();
    tx.objectStore('meta').delete('meta');
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

/** Promise wrapper for a transaction (complete/error/abort). */
function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = (): void => resolve();
    tx.onerror = (): void => reject(tx.error ?? new Error('IndexedDB: Transaktion fehlgeschlagen'));
    tx.onabort = (): void => reject(tx.error ?? new Error('IndexedDB: Transaktion wurde abgebrochen'));
  });
}

/** Promise wrapper for a single IDB request. */
function requestDone<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = (): void => resolve(request.result);
    request.onerror = (): void => reject(request.error ?? new Error('IndexedDB: Anfrage fehlgeschlagen'));
  });
}
