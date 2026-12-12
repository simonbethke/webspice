/**
 * Specification for <app-root> — Task 25 (start experience: splash
 * + setup wizard + no-file; replaces Task 23) + Task 22 (menubar +
 * Settings window), belonging to `app-root.tsx`.
 *
 * The pan/zoom viewport (free drag, pinch, zoom, plan grid) lives in
 * `<ws-canvas>` since Task 45 — its tests are in
 * `ws-canvas/ws-canvas.spec.ts`; this spec covers the viewer around the
 * canvas (docs „Canvas component (Task 45)").
 *
 * Covered Required-Test-Cases (docs „Required test cases"):
 * - Start experience (Task 25): Splash shows at app start **always** on top
 *   (Hero `splash/splash.png`, name "webspice" + claim, "Open
 *   schematic"/"Set up library"/"Later"); setup wizard above it,
 *   if no library (3 steps; "Start import" only with
 *   selected source; Zip choice starts immediately; success → auto-close
 *   after ~1.2 s; error → step-3 error line + main error panel);
 *   "Later" ends the experience (session-only); No-File watermark
 *   „keine Datei geladen" open, as soon as the experience is closed and no
 *   schematic is loaded; picker abort (step 2) without error; no
 *   auto-reopen after "Remove library" (setup button becomes visible
 *   again); "Open schematic" clicks the hidden `.asc` input;
 * - Menubar + Settings (Task 22, Task 29): title click toggles
 *   the menu,
 *   click outside (.canvas) and Escape close; "Open…"/
 *   "Open Symbol…" click the hidden `.asc`/`.asy` input;
 *   "Settings…" opens the Settings window (status incl. import date
 *   resp. `keine Symbol-Bibliothek`), Escape/"Close" close —
 *   backdrop click does not; "Import file…" (`.zip`/`.json`,
 *   routing per file extension)/"Directory…"/"Remove library"
 *   (separated row) drive the existing import/cache paths;
 *   Help → "Info" opens/closes the Info window.
  * - Dialog header (Task 28): all 4 dialogs (Settings, Library,
  *   Info, Wizard) have a `.dialog-header` (title + ✕
  *   `aria-label="Schließen"`); ✕ **and** footer "Close" close
  *   (wizard ✕ leaves the Splash open); drag over the header (Button 0,
  *   not on ✕) moves the card via `translate3d` (clamped to the
  *   overlay bounds, second drag continues), `pointercancel` ends,
  *   offset reset on close (reopen → centered); Splash without
  *   header/✕ (fixed centered).
 * - Canvas integration (Task 45): the `.canvas` div contains
 *   `<ws-canvas>` (the viewer no longer owns the SVG host); the View-menu
 *   actions reach the canvas public methods (`zoomIn`/…); the sim layers
 *   are appended into `canvas.getViewportElement()` and survive a refresh.
 *
 * Private methods/fields are reached via a documented cast on
 * `SpecPage.rootInstance` (no `any`).
 */
import { deflateRawSync } from 'zlib';
import { newSpecPage, SpecPage } from '@stencil/core/testing';
import { AsySymbol, Schematic } from '../../../types/ast';
import { SimProgress } from '../../../types/sim';
import {
  LibraryMeta,
  StoredSymbol,
  mergeLibrary,
  loadLibrary,
} from '../../../symbol-library/idb';
import * as wasmApi from '../../../wasm';
import { AppRoot } from './app-root';
import { WsButton } from '../ws-button/ws-button';
import { WsCanvas } from '../ws-canvas/ws-canvas';
import { WsDialog } from '../ws-dialog/ws-dialog';
import { WsToolbar } from '../ws-toolbar/ws-toolbar';

/** State + private handlers of <app-root> (private, typed here). */
interface Viewer {
  /** Bugfix 2026-12-04: symbol resolution status (private, typed here). */
  ast: Schematic | null;
  symbols: Map<string, AsySymbol>;
  resolution: () => { resolved: number; total: number };
  /** Task 43: opens the library window (IDB reload + open + escape sync). */
  openLibrary: () => Promise<void>;
}

/** Type `rootInstance` as the viewer state (no `any`). */
function viewer(page: SpecPage): Viewer {
  return page.rootInstance as unknown as Viewer;
}

/** The drawing-area `<svg>` — inside the `<ws-canvas>` shadow root (Task 45). */
function svgOf(page: SpecPage): SVGSVGElement {
  const canvas = page.root!.shadowRoot!.querySelector('ws-canvas');
  if (canvas === null) throw new Error('ws-canvas not found');
  const svg = canvas.shadowRoot!.querySelector('svg');
  if (svg === null) throw new Error('canvas svg not found');
  return svg as SVGSVGElement;
}

/** The `<ws-canvas>` shadow root (sim layers live in its viewport `<g>`). */
function canvasShadowOf(page: SpecPage): ShadowRoot {
  const canvas = page.root!.shadowRoot!.querySelector('ws-canvas');
  if (canvas === null) throw new Error('ws-canvas not found');
  const root = canvas.shadowRoot;
  if (root === null) throw new Error('ws-canvas shadow root not found');
  return root;
}

async function page(): Promise<SpecPage> {
  return newSpecPage({
    components: [AppRoot, WsButton, WsCanvas, WsDialog, WsToolbar],
    html: `<app-root></app-root>`,
  });
}

/* ==================================================================== *
 * Task 25: Start experience (Splash + setup wizard + No-File, docs
 * „Start-Erlebnis (Task 25)")
 * ==================================================================== *
 *
 * Self-contained block: fake IndexedDB (copy of the block from
 * `symbol-library.spec.ts`, same API surface as `idb.ts`),
 * `showDirectoryPicker` shim (must come before the first `newSpecPage` —
 * `canPickDirectory` is a field initializer of the component),
 * `File`/`FileHandle` doubles, synthetic zip. The Task-17/19 blocks
 * above run unchanged (file order).
 */

/** `PARSE_ERROR` marker text = mock parse error (corrupt file). */
const PARSE_ERROR = 'PARSE_ERROR';

