/**
 * i18n (Task 31): German + English for the entire UI of
 * `<app-root>`. Flat translation table per language; the
 * component (see `app-root.tsx`) is fully imperative — the
 * language is a field initializer and switching goes through
 * `applyLanguage()`, no `@State`.
 */

export type Language = 'de' | 'en';

/** localStorage key of the persisted language value. */
export const LANGUAGE_STORAGE_KEY = 'webspice.language';

export interface Translations {
  // Menu bar
  menuFile: string;
  menuEdit: string;
  menuView: string;
  menuHelp: string;
  menuOpen: string;
  menuOpenSymbol: string;
  menuLibrary: string;
  menuSettings: string;
  menuZoomIn: string;
  menuZoomOut: string;
  menuReset: string;
  menuFit: string;
  menuInfo: string;
  // Splash
  splashTitle: string;
  splashClaim: string;
  splashOpen: string;
  splashSkip: string;
  // Setup-Wizard
  wizardTitle: string;
  wizardStep1Text: string;
  wizardStep2Text: string;
  wizardNext: string;
  wizardBack: string;
  wizardStart: string;
  wizardDone: string;
  wizardSkip: string;
  wizardPickDir: string;
  wizardPickZip: string;
  wizardSourceNone: string;
  wizardSource: string;
  wizardImporting: string;
  wizardSuccess: string;
  wizardProgress: string;
  // Status bar
  statusReady: string;
  parseStatus: string;
  resolutionTail: string;
  schematicReRendered: string;
  noSchematicLoaded: string;
  loadedAsSymbol: string;
  libraryNone: string;
  library: string;
  libraryRemoved: string;
  libraryExported: string;
  archiveSuccess: string;
  // Settings
  settingsTitle: string;
  settingsSection: string;
  settingsStatus: string;
  settingsNone: string;
  settingsNote: string;
  settingsImportFile: string;
  settingsDir: string;
  settingsExport: string;
  settingsRemove: string;
  settingsClose: string;
  settingsLanguage: string;
  languageDe: string;
  languageEn: string;
  // Library window
  libraryTitle: string;
  librarySearchPlaceholder: string;
  libraryEmpty: string;
  libraryClose: string;
  // Info window
  infoTitle: string;
  infoText: string;
  infoClose: string;
  // No-File / A11y
  noFile: string;
  closeAria: string;
  // Simulation (Task 33; Task 47: run-analysis naming + plot;
  // Task 48: plot pane — `plotHint` replaces `plotEmpty`/`plotClose`)
  menuSimulation: string;
  menuRunAnalysis: string;
  // Tabs (Task 52): editable main plan tab + read-only result tabs
  tabPlan: string;
  tabResult: string;
  // Task bar (Task 52): status texts of the bar + job list, duration of
  // finished jobs, „Auftrag {n}" label, result button, list label
  taskQueued: string;
  taskBusy: string;
  taskDone: string;
  taskError: string;
  taskDuration: string;
  taskJob: string;
  taskResult: string;
  taskListAria: string;
  // Completion toast (Task 54): bottom-right notification when a job
  // finishes; „Zeigen" jumps to the result tab
  toastResultDone: string;
  toastShow: string;
  simWarnings: string;
  simOpPoint: string;
  // Error dialog of a failed simulation run (Task 52): the fail-fast
  // `simulation: …` message is shown verbatim below this heading
  taskErrorTitle: string;
  simNetlistErrors: string;
  plotTitle: string;
  plotHint: string;
  // Context menu (Task 56): first entry of the plot/schematic context
  // menu — de/en identical „Zoom to fit view" (user wording, like
  // `tabPlan`); the label is resolved by the consumer.
  ctxZoomFit: string;
  // Object selection (2026-12-13 user request): status-bar center text —
  // one selected element (`{name}`) vs. several (`{count}` items)
  selectionOne: string;
  selectionMany: string;
  // Simulation command dialog (Task 58): context-menu entry + the
  // „Edit Simulation Command" dialog (tabs/fields/options/description/
  // validation; de/en — the LTspice field names stay English, like the
  // original dialog).
  ctxEditDirective: string;
  simCmdTitle: string;
  simCmdTabTran: string;
  simCmdTabOp: string;
  simCmdTranDesc: string;
  simCmdOpDesc: string;
  simCmdFieldTstop: string;
  simCmdFieldTstart: string;
  simCmdFieldTmax: string;
  simCmdOptStartup: string;
  simCmdOptSteady: string;
  simCmdOptNodiscard: string;
  simCmdOptStep: string;
  simCmdOptUic: string;
  simCmdSyntaxLabel: string;
  simCmdErrTstop: string;
  simCmdOk: string;
  simCmdCancel: string;
  // Export window (Task 36)
  exportTitle: string;
  exportCount: string;
  exportModels: string;
  exportOther: string;
  exportButton: string;
  exportClose: string;
}

