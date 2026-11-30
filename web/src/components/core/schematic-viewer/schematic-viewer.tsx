import { Component, Element, h } from '@stencil/core';
import {
  Box,
  contentBox,
  renderSchematic,
  renderSymbolPreview,
} from '../../../render/render';
import { libraryToArchive } from '../../../symbol-library/archive';
import {
  LibraryMeta,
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
import { parseAsc, parseAsy } from '../../../wasm';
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
 * Secure Context). `null`, wenn nicht verfügbar (dann ist der
 * „Verzeichnis…" Button ausgeblendet; die Datei-Import-Aktion ist
 * immer verfügbar, docs „Nutzer-Symbolbibliothek (Web)" → „Quellen
 * (Import)").
 */
function pickDirectory(): Promise<FileSystemDirectoryHandle> | null {
  if (typeof window === 'undefined') return null;
  const pw = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  return typeof pw.showDirectoryPicker === 'function' ? pw.showDirectoryPicker() : null;
}

/**
 * Schematic-Viewer: `.asc`-Datei laden (Picker/Drag&Drop), parsen via WASM,
 * als SVG rendern. `.asy`-Symbol-Dateien (Picker/Drag&Drop) ersetzen den
 * Kurzbibliotheks-Eintrag mit demselben Basenamen (höhere Priorität) und
 * lösen damit echte Symbol-Geometrien statt Platzhalter-Boxen (docs
 * „Web-Frontend“). Pan (freies Drag mit Maus/Stift/Touch, primäre
 * Button, ohne Space; Cursor `grab`→`grabbing`; 1:1 zu jedem
 * Zoom-Faktor) + Zoom (Wheel um den Cursor, `+`/`−`/`1:1`/`Fit`) über
 * einen `transform: translate scale` auf `<g class="viewport">`
 * (Task 17, Space-Gating in Task 19 rückgebaut).
 *
 * Hinweis: Status/Error-Domänen werden imperativ aktualisiert, nicht über
 * `@State`. Ein Re-Render würde den imperativ in das `<svg>` gerenderten
 * Inhalt entfernen (Stencil patcht nur deklarative VNodes); so bleibt das
 * zuletzt erfolgreiche Rendering bei Fehlern sichtbar.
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
   * Plan-Grid-`<rect>` (User-Request 2026-11-29): erste Kinder im
   * Viewport-`<g>` (Pattern + Rechteck), damit Grid und Plan dasselbe
   * Transform tragen; Bounds setzt `applyTransform` per `gridRect`.
   */
  private gridRectEl: SVGRectElement | null = null;
  private box: Box | null = null;
  private k = 1;
  private tx = 0;
  private ty = 0;
  private panning = false;
  /**
   * Alle aktiven Pointer (Task 21): `pointerId →` letzte Position
   * (Client-Pixel). Einfüge-Reihenfolge = Reihenfolge der Berührung —
   * die **ersten beiden** bilden den Pinch-Gestus (docs „Verhalten"
   * → Pinch-Zoom); drei+ Pointer sind für `k`/`t` wirkungslos.
   */
  private pointers = new Map<number, Point>();
  /** Position des ältesten aktiven Pointer (Pan-Startreferenz, Bestand). */
  private lastClient: Point | null = null;
  /**
   * Pinch-Referenz des laufenden 2-Pointer-Gestus (Task 21):
   * Mittelpunkt (viewBox-Einheiten), Distanz (Client-Pixel) und `k`
   * des letzten Schritts — beim 2. Finger-Down gesetzt, bei jedem
   * Pinch-Schritt fortgeschrieben, `null` außerhalb eines Pinchs.
   */
  private pinchState: {
    prevMid: Point;
    dist: number;
    k: number;
  } | null = null;
  private statusEl: HTMLElement | null = null;
  private errorEl: HTMLElement | null = null;
  /**
   * Einziger Auflösungszugriff des Renderers (`render.ts` bleibt pure):
   * Bibliothek (IndexedDB) + Session-Überschreibung; Priorität laut docs
   * „Nutzer-Symbolbibliothek (Web)".
   */
  private symbols = new Map<string, AsySymbol>();
  /** Speicherstand der Bibliothek (IndexedDB `webspice-symbols`). */
  private librarySymbols: StoredSymbol[] = [];
  /** `meta` der Bibliothek (Import-Label/`parsed`) — `null` = leere DB. */
  private libraryMeta: LibraryMeta | null = null;
  /**
   * Einzel-`.asy`-Upload (Session, höchste Priorität; docs „Quellen
   * (Import)"); ersetzt den Bibliotheks-Eintrag mit demselben Namen.
   */
  private sessionSymbol: { name: string; symbol: AsySymbol } | null = null;
  /** File System Access API vorhanden? (Chromium, Secure Context). */
  private readonly canPickDirectory: boolean =
    typeof window !== 'undefined' &&
    typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      'function';
  /** Verstecktes Datei-Import-Input der Settings (Task 29, `.zip`/`.json`). */
  private importFileInputEl: HTMLInputElement | null = null;
  /** Verstecktes File-Input für „Open…" im File-Menü (`.asc`, Task 22). */
  private ascInputEl: HTMLInputElement | null = null;
  /** Verstecktes File-Input für „Open Symbol…" im File-Menü (`.asy`, Task 22). */
  private asyInputEl: HTMLInputElement | null = null;
  /** Splash-Karte (Task 25, `data-splash`), imperativ per `hidden` umgeschaltet. */
  private splashEl: HTMLElement | null = null;
  /** Hero-Strip (Task 25): bei `<img>`-Fehlschlag (onerror) `hidden`. */
  private splashHeroEl: HTMLElement | null = null;
  /** Primäre Splash-CTA (Task 25, „Schematic öffnen"; A11y-Fokus bei Anzeige). */
  private splashCtaEl: HTMLButtonElement | null = null;
  /** „Bibliothek einrichten" (Task 25): sichtbar, wenn keine Bibliothek vorliegt. */
  private setupBtnEl: HTMLButtonElement | null = null;
  /** Setup-Wizard über dem Splash (Task 25, `data-wizard`), imperativ per `hidden`. */
  private wizardEl: HTMLElement | null = null;
  /** Aktueller Wizard-Schritt (1 = Begrüßung, 2 = Quelle, 3 = Fortschritt/Ergebnis). */
  private wizardStep = 1;
  /** Gewählte Import-Quelle in Schritt 2 (Verzeichnispfad); Zip startet sofort. */
  private wizardSource: {
    kind: 'dir';
    handle: FileSystemDirectoryHandle;
    name: string;
  } | null = null;
  /**
   * Task 26: display-only-Label der gewählten Quelle (`dir.name` bzw.
   * Zip-`file.name`) — sichtbar als „Quelle: …"-Zeile in Schritt 2
   * (`data-wizard-source`) und als erste Zeile von Schritt 3; in
   * `openWizard`/`closeWizard` zurückgesetzt.
   */
  private wizardSourceLabel: string | null = null;
  /** Schritt-3-Zustand: `null` = „Import läuft…", sonst Ergebnis (Erfolg/Fehler). */
  private wizardResult: { ok: boolean; text: string } | null = null;
  /** Wizard Schritt 3: Status-Zeile (`data-wizard-status`). */
  private wizardStatusEl: HTMLElement | null = null;
  /** Wizard Schritt 3: rote Fehler-Zeile (`data-wizard-error`). */
  private wizardErrorEl: HTMLElement | null = null;
  /** Wizard Schritt 3: Footer (sichtbar nur im Fehlerfall). */
  private wizardFoot3El: HTMLElement | null = null;
  /**
   * Task 26: Wizard-Schritt-3-„Fertig"-Footer (`data-wizard-foot-ok`),
   * sichtbar nur bei Erfolg; `onWizardDone` schließt nur den Wizard.
   */
  private wizardFootOkEl: HTMLElement | null = null;
  /**
   * Task 26: Throbber (Schritt 3, `.wizard-throbber`): `.is-active`
   * genau, solange `wizardStep === 3` und `wizardResult === null`.
   */
  private wizardThrobberEl: HTMLElement | null = null;
  /** Button „Import starten" (Wizard Schritt 2; aktiv mit gewählter Quelle). */
  private wizardStartBtnEl: HTMLButtonElement | null = null;
  /** Eigener, versteckter Zip-Input des Wizards (Task 25; separat von Settings). */
  private wizardZipInputEl: HTMLInputElement | null = null;
  /** „keine Datei geladen"-Wasserzeichen auf der Canvas (Task 25). */
  private noFileEl: HTMLElement | null = null;
  /** Menüleiste (Task 22, `.menubar`): Träger der 4 Menüpanels. */
  private menubarEl: HTMLElement | null = null;
  /** Settings-Fenster (Task 22, `data-settings`), imperativ per `hidden`. */
  private settingsEl: HTMLElement | null = null;
  /** Statuszeile der „Bibliothek"-Sektion (Task 22, `data-settings-status`). */
  private settingsStatusEl: HTMLElement | null = null;
  /** Info-Fenster (Task 22, Help → „Info", `data-info`), imperativ per `hidden`. */
  private infoEl: HTMLElement | null = null;
  /** Bibliotheks-Fenster (Task 27, `data-library`), imperativ per `hidden`. */
  private libraryEl: HTMLElement | null = null;
  /**
   * Task 28: Drag-Offset der Dialog-Karten (je Karte; beim Schließen
   * zurückgesetzt — s. „Verhalten" → „Dialog-Header").
   */
  private dialogOffsets = new Map<Element, { x: number; y: number }>();
  /** Task 28: laufender Header-Drag (`pointerdown` → Window-`pointerup`/Cancel). */
  private dialogDrag: {
    card: HTMLElement;
    overlay: HTMLElement;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null = null;
  /** Statuszeile des Bibliotheks-Fensters (Task 27, `data-library-status`). */
  private libraryStatusEl: HTMLElement | null = null;
  /** Suchfeld des Bibliotheks-Fensters (Task 27, `data-library-search`). */
  private librarySearchEl: HTMLInputElement | null = null;
  /** Symbol-Liste des Bibliotheks-Fensters (Task 27, `data-library-list`). */
  private libraryListEl: HTMLElement | null = null;
  /** Vorschau-SVG des Bibliotheks-Fensters (Task 27, `[data-library-preview]`). */
  private libraryPreviewEl: SVGSVGElement | null = null;
  /** „Export…" (Task 27, Task 29 umbenannt): `disabled` bei leerer Bibliothek. */
  private libraryExportBtnEl: HTMLButtonElement | null = null;
  /** Suchfilter-Text des Bibliotheks-Fensters (Task 27, live bei `input`). */
  private libraryQuery = '';
  /** Ausgewählter Bibliotheks-Eintrag (Task 27; Zeilen-Klick → Vorschau). */
  private librarySelected: string | null = null;
  /** Zuletzt erfolgreich geladenes Schematic (Re-Render bei `.asy`-Austausch). */
  private ast: Schematic | null = null;

  /**
   * App-Start: Bibliothek aus IndexedDB vor dem ersten Render laden
   * (docs „Nutzer-Symbolbibliothek (Web)" → „Import-Semantik"); leere DB
   * ist kein Fehlerzustand (Platzhalter-Boxen).
   */
  private async startLibrary(): Promise<void> {
    try {
      await this.reloadLibrary();
      // Ausgangszustand (docs „Verhalten"): Bibliotheks-Label bzw.
      // „keine Symbol-Bibliothek" (leere DB ist kein Fehlerzustand).
      this.setStatus(this.libraryTail() + this.resolutionTail());
      // Start-Erlebnis (Task 25, docs „Start-Erlebnis (Task 25)"): Splash
      // immer am App-Start; Setup-Wizard zusätzlich darüber, wenn keine
      // Bibliothek importiert ist.
      this.showSplash();
      this.syncSetupButton();
      if (this.libraryMeta === null) {
        this.openWizard(1);
      }
    } catch (err) {
      // IDB-/I/O-Fehler: bestehendes Fehler-Panel; vorheriger Zustand bleibt.
      // Start-Erlebnis konnte nicht aufgehen → No-File-Zustand anzeigen.
      this.setError(typeof err === 'string' ? err : String(err));
      this.showNoFile();
    }
  }

  /**
   * Lädt die Bibliothek (IndexedDB) neu in die `symbols`-Map (Session-
   * Überschreibung bleibt wirksam) und rendert ein geladenes Schematic neu.
   */
  private async reloadLibrary(): Promise<void> {
    const load = await loadLibrary();
    this.librarySymbols = load.symbols;
    this.libraryMeta = load.meta;
    this.symbols = buildSymbolsMap(load.symbols, this.sessionSymbol);
    this.refreshSchematic();
    this.updateSettingsStatus();
    this.syncLibraryExportButton();
  }

  /**
   * Gemeinsamer Abschluss eines Imports (docs „Bibliotheks-Aktionen"):
   * Merge-Schreibvorgang (Upsert, Task 27) → Bibliothek neu laden →
   * Statuszeile `Bibliothek: <source> · <n> Symbole` (`<n>` =
   * Bibliotheks-Größe; bei Archiv-Import stattdessen die
   * `success`-Zeile). Fehler (defekte Datei, IDB, I/O):
   * bestehendes Fehler-Panel **immer**; der vorherige Zustand (Bibliothek,
   * letztes Rendering) bleibt sichtbar. `fromWizard` (Task 25/26): der
   * Wizard-Pfad zeigt **zuerst** Schritt 3 „Import läuft…" + Throbber
   * (`wizardResult === null`; wird von den Wizard-Handlern gesetzt), dann
   * hier das Ergebnis: Erfolg → Erfolgs-Zeile + „Fertig"-Footer
   * (`data-wizard-foot-ok`; **kein Auto-Close** — „Fertig" schließt nur
   * den Wizard); Fehler → rote Schritt-3-Zeile, Wizard bleibt in Schritt 3
   * offen („Zurück" → Schritt 2, „Später" beendet das Erlebnis).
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
        // Pfad-eigene Erfolgs-Zeile (Task 27: Archiv-Import).
        this.setStatus(success(meta) + this.resolutionTail());
      } else {
        // `<n>` = Bibliotheks-Größe (Union aller Importe, Task 27) — bei
        // frischem Import in die leere Bibliothek identisch zu `meta.parsed`.
        this.setStatus(
          `Bibliothek: ${meta.source} · ${this.librarySymbols.length} Symbole` +
            this.resolutionTail()
        );
      }
      if (fromWizard) {
        // Wizard (Task 26): Schritt 3 (vom Handler gesetzt) zeigt jetzt
        // die Erfolgs-Zeile + „Fertig"-Footer; **kein Auto-Close** —
        // „Fertig" schließt nur den Wizard, Splash bleibt offen
        // (docs „Start-Erlebnis (Task 25)").
        this.wizardResult = {
          ok: true,
          text: `Erfolgreich: ${meta.parsed} Symbole aus ${meta.source}`,
        };
        this.renderWizard();
      } else {
        // Nicht-Wizard-Pfade (Settings, Task 22/23): Fenster schließen.
        this.hideSplash();
        this.closeSettings();
        this.closeWizard();
      }
    } catch (err) {
      // Kein harter Fehlerzustand für den Viewer (docs „Import-Semantik");
      // das Haupt-Fehler-Panel wird immer gesetzt.
      const message = typeof err === 'string' ? err : String(err);
      this.setError(message);
      if (fromWizard) {
        // Wizard (Task 26) bleibt bei Schritt 3 offen: rote Fehler-Zeile
        // + „Zurück"/„Später"; Throbber inaktiv (Ergebnis vorhanden),
        // „Fertig"-Footer bleibt unsichtbar (docs „Start-Erlebnis").
        this.wizardResult = { ok: false, text: message };
        this.renderWizard();
      }
    }
  }

  /**
   * „Verzeichnis…": Ordner-Import via File System Access API (rekursiv,
   * nur `.asy`; docs „Quellen (Import)"). Abbruch durch den Nutzer ist
   * kein Fehler.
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
    await this.finalizeImport(() => importFromDirectory(dir));
  }

  /**
   * Bibliotheks-Label für die Statuszeile (docs „Verhalten" + „UI"):
   * `Bibliothek: <source> · <n> Symbole` bzw. `keine Symbol-Bibliothek`,
   * wenn keine importiert. `<n>` = Bibliotheks-Größe (Union aller
   * gespeicherten Symbole, Task 27 — `meta.parsed` zählte nur den
   * letzten Import-Lauf).
   */
  private libraryTail(): string {
    const meta = this.libraryMeta;
    if (meta === null) return 'keine Symbol-Bibliothek';
    return `Bibliothek: ${meta.source} · ${this.librarySymbols.length} Symbole`;
  }

  /** „Datei importieren…" (Task 29): klickt das versteckte Datei-Import-Input. */
  private openImportFilePicker(): void {
    this.importFileInputEl?.click();
  }

  /**
   * „Datei importieren…" (Task 29, Settings): ein Input für `.zip`
   * **und** `.json` (`accept=".zip,.json"`, `data-import-file-input`),
   * Routing per Dateiendung (docs „Quellen (Import)"): `.zip` →
   * `importFromZip`, `.json` → `importFromArchive` (Merge,
   * `archiveSuccess`-Zeile wie der `.json`-Drop-Pfad), andere Endungen
   * → ignoriert (kein Import, kein Fehler).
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
   * „Bibliothek entfernen": leert beide ObjectStores (docs „Cache");
   * die Session-Überschreibung bleibt erhalten (eigene Ebene).
   */
  private async removeLibrary(): Promise<void> {
    try {
      await clearLibrary();
      this.librarySymbols = [];
      this.libraryMeta = null;
      this.symbols = buildSymbolsMap([], this.sessionSymbol);
      this.refreshSchematic();
      this.setError(null);
      this.setStatus(`Bibliothek entfernt` + this.resolutionTail());
      this.updateSettingsStatus();
      this.syncLibraryExportButton();
      // Task 25: „Bibliothek einrichten" wieder sichtbar (kein Auto-Reopen
      // des Splash; der Button öffnet den Wizard neu ab Schritt 1).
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
    // Start-Erlebnis (Task 25): Splash + Setup-Wizard + No-File-Wasserzeichen.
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
    this.wizardStartBtnEl = root.querySelector('[data-wizard-start]') as HTMLButtonElement | null;
    this.wizardZipInputEl = root.querySelector('input[data-wizard-zip]') as HTMLInputElement | null;
    this.noFileEl = root.querySelector('.no-file');
    this.menubarEl = root.querySelector('.menubar');
    this.settingsEl = root.querySelector('[data-settings]');
    this.settingsStatusEl = root.querySelector('[data-settings-status]');
    this.infoEl = root.querySelector('[data-info]');
    // Task 27: Bibliotheks-Fenster (imperativ, wie Settings).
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
    // Task 22 (docs „Menüleiste"): Klick außerhalb + Escape schließen —
    // Dokument-Listener, bei Abzug wieder entfernt.
    document.addEventListener('click', this.onDocClick);
    document.addEventListener('keydown', this.onDocKeydown);
    // Task 30: Grid-Bounds bei Fenster-Resize/Rotation neu setzen.
    window.addEventListener('resize', this.onWindowResize);
    void this.startLibrary();
  }

  componentWillUnmount(): void {
    document.removeEventListener('click', this.onDocClick);
    document.removeEventListener('keydown', this.onDocKeydown);
    window.removeEventListener('resize', this.onWindowResize);
    // Task 28: laufender Dialog-Drag beenden (Window-Listener abhängen).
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
   * Start-Erlebnis: Splash + Setup-Wizard + No-File (Task 25)
   * ------------------------------------------------------------------ */

  /** „Bibliothek einrichten" sichtbar, solange keine Bibliothek (Task 25). */
  private syncSetupButton(): void {
    const btn = this.setupBtnEl;
    if (btn !== null) btn.hidden = this.libraryMeta !== null;
  }

  /**
   * Splash einblenden (Task 25); A11y (docs „Start-Erlebnis (Task 25)"):
   * Fokus auf die primäre CTA.
   */
  private showSplash(): void {
    if (this.splashEl !== null) {
      this.splashEl.hidden = false;
    }
    // Während Splash/Wizard sichtbar sind bleibt das Wasserzeichen weg.
    this.showNoFile();
    if (this.splashCtaEl !== null) this.splashCtaEl.focus();
  }

  /** Splash ausblenden („Später", Datei-Erfolg, Import-Erfolg). */
  private hideSplash(): void {
    if (this.splashEl !== null) {
      this.splashEl.hidden = true;
    }
  }

  /**
   * Setup-Wizard auf Schritt `step` (1 = Begrüßung) öffnen — über dem
   * Splash (`z-index:20`), imperativ, kein `@State`, kein
   * Escape-/Backdrop-Schließen (docs „Start-Erlebnis (Task 25)").
   */
  private openWizard(step: number): void {
    this.wizardStep = step;
    this.wizardSource = null;
    this.wizardSourceLabel = null;
    this.wizardResult = null;
    if (this.wizardEl !== null) this.wizardEl.hidden = false;
    this.renderWizard();
    this.focusWizardCta();
  }

  /** Setup-Wizard schließen und auf Schritt 1 zurücksetzen (Frischstart). */
  private closeWizard(): void {
    const overlay = this.wizardEl;
    if (overlay !== null) {
      overlay.hidden = true;
      // Task 28: Drag-Offset der Karte zurücksetzen (nächste Öffnung zentriert).
      this.resetDialogOffset(overlay.querySelector('.wizard'));
    }
    this.wizardStep = 1;
    this.wizardSource = null;
    this.wizardSourceLabel = null;
    this.wizardResult = null;
    this.renderWizard();
  }

  /**
   * Wizard imperativ rendern: Schritt-Sichtbarkeit, „Import starten"
   * (aktiv mit gewählter Quelle), Schritt-3-Zustand (läuft/Erfolg/Fehler),
   * Quell-Anzeige (`data-wizard-source`), Throbber (`data-wizard-throbber`)
   * und „Fertig"-Footer (`data-wizard-foot-ok`) — Task 26.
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
    // Task 26: Quell-Anzeige — Schritt 2 (unter den Auswahl-Buttons) und
    // erste Zeile von Schritt 3; ohne Auswahl: Platzhalter.
    const sourceText =
      this.wizardSourceLabel !== null
        ? `Quelle: ${this.wizardSourceLabel}`
        : 'Noch keine Quelle gewählt';
    for (const el of Array.from(root.querySelectorAll<HTMLElement>(
      '[data-wizard-source]'
    ))) {
      el.textContent = sourceText;
    }
    const result = this.wizardResult;
    if (this.wizardStatusEl !== null) {
      if (result === null) {
        this.wizardStatusEl.textContent = 'Import läuft…';
      } else if (result.ok) {
        this.wizardStatusEl.textContent = result.text;
      } else {
        this.wizardStatusEl.textContent = '';
      }
    }
    // Task 26: Throbber aktiv genau bei Schritt 3 + laufender Import
    // (`wizardResult === null`); Erfolg/Fehler → inaktiv.
    if (this.wizardThrobberEl !== null) {
      this.wizardThrobberEl.classList.toggle(
        'is-active',
        this.wizardStep === 3 && result === null
      );
    }
    // Rote Fehler-Zeile + Footer („Zurück"/„Später") **nur** im
    // Fehlerfall; Erfolg → „Fertig"-Footer (Task 26, kein Auto-Close).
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
   * A11y: Fokus auf die primäre CTA des sichtbaren Wizard-Schritts.
   * Task 26: Schritt 3 hat **zwei** CTAs („Fertig"/„Später") — die
   * erste wählen, die nicht disabled ist und kein `[hidden]`-Vorfahren
   * hat (sonst würde z. B. der versteckte „Fertig" fokussiert).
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
   * Start-Erlebnis beenden (Task 25, „Später" bzw. Datei-Erfolg):
   * Splash + Wizard schließen; No-File-Wasserzeichen, wenn noch keine
   * Schematic geladen ist. Session-only — kein IDB-Schreiben.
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
   * No-File-Wasserzeichen (Task 25, docs „Start-Erlebnis (Task 25)"):
   * sichtbar genau dann, wenn keine Schematic geladen ist **und** das
   * Start-Erlebnis (Splash + Wizard) geschlossen ist.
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

  /** No-File-Wasserzeichen ausblenden (Schematic geladen / Erlebnis offen). */
  private hideNoFile(): void {
    if (this.noFileEl !== null) this.noFileEl.hidden = true;
  }

  /**
   * „Bibliothek einrichten" (Splash, Task 25): öffnet den Setup-Wizard
   * (Reset auf Schritt 1) über dem Splash — statt des Settings-Fensters
   * (docs „Start-Erlebnis (Task 25)").
   */
  private onSplashSetup = (): void => {
    this.openWizard(1);
  };

  /**
   * „Schematic öffnen" (Splash, Task 25): primäre CTA; derselbe Pfad wie
   * File→„Open…" (`onFileOpen`) — verstecktes `.asc`-`<input>` + `loadFile`.
   */
  private onSplashOpenSchematic = (): void => {
    this.onFileOpen();
  };

  /**
   * „Später" (Splash-Fußzeile + Wizard, Task 25): Start-Erlebnis beenden
   * — Splash + Wizard schließen; Wasserzeichen bei `ast === null`.
   * Session-only — kein IDB-Schreibzugriff: nächster App-Start zeigt es
   * erneut.
   */
  private onSplashSkip = (): void => {
    this.endStartExperience();
  };

  /** „Weiter" (Wizard Schritt 1): zu Schritt 2 (Quelle wählen). */
  private onWizardNext = (): void => {
    this.wizardStep = 2;
    this.renderWizard();
  };

  /** „Zurück" (Wizard): Schritt 2 → 1; Fehler-Schritt 3 → 2. */
  private onWizardBack = (): void => {
    this.wizardStep = this.wizardStep === 3 ? 2 : 1;
    this.wizardResult = null;
    this.renderWizard();
  };

  /**
   * „Verzeichnis wählen…" (Wizard Schritt 2, nur `canPickDirectory`):
   * File System Access API (wie Settings-Pfad); Abbruch → **still**,
   * Wizard bleibt in Schritt 2, kein Fehler (docs „Start-Erlebnis").
   */
  private onWizardPickDir = async (): Promise<void> => {
    const pick = pickDirectory();
    if (pick === null) return;
    try {
      const dir = await pick;
      this.wizardSource = { kind: 'dir', handle: dir, name: dir.name };
      this.wizardSourceLabel = dir.name; // Task 26: Quell-Anzeige
      this.renderWizard(); // „Import starten" wird aktiv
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
   * „Zip-Datei wählen…" (Wizard Schritt 2): klickt den **eigenen**
   * versteckten Zip-Input des Wizards (separat vom Settings-Zip-Input).
   */
  private openWizardZipPicker = (): void => {
    if (this.wizardZipInputEl !== null) this.wizardZipInputEl.click();
  };

  /**
   * Wizard-Zip (Task 25): Datei gewählt → Import **sofort** starten;
   * Schritt 3 zeigt davor „Import läuft…" + Throbber (Task 26),
   * Erfolg/Fehler wie `finalizeImport`.
   */
  private onWizardZipChange = (ev: Event): void => {
    const input = ev.target as HTMLInputElement;
    const file =
      input.files !== null && input.files.length > 0 ? input.files[0] : null;
    input.value = '';
    if (file !== null) {
      this.wizardSourceLabel = file.name; // Task 26: Quell-Anzeige (Schritt 3)
      this.enterWizardPending(); // Schritt 3 „Import läuft…" + Throbber
      void this.finalizeImport(() => importFromZip(file), { fromWizard: true });
    }
  };

  /**
   * „Import starten" (Wizard Schritt 2): nur mit gewählter Quelle
   * (Verzeichnispfad); Import läuft im Schritt 3 (Throbber, Task 26),
   * Ergebnis/Erfolg wie `finalizeImport` (docs „Start-Erlebnis (Task 25)").
   */
  private onWizardStartImport = (): void => {
    const source = this.wizardSource;
    if (source === null) return;
    this.enterWizardPending(); // Schritt 3 „Import läuft…" + Throbber
    void this.finalizeImport(() => importFromDirectory(source.handle), {
      fromWizard: true,
    });
  };

  /**
   * Task 26: Wizard in den Schritt-3-Pending-Zustand versetzen
   * (während der Import läuft): Schritt 3 aktiv, `wizardResult === null`
   * → Status „Import läuft…" + Throbber `.is-active`; die Quell-Zeile
   * bleibt erhalten (`wizardSourceLabel`).
   */
  private enterWizardPending(): void {
    this.wizardStep = 3;
    this.wizardResult = null;
    this.renderWizard();
  }

  /**
   * „Fertig" (Wizard Schritt 3, Erfolg, Task 26): schließt **nur den
   * Wizard** (`closeWizard()`); das Splash bleibt offen. „Bibliothek
   * einrichten" ist bereits ausgeblendet (`syncSetupButton`).
   */
  private onWizardDone = (): void => {
    this.closeWizard();
  };

  /* ------------------------------------------------------------------ *
   * Menüleiste + Settings/Info-Fenster (Task 22)
   * ------------------------------------------------------------------ */

  /**
   * Menü `name` (file/edit/view/help) umschalten: bereits offen →
   * schließen; sonst öffnen und alle anderen Menüs schließen. Nicht
   * modal — die Canvas bleibt bedienbar (docs „Menüleiste (Task 22)").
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

  /** Alle offenen Menüs schließen (Klick außerhalb / nach Menü-Aktion). */
  private closeMenus(): void {
    const bar = this.menubarEl;
    if (bar === null) return;
    for (const panel of Array.from(bar.querySelectorAll<HTMLElement>('[data-menu-panel]'))) {
      panel.hidden = true;
    }
  }

  /**
   * Klick außerhalb der Menüleiste → offenes Menü schließen (Task 22).
   * Am `document`-Listener ist `ev.target` durch die Schatten-DOM
   * *retargeted* (Host-Element), nicht der wirkliche Klick-Punkt:
   * der liegt an `composedPath()[0]` — der wird daher geprüft.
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
   * Escape (Task 22, Task 27): Bibliothek → Settings → Info → Menü — in
   * dieser Priorität (das Bibliotheks-Fenster kann über geöffnetem
   * Settings liegen).
   */
  private onDocKeydown = (ev: Event): void => {
    if ((ev as Event & { key?: string }).key !== 'Escape') return;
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
   * Fenster-Resize/Rotation (Task 30): die Element-Größe (und damit
   * das sichtbare viewBox-Maß unter `xMidYMid meet`) ändert sich —
   * das Grid-Rechteck deckt die gesamte Canvas-Fläche ab, daher
   * World-Bounds neu setzen (kein Re-Render nötig).
   */
  private onWindowResize = (): void => {
    this.applyGridRect();
  };

  /** „Open…“ (File-Menü): verstecktes `.asc`-`<input>` (bestehender `onFileChange`-Pfad). */
  private onFileOpen = (): void => {
    if (this.ascInputEl !== null) this.ascInputEl.click();
    this.closeMenus();
  }

  /** „Open Symbol…“ (File-Menü): verstecktes `.asy`-`<input>` (bestehender `loadAsyFile`-Pfad). */
  private onFileOpenSymbol = (): void => {
    if (this.asyInputEl !== null) this.asyInputEl.click();
    this.closeMenus();
  }

  /** „Settings…“ (File-Menü): Settings-Fenster öffnen. */
  private onFileSettings = (): void => {
    this.openSettings();
    this.closeMenus();
  }

  /** „Bibliothek…" (File-Menü, Task 27): Bibliotheks-Fenster öffnen. */
  private onFileLibrary = (): void => {
    this.closeMenus();
    void this.openLibrary();
  }

  /** „Hinein zoomen“ (View-Menü, ersetzt den alten Zoom-Button `+`). */
  private onViewZoomIn = (): void => {
    this.zoomCenter(1.25);
    this.closeMenus();
  }

  /** „Heraus zoomen“ (View-Menü, ersetzt den alten Zoom-Button `−`). */
  private onViewZoomOut = (): void => {
    this.zoomCenter(1 / 1.25);
    this.closeMenus();
  }

  /** „1:1“ (View-Menü). */
  private onViewReset = (): void => {
    this.resetView(1);
    this.closeMenus();
  }

  /** „An Fenster anpassen“ (View-Menü, ersetzt den alten Zoom-Button `Fit`). */
  private onViewFit = (): void => {
    this.fitView();
    this.closeMenus();
  }

  /** „Info“ (Help-Menü): kleines Fenster mit Projekt-Info. */
  private onHelpInfo = (): void => {
    this.openInfo();
    this.closeMenus();
  }

  /** Settings-Fenster öffnen; zuvor „Bibliothek“-Statuszeile aktualisieren. */
  private openSettings(): void {
    this.updateSettingsStatus();
    if (this.settingsEl !== null) this.settingsEl.hidden = false;
  }

  /** Settings-Fenster schließen (Button oder Escape — Backdrop-Klick schließt nicht). */
  private closeSettings(): void {
    const overlay = this.settingsEl;
    if (overlay === null) return;
    overlay.hidden = true;
    // Task 28: Drag-Offset der Karte zurücksetzen (nächste Öffnung zentriert).
    this.resetDialogOffset(overlay.querySelector('.settings'));
  }

  /** „Schließen“ (Settings-Fenster). */
  private onSettingsClose = (): void => {
    this.closeSettings();
  }

  /** Info-Fenster öffnen (Help → „Info“). */
  private openInfo(): void {
    if (this.infoEl !== null) this.infoEl.hidden = false;
  }

  /** Info-Fenster schließen. */
  private closeInfo(): void {
    const overlay = this.infoEl;
    if (overlay === null) return;
    overlay.hidden = true;
    // Task 28: Drag-Offset der Karte zurücksetzen (nächste Öffnung zentriert).
    this.resetDialogOffset(overlay.querySelector('.info'));
  }

  /** „Schließen“ (Info-Fenster). */
  private onInfoClose = (): void => {
    this.closeInfo();
  }

  /**
  /* ------------------------------------------------------------------ *
   * Task 28: Dialog-Header (Drag + ✕)
   * ------------------------------------------------------------------ */

  /**
   * Task 28 (docs „Verhalten“ → „Dialog-Header“): `pointerdown` in der
   * `.dialog-header` startet den Drag der Dialog-Karte — primärer Button,
   * **nicht** auf dem ✕-Button. Window-level `pointermove`/`pointerup`/
   * `pointercancel` führen/beenden den Drag (kein `setPointerCapture` —
   * auch in jsdom testbar).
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
   * Task 28: Drag-Bewegung — neuer Offset = Basis-Offset + Pointer-Delta,
   * an die Overlay-Grenzen geklemmt (max. Versatz = halbe
   * Overlay−Karten-Differenz je Achse); `transform: translate3d(…)`.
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

  /** Task 28: Drag beenden (`pointerup`/`pointercancel`); Offset bleibt. */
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

  /** Task 28: Drag-Offset einer Dialog-Karte zurücksetzen (beim Schließen). */
  private resetDialogOffset(card: Element | null): void {
    if (!(card instanceof HTMLElement)) return;
    this.dialogOffsets.delete(card);
    card.style.removeProperty('transform');
    card.classList.remove('is-dragging');
  }

  /** Task 28: „✕“ im Wizard-Header — gleicher Close-Pfad wie „Später“/„Fertig“. */
  private onWizardCloseX = (): void => {
    this.closeWizard();
  };

  /**
   * Statuszeile der Settings-Sektion „Bibliothek“ (Task 22, docs
   * „Settings-Fenster (Task 22)"): `Bibliothek: <source> · <n> Symbole`
   * inkl. Importdatum, sonst `keine Symbol-Bibliothek` (leere DB).
   */
  private updateSettingsStatus(): void {
    const el = this.settingsStatusEl;
    if (el === null) return;
    const meta = this.libraryMeta;
    if (meta === null) {
      el.textContent = 'keine Symbol-Bibliothek';
      return;
    }
    const date = new Date(meta.importedAt).toLocaleDateString('de-DE');
    el.textContent =
      `Bibliothek: ${meta.source} · ${this.librarySymbols.length} Symbole · ` +
      `importiert: ${date}`;
  }

  /**
   * Bibliotheks-Fenster öffnen (Task 27, File → „Bibliothek…" und
   * Settings → „Bibliothek ansehen…"): zuerst den IDB-Stand neu laden;
   * bei Lade-Fehler bleibt das Fenster **geschlossen** (Fehler-Panel).
   * Filter und Auswahl werden zurückgesetzt.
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

  /** Bibliotheks-Fenster schließen (Button oder Escape — Backdrop-Klick schließt nicht). */
  private closeLibrary(): void {
    const overlay = this.libraryEl;
    if (overlay === null) return;
    overlay.hidden = true;
    // Task 28: Drag-Offset der Karte zurücksetzen (nächste Öffnung zentriert).
    this.resetDialogOffset(overlay.querySelector('.library-window'));
  }

  /** „Schließen" (Bibliotheks-Fenster). */
  private onLibraryClose = (): void => {
    this.closeLibrary();
  };

  /** Suchfeld des Bibliotheks-Fensters: live-Filter bei `input` (Task 27). */
  private onLibrarySearch = (ev: Event): void => {
    const input = ev.target as HTMLInputElement;
    this.libraryQuery = input.value.trim().toLowerCase();
    this.renderLibraryList();
  };

  /** Zeilen-Klick: Eintrag auswählen, Liste (Hervorhebung) + Vorschau aktualisieren. */
  private onLibraryRowClick = (name: string): void => {
    this.librarySelected = name;
    this.renderLibraryList();
    this.renderLibraryPreview();
  };

  /**
   * Statuszeile des Bibliotheks-Fensters (Task 27): Wortlaut wie die
   * Statusleiste (`libraryTail()`); `<n>` = Bibliotheks-Größe.
   */
  private renderLibraryStatus(): void {
    const el = this.libraryStatusEl;
    if (el === null) return;
    el.textContent = this.libraryTail();
  }

  /**
   * Symbol-Liste (Task 27): je Eintrag eine Zeile `[data-library-row]`
   * (Daten per `data-name`/`data-source`/`data-imported`), sortiert nach
   * Name aufsteigend; live-Suchfilter (case-insensitive Teilzeichen-
   * kette auf den Namen); leere Bibliothek → Platzhalter-Zeile
   * „keine Symbole" (ohne `data-library-row`).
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
      empty.textContent = 'keine Symbole';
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
      date.textContent = new Date(s.importedAt).toLocaleDateString('de-DE');
      row.append(name, source, date);
      list.appendChild(row);
    }
  }

  /**
   * Vorschau (Task 27): ausgewähltes Symbol per `renderSymbolPreview()`
   * (pure, `render.ts`); ohne Auswahl leeres SVG (viewBox `0 0 100 100`).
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
   * „Export…" (Task 27, Task 29 umbenannt; Settings): JSON-Archiv-
   * Download (`webspice-bibliothek-v1.json`, s. docs „Export (JSON-
   * Bibliotheks-Archiv)"); bei leerer Bibliothek ist der Button
   * disabled (`syncLibraryExportButton()`).
   */
  private onLibraryExport = (): void => {
    if (this.librarySymbols.length === 0) return;
    const json = libraryToArchive(this.librarySymbols, Date.now());
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'webspice-bibliothek-v1.json';
    a.click();
    URL.revokeObjectURL(url);
    this.setStatus(
      `Bibliothek exportiert (${this.librarySymbols.length} Symbole)` +
        this.resolutionTail()
    );
  };

  /**
   * Erfolg-Zeile des Archiv-Imports (Task 27; „Datei importieren…"
   * (`.json`) **und** `.json`-Drop, gleicher Wortlaut): `Erfolgreich: N
   * Symbole aus <Dateiname>` (N = gültige Archiv-Einträge) + neue
   * Bibliotheks-Größe.
   */
  private archiveSuccess = (meta: LibraryMeta): string => {
    return (
      `Erfolgreich: ${meta.parsed} Symbole aus ${meta.source} · ` +
      `Bibliothek: ${meta.source} · ${this.librarySymbols.length} Symbole`
    );
  };

  /**
   * „Export…"-Button (Task 27, Task 29 umbenannt): `disabled` genau dann,
   * wenn die Bibliothek leer ist; nach jeder Bibliotheks-Änderung
   * aufgerufen (`reloadLibrary()`, `removeLibrary()`).
   */
  private syncLibraryExportButton(): void {
    const btn = this.libraryExportBtnEl;
    if (btn === null) return;
    btn.disabled = this.librarySymbols.length === 0;
  }

  /**
   * Laufenden Pan/Pinch beenden: `panning`-Klasse entfernen,
   * Pointer-State leeren.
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
   * Die ersten beiden aktiven Pointer (Einfüge-Reihenfolge) = der
   * Pinch-Gestus (Task 21); `null`, wenn weniger als zwei Pointer
   * aktiv sind (dann: freies Ein-Finger-Pan).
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

  /** Client-Pixel → viewBox-Koordinaten (vor dem Viewport-Transform). */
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
   * Plan-Grid-Bounds anwenden (User-Request 2026-11-29; Task 30): das
   * Grid-`<rect>` deckt die sichtbare Weltregion (sichtbare
   * viewBox-Region minus `t`, geteilt durch `k`) plus je 25 % Rand
   * aus (`gridRect` in `viewport.ts`) — es liegt im Viewport-`<g>`
   * und wandert dadurch automatisch mit dem Plan, hier werden nur
   * die World-Bounds neu gesetzt. Ohne Grid (kein Schematic geladen)
   * ist es ein No-Op.
   *
   * Task 30 (Letterbox-Fix): Das SVG rendert mit
   * `preserveAspectRatio="xMidYMid meet"` — weicht das
   * Element-Seitenverhältnis vom viewBox ab, zeigt das Element in
   * der längeren Dimension mehr (Letterbox). Die sichtbare Region
   * wird daher aus der Client-Größe des SVG-Elements berechnet
   * (`visibleViewBox`); Fallback (Element-Größe 0×0/nicht-finit,
   * z. B. jsdom ohne Layout) = das gesetzte `viewBox` (altes
   * Verhalten). Das Grid deckt damit die **gesamte** sichtbare
   * Canvas-Fläche in jedem Seitenverhältnis.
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
   * Plan-Grid installieren (User-Request 2026-11-29): SVG-`<pattern>`
   * (50×50 Welt-Einheiten — Raster ~5× größer pro User-Request —,
   * 1-px `non-scaling-stroke`-Linie in gaaanz dunklem Orange `#38220E`)
   * + ein `<rect class="plan-grid">`
   * als die ERSTEN Kinder des Viewport-`<g>` — unter allen
   * Plan-Elementen, gleiches Pan/Zoom-Transform wie der Plan
   * (docs „Hintergrund-Grid (2026-11-29)"). `renderSchematic()`
   * leert den Host, daher nach JEDEM render aufrufen; Theme-Wert der
   * Komponente, kein RenderConfig-Wert.
   */
  private installPlanGrid(): void {
    const vp = this.viewportEl;
    if (vp === null) return;
    const ns = 'http://www.w3.org/2000/svg';
    const defs = document.createElementNS(ns, 'defs');
    const pattern = document.createElementNS(ns, 'pattern');
    pattern.setAttribute('id', 'plan-grid');
    pattern.setAttribute('patternUnits', 'userSpaceOnUse');
    // Raster ~5× größer pro User-Request (2026-11-29): 50 Welt-Einheiten.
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
   * Zoom um einen Anker `c` in viewBox-Koordinaten; `k` wird auf
   * 0.1…50 geklemmt. Invariante `(r−t)/k` über Zoom-Schritte — der
   * Cursor-Punkt bleibt fix (Task 17, `zoomTarget` in `viewport.ts`).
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

  /** Ansicht auf Faktor `k` zurücksetzen, Inhalt zentriert (`centerContent`). */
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

  /** Alles Sichtbare in den viewBox (Faktor via `fitZoom`, Inhalt zentriert). */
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
      // JSON-Bibliotheks-Archiv (Task 27, DropZone): Merge-Import; nur
      // die erste gedroppte Datei ist relevant (Drop-Handler nimmt sie).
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
      this.box = contentBox(ast);
      this.resetView(1);
      const r = this.resolution();
      this.setStatus(
        `${file.name} · ${bytes.byteLength} bytes · Parse: ${ms} ms · ` +
          `wires: ${ast.wires.length}, flags: ${ast.flags.length}, ` +
          `bustaps: ${ast.bustaps.length}, symbols: ${ast.symbols.length}, ` +
          `texts: ${ast.texts.length}, graphics: ${ast.graphics.length} · ` +
          `Symbole: ${r.resolved}/${r.total} · ` +
          `${this.libraryTail()}`
      );
      // Task 25: erfolgreicher `.asc`-Laden beendet das Start-Erlebnis
      // (Splash + Wizard) und spült das No-File-Wasserzeichen.
      this.endStartExperience();
    } catch (err) {
      // Fehler-Vertrag (docs): geworfener String enthält `line N: …`.
      // Das zuletzt erfolgreiche Rendering bleibt sichtbar.
      this.setError(typeof err === 'string' ? err : String(err));
    }
  }

  /**
   * `.asy`-Datei laden (Picker/Drop): Session-Überschreibung — ersetzt
   * den Bibliotheks-Eintrag mit demselben Basenamen (höchste Priorität,
   * nur diese Session; docs „Nutzer-Symbolbibliothek (Web)" → „Quellen
   * (Import)"). Ist ein Schematic geladen, Re-Render mit der aktualisierten
   * Auflösung; aktueller Pan/Zoom-Bestand bleibt erhalten.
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
        `${file.name} als Symbol geladen · ` +
          (this.ast !== null
            ? `Schematic re-rendered · Symbole: ${r.resolved}/${r.total}`
            : 'noch kein Schematic geladen')
      );
    } catch (err) {
      // Fehler-Vertrag (docs): geworfener String enthält `line N: …`.
      this.setError(typeof err === 'string' ? err : String(err));
    }
  }

  /**
   * Re-Render des zuletzt geladenen Schematics mit der aktuellen
   * Symbol-Auflösung (Bibliothek + Session-Überschreibung). Der neue
   * Viewport-`<g>` startet unvertransformiert, daher `applyTransform()`,
   * um k/tx/ty neu anzuwenden.
   */
  private refreshSchematic(): void {
    const ast = this.ast;
    if (ast === null || this.svgEl === null) return;
    this.viewportEl = renderSchematic(ast, this.svgEl, this.symbols);
    this.installPlanGrid();
    this.applyTransform();
  }

  /** Auflösung im letzten Schematic: `<aufgelöst>/<gesamt>` (docs Statuszeile). */
  private resolution(): { resolved: number; total: number } {
    const ast = this.ast;
    if (ast === null) return { resolved: 0, total: 0 };
    let resolved = 0;
    for (const s of ast.symbols) {
      if (this.symbols.has(s.name.toLowerCase())) {
        resolved += 1;
      }
    }
    return { resolved, total: ast.symbols.length };
  }

  /** Status-Anhang mit Symbol-Auflösung; leer, wenn kein Schematic geladen. */
  private resolutionTail(): string {
    if (this.ast === null) return '';
    const r = this.resolution();
    return ` · Symbole: ${r.resolved}/${r.total}`;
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
   * Drop auf der Canvas (Drop-Ziel; Hinweiszeile ist entfernt): nur die
   * **erste** Datei wird übernommen. Endungs-Router in `loadFile()`:
   * `.asc` (Schematic), `.asy` (Session-Symbol), `.json`
   * (Bibliotheks-Archiv-Merge, Task 27).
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
   * Mittelpunkt + Distanz (je Client-Pixel) eines 2-Pointer-Paars;
   * `null` bei degenerierter Geometrie (Distanz 0 oder nicht-finit) —
   * dann wird die Pinch-Referenz beim ersten nicht-degeneraten Move gesetzt.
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

  /** `setPointerCapture` pro Finger (Task 21); stiller Fallback. */
  private setPointerCaptureFinger(pointerId: number): void {
    const svg = this.svgEl;
    if (svg === null || typeof svg.setPointerCapture !== 'function') {
      return;
    }
    try {
      svg.setPointerCapture(pointerId);
    } catch (_err) {
      // Capture verweigert (z. B. Pointer bereits abgelaufen) →
      // der Gestus läuft ohne Capture trotzdem.
    }
  }

  /** Capture eines Pointers lösen, falls vorhanden (stiller Fallback). */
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
    // Docs „Verhalten" → Pinch-Zoom (Task 21): drei+ Pointer ignoriert —
    // die ersten beiden bleiben der Gestus.
    if (this.panning && this.pointers.size >= 2) return;
    if (this.pointers.has(ev.pointerId)) return;
    if (!this.panning) {
      // Gestus-Start (Task 19): freies Drag-Pan mit der primären Button,
      // Space-Taste entfallen; 2. Finger beginnt den Pinch (Task 21).
      this.panning = true;
      this.svgEl.classList.add('panning');
      this.pinchState = null;
      this.lastClient = { x: ev.clientX, y: ev.clientY };
    }
    ev.preventDefault();
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.pointers.size === 2) {
      // Pinch-Referenz (Task 21): das Distanz-Verhältnis startet bei 1
      // ⇒ kein Sprung beim ersten Move; degenerierter Start (Distanz 0)
      // wird beim Move initialisiert (`pinchState === null`).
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
      // Pinch (Task 21): Distanz-Verhältnis → `k`, Mittelpunkts-
      // Verschiebung → 1:1-Pan; `pinchStep` (viewport.ts) komponiert
      // beides mit Anker am Mittelpunkt.
      const pair = this.pinchPair();
      const geo = pair !== null ? this.pinchGeometry(pair) : null;
      if (geo === null) return;
      const mid = this.clientToViewBox(geo.midPx);
      if (this.pinchState === null) {
        // Referenz fehlte (degeneriertes Start-Down) → hier setzen.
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
    // Ein Pointer: freies Pan (Task 19) — 1:1 mit der Maus bei JEDEM
    // Zoom-Faktor (Task 17): der Transform hängt am
    // `<g class="viewport">`, also ist die CTM des SVG-Roots rein
    // (nur viewBox→Screen). Δt in viewBox-Einheiten = Δclient / S,
    // unabhängig von k (`panDelta` in `viewport.ts`).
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
      // Alle Finger hoch: Gestus endet vollständig (Kontrakt Tasks 17/19).
      this.endPan();
      return;
    }
    // 2 → 1: Pinch endet; der überlebende Finger pannet **nahtlos**
    // weiter (docs „Verhalten" → Pinch-Zoom): neuer Pan-Start = die
    // aktuelle Position seines Pointers, keine Sprünge.
    this.pinchState = null;
    const survivor = this.pointers.values().next();
    if (!survivor.done) {
      this.lastClient = survivor.value;
    }
  };

  /** `pointercancel`: gleiche Semantik wie `pointerup` (Task 21). */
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
        {/* Menüleiste (Task 22, docs „Menüleiste (Task 22)"):
            File · Edit · View · Help — nicht modal, imperativ per
            `hidden` umgeschaltet (kein @State). */}
        <div class="menubar">
          <div class="menu">
            <button
              type="button"
              class="menu-title"
              onClick={() => {
                this.openMenu('file');
              }}
            >
              File
            </button>
            <ul class="menu-panel" data-menu-panel="file" hidden>
              <li>
                <button type="button" class="menu-item" onClick={this.onFileOpen}>
                  Open…
                </button>
              </li>
              <li>
                <button type="button" class="menu-item" onClick={this.onFileOpenSymbol}>
                  Open Symbol…
                </button>
              </li>
              <li class="menu-separator" aria-hidden="true"></li>
              <li>
                <button type="button" class="menu-item" onClick={this.onFileLibrary}>
                  Bibliothek…
                </button>
              </li>
              <li>
                <button type="button" class="menu-item" onClick={this.onFileSettings}>
                  Settings…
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
            >
              Edit
            </button>
            {/* Platzhalter (Task 22, docs „Edit"): noch keine Einträge. */}
            <ul class="menu-panel" data-menu-panel="edit" hidden></ul>
          </div>
          <div class="menu">
            <button
              type="button"
              class="menu-title"
              onClick={() => {
                this.openMenu('view');
              }}
            >
              View
            </button>
            <ul class="menu-panel" data-menu-panel="view" hidden>
              <li>
                <button type="button" class="menu-item" onClick={this.onViewZoomIn}>
                  Hinein zoomen
                </button>
              </li>
              <li>
                <button type="button" class="menu-item" onClick={this.onViewZoomOut}>
                  Heraus zoomen
                </button>
              </li>
              <li>
                <button type="button" class="menu-item" onClick={this.onViewReset}>
                  1:1
                </button>
              </li>
              <li>
                <button type="button" class="menu-item" onClick={this.onViewFit}>
                  An Fenster anpassen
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
            >
              Help
            </button>
            <ul class="menu-panel" data-menu-panel="help" hidden>
              <li>
                <button type="button" class="menu-item" onClick={this.onHelpInfo}>
                  Info
                </button>
              </li>
            </ul>
          </div>
        </div>
        {/* Versteckte File-Inputs (Task 22): „Open…" (`.asc`),
            „Open Symbol…“ (`.asy`) — bestehende `onFileChange`-/
            `loadFile`-/`loadAsyFile`-Pfade; „Datei importieren…"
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
        {/* Verstecktes Datei-Import-Input der Settings (Task 29,
            `.zip` **und** `.json`) — `data-import-file-input`. */}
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
        {/* Versteckter Zip-Input des Setup-Wizards (Task 25) — separat
            vom Settings-Datei-Import-Input, per `data-wizard-zip`
            eindeutig adressierbar. */}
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
          {/* No-File-Wasserzeichen (Task 25): zentriert über der Canvas,
              `pointer-events:none`, imperativ per `hidden` (kein @State). */}
          <div class="no-file" hidden>keine Datei geladen</div>
        </div>
        {/* Statusleiste ganz unten (Task-22-Nachtrag, User-Request
            2026-11-28): wie in Desktop-Anwendungen — im Shadow-DOM
            **nach** der Canvas; `.canvas` füllt als `flex:1` den Raum
            zwischen Menüleiste und Statusleiste. */}
        <div class="status" hidden>
          Bereit — .asc-Schematic oder .asy-Symbol per File-Menü laden.
        </div>
        {/* Start-Erlebnis (Task 25): Splash-Karte mit hero-Strip — immer
            am App-Start, imperativ via `data-splash`-Ref umgeschaltet
            (kein @State); Setup-Wizard liegt darüber; docs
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
                  // Fallback (docs): Bild fehlt → hero-Strip `hidden`;
                  // Karte bleibt mit der CSS-Fläche lesbar.
                  if (this.splashHeroEl !== null) this.splashHeroEl.hidden = true;
                }}
              />
            </div>
            <div class="splash-body">
              <h1 class="splash-title" id="splash-title">webspice</h1>
              <p class="splash-claim">
                LTspice-Schematics im Browser — .asc öffnen, .asy-Symbole
                importieren.
              </p>
              <div class="splash-actions">
                <button
                  type="button"
                  class="splash-primary"
                  onClick={this.onSplashOpenSchematic}
                >
                  Schematic öffnen
                </button>
                <button
                  type="button"
                  class="splash-setup"
                  data-splash-setup
                  onClick={this.onSplashSetup}
                >
                  Bibliothek einrichten
                </button>
              </div>
              <div class="splash-footer">
                <button type="button" class="splash-skip" onClick={this.onSplashSkip}>
                  Später
                </button>
              </div>
            </div>
          </div>
        </div>
        {/* Setup-Wizard (Task 25): 3 Schritte über dem Splash (`z-index:20`),
            imperativ per `hidden` + `renderWizard()` (kein @State); kein
            Escape-/Backdrop-Schließen. Schritt-2-Quelle: Verzeichnis (nur
            `canPickDirectory`) oder Zip (eigener Input). */}
        <div class="wizard-overlay" data-wizard hidden>
          <div
            class="wizard"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wizard-title"
          >
            {/* Task 28: Header-Row = Drag-Griff + ✕ (schließt wie „Später“). */}
            <div
              class="dialog-header"
              onPointerDown={this.onDialogHeaderPointerDown}
            >
              <h2 class="wizard-title" id="wizard-title">
                Bibliothek einrichten
              </h2>
              <button
                type="button"
                class="dialog-close-x"
                aria-label="Schließen"
                onClick={this.onWizardCloseX}
              >
                ✕
              </button>
            </div>
            <div class="wizard-step" data-wizard-step="1">
              <p class="wizard-text">
                Lege deine LTspice-Symbol-Bibliothek an: ein Verzeichnis
                oder ein Zip-Archiv mit `.asy`-Dateien. Der Import ergänzt
                die Bibliothek; Symbole mit gleichem Namen werden
                überschrieben.
              </p>
              <div class="wizard-footer">
                <button
                  type="button"
                  class="wizard-skip"
                  onClick={this.onSplashSkip}
                >
                  Später
                </button>
                <button
                  type="button"
                  class="wizard-primary"
                  data-wizard-cta
                  onClick={this.onWizardNext}
                >
                  Weiter
                </button>
              </div>
            </div>
            <div class="wizard-step" data-wizard-step="2" hidden>
              <p class="wizard-text">Quelle für den Symbol-Import wählen:</p>
              <div class="wizard-actions">
                {this.canPickDirectory ? (
                  <button type="button" onClick={this.onWizardPickDir}>
                    Verzeichnis wählen…
                  </button>
                ) : null}
                <button type="button" onClick={this.openWizardZipPicker}>
                  Zip-Datei wählen…
                </button>
              </div>
              {/* Task 26: Quell-Anzeige (unter den Auswahl-Buttons):
                  „Quelle: <name>" bzw. Platzhalter — `renderWizard()`. */}
              <p class="wizard-source" data-wizard-source>
                Noch keine Quelle gewählt
              </p>
              <div class="wizard-footer">
                <button type="button" class="wizard-quiet" onClick={this.onWizardBack}>
                  Zurück
                </button>
                <button
                  type="button"
                  class="wizard-primary"
                  data-wizard-cta
                  data-wizard-start
                  disabled
                  onClick={this.onWizardStartImport}
                >
                  Import starten
                </button>
              </div>
            </div>
            <div class="wizard-step" data-wizard-step="3" hidden>
              {/* Task 26: Quell-Zeile als erste Zeile (deckt auch den
                  Zip-Sofortpfad ab) — `renderWizard()`. */}
              <p class="wizard-source" data-wizard-source>
                Noch keine Quelle gewählt
              </p>
              <p class="wizard-status" data-wizard-status>
                Import läuft…
              </p>
              {/* Task 26: Throbber — `.is-active` genau solange der
                  Import läuft (`wizardResult === null`). */}
              <div
                class="wizard-throbber"
                data-wizard-throbber
                aria-hidden="true"
              >
                <span></span><span></span><span></span>
              </div>
              <p class="wizard-error-text" data-wizard-error hidden></p>
              {/* Task 26: „Fertig"-Footer — nur bei Erfolg sichtbar;
                  „Fertig" schließt nur den Wizard (kein Auto-Close). */}
              <div class="wizard-footer" data-wizard-foot-ok hidden>
                <button
                  type="button"
                  class="wizard-primary"
                  data-wizard-cta
                  onClick={this.onWizardDone}
                >
                  Fertig
                </button>
              </div>
              <div class="wizard-footer" data-wizard-foot3 hidden>
                <button type="button" class="wizard-quiet" onClick={this.onWizardBack}>
                  Zurück
                </button>
                <button
                  type="button"
                  class="wizard-skip"
                  onClick={this.onSplashSkip}
                >
                  Später
                </button>
              </div>
            </div>
          </div>
        </div>
        {/* Settings-Fenster (Task 22, docs „Settings-Fenster (Task 22)"):
            modal, imperativ per `hidden` umgeschaltet (kein @State);
            „Schließen“-Button + Escape schließen, Backdrop-Klick
            schließt **nicht** (Task-20-Entscheidung). */}
        <div class="settings-overlay" data-settings hidden>
          <div
            class="settings"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
          >
            {/* Task 28: Header-Row = Drag-Griff + ✕ (schließt wie Footer-Button). */}
            <div
              class="dialog-header"
              onPointerDown={this.onDialogHeaderPointerDown}
            >
              <h2 class="settings-title" id="settings-title">
                Settings
              </h2>
              <button
                type="button"
                class="dialog-close-x"
                aria-label="Schließen"
                onClick={this.onSettingsClose}
              >
                ✕
              </button>
            </div>
            <section class="settings-section">
              <h3 class="settings-section-title">Bibliothek</h3>
              <p class="settings-status" data-settings-status></p>
              <p class="settings-note">
                Der Import ergänzt die Bibliothek; Symbole mit gleichem
                Namen werden überschrieben.
              </p>
              {/* Task 29: ausschließlich die drei Import-/Export-
                  Aktionen; „Bibliothek entfernen" steht abgesetzt in
                  eigener Row (`.settings-actions-remove`). */}
              <div class="settings-actions">
                <button
                  type="button"
                  onClick={() => this.openImportFilePicker()}
                >
                  Datei importieren…
                </button>
                {this.canPickDirectory ? (
                  <button
                    type="button"
                    onClick={() => {
                      void this.chooseDirectory();
                    }}
                  >
                    Verzeichnis…
                  </button>
                ) : null}
                <button
                  type="button"
                  data-library-export
                  ref={(el) => {
                    this.libraryExportBtnEl = el;
                  }}
                  onClick={this.onLibraryExport}
                >
                  Export…
                </button>
              </div>
              <div class="settings-actions-remove">
                <button
                  type="button"
                  onClick={() => {
                    void this.removeLibrary();
                  }}
                >
                  Bibliothek entfernen
                </button>
              </div>
            </section>
            <div class="settings-footer">
              <button type="button" class="settings-close" onClick={this.onSettingsClose}>
                Schließen
              </button>
            </div>
          </div>
        </div>
        {/* Bibliotheks-Fenster (Task 27, File → „Bibliothek…“):
            Titel + Statuszeile, Suchfeld, Liste
            (Zeilen `[data-library-row]`) und Vorschau-SVG; imperativ per
            `hidden` (kein @State). Schließen per Escape + „Schließen“;
            Backdrop-Klick schließt nicht (Task-20-Entscheidung). */}
        <div class="library-overlay" data-library hidden>
          <div
            class="library-window"
            role="dialog"
            aria-modal="true"
            aria-labelledby="library-title"
          >
            {/* Task 28: Header-Row = Drag-Griff + ✕ (schließt wie Footer-Button). */}
            <div
              class="dialog-header"
              onPointerDown={this.onDialogHeaderPointerDown}
            >
              <h2 class="library-title" id="library-title">
                Bibliothek
              </h2>
              <button
                type="button"
                class="dialog-close-x"
                aria-label="Schließen"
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
              placeholder="Suchen…"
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
                onClick={this.onLibraryClose}
              >
                Schließen
              </button>
            </div>
          </div>
        </div>
        {/* Info-Fenster (Task 22, Help → „Info“): kleines Fenster mit
            Projekt-Info; „Schließen“-Button + Escape schließen. */}
        <div class="info-overlay" data-info hidden>
          <div class="info" role="dialog" aria-modal="true" aria-labelledby="info-title">
            {/* Task 28: Header-Row = Drag-Griff + ✕ (schließt wie Footer-Button). */}
            <div
              class="dialog-header"
              onPointerDown={this.onDialogHeaderPointerDown}
            >
              <h2 class="info-title" id="info-title">
                Info
              </h2>
              <button
                type="button"
                class="dialog-close-x"
                aria-label="Schließen"
                onClick={this.onInfoClose}
              >
                ✕
              </button>
            </div>
            <p class="info-text">
              webspice — LTspice-Schematics (.asc) und Symbole (.asy) im Browser:
              Rust-Parser als WASM, reiner SVG-Renderer, Nutzer-Symbolbibliothek
              (IndexedDB).
            </p>
            <div class="info-footer">
              <button type="button" class="info-close" onClick={this.onInfoClose}>
                Schließen
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