/** Minimal valid `AsySymbol` for the mock parser + preloading. */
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
 * Mock the WASM parser deterministically (the spec has no build artifact).
 * Direct assignment on the writable CJS exports object (no
 * `jest.mock` — Stencil's TS preprocessor does not hoist it);
 * `symbol-library.ts` reads `parseAsy` dynamically at call time
 * (pattern: `symbol-library.spec.ts`).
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
 * Task 33: `.op` simulation (rgspice) — WASM mocks
 * ------------------------------------------------------------------ */

/**
 * Reference AST (V/R; netlist `V1 1 0 5` + `R1 1 0 1k`, as in
 * `netlist.spec.ts`). Delivered as a JSON string by `parseAsc` (mock).
 */
const REFERENCE_AST: Schematic = {
  version: null,
  sheet: null,
  wires: [
    { x1: 100, y1: 100, x2: 100, y2: 150 },
    { x1: 150, y1: 100, x2: 150, y2: 200 },
    { x1: 150, y1: 200, x2: 100, y2: 200 },
  ],
  flags: [
    { x: 100, y: 120, name: '1' },
    { x: 120, y: 200, name: '0' },
  ],
  symbols: [
    {
      name: 'volt',
      x: 100,
      y: 150,
      orientation: 'R0',
      attributes: { InstName: 'V1', SpiceLine: 'V? 0 0 5' },
      windows: [],
    },
    {
      name: 'res',
      x: 100,
      y: 100,
      orientation: 'R0',
      attributes: { InstName: 'R1', SpiceLine: 'R? 0 0 1k' },
      windows: [],
    },
  ],
  bustaps: [],
  texts: [],
  graphics: [],
  // 2026-12-06 (Ergebnis-Darstellung auf dem Plan): a DATAFLAG line on
  // the FLAG (100, 120) of net `1` → label `round($*10)/10` = 50/10 = 5.
  extras: ['DATAFLAG 100 120 "round($*10)/10"'],
};

/** Reference `SimulationResult` JSON (rgspice order: `v(…)` then `i(…)`).
 * `v(1) = 5.001` (2026-12-06, User-Request): non-integer so the label
 * test exercises `round($*10)/10` → `5 V` while the hover hint shows the
 * raw `5.001 V`. */
const REFERENCE_SIM_JSON = JSON.stringify({
  title: null,
  // Task 47 (contract change): `times` = one stamp per sample (`.op` → `[0.0]`).
  times: [0],
  waveforms: [
    { name: 'v(1)', points: [5.001] },
    { name: 'v(0)', points: [0] },
    { name: 'i(R1)', points: [0.005] },
    { name: 'i(V1)', points: [-0.005] },
  ],
  warnings: [],
});

/** Mock state (reset in the „Ab Task 33" `beforeEach`). */
const simState: {
  ast: Schematic;
  result: string;
  error: string | undefined;
  calls: string[];
  /**
   * Task 50: `.tran` progress samples the mock forwards to `onProgress`
   * before the run settles (empty = no samples, e.g. `.op` runs).
   */
  progress: SimProgress[];
  /**
   * 2026-12-07: optional hold gate — while set, `simulateOpProgress`
   * waits for `promise` before settling (lets tests close the dialog
   * mid-run; the live-timer interval then keeps ticking).
   */
  hold: { promise: Promise<void>; release: () => void } | null;
} = {
  ast: REFERENCE_AST,
  result: REFERENCE_SIM_JSON,
  error: undefined,
  calls: [],
  progress: [],
  hold: null,
};

wasmExports.parseAsc = (): Promise<string> =>
  Promise.resolve(JSON.stringify(simState.ast));
wasmExports.simulateOpProgress = (
  netlist: string,
  onProgress?: (progress: SimProgress) => void,
): Promise<string> => {
  simState.calls.push(netlist);
  // Task 50 (rgspice R22): the samples arrive before the run settles —
  // the mock forwards them synchronously, like the worker does.
  for (const sample of simState.progress) onProgress?.(sample);
  const settle = async (): Promise<string> => {
    if (simState.hold !== null) await simState.hold.promise;
    // Error contract of the WASM side (Task 50, fail-fast): a single
    // `simulation: …` display string — the Task-40 multi-error array is
    // gone for run errors (generator errors keep their list).
    if (simState.error !== undefined) throw simState.error;
    return simState.result;
  };
  return settle();
};
// Block-symbol extraction (docs „Hierarchie (Block-Symbole)"): `onSimulateOp`
// resolves the WASM api first and injects `parse` into the pure core. The
// simulation tests have no library models (no plans → `parse` unused); an
// empty schematic keeps the injected parser harmless.
wasmExports.ensureWasm = (): Promise<{ parse: (bytes: Uint8Array | number[]) => string }> =>
  Promise.resolve({
    parse: (): string =>
      JSON.stringify({ version: null, sheet: null, wires: [], flags: [], bustaps: [], symbols: [], texts: [], graphics: [] }),
  });

/* ------------------------------------------------------------------ *
 * In-memory IndexedDB fake (copy from `symbol-library.spec.ts`)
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

/** Object store with exactly the operations that `idb.ts` uses. */
class FakeObjectStore {
  constructor(
    private readonly keyPath: string | null,
    private readonly data: Map<string, unknown>,
  ) {}

  private keyFor(value: unknown, explicit?: unknown): string {
    const key = this.keyPath !== null ? (value as Record<string, unknown>)[this.keyPath] : explicit;
    if (typeof key !== 'string' && typeof key !== 'number') {
      throw new Error('IndexedDB fake: key missing (keyPath or explicit key)');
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
 * Transaction proxy: `oncomplete` runs as a macrotask — so that it
 * "commits" after all asynchronously dispatched store requests (microtasks).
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
        throw new Error(`IndexedDB fake: ObjectStore "${name}" not in transaction`);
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
      // No effect in the fake (state stays in factory memory).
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
 * Synthetic zip fixtures (LFH + central directory + eoCD)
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
 * Task-25 test helpers (start experience; replace the Task-23 helpers,
 * same infrastructure)
 * ------------------------------------------------------------------ */

/** Flush the microtask/macrotask queue (fake IDB: `setTimeout(0)` commit). */
const flush = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Shadow root of the component. */
function shadowOf(p: SpecPage): ShadowRoot {
  return p.root.shadowRoot!;
}

/** Overlay host (`<ws-dialog>`): DOM element plus the `open` prop the
 *  tests read (the component reflects its visibility onto `open`). */
type OverlayEl = HTMLElement & { open: boolean };

/** Splash screen overlay (Task 25, `data-splash`). */
function splashOf(p: SpecPage): OverlayEl {
  return shadowOf(p).querySelector<OverlayEl>('[data-splash]')!;
}

/** „Bibliothek einrichten" (Splash, Task 25, `[data-splash-setup]`). */
function setupBtnOf(p: SpecPage): HTMLButtonElement {
  const el = splashOf(p).querySelector<HTMLButtonElement>('[data-splash-setup]');
  if (el === null) {
    throw new Error('"Set up library" button (`data-splash-setup`) not found');
  }
  return el;
}

/** Setup wizard overlay (Task 25, `[data-wizard]`). */
function wizardOf(p: SpecPage): OverlayEl {
  const el = shadowOf(p).querySelector<OverlayEl>('[data-wizard]');
  if (el === null) throw new Error('wizard overlay (`data-wizard`) not found');
  return el;
}

/** Wizard step 1/2/3 (Task 25, `[data-wizard-step]`). */
function wizardStepOf(p: SpecPage, step: 1 | 2 | 3): HTMLElement {
  const el = wizardOf(p).querySelector<HTMLElement>(`[data-wizard-step="${step}"]`);
  if (el === null) throw new Error(`wizard step ${step} not found`);
  return el;
}

/** Wizard zip file input (Task 25, `[data-wizard-zip]`; separate from Settings). */
function wizardZipInputOf(p: SpecPage): HTMLInputElement {
  const el = shadowOf(p).querySelector<HTMLInputElement>('input[data-wizard-zip]');
  if (el === null) throw new Error('wizard zip input (`input[data-wizard-zip]`) not found');
  return el;
}

/**
 * Source display lines of the wizard (Task 26, `data-wizard-source`):
 * one under step 2, one as the first line of step 3.
 */
function wizardSourceLinesOf(p: SpecPage): HTMLElement[] {
  return Array.from(wizardOf(p).querySelectorAll<HTMLElement>('[data-wizard-source]'));
}

/** Wizard throbber (Task 26, `data-wizard-throbber`; three dots). */
function wizardThrobberOf(p: SpecPage): HTMLElement {
  const el = wizardOf(p).querySelector<HTMLElement>('[data-wizard-throbber]');
  if (el === null) throw new Error('wizard throbber (`data-wizard-throbber`) not found');
  return el;
}

/** „Fertig" footer (Task 26, `data-wizard-foot-ok`; only visible on success). */
function wizardFootOkOf(p: SpecPage): HTMLElement {
  const el = wizardOf(p).querySelector<HTMLElement>('[data-wizard-foot-ok]');
  if (el === null) throw new Error('"Done" footer (`data-wizard-foot-ok`) not found');
  return el;
}

/** Wizard error footer (Task 25, `data-wizard-foot3`; only visible on error). */
function wizardFoot3Of(p: SpecPage): HTMLElement {
  const el = wizardStepOf(p, 3).querySelector<HTMLElement>('[data-wizard-foot3]');
  if (el === null) throw new Error('wizard error footer (`data-wizard-foot3`) not found');
  return el;
}

/** No-file watermark (Task 25, `.no-file`). */
function noFileOf(p: SpecPage): HTMLElement {
  const el = shadowOf(p).querySelector<HTMLElement>('.no-file');
  if (el === null) throw new Error('no-file watermark (`.no-file`) not found');
  return el;
}

/** Status line (`.status`) — filled imperatively. */
function statusOf(p: SpecPage): HTMLElement {
  return shadowOf(p).querySelector<HTMLElement>('.status')!;
}

/** Main error panel (`.error-panel`) — stays additionally visible on splash errors. */
function errorPanelOf(p: SpecPage): HTMLElement {
  return shadowOf(p).querySelector<HTMLElement>('.error-panel')!;
}

/** Find button exactly by label (splash, menu, and settings buttons live together).
 *  Matches both raw `<button>` (menu/skip/close-x) and `<ws-button>` hosts;
 *  `textContent` works for both (slot children live on the host). */
function buttonByLabel(p: SpecPage, label: string): HTMLElement {
  const buttons = Array.from(
    shadowOf(p).querySelectorAll<HTMLElement>('button, ws-button')
  );
  const found = buttons.find((b) => b.textContent?.trim() === label);
  if (found === undefined) {
    throw new Error(`Button "${label}" not found`);
  }
  return found;
}

/**
 * Hidden file import input of the **Settings** (Task 29,
 * `input[data-import-file-input]`, `accept=".zip,.json"`; the
 * setup wizard has its own with `data-wizard-zip` →
 * `wizardZipInputOf`).
 */
function importFileInputOf(p: SpecPage): HTMLInputElement {
  const el = shadowOf(p).querySelector<HTMLInputElement>('input[data-import-file-input]');
  if (el === null) throw new Error('file import input (`input[data-import-file-input]`) not found');
  return el;
}

/** Ref `ascInputEl` of the viewer (wire check: "Open schematic" → input). */
function ascInputRef(p: SpecPage): HTMLInputElement | null {
  return (p.rootInstance as unknown as { ascInputEl: HTMLInputElement | null }).ascInputEl;
}

/** Library entry for preloading (key `name`, key of the `symbols` store). */
function storedEntry(name: string, source: string, importedAt: number): StoredSymbol {
  return {
    name,
    raw: `// ${name}.asy (Raw)`,
    symbol: minimalSymbol(),
    source,
    importedAt,
  };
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

/**
 * Result of the `showDirectoryPicker` shim; `null` = picker cancelled by
 * the user (shim rejects with `AbortError`, like a real cancellation).
 */
let currentPicker: DirHandleFake | null = null;

describe('<app-root> Task 25: start experience (Splash + Setup Wizard + No-File)', () => {
  const win = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  const prevIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  /**
   * The shim sits on the **prototype** of the MockWindow, not as an
   * own property of `window`: Stencil calls `resetPlatform()` →
   * `MockWindow.close()` → `resetWindow()` in the global `beforeEach`/
   * `afterEach` **and at the beginning of every `newSpecPage`** —
   * `resetWindow` (in `@stencil/core/mock-doc`) removes *every*
   * own property of the MockWindow (except
   * `document`/`performance`/`customElements`). Own properties would
   * therefore always be gone before the component-wide field
   * initializer `canPickDirectory` reads `window.showDirectoryPicker`.
   * `resetWindow` skips prototype properties (`hasOwnProperty` check)
   * and they stay visible via the prototype chain.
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

  it('empty library DB → Splash **and** Wizard visible (step 1); title/claim/hero image, buttons; status `keine Symbol-Bibliothek`; main error panel + watermark off (test (a))', async () => {
    const p = await page();
    await flush();
    const splash = splashOf(p);
    // `showSplash()`: overlay is no longer `hidden` (Task 25: splash
    // shows at app start **always**, even with a preloaded DB).
    expect(splash.open).toBe(true);
    // A11y (docs „Start-Erlebnis (Task 25)"): `role="dialog"` +
    // `aria-modal` + `aria-labelledby` on the app headline (the card
    // lives in the `<ws-dialog>` shadow root; `labelledby` points at
    // the slotted hero heading).
    const card = splash.shadowRoot!.querySelector<HTMLElement>('.card');
    expect(card !== null).toBe(true);
    if (card !== null) {
      expect(card.getAttribute('role')).toBe('dialog');
      expect(card.getAttribute('aria-modal')).toBe('true');
      expect(card.getAttribute('aria-labelledby')).toBe('splash-title');
    }
    // App identity: name „webspice" + claim; hero strip shows the
    // `splash/splash.png` (2:1, `object-fit:cover`).
    expect(splash.querySelector('.splash-title')?.textContent?.trim()).toBe('webspice');
    expect(splash.querySelector('.splash-claim')?.textContent).toMatch(/LTspice-Schematics im Browser/);
    const hero = splash.querySelector<HTMLElement>('.splash-hero');
    expect(hero !== null).toBe(true);
    if (hero !== null) {
      expect(hero.hidden).toBe(false);
      expect(hero.querySelector('.splash-hero-img')?.getAttribute('src')).toBe('splash/splash.png');
    }
    // Primary CTA + setup button (empty DB → visible) + "Later" (footer).
    expect(buttonIn(splash, 'Schematic öffnen').tagName.toLowerCase()).toBe('ws-button');
    expect(setupBtnOf(p).hidden).toBe(false);
    expect(buttonIn(splash, 'Später')).toBeInstanceOf(HTMLButtonElement);
    expect(statusOf(p).hidden).toBe(false);
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(noFileOf(p).hidden).toBe(true);
    // Setup wizard lies above the splash (step 1, „Weiter" primary):
    // imperatively via `hidden` + `renderWizard()` (no `@State`).
    const wizard = wizardOf(p);
    expect(wizard.open).toBe(true);
    expect(wizard.shadowRoot!.querySelector('.card')?.getAttribute('role')).toBe('dialog');
    expect(wizard.shadowRoot!.querySelector('.card')?.getAttribute('aria-labelledby')).toBe('ws-dialog-title');
    expect(wizard.shadowRoot!.querySelector('.dialog-title')?.textContent?.trim()).toBe('Bibliothek einrichten');
    expect(wizardStepOf(p, 1).hidden).toBe(false);
    expect(wizardStepOf(p, 2).hidden).toBe(true);
    expect(wizardStepOf(p, 3).hidden).toBe(true);
    expect(buttonIn(wizardStepOf(p, 1), 'Später')).toBeInstanceOf(HTMLButtonElement);
    expect(buttonIn(wizardStepOf(p, 1), 'Weiter').tagName.toLowerCase()).toBe('ws-button');
  });

  it('"Later" (splash footer) → Splash **and** Wizard `hidden`; no-file watermark visible; no IDB write access (test (b))', async () => {
    const p = await page();
    await flush();
    expect(splashOf(p).open).toBe(true);
    expect(wizardOf(p).open).toBe(true);
    buttonIn(splashOf(p), 'Später').click();
    await flush();
    // "Later" ends the start experience: splash **and** wizard
    // close together (docs „Start-Erlebnis (Task 25)"), and the
    // no-file watermark comes up (no schematic loaded).
    expect(splashOf(p).open).toBe(false);
    expect(wizardOf(p).open).toBe(false);
    expect(noFileOf(p).hidden).toBe(false);
    expect(noFileOf(p).textContent?.trim()).toBe('keine Datei geladen');
    // Status line + toolbar stay unchanged (viewer keeps working
    // in the empty-library state).
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    expect(buttonByLabel(p, 'Bibliothek entfernen').tagName.toLowerCase()).toBe('ws-button');
    expect(buttonByLabel(p, 'Datei importieren…').tagName.toLowerCase()).toBe('ws-button');
    // Skip is session-only: no IDB state (still `meta === null`).
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
  });

  it('"Continue" (step 1) → step 2 (directory/zip buttons, "Start import" disabled); "Back" → step 1 (test (c))', async () => {
    const p = await page();
    await flush();
    expect(wizardStepOf(p, 1).hidden).toBe(false);
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    // Step 2: choose source (shim installed → "Choose directory…"
    // visible); „Import starten" only active with a selected source.
    expect(wizardStepOf(p, 1).hidden).toBe(true);
    const step2 = wizardStepOf(p, 2);
    expect(step2.hidden).toBe(false);
    expect(wizardStepOf(p, 3).hidden).toBe(true);
    expect(buttonIn(step2, 'Verzeichnis wählen…').tagName.toLowerCase()).toBe('ws-button');
    expect(buttonIn(step2, 'Zip-Datei wählen…').tagName.toLowerCase()).toBe('ws-button');
    expect(buttonIn(step2, 'Zurück').tagName.toLowerCase()).toBe('ws-button');
    const start = step2.querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) {
      expect(start.textContent?.trim()).toBe('Import starten');
      expect(start.disabled).toBe(true);
    }
    // "Back" → step 1 (the wizard stays open, source unchosen).
    buttonIn(step2, 'Zurück').click();
    await flush();
    expect(wizardStepOf(p, 1).hidden).toBe(false);
    expect(wizardStepOf(p, 2).hidden).toBe(true);
    expect(wizardOf(p).open).toBe(true);
  });

  it('directory pick → "Start import" → pending (Task 36: throbber inactive, bar only from the callback) ' +
     '→ success `aus mylib` + "Done": only the wizard closes (splash stays); no auto-close; ' +
     'Status `Bibliothek: mylib · 2 Symbole`, IDB besetzt (Test (d))', async () => {
    currentPicker = dirHandle('mylib', [
      fileHandle('diode.asy', 'DIODE'),
      fileHandle('res.asy', 'RES'),
    ]);
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    const step2 = wizardStepOf(p, 2);
    // Before the choice: placeholder in **both** source rows (Test (1)).
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Noch keine Quelle gewählt')
    ).toBe(true);
    buttonIn(step2, 'Verzeichnis wählen…').click();
    await flush();
    // Source chosen → „Import starten" active; source display `Quelle: mylib`.
    const start = step2.querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(false);
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Quelle: mylib')
    ).toBe(true);
    // Throbber before the import (step 2) is inactive.
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    start?.click();
    // Pending state visible **synchronously** (before the import resolves):
    // step 3 + „Import läuft…". Task 36: directory import → throbber
    // **inactive** (only the zip import spins the throbber); progress
    // bar still hidden (no `onProgress` callback yet).
    const step3 = wizardStepOf(p, 3);
    expect(step3.hidden).toBe(false);
    const status = step3.querySelector<HTMLElement>('[data-wizard-status]');
    expect(status !== null).toBe(true);
    if (status !== null) expect(status.textContent).toBe('Import läuft…');
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    expect(wizardProgressBarOf(p).hidden).toBe(true);
    expect(wizardFootOkOf(p).hidden).toBe(true);
    await flush();
    // Step 3: success (Source = directory name, docs
    // „Start-Erlebnis (Task 25)"); no error line, no
    // error footer; throbber inactive (result present);
    // progress bar hidden (result present);
    // main error panel off.
    expect(step3.hidden).toBe(false);
    if (status !== null) expect(status.textContent).toBe('Erfolgreich: 2 Symbole aus mylib');
    expect(wizardFoot3Of(p).hidden).toBe(true);
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    expect(wizardProgressBarOf(p).hidden).toBe(true);
    expect(errorPanelOf(p).hidden).toBe(true);
    // „Fertig" footer visible (primary CTA button)…
    const footOk = wizardFootOkOf(p);
    expect(footOk.hidden).toBe(false);
    const fertig = footOk.querySelector<HTMLButtonElement>('[data-wizard-cta]');
    expect(fertig !== null).toBe(true);
    if (fertig !== null) {
      expect(fertig.classList.contains('wizard-primary')).toBe(true);
      expect(fertig.textContent?.trim()).toBe('Fertig');
    }
    // **No auto-close** (Task 26; Task-25 `setTimeout` 1.2 s removed):
    // after > 1.2 s, splash **and** wizard (step 3) are still visible.
    await flush(1500);
    expect(splashOf(p).open).toBe(true);
    expect(wizardOf(p).open).toBe(true);
    expect(step3.hidden).toBe(false);
    // „Fertig" closes **only** the wizard (splash stays visible);
    // watermark stays away (splash still open); „Bibliothek einrichten"
    // is hidden (`syncSetupButton`, `libraryMeta !== null`).
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(splashOf(p).open).toBe(true);
    expect(setupBtnOf(p).hidden).toBe(true);
    expect(noFileOf(p).hidden).toBe(true);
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
        models: 0,
        schemaVersion: 1,
      })
    );
  });

  it('directory pick with model file (Task 32) → success `Erfolgreich: 1 Symbole · 1 Modelle aus mylib`; ' +
     'status after "Done" `Bibliothek: mylib · 1 Symbole · 1 Modelle`', async () => {
    currentPicker = dirHandle('mylib', [
      fileHandle('diode.asy', 'DIODE'),
      dirHandle('lib', [
        dirHandle('cmp', [fileHandle('STANDARD.DIO', '.model 1N4148 D (N=1)')]),
      ]),
    ]);
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    const step2 = wizardStepOf(p, 2);
    buttonIn(step2, 'Verzeichnis wählen…').click();
    await flush();
    const start = step2.querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(false);
    start?.click();
    await flush();
    // Step 3: success with model counter (Task 32).
    const step3 = wizardStepOf(p, 3);
    expect(step3.hidden).toBe(false);
    const status = step3.querySelector<HTMLElement>('[data-wizard-status]');
    expect(status !== null).toBe(true);
    if (status !== null) {
      expect(status.textContent).toBe('Erfolgreich: 1 Symbole · 1 Modelle aus mylib');
    }
    // „Fertig" closes the wizard; the status line carries the model counter.
    const footOk = wizardFootOkOf(p);
    expect(footOk.hidden).toBe(false);
    const fertig = footOk.querySelector<HTMLButtonElement>('[data-wizard-cta]');
    expect(fertig !== null).toBe(true);
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(statusOf(p).textContent).toBe('Bibliothek: mylib · 1 Symbole · 1 Modelle');
    // IDB: symbol + model (key lowercased incl. extension, Raw verbatim).
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
    const model = load.models.find((m) => m.name === 'standard.dio');
    expect(model?.raw).toBe('.model 1N4148 D (N=1)');
    expect(model?.source).toBe('mylib');
    expect(load.meta).toEqual(expect.objectContaining({ parsed: 1, models: 1 }));
  });

  it('wizard zip (broken) → step-3 error line + main error panel; wizard stays open (step 3); "Back" → step 2 (test (e))', async () => {
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    const step2 = wizardStepOf(p, 2);
    // "Choose zip file…" clicks the **wizard's own** zip input
    // (`data-wizard-zip`; separate from the settings input).
    const input = wizardZipInputOf(p);
    const spy = jest.spyOn(input, 'click').mockImplementation((): void => {});
    buttonIn(step2, 'Zip-Datei wählen…').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    // Simulate the user's choice: set `files` + `change` event →
    // import starts **immediately** (no „Import starten" action).
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('defekt.zip', 'keine zip-bytes')],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // Step 3: red error line + "Back"/"Later" (error footer);
    // status line empty; main error panel **also** visible;
    // splash + wizard stay open.
    const step3 = wizardStepOf(p, 3);
    expect(step3.hidden).toBe(false);
    const status = step3.querySelector<HTMLElement>('[data-wizard-status]');
    expect(status !== null).toBe(true);
    if (status !== null) expect(status.textContent).toBe('');
    const wizErr = step3.querySelector<HTMLElement>('[data-wizard-error]');
    expect(wizErr !== null).toBe(true);
    if (wizErr !== null) {
      expect(wizErr.hidden).toBe(false);
      expect(wizErr.textContent).toMatch(/defekte Zip-Datei/);
    }
    const foot3 = step3.querySelector<HTMLElement>('[data-wizard-foot3]');
    expect(foot3 !== null).toBe(true);
    if (foot3 !== null) {
      expect(foot3.hidden).toBe(false);
      expect(buttonIn(foot3, 'Zurück').tagName.toLowerCase()).toBe('ws-button');
      expect(buttonIn(foot3, 'Später')).toBeInstanceOf(HTMLButtonElement);
    }
    // Task 26: throbber inactive (result present); the „Fertig" footer
    // is **not** visible on error (there [Back | Later] remains).
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    expect(wizardFootOkOf(p).hidden).toBe(true);
    expect(errorPanelOf(p).hidden).toBe(false);
    expect(errorPanelOf(p).textContent).toMatch(/defekte Zip-Datei/);
    expect(splashOf(p).open).toBe(true);
    expect(wizardOf(p).open).toBe(true);
    // The library stays in its initial state (no partial state).
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
    // "Back" (step 3) → step 2; source unchosen →
    // „Import starten" disabled again.
    buttonIn(wizardStepOf(p, 3), 'Zurück').click();
    await flush();
    expect(wizardStepOf(p, 2).hidden).toBe(false);
    expect(wizardStepOf(p, 3).hidden).toBe(true);
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(true);
  });

  it('wizard zip (success) → pending (throbber) → success `aus mylib.zip` + "Done": ' +
     'only the wizard closes (splash stays); no auto-close; status `Bibliothek: mylib.zip · 2 Symbole`, IDB populated (source = zip file name) (test (e))', async () => {
    const zipBytes = buildZip([
      { name: 'lib/c.asy', data: ASCII('CAP'), method: 0 },
      { name: 'lib/d.asy', data: ASCII('DIODE'), method: 0 },
    ]);
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    const step2 = wizardStepOf(p, 2);
    const input = wizardZipInputOf(p);
    const spy = jest.spyOn(input, 'click').mockImplementation((): void => {});
    buttonIn(step2, 'Zip-Datei wählen…').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    // Simulate the user's choice: set `files` + `change` event
    // (import starts immediately, like the broken zip above).
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('mylib.zip', zipBytes)],
    });
    input.dispatchEvent(new Event('change'));
    // Task 26: pending state visible **synchronously** (import running):
    // step 3 + „Import läuft…" + throbber active + `Quelle: mylib.zip`
    // as the first line (covers the zip fast path).
    const step3 = wizardStepOf(p, 3);
    expect(step3.hidden).toBe(false);
    const status = step3.querySelector<HTMLElement>('[data-wizard-status]');
    expect(status !== null).toBe(true);
    if (status !== null) expect(status.textContent).toBe('Import läuft…');
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(true);
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Quelle: mylib.zip')
    ).toBe(true);
    expect(wizardFootOkOf(p).hidden).toBe(true);
    await flush();
    // Step 3: success (Source = zip file name); no error line,
    // no error footer; throbber inactive; main error panel off.
    expect(step3.hidden).toBe(false);
    if (status !== null) expect(status.textContent).toBe('Erfolgreich: 2 Symbole aus mylib.zip');
    const wizErr = step3.querySelector<HTMLElement>('[data-wizard-error]');
    expect(wizErr !== null).toBe(true);
    if (wizErr !== null) expect(wizErr.hidden).toBe(true);
    expect(wizardFoot3Of(p).hidden).toBe(true);
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    expect(errorPanelOf(p).hidden).toBe(true);
    // „Fertig" footer visible (primary CTA button)…
    const footOk = wizardFootOkOf(p);
    expect(footOk.hidden).toBe(false);
    const fertig = footOk.querySelector<HTMLButtonElement>('[data-wizard-cta]');
    expect(fertig !== null).toBe(true);
    if (fertig !== null) {
      expect(fertig.classList.contains('wizard-primary')).toBe(true);
      expect(fertig.textContent?.trim()).toBe('Fertig');
    }
    // **No auto-close** (Task 26): after > 1.2 s, splash **and**
    // wizard (step 3) are still visible.
    await flush(1500);
    expect(splashOf(p).open).toBe(true);
    expect(wizardOf(p).open).toBe(true);
    // „Fertig" closes **only** the wizard (splash stays visible).
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(splashOf(p).open).toBe(true);
    expect(setupBtnOf(p).hidden).toBe(true);
    expect(noFileOf(p).hidden).toBe(true);
    expect(statusOf(p).textContent).toBe('Bibliothek: mylib.zip · 2 Symbole');
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name).sort()).toEqual(['c', 'd']);
    expect(load.symbols.every((s) => s.source === 'mylib.zip')).toBe(true);
    expect(load.meta).toEqual(
      expect.objectContaining({
        source: 'mylib.zip',
        total: 2,
        parsed: 2,
        skipped: 0,
      })
    );
  });

  it('pre-populated library DB (`meta` + symbols) → Splash **visible** (new trigger, Task 25); ' +
     'Wizard hidden, "Set up library" hidden (test (f))', async () => {
    await mergeLibrary(
      [ storedEntry('diode', 'korpus', 1), storedEntry('cap', 'korpus', 1) ],
      [],
      metaFor('korpus', 1, 2, 2, 0),
    );
    const p = await page();
    await flush();
    // Task 25: The splash always shows on start — even with a library.
    expect(splashOf(p).open).toBe(true);
    // With library: no wizard, no setup button on the splash.
    expect(wizardOf(p).open).toBe(false);
    expect(setupBtnOf(p).hidden).toBe(true);
    // Status shows the library; no errors; watermark off (no ast, but
    // start experience still open → showNoFile-Guard).
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 2 Symbole');
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(noFileOf(p).hidden).toBe(true);
    const load = await loadLibrary();
    expect(load.meta).not.toBeNull();
    expect(load.symbols.map((s) => s.name)).toEqual(['diode', 'cap']);
  });

  it('`showDirectoryPicker` cancel (step 2) → stays in step 2, "Start import" disabled, no error (test (g))', async () => {
    // `currentPicker === null` → shim refuses with `AbortError`.
    const p = await page();
    await flush();
    // Open wizard → step 1 → step 2.
    buttonIn(splashOf(p), 'Bibliothek einrichten').click();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    // Cancel directory picker: silent cancel refusal.
    buttonIn(wizardStepOf(p, 2), 'Verzeichnis wählen…').click();
    await flush();
    // Cancel is not an error: wizard stays in step 2, "Start import"
    // remains disabled (no directory chosen), no error panel.
    expect(wizardStepOf(p, 2).hidden).toBe(false);
    expect(wizardStepOf(p, 3).hidden).toBe(true);
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start).not.toBeNull();
    expect(start!.disabled).toBe(true);
    expect(errorPanelOf(p).hidden).toBe(true);
    // Both overlays stay open; library unchanged.
    expect(splashOf(p).open).toBe(true);
    expect(wizardOf(p).open).toBe(true);
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
  });

  it('"Open schematic" (splash) clicks the hidden `.asc` input (File→"Open…" path) (test (h))', async () => {
    const p = await page();
    await flush();
    expect(splashOf(p).open).toBe(true);
    const input = ascInputOf(p);
    expect(ascInputRef(p)).toBe(input);
    // The splash button may drive the normal File→„Open…" path:
    // it clicks exactly that hidden `.asc` input.
    const spy = jest.spyOn(input, 'click').mockImplementation((): void => {});
    buttonIn(splashOf(p), 'Schematic öffnen').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    // The click opens no picker-shim effect (mocked); splash stays open.
    expect(splashOf(p).open).toBe(true);
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    expect(errorPanelOf(p).hidden).toBe(true);
  });

  it('no auto-reopen: "Later" + "Remove library" (settings) → IDB empty, splash stays hidden; ' +
     'setup button visible again; watermark stays on (test (i))', async () => {
    // Preloaded library → splash visible on start, wizard absent, setup hidden.
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 1)],
      [],
      metaFor('korpus', 1, 1, 1, 0),
    );
    const p = await page();
    await flush();
    expect(splashOf(p).open).toBe(true);
    expect(wizardOf(p).open).toBe(false);
    expect(setupBtnOf(p).hidden).toBe(true);
    // "Later" closes the start experience; ast === null → watermark visible.
    buttonIn(splashOf(p), 'Später').click();
    await flush();
    expect(splashOf(p).open).toBe(false);
    expect(noFileOf(p).hidden).toBe(false);
    // Open settings and remove library.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    buttonIn(settingsOf(p), 'Bibliothek entfernen').click();
    await flush();
    // IDB is empty, status `Bibliothek entfernt`, setup button visible again.
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
    expect(statusOf(p).textContent).toBe('Bibliothek entfernt');
    expect(setupBtnOf(p).hidden).toBe(false);
    // No auto-reopen: although the DB is now empty, the splash stays off,
    // the wizard is absent, the watermark stays on, no errors.
    expect(splashOf(p).open).toBe(false);
    expect(wizardOf(p).open).toBe(false);
    expect(noFileOf(p).hidden).toBe(false);
    expect(errorPanelOf(p).hidden).toBe(true);
  });

  it('source display (Task 26 (1)): step 2 + 3 = placeholder; after choice "Quelle: mylib"; ' +
     'Close/Reopen resets the choice', async () => {
    currentPicker = dirHandle('mylib', [fileHandle('diode.asy', 'DIODE')]);
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    // Before the choice: **both** source rows (steps 2 and 3) with
    // placeholder „Noch keine Quelle gewählt".
    const before = wizardSourceLinesOf(p);
    expect(before.length).toBe(2);
    expect(before.every((el) => el.textContent === 'Noch keine Quelle gewählt')).toBe(true);
    // After directory choice: both rows `Quelle: mylib`.
    buttonIn(wizardStepOf(p, 2), 'Verzeichnis wählen…').click();
    await flush();
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Quelle: mylib')
    ).toBe(true);
    // Close wizard ("Later" via step 1) → `wizardSourceLabel`
    // is reset (closeWizard).
    buttonIn(wizardStepOf(p, 2), 'Zurück').click();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Später').click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    // Reopen (splash „Bibliothek einrichten") → step 2 shows only
    // the placeholder again (openWizard resets the label).
    setupBtnOf(p).click();
    await flush();
    expect(wizardStepOf(p, 1).hidden).toBe(false);
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Noch keine Quelle gewählt')
    ).toBe(true);
    // „Import starten" is disabled again after the reopen
    // (no source chosen).
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(true);
  });

  it('throbber (Task 26 (2), Task 36): `.is-active` exactly at step 3 + running ' +
     '**zip** import (directory import shows the bar, not the throbber); ' +
     'inactive in steps 1/2 and after success', async () => {
    const zipBytes = buildZip([
      { name: 'lib/c.asy', data: ASCII('CAP'), method: 0 },
      { name: 'lib/d.asy', data: ASCII('DIODE'), method: 0 },
    ]);
    currentPicker = dirHandle('mylib', [
      fileHandle('diode.asy', 'DIODE'),
      fileHandle('res.asy', 'RES'),
    ]);
    const p = await page();
    await flush();
    const throbber = wizardThrobberOf(p);
    // Structure (Task 26): three dots, `aria-hidden`.
    expect(throbber.getAttribute('aria-hidden')).toBe('true');
    expect(throbber.querySelectorAll('span').length).toBe(3);
    // Step 1 + step 2 (before import) → inactive.
    expect(throbber.classList.contains('is-active')).toBe(false);
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    expect(throbber.classList.contains('is-active')).toBe(false);
    // Directory source (Task 36): after the choice the throbber stays
    // inactive (the directory import shows the progress bar).
    buttonIn(wizardStepOf(p, 2), 'Verzeichnis wählen…').click();
    await flush();
    expect(throbber.classList.contains('is-active')).toBe(false);
    // Zip import (fast path): clears the directory source
    // (`wizardSource === null`); step 3 + running → **active**.
    const input = wizardZipInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('mylib.zip', zipBytes)],
    });
    input.dispatchEvent(new Event('change'));
    expect(wizardStepOf(p, 3).hidden).toBe(false);
    expect(throbber.classList.contains('is-active')).toBe(true);
    await flush();
    // Success (result present) → inactive.
    expect(throbber.classList.contains('is-active')).toBe(false);
    expect(
      wizardStepOf(p, 3).querySelector<HTMLElement>('[data-wizard-status]')?.textContent
    ).toBe('Erfolgreich: 2 Symbole aus mylib.zip');
  });

  it('"Done" footer (Task 26 (3)): invisible on error (there [Back | Later]); ' +
     'visible again after another (valid) zip choice', async () => {
    const zipOk = buildZip([
      { name: 'lib/c.asy', data: ASCII('CAP'), method: 0 },
      { name: 'lib/d.asy', data: ASCII('DIODE'), method: 0 },
    ]);
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    const input = wizardZipInputOf(p);
    // Broken zip → error: foot3 visible, „Fertig" footer **not**.
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('defekt.zip', 'keine zip-bytes')],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(wizardStepOf(p, 3).hidden).toBe(false);
    expect(wizardFootOkOf(p).hidden).toBe(true);
    expect(wizardFoot3Of(p).hidden).toBe(false);
    // "Back" → step 2; another (valid) zip choice → success →
    // „Fertig" footer visible, error footer invisible.
    buttonIn(wizardStepOf(p, 3), 'Zurück').click();
    await flush();
    expect(wizardStepOf(p, 2).hidden).toBe(false);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('mylib.zip', zipOk)],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(wizardStepOf(p, 3).hidden).toBe(false);
    expect(wizardFootOkOf(p).hidden).toBe(false);
    const fertig = wizardFootOkOf(p).querySelector<HTMLButtonElement>('[data-wizard-cta]');
    expect(fertig !== null).toBe(true);
    if (fertig !== null) expect(fertig.textContent?.trim()).toBe('Fertig');
    expect(wizardFoot3Of(p).hidden).toBe(true);
    // „Fertig" closes the wizard (splash stays open).
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(splashOf(p).open).toBe(true);
  });

  it('no auto-close (Task 26 (4)): wizard success stays visible > 1.2 s; ' +
     '"Done" closes only on click', async () => {
    const zipBytes = buildZip([
      { name: 'lib/c.asy', data: ASCII('CAP'), method: 0 },
      { name: 'lib/d.asy', data: ASCII('DIODE'), method: 0 },
    ]);
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    const input = wizardZipInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('mylib.zip', zipBytes)],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // Success: wizard (step 3) **and** splash open …
    expect(wizardStepOf(p, 3).hidden).toBe(false);
    expect(wizardOf(p).open).toBe(true);
    expect(splashOf(p).open).toBe(true);
    await flush(1500); // > Task-25 auto-close (1.2 s)
    // … also after > 1.2 s — the auto-close is removed.
    expect(wizardOf(p).open).toBe(true);
    expect(splashOf(p).open).toBe(true);
    expect(wizardFootOkOf(p).hidden).toBe(false);
    // „Fertig" explicitly closes only the wizard.
    buttonIn(wizardFootOkOf(p), 'Fertig').click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(splashOf(p).open).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * Task 22: menu bar + settings window
 * ------------------------------------------------------------------ */

/** Toolbar host inside the viewer shadow root (Task 44). */
function toolbarOf(p: SpecPage): HTMLElement {
  const host = shadowOf(p).querySelector<HTMLElement>('ws-toolbar');
  if (host === null) throw new Error('`ws-toolbar` host not found');
  return host;
}

/** Toolbar shadow root (menus live there since Task 44). */
function toolbarRoot(p: SpecPage): ShadowRoot {
  const root = toolbarOf(p).shadowRoot;
  if (root === null) throw new Error('`ws-toolbar` shadow root not found');
  return root;
}

/** Menu bar (Task 22, `.menubar` — inside the toolbar since Task 44). */
function menubarOf(p: SpecPage): HTMLElement {
  const bar = toolbarRoot(p).querySelector<HTMLElement>('.menubar');
  if (bar === null) throw new Error('menubar (`.menubar`) not found');
  return bar;
}

/** Menu panel by name (`data-menu-panel` = file/edit/view/help). */
function menuPanelOf(p: SpecPage, name: string): HTMLElement {
  const panel = toolbarRoot(p).querySelector<HTMLElement>(
    `.menubar [data-menu-panel="${name}"]`
  );
  if (panel === null) throw new Error(`menu panel "${name}" not found`);
  return panel;
}

/** Menu title button (sibling of the panel in the `.menu` wrap). */
function menuTitleOf(p: SpecPage, name: string): HTMLButtonElement {
  const menu = menuPanelOf(p, name).parentElement;
  const title =
    menu !== null ? menu.querySelector<HTMLButtonElement>('.menu-title') : null;
  if (title === null) throw new Error(`menu button "${name}" not found`);
  return title;
}

/** Settings dialog (Task 22, `data-settings`). */
function settingsOf(p: SpecPage): OverlayEl {
  const overlay = shadowOf(p).querySelector<OverlayEl>('[data-settings]');
  if (overlay === null) throw new Error('settings window not found');
  return overlay;
}

/** Status line of the „Bibliothek" section (`data-settings-status`). */
function settingsStatusOf(p: SpecPage): HTMLElement {
  const status = shadowOf(p).querySelector<HTMLElement>('[data-settings-status]');
  if (status === null) throw new Error('settings status line not found');
  return status;
}

/** Info dialog (Help → „Info", `data-info`). */
function infoOf(p: SpecPage): OverlayEl {
  const overlay = shadowOf(p).querySelector<OverlayEl>('[data-info]');
  if (overlay === null) throw new Error('info window not found');
  return overlay;
}

/** Button exactly by label within a scope (two "Close" buttons
 *  exist in the shadow root — scoping avoids the ambiguity).
 *  Matches raw `<button>` and `<ws-button>` hosts. */
function buttonIn(scope: HTMLElement, label: string): HTMLElement {
  const found = Array.from(
    scope.querySelectorAll<HTMLElement>('button, ws-button')
  ).find((b) => b.textContent?.trim() === label);
  if (found === undefined) {
    throw new Error(`Button "${label}" not found`);
  }
  return found;
}

/** Hidden `.asc` file input (File → „Open…"). */
function ascInputOf(p: SpecPage): HTMLInputElement {
  const input = shadowOf(p).querySelector<HTMLInputElement>(
    'input[type="file"][accept=".asc"]'
  );
  if (input === null) throw new Error('`.asc` file input not found');
  return input;
}

/** Hidden `.asy` file input (File → „Open Symbol…"). */
function asyInputOf(p: SpecPage): HTMLInputElement {
  const input = shadowOf(p).querySelector<HTMLInputElement>(
    'input[type="file"][accept=".asy"]'
  );
  if (input === null) throw new Error('`.asy` file input not found');
  return input;
}

/** Escape `keydown` directly on `document` (mock realm: `Event` + `key` field;
 *  `KeyboardEvent` does not exist in the mock DOM world). */
function pressEscape(): void {
  const ev = new Event('keydown');
  (ev as Event & { key?: string }).key = 'Escape';
  document.dispatchEvent(ev);
}

/** `ascInputEl`/`asyInputEl` refs of the viewer (wire check: menu → input). */
function viewer22(p: SpecPage): {
  ascInputEl: HTMLInputElement | null;
  asyInputEl: HTMLInputElement | null;
} {
  return p.rootInstance as unknown as {
    ascInputEl: HTMLInputElement | null;
    asyInputEl: HTMLInputElement | null;
  };
}

describe('<app-root> Task 22: menubar + settings window', () => {
  const win = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  const prevIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  /**
   * As in Task 23: the shim sits on the **prototype** of the MockWindow
   * (an own property would be removed on every `newSpecPage`-`resetWindow()`
   * before the field initializer `canPickDirectory` reads it);
   * Task-23's `afterAll` had removed the shim again in the meantime.
   */
  const winProto = Object.getPrototypeOf(win) as object as Record<string, unknown>;
  const prevProtoPick = winProto.showDirectoryPicker;
  const spies: Array<jest.SpyInstance> = [];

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

  afterEach((): void => {
    for (const spy of spies) spy.mockRestore();
    spies.length = 0;
  });

  it('old toolbar buttons and hint line are removed; menubar, status bar at the bottom', async () => {
    const p = await page();
    await flush();
    // The viewport lives in `<ws-canvas>` (Task 45); the markup buttons
    // `+`/`-`/`Fit` are gone: old toolbar groups no longer exist in the
    // shadow tree.
    expect(shadowOf(p).querySelector('.library')).toBeNull();
    expect(shadowOf(p).querySelector('.zoom')).toBeNull();
    const bar = menubarOf(p);
    const titles = Array.from(bar.querySelectorAll('.menu-title')).map(
      (b) => b.textContent?.trim()
    );
    // Task 33: „Simulation" between „Anzeige" and „Hilfe".
    expect(titles).toEqual(['Datei', 'Bearbeiten', 'Anzeige', 'Simulation', 'Hilfe']);
    // Task-22 follow-up (user request 2026-11-28): the visible
    // dropzone hint row is removed (the canvas stays a drop target);
    // the status bar sits in the DOM directly **after** `.canvas` (at the bottom).
    expect(shadowOf(p).querySelector('.hint-row')).toBeNull();
    expect(shadowOf(p).querySelector('.hint')).toBeNull();
    const canvas = shadowOf(p).querySelector<HTMLElement>('.canvas')!;
    expect(canvas.nextElementSibling?.className).toBe('status');
    // Task 45: the drawing area lives in `<ws-canvas>` inside `.canvas`
    // (the viewer no longer owns the SVG host).
    expect(canvas.querySelector('ws-canvas')).not.toBeNull();
    expect(canvas.querySelector('svg')).toBeNull();
  });

  it('File title click → File panel opens (entries + separator); other panels stay hidden', async () => {
    const p = await page();
    await flush();
    const filePanel = menuPanelOf(p, 'file');
    expect(filePanel.hidden).toBe(true);
    menuTitleOf(p, 'file').click();
    await flush();
    expect(filePanel.hidden).toBe(false);
    const labels = Array.from(filePanel.querySelectorAll('button.menu-item')).map(
      (b) => b.textContent?.trim()
    );
    expect(labels).toEqual(['Öffnen…', 'Symbol öffnen…', 'Bibliothek…', 'Einstellungen…']);
    expect(filePanel.querySelector('.menu-separator')).not.toBeNull();
    expect(menuPanelOf(p, 'edit').hidden).toBe(true);
    expect(menuPanelOf(p, 'view').hidden).toBe(true);
    expect(menuPanelOf(p, 'help').hidden).toBe(true);
  });

  it('Edit panel is an empty placeholder panel (no entries)', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'edit').click();
    await flush();
    const editPanel = menuPanelOf(p, 'edit');
    expect(editPanel.hidden).toBe(false);
    expect(editPanel.children.length).toBe(0);
    // Toggle: second click closes.
    menuTitleOf(p, 'edit').click();
    await flush();
    expect(editPanel.hidden).toBe(true);
  });

  it('View panel shows the four zoom/fit entries', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'view').click();
    await flush();
    const viewPanel = menuPanelOf(p, 'view');
    expect(viewPanel.hidden).toBe(false);
    const labels = Array.from(viewPanel.querySelectorAll('button.menu-item')).map(
      (b) => b.textContent?.trim()
    );
    expect(labels).toEqual(['Hinein zoomen', 'Heraus zoomen', '1:1', 'An Fenster anpassen']);
  });

  it('View menu actions reach the canvas (`<ws-canvas>` public methods, Task 45)', async () => {
    const p = await page();
    await flush();
    // Minimal AST directly into the canvas (no file picker): the render
    // produces the viewport `<g>` that receives the transform.
    const canvasHost = shadowOf(p).querySelector('ws-canvas') as HTMLElement & {
      ast: Schematic | null;
    };
    canvasHost.ast = {
      version: null,
      sheet: null,
      wires: [
        { x1: 0, y1: 0, x2: 100, y2: 0 },
        { x1: 0, y1: 0, x2: 0, y2: 100 },
      ],
      flags: [],
      bustaps: [],
      symbols: [],
      texts: [],
      graphics: [],
    };
    const vp = canvasShadowOf(p).querySelector('g.viewport')!;
    // viewBox follows the content (content box ±10).
    expect(svgOf(p).getAttribute('viewBox')).toBe('-10 -10 120 120');
    // „Hinein zoomen" → canvas.zoomIn(): center (50,50), factor 1.25.
    menuTitleOf(p, 'view').click();
    await flush();
    buttonIn(menuPanelOf(p, 'view'), 'Hinein zoomen').click();
    await flush();
    expect(vp.getAttribute('transform')).toBe('translate(-12.5 -12.5) scale(1.25)');
    // „1:1" → canvas.resetView(): factor 1, content centered.
    menuTitleOf(p, 'view').click();
    await flush();
    buttonIn(menuPanelOf(p, 'view'), '1:1').click();
    await flush();
    expect(vp.getAttribute('transform')).toBe('translate(0 0) scale(1)');
  });

  it('Help panel shows the "Info" entry', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'help').click();
    await flush();
    const helpPanel = menuPanelOf(p, 'help');
    expect(helpPanel.hidden).toBe(false);
    const labels = Array.from(helpPanel.querySelectorAll('button.menu-item')).map(
      (b) => b.textContent?.trim()
    );
    expect(labels).toEqual(['Info']);
  });

  it('click outside the menubar (.canvas) closes the open menu', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(false);
    const canvas = shadowOf(p).querySelector<HTMLElement>('.canvas');
    if (canvas === null) throw new Error('.canvas not found');
    canvas.click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
    // Canvas stays interactive (not modal).
  });

  it('"Open…" clicks the hidden `.asc` input and closes the menu', async () => {
    const p = await page();
    await flush();
    // Wire: ref set on the `.asc` input.
    expect(viewer22(p).ascInputEl).toBe(ascInputOf(p));
    const spy = jest.spyOn(ascInputOf(p), 'click').mockImplementation((): void => {});
    spies.push(spy);
    menuTitleOf(p, 'file').click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(false);
    buttonIn(menuPanelOf(p, 'file'), 'Öffnen…').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
  });

  it('"Open Symbol…" clicks the hidden `.asy` input and closes the menu', async () => {
    const p = await page();
    await flush();
    expect(viewer22(p).asyInputEl).toBe(asyInputOf(p));
    const spy = jest.spyOn(asyInputOf(p), 'click').mockImplementation((): void => {});
    spies.push(spy);
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Symbol öffnen…').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
  });

  it('"Settings…" opens the settings window (empty DB → „keine Symbol-Bibliothek"); menu closes', async () => {
    const p = await page();
    await flush();
    expect(settingsOf(p).open).toBe(false);
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
    // Empty library: fixed status text (no date).
    expect(settingsStatusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    // Task 29: exactly the three actions in this order
    // (shim installed → also „Verzeichnis…").
    const actionBtns = Array.from(
      settingsOf(p).querySelectorAll<HTMLElement>(
        '.settings-actions > button, .settings-actions > ws-button'
      ),
    );
    expect(actionBtns.map((b) => b.textContent?.trim())).toEqual([
      'Datei importieren…',
      'Verzeichnis…',
      'Export…',
    ]);
    // „Bibliothek entfernen" is set apart in its own row.
    const removeRow = settingsOf(p).querySelector<HTMLElement>('.settings-actions-remove');
    if (removeRow === null) throw new Error('`.settings-actions-remove` not found');
    const removeBtns = Array.from(
      removeRow.querySelectorAll<HTMLElement>('button, ws-button'),
    );
    expect(removeBtns.map((b) => b.textContent?.trim())).toEqual(['Bibliothek entfernen']);
    // „Bibliothek ansehen…", „Zip…", „Archiv importieren…",
    // „Bibliothek exportieren…" no longer exist (Task 29).
    const labels = Array.from(
      settingsOf(p).querySelectorAll<HTMLElement>('button, ws-button'),
    ).map((b) => b.textContent?.trim());
    expect(labels).not.toContain('Bibliothek ansehen…');
    expect(labels).not.toContain('Zip…');
    expect(labels).not.toContain('Archiv importieren…');
    expect(labels).not.toContain('Bibliothek exportieren…');
  });

  it('Escape closes the settings window (before info and menu); menu stays open', async () => {
    const p = await page();
    await flush();
    // Open settings.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    // Additionally leave a menu open (View).
    menuTitleOf(p, 'view').click();
    await flush();
    expect(menuPanelOf(p, 'view').hidden).toBe(false);
    // Escape closes settings first (priority); menu stays open.
    pressEscape();
    await flush();
    expect(settingsOf(p).open).toBe(false);
    expect(menuPanelOf(p, 'view').hidden).toBe(false);
    // Second Escape closes the menu.
    pressEscape();
    await flush();
    expect(menuPanelOf(p, 'view').hidden).toBe(true);
  });

  it('"Close" (settings footer) closes the settings window', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    buttonIn(settingsOf(p), 'Schließen').click();
    await flush();
    expect(settingsOf(p).open).toBe(false);
  });

  it('backdrop click (settings overlay) does not close the window, but closes open menus', async () => {
    const p = await page();
    await flush();
    // Open settings.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    // Additionally leave a menu open (View).
    menuTitleOf(p, 'view').click();
    await flush();
    expect(menuPanelOf(p, 'view').hidden).toBe(false);
    // Backdrop click (the overlay itself, not the card).
    settingsOf(p).click();
    await flush();
    // Settings stays open (not modal via backdrop); menu closes.
    expect(settingsOf(p).open).toBe(true);
    expect(menuPanelOf(p, 'view').hidden).toBe(true);
  });

  it('"Directory…" opens the wizard at step 2 with source (Task 36); "Done" closes only the wizard, settings stays open (status with date)', async () => {
    currentPicker = dirHandle('mylib', [fileHandle('diode.asy', 'DIODE')]);
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    buttonIn(settingsOf(p), 'Verzeichnis…').click();
    await flush();
    // Task 36: no more direct import — the wizard opens on
    // step 2 with the chosen source **above** the settings window.
    expect(settingsOf(p).open).toBe(true);
    expect(wizardOf(p).open).toBe(true);
    expect(wizardStepOf(p, 1).hidden).toBe(true);
    expect(wizardStepOf(p, 2).hidden).toBe(false);
    expect(wizardStepOf(p, 3).hidden).toBe(true);
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Quelle: mylib')
    ).toBe(true);
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(false);
    // Import runs in the wizard (step 3); success…
    start?.click();
    await flush();
    const step3 = wizardStepOf(p, 3);
    expect(step3.hidden).toBe(false);
    const status = step3.querySelector<HTMLElement>('[data-wizard-status]');
    expect(status !== null).toBe(true);
    if (status !== null) expect(status.textContent).toBe('Erfolgreich: 1 Symbole aus mylib');
    // „Fertig" closes **only** the wizard; settings stays open
    // (docs „Start-Erlebnis (Task 25)" → close/reopen).
    const fertig = wizardFootOkOf(p).querySelector<HTMLButtonElement>('[data-wizard-cta]');
    expect(fertig !== null).toBe(true);
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(settingsOf(p).open).toBe(true);
    // Status with date (LOCALE `de-DE`); main status without date (fixed format).
    expect(settingsStatusOf(p).textContent).toMatch(
      /^Bibliothek: mylib · 1 Symbole · importiert: .+$/
    );
    expect(statusOf(p).textContent).toBe('Bibliothek: mylib · 1 Symbole');
    const load = await loadLibrary();
    expect(load.meta).toEqual(
      expect.objectContaining({
        source: 'mylib',
        total: 1,
        parsed: 1,
        skipped: 0,
        models: 0,
        schemaVersion: 1,
      })
    );
    expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
  });

  it('"Import file…" clicks the hidden file import input (settings stays open)', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    const input = importFileInputOf(p);
    expect(input.getAttribute('accept')).toBe('.zip,.json');
    const spy = jest.spyOn(input, 'click').mockImplementation((): void => {});
    spies.push(spy);
    buttonIn(settingsOf(p), 'Datei importieren…').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    // Settings stays open (user picks a file; overlay stays).
    expect(settingsOf(p).open).toBe(true);
  });

  it('"Import file…" with `.zip` → zip import (settings closes; status `Bibliothek: mylib.zip · 1 Symbole`; IDB populated)', async () => {
    const zipBytes = buildZip([{ name: 'diode.asy', data: ASCII('DIODE'), method: 0 }]);
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    const input = importFileInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('mylib.zip', zipBytes)],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // Success: settings closes (non-wizard import path).
    expect(settingsOf(p).open).toBe(false);
    expect(statusOf(p).textContent).toBe('Bibliothek: mylib.zip · 1 Symbole');
    // IDB populated like the zip import.
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
    expect(load.meta).toEqual(
      expect.objectContaining({ source: 'mylib.zip', total: 1, parsed: 1, skipped: 0 }),
    );
  });

  it('"Import file…" with a foreign extension (`.txt`) → ignored (no import, no error; settings stays open)', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    const input = importFileInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('lese-mich.txt', 'kein Symbol')],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // No import, no error: settings stays open, status unchanged.
    expect(settingsOf(p).open).toBe(true);
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
  });

  it('"Remove library" empties the IDB; settings status `keine Symbol-Bibliothek`; main status `Bibliothek entfernt`', async () => {
    // Preloaded library.
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 1)],
      [],
      metaFor('korpus', 1, 1, 1, 0),
    );
    const p = await page();
    await flush();
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 1 Symbole');
    // Open settings.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    // Initial status (with date).
    expect(settingsStatusOf(p).textContent).toMatch(
      /^Bibliothek: korpus · 1 Symbole · importiert: .+$/
    );
    // Remove.
    buttonIn(settingsOf(p), 'Bibliothek entfernen').click();
    await flush();
    // IDB is empty.
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
    // Settings status: empty library.
    expect(settingsStatusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    // Main status: `Bibliothek entfernt` (fixed text, no date).
    expect(statusOf(p).textContent).toBe('Bibliothek entfernt');
    // Settings stays open.
    expect(settingsOf(p).open).toBe(true);
  });

  it('Help → "Info" opens the info window (project text) and closes the help menu', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'help').click();
    await flush();
    expect(menuPanelOf(p, 'help').hidden).toBe(false);
    expect(infoOf(p).open).toBe(false);
    buttonIn(menuPanelOf(p, 'help'), 'Info').click();
    await flush();
    expect(infoOf(p).open).toBe(true);
    expect(menuPanelOf(p, 'help').hidden).toBe(true);
    // Info content (static, no dynamic data).
    expect(infoOf(p).shadowRoot!.querySelector('.dialog-title')?.textContent?.trim()).toBe('Info');
    expect(infoOf(p).querySelector('.info-text')?.textContent).toMatch(/webspice/);
  });

  it('"Close" (info window) closes the window; Escape too (settings closed)', async () => {
    const p = await page();
    await flush();
    // Open info and close via button.
    menuTitleOf(p, 'help').click();
    await flush();
    buttonIn(menuPanelOf(p, 'help'), 'Info').click();
    await flush();
    expect(infoOf(p).open).toBe(true);
    buttonIn(infoOf(p), 'Schließen').click();
    await flush();
    expect(infoOf(p).open).toBe(false);
    // Open info again and close via Escape.
    menuTitleOf(p, 'help').click();
    await flush();
    buttonIn(menuPanelOf(p, 'help'), 'Info').click();
    await flush();
    expect(infoOf(p).open).toBe(true);
    pressEscape();
    await flush();
    expect(infoOf(p).open).toBe(false);
  });
});

