# Tasklog

Source of truth für Reihenfolge und Status der Tasks in `tasks/`.
Ein Task gilt als fertig, wenn: Code komplett, `docs/documentation.md` synchron,
`cargo clippy … -D warnings`, `cargo test` und `cargo fmt --all` sauber
(bei Web-Änderungen zusätzlich `npm run test` in `web/`).
Dann: Datum + Uhrzeit hier unter der Task-Headline in "Completed" notieren
und die Task-Datei löschen. Danach beginnt der nächste Task.

Reihenfolge: strikt aufsteigend nach Nummer.

## Pending

## Backlog
- GitHub Action Build+Deploy bei Push (ultimativ) (`tasks/backlog-github-action.md`)
  Unnummerierter Backlog-Punkt (User, 2026-11-14: „irgendwann später, nicht
  als Nächstes — einfach irgendein Task"). Bei Aktivierung mit der nächsten
  freien Nummer in „Pending" aufnehmen.

## Completed

### 60a - Rubber-Band-Follow-up: additiv + echter `sel-glow`, Union-Rect entfernt
2026-12-13 23:47 - User-Revision desselben Tages: (1) Das Live-Highlight
der Rubber-Band-Selektion nutzt den **echten Selektions-Glow**
(`sel-glow`) statt der separaten Klasse `sel-preview` (aus
`ws-canvas.css` entfernt); (2) rubber band ist **additiv**: der Glow-
Satz während des Ziehens ist die **Union** aus aktueller Selektion und
allen angeschnittenen Elementen — mit A+B selektiert, Rechteck um B+C
leuchten A, B und C schon vor dem Mouse-up, nach dem Release sind A, B
und C selektiert (`setSelection`-Union; kein Event, wenn nichts
dazukommt); ein Cancel (Rechtsklick/pointercancel) entfernt nur die
Preview-Glows, die bestehende Selektion behält ihren Glow; (3) das
weiße gestrichelte **Union-Rechteck** `[data-canvas-sel-rect]` um die
Auswahl wurde **entfernt** (User-Entscheidung) — `sel-glow` ist das
einzige visuelle Selektions-Feedback; das Drag-Overlay
(`[data-canvas-selection]`) bleibt. Umsetzung: `SEL_RECT_PAD`,
`selRectEl`, `updateSelRect`/`ensureSelRect`/`removeSelRect` + 3
Call-Sites raus; `updateSelPreview` additiv mit `sel-glow`
(Leaver verlieren den Glow), `cancelSelDrag` entfernt Glows nur von
nicht-selektierten Preview-Elementen, Release `setSelection(drag.
previewEls)`. Tests: `ws-canvas.spec.ts` — Object-Selection-Tests
ohne Union-Rect-Assertionen (CTM-Test beweist das World-Mapping über
den Glow), Rubber-Band-Block umgebaut (`sel-glow`, additiver
A+B/C-Szenario mit TEXT-Element, No-Op-Release ohne Event, Cancel
behält die Selektion) — 773 grün, tsc/clippy/fmt/build sauber.
GUI: `rubber-band-additive-0.2.13.jpeg` (DOM-verifiziert: Glow-Union
vor dem Release, alle drei nach dem Release selektiert, kein
Union-Rect, Status „Ausgewählt: 3 Objekte"). Version 0.2.13.

### 60 - Rubber-Band-Selektion (Ctrl/Cmd + Left-Drag)
2026-12-13 23:55 — User-Wunsch: Ctrl/Cmd + Links-Drag zeichnet ein
Selektions-Rechteck statt zu pannen; beim Mouse-up werden alle
Rechteck-Elemente **angeschnittenen** Elemente ausgewählt
(User-Clarification: Anschneiden reicht, keine volle Einfassung) und
sollen schon **während** des Ziehens live hervorgehoben werden.
User-Entscheidungen: Rubber-Band **ersetzt** die Selektion (nicht
additiv); Rubber-Band **gewinnt gegen den Symbol-Drag** (Ctrl+Drag auf
bereits-selected Symbol zeichnet das Rechteck). Umsetzung:
`selDrag`-Zustand in `<ws-canvas>` (Overlay = bestehendes
`[data-canvas-selection]`-Rechteck, Raw-Rect, 4-px-Arm-Schwelle,
`rect-drag`-Cursor ab 1 px), neue Klasse `sel-preview`
(`ws-canvas.css`, gedimmter Einzel-Layer-Glow) auf jedem `[data-sel]`-
Element mit schneidender World-BBox (inklusiv), `updateSelPreview`
pro Move, Release → `setSelection(previewEls)`; unterhalb der
Schwelle bleibt es der Ctrl+Click-Toggle; Rechtsklick/pointercancel
→ `cancelSelDrag()` (Overlay + Preview weg, Selektion unverändert);
Touch/Pinch unberührt. Tests: +6 Fälle („rubber-band selection"-Block
in `ws-canvas.spec.ts`) — alle 772 grün, tsc/clippy/fmt/build sauber.
GUI: `rubber-band-selection-0.2.12.jpeg` (echter Browser, DOM-
verifiziert: Live-Preview nur auf R27, dann beide, Release ersetzt
auf „Ausgewählt: 2 Objekte"); nicht visuell prüfbar (kein Image-
Input). Docs: „Object selection" → „Rubber-band selection",
„Required test cases", „Evidence (GUI acceptance)", Changelog.
Version 0.2.12.

### 59b — Follow-up Task 59: Selektion bleibt nach dem Drag; Wires umbiegen rechtwinklig mit Knick
2026-12-13 23:20 — User-Wünsche: (1) bei Mouse-up nach einem Symbol-
Drag bleibt die Selektion erhalten; (2) angehängte Wires laufen beim
Drag rechtwinklig (Nutzer-Entscheidung: „Umbiegen mit Knick" wie
LTspice, nur beim Drag — bestehende `.asc`-Wires behalten ihre
Geometrie). Umsetzung: `Wire.via` (web-seitige optionale Extension,
Rust-Parser emittiert sie nie; Konnektivität/Junctions/Netlist nutzen
nur die zwei Enden), `rerouteWirePoints` (L-Pfad: Segment am gezogenen
Ende behält die Original-Achse, ausgerichtete Enden → gerade, max. ein
Knick), Zwei-Enden-Wire translidiert starr (`via` inklusive). Jeder
Wire rendert jetzt als EIN `<polyline points>`; `pointOnWire`,
Result-Panel-Hit-Targets und Hover-Overlays laufen die `via`-Segmente.
Sticky-Selektion: `<ws-canvas>` merkt sich die `data-sym-index`es beim
Commit und stellt `sel-glow` + `canvas-selection` nach dem Commit-
Re-Render wieder her. Tests: +12 Fälle über 6 Spec-Dateien — alle 766
grün, tsc/clippy/fmt/build sauber. GUI: DOM-verifiziert im echten
Browser (orthogonale Live-Umbiegung, kein Pan, Selektion nach Release
erhalten) — KEIN Screenshot (Browser-Fenster nicht sichtbar, „needs a
visible tab"); in den Docs vermerkt. Docs: „Symbol drag (Task 59)",
Render-Tabelle, „Object selection", „Required test cases", Evidence,
Changelog. Version 0.2.11.

### 59a — Follow-up Task 59: Drag-Start auf dem ganzen Symbol-Rechteck (kein Panne mehr)
2026-12-13 23:05 — User-Report: Drag auf ein ausgewähltes Symbol panne
den Plan, das Symbol bewegt sich nicht. Ursache: der Drag-Kandidat
nutzte `closest('[data-sel="symbol"]')` auf dem Event-**Target** —
er feuerte nur bei Druck auf die dünnen Striche, während die
Selektion den geometrischen BBox-Test nutzt; Druck in das leere
Symbol-Innen fiel daher in den Panne. Fix: `onPointerDown` nutzt
denselben geometrischen Hit-Test (`selectionHitAt`, extrahiert aus
`handleSelectionClick`) — Druck im BBox-Bereich eines bereits
ausgewählten Symbols startet den Drag ohne Panne-Buchhaltung (ein
Druck zieht entweder das Symbol oder pannt den Plan, nie beides).
Tests: +1 Fall in `ws-canvas.spec.ts` (Press auf dem SVG im BBox →
Drag, kein Pan), CTM-Stub des 1:1-Pan-Tests um `inverse()` ergänzt —
alle 756 grün. GUI-Evidenz: `task59-drag-bbox-fix-2026-12-13.png`
(DOM-verifiziert: Viewport-Transform unverändert, Symbol + Wire-Enden
folgen). Docs: „Symbol drag (Task 59)", „Evidence (GUI acceptance)",
Changelog. Version 0.2.10.

### 59 — Symbole in der Editieransicht verschieben (Drag bei Selektion), Wires folgen
2026-12-13 22:55 — Ausgewählte Symbole im Haupt-Plan per Drag frei
(ohne Raster-Snap) verschieben; angehängte Wire-Enden folgen und bleiben
verkettet (Geraden = kürzester Weg). Nur ein Druck auf ein **bereits
ausgewähltes** Symbol startet den Drag (Arming bei 4 px
`PAN_START_THRESHOLD_PX`; ein Klick unterhalb bleibt Auswahlklikk);
Druck auf leerem/nicht ausgewähltem Raum bleibt Pan; Rechtsklick/
`pointercancel` bricht ab (Snapshot wiederhergestellt, kein Event).
Anhang: Wire-Ende innerhalb `PIN_TOLERANCE` eines Pins (Weltdaten via
`toWorld`, nur aufgelöste `.asy`-Pins). `<ws-canvas>` macht die Live-DOM-
Updates und feuert beim armen Release `symbol-drag-end`
`{indices, dx, dy}` (bubbles, composed); `<app-root>` wendet
`moveSymbolsWithWires()` auf den AST an + rendert neu (Selektion wird
gelöscht — bestehender DOM-basierter Selektionsvertrag; kein Undo).
Pure Logik in `web/src/edit/symbol-move.ts`; `render.ts` exportiert
`PIN_TOLERANCE` + `data-wire-index`/`data-sym-index`. Bekannte
Dokumentationsfolge: Junctions + Pins-Markierungen sind während des
Drags veraltet (beim Commit-Re-Render korrigiert). Tests: 21 neue
(`symbol-move.spec.ts` 13, `render.spec.ts` 1, `ws-canvas.spec.ts` 5,
`app-root.spec.ts` 2), alle 755 grün. GUI-Evidenz:
`task59-symbol-drag-2026-12-13.png` (DOM-verifiziert, kein Bild-Input).
Docs: „Symbol drag (Task 59)", „Required test cases", „Evidence (GUI
acceptance)", Changelog. Version 0.2.9.

### 58 — Kontextmenü „Edit“ auf SPICE-Direktiven + Dialog „Edit Simulation Command“ (`.op`/`.tran`)
2026-12-13 22:22 — Rechtsklick auf eine SPICE-Direktive im Haupt-Plan →
Kontextmenü-Eintrag „Bearbeiten…“ → Dialog „Edit Simulation Command“
(nur Tabs `Transient` + `DC op pnt`, nach
`docs/spec/ltspice_edit_simulation_command_dokumentation.md`):
(1) **`render.ts`**: `is_command`-TEXTe tragen `data-directive="1"` +
`data-directive-index` (Index in `ast.texts`) — reines Daten-Attribut,
kein JSON-Contract. (2) **`<ws-canvas>`**: neuer Prop
`directiveContextItems` (Callback pro Direktive, kein `@Watch`) +
`[data-directive]`-Hit-Test bei `contextmenu` (Treffer → Menü mit
`contextItems` + Callback-Einträgen; `context-select` neu gefeuert mit
`{id, directiveIndex}`, Original gestoppt). (3) **`<app-root>`**:
Edit-Eintrag nur für `.tran`/`.op` (erster Token, `;`-Kommentar wie im
Netlist-Generator weg); Dialog (`[data-sim-cmd]`, Escape-Kette:
**oberste**) mit Feldern/Checkboxen (Transient), Syntax-Zeile,
editierbarem Textfeld (`Tprint = 0`-Konvention), „last change wins“
zwischen Feldern und Textfeld, ungültiger Text → `.sim-cmd-invalid`
(rot) + `OK` deaktiviert (Heilung: Text korrigieren oder Control
ändern), minimale Validierung (`Tstop`), `OK` schreibt die Direktive
**in Place** in den AST (`!`-Präfix wieder ergänzt, Position/
`align`/`size` bleiben) + Re-Render. (4) **Pure Logik**
`web/src/sim/sim-command.ts` (`parseSimCommand`/`formatSimCommand`/
`isValidTstop`/`SIM_COMMAND_SYNTAX`). (5) **i18n**: 20 neue Keys
(`ctxEditDirective`, `simCmd*`; de/en). Tests: `sim-command.spec.ts`
(neu), `render.spec.ts`, `ws-canvas.spec.ts`, `app-root.spec.ts`
(7 neue) — `npm run test` grün (**733/733, 27 Suites**),
`npx tsc --noEmit` sauber, `npm run build` grün. Rust unverändert
(nur Versions-Bump): `cargo clippy … -D warnings`, `cargo test`,
`cargo fmt --all` sauber. GUI-Evidenz: `simcmd-context-menu-…`,
`simcmd-dialog-tran-…`, `simcmd-ok-updated-…` (DOM-Verifikation, kein
Bild-Input). Docs: „Simulation Command Dialog (Task 58)“, „Canvas
component (Task 45)“, „Structure“, „Required test cases“, „Evidence
(GUI acceptance)“, Changelog. Version **0.2.7** (`Cargo.toml` +
`web/package.json`).

### 56 — Stencil-Komponenten: Plot-Host, Tab-Leiste, Ergebnis-Pane/Split-Divider, Kontextmenü
2026-12-13 19:36 — Vier wiederverwendbare Stencil-Komponenten
(`shadow: true`) aus dem imperativen Markup in `app-root.tsx`
extrahiert (User-Wunsch 2026-12-13); `app-root.tsx` behält
Komposition + State-Brücke (ws-canvas-Muster, Re-Render-Schutz):
(1) **`<ws-tab-bar>`** — deklarativ (Props `mainLabel`/`tabs`/
`activeTab`/`closeLabel`, Events `tab-activate`/`tab-close` `{id}`);
`renderTabBar()` wird Prop-Sync, Host behält `[data-tab-bar]`.
(2) **`<ws-plot>`** — Props `result`/`emptyText`/`height` (@Watch)/
`renderConfig`/`contextItems`, `@Method requestRender`/`resetView`,
Event `plot-legend-click` `{curve}`; besitzt den Plot-View-State
(`PlotView | null`) + Breite-ResizeObserver; `plot-gestures.ts`
dorthin gewandert — Handle `{detach, isDragging, rightClickCancel}`
(One-Shot-Flag: Rechtsklick während laufendem Drag = Abbruch, kein
Menü — Task-57-Wechsspiel). (3) **`<ws-result-panel>`** — der ganze
Panel-Inhalt (Skematik, Hit-Targets, Ganz-Netz-Highlight, DATAFLAG-
Labels, Hover-Hinweis, OP-Report, Warnungen, Divider-Drag inkl.
Measure-Before-Freeze + Clamps), imperativ gebaut; Props
`job`/`symbols`/`renderConfig` + aufgelöste Texte;
`result-pan-zoom.ts` dorthin gewandert — Handle ergänzt `resetView`;
eigener `<ws-context-menu>` für die Skematik. (4)
**`<ws-context-menu>`** — generisch (`@Method openAt(x, y, items)`/
`close()`, Event `context-select` `{id}`, Viewport-Clamp, schließt
per Auswahl/Outside-Klick/Escape, kein hartcodierter Text); erster
Eintrag **„Zoom to fit view"** (neuer i18n-Key `ctxZoomFit`, de/en
identisch) in Plot (voller Datenbereich) + Ergebnis-Skematik
(Initiale Ansicht); der Haupt-Plan (`<ws-canvas>`) bleibt unberührt.
- **Sprachwechsel**: `applyLanguage()` weist die Text-Props der Panels
  neu zu; Panel-`@Watch` wendet sie auf den gebauten Inhalt an
  (kein Rebuild). **Docs-Korrektur**: `data-job-id` sitzt auf der
  Taskbar-Zeile, nicht auf dem Ergebnis-Panel-Host.
- **Tests**: vier neue Spec-Dateien + gewanderte Gesten-Specs
  (Handle-Vertrag); `app-root.spec.ts` migriert (Shadow-Root-Queries,
  Assertionen unverändert/minimal angepasst); `npm run test` grün —
  **687/687, 26 Suites**; `npx tsc --noEmit` sauber; `npm run build`
  grün. Rust unverändert: `cargo clippy … -D warnings`,
  `cargo test -q` (96+1+20+1), `cargo fmt --all` sauber.
- **GUI-Evidenz** (DOM-verifiziert; Screenshots nicht visuell prüfbar
  — kein Bild-Input): `task56-result-panel-2026-12-13.jpeg` (Tab-
  Leiste + Plot 4.6–5.4 V/0–6 ms + Divider + Skematik),
  `task56-context-menu-plot-2026-12-13.jpeg` (Plot-Menü; E2E: Wheel-
  Zoom → Rechtsklick → „Zoom to fit view" → Ticks zurück zur
  Basis-Ansicht), `task56-context-menu-schematic-2026-12-13.jpeg`
  (Skematik-Menü; Auswahl → `translate(0 0) scale(1)`; nach
  abgeschlossenem Pan öffnet das Menü weiterhin),
  `task56-divider-drag-2026-12-13.jpeg` (Plot 400 → 160 px,
  Schematic fixiert bei 706 px, `flex: 0 0 auto`). E2E mit
  `tmp/tran-ref.asc` (V1 5 V + R1 1k, `.tran 20u 10m`) +
  Bibliotheks-Zip (3 Symbole) im In-App-Browser. **Befund**: der
  Stencil-lazy-`@Method`-Proxy stellt `openAt()` um einen Frame
  verzögert (Menü-Div erst nach der nächsten rAF) — im Usage
  unsichtbar; Spec-Tests spülen das über `waitForChanges()` weg.
  Kein Code-Bug (verifiziert via Direct-Call + rAF-Warten).
- **Docs**: vier neue Komponenten-Abschnitte, „Structure", „Behavior
  of `<app-root>`", „Read-only result viewer", „Required test
  cases" (Block „From Task 56"), „Evidence (GUI acceptance)"
  (4 Einträge), Changelog.
- **Version 0.2.0** (User-Wunsch: Minor-Sprung von 0.1.x —
  `Cargo.toml` + `web/package.json`).
- Task-Datei `56-stencil-plot-tab-split-components.md` mit Abschluss
  gelöscht.

### 57 — Plot/Plan-Follow-ups: einheitliches Gesten-Modell, Zoom-Out-Limit, neue Rechteck-Regel, 0V-Linie, Divider ohne Rescale
2026-12-13 15:49 — Fünf User-Requests (2026-12-13), nur Web, kein Rust,
keine neuen i18n-Keys: (1) **Einheitliches Gesten-Modell** — Plot und
Ergebnis-Schematic: Links-Klick + Drag **pannt**, Mittel-Klick + Drag
**zoomt ins Rechteck** (auch in der Skematik, neu), Rad/2-Finger-Pinch
**zoomt**, Rechtsklick **bricht** einen laufenden Drag ab, Doppelklick
setzt zurück (Plot); Space-Pan **überall entfernt** (keine Key-Listener,
keine `space-pan`-Klasse). `plot-gestures.ts` neu geschrieben
(lokaler 2-Finger-Pinch — die `viewport.ts`-Pure-Funktionen passen
nicht auf die Datenkoordinaten-Ansicht); Skematik-Mittel-Drag-Rechteck
gemappt auf `k`/`tx`/`ty`. (2) **Zoom-Out-Limit** — Wheel-Zoom-Out im
Plot-Bereich klemmt am vollen Datenbereich (`PlotModel.fullRange`,
Rand-Clamp pro Achse); Ausnahmen: y-Achsen-Streifen-Rad zoomt y
**frei**, x-Achsen-Streifen bleibt geclampt; Rechteck-Zoom
safety-geclampt, Pan bleibt unbegrenzt. (3) **Neue Rechteck-Regel**
(ersetzt „expanded — never shrunk"): das Rechteck behält die
Viewport-Aspekt, **keine Dimension über den Mouse-Offset**
(`w = min(|dx|, |dy| × aspect)`, `h = w / aspect`), verankert am
**top-left der Press-/Cursor-Box** (alle vier Richtungen);
degenerierter Drag (eine Dimension 0) → kein Zoom, **kein Overlay**.
(4) **0V-Linie** — horizontal, gestrichelt (`plotZeroLineDash`,
Default `"6 4"`; Farbe `plotGridColor`), volle Plotbreite,
Hintergrund-Layer (`[data-plot-zero-line]`), gezeichnet solange
`yMin ≤ 0 ≤ yMax` (Randfall `yMax === 0` inklusive). (5) **Divider
ohne Rescale** — der Divider-Drag skaliert den Plan nie neu:
Schematic-Höhe friert beim ersten Drag mit echtem Layout ein
(inline `flex: none` + gemessene px), Clip-Wrapper
`.result-schematic-area` clipped — Drag nach unten schiebt den Plan
aus dem Viewport, Drag nach oben zeigt leeren Raum. Cursor-Regeln:
idle = Pfeil, Netz-Hover = `copy`, Pan-Drag = `grab`, Rechteck-Drag
= `crosshair` (`.rect-drag`), Divider = `row-resize`.
- **Bugfixes aus den neuen Tests**: Auswahl-Overlay erst nach dem
Degeneracy-Check anlegen (Plot + Skematik — degenerierter Drag lässt
kein leeres Overlay zurück); Skematik-Rechteck-Release mappt
Client-px über `clientToViewBox` vor `k1`/`t'` (zuvor viewBox-
Einheiten); x-Achsen-Streifen-Wheel-Zweig bekommt den `sameView`-
No-Op-Guard.
- **Tests**: `npm run test` grün — **637/637, 22 Suites**
(`plot-gestures.spec.ts` neu geschrieben, `result-pan-zoom.spec.ts`,
`app-root.spec.ts`, `plot.spec.ts` neue `fullRange`- + `0 V line`-
Blöcke, `render.spec.ts` Strict-Config mit `plotZeroLineDash`).
`npx tsc --noEmit` + `npm run build` grün. Rust unverändert:
`cargo clippy … -D warnings`, `cargo test -q` (96+1+20+1),
`cargo fmt --all` sauber.
- **GUI-Evidenz** (DOM-verifiziert; Screenshot nicht visuell prüfbar
— kein Bild-Input): `plot-gestures-zeroline-2026-12-13.jpeg`
(`sine-demo.asc`: V1 `SINE(0 5 1k)` + R1 1k, `.tran 1u 5m`,
Bibliothek `sym.zip` 60 Symbole, Job „Fertig", Netz 1 → `v(1)`):
Links-Pan (+60 px Inhalt folgt, `panning` → `grab`, Doppelklick-
Reset), Mittel-Rechteck-Zoom (in den Bereich 0.8–1.4 ms / 1.5–3.5 V,
`rect-drag` → `crosshair`), rein horizontaler Drag → kein Zoom/kein
Overlay, Wheel-Clamp (Zoom-Out am vollen Bereich = No-Op), y-Streifen
freier Zoom-Out (−4…4 V → −10…10 V), x-Streifen geclampt, 0V-Linie
(Dash `6 4`, Grid-Farbe, y = 192 zentriert, DOM-Reihenfolge
grid → zero → axes), Divider-Drag (Plot 400 → 350 → 254 px,
Schematic fixiert bei 1435 px — viewBox unverändert), Rechtsklick-Abbruch
(Plot + Skematik: Overlay weg, Zoom erhalten), Netz-Hover `copy`,
Divider `row-resize`, Space = No-Op.
- **Docs**: „Plot zoom/pan/units" (Gesten-Modell, Zoom-Limits,
Rechteck-Regel, 0V-Linie), „Read-only result viewer" (Cursor-
Regeln, Divider ohne Rescale), „Render configuration"
(`plotZeroLineDash`), „Required test cases", „Evidence (GUI
acceptance)" (1 Eintrag), Changelog.
- Task-Datei `57-plot-zoom-rect-zeroline-divider.md` mit Abschluss
gelöscht.

