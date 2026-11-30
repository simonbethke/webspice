/**
 * Spezifikation für <schematic-viewer> — Task 17 (Pan 1:1) + Task 19
 * (freies Drag ohne Space-Gating) + Task 25 (Start-Erlebnis: Splash +
 * Setup-Wizard + No-File; löst Task 23 ab) + Task 21 (2-Finger-Pinch-Zoom
 * auf Touch) + Task 22 (Menüleiste + Settings-Fenster), zugehörig
 * zu `schematic-viewer.tsx`.
 *
 * Abgedeckte Required-Test-Cases (docs „Required test cases"):
 * - Freier Pan-Start/Ende: Button 0 (Maus/Stift/Touch) startet den Pan
 *   ohne Space, Buttons 1/2 nicht, `pointerup` beendet ihn;
 * - 1:1-Pann: 100 px Drag ⇒ Δt = 50 (k=2, S=2) bzw. Δt = 100 (S=1)
 *   (jeweils ohne Space);
 * - Zoom-Ziel: Anker fix (k 1→2→4, `zoomTarget`), Clamping bei k 0.1/50;
 * - Start-Erlebnis (Task 25): Splash zeigt am App-Start **immer** auf
 *   (Hero `splash/splash.png`, Name „webspice" + Claim, „Schematic
 *   öffnen"/„Bibliothek einrichten"/„Später"); Setup-Wizard darüber,
 *   wenn keine Bibliothek (3 Schritte; „Import starten" erst mit
 *   gewählter Quelle; Zip-Choice startet sofort; Erfolg → Auto-Close
 *   nach ~1,2 s; Fehler → Schritt-3-Fehler-Zeile + Haupt-Fehler-Panel);
 *   „Später" beendet das Erlebnis (session-only); No-File-Wasserzeichen
 *   „keine Datei geladen" offen, sobald das Erlebnis zu ist und keine
 *   Schematic geladen; Picker-Abort (Schritt 2) ohne Fehler; kein
 *   Auto-Reopen nach „Bibliothek entfernen" (Setup-Button wird wieder
 *   sichtbar); „Schematic öffnen" klickt das versteckte `.asc`-Input;
 * - Menüleiste + Settings (Task 22, Task 29): Titel-Klick toggelt
 *   das Menü,
 *   Klick außerhalb (.canvas) und Escape schließen; „Open…"/
 *   „Open Symbol…“ klicken das versteckte `.asc`/`.asy`-Input;
 *   „Settings…“ öffnet das Settings-Fenster (Status inkl. Importdatum
 *   bzw. `keine Symbol-Bibliothek`), Escape/„Schließen“ schließen —
 *   Backdrop-Klick nicht; „Datei importieren…“ (`.zip`/`.json`,
 *   Routing per Dateiendung)/„Verzeichnis…“/„Bibliothek entfernen“
 *   (abgesetzte Row) fahren die bestehenden Import-/Cache-Pfade;
 *   Help → „Info“ öffnet/schließt das Info-Fenster.
  * - Dialog-Header (Task 28): alle 4 Dialoge (Settings, Bibliothek,
  *   Info, Wizard) haben eine `.dialog-header` (Titel + ✕
  *   `aria-label="Schließen"`); ✕ **und** Footer-„Schließen“ schließen
  *   (Wizard-✕ lässt das Splash offen); Drag über den Header (Button 0,
  *   nicht auf ✕) verschiebt die Karte per `translate3d` (clamp an die
  *   Overlay-Grenzen, zweiter Drag setzt fort), `pointercancel` beendet,
  *   Offset-Reset beim Schließen (Reopen → zentriert); Splash ohne
  *   Header/✕ (fix zentriert).
  * - Plan-Grid (Task 30): das Grid-`<rect>` deckt die gesamte
  *   sichtbare Canvas-Fläche — gestubbeltes `getBoundingClientRect()`:
  *   Hochkant-Element (300×500, vb 100×100, k=1, t=0) → h ≈ 250,
  *   y ≈ −75 (Letterbox, statt 150/−25); jsdom-0×0 → Fallback
  *   150×150 (altes Verhalten); `window`-resize nach Größen-Stub-
  *   Wechsel (500×300) → w ≈ 250, h ≈ 150.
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
  mergeLibrary,
  loadLibrary,
} from '../../../symbol-library/idb';
import * as wasmApi from '../../../wasm';
import { SchematicViewer } from './schematic-viewer';

/** Zustand + private Handler des <schematic-viewer> (Task 17/19/21). */
interface Viewer {
  k: number;
  tx: number;
  ty: number;
  panning: boolean;
  lastClient: { x: number; y: number } | null;
  pinchState: { prevMid: { x: number; y: number }; dist: number; k: number } | null;
  viewportEl: SVGElement | null;
  onPointerDown: (ev: PointerEvent) => void;
  onPointerMove: (ev: PointerEvent) => void;
  onPointerUp: (ev: PointerEvent) => void;
  onPointerCancel: (ev: PointerEvent) => void;
  zoomAt: (c: { x: number; y: number }, factor: number) => void;
  /** Task 30: Plan-Grid (private Fields/Methoden, hier getippt). */
  svgEl: SVGSVGElement | null;
  gridRectEl: SVGRectElement | null;
  installPlanGrid: () => void;
  applyGridRect: () => void;
  onWindowResize: () => void;
}

/** `rootInstance` auf den Viewer-Zustand tippen (kein `any`). */
function viewer(page: SpecPage): Viewer {
  return page.rootInstance as unknown as Viewer;
}

/** Das <svg> der Komponente (im Shadow-Root). */
function svgOf(page: SpecPage): SVGSVGElement {
  return page.root.shadowRoot!.querySelector('svg')!;
}

/** Pointer-Ereignis fälschen (Minimales: `onPointerDown/Move/Up/Cancel` lesen nur diese Felder). */
function pointer(opts: {
  pointerType?: string;
  button?: number;
  clientX?: number;
  clientY?: number;
  pointerId?: number;
}): PointerEvent {
  const preventDefault = (): void => {};
  return {
    pointerType: opts.pointerType ?? 'mouse',
    button: opts.button ?? 0,
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    pointerId: opts.pointerId ?? 1,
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
 * Task 21: Pinch-Zoom (Touch) (docs „Verhalten" → Pinch-Zoom, „Required
 * test cases" → „Ab Task 21")
 *
 * Synthetische `pointerType: 'touch'`-Events mit stabilen `pointerId`s
 * (1, 2[, 3]). CTM-Stub `S = 2` (inkl. `inverse()`, weil
 * `clientToViewBox` die Inverse braucht — der Task-17-Stub ohne
 * `inverse()` reichte nur für den reinen Pan-Pfad). `viewportEl` erhält
 * hier ein Fake-Element (die Komponente rendert im Test kein Schematic),
 * damit `applyTransform()` die `transform`-Attribute sichtbar schreibt.
 * ==================================================================== */

/** `clientToViewBox` liest nur die numerischen Felder der Inversen — dort ist die Methode nicht nötig. */
type CtmInverse = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};

type PinchCtm = CtmInverse & { inverse: () => CtmInverse };

/** CTM `S` (Client-Pixel pro viewBox-Einheit) inklusive funktionierender `inverse()`. */
function stubCtm(svg: SVGSVGElement, s: number): void {
  const ctm: PinchCtm = {
    a: s,
    b: 0,
    c: 0,
    d: s,
    e: 0,
    f: 0,
    inverse: () => ({ a: 1 / s, b: 0, c: 0, d: 1 / s, e: 0, f: 0 }),
  };
  (svg as unknown as { getScreenCTM: () => unknown }).getScreenCTM = () =>
    ctm;
}

/** Minimal-Fake für `viewportEl` — sammelt die letzten `setAttribute`-Aufrufe. */
function fakeViewportEl(): {
  el: SVGElement;
  attrs: Map<string, string>;
} {
  const attrs = new Map<string, string>();
  const el = {
    setAttribute(name: string, value: string): void {
      attrs.set(name, value);
    },
    getAttribute(name: string): string | null {
      return attrs.get(name) ?? null;
    },
  } as unknown as SVGElement;
  return { el, attrs };
}

describe('<schematic-viewer> Task 21: Pinch-Zoom (Touch)', () => {
  it('(a) Distanz 100→200 (Mittelpunkt fix) ⇒ k ×2, transform aktualisiert', async () => {
    const p = await page();
    const v = viewer(p);
    const vp = fakeViewportEl();
    v.viewportEl = vp.el;
    stubCtm(svgOf(p), 2);

    v.k = 1;
    v.tx = 0;
    v.ty = 0;
    // Finger A (id 1) + B (id 2): Start-Distanz 100 px, Mittelpunkt (50,0) px
    // = (25,0) in viewBox-Einheiten (S = 2).
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    expect(v.pinchState).not.toBeNull();
    expect(v.pinchState!.dist).toBe(100);
    expect(v.pinchState!.k).toBe(1);

    // Beide Finger so verschieben, dass der Mittelpunkts-Versatz 0 bleibt:
    // A → (−50,0), B → (150,0) ⇒ Distanz 200, Mittelpunkt (50,0).
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: -50, clientY: 0 }));
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 2, clientX: 150, clientY: 0 }));

    // k=1 → 2 (Distanz 100→200). Anker-Invariante (mid,0)=(25,0):
    // (25 − 0)/1 = 25 = (25 − (−25))/2 ⇒ tx = −25.
    expect(v.k).toBeCloseTo(2, 10);
    expect(v.tx).toBeCloseTo(-25, 10);
    expect(v.ty).toBeCloseTo(0, 10);
    // `applyTransform` hat die neue `transform` auf dem Viewport-<g>
    // geschrieben (Docs-Case: „transform aktualisiert").
    expect(vp.attrs.get('transform')).toBe('translate(-25 0) scale(2)');
  });

  it('(b) nur Mittelpunkts-Verschiebung (Distanz konstant) ⇒ k stabil, 1:1-Pan', async () => {
    const p = await page();
    const v = viewer(p);
    stubCtm(svgOf(p), 2);

    v.k = 2;
    v.tx = 0;
    v.ty = 0;
    // A @(20,0), B @(100,0) ⇒ Distanz 80 px, Mittelpunkt (60,0) px = (30,0) vb.
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 20, clientY: 0 }));
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));

    // Ganzes Paar 10 px nach rechts (Distanz 80 bleibt): A → (30,0), B → (110,0).
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: 30, clientY: 0 }));
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 2, clientX: 110, clientY: 0 }));

    // k unverändert (Distanz-Verhältnis 1), Translation = Mittelpunkts-Delta
    // (10 px / S=2) = 5 vb-Einheiten.
    expect(v.k).toBeCloseTo(2, 10);
    expect(v.tx).toBeCloseTo(5, 10);
    expect(v.ty).toBeCloseTo(0, 10);
  });

  it('(c) Finger weg (pointerup) ⇒ Pinch endet, verbleibender Finger pannet weiter', async () => {
    const p = await page();
    const v = viewer(p);
    stubCtm(svgOf(p), 2);

    v.k = 2;
    v.tx = 0;
    v.ty = 0;
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    // A → (−10,0): Distanz 100→110 ⇒ k = 2·1.1 = 2.2, tx = −5 (Anker-Math).
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: -10, clientY: 0 }));
    expect(v.k).toBeCloseTo(2.2, 10);
    expect(v.tx).toBeCloseTo(-5, 10);

    // B hebt ab ⇒ Pinch endet; A bleibt (lastClient = A's Position (−10,0)).
    v.onPointerUp(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    expect(v.pinchState).toBeNull();

    // A wandert weiter: 10 px / S=2 = 5 vb ⇒ tx = −10; k bleibt 2.2.
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: -20, clientY: 0 }));
    expect(v.k).toBeCloseTo(2.2, 10);
    expect(v.tx).toBeCloseTo(-10, 10);
  });

  it('(d) pointercancel beider Finger ⇒ sauberer Endzustand, `panning`-Klasse weg', async () => {
    const p = await page();
    const v = viewer(p);
    const svg = svgOf(p);
    stubCtm(svg, 2);

    v.k = 1;
    v.tx = 0;
    v.ty = 0;
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 2, clientX: 140, clientY: 0 }));

    v.onPointerCancel(pointer({ pointerType: 'touch', pointerId: 2, clientX: 140, clientY: 0 }));
    v.onPointerCancel(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));

    expect(v.panning).toBe(false);
    expect(v.lastClient).toBeNull();
    expect(v.pinchState).toBeNull();
    expect(svg.classList.contains('panning')).toBe(false);
    // Gestus ist vorbei: weiter gesendete Moves des früheren Fingers
    // ändern nichts mehr.
    const kAfter = v.k;
    const txAfter = v.tx;
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: 10, clientY: 10 }));
    expect(v.k).toBe(kAfter);
    expect(v.tx).toBe(txAfter);
  });

  it('(e) dritter pointerdown ändert nichts — die ersten beiden bleiben der Gestus', async () => {
    const p = await page();
    const v = viewer(p);
    stubCtm(svgOf(p), 2);

    v.k = 1;
    v.tx = 0;
    v.ty = 0;
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 2, clientX: 100, clientY: 0 }));
    const kRef = v.k;
    const txRef = v.tx;

    // Dritter Finger (id 3) wird ignoriert (kein Abort, kein NaN):
    v.onPointerDown(pointer({ pointerType: 'touch', pointerId: 3, clientX: 500, clientY: 500 }));
    expect(v.k).toBe(kRef);
    expect(v.tx).toBe(txRef);
    // Ein Move des ignorierten Fingers ändert ebenfalls nichts.
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 3, clientX: 520, clientY: 520 }));
    expect(v.k).toBe(kRef);
    expect(v.tx).toBe(txRef);
    // Die ersten beiden Pointer bleiben der laufende Gestus:
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0 }));
    v.onPointerMove(pointer({ pointerType: 'touch', pointerId: 2, clientX: 200, clientY: 0 }));
    expect(Number.isFinite(v.k)).toBe(true);
    expect(Number.isFinite(v.tx)).toBe(true);
  });
});