/* ==================================================================== *
 * Task 27: library browser + merge import + library export
 * (docs „Bibliotheks-Fenster (Task 27, `.library-overlay` /
 * `[data-library]`)" + „Export (JSON-Bibliotheks-Archiv, Task 27)")
 * ==================================================================== *
 *
 * Standalone block: the same fake-IDB/picker-shim infrastructure
 * as the Task-25/Task-22 blocks (one `beforeAll`/`afterAll` each, because
 * the previous blocks tear their shim states down again in `afterAll`).
 * jsdom has no `URL.createObjectURL`/`revokeObjectURL`
 * → installed for the whole block (the other blocks don't use it).
 */

/** Library window overlay (Task 27, `[data-library]`). */
function libWindowOf(p: SpecPage): OverlayEl {
  const el = shadowOf(p).querySelector<OverlayEl>('[data-library]');
  if (el === null) throw new Error('library window (`[data-library]`) not found');
  return el;
}

/** Library window card (Task 43: the `.card` of the `<ws-dialog>` shadow root). */
function libCardOf(p: SpecPage): HTMLElement {
  const el = libWindowOf(p).shadowRoot!.querySelector<HTMLElement>('.card');
  if (el === null) throw new Error('`.card` not found');
  return el;
}

/** Status line of the library window (Task 27, `[data-library-status]`). */
function libStatusOf(p: SpecPage): HTMLElement {
  const el = shadowOf(p).querySelector<HTMLElement>('[data-library-status]');
  if (el === null) throw new Error('library status line not found');
  return el;
}