### 55 — Ergebnis-Tab: Hover-Highlight, Cursor-Regeln (inkl. Space-Pan), ziehbarer Plot/Schematic-Divider
2026-12-13 00:59 — Drei User-Follow-ups (2026-12-13), nur Web, kein Rust,
keine i18n-Keys: (1) **Hover-Highlight** — die klickbaren `.tran`-Hit-Targets
(Litze + FLAG-Kreise) bekommen die Klasse `result-hit`; CSS `:hover` legt einen
halbtransparenten weißen Overlay drüber (`stroke-opacity: 0.55` /
`fill-opacity: 0.4`) — die Targets sitzen direkt auf der gezeichneten Litze.
`.op`-Targets (Hover-Hinweise) bleiben unverändert. (2) **Cursor** —
`.result-schematic` verliert das dauerhafte `grab` (jetzt `default`);
`copy` über `.tran`-Hit-Targets; die `panning`-Klasse (→ `grab`) kommt erst
bei der ersten ≥1-px-Bewegung (`DRAG_CURSOR_THRESHOLD_PX`, nicht mehr bei
pointerdown — ein reiner Klick ändert den Cursor nie); **Space halten** fügt
`space-pan` hinzu (→ `grab` auf der ganzen Skematik, schlägt `copy`) und der
Netz-Toggle-Click-Handler ignoriert Klicks (Drag ist die einzige Wirkung).
Document-level keydown/keyup in `attachResultPanZoom` (ignoriert
interaktive Elemente input/textarea/select/button/a/contenteditable,
`preventDefault` gegen Seite-Scrollen, entfernt bei detach). (3) **Ziehbarer
Divider** — `[data-result-divider]` (`role="separator"`, `row-resize`,
Pointer-Capture) zwischen Plot und Skematik im `.tran`-Panel; Ziehen rendert
den Plot mit neuer Höhe neu (`renderPlot`-Höhen-Parameter existierte schon,
jetzt via `plotHeight`); Clamps ≥100 px und Panelhöhe − 240 px
(Schematic-`min-height`). `.op`-Panel ohne Divider.
- **Tests**: `npm run test` grün — **577/577, 21 Suites** (+9 neue:
  `result-pan-zoom.spec.ts` Space-Pan-Modus/`panning`-Timing/Detach,
  `app-root.spec.ts` Divider-Reihenfolge/Drag/Clamps, `result-hit`-Klasse,
  Space-Click-Suppression). `npm run build` grün.
- **GUI-Evidenz** (DOM-verifiziert; Screenshots nicht visuell prüfbar —
  kein Bild-Input): `task55-01-hover-brighten-2026-12-13.jpeg` (Pointer auf
  Litze `out`: `:hover` true, `stroke: rgb(255,255,255)`/`stroke-opacity:
  0.55`, Cursor `copy`), `task55-02-divider-resized-2026-12-13.jpeg`
  (Drag: Plot `height` 400→300, viewBox `0 0 774 400`→`0 0 774 300`;
  Order plot→divider→schematic, `role="separator"`; Clamps live: 100 min /
  892 max; `pointerup` beendet), `task55-04-panning-2026-12-13.jpeg`
  (Drag ≥1 px: `panning` + Cursor `grab`, Plan pannt; reiner Klick setzt
  die Klasse nie). Space-Modus live verifiziert (keydown → `space-pan` +
  `grab` auf Skematik und Targets, Klick toggelt keine Kurve, keyup entfernt)
  — kein eigener Screenshot (unterscheidet sich von 02 nur per Cursor/
  Klasse). Docs: „Read-only result viewer", „Plot in the result tab",
  „Required test cases" → „From Task 55", „Evidence (GUI acceptance)"
  (3 Einträge), Changelog.

### 54 — UI-Follow-ups: Ergebnis-Grid, Edit-Tab-Layout, Timer raus, Analyse-Typ, Toast, Wizard-/Splash-Footer, Build-Zeile
2026-12-13 00:16 — Zehn User-Follow-ups auf Tasks 52/53, alle umgesetzt:
(1) **Plan-Grid im Ergebnis-Tab**: `result-pan-zoom.ts` installiert
`<defs>`+`<pattern>`+`rect.plan-grid` als erste Kinder des Viewport-`<g>`
(spiegelt `<ws-canvas>.installPlanGrid`), eindeutige Pattern-ID pro Panel
(`plan-grid-<n>`), Bounds folgen dem Transform. (2) **Edit-Tab-Layout-Bug**:
`.result-panels` blieb bei aktivem Plan-Tab sichtbar und belegte die obere
Hälfte → Container verborgen wenn `activeTab === 'main'`
(`syncResultPanels()` + Init-Call in `componentDidLoad` + CSS
`.result-panels[hidden] { display: none; }`). (3) **Kein Timer mehr**:
`.tran` = determinierter Balken (`time/tstop`) + Festbreiten-Prozent
(`.taskbar-pct`, `min-width: 3.5em`, sprachneutral); `.op` =
indeterminate, ohne Prozent; Dauer-Text erst beim Finish. (4) **Analyse-Typ
pro Auftrag**: Job-Zeile „Auftrag N · <analyse>" via neuem puren
`firstAnalysisLine(netlist)` (`netlist.ts`, Keywords `.op .ac .dc .tran
.noise .tf .sp`, gleiche Kommentar-Regel wie `hasTranDirective`) in
Taskbar-Zeilen + Toast. (5) **Ergebnis-Button nur in der Drop-up-Liste**,
nicht in der Taskbar-Leiste. (6) **Completion-Toast** unten rechts bei
`done` (Heading „Ergebnis fertig", Job-Zeile, „Zeigen" öffnet/fokussiert
das Ergebnis-Tab + verwirft, ✕ verwirft ohne Sprung; 8 s
Auto-Dismiss `TOAST_DISMISS_MS`; `error` → kein Toast; ein Toast zur
Zeit; `componentWillUnmount` räumt `toastTimer` ab). (7) **Wizard-Footer**:
„Später" links, „Weiter" rechts (`space-between`). (8) **Splash ohne
Bibliothek**: weder „Schematic öffnen" (primary `hidden`) noch
„Bibliothek einrichten" (Button entfernt). (9) **Splash-Footer**:
„Später" links + „Schematic öffnen" rechts (rechts nur bei Bibliothek).
(10) **Versions-/Build-Zeile** unter dem Splash-Text: `v<version> · Build
<YYYY-MM-DD HH:mm>` via neuem `web/build-info.cjs` (generiert
`src/build-info.ts`, committed; Build-Skript:
`npm run build-wasm && node build-info.cjs && stencil build && node
copy-index.cjs`). Rust unverändert.
- **Tests**: `npm run test` grün — **568/568, 21 Suites** (neue Task-54-
  Tests in `app-root.spec.ts`, `ws-taskbar.spec.ts`, `netlist.spec.ts`,
  `result-pan-zoom.spec.ts`; Grid-Bounds-Fallback 100×100 → x/y −25,
  w/h 150; Zoom/Pan-ViewBox `0 0 200 100` → nach Zoom x=−30/y=−10/w=240/
  h=120, nach Pan x=−34). `npm run build` grün (`build-info.ts`
  regeneriert, `BUILD_VERSION='0.1.0'`).
