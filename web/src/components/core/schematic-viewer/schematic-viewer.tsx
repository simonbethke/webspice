import { Component, Element, h } from '@stencil/core';
import { Box, contentBox, renderSchematic } from '../../../render/render';
import {
  LibraryMeta,
  StoredSymbol,
  clearLibrary,
  loadLibrary,
} from '../../../symbol-library/idb';
import {
  buildSymbolsMap,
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
  panDelta,
  zoomTarget,
} from './viewport';

/**
 * `window.showDirectoryPicker()` (File System Access API; Chromium —
 * Secure Context). `null`, wenn nicht verfügbar (dann ist der
 * „Verzeichnis…" Button ausgeblendet; der Zip-Weg ist immer verfügbar,
 * docs „Nutzer-Symbolbibliothek (Web)" → „Quellen (Import)").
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
  private box: Box | null = null;
  private k = 1;
  private tx = 0;
  private ty = 0;
  private panning = false;
  private lastClient: Point | null = null;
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
  /** Verstecktes File-Input für den „Zip…" Button (`.zip`). */
  private zipInputEl: HTMLInputElement | null = null;
  /** Start-Prompt-Overlay (Task 20), imperativ per `hidden` umgeschaltet. */
  private promptEl: HTMLElement | null = null;
  /** Rote Fehler-Zeile im Start-Prompt (Import-Fehler, docs „Start-Prompt (Task 20)"). */
  private promptErrorEl: HTMLElement | null = null;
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
      // Start-Prompt (Task 20, docs „Start-Prompt (Task 20)"): nur am
      // App-Start und nur ohne Bibliothek (leere DB → `meta === null`).
      if (this.libraryMeta === null) {
        this.showPrompt();
      }
    } catch (err) {
      // IDB-/I/O-Fehler: bestehendes Fehler-Panel; vorheriger Zustand bleibt.
      this.setError(typeof err === 'string' ? err : String(err));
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
  }

  /**
   * Gemeinsamer Abschluss eines Imports (docs „Bibliotheks-Aktionen"):
   * Volle-Ersatz-Schreibvorgang → Bibliothek neu laden → Statuszeile
   * `Bibliothek: <source> · <n> Symbole`. Fehler (defekte Datei, IDB, I/O):
   * bestehendes Fehler-Panel; der vorherige Zustand (Bibliothek, letztes
   * Rendering) bleibt sichtbar.
   */
  private async finalizeImport(importRun: () => Promise<LibraryMeta>): Promise<void> {
    try {
      const meta = await importRun();
      await this.reloadLibrary();
      this.setError(null);
      // Start-Prompt (Task 20): erfolgreicher Import schließt den Dialog
      // (einziger Ausweg neben „Später").
      this.hidePrompt();
      this.setStatus(`Bibliothek: ${meta.source} · ${meta.parsed} Symbole` + this.resolutionTail());
    } catch (err) {
      // Kein harter Fehlerzustand für den Viewer (docs „Import-Semantik").
      const message = typeof err === 'string' ? err : String(err);
      this.setError(message);
      // Start-Prompt (Task 20): Prompt bleibt offen + rote Fehler-Zeile
      // im Dialog (neben „Später"); Nutzer kann erneut wählen.
      if (this.promptEl !== null && !this.promptEl.hidden) {
        this.setPromptError(message);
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
   * wenn keine importiert.
   */
  private libraryTail(): string {
    const meta = this.libraryMeta;
    if (meta === null) return 'keine Symbol-Bibliothek';
    return `Bibliothek: ${meta.source} · ${meta.parsed} Symbole`;
  }

  /** „Zip…" Button: öffnet das versteckte `.zip`-File-Input. */
  private openZipPicker(): void {
    this.zipInputEl?.click();
  }

  /** „Zip…": `.zip` via verstecktem File-Input (docs „Quellen (Import)"). */
  private onZipChange = (ev: Event): void => {
    const input = ev.target as HTMLInputElement;
    const file =
      input.files !== null && input.files.length > 0 ? input.files[0] : null;
    input.value = '';
    if (file !== null) {
      void this.finalizeImport(() => importFromZip(file));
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
    this.promptEl = root.querySelector('[data-prompt]');
    this.promptErrorEl = root.querySelector('[data-prompt-error]');
    void this.startLibrary();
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

  /** Start-Prompt (Task 20) einblenden; zuvor gezeigte Fehler-Zeile löschen. */
  private showPrompt(): void {
    if (this.promptEl !== null) {
      this.promptEl.hidden = false;
    }
    this.setPromptError(null);
  }

  /** Start-Prompt (Task 20) ausblenden (Erfolg oder „Später"); Fehler-Zeile löschen. */
  private hidePrompt(): void {
    if (this.promptEl !== null) {
      this.promptEl.hidden = true;
    }
    this.setPromptError(null);
  }

  /** Rote Fehler-Zeile im Start-Prompt (Task 20); `null` = ausblenden. */
  private setPromptError(message: string | null): void {
    if (this.promptErrorEl !== null) {
      this.promptErrorEl.hidden = message === null;
      this.promptErrorEl.textContent = message !== null ? message : '';
    }
  }

  /**
   * „Später" (Task 20, docs „Start-Prompt (Task 20)"): Dialog ausblenden.
   * Session-only — kein IDB-Schreibzugriff, kein Flag: nächster App-Start
   * mit leerer DB zeigt den Prompt erneut.
   */
  private onPromptSkip = (): void => {
    this.hidePrompt();
  };

  /** Laufenden Pan beenden: `panning`-Klasse entfernen, Zustand leeren. */
  private endPan(): void {
    if (!this.panning) return;
    this.panning = false;
    this.lastClient = null;
    const svg = this.svgEl;
    if (svg !== null) svg.classList.remove('panning');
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

  private onPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 || this.svgEl === null || this.panning) return;
    // Docs „Verhalten" → Pan/Zoom (Task 19): freies Drag-Pan für
    // Maus/Stift/Touch mit der primären Button — die Space-Taste
    // (Task-17-Gating) ist entfallen.
    ev.preventDefault();
    this.panning = true;
    this.lastClient = { x: ev.clientX, y: ev.clientY };
    const svg = this.svgEl;
    svg.classList.add('panning');
    if (typeof svg.setPointerCapture === 'function') {
      try {
        svg.setPointerCapture(ev.pointerId);
      } catch (_err) {
        // setPointerCapture nicht verfügbar → Drag läuft trotzdem.
      }
    }
  };

  private onPointerMove = (ev: PointerEvent): void => {
    if (!this.panning || this.lastClient === null || this.svgEl === null) {
      return;
    }
    // 1:1 mit der Maus bei JEDEM Zoom-Faktor (Task 17): der Transform
    // hängt am `<g class="viewport">`, also ist die CTM des SVG-Roots
    // rein (nur viewBox→Screen). Δt in viewBox-Einheiten = Δclient / S,
    // unabhängig von k (`panDelta` in `viewport.ts`).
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
    this.endPan();
    if (
      this.svgEl !== null &&
      typeof this.svgEl.hasPointerCapture === 'function' &&
      this.svgEl.hasPointerCapture(ev.pointerId)
    ) {
      this.svgEl.releasePointerCapture(ev.pointerId);
    }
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
        <div class="toolbar">
          <label class="file-picker">
            .asc laden:
            <input type="file" accept=".asc" onChange={this.onFileChange} />
          </label>
          <label class="file-picker">
            .asy laden:
            <input type="file" accept=".asy" onChange={this.onFileChange} />
          </label>
          <span class="hint">oder hierher ziehen (.asc / .asy)</span>
          <span class="library">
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
            <button type="button" onClick={() => this.openZipPicker()}>
              Zip…
            </button>
            <input
              type="file"
              accept=".zip"
              hidden
              ref={(el) => {
                this.zipInputEl = el;
              }}
              onChange={this.onZipChange}
            />
            <button
              type="button"
              onClick={() => {
                void this.removeLibrary();
              }}
            >
              Bibliothek entfernen
            </button>
          </span>
          <div class="zoom">
            <button type="button" title="Hineinzoomen" onClick={() => this.zoomCenter(1.25)}>
              +
            </button>
            <button type="button" title="Herauszoomen" onClick={() => this.zoomCenter(1 / 1.25)}>
              −
            </button>
            <button type="button" title="1:1" onClick={() => this.resetView(1)}>
              1:1
            </button>
            <button type="button" title="Fit" onClick={() => this.fitView()}>
              Fit
            </button>
          </div>
        </div>
        <div class="status" hidden>
          Bereit — .asc-Schematic oder .asy-Symbol per Picker oder hierher ziehen.
        </div>
        <div class="error-panel" hidden></div>
        <div class="canvas" onDragOver={this.onDragOver} onDrop={this.onDrop}>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 100 100"
            preserveAspectRatio="xMidYMid meet"
            onPointerDown={this.onPointerDown}
            onPointerMove={this.onPointerMove}
            onPointerUp={this.onPointerUp}
            onWheel={this.onWheel}
          ></svg>
        </div>
        {/* Start-Prompt (Task 20): nur am App-Start ohne Bibliothek sichtbar —
            imperativ via `data-prompt`-Ref umgeschaltet (kein @State). */}
        <div class="prompt-overlay" data-prompt hidden>
          <div
            class="prompt"
            role="dialog"
            aria-modal="true"
            aria-labelledby="prompt-title"
          >
            <h2 class="prompt-title" id="prompt-title">
              Keine Symbol-Bibliothek geladen
            </h2>
            <p class="prompt-text">
              Noch keine .asy-Symbole importiert — .asc-Schematics sehen
              ohne Bibliothek nur Platzhalter-Boxen. Jetzt importieren:
            </p>
            <div class="prompt-actions">
              {this.canPickDirectory ? (
                <button
                  type="button"
                  class="prompt-primary"
                  onClick={() => {
                    void this.chooseDirectory();
                  }}
                >
                  Verzeichnis öffnen
                </button>
              ) : null}
              <button type="button" onClick={() => this.openZipPicker()}>
                Zip bereitstellen
              </button>
            </div>
            <div class="prompt-footer">
              <span class="prompt-error" data-prompt-error hidden></span>
              <button type="button" class="prompt-skip" onClick={this.onPromptSkip}>
                Später
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
