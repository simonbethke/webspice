/**
 * IndexedDB-Wrapper für die Nutzer-Symbolbibliothek (Task 15, docs
 * „Nutzer-Symbolbibliothek (Web)" → „Cache (IndexedDB)").
 *
 * DB `webspice-symbols` (Version 1) mit ObjectStore `symbols`
 * (keyPath `name`) und ObjectStore `meta` (Key `meta`).
 * Import ist ein **Merge (Upsert nach Name)** in einer `readwrite`-Transaction
 * über beide Stores (Task 27; gleiche Namen werden als Ganzes überschrieben,
 * alle übrigen Einträge bleiben erhalten).
 * Kein `any`; Fehler werden als `Error` geworfen (kein `unwrap`-Analogon).
 */

import { AsySymbol } from '../types/ast';

/** DB-Name (docs „Cache (IndexedDB)"; exakter Wert in `symbol-library.spec.ts` gesichert). */
export const SYMBOLS_DB_NAME = 'webspice-symbols';

/** Ein gespeicherter Bibliotheks-Eintrag (Value des `symbols`-Stores). */
export interface StoredSymbol {
  /** Basename der `.asy` (ohne Endung, lowercased) — zugleich Key. */
  name: string;
  /** `.asy`-Quelltext (bleibt für spätere Nutzung). */
  raw: string;
  /** Geparstes Symbol (WASM `parseAsy()` bei Import) — direkt verwendbar. */
  symbol: AsySymbol;
  /** Import-Label (Verzeichnis-/Zip-Dateiname). */
  source: string;
  /** Import-Zeitpunkt (epoch ms). */
  importedAt: number;
}

/** `{ source, importedAt, total, parsed, skipped, schemaVersion }`. */
export interface LibraryMeta {
  source: string;
  importedAt: number;
  /** Alle erfassten Dateien inkl. Fremde-Dateien und nicht unterstützter Zip-Methoden. */
  total: number;
  /** Geparst + gespeicherte gültige `.asy`-Dateien. */
  parsed: number;
  /** Übersprungene Einträge = `total - parsed`. */
  skipped: number;
  schemaVersion: number;
}

/** Ladeergebnis; `meta === null` heißt: noch kein Import (→ Platzhalter-Boxen). */
export interface LibraryLoad {
  symbols: StoredSymbol[];
  meta: LibraryMeta | null;
}

/**
 * Öffnet die Bibliothek-DB (Version 1) und legt beide ObjectStores
 * bei Bedarf an. `indexedDB` wird zur Laufzeit referenziert, damit
 * die Funktion auch in Test-Umgebungen mit In-Memory-Fake läuft.
 */
export function openSymbolsDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(SYMBOLS_DB_NAME, 1);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    request.onupgradeneeded = (): void => {
      const db = request.result;
      if (!db.objectStoreNames.contains('symbols')) {
        db.createObjectStore('symbols', { keyPath: 'name' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta');
      }
    };
    request.onsuccess = (): void => resolve(request.result);
    request.onerror = (): void =>
      reject(request.error ?? new Error('IndexedDB: Datenbank konnte nicht geöffnet werden'));
    request.onblocked = (): void => {
      // Offene Verweise (z. B. alter Tab) blockieren das Upgrade:
      // kein harter Fehler — `onsuccess`/`onerror` entscheiden weiterhin.
    };
  });
}

/**
 * Merge-Import (docs „Import-Semantik", Task 27): alle übergebenen Einträge
 * schreiben (Upsert — gleiche Namen überschreiben den Bestands-Eintrag als
 * Ganzes) + `meta` — in einer `readwrite`-Transaction über beide
 * ObjectStores. Alle übrigen gespeicherten Einträge bleiben erhalten
 * (kein `clear()`; „Bibliothek entfernen" = einziger Full-Reset).
 */
export async function mergeLibrary(symbols: readonly StoredSymbol[], meta: LibraryMeta): Promise<void> {
  const db = await openSymbolsDB();
  try {
    const tx = db.transaction(['symbols', 'meta'], 'readwrite');
    const symbolStore = tx.objectStore('symbols');
    for (const entry of symbols) {
      symbolStore.put(entry);
    }
    tx.objectStore('meta').put(meta, 'meta');
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

/** Liest Bibliothek + `meta` (read-only); `meta` ist `null`, wenn nie importiert. */
export async function loadLibrary(): Promise<LibraryLoad> {
  const db = await openSymbolsDB();
  try {
    const tx = db.transaction(['symbols', 'meta'], 'readonly');
    const symbolStore = tx.objectStore('symbols');
    const metaStore = tx.objectStore('meta');
    const [symbols, rawMeta] = await Promise.all([
      requestDone<StoredSymbol[]>(symbolStore.getAll() as IDBRequest<StoredSymbol[]>),
      requestDone<LibraryMeta | undefined>(metaStore.get('meta') as IDBRequest<LibraryMeta | undefined>),
    ]);
    return { symbols, meta: rawMeta === undefined ? null : rawMeta };
  } finally {
    db.close();
  }
}

/** Leert beide ObjectStores („Bibliothek entfernen", docs UI). */
export async function clearLibrary(): Promise<void> {
  const db = await openSymbolsDB();
  try {
    const tx = db.transaction(['symbols', 'meta'], 'readwrite');
    tx.objectStore('symbols').clear();
    tx.objectStore('meta').delete('meta');
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

/** Promise-Umhüllung einer Transaktion (complete/error/abort). */
function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = (): void => resolve();
    tx.onerror = (): void => reject(tx.error ?? new Error('IndexedDB: Transaktion fehlgeschlagen'));
    tx.onabort = (): void => reject(tx.error ?? new Error('IndexedDB: Transaktion wurde abgebrochen'));
  });
}

/** Promise-Umhüllung einer einzelnen IDB-Anfrage. */
function requestDone<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = (): void => resolve(request.result);
    request.onerror = (): void => reject(request.error ?? new Error('IndexedDB: Anfrage fehlgeschlagen'));
  });
}