- **GUI-Evidenz** (DOM-verifiziert; Screenshots nicht visuell prüfbar —
  kein Bild-Input): `task54-01-splash-2026-12-13.png` (Versionszeile
  `v0.1.0 · Build 2026-12-13 00:07`, Footer skip-links/primary-rechts,
  kein Setup-Button/.splash-actions), `task54-02-toast-2026-12-13.png`
  (Toast „Ergebnis fertig", Job-Zeile „Auftrag 3 · .tran 0 10m 0 20u"),
  `task54-03-taskbar-list-2026-12-13.png` (Zeilen label+analyse+status+
  dauer+ergebnis-button; kein Bar-Result-Button),
  `task54-04-result-tab-grid-2026-12-13.png` (Plan-Grid `plan-grid-1`,
  defs+rect erste Kinder, Canvas versteckt),
  `task54-05-main-tab-full-canvas-2026-12-13.png` (`.result-panels`
  `display:none`, Canvas volle Höhe 61→1201),
  `task54-06-running-progress-2026-12-13.png` (determinierter Balken,
  `pctText` „12 %"/„46 %", Fill-Breite, kein Timer),
  `task54-07-no-library-wizard-splash-2026-12-13.png` (No-Library-Start:
  Splash ohne primary/setup, Wizard-Footer space-between „Später" links/
  „Weiter" rechts). Bibliothek danach per Wizard-Zip-Import
  (`demo-symbols.zip`) wiederhergestellt (IDB `res`+`voltage` verifiziert).
- **Docs**: „Run state in the task bar", „Simulation progress",
  „Job queue", „Task bar", „Tab-Modell", „Read-only viewer",
  „Completion toast", „Start Experience", „Required test cases"
  (Task-42/52 + „From Task 54"-Blöcke), Changelog, „Structure",
  „Evidence (GUI acceptance)" (7 Einträge).
- Task-Datei `54-ui-followups.md` mit Abschluss gelöscht.

### 53 — Ergebnis-Tab-Follow-ups: Tab-Stil, Scrollbar, Pan/Zoom, Plot-Breite, Taskbar in der Status-Bar
2026-12-12 23:21 — User-Feedback auf Task 52 (vier Punkte), alle umgesetzt:
(1) **Tab-Kasten weg**: `.tab-label`-Buttons bekommen einen UA-Reset
(transparent, kein Border, geerbte Schrift) — der weiße/grauer Kasten
(`buttonface` + outset-Border) ist weg. (2) **Scrollbar weg**:
`box-sizing: border-box` auf `.result-schematic`/`.result-plot`
(`width: 100%` + 1 px Border ergaben 2 px Überlauf bei `content-box`).
(3) **Pan/Zoom im Ergebnis-Panel**: neues Modul
`web/src/components/core/app-root/result-pan-zoom.ts`
(`attachResultPanZoom(svg, viewport)`) — gleiches Gesten-Modell wie
`<ws-canvas>` (Drag-Pan mit 4-px-Schwelle + Late-Capture, Wheel-Zoom
×1.25 um den Cursor, 2-Finger-Pinch), gleiche pure Mathik aus
`ws-canvas/viewport.ts`; Transform auf dem Viewport-`<g>`. Standklicke
treffen weiter die Ziele (`.tran`-Kurven-Toggle, `.op`-Hover-Hints).
(4) **Plot volle Breite**: die gemessene `plotSvg.clientWidth`
(Fallback `PLOT_WIDTH` ohne Layout) geht an `renderPlot`;
`ResizeObserver` (jsdom-guarded) rendert bei Breitenänderung neu.
(5) **Taskbar in die Status-Bar** („Progress links, Daten rechts"):
`<ws-taskbar>` dockt als Flex-Item links in `.status`; die Parse-Daten
liegen rechts in `.status-data` (`margin-left: auto`); Drop-up-Liste als
absolutes Overlay (`bottom: calc(100% + 6px)` relativ zum Taskbar-Host,
z-index 40) — Status-Bar-Höhe bleibt konstant (55 px verifiziert);
Taskbar verliert Kasten-Stil; `.status[hidden] { display: none }` gegen
die Flex-UA-Überschreibung; `setStatus`/`renderStatus` schreiben in den
`.status-data`-Span (`statusDataEl`, vor `applyLanguage` gebunden).
Rust unverändert.
- **Tests**: `npm run test` grün — **554/554, 21 Suites**
  (`result-pan-zoom.spec.ts` neu: 7 Tests — Wheel-Anker-Invariante,
  Schwellen-Pan, Standklick überlebt, Fremdtasten, Pinch-Konstant-/
  Spreiz-Fall, Detach; `app-root.spec.ts` Task-52-Suite: Status-Bar-
  Struktur + Plot-Breite-Fallback/messung). `npm run build` grün.
- **GUI-Evidenz** (DOM-verifiziert; Screenshots nicht visuell prüfbar
  — kein Bild-Input): `task53-01-result-tab-tran-2026-12-12.png`
  (`.tran`-Ergebnis-Tab: Tab-Labels ohne Kasten, Panel ohne
  Horizontal-Scrollbar, Plot viewBox `0 0 774 400` = gemessene Breite,
  Pan/Zoom live: Wheel → `scale(1.25)`, Drag-Pan, Netz-Klick toggelt
  `v(out)`; `.op`-Panel im gleichen Lauf: Label „5 V", OP-Report,
  Hover-Hint `v(out) = 5.000 V`, Pan/Zoom koexistieren),
  `task53-02-status-bar-taskbar-list-2026-12-12.png` (Drop-up-Liste
  offen: rows „Auftrag 2 Fertig / Auftrag 1 Fehler", Liste absolut,
  Status-Bar-Höhe bei offener/geschlossener Liste konstant 55 px).
  Docs: „Asynchrone Simulations-Aufträge (Task 52)" (Task-bar-,
  Read-only-Result-Viewer-, „Run state in the task bar"-Abschnitte),
  „Statuszeile", „Structure", „Evidence (GUI acceptance)", Changelog.

### 52 — Asynchrone Simulations-Aufträge: Job-Queue, Task-Leiste, Ergebnis-Tabs
2026-12-12 22:50 — Simulation läuft als asynchrone „Aufträge"
(User-Request 2026-12-12, Planungsgespräch): rgspice bleibt WASM in
der Seite — der bestehige geteilte Worker (`web/src/wasm.ts`,
`simulateOpProgress`) ist der formalisierte Simulations-Service, kein
externer Dienst. **Phase A** `web/src/sim/job-queue.ts` (PURE wie
`netlist.ts`): `JobQueue` mit injizierter `run`-Funktion, FIFO/seriell
(ein Lauf zur Zeit), `queued → running → done | error`,
`onChange`/`onJobProgress(jobId, …)`, IDs `job-<n>`, RAM-only;
Auftragstypen `SimJob`/`SimJobStatus` in `types/sim.ts` (Snapshot =
Tiefkopie des AST zum Submit). **Phase B** Tab-Architektur in
`<app-root>`: Tab-Leiste unter der Menüleiste — ein editierbarer
Haupt-Tab + N read-only Ergebnis-Tabs (imperativ gebaut, ✕ schließen,
Liste = Quelle / Tab = Ansicht, Result-Button fokussiert vorhandene
Tabs, Submit nur vom aktiven Edit-Tab); Ergebnis-Viewer =
`renderSchematic(snapshot)` + Ergebnis-Layer (`.op`: DATAFLAG-Labels +
Hover-Hints + OP-Report `formatOpReport`; `.tran`: Plot oben +
Netz-/Legend-Klicks); Fehler-Dialog (`[data-sim-error-dialog]`,
topmost in der Escape-Kette): Run-Fehler = fail-fast-String über den
Result-Button des fehlgeschlagenen Auftrags (kein Auto-Open),
Generator-Fehler = Multi-Error-Liste direkt (kein Auftrag).
**Phase C** `<ws-taskbar>` (unten rechts, presentation-only wie
`ws-toolbar`): Running-/Fertig-/Fehler-Text, Wanduhr (100 ms, stoppt
beim ersten `.tran`-Sample) bzw. `t = …` + indeterminate→determinate
(Task-50-Mechanik), Drop-up-Liste (neueste zuerst, Status +
`Dauer: X,X s` + Result-Buttons), Props `jobs/activeText/timerText/
progress/listAria/resultText`, Event `taskbar-action`;
**Simulations-Dialog entfällt** (i18n `sim*`-Keys entfernt, neue
`task*`/`tab*`-Keys de/en; „Ergebnis kopieren" out of scope —
`formatTranCsv` bleibt unbenutzt). Rust unverändert;
`web/src/components/core/app-root/app-root.{tsx,css,spec.ts}` umgehängt.
- **Tests**: `npm run test` grün — **545/545, 20 Suites**
  (`job-queue.spec.ts`, `ws-taskbar.spec.ts` neu;
  `app-root.spec.ts` Task-52-Suite ersetzt die Sim-Dialog-Suite;
  Render-Drain der Taskbar-Props via `waitForChanges`).
- **GUI-Evidenz** (DOM-verifiziert; Screenshots nicht visuell prüfbar
  — kein Bild-Input): `task52-01-taskbar-done-2026-12-12.jpeg`
  (Taskbar „Fertig" + „Dauer: 0,0 s" nach zwei Läufen),
  `task52-02-taskbar-list-2026-12-12.jpeg` (Drop-up-Liste, newest
  first), `task52-03-result-tab-2026-12-12.jpeg` (Ergebnis-Tab
  „Ergebnis 1" aktiv, Canvas versteckt, DATAFLAG-Label „5 V",
  OP-Report des 5-V-Teilers physikalisch korrekt: `V(out): 5`,
  `V(mid): 2.5`, `I(R1): 0.0025`). E2E mit Demo-Teiler (`teiler.asc`,
  2-Symbol-Zip-Import `res`+`voltage`) im In-App-Browser; Befund
  nebenbei: DATAFLAG muss top-level stehen (sonst landet er in
  `Symbol.extras`, wie echte LTspice-Dateien auch).
- **Docs**: neuer Abschnitt „Asynchrone Simulations-Aufträge
  (Task 52)", „Result Display on the Schematic" (Run-State/Progress/
  OP-Report/Copy-result), „Required test cases" („From Task 52"),
  Dateibaum, „Evidence (GUI acceptance)" (3 Einträge), Changelog.
- Task-Datei mit Abschluss gelöscht.

### 51 — Lumex-Baseline & Layer-Isolation
2026-12-12 10:09 — Reine Messung (kein Code-Change): die fünf
User-Report-Probleme nach der R24-Verifikation (2026-12-12) gemessen
und einem Layer zugeordnet. Ergebnis: **kein webspice-Fix nötig** —
Generator und Plot sind korrekt; die offenen Punkte liegen in rgspice
(R25 PWRS-Wertsemantik → R26 Trajektorie → R27 Punkt-Dichte, R24
Wall-Time). Messungen:
- **B1 (Netlist-Generator-Hypothese) widerlegt:** generierte Netlist
  (Auto-Namen) ist topologie-identisch zur LTspice-Batch-Netlist
  (`XVIIx64.exe -netlist`; 0 Diffs über 104 Komponenten / 67 Netze);
  `.op` auto vs. edited (explizite Namen): alle 91 Spannungen + 290
  Ströme identisch → Solver-Ausgabe namensorientiert unempfindlich.
  Der Zusatzbefund „einige Netze fälschlich auf 0 V" **reproduziert
  nicht** (einzige 0-V-Netze sind legal: `IN`, `0`, `OUT1`/`OUT2`) —
  Wahrscheinlich veralteter Stand zum Beobachtungszeitpunkt.
- **B2/B4 (Browser-`.tran` vs. nativer rgspice-Lauf, dieselbe
  generierte Netlist, Revision `69a8c53`):** Problem 4 (Auflösung)
  **bestätigt** — 51 Zeitpunkte im Fenster [4,995; 5], uniform
  1·10⁻⁴ s ≈ 5 Punkte pro 1-kHz-Periode → „eckig" liegt in den Daten
  (rgspice `Tstep=0` → auto = Fenster/50); Layer rgspice-Ausgabe
  (R27). Problem 1 (negative Spannungen) reproduziert **nicht** (51/91
  Netze negativ). Native **Determinismus bestätigt** (zweiter Lauf
  bit-identisch, SHA-256) → Browser-vs-Nativ-Divergenz = Plattform-FP
  (wasm32 vs. x86_64), kein webspice-/Determinismus-Problem. Problem 5
  (~4× langsamer) = rgspice-Solver-Geschwindigkeit: nativ 303,2 s,
  App/Browser 394,9 s → nur 1,3× wasm-Overhead; der 4×-Faktor passt zu
  R24s nativ-vs-C (288,5 vs. 64,3 s) → R24-Rest-Acceptance.
- **B3 (C-Referenz im Anzeigefenster:** ngspice `.tran 1e-4 5 4.995`,
  66 Top-Level-Netze, Fixture-Edits semantics-erhaltend wie R24**):
  Problem 3 („Kondensatoren lassen DC durch") **widerlegt** — DC-Mittel
  stimmen mit C auf allen 20 geprüften Koppel-Cap-/Plate-/Summen-Netzen
  (`TONE_SUM` 176,5 V beide, `V1a_IN` ≈ 0 V beide); die „hunderte Volt"
  sind der korrekte Betriebspunkt, den C zeigt. Problem 1 auch gegen C
  widerlegt (C selbst: 36 Netze negativ, Browser folgt). Problem 2
  quantifiziert: Median RMS **0,16 V** über 66 Netze (Kleinsignal
  stimmt, Phase aligned); Divergenz nur Endstufe (Transformator-Primär
  RMS 57–60 V bei ~600-V-Swing) = R24s chaotischer Drift, größer im
  Anzeigefenster → R25/R26.
- **Verifikation:** kein Code-Change (temporärer B4-Harness
  `tests/task51-native-tran.rs` entfernt); `cargo clippy … -D warnings`,
  `cargo fmt --all`, `cargo test -q` (96+1+20+1) sauber; kein Web-/
  WASM-Change → `npm run test` entfällt. Scaffolding entfernt:
  `tmp/task51/*` (inkl. 9,3-GB-ngspice-Log), `web/tmp-measure/`,
  `web/www/tmp-measure/`, `Lumex_edited.net`; `Lumex.net` (getrackt,
  vom `-netlist`-Lauf nur in der `.tran`-Zeile verändert) auf
  Commit-Stand zurückgesetzt. `Lumex.log`/`Lumex.op.raw`/`Lumex.raw`
  (Änderungen aus der Vor-Session, 00:26 Uhr) unberührt gelassen.
- **rgspice:** `docs/open-tasks.md` R25 (Probleme 1/3 + 0-V-Befund
  widerlegt, Isolation complete), R26 (B4-Plattform-FP + B3-C-Zahlen),
  R27 (Problem 4 bestätigt + Problem-5-Zuordnung) aktualisiert —
  uncommitted. Task-Datei mit Abschluss gelöscht.

### 50 — Simulations-Fortschritt: determinierter Balken + simulierte Zeit
2026-12-11 14:43 — `.tran`-Läufe zeigen jetzt den echten
Simulations-Fortschritt statt nur der Wanduhr (User-Request
2026-12-11, baut auf rgspice R22 `simulate_with_progress`, Commit
`fc49474`, via `cargo update -p rgspice-sim`): (1) **Rust/WASM**:
`simulate_op_progress(netlist, on_progress)` als Core-Funktion +
WASM-Export; Callback = `js_sys::Function` (neue Dependency
`js-sys = "0.3"`, User-Entscheidung 2026-12-11 — `&mut dyn FnMut`
marshalt wasm-bindgen nicht); Samples `(time, tstop, points)`,
erster bei t = 0, dann ≥ 1 % von `Tstop`, ≤ 101 Samples; `.op`
feuert nie. (2) **Fail-fast** (User-Entscheidung 2026-12-11):
Laufterehler als einzelne `simulation: …`-Strings (Task-40-
Mehrfehlerliste nur noch für Generator-Fehler);
`simulate_op_collect` bleibt Export/Helper, ist aber im App-Pfad
ersetzt durch `simulateOpProgress(netlist, onProgress?)`.
(3) **Worker-Protokoll** (`web/src/wasm.ts`):
`{ ok: true, id, progress: { time, tstop, points } }` hält den Run
pending; Finale `{ ok: true, id, json }`; Fehler
`{ ok: false, id, error }`. (4) **UI**: erster Sample schaltet
`[data-sim-timer]` auf `t = <time> / <tstop> <unit>` (Einheit aus
`Tstop` skaliert: s/ms/µs/ns, ~3 signifikante Stellen,
Locale-Dezimalseparator, sprachneutral — **keine neuen i18n-Keys**),
stoppt das 100-ms-Intervall, der Balken wird determinant
(`.sim-busy-bar-fill--determinate`, Inline-Breite `time/tstop`);
`.op`-Läufe behalten Wanduhr + indeterminate Balken; toter i18n-Key
`simRunErrors` entfernt. (5) **Title-Line-Fix** (erzwungen durch
rgspice-`fc49474`-Titelregel): jedes generierte Netlist beginnt mit
der festen Titelzeile `webspice` (`NETLIST_TITLE` in
`web/src/sim/netlist.ts`); JSON-Contract-Feld `title` bleibt `null`.
- **Tests**: `cargo test -q` grün (96+1+20+1), clippy + fmt sauber,
  `npm run build-wasm` verifiziert den WASM-Export (Host-Clippy
  prüft `src/wasm.rs` nicht); `npm run test` 530/530 grün
  (18 Suites) — `wasm.spec.ts` (Progress-Weiterleitung,
  Single-String-Rejection, Stale-Id, Worker-Fehler),
  `app-root.spec.ts` (determinanter Balken + `t = …` + gestoppte
  Wanduhr, ns-Skalierung + Reset, Fail-fast), `netlist.spec.ts`
  (Titelzeilen).
- **GUI-Evidenz**: `web/screenshots/sim-progress-tran-2026-12-11.png`
  (Mid-Run determinanter Balken + `t = …`-Text; DOM-verifiziert,
  Screenshot nicht visuell prüfbar — kein Bild-Input); Docs-Eintrag
  unter „Evidence (GUI acceptance)".
- **Docs**: API-Tabelle, „WASM / Web-Export", „Simulation (Task 33)"
  (Exports, Worker-Protokoll, Fehler), „Result Display on the Plan"
  → „Simulation progress (Task 50, rgspice R22)", „Required test
  cases", Dateibaum, Menü, „Netlist-Generator" (Titelzeile),
  Changelog.

### 48 — Split-Pane-Plot: Kurven nur für angeklickte Nets
2026-12-11 08:51 — Der Signal-Plot läuft jetzt **parallel** zur
Skematik (User-Request 2026-12-11): kein Plot-Dialog mehr
(`<ws-dialog data-plot>`, Task 47), sondern ein **Pane im oberen
Bereich** (`[data-plot-pane]` zwischen Toolbar und Canvas in der
`.viewer`-Flex-Spalte, Höhe 40vh), Header mit Titel (`plotTitle`) +
✕ oben rechts (`closeAria`); das Pane ist kein Dialog (kein
z-index-Overlap, **nicht Teil der Escape-Kette** — Kette seither:
Simulation → Export → Bibliothek → Settings → Info → Menüs).
**Nur angeklickte Nets werden geplottet**: delegierter
`click`-Handler auf der Hit-Layer-Gruppe (`<g data-sim-hits>`,
Targets mit `data-net`) toggelt `v(<net>)` (erneuter Klick auf
dasselbe Netz entfernt die Kurve); Klicks brauchen ein
`.tran`-Ergebnis (`tranResultAvailable`), `.op`-Läufe bleiben
unverändert; das Pane öffnet nach dem `.tran`-Lauf **leer** (Hinweis
i18n `plotHint`, neuer Key; `plotEmpty`/`plotClose` entfallen), ✕
schließt es, ein Netz-Klick öffnet es erneut; jeder neue Lauf setzt
das Pane zurück (`openSimRun()` schließt + leert die Auswahl).
`plot.ts` bleibt **unverändert PURE** — es erhält das gefilterte
`SimulationResult` (nur die gewählten Wellenformen, gleiche
`times`). `ws-canvas`: Pan-Start verzögert — der Pointer wird erst
nach ≥ 4 px Bewegung gecaptured (`PAN_START_THRESHOLD_PX`; Pinch
fängt beide Finger am 2. `pointerdown`), damit einfache Klicks die
Hit-Targets erreichen.
- **Tests**: `npm run test` 526/526 grün (18 Suites);
  `app-root.spec.ts` Task-48-Block (Pane leer offen + Hinweis,
  Klick → Kurve + Legende, Toggle, ✕-Schließen, Wieder-Öffnen,
  `.op`-No-op + Reset, DATAFLAG-letzter Sample, Escape-Kette ohne
  Plot), `ws-canvas.spec.ts` Pan-Schwellen-Tests; `plot.spec.ts`
  unverändert grün. Stencil-Mock-Doc hat kein globales `Element` →
  Duck-Typing (`getAttribute?.('data-net')`) wie im Hover-Handler.
- **GUI-Evidenz** (echter Browser, `web/www` via
  `http://127.0.0.1:8080`, Sprache de): Bibliothek
  `tmp/op-ref-library.zip` per Wizard-Zip-Import (2 Symbole),
  `tmp/tran-ref.asc` geladen (Status 2/2 Symbole) → „Analyse
  starten": Pane oben **leer** mit „Netz in der Skematik anklicken",
  Skematik parallel darunter; Klicks auf Netz `1`/`0` → Kurven
  `v(1)` + `v(0)` (2 Polylines + Legende); Toggle (entfernt/wieder-
  herstellt), ✕-Schließen und Wieder-Öffnen per Netz-Klick live
  verifiziert; Screenshot `task48-01-split-pane-plot.jpeg` (Hinweis:
  das Modell kann das Bild nicht anzeigen — DOM-verifiziert, wie
  Task 47). Keine App-Console-Fehler.
- **Doku**: „Plot pane (Task 48)" (ersetzt „Plot window
  (Task 47)"), Escape-Kette, „Required test cases" → „From
  Task 48", „Evidence (GUI acceptance)", Changelog — synchron.
- Task-Datei `48-split-pane-plot.md` mit Abschluss gelöscht.

### 47 — `.tran`-Analyse + Plot-Fenster
2026-12-10 17:58 — `.tran`-Transientenanalyse + SVG-Plot-Fenster
(Task 47, User-Request nach rgspice S3): ein Simulation-Menüpunkt
führt aus, was die Skematik deklariert (`.tran` oder `.op`-Fallback,
User-Entscheidung: kein Einstiegsdialog); rgspice `a897a92f` per
`cargo update -p rgspice-sim` geholt (Push des Users), Web-, Rust/WASM-
und GUI-Teil landingen gemeinsam.
- **JSON/WASM-Contract-Änderung**: `SimulationResult` erhält
  `times: number[]` (Zeitstempel pro Sample; `.op` → `[0.0]`,
  `.tran` → die transienten Zeitpunkte). Rust `simulation_json`
  serialisiert `"times"` (Feldreihenfolge title/times/waveforms/
  warnings), TS-Mirror `web/src/types/sim.ts` angepasst. WASM-Export-
  Namen bleiben `simulate_op`/`simulate_op_collect` (historisch;
  Doku-Kommentare in `src/lib.rs`/`src/wasm.rs`).
- **Netlist-Generator** (`netlist.ts`): `.tran` pass-through (Drop-Set
  schrumpft auf `.ac`/`.dc`/`.noise`/`.tf`); `.op` nur angehängt wenn
  kein `.tran` present; `.op`+`.tran` beide → beide ins Netlist
  (rgspice „mutually exclusive"-Fehler kommt durch); neuer PURE Export
  `hasTranDirective(netlist)` (erstes Token `.tran`, case-insensitive,
  kommentarbereinigt) — App-Root entscheidet direktivenbasiert.
- **Plot-Modul** (neu `web/src/sim/plot.ts`, PURE + `plot.spec.ts`):
  SVG-Wellenform-Plot — x = `times`, gemeinsamer Y-Maßstab, nice ticks
  (1/2/5×10ⁿ), `<polyline>` pro Waveform (`plotColors`-Palette zyklisch),
  Legende, Grid/Achsen/Beschriftung aus `render-config.json` (neue Keys
  `plotColors`, `plotGridColor`, `plotAxisColor`, `plotTextColor`,
  `plotFontSize`; `RenderConfig` erweitert); degenerate Ranges
  (min==max, leer, ≤1 Zeitpunkt) → Placeholder, kein NaN/Infinity.
- **App-Root**: Menü-Rename („`.op`-Analyse starten" → „Analyse
  starten", i18n `menuRunAnalysis`, Action `runAnalysis`, Handler
  `onRunAnalysis`; `simTitle` „Analyse"); beim `.tran`-Erfolg öffnet
  das neue Plot-Fenster (`<ws-dialog data-plot>`, z-index 42) **über**
  dem noch offenen Simulations-Dialog; Escape-Kette Plot → Simulation →
  Export → Bibliothek → Settings → Info → Menüs; DATAFLAG-Labels/
  Hover-Hints zeigen den **letzten** Zeitstempel-Wert (`.op`
  unverändert). Hygiene-Regel (neu, Code+Doku): jeder neue Lauf schließt
  zuerst ein altes Plot-Fenster (`openSimRun()` → `closePlot()`).
- **Tests**: `npm run test` 517/517 grün (17 Suites; `netlist.spec.ts`
  `.tran`-Pass-through + `hasTranDirective`, neues `plot.spec.ts`,
  `app-root.spec.ts` Menü-Label/`.tran`-Flow/Escape-Kette/DATAFLAG-
  letzter Sample); Rust: `simulate_op_tran_returns_time_stamps` +
  `times == [0.0]` im Referenzfall; `cargo clippy … -D warnings`,
  `cargo test -q` (93+1+20+1), `cargo fmt --all` sauber;
  `npm run build-wasm` + `npm run build` grün.
- **GUI-Evidenz** (echter Browser, `web/www` via `http://localhost:8080`,
  Sprache de): Bibliothek `tmp/op-ref-library.zip` (res/voltage)
  importiert, `tmp/tran-ref.asc` (`V1` 5 V + `R1` 1k, `!.tran 20u
  10m`) geladen → „Analyse starten": Plot-Fenster offen über dem
  Sim-Dialog, 4 Polylines (`v(1)`, `v(0)`, `i(V1)`, `i(R1)`) + Legende,
  DATAFLAG „5 V" (letzter Zeitpunkt), Sim-Dialog „Dauer: 0,0 s", keine
  Console-Fehler. Screenshot `task47-01-tran-plot.jpeg` (Hinweis: das
  Modell kann das Bild nicht anzeigen — DOM-verifiziert, Muster
  task39/40/43). Anmerkung: `.tran 0 …` scheiterte korrekt an rgspice
  `TSTEP is invalid, must be greater than zero` → Testplan auf
  `!.tran 20u 10m` umgestellt.
- **Doku**: „Simulation (Task 33)" (`.op`+`.tran`, Contract `times`,
  historische Export-Namen, mutually-exclusive), „WASM / Web-Export"
  (`times`), „Netlist-Generator" (`.tran` pass-through,
  `hasTranDirective`), „Behavior of `<app-root>`" (Menü, Plot-Fenster,
  Escape-Kette), „Result Display on the Schematic" (letzter Zeitpunkt),
  „Render configuration" (Plot-Keys), „Structure", „Required test
  cases", „Evidence (GUI acceptance)", Changelog — synchron.
- Task-Datei `47-tran-analysis.md` mit Abschluss gelöscht.

### 46 — Application-Root (`app-root`)
2026-12-08 15:05 — `app-root` wird zur eigentlichen Application:
Monolith `<schematic-viewer>` per `git mv` nach
`web/src/components/core/app-root/` umbenannt (Tag `schematic-viewer`
→ `app-root`, Klasse `SchematicViewer` → `AppRoot`, Dateien
`app-root.tsx/.css/.spec.ts`); die triviale Hülle `web/src/app.tsx`
(einziger Inhalt war `<schematic-viewer>`) ist gelöscht —
`index.html` mountet `<app-root>` unverändert.
- **Entscheidung: Rename statt dünner Kompatibilitätshülle** — nach
  Tasks 42–45 ist der Monolith bereits die Application (Komposition
  aus `<ws-toolbar>` + `<ws-canvas>` + `<ws-dialog>`-Instanzen +
  Statusbar + Engine + Zustandslogik); eine zweite Schicht wäre
  reine Indirektion, ein externer Consumer des
  `schematic-viewer`-Tags existiert nicht. Engine
  (`ensureWasm()`/`simulateOpCollect`), Statusbar, i18n/`applyLanguage`
  und Splash-Steuerung waren bereits im Monolith und ziehen mit
  (keine separate Extraktion nötig).
- **Angleichungen**: `index.ts` exportiert nur noch `AppRoot`
  (zuvor `AppRoot` aus `app.tsx` + `SchematicViewer`);
  `stencil.config.debug.ts`-Chunk-Filter
  auf `app-root`; Kommentar-Referenzen in `i18n.ts`, `ws-button.tsx`,
  `ws-canvas.tsx/.spec.ts`, `ws-dialog.css` auf `<app-root>`/
  `app-root.css`; Spec-Datei: Import, `html: '<app-root>'`,
  7 `describe`-Blöcke umbenannt. `components.d.ts` + `www/` per
  `stencil build` regeneriert (nur die bekannten „reserved public
  name"-Warnungen).
- **Tests**: `npm run test` 490/490 grün (alle Suites, inkl.
  `app-root.spec.ts` unter neuem Tag); `deploy.spec.ts` grün;
  Rust unverändert (clippy/fmt/test sauber).
- **GUI-Evidenz**: `web/screenshots/task46-app-root-splash.png`
  (App-Start, Splash + Wizard), `task46-app-root-app.png`
  (Gesamt-App nach „Später": Menüleiste + Canvas + Statusbar),
  `task46-app-root-schematic.png` (`jtk3.asc` per Drop auf den
  Canvas: Status „… wires: 619, flags: 42 … symbols: 192 …",
  2397 SVG-Knoten, keine Console-Fehler). DOM-verifiziert
  (Screenshot nicht visuell prüfbar, kein Bild-Input). Hinweis
  hell+dunkel: App hat seit Task 26 nur das dunkle Theme — nur dunkle
  Screenshots, User-Entscheidung 2026-12-08.
- **Docs**: „Structure" final (app-root als erster
  components/core-Eintrag, `app.tsx` entfernt), Abschnitt
  „Behavior of `<schematic-viewer>`" → „Behavior of `<app-root>`",
  Cross-Refs + „Required test cases" (Spec-Dateiname) aktualisiert,
  Changelog + „Evidence (GUI acceptance)" ergänzt.

### 45 — Canvas-Component (`ws-canvas`)
2026-12-08 14:54 — Wiederverwendbare Stencil-Canvas-Komponente
(Task 45, dritter Zerlegungsschritt): neue Komponente `ws-canvas` in
`web/src/components/core/ws-canvas/` (`ws-canvas.tsx` + `.css` +
`.spec.ts`, `shadow: true`) — der Zeichenbereich (SVG-Host +
Pan/Zoom-Viewport + Plan-Grid), extrahiert aus `<schematic-viewer>`.
`render.ts` bleibt pure und unverändert; `renderSymbolPreview` bleibt
beim Viewer (dokumentiert, kein Canvas-bezogenes Markup).
- **Props**: `ast` + `renderConfig` mit `@Watch` → lösen
  `requestRender()` aus; `symbols` ist ein `@Prop()` **ohne** `@Watch`
  — reiner Datenkanal: Stencil exponiert nur dekorierte Members auf dem
  Host-Element (Plain-Felder erreichen die Instanz nie), und ohne
  Watcher triggert die Zuweisung kein Render ⇒ Single-Render-Vertrag:
  `symbols` **vor** `ast`/`requestRender()` setzen.
- **API**: alle öffentlichen Methoden `@Method() async` (Stencil
  proxyt nur dekorierte Members auf den Host; der Body läuft
  synchron): `requestRender`, `zoomIn`, `zoomOut`, `resetView`,
  `fitView`, `getViewportElement()` (Getter ersetzt — Getters sind
  nicht host-exponierbar). Events nach außen: `canvas-zoom`
  (`detail: { k }`) + `canvas-pan-end` (bubbles/composed);
  `canvas-click` in v1 weggelassen (kein Consumer, Statusbar
  pixelidentisch).
- **Migration**: `viewport.ts` + `viewport.spec.ts` per `git mv` nach
  `ws-canvas/` (unverändert); Viewport-Logik (Pan/Pinch/Wheel/
  Clamp/Plan-Grid/Resize) in die Komponente gewandert;
  `schematic-viewer.tsx` hält nur noch AST/Modelldaten und gibt sie
  per Prop/Method-Call weiter — View-Menü-Handler als `void`-Calls,
  `rebuildSimPlanLayers`/`refreshSchematic` async (`await
  getViewportElement()`/`requestRender()`), alle Caller.awaiten;
  Viewer-CSS: generische `svg`-Regeln entfernt, `.library-preview`
  scoped.
- **Tests**: neu `ws-canvas.spec.ts` (16 Fälle inkl.
  Symbols-Channel-Regression: Fallback-`rect[x="-16"]` weg +
  `ellipse` vorhanden nach `requestRender()`; Zuweisung allein rendert
  nichts); `schematic-viewer.spec.ts` auf die Promise-API umgestellt;
  `viewport.spec.ts` migriert (16/16). `npm run test`: 490/490 grün.
- **GUI-Evidenz**: `web/screenshots/task45-canvas-lumex.jpeg` (1:1)
  + `task45-canvas-lumex-zoomed.jpeg` (k=1.5625) — echter Browser:
  65-Symbol-Bibliothek + `Lumex.asc` geladen, 102/102 Symbole
  aufgelöst (0 Fallback-Boxen), Wheel-Zoom mit `canvas-zoom`-
  Ankerinvariante, freies Pan + `canvas-pan-end`, alle
  View-Buttons; DOM-/console-verifiziert, Screenshot nicht visuell
  prüfbar (kein Bild-Input) → „Evidence (GUI acceptance)".
- Docs: „Canvas component (Task 45)", „Struktur", „Required test
  cases" (ab Task 45), „Evidence (GUI acceptance)", Changelog.
  Task-Datei gelöscht.

### 44 — Toolbar-Component (`ws-toolbar`)
2026-12-08 13:55 — Wiederverwendbare Stencil-Toolbar-Komponente
(Task 44, zweiter Zerlegungsschritt): neue Komponente `ws-toolbar` in
`web/src/components/core/ws-toolbar/` (`ws-toolbar.tsx` + `.css` +
`.spec.ts`, `shadow: true`) mit Props `menus: ToolbarMenu[]`
(**fertige Label-Strings** — Übersetzung bleibt beim Viewer, keine
i18n in der Toolbar) und `escapeClose` (Gate für die Escape-Kette,
vom Viewer via `syncEscapeTargets()` synchronisiert, analog
`ws-dialog`); Event `menu-action` (bubbles/composed,
`detail.action`) — Toolbar schließt das Menü selbst vor dem Dispatch.
Öffnen/Schließen intern (`openName`-Feld + imperatives `hidden` auf
den Panels, damit Prop-Änderungen — Sprachwechsel, Sim-Disabled —
den Zustand erhalten): Titelklick toggelt, Klick außerhalb
(„outside click", `composedPath()`-Check gegen Host/Shadow-Root)
und Escape (nur bei `escapeClose`) schließen; `disabled`-Einträge
als `disabled`-Attribut (Deklarativ, Quelle der Wahrheit) und im
Klick geschützt. Menütitel/-einträge bleiben **rohe `<button>`**
(Vollbreite, Hover, `font-family: inherit` — `ws-button` v1 kann
das nicht; dokumentiert unter Button-Ausnahmen).
- **Migration Viewer**: `schematic-viewer.tsx` — Menübar-Markup,
  `openMenu`/`closeMenus`/`onDocClick`/`onDocKeydown` und die
  Document-Listener entfernt; neu `buildMenus()` (Labels via `tr()`,
  Sim-Eintrag `disabled: ast === null`), `onMenuAction` (Action-
  Switch) und `toolbarEl.escapeClose`-Sync; `syncSimMenu()`/
  `applyLanguage()` bauen das `menus`-Prop neu auf.
  Menü-Styles aus `schematic-viewer.css` nach `ws-toolbar.css`
  gewandert.
- **Tests**: neu `ws-toolbar.spec.ts` (12 Fälle: Render,
  Separator/Disabled, Öffnen/Wechseln/Toggle, leeres Panel,
  Outside-Click, Escape + Gate, `menu-action`-Payload,
  Disabled-Schutz, Prop-Change-Re-Render); `schematic-viewer.spec.ts`
  — Helpers über den `ws-toolbar`-Shadow-Root gemoustert,
  `WsToolbar` in der Komponentenliste, generische Toggle-/Escape-
  Tests entfernt (in `ws-toolbar.spec`), Sim-Disabled-Test auf
  `hasAttribute('disabled')` umgestellt, `loadAst()` mit
  `waitForChanges()` (rAF-Queue des Prop-Rebuilds).
  `npm run test`: 473/473 grün.
- **GUI-Evidenz**: `web/screenshots/task44-toolbar-open-menu.jpeg`
  (echter Browser: Titelzeile im `ws-toolbar`-Shadow-Root, „Datei"
  geklickt → Panel offen; DOM-/a11y-verifiziert, Screenshot nicht
  visuell prüfbar) → „Evidence (GUI acceptance)".
- Docs: „Toolbar component (Task 44)", „Struktur", Button-Ausnahmen,
  „Verhalten" (Menüzeile), „Dialog — Escape-Kette", „Required test
  cases" (ab Task 44), „Evidence (GUI acceptance)", Changelog.

### 43 — Dialog-Component (`ws-dialog`)
2026-12-08 13:33 — Wiederverwendbare Stencil-Dialog-Komponente
(Task 43, erster Zerlegungsschritt der Monolith-Zerlegung): neue
Komponente `ws-dialog` in `web/src/components/core/ws-dialog/`
(`ws-dialog.tsx` + `.css` + `.spec.ts`, `shadow: true`) mit Props
`open` (reflected; Host `display:none` solange geschlossen),
`dialogTitle` (Attribut `dialog-title`; **umbenannt** von `title` —
Kollision mit `HTMLElement.prototype.title` würde imperatives
Prop-Update brechen, User-Entscheidung), `draggable` (Default true),
`closable`, `escapeClose` (Viewer-Gate), `footer`, `closeLabel`,
`labelledby` (Splash-ARIA-Passsthrough); Slots Default + `footer`;
Event `dialog-close` (bubbles/composed; ✕ und Escape nur bei
`open && escapeClose`); Drag intern (kein `dialog-drag`-Event),
Offset-Reset bei jedem Schließpfad (Task-28-Semantik).
- **Migration**: alle 7 Overlays (Splash, Wizard, Settings, Bibliothek,
  Info, Simulation, Export) auf `ws-dialog` umgestellt; gemeinsame
  Karten-/Header-/✕-Styles + pro-Dialog-Kartenvarianten (`data-variant`)
  in `ws-dialog.css`; Host-z-index/Deckfarbe bleiben als
  `ws-dialog.xxx-overlay`-Regeln in `schematic-viewer.css`;
  Footer-Buttons über `ws-button` (Task 42).
- **Escape-Kette bleibt beim Viewer**: Keydown-Listener in
  `componentWillLoad()` registriert (Registrierungsreihenfolge —
  **nicht** Capture-Phase, Doku korrigiert); `syncEscapeTargets()`
  setzt `escapeClose=true` nur auf das oberste offene Ketten-Dialog
  (Simulation → Export → Bibliothek → Settings → Info); Splash/Wizard
  bekommen es nie. Backdrop schließt weiterhin nie (Task 20).
- **i18n**: `syncDialogTexts` setzt `dialogTitle`/`closeLabel`
  imperativ (Hosts tragen kein `data-i18n`). Stencil-Eigenheit:
  Prop-Change-Re-Renders laufen über rAF — `setLanguageViaSelect`
  in der Viewer-Spec wartet jetzt auf `page.waitForChanges()`
  (Fix des i18n-Sprachwechsel-Tests; Regressionstest in
  `ws-dialog.spec.ts`).
- **Stencil-Warnung (bewusst)**: `draggable`-Prop ist „reserved
  public name" (gleiche Klasse wie die bestehenden `title`/`focus`-
  Warnungen von `ws-button`); die Task-Spec verlangt genau diesen
  Namen, der Build succeeds.
- **Verifikation**: `npm run test` 464/464 grün (14 Suites);
  `npx tsc --noEmit` clean (Spec-Typen: `OverlayEl` in der Viewer-
  Spec, `DialogHost` = `WsDialog & HTMLElement`); `stencil build` +
  copy-index grün (kein WASM-Change, `build-wasm` übersprungen);
  `cargo clippy … -D warnings`, `cargo test -q` (92+1+20+1),
  `cargo fmt --all` sauber (kein Rust-Change).
- **GUI-Evidenz** (echter Browser, `web/www` via
  `http://localhost:8080`): Settings-Dialog über das neue Component
  geöffnet (Header „Einstellungen", ✕ `aria-label="Schließen"`,
  Karte `role="dialog"` + `aria-labelledby="ws-dialog-title"`,
  Footer mit 5 `<ws-button>` inkl. „Schließen"; ✕-Klick schließt);
  Simulations-Dialog nach erfolgreichem `.op`-Lauf (Minimalschaltung
  `V1` 5 V + `.op`, Session-Symbol `voltage`: Dauer `0,0 s`,
  „Operating Point" `V(1): 5`, `V(0): 0`, „OK"); Escape-Kette
  browser-verifiziert (Escape schließt das oberste Sim-Dialog).
  Screenshots `task43-settings.png`, `task43-simulation.png` +
  Eintrag in „Evidence (GUI acceptance)". Hinweis: nicht visuell
  prüfbar (kein Bild-Input), Verifikation über DOM-Zustand.
- **Doku**: „Dialog component (Task 43): `<ws-dialog>`" (Props inkl.
  `dialogTitle`-Nennung + Escape-Kette per Registrierungsreihenfolge),
  „Structure", „Required test cases", „Evidence (GUI acceptance)",
  Changelog (Rename + Capture→Registrierungsreihenfolge-Korrektur +
  Test-Helper-Notiz).
- Task-Datei `43-dialog-component.md` mit Abschluss gelöscht.

### 42 — Button-Component (`ws-button`)
2026-12-08 12:16 — Wiederverwendbare Stencil-Button-Komponente
(Task 42): neue Komponente `ws-button` in
`web/src/components/core/ws-button/` (`ws-button.tsx` + `.css` +
`.spec.ts`, `shadow: true`) mit Props `variant`
(`'primary' | 'secondary'`, Default `'secondary'`, Klassen
`btn-primary`/`btn-secondary`), `disabled`, `title`, `type`
(Default `'button'`); Label per Slot, Clicks bubblent zum Host
(Handler bleiben beim Viewer). 19 der 43 `<button>`-Stellen im
Viewer (Splash-CTAs, Wizard, Settings, Bibliotheks-/Export-/Sim-/
Info-Footer) auf `<ws-button>` umgestellt; die duplizierten
Button-Regeln (Padding/Font/Secondary-/Primary-/Disabled-Farben,
flache Basis-Regel) aus `schematic-viewer.css` entfernt.
- **Ausnahmen (24 rohe `<button>`, bewusst belassen)**: 5×
  `.menu-title` + 10× `.menu-item` (Menü-Panel-Styles:
  `font-family: inherit`, Hover, Full-Breite — v1 hat nur
  primary/secondary), 3× Skip-Link (`.splash-skip`,
  `.wizard-skip` ×2 — Link-Optik, `border: none`), 6×
  `.dialog-close-x` (muss nativ bleiben: `onDialogHeaderPointerDown`
  nutzt `target.closest('button')` zum Unterdrücken des Drags).
  Tasks 43/44 können die übrigen Stellen übernehmen.
- **Abweichung (visuell, dokumentiert)**: `.sim-close` hatte
  zuvor keinen `border-radius` (die alte flache Basis-Regel
  deckte `.sim-window` nicht ab); über `ws-button` jetzt
  einheitlich `6px` wie alle anderen Buttons — sichtbar erst nach
  abgeschlossener Simulation.
- **Stencil-Warnungen (bewusst)**: `title`-Prop und `focus()`-Methode
  sind „reserved public names" (Build-Warnungen); die Task-Spec
  verlangt genau diese Namen, der Build succeedt.
- **Disabled-Guard**: dokument-weiter Capture-Listener unterdrückt
  programmatisches `host.click()` bei `disabled` (nativer
  `<button>`-Verhalten); in Specs über `defaultPrevented` geprüft
  (Mock-DOM kennt keine Capture-Phase).
- **Verifikation**: `npm run test` 452/452 grün
  (`schematic-viewer.spec.ts` nutzt jetzt `'button, ws-button'`-
  Queries; Tag-Checks für konvertierte Buttons); `cargo clippy`
  clean (kein Rust-Change). Visuell: Before/After-Screenshots
  (Splash, Menü, Settings, Info) aus Vorher-/Nachher-Build —
  alle 4 Paare **byte-identisch** (SHA-256); zusätzlich
  Computed-Styles aller 19 konvertierten Buttons verglichen
  (identisch, abgesehen der o. g. `.sim-close`-Abweichung).
  Screenshots + Eintrag in „Evidence (GUI acceptance)"; Hinweis:
  nicht visuell prüfbar (kein Bild-Input), Verifikation über
  Hash-Vergleich + Computed Styles.
- **Doku**: „Structure" (`ws-button/`), neuer Abschnitt
  „Button component (Task 42)", „Required test cases"
  (From-Task-42-Block), „Evidence (GUI acceptance)", Changelog.

### 41 — Code-Sprache komplett auf Englisch
2026-12-08 17:30 — Code-Sprache komplett auf Englisch (Task 41): alle
deutschen Kommentare und `it()`/`describe()`-Beschreibungen in `web/`
sowie deutsche Test-Meldungen in Rust übersetzt. Keine Logik-,
Assert- oder Namensänderungen; alle Tests unverändert grün.
- **Web**: `schematic-viewer.spec.ts` (größte Datei: Beschreibungen,
  Helper-Throws, Kommentare), `schematic-viewer.tsx`/`.css` (Kommentare;
  UI-Button-Labels in Kommentaren → englische Bedeutung),
  `viewport.spec.ts`, `deploy.spec.ts`, `render.spec.ts`,
  `netlist.spec.ts`/`netlist.ts`, `dataflag.ts`, `block-extract.spec.ts`,
  `symbol-library.spec.ts`, `archive.spec.ts`, `export.spec.ts`,
  `pin-direction.spec.ts`. Bewusst deutsch geblieben: `i18n.ts`
  (UI-Übersetzungen, unberührt), Assert-Strings mit echter deutscher
  UI-Ausgabe, deutsche Fehlermeldungen in `zip.ts`/`archive.ts` (werden
  von Specs geprüft), Status-Literale (`keine Symbol-Bibliothek`,
  `Import läuft…`, `Noch keine Quelle gewählt`, `Erfolgreich: …`),
  `aria-label="Schließen"`, Testdaten/Fixtures und Doku-
  Abschnittsnamen in Anführungszeichen.
- **Rust**: deutsche Test-/Panic-Meldungen in `src/parser.rs`,
  `tests/corpus_asy.rs`, `tests/integration.rs` übersetzt; Umlaut-Test-
  daten (`"R_ü"`, `"Begrüßung schön"`, `"; Anmerkung hier"`) bleiben.
- **Verifikation**: `npm run test` 443/443 grün (12 Suites),
  `cargo clippy --all-targets --message-format=short -q -- -D warnings`,
  `cargo test -q` (92+1+20+1 grün), `cargo fmt --all` sauber.
- **Docs**: Changelog-Eintrag (2026-12-08) + Sprachkonvention im Intro
  von „Web-Frontend (MVP)" (Code Englisch, Doku Deutsch) inkl.
  Ausnahme-Liste.
- Task-Datei `41-code-sprache-englisch.md` mit Abschluss gelöscht.

### 40 — `simulate_op_collect`: rgspice-R10-Mehrfehler bis ins UI
2026-12-06 14:55 - das Simulations-Ergebnisfenster listet jetzt
**alle** rgspice-Fehler eines Laufs auf einmal (User-Anlass:
`Lumex.asc` zeigte Fehler fail-fast einzeln):
- **Rust** (`src/lib.rs`): neu `simulate_op_collect(netlist) ->
  Result<String, Vec<Error>>` (`rgspice_sim::simulate_collect`;
  Erfolgs-JSON über gemeinsamen privaten Builder `simulation_json`
  identisch zu `simulate_op`, Fehler = `Vec` aus `Error::Simulation`,
  Message verbatim); `simulate_op` unverändert (delegiert an denselben
  Builder). 3 neue Unit-Tests (Erfolgs-Identität, Multi-Parse-Fehler
  mit Deckzeilen-Reihenfolge, Solver-Fehler = 1-Element-`Vec`).
- **WASM** (`src/wasm.rs`): Export `simulate_op_collect`; `Err` wirft
  ein JS-**Array** von `Display`-Strings (`JsValue::from(Vec<String>)`,
  je `simulation: <message>`) — dokumentierte Abweichung vom
  Einzel-String-Vertrag, Frontend unterscheidet per `Array.isArray`.
- **Web**: `simulateOpCollect()` (`wasm.ts`); Viewer `onSimulateOp`
  nutzt den Collect-Export, Array-Wurf → Fehler-Liste
  „Simulations-Fehler (N)"/"Simulation errors (N)" (neuer i18n-Key
  `simRunErrors`), gleiches `ul[data-sim-errors]`-Muster wie Task 39
  (`showSimErrors` jetzt mit Key-Parameter); Nicht-Array-Wurf bleibt
  Einzel-Block. Spec: Mock `simulateOpCollect`,
  `simState.error: string | string[] | undefined`, Regressionstest
  (String-Wurf) + neuer Array-Test (2 Einträge).
- **Verifikation**: `cargo clippy … -D warnings`, `cargo test -q`
  (92 lib + 1 + 20 + 1 grün), `cargo fmt --all`, `npm run test`
  397/397 grün, `npm run build-wasm` + `npm run build` grün;
  Browser (Lumex.asc + libtest.zip): „Simulations-Fehler (20)" mit
  allen 20 rgspice-Meldungen in Deckzeilen-Reihenfolge — Evidence
  `web/screenshots/task40-01-sim-run-errors.jpeg`.
- **Docs**: „API", „WASM / Web-Export" (Fehler-Vertrag-Ausnahme),
  „Simulation (Task 33)", „Simulations-Ergebnisfenster",
  „Required test cases" („Ab Task 40"), „Evidence (GUI-Abnahme)",
  Changelog.

### 38 — `K`-Gegeninduktivitäten: webspice-Anteil (Filter raus)
2026-12-05 20:49 — webspice-Anteil des Splits (rgspice-Anteil = R11,
fertig: `K` wird geparsed/validiert — `Kn ind1 ind2 <k>`, k ∈ −1..1,
Forward-Refs auf deklarierte `L`-Devices — aber **nicht** gestampft;
für `.op` numerisch irrelevant, Induktivitäten sind DC-Kurzslüsse):
- **`web/src/sim/netlist.ts`**: `isKLine()` + Aufruf in
  `emitDirective()` entfernt — `K`-Direktiven (`!K1 L1 L2 1` …) gehen
  jetzt unverändert ins Netlist (einschließlich eingebetteter
  Modelldatei-Inhalte); Filter für Nicht-`.op`-Analysen (`.tran`/`.ac`/
  `.dc`/`.noise`/`.tf`) bleibt unverändert; Doc-Comments
  (`generateNetlist`, `emitDirective`) aktualisiert. Kein
  JSON/WASM-Vertrag, Rust unverändert.
- **Tests** (`netlist.spec.ts`): Block „Analysen-Filter (K-Zeilen
  durchlassen, Task 38)" — `!K1 L1 L2 1`/`!k2 L1 L2 1` jetzt im
  Netlist (vorher verworfen), bloßes `k` weiterhin durchgelassen,
  `.lib`-Expansion mit `K`-Zeile lässt `K` + `.model` durch
  (`.tran` entfällt).
- **Verifikation**: `npm run test` 396/396 grün, `npm run build` grün
  (WASM + Stencil + copy-index); Rust verifikation-only sauber:
  `cargo clippy --all-targets --message-format=short -q -- -D warnings`,
  `cargo test -q`, `cargo fmt --all` (keine Rust-Änderungen).
- **GUI-Evidenz** (echter Browser, `web/www` via `http://localhost:8080`,
  Sprache de): Bibliothek `libsymbols.zip` (8 Symbole) importiert,
  `Lumex.asc` geladen (Status `Symbole: 102/102`) → `.op`-Analyse →
  unverändert wie vor Task 38: `simulation: include file not found
  'MaxTubes.lib' (line 103)` (dokumentierter Endzustand — Error am
  nicht auflösbaren Include, nicht an den jetzt durchgelassenen
  `!K1`/`!K2`-Zeilen; rgspice R11 stampft `K` nicht → kein
  Ergebnis-Change). Screenshot
  `task38-lumex-k-passthrough.png` (Hinweis: das Modell kann die PNG
  nicht anzeigen — Zustand per DOM-Abfrage verifiziert).
- Doku: „Netlist-Generator" → „`.op`-Synthese" (`K` geht durch),
  „Required test cases" (Bugfix-2026-12-05-Block umgestellt),
  „Evidence (GUI-Abnahme)" (task38), Changelog — synchron.
- Task-Datei `38-k-mutual-inductance.md` mit Abschluss gelöscht.

### 37 — Prefix-basierte Synthese im Netlist-Generator (R8(e))
2026-12-05 20:16 — User-Request (2026-12-05): `Misc\triode`-Instanzen
(`V1a`, `Value 12AX7`, `Prefix X`) emittierten im Synthese-Pfad die
defekte Zeile `V1a 1 2 3 12AX7` (InstName verbatim → rgspice parst `V`
als Spannungsquelle). Der Synthese-Pfad leitet den Device-Token jetzt
aus dem `.asy`-`Prefix` ab. Semantik per LTspice-`-netlist`-Batch-Probe
verifiziert (`XVIIx64.exe -netlist`, Mini-Pläne mit `Misc\triode` und
`Misc\jumper`):
- **`Prefix X`** → `X<InstName>` + Knoten + Value (Subcircuit-Name =
  `Value`, `referenced.add(value)` für Subckt-Auflösung; fehlender
  Value → kein Namens-Token, **kein** Generator-Fehler). LTspice-
  Ground-Truth: Präfix wird **bedingungslos** vor den verbatimen
  InstName gestellt (`V1a`→`XV1a`, `X9`→`XX9`).
- **`Prefix J`** → `J<InstName>` + Knoten + Value (falls non-empty),
  kein `referenced.add` (rgspice R8 kennt nur `J`, 3 Knoten + Modell).
  User-Entscheidung: J-Zeile wie im Task-Spec, obwohl das einzige
  `Prefix J`-Symbol der LTspice-Lib (`Misc\jumper`) ein Jumper = Draht
  ist (LTspice emittiert keine GerätZeile und verschmilzt beide Pins
  in ein Netz) — Divergenz in der Doku vermerkt; Netz-Verschmelzung
  (Jumper = Draht) als Follow-up-Kandidat notiert. Echte JFET-Symbole
  tragen `Prefix JN`/`JP` (rgspice R8 kann das nicht) → out of scope.
- **Prefix fehlt/sonstiger Wert** → unverändert (`InstName` verbatim).
- **Umsetzung**: `web/src/sim/netlist.ts` (Synthese-Pfad:
  `prefix = (asy.properties['Prefix'] ?? '').trim()`, X/J/else-Zweig);
  kein JSON/WASM-Vertrag, rgspice unberührt, Rust unverändert.
- **Tests** (failing-first, 7 rote Assertions): `netlist.spec.ts`
  neuer Block `Prefix-basierte Synthese (Task 37)` (9 Tests: X mit
  Value→X-Zeile + `referenced`, X ohne Value, X ohne Prefix-Value-Quellen,
  J mit/ohne Value, sonstiger Prefix (`Q`) unverändert, Prefix fehlt
  unverändert, `Jumper`/`Junction`-artige Präfixe, Lumex-nahes Fixture
  `Misc\triode`/`V1a`/`12AX7`).
- **Verifikation**: `npm run test` 396/396 grün, `npm run build` grün
  (WASM + Stencil + copy-index); Rust verifikation-only sauber:
  `cargo clippy --all-targets --message-format=short -q -- -D warnings`,
  `cargo test -q`, `cargo fmt --all` (keine Rust-Änderungen).
- **GUI-Evidenz** (echter Browser, `web/www` via `http://localhost:8080`,
  Sprache de, frisches Profil): minimale Bibliothek (8 Symbole,
  `triode` aus `sym/Misc/` mit `Prefix X` — **nicht**
  `web/webspice-symbols/triode.asy`, das ist ein JFET-Symbol mit
  `Prefix Q`; Bibliothek indexiert nach lowercased Basename) importiert
  (`Erfolgreich: 8 Symbole aus libsymbols.zip`), `Lumex.asc` geladen
  (Status `Symbole: 102/102`, 0 Fallback-Boxen, 1029 `<line>`) →
  `.op`-Analyse → `[data-sim-error]` mit
  `simulation: include file not found 'MaxTubes.lib' (line 103)`:
  die Trioden erzeugen jetzt `XV…`-Zeilen (Generator erfolgreich, kein
  `Netlist-Fehler`); der Error liegt allein am nicht auflösbaren
  `!.inc MaxTubes.lib` (Datei existiert nirgends im Repo —
  Include-Auflösung ist ein separater Follow-up; vorher scheiterte der
  Lauf an der defekten `V1a 1 2 3 12AX7`-Zeile). Datei-Injektion per
  `fetch` eines lokalen CORS-Servers (Base64-Einbettung war durch
  truncierte Tool-Ausgabe korrupt). Screenshot
  `task37-lumex-prefix-synthesis.png` (Hinweis: das Modell kann die
  PNG nicht anzeigen — Zustand per DOM-Abfrage verifiziert).
- Doku: „Netlist-Generator" (Device-Token-(Task-37)-Sub-Bullet mit
  Probe-Ground-Truth + J-Divergenz; K-Referenz korrigiert: K-
  Implementierung ist Task 38, nicht 37), „Required test cases"
  (Ab Task 37), „Evidence (GUI-Abnahme)" (task37-lumex), Changelog —
  synchron.
