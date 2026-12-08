# 46 — Application-Root: orchestriert Toolbar + Canvas, Statusbar, Engine

Ziel: `app-root` wird zur eigentlichen Application: orchestriert
`ws-toolbar` und `ws-canvas`, rendert die Statusbar, stellt die Engine
(WASM/rgspice) bereit. Der Monolith `schematic-viewer` wird überflüssig.

## Ausgangslage (nach Tasks 42–45)
- Vorhanden: `ws-button`, `ws-dialog`, `ws-toolbar`, `ws-canvas`.
- `app-root` (`web/src/app.tsx`) ist trivial (`<schematic-viewer>`);
  `index.html` referenziert `app-root` (Einstieg bleibt stabil).
- Engine: `ensureWasm()` aus `web/src/wasm.ts` (Modul-Singleton),
  bisher in `schematic-viewer.tsx:1322` aufgerufen; Simulation über
  `simulateOpCollect`.
- Statusbar: aktuell im Viewer (Lade-Status, Zoom-Anzeige, Fehler).

## Spec
- `app-root` (in `web/src/app.tsx` oder verschoben nach
  `web/src/components/core/app-root/` — bei Verschieben `index.html`/
  Components-Build unverändert, Tag bleibt `app-root`):
  - Composition: `ws-toolbar` (oben) + `ws-canvas` (Mitte) +
    `ws-dialog`-Instanzen (Settings/Export/Info/Bibliothek/Simulation/
    Wizard) + Statusbar unten.
  - Zustandslogik (geladenes Schematic/Symbol, aktiver Dialog, Sprache,
    Theme) zieht aus dem Viewer hierher; `menu-action`-Events der Toolbar
    und `dialog-close` werden hier behandelt.
  - Engine: `app-root` ruft `ensureWasm()` beim Load auf und hält den
    Engine-Status (`ready`/`error`); Unterkomponenten erhalten fertig
    geparste Daten per Property (kein eigenes WASM-Laden in Kind-
    komponenten). Simulation: `app-root` ruft `simulateOpCollect`,
    Ergebnis geht an das Sim-Dialog (Task 43).
  - Statusbar: Render im `app-root`-Template (einfaches div, keine eigene
    Component nötig); Daten via Properties/Events der Kinder.
- `schematic-viewer`: entfernen (inkl. nicht migriertem CSS-Anteil);
  seine Specs sind in Tasks 43–45 größtenteils auf die neuen Komponenten
  aufgeteilt, Rest hier aufräumen.
  Alternative (falls zu riskant): Viewer als dünne Kompatibilitätshülle
  über die app-Logik — im Task entscheiden, Docs begründen.
- i18n/Splash: Splash-Overlay (Task 43) von `app-root` gesteuert;
  Sprachwechsel (`applyLanguage`) bleibt imperativ, aber in app-root
  angesiedelt.

## Acceptance
- Vollfunktion wie zuvor: öffnen (Datei/DropZone/Wizard), Symbol-
  Bibliothek, Simulation, Export, Settings, Theme/Sprache, Zoom/Pan.
- E2E-Testpfad: `deploy.spec.ts` + migrierte Viewer-Specs grün.
- Screenshots (Gesamt-App, hell + dunkel) in `web/screenshots/`,
  Docs „Evidence (GUI-Abnahme)".
- Docs: „Struktur" final (Komponentenbaum app-root → toolbar/canvas/
  dialog/button), Changelog; „Verhalten <schematic-viewer>" umbenennen/
  aufteilen, was noch gültig ist.

## Nicht im Scope
- State-Management-Bibliothek (Redux o. ä.) — plain Properties/Events.
- Routing/Multi-View, Persistence über Session hinaus (IndexedDB bleibt
  wie in `symbol-library/idb.ts`).
