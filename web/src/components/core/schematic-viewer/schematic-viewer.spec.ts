/**
 * Spezifikation für <schematic-viewer> — Task 17 (Pan 1:1) + Task 19
 * (freies Drag ohne Space-Gating) + Task 20 (Start-Prompt bei leeren
 * Bibliotheks-DB), zugehörig zu `schematic-viewer.tsx`.
 *
 * Abgedeckte Required-Test-Cases (docs „Required test cases"):
 * - Freier Pan-Start/Ende: Button 0 (Maus/Stift/Touch) startet den Pan
 *   ohne Space, Buttons 1/2 nicht, `pointerup` beendet ihn;
 * - 1:1-Pann: 100 px Drag ⇒ Δt = 50 (k=2, S=2) bzw. Δt = 100 (S=1)
 *   (jeweils ohne Space);
 * - Zoom-Ziel: Anker fix (k 1→2→4, `zoomTarget`), Clamping bei k 0.1/50;
 * - Start-Prompt (Task 20): sichtbar bei leeren DB (Titel, beide
 *   Aktionen, „Später", Status `keine Symbol-Bibliothek`) und hidden bei
 *   vorbestückter DB; „Später" = session-only (hidden, kein IDB-Schreib-
 *   zugriff); Verzeichnis-/Zip-Import-Erfolg schließt den Dialog
 *   (Status-Label + Source); defekte Zip → Dialog bleibt offen +
 *   Fehler-Zeile im Dialog; Picker-Abort bleibt offen ohne Fehler-Zeile.
 *
 * Die Komponente rendert kein Schematic im Test (keine `.asc`), daher
 * ist `viewportEl` `null` und `applyTransform()` eine No-Op — die Tests
 * prüfen die Zustände `k`/`tx`/`ty` (Source of Truth) statt des
 * DOM-Transforms. Private Methoden/Fields werden über einen
 * dokumentierten Cast auf `SpecPage.rootInstance` erreicht (kein `any`).
 */
import { deflateRawSync } from 'zlib';
import { newSpecPage, SpecPage } from '@stencil/core/testing';
import { AsySymbol } from '../../../types/ast';
import {
  LibraryMeta,
  StoredSymbol,
  importLibrary,
  loadLibrary,
} from '../../../symbol-library/idb';
import * as wasmApi from '../../../wasm';
import { SchematicViewer } from './schematic-viewer';

/** Zustand + private Handler des <schematic-viewer> (Task 17/19). */
interface Viewer {
  k: number;
  tx: number;
  ty: number;
  panning: boolean;
  lastClient: { x: number; y: number } | null;
  onPointerDown: (ev: PointerEvent) => void;
  onPointerMove: (ev: PointerEvent) => void;
  onPointerUp: (ev: PointerEvent) => void;
  zoomAt: (c: { x: number; y: number }, factor: number) => void;
}

/** `rootInstance` auf den Viewer-Zustand tippen (kein `any`). */
function viewer(page: SpecPage): Viewer {
  return page.rootInstance as unknown as Viewer;
}

/** Das <svg> der Komponente (im Shadow-Root). */
function svgOf(page: SpecPage): SVGSVGElement {
  return page.root.shadowRoot!.querySelector('svg')!;
}

/** Pointer-Ereignis fälschen (Minimales: `onPointerDown/Move/Up` lesen nur diese Felder). */
function pointer(opts: {
  pointerType?: string;
  button?: number;
  clientX?: number;
  clientY?: number;
}): PointerEvent {
  const preventDefault = (): void => {};
  return {
    pointerType: opts.pointerType ?? 'mouse',
    button: opts.button ?? 0,
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    pointerId: 1,
    preventDefault,
  } as unknown as PointerEvent;
}

async function page(): Promise<SpecPage> {
  return newSpecPage({
    components: [SchematicViewer],
    html: `<schematic-viewer></schematic-viewer>`,
  });
}

