/**
 * Orchestration of the user symbol library (Task 15, docs
 * „Nutzer-Symbolbibliothek (Web)" → „Import-Semantik (`symbol-library.ts`)").
 *
 * Import sources: local directory (File System Access API), zip archive
 * or JSON library archive (Task 27, `archive.ts`). Each file with the
 * `.asy` extension (case-insensitive) is parsed at import time via the
 * WASM API `parseAsy()`; broken or foreign files/entries are skipped
 * and counted in `skipped` (no hard error — real corpora may contain
 * broken files). Task 32: additionally, LTspice **model files** are
 * captured verbatim (`lib/cmp/`, `lib/sub/`, top level, `lib/sim/`,
 * plus `.asc` files paired with a same-folder `.asy`; see docs
 * „Modelldateien (Task 32)").
 *
 * The result is a **merge (upsert by name)** in IndexedDB (`idb.ts`,
 * Task 27); afterwards `navigator.storage.persist()` (best-effort, docs „Cache").
 */

import { AsySymbol } from '../types/ast';
import { parseAsy } from '../wasm';
import { archiveToLibrary } from './archive';
import { LibraryMeta, StoredModel, StoredSymbol, mergeLibrary } from './idb';
import { readZip } from './zip';

const TEXT_DECODER = new TextDecoder('utf-8');
/** `.asy` extension (case-insensitive; docs „Quellen (Import)"). */
const ASY_EXT = /\.asy$/i;
/** Model extensions in `lib/cmp/` (docs „Modelldateien (Task 32)"). */
const CMP_MODEL_EXTS = new Set(['dio', 'bjt', 'jft', 'mos', 'res', 'cap', 'ind', 'bead']);
/** Model extensions in `lib/sub/` (docs „Modelldateien (Task 32)"). */
const SUB_MODEL_EXTS = new Set(['sub', 'lib', 'mod', 'cir']);
/** Top level (Task 32): union of cmp and sub extensions (project-local, next to the `.asc`). */
const TOP_MODEL_EXTS = new Set([...CMP_MODEL_EXTS, ...SUB_MODEL_EXTS]);
/** Simulation model extensions in `lib/sim/` (bugfix 2026-12-05: block symbol plans like `pot_log.asc`). */
const SIM_MODEL_EXTS = new Set(['asc']);
/** `meta.schemaVersion` (docs „Cache (IndexedDB, `idb.ts`)"). */
const SCHEMA_VERSION = 1;
/** Task 36: yield to the event loop after every N processed `.asy` files (UI render). */
const PROGRESS_YIELD_EVERY = 20;

/** Task 36: wait for one UI frame (rAF, fallback `setTimeout` 0). */
function yieldToUi(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/**
 * Imports the files of a locally picked directory
 * (recursively; `.asy` is parsed, model files verbatim, Task 32)
 * as a **merge** into the library (Task 27; same names overwrite,
 * everything else is kept). `total` (in `meta`) counts all captured
 * files (including foreign files).
 *
 * Task 36: optional progress callback `onProgress(done, total)` —
 * called after each processed `.asy` file (`total` = number of
 * found `.asy` files); yields to the event loop regularly so the UI
 * (wizard progress bar) can render.
 *
 * @returns `meta` (run statistics incl. `models`; stored in IDB)
 */
export async function importFromDirectory(
  dir: FileSystemDirectoryHandle,
  onProgress?: (done: number, total: number) => void,
): Promise<LibraryMeta> {
  const source = dir.name;
  const importedAt = Date.now();
  const entries: CollectedEntry[] = [];
  await collectEntries(dir, '', entries);
  const asyEntries = entries.filter((entry) => ASY_EXT.test(entry.name));
  // Pairing rule (bugfix 2026-12-05): keys of all `.asy` files,
  // file-existence-based (a broken `.asy` still enables its `.asc` pair).
  const asyPairs = new Set<string>(asyEntries.map((entry) => modelPairKey(entry.rel)));
  const byName = new Map<string, StoredSymbol>();
  let done = 0;
  for (const entry of asyEntries) {
    const bytes = new Uint8Array(await entry.file.arrayBuffer());
    const stored = await parseStoredSymbol(entry.name, bytes, source, importedAt);
    if (stored !== null) byName.set(stored.name, stored);
    done += 1;
    onProgress?.(done, asyEntries.length);
    if (done % PROGRESS_YIELD_EVERY === 0) await yieldToUi();
  }
  const models = await collectModels(entries, asyPairs, source, importedAt);
  return commitLibrary(
    [...byName.values()],
    models,
    metaFor(source, importedAt, entries.length, byName.size, models.length),
  );
}

/**
 * Imports the `.asy` entries **as well as** the model files (Task 32,
 * by entry path) of a zip archive (store/deflate methods,
 * nested paths, `zip.ts`) as a **merge** into the library
 * (Task 27; same names overwrite, everything else is kept).
 * Unsupported methods (`unsupported`) and foreign files count
 * towards `skipped`; missing/invalid EOCD throws a clear,
 * catchable `Error` (Viewer → existing error panel).
 *
 * @returns `meta` (run statistics incl. `models`; stored in IDB)
 */
export async function importFromZip(file: File): Promise<LibraryMeta> {
  const source = file.name;
  const importedAt = Date.now();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { files: entries, unsupported } = await readZip(bytes);
  // Pairing rule (bugfix 2026-12-05): keys of all `.asy` entries,
  // file-existence-based (a broken `.asy` still enables its `.asc` pair).
  const asyPairs = new Set<string>();
  for (const entry of entries) {
    const rel = normalizeRelPath(entry.name);
    if (ASY_EXT.test(rel)) {
      asyPairs.add(modelPairKey(rel));
    }
  }
  const byName = new Map<string, StoredSymbol>();
  const candidates: ModelCandidate[] = [];
  for (const entry of entries) {
    const rel = normalizeRelPath(entry.name);
    if (ASY_EXT.test(rel)) {
      const stored = await parseStoredSymbol(rel, entry.data, source, importedAt);
      if (stored !== null) byName.set(stored.name, stored);
    } else {
      const section = modelSection(rel, asyPairs);
      if (section !== null) {
        candidates.push({ section, key: modelNameKey(rel), data: entry.data });
      }
    }
  }
  const models = collectModelsFromData(candidates, source, importedAt);
  const total = entries.length + unsupported;
  return commitLibrary(
    [...byName.values()],
    models,
    metaFor(source, importedAt, total, byName.size, models.length),
  );
}

/**
 * Imports a JSON library archive (Task 27, Task 32: v2 with
 * models, `archive.ts`) as a **merge** into the library (same
 * names overwrite, everything else is kept). Invalid entries
 * are counted by `archiveToLibrary()` in `skipped`; wrong `format`,
 * `version` ≠ 1/2, or 0 valid entries throw a clear,
 * catchable `Error` (Viewer → existing error panel,
 * IDB state unchanged).
 *
 * @returns `meta` (run statistics incl. `models`; stored in IDB)
 */
export async function importFromArchive(file: File): Promise<LibraryMeta> {
  const source = file.name;
  const importedAt = Date.now();
  // `arrayBuffer()` + TextDecoder (instead of `file.text()`): also works in
  // test environments where `File.text()` is missing.
  const bytes = new Uint8Array(await file.arrayBuffer());
  const json = TEXT_DECODER.decode(bytes);
  const { symbols, models, skipped } = archiveToLibrary(json);
  const total = symbols.length + models.length + skipped;
  return commitLibrary(symbols, models, metaFor(source, importedAt, total, symbols.length, models.length));
}

/**
 * Builds the viewer's `symbols` map (the renderer's only resolution
 * access, `render.ts` stays pure). Priority (docs „Priorität"):
 * a single uploaded `.asy` (session, `session` ≠ `null`) overrides
 * the library entry with the same name; otherwise the library applies;
 * anything that cannot be resolved is rendered by the viewer as a
 * placeholder box.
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
 * Async iteration over directory entries (File System Access API,
 * Chromium/Edge): `values()` exists at runtime but is missing from
 * TypeScript 5.9's lib.dom → structural access via this declaration
 * (only where `showDirectoryPicker` is present).
 */
interface DirectoryEntryIterator {
  values(): AsyncIterableIterator<FileSystemDirectoryHandle | FileSystemFileHandle>;
}

/** Collected file with relative path (Task 32: model matching). */
interface CollectedEntry {
  name: string;
  rel: string;
  file: File;
}

/** Model candidate (Task 32): `section` = walk order (0 `lib/cmp`, 1 `lib/sub`, 2 top level, 3 `lib/sim`, 4 paired `.asc`). */
interface ModelCandidate {
  section: 0 | 1 | 2 | 3 | 4;
  key: string;
  file?: File;
  data?: Uint8Array;
}

/**
 * Recursive walk (`dir.values()`); collects all files **with relative
 * path** (Task 32; order = visit order).
 */
async function collectEntries(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  out: CollectedEntry[],
): Promise<void> {
  const iter = (dir as unknown as DirectoryEntryIterator).values();
  for await (const entry of iter) {
    if (entry.kind === 'file') {
      const file = await (entry as FileSystemFileHandle).getFile();
      out.push({ name: file.name, rel: prefix + file.name, file });
    } else {
      const sub = entry as FileSystemDirectoryHandle;
      await collectEntries(sub, `${prefix}${sub.name}/`, out);
    }
  }
}

/**
 * Model matching (Task 32, docs „Modelldateien (Task 32)"): `lib/cmp/`
 * (component extensions), `lib/sub/` (subcircuit extensions), top level
 * (union of both extension sets), `lib/sim/` (simulation models, `.asc`
 * block symbol plans, bugfix 2026-12-05); extensions case-insensitive;
 * anything else ignored (top-level `.asc` stays a plan, not a model —
 * unless paired, next rule). Bugfix 2026-12-05 (pairing rule): an
 * `.asc` whose lowercased basename matches a **same-folder** `.asy`
 * (file-existence-based, not parse-based) is a simulation model
 * (section 4), regardless of folder.
 * @returns `section` (0/1/2/3/4) or `null` (not a model)
 */
function modelSection(
  rel: string,
  asyPairs: ReadonlySet<string>,
): 0 | 1 | 2 | 3 | 4 | null {
  const parts = rel.split('/').filter((p) => p.length > 0);
  if (parts.length === 0) return null;
  const ext = extensionName(parts[parts.length - 1]);
  if (parts.length === 1) {
    if (TOP_MODEL_EXTS.has(ext)) return 2;
  } else if (parts.length === 3 && parts[0].toLowerCase() === 'lib') {
    if (parts[1].toLowerCase() === 'cmp' && CMP_MODEL_EXTS.has(ext)) return 0;
    if (parts[1].toLowerCase() === 'sub' && SUB_MODEL_EXTS.has(ext)) return 1;
    if (parts[1].toLowerCase() === 'sim' && SIM_MODEL_EXTS.has(ext)) return 3;
  }
  // Pairing rule (bugfix 2026-12-05): fall-through for every other
  // location — paired `.asc` (section 4) wins over "not a model".
  if (ext === 'asc' && asyPairs.has(modelPairKey(rel))) return 4;
  return null;
}

/**
 * Pairing key (bugfix 2026-12-05, docs „Modelldateien (Task 32)" →
 * Paarungs-Regel): lowercased folder path + lowercased basename
 * **without** extension, e.g. `lib/sym/POT_LOG.asc` → `lib/sym/pot_log`.
 */
function modelPairKey(rel: string): string {
  const parts = rel.split('/').filter((p) => p.length > 0);
  const base = parts[parts.length - 1].replace(/\.[^.]*$/, '');
  const folder = parts.slice(0, -1).map((p) => p.toLowerCase()).join('/');
  return `${folder}/${base.toLowerCase()}`;
}

/** Extension name lowercased (empty if none). */
function extensionName(basename: string): string {
  const idx = basename.lastIndexOf('.');
  if (idx <= 0) return '';
  return basename.slice(idx + 1).toLowerCase();
}

/** Model key = basename **with extension**, lowercased (docs „Modelldateien (Task 32)"). */
function modelNameKey(rel: string): string {
  const parts = rel.split('/');
  return parts[parts.length - 1].toLowerCase();
}

/** Normalize zip entry paths (backslashes → `/`, strip leading `./`). */
function normalizeRelPath(name: string): string {
  return name.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Model candidates (directory, Task 32) → list of `StoredModel`.
 * Deterministic order (docs „Modelldateien (Task 32)"):
 * `lib/cmp` (alphabetical) → `lib/sub` (alphabetical) → top level
 * (alphabetical) → `lib/sim` (alphabetical) → paired `.asc`
 * (alphabetical); **later entry wins** (same keys overwrite).
 * @param asyPairs pairing keys of all `.asy` files (file-existence-
 * based, bugfix 2026-12-05 pairing rule)
 */
async function collectModels(
  entries: readonly CollectedEntry[],
  asyPairs: ReadonlySet<string>,
  source: string,
  importedAt: number,
): Promise<StoredModel[]> {
  const candidates: ModelCandidate[] = [];
  for (const entry of entries) {
    const section = modelSection(entry.rel, asyPairs);
    if (section !== null) {
      candidates.push({ section, key: modelNameKey(entry.rel), file: entry.file });
    }
  }
  candidates.sort((a, b) => a.section - b.section || a.key.localeCompare(b.key));
  const byName = new Map<string, StoredModel>();
  for (const candidate of candidates) {
    const bytes = new Uint8Array(await candidate.file?.arrayBuffer() ?? new Uint8Array());
    byName.set(candidate.key, {
      name: candidate.key,
      raw: TEXT_DECODER.decode(bytes),
      source,
      importedAt,
    });
  }
  return [...byName.values()];
}

/** Model candidates (zip, bytes already read) → list of `StoredModel` (see `collectModels`). */
function collectModelsFromData(
  candidates: readonly ModelCandidate[],
  source: string,
  importedAt: number,
): StoredModel[] {
  const sorted = [...candidates].sort((a, b) => a.section - b.section || a.key.localeCompare(b.key));
  const byName = new Map<string, StoredModel>();
  for (const candidate of sorted) {
    byName.set(candidate.key, {
      name: candidate.key,
      raw: TEXT_DECODER.decode(candidate.data ?? new Uint8Array()),
      source,
      importedAt,
    });
  }
  return [...byName.values()];
}

/**
 * Parse `.asy` bytes at import time (WASM `parseAsy()`) → `StoredSymbol`.
 * Key = basename without extension, lowercased (docs „Cache (IndexedDB, `idb.ts`)").
 * Parse errors → `null` (caller counts them in `skipped`).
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

/**
 * Build `meta`; `parsed` = stored symbols, `models` = stored
 * models (Task 32), `skipped = total - parsed` (run statistics, docs
 * „Cache (IndexedDB, `idb.ts`)").
 */
function metaFor(
  source: string,
  importedAt: number,
  total: number,
  parsed: number,
  models: number,
): LibraryMeta {
  return {
    source,
    importedAt,
    total,
    parsed,
    skipped: total - parsed,
    models,
    schemaVersion: SCHEMA_VERSION,
  };
}

/** Merge import (`idb.ts`, Task 27/32) + `navigator.storage.persist()` (best-effort). */
async function commitLibrary(
  symbols: readonly StoredSymbol[],
  models: readonly StoredModel[],
  meta: LibraryMeta,
): Promise<LibraryMeta> {
  await mergeLibrary(symbols, models, meta);
  await requestPersistence();
  return meta;
}

/** `navigator.storage?.persist?.()` — best-effort, no hard error (docs). */
async function requestPersistence(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // Persistence grant is optional (storage pressure/policy) — stays without
    // an error message (docs „Import-Semantik").
  }
}
