/**
 * Unit tests for the user symbol library (Task 15, Task 32: model files;
 * docs „Nutzer-Symbolbibliothek (Web)" → „Modelldateien (Task 32)" +
 * „Required test cases" → „Ab Task 15" / „Ab Task 32").
 *
 * Test doubles (all without browser APIs, run under `stencil test --spec`):
 * - Wasm mock (`../wasm`): `parseAsy` "parses" by convention — content with
 *   `PARSE_ERROR` simulates a broken file (parse error), otherwise a
 *   minimal valid `AsySymbol` is returned.
 * - In-memory IndexedDB fake: supports exactly the API surface from `idb.ts`
 *   (open v1, stores, transactions, put/get/getAll/clear/delete); requests
 *   are delivered asynchronously, the transaction commits after all
 *   submitted requests (like real IndexedDB).
 * - Synthetic zip fixtures: local bytes + `zlib.deflateRawSync`,
 *   hand-assembled LFH/central directory/EOCD records.
 * - Directory handle fake (File System Access API) for the directory import.
 */

import { deflateRawSync } from 'zlib';
import { AsySymbol } from '../types/ast';
import {
  SYMBOLS_DB_NAME,
  LibraryMeta,
  StoredModel,
  StoredSymbol,
  clearLibrary,
  loadLibrary,
  mergeLibrary,
} from './idb';
import * as wasmApi from '../wasm';
import { buildSymbolsMap, importFromArchive, importFromDirectory, importFromZip } from './symbol-library';
import { readZip } from './zip';

/* ------------------------------------------------------------------ *
 * Wasm mock: `parseAsy` deterministically instead of for real (the spec
 * has no build artifact); `PARSE_ERROR` marker in the text = broken file.
 *
 * No `jest.mock()`: Stencil's TS preprocessor does not hoist `jest.mock`
 * (the real `../wasm` module is loaded by the import *before* the
 * registration; out-of-scope references in the factory are
 * only silently not validated). Instead the mock is set directly on the
 * writable CJS exports object — `symbol-library.ts` reads `parseAsy`
 * dynamically at call time and thus sees the mock.
 * ------------------------------------------------------------------ */

const PARSE_ERROR = 'PARSE_ERROR';

function minimalSymbol(): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [],
    graphics: [],
    texts: [],
    pins: [],
  };
}

function toText(bytes: Uint8Array | number[]): string {
  const u = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  return new TextDecoder('utf-8').decode(u);
}

const wasmExports = wasmApi as unknown as Record<string, unknown>;
wasmExports.parseAsy = (bytes: Uint8Array | number[]): Promise<string> => {
  const text = toText(bytes);
  if (text.includes(PARSE_ERROR)) {
    return Promise.reject(new Error(`line 1: ${PARSE_ERROR} (Mock)`));
  }
  return Promise.resolve(JSON.stringify(minimalSymbol()));
};

/* ------------------------------------------------------------------ *
 * In-memory IndexedDB fake
 * ------------------------------------------------------------------ */

interface FakeRequest<T> {
  result: T;
  error: Error | undefined;
  onsuccess: (() => void) | undefined;
  onerror: (() => void) | undefined;
}

function createRequest<T>(initial: T): FakeRequest<T> {
  return { result: initial, error: undefined, onsuccess: undefined, onerror: undefined };
}

/** ObjectStore with exactly the operations `idb.ts` uses. */
class FakeObjectStore {
  constructor(
    private readonly keyPath: string | null,
    private readonly data: Map<string, unknown>,
  ) {}

  private keyFor(value: unknown, explicit?: unknown): string {
    const key = this.keyPath !== null ? (value as Record<string, unknown>)[this.keyPath] : explicit;
    if (typeof key !== 'string' && typeof key !== 'number') {
      throw new Error('IndexedDB-Fake: Key fehlt (keyPath oder expliziter Key)');
    }
    return String(key);
  }

  put(value: unknown, key?: unknown): FakeRequest<unknown> {
    const req = createRequest<unknown>(undefined);
    queueMicrotask(() => {
      try {
        req.result = this.keyFor(value, key);
        this.data.set(String(req.result), value);
        req.onsuccess?.();
      } catch (err) {
        req.error = err instanceof Error ? err : new Error(String(err));
        req.onerror?.();
      }
    });
    return req;
  }

  get(key: unknown): FakeRequest<unknown> {
    const req = createRequest<unknown>(undefined);
    queueMicrotask(() => {
      req.result = this.data.get(String(key));
      req.onsuccess?.();
    });
    return req;
  }

  getAll(): FakeRequest<unknown> {
    const req = createRequest<unknown>(undefined);
    queueMicrotask(() => {
      req.result = [...this.data.values()];
      req.onsuccess?.();
    });
    return req;
  }

  clear(): FakeRequest<unknown> {
    const req = createRequest<unknown>(undefined);
    queueMicrotask(() => {
      this.data.clear();
      req.onsuccess?.();
    });
    return req;
  }

  delete(key: unknown): FakeRequest<unknown> {
    const req = createRequest<unknown>(undefined);
    queueMicrotask(() => {
      this.data.delete(String(key));
      req.onsuccess?.();
    });
    return req;
  }
}

interface FakeTransaction {
  oncomplete: (() => void) | undefined;
  onerror: (() => void) | undefined;
  onabort: (() => void) | undefined;
  error: Error | undefined;
  objectStore(name: string): FakeObjectStore;
}

/**
 * Transaction proxy: `oncomplete` runs as a macrotask — so that the
 * transaction "commits" after all asynchronously delivered store
 * requests (microtasks).
 */