describe('<schematic-viewer> Task 19: freier Pan-Start/Ende (ohne Space)', () => {
  it('Maus-`pointerdown` (Button 0) beginnt den Pan — Space nicht nötig', async () => {
    const p = await page();
    const v = viewer(p);
    const svg = svgOf(p);
    v.onPointerDown(
      pointer({ pointerType: 'mouse', clientX: 100, clientY: 50 })
    );
    expect(v.panning).toBe(true);
    expect(v.lastClient).toEqual({ x: 100, y: 50 });
    expect(svg.classList.contains('panning')).toBe(true);
  });

  it('Nicht-primäre Buttons (1/2) beginnen keinen Pan', async () => {
    const p = await page();
    const v = viewer(p);
    const svg = svgOf(p);
    v.onPointerDown(
      pointer({ pointerType: 'mouse', button: 1, clientX: 0, clientY: 0 })
    );
    expect(v.panning).toBe(false);
    expect(v.lastClient).toBeNull();
    expect(svg.classList.contains('panning')).toBe(false);

    v.onPointerDown(
      pointer({ pointerType: 'mouse', button: 2, clientX: 0, clientY: 0 })
    );
    expect(v.panning).toBe(false);
    expect(v.lastClient).toBeNull();
    expect(svg.classList.contains('panning')).toBe(false);
  });

  it('Touch-`pointerdown` (Button 0) beginnt den Pan', async () => {
    const p = await page();
    const v = viewer(p);
    v.onPointerDown(
      pointer({
        pointerType: 'touch',
        clientX: 10,
        clientY: 20,
      })
    );
    expect(v.panning).toBe(true);
    expect(v.lastClient).toEqual({ x: 10, y: 20 });
  });

  it('`pointerup` beendet einen aktiven Pan', async () => {
    const p = await page();
    const v = viewer(p);
    const svg = svgOf(p);
    v.onPointerDown(
      pointer({ pointerType: 'mouse', clientX: 0, clientY: 0 })
    );
    expect(v.panning).toBe(true);
    expect(svg.classList.contains('panning')).toBe(true);

    v.onPointerUp(
      pointer({ pointerType: 'mouse', clientX: 10, clientY: 10 })
    );
    expect(v.panning).toBe(false);
    expect(v.lastClient).toBeNull();
    expect(svg.classList.contains('panning')).toBe(false);
  });
});

describe('<schematic-viewer> Task 17: 1:1-Pann (Maus = Inhalt)', () => {
  it('Annahme: k=2, S=2 ⇒ 100 px Drag ⇒ Δt = 50 (1:1 mit der Maus)', async () => {
    const p = await page();
    const v = viewer(p);
    const svg = svgOf(p);
    // Mock-SVG: `getScreenCTM()` liefert eine Identität; wir setzen die
    // CTM-Skala auf 2 (viewBox→Screen) — die Pan-Pfad liest nur `ctm.a`/`ctm.c`.
    (
      svg as unknown as {
        getScreenCTM: () => { a: number; b: number; c: number; d: number; e: number; f: number };
      }
    ).getScreenCTM = () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 });

    v.k = 2;
    v.tx = 0;
    v.ty = 0;
    v.onPointerDown(pointer({ pointerType: 'mouse', clientX: 100, clientY: 100 }));
    v.onPointerMove(pointer({ pointerType: 'mouse', clientX: 200, clientY: 150 }));
    // Δx = 100 px / S=2 = 50; Δy = 50 px / S=2 = 25.
    expect(v.tx).toBe(50);
    expect(v.ty).toBe(25);
    expect(v.k).toBe(2);

    v.onPointerUp(pointer({ pointerType: 'mouse', clientX: 200, clientY: 150 }));
    expect(v.panning).toBe(false);
    expect(v.lastClient).toBeNull();
  });

  it('S=1 (Identität-SVG): 100 px Drag ⇒ Δt = 100 (1:1)', async () => {
    const p = await page();
    const v = viewer(p);
    v.k = 1;
    v.tx = 0;
    v.ty = 0;
    v.onPointerDown(pointer({ pointerType: 'mouse', clientX: 0, clientY: 0 }));
    v.onPointerMove(pointer({ pointerType: 'mouse', clientX: 100, clientY: -40 }));
    expect(v.tx).toBe(100);
    expect(v.ty).toBe(-40);
  });
});

