import { Component, Element, h } from '@stencil/core';
import {
  Box,
  contentBox,
  defaultConfig,
  renderSchematic,
  renderSymbolPreview,
  symbolLookupKey,
} from '../../../render/render';
import { libraryToArchive } from '../../../symbol-library/archive';
import {
  groupLibraryForExport,
  type ExportGroup,
} from '../../../symbol-library/export';
import {
  LibraryMeta,
  StoredModel,
  StoredSymbol,
  clearLibrary,
  loadLibrary,
} from '../../../symbol-library/idb';
import {
  buildSymbolsMap,
  importFromArchive,
  importFromDirectory,
  importFromZip,
} from '../../../symbol-library/symbol-library';
import { AsySymbol, Schematic } from '../../../types/ast';
import type { SimulationResult } from '../../../types/sim';
import { generateNetlist, netsFromAst, Nets } from '../../../sim/netlist';
import { extractBlockSubckts } from '../../../sim/block-extract';
import { formatOpReport } from '../../../sim/op-report';
import {
  dataFlagTextAnchor,
  DataFlag,
  evalDataFlag,
  formatDataFlagValue,
  parseDataFlags,
} from '../../../sim/dataflag';
import { ensureWasm, parseAsc, parseAsy, simulateOpCollect } from '../../../wasm';
import {
  format,
  localeOf,
  modelCounter,
  pluralSymbol,
  resolveLanguage,
  setLanguage,
  translations,
  type Language,
  type Translations,
} from '../../../i18n';
import {
  Point,
  ViewBox,
  centerContent,
  clampK,
  fitZoom,
  gridRect,
  panDelta,
  pinchStep,
  visibleViewBox,
  zoomTarget,
} from './viewport';

/**
 * `window.showDirectoryPicker()` (File System Access API; Chromium —
 * Secure Context). `null` when unavailable (then the „Verzeichnis…"
 * button is hidden; the file import action is always available, docs
 * „Nutzer-Symbolbibliothek (Web)" → „Quellen (Import)").
 */
function pickDirectory(): Promise<FileSystemDirectoryHandle> | null {
  if (typeof window === 'undefined') return null;
  const pw = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  return typeof pw.showDirectoryPicker === 'function' ? pw.showDirectoryPicker() : null;
}

/**
 * Schematic viewer: load a `.asc` file (picker/drag & drop), parse via WASM,
 * render as SVG. `.asy` symbol files (picker/drag & drop) replace the
 * library entry with the same base name (higher priority) and thus
 * resolve real symbol geometries instead of placeholder boxes (docs
 * „Web-Frontend“). Pan (free drag with mouse/stylus/touch, primary
 * button, no Space; cursor `grab`→`grabbing`; 1:1 at every
 * zoom factor) + zoom (wheel around the cursor, `+`/`−`/`1:1`/`Fit`) via
 * a `transform: translate scale` on `<g class="viewport">`
 * (Task 17; Space gating removed in Task 19).
 *
 * Note: the status/error domains are updated imperatively, not via
 * `@State`. A re-render would remove the content rendered imperatively
 * into the `<svg>` (Stencil only patches declarative VNodes); this keeps
 * the last successful rendering visible on errors.
 */
@Component({
  tag: 'schematic-viewer',
  styleUrl: 'schematic-viewer.css',
  shadow: true,
})
export class SchematicViewer {
  @Element() el!: HTMLElement;