function createTransaction(stores: Map<string, FakeObjectStore>): FakeTransaction {
  const tx: FakeTransaction = {
    oncomplete: undefined,
    onerror: undefined,
    onabort: undefined,
    error: undefined,
    objectStore: (name: string): FakeObjectStore => {
      const store = stores.get(name);
      if (store === undefined) {
        throw new Error(`IndexedDB-Fake: ObjectStore „${name}“ nicht in Transaktion`);
      }
      return store;
    },
  };
  setTimeout(() => {
    tx.oncomplete?.();
  }, 0);
  return tx;
}

interface FakeDatabase {
  objectStoreNames: { contains: (name: string) => boolean };
  createObjectStore(name: string, options?: { keyPath?: string }): FakeObjectStore;
  transaction(storeNames: string | string[]): FakeTransaction;
  close(): void;
}

function createDatabase(stores: Map<string, FakeObjectStore>): FakeDatabase {
  return {
    objectStoreNames: { contains: (name: string): boolean => stores.has(name) },
    createObjectStore: (
      name: string,
      options?: { keyPath?: string },
    ): FakeObjectStore => {
      const store = new FakeObjectStore(options?.keyPath ?? null, new Map());
      stores.set(name, store);
      return store;
    },
    transaction: (_storeNames: string | string[]): FakeTransaction =>
      createTransaction(stores),
    close: (): void => {
      // No-op in the fake (state stays in the factory memory).
    },
  };
}

interface FakeOpenRequest {
  result: unknown;
  error: Error | undefined;
  onupgradeneeded: (() => void) | undefined;
  onsuccess: (() => void) | undefined;
  onerror: (() => void) | undefined;
  onblocked: (() => void) | undefined;
}

/** IDBFactory with shared DB base (per name); `reset()` = empty base. */
class FakeIDBFactory {
  private readonly dbs = new Map<string, { version: number; stores: Map<string, FakeObjectStore> }>();

  reset(): void {
    this.dbs.clear();
  }

  /**
   * Simulates an already existing v1 DB (Task-32 migration test):
   * set stores + rows before opening; `open(..., 2)` then triggers
   * the `onupgradeneeded` upgrade that should add `models`.
   */
  seedLegacyDb(
    name: string,
    stores: Record<string, { keyPath: string | null; rows: Array<[string, unknown]> }>,
  ): void {
    const map = new Map<string, FakeObjectStore>();
    for (const [storeName, spec] of Object.entries(stores)) {
      const data = new Map<string, unknown>();
      for (const [key, value] of spec.rows) {
        data.set(key, value);
      }
      map.set(storeName, new FakeObjectStore(spec.keyPath, data));
    }
    this.dbs.set(name, { version: 1, stores: map });
  }

  open(name: string, version: number): FakeOpenRequest {
    const existing = this.dbs.get(name);
    let record: { version: number; stores: Map<string, FakeObjectStore> };
    if (existing !== undefined) {
      record = existing;
    } else {
      record = { version: 0, stores: new Map<string, FakeObjectStore>() };
      this.dbs.set(name, record);
    }
    const req: FakeOpenRequest = {
      result: undefined,
      error: undefined,
      onupgradeneeded: undefined,
      onsuccess: undefined,
      onerror: undefined,
      onblocked: undefined,
    };
    queueMicrotask(() => {
      const db = createDatabase(record.stores);
      const needUpgrade = record.version < version;
      if (needUpgrade) {
        req.result = db;
        req.onupgradeneeded?.();
        record.version = version;
      }
      req.result = db;
      req.onsuccess?.();
    });
    return req;
  }
}

const idbFactory = new FakeIDBFactory();

beforeAll((): void => {
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = idbFactory;
});

beforeEach((): void => {
  idbFactory.reset();
});

/* ------------------------------------------------------------------ *
 * Synthetic zip fixtures (LFH + central directory + EOCD)
 * ------------------------------------------------------------------ */

interface ZipFileSpec {
  name: string;
  data: Uint8Array;
  /** 0 = store (default 8 = deflate in this spec builder). */
  method?: 0 | 8 | number;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Builds a readable classic zip (CRC fields = 0; `readZip` does not check CRC). */
function buildZip(specs: readonly ZipFileSpec[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const spec of specs) {
    const method = spec.method ?? 8;
    const data = method === 8 ? deflateRawSync(spec.data) : spec.data;
    const nameBytes = new TextEncoder().encode(spec.name);

    const lfh = new DataView(new ArrayBuffer(30));
    lfh.setUint32(0, 0x04034b50, true);
    lfh.setUint16(4, 20, true);
    lfh.setUint16(8, method, true);
    lfh.setUint32(14, 0, true); // CRC (not verified here)
    lfh.setUint32(18, data.length, true);
    lfh.setUint32(22, spec.data.length, true);
    lfh.setUint32(26, nameBytes.length, true);
    locals.push(new Uint8Array(lfh.buffer), nameBytes, data);

    const cdh = new DataView(new ArrayBuffer(46));
    cdh.setUint32(0, 0x02014b50, true);
    cdh.setUint16(4, 20, true);
    cdh.setUint16(6, 20, true);
    cdh.setUint16(10, method, true);
    cdh.setUint32(16, 0, true); // CRC
    cdh.setUint32(20, data.length, true);
    cdh.setUint32(24, spec.data.length, true);
    cdh.setUint16(28, nameBytes.length, true);
    cdh.setUint32(42, offset, true);
    central.push(new Uint8Array(cdh.buffer), nameBytes);

    offset += 30 + nameBytes.length + data.length;
  }
  const cdStart = offset;
  const cdParts = central;
  const cdBytes = concatBytes(cdParts);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, specs.length, true);
  eocd.setUint16(10, specs.length, true);
  eocd.setUint32(12, cdBytes.length, true);
  eocd.setUint32(16, cdStart, true);
  return concatBytes([...locals, cdBytes, new Uint8Array(eocd.buffer)]);
}