export const translations: Record<Language, Translations> = {
  de: {
    menuFile: 'Datei',
    menuEdit: 'Bearbeiten',
    menuView: 'Anzeige',
    menuHelp: 'Hilfe',
    menuOpen: 'Öffnen…',
    menuOpenSymbol: 'Symbol öffnen…',
    menuLibrary: 'Bibliothek…',
    menuSettings: 'Einstellungen…',
    menuZoomIn: 'Hinein zoomen',
    menuZoomOut: 'Heraus zoomen',
    menuReset: '1:1',
    menuFit: 'An Fenster anpassen',
    menuInfo: 'Info',
    splashTitle: 'webspice',
    splashClaim:
      'LTspice-Schematics im Browser — .asc öffnen, .asy-Symbole importieren.',
    splashOpen: 'Schematic öffnen',
    splashSkip: 'Später',
    wizardTitle: 'Bibliothek einrichten',
    wizardStep1Text:
      'Lege deine LTspice-Symbol-Bibliothek an: ein Verzeichnis oder ein ' +
      'Zip-Archiv mit `.asy`-Dateien. Der Import ergänzt die Bibliothek; ' +
      'Symbole und Modelle mit gleichem Namen werden überschrieben.',
    wizardStep2Text: 'Quelle für den Symbol-Import wählen:',
    wizardNext: 'Weiter',
    wizardBack: 'Zurück',
    wizardStart: 'Import starten',
    wizardDone: 'Fertig',
    wizardSkip: 'Später',
    wizardPickDir: 'Verzeichnis wählen…',
    wizardPickZip: 'Zip-Datei wählen…',
    wizardSourceNone: 'Noch keine Quelle gewählt',
    wizardSource: 'Quelle: {name}',
    wizardImporting: 'Import läuft…',
    wizardSuccess: 'Erfolgreich: {symbol}{model} aus {source}',
    wizardProgress: '{done}/{total} ({percent} %)',
    statusReady:
      'Bereit — .asc-Schematic oder .asy-Symbol per File-Menü laden.',
    parseStatus:
      '{name} · {bytes} bytes · Parse: {ms} ms · wires: {wires}, ' +
      'flags: {flags}, bustaps: {bustaps}, symbols: {symbols}, texts: {texts}, ' +
      'graphics: {graphics} · Symbole: {resolved}/{total} · {library}',
    resolutionTail: ' · Symbole: {resolved}/{total}',
    schematicReRendered: 'Schematic re-rendered · Symbole: {resolved}/{total}',
    noSchematicLoaded: 'noch kein Schematic geladen',
    loadedAsSymbol: '{name} als Symbol geladen · {tail}',
    libraryNone: 'keine Symbol-Bibliothek',
    library: 'Bibliothek: {source} · {symbol}{model}',
    libraryRemoved: 'Bibliothek entfernt',
    libraryExported: 'Bibliothek exportiert ({symbol}{model})',
    archiveSuccess:
      'Erfolgreich: {symbol}{model} aus {source} · Bibliothek: {source} · {library}',
    settingsTitle: 'Einstellungen',
    settingsSection: 'Bibliothek',
    settingsStatus: 'Bibliothek: {source} · {symbol}{model} · importiert: {date}',
    settingsNone: 'keine Symbol-Bibliothek',
    settingsNote:
      'Der Import ergänzt die Bibliothek; Symbole und Modelle mit ' +
      'gleichem Namen werden überschrieben.',
    settingsImportFile: 'Datei importieren…',
    settingsDir: 'Verzeichnis…',
    settingsExport: 'Export…',
    settingsRemove: 'Bibliothek entfernen',
    settingsClose: 'Schließen',
    settingsLanguage: 'Sprache',
    languageDe: 'Deutsch',
    languageEn: 'English',
    libraryTitle: 'Bibliothek',
    librarySearchPlaceholder: 'Suchen…',
    libraryEmpty: 'keine Symbole',
    libraryClose: 'Schließen',
    infoTitle: 'Info',
    infoText:
      'webspice — LTspice-Schematics (.asc) und Symbole (.asy) im Browser: ' +
      'Rust-Parser als WASM, reiner SVG-Renderer, Nutzer-Symbolbibliothek ' +
      '(IndexedDB).',
    infoClose: 'Schließen',
    noFile: 'keine Datei geladen',
    closeAria: 'Schließen',
    menuSimulation: 'Simulation',
    menuRunAnalysis: 'Analyse starten',
    tabPlan: 'Plan',
    tabResult: 'Ergebnis {n}',
    taskQueued: 'Wartend',
    taskBusy: 'Rechnet …',
    taskDone: 'Fertig',
    taskError: 'Fehler',
    taskDuration: 'Dauer: {time}',
    taskJob: 'Auftrag {n}',
    taskResult: 'Ergebnis',
    taskListAria: 'Auftragsliste',
    toastResultDone: 'Ergebnis fertig',
    toastShow: 'Zeigen',
    simWarnings: 'Warnungen',
    simOpPoint: 'Operating Point',
    taskErrorTitle: 'Simulations-Fehler',
    simNetlistErrors: 'Netlist-Fehler ({count})',
    plotTitle: 'Transientanalyse',
    plotHint: 'Netz in der Skematik anklicken',
    ctxZoomFit: 'Zoom to fit view',
    selectionOne: 'Ausgewählt: {name}',
    selectionMany: 'Ausgewählt: {count} Objekte',
    // Simulation command dialog (Task 58) — de
    ctxEditDirective: 'Bearbeiten…',
    simCmdTitle: 'Edit Simulation Command',
    simCmdTabTran: 'Transient',
    simCmdTabOp: 'DC op pnt',
    simCmdTranDesc: 'Nonlineare Zeitbereichssimulation durchführen.',
    simCmdOpDesc:
      'Den DC-Arbeitspunkt der Schaltung berechnen — Kondensatoren als Leerlauf, Induktivitäten als Kurzschluss behandeln.',
    simCmdFieldTstop: 'Stop time',
    simCmdFieldTstart: 'Time to start saving data',
    simCmdFieldTmax: 'Maximum Timestep',
    simCmdOptStartup: 'Start external DC supply voltages at 0V',
    simCmdOptSteady: 'Stop simulating if steady state is detected',
    simCmdOptNodiscard: "Don't reset T=0 when steady state is detected",
    simCmdOptStep: 'Step the load current source',
    simCmdOptUic: 'Skip initial operating point solution',
    simCmdSyntaxLabel: 'Syntax:',
    simCmdErrTstop: 'Stoppzeit fehlt oder ist ungültig.',
    simCmdOk: 'OK',
    simCmdCancel: 'Cancel',
    exportTitle: 'Bibliothek exportieren',
    exportCount: '{symbol}{model}',
    exportModels: 'Modelle',
    exportOther: 'Sonstige',
    exportButton: 'Exportieren',
    exportClose: 'Schließen',
  },
  en: {
    menuFile: 'File',
    menuEdit: 'Edit',
    menuView: 'View',
    menuHelp: 'Help',
    menuOpen: 'Open…',
    menuOpenSymbol: 'Open Symbol…',
    menuLibrary: 'Library…',
    menuSettings: 'Settings…',
    menuZoomIn: 'Zoom in',
    menuZoomOut: 'Zoom out',
    menuReset: '1:1',
    menuFit: 'Fit to window',
    menuInfo: 'Info',
    splashTitle: 'webspice',
    splashClaim:
      'LTspice schematics in the browser — open .asc, import .asy symbols.',
    splashOpen: 'Open schematic',
    splashSkip: 'Later',
    wizardTitle: 'Set up library',
    wizardStep1Text:
      'Create your LTspice symbol library: a directory or a zip archive ' +
      'with `.asy` files. Import adds to the library; symbols and models ' +
      'with the same name are overwritten.',
    wizardStep2Text: 'Choose the symbol import source:',
    wizardNext: 'Next',
    wizardBack: 'Back',
    wizardStart: 'Start import',
    wizardDone: 'Done',
    wizardSkip: 'Later',
    wizardPickDir: 'Choose directory…',
    wizardPickZip: 'Choose zip file…',
    wizardSourceNone: 'No source selected yet',
    wizardSource: 'Source: {name}',
    wizardImporting: 'Import in progress…',
    wizardSuccess: 'Success: {symbol}{model} from {source}',
    wizardProgress: '{done}/{total} ({percent}%)',
    statusReady:
      'Ready — load an .asc schematic or .asy symbol via the File menu.',
    parseStatus:
      '{name} · {bytes} bytes · Parse: {ms} ms · wires: {wires}, ' +
      'flags: {flags}, bustaps: {bustaps}, symbols: {symbols}, texts: {texts}, ' +
      'graphics: {graphics} · symbols: {resolved}/{total} · {library}',
    resolutionTail: ' · symbols: {resolved}/{total}',
    schematicReRendered:
      'Schematic re-rendered · symbols: {resolved}/{total}',
    noSchematicLoaded: 'no schematic loaded yet',
    loadedAsSymbol: '{name} loaded as symbol · {tail}',
    libraryNone: 'no symbol library',
    library: 'Library: {source} · {symbol}{model}',
    libraryRemoved: 'Library removed',
    libraryExported: 'Library exported ({symbol}{model})',
    archiveSuccess:
      'Success: {symbol}{model} from {source} · Library: {source} · {library}',
    settingsTitle: 'Settings',
    settingsSection: 'Library',
    settingsStatus: 'Library: {source} · {symbol}{model} · imported: {date}',
    settingsNone: 'no symbol library',
    settingsNote:
      'Import adds to the library; symbols and models with the same ' +
      'name are overwritten.',
    settingsImportFile: 'Import file…',
    settingsDir: 'Directory…',
    settingsExport: 'Export…',
    settingsRemove: 'Remove library',
    settingsClose: 'Close',
    settingsLanguage: 'Language',
    languageDe: 'Deutsch',
    languageEn: 'English',
    libraryTitle: 'Library',
    librarySearchPlaceholder: 'Search…',
    libraryEmpty: 'no symbols',
    libraryClose: 'Close',
    infoTitle: 'Info',
    infoText:
      'webspice — LTspice schematics (.asc) and symbols (.asy) in the ' +
      'browser: Rust parser as WASM, pure SVG renderer, user symbol library ' +
      '(IndexedDB).',
    infoClose: 'Close',
    noFile: 'no file loaded',
    closeAria: 'Close',
    menuSimulation: 'Simulate',
    menuRunAnalysis: 'Run analysis',
    tabPlan: 'Plan',
    tabResult: 'Result {n}',
    taskQueued: 'Queued',
    taskBusy: 'Calculating…',
    taskDone: 'Done',
    taskError: 'Error',
    taskDuration: 'Duration: {time}',
    taskJob: 'Job {n}',
    taskResult: 'Result',
    taskListAria: 'Task list',
    toastResultDone: 'Result ready',
    toastShow: 'Show',
    simWarnings: 'Warnings',
    simOpPoint: 'Operating Point',
    taskErrorTitle: 'Simulation error',
    simNetlistErrors: 'Netlist errors ({count})',
    plotTitle: 'Transient analysis',
    plotHint: 'Click a net in the schematic',
    ctxZoomFit: 'Zoom to fit view',
    selectionOne: 'Selected: {name}',
    selectionMany: 'Selected: {count} items',
    // Simulation command dialog (Task 58) — en
    ctxEditDirective: 'Edit…',
    simCmdTitle: 'Edit Simulation Command',
    simCmdTabTran: 'Transient',
    simCmdTabOp: 'DC op pnt',
    simCmdTranDesc: 'Perform a non-linear, time-domain simulation.',
    simCmdOpDesc:
      'Compute the DC operating point treating capacitances as open circuits and inductances as short circuits.',
    simCmdFieldTstop: 'Stop time',
    simCmdFieldTstart: 'Time to start saving data',
    simCmdFieldTmax: 'Maximum Timestep',
    simCmdOptStartup: 'Start external DC supply voltages at 0V',
    simCmdOptSteady: 'Stop simulating if steady state is detected',
    simCmdOptNodiscard: "Don't reset T=0 when steady state is detected",
    simCmdOptStep: 'Step the load current source',
    simCmdOptUic: 'Skip initial operating point solution',
    simCmdSyntaxLabel: 'Syntax:',
    simCmdErrTstop: 'Stop time is missing or invalid.',
    simCmdOk: 'OK',
    simCmdCancel: 'Cancel',
    exportTitle: 'Export library',
    exportCount: '{symbol}{model}',
    exportModels: 'Models',
    exportOther: 'Other',
    exportButton: 'Export',
    exportClose: 'Close',
  },
};