/** Search field of the library window (Task 27, `[data-library-search]`). */
function libSearchOf(p: SpecPage): HTMLInputElement {
  const el = shadowOf(p).querySelector<HTMLInputElement>('input[data-library-search]');
  if (el === null) throw new Error('search field (`[data-library-search]`) not found');
  return el;
}

/** Symbol list of the library window (Task 27, `[data-library-list]`). */
function libListOf(p: SpecPage): HTMLElement {
  const el = shadowOf(p).querySelector<HTMLElement>('[data-library-list]');
  if (el === null) throw new Error('symbol list (`[data-library-list]`) not found');
  return el;
}

/** Preview SVG of the library window (Task 27, `[data-library-preview]`). */
function libPreviewOf(p: SpecPage): SVGSVGElement {
  const el = shadowOf(p).querySelector<SVGSVGElement>('svg[data-library-preview]');
  if (el === null) throw new Error('preview SVG (`[data-library-preview]`) not found');
  return el;
}

/** „Export…" (Task 27, renamed in Task 29, `[data-library-export]`, Settings). */
function libExportBtnOf(p: SpecPage): HTMLButtonElement {
  const el = shadowOf(p).querySelector<HTMLButtonElement>('[data-library-export]');
  if (el === null) throw new Error('export button (`[data-library-export]`) not found');
  return el;
}

/** `loadFile` of the viewer (private; simulates the `.json` drop). */
function loadFileOf(p: SpecPage): (file: File) => Promise<void> {
  const inst = p.rootInstance as unknown as { loadFile: (file: File) => Promise<void> };
  return (file: File) => inst.loadFile(file);
}

/** Symbol with one geometry: Rectangle (0,0)–(20,10) → BBox 20×10. */
function geometrySymbol(): AsySymbol {
  return {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [],
    graphics: [{ Rectangle: { style: 'Normal', x1: 0, y1: 0, x2: 20, y2: 10 } }],
    texts: [],
    pins: [],
  };
}

/** Library entry with arbitrary `symbol` (window preloading). */
function entryWith(
  name: string,
  source: string,
  importedAt: number,
  symbol: AsySymbol = minimalSymbol(),
): StoredSymbol {
  return { name, raw: `// ${name}.asy (Raw)`, symbol, source, importedAt };
}

/** Valid archive JSON with exactly one entry (Task 27, format v1). */
function archiveJson(name: string, source: string, symbol: AsySymbol = minimalSymbol()): string {
  return JSON.stringify({
    format: 'webspice-library',
    version: 1,
    exportedAt: 1700000000000,
    symbols: [
      { name, raw: `// ${name}.asy (Raw)`, symbol, source, importedAt: 1700000000000 },
    ],
  });
}

/** Valid v2 archive JSON (Task 32): 1 symbol + 1 model. */
function archiveJsonV2(
  name: string,
  source: string,
  model: { name: string; raw: string },
  symbol: AsySymbol = minimalSymbol(),
): string {
  return JSON.stringify({
    format: 'webspice-library',
    version: 2,
    exportedAt: 1700000000000,
    symbols: [
      { name, raw: `// ${name}.asy (Raw)`, symbol, source, importedAt: 1700000000000 },
    ],
    models: [
      { name: model.name, raw: model.raw, source, importedAt: 1700000000000 },
    ],
  });
}

describe('<app-root> Task 27: library browser + merge import + library export', () => {
  const win = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  const prevIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  const winProto = Object.getPrototypeOf(win) as object as Record<string, unknown>;
  const prevProtoPick = winProto.showDirectoryPicker;
  const spies: Array<jest.SpyInstance> = [];
  /** Export blob captured by the `URL.createObjectURL` stub. */
  let lastBlob: Blob | null = null;
  /** `URL.revokeObjectURL` calls from the stub. */
  let revokedUrls: string[] = [];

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
    // jsdom has no `URL.createObjectURL`/`revokeObjectURL` (export test).
    URL.createObjectURL = ((blob: Blob): string => {
      lastBlob = blob;
      return 'blob:mock';
    }) as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = ((url: string): void => {
      revokedUrls.push(url);
    }) as unknown as typeof URL.revokeObjectURL;
  });

  afterAll((): void => {
    (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDB;
    if (prevProtoPick === undefined) {
      delete winProto.showDirectoryPicker;
    } else {
      winProto.showDirectoryPicker = prevProtoPick;
    }
    delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
    delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;
  });

  beforeEach((): void => {
    idbFactory.reset();
    currentPicker = null;
    lastBlob = null;
    revokedUrls = [];
  });

  afterEach((): void => {
    for (const spy of spies) spy.mockRestore();
    spies.length = 0;
  });

  it('File menu "Library…" opens the window (A11y pattern, title, status, placeholder, "Close")', async () => {
    const p = await page();
    await flush();
    expect(libWindowOf(p).open).toBe(false);
    menuTitleOf(p, 'file').click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(false);
    buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
    await flush();
    // Menu closes, window opens.
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
    expect(libWindowOf(p).open).toBe(true);
    // A11y pattern like settings (docs „Bibliotheks-Fenster (Task 27)";
    // Task 43: card + header in the `<ws-dialog>` shadow root).
    expect(libCardOf(p).getAttribute('role')).toBe('dialog');
    expect(libCardOf(p).getAttribute('aria-modal')).toBe('true');
    expect(libCardOf(p).getAttribute('aria-labelledby')).toBe('ws-dialog-title');
    expect(libCardOf(p).querySelector('.dialog-title')?.textContent?.trim()).toBe('Bibliothek');
    // Empty library: status line + placeholder row; preview empty (100×100).
    expect(libStatusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    expect(libListOf(p).querySelector('li.library-row-empty')?.textContent).toBe('keine Symbole');
    expect(libPreviewOf(p).getAttribute('viewBox')).toBe('0 0 100 100');
    // "Close" closes the window.
    buttonIn(libWindowOf(p), 'Schließen').click();
    await flush();
    expect(libWindowOf(p).open).toBe(false);
  });

  it('empty library → placeholder line „keine Symbole" (no `data-library-row`)', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
    await flush();
    const list = libListOf(p);
    expect(list.querySelectorAll('li[data-library-row]')).toHaveLength(0);
    const empty = list.querySelector('li.library-row-empty');
    expect(empty !== null).toBe(true);
    expect(empty?.textContent).toBe('keine Symbole');
    expect(empty?.hasAttribute('data-library-row')).toBe(false);
  });

  it('rows: `data-name`/`data-source`/`data-imported`, sorted ascending, count; date de-DE', async () => {
    await mergeLibrary(
      [
        entryWith('zener', 'korpus', 100),
        entryWith('diode', 'mylib.zip', 200),
        entryWith('cap', 'korpus', 300),
      ],
      [],
      metaFor('korpus', 300, 3, 3, 0),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
    await flush();
    // Status line = status-bar wording (library size).
    expect(libStatusOf(p).textContent).toBe('Bibliothek: korpus · 3 Symbole');
    const rows = Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'));
    expect(rows).toHaveLength(3);
    // Sorted by name ascending (access via `data-*`).
    expect(rows.map((r) => r.getAttribute('data-name'))).toEqual(['cap', 'diode', 'zener']);
    expect(rows.map((r) => r.getAttribute('data-source'))).toEqual(['korpus', 'mylib.zip', 'korpus']);
    expect(rows.map((r) => r.getAttribute('data-imported'))).toEqual(['300', '200', '100']);
    // Row content: name, source label, de-DE date.
    const diodeRow = rows.find((r) => r.getAttribute('data-name') === 'diode');
    expect(diodeRow !== undefined).toBe(true);
    expect(diodeRow?.querySelector('.library-row-name')?.textContent).toBe('diode');
    expect(diodeRow?.querySelector('.library-row-source')?.textContent).toBe('mylib.zip');
    expect(diodeRow?.querySelector('.library-row-date')?.textContent).toBe(
      new Date(200).toLocaleDateString('de-DE')
    );
  });

  it('search field filters live (case-insensitive substring); no match → „keine Symbole"', async () => {
    await mergeLibrary(
      [
        entryWith('diode', 'korpus', 100),
        entryWith('resistor', 'korpus', 200),
        entryWith('capacitor', 'korpus', 300),
      ],
      [],
      metaFor('korpus', 300, 3, 3, 0),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
    await flush();
    const search = libSearchOf(p);
    // „RES" (uppercase) matches „resistor" (case-insensitive).
    search.value = 'RES';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    let rows = Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'));
    expect(rows.map((r) => r.getAttribute('data-name'))).toEqual(['resistor']);
    // Empty it → all rows back.
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    rows = Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'));
    expect(rows).toHaveLength(3);
    // No match → placeholder row.
    search.value = 'kein-passendes-symbol';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(libListOf(p).querySelector('li[data-library-row]')).toBeNull();
    expect(libListOf(p).querySelector('li.library-row-empty')?.textContent).toBe('keine Symbole');
  });

  it('row click → preview (`renderSymbolPreview`: geometry without rotation, viewBox = BBox ± 10 px)', async () => {
    await mergeLibrary(
      [
        entryWith('diode', 'korpus', 100),
        entryWith('resistor', 'korpus', 200, geometrySymbol()),
      ],
      [],
      metaFor('korpus', 200, 2, 2, 0),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
    await flush();
    const rows = Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'));
    const resistorRow = rows.find((r) => r.getAttribute('data-name') === 'resistor');
    expect(resistorRow !== undefined).toBe(true);
    resistorRow?.click();
    await flush();
    const svg = libPreviewOf(p);
    // viewBox = BBox 0..20 × 0..10 ± 10 px (docs „Required test cases").
    expect(svg.getAttribute('viewBox')).toBe('-10 -10 40 30');
    const viewport = svg.querySelector('g.viewport');
    expect(viewport !== null).toBe(true);
    // Rectangle → `<rect>` without rotation transform.
    const rect = viewport?.querySelector('rect');
    expect(rect !== null).toBe(true);
    expect(rect?.getAttribute('transform')).toBeNull();
    expect(rect?.getAttribute('x')).toBe('0');
    expect(rect?.getAttribute('y')).toBe('0');
    expect(rect?.getAttribute('width')).toBe('20');
    expect(rect?.getAttribute('height')).toBe('10');
    // Selected row is highlighted (the list is re-rendered on click
    // → re-query the row references).
    const liveResistorRow = Array.from(
      libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]')
    ).find((r) => r.getAttribute('data-name') === 'resistor');
    expect(liveResistorRow?.classList.contains('is-selected')).toBe(true);
    // Switch to „diode" (no geometry) → 100×100, without geometry.
    Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'))
      .find((r) => r.getAttribute('data-name') === 'diode')
      ?.click();
    await flush();
    expect(svg.getAttribute('viewBox')).toBe('0 0 100 100');
    expect(svg.querySelector('rect')).toBeNull();
    expect(
      Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'))
        .find((r) => r.getAttribute('data-name') === 'diode')
        ?.classList.contains('is-selected')
    ).toBe(true);
  });

  it('"Export…": disabled with an empty library; opens the export window (category rows, checked by default); "Export" downloads `webspice-bibliothek-v2.json` (Task 36)', async () => {
    // Empty library → button disabled.
    let p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    expect(libExportBtnOf(p).disabled).toBe(true);
    buttonIn(settingsOf(p), 'Schließen').click();
    await flush();

    // Preloaded → button enabled; export window with categories.
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100), entryWith('res', 'mylib.zip', 200)],
      [],
      metaFor('mylib.zip', 200, 2, 2, 0),
    );
    p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    const btn = libExportBtnOf(p);
    expect(btn.disabled).toBe(false);
    btn.click();
    await flush();
    // Task 36: no direct download — the export window opens
    // **above** the settings window (title + Task-28 conventions).
    const win = exportOf(p);
    expect(win.open).toBe(true);
    expect(settingsOf(p).open).toBe(true);
    expect(win.shadowRoot!.querySelector('.dialog-title')?.textContent?.trim()).toBe('Bibliothek exportieren');
    expect(win.shadowRoot!.querySelector('.card')?.getAttribute('role')).toBe('dialog');
    expect(closeXOf(win)).toBeInstanceOf(HTMLButtonElement);
    // Category rows (first three letters, displayed uppercase), checked
    // by default, counter per group.
    const rows = Array.from(exportListOf(p).querySelectorAll<HTMLElement>('[data-export-row]'));
    expect(rows.map((r) => r.getAttribute('data-export-row'))).toEqual(['dio', 'res']);
    expect(rows.map((r) => r.querySelector('.export-row-name')?.textContent)).toEqual([
      'DIO',
      'RES',
    ]);
    expect(rows.map((r) => r.querySelector('.export-row-count')?.textContent)).toEqual([
      '1 Symbole',
      '1 Symbole',
    ]);
    expect(exportCheckOf(p, 'dio').checked).toBe(true);
    expect(exportCheckOf(p, 'res').checked).toBe(true);
    // „Exportieren" active → download (v2 JSON, all symbols).
    const run = exportRunBtnOf(p);
    expect(run.disabled).toBe(false);
    expect(run.textContent?.trim()).toBe('Exportieren');
    // Mock the anchor click (jsdom: navigation not implemented) + capture.
    let clickedAnchor: HTMLAnchorElement | null = null;
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement): void {
        clickedAnchor = this;
      });
    spies.push(clickSpy);
    run.click();
    await flush();
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(clickedAnchor).not.toBeNull();
    expect(clickedAnchor?.download).toBe('webspice-bibliothek-v2.json');
    expect(clickedAnchor?.href).toBe('blob:mock');
    expect(revokedUrls).toEqual(['blob:mock']);
    // Status line: `Bibliothek exportiert (2 Symbole)` (0 models → no model counter).
    expect(statusOf(p).textContent).toBe('Bibliothek exportiert (2 Symbole)');
    // Archive contract v2: format/version + both entries (all fields) + `models`.
    expect(lastBlob).not.toBeNull();
    const parsed = JSON.parse(await lastBlob?.text() ?? '') as {
      format: string;
      version: number;
      symbols: Array<{ name: string; source: string; raw: string; importedAt: number }>;
      models: Array<{ name: string; raw: string; source: string; importedAt: number }>;
    };
    expect(parsed.format).toBe('webspice-library');
    expect(parsed.version).toBe(2);
    expect(parsed.symbols.map((s) => s.name).sort()).toEqual(['diode', 'res']);
    expect(parsed.symbols.every((s) => typeof s.raw === 'string' && s.raw.length > 0)).toBe(true);
    expect(parsed.symbols.find((s) => s.name === 'res')?.source).toBe('mylib.zip');
    expect(parsed.models).toEqual([]);
  });

  it('"Export…": unassigned models in the "Models" row; "Export" exports them (Task 36)', async () => {
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100)],
      [
        { name: 'standard.dio', raw: '.model 1N4148 D (N=1)', source: 'korpus', importedAt: 100 },
        { name: 'mylib.sub', raw: '.subckt M A B\n.ends', source: 'korpus', importedAt: 100 },
      ],
      metaFor('korpus', 100, 3, 1, 2),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    const btn = libExportBtnOf(p);
    expect(btn.disabled).toBe(false);
    btn.click();
    await flush();
    // Rows: category DIO (1 symbol) + „Modelle" (both unassigned —
    // the `diode` symbol references no `SpiceModel`).
    const rows = Array.from(exportListOf(p).querySelectorAll<HTMLElement>('[data-export-row]'));
    expect(rows.map((r) => r.getAttribute('data-export-row'))).toEqual(['dio', 'models']);
    expect(rows.map((r) => r.querySelector('.export-row-name')?.textContent)).toEqual([
      'DIO',
      'Modelle',
    ]);
    expect(rows.map((r) => r.querySelector('.export-row-count')?.textContent)).toEqual([
      '1 Symbole',
      '0 Symbole · 2 Modelle',
    ]);
    expect(exportCheckOf(p, 'models').checked).toBe(true);
    let clickedAnchor: HTMLAnchorElement | null = null;
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement): void {
        clickedAnchor = this;
      });
    spies.push(clickSpy);
    exportRunBtnOf(p).click();
    await flush();
    expect(clickedAnchor?.download).toBe('webspice-bibliothek-v2.json');
    // Model counter: `Bibliothek exportiert (1 Symbole · 2 Modelle)`.
    expect(statusOf(p).textContent).toBe('Bibliothek exportiert (1 Symbole · 2 Modelle)');
    // `models` contains both entries verbatim (all fields).
    const parsed = JSON.parse(await lastBlob?.text() ?? '') as {
      version: number;
      symbols: Array<{ name: string }>;
      models: Array<{ name: string; raw: string; source: string; importedAt: number }>;
    };
    expect(parsed.version).toBe(2);
    expect(parsed.symbols.map((s) => s.name)).toEqual(['diode']);
    expect(parsed.models.map((m) => m.name).sort()).toEqual(['mylib.sub', 'standard.dio']);
    expect(parsed.models.find((m) => m.name === 'standard.dio')?.raw).toBe('.model 1N4148 D (N=1)');
    expect(parsed.models.every((m) => m.source === 'korpus')).toBe(true);
  });

  it('"Export…": models only (0 symbols) → button enabled, "Models" row, download, model counter (Task 36)', async () => {
    await mergeLibrary(
      [],
      [
        { name: 'standard.dio', raw: '.model 1N4148 D (N=1)', source: 'korpus', importedAt: 100 },
        { name: 'mylib.sub', raw: '.subckt M A B\n.ends', source: 'korpus', importedAt: 100 },
      ],
      metaFor('korpus', 100, 2, 0, 2),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    const btn = libExportBtnOf(p);
    expect(btn.disabled).toBe(false);
    btn.click();
    await flush();
    // Only row: „Modelle" (0 symbols · 2 models), checked.
    const rows = Array.from(exportListOf(p).querySelectorAll<HTMLElement>('[data-export-row]'));
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute('data-export-row')).toBe('models');
    expect(rows[0].querySelector('.export-row-name')?.textContent).toBe('Modelle');
    expect(rows[0].querySelector('.export-row-count')?.textContent).toBe('0 Symbole · 2 Modelle');
    expect(exportCheckOf(p, 'models').checked).toBe(true);
    let clickedAnchor: HTMLAnchorElement | null = null;
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement): void {
        clickedAnchor = this;
      });
    spies.push(clickSpy);
    exportRunBtnOf(p).click();
    await flush();
    expect(clickedAnchor?.download).toBe('webspice-bibliothek-v2.json');
    expect(statusOf(p).textContent).toBe('Bibliothek exportiert (0 Symbole · 2 Modelle)');
    const parsed = JSON.parse(await lastBlob?.text() ?? '') as {
      symbols: unknown[];
      models: unknown[];
    };
    expect(parsed.symbols).toEqual([]);
    expect(parsed.models).toHaveLength(2);
  });

  it('"Directory…" models only (0 symbols) → wizard import (Task 36) + status/export with model counter', async () => {
    currentPicker = dirHandle('mylib', [
      dirHandle('lib', [
        dirHandle('cmp', [fileHandle('STANDARD.DIO', '.model 1N4148 D (N=1)')]),
        dirHandle('sub', [fileHandle('MYLIB.SUB', '.subckt M A B\n.ends')]),
      ]),
    ]);
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    buttonIn(settingsOf(p), 'Verzeichnis…').click();
    await flush();
    // Task 36: import runs in the wizard (step 2 → 3); settings stays open.
    expect(wizardOf(p).open).toBe(true);
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(false);
    start?.click();
    await flush();
    // Models-only import (0 symbols, 2 models) is valid (step 3).
    const status = wizardStepOf(p, 3).querySelector<HTMLElement>('[data-wizard-status]');
    expect(status !== null).toBe(true);
    if (status !== null) {
      expect(status.textContent).toBe('Erfolgreich: 0 Symbole · 2 Modelle aus mylib');
    }
    // „Fertig" closes **only** the wizard; Settings stays open.
    const fertig = wizardFootOkOf(p).querySelector<HTMLButtonElement>('[data-wizard-cta]');
    expect(fertig !== null).toBe(true);
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(settingsOf(p).open).toBe(true);
    expect(statusOf(p).textContent).toBe('Bibliothek: mylib · 0 Symbole · 2 Modelle');
    const load = await loadLibrary();
    expect(load.symbols).toEqual([]);
    expect(load.models.map((m) => m.name).sort()).toEqual(['mylib.sub', 'standard.dio']);
    expect(load.models.every((m) => m.source === 'mylib')).toBe(true);
    expect(load.meta).toEqual(
      expect.objectContaining({ source: 'mylib', total: 2, parsed: 0, skipped: 2, models: 2 })
    );
    // Export: button enabled despite 0 symbols; „Modelle" row; download +
    // export status with model counter.
    const btn = libExportBtnOf(p);
    expect(btn.disabled).toBe(false);
    btn.click();
    await flush();
    expect(exportOf(p).open).toBe(true);
    const rows = Array.from(exportListOf(p).querySelectorAll<HTMLElement>('[data-export-row]'));
    expect(rows.map((r) => r.getAttribute('data-export-row'))).toEqual(['models']);
    let clickedAnchor: HTMLAnchorElement | null = null;
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement): void {
        clickedAnchor = this;
      });
    spies.push(clickSpy);
    exportRunBtnOf(p).click();
    await flush();
    expect(clickedAnchor?.download).toBe('webspice-bibliothek-v2.json');
    expect(statusOf(p).textContent).toBe('Bibliothek exportiert (0 Symbole · 2 Modelle)');
    const parsed = JSON.parse(await lastBlob?.text() ?? '') as {
      symbols: unknown[];
      models: unknown[];
    };
    expect(parsed.symbols).toEqual([]);
    expect(parsed.models).toHaveLength(2);
  });

  it('"Import file…" with `.json` → merge (status = union; list contains both sources; `meta` = last run)', async () => {
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100)],
      [],
      metaFor('korpus', 100, 1, 1, 0),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    // Merge notice is shown in the Settings section (Task 27).
    expect(settingsOf(p).querySelector('.settings-note')?.textContent).toContain(
      'ergänzt die Bibliothek'
    );
    // Fill the hidden file-import input (`.json`) with the archive.
    const input = importFileInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('archiv.json', archiveJson('transistor', 'mylib.zip', geometrySymbol()))],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // Success: `Erfolgreich: N Symbole aus <Dateiname>` + new size (union = 2).
    expect(statusOf(p).textContent).toBe(
      'Erfolgreich: 1 Symbole aus archiv.json · Bibliothek: archiv.json · 2 Symbole'
    );
    expect(errorPanelOf(p).hidden).toBe(true);
    // Settings closes itself (non-wizard import path).
    expect(settingsOf(p).open).toBe(false);
    // IDB: both sources; entries keep their per-symbol labels.
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name).sort()).toEqual(['diode', 'transistor']);
    expect(load.symbols.find((s) => s.name === 'transistor')?.source).toBe('mylib.zip');
    expect(load.symbols.find((s) => s.name === 'diode')?.source).toBe('korpus');
    expect(load.meta).toEqual(
      expect.objectContaining({ source: 'archiv.json', total: 1, parsed: 1, skipped: 0 })
    );
    // Library window: list contains entries from both sources.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
    await flush();
    const rows = Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'));
    expect(rows.map((r) => r.getAttribute('data-name'))).toEqual(['diode', 'transistor']);
    expect(rows.map((r) => r.getAttribute('data-source'))).toEqual(['korpus', 'mylib.zip']);
  });

  it('`.json` (v2, with model) → merge (Task 32): model counter in success and status line', async () => {
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100)],
      [],
      metaFor('korpus', 100, 1, 1, 0),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    const input = importFileInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [
        fileLike(
          'archiv.json',
          archiveJsonV2('transistor', 'mylib.zip', {
            name: 'standard.dio',
            raw: '.model 1N4148 D (N=1)',
          }),
        ),
      ],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // Success line (`archiveSuccess`): model counter after the symbol counter,
    // library part incl. model counter.
    expect(statusOf(p).textContent).toBe(
      'Erfolgreich: 1 Symbole · 1 Modelle aus archiv.json · Bibliothek: archiv.json · 2 Symbole · 1 Modelle'
    );
    expect(errorPanelOf(p).hidden).toBe(true);
    // IDB: symbol merge + model in the `models` store.
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name).sort()).toEqual(['diode', 'transistor']);
    const model = load.models.find((m) => m.name === 'standard.dio');
    expect(model?.raw).toBe('.model 1N4148 D (N=1)');
    expect(model?.source).toBe('mylib.zip');
    expect(load.meta).toEqual(
      expect.objectContaining({ source: 'archiv.json', total: 2, parsed: 1, skipped: 1, models: 1 })
    );
    // Settings status: model counter before the `importiert:` date.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsStatusOf(p).textContent).toMatch(
      /^Bibliothek: archiv\.json · 2 Symbole · 1 Modelle · importiert: .+$/
    );
  });

  it('invalid archive (wrong `format`) → error panel; IDB state unchanged', async () => {
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100)],
      [],
      metaFor('korpus', 100, 1, 1, 0),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    const input = importFileInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [
        fileLike(
          'archiv.json',
          JSON.stringify({ format: 'falsches-format', version: 1, symbols: [] }),
        ),
      ],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(errorPanelOf(p).hidden).toBe(false);
    expect(errorPanelOf(p).textContent).toContain('Bibliotheks-Archiv');
    // IDB state unchanged (merge was a single write; error before the commit).
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
    expect(load.meta).toEqual(expect.objectContaining({ source: 'korpus', parsed: 1 }));
  });

  it('Escape chain: first library, then settings (both closed eventually)', async () => {
    const p = await page();
    await flush();
    // Task 29: „Bibliothek ansehen…" is removed (UI path gone) — the
    // state „Bibliothek + Settings offen" is set up imperatively:
    // open Settings, then the library window via `openLibrary()`
    // (as the old Settings button did).
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    expect(settingsOf(p).open).toBe(true);
    await viewer(p).openLibrary();
    await flush();
    expect(libWindowOf(p).open).toBe(true);
    expect(settingsOf(p).open).toBe(true);
    pressEscape();
    await flush();
    // Library first; Settings is still open.
    expect(libWindowOf(p).open).toBe(false);
    expect(settingsOf(p).open).toBe(true);
    pressEscape();
    await flush();
    expect(settingsOf(p).open).toBe(false);
  });

  it('drop `.json`: valid archive → merge; junk JSON → error panel, IDB state unchanged', async () => {
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100)],
      [],
      metaFor('korpus', 100, 1, 1, 0),
    );
    const p = await page();
    await flush();
    // Valid archive → merge (same success wording as the Settings path).
    await loadFileOf(p)(fileLike('drop.json', archiveJson('transistor', 'mylib.zip')));
    await flush();
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(statusOf(p).textContent).toBe(
      'Erfolgreich: 1 Symbole aus drop.json · Bibliothek: drop.json · 2 Symbole'
    );
    // Junk JSON → error panel; IDB state unchanged.
    const before = await loadLibrary();
    await loadFileOf(p)(fileLike('muell.json', '{ kein gültiges JSON'));
    await flush();
    expect(errorPanelOf(p).hidden).toBe(false);
    const after = await loadLibrary();
    expect(after.symbols.map((s) => s.name)).toEqual(before.symbols.map((s) => s.name));
    expect(after.meta).toEqual(before.meta);
  });
});