- Task-Datei `37-prefix-basierte-synthese.md` mit Abschluss gelöscht.

### 36 — Import/Export UX (Fortschritt, Pin-Richtung, Export-Fenster)
2026-12-05 20:27 — Nachtrag: Der Task war am 2026-12-03 implementiert und
committet (5bd6aef „Tasks 31-36"; Code, Tests, Docs, Changelog), aber der
Tasklog-Eintrag fehlte und zwei GUI-Screenshots (`task36-02`,
`task36-04`) waren nie abgelegt. Am 2026-12-05 nachgetragen:
- **`task36-02-settings-opens-wizard.png`**: Einstellungen → „Verzeichnis…"
  → Wizard Schritt 2 („Quelle: sym", „Import starten" aktiv) **über** dem
  offenen Einstellungen-Fenster (Wizard `z-index:40` > Settings `30`,
  Settings bleibt offen). Hinweis: „Verzeichnis…" nutzt die File-System-
  Access-API; der native Picker ist nicht automatisierbar, daher
  `window.showDirectoryPicker` per DOM-Stub (`{name:'sym'}`) — der
  Wizard-Pfad (Picker → Schritt 2) ist derselbe.
- **`task36-04-export-selected.png`**: Bibliothek `libsymbols.zip`
  (8 Symbole, 7 Kategorien CAP/IND/POL/POT/RES/TRI/VOL) per
  Datei-Import; Export-Fenster (`[data-export]`, `z-index:40` über den
  Einstellungen) mit nur **RES** angekreuzt (alle anderen per
  `change`-Event abgewählt), „Exportieren" bleibt aktiv.
- Zustand beides Male per DOM-Abfrage verifiziert (das Modell kann die
  PNGs nicht anzeigen); `npm run test` 396/396 grün
  (`pin-direction.spec.ts` + `export.spec.ts` bereits im Suite-Bestand).
- Docs waren bereits synchron (Changelog 2026-12-03, Evidence-Einträge
  task36-01…04, „Required test cases" Ab Task 36) — keine Doku-Änderung.
- Task-Datei `36-import-export-ux.md` mit Abschluss gelöscht.

### 39 — Mehrfehler-Sammlung im Netlist-Generator (Generator-Ebene)
2026-12-05 19:51 — User-Request (2026-12-05): „von jedem Problem in das
nächste Problem schlittern … Liste aller Fehler": Der Web-Netlist-Generator
brach beim ersten Fehler ab; jetzt werden **alle** Generator-Fehler
gesammelt. Umsetzung (Web only, keine Rust-Änderungen, kein
JSON/WASM-Vertrag, rgspice unberührt — rgspice-Mehrfehler-Mode bleibt R10
in `D:/rust/rgspice/docs/open-tasks.md`):
- **`web/src/sim/netlist.ts`**: `NetlistResult`/`ComponentLinesResult`-
  Fehler-Varianten tragen `errors: string[]` statt `error: string`;
  `emitComponentLines` sammelt über alle Instanzen (lokal `errors` +
  `fail()`-Dedupe-Helper), überspringt die betroffene Instanz-Zeile
  (keine Teilverweise) und fährt mit der nächsten Instanz fort
  (AST-Reihenfolge); `generateNetlist` reicht die Fehler durch.
  Meldungstexte unverändert; Einzel-Fehler = altes Verhalten
  (Eineintrag-Liste).
- **`web/src/sim/block-extract.ts`**: konsistent gesammelt —
  `BlockExtractResult`/`ExtractOutcome`-Fehler-Varianten mit
  `errors: string[]`; pro Eintrag werden Component-Fehler **und** alle
  Pin-Fehler (Name/Net-Label) gesammelt, Rekursions-Subfehler
  propagiert, Top-Level-Schleife sammelt über Einträge mit Dedupe;
  fehlerhafte Einträge bleiben verbatim, übrige werden weiter
  verarbeitet.
- **UI** (`schematic-viewer.tsx` + `i18n.ts`): neue Methode
  `showSimErrors(errors)` — Fehler-Block mit Überschrift
  `Netlist-Fehler (N)` / `Netlist errors (N)` (i18n-Key
  `simNetlistErrors` mit `{count}`) + `ul[data-sim-errors]` mit je
  einem `li[data-sim-error-line]` pro Fehler; rgspice-Fehler
  (`simulation: …`) bleiben Einzelfehler verbatim (`showSimError`).
- **Tests** (failing-first, 22 rote Assertions vor Umsetzung):
  `netlist.spec.ts` (`expectErr` → `string[]`, 7 Call-Sites + neuer
  `Mehrfehler-Sammlung (Task 39)`-Block: AST-Reihenfolge, Skip+Continue
  mit Emit-Variante, Einzel-Fehler, Dedupe), `block-extract.spec.ts`
  (`expectErr` → `string[]` + Task-39-Block: comp.errors-Sammlung, zwei
  Pin-Fehler pro Eintrag, zwei fehlerhafte Einträge, Cross-Entry-Dedupe),
  `schematic-viewer.spec.ts` (de/en-Einzelfehler-Liste + zwei
  Multi-Fehler-Tests de/en mit Fixture: `res` ohne SpiceLine +
  `unresolved symbol "foo"`).
- **Verifikation**: `npm run test` 387/387 grün (10 Suites),
  `npm run build` grün (WASM + Stencil + copy-index); Rust
  verifikation-only: `cargo clippy --all-targets --message-format=short
  -q -- -D warnings`, `cargo test -q`, `cargo fmt --all` sauber
  (keine Rust-Änderungen).
- **GUI-Evidenz** (echter Browser, `web/www` via `http://localhost:8080`,
  Sprache de, frisches Profil ohne Bibliothek): `task39-errors.asc` mit
  zwei unbekannten Symbolen (`bogus`/`F1`, `nada`/`F2`, Status
  `Symbole: 0/2`) → `.op`-Analyse → Fehler-Block
  `[data-sim-error]` mit `h3` „Netlist-Fehler (2)" + `ul[data-sim-errors]`
  mit beiden Fehlern in AST-Reihenfolge (`unresolved symbol "bogus"
  (instance "F1")`, `unresolved symbol "nada" (instance "F2")`), DOM-
  verifiziert. Screenshot `task39-01-sim-multi-error.png` (Hinweis: das
  Modell kann die PNG nicht anzeigen — Zustand per DOM-Abfrage
  verifiziert).
- Doku: „Netlist-Generator" (Mehrfehler-Sammlung-Absatz), „Unauflösbare
  Symbole", „Simulations-Ergebnisfenster" (Fehler-Block-Liste),
  „Required test cases" (Ab Task 39), „Evidence (GUI-Abnahme)"
  (task39-01), Changelog — synchron.
- Task-Datei `39-mehrfehler-netlist-generator.md` mit Abschluss gelöscht.

### 35 — Parameter-only SpiceLines im Netlist-Generator
2026-12-03 20:11 — User-Report (2026-12-03): `Netlist-Fehler: SpiceLine has
fewer node references than pins for instance "C41"` — der Plan (mit
`capmeter`-Instanz) simuliert in LTspice; webspice lieferte einen
Generator-Fehler. Fix (`web/src/sim/netlist.ts`, Web only): erstes Token
der gewählten `SpiceLine` klassifiziert den Pfad (`?` → Substitution,
`=` → parameter-only, sonst explizit-namhaft); parameter-only bei
Block-Symbolen (asy-`SpiceLine` parameter-only) → X-Zeile `X<InstName>`
+ Knoten in `pinOrder()` + (`Prefix X`: Subcircuit-Name = `Value`,
Tokens verbatim; sonst: Symbolname + `params:`-Klausel mit `Value`
zuerst), sonst → Synthese + angehängte Tokens. Semantik per
LTspice-`-netlist`-Batch-Probes gegen die offizielle Library
verifiziert (X-Präfix auch ohne `Prefix`-Attribut, `params:`-Klausel,
`Value` zuerst, leeres Netlist ohne `InstName` → Generator-Fehler,
Subcircuit-Körper in LTspice kompiliert → kein `.subckt`-Block,
Simulation scheitert downstream mit `simulation: …`, S1-Grenze).
Tests: `netlist.spec.ts` neuer `SpiceLine parameter-only (Task 35)`-
Block (8 Tests, failing-first). GUI-Evidenz:
`web/screenshots/task35-01-simulation-pot.png` (pot-Plan → kein
Netlist-Fehler, rgspice `simulation: unrecognized device 'XR9'`).
Doku: „Netlist-Generator", „Required test cases" (Ab Task 35),
„Evidence (GUI-Abnahme)", Changelog.

### 34 — SpiceLine-Synthese im Netlist-Generator (Symbole ohne `SpiceLine`)
2026-12-03 19:01 — User-Request (2026-12-03): Simulation eigener `.asc`-Pläne
scheitert sofort mit `Netlist-Fehler: missing SpiceLine for instance "R68"
(symbol "res")` — Standard-LTspice-Symbole tragen keine `SpiceLine`-SYMATTR;
LTspice synthetisiert die Zeilen zur Simulationszeit. User-Entscheidung per
Frage: LTspice-artig synthetisieren. Umsetzung (Web only, keine
Rust-Änderungen, keine neuen Dependencies, kein JSON/WASM-Vertrag,
`render.ts` unverändert (pure)):
- **`web/src/sim/netlist.ts`**: fehlendes/leeres Ergebnis der
  Fallback-Kette `s.attributes['SpiceLine'] ?? asy.properties['SpiceLine']`
  → Bauteil-Zeile wird **synthetisiert**: `InstName` (aus
  `attributes['InstName']`; fehlt/leer → Fehler `SpiceLine requires an
  InstName for instance (symbol "<name>")`, gleiche Meldung wie der
  `?`-Fall) + Knotenreferenzen in **stabiler `SpiceOrder`-Reihenfolge**
  (numerisches Pin-`properties['SpiceOrder']`; Fallback auf die
  Pin-Array-Ordnung, wenn ein Pin keinen gültigen numerischen Wert hat —
  neue Helper `pinOrder()`) + `Value` (erstes Nicht-Leere (getrimmt) von
  Instanz-`Value`-Attribut, `.asy`-`Value`-Eigenschaft — neue Helper
  `firstNonEmpty()` — verbatim als letztes Token; in beiden Quellen
  leer/fehlend → Zeile **ohne** Wert-Token, SPICE-Fehler downstream, kein
  Generator-Fehler). Entfernt: Generator-Fehler `missing SpiceLine for
  instance …` (beide Stellen, inkl. toter `tokens[0]`-Check); explizite
  `SpiceLine`-Zeilen (Token-Mapping, `?`-Substitution, Fewer-Tokens-Fehler)
  unverändert.
- **Tests**: `netlist.spec.ts` — neuer `SpiceLine-Synthese`-Block
  (9 Tests: InstName+Knoten+Value, `Value`-Attribut-Vorrang vor
  `.asy`-`Value`, `.asy`-`Value`-Fallback, ohne Value → parameterlos
  ohne Fehler, fehlendes `InstName` → Fehler, SpiceOrder-Sortierung +
  Fallback Pin-Array-Ordnung, stabile Sortierung gleicher Orders,
  leeres Attribut → Synthese); `schematic-viewer.spec.ts` —
  Generator-Fehler-Fixtures umgestellt (`res` ohne `SpiceLine` + Instanz
  ohne `InstName` → `SpiceLine requires an InstName …`, de- und
  en-Assertion) + neuer Synthese-Erfolg-Test (Netlist `V1 1 0 5\nR1
  1 0 2k\n.op` + Ergebnis-Tabelle).
- **Verifikation**: `npm run test` 264/264 grün (7 Suites; vorher 255),
  `npm run build` grün (WASM + Stencil + copy-index → `web/www/`);
  `cargo clippy --all-targets --message-format=short -q -- -D warnings`,
  `cargo test -q`, `cargo fmt --all` sauber (keine Rust-Änderungen).
- **GUI-Evidenz** (echter Browser, `web/www` via `http://localhost:8080`,
  Sprache `de`): Bibliothek als Zip der **realen** `sym/res.asy` +
  `sym/voltage.asy` importiert (SpiceLine-freie Standard-Symbole; Wizard-
  Status `Erfolgreich: 2 Symbole aus task34-lib.zip`), `task34-synth.asc`
  geladen (`V1`/`voltage` + `R1`/`res`, `SYMATTR Value DC 5` / `2k`, keine
  `SpiceLine`; Status `Symbole: 2/2`) → Simulation → `.op`-Analyse
  (echter WASM/rgspice-Lauf, synthetisiertes Netlist `V1 1 0 DC 5\nR1 1 0
  2k\n.op`): Tabelle `v(1)=5.00000`, `v(0)=0.00000`, `i(V1)=-0.00250000`,
  `i(R1)=0.00250000` (5 V / 2 kΩ = 2,5 mA), keine app-relevanten
  Konsolenfehler. Hinweis: Multi-Token-`Value` `DC 5` funktioniert
  (ein Token im Generator, rgspice-Spec `DC <v>`); ein erster
  Evidenz-Versuch mit `DC 5V` scheiterte korrekt mit rgspice
  `simulation: invalid value '5V' (line 1)` (keine `V`-Suffix-Grammatik
  in rgspice `parse_value`) → Evidenz-`Value` auf `DC 5` angepasst.
  Screenshot `task34-01-sim-synthesized.png` (Zustand programmatisch per
  DOM-Abfrage verifiziert — das Modell kann die PNGs nicht anzeigen).
- Doku: „Simulation (Task 33)" → „Netlist-Generator" (neuer **Synthese**-
  Bulle, Fehlermeldung `missing SpiceLine …` entfernt), „Required test
  cases" (Ab Task 34), „Struktur" (`netlist.spec.ts`-Kommentar),
  „Evidence (GUI-Abnahme)" (`task34-01`), Changelog (2026-12-03) —
  synchron.
- Task-Datei `34-spiceline-synthese.md` mit Abschluss gelöscht.

### 33 — Simulation via rgspice (.op-Analyse)
2026-12-03 18:24 — User-Request (2026-12-02): „bitte task 33 implementieren":
SPICE-`.op`-Simulation des geladenen `.asc`-Schaltplans via der lokalen
`rgspice`-Crate, in-browser per WASM, neues „Simulation"-Menü,
LTspice-artiges Ergebnisfenster (Knotenspannungen/Ströme) mit sauberer
Fehlerbehandlung. Umsetzung:
- **Cargo (Path-Dependency, expliziter User-Request)**: `rgspice-sim =
  { path = "D:/rust/rgspice/rgspice-sim" }` (read-only-Integration,
  WASM-kompatibel, keine transitiven Dependencies); neue Kernfunktion
  `simulate_op(netlist) -> Result<String, Error>` in `src/lib.rs`
  (`rgspice_sim::simulate` + `serde_json::to_string`), neue `Error`-Variante
  `Simulation(String)` (Display = `simulation: <message>`, rgspice-`line`-
  Info verbatim erhalten); WASM-Export `simulate_op` in `src/wasm.rs`
  (bestehendes `parse`/`parse_asy`-Muster, `Err` → `JsValue::from_str`).
- **Netlist-Generator** (neu, Web, pure): `web/src/sim/netlist.ts` —
  `generateNetlist(ast, symbols)` → `NetlistResult`; Bauteil-Zeilen aus
  `SpiceLine` (Attribut → `.asy`-Fallback), **das gesamte erste Token**
  (Namenseintrag, z. B. `R?`) wird durch den InstName ersetzt
  (LTspice-Semantik: `R?` + `R1` → `R1`, nicht `RR1`), k-ter Pin ↔ k-tes
  Token nach dem Namenseintrag, Union-Find über Weltkoordinaten-Points
  (lazy `ensure()` — unbekannte Keys sind eigene Wurzel, sonst lauft
  `find()` endlos), unbeschriftete Nets auto-numeriert in
  Erstverwendungsreihenfolge, `0` = Referenzknoten, `.op`-Synthese
  (kein `!`-TEXT → angehängt, vorhandene Direktive → nicht dupliziert).
- **Viewer** (`schematic-viewer.tsx`): neues Menü „Simulation" (de) /
  „Simulate" (en) zwischen „View" und „Help", Eintrag „`.op`-Analyse
  starten" (enabled genau bei geladenem AST, `syncSimMenu`);
  Simulations-Ergebnisfenster `[data-sim]` (Task-28-Konventionen:
  Header + Drag + ✕, Footer „Schließen", Escape, Backdrop schließt nicht)
  mit Tabelle `v(…)`/`i(…)` (je ein `.op`-Sample, `toPrecision(6)`),
  `warnings`-Sektion nur bei Einträgen und Fehler-Block: Generator-Fehler
  (`Netlist error: …`) und rgspice-Fehler (`simulation: …`) als roter
  Block im Fenster — nie als uncaught Exception.
- **Tests** (34 neu): `web/src/sim/netlist.spec.ts` neu (26 Tests:
  Referenzschaltung, Net-Benennung, `.op`-Synthese, SpiceLine/`?`-
  Substitution, Konnektivität inkl. Orientation-Mapping, Symbol-Auflösung,
  Fehlerfälle), `schematic-viewer.spec.ts` „Ab Task 33"-Block (8 Tests:
  Menü-Eintrag/Enabling, Referenz-Ergebnis `v(1)=5.00000`, `v(0)=0.00000`,
  `i(R1)=0.00500000`, `i(V1)=-0.00500000` + exakter Netlist-Vertrag,
  `warnings`-Sektion, Generator-Fehler, rgspice-Fehler, Schließen,
  i18n de/en), Rust: `simulate_op`-Einheitstests in `src/lib.rs`
  (Referenzfall + Fehler-Durchreichung).
- **Verifikation**: `cargo clippy --all-targets --message-format=short -q
  -- -D warnings`, `cargo test -q`, `cargo fmt --all` sauber; `npx tsc
  --noEmit` clean (inkl. Fix eines **vorbestehenden** TS-5.9-Fehlers in
  `web/src/symbol-library/zip.ts`: `new Blob([new Uint8Array(raw)])` —
  frisches `ArrayBuffer`-Backend als gültiges `BlobPart`); `npm run test`
  255/255 grün (7 Suites; vorher 221); `npm run build` grün (WASM +
  Stencil + copy-index).
- **GUI-Evidenz** (echter Browser, `web/www` via `http://localhost:8080`,
  Sprache `de`): (1) Bibliotheks-Import per Verzeichnis (2 Symbole
  `res`/`volt`, Status `Bibliothek: lib · 2 Symbole`), `reference.asc`
  gerendert (V1/R1, FLAG `1`/`0`); (2) Simulation-Menü → `.op`-Analyse
  (echter WASM/rgspice-Lauf, Netlist `V1 1 0 5\nR1 1 0 1k\n.op`):
  `v(1)=5.00000`, `v(0)=0.00000`, `i(R1)=0.00500000`,
  `i(V1)=-0.00500000`, `warnings`-Sektion vorhanden/hidden, keine
  Konsolenfehler; (3) `error.asc` (kein Referenzknoten) → Fehler-Block
  `simulation: circuit has no reference node '0' (or 'gnd')` im
  Ergebnisfenster, keine Exception. Screenshots
  `task33-01-simulation-menu.png`, `task33-02-sim-results.png`,
  `task33-03-sim-error.png` (Zustand programmatisch per DOM-Abfrage
  verifiziert — das Modell kann die PNGs nicht anzeigen).
- Doku: „Simulation (Task 33)" (neue Sektion: Netlist-Generator inkl.
  InstName-Regel, JSON-Vertrag `SimulationResult`, Ergebnisfenster),
  „Struktur", „WASM / Web-Export" (`simulate_op`), „Required test cases"
  (Ab Task 33), „Evidence (GUI-Abnahme)" (3 Screenshots), Changelog
  (2026-12-03) — synchron.
- Task-Datei `33-rgspice-simulation.md` mit Abschluss gelöscht.

### 32 — LTspice-Modelldateien: Import + Export/Re-Import (Models)
2026-12-02 23:26 — User-Request (2026-12-02): LTspice-Modelldateien beim
Verzeichnis-/Zip-Import verbatim importieren, Bibliotheks-Export v2
(Symbole + Modelle in eine JSON-Datei), Re-Import/Round-trip inkl.
v1-Rückwärtskompatibilität, UI-Zähler (i18n de/en) + GUI-Evidenz.
Umsetzung (Web only, keine Rust-/WASM-Änderungen, keine neuen
Dependencies, `render.ts`/`ast.ts` unverändert, `archive.ts` bleibt pure):
- **`symbol-library.ts`**: Modell-Dateimenge = `lib/cmp/`
  (`dio,bjt,jft,mos,res,cap,ind,bead`), `lib/sub/` (`sub,lib,mod,cir`),
  **Top-Level = UNION beider Endungsmengen** (User-Entscheidung via Frage:
  Task-§2 „gleiche Endungsmenge" + Spec-§2 „Modell- oder Subcircuit-
  Dateien" → Union; Doku/Code sagten zuvor „wie `lib/cmp/`" → umgestellt):
  neuer `TOP_MODEL_EXTS = new Set([...CMP_MODEL_EXTS, ...SUB_MODEL_EXTS])`;
  `modelSection()`: `parts.length === 1` → `TOP_MODEL_EXTS.has(ext) ? 2 :
  null`; `lib/cmp`/`lib/sub`-Zweige unverändert; Walk `lib/cmp` →
  `lib/sub` → Top-Level (jeweils alphabetisch), späterer Eintrag gewinnt;
  verbatim (kein SPICE-Parsing), gleiche Regel für Zip (Entry-Pfad);
  `skipped = total − parsed` (Modell-Dateien zählen nicht als skipped).
- **`idb.ts`**: DB `webspice-symbols` **v2** — neuer ObjectStore `models`
  (keyPath `name` = lowercased Basename **mit** Endung;
  `StoredModel {name, raw, source, importedAt}`), `onupgradeneeded`
  migriert v1 → v2 (Symbole bleiben erhalten); `loadLibrary()` →
  `{symbols, models, meta}`, `mergeLibrary(symbols, models, meta)`
  (Upsert, eine `readwrite`-Transaction), `clearLibrary()` leert auch
  `models`; `LibraryMeta` + `models`-Zähler (letzter Lauf).
- **`archive.ts` (pure)**: `ARCHIVE_VERSION = 2`,
  `libraryToArchive(symbols, models, exportedAt)` →
  `{format:"webspice-library", version:2, exportedAt, symbols, models}`;
  `archiveToSymbols` → `archiveToLibrary(json)` →
  `{symbols, models, skipped}`; Import akzeptiert **v1 und v2** (v1 ohne
  `models` → leere Modellmenge), `version` ≠ 1/2 oder 0 gültige Einträge
  gesamt → abfängbarer `Error`, 0 Symbole + ≥ 1 gültiges Modell =
  **gültiger** Import; Round-trip (Symbole + Modelle verbatim).
- **`schematic-viewer.tsx`**: Zähler ` · <m> Modelle` (nur m > 0) in
  Statuszeile, Settings-Status, Wizard-Erfolgszeile, `archiveSuccess`-
  Zeile, Bibliotheks-Fenster-Status und Export-Status `Bibliothek
  exportiert (N Symbole · M Modelle)`; Export-Dateiname
  `webspice-bibliothek-v2.json`; Export-Button **enabled** bei Symbolen
  **oder** Modellen; Hinweis-Zeile „Symbole **und Modelle** mit gleichem
  Namen werden überschrieben".
- **`i18n.ts` (de/en)**: `pluralModel(lang, n)` (en `1 model`/`n models`,
  de immer `n Modelle`) + neue Strings (Wizard `wizardSuccess` mit
  `· {model}`, `archiveSuccess` mit Modell-Zähler vor `aus`,
  `exportedModels`/`exportedSymbolsModels`, Settings/Bibliotheks-
  `library`-Template mit `· {model}`); String-Regressionen bleiben
  byte-identisch (Modell=0 → kein Zähler).
- **Tests**: `symbol-library.spec.ts` (Union: Top-Level `.cir`/`.sub`/
  `.mod` = Modelle, `.txt` = ignoriert — „drei Orte"-Fixture `wrong.mod`
  → `wrong.txt`; Modell-Endungen in anderen Ordnern ignoriert),
  `idb.spec.ts`/`archive.spec.ts` (v2-Round-trip, v1-Import, Ungültiges
  Modell-Einträge → skipped, 0 Symbole + 1 Modell gültig, v3/0 → Error,
  v1→v2-Migration), `schematic-viewer.spec.ts` (Modell-only-Verzeichnis-
  Import → Status `Bibliothek: mylib · 0 Symbole · 2 Modelle`, Export
  `webspice-bibliothek-v2.json` mit `symbols: []`/`models: 2`,
  `Bibliothek exportiert (0 Symbole · 2 Modelle)`; Zähler in Status/
  Settings/Wizard/`archiveSuccess`; Export-Button enabled bei nur
  Modellen).
- **Verifikation**: `npm run test` 221/221 grün (6 Suites; vorher 220),
  `npm run build` grün (WASM + Stencil + copy-index; Rust unverändert);
  kein `any` in `web/src`; `web/src/symbol-library/zip.ts` unverändert
  (git-diff-geprüft).
- **GUI-Evidenz** (echter Browser, `web/www` via
  `http://localhost:8080`, Sprache `de`, frisches Profil): (1) Drop eines
  v2-JSON-Archivs (1 Symbol `diode` + 2 Modelle `standard.dio`/`opamp.sub`,
  verbatim `raw`) auf die Canvas → Status `Erfolgreich: 1 Symbole ·
  2 Modelle aus task32-evidence-archive.json · Bibliothek:
  task32-evidence-archive.json · 1 Symbole · 2 Modelle`, Settings-Status
  `Bibliothek: task32-evidence-archive.json · 1 Symbole · 2 Modelle ·
  importiert: 2.12.2026`; (2) Bibliotheks-Fenster (File → „Bibliothek…"):
  `Bibliothek: task32-evidence-archive.json · 1 Symbole · 2 Modelle`,
  `diode`-Eintrag; (3) Settings „Export…": Status `Bibliothek exportiert
  (1 Symbole · 2 Modelle)`, Download `webspice-bibliothek-v2.json`
  (Inhalt geprüft: `version: 2`, Symbol inkl. `raw` + AST, beide Modelle
  verbatim); (4) Re-Import der exportierten Datei (Round-trip) → `Erfolgreich:
  1 Symbole · 2 Modelle aus webspice-bibliothek-v2.json · Bibliothek:
  webspice-bibliothek-v2.json · 1 Symbole · 2 Modelle`. Screenshots
  `task32-01-import-models.png`, `task32-02-library-window.png`,
  `task32-03-export.png`, `task32-04-reimport.png` (s. Doku „Evidence
  (GUI-Abnahme)").
- Doku: „Nutzer-Symbolbibliothek (Web)" (Top-Level = **Union** aus cmp-
  und sub-Endungen, Modell-Import-Regeln), „Required test cases"
  (Modell-Endungen in anderen Ordnern und fremde Endungen an Top-Level
  ignoriert), Wizard-Wortlaut (`Erfolgreich: 1 Symbole · 1 Modelle aus
  mylib`), „Grenzen" (kein „kein version ≥ 2" mehr), „Evidence
  (GUI-Abnahme)" (4 task32-Screenshots), Changelog (2026-12-02,
  Union-Formulierung) — synchron.
- Task-Datei `32-ltspice-model-import.md` mit Abschluss gelöscht.

### 31 — i18n: Deutsch + Englisch (Web-Frontend)
2026-12-01 08:38 — User-Request (2026-12-01): „Kannst du das frontend so
umbauen, dass es sowohl deutsche als auch englische sprache unterstützt?"
Umsetzung (Web only, keine Rust-Änderungen, keine neuen Dependencies,
keine API-/WASM-Kontrakt-Änderungen, `render.ts` unverändert):
- **`web/src/i18n.ts` (neu)**: flache Übersetzungs-Tabelle
  (`translations: Record<Language, Translations>`, `de`/`en`),
  `resolveLanguage()` (localStorage `webspice.language` hat Vorrang vor
  `navigator.language`: `en*` → `en`, sonst `de`), `setLanguage()`,
  `localeOf()` (`de-DE`/`en-US`), `pluralSymbol(lang, n)` (en: `1 symbol`/`n
  symbols`; de: immer `n Symbole`), `format()` (`{key}`-Placeholder).
- **`schematic-viewer.tsx`**: Sprache als Feld-Initialisierer
  (`private language = resolveLanguage()`, vor dem ersten Render) +
  imperatives `applyLanguage()` (alle UI-Texte: Menü, Status, Splash,
  Wizard, Settings, Bibliotheks- & Info-Fenster, No-File, aria-labels);
  keine `@State` (Re-Render würde das imperativ gerenderte SVG entfernen);
  neue Settings-Sektion „Sprache" (`<select data-language-select>`,
  persistiert); zentrale `renderStatus()` + `lastFile`-Feld (aus
  `loadFile()`), damit der Parse-Status bei Sprachwechsel neu gebildet wird.
- **Tests** (`schematic-viewer.spec.ts`, „Ab Task 31"-Block, 13 Tests):
  Auto-Detection (en-US/de-DE + leeres localStorage → Menü, File-Menü,
  Splash-Buttons, Status), Persistenz (Select → localStorage-Value;
  gespeicherter Wert hat Vorrang über `navigator.language` in beide
  Richtungen), Selector-Wechsel (alle UI-Texte de↔en, Select-Wert
  synchron, Bibliotheks-Fenster folgt), SVG-Knotenidentität über
  Sprachwechsel (kein Re-Render), Plural (en: 1 symbol/2 symbols, de:
  1 Symbole/2 Symbole), Datumsformat (de-DE vs. en-US in Settings-Status +
  Bibliotheks-Liste).
- **Verifikation**: `npm run test` 199/199 grün (186 + 13 neu),
  `npm run build` grün. GUI-Evidenz: `web/screenshots/task31-01-german.png`
  (Auto-Detect `de-DE`: Menü `Datei · Bearbeiten · Anzeige · Hilfe`, Splash
  „Schematic öffnen"/„Bibliothek einrichten"/„Später", Status
  `keine Symbol-Bibliothek`), `web/screenshots/task31-02-english.png`
  (Selector `en`: Menü `File · Edit · View · Help`, Splash „Open schematic"/
  „Set up library"/„Later", Status `no symbol library`),
  `web/screenshots/task31-03-settings-language.png` (Settings mit Sektion
  „Sprache", `data-language-select` mit Optionen „Deutsch"/„English",
  Bibliotheks-Sektion). Programmatische DOM-Verifikation der Texte
  (a11y-Snapshot/Evaluate) für alle drei Screenshots. Doku: „Changelog"
  (2026-12-01), „Struktur" (i18n.ts), „Verhalten" (i18n-Bulle, Settings,
  `localeOf`), „Required test cases" (Ab Task 31), „Evidence (GUI-Abnahme)"
  (task31-01/02/03).

### 30 — Hintergrund-Grid deckt die gesamte Canvas-Fläche (Hochkant/Letterbox-Fix)
2026-11-30 23:18 — User-Request (2026-11-30): „Bei hochkant
Bildschirmen wird das Grid im Hintergrund nur 4:3 gerendert."
Root Cause: `applyGridRect()` übergab das `viewBox`-Attribut an
`gridRect(vb, t, k)`, das es als sichtbare Region behandelte — das SVG
rendert aber mit `preserveAspectRatio="xMidYMid meet"`: weicht das
Element-Seitenverhältnis ab, zeigt das Element in der längeren
Dimension mehr (Letterbox), und das Grid deckte nur das
viewBox-Seitenverhältnis + je 25 % Rand. Umsetzung (Web only, keine
Rust-Änderungen):
- **`viewport.ts` (pure)**: neue Funktion `visibleViewBox(vb, ew, eh)`
  — sichtbare viewBox-Region aus Element-Client-Größe (Skala
  `s = min(ew/vw, eh/vh)`, sichtbare Ausdehnung `ew/s` bzw. `eh/s`,
  zentriert); Fallback = `vb` unverändert (finite-normalisiert), wenn
  Element- oder viewBox-Größe nicht-finit/≤ 0 (z. B. jsdom ohne
  Layout) → altes Verhalten, kein NaN.
- **`schematic-viewer.tsx`**: `applyGridRect()` liest
  `svgEl.getBoundingClientRect()` und übergibt
  `visibleViewBox(parseViewBox(), ew, eh)` an die **unveränderte**
  `gridRect` — das Grid deckt die gesamte sichtbare Canvas-Fläche
  (inkl. Letterbox) plus je 25 % Rand in jedem Seitenverhältnis.
  Neuer `window`-`resize`-Listener (`onWindowResize` →
  `applyGridRect()`, in `componentDidLoad` an-, in
  `componentWillUnmount` abgehängt) — Grid-Bounds bei
  Fenster-Resize/Rotation neu gesetzt (kein Re-Render nötig).
- **Tests**: `viewport.spec.ts` — `visibleViewBox`-Block (6 Tests:
  gleiches Seitenverhältnis → unverändert; Hochkant 100×90/100×60 →
  `{0, −15, 100, 90}`; Quer 150×60 → `{−25, 0, 150, 60}`; verschobene
  vb; 0×0/NaN/negativ → Fallback; nicht-finite vb → endliche Werte).
  `schematic-viewer.spec.ts` — „Ab Task 30"-Block (3 Tests:
  gestubbeltes `getBoundingClientRect()` — Hochkant 300×500, vb
  100×100, k=1, t=0 → Grid {−25, −75, 150, 250} statt 150×150; jsdom
  0×0 → Fallback 150×150; `window`-resize nach Stub-Wechsel 500×300 →
  {−75, −25, 250, 150}).
- **Verifikation**: `npm run test` 186/186 grün (177 + 9 neu),
  `npm run build` grün. GUI-Evidenz: `web/screenshots/task30-01-grid-portrait.png`
  (Hochkant 750×1000, `resistor-bridge.asc` via DataTransfer;
  programmatisch verifiziert: Screen-BBox der `.plan-grid`-Rect ⊇
  Canvas-Element-BBox — GRID x∈[−183.5, 917.5], y∈[−190.25, 1083.25]
  vs. CANVAS x∈[0, 734], y∈[29, 864], `COVERS: true`). Doku:
  „Hintergrund-Grid (2026-11-29)" (Letterbox-Fix-Absatz), „Struktur"
  (viewport.ts/spec-Kommentar), „Required test cases" (Plan-Grid-Bulle
  + 2 neue Bulle), „Evidence (GUI-Abnahme)" (task30-01), Changelog.
  `render.ts` unverändert (pure), Grid bleibt Komponente-Theme-Wert,
  kein `any`, keine neuen Dependencies.

### 29 — Settings „Bibliothek"-Sektion aufgeräumt
2026-11-30 22:58 — User-Request (2026-11-30): Die Bibliothek-Sektion der
Settings soll nur „Import Datei", „Import Verzeichnis" und „Export" haben;
„Import Datei soll sowohl zip als auch json entgegen nehmen";
„Bibliothek entfernen" soll „etwas abgesetzt" stehen. Geklärt: Labels
Deutsch („Datei importieren…", „Verzeichnis…", „Export…");
„Bibliothek ansehen…" wird **komplett entfernt** (Bibliotheks-Fenster
bleibt über File → „Bibliothek…" erreichbar). Umsetzung (Web only, keine
Rust-Änderungen):
- **Settings-Aktionen ausschließlich** „Datei importieren…",
  „Verzeichnis…" (nur wenn `canPickDirectory`) und „Export…"
  (Umbenennung von „Bibliothek exportieren…", Handler/Disabled-Logik
  unverändert: `disabled` bei leerer Bibliothek). „Bibliothek entfernen"
  (einziger Full-Reset) steht **abgesetzt** in eigener Row
  `.settings-actions-remove` (Flex, `margin-top`/`padding-top` 12 px,
  `border-top: 1px solid #332E27`; Button-Selektor `.settings-actions
  button, .settings-actions-remove button`).
- **Ein Input für Zip und JSON**: neues verstecktes `<input>` mit
  `accept=".zip,.json"` (`data-import-file-input`) ersetzt die separaten
  `.zip`-/`.json`-Inputs; `onImportFileChange` routet per Dateiendung:
  `.zip` → `importFromZip`, `.json` → `importFromArchive` (Merge,
  `archiveSuccess`-Zeile, gleicher Wortlaut wie der `.json`-Drop-Pfad),
  andere Endungen → ignoriert (kein Import, kein Fehler). Entfernt:
  „Zip…" (`zipInputEl`/`onZipChange`/`openZipPicker`), „Archiv
  importieren…" (`archiveInputEl`/`onArchiveChange`/
  `openArchivePicker`), „Bibliothek ansehen…" (`onSettingsOpenLibrary`).
  Wizard-Zip-Input und DropZone-Pfade unverändert; Escape-Ketten-Code
  unverändert (Zustand „Bibliothek + Settings offen" per UI nicht mehr
  erreichbar — die Spec simuliert ihn per DOM).
- Tests: `schematic-viewer.spec.ts` — Strukturtest (`.settings-actions`
  enthält exakt „Datei importieren…", „Verzeichnis…", „Export…" in
  dieser Reihenfolge; Remove-Row; entfernte Labels abwesend),
  „Datei importieren…" klickt `input[data-import-file-input]`
  (`accept=".zip,.json"`), neue Routing-Tests (`.zip` mit synthetischem
  Zip → `importFromZip`: Settings schließt, Status `Bibliothek:
  mylib.zip · 1 Symbole`, IDB besetzt; `.json` → Merge, bestehender
  Test auf den neuen Input adaptiert; `.txt` → ignoriert: kein Import,
  kein Fehler, Settings bleibt offen); „Bibliothek ansehen…"-Test
  entfernt, Escape-Ketten-Test simuliert den Zustand per DOM.
- Verifikation: `npm run test` 177/177 grün (2 Tests entfernt, 3
  neu), `npm run build` grün (wasm + stencil + copy-index); keine
  Rust-Änderungen; keine neuen Dependencies, `render.ts` unverändert
  (pure), kein `any` in `web/src`.
- GUI-Verifikation (echter Browser, `web/www` via
  `http://localhost:8787`; frisches Profil → Splash + Wizard →
  „Später" → File → „Settings…"): `.settings-actions` enthält exakt
  ["Datei importieren…", "Verzeichnis…", "Export…"],
  `.settings-actions-remove` exakt ["Bibliothek entfernen"],
  Export **disabled**, `input[data-import-file-input]` mit
  `accept=".zip,.json"`, Status `keine Symbol-Bibliothek`,
  Computed-CSS der Remove-Row (flex, 12px/12px, `1px solid
  rgb(51, 46, 39)`), keine Konsolenfehler.
- GUI-Evidence: `task29-01-settings.png` (s. Doku „Evidence
  (GUI-Abnahme)"); die Einträge `task22-03-settings.png` und
  `task27-03-settings-actions.png` als „überholt durch Task 29"
  markiert.
- Doku: „Verhalten <schematic-viewer>" (Settings-Fenster-Bulle,
  Bibliotheks-Verwaltung-Bulle), „Nutzer-Symbolbibliothek (Web)"
  (Quellen 1/2/4, Export/Import), „Required test cases" (Task-22-(d),
  Task-27-Block, neuer „Ab Task 29"-Block), „Evidence (GUI-Abnahme)"
  (neues Screenshot, zwei überholte Einträge), Changelog — synchron.
- Task-Datei `29-settings-library-actions.md` mit Abschluss gelöscht.

### 28 — Draggable Dialog-Fenster (Header-Drag + ✕-Button)
2026-11-30 22:16 — User-Request: „Alle Fenster, also jedes Fenster, an dem
Header durch die Gegend draggen können … und oben rechts ein Schließen-Button."
Scope (geklärt): alle Dialog-Fenster **außer dem Splash** (fix zentriert,
kein Header/✕/Drag); Footer-„Schließen"-Buttons bleiben erhalten. Umsetzung
(Web only, keine Rust-Änderungen):
- **Gemeinsame Header-Row** `.dialog-header` in Settings, Bibliothek, Info und
  Wizard (`.dialog-header`-Wrapper mit Titel + `<button class="dialog-close-x"
  aria-label="Schließen">✕</button>`): ✕ fährt denselben Close-Pfad wie der
  Footer-Button (`onSettingsClose`/`onLibraryClose`/`onInfoClose`/
  `onWizardCloseX = closeWizard()` — Wizard-✕ lässt das Splash offen,
  Task-26-Semantik). CSS: `.dialog-header` (Flex-Row `space-between`,
  `cursor:grab`, `user-select:none`, `touch-action:none`), Titel-Margins
  neutralisiert, `.library-window .dialog-header { grid-column: 1 / -1 }`
  (Grid-Fenster), `.dialog-close-x` (24×24, Theme-Rand `#332E27`, Hover
  `#2A251E`), `.is-dragging` (Cursor `grabbing`, ✕ `pointer-events:none`).
- **Drag**: `pointerdown` auf `.dialog-header` (primärer Button 0, **nicht**
  auf dem ✕-Button per `target.closest('button')`) startet; window-level
  `pointermove`/`pointerup`/`pointercancel` (kein `setPointerCapture` —
  jsdom-testbar); Karte = `header.parentElement`, Overlay = Karten-Parent;
  `transform: translate3d(x, y, 0)` auf der **Karte** (nicht dem Overlay),
  Offset je Karte imperativ in `Map<Element, {x, y}>` (kein `@State`),
  zweiter Drag setzt vom aktuellen Offset fort; Viewport-Clamp
  `max(0, (overlay.clientWidth − card.clientWidth) / 2)` je Achse.
- **Offset-Reset an allen Close-Pfaden** (Footer-Button, ✕, Escape, Wizard
  „Fertig"/„Später"): die Refs zeigen auf die **Overlays** — die Close-
  Methoden holen die Karte per `overlay.querySelector('.settings'|'.info'|
  '.library-window'|'.wizard')` und `resetDialogOffset` leert
  `style.removeProperty('transform')` + Map-Eintrag + `.is-dragging`
  (jsdom: `style.transform = ''` reicht nicht — `removeProperty` nötig).
  `componentWillUnmount` beendet einen laufenden Drag.
- Tests: `schematic-viewer.spec.ts` Task-28-Block, 8 `it`s (Header/✕-Struktur
  in allen 4 Dialogen, Footer- + ✕-Schließen inkl. Wizard-Splash-offen,
  Drag-Transform + zweiter Drag setzt fort, Overlay-Clamp in beiden
  Richtungen, ✕/Button-1 starten keinen Drag, `pointercancel` beendet,
  Offset-Reset Footer + ✕ mit Reopen-zentriert, Splash ohne Header/✕).
- Verifikation: `npm run test` 176/176 grün, `npm run build` grün
  (eine TS-Fix: `resetDialogOffset(card: Element | null)` + `instanceof`
  Narrowing — Stencil-Typcheck, der Jest nicht sieht); Rust unverändert;
  keine neuen Dependencies, `render.ts` unverändert (pure), kein `any`.
- GUI-Verifikation (echter Browser, `web/www` via `http://localhost:8787`):
  Wizard über Header gedraggt (`translate3d(35px, 150px, 0)`), ✕ schließt
  den Wizard (Splash bleibt offen), „Später" schließt das Splash,
  Settings gedraggt (`translate3d(120px, 80px, 0)`), Bibliothek gedraggt
  (`translate3d(-20px, 100px, 0)` — x an die Clamp-Grenze (800−760)/2=20
  geklemmt), Close → Reopen → Transform leer (zentriert).
- GUI-Evidence: `task28-01-settings-dragged.png`,
  `task28-02-wizard-dragged.png`, `task28-03-library-dragged.png`
  (s. Doku „Evidence (GUI-Abnahme)").
- Doku: „Verhalten <schematic-viewer>" (neue gemeinsame Sektion
  „Dialog-Header (Task 28)" + Settings/Bibliothek-Schließen-Formulierung),
  „Start-Erfahrung" (Splash fix, Wizard-Header mit ✕ + Drag, Schließen-
  Semantik), „Required test cases" („Ab Task 28"-Block), „Evidence
  (GUI-Abnahme)" (3 Screenshots), Changelog — synchron.
