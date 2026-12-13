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
import { SimJob, SimProgress } from '../../../types/sim';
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
import { TaskbarJob, WsTaskbar } from '../ws-taskbar/ws-taskbar';
import { WsTabBar } from '../ws-tab-bar/ws-tab-bar';
import { WsContextMenu } from '../ws-context-menu/ws-context-menu';
import { WsPlot } from '../ws-plot/ws-plot';
import { WsResultPanel } from '../ws-result-panel/ws-result-panel';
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
    components: [
      AppRoot,
      WsButton,
      WsCanvas,
      WsContextMenu,
      WsDialog,
      WsPlot,
      WsResultPanel,
      WsTabBar,
      WsTaskbar,
      WsToolbar,
    ],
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

/** Splash footer primary „Schematic öffnen" (Task 54: `.splash-primary`,
 *  footer right; hidden while no library is loaded — the former setup
 *  button `[data-splash-setup]` is gone entirely). */
function splashPrimaryOf(p: SpecPage): HTMLElement {
  const el = splashOf(p).querySelector<HTMLElement>('.splash-primary');
  if (el === null) {
    throw new Error('splash primary (`.splash-primary`) not found');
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
    // Task 54 (no library): neither the footer primary „Schematic
    // öffnen" (hidden) nor a setup button appears — only „Später".
    expect(splash.querySelector('[data-splash-setup]')).toBeNull();
    expect(splashPrimaryOf(p).hidden).toBe(true);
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
    // watermark stays away (splash still open); the splash footer's
    // „Schematic öffnen" becomes visible (`syncSplashOpen`,
    // `libraryMeta !== null`; Task 54 — the setup button is gone).
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(splashOf(p).open).toBe(true);
    expect(splashOf(p).querySelector('[data-splash-setup]')).toBeNull();
    expect(splashPrimaryOf(p).hidden).toBe(false);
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
    // „Fertig" closes **only** the wizard (splash stays visible); the
    // splash footer's „Schematic öffnen" becomes visible (`syncSplashOpen`,
    // Task 54 — the setup button is gone).
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).open).toBe(false);
    expect(splashOf(p).open).toBe(true);
    expect(splashOf(p).querySelector('[data-splash-setup]')).toBeNull();
    expect(splashPrimaryOf(p).hidden).toBe(false);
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
     'Wizard hidden, footer primary „Schematic öffnen" visible (test (f))', async () => {
    await mergeLibrary(
      [ storedEntry('diode', 'korpus', 1), storedEntry('cap', 'korpus', 1) ],
      [],
      metaFor('korpus', 1, 2, 2, 0),
    );
    const p = await page();
    await flush();
    // Task 25: The splash always shows on start — even with a library.
    expect(splashOf(p).open).toBe(true);
    // With library: no wizard; the setup button is gone entirely
    // (Task 54) and the footer primary is visible (`syncSplashOpen`).
    expect(wizardOf(p).open).toBe(false);
    expect(splashOf(p).querySelector('[data-splash-setup]')).toBeNull();
    expect(splashPrimaryOf(p).hidden).toBe(false);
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
    // No library → the wizard opens automatically (step 1; Task 54: the
    // setup button is gone) → step 2.
    expect(wizardOf(p).open).toBe(true);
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

  it('"Open schematic" (splash footer, visible with a library) clicks the hidden `.asc` input (File→"Open…" path) (test (h))', async () => {
    // Task 54: the footer primary is visible only with a library → seed one.
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 1)],
      [],
      metaFor('korpus', 1, 1, 1, 0),
    );
    const p = await page();
    await flush();
    expect(splashOf(p).open).toBe(true);
    expect(splashPrimaryOf(p).hidden).toBe(false);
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
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 1 Symbole');
    expect(errorPanelOf(p).hidden).toBe(true);
  });

  it('no auto-reopen: "Later" + "Remove library" (settings) → IDB empty, splash stays hidden; ' +
     'footer primary hidden again; watermark stays on (test (i))', async () => {
    // Preloaded library → splash visible on start, wizard absent, footer
    // primary visible (Task 54: no setup button anymore).
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 1)],
      [],
      metaFor('korpus', 1, 1, 1, 0),
    );
    const p = await page();
    await flush();
    expect(splashOf(p).open).toBe(true);
    expect(wizardOf(p).open).toBe(false);
    expect(splashPrimaryOf(p).hidden).toBe(false);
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
    // IDB is empty, status `Bibliothek entfernt`; the splash footer's
    // primary is hidden again (no library, `syncSplashOpen` — Task 54).
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
    expect(statusOf(p).textContent).toBe('Bibliothek entfernt');
    expect(splashPrimaryOf(p).hidden).toBe(true);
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
    // Reopen (Task 54: the setup button is gone — only Settings →
    // „Verzeichnis…" reopens the wizard, at step 2 with the chosen
    // source preselected; `openWizard` sets the label fresh).
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
    await flush();
    buttonIn(settingsOf(p), 'Verzeichnis…').click();
    await flush();
    expect(wizardOf(p).open).toBe(true);
    expect(wizardStepOf(p, 2).hidden).toBe(false);
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Quelle: mylib')
    ).toBe(true);
    // „Import starten" is enabled with the preselected source.
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(false);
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
    // Wizard (no footer "Close" — there are "Later"/"Continue" & co.;
    // Task 54: no setup button — the wizard opens automatically when no
    // library exists).
    p = await page();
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
    // Wizard: ✕ closes only the wizard — the splash stays open (Task 26;
    // Task 54: the wizard opens automatically when no library exists).
    p = await page();
    await flush();
    expect(splashOf(p).open).toBe(true);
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
 * Task 52: async simulation jobs (job queue + result tabs + error
 * dialog; replaces the Task 33 simulation-dialog suite)
 * ------------------------------------------------------------------ */