/* ------------------------------------------------------------------ *
 * Task 28: Dialog header (drag + ✕)
 * ------------------------------------------------------------------ */

/** Dialog header row (Task 28, Task 43) inside the `<ws-dialog>` shadow root. */
function dialogHeaderOf(overlay: HTMLElement): HTMLElement {
  const header = overlay.shadowRoot!.querySelector<HTMLElement>('.dialog-header');
  if (header === null) throw new Error('dialog header (`.dialog-header`) not found');
  return header;
}

/** ✕ button (Task 28, Task 43) inside the `<ws-dialog>` shadow root. */
function closeXOf(overlay: HTMLElement): HTMLButtonElement {
  const btn = overlay.shadowRoot!.querySelector<HTMLButtonElement>('.dialog-close-x');
  if (btn === null) throw new Error('✕ button (`.dialog-close-x`) not found');
  return btn;
}

/** Dialog card (Task 43): the `.card` of the `<ws-dialog>` shadow root. */
function dialogCardOf(overlay: HTMLElement): HTMLElement {
  const card = overlay.shadowRoot!.querySelector<HTMLElement>('.card');
  if (card === null) throw new Error('dialog card (`.card`) not found');
  return card;
}

/** Fix `clientWidth`/`clientHeight` (jsdom returns 0). */
function fixSize(el: Element, width: number, height: number): void {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: height });
}

/** Pointer event for `dispatchEvent` (jsdom: `Event` + custom properties). */
function pointerEvent(type: string, opts: { clientX?: number; clientY?: number; button?: number } = {}): Event {
  return Object.assign(new Event(type, { bubbles: true }), {
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    button: opts.button ?? 0,
  });
}

/** Open the Settings window via the File menu. */
async function openSettingsViaMenu(p: SpecPage): Promise<void> {
  menuTitleOf(p, 'file').click();
  await flush();
  buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
  await flush();
}

/** Open the library window via the File menu. */
async function openLibraryViaMenu(p: SpecPage): Promise<void> {
  menuTitleOf(p, 'file').click();
  await flush();
  buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
  await flush();
}

/** Open the Info window via the Help menu. */
async function openInfoViaMenu(p: SpecPage): Promise<void> {
  menuTitleOf(p, 'help').click();
  await flush();
  buttonIn(menuPanelOf(p, 'help'), 'Info').click();
  await flush();
}

describe('<app-root> Task 28: dialog header (drag + ✕)', () => {
  const prevIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;

  beforeAll((): void => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = idbFactory;
  });

  afterAll((): void => {
    (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDB;
  });

  beforeEach((): void => {
    idbFactory.reset();
  });

  it('all 4 dialogs: header row with title + ✕ (`aria-label="Schließen"`); footer "Close" stays', async () => {
    // Settings
    let p = await page();
    await flush();
    await openSettingsViaMenu(p);
    let overlay = settingsOf(p);
    let header = dialogHeaderOf(overlay);
    expect(header.querySelector('h2')?.textContent?.trim()).toBe('Einstellungen');
    let x = closeXOf(overlay);
    expect(x.getAttribute('aria-label')).toBe('Schließen');
    expect(x.textContent?.trim()).toBe('✕');
    expect(buttonIn(overlay, 'Schließen') !== x).toBe(true);
    x.click();
    await flush();
    expect(overlay.open).toBe(false);
    // Library
    p = await page();
    await flush();
    await openLibraryViaMenu(p);
    overlay = libWindowOf(p);
    header = dialogHeaderOf(overlay);
    expect(header.querySelector('h2')?.textContent?.trim()).toBe('Bibliothek');
    x = closeXOf(overlay);
    expect(x.getAttribute('aria-label')).toBe('Schließen');
    expect(buttonIn(overlay, 'Schließen') !== x).toBe(true);
    x.click();
    await flush();
    expect(overlay.open).toBe(false);
    // Info
    p = await page();
    await flush();
    await openInfoViaMenu(p);
    overlay = infoOf(p);
    header = dialogHeaderOf(overlay);
    expect(header.querySelector('h2')?.textContent?.trim()).toBe('Info');
    x = closeXOf(overlay);
    expect(x.getAttribute('aria-label')).toBe('Schließen');
    expect(buttonIn(overlay, 'Schließen') !== x).toBe(true);
    x.click();
    await flush();
    expect(overlay.open).toBe(false);
    // Wizard (no footer "Close" — there are "Later"/"Continue" & co.)
    p = await page();
    await flush();
    setupBtnOf(p).click();
    await flush();
    overlay = wizardOf(p);
    header = dialogHeaderOf(overlay);
    expect(header.querySelector('h2')?.textContent?.trim()).toBe('Bibliothek einrichten');
    x = closeXOf(overlay);
    expect(x.getAttribute('aria-label')).toBe('Schließen');
    x.click();
    await flush();
    expect(overlay.open).toBe(false);
  });

  it('footer "Close" still closes; wizard ✕ closes the wizard, splash stays open', async () => {
    // Settings: footer button.
    let p = await page();
    await flush();
    await openSettingsViaMenu(p);
    buttonIn(settingsOf(p), 'Schließen').click();
    await flush();
    expect(settingsOf(p).open).toBe(false);
    // Library: footer button.
    p = await page();
    await flush();
    await openLibraryViaMenu(p);
    buttonIn(libWindowOf(p), 'Schließen').click();
    await flush();
    expect(libWindowOf(p).open).toBe(false);
    // Info: footer button.
    p = await page();
    await flush();
    await openInfoViaMenu(p);
    buttonIn(infoOf(p), 'Schließen').click();
    await flush();
    expect(infoOf(p).open).toBe(false);
    // Wizard: ✕ closes only the wizard — the splash stays open (Task 26).
    p = await page();
    await flush();
    expect(splashOf(p).open).toBe(true);
    setupBtnOf(p).click();
    await flush();
    expect(wizardOf(p).open).toBe(true);
    closeXOf(wizardOf(p)).click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(splashOf(p).open).toBe(true);
  });

  it('drag: `pointerdown` (button 0) on the header + `pointermove` → `translate3d` on the card; second drag continues', async () => {
    const p = await page();
    await flush();
    await openSettingsViaMenu(p);
    const overlay = settingsOf(p);
    const card = dialogCardOf(overlay);
    const header = dialogHeaderOf(overlay);
    fixSize(overlay, 800, 600);
    fixSize(card, 440, 300);
    // First drag: (400,300) → (430,280) ⇒ offset (30, −20).
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 300, button: 0 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 430, clientY: 280 }));
    expect(card.style.transform).toBe('translate3d(30px, -20px, 0)');
    expect(card.classList.contains('is-dragging')).toBe(true);
    window.dispatchEvent(new Event('pointerup'));
    expect(card.classList.contains('is-dragging')).toBe(false);
    // Second drag continues from the current offset: (30,−20) + (10,−10).
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 430, clientY: 280 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 440, clientY: 270 }));
    window.dispatchEvent(new Event('pointerup'));
    expect(card.style.transform).toBe('translate3d(40px, -30px, 0)');
  });

  it('drag is clamped to the overlay bounds (max = half the overlay−card difference)', async () => {
    const p = await page();
    await flush();
    await openSettingsViaMenu(p);
    const overlay = settingsOf(p);
    const card = dialogCardOf(overlay);
    const header = dialogHeaderOf(overlay);
    fixSize(overlay, 800, 600);
    fixSize(card, 440, 300);
    // maxX = (800−440)/2 = 180, maxY = (600−300)/2 = 150.
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 300 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 1000, clientY: 1000 }));
    expect(card.style.transform).toBe('translate3d(180px, 150px, 0)');
    window.dispatchEvent(new Event('pointerup'));
    // Second drag in the opposite direction, beyond the limit.
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 10, clientY: 10 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: -500, clientY: -500 }));
    // Base (180,150) + (−510,−510) = (−330,−360) → clamped (−180,−150).
    window.dispatchEvent(new Event('pointerup'));
    expect(card.style.transform).toBe('translate3d(-180px, -150px, 0)');
  });

  it('`pointerdown` on the ✕ button or a non-primary button (1) does not start a drag', async () => {
    const p = await page();
    await flush();
    await openSettingsViaMenu(p);
    const overlay = settingsOf(p);
    const card = dialogCardOf(overlay);
    const header = dialogHeaderOf(overlay);
    fixSize(overlay, 800, 600);
    fixSize(card, 440, 300);
    // ✕ button: no drag start (even if the move came afterwards).
    closeXOf(overlay).dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100, button: 0 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 160, clientY: 160 }));
    expect(card.style.transform).toBe('');
    expect(card.classList.contains('is-dragging')).toBe(false);
    // Non-primary button (1): no drag start.
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100, button: 1 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 300, clientY: 300 }));
    expect(card.style.transform).toBe('');
    expect(card.classList.contains('is-dragging')).toBe(false);
  });

  it('`pointercancel` ends the drag (`.is-dragging` removed, transform stays stable)', async () => {
    const p = await page();
    await flush();
    await openSettingsViaMenu(p);
    const overlay = settingsOf(p);
    const card = dialogCardOf(overlay);
    const header = dialogHeaderOf(overlay);
    fixSize(overlay, 800, 600);
    fixSize(card, 440, 300);
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 300 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 420, clientY: 310 }));
    const during = card.style.transform;
    expect(during).toBe('translate3d(20px, 10px, 0)');
    window.dispatchEvent(new Event('pointercancel'));
    expect(card.classList.contains('is-dragging')).toBe(false);
    // Further moves are ignored (listener detached).
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 600, clientY: 500 }));
    expect(card.style.transform).toBe(during);
  });

  it('offset reset on close (footer button and ✕); reopen → centered (no transform)', async () => {
    const p = await page();
    await flush();
    await openSettingsViaMenu(p);
    let overlay = settingsOf(p);
    let card = dialogCardOf(overlay);
    const header = dialogHeaderOf(overlay);
    fixSize(overlay, 800, 600);
    fixSize(card, 440, 300);
    // Drag → offset (30, −20), then close via the footer button.
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 300 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 430, clientY: 280 }));
    window.dispatchEvent(new Event('pointerup'));
    expect(card.style.transform).toBe('translate3d(30px, -20px, 0)');
    buttonIn(overlay, 'Schließen').click();
    await flush();
    expect(overlay.open).toBe(false);
    // Reopen → no transform (centered).
    await openSettingsViaMenu(p);
    overlay = settingsOf(p);
    card = dialogCardOf(overlay);
    expect(overlay.open).toBe(true);
    expect(card.style.transform).toBe('');
    // Second drag → offset (10, −10), then close via ✕.
    const header2 = dialogHeaderOf(overlay);
    header2.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 300 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 410, clientY: 290 }));
    window.dispatchEvent(new Event('pointerup'));
    expect(card.style.transform).toBe('translate3d(10px, -10px, 0)');
    closeXOf(overlay).click();
    await flush();
    expect(overlay.open).toBe(false);
    // Reopen → centered again.
    await openSettingsViaMenu(p);
    expect(dialogCardOf(settingsOf(p)).style.transform).toBe('');
  });

  it('splash: no header row, no ✕ (stays fixed centered)', async () => {
    const p = await page();
    await flush();
    const splash = splashOf(p);
    expect(splash.open).toBe(true);
    expect(splash.shadowRoot!.querySelector('.dialog-header')).toBeNull();
    expect(splash.shadowRoot!.querySelector('.dialog-close-x')).toBeNull();
  });
});