- Task-Datei `28-draggable-dialogs.md` mit Abschluss gelöscht.

### 27 — Bibliotheks-Browser + Merge-Import + Bibliotheks-Export
2026-11-30 21:41 — User-Request: Bibliotheksinhalt in der UI anzeigen, neue
Teile per **Merge** importieren (ersetzt Task-15-Vollersatz), Bibliothek wieder
exportieren (Format frei; wichtig ist nur Round-trip). Umsetzung (Web only,
keine Rust-Änderungen):
- **Merge-Semantik**: alle Importe (Verzeichnis, Zip, JSON-Archiv) upserten
  nach Name — gleicher Name wird als Ganzes überschrieben, der Rest bleibt
  erhalten (`idb.ts` neu: `mergeLibrary()`, eine `readwrite`-Transaction über
  `symbols`+`meta`, kein `clear()`); `meta` = Statistik des letzten Laufs;
  `<n> Symbole` in Statusleiste/Settings/Wizard = Bibliotheks-Größe (Union);
  `navigator.storage.persist()` best-effort; „Bibliothek entfernen" bleibt
  einziger Full-Reset. Wortlaut „Der Import ergänzt die Bibliothek; Symbole
  mit gleichem Namen werden überschrieben" in Wizard Schritt 1 + `.settings-note`.