const ASCII = (text: string): Uint8Array => new TextEncoder().encode(text);

/* ------------------------------------------------------------------ *
 * File/directory handles (File System Access API, fake)
 * ------------------------------------------------------------------ */

/** `File` double: `importFromZip`/`getFile` only use `name` + `arrayBuffer()`. */
function fileLike(name: string, content: string | Uint8Array): File {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return {
    name,
    arrayBuffer: async (): Promise<ArrayBuffer> => bytes.slice().buffer,
  } as unknown as File;
}

interface FileHandleFake {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
}

interface DirHandleFake {
  kind: 'directory';
  name: string;
  values: () => AsyncIterableIterator<HandleFake>;
}

type HandleFake = FileHandleFake | DirHandleFake;

function fileHandle(name: string, content: string): FileHandleFake {
  const file = fileLike(name, content);
  return { kind: 'file', name, getFile: async (): Promise<File> => file };
}

function dirHandle(name: string, children: readonly HandleFake[]): DirHandleFake {
  return {
    kind: 'directory',
    name,
    values: (): AsyncIterableIterator<HandleFake> =>
      (async function* (): AsyncGenerator<HandleFake, void, unknown> {
        for (const child of children) {
          yield child;
        }
      })(),
  };
}

/* ------------------------------------------------------------------ *
 * Test helpers (IDB entries/meta directly for `idb.ts` tests)
 * ------------------------------------------------------------------ */

function storedEntry(name: string, source: string, importedAt: number): StoredSymbol {
  return {
    name,
    raw: `// ${name}.asy (Raw)`,
    symbol: minimalSymbol(),
    source,
    importedAt,
  };
}

function modelEntry(name: string, raw: string, source: string, importedAt: number): StoredModel {
  return { name, raw, source, importedAt };
}

function metaFor(
  source: string,
  importedAt: number,
  total: number,
  parsed: number,
  models: number,
): LibraryMeta {
  return { source, importedAt, total, parsed, skipped: total - parsed, models, schemaVersion: 1 };
}

/* ------------------------------------------------------------------ *
 * Tests
 * ------------------------------------------------------------------ */