describe('<app-root> since Task 31: i18n (German + English)', () => {
  const prevIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  const prevStorage = (globalThis as unknown as { localStorage?: unknown }).localStorage;

  /**
   * In-memory `localStorage` stub (the Jest Node environment has none). Install
   * fresh per test, remove again in `afterEach` so other
   * test blocks are not affected.
   */
  function installLocalStorage(): void {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string): string | null =>
        store.has(key) ? store.get(key) : null,
      setItem: (key: string, value: string): void => {
        store.set(key, value);
      },
      removeItem: (key: string): void => {
        store.delete(key);
      },
      clear: (): void => {
        store.clear();
      },
      key: (index: number): string | null => {
        const keys = Array.from(store.keys());
        return index < keys.length ? keys[index] : null;
      },
      get length(): number {
        return store.size;
      },
    };
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: storage,
    });
  }

  /** Write / read language in localStorage (test access). */
  function storageGet(key: string): string | null {
    return (globalThis as unknown as { localStorage: Storage }).localStorage.getItem(key);
  }
  function storageSet(key: string, value: string): void {
    (globalThis as unknown as { localStorage: Storage }).localStorage.setItem(key, value);
  }

  /** Language select of the Settings (`data-language-select`). */
  function languageSelectOf(p: SpecPage): HTMLSelectElement {
    const sel = shadowOf(p).querySelector<HTMLSelectElement>(
      'select[data-language-select]'
    );
    if (sel === null) throw new Error('language select not found');
    return sel;
  }

  /** Set the language via the select (`change` event, like a user click).
   *  `waitForChanges()` (not the plain `flush()`): the dialog titles live
   *  on the `ws-dialog` child components and update reactively — the
   *  re-render is queued via `requestAnimationFrame`, which the jsdom
   *  `setTimeout` flush does not drain; `waitForChanges()` does. */
  async function setLanguageViaSelect(p: SpecPage, lang: 'de' | 'en'): Promise<void> {
    const sel = languageSelectOf(p);
    sel.value = lang;
    sel.dispatchEvent(new Event('change'));
    await p.waitForChanges();
  }

  /** Open the File menu and click the button with `label` (language-independent). */
  async function clickFileMenuItem(p: SpecPage, label: string): Promise<void> {
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), label).click();
    await flush();
  }

  beforeAll((): void => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = idbFactory;
  });

  afterAll((): void => {
    (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDB;
    if (prevStorage === undefined) {
      delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
    } else {
      (globalThis as unknown as { localStorage?: unknown }).localStorage = prevStorage;
    }
  });

  beforeEach((): void => {
    idbFactory.reset();
    installLocalStorage();
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'de-DE',
    });
  });

  afterEach((): void => {
    if (prevStorage === undefined) {
      delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
    } else {
      (globalThis as unknown as { localStorage?: unknown }).localStorage = prevStorage;
    }
    Reflect.deleteProperty(navigator, 'language');
  });

  it('auto-detection: `navigator.language = "en-US"` + empty localStorage → English (menu, splash, status)', async () => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'en-US',
    });
    const p = await page();
    await flush();
    const titles = Array.from(menubarOf(p).querySelectorAll('.menu-title')).map(
      (b) => b.textContent?.trim()
    );
    // Task 33: „Simulate" between „View" and „Help".
    expect(titles).toEqual(['File', 'Edit', 'View', 'Simulate', 'Help']);
    menuTitleOf(p, 'file').click();
    await flush();
    const labels = Array.from(
      menuPanelOf(p, 'file').querySelectorAll('button.menu-item')
    ).map((b) => b.textContent?.trim());
    expect(labels).toEqual(['Open…', 'Open Symbol…', 'Library…', 'Settings…']);
    expect(buttonIn(splashOf(p), 'Open schematic').tagName.toLowerCase()).toBe('ws-button');
    expect(statusOf(p).textContent).toBe('no symbol library');
  });

  it('auto-detection: `navigator.language = "de-DE"` + empty localStorage → German (menu, splash, status)', async () => {
    const p = await page();
    await flush();
    const titles = Array.from(menubarOf(p).querySelectorAll('.menu-title')).map(
      (b) => b.textContent?.trim()
    );
    // Task 33: „Simulation" between „Anzeige" and „Hilfe".
    expect(titles).toEqual(['Datei', 'Bearbeiten', 'Anzeige', 'Simulation', 'Hilfe']);
    menuTitleOf(p, 'file').click();
    await flush();
    const labels = Array.from(
      menuPanelOf(p, 'file').querySelectorAll('button.menu-item')
    ).map((b) => b.textContent?.trim());
    expect(labels).toEqual(['Öffnen…', 'Symbol öffnen…', 'Bibliothek…', 'Einstellungen…']);
    expect(buttonIn(splashOf(p), 'Schematic öffnen').tagName.toLowerCase()).toBe('ws-button');
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
  });

  it('persistence: select to `en` → `localStorage` `webspice.language = "en"` (UI English immediately)', async () => {
    const p = await page();
    await flush();
    await clickFileMenuItem(p, 'Einstellungen…');
    await setLanguageViaSelect(p, 'en');
    expect(storageGet('webspice.language')).toBe('en');
    expect(menuTitleOf(p, 'file').textContent?.trim()).toBe('File');
  });

  it('persistence: stored `en` + `navigator.language = "de-DE"` → English (stored value wins)', async () => {
    storageSet('webspice.language', 'en');
    const p = await page();
    await flush();
    expect(menuTitleOf(p, 'file').textContent?.trim()).toBe('File');
    expect(statusOf(p).textContent).toBe('no symbol library');
  });

  it('persistence: stored `de` + `navigator.language = "en-US"` → German (stored value wins)', async () => {
    storageSet('webspice.language', 'de');
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'en-US',
    });
    const p = await page();
    await flush();
    expect(menuTitleOf(p, 'file').textContent?.trim()).toBe('Datei');
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
  });

  it('selector: `data-language-select` to `en` → all UI text English (menu, settings, library title); back to `de` → German; select value in sync', async () => {
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 100)],
      [],
      metaFor('korpus', 100, 1, 1, 0),
    );
    const p = await page();
    await flush();
    // Open Settings (German).
    await clickFileMenuItem(p, 'Einstellungen…');
    expect(settingsOf(p).open).toBe(true);
    expect(settingsOf(p).shadowRoot!.querySelector('.dialog-title')?.textContent?.trim()).toBe('Einstellungen');
    expect(languageSelectOf(p).value).toBe('de');
    // Switch to English.
    await setLanguageViaSelect(p, 'en');
    expect(menuTitleOf(p, 'file').textContent?.trim()).toBe('File');
    expect(settingsOf(p).shadowRoot!.querySelector('.dialog-title')?.textContent?.trim()).toBe('Settings');
    expect(languageSelectOf(p).value).toBe('en');
    expect(statusOf(p).textContent).toBe('Library: korpus · 1 symbol');
    // Library window (English label) → title + status.
    await clickFileMenuItem(p, 'Library…');
    expect(libWindowOf(p).open).toBe(true);
    expect(libWindowOf(p).shadowRoot!.querySelector('.dialog-title')?.textContent?.trim()).toBe('Library');
    expect(libStatusOf(p).textContent).toBe('Library: korpus · 1 symbol');
    // Back to German (menu is now labelled in English).
    await clickFileMenuItem(p, 'Settings…');
    await setLanguageViaSelect(p, 'de');
    expect(menuTitleOf(p, 'file').textContent?.trim()).toBe('Datei');
    expect(settingsOf(p).shadowRoot!.querySelector('.dialog-title')?.textContent?.trim()).toBe('Einstellungen');
    expect(languageSelectOf(p).value).toBe('de');
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 1 Symbole');
    // Library title follows the switch.
    await clickFileMenuItem(p, 'Bibliothek…');
    expect(libWindowOf(p).shadowRoot!.querySelector('.dialog-title')?.textContent?.trim()).toBe('Bibliothek');
    expect(libStatusOf(p).textContent).toBe('Bibliothek: korpus · 1 Symbole');
  });

  it('language switch keeps already-rendered SVG content (no re-render)', async () => {
    const p = await page();
    await flush();
    const svg = svgOf(p);
    // Create simulated imperative SVG content (as `renderSchematic()` does).
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('class', 'simulated-schematic');
    svg.appendChild(g);
    // Switch to English (while the SVG is in the tree).
    await setLanguageViaSelect(p, 'en');
    // Same SVG node (no re-render), content preserved.
    expect(svgOf(p)).toBe(svg);
    expect(svg.querySelector('g.simulated-schematic')).toBe(g);
    // UI has become English.
    expect(menuTitleOf(p, 'file').textContent?.trim()).toBe('File');
  });

  it('plural (en): 1 symbol → `1 symbol` (library status)', async () => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'en-US',
    });
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 100)],
      [],
      metaFor('korpus', 100, 1, 1, 0),
    );
    const p = await page();
    await flush();
    expect(statusOf(p).textContent).toBe('Library: korpus · 1 symbol');
    await clickFileMenuItem(p, 'Library…');
    expect(libStatusOf(p).textContent).toBe('Library: korpus · 1 symbol');
  });

  it('plural (en): 2 symbols → `2 symbols` (library status)', async () => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'en-US',
    });
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 100), storedEntry('cap', 'korpus', 200)],
      [],
      metaFor('korpus', 200, 2, 2, 0),
    );
    const p = await page();
    await flush();
    expect(statusOf(p).textContent).toBe('Library: korpus · 2 symbols');
  });

  it('plural (de): 1 symbol → `1 Symbole` (library status)', async () => {
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 100)],
      [],
      metaFor('korpus', 100, 1, 1, 0),
    );
    const p = await page();
    await flush();
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 1 Symbole');
  });

  it('plural (de): 2 symbols → `2 Symbole` (library status)', async () => {
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 100), storedEntry('cap', 'korpus', 200)],
      [],
      metaFor('korpus', 200, 2, 2, 0),
    );
    const p = await page();
    await flush();
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 2 Symbole');
  });

  it('date format (de): settings status `importiert: <de-DE>` + library list de-DE', async () => {
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 200)],
      [],
      metaFor('korpus', 200, 1, 1, 0),
    );
    const p = await page();
    await flush();
    await clickFileMenuItem(p, 'Einstellungen…');
    expect(settingsStatusOf(p).textContent).toBe(
      `Bibliothek: korpus · 1 Symbole · importiert: ${new Date(200).toLocaleDateString('de-DE')}`
    );
    await clickFileMenuItem(p, 'Bibliothek…');
    const rows = Array.from(
      libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]')
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector('.library-row-date')?.textContent).toBe(
      new Date(200).toLocaleDateString('de-DE')
    );
  });

  it('date format (en): settings status `imported: <en-US>` + library list en-US', async () => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'en-US',
    });
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 200)],
      [],
      metaFor('korpus', 200, 1, 1, 0),
    );
    const p = await page();
    await flush();
    await clickFileMenuItem(p, 'Settings…');
    expect(settingsStatusOf(p).textContent).toBe(
      `Library: korpus · 1 symbol · imported: ${new Date(200).toLocaleDateString('en-US')}`
    );
    await clickFileMenuItem(p, 'Library…');
    const rows = Array.from(
      libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]')
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector('.library-row-date')?.textContent).toBe(
      new Date(200).toLocaleDateString('en-US')
    );
  });

  it('model counter (de): 1 symbol + 1 model → `Bibliothek: korpus · 1 Symbole · 1 Modelle` (status line + library window) (Task 32)', async () => {
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 100)],
      [
        {
          name: 'standard.dio',
          raw: '.model 1N4148 D (N=1)',
          source: 'korpus',
          importedAt: 100,
        },
      ],
      metaFor('korpus', 100, 2, 1, 1),
    );
    const p = await page();
    await flush();
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 1 Symbole · 1 Modelle');
    await clickFileMenuItem(p, 'Bibliothek…');
    expect(libStatusOf(p).textContent).toBe('Bibliothek: korpus · 1 Symbole · 1 Modelle');
  });

  it('model counter (de): 2 models → `2 Modelle`; settings status before the `importiert:` date (Task 32)', async () => {
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 100), storedEntry('cap', 'korpus', 200)],
      [
        {
          name: 'standard.dio',
          raw: '.model 1N4148 D (N=1)',
          source: 'korpus',
          importedAt: 100,
        },
        {
          name: 'mylib.sub',
          raw: '.subckt M A B\n.ends',
          source: 'korpus',
          importedAt: 100,
        },
      ],
      metaFor('korpus', 200, 4, 2, 2),
    );
    const p = await page();
    await flush();
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 2 Symbole · 2 Modelle');
    await clickFileMenuItem(p, 'Einstellungen…');
    expect(settingsStatusOf(p).textContent).toBe(
      `Bibliothek: korpus · 2 Symbole · 2 Modelle · importiert: ${new Date(200).toLocaleDateString('de-DE')}`
    );
  });

  it('plural (en): 1 model → `1 model` (library status) (Task 32)', async () => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'en-US',
    });
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 100)],
      [
        {
          name: 'standard.dio',
          raw: '.model 1N4148 D (N=1)',
          source: 'korpus',
          importedAt: 100,
        },
      ],
      metaFor('korpus', 100, 2, 1, 1),
    );
    const p = await page();
    await flush();
    expect(statusOf(p).textContent).toBe('Library: korpus · 1 symbol · 1 model');
    await clickFileMenuItem(p, 'Library…');
    expect(libStatusOf(p).textContent).toBe('Library: korpus · 1 symbol · 1 model');
  });

  it('plural (en): 2 models → `2 models` (library status) (Task 32)', async () => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'en-US',
    });
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 100)],
      [
        {
          name: 'standard.dio',
          raw: '.model 1N4148 D (N=1)',
          source: 'korpus',
          importedAt: 100,
        },
        {
          name: 'mylib.sub',
          raw: '.subckt M A B\n.ends',
          source: 'korpus',
          importedAt: 100,
        },
      ],
      metaFor('korpus', 100, 3, 1, 2),
    );
    const p = await page();
    await flush();
    expect(statusOf(p).textContent).toBe('Library: korpus · 1 symbol · 2 models');
  });
});

/* ------------------------------------------------------------------ *
 * Task 33: Simulation (`.op` analysis via `rgspice`, WASM `simulateOp`)
 * ------------------------------------------------------------------ */

