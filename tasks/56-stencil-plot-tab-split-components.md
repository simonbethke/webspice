# Stencil-Komponenten: Plot-Host, Tab-Leiste, Ergebnis-Pane/Split-Divider

Hintergrund (User-Frage 2026-12-13): Graph (`.tran`-Plot), Tab-Leiste und
Split-Pane (Divider zwischen Plot und Skematik im `.tran`-Panel) sind keine
eigenen Stencil-Komponenten, sondern werden imperativ in `<app-root>` gebaut
(`renderTabBar()`, Result-Panel-Erzeugung + manueller Divider-Drag in
`app-root.tsx`). Grund war das dokumentierte Muster „the app root does not
re-render": imperativ gerenderte SVG-Inhalte dürfen keinen Stencil-Re-Render
auslösen (vgl. Task 46-Entscheid, Zeilen um „does not re-render" in den
Docs). Stencil-Komponenten existieren nur für `ws-button` (42), `ws-dialog`
(43), `ws-toolbar` (44), `ws-canvas` (45), `ws-taskbar` (52).

Ziel: die drei Bereiche als wiederverwendbare Stencil-Komponenten extrahieren
— nach dem `ws-canvas`-Muster (imperativer Render-Vertrag, pure Module
unverändert), nicht nach „alles deklarativ".

## Vorgeschlagene Komponenten

1. **`<ws-tab-bar>`** (`web/src/components/core/ws-tab-bar/`, `shadow: true`)
   - Tab-Leiste unter der Menüleiste: editierbarer Haupt-Tab + N
     read-only Ergebnis-Tabs, ✕ schließen, Aktivieren.
   - Quelle der Wahrheit bleibt der Job-/Tab-State in `app-root`; die
     Komponente rendert aus Props/`@Method`-Aktualisierung
     (analog `renderTabBar()`, aber gekapselt).
2. **`<ws-plot>`** (`web/src/components/core/ws-plot/`, `shadow: true`)
   - Plot-Host: SVG-Host + Gesten (`plot-gestures.ts` zieht mit —
     `attach`/`detach` gegen den Shadow-SVG) + View-State des Zoom.
   - Rendert über die **pure** `renderPlot()` aus `sim/plot.ts`
     (bleibt unverändert pure, wie `render.ts` beim Canvas).
   - Events nach außen z. B. `plot-view-change` (Doku-Name bei
     Implementierung festlegen); Netz-Klicks bleiben beim Result-Panel
     (nicht in dieser Komponente).
3. **Ergebnis-Pane mit Split-Divider** (`web/src/components/core/ws-result-panel/`
   oder als Teil von 1/2 — Zerlegung bei Implementierung festlegen)
   - `.tran`-Panel: Plot oben + ziehbarer Divider + Skematik unten
     (`[data-result-divider]`, `role="separator"`, Pointer-Capture,
     Clamps ≥ 100 px / Panelhöhe − 240 px); `.op`-Panel ohne Divider.
   - Die Skematik im Pane bleibt `renderSchematic()`-imperativ
     (Host-Ref), wie heute.
4. **`<ws-context-menu>`** (`web/src/components/core/ws-context-menu/`,
   User-Request 2026-12-13) — Rechtsklick-Kontextmenü
   - **Generisch**: die Menüeinträge kommen vom Consumer (Props/`@Method`),
     sind also davon abhängig, **worauf** geklickt wurde — die Komponente
     selbst kennt keine Menüinhalte. Öffnen am Cursor (Viewport-Clamp),
     `contextmenu`-Default unterdrückt; Schließen bei Auswahl, Außenklick,
     Escape. Auswahl meldet den Eintrag per Event nach außen; die Aktion
     liegt beim Consumer.
   - **Erster Einsatz** (einziger Eintrag bisher, in Plot UND Skematik):
     **„Zoom to fit view"** — setzt die Ansicht zurück auf den vollen
     Bereich (Plot: volle Datenrange, wie der bestehende
     Doppelklick-Reset; Skematik: initiale Ansicht). Der Eintrag wird nur
     gezeigt, wenn der Consumer ihn liefert — kein fest verdrahteter Text
     in der Komponente.
   - Wechsspiel mit Task 57: Rechtsklick *während eines laufenden Drags*
     bleibt Cancel (kein Menü); das Menü öffnet nur bei Rechtsklick ohne
     laufenden Gestrendrag.