/* ==================================================================== *
 * Task 25: Start-Erlebnis (Splash + Setup-Wizard + No-File, docs
 * „Start-Erlebnis (Task 25)")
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
 * Task-25-Test-Hilfen (Start-Erlebnis; lösen die Task-23-Hilfen ab,
 * gleiche Infrastruktur)
 * ------------------------------------------------------------------ */

/** Microtask-/Macrotask-Warteschlange durchspülen (Fake-IDB: `setTimeout(0)`-Commit). */
const flush = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Shadow-Root der Komponente. */
function shadowOf(p: SpecPage): ShadowRoot {
  return p.root.shadowRoot!;
}

/** Splash-Screen-Overlay (Task 25, `data-splash`). */
function splashOf(p: SpecPage): HTMLElement {
  return shadowOf(p).querySelector<HTMLElement>('[data-splash]')!;
}

/** „Bibliothek einrichten" (Splash, Task 25, `[data-splash-setup]`). */
function setupBtnOf(p: SpecPage): HTMLButtonElement {
  const el = splashOf(p).querySelector<HTMLButtonElement>('[data-splash-setup]');
  if (el === null) {
    throw new Error('„Bibliothek einrichten"-Button (`data-splash-setup`) nicht gefunden');
  }
  return el;
}

/** Setup-Wizard-Overlay (Task 25, `[data-wizard]`). */
function wizardOf(p: SpecPage): HTMLElement {
  const el = shadowOf(p).querySelector<HTMLElement>('[data-wizard]');
  if (el === null) throw new Error('Wizard-Overlay (`data-wizard`) nicht gefunden');
  return el;
}

/** Wizard-Schritt 1/2/3 (Task 25, `[data-wizard-step]`). */
function wizardStepOf(p: SpecPage, step: 1 | 2 | 3): HTMLElement {
  const el = wizardOf(p).querySelector<HTMLElement>(`[data-wizard-step="${step}"]`);
  if (el === null) throw new Error(`Wizard-Schritt ${step} nicht gefunden`);
  return el;
}

/** Wizard-Zip-File-Input (Task 25, `[data-wizard-zip]`; separat von Settings). */
function wizardZipInputOf(p: SpecPage): HTMLInputElement {
  const el = shadowOf(p).querySelector<HTMLInputElement>('input[data-wizard-zip]');
  if (el === null) throw new Error('Wizard-Zip-Input (`input[data-wizard-zip]`) nicht gefunden');
  return el;
}

/**
 * Quell-Anzeige-Zeilen des Wizards (Task 26, `data-wizard-source`):
 * eine unter Schritt 2, eine als erste Zeile von Schritt 3.
 */
function wizardSourceLinesOf(p: SpecPage): HTMLElement[] {
  return Array.from(wizardOf(p).querySelectorAll<HTMLElement>('[data-wizard-source]'));
}

/** Wizard-Throbber (Task 26, `data-wizard-throbber`; drei Punkte). */
function wizardThrobberOf(p: SpecPage): HTMLElement {
  const el = wizardOf(p).querySelector<HTMLElement>('[data-wizard-throbber]');
  if (el === null) throw new Error('Wizard-Throbber (`data-wizard-throbber`) nicht gefunden');
  return el;
}

/** „Fertig"-Footer (Task 26, `data-wizard-foot-ok`; nur bei Erfolg sichtbar). */
function wizardFootOkOf(p: SpecPage): HTMLElement {
  const el = wizardOf(p).querySelector<HTMLElement>('[data-wizard-foot-ok]');
  if (el === null) throw new Error('„Fertig"-Footer (`data-wizard-foot-ok`) nicht gefunden');
  return el;
}

/** Wizard-Fehler-Footer (Task 25, `data-wizard-foot3`; nur bei Fehler sichtbar). */
function wizardFoot3Of(p: SpecPage): HTMLElement {
  const el = wizardStepOf(p, 3).querySelector<HTMLElement>('[data-wizard-foot3]');
  if (el === null) throw new Error('Wizard-Fehler-Footer (`data-wizard-foot3`) nicht gefunden');
  return el;
}

/** No-File-Wasserzeichen (Task 25, `.no-file`). */
function noFileOf(p: SpecPage): HTMLElement {
  const el = shadowOf(p).querySelector<HTMLElement>('.no-file');
  if (el === null) throw new Error('No-File-Wasserzeichen (`.no-file`) nicht gefunden');
  return el;
}

/** Statuszeile (`.status`) — wird imperativ befüllt. */
function statusOf(p: SpecPage): HTMLElement {
  return shadowOf(p).querySelector<HTMLElement>('.status')!;
}

/** Haupt-Fehler-Panel (`.error-panel`) — bleibt bei Splash-Fehlern zusätzlich sichtbar. */
function errorPanelOf(p: SpecPage): HTMLElement {
  return shadowOf(p).querySelector<HTMLElement>('.error-panel')!;
}

/** Button exakt nach Label suchen (Splash-, Menü- und Settings-Buttons leben gemeinsam). */
function buttonByLabel(p: SpecPage, label: string): HTMLButtonElement {
  const buttons = Array.from(shadowOf(p).querySelectorAll('button'));
  const found = buttons.find((b) => b.textContent?.trim() === label);
  if (found === undefined) {
    throw new Error(`Button „${label}“ nicht gefunden`);
  }
  return found as HTMLButtonElement;
}

/**
 * Verstecktes Datei-Import-Input der **Settings** (Task 29,
 * `input[data-import-file-input]`, `accept=".zip,.json"`; der
 * Setup-Wizard hat seinen eigenen mit `data-wizard-zip` →
 * `wizardZipInputOf`).
 */
function importFileInputOf(p: SpecPage): HTMLInputElement {
  const el = shadowOf(p).querySelector<HTMLInputElement>('input[data-import-file-input]');
  if (el === null) throw new Error('Datei-Import-Input (`input[data-import-file-input]`) nicht gefunden');
  return el;
}