describe('<app-root> since Task 33: simulation (.op analysis via rgspice)', () => {
  const prevIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;

  /** Library entry with pins + optional `SpiceLine` (keys lowercased). */
  function refSymbol(
    name: string,
    spiceLine: string | undefined,
    pins: Array<[number, number]>,
  ): StoredSymbol {
    return {
      name,
      raw: `// ${name}.asy (Raw)`,
      symbol: {
        version: '4',
        symbolType: 'CELL',
        properties: spiceLine === undefined ? {} : { SpiceLine: spiceLine },
        windows: [],
        graphics: [],
        texts: [],
        pins: pins.map(([x, y]) => ({ x, y, justification: 'NONE', offset: 0, properties: {} })),
      },
      source: 'korpus',
      importedAt: 100,
    };
  }

  /** Pre-seed the reference library (`res`/`volt` with pins + SpiceLine). */
  async function seedReferenceLibrary(): Promise<void> {
    await mergeLibrary(
      [
        refSymbol('res', 'R? 0 0 1k', [
          [0, 0],
          [50, 0],
        ]),
        refSymbol('volt', 'V? 0 0 5', [
          [0, 0],
          [0, 50],
        ]),
      ],
      [],
      metaFor('korpus', 100, 2, 2, 0),
    );
  }

  /**
   * Generator error state (Task 34): `res` symbol **without**
   * `SpiceLine` property + `res` instance **without** `InstName` →
   * synthesis path → `SpiceLine requires an InstName …`.
   */
  async function setupGeneratorError(): Promise<void> {
    await mergeLibrary(
      [
        refSymbol('res', undefined, [
          [0, 0],
          [50, 0],
        ]),
        refSymbol('volt', 'V? 0 0 5', [
          [0, 0],
          [0, 50],
        ]),
      ],
      [],
      metaFor('korpus', 100, 2, 2, 0),
    );
    simState.ast = {
      ...REFERENCE_AST,
      symbols: [
        REFERENCE_AST.symbols[0],
        { name: 'res', x: 100, y: 100, orientation: 'R0', attributes: {}, windows: [] },
      ],
    };
  }

  /** Load the current `simState.ast` as `.asc` (mock `parseAsc`).
   *  `waitForChanges` drains the rAF-queued re-render after the
   *  menus-prop rebuild (plain `flush()` does not drain rAF). */
  async function loadAst(p: SpecPage): Promise<void> {
    await loadFileOf(p)(fileLike('referenz.asc', 'inhalts-irrelevant (Mock)'));
    await p.waitForChanges();
    await flush();
  }

  /** Simulation window (Task 33, `data-sim`). */
  function simOverlayOf(p: SpecPage): OverlayEl {
    const overlay = shadowOf(p).querySelector<OverlayEl>('[data-sim]');
    if (overlay === null) throw new Error('simulation window (`data-sim`) not found');
    return overlay;
  }

  /** Simulation menu entry (the only `button.menu-item` in the panel). */
  function simEntryOf(p: SpecPage): HTMLButtonElement {
    const btn = menuPanelOf(p, 'simulate').querySelector<HTMLButtonElement>('button.menu-item');
    if (btn === null) throw Error('simulation menu entry not found');
    return btn;
  }

  /** DATAFLAG label texts of `[data-sim-labels]` (2026-12-06) — inside
   *  the `<ws-canvas>` viewport `<g>` (Task 45). */
  function simLabelTextsOf(p: SpecPage): string[] {
    const group = canvasShadowOf(p).querySelector('[data-sim-labels]');
    if (group === null) throw new Error('label layer (`[data-sim-labels]`) not found');
    return Array.from(group.querySelectorAll('text')).map((t) => t.textContent ?? '');
  }

  /** Hover hint (`[data-sim-hint]`, 2026-12-06). */
  function simHintOf(p: SpecPage): HTMLElement {
    const hint = shadowOf(p).querySelector<HTMLElement>('[data-sim-hint]');
    if (hint === null) throw new Error('hover hint (`[data-sim-hint]`) not found');
    return hint;
  }

  /** Sim run state inside the dialog (`.sim-run`, 2026-12-07). */
  function simRunOf(p: SpecPage): HTMLElement | null {
    return shadowOf(p).querySelector<HTMLElement>('.sim-run');
  }

  /** Live timer of the run state (`[data-sim-timer]`, 2026-12-07). */
  function simTimerOf(p: SpecPage): HTMLElement | null {
    return shadowOf(p).querySelector<HTMLElement>('[data-sim-timer]');
  }

  /** Duration line of the finished run (`[data-sim-duration]`). */
  function simDurationOf(p: SpecPage): HTMLElement | null {
    return shadowOf(p).querySelector<HTMLElement>('[data-sim-duration]');
  }

  /** „OK" footer button of the dialog (`[data-sim-ok]`, 2026-12-07). */
  function simOkOf(p: SpecPage): HTMLButtonElement {
    const btn = shadowOf(p).querySelector<HTMLButtonElement>('[data-sim-ok]');
    if (btn === null) throw new Error('"OK" button (`[data-sim-ok]`) not found');
    return btn;
  }

  /** „Copy result" footer button (`[data-sim-copy]`, 2026-12-12). */
  function simCopyOf(p: SpecPage): HTMLButtonElement {
    const btn = shadowOf(p).querySelector<HTMLButtonElement>('[data-sim-copy]');
    if (btn === null) throw new Error('"Copy result" button (`[data-sim-copy]`) not found');
    return btn;
  }

  /**
   * Stubs `navigator.clipboard.writeText` (jsdom has no clipboard) and
   * records the written text. `restore()` removes the stub again.
   */
  function stubClipboard(): { text: () => string; restore: () => void } {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: (text: string): Promise<void> => {
          written.push(text);
          return Promise.resolve();
        },
      },
      configurable: true,
      writable: true,
    });
    return {
      text: (): string => {
        if (written.length === 0) throw new Error('clipboard write not called');
        return written[written.length - 1];
      },
      restore: (): void => {
        Reflect.deleteProperty(navigator, 'clipboard');
      },
    };
  }

  /** Dispatches a pointer event on the n-th hit target of `[data-sim-hits]`
   *  (inside the `<ws-canvas>` viewport `<g>`, Task 45). */
  function hoverSimHit(p: SpecPage, index: number, type: 'pointermove' | 'pointerout'): void {
    const target = canvasShadowOf(p)
      .querySelector('[data-sim-hits]')!
      .querySelectorAll('line, circle')[index];
    if (target === undefined) throw new Error(`hit target ${index} not found`);
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 20, clientY: 20 }));
  }

  /** Start the simulation via the menu (title → entry). */
  async function runSimulation(p: SpecPage): Promise<void> {
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(100);
  }

  beforeAll((): void => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = idbFactory;
  });

  afterAll((): void => {
    (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDB;
  });

  beforeEach((): void => {
    idbFactory.reset();
    simState.ast = REFERENCE_AST;
    simState.result = REFERENCE_SIM_JSON;
    simState.error = undefined;
    simState.calls.length = 0;
    simState.progress.length = 0;
    simState.hold = null;
  });

  afterEach((): void => {
    Reflect.deleteProperty(navigator, 'language');
  });

  it('menu: title "Simulation" between "View" and "Help"; entry "Analyse starten" (Task 47 rename)', async () => {
    const p = await page();
    await flush();
    const titles = Array.from(menubarOf(p).querySelectorAll('.menu-title')).map(
      (b) => b.textContent?.trim()
    );
    expect(titles).toEqual(['Datei', 'Bearbeiten', 'Anzeige', 'Simulation', 'Hilfe']);
    expect(simEntryOf(p).textContent?.trim()).toBe('Analyse starten');
  });

  it('menu entry initially `disabled` (no schematic); active after `.asc` load', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    // Declarative state: the item carries the `disabled` attribute
    // (the mock DOM does not reflect a `disabled` property).
    expect(simEntryOf(p).hasAttribute('disabled')).toBe(true);
    await loadAst(p);
    expect(simEntryOf(p).hasAttribute('disabled')).toBe(false);
  });

  it('reference result (open dialog since 2026-12-07): no `[data-sim-table]`, duration line + "OK" visible; netlist `V1 1 0 5\nR1 1 0 1k\n.op` to rgspice', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const overlay = simOverlayOf(p);
    // Success keeps the dialog open (2026-12-07, User-Request) — with
    // the duration line and the „OK" button; no results table.
    expect(overlay.open).toBe(true);
    expect(overlay.querySelector('[data-sim-table]')).toBeNull();
    expect(overlay.querySelector('[data-sim-row]')).toBeNull();
    expect(simDurationOf(p)?.textContent).toMatch(/^Dauer: \d+,\d s$/);
    expect(simOkOf(p).hidden).toBe(false);
    // Netlist contract: generator output passed exactly to the run.
    expect(simState.calls).toEqual(['webspice\nV1 1 0 5\nR1 1 0 1k\n.op']);
  });

  it('success: operating-point report `[data-sim-report]` in the dialog — V/I lines from the result, heading "Operating Point", not red (user request 2026-12-07)', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const overlay = simOverlayOf(p);
    // The successful run shows the LTspice-style operating-point report
    // (one line per waveform, rgspice order, names capitalized) under
    // the duration line — replacing the earlier netlist box (which is
    // gone: `[data-sim-netlist]` no longer exists).
    const pre = overlay.querySelector('[data-sim-report]');
    expect(pre).not.toBeNull();
    expect(pre?.textContent).toBe(
      [
        'V(1): 5.001 voltage',
        'V(0): 0 voltage',
        'I(R1): 0.005 device_current',
        'I(V1): -0.005 device_current',
      ].join('\n'),
    );
    expect(
      pre?.closest('section')?.querySelector('h3')?.textContent,
    ).toBe('Operating Point');
    expect(overlay.querySelector('[data-sim-netlist]')).toBeNull();
    // Not red: the report is no error block.
    expect(overlay.querySelector('.sim-error')).toBeNull();
    expect(pre?.classList.contains('sim-error')).toBe(false);
  });

  it('DATAFLAG plan labels (2026-12-06): `???` before the run, value with ` V` suffix after; anchor per wire direction', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    // Label layer exists in the viewport `<g>`, one `???` per DATAFLAG.
    expect(simLabelTextsOf(p)).toEqual(['???']);
    // Anchor (2026-12-06, User-Request): the wire at (100, 120) is
    // vertical → `middle` (docs „Label-Ausrichtung").
    const label = canvasShadowOf(p)
      .querySelector('[data-sim-labels]')!
      .querySelector('text')!;
    expect(label.getAttribute('text-anchor')).toBe('middle');
    await runSimulation(p);
    // Net `1` at (100, 120): v(1) = 5.001 → round(50.01)/10 = 5 → `5 V`.
    expect(simLabelTextsOf(p)).toEqual(['5 V']);
    // Success keeps the dialog open (2026-12-07: Dauer + „OK").
    expect(simOverlayOf(p).open).toBe(true);
  });

  it('DATAFLAG in the middle of a wire (bugfix 2026-12-07): label gets the segment net → value after the run', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    // (100, 130) lies in the middle of the wire (100,100)–(100,150), on
    // no FLAG point (before the bugfix: isolated auto-name → `???`).
    simState.ast = {
      ...REFERENCE_AST,
      extras: ['DATAFLAG 100 130 "round($*10)/10"'],
    };
    await loadAst(p);
    await runSimulation(p);
    // Wire-Endpunkt (100,100) → Netz `1` (FLAG (100,120) per
    // `pointOnWire` geattached): v(1) = 5.001 → `5 V`.
    expect(simLabelTextsOf(p)).toEqual(['5 V']);
  });

  it('AST without `extras` (`?? []` guard): empty label layer, run without exception', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    simState.ast = { ...REFERENCE_AST };
    // Older payloads may lack `extras` entirely.
    delete (simState.ast as Partial<Schematic>).extras;
    await loadAst(p);
    expect(simLabelTextsOf(p)).toEqual([]);
    await runSimulation(p);
    expect(simLabelTextsOf(p)).toEqual([]);
    expect(simOverlayOf(p).open).toBe(true);
  });

  it('sim dialog running state (2026-12-07): busy text + live timer + bar while running; end → duration + "OK", running state gone', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    expect(simOverlayOf(p).open).toBe(false);
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    // `openSimRun()` runs synchronously before the first `await`.
    expect(simOverlayOf(p).open).toBe(true);
    const run = simRunOf(p);
    expect(run).not.toBeNull();
    expect(run?.querySelector('.sim-busy-text')?.textContent).toBe('rechne …');
    expect(run?.querySelector('.sim-busy-bar-fill')).not.toBeNull();
    expect(simTimerOf(p)?.textContent).toMatch(/^\d+,\d s$/);
    // „OK" stays hidden while the run is going.
    expect(simOkOf(p).hidden).toBe(true);
    await flush(100);
    // Run end: running state replaced by the duration line + „OK".
    expect(simRunOf(p)).toBeNull();
    expect(simDurationOf(p)?.textContent).toMatch(/^Dauer: \d+,\d s$/);
    expect(simOkOf(p).hidden).toBe(false);
    // The dialog itself stays open (User-Request).
    expect(simOverlayOf(p).open).toBe(true);
  });

  it('timer tick (2026-12-07): during a run (mock `hold` ~300 ms) `[data-sim-timer]` counts past `0,0 s`', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    simState.hold = { promise, release };
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    // The run is held in `simulateOpProgress` — the 100 ms interval
    // gets at least two ticks within ~300 ms.
    await flush(300);
    const timer = simTimerOf(p);
    expect(timer).not.toBeNull();
    const seconds = Number.parseFloat(
      (timer?.textContent ?? '0,0').replace(',', '.'),
    );
    expect(seconds).toBeGreaterThanOrEqual(0.2);
    release();
    await flush(100);
    // End: timer gone, final duration shown, interval stopped.
    expect(simTimerOf(p)).toBeNull();
    expect(simDurationOf(p)?.textContent).toMatch(/^Dauer: \d+,\d s$/);
  });

  it('close during the run (2026-12-07): ✕ → the dialog stays closed at the end; a new run opens it again', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    simState.hold = { promise, release };
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(10);
    expect(simOverlayOf(p).open).toBe(true);
    // Dismiss mid-run (✕): `closeSim` marks the dialog dismissed.
    closeXOf(simOverlayOf(p)).click();
    await flush();
    expect(simOverlayOf(p).open).toBe(false);
    release();
    await flush(100);
    // The run end does not re-open the dismissed dialog.
    expect(simOverlayOf(p).open).toBe(false);
    // A new run opens it again (dismiss flag cleared).
    simState.hold = null;
    await runSimulation(p);
    expect(simOverlayOf(p).open).toBe(true);
    expect(simDurationOf(p)).not.toBeNull();
  });

  it('hover hints (2026-12-06): hit layer with `data-net`; no result → no hint, then `v(1) = 5.001 V`', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    // Hit layer: one line per wire + one circle per FLAG (3 + 2 = 5).
    const hits = canvasShadowOf(p).querySelector('[data-sim-hits]');
    expect(hits).not.toBeNull();
    expect(hits!.querySelectorAll('line')).toHaveLength(3);
    expect(hits!.querySelectorAll('circle')).toHaveLength(2);
    // First wire (100,100)→(100,150) carries FLAG `1` → net `1`.
    expect(hits!.querySelectorAll('line')[0].getAttribute('data-net')).toBe('1');
    // Without a result: no hint (hidden), also on hover.
    expect(simHintOf(p).hidden).toBe(true);
    hoverSimHit(p, 0, 'pointermove');
    expect(simHintOf(p).hidden).toBe(true);
    await runSimulation(p);
    hoverSimHit(p, 0, 'pointermove');
    const hint = simHintOf(p);
    expect(hint.hidden).toBe(false);
    expect(hint.querySelector('.sim-hint-net')?.textContent).toBe('1');
    expect(hint.querySelector('.sim-hint-value')?.textContent).toBe('v(1) = 5.001 V');
    // Pointer-out hides the hint again.
    hoverSimHit(p, 0, 'pointerout');
    expect(simHintOf(p).hidden).toBe(true);
  });

  it('synthesis (Task 34): `res` without SpiceLine (InstName + Value attribute) → netlist `V1 1 0 5` + `R1 1 0 2k` to rgspice', async () => {
    await mergeLibrary(
      [
        refSymbol('res', undefined, [
          [0, 0],
          [50, 0],
        ]),
        refSymbol('volt', 'V? 0 0 5', [
          [0, 0],
          [0, 50],
        ]),
      ],
      [],
      metaFor('korpus', 100, 2, 2, 0),
    );
    simState.ast = {
      ...REFERENCE_AST,
      symbols: [
        REFERENCE_AST.symbols[0],
        {
          name: 'res',
          x: 100,
          y: 100,
          orientation: 'R0',
          attributes: { InstName: 'R1', Value: '2k' },
          windows: [],
        },
      ],
    };
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    // Netlist contract: synthesized line passed exactly to the run.
    expect(simState.calls).toEqual(['webspice\nV1 1 0 5\nR1 1 0 2k\n.op']);
    // Success keeps the dialog open (2026-12-07: Dauer + „OK").
    expect(simOverlayOf(p).open).toBe(true);
  });

  it('warnings (2026-12-06): section "Warnings" in the (open) dialog — one line per entry, no table, duration above', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    simState.result = JSON.stringify({
      title: null,
      times: [0],
      waveforms: [{ name: 'v(1)', points: [5] }],
      warnings: ['erste Warnung', 'zweite Warnung'],
    });
    await runSimulation(p);
    // The dialog is open (run start, 2026-12-07) with the warnings section.
    expect(simOverlayOf(p).open).toBe(true);
    expect(simOverlayOf(p).querySelector('[data-sim-table]')).toBeNull();
    const warnings = simOverlayOf(p).querySelector<HTMLElement>('[data-sim-warnings]')!;
    expect(warnings.hidden).toBe(false);
    expect(warnings.querySelector('h3')?.textContent).toBe('Warnungen');
    const items = Array.from(warnings.querySelectorAll('li')).map((li) => li.textContent);
    expect(items).toEqual(['erste Warnung', 'zweite Warnung']);
    // Duration line sits above the warnings section (2026-12-07): first
    // child of the dialog body.
    expect(
      simOverlayOf(p)
        .querySelector('[data-sim-body]')
        ?.firstElementChild?.matches('[data-sim-duration]'),
    ).toBe(true);
  });

  it('generator error (missing InstName in synthesis) → error block "Netlist errors (1)" with error list in the window, no exception', async () => {
    await setupGeneratorError();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const overlay = simOverlayOf(p);
    expect(overlay.open).toBe(true);
    const block = overlay.querySelector('[data-sim-error]');
    expect(block?.querySelector('h3')?.textContent).toBe('Netlist-Fehler (1)');
    const lines = Array.from(
      block?.querySelectorAll('[data-sim-errors] li[data-sim-error-line]') ?? [],
    ).map((li) => li.textContent);
    expect(lines).toEqual(['SpiceLine requires an InstName for instance (symbol "res")']);
    expect(overlay.querySelector('[data-sim-table]')).toBeNull();
    expect(simState.calls).toHaveLength(0); // no WASM call on generator error
  });

  it('rgspice error: fail-fast single string shown verbatim (starts with `simulation: …`, Task 50)', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    simState.error = "simulation: no analysis specified — only '.op' is supported";
    await runSimulation(p);
    const overlay = simOverlayOf(p);
    expect(overlay.open).toBe(true);
    expect(overlay.querySelector('[data-sim-error]')?.textContent).toBe(
      "simulation: no analysis specified — only '.op' is supported"
    );
    expect(overlay.querySelector('[data-sim-errors]')).toBeNull();
    expect(overlay.querySelector('[data-sim-table]')).toBeNull();
    expect(simState.calls).toHaveLength(1); // netlist went to the run
  });

  it('fail-fast (Task 50): the Task-40 multi-error path is gone — a non-string throw becomes one single block, no error list', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    // A non-string throw (e.g. an accidental array) is stringified —
    // the run path no longer distinguishes arrays (`Array.isArray` gone).
    simState.error = String([
      "simulation: invalid value '320V' (line 510)",
      "simulation: unknown subcircuit 'pot_log'",
    ]) as unknown as string;
    await runSimulation(p);
    const overlay = simOverlayOf(p);
    expect(overlay.open).toBe(true);
    const block = overlay.querySelector('[data-sim-error]');
    expect(block?.textContent).toBe(
      "simulation: invalid value '320V' (line 510),simulation: unknown subcircuit 'pot_log'"
    );
    expect(overlay.querySelector('[data-sim-errors]')).toBeNull();
    expect(overlay.querySelector('[data-sim-table]')).toBeNull();
    expect(simState.calls).toHaveLength(1); // netlist went to the WASM call
  });

  it('hygiene (2026-12-07): after a failed run a successful run cleans up the dialog body (no stale `[data-sim-error]`; only duration line)', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    // 1st run: rgspice error (fail-fast, Task 50) → error block.
    simState.error = 'simulation: erster Fehler';
    await runSimulation(p);
    expect(simOverlayOf(p).open).toBe(true);
    expect(simOverlayOf(p).querySelector('[data-sim-error]')).not.toBeNull();
    // 2nd run: success without warnings → dialog stays open, body only
    //    from the duration line (no error block, no running state).
    simState.error = undefined;
    await runSimulation(p);
    expect(simOverlayOf(p).open).toBe(true);
    expect(simOverlayOf(p).querySelector('[data-sim-error]')).toBeNull();
    expect(simRunOf(p)).toBeNull();
    expect(simDurationOf(p)).not.toBeNull();
  });

  it('generator error (Task 39): all errors as a list (heading "Netlist errors (2)", one line per error, AST order)', async () => {
    // Library: `res` without `SpiceLine` (synthesis path), `volt` with SpiceLine.
    await mergeLibrary(
      [
        refSymbol('res', undefined, [
          [0, 0],
          [50, 0],
        ]),
        refSymbol('volt', 'V? 0 0 5', [
          [0, 0],
          [0, 50],
        ]),
      ],
      [],
      metaFor('korpus', 100, 2, 2, 0),
    );
    simState.ast = {
      ...REFERENCE_AST,
      symbols: [
        REFERENCE_AST.symbols[0], // volt V1 (valid)
        { name: 'res', x: 100, y: 100, orientation: 'R0', attributes: {}, windows: [] },
        { name: 'foo', x: 200, y: 100, orientation: 'R0', attributes: { InstName: 'F1' }, windows: [] },
      ],
    };
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const overlay = simOverlayOf(p);
    expect(overlay.open).toBe(true);
    const block = overlay.querySelector('[data-sim-error]');
    expect(block?.querySelector('h3')?.textContent).toBe('Netlist-Fehler (2)');
    const lines = Array.from(
      block?.querySelectorAll('[data-sim-errors] li[data-sim-error-line]') ?? [],
    ).map((li) => li.textContent);
    expect(lines).toEqual([
      'SpiceLine requires an InstName for instance (symbol "res")',
      'unresolved symbol "foo" (instance "F1")',
    ]);
    expect(overlay.querySelector('[data-sim-table]')).toBeNull();
    expect(simState.calls).toHaveLength(0); // no WASM call on generator error
  });

  it('i18n (en, Task 39): heading "Netlist errors (2)" with all error lines', async () => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'en-US',
    });
    await mergeLibrary(
      [
        refSymbol('res', undefined, [
          [0, 0],
          [50, 0],
        ]),
        refSymbol('volt', 'V? 0 0 5', [
          [0, 0],
          [0, 50],
        ]),
      ],
      [],
      metaFor('korpus', 100, 2, 2, 0),
    );
    simState.ast = {
      ...REFERENCE_AST,
      symbols: [
        REFERENCE_AST.symbols[0], // volt V1 (valid)
        { name: 'res', x: 100, y: 100, orientation: 'R0', attributes: {}, windows: [] },
        { name: 'foo', x: 200, y: 100, orientation: 'R0', attributes: { InstName: 'F1' }, windows: [] },
      ],
    };
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const overlay = simOverlayOf(p);
    const block = overlay.querySelector('[data-sim-error]');
    expect(block?.querySelector('h3')?.textContent).toBe('Netlist errors (2)');
    const lines = Array.from(
      block?.querySelectorAll('[data-sim-errors] li[data-sim-error-line]') ?? [],
    ).map((li) => li.textContent);
    expect(lines).toEqual([
      'SpiceLine requires an InstName for instance (symbol "res")',
      'unresolved symbol "foo" (instance "F1")',
    ]);
    expect(simState.calls).toHaveLength(0);
  });

  it('close via ✕, via footer "OK" and via Escape (Escape chain: topmost window = simulation dialog)', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    // ✕
    await runSimulation(p);
    expect(simOverlayOf(p).open).toBe(true);
    closeXOf(simOverlayOf(p)).click();
    await flush();
    expect(simOverlayOf(p).open).toBe(false);
    // Footer "OK" (2026-12-07: replaces "Close")
    await runSimulation(p);
    buttonIn(simOverlayOf(p), 'OK').click();
    await flush();
    expect(simOverlayOf(p).open).toBe(false);
    // Escape: simulation over library → Escape closes the simulation first.
    await openLibraryViaMenu(p);
    await runSimulation(p);
    pressEscape();
    await flush();
    expect(simOverlayOf(p).open).toBe(false);
    expect(libWindowOf(p).open).toBe(true);
    // The second Escape then closes the library.
    pressEscape();
    await flush();
    expect(libWindowOf(p).open).toBe(false);
  });

  it('i18n (en): title "Simulate"/"Run analysis", window title "Analysis", "OK", "Warnings", "Netlist errors (N)", "Duration: X.X s"', async () => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'en-US',
    });
    await setupGeneratorError();
    const p = await page();
    await flush();
    const titles = Array.from(menubarOf(p).querySelectorAll('.menu-title')).map(
      (b) => b.textContent?.trim()
    );
    expect(titles).toEqual(['File', 'Edit', 'View', 'Simulate', 'Help']);
    expect(simEntryOf(p).textContent?.trim()).toBe('Run analysis');
    await loadAst(p);
    await runSimulation(p);
    const overlay = simOverlayOf(p);
    expect(overlay.shadowRoot!.querySelector('.dialog-title')?.textContent).toBe('Analysis');
    const block = overlay.querySelector('[data-sim-error]');
    expect(block?.querySelector('h3')?.textContent).toBe('Netlist errors (1)');
    const lines = Array.from(
      block?.querySelectorAll('[data-sim-errors] li[data-sim-error-line]') ?? [],
    ).map((li) => li.textContent);
    expect(lines).toEqual(['SpiceLine requires an InstName for instance (symbol "res")']);
    expect(buttonIn(overlay, 'OK').tagName.toLowerCase()).toBe('ws-button');
    // en duration format: dot as decimal separator (2026-12-07).
    expect(simDurationOf(p)?.textContent).toMatch(/^Duration: \d+\.\d s$/);
    closeXOf(overlay).click();
    await flush();
    expect(overlay.open).toBe(false);
    // Success run: „Warnings" heading (en). The viewer caches `this.ast`
    // from the first `loadAst` (generator-error AST) → reload after the swap.
    simState.ast = REFERENCE_AST;
    simState.result = JSON.stringify({
      title: null,
      times: [0],
      waveforms: [{ name: 'v(1)', points: [5] }],
      warnings: ['some warning'],
    });
    await loadAst(p);
    await runSimulation(p);
    expect(simOverlayOf(p).querySelector('[data-sim-warnings] h3')?.textContent).toBe('Warnings');
  });

  it('refresh (symbol-map change, Task 45): sim layers re-created in the canvas viewport `<g>`, transform preserved', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    // Zoom via the canvas public method (View menu delegates to it):
    // k = 1.25, transform on the viewport `<g>`.
    const canvasHost = shadowOf(p).querySelector('ws-canvas') as HTMLElement & {
      zoomIn(): Promise<void>;
    };
    await canvasHost.zoomIn();
    const vp = canvasShadowOf(p).querySelector('g.viewport')!;
    const transformBefore = vp.getAttribute('transform');
    expect(transformBefore).not.toBeNull();
    expect(simLabelTextsOf(p)).toEqual(['???']);
    // Refresh: re-render with the current symbol map (no `ast` change)
    // + rebuild of the sim layers.
    await (
      p.rootInstance as unknown as { refreshSchematic(): Promise<void> }
    ).refreshSchematic();
    // Fresh viewport `<g>`, but the transform is preserved (`requestRender`).
    const vp2 = canvasShadowOf(p).querySelector('g.viewport')!;
    expect(vp2).not.toBe(vp);
    expect(vp2.getAttribute('transform')).toBe(transformBefore);
    // Sim layers re-created inside the new viewport `<g>`.
    expect(vp2.querySelector('[data-sim-labels]')).not.toBeNull();
    expect(vp2.querySelector('[data-sim-hits]')).not.toBeNull();
    expect(simLabelTextsOf(p)).toEqual(['???']);
  });

  /* ---- Task 47/48: `.tran` flow + plot pane (`[data-plot-pane]`) ---- */

  /** Plot pane (Task 48, `[data-plot-pane]` — split pane, no dialog). */
  function plotPaneOf(p: SpecPage): HTMLElement {
    const el = shadowOf(p).querySelector<HTMLElement>('[data-plot-pane]');
    if (el === null) throw new Error('plot pane (`[data-plot-pane]`) not found');
    return el;
  }

  /** Curve names of the plot pane (Task 48; `polyline[data-curve]`). */
  function plotCurvesOf(p: SpecPage): string[] {
    const svg = plotPaneOf(p).querySelector<SVGSVGElement>('[data-plot-svg]');
    if (svg === null) throw new Error('plot SVG (`[data-plot-svg]`) not found');
    return Array.from(svg.querySelectorAll('polyline[data-curve]')).map(
      (curve) => curve.getAttribute('data-curve') ?? ''
    );
  }

  /** Click on a hit-layer target (Task 48: net selection in the plot). */
  function clickSimHit(p: SpecPage, net: string): void {
    const hits = canvasShadowOf(p).querySelector('[data-sim-hits]');
    if (hits === null) throw new Error('hit layer (`[data-sim-hits]`) not found');
    const target = hits.querySelector(`[data-net="${net}"]`);
    if (target === null) throw new Error(`hit target for net ${net} not found`);
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }

  /** Schematic declaring a transient analysis (`!.tran 0 1m` TEXT). */
  const TRAN_AST: Schematic = {
    ...REFERENCE_AST,
    texts: [
      { x: 10, y: 10, align: 'Center', size: -1, is_command: true, text: '.tran 0 1m' },
    ],
  };

  /** `.tran` result (multi-sample; Task 47 contract: `times` per sample).
   *  `v(1)` ends at 2.501 → DATAFLAG `round($*10)/10` → `2.5 V`. */
  const TRAN_SIM_JSON = JSON.stringify({
    title: null,
    times: [0, 0.0005, 0.001],
    waveforms: [
      { name: 'v(1)', points: [5, 4.2, 2.501] },
      { name: 'v(0)', points: [0, 0, 0] },
    ],
    warnings: [],
  });

  it('.tran flow (Task 47/48): netlist keeps `.tran` (no `.op`), plot pane opens EMPTY (click hint), simulation dialog stays open with duration + OK, no report', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    // Netlist contract: title line + `.tran` passes through, no `.op` appended.
    expect(simState.calls).toEqual(['webspice\nV1 1 0 5\nR1 1 0 1k\n.tran 0 1m']);
    // Plot pane (split pane — parallel to the schematic, no dialog).
    expect(plotPaneOf(p).hidden).toBe(false);
    // Empty: click hint (i18n `plotHint`), no curves until a net click.
    expect(plotCurvesOf(p)).toEqual([]);
    const svg = plotPaneOf(p).querySelector<SVGSVGElement>('[data-plot-svg]');
    expect(svg!.querySelector('[data-plot-empty]')?.textContent).toBe(
      'Netz in der Skematik anklicken'
    );
    // Simulation dialog stays open with duration + OK.
    expect(simOverlayOf(p).open).toBe(true);
    expect(simDurationOf(p)).not.toBeNull();
    expect(simOkOf(p).hidden).toBe(false);
    // The operating-point report is `.op`-specific → not in the dialog.
    expect(simOverlayOf(p).querySelector('[data-sim-report]')).toBeNull();
    // Pane title (de, `plotTitle`).
    expect(
      plotPaneOf(p).querySelector('.plot-pane-title')?.textContent?.trim()
    ).toBe('Transientanalyse');
  });

  it('progress (Task 50): `.tran` samples switch the running state to simulated time — determinate bar (inline width) + `t = …` text, wall clock stops', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    // rgspice R22 contract: first sample at t = 0, then throttled ones.
    simState.progress = [
      { time: 0, tstop: 1e-3, points: 0 },
      { time: 5e-4, tstop: 1e-3, points: 500 },
    ];
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    simState.hold = { promise, release };
    const p = await page();
    await flush();
    await loadAst(p);
    // Start the run via the menu (held, so the running state persists).
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(50);
    // The last sample won: simulated time in the timer span (de locale:
    // decimal comma, unit scaled from `Tstop` = 1 ms).
    expect(simTimerOf(p)?.textContent).toBe('t = 0,5 / 1 ms');
    // Bar fill is determinate with the inline width `time / tstop`.
    const fill = shadowOf(p).querySelector<HTMLElement>('.sim-busy-bar-fill');
    expect(fill).not.toBeNull();
    expect(fill!.classList.contains('sim-busy-bar-fill--determinate')).toBe(
      true
    );
    expect(fill!.style.width).toBe('50%');
    // The wall clock stopped: the text does not change over ticks.
    await flush(200);
    expect(simTimerOf(p)?.textContent).toBe('t = 0,5 / 1 ms');
    release();
    await flush(100);
    expect(simDurationOf(p)).not.toBeNull();
  });

  it('progress (Task 50): unit scaling from `Tstop` (ns below 1 µs) and reset on the next run (`.op` → wall clock + indeterminate again)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    simState.progress = [{ time: 4e-9, tstop: 8e-9, points: 3 }];
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    simState.hold = { promise, release };
    const p = await page();
    await flush();
    await loadAst(p);
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(50);
    // `Tstop` = 8 ns → ns unit (below the 1 µs threshold).
    expect(simTimerOf(p)?.textContent).toBe('t = 4 / 8 ns');
    expect(
      shadowOf(p)
        .querySelector<HTMLElement>('.sim-busy-bar-fill')!
        .style.width
    ).toBe('50%');
    release();
    await flush(100);
    // Second run without samples (`.op`-style): the running state resets
    // to wall clock + indeterminate bar (`simProgressActive` reset).
    simState.progress = [];
    simState.ast = REFERENCE_AST;
    simState.result = REFERENCE_SIM_JSON;
    let release2!: () => void;
    const promise2 = new Promise<void>((resolve) => {
      release2 = resolve;
    });
    simState.hold = { promise: promise2, release: release2 };
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(150);
    const fill = shadowOf(p).querySelector<HTMLElement>('.sim-busy-bar-fill');
    expect(
      fill!.classList.contains('sim-busy-bar-fill--determinate')
    ).toBe(false);
    expect(fill!.style.width).toBe('');
    expect(simTimerOf(p)?.textContent).toMatch(/^\d+,\d s$/);
    release2();
    await flush(100);
  });

  it('plot pane (Task 48): net click adds the curve, re-click removes it (toggle); ✕ closes, a net click re-opens', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    // Click wire net `1` → curve v(1) + legend entry.
    clickSimHit(p, '1');
    expect(plotCurvesOf(p)).toEqual(['v(1)']);
    const svg = plotPaneOf(p).querySelector<SVGSVGElement>('[data-plot-svg]')!;
    expect(
      Array.from(svg.querySelectorAll('[data-plot-legend] text')).map(
        (t) => t.textContent
      )
    ).toEqual(['v(1)']);
    // Click FLAG net `0` → second curve (shared y scale).
    clickSimHit(p, '0');
    expect(plotCurvesOf(p)).toEqual(['v(1)', 'v(0)']);
    // Toggle: re-click net `1` removes its curve again.
    clickSimHit(p, '1');
    expect(plotCurvesOf(p)).toEqual(['v(0)']);
    // ✕ (top right) closes the pane.
    plotPaneOf(p).querySelector<HTMLButtonElement>('[data-plot-close]')!.click();
    await flush();
    expect(plotPaneOf(p).hidden).toBe(true);
    // A net click re-opens the pane (`.tran` result present): the
    // selection kept v(0); adding v(1) → both curves (result order).
    clickSimHit(p, '1');
    await flush();
    expect(plotPaneOf(p).hidden).toBe(false);
    expect(plotCurvesOf(p)).toEqual(['v(1)', 'v(0)']);
  });

  it('plot pane: legend entry click removes the curve (2026-12-12); last removal re-shows the hint; clicks outside entries are a no-op', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    clickSimHit(p, '1');
    clickSimHit(p, '0');
    expect(plotCurvesOf(p)).toEqual(['v(1)', 'v(0)']);
    const svg = plotPaneOf(p).querySelector<SVGSVGElement>('[data-plot-svg]')!;
    const clickLegend = (curve: string): void => {
      const entry = svg.querySelector(
        `[data-legend-entry][data-curve="${curve}"]`
      );
      if (entry === null) throw new Error(`legend entry ${curve} not found`);
      entry.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    // Legend entry click removes the curve (same toggle as the net
    // re-click on the schematic).
    clickLegend('v(1)');
    expect(plotCurvesOf(p)).toEqual(['v(0)']);
    // Re-clicking net `1` in the schematic re-adds it.
    clickSimHit(p, '1');
    expect(plotCurvesOf(p)).toEqual(['v(1)', 'v(0)']);
    // Removing the last curve via the legend: pane stays open, the
    // click hint re-appears.
    clickLegend('v(0)');
    clickLegend('v(1)');
    expect(plotCurvesOf(p)).toEqual([]);
    expect(plotPaneOf(p).hidden).toBe(false);
    expect(svg.querySelector('[data-plot-empty]')).not.toBeNull();
    // Clicks elsewhere in the plot SVG do nothing.
    svg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(plotCurvesOf(p)).toEqual([]);
    expect(svg.querySelector('[data-plot-empty]')).not.toBeNull();
  });

  it('plot pane (Task 48): `.op` flow — pane stays closed, net clicks do nothing; a new run resets the pane (closed + selection cleared)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    clickSimHit(p, '1');
    expect(plotCurvesOf(p)).toEqual(['v(1)']);
    // `.op` flow (reference AST: no analysis declared → `.op` appended):
    // report in the dialog, pane stays closed, net clicks do nothing.
    simState.ast = REFERENCE_AST;
    simState.result = REFERENCE_SIM_JSON;
    await loadAst(p);
    await runSimulation(p);
    expect(simOverlayOf(p).querySelector('[data-sim-report]')).not.toBeNull();
    expect(plotPaneOf(p).hidden).toBe(true);
    // Net click without a `.tran` result: nothing happens (the hidden
    // pane may still hold the previous run's SVG — it re-renders when
    // the pane opens).
    clickSimHit(p, '1');
    expect(plotPaneOf(p).hidden).toBe(true);
    // Next `.tran` run: pane opens empty again (selection was cleared).
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    await loadAst(p);
    await runSimulation(p);
    expect(plotPaneOf(p).hidden).toBe(false);
    expect(plotCurvesOf(p)).toEqual([]);
  });

  it('.tran DATAFLAG label (Task 47): the **last** sample of the multi-sample result (`2.5 V`, not the first)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    // Net `1` at (100, 120): last v(1) sample 2.501 → round(25.01)/10 = 2.5.
    expect(simLabelTextsOf(p)).toEqual(['2.5 V']);
    expect(plotPaneOf(p).hidden).toBe(false);
  });

  it('Escape chain (Task 48): the plot pane left the chain — the first Escape closes the simulation dialog, the pane stays', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    expect(plotPaneOf(p).hidden).toBe(false);
    expect(simOverlayOf(p).open).toBe(true);
    pressEscape();
    await flush();
    expect(simOverlayOf(p).open).toBe(false);
    expect(plotPaneOf(p).hidden).toBe(false);
  });

  it('copy result (2026-12-12): `.op` success shows `[data-sim-copy]`; the click copies the report text and the label becomes „Kopiert"', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const copy = simCopyOf(p);
    expect(copy.hidden).toBe(false);
    const clip = stubClipboard();
    copy.click();
    await flush(10);
    // The clipboard receives the operating-point report text (same
    // content as `[data-sim-report]`).
    expect(clip.text()).toBe(
      [
        'V(1): 5.001 voltage',
        'V(0): 0 voltage',
        'I(R1): 0.005 device_current',
        'I(V1): -0.005 device_current',
      ].join('\n'),
    );
    expect(copy.textContent).toBe('Kopiert');
    clip.restore();
  });

  it('copy result (2026-12-12): `.tran` success copies the waveforms as CSV (header + one row per sample)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const copy = simCopyOf(p);
    expect(copy.hidden).toBe(false);
    const clip = stubClipboard();
    copy.click();
    await flush(10);
    expect(clip.text()).toBe(
      ['time,v(1),v(0)', '0,5,0', '0.0005,4.2,0', '0.001,2.501,0'].join('\n'),
    );
    clip.restore();
  });

  it('copy result (2026-12-12): hidden while the run is going and after an error; a following successful run shows it again', async () => {
    await seedReferenceLibrary();
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    simState.hold = { promise, release };
    const p = await page();
    await flush();
    await loadAst(p);
    // Running state: the button is hidden until the result exists.
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(50);
    expect(simCopyOf(p).hidden).toBe(true);
    release();
    await flush(100);
    // Error run: no result → the button stays hidden.
    simState.hold = null;
    simState.error = 'simulation: erster Fehler';
    await runSimulation(p);
    expect(simOverlayOf(p).querySelector('[data-sim-error]')).not.toBeNull();
    expect(simCopyOf(p).hidden).toBe(true);
    // Successful run afterwards: the button returns.
    simState.error = undefined;
    await runSimulation(p);
    expect(simCopyOf(p).hidden).toBe(false);
  });
});

