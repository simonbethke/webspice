# 45 — Canvas: Stencil-Component (SVG-Host + Viewport)

Ziel: Der Zeichenbereich (SVG-Host, Pan/Zoom, Render-Anbindung) wird eine
eigene `ws-canvas`-Component. Härtester Schritt der Zerlegung:
`render.ts` rendert imperativ in einen Host — der Host zieht mit.

## Bestand (Audit 2026-12-08)
- `schematic-viewer` (`shadow: true`) hält den SVG-Host und ruft
  `renderSchematic(...)` / `renderSymbolPreview(...)` aus
  `web/src/render/render.ts` imperativ auf; Viewport-Logik
  (`viewport.spec.ts`, 26 Tests) im Viewer.
- Constraint (Docs „Verhalten <schematic-viewer>"): bewusste Vermeidung von
  `@State` — Re-Render würde imperativen SVG-Inhalt löschen.
- Zoom/Pan-Handler nutzen `el.shadowRoot`-Koordinaten (Task-Historie
  2026-11-28).

## Spec
- Neue Komponente `ws-canvas` in `web/src/components/core/ws-canvas/`,
  `shadow: true`:
  - besitzt den SVG-Host im Shadow DOM; rendent NICHT selbstständig,
    sondern exponiert imperativen Zugriff:
    - Property `ast` (Schematic-JSON) + `renderConfig` → bei Änderung
      (oder explizite Methode `requestRender()`) Aufruf von
      `renderSchematic` auf den eigenen Host.
    - Viewport-Logik (Pan/Zoom/Klemm-Grenzen) zieht mit
      (`viewport.spec.ts` migriert zu `ws-canvas.spec.ts`).
  - Events nach außen: `canvas-zoom` (Detail: k), `canvas-pan-end`,
    `canvas-click` (für spätere Selektion — v1: nur ausliefern wenn
    benötigt, sonst weglassen).
  - `render.ts` bleibt pure (AST → SVG DOM, unverändert); nur der
    Host-Referenzwechsel Viewer→Canvas.
- Viewer: entfernt SVG-Host + Viewport-Handler; hält AST/Modelldaten und
  gibt sie per Property an `ws-canvas`; Statuszeilen-Feedback (Zoom-
  Anzeige) via `canvas-zoom`-Event.
- Symbol-Preview (`renderSymbolPreview`, z. B. Bibliothek/Info): bleibt
  beim Viewer (eigene kleine Host-Elemente) oder nutzt
  `ws-canvas` im `preview`-Modus — Entscheid im Task, Begründung in Docs.
- Specs: `ws-canvas.spec.ts` neu (Host-Rendering, Zoom-Klemmung,
  Pan-Grenzen — migriert aus `viewport.spec.ts` + Viewer-Spec-Anteilen).

## Acceptance
- Rendering + Pan/Zoom pixelgenau wie zuvor (Vergleichsscreenshot
  geladener Schematic in `web/screenshots/`, Docs „Evidence").
- Alle viewport-Tests grün (migriert oder im Viewer verbleibend, mit
  Begründung).
- `npm run test` grün; docs-Update („Verhalten <schematic-viewer>",
  „ws-canvas", Changelog).

## Nicht im Scope
- Mehrere gleichzeitige Canvas (Split-View), Editing/Interaktion mit
  Bauteilen, Web-GPU-Rendering.
