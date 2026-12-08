# 44 — Toolbar: Stencil-Component (Menüleiste + Menüs)

Ziel: Menüleiste aus dem Monolithen extrahiert: `ws-toolbar` mit
Menü-Panels, Actions als Events.

## Bestand (Audit 2026-12-08)
- `menubar`, `menu`, `menu-panel`, `menu-item`, `menu-separator`,
  `menu-title` in `schematic-viewer.tsx` + CSS.
- Menü-Aktionen triggern Viewer-Zustand (Datei öffnen, Dialoge, Sprache,
  Theme …) — aktuelle Kopplung: direkte Handler im Viewer.

## Spec
- Neue Komponente `ws-toolbar` in `web/src/components/core/ws-toolbar/`,
  `shadow: true`:
  - Render: Menüleiste (Datei/Bearbeiten/…-Labels via Property-Array oder
    Slot — Entscheid im Task, Tendenz: Property `menus: ToolbarMenu[]` mit
    `items: {labelKey, action, separator?}[]`, Labels i18n-schlüsselbasiert,
    Viewer übersetzt).
  - Open/Close-Logik (Klick togglt, Klick außerhalb schließt, Escape)
    internal; bei Auswahl: Event `menu-action` mit `detail.action`
    (String-Identifikator) an den Viewer.
  - Buttons: `ws-button` (Task 42), wo zutreffend.
- Viewer: empfangt `menu-action` und führt die bekannte Aktion aus
  (Handler-Logik bleibt beim Viewer, 1:1).
- Sprache/Splash-Besonderheit: Splash-Overlay (Task 43) bleibt Viewer-/
  App-Zustand, nicht Toolbar.
- Specs: `ws-toolbar.spec.ts` neu (Menü öffnen/außen-klick schließt,
  `menu-action`-Payload, Separator-Rendering); Viewer-Spec-Anteile für
  Menüs migrieren.

## Acceptance
- Menü-Verhalten identisch (alle Menüs, alle Aktionen funktionieren);
  Keyboard-Verhalten wie zuvor.
- Screenshot (offenes Menü) in `web/screenshots/`, Docs „Evidence".
- `npm run test` grün; docs-Update („Struktur", „ws-toolbar", Changelog).

## Nicht im Scope
- Kontextmenüs, Right-Click (bestehen nicht).
- Toolbar-Icons (Text-Labels wie heute).
