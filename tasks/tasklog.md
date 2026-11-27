# Tasklog

Source of truth für Reihenfolge und Status der Tasks in `tasks/`.
Ein Task gilt als fertig, wenn: Code komplett, `docs/documentation.md` synchron,
`cargo clippy … -D warnings`, `cargo test` und `cargo fmt --all` sauber
(bei Web-Änderungen zusätzlich `npm run test` in `web/`).
Dann: Datum + Uhrzeit hier unter der Task-Headline in "Completed" notieren
und die Task-Datei löschen. Danach beginnt der nächste Task.

Reihenfolge: strikt aufsteigend nach Nummer.

## Pending
(leer)

## Backlog
- GitHub Action Build+Deploy bei Push (ultimativ) (`tasks/backlog-github-action.md`)
  Unnummerierter Backlog-Punkt (User, 2026-11-14: „irgendwann später, nicht
  als Nächstes — einfach irgendein Task"). Bei Aktivierung mit der nächsten
  freien Nummer in „Pending" aufnehmen.

## Completed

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