describe('<app-root> since Task 52: async simulation jobs', () => {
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

  /** Simulation menu entry (the only `button.menu-item` in the panel). */
  function simEntryOf(p: SpecPage): HTMLButtonElement {
    const btn = menuPanelOf(p, 'simulate').querySelector<HTMLButtonElement>('button.menu-item');
    if (btn === null) throw Error('simulation menu entry not found');
    return btn;
  }

  /** Job queue state of the viewer (Task 52; private, typed here, no `any`). */
  interface SimViewer {
    jobQueue: { jobs: readonly SimJob[] };
    resultTabs: Array<{ jobId: string }>;
    activeTab: string;
  }

  /** Viewer with the Task-52 job state (private fields via cast). */
  function simViewer(p: SpecPage): SimViewer {
    return p.rootInstance as unknown as SimViewer;
  }

  /** Error dialog (Task 52, `[data-sim-error-dialog]`). */
  function simErrorOf(p: SpecPage): OverlayEl {
    const overlay = shadowOf(p).querySelector<OverlayEl>('[data-sim-error-dialog]');
    if (overlay === null) throw new Error('error dialog (`[data-sim-error-dialog]`) not found');
    return overlay;
  }

  /** Completion toast (Task 54, `[data-toast]`). */
  function toastOf(p: SpecPage): HTMLElement {
    const el = shadowOf(p).querySelector<HTMLElement>('[data-toast]');
    if (el === null) throw new Error('toast (`[data-toast]`) not found');
    return el;
  }

  /** Tab bar (Task 52, `[data-tab-bar]`; Task 56: the `<ws-tab-bar>`
   *  host — the tabs live in its shadow root, so the queries return the
   *  shadow root). */
  function tabBarOf(p: SpecPage): ParentNode {
    const host = shadowOf(p).querySelector<HTMLElement>('[data-tab-bar]');
    if (host === null) throw new Error('tab bar (`[data-tab-bar]`) not found');
    const root = host.shadowRoot;
    if (root === null) throw new Error('ws-tab-bar shadow root not found');
    return root;
  }

  /** Tab `id` of the tab bar (main tab: `id = 'main'`). */
  function tabOf(p: SpecPage, id: string): HTMLElement {
    const tab = tabBarOf(p).querySelector<HTMLElement>(`[data-tab="${id}"]`);
    if (tab === null) throw new Error(`tab "${id}" not found`);
    return tab;
  }

  /** Result panel of job `jobId` (`[data-result-panel]`, Task 52). */
  function resultPanelOf(p: SpecPage, jobId: string): HTMLElement {
    const panel = shadowOf(p).querySelector<HTMLElement>(`[data-result-panel="${jobId}"]`);
    if (panel === null) throw new Error(`result panel "${jobId}" not found`);
    return panel;
  }

  /** Plot svg of a `.tran` panel (Task 56: the svg carries
   *  `[data-result-plot]` and lives inside the `<ws-plot>` shadow
   *  root — which itself lives inside the `<ws-result-panel>` shadow
   *  root). */
  function plotSvgOf(panel: HTMLElement): SVGSVGElement {
    const host = panelShadowOf(panel).querySelector('ws-plot');
    if (host === null) throw new Error('ws-plot host not found');
    const root = host.shadowRoot;
    if (root === null) throw new Error('ws-plot shadow root not found');
    const svg = root.querySelector<SVGSVGElement>('[data-result-plot]');
    if (svg === null) throw new Error('plot svg not found');
    return svg;
  }

  /** Shadow root of a result panel host (Task 56: the panel content —
   *  plot/divider/schematic/hits/labels/hint/report/warnings — lives
   *  inside the `<ws-result-panel>` shadow root; the host itself keeps
   *  `data-result-panel` + the `[hidden]` toggling). */
  function panelShadowOf(panel: HTMLElement): ParentNode {
    const root = panel.shadowRoot;
    if (root === null) throw new Error('result panel shadow root not found');
    return root;
  }

  /** The `.canvas` wrapper — hidden while a result tab is active. */
  function canvasOf(p: SpecPage): HTMLElement {
    const el = shadowOf(p).querySelector<HTMLElement>('.canvas');
    if (el === null) throw new Error('`.canvas` not found');
    return el;
  }

  /** Start the simulation via the menu (title → entry). The task bar
   *  props are set imperatively (`syncTaskbar`) — `waitForChanges`
   *  drains the Stencil render queue afterwards (plain `flush()` does
   *  not), like in `loadAst`. */
  async function runSimulation(p: SpecPage): Promise<void> {
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(100);
    await p.waitForChanges();
  }

  /** Taskbar host (Task 52, `<ws-taskbar>`; props typed here, no `any`). */
  interface TaskbarHost {
    jobs: TaskbarJob[];
    activeText: string;
    timerText: string;
    progress?: number | null;
    pctText: string;
    listAria: string;
    resultText: string;
  }

  function taskbarOf(p: SpecPage): TaskbarHost & HTMLElement {
    const el = shadowOf(p).querySelector<HTMLElement>('ws-taskbar');
    if (el === null) throw new Error('taskbar (`ws-taskbar`) not found');
    return el as TaskbarHost & HTMLElement;
  }

  function taskbarShadowOf(p: SpecPage): ShadowRoot {
    const root = taskbarOf(p).shadowRoot;
    if (root === null) throw new Error('taskbar shadow root not found');
    return root;
  }

  /** `.taskbar` — present only while at least one job exists. */
  function taskbarBoxOf(p: SpecPage): HTMLElement | null {
    return taskbarShadowOf(p).querySelector('.taskbar');
  }

  /** Opens the drop-up list (icon click; the toggle re-renders the bar —
   *  `waitForChanges` drains the render queue). */
  async function openTaskList(p: SpecPage): Promise<void> {
    taskbarShadowOf(p)
      .querySelector<HTMLButtonElement>('.taskbar-icon')!
      .click();
    await flush();
    await p.waitForChanges();
  }

  /** Result button of job `jobId` — in the drop-up list (row; Task 54:
   *  the bar itself carries no result button). */
  function taskResultOf(p: SpecPage, jobId: string): HTMLButtonElement {
    const btn = taskbarShadowOf(p).querySelector<HTMLButtonElement>(
      `.taskbar-row-result[data-job-id="${jobId}"]`
    );
    if (btn === null) {
      throw new Error(`result button for "${jobId}" not found (list)`);
    }
    return btn;
  }

  /** Clicks the result button of a job: opens the drop-up list when it
   *  is closed (Task 54: the result buttons live only in the rows) and
   *  lets the app root react (`waitForChanges` drains the render
   *  queue). */
  async function clickTaskResult(p: SpecPage, jobId: string): Promise<void> {
    if (taskbarShadowOf(p).querySelector('.taskbar-list') === null) {
      await openTaskList(p);
    }
    taskResultOf(p, jobId).click();
    await flush();
    await p.waitForChanges();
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

  it('submit: „Analyse starten" creates a job (netlist + deep-copied snapshot); the task bar shows the running state (busy text + wall clock + indeterminate), then „Fertig" + duration — no result tab opens by itself', async () => {
    await seedReferenceLibrary();
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    simState.hold = { promise, release };
    const p = await page();
    await flush();
    await loadAst(p);
    // No job yet → the task bar is hidden.
    expect(taskbarBoxOf(p)).toBeNull();
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(50);
    await p.waitForChanges();
    // Running state: bar visible, busy text + indeterminate fill (no
    // inline width); Task 54: NO timer text while running.
    expect(simViewer(p).jobQueue.jobs[0].status).toBe('running');
    expect(taskbarBoxOf(p)).not.toBeNull();
    expect(taskbarOf(p).activeText).toBe('Rechnet …');
    expect(taskbarOf(p).progress).toBeNull();
    expect(taskbarOf(p).timerText).toBe('');
    const fill = taskbarShadowOf(p).querySelector<HTMLElement>(
      '.taskbar-progress-fill'
    );
    expect(fill).not.toBeNull();
    expect(
      fill!.classList.contains('taskbar-progress-fill--determinate')
    ).toBe(false);
    expect(fill!.style.width).toBe('');
    // The bar stays timer-free past ~300 ms (no ticking text).
    await flush(300);
    expect(taskbarOf(p).timerText).toBe('');
    expect(taskbarShadowOf(p).querySelector('.taskbar-timer')).toBeNull();
    release();
    await flush(100);
    await p.waitForChanges();
    // Finished state: „Fertig" + duration slot; the progress track is
    // hidden (no job running). Task 54: the result button lives in the
    // drop-up row, not in the bar.
    expect(simViewer(p).jobQueue.jobs[0].status).toBe('done');
    expect(taskbarOf(p).activeText).toBe('Fertig');
    expect(taskbarOf(p).timerText).toMatch(/^Dauer: \d+,\d s$/);
    expect(taskbarOf(p).progress).toBeUndefined();
    expect(taskbarShadowOf(p).querySelector('.taskbar-progress')).toBeNull();
    expect(taskbarShadowOf(p).querySelector('.taskbar-bar-result')).toBeNull();
    await openTaskList(p);
    expect(taskResultOf(p, 'job-1')).not.toBeNull();
    // Netlist contract: generator output passed exactly to the run.
    expect(simState.calls).toEqual(['webspice\nV1 1 0 5\nR1 1 0 1k\n.op']);
    const jobs = simViewer(p).jobQueue.jobs;
    expect(jobs).toHaveLength(1);
    const job = jobs[0];
    expect(job.id).toBe('job-1');
    expect(typeof job.createdAt).toBe('number');
    expect(job.netlist).toBe('webspice\nV1 1 0 5\nR1 1 0 1k\n.op');
    // Snapshot: deep copy of the AST at job time (not the live object).
    expect(job.snapshot).not.toBe(viewer(p).ast);
    expect(job.snapshot).toEqual(REFERENCE_AST);
    expect(job.result).toBeDefined();
    // No result tab opens by itself — the result button opens it.
    expect(tabBarOf(p).querySelector('[data-tab="job-1"]')).toBeNull();
    expect(simViewer(p).activeTab).toBe('main');
  });

  it('queue (FIFO, serial): a held run keeps the next job `queued` (list shows „Wartend", no result button); the finished job does not block the queue', async () => {
    await seedReferenceLibrary();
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
    await p.waitForChanges();
    // Second submit while the first run is held → queued.
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(50);
    await p.waitForChanges();
    const jobs = simViewer(p).jobQueue.jobs;
    expect(jobs).toHaveLength(2);
    expect(jobs[0].status).toBe('running');
    expect(jobs[1].status).toBe('queued');
    // List (newest first): job-2 „Wartend" (no result button), job-1
    // „Rechnet …".
    await openTaskList(p);
    const rows = Array.from(
      taskbarShadowOf(p).querySelectorAll('.taskbar-row')
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('.taskbar-label')?.textContent).toBe(
      'Auftrag 2'
    );
    expect(rows[0].querySelector('.taskbar-status')?.textContent).toBe(
      'Wartend'
    );
    expect(rows[0].querySelector('.taskbar-row-result')).toBeNull();
    expect(rows[1].querySelector('.taskbar-status')?.textContent).toBe(
      'Rechnet …'
    );
    release();
    await flush(100);
    // job-1 done → job-2 starts automatically (the queue pumps on).
    const finished = simViewer(p).jobQueue.jobs;
    expect(finished[0].status).toBe('done');
    expect(finished[1].status).toBe('done');
    expect(simState.calls).toHaveLength(2);
  });

  it('`.op` result tab: DATAFLAG labels with value + anchor, hover hints, OP report, warnings', async () => {
    await seedReferenceLibrary();
    simState.result = JSON.stringify({
      title: null,
      times: [0],
      waveforms: [
        { name: 'v(1)', points: [5.001] },
        { name: 'v(0)', points: [0] },
        { name: 'i(R1)', points: [0.005] },
        { name: 'i(V1)', points: [-0.005] },
      ],
      warnings: ['erste Warnung', 'zweite Warnung'],
    });
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    // The result button of the done job opens the read-only tab.
    await clickTaskResult(p, 'job-1');
    expect(tabOf(p, 'job-1').querySelector('.tab-label')?.textContent).toBe(
      'Ergebnis 1'
    );
    expect(tabOf(p, 'job-1').classList.contains('tab--active')).toBe(true);
    // The result button of an OPEN job focuses the existing tab — no
    // duplicate (docs „Tab-Modell").
    await clickTaskResult(p, 'job-1');
    expect(simViewer(p).resultTabs).toHaveLength(1);
    expect(simViewer(p).activeTab).toBe('job-1');
    const panel = resultPanelOf(p, 'job-1');
    // DATAFLAG labels (moved from the plan into the result tab): net `1`
    // at (100,120): v(1) = 5.001 → round(50.01)/10 = 5 → `5 V`.
    // Task 56: the panel content lives in the `<ws-result-panel>` shadow.
    const labels = panelShadowOf(panel).querySelector('[data-result-labels]');
    expect(labels).not.toBeNull();
    expect(
      Array.from(labels!.querySelectorAll('text')).map((t) => t.textContent)
    ).toEqual(['5 V']);
    // Anchor (2026-12-06, User-Request): the wire at (100, 120) is
    // vertical → `middle` (docs „Label-Ausrichtung").
    expect(labels!.querySelector('text')!.getAttribute('text-anchor')).toBe(
      'middle'
    );
    // Hover hints: hit layer (one polyline per wire + one circle per
    // FLAG) with `data-net`; the hint shows net name + voltage.
    const hits = panelShadowOf(panel).querySelector('[data-result-hits]');
    expect(hits).not.toBeNull();
    expect(hits!.querySelectorAll('polyline')).toHaveLength(3);
    expect(hits!.querySelectorAll('circle')).toHaveLength(2);
    // First wire (100,100)→(100,150) carries FLAG `1` → net `1`.
    expect(hits!.querySelectorAll('polyline')[0].getAttribute('data-net')).toBe(
      '1'
    );
    const hint = panelShadowOf(panel).querySelector<HTMLElement>('.sim-hint');
    expect(hint).not.toBeNull();
    expect(hint!.hidden).toBe(true);
    hits!.querySelectorAll('polyline')[0].dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 20 })
    );
    expect(hint!.hidden).toBe(false);
    expect(hint!.querySelector('.sim-hint-net')?.textContent).toBe('1');
    expect(hint!.querySelector('.sim-hint-value')?.textContent).toBe(
      'v(1) = 5.001 V'
    );
    hits!.querySelectorAll('polyline')[0].dispatchEvent(
      new MouseEvent('pointerout', { bubbles: true })
    );
    expect(hint!.hidden).toBe(true);
    // Operating-point report (moved from the old simulation dialog):
    // one line per waveform, rgspice order, names capitalized.
    const pre = panelShadowOf(panel).querySelector('[data-sim-report]');
    expect(pre).not.toBeNull();
    expect(pre?.textContent).toBe(
      [
        'V(1): 5.001 voltage',
        'V(0): 0 voltage',
        'I(R1): 0.005 device_current',
        'I(V1): -0.005 device_current',
      ].join('\n'),
    );
    expect(pre?.closest('section')?.querySelector('h3')?.textContent).toBe(
      'Operating Point'
    );
    // Not red: the report is no error block.
    expect(panelShadowOf(panel).querySelector('.sim-error')).toBeNull();
    // Warnings section (shared by `.op`/`.tran` result tabs).
    const warnings = panelShadowOf(panel).querySelector<HTMLElement>('[data-sim-warnings]');
    expect(warnings).not.toBeNull();
    expect(warnings!.querySelector('h3')?.textContent).toBe('Warnungen');
    expect(
      Array.from(warnings!.querySelectorAll('li')).map((li) => li.textContent)
    ).toEqual(['erste Warnung', 'zweite Warnung']);
  });

  it('language switch re-syncs the open result panels (Task 56: the content lives in the panel shadow — `data-i18n` does not reach it)', async () => {
    await seedReferenceLibrary();
    simState.result = JSON.stringify({
      title: null,
      times: [0],
      waveforms: [
        { name: 'v(1)', points: [5.001] },
        { name: 'v(0)', points: [0] },
      ],
      warnings: ['erste Warnung'],
    });
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    await clickTaskResult(p, 'job-1');
    const panel = resultPanelOf(p, 'job-1');
    // German warnings heading.
    expect(
      panelShadowOf(panel).querySelector('[data-sim-warnings] h3')?.textContent
    ).toBe('Warnungen');
    // Settings → English (the real user path). The Task-52 describe has
    // no localStorage stub — the real jsdom storage persists across the
    // file, so the persisted language is removed in `finally` (otherwise
    // it leaks into the auto-detection tests below).
    try {
      menuTitleOf(p, 'file').click();
      await flush();
      buttonIn(menuPanelOf(p, 'file'), 'Einstellungen…').click();
      await flush();
      const sel = shadowOf(p).querySelector<HTMLSelectElement>(
        'select[data-language-select]'
      );
      if (sel === null) throw new Error('language select not found');
      sel.value = 'en';
      sel.dispatchEvent(new Event('change'));
      await p.waitForChanges();
      // The heading follows the language — the SAME panel node (no
      // rebuild; the read-only view stays).
      expect(resultPanelOf(p, 'job-1')).toBe(panel);
      expect(
        panelShadowOf(panel).querySelector('[data-sim-warnings] h3')?.textContent
      ).toBe('Warnings');
      // Back to German.
      sel.value = 'de';
      sel.dispatchEvent(new Event('change'));
      await p.waitForChanges();
      expect(
        panelShadowOf(panel).querySelector('[data-sim-warnings] h3')?.textContent
      ).toBe('Warnungen');
    } finally {
      localStorage.removeItem('webspice.language');
    }
  });

  it('DATAFLAG in the middle of a wire: label gets the segment net → value in the result tab', async () => {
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
    await clickTaskResult(p, 'job-1');
    // Wire-Endpunkt (100,100) → Netz `1` (FLAG (100,120) per
    // `pointOnWire` geattached): v(1) = 5.001 → `5 V`.
    const labels = panelShadowOf(resultPanelOf(p, 'job-1')).querySelector(
      '[data-result-labels]'
    );
    expect(
      Array.from(labels!.querySelectorAll('text')).map((t) => t.textContent)
    ).toEqual(['5 V']);
  });

  it('AST without `extras` (`?? []` guard): panel without labels, run without exception', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    simState.ast = { ...REFERENCE_AST };
    // Older payloads may lack `extras` entirely.
    delete (simState.ast as Partial<Schematic>).extras;
    await loadAst(p);
    await runSimulation(p);
    await clickTaskResult(p, 'job-1');
    const labels = panelShadowOf(resultPanelOf(p, 'job-1')).querySelector(
      '[data-result-labels]'
    );
    expect(labels).not.toBeNull();
    expect(labels!.querySelectorAll('text')).toHaveLength(0);
  });

  it('synthesis (Task 34): `res` without SpiceLine (InstName + Value attribute) → netlist `V1 1 0 5` + `R1 1 0 2k` on the job', async () => {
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
    const jobs = simViewer(p).jobQueue.jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0].netlist).toBe('webspice\nV1 1 0 5\nR1 1 0 2k\n.op');
  });

  it('run error: job status `error` → the task bar shows „Fehler" (no dialog opens by itself); the result button opens the error dialog with the verbatim fail-fast string', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    simState.error = "simulation: no analysis specified — only '.op' is supported";
    await runSimulation(p);
    // The job exists with status `error` + the message.
    const jobs = simViewer(p).jobQueue.jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe('error');
    expect(jobs[0].error).toBe(
      "simulation: no analysis specified — only '.op' is supported"
    );
    // Bar: status „Fehler"; NO error dialog opens by itself, and a
    // failed job opens no result tab. Task 54: the result button lives
    // in the drop-up row (not in the bar).
    expect(taskbarOf(p).activeText).toBe('Fehler');
    expect(simErrorOf(p).open).toBe(false);
    expect(tabBarOf(p).querySelector('[data-tab="job-1"]')).toBeNull();
    await openTaskList(p);
    expect(taskResultOf(p, 'job-1')).not.toBeNull();
    // The result button of the failed job opens the error dialog: the
    // fail-fast message, verbatim, in one error block (no list).
    await clickTaskResult(p, 'job-1');
    const overlay = simErrorOf(p);
    expect(overlay.open).toBe(true);
    expect(overlay.querySelector('[data-sim-error]')?.textContent).toBe(
      "simulation: no analysis specified — only '.op' is supported"
    );
    expect(overlay.querySelector('[data-sim-errors]')).toBeNull();
    expect(simState.calls).toHaveLength(1); // netlist went to the run
  });

  it('generator error (missing InstName in synthesis): error dialog with the error list, NO job created, no WASM call', async () => {
    await setupGeneratorError();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const overlay = simErrorOf(p);
    expect(overlay.open).toBe(true);
    const block = overlay.querySelector('[data-sim-error]');
    expect(block?.querySelector('h3')?.textContent).toBe('Netlist-Fehler (1)');
    const lines = Array.from(
      block?.querySelectorAll('[data-sim-errors] li[data-sim-error-line]') ?? [],
    ).map((li) => li.textContent);
    expect(lines).toEqual([
      'SpiceLine requires an InstName for instance (symbol "res")',
    ]);
    // Generator errors create no job and never reach the WASM side.
    expect(simViewer(p).jobQueue.jobs).toHaveLength(0);
    expect(simState.calls).toHaveLength(0);
    // No job → the task bar stays hidden.
    expect(taskbarBoxOf(p)).toBeNull();
  });

  it('generator error (two errors): all lines in AST order under the heading', async () => {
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
    const overlay = simErrorOf(p);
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
    expect(simViewer(p).jobQueue.jobs).toHaveLength(0);
    expect(simState.calls).toHaveLength(0);
    // No job → the task bar stays hidden.
    expect(taskbarBoxOf(p)).toBeNull();
  });

  it('i18n (en): menu "Simulate"/"Run analysis"; generator-error heading "Netlist errors (2)"; error dialog title "Simulation error"', async () => {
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
    const titles = Array.from(menubarOf(p).querySelectorAll('.menu-title')).map(
      (b) => b.textContent?.trim()
    );
    expect(titles).toEqual(['File', 'Edit', 'View', 'Simulate', 'Help']);
    expect(simEntryOf(p).textContent?.trim()).toBe('Run analysis');
    await loadAst(p);
    await runSimulation(p);
    const overlay = simErrorOf(p);
    expect(overlay.open).toBe(true);
    expect(overlay.shadowRoot!.querySelector('.dialog-title')?.textContent).toBe(
      'Simulation error'
    );
    const block = overlay.querySelector('[data-sim-error]');
    expect(block?.querySelector('h3')?.textContent).toBe('Netlist errors (2)');
    const lines = Array.from(
      block?.querySelectorAll('[data-sim-errors] li[data-sim-error-line]') ?? [],
    ).map((li) => li.textContent);
    expect(lines).toEqual([
      'SpiceLine requires an InstName for instance (symbol "res")',
      'unresolved symbol "foo" (instance "F1")',
    ]);
    expect(simViewer(p).jobQueue.jobs).toHaveLength(0);
    expect(simState.calls).toHaveLength(0);
    // No job → the task bar stays hidden.
    expect(taskbarBoxOf(p)).toBeNull();
  });

  it('error dialog is topmost in the Escape chain (first Escape closes it, the library stays)', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await openLibraryViaMenu(p);
    simState.error = 'simulation: erster Fehler';
    await runSimulation(p);
    // No auto-open — the result button of the failed job opens the dialog.
    expect(simErrorOf(p).open).toBe(false);
    await clickTaskResult(p, 'job-1');
    expect(simErrorOf(p).open).toBe(true);
    expect(libWindowOf(p).open).toBe(true);
    // Escape closes the error dialog first (topmost of the chain).
    pressEscape();
    await flush();
    expect(simErrorOf(p).open).toBe(false);
    expect(libWindowOf(p).open).toBe(true);
    // The second Escape then closes the library.
    pressEscape();
    await flush();
    expect(libWindowOf(p).open).toBe(false);
  });

  it('the main plan carries no sim layers after a run; the simulation dialog markup is gone', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    // The task bar (bottom right) shows the finished job.
    expect(taskbarBoxOf(p)).not.toBeNull();
    // No DATAFLAG labels / hover hints / hit layer in the canvas
    // viewport `<g>` — the result display lives in the result tabs.
    const vp = canvasShadowOf(p).querySelector('g.viewport');
    expect(vp).not.toBeNull();
    expect(vp!.querySelector('[data-sim-labels]')).toBeNull();
    expect(vp!.querySelector('[data-sim-hits]')).toBeNull();
    // The hover hint, the simulation dialog and the plot pane are gone
    // from the markup (Task 52).
    expect(shadowOf(p).querySelector('[data-sim-hint]')).toBeNull();
    expect(shadowOf(p).querySelector('[data-sim]')).toBeNull();
    expect(shadowOf(p).querySelector('[data-plot-pane]')).toBeNull();
  });

  it('tab close: ✕ closes the result tab → back to the main tab; the job stays in the task list', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    // The result button of the done job opens its tab.
    await clickTaskResult(p, 'job-1');
    expect(tabOf(p, 'job-1')).not.toBeNull();
    // ✕ closes the tab (list = source, tab = view). The tab bar is the
    // `<ws-tab-bar>` component (Task 56) — its prop-driven re-render
    // needs `waitForChanges` (plain `flush()` does not drain it).
    tabBarOf(p)
      .querySelector<HTMLButtonElement>('[data-tab-close="job-1"]')!
      .click();
    await flush();
    await p.waitForChanges();
    expect(tabBarOf(p).querySelector('[data-tab="job-1"]')).toBeNull();
    expect(shadowOf(p).querySelector('[data-result-panel="job-1"]')).toBeNull();
    // Back to the main tab: canvas visible + active.
    expect(tabOf(p, 'main').classList.contains('tab--active')).toBe(true);
    expect(canvasOf(p).hidden).toBe(false);
    expect(simViewer(p).activeTab).toBe('main');
    // The job stays in the queue AND in the task list (list = source).
    expect(simViewer(p).jobQueue.jobs).toHaveLength(1);
    expect(taskbarBoxOf(p)).not.toBeNull();
    // The list is already open (Task 54: `clickTaskResult` opened it);
    // the row keeps its result button.
    expect(taskResultOf(p, 'job-1')).not.toBeNull();
  });

  it('submit only from the editable tab; two jobs → two result tabs (opened via the task bar) + tab switching (canvas hides)', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    // job-1 done — no tab opens by itself.
    expect(simViewer(p).resultTabs).toHaveLength(0);
    // The result button opens its tab → it is active.
    await clickTaskResult(p, 'job-1');
    expect(simViewer(p).activeTab).toBe('job-1');
    // A menu run from a result tab submits nothing (read-only view).
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(100);
    expect(simViewer(p).jobQueue.jobs).toHaveLength(1);
    expect(simState.calls).toHaveLength(1);
    // Back to the main tab → submit works (job-2).
    tabOf(p, 'main').querySelector<HTMLButtonElement>('.tab-label')!.click();
    await flush();
    await runSimulation(p);
    const jobs = simViewer(p).jobQueue.jobs;
    expect(jobs).toHaveLength(2);
    expect(jobs[1].id).toBe('job-2');
    // The bar shows the last finished job (job-2); its result button
    // opens the second tab.
    expect(taskbarOf(p).activeText).toBe('Fertig');
    await clickTaskResult(p, 'job-2');
    expect(tabOf(p, 'job-1')).not.toBeNull();
    expect(tabOf(p, 'job-2')).not.toBeNull();
    expect(simViewer(p).activeTab).toBe('job-2');
    expect(resultPanelOf(p, 'job-1').hidden).toBe(true);
    expect(resultPanelOf(p, 'job-2').hidden).toBe(false);
    expect(canvasOf(p).hidden).toBe(true);
    // The list row of job-1 focuses its open tab (no duplicate; the
    // list is already open — Task 54: `clickTaskResult` keeps it open).
    await clickTaskResult(p, 'job-1');
    expect(simViewer(p).resultTabs).toHaveLength(2);
    expect(simViewer(p).activeTab).toBe('job-1');
    // Switching: main tab → canvas back; job-2 tab → its panel.
    tabOf(p, 'main').querySelector<HTMLButtonElement>('.tab-label')!.click();
    await flush();
    expect(canvasOf(p).hidden).toBe(false);
    tabOf(p, 'job-2').querySelector<HTMLButtonElement>('.tab-label')!.click();
    await flush();
    expect(canvasOf(p).hidden).toBe(true);
    expect(resultPanelOf(p, 'job-1').hidden).toBe(true);
    expect(resultPanelOf(p, 'job-2').hidden).toBe(false);
  });

  it('main-tab label shows the file name right after a successful load (2026-12-13 bugfix)', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    // Before the load: the `tabPlan` fallback („Plan").
    expect(tabOf(p, 'main').querySelector('.tab-label')?.textContent).toBe('Plan');
    await loadAst(p);
    // After the load: the tab bar is rebuilt by `loadFile` — the main
    // tab shows the file name immediately (no stale „Plan").
    expect(tabOf(p, 'main').querySelector('.tab-label')?.textContent).toBe(
      'referenz.asc'
    );
  });

  /* ---- Task 52: `.tran` result tab (plot + net-click toggle) ---- */

  /** Schematic declaring a transient analysis (`!.tran 0 1m` TEXT). */
  const TRAN_AST: Schematic = {
    ...REFERENCE_AST,
    texts: [
      { x: 10, y: 10, align: 'Center', size: -1, is_command: true, text: '.tran 0 1m' },
    ],
  };

  /** `.tran` result (multi-sample; Task 47 contract: `times` per sample). */
  const TRAN_SIM_JSON = JSON.stringify({
    title: null,
    times: [0, 0.0005, 0.001],
    waveforms: [
      { name: 'v(1)', points: [5, 4.2, 2.501] },
      { name: 'v(0)', points: [0, 0, 0] },
    ],
    warnings: [],
  });

  it('`.tran` result tab: netlist keeps `.tran` (no `.op`); plot empty → click hint; net-click toggle; legend-click removal', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    // Netlist contract: title line + `.tran` passes through, no `.op` appended.
    expect(simState.calls).toEqual(['webspice\nV1 1 0 5\nR1 1 0 1k\n.tran 0 1m']);
    // The result button of the done job opens the read-only tab.
    await clickTaskResult(p, 'job-1');
    const panel = resultPanelOf(p, 'job-1');
    // Plot section: empty → click hint (i18n `plotHint`), no curves.
    // Task 56: the plot svg lives inside the `<ws-plot>` shadow root.
    const plot = plotSvgOf(panel);
    expect(plot.querySelector('[data-plot-empty]')?.textContent).toBe(
      'Netz in der Skematik anklicken'
    );
    // The operating-point report is `.op`-specific → not in the tab.
    expect(panelShadowOf(panel).querySelector('[data-sim-report]')).toBeNull();
    // Snapshot schematic with hit layer (read-only view).
    expect(panelShadowOf(panel).querySelector('[data-result-schematic]')).not.toBeNull();
    const curves = (): string[] =>
      Array.from(plot.querySelectorAll('polyline[data-curve]')).map(
        (curve) => curve.getAttribute('data-curve') ?? ''
      );
    const clickNet = (net: string): void => {
      const target = panelShadowOf(panel).querySelector(
        `[data-result-hits] [data-net="${net}"]`
      );
      if (target === null) throw new Error(`hit target for net ${net} not found`);
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    // Net click adds the curve + legend entry.
    clickNet('1');
    expect(curves()).toEqual(['v(1)']);
    expect(
      Array.from(plot.querySelectorAll('[data-legend-entry]')).map((entry) =>
        entry.getAttribute('data-curve')
      )
    ).toEqual(['v(1)']);
    // FLAG net `0` → second curve (shared y scale).
    clickNet('0');
    expect(curves()).toEqual(['v(1)', 'v(0)']);
    // Toggle: re-click net `1` removes its curve again.
    clickNet('1');
    expect(curves()).toEqual(['v(0)']);
    // Legend entry click removes the curve (same toggle).
    const entry = plot.querySelector('[data-legend-entry][data-curve="v(0)"]');
    if (entry === null) throw new Error('legend entry v(0) not found');
    entry.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(curves()).toEqual([]);
    // Last removal re-shows the click hint.
    expect(plot.querySelector('[data-plot-empty]')).not.toBeNull();
  });

  /* ---- Task 55: divider, hover class (+ 2026-12-13 gesture model) ---- */

  /** Open a finished `.tran` job's result tab and return the panel. */
  async function openTranResultPanel(p: SpecPage): Promise<HTMLElement> {
    await clickTaskResult(p, 'job-1');
    return resultPanelOf(p, 'job-1');
  }

  it('`.tran` result tab: DATAFLAG labels show the operating-point (t = 0) values (2026-12-13)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const panel = await openTranResultPanel(p);
    // The label layer lives inside the result schematic.
    const labels = panelShadowOf(panel).querySelector(
      '[data-result-schematic] [data-result-labels]'
    );
    expect(labels).not.toBeNull();
    // DATAFLAG on net `1`: `round($*10)/10` at the t = 0 sample (5 V —
    // the operating point) → `5 V`, NOT the last time point (2.501 V →
    // `2.5 V`).
    expect(
      Array.from(labels!.querySelectorAll('text')).map((t) => t.textContent)
    ).toEqual(['5 V']);
  });

  it('`.tran` result tab: no t = 0 sample (`uic`/`Tstart > 0`) → labels stay `???` (2026-12-13)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    // No t = 0 dump: the first stamp is > 0 (uic / Tstart decks — the
    // op is not exported by rgspice then).
    simState.result = JSON.stringify({
      title: null,
      times: [0.0005, 0.001],
      waveforms: [
        { name: 'v(1)', points: [4.2, 2.501] },
        { name: 'v(0)', points: [0, 0] },
      ],
      warnings: [],
    });
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const panel = await openTranResultPanel(p);
    const texts = Array.from(
      panelShadowOf(panel).querySelectorAll('[data-result-labels] text')
    ).map((t) => t.textContent);
    expect(texts).toEqual(['???']);
  });

  it('`.tran` result tab: draggable divider between plot and schematic (Task 55)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const panel = await openTranResultPanel(p);
    const divider = panelShadowOf(panel).querySelector('[data-result-divider]');
    expect(divider).not.toBeNull();
    expect(divider!.getAttribute('role')).toBe('separator');
    expect(divider!.getAttribute('aria-orientation')).toBe('horizontal');
    // DOM order: plot → divider → wrapper; the schematic svg sits
    // INSIDE the wrapper `.result-schematic-area`. Task 56: the plot is the
    // `<ws-plot>` host (its svg lives in the shadow root) — all three
    // are shadow children of `<ws-result-panel>`.
    const children = Array.from(panelShadowOf(panel).children);
    const plotIdx = children.findIndex((c) => c.tagName === 'WS-PLOT');
    const dividerIdx = children.findIndex((c) =>
      c.hasAttribute('data-result-divider')
    );
    const areaIdx = children.findIndex((c) =>
      c.classList.contains('result-schematic-area')
    );
    expect(plotIdx).toBeGreaterThanOrEqual(0);
    expect(dividerIdx).toBe(plotIdx + 1);
    expect(areaIdx).toBe(dividerIdx + 1);
    const area = children[areaIdx]!;
    expect(area.querySelector('[data-result-schematic]')).not.toBeNull();
  });

  it('`.op` result tab: no divider, hit targets carry no `result-hit` (Task 55)', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    await clickTaskResult(p, 'job-1');
    const panel = resultPanelOf(p, 'job-1');
    expect(panelShadowOf(panel).querySelector('[data-result-divider]')).toBeNull();
    // No wrapper either (the wrapper exists in `.tran` panels only).
    expect(panelShadowOf(panel).querySelector('.result-schematic-area')).toBeNull();
    const hits = panelShadowOf(panel).querySelector('[data-result-hits]')!;
    expect(hits.children.length).toBeGreaterThan(0);
    expect(hits.querySelector('.result-hit')).toBeNull();
  });

  it('divider drag resizes the plot (Task 55): height attribute + re-render, clamped, pointerup ends', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const panel = await openTranResultPanel(p);
    const plot = plotSvgOf(panel);
    const divider = panelShadowOf(panel).querySelector('[data-result-divider]')!;
    // jsdom has no layout: the panel keeps a fake size (upper clamp),
    // the plot's top edge is 0 (jsdom rects are all zero).
    fixSize(panel, 800, 600);
    // Initial render: `PLOT_HEIGHT` (400).
    expect(plot.getAttribute('height')).toBe('400');
    divider.dispatchEvent(pointerEvent('pointerdown', { clientY: 400 }));
    // Drag to 300 px (below the panel limit) → re-render with the new
    // height.
    divider.dispatchEvent(pointerEvent('pointermove', { clientY: 300 }));
    expect(plot.getAttribute('height')).toBe('300');
    // Below the minimum → clamped to 100 px.
    divider.dispatchEvent(pointerEvent('pointermove', { clientY: 10 }));
    expect(plot.getAttribute('height')).toBe('100');
    // Above the panel limit (600 − 240 schematic min-height) → 360 px.
    divider.dispatchEvent(pointerEvent('pointermove', { clientY: 500 }));
    expect(plot.getAttribute('height')).toBe('360');
    divider.dispatchEvent(pointerEvent('pointerup', { clientY: 360 }));
    // After pointerup the drag ended — further moves do nothing.
    divider.dispatchEvent(pointerEvent('pointermove', { clientY: 200 }));
    expect(plot.getAttribute('height')).toBe('360');
  });

  it('divider drag applies no inline styles to the schematic (the plan height follows the divider via CSS, 2026-12-13 user report)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const panel = await openTranResultPanel(p);
    const divider = panelShadowOf(panel).querySelector('[data-result-divider]')!;
    const svg = panelShadowOf(panel).querySelector<SVGElement>('[data-result-schematic]')!;
    fixSize(panel, 800, 600);
    divider.dispatchEvent(pointerEvent('pointerdown', { clientY: 400 }));
    divider.dispatchEvent(pointerEvent('pointermove', { clientY: 300 }));
    // The plan height follows the divider: the schematic keeps its CSS
    // flex sizing (`flex: 1 1 0`) — no inline `flex`/`height` (a pinned
    // height would clip the plan when dragging down and leave an empty
    // band when dragging up).
    const style = (svg as unknown as { style: CSSStyleDeclaration }).style;
    expect(style.flex).toBe('');
    expect(style.height).toBe('');
  });

  it('`.tran` result tab: rect-select zoom re-renders the plot with the zoomed section (2026-12-13)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const panel = await openTranResultPanel(p);
    const plot = plotSvgOf(panel);
    // Draw a curve (net click on `1`).
    panelShadowOf(panel)
      .querySelector('[data-result-hits] [data-net="1"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(plot.querySelectorAll('polyline[data-curve]')).toHaveLength(1);
    // jsdom has no layout: stub the plot size (the fallback render
    // already used `PLOT_WIDTH` 720 — the box matches the viewBox 1:1).
    fixSize(plot, 720, 400);
    (plot as unknown as { getBoundingClientRect: () => unknown })
      .getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 720,
      height: 400,
      x: 0,
      y: 0,
      right: 720,
      bottom: 400,
    });
    // Rect select (middle button, 2026-12-13 gesture model): press
    // (164, 68) → drag to (400, 300) → release.
    plot.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 164, clientY: 68, button: 1 })
    );
    plot.dispatchEvent(
      pointerEvent('pointermove', { clientX: 400, clientY: 300, button: 1 })
    );
    plot.dispatchEvent(
      pointerEvent('pointerup', { clientX: 400, clientY: 300, button: 1 })
    );
    // The plot re-rendered with the zoomed section: TRAN_SIM_JSON times
    // 0…1e-3 s → display 0…1 ms; the raw-rect rule (2026-12-13
    // follow-up) takes the rect's data range as the view: press (164, 68)
    // → (400, 300) spans raw 100/636/1e3…336/636/1e3 s (dx = 236 px →
    // span ≈ 0.37 ms → unit µs, powers of 1000) → display 157…528 µs →
    // the x tick labels (anchor `middle`) fall inside that range (ticks
    // 200…500, step 50).
    const labelTexts = Array.from(
      plot.querySelectorAll('[data-plot-labels] text'),
    );
    const xLabels = labelTexts
      .filter((t) => t.getAttribute('text-anchor') === 'middle')
      .map((t) => parseFloat(t.textContent ?? ''));
    expect(xLabels.length).toBeGreaterThan(0);
    for (const value of xLabels) {
      expect(value).toBeGreaterThanOrEqual(157);
      expect(value).toBeLessThanOrEqual(529);
    }
    // The unit stands after every tick number (2026-12-13 follow-up —
    // the standalone `[data-plot-units]` labels are gone): x ticks end
    // in the visible-span unit `µs`, y ticks in `V` (voltage curve).
    expect(plot.querySelector('[data-plot-units]')).toBeNull();
    for (const t of labelTexts) {
      const text = t.textContent ?? '';
      if (t.getAttribute('text-anchor') === 'middle') {
        expect(text).toMatch(/ µs$/);
      } else {
        expect(text).toMatch(/ V$/);
      }
    }
  });

  it('`.tran` hit targets carry `result-hit` (hover highlight + copy cursor) (Task 55)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const panel = await openTranResultPanel(p);
    const hits = panelShadowOf(panel).querySelector('[data-result-hits]')!;
    expect(hits.children.length).toBeGreaterThan(0);
    for (const child of Array.from(hits.children)) {
      expect(child.classList.contains('result-hit')).toBe(true);
    }
  });

  it('`.tran` hover highlights the whole net, not just the hovered segment (follow-up)', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const panel = await openTranResultPanel(p);
    const hits = panelShadowOf(panel).querySelector('[data-result-hits]')!;
    const layer = panelShadowOf(panel).querySelector('[data-result-net-highlight]')!;
    expect(layer).not.toBeNull();
    // Group the hit targets by net; the reference AST has a net whose
    // two wire segments share the endpoint (150, 200).
    const targets = Array.from(hits.children) as Element[];
    const byNet = new Map<string, Element[]>();
    for (const target of targets) {
      const net = target.getAttribute('data-net') ?? '';
      const group = byNet.get(net) ?? [];
      group.push(target);
      byNet.set(net, group);
    }
    let hoverTarget: Element | null = null;
    let hoverNet = '';
    for (const [net, group] of byNet) {
      const wires = group.filter((t) => t.tagName === 'polyline');
      if (wires.length >= 2) {
        hoverNet = net;
        hoverTarget = wires[0];
        break;
      }
    }
    expect(hoverTarget).not.toBeNull();
    const group = byNet.get(hoverNet)!;
    // Hover one segment → the whole net highlights: one overlay per
    // hit target of the net (nothing for the other nets — the layer
    // holds exactly the group's targets).
    hoverTarget.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    expect(layer.children).toHaveLength(group.length);
    // Wire overlays mirror the hit-target geometry exactly.
    for (const wire of group.filter((t) => t.tagName === 'polyline')) {
      const overlay = Array.from(layer.children).find(
        (child) =>
          child.tagName === 'polyline' &&
          child.getAttribute('points') === wire.getAttribute('points')
      );
      expect(overlay).toBeDefined();
    }
    // Moving to another target of the same net keeps the highlight
    // (no rebuild — the very same nodes stay in the layer).
    const before = Array.from(layer.children);
    const sibling = group.find((t) => t !== hoverTarget)!;
    sibling.dispatchEvent(
      new MouseEvent('pointerover', {
        bubbles: true,
        relatedTarget: hoverTarget,
      })
    );
    expect(Array.from(layer.children)).toEqual(before);
    // Leaving the layer (related target outside) clears it.
    const outside = panelShadowOf(panel).querySelector('[data-result-schematic]')!;
    sibling.dispatchEvent(
      new MouseEvent('pointerout', { bubbles: true, relatedTarget: outside })
    );
    expect(layer.children).toHaveLength(0);
    // Hovering a FLAG circle highlights its net's targets too (the
    // circle overlay path).
    const circle = targets.find((t) => t.tagName === 'circle');
    if (circle !== undefined) {
      circle.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
      const circleNet = circle.getAttribute('data-net') ?? '';
      expect(layer.children).toHaveLength(byNet.get(circleNet)!.length);
      const overlay = Array.from(layer.children).find(
        (child) =>
          child.tagName === 'circle' &&
          child.getAttribute('cx') === circle.getAttribute('cx') &&
          child.getAttribute('cy') === circle.getAttribute('cy')
      );
      expect(overlay).toBeDefined();
    }
  });

  it('`.tran` progress: the first sample switches the bar to determinate (fill 50 % + `50 %` text, Task 54: no timer text); a run without samples stays indeterminate without percent', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    simState.hold = { promise, release };
    const p = await page();
    await flush();
    await loadAst(p);
    // First run: two progress samples arrive (the mock forwards them
    // synchronously at run start, like the worker does).
    simState.progress = [
      { time: 0, tstop: 1e-3, points: 0 },
      { time: 5e-4, tstop: 1e-3, points: 500 },
    ];
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(50);
    await p.waitForChanges();
    expect(simViewer(p).jobQueue.jobs[0].status).toBe('running');
    // Determinate: ratio `time/tstop` = 0.5 → fill 50 % + percent text
    // (Task 54: no `t = …` text, no wall clock).
    expect(taskbarOf(p).progress).toBe(0.5);
    expect(taskbarOf(p).timerText).toBe('');
    const fill = taskbarShadowOf(p).querySelector<HTMLElement>(
      '.taskbar-progress-fill'
    );
    expect(fill).not.toBeNull();
    expect(fill!.classList.contains('taskbar-progress-fill--determinate')).toBe(
      true
    );
    expect(fill!.style.width).toBe('50%');
    expect(taskbarOf(p).pctText).toBe('50 %');
    expect(
      taskbarShadowOf(p).querySelector('.taskbar-pct')?.textContent
    ).toBe('50 %');
    // The bar stays stable past two 100 ms ticks (no timer anymore).
    await flush(300);
    expect(taskbarOf(p).timerText).toBe('');
    expect(taskbarOf(p).pctText).toBe('50 %');
    release();
    await flush(100);
    await p.waitForChanges();
    expect(simViewer(p).jobQueue.jobs[0].status).toBe('done');
    // Second run WITHOUT samples → indeterminate again, no percent.
    let release2!: () => void;
    const promise2 = new Promise<void>((resolve) => {
      release2 = resolve;
    });
    simState.hold = { promise: promise2, release: release2 };
    simState.progress = [];
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(50);
    await p.waitForChanges();
    expect(simViewer(p).jobQueue.jobs[1].status).toBe('running');
    expect(taskbarOf(p).progress).toBeNull();
    expect(taskbarOf(p).timerText).toBe('');
    expect(taskbarOf(p).pctText).toBe('');
    const fill2 = taskbarShadowOf(p).querySelector<HTMLElement>(
      '.taskbar-progress-fill'
    );
    expect(fill2).not.toBeNull();
    expect(
      fill2!.classList.contains('taskbar-progress-fill--determinate')
    ).toBe(false);
    expect(fill2!.style.width).toBe('');
    expect(taskbarShadowOf(p).querySelector('.taskbar-pct')).toBeNull();
    await flush(300);
    expect(taskbarOf(p).timerText).toBe('');
    release2();
    await flush(100);
    await p.waitForChanges();
    expect(simViewer(p).jobQueue.jobs[1].status).toBe('done');
    // No job running → the progress track is hidden again.
    expect(taskbarOf(p).progress).toBeUndefined();
    expect(taskbarShadowOf(p).querySelector('.taskbar-progress')).toBeNull();
  });

  /* ---- Task 53 follow-up: status bar + full-width plot ---- */

  it('status bar (Task 53): the task bar docks inside `.status` (left), the parse data sits in `.status-data` (right); the i18n key moved to the span', async () => {
    const p = await page();
    await flush();
    const status = statusOf(p);
    // The task bar is a direct child of the status bar (left half).
    expect(status.querySelector('ws-taskbar')).not.toBeNull();
    // The parse data lives in the `.status-data` span (right half).
    const data = status.querySelector<HTMLElement>('.status-data');
    expect(data).not.toBeNull();
    // `data-i18n="statusReady"` moved from the bar to the span (the bar
    // now contains the task bar, whose texts must not be overwritten).
    expect(data!.getAttribute('data-i18n')).toBe('statusReady');
    expect(status.getAttribute('data-i18n')).toBeNull();
    // The bar is visible once the first status rendered (componentDidLoad →
    // applyLanguage → renderStatus → setStatus).
    expect(status.hidden).toBe(false);
    // The task bar host carries no light-DOM text → the bar's text is the
    // status-data span's text.
    expect(status.textContent).toBe(data!.textContent);
    expect(data!.textContent.length).toBeGreaterThan(0);
  });

  it('plot renders at the full panel width (Task 53): jsdom fallback `PLOT_WIDTH` (720), measured width on re-render', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    await clickTaskResult(p, 'job-1');
    const panel = resultPanelOf(p, 'job-1');
    const plot = plotSvgOf(panel);
    // jsdom has no layout → `clientWidth` 0 → fallback `PLOT_WIDTH` (720).
    expect(plot.getAttribute('viewBox')).toBe('0 0 720 400');
    // Measured width: stub `clientWidth`, re-render via a net click → the
    // viewBox now matches the measured element width (no letterboxing).
    Object.defineProperty(plot, 'clientWidth', {
      configurable: true,
      value: 800,
    });
    const target = panelShadowOf(panel).querySelector('[data-result-hits] [data-net="1"]');
    if (target === null) throw new Error('hit target for net 1 not found');
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(plot.getAttribute('viewBox')).toBe('0 0 800 400');
  });

  /* ---- Task 54 follow-ups (UI; docs „From Task 54") ---- */

  it('result tab open + switch to the main tab → `.result-panels` container hidden (Task 54: the canvas gets the full viewer again)', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    const panels = shadowOf(p).querySelector<HTMLElement>('[data-result-panels]');
    expect(panels).not.toBeNull();
    // No result tab yet → the container is hidden (main tab active).
    expect(panels!.hidden).toBe(true);
    // Open the result tab → the container shows (active panel inside).
    await clickTaskResult(p, 'job-1');
    expect(panels!.hidden).toBe(false);
    expect(simViewer(p).activeTab).toBe('job-1');
    // Back to the main tab → the container hides again (before the
    // fix it stayed displayed with `flex: 1` and occupied the top
    // half of the viewer).
    tabOf(p, 'main').querySelector<HTMLButtonElement>('.tab-label')!.click();
    await flush();
    expect(simViewer(p).activeTab).toBe('main');
    expect(canvasOf(p).hidden).toBe(false);
    expect(panels!.hidden).toBe(true);
  });

  it('task bar list rows carry the analysis text after the label (Task 54: `firstAnalysisLine` of the job netlist)', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    await openTaskList(p);
    const row = taskbarShadowOf(p).querySelector<HTMLElement>('.taskbar-row')!;
    expect(row.querySelector('.taskbar-label')?.textContent).toBe('Auftrag 1');
    // The reference netlist ends with `.op` (synthesis).
    expect(row.querySelector('.taskbar-analysis')?.textContent).toBe('.op');
  });

  it('completion toast (Task 54): `done` → visible with the job line; „Zeigen" opens the result tab; ✕ hides it; `error` → no toast', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    // Done → the toast is visible (bottom right) with heading + job line.
    const toast = toastOf(p);
    expect(toast.hidden).toBe(false);
    expect(toast.querySelector('.toast-heading')?.textContent).toBe(
      'Ergebnis fertig'
    );
    expect(toast.querySelector('[data-toast-job]')?.textContent).toBe(
      'Auftrag 1 · .op'
    );
    // „Zeigen" opens (focuses) the result tab and hides the toast.
    toast.querySelector<HTMLButtonElement>('.toast-show')!.click();
    await flush();
    await p.waitForChanges();
    expect(simViewer(p).activeTab).toBe('job-1');
    expect(tabOf(p, 'job-1')).not.toBeNull();
    expect(toast.hidden).toBe(true);
    // Menu runs only submit while the main tab is active → switch back.
    tabOf(p, 'main').querySelector<HTMLButtonElement>('.tab-label')!.click();
    await flush();
    // ✕ hides the toast without jumping (fresh run + tab close state).
    simState.error = 'simulation: kaputt';
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(100);
    await p.waitForChanges();
    // `error` → NO toast (errors stay reachable via the row button).
    expect(toast.hidden).toBe(true);
    simState.error = undefined;
    menuTitleOf(p, 'simulate').click();
    await flush();
    simEntryOf(p).click();
    await flush(100);
    await p.waitForChanges();
    expect(toast.hidden).toBe(false);
    toast.querySelector<HTMLButtonElement>('.toast-close')!.click();
    await flush();
    expect(toast.hidden).toBe(true);
    // The job-2 tab is still closed (✕ does not jump).
    expect(tabBarOf(p).querySelector('[data-tab="job-2"]')).toBeNull();
  });

  it('completion toast (Task 54): auto-dismiss after ~8 s; a second completion replaces the first toast', async () => {
    await seedReferenceLibrary();
    const p = await page();
    await flush();
    await loadAst(p);
    // First job → toast; a second completion replaces it (one at a time).
    await runSimulation(p);
    const toast = toastOf(p);
    expect(toast.hidden).toBe(false);
    expect(toast.querySelector('[data-toast-job]')?.textContent).toBe(
      'Auftrag 1 · .op'
    );
    await runSimulation(p);
    expect(toast.hidden).toBe(false);
    expect(toast.querySelector('[data-toast-job]')?.textContent).toBe(
      'Auftrag 2 · .op'
    );
    // Auto-dismiss: `TOAST_DISMISS_MS` (8 s) — real timers, extended
    // test timeout.
    await flush(8500);
    expect(toast.hidden).toBe(true);
  }, 20000);

  it('result panel snapshot carries the plan grid (Task 54): `<pattern>` + `rect.plan-grid` inside the viewport `<g>`, unique pattern id per panel', async () => {
    await seedReferenceLibrary();
    simState.ast = TRAN_AST;
    simState.result = TRAN_SIM_JSON;
    const p = await page();
    await flush();
    await loadAst(p);
    await runSimulation(p);
    await clickTaskResult(p, 'job-1');
    const svg = panelShadowOf(resultPanelOf(p, 'job-1')).querySelector(
      '[data-result-schematic]'
    );
    expect(svg).not.toBeNull();
    // The grid `<defs>` + `rect.plan-grid` are the FIRST children of the
    // viewport `<g>` (below all plan elements).
    const rect = svg!.querySelector('rect.plan-grid');
    expect(rect).not.toBeNull();
    const viewport = rect!.parentElement;
    expect(viewport).not.toBeNull();
    const defs = svg!.querySelector('defs');
    expect(defs).not.toBeNull();
    expect(viewport!.firstElementChild).toBe(defs);
    expect(viewport!.children[1]).toBe(rect);
    const pattern = svg!.querySelector('pattern');
    expect(pattern).not.toBeNull();
    expect(rect!.getAttribute('fill')).toBe(`url(#${pattern!.getAttribute('id')})`);
    // Grid bounds are set (visible viewBox fallback in jsdom).
    expect(rect!.getAttribute('width')).not.toBeNull();
    // Second panel → a SECOND unique pattern id (no `url(#…)` collision).
    // Menu runs only submit while the main tab is active → switch back.
    tabOf(p, 'main').querySelector<HTMLButtonElement>('.tab-label')!.click();
    await flush();
    await runSimulation(p);
    await clickTaskResult(p, 'job-2');
    const svg2 = panelShadowOf(resultPanelOf(p, 'job-2')).querySelector(
      '[data-result-schematic]'
    );
    expect(svg2).not.toBeNull();
    const pattern2 = svg2!.querySelector('pattern');
    expect(pattern2).not.toBeNull();
    expect(pattern2!.getAttribute('id')).not.toBe(pattern!.getAttribute('id'));
  });

  it('splash version line (Task 54): `v<version> · Build <YYYY-MM-DD HH:mm>` under the claim', async () => {
    const p = await page();
    await flush();
    const line = splashOf(p).querySelector<HTMLElement>('.splash-version');
    expect(line).not.toBeNull();
    expect(line!.textContent).toMatch(/^v\d+\.\d+\.\d+ · Build \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    // The footer line: „Später" left + the primary right (no library →
    // the primary is hidden; the setup button is gone entirely).
    expect(splashOf(p).querySelector('.splash-actions')).toBeNull();
    expect(splashOf(p).querySelector('[data-splash-setup]')).toBeNull();
    expect(splashPrimaryOf(p).hidden).toBe(true);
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

/* ==================================================================== *
 * Object selection (2026-12-13 user request): the status-bar center
 * span shows the `canvas-selection` report of `<ws-canvas>` (docs
 * „Behavior of `<app-root>`" → status bar).
 * ==================================================================== */

describe('<app-root> object selection: status-bar center span', () => {
  beforeEach((): void => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'de-DE',
    });
  });

  afterEach((): void => {
    Reflect.deleteProperty(navigator, 'language');
  });

  /** The center span of the status bar (`[data-selection]`). */
  function selSpan(p: SpecPage): HTMLElement {
    const el = p.root!.shadowRoot!.querySelector<HTMLElement>('[data-selection]');
    if (el === null) throw new Error('status-selection span not found');
    return el;
  }

  /** Fire a `canvas-selection` report on the `<ws-canvas>` host. */
  function report(p: SpecPage, labels: string[]): void {
    const canvas = p.root!.shadowRoot!.querySelector('ws-canvas');
    if (canvas === null) throw new Error('ws-canvas not found');
    canvas.dispatchEvent(
      new CustomEvent('canvas-selection', { detail: { labels } })
    );
  }

  it('fills the span: one label → selectionOne, several → selectionMany, empty → blank', async () => {
    const p = await page();
    const span = selSpan(p);
    expect(span.textContent).toBe('');

    report(p, ['R27']);
    expect(span.textContent).toBe('Ausgewählt: R27');

    report(p, ['R27', 'C1']);
    expect(span.textContent).toBe('Ausgewählt: 2 Objekte');

    report(p, []);
    expect(span.textContent).toBe('');
  });

  it('language change re-renders the selection text (de → en)', async () => {
    const p = await page();
    const span = selSpan(p);
    report(p, ['R27']);
    expect(span.textContent).toBe('Ausgewählt: R27');

    const sel = p.root!.shadowRoot!.querySelector<HTMLSelectElement>(
      'select[data-language-select]'
    );
    expect(sel).not.toBeNull();
    sel!.value = 'en';
    sel!.dispatchEvent(new Event('change'));
    await p.waitForChanges();
    expect(span.textContent).toBe('Selected: R27');

    report(p, ['R27', 'C1']);
    expect(span.textContent).toBe('Selected: 2 items');
  });
});