/**
 * Resolve the language (Task 31): localStorage (`webspice.language`)
 * takes precedence, otherwise `navigator.language` (`en*` → English,
 * else German).
 */
export function resolveLanguage(): Language {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (stored === 'de' || stored === 'en') return stored;
  } catch {
    // localStorage inaccessible (e. g. test environment) → navigator.
  }
  const lang = typeof navigator !== 'undefined' ? navigator.language : '';
  return lang.startsWith('en') ? 'en' : 'de';
}

/** Persist the language in localStorage (Task 31). */
export function setLanguage(lang: Language): void {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Not critical for UI functionality.
  }
}

/** BCP-47 locale for date formatting (`toLocaleDateString`). */
export function localeOf(lang: Language): string {
  return lang === 'de' ? 'de-DE' : 'en-US';
}

/**
 * Symbol count with language-aware pluralization:
 * German always plural (`n Symbole`), English `1 symbol` / `n symbols`.
 */
export function pluralSymbol(lang: Language, n: number): string {
  if (lang === 'en') return `${n} ${n === 1 ? 'symbol' : 'symbols'}`;
  return `${n} Symbole`;
}

/**
 * Model count with language-aware pluralization (Task 32):
 * German always plural (`n Modelle`), English `1 model` / `n models`.
 */
export function pluralModel(lang: Language, n: number): string {
  if (lang === 'en') return `${n} ${n === 1 ? 'model' : 'models'}`;
  return `${n} Modelle`;
}

/**
 * Model counter as suffix for the library status lines (Task 32):
 * empty without models, otherwise ` · <m> Modelle` (plural via `pluralModel`).
 */
export function modelCounter(lang: Language, n: number): string {
  return n > 0 ? ` · ${pluralModel(lang, n)}` : '';
}

/**
 * Fills `{key}` placeholders in a template with `values`. Unknown
 * placeholders remain unchanged (typos stay visible).
 */
export function format(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (m, key) =>
    values[key] !== undefined ? values[key] : m
  );
}