- **Bibliotheks-Fenster** `[data-library]`/`.library-overlay` (Konventionen wie
  Settings: Escape + „Schließen", Backdrop-Klick schließt nicht, A11y-Dialog):
  Titel + Statuszeile, Suchfeld (live, case-insensitive Teilzeichenkette),
  Liste (sortiert, `data-name`/`data-source`/`data-imported`, „keine Symbole"
  bei leer), Vorschau via `renderSymbolPreview` (reine AST→SVG: Geometrie ohne
  Rotation, viewBox = BBox ± 10 px, Fallback 100×100). Öffnung: File →
  „Bibliothek…" (Reihenfolge „Open…", „Open Symbol…", Trennlinie,
  „Bibliothek…", „Settings…") + Settings-Button „Bibliothek ansehen…"
  (öffnet **über** offenem Settings).
- **Archiv** (`web/src/symbol-library/archive.ts`, pure): Format v1
  `{format: "webspice-library", version: 1, exportedAt, symbols:
  [{name, raw, symbol, source, importedAt}]}`; Export = Download
  `webspice-bibliothek-v1.json` (Button **disabled** bei leerer Bibliothek,
  Status `Bibliothek exportiert (n Symbole)`); Import per Settings-Button
  „Archiv importieren…" (verstecktes `.json`-`<input>`) **und** `.json`-Drop
  (nur erste Datei; `onDrop`-Doku erwähnt den Endungs-Router) → Merge +
  Status `Erfolgreich: N Symbole aus <Dateiname> · Bibliothek: <Dateiname> · n Symbole`;
  ungültige Einträge → `skipped`, 0 gültige/anderes `format`/fremde
  `version` → Fehler-Panel, IDB unverändert.