/* ==================================================================== *
 * Task 58: Simulation command dialog (docs „Simulation Command Dialog
 * (Task 58)"): the enriched `context-select` (`edit-directive` +
 * `directiveIndex`) opens the dialog with the parsed directive; OK
 * writes the directive in place into the AST; Cancel/✕/Escape discard.
 * ==================================================================== */

describe('<app-root> simulation command dialog (Task 58)', () => {
  beforeEach((): void => {
    // The selection block above switched the language to `en` via the
    // select — jsdom `localStorage` persists over the whole file, so the
    // stored value would win over `navigator.language` here.
    try {
      localStorage.removeItem('webspice.language');
    } catch {
      // no localStorage (Node env) → navigator only.
    }
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'de-DE',
    });
  });

  afterEach((): void => {
    Reflect.deleteProperty(navigator, 'language');
  });

  /** Schematic whose TEXTs are the given directives (`is_command`). */
  function schematicWith(texts: string[]): Schematic {
    return {
      version: null,
      sheet: null,
      wires: [],
      flags: [],
      bustaps: [],
      symbols: [],
      graphics: [],
      texts: texts.map((text, i) => ({
        x: 10,
        y: 10 + i * 20,
        align: 'Left',
        size: 4,
        is_command: true,
        text,
      })),
    };
  }

  /** The `<ws-canvas>` host with its `ast` prop set (data channel). */
  function canvasWith(p: SpecPage, ast: Schematic): HTMLElement {
    const c = p.root!.shadowRoot!.querySelector<HTMLElement>('ws-canvas');
    if (c === null) throw new Error('ws-canvas not found');
    (c as HTMLElement & { ast: Schematic | null }).ast = ast;
    return c;
  }

  function dialogOf(p: SpecPage): OverlayEl {
    const el = p.root!.shadowRoot!.querySelector<OverlayEl>('[data-sim-cmd]');
    if (el === null) throw new Error('sim-cmd dialog not found');
    return el;
  }

  function fieldOf(p: SpecPage, name: string): HTMLInputElement {
    const el = p.root!.shadowRoot!.querySelector<HTMLInputElement>(
      `input[data-simcmd-field="${name}"]`
    );
    if (el === null) throw new Error(`field ${name} not found`);
    return el;
  }

  function textFieldOf(p: SpecPage): HTMLInputElement {
    const el = p.root!.shadowRoot!.querySelector<HTMLInputElement>(
      'input[data-simcmd-text]'
    );
    if (el === null) throw new Error('text field not found');
    return el;
  }

  function okButtonOf(p: SpecPage): HTMLElement & { disabled?: boolean } {
    const el = p.root!.shadowRoot!.querySelector<HTMLElement & { disabled?: boolean }>(
      'ws-button[data-simcmd-ok]'
    );
    if (el === null) throw new Error('OK button not found');
    return el;
  }

  function errorElOf(p: SpecPage): HTMLElement {
    const el = p.root!.shadowRoot!.querySelector<HTMLElement>('[data-simcmd-error]');
    if (el === null) throw new Error('error element not found');
    return el;
  }

  /** Fire the enriched `context-select` (as `<ws-canvas>` re-fires it). */
  function selectDirective(p: SpecPage, index: number): void {
    const c = p.root!.shadowRoot!.querySelector('ws-canvas');
    if (c === null) throw new Error('ws-canvas not found');
    c.dispatchEvent(
      new CustomEvent('context-select', {
        detail: { id: 'edit-directive', directiveIndex: index },
      })
    );
  }

  it('`edit-directive` opens the dialog with the parsed `.tran` pre-filled', async () => {
    const p = await page();
    const ast = schematicWith(['!.tran 20u 10m']);
    viewer(p).ast = ast;
    canvasWith(p, ast);
    selectDirective(p, 0);

    const dlg = dialogOf(p);
    expect(dlg.open).toBe(true);
    // Transient tab active, DC op pnt page hidden.
    expect(
      p.root!.shadowRoot!.querySelector<HTMLElement>('[data-simcmd-page="op"]')!.hidden
    ).toBe(true);
    expect(
      p.root!.shadowRoot!.querySelector<HTMLElement>('[data-simcmd-page="tran"]')!.hidden
    ).toBe(false);
    // Fields + regenerated text (LTspice convention: Tprint = 0).
    expect(fieldOf(p, 'tstop').value).toBe('10m');
    expect(fieldOf(p, 'tstart').value).toBe('');
    expect(fieldOf(p, 'tmaxstep').value).toBe('');
    expect(textFieldOf(p).value).toBe('.tran 0 10m');
    // Valid → no error, OK enabled.
    expect(errorElOf(p).hidden).toBe(true);
    expect(okButtonOf(p).disabled).toBeFalsy();
  });

  it('the directive callback returns the edit entry only for `.tran`/`.op`', async () => {
    const p = await page();
    const ast = schematicWith([
      '!.tran 20u 10m',
      '!.lib foo.lib',
      '!.param R=1k',
      '!.op',
    ]);
    viewer(p).ast = ast;
    const v = viewer(p) as unknown as {
      buildDirectiveContextItems: (
        i: number
      ) => Array<{ id: string; label: string }>;
    };
    const items = (i: number): Array<{ id: string; label: string }> =>
      v.buildDirectiveContextItems(i);

    expect(items(0)).toHaveLength(1);
    expect(items(0)[0].id).toBe('edit-directive');
    expect(items(0)[0].label).toBe('Bearbeiten…');
    expect(items(1)).toEqual([]); // .lib → plain menu
    expect(items(2)).toEqual([]); // .param → plain menu
    expect(items(3)).toHaveLength(1); // .op → edit entry
  });

  it('OK writes the directive in place (position/align/size kept) and closes', async () => {
    const p = await page();
    const ast = schematicWith(['!.tran 20u 10m']);
    viewer(p).ast = ast;
    canvasWith(p, ast);
    selectDirective(p, 0);

    // Field change regenerates the text (last change wins).
    const tstop = fieldOf(p, 'tstop');
    tstop.value = '5m';
    tstop.dispatchEvent(new Event('input', { bubbles: true }));
    expect(textFieldOf(p).value).toBe('.tran 0 5m');

    okButtonOf(p).click();
    await p.waitForChanges();

    // The `!` prefix is re-added; position/align/size stay.
    expect(ast.texts[0].text).toBe('!.tran 0 5m');
    expect(ast.texts[0].x).toBe(10);
    expect(ast.texts[0].y).toBe(10);
    expect(ast.texts[0].align).toBe('Left');
    expect(ast.texts[0].size).toBe(4);
    expect(ast.texts[0].is_command).toBe(true);
    expect(dialogOf(p).open).toBe(false);
  });

  it('Cancel, ✕ and Escape close without changing the directive', async () => {
    const p = await page();
    const ast = schematicWith(['!.tran 20u 10m']);
    viewer(p).ast = ast;
    canvasWith(p, ast);

    // Cancel button.
    selectDirective(p, 0);
    p.root!.shadowRoot!
      .querySelector<HTMLElement>('ws-button[data-simcmd-cancel]')!
      .click();
    expect(dialogOf(p).open).toBe(false);

    // ✕ (header close button inside the dialog shadow).
    selectDirective(p, 0);
    dialogOf(p)
      .shadowRoot!.querySelector<HTMLElement>('.dialog-close-x')!
      .click();
    expect(dialogOf(p).open).toBe(false);

    // Escape (topmost of the Escape chain).
    selectDirective(p, 0);
    pressEscape();
    expect(dialogOf(p).open).toBe(false);

    // Nothing was written.
    expect(ast.texts[0].text).toBe('!.tran 20u 10m');
  });

  it('invalid manual text → `.sim-cmd-invalid` + OK disabled; a field change heals', async () => {
    const p = await page();
    const ast = schematicWith(['!.tran 20u 10m']);
    viewer(p).ast = ast;
    canvasWith(p, ast);
    selectDirective(p, 0);

    const tf = textFieldOf(p);
    tf.value = 'not a directive';
    tf.dispatchEvent(new Event('input', { bubbles: true }));
    expect(tf.classList.contains('sim-cmd-invalid')).toBe(true);
    expect(okButtonOf(p).disabled).toBe(true);

    // Changing a control above regenerates the text (heals the state).
    const tstop = fieldOf(p, 'tstop');
    tstop.value = '7m';
    tstop.dispatchEvent(new Event('input', { bubbles: true }));
    expect(tf.value).toBe('.tran 0 7m');
    expect(tf.classList.contains('sim-cmd-invalid')).toBe(false);
    expect(okButtonOf(p).disabled).toBeFalsy();
  });

  it('empty `Tstop` → inline error + OK disabled', async () => {
    const p = await page();
    const ast = schematicWith(['!.tran 20u 10m']);
    viewer(p).ast = ast;
    canvasWith(p, ast);
    selectDirective(p, 0);

    const tstop = fieldOf(p, 'tstop');
    tstop.value = '';
    tstop.dispatchEvent(new Event('input', { bubbles: true }));
    expect(errorElOf(p).hidden).toBe(false);
    expect(okButtonOf(p).disabled).toBe(true);
  });

  it('a valid manual `.op` text fills the fields and switches the tab on blur', async () => {
    const p = await page();
    const ast = schematicWith(['!.tran 20u 10m']);
    viewer(p).ast = ast;
    canvasWith(p, ast);
    selectDirective(p, 0);

    const tf = textFieldOf(p);
    tf.value = '.op';
    tf.dispatchEvent(new Event('input', { bubbles: true }));
    tf.dispatchEvent(new Event('blur'));

    expect(
      p.root!.shadowRoot!.querySelector<HTMLElement>('[data-simcmd-page="op"]')!.hidden
    ).toBe(false);
    expect(
      p.root!.shadowRoot!.querySelector<HTMLElement>('[data-simcmd-page="tran"]')!.hidden
    ).toBe(true);
    expect(tf.value).toBe('.op');
    expect(okButtonOf(p).disabled).toBeFalsy();
  });

  it('both tab pages share one grid container (constant card size)', async () => {
    const p = await page();
    const ast = schematicWith(['!.tran 20u 10m']);
    viewer(p).ast = ast;
    canvasWith(p, ast);
    selectDirective(p, 0);

    const root = p.root!.shadowRoot!;
    const pages = root.querySelector('.simcmd-pages');
    expect(pages).not.toBeNull();
    // Both pages are children of the shared grid container.
    expect(
      pages!.querySelector<HTMLElement>('[data-simcmd-page="tran"]')
    ).not.toBeNull();
    expect(
      pages!.querySelector<HTMLElement>('[data-simcmd-page="op"]')
    ).not.toBeNull();

    // Tab switch via the tab button: the `hidden` attribute still marks
    // the inactive page (CSS hides it with `visibility: hidden` — the
    // page stays in the layout, so the card size is constant).
    const opTab = root.querySelector<HTMLElement>('[data-simcmd-tab="op"]');
    opTab!.click();
    expect(
      root.querySelector<HTMLElement>('[data-simcmd-page="op"]')!.hidden
    ).toBe(false);
    expect(
      root.querySelector<HTMLElement>('[data-simcmd-page="tran"]')!.hidden
    ).toBe(true);
  });
});