  private svgEl: SVGSVGElement | null = null;
  private viewportEl: SVGElement | null = null;
  /**
   * Plan grid `<rect>` (User-Request 2026-11-29): first children in the
   * viewport `<g>` (pattern + rect), so grid and plan carry the same
   * transform; bounds set by `applyTransform` via `gridRect`.
   */
  private gridRectEl: SVGRectElement | null = null;
  private box: Box | null = null;
  private k = 1;
  private tx = 0;
  private ty = 0;
  private panning = false;
  /**
   * All active pointers (Task 21): `pointerId →` last position
   * (client pixels). Insertion order = touch order — the **first two**
   * form the pinch gesture (docs „Verhalten" → Pinch-Zoom); three or
   * more pointers have no effect on `k`/`t`.
   */
  private pointers = new Map<number, Point>();
  /** Position of the oldest active pointer (pan start reference, kept). */
  private lastClient: Point | null = null;
  /**
   * Pinch reference of the running 2-pointer gesture (Task 21):
   * midpoint (viewBox units), distance (client pixels) and `k`
   * of the last step — set on the 2nd finger down, updated on every
   * pinch step, `null` outside a pinch.
   */
  private pinchState: {
    prevMid: Point;
    dist: number;
    k: number;
  } | null = null;
  private statusEl: HTMLElement | null = null;
  private errorEl: HTMLElement | null = null;
  /**
   * The renderer's only symbol-resolution access (`render.ts` stays
   * pure): library (IndexedDB) + session override; priority per docs
   * „Nutzer-Symbolbibliothek (Web)".
   */
  private symbols = new Map<string, AsySymbol>();
  /** Library state from storage (IndexedDB `webspice-symbols`). */
  private librarySymbols: StoredSymbol[] = [];
  /** Stored LTspice models (Task 32, `models` store) — counters/export. */
  private libraryModels: StoredModel[] = [];
  /** Library `meta` (import label/`parsed`) — `null` = empty DB. */
  private libraryMeta: LibraryMeta | null = null;
  /**
   * Single `.asy` upload (session, highest priority; docs „Quellen
   * (Import)"); replaces the library entry with the same name.
   */
  private sessionSymbol: { name: string; symbol: AsySymbol } | null = null;
  /** File System Access API available? (Chromium, Secure Context). */
  private readonly canPickDirectory: boolean =
    typeof window !== 'undefined' &&
    typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      'function';
  /** Hidden file-import input of Settings (Task 29, `.zip`/`.json`). */
  private importFileInputEl: HTMLInputElement | null = null;
  /** Hidden file input for „Open…" in the File menu (`.asc`, Task 22). */
  private ascInputEl: HTMLInputElement | null = null;
  /** Hidden file input for „Open Symbol…" in the File menu (`.asy`, Task 22). */
  private asyInputEl: HTMLInputElement | null = null;
  /** Splash card (Task 25, `data-splash`), toggled imperatively via `hidden`. */
  private splashEl: HTMLElement | null = null;
  /** Hero strip (Task 25): `hidden` on `<img>` failure (onerror). */
  private splashHeroEl: HTMLElement | null = null;
  /** Primary splash CTA (Task 25, „Schematic öffnen"; A11y focus when shown). */
  private splashCtaEl: HTMLButtonElement | null = null;
  /** „Bibliothek einrichten" (Task 25): visible when no library exists. */
  private setupBtnEl: HTMLButtonElement | null = null;
  /** Setup wizard over the splash (Task 25, `data-wizard`), imperatively via `hidden`. */
  private wizardEl: HTMLElement | null = null;
  /** Current wizard step (1 = welcome, 2 = source, 3 = progress/result). */
  private wizardStep = 1;
  /** Import source chosen in step 2 (directory path); zip starts immediately. */
  private wizardSource: {
    kind: 'dir';
    handle: FileSystemDirectoryHandle;
    name: string;
  } | null = null;
  /**
   * Task 26: display-only label of the chosen source (`dir.name` or
   * zip `file.name`) — shown as the „Quelle: …" line in step 2
   * (`data-wizard-source`) and as the first line of step 3; reset in
   * `openWizard`/`closeWizard`.
   */
  private wizardSourceLabel: string | null = null;
  /** Step-3 state: `null` = „Import läuft…", otherwise result (success/error). */
  private wizardResult: {
    ok: boolean;
    text: string;
    parsed?: number;
    /** Model count of the import run (Task 32, for the `applyLanguage` rebuild). */
    models?: number;
    source?: string;
  } | null = null;
  /** Wizard step 3: status line (`data-wizard-status`). */
  private wizardStatusEl: HTMLElement | null = null;
  /** Wizard step 3: red error line (`data-wizard-error`). */
  private wizardErrorEl: HTMLElement | null = null;
  /** Wizard step 3: footer (visible only on error). */
  private wizardFoot3El: HTMLElement | null = null;
  /**
   * Task 26: wizard step-3 „Fertig" footer (`data-wizard-foot-ok`),
   * visible only on success; `onWizardDone` closes only the wizard.
   */
  private wizardFootOkEl: HTMLElement | null = null;
  /**
   * Task 26: throbber (step 3, `.wizard-throbber`): `.is-active`
   * exactly while `wizardStep === 3` and `wizardResult === null`.
   */
  private wizardThrobberEl: HTMLElement | null = null;
  /**
   * Task 36: progress state of the running directory import
   * (wizard step 3): `done`/`total` from the `onProgress` callback of
   * `importFromDirectory()`; `null` before the first callback and after
   * completion — the bar shows the Zip path instead
   * (throbber; `wizardSource === null`).
   */
  private wizardProgress: { done: number; total: number } | null = null;
  /** Task 36: progress bar container (step 3, `[data-wizard-progress]`). */
  private wizardProgressEl: HTMLElement | null = null;
  /** Task 36: bar fill (`.wizard-progress-fill`; `width: %`). */
  private wizardProgressFillEl: HTMLElement | null = null;
  /** Task 36: progress text (`.wizard-progress-text`; `done/total (pct %)`). */
  private wizardProgressTextEl: HTMLElement | null = null;
  /**
   * Task 36: wizard opened from Settings → „Verzeichnis…" — closing it
   * („Fertig"/„Später"/✕) only closes the wizard, Settings stays open,
   * and „Später" does **not** end the start experience.
   */
  private wizardFromSettings = false;
  /** „Import starten" button (wizard step 2; enabled with a chosen source). */
  private wizardStartBtnEl: HTMLButtonElement | null = null;
  /** Wizard's own hidden Zip input (Task 25; separate from Settings). */
  private wizardZipInputEl: HTMLInputElement | null = null;
  /** „keine Datei geladen" watermark on the canvas (Task 25). */
  private noFileEl: HTMLElement | null = null;
  /** Menubar (Task 22, `.menubar`): carrier of the 4 menu panels. */
  private menubarEl: HTMLElement | null = null;
  /** Settings window (Task 22, `data-settings`), imperative via `hidden`. */
  private settingsEl: HTMLElement | null = null;
  /** Status line of the „Bibliothek" section (Task 22, `data-settings-status`). */
  private settingsStatusEl: HTMLElement | null = null;
  /** Info window (Task 22, Help → „Info", `data-info`), imperative via `hidden`. */
  private infoEl: HTMLElement | null = null;
  /** Library window (Task 27, `data-library`), imperative via `hidden`. */
  private libraryEl: HTMLElement | null = null;
  /**
   * Task 28: drag offset of the dialog cards (per card; reset on close
   * — see „Verhalten" → „Dialog-Header").
   */
  private dialogOffsets = new Map<Element, { x: number; y: number }>();
  /** Task 28: ongoing header drag (`pointerdown` → window `pointerup`/cancel). */
  private dialogDrag: {
    card: HTMLElement;
    overlay: HTMLElement;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null = null;
  /** Status line of the library window (Task 27, `data-library-status`). */
  private libraryStatusEl: HTMLElement | null = null;
  /** Search field of the library window (Task 27, `data-library-search`). */
  private librarySearchEl: HTMLInputElement | null = null;
  /** Symbol list of the library window (Task 27, `data-library-list`). */
  private libraryListEl: HTMLElement | null = null;
  /** Preview SVG of the library window (Task 27, `[data-library-preview]`). */
  private libraryPreviewEl: SVGSVGElement | null = null;
  /** „Export…" (Task 27, renamed in Task 29): `disabled` when the library is empty. */
  private libraryExportBtnEl: HTMLButtonElement | null = null;
  /** Search filter text of the library window (Task 27, live on `input`). */
  private libraryQuery = '';
  /** Selected library entry (Task 27; row click → preview). */
  private librarySelected: string | null = null;
  /** Last successfully loaded schematic (re-render on `.asy` swap). */
  private ast: Schematic | null = null;
  /**
   * Active language (Task 31, i18n): field initializer — set before the
   * first render (`resolveLanguage()`); switching is imperative
   * (`applyLanguage()`), not a `@State`.
   */
  private language: Language = resolveLanguage();
  /**
   * Last successfully loaded schematic (Task 31): data for
   * `renderStatus()` so the parse status can be rebuilt on language change.
   */
  private lastFile: { name: string; bytes: number; ms: number } | null = null;
  /** Settings language select (Task 31, `data-language-select`). */
  private languageSelectEl: HTMLSelectElement | null = null;
  /** Simulation dialog (Task 33, `data-sim`), imperative via `hidden`. */
  private simEl: HTMLElement | null = null;
  /** Body of the simulation dialog (Task 33, `[data-sim-body]`). */
  private simBodyEl: HTMLElement | null = null;
  /**
   * „OK" footer button of the simulation dialog (2026-12-07,
   * `[data-sim-ok]`): hidden while the run is going, shown (and the
   * duration line added) when the run finishes (docs „Verhalten
   * `<schematic-viewer>`" → „Simulations-Dialog").
   */
  private simOkEl: HTMLButtonElement | null = null;
  /**
   * Run bookkeeping of the simulation dialog (2026-12-07): start
   * timestamp (`performance.now()`), the live-timer interval handle
   * and the dismiss flag — closing the dialog mid-run keeps it closed
   * at the end (no re-pop) (docs „Ergebnis-Darstellung auf dem Plan"
   * → „Simulations-Dialog mit Timer").
   */
  private simRunStartedAt: number | null = null;
  private simTimerHandle: number | null = null;
  private simDialogDismissed = false;
  /** Hover-hint tooltip over the canvas (2026-12-06, `[data-sim-hint]`). */
  private simHintEl: HTMLElement | null = null;
  /** `.canvas` element: positioning reference for the hover hint. */
  private canvasEl: HTMLElement | null = null;
  /** `<g data-sim-labels>` in the viewport `<g>` (2026-12-06); pans with the plan. */
  private simLabelGroupEl: SVGGElement | null = null;
  /** DATAFLAG lines of the loaded plan (parsed from `ast.extras`). */
  private simDataFlags: DataFlag[] = [];
  /** Net machinery of the loaded plan (`nameAt` for `$`/hover resolution). */
  private simNets: Nets | null = null;
  /** Last `.op` result of the loaded plan (`null` → labels `???`, no hints). */
  private simResult: SimulationResult | null = null;
  /** „`.op`-Analyse starten" (Task 33): `disabled` until a schematic is loaded. */
  private simMenuBtnEl: HTMLButtonElement | null = null;
  /** Export window (Task 36, `data-export`), imperative via `hidden`. */
  private exportEl: HTMLElement | null = null;
  /** Category list of the export window (Task 36, `[data-export-list]`). */
  private exportListEl: HTMLElement | null = null;
  /** „Exportieren" (Task 36, `[data-export-run]`); `disabled` without a selection. */
  private exportRunBtnEl: HTMLButtonElement | null = null;
  /** Last rendered export groups (Task 36; rebuild on language change). */
  private exportGroups: ExportGroup[] = [];

  /**
   * App start: load the library from IndexedDB before the first render
   * (docs „Nutzer-Symbolbibliothek (Web)" → „Import-Semantik"); an empty DB
   * is not an error state (placeholder boxes).
   */
  private async startLibrary(): Promise<void> {
    try {
      await this.reloadLibrary();
      // Initial state (docs „Verhalten"): library label resp.
      // „keine Symbol-Bibliothek" (empty DB is not an error state).
      this.setStatus(this.libraryTail() + this.resolutionTail());
      // Start experience (Task 25, docs „Start-Erlebnis (Task 25)"): splash
      // always at app start; setup wizard on top additionally when no
      // library has been imported.
      this.showSplash();
      this.syncSetupButton();
      if (this.libraryMeta === null) {
        this.openWizard(1);
      }
    } catch (err) {
      // IDB/I/O error: existing error panel; previous state stays.
      // Start experience could not come up → show no-file state.
      this.setError(typeof err === 'string' ? err : String(err));
      this.showNoFile();
    }
  }

  /**
   * Reloads the library (IndexedDB) into the `symbols` map (session
   * override stays in effect) and re-renders a loaded schematic.
   */
  private async reloadLibrary(): Promise<void> {
    const load = await loadLibrary();
    this.librarySymbols = load.symbols;
    this.libraryModels = load.models;
    this.libraryMeta = load.meta;
    this.symbols = buildSymbolsMap(load.symbols, this.sessionSymbol);
    this.refreshSchematic();
    this.updateSettingsStatus();
    this.syncLibraryExportButton();
  }

  /**
   * Shared completion of an import (docs „Bibliotheks-Aktionen"):
   * merge write (upsert, Task 27) → reload library →
   * status line `Bibliothek: <source> · <n> Symbole` (`<n>` =
   * library size; for archive import the `success` line instead).
   * Errors (broken file, IDB, I/O): existing error panel **always**;
   * the previous state (library, last rendering) stays visible.
   * `fromWizard` (Task 25/26): the wizard path shows **first** step 3
   * „Import läuft…" + throbber (`wizardResult === null`; set by the
   * wizard handlers), then the result here: success → success line +
   * „Fertig" footer (`data-wizard-foot-ok`; **no auto-close** — „Fertig"
   * only closes the wizard); error → red step-3 line, wizard stays open
   * at step 3 („Zurück" → step 2, „Später" ends the experience).
   */
  private async finalizeImport(
    importRun: () => Promise<LibraryMeta>,
    opts?: { fromWizard?: boolean; success?: (meta: LibraryMeta) => string },
  ): Promise<void> {
    const fromWizard = opts !== undefined && opts.fromWizard === true;
    const success = opts !== undefined ? opts.success : undefined;
    try {
      const meta = await importRun();
      await this.reloadLibrary();
      this.setError(null);
      this.syncSetupButton();
      this.hideNoFile();
      if (success !== undefined) {
        // Path-specific success line (Task 27: archive import).
        this.setStatus(success(meta) + this.resolutionTail());
      } else {
        // `<n>` = library size (union of all imports, Task 27) — for a fresh
        // import into the empty library identical to `meta.parsed`.
        this.setStatus(this.libraryTail() + this.resolutionTail());
      }
      if (fromWizard) {
        // Wizard (Task 26): step 3 (set by the handler) now shows
        // the success line + „Fertig" footer; **no auto-close** —
        // „Fertig" only closes the wizard, splash stays open
        // (docs „Start-Erlebnis (Task 25)").
        this.wizardResult = {
          ok: true,
          text: this.fmt('wizardSuccess', {
            symbol: pluralSymbol(this.language, meta.parsed),
            model: modelCounter(this.language, meta.models),
            source: meta.source,
          }),
          parsed: meta.parsed,
          models: meta.models,
          source: meta.source,
        };
        this.renderWizard();
      } else {
        // Non-wizard paths (Settings, Task 22/23): close the window.
        this.hideSplash();
        this.closeSettings();
        this.closeWizard();
      }
    } catch (err) {
      // No hard error state for the viewer (docs „Import-Semantik");
      // the main error panel is always set.
      const message = typeof err === 'string' ? err : String(err);
      this.setError(message);
      if (fromWizard) {
        // Wizard (Task 26) stays open at step 3: red error line
        // + „Zurück"/„Später"; throbber inactive (result present),
        // „Fertig" footer stays hidden (docs „Start-Erlebnis").
        this.wizardResult = { ok: false, text: message };
        this.renderWizard();
      }
    }
  }

  /**
   * „Verzeichnis…" (Settings, Task 36): choose a directory via the File
   * System Access API and open the import wizard at step 2 with the
   * chosen source (`z-index:40`, above Settings; import + progress bar
   * run inside the wizard). Cancellation by the user
   * is not an error (wizard stays closed, silently).
   */
  private async chooseDirectory(): Promise<void> {
    const pick = pickDirectory();
    if (pick === null) return;
    let dir: FileSystemDirectoryHandle;
    try {
      dir = await pick;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      this.setError(typeof err === 'string' ? err : String(err));
      return;
    }
    this.openWizard(2, { kind: 'dir', handle: dir, name: dir.name }, true);
  }

  /**
   * Library label for the status line (docs „Verhalten" + „UI"):
   * `Bibliothek: <source> · <n> Symbole` resp. `keine Symbol-Bibliothek`
   * when none imported. `<n>` = library size (union of all
   * stored symbols, Task 27 — `meta.parsed` only counted the
   * last import run).
   */
  private libraryTail(): string {
    const meta = this.libraryMeta;
    if (meta === null) return this.tr('libraryNone');
    return this.fmt('library', {
      source: meta.source,
      symbol: pluralSymbol(this.language, this.librarySymbols.length),
      model: modelCounter(this.language, this.libraryModels.length),
    });
  }

  /** „Datei importieren…" (Task 29): clicks the hidden file import input. */
  private openImportFilePicker(): void {
    this.importFileInputEl?.click();
  }

  /**
   * „Datei importieren…" (Task 29, Settings): one input for `.zip`
   * **and** `.json` (`accept=".zip,.json"`, `data-import-file-input`),
   * routing by file extension (docs „Quellen (Import)"): `.zip` →
   * `importFromZip`, `.json` → `importFromArchive` (merge,
   * `archiveSuccess` line like the `.json` drop path), other extensions
   * → ignored (no import, no error).
   */
  private onImportFileChange = (ev: Event): void => {
    const input = ev.target as HTMLInputElement;
    const file =
      input.files !== null && input.files.length > 0 ? input.files[0] : null;
    input.value = '';
    if (file === null) return;
    const name = file.name.toLowerCase();
    if (name.endsWith('.zip')) {
      void this.finalizeImport(() => importFromZip(file));
      return;
    }
    if (name.endsWith('.json')) {
      void this.finalizeImport(() => importFromArchive(file), {
        success: this.archiveSuccess,
      });
      return;
    }
  };

  /**
   * „Bibliothek entfernen": empties both object stores (docs „Cache");
   * the session override is preserved (its own layer).
   */
  private async removeLibrary(): Promise<void> {
    try {
      await clearLibrary();
      this.librarySymbols = [];
      this.libraryModels = [];
      this.libraryMeta = null;
      this.symbols = buildSymbolsMap([], this.sessionSymbol);
      this.refreshSchematic();
      this.setError(null);
      this.setStatus(this.tr('libraryRemoved') + this.resolutionTail());
      this.updateSettingsStatus();
      this.syncLibraryExportButton();
      // Task 25: „Bibliothek einrichten" visible again (no auto-reopen
      // of the splash; the button reopens the wizard starting at step 1).
      this.syncSetupButton();
    } catch (err) {
      this.setError(typeof err === 'string' ? err : String(err));
    }
  }

  componentDidLoad(): void {
    const root = this.el.shadowRoot;
    if (root === null) return;
    const svg = root.querySelector('svg');
    this.svgEl = svg !== null ? (svg as SVGSVGElement) : null;
    this.statusEl = root.querySelector('.status');
    this.errorEl = root.querySelector('.error-panel');
    // Start experience (Task 25): splash + setup wizard + no-file watermark.
    this.splashEl = root.querySelector('[data-splash]');
    this.splashHeroEl = root.querySelector('.splash-hero');
    this.splashCtaEl = root.querySelector('[data-splash] .splash-primary') as HTMLButtonElement | null;
    this.setupBtnEl = root.querySelector('[data-splash-setup]') as HTMLButtonElement | null;
    this.wizardEl = root.querySelector('[data-wizard]');
    this.wizardStatusEl = root.querySelector('[data-wizard-status]');
    this.wizardErrorEl = root.querySelector('[data-wizard-error]');
    this.wizardFoot3El = root.querySelector('[data-wizard-foot3]');
    this.wizardFootOkEl = root.querySelector('[data-wizard-foot-ok]');
    this.wizardThrobberEl = root.querySelector('[data-wizard-throbber]');
    // Task 36: progress bar (step 3, directory import).
    this.wizardProgressEl = root.querySelector('[data-wizard-progress]');
    this.wizardProgressFillEl = root.querySelector('.wizard-progress-fill');
    this.wizardProgressTextEl = root.querySelector('.wizard-progress-text');
    this.wizardStartBtnEl = root.querySelector('[data-wizard-start]') as HTMLButtonElement | null;
    this.wizardZipInputEl = root.querySelector('input[data-wizard-zip]') as HTMLInputElement | null;
    this.noFileEl = root.querySelector('.no-file');
    this.menubarEl = root.querySelector('.menubar');
    this.settingsEl = root.querySelector('[data-settings]');
    this.settingsStatusEl = root.querySelector('[data-settings-status]');
    this.languageSelectEl = root.querySelector(
      'select[data-language-select]'
    ) as HTMLSelectElement | null;
    this.infoEl = root.querySelector('[data-info]');
    // Task 27: library window (imperative, like Settings).
    this.libraryEl = root.querySelector('[data-library]');
    this.libraryStatusEl = root.querySelector('[data-library-status]');
    this.librarySearchEl = root.querySelector('[data-library-search]') as
      | HTMLInputElement
      | null;
    this.libraryListEl = root.querySelector('[data-library-list]');
    this.libraryPreviewEl = root.querySelector('svg[data-library-preview]');
    this.libraryExportBtnEl = root.querySelector('[data-library-export]') as
      | HTMLButtonElement
      | null;
    // Task 33: simulation dialog (imperative, like Settings).
    this.simEl = root.querySelector('[data-sim]');
    this.simBodyEl = root.querySelector('[data-sim-body]');
    // 2026-12-07: „OK" footer button; hover hint + canvas positioning ref.
    this.simOkEl = root.querySelector('[data-sim-ok]') as HTMLButtonElement | null;
    this.simHintEl = root.querySelector('[data-sim-hint]');
    this.canvasEl = root.querySelector('.canvas');
    // Task 36: export window (imperative, like Settings).
    this.exportEl = root.querySelector('[data-export]');
    this.exportListEl = root.querySelector('[data-export-list]');
    this.exportRunBtnEl = root.querySelector('[data-export-run]') as
      | HTMLButtonElement
      | null;
    this.syncSimMenu();
    // Task 22 (docs „Menüleiste"): click outside + Escape close —
    // document listener, removed again on detach.
    document.addEventListener('click', this.onDocClick);
    document.addEventListener('keydown', this.onDocKeydown);
    // Task 30: reset grid bounds on window resize/rotation.
    window.addEventListener('resize', this.onWindowResize);
    // Task 31: apply the resolved language (select sync + dynamic texts).
    this.applyLanguage();
    void this.startLibrary();
  }

  componentWillUnmount(): void {
    document.removeEventListener('click', this.onDocClick);
    document.removeEventListener('keydown', this.onDocKeydown);
    window.removeEventListener('resize', this.onWindowResize);
    // 2026-12-07: stop the simulation live-timer interval.
    this.stopSimTimer();
    // Task 28: end ongoing dialog drag (detach window listeners).
    if (this.dialogDrag !== null) this.onDialogDragEnd();
  }

  private setStatus(text: string): void {
    if (this.statusEl !== null) {
      this.statusEl.textContent = text;
      this.statusEl.hidden = false;
    }
  }

  private setError(message: string | null): void {
    if (this.errorEl !== null) {
      this.errorEl.hidden = message === null;
      this.errorEl.textContent = message !== null ? message : '';
    }
  }

  /* ------------------------------------------------------------------ *
   * Language / i18n (Task 31)
   * ------------------------------------------------------------------ */

  /** Translate a key (Task 31). */
  private tr(key: keyof Translations): string {
    return translations[this.language][key];
  }

  /** Translate a key and fill `{key}` placeholders (Task 31). */
  private fmt(key: keyof Translations, values: Record<string, string>): string {
    return format(translations[this.language][key], values);
  }

  /**
   * Central status line (Task 31): derived from the current state —
   * schematic loaded → full parse status from the stored
   * `lastFile`, otherwise `libraryTail() + resolutionTail()`.
   */
  private renderStatus(): void {
    if (this.statusEl === null) return;
    let text: string;
    if (this.ast !== null && this.lastFile !== null) {
      const r = this.resolution();
      text = this.fmt('parseStatus', {
        name: this.lastFile.name,
        bytes: String(this.lastFile.bytes),
        ms: String(this.lastFile.ms),
        wires: String(this.ast.wires.length),
        flags: String(this.ast.flags.length),
        bustaps: String(this.ast.bustaps.length),
        symbols: String(this.ast.symbols.length),
        texts: String(this.ast.texts.length),
        graphics: String(this.ast.graphics.length),
        resolved: String(r.resolved),
        total: String(r.total),
        library: this.libraryTail(),
      });
    } else {
      text = this.libraryTail() + this.resolutionTail();
    }
    this.setStatus(text);
  }

  /**
   * Apply the active language (Task 31): all static UI texts
   * (`data-i18n`), aria-labels (`data-i18n-aria`), search placeholder;
   * rebuild dynamic texts (status, settings status, library
   * status and list, wizard); sync the language select.
   * No re-render — the imperatively rendered SVG is preserved.
   */
  private applyLanguage(): void {
    const root = this.el.shadowRoot;
    if (root !== null) {
      for (const el of Array.from(root.querySelectorAll<HTMLElement>(
        '[data-i18n]'
      ))) {
        const key = el.getAttribute('data-i18n');
        if (key !== null) el.textContent = this.tr(key as keyof Translations);
      }
      for (const el of Array.from(
        root.querySelectorAll<HTMLElement>('[data-i18n-aria]')
      )) {
        const key = el.getAttribute('data-i18n-aria');
        if (key !== null) el.setAttribute('aria-label', this.tr(key as keyof Translations));
      }
    }
    if (this.librarySearchEl !== null) {
      this.librarySearchEl.placeholder = this.tr('librarySearchPlaceholder');
    }
    // Rebuild the wizard result text (success) for the current language.
    if (this.wizardResult !== null && this.wizardResult.ok) {
      const parsed = this.wizardResult.parsed ?? 0;
      const models = this.wizardResult.models ?? 0;
      this.wizardResult.text = this.fmt('wizardSuccess', {
        symbol: pluralSymbol(this.language, parsed),
        model: modelCounter(this.language, models),
        source: this.wizardResult.source ?? '',
      });
    }
    // Dynamic texts.
    this.renderStatus();
    this.updateSettingsStatus();
    this.renderLibraryStatus();
    this.renderLibraryList();
    this.renderWizard();
    // Task 36: re-render the open export window (labels/counters) in the
    // new language — existing checkbox selection is preserved.
    if (this.exportEl !== null && !this.exportEl.hidden) {
      this.renderExport(true);
    }
    // Sync the language select.
    if (this.languageSelectEl !== null) {
      this.languageSelectEl.value = this.language;
    }
  }

  /**
   * Language select (Task 31): persist the new language and apply it
   * immediately (all UI texts, no re-render).
   */
  private onLanguageChange = (ev: Event): void => {
    const input = ev.target as HTMLSelectElement;
    const lang = input.value;
    if (lang === 'de' || lang === 'en') {
      this.language = lang;
      setLanguage(lang);
      this.applyLanguage();
    }
  };

  /* ------------------------------------------------------------------ *
   * Start experience: splash + setup wizard + no-file (Task 25)
   * ------------------------------------------------------------------ */

  /** „Bibliothek einrichten" visible as long as there is no library (Task 25). */
  private syncSetupButton(): void {
    const btn = this.setupBtnEl;
    if (btn !== null) btn.hidden = this.libraryMeta !== null;
  }

  /**
   * Show the splash (Task 25); A11y (docs „Start-Erlebnis (Task 25)"):
   * focus on the primary CTA.
   */
  private showSplash(): void {
    if (this.splashEl !== null) {
      this.splashEl.hidden = false;
    }
    // While splash/wizard are visible the watermark stays away.
    this.showNoFile();
    if (this.splashCtaEl !== null) this.splashCtaEl.focus();
  }

  /** Hide the splash („Später", file success, import success). */
  private hideSplash(): void {
    if (this.splashEl !== null) {
      this.splashEl.hidden = true;
    }
  }

  /**
   * Open the setup wizard at step `step` (1 = welcome) — above the
   * splash **and** Settings (`z-index:40`, Task 36), imperative, no
   * `@State`, no Escape/backdrop close (docs „Start-Erlebnis
   * (Task 25)"). Task 36: optionally with a preselected directory source
   * (`source`; step 2) and `fromSettings` (Settings „Verzeichnis…").
   */
  private openWizard(
    step: number,
    source?: { kind: 'dir'; handle: FileSystemDirectoryHandle; name: string },
    fromSettings = false,
  ): void {
    this.wizardStep = step;
    this.wizardSource = source ?? null;
    this.wizardSourceLabel = source !== undefined ? source.name : null;
    this.wizardResult = null;
    this.wizardProgress = null;
    this.wizardFromSettings = fromSettings;
    if (this.wizardEl !== null) this.wizardEl.hidden = false;
    this.renderWizard();
    this.focusWizardCta();
  }

  /** Close the setup wizard and reset to step 1 (fresh start). */
  private closeWizard(): void {
    const overlay = this.wizardEl;
    if (overlay !== null) {
      overlay.hidden = true;
      // Task 28: reset the card drag offset (next opening centered).
      this.resetDialogOffset(overlay.querySelector('.wizard'));
    }
    this.wizardStep = 1;
    this.wizardSource = null;
    this.wizardSourceLabel = null;
    this.wizardResult = null;
    this.wizardProgress = null;
    this.wizardFromSettings = false;
    this.renderWizard();
  }

  /**
   * Render the wizard imperatively: step visibility, „Import starten"
   * (enabled with a chosen source), step-3 state (running/success/error),
   * source display (`data-wizard-source`), throbber (`data-wizard-throbber`)
   * and „Fertig" footer (`data-wizard-foot-ok`) — Task 26.
   */
  private renderWizard(): void {
    const root = this.wizardEl;
    if (root === null) return;
    for (let i = 1; i <= 3; i += 1) {
      const stepEl = root.querySelector<HTMLElement>(`[data-wizard-step="${i}"]`);
      if (stepEl !== null) stepEl.hidden = i !== this.wizardStep;
    }
    if (this.wizardStartBtnEl !== null) {
      this.wizardStartBtnEl.disabled = this.wizardSource === null;
    }
    // Task 26: source display — step 2 (below the selection buttons) and
    // first line of step 3; without a selection: placeholder.
    const sourceText =
      this.wizardSourceLabel !== null
        ? this.fmt('wizardSource', { name: this.wizardSourceLabel })
        : this.tr('wizardSourceNone');
    for (const el of Array.from(root.querySelectorAll<HTMLElement>(
      '[data-wizard-source]'
    ))) {
      el.textContent = sourceText;
    }
    const result = this.wizardResult;
    if (this.wizardStatusEl !== null) {
      if (result === null) {
        this.wizardStatusEl.textContent = this.tr('wizardImporting');
      } else if (result.ok) {
        this.wizardStatusEl.textContent = result.text;
      } else {
        this.wizardStatusEl.textContent = '';
      }
    }
    // Task 36: throbber active only at step 3 + running **Zip** import
    // (`wizardResult === null` and **no** directory source — the Zip path
    // cleans up `wizardSource`); directory import shows the
    // progress bar (`renderWizardProgress()`).
    if (this.wizardThrobberEl !== null) {
      this.wizardThrobberEl.classList.toggle(
        'is-active',
        this.wizardStep === 3 && result === null && this.wizardSource === null
      );
    }
    // Task 36: keep the progress bar (directory import) in sync.
    this.renderWizardProgress();
    // Red error line + footer („Zurück"/„Später") **only** on error;
    // success → „Fertig" footer (Task 26, no auto-close).
    const showError =
      this.wizardStep === 3 && result !== null && result.ok === false;
    const showOk =
      this.wizardStep === 3 && result !== null && result.ok === true;
    if (this.wizardErrorEl !== null) {
      this.wizardErrorEl.hidden = !showError;
      this.wizardErrorEl.textContent =
        showError && result !== null ? result.text : '';
    }
    if (this.wizardFoot3El !== null) {
      this.wizardFoot3El.hidden = !showError;
    }
    if (this.wizardFootOkEl !== null) {
      this.wizardFootOkEl.hidden = !showOk;
    }
  }

  /**
   * A11y: focus on the primary CTA of the visible wizard step.
   * Task 26: step 3 has **two** CTAs („Fertig"/„Später") — pick the
   * first one that is not disabled and has no `[hidden]` ancestors
   * (otherwise e.g. the hidden „Fertig" would be focused).
   */
  private focusWizardCta(): void {
    const root = this.wizardEl;
    if (root === null) return;
    const stepEl = root.querySelector<HTMLElement>(
      `[data-wizard-step="${this.wizardStep}"]`
    );
    if (stepEl === null) return;
    for (const cta of Array.from(
      stepEl.querySelectorAll<HTMLButtonElement>('[data-wizard-cta]')
    )) {
      if (cta.disabled) continue;
      let insideHidden = false;
      for (
        let anc: HTMLElement | null = cta.parentElement;
        anc !== null && anc !== stepEl;
        anc = anc.parentElement
      ) {
        if (anc.hidden) {
          insideHidden = true;
          break;
        }
      }
      if (insideHidden) continue;
      cta.focus();
      return;
    }
  }

  /**
   * End the start experience (Task 25, „Später" or file success):
   * close splash + wizard; no-file watermark if no schematic is loaded
   * yet. Session-only — no IDB write.
   */
  private endStartExperience(): void {
    this.hideSplash();
    this.closeWizard();
    this.syncSetupButton();
    if (this.ast === null) {
      this.showNoFile();
    } else {
      this.hideNoFile();
    }
  }

  /**
   * No-file watermark (Task 25, docs „Start-Erlebnis (Task 25)"):
   * visible exactly when no schematic is loaded **and** the
   * start experience (splash + wizard) is closed.
   */
  private showNoFile(): void {
    const el = this.noFileEl;
    if (el === null) return;
    const visible =
      this.ast === null &&
      (this.splashEl === null || this.splashEl.hidden) &&
      (this.wizardEl === null || this.wizardEl.hidden);
    el.hidden = !visible;
  }

  /** Hide the no-file watermark (schematic loaded / experience open). */
  private hideNoFile(): void {
    if (this.noFileEl !== null) this.noFileEl.hidden = true;
  }

  /**
   * „Bibliothek einrichten" (splash, Task 25): opens the setup wizard
   * (reset to step 1) above the splash — instead of the settings window
   * (docs „Start-Erlebnis (Task 25)").
   */
  private onSplashSetup = (): void => {
    this.openWizard(1);
  };

  /**
   * „Schematic öffnen" (splash, Task 25): primary CTA; same path as
   * File→„Open…" (`onFileOpen`) — hidden `.asc` `<input>` + `loadFile`.
   */
  private onSplashOpenSchematic = (): void => {
    this.onFileOpen();
  };

  /**
   * „Später" (splash footer + wizard, Task 25): end the start
   * experience — close splash + wizard; watermark when `ast === null`.
   * Session-only — no IDB write access: the next app start shows it
   * again. Task 36: if the wizard was opened from Settings → „Verzeichnis…"
   * (`wizardFromSettings`), „Später" closes **only the wizard** —
   * Settings stays open and the start experience (splash) is
   * not ended (docs „Start-Erlebnis (Task 25)" → Schließen/Reopen).
   */
  private onSplashSkip = (): void => {
    if (this.wizardFromSettings) {
      this.closeWizard();
      return;
    }
    this.endStartExperience();
  };

  /** „Weiter" (wizard step 1): go to step 2 (choose source). */
  private onWizardNext = (): void => {
    this.wizardStep = 2;
    this.renderWizard();
  };

  /** „Zurück" (wizard): step 2 → 1; error step 3 → 2. */
  private onWizardBack = (): void => {
    this.wizardStep = this.wizardStep === 3 ? 2 : 1;
    this.wizardResult = null;
    this.renderWizard();
  };

  /**
   * „Verzeichnis wählen…" (wizard step 2, only `canPickDirectory`):
   * File System Access API (like the Settings path); cancel → **silent**,
   * wizard stays at step 2, no error (docs „Start-Erlebnis").
   */
  private onWizardPickDir = async (): Promise<void> => {
    const pick = pickDirectory();
    if (pick === null) return;
    try {
      const dir = await pick;
      this.wizardSource = { kind: 'dir', handle: dir, name: dir.name };
      this.wizardSourceLabel = dir.name; // Task 26: source display
      this.renderWizard(); // „Import starten" becomes active
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      this.wizardSource = null;
      this.wizardSourceLabel = null;
      this.renderWizard();
      this.setError(typeof err === 'string' ? err : String(err));
    }
  };

  /**
   * „Zip-Datei wählen…" (wizard step 2): clicks the wizard's **own**
   * hidden Zip input (separate from the Settings Zip input).
   */
  private openWizardZipPicker = (): void => {
    if (this.wizardZipInputEl !== null) this.wizardZipInputEl.click();
  };

  /**
   * Wizard Zip (Task 25): file chosen → start the import **immediately**;
   * step 3 shows „Import läuft…" + throbber beforehand (Task 26),
   * success/error like `finalizeImport`.
   */
  private onWizardZipChange = (ev: Event): void => {
    const input = ev.target as HTMLInputElement;
    const file =
      input.files !== null && input.files.length > 0 ? input.files[0] : null;
    input.value = '';
    if (file !== null) {
      // Task 36: Zip import shows the throbber (`wizardSource === null`)
      // — we clean up a previously chosen directory source.
      this.wizardSource = null;
      this.wizardSourceLabel = file.name; // Task 26: source display (step 3)
      this.enterWizardPending(); // Step 3 „Import läuft…" + throbber
      void this.finalizeImport(() => importFromZip(file), { fromWizard: true });
    }
  };

  /**
   * „Import starten" (wizard step 2): only with a chosen source
   * (directory path); the import runs at step 3 — Task 36:
   * progress bar (`onProgress(done, total)` from
   * `importFromDirectory()`); result/success like `finalizeImport`
   * (docs „Start-Erlebnis (Task 25)").
   */
  private onWizardStartImport = (): void => {
    const source = this.wizardSource;
    if (source === null) return;
    this.enterWizardPending(); // Step 3 „Import läuft…" + progress
    void this.finalizeImport(
      () =>
        importFromDirectory(source.handle, (done, total) => {
          this.updateWizardProgress(done, total);
        }),
      { fromWizard: true },
    );
  };

  /**
   * Task 26: put the wizard into the step-3 pending state
   * (while the import runs): step 3 active, `wizardResult === null`
   * → status „Import läuft…" + progress (Task 36: throbber `.is-active`
   * only for the Zip import; directory import → progress bar); the
   * source line is preserved (`wizardSourceLabel`).
   */
  private enterWizardPending(): void {
    this.wizardStep = 3;
    this.wizardResult = null;
    this.wizardProgress = null;
    this.renderWizard();
  }

  /**
   * Task 36: take over the progress of a running directory import
   * (`onProgress(done, total)` from `importFromDirectory()`) and update
   * the step-3 bar.
   */
  private updateWizardProgress(done: number, total: number): void {
    this.wizardProgress = { done, total };
    this.renderWizardProgress();
  }

  /**
   * Task 36: step-3 progress bar (`[data-wizard-progress]`):
   * visible exactly at step 3 + `wizardResult === null` + chosen
   * **directory** source + progress present (the Zip import shows
   * the throbber); fill `width: %` + text `done/total (pct %)`
   * (i18n `wizardProgress`).
   */
  private renderWizardProgress(): void {
    const bar = this.wizardProgressEl;
    const progress = this.wizardProgress;
    if (bar === null) return;
    const show =
      this.wizardStep === 3 &&
      this.wizardResult === null &&
      this.wizardSource !== null &&
      progress !== null;
    bar.hidden = !show;
    if (!show || progress === null) return;
    const percent =
      progress.total > 0
        ? Math.round((progress.done / progress.total) * 100)
        : 0;
    if (this.wizardProgressFillEl !== null) {
      this.wizardProgressFillEl.style.width = `${percent}%`;
    }
    if (this.wizardProgressTextEl !== null) {
      this.wizardProgressTextEl.textContent = this.fmt('wizardProgress', {
        done: String(progress.done),
        total: String(progress.total),
        percent: String(percent),
      });
    }
  }

  /**
   * „Fertig" (wizard step 3, success, Task 26): closes **only the
   * wizard** (`closeWizard()`); the splash stays open. „Bibliothek
   * einrichten" is already hidden (`syncSetupButton`).
   */
  private onWizardDone = (): void => {
    this.closeWizard();
  };

  /* ------------------------------------------------------------------ *
   * Menubar + Settings/Info windows (Task 22)
   * ------------------------------------------------------------------ */

  /**
   * Toggle menu `name` (file/edit/view/help): already open →
   * close; otherwise open and close all other menus. Not
   * modal — the canvas stays usable (docs „Menüleiste (Task 22)").
   */
  private openMenu(name: string): void {
    const bar = this.menubarEl;
    if (bar === null) return;
    const panels = Array.from(bar.querySelectorAll<HTMLElement>('[data-menu-panel]'));
    const own = panels.find((el) => el.getAttribute('data-menu-panel') === name);
    if (own === undefined || own === null) return;
    const willOpen = own.hidden;
    for (const panel of panels) {
      panel.hidden = !(panel === own && willOpen);
    }
  }

  /** Close all open menus (click outside / after a menu action). */
  private closeMenus(): void {
    const bar = this.menubarEl;
    if (bar === null) return;
    for (const panel of Array.from(bar.querySelectorAll<HTMLElement>('[data-menu-panel]'))) {
      panel.hidden = true;
    }
  }

  /**
   * Click outside the menubar → close the open menu (Task 22).
   * On the `document` listener `ev.target` is *retargeted* by the
   * shadow DOM (host element), not the real click point:
   * that one is at `composedPath()[0]` — which is therefore checked.
   */
  private onDocClick = (ev: Event): void => {
    const bar = this.menubarEl;
    if (bar === null) return;
    const first = ev.composedPath()[0];
    if (first instanceof Node && bar.contains(first)) {
      return;
    }
    this.closeMenus();
  };

  /**
   * Escape (Task 22, Task 27, Task 33, Task 36): simulation → export →
   * library → Settings → Info → menu — in this priority (the export
   * and library windows can sit above an open Settings).
   */
  private onDocKeydown = (ev: Event): void => {
    if ((ev as Event & { key?: string }).key !== 'Escape') return;
    if (this.simEl !== null && !this.simEl.hidden) {
      this.closeSim();
      return;
    }
    if (this.exportEl !== null && !this.exportEl.hidden) {
      this.closeExport();
      return;
    }
    if (this.libraryEl !== null && !this.libraryEl.hidden) {
      this.closeLibrary();
      return;
    }
    if (this.settingsEl !== null && !this.settingsEl.hidden) {
      this.closeSettings();
      return;
    }
    if (this.infoEl !== null && !this.infoEl.hidden) {
      this.closeInfo();
      return;
    }
    this.closeMenus();
  };

  /**
   * Window resize/rotation (Task 30): the element size (and thus
   * the visible viewBox extent under `xMidYMid meet`) changes —
   * the grid rect covers the whole canvas area, so
   * reset the world bounds (no re-render needed).
   */
  private onWindowResize = (): void => {
    this.applyGridRect();
  };

  /** „Open…" (File menu): hidden `.asc` `<input>` (existing `onFileChange` path). */
  private onFileOpen = (): void => {
    if (this.ascInputEl !== null) this.ascInputEl.click();
    this.closeMenus();
  }

  /** „Open Symbol…" (File menu): hidden `.asy` `<input>` (existing `loadAsyFile` path). */
  private onFileOpenSymbol = (): void => {
    if (this.asyInputEl !== null) this.asyInputEl.click();
    this.closeMenus();
  }

  /** „Settings…" (File menu): open the Settings window. */
  private onFileSettings = (): void => {
    this.openSettings();
    this.closeMenus();
  }

  /** „Bibliothek…" (File menu, Task 27): open the library window. */
  private onFileLibrary = (): void => {
    this.closeMenus();
    void this.openLibrary();
  }

  /** „Hinein zoomen" (View menu, replaces the old zoom button `+`). */
  private onViewZoomIn = (): void => {
    this.zoomCenter(1.25);
    this.closeMenus();
  }

  /** „Heraus zoomen" (View menu, replaces the old zoom button `−`). */
  private onViewZoomOut = (): void => {
    this.zoomCenter(1 / 1.25);
    this.closeMenus();
  }

  /** „1:1" (View menu). */
  private onViewReset = (): void => {
    this.resetView(1);
    this.closeMenus();
  }

  /** „An Fenster anpassen" (View menu, replaces the old zoom button `Fit`). */
  private onViewFit = (): void => {
    this.fitView();
    this.closeMenus();
  }

  /** „Info" (Help menu): small window with project info. */
  private onHelpInfo = (): void => {
    this.openInfo();
    this.closeMenus();
  }

  /* ------------------------------------------------------------------ *
   * Simulation (Task 33): `.op` analysis via `rgspice` (WASM)
   * ------------------------------------------------------------------ */

  /**
   * Menu entry enabled exactly when a schematic is loaded (Task 33;
   * imperative — the viewer does not re-render, docs „Menüleiste").
   */
  private syncSimMenu(): void {
    const btn = this.simMenuBtnEl;
    if (btn !== null) btn.disabled = this.ast === null;
  }

  /**
   * „`.op`-Analyse starten" (simulation menu, Task 33): block-symbol
   * extraction → netlist generator → WASM `simulateOpCollect()` (Task 40,
   * rgspice R10) → results on the plan (2026-12-06: DATAFLAG labels +
   * hover hints). 2026-12-07 (User-Request): the run opens the
   * simulation dialog immediately in its running state (busy text +
   * live timer + indeterminate bar); the dialog stays open at the end
   * with the duration line and the „OK" button, carrying any
   * error/warning content directly — never an uncaught exception
   * (docs „Verhalten `<schematic-viewer>`" → „Simulations-Dialog",
   * „Ergebnis-Darstellung auf dem Plan").
   */
  private onSimulateOp = async (): Promise<void> => {
    this.closeMenus();
    const ast = this.ast;
    if (ast === null) return;
    // Models from the library (IDB `models` store) → inline expansion of
    // `.include`/`.inc`/`.lib` directives (docs „Simulation (Task 33)"
    // → „Datei-Einbindung"); keys are already lowercased basenames.
    const models = new Map(this.libraryModels.map((m) => [m.name, m.raw]));
    // Running state (timer + bar) before the (blocking) WASM call;
    // `waitForPaint` lets the browser paint it first (2026-12-06).
    this.openSimRun();
    await this.waitForPaint();
    try {
      const api = await ensureWasm();
      const parsePlan = (raw: string): Schematic | null => {
        try {
          return JSON.parse(api.parse(new TextEncoder().encode(raw))) as Schematic;
        } catch {
          return null;
        }
      };
      const extracted = extractBlockSubckts(models, this.symbols, parsePlan);
      if (extracted.ok === false) {
        // Stable English error from the pure core, framed by the UI.
        this.showSimErrors(extracted.errors, 'simNetlistErrors');
        return;
      }
      const gen = generateNetlist(ast, this.symbols, extracted.models);
      if (gen.ok === false) {
        this.showSimErrors(gen.errors, 'simNetlistErrors');
        return;
      }
      const json = await simulateOpCollect(gen.netlist);
      const result = JSON.parse(json) as SimulationResult;
      this.showSimResult(result);
    } catch (err) {
      // Error contract (docs „WASM / Web-Export" → „Fehler-Vertrag"):
      // `simulateOpCollect` throws a JS **array** of display strings
      // (Task 40, rgspice R10) → error list; a non-array throw (e. g. a
      // `JSON.parse` failure) stays a single error block.
      if (Array.isArray(err)) {
        this.showSimErrors(err as string[], 'simRunErrors');
      } else {
        this.showSimError(typeof err === 'string' ? err : String(err));
      }
    } finally {
      this.finishSimRun();
    }
  };

  /**
   * Opens the simulation dialog in its running state (2026-12-07):
   * busy text (`simBusy`) + live timer (`[data-sim-timer]`, updated
   * every 100 ms) + indeterminate bar; „OK" hidden. Also resets the
   * Task-28 drag offset (opening is centered, like the other dialogs)
   * and starts the timer interval.
   */
  private openSimRun(): void {
    const overlay = this.simEl;
    const body = this.simBodyEl;
    if (overlay === null || body === null) return;
    this.simDialogDismissed = false;
    this.simRunStartedAt = performance.now();
    body.innerHTML = '';
    const run = document.createElement('div');
    run.classList.add('sim-run');
    const line = document.createElement('div');
    line.classList.add('sim-run-line');
    const text = document.createElement('span');
    text.classList.add('sim-busy-text');
    text.setAttribute('data-i18n', 'simBusy');
    text.textContent = this.tr('simBusy');
    const timer = document.createElement('span');
    timer.classList.add('sim-run-timer');
    timer.setAttribute('data-sim-timer', '');
    timer.textContent = `${this.formatSimSeconds(0)} s`;
    line.append(text, timer);
    const bar = document.createElement('div');
    bar.classList.add('sim-busy-bar');
    const fill = document.createElement('div');
    fill.classList.add('sim-busy-bar-fill');
    bar.append(fill);
    run.append(line, bar);
    body.append(run);
    if (this.simOkEl !== null) this.simOkEl.hidden = true;
    this.resetDialogOffset(overlay.querySelector('.sim-window'));
    overlay.hidden = false;
    this.startSimTimer();
  }

  /**
   * Run end (2026-12-07): stops the timer, replaces the running state
   * with the duration line (`[data-sim-duration]`, prepended above any
   * error/warning content) and shows „OK". The error/warning renderers
   * already cleared the body; a successful run without warnings may
   * still hold the running state → cleared here (Hygiene). If the user
   * closed the dialog mid-run (`simDialogDismissed`), it stays closed.
   */
  private finishSimRun(): void {
    const started = this.simRunStartedAt;
    this.simRunStartedAt = null;
    this.stopSimTimer();
    const body = this.simBodyEl;
    if (body === null) return;
    if (body.querySelector('.sim-run') !== null) body.innerHTML = '';
    if (this.simDialogDismissed) return;
    if (started !== null) {
      const duration = document.createElement('div');
      duration.classList.add('sim-duration');
      duration.setAttribute('data-sim-duration', '');
      const seconds = (performance.now() - started) / 1000;
      duration.textContent = this.fmt('simDuration', {
        time: `${this.formatSimSeconds(seconds)} s`,
      });
      body.prepend(duration);
    }
    const overlay = this.simEl;
    if (overlay !== null) overlay.hidden = false;
    if (this.simOkEl !== null) this.simOkEl.hidden = false;
  }

  /** Starts the 100 ms live-timer interval (2026-12-07). */
  private startSimTimer(): void {
    this.stopSimTimer();
    this.simTimerHandle = window.setInterval(() => this.updateSimTimer(), 100);
  }

  /** Stops the live-timer interval (idempotent). */
  private stopSimTimer(): void {
    if (this.simTimerHandle !== null) {
      window.clearInterval(this.simTimerHandle);
      this.simTimerHandle = null;
    }
  }

  /** Refreshes the running-state timer text from the start timestamp. */
  private updateSimTimer(): void {
    const started = this.simRunStartedAt;
    const el = this.simBodyEl?.querySelector('[data-sim-timer]');
    if (started === null || el === null) return;
    el.textContent = `${this.formatSimSeconds((performance.now() - started) / 1000)} s`;
  }

  /**
   * Simulation duration in seconds with one decimal, locale decimal
   * separator (de `1,2` / en `1.2`; 2026-12-07).
   */
  private formatSimSeconds(seconds: number): string {
    return seconds.toLocaleString(localeOf(this.language), {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  }

  /**
   * Success (2026-12-06): results go onto the plan (DATAFLAG labels via
   * `updateSimLabels()`). 2026-12-07: the dialog stays open — the body
   * is rebuilt (running state + stale content removed); with warnings
   * the warnings section is added, the duration line comes from
   * `finishSimRun()`. 2026-12-07 (User-Request „Ergebnis statt
   * Netlist"): a successful run shows the LTspice-style operating-point
   * report (`[data-sim-report]`, V/I lines from the `SimulationResult`;
   * replaces the earlier netlist box — docs „Verhalten
   * `<schematic-viewer>`" → „Simulations-Dialog").
   */
  private showSimResult(result: SimulationResult): void {
    this.simResult = result;
    this.updateSimLabels();
    const body = this.simBodyEl;
    if (body === null) return;
    body.innerHTML = '';
    if (result.warnings.length > 0) {
      const warnings = document.createElement('section');
      warnings.classList.add('sim-warnings');
      warnings.setAttribute('data-sim-warnings', '');
      const heading = document.createElement('h3');
      heading.setAttribute('data-i18n', 'simWarnings');
      heading.textContent = this.tr('simWarnings');
      const list = document.createElement('ul');
      for (const warning of result.warnings) {
        const item = document.createElement('li');
        item.textContent = warning;
        list.append(item);
      }
      warnings.append(heading, list);
      body.append(warnings);
    }
    const reportSection = document.createElement('section');
    reportSection.classList.add('sim-report');
    const reportHeading = document.createElement('h3');
    reportHeading.setAttribute('data-i18n', 'simOpPoint');
    reportHeading.textContent = this.tr('simOpPoint');
    const pre = document.createElement('pre');
    pre.setAttribute('data-sim-report', '');
    pre.textContent = formatOpReport(result);
    reportSection.append(reportHeading, pre);
    body.append(reportSection);
  }

  /**
   * Resolves after the browser had the chance to paint (double
   * `requestAnimationFrame`), with a `setTimeout(0)` fallback so the
   * promise always resolves — including in jsdom/spec runs without rAF.
   */
  private waitForPaint(): Promise<void> {
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = (): void => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      setTimeout(finish, 0);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => requestAnimationFrame(finish));
      }
    });
  }

  /** Error: red error block in the dialog (no separate panel). */
  private showSimError(message: string): void {
    const body = this.simBodyEl;
    if (body === null) return;
    body.innerHTML = '';
    const error = document.createElement('div');
    error.classList.add('sim-error');
    error.setAttribute('data-sim-error', '');
    error.textContent = message;
    body.append(error);
  }

  /**
   * Error list (Task 39/40): all collected errors under a heading —
   * generator errors use `simNetlistErrors`, rgspice run errors (Task 40)
   * `simRunErrors`. One `li[data-sim-error-line]` per error, in order.
   */
  private showSimErrors(errors: string[], headingKey: keyof Translations): void {
    const body = this.simBodyEl;
    if (body === null) return;
    body.innerHTML = '';
    const error = document.createElement('div');
    error.classList.add('sim-error');
    error.setAttribute('data-sim-error', '');
    const heading = document.createElement('h3');
    heading.setAttribute('data-i18n', headingKey);
    heading.textContent = this.fmt(headingKey, { count: String(errors.length) });
    const list = document.createElement('ul');
    list.setAttribute('data-sim-errors', '');
    for (const message of errors) {
      const item = document.createElement('li');
      item.setAttribute('data-sim-error-line', '');
      item.textContent = message;
      list.append(item);
    }
    error.append(heading, list);
    body.append(error);
  }
  /** „Schließen" (simulation dialog, ✕ + footer „OK"). */
  private onSimClose = (): void => {
    this.closeSim();
  };

  /**
   * Close the simulation dialog (✕ / „OK" / Escape — backdrop does not
   * close). Closing **during** a run sets `simDialogDismissed` so the
   * run end does not re-open it (2026-12-07).
   */
  private closeSim(): void {
    const overlay = this.simEl;
    if (overlay === null) return;
    if (this.simRunStartedAt !== null) this.simDialogDismissed = true;
    overlay.hidden = true;
    // Task 28: reset the card drag offset (next opening centered).
    this.resetDialogOffset(overlay.querySelector('.sim-window'));
  }

  /* ------------------------------------------------------------------ *
   * Results on the plan (2026-12-06, docs „Ergebnis-Darstellung auf
   * dem Plan"): DATAFLAG labels + hover hints in the viewport `<g>`.
   * ------------------------------------------------------------------ */

  /**
   * Rebuilds `<g data-sim-labels>` and `<g data-sim-hits>` inside the
   * current viewport `<g>` (so both pan/zoom with the plan). Called on
   * every plan render (`loadFile`/`refreshSchematic`); parses the
   * DATAFLAG lines from `ast.extras` (`?? []` guard — fixtures/older
   * payloads may lack `extras`) and builds the net machinery for `$`
   * and hover-name resolution.
   */
  private rebuildSimPlanLayers(): void {
    const vp = this.viewportEl;
    const ast = this.ast;
    this.simLabelGroupEl = null;
    this.simDataFlags = [];
    this.simNets = null;
    this.hideSimHint();
    if (vp === null || ast === null) return;
    const ns = 'http://www.w3.org/2000/svg';
    this.simNets = netsFromAst(ast);
    this.simDataFlags = parseDataFlags(ast.extras ?? []);

    // --- Label layer: one `???` text per DATAFLAG ---------------------
    const labels = document.createElementNS(ns, 'g');
    labels.setAttribute('data-sim-labels', '');
    for (const flag of this.simDataFlags) {
      const t = document.createElementNS(ns, 'text');
      t.setAttribute('x', String(flag.x));
      t.setAttribute('y', String(flag.y - 2));
      // Wire-direction anchor (2026-12-06, User-Request): wire only to the
      // right → `end` (text left of the point), only left → `start`,
      // otherwise `middle` (docs „Ergebnis-Darstellung auf dem Plan").
      t.setAttribute('text-anchor', dataFlagTextAnchor(flag.x, flag.y, ast.wires));
      t.setAttribute('fill', defaultConfig.dataFlagColor);
      t.setAttribute('font-family', defaultConfig.fontFamily);
      t.setAttribute('font-size', String(defaultConfig.fontSize));
      t.setAttribute(
        'font-weight',
        defaultConfig.fontBold ? 'bold' : 'normal'
      );
      t.textContent = '???';
      labels.append(t);
    }
    vp.append(labels);
    this.simLabelGroupEl = labels;

    // --- Hit layer: transparent hover targets (wire lines + FLAG circles)
    const hits = document.createElementNS(ns, 'g');
    hits.setAttribute('data-sim-hits', '');
    for (const w of ast.wires) {
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', String(w.x1));
      line.setAttribute('y1', String(w.y1));
      line.setAttribute('x2', String(w.x2));
      line.setAttribute('y2', String(w.y2));
      line.setAttribute('stroke', 'transparent');
      line.setAttribute('stroke-width', '10');
      line.setAttribute('fill', 'none');
      line.setAttribute('pointer-events', 'stroke');
      line.setAttribute('data-net', this.simNets.nameAt(w.x1, w.y1));
      hits.append(line);
    }
    for (const f of ast.flags) {
      const c = document.createElementNS(ns, 'circle');
      c.setAttribute('cx', String(f.x));
      c.setAttribute('cy', String(f.y));
      c.setAttribute('r', '8');
      c.setAttribute('fill', 'transparent');
      c.setAttribute('pointer-events', 'all');
      c.setAttribute('data-net', this.simNets.nameAt(f.x, f.y));
      hits.append(c);
    }
    // Delegated hover handling (removed with the group on rebuild).
    hits.addEventListener('pointermove', this.onSimHitPointerMove);
    hits.addEventListener('pointerout', this.onSimHitPointerOut);
    vp.append(hits);
  }

  /**
   * Refreshes the DATAFLAG label texts from the last result: `???`
   * without a result/value or on evaluation failure, otherwise the
   * formatted value (`$` → `v(<net>)` sample via `simNets.nameAtPoint`).
   */
  private updateSimLabels(): void {
    const group = this.simLabelGroupEl;
    if (group === null || this.simNets === null) return;
    const texts = group.querySelectorAll('text');
    for (let i = 0; i < this.simDataFlags.length; i += 1) {
      const t = texts[i];
      if (t === undefined) continue;
      t.textContent = this.simLabelFor(this.simDataFlags[i]);
    }
  }

  /** Label text of one DATAFLAG (see `updateSimLabels`). */
  private simLabelFor(flag: DataFlag): string {
    if (this.simResult === null) return '???';
    // `nameAtPoint` (Bugfix 2026-12-07): a DATAFLAG in the middle of a
    // wire segment resolves to that segment's net (docs „Ergebnis-
    // Darstellung auf dem Plan" → `$`-Auflösung).
    const net = this.simNets?.nameAtPoint(flag.x, flag.y);
    if (net === undefined) return '???';
    const voltage = this.simVoltageFor(net);
    if (voltage === null) return '???';
    const value = evalDataFlag(flag.expr, voltage);
    // Unit suffix (2026-12-06, User-Request): `.op` DATAFLAG values are
    // node voltages → ` V` behind the number (docs „Plan-Labels").
    return value === null ? '???' : `${formatDataFlagValue(value)} V`;
  }

  /** `.op` sample of `v(<net>)`, `null` if the net is not in the result. */
  private simVoltageFor(net: string): number | null {
    if (this.simResult === null) return null;
    for (const w of this.simResult.waveforms) {
      if (w.name === `v(${net})` && w.points.length > 0) {
        const sample = w.points[0];
        return Number.isFinite(sample) ? sample : null;
      }
    }
    return null;
  }

  /** Hover handler (delegated on the hit layer): show/move the hint. */
  private onSimHitPointerMove = (ev: Event): void => {
    const hint = this.simHintEl;
    const canvas = this.canvasEl;
    if (hint === null || canvas === null) return;
    // `pointermove` always carries coordinates; jsdom dispatches MouseEvents.
    const pos = ev as MouseEvent;
    const target = ev.target as Element | null;
    const net = target?.getAttribute?.('data-net');
    if (net === null || net === undefined) {
      this.hideSimHint();
      return;
    }
    const voltage = this.simVoltageFor(net);
    // Only with a result (docs: ohne Ergebnis → kein Hint). Ströme sind
    // reserviert (rgspice-Follow-up) — bewusst nur die Spannung.
    if (voltage === null) {
      this.hideSimHint();
      return;
    }
    hint.textContent = '';
    const nameLine = document.createElement('span');
    nameLine.className = 'sim-hint-net';
    nameLine.textContent = net;
    const valueLine = document.createElement('span');
    valueLine.className = 'sim-hint-value';
    valueLine.textContent = `v(${net}) = ${voltage.toFixed(3)} V`;
    hint.append(nameLine, valueLine);
    hint.hidden = false;
    // Position near the mouse, clamped to the canvas edges.
    const rect = canvas.getBoundingClientRect();
    const x = Math.min(
      Math.max(pos.clientX - rect.left + 12, 4),
      Math.max(rect.width - hint.offsetWidth - 4, 4)
    );
    const y = Math.min(
      Math.max(pos.clientY - rect.top + 12, 4),
      Math.max(rect.height - hint.offsetHeight - 4, 4)
    );
    hint.style.left = `${x}px`;
    hint.style.top = `${y}px`;
  };

  /** Hover handler: hide the hint when leaving a hit target. */
  private onSimHitPointerOut = (): void => {
    this.hideSimHint();
  };

  /** Hides the hover hint (pointer-out, no result, plan reload). */
  private hideSimHint(): void {
    const hint = this.simHintEl;
    if (hint === null) return;
    hint.hidden = true;
    hint.textContent = '';
  }

  /** Open the Settings window; update the „Bibliothek" status line first. */
  private openSettings(): void {
    this.updateSettingsStatus();
    if (this.settingsEl !== null) this.settingsEl.hidden = false;
  }

  /** Close the Settings window (button or Escape — backdrop click does not close). */
  private closeSettings(): void {
    const overlay = this.settingsEl;
    if (overlay === null) return;
    overlay.hidden = true;
    // Task 28: reset the card drag offset (next opening centered).
    this.resetDialogOffset(overlay.querySelector('.settings'));
  }

  /** „Schließen" (Settings window). */
  private onSettingsClose = (): void => {
    this.closeSettings();
  }

  /** Open the Info window (Help → „Info"). */
  private openInfo(): void {
    if (this.infoEl !== null) this.infoEl.hidden = false;
  }

  /** Close the Info window. */
  private closeInfo(): void {
    const overlay = this.infoEl;
    if (overlay === null) return;
    overlay.hidden = true;
    // Task 28: reset the card drag offset (next opening centered).
    this.resetDialogOffset(overlay.querySelector('.info'));
  }

  /** „Schließen" (Info window). */
  private onInfoClose = (): void => {
    this.closeInfo();
  }

  /**
  /* ------------------------------------------------------------------ *
   * Task 28: dialog header (drag + ✕)
   * ------------------------------------------------------------------ */

  /**
   * Task 28 (docs „Verhalten" → „Dialog-Header"): `pointerdown` in the
   * `.dialog-header` starts the drag of the dialog card — primary button,
   * **not** on the ✕ button. Window-level `pointermove`/`pointerup`/
   * `pointercancel` carry/end the drag (no `setPointerCapture` —
   * testable in jsdom too).
   */
  private onDialogHeaderPointerDown = (ev: Event): void => {
    const target = ev.target as Element | null;
    if (target === null || target.closest('button') !== null) return;
    const header = target.closest('.dialog-header');
    if (header === null) return;
    const pe = ev as PointerEvent;
    if (pe.button !== 0) return;
    const card = header.parentElement;
    const overlay = card !== null ? card.parentElement : null;
    if (card === null || overlay === null) return;
    const base = this.dialogOffsets.get(card) ?? { x: 0, y: 0 };
    this.dialogDrag = {
      card,
      overlay,
      startX: pe.clientX ?? 0,
      startY: pe.clientY ?? 0,
      baseX: base.x,
      baseY: base.y,
    };
    card.classList.add('is-dragging');
    window.addEventListener('pointermove', this.onDialogDragMove);
    window.addEventListener('pointerup', this.onDialogDragEnd);
    window.addEventListener('pointercancel', this.onDialogDragEnd);
  };

  /**
   * Task 28: drag movement — new offset = base offset + pointer delta,
   * clamped to the overlay bounds (max offset = half of the
   * overlay−card difference per axis); `transform: translate3d(…)`.
   */
  private onDialogDragMove = (ev: Event): void => {
    const drag = this.dialogDrag;
    if (drag === null) return;
    const pe = ev as PointerEvent;
    const dx = (pe.clientX ?? 0) - drag.startX;
    const dy = (pe.clientY ?? 0) - drag.startY;
    const maxX = Math.max(0, (drag.overlay.clientWidth - drag.card.clientWidth) / 2);
    const maxY = Math.max(0, (drag.overlay.clientHeight - drag.card.clientHeight) / 2);
    const x = Math.min(maxX, Math.max(-maxX, drag.baseX + dx));
    const y = Math.min(maxY, Math.max(-maxY, drag.baseY + dy));
    this.dialogOffsets.set(drag.card, { x, y });
    drag.card.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  };

  /** Task 28: end drag (`pointerup`/`pointercancel`); offset stays. */
  private onDialogDragEnd = (): void => {
    const drag = this.dialogDrag;
    if (drag !== null) {
      drag.card.classList.remove('is-dragging');
      this.dialogDrag = null;
    }
    window.removeEventListener('pointermove', this.onDialogDragMove);
    window.removeEventListener('pointerup', this.onDialogDragEnd);
    window.removeEventListener('pointercancel', this.onDialogDragEnd);
  };

  /** Task 28: reset the drag offset of a dialog card (on close). */
  private resetDialogOffset(card: Element | null): void {
    if (!(card instanceof HTMLElement)) return;
    this.dialogOffsets.delete(card);
    card.style.removeProperty('transform');
    card.classList.remove('is-dragging');
  }

  /** Task 28: „✕" in the wizard header — same close path as „Später"/„Fertig". */
  private onWizardCloseX = (): void => {
    this.closeWizard();
  };

  /**
   * Status line of the Settings section „Bibliothek" (Task 22, docs
   * „Settings-Fenster (Task 22)"): `Bibliothek: <source> · <n> Symbole`
   * incl. import date, otherwise `keine Symbol-Bibliothek` (empty DB).
   */
  private updateSettingsStatus(): void {
    const el = this.settingsStatusEl;
    if (el === null) return;
    const meta = this.libraryMeta;
    if (meta === null) {
      el.textContent = this.tr('settingsNone');
      return;
    }
    const date = new Date(meta.importedAt).toLocaleDateString(
      localeOf(this.language)
    );
    el.textContent = this.fmt('settingsStatus', {
      source: meta.source,
      symbol: pluralSymbol(this.language, this.librarySymbols.length),
      model: modelCounter(this.language, this.libraryModels.length),
      date: String(date),
    });
  }

  /**
   * Open the library window (Task 27, File → „Bibliothek…" and
   * Settings → „Bibliothek ansehen…"): first reload the IDB state;
   * on load error the window stays **closed** (error panel).
   * Filter and selection are reset.
   */
  private async openLibrary(): Promise<void> {
    try {
      await this.reloadLibrary();
    } catch (err) {
      this.setError(typeof err === 'string' ? err : String(err));
      return;
    }
    this.libraryQuery = '';
    this.librarySelected = null;
    const search = this.librarySearchEl;
    if (search !== null) search.value = '';
    this.renderLibraryStatus();
    this.renderLibraryList();
    this.renderLibraryPreview();
    if (this.libraryEl !== null) this.libraryEl.hidden = false;
  }

  /** Close the library window (button or Escape — backdrop click does not close). */
  private closeLibrary(): void {
    const overlay = this.libraryEl;
    if (overlay === null) return;
    overlay.hidden = true;
    // Task 28: reset the card drag offset (next opening centered).
    this.resetDialogOffset(overlay.querySelector('.library-window'));
  }

  /** „Schließen" (library window). */
  private onLibraryClose = (): void => {
    this.closeLibrary();
  };

  /** Search field of the library window: live filter on `input` (Task 27). */
  private onLibrarySearch = (ev: Event): void => {
    const input = ev.target as HTMLInputElement;
    this.libraryQuery = input.value.trim().toLowerCase();
    this.renderLibraryList();
  };

  /** Row click: select entry, update list (highlight) + preview. */
  private onLibraryRowClick = (name: string): void => {
    this.librarySelected = name;
    this.renderLibraryList();
    this.renderLibraryPreview();
  };

  /**
   * Status line of the library window (Task 27): wording like the
   * status bar (`libraryTail()`); `<n>` = library size.
   */
  private renderLibraryStatus(): void {
    const el = this.libraryStatusEl;
    if (el === null) return;
    el.textContent = this.libraryTail();
  }

  /**
   * Symbol list (Task 27): one row `[data-library-row]` per entry
   * (data via `data-name`/`data-source`/`data-imported`), sorted by
   * name ascending; live search filter (case-insensitive substring
   * match on the name); empty library → placeholder row
   * „keine Symbole" (without `data-library-row`).
   */
  private renderLibraryList(): void {
    const list = this.libraryListEl;
    if (list === null) return;
    const q = this.libraryQuery;
    const entries = this.librarySymbols
      .filter((s) => q === '' || s.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
    list.innerHTML = '';
    if (entries.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'library-row library-row-empty';
      empty.textContent = this.tr('libraryEmpty');
      list.appendChild(empty);
      return;
    }
    for (const s of entries) {
      const row = document.createElement('li');
      row.className =
        s.name === this.librarySelected
          ? 'library-row is-selected'
          : 'library-row';
      row.setAttribute('data-library-row', s.name);
      row.setAttribute('data-name', s.name);
      row.setAttribute('data-source', s.source);
      row.setAttribute('data-imported', String(s.importedAt));
      row.addEventListener('click', () => {
        this.onLibraryRowClick(s.name);
      });
      const name = document.createElement('span');
      name.className = 'library-row-name';
      name.textContent = s.name;
      const source = document.createElement('span');
      source.className = 'library-row-source';
      source.textContent = s.source;
      const date = document.createElement('span');
      date.className = 'library-row-date';
      date.textContent = new Date(s.importedAt).toLocaleDateString(
        localeOf(this.language)
      );
      row.append(name, source, date);
      list.appendChild(row);
    }
  }

  /**
   * Preview (Task 27): selected symbol via `renderSymbolPreview()`
   * (pure, `render.ts`); without a selection an empty SVG (viewBox `0 0 100 100`).
   */
  private renderLibraryPreview(): void {
    const svg = this.libraryPreviewEl;
    if (svg === null) return;
    const selected = this.librarySelected;
    if (selected === null) {
      svg.innerHTML = '';
      svg.setAttribute('viewBox', '0 0 100 100');
      return;
    }
    const entry = this.librarySymbols.find((s) => s.name === selected);
    if (entry === undefined) return;
    renderSymbolPreview(entry.symbol, svg);
  }

  /**
   * „Export…" (Task 27, renamed in Task 29, Task 32: v2; Settings):
   * opens the **export window** with the category groups (Task 36,
   * see docs „Export (JSON-Bibliotheks-Archiv)"); with 0 symbols
   * **and** 0 models the button is disabled (`syncLibraryExportButton()`).
   */
  private onLibraryExport = (): void => {
    if (this.librarySymbols.length === 0 && this.libraryModels.length === 0) return;
    this.openExport();
  };

  /* ------------------------------------------------------------------ *
   * Export window (Task 36, docs „Export (JSON-Bibliotheks-Archiv)")
   * ------------------------------------------------------------------ */

  /**
   * Open the export window: categories from `groupLibraryForExport()`
   * (`export.ts`, pure) as checkbox rows (**checked by default**) +
   * counters; sits above the Settings window (`z-index:40`).
   */
  private openExport(): void {
    this.exportGroups = groupLibraryForExport(
      this.librarySymbols,
      this.libraryModels
    );
    this.renderExport(true);
    if (this.exportEl !== null) this.exportEl.hidden = false;
  }

  /** Close the export window (button, ✕ or Escape — backdrop click does not close). */
  private closeExport(): void {
    const overlay = this.exportEl;
    if (overlay === null) return;
    overlay.hidden = true;
    // Task 28: reset the card drag offset (next opening centered).
    this.resetDialogOffset(overlay.querySelector('.export-window'));
  }

  /** „Schließen" (export window). */
  private onExportClose = (): void => {
    this.closeExport();
  };

  /** „✕" (export window header) — same close path as „Schließen". */
  private onExportCloseX = (): void => {
    this.closeExport();
  };

  /**
   * Render the category list of the export window: one row per group
   * (checkbox `data-export-check` + label + counter `N symbols ·
   * M models`); `keepChecked` = keep the existing selection
   * (language change), otherwise all checked.
   */
  private renderExport(keepChecked: boolean): void {
    const list = this.exportListEl;
    if (list === null) return;
    const previous = new Map<string, boolean>();
    if (keepChecked) {
      for (const cb of Array.from(
        list.querySelectorAll<HTMLInputElement>('[data-export-check]')
      )) {
        const key = cb.getAttribute('data-export-key');
        if (key !== null) previous.set(key, cb.checked);
      }
    }
    list.innerHTML = '';
    for (const group of this.exportGroups) {
      const row = document.createElement('li');
      row.className = 'export-row';
      row.setAttribute('data-export-row', group.key);
      const label = document.createElement('label');
      label.className = 'export-row-label';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'export-check';
      cb.setAttribute('data-export-check', group.key);
      cb.setAttribute('data-export-key', group.key);
      cb.checked = keepChecked ? previous.get(group.key) ?? true : true;
      cb.addEventListener('change', () => this.syncExportRunButton());
      const title = document.createElement('span');
      title.className = 'export-row-name';
      title.textContent =
        group.kind === 'models'
          ? this.tr('exportModels')
          : group.kind === 'other'
            ? this.tr('exportOther')
            : group.key.toUpperCase();
      const count = document.createElement('span');
      count.className = 'export-row-count';
      count.textContent = this.fmt('exportCount', {
        symbol: pluralSymbol(this.language, group.symbols.length),
        model: modelCounter(this.language, group.models.length),
      });
      label.append(cb, title, count);
      row.appendChild(label);
      list.appendChild(row);
    }
    this.syncExportRunButton();
  }

  /** „Exportieren" `disabled` when no category is checked. */
  private syncExportRunButton(): void {
    const btn = this.exportRunBtnEl;
    if (btn === null) return;
    const list = this.exportListEl;
    let any = false;
    if (list !== null) {
      for (const cb of Array.from(
        list.querySelectorAll<HTMLInputElement>('[data-export-check]')
      )) {
        if (cb.checked) {
          any = true;
          break;
        }
      }
    }
    btn.disabled = !any;
  }

  /**
   * „Exportieren": `libraryToArchive()` **only the selected**
   * categories (their symbols + models) → `webspice-bibliothek-v2.json`
   * (Blob + `a[download]`, v2 format unchanged — categories are
   * pure UI selection) + export status `Bibliothek exportiert (…)`.
   */
  private onExportRun = (): void => {
    const list = this.exportListEl;
    if (list === null) return;
    const checked = new Set<string>();
    for (const cb of Array.from(
      list.querySelectorAll<HTMLInputElement>('[data-export-check]')
    )) {
      if (cb.checked) {
        const key = cb.getAttribute('data-export-key');
        if (key !== null) checked.add(key);
      }
    }
    const symbols: StoredSymbol[] = [];
    const models: StoredModel[] = [];
    for (const group of this.exportGroups) {
      if (!checked.has(group.key)) continue;
      for (const s of group.symbols) symbols.push(s);
      for (const m of group.models) models.push(m);
    }
    const json = libraryToArchive(symbols, models, Date.now());
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'webspice-bibliothek-v2.json';
    a.click();
    URL.revokeObjectURL(url);
    this.setStatus(
      this.fmt('libraryExported', {
        symbol: pluralSymbol(this.language, symbols.length),
        model: modelCounter(this.language, models.length),
      }) + this.resolutionTail()
    );
  };

  /**
   * Success line of the archive import (Task 27, Task 32; „Datei
   * importieren…" (`.json`) **and** `.json` drop, same wording):
   * `Erfolgreich: N Symbole aus <Dateiname>` (N = valid
   * symbol entries; Task 32: ` · M Modelle` additionally) + new
   * library size (incl. model counter).
   */
  private archiveSuccess = (meta: LibraryMeta): string => {
    return this.fmt('archiveSuccess', {
      symbol: pluralSymbol(this.language, meta.parsed),
      model: modelCounter(this.language, meta.models),
      library:
        pluralSymbol(this.language, this.librarySymbols.length) +
        modelCounter(this.language, this.libraryModels.length),
      source: meta.source,
    });
  };

  /**
   * „Export…"-button (Task 27, renamed in Task 29, Task 32): `disabled`
   * exactly when the library is **empty** (0 symbols **and**
   * 0 models); called after every library change
   * (`reloadLibrary()`, `removeLibrary()`).
   */
  private syncLibraryExportButton(): void {
    const btn = this.libraryExportBtnEl;
    if (btn === null) return;
    btn.disabled = this.librarySymbols.length === 0 && this.libraryModels.length === 0;
  }

  /**
   * End the running pan/pinch: remove the `panning` class,
   * clear the pointer state.
   */
  private endPan(): void {
    if (!this.panning) return;
    this.panning = false;
    this.pointers.clear();
    this.lastClient = null;
    this.pinchState = null;
    const svg = this.svgEl;
    if (svg !== null) svg.classList.remove('panning');
  }

  /**
   * The first two active pointers (insertion order) = the
   * pinch gesture (Task 21); `null` when fewer than two pointers
   * are active (then: free one-finger pan).
   */
  private pinchPair(): [Point, Point] | null {
    const it = this.pointers.keys();
    const first = it.next();
    const second = it.next();
    if (first.done || second.done) return null;
    const a = this.pointers.get(first.value);
    const b = this.pointers.get(second.value);
    if (a === undefined || b === undefined) return null;
    return [a, b];
  }

  private parseViewBox(): ViewBox {
    const raw = this.svgEl !== null ? this.svgEl.getAttribute('viewBox') : null;
    if (raw !== null) {
      const p = raw.split(/[\s,]+/).filter((t) => t !== '').map(Number);
      if (p.length === 4 && p.every((n) => Number.isFinite(n))) {
        return { x: p[0], y: p[1], w: p[2], h: p[3] };
      }
    }
    return { x: 0, y: 0, w: 100, h: 100 };
  }

  /** Client pixels → viewBox coordinates (before the viewport transform). */
  private clientToViewBox(p: Point): Point {
    const svg = this.svgEl;
    const ctm = svg !== null ? svg.getScreenCTM() : null;
    if (ctm === null) return p;
    const inv = ctm.inverse();
    return {
      x: inv.a * p.x + inv.c * p.y + inv.e,
      y: inv.b * p.x + inv.d * p.y + inv.f,
    };
  }

  private applyTransform(): void {
    if (this.viewportEl !== null) {
      this.viewportEl.setAttribute('transform', `translate(${this.tx} ${this.ty}) scale(${this.k})`);
    }
    this.applyGridRect();
  }

  /**
   * Apply the plan-grid bounds (user request 2026-11-29; Task 30): the
   * grid `<rect>` covers the visible world region (visible
   * viewBox region minus `t`, divided by `k`) plus 25 % margin on
   * each side (`gridRect` in `viewport.ts`) — it lives inside the
   * viewport `<g>` and therefore moves automatically with the plan;
   * here only the world bounds are re-set. Without a grid (no
   * schematic loaded) this is a no-op.
   *
   * Task 30 (letterbox fix): The SVG renders with
   * `preserveAspectRatio="xMidYMid meet"` — if the element aspect
   * ratio deviates from the viewBox, the element shows more in the
   * longer dimension (letterbox). The visible region is therefore
   * computed from the client size of the SVG element
   * (`visibleViewBox`); fallback (element size 0×0 / non-finite,
   * e.g. jsdom without layout) = the set `viewBox` (old
   * behaviour). The grid thus covers the **entire** visible canvas
   * area at every aspect ratio.
   */
  private applyGridRect(): void {
    const grid = this.gridRectEl;
    if (grid === null) return;
    const svg = this.svgEl;
    let ew = 0;
    let eh = 0;
    if (svg !== null) {
      const box = svg.getBoundingClientRect();
      ew = box.width;
      eh = box.height;
    }
    const r = gridRect(visibleViewBox(this.parseViewBox(), ew, eh), { x: this.tx, y: this.ty }, this.k);
    grid.setAttribute('x', String(r.x));
    grid.setAttribute('y', String(r.y));
    grid.setAttribute('width', String(r.w));
    grid.setAttribute('height', String(r.h));
  }

  /**
   * Install the plan grid (user request 2026-11-29): SVG `<pattern>`
   * (50×50 world units — grid ~5× larger per user request —,
   * 1-px `non-scaling-stroke` line in very dark orange `#38220E`)
   * + a `<rect class="plan-grid">`
   * as the FIRST children of the viewport `<g>` — below all
   * plan elements, same pan/zoom transform as the plan
   * (docs „Hintergrund-Grid (2026-11-29)"). `renderSchematic()`
   * empties the host, so call this after EVERY render; theme value of
   * the component, not a RenderConfig value.
   */
  private installPlanGrid(): void {
    const vp = this.viewportEl;
    if (vp === null) return;
    const ns = 'http://www.w3.org/2000/svg';
    const defs = document.createElementNS(ns, 'defs');
    const pattern = document.createElementNS(ns, 'pattern');
    pattern.setAttribute('id', 'plan-grid');
    pattern.setAttribute('patternUnits', 'userSpaceOnUse');
    // Grid ~5× larger per user request (2026-11-29): 50 world units.
    pattern.setAttribute('width', '50');
    pattern.setAttribute('height', '50');
    const line = document.createElementNS(ns, 'path');
    line.setAttribute('d', 'M 50 0 L 0 0 0 50');
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', '#38220E');
    line.setAttribute('stroke-width', '1');
    line.setAttribute('vector-effect', 'non-scaling-stroke');
    pattern.appendChild(line);
    defs.appendChild(pattern);
    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('class', 'plan-grid');
    rect.setAttribute('fill', 'url(#plan-grid)');
    const first = vp.firstChild;
    if (first === null) {
      vp.appendChild(defs);
      vp.appendChild(rect);
    } else {
      vp.insertBefore(defs, first);
      vp.insertBefore(rect, first);
    }
    this.gridRectEl = rect;
  }

  /**
   * Zoom around an anchor `c` in viewBox coordinates; `k` is clamped
   * to 0.1…50. Invariant `(r−t)/k` across zoom steps — the cursor
   * point stays fixed (Task 17, `zoomTarget` in `viewport.ts`).
   */
  private zoomAt(c: Point, factor: number): void {
    const k0 = this.k;
    const k1 = clampK(k0 * factor);
    if (k1 === k0) return;
    const t = zoomTarget({ x: this.tx, y: this.ty }, k0, k1, c);
    this.tx = t.x;
    this.ty = t.y;
    this.k = k1;
    this.applyTransform();
  }

  private zoomCenter(factor: number): void {
    const vb = this.parseViewBox();
    this.zoomAt({ x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 }, factor);
  }

  /** Reset the view to factor `k`, content centered (`centerContent`). */
  private resetView(k: number): void {
    const vb = this.parseViewBox();
    const vbCx = vb.x + vb.w / 2;
    const vbCy = vb.y + vb.h / 2;
    const b = this.box;
    const ccx = b !== null ? (b.minX + b.maxX) / 2 : 0;
    const ccy = b !== null ? (b.minY + b.maxY) / 2 : 0;
    this.k = clampK(k);
    const t = centerContent(vbCx, vbCy, this.k, ccx, ccy);
    this.tx = t.x;
    this.ty = t.y;
    this.applyTransform();
  }

  /** Fit everything visible into the viewBox (factor via `fitZoom`, content centered). */
  private fitView(): void {
    const vb = this.parseViewBox();
    const b = this.box;
    const k =
      b !== null
        ? clampK(fitZoom(vb, { w: b.maxX - b.minX, h: b.maxY - b.minY }))
        : 1;
    this.resetView(k);
  }

  private async loadFile(file: File): Promise<void> {
    if (file.name.toLowerCase().endsWith('.asy')) {
      await this.loadAsyFile(file);
      return;
    }
    if (file.name.toLowerCase().endsWith('.json')) {
      // JSON library archive (Task 27, DropZone): merge import; only
      // the first dropped file is relevant (the drop handler takes it).
      await this.finalizeImport(() => importFromArchive(file), {
        success: this.archiveSuccess,
      });
      return;
    }
    try {
      const t0 = Date.now();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const json = await parseAsc(bytes);
      const ms = Date.now() - t0;
      const ast: Schematic = JSON.parse(json);

      this.setError(null);
      if (this.svgEl === null) return;
      this.ast = ast;
      this.viewportEl = renderSchematic(ast, this.svgEl, this.symbols);
      this.installPlanGrid();
      // 2026-12-06: a new plan starts without results (DATAFLAG labels
      // `???`, no hover hints).
      this.simResult = null;
      this.rebuildSimPlanLayers();
      this.box = contentBox(ast);
      this.resetView(1);
      this.lastFile = { name: file.name, bytes: bytes.byteLength, ms };
      this.renderStatus();
      // Task 33: the Simulation menu entry becomes active.
      this.syncSimMenu();
      // Task 25: a successful `.asc` load ends the start experience
      // (splash + wizard) and clears the no-file watermark.
      this.endStartExperience();
    } catch (err) {
      // Error contract (docs): the thrown string contains `line N: …`.
      // The last successful rendering stays visible.
      this.setError(typeof err === 'string' ? err : String(err));
    }
  }

  /**
   * Load an `.asy` file (picker/drop): session override — replaces the
   * library entry with the same base name (highest priority,
   * this session only; docs „Nutzer-Symbolbibliothek (Web)" → „Quellen
   * (Import)"). If a schematic is loaded, re-render with the updated
   * resolution; the current pan/zoom state is preserved.
   */
  private async loadAsyFile(file: File): Promise<void> {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const json = await parseAsy(bytes);
      const sym = JSON.parse(json) as AsySymbol;
      const key = file.name.replace(/\.asy$/i, '').toLowerCase();
      this.sessionSymbol = { name: key, symbol: sym };
      this.symbols = buildSymbolsMap(this.librarySymbols, this.sessionSymbol);
      this.setError(null);
      this.refreshSchematic();
      const r = this.resolution();
      this.setStatus(
        this.fmt('loadedAsSymbol', {
          name: file.name,
          tail:
            this.ast !== null
              ? this.fmt('schematicReRendered', {
                  resolved: String(r.resolved),
                  total: String(r.total),
                })
              : this.tr('noSchematicLoaded'),
        })
      );
    } catch (err) {
      // Error contract (docs): the thrown string contains `line N: …`.
      this.setError(typeof err === 'string' ? err : String(err));
    }
  }

  /**
   * Re-render of the last loaded schematic with the current symbol
   * resolution (library + session override). The new viewport `<g>`
   * starts untransformed, hence `applyTransform()` to re-apply
   * k/tx/ty.
   */
  private refreshSchematic(): void {
    const ast = this.ast;
    if (ast === null || this.svgEl === null) return;
    this.viewportEl = renderSchematic(ast, this.svgEl, this.symbols);
    this.installPlanGrid();
    // 2026-12-06: re-create the sim layers in the new viewport `<g>`;
    // an existing result stays applied (labels/values re-rendered).
    this.rebuildSimPlanLayers();
    this.updateSimLabels();
    this.applyTransform();
  }

  /** Resolution in the last schematic: `<resolved>/<total>` (docs status line). */
  private resolution(): { resolved: number; total: number } {
    const ast = this.ast;
    if (ast === null) return { resolved: 0, total: 0 };
    let resolved = 0;
    for (const s of ast.symbols) {
      // Basename-Lookup (Bugfix 2026-12-04): Pfad-qualifizierte Namen
      // (`Misc\\triode`) zählen gegen den Bibliotheks-Basename.
      if (this.symbols.has(symbolLookupKey(s.name).toLowerCase())) {
        resolved += 1;
      }
    }
    return { resolved, total: ast.symbols.length };
  }

  /** Status suffix with symbol resolution; empty when no schematic is loaded. */
  private resolutionTail(): string {
    if (this.ast === null) return '';
    const r = this.resolution();
    return this.fmt('resolutionTail', {
      resolved: String(r.resolved),
      total: String(r.total),
    });
  }

  private onFileChange = (ev: Event): void => {
    const input = ev.target as HTMLInputElement;
    const file =
      input.files !== null && input.files.length > 0 ? input.files[0] : null;
    input.value = '';
    if (file !== null) void this.loadFile(file);
  };

  private onDragOver = (ev: Event): void => {
    ev.preventDefault();
  };

  /**
   * Drop on the canvas (drop target; the hint line is removed): only
   * the **first** file is taken over. Extension router in
   * `loadFile()`: `.asc` (schematic), `.asy` (session symbol),
   * `.json` (library archive merge, Task 27).
   */
  private onDrop = (ev: Event): void => {
    ev.preventDefault();
    const de = ev as DragEvent;
    const files =
      de.dataTransfer !== null && de.dataTransfer !== undefined
        ? de.dataTransfer.files
        : null;
    const file = files !== null && files.length > 0 ? files[0] : null;
    if (file !== null) void this.loadFile(file);
  };

  /**
   * Midpoint + distance (in client pixels each) of a 2-pointer pair;
   * `null` on degenerate geometry (distance 0 or non-finite) —
   * then the pinch reference is set at the first non-degenerate move.
   */
  private pinchGeometry(pair: [Point, Point]): {
    midPx: Point;
    dist: number;
  } | null {
    const [a, b] = pair;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist <= 0 || !Number.isFinite(dist)) return null;
    return {
      midPx: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      dist: dist,
    };
  }

  /** `setPointerCapture` per finger (Task 21); silent fallback. */
  private setPointerCaptureFinger(pointerId: number): void {
    const svg = this.svgEl;
    if (svg === null || typeof svg.setPointerCapture !== 'function') {
      return;
    }
    try {
      svg.setPointerCapture(pointerId);
    } catch (_err) {
      // Capture refused (e.g. pointer already gone) →
      // the gesture still runs without capture.
    }
  }

  /** Release a pointer capture if present (silent fallback). */
  private releasePointerCaptureFinger(pointerId: number): void {
    const svg = this.svgEl;
    if (
      svg === null ||
      typeof svg.hasPointerCapture !== 'function' ||
      !svg.hasPointerCapture(pointerId) ||
      typeof svg.releasePointerCapture !== 'function'
    ) {
      return;
    }
    svg.releasePointerCapture(pointerId);
  }

  private onPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 || this.svgEl === null) return;
    // Docs „Verhalten" → pinch zoom (Task 21): three+ pointers ignored —
    // the first two remain the gesture.
    if (this.panning && this.pointers.size >= 2) return;
    if (this.pointers.has(ev.pointerId)) return;
    if (!this.panning) {
      // Gesture start (Task 19): free drag pan with the primary button,
      // Space key dropped; 2nd finger begins the pinch (Task 21).
      this.panning = true;
      this.svgEl.classList.add('panning');
      this.pinchState = null;
      this.lastClient = { x: ev.clientX, y: ev.clientY };
    }
    ev.preventDefault();
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.pointers.size === 2) {
      // Pinch reference (Task 21): the distance ratio starts at 1
      // ⇒ no jump on the first move; degenerate start (distance 0)
      // is initialized at the move (`pinchState === null`).
      const pair = this.pinchPair();
      const geo = pair !== null ? this.pinchGeometry(pair) : null;
      if (geo !== null) {
        this.pinchState = {
          prevMid: this.clientToViewBox(geo.midPx),
          dist: geo.dist,
          k: this.k,
        };
      }
    }
    this.setPointerCaptureFinger(ev.pointerId);
  };

  private onPointerMove = (ev: PointerEvent): void => {
    if (!this.panning || this.svgEl === null) return;
    if (!this.pointers.has(ev.pointerId)) return;
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.pointers.size >= 2) {
      // Pinch (Task 21): distance ratio → `k`, midpoint
      // displacement → 1:1 pan; `pinchStep` (viewport.ts) composes
      // both with the anchor at the midpoint.
      const pair = this.pinchPair();
      const geo = pair !== null ? this.pinchGeometry(pair) : null;
      if (geo === null) return;
      const mid = this.clientToViewBox(geo.midPx);
      if (this.pinchState === null) {
        // Reference missing (degenerate start-down) → set it here.
        this.pinchState = { prevMid: mid, dist: geo.dist, k: this.k };
        return;
      }
      const k1 = clampK((this.pinchState.k * geo.dist) / this.pinchState.dist);
      const t = pinchStep(
        { x: this.tx, y: this.ty },
        this.pinchState.k,
        this.pinchState.prevMid,
        mid,
        k1
      );
      this.k = k1;
      this.tx = t.x;
      this.ty = t.y;
      this.pinchState = { prevMid: mid, dist: geo.dist, k: k1 };
      this.applyTransform();
      return;
    }
    // One pointer: free pan (Task 19) — 1:1 with the mouse at EVERY
    // zoom factor (Task 17): the transform lives on the
    // `<g class="viewport">`, so the CTM of the SVG root is purely
    // (only viewBox→screen). Δt in viewBox units = Δclient / S,
    // independent of k (`panDelta` in `viewport.ts`).
    if (this.lastClient === null) return;
    const ctm = this.svgEl.getScreenCTM();
    if (ctm === null) return;
    const d = panDelta(
      ev.clientX - this.lastClient.x,
      ev.clientY - this.lastClient.y,
      Math.hypot(ctm.a, ctm.c)
    );
    this.tx += d.x;
    this.ty += d.y;
    this.lastClient = { x: ev.clientX, y: ev.clientY };
    this.applyTransform();
  };

  private onPointerUp = (ev: PointerEvent): void => {
    if (!this.panning || !this.pointers.has(ev.pointerId)) return;
    this.releasePointerCaptureFinger(ev.pointerId);
    this.pointers.delete(ev.pointerId);
    if (this.pointers.size === 0) {
      // All fingers up: the gesture ends completely (contract of Tasks 17/19).
      this.endPan();
      return;
    }
    // 2 → 1: pinch ends; the surviving finger pans on **seamlessly**
    // (docs „Verhalten" → pinch zoom): new pan start = the current
    // position of its pointer, no jumps.
    this.pinchState = null;
    const survivor = this.pointers.values().next();
    if (!survivor.done) {
      this.lastClient = survivor.value;
    }
  };

  /** `pointercancel`: same semantics as `pointerup` (Task 21). */
  private onPointerCancel = (ev: PointerEvent): void => {
    this.onPointerUp(ev);
  };

  private onWheel = (ev: WheelEvent): void => {
    if (this.svgEl === null) return;
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.25 : 1 / 1.25;
    this.zoomAt(this.clientToViewBox({ x: ev.clientX, y: ev.clientY }), factor);
  };

  render() {
    return (
      <div class="viewer">
        {/* Menubar (Task 22, docs „Menüleiste (Task 22)"):
            File · Edit · View · Help — not modal, toggled imperatively
            via `hidden` (no @State). */}
        <div class="menubar">
          <div class="menu">
            <button
              type="button"
              class="menu-title"
              onClick={() => {
                this.openMenu('file');
              }}
              data-i18n="menuFile"
            >
              {this.tr('menuFile')}
            </button>
            <ul class="menu-panel" data-menu-panel="file" hidden>
              <li>
                <button
                  type="button"
                  class="menu-item"
                  data-i18n="menuOpen"
                  onClick={this.onFileOpen}
                >
                  {this.tr('menuOpen')}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  class="menu-item"
                  data-i18n="menuOpenSymbol"
                  onClick={this.onFileOpenSymbol}
                >
                  {this.tr('menuOpenSymbol')}
                </button>
              </li>
              <li class="menu-separator" aria-hidden="true"></li>
              <li>
                <button
                  type="button"
                  class="menu-item"
                  data-i18n="menuLibrary"
                  onClick={this.onFileLibrary}
                >
                  {this.tr('menuLibrary')}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  class="menu-item"
                  data-i18n="menuSettings"
                  onClick={this.onFileSettings}
                >
                  {this.tr('menuSettings')}
                </button>
              </li>
            </ul>
          </div>
          <div class="menu">
            <button
              type="button"
              class="menu-title"
              onClick={() => {
                this.openMenu('edit');
              }}
              data-i18n="menuEdit"
            >
              {this.tr('menuEdit')}
            </button>
            {/* Placeholder (Task 22, docs „Edit"): no entries yet. */}
            <ul class="menu-panel" data-menu-panel="edit" hidden></ul>
          </div>
          <div class="menu">
            <button
              type="button"
              class="menu-title"
              onClick={() => {
                this.openMenu('view');
              }}
              data-i18n="menuView"
            >
              {this.tr('menuView')}
            </button>
            <ul class="menu-panel" data-menu-panel="view" hidden>
              <li>
                <button
                  type="button"
                  class="menu-item"
                  data-i18n="menuZoomIn"
                  onClick={this.onViewZoomIn}
                >
                  {this.tr('menuZoomIn')}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  class="menu-item"
                  data-i18n="menuZoomOut"
                  onClick={this.onViewZoomOut}
                >
                  {this.tr('menuZoomOut')}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  class="menu-item"
                  data-i18n="menuReset"
                  onClick={this.onViewReset}
                >
                  {this.tr('menuReset')}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  class="menu-item"
                  data-i18n="menuFit"
                  onClick={this.onViewFit}
                >
                  {this.tr('menuFit')}
                </button>
              </li>
            </ul>
          </div>
          {/* Simulation menu (Task 33, docs „Simulation (Task 33)"):
              „`.op`-Analyse starten" — only active with a loaded schematic. */}
          <div class="menu">
            <button
              type="button"
              class="menu-title"
              onClick={() => {
                this.openMenu('simulate');
              }}
              data-i18n="menuSimulation"
            >
              {this.tr('menuSimulation')}
            </button>
            <ul class="menu-panel" data-menu-panel="simulate" hidden>
              <li>
                <button
                  type="button"
                  class="menu-item"
                  data-i18n="menuSimulateOp"
                  ref={(el) => {
                    this.simMenuBtnEl = el;
                  }}
                  disabled={this.ast === null}
                  onClick={this.onSimulateOp}
                >
                  {this.tr('menuSimulateOp')}
                </button>
              </li>
            </ul>
          </div>
          <div class="menu">
            <button
              type="button"
              class="menu-title"
              onClick={() => {
                this.openMenu('help');
              }}
              data-i18n="menuHelp"
            >
              {this.tr('menuHelp')}
            </button>
            <ul class="menu-panel" data-menu-panel="help" hidden>
              <li>
                <button
                  type="button"
                  class="menu-item"
                  data-i18n="menuInfo"
                  onClick={this.onHelpInfo}
                >
                  {this.tr('menuInfo')}
                </button>
              </li>
            </ul>
          </div>
        </div>
        {/* Hidden file inputs (Task 22): „Open…" (`.asc`),
            „Open Symbol…" (`.asy`) — existing `onFileChange`-/
            `loadFile`-/`loadAsyFile` paths; „Datei importieren…"
            (`.zip`/`.json`, Task 29). */}
        <input
          type="file"
          accept=".asc"
          hidden
          ref={(el) => {
            this.ascInputEl = el;
          }}
          onChange={this.onFileChange}
        />
        <input
          type="file"
          accept=".asy"
          hidden
          ref={(el) => {
            this.asyInputEl = el;
          }}
          onChange={this.onFileChange}
        />
        {/* Hidden file-import input of the Settings (Task 29,
            `.zip` **and** `.json`) — `data-import-file-input`. */}
        <input
          type="file"
          accept=".zip,.json"
          hidden
          data-import-file-input
          ref={(el) => {
            this.importFileInputEl = el;
          }}
          onChange={this.onImportFileChange}
        />
        {/* Hidden zip input of the setup wizard (Task 25) — separate
            from the Settings file-import input, uniquely addressable
            via `data-wizard-zip`. */}
        <input
          type="file"
          accept=".zip"
          hidden
          data-wizard-zip
          ref={(el) => {
            this.wizardZipInputEl = el;
          }}
          onChange={this.onWizardZipChange}
        />
        <div class="error-panel" hidden></div>
        <div class="canvas" onDragOver={this.onDragOver} onDrop={this.onDrop}>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 100 100"
            preserveAspectRatio="xMidYMid meet"
            onPointerDown={this.onPointerDown}
            onPointerMove={this.onPointerMove}
            onPointerUp={this.onPointerUp}
            onPointerCancel={this.onPointerCancel}
            onWheel={this.onWheel}
          ></svg>
          {/* No-file watermark (Task 25): centered over the canvas,
              `pointer-events:none`, toggled imperatively via `hidden` (no @State). */}
          <div class="no-file" hidden data-i18n="noFile">
            {this.tr('noFile')}
          </div>
          {/* Hover hint (2026-12-06): net name + voltage, positioned near
              the mouse over the canvas (delegated hit-layer handlers). */}
          <div class="sim-hint" data-sim-hint hidden aria-hidden="true"></div>
        </div>
        {/* Status bar at the very bottom (Task-22 follow-up, user request
            2026-11-28): as in desktop applications — in the shadow DOM
            **after** the canvas; `.canvas` fills as `flex:1` the space
            between menubar and status bar. */}
        <div class="status" hidden data-i18n="statusReady">
          {this.tr('statusReady')}
        </div>
        {/* Start experience (Task 25): splash card with hero strip — always
            at app start, toggled imperatively via the `data-splash` ref
            (no @State); the setup wizard lies above it; docs
            „Start-Erlebnis (Task 25)". */}
        <div class="splash-overlay" data-splash hidden>
          <div
            class="splash"
            role="dialog"
            aria-modal="true"
            aria-labelledby="splash-title"
          >
            <div class="splash-hero">
              <img
                class="splash-hero-img"
                src="splash/splash.png"
                alt=""
                aria-hidden="true"
                draggable={false}
                onError={() => {
                  // Fallback (docs): image missing → hero strip `hidden`;
                  // card stays readable with the CSS surface.
                  if (this.splashHeroEl !== null) this.splashHeroEl.hidden = true;
                }}
              />
            </div>
            <div class="splash-body">
              <h1
                class="splash-title"
                id="splash-title"
                data-i18n="splashTitle"
              >
                {this.tr('splashTitle')}
              </h1>
              <p class="splash-claim" data-i18n="splashClaim">
                {this.tr('splashClaim')}
              </p>
              <div class="splash-actions">
                <button
                  type="button"
                  class="splash-primary"
                  data-i18n="splashOpen"
                  onClick={this.onSplashOpenSchematic}
                >
                  {this.tr('splashOpen')}
                </button>
                <button
                  type="button"
                  class="splash-setup"
                  data-splash-setup
                  data-i18n="splashSetup"
                  onClick={this.onSplashSetup}
                >
                  {this.tr('splashSetup')}
                </button>
              </div>
              <div class="splash-footer">
                <button
                  type="button"
                  class="splash-skip"
                  data-i18n="splashSkip"
                  onClick={this.onSplashSkip}
                >
                  {this.tr('splashSkip')}
                </button>
              </div>
            </div>
          </div>
        </div>
        {/* Setup wizard (Task 25): 3 steps above the splash (`z-index:20`),
            toggled imperatively via `hidden` + `renderWizard()` (no @State);
            no Escape-/backdrop close. Step-2 source: directory (only
            `canPickDirectory`) or zip (own input). */}
        <div class="wizard-overlay" data-wizard hidden>
          <div
            class="wizard"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wizard-title"
          >
            {/* Task 28: header row = drag handle + ✕ (closes like „Später"). */}
            <div
              class="dialog-header"
              onPointerDown={this.onDialogHeaderPointerDown}
            >
              <h2 class="wizard-title" id="wizard-title" data-i18n="wizardTitle">
                {this.tr('wizardTitle')}
              </h2>
              <button
                type="button"
                class="dialog-close-x"
                aria-label={this.tr('closeAria')}
                data-i18n-aria="closeAria"
                onClick={this.onWizardCloseX}
              >
                ✕
              </button>
            </div>
            <div class="wizard-step" data-wizard-step="1">
              <p class="wizard-text" data-i18n="wizardStep1Text">
                {this.tr('wizardStep1Text')}
              </p>
              <div class="wizard-footer">
                <button
                  type="button"
                  class="wizard-skip"
                  data-i18n="wizardSkip"
                  onClick={this.onSplashSkip}
                >
                  {this.tr('wizardSkip')}
                </button>
                <button
                  type="button"
                  class="wizard-primary"
                  data-wizard-cta
                  data-i18n="wizardNext"
                  onClick={this.onWizardNext}
                >
                  {this.tr('wizardNext')}
                </button>
              </div>
            </div>
            <div class="wizard-step" data-wizard-step="2" hidden>
              <p class="wizard-text" data-i18n="wizardStep2Text">
                {this.tr('wizardStep2Text')}
              </p>
              <div class="wizard-actions">
                {this.canPickDirectory ? (
                  <button
                    type="button"
                    data-i18n="wizardPickDir"
                    onClick={this.onWizardPickDir}
                  >
                    {this.tr('wizardPickDir')}
                  </button>
                ) : null}
                <button
                  type="button"
                  data-i18n="wizardPickZip"
                  onClick={this.openWizardZipPicker}
                >
                  {this.tr('wizardPickZip')}
                </button>
              </div>
              {/* Task 26: source display (below the selection buttons):
                  „Quelle: <name>" or placeholder — `renderWizard()`. */}
              <p class="wizard-source" data-wizard-source data-i18n="wizardSourceNone">
                {this.tr('wizardSourceNone')}
              </p>
              <div class="wizard-footer">
                <button
                  type="button"
                  class="wizard-quiet"
                  data-i18n="wizardBack"
                  onClick={this.onWizardBack}
                >
                  {this.tr('wizardBack')}
                </button>
                <button
                  type="button"
                  class="wizard-primary"
                  data-wizard-cta
                  data-wizard-start
                  disabled
                  data-i18n="wizardStart"
                  onClick={this.onWizardStartImport}
                >
                  {this.tr('wizardStart')}
                </button>
              </div>
            </div>
            <div class="wizard-step" data-wizard-step="3" hidden>
              {/* Task 26: source line as the first line (also covers the
                  zip fast path) — `renderWizard()`. */}
              <p class="wizard-source" data-wizard-source data-i18n="wizardSourceNone">
                {this.tr('wizardSourceNone')}
              </p>
              <p class="wizard-status" data-wizard-status data-i18n="wizardImporting">
                {this.tr('wizardImporting')}
              </p>
              {/* Task 36: progress bar (directory import) —
                  `done/total` + percent (`renderWizardProgress()`);
                  zip import shows the throbber instead. */}
              <div class="wizard-progress" data-wizard-progress hidden>
                <div class="wizard-progress-bar">
                  <div class="wizard-progress-fill"></div>
                </div>
                <span class="wizard-progress-text"></span>
              </div>
              {/* Task 26: throbber — `.is-active` exactly as long as a
                  **zip** import is running (`wizardResult === null`,
                  `wizardSource === null`; Task 36). */}
              <div
                class="wizard-throbber"
                data-wizard-throbber
                aria-hidden="true"
              >
                <span></span><span></span><span></span>
              </div>
              <p class="wizard-error-text" data-wizard-error hidden></p>
              {/* Task 26: „Fertig" footer — visible only on success;
                  „Fertig" closes only the wizard (no auto-close). */}
              <div class="wizard-footer" data-wizard-foot-ok hidden>
                <button
                  type="button"
                  class="wizard-primary"
                  data-wizard-cta
                  data-i18n="wizardDone"
                  onClick={this.onWizardDone}
                >
                  {this.tr('wizardDone')}
                </button>
              </div>
              <div class="wizard-footer" data-wizard-foot3 hidden>
                <button
                  type="button"
                  class="wizard-quiet"
                  data-i18n="wizardBack"
                  onClick={this.onWizardBack}
                >
                  {this.tr('wizardBack')}
                </button>
                <button
                  type="button"
                  class="wizard-skip"
                  data-i18n="wizardSkip"
                  onClick={this.onSplashSkip}
                >
                  {this.tr('wizardSkip')}
                </button>
              </div>
            </div>
          </div>
        </div>
        {/* Settings window (Task 22, docs „Settings-Fenster (Task 22)"):
            modal, toggled imperatively via `hidden` (no @State);
            „Schließen" button + Escape close, backdrop click
            does **not** close (Task-20 decision). */}
        <div class="settings-overlay" data-settings hidden>
          <div
            class="settings"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
          >
            {/* Task 28: header row = drag handle + ✕ (closes like the footer button). */}
            <div
              class="dialog-header"
              onPointerDown={this.onDialogHeaderPointerDown}
            >
              <h2 class="settings-title" id="settings-title" data-i18n="settingsTitle">
                {this.tr('settingsTitle')}
              </h2>
              <button
                type="button"
                class="dialog-close-x"
                aria-label={this.tr('closeAria')}
                data-i18n-aria="closeAria"
                onClick={this.onSettingsClose}
              >
                ✕
              </button>
            </div>
            <section class="settings-section">
              <h3 class="settings-section-title" data-i18n="settingsSection">
                {this.tr('settingsSection')}
              </h3>
              <p class="settings-status" data-settings-status></p>
              <p class="settings-note" data-i18n="settingsNote">
                {this.tr('settingsNote')}
              </p>
              {/* Task 29: exclusively the three import/export
                  actions; „Bibliothek entfernen" is set apart in
                  its own row (`.settings-actions-remove`). */}
              <div class="settings-actions">
                <button
                  type="button"
                  data-i18n="settingsImportFile"
                  onClick={() => this.openImportFilePicker()}
                >
                  {this.tr('settingsImportFile')}
                </button>
                {this.canPickDirectory ? (
                  <button
                    type="button"
                    data-i18n="settingsDir"
                    onClick={() => {
                      void this.chooseDirectory();
                    }}
                  >
                    {this.tr('settingsDir')}
                  </button>
                ) : null}
                <button
                  type="button"
                  data-library-export
                  data-i18n="settingsExport"
                  ref={(el) => {
                    this.libraryExportBtnEl = el;
                  }}
                  onClick={this.onLibraryExport}
                >
                  {this.tr('settingsExport')}
                </button>
              </div>
              <div class="settings-actions-remove">
                <button
                  type="button"
                  data-i18n="settingsRemove"
                  onClick={() => {
                    void this.removeLibrary();
                  }}
                >
                  {this.tr('settingsRemove')}
                </button>
              </div>
            </section>
            {/* Task 31: language (i18n): the selection overrides and
                persists the active language (`setLanguage` +
                `applyLanguage`). */}
            <section class="settings-section">
              <h3 class="settings-section-title" data-i18n="settingsLanguage">
                {this.tr('settingsLanguage')}
              </h3>
              <select
                class="settings-language"
                data-language-select
                onChange={this.onLanguageChange}
              >
                <option value="de">{this.tr('languageDe')}</option>
                <option value="en">{this.tr('languageEn')}</option>
              </select>
            </section>
            <div class="settings-footer">
              <button
                type="button"
                class="settings-close"
                data-i18n="settingsClose"
                onClick={this.onSettingsClose}
              >
                {this.tr('settingsClose')}
              </button>
            </div>
          </div>
        </div>
        {/* Library window (Task 27, File → „Bibliothek…"):
            title + status line, search field, list
            (rows `[data-library-row]`) and preview SVG; toggled imperatively
            via `hidden` (no @State). Close via Escape + „Schließen";
            backdrop click does not close (Task-20 decision). */}
        <div class="library-overlay" data-library hidden>
          <div
            class="library-window"
            role="dialog"
            aria-modal="true"
            aria-labelledby="library-title"
          >
            {/* Task 28: header row = drag handle + ✕ (closes like the footer button). */}
            <div
              class="dialog-header"
              onPointerDown={this.onDialogHeaderPointerDown}
            >
              <h2 class="library-title" id="library-title" data-i18n="libraryTitle">
                {this.tr('libraryTitle')}
              </h2>
              <button
                type="button"
                class="dialog-close-x"
                aria-label={this.tr('closeAria')}
                data-i18n-aria="closeAria"
                onClick={this.onLibraryClose}
              >
                ✕
              </button>
            </div>
            <p class="library-status" data-library-status></p>
            <input
              type="text"
              class="library-search"
              data-library-search
              placeholder={this.tr('librarySearchPlaceholder')}
              onInput={this.onLibrarySearch}
            />
            <ul class="library-list" data-library-list></ul>
            <svg
              class="library-preview"
              data-library-preview
              viewBox="0 0 100 100"
            ></svg>
            <div class="library-footer">
              <button
                type="button"
                class="library-close"
                data-i18n="libraryClose"
                onClick={this.onLibraryClose}
              >
                {this.tr('libraryClose')}
              </button>
            </div>
          </div>
        </div>
        {/* Export window (Task 36, Settings „Export…"): category
            rows (checkbox checked by default + label + counter) are
            built imperatively into `[data-export-list]`; Task-28
            conventions (`.dialog-header` + drag + ✕, footer, Escape;
            backdrop click does not close); lies above Settings (`z-40`). */}
        <div class="export-overlay" data-export hidden>
          <div
            class="export-window"
            role="dialog"
            aria-modal="true"
            aria-labelledby="export-title"
          >
            <div
              class="dialog-header"
              onPointerDown={this.onDialogHeaderPointerDown}
            >
              <h2 class="export-title" id="export-title" data-i18n="exportTitle">
                {this.tr('exportTitle')}
              </h2>
              <button
                type="button"
                class="dialog-close-x"
                aria-label={this.tr('closeAria')}
                data-i18n-aria="closeAria"
                onClick={this.onExportCloseX}
              >
                ✕
              </button>
            </div>
            <ul class="export-list" data-export-list></ul>
            <div class="export-footer">
              <button
                type="button"
                class="export-close"
                data-i18n="exportClose"
                onClick={this.onExportClose}
              >
                {this.tr('exportClose')}
              </button>
              <button
                type="button"
                class="export-primary"
                data-export-run
                disabled
                data-i18n="exportButton"
                onClick={this.onExportRun}
              >
                {this.tr('exportButton')}
              </button>
            </div>
          </div>
        </div>
        {/* Simulation dialog (Task 33, docs „Verhalten
            <schematic-viewer>" → „Simulations-Dialog"): opens with the
            run (running state: timer + bar), stays open at the end with
            the duration line + „OK" (2026-12-07, User-Request). Task-28
            conventions (`.dialog-header` + drag + ✕, footer, Escape;
            backdrop does not close). Content (warnings/errors) is built
            imperatively into `[data-sim-body]`. */}
        <div class="sim-overlay" data-sim hidden>
          <div
            class="sim-window"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sim-title"
          >
            <div
              class="dialog-header"
              onPointerDown={this.onDialogHeaderPointerDown}
            >
              <h2 class="sim-title" id="sim-title" data-i18n="simTitle">
                {this.tr('simTitle')}
              </h2>
              <button
                type="button"
                class="dialog-close-x"
                aria-label={this.tr('closeAria')}
                data-i18n-aria="closeAria"
                onClick={this.onSimClose}
              >
                ✕
              </button>
            </div>
            <div class="sim-body" data-sim-body></div>
            <div class="sim-footer">
              <button
                type="button"
                class="sim-close"
                data-sim-ok
                data-i18n="simOk"
                hidden
                onClick={this.onSimClose}
              >
                {this.tr('simOk')}
              </button>
            </div>
          </div>
        </div>
        {/* Info window (Task 22, Help → „Info"): small window with
            project info; „Schließen" button + Escape close. */}
        <div class="info-overlay" data-info hidden>
          <div class="info" role="dialog" aria-modal="true" aria-labelledby="info-title">
            {/* Task 28: header row = drag handle + ✕ (closes like the footer button). */}
            <div
              class="dialog-header"
              onPointerDown={this.onDialogHeaderPointerDown}
            >
              <h2 class="info-title" id="info-title" data-i18n="infoTitle">
                {this.tr('infoTitle')}
              </h2>
              <button
                type="button"
                class="dialog-close-x"
                aria-label={this.tr('closeAria')}
                data-i18n-aria="closeAria"
                onClick={this.onInfoClose}
              >
                ✕
              </button>
            </div>
            <p class="info-text" data-i18n="infoText">
              {this.tr('infoText')}
            </p>
            <div class="info-footer">
              <button
                type="button"
                class="info-close"
                data-i18n="infoClose"
                onClick={this.onInfoClose}
              >
                {this.tr('infoClose')}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