describe('symbol-library (Task 15)', () => {
  describe('DB-Name-Guard (Doku-Wert `webspice-symbols`)', () => {
    it('ist exakt der dokumentierte Name (Zeichen-Codes, Tippfehler-fest)', () => {
      // 119 101 98 115 112 105 99 101  45  115 121 109 98 111 108 115
      const expected = [119, 101, 98, 115, 112, 105, 99, 101, 45, 115, 121, 109, 98, 111, 108, 115];
      expect(Array.from(SYMBOLS_DB_NAME).map((c) => c.charCodeAt(0))).toEqual(expected);
    });
  });

  describe('zip.ts `readZip`', () => {
    it('entpackt store- + deflate-Einträge, verschachtelte Pfade; Verzeichnisse entfallen', async () => {
      const bytes = buildZip([
        { name: 'root/README.txt', data: ASCII('fremd'), method: 0 },
        { name: 'corpus/diode.asy', data: ASCII('DIODE_INHALT'), method: 8 },
        { name: 'corpus/cap.asy', data: ASCII('CAP_INHALT'), method: 0 },
        { name: 'corpus/sub/', data: new Uint8Array(0) },
      ]);
      const { files, unsupported } = await readZip(bytes);
      expect(unsupported).toBe(0);
      expect(files).toEqual([
        { name: 'root/README.txt', data: ASCII('fremd') },
        { name: 'corpus/diode.asy', data: ASCII('DIODE_INHALT') },
        { name: 'corpus/cap.asy', data: ASCII('CAP_INHALT') },
      ]);
    });

    it('zählt nicht unterstützte Methoden; die übrigen Einträge bleiben unangetastet', async () => {
      const bytes = buildZip([
        { name: 'ok.asy', data: ASCII('GUT'), method: 8 },
        { name: 'bzip.asy', data: ASCII('ZIPPT_NICHT'), method: 9 },
      ]);
      const { files, unsupported } = await readZip(bytes);
      expect(unsupported).toBe(1);
      expect(files).toEqual([{ name: 'ok.asy', data: ASCII('GUT') }]);
    });

    it('wirft fehlendes EOCD als klare, abfängbare Fehlermeldung', async () => {
      await expect(readZip(ASCII('das ist kein zip-archiv'))).rejects.toThrow(
        /defekte Zip-Datei: EOCD/,
      );
    });
  });

  describe('idb.ts: Import-/Lade-/Lösch-Semantik', () => {
    it('Load ohne Import: Symbole + Modelle leer + `meta` null (kein Fehlerzustand)', async () => {
      const load = await loadLibrary();
      expect(load.symbols).toEqual([]);
      expect(load.models).toEqual([]);
      expect(load.meta).toBeNull();
    });

    it('Merge (Task 27): B nach A → Union; gemeinsame Namen tragen B\'s `source`/`importedAt`/`symbol`', async () => {
      await mergeLibrary(
        [storedEntry('diode', 'korpus-a', 1), storedEntry('res', 'korpus-a', 1)],
        [],
        metaFor('korpus-a', 1, 2, 2, 0),
      );
      const diodeB: StoredSymbol = {
        ...storedEntry('diode', 'korpus-b', 2),
        symbol: { ...minimalSymbol(), symbolType: 'NODER' },
      };
      await mergeLibrary(
        [diodeB, storedEntry('cap', 'korpus-b', 2)],
        [],
        metaFor('korpus-b', 2, 2, 2, 0),
      );

      const load = await loadLibrary();
      // Union of all imports — A-only entries stay intact.
      expect(load.symbols.map((s) => s.name).sort()).toEqual(['cap', 'diode', 'res']);
      // Shared name: overwritten as a whole (B's fields).
      const diode = load.symbols.find((s) => s.name === 'diode');
      expect(diode?.source).toBe('korpus-b');
      expect(diode?.importedAt).toBe(2);
      expect(diode?.symbol).toEqual({ ...minimalSymbol(), symbolType: 'NODER' });
      // A-only entry unchanged.
      const res = load.symbols.find((s) => s.name === 'res');
      expect(res?.source).toBe('korpus-a');
      expect(res?.importedAt).toBe(1);
      // `meta` = statistics of the last import run.
      expect(load.meta).toEqual(metaFor('korpus-b', 2, 2, 2, 0));
    });

    it('Merge Modelle (Task 32): B nach A → Union; gleiche Namen tragen B\'s `raw`/`source`/`importedAt`', async () => {
      await mergeLibrary(
        [],
        [modelEntry('standard.dio', '.model 1N4148 D (N=1)', 'korpus-a', 1)],
        metaFor('korpus-a', 1, 1, 0, 1),
      );
      await mergeLibrary(
        [],
        [
          modelEntry('standard.dio', '.model 1N4148 D (N=2)', 'korpus-b', 2),
          modelEntry('mylib.sub', '.subckt M A B\nR1 A B 1k\n.ends', 'korpus-b', 2),
        ],
        metaFor('korpus-b', 2, 2, 0, 2),
      );

      const load = await loadLibrary();
      const names = load.models.map((m) => m.name).sort();
      expect(names).toEqual(['mylib.sub', 'standard.dio']);
      const standard = load.models.find((m) => m.name === 'standard.dio');
      expect(standard?.raw).toBe('.model 1N4148 D (N=2)');
      expect(standard?.source).toBe('korpus-b');
      expect(standard?.importedAt).toBe(2);
    });

    it('`clearLibrary` leert alle Stores inkl. `models` + meta (einziger Full-Reset, Task 27/32)', async () => {
      await mergeLibrary(
        [storedEntry('diode', 'korpus-a', 1)],
        [modelEntry('standard.dio', '.model 1N4148 D (N=1)', 'korpus-a', 1)],
        metaFor('korpus-a', 1, 2, 1, 1),
      );
      await clearLibrary();

      const load = await loadLibrary();
      expect(load.symbols).toEqual([]);
      expect(load.models).toEqual([]);
      expect(load.meta).toBeNull();
    });

    it('IDB-Migration v1 → v2 (Task 32): Bestands-Symbole bleiben, `models` wird angelegt', async () => {
      idbFactory.seedLegacyDb(SYMBOLS_DB_NAME, {
        symbols: { keyPath: 'name', rows: [['diode', storedEntry('diode', 'alt', 1)]] },
        meta: { keyPath: null, rows: [['meta', metaFor('alt', 1, 1, 1, 0)]] },
      });
      // `open(..., 2)` on the v1 DB → `onupgradeneeded` creates `models`;
      // the merge then runs over all three stores.
      await mergeLibrary([], [modelEntry('standard.dio', '.model 1N4148 D (N=1)', 'neu', 2)], metaFor('neu', 2, 1, 0, 1));

      const load = await loadLibrary();
      expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
      const model = load.models.find((m) => m.name === 'standard.dio');
      expect(model?.raw).toBe('.model 1N4148 D (N=1)');
      expect(load.meta?.source).toBe('neu');
    });
  });

  describe('Verzeichnis-Import (`importFromDirectory`)', () => {
    it('verschachtelte Verzeichnisse; nur gültige `.asy`; total/parsed/skipped korrekt', async () => {
      const dir = dirHandle('my-lib', [
        fileHandle('diode.asy', 'DIODE'),
        fileHandle('LED.ASY', 'LED (große Endung)'),
        fileHandle('readme.txt', 'fremd'),
        fileHandle('broken.asy', `PARSE_ERROR: defekte Datei`),
        fileHandle('notes.asx', 'fremde Endung'),
        dirHandle('sub', [fileHandle('res.asy', 'RES')]),
      ]);
      const meta = await importFromDirectory(dir as unknown as FileSystemDirectoryHandle);

      // `importedAt` is a timestamp → only check the fields that are deterministic.
      expect(meta).toEqual(
        expect.objectContaining({
          source: 'my-lib',
          total: 6,
          parsed: 3,
          skipped: 3,
          models: 0,
          schemaVersion: 1,
        }),
      );
      expect(meta.importedAt).toBeGreaterThan(0);

      const load = await loadLibrary();
      const names = load.symbols.map((s) => s.name).sort();
      expect(names).toEqual(['diode', 'led', 'res']);
      expect(load.symbols.every((s) => s.source === 'my-lib')).toBe(true);
      expect(load.models).toEqual([]);
      expect(load.meta).not.toBeNull();
    });

    it('onProgress (Task 36): Callback pro `.asy` (done steigend, total konstant = gefundene `.asy`)', async () => {
      const dir = dirHandle('my-lib', [
        fileHandle('a.asy', 'A'),
        fileHandle('b.asy', 'B'),
        fileHandle('readme.txt', 'fremd'),
        fileHandle('broken.asy', `PARSE_ERROR: defekte Datei`),
        dirHandle('sub', [fileHandle('c.asy', 'C')]),
      ]);
      const calls: Array<[number, number]> = [];
      const meta = await importFromDirectory(dir as unknown as FileSystemDirectoryHandle, (done, total) => {
        calls.push([done, total]);
      });

      // 4 found `.asy` (including the broken one — it is also processed).
      expect(calls).toEqual([
        [1, 4],
        [2, 4],
        [3, 4],
        [4, 4],
      ]);
      expect(meta).toEqual(expect.objectContaining({ total: 5, parsed: 3, skipped: 2, models: 0 }));
    });

    it('onProgress (Task 36): ohne Callback unverändertes Verhalten (keine Aufrufe, kein Fehler)', async () => {
      const dir = dirHandle('my-lib', [fileHandle('a.asy', 'A')]);
      const meta = await importFromDirectory(dir as unknown as FileSystemDirectoryHandle);
      expect(meta).toEqual(expect.objectContaining({ total: 1, parsed: 1, skipped: 0 }));
    });

    it('Modelldateien (Task 32): `lib/cmp/`, `lib/sub/`, Top-Level; Key mit Endung lowercased, `raw` verbatim', async () => {
      const dir = dirHandle('my-lib', [
        fileHandle('diode.asy', 'DIODE'),
        fileHandle('extra.cir', '.include extra.lib'),
        dirHandle('lib', [
          dirHandle('cmp', [
            fileHandle('STANDARD.DIO', '.model 1N4148 D (N=1 IS=1e-10)'),
            fileHandle('notes.txt', 'kein Modell'),
          ]),
          dirHandle('sub', [
            fileHandle('MYLIB.SUB', '.subckt M A B\nR1 A B 1k\n.ends'),
            fileHandle('readme.md', 'kein Modell'),
          ]),
        ]),
      ]);
      const meta = await importFromDirectory(dir as unknown as FileSystemDirectoryHandle);

      expect(meta).toEqual(
        expect.objectContaining({
          source: 'my-lib',
          total: 6,
          parsed: 1,
          skipped: 5,
          models: 3,
          schemaVersion: 1,
        }),
      );

      const load = await loadLibrary();
      const byName = new Map(load.models.map((m) => [m.name, m]));
      // Key = basename with extension, lowercased (SPICE references by file name).
      expect([...byName.keys()].sort()).toEqual(['extra.cir', 'mylib.sub', 'standard.dio']);
      // Raw verbatim (no SPICE parsing), case of the content is kept.
      expect(byName.get('standard.dio')?.raw).toBe('.model 1N4148 D (N=1 IS=1e-10)');
      expect(byName.get('mylib.sub')?.raw).toBe('.subckt M A B\nR1 A B 1k\n.ends');
      expect(byName.get('extra.cir')?.raw).toBe('.include extra.lib');
      // Same import labels as the symbols.
      expect(load.models.every((m) => m.source === 'my-lib')).toBe(true);
    });

    it('Modell-Matching nur an den dokumentierten Orten (Task 32 + Bugfix 2026-12-05): fremde Ordner/Endungen + ungepaarte `.asc` ignoriert', async () => {
      const dir = dirHandle('my-lib', [
        fileHandle('ok.dio', '.model A D (N=1)'),
        fileHandle('wrong.txt', 'kein Modell'), // Top level: foreign extension (union: only cmp/sub extensions)
        fileHandle('plan.asc', 'Version 4'), // Top level: `.asc` stays a plan, not a model
        dirHandle('lib', [
          dirHandle('cmp', [
            fileHandle('a.bjt', '.model B NPN'),
            fileHandle('b.txt', 'kein Modell'),
          ]),
          dirHandle('dio', [fileHandle('c.dio', '.model C D (N=1)')]), // wrong folder
          dirHandle('sim', [fileHandle('pot_log.asc', 'Version 4\nFLAG 160 48 1')]), // sim models (bugfix 2026-12-05)
        ]),
        dirHandle('foo', [
          fileHandle('d.sub', '.subckt D\n.ends'), // wrong folder
          fileHandle('e.asc', 'Version 4'), // wrong folder: `.asc` only counts in `lib/sim/`
        ]),
      ]);
      const meta = await importFromDirectory(dir as unknown as FileSystemDirectoryHandle);

      expect(meta).toEqual(expect.objectContaining({ total: 9, parsed: 0, skipped: 9, models: 3 }));
      const load = await loadLibrary();
      expect(load.symbols).toEqual([]);
      expect(load.models.map((m) => m.name).sort()).toEqual(['a.bjt', 'ok.dio', 'pot_log.asc']);
      expect(load.models.find((m) => m.name === 'pot_log.asc')?.raw).toBe('Version 4\nFLAG 160 48 1');
    });

    it('gleiche Key in `lib/cmp/` und Top-Level (Task 32): späterer Eintrag gewinnt (cmp → Top-Level)', async () => {
      const dir = dirHandle('my-lib', [
        fileHandle('std.dio', 'TOP'),
        dirHandle('lib', [dirHandle('cmp', [fileHandle('std.dio', 'CMP')])]),
      ]);
      await importFromDirectory(dir as unknown as FileSystemDirectoryHandle);

      const load = await loadLibrary();
      expect(load.models.map((m) => m.name)).toEqual(['std.dio']);
      expect(load.models[0]?.raw).toBe('TOP');
    });

    it('Paarungs-Regel (Bugfix 2026-12-05): `.asc` + gleichnamiges `.asy` im selben Ordner → Simulations-Modell (Abschnitt 4); Top-Level-Paar zählt auch', async () => {
      const dir = dirHandle('my-lib', [
        dirHandle('lib', [
          dirHandle('sym', [
            fileHandle('pot_log.asc', 'Version 4\nFLAG 160 48 1'),
            fileHandle('pot_log.asy', 'POT_LOG'),
          ]),
        ]),
        fileHandle('foo.asc', 'Version 4'), // Top-Level-Paar zählt ebenfalls
        fileHandle('foo.asy', 'FOO'),
      ]);
      const meta = await importFromDirectory(dir as unknown as FileSystemDirectoryHandle);

      expect(meta).toEqual(
        expect.objectContaining({ total: 4, parsed: 2, skipped: 2, models: 2, schemaVersion: 1 }),
      );

      const load = await loadLibrary();
      // Das gepaarte `.asc` wird als Modell erfasst (Key mit Endung,
      // lowercased); das `.asy` bleibt Symbol.
      expect(load.models.map((m) => m.name).sort()).toEqual(['foo.asc', 'pot_log.asc']);
      expect(load.models.find((m) => m.name === 'pot_log.asc')?.raw).toBe('Version 4\nFLAG 160 48 1');
      expect(load.symbols.map((s) => s.name).sort()).toEqual(['foo', 'pot_log']);
    });

    it('Paarungs-Regel: case-insensitive (Ordner + Basename): `POT_LOG.ASC` + `pot_log.asy`', async () => {
      const dir = dirHandle('my-lib', [
        fileHandle('POT_LOG.ASC', 'Version 4'),
        fileHandle('pot_log.asy', 'POT_LOG'),
      ]);
      const meta = await importFromDirectory(dir as unknown as FileSystemDirectoryHandle);

      expect(meta).toEqual(expect.objectContaining({ total: 2, parsed: 1, skipped: 1, models: 1 }));
      const load = await loadLibrary();
      expect(load.models.map((m) => m.name)).toEqual(['pot_log.asc']);
      expect(load.symbols.map((s) => s.name)).toEqual(['pot_log']);
    });

    it('Paarungs-Regel: `.asy` in anderem Ordner zählt nicht (Jig-Muster: `examples/jigs/x.asc` + `lib/sym/x.asy`)', async () => {
      const dir = dirHandle('my-lib', [
        dirHandle('examples', [dirHandle('jigs', [fileHandle('x.asc', 'Version 4')])]),
        dirHandle('lib', [dirHandle('sym', [fileHandle('x.asy', 'X')])]),
      ]);
      const meta = await importFromDirectory(dir as unknown as FileSystemDirectoryHandle);

      // Ungepaart im selben Ordner → bleibt Plan, kein Modell.
      expect(meta).toEqual(expect.objectContaining({ total: 2, parsed: 1, skipped: 1, models: 0 }));
      const load = await loadLibrary();
      expect(load.models).toEqual([]);
      expect(load.symbols.map((s) => s.name)).toEqual(['x']);
    });

    it('Paarungs-Regel: defekter `.asy` (`PARSE_ERROR`) aktiviert das Paar trotzdem (datei-existenzbasiert, nicht parse-basiert)', async () => {
      const dir = dirHandle('my-lib', [
        dirHandle('lib', [
          dirHandle('sym', [
            fileHandle('pot.asc', 'Version 4'),
            fileHandle('pot.asy', `PARSE_ERROR: defekte Datei`),
          ]),
        ]),
      ]);
      const meta = await importFromDirectory(dir as unknown as FileSystemDirectoryHandle);

      expect(meta).toEqual(expect.objectContaining({ total: 2, parsed: 0, skipped: 2, models: 1 }));
      const load = await loadLibrary();
      // Modell erfasst (Extraktion lässt den Eintrag später unverändert,
      // wenn das Symbol fehlt); das defekte Symbol nicht gespeichert.
      expect(load.models.map((m) => m.name)).toEqual(['pot.asc']);
      expect(load.symbols).toEqual([]);
    });

    it('Paarungs-Regel: Kollision `lib/sim/pot.asc` + gepaartes `lib/sym/pot.asc` → späterer Eintrag (Abschnitt 4) gewinnt', async () => {
      const dir = dirHandle('my-lib', [
        dirHandle('lib', [
          dirHandle('sim', [fileHandle('pot.asc', 'LIB_SIM_VARIANTE')]),
          dirHandle('sym', [
            fileHandle('pot.asc', 'GEPAARTES_VARIANTE'),
            fileHandle('pot.asy', 'POT'),
          ]),
        ]),
      ]);
      await importFromDirectory(dir as unknown as FileSystemDirectoryHandle);

      const load = await loadLibrary();
      expect(load.models.map((m) => m.name)).toEqual(['pot.asc']);
      expect(load.models[0]?.raw).toBe('GEPAARTES_VARIANTE');
    });
  });

  describe('Zip-Import (`importFromZip`)', () => {
    it('verschachtelte `.asy` aus store + deflate; fremde/defekte Einträge gezählt', async () => {
      const zipBytes = buildZip([
        { name: 'corpus/diode.asy', data: ASCII('DIODE'), method: 8 },
        { name: 'corpus/cap.asy', data: ASCII('CAP'), method: 0 },
        { name: 'corpus/bad.asy', data: ASCII('PARSE_ERROR'), method: 8 },
        { name: 'docs/readme.txt', data: ASCII('fremd'), method: 0 },
        { name: 'bzip/other.asy', data: ASCII('ZIPPT_NICHT'), method: 9 },
      ]);
      const meta = await importFromZip(fileLike('korpus.zip', zipBytes));

      // total = 5 entries (4 loaded + 1 unsupported method);
      // parsed = diode/cap; skipped = bad.asy + readme.txt + other.asy.
      // `importedAt` is a timestamp → only check the fields that are deterministic.
      expect(meta).toEqual(
        expect.objectContaining({
          source: 'korpus.zip',
          total: 5,
          parsed: 2,
          skipped: 3,
          models: 0,
          schemaVersion: 1,
        }),
      );

      const load = await loadLibrary();
      expect(load.symbols.map((s) => s.name).sort()).toEqual(['cap', 'diode']);
      expect(load.symbols.every((s) => s.source === 'korpus.zip')).toBe(true);
      expect(load.models).toEqual([]);
      expect(load.meta?.source).toBe('korpus.zip');
    });

    it('Modelldateien im Zip (Task 32): per Entry-Pfad; Backslash/`./`-Pfade normalisiert', async () => {
      const zipBytes = buildZip([
        { name: 'corpus/diode.asy', data: ASCII('DIODE'), method: 8 },
        { name: 'lib/cmp/STANDARD.DIO', data: ASCII('.model 1N4148 D (N=1)'), method: 8 },
        { name: 'lib\\sub\\MYLIB.SUB', data: ASCII('.subckt M A B\n.ends'), method: 0 },
        { name: './extra.cir', data: ASCII('.include extra.lib'), method: 0 },
        { name: 'lib/dio/wrong.dio', data: ASCII('.model W D (N=1)'), method: 0 }, // wrong folder
      ]);
      const meta = await importFromZip(fileLike('korpus.zip', zipBytes));

      expect(meta).toEqual(
        expect.objectContaining({
          source: 'korpus.zip',
          total: 5,
          parsed: 1,
          skipped: 4,
          models: 3,
          schemaVersion: 1,
        }),
      );

      const load = await loadLibrary();
      expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
      expect(load.models.map((m) => m.name).sort()).toEqual(['extra.cir', 'mylib.sub', 'standard.dio']);
      expect(load.models.every((m) => m.source === 'korpus.zip')).toBe(true);
    });

    it('Paarungs-Regel im Zip (Bugfix 2026-12-05): `lib/sym/pot_log.asc` + `lib/sym/pot_log.asy` → Modell (Entry-Pfad)', async () => {
      const zipBytes = buildZip([
        { name: 'lib/sym/pot_log.asc', data: ASCII('Version 4\nFLAG 160 48 1'), method: 8 },
        { name: 'lib/sym/pot_log.asy', data: ASCII('POT_LOG'), method: 8 },
      ]);
      const meta = await importFromZip(fileLike('korpus.zip', zipBytes));

      expect(meta).toEqual(expect.objectContaining({ total: 2, parsed: 1, skipped: 1, models: 1 }));
      const load = await loadLibrary();
      expect(load.models.map((m) => m.name)).toEqual(['pot_log.asc']);
      expect(load.models[0]?.raw).toBe('Version 4\nFLAG 160 48 1');
      expect(load.symbols.map((s) => s.name)).toEqual(['pot_log']);
    });

    it('defektes Zip (kein EOCD) → klarer Fehler, vorheriger Zustand bleibt erhalten', async () => {
      await mergeLibrary(
        [storedEntry('diode', 'vorher', 7)],
        [],
        metaFor('vorher', 7, 1, 1, 0),
      );
      const badZip = fileLike('defekt.zip', 'keine zip-bytes');
      await expect(importFromZip(badZip)).rejects.toThrow(/defekte Zip-Datei/);

      const load = await loadLibrary();
      expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
      expect(load.meta?.source).toBe('vorher');
    });
  });

  describe('Archiv-Import (`importFromArchive`, Task 27/32)', () => {
    it('valides v2-Archiv (Symbole + Modelle) → Merge (Union mit Bestand); ungültige Einträge in `skipped`', async () => {
      await mergeLibrary(
        [storedEntry('diode', 'bestands', 1)],
        [],
        metaFor('bestands', 1, 1, 1, 0),
      );
      const archive = JSON.stringify({
        format: 'webspice-library',
        version: 2,
        exportedAt: 9,
        symbols: [
          {
            name: 'diode',
            raw: 'DIODE_B',
            symbol: { ...minimalSymbol(), symbolType: 'NODER' },
            source: 'archiv.json',
            importedAt: 5,
          },
          {
            name: 'cap',
            raw: 'CAP_B',
            symbol: minimalSymbol(),
            source: 'archiv.json',
            importedAt: 5,
          },
          { name: '', raw: 'x', symbol: {}, source: 's', importedAt: 5 },
          { name: 'defekt', raw: 'x', symbol: 'kein-objekt', source: 's', importedAt: 5 },
        ],
        models: [
          { name: 'standard.dio', raw: '.model 1N4148 D (N=1)', source: 'archiv.json', importedAt: 5 },
          { name: '', raw: '.model X D (N=1)', source: 's', importedAt: 5 },
        ],
      });
      const meta = await importFromArchive(fileLike('archiv.json', archive));

      expect(meta).toEqual(
        expect.objectContaining({
          source: 'archiv.json',
          total: 6,
          parsed: 2,
          skipped: 4,
          models: 1,
          schemaVersion: 1,
        }),
      );
      const load = await loadLibrary();
      // Union: existing entry + 2 valid symbol entries; `diode`
      // carries the archive fields (overwritten as a whole).
      expect(load.symbols.map((s) => s.name).sort()).toEqual(['cap', 'diode']);
      const diode = load.symbols.find((s) => s.name === 'diode');
      expect(diode?.source).toBe('archiv.json');
      expect(diode?.symbol).toEqual({ ...minimalSymbol(), symbolType: 'NODER' });
      // Model from the v2 archive lands in the `models` store.
      const model = load.models.find((m) => m.name === 'standard.dio');
      expect(model?.raw).toBe('.model 1N4148 D (N=1)');
      expect(model?.source).toBe('archiv.json');
      expect(model?.importedAt).toBe(5);
    });

    it('v1-Archiv (ohne `models`) → gültiger Import, leere Modellmenge (Task 32)', async () => {
      const archive = JSON.stringify({
        format: 'webspice-library',
        version: 1,
        exportedAt: 9,
        symbols: [
          {
            name: 'diode',
            raw: 'DIODE_A',
            symbol: minimalSymbol(),
            source: 'archiv.json',
            importedAt: 5,
          },
        ],
      });
      const meta = await importFromArchive(fileLike('archiv.json', archive));

      expect(meta).toEqual(
        expect.objectContaining({ source: 'archiv.json', total: 1, parsed: 1, skipped: 0, models: 0 }),
      );
      const load = await loadLibrary();
      expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
      expect(load.models).toEqual([]);
    });

    it('nur-Modelle-Archiv (0 Symbole, ≥ 1 Modell) → gültiger Import (Task 32)', async () => {
      const archive = JSON.stringify({
        format: 'webspice-library',
        version: 2,
        exportedAt: 9,
        symbols: [],
        models: [
          { name: 'standard.dio', raw: '.model 1N4148 D (N=1)', source: 'archiv.json', importedAt: 5 },
          { name: 'mylib.sub', raw: '.subckt M A B\n.ends', source: 'archiv.json', importedAt: 5 },
        ],
      });
      const meta = await importFromArchive(fileLike('archiv.json', archive));

      expect(meta).toEqual(
        expect.objectContaining({ source: 'archiv.json', total: 2, parsed: 0, skipped: 2, models: 2 }),
      );
      const load = await loadLibrary();
      expect(load.symbols).toEqual([]);
      expect(load.models.map((m) => m.name).sort()).toEqual(['mylib.sub', 'standard.dio']);
    });

    it('ungültiges Archiv (falsches format / version ≠ 1/2 / kein JSON / 0 gültige Einträge) → Fehler, IDB unverändert', async () => {
      await mergeLibrary(
        [storedEntry('diode', 'vorher', 7)],
        [],
        metaFor('vorher', 7, 1, 1, 0),
      );
      const validSymbol = {
        name: 'diode',
        raw: 'r',
        symbol: minimalSymbol(),
        source: 's',
        importedAt: 1,
      };
      const cases = [
        'gar kein json',
        JSON.stringify({ format: 'anderes-format', version: 1, exportedAt: 1, symbols: [validSymbol] }),
        JSON.stringify({ format: 'webspice-library', version: 3, exportedAt: 1, symbols: [validSymbol] }),
        JSON.stringify({ format: 'webspice-library', version: 1, exportedAt: 1, symbols: [] }),
        JSON.stringify({ format: 'webspice-library', version: 2, exportedAt: 1, symbols: [], models: [] }),
        JSON.stringify({ format: 'webspice-library', version: 1, exportedAt: 1, symbols: 'kein-array' }),
      ];
      for (const json of cases) {
        await expect(importFromArchive(fileLike('archiv.json', json))).rejects.toThrow();
      }
      const load = await loadLibrary();
      expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
      expect(load.meta?.source).toBe('vorher');
    });
  });

  describe('Priorität + App-Start (docs „Priorität“/„Import-Semantik“)', () => {
    it('Bibliothek → Map; fehlende Namen fehlen (Platzhalter-Pfad im Viewer)', () => {
      const lib: StoredSymbol[] = [storedEntry('diode', 'korpus', 1), storedEntry('cap', 'korpus', 1)];
      const map = buildSymbolsMap(lib, null);
      expect(map.has('diode')).toBe(true);
      expect(map.has('cap')).toBe(true);
      expect(map.has('res')).toBe(false);
    });

    it('Einzel-`.asy`-Upload (Session) überschreibt den Bibliotheks-Eintrag', () => {
      const libSymbol = minimalSymbol();
      const sessionSymbol = { ...minimalSymbol(), properties: { Value: 'Session' } };
      const lib: StoredSymbol[] = [
        { name: 'diode', raw: '', symbol: libSymbol, source: 'korpus', importedAt: 1 },
      ];
      const map = buildSymbolsMap(lib, { name: 'diode', symbol: sessionSymbol });
      expect(map.get('diode')).toBe(sessionSymbol);
    });

    it('App-Start: Bibliothek steht vor dem ersten Render bereit (Load → Map)', async () => {
      await mergeLibrary(
        [storedEntry('diode', 'korpus-start', 3), storedEntry('cap', 'korpus-start', 3)],
        [],
        metaFor('korpus-start', 3, 2, 2, 0),
      );
      const load = await loadLibrary();
      expect(load.meta).not.toBeNull();
      const map = buildSymbolsMap(load.symbols, null);
      expect([...map.keys()].sort()).toEqual(['cap', 'diode']);
    });
  });
});
