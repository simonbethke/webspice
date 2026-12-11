# Task 49 — Docking-Framework für das Pane-Layout (geplant)

User-Request (2026-12-11, als Future Task notiert): Nach Task 48
(Split-Pane: Plot oben, Skematik unten) soll in diesem Bereich ein
**echtes Docking-Framework** eingeführt werden — Panes (Skematik, Plot,
spätere weitere) andockbar/teilbar/skalierbar anordnen.

## Offene Entscheidung (vor Umsetzung zu klären)
- **Vanilla** (CSS-Grid/Flex + eigene Drag-Handle/Resize-Logik im
  `app-root`) **vs. fertige Library** (z. B. Golden Layout,
  dockview o. ä.).
- AGENTS.md: „No new dependencies without asking" — eine Library
  braucht die explizite User-Entscheidung; bei Vanilla entfällt die.
- Abwägungskriterien: Bundle-Größe (WASM-App ist schon groß),
  Stencil-Verträglichkeit (Shadow DOM), Wartbarkeit,
  Touch/Pinch-Konflikte mit dem bestehenden Canvas-Viewport.

## Grober Rahmen (Detail specs erst nach der Entscheidung)
- Task-48-Pane (Plot oben / Skematik unten) als ersten Use Case
  abdecken: Pane horizontal verteilen (Resize-Handle), schließen/
  wieder öffnen, Zustand erhalten.
- Zielbild: mehrere Panes frei andockbar (oben/unten/links/rechts),
 mind. aber das Task-48-Layout als Default.

## Acceptance (vorläufig)
- Entscheidung Vanilla vs. Library ist dokumentiert (hier + Doku-
  Changelog), danach Spec verfeinert.
- GUI-Evidenz + Doku-Sync wie üblich.

## Nicht im Scope (v1)
- Tab-Gruppen, Floating-Panes, Persistenz über Sessions,
  Multiple-Schematic-Tabs.