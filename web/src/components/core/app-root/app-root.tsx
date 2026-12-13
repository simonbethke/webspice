import { Component, Element, h } from '@stencil/core';
import {
  defaultConfig,
  renderSymbolPreview,
  symbolLookupKey,
  type RenderConfig,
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
import { moveSymbolsWithWires } from '../../../edit/symbol-move';
import type {
  SimJob,
  SimJobStatus,
  SimulationResult,
  SimProgress,
} from '../../../types/sim';
import {
  firstAnalysisLine,
  generateNetlist,
} from '../../../sim/netlist';
import { extractBlockSubckts } from '../../../sim/block-extract';
import { JobQueue, type JobRunner } from '../../../sim/job-queue';
import {
  formatSimCommand,
  isValidTstop,
  parseSimCommand,
  SIM_COMMAND_SYNTAX,
  type ParsedSimCommand,
  type SimCommandKind,
  type SimTranState,
} from '../../../sim/sim-command';
import { ensureWasm, parseAsc, parseAsy, simulateOpProgress } from '../../../wasm';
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
import { BUILD_TIME, BUILD_VERSION } from '../../../build-info';
import { ToolbarMenu } from '../ws-toolbar/ws-toolbar';
import { TaskbarJob } from '../ws-taskbar/ws-taskbar';
import { TabBarItem } from '../ws-tab-bar/ws-tab-bar';
import { ContextMenuItem } from '../ws-context-menu/ws-context-menu';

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
 * Button reference (docs „Button component (Task 42)"): a raw
 * `<button>` (native `focus()`) or a `<ws-button>` host — its
 * `focusButton()` forwards focus to the inner button (the host itself is
 * not natively focusable). Both support the `disabled` property; the
 * viewer only needs those, so the refs stay tag-agnostic.
 */
/**
 * Completion toast (Task 54): auto-dismiss delay (ms) — a new
 * completion replaces the toast before it (only one at a time).
 */
const TOAST_DISMISS_MS = 8000;

type ButtonRef = HTMLElement & {
  disabled?: boolean;
  focusButton?: () => Promise<void>;
};

/**
 * Task 43: `<ws-dialog>` host — the Stencil props the viewer uses.
 * `open` replaces the old `hidden` toggling; `escapeClose` is the
 * viewer's Escape-chain gate (docs „Dialog component (Task 43)").
 */
type DialogEl = HTMLElement & {
  open: boolean;
  dialogTitle?: string;
  escapeClose: boolean;
  closeLabel?: string;
};

/**
 * Task 44: `<ws-toolbar>` host — the Stencil props the viewer uses
 * (docs „Toolbar component (Task 44)"): `menus` (the menu model, rebuilt
 * imperatively on language change / schematic load) and `escapeClose`
 * (the Escape-chain gate, synced by `syncEscapeTargets()`).
 */
type ToolbarEl = HTMLElement & {
  menus: ToolbarMenu[];
  escapeClose: boolean;
};

/**
 * Task 52: `<ws-taskbar>` host — the Stencil props the viewer uses
 * (docs „Asynchrone Simulations-Aufträge (Task 52)" → „Task bar"): the
 * rows + texts are rebuilt imperatively (`syncTaskbar`) on job changes
 * and language change; actions arrive via `taskbar-action`.
 */
type TaskbarEl = HTMLElement & {
  jobs: TaskbarJob[];
  activeText: string;
  timerText: string;
  progress?: number | null;
  pctText: string;
  listAria: string;
  resultText: string;
};

/**
 * Task 56: `<ws-tab-bar>` host — the Stencil props the viewer uses
 * (docs „Tab bar component (Task 56)"): the tab bar is declarative; the
 * viewer keeps the tab state and syncs the props imperatively
 * (`syncTabBar`) on tab changes and language change; activations arrive
 * via `tab-activate`/`tab-close`.
 */
type TabBarEl = HTMLElement & {
  mainLabel: string;
  tabs: TabBarItem[];
  activeTab: string;
  closeLabel: string;
};

/**
 * Task 56: `<ws-result-panel>` host — the Stencil props the app root
 * sets (docs „Result panel component (Task 56)"); the `[hidden]`
 * toggling stays with the app root.
 */
type ResultPanelEl = HTMLElement & {
  job: SimJob;
  symbols: Map<string, AsySymbol>;
  renderConfig: RenderConfig;
  plotHint: string;
  simOpPoint: string;
  warningsTitle: string;
  contextItems: ContextMenuItem[];
};

/**
 * Task 45: `<ws-canvas>` host — the Stencil props/methods the viewer uses
 * (docs „Canvas component (Task 45)"): `ast`/`symbols` (the viewer keeps
 * the AST and the symbol map and passes them here), `requestRender()`
 * (re-render with the current symbol map, transform preserved) and the
 * View-menu actions `zoomIn`/`zoomOut`/`resetView`/`fitView`; the
 * sim overlay layers go into the element from `getViewportElement()`.
 * The methods are `@Method() async` (host-exposed); their bodies run
 * synchronously, so the DOM work is done when the call returns.
 */
type CanvasEl = HTMLElement & {
  ast: Schematic | null;
  symbols?: Map<string, AsySymbol>;
  /** Resolved context menu entries (plain data channel, no re-render). */
  contextItems?: ContextMenuItem[];
  requestRender(): Promise<void>;
  zoomIn(): Promise<void>;
  zoomOut(): Promise<void>;
  resetView(): Promise<void>;
  fitView(): Promise<void>;
  getViewportElement(): Promise<SVGElement | null>;
};

/**
 * Application root: load a `.asc` file (picker/drag & drop), parse via WASM,
 * render as SVG. `.asy` symbol files (picker/drag & drop) replace the
 * library entry with the same base name (higher priority) and thus
 * resolve real symbol geometries instead of placeholder boxes (docs
 * „Web-Frontend“). The drawing area (SVG host + pan/zoom viewport) lives
 * in the `<ws-canvas>` component since Task 45 (docs „Canvas component
 * (Task 45)"); the viewer keeps the AST/model data and delegates the
 * View-menu actions to the canvas.
 *
 * Note: the status/error domains are updated imperatively, not via
 * `@State`. A re-render would remove the content rendered imperatively
 * into the `<svg>` (Stencil only patches declarative VNodes); this keeps
 * the last successful rendering visible on errors.
 */
@Component({
  tag: 'app-root',
  styleUrl: 'app-root.css',
  shadow: true,
})
export class AppRoot {
  @Element() el!: HTMLElement;

  /**
   * `<ws-canvas>` (Task 45): the drawing area — SVG host + pan/zoom
   * viewport + plan grid. Set via ref; the viewer keeps the AST/model
   * data and passes it to the canvas (docs „Canvas component
   * (Task 45)").
   */
  private wsCanvasEl: CanvasEl | null = null;
  private statusEl: HTMLElement | null = null;
  /** Task bar host (Task 52, `<ws-taskbar>`; docked in the status bar,
   *  left half — Task 53 follow-up; props set imperatively via
   *  `syncTaskbar`). */
  private taskbarEl: TaskbarEl | null = null;
  /** Parse-data span, right half of the status bar (Task 53 follow-up);
   *  `setStatus()`/`renderStatus()` write here (NOT into `.status`, which
   *  would destroy the docked task bar). */
  private statusDataEl: HTMLElement | null = null;
  /** Center span of the status bar (object selection, 2026-12-13 user
   *  request): fed by the `canvas-selection` event of `<ws-canvas>`
   *  (docs „Behavior of `<app-root>`" → status bar). */
  private statusSelEl: HTMLElement | null = null;
  /** Labels of the current object selection (empty = nothing selected). */
  private selectionLabels: string[] = [];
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
  /** Splash card (Task 25, `data-splash`), toggled imperatively via `open` (Task 43). */
  private splashEl: DialogEl | null = null;
  /** Hero strip (Task 25): `hidden` on `<img>` failure (onerror). */
  private splashHeroEl: HTMLElement | null = null;
  /** Primary splash CTA (Task 25, "Open schematic"; A11y focus when
   *  shown). Task 54: footer-right, visible only with a library. */
  private splashCtaEl: ButtonRef | null = null;
  /** „Später" link (splash footer left, Task 54: focus fallback when
   *  the primary CTA is hidden — no library). */
  private splashSkipEl: HTMLElement | null = null;
  /** Setup wizard over the splash (Task 25, `data-wizard`), imperatively via `open` (Task 43). */
  private wizardEl: DialogEl | null = null;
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
   * ("Done"/"Later"/✕) only closes the wizard, Settings stays open,
   * and "Later" does **not** end the start experience.
   */
  private wizardFromSettings = false;
  /** „Import starten" button (wizard step 2; enabled with a chosen source). */
  private wizardStartBtnEl: ButtonRef | null = null;
  /** Wizard's own hidden Zip input (Task 25; separate from Settings). */
  private wizardZipInputEl: HTMLInputElement | null = null;
  /** „keine Datei geladen" watermark on the canvas (Task 25). */
  private noFileEl: HTMLElement | null = null;
  /** Menu bar (Task 44, `<ws-toolbar>`): menu model + open/close live in
   *  the component; the viewer receives `menu-action` (docs
   *  „Toolbar component (Task 44)"). */
  private toolbarEl: ToolbarEl | null = null;
  /** Settings window (Task 22, `data-settings`), imperative via `open` (Task 43). */
  private settingsEl: DialogEl | null = null;
  /** Status line of the „Bibliothek" section (Task 22, `data-settings-status`). */
  private settingsStatusEl: HTMLElement | null = null;
  /** Info window (Task 22, Help → „Info", `data-info`), imperative via `open` (Task 43). */
  private infoEl: DialogEl | null = null;
  /** Library window (Task 27, `data-library`), imperative via `open` (Task 43). */
  private libraryEl: DialogEl | null = null;
  /** Status line of the library window (Task 27, `data-library-status`). */
  private libraryStatusEl: HTMLElement | null = null;
  /** Search field of the library window (Task 27, `data-library-search`). */
  private librarySearchEl: HTMLInputElement | null = null;
  /** Symbol list of the library window (Task 27, `data-library-list`). */
  private libraryListEl: HTMLElement | null = null;
  /** Preview SVG of the library window (Task 27, `[data-library-preview]`). */
  private libraryPreviewEl: SVGSVGElement | null = null;
  /** „Export…" (Task 27, renamed in Task 29): `disabled` when the library is empty. */
  private libraryExportBtnEl: ButtonRef | null = null;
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
  /** Tab bar (Task 52, `[data-tab-bar]`; Task 56: `<ws-tab-bar>` host):
   *  main tab + result tabs, declarative — props synced via
   *  `syncTabBar` (the viewer does not re-render). */
  private tabBarEl: TabBarEl | null = null;
  /** Container of the result panels (Task 52, `[data-result-panels]`). */
  private resultPanelsEl: HTMLElement | null = null;
  /** Completion toast (Task 54, `[data-toast]`): container + job line
   *  (`[data-toast-job]`), toggled imperatively via `hidden`. */
  private toastEl: HTMLElement | null = null;
  private toastJobEl: HTMLElement | null = null;
  /** Error dialog (Task 52, `[data-sim-error-dialog]`), imperative via
   *  `open` (Task 43): run errors + generator errors. */
  private simErrorEl: DialogEl | null = null;
  /** Body of the error dialog (Task 52, `[data-sim-error-body]`). */
  private simErrorBodyEl: HTMLElement | null = null;
  /**
   * Simulation command dialog (Task 58, `[data-sim-cmd]`, docs „Simulation
   * Command Dialog (Task 58)"): opened from the canvas context menu on a
   * `.tran`/`.op` directive; topmost of the Escape chain. The content is
   * declarative (render), the wiring imperative (no `@State`).
   */
  private simCmdEl: DialogEl | null = null;
  /** The TEXT index in `ast.texts` being edited (`null` = closed). */
  private simCmdTextIndex: number | null = null;
  /** Active tab of the dialog (Task 58). */
  private simCmdKind: SimCommandKind = 'tran';
  /** The text field was manually edited (not regenerated from the
   *  fields) — blur/tab-switch parse + live validation hook on it. */
  private simCmdTextDirty = false;
  // Task 58: dialog element refs (queried in `componentDidLoad`).
  private simCmdTstopEl: HTMLInputElement | null = null;
  private simCmdTstartEl: HTMLInputElement | null = null;
  private simCmdTmaxEl: HTMLInputElement | null = null;
  private simCmdOptEls: Record<string, HTMLInputElement | null> = {};
  private simCmdNodiscardEl: HTMLInputElement | null = null;
  private simCmdSteadyEl: HTMLInputElement | null = null;
  private simCmdSyntaxEl: HTMLElement | null = null;
  private simCmdTextEl: HTMLInputElement | null = null;
  private simCmdErrorEl: HTMLElement | null = null;
  private simCmdOkEl: ButtonRef | null = null;
  /**
   * Open result tabs (Task 52): one per finished job, in opening order;
   * the panel is built imperatively (read-only view of the job snapshot).
   */
  private resultTabs: Array<{ jobId: string; panel: HTMLElement }> = [];
  /** Active tab (Task 52): `'main'` (the editable plan) or a result-tab
   *  job id. */
  private activeTab = 'main';
  /**
   * Completion toast (Task 54, docs „Completion toast"): the job whose
   * result is shown (`null` = none) + the auto-dismiss timeout.
   */
  private toastJobId: string | null = null;
  private toastTimer: number | null = null;
  /** Last seen status per job (Task 52): the queue mutates job objects in
   *  place, so `onJobsChanged` compares against this map to detect
   *  transitions. */
  private jobStatusSeen: Map<string, SimJobStatus> = new Map();
  /** Wall-clock start (ms) per job (Task 52): recorded on the `running`
   *  transition; duration of a finished job = end − start. */
  private taskStartedAt: Map<string, number> = new Map();
  /** Duration in seconds of finished jobs (Task 52; `done` rows/bar). */
  private taskDurationSec: Map<string, number> = new Map();
  /** First `.tran` progress sample of the running job seen (Task 52):
   *  the bar switches to the determinate fill + percent text (Task 54:
   *  the former wall-clock timer and `t = …` text are gone — the
   *  ticking text „sprang"). */
  private taskProgressActive = false;
  /** Ratio (`time/tstop`) and percent text (`37 %`) of the running job
   *  (Task 54; percent text language-neutral, fixed-width slot). */
  private taskRatio: number | null = null;
  private taskPctText = '';
  /**
   * Job runner adapter (Task 52): one job = one `simulateOpProgress()`
   * run on the shared WASM worker; the JSON string is parsed here so the
   * queue stays free of WASM details.
   */
  private runJob: JobRunner = async (
    netlist: string,
    onProgress: (progress: SimProgress) => void,
  ): Promise<SimulationResult> => {
    const json = await simulateOpProgress(netlist, onProgress);
    return JSON.parse(json) as SimulationResult;
  };
  /** FIFO job queue (Task 52): serial, RAM only. `onChange` tracks the
   *  status transitions + syncs the task bar; `onJobProgress` forwards
   *  each sample to the running job's determinate bar (`t = …` text). */
  private jobQueue = new JobQueue(this.runJob, {
    onChange: (): void => {
      this.onJobsChanged();
    },
    onJobProgress: (jobId: string, progress: SimProgress): void => {
      this.onJobProgress(jobId, progress);
    },
  });
  /** `.canvas` wrapper: hidden while a result tab is active (the result
   *  panel takes its space; docs „Tab-Modell"). */
  private canvasEl: HTMLElement | null = null;
  /** Export window (Task 36, `data-export`), imperative via `open` (Task 43). */
  private exportEl: DialogEl | null = null;
  /** Category list of the export window (Task 36, `[data-export-list]`). */
  private exportListEl: HTMLElement | null = null;
  /** „Exportieren" (Task 36, `[data-export-run]`); `disabled` without a selection. */
  private exportRunBtnEl: ButtonRef | null = null;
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
      // Initial state (docs „Behavior of `<app-root>`"): library label resp.
      // „keine Symbol-Bibliothek" (empty DB is not an error state).
      this.setStatus(this.libraryTail() + this.resolutionTail());
      // Start experience (Task 25, docs „Start-Erlebnis (Task 25)"): splash
      // always at app start; setup wizard on top additionally when no
      // library has been imported. Task 54: the footer primary is
      // synced first — `showSplash` focuses it (or the „Später" link
      // when it is hidden).
      this.syncSplashOpen();
      this.showSplash();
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
    await this.refreshSchematic();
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
   * at step 3 ("Back" → step 2, "Later" ends the experience).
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
      this.syncSplashOpen();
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
        // + "Back"/"Later"; throbber inactive (result present),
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
   * Library label for the status line (docs „Behavior of `<app-root>`" + „UI"):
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
      await this.refreshSchematic();
      this.setError(null);
      this.setStatus(this.tr('libraryRemoved') + this.resolutionTail());
      this.updateSettingsStatus();
      this.syncLibraryExportButton();
      // Task 54: the splash footer primary follows the library state
      // (no auto-reopen of the splash).
      this.syncSplashOpen();
    } catch (err) {
      this.setError(typeof err === 'string' ? err : String(err));
    }
  }

  componentDidLoad(): void {
    const root = this.el.shadowRoot;
    if (root === null) return;
    this.statusEl = root.querySelector('.status');
    this.statusDataEl = root.querySelector('.status-data');
    this.statusSelEl = root.querySelector('.status-selection');
    this.errorEl = root.querySelector('.error-panel');
    // Start experience (Task 25): splash + setup wizard + no-file watermark.
    this.splashEl = root.querySelector('[data-splash]') as DialogEl | null;
    this.splashHeroEl = root.querySelector('.splash-hero');
    this.splashCtaEl = root.querySelector('[data-splash] .splash-primary') as ButtonRef | null;
    this.splashSkipEl = root.querySelector('[data-splash] .splash-skip');
    this.wizardEl = root.querySelector('[data-wizard]') as DialogEl | null;
    this.wizardStatusEl = root.querySelector('[data-wizard-status]');
    this.wizardErrorEl = root.querySelector('[data-wizard-error]');
    this.wizardFoot3El = root.querySelector('[data-wizard-foot3]');
    this.wizardFootOkEl = root.querySelector('[data-wizard-foot-ok]');
    this.wizardThrobberEl = root.querySelector('[data-wizard-throbber]');
    // Task 36: progress bar (step 3, directory import).
    this.wizardProgressEl = root.querySelector('[data-wizard-progress]');
    this.wizardProgressFillEl = root.querySelector('.wizard-progress-fill');
    this.wizardProgressTextEl = root.querySelector('.wizard-progress-text');
    this.wizardStartBtnEl = root.querySelector('[data-wizard-start]') as ButtonRef | null;
    this.wizardZipInputEl = root.querySelector('input[data-wizard-zip]') as HTMLInputElement | null;
    this.noFileEl = root.querySelector('.no-file');
    this.toolbarEl = root.querySelector('ws-toolbar') as ToolbarEl | null;
    this.settingsEl = root.querySelector('[data-settings]') as DialogEl | null;
    this.settingsStatusEl = root.querySelector('[data-settings-status]');
    this.languageSelectEl = root.querySelector(
      'select[data-language-select]'
    ) as HTMLSelectElement | null;
    this.infoEl = root.querySelector('[data-info]') as DialogEl | null;
    // Task 27: library window (imperative, like Settings).
    this.libraryEl = root.querySelector('[data-library]') as DialogEl | null;
    this.libraryStatusEl = root.querySelector('[data-library-status]');
    this.librarySearchEl = root.querySelector('[data-library-search]') as
      | HTMLInputElement
      | null;
    this.libraryListEl = root.querySelector('[data-library-list]');
    this.libraryPreviewEl = root.querySelector('svg[data-library-preview]');
    this.libraryExportBtnEl = root.querySelector('[data-library-export]') as
      | ButtonRef
      | null;
    // Task 52: tab bar + result panels + error dialog (all imperative).
    this.tabBarEl = root.querySelector('[data-tab-bar]') as TabBarEl | null;
    this.resultPanelsEl = root.querySelector('[data-result-panels]');
    // Task 54: completion toast (bottom-right, imperative `hidden`).
    this.toastEl = root.querySelector('[data-toast]');
    this.toastJobEl = root.querySelector('[data-toast-job]');
    this.simErrorEl = root.querySelector(
      '[data-sim-error-dialog]'
    ) as DialogEl | null;
    this.simErrorBodyEl = root.querySelector('[data-sim-error-body]');
    // Task 58: simulation command dialog (refs + wiring).
    this.simCmdEl = root.querySelector('[data-sim-cmd]') as DialogEl | null;
    this.simCmdTstopEl = root.querySelector(
      'input[data-simcmd-field="tstop"]'
    ) as HTMLInputElement | null;
    this.simCmdTstartEl = root.querySelector(
      'input[data-simcmd-field="tstart"]'
    ) as HTMLInputElement | null;
    this.simCmdTmaxEl = root.querySelector(
      'input[data-simcmd-field="tmaxstep"]'
    ) as HTMLInputElement | null;
    for (const opt of ['startup', 'steady', 'nodiscard', 'step', 'uic']) {
      this.simCmdOptEls[opt] = root.querySelector(
        `input[data-simcmd-opt="${opt}"]`
      ) as HTMLInputElement | null;
    }
    this.simCmdSteadyEl = this.simCmdOptEls['steady'] ?? null;
    this.simCmdNodiscardEl = this.simCmdOptEls['nodiscard'] ?? null;
    this.simCmdSyntaxEl = root.querySelector('[data-simcmd-syntax]');
    this.simCmdTextEl = root.querySelector(
      'input[data-simcmd-text]'
    ) as HTMLInputElement | null;
    this.simCmdErrorEl = root.querySelector('[data-simcmd-error]');
    this.simCmdOkEl = root.querySelector('[data-simcmd-ok]') as ButtonRef | null;
    this.canvasEl = root.querySelector('.canvas');
    this.syncTabBar();
    // Task 54: sync the panel container visibility once at startup (the
    // container hides while the main tab is active; `activateTab` alone
    // would leave it displayed until the first tab switch).
    this.syncResultPanels();
    // Task 52: task bar (docked in the status bar, left half — Task 53
    // follow-up; props set imperatively).
    this.taskbarEl = root.querySelector('ws-taskbar') as TaskbarEl | null;
    // Task 45: the drawing area — `<ws-canvas>` (ref callback also sets
    // it; the query is the fallback for tests that replace the host).
    this.wsCanvasEl = root.querySelector('ws-canvas') as CanvasEl | null;
    // Object selection (2026-12-13 user request): the canvas reports the
    // selection — the status-bar center span shows it.
    this.wsCanvasEl?.addEventListener('canvas-selection', this.onCanvasSelection);
    // Task 59: symbol drag commit — the canvas reports the moved symbol
    // indices + cumulative world delta; the AST is applied here.
    this.wsCanvasEl?.addEventListener('symbol-drag-end', this.onSymbolDragEnd);
    // Task 58: directive context menu — `edit-directive` (enriched with
    // the `directiveIndex` by `<ws-canvas>`) opens the simulation
    // command dialog for that TEXT.
    this.wsCanvasEl?.addEventListener('context-select', this.onCanvasContextSelect);
    // Task 36: export window (imperative, like Settings).
    this.exportEl = root.querySelector('[data-export]') as DialogEl | null;
    this.exportListEl = root.querySelector('[data-export-list]');
    this.exportRunBtnEl = root.querySelector('[data-export-run]') as
      | ButtonRef
      | null;
    this.syncSimMenu();
    // Task 31: apply the resolved language (select sync + dynamic texts).
    this.applyLanguage();
    void this.startLibrary();
  }

  /** Task 54: the toast auto-dismiss timer must not outlive the viewer. */
  componentWillUnmount(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.wsCanvasEl?.removeEventListener('canvas-selection', this.onCanvasSelection);
    this.wsCanvasEl?.removeEventListener('symbol-drag-end', this.onSymbolDragEnd);
    this.wsCanvasEl?.removeEventListener('context-select', this.onCanvasContextSelect);
  }

  private setStatus(text: string): void {
    // Task 53 follow-up: write into the `.status-data` span (right half),
    // NOT into `.status` (which would destroy the docked task bar); unhide
    // the whole status bar.
    if (this.statusDataEl !== null) this.statusDataEl.textContent = text;
    if (this.statusEl !== null) this.statusEl.hidden = false;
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
   * `canvas-selection` from `<ws-canvas>` (object selection, 2026-12-13
   * user request): store the labels and refresh the status-bar center
   * span (empty list = cleared).
   */
  private onCanvasSelection = (ev: Event): void => {
    const detail = (ev as CustomEvent<{ labels?: string[] }>).detail;
    this.selectionLabels = Array.isArray(detail?.labels) ? detail.labels : [];
    this.renderSelectionText();
  };

  /**
   * `symbol-drag-end` from `<ws-canvas>` (Task 59, docs „Symbol drag
   * (Task 59)"): apply the cumulative world delta to the AST —
   * `moveSymbolsWithWires` moves the listed symbols and their attached
   * wire ends — and re-render, so junctions, unconnected-pin markers
   * and the netlist generator see the new state.
   */
  private onSymbolDragEnd = (ev: Event): void => {
    if (this.ast === null) return;
    const detail = (
      ev as CustomEvent<{ indices?: number[]; dx?: number; dy?: number }>
    ).detail;
    if (!Array.isArray(detail?.indices)) return;
    const dx = typeof detail.dx === 'number' ? detail.dx : 0;
    const dy = typeof detail.dy === 'number' ? detail.dy : 0;
    if (dx === 0 && dy === 0) return;
    moveSymbolsWithWires(this.ast, this.symbols, detail.indices, dx, dy);
    void this.refreshSchematic();
  };

  /** Status-bar center span: one label → `selectionOne`, several →
   *  `selectionMany` (count), none → empty (2026-12-13 user request). */
  private renderSelectionText(): void {
    if (this.statusSelEl === null) return;
    const n = this.selectionLabels.length;
    if (n === 0) {
      this.statusSelEl.textContent = '';
    } else if (n === 1) {
      this.statusSelEl.textContent = this.fmt('selectionOne', {
        name: this.selectionLabels[0],
      });
    } else {
      this.statusSelEl.textContent = this.fmt('selectionMany', {
        count: String(n),
      });
    }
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
    this.renderSelectionText();
    this.updateSettingsStatus();
    this.renderLibraryStatus();
    this.renderLibraryList();
    this.renderWizard();
    // Task 52: tab labels (main tab = file name or `tabPlan`; result
    // tabs = `tabResult` with the job ordinal) — Task 56: the
    // `<ws-tab-bar>` props are re-synced (the component re-renders).
    this.syncTabBar();
    // Task 52: task bar rows + texts (status/duration/result labels) in
    // the new language.
    this.syncTaskbar();
    // Task 56: re-sync the resolved texts of the open result panels —
    // the panel content lives in the panel shadow (`data-i18n` does not
    // reach it); the panels apply the new texts to the built content
    // (no rebuild, the read-only views stay).
    for (const tab of this.resultTabs) {
      const panel = tab.panel as ResultPanelEl;
      panel.plotHint = this.tr('plotHint');
      panel.simOpPoint = this.tr('simOpPoint');
      panel.warningsTitle = this.tr('simWarnings');
      panel.contextItems = this.buildContextItems();
    }
    // Context menu (2026-12-13 user request): the canvas menu entries
    // are resolved texts — re-sync them like the result panels (the prop
    // is a plain data channel; the open menu is not affected).
    if (this.wsCanvasEl !== null) {
      this.wsCanvasEl.contextItems = this.buildContextItems();
    }
    // Task 43: dialog titles + ✕ labels (the dialog hosts carry no
    // `data-i18n` — that would destroy their slotted content).
    this.syncDialogTexts();
    // Task 44: menu labels (the toolbar has its own shadow root —
    // `data-i18n` does not reach it; rebuilding the `menus` prop
    // re-renders the toolbar, the open state survives).
    if (this.toolbarEl !== null) {
      this.toolbarEl.menus = this.buildMenus();
    }
    // Task 36: re-render the open export window (labels/counters) in the
    // new language — existing checkbox selection is preserved.
    if (this.exportEl !== null && this.exportEl.open) {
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

  /**
   * Task 43 (docs „Dialog component (Task 43)"): set the `title` /
   * `closeLabel` props of all dialog hosts imperatively (the viewer does
   * not re-render; the hosts carry no `data-i18n`). The splash has no
   * header (no title, no ✕).
   */
  private syncDialogTexts(): void {
    const titled: Array<[DialogEl | null, keyof Translations]> = [
      [this.wizardEl, 'wizardTitle'],
      [this.settingsEl, 'settingsTitle'],
      [this.libraryEl, 'libraryTitle'],
      [this.exportEl, 'exportTitle'],
      [this.simErrorEl, 'taskErrorTitle'],
      [this.simCmdEl, 'simCmdTitle'],
      [this.infoEl, 'infoTitle'],
    ];
    for (const [el, key] of titled) {
      if (el !== null) {
        el.dialogTitle = this.tr(key);
        el.closeLabel = this.tr('closeAria');
      }
    }
  }

  /**
   * Task 43: sync the `escapeClose` gate — exactly the **topmost** open
   * dialog of the Escape chain (Task 58: SimCmd → Fehler → Export →
   * Bibliothek → Settings → Info; the simulation dialog is gone) reports
   * a consumed Escape (`dialog-close`); the splash and the wizard never
   * participate. Called after every open/close of a chain dialog.
   * Task 44: additionally the `<ws-toolbar>` gate — while any chain
   * dialog is open the menus never react to the same Escape (docs
   * „Dialog component (Task 43)" → Escape chain).
   */
  private syncEscapeTargets(): void {
    const chain: DialogEl[] = [];
    for (const el of [
      this.simCmdEl,
      this.simErrorEl,
      this.exportEl,
      this.libraryEl,
      this.settingsEl,
      this.infoEl,
    ]) {
      if (el !== null) chain.push(el);
    }
    const topmost = chain.find((el) => el.open) ?? null;
    for (const el of chain) {
      el.escapeClose = el === topmost;
    }
    if (this.toolbarEl !== null) {
      this.toolbarEl.escapeClose = topmost === null;
    }
  }

  /* ------------------------------------------------------------------ *
   * Start experience: splash + setup wizard + no-file (Task 25)
   * ------------------------------------------------------------------ */

  /**
   * Footer primary „Schematic öffnen" (Task 54): visible only when a
   * library is loaded — with no library **neither** „Schematic öffnen"
   * **nor** a setup button appears (the wizard opens automatically
   * above the splash; reopening it is only possible via Settings →
   * „Verzeichnis…"). Replaces the former `syncSetupButton`.
   */
  private syncSplashOpen(): void {
    const btn = this.splashCtaEl;
    if (btn !== null) btn.hidden = this.libraryMeta === null;
  }

  /**
   * Show the splash (Task 25); A11y (docs „Start-Erlebnis (Task 25)"):
   * focus on the primary CTA — the „Später" link when the CTA is hidden
   * (no library, Task 54).
   */
  private showSplash(): void {
    if (this.splashEl !== null) {
      this.splashEl.open = true;
    }
    // While splash/wizard are visible the watermark stays away.
    this.showNoFile();
    const cta = this.splashCtaEl;
    if (cta !== null && !cta.hidden) {
      cta.focusButton?.();
      return;
    }
    this.splashSkipEl?.focus();
  }

  /** Hide the splash ("Later", file success, import success). */
  private hideSplash(): void {
    if (this.splashEl !== null) {
      this.splashEl.open = false;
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
    if (this.wizardEl !== null) this.wizardEl.open = true;
    this.renderWizard();
    this.focusWizardCta();
  }

  /**
   * Close the setup wizard and reset to step 1 (fresh start). Arrow
   * property so the `on-dialog-close` binding keeps `this` (like the
   * other dialog close handlers).
   */
  private closeWizard = (): void => {
    const overlay = this.wizardEl;
    if (overlay !== null) {
      overlay.open = false;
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
    // Red error line + footer ("Back"/"Later") **only** on error;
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
   * Task 26: step 3 has **two** CTAs ("Done"/"Later") — pick the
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
      stepEl.querySelectorAll<ButtonRef>('[data-wizard-cta]')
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
      cta.focusButton?.();
      return;
    }
  }

  /**
   * End the start experience (Task 25, "Later" or file success):
   * close splash + wizard; no-file watermark if no schematic is loaded
   * yet. Session-only — no IDB write.
   */
  private endStartExperience(): void {
    this.hideSplash();
    this.closeWizard();
    this.syncSplashOpen();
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
      (this.splashEl === null || !this.splashEl.open) &&
      (this.wizardEl === null || !this.wizardEl.open);
    el.hidden = !visible;
  }

  /** Hide the no-file watermark (schematic loaded / experience open). */
  private hideNoFile(): void {
    if (this.noFileEl !== null) this.noFileEl.hidden = true;
  }

  /**
   * "Open schematic" (splash footer right, Task 54): primary CTA; same
   * path as File→„Open…" (`onFileOpen`) — hidden `.asc` `<input>` +
   * `loadFile`.
   */
  private onSplashOpenSchematic = (): void => {
    this.onFileOpen();
  };

  /**
   * "Later" (splash footer + wizard, Task 25): end the start
   * experience — close splash + wizard; watermark when `ast === null`.
   * Session-only — no IDB write access: the next app start shows it
   * again. Task 36: if the wizard was opened from Settings → „Verzeichnis…"
   * (`wizardFromSettings`), "Later" closes **only the wizard** —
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

  /** "Back" (wizard): step 2 → 1; error step 3 → 2. */
  private onWizardBack = (): void => {
    this.wizardStep = this.wizardStep === 3 ? 2 : 1;
    this.wizardResult = null;
    this.renderWizard();
  };

  /**
   * "Choose directory…" (wizard step 2, only `canPickDirectory`):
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
   * "Choose zip file…" (wizard step 2): clicks the wizard's **own**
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
   * Menubar (Task 44: `<ws-toolbar>`) + Settings/Info windows (Task 22)
   * ------------------------------------------------------------------ */

  /**
   * Task 44 (docs „Toolbar component (Task 44)"): the menu model for
   * `<ws-toolbar>` — labels resolved via `tr()` (the component has no
   * i18n; on language change the viewer rebuilds this prop), actions as
   * string identifiers for the `menu-action` event. The Simulation entry
   * is `disabled` until a schematic is loaded (`syncSimMenu()` rebuilds
   * the prop after load).
   */
  private buildMenus(): ToolbarMenu[] {
    return [
      {
        name: 'file',
        label: this.tr('menuFile'),
        items: [
          { action: 'fileOpen', label: this.tr('menuOpen') },
          { action: 'fileOpenSymbol', label: this.tr('menuOpenSymbol') },
          { separator: true },
          { action: 'fileLibrary', label: this.tr('menuLibrary') },
          { action: 'fileSettings', label: this.tr('menuSettings') },
        ],
      },
      // Placeholder (Task 22, docs „Edit"): no entries yet.
      { name: 'edit', label: this.tr('menuEdit'), items: [] },
      {
        name: 'view',
        label: this.tr('menuView'),
        items: [
          { action: 'viewZoomIn', label: this.tr('menuZoomIn') },
          { action: 'viewZoomOut', label: this.tr('menuZoomOut') },
          { action: 'viewReset', label: this.tr('menuReset') },
          { action: 'viewFit', label: this.tr('menuFit') },
        ],
      },
      {
        name: 'simulate',
        label: this.tr('menuSimulation'),
        items: [
          {
            action: 'runAnalysis',
            label: this.tr('menuRunAnalysis'),
            disabled: this.ast === null,
          },
        ],
      },
      {
        name: 'help',
        label: this.tr('menuHelp'),
        items: [{ action: 'helpInfo', label: this.tr('menuInfo') }],
      },
    ];
  }

  /**
   * Task 44: `menu-action` from `<ws-toolbar>` — the known action runs
   * 1:1 (the handler logic stays here; the toolbar closes the menu
   * itself before the dispatch).
   */
  private onMenuAction = (ev: Event): void => {
    const detail = (ev as CustomEvent).detail as { action?: string } | undefined;
    switch (detail?.action) {
      case 'fileOpen':
        this.onFileOpen();
        break;
      case 'fileOpenSymbol':
        this.onFileOpenSymbol();
        break;
      case 'fileLibrary':
        this.onFileLibrary();
        break;
      case 'fileSettings':
        this.onFileSettings();
        break;
      case 'viewZoomIn':
        this.onViewZoomIn();
        break;
      case 'viewZoomOut':
        this.onViewZoomOut();
        break;
      case 'viewReset':
        this.onViewReset();
        break;
      case 'viewFit':
        this.onViewFit();
        break;
      case 'runAnalysis':
        void this.onRunAnalysis();
        break;
      case 'helpInfo':
        this.onHelpInfo();
        break;
      default:
        break;
    }
  };

  /** „Open…" (File menu): hidden `.asc` `<input>` (existing `onFileChange` path). */
  private onFileOpen = (): void => {
    if (this.ascInputEl !== null) this.ascInputEl.click();
  }

  /** „Open Symbol…" (File menu): hidden `.asy` `<input>` (existing `loadAsyFile` path). */
  private onFileOpenSymbol = (): void => {
    if (this.asyInputEl !== null) this.asyInputEl.click();
  }

  /** „Settings…" (File menu): open the Settings window. */
  private onFileSettings = (): void => {
    this.openSettings();
  }

  /** „Bibliothek…" (File menu, Task 27): open the library window. */
  private onFileLibrary = (): void => {
    void this.openLibrary();
  }

  /** „Hinein zoomen" (View menu): the canvas zooms around its center
   *  (Task 45: the viewport lives in `<ws-canvas>`; the `@Method()` body
   *  runs synchronously — `void` only marks the unawaited Promise). */
  private onViewZoomIn = (): void => {
    if (this.wsCanvasEl !== null) void this.wsCanvasEl.zoomIn();
  }

  /** „Heraus zoomen" (View menu, replaces the old zoom button `−`). */
  private onViewZoomOut = (): void => {
    if (this.wsCanvasEl !== null) void this.wsCanvasEl.zoomOut();
  }

  /** „1:1" (View menu). */
  private onViewReset = (): void => {
    if (this.wsCanvasEl !== null) void this.wsCanvasEl.resetView();
  }

  /** „An Fenster anpassen" (View menu, replaces the old zoom button `Fit`). */
  private onViewFit = (): void => {
    if (this.wsCanvasEl !== null) void this.wsCanvasEl.fitView();
  }

  /** „Info" (Help menu): small window with project info. */
  private onHelpInfo = (): void => {
    this.openInfo();
  }

  /* ------------------------------------------------------------------ *
   * Simulation jobs (Task 52): FIFO queue over the shared WASM worker,
   * read-only result tabs (docs „Asynchrone Simulations-Aufträge (Task 52)")
   * ------------------------------------------------------------------ */

  /**
   * Menu entry enabled exactly when a schematic is loaded (Task 33;
   * Task 44: the `disabled` flag lives in the `menus` prop — rebuilding
   * it re-renders the toolbar; imperative, the viewer itself does not
   * re-render, docs „Menüleiste").
   */
  private syncSimMenu(): void {
    if (this.toolbarEl !== null) {
      this.toolbarEl.menus = this.buildMenus();
    }
  }

  /**
   * „Analyse starten" (simulation menu; Task 52): submits a job to the
   * FIFO queue — block-symbol extraction → netlist generator →
   * `jobQueue.submit(netlist, snapshot)`; the run executes on the shared
   * WASM worker, the UI never blocks (docs „Asynchrone
   * Simulations-Aufträge (Task 52)"). Generator errors (`extractBlock-
   * Subckts`/`generateNetlist`) open the error dialog with the
   * multi-error list and create **no job**; run errors arrive via the
   * queue (`error` status) and open the error dialog with the fail-fast
   * `simulation: …` string. Submit happens only from the active editable
   * tab — a result tab submits nothing.
   */
  private onRunAnalysis = async (): Promise<void> => {
    const ast = this.ast;
    if (ast === null) return;
    // Submit only from the active editable tab (Task 52, docs „Tab-
    // Modell"): result tabs are read-only views.
    if (this.activeTab !== 'main') return;
    // Models from the library (IDB `models` store) → inline expansion of
    // `.include`/`.inc`/`.lib` directives (docs „Simulation (Task 33)"
    // → „Datei-Einbindung"); keys are already lowercased basenames.
    const models = new Map(this.libraryModels.map((m) => [m.name, m.raw]));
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
        this.showGeneratorErrors(extracted.errors);
        return;
      }
      const gen = generateNetlist(ast, this.symbols, extracted.models);
      if (gen.ok === false) {
        this.showGeneratorErrors(gen.errors);
        return;
      }
      // Snapshot: deep copy of the AST at job time (read-only, decoupled
      // from the live drawing; docs „Job object").
      const snapshot: Schematic = JSON.parse(JSON.stringify(ast));
      this.jobQueue.submit(gen.netlist, snapshot);
    } catch (err) {
      // Error contract (docs „WASM / Web-Export" → „Fehler-Vertrag"):
      // fail-fast `simulation: …` display strings — one error block in
      // the error dialog.
      this.showRunError(typeof err === 'string' ? err : String(err));
    }
  };

  /**
   * Job queue state changed (Task 52): tracks the status transitions per
   * job (the queue mutates job objects in place, so the last seen status
   * per job decides, not the array identity) — the wall-clock start on
   * `running`, the duration on `done` — and syncs the task bar. Jobs
   * open their result tab / the error dialog **only** via their result
   * button (`onTaskbarAction`); a generator error still opens the error
   * dialog directly (no job is created for it).
   */
  private onJobsChanged = (): void => {
    for (const job of this.jobQueue.jobs) {
      const seen = this.jobStatusSeen.get(job.id);
      if (seen === job.status) continue;
      this.jobStatusSeen.set(job.id, job.status);
      if (job.status === 'running') {
        // Duration reference: the wall clock starts when the run starts
        // (not at submit); the `done` transition reads the same map —
        // no ticking timer text anymore (Task 54).
        this.taskStartedAt.set(job.id, Date.now());
        this.taskProgressActive = false;
        this.taskRatio = null;
        this.taskPctText = '';
      } else if (job.status === 'done') {
        const start = this.taskStartedAt.get(job.id) ?? job.createdAt;
        this.taskDurationSec.set(job.id, (Date.now() - start) / 1000);
        // Completion toast (Task 54): bottom-right notification with a
        // jump-to-result button (docs „Completion toast").
        this.showCompletionToast(job);
      }
    }
    this.syncTaskbar();
  };

  /**
   * Progress sample of the running job (Task 52; Task 54: no timer
   * text): the first sample switches the bar to the determinate fill
   * (`time/tstop`) + the small percent text; a new `running`
   * transition resets both.
   */
  private onJobProgress = (jobId: string, progress: SimProgress): void => {
    // Only the running job reports progress (serial queue).
    const job = this.jobQueue.jobs.find((candidate) => candidate.id === jobId);
    if (job === undefined || job.status !== 'running') return;
    this.taskProgressActive = true;
    this.taskRatio = progress.tstop > 0 ? progress.time / progress.tstop : null;
    // Percent text (Task 54): `<round(ratio·100)> %` — language-neutral
    // (fixed-width CSS slot, no i18n key).
    this.taskPctText =
      this.taskRatio !== null ? `${Math.round(this.taskRatio * 100)} %` : '';
    this.syncTaskbar();
  };

  /**
   * Rebuilds the task bar state (Task 52, docs „Task bar"): the rows
   * (newest first, texts resolved for the current language) + the bar
   * texts (status + duration slot + progress mode + percent text —
   * Task 54: no timer text while running). Called on every job change,
   * progress sample and language change (no @State — the viewer does
   * not re-render).
   */
  private syncTaskbar(): void {
    const el = this.taskbarEl;
    if (el === null) return;
    const jobs = this.jobQueue.jobs;
    if (jobs.length === 0) {
      el.jobs = [];
      el.activeText = '';
      el.timerText = '';
      el.progress = undefined;
      el.pctText = '';
      return;
    }
    const rows: TaskbarJob[] = jobs
      .slice()
      .reverse()
      .map((job) => ({
        id: job.id,
        // n = job ordinal (the `n` of `job-<n>`; docs „Task bar").
        label: this.fmt('taskJob', { n: job.id.slice('job-'.length) }),
        // Analyzed directive (Task 54): first analysis line of the job's
        // netlist (e. g. `.tran 0 10m` / `.op`).
        analysisText: firstAnalysisLine(job.netlist) ?? '',
        statusText: this.taskStatusText(job.status),
        // Duration on `done` rows only — errors show only the status
        // „Fehler" (docs „Task bar").
        durationText:
          job.status === 'done'
            ? this.fmt('taskDuration', {
                time: `${this.formatSimSeconds(this.taskDurationSec.get(job.id) ?? 0)} s`,
              })
            : undefined,
        hasResult: job.status === 'done' || job.status === 'error',
      }));
    el.jobs = rows;
    // Bar: the active (running) job, else the last finished one.
    const running = jobs.find((job) => job.status === 'running');
    const barJob = running ?? jobs[jobs.length - 1];
    el.activeText = this.taskStatusText(barJob.status);
    if (barJob.status === 'running') {
      // Task 54: no timer text while running — just the bar (+ the
      // percent text once the first `.tran` sample arrived).
      el.timerText = '';
      el.progress = this.taskProgressActive ? this.taskRatio : null;
      el.pctText = this.taskProgressActive ? this.taskPctText : '';
    } else {
      el.timerText =
        barJob.status === 'done'
          ? this.fmt('taskDuration', {
              time: `${this.formatSimSeconds(this.taskDurationSec.get(barJob.id) ?? 0)} s`,
            })
          : '';
      el.progress = undefined;
      el.pctText = '';
    }
    el.listAria = this.tr('taskListAria');
    el.resultText = this.tr('taskResult');
  }

  /** Status text of a job (Task 52; i18n `taskQueued`/`taskBusy`/
   *  `taskDone`/`taskError`). */
  private taskStatusText(status: SimJobStatus): string {
    switch (status) {
      case 'queued':
        return this.tr('taskQueued');
      case 'running':
        return this.tr('taskBusy');
      case 'done':
        return this.tr('taskDone');
      case 'error':
        return this.tr('taskError');
    }
  }

  /**
   * `taskbar-action` (Task 52): the result button of a job — a done job
   * opens (or focuses) its result tab, a failed job opens the error
   * dialog with its fail-fast message.
   */
  private onTaskbarAction = (
    ev: CustomEvent<{ jobId: string; action: 'result' }>
  ): void => {
    const job = this.jobQueue.jobs.find(
      (candidate) => candidate.id === ev.detail.jobId
    );
    if (job === undefined) return;
    if (job.status === 'done') {
      this.openResultTab(job);
    } else if (job.status === 'error') {
      this.showRunError(job.error ?? '');
    }
  };

  /**
   * Completion toast (Task 54, docs „Completion toast"): bottom-right
   * notification when a job transitions to `done` — heading + job line
   * (`Auftrag {n} · <directive>`), „Zeigen" opens (or focuses) that
   * job's result tab, ✕ dismisses it. Auto-dismiss after ~8 s; a new
   * completion replaces the toast (only one at a time). **No toast for
   * `error`** (errors stay reachable via the row result button).
   */
  private showCompletionToast(job: SimJob): void {
    this.hideToast();
    const el = this.toastEl;
    if (el === null) return;
    this.toastJobId = job.id;
    // Job line: label + analyzed directive (e. g. „Auftrag 2 · .tran 0 10m").
    const n = job.id.slice('job-'.length);
    const label = this.fmt('taskJob', { n });
    const analysis = firstAnalysisLine(job.netlist);
    if (this.toastJobEl !== null) {
      this.toastJobEl.textContent =
        analysis !== null ? `${label} · ${analysis}` : label;
    }
    el.hidden = false;
    // Auto-dismiss; replaced when the next job finishes.
    this.toastTimer = window.setTimeout(() => this.hideToast(), TOAST_DISMISS_MS);
  }

  /** Hide the completion toast (✕, jump, auto-dismiss). */
  private hideToast(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toastJobId = null;
    if (this.toastEl !== null) this.toastEl.hidden = true;
  }

  /** „Zeigen" (toast, Task 54): open/focus the finished job's result tab. */
  private onToastShow = (): void => {
    const job = this.jobQueue.jobs.find(
      (candidate) => candidate.id === this.toastJobId
    );
    this.hideToast();
    if (job !== undefined && job.status === 'done') {
      this.openResultTab(job);
    }
  };

  /** ✕ (toast, Task 54): dismiss without jumping. */
  private onToastClose = (): void => {
    this.hideToast();
  };

  /**
   * Error dialog with a run error (Task 52, docs „Error dialog"): the
   * single fail-fast `simulation: …` string, verbatim, in one error
   * block. Topmost window of the Escape chain.
   */
  private showRunError(message: string): void {
    const body = this.simErrorBodyEl;
    const overlay = this.simErrorEl;
    if (body === null || overlay === null) return;
    body.innerHTML = '';
    const error = document.createElement('div');
    error.classList.add('sim-error');
    error.setAttribute('data-sim-error', '');
    error.textContent = message;
    body.append(error);
    overlay.open = true;
    this.syncEscapeTargets();
  }

  /**
   * Error dialog with generator errors (Task 52): all collected errors
   * under the `simNetlistErrors` heading — one `li[data-sim-error-line]`
   * per error, in order (reused from the old simulation dialog; no job
   * is created for generator errors).
   */
  private showGeneratorErrors(errors: string[]): void {
    const body = this.simErrorBodyEl;
    const overlay = this.simErrorEl;
    if (body === null || overlay === null) return;
    body.innerHTML = '';
    const error = document.createElement('div');
    error.classList.add('sim-error');
    error.setAttribute('data-sim-error', '');
    const heading = document.createElement('h3');
    heading.setAttribute('data-i18n', 'simNetlistErrors');
    heading.textContent = this.fmt('simNetlistErrors', {
      count: String(errors.length),
    });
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
    overlay.open = true;
    this.syncEscapeTargets();
  }

  /** "Close" (error dialog ✕ / Escape). */
  private onSimErrorClose = (): void => {
    if (this.simErrorEl === null) return;
    this.simErrorEl.open = false;
    this.syncEscapeTargets();
  };

  /**
   * Syncs the tab bar props (Task 52, docs „Tab-Modell"; Task 56: the
   * bar is the `<ws-tab-bar>` component): the editable main tab label
   * (file name, fallback `tabPlan`) + one tab per open result tab
   * (`tabResult`, n = job ordinal) + the active tab + the ✕ label.
   * Called on every tab change and on language change (the viewer does
   * not re-render — the component re-renders from its props).
   */
  private syncTabBar(): void {
    const bar = this.tabBarEl;
    if (bar === null) return;
    bar.mainLabel = this.lastFile?.name ?? this.tr('tabPlan');
    bar.tabs = this.resultTabs.map((tab) => {
      const job = this.jobQueue.jobs.find(
        (candidate) => candidate.id === tab.jobId
      );
      // n = job ordinal (the `n` of `job-<n>`; docs „Tab-Modell").
      const ordinal =
        job !== undefined ? job.id.slice('job-'.length) : tab.jobId;
      return { id: tab.jobId, label: this.fmt('tabResult', { n: ordinal }) };
    });
    bar.activeTab = this.activeTab;
    bar.closeLabel = this.tr('closeAria');
  }

  /**
   * Activates a tab (Task 52): main tab → the canvas; result tab → its
   * panel (the canvas hides while a result tab is active). Syncs the
   * tab bar + panel visibility.
   */
  private activateTab(id: string): void {
    this.activeTab = id;
    this.syncTabBar();
    this.syncResultPanels();
  }

  /** `<ws-tab-bar>` `tab-activate`: switch to the clicked tab. */
  private onTabActivate = (ev: CustomEvent<{ id: string }>): void => {
    this.activateTab(ev.detail.id);
  };

  /** `<ws-tab-bar>` `tab-close`: close a result tab via its ✕. */
  private onTabClose = (ev: CustomEvent<{ id: string }>): void => {
    this.closeResultTab(ev.detail.id);
  };

  /**
   * Panel visibility (Task 52): only the active result tab shows; the
   * canvas shows for the main tab only (docs „Tab-Modell").
   */
  private syncResultPanels(): void {
    for (const tab of this.resultTabs) {
      tab.panel.hidden = tab.jobId !== this.activeTab;
    }
    if (this.canvasEl !== null) {
      this.canvasEl.hidden = this.activeTab !== 'main';
    }
    // Task 54: hide the container while the main tab is active — with
    // `flex: 1` it occupied the top half of the viewer even when empty
    // (only the inner panel got `hidden`), so the editable tab only
    // worked in its bottom half.
    if (this.resultPanelsEl !== null) {
      this.resultPanelsEl.hidden = this.activeTab === 'main';
    }
  }

  /**
   * Opens the result tab of a finished job (Task 52) — or focuses the
   * already open one (no duplicate; docs „Tab-Modell"). The panel is
   * built imperatively from the job snapshot + result (read-only).
   */
  private openResultTab(job: SimJob): void {
    const existing = this.resultTabs.find((tab) => tab.jobId === job.id);
    if (existing !== undefined) {
      this.activateTab(existing.jobId);
      return;
    }
    const panel = this.buildResultPanel(job);
    if (this.resultPanelsEl !== null) this.resultPanelsEl.append(panel);
    this.resultTabs.push({ jobId: job.id, panel });
    this.activateTab(job.id);
  }

  /**
   * Closes a result tab via its ✕ (Task 52): the panel is removed, the
   * job stays in the task list (list = source, tab = view). Closing the
   * active tab switches back to the main tab.
   */
  private closeResultTab(jobId: string): void {
    const index = this.resultTabs.findIndex((tab) => tab.jobId === jobId);
    if (index < 0) return;
    this.resultTabs[index].panel.remove();
    this.resultTabs.splice(index, 1);
    if (this.activeTab === jobId) {
      this.activateTab('main');
    } else {
      this.syncTabBar();
    }
  }

  /**
   * Builds the read-only panel of a finished job (Task 52, docs „Read-
   * only result viewer"; Task 56: the panel content lives in the
   * `<ws-result-panel>` component — the app root only sets the host
   * attributes + props and keeps the `[hidden]` toggling). `.op` →
   * snapshot schematic with DATAFLAG labels + hover hints +
   * operating-point report + warnings; `.tran` → plot section
   * (filtered by the net clicks) + snapshot schematic with hit layer.
   * The snapshot renders with the **current** symbol map
   * (library/session overrides apply) and is **pan/zoomable** (Task 53
   * follow-up).
   */
  private buildResultPanel(job: SimJob): HTMLElement {
    const panel = document.createElement('ws-result-panel') as ResultPanelEl;
    panel.classList.add('result-panel');
    panel.setAttribute('data-result-panel', job.id);
    panel.job = job;
    panel.symbols = this.symbols;
    panel.renderConfig = defaultConfig;
    // Resolved texts (the component has no i18n — same contract as
    // `<ws-taskbar>`).
    panel.plotHint = this.tr('plotHint');
    panel.simOpPoint = this.tr('simOpPoint');
    panel.warningsTitle = this.tr('simWarnings');
    panel.contextItems = this.buildContextItems();
    return panel;
  }

  /**
   * Context menu entries (Task 56): the right-click menu of the plot,
   * the result schematic and the main plan (2026-12-13 user request)
   * — the first (and currently only) entry is „Zoom to fit view"
   * (i18n `ctxZoomFit`, de/en identical; the label is resolved here —
   * the components have no i18n). The action lives with the components
   * (`zoom-fit`: plot/schematic → reset view; main plan → `fitView()`,
   * the content fit).
   */
  private buildContextItems(): ContextMenuItem[] {
    return [{ id: 'zoom-fit', label: this.tr('ctxZoomFit') }];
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

  /** Open the Settings window; update the „Bibliothek" status line first. */
  private openSettings(): void {
    this.updateSettingsStatus();
    if (this.settingsEl !== null) this.settingsEl.open = true;
    this.syncEscapeTargets();
  }

  /** Close the Settings window (button, ✕ or Escape — backdrop click does not close). */
  private closeSettings(): void {
    const overlay = this.settingsEl;
    if (overlay === null) return;
    overlay.open = false;
    this.syncEscapeTargets();
  }

  /** "Close" (Settings window). */
  private onSettingsClose = (): void => {
    this.closeSettings();
  }

  /** Open the Info window (Help → „Info"). */
  private openInfo(): void {
    if (this.infoEl !== null) this.infoEl.open = true;
    this.syncEscapeTargets();
  }

  /** Close the Info window. */
  private closeInfo(): void {
    const overlay = this.infoEl;
    if (overlay === null) return;
    overlay.open = false;
    this.syncEscapeTargets();
  }

  /** "Close" (Info window). */
  private onInfoClose = (): void => {
    this.closeInfo();
  }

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
    if (this.libraryEl !== null) this.libraryEl.open = true;
    this.syncEscapeTargets();
  }

  /** Close the library window (button, ✕ or Escape — backdrop click does not close). */
  private closeLibrary(): void {
    const overlay = this.libraryEl;
    if (overlay === null) return;
    overlay.open = false;
    this.syncEscapeTargets();
  }

  /** "Close" (library window). */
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
    if (this.exportEl !== null) this.exportEl.open = true;
    this.syncEscapeTargets();
  }

  /** Close the export window (button, ✕ or Escape — backdrop click does not close). */
  private closeExport(): void {
    const overlay = this.exportEl;
    if (overlay === null) return;
    overlay.open = false;
    this.syncEscapeTargets();
  }

  /** "Close" (export window). */
  private onExportClose = (): void => {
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
      if (this.wsCanvasEl === null) return;
      this.ast = ast;
      // Task 45: the drawing area lives in `<ws-canvas>` — symbol map +
      // AST via properties (the `ast` assignment triggers the render),
      // then 1:1 centered.
      this.wsCanvasEl.symbols = this.symbols;
      this.wsCanvasEl.ast = ast;
      await this.wsCanvasEl.resetView();
      this.lastFile = { name: file.name, bytes: bytes.byteLength, ms };
      // 2026-12-13 bugfix: sync the tab bar so the main-tab label
      // shows the file name immediately (it otherwise kept the
      // `tabPlan` fallback until the next tab/language event).
      this.syncTabBar();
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
      await this.refreshSchematic();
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
   * resolution (library + session override). The canvas re-applies the
   * current pan/zoom state on the fresh viewport `<g>` (`requestRender`).
   * `async`: the canvas methods are `@Method()` host proxies (Task 45) —
   * their bodies run synchronously, the Promise only wraps the proxy hop.
   */
  private async refreshSchematic(): Promise<void> {
    const ast = this.ast;
    if (ast === null || this.wsCanvasEl === null) return;
    // Task 45: symbol map first, then the explicit re-render (no `ast`
    // change — the transform is preserved by the canvas).
    this.wsCanvasEl.symbols = this.symbols;
    await this.wsCanvasEl.requestRender();
  }

  /** Resolution in the last schematic: `<resolved>/<total>` (docs status line). */
  private resolution(): { resolved: number; total: number } {
    const ast = this.ast;
    if (ast === null) return { resolved: 0, total: 0 };
    let resolved = 0;
    for (const s of ast.symbols) {
      // Basename-Lookup (Bugfix 2026-12-04): Pfad-qualifizierte Namen
      // (`Misc\\triode`) count against the library basename.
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

  /* ------------------------------------------------------------------ *
   * Simulation command dialog (Task 58, docs „Simulation Command Dialog
   * (Task 58)"): context menu „Edit" on `.tran`/`.op` directives →
   * dialog with the Transient/`DC op pnt` tabs. No `@State` — the
   * wiring is imperative like the rest of the viewer.
   * ------------------------------------------------------------------ */

  /**
   * Directive context entries (Task 58): the `directiveContextItems`
   * callback of `<ws-canvas>` — only `.tran`/`.op` directives get the
   * „Edit" entry (first token via `parseSimCommand`; everything else —
   * `.lib`, `.param`, … — gets an empty list = the plain menu).
   */
  private buildDirectiveContextItems = (
    directiveIndex: number
  ): ContextMenuItem[] => {
    const t = this.ast?.texts[directiveIndex];
    if (t === undefined || parseSimCommand(t.text) === null) return [];
    return [{ id: 'edit-directive', label: this.tr('ctxEditDirective') }];
  };

  /**
   * `context-select` from `<ws-canvas>` (Task 58): the enriched
   * `edit-directive` entry (re-fired with the `directiveIndex`) opens
   * the dialog for that TEXT.
   */
  private onCanvasContextSelect = (ev: Event): void => {
    const detail = (ev as CustomEvent<{ id: string; directiveIndex?: number }>)
      .detail;
    if (detail.id !== 'edit-directive') return;
    const index = detail.directiveIndex;
    if (typeof index !== 'number') return;
    this.openSimCmdDialog(index);
  };

  /**
   * Opens the dialog for `texts[index]`: the directive text is parsed
   * (`.tran`/`.op` are guaranteed by the menu entry — lenient parsing,
   * unknown/empty values stay empty), the fields of the recognized tab
   * are filled and the text field regenerated from them (LTspice
   * convention: `Tprint = 0`).
   */
  private openSimCmdDialog(index: number): void {
    const t = this.ast?.texts[index];
    if (t === undefined || this.simCmdEl === null) return;
    const parsed = parseSimCommand(t.text);
    if (parsed === null) return; // defensive — the entry only exists for these
    this.simCmdTextIndex = index;
    this.simCmdKind = parsed.kind;
    this.simCmdTextDirty = false;
    this.writeSimCmdFields(parsed);
    this.syncSimCmdTabs();
    this.syncSimCmdText(); // regenerate the text + validity
    this.simCmdEl.open = true;
    this.syncEscapeTargets();
  }

  /** Writes a parsed directive into the dialog fields (unknown/empty
   *  values → empty field; `.op` has no fields — spec 2.6). */
  private writeSimCmdFields(parsed: ParsedSimCommand): void {
    if (parsed.kind === 'op') return;
    if (this.simCmdTstopEl !== null) this.simCmdTstopEl.value = parsed.tstop ?? '';
    if (this.simCmdTstartEl !== null) this.simCmdTstartEl.value = parsed.tstart ?? '';
    if (this.simCmdTmaxEl !== null) this.simCmdTmaxEl.value = parsed.tmaxstep ?? '';
    for (const opt of ['startup', 'steady', 'nodiscard', 'step', 'uic']) {
      const el = this.simCmdOptEls[opt];
      if (el !== null) el.checked = parsed.options?.includes(opt) ?? false;
    }
    // `nodiscard` only with `steady` (the format drops it without).
    if (
      this.simCmdSteadyEl !== null &&
      this.simCmdNodiscardEl !== null &&
      !this.simCmdSteadyEl.checked
    ) {
      this.simCmdNodiscardEl.checked = false;
    }
  }

  /** The Transient state from the current fields/checkboxes. */
  private readSimCmdFields(): SimTranState {
    const checked = (name: string): boolean =>
      this.simCmdOptEls[name]?.checked ?? false;
    return {
      kind: 'tran',
      tstop: this.simCmdTstopEl?.value ?? '',
      tstart: this.simCmdTstartEl?.value ?? '',
      tmaxstep: this.simCmdTmaxEl?.value ?? '',
      startup: checked('startup'),
      steady: checked('steady'),
      nodiscard: checked('nodiscard'),
      step: checked('step'),
      uic: checked('uic'),
    };
  }

  /** Tab bar + pages of the dialog (Task 58). */
  private syncSimCmdTabs(): void {
    const root = this.el.shadowRoot;
    if (root === null) return;
    for (const tab of Array.from(
      root.querySelectorAll<HTMLElement>('[data-simcmd-tab]')
    )) {
      const active = tab.getAttribute('data-simcmd-tab') === this.simCmdKind;
      tab.classList.toggle('simcmd-tab--active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    for (const page of Array.from(
      root.querySelectorAll<HTMLElement>('[data-simcmd-page]')
    )) {
      page.hidden = page.getAttribute('data-simcmd-page') !== this.simCmdKind;
    }
  }

  /**
   * Regenerates the text field from the fields (a field change wins —
   * this also heals an invalid manual text state) + syncs the syntax
   * line and the validity.
   */
  private syncSimCmdText(): void {
    if (this.simCmdTextEl !== null) {
      const text =
        this.simCmdKind === 'op'
          ? formatSimCommand({ kind: 'op' })
          : formatSimCommand(this.readSimCmdFields());
      this.simCmdTextEl.value = text;
    }
    if (this.simCmdSyntaxEl !== null) {
      this.simCmdSyntaxEl.textContent = SIM_COMMAND_SYNTAX[this.simCmdKind];
    }
    this.simCmdTextDirty = false;
    this.syncSimCmdValidity();
  }

  /**
   * Validity + invalid state (Task 58, user decision 2026-12-13):
   * - the text field is red (`.sim-cmd-invalid`) only while the manual
   *   content is no valid command (parse fails / `Tstop` invalid) —
   *   healing is two-track: correct the text, or change a control above
   *   (regeneration clears the state);
   * - `OK` stays disabled while the state is invalid — the red text or
   *   a missing/invalid `Tstop` (inline error); `.op` is always valid.
   */
  private syncSimCmdValidity(): void {
    const text = this.simCmdTextEl?.value ?? '';
    const parsed = this.simCmdTextDirty ? parseSimCommand(text) : null;
    const textInvalid =
      this.simCmdTextDirty &&
      (parsed === null ||
        (parsed.kind === 'tran' && !isValidTstop(parsed.tstop ?? '')));
    if (this.simCmdTextEl !== null) {
      this.simCmdTextEl.classList.toggle('sim-cmd-invalid', textInvalid);
    }
    // Effective kind/Tstop: the manual text while dirty, else the fields.
    const kind = parsed?.kind ?? this.simCmdKind;
    const tstop =
      kind === 'op'
        ? 'op'
        : parsed !== null
          ? (parsed.tstop ?? '')
          : (this.simCmdTstopEl?.value ?? '');
    const ok = kind === 'op' || isValidTstop(tstop);
    if (this.simCmdErrorEl !== null) this.simCmdErrorEl.hidden = ok;
    if (this.simCmdOkEl !== null) this.simCmdOkEl.disabled = !ok || textInvalid;
  }

  /**
   * Leaving the text field (blur/tab switch, Task 58): a **valid**
   * manual text fills the fields (parsed kind ≠ current tab → tab
   * switch); a parse error keeps the fields untouched and the text red
   * (no silent reset).
   */
  private commitSimCmdText(): void {
    if (!this.simCmdTextDirty) return;
    const parsed = parseSimCommand(this.simCmdTextEl?.value ?? '');
    if (
      parsed === null ||
      (parsed.kind === 'tran' && !isValidTstop(parsed.tstop ?? ''))
    ) {
      this.syncSimCmdValidity(); // stays red, fields untouched
      return;
    }
    this.simCmdKind = parsed.kind;
    this.writeSimCmdFields(parsed);
    this.simCmdTextDirty = false;
    this.syncSimCmdTabs();
    if (this.simCmdSyntaxEl !== null) {
      this.simCmdSyntaxEl.textContent = SIM_COMMAND_SYNTAX[parsed.kind];
    }
    this.syncSimCmdValidity();
  }

  /** Tab click (Task 58): commit a valid manual text first (an invalid
   *  one stays — red, fields untouched), then show the new tab; without
   *  a manual text the field regenerates for the new tab. */
  private onSimCmdTab = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    const kind = target
      ?.closest('[data-simcmd-tab]')
      ?.getAttribute('data-simcmd-tab');
    if (kind !== 'tran' && kind !== 'op') return;
    this.commitSimCmdText();
    this.simCmdKind = kind;
    this.syncSimCmdTabs();
    if (!this.simCmdTextDirty) this.syncSimCmdText();
    else this.syncSimCmdValidity();
  };

  /** A control above changed (Task 58): `nodiscard` only selectable
   *  with `steady`; the text field regenerates from the fields (heals
   *  an invalid manual state). */
  private onSimCmdFieldInput = (): void => {
    if (
      this.simCmdSteadyEl !== null &&
      this.simCmdNodiscardEl !== null
    ) {
      this.simCmdNodiscardEl.disabled = !this.simCmdSteadyEl.checked;
      if (!this.simCmdSteadyEl.checked) this.simCmdNodiscardEl.checked = false;
    }
    this.syncSimCmdText();
  };

  /** Manual text field change (Task 58): live validation (red state +
   *  `OK` gate); the fields fill on leaving (blur/tab switch). */
  private onSimCmdTextInput = (): void => {
    this.simCmdTextDirty = true;
    this.syncSimCmdValidity();
  };

  private onSimCmdTextBlur = (): void => {
    this.commitSimCmdText();
  };

  /**
   * `OK` (Task 58): writes the current text field content **in place**
   * into the AST — the `!` prefix is re-added, position/`align`/`size`
   * stay — and re-renders the plan; the netlist generator runs over
   * the updated AST at the next simulation run.
   */
  private onSimCmdOk = (): void => {
    const index = this.simCmdTextIndex;
    const ast = this.ast;
    if (index === null || ast === null) {
      this.closeSimCmdDialog();
      return;
    }
    // Defensive gate: never write an invalid state (the button is
    // disabled, the guard keeps the contract).
    const parsed = parseSimCommand(this.simCmdTextEl?.value ?? '');
    if (
      parsed === null ||
      (parsed.kind === 'tran' && !isValidTstop(parsed.tstop ?? ''))
    ) {
      this.syncSimCmdValidity();
      return;
    }
    const t = ast.texts[index];
    if (t !== undefined && t.is_command) {
      t.text = `!${(this.simCmdTextEl?.value ?? '').trim()}`;
    }
    this.closeSimCmdDialog();
    void this.refreshSchematic();
  };

  /** Cancel/✕/Escape (Task 58): close without changes. */
  private onSimCmdClose = (): void => {
    this.closeSimCmdDialog();
  };

  private closeSimCmdDialog(): void {
    if (this.simCmdEl === null) return;
    this.simCmdEl.open = false;
    this.simCmdTextIndex = null;
    this.simCmdTextDirty = false;
    this.syncEscapeTargets();
  }

  render() {
    return (
      <div class="viewer">
        {/* Menubar (Task 44, docs „Toolbar component (Task 44)"): the menus
            live in `<ws-toolbar>` — open/close (toggle, outside click,
            Escape) is internal to the component; the viewer receives
            `menu-action` and runs the known handlers 1:1. */}
        <ws-toolbar
          menus={this.buildMenus()}
          on-menu-action={this.onMenuAction}
        />
        {/* Tab bar (Task 52, docs „Asynchrone Simulations-Aufträge (Task 52)"
            → „Tab-Modell"; Task 56: `<ws-tab-bar>` — declarative, props
            synced via `syncTabBar`, the viewer does not re-render). */}
        <ws-tab-bar
          data-tab-bar
          on-tab-activate={this.onTabActivate}
          on-tab-close={this.onTabClose}
        ></ws-tab-bar>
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
        {/* Result panels (Task 52, docs „Asynchrone Simulations-Aufträge
            (Task 52)" → „Read-only result viewer"): one panel per open
            result tab, built imperatively (`buildResultPanel`); the
            active panel shows while the canvas hides (the container
            collapses while empty). */}
        <div class="result-panels" data-result-panels></div>
        {/* Drawing area (Task 45, docs „Canvas component (Task 45)"):
            the SVG host + pan/zoom viewport + plan grid live in
            `<ws-canvas>`; the viewer passes the AST via the `ast` prop
            (load/refresh) and delegates the View-menu actions. */}
        <div class="canvas" onDragOver={this.onDragOver} onDrop={this.onDrop}>
          <ws-canvas
            ref={(c) => {
              this.wsCanvasEl = c as CanvasEl | null;
            }}
            contextItems={this.buildContextItems()}
            directiveContextItems={this.buildDirectiveContextItems}
          ></ws-canvas>
          {/* No-file watermark (Task 25): centered over the canvas,
              `pointer-events:none`, toggled imperatively via `hidden` (no @State). */}
          <div class="no-file" hidden data-i18n="noFile">
            {this.tr('noFile')}
          </div>
        </div>
        {/* Status bar at the very bottom (Task-22 follow-up, user request
            2026-11-28): as in desktop applications — in the shadow DOM
            **after** the canvas; `.canvas` fills as `flex:1` the space
            between menubar and status bar. Task 53 follow-up (user
            request 2026-12-12): flex row — the task bar docks on the
            LEFT (`.status` > `<ws-taskbar>`), the parse data on the
            RIGHT (`.status-data`, `margin-left: auto`). */}
        <div class="status" hidden>
          <ws-taskbar
            ref={(el) => {
              this.taskbarEl = el as TaskbarEl | null;
            }}
            on-taskbar-action={this.onTaskbarAction}
          ></ws-taskbar>
          {/* Selection display (object selection, 2026-12-13 user
              request): center span fed by the `canvas-selection` event
              of `<ws-canvas>` (imperative text, no @State). */}
          <span class="status-selection" data-selection></span>
          <span class="status-data" data-i18n="statusReady">
            {this.tr('statusReady')}
          </span>
        </div>
        {/* Completion toast (Task 54, docs „Completion toast"): bottom
            right above the status bar, one at a time, auto-dismiss
            ~8 s; „Zeigen" jumps to the result tab. Toggled
            imperatively via `hidden` (no @State). */}
        <div class="toast" data-toast hidden>
          <div class="toast-body">
            <p class="toast-heading" data-i18n="toastResultDone">
              {this.tr('toastResultDone')}
            </p>
            <p class="toast-job" data-toast-job></p>
          </div>
          <button
            type="button"
            class="toast-show"
            data-i18n="toastShow"
            onClick={this.onToastShow}
          >
            {this.tr('toastShow')}
          </button>
          <button
            type="button"
            class="toast-close"
            data-i18n-aria="closeAria"
            aria-label={this.tr('closeAria')}
            onClick={this.onToastClose}
          >
            ✕
          </button>
        </div>
        {/* Start experience (Task 25): splash card with hero strip — always
            at app start, toggled imperatively via the `data-splash` ref
            (no @State); the setup wizard lies above it; docs
            „Start-Erlebnis (Task 25)". Task 43: `<ws-dialog>` (no header,
            no ✕, no drag — fixed centered); the card is labelled by the
            internal hero heading (`labelledby`). */}
        <ws-dialog
          class="splash-overlay"
          data-splash
          data-variant="splash"
          labelledby="splash-title"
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
              {/* Version + build line (Task 54): language-neutral, from
                  `web/src/build-info.ts` (generated at build time). */}
              <p class="splash-version">
                {`v${BUILD_VERSION} · Build ${BUILD_TIME}`}
              </p>
              {/* Footer line (Task 54): „Später" left, „Schematic
                  öffnen" right — the primary is hidden while no library
                  is loaded (`syncSplashOpen`); the former `.splash-actions`
                  block (with „Bibliothek einrichten") is gone. */}
              <div class="splash-footer">
                <button
                  type="button"
                  class="splash-skip"
                  data-i18n="splashSkip"
                  onClick={this.onSplashSkip}
                >
                  {this.tr('splashSkip')}
                </button>
                <ws-button
                  variant="primary"
                  class="splash-primary"
                  data-i18n="splashOpen"
                  onClick={this.onSplashOpenSchematic}
                >
                  {this.tr('splashOpen')}
                </ws-button>
              </div>
            </div>
        </ws-dialog>
        {/* Setup wizard (Task 25): 3 steps above the splash (`z-index:40`,
            Task 36), toggled imperatively via `open` + `renderWizard()`
            (no @State); no Escape-/backdrop close. Step-2 source:
            directory (only `canPickDirectory`) or zip (own input).
            Task 43: `<ws-dialog>` — the header (✕ closes like
            „Später"/„Fertig") lives in the component. */}
        <ws-dialog
          class="wizard-overlay"
          data-wizard
          data-variant="wizard"
          dialogTitle={this.tr('wizardTitle')}
          closable
          on-dialog-close={this.closeWizard}
        >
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
                <ws-button
                  variant="primary"
                  class="wizard-primary"
                  data-wizard-cta
                  data-i18n="wizardNext"
                  onClick={this.onWizardNext}
                >
                  {this.tr('wizardNext')}
                </ws-button>
              </div>
            </div>
            <div class="wizard-step" data-wizard-step="2" hidden>
              <p class="wizard-text" data-i18n="wizardStep2Text">
                {this.tr('wizardStep2Text')}
              </p>
              <div class="wizard-actions">
                {this.canPickDirectory ? (
                  <ws-button
                    data-i18n="wizardPickDir"
                    onClick={this.onWizardPickDir}
                  >
                    {this.tr('wizardPickDir')}
                  </ws-button>
                ) : null}
                <ws-button
                  data-i18n="wizardPickZip"
                  onClick={this.openWizardZipPicker}
                >
                  {this.tr('wizardPickZip')}
                </ws-button>
              </div>
              {/* Task 26: source display (below the selection buttons):
                  „Quelle: <name>" or placeholder — `renderWizard()`. */}
              <p class="wizard-source" data-wizard-source data-i18n="wizardSourceNone">
                {this.tr('wizardSourceNone')}
              </p>
              <div class="wizard-footer">
                <ws-button
                  class="wizard-quiet"
                  data-i18n="wizardBack"
                  onClick={this.onWizardBack}
                >
                  {this.tr('wizardBack')}
                </ws-button>
                <ws-button
                  variant="primary"
                  class="wizard-primary"
                  data-wizard-cta
                  data-wizard-start
                  disabled
                  data-i18n="wizardStart"
                  onClick={this.onWizardStartImport}
                >
                  {this.tr('wizardStart')}
                </ws-button>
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
                <ws-button
                  variant="primary"
                  class="wizard-primary"
                  data-wizard-cta
                  data-i18n="wizardDone"
                  onClick={this.onWizardDone}
                >
                  {this.tr('wizardDone')}
                </ws-button>
              </div>
              <div class="wizard-footer" data-wizard-foot3 hidden>
                <ws-button
                  class="wizard-quiet"
                  data-i18n="wizardBack"
                  onClick={this.onWizardBack}
                >
                  {this.tr('wizardBack')}
                </ws-button>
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
        </ws-dialog>
        {/* Settings window (Task 22, docs „Settings-Fenster (Task 22)"):
            modal, toggled imperatively via `open` (no @State);
            "Close" button + Escape close, backdrop click
            does **not** close (Task-20 decision). Task 43: `<ws-dialog>`
            — header (✕) + footer slot live in the component. */}
        <ws-dialog
          class="settings-overlay"
          data-settings
          data-variant="settings"
          dialogTitle={this.tr('settingsTitle')}
          closable
          footer
          on-dialog-close={this.onSettingsClose}
        >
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
                <ws-button
                  data-i18n="settingsImportFile"
                  onClick={() => this.openImportFilePicker()}
                >
                  {this.tr('settingsImportFile')}
                </ws-button>
                {this.canPickDirectory ? (
                  <ws-button
                    data-i18n="settingsDir"
                    onClick={() => {
                      void this.chooseDirectory();
                    }}
                  >
                    {this.tr('settingsDir')}
                  </ws-button>
                ) : null}
                <ws-button
                  data-library-export
                  data-i18n="settingsExport"
                  ref={(el) => {
                    // `title` is optional on the generated element type but
                    // required on `HTMLElement`; the viewer never reads it.
                    this.libraryExportBtnEl = el as ButtonRef;
                  }}
                  onClick={this.onLibraryExport}
                >
                  {this.tr('settingsExport')}
                </ws-button>
              </div>
              <div class="settings-actions-remove">
                <ws-button
                  data-i18n="settingsRemove"
                  onClick={() => {
                    void this.removeLibrary();
                  }}
                >
                  {this.tr('settingsRemove')}
                </ws-button>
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
            <div class="settings-footer" slot="footer">
              <ws-button
                class="settings-close"
                data-i18n="settingsClose"
                onClick={this.onSettingsClose}
              >
                {this.tr('settingsClose')}
              </ws-button>
            </div>
        </ws-dialog>
        {/* Library window (Task 27, File → „Bibliothek…"):
            title + status line, search field, list
            (rows `[data-library-row]`) and preview SVG; toggled imperatively
            via `open` (no @State). Close via Escape + "Close";
            backdrop click does not close (Task-20 decision). Task 43:
            `<ws-dialog>` — header (✕) lives in the component; the footer
            stays in the default slot (grid item of the library card). */}
        <ws-dialog
          class="library-overlay"
          data-library
          data-variant="library"
          dialogTitle={this.tr('libraryTitle')}
          closable
          on-dialog-close={this.onLibraryClose}
        >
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
              <ws-button
                class="library-close"
                data-i18n="libraryClose"
                onClick={this.onLibraryClose}
              >
                {this.tr('libraryClose')}
              </ws-button>
            </div>
        </ws-dialog>
        {/* Export window (Task 36, Settings „Export…"): category
            rows (checkbox checked by default + label + counter) are
            built imperatively into `[data-export-list]`; Task-28
            conventions (header + drag + ✕, footer, Escape;
            backdrop click does not close); lies above Settings (`z-40`).
            Task 43: `<ws-dialog>` — header (✕) + footer slot. */}
        <ws-dialog
          class="export-overlay"
          data-export
          data-variant="export"
          dialogTitle={this.tr('exportTitle')}
          closable
          footer
          on-dialog-close={this.onExportClose}
        >
            <ul class="export-list" data-export-list></ul>
            <div class="export-footer" slot="footer">
              <ws-button
                class="export-close"
                data-i18n="exportClose"
                onClick={this.onExportClose}
              >
                {this.tr('exportClose')}
              </ws-button>
              <ws-button
                variant="primary"
                class="export-primary"
                data-export-run
                disabled
                data-i18n="exportButton"
                onClick={this.onExportRun}
              >
                {this.tr('exportButton')}
              </ws-button>
            </div>
        </ws-dialog>
        {/* Error dialog (Task 52, docs „Asynchrone Simulations-Aufträge
            (Task 52)" → „Error dialog"): run errors (verbatim fail-fast
            `simulation: …` string) and generator errors (multi-error
            list under the `simNetlistErrors` heading), built
            imperatively into `[data-sim-error-body]`. Topmost window of
            the Escape chain; backdrop click does not close. */}
        <ws-dialog
          class="sim-overlay"
          data-sim-error-dialog
          data-variant="error"
          dialogTitle={this.tr('taskErrorTitle')}
          closable
          on-dialog-close={this.onSimErrorClose}
        >
            <div class="sim-body" data-sim-error-body></div>
        </ws-dialog>
        {/* Simulation command dialog (Task 58, docs „Simulation Command
            Dialog (Task 58)"): opened from the canvas context menu on a
            `.tran`/`.op` directive — tabs Transient/`DC op pnt`, fields +
            options, syntax line, editable text field, OK/Cancel.
            Topmost of the Escape chain; backdrop click does not close. */}
        <ws-dialog
          class="simcmd-overlay"
          data-sim-cmd
          data-variant="simcmd"
          dialogTitle={this.tr('simCmdTitle')}
          closable
          footer
          on-dialog-close={this.onSimCmdClose}
        >
            <div class="simcmd-tabs" role="tablist">
              <button
                class="simcmd-tab simcmd-tab--active"
                data-simcmd-tab="tran"
                role="tab"
                aria-selected="true"
                data-i18n="simCmdTabTran"
                onClick={this.onSimCmdTab}
              >
                {this.tr('simCmdTabTran')}
              </button>
              <button
                class="simcmd-tab"
                data-simcmd-tab="op"
                role="tab"
                aria-selected="false"
                data-i18n="simCmdTabOp"
                onClick={this.onSimCmdTab}
              >
                {this.tr('simCmdTabOp')}
              </button>
            </div>
            {/* Both pages share ONE grid cell (`.simcmd-pages`): the page
                area always keeps the height of the tallest page (the
                Transient page), so the card never resizes on tab switch;
                the inactive page is hidden with `visibility: hidden`
                (stays in the layout — see `app-root.css`). */}
            <div class="simcmd-pages">
              <div class="simcmd-page" data-simcmd-page="tran">
                <p class="simcmd-desc" data-i18n="simCmdTranDesc">
                  {this.tr('simCmdTranDesc')}
                </p>
                <label class="simcmd-field">
                  <span data-i18n="simCmdFieldTstop">{this.tr('simCmdFieldTstop')}</span>
                  <input
                    type="text"
                    data-simcmd-field="tstop"
                    onInput={this.onSimCmdFieldInput}
                  />
                </label>
                <label class="simcmd-field">
                  <span data-i18n="simCmdFieldTstart">
                    {this.tr('simCmdFieldTstart')}
                  </span>
                  <input
                    type="text"
                    data-simcmd-field="tstart"
                    onInput={this.onSimCmdFieldInput}
                  />
                </label>
                <label class="simcmd-field">
                  <span data-i18n="simCmdFieldTmax">{this.tr('simCmdFieldTmax')}</span>
                  <input
                    type="text"
                    data-simcmd-field="tmaxstep"
                    onInput={this.onSimCmdFieldInput}
                  />
                </label>
                <label class="simcmd-check">
                  <input
                    type="checkbox"
                    data-simcmd-opt="startup"
                    onInput={this.onSimCmdFieldInput}
                  />
                  <span data-i18n="simCmdOptStartup">{this.tr('simCmdOptStartup')}</span>
                </label>
                <label class="simcmd-check">
                  <input
                    type="checkbox"
                    data-simcmd-opt="steady"
                    onInput={this.onSimCmdFieldInput}
                  />
                  <span data-i18n="simCmdOptSteady">{this.tr('simCmdOptSteady')}</span>
                </label>
                <label class="simcmd-check">
                  <input
                    type="checkbox"
                    data-simcmd-opt="nodiscard"
                    disabled
                    onInput={this.onSimCmdFieldInput}
                  />
                  <span data-i18n="simCmdOptNodiscard">
                    {this.tr('simCmdOptNodiscard')}
                  </span>
                </label>
                <label class="simcmd-check">
                  <input type="checkbox" data-simcmd-opt="step" onInput={this.onSimCmdFieldInput} />
                  <span data-i18n="simCmdOptStep">{this.tr('simCmdOptStep')}</span>
                </label>
                <label class="simcmd-check">
                  <input type="checkbox" data-simcmd-opt="uic" onInput={this.onSimCmdFieldInput} />
                  <span data-i18n="simCmdOptUic">{this.tr('simCmdOptUic')}</span>
                </label>
              </div>
              <div class="simcmd-page" data-simcmd-page="op" hidden>
                <p class="simcmd-desc" data-i18n="simCmdOpDesc">{this.tr('simCmdOpDesc')}</p>
              </div>
            </div>
            <p class="simcmd-syntax">
              <span class="simcmd-syntax-label" data-i18n="simCmdSyntaxLabel">
                {this.tr('simCmdSyntaxLabel')}
              </span>{' '}
              <code data-simcmd-syntax>.tran &lt;Tprint&gt; &lt;Tstop&gt;
                [&lt;Tstart&gt; [&lt;Tmaxstep&gt;]] [&lt;option&gt;
                [&lt;option&gt;] ...]</code>
            </p>
            <input
              type="text"
              class="simcmd-text"
              data-simcmd-text
              onInput={this.onSimCmdTextInput}
              onBlur={this.onSimCmdTextBlur}
            />
            <p class="simcmd-error" data-simcmd-error hidden data-i18n="simCmdErrTstop">
              {this.tr('simCmdErrTstop')}
            </p>
            <div class="simcmd-footer" slot="footer">
              <ws-button
                class="simcmd-cancel"
                data-simcmd-cancel
                data-i18n="simCmdCancel"
                onClick={this.onSimCmdClose}
              >
                {this.tr('simCmdCancel')}
              </ws-button>
              <ws-button
                variant="primary"
                class="simcmd-ok"
                data-simcmd-ok
                data-i18n="simCmdOk"
                ref={(el) => {
                  this.simCmdOkEl = el as ButtonRef | null;
                }}
                onClick={this.onSimCmdOk}
              >
                {this.tr('simCmdOk')}
              </ws-button>
            </div>
        </ws-dialog>
        {/* Info window (Task 22, Help → „Info"): small window with
            project info; "Close" button + Escape close. Task 43:
            `<ws-dialog>` — header (✕) + footer slot. */}
        <ws-dialog
          class="info-overlay"
          data-info
          data-variant="info"
          dialogTitle={this.tr('infoTitle')}
          closable
          footer
          on-dialog-close={this.onInfoClose}
        >
            <p class="info-text" data-i18n="infoText">
              {this.tr('infoText')}
            </p>
            <div class="info-footer" slot="footer">
              <ws-button
                class="info-close"
                data-i18n="infoClose"
                onClick={this.onInfoClose}
              >
                {this.tr('infoClose')}
              </ws-button>
            </div>
        </ws-dialog>
      </div>
    );
  }
}