/* ==================================================================== *
 * Task 36: Import/Export UX (progress bar during directory
 * import, Settings „Verzeichnis…" → wizard, export window with
 * categories; docs „Required test cases" → „Ab Task 36")
 * ==================================================================== *
 *
 * Standalone block: same fake-IDB/picker-shim infrastructure
 * as the Task-25/Task-27 blocks (one `beforeAll`/`afterAll` each, because
 * the previous blocks tear down their shim states again in `afterAll`).
 * jsdom has no `URL.createObjectURL`/`revokeObjectURL`
 * → installed for the whole block (the other blocks do not use it).
 */

/** Export window overlay (Task 36, `[data-export]`). */
function exportOf(p: SpecPage): OverlayEl {
  const el = shadowOf(p).querySelector<OverlayEl>('[data-export]');
  if (el === null) throw new Error('export window (`[data-export]`) not found');
  return el;
}

/** Export category list (Task 36, `[data-export-list]`). */
function exportListOf(p: SpecPage): HTMLElement {
  const el = shadowOf(p).querySelector<HTMLElement>('[data-export-list]');
  if (el === null) throw new Error('export list (`[data-export-list]`) not found');
  return el;
}

/** „Exportieren" (Task 36, `[data-export-run]`). */
function exportRunBtnOf(p: SpecPage): HTMLButtonElement {
  const el = shadowOf(p).querySelector<HTMLButtonElement>('[data-export-run]');
  if (el === null) throw new Error('"Export" button (`[data-export-run]`) not found');
  return el;
}

/** Checkbox of the export group `key` (Task 36, `[data-export-check]`). */
function exportCheckOf(p: SpecPage, key: string): HTMLInputElement {
  const el = exportListOf(p).querySelector<HTMLInputElement>(`[data-export-check="${key}"]`);
  if (el === null) throw new Error(`export checkbox of group "${key}" not found`);
  return el;
}

/** Wizard progress bar (Task 36, `[data-wizard-progress]`). */
function wizardProgressBarOf(p: SpecPage): HTMLElement {
  const el = wizardOf(p).querySelector<HTMLElement>('[data-wizard-progress]');
  if (el === null) throw new Error('progress bar (`[data-wizard-progress]`) not found');
  return el;
}

/**
 * File handle with a blockable `arrayBuffer()` (Task 36: hold a running
 * directory import at one file); `release()` resolves the
 * bytes (like a slow disk).
 */
function gatedFileHandle(
  name: string,
  content: string,
): { handle: FileHandleFake; release: () => void } {
  const bytes = new TextEncoder().encode(content);
  let releaseBuf: (buf: ArrayBuffer) => void = (): void => {};
  const pending = new Promise<ArrayBuffer>((resolve) => {
    releaseBuf = resolve;
  });
  return {
    handle: {
      kind: 'file',
      name,
      getFile: async (): Promise<File> =>
        ({
          name,
          arrayBuffer: (): Promise<ArrayBuffer> => pending,
        } as unknown as File),
    },
    release: (): void => {
      releaseBuf(bytes.slice().buffer);
    },
  };
}

/** Open Settings via the File menu. */
async function openSettings(p: SpecPage): Promise<void> {
  menuTitleOf(p, 'file').click();
  await flush();
  buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
  await flush();
}

describe('<app-root> since Task 36: import/export UX (progress + export window)', () => {
  const win = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  const prevIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  const winProto = Object.getPrototypeOf(win) as object as Record<string, unknown>;
  const prevProtoPick = winProto.showDirectoryPicker;
  const spies: Array<jest.SpyInstance> = [];
  /** Export blob captured by the `URL.createObjectURL` stub. */
  let lastBlob: Blob | null = null;
  /** `URL.revokeObjectURL` calls from the stub. */
  let revokedUrls: string[] = [];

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
    // jsdom has no `URL.createObjectURL`/`revokeObjectURL` (export test).
    URL.createObjectURL = ((blob: Blob): string => {
      lastBlob = blob;
      return 'blob:mock';
    }) as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = ((url: string): void => {
      revokedUrls.push(url);
    }) as unknown as typeof URL.revokeObjectURL;
  });

  afterAll((): void => {
    (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDB;
    if (prevProtoPick === undefined) {
      delete winProto.showDirectoryPicker;
    } else {
      winProto.showDirectoryPicker = prevProtoPick;
    }
    delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
    delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;
  });

  beforeEach((): void => {
    idbFactory.reset();
    currentPicker = null;
    lastBlob = null;
    revokedUrls = [];
  });

  afterEach((): void => {
    for (const spy of spies) spy.mockRestore();
    spies.length = 0;
  });

  it('settings "Directory…" → wizard at step 2 (source preselected) **above** settings; `AbortError` → wizard stays at step 1, no error', async () => {
    // Path 1: chosen directory → wizard step 2 with source.
    currentPicker = dirHandle('mylib', [fileHandle('diode.asy', 'DIODE')]);
    const p = await page();
    await flush();
    await openSettings(p);
    expect(settingsOf(p).open).toBe(true);
    buttonIn(settingsOf(p), 'Verzeichnis…').click();
    await flush();
    // The wizard sits on step 2 **above** the Settings window
    // (both visible); source is preselected, „Import starten" enabled.
    expect(settingsOf(p).open).toBe(true);
    expect(wizardOf(p).open).toBe(true);
    expect(wizardStepOf(p, 1).hidden).toBe(true);
    expect(wizardStepOf(p, 2).hidden).toBe(false);
    expect(wizardStepOf(p, 3).hidden).toBe(true);
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Quelle: mylib')
    ).toBe(true);
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(false);

    // Path 2: `AbortError` (picker aborted) → the wizard import path
    // does **not** open: wizard (auto-opened, step 1) stays on
    // step 1, source unselected, no error.
    currentPicker = null;
    const p2 = await page();
    await flush();
    await openSettings(p2);
    expect(wizardStepOf(p2, 1).hidden).toBe(false);
    buttonIn(settingsOf(p2), 'Verzeichnis…').click();
    await flush();
    expect(wizardOf(p2).open).toBe(true);
    expect(wizardStepOf(p2, 1).hidden).toBe(false);
    expect(wizardStepOf(p2, 2).hidden).toBe(true);
    expect(
      wizardSourceLinesOf(p2).every((el) => el.textContent === 'Noch keine Quelle gewählt')
    ).toBe(true);
    expect(errorPanelOf(p2).hidden).toBe(true);
  });

  it('wizard finish from settings closes only the wizard ("Done" after success, "Later" after "Back"); settings stays open, start experience does not end', async () => {
    currentPicker = dirHandle('mylib', [fileHandle('diode.asy', 'DIODE')]);

    // "Later" (after "Back" to step 1): closes **only** the
    // wizard — Settings **and** the splash (start experience) stay open;
    // no import ran (IDB empty).
    const p2 = await page();
    await flush();
    await openSettings(p2);
    buttonIn(settingsOf(p2), 'Verzeichnis…').click();
    await flush();
    buttonIn(wizardStepOf(p2, 2), 'Zurück').click();
    await flush();
    expect(wizardStepOf(p2, 1).hidden).toBe(false);
    buttonIn(wizardStepOf(p2, 1), 'Später').click();
    await flush();
    expect(wizardOf(p2).open).toBe(false);
    expect(settingsOf(p2).open).toBe(true);
    expect(splashOf(p2).open).toBe(true);
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);

    // „Fertig" (success): only the wizard closes, Settings stays open
    // (status with date).
    const p = await page();
    await flush();
    await openSettings(p);
    buttonIn(settingsOf(p), 'Verzeichnis…').click();
    await flush();
    expect(wizardStepOf(p, 2).hidden).toBe(false);
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) start.click();
    await flush();
    expect(wizardFootOkOf(p).hidden).toBe(false);
    const fertig = wizardFootOkOf(p).querySelector<HTMLButtonElement>('[data-wizard-cta]');
    expect(fertig !== null).toBe(true);
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(settingsOf(p).open).toBe(true);
    expect(settingsStatusOf(p).textContent).toMatch(
      /^Bibliothek: mylib · 1 Symbole · importiert: .+$/
    );
  });

  it('"Export…" opens the export window (category rows, checked by default, counters); Escape closes export first, then settings (chain order)', async () => {
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100), entryWith('res', 'mylib.zip', 200)],
      [],
      metaFor('mylib.zip', 200, 2, 2, 0),
    );
    const p = await page();
    await flush();
    await openSettings(p);
    expect(settingsOf(p).open).toBe(true);
    libExportBtnOf(p).click();
    await flush();
    // Window visible (above Settings); title + Task-28 conventions.
    const winEl = exportOf(p);
    expect(winEl.open).toBe(true);
    expect(settingsOf(p).open).toBe(true);
    expect(winEl.shadowRoot!.querySelector('.dialog-title')?.textContent?.trim()).toBe('Bibliothek exportieren');
    expect(winEl.shadowRoot!.querySelector('.card')?.getAttribute('aria-modal')).toBe('true');
    expect(closeXOf(winEl)).toBeInstanceOf(HTMLButtonElement);
    expect(buttonIn(winEl, 'Schließen').tagName.toLowerCase()).toBe('ws-button');
    // Category rows (first three letters, displayed uppercase), checked
    // by default, counter per group.
    const rows = Array.from(exportListOf(p).querySelectorAll<HTMLElement>('[data-export-row]'));
    expect(rows.map((r) => r.getAttribute('data-export-row'))).toEqual(['dio', 'res']);
    expect(rows.map((r) => r.querySelector('.export-row-name')?.textContent)).toEqual([
      'DIO',
      'RES',
    ]);
    expect(rows.map((r) => r.querySelector('.export-row-count')?.textContent)).toEqual([
      '1 Symbole',
      '1 Symbole',
    ]);
    expect(exportCheckOf(p, 'dio').checked).toBe(true);
    expect(exportCheckOf(p, 'res').checked).toBe(true);
    expect(exportRunBtnOf(p).disabled).toBe(false);
    // Escape chain (Task 36): export window first, then Settings.
    pressEscape();
    await flush();
    expect(winEl.open).toBe(false);
    expect(settingsOf(p).open).toBe(true);
    pressEscape();
    await flush();
    expect(settingsOf(p).open).toBe(false);
  });

  it('"Export" downloads only the selected categories (symbol/model counts in the download JSON); disabled when no category is checked', async () => {
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100), entryWith('res', 'mylib.zip', 200)],
      [{ name: 'standard.dio', raw: '.model 1N4148 D (N=1)', source: 'korpus', importedAt: 100 }],
      metaFor('mylib.zip', 200, 3, 2, 1),
    );
    const p = await page();
    await flush();
    await openSettings(p);
    libExportBtnOf(p).click();
    await flush();
    // Three rows: DIO, RES, „Modelle" (unassigned).
    const rows = Array.from(exportListOf(p).querySelectorAll<HTMLElement>('[data-export-row]'));
    expect(rows.map((r) => r.getAttribute('data-export-row'))).toEqual(['dio', 'res', 'models']);
    // Keep only „dio" → only `diode` ends up in the download JSON.
    for (const key of ['res', 'models']) {
      const cb = exportCheckOf(p, key);
      cb.checked = false;
      cb.dispatchEvent(new Event('change'));
    }
    const run = exportRunBtnOf(p);
    expect(run.disabled).toBe(false);
    let clickedAnchor: HTMLAnchorElement | null = null;
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement): void {
        clickedAnchor = this;
      });
    spies.push(clickSpy);
    run.click();
    await flush();
    expect(clickedAnchor?.download).toBe('webspice-bibliothek-v2.json');
    expect(statusOf(p).textContent).toBe('Bibliothek exportiert (1 Symbole)');
    const parsed = JSON.parse(await lastBlob?.text() ?? '') as {
      symbols: Array<{ name: string }>;
      models: Array<{ name: string }>;
    };
    expect(parsed.symbols.map((s) => s.name)).toEqual(['diode']);
    expect(parsed.models).toEqual([]);
    // Uncheck all groups → „Exportieren" `disabled`.
    const cbDio = exportCheckOf(p, 'dio');
    cbDio.checked = false;
    cbDio.dispatchEvent(new Event('change'));
    expect(run.disabled).toBe(true);
  });

  it('progress bar during the directory import: hidden synchronously (no callback), after the first file `1/2 (50 %)` + `width:50%`; after release success + bar hidden (throbber inactive throughout)', async () => {
    const gated = gatedFileHandle('res.asy', 'RES');
    currentPicker = dirHandle('mylib', [fileHandle('diode.asy', 'DIODE'), gated.handle]);
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    const step2 = wizardStepOf(p, 2);
    buttonIn(step2, 'Verzeichnis wählen…').click();
    await flush();
    const start = step2.querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(false);
    start?.click();
    // Pending **synchronously**: step 3 + „Import läuft…"; throbber
    // **inactive** (directory import); bar hidden (no callback).
    const step3 = wizardStepOf(p, 3);
    expect(step3.hidden).toBe(false);
    const status = step3.querySelector<HTMLElement>('[data-wizard-status]');
    expect(status !== null).toBe(true);
    if (status !== null) expect(status.textContent).toBe('Import läuft…');
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    expect(wizardProgressBarOf(p).hidden).toBe(true);
    // First file parsed → callback `(1, 2)`: bar visible,
    // `1/2 (50 %)` (de), fill `width: 50%`; second file still running.
    await flush();
    const bar = wizardProgressBarOf(p);
    expect(bar.hidden).toBe(false);
    expect(bar.querySelector<HTMLElement>('.wizard-progress-fill')?.style.width).toBe('50%');
    expect(bar.querySelector('.wizard-progress-text')?.textContent).toBe('1/2 (50 %)');
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    if (status !== null) expect(status.textContent).toBe('Import läuft…');
    // Release second file → success; bar hidden (result present).
    gated.release();
    await flush();
    expect(bar.hidden).toBe(true);
    if (status !== null) expect(status.textContent).toBe('Erfolgreich: 2 Symbole aus mylib');
    expect(wizardFootOkOf(p).hidden).toBe(false);
    // IDB: both symbols.
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name).sort()).toEqual(['diode', 'res']);
    expect(load.meta).toEqual(expect.objectContaining({ total: 2, parsed: 2, skipped: 0 }));
  });
});

/* ==================================================================== *
 * Bugfix 2026-12-04: resolution status counts path SYMBOL names
 * (docs „Required test cases" → „Ab Bugfix 2026-12-04")
 * ==================================================================== */

describe('Bugfix 2026-12-04: resolution status (path SYMBOL names)', () => {
  const triodeAsy: AsySymbol = {
    version: '4',
    symbolType: 'CELL',
    properties: {},
    windows: [],
    graphics: [],
    texts: [],
    pins: [{ x: 0, y: 0, justification: 'NONE', offset: 0, properties: {} }],
  };

  function astWithSymbol(name: string): Schematic {
    return {
      version: '4',
      sheet: null,
      wires: [],
      flags: [],
      bustaps: [],
      symbols: [
        { name, x: 0, y: 0, orientation: 'R0', attributes: {}, windows: [] },
      ],
      texts: [],
      graphics: [],
    };
  }

  it('`Misc\\triode` counts against the library basename `triode` as resolved', async () => {
    const p = await page();
    const v = viewer(p);
    v.ast = astWithSymbol('Misc\\\\triode');
    v.symbols = new Map([['triode', triodeAsy]]);
    expect(v.resolution()).toEqual({ resolved: 1, total: 1 });
  });

  it('unknown path name → unresolved', async () => {
    const p = await page();
    const v = viewer(p);
    v.ast = astWithSymbol('Misc\\\\foo');
    v.symbols = new Map([['triode', triodeAsy]]);
    expect(v.resolution()).toEqual({ resolved: 0, total: 1 });
  });
});
