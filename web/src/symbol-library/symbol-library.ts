/**
 * Orchestrierung der Nutzer-Symbolbibliothek (Task 15, docs
 * „Nutzer-Symbolbibliothek (Web)" → „Import-Semantik (`symbol-library.ts`)").
 *
 * Import-Quellen: lokales Verzeichnis (File System Access API) oder
 * Zip-Archiv. Pro Datei mit Endung `.asy` (case-insensitive) wird bei
 * Import über die WASM-API `parseAsy()` geparst; defekte oder fremde
 * Dateien werden übersprungen und in `skipped` gezählt (kein harter
 * Fehler — reale Korpora können defekte Dateien enthalten).
 *
 * Das Ergebnis ist ein **kompletter Ersatz** in IndexedDB (`idb.ts`);
 * danach `navigator.storage.persist()` (best-effort, docs „Cache").
 */

import { AsySymbol } from '../types/ast';
import { parseAsy } from '../wasm';
import { LibraryMeta, StoredSymbol, importLibrary } from './idb';
import { readZip } from './zip';

const TEXT_DECODER = new TextDecoder('utf-8');
/** Endung `.asy` (case-insensitive; docs „Quellen (Import)"). */
const ASY_EXT = /\.asy$/i;
/** `meta.schemaVersion` (docs „Cache (IndexedDB, `idb.ts`)"). */
const SCHEMA_VERSION = 1;

/**
 * Importiert die Dateien eines lokal gepickten Verzeichnisses
 * (rekursiv, nur `.asy` wird geparst) als **kompletter Ersatz** in die
 * Bibliothek. `total` zählt alle erfassten Dateien (inkl. Fremde-Dateien).
 *
 * @returns `meta` (für die Viewer-Statuszeile; in IDB gespeichert)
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
 * verschachtelte Pfade, `zip.ts`) als **kompletter Ersatz** in die
 * Bibliothek. Nicht unterstützte Methoden (`unsupported`) und Fremde-Dateien
 * zählen nach `skipped`; fehlendes/ungültiges EOCD wirft einen klaren,
 * abfängbaren `Error` (Viewer → bestehendes Fehler-Panel).
 *
 * @returns `meta` (für die Viewer-Statuszeile; in IDB gespeichert)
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

/** Volle-Ersatz-Import (`idb.ts`) + `navigator.storage.persist()` (best-effort). */
async function commitLibrary(
  symbols: readonly StoredSymbol[],
  meta: LibraryMeta,
): Promise<LibraryMeta> {
  await importLibrary(symbols, meta);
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