/** Ref `ascInputEl` des Viewers (Wire-Check: „Schematic öffnen" → Input). */
function ascInputRef(p: SpecPage): HTMLInputElement | null {
  return (p.rootInstance as unknown as { ascInputEl: HTMLInputElement | null }).ascInputEl;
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

describe('<schematic-viewer> Task 25: Start-Erlebnis (Splash + Setup-Wizard + No-File)', () => {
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

  it('leere Bibliotheks-DB → Splash **und** Wizard sichtbar (Schritt 1); Titel/Claim/Hero-Image, Buttons; Status `keine Symbol-Bibliothek`; Haupt-Fehler-Panel + Wasserzeichen aus (Test (a))', async () => {
    const p = await page();
    await flush();
    const splash = splashOf(p);
    // `showSplash()`: Overlay ist nicht mehr `hidden` (Task 25: Splash
    // zeigt am App-Start **immer** auf, auch mit vorbestückter DB).
    expect(splash.hidden).toBe(false);
    // A11y (docs „Start-Erlebnis (Task 25)"): `role="dialog"` +
    // `aria-modal` + `aria-labelledby` auf die App-Headline.
    const card = splash.querySelector<HTMLElement>('.splash');
    expect(card !== null).toBe(true);
    if (card !== null) {
      expect(card.getAttribute('role')).toBe('dialog');
      expect(card.getAttribute('aria-modal')).toBe('true');
      expect(card.getAttribute('aria-labelledby')).toBe('splash-title');
    }
    // App-Identität: Name „webspice" + Claim; Hero-Strip zeigt das
    // `splash/splash.png` (2:1, `object-fit:cover`).
    expect(splash.querySelector('.splash-title')?.textContent?.trim()).toBe('webspice');
    expect(splash.querySelector('.splash-claim')?.textContent).toMatch(/LTspice-Schematics im Browser/);
    const hero = splash.querySelector<HTMLElement>('.splash-hero');
    expect(hero !== null).toBe(true);
    if (hero !== null) {
      expect(hero.hidden).toBe(false);
      expect(hero.querySelector('.splash-hero-img')?.getAttribute('src')).toBe('splash/splash.png');
    }
    // Primäre CTA + Setup-Button (leere DB → sichtbar) + „Später" (Fußzeile).
    expect(buttonIn(splash, 'Schematic öffnen')).toBeInstanceOf(HTMLButtonElement);
    expect(setupBtnOf(p).hidden).toBe(false);
    expect(buttonIn(splash, 'Später')).toBeInstanceOf(HTMLButtonElement);
    expect(statusOf(p).hidden).toBe(false);
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(noFileOf(p).hidden).toBe(true);
    // Setup-Wizard liegt über dem Splash (Schritt 1, „Weiter" primär):
    // imperativ per `hidden` + `renderWizard()` (kein `@State`).
    const wizard = wizardOf(p);
    expect(wizard.hidden).toBe(false);
    expect(wizard.querySelector('.wizard')?.getAttribute('role')).toBe('dialog');
    expect(wizard.querySelector('.wizard')?.getAttribute('aria-labelledby')).toBe('wizard-title');
    expect(wizard.querySelector('.wizard-title')?.textContent?.trim()).toBe('Bibliothek einrichten');
    expect(wizardStepOf(p, 1).hidden).toBe(false);
    expect(wizardStepOf(p, 2).hidden).toBe(true);
    expect(wizardStepOf(p, 3).hidden).toBe(true);
    expect(buttonIn(wizardStepOf(p, 1), 'Später')).toBeInstanceOf(HTMLButtonElement);
    expect(buttonIn(wizardStepOf(p, 1), 'Weiter')).toBeInstanceOf(HTMLButtonElement);
  });

  it('„Später" (Splash-Fußzeile) → Splash **und** Wizard `hidden`; No-File-Wasserzeichen sichtbar; kein IDB-Schreibzugriff (Test (b))', async () => {
    const p = await page();
    await flush();
    expect(splashOf(p).hidden).toBe(false);
    expect(wizardOf(p).hidden).toBe(false);
    buttonIn(splashOf(p), 'Später').click();
    await flush();
    // „Später" beendet das Start-Erlebnis: Splash **und** Wizard
    // schließen zusammen (docs „Start-Erlebnis (Task 25)"), und das
    // No-File-Wasserzeichen kommt auf (keine Schematic geladen).
    expect(splashOf(p).hidden).toBe(true);
    expect(wizardOf(p).hidden).toBe(true);
    expect(noFileOf(p).hidden).toBe(false);
    expect(noFileOf(p).textContent?.trim()).toBe('keine Datei geladen');
    // Statuszeile + Toolbar bleiben unverändert (Viewer arbeitet weiter
    // im leeren-Bibliotheks-Zustand).
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    expect(buttonByLabel(p, 'Bibliothek entfernen')).toBeInstanceOf(HTMLButtonElement);
    expect(buttonByLabel(p, 'Datei importieren…')).toBeInstanceOf(HTMLButtonElement);
    // Skip ist session-only: kein IDB-Zustand (noch `meta === null`).
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
  });

  it('„Weiter" (Schritt 1) → Schritt 2 (Verzeichnis-/Zip-Buttons, „Import starten" disabled); „Zurück" → Schritt 1 (Test (c))', async () => {
    const p = await page();
    await flush();
    expect(wizardStepOf(p, 1).hidden).toBe(false);
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    // Schritt 2: Quelle wählen (Shim installiert → „Verzeichnis wählen…"
    // sichtbar); „Import starten" erst mit gewählter Quelle aktiv.
    expect(wizardStepOf(p, 1).hidden).toBe(true);
    const step2 = wizardStepOf(p, 2);
    expect(step2.hidden).toBe(false);
    expect(wizardStepOf(p, 3).hidden).toBe(true);
    expect(buttonIn(step2, 'Verzeichnis wählen…')).toBeInstanceOf(HTMLButtonElement);
    expect(buttonIn(step2, 'Zip-Datei wählen…')).toBeInstanceOf(HTMLButtonElement);
    expect(buttonIn(step2, 'Zurück')).toBeInstanceOf(HTMLButtonElement);
    const start = step2.querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) {
      expect(start.textContent?.trim()).toBe('Import starten');
      expect(start.disabled).toBe(true);
    }
    // „Zurück" → Schritt 1 (Wizard bleibt offen, Quelle ungewählt).
    buttonIn(step2, 'Zurück').click();
    await flush();
    expect(wizardStepOf(p, 1).hidden).toBe(false);
    expect(wizardStepOf(p, 2).hidden).toBe(true);
    expect(wizardOf(p).hidden).toBe(false);
  });

  it('Verzeichnis-Pick → „Import starten" → Pending (Throbber) → Erfolg `aus mylib` + „Fertig": ' +
     'nur Wizard schließt (Splash bleibt); kein Auto-Close; Status `Bibliothek: mylib · 2 Symbole`, IDB besetzt (Test (d))', async () => {
    currentPicker = dirHandle('mylib', [
      fileHandle('diode.asy', 'DIODE'),
      fileHandle('res.asy', 'RES'),
    ]);
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    const step2 = wizardStepOf(p, 2);
    // Vor der Wahl: Platzhalter in **beiden** Quell-Zeilen (Test (1)).
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Noch keine Quelle gewählt')
    ).toBe(true);
    buttonIn(step2, 'Verzeichnis wählen…').click();
    await flush();
    // Quelle gewählt → „Import starten" aktiv; Quell-Anzeige `Quelle: mylib`.
    const start = step2.querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(false);
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Quelle: mylib')
    ).toBe(true);
    // Throbber vor dem Import (Schritt 2) inaktiv.
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    start?.click();
    // Task 26: Pending-Zustand **synchron** sichtbar (vor Auflösung des
    // Imports): Schritt 3 + „Import läuft…" + Throbber aktiv.
    const step3 = wizardStepOf(p, 3);
    expect(step3.hidden).toBe(false);
    const status = step3.querySelector<HTMLElement>('[data-wizard-status]');
    expect(status !== null).toBe(true);
    if (status !== null) expect(status.textContent).toBe('Import läuft…');
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(true);
    expect(wizardFootOkOf(p).hidden).toBe(true);
    await flush();
    // Schritt 3: Erfolg (Source = Verzeichnisname, docs
    // „Start-Erlebnis (Task 25)"); keine Fehler-Zeile, kein
    // Fehler-Footer; Throbber inaktiv (Ergebnis vorhanden);
    // Haupt-Fehler-Panel aus.
    expect(step3.hidden).toBe(false);
    if (status !== null) expect(status.textContent).toBe('Erfolgreich: 2 Symbole aus mylib');
    expect(wizardFoot3Of(p).hidden).toBe(true);
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    expect(errorPanelOf(p).hidden).toBe(true);
    // „Fertig"-Footer sichtbar (primärer CTA-Button)…
    const footOk = wizardFootOkOf(p);
    expect(footOk.hidden).toBe(false);
    const fertig = footOk.querySelector<HTMLButtonElement>('[data-wizard-cta]');
    expect(fertig !== null).toBe(true);
    if (fertig !== null) {
      expect(fertig.classList.contains('wizard-primary')).toBe(true);
      expect(fertig.textContent?.trim()).toBe('Fertig');
    }
    // **Kein Auto-Close** (Task 26; Task-25-`setTimeout` 1,2 s entfernt):
    // nach > 1,2 s sind Splash **und** Wizard (Schritt 3) noch sichtbar.
    await flush(1500);
    expect(splashOf(p).hidden).toBe(false);
    expect(wizardOf(p).hidden).toBe(false);
    expect(step3.hidden).toBe(false);
    // „Fertig" schließt **nur** den Wizard (Splash bleibt sichtbar);
    // Wasserzeichen bleibt weg (Splash noch offen); „Bibliothek einrichten"
    // ist ausgeblendet (`syncSetupButton`, `libraryMeta !== null`).
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).hidden).toBe(true);
    expect(splashOf(p).hidden).toBe(false);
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
        schemaVersion: 1,
      })
    );
  });

  it('Wizard-Zip (defekt) → Schritt-3-Fehler-Zeile + Haupt-Fehler-Panel; Wizard bleibt offen (Schritt 3); „Zurück" → Schritt 2 (Test (e))', async () => {
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    const step2 = wizardStepOf(p, 2);
    // „Zip-Datei wählen…" klickt den **Wizard-eigenen** Zip-Input
    // (`data-wizard-zip`; separat vom Settings-Input).
    const input = wizardZipInputOf(p);
    const spy = jest.spyOn(input, 'click').mockImplementation((): void => {});
    buttonIn(step2, 'Zip-Datei wählen…').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    // Nutzerwahl simulieren: `files` setzen + `change`-Ereignis →
    // Import startet **sofort** (keine „Import starten"-Aktion).
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('defekt.zip', 'keine zip-bytes')],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // Schritt 3: rote Fehler-Zeile + „Zurück"/„Später" (Fehler-Footer);
    // Status-Zeile leer; Haupt-Fehler-Panel **ebenfalls** sichtbar;
    // Splash + Wizard bleiben offen.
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
      expect(buttonIn(foot3, 'Zurück')).toBeInstanceOf(HTMLButtonElement);
      expect(buttonIn(foot3, 'Später')).toBeInstanceOf(HTMLButtonElement);
    }
    // Task 26: Throbber inaktiv (Ergebnis vorhanden); „Fertig"-Footer
    // ist im Fehlerfall **nicht** sichtbar (dort bleibt [Zurück | Später]).
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    expect(wizardFootOkOf(p).hidden).toBe(true);
    expect(errorPanelOf(p).hidden).toBe(false);
    expect(errorPanelOf(p).textContent).toMatch(/defekte Zip-Datei/);
    expect(splashOf(p).hidden).toBe(false);
    expect(wizardOf(p).hidden).toBe(false);
    // Bibliothek bleibt im Ausgangszustand (kein Teil-Zustand).
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
    // „Zurück" (Schritt 3) → Schritt 2; Quelle ungewählt →
    // „Import starten" wieder disabled.
    buttonIn(wizardStepOf(p, 3), 'Zurück').click();
    await flush();
    expect(wizardStepOf(p, 2).hidden).toBe(false);
    expect(wizardStepOf(p, 3).hidden).toBe(true);
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(true);
  });

  it('Wizard-Zip (Erfolg) → Pending (Throbber) → Erfolg `aus mylib.zip` + „Fertig": ' +
     'nur Wizard schließt (Splash bleibt); kein Auto-Close; Status `Bibliothek: mylib.zip · 2 Symbole`, IDB besetzt (Source = Zip-Dateiname) (Test (e))', async () => {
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
    // Nutzerwahl simulieren: `files` setzen + `change`-Ereignis
    // (Import startet sofort, wie beim defekten Zip oben).
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('mylib.zip', zipBytes)],
    });
    input.dispatchEvent(new Event('change'));
    // Task 26: Pendend-Zustand **synchron** sichtbar (Import läuft):
    // Schritt 3 + „Import läuft…" + Throbber aktiv + `Quelle: mylib.zip`
    // als erste Zeile (deckt den Zip-Sofortpfad ab).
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
    // Schritt 3: Erfolg (Source = Zip-Dateiname); keine Fehler-Zeile,
    // kein Fehler-Footer; Throbber inaktiv; Haupt-Fehler-Panel aus.
    expect(step3.hidden).toBe(false);
    if (status !== null) expect(status.textContent).toBe('Erfolgreich: 2 Symbole aus mylib.zip');
    const wizErr = step3.querySelector<HTMLElement>('[data-wizard-error]');
    expect(wizErr !== null).toBe(true);
    if (wizErr !== null) expect(wizErr.hidden).toBe(true);
    expect(wizardFoot3Of(p).hidden).toBe(true);
    expect(wizardThrobberOf(p).classList.contains('is-active')).toBe(false);
    expect(errorPanelOf(p).hidden).toBe(true);
    // „Fertig"-Footer sichtbar (primärer CTA-Button)…
    const footOk = wizardFootOkOf(p);
    expect(footOk.hidden).toBe(false);
    const fertig = footOk.querySelector<HTMLButtonElement>('[data-wizard-cta]');
    expect(fertig !== null).toBe(true);
    if (fertig !== null) {
      expect(fertig.classList.contains('wizard-primary')).toBe(true);
      expect(fertig.textContent?.trim()).toBe('Fertig');
    }
    // **Kein Auto-Close** (Task 26): nach > 1,2 s sind Splash **und**
    // Wizard (Schritt 3) noch sichtbar.
    await flush(1500);
    expect(splashOf(p).hidden).toBe(false);
    expect(wizardOf(p).hidden).toBe(false);
    // „Fertig" schließt **nur** den Wizard (Splash bleibt sichtbar).
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).hidden).toBe(true);
    expect(splashOf(p).hidden).toBe(false);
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

  it('vorbestückte Bibliotheks-DB (`meta` + Symbole) → Splash **sichtbar** (neuer Trigger, Task 25); ' +
     'Wizard unsichtbar, „Bibliothek einrichten" unsichtbar (Test (f))', async () => {
    await mergeLibrary(
      [ storedEntry('diode', 'korpus', 1), storedEntry('cap', 'korpus', 1) ],
      metaFor('korpus', 1, 2, 2),
    );
    const p = await page();
    await flush();
    // Task 25: Der Splash zeigt sich immer beim Start — auch mit Bibliothek.
    expect(splashOf(p).hidden).toBe(false);
    // Mit Bibliothek: kein Wizard, kein Setup-Button auf dem Splash.
    expect(wizardOf(p).hidden).toBe(true);
    expect(setupBtnOf(p).hidden).toBe(true);
    // Status zeigt die Bibliothek; keine Fehler; Wasserzeichen zu (kein ast, aber
    // Start-Erlebnis noch offen → showNoFile-Guard).
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 2 Symbole');
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(noFileOf(p).hidden).toBe(true);
    const load = await loadLibrary();
    expect(load.meta).not.toBeNull();
    expect(load.symbols.map((s) => s.name)).toEqual(['diode', 'cap']);
  });

  it('`showDirectoryPicker`-Abbruch (Schritt 2) → bleibt in Schritt 2, „Import starten" disabled, kein Fehler (Test (g))', async () => {
    // `currentPicker === null` → Shim verweigert mit `AbortError`.
    const p = await page();
    await flush();
    // Wizard öffnen → Schritt 1 → Schritt 2.
    buttonIn(splashOf(p), 'Bibliothek einrichten').click();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    // Verzeichnis-Picker abbrechen: stille Abbruch-Verweigerung.
    buttonIn(wizardStepOf(p, 2), 'Verzeichnis wählen…').click();
    await flush();
    // Abbruch ist kein Fehler: Wizard bleibt in Schritt 2, „Import starten"
    // ist weiterhin disabled (kein Verzeichnis gewählt), keine Fehler-Panel.
    expect(wizardStepOf(p, 2).hidden).toBe(false);
    expect(wizardStepOf(p, 3).hidden).toBe(true);
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start).not.toBeNull();
    expect(start!.disabled).toBe(true);
    expect(errorPanelOf(p).hidden).toBe(true);
    // Beide Overlays bleiben offen; Bibliothek unverändert.
    expect(splashOf(p).hidden).toBe(false);
    expect(wizardOf(p).hidden).toBe(false);
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
  });

  it('„Schematic öffnen" (Splash) klickt das versteckte `.asc`-Input (File→„Open…" Pfad) (Test (h))', async () => {
    const p = await page();
    await flush();
    expect(splashOf(p).hidden).toBe(false);
    const input = ascInputOf(p);
    expect(ascInputRef(p)).toBe(input);
    // Der Splash-Button darf den normalen File→„Open…" Pfad bedienen:
    // er klickt genau das versteckte `.asc`-Input.
    const spy = jest.spyOn(input, 'click').mockImplementation((): void => {});
    buttonIn(splashOf(p), 'Schematic öffnen').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    // Der Klick öffnet keinen Picker-Shim-Effekt (mockt); Splash bleibt offen.
    expect(splashOf(p).hidden).toBe(false);
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    expect(errorPanelOf(p).hidden).toBe(true);
  });

  it('kein Auto-Reopen: „Später" + „Bibliothek entfernen" (Settings) → IDB leer, Splash bleibt hidden; ' +
     'Setup-Button wieder sichtbar; Wasserzeichen bleibt an (Test (i))', async () => {
    // Vorbestückte Bibliothek → Splash sichtbar beim Start, Wizard abwesend, Setup verborgen.
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 1)],
      metaFor('korpus', 1, 1, 1),
    );
    const p = await page();
    await flush();
    expect(splashOf(p).hidden).toBe(false);
    expect(wizardOf(p).hidden).toBe(true);
    expect(setupBtnOf(p).hidden).toBe(true);
    // „Später" schließt das Start-Erlebnis; ast === null → Wasserzeichen sichtbar.
    buttonIn(splashOf(p), 'Später').click();
    await flush();
    expect(splashOf(p).hidden).toBe(true);
    expect(noFileOf(p).hidden).toBe(false);
    // Settings öffnen und Bibliothek entfernen.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    buttonIn(settingsOf(p), 'Bibliothek entfernen').click();
    await flush();
    // IDB ist leer, Status `Bibliothek entfernt`, Setup-Button wieder sichtbar.
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
    expect(statusOf(p).textContent).toBe('Bibliothek entfernt');
    expect(setupBtnOf(p).hidden).toBe(false);
    // Kein Auto-Reopen: obwohl die DB nun leer ist, bleibt das Splash zu,
    // der Wizard ist abwesend, das Wasserzeichen bleibt an, keine Fehler.
    expect(splashOf(p).hidden).toBe(true);
    expect(wizardOf(p).hidden).toBe(true);
    expect(noFileOf(p).hidden).toBe(false);
    expect(errorPanelOf(p).hidden).toBe(true);
  });

  it('Quell-Anzeige (Task 26 (1)): Schritt 2 + 3 = Platzhalter; nach Wahl „Quelle: mylib"; ' +
     'Close/Reopen setzt die Auswahl zurück', async () => {
    currentPicker = dirHandle('mylib', [fileHandle('diode.asy', 'DIODE')]);
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    // Vor der Wahl: **beide** Quell-Zeilen (Schritt 2 und 3) mit
    // Platzhalter „Noch keine Quelle gewählt".
    const before = wizardSourceLinesOf(p);
    expect(before.length).toBe(2);
    expect(before.every((el) => el.textContent === 'Noch keine Quelle gewählt')).toBe(true);
    // Nach Verzeichnis-Wahl: beide Zeilen `Quelle: mylib`.
    buttonIn(wizardStepOf(p, 2), 'Verzeichnis wählen…').click();
    await flush();
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Quelle: mylib')
    ).toBe(true);
    // Wizard schließen („Später" via Schritt 1) → `wizardSourceLabel`
    // wird zurückgesetzt (closeWizard).
    buttonIn(wizardStepOf(p, 2), 'Zurück').click();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Später').click();
    await flush();
    expect(wizardOf(p).hidden).toBe(true);
    // Reopen (Splash „Bibliothek einrichten") → Schritt 2 zeigt wieder
    // nur den Platzhalter (openWizard setzt das Label zurück).
    setupBtnOf(p).click();
    await flush();
    expect(wizardStepOf(p, 1).hidden).toBe(false);
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    expect(
      wizardSourceLinesOf(p).every((el) => el.textContent === 'Noch keine Quelle gewählt')
    ).toBe(true);
    // „Import starten" ist nach dem Reopen wieder deaktiviert
    // (keine Quelle gewählt).
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    if (start !== null) expect(start.disabled).toBe(true);
  });

  it('Throbber (Task 26 (2)): `.is-active` genau bei Schritt 3 + laufendem Import; ' +
     'inaktiv in Schritt 1/2 und nach Erfolg', async () => {
    currentPicker = dirHandle('mylib', [
      fileHandle('diode.asy', 'DIODE'),
      fileHandle('res.asy', 'RES'),
    ]);
    const p = await page();
    await flush();
    const throbber = wizardThrobberOf(p);
    // Struktur (Task 26): drei Punkte, `aria-hidden`.
    expect(throbber.getAttribute('aria-hidden')).toBe('true');
    expect(throbber.querySelectorAll('span').length).toBe(3);
    // Schritt 1 + Schritt 2 (vor Import) → inaktiv.
    expect(throbber.classList.contains('is-active')).toBe(false);
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    expect(throbber.classList.contains('is-active')).toBe(false);
    buttonIn(wizardStepOf(p, 2), 'Verzeichnis wählen…').click();
    await flush();
    expect(throbber.classList.contains('is-active')).toBe(false);
    const start = wizardStepOf(p, 2).querySelector<HTMLButtonElement>('[data-wizard-start]');
    expect(start !== null).toBe(true);
    start?.click();
    // Schritt 3, Import läuft (`wizardResult === null`) → **aktiv**.
    expect(wizardStepOf(p, 3).hidden).toBe(false);
    expect(throbber.classList.contains('is-active')).toBe(true);
    await flush();
    // Erfolg (Ergebnis vorhanden) → inaktiv.
    expect(throbber.classList.contains('is-active')).toBe(false);
    expect(
      wizardStepOf(p, 3).querySelector<HTMLElement>('[data-wizard-status]')?.textContent
    ).toBe('Erfolgreich: 2 Symbole aus mylib');
  });

  it('„Fertig"-Footer (Task 26 (3)): unsichtbar bei Fehler (dort [Zurück | Später]); ' +
     'nach erneuter (gültiger) Zip-Wahl wieder sichtbar', async () => {
    const zipOk = buildZip([
      { name: 'lib/c.asy', data: ASCII('CAP'), method: 0 },
      { name: 'lib/d.asy', data: ASCII('DIODE'), method: 0 },
    ]);
    const p = await page();
    await flush();
    buttonIn(wizardStepOf(p, 1), 'Weiter').click();
    await flush();
    const input = wizardZipInputOf(p);
    // Defekte Zip → Fehler: foot3 sichtbar, „Fertig"-Footer **nicht**.
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('defekt.zip', 'keine zip-bytes')],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(wizardStepOf(p, 3).hidden).toBe(false);
    expect(wizardFootOkOf(p).hidden).toBe(true);
    expect(wizardFoot3Of(p).hidden).toBe(false);
    // „Zurück" → Schritt 2; erneute (gültige) Zip-Wahl → Erfolg →
    // „Fertig"-Footer sichtbar, Fehler-Footer unsichtbar.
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
    // „Fertig" schließt den Wizard (Splash bleibt offen).
    if (fertig !== null) fertig.click();
    await flush();
    expect(wizardOf(p).hidden).toBe(true);
    expect(splashOf(p).hidden).toBe(false);
  });

  it('kein Auto-Close (Task 26 (4)): Wizard-Erfolg bleibt > 1,2 s sichtbar; ' +
     '„Fertig" schließt ausschließlich auf Klick', async () => {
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
    // Erfolg: Wizard (Schritt 3) **und** Splash offen …
    expect(wizardStepOf(p, 3).hidden).toBe(false);
    expect(wizardOf(p).hidden).toBe(false);
    expect(splashOf(p).hidden).toBe(false);
    await flush(1500); // > Task-25-Auto-Close (1,2 s)
    // … auch nach > 1,2 s — das Auto-Close ist entfernt.
    expect(wizardOf(p).hidden).toBe(false);
    expect(splashOf(p).hidden).toBe(false);
    expect(wizardFootOkOf(p).hidden).toBe(false);
    // „Fertig" schließt explizit nur den Wizard.
    buttonIn(wizardFootOkOf(p), 'Fertig').click();
    await flush();
    expect(wizardOf(p).hidden).toBe(true);
    expect(splashOf(p).hidden).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Task 22: Menüleiste + Settings-Fenster
 * ------------------------------------------------------------------ */

/** Menüleiste (Task 22, `.menubar`). */
function menubarOf(p: SpecPage): HTMLElement {
  const bar = shadowOf(p).querySelector<HTMLElement>('.menubar');
  if (bar === null) throw new Error('Menüleiste (`.menubar`) nicht gefunden');
  return bar;
}

/** Menü-Panel nach Name (`data-menu-panel` = file/edit/view/help). */
function menuPanelOf(p: SpecPage, name: string): HTMLElement {
  const panel = shadowOf(p).querySelector<HTMLElement>(
    `.menubar [data-menu-panel="${name}"]`
  );
  if (panel === null) throw new Error(`Menu-Panel „${name}“ nicht gefunden`);
  return panel;
}

/** Menü-Titel-Button (Schwester des Panels in der `.menu`-Wrap). */
function menuTitleOf(p: SpecPage, name: string): HTMLButtonElement {
  const menu = menuPanelOf(p, name).parentElement;
  const title =
    menu !== null ? menu.querySelector<HTMLButtonElement>('.menu-title') : null;
  if (title === null) throw new Error(`Menu-Button „${name}“ nicht gefunden`);
  return title;
}

/** Settings-Dia (Task 22, `data-settings`). */
function settingsOf(p: SpecPage): HTMLElement {
  const overlay = shadowOf(p).querySelector<HTMLElement>('[data-settings]');
  if (overlay === null) throw new Error('Settings-Fenster nicht gefunden');
  return overlay;
}

/** Statuszeile der „Bibliothek“-Sektion (`data-settings-status`). */
function settingsStatusOf(p: SpecPage): HTMLElement {
  const status = shadowOf(p).querySelector<HTMLElement>('[data-settings-status]');
  if (status === null) throw new Error('Settings-Statuszeile nicht gefunden');
  return status;
}

/** Info-Dia (Help → „Info“, `data-info`). */
function infoOf(p: SpecPage): HTMLElement {
  const overlay = shadowOf(p).querySelector<HTMLElement>('[data-info]');
  if (overlay === null) throw new Error('Info-Fenster nicht gefunden');
  return overlay;
}

/** Button exakt nach Label innerhalb eines Scopes (zwei „Schließen“-Buttons
 *  existieren im Shadow-Root — Scoping vermeidet die Mehrdeutigkeit). */
function buttonIn(scope: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(scope.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === label
  );
  if (found === undefined) {
    throw new Error(`Button „${label}“ nicht gefunden`);
  }
  return found as HTMLButtonElement;
}

/** Verstecktes `.asc`-File-Input (File → „Open…“). */
function ascInputOf(p: SpecPage): HTMLInputElement {
  const input = shadowOf(p).querySelector<HTMLInputElement>(
    'input[type="file"][accept=".asc"]'
  );
  if (input === null) throw new Error('`.asc`-File-Input nicht gefunden');
  return input;
}

/** Verstecktes `.asy`-File-Input (File → „Open Symbol…“). */
function asyInputOf(p: SpecPage): HTMLInputElement {
  const input = shadowOf(p).querySelector<HTMLInputElement>(
    'input[type="file"][accept=".asy"]'
  );
  if (input === null) throw new Error('`.asy`-File-Input nicht gefunden');
  return input;
}

/** Escape-`keydown` direkt auf `document` (Mock-Realm: `Event` + `key`-Feld;
 *  `KeyboardEvent` existiert in der Mock-DOM-Welt nicht). */
function pressEscape(): void {
  const ev = new Event('keydown');
  (ev as Event & { key?: string }).key = 'Escape';
  document.dispatchEvent(ev);
}

/** `ascInputEl`/`asyInputEl`-Refs des Viewers (Wire-Check: Menü → Input). */
function viewer22(p: SpecPage): {
  ascInputEl: HTMLInputElement | null;
  asyInputEl: HTMLInputElement | null;
} {
  return p.rootInstance as unknown as {
    ascInputEl: HTMLInputElement | null;
    asyInputEl: HTMLInputElement | null;
  };
}

describe('<schematic-viewer> Task 22: Menüleiste + Settings-Fenster', () => {
  const win = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  const prevIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  /**
   * Wie Task 23: der Shim steht auf dem **Prototyp** der MockWindow
   * (eigene Property würde bei jeder `newSpecPage`-`resetWindow()`
   * entfernt, bevor das Field-Initializer `canPickDirectory` liest);
   * Task-23s `afterAll` hat den Shim zwischenzeitlich wieder entfernt.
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

  it('alte Toolbar-Buttons und Hinweiszeile sind entfernt; Menüleiste, Statusleiste unten', async () => {
    const p = await page();
    await flush();
    // `zoomAt` & co. bleiben als Instanzmethoden; die Markup-Tasten `+`/`-`/`Fit`
    // sind weg: alte Toolbar-Gruppen existieren nicht mehr im Schattenbaum.
    expect(shadowOf(p).querySelector('.library')).toBeNull();
    expect(shadowOf(p).querySelector('.zoom')).toBeNull();
    const bar = menubarOf(p);
    const titles = Array.from(bar.querySelectorAll('.menu-title')).map(
      (b) => b.textContent?.trim()
    );
    expect(titles).toEqual(['File', 'Edit', 'View', 'Help']);
    // Task-22-Nachtrag (User-Request 2026-11-28): die sichtbare
    // Dropzone-Hinweiszeile ist entfernt (die Canvas bleibt Drop-Ziel);
    // die Statusleiste liegt im DOM direkt **nach** `.canvas` (unten).
    expect(shadowOf(p).querySelector('.hint-row')).toBeNull();
    expect(shadowOf(p).querySelector('.hint')).toBeNull();
    const canvas = shadowOf(p).querySelector<HTMLElement>('.canvas')!;
    expect(canvas.nextElementSibling?.className).toBe('status');
  });

  it('File-Titel klick → File-Panel öffnet sich (Einträge + Separator); andere Panels bleiben hidden', async () => {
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
    expect(labels).toEqual(['Open…', 'Open Symbol…', 'Bibliothek…', 'Settings…']);
    expect(filePanel.querySelector('.menu-separator')).not.toBeNull();
    expect(menuPanelOf(p, 'edit').hidden).toBe(true);
    expect(menuPanelOf(p, 'view').hidden).toBe(true);
    expect(menuPanelOf(p, 'help').hidden).toBe(true);
  });

  it('Edit-Panel ist ein leeres Platzhalter-Panel (keine Einträge)', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'edit').click();
    await flush();
    const editPanel = menuPanelOf(p, 'edit');
    expect(editPanel.hidden).toBe(false);
    expect(editPanel.children.length).toBe(0);
    // Toggle: zweiter Klick schließt.
    menuTitleOf(p, 'edit').click();
    await flush();
    expect(editPanel.hidden).toBe(true);
  });

  it('View-Panel zeigt die vier Zoom-/Fit-Einträge', async () => {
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

  it('Help-Panel zeigt den „Info“-Eintrag', async () => {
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

  it('Titel-Klick toggelt das Menü (offen → geschlossen → offen)', async () => {
    const p = await page();
    await flush();
    const title = menuTitleOf(p, 'file');
    title.click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(false);
    title.click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
    title.click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(false);
  });

  it('Klick außerhalb der Menüleiste (.canvas) schließt das offene Menü', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(false);
    const canvas = shadowOf(p).querySelector<HTMLElement>('.canvas');
    if (canvas === null) throw new Error('.canvas nicht gefunden');
    canvas.click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
    // Canvas bleibt bedienbar (nicht modal).
  });

  it('Escape schließt das offene Menü', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'view').click();
    await flush();
    expect(menuPanelOf(p, 'view').hidden).toBe(false);
    pressEscape();
    await flush();
    expect(menuPanelOf(p, 'view').hidden).toBe(true);
  });

  it('„Open…“ klickt das versteckte `.asc`-Input und schließt das Menü', async () => {
    const p = await page();
    await flush();
    // Wire: Ref auf das `.asc`-Input gesetzt.
    expect(viewer22(p).ascInputEl).toBe(ascInputOf(p));
    const spy = jest.spyOn(ascInputOf(p), 'click').mockImplementation((): void => {});
    spies.push(spy);
    menuTitleOf(p, 'file').click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(false);
    buttonIn(menuPanelOf(p, 'file'), 'Open…').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
  });

  it('„Open Symbol…“ klickt das versteckte `.asy`-Input und schließt das Menü', async () => {
    const p = await page();
    await flush();
    expect(viewer22(p).asyInputEl).toBe(asyInputOf(p));
    const spy = jest.spyOn(asyInputOf(p), 'click').mockImplementation((): void => {});
    spies.push(spy);
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Open Symbol…').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
  });

  it('„Settings…“ öffnet das Settings-Fenster (leere DB → „keine Symbol-Bibliothek"); Menü schließt', async () => {
    const p = await page();
    await flush();
    expect(settingsOf(p).hidden).toBe(true);
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
    // Leere Bibliothek: fester Status-Text (kein Datum).
    expect(settingsStatusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    // Task 29: exakt die drei Aktionen in dieser Reihenfolge
    // (Shim installiert → auch „Verzeichnis…").
    const actionBtns = Array.from(
      settingsOf(p).querySelectorAll<HTMLButtonElement>('.settings-actions button'),
    );
    expect(actionBtns.map((b) => b.textContent?.trim())).toEqual([
      'Datei importieren…',
      'Verzeichnis…',
      'Export…',
    ]);
    // „Bibliothek entfernen" steht abgesetzt in eigener Row.
    const removeRow = settingsOf(p).querySelector<HTMLElement>('.settings-actions-remove');
    if (removeRow === null) throw new Error('`.settings-actions-remove` nicht gefunden');
    const removeBtns = Array.from(removeRow.querySelectorAll<HTMLButtonElement>('button'));
    expect(removeBtns.map((b) => b.textContent?.trim())).toEqual(['Bibliothek entfernen']);
    // „Bibliothek ansehen…", „Zip…", „Archiv importieren…",
    // „Bibliothek exportieren…" existieren nicht mehr (Task 29).
    const labels = Array.from(
      settingsOf(p).querySelectorAll<HTMLButtonElement>('button'),
    ).map((b) => b.textContent?.trim());
    expect(labels).not.toContain('Bibliothek ansehen…');
    expect(labels).not.toContain('Zip…');
    expect(labels).not.toContain('Archiv importieren…');
    expect(labels).not.toContain('Bibliothek exportieren…');
  });

  it('Escape schließt das Settings-Fenster (vor Info und Menü); Menü bleibt offen', async () => {
    const p = await page();
    await flush();
    // Settings öffnen.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    // Zusätzlich ein Menü offen lassen (View).
    menuTitleOf(p, 'view').click();
    await flush();
    expect(menuPanelOf(p, 'view').hidden).toBe(false);
    // Escape schließt zuerst Settings (Priorität); Menü bleibt offen.
    pressEscape();
    await flush();
    expect(settingsOf(p).hidden).toBe(true);
    expect(menuPanelOf(p, 'view').hidden).toBe(false);
    // Zweiter Escape schließt das Menü.
    pressEscape();
    await flush();
    expect(menuPanelOf(p, 'view').hidden).toBe(true);
  });

  it('„Schließen“ (Settings-Footer) schließt das Settings-Fenster', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    buttonIn(settingsOf(p), 'Schließen').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(true);
  });

  it('Backdrop-Klick (Settings-Overlay) schließt das Fenster nicht, schließt aber offene Menüs', async () => {
    const p = await page();
    await flush();
    // Settings öffnen.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    // Zusätzlich ein Menü offen lassen (View).
    menuTitleOf(p, 'view').click();
    await flush();
    expect(menuPanelOf(p, 'view').hidden).toBe(false);
    // Backdrop-Klick (Overlay selbst, nicht die Karte).
    settingsOf(p).click();
    await flush();
    // Settings bleibt offen (nicht modal per Backdrop); Menü schließt.
    expect(settingsOf(p).hidden).toBe(false);
    expect(menuPanelOf(p, 'view').hidden).toBe(true);
  });

  it('„Verzeichnis…“ importiert via File System Access API (Fake); Settings-Status mit Datum', async () => {
    currentPicker = dirHandle('mylib', [fileHandle('diode.asy', 'DIODE')]);
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    buttonIn(settingsOf(p), 'Verzeichnis…').click();
    await flush();
    // Task 23/26: erfolgreicher Import (Settings-Pfad) schließt bei
    // Erfolg weiterhin **alle** Overlays (docs „Start-Erlebnis":
    // Settings-Pfad vs. Wizard-Pfad ohne Auto-Close).
    expect(settingsOf(p).hidden).toBe(true);
    expect(splashOf(p).hidden).toBe(true);
    expect(wizardOf(p).hidden).toBe(true);
    // Status mit Datum (LOCALE `de-DE`); Hauptstatus ohne Datum (feste Format).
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
        schemaVersion: 1,
      })
    );
    expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
  });

  it('„Datei importieren…“ klickt das versteckte Datei-Import-Input (Settings bleibt offen)', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    const input = importFileInputOf(p);
    expect(input.getAttribute('accept')).toBe('.zip,.json');
    const spy = jest.spyOn(input, 'click').mockImplementation((): void => {});
    spies.push(spy);
    buttonIn(settingsOf(p), 'Datei importieren…').click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    // Settings bleibt offen (Nutzer wählt Datei; Overlay bleibt).
    expect(settingsOf(p).hidden).toBe(false);
  });

  it('„Datei importieren…“ mit `.zip` → Zip-Import (Settings schließt; Status `Bibliothek: mylib.zip · 1 Symbole`; IDB besetzt)', async () => {
    const zipBytes = buildZip([{ name: 'diode.asy', data: ASCII('DIODE'), method: 0 }]);
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    const input = importFileInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('mylib.zip', zipBytes)],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // Erfolg: Settings schließt (nicht-Wizard-Import-Pfad).
    expect(settingsOf(p).hidden).toBe(true);
    expect(statusOf(p).textContent).toBe('Bibliothek: mylib.zip · 1 Symbole');
    // IDB besetzt wie beim Zip-Import.
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
    expect(load.meta).toEqual(
      expect.objectContaining({ source: 'mylib.zip', total: 1, parsed: 1, skipped: 0 }),
    );
  });

  it('„Datei importieren…“ mit fremder Endung (`.txt`) → ignoriert (kein Import, kein Fehler; Settings bleibt offen)', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    const input = importFileInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('lese-mich.txt', 'kein Symbol')],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // Kein Import, kein Fehler: Settings bleibt offen, Status unverändert.
    expect(settingsOf(p).hidden).toBe(false);
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(statusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
  });

  it('„Bibliothek entfernen“ leert die IDB; Settings-Status `keine Symbol-Bibliothek`; Haupt-Status `Bibliothek entfernt`', async () => {
    // Vorbestückte Bibliothek.
    await mergeLibrary(
      [storedEntry('diode', 'korpus', 1)],
      metaFor('korpus', 1, 1, 1),
    );
    const p = await page();
    await flush();
    expect(statusOf(p).textContent).toBe('Bibliothek: korpus · 1 Symbole');
    // Settings öffnen.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    // Initialer Status (mit Datum).
    expect(settingsStatusOf(p).textContent).toMatch(
      /^Bibliothek: korpus · 1 Symbole · importiert: .+$/
    );
    // Entfernen.
    buttonIn(settingsOf(p), 'Bibliothek entfernen').click();
    await flush();
    // IDB ist leer.
    const load = await loadLibrary();
    expect(load.meta).toBeNull();
    expect(load.symbols).toEqual([]);
    // Settings-Status: leere Bibliothek.
    expect(settingsStatusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    // Haupt-Status: `Bibliothek entfernt` (fester Text, kein Datum).
    expect(statusOf(p).textContent).toBe('Bibliothek entfernt');
    // Settings bleibt offen.
    expect(settingsOf(p).hidden).toBe(false);
  });

  it('Help → „Info“ öffnet das Info-Fenster (Projektext) und schließt das Help-Menü', async () => {
    const p = await page();
    await flush();
    menuTitleOf(p, 'help').click();
    await flush();
    expect(menuPanelOf(p, 'help').hidden).toBe(false);
    expect(infoOf(p).hidden).toBe(true);
    buttonIn(menuPanelOf(p, 'help'), 'Info').click();
    await flush();
    expect(infoOf(p).hidden).toBe(false);
    expect(menuPanelOf(p, 'help').hidden).toBe(true);
    // Info-Inhalt (statisch, keine dynamischen Daten).
    expect(infoOf(p).querySelector('.info-title')?.textContent?.trim()).toBe('Info');
    expect(infoOf(p).querySelector('.info-text')?.textContent).toMatch(/webspice/);
  });

  it('„Schließen“ (Info-Fenster) schließt das Fenster; Escape ebenfalls (Settings geschlossen)', async () => {
    const p = await page();
    await flush();
    // Info öffnen und per Button schließen.
    menuTitleOf(p, 'help').click();
    await flush();
    buttonIn(menuPanelOf(p, 'help'), 'Info').click();
    await flush();
    expect(infoOf(p).hidden).toBe(false);
    buttonIn(infoOf(p), 'Schließen').click();
    await flush();
    expect(infoOf(p).hidden).toBe(true);
    // Info erneut öffnen und per Escape schließen.
    menuTitleOf(p, 'help').click();
    await flush();
    buttonIn(menuPanelOf(p, 'help'), 'Info').click();
    await flush();
    expect(infoOf(p).hidden).toBe(false);
    pressEscape();
    await flush();
    expect(infoOf(p).hidden).toBe(true);
  });
});

/* ==================================================================== *
 * Task 27: Bibliotheks-Browser + Merge-Import + Bibliotheks-Export
 * (docs „Bibliotheks-Fenster (Task 27, `.library-overlay` /
 * `[data-library]`)" + „Export (JSON-Bibliotheks-Archiv, Task 27)")
 * ==================================================================== *
 *
 * Eigenständiger Block: dieselbe Fake-IDB-/Picker-Shim-Infrastruktur
 * wie die Task-25-/Task-22-Blöcke (je ein `beforeAll`/`afterAll`, weil
 * die vorherigen Blöcke ihre Shim-Zustände in `afterAll` wieder
 * aufheben). jsdom hat kein `URL.createObjectURL`/`revokeObjectURL`
 * → für den ganzen Block installiert (die übrigen Blöcke nutzen es
 * nicht).
 */

/** Bibliotheks-Fenster-Overlay (Task 27, `[data-library]`). */
function libWindowOf(p: SpecPage): HTMLElement {
  const el = shadowOf(p).querySelector<HTMLElement>('[data-library]');
  if (el === null) throw new Error('Bibliotheks-Fenster (`[data-library]`) nicht gefunden');
  return el;
}

/** Bibliotheks-Fenster-Karte (`.library-window`; nicht `.library`). */
function libCardOf(p: SpecPage): HTMLElement {
  const el = libWindowOf(p).querySelector<HTMLElement>('.library-window');
  if (el === null) throw new Error('`.library-window` nicht gefunden');
  return el;
}

/** Statuszeile des Bibliotheks-Fensters (Task 27, `[data-library-status]`). */
function libStatusOf(p: SpecPage): HTMLElement {
  const el = shadowOf(p).querySelector<HTMLElement>('[data-library-status]');
  if (el === null) throw new Error('Bibliotheks-Statuszeile nicht gefunden');
  return el;
}

/** Suchfeld des Bibliotheks-Fensters (Task 27, `[data-library-search]`). */
function libSearchOf(p: SpecPage): HTMLInputElement {
  const el = shadowOf(p).querySelector<HTMLInputElement>('input[data-library-search]');
  if (el === null) throw new Error('Suchfeld (`[data-library-search]`) nicht gefunden');
  return el;
}

/** Symbol-Liste des Bibliotheks-Fensters (Task 27, `[data-library-list]`). */
function libListOf(p: SpecPage): HTMLElement {
  const el = shadowOf(p).querySelector<HTMLElement>('[data-library-list]');
  if (el === null) throw new Error('Symbol-Liste (`[data-library-list]`) nicht gefunden');
  return el;
}

/** Vorschau-SVG des Bibliotheks-Fensters (Task 27, `[data-library-preview]`). */
function libPreviewOf(p: SpecPage): SVGSVGElement {
  const el = shadowOf(p).querySelector<SVGSVGElement>('svg[data-library-preview]');
  if (el === null) throw new Error('Vorschau-SVG (`[data-library-preview]`) nicht gefunden');
  return el;
}

/** „Export…" (Task 27, Task 29 umbenannt, `[data-library-export]`, Settings). */
function libExportBtnOf(p: SpecPage): HTMLButtonElement {
  const el = shadowOf(p).querySelector<HTMLButtonElement>('[data-library-export]');
  if (el === null) throw new Error('Export-Button (`[data-library-export]`) nicht gefunden');
  return el;
}

/** `loadFile` des Viewers (privat; simuliert den `.json`-Drop). */
function loadFileOf(p: SpecPage): (file: File) => Promise<void> {
  const inst = p.rootInstance as unknown as { loadFile: (file: File) => Promise<void> };
  return (file: File) => inst.loadFile(file);
}

/** Symbol mit einer Geometrie: Rectangle (0,0)–(20,10) → BBox 20×10. */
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

/** Bibliotheks-Eintrag mit beliebigem `symbol` (Fenster-Vorbestückung). */
function entryWith(
  name: string,
  source: string,
  importedAt: number,
  symbol: AsySymbol = minimalSymbol(),
): StoredSymbol {
  return { name, raw: `// ${name}.asy (Raw)`, symbol, source, importedAt };
}

/** Gültiges Archiv-JSON mit genau einem Eintrag (Task 27, Format v1). */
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

describe('<schematic-viewer> Task 27: Bibliotheks-Browser + Merge-Import + Bibliotheks-Export', () => {
  const win = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  const prevIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  const winProto = Object.getPrototypeOf(win) as object as Record<string, unknown>;
  const prevProtoPick = winProto.showDirectoryPicker;
  const spies: Array<jest.SpyInstance> = [];
  /** Vom `URL.createObjectURL`-Stub erfasster Export-Blob. */
  let lastBlob: Blob | null = null;
  /** `URL.revokeObjectURL`-Aufrufe des Stubs. */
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
    // jsdom hat keine `URL.createObjectURL`/`revokeObjectURL` (Export-Test).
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

  it('File-Menü „Bibliothek…" öffnet das Fenster (A11y-Muster, Titel, Status, Platzhalter, „Schließen")', async () => {
    const p = await page();
    await flush();
    expect(libWindowOf(p).hidden).toBe(true);
    menuTitleOf(p, 'file').click();
    await flush();
    expect(menuPanelOf(p, 'file').hidden).toBe(false);
    buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
    await flush();
    // Menü schließt, Fenster öffnet.
    expect(menuPanelOf(p, 'file').hidden).toBe(true);
    expect(libWindowOf(p).hidden).toBe(false);
    // A11y-Muster wie Settings (docs „Bibliotheks-Fenster (Task 27)").
    expect(libCardOf(p).getAttribute('role')).toBe('dialog');
    expect(libCardOf(p).getAttribute('aria-modal')).toBe('true');
    expect(libCardOf(p).getAttribute('aria-labelledby')).toBe('library-title');
    expect(libCardOf(p).querySelector('.library-title')?.textContent?.trim()).toBe('Bibliothek');
    // Leere Bibliothek: Statuszeile + Platzhalter-Zeile; Vorschau leer (100×100).
    expect(libStatusOf(p).textContent).toBe('keine Symbol-Bibliothek');
    expect(libListOf(p).querySelector('li.library-row-empty')?.textContent).toBe('keine Symbole');
    expect(libPreviewOf(p).getAttribute('viewBox')).toBe('0 0 100 100');
    // „Schließen" schließt das Fenster.
    buttonIn(libWindowOf(p), 'Schließen').click();
    await flush();
    expect(libWindowOf(p).hidden).toBe(true);
  });

  it('leere Bibliothek → Platzhalter-Zeile „keine Symbole" (ohne `data-library-row`)', async () => {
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

  it('Zeilen: `data-name`/`data-source`/`data-imported`, sortiert aufsteigend, Anzahl; Datum de-DE', async () => {
    await mergeLibrary(
      [
        entryWith('zener', 'korpus', 100),
        entryWith('diode', 'mylib.zip', 200),
        entryWith('cap', 'korpus', 300),
      ],
      metaFor('korpus', 300, 3, 3),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
    await flush();
    // Statuszeile = Statusleisten-Wortlaut (Bibliotheks-Größe).
    expect(libStatusOf(p).textContent).toBe('Bibliothek: korpus · 3 Symbole');
    const rows = Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'));
    expect(rows).toHaveLength(3);
    // Sortiert nach Name aufsteigend (Zugriff via `data-*`).
    expect(rows.map((r) => r.getAttribute('data-name'))).toEqual(['cap', 'diode', 'zener']);
    expect(rows.map((r) => r.getAttribute('data-source'))).toEqual(['korpus', 'mylib.zip', 'korpus']);
    expect(rows.map((r) => r.getAttribute('data-imported'))).toEqual(['300', '200', '100']);
    // Zeileninhalt: Name, Source-Label, de-DE-Datum.
    const diodeRow = rows.find((r) => r.getAttribute('data-name') === 'diode');
    expect(diodeRow !== undefined).toBe(true);
    expect(diodeRow?.querySelector('.library-row-name')?.textContent).toBe('diode');
    expect(diodeRow?.querySelector('.library-row-source')?.textContent).toBe('mylib.zip');
    expect(diodeRow?.querySelector('.library-row-date')?.textContent).toBe(
      new Date(200).toLocaleDateString('de-DE')
    );
  });

  it('Suchfeld filtert live (case-insensitive Teilzeichenkette); Trefferlos → „keine Symbole"', async () => {
    await mergeLibrary(
      [
        entryWith('diode', 'korpus', 100),
        entryWith('resistor', 'korpus', 200),
        entryWith('capacitor', 'korpus', 300),
      ],
      metaFor('korpus', 300, 3, 3),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
    await flush();
    const search = libSearchOf(p);
    // „RES" (Großbuchstaben) trifft „resistor" (case-insensitive).
    search.value = 'RES';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    let rows = Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'));
    expect(rows.map((r) => r.getAttribute('data-name'))).toEqual(['resistor']);
    // Leeren → alle Zeilen zurück.
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    rows = Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'));
    expect(rows).toHaveLength(3);
    // Kein Treffer → Platzhalter-Zeile.
    search.value = 'kein-passendes-symbol';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(libListOf(p).querySelector('li[data-library-row]')).toBeNull();
    expect(libListOf(p).querySelector('li.library-row-empty')?.textContent).toBe('keine Symbole');
  });

  it('Zeilen-Klick → Vorschau (`renderSymbolPreview`: Geometrie ohne Rotierung, viewBox = BBox ± 10 px)', async () => {
    await mergeLibrary(
      [
        entryWith('diode', 'korpus', 100),
        entryWith('resistor', 'korpus', 200, geometrySymbol()),
      ],
      metaFor('korpus', 200, 2, 2),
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
    // Rectangle → `<rect>` ohne Rotations-Transform.
    const rect = viewport?.querySelector('rect');
    expect(rect !== null).toBe(true);
    expect(rect?.getAttribute('transform')).toBeNull();
    expect(rect?.getAttribute('x')).toBe('0');
    expect(rect?.getAttribute('y')).toBe('0');
    expect(rect?.getAttribute('width')).toBe('20');
    expect(rect?.getAttribute('height')).toBe('10');
    // Ausgewählte Zeile ist hervorgehoben (Liste wird beim Klick neu
    // gerendert → Zeilen-Referenzen neu abfragen).
    const liveResistorRow = Array.from(
      libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]')
    ).find((r) => r.getAttribute('data-name') === 'resistor');
    expect(liveResistorRow?.classList.contains('is-selected')).toBe(true);
    // Umschalten auf „diode" (keine Geometrie) → 100×100, ohne Geometrie.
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

  it('„Export…“: disabled bei leerer Bibliothek; mit Symbolen JSON-Download `webspice-bibliothek-v1.json`', async () => {
    // Leere Bibliothek → Button disabled.
    let p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    expect(libExportBtnOf(p).disabled).toBe(true);
    buttonIn(settingsOf(p), 'Schließen').click();
    await flush();

    // Vorbestückung → Button enabled; Export-Download.
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100), entryWith('res', 'mylib.zip', 200)],
      metaFor('mylib.zip', 200, 2, 2),
    );
    p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    const btn = libExportBtnOf(p);
    expect(btn.disabled).toBe(false);
    // Anchor-Klick mocken (jsdom: Navigation nicht implementiert) + erfassen.
    let clickedAnchor: HTMLAnchorElement | null = null;
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement): void {
        clickedAnchor = this;
      });
    spies.push(clickSpy);
    btn.click();
    await flush();
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(clickedAnchor).not.toBeNull();
    expect(clickedAnchor?.download).toBe('webspice-bibliothek-v1.json');
    expect(clickedAnchor?.href).toBe('blob:mock');
    expect(revokedUrls).toEqual(['blob:mock']);
    // Statuszeile: `Bibliothek exportiert (2 Symbole)`.
    expect(statusOf(p).textContent).toBe('Bibliothek exportiert (2 Symbole)');
    // Archiv-Vertrag: format/version + beide Einträge (alle Felder).
    expect(lastBlob).not.toBeNull();
    const parsed = JSON.parse(await lastBlob?.text() ?? '') as {
      format: string;
      version: number;
      symbols: Array<{ name: string; source: string; raw: string; importedAt: number }>;
    };
    expect(parsed.format).toBe('webspice-library');
    expect(parsed.version).toBe(1);
    expect(parsed.symbols.map((s) => s.name).sort()).toEqual(['diode', 'res']);
    expect(parsed.symbols.every((s) => typeof s.raw === 'string' && s.raw.length > 0)).toBe(true);
    expect(parsed.symbols.find((s) => s.name === 'res')?.source).toBe('mylib.zip');
  });

  it('„Datei importieren…“ mit `.json` → Merge (Status = Union; Liste enthält beide Quellen; `meta` = letzter Lauf)', async () => {
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100)],
      metaFor('korpus', 100, 1, 1),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    // Merge-Hinweis steht in der Settings-Sektion (Task 27).
    expect(settingsOf(p).querySelector('.settings-note')?.textContent).toContain(
      'ergänzt die Bibliothek'
    );
    // Verstecktes Datei-Import-Input (`.json`) mit dem Archiv befüllen.
    const input = importFileInputOf(p);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [fileLike('archiv.json', archiveJson('transistor', 'mylib.zip', geometrySymbol()))],
    });
    input.dispatchEvent(new Event('change'));
    await flush();
    // Erfolg: `Erfolgreich: N Symbole aus <Dateiname>` + neue Größe (Union = 2).
    expect(statusOf(p).textContent).toBe(
      'Erfolgreich: 1 Symbole aus archiv.json · Bibliothek: archiv.json · 2 Symbole'
    );
    expect(errorPanelOf(p).hidden).toBe(true);
    // Settings schließt sich (nicht-Wizard-Import-Pfad).
    expect(settingsOf(p).hidden).toBe(true);
    // IDB: beide Quellen; Einträge behalten ihre pro-Symbol-Labels.
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name).sort()).toEqual(['diode', 'transistor']);
    expect(load.symbols.find((s) => s.name === 'transistor')?.source).toBe('mylib.zip');
    expect(load.symbols.find((s) => s.name === 'diode')?.source).toBe('korpus');
    expect(load.meta).toEqual(
      expect.objectContaining({ source: 'archiv.json', total: 1, parsed: 1, skipped: 0 })
    );
    // Bibliotheks-Fenster: Liste enthält Einträge beider Quellen.
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
    await flush();
    const rows = Array.from(libListOf(p).querySelectorAll<HTMLElement>('li[data-library-row]'));
    expect(rows.map((r) => r.getAttribute('data-name'))).toEqual(['diode', 'transistor']);
    expect(rows.map((r) => r.getAttribute('data-source'))).toEqual(['korpus', 'mylib.zip']);
  });

  it('ungültiges Archiv (falsches `format`) → Fehler-Panel; IDB-Zustand unverändert', async () => {
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100)],
      metaFor('korpus', 100, 1, 1),
    );
    const p = await page();
    await flush();
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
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
    // IDB-Zustand unverändert (Merge war ein Single-Write; Fehler vor dem Commit).
    const load = await loadLibrary();
    expect(load.symbols.map((s) => s.name)).toEqual(['diode']);
    expect(load.meta).toEqual(expect.objectContaining({ source: 'korpus', parsed: 1 }));
  });

  it('Escape-Kette: erst Bibliothek, dann Settings (schließlich beide geschlossen; Zustand per DOM simuliert)', async () => {
    const p = await page();
    await flush();
    // Task 29: „Bibliothek ansehen…" ist entfernt (UI-Pfad weg) — der
    // Zustand „Bibliothek + Settings offen" wird per DOM simuliert:
    // Settings öffnen, dann das Bibliotheks-Fenster imperativ zeigen
    // (wie es der alte Settings-Button tat).
    menuTitleOf(p, 'file').click();
    await flush();
    buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(false);
    libWindowOf(p).hidden = false;
    await flush();
    expect(libWindowOf(p).hidden).toBe(false);
    expect(settingsOf(p).hidden).toBe(false);
    pressEscape();
    await flush();
    // Zuerst die Bibliothek; Settings bleibt noch offen.
    expect(libWindowOf(p).hidden).toBe(true);
    expect(settingsOf(p).hidden).toBe(false);
    pressEscape();
    await flush();
    expect(settingsOf(p).hidden).toBe(true);
  });

  it('Drop `.json`: gültiges Archiv → Merge; Müll-JSON → Fehler-Panel, IDB-Zustand unverändert', async () => {
    await mergeLibrary(
      [entryWith('diode', 'korpus', 100)],
      metaFor('korpus', 100, 1, 1),
    );
    const p = await page();
    await flush();
    // Gültiges Archiv → Merge (gleicher Erfolgs-Wortlaut wie der Settings-Pfad).
    await loadFileOf(p)(fileLike('drop.json', archiveJson('transistor', 'mylib.zip')));
    await flush();
    expect(errorPanelOf(p).hidden).toBe(true);
    expect(statusOf(p).textContent).toBe(
      'Erfolgreich: 1 Symbole aus drop.json · Bibliothek: drop.json · 2 Symbole'
    );
    // Müll-JSON → Fehler-Panel; IDB-Zustand unverändert.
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
 * Task 28: Dialog-Header (Drag + ✕)
 * ------------------------------------------------------------------ */

/** Dialog-Header-Row (Task 28) innerhalb eines Overlays. */
function dialogHeaderOf(overlay: HTMLElement): HTMLElement {
  const header = overlay.querySelector<HTMLElement>('.dialog-header');
  if (header === null) throw new Error('Dialog-Header (`.dialog-header`) nicht gefunden');
  return header;
}

/** ✕-Button (Task 28) innerhalb eines Overlays. */
function closeXOf(overlay: HTMLElement): HTMLButtonElement {
  const btn = overlay.querySelector<HTMLButtonElement>('.dialog-close-x');
  if (btn === null) throw new Error('✕-Button (`.dialog-close-x`) nicht gefunden');
  return btn;
}

/** Dialog-Karte (Task 28) = Parent der Header-Row. */
function dialogCardOf(overlay: HTMLElement): HTMLElement {
  const card = dialogHeaderOf(overlay).parentElement;
  if (card === null) throw new Error('Dialog-Karte (Parent der Header-Row) nicht gefunden');
  return card;
}

/** `clientWidth`/`clientHeight` fixieren (jsdom liefert 0). */
function fixSize(el: Element, width: number, height: number): void {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: height });
}