/* ==================================================================== *
 * Symbol drag commit (Task 59, docs „Symbol drag (Task 59)"): the
 * canvas reports `symbol-drag-end` `{ indices, dx, dy }` — the viewer
 * applies `moveSymbolsWithWires` to its AST and re-renders.
 * ==================================================================== */

describe('<app-root> symbol drag commit (Task 59)', () => {
  /** Schematic: one `res` symbol (pins at world (40,40)/(90,40)) + one wire on the first pin. */
  function dragAst(): Schematic {
    return {
      version: null,
      sheet: null,
      wires: [{ x1: 40, y1: 40, x2: 0, y2: 40 }],
      flags: [],
      bustaps: [],
      graphics: [],
      symbols: [
        {
          name: 'res',
          x: 40,
          y: 40,
          orientation: 'R0',
          attributes: { InstName: 'R27', Value: '1k' },
          windows: [],
        },
      ],
      texts: [],
    };
  }

  function pinAsy(): AsySymbol {
    return {
      version: '4',
      symbolType: 'CELL',
      properties: {},
      windows: [],
      graphics: [],
      texts: [],
      pins: [
        { x: 0, y: 0, justification: 'NONE', offset: 0, properties: {} },
        { x: 50, y: 0, justification: 'NONE', offset: 0, properties: {} },
      ],
    };
  }

  /** Fire `symbol-drag-end` on the `<ws-canvas>` host (as the canvas does). */
  function fireDragEnd(
    p: SpecPage,
    detail: { indices: number[]; dx: number; dy: number }
  ): void {
    const c = p.root!.shadowRoot!.querySelector('ws-canvas');
    if (c === null) throw new Error('ws-canvas not found');
    c.dispatchEvent(new CustomEvent('symbol-drag-end', { detail }));
  }

  it('a drag commit moves the symbols, reroutes the wire orthogonally, re-renders and keeps the selection', async () => {
    const p = await page();
    const ast = dragAst();
    viewer(p).ast = ast;
    viewer(p).symbols = new Map([['res', pinAsy()]]);
    const c = p.root!.shadowRoot!.querySelector<HTMLElement>('ws-canvas');
    if (c === null) throw new Error('ws-canvas not found');
    (c as HTMLElement & { ast: Schematic | null }).ast = ast;
    await p.waitForChanges();

    const svg = svgOf(p);
    // CTM scale 1 → client px = world; stub the symbol box.
    (svg as unknown as { getScreenCTM: () => unknown }).getScreenCTM = () => ({
      a: 1, b: 0, c: 0, d: 1, e: 0, f: 0,
      inverse: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    });
    const sym = svg.querySelector('[data-sel="symbol"]') as SVGGElement;
    expect(sym).not.toBeNull();
    (sym as unknown as { getBoundingClientRect: () => unknown })
      .getBoundingClientRect = () => ({
      left: 24,
      top: 33,
      right: 56,
      bottom: 47,
    });
    const mk = (type: string, x: number, y: number): Event =>
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        clientX: x,
        clientY: y,
        button: 0,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      });

    // Select, then drag (20, 10) — the full gesture path.
    sym.dispatchEvent(mk('pointerdown', 40, 40));
    sym.dispatchEvent(mk('pointerup', 40, 40));
    sym.dispatchEvent(mk('pointerdown', 40, 40));
    sym.dispatchEvent(mk('pointermove', 60, 50));
    sym.dispatchEvent(mk('pointerup', 60, 50));
    await p.waitForChanges();

    // AST applied in place (moveSymbolsWithWires): orthogonal reroute.
    expect(ast.symbols[0].x).toBe(60);
    expect(ast.symbols[0].y).toBe(50);
    expect(ast.wires[0]).toEqual({
      x1: 60,
      y1: 50,
      x2: 0,
      y2: 40,
      via: [{ x: 0, y: 50 }],
    });
    // Re-render: the canvas shows the new state.
    const wire = svgOf(p).querySelector('polyline[data-wire-index="0"]');
    expect(wire).not.toBeNull();
    expect(wire!.getAttribute('points')).toBe('60,50 0,50 0,40');
    const sym2 = svgOf(p).querySelector('[data-sel="symbol"]');
    expect(sym2).not.toBeNull();
    expect(sym2!.getAttribute('transform')).toContain('translate(60 50)');
    // Sticky selection: the dragged symbol stays selected (follow-up
    // 2026-12-13).
    expect(sym2!.classList.contains('sel-glow')).toBe(true);
  });

  it('a zero delta changes nothing (no re-render side effects)', async () => {
    const p = await page();
    const ast = dragAst();
    viewer(p).ast = ast;
    viewer(p).symbols = new Map([['res', pinAsy()]]);
    const c = p.root!.shadowRoot!.querySelector<HTMLElement>('ws-canvas');
    if (c === null) throw new Error('ws-canvas not found');
    (c as HTMLElement & { ast: Schematic | null }).ast = ast;
    await p.waitForChanges();

    fireDragEnd(p, { indices: [0], dx: 0, dy: 0 });
    await p.waitForChanges();
    expect(ast.symbols[0].x).toBe(40);
    expect(ast.symbols[0].y).toBe(40);
    expect(ast.wires[0]).toEqual({ x1: 40, y1: 40, x2: 0, y2: 40 });
  });
});
