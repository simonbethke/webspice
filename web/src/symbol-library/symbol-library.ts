/**
 * Orchestrierung der Nutzer-Symbolbibliothek (Task 15, docs
 * „Nutzer-Symbolbibliothek (Web)" → „Import-Semantik (`symbol-library.ts`)").
 *
 * Import-Quellen: lokales Verzeichnis (File System Access API), Zip-Archiv
 * oder JSON-Bibliotheks-Archiv (Task 27, `archive.ts`). Pro Datei mit
 * Endung `.asy` (case-insensitive) wird bei Import über die WASM-API
 * `parseAsy()` geparst; defekte oder fremde Dateien/Einträge werden
 * übersprungen und in `skipped` gezählt (kein harter Fehler — reale
 * Korpora können defekte Dateien enthalten).
 *
 * Das Ergebnis ist ein **Merge (Upsert nach Name)** in IndexedDB (`idb.ts`,
 * Task 27); danach `navigator.storage.persist()` (best-effort, docs „Cache").
 */

import { AsySymbol } from '../types/ast';
import { parseAsy } from '../wasm';
import { archiveToSymbols } from './archive';
import { LibraryMeta, StoredSymbol, mergeLibrary } from './idb';
import { readZip } from './zip';

const TEXT_DECODER = new TextDecoder('utf-8');
/** Endung `.asy` (case-insensitive; docs „Quellen (Import)"). */
const ASY_EXT = /\.asy$/i;
/** `meta.schemaVersion` (docs „Cache (IndexedDB, `idb.ts`)"). */
const SCHEMA_VERSION = 1;

/**
 * Importiert die Dateien eines lokal gepickten Verzeichnisses
 * (rekursiv, nur `.asy` wird geparst) als **Merge** in die Bibliothek
 * (Task 27; gleiche Namen überschreiben, der Rest bleibt erhalten).
 * `total` zählt alle erfassten Dateien (inkl. Fremde-Dateien).
 *
 * @returns `meta` (Lauf-Statistik; in IDB gespeichert)
 */
export async function importFromDirectory(dir: FileSystemDirectoryHandle): Promise<LibraryMeta> {
  const source = dir.name;
  const importedAt = Date.now();
  const files: File[] = [];
  await collectFiles(dir, files);
  const byName = new Map<string, StoredSymbol>();
  for (const file of files) {
    if (!ASY_EXT.test(file.name)) continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const stored = await parseStoredSymbol(file.name, bytes, source, importedAt);
    if (stored !== null) byName.set(stored.name, stored);
  }
  return commitLibrary([...byName.values()], metaFor(source, importedAt, files.length, byName.size));
}

/**
 * Importiert die `.asy`-Einträge eines Zip-Archivs (Methoden store/deflate,
 * verschachtelte Pfade, `zip.ts`) als **Merge** in die Bibliothek (Task 27;
 * gleiche Namen überschreiben, der Rest bleibt erhalten). Nicht
 * unterstützte Methoden (`unsupported`) und Fremde-Dateien zählen nach
 * `skipped`; fehlendes/ungültiges EOCD wirft einen klaren, abfängbaren
 * `Error` (Viewer → bestehendes Fehler-Panel).
 *
 * @returns `meta` (Lauf-Statistik; in IDB gespeichert)
 */
export async function importFromZip(file: File): Promise<LibraryMeta> {
  const source = file.name;
  const importedAt = Date.now();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { files: entries, unsupported } = await readZip(bytes);
  const byName = new Map<string, StoredSymbol>();
  for (const entry of entries) {
    if (!ASY_EXT.test(entry.name)) continue;
    const stored = await parseStoredSymbol(entry.name, entry.data, source, importedAt);
    if (stored !== null) byName.set(stored.name, stored);
  }
  const total = entries.length + unsupported;
  return commitLibrary([...byName.values()], metaFor(source, importedAt, total, byName.size));
}

/**
 * Importiert ein JSON-Bibliotheks-Archiv (Task 27, `archive.ts`) als
 * **Merge** in die Bibliothek (gleiche Namen überschreiben, der Rest
 * bleibt erhalten). Ungültige Einträge zählt `archiveToSymbols()` nach
 * `skipped`; falsches `format`/`version` oder 0 gültige Einträge werfen
 * einen klaren, abfängbaren `Error` (Viewer → bestehendes Fehler-Panel,
 * IDB-Zustand unverändert).
 *
 * @returns `meta` (Lauf-Statistik; in IDB gespeichert)
 */