- Tests: `symbol-library.spec.ts` (Volle-Ersatz- → Merge-Erwartungen, nie
  schwächen), `archive.spec.ts` neu (Round-trip, `skipped`, Format/Version,
  leeres `symbols`), `render.spec.ts` (Vorschau-Geometrie/BBox),
  `schematic-viewer.spec.ts` Task-27-Block (Menü-Eintrag, Liste/Sortierung/
  Suche/Vorschau/leer, Export-States, Archiv-Import-Merge, Drop, Fenster über
  Settings, Escape-Kette).
- Verifikation: `npm run test` 168/168 grün, `npm run build` grün (kein `.asy`
  in `web/www/`), Rust unverändert (clippy `-D warnings`, `cargo test`,
  `cargo fmt` alle sauber), keine neuen Dependencies, `render.ts` rein,
  kein `any` in `web/src`.
- GUI-Evidenz: `task27-01-library-window.png`, `task27-02-library-search.png`,
  `task27-03-settings-actions.png`, `task27-04-roundtrip.png` (s. Doku
  „Evidence (GUI-Abnahme)").

### 26 — Dark Theme (Kupfer/Amber) + Wizard-UX-Fixes + Splash-Breite
2026-11-29 17:20 — User-Request: „Alles komplett dunkel" + 3 Wizard-UX-Mängel:
(1) nach Verzeichnis-/Zip-Auswahl kein Feedback was gewählt wurde, (2) Schritt 3
hat keinen Fortschritts-Indikator, (3) Auto-Close nach erfolgreichem Wizard-Import
ist zu früh — gewünscht: Erfolg sichtbar bleiben, Wizard über „Fertig" schließen,
Splash bleibt offen. Umsetzung (Web only, keine Rust-Änderungen):
- Palette (aus `splash/splash.png` abgeleitet): App-Hintergrund `#141210`,
  Text `#ECE5DA`, gedämpft `#A29888`, Oberfläche `#1E1B17`, Rand `#332E27`,
  CTA `#E18D1A` (Rand `#B97413`, Text `#1A130B`), Hero+Canvas `#12100D`,
  Hover `#2A251E`, inaktiver CTA `#3A352C`, Fehler-Text `#FF8A80`;
  Fehler-Panel farbig intakt (Hintergrund `#C62828` / Text `#FFD6D6`).
  Grüne Button-Palette vollständig ersetzt.
- `schematic-viewer.css`: komplettes Theme dunkel (`.viewer`, `.canvas`,
  Menüleiste, Settings, Splash, Wizard, Statuszeile, Fehler-Panel);
  `web/index.html`: Body-Styles (Hintergrund/Text) dunkel.
- `render-config.json`: `textColor` `#000000` → `#ECE5DA` (render.ts bleibt
  rein — alle Farben weiterhin config-gesteuert).
- `schematic-viewer.tsx`: `wizardSource` State + `wizardSourceLabel`
  (gesetzt in `onWizardPickDir`/`onWizardZipChange`, zurückgesetzt in
  `openWizard`/`closeWizard`; No-Source-Platzhalter exakt
  „Noch keine Quelle gewählt"); Quellen-Zeile `data-wizard-source` sichtbar
  auf Schritt 2 **und** als erste Zeile von Schritt 3;
  `.wizard-throbber` (`data-wizard-throbber`) `.is-active` genau iff
  `wizardStep === 3 && wizardResult === null` (Fortritt nur solange ausstehend);
  Erfolgs-Zeile + neuer Button `data-wizard-foot-ok` „Fertig"
  (`onWizardDone = closeWizard()` — schließt nur den Wizard); der Task-25-
  Auto-Close (1,2 s) wurde aus dem Wizard-Pfad von `finalizeImport` entfernt
  (Settings-Pfad schließt weiterhin alle Overlays).
- Splash-Karte: `width: min(720px, 100%)` (vorher `min(480px, 100%)`).
- Tests: `schematic-viewer.spec.ts` Task-25-Block an die neue Semantik
  angepasst (kein Auto-Close aus dem Wizard) + neue Fälle: Quellen-Zeile auf
  Schritt 2 und 3, Throbber `.is-active` bei Pending und inaktiv bei Erfolg,
  „Fertig" schließt nur den Wizard (Splash sichtbar, Setup versteckt, Status
  + IDB/Meta intakt); `render.spec.ts`: `textColor` `#ECE5DA`.
- Verifikation: `npm run test` grün, `npm run build` grün (`web/www/` sauber);
  Rust unverändert: `cargo clippy --all-targets -D warnings` sauber,
  `cargo test -q` grün, `cargo fmt --all` sauber. Keine Konsolenfehler im
  Browser (Konsole leer in allen Szenarien).
- GUI-Verifikation (echter Browser, `web/www` via lokalem HTTP-Server):
  6 Szenarien — (1) dunkler Splash min. 720 px breit, Hero + Buttons;
  (2) Wizard Schritt 2: `Quelle: mylib` sichtbar, Start aktiv;
  (3) Schritt 3: `Import läuft…` + Throbber `.is-active` (deterministisch
  per verzögerter `finalizeImport`-Stub); (4) Erfolg:
  `Erfolgreich: 2 Symbole aus mylib` + Button „Fertig", Throbber inaktiv,
  Wizard + Splash weiterhin offen, Bibliothek committet, Status
  `Bibliothek: mylib · 2 Symbole`; (5) „Fertig" → Wizard versteckt,
  Splash sichtbar, Setup versteckt; (6) `resistor-bridge.asc` (223 bytes)
  gerendert (`res` aufgelöst 1/1, Viewport 9 Kinder), Splash + Wizard
  und No-File-Wasserzeichen versteckt, Status `resistor-bridge.asc · 223
  bytes · Parse: 3 ms · wires: 2, flags: 2, bustaps: 0, symbols: 1, texts: 1,
  graphics: 0 · Symbole: 1/1 · Bibliothek: mylib · 2 Symbole`.
- GUI-Evidence (echte PNG-Aufnahmen):
  `web/screenshots/task26-01-splash-dark.png`,
  `task26-02-wizard-step2-source.png`,
  `task26-03-wizard-step3-throbber.png`,
  `task26-04-wizard-success-fertig.png`,
  `task26-05-post-fertig.png`,
  `task26-06-canvas-dark.png` (s. „Evidence (GUI-Abnahme)").
- Doku: „Theme (Task 26)" (neue Sektion mit Palette), „Start-Erfahrung
  (Task 25/26)" (Quellen-Zeile, Throbber, „Fertig", kein Auto-Close im
  Wizard, Splash-Breite), „Render-Konfiguration" (`textColor`),
  „Required test cases", „Evidence (GUI-Abnahme)" (6 Screenshots),
  Changelog — synchron mit dem Code.
- Task-Datei `26-dark-theme-wizard-ux.md` mit Abschluss gelöscht.

### 25 — Splash + 3-Schritte-Setup-Wizard + No-File-Wasserzeichen
2026-11-29 10:53 — User-Request (Kontext: Tasks 22/23, Bild-Briefing Task 24):
"Photoshop-artiges" Start-Erlebnis: (1) Hero-Bild `splash/splash.png`
(1600×800, 2:1, Repo-Root `splash/`, Repo-Dateien nicht von Agent
erschlagen) oberer Streifen der Splash-Karte (`aspect-ratio: 2/1`,
`object-fit: cover`), (2) 3-Schritte-Setup-Wizard (Verzeichnis / Zip /
Status) **über dem Splash** statt Settings-Fenster, nur bei leerer
Bibliothek (`libraryMeta === null`, Settings-Pfad bleibt intakt),
(3) zentriertes „keine Datei geladen"-Wasserzeichen in der Canvas
**nach** „Später"; `[data-splash-error]` entfernt (Erfolg/Status über
Wizard-Schritt 3); neues Trigger-Verhalten: Splash **immer** beim
App-Start (auch mit vorhandener Bibliothek), „Bibliothek einrichten"
+ Wizard nur bei `libraryMeta === null`; Auto-Close Splash+Wizard nach
Wizard-Import-Erfolg (1,2 s); `stencil.config.ts` Copy-Regel
`{ src: '../splash', dest: 'splash' }` → `web/www/splash/splash.png`.
Umsetzung: `schematic-viewer.tsx` — Splash-Karte (hero `img` +
Titel/Claim + Buttons „Schematic öffnen" / „Bibliothek einrichten"
/ „Später", kein Escape-/Backdrop-Schließen), Wizard `data-wizard`
(Schritt 1 Auswahl, Schritt 2 Verzeichnis `showDirectoryPicker` /
eigener Zip-Input `data-wizard-zip`, Schritt 3 Status `data-wizard-status`
+ Fehler `data-wizard-error` + Fußzeile `data-wizard-foot3` [Zurück|Später]
nur bei Fehler), „Später" auf allen Positionen = `onSplashSkip`
(ein gemeinsamer Pfad: Overlay schließen, Watermark zeigen),
Zip-Pflick → sofort `finalizeImport(importFromZip, { fromWizard: true })`;
Wizard-Start erst aktiv wenn Verzeichnis gewählt (AbortError still);
Erfolg: `Erfolgreich: N Symbole aus <source>` + Auto-Close (Splash+
Wizard zusammen); Fehler: rote `String(err)`-Zeile + Haupt-Fehler-Panel;
„Zurück" → Schritt 2. Watermark `.canvas .no-file` sichtbar genau wenn
Start-Erfahrung geschlossen UND `ast === null` (`.asc`-Laden blendet es
wieder aus). Statusquellen: Verzeichnis → `dir.name`, Zip → `file.name`,
`Bibliothek: <source> · N Symbole`. CSS: `.splash-hero`, `.wizard-*`,
`.no-file` in `schematic-viewer.css`. Spec: Task-25-Block
(supersedet Task-23-Block) (a)–(i): (a) leere IDB → Splash + Wizard
Schritt 1 sichtbar, (b) „Später" → beide Overlays versteckt, Watermark
sichtbar, Status „keine Symbol-Bibliothek", (c) Verzeichnis-Picken →
Schritt 2 aktiv, (d) Zip-Upload → Schritt 3 status `Erfolgreich` +
Auto-Close, (e) defekte Zip → Schritt 3 Fehler-Text + Fußzeile sichtbar
+ Haupt-Panel, (f) „Zurück" → Schritt 2, (g) „Bibliothek entfernen"
(geleerte IDB) → Splash+Wizard neu, (h) Wasserzeichen nach `.asc`-Laden
wieder unsichtbar, (i) vorgefütterte IDB → Splash sichtbar,
„Bibliothek einrichten" **unsichtbar**, Wizard unsichtbar; Task-23-Tests
durch neue Semantik ersetzt (Splash schließt jetzt bei Erfolg,
Settings bleibt offen). Verifikation: `npm run test` 130/130 (5 Suites),
`npm run build` grün (www + splash kopiert, `web/www/splash/splash.png`
vorhanden); Rust unverändert: `cargo clippy --all-targets -D warnings`
sauber, `cargo test -q` 79+20+1 grün, `cargo fmt --all` sauber.
GUI-Verifikation (echter Browser, `http://localhost:8080`, `web/www`
via `python -m http.server 8080`): 7 Szenarien — (1) Splash + Wizard
Schritt 1, Status „keine Symbol-Bibliothek"; (2) Wizard Schritt 2,
Start-Button inaktiv bis Verzeichnis gewählt; (3) defekte Zip →
Fehler `Error: defekte Zip-Datei: EOCD-Endungs-Record nicht gefunden`,
Fußzeile + Haupt-Panel, Splash+Wizard offen; (4) „Zurück" → Schritt 2,
mylib.zip → Erfolg + Auto-Close, Status `Bibliothek: mylib.zip · 2
Symbole`, IDB `diode`/`res` + meta `total:2`, noFile sichtbar; (5) IDB
gelöscht + Reload → frischer Splash → „Später" → noFile, Status
„keine Symbol-Bibliothek", IDB leer; (6) Einstellungen → „Zip…" →
mylib.zip → Reload: Splash sichtbar, „Bibliothek einrichten"
versteckt, Status `Bibliothek: mylib.zip · 2 Symbole`, IDB intakt;
(7) `resistor-bridge.asc` laden → Überlager geschlossen, noFile
unsichtbar, Schaltung gerendert (R1/1k aus Bibliothek, V1, Wires,
Flags, `.tran 10m`), Status `resistor-bridge.asc · 211 bytes ·
Parse: 51 ms · wires: 2, flags: 2, bustaps: 0, symbols: 1, texts: 1 ·
Symbole: 1/1 · Bibliothek: mylib.zip · 2 Symbole`. Keine
Konsolenfehler in einem der Szenarien. GUI-Evidence:
`web/screenshots/task25-01-splash-wizard.png`, `task25-02-wizard-step2.png`,
`task25-03-wizard-zip-error.png`, `task25-04-wizard-zip-success.png`,
`task25-05-splash-skip-nofile.png`, `task25-06-library-preloaded-splash.png`,
`task25-07-schematic-loaded.png` (s. „Evidence (GUI-Abnahme)").
Doku: „Struktur" (splash-Copy-Regel), „Start-Erfahrung (Task 25)"
(neue Sektion), „Required test cases" (Task-25-Block a–i),
„Evidence (GUI-Abnahme)" (7 Screenshots), Changelog — synchron.
Task-Datei `25-splash-wizard-nofile.md` mit Abschluss gelöscht.

### 24 — Splash-Hero-Bild: Bild-Briefing finalisiert
2026-11-28 15:44 — User-Request (Kontext): Der Splash von Task 25 braucht
ein Hero-Bild für den oberen Streifen; das Bild wird vom User extern per
Image-Generator erzeugt. Dieser Task liefert das finale Briefing: fertigen,
kopier- und startbaren Prompt + exakte Abmessungen + Stil-Anforderungen.
Umsetzung: **kein Code, keine Doku** — Deliverable ist das finalisierte
Briefing (in dieser Entry; die Task-Datei `24-splash-hero-image.md` ist
mit dem Abschluss gelöscht, Task 25 referenziert diese Entry):
- **Abmessungen: 1600 × 800 px (2:1, horizontal).** Splash-Karte ≈ 5:4
  (Breite `min(480px, 100%)`); Hero-Strip = obere ≈ 60–70 % der Karte
  (CSS `aspect-ratio: 2/1`, `object-fit: cover`); 1600 px Breite ≥ 3,3×
  Kartenbreite → scharf auf HiDPI/Retina. PNG.
- **Stil:** Hell: Weiß bis sehr helles Blau-Weiß, clean. Feine,
  gleichmäßige Line-Art in einem gedämpften technischen Blau (#1a5fb4):
  Schaltungsmotive — Widerstand (Zickzack), Spule (verbogene Bögen),
  Kondensator (zwei parallele Platten). Lockere horizontale Komposition
  mit großzügiger Weißraum-Fläche; flach — keine Fills, keine Schatten,
  keine Verläufe. **Kein Text, keine Zahlen, keine Logos, keine
  Wasserzeichen.**
- **Prompt (EN, kopier- und startbereit):**
  "Clean, minimal horizontal banner for a professional web app start
  screen. Pure white to very pale blue-white background. Thin, elegant
  line-art illustrations of electronic circuit symbols — a resistor
  (zigzag), a coil/inductor (connected arcs), a capacitor (two parallel
  plates) — in a uniform muted technical blue (#1a5fb4), thin consistent
  stroke, no fills, no shadows, no gradients. Symbols loosely scattered
  in a sparse horizontal composition with generous white space. Flat,
  modern, precise, technical. Absolutely no text, letters, numbers,
  logos or watermarks."
- **Zielort des fertigen Bildes:** `web/splash/splash.png` (Task 25
  übernimmt es in den Build-Output als `splash/splash.png`). User ersetzt
  den Task-25-Platzhalter durch das generierte Bild (1600×800, PNG) und
  startet danach `npm run build` in `web/`.
Done-when erfüllt: (1) Briefing finalisiert und dem User übergeben
(Sitzungsantwort); (2) Task 25 referenziert das Briefing (Zeilen
"Hero-Bild-Briefing … final in Task 24", "1600×800 px, 2:1 — Briefing:
Task 24" → zeigen auf diese Entry); (3) Abschluss-Bookkeeping dieser
Entry + Task-Datei gelöscht.

### 23 — Initialer Bibliotheks-Setup als Splash-Screen
2026-11-28 14:31 — User-Request: „Der initiale Bibliothek-setup-Screen
soll mehr wie ein Splash-Screen wirken und den Nutzer besser abholen."
Umsetzung: `schematic-viewer.tsx` — die Task-20-`.prompt-overlay` wird
**durch** den Vollflächigen Splash `.splash-overlay` ersetzt (kein
Parallelbetrieb): Overlay über die gesamte `.viewer` (inkl. Menüleiste +
Statuszeile, `z-10`, ruhiges getöntes Weiß + weiche Karte mit App-Name
„webspice", Claim, Inline-SVG-Glyph — keine neue Abhängigkeit, keine
`render-config.json`-Kopplung). Aktionen: „Bibliothek einrichten"
(primäre CTA → öffnet das Task-22-Settings-Fenster, `z-30` über dem
weiterhin offenen Splash), „Schematic öffnen" (`.asc`-Picker =
bestehender File→Open-Pfad), leises „Später" (Session-only, kein
IDB-Flag) in der Karten-Fußzeile. Semantik wie Task 20, nur Trigger:
**erfolgreicher** Import (per Splash **oder** Settings) schließt
**Splash und Settings** (Verhaltensänderung per Task: Task-22-Spec
„Settings bleibt offen (Erfolg)" umgedreht, Task-22-Test-Assertion
entsprechend angepasst); fehlgeschlagener Import → rote
`[data-splash-error]`-Zeile neben „Später" in der Splash-Fußzeile,
beide bleiben offen; Picker-Abort bleibt still; **kein** Escape-/
Backdrop-Schließen (Splash ist nicht Teil der Escape-Kette); A11y
`role="dialog"` + `aria-modal` + `aria-labelledby` + Fokus auf primäre
CTA bei Aufblenden; imperative Refs `splashEl`/`splashErrorEl`/
`splashCtaEl` + `onSplash*`-Handler aus `componentDidLoad` (kein
`@State`); CSS `.prompt-*` → `.splash-*` in `schematic-viewer.css`.
Spec: Task-23-Block in `schematic-viewer.spec.ts` (adaptierte
Task-20-Helper `splashOf`/`splashErrorOf`), 8 `it`s: (a) leere IDB →
Splash sichtbar (Name, Claim, CTAs, Glyph), (b) „Später" → versteckt +
Status „keine Symbol-Bibliothek", (c) „Bibliothek einrichten" →
Settings sichtbar **und** Splash bleibt offen, (d) erfolgreicher Zip-
Import → Splash **und** Settings verschwinden + Status aktualisiert,
(e) defekte Zip → rote `[data-splash-error]`-Zeile, beide bleiben
offen, (f) vorbestückte DB → Splash unsichtbar, (g) Picker-Abort →
still, (h) bestehende Suites (Pan/Pinch/Import/Menü) bleiben grün.
Verifikation: `npm run test` 130/130 (5 Suites), `npm run build` grün
(www regeneriert); Rust unverändert: `cargo clippy --all-targets …
-D warnings` sauber, `cargo test -q` 79 + 20 + 1 grün, `cargo fmt`
sauber. GUI-Verifikation (echter Browser, `http://localhost:8080`,
leere IDB `webspice-symbols`): (1) Splash initial mit Glyph, Claim,
beiden CTAs + „Später", Statuszeile `keine Symbol-Bibliothek`;
(2) „Bibliothek einrichten" → Settings-Karte (Bibliothek-Sektion)
über dem noch offenen Splash — Ebenenlage DOM-belegt (Settings `z-30`
über Splash `z-10`, Scrim `rgba(0,0,0,0.35)` über dem getönten
Hintergrund); (3) defekte Zip per `dispatchEvent('change')` auf dem
verborgenen `input[type=file][accept=".zip"]` → rote Fehler-Zeile
„Error: defekte Zip-Datei: EOCD-Endungs-Record nicht gefunden" neben
„Später", Haupt-Fehler-Panel unverändert; **für die Aufnahme** wurde
das Settings-Fenster vorher geschlossen (es verdeckte sonst die
Fehler-Zeile; festgelegtes Verhalten „Splash und Settings bleiben
offen" ist durch Spec-Test (e) + DOM-Check belegt). Keine
Konsolenfehler. GUI-Evidence:
`web/screenshots/task23-01-splash.png`,
`web/screenshots/task23-02-splash-settings.png`,
`web/screenshots/task23-03-splash-error.png` (s. „Evidence (GUI-Abnahme)").
Doku: „Verhalten <schematic-viewer>" („Start-Prompt (Task 20)" →
„Splash-Screen (Task 23)" umbenannt + umgeschrieben), „Struktur",
„Required test cases", „Evidence (GUI-Abnahme)", Changelog — synchron.

### 22 — Menüleiste (File/Edit/View/Help) + Settings-Fenster (Bibliothek)
2026-11-28 15:05 — User-Request: die Toolbar-Zeile (`.asc`/`.asy`-Laden +
Bibliothek-Buttons + Zoom-Gruppe) durch eine Desktop-artige Menüleiste
`File · Edit · View · Help` ersetzen; Bibliotheks-Verwaltung wandert in
ein Settings-Fenster (bestätigt 2026-11-28). Umsetzung:
`schematic-viewer.tsx` — statische `.menubar` mit 4 Top-Level-Titeln
(imperativ umgeschaltet: Klick öffnet/togglet, Klick außerhalb per
`document`-Listener mit `composedPath()[0]` (Shadow-Retargeting!),
Escape schließt, nicht modal); File=„Open…" (verstecktes `.asc`-Input,
bestehender `onFileChange`/`loadFile`-Pfad), „Open Symbol…" (`.asy`/
`loadAsyFile`), Trennlinie, „Settings…" — Edit=leeres Platzhalter-Panel
(Task 23+), View=„Hinein zoomen"/„Heraus zoomen"/„1:1"/„An Fenster
anpassen" (ersetzt alte Zoom-Buttons), Help=„Info" (kleines Modal).
Settings `.settings-overlay` (imperativ `hidden`, kein `@State`):
Sektion „Bibliothek" mit Status (`Bibliothek: <source> · <n> Symbole ·
importiert: <Datum de-DE>` bzw. `keine Symbol-Bibliothek`), Aktionen
„Verzeichnis…" (nur falls `canPickDirectory`), „Zip…", „Bibliothek
entfernen" (leert IDB), Schließen per Button/Escape, Backdrop-Klick
schließt **nicht** (Task-20-Entscheidung). CSS in
`schematic-viewer.css` (`.toolbar`-Gruppen + `.library`/`.zoom` weg).
Spec: Task-22-Block in `schematic-viewer.spec.ts` (17 `it`s:
Menü-Öffnen/-Toggle/-Schließen, Einträge je Panel, Settings-Status/
Aktionen/Entfernen/Escape/Backdrop, Zoom-Aufrufe über View-Menü).
**Nachtrag (User-Request 2026-11-28)**: (1) Hover-Highlight für
Menu-Titel/-Einträge (CSS `:hover` auf `.menu-title`/`.menu-item`),
(2) sichtbare Dropzone-Hinweiszeile entfernt (`.hint-row`/`.hint` aus
JSX+CSS; die Canvas bleibt Drop-Ziel, `onDragOver`/`onDrop` intakt),
(3) Statuszeile nach ganz unten wie in Desktop-Apps — im Shadow-DOM
direkt **nach** `.canvas` (`.canvas` = `flex:1` füllt dazwischen,
`.status` bekommt `border-top`), Initialtext angepasst („per File-Menü
laden"). Spec-Anpassung: erster Task-22-Test prüft `.hint-row === null`
+ `.status` = `nextElementSibling` von `.canvas`. `npm run test`
127/127 (5 Suites), `npm run build` grün (www regeneriert);
Rust-Checks unverändert sauber (clippy/test/fmt; keine Rust-Änderungen).
GUI-Verifikation (echter Browser, IDB mit mylib+2 Symbole): Menü
offen/zu, Escape, Klick-außerhalb, hover-Highlight live
(Computed-`#d9e6d9`), Settings (Status inkl. Importdatum, alle 4
Aktionen, Button-+Escape-Schließen), View-Menü-Einträge, Help→Info
offen/zu; keine Konsolenfehler. GUI-Evidence:
`web/screenshots/task22-01-menubar.png` (Hover auf „File",
Hinweiszeile weg, Statusleiste ganz unten), `task22-02-file-menu.png`,
`task22-03-settings.png`, `task22-04-view-menu.png` (s. „Evidence
(GUI-Abnahme)"). Doku: „Struktur", „Verhalten <schematic-viewer>"
(Menüleiste, Statuszeile, Settings), „Required test cases" („Ab Task
22", inkl. (f) User-Anpassungen), „Evidence (GUI-Abnahme)", Changelog
— synchron.

### 21 — Pinch-Zoom (Touch): Zwei-Finger-Gestus
2026-11-28 11:04 — User-Request: „auf touch funktioniert pinch-zoom
nicht. Das muss behoben werden." Root Cause: `schematic-viewer` trackte
nur einen Pointer-Zustand (`panning` + `lastClient`), ein zweiter Finger
löste einen zweiten, störenden Pan aus; `touch-action: none` stand
bereits im CSS — fehlte die Gestuserkennung, nicht der CSS-Block.
Umsetzung: (1) neue pure Funktion `pinchStep(t, k0, prevMid, mid, k1)`
in `viewport.ts` — `t' = mid − (k1/k0)·(prevMid − t)` (der Content-Punkt
unter dem alten Mittelpunkt bleibt unter dem neuen; `k1` via `clampK`
geklemmt, der Anker gilt für den tatsächlich geklemmten Verhältniswert
— keine Anker-Drift an der Klemm-Grenze); `clampK` normalisiert **jede**
nicht-finite Eingabe (NaN/±∞) auf 1. (2) Komponente: Pointer-Zustands-
Map `pointerId → {x,y}` ersetzt `lastClient` (geteilt von Pan- und
Pinch-Pfad), `setPointerCapture`/`releasePointerCapture` pro Finger mit
silent-Fallback (`setPointerCaptureFinger`/`releasePointerCaptureFinger`);
2 Finger = Zoom per Distanz-Verhältnis um den Mittelpunkt + Pan,
1 Finger = freies Pan (Bestand Tasks 17/19), 3+ Pointer ignoriert
(keine NaN, die ersten beiden bleiben der Gestus), `pointerup`/
`pointercancel` beendet den Pinch, `endPan()` clears auch `pinchState`;
bleibt genau ein Finger, wird er nahtlos neuer Pan-Ausgangspunkt
(`lastClient` neu geankert, keine Sprünge), 0 Finger → `endPan()`.
`pinchState`-Referenz wird beim zweiten Finger-Down gesetzt, bei
degeneriertem Start (dist 0) beim ersten nicht-degenerierten Move
initialisiert. Spec: `pinchStep` (a–e) in `viewport.spec.ts`
(Anker-Invariante, reine Translation, kombiniert, Klemm-Grenzen,
nicht-finite → kein NaN); gesteuerte Touch-Pointer-Sequenzen (a–e) in
`schematic-viewer.spec.ts` (Zoom 100→200 px, reine Pan-Verschiebung,
Finger-weg → nahtloser Pan-Continuation, `pointercancel`, dritter
Pointer ignoriert) — CTM-Stub mit funktionierender `inverse()`
(`clientToViewBox`) + Fake-`viewportEl`, das `transform` sammelt.
`npm run test` 108/108, `npm run build` grün (eine TS-Fix: `PinchCtm`
→ `CtmInverse & {inverse:() => CtmInverse}`, kein rekursiver Typ);
keine Rust-Änderungen. GUI-Evidence:
`web/screenshots/task21-pinch-zoom.png` (2-Finger-Pinch per dispatchte
Touch-Pointer-Events, Transform-Check `scale(1) → scale(2)`,
Anker = Mittelpunkt — s. „Evidence (GUI-Abnahme)"). Doku: „Struktur",
„Verhalten <schematic-viewer>" (Pinch-Zoom), „Required test cases"
(„Ab Task 21"), „Evidence (GUI-Abnahme)", Changelog — synchron.

### 20 — Start-Prompt: leere Bibliotheks-DB → zentriertes Dialog-Fenster
2026-11-28 00:31 — User-Request: Beim App-Start mit leerer IndexedDB-
Symbolbibliothek zentriertes Dialog-Fenster „Keine Symbol-Bibliothek
geladen" mit eindeutig „Verzeichnis öffnen" / „Zip bereitstellen",
kleiner „Später"-Skip-Link unten; danach regulärer `.asc`-Flow.
Nur wenn noch keine Bibliothek in IndexedDB; „Später" = nur für die
Session verstecken (kein IDB-Schreiben), beim nächsten Start wieder da.
Code: `schematic-viewer.tsx` — `.prompt-overlay[data-prompt][hidden]`
als Kind der Shadow-Root (immer gerendert, `hidden` toggled, kein
Stencil-`@State`), imperative Refs `promptEl`/`promptErrorEl` aus
`componentDidLoad`; Trigger in `startLibrary()` Erfolgs-Branch bei
`libraryMeta === null`; „Verzeichnis öffnen" → `chooseDirectory()`
(gezeigt nur wenn `canPickDirectory` Feld-Init `showDirectoryPicker`
gesehen hat), „Zip bereitstellen" → `openZipPicker()`, „Später" →
`hidden = true`. CSS in `schematic-viewer.css`. Spec:
`schematic-viewer.spec.ts` Task-20-Block, 7 `it`s (leere DB, „Später",
Verzeichnis-Import, Zip-Erfolg, defekte Zip, Picker-Abort,
vorbestückte DB → Prompt unsichtbar). Root Cause der 3
Ursagen-Fallbacks: Stencil `resetWindow()` löscht eigene
`window`-Properties je `newSpecPage` → `showDirectoryPicker`-Shim auf
MockWindow-Prototyp (`Object.getPrototypeOf(win)`, überlebt wegen
`hasOwnProperty`-Check) in `beforeAll`/`afterAll`. `npm run test`
98/98, `npm run build` grün (einer `Array.from` statt
NodeList-`[…spread]` in `buttonByLabel`, TS `downlevelIteration`);
Rust-Checks unverändert sauber. GUI:
`web/screenshots/task20-prompt-start.png`, `task20-prompt-skip.png`
(s. „Evidence (GUI-Abnahme)"). Doku: „Struktur", „Verhalten
<schematic-viewer>" (Start-Prompt), „Required test cases", „Evidence
(GUI-Abnahme)", Changelog — synchron.

### 19 — Pan ohne Space: freies Drag (Rückbau des Space-Gatings, Task 17)
2026-11-27 22:55 — User-Request: Pan ohne gehaltene Leertaste.
Entfernt aus `schematic-viewer.tsx`: Space-keydown/keyup-/blur-Handler
(inkl. `e.repeat`- und Textfeld-Guard `isTextFieldTarget`), `spaceHeld`
State + `setSpaceHeld`; `onPointerDown` panniert jetzt frei bei Button 0
(Maus/Stift/Touch). CSS: `svg`-Basis-Cursor `grab` (vorher `default`),
`svg.panning` → `grabbing` unverarbeitet, `svg.space-held` weg.
Spec: Space-Gating-Tests durch freie-Drag-Tests ersetzt (Button 0
startet Pan ohne Space, Buttons 1/2 nicht, Touch ja, `pointerup`
beendet). `npm run test` 91/91, `npm run build` grün
(`components.d.ts` regeneriert); Rust-Checks unverändert sauber
(fmt/clippy/test, keine Rust-Änderungen); Browser-Verifikation: Cursor
`grab` ohne Space, Drag 1:1 (Transform-Δ bei Button-0-Drag),
`grabbing` während des Drags, `pointerup` → Pan beendet.
GUI-Evidence: `web/screenshots/task19-pan-freidrag.png`
(s. „Evidence (GUI-Abnahme)"). Doku: „Struktur", „Verhalten
<schematic-viewer>" (Pan/Zoom), „Required test cases", „Evidence",
Changelog.

### 18 — `.asy`-ARC-Treue (web Renderer: Dioden/Lichtpfeile, Spulen)
2026-11-27 22:28 — **Redo** des 13:56-Eintrags (Umringsmodell, ersetzt):
Reimplementierung auf das LTspice-BBox-Ellipsen-Modell (Spec
`docs/spec/ltspice_asy_specification.md` L76–81): `(x1 y1 x2 y2)` =
Ellipsen-BBox (Center = Midpoint, `rx = |x2−x1|/2`, `ry = |y2−y1|/2`);
`P3/P4` = Richtungsvektoren, projiziert auf die Ellipse bei `θ=atan2`.
SVG: `sweep=0` (Screen-CCW), `large` = CCW-Span (θ3−θ4 mod 2π) > 180°
(berechnet — gilt für alle ~3970 Korpus-Arcs, keine Arc-tabelle).
Degeneriert (x1==x2 oder y1==y2) → Sehne `M x3 y3 L x4 y4`;
`graphicBBox(Arc)` = BBox-Rechteck wörtlich.
Gelockte Ground Truth (`sym/LED.asy`, `sym/ind.asy`, navy-Midpoint-Scoring
gegen `ref-led2.png`/`ref-ind.png`): LED 4 Ellipsenbögen `rx=ry=8`,
153,43°, `large=0`, `sweep=0` (Lichtpfeile rechts der Diode, S-Kurve,
Pfeile nach unten-rechts); IND 3 Majorbögen `rx=ry=16`, 270°/225°/225°,
`large=1`, `sweep=0`. Code: `web/src/render/render.ts` (`arcEllipse`,
`arcPoint`, `arcFlags`, Arc-Branch, `graphicBBox` — `arcCircle` entfernt).
Tests: `web/src/render/render.spec.ts` — LED 4× `[0,0]` exakte Starts +
projizierte Enden (K=8/√5), Coil 3× `[1,0]` (S=8√2), Off-Circle-P3/P4-
Regression, degeneriert → Sehne + contentBox=Sehne, contentBox = BBox
({56,20,72,36}); `npm run test` 97/97, `npm run build` OK (inkl.
`build-wasm`). GUI: `jtk3.asc` + Zip-Bibliothek (LED.asy + ind.asy,
Symbole 3/192) — `LED1` (R0) und `L1` (3 Majorbögen) + `LED2` (M0 —
Spiegelung, M-Semantik empirisch aus Pin↔Wire-Endpunkten = dokumentiert)
je gegen `ref-led2.png`/`ref-ind.png` pixelgenau abgeglichen;
Screenshots `web/screenshots/task18-01-led-arcs.png`,
`task18-02-coil-led-arcs.png` (Ersetzung der Vorgängeraufnahmen).
Doku: „Auflösung & Rendering (Web)" (ARC-Abschnitt), „AST → SVG-Mapping"
(Arc-Zeile), „Required test cases", „Evidence (GUI-Abnahme)", Changelog
(alter Umrings-Eintrag darunter als ersetzte Historie) — synchron.

### 17 — Pan 1:1 mit Maus, nur mit Space, Cursor-Feedback; Zoom-Anker stabiler
2026-11-27 12:12
Pan ist jetzt 1:1 mit der Maus (100 px Drag = 100 px Inhaltsweg) bei jedem
Zoom-Faktor und auch in den weißen Rändern; Pan nur mit gedrückter Space
(Maus/Stift), Touch bleibt frei; Cursor `default` → `grab` (Space) →
`grabbing` (Drag); Space-los-Fenster/Blur bricht den Pan ab; Space wird in
Textfeldern ignoriert und bei `e.repeat` verworfen. Wheel-Zoom hält den
Cursor-Punkt exakt fix (Invariant `(r−t)/k`; Browser-Acceptance: Drift
≤ 8,5·10⁻¹⁴, zwei Cursor-Positionen, rein/runt; ein früher gemessener
y-Offset war ein Mess-Artefakt: W3C-Spec kappt `clientX`/`clientY` synthetischer
Events auf `long`, die Komponente war exakt). Root Cause des Pans:
Viewport-Transform saß auf dem SVG-Root → CTM-Kontamination → Δ wurde mit k
multipliziert; Fix: `renderSchematic` hängt alle Lagen unter genau ein
`<g class="viewport">` (Root-CTM = reine viewBox-Skalierung). Code:
`web/src/render/render.ts`, `web/src/components/core/schematic-viewer/
{viewport.ts, viewport.spec.ts, schematic-viewer.tsx, schematic-viewer.css,
schematic-viewer.spec.ts}`. Browser-Acceptance: 1:1 bei k=0.8/1/1.5625
(inkl. Start in weißem Rand), Space-Gating/-Guard/-Abort, Touch-Pan,
Wheel-Anker + Clamp 0.1 … 50; `npm run test` 92/92. Doku: "Struktur",
"Verhalten <schematic-viewer>" (Pan/Zoom), "Required test cases",
"Evidence (GUI-Abnahme)" (`web/screenshots/task17-pan-1to1.png`), Changelog.

### 16 — Hermetische `.asy`-Integrationstests
2026-11-27 09:05
Die 9 `.asy`-Integrationstests in `tests/integration.rs` lesen statt der
(ignorierten) Fixture-Dateien in `tests/asy-fixtures/` nun Inline-Synthetische
`.asy`-Strings via `parse_asy_bytes` (pro Test eine `*_ASY`-Konstante).
`tests/asy-fixtures/` aus dem Working Tree entfernt (`.gitignore`-Eintrag bleibt
als Schutz). Verifikation: `cargo clippy … -D warnings`, `cargo test -q`
(100 grün), `cargo fmt --all` sauber; Fresh-Clone-Simulation (Verzeichnis
temporär umbenennen → alle `.asy`-Integrationstests grün). Doku: §Projektstruktur,
§Required test cases („Ab Task 09"), §Changelog; AGENTS.md §Testing.

### 15 — Nutzer-Symbolbibliothek (Web): Verzeichnis/Zip → IndexedDB
2026-11-27 08:50

### 12 — GitHub Pages, schnellster funktionierender Weg
2026-11-14 17:58

### 14 — LTspice-Optik-Abgleich 2 (jtk3.asc, LTspice-Referenz)
2026-11-14 15:01

### 11 — Web-Rendering: LTspice-Referenz-Korrekturen (jtk3-Tonestack)
2026-11-13 15:37

### 10 — Rendering: LTspice-Optik, config-gesteuert
2026-11-13 12:35

### 09 — Symbol-Rendering aus .asy (erste Erweiterung nach MVP)
2026-11-13 06:33

### 08 — Web-Frontend MVP, Stencil+TS, lokal
2026-11-12 18:29

### 07 — WASM-Export & JSON-API
2026-11-11 22:42

### 06 — Hardening & Integration
2026-11-11 18:29

### 05 — Graphics-Primitives
2026-11-11 18:17

### 04 — TEXT
2026-11-11 17:58

### 03 — SYMBOL & SYMATTR (State Machine)
2026-11-11 17:53

### 02 — Meta & Topologie
2026-11-11 17:47

### 01 — Skeleton & Modell
2026-11-11 17:30