/** Pointer-Ereignis für `dispatchEvent` (jsdom: `Event` + eigene Properties). */
function pointerEvent(type: string, opts: { clientX?: number; clientY?: number; button?: number } = {}): Event {
  return Object.assign(new Event(type, { bubbles: true }), {
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    button: opts.button ?? 0,
  });
}

/** Settings-Fenster über das File-Menü öffnen. */
async function openSettingsViaMenu(p: SpecPage): Promise<void> {
  menuTitleOf(p, 'file').click();
  await flush();
  buttonIn(menuPanelOf(p, 'file'), 'Settings…').click();
  await flush();
}

/** Bibliotheks-Fenster über das File-Menü öffnen. */
async function openLibraryViaMenu(p: SpecPage): Promise<void> {
  menuTitleOf(p, 'file').click();
  await flush();
  buttonIn(menuPanelOf(p, 'file'), 'Bibliothek…').click();
  await flush();
}

/** Info-Fenster über das Help-Menü öffnen. */
async function openInfoViaMenu(p: SpecPage): Promise<void> {
  menuTitleOf(p, 'help').click();
  await flush();
  buttonIn(menuPanelOf(p, 'help'), 'Info').click();
  await flush();
}

describe('<schematic-viewer> Task 28: Dialog-Header (Drag + ✕)', () => {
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

  it('alle 4 Dialoge: Header-Row mit Titel + ✕ (`aria-label="Schließen"`); Footer-„Schließen“ bleibt', async () => {
    // Settings
    let p = await page();
    await flush();
    await openSettingsViaMenu(p);
    let overlay = settingsOf(p);
    let header = dialogHeaderOf(overlay);
    expect(header.querySelector('h2')?.textContent?.trim()).toBe('Settings');
    let x = closeXOf(overlay);
    expect(x.getAttribute('aria-label')).toBe('Schließen');
    expect(x.textContent?.trim()).toBe('✕');
    expect(buttonIn(overlay, 'Schließen') !== x).toBe(true);
    x.click();
    await flush();
    expect(overlay.hidden).toBe(true);
    // Bibliothek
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
    expect(overlay.hidden).toBe(true);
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
    expect(overlay.hidden).toBe(true);
    // Wizard (kein Footer-„Schließen" — dort „Später"/„Weiter" & Co.)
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
    expect(overlay.hidden).toBe(true);
  });

  it('Footer-„Schließen" schließt weiterhin; Wizard-✕ schließt den Wizard, Splash bleibt offen', async () => {
    // Settings: Footer-Button.
    let p = await page();
    await flush();
    await openSettingsViaMenu(p);
    buttonIn(settingsOf(p), 'Schließen').click();
    await flush();
    expect(settingsOf(p).hidden).toBe(true);
    // Bibliothek: Footer-Button.
    p = await page();
    await flush();
    await openLibraryViaMenu(p);
    buttonIn(libWindowOf(p), 'Schließen').click();
    await flush();
    expect(libWindowOf(p).hidden).toBe(true);
    // Info: Footer-Button.
    p = await page();
    await flush();
    await openInfoViaMenu(p);
    buttonIn(infoOf(p), 'Schließen').click();
    await flush();
    expect(infoOf(p).hidden).toBe(true);
    // Wizard: ✕ schließt nur den Wizard — das Splash bleibt offen (Task 26).
    p = await page();
    await flush();
    expect(splashOf(p).hidden).toBe(false);
    setupBtnOf(p).click();
    await flush();
    expect(wizardOf(p).hidden).toBe(false);
    closeXOf(wizardOf(p)).click();
    await flush();
    expect(wizardOf(p).hidden).toBe(true);
    expect(splashOf(p).hidden).toBe(false);
  });

  it('Drag: `pointerdown` (Button 0) auf der Header + `pointermove` → `translate3d` auf der Karte; zweiter Drag setzt fort', async () => {
    const p = await page();
    await flush();
    await openSettingsViaMenu(p);
    const overlay = settingsOf(p);
    const card = dialogCardOf(overlay);
    const header = dialogHeaderOf(overlay);
    fixSize(overlay, 800, 600);
    fixSize(card, 440, 300);
    // Erster Drag: (400,300) → (430,280) ⇒ Offset (30, −20).
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 300, button: 0 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 430, clientY: 280 }));
    expect(card.style.transform).toBe('translate3d(30px, -20px, 0)');
    expect(card.classList.contains('is-dragging')).toBe(true);
    window.dispatchEvent(new Event('pointerup'));
    expect(card.classList.contains('is-dragging')).toBe(false);
    // Zweiter Drag setzt vom aktuellen Offset fort: (30,−20) + (10,−10).
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 430, clientY: 280 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 440, clientY: 270 }));
    window.dispatchEvent(new Event('pointerup'));
    expect(card.style.transform).toBe('translate3d(40px, -30px, 0)');
  });

  it('Drag wird an die Overlay-Grenzen geklemmt (max. = halbe Overlay−Karten-Differenz)', async () => {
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
    // Zweiter Drag in die Gegenrichtung, über die Grenze hinaus.
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 10, clientY: 10 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: -500, clientY: -500 }));
    // Basis (180,150) + (−510,−510) = (−330,−360) → geklemmt (−180,−150).
    window.dispatchEvent(new Event('pointerup'));
    expect(card.style.transform).toBe('translate3d(-180px, -150px, 0)');
  });

  it('`pointerdown` auf dem ✕-Button bzw. nicht-primärer Button (1) starten keinen Drag', async () => {
    const p = await page();
    await flush();
    await openSettingsViaMenu(p);
    const overlay = settingsOf(p);
    const card = dialogCardOf(overlay);
    const header = dialogHeaderOf(overlay);
    fixSize(overlay, 800, 600);
    fixSize(card, 440, 300);
    // ✕-Button: kein Drag-Start (auch wenn der Move danach käme).
    closeXOf(overlay).dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100, button: 0 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 160, clientY: 160 }));
    expect(card.style.transform).toBe('');
    expect(card.classList.contains('is-dragging')).toBe(false);
    // Nicht-primärer Button (1): kein Drag-Start.
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 100, button: 1 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 300, clientY: 300 }));
    expect(card.style.transform).toBe('');
    expect(card.classList.contains('is-dragging')).toBe(false);
  });

  it('`pointercancel` beendet den Drag (`.is-dragging` entfernt, Transform bleibt stabil)', async () => {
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
    // Weitere Moves werden ignoriert (Listener abgehängt).
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 600, clientY: 500 }));
    expect(card.style.transform).toBe(during);
  });

  it('Offset-Reset beim Schließen (Footer-Button und ✕); Reopen → zentriert (kein Transform)', async () => {
    const p = await page();
    await flush();
    await openSettingsViaMenu(p);
    let overlay = settingsOf(p);
    let card = dialogCardOf(overlay);
    const header = dialogHeaderOf(overlay);
    fixSize(overlay, 800, 600);
    fixSize(card, 440, 300);
    // Drag → Offset (30, −20), dann per Footer-Button schließen.
    header.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 300 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 430, clientY: 280 }));
    window.dispatchEvent(new Event('pointerup'));
    expect(card.style.transform).toBe('translate3d(30px, -20px, 0)');
    buttonIn(overlay, 'Schließen').click();
    await flush();
    expect(overlay.hidden).toBe(true);
    // Reopen → kein Transform (zentriert).
    await openSettingsViaMenu(p);
    overlay = settingsOf(p);
    card = dialogCardOf(overlay);
    expect(overlay.hidden).toBe(false);
    expect(card.style.transform).toBe('');
    // Zweiter Drag → Offset (10, −10), dann per ✕ schließen.
    const header2 = dialogHeaderOf(overlay);
    header2.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 300 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 410, clientY: 290 }));
    window.dispatchEvent(new Event('pointerup'));
    expect(card.style.transform).toBe('translate3d(10px, -10px, 0)');
    closeXOf(overlay).click();
    await flush();
    expect(overlay.hidden).toBe(true);
    // Reopen → wieder zentriert.
    await openSettingsViaMenu(p);
    expect(dialogCardOf(settingsOf(p)).style.transform).toBe('');
  });

  it('Splash: keine Header-Row, kein ✕ (bleibt fix zentriert)', async () => {
    const p = await page();
    await flush();
    const splash = splashOf(p);
    expect(splash.hidden).toBe(false);
    expect(splash.querySelector('.dialog-header')).toBeNull();
    expect(splash.querySelector('.dialog-close-x')).toBeNull();
  });
});