export async function importFromArchive(file: File): Promise<LibraryMeta> {
  const source = file.name;
  const importedAt = Date.now();
  // `arrayBuffer()` + TextDecoder (statt `file.text()`): läuft auch in
  // Test-Umgebungen, in denen `File.text()` fehlt.
  const bytes = new Uint8Array(await file.arrayBuffer());
  const json = TEXT_DECODER.decode(bytes);
  const { symbols, skipped } = archiveToSymbols(json);
  return commitLibrary(symbols, metaFor(source, importedAt, symbols.length + skipped, symbols.length));
}

/**
 * Baut die `symbols`-Map des Viewers (einziger Auflösungszugriff des
 * Renderers, `render.ts` bleibt pure). Priorität (docs „Priorität"):
 * einzelnes hochgeladenes `.asy` (Session, `session` ≠ `null`) übergeht
 * den Bibliotheks-Eintrag mit demselben Namen; sonst gilt die Bibliothek;
 * was nicht auflösbar ist, rendert der Viewer als Platzhalter-Box.
 */
export function buildSymbolsMap(
  library: readonly StoredSymbol[],
  session: { name: string; symbol: AsySymbol } | null,
): Map<string, AsySymbol> {
  const map = new Map<string, AsySymbol>();
  for (const entry of library) {
    map.set(entry.name, entry.symbol);
  }
  if (session !== null) {
    map.set(session.name, session.symbol);
  }
  return map;
}

/**
 * Asynchrone Iteration über Verzeichniseinträge (File System Access API,
 * Chromium/Edge): `values()` existiert zur Laufzeit, fehlt aber in der
 * lib.dom von TypeScript 5.9 → struktureller Zugriff über diese
 * Deklaration (nur wo `showDirectoryPicker` vorliegt).
 */
interface DirectoryEntryIterator {
  values(): AsyncIterableIterator<FileSystemDirectoryHandle | FileSystemFileHandle>;
}

/** Rekursiver Walk (`dir.values()`); sammelt alle Dateien (Reihenfolge = Besuch). */
async function collectFiles(dir: FileSystemDirectoryHandle, out: File[]): Promise<void> {
  const iter = (dir as unknown as DirectoryEntryIterator).values();
  for await (const entry of iter) {
    if (entry.kind === 'file') {
      out.push(await (entry as FileSystemFileHandle).getFile());
    } else {
      await collectFiles(entry as FileSystemDirectoryHandle, out);
    }
  }
}

/**
 * Parse `.asy`-Bytes zur Import-Zeit (WASM `parseAsy()`) → `StoredSymbol`.
 * Key = Basename ohne Endung, lowercased (docs „Cache (IndexedDB, `idb.ts`)").
 * Parse-Fehler → `null` (Rufer zählt nach `skipped`).
 */
async function parseStoredSymbol(
  displayName: string,
  bytes: Uint8Array,
  source: string,
  importedAt: number,
): Promise<StoredSymbol | null> {
  let symbol: AsySymbol;
  try {
    const json = await parseAsy(bytes);
    symbol = JSON.parse(json) as AsySymbol;
  } catch {
    return null;
  }
  const base = displayName.slice(displayName.lastIndexOf('/') + 1);
  return {
    name: base.replace(/\.asy$/i, '').toLowerCase(),
    raw: TEXT_DECODER.decode(bytes),
    symbol,
    source,
    importedAt,
  };
}

/** `meta` bauen; `parsed` = gespeicherte Einträge, `skipped = total - parsed`. */
function metaFor(
  source: string,
  importedAt: number,
  total: number,
  parsed: number,
): LibraryMeta {
  return {
    source,
    importedAt,
    total,
    parsed,
    skipped: total - parsed,
    schemaVersion: SCHEMA_VERSION,
  };
}

/** Merge-Import (`idb.ts`, Task 27) + `navigator.storage.persist()` (best-effort). */
async function commitLibrary(
  symbols: readonly StoredSymbol[],
  meta: LibraryMeta,
): Promise<LibraryMeta> {
  await mergeLibrary(symbols, meta);
  await requestPersistence();
  return meta;
}

/** `navigator.storage?.persist?.()` — Best-Effort, kein harter Fehler (docs). */
async function requestPersistence(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // Persistenz-Gewährung ist optional (Speicherdruck/Policy) — bleibt ohne
    // Fehlermeldung (docs „Import-Semantik").
  }
}