## harte Vorgaben

- **Data-Attribute-Vertrag bleibt**: `app-root.spec.ts` (~226 KB) und die
  Docs queryen `[data-result-panels]`, `[data-result-panel]`,
  `[data-job-id]`, `[data-net]`, `[data-result-plot]`,
  `[data-plot-selection]`, `[data-result-divider]`, `[data-plot-labels]`
  u. a. Selektoren direkt — die extrahierte DOM-Struktur muss diese
  Selektoren unverändert erfüllen (gleiche Attribute, gleiche Reihenfolge
  wo Tests sie prüfen).
- **Kein Re-Render, der imperatives SVG zerstört**: Props ohne `@Watch`
  als reine Datenkanäle (ws-canvas-Muster), Render nur über explizite
  `@Method()`-Aufrufe/`requestRender` — kein `@State`-getriebenes
  Neu-Bauen des Plot-SVG.
- **Pure Module bleiben pure**: `sim/plot.ts`, `sim/netlist.ts`,
  `render.ts`; `plot-gestures.ts` darf nach `ws-plot/` ziehen (dann mit
  Spec), bleibt aber DOM-attach-DOM, kein Stencil.
- **Schrittweise**: eine Komponente pro Schritt, nach jedem Schritt
  `npm run test` grün + `npx tsc --noEmit` sauber; Reihenfolge
  Vorschlag: `ws-tab-bar` (einfachster Zuschnitt) → `ws-plot` →
  Result-Panel/Divider → `ws-context-menu` (erster Einsatz in Plot +
  Skematik erst dann verdrahtet).
- Keine neuen Dependencies, kein Rust, kein JSON/WASM-Contract, keine
  CSS-Verhaltensänderung (Styles ziehen mit: `app-root.css` →
  Komponenten-CSS, wo die Regeln hingehören — Host-Regeln bleiben beim
  Consumer). UI-Texte: nur der Kontextmenü-Eintrag „Zoom to fit view"
  (User-Wording) ist neu — i18n-Key vs. englischer Literal bei
  Implementierung in den Docs festlegen; sonst keine neuen Texte/i18n-Keys.
- `app-root.spec.ts` migrieren, wo Queries an die neue Struktur
  stoßen; pro neuer Komponente eigene Spec-Datei
  (Muster `ws-canvas.spec.ts`).

## Acceptance

- Vier Komponenten existieren mit eigenen Spec-Dateien; `app-root.tsx`
  enthält davon keinen imperativen Markup-Bau mehr (nur noch Komposition
  + State-Brücke).
- `npm run test` grün (Alle suites; Anzahl darf durch neue Spec-Dateien
  wachsen), `npx tsc --noEmit` sauber, `npm run build` grün.
- Verhalten pixel-/dom-identisch: die bestehenden `app-root.spec.ts`-
  Assertions (Tab-Wechsel, Divider-Drag/Clamps, Plot-Gesten, Netz-Klicks)
  laufen unverändert oder minimal angepasst.
- GUI-Evidenz: Screenshot pro extrahiertem Bereich in
  `web/screenshots/` + Eintrag „Evidence (GUI acceptance)" (DOM-
  verifiziert, wie üblich).
- Docs: neuer Abschnitt pro Komponente (Props/Events/Render-Vertrag),
  „Structure", „Required test cases", Changelog — synchron.

## Nicht im Scope

- Deklarative JSX-Umstellung des Result-Panels (bewusst imperatives
  Muster beibehalten).
- Refactoring von `app-root.tsx` über die drei Bereiche hinaus
  (Statusbar, Overlays, Engine bleiben).
- `ws-taskbar`/`ws-toolbar`/`ws-dialog`/`ws-canvas` angreifen.