describe('<schematic-viewer> Ab Task 30: Plan-Grid deckt die gesamte Canvas-Fläche (Letterbox)', () => {
  /**
   * Frisches Viewport-`<g>` + Plan-Grid anlegen (die Komponente
   * rendert kein `.asc` im Test; `viewportEl`/`gridRectEl` werden
   * wie bei `renderSchematic()` gesetzt) — liefert das Grid-`<rect>`.
   */
  function installGrid(p: SpecPage): SVGRectElement {
    const v = viewer(p);
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    v.viewportEl = g;
    v.gridRectEl = null;
    v.installPlanGrid();
    if (v.gridRectEl === null) throw new Error('Plan-Grid nicht installiert');
    return v.gridRectEl;
  }

  /** `getBoundingClientRect()` des Canvas-SVG stubben (jsdom = 0×0). */
  function stubElSize(p: SpecPage, w: number, h: number): void {
    (
      svgOf(p) as unknown as {
        getBoundingClientRect: () => { width: number; height: number };
      }
    ).getBoundingClientRect = () => ({ width: w, height: h });
  }

  function gridAttrs(g: SVGRectElement): { x: number; y: number; w: number; h: number } {
    return {
      x: Number(g.getAttribute('x')),
      y: Number(g.getAttribute('y')),
      w: Number(g.getAttribute('width')),
      h: Number(g.getAttribute('height')),
    };
  }

  it('Hochkant-Element (300×500, vb 100×100, k=1, t=0): Letterbox — h ≈ 250, y ≈ −75', async () => {
    const p = await page();
    const v = viewer(p);
    v.k = 1;
    v.tx = 0;
    v.ty = 0;
    stubElSize(p, 300, 500);
    const g = installGrid(p);
    v.applyGridRect();
    const a = gridAttrs(g);
    // Sichtbar: s = min(3, 5) = 3 → {0, −33.33, 100, 166.67}
    // → Grid {−25, −75, 150, 250} (altes Verhalten: 150×150 bei −25).
    expect(a.w).toBeCloseTo(150);
    expect(a.h).toBeCloseTo(250);
    expect(a.x).toBeCloseTo(-25);
    expect(a.y).toBeCloseTo(-75);
  });

  it('jsdom-0×0 (kein Layout): Fallback → viewBox-basiert 150×150 (altes Verhalten)', async () => {
    const p = await page();
    const v = viewer(p);
    v.k = 1;
    v.tx = 0;
    v.ty = 0;
    const g = installGrid(p);
    v.applyGridRect();
    const a = gridAttrs(g);
    expect(a.x).toBeCloseTo(-25);
    expect(a.y).toBeCloseTo(-25);
    expect(a.w).toBeCloseTo(150);
    expect(a.h).toBeCloseTo(150);
  });

  it('`window`-resize nach Größen-Stub-Wechsel (500×300): Rechteck aktualisiert (w ≈ 250, h ≈ 150)', async () => {
    const p = await page();
    const v = viewer(p);
    v.k = 1;
    v.tx = 0;
    v.ty = 0;
    stubElSize(p, 300, 500);
    const g = installGrid(p);
    v.applyGridRect();
    stubElSize(p, 500, 300);
    window.dispatchEvent(new Event('resize'));
    const a = gridAttrs(g);
    // Sichtbar: s = min(5, 3) = 3 → {−33.33, 0, 166.67, 100}
    // → Grid {−75, −25, 250, 150} (x0 = −33.33, Rand 41.67).
    expect(a.w).toBeCloseTo(250);
    expect(a.h).toBeCloseTo(150);
    expect(a.x).toBeCloseTo(-75);
    expect(a.y).toBeCloseTo(-25);
  });
});