describe('<schematic-viewer> Task 17: Zoom (Anker fix, Clamp)', () => {
  it('Zoom-Verhalten: Anker bleibt fix über k 1→2→4 (`zoomTarget`-Invariante)', async () => {
    const p = await page();
    const v = viewer(p);
    const anchor = { x: 50, y: 40 };
    v.k = 1;
    v.tx = 10;
    v.ty = -20;
    // Zoom ×2 um den Anker: `zoomTarget({t},{k0=1,k1=2},{r})` = r - (k1/k0)·(r-t)
    // = r - 2(r-t) = 2t - r.  tx' = 20 - 50 = -30, ty' = -40 - 40 = -80.
    v.zoomAt(anchor, 2);
    expect(v.k).toBe(2);
    expect(v.tx).toBeCloseTo(-30, 10);
    expect(v.ty).toBeCloseTo(-80, 10);

    // Weitere ×2: invariant (r−t)/k bleibt über die Schritte stabil —
    // r=50, k0=1, t=10 → (50-10)/1 = 40; k1=2: t' = r - (k1/k0)·(r-t) =
    // 50 - 2·(50-10) = -30 ✓.
    v.zoomAt(anchor, 2);
    expect(v.k).toBe(4);
    // Invariante nach dem 2. Schritt: (r-t')/k' = (50-(-30))/2 = 40 —
    // identisch zum Ausgangswert.  3. Schritt k1=8: t'' = r - (8/2)·(r-t')
    // = 50 - 4·(50+30) = 50 - 320 = -270.
    v.zoomAt(anchor, 2);
    expect(v.k).toBe(8);
    expect(v.tx).toBeCloseTo(-270, 10);
  });

  it('Zoom-Clamping: k < 0.1 und k > 50 werden geklemmt', async () => {
    const p = await page();
    const v = viewer(p);
    const anchor = { x: 0, y: 0 };
    v.k = 1;
    v.tx = 0;
    v.ty = 0;
    // Faktor 0.001 ⇒ k wird auf 0.1 geklemmt.
    v.zoomAt(anchor, 0.001);
    expect(v.k).toBeCloseTo(0.1, 10);
    // Faktor 5000 ⇒ k wird auf 50 geklemmt.
    v.zoomAt(anchor, 5000);
    expect(v.k).toBeCloseTo(50, 10);
  });
});

/* ==================================================================== *
 * Task 20: Start-Prompt (leere Bibliotheks-DB, docs „Start-Prompt (Task 20)")
 * ==================================================================== *
 *
 * Selbstständiger Block: Fake-IndexedDB (Kopie des Blocks aus
 * `symbol-library.spec.ts`, gleiche API-Fläche wie `idb.ts`),
 * `showDirectoryPicker`-Shim (muss vor der ersten `newSpecPage` stehen —
 * `canPickDirectory` ist ein Field-Initializer der Komponente),
 * `File`/`FileHandle`-Doubles, synthetisches Zip. Die obigen Task-17/19-
 * Blöcke laufen unverändert (Dateireihenfolge).
 */

/** `PARSE_ERROR`-Markertext = Mock-Parsefehler (defekte Datei). */
const PARSE_ERROR = 'PARSE_ERROR';

/** Minimum gültiges `AsySymbol` für Mock-Parser + Vorbestückung. */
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

/**
 * WASM-Parser deterministisch mocken (Spec hat kein Build-Artefakt).
 * Direkte Zuweisung auf das schreibbare CJS-Exports-Objekt (kein
 * `jest.mock` — Stencils TS-Preprocessor hoistet es nicht);
 * `symbol-library.ts` liest `parseAsy` zur Aufrufzeit dynamisch
 * (Pattern: `symbol-library.spec.ts`).
 */
const wasmExports = wasmApi as unknown as Record<string, unknown>;
wasmExports.parseAsy = (bytes: Uint8Array | number[]): Promise<string> => {
  const text = toText(bytes);
  if (text.includes(PARSE_ERROR)) {
    return Promise.reject(new Error(`line 1: ${PARSE_ERROR} (Mock)`));
  }
  return Promise.resolve(JSON.stringify(minimalSymbol()));
};

/* ------------------------------------------------------------------ *
 * In-Memory-IndexedDB-Fake (Kopie aus `symbol-library.spec.ts`)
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

/** ObjektStore mit genau den Operationen, die `idb.ts` nutzt. */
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
 * Transaktions-Proxy: `oncomplete` läuft als Macrotask — damit nach allen
 * asynchron ausgelieferten Store-Anfragen (Microtasks) „kommittert“ wird.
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
      // Im Fake ohne Wirkung (Zustand bleibt im Factory-Memory erhalten).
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

/** IDBFactory mit geteilter DB-Basis (pro Name); `reset()` = leere Basis. */
class FakeIDBFactory {
  private readonly dbs = new Map<string, { version: number; stores: Map<string, FakeObjectStore> }>();

  reset(): void {
    this.dbs.clear();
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

/* ------------------------------------------------------------------ *
 * Synthetische Zip-Fixtures (LFH + Central Directory + eoCD)
 * ------------------------------------------------------------------ */

interface ZipFileSpec {
  name: string;
  data: Uint8Array;
  /** 0 = store (Default 8 = Deflate in diesem Spec-Builder). */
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

/** Baut ein lesbares klassisches Zip (CRC-Fields = 0; `readZip` prüft keine CRC). */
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
    lfh.setUint32(14, 0, true); // CRC (wird hier nicht verifiziert)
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
  const cdBytes = concatBytes(central);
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
 * Datei-/Verzeichnis-Handles (File System Access API, Fake)
 * ------------------------------------------------------------------ */

/** `File`-Double: `importFromZip`/`getFile` nutzen nur `name` + `arrayBuffer()`. */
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
 * Task-20-Test-Hilfen
 * ------------------------------------------------------------------ */

/** Microtask-/Macrotask-Warteschlange durchspülen (Fake-IDB: `setTimeout(0)`-Commit). */
const flush = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Shadow-Root der Komponente. */
function shadowOf(p: SpecPage): ShadowRoot {
  return p.root.shadowRoot!;
}

/** Start-Prompt-Overlay (Task 20, `data-prompt`). */
function promptOf(p: SpecPage): HTMLElement {
  return shadowOf(p).querySelector<HTMLElement>('[data-prompt]')!;
}

/** Rote Fehler-Zeile im Dialog (Task 20, `data-prompt-error`). */
function promptErrorOf(p: SpecPage): HTMLElement {
  return shadowOf(p).querySelector<HTMLElement>('[data-prompt-error]')!;
}

/** Statuszeile (`.status`) — wird imperativ befüllt. */
function statusOf(p: SpecPage): HTMLElement {
  return shadowOf(p).querySelector<HTMLElement>('.status')!;
}

/** Haupt-Fehler-Panel (`.error-panel`) — bleibt bei Prompt-Fehlern zusätzlich sichtbar. */
function errorPanelOf(p: SpecPage): HTMLElement {
  return shadowOf(p).querySelector<HTMLElement>('.error-panel')!;
}

/** Button exakt nach Label suchen (Toolbar- und Prompt-Buttons leben gemeinsam). */
function buttonByLabel(p: SpecPage, label: string): HTMLButtonElement {
  const buttons = Array.from(shadowOf(p).querySelectorAll('button'));
  const found = buttons.find((b) => b.textContent?.trim() === label);
  if (found === undefined) {
    throw new Error(`Button „${label}“ nicht gefunden`);
  }
  return found as HTMLButtonElement;
}

/** Verstecktes Zip-File-Input (einziges `<input accept=".zip">`). */
function zipInputOf(p: SpecPage): HTMLInputElement {
  return shadowOf(p).querySelector<HTMLInputElement>('input[type="file"][accept=".zip"]')!;
}

/** Task-20-Ref `zipInputEl` des Viewers (Wire-Check: Button → Input). */
function viewer20(p: SpecPage): { zipInputEl: HTMLInputElement | null } {
  return p.rootInstance as unknown as { zipInputEl: HTMLInputElement | null };
}

/** Bibliotheks-Eintrag für das Vorbestücken (Key `name`, Key der `symbols`-Store). */
function storedEntry(name: string, source: string, importedAt: number): StoredSymbol {
  return {
    name,
    raw: `// ${name}.asy (Raw)`,
    symbol: minimalSymbol(),
    source,
    importedAt,
  };
}

function metaFor(source: string, importedAt: number, total: number, parsed: number): LibraryMeta {
  return { source, importedAt, total, parsed, skipped: total - parsed, schemaVersion: 1 };
}

/**
 * Ergebnis des `showDirectoryPicker`-Shims; `null` = Picker vom Nutzer
 * abgebrochen (Shim verweigert mit `AbortError`, wie eine echte Abwahl).
 */
let currentPicker: DirHandleFake | null = null;

describe('<schematic-viewer> Task 20: Start-Prompt (leere Bibliotheks-DB)', () => {
  const win = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  const prevIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  /**
   * Der Shim steht auf dem **Prototyp** der MockWindow, nicht als
   * Own-Property von `window`: Stencil ruft `resetPlatform()` →
   * `MockWindow.close()` → `resetWindow()` im globalen `beforeEach`/
   * `afterEach` **und zu Beginn jeder `newSpecPage`** — `resetWindow`
   * (in `@stencil/core/mock-doc`) entfernt dabei *jede* Own-Property der
   * MockWindow (außer `document`/`performance`/`customElements`).
   * Own-Properties wären also immer schon weg, bevor der component-wide
   * Field-Initializer `canPickDirectory` `window.showDirectoryPicker`
   * liest. Prototyp-Eigenschaften überspringt `resetWindow`
   * (`hasOwnProperty`-Check) und sie bleiben per Prototyp-Kette sichtbar.
   */
  const winProto = Object.getPrototypeOf(win) as object as Record<string, unknown>;
  const prevProtoPick = winProto.showDirectoryPicker;

  beforeAll((): void => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = idbFactory;
    Object.defineProperty(winProto, 'showDirectoryPicker', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: (): Promise<FileSystemDirectoryHandle> => {
        if (currentPicker === null) {
          return Promise.reject(new DOMException('Picker wurde abgebrochen', 'AbortError'));
        }
        return Promise.resolve(currentPicker as unknown as FileSystemDirectoryHandle);
      },
    });
  });

  afterAll((): void => {
    (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDB;
    if (prevProtoPick === undefined) {
      delete winProto.showDirectoryPicker;
    } else {
      winProto.showDirectoryPicker = prevProtoPick;
    }
  });

  beforeEach((): void => {
    idbFactory.reset();
    currentPicker = null;
  });

  it('leere Bibliotheks-DB → Prompt sichtbar (Titel, beide Aktionen, „Später"); Status `keine Symbol-Bibliothek`; Fehler-Panel aus', async () => {
    const p = await page();
    await flush();
    const prompt = promptOf(p);
    // `showPrompt()`: Overlay ist nicht mehr `hidden`.
    expect(prompt.hidden).toBe(false);
    expect(prompt.querySelector('.prompt-title')?.textContent?.trim()).toBe(
      'Keine Symbol-Bibliothek geladen'
    );
    // Beide Aktionen + Skip-Link vorhanden; „Verzeichnis öffnen" nur
    // mit `showDirectoryPicker` (Shim ist installiert → Button da).
    expect(buttonByLabel(p, 'Verzeichnis öffnen')).toBeInstanceOf(HTMLButtonElement);
    expect(buttonByLabel(p, 'Zip bereitstellen')).toBeInstanceOf(HTMLButtonElement);
    expect(buttonByLabel(p, 'Später')).toBeInstanceOf(HTMLButtonElement);
    expect(statusOf(p).hidden).toBe(false);
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(promptErrorOf(p).hidden).toBe(true);
  });

  it('„Später" → Prompt wird `hidden`; Toolbar/Status unverändert; kein IDB-Schreibzugriff', async () => {
    const p = await page();
    await flush();
    expect(promptOf(p).hidden).toBe(false);
    buttonByLabel(p, 'Später').click();
    await flush();
    expect(promptOf(p).hidden).toBe(true);
    expect(promptErrorOf(p).hidden).toBe(true);
    // Statuszeile + Toolbar bleiben unverändert (Viewer arbeitet weiter
    // im leeren-Bibliotheks-Zustand).
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    expect(buttonByLabel(p, 'Bibliothek entfernen')).toBeInstanceOf(HTMLButtonElement);
    expect(buttonByLabel(p, 'Zip…')).toBeInstanceOf(HTMLButtonElement);
    // Skip ist session-only: kein IDB-Zustand (noch `meta === null`).
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
  });

  it('„Verzeichnis öffnen" → erfolgreicher Import (Fake): Prompt geschlossen, Status `Bibliothek: mylib · 2 Symbole`, IDB mit Einträgen + `meta`', async () => {
    currentPicker = dirHandle('mylib', [
      fileHandle('diode.asy', 'DIODE'),
      fileHandle('res.asy', 'RES'),
    ]);
    const p = await page();
    await flush();
    expect(promptOf(p).hidden).toBe(false);
    buttonByLabel(p, 'Verzeichnis öffnen').click();
    await flush();
    expect(promptOf(p).hidden).toBe(true);
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(statusOf(p).textContent).toBe('Bibliothek: mylib · 2 Symbole');
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name).sort()).toEqual(['diode', 'res']);
    expect(load.symbols.every((s) => s.source === 'mylib')).toBe(true);
    expect(load.meta).toEqual(
      expect.objectContaining({
        source: 'mylib',
        total: 2,
        parsed: 2,
        skipped: 0,
        schemaVersion: 1,
      })
    );
  });

  it('„Zip bereitstellen" → erfolgreicher Zip-Import: Prompt geschlossen, Source = Zip-Dateiname', async () => {
    const zipBytes = buildZip([
      { name: 'lib/c.asy', data: ASCII('CAP'), method: 0 },
      { name: 'lib/d.asy', data: ASCII('DIODE'), method: 0 },
    ]);
    const p = await page();
    await flush();
    expect(promptOf(p).hidden).toBe(false);
    // Wire: Button klickt das versteckte `.zip`-Input (Ref gesetzt).
    expect(viewer20(p).zipInputEl).toBe(zipInputOf(p));
    buttonByLabel(p, 'Zip bereitstellen').click();
    // Nutzerwahl simulieren: `files` setzen + `change`-Ereignis.
    const input = zipInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('myzip.zip', zipBytes)],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(promptOf(p).hidden).toBe(true);
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(statusOf(p).textContent).toBe('Bibliothek: myzip.zip · 2 Symbole');
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name).sort()).toEqual(['c', 'd']);
    expect(load.symbols.every((s) => s.source === 'myzip.zip')).toBe(true);
    expect(load.meta).toEqual(
      expect.objectContaining({
        source: 'myzip.zip',
        total: 2,
        parsed: 2,
        skipped: 0,
      })
    );
  });

  it('defekte Zip-Datei → Prompt bleibt sichtbar + rote Fehler-Zeile im Dialog; Haupt-Fehler-Panel sichtbar', async () => {
    const p = await page();
    await flush();
    expect(promptOf(p).hidden).toBe(false);
    const input = zipInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('defekt.zip', 'keine zip-bytes')],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // Prompt bleibt offen: Nutzer kann erneut wählen oder „Später".
    expect(promptOf(p).hidden).toBe(false);
    const promptError = promptErrorOf(p);
    expect(promptError.hidden).toBe(false);
    expect(promptError.textContent).toMatch(/defekte Zip-Datei/);
    // Zusätzlich: das Haupt-Fehler-Panel zeigt dieselbe Meldung.
    const panel = errorPanelOf(p);
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toMatch(/defekte Zip-Datei/);
    // Bibliothek bleibt im Ausgangszustand (kein Teil-Zustand).
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
  });

  it('`showDirectoryPicker`-Abort (Nutzer bricht Picker ab) → Prompt bleibt sichtbar, keine Fehler-Zeile im Dialog', async () => {
    // `currentPicker === null` → Shim verweigert mit `AbortError`.
    const p = await page();
    await flush();
    expect(promptOf(p).hidden).toBe(false);
    buttonByLabel(p, 'Verzeichnis öffnen').click();
    await flush();
    // Abbruch ist kein Fehler: Prompt offen, ohne Fehler-Zeile, ohne
    // Haupt-Fehler-Panel, Bibliothek unverändert.
    expect(promptOf(p).hidden).toBe(false);
    expect(promptErrorOf(p).hidden).toBe(true);
    expect(errorPanelOf(p).hidden).toBe(true);
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
  });

  it('vorbestückte Bibliotheks-DB (`meta` + Symbole) → Prompt ist vom Start an hidden', async () => {
    await importLibrary(
      [storedEntry('diode', 'korpus', 1), storedEntry('cap', 'korpus', 1)],
      metaFor('korpus', 1, 2, 2),
    );
    const p = await page();
    await flush();
    expect(promptOf(p).hidden).toBe(true);
    expect(promptErrorOf(p).hidden).toBe(true);
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 2 Symbole');
    expect(errorPanelOf(p).hidden).toBe(true);
  });
});
