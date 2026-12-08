# webspice — Dokumentation

Single Source of Truth für die `webspice`-Library (LTspice `.asc`-Parser).

- Agenten-/Projektregeln: `AGENTS.md`
- Format-Spezifikationen (Referenz): `docs/spec/ltspice_asc_format_specification.md`
  (Sektionen 1–6), `docs/spec/ltspice_asy_specification.md`,
  `docs/spec/ltspice_model_spcification.md` (LTspice-Modelldateien, Task 32)
- Task-Queue: `tasks/tasklog.md`

## Purpose & Scope
`webspice` liest LTspice-Schematic-Dateien (`.asc`, UTF-8 oder Windows-1252) ein und liefert
das strukturierte AST `Schematic` (siehe Abschnitt "Model / AST").

- Im Scope: Zeilen-Parsing, AST, Fehler-Reporting (mit Zeilennummern);
  Rendering läuft im Web-Frontend (siehe „Web-Frontend (MVP)");
  `.op`-Simulation der geladenen Schaltung über `rgspice` im Browser
  (Task 33, s. Abschnitt „Simulation (Task 33)")
- **Nicht** im Scope: CLI, andere SPICE-Analysen als `.op`
  (`.tran`/`.dc`/`.ac` — `rgspice` Stages S1–S2), Schaltplan-Editing,
  Änderungen an der `rgspice`-Crate (read-only-Integration)
- Aktueller Stand: **Tasks 01–12 + 14, 15 abgeschlossen** (Parsing, Robustheit,
  WASM, Web-Frontend MVP, `.asy`-Symbol-Rendering, LTspice-Optik,
  LTspice-Referenz-Korrekturen, LTspice-Abgleich 2, GitHub-Pages-Deployment,
  Nutzer-Symbolbibliothek (Verzeichnis/Zip → IndexedDB));
  Backlog (unnummeriert, nicht als Nächstes): Build+Deploy via
  GitHub Actions — s. Tasklog.

## Projektstruktur
- `src/` — Rust-Library (Parser, AST, Fehler); `src/wasm.rs` = WASM-Export
- `tests/fixtures/*.asc` — Integrations-Fixtures (`.asc`); die
  `.asy`-Integrationstests sind hermetisch (Inline-Synthetische Inhalte
  in `tests/integration.rs`, keine Fixture-Dateien; s. „Required test
  cases", Block „Ab Task 09")
- `sym/` — LTspice-Original-Symbolkorpus (~4800 `.asy`), nur lesen
- `web/` — Web-Frontend (Stencil + TypeScript), siehe „Web-Frontend (MVP)“ → „Struktur“
- `docs/documentation.md` — diese Datei; `docs/spec/` — Format-Spezifikationen
- `tasks/` — Task-Queue (`tasklog.md` + eine Datei je offenem Task)
- `AGENTS.md` — Agentenregeln; `README.md` (englisch, für GitHub);
  `LICENSE` (MIT) + `THIRD-PARTY-LICENSES.md` (BSD-3-Notice für rgspice/ngspice
  im WASM-Bundle; s. Changelog 2026-12-07 „README/Lizenz")
- Beispiel-Pläne im Root (z. B. `Lumex.asc`, `jtk3.asc`) sind
  **git-ignoriert** (`/*.asc`, nur lokal); die Test-Fixtures unter
  `tests/fixtures/` bleiben getrackt. Wegwerf-Verzeichnisse wie `tmp/`
  werden nicht committet (`tmp/` ignoriert).

## API

| Funktion | Zweck |
|---|---|
| `parse_file(path) -> Result<Schematic, Error>` | liest eine Datei ein und parst sie |
| `parse_bytes(data: &[u8]) -> Result<Schematic, Error>` | parst einen Byte-Buffer |
| `parse_reader(reader: impl BufRead) -> Result<Schematic, Error>` | parst aus einem Strom |
| `schematic_to_json(&Schematic) -> Result<String, Error>` | serialisiert das AST als JSON-String (Web-Export, siehe „WASM / Web-Export") |
| `parse_asy_bytes(data: &[u8]) -> Result<AsySymbol, Error>` | parst eine LTspice-Symboldefinition (`.asy`; siehe „Symbol-Rendering (.asy)") |
| `asy_to_json(&AsySymbol) -> Result<String, Error>` | serialisiert `AsySymbol` als JSON-String (Web-Export) |
| `simulate_op(netlist: &str) -> Result<String, Error>` | `.op`-Simulation eines SPICE-Netlists über `rgspice_sim::simulate`, liefert das JSON-serialisierte `SimulationResult` (Task 33; s. „Simulation (Task 33)") |
| `simulate_op_collect(netlist: &str) -> Result<String, Vec<Error>>` | wie `simulate_op`, aber mit rgspice-R10-Mehrfehler-Sammlung (`rgspice_sim::simulate_collect`): bei Fehler ein `Vec` aus `Error::Simulation` (alle gesammelten rgspice-Meldungen; Task 40; s. „Simulation (Task 33)") |

- Zeilen-Nummern in Fehlern sind **1-basiert**
- Leere Zeilen werden übersprungen; unbekannte Tokens (z. B. `IOPIN`, `DATAFLAG`)
  werden roh erhalten (Roundtrip) und schließen ein offenes Symbol nicht
  (Forward-Kompatibilität)
- CRLF und LF sind gleichwertig; Argumente sind durch beliebige
  ASCII-Leerzeichen getrennt (auch Tabs)
- Ein UTF-8-BOM am Datei-Anfang wird ignoriert
- UTF-16-Eingabe wird erkannt und dekodiert: BOM `FF FE`/`FE FF` direkt,
  BOM-frei per NUL-Signatur (erste Probe: in ≥ 75 % der Byte-Paare liegt
  das Byte einer Seite auf `0x00` und deutlich mehr als auf der
  Gegenseite) → UTF-16LE/BE (BOM-Charakter am Textanfang wird wie andere
  BOMs ignoriert). Nicht erkennbares/ungültiges UTF-16 fällt in den
  Fallback unten. Begründung: `sym/` enthält 99 BOM-freie UTF-16LE-
  Dateien (s. „Symbol-Korpora"), die LTspice unter Windows liest
- Nicht-UTF-8-Eingabe (z. B. Windows-1252 `0xB5` = µ — LTspice-Standard unter
  Windows) wird byte-für-Byte **verlustfrei als Windows-1252 (cp1252) nach
  Unicode** dekodiert und parst weiter ohne Fehler; gültiges UTF-8 bleibt
  unverändert (0x80–0x9F nach cp1252-Tabelle, undefinierte Einträge 0x81, 0x8D,
  0x8F, 0x90, 0x9D mappen verlustfrei auf C1-Kontrollzeichen). Der Fallback
  betrifft die Gesamteingabe, nicht einzelne Bytes
- Keine `unsafe`, keine `unwrap()`/`expect()` außer in Tests

## Format-Referenz
Keyword = erster Token der Zeile, groß geschrieben, case-sensitive:

| Token | Form | Ziel-Feld |
|---|---|---|
| `VERSION` | `<major[.minor]>` | `Schematic.version` |
| `SHEET` | `<page> <width> <height>` | `Schematic.sheet` |
| `WIRE` | `<x1> <y1> <x2> <y2>` | `Schematic.wires` |
| `FLAG` | `<x> <y> <net>` (`0` = Ground) | `Schematic.flags` |
| `BUSTAP` | `<x> <y>` | `Schematic.bustaps` |
| `SYMBOL` | `<type> <x> <y> <orientation>` | `Schematic.symbols` |
| `SYMATTR` | `<key> <value…>` | `Symbol.attributes` |
| `WINDOW` | `<index> <x> <y> <attr-Name> <visible>` | `Symbol.windows` |
| `TEXT` | `<x> <y> <align> <size> <content…>` | `Schematic.texts` |
| `LINE` / `RECTANGLE` / `CIRCLE` | `<style> <x1> <y1> <x2> <y2> [flag]` | `Schematic.graphics` |
| `ARC` | `<style> <x1>…<y4>` (8 Koordinaten) `[flag]` | `Schematic.graphics` |

- Koordinaten: `i32`; Ursprung oben-links, `+X` rechts, `+Y` unten
- Orientation-Tokens: `R0 R90 R180 R270 M0 M90 M180 M270`
- Style-Tokens: `Normal Dotted Dashed Bold`
- Alignment-Tokens: `Left Center Right`
- Zu wenig Argumente → `MissingField`; zu viele → `UnexpectedToken`
  (beide mit Zeilennummer)
- `LINE`/`RECTANGLE`/`CIRCLE`/`ARC`: höchstens ein optionales numerisches
  Schluss-Flag (`<flag>`, z. B. `2` oder `4`) hinter den Koordinaten →
  `flag: Option<i32>` (Bedeutung wird nicht interpretiert); kein Flag = `None`
  (echte LTspice-Dateien schreiben diese Flags); zweites zusätzliches Token →
  `UnexpectedToken`, nicht-numerisches Flag → `InvalidNumber`
- `SHEET`: `page >= 1`, `width`/`height` nicht-negativ (sonst `InvalidNumber`)
- `TEXT`: `!`-Präfix = SPICE-Direktive → `is_command = true`; `;`-Präfix = Kommentar;
  Freitext → `is_command = false`. Das Präfix bleibt immer im `text`-Feld enthalten.
  `size >= 1` (sonst `InvalidNumber`)
- `TEXT`-Inhalt = Rest der Zeile hinter `size`, verbatim (vorne/hinten getrimmt,
  innere Leerzeichen bleiben); daher darf `TEXT` mehr als 5 Argumente haben
  (kein "zu viele"-Fehler, ungleich zu den Token mit fester Argumentanzahl)
- `SYMATTR`-Werte dürfen Leerzeichen enthalten: Wert = Rest der Zeile hinter dem
  Key, verbatim (vorne/hinten getrimmt, innere Leerzeichen bleiben)
- `SYMATTR` gehört immer zum zuletzt deklarierten `SYMBOL`; nur ein
  bekanntes Nicht-SYMATTR-Keyword (SYMBOL, VERSION, SHEET, WIRE, FLAG,
  BUSTAP, TEXT, LINE, RECTANGLE, CIRCLE, ARC) oder das Datei-Ende schließt
  das offene Symbol (Flush); `WINDOW`-Zeilen und unbekannte Tokens bleiben
  im Symbol-Scope
- `WINDOW` im Symbol-Scope → typisiert `Symbol.windows`; `WINDOW` außerhalb
  des Scopes oder mit abweichender Struktur (≠ 5 Felder) bleibt roh in
  `extras`
- Unbekannte Tokens im Symbol-Scope → roh in `Symbol.extras`; ohne offenes
  Symbol → roh in `Schematic.extras` (Roundtrip-Erhaltung)
- `SYMATTR` ohne aktives SYMBOL → `OrphanedSymAttr`
- Duplizierte `SYMATTR`-Keys: letzter Wert gewinnt

## Model / AST
- `Schematic { version: Option<String>, sheet: Option<Sheet>, wires, flags, bustaps, symbols, texts, graphics, extras }`
- `Sheet { page, width, height }`, `Wire { x1, y1, x2, y2 }`
- `Flag { x, y, name }`, `Bustap { x, y }`
- `Symbol { name, x, y, orientation: Orientation, attributes: HashMap<String, String>,
  windows: Vec<WindowSpec>, extras: Vec<String> }`
  (`attributes` = SYMATTR Key→Wert, letzter Wert gewinnt)
- `WindowSpec { index: i32, x: i32, y: i32, name: String, visible: i32 }`
  (= eine `WINDOW`-Zeile)
- `Symbol.extras` / `Schematic.extras` = unbekannte Zeilen, roh (Roundtrip-
  Erhaltung; `Symbol.extras` im Symbol-Scope, `Schematic.extras` ohne offenes Symbol)
- `TextDirective { x, y, align: String, size: i32, is_command: bool, text: String }`
- `GraphicPrimitive::{Line, Rectangle, Circle, Arc}` — alle mit `style: LineStyle` + Koordinaten
  + `flag: Option<i32>` (optionales numerisches Schluss-Flag; `None` = nicht vorhanden)
- `Orientation::{R0, R90, R180, R270, M0, M90, M180, M270}` (mit `from_token`)
- `LineStyle::{Normal, Dotted, Dashed, Bold}` (mit `from_token`)
- alle Typen: `Debug, Clone, PartialEq`

**Bewusste Abweichungen gegenüber dem AST-Blueprint der Spez. (§5):**
1. `Symbol.orientation` ist ein `Orientation`-Enum statt `String`
   — typsicher und erschöpft die 8 gültigen Tokens.
2. `Schematic.bustaps: Vec<Bustap>` — der AST-Blueprint der Spez. hat kein
   `BUSTAP`-Feld, aber §3.2 definiert das Token; die Daten müssen ablegbar sein.

## Errors
`Error`-Varianten (alle zeilenbezogenen haben 1-basierte Zeilennummer,
`Display` beginnt dann mit `line <n>`):

| Variante | Bedeutung |
|---|---|
| `UnexpectedToken { line, expected, found }` | unerwartetes Token an einer Position |
| `MissingField { line, token, field }` | benötigtes Field/Token fehlt |
| `InvalidNumber { line, field, found }` | Zahl nicht valide / außerhalb des Range |
| `InvalidToken { line, token, field, found }` | Singleton-Token ungültig (Orientation, Style, Alignment) |
| `OrphanedSymAttr { line }` | SYMATTR ohne zuvor aktives SYMBOL |
| `MissingVersion { line }` | `.asy`: die erste nicht-leere Zeile ist keine `Version`-Zeile |
| `OrphanedPinAttr { line }` | `.asy`: `PINATTR` ohne vorhergehendes `PIN` |
| `Io(std::io::Error)` | Datei-/Stream-Fehler |
| `Simulation(String)` | Task 33: `rgspice`-Simulationsfehler, Message verbatim (stabile englische Sätze, ggf. inkl. ` (line N)`); kein eigenes Zeilen-Feld |

`Simulation`-Beispiel: rgspice `Error { message: "no analysis specified —
stage S1 supports only '.op'", line: None }`
→ `Error::Simulation("no analysis specified — stage S1 supports only '.op'".into())`
→ Display: `simulation: no analysis specified — stage S1 supports only '.op'`

Beispiel: `Error::InvalidNumber { line: 3, field: "y1", found: "abc" }`
→ `line 3: invalid number "abc" for field "y1"`

## Symbol-Rendering (.asy)

### Überblick

Symboldefinitionen liegen bei LTspice als separate ASCII-Dateien `.asy`
(Korpus unter `sym/`, s. Abschnitt „Symbol-Korpora"). Webspice parst sie
in `AsySymbol` und zeichnet damit **echte Symbol-Geometrie** statt der
Platzhalter-Boxen aus
Task 08 auf der Platine. Format-Basis ist
`docs/spec/ltspice_asy_specification.md`; wo die reale Korpus-Praxis über die
Spezifikation hinausgeht (z. B. `PINNAME`-Formen wie `+`, `-`, `NC+`),
gilt das in dieser Sektion Beschriebene.

### Parsing (`parse_asy_bytes`)

- Schlüsselwörter sind **case-insensitiv**.
- Die erste nicht-leere Zeile **muss** `Version …` sein → sonst
  `MissingVersion { line }` (leere Datei: `line 1`).
- Zeilentypen (andere werden **stillschweigend ignoriert** — keine
  Roundtrip-Variante für `.asy`):
  - `SYMBOLTYPE <token>`: nur `CELL` oder `BLOCK` (case-insensitiv,
    verbatim gespeichert), sonst `InvalidToken` (Korpus: 4126× `CELL` /
    581× `BLOCK`).
  - `SYMATTR <key> <value…>`: `AsySymbol.properties[key] = value` verbatim,
    Duplikate: letzter gewinnt (wie `.asc`).
  - `WINDOW <index> <x> <y> <just> [<n>]` (4 oder 5 Argumente — im
    Gegensatz zu `.asc` darf das Größenfeld `<n>` in `.asy` fehlen):
    → `WindowSpec { index, x, y, name: <just>, visible: <n> }` in
    `AsySymbol.windows`; fehlendes `<n>` → Default `visible: 2` (LTspice-
    Praxis: in `.asy` wird das Größenfeld wie `2` behandelt — KiCad-
    Import-Doku „Font Size Mapping"; Korpus-Konvention `2`);
    `<just>` verbatim (Korpus: `Left`, `Center`, `Top`, `Bottom`,
    `Right`, `Invisible`), vorhandenes `<n>` Integer verbatim
    (Korpus: `0`–`5`); fehlendes anderes Argument → `MissingField`,
    6.+ Argument → `UnexpectedToken`, ungültige Zahlen → `InvalidNumber`
    (Korpus: 9509 WINDOW-Zeilen, davon 9508 mit 5 Feldern, 1 mit 4 —
    `Contrib/Wurth/Optoelectronics/IR+UV-LED/WL-SIRW.asy`).
  - `LINE|RECTANGLE|CIRCLE <style> x1 y1 x2 y2 [width]`: →
    `GraphicPrimitive` (gleiche Form wie in `.asc`); `ARC <style>` + 3
    Koordinatenpaare. Stil-Tokens: `Normal` und `Wide` (→
    `LineStyle::Bold`, d. h. `stroke-width:2` im Web); `Dotted`/`Dashed`
    werden in `.asy` abgelehnt (`LineStyle`-Fehler → `InvalidToken`).
    Zu wenige Argumente → `MissingField`, zu viele → `UnexpectedToken`
    (je mit Zeilennummer).
  - `TEXT <x> <y> <just> <n> <text…>`: → `AsyText { x, y, justification,
    text }`; `text` bis Zeilenende verbatim (inkl. `!`/`;`-Präfix); die
    numerische Größe `<n>` wird gelesen, aber nicht abgelegt
    (JSON-Vertrag aus der Spezifikation). Tolerierte Kurzform `<x> <y>
    <text…>` ohne just/n (eine 4-Argumente-Zeile zählt als Kurzform, falls
    das 4. Argument keine Zahl ist — sonst als Volle Form ohne Text →
    `MissingField`).
  - `PIN <x> <y> <just> <offset> [name]` (exakt 4 oder 5 Argumente): →
    `AsyPin { x, y, justification, offset, name, properties }`; die
    Justification ist ein freier String (Korpus nutzt `NONE`); `name` verbatim (auch `+`,
    `-`, `NC+`). Zu wenige Argumente → `MissingField`; nicht-numerische Koordinate/`offset` → `InvalidNumber` (`field` = Argumentname).
  - `PINATTR <key> <value…>`: bindet an den **letzten** `PIN` →
    `AsyPin.properties[key]` (Duplikate: letzter gewinnt); ohne
    vorausgehendes `PIN` → `OrphanedPinAttr { line }`.
- Neue `Error`-Varianten für `.asy`: `MissingVersion { line }`,
  `OrphanedPinAttr { line }` (Display beginnt wie alle Zeilenbezogenen mit
  `line <n>`); `InvalidToken`, `MissingField`, `UnexpectedToken` und
  `InvalidNumber` werden mit Zeilennummer wiederverwendet.

### Auflösung & Rendering (Web)

- **Schlüssel:** Name des `.asc`-`SYMBOL` ↔ **Dateiname (Basename, ohne
  Endung, case-insensiv)** der `.asy`.
- **Basename-Lookup bei Pfad-`SYMBOL`-Namen** (Ab Bugfix 2026-12-04):
  `SYMBOL`-Argumente sind in LTspice-Dateien oft pfad-qualifiziert
  (z. B. `SYMBOL Misc\\triode`; auch Einzel-Backslash oder `/` möglich),
  während Bibliotheks-Lookups nach Basename (`triode`) zeigen. Alle
  Lookups — Grid-Points/Unconnected-Pins/Schematic-Body (`render.ts`),
  Viewer-Auflösungsstatus (`schematic-viewer.tsx`), Netlist (`netlist.ts`) —
  suchen deshalb nach dem **letzten Pfadsegment** (nach `\` oder `/`),
  case-insensitive (Helper `symbolLookupKey` in `render.ts`); bleibt das
  letzte Segment leer, greift der volle getrimmte Name. Die **Anzeige**
  (`symbol.name`) behält den vollen Namen bei, der Netlist-Fehlertext für
  unauflösbare Symbole nennt ebenfalls den vollen Namen.
- **Priorität:** (1) einzelnes vom Nutzer hochgeladenes `.asy`
  (Filepicker/Drop, Session — höchste), (2) Nutzer-Symbolbibliothek in
  IndexedDB (Abschnitt „Nutzer-Symbolbibliothek (Web)"; Task 15),
  (3) Platzhalter-Box (Task 08). Die statische Kurzbibliothek wurde mit
  Task 15 entfernt (keine `.asy` im Build/Output/Commit mehr); `sym/`
  hat **kein** `gnd.asy` → FLAG `0` bleibt code-gezeichnetes Erd-Symbol.

- **Geometrie:** im Local-Frame des `SYMBOL` — `translate(x y)` plus
  Orientation-Transform (dasselbe Mapping für aufgelöste `.asy`-Symbole
  und Platzhalter-Box; empirisch abgeleitet und per Pin↔Wire-Endpunkte
  in `jtk3.asc` verifiziert, Bugfix 2026-11-13): `R0` → keins,
  `R90` → `rotate(90)`, `R180` → `rotate(180)`, `R270` → `rotate(270)`,
  `M0` → `scale(-1 1)`, `M90` → `rotate(-90) scale(-1 1)`,
  `M180` → `rotate(-180) scale(-1 1)`, `M270` → `rotate(-270) scale(-1 1)`
  — d. h. `Mθ` = Spiegelung an der lokalen y-Achse gefolgt von
  Gegenrotation; lokale Koordinaten: `M0` `(x,y)→(−x,y)`,
  `M90` `(x,y)→(y,x)`, `M180` `(x,y)→(x,−y)`, `M270` `(x,y)→(−y,−x)`.
  `viewBox` = Bounding-Box des Contents (Task 10): FLAG `0`
   (Erd-Symbol) erweitert unten um +18 LE (Stangenlänge).
- **ARC (Task 18, Redo 2026-11-27):** `.asy`-`ARC`
  (`<style> x1 y1 x2 y2 x3 y3 x4 y4`) ist ein **Bogen einer Ellipse**
  (LTspice-Spezifikation): `(x1,y1)/(x2,y2)` = Bounding-Box-Rechteck der
  Ellipse → Mittelpunkt `(cx,cy)` = Box-Mitte, `rx = |x2−x1|/2`,
  `ry = |y2−y1|/2`; `(x3,y3)/(x4,y4)` = **Start-/End-Winkelvektoren** —
  nur die Richtung zählt (die Länge wird ignoriert), Bogenpunkte auf der
  Ellipse: `(cx + rx·cosθ, cy + ry·sinθ)` mit `θ = atan2(y−cy, x−cx)`.
  Rendering: `<path>` = `M x3' y3' A rx ry 0 <large> <sweep> x4' y4'`;
  Konvention (an den 7 LED/ind-Arcs gegen die LTspice-Referenz-Images
  `ref-led2.png`/`ref-ind.png` per Navy-Pixel-Maske fixiert):
  `sweep = 0` — der Bogen verläuft vom Start- zum Endvektor **gegen den
  Uhrzeigersinn (Screen, y-down)**; `large = 1` genau dann, wenn der
  gezeichnete (CCW-)Winkelbereich zwischen den Vektoren > 180° ist.
  Beide Flags werden aus den Daten berechnet — keine Arc-weise
  Flag-Tabelle. Alle 7 Arcs von `sym/LED.asy` (4× 153,43°, `large=0`)
  und `sym/ind.asy` (270°, 225°, 225°, `large=1`) sind damit gegen die
  Referenz pixelgenau reproduziert. Degenerierter Fall (Null-Breite oder
  Null-Höhe der BBox): Sehne als Gerade `M x3 y3 L x4 y4`.
  Content-viewBox: das **wörtliche** BBox-Rechteck
  `[min(x1,x2) … max(x1,x2)] × [min(y1,y2) … max(y1,y2)]` fließt in die
  Bounds ein (wie bei `CIRCLE`); der degenerierte Fall nutzt die
  Sehnen-Endpunkte.
- Instanz-`WINDOW`-Positionen (World) werden zusätzlich
  in die Bounding-Box eingerechnet (Task 11: Window-Labels
  nicht clippen).
- **Upright-Text (Task 10):** alle Text-Elemente (`.asy`-`TEXT`,
  `Value`, `InstName`, Fallback-Box-Label) bleiben bei jeder
  Orientation lesbar: Text-Wrapper-`<g>` = `translate(lx ly)` +
  Gegenrotation (Inverses der Orientation-Rotation; Spiegelungen
  ohne Rotation): `R0` → keins, `R90` → `rotate(-90)`,
  `R180` → `rotate(-180)`, `R270` → `rotate(-270)`, `M0` →
  `scale(-1 1)`, `M90` → `matrix(0 1 1 0 0 0)`, `M180` → `scale(1 -1)`,
  `M270` → `matrix(0 -1 -1 0 0 0)`. Vertikale `.asy`-`TEXT`
  (`*V`-Justification) kombinieren Gegenrotation mit
  `rotate(-90)`. Grafik und Pins bleiben im Orientation-Transform
  (Geometrie-Punkt oben; Fix 2026-11-13 gültig).
- **Render-Konfiguration (Task 10):** alle variablen
  Rendering-Werte (Schrift, -größe, -fett, Strichbreite, Farben,
  Ansichts-Flags) kommen aus **einer** Config-Datei
  (`web/src/render/render-config.json`; TS-Interface `RenderConfig`
  in `render.ts`). `renderSchematic(ast, host, symbols?, config?)` —
  optionaler letzter Parameter, Default = JSON-Import (dafür
  `resolveJsonModule: true` in `web/tsconfig.json`); `render.ts`
  bleibt pure; Tests dürfen Ad-hoc-Configs übergeben. Mapping:
  Wires → `wireColor`; `.asy`-Grafik, `.asc`-Grafik,
  Fallback-Box-Rahmen, Erd-Symbol → `symbolColor`;
  `Value`/`InstName`, `.asy`-`TEXT`, `.asc`-`TEXT` → `textColor`
  (Default `#ECE5DA` seit Task 26 — heller Text auf dunkler Canvas,
  zuvor `#000000`; s. „Theme (Task 26)");
  Netlabels → `netlabelColor`; `BUSTAP` → `pinColor`;
  Grid-Punkte → `gridPointColor`; Unverdrahtete-Pin-Marker →
  `unconnectedPinColor`; DATAFLAG-Plan-Labels (s. „Ergebnis-Darstellung
  auf dem Plan") → `dataFlagColor`; Strich: `penThickness` (Bold = 2×).
   **Default-Farben (Stand 2026-11-29):** `wireColor`, `symbolColor`,
   `netlabelColor`, `pinColor` = `#FFA12E` (Kupfer-Orange, deutlich
   heller per User-Request; Verlauf `#0000C0` → `#D56802` → `#FFA12E`);
   `gridPointColor` (Junction-Quadrate) = etwas hellerer Ton desselben
   Orange, `#FFBE5C` (zuvor `#FC881C`); `unconnectedPinColor` =
   `#C00000` (unverändert); `dataFlagColor` = `#FFBE5C` (2026-12-06,
   gleicher Ton wie `gridPointColor`). Das Hintergrund-Grid ist **kein**
   RenderConfig-Wert, sondern liegt im Viewport-`<g>` der
    Komponente (SVG-`<pattern>`- + `<rect>`-Grid, s.
   „Hintergrund-Grid (2026-11-29)").
- **Schrift/TEXT-Größen (Task 10, Gewicht Task 11):** alle Texte:
  `font-family` und `font-weight` (nur wenn `fontBold`) aus der Config
  (ersetzt `monospace`). **Gewicht (Task 11):** `InstName`, `Value`,
  `.asc`-`TEXT` → bold laut Config; **`SpiceLine` und `.asy`-`TEXT` →
  non-bold** (Override). `.asc`-`TEXT`: deterministische Regel
  `fontSize·size/3`, gerundet auf 1 Dezimale (Default: size 4 →
  13.3 > Bauteil-Label 10 > size 2 → 6.7); alle anderen Texte:
  `fontSize`. **Präfix-Strip (Task 11):** `.asc`-`TEXT` beginnt mit `;`
  oder `!` → erstes Zeichen wird bei der Darstellung gestrippt (AST und
  `is_command` bleiben unverändert; Zeilen ohne Präfix rendern unverändert).
- **Labels via WINDOW-Slots (Task 11):** InstName/Value/SpiceLine werden
  in der Position des `WINDOW`-Slots platziert (Rust-Parser
  (`.asc`) und `.asy`-Parser liefern beide `windows`):
  Slot `0` → `attributes['InstName'] ?? '?'` — **immer** gerendert
  (außer `Invisible`), ohne Window: Default `(0,0)`, `start`;
  Slot `3` → `attributes['Value'] ?? asy SYMATTR Value` — **nur wenn
  Window 3 existiert** (und nicht `Invisible`), sonst übersprungen,
  **kein Fallback-Render**; Slot `39` →
  `attributes['SpiceLine'] ?? asy SYMATTR SpiceLine` — **nur wenn
  Window 39 existiert** (und nicht `Invisible`), sonst übersprungen,
  **kein Fallback-Render**. Auflösung pro Slot (höchste zuerst):
  Instanz-`WINDOW` im `.asc` → `WINDOW` im `.asy` → Renderer-Default.
  Andere Slot-Indizes werden geparst, aber nicht gerendert (Vertei-
  lung s. „Symbol-Korpora"); das letzte `WINDOW`-Feld
  (`<n>`) ist die LTspice-Textgröße — in `.asc`: `0` = Feld
  ausgeblendet, in `.asy` wie `2` behandelt (s. „Parsing
  (`parse_asy_bytes`)"); im Web-Renderer ohne Sicht-Effekt,
  einziges Ausblende-Signal bleibt das Token `Invisible`. **Justification (edge-Modell, Task 14):**
  Plain-Horizontal-Tokens benennen die rechte/linke Textkante am
  Anker, `V`-Tokens die Welt-Kante des Textblocks am Anker — beide
  decken sich bei `Left`/`Right`: `Left` → `text-anchor: end` (rechte
  Textkante am Anker, Text wächst nach links), `VLeft` → `start`,
  `Right` → `start` (linke Textkante am Anker, Text wächst nach
  rechts), `VRight` → `end`, `Center`/`VCenter` → `middle`; alle
  Horizontal-Tokens `dominant-baseline: central`. Vertikal:
  `Top`/`VTop` → `middle` + `text-after-edge` (Text **über** dem
  Anker), `Bottom`/`VBottom` → `middle` + `text-before-edge` (Text
  **unter** dem Anker); `Invisible` → Slot-Label wird nicht
  gerendert (kein Fallback). **keine Rotation** (Rotation gilt nur
  für `.asy`-`TEXT` mit `*V`-Justification); 90°/270°-gedrehte
  Bauteile rendern InstName/Value **horizontal** (nur
  Position/Justierung/Größe/Farbe, keine Textrichtung).
  Platzhalter-Box bleibt nur Fallback; alle Labels **upright**
  (Upright-Text-Punkt oben) in `textColor`.
- **Pins:** keine Pin-Dots bei normaler Darstellung; Pins fließen
  nur in die Junction- und Unverdrahtet-Regel ein (Pin-Endpunkte
  über das Orientation-Mapping in Weltkoordinaten, s. Geometrie).
- **TEXT:** `.asy`-`TEXT` wird im Local-Frame bei `(x, y)` mit
  LTspice-Anchor-Mapping gerendert (`Left*` → `start`, `Center*` →
  `middle`, `Right*` → `end`; `*V` → vertikale Verschiebung,
  sonst vertikale Zentrierung) — **upright** (Gegenrotation;
  `*V` zusätzlich `rotate(-90)`) in `textColor`.
- **Flags (Task 10):** FLAG `0` → LTspice-Erd-Symbol (vertikale
  Linie + drei abnehmende waagrechte Balken, Stange Länge 18,
  Balken-Halbweiten 9/6/3) in `symbolColor`; alle anderen
  FLAG-Namen → **Netlabel**: Net-Name als `<text>` in
  `netlabelColor`.
- **Grid-Punkte (Task 11, Größe Task 14):** Toggle `showGridPoints` — gefüllte
  `gridPointSize`×`gridPointSize`-Quadrate (Default 6, config
  `gridPointSize`) in `gridPointColor` **nur an echten Junctions**:
  > 2 Verbindungsenden am exakten Punkt; Verbindungsenden = beide
  Wire-Endpunkte + aufgelöste Pin-World-Enden (Pins über das
  Orientation-Mapping); 2-Draht-Ecke und Pin+Draht (je 2 Enden) →
  **kein** Punkt; Flag/BUSTAP/Text werden nicht gezählt.
- **Hintergrund-Grid (2026-11-29, User-Request):** folgt dem Plan —
   zweite Forderung am 2026-11-29 (das statische Raster soll
   „weiter“ und „beim Zoomen und Panning mit dem Plan
   mitwandern“): das frühere CSS-`background-image`-Raster an
   `.canvas` ist entfernt; stattdessen legt die Komponente nach
   jeweils neuem `renderSchematic()` ein SVG-`<pattern>`
   (`patternUnits="userSpaceOnUse"`, Kachel 50×50 Welt-Einheiten (5× Fläche pro User-Request),
   eine 1-px-`non-scaling-stroke`-Linie) + ein
   `<rect class="plan-grid" fill="url(#…)">` als die ersten Kinder
   des Viewport-`<g>` an — es tragen damit exakt dasselbe
   Pan/Zoom-Transform (`translate(…) scale(k)`) wie der Plan und
   liegen unter allen Plan-Elementen. Pattern-Linienfarbe `#38220E`
   (gaaanz dunkles Orange, sehr dunkler Ton des Kupfer-Oranges)
   auf Canvas-Hintergrund `#12100D`. Das Rechteck deckt die
   sichtbare Weltregion (**sichtbare viewBox-Region** minus `t`,
   geteilt durch `k`) plus je 25 % Rand — pure Funktion
   `gridRect(vb, t, k)` in `viewport.ts` — und wird bei jedem
   `applyTransform()` neu gesetzt; das Grid wandert also in jeder
   Zoomstufe mit dem Plan und reicht immer über den sichtbaren
   Ausschnitt hinaus.
   **Letterbox-Fix (Task 30, 2026-11-30):** Die sichtbare
   viewBox-Region ist bei `preserveAspectRatio="xMidYMid meet"`
   **nicht** immer das gesetzte `viewBox`: weicht das
   Element-Seitenverhältnis vom viewBox ab, zeigt das Element in der
   „längeren“ Dimension mehr (Letterbox) — vorher deckte das Grid
   nur das viewBox-Band (exakt dessen Seitenverhältnis, z. B. 4:3;
   auf Hochkant-Displays oben/unten nackter Canvas-Hintergrund).
   Jetzt wird die *sichtbare* Region aus der Client-Größe des
   SVG-Elements berechnet — pure Funktion `visibleViewBox(vb, ew,
   eh)` in `viewport.ts` (Skala `s = min(ew/vw, eh/vh)`, sichtbare
   Ausdehnung `ew/s` bzw. `eh/s`, zentriert; Fallback = `vb`
   unverändert, wenn Element- oder viewBox-Größe nicht-finit/≤ 0
   (z. B. jsdom ohne Layout)) — und `applyGridRect()` übergibt sie
   an `gridRect`; ein `window`-`resize`-Listener
   (`onWindowResize` → `applyGridRect()`, in `componentDidLoad`
   an-, in `componentWillUnmount` abgehängt) setzt das
   Grid-Rechteck bei Fenster-Resize/Rotation neu (kein Re-Render
   nötig). Das Grid deckt damit die **gesamte** sichtbare
   Canvas-Fläche in jedem Seitenverhältnis.
   Wie die Canvas-Hintergrundfarbe ist es ein Theme-Wert der
   Komponente (`schematic-viewer.tsx`), **kein** RenderConfig-Wert
   (kein render.ts-Codeweg, `render.ts` bleibt pure).
- **Unverdrahtete Pins (Task 11):** Toggle `markUnconnectedPins` —
  gefüllte Kreise (Radius 2) in `unconnectedPinColor` an jedem Pin-Endpunkt eines
  aufgelösten `.asy`-Symbols, an dem kein Wire-Endpunkt innerhalb
  von ≤ 1 LE liegt (Pin-Koordinate über das Orientation-Mapping
  aus dem Geometrie-Punkt in Weltkoordinaten).
- **Out of Scope** (aufgabe-spezifisch): `SYMKEY`, Parameter-Bindung,
  Window-Slots außerhalb {0,3,39} — die werden **geparst**, aber
  nicht gerendert (Verteilung s. „Symbol-Korpora"),
  vollständige `DRAW`-Varianten,
  Symbol-Editor, `.lib`/`.inc`-Parsing.

### JSON-Format `AsySymbol` (WASM-Vertrag)

- `parse_asy(bytes) → String` (JSON von `AsySymbol`); Fehlerbehandlung wie
  bei `parse()` (`throw` mit dem `Display`-String):
  `{ version, symbolType, properties{}, windows[], graphics[], texts[],
    pins[] }` mit
  - `window`: `WindowSpec` (siehe `.asc`-Format),
  - `graphic`: `GraphicPrimitive` (siehe `.asc`-Format),
  - `text`: `{ x, y, justification, text }`,
  - `pin`: `{ x, y, justification, offset, name?, properties{} }`
      (`name` fehlt, wenn die `PIN`-Zeile keinen Namen hatte).

## Symbol-Korpora
Zwei LTspice-Symbol-Korpora (`.asy`) existieren; **keines wird je im
Web-Build gebündelt** (s. „Build / Run (npm, aus `web/`)"):

- `sym/` (Repository-Root): Upstream-LTspice-Symbolkorpus, **4806 `.asy`
  Dateien**, in 59 Verzeichnissen; **read-only** (AGENTS.md, „Git and
  files"), gitignored (nicht committet). Dient der Korpus-Abdeckung:
  Integrationstest `tests/corpus_asy.rs` (s. „Required test cases") und
  GUI-Evidenz (Aufnahme aus der Laufzeit, nie aus dem Build).
- `web/webspice-symbols/`: kuratierte **65 `.asy`**-Dateien (inkl.
  generischer Versionen aus `sym/`), ebenfalls gitignored. Lokale
  Import-Quelle für die „Nutzer-Symbolbibliothek (Web)" — der Namensgleich
  mit der IndexedDB `webspice-symbols` ist eine **Koinzidenz**, kein
  Code-Bezug. Ausnahme `triode` (2026-12-07): statt der generischen
  Version (Task 15, `Prefix Q`, JFET-Optik) nun das **LTspice-Original**
  `sym/Misc/triode.asy` (`Prefix X`, Pins Plate/Grid/Cathode,
  „subcircuit macromodel") — Röhren-Symbole emittieren `X`-Subckt-
  Zeilen mit `Value` als Subckt-Name (Ground-Truth `Lumex.net`);
  s. Changelog 2026-12-07.

**Encodings in `sym/`** (alle 4806 parsen): 3980 gültiges UTF-8, 727
Windows-1252 (cp1252, z. B. `0xB5` = µ), 99 **BOM-freies UTF-16LE**
(z. B. `ADC/AD4130-8.asy`) — die UTF-16-Erkennung s. „API" oben.

**Rendering-Scope (fixiert):** Gerendert werden genau die Window-Slots
0 (InstName), 3 (Value) und 39 (SpiceLine) an korrekter Position mit
korrekter Justifizierung. Alle übrigen Window-Slots und zusätzlichen
SYMATTRs (`SpiceModel`, `Value2`, `SpiceLine2`, `Prefix`, `Description`,
`ModelFile`, …) werden **geparst** (in `properties`/`windows` abgelegt)
und erscheinen **niemals** als Text auf der Leinwand (s. „Symbol-
Rendering (.asy)").

**Slot-Verteilung in `sym/`**: 9509 `WINDOW`-Zeilen = 9508 wohlgeformte
5-Feld-Zeilen + 1 vierfeldrige Zeile (`Contrib/Wurth/Optoelectronics/
IR+UV-LED/WL-SIRW.asy`, Zeile 19 — nach Parser-Änderung `visible: 2`
Default, s. „Parsing"). Verteilung der 5-Feld-Zeilen pro Slot
(≤ 1 Fenster pro Slot pro Datei):

| Slot | Name       | Dateien |
| ---- | ---------- | ------: |
| 0    | InstName   |    4788 |
| 1    | Type       |        2 |
| 3    | Value      |    3706 |
| 38   | SpiceModel |     807 |
| 39   | SpiceLine  |      81 |
| 40   | SpiceLine2 |      26 |
| 123  | Value2     |      98 |

(Summe = 9508; inkl. `WL-SIRW`: InstName-Slots = 4789, gesamt = 9509)

## WASM / Web-Export
Browser-Export der Library (wasm32), vom Web-Frontend (Abschnitt
„Web-Frontend (MVP)") konsumiert:

- Target `wasm32-unknown-unknown`; Build:
  `npm run build-wasm` in `web/` (wasm-pack + `normalize-wasm.cjs`,
  Output `web/wasm/`, siehe Abschnitt „Web-Frontend (MVP)")
  (wasm-pack ≥ 0.14; `rustup target add wasm32-unknown-unknown` nötig)
- `[lib] crate-type = ["cdylib", "rlib"]` (wasm-Export benötigt `cdylib`;
  `rlib` bleibt für Rust-Konsumenten)
- Dependencies: `serde` (derive) + `serde_json` (host & wasm);
  `rgspice-sim` = Cargo-**Git-Dependency**
  `{ git = "https://github.com/simonbethke/rgspice", branch = "main",
  subdirectory = "rgspice-sim" }` (Task 33, expliziter User-Request;
  read-only, keine transitiven Dependencies,
  s. „Simulation (Task 33)"); `wasm-bindgen` **nur** im
  `[target.'cfg(target_arch = "wasm32")'.dependencies]`
- WASM-Export: `parse(bytes: &[u8]) -> Result<String, Error>` (`src/wasm.rs`)
  = `parse_bytes` + `schematic_to_json`
- WASM-Export: `parse_asy(bytes: &[u8]) -> Result<String, Error>`
  (`src/wasm.rs`) = `parse_asy_bytes` + `asy_to_json`
  (JSON-Vertrag: Abschnitt „Symbol-Rendering (.asy)")
- WASM-Export: `simulate_op(netlist: &str) -> Result<String, JsValue>`
  (`src/wasm.rs`) = Kernfunktion `simulate_op` in `src/lib.rs`
  (`rgspice_sim::simulate` + `serde_json::to_string`);
  JSON-Vertrag: Abschnitt „Simulation (Task 33)"
- WASM-Export: `simulate_op_collect(netlist: &str) -> Result<String, JsValue>`
  (`src/wasm.rs`, Task 40) = Kernfunktion `simulate_op_collect` in
  `src/lib.rs` (`rgspice_sim::simulate_collect`, rgspice R10); Erfolgs-JSON
  identisch zu `simulate_op`; `Err` wirft ein **JS-Array von `Display`-Strings**
  (`JsValue::from(Vec<String>)`, je `simulation: <message>`) — Abweichung vom
  Einzel-String-Wurf der übrigen Exporte (Fehler-Vertrag unten)
- **JSON-Vertrag** (Single Source of Truth; `web/wasm/wasm.d.ts` trägt nur die
  Funktion-Signatur, die AST-Typen spiegelt `web/src/types/ast.ts`):
  - Tasten = exakte Rust-Feldnamen, snake_case;
    Optionale `version`/`sheet` = `null` bei Abwesenheit
  - Unit-Enums (`orientation`, `style`) = Token-String (`"R90"`, `"Dashed"`)
  - `Symbol.attributes` = JSON-Objekt (Key→Wert)
  - `GraphicPrimitive` = `{"Line"|"Rectangle"|"Circle"|"Arc": {…Felder}}`;
    alle Varianten tragen `flag: i32 | null`
  - Zahlen = i32
  - `Symbol.windows` = Array von `{index, x, y, name: String, visible}`;
    `Symbol.extras` / `Schematic.extras` = Array von Rohzeilen (String)
- **Fehler-Vertrag**: `Err` wird als `Display`-String als JS-Wert geworfen
  (z. B. `line 3: invalid number …`); Frontend fängt in `catch (e) {
  message = String(e) }`. Ausnahme (Task 40): `simulate_op_collect` wirft
  ein JS-**Array** von `Display`-Strings (je `simulation: <message>`);
  Frontend unterscheidet per `Array.isArray(e)`. `parse_file` bleibt
  host-only.

## Simulation (Task 33): `.op`-Analyse über `rgspice`
Die `.op`-Simulation der geladenen Schaltung läuft **im Browser**:
das Web-Frontend erzeugt aus AST + aufgelösten `.asy`-Symbolen ein
SPICE-Netlist (pure TS-Funktion, s. „Netlist-Generator" unten) und ruft
den WASM-Export auf, der die lokale Crate `rgspice` ausführt.

- **Anbindung**: Cargo-**Git-Dependency** (expliziter Teil des
  User-Request trotz „keine neuen Dependencies"-Regel; seit 2026-12-07
  vom lokalen Pfad auf das GitHub-Repo umgestellt) — nur von der
  Fassade:
  `rgspice-sim = { git = "https://github.com/simonbethke/rgspice",
  branch = "main", subdirectory = "rgspice-sim" }` (die Crate liegt im
  Unterverzeichnis `rgspice-sim` des Repos). `rgspice`
  selbst bleibt unverändert (read-only-Integration), hat **keine**
  externen Dependencies und kompiliert für `wasm32-unknown-unknown`.
- **Unterstützt: nur `.op`** (rgspice Stages S1–S2 + T1a/T1b: lineare
  R/C/L/V/I, nichtlineare D/Q/S mit `.model`, gesteuerte Quellen H/E/G/F
  und `.param` (T1a), Subcircuits `.subckt`/`.ends` + `X`-Instanzen mit
  namhafter Parameter-Bindung und Parse-Zeit-Expansion (T1b)). Nicht
  unterstützt: alle anderen Analysen (`.tran`, `.dc`, …) → klarer
  englischer rgspice-Fehler (stabile Strings, Spec:
  `D:/rust/rgspice/docs/spec.md`) — das UI kennzeichnet die
  `.op`-Beschränkung. Der Netlist-Generator verwirft
  Nicht-`.op`-Analysen-Direktiven allerdings bereits vorher
  stillschweigend (s. „Netlist-Generator" → „`.op`-Synthese").
- **Datei-Einbindung (`.include`/`.inc`/`.lib`)**: Der Netlist-Generator
  ersetzt Include-Direktiven **inline** durch den Inhalt der passenden
  Modelldatei aus dem IDB-`models`-Store (Key = lowercased Basename mit
  Endung; s. „Nutzer-Symbolbibliothek (Web)"); verschachtelte Includes
  im Modelldatei-Inhalt werden rekursiv expandiert, jede Datei höchstens
  einmal pro Lauf (Zyklus- **und** Duplikat-Schutz: ein zweiter Aufruf
  einer bereits expandierten Datei verwirft die Direktive). Dateiname
  ohne Endung → Fallback-Endungen `.lib`/`.sub`/`.mod`/`.cir`. Kein
  Treffer (oder keine Modelle übergeben) → die Direktive bleibt
  unverändert stehen → rgspice-Fehler `include file not found '<name>'`
  downstream, **kein** Generator-Fehler. Enthält der eingebettete Inhalt
  mehrere `.subckt`-Definitionen mit gleichem Namen, verwirft der
  Generator alle bis auf die erste (s. „Netlist-Generator" →
  **Subckt-Deduplizierung**). Jede Zeile des eingebetteten Inhalts
  durchläuft dieselbe **Kommentar-Stripping** wie Schematic-Direktiven
  (s. „Netlist-Generator" → **Kommentar-Stripping**).
- **Subckt-Auflösung aus dem Modell-Store** (Bugfix 2026-12-04):
  X-Zeilen-Subckt-Namen (z. B. `pot`, `pot_log` aus Block-Symbolen,
  deren `.subckt`-Körper in keiner Quelle steckt) werden
  **automatisch** aus den importierten Modellen aufgelöst — auch ohne
  `.lib`-Direktive im Plan (die Nutzer-Pläne `Lumex.asc` etc. haben
  nur `!.inc MaxTubes.lib`-Kommentare): fehlt eine `.subckt`-
  Definition in den Direktiven, sucht der Generator die **erste**
  Modelldatei aus dem `models`-Store (Map-Insertionsreihenfolge =
  Import-Reihenfolge), die den Namen definiert, und bindet ihren
  Inhalt inline ein (wie bei der Datei-Einbindung: verschachtelte
  Includes, Kommentar-Stripping, `expandedFiles`-Schutz). Kein Treffer
  (oder keine Modelle übergeben) → der Name bleibt undefiniert →
  rgspice-Fehler `unknown subcircuit '<name>'` downstream, **kein**
  Generator-Fehler. Mechanik: s. „Netlist-Generator" →
  **Subckt-Auflösung aus Modellen**.
- **Block-Symbol-Extraktion** (Bugfix 2026-12-05): Der `.subckt`-Körper
  von Block-Symbolen (asy-`SpiceLine` parameter-only, s.
  „Netlist-Generator") kann als LTspice-**Plan** im Modell-Store stehen
  (erfasst über `lib/sim/` **oder Paarung** neben dem Block-`.asy`,
  z. B. `pot_log.asc`; s. „Modelldateien (Task 32)"). `onSimulateOp`
  läuft vor der
  Netlist-Erzeugung ein **asynchroner Pre-Pass**
  `extractBlockSubckts(models, symbols)` (`web/src/sim/block-extract.ts`,
  purer Kern): solche `.asc`-Modelle werden geparst (WASM `parse`), ihr
  Körper als `.subckt`-Text extrahiert und der passende `models`-
  Eintrag **ersetzt** (IDB bleibt unverändert; die Extraktion passiert
  pro Simulations-Lauf). `generateNetlist` bleibt pure/synchron und
  bekommt die vorbereitete Map. Mechanik: s. „Hierarchie (Block-Symbole)".
- **WASM-Exporte** (`src/wasm.rs`): `simulate_op(netlist: &str)
  -> Result<String, JsValue>` = Kernfunktion `simulate_op` in
  `src/lib.rs` (`rgspice_sim::simulate` + `serde_json::to_string`);
  `Err` wird wie bei `parse`/`parse_asy` als `Display`-String nach JS
  geworfen (Fehler-Vertrag s. „WASM / Web-Export"). Zusätzlich
  `simulate_op_collect` (Task 40) = Kernfunktion
  `simulate_op_collect` (`rgspice_sim::simulate_collect`, rgspice R10):
  sammelt **alle** rgspice-Fehler eines Netlists (Deckzeilen-Reihenfolge,
  Dedup nach `(message, line)`, Cap 50; Solver-Fehler bleiben Einzel-Fehler
  = `Vec` eines Elements); Erfolgs-JSON identisch zu `simulate_op`
  (gemeinsamer interner JSON-Builder); `Err` wirft ein JS-**Array** von
  `Display`-Strings. Das UI nutzt den Collect-Export, damit alle
  rgspice-Fehler auf einmal erscheinen (User-Anlass: `Lumex.asc` zeigte
  Fehler einzeln).
- **JSON-Vertrag `SimulationResult`** (TS-Spiegel:
  `web/src/types/sim.ts`, kein `any`):
  `{"title": string | null, "waveforms": [{"name": string,
  "points": number[]}], "warnings": string[]}`. Bei `.op` je genau **ein**
  Sample pro Welle. Reihenfolge: zuerst alle `v(<node>)`
  (Erscheinungsreihenfolge, inkl. `v(0)` = 0), dann alle `i(<name>)`
  (Netlist-Reihenfolge).
- **Fehler**: rgspice-Fehler laufen als neue webspice-`Error`-Variante
  `Simulation(String)` durch (Display = `simulation: <message>` bzw.
  `simulation: <message> (line N)`; s. „Errors"). `simulate_op` wirft den
  ersten Fehler als String (wie alle WASM-`Err`); `simulate_op_collect`
  (Task 40, vom UI genutzt) wirft ein JS-Array aller gesammelten
  `Display`-Strings — das UI listet sie auf (s. „Verhalten
  `<schematic-viewer>`" → „Simulations-Dialog").

### Ergebnis-Darstellung auf dem Plan (2026-12-06, User-Request)
Das `.op`-Ergebnis erscheint **nicht mehr** als Tabelle im
Simulations-Ergebnisfenster (User: „Ergebnis soll nicht in einem
unübersichtlichen Dialog angezeigt werden"), sondern — wie in LTspice —
**direkt am Schaltplan**:

- **DATAFLAG-Parsing** (`web/src/sim/dataflag.ts`, PURE): `DATAFLAG x y
  "expr"`-Zeilen liegen in `Schematic.extras` (der Parser hält unbekannte
  Zeilen roh fest, s. „Required test cases" → Bugfix 2026-11-12);
  `parseDataFlags(extras: string[])` extrahiert `{x, y, expr}` in
  Datei-Reihenfolge (quoted Expression; ohne Quotes → Rest der Zeile;
  fehlende/ungültige Koordinaten → Zeile entfällt). TS-Spiegel
  `Schematic.extras?: string[]` in `web/src/types/ast.ts` ist
  **optional** (Rust serialisiert `extras` bedingungslos; optional für
  Robustheit gegenüber Fixtures/älteren Payloads, Laufzeit-Guard
  `?? []`). Keine Rust-Änderung, kein JSON-/WASM-Vertrag.
- **Expr-Auswertung** (`evalDataFlag(expr, value) → number | null`):
  Recursive-Descent-Parser, **kein** `eval`; Grammatik: `+ - * /`
  (normale Präzedenz), Klammern, unäres Minus, Zahl-Literale, `$` =
  Knotenspannung am DATAFLAG-Punkt, Funktionen `round`, `floor`,
  `ceil`, `abs`, `min`, `max`, `sqrt` (Whitelist; unbekannte Funktion /
  Syntaxfehler / Division durch 0 / nicht-endliches Ergebnis → `null` →
  Anzeige bleibt `???`). `$`-Auflösung: Netzname über
  `netsFromAst(ast).nameAt(x, y)` (dieselbe Sanitisierung wie bei der
  Netlist-Erzeugung), Look-up der Welle `v(<name>)` im Simulationsergebnis.
  Bugfix 2026-12-07: Netzname für einen DATAFLAG-Punkt kommt via
  `Nets.nameAtPoint(x, y)` statt `nameAt` — liegt der Punkt **mitten auf
  einem Wire-Segment** (kein Endpunkt), wird das Netz des Segments
  zurückgegeben (Endpunkt-Union); sonst wie bisher `nameAt` (isoliert).
  Die Union-Find-Konnektivität selbst bleibt unverändert (Pin in der
  Wire-Mitte bleibt ohne BUSTAP getrennt). Vorher bekam jeder
  Mittelpunkt-Punkt einen isolierten Auto-Namen, den es im
  Simulationsergebnis nicht gab → Label blieb `???` (Realfall:
  `Lumex.asc`-DATAFLAGs bei (1760, −48) und (1696, 624)).
- **Plan-Labels** (Viewer, `<g data-sim-labels>` im Viewport-`<g>` →
  pan/zoom mit dem Plan): pro DATAFLAG ein `<text>` — ohne Ergebnis bzw.
  ohne Wert: `???` (LTspice-Platzhalter); mit Ergebnis: formatierter
  Auswertungswert **mit Einheit** (`<Wert> V`; alle `.op`-DATAFLAG-Werte
  sind Knotenspannungen — `formatDataFlagValue`: Ganzzahl → Ganzzahl,
  sonst bis 4 Nachkommastellen, nachgestrichene Nullen abgeschnitten;
  z. B. `round($*10)/10` bei 2,236 V → `2.2 V`). Netz nicht im Ergebnis
  oder Auswertung `null` → bleibt `???` (ohne Einheit). Farbe über
  Render-Config `dataFlagColor` (s. „Render-Konfiguration"). Der Layer
  wird bei jedem Plan-Rendering (`loadFile`/`refreshSchematic`) neu
  aufgebaut und bei jedem Simulations-Lauf aktualisiert.
- **Label-Ausrichtung** (2026-12-06, User-Request): aus den Wires, deren
  Segment den DATAFLAG-Punkt enthalten (endpoints mitzählen,
  Degenerate ignoriert), wird die Richtung **vom Punkt zum anderen Ende**
  abgeleitet: Draht läuft nur nach **rechts** → `text-anchor: end`
  (Text sitzt links vom Punkt); nur nach **links** → `text-anchor:
  start`; sonst (nur senkrecht, beide Horizontalrichtungen, horizontal +
  senkrecht, kein Wire) → `text-anchor: middle`. Vertikal bleibt der
  Text **über** dem Punkt (`y - 2`, wie bisher).
- **Hover-Hints** (Viewer): unsichtbare Hover-Ziele
  (`<g data-sim-hits>` im Viewport: pro Wire eine stroke-transparente
  Linie (Strichbreite 10, `pointer-events: stroke`) + pro FLAG ein Kreis
  (r 8)); bei Hover zeigt der Tooltip `[data-sim-hint]` (HTML-`<div>` im
  Canvas, nahe der Maus, an den Canvas-Rändern geklemmt) den Netz-Namen
  und `v(<name>) = <Wert> V` (3 Nachkommastellen) — nur wenn ein
  Ergebnis existiert. Der Hint zeigt weiterhin **nur die Spannung**;
  rgspice `.op` liefert zwar auch Bauteilströme `i(<name>)` (s.
  „JSON-Vertrag `SimulationResult`"), ein Strom-Hint bleibt ein
  Follow-up — die Ströme stehen seit 2026-12-07 im
  Operating-Point-Report im Simulations-Dialog (unten). Ohne Ergebnis
  → kein Hint.
- **Simulations-Dialog mit Timer** (Viewer, `[data-sim]`; User-Request
  2026-12-07: **ein** Dialog statt Progress-Karte + Ergebnisfenster):
  der `.op`-Lauf öffnet beim Start den Simulations-Dialog mit
  **Running-Zustand** — Text „rechne …" (i18n-Key `simBusy`),
  **Live-Timer** (`[data-sim-timer]`, alle 100 ms aktualisiert,
  Format `1,2 s` bzw. `1.2 s`, locale-abhängiges Dezimaltrennzeichen)
  und animiertem **indeterminate**em Balken (`.sim-busy-bar`); vor dem
  blockierenden WASM-Aufruf **doppeltes `requestAnimationFrame`**
  (Fallback `setTimeout(0)`), damit der Browser den Dialog zuerst malt.
  **Am Ende bleibt der Dialog offen** (Erfolg, Warnung oder Fehler):
  der Running-Zustand wird durch die **Dauer-Zeile**
  (`[data-sim-duration]`, i18n `simDuration`: „Dauer: {time}" /
  „Duration: {time}") ersetzt — bei Fehlern/Warnungen steht sie über
  dem Fehler-Block bzw. über der Warnungs-Sektion — und der Footer-
  Button „OK" (`[data-sim-ok]`) wird eingeblendet. Fehler/Warnungen
  werden **direkt im Dialog** gezeigt (kein separates Fenster mehr).
  Hinweis: während des blockierenden WASM-Aufrufs kann der Timer nicht
  ticken (Main-Thread besetzt); der Endwert kommt durch
  `performance.now()`-Differenz trotzdem exakt zustande. Echter
  Fortschritt ist erst mit rgspice-Fortschritts-Callback möglich
  (`.op` ist synchron; rgspice ist read-only → Follow-up doku-seitig).
- **Kein Ergebnistable-Fenster**: die Ergebnistabelle
  (`[data-sim-table]`/`[data-sim-row]`) ist entfernt (2026-12-06) —
  Plan-Labels + Hover-Hints sind die Ergebnis-Darstellung am Plan.
- **Operating-Point-Report im Simulations-Dialog** (2026-12-07,
  User-Request „Ergebnis statt Netlist": ersetzt die Netlist-Box vom
  gleichen Tag; Vergleichsformat der LTspice-Error-Log-Datei
  `Lumex_op_ltspice.txt`): bei **Erfolg** zeigt der Body unter der
  Dauer-Zeile (und ggf. der Warnungs-Sektion) den `.op`-Report in
  einer scrollbaren Box (`section.sim-report` → Überschrift i18n
  `simOpPoint`, de/en „Operating Point" + `pre[data-sim-report]`),
  **nicht** rot (Theme-Textfarbe, Monospace, eigene Scrollfläche).
  **Zeilen**: eine je Welle aus dem `SimulationResult`, in
  rgspice-Reihenfolge (zuerst alle `v(<node>)` in
  Erscheinreihenfolge inkl. `v(0)`, dann alle `i(<name>)` in
  Netlist-Reihenfolge), Format je Zeile
  `V(<node>): <Wert> voltage` bzw. `I(<name>): <Wert>
  device_current` — der Wellenname startet **großgeschrieben**
  (rgspice liefert `v(…)`/`i(…)` klein). **Zahlenformat**
  (`formatOpNumber`, pure in `web/src/sim/op-report.ts`) wie der
  LTspice-Error-Log: bis **6 signifikante Stellen**,
  nachgestrichene Nullen abgeschnitten (`224.7`, `320`, `0`);
  Exponent-Form, wenn der dezimale Exponent < −4 oder ≥ 6 ist
  (`8.94684e-005`, `1.23457e+006`), sonst Dezimalform
  (`0.000113092`); Exponent mit Vorzeichen und **mindestens 3
  Stellen** (`e-005`, `e-020`); negatives Vorzeichen als `-`.
  **Limitierung**: rgspice liefert keine Subckt-Pin-Ströme
  (`Ix(<subckt>:<pin>) … subckt_current` im LTspice-Report) —
  Nachfolge-Anforderung in `D:/rust/rgspice/docs/open-tasks.md`
  (R17; rgspice read-only). Bei Fehlern steht statt des Reports der
  Fehler-Block (s. „Simulations-Dialog mit Timer" oben).

### Netlist-Generator (`web/src/sim/netlist.ts`, PURE)
`generateNetlist(ast: Schematic, symbols: Map<string, AsySymbol>,
models?: ReadonlyMap<string, string>) → NetlistResult` mit
`NetlistResult = { ok: true; netlist: string } | { ok: false; errors:
string[] }` — keine Browser-Globals (Muster wie `render.ts`/`viewport.ts`).
`models` = IDB-`models`-Store als Map (Key = lowercased Basename **mit**
Endung → Dateiinhalt verbatim; s. „Datei-Einbindung" oben); weggelassen
bleiben Include-Direktiven unverändert stehen. Fehler-`errors` = **stabile
englische Meldungen** (i18n-frei, wie rgspice-Fehler); das UI rahmt sie
in die Übersetzung ein. **Mehrfehler-Sammlung (Task 39)**: der Generator
bricht nicht beim ersten Fehler ab, sondern **sammelt alle** Fehler —
die betroffene Instanzzeile wird übersprungen (keine Teilline), mit der
nächsten Instanz weitergemacht; Reihenfolge = AST-Reihenfolge
(Erstverwendungsreihenfolge der Symbole), Duplikate werden vermieden;
die Meldungstexte bleiben unverändert (siehe die einzelnen Fehlerfälle
unten; ein einzelner Fehler = altes Verhalten, Liste mit einem Eintrag).
Der geteilte Emitter `emitComponentLines` (`ComponentLinesResult`) und
die Block-Extraktion `extractBlockSubckts` (`BlockExtractResult`)
sammeln analog (`errors: string[]`). Regeln:

- **Bauteil-Zeilen** (Symbol-Reihenfolge = AST-Reihenfolge):
  `SpiceLine` = `s.attributes['SpiceLine'] ?? asy.properties['SpiceLine']`
  (gleiche Fallback-Kette wie das Slot-39-Rendering, s. „Auflösung &
  Rendering (Web)"). Fehlt das Ergebnis der Kette oder ist es leer,
  wird die Bauteil-Zeile **synthetisiert** (s. **Synthese** unten).
  Das erste Token der gewählten Zeile bestimmt den Pfad: enthält es
  ein `?` → Substitution (s. **InstName**); enthält es ein `=` →
  **parameter-only** (s. **Parameter-only SpiceLines**); sonst
  explizit-namhafte Zeile (s. **Pin↔Token-Mapping**).
- **InstName** (explizite Zeile): aus `attributes['InstName']`.
  Enthält das erste `SpiceLine`-Token (Namenseintrag, z. B. `R?`) ein
  `?`, wird das **gesamte** Token durch den Instanzenamen ersetzt
  (LTspice-Semantik: `R?` + InstName `R1` → `R1`, nicht `RR1`). `?`
  vorhanden, aber kein `InstName`-Attribut → Fehler
  `SpiceLine requires an InstName for instance (symbol "<name>")`.
  Kein `?` → Zeile unverändert.
- **Pin↔Token-Mapping** (explizite Zeile): der k-te Pin (Reihenfolge
  des `.asy`-`pins`-Arrays) ↔ das k-te Token **nach** dem Namenseintrag
  der Bauteil-Zeile (bei `V? 1 0 5` also `1`→Pin 1, `0`→Pin 2; `5`
  bleibt Parameter). Fewer node tokens als Pins → Fehler
  `SpiceLine has fewer node references than pins for instance "<…>"`.
  (Keine Bus-Pins im Korpus — alle `PIN`-Zeilen zählen; s.
  „Symbol-Rendering (.asy)" → Parsing.)
- **Synthese** (Task 34; fehlende/leere `SpiceLine`, LTspice-artig):
  Zeile = Device-Token + Knotenreferenzen (Pin-Reihenfolge) + `Value`:
  - **Device-Token** (Task 37): aus dem `.asy`-`Prefix`
    (`asy.properties['Prefix']`, getrimmt) ableiten. Ground-Truth
    (`XVIIx64.exe -netlist`-Probe, 2026-12-05): das Präfix wird dem
    Instanznamen **verbatim und unbedingt vorangestellt** (`V1a` +
    `Prefix X` → `XV1a`; `X9` → `XX9`).
    - `Prefix` = `X` → **X-Zeile** (Subcircuit-Instanz): `X<InstName>`
      + Knoten + Subcircuit-Name = `Value` (→ `referenced.add(...)`
      für die Modellspeicher-Auflösung, konsistent zur
      Task-35-Block-Behandlung); `Value` fehlt/leer → **kein**
      Name-Token, **kein** Generator-Fehler (rgspice-Fehler
      downstream).
    - `Prefix` = `J` → **J-Zeile**: `J<InstName>` + Knoten + `Value`
      (falls nicht leer) als Modell-Token (rgspice R8, JFET).
      Divergenz zu LTspice (User-Entscheidung 2026-12-05): das
      einzige `Prefix J`-Symbol in Korpus und LTspice-Bibliothek ist
      `Misc\jumper` (Litze — LTspice emittiert **keine** Zeile und
      verschaltet beide Pins zu einem Netz; echte JFET-Symbole tragen
      `Prefix JN`/`JP`, die rgspice nicht kennt). Jumper scheitert
      downstream (keine Regression: vorher `InstName` verbatim);
      Netz-Verschaltung (Jumper = Litze) ist ein Follow-up-Kandidat.
    - `Prefix` fehlt/leer/sonstiger Wert → **unverändert**:
      `InstName` verbatim (Standard-Symbole `R`, `C`, `V` … bleiben
      wie vor Task 37).
  - **InstName** aus `attributes['InstName']`; fehlt/leer → Fehler
    `SpiceLine requires an InstName for instance (symbol "<name>")`
    (gleiche Meldung wie der `?`-Fall expliziter Zeilen).
  - **Pin-Reihenfolge**: stabiles Sortieren der Pins nach numerischem
    `SpiceOrder` (Pin-`properties['SpiceOrder']`); hat ein Pin keinen
    gültigen numerischen Wert (fehlend/leer/nicht-numerisch) →
    Fallback auf die Reihenfolge des `.asy`-`pins`-Arrays. (Korpus:
    alle Pins mit Pins tragen `SpiceOrder`.)
  - **Knoten**: Pin-Weltkoordinate → Net-Name (dasselbe `toWorld`-
    Mapping + Union-Find wie das Pin↔Token-Mapping expliziter Zeilen).
  - **Value**: erstes Nicht-Leere (getrimmt) von
    `attributes['Value']`, `asy.properties['Value']`, verbatim als
    letztes Token (kein Prefix, kein Quoting); in **beiden** Quellen
    leer/fehlend → Zeile **ohne** Wert-Token — SPICE-Fehler
    downstream (z. B. in rgspice), **kein** Generator-Fehler.
- **Parameter-only SpiceLines (Task 35)**: erstes Token der gewählten
  `SpiceLine` enthält ein `=` (kein `?`) → reine Parameterliste, kein
  Namenseintrag. Pfad nach Symboltyp:
  - **Block-Symbol** (asy-`SpiceLine` nicht leer und dessen erstes
    Token enthält `=`; z. B. `pot`, `spst`, `capmeter`) → **X-Zeile**:
    `X<InstName>` (Präfix **immer** `X`, auch ohne `Prefix`-Attribut)
    + Knoten in `pinOrder()`-Reihenfolge (wie Synthese) +
    - `Prefix` = `X`: Subcircuit-Name = `Value` (erstes Nicht-Leere
      von Instanz-`Value`-Attribut, `.asy`-`Value`-Eigenschaft,
      getrimmt); fehlt → **kein** Name-Token (SPICE-Fehler
      downstream, **kein** Generator-Fehler). Dann die `SpiceLine`-
      Tokens verbatim (kein `params:`).
    - sonst: Subcircuit-Name = **Symbolname** (`s.name`) +
      `params:`-Klausel = `Value` (falls nicht leer, zuerst) +
      `SpiceLine`-Tokens.
  - **kein Block-Symbol** (asy ohne `SpiceLine` bzw. asy-`SpiceLine`
    namhaft; Parameter nur auf Instanz-Ebene) → **Append**: Synthese
    (`InstName` + Knoten in `pinOrder()`-Reihenfolge + `Value`) +
    `SpiceLine`-Tokens verbatim angehängt (Value nicht dupliziert).
  - `InstName` ist in **beiden** Pfaden Pflicht; fehlt/leer → Fehler
    `SpiceLine requires an InstName for instance (symbol "<name>")`
    (LTspice liefert ohne InstName ein leeres Netlist). webspice
    emittiert **keinen** `.subckt`-Block für Block-Symbole im Generator
    selbst — der Körper kommt aus dem Modell-Store: als `.asc`-
    Simulations-Modelldatei (`lib/sim/` oder gepaart neben dem
    Block-`.asy`) wird er vorab als `.subckt`
    extrahiert (s. „Hierarchie (Block-Symbole)"), sonst muss eine
    `.subckt`-Definition in den Direktiven/Modellen stehen (fehlt sie,
    scheitert die Simulation downstream `simulation: …`, **kein**
    Generator-Fehler).
  - Beispiele (LTspice-Ground-Truth, `XVIIx64.exe -netlist`):
    `XR9 1 2 3 pot params: R=1Meg Val=50`, `XP10 4 5 6 pot params:
    R=2Meg R=1Meg Val=50` (Instanz-`Value` zuerst in `params:`),
    `XC41 9 10 11 12 13 capometer current=1m freq=3Meg C=.5µ Q=.25`
    (`Prefix X`, Name = `Value`), `L4 OUT 0 1m Rser=100` (Append).
- **Konnektivität**: Union-Find über Weltkoordinaten — Wire-Endpunkte,
  FLAG-Positionen, BUSTAP-Positionen und Pin-Weltkoordinaten (Pin lokal
  `(px, py)` → Welt via demselben Orientation-Mapping wie `render.ts`,
  `toWorld` wird aus `render.ts` exportiert; alle Eingaben ganzzahlig ⇒
  **exakte** Koordinaten-Gleichheit, keine Toleranz).
- **Net-Namen**: FLAG-Name (getrimmt): `0` → Referenzknoten `0`;
  sonst ersetzt der geteilte Helper `sanitizeNetName` (export aus
  `netlist.ts`) jedes Zeichen außerhalb von `[A-Za-z0-9_.]` durch
  `_`+Hex-Codepunkt (injektiv, z. B. `+` → `_2b`, `-` → `_2d`,
  `+5V` → `_2b5V`; LTspice behält illegale Zeichen wortwörtlich als
  Netznamen — per `-netlist`-Probe verifiziert —, rgspice erlaubt
  aber nur `[A-Za-z0-9_.]` als Knotennamen, daher Mapping statt
  Entfernen). Leerer getrimmter Name → unbeschriftet. **Flags mit
  gleichem getrimmten Namen sind dasselbe Netz** (LTspice-Verhalten,
  Bugfix 2026-12-06): vor der Benennung werden alle Flag-Positionen
  desselben Namens vereinigt — auch wenn ihre Wire-Strecken physisch
  getrennt sind (mit alter Regel „erster FLAG gewinnt" ergaben mehrere
  `0`-Flags auf unverbundenen Segmenten getrennte Wurzeln, z. B. in
  `Lumex.asc` das Bias-Netz galvanisch isoliert → `.op` konvergierte
  nicht). Ein Namens-Konflikt bleibt nur, wenn **verschiedene**
  Roh-Namen auf denselben sanitisierten Namen mappen (z. B. `A-B` und
  `A_2dB`): dort gewinnt der erste FLAG in AST-Reihenfolge, der
  spätere Root wird auto-numeriert.
  Unbeschriftete Nets erhalten fortlaufend `1`, `2`, … in der Reihenfolge,
  in der sie beim Ausspielen der Bauteil-Zeilen **zuerst** gebraucht
  werden (genommene Namen: `0` und alle FLAG-Namen).
- **`.op`-Synthese**: alle `TEXT` mit `is_command` werden in
  AST-Reihenfolge als SPICE-Anweisungen übernommen (das führende `!`
  wird entfernt). **Nicht-`.op`-Analysen-Direktiven verwirft der
  Generator stillschweigend** (User-Entscheidung 2026-12-05): erster
  Token case-insensitiv `.tran`, `.ac`, `.dc`, `.noise` oder `.tf` →
  Zeile entfällt (rgspice S1 unterstützt nur `.op`; ein durchgelassenes
  `!.tran …` würde mit `unsupported statement '.tran' (not yet
  implemented)` scheitern). **`K`-Zeilen (Gegeninduktivität) gehen
  unverändert durch** (Task 38, weil rgspice R11 fertig): rgspice
  parst/validiert `Kn ind1 ind2 <k>` (k ∈ −1..1, Vorwärts-Refs auf
  deklarierte `L`-Devices erlaubt), stampft aber nicht — für `.op`
  ist K numerisch irrelevant (Induktivitäten sind DC-Kurzslüsse,
  `op.rs`); ein Deck mit und ohne `K`-Zeile liefert identische
  Ergebnisse. Vor Task 38 verworfen der Generator `K`-Zeilen noch
  stillschweigend. Nur die Nicht-`.op`-Analysen-Filterung
  gilt auch für Zeilen eingebetteter Modelldatei-Inhalte
  (gemeinsamer Emit-Pfad). Ist darunter keine `.op`-Anweisung
  (case-insensitiv, erster Token), wird `.op` **angehängt** (der
  Menüpunkt startet explizit eine `.op`-Analyse). Mehrere
  `.op` → rgspice-Fehler (`.op` höchstens einmal).
- **Include-Einbindung** (Bugfix 2026-12-04): Direktiven mit
  `.include`/`.inc`/`.lib` als erstem Token (case-insensitiv) werden
  ersetzt durch den Modelldatei-Inhalt aus `models` (Lookup:
  Dateiname lowercased; ohne Endung → Fallback `.lib`/`.sub`/`.mod`/
  `.cir`; umschließende Anführungszeichen `"`/`'` werden für den
  Lookup entfernt). Der eingebettete Inhalt wird zeilenweise
  weiterverarbeitet (verschachtelte Includes werden rekursiv
  expandiert; jede Datei höchstens **einmal** pro `generateNetlist()`-
  Lauf — ein zweiter Aufruf einer bereits expandierten Datei
  (Zyklus/Duplikat) verwirft die Direktive; leere Zeilen entfallen,
  `*`-Kommentare bleiben verbatim). Kein Treffer oder `models`
  weggelassen → Direktive unverändert ins Netlist (rgspice-Fehler
  `include file not found` downstream, kein Generator-Fehler). Ohne
  `models`-Parameter bleibt das Verhalten vollständig
  rückwärtskompatibel.
- **Subckt-Auflösung aus Modellen** (Bugfix 2026-12-04): Während der
  Bauteil-Zeilen-Erzeugung sammelt der Generator die Subckt-Namen aller
  X-Zeilen: `Prefix X`-Pfad → erstes `Value`-Token (fehlt der Wert,
  gibt es keinen Namen → nichtauflösbar); ohne `Prefix X` → der
  Symbolname, wie geschrieben (X-Zeile nutzt `s.name` wortwörtlich).
  Nach der Direktiven-Phase (Include-Expansion + Kommentar-Stripping)
  werden die in den Direktiven definierten `.subckt`-Namen gesammelt
  (Keyword-Zuordnung case-insensitiv, Name case-sensitiv wortwörtlich —
  gleiche Semantik wie rgspice/Deduplizierung) und je **fehlendem**
  Namen die **erste** Modelldatei aus `models` (Map-Insertions-
  reihenfolge = Import-Reihenfolge) gesucht, deren Inhalt den Namen per
  `.subckt`-Zeile definiert (`*`-/`;`-Kommentarzeilen werden
  übersprungen); der **gesamte** Dateiinhalt wird inline eingebunden
  (jede Zeile durchläuft `emitDirective`: verschachtelte Includes,
  Kommentar-Stripping; `expandedFiles`-Schutz — eine bereits
  eingebundene Datei wird nicht erneut eingebunden). Die Auflösung
  wiederholt sich bis zur Stabilität (neu eingebundene Dateien können
  weitere fehlende Namen definieren). Danach laufen Deduplizierung und
  `.op`-Synthese wie bisher. Kein Treffer oder `models` weggelassen →
  der Name bleibt undefiniert (rgspice-Fehler `unknown subcircuit
  '<name>'` downstream, kein Generator-Fehler, rückwärtskompatibel).
  Hintergrund: die Nutzer-Pläne enthalten keine `.lib`-Direktive (nur
  `!.inc MaxTubes.lib`-Kommentare) — ohne diese Auflösung erreicht die
  importierte Modell-Bibliothek das Netlist nie.
- **Kommentar-Stripping (`;`)** (Bugfix 2026-12-04): Jede
  Direktiven-Zeile verliert alles ab dem ersten `;` **außerhalb** eines
  `"`-Strings — LTspice-Semantik („das Semikolon `;` kann mitten in einer
  Zeile einen Kommentar starten"). Hintergrund: rgspice kennt nur
  `*`-Kommentarzeilen und teilt `;` in `.param`-Zeilen als
  Paare-Separator auf (T1a) — Inline-Kommentare (z. B.
  `.param PRIML=392.5 ; TOTAL PRIMARY L (FROM SPECS).`) führen sonst zu
  `invalid .param line`. Das stripping gilt für Schematic-`TEXT`-Direktiven
  **und** rekursiv für jede Zeile des eingebetteten Modelldatei-Inhalts
  (Bugfix-Präzedenz Include-Einbindung: Fix im Generator, kein
  rgspice-Change). Ein `;` innerhalb Anführungszeichen bleibt erhalten
  (nicht terminiertes `"` schützt den Rest der Zeile); wird die Zeile
  nach dem Stripping leer (reiner Kommentar), entfällt sie. Nebeneffekt:
  `;`-Kommentare auf anderen Direktiven (z. B. `.op ; Hinweis`) werden
  ebenfalls sauber entfernt.
- **Subckt-Deduplizierung** (Bugfix 2026-12-04): Nach dem Einbinden
  verwirft der Generator `.subckt`-Blöcke, deren Name bereits in der
  finalen Direktiven-Liste gesehen wurde — **erste Definition gewinnt**
  — und zwar den kompletten Block von der `.subckt`-Zeile bis zum
  passenden `.ends` (inklusive; verschachtelte Blöcke via Tiefenzähler).
  Keyword-Zuordnung (`.subckt`/`.ends`) ist case-insensitiv (rgspice
  nutzt `eq_ignore_ascii_case`); der Subckt-**Name** selbst wird
  **case-sensitiv** verglichen (rgspice `HashMap` über wortwörtliche
  Namen) und unverändert belassen. Hintergrund: Röhren-Bibliotheken
  (Koren-Tubes-Familie) definieren manchen Subckt (z. B. `ECL802T`)
  doppelt; rgspice lehnt Dubletten ab (`duplicate subcircuit name
  '<name>' (line N)`), altes LTspice (XVII) tolerierte sie
  stillschweigend, neues LTspice (24.x) wirft einen Fehler (umgehbar
  über `.options allow_ambiguous_models`). Das Deduplizieren macht das
  Netlist für rgspice akzeptabel, ohne die zuerst definierte Variante zu
  verlieren.
- **Unauflösbare Symbole** (Name nicht in `symbols` — Lookup exakt,
  dann lowercased mit **Basename-Fallback** (letztes Pfadsegment nach `\`
  oder `/`, Ab Bugfix 2026-12-04; z. B. findet `Misc\\triode` den
  Eintrag `triode`), da die Bibliothekstasten lowercased sind, s.
  „Nutzer-Symbolbibliothek (Web)" —, also Platzhalter-Box):
  Pin-Anzahl unbekannt → Konnektivität nicht
  bestimmbar → Fehler
  `unresolved symbol "<name>" (instance "<InstName>")` (erste
  Instanz in AST-Reihenfolge). **Auflösbare** Symbole **ohne Pins**
  werden ohne Bauteil-Zeile übersprungen.

### Hierarchie (Block-Symbole) (`web/src/sim/block-extract.ts`, purer Kern)
Block-Symbole (asy-`SpiceLine` parameter-only, s. „Netlist-Generator")
referenzieren Subcircuits, deren Körper **nicht** im `.asy` steckt,
sondern als LTspice-**Plan** (`lib/sim/` oder gepaarte `.asc` direkt
neben dem Block-`.asy`, z. B. `lib/sym/pot_log.asc`: zwei
Resistoren `{Ra}`/`{Rb}` + drei `!.param`-Direktiven). Der Import
sammelt solche Dateien verbatim (s. „Modelldateien (Task 32)"). Zur
`.op`-Simulation läuft in `onSimulateOp` **vor** der
Netlist-Erzeugung `extractBlockSubckts(models, symbols)` (asynchron;
purer Kern, WASM-`parse` vom Caller injiziert):

- **Kandidaten-Erkennung**: jeder `models`-Eintrag (Map-Insertions-
  reihenfolge = Import-Reihenfolge) wird als `.asc`-Plan geparst;
  erste Nicht-Leere-Zeile des Rohtexts ist `Version 4` → Plan, sonst
  (Parse-Fehler, fremder Inhalt) → Eintrag bleibt unverändert.
- **Symbol-Lookup**: Basename des Eintrags **ohne** Endung
  (lowercased) wird in der vollständigen Bibliotheks-Symbol-Karte
  (`symbols`) gesucht — z. B. `pot_log.asc` → `pot_log` (das
  `.asy`); kein Treffer → Eintrag bleibt unverändert.
- **Ports**: die Pins des Symbols in `pinOrder()`-Reihenfolge (dasselbe
  stabile `SpiceOrder`-Sortieren wie die Synthese); je Pin wird der
  Name über `properties['PinName']` (Korpus-Key; Fallback: das
  optionale `name`-Feld des `PIN`-Tokens) gelesen und **case-insensitiv
  gegen die gesanitizten Net-Labels des Kind-Plans** (FLAG-Namen via
  `netsFromAst`, d. h. `sanitizeNetName(pinName)` wird verglichen —
  Pin `+` matcht den FLAG-`+`, dessen Name `_2b` ist) gematcht. Pin ohne
  Namen oder ohne passendes Label →
  stabiler englischer Fehler `block subcircuit '<name>' pin <k> has no
  net label '<PinName>'` bzw. `… pin <k> has no name` (das UI rahmt
  ihn ein). Die Ports des `.subckt`-Kopfs = die **gematchten
  gesanitizten FLAG-Namen** (nicht die rohen Pin-Namen — so stimmen
  Körper-Netze und Ports immer überein; rgspice-Knotennamen sind
  case-sensitiv) in `pinOrder()`-Reihenfolge (die X-Zeile nutzt
  dieselbe Reihenfolge → positionelle Bindung).
- **Körper**: `.subckt <name> <ports…>` + alle Bauteil-Zeilen des
  Kind-Plans (dieselben Regeln wie „Netlist-Generator":
  Synthese/explizit/parameter-only; Netze via der geteilten
  Net-Maschine `netsFromAst`) + die Kind-Direktiven (TEXT
  `is_command`, führendes `!` entfernt, `;`-Stripping wie im
  Generator) + `.ends`. Eine `.op`-Direktive des Kind-Plans wird aus
  dem Körper **entfernt** (der äußere Plan hat schon eine);
  `!.param`-Zeilen bleiben als Körper-Formeln **erhalten** (LTspice-
  `!` = Direktive; Bindung über die `params:`-Klausel der X-Zeile).
- **Rekursion**: enthält der Kind-Plan selbst Block-Symbole, werden
  diese mit demselben Mechanismus expandiert; Zyklus → Fehler
  `recursive block '<name>'`.
- **Ergebnis**: der `models`-Map-Eintrag (Key = lowercased Basename
  **mit** `.asc`-Endung) wird durch den extrahierten `.subckt`-Text
  **ersetzt** — die IDB bleibt unberührt (Extraktion pro
  Simulations-Lauf). `generateNetlist` löst den X-Zeilen-Subckt-Namen
  danach wie üblich aus dem Modell-Store auf (s. „Netlist-Generator"
  → **Subckt-Auflösung aus Modellen**).

## Web-Frontend (MVP)
Sprachkonvention: Code (Kommentare, Testbeschreibungen, Fehlermeldungen)
ist Englisch; diese Doku bleibt Deutsch (Task 41).

Stencil v4 + TypeScript in `web/`; Build-Output `web/www/`
(GH-Pages-tauglich, Task 12). `index.html` mountet `<app-root>`, der das
Element `<schematic-viewer>` trägt; das Rendern läuft über die pure Funktion
`renderSchematic(ast, host, symbols?, config?)` (SVG-DOM, testbar ohne
Browser; Theme/Typografie/Toggles aus `render-config.json`, siehe
„Render-Konfiguration" unter „Symbol-Rendering (.asy)").

### Struktur
```
web/
├── package.json  stencil.config.ts  tsconfig.json
├── index.html                          # mountet <app-root>
├── normalize-wasm.cjs                  # WASM-Build → web/wasm/ normalisieren
├── copy-index.cjs                      # index.html → web/www/ kopieren (nach stencil build)
├── wasm/                               # normalisiertes WASM-Paket (committed)
├── splash/                             # Splash-Hero-Bild splash.png (Task 25; 1600×800, 2:1, finales Bild; s. „Start-Erfahrung")
├── webspice-symbols/                   # lokale Import-Quelle (untracked, gitignored; s. „Nutzer-Symbolbibliothek (Web)")
└── src/
    ├── app.tsx                         # <app-root> → <schematic-viewer>
    ├── wasm.ts                         # lazy WASM-Loader (einmalig, gecacht; Task 33: + `simulateOp()`; Task 40: + `simulateOpCollect()`)
    ├── i18n.ts                         # Task 31: i18n (de/en) — Übersetzungs-Diktat, `resolveLanguage()`/`setLanguage()`, Locale-Mapping, Plural-Hilfe, `{key}`-Formatter
    ├── types/ast.ts                    # TS-Interfaces = JSON-Vertrag (Abschnitt „WASM / Web-Export")
    ├── types/sim.ts                    # Task 33: TS-Interfaces `SimulationResult`/`Waveform` = JSON-Vertrag (Abschnitt „Simulation (Task 33)")
    ├── sim/
    │   ├── netlist.ts                  # Task 33: PURE Netlist-Generator (AST + Symbole → SPICE-`.op`-Netlist; Regeln s. „Simulation (Task 33)" → „Netlist-Generator"; geteilte Net-Maschine `netsFromAst`/`emitComponentLines`)
    │   ├── netlist.spec.ts             # Task 33: Unit-Tests (Konnektivität, Net-Benennung, SpiceLine/`?`, `.op`-Synthese, Fehlerfälle; Task 34: SpiceLine-Synthese)
    │   ├── block-extract.ts            # Bugfix 2026-12-05: Block-Symbol-Extraktion (PURE; Plan → `.subckt`-Text; s. „Hierarchie (Block-Symbole)")
    │   └── block-extract.spec.ts       # Bugfix 2026-12-05: Unit-Tests (geparster AST injiziert; s. „Required test cases")
    ├── symbol-library/                 # Task 15: Nutzer-Symbolbibliothek (Verzeichnis/Zip/Archiv → IndexedDB, Task 27: Merge)
    │   ├── idb.ts                      # IndexedDB-Wrapper (DB `webspice-symbols` v2, Stores `symbols`/`models`/`meta`; Task 27: `mergeLibrary()`; Task 32: `models`-Store + v1→v2-Migration)
    │   ├── zip.ts                      # reiner Zip-Reader (EOCD + Central Directory; store + deflate-raw)
    │   ├── symbol-library.ts           # Import-Orchestrierung (Verzeichnis/Zip/Archiv → IDB-Merge; Parse beim Import; Task 32: Modell-Erfassung)
    │   ├── archive.ts                  # JSON-Bibliotheks-Archiv, PURE (Export/Import, Round-trip; Task 32: v2 = Symbole + Modelle, v1-Kompatibel)
    │   ├── symbol-library.spec.ts      # Unit-Tests (synth. Zip-Fixtures, in-memory IDB-Fake, Priorität, Merge; Task 36: `onProgress`)
    │   ├── archive.spec.ts             # Task 27: Unit-Tests (Round-trip, ungültige Einträge, Format/Version)
    │   ├── pin-direction.ts            # Task 36: PURE Pin-Richtung just in time (`pinDirection`/`pinDirections`; keine Speicherung)
    │   ├── pin-direction.spec.ts       # Task 36: Unit-Tests (Richtungen, Diagonalen, keine Linie)
    │   ├── export.ts                   # Task 36: PURE Export-Gruppierung (`symbolCategory`, `groupLibraryForExport` inkl. Modelle-Mapping)
    │   └── export.spec.ts              # Task 36: Unit-Tests (Kategorien, Modelle-Mapping)
    ├── render/
    │   ├── render-config.json          # LTspice-Theme/-Toggles (JSON, Task 10; Default-Config für render.ts)
    │   ├── render.ts                   # PURE: AST → SVG-DOM (Task 27: + `renderSymbolPreview()`)
    │   └── render.spec.ts              # jsdom-Unit-Tests (inkl. `renderSymbolPreview`, Task 27)
    └── components/core/schematic-viewer/
        ├── schematic-viewer.tsx        # Start-Erfahrung: Splash (Hero-Strip, Task 25) + Setup-Wizard (Verzeichnis/Zip) + No-File-Hinweis (löst Task 23/20 ab) + Menüleiste File/Edit/View/Simulation/Help + Simulations-Dialog (Task 33) + Settings-Fenster (Bibliothek, Task 22) + Bibliotheks-Fenster (Task 27), DropZone, Status, Error-Panel, Pan/Zoom (freies Drag, Task 19; 2-Finger-Pinch, Task 21)
        ├── schematic-viewer.css
        ├── schematic-viewer.spec.ts    # Spec-Tests: freies Pan-Start/Ende, 1:1-Pan-Mathematik (Task 17, 19), Pinch (Task 21), Start-Erfahrung: Splash + Wizard + No-File (Task 25, löst 23/20 ab), Menü + Settings (Task 22), Bibliotheks-Fenster + Merge + Archiv (Task 27), Simulation-Menü + Simulations-Dialog + Fehler (Task 33)
        ├── viewport.ts                 # PURE: Pan/Zoom-Viewport-Mathmetik (Task 17, + pinchStep Task 21, + gridRect 2026-11-29, + visibleViewBox Task 30)
        └── viewport.spec.ts            # Unit-Tests: Pan-Delta, Zoom-Anker, Fit (Task 17), pinchStep (Task 21), gridRect (User-Request 2026-11-29), visibleViewBox (Task 30)
```

### Verhalten `<schematic-viewer>`
- **Menüleiste (Task 22, Task 33)** statt Toolbar:
  `File · Edit · View · Simulation · Help`
  über der Canvas (Simulation de „Simulation" / en „Simulate"). Die Dropzone (Canvas als Drop-Ziel) bleibt, die
  sichtbare Dropzone-Hinweiszeile ist entfernt (User-Request 2026-11-28).
  Menütitel und -Einträge erhalten ein **Hover-Highlight** (User-Request);
  die Texte sind **rein weiß** (`#FFFFFF`) — die Titel bereits, seit
  User-Request 2026-11-29 auch die Einträge im geöffneten Panel
  (zuvor UA-Buttonfarbe `black` auf dunklem Grund).
  Öffnen per Klick auf einen Menüpunkt; Schließen per Klick außerhalb
  **oder** Escape — nicht modal, blockiert die Canvas nicht.
  - **File**: „Open…" (verstecktes `<input accept=".asc">`, bestehender
    `onFileChange`/`loadFile`-Pfad), „Open Symbol…" (verstecktes
    `<input accept=".asy">`, bestehender `loadAsyFile`-Pfad), Trennlinie,
    „Bibliothek…" (öffnet das Bibliotheks-Fenster, Task 27),
    „Settings…" (öffnet das Settings-Fenster).
  - **Edit**: Platzhalter (öffnet leer, noch keine Einträge, Task 23+).
  - **View**: „Hinein zoomen", „Heraus zoomen", „1:1",
    „An Fenster anpassen" (ersetzt die alten Zoom-Buttons `+`/`−`/`1:1`/`Fit`).
  - **Simulation** (Task 33): „`.op`-Analyse starten" / en „Run .op
    analysis" — nur **aktiv**, wenn ein Schematic geladen ist
    (sonst `disabled`, Klick ohne Schematic tut nichts); startet
    `generateNetlist()` (s. „Simulation (Task 33)" → „Netlist-Generator")
    → WASM `simulateOpCollect()` (Task 40, rgspice R10) →
    Simulations-Dialog (öffnet beim Lauf-Start, bleibt am Ende mit
    Dauer + „OK" offen; s. „Verhalten `<schematic-viewer>`" →
    „Simulations-Dialog").
  - **Help**: „Info" → kleines Modal-Fenster (Projekt-Info).
  - Alle Menüs-Texte (Titel + Einträge) sind i18n-übergreifbar (Task 31).
- **Sprache / i18n (Task 31)**: Die gesamte UI unterstützt **Deutsch** und
  **Englisch**.
  - **Ermittlung** (`resolveLanguage()` in `i18n.ts`): localStorage
    (`webspice.language`) hat Vorrang, sonst `navigator.language`
    (`en*` → Englisch, sonst Deutsch).
  - **Auswahl**: Neue Settings-Sektion **„Sprache"** mit `<select
    data-language-select>` (Optionen `de`/`en`, Labels „Deutsch"/"English")
    — Auswahl ruft imperatives `applyLanguage()` auf, das alle UI-Texte
    (Menü, Status, Splash, Wizard, Settings, Bibliotheks- & Info-Fenster,
    No-File-Hinweis) auf die neue Sprache setzt und den Wert in
    localStorage persistiert (`setLanguage()`).
  - **Kein `@State`**: Sprache ist ein Feld-Initialisierer
    (`private language = resolveLanguage()`, gesetzt vor dem ersten Render);
    der Wechsel ist imperativ (`applyLanguage()`), da das Re-Render das
    imperativ gerenderte SVG entfernen würde.
  - **Plural**: Englisch `1 symbol` / `n symbols`; Deutsch immer Plural
    `n Symbole` (Hilfsfunktion `pluralSymbol(lang, n)`); Task 32
    analog für Modelle: `pluralModel(lang, n)` — en `1 model`/
    `n models`, de immer `n Modelle`.
  - **Datumsformat**: `toLocaleDateString(localeOf(lang))` mit
    `de-DE` bzw. `en-US` (statt harter `de-DE`), betroffen: Settings-Status
    (`importiert: …`) und Importdaten der Bibliotheks-Liste.
  - **Statuszeile**: zentrale `renderStatus()` bildet den Status aus dem
    aktuellen Zustand (Schematic geladen → vollständiger Parse-Status aus
    gespeichertem `lastFile`, sonst `libraryTail() + resolutionTail()`);
    bei Sprachwechsel wird sie neu gebildet.
- **Dialog-Header (Task 28, geteilt)**: Die Settings-, Bibliotheks-,
  Info- und Wizard-Fenster tragen eine gemeinsame Header-Row
  (`.dialog-header`): Titel links, ✕-Button
  (`<button class="dialog-close-x" aria-label="Schließen">`) rechts — der
  ✕ schließt über denselben Pfad wie der „Schließen"-Button im Footer
  (der bleibt erhalten). Die Header-Row ist der **Drag-Griff**
  (`cursor:grab`, `touch-action:none`): `pointerdown` (primärer Button,
  **nicht** auf dem ✕-Button) startet den Drag, window-level
  `pointermove` verschiebt die Karte per `transform: translate3d(x, y, 0)`
  (Offset je Karte, imperativ, kein `@State`; während des Drags
  `.is-dragging` — Cursor `grabbing`, ✕ `pointer-events:none`),
  `pointerup`/`pointercancel` beendet den Drag (Offset bleibt erhalten,
  ein zweiter Drag setzt davon fort). Die Karte ist an das Overlay
  geklemmt: maximaler Versatz =
  `max(0, (overlay.clientWidth − card.clientWidth) / 2)` (analog Höhe).
  Beim Schließen (alle Pfade) wird der Offset zurückgesetzt → nächste
  Öffnung zentriert. Das **Splash** (Task 25) bleibt **fix zentriert** —
  keine `.dialog-header`, kein ✕, kein Drag.
- **Settings-Fenster (Task 22, Task 27, Task 28, Task 29)**: Modal-Overlay (`.settings-overlay`)
  mit einer Sektion **„Bibliothek"** — Statuszeile
  (`Bibliothek: <source> · <n> Symbole` inkl. Importdatum bzw.
  `keine Symbol-Bibliothek` + Importdatum, wenn vorhanden; Task 32:
  bei importierten Modellen zusätzlich ` · <m> Modelle`), Hinweis-Zeile
  `.settings-note` (Task 27, Task 32): „Der Import ergänzt die
  Bibliothek; Symbole und Modelle mit gleichem Namen werden
  überschrieben" (gleicher Wortlaut wie Wizard Schritt 1), Aktionen (Task 29: **ausschließlich**)
  „Datei importieren…" (klickt das versteckte `<input>` mit
  `accept=".zip,.json"`, `data-import-file-input`; `onImportFileChange`
  routet per Dateiendung: `.zip` → `importFromZip`, `.json` →
  `importFromArchive` (Merge, `archiveSuccess`-Zeile), andere Endungen
  → ignoriert (kein Import, kein Fehler)), „Verzeichnis…" (nur wenn
  `canPickDirectory`; Task 36: wählt das Verzeichnis und öffnet den
  Import-Wizard auf Schritt 2 mit der Quelle — Import +
  Fortschrittsbalken laufen im Wizard, s. „Start-Erfahrung (Task 25)")
  und „Export…" (Task 36: öffnet das **Export-Fenster** mit
  Kategorien, s. „Nutzer-Symbolbibliothek (Web)" → Export;
  **disabled** bei leerer Bibliothek, Task 27, Task 29 umbenannt);
  „Bibliothek
  entfernen" (einziger Full-Reset) steht **abgesetzt** in eigener Row
  `.settings-actions-remove` (Trennlinie + Abstand, Task 29). Daneben eine
  zweite Sektion **„Sprache"** (Task 31): `<select data-language-select>`
  mit den Optionen `de`/`en` (Labels „Deutsch"/"English") — Auswahl ruft
  imperatives `applyLanguage()` auf (alle UI-Texte + localStorage, s.
  „Sprache / i18n (Task 31)"). Schließen über
  ✕ (Header, Task 28), Button **oder** Escape; **Backdrop-Klick schließt nicht**
  (Task-20-Entscheidung).
- **Bibliotheks-Fenster (Task 27, `.library-overlay` /
  `[data-library]`)**: modales Fenster mit denselben Konventionen wie
  das Settings-Fenster (Task 22): Schließen per Escape,
   ✕ (Header, Task 28) +
  „Schließen"-Button; **Backdrop-Klick schließt nicht** (Task-20-
  Entscheidung); A11y `role="dialog"`-Muster wie Settings; Theme laut
  „Theme (Task 26)". Inhalt (oben nach unten): Titel „Bibliothek" +
  Statuszeile (Wortlaut wie die Statusleiste; `<n>` =
  Bibliotheks-Größe), Suchfeld `[data-library-search]`
  (case-insensitive Teilzeichenketten-Match auf den Symbolnamen,
  live-Filter bei `input`), Liste `[data-library-list]` — je Symbol
  eine Zeile `[data-library-row]` (Daten per `data-*`: `name`,
  `source`, `imported`), sortiert nach Name aufsteigend; Zeileninhalt
  = **name**, Source-Label, Importdatum (per `localeOf(lang)`, `de-DE`/`en-US`, gleiches Format wie
  Settings); leere Bibliothek → Platzhalter-Zeile „keine Symbole".
  Zeilen-Klick → Vorschau `[data-library-preview]`: SVG des
  ausgewählten Symbols (neue **pure** Funktion `renderSymbolPreview()`
  in `render.ts`: Geometrie wie das Symbol-Rendering
  (`line`/`rectangle`/`circle`/`arc` + `TEXT`), **ohne Rotierung**,
  viewBox = BBox der Geometrie ± 10 px, ohne Geometrie 100×100).
  Die Liste zeigt den aktuellen IDB-Stand (wird beim Öffnen gelesen —
  dieselbe Quelle, die der Viewer beim App-Start lädt). Öffnen per
  File → „Bibliothek…" und per Settings-Button „Bibliothek
  ansehen…"; im zweiten Fall liegt es **über** dem geöffneten
  Settings-Fenster (`z-index` über `z-30`, wie Settings über dem
  Splash), Settings bleibt darunter geöffnet; Escape-Kette (Task 33
  ergänzt den Simulations-Dialog als oberstes Fenster,
  Task 36 ergänzt das Export-Fenster über Settings):
  Simulation → Export → Bibliothek → Settings → Info → Menüs.
- **Simulations-Dialog (Task 33, `.sim-overlay` /
  `data-sim`; seit 2026-12-07 mit Timer + Dauer, User-Request)**:
  modales Dialog-Fenster nach den Task-28-Konventionen
  (`.dialog-header` + Drag + ✕, Footer, Escape, Theme Task 26;
  `role="dialog"`, A11y-Muster wie Settings; **Backdrop-Klick
  schließt nicht**). Der Simulation-Menü-Punkt startet den `.op`-Lauf
  und öffnet dabei den Dialog im **Running-Zustand** (Busy-Text +
  **Live-Timer** + indeterminate Balken, s. „Ergebnis-Darstellung auf
  dem Plan" → „Simulations-Dialog mit Timer"); **am Ende bleibt der
  Dialog offen** — Dauer-Zeile `[data-sim-duration]` („Dauer: {time}"
  / en „Duration: {time}", i18n `simDuration`) + Footer-Button **„OK"**
  (`[data-sim-ok]`, i18n `simOk`; während des Laufs ausgeblendet).
  Schließen per ✕ / „OK" / Escape; wird der Dialog **während** des
  Laufs geschlossen, bleibt er am Ende zu (kein Wieder-Aufpoppen).
  Titel „.op-Analyse" (en „.op analysis"). Die Karte ist auf
  **`max-height: min(75vh, 100%)`** begrenzt (User-Request
  2026-12-07: 75 % der Viewport-Höhe) — viele Fehlermeldungen sind
  durch `overflow-y: auto` im Dialog scrollbar. **Seit 2026-12-06 ohne
  Ergebnistabelle** (User-Request; s. „Ergebnis-Darstellung auf dem
  Plan"): die Werte stehen am Plan (DATAFLAG-Labels + Hover-Hints);
  bei `warnings.length > 0` zeigt der Dialog zusätzlich die
  Warnungs-Sektion „Warnungen" / en "Warnings"
  (`[data-sim-warnings]`, eine Zeile je Eintrag). **Bei Erfolg** zeigt
  der Body unter der Dauer-Zeile den **Operating-Point-Report**
  (User-Request 2026-12-07 „Ergebnis statt Netlist"; ersetzt die
  frühere Netlist-Box vom gleichen Tag): `section.sim-report` mit
  Überschrift (i18n `simOpPoint`, de/en „Operating Point") und
  `pre[data-sim-report]` — je Welle eine Zeile
  `V(<node>): <Wert> voltage` / `I(<name>): <Wert> device_current`
  (Zahlen- und Reihenfolge-Format s. „Ergebnis-Darstellung auf dem
  Plan" → „Operating-Point-Report im Simulations-Dialog") in einer
  **scrollbaren Box** (`max-height: 30vh`, `overflow: auto`),
  **nicht rot** (Theme-Textfarbe `#ECE5DA`, Monospace, dunkle
  Fläche); gilt auch für Erfolg ohne Warnungen (Hygiene
  2026-12-07: ein früherer Fehler-Block überlebt keinen erfolgreichen
  Lauf mehr). Bei **Fehlern** (Netlist-Generator oder rgspice) zeigt
  der Dialog einen Fehler-Block `[data-sim-error]` (rot,
  Theme-Fehlerfarbe) unter der Dauer-Zeile — **ohne** Report-Box.
  Generator-Fehler (Task 39): Liste **aller** gesammelten
  Generator-Fehler — Überschrift „Netlist-Fehler (N)" / en
  "Netlist errors (N)" (`data-i18n="simNetlistErrors"`, Zähler
  `count`), darunter `ul[data-sim-errors]` mit je einer Zeile
  `[data-sim-error-line]` pro Fehler (AST-Reihenfolge,
  `textContent`). rgspice-Fehler (Task 40, Export
  `simulate_op_collect`, rgspice R10): das Frontend bekommt ein
  JS-Array aller gesammelten rgspice-Meldungen (Deckzeilen-Reihenfolge)
  und listet sie analog auf — Überschrift „Simulations-Fehler (N)" / en
  "Simulation errors (N)" (`data-i18n="simRunErrors"`, Zähler `count`),
  darunter dasselbe `ul[data-sim-errors]`-Muster; jeder Listeneintrag
  beginnt mit `simulation: …`. Ein nicht-Array-Wurf (z. B. ein
  `JSON.parse`-Fehler im Simulations-Pfad) bleibt der einzelne
  Fehler-Block `simulation: …` verbatim. Keine Uncaught-Exception, kein
  separates Fehler-Panel.
- Plan-Labels/Hover-Hints (2026-12-06): DATAFLAG-
  Labels (`???` → Wert) und Netz-Hover-Hints am Plan — Details s.
  „Ergebnis-Darstellung auf dem Plan". (Der separate
  Progress-Spinner `[data-sim-busy]` entfällt seit 2026-12-07 —
  Lauf-Anzeige ist jetzt Teil des Simulations-Dialogs.)
- `.asc` laden per „Open…" (File-Menü) + DropZone; Laden:
  `file.arrayBuffer()` → `Uint8Array` → WASM `parse()` → `JSON.parse`
- `.asy`-Symbolauflösung (Abschnitte „Symbol-Rendering (.asy)" und
  „Nutzer-Symbolbibliothek (Web)"): beim Start wird die
  Nutzer-Symbolbibliothek aus IndexedDB in die `symbols`-Map geladen
  (leere DB → Platzhalter-Boxen, kein Fehlerzustand); eine per
  Filepicker/Drop geladene `.asy` ersetzt den Eintrag mit demselben
  Namen (höchste Priorität, nur diese Session)
- `.json`-Drop (Task 27): Bibliotheks-Archiv-Import (Merge, s.
  „Nutzer-Symbolbibliothek (Web)" → „Export (JSON-Bibliotheks-Archiv)");
  nur die **erste** gedroppte Datei; ungültiges Archiv → Fehler-Panel,
  Bibliothek unverändert
- Statuszeile: Dateiname, Bytes, Parse-Dauer (ms),
  Zählungen wires/flags/bustaps/symbols/texts/graphics, zusätzlich
  Symbol-Auflösung: `<aufgelöst>/<gesamt>`, und am Ende das
  Bibliotheks-Label (`Bibliothek: <source> · <n> Symbole`; Task 32:
  bei importierten Modellen ` · <m> Modelle` zusätzlich, bzw.
  `keine Symbol-Bibliothek`, wenn keine importiert; `<n>` =
  Bibliotheks-Größe, d. h. **alle** gespeicherten Symbole —
  Union aller Importe, Task 27) — als
  **Statusleiste ganz unten** in der Viewer-Fläche (im DOM direkt nach
  der Canvas, wie in Desktop-Anwendungen; User-Request 2026-11-28,
  bisher lag sie direkt unter der Menüleiste)
- Bibliotheks-Verwaltung (Task 15, seit Task 22 im Settings-Fenster,
  s. oben): „Datei importieren…" (`.zip`/`.json`, Task 29),
  „Verzeichnis…" (nur wenn `showDirectoryPicker` existiert) und
  „Export…" (Task 27, JSON-Archiv, Task 29 umbenannt) sowie
  „Bibliothek entfernen" (einziger Full-Reset, abgesetzte Row
  `.settings-actions-remove`, Task 29); **alle** Importe mergen
  (Upsert, Task 27; Task 32: auch Modelle);
  Status nach Import: `Bibliothek: <source> · <n> Symbole`
  (`<n>` = Bibliotheks-Größe; Task 32: ` · <m> Modelle` zusätzlich);
  App-Start: leere DB →
  `keine Symbol-Bibliothek`, sonst das Bibliotheks-Label; Details
  s. Abschnitt „Nutzer-Symbolbibliothek (Web)"
- Fehler-Panel: roter Block mit `String(e)` (geworfener String enthält
  `line N: …`, siehe Fehler-Vertrag in „WASM / Web-Export");
  das zuletzt erfolgreiche Rendering bleibt sichtbar
- `viewBox` = BoundingBox aller Elemente ± 10 px; ohne Elemente =
  SHEET-Größe; ohne SHEET = 100×100; dazu FLAG `0` (Erd-Symbol) +18
  LE unten (Task 10, s. „Geometrie")
- Pan/Zoom: **freies Drag-Pan** mit Maus/Stift/Touch (primäre Button,
  Space-Taste **nicht** nötig — Space-Gating aus Task 17 rückgebaut,
  Task 19): Drag mit Button 0 beginnt einen Pan (Cursor `grab`),
  Pointer-Up beendet ihn; Drag bewegt die Ansicht **1:1 mit der Maus**,
  unabhängig vom Zoom-Faktor und überall auf der Canvas (auch die
  dunklen Ränder, Theme Task 26); nicht-primäre Buttons (1/2) pannen
  nicht (Task 17/19).
  Wheel um den Cursor, Zoom-Aktionen im **View-Menü** („Hinein zoomen"/
   „Heraus zoomen"/„1:1"/„An Fenster anpassen", Task 22 — ersetzt die
   alten Toolbar-Buttons `+`/`−`/`1:1`/`Fit`);
  umgesetzt als `transform: translate(…) scale(k)` auf
  `<g class="viewport">` (k geklemmt auf 0.1 … 50). Die Viewport-
  Mathematik (Pan-Delta, Zoom-Target, Fit/Center) liegt in der puren
  `viewport.ts`-Funktion (s. „Struktur"); Wheel-Zoom hält den
  Cursor-Punkt fix (Invariant `(r−t)/k` über Zoom-Schritte, Task 17).
- **Pinch-Zoom (Touch, Task 21)**: zwei Finger auf der Canvas —
  `k` aus dem **Distanz-Verhältnis** der zwei aktiven Pointer zwischen
  den Gestus-Schritten, Ankerpunkt = **Mittelpunkt** beider Finger;
  eine gleichzeitige Verschiebung des Mittelpunkts **pannt** die
  Ansicht dabei (beide Komponenten in einem Gestus, wie auf
  Standard-Touch-Oberflächen). Ein Finger = freies Pan (Bestand Tasks
  17/19); drei+ Pointer werden ignoriert (kein Abbruch/keine NaN —
  die ersten beiden bleiben der Gestus). `pointerup`/`pointercancel`
  beendet den Pinch; bleibt genau ein Finger, pannet dieser nahtlos
  weiter (neuer Startpunkt, keine Sprünge). `k` wird wie überall auf
  0.1 … 50 geklemmt (`clampK`); der Anker gilt für den *tatsächlich
  geklemmten* Verhältniswert (keine Anker-Drift an der Klemm-Grenze).
  Die pure Funktion `pinchStep(t, k0, prevMid, mid, k1)` in
  `viewport.ts` (s. „Struktur") liefert die neue Translation
  `t' = mid − (k1/k0)·(prevMid − t)` (Invariant: der Content-Punkt
  unter dem alten Mittelpunkt bleibt unter dem neuen). Die Pointer-
  Zustands-Map `pointerId → {x,y}` teilen sich Pan- und Pinch-Pfad;
  `setPointerCapture` pro Finger. Während des Gestus `svg.panning`
  (Cursor `grabbing`) — keine neuen Cursor-Zustände.

### Start-Erfahrung (Task 25): Splash + Setup-Wizard + No-File-Hinweis
- **Trigger (neu, löst Task 23 ab):** Das Splash erscheint **immer** beim
  App-Start (unabhängig davon, ob IndexedDB eine Bibliothek enthält).
  Der **Wizard** öffnet zusätzlich und genau dann, wenn
  `libraryMeta === null` (keine Bibliothek importiert) — liegt **über**
  dem Splash; Task 36: der Wizard ist **zusätzlich auf Abruf** über
  Settings → „Verzeichnis…" erreichbar (Schritt 2, Quelle
  vorausgewählt, s. „Schließen / Reopen" unten) und liegt dann
  **über** dem Einstellungen-Fenster — `z-index:40` (Splash `z-10`,
  Settings `z-30`, Wizard `z-40`).
  Das Task-22-Settings-Fenster wird für den Setup-Pfad **nicht**
  verwendet (bleibt über File → „Settings…" erreichbar; das Splash deckt
  die Menüleiste, Settings ist im Start-Zustand also nicht erreichbar).
- **Splash-Karte** (≈ 5:4, Breite `min(720px,100%)` — bei breitem
  Viewport 720 px, in schmalen Views 100 %, Task 26), zentriert über
  die **gesamte** `.viewer` (inkl. Menüleiste + Statuszeile),
   **fix** (Task 28: keine `.dialog-header`, kein ✕, kein Drag —
   s. „Verhalten" → „Dialog-Header"),
  **dunkles Theme** (Task 26, s. „Theme" unten):
  - **Oberer Bild-Strip** („Hero", `aspect-ratio: 2/1` ≈ die oberen
    60–70%): `splash/splash.png` (1600×800 px, 2:1), `object-fit:cover`,
    im Shadow-DOM relativ gegen die Document-Base aufgelöst
    (`deploy.spec.ts` scannt nur `index.html` — kein Guard-Change). Stil:
    dunkel (nahezu schwarz), Kupfer-/Amber-Schaltungsmotive,
    **kein Text**;
    `onerror`-Fallback: bei Fehlschlag wird der Strip ausgeblendet
    (Karte bleibt mit dem CSS-Flächen-Layout lesbar).
  - **Untere CSS-Fläche** (≈ 40%): App-Name „webspice", Claim
    („LTspice-Schematics im Browser — .asc öffnen, .asy-Symbole
    importieren").
  - Aktionen:
    - **„Schematic öffnen"** — primäre CTA, pfad-identisch zu File→„Open…"
      (verstecktes `.asc`-`<input>` + `onFileChange`/`loadFile`).
    - **„Bibliothek einrichten"** — nur gerendert, wenn `libraryMeta ===
      null` (keine Bibliothek); öffnet/eröffnet den **Wizard** (Reset auf
      Schritt 1) über dem Splash. Wieder-Öffnen nach „Später" möglich.
    - **„Später"** (leise, Karten-Fußzeile) — beendet das gesamte
      Start-Erlebnis (Splash **und** Wizard) — Session-only, **kein**
      IDB-Flag: der Viewer startet im leeren-Bibliotheks-Zustand weiter
      (Status `keine Symbol-Bibliothek`); `ast === null` → der
      No-File-Hinweis wird sichtbar. Beim nächsten App-Start erscheint das
      Splash erneut. Kein Backdrop-Klick, keine Escape-Entbindung; auch
      der Wizard nimmt **nicht** an der Escape-Kette teil.
- **Setup-Wizard** (3 Schritte, imperative Refs / kein `@State`,
  `data-wizard`); Karte im Format **3:2** (aspect-ratio; Breite
  `min(480px, 100%)`, `min-height: 320px`, Footer am Kartenboden;
  Buttons **flach** — 1 px normaler Rand, `border-radius: 6px`,
  keine UA-3D-Optik; User-Request 2026-11-29; Task 28:
   Header-Row `.dialog-header` mit ✕-Button oben rechts — schließt
   per `closeWizard()` wie „Später"/„Fertig" — und Drag über die
   Header-Row, s. „Verhalten" → „Dialog-Header"):
  - **Schritt 1 — Begrüßung/Erklärung:** kurze Beschreibung (welche
    Dateien: `.asy`-Katalog; Verzeichnis oder Zip-Datei; der Import
    **ergänzt** die bestehende Bibliothek (Merge) — Symbole und
    Modelle mit gleichem Namen werden überschrieben, Task 27/32).
    Footer:
    „Später" als **leiser Link**
    (kein Button, wie die Splash-Fußzeile „Später") + primäre CTA
    „Weiter"; linksgruppiert.
  - **Schritt 2 — Quelle wählen:** „Verzeichnis wählen…" (nur wenn
    `canPickDirectory`, `showDirectoryPicker()`; `AbortError` → still,
    Wizard bleibt in Schritt 2) **oder** „Zip-Datei wählen…" (eigener
    versteckter Zip-`<input>` im Wizard, separat vom Settings-Zip-Input;
    `importFromZip(file)`). Auswahl → `wizardSource`
    (`{kind:'dir',handle}`; der Zip-Pfad setzt `wizardSource`
    **nicht** — er räumt eine zuvor gewählte Verzeichnis-Quelle
    wieder auf, damit der Zip-Import den Throbber statt des
    Fortschrittsbalkens zeigt) **sowie** das display-only-Label
    `wizardSourceLabel` (`dir.name` bzw. Zip-`file.name`). Sichtbar als Zeile „Quelle: `<name>`"
    (`data-wizard-source`): **unter den Auswahl-Buttons** (vor der Wahl:
    Platzhalter „Noch keine Quelle gewählt") und als **erste Zeile**
    von Schritt 3 (deckt den Zip-Sofortpfad ab) — Task 26: die
    Quell-Auswahl ist sichtbar. „Import starten"
    erst **aktiv**, wenn `wizardSource !== null`. Footer
    `[Zurück | Import starten]` — „Zurück" als **sekundärer**
    Button (dunkle Fläche + Rand, keine UA-Weißfläche), links
    direkt neben „Import starten" gruppiert.
  - **Schritt 3 — Fortschritt + Ergebnis (Task 26, Task 36:
    Fortschrittsbalken):** „Import läuft…"
    + sichtbarer Fortschritt: **Verzeichnis-Import** → Balken
    `[data-wizard-progress]` mit `done/total` + Prozent (Füllung
    `width: %`; `total` = Anzahl der gefundenen `.asy`-Dateien;
    Callback `onProgress` aus `importFromDirectory()`); **Zip-Import**
    → Throbber `.wizard-throbber` (`data-wizard-throbber`, drei
    pulsierende Punkte, `.is-active`). Beides genau solange
    `wizardStep === 3` **und** noch kein Ergebnis
    (`wizardResult === null`); die erste Zeile ist zugleich die
    Quell-Zeile „Quelle: `<source>`" (deckt auch den Zip-Sofort-
    pfad ab).
    **Erfolg**: „Erfolgreich: `<n>` Symbole aus `<source>`"
    (Task 32: bei importierten Modellen ` · <m> Modelle` zusätzlich)
    + Fußzeile `data-wizard-foot-ok` mit primärem „Fertig"-Button
    (`data-wizard-cta`) — `onWizardDone` schließt **nur den Wizard**
    (`closeWizard()`); das Splash bleibt offen; **kein Auto-Close**
    (die Task-25-`setTimeout` 1,2 s ist entfernt). Statuszeile
    `Bibliothek: <source> · <n> Symbole` (Task 32: ` · <m> Modelle`
    zusätzlich), IDB besetzt,
    „Bibliothek einrichten" ist nun ausgeblendet
    (`syncSetupButton`, `libraryMeta !== null`).
    **Fehler**: rote Zeile `String(err)` im Schritt 3, Footer
    `[Zurück | Später]` (Zurück → Schritt 2, sekundärer Button;
    „Später" als **leiser Link** wie im Splash; linksgruppiert;
    Später = Start-Erlebnis beenden; ohne `data-wizard-cta` —
    bleibt bei laufendem Import klickbar, ist in diesem Zustand
    aber hidden); zusätzlich das **Haupt**-Fehler-Panel — immer
    gesetzt, egal welcher Pfad.
- **Fehlermodell (neu):** `setError` (Haupt-Fehler-Panel) wird **immer**
  gesetzt; auf dem Wizard-Pfad erscheint zusätzlich die Schritt-3-Zeile.
  Die Task-23-`[data-splash-error]`-Zeile (Splash-Fußzeile) ist
  **entfernt** — im neuen Flow ist die Kombination
  „Splash sichtbar + Settings geöffnet" nicht erreichbar.
- **No-File-Hinweis (neu):** Wenn das Start-Erlebnis ohne geladene
  Schematic beendet wurde (oder eine Schematic nicht geladen ist) und
  `ast === null`, zeigt die Canvas zentriert einen Hinweis
  „keine Datei geladen" (`pointer-events:none`) — groß (≈64 px,
  `#ECE5DA`) und sehr viel matter (`opacity: 0.1`);
  User-Request 2026-11-29, zuvor 14 px / `#A29888` bei voller Deckung. `.asc`-Erfolgs-Laden
  blendet ihn aus; ein `.asy`-Laden allein **nicht** (semantisch: keine
  *Schematic* geladen).
- **Schließen / Reopen (Task 26):** „Fertig" (Wizard-Schritt 3)
  schließt **nur den Wizard**, das Splash bleibt offen (gilt
   identisch für den Header-✕, Task 28). Der
  **Settings**-Import-Pfad (Datei: Zip/JSON) schließt bei Erfolg
  weiterhin **alle** Overlays (Splash + Settings). Task 36: wurde der
  Wizard aus Settings → „Verzeichnis…" geöffnet, schließt der
  Abschluss („Fertig"/„Später"/✕) **nur den Wizard** — die
  Einstellungen bleiben **offen** (Statuszeile wird nach dem Import
  aktualisiert); „Später" beendet hier **keine** Start-Erfahrung
  (internes Flag `wizardFromSettings`), der First-Run-Flow bleibt
  unverändert. Kein automatisches Reöffnen nach
  „Bibliothek entfernen" — der Splash wird nicht neu geöffnet;
  „Bibliothek einrichten" ist aber wieder sichtbar/aktiv (d.h.
  `libraryMeta === null` → Button gerendert), da der App-Start der
  einzige Trigger bleibt.
- A11y: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` auf den
  App-Namen (Splash); Wizard entsprechend (eigene A11y-Ref, Titel);
  bei Anzeige erhält die primäre CTA (Splash bzw. „Weiter" im Wizard)
  den Fokus.
- Umsetzung: statische Overlays `.splash-overlay` (`[data-splash]`,
  `[hidden]`, `z-index:10`) und `.wizard-overlay` (`[data-wizard]`,
  `[hidden]`, `z-index:40` (Task 36; zuvor 20 — der Wizard liegt auch
  über dem Settings-Fenster `z-30`)), beide über `.viewer` (`.viewer`
  `position:relative`); imperativ per Refs aus `componentDidLoad`
  umgeschaltet (kein `@State` — ein Re-Render würde imperativ
  gerenderte Inhalte überschreiben). `web/splash/splash.png` wird
  per Stencil-Copy-Regel nach `www/splash/` kopiert (neue `copy`-Eintrag
  in `stencil.config.ts`; `www/` enthält dann `splash/` neben
  `wasm/`/`build/`/`index.html`).

### Theme (Task 26): dunkles Kupfer-/Amber-Theme
- **Scope (User-Request „Alles komplett dunkel"):** ganzes
  `<schematic-viewer>`-Frontend — Menüleiste, Hover, Statuszeile,
  Canvas (dunkle Ränder), No-File-Hinweis, Fehler-Panel, Splash-
  Overlay/-Karte, Wizard, Settings, Info-Fenster; dazu die
  Document-Seite (`web/index.html` Body-Styles) und die
  Canvas-Textfarbe (`render-config.json` `textColor`).
- **Palette** (Kupfer-/Amber-Töne, aus `web/splash/splash.png`
  per Pixel-Histogramm): App-Background (Splash-Overlay, Body)
  `#141210`; Text primär `#ECE5DA`, muted (Claims/Status/Labels)
  `#A29888`; Oberflächen (Karten) `#1E1B17`; Rahmen/Trennungen
  `#332E27`; **primärer Akzent (alle CTAs) `#E18D1A`** mit dunklem
  Button-Text `#1A130B`; Hero-Fallback + Canvas `#12100D`, Canvas-
  Plan-Grid-Pattern `#38220E` (1-px-Linien im
   50-Welt-Einheiten-Raster im SVG-Viewport, folgt dem Plan, s.
  „Hintergrund-Grid (2026-11-29)");
  Menü-/Item-Hover `#2A251E` (ersetzt `#d9e6d9`); deaktivierter CTA
  `#3A352C` (ersetzt `#b9cabc`); Fehler-Zeilen auf dunklem Grund
  `#FF8A80` (leesbar); **Fehler-Panel-Grund bleibt `#C62828`**,
  Panel-Text hell (`#FFD6D6`).
- **Splash-Breite:** `min(720px, 100%)` — bei breiterem Viewport
  720 px, in schmalen Views 100 % (zuvor `min(480px,100%)`);
  Hero-Aspect unverändert 2:1.
- **Menüleistentitel (File/Edit/View/Help):** reines Weiß `#FFFFFF`
  (User-Request 2026-11-29, `.menu-title`; zuvor geerbt vom `.menubar`-
  Text `#ECE5DA`); Menü-Panel-Items, Hover und alle weiteren Texte
  bleiben `#ECE5DA`/`#A29888`.
- **Canvas-Texte:** `render-config.json` → `textColor` `#ECE5DA`
  (heller Text auf dunkler Canvas; zuvor `#000000`); alle anderen
  Config-Werte und das Rendering-Mapping bleiben unverändert —
  s. „Render-Konfiguration".
- Implementiert in `schematic-viewer.css` (alle oben genannten
  Flächen/Buttons/Overlays) — keine neuen Abhängigkeiten, kein
  `any`; `render.ts` bleibt pure.

### Nutzer-Symbolbibliothek (Web, Task 15; Modelle: Task 32)

Die statische Kurzbibliothek ist entfernt (Task 15): Symbole kommen
ausschließlich aus der Nutzer-Symbolbibliothek (IndexedDB) oder einem
Einzel-Upload (Session). Task 32: die Bibliothek hält zusätzlich
**LTspice-Modelldateien** (verbatim, kein SPICE-Parsing; Aufbau s.
`docs/spec/ltspice_model_spcification.md`) — Modell-Import/-Export
nur über Verzeichnis-, Zip- und Archiv-Import, **kein** Einzel-
Model-Upload. Code-Layout: `web/src/symbol-library/`
(s. „Struktur"). Originale LTspice-Symbole (`sym/`) und die lokale
Korpus-Kopie (`web/webspice-symbols/`) werden **nie** im Web-Build
gebündelt (s. „Symbol-Korpora") — Import läuft immer zur Laufzeit.

**Quellen (Import)**
1. **Lokales Verzeichnis** — File System Access API
   `window.showDirectoryPicker()` (Chromium, Secure Context). Nicht
   verfügbar → Settings-Aktion „Verzeichnis…" ausgeblendet (die
   Datei-Import-Aktion ist immer verfügbar). Task 36: die
   Settings-Aktion „Verzeichnis…" startet nicht mehr direkt den Import,
   sondern öffnet den Import-Wizard auf Schritt 2 mit der gewählten
   Quelle (s. „Start-Erfahrung (Task 25)") — der Import läuft dort mit
   Fortschrittsbalken. Alle Einträge rekursiv;
   aufgenommen werden `.asy`-Dateien (Symbole) **sowie**
   Modelldateien (Task 32, s. „Modelldateien (Task 32)").
2. **Zip-Archiv** (`.zip`, Settings „Datei importieren…", Task 29) —
   gleicher Inhalt wie beim Verzeichnis (Symbole **und** Modelle,
   verschachtelte Ordner erlaubt, z. B. ein kompletter LTspice-
   `sym`-Baum). Entpacken **im Browser,
   ohne neue npm-Abhängigkeit** (`zip.ts`): manuelles Parsing von
   `EOCD` + `Central Directory`; Methoden 0 (store) und 8 (deflate)
   via `DecompressionStream('deflate-raw')`.
3. **Einzel-`.asy`-Datei** (bestehender Picker/DropZone) — Session-
   Eintausch, **höchste Priorität**; Semantik unverändert.
4. **JSON-Bibliotheks-Archiv** (`.json`, Task 27, Task 29) — Settings
   „Datei importieren…" (gemeinsamer Zip/JSON-Picker mit
   `accept=".zip,.json"`, Routing per Dateiendung) oder DropZone
   (Canvas, nur die erste Datei); Format s. „Export (JSON-
   Bibliotheks-Archiv)" unten (v2: Symbole + Modelle, v1: nur
   Symbole); Import = Merge (Upsert, s. „Import-Semantik").

**Zip-Grenzen (v1):** klassisches Zip — **kein zip64, keine
Verschlüsselung, keine Data Descriptors**; Einträge mit anderen
Methoden (z. B. BZIP2) werden übersprungen und in `skipped` gezählt.
Fehlendes/ungültiges EOCD → klarer Fehler (Fehler-Panel), keine
Uncaught-Exception.

**Modelldateien (Task 32)**
- LTspice-Modelldateien werden **verbatim** importiert (kein
  SPICE-Parsing; Aufbau/Endungen s. `docs/spec/
  ltspice_model_spcification.md`):
  - `lib/cmp/`-Ordner: `*.dio, *.bjt, *.jft, *.mos, *.res, *.cap,
    *.ind, *.bead`
  - `lib/sub/`-Ordner: `*.sub, *.lib, *.mod, *.cir`
  - **Top-Level** (direkt in der Import-Root, projektlokal neben dem
    `.asc`): die **Union** aus den `lib/cmp/`- und `lib/sub/`-Endungen
    (Modell- **und** Subcircuit-Dateien).
  - `lib/sim/`-Ordner: `*.asc` (**Simulations-Modelldateien**:
    LTspice-Pläne von Block-Symbolen wie `pot_log`; s.
    „Hierarchie (Block-Symbole)"). Verbatim wie die anderen
    Modelldateien erfasst; geparst/expandiert erst zur `.op`-
    Simulation. Top-Level-`.asc` bleibt Plan (kein Modell) —
    **außer** es ist gepaart (nächster Bullet).
  - **Paarungs-Regel (Bugfix 2026-12-05, LTspice-Konvention)**: jede
    `*.asc`, deren lowercaseder Basename (ohne Endung) mit einer
    `*.asy`-Datei **im selben Ordner** übereinstimmt, ist ein
    Simulations-Modell (Abschnitt 4) — unabhängig vom Ordner (z. B.
    `lib/sym/pot_log.asc` + `lib/sym/pot_log.asy`). Das ist
    LTspice's Distributions-Konvention für hierarchische Symbole
    (`.asy` ohne `SYMATTR Prefix` + Plan-`.asc` daneben im
    Symbol-Ordner). Paarung ist **datei-existenzbasiert** (nicht
    parse-basiert): ein defekter `.asy` aktiviert das Paar trotzdem;
    die Extraktion lässt den Eintrag später unverändert, wenn das
    Symbol fehlt. Paarung case-insensitiv (Ordner + Basename).
    Ungepaarte `.asc` bleiben Pläne/ignoriert (z. B. die
    `examples/Educational/`-Pläne oder Jig-Testpläne, deren `.asy`
    in anderen Ordnern liegen).
  Endungs-Matching ist case-insensitiv; **nur** diese Orte
  zählen — Modelldateien in anderen Ordnern (z. B. `lib/dio/`,
  beliebige Sub-Ordner) werden ignoriert, wie auch alles außerhalb
  des Walks.
- Bibliotheks-Key (`StoredModel.name`) = **Basename mit Endung,
  lowercased** (SPICE referenziert Modelldateien per Dateiname,
  z. B. `.include standard.dio`). Kollision (gleicher Key aus
  `lib/cmp/`, `lib/sub/`, Top-Level, `lib/sim/` oder Paarung):
  Walk-Reihenfolge entscheidet — `lib/cmp` (alphabetisch) →
  `lib/sub` (alphabetisch) → Top-Level (alphabetisch) → `lib/sim`
  (alphabetisch) → Paarungs-`.asc` (alphabetisch), **späterer
  Eintrag gewinnt** (wie bei Symbolen).
- `raw` = roher Dateiinhalt unverändert; `source`/`importedAt`
  wie bei Symbolen; Modelle werden **nicht** geparst und nicht
  gerendert (kein eigener UI-Auftritt außer den Zählern).

**Cache (IndexedDB, `idb.ts`)**
- DB `webspice-symbols` (Version 2, Task 32; Upgrade v1 → v2 legt
  den `models`-Store an, vorhandene Symbole bleiben erhalten)
- ObjectStore `symbols`, keyPath `name`; Key = Basename der `.asy`
  (ohne Endung, lowercased):
  `{ name: string, raw: string (`.asy`-Quelltext), symbol: AsySymbol
    (via WASM `parseAsy()` geparst), source: string (Import-Label),
    importedAt: number (epoch ms) }` — beim Laden wird das
    geparste `symbol` direkt verwendet (kein Parse nötig); `raw`
    bleibt für spätere Nutzung;
- ObjectStore `models`, keyPath `name` (Task 32); Key = Basename
  **mit Endung**, lowercased (s. „Modelldateien (Task 32)"):
  `{ name: string, raw: string (Modell-Dateiinhalt, verbatim),
    source: string (Import-Label), importedAt: number (epoch ms) }`
  — kein Parse, `raw` wird beim Export weitergereicht;
- ObjectStore `meta`, Key `meta`:
  `{ source, importedAt, total, parsed, skipped, models,
    schemaVersion: 1 }` — Statistik des **letzten Import-Laufs**
  (Task 27; Task 32: `models` = Anzahl der in dem Lauf
  importierten Modell-Dateien); `total`/`parsed`/`skipped`/`models`
  sind **keine** Bibliotheks-Größen (die Bibliotheks-Größe = Anzahl
  der Einträge im jeweiligen Store).

**Import-Semantik (`symbol-library.ts`, Task 27: Merge, Task 32: Modelle)**
- Import = **Merge (Upsert nach Name)**: eine `readwrite`-Transaction
  über alle ObjectStores — `mergeLibrary(symbols, models, meta)` in
  `idb.ts` schreibt alle neuen Einträge (gleiche Namen überschreiben
  den Bestands-Eintrag **als Ganzes**: Symbole `symbol`/`raw`/
  `source`/`importedAt`, Modelle `raw`/`source`/`importedAt`), alle
  übrigen bleiben erhalten, `meta` wird gesetzt; kein `clear()`
  (Task 15 war „kompletter Ersatz").
- `meta` = Statistik des **letzten Import-Laufs** (`source`,
  `importedAt`, `total`/`parsed`/`skipped`/`models` von genau diesem
  Lauf); `schemaVersion` bleibt `1`. Statusleiste, Settings-Fenster
  und Wizard zeigen `<n> Symbole` = **Bibliotheks-Größe** (Union
  aller gespeicherten Symbole) — bei frischem Import in die leere
  Bibliothek identisch zu `meta.parsed`; **zusätzlich** (Task 32)
  ` · <m> Modelle` (Plural via `pluralModel`, s. „Sprache / i18n
  (Task 31)"), wenn die Bibliothek Modelle hält — betroffen:
  Statuszeile, Settings-Status, Wizard-Erfolgszeile,
  `archiveSuccess`-Zeile, Bibliotheks-Fenster-Statuszeile und
  Export-Status.
- Task 36: `importFromDirectory()` akzeptiert optional
  `onProgress(done, total)` — wird nach jeder geparsten `.asy`
  gerufen (`total` = Anzahl der im Walk gefundenen `.asy`-Dateien);
  der Wizard Schritt 3 zeigt daraus den Fortschrittsbalken (s.
  „Start-Erfahrung (Task 25)").
- „Bibliothek entfernen" = **einziger Full-Reset** (leert **alle**
  ObjectStores: `symbols`, `models`, `meta`).
- Nicht parsebare Dateien/Einträge werden übersprungen und in
  `skipped` gezählt (kein harter Fehler — reale Korpora können
  defekte Dateien enthalten).
- Nach Import: `navigator.storage?.persist?.()` (best-effort).
- App-Start: DB öffnen; `meta` vorhanden → alle `symbols` in die
  `symbols`-Map des Viewers laden (vor erstem Render) + alle
  `models` in den Viewer laden (nur Zähler/Export, kein Rendering)
  + Statuszeile `Bibliothek: <source> · <n> Symbole` (Task 32:
  ` · <m> Modelle` zusätzlich); kein `meta` → Statuszeile
  `keine Symbol-Bibliothek` (eine geladene Schematic zeigt
  Platzhalter-Boxen), kein Fehlerzustand. Zusätzlich das
  Start-Erlebnis (Splash **immer**; Wizard + „Bibliothek einrichten"
  nur ohne importierte Bibliothek — s. Abschnitt „Start-Erfahrung
  (Task 25)").
- Fehler (defektes Zip, I/O, IDB): bestehendes Fehler-Panel
  (`String(err)`); der vorherige Zustand (Bibliothek, letztes
  Rendering) bleibt sichtbar.

**Export (JSON-Bibliotheks-Archiv, Task 27, Task 32: v2 + Modelle)**
- **Format** (selbstbeschreibend, bewusst kein re-paketiertes
  `.asy`; Round-trip-Eigenschaft — das Exportierte lässt sich wieder
  importieren):
  ```json
  { "format": "webspice-library",
    "version": 2,
    "exportedAt": <epoch ms>,
    "symbols": [ { "name", "raw", "symbol", "source", "importedAt" } ],
    "models":  [ { "name", "raw", "source", "importedAt" } ] }
  ```
  `name` = Bibliotheks-Key (lowercase), `raw` = `.asy`-Quelltext
  bzw. Modell-Inhalt (verbatim), `source`/`importedAt` =
  pro-Eintrag-Labels, `symbol` = `AsySymbol`-JSON laut bestehendem
  WASM-Vertrag (dort **keine** Änderung). **Version 2** (Task 32):
  neue `models`-Liste (fehlende/leere Liste = keine Modelle).
  **Version 1** (Task 27, ohne `models`) bleibt beim Import lesbar
  — wird als modell-leere Bibliothek importiert (Rückwärts-
  kompatibilität).
- **Implementierung**: pure Funktionen in `archive.ts` (s.
  „Struktur"): `libraryToArchive(symbols, models, exportedAt)` →
  JSON-String (Version 2); `archiveToLibrary(json)` →
  `{symbols, models, skipped}` — validiert `format`/`version`
  (akzeptiert **1 und 2**)/Einträge; ungültige **Einträge** (z. B.
  `symbol` kein Objekt, `name` leer; bei Modellen `name`/`raw`
  ungültig) werden übersprungen und in `skipped` gezählt (kein
  Wurf); falsches `format`, `version` ≠ 1/2 oder 0 gültige Einträge
  insgesamt (Symbole **und** Modelle) → klarer, abfängbarer `Error`
  (bestehendes Fehler-Panel, Bibliothek unverändert). Ein Archiv mit
  0 Symbolen aber ≥ 1 gültigem Modell ist ein **gültiger** Import.
- **Export (Task 36: Export-Fenster mit Kategorien)**:
  Settings-Button „Export…" (Task 27, Task 29 umbenannt; **disabled**
  nur bei 0 Symbolen **und** 0 Modellen, Task 32) öffnet statt des
  direkten Downloads das **Export-Fenster** `.export-overlay` /
  `[data-export]` (Task-28-Konventionen: `.dialog-header` + ✕ +
  Drag, Footer, Escape, Theme; **Backdrop-Klick schließt nicht**;
  `role="dialog"`-A11y-Muster wie Settings; liegt **über** dem
  Einstellungen-Fenster, `z-index:40`; Escape-Kette s. „Verhalten" →
  Bibliotheks-Fenster). Inhalt: je **Kategorie** eine Zeile
  (Checkbox, **default angekreuzt** + Label + Zähler `N Symbole ·
  M Modelle`):
  - **Kategorie** = die ersten **drei Buchstaben** (a–z) des
    **kleingeschriebenen** Symbolnamens; Ziffern und Sonderzeichen
    werden **übersprungen** (nicht gezählt): `resistor` → `res`
    (Anzeige `RES`), `1n4148` → `n`, `ad823` → `ad`, `x` → `x`;
    0 Buchstaben → eigene Gruppe mit Fallback-Label „Sonstige".
  - **Modelle-Mapping**: ein Modell gehört in die Kategorie des
    Symbols, dessen `properties['SpiceModel']` (kleingeschrieben,
    bei Pfad nur Basisname) dem Modellnamen entspricht (Match auf
    den Modell-Key, mit oder ohne Endung); referenzieren mehrere
    Kategorien dasselbe Modell → **alphabetisch erste** Kategorie;
    unzugeordnete Modelle → eigene Gruppe „Modelle".
  Footer: **„Exportieren"** (deaktiviert, wenn keine Kategorie
  angekreuzt) + „Schließen". „Exportieren" → `libraryToArchive()`
  (nur ausgewählte Kategorien: deren Symbole + Modelle) → `Blob` +
  `URL.createObjectURL` + `a[download]`; Dateiname-Vorschlag
  `webspice-bibliothek-v2.json`; Export-Status
  `Bibliothek exportiert (N Symbole · M Modelle)` (Modell-Zähler nur
  bei M > 0). Das **Archivformat ändert sich nicht** — Kategorien
  sind reine UI-Auswahl. Pure Logik in `export.ts`
  (`symbolCategory(name)`, `groupLibraryForExport(symbols, models)`);
  i18n de/en (Titel, Buttons, „Modelle"/„Sonstige", Fortschritt).
- **Import**: Settings-Button „Datei importieren…" (verstecktes
  `<input accept=".zip,.json">`, Task 29; `.json`-Zweig via
  `onImportFileChange`) oder DropZone (`.json`-Zweig, nur die erste
  Datei) → Merge-Import (Upsert, s. „Import-Semantik"); Erfolgs-Status
  `Erfolgreich: N Symbole aus <Dateiname>` (N = gültige
  Symbol-Einträge des Archivs; Task 32: ` · M Modelle` zusätzlich
  bei M > 0), Statuszeile zeigt die neue Bibliotheks-Größe.
- **Round-trip**: exportiertes v2-Archiv lässt sich nach „Bibliothek
  entfernen" wieder importieren (identische Bibliothek inkl.
  Modelle); v1-Archiv-Import bleibt möglich (ohne Modelle) —
  getestet (s. „Required test cases") + GUI-Evidenz (s. „Evidence").

### AST → SVG-Mapping
| AST-Element | SVG |
|---|---|
| `wire` | `<line>` stroke `wireColor`, `stroke-width` = `penThickness` |
| `flag` | Name `0` → Erd-Symbol (vertikale Stange + drei abnehmende Balken) in `symbolColor`, `penThickness`; sonst **Netlabel**: `<text>` mit Net-Name in `netlabelColor`, Schrift laut „Render-Konfiguration" |
| `bustap` | `<rect>` 4×4 gefüllt `pinColor` |
| `text` | `<text>` bei (x,y); `font-family`/`-weight`/`-size` aus der Config; `.asc`-`TEXT`: `font-size` = `fontSize·size/3` (1 Dezimale; size 4 klar größer, size 2 klar kleiner als Bauteil-Labels); Fill `textColor`; `align` (`Left`/`Center`/`Right`) → `text-anchor` (`start`/`middle`/`end`); **Gewicht (Task 11):** `.asc`-`TEXT` bold laut Config, `.asy`-`TEXT` non-bold; **Prefix-Strip (Task 11):** `.asc`-`TEXT` mit führendem `;`/`!` → erstes Zeichen wird bei der Anzeige gestrippt (AST/`is_command` unverändert) |
| `line` (Graphic) | `<line>` stroke `symbolColor`; `Bold` → `stroke-width: penThickness·2`, `Dashed` → `stroke-dasharray:6 3`, `Dotted` → `stroke-dasharray:2 2`, `Normal`/unbekannt → `penThickness` |
| `rectangle` | `<rect x=min(x1,x2) y=min(y1,y2) w=\|x2-x1\| h=\|y2-y1\|>`, ohne Füllung |
| `circle` | `<ellipse cx=(x1+x2)/2 cy=(y1+y2)/2 rx=\|x2-x1\|/2 ry=\|y2-y1\|/2>` |
| `arc` | `<path>` = `M x3' y3' A rx ry 0 <large> <sweep> x4' y4'` — Bogen der BBox-Ellipse: Mitte = Box-Mitte, `rx = |x2−x1|/2`, `ry = |y2−y1|/2`; Start/Endpunkt = Punkt auf der Ellipse in Vektorrichtung `(x3,y3)` bzw. `(x4,y4)` (nur die Richtung zählt); `sweep = 0` (CCW, Screen), `large` = gezeichneter Winkelbereich > 180° — beide aus den Daten berechnet (s. „Auflösung & Rendering (Web)" → ARC (Task 18)); Null-Breite/-Höhe der BBox → Gerade `M x3 y3 L x4 y4` |
| `symbol` (aufgelöst) | `<g translate(x,y) [Orientation-Transform]>` mit dem Transform laut „Geometrie"-Punkt unter „Auflösung & Rendering (Web)" + Geometrie der auflösenden `.asy`: Primitive wie `line`/`rectangle`/`circle`/`arc` (Style `Bold` = `Wide` → `penThickness·2`), stroke `symbolColor`; keine Pin-Punkte; `.asy`-`TEXT` wie `text` (Anchor-Mapping, **upright**, `textColor`); Labels laut Bullet „**Labels via WINDOW-Slots (Task 11)**“ (Slot 0/3/39, `.asy`-Fallback, Skip-Regeln, Window-Justification, SpiceLine non-bold) — **upright** |
| `symbol` (Fallback) | Placeholder: `<g translate(x,y) [Orientation-Transform]>` mit `<rect 32×14>` zentriert, Rahmen `symbolColor`; Label = `InstName` (aus `attributes`), sonst `Value`, sonst `?` — **upright**; Orientation-Transform laut „Geometrie"-Punkt — nur wenn keine `.asy` auflösbar |
| `grid-points` (Task 11) | gefüllte `gridPointSize`×`gridPointSize`-Quadrate (Default 6) in `gridPointColor` **nur an echten Junctions** (> 2 Verbindungsenden am exakten Punkt: Wire-Enden + aufgelöste Pin-World-Enden) — wenn `showGridPoints` |
| `unconnected-pins` (Task 11) | gefüllte Kreise (Radius 2) `unconnectedPinColor` an Pin-Endpunkten (Weltkoordinaten) ohne Wire-Endpunkt ≤ 1 LE — wenn `markUnconnectedPins` |

### Build / Run (npm, aus `web/`)
| Script | Wirkung |
|---|---|
| `npm run build-wasm` | `wasm-pack build --target web --release` + `normalize-wasm.cjs` → `web/wasm/{wasm.js,wasm_bg.wasm,wasm.d.ts}` |
| `npm run build` | `build-wasm` + `stencil build` + `copy-index.cjs` → Output `web/www/` (inkl. `index.html`, `build/`, `wasm/`, `splash/` — **keine** .asy-Dateien und kein Symbolverzeichnis, Task 15; s. „Symbol-Korpora") |
| `npm run dev` | `build` + `serve -l 8080 www` |
| `npm run serve` | statischer Server `serve -l 8080 www` |
| `npm run test` | `stencil test --spec` (Unit-Tests für `render.ts`, `symbol-library/`, `deploy`) |

Rebuild-Skript (außerhalb von npm): `web/build.ps1` (Windows) bzw.
`web/build.sh` (bash) — idempotent, in einem Aufruf `npm run build`
(build-wasm + stencil build + index-Kopie) **und** erzeugen danach
`web/www/.nojekyll`; Details: Sektion „Deployment".

### Deployment (GitHub Pages, Task 12)

Veröffentlichung des Build-Outputs `web/www/` über GitHub Pages
("Deploy from branch") — ohne CI (CI-Punkt liegt im Backlog, s. Tasklog).

- **Branch `gh-pages`**: Inhalt = Inhalte von `web/www/` im **Branch-Root**
  (via `git subtree push`). Begründung: Pages' Branch-Deployment liefert nur
  `/ (root)` oder `/docs` eines Branches — `web/www/` liegt dagegen auf
  `main` unter `web/www/` und `/docs` ist belegt (Format-Spezifikationen),
  daher eigener Branch mit dem Build-Output als Root.
- **Publish-Reihenfolge**: (1) Rebuild via `web/build.ps1`/`web/build.sh`,
  (2) Commit von `web/www/` auf `main`, (3) User pusht:
  `git subtree push --prefix web/www origin gh-pages`
  (der Agent committet/pusht nicht, AGENTS.md §Git and files),
  (4) einmalig in GitHub: Settings → Pages → Source = "Deploy from
  branch", Branch `gh-pages`, Ordner `/ (root)`.
- **`.nojekyll`**: muss **vom Build-Skript** in `web/www/.nojekyll` erzeugt
  werden (nicht von Hand), weil `stencil build` `www/` neu schreibt
  (sonst würde Jekyll `.wasm`/Punkte-Dateien filtern).
- **Relative-Path-Audit**: die Site läuft unter `/<user>/<repo>/`,
  daher sind nur **relative** Ressourcen-Referenzen erlaubt:
  - `web/index.html`: `src="./build/ascviewer.esm.js"` (kein `/build/…`),
  - Stencil-ESM-Bundle: relative `./p-…`-Imports, `resourcesUrl` aus
    `import.meta.url` (Bundle intern, keine Änderung nötig),
  - WASM (`web/src/wasm.ts`): relativ zu `document.baseURI` aufgelöst,
  - CSS: keine absoluten `url()`/Fonts.
  Guard-Test: `web/src/deploy.spec.ts` (assertet, dass `index.html`
  keine absoluten `src="/…"`, `href="/…"`, `url(/…)`-Referenzen trägt).
- **Git**: `web/.gitignore` ignoriert `www/` nicht mehr (Build-Output wird
  committed; erzeugt nur über das Build-Skript); Root-`.gitignore`: `target/`.
- **Acceptance**: öffentliche URL `https://<user>.github.io/<repo>/` lädt
  ohne Konsolen-Fehler; `wasm/wasm_bg.wasm` wird nicht mit 404 ausgeliefert;
  eine `.asc`-Fixture lädt und rendert; Screenshot der Live-Seite →
  "Evidence (GUI-Abnahme)".

### Evidence (GUI-Abnahme)
- `web/screenshots/mvp-success.png` — gültige Fixture: Wires/Flags/Texte/
  Graphics + Symbol-Boxen sichtbar
- `web/screenshots/mvp-error.png` — Fehler-Fixture: Error-Panel mit
  Zeilennummer, letztes Rendering bleibt sichtbar
- `web/screenshots/symbols-asy.png` — Task 09: `jtk3.asc` mit Kurzbibliothek:
  R/C/D/… zeichnen echte `.asy`-Geometrie (Statuszeile „Symbole: 188/192");
  fehlende Entries (`fuse`, `L7809`) bleiben Platzhalter-Boxen
- `web/screenshots/symbols-asy-fixed.png` — Bugfix 2026-11-13:
  gespiegelte Symbole (R11/R13 `M0`, C10 `M180`) sitzen exakt in den
  Wire-Lücken (vorher zu weit rechts/unten)
- `web/screenshots/ltspice-look.png` — Task 10: `jtk3.asc` +
  Kurz-Bibliothek im LTspice-Look gegen den Referenz-Screenshot:
  TREBLE/BASS/VOLUME/MID (R180/M180) **upright** lesbar, blaue
  Wires/Netlabels/Erd-Symbol, Knotenpunkte (Grid-Punkte),
  Marker an unverdrahteten Pins, Tahoma bold in
  `render-config.json`-Größen
- `web/screenshots/ltspice-fidelity.png` — Task 11: `jtk3.asc` Tonstack
  LTspice-treu — `InstName`/`Value`/`SpiceLine` an Window-Slot-Position
  (Slot 0/3/39) mit Window-Justification, nur Junction-Punkte (keine
  48-LE-Mittelpunkte), US-Zickzack-Resistor, runde Unverdrahtet-Pin-Marker,
  `SpiceLine`+`.asy`-TEXT non-bold vs. bold `InstName`/`Value`
- `web/screenshots/ltspice-fidelity.png` (Abgleich-Detaille, jtk3.asc):
  `VTop`-Label mittig über Anker / `VBottom`-Label mittig unter Anker
  (Task 14-Baseline), (R24: `R24`/`100k` beide x-zentriert), `res` als
  europäisches Rechteck (Standard-Bibliothek = `sym/`-Originale; `current`
  ergänzt), Junction-Punkte nur bei > 2 Verbindungsenden
  (2-Draht-Ecke ohne Punkt), V3b Value (`WINDOW … Invisible`) fehlt,
  keine Pin-Punkte
- `web/screenshots/ltspice-fidelity2.png` — Task 14 (LTspice-Abgleich 2,
  jtk3.asc D1/D2/C30): schwarze InstName/Value + `.asc`-TEXT
  (Default `fontSize` 10, size 4 → 13.3), C30/D1 right-aligned
  (rechter Textrand am Anker), D2-Label horizontal, Junction-Quadrate
  `6`×`6`, kein Text-Auswahl beim Pan/Zoom (`user-select: none`)
- `web/screenshots/ltspice-fidelity2-r24.png` — Task 14, R24-Detail
  (jtk3.asc): `R24`/`100k` horizontal und schwarz am rotierten (R90)
  EU-Rechteck-Resistor (Gegenrotation der Window-Labels), `.asc`-TEXT
  (`TREBLE`/`BASS`) schwarz vs. Netlabel (`CHAN-C`) in netlabelColor
- `web/screenshots/gh-pages-local-subpath.png` — Task 12, lokaler Subpfad-Check
  (`web/` als Server-Root, App unter `/www/`, wie auf GitHub Pages):
  `jtk3.asc` gerendert (Status `… symbols: 192 … Symbole: 188/192`,
  619 Wires/42 Flags), alle 27 Ressourcen (Bundle, `wasm_bg.wasm`,
  18× `.asy`, `.nojekyll`) mit 200, keine Konsolenfehler
- `web/screenshots/gh-pages-live.png` — Task 12, Live-Abnahme
  (https://simonbethke.github.io/webspice/): `jtk3.asc` gerendert
  (Status `… symbols: 192 … Symbole: 188/192`), alle 26 Requests mit 200
  (Bundle, `wasm.js`, 18× `.asy`), keine Konsolenfehler
- `web/screenshots/gh-pages-live-2026-11-28.png` — Live-Abnahme nach Re-Publish (2026-11-28,
  Tasks 15–20 auf https://simonbethke.github.io/webspice/): Start mit leerer
  IDB → zentriertes Task-20-Prompt „Keine Symbol-Bibliothek geladen" mit
  „Verzeichnis öffnen" (primär), „Zip bereitstellen", „Später"; Statuszeile
  `keine Symbol-Bibliothek`; Toolbar `.asc`/`.asy` + „Verzeichnis…"; keine
  Konsolenfehler; Hinweis: kurz nach dem subtree-Push lief noch ein
  CDN-Cache-Altzustand (404 auf alten Chunk-Namen), nach Cache-Propagation
  voll funktionsfähig
- `web/screenshots/task15-01-keine-bibliothek.png` — Task 15 (lokale
  Symbolbibliothek, frisches Browser-Profil/leere IDB): `jtk3.asc` ohne
  Bibliothek → alle 192 Symbole als Platzhalter-Boxen, Statuszeile
  `… Symbole: 0/192 · keine Symbol-Bibliothek`; Toolbar mit „Verzeichnis…",
  „Zip…", „Bibliothek entfernen"; kein Fehlerzustand
- `web/screenshots/task15-02-zip-import-192.png` — Task 15: nach Zip-Import
  des lokalen Korpus (`web/webspice-symbols/`, 65 `.asy`, inkl. generischer
  `fuse`/`L7809`/`triode`/`EuropeanPolcap`/`EuropeanResistor`) — `jtk3.asc`
  vollständig aufgelöst: `Bibliothek: symbols.zip · 65 Symbole · Symbole:
  192/192`, Schematic mit echter `.asy`-Geometrie (LTspice-Look)
- `web/screenshots/task15-03-reload-persistenz.png` — Task 15: Reload —
  die Bibliothek kommt aus IndexedDB (kein Neu-Import nötig), App-Start-
  Statuszeile zeigt bereits `Bibliothek: symbols.zip · 65 Symbole`
- `web/screenshots/task15-04-reload-192.png` — Task 15: `jtk3.asc` erneut
  geladen nach Reload → `… Symbole: 192/192 · Bibliothek: symbols.zip · 65
  Symbole` (Persistenz der Auflösung über Reload)
- `web/screenshots/task17-pan-1to1.png` — Task 17 (Space-Pan 1:1 + stabiler
  Zoom-Anker): `resistor-bridge.asc` im Default-Rendering (k=1, Cursor
  `default`); Verhalten im Browser verifiziert: 100 px Drag = 100 px
  Inhaltsweg bei k=0.8/1/1.5625 (auch Start in weißem Rand), Cursor-Folge
  `default` → `grab` (Space) → `grabbing` (Drag), Touch-Pan ohne Space,
  Wheel-Zoom mit exakt fixem Cursor-Anker (Drift ≤ 8,5·10⁻¹⁴ bei echten
  (ganzzahligen) Cursor-Koordinaten, zwei Cursor-Positionen, rein/runt),
  Clamp k auf 0.1 … 50

- `web/screenshots/task18-01-led-arcs.png` — Task 18 (`.asy`-ARC-Treue,
  Redo 2026-11-27, BBox-Ellipsen-Modell): `LED1` (LED, R0) im Zoom —
  Lichtpfeile als **4 Ellipsenbogen** (`rx = ry = 8`, 153,43°, `large=0`)
  + Diode; gegen `ref-led2.png` pixelgenau abgeglichen
- `web/screenshots/task18-02-coil-led-arcs.png` — Task 18 (Redo): `L1`
  (ind, **3 Majorbögen** 270°/225°/225°, `large=1`, `sweep=0`) + `LED2`
  (LED, M0 — Spiegelung) im Zoom; gegen `ref-ind.png` pixelgenau
  abgeglichen; beide ARC-Sets exakt wie im LTspice-Referenzpaar

- `web/screenshots/task19-pan-freidrag.png` — Task 19 (Space-Gating
  rückgebaut): geladenes Schematic, Canvas-Cursor `grab` **ohne**
  gehaltene Space-Taste; Drag-Verhalten (Cursor `grabbing`, 1:1-
  Inhaltsweg) im Browser verifiziert

- `web/screenshots/task20-prompt-start.png` — Task 20 (Start-Prompt):
  leere IndexedDB nach reload → zentriertes Dialog-Fenster
  „Keine Symbol-Bibliothek geladen" über der Canvas, Buttons
  „Verzeichnis öffnen" + „Zip bereitstellen", kleiner „Später"-
  Link unten; Statuszeile `keine Symbol-Bibliothek`
- `web/screenshots/task20-prompt-skip.png` — Task 20: nach Klick auf
  „Später" ist der Dialog ausgeblendet, Viewer im leeren-
  Bibliotheks-Zustand (Toolbar + Status `keine Symbol-Bibliothek`)
- `web/screenshots/task21-pinch-zoom.png` — Task 21 (Pinch-Zoom):
  geladenes Schematic per synthetischer 2-Finger-Pinch-Sequenz
  (dispatchte Touch-Pointer-Events) gezoomt; transform auf
  `<g class="viewport">` spiegelt das Distanz-Verhältnis
  (100→200 ⇒ k ×2), Anker = Mittelpunkt beider Finger
- `web/screenshots/task22-01-menubar.png` — Task 22: Menüleiste
  `File · Edit · View · Help` geschlossen, Hover-Highlight auf Menütitel;
  Hinweiszeile weg, Canvas füllt, Statusleiste ganz unten; Toolbar
  (`Filepicker`+Bibliothek-Buttons+Zoom-Gruppe) weg
- `web/screenshots/task22-02-file-menu.png` — Task 22: „File" eröffnet
  das File-Menü mit „Open…", „Open Symbol…", Trennlinie, „Settings…"
- `web/screenshots/task22-03-settings.png` — Task 22: Settings-Fenster
  (`.settings-overlay`) mit „Bibliothek"-Sektion — Statuszeile
  (`Bibliothek: <source> · <n> Symbole` inkl. Importdatum) + Aktionen
  „Verzeichnis…" (falls `canPickDirectory`), „Zip…",
  „Bibliothek entfernen" (überholt durch Task 29)
- `web/screenshots/task22-04-view-menu.png` — Task 22: „View" eröffnet
  das View-Menü („Hinein zoomen", „Heraus zoomen", „1:1",
  „An Fenster anpassen")
- `web/screenshots/task23-01-splash.png` — Task 23 (Splash-Screen):
  leere IndexedDB nach reload → Splash über die gesamte `.viewer`
  (inkl. Menüleiste + Statuszeile): getönter Weiß-Hintergrund + weiche
  Karte mit App-Name „webspice", Claim und Inline-SVG-Logo; Aktionen
  „Bibliothek einrichten" (primär), „Schematic öffnen", leises „Später"
  in der Fußzeile; Statuszeile `keine Symbol-Bibliothek`
- `web/screenshots/task23-02-splash-settings.png` — Task 23:
  „Bibliothek einrichten" → Settings-Fenster (Bibliothek-Sektion) liegt
  über dem weiterhin geöffneten Splash (Settings `z-index:30` über
  Splash `z-index:10`), beide Schichten sichtbar
- `web/screenshots/task23-03-splash-error.png` — Task 23:
  fehlgeschlagener Zip-Import („defekte Zip-Datei") → rote Fehler-Zeile
  in der Splash-Karten-Fußzeile neben „Später"; Verhalten bei Fehlimport:
  Splash **und** Settings bleiben offen (dieses festgelegte Verhalten
  ist durch Spec-Test (e) und DOM-Check belegt, s. u.); das
  Settings-Fenster wurde in diesem Screenshot vor der Aufnahme
  geschlossen, damit die Fehler-Zeile nicht verdeckt ist;
  Haupt-Fehler-Panel unverändert
- `web/screenshots/task25-01-splash-wizard.png` — Task 25:
  frische IndexedDB → Splash (Hero-Strip `splash/splash.png` 2:1,
  App-Name, Claim; Aktionen „Schematic öffnen", „Bibliothek einrichten",
  „Später") **und** Setup-Wizard Schritt 1 („Später" + „Weiter")
  gleichzeitig sichtbar; Statuszeile `keine Symbol-Bibliothek`;
  No-File-Hinweis und Error-Panel versteckt
- `web/screenshots/task25-02-wizard-step2.png` — Task 25:
  „Weiter" → Wizard-Schritt 2 mit „Quellen"-Auswahl („Verzeichnis wählen…",
  „Zip-Datei wählen…") + Footer „Zurück" / „Import starten"
  (deaktiviert, solange kein Verzeichnis gewählt); „Zurück" führt zurück
  zu Schritt 1; Splash bleibt offen
- `web/screenshots/task25-03-wizard-zip-error.png` — Task 25:
  Wizard-Schritt 2 → Zip-Datei (defekte Zip) → Schritt 3: Status-Zeile
  leer, rote Fehler-Zeile `Error: defekte Zip-Datei:
  EOCD-Endungs-Record nicht gefunden`, Footer „Zurück" / „Später";
  **Splash und Wizard bleiben offen**, Haupt-Fehler-Panel zeigt denselben
  Text
- `web/screenshots/task25-04-wizard-zip-success.png` — Task 25:
  „Zurück" → Schritt 2 → gültige Zip (2 Symbole) → Schritt 3 Status
  `Erfolgreich: 2 Symbole aus mylib.zip`, Fehler-Zeile + Fehler-Footer
  versteckt; nach 1200 ms schließt sich Wizard **und** Splash gemeinsam:
  No-File-Hinweis `keine Datei geladen` sichtbar, Statuszeile
  `Bibliothek: mylib.zip · 2 Symbole`, IndexedDB: `diode`/`res`
  (source `mylib.zip`) + `meta` `{source, total:2, parsed:2, skipped:0,
  schemaVersion:1}`
- `web/screenshots/task25-05-splash-skip-nofile.png` — Task 25:
  geleerte IndexedDB + reload → neue Splash + Wizard (Schritt 1);
  Splash-„Später" → beide Overlays geschlossen, No-File-Hinweis
  sichtbar, Statuszeile `keine Symbol-Bibliothek`, IndexedDB ohne
  Einträge (0 Symbole, 0 Meta), keine Fehler
- `web/screenshots/task25-06-library-preloaded-splash.png` — Task 25:
  Bibliothek über Settings → „Zip…" neu importiert (Overlays vorher
  geschlossen); nach reload: Splash **sichtbar**, Wizard **versteckt**,
  „Bibliothek einrichten"-Button in der Splash-Karte **versteckt**
  (`libraryMeta !== null`), Statuszeile `Bibliothek: mylib.zip ·
  2 Symbole`
- `web/screenshots/task25-07-schematic-loaded.png` — Task 25:
  Splash offen → `.asc` geladen (gleiche Eingabe wie über
  „Schematic öffnen"; Picker-Wechsel via Spec-Test (h)) →
  Splash + Wizard geschlossen, No-File-Hinweis weg, Schematic gerendert
  (`res`-Symbol aus der importierten Bibliothek: R1/1k, Wires, Flags,
  V1), Statuszeile `resistor-bridge.asc · … · Symbole: 1/1 ·
  Bibliothek: mylib.zip · 2 Symbole`
- `web/screenshots/task26-01-splash-dark.png` — Task 26: dunkles
  Splash (Karte `#1E1B17` auf `#141210`-Overlay, Breite 720 px,
  Kupfer-CTA `#E18D1A`, Hero-Strip), Wizard Schritt 1 dunkel darüber
- `web/screenshots/task26-02-wizard-step2-source.png` — Task 26:
  Wizard-Schritt 2 mit gewählter Quelle — Zeile „Quelle: …"
  (`data-wizard-source`) sichtbar
- `web/screenshots/task26-03-wizard-step3-throbber.png` — Task 26:
  Schritt 3 während des Imports — Throbber (drei pulsierende Punkte,
  `.is-active`) + „Import läuft…", Quell-Zeile oben
- `web/screenshots/task26-04-wizard-success-fertig.png` — Task 26:
  Schritt 3 nach Erfolg — „Erfolgreich: N Symbole aus …" +
  Fußzeile mit „Fertig"-Button (kein Auto-Close)
- `web/screenshots/task26-05-post-fertig.png` — Task 26: nach
  „Fertig" — Wizard geschlossen, **Splash bleibt offen**,
  „Bibliothek einrichten" versteckt, Statuszeile
  `Bibliothek: … · N Symbole`
- `web/screenshots/task26-06-canvas-dark.png` — Task 26: geladene
  `.asc` auf dunkler Canvas (`#12100D`) mit hellem Text
  (`textColor` `#ECE5DA`), blaue Wires/Netlabels
- `web/screenshots/menu-titles-white.png` — (2026-11-29)
  Menüleistentitel File/Edit/View/Help in reinem Weiß `#FFFFFF`
  (computed `rgb(255,255,255)` im echten Browser; übrige Texte
  `#ECE5DA`), dunkle Canvas + Statuszeile `Bibliothek: …`
- `web/screenshots/orange-plan.png` — (2026-11-29) Plan-Farben nach
  User-Request: Wires/Netlabels/Symbole in `#D56802` (zuvor blau
  `#0000C0`), Junction-Quadrate etwas heller `#FC881C` (im echten
  Browser verifiziert: computed stroke/fill-Werte), dunkle Canvas
  `#12100D`
- `web/screenshots/brighter-orange-grid.png` — (2026-11-29)
  Plan-Farben deutlich heller + Hintergrund-Grid (`jtk3.asc`):
  Wires/Netlabels/Symbole `#FFA12E` (computed stroke verifiziert),
  Junction-Quadrate `#FFBE5C` (computed fill verifiziert); neue
  Canvas-Hintergrund-Grid `#38220E` im 10-px-Raster via
  `background-image`/`background-size` an `.canvas` (computed
  Styles verifiziert) auf `#12100D`
- `web/screenshots/grid-follows-plan.png` — (2026-11-29)
   Plan-Grid wandert mit dem Plan (User-Request, `jtk3.asc`): SVG-
   `<pattern>`-Grid (50-Einheiten-Raster, `#38220E`) im Viewport-`<g>` —
   im echten Browser verifiziert: Grid-`<rect>`-Randwerte folgen exakt
   dem Viewport-Transform bei Zoom-/Pan-Schritten (Grid wandert mit),
   Grid deckt den sichtbaren Ausschnitt plus Rand aus; Plan-Farben
   unverändert `#FFA12E`
- `web/screenshots/wizard-flat-ui.png` — (2026-11-29)
   Wizard-Optik (User-Request „Bibliothek einrichten"), Schritt 1:
   Karte 3:2, Footer linksgruppiert am Kartenboden, „Später" als
   leiser Link (unterstrichen, `#A29888`), „Weiter" flach (1 px Rand,
   `border-radius: 6px`)
- `web/screenshots/wizard-flat-schritt2.png` — (2026-11-29)
   Wizard-Schritt 2: „Zurück" als sekundärer Button (dunkle Fläche
   `#1E1B17` + Rand, links direkt vor „Import starten"), „Import
   starten" deaktiviert/matt (noch keine Quelle)
- `web/screenshots/menu-nofile-flat.png` — (2026-11-29)
   Offenes File-Panel mit **reinen weißen** Menü-Einträgen (`#FFFFFF`)
   auf dunklem Panel; großes mattes No-File-Wasserzeichen „keine
   Datei geladen" (64 px, `#ECE5DA`, `opacity: 0.1`)
- `web/screenshots/sym-corpora-ad4695-wlsirw.png` — (2026-11-29)
   Symbol-Korpora-Evidenz (Abschnitt „Symbol-Korpora"):
   `corpus-evidence.zip` (2 Symbole: `AD4695` aus `sym/ADC/` bzw.
   `WL-SIRW` aus `sym/Contrib/Wurth/Optoelectronics/IR+UV-LED/`) per
   Setup-Wizard in die IDB importiert (Settings-Dialog: „Bibliothek:
   corpus-evidence.zip · 2 Symbole · importiert: 29.11.2026");
   `corpus-evidence.asc` (110 B: `SHEET 1 880 680`,
   `SYMBOL AD4695 0 0 R0` + `InstName U1`, `SYMBOL WL-SIRW 600 0 R0`
   + `InstName D`) geöffnet — Statuszeile `corpus-evidence.asc ·
   110 bytes · … symbols: 2, texts: 0, graphics: 0 · Symbole: 2/2 ·
   Bibliothek: corpus-evidence.zip · 2 Symbole`. AD4695: Körper,
   Pins (`#C00000`), `U1`, `AD4695` (Value) und die vollständige
   SpiceLine `OSR=1 SEQ_EN=0 CNV_FREQ_NOISE=0` (Kopf ragt aus der
   linken Körperkante heraus — Window-Position des `.asy`);
   WL-SIRW (`.asy` mit der 4-feldrigen `WINDOW`-Zeile) vollständig
   mit LED-Geometrie, Strahlungsbögen und `D`; keine weiteren Texte
   im Canvas. Framing: Viewport-/Zoom-Zustand (viewBox
   `-175 -308 890 465`, manuell gesetzt = View-Zustand wie per
   User-Handlung), gerenderte Inhalte unverändert.
- `web/screenshots/task27-01-library-window.png` — Task 27
  (Bibliotheks-Fenster): Fenster „Bibliothek" mit Statuszeile,
  Liste mit ≥ 3 Symbolen aus **zwei** Quellen (sortiert, Source- +
  Importdatum je Zeile) und ausgewählter Zeile mit sichtbarer
  SVG-Vorschau in `[data-library-preview]`
- `web/screenshots/task27-02-library-search.png` — Task 27:
  Bibliotheks-Fenster mit gefülltem Suchfeld — Liste auf die
  passenden Zeilen gefiltert
- `web/screenshots/task27-03-settings-actions.png` — Task 27:
  Settings-Fenster, Sektion „Bibliothek" mit den neuen Buttons
  „Bibliothek ansehen…", „Bibliothek exportieren…" (bei leerer
  Bibliothek disabled) und „Archiv importieren…" neben den
  bestehenden Aktionen (überholt durch Task 29)
- `web/screenshots/task27-04-roundtrip.png` — Task 27
  (Round-trip): exportiertes Archiv nach „Bibliothek entfernen"
  wieder importiert → Statuszeile `Bibliothek: … · N Symbole`
  (N = Vorgröße) und identische Liste im Bibliotheks-Fenster
- `web/screenshots/task28-01-settings-dragged.png` — Task 28
  (Dialog-Header: Drag + ✕): Settings-Fenster über den Header
  **aus der Zentrierung gedraggt** (Transform-Versatz sichtbar),
  ✕-Button oben rechts in der Header-Row
- `web/screenshots/task28-02-wizard-dragged.png` — Task 28:
  Wizard-Karte über dem Splash gedraggt, ✕ sichtbar
- `web/screenshots/task28-03-library-dragged.png` — Task 28:
  Bibliotheks-Fenster gedraggt, ✕ sichtbar
- `web/screenshots/task29-01-settings.png` — Task 29: Settings-Fenster,
  Sektion „Bibliothek" aufgeräumt — ausschließlich „Datei
  importieren…", „Verzeichnis…", „Export…" (Export **disabled** bei
  leerer Bibliothek) + abgesetzte „Bibliothek entfernen"-Row
  (Trennlinie); „Bibliothek ansehen…", „Zip…", „Archiv importieren…"
  nicht mehr vorhanden
- `web/screenshots/task30-01-grid-portrait.png` — Task 30:
  Hochkant-Browser (750×1000), `resistor-bridge.asc` geladen —
  Hintergrund-Grid deckt die **gesamte** Canvas-Fläche (auch die
  Letterbox-Bereiche oben/unten; programmatisch verifiziert:
  Screen-BBox der `.plan-grid`-Rect ⊇ Canvas-Element-BBox)

- `web/screenshots/task31-01-german.png` — Task 31: deutsche UI (Auto-Detect
  `de-DE`): Menüleiste `Datei · Bearbeiten · Anzeige · Hilfe`, Splash
  („Schematic öffnen", „Bibliothek einrichten", „Später"), Status
  `keine Symbol-Bibliothek`.
- `web/screenshots/task31-02-english.png` — Task 31: englische UI (Selector
  `en`): Menüleiste `File · Edit · View · Help`, Splash („Open schematic",
  „Set up library", „Later"), Status `no symbol library`.
- `web/screenshots/task31-03-settings-language.png` — Task 31: Settings-Fenster
  mit neuer Sektion „Sprache" (`data-language-select`, Optionen „Deutsch"/
  „English") und Bibliotheks-Sektion.
- `web/screenshots/task32-01-import-models.png` — Task 32: Drop eines
  v2-JSON-Archivs (1 Symbol `diode` + 2 Modelle `standard.dio`/`opamp.sub`,
  verbatim `raw`) auf die Canvas — Statuszeile
  `Erfolgreich: 1 Symbole · 2 Modelle aus task32-evidence-archive.json ·
  Bibliothek: task32-evidence-archive.json · 1 Symbole · 2 Modelle`
- `web/screenshots/task32-02-library-window.png` — Task 32:
  Bibliotheks-Fenster (File → „Bibliothek…"): Status
  `Bibliothek: task32-evidence-archive.json · 1 Symbole · 2 Modelle`,
  `diode`-Eintrag (Quelle `gui-evidence`)
- `web/screenshots/task32-03-export.png` — Task 32: Settings „Export…" —
  Status `Bibliothek exportiert (1 Symbole · 2 Modelle)`, Download
  `webspice-bibliothek-v2.json` (Inhalt geprüft: `version: 2`, Symbol inkl.
  `raw` + AST, beide Modelle verbatim)
- `web/screenshots/task32-04-reimport.png` — Task 32: Re-Import der
  exportierten Datei (Round-trip) — Status `Erfolgreich: 1 Symbole ·
  2 Modelle aus webspice-bibliothek-v2.json · Bibliothek:
  webspice-bibliothek-v2.json · 1 Symbole · 2 Modelle`
- `web/screenshots/task33-01-simulation-menu.png` — Task 33:
  geöffnetes Simulation-Menü (de) mit Eintrag „`.op`-Analyse starten"
  (geladene Referenz-Schaltung V1/R1 im Hintergrund)
- `web/screenshots/task33-02-sim-results.png` — Task 33:
  Simulations-Ergebnisfenster (`.op`-Analyse) der Referenz-Schaltung
  (`V1 1 0 5`, `R1 1 0 1k`): Tabelle mit `v(1)=5.00000`,
  `i(R1)=0.00500000`, `i(V1)=-0.00500000` (rgspice-Referenzwerte;
  `v(0)` = 0)
- `web/screenshots/task33-03-sim-error.png` — Task 33: Fehlerfall im
  Ergebnisfenster — Schaltung **ohne Referenzknoten** (kein FLAG `0`),
  rgspice-Fehler-Block `simulation: circuit has no reference node '0'
  (or 'gnd')` (rot, keine Exception; Generator-Fehler erscheinen
  analog als `Netlist error: …`)
- `web/screenshots/task34-01-sim-synthesized.png` — Task 34:
  Simulations-Ergebnisfenster (`.op`-Analyse) einer Schaltung aus
  Standard-Symbolen **ohne** `SpiceLine` (`voltage` + `res` aus dem
  `sym/`-Korpus, als `task34-lib.zip` importiert; `.asc` mit `V1`
  (`SYMATTR Value DC 5`) und `R1` (`SYMATTR Value 2k`)) — die
  Bauteil-Zeilen (`V1 1 0 DC 5`, `R1 1 0 2k`) werden synthetisiert
  (InstName + Knoten in SpiceOrder-Reihenfolge + Value); Tabelle mit
  `v(1)=5.00000`, `v(0)=0.00000`, `i(V1)=-0.00250000`,
  `i(R1)=0.00250000` (rgspice; 5 V / 2 kΩ = 2,5 mA)
 - `web/screenshots/task35-01-simulation-pot.png` — Task 35:
   Simulations-Ergebnisfenster (`.op`-Analyse) eines pot-Plans
   (Block-Symbol `pot` ohne `Prefix`/`Value`, Instanzen `R9` und `P10`
   mit `Value R=2Meg`; `pot.asy` aus `sym/` als Session-Symbol
   importiert) — **kein** `Netlist-Fehler` (vorher: `SpiceLine has
   fewer node references than pins for instance "…"`); die X-Zeilen
   (`XR9 1 2 3 pot params: R=1Meg Val=50`, `XP10 4 5 6 pot params:
   R=2Meg R=1Meg Val=50`) werden generiert; rgspice-Fehler-Block
   `simulation: unrecognized device 'XR9' (line 1)` (S1-Grenze:
   keine Subcircuits)
  - `web/screenshots/task36-01-wizard-progress-bar.png` — Task 36:
    Wizard Schritt 3 während eines Verzeichnis-Imports (großes
    `sym/`-Korpus) — Fortschrittsbalken mit `done/total` + Prozent
    (Throbber ausgeblendet)
  - `web/screenshots/task36-02-settings-opens-wizard.png` — Task 36:
    Einstellungen → „Verzeichnis…" → Wizard (Schritt 2, Quelle
    vorausgewählt) **über** dem geöffneten Einstellungen-Fenster
  - `web/screenshots/task36-03-export-categories.png` — Task 36:
    Export-Fenster mit Kategorie-Zeilen (Checkboxen default
    angekreuzt, Zähler `N Symbole · M Modelle`) über den
    Einstellungen
  - `web/screenshots/task36-04-export-selected.png` — Task 36:
    Auswahl eingeschränkt (nur eine Kategorie angekreuzt)
- `web/screenshots/task39-01-sim-multi-error.png` — Task 39:
  Fehler-Block des Simulations-Ergebnisfensters mit **zwei**
  Generator-Fehler (de): Schaltung mit zwei unbekannten Symbolen
  (`bogus`/`F1`, `nada`/`F2`, keine Symbol-Bibliothek) →
  Überschrift `Netlist-Fehler (2)` + Liste mit beiden Fehlern in
  AST-Reihenfolge (`unresolved symbol "bogus" (instance "F1")`,
  `unresolved symbol "nada" (instance "F2")`); DOM-verifiziert:
  `[data-sim-error]` mit `ul[data-sim-errors]` und 2×
  `li[data-sim-error-line]`; Hinweis: Screenshot nicht visuell
  prüfbar (kein Bild-Input), Verifikation über DOM-Struktur
- `web/screenshots/task40-01-sim-run-errors.jpeg` — Task 40:
  Simulations-Ergebnisfenster (de) mit rgspice-Mehrfehler-Liste
  (`simulate_op_collect`, rgspice R10): `Lumex.asc` + `libtest.zip`
  → Überschrift `Simulations-Fehler (20)` + Liste **aller** 20
  rgspice-Meldungen in Deckzeilen-Reihenfolge (u. a.
  `unknown subcircuit 'pot_log' (line 4)`, `invalid value '320V'
  (line 31)`, `not a valid device line: 'K1 L1 L2 L5 1' (line 1634)`)
  — vorher fail-fast (`simulate_op`) hätte nur die erste Meldung
  gezeigt; DOM-verifiziert: `[data-sim-error]` mit
  `ul[data-sim-errors]` und 20× `li[data-sim-error-line]`, kein
  `[data-sim-table]`; Hinweis: Screenshot nicht visuell prüfbar
  (kein Bild-Input), Verifikation über DOM-Struktur
- `web/screenshots/no-sheet-frame.png` — 2026-12-04 Bugfix
  (SHEET-Blatt-Rahmen entfernt): `Lumex.asc` geladen — Plan ohne
  überlagerndes Rahmen-Rechteck (vorher: `<rect>` (0,0, 2872×1160)
  in `wireColor` mitten im Plan); DOM-verifiziert: kein
  2872×1160-Rahmen mehr, verbleibende `<rect>` = 102× 32×14-Fallback-
  Boxen + 1 Plan-Grid-`<rect>` (Pattern-Füllung, Task 30) + 89
  Junction-Quadrate (6×6); Hinweis: Screenshot war nicht visuell
  prüfbar (kein Bild-Input), Verifikation über DOM-Geometrie
- `web/screenshots/lumex-basename-fix.png` — 2026-12-04 Bugfix
  (Basename-Lookup für pfad-qualifizierte `SYMBOL`-Namen): `Lumex.asc`
  mit importierter Bibliothek `webspice-symbols` (65 Symbole) — Status-
  zeile `Symbole: 102/102` (vorher: 12× `Misc\triode` als
  Platzhalter-Boxen); DOM-verifiziert: 0× 32×14-Fallback-Boxen, 873
  `<line>` + 19 `<path>` (echte `.asy`-Geometrie); Hinweis: Screenshot
  nicht visuell prüfbar (kein Bild-Input), Verifikation über
  Statuszeile + DOM-Audit
- `web/screenshots/task37-lumex-prefix-synthesis.png` — 2026-12-05
  Task 37 (Prefix-basierte Synthese): `Lumex.asc` mit minimaler
  Bibliothek (8 Symbole, `triode` aus `sym/Misc/` mit `Prefix X`) —
  Rendering korrekt (Statuszeile `Symbole: 102/102`, 0 Fallback-Boxen),
  `.op`-Analyse zeigt `simulation: include file not found 'MaxTubes.lib'
  (line 103)`: die Trioden (`Misc\triode`, `V1a`/`Value 12AX7`)
  erzeugen jetzt `XV…`-Zeilen statt der vorher defekten
  `V1a 1 2 3 12AX7`-Zeile; der Error liegt allein am nicht
  auflösbaren `!.inc MaxTubes.lib` (Datei existiert nirgends im Repo,
  Einbindung ist Follow-up). Hinweis: Screenshot nicht visuell
  prüfbar (kein Bild-Input), Verifikation über DOM-Status
- `web/screenshots/task38-lumex-k-passthrough.png` — 2026-12-05
  Task 38 (`K`-Zeilen durchlassen): `Lumex.asc` mit minimaler
  Bibliothek (8 Symbole) — `.op`-Analyse unverändert wie vor Task 38
  (`simulation: include file not found 'MaxTubes.lib' (line 103)`:
  der Error liegt am nicht auflösbaren Include, nicht an den jetzt
  durchgelassenen `!K1`/`!K2`-Zeilen; rgspice R11 stampft `K` nicht,
  `.op`-Ergebnis ist dadurch unverändert). Hinweis: Screenshot nicht
   visuell prüfbar (kein Bild-Input), Verifikation über DOM-Status
- `web/screenshots/lumex-flag-merge-op.png` — 2026-12-06 Bugfix
   (FLAG-Merge): `Lumex.asc` mit importierten Modellen (`maxtubes.lib`,
   `pot.asc`, `pot_log.asc`), 65-Symbol-Korpus + LTspice-Symbol-Import
   (`Misc\triode` als `Prefix X`) — `.op`-Analyse **konvergiert**,
   kein `[data-sim-error]`, Ergebnis-Tabelle mit 297 Zeilen
   (DOM-verifiziert): `v(B1)=320.000`, `v(B2)=292.801`, `v(B3)=265.603`,
   `v(BIAS)=-15.0000` — identisch mit dem offline
   FLAG-Merge-Nachweis (`merged-full.net`). Hinweis: Screenshot nicht
   visuell prüfbar (kein Bild-Input), Verifikation über DOM-Werte
- `web/screenshots/dataflag-labels-op.jpeg` — 2026-12-06 DATAFLAG-Labels
   + Hover-Hints + Throbber: synthetischer Probeplan (V1 5 V + R1 1 k,
   3× `DATAFLAG` an Wire-Endpunkten) — vor `.op` drei `???`-Labels,
   danach `5` / `2.2361` / `0`; Throbber `[data-sim-busy]` beim Klick
   sichtbar, danach verborgen; ohne Warnings bleibt das Sim-Fenster
   geschlossen (kein `[data-sim-table]`); Hover-Hint am Wire und am
   FLAG-Kreis = Net `1` + `v(1) = 5.000 V` (DOM-verifiziert),
   `pointerout` versteckt ihn. Hinweis: `Lumex.asc` selbst kann `.op` in
   der App nicht ausführen (externes `12AX7`-Subckt via `MaxTubes.lib`
   nicht auflösbar), daher Probeplan statt Lumex; Screenshot nicht
   visuell prüfbar (kein Bild-Input), Verifikation über DOM-Werte
- `web/screenshots/dataflag-labels-progress.jpeg` — 2026-12-06
   Label-Ausrichtung + ` V`-Suffix + Progress-Karte (Probeplan):
   Labels vor `.op` = `???` mit `text-anchor` nach Wire-Richtung
   (`middle`/`start`/`middle`), danach `5 V` / `2.2361 V` / `0 V`;
   Progress-Karte `[data-sim-busy]` während des Laufs sichtbar
   (`.sim-busy-card` + `.sim-busy-bar-fill`, Text „rechne …"),
   danach verborgen (DOM-verifiziert). Screenshot nicht visuell
   prüfbar (kein Bild-Input), Verifikation über DOM-Werte
- `web/screenshots/lumex-dataflag-midwire-op.jpeg` — 2026-12-07
   Bugfix DATAFLAG mitten auf einem Wire (`nameAtPoint`): `Lumex.asc`
   (Bibliothek `lumex-library.zip`: 65 Symbole inkl. `triode` mit
   `Prefix X`, 3 Modelle `MaxTubes.lib`/`pot.asc`/`pot_log.asc`) —
   `.op` konvergiert ohne Fehler-Block, **27/27** DATAFLAG-Labels
   aufgelöst (vorher 25/27; die beiden Mitten-Punkte (1760, −48) und
   (1696, 624) jetzt `40.9 V` statt `???`, Stichproben `1.3 V`,
   `180.4 V`, `266 V`), Statuszeile `Symbole: 102/102`
   (DOM-verifiziert). Hinweis: Screenshot nicht visuell prüfbar
   (kein Bild-Input), Verifikation über DOM-Werte

- `web/screenshots/simdialog-2026-12-07-success.jpeg` — 2026-12-07
   Simulations-Dialog mit Timer (User-Request): Referenzschaltung
   (synthetischer Plan `op-ref.asc`: V1 5 V + R1 1 k, Bibliothek
   `evidence` = `res`/`voltage` aus `sym/`) — nach dem `.op`-Lauf
   bleibt der Dialog **offen** mit Dauer-Zeile `Dauer: 0,0 s` +
   Footer-„OK"; kein `[data-sim-table]` (DOM-verifiziert:
   `[data-sim-duration]`, `[data-sim-ok]` sichtbar). Der Running-
   Zustand (`.sim-run` mit Live-Timer) vergeht vor dem ersten
   Screenshot (WASM-Lauf < 100 ms) — abgedeckt durch den Unit-Test
   mit `hold` (~300 ms). Hinweis: Screenshot nicht visuell prüfbar
   (kein Bild-Input), Verifikation über DOM-Zustand
- `web/screenshots/simdialog-2026-12-07-error.jpeg` — 2026-12-07:
   derselbe Dialog im Fehlerfall (Plan `op-err.asc`: R1 ohne
   `InstName`) — Fehler-Block „Netlist-Fehler (1)"
   (`SpiceLine requires an InstName for instance (symbol "res")`)
   **unter** der Dauer-Zeile, „OK" sichtbar (DOM-verifiziert: Body =
   `[data-sim-duration]` + `[data-sim-error]`); `.sim-window` ist auf
   `max-height: min(75vh, 100%)` + `overflow-y: auto` begrenzt
   (Stylesheet, User-Request 75 % Viewport-Höhe). Hinweis:
   Screenshot nicht visuell prüfbar (kein Bild-Input), Verifikation
   über DOM-Zustand
- `web/screenshots/simdialog-netlist-2026-12-07.jpeg` — 2026-12-07
   Netlist im Simulations-Dialog bei Erfolg (User-Request):
   Referenzschaltung `op-ref.asc` (synthetisch: V1 5 V + R1 1 k +
   `!.op`; Bibliothek `op-ref-library.zip` = `res`/`voltage` aus
   `web/webspice-symbols/`) — nach dem `.op`-Lauf zeigt der offene
   Dialog Dauer `0,0 s` + Netlist-Box: Überschrift „Netlist" +
   `[data-sim-netlist]` mit dem Generator-Output verbatim
   (`V1 1 0 5\nR1 1 0 1k\n.op`), **nicht rot**
   (`color: rgb(236,229,218)` = `#ECE5DA`, Monospace,
   `overflow: auto`, `max-height: 30vh`), kein Fehler-Block
   (DOM-verifiziert). Hinweis: Screenshot nicht visuell prüfbar
   (kein Bild-Input), Verifikation über DOM-Zustand
- `web/screenshots/simdialog-opreport-2026-12-07.jpeg` — 2026-12-07
   Operating-Point-Report im Simulations-Dialog bei Erfolg:
   Referenzschaltung `op-ref.asc` (V1 5 V + R1 1 k), Bibliothek
   `op-symbols.zip` (`res`/`voltage`) — nach dem `.op`-Lauf zeigt der
   Dialog Dauer `0,0 s` + Abschnitt „Operating Point" mit
   `[data-sim-report]`: `V(1): 5 voltage`, `V(0): 0 voltage`,
   `I(V1): -0.005 device_current`, `I(R1): 0.005 device_current`
   (rgspice-Reihenfolge), „OK"-Button sichtbar, kein Fehler-Block
   (DOM-verifiziert). Hinweis: Screenshot nicht visuell prüfbar
   (kein Bild-Input), Verifikation über DOM-Zustand

### Grenzen
- `.asy`: keine `SYMKEY`-/Parameter-Bindung (Window-Slots werden alle
  **geparst**, gerendert werden nur {0,3,39} — s. „Symbol-Korpora"),
  keine `DRAW`-Varianten, keine `.lib`/`.inc`
- keine Multi-Page (SHEET > 1), keine Hover-/Klick-Interaktion, kein
  Netlist-**Export** (die Netlist-Erzeugung von Task 33 ist nur
  interner Schritt der `.op`-Simulation, kein Nutzernahes Feature)
- Web-Symbolbibliothek (Task 15): kein Zip64, keine verschlüsselten Zips, keine
  Data-Descriptor-Besonderheiten (nicht unterstützte Einträge = übersprungen + gezählt);
- Verzeichnis-Import nur, wo `window.showDirectoryPicker` existiert
- Bibliotheks-Fenster (Task 27): v1 = nur Liste + Suche + Vorschau —
  kein Pro-Symbol-Export/-Löschung (Verwaltung bleibt im
  Settings-Fenster); Archiv: kein Zip-Export
  (Re-Paketieren der `raw`-Texte), Mehrfach-Archiv-Drop = nur die
  erste Datei

## Required test cases
**Ab Task 01**
- `parse_bytes(b"")` → leeres `Schematic`
- Inhalt nur aus Whitespace → leeres `Schematic`
- Unbekanntes Token in jeder Zeile → roh erhalten (`Symbol.extras` im
  Symbol-Scope, sonst `Schematic.extras`), kein Fehler
- CRLF ≡ LF (gleicher Parser-Ergebnis)
- Tab-getrennte Argumente ≡ Leerzeichen-getrennte
- Nicht-UTF-8-Eingabe (z. B. cp1252 `0xB5` = µ in `10µ`) → Windows-1252-Decodierung,
  Parse läuft ohne Fehler weiter (verlustfrei; undefinierte cp1252-Bytes
  0x81/0x8D/0x8F/0x90/0x9D → C1-Kontrollzeichen)
- `Display` aller zeilenbezogenen Error-Varianten enthält `line <n>`

**Ab Task 02**
- `VERSION 4` → `version = Some("4")`; `VERSION 4.1` → `Some("4.1")`
- `SHEET 1 880 680` → `sheet = Some(Sheet { page: 1, width: 880, height: 680 })`
- `WIRE 160 96 224 96` → `wires` enthält den korrekten Wert
- `FLAG 160 96 0` → `flags` enthält `name == "0"` (Ground)
- `BUSTAP 160 96` → Punkt in `bustaps`
- Mixed-Datei mit allen 5 Tokens → alle Felder gefüllt
- Fehlerfälle (je mit Zeilennummer): `VERSION a b` → `UnexpectedToken`;
  `SHEET 1 880` → `MissingField`; `SHEET 0 …` / negative width/height →
  `InvalidNumber`; `WIRE 1 2 abc 4` → `InvalidNumber`;
  `FLAG 1 2 net extra` → `UnexpectedToken`

**Ab Task 03**
- SYMBOL + 3× SYMATTR (`InstName`, `Value`, `SpiceLine`) → Attribut-Map korrekt
- Zwei aufeinanderfolgende Symbole → Attribute mischen sich nicht
- SYMBOL ohne Attribute → leere Map
- SYMBOL als letzte Zeile → EOF-Flush funktioniert
- `SYMATTR` ohne aktives SYMBOL → `OrphanedSymAttr` (mit Zeilennummer)
- SYMATTR-Wert mit Leerzeichen → verbatim (innere bleiben)
- SYMBOL mit 3 bzw. 5 Nachfolgern → `MissingField` / `UnexpectedToken`
- Orientation `R45` → `InvalidToken`; alle 8 gültigen Tokens parsen
- Duplizierte SYMATTR-Keys → letzter Wert gewinnt

**Ab Task 04**
- `!`-Direktive (z. B. `!.tran 10m`) → `is_command == true`, Text verbatim
- `;`-Kommentar → `is_command == false`
- Freitext ohne Präfix → `is_command == false`
- Mehrfach-Leerzeichen im Inhalt bleiben erhalten
- Alle drei Alignment-Tokens (`Left`/`Center`/`Right`)
- `size` bzw. `content` fehlt → `MissingField` mit Zeilennummer
- Ungültiges `align` (`top`) → `InvalidToken`
- TEXT-Zeile nach offenem SYMBOL schließt das Symbol

**Ab Task 05**
- Alle 4 Primitives × alle 4 Styles (16 Fälle, Felder exakt prüfen)
- ARC mit 7 Nachfolgern → `MissingField` mit Zeilennummer;
  `LINE`/`RECTANGLE`/`CIRCLE`/`ARC` mit exakt einem numerischen Schluss-Flag →
  `flag` gesetzt; ≥ 2 zusätzliche Tokens → `UnexpectedToken`
- Ungültiger Style (`DottedD`) → `InvalidToken`
- Negative Koordinaten werden akzeptiert (nur Syntax-Check)
- Graphic-Zeile nach offenem SYMBOL schließt das Symbol

**Ab Task 06**
- UTF-8-BOM am Datei-Anfang → wird ignoriert (Parsing läuft normal weiter)
- Datei mit nur BOM → leeres Schematic
- Umlaute/Sonderzeichen in TEXT- und FLAG-Inhalten bleiben erhalten
- Leere Datei → leeres Schematic; sehr lange Zeile (~100k Zeichen) parst ohne Hängen
- Integration: jede Fixture aus `tests/fixtures/*.asc` parst via `parse_file`
  mit den erwarteten Strukturen
- Fehler-Fixtures → exakte Fehler-Variante mit der erwarteten Zeilennummer

**Bugfix 2026-11-12 (`WINDOW` / unbekannte Tokens)**
- `SYMBOL` + `WINDOW` + `SYMATTR` (Reihenfolge echter Dateien) → die
  `SYMATTR`-Zeile gehört zum Symbol; `Symbol.windows` enthält die
  `WINDOW`-Einträge
- Unbekanntes Token (z. B. `IOPIN`, `DATAFLAG`) zwischen `SYMBOL` und
  `SYMATTR` → kein Fehler, kein `OrphanedSymAttr`, Zeile roh in
  `Symbol.extras`
- Unbekannte Zeile ohne offenes Symbol → roh in `Schematic.extras`
- Deformierte `WINDOW`-Zeile (falsche Argumentenzahl) → roh in
  `Symbol.extras`, kein Fehler

**Ab Task 09 (`.asy`-Symbolen)**
- Synthetische `.asy`: `Version`, `SYMBOLTYPE CELL`/`BLOCK`, `SYMATTR`,
  `WINDOW` (`<index> <x> <y> <just> <n>`, z. B. `0 31 40 Left 2`),
  `LINE`/`RECTANGLE`/`CIRCLE`/`ARC`
  (Styles `Normal` + `Wide` → `LineStyle::Bold`), `TEXT` (Inhalt mit
  Leerzeichen), `PIN` (mit und ohne Name, auch `+`/`-`), `PINATTR`-Kette
  (letzter gewinnt) → `AsySymbol` mit exakt erwarteten Feldern
- Fehlende `Version`-Zeile (erste nicht-leere Zeile) → `MissingVersion`,
  leere Datei → `line 1`
- `PINATTR` ohne vorhergehendes `PIN` (z. B. Zeile 5) →
  `OrphanedPinAttr { line: 5 }`
- `SYMBOLTYPE GURU` → `InvalidToken`; `WINDOW 0 1 2 Left` (4 Argumente)
  → `MissingField`; `WINDOW 0 1 2 Left 2 3` (6) → `UnexpectedToken`;
  `WINDOW 0 x 2 Left 1` → `InvalidNumber`; `PIN` mit 3 Argumenten →
  `MissingField`; `LINE Normal 1 2` → `MissingField`;
  `Dotted`/`Dashed`-Style → `InvalidToken`
- UTF-8-BOM am Datei-Anfang → ignoriert; unbekannte Zeilen → still ignoriert
- Case-insensitive Keywords: `line normal …`, `symattr …` parsen
- Integration (hermetisch seit Task 16): Inline-Synthetische `.asy`-Inhalte
  in `tests/integration.rs` — `res`, `cap`, `diode`, `npn`, `pot`,
  `pot_log`, `opamp`, `EuropeanPolcap`, `EuropeanResistor` (je ein
  Minimal-Inhalt mit genau den geprüften Merkmalen, keine Fixture-Dateien,
  AGENTS.md §Testing) via `parse_asy_bytes`; `asy_to_json` → erwartetes JSON
- Web-Renderer: Orientation-Transform je Token — `R0` → kein Zusatztransform,
  `R90` → `rotate(90)`, `R180` → `rotate(180)`, `R270` → `rotate(270)`,
  `M0` → `scale(-1 1)`, `M90` → `rotate(-90) scale(-1 1)`,
  `M180` → `rotate(-180) scale(-1 1)`, `M270` → `rotate(-270) scale(-1 1)`;
  gleicher Transform bei aufgelöstem `.asy`-Symbol und Fallback-Box
- GUI: `web/screenshots/symbols-asy.png` — echte `.asy`-Geometrie für
  R/C/OP-Amp + Fallback-Box für fehlendes Symbol

**Ab Task 10 (Web-Renderer, `render.spec.ts`)**
- Upright-Text: Text-Wrapper (Value/InstName, `.asy`-Text, Fallback-Label)
  bei allen 8 Orientierungen — Gegenrotations-Strings: `R0` → keins,
  `R90` → `rotate(-90)`, `R180` → `rotate(-180)`, `R270` →
  `rotate(-270)`, `M0` → `scale(-1 1)`, `M90` → `matrix(0 1 1 0 0 0)`,
  `M180` → `scale(1 -1)`, `M270` → `matrix(0 -1 -1 0 0 0)`; vertikale
  `V`-Texte kombinieren Gegenrotation + `rotate(-90)`;
  **Akzeptanz:** `M180`-Poti (MID) → Text-Transforms enthalten weder
  `180` noch `scale(-1 …)` (spiegelungsfrei)
- Config: Ad-hoc-`RenderConfig` ändert die korrespondierenden
  SVG-Attribute — `fontFamily`, `fontSize`, `fontBold` (font-weight),
  `wireColor`/`penThickness`, `symbolColor`, `textColor`,
  `netlabelColor`, `pinColor`, `gridPointSize` (Junction-Quadrat-
  Kantenlänge), `gridPointColor`, `unconnectedPinColor`, Toggles
- `.asc`-`TEXT`-Größenregel: size 4 → klar größer, size 2 → klar
  kleiner als Bauteil-Label (Regel `fontSize·size/3`, 1 Dezimale)
- Erd-Symbol bei `FLAG 0` (Stange + 3 abnehmende Balken, `symbolColor`,
  viewBox +18 LE unten); andere `FLAG`-Namen → Netlabel-Text
  (`netlabelColor`)
- Grid-Punkte (Task 11): nur Junctions (> 2 Verbindungsenden am
  exakten Punkt; Wire-Enden + aufgelöste Pin-World-Enden);
  bei `showGridPoints: false` → keine
- Unverdrahteter Pin → Kreis-Marker (Radius 2, `unconnectedPinColor`),
  verdrahteter Pin (Wire-Endpunkt ≤ 1 LE) → kein Marker;
  bei `markUnconnectedPins: false` → keine
- Kein SHEET-Blatt-Rahmen im SVG, auch wenn ein SHEET vorhanden ist
  (Bugfix 2026-12-04 — LTspice zeichnet keinen Blatt-Rahmen;
  `showTitleBlocks` entfernt)
- Default-Config = JSON-Import (`render-config.json`): Tahoma/10/
  bold; Labels `textColor` `#ECE5DA` (Task 26; zuvor `#000000`),
  Wires/Symbole/Netlabels/BUSTAP `#FFA12E` (User-Request 2026-11-29,
  Verlauf `#0000C0` → `#D56802` → `#FFA12E`), Junction-Quadrate
  `#FFBE5C` (deutlich hellerer Orange-Ton, zuvor `#FC881C`),
  `unconnectedPinColor` `#C00000`; `gridPointSize` 6; Toggles an
- GUI: `web/screenshots/ltspice-look.png` — `jtk3.asc` +
  Kurz-Bibliothek: TREBLE/BASS/VOLUME/MID upright, blaue
  Wires/Netlabels/Erd-Symbol, Knotenpunkte, bold Tahoma

**Ab Task 11 (Web-Renderer, `render.spec.ts`)**
- Window-Slots: `InstName` (Slot 0) / `Value` (Slot 3) / `SpiceLine`
  (Slot 39) in der Window-Position mit Window-Justification (Task-14-
  edge-Modell) — `Left` → `end`+`central`, `VLeft` → `start`+`central`,
  `Center`/`VCenter` → `middle`+`central`, `Right` → `start`+`central`,
  `VRight` → `end`+`central`,
  `Top`/`VTop` → `middle`+`text-after-edge` (Text über Anker),
  `Bottom`/`VBottom` → `middle`+`text-before-edge` (Text unter
  Anker); **keine Rotation** (im Gegensatz zu `.asy`-`TEXT`);
  Instanz-`WINDOW` schlägt `.asy`-`WINDOW`
- `.asy`-Window-Fallback: Instanz ohne eigene `WINDOW`
  (z. B. `R23`/`R13`, `res`) → `Value`/`SpiceLine` aus dem `.asy`
  (`WINDOW` + `SYMATTR`)
- Skip-Regel: `Value`/`SpiceLine` ohne auffindbares Window (Instanz
  **und** `.asy`) → nicht gerendert; `InstName` ohne Window →
  Default-Position (0,0), `start`; aufgelöstes Window `Invisible`
  → Slot-Label wird nicht gerendert (kein Fallback-Render)
- `.asc`-`TEXT` Präfix-Strip: Zeilen mit führendem `;` bzw. `!` rendern
  ohne das erste Zeichen; Zeilen ohne Präfix unverändert; `is_command`
  im AST bleibt bei `!`-Zeilen `true`
- Grid-Punkte (Junction-Matrix): 3-Draht-T → Punkt; Kreuzung
  (4 Enden) → Punkt; Pin+Pin+Draht (3 Enden) → Punkt; 2-Draht-Ecke
  (2 Enden) → **kein** Punkt; Pin+1 Draht (2 Enden) → **kein**
  Punkt; freies Draht-Ende (1) → **kein** Punkt; Flag/BUSTAP/Text
  zählen nicht als Verbindungsenden; `showGridPoints: false` →
  keine Punkte
- Gewicht: `SpiceLine` und `.asy`-`TEXT` → `font-weight: normal`;
  `InstName`/`Value`/`.asc`-`TEXT` bold (Config `fontBold`)
- Unverdrahtete Pins: Marker = `<circle>` (Radius 2), kein `<rect>`;
  keine Pin-`<circle>`-Dots in der Symbol-Darstellung (Pin-Endpunkte
  nutzen nur die Junction- und Unverdrahtet-Regel)
- GUI: `web/screenshots/ltspice-fidelity.png` — `jtk3.asc` Tonstack
  vs. LTspice-Referenz: Label+SpiceLine an Window-Position, Junction-Punkte,
  Zickzack-Resistor, runde Pin-Marker, bold/dünn-Kontrast
- GUI: `web/screenshots/ltspice-fidelity.png` (Abgleich-Detaille) —
  (`jtk3.asc`): VTop-Label mittig über, VBottom-Label mittig unter
  dem Anker (R24: `R24`/`100k` beide x-zentriert), `res` als
  europäisches Rechteck (Standard-Bibliothek = `sym/`-Originale),
  Junction-Matrix wie oben (T/Kreuz → Punkt, 2-Drähte → kein Punkt),
  V3b Value (`Invisible`) fehlt, keine Pin-Punkte

**Ab Task 14 (LTspice-Optik-Abgleich 2, `render.spec.ts`)**
- Window-Justification (edge-Modell): Plain-`Left` → `text-anchor: end`
  (rechte Textkante am Anker, Text wächst nach links), Plain-`Right` →
  `start` (linke Textkante am Anker, Text wächst nach rechts),
  `VLeft` → `start`, `VRight` → `end`, `Center`/`VCenter` → `middle`
  (alle Horizontal-Tokens `dominant-baseline: central`);
  `Top`/`VTop` → `middle` + `text-after-edge` (Text über Anker),
  `Bottom`/`VBottom` → `middle` + `text-before-edge` (Text unter Anker)
  — 4 Abgleich-Fälle: C30 `M0`/`Left`→`end`; D1 `R180` name `Left`→
  `end` + value `VRight`→`end`; D2 `R270` `VTop`/`VBottom`→`middle`+
  Baselines; R24 `R90` `VBottom`/`VTop`→`middle`+Baselines
- 90°/270°-gedrehte Bauteile: InstName/Value bleiben **horizontal**
  (nur Position/Justierung/Größe/Farbe, keine Textrichtung; kein
  zusätzlicher Text-Rotations-Transform)
- Farben: `textColor` für InstName/Value/`.asc`-
  TEXT/`.asy`-TEXT (aktueller Default `#ECE5DA`, Task 26;
  ursprünglich `#000000`); Netlabels/BUSTAP/Flags/Pins/Wires/Symbols
  = `netlabelColor`/`symbolColor`/`wireColor`/`pinColor` (aktueller
  Default `#FFA12E`, User-Request 2026-11-29, Verlauf `#0000C0` →
  `#D56802`), Junction-Quadrate `gridPointColor` = `#FFBE5C`
  (deutlich hellerer Orange-Ton)
- Schriftgröße: Default `fontSize` `10`; `.asc`-`TEXT`-Regel
  `fontSize·size/3` skaliert mit (size 4 → 13.3, size 2 → 6.7);
  Netlabels/InstName/Value/`.asy`-TEXT → `10`
- Grid-Punkt-Größe: neue config `gridPointSize` Default `6` (vorher
  hardcoded `3`); Junction-Quadrate `6`×`6`, Position `p.x-3`/`p.y-3`
- Viewer: `user-select: none` (keine Textauswahl beim Pan/Zoom;
  `schematic-viewer.css`)
- GUI: `web/screenshots/ltspice-fidelity2.png` — `jtk3.asc` (D1/D2/
  C30/`INPUT1`), Vergleich mit `image.png`-Referenz: schwarze
  InstName/Value, kleinere `.asc`-TEXT-Größen (13.3 statt 37.3),
  C30/D1 right-aligned (rechter Textrand am Anker), Junction-Quadrate
  `6`×`6`, kein Text-Auswahl beim Pan

**Ab Task 12 (Deployment)**
- `web/index.html` enthält keine absoluten Ressourcen-Referenzen
  (`src="/…"`, `href="/…"`, `url(/…)`), da die Site unter
  `/<user>/<repo>/` ausgeliefert wird (Guard-Test: `web/src/deploy.spec.ts`)
- Rebuild-Skript erzeugt `www/.nojekyll` (idempotent; Build-Skript erzeugt
  es nach jedem `npm run build`, s. Sektion „Deployment")

**Ab Task 15 (Nutzer-Symbolbibliothek)**
- Zip: gültiges store- + deflate-Archiv (synth. Fixture: `deflateRawSync` + hand-
  assembled Central Directory/EOCD) → `.asy`-Einträge geparst, verschachtelte
  Pfade; Fremde-Dateien werden übersprungen + gezählt
- Zip: kein/gültiges EOCD → klare, abgefangene Fehlermeldung; nicht unterstützte
  Methode → Einträge übersprungen + gezählt, die anderen werden geparst
- IDB (In-Memory-Fake): Merge (B nach A importieren → Union; gemeinsame
  Namen tragen B's `source`/`importedAt`/`symbol`, Task 27); `clear()`
  → leer + `meta` weg; App-Start: Bibliothek vor dem ersten Render geladen
- Priorität-Assert: Einzel-`.asy`-Upload > Bibliothek > Platzhalter
- Verzeichnis-Import (Handle-Fake: verschachtelt + `.asx` + fehlerhaftes `.asy`):
  nur gültige `.asy` im Map; `total`/`parsed`/`skipped` korrekt
- Build: `web/www/` enthält nach `npm run build` keine `.asy`-Dateien und kein
  Symbolverzeichnis

**Ab Task 17 (Pan/Zoom Viewport, `viewport.spec.ts` + `schematic-viewer.spec.ts`)**
- Pan-Delta: `panDelta(dxp,dyPx,pxPerUnit)` = Δt in viewBox-Einheiten;
  100 px Drag → ~100 px content-bewegung im Screen bei jedem k
  (Skala-unabhängig, Task-Regression)
- Zoom-Anker: `zoomTarget(t0,k0,k1,r)` → Invariant `(r−t')/k1 = (r−t0)/k0`
  über mehrere Wheel-Zoom-Schritte (nicht-1 k0 = der Regressionsfall)
- Fit/Center: `fitZoom(vb,box)` = `min(vb.w/cw, vb.h/ch)`;
  `centerContent(vbCx,vbCy,k,ccx,ccy)` mappt Content-Mitte auf viewBox-Mitte
- Freies Pan-Start/Ende (Spec-Tests `schematic-viewer.spec.ts`,
  Task 19 — ersetzt den früheren Space-Gating-Block):
  - Maus-`pointerdown` (Button 0, **kein** Space) → Pan beginnt
    (`panning`-Klasse, `lastClient` gesetzt)
  - `pointerdown` mit Button 1 resp. 2 → kein Pan
  - Touch-`pointerdown` (Button 0) → Pan beginnt
  - `pointerup` beendet den Pan (`panning`-Klasse weg, `lastClient` null)
  - gestubbeltes `getScreenCTM` (Skala 2): 100 px Drag = 50 Δtx bei
    k=2 ohne Space (Skalaunabhängigkeit, Regressions-Schritt)
   - Plan-Grid (2026-11-29, `viewport.spec.ts`): `gridRect(vb, t, k)` =
     sichtbare Weltregion (sichtbare viewBox-Region minus `t`,
     geteilt durch `k`) plus je 25 % Rand; nicht-finite Eingabe →
     endliche Rechteckwerte (kein NaN);
   - `visibleViewBox` (Task 30, `viewport.spec.ts`): gleiches
     Element-/viewBox-Seitenverhältnis → `vb` unverändert;
     Hochkant-Element → sichtbare Höhe wächst, Breite gleich
     (zentriertes Offset); Quer → umgekehrt; 0×0/nicht-finite
     Elementgröße → Fallback `vb` unverändert (kein NaN);
   - Plan-Grid-Anbindung (Task 30, `schematic-viewer.spec.ts`):
     gestubbeltes `getBoundingClientRect()` — Hochkant-Element
     (300×500, viewBox 100×100, k=1, t=0) → Grid-Höhe ≈ 250
     (Letterbox, statt 150); jsdom-0×0-Fallback → 150×150
     (altes Verhalten); `window`-resize nach Größen-Stub-Wechsel
     (500×300) → Rechteck aktualisiert (Breite ≈ 250, Höhe ≈ 150)

**Ab Task 18 (`.asy`-Arc-Fidelity, `render.spec.ts`)** — BBox-Ellipsen-Modell:
- LED (`sym/LED.asy`, echte Korpus-Daten, 4 Arcs — alle `large=0`,
  `sweep=0`, `rx = ry = 8`):
  - `ARC Normal 40 20 56 36 56 28 40 24`
    → `M 56 28 A 8 8 0 0 0 40.8446 24.4223` (Zentrum (48,28); Endpunkt
    = Ellipsenpunkt in Vektorrichtung `(-8,-4)`)
  - `ARC Normal 56 20 72 36 56 28 72 32`
    → `M 56 28 A 8 8 0 0 0 71.1554 31.5777` (Zentrum (64,28))
  - `ARC Normal 40 36 56 52 56 44 40 40`
    → `M 56 44 A 8 8 0 0 0 40.8446 40.4223` (Zentrum (48,44))
  - `ARC Normal 56 36 72 52 56 44 72 48`
    → `M 56 44 A 8 8 0 0 0 71.1554 47.5777` (Zentrum (64,44))
- Spule (`sym/ind.asy`, echte Korpus-Daten, 3 Majorbögen — alle
  `large=1`, `sweep=0`, `rx = ry = 16`):
  - `ARC Normal 0 40 32 72 4 68 4 44`
    → `M (16−8√2) (56+8√2) A 16 16 0 1 0 (16−8√2) (56−8√2)` (Zentrum
    (16,56), CCW-Winkelbereich 270°)
  - `ARC Normal 0 64 32 96 16 96 4 68`
    → `M 16 96 A 16 16 0 1 0 (16−8√2) (80−8√2)` (Zentrum (16,80), CCW-
    Winkelbereich 225°)
  - `ARC Normal 0 16 32 48 4 44 16 16`
    → `M (16−8√2) (32+8√2) A 16 16 0 1 0 16 16` (Zentrum (16,32), CCW-
    Winkelbereich 225°)
- Alle 7 Arcs: Start/Endpunkt liegen **auf der Ellipse** in Richtung der
  Vektoren; `sweep = 0` (CCW auf dem Screen) und `large` = CCW-
  Winkelbereich > 180° — beide aus den Daten berechnet, keine
  Arc-weise Flag-Tabelle (Regression: `large`/`sweep`-Vertauschung
  und `rx ≠ ry` müssen auffallen)
- P3/P4 sind Winkelvektoren: radiale Skalierung von `(x3,y3)/(x4,y4)`
  (Richtung unverändert) darf die Ausgabe **nicht** ändern — gleicher
  Bogen, identisches `d` (Regression für „nur die Richtung zählt")
- Degeneriert (x1 = x2 oder y1 = y2, Null-Radius): Gerade
  `M x3 y3 L x4 y4` (kein NaN im `d`-Attribut)
- Content-Box: das **wörtliche** BBox-Rechteck `[x1 … x2] × [y1 … y2]`
  bestimmt die Bounds (wie bei `CIRCLE`), nicht die Bogenpunkte

**Ab Task 25 (Start-Erfahrung: Splash + Wizard + No-File,
`schematic-viewer.spec.ts`)** — löst den Task-23-Block ab (Import-
Semantik bleibt, Trigger/Darstellung/Fehlermodell neu):
- (a) Leere Bibliotheks-DB → **Splash und Wizard** sichtbar (Wizard in
  Schritt 1) mit App-Name, Claim, Hero-`<img>` (rel. Pfad
  `splash/splash.png`), Buttons (inkl. „Bibliothek einrichten",
  „Schematic öffnen", „Später"); Statuszeile `keine Symbol-Bibliothek`;
  Fehler-Panel ausgeblendet.
- (b) „Später" → **Splash und Wizard** `hidden`, No-File-Hinweis
  sichtbar (keine Schematic geladen), Status `keine Symbol-Bibliothek`;
  kein IDB-Schreibzugriff (skip ist session-only).
- (c) „Weiter" → Wizard-Schritt 2 („Verzeichnis wählen…"/„Zip-Datei
  wählen…", „Import starten" initial **deaktiviert**); „Zurück" →
  Schritt 1.
- (d) Verzeichnis wählen (Fake-`showDirectoryPicker`) → **Quell-Zeile
  „Quelle: mylib"** (`data-wizard-source`) sichtbar, „Import starten"
  aktiv → erfolgreicher Import (Fake-IDB) → Schritt 3 „Erfolgreich:
  …" + **`data-wizard-foot-ok` mit „Fertig"-Button**; „Fertig" →
  **nur der Wizard wird geschlossen** (Splash bleibt sichtbar),
  „Bibliothek einrichten" ist ausgeblendet (`libraryMeta !== null`),
  Statuszeile `Bibliothek: mylib · 2 Symbole`, IDB enthält die neuen
  Einträge + `meta`; **kein Auto-Close** (Task 26, `setTimeout`
  entfernt).
- (e) Zip (Wizard): defekte Zip → Schritt-3-Fehler-Zeile `String(err)`
  **und** Haupt-Fehler-Panel; Wizard bleibt offen (Schritt 3);
  „Zurück" → Schritt 2. Zip-Erfolg → Quell-Zeile zeigt den
  Zip-Dateinamen (`Quelle: mylib.zip`), Erfolgs-Zeile +
  `data-wizard-foot-ok`/„Fertig" (kein Auto-Close — Aufgabe d).
- (f) Vorbestückte Bibliotheks-DB (meta + Symbole) → Splash ist vom
  Start an sichtbar (neuer Trigger), **Wizard ist `hidden`** und
  „Bibliothek einrichten" ist **nicht** im DOM.
- (g) `showDirectoryPicker`-Abort im Wizard (Nutzer schließt Picker) →
  Wizard bleibt in Schritt 2, keine Auswahl, keine Fehler-Zeile.
- (h) „Schematic öffnen" klickt das versteckte `.asc`-`<input>`
  (Spy auf `input.click`).
- (i) Kein Auto-Reopen: auf vorbestückter DB „Bibliothek entfernen"
  (Settings) → IDB geleert, Splash bleibt `hidden` (Trigger ist
  ausschließlich der App-Start).
- (j) Bestehende Suites (Pan/Pinch/Import/Menü — inkl. Task-22
  „Settings bleibt offen" umgekehrt) bleiben grün; `npm run test` +
  `npm run build` grün.
- **Ab Task 26 (dunkles Theme + Wizard-UX): dazu neu** —
  (1) **Quell-Anzeige**: Schritt 2 ohne Auswahl →
  `data-wizard-source` = „Noch keine Quelle gewählt"; nach Verzeichnis-
  bzw. Zip-Wahl → „Quelle: `dir.name`"/„Quelle: `file.name`";
  `wizardSourceLabel` wird in `openWizard`/`closeWizard` zurückgesetzt;
  die Zeile ist zugleich die erste Zeile von Schritt 3.
  (2) **Throbber**: `.wizard-throbber`/`data-wizard-throbber`
  `.is-active` genau bei `wizardStep === 3` **und**
  `wizardResult === null` (import läuft), danach (Erfolg/Fehler)
  inaktiv; Basis-CSS `display:none`, `.is-active` → `display:flex`
  (Task 36: nur bei **Zip**-Import, d. h. `wizardSource === null`;
  Verzeichnis-Import → Fortschrittsbalken, Throbber inaktiv).
  (3) **„Fertig"**: `data-wizard-foot-ok` sichtbar nur bei Erfolg;
  Klick → `onWizardDone` schließt **nur** den Wizard (Splash bleibt
  sichtbar, „Bibliothek einrichten" ausgeblendet); bei Fehler ist
  `data-wizard-foot-ok` **nicht** sichtbar (dort bleibt
  `[Zurück | Später]`).
  (4) **Kein Auto-Close**: auf dem Wizard-Erfolgspfad wird
  `endStartExperience` nicht mehr aufgerufen (Task-25-`setTimeout`
  1,2 s entfernt); der Settings-Pfad schließt bei Erfolg weiterhin
  alle Overlays.

**Ab Task 21 (Pinch-Zoom)** — 2-Finger-Gestus, Mathematik in
`viewport.spec.ts` (pure) + Pointer-Sequenzen in `schematic-viewer.spec.ts`:
- `viewport.spec.ts` / `pinchStep(t, k0, prevMid, mid, k1)`:
  - (a) Anker-Invariante: bei `mid === prevMid` bleibt `(mid−t)/k` über
    den Zoom-Schritt konstant (Zoom hält den Mittelpunkt fix —
    analog Wheel-Anker-Test Task 17);
  - (b) reine Mittelpunkts-Verschiebung (Distanz konstant ⇒
    `k1 = k0`) → reine Translation um die Mittelpunkts-Differenz;
  - (c) kombiniert: Distanz *und* Mittelpunkt ändern sich → Summe beider
    Effekte (Handrechnung als Referenz im Test);
  - (d) Klemm-Grenzen: `k1 = MIN_K`/`MAX_K` relativ zu `k0` → der
    Anker gilt für das *tatsächliche* Verhältnis `k1/k0` (keine
    Anker-Drift bei Klemmung);
  - (e) Degenerierte Eingaben: nicht-finite Werte → `clampK`
    normalisiert, kein NaN im Ergebnis.
- `schematic-viewer.spec.ts` (synthetische `pointerType: 'touch'`-
  Events, stabile `pointerId`s):
  - (a) zwei `pointerdown` → `pointermove` beider Finger (Distanz
    100→200) → `k` verdoppelt sich (±Toleranz), `transform` auf
    `<g class="viewport">` aktualisiert;
  - (b) zwei Finger, nur Mittelpunkts-Verschiebung (Distanz konstant)
    → `k` unverändert, Translation = Mittelpunkts-Delta (1:1 wie Pan);
  - (c) `pointerup` eines Fingers → Pinch endet, verbleibender Finger
    pannet weiter (folgender Move ändert `t`, `k` bleibt stabil);
  - (d) `pointercancel` beider Finger → sauberer Endzustand,
    `svg.panning`-Klasse entfernt;
  - (e) dritter `pointerdown` ändert nichts an `k`/`t` (die ersten
    beiden Pointer bleiben der Gestus);
  - (f) bestehende Ein-Finger-Pan-Tests (Tasks 17/19) und
    Start-Erfahrungs-Tests (Task 25) bleiben grün.

**Ab Task 22 (Menüleiste + Settings, `schematic-viewer.spec.ts`)** —
Menü- und Settings-Logik:
- (a) „File" öffnen (Klick) zeigt das File-Menü (`hidden=false`,
  Einträge „Open…"/„Open Symbol…"/„Settings…" sichtbar); Klick
  außerhalb schließt es; `keydown` Escape (`Escape`) schließt es.
- (b) „Open…" klickt das versteckte `.asc`-`<input>` (Spy auf
  `input.click`); „Open Symbol…" klickt das versteckte `.asy`-`<input>`.
- (c) „Settings…" öffnet `.settings-overlay` (`hidden=false`,
  Bibliotheks-Sektion sichtbar); Escape schließt sie, Close-Button
  schließt sie; **Backdrop-Klick lässt sie geöffnet** (Task-20-
  Entscheidung).
- (d) Settings „Datei importieren…" klickt das versteckte
  `<input>` (`accept=".zip,.json"`, Task 29); „Verzeichnis…" ruft
  den `chooseDirectory`-Pfad auf (`showDirectoryPicker`-Fake wie
  Task 20); „Bibliothek entfernen" leert die IDB (Fake-IDB wie
  Task 15/20) — danach Status `keine Symbol-Bibliothek`.
- (e) alle Bestands-Suiten (Pan/Pinch/Splash/Import) bleiben grün;
  `npm run test` + `npm run build` grün.
- (f) **User-Anpassungen (2026-11-28)**: Dropzone-Hinweiszeile
  (`.hint-row`) existiert **nicht** im Schattenbaum; `.status` folgt im
  DOM direkt nach `.canvas` (Statusleiste unten); Hover-Highlight ist
  rein CSS (kein DOM-Test).

**Ab Task 27 (Bibliotheks-Fenster + Merge + Archiv,
`schematic-viewer.spec.ts` / `symbol-library.spec.ts` /
`archive.spec.ts` / `render.spec.ts`):**
- Merge (`symbol-library.spec.ts`): A importieren, dann B (gemeinsamer
  Name) → Union; der überschriebene Eintrag trägt B's
  `source`/`importedAt`/`symbol`; nur-A-Einträge intakt; `meta` =
  letzter Lauf (Lauf-Statistik, zählbar); alte „Volle-Ersatz"-
  Erwartung ersetzt (nie schwächen).
- Archiv (`archive.spec.ts`): Round-trip
  `archiveToSymbols(libraryToArchive(X)) == X` (alle Felder
  inkl. `raw`); ungültige Einträge (z. B. `symbol` kein Objekt,
  `name` leer) → `skipped` gezählt, kein Wurf; falsches
  `format`-Feld bzw. fremde `version` → `Error`; 0 gültige Einträge
  (leeres `symbols`) → `Error`.
- Vorschau (`render.spec.ts`): `renderSymbolPreview` — synthetisches
  Symbol (`line`/`rectangle`/`circle`/`arc` + `TEXT`): Primitive
  vorhanden (Typ), Texte ohne Rotierung (kein Rotation-Transform),
  viewBox = Geometrie-BBox ± 10 px, ohne Geometrie → 100×100,
  Farben/Dicken aus der übergebenen Config (nicht hartkodiert).
- Bibliotheks-Fenster (`schematic-viewer.spec.ts`): File-Menü
  „Bibliothek…" vorhanden → öffnet `[data-library]`; Zeilen mit
  `data-name`/`data-source`/`data-imported` (Sortierung aufsteigend,
  Anzahl); Suchfeld filtert live (case-insensitive Teilzeichenkette);
  Zeilen-Klick → `[data-library-preview]` mit `<svg>` (viewBox gem.
  Render-Tests); leere Bibliothek → Platzhalter-Zeile „keine Symbole".
- Settings (Task 29): „Export…" disabled bei leerer Bibliothek /
  enabled mit Symbolen (JSON-Download,
  `webspice-bibliothek-v1.json`); „Datei importieren…" mit `.json` →
  Merge (Statuszähler = Union; Liste enthält Einträge beider Quellen);
  ungültiges Archiv → Fehler-Panel, IDB-Zustand unverändert
  (Fake-IDB); „Bibliothek ansehen…" existiert nicht mehr (Task 29
  entfernt); Escape-Kette Bibliothek → Settings per DOM simuliert
  (erst Bibliothek, dann Settings).
- Drop `.json`: gültiges Archiv → Merge; Müll-JSON → Fehler-Panel,
  IDB-Zustand unverändert.

**2026-11-29, User-Request (Symbol-Korpora / WL-SIRW)** — WINDOW-
Toleranz + Korpus-Abdeckung:
- (a) 4-feldrige `WINDOW`-Zeilen (`WINDOW 0 17 -44 Left` — realer
  Fall `sym/Contrib/Wurth/Optoelectronics/IR+UV-LED/WL-SIRW.asy`,
  Zeile 19; nur `x`/`y`/Justifizierung, kein Size-Feld) → Parse
  **erfolgreich**, `visible = 2` (Default; Begründung: KiCad "Font
  Size Mapping" — `.asy`-Größe 0 wird als 2 behandelt; Korpus-
  Konvention `2`). 3-feldrige `WINDOW`-Zeilen → `MissingField`;
  6-feldrige und länger → `UnexpectedToken`.
- (b) **Korpus-Test `tests/corpus_asy.rs`**: alle `.asy` unter
  `sym/` (4806 Dateien) parse fehlerfrei; insgesamt 9509 `WINDOW`s
  (Slot 0: 4789 inkl. `WL-SIRW`, 1: 2, 3: 3706, 38: 807, 39: 81,
  40: 26, 123: 98); fehlendes `sym/` (z. B. CI ohne Korpus) →
  Test wird übersprungen, nicht fehlgeschlagen.
- (c) **Render-Abdeckung `render.spec.ts` (hermetisch/synthetisch)**:
  `AsySymbol` mit `properties` `{SpiceModel, Value2, SpiceLine2,
  Prefix, Description, ModelFile}` + Fenster in Slots 0/3/38/39/40/
  123 + `texts` + instanzierende `.asc` → exakt die Label-Texte der
  Slots 0/3/39 entstehen; keine der Metadaten-Strings erscheint in
  einem Text-Node (geparst, nicht gerendert).
- (d) **UTF-16-Dekodierung**: BOM-freies UTF-16LE und UTF-16BE (z. B.
  reale Zeile `Version 4` als `V\0e\0r\0…` bzw. `\0V\0e…`) parse
  fehlerfrei; UTF-16 mit BOM (`FF FE`/`FE FF`) ebenso; UTF-8 und
  cp1252-Verhalten bleiben unverändert (Bestands-Tests).
- (e) **GUI-Evidenz**: nach `npm run build-wasm` (ausgeliefertes
  `web/wasm/` trägt bis dahin den alten 5-Argumente-Parsen):
  Einzel-`.asy`-Upload (`sym/ADC/AD4695.asy`: `Value`+`SpiceLine`
  sichtbar, `SpiceLine2`/`Description` **nicht** sichtbar;
  `WL-SIRW.asy`: `InstName` `D` an (17, −44), `SpiceModel` **nicht**
  sichtbar) mit minimalem instanzierenden `.asc`; Screenshot(s) in
  `web/screenshots/`, s. „Evidence (GUI-Abnahme)".

**Ab Task 28 (Dialog-Header: Drag + ✕, `schematic-viewer.spec.ts`):**
- Alle 4 Dialoge (Settings, Bibliothek, Info, Wizard) haben eine
  `.dialog-header` (Titel + `.dialog-close-x` mit
  `aria-label="Schließen"`); der Footer-„Schließen"-Button bleibt
  vorhanden.
- ✕ schließt jedes Fenster (gleicher Pfad wie Footer-Button);
  Wizard-✕ → Wizard hidden, **Splash bleibt offen** (Task-26-
  Semantik).
- Drag: `pointerdown` (Button 0) auf der `.dialog-header` +
  `pointermove` auf Window → `transform: translate3d(…)` auf der
  Karte (Versatz = Pointer-Delta); Clamp an den Overlay-Grenzen
  (`max(0, (overlay − card) / 2)` pro Achse); `pointerup` beendet
  (Offset bleibt); zweiter Drag setzt vom aktuellen Offset fort.
- `pointerdown` auf dem ✕-Button bzw. nicht-primärer Button (1)
  starten **keinen** Drag.
- `pointercancel` beendet den Drag (`.is-dragging` entfernt,
  Transform bleibt stabil).
- Offset-Reset beim Schließen (alle Pfade): Reopen → kein Transform
  (zentriert).
- Splash: **keine** `.dialog-header`, **kein** `.dialog-close-x`
  (fix zentriert).

**Ab Task 29 (Settings „Bibliothek"-Sektion aufgeräumt,
`schematic-viewer.spec.ts`):**
- `.settings-actions` enthält **exakt** „Datei importieren…",
  „Verzeichnis…" (Shim → `canPickDirectory`), „Export…" (in dieser
  Reihenfolge); „Bibliothek entfernen" in `.settings-actions-remove`
  (abgesetzt); „Bibliothek ansehen…", „Zip…", „Archiv importieren…"
  nicht im Schattenbaum.
- „Datei importieren…": klickt `input[data-import-file-input]`
  (`accept=".zip,.json"`; Settings bleibt offen); Routing per
  Dateiendung — `.zip` (synthetisches Zip) → `importFromZip` (Settings
  schließt, Status/IDB wie Zip-Import), `.json` → `importFromArchive`
  (Merge, `archiveSuccess`-Zeile), fremde Endung (`.txt`) → ignoriert
  (kein Import, kein Fehler, Settings bleibt offen).
- **Ab Task 31 (i18n: Deutsch + Englisch, `schematic-viewer.spec.ts`)**:
  - Auto-Detection: `navigator.language = 'en-US'` + leeres localStorage →
    UI ist Englisch (Menü-Titel `File`, `Settings…`, `Open schematic`,
    `no symbol library` im Status); `navigator.language = 'de-DE'` + leeres
    localStorage → UI ist Deutsch (Menü-Titel `Datei`, `Einstellungen…`,
    `Schematic öffnen`, `keine Symbol-Bibliothek` im Status).
  - Persistenz: `setLanguage('en')` →
    `localStorage.getItem('webspice.language') === 'en'`; neue Page mit
    gespeichertem `en` + `navigator.language = 'de-DE'` → Englisch (gespeicherter
    Wert hat Vorrang vor `navigator.language`); umgekehrt für `de`.
  - Selector: Settings öffnen, `data-language-select` auf `en` setzen →
    `applyLanguage()` → alle UI-Texte Englisch (Menü, Buttons, Status,
    Wizard, Settings-Titel `Settings`, Bibliotheks-Titel `Library`); zurück
    auf `de` → Deutsch; Select-Wert bleibt synchron zur aktiven Sprache.
  - Sprachwechsel: bereits gerendertes SVG/Canvas-Inhalt bleibt erhalten
    (keiner Re-Render, kein Verlust imperativer SVG-Content).
  - Plural: Englisch `1 symbol` / `n symbols` (Bibliotheks-Status), Deutsch
    immer `n Symbole`.
  - Datumsformat: Englisch `en-US`-Format vs. Deutsch `de-DE`-Format in
    Settings-Status (`importiert: …`) und Bibliotheks-Liste-Importdaten.

**Ab Task 32 (Modell-Import + Archiv v2, `archive.spec.ts` /
`symbol-library.spec.ts` / `schematic-viewer.spec.ts`):**
- `archive.spec.ts`: `ARCHIVE_VERSION === 2`; Round-trip
  `archiveToLibrary(libraryToArchive(X, M, t))` == X + M (alle Felder
  inkl. `raw`, `version: 2`); **v1-Archiv** (ohne `models`) →
  Import mit leerer Modellmenge, keine Fehler; ungültige
  Modell-Einträge (`name` leer, `raw` kein String) → `skipped`
  gezählt, gültige Einträge verloren; `version: 3` → `Error`;
  0 gültige Einträge (leere `symbols` **und** `models`) → `Error`,
  aber leere `symbols` + ≥ 1 gültiges Modell → **kein** Fehler.
- `symbol-library.spec.ts`: Verzeichnis mit `.asy` + `lib/cmp/
  standard.dio` + `lib/sub/mylib.sub` + Top-Level `extra.cir` →
  Symbole **und** Modelle (Key = Basename **mit Endung**,
  lowercased; `raw` verbatim; `meta.models` gezählt); Modell-
  Endungen in anderen Ordnern (z. B. `lib/dio/x.dio`,
  `foo/x.dio`) **und** fremde Endungen an Top-Level
  **ignoriert**; Kollisionen → Walk-Reihenfolge (`lib/cmp` →
  `lib/sub` → Top-Level → `lib/sim` → Paarung, jeweils
  alphabetisch), späterer Eintrag gewinnt; Zip mit gleicher
  Struktur → gleiche Modelle (Entry-Pfad); Re-Import (Verzeichnis/
  Zip/Archiv) → Merge nach Name (gleicher Modell-Name überschreibt
  als Ganzes, andere bleiben); IDB-Migration v1 → v2: v1-DB mit
  Symbolen + `meta` → `loadLibrary()` öffnet Version 2, Symbole
  erhalten, `models`-Store existiert (leer); `clearLibrary()`
  leert auch `models`.
- `schematic-viewer.spec.ts`: Import mit Symbolen + Modellen →
  Statuszeile `Bibliothek: mylib · 1 Symbole · 1 Modelle`,
  Wizard-Erfolg `Erfolgreich: 1 Symbole · 1 Modelle aus mylib`,
  `archiveSuccess`-Zeile mit Modell-Zähler; Modell-only-Import
  (0 Symbole, ≥ 1 Modell) → Status `Bibliothek: mylib ·
  0 Symbole · 2 Modelle`, Export-Button **enabled**,
  Download-Name `webspice-bibliothek-v2.json`, Export-Status
  `Bibliothek exportiert (0 Symbole · 2 Modelle)`; Bibliothek ohne
  Modelle → bestehende Strings unverändert (Regression); i18n:
  en `1 model`/`n models`, de immer `n Modelle`.

**Ab Task 33 (`.op`-Simulation über `rgspice`, `src/lib.rs`-Tests /
`netlist.spec.ts` / `schematic-viewer.spec.ts`):**
- Rust `src/lib.rs`-Unit-Tests für `simulate_op`: Referenzfall
  `V1 1 0 5` + `R1 1 0 1k` → JSON mit `title: null`, `warnings: []`,
  Wellen in der rgspice-Reihenfolge: `v(1)` = 5, `v(0)` = 0, dann
  `i(R1)` ≈ +5e-3, `i(V1)` ≈ −5e-3 (je 1 Sample); Fehler-Durchreichung:
  rgspice-Message verbatim in `Error::Simulation`
  (z. B. `no analysis specified — stage S1 supports only '.op'`),
  `Display` = `simulation: <message>`; rgspice-`line`-Info bleibt in
  der Message enthalten (`… (line N)`).
- `netlist.spec.ts` (pure, synthetische ASTs + `AsySymbol`s):
  - Referenzschaltung (V/R, FLAG `0` + FLAG/Nummern-Net) → Netlist
    enthält die Bauteil-Zeilen (AST-Reihenfolge) mit korrekten
    Knotennamen, `0` als Referenzknoten und `.op`; unbeschriftete
    Nets auto-numeriert in Erstverwendungsreihenfolge.
  - `.op`-Synthese: kein `!`-TEXT → `.op` wird angehängt;
    vorhandenes `!.op` → **nicht** dupliziert; `!.tran 0 1m` →
    verworfen (seit Bugfix 2026-12-05, s. „Ab Bugfix 2026-12-05
    (Analysen-/K-Filter)").
  - SpiceLine (explizit): `?` + `InstName` → Substitution; `?` ohne
    `InstName` → Fehler; kein `?` → Zeile unverändert; weniger
    Knoten-Tokens (nach Namenseintrag) als Pins → Fehler.
  - Konnektivität: Wire-Ende ↔ Pin-Weltkoordinate (Orientation-
    Mapping inkl. R90/M0, exakte Koordinaten); FLAG auf
    Wire-Strecke benennt das Net; FLAG `0` → Referenzknoten;
    Flags gleichen Namens → **vereinigt** (ein Netz, auch bei physisch
    getrennten Wurzeln, Bugfix 2026-12-06); Konflikt nur bei
    verschiedenen Roh-Namen mit gleichem sanitisiertem Namen → erster
    FLAG (AST-Reihenfolge) gewinnt;
    BUSTAP als Verbindungspunkt; unauflösbare Symbole (nicht in
    `symbols`) → Fehler; aufgelöstes Symbol ohne Pins →
    übersprungen (keine Bauteil-Zeile).
- `schematic-viewer.spec.ts`:
  - Menü: Titel „Simulation" (de) / „Simulate" (en) zwischen View
    und Help; Eintrag „`.op`-Analyse starten" / „Run .op analysis";
    ohne geladenes Schematic `disabled`, nach Laden aktiv.
  - Simulations-Dialog: referenz-Schematic + gecachte
    `simulateOp()` (Stub, wie die WASM-Mocks der bestehenden
    Tests) → der Dialog bleibt offen und zeigt Dauer + OK + bei
    Erfolg den Operating-Point-Report `[data-sim-report]`
    (`V(1): 5.001 voltage`, `I(R1): 0.005 device_current`,
    `I(V1): -0.005 device_current` aus dem Referenz-Ergebnis,
    kein `.sim-error`); `warnings`-Sektion nur bei
    Einträgen; Generator-Fehler (z. B.
    fehlender `InstName` bei Synthese, s. „Ab Task 34") und
    rgspice-Fehler (`simulation: …`) → Fehler-Block im Dialog, keine
    Exception; Schließen per ✕ / Footer / Escape (Task-28-Konventionen).
  - i18n: alle neuen Strings für `de` **und** `en` in `i18n.ts`
    (Menü-Titel/-Eintrag, Fenster-Titel, Footer, Fehler-Rahmen,
    Warnungen).

**Ab 2026-12-07 (Simulations-Dialog mit Timer + Dauer,
`schematic-viewer.spec.ts`; User-Request „Timer + Dauer + OK,
max. 75 % Höhe"):**
- Lauf-Start: der Dialog öffnet **sofort** im Running-Zustand —
  `.sim-run` mit Busy-Text (`simBusy`), `[data-sim-timer]`
  (Format `1,2 s`/`1.2 s`) und `.sim-busy-bar-fill`; „OK"
  (`[data-sim-ok]`) ausgeblendet.
- Lauf-Ende (Erfolg/Warnung/Fehler): der Running-Zustand ist weg;
  `[data-sim-duration]` zeigt die Dauer (de „Dauer: X,X s",
  en „Duration: X.X s"); „OK" eingeblendet; der Dialog bleibt
  **offen** (auch bei Erfolg ohne Warnungen — früher: Fenster blieb
  zu). Fehler-/Warnungs-Inhalte stehen unter der Dauer-Zeile.
- Timer-Live: während eines Laufs (WASM-Mock `hold` wartet ~300 ms)
  tickt `[data-sim-timer]` (> `0,0 s`); nach Ende kein
  Rest-Interval (Dauer final).
- Schließen **während** des Laufs (✕): der Dialog bleibt am Ende zu
  (kein Wieder-Aufpoppen); danach öffnet ein neuer Lauf wieder.
- Hygiene: nach fehlgeschlagenem Lauf räumt ein erfolgreicher Lauf
  den Body auf (kein veralteter `[data-sim-error]`; Body = nur
  Dauer-Zeile).
- CSS: `.sim-window` `max-height: min(75vh, 100%)` +
  `overflow-y: auto` (viele Fehlermeldungen scrollbar) — per DOM-/
  Stylesheet-Inspektion abgedeckt, kein jsdom-Layout-Test.

**Ab 2026-12-07 (Operating-Point-Report statt Netlist-Box,
`op-report.spec.ts` / `schematic-viewer.spec.ts`; User-Request
„Ergebnis statt Netlist", Vergleichsformat `Lumex_op_ltspice.txt`):**
- `op-report.spec.ts` (pure, synthetische `SimulationResult`s):
  `formatOpNumber` — Ganzzahl ohne Dezimalstellen (`320`, `-15`,
  `0`); bis 6 signifikante Stellen, nachgestrichene Nullen
  abgeschnitten (`224.7`, `5.001`); Dezimal- vs. Exponent-Grenze
  (Exponent −4 → Dezimal `0.000113092`, −5 → Exponent
  `8.94684e-005`; Exponent 5 → Dezimal, 6 → Exponent
  `1.23457e+006`); Exponent null-gepuffert auf mind. 3 Stellen
  (`e-005`, `e-020`, `e+006`); Mantissen-Nullen abgeschnitten;
  negatives Vorzeichen. `formatOpReport` — eine Zeile je Welle in
  rgspice-Reihenfolge, Wellenname großgeschrieben (`v(1)` →
  `V(1): 5.001 voltage`, `i(V1)` → `I(V1): -0.005 device_current`).
- `schematic-viewer.spec.ts`: der Erfolgs-Test prüft
  `[data-sim-report]` statt der entfernten Netlist-Box
  (`[data-sim-netlist]` existiert nicht mehr), Überschrift
  „Operating Point", kein `.sim-error`.

**Ab Task 34 (SpiceLine-Synthese, `netlist.spec.ts` /
`schematic-viewer.spec.ts`):**
- `netlist.spec.ts` (pure, synthetische ASTs + `AsySymbol`s):
  fehlende **oder leere** `SpiceLine` (beide Quellen) →
  synthetische Zeile: `InstName` + Knotenreferenzen in
  **`SpiceOrder`-Reihenfolge** (stabiles Sortieren nach numerischem
  Pin-`SpiceOrder`; Fallback auf die Pin-Array-Ordnung, wenn ein Pin
  keinen gültigen numerischen Wert hat) + `Value` (Instanz-`Value`-
  Attribut vor `.asy`-`Value`-Eigenschaft, jeweils getrimmt; in
  beiden Quellen leer/fehlend → Zeile **ohne** Wert-Token, **kein**
  Generator-Fehler); fehlendes/leeres `InstName` im Synthese-Pfad →
  Fehler `SpiceLine requires an InstName for instance (symbol
  "<name>")`; explizite `SpiceLine`-Zeilen bleiben unverändert
  (es gibt keinen `missing SpiceLine`-Fehler mehr).
- `schematic-viewer.spec.ts`: Generator-Fehler-Fixtures = `res` ohne
  `SpiceLine` + Instanz **ohne** `InstName` → Fehler-Block
  `Netlist-Fehler: SpiceLine requires an InstName for instance (symbol
  "res")` (de) bzw. `Netlist error: …` (en); Synthese-Erfolg:
  `res`-Instanz ohne `SpiceLine` (mit `InstName` + `Value`) →
  Netlist `V1 1 0 5` + `R1 1 0 2k` an `simulateOp`.

**Ab Task 35 (parameter-only SpiceLines, `netlist.spec.ts`):**
- `netlist.spec.ts` (pure, synthetische ASTs + `AsySymbol`s):
  - Block-Symbol (asy `SpiceLine R=1Meg Val=50`, ohne `Prefix`, ohne
    `Value`) → `XR9 1 2 3 pot params: R=1Meg Val=50` (X-Präfix,
    Subcircuit-Name = Symbolname, `params:`-Klausel).
  - Block-Symbol + Instanz-`Value R=2Meg` →
    `XP10 1 2 3 pot params: R=2Meg R=1Meg Val=50` (Value zuerst).
  - Block-Symbol + Instanz-`SpiceLine`-Override (`R=2Meg`) →
    `XR9 1 2 3 pot params: R=2Meg` (Tokens der gewählten Zeile).
  - Block-Symbol mit `Prefix X` + `Value` (capmeter, 5 Pins) →
    `XC41 9 10 11 12 13 capometer current=1m freq=3Meg C=.5µ Q=.25`
    (Name = `Value`, Tokens verbatim, kein `params:`, `µ` verbatim).
  - Block-Symbol mit `Prefix X` **ohne** `Value` → `XX1 1 0 R=1k`
    (kein Name-Token, **kein** Generator-Fehler).
  - kein Block-Symbol, asy ohne `SpiceLine`, Instanz `SpiceLine
    Rser=100` + `Value 1m` → `L4 1 0 1m Rser=100` (Append); ohne
    `Value` → `L4 1 0 Rser=100`.
  - Block-Symbol ohne `InstName` → Fehler `SpiceLine requires an
    InstName for instance (symbol "pot")`.

**Ab Task 36 (Import/Export UX, `pin-direction.spec.ts`,
`export.spec.ts`, `symbol-library.spec.ts`, `schematic-viewer.spec.ts`):**
- `pin-direction.spec.ts` (pure, synthetische `AsySymbol`s):
  - Achsenparallele Linie je Richtung: `right`/`left`/`up`/`down`
    (Richtung = Vektor vom anderen Endpunkt zur Pin-Position;
    `up` = dy < 0 im Bildschirm-System).
  - Diagonale Linie (dx ≠ 0 und dy ≠ 0) → `null` (ignoriert).
  - Keine Linie an der Pin-Position → `null`.
  - Mehrere passende Linien → erste in `graphics`-Reihenfolge
    gewinnt.
  - Epsilon: Endpunkt in ~1e-7-Abstand zählt als Treffer.
  - `pinDirections()` liefert ein Array über alle Pins.
- `export.spec.ts` (pure):
  - `symbolCategory`: `resistor` → `res`, `voltage` → `vol`,
    `1n4148` → `n`, `ad823` → `ad`, `my-sym` → `mys`, `x` → `x`,
    `123` → `""`, Uppercase-Input (`AD4130`) → `ad`.
  - `groupLibraryForExport`: Gruppe pro Kategorie (Sortierung,
    Zähler), Modell-Mapping via `SpiceModel` (mit und ohne Endung,
    mit Pfad), Modell in mehreren Kategorien → alphabetisch erste,
    unzugeordnetes Modell → Gruppe „Modelle", leere Eingaben.
- `symbol-library.spec.ts`: `importFromDirectory(..., onProgress)` —
  Callback wird pro `.asy` mit steigendem `done` und konstantem
  `total` (= Anzahl der gefundenen `.asy`) gerufen; ohne Callback
  unverändertes Verhalten.
- `schematic-viewer.spec.ts`:
  - Settings „Verzeichnis…" → Wizard öffnet sich auf Schritt 2
    (Quelle vorausgewählt) **über** dem Settings-Fenster;
    `AbortError` → Wizard bleibt in Schritt 1, kein Fehler.
  - Mid-run Verzeichnis-Import (Wizard Schritt 3): synchron nach
    „Import starten" → Throbber inaktiv, Balken hidden; nach
    `onProgress`-Callback → Balken sichtbar (`done/total (pct %)`,
    Füllung `width: %`); nach Erfolg hidden.
  - Wizard-Abschluss aus Settings („Fertig"/„Später") schließt nur
    den Wizard, Settings bleibt offen.
  - „Export…" öffnet das Export-Fenster (Kategorie-Zeilen mit
    Checkboxen, default angekreuzt, Zähler); Escape schließt zuerst
    das Export-Fenster, dann Settings (Ketten-Reihenfolge).
  - „Exportieren" lädt nur die ausgewählten Kategorien (Symbol-/
    Modell-Mengen im Download-JSON); „Exportieren" ist deaktiviert,
    wenn keine Kategorie angekreuzt ist.

**Ab Bugfix 2026-12-04 (Basename-Lookup für Pfad-`SYMBOL`-Namen,
`render.spec.ts`, `netlist.spec.ts`, `schematic-viewer.spec.ts`):**
- `renderSchematic` mit `SYMBOL Misc\\triode` (Doppel-Backslash wie in
  LTspice-Exporten; auch Einzel-Backslash `Misc\triode` und `/`-Variante
  `Misc/triode`) + Bibliothekseintrag `triode` → Symbol wird als
  aufgelöst gerendert (keine Platzhalter-Box).
- Grid-Points/Unconnected-Pins: Pins des pfad-qualifizierten Symbols
  tragen zu Junction-Matrix und Pin-Markern bei (Lookup wie oben).
- `symbolLookupKey('Misc\\triode')` → `triode`; bleibt das letzte Segment
  leer (z. B. `'Misc\\'`) → voller getrimmter Name; reine Namen
  unverändert.
- `generateNetlist` mit pfad-qualifiziertem Symbolname + Bibliothekseintrag
  `triode` → aufgelöst (Bauteil-Zeile statt Fehler); unauflösbarer Name →
  Fehlermeldung nennt weiterhin den **vollen** Namen.
- Viewer-Auflösungsstatus (`Symbole: n/n`) zählt pfad-qualifizierte
  Symbole als aufgelöst.

**Bugfix 2026-12-04 (Include-Einbindung aus dem Modell-Store,
`netlist.spec.ts`):**
- `!.lib MaxTubes.lib` + `models`-Map mit Key `maxtubes.lib` →
  Direktive wird durch den Dateiinhalt ersetzt (verbatim, zeilenweise);
  `.include` und `.inc` ebenso; nicht-Includes (z. B. `.param`, `.op`)
  bleiben unverändert.
- Dateiname ohne Endung (`!.lib maxtubes`) → Fallback-Endungen
  `.lib`/`.sub`/`.mod`/`.cir` (erste Trefferreihenfolge).
- Umschließende Anführungszeichen (`!.lib "MaxTubes.lib"`,
  `!.inc 'x.lib'`) → werden für den Lookup entfernt.
- Verschachtelung: Modelldatei-Inhalt enthält selbst eine
  Include-Direktive → wird rekursiv expandiert; Zyklus (`a.lib`
  included `b.lib`, `b.lib` included `a.lib`) → jede Datei nur einmal
  eingebettet, kein endloses Rekursion.
- Kein Treffer (Datei nicht in `models`) oder `models` weggelassen →
  Direktive bleibt unverändert im Netlist (rgspice-Fehler downstream,
  **kein** Generator-Fehler).

**Bugfix 2026-12-04 (Subckt-Deduplizierung, `netlist.spec.ts`):**
- Eingebetteter Modelldatei-Inhalt definiert einen `.subckt`-Block doppelt
  (gleicher Name, z. B. `ECL802T`) → zweiter Block (von `.subckt`-Zeile
  bis zur zugehörigen `.ends` inklus.) entfällt, erster bleibt erhalten;
  der Netlist-Text enthält den Namen nur einmal.
- Case-Variante (`.subckt Foo` + `.subckt foo`) → beide bleiben (rgspice
  vergleicht Subckt-Namen case-sensitiv); exakter Case-Dublett → zweiter
  Block verworfen.
- Verschiedene Subckt-Namen → unverändert (nichts verworfen).
- Dublett über zwei verschiedene Modelldateien verteilt → zweiter Block
  entfällt ebenfalls (Dedupe arbeitet auf der gesamten finalen
  Direktiven-Liste, unabhängig von der Quelle der Blöcke).
- Verschachtelter Dublett-Block (inneres `.subckt` im verworfenen Block)
  → äußere `.subckt`-Zeile bis zur zugehörigen `.ends` inkl. aller
  inneren `.ends` entfällt (Tiefenzähler).
- `.op`-Synthese unberührt: Dedupe läuft vor der `.op`-Prüfung; fehlt
  `.op`, wird er weiterhin angehängt.

**Bugfix 2026-12-04 (Kommentar-Stripping, `netlist.spec.ts`):**
- Bug-Case `!.param PRIML=392.5 ; TOTAL PRIMARY L (FROM SPECS).` →
  `.param PRIML=392.5` (Inline-Kommentar entfernt, Zeile ohne Resttoken).
- Reine Kommentarzeile (`; hello` als TEXT-Direktive) → entfällt
  komplett; `!.op ; Hinweis` → `.op` (und zählt als vorhandenes `.op`,
  kein zweites angehängt).
- Modelldatei-Inhalt mit `;`-Inline-Kommentaren → Kommentare werden
  zeilenweise entfernt (gilt rekursiv auch für verschachtelte Includes).
- `;` innerhalb `"`-Strings (z. B. `.param X="a;b"`) → unverändert
  erhalten; nicht terminiertes `"` schützt den Rest der Zeile.
- Include-Direktive mit Trail-Kommentar (`!.lib MaxTubes.lib ; note`) →
  wird trotzdem eingebunden (Kommentar steht vor dem Filename-Lookup).

**Bugfix 2026-12-04 (Subckt-Auflösung aus Modellen,
`netlist.spec.ts`):**
- X-Zeile ohne `Prefix X` (Subckt-Name = Symbolname, z. B. `pot_log`)
  + Modell, das den Subckt definiert → `.subckt`-Block wird inline
  eingebunden (Direktiven-Phase, vor Deduplizierung), X-Zeile
  unverändert.
- `Prefix X` + `Value` = Subckt-Name → gleiche Auflösung; `Prefix X`
  ohne `Value`-Token → kein Name, keine Auflösung (rgspice-Fehler
  downstream).
- Name in keiner Modelldatei → unverändert (rgspice `unknown
  subcircuit` downstream); ohne `models`-Parameter → unverändert
  (rückwärtskompatibel).
- Mehrere Dateien definieren den Namen → erste in Map-Reihenfolge
  gewinnt; Name bereits definiert (auch durch eingebundenen `.lib`-
  Include) → keine Einbindung.
- Modelldatei mit `;`-Kommentaren und verschachteltem `.include` →
  regulärer Einbindungspfad (Stripping + Rekursion über
  `emitDirective`).
- Definiert eine eingebundene Datei (direkt oder über ihren
  verschachtelten `.include`) einen **weiteren** fehlenden Namen →
  auch dieser löst sich auf; beide `.subckt`-Definitionen stehen im
  Netlist (Stabilitäts-Wiederholung).

**Bugfix 2026-12-05 (`lib/sim`-Import + Block-Symbol-Extraktion,
`symbol-library.spec.ts` / `block-extract.spec.ts`):**
- `symbol-library.spec.ts`: Verzeichnis mit `lib/sim/pot_log.asc` →
  das `.asc` wird verbatim als Modell erfasst (Key `pot_log.asc`,
  Abschnitt 3 der Walk-Reihenfolge); Top-Level-`.asc` bleibt Plan
  (**kein** Modell — `asc` ist nicht in den Top-Level-Endungen);
  `.asc` in anderen Ordnern (`lib/dio/x.asc`, `foo/x.asc`) ignoriert.
- `block-extract.spec.ts` (purer Kern, geparster AST injiziert):
  - Plan wie `pot_log.asc` (Resistoren `{Ra}`/`{Rb}`, `!.param`-TEXTs,
    FLAGs `1`/`2`/`3`) + Symbol `pot_log` (3 Pins, `PinName`/
    `SpiceOrder` 1–3) → `.subckt pot_log 1 2 3`-Block: Bauteil-Zeilen
    mit Net-Namen, `.param`-Zeilen ohne `!` erhalten, `.op` des Kind-
    Plans entfernt, `.ends` am Ende; der `models`-Eintrag wird
    ersetzt, die Eingabe-Map sonst unverändert.
  - Kein Plan (erste Nicht-Leere-Zeile ≠ `Version 4`, Parse-Fehler)
    oder Symbol-Basename nicht in `symbols` → Eintrag unverändert.
  - Pin ohne `PinName` → Fehler `block subcircuit '<name>' pin <k>
    has no name`; Pin ohne passendes Net-Label → Fehler
    `block subcircuit '<name>' pin <k> has no net label '<PinName>'`
    (k = 1-basierte Position in `pinOrder()`-Reihenfolge).
  - Port-Reihenfolge = `pinOrder()` (SpiceOrder-Sortierung), nicht
    die Reihenfolge des `pins`-Arrays.
  - Kind-Plan enthält ein eigenes Block-Symbol → rekursive
    Expansion; Zyklus (Plan `a` enthält `b`, `b` enthält `a`) →
    Fehler `recursive block '<name>'`.
  - `netsFromAst` (aus `netlist.ts` ausgegliedert, geteilte
    Net-Maschine): Net-Namen/Auto-Nummerierung wie im Generator —
    Generator-Tests decken die Semantik weiter ab.

**Bugfix 2026-12-05 (Paarungs-Regel, `symbol-library.spec.ts`):**
- `symbol-library.spec.ts`:
  - Verzeichnis mit `lib/sym/pot_log.asc` + `lib/sym/pot_log.asy`
    (gleicher Ordner) → das `.asc` wird als Modell erfasst (Key
    `pot_log.asc`, Abschnitt 4) **und** das Symbol `pot_log`
    gespeichert; Top-Level-Paar `foo.asc` + `foo.asy` → Modell;
    case-insensitive Paarung (`POT_LOG.ASC` + `pot_log.asy`).
  - `.asc`, dessen gleichnamiges `.asy` in einem **anderen** Ordner
    liegt (Jig-Muster: `examples/jigs/x.asc` + `lib/sym/x.asy`) →
    **ignoriert** (bleibt Plan); defekter `.asy` (`PARSE_ERROR`)
    aktiviert das Paar trotzdem (datei-existenzbasiert, nicht
    parse-basiert) → Modell erfasst, Symbol nicht gespeichert.
  - Kollision `lib/sim/pot.asc` + gepaartes `lib/sym/pot.asc`
    (+ `lib/sym/pot.asy`) → späterer Eintrag (Abschnitt 4) gewinnt.
  - Zip-Variante: `lib/sym/pot_log.asc` + `lib/sym/pot_log.asy` →
    Modell (Entry-Pfad).

**Bugfix 2026-12-05 (Netz-Namen mit illegalen Zeichen,
`netlist.spec.ts` / `block-extract.spec.ts`):**
- `netlist.spec.ts`: `sanitizeNetName` (Unit): legale Zeichen
  unverändert, `+` → `_2b`, `-` → `_2d`, `+5V` → `_2b5V`, `0` → `0`;
  FLAG `a b!` → `a_20b_21` und FLAG `---` → `_2d_2d_2d` (Mapping,
  nicht Entfernen; kein „bleibt nichts übrig"-Fall mehr).
- `netlist.spec.ts`: FLAGs `+`/`-` (fuse2-Muster) → Bauteil-Zeile mit
  `_2b`/`_2d` als Knotennamen.
- `block-extract.spec.ts`: Plan mit `+`/`-`-FLAGs (fuse2-Muster) +
  Pins `+`(1)/`-`(2) → `.subckt fuse2 _2b _2d` + Körperzeilen +
  `.ends`; Pin `A` matcht Flag `a` (case-insensitiv) → Port ist `a`
  (gesanitizter FLAG-Name, nicht der rohe Pin-Name).

**Bugfix 2026-12-05 (Analysen-Filter im Netlist-Generator,
`netlist.spec.ts`; Task 38: `K`-Zeilen gehen durch):**
- `!.tran 0 1m` → Zeile verworfen (stille Filterung, s.
  „Netlist-Generator" → „`.op`-Synthese"); `.op` wird angehängt,
  da keine `.op`-Direktive übrig bleibt.
- `.ac 1 100` / `.dc V1 0 5` / `.noise V1` / `.tf V1` → ebenso
  verworfen; Groß-/Kleinschreibung egal (`.TRAN`, `.Ac` …).
- Nicht-Analysen-Direktiven bleiben unberührt: `!.param X=5`,
  `!.op`, unauflösbare `!.inc missing.lib` (bleibt verbatim, rgspice
  meldet den Fehler).
- `K`-Zeilen (ab Task 38): `!K1 L1 L2 1` und `!k2 L1 L2 1` →
  **durchgelassen** (rgspice R11; für `.op` numerisch irrelevant);
  ein bloßes `k` ebenfalls durchgelassen (rgspice-Validierungsfehler
  downstream).
- Einbettung: `.lib`-Expansion aus einer Modelldatei mit
  `.tran`-/`K`-Zeilen → `.tran` entfällt, `K`- und `.model`-Zeilen
  bleiben; `.op`-Synthese unangetastet.

**Ab Task 37 (Prefix-basierte Synthese, `netlist.spec.ts`):**
- Triode-Synthese (`Prefix X`, `InstName V1a`, `Value 12AX7`, 3 Pins)
  → `XV1a <Pin-Knoten> 12AX7` (Präfix unbedingt vor den verbatimen
  Instanznamen; Value = Subcircuit-Name und in `referenced`).
- `Prefix X` + InstName, der schon mit `X` beginnt (`X9`) → `XX9 …`
  (unbedingtes Voranstellen, per `-netlist`-Probe verifiziert).
- `Prefix X` ohne `Value` → `XV1a <Knoten>` ohne Name-Token, **kein**
  Generator-Fehler.
- `Prefix J` (Jumper, 2 Pins, ohne `Value`) → `JW1 <Knoten> <Knoten>`.
- Prefix fehlt / leer / sonstiger Wert (z. B. `R`) → `InstName`
  verbatim unverändert (kein Präfix-Zusatz).
- `Lumex`-nahes Fixture (`Misc\\triode`, `InstName V1a`, `Value
  12AX7`) → X-Zeile statt `V1a …` (der Task-37-Defektfall).

**Ab Task 39 (Mehrfehler-Sammlung im Netlist-Generator,
`netlist.spec.ts` / `block-extract.spec.ts` /
`schematic-viewer.spec.ts`):**
- `netlist.spec.ts`: zwei oder mehr defekte Instanzen → `errors`
  enthält **alle** Meldungen in AST-Reihenfolge (kein Early
  Return); defekte Instanzen erzeugen keine Bauteil-Zeile,
  gültige Instanzen ringsum werden weiterhin emittiert.
- `netlist.spec.ts`: einzelner Fehler → `errors` ist eine Liste
  mit einem Eintrag (Wortlaut wie vor Task 39).
- `block-extract.spec.ts`: mehrere fehlerhafte Einträge → alle
  Fehler gesammelt (dedupliziert), Einträge bleiben verbatim.
- `schematic-viewer.spec.ts` (de + en): Fixture mit mehreren
  Generator-Fehlern → Fehler-Block mit Überschrift
  „Netlist-Fehler (N)" / "Netlist errors (N)" und je einer Zeile
  pro Fehler.

**Ab Task 40 (`simulate_op_collect`, rgspice-R10-Brücke,
`src/lib.rs`-Tests / `schematic-viewer.spec.ts`):**
- Rust `src/lib.rs`-Unit-Tests für `simulate_op_collect`:
  (1) Erfolgsfall → JSON **identisch** zu `simulate_op`
  (gemeinsamer Builder); (2) Netlist mit mehreren Parse-Fehlern →
  `Err` mit **allen** gesammelten Meldungen (Anzahl, Deckzeilen-
  Reihenfolge, je `(line N)`); (3) Solver-Fehler (z. B. fehlendes
  `.op`) → `Vec` eines Elements (rgspice-Semantik).
- `schematic-viewer.spec.ts`: Mock `simulateOpCollect`
  (`simState.error: string | string[] | undefined`); String-Wurf →
  bestehende Einzel-Block-Anzeige (Regression); Array-Wurf (2 Einträge)
  → Fehler-Block „Simulations-Fehler (2)" / "Simulation errors (2)"
  mit `ul[data-sim-errors]` und 2× `li[data-sim-error-line]`
   (Reihenfolge wie im Array).

**Ab 2026-12-06 (Ergebnis-Darstellung auf dem Plan,
`dataflag.spec.ts` / `schematic-viewer.spec.ts`):**
- `parseDataFlags`: `DATAFLAG x y "expr"` → `{x, y, expr}` in
  Datei-Reihenfolge; ungequotete Expression → Rest der Zeile; andere
  Extras (`IOPIN`, `WINDOW`, Defektzeilen) ignoriert; fehlende/ungültige
  Koordinaten → Zeile entfällt; keine DATAFLAG → leere Liste.
- `evalDataFlag`: `round($*10)/10` mit `$=320.04` → `320`; `round($)`
  mit `$=-15.0` → `-15`; Präzedenz/Klammern (`2+3*4` → `14`, `(2+3)*4`
  → `20`); unäres Minus (`-$*2`); `min`/`max` (2 Argumente);
  unbekannte Funktion (`foo($)`), Syntaxfehler (`2+`), Division durch 0
  → `null`.
- `formatDataFlagValue`: Ganzzahl → Ganzzahl-String; `320.0` → `320`;
  `0.123456` → `0.1235` (4 Nachkommastellen, nachgestrichene Nullen
  abgeschnitten).
- Viewer: DATAFLAG in `extras` → `<g data-sim-labels>` nach dem Plan-
  Laden mit je einem `???`-Text pro DATAFLAG; nach erfolgreichem `.op`:
  DATAFLAG auf einem Netz mit Ergebnis → formatierter Wert **mit
  ` V`-Suffix**; Netz nicht im Ergebnis → `???` (ohne Suffix).
- `netsFromAst`/`nameAtPoint` (Bugfix 2026-12-07): DATAFLAG in `extras`
  **mitten auf einem Wire-Segment** → `nameAtPoint` liefert den
  Netznamen des Segments (Endpunkt-Union); Punkt **ohne** Wire unter
  ihm → wie `nameAt` (isoliert, eigener Auto-Name); `nameAt` selbst
  unverändert (Pin in der Wire-Mitte bleibt ohne BUSTAP getrennt,
  generierte Netlist identisch mit/ohne DATAFLAG in `extras`).
- Viewer (Bugfix 2026-12-07): DATAFLAG mitten auf einem Wire → nach
  erfolgreichem `.op` der Segment-Netzwert (nicht `???`).
- Viewer: nach fehlgeschlagenem Lauf (Fehler-Block im Fenster-Body)
  und erfolgreichem Lauf **ohne** Warnungen → Fenster geschlossen
  **und** Body geleert (kein `[data-sim-error]` mehr im DOM).
- Viewer (Label-Ausrichtung, 2026-12-06): Draht nur rechts vom Punkt →
  `text-anchor: end`; nur links → `start`; senkrecht/beide Richtungen/
  kein Wire → `middle`.
- Viewer: Erfolg → Simulations-Fenster bleibt geschlossen
  (`[data-sim]` hidden), keine Ergebnistabelle; Erfolg mit `warnings` →
  Fenster öffnet nur mit Warnungs-Sektion.
- Viewer: Progress-Karte `[data-sim-busy]` (mit Balken-Element) während
  des Laufs sichtbar, nach Erfolg und nach Fehler ausgeblendet.
- Viewer: Hover-Ziele (`[data-sim-hits]`) pro Wire/FLAG vorhanden; Hover
  über einem Netz mit Ergebnis → `[data-sim-hint]` sichtbar mit Netz-
  Name + `v(…) = …`; ohne Ergebnis → ausgeblendet.

### Changelog
- 2026-12-08 - Code-Sprache komplett auf Englisch (Task 41): alle
    deutschen Kommentare und `it()`/`describe()`-Beschreibungen in `web/`
    sowie deutsche Test-Meldungen in Rust (`src/parser.rs`,
    `tests/corpus_asy.rs`, `tests/integration.rs`) übersetzt; keine
    Logik-, Assert- oder Namensänderungen. Ausnahmen (bewusst deutsch):
    Werte in `i18n.ts` (UI-Übersetzungen), Assert-Strings, die echte
    deutsche UI-Ausgabe prüfen, deutsche Fehlermeldungen in `zip.ts`/
    `archive.ts` (werden von den Specs geprüft), Status-Literale
    (z. B. `keine Symbol-Bibliothek`, `Import läuft…`), Testdaten/Fixtures
    und Doku-Abschnittsnamen in Anführungszeichen. Sprachkonvention:
    Code (Kommentare, Testbeschreibungen, Fehlermeldungen) ist Englisch,
    die Doku bleibt Deutsch.
- 2026-12-07 - `build-wasm` von `--dev` auf `--release` umgestellt
    (User-Request „deutlich unter eine Sekunde"): Messungen mit rgspice
    R18 (Lumex-Netlist, nativ): Release 66 ms vs. Debug 1,10 s — der
    Browser-Lauf (`--dev`-WASM, ca. 4,5 s) wurde dominiert vom
    unoptimierten Build (92 % der Zeit in `load_exprs`, s. R18-Profiling
    in rgspice `docs/open-tasks.md`), nicht vom WASM an sich.
    Erwarteter Browser-Wert nach Umstellung: deutlich unter 1 s.
- 2026-12-07 - Operating-Point-Report im Simulations-Dialog ersetzt
   die Netlist-Box (User-Request „Ergebnis statt Netlist";
   Vergleichsformat der LTspice-Error-Log-Datei
   `Lumex_op_ltspice.txt`): bei erfolgreichem `.op`-Lauf zeigt der
   Dialog unter der Dauer-Zeile `section.sim-report` +
   `pre[data-sim-report]` — je Welle eine Zeile
   `V(<node>): <Wert> voltage` / `I(<name>): <Wert> device_current`
   (rgspice-Reihenfolge: erst `v(…)`, dann `i(…)`; Wellenname
   großgeschrieben), Zahlen bis 6 signifikante Stellen mit
   abgeschnittenen Nullen, Exponent-Form bei Exponent < −4 oder ≥ 6,
   Exponent mind. 3 Stellen (`e-005`). Neues pure Modul
   `web/src/sim/op-report.ts` (`formatOpNumber`, `formatOpReport`) +
   `op-report.spec.ts`; i18n: `simNetlist` entfernt, `simOpPoint`
   (de/en „Operating Point") neu; `showSimResult` ohne
   `netlist`-Parameter; CSS `.sim-netlist` → `.sim-report`.
   Limitierung: keine `Ix(<subckt>:<pin>)`-Zeilen (rgspice liefert
   keine Subckt-Pin-Ströme; Nachfolger R17 in
   `D:/rust/rgspice/docs/open-tasks.md`, rgspice read-only). Doku:
   „Ergebnis-Darstellung auf dem Plan", „Verhalten
   `<schematic-viewer>`" → „Simulations-Dialog", „Required test
   cases", „Evidence (GUI-Abnahme)" (Screenshot
   `simdialog-opreport-2026-12-07.jpeg`); Tests:
   `op-report.spec.ts` (13), `schematic-viewer.spec.ts`
   (Gesamt-Suite 443 grün).
- 2026-12-07 - Netlist im Simulations-Dialog bei Erfolg (User-Request):
   bei **erfolgreicher** `.op`-Simulation zeigt der Dialog unter der
   Dauer-Zeile die generierte Netlist in einer scrollbaren Box
   (`section.sim-netlist` + `pre[data-sim-netlist]`, Generator-Output
   verbatim) — **nicht rot** (Theme-Textfarbe `#ECE5DA`, Monospace,
   `max-height: 30vh` + `overflow: auto`); bei Fehlern weiterhin nur
   der Fehler-Block. Neuer i18n-Key `simNetlist` (de/en „Netlist").
   Kein Rust-Change. Doku: „Ergebnis-Darstellung auf dem Plan",
   „Verhalten `<schematic-viewer>`" → „Simulations-Dialog",
   „Required test cases", „Evidence (GUI-Abnahme)" (Screenshot
   `simdialog-netlist-2026-12-07.jpeg`); Tests:
   `schematic-viewer.spec.ts` (430 grün).
- 2026-12-07 - Simulations-Dialog mit Timer + Dauer + „OK"
   (User-Request): Busy-Karte und Simulations-Ergebnisfenster zu
   **einem** Dialog vereinigt — der `.op`-Lauf öffnet den Dialog
   sofort im Running-Zustand (Busy-Text „rechne …" + Live-Timer
   `[data-sim-timer]`, 100-ms-Intervall, Format `1,2 s`/`1.2 s` +
   indeterminate Balken); am Ende bleibt der Dialog **offen**
   (Erfolg/Warnung/Fehler) mit Dauer-Zeile `[data-sim-duration]`
   (i18n `simDuration`) + Footer-„OK" (`[data-sim-ok]`, i18n
   `simOk` ersetzt `simClose`); Fehler-/Warnungs-Inhalte stehen im
   Dialog unterm Box. Schließen **während** des Laufs (✕/Escape) →
   der Dialog bleibt zu (kein Wieder-Aufpoppen). `.sim-window`:
   `max-height: min(75vh, 100%)` (75 % Viewport-Höhe, Fehlerlisten
   scrollbar). Progress-Karte `[data-sim-busy]` entfernt; Timer
   tickt nicht während des blockierenden WASM-Aufrufs (Dauer via
   `performance.now()` exakt). Kein Rust-Change. Doku: „Ergebnis-
   Darstellung auf dem Plan", „Verhalten `<schematic-viewer>`",
   „Required test cases", „Evidence (GUI-Abnahme)"; Tests:
   `schematic-viewer.spec.ts` (429 grün).
- 2026-12-07 - README/Lizenz (User-Request): englische `README.md`
  neu angelegt (Features, Architektur, Build, Live-Demo-Link,
  Screenshot `web/screenshots/gh-pages-live.png`); `LICENSE` (MIT,
  Copyright 2026 Simon Bethke) + `THIRD-PARTY-LICENSES.md` (BSD-3-
  Notice für rgspice/ngspice im WASM-Bundle) added; `Cargo.toml`
  ergänzt um `license = "MIT"` und `repository` (bebt die
  wasm-pack-Warnung „Optional fields missing"). Kein Code-Change.
  Doku: „Projektstruktur".
- 2026-12-07 - Repo-Aufräumen (User-Request): (1) Beispiel-Pläne im
  Root (`Lumex.asc`, `jtk3.asc`, `Elemetar_Terra_15W_MKII.asc`)
  enttrackt (`git rm --cached`, lokal behalten) und per `/*.asc` in
  `.gitignore` ausgeschlossen — `tests/fixtures/*.asc` (Integrations-
  Fixtures) bleiben getrackt; (2) Wegwerf-Verzeichnis `tmp/`
  (Alt-Notizen + zwei Einmal-Skripte aus November 2026) entfernt und
  `tmp/` ignoriert; (3) Root-`splash/` mit zwei Flux3-Zwischenbildern
  (~3,6 MB, Entwürfe für `web/splash/splash.png`) komplett gelöscht.
  Kein Code-Change. Doku: „Projektstruktur".
- 2026-12-07 - User-Request (rgspice-Dependency vom lokalen Pfad auf
  das GitHub-Repo umbiegen): `Cargo.toml` —
  `rgspice-sim = { path = "D:/rust/rgspice/rgspice-sim" }` →
  `rgspice-sim = { git = "https://github.com/simonbethke/rgspice",
  branch = "main", subdirectory = "rgspice-sim" }` (Crate liegt im
  Unterverzeichnis `rgspice-sim` des Repos; `Cargo.lock` wird von
  Cargo aktualisiert). Kein Code-Change. Doku: „WASM / Web-Export"
  (Dependencies), „Simulation (Task 33)" (Anbindung).
- 2026-12-07 - Bugfix (Folge des Lumex-Laufs: 2 von 27 DATAFLAG-Labels
  blieben `???`): (1) **DATAFLAG mitten auf einem Wire**: `netsFromAst`
  kannte nur exakte Union-Find-Punkte (Wire-Endpunkte/FLAGs/BUSTAPs) —
  ein DATAFLAG-Punkt ohne Endpunkt am selben Ort bekam einen isolierten
  Root und damit einen Auto-Namen, den es im Simulationsergebnis nicht
  gab (`Lumex.asc`: (1760, −48) und (1696, 624), beide mitten auf
  Segments `1712..1824` bei y=−48 bzw. `1648..1760` bei y=624;
  `v(15)`/`v(44)` existierten mit 40.9 V). Fix: neues `Nets.
  nameAtPoint(x, y)` — liegt ein Wire-Segment unter dem Punkt
  (`pointOnWire`), wird dessen Netz (Endpunkt-Union) zurückgegeben,
  sonst wie `nameAt`; `simLabelFor` nutzt `nameAtPoint`. Die Union-Find-
  Konnektivität bleibt unverändert (Pin in der Wire-Mitte bleibt ohne
  BUSTAP getrennt; generierte Netlist identisch). Doku: „Ergebnis-
  Darstellung auf dem Plan" → `$`-Auflösung, „Required test cases".
  Tests: `netlist.spec.ts` (Mitten-Punkt → Segment-Netz; Punkt ohne
  Wire → isoliert; Netlist mit/ohne DATAFLAG identisch) +
  `schematic-viewer.spec.ts` (Mitten-DATAFLAG → Label-Wert; alter
  Fehler-Block nach Erfolg weg).
  (2) **Hygiene alter Fehler-Blöcke**: `showSimResult` leerte den
  Fenster-Body nur bei Warnungen — nach fehlgeschlagenem Lauf blieb
  ein `[data-sim-error]`-Block auch nach erfolgreichem Lauf (ohne
  Warnungen) im (versteckten) Fenster-Body stehen. Fix: Body wird im
  Erfolgs-Pfad ohne Warnungen geleert. Doku: „Verhalten
  <schematic-viewer>" (Simulations-Ergebnisfenster), „Required test
  cases". Test: `schematic-viewer.spec.ts` (Fehler → Erfolg → Body
  leer). Ergebnis im Browser: **27/27** DATAFLAG-Labels aufgelöst
  (s. „Evidence (GUI-Abnahme)").
- 2026-12-07 - User-Report (`.op` in `Lumex.asc`/`jtk3.asc` bleibt
  `???`; Verdacht: µ-Encoding-Bug): **µ-Untersuchung: kein Bug** —
  die `invalid value '1?'`-Fehler (U+FFFD) stammen ausschließlich aus
  Test-Harnesses, die Pläne per `fetch().text()` laden (verlustbehaftete
  UTF-8-Dekodierung von Latin-1-Byte `0xB5`). Mit Byte-Load
  (`file.arrayBuffer()`) ist die gesamte Kette sauber, stufenweise
  verifiziert: Rust cp1252-Fallback (`0xB5` → U+00B5, bestehender
  Unit-Test), WASM-Parse (`22µ` im AST, browser-verifiziert),
  Netlist-Generator (gibt Werte unverändert durch, per
  `encodeInto`-Mitschnitt bestätigt), rgspice (`suffix_factor`
  akzeptiert U+00B5). Kein Code-Change. **Lumex-`???`** = fehlgeschlagene
  Simulation (21 Fehler), zwei Ursachen: (1) `web/webspice-symbols/
  triode.asy` war die generische Version aus Task 15 (`Prefix Q`,
  JFET-Optik) → `Misc\triode` synthetisierte als `V4 34 35 36 12AX7`
  (ungültige V-Quelle); ersetzt durch das LTspice-Original
  `sym/Misc/triode.asy` (`Prefix X`, Plate/Grid/Cathode) →
  `XV4 … 12AX7` (Ground-Truth `Lumex.net`; die rgspice-Seite ist in
  `open-tasks.md` R8-e bereits als webspice-Aufgabe notiert).
  (2) Fehlende Modelle: `MaxTubes.lib` (`.SUBCKT 12AX7`/`E182CC`),
  `pot.asc`, `pot_log.asc` — alle lokal vorhanden (`D:\rust\_res\`,
  `sym\`) und per Zip in den IDB-`models`-Store importiert (`.lib`
  Top-Level, gepaarte Top-Level-`.asc` — bestehende Import-Regeln,
  kein Code-Change). Ergebnis: `.op` konvergiert, 25/27 DATAFLAG-Labels
  tragen Werte; die 2 verbleibenden `???` (Mitten-auf-Wire-Punkte) sind
  im Folge-Eintrag oben gefixt (s. „Evidence (GUI-Abnahme)").
  `jtk3.asc` benötigt zusätzliche Modelle/Symbole (Follow-up).
- 2026-12-06 - User-Report (Label-Ausrichtung, Einheit, Progress):
  (1) **DATAFLAG-Labels ausrichten + vereinbaren**: Ausrichtung aus den
  Wire-Richtungen am Punkt — nur rechts → `text-anchor: end`, nur links
  → `start`, sonst `middle` (Text bleibt über dem Punkt); Label-Wert
  bekommt **` V`-Suffix** (`5 V`, `2.2 V` für `round($*10)/10`),
  `???` bleibt ohne Einheit. (2) **Throbber → Progress-Karte**:
  `[data-sim-busy]` ist jetzt eine kleine Popup-Karte mit animiertem
  indeterminate Balken + `simBusy`-Text statt Vollcanvas-Overlay
  (echter Fortschritt erst mit rgspice-Callback möglich — rgspice
  read-only, Follow-up doku-seitig). Doku: „Ergebnis-Darstellung auf dem
  Plan" (Labels/Ausrichtung/Progress), „Required test cases",
  „Evidence (GUI-Abnahme)" (Screenshot `dataflag-labels-progress.jpeg`,
  DOM-verifiziert). Tests: `dataflag.spec.ts` (7 `dataFlagTextAnchor`-
  Fälle), `schematic-viewer.spec.ts` (`5 V`-Label + Anker, Progress-
  Karte mit Balken, Hint `5.001 V`).
- 2026-12-06 - User-Request (Ergebnis-Darstellung wie LTspice, Throbber,
  Hover-Hints): (1) **DATAFLAG-Ergebnis-Labels am Plan**: neues PURE-
  Modul `web/src/sim/dataflag.ts` — `parseDataFlags(extras)` (aus
  `Schematic.extras`, s. Bugfix 2026-11-12), `evalDataFlag(expr, value)`
  (Recursive-Descent, kein `eval`; `+ - * /`, Klammern, unäres Minus,
  `$` = Knotenspannung, Funktionen `round/floor/ceil/abs/min/max/sqrt`,
  Fehler/÷0 → `null`), `formatDataFlagValue` (Ganzzahl glatt, sonst 4
  Nachkommastellen); Viewer legt `<g data-sim-labels>` im Viewport-`<g>`
  an (bei jedem Plan-Rendering neu, bei jedem Lauf aktualisiert):
  `???` bis ein Wert da ist, dann der Auswertungswert (Farb-Key
  `dataFlagColor` in `render-config.json`/`RenderConfig`). `$`-
  Auflösung über `netsFromAst().nameAt` + Welle `v(<name>)`. (2)
  **Hover-Hints**: `<g data-sim-hits>` (stroke-transparente Linien pro
  Wire + Kreise pro FLAG, `pointer-events`), Tooltip `[data-sim-hint]`
  (HTML im Canvas, rand-geklemmt) mit Netz-Name + `v(…) = <Wert> V`
  (3 Nachkommastellen) — nur mit Ergebnis; **Ströme reserviert**
  (rgspice-Follow-up). (3) **Throbber**: `[data-sim-busy]` über dem
  Canvas während des `.op`-Laufs; doppeltes `requestAnimationFrame`
  (Fallback `setTimeout(0)`) vor dem blockierenden WASM-Aufruf; i18n-Key
  `simBusy` (de „rechne …"/en „calculating…"). (4) **Ergebnisfenster**:
  Ergebnistabelle `[data-sim-table]`/`[data-sim-row]` entfernt — bei
  Erfolg öffnet das Fenster nicht mehr, nur bei `warnings` öffnet es
  sich (Warnungs-Sektion); Fehler unverändert. TS-Vertrag:
  `Schematic.extras?: string[]` in `web/src/types/ast.ts` (optional,
  Laufzeit-Guard; Rust unverändert, kein JSON-/WASM-Vertrag, keine neuen
  Dependencies). Tests: `dataflag.spec.ts` neu (Parsing/Auswertung/
  Formatierung), `schematic-viewer.spec.ts` — Erfolgs-Tests umgeschrieben
  (Fenster bleibt zu, Labels am Plan), neue Fälle Throbber/Hover/
  Warnungen-Dialog. Doku: „Ergebnis-Darstellung auf dem Plan" neu,
  „Verhalten `<schematic-viewer>`", „Render-Konfiguration", „Required
  test cases", „Evidence (GUI-Abnahme)".
- 2026-12-06 - Bugfix FLAG-Netz-Vereinigung (gleicher Name = gleiches
  Netz, LTspice-Verhalten): `netsFromAst` in `web/src/sim/netlist.ts`
  vereinigt vor der Benennung alle Flag-Positionen mit gleichem
  getrimmten Namen; die alte Regel „erster FLAG gewinnt" (spätere
  Flags auto-numeriert) bleibt nur für verschiedene Roh-Namen mit
  gleichem sanitisiertem Namen (z. B. `A-B` vs. `A_2dB`). User-Anlass:
  `Lumex.asc` zeigte `simulation: operating point did not converge` —
  sieben `0`-Flags auf unverbundenen Wire-Segmenten → sieben getrennte
  Wurzeln, Bias-Netz (V2/V3/R21/R22/C13/C14) galvanisch isoliert;
  offline-Netlist-Replik belegt: gemergte Variante konvergiert
  (`v(B1)=320 V`). Docs: „Netlist-Generator" → „Net-Namen", „Required
  test cases", „Evidence (GUI-Abnahme)".
- 2026-12-06 - Task 40 (`simulate_op_collect`: rgspice-R10-Mehrfehler
  bis ins UI): neue Kernfunktion `simulate_op_collect(netlist) ->
  Result<String, Vec<Error>>` in `src/lib.rs`
  (`rgspice_sim::simulate_collect`; Erfolgs-JSON über gemeinsamen
  internen Builder identisch zu `simulate_op`, Fehler = `Vec` aus
  `Error::Simulation`; `simulate_op` unverändert) + WASM-Export
  `simulate_op_collect` in `src/wasm.rs` (`Err` → JS-**Array** von
  `Display`-Strings, Abweichung vom Einzel-String-Vertrag, explizit
  dokumentiert). Web: `simulateOpCollect()` in `wasm.ts`; das
  Simulations-Ergebnisfenster listet jetzt **alle** rgspice-Fehler
  („Simulations-Fehler (N)" / "Simulation errors (N)",
  `data-i18n="simRunErrors"`, Muster wie die Task-39-Generator-Liste);
  Einzel-String-Wurf bleibt Einzel-Block. User-Anlass: `Lumex.asc`
  zeigte rgspice-Fehler einzeln (fail-fast). Docs: „API", „WASM /
  Web-Export" (Fehler-Vertrag), „Simulation (Task 33)",
  „Simulations-Ergebnisfenster", „Required test cases", „Evidence
  (GUI-Abnahme)".
- 2026-12-05 - Task 38 (webspice-Teil, `K`-Zeilen durchlassen):
  rgspice R11 (`K` mutual inductances) ist fertig — der `isKLine`-
  Filter in `generateNetlist` entfällt, `K`-Direktiven
  (`!K1 L1 L2 1` …) gehen unverändert ins Netlist (rgspice parst/
  validiert `Kn ind1 ind2 <k>`, k ∈ −1..1, stampft nicht →
  `.op`-Ergebnisse unverändert, auch für `Lumex.asc`; dortiger
  Endzustand weiter `include file not found 'MaxTubes.lib'`).
  Filter für Nicht-`.op`-Analysen bleibt. Docs: „Netlist-Generator"
  → „`.op`-Synthese", „Required test cases", „Evidence (GUI-Abnahme)".
- 2026-12-05 - Task 37 (Prefix-basierte Synthese im Netlist-Generator,
  R8(e)): der Synthese-Pfad leitet den Device-Token aus dem `.asy`-
  `Prefix` ab statt `InstName` verbatim — `Prefix X` → `X<InstName>`-
  Zeile (Subcircuit-Name = `Value` → `referenced`; fehlt `Value` →
  kein Name-Token, kein Generator-Fehler), `Prefix J` → `J<InstName>`-
  Zeile (rgspice R8; Divergenz zu LTspice dokumentiert: einziger
  `Prefix J`-Symbol ist der Jumper = Litze, LTspice emittiert keine
  Zeile und verschaltet die Pins — Follow-up-Kandidat Netz-
  Verschaltung; User-Entscheidung 2026-12-05), Prefix fehlt/leer/
  sonstiger Wert → unverändert (`InstName` verbatim). Ground-Truth
  per `XVIIx64.exe -netlist`-Probe: das Präfix wird unbedingt vor den
  verbatimmen Instanznamen gestellt (`V1a`→`XV1a`, `X9`→`XX9`);
  LTspice-JFETs tragen `Prefix JN`/`JP` (rgspice kennt nur `J`).
  `Lumex.asc`-Trioden werden damit als `XV1a …`-Zeilen emittiert
  (Ende des `V1a`-Defekts); der `.op` scheitert downstream weiterhin
  an `MaxTubes.lib` (Include-Auflösung aus dem Modellspeicher =
  separater Follow-up-Kandidat). Docs: „Netlist-Generator" (Synthese),
  „Required test cases" (Ab Task 37), „Evidence (GUI-Abnahme)".
- 2026-12-05 - Task 39 (Mehrfehler-Sammlung im Netlist-Generator):
  `generateNetlist`/`emitComponentLines` und `extractBlockSubckts`
  sammeln alle Fehler statt Early Return (Result-Typen mit
  `errors: string[]`, AST-Reihenfolge, dedupliziert, Wortlaut
  unverändert); das Simulations-Ergebnisfenster listet alle
  Generator-Fehler („Netlist-Fehler (N)" / "Netlist errors (N)");
  rgspice bleibt Einzel-Fehler bis R10.
- 2026-12-05 - User-Report (`.op` von `Lumex.asc` scheitert an
  `functional sources (e.g. 'SINE') are not yet implemented (line 1)`
  — `V1` trägt `SYMATTR Value SINE(0 50m 1k)`): rgspice wertet
  funktionale Quellen jetzt bei t=0 aus (`SIN`/`SINE`/`PULSE`/`EXP`/
  `PWL`/`SFFM`/`AM`; C-treu via `vsrcload.c:75-377`: explizites
  `DC <v>` gewinnt, sonst Funktionswert bei t=0; `AC <v>` wird mit
  geparst und in `.op` ignoriert; Klammern-Gruppierung über
  Whitespace-Tokens). User-Entscheidung: rgspice-Parser erweitern
  (gleiche Muster wie bei `.model`/`10PF`, keine Normalisierung im
  webspice-Generator — der lässt `SINE(...)` verbatim durch); dortige
  Docs: `netlist-subset.md` „Functional sources (t=0 evaluation)" +
  Required-Test-Cases 24–25, `spec.md`. Kein webspice-Code-Change —
  nur Verhalten der Abhängigkeit rgspice. WASM neu gebaut
  (`npm run build-wasm`, byte-verifiziert); `npm run test` grün (377).
  End-to-End-Prüfung (wegwerfbares Node-Harness: WASM-Parse von
  `Lumex.asc` → `generateNetlist` → `simulate_op`): `V1 IN 0
  SINE(0 50m 1k)` wird jetzt geparst und simuliert (t=0 → 0 V, wie
  LTspice); der gesamte `.op` von `Lumex.asc` scheitert danach weiter
  an den Trioden-Zeilen (`V1a 1 2 3 12AX7` aus dem `triode`-Symbol,
  Prefix `Q`) — JFET gehört nicht zur rgspice-S1-Teilmenge
  (`netlist-subset.md` „Out of scope"), getrennte Frage beim Nutzer.
- 2026-12-05 - User-Report (`.op` von `Lumex.asc` scheitert an
  `invalid value '10PF'` — Werte in `MaxTubes.lib` tragen einen
  redundanten Unit-Buchstaben hinter dem SI-Suffix): rgspice-Parser
  erweitert (User-Entscheidung wie beim `.model`-Fix, keine
  Normalisierung im webspice-Generator): Buchstabenfolge nach einem
  Einzelzeichen-Suffix wird als redundante Unit-Schreibweise ignoriert,
  aber nur wenn sie ausschließlich aus ASCII-Buchstaben besteht
  (`10PF` = 10p, `100nF` = 100n; C-treu via `inpeval.c:143-193`
  `default: break`, auf Buchstaben begrenzt, damit `1k*2`, `5k.`,
  `1k5m` weiter Fehler bleiben). Mid-Number-Form gewinnt, wo sie
  passt (`1k5` = 1.5e3); `Meg`/`Mil` müssen weiter das Token
  beenden. Kein webspice-Code-Change — nur Verhalten der
  Abhängigkeit rgspice (dortige Docs: `netlist-subset.md`
  „Numeric values" + Required-Test-Case 23, `spec.md`). WASM neu
  gebaut (`npm run build-wasm`); `npm run test` grün (377).
- 2026-12-05 - User-Report (`.op` von `Lumex.asc` scheitert an
  `unknown model type 'D(IS=1N'` — die IDB-Bibliothek `MaxTubes.lib`
  schreibt `.model`-Zeilen im LTspice-Stil: Upper-CASE-Typ-Token,
  Parameter in Klammern). User-Entscheidung: rgspice-Parser erweitern
  (keine Normalisierung im webspice-Generator): auf `.model`-Zeilen
  trennen `(`/`)` Token (C-treu via `INPgetTok`), Typ-Token und
  Parameter-Namen werden case-insensitiv gematcht (bewusste Divergenz
  vom C-`strcmp`; Werte behalten ihre Case: `1M` = 1e6 vs `1m` = 1e-3).
  Kein webspice-Code-Change — nur Verhalten der Abhängigkeit rgspice
  (externes Repo `D:/rust/rgspice`; dortige Docs:
  `netlist-subset.md`, `spec.md`, `open-tasks.md` R7). WASM neu gebaut
  (`npm run build-wasm`); `npm run test` grün (377).
- 2026-12-05 - User-Report (`Lumex.asc` `.op`-Simulation schlägt
  fehl: `!.tran 0 5 4995m` → rgspice `unsupported statement '.tran'`;
  `!K1`/`!K2` → `unrecognized device 'K1'`): User-Entscheidungen —
  (1) `generateNetlist` verwirft Nicht-`.op`-Analysen-Direktiven
  (`.tran`/`.ac`/`.dc`/`.noise`/`.tf`, erster Token
  case-insensitiv) stillschweigend, (2) ebenso `K`-Zeilen (erster
  Token `k` + mindestens ein `[A-Za-z0-9_]`-Zeichen); rgspice S1
  unterstützt nur `.op`, und K ist für `.op` numerisch irrelevant
  (Induktivitäten = DC-Kurzslüsse, `op.rs`). Filter läuft in
  `emitDirective()` nach dem Leer-Check → greift auch für
  eingebettete Modelldatei-Inhalte. Vollständige `K`-Implementierung
  (rgspice Parser + Stamp) als Task 37 notiert. Docs:
  „Netlist-Generator" → „`.op`-Synthese", „Simulation (Task 33)",
  „Required test cases" („Ab Bugfix 2026-12-05 (Analysen-/K-Filter)").
- 2026-12-05 - User-Report (Simulation von `fuse2.asc` scheitert an
  `block subcircuit 'fuse2' pin 1 has no net label '+'`): LTspice
  behält `+`/`-` als Netznamen wortwörtlich (Ground-Truth-Probe
  `XVIIx64.exe -netlist`: `R1 + - {Ra}`), rgspice erlaubt nur
  `[A-Za-z0-9_.]` als Knotennamen (`parser.rs` → `node()`). Bisher
  entfernte webspice illegale Zeichen aus FLAG-Namen (`+` → leer →
  verworfen), daher fehlten die Ports in `flagNames` und das Matching
  scheiterte. User-Entscheidung: Mapping in webspice (kein
  rgspice-Change): neuer exportierter purer Helper `sanitizeNetName`
  in `netlist.ts` — jedes-illegale-Zeichen → `_`+Hex-Codepunkt
  (injektiv, z. B. `+` → `_2b`); `netsFromAst` nutzt ihn (der
  Leer-String-Fall entfällt, `0` braucht keinen Sonderfall);
  `block-extract.ts` matcht `sanitizeNetName(pinName)`
  case-insensitiv gegen `nets.flagNames` und nimmt den **gematchten
  gesanitizten FLAG-Namen** als Port (vorher roher Pin-Name —
  behebt nebenbei einen latenten Case-Mismatch-Bug, da rgspice-
  Knotennamen case-sensitiv sind). Tests: `netlist.spec.ts`
  (Mapping + alter Entfernungs-Test aktualisiert),
  `block-extract.spec.ts` (fuse2-Muster, Case-Mismatch). Doku:
  „Netlist-Generator" (Net-Namen-Bullet), „Hierarchie
  (Block-Symbole)" (Ports-Bullet), „Required test cases".
- 2026-12-05 - User-Report (Simulation der Nutzer-Pläne scheitert
  **weiterhin** an `simulation: unknown subcircuit 'pot_log'`,
  obwohl der LTspiceXVII-Ordner importiert wurde: die Distribution
  hat **kein** `lib\sim\`-Verzeichnis — `pot_log.asc` + `pot_log.asy`
  liegen in `lib\sym\`; die reine `lib/sim`-Importregel erfasst
  nichts): User-Entscheidung (Pairing-Regel): eine `.asc`, deren
  Basename zu einem importierten `.asy`-Symbol passt, wird
  Simulations-Modell. Verfeinerung nach Korpus-Evidenz: Paarung
  **nur im selben Ordner** (LTspice's Distributions-Konvention:
  hierarchischer `.asy` ohne `SYMATTR Prefix` + Plan-`.asc` daneben
  im Symbol-Ordner) — eine breitere „irgendein Ordner"-Regel hätte
  im Nutzer-Ordner 1158 `.asc`-Dateien erfasst (überwiegend
  `examples\jigs\`-Testpläne, deren `.asy` in anderen Ordnern
  liegen); die Same-Folder-Regel erfasst exakt die 6 realen `lib\sym\`-
  Paare (`fuse`, `fuse2`, `pot`, `pot_log`, `spdt`, `spst`).
  Implementation (Web only, keine Rust-Änderungen — rgspice akzeptiert
  `params:`-Overrides für undeklarierte Subckt-Parameter bereits,
  Test `t6_pot_log_body_expressions`): `symbol-library.ts` baut aus
  allen `.asy`-Einträgen (Verzeichnis-Walk und Zip) eine Menge an
  Paarungs-Keys (Ordner + lowercaseder Basename ohne Endung);
  `modelSection()` liefert für `.asc` mit Paar den neuen Abschnitt
  `4`; Walk-Reihenfolge erweitert: `lib/cmp` → `lib/sub` → Top-Level
  → `lib/sim` → Paarung (späterer Eintrag gewinnt); Paarung
  datei-existenzbasiert (nicht parse-basiert). Tests:
  `symbol-library.spec.ts` (Paarung Verzeichnis/Zip, anderer Ordner
  ignoriert, defekter `.asy`, Kollision). Doku: „Modelldateien
  (Task 32)" (fünfte Quelle + Kollisionsreihenfolge), „Simulation
  (Task 33)", „Hierarchie (Block-Symbole)", „Required test cases".
  Nutzer muss den Ordner **erneut importieren** (IDB-`models`-Store
  ist derzeit leer).
- 2026-12-05 - User-Report (Bug 4: Simulation der Nutzer-Pläne
  scheitert an `simulation: unknown subcircuit 'pot_log'`, obwohl die
  Poti-Modelle als Block-Symbol-Pläne vorliegen: `pot_log.asc` liegt
  mit `Version 4` + FLAGs `1`/`2`/`3` + `!.param Ra=R*((Valmin/100)**
  2.7179)` usw. im Projekt, aber kein Import-Pfad erfasst `.asc`-
  Dateien und der Netlist-Generator emittiert keinen `.subckt`-Körper
  für Block-Symbole): User-Entscheidung: die Modelle **müssen aus der
  Nutzer-Bibliothek kommen** (Ordner `lib/sim/`, automatische Erfassung
  beim Import — kein eingebauter Synthese-Fallback). Fix in zwei Teilen
  (Web only, keine Rust-Änderungen, kein JSON/WASM-Vertrag, keine neuen
  Dependencies): **(1) Import** (`symbol-library.ts`): neuer
  Modell-Abschnitt `lib/sim/` mit `*.asc` (case-insensitive),
  Walk-Reihenfolge `lib/cmp` → `lib/sub` → Top-Level → `lib/sim`
  (späterer Eintrag gewinnt); Top-Level-`.asc` bleibt Plan. **(2)
  Extraktion** (neu: `web/src/sim/block-extract.ts`, `onSimulateOp`):
  asynchroner Pre-Pass `extractBlockSubckts(models, symbols)` vor der
  Netlist-Erzeugung — jeder `models`-Eintrag, dessen erste
  Nicht-Leere-Zeile `Version 4` ist und dessen Basename (ohne Endung,
  lowercased) in der Symbol-Karte steht, wird als Kind-Plan geparst
  (WASM `parse`, injiziert); Ports = Symbol-Pins in `pinOrder()`-Reihenfolge, gematcht
  gegen die Net-Labels des Kind-Plans (case-insensitiv); Körper =
  `.subckt <name> <ports…>` + Bauteil-Zeilen (geteilte
  Net-Maschine `netsFromAst`, aus `netlist.ts` ausgegliedert) +
  Kind-Direktiven (`!`-Stripping, `;`-Stripping; `.op` entfernt,
  `!.param` als Körper-Formeln erhalten) + `.ends`; rekursive
  Expansion, Zyklus-Schutz (`recursive block '<name>'`); der
  `models`-Map-Eintrag wird ersetzt (IDB unberührt), danach löst
  `generateNetlist` den Namen wie bisher aus dem Modell-Store auf
  (`generateNetlist` bleibt pure/synchron). Tests:
  `symbol-library.spec.ts` (vier Orte), neu `block-extract.spec.ts`
  (purer Kern mit injiziertem Parse). Doku:
  „Modelldateien (Task 32)", „Simulation (Task 33)" (neuer Bullet
  Block-Symbol-Extraktion), neu „Hierarchie (Block-Symbole)",
  „Netlist-Generator" (X-Zeilen-Bullet), „Required test cases".
  Hinweis: setzt rgspice R6 voraus (iterative `.param`-Auflösung,
  Formeln je Subckt-Instanz; Divergenz: keine SPICE-Endungen innerhalb
  von `.param`-Ausdruckswerten) — separat umgesetzt.
- 2026-12-04 - User-Report (Bug: Simulation der Nutzer-Pläne
  `Elemetar_Terra_15W_MKII.asc`/`Lumex.asc`/`jtk3.asc` scheitert an
  `simulation: unknown subcircuit 'pot_log'` — die Pläne enthalten
  **keine** `.lib`-Direktive (nur `!.inc MaxTubes.lib`-Kommentare), die
  importierte Modell-Bibliothek erreicht das Netlist daher nie;
  User-Entscheidung per Frage: die Poti-Subckt-Modelle **müssen aus der
  Nutzer-Bibliothek kommen** (kein eingebauter Synthese-Fallback)):
  Fix (Generator, Web only): `generateNetlist()` löst fehlende
  X-Zeilen-Subckt-Namen automatisch aus dem IDB-`models`-Store auf —
  während der Bauteil-Zeilen-Erzeugung werden die Subckt-Namen der
  X-Zeilen gesammelt (`Prefix X`: erstes `Value`-Token, fehlt der Wert,
  kein Name; ohne `Prefix X`: Symbolname wortwörtlich), nach der
  Direktiven-Phase wird je fehlendem Namen die **erste** Modelldatei
  (Map-Insertionsreihenfolge = Import-Reihenfolge) gesucht, die
  `.subckt <name>` definiert (Keyword case-insensitiv, Name
  case-sensitiv, `*`-/`;`-Kommentarzeilen übersprungen), und ihr
  gesamter Inhalt wird inline eingebunden (Zeilen via `emitDirective`:
  verschachtelte Includes, Kommentar-Stripping, `expandedFiles`-Schutz
  gegen Doppel-Einbindung), wiederholt bis zur Stabilität; danach
  Deduplizierung + `.op`-Synthese wie bisher. Kein Treffer oder
  `models` weggelassen → rgspice-Fehler `unknown subcircuit
  '<name>'` downstream (kein Generator-Fehler, rückwärtskompatibel).
  Import/Viewer unverändert (Task-32-Import sammelt Top-Level-
  `*.lib`/`*.sub`/`*.mod`/`*.cir` bereits in den `models`-Store;
  `onSimulateOp` reicht die Modelle bereits durch) — Nutzer legt die
  Bibliotheksdatei in das Bibliotheks-Verzeichnis und importiert sie,
  danach lösen sich `pot`/`pot_log` (und alle weiteren fehlenden
  Subckt-Namen) automatisch auf. Hinweis: nutzt die Bibliothek
  `{…}`-Ausdrücke in Wert-Positionen (z. B. `{Rtot*(1-w)}`), lehnt
  rgspice diese weiter ab (nur einfache Parameternamen — separates
  rgspice-Problem, nicht Teil dieses Fixes). Web only, keine
  Rust-Änderungen, kein JSON/WASM-Vertrag, keine neuen Dependencies.
  Tests: `netlist.spec.ts` — neuer Block `Subckt-Auflösung aus
  Modellen`. Doku: „Simulation (Task 33)" (neuer Bullet Subckt-
  Auflösung aus dem Modell-Store), „Netlist-Generator" (neuer Bullet
  Subckt-Auflösung aus Modellen), „Required test cases".
- 2026-12-04 - User-Report (Bug: Simulation mit eingebetteten `MaxTubes.lib`-Inhalten scheitert an `simulation: invalid .param line: '.param PRIML=392.5 ; TOTAL PRIMARY L (FROM SPECS).' (line 1563)`): Root Cause = die Zeile enthält einen LTspice-Inline-Kommentar ab `;` (stammt aus dem eingebetteten Modelldatei-Inhalt; `PRIML` kommt in keiner der Schematics vor); LTspice behandelt `;` überall in einer Zeile als Kommentarstart („the semicolon, `;`, can be used to start a comment in the middle of a line", LTspice-Help „General Structure and Conventions"), rgspice kennt jedoch nur `*`-Kommentarzeilen und teilt `;` in `.param`-Zeilen als Paare-Separator auf (T1a, `parser.rs` `param_pairs`) — das restlose Token `TOTAL` (ohne `=`) löst `invalid .param line` aus. Fix (Generator, analog zum Include-Einbindung-Bugfix — kein rgspice-Change, kein WASM-Rebuild): neuer pure Helper `stripSpiceComment(line)` in `web/src/sim/netlist.ts` (schneidet ab dem ersten `;` **außerhalb** eines `"`-Strings ab; Quote-Status per Toggle; nicht terminiertes `"` schützt den Rest), angewendet in `emitDirective()` auf **jede** Direktiven-Zeile (Schematic-TEXTs nach `!`-Stripping und rekursiv jede Zeile des eingebetteten Modelldatei-Inhalts); wird die Zeile danach leer (reiner Kommentar), entfällt sie. Nebeneffekt: `;`-Kommentare auf `.op`-Zeilen (rgspice akzeptiert keine `.op`-Argumente) werden ebenfalls sauber entfernt. Web only, keine Rust-Änderungen, kein JSON/WASM-Vertrag, keine neuen Dependencies. Tests: `netlist.spec.ts` — neuer `Kommentar-Stripping`-Block (Bug-Case `.param PRIML=… ; …` → sauber; reine Kommentarzeile entfällt; `;`-Kommentare im Modelldatei-Inhalt entfernt; `;` in Quotes unverändert; Include mit Trail-Kommentar wird eingebunden; `.op ; note` → `.op`). Doku: „Netlist-Generator" (neuer Bullet Kommentar-Stripping), „Datei-Einbindung" (Cross-Ref), „Required test cases".
- 2026-12-04 - User-Report (Bug: Simulation mit eingebetteter `MaxTubes.lib` scheitert an `simulation: duplicate subcircuit name 'ECL802T' (line 1160)`, obwohl der Plan in älterem LTspice lief): Root Cause = die Röhren-Bibliothek (Koren-Tubes-Familie) definiert `.SUBCKT ECL802T` zweimal (identische Blöcke, rufen `ECL85T` auf; in der öffentlichen `Koren_Tubes.INC` Zeile 729 + 741 belegbar); die Include-Einbindung expandiert jede Datei nur einmal pro Lauf, der Dublett stammt also aus dem Bibliotheks-Inhalt selbst. rgspice lehnt doppelte `.subckt`-Namen ab (`parser.rs`: case-sensitive `HashMap` über wortwörtliche Namen, Fehler an der zweiten `.subckt`-Zeile), altes LTspice (XVII) tolerierte Dubletten stillschweigend, neues (24.x) wirft `There is more than one sub-circuit definition with this name, which is ill-formed` (umgehbar über `.options allow_ambiguous_models`). Der Plan instanziiert `ECL802T` gar nicht (Röhren sind `6N2P-EV`/`6P1P-EV`) — rgspice verwirft die Dublett-**Definition** auch bei ungenutzter Sub Schaltung. User-Entscheidung per Frage: **Generator verwirft Dubletten (erste Definition gewinnt)**. Fix: neuer pure Helper `dedupeSubckts(directives)` in `web/src/sim/netlist.ts`, angewendet auf die finale Direktiven-Liste nach dem Einbinden, vor der `.op`-Synthese: ein `.subckt`-Block mit schon gesehenem Namen entfällt komplett (von der `.subckt`-Zeile bis zur zugehörigen `.ends` inklus.; verschachtelte Blöcke via Tiefenzähler); Keyword-Zuordnung (`.subckt`/`.ends`) case-insensitiv wie rgspice (`eq_ignore_ascii_case`), Subckt-Name **case-sensitiv** verglichen und wortwörtlich belassen (exakte rgspice-Semantik, keine übermäßigente Entfernungen). Web only, keine Rust-Änderungen, kein JSON/WASM-Vertrag, keine neuen Dependencies. Tests: `netlist.spec.ts` — Dublett im eingebetteten Inhalt → zweiter Block inkl. `.ends` entfällt, erster bleibt; Case-Variante → beide bleiben; verschiedene Namen → unverändert; Dublett über zwei Modelldateien verteilt → zweiter Block entfällt; verschachtelter Dublett-Block → ganzer äußerer Block entfällt; `.op`-Synthese unberührt. Doku: „Simulation (Task 33)" (Bullet Datei-Einbindung + Querverweis), „Netlist-Generator" (neuer Bullet Subckt-Deduplizierung), „Required test cases" (neuer Bugfix-Block).
- 2026-12-04 - User-Report (Bug: Simulation scheitert immer mit `simulation: include file not found 'MaxTubes.lib' (line 103)`, obwohl `MaxTubes.lib` in `lib/` liegt und als Modell importiert wurde): Root Cause = die `!.lib`-Direktive geht als Textzeile unverändert ins Netlist, aber rgspice im Browser kann keine Dateipfade auflösen (kein Dateisystem); der IDB-`models`-Store (Task 32) wurde bisher nur für Zähler/Export benutzt, nie in die Simulation eingespeist. Fix: `generateNetlist()` erhält optionalen dritten Parameter `models?: ReadonlyMap<string, string>` (IDB-`models`-Store: lowercased Basename mit Endung → Inhalt verbatim); Include-Direktiven (`.include`/`.inc`/`.lib`, case-insensitives erstes Token) werden **inline** ersetzt: Lookup nach lowercased Dateinamen (ohne Endung → Fallback `.lib`/`.sub`/`.mod`/`.cir`; umschließende `"`/`'` entfernt), eingebetteter Inhalt wird zeilenweise rekursiv weiterverarbeitet (verschachtelte Includes, Zyklus-Schutz: jede Datei max. einmal pro Lauf); kein Treffer oder keine `models` → Direktive bleibt unverändert stehen (rgspice-Fehler `include file not found` downstream wie bisher, kein Generator-Fehler; ohne dritten Parameter vollständig rückwärtskompatibel). Viewer (`schematic-viewer.tsx`): `onSimulateOp` baut die Map aus `this.libraryModels` und reicht sie durch. Web only, keine Rust-Änderungen, kein JSON/WASM-Vertrag, keine neuen Dependencies. Tests: `netlist.spec.ts` — neuer `Include-Einbindung`-Block (Ersetzung verbatim, `.include`/`.inc`, Endungs-Fallback, Quotes, Rekursion + Zyklus, kein Treffer/ohne `models` → unverändert). Doku: „Simulation (Task 33)" (neuer Bullet Datei-Einbindung, `.inc`/`.lib` aus der Nicht-unterstützt-Liste entfernt), „Netlist-Generator" (Signatur + Bullet Include-Einbindung), „Required test cases".
- 2026-12-04 - User-Report (Bug: `Lumex.asc` rendert Trioden-Symbole als Platzhalter-Boxen, `jtk3.asc` funktioniert): Root Cause = `Lumex.asc` referenziert Symbole pfad-qualifiziert als `SYMBOL Misc\\triode` (12×, byte-verifiziert: `Misc` + zwei 0x5C + `triode`; Parser speichert `args[0]` wortgetreu), der Symbol-Lookup nutzte aber den vollen Namen, während die Bibliothek (`.asy`-Import) nach Basename (`triode`) indexiert → kein Treffer → Platzhalter. `jtk3.asc` nutzt plain `SYMBOL triode` und war damit unaffected. Fix: neuer pure Helper `symbolLookupKey(name)` in `render.ts` (letztes Pfadsegment nach `\` oder `/`, case-insensitive; leeres letztes Segment → voller getrimmter Name), angewendet an allen Lookup-Stellen: `render.ts` (`renderSchematic`-Symbol-Suche, `gridPointEls`, `unconnectedPinEls`), `schematic-viewer.tsx` (`resolution()`), `netlist.ts` (Symbol-Lookup; Fehlermeldung `unresolved symbol "<name>"` nennt weiterhin den vollen Namen). Anzeige (`symbol.name`) unverändert voller Name. Kein JSON/WASM-Vertrag, keine Rust-Änderung (Parser bleibt wortgetreu), keine neuen Dependencies. `Elemetar_Terra_15W_MKII.asc` hat dasselbe Muster und profitiert mit. Tests: `render.spec.ts` (Doppel-/Einzel-Backslash + `/`-Variante lösen auf; Pins zählen zu Grid-Points/Unconnected-Markern; Helper-Unit-Tests), `netlist.spec.ts` (pfad-qualifiziert löst auf; Fehler nennt vollen Namen), `schematic-viewer.spec.ts` (Auflösungsstatus zählt pfad-qualifiziert als aufgelöst). GUI: Screenshot `lumex-basename-fix.png` (Lumex-Plan, `Symbole: 102/102`, s. „Evidence (GUI-Abnahme)").
- 2026-12-04 - User-Report (Bug: ein extra großes Rechteck liegt immer über jedem Plan — linke obere Ecke ca. in der Planmitte, erstreckt sich weit nach unten/rechts aus dem Plan hinaus; User-Entscheidung per Frage: **vollständige Entfernung** des Rahmens): Root Cause = der **SHEET-Blatt-Rahmen** aus Task 10 (`render.ts`: `<rect>` (0,0, SHEET-Breite × -Höhe) in `wireColor` bei `showTitleBlocks` + vorhandenem SHEET) — LTspice zeichnet **keinen** Blatt-Rahmen (die SHEET-Grenzen bestimmen laut ADI nur Default-Ansicht/Druckbereich; Elemente dürfen negative Koordinaten oder außerhalb liegen), bei Plänen mit Content außerhalb des SHEETs (negative Koordinaten, z. B. `Lumex.asc`) landed die (0,0)-Ecke des Rahmens mitten im Plan und der Rahmen überdeckte ihn. Entfernt: SHEET-Frame-Block in `render.ts`, `RenderConfig.showTitleBlocks`, `"showTitleBlocks"` aus `render-config.json`; `viewBoxFor` unverändert (der „ohne Elemente = SHEET-Größe"-Fallback bleibt). Kein JSON/WASM-Vertrag, keine Rust-Änderung. Tests: `render.spec.ts` — die zwei Rahmen-Tests ersetzt durch einen Regressionstest (vorhandenes SHEET + Default-Config → kein Einzel-`<rect>` im Output, außer den 32×14-Fallback-Boxen); alle `showTitleBlocks`-Config-Zeilen entfernt. GUI: Screenshot `no-sheet-frame.png` (Lumex-Plan, s. „Evidence (GUI-Abnahme)").
- 2026-12-03 - Task 36 (Import/Export UX, User-Request: Fortschrittsanzeige beim Bibliotheks-Import, Pin-Richtung just in time, Export-Fenster mit LTspice-artigen Kategorien): (1) **Fortschritt**: `importFromDirectory()` akzeptiert optional `onProgress(done, total)` (nach jeder geparsten `.asy`; `total` = gefundene `.asy`-Dateien), Wizard Schritt 3 zeigt bei Verzeichnis-Import einen Fortschrittsbalken `[data-wizard-progress]` (`done/total` + Prozent), bei Zip-Import den Throbber (unverändert); Settings „Verzeichnis…" öffnet ab jetzt den **Wizard** auf Schritt 2 mit der gewählten Quelle (statt Direkt-Import, User-Entscheidung) — `z-index` Wizard 40 (über Settings `z-30`); Abschluss aus Settings schließt nur den Wizard, Settings bleibt offen, „Später" beendet hier keine Start-Erfahrung (Flag `wizardFromSettings`). (2) **Pin-Richtung** (User-Entscheidung: keine Speicherung, just in time): neue PURE `pin-direction.ts` — `pinDirection(symbol, pin)`/`pinDirections(symbol)` → `'up'|'right'|'down'|'left'|null`: erste **achsenparallele** `Line` mit Endpunkt an der Pin-Position (Epsilon 1e-6), Richtung = Vektor vom anderen Endpunkt zur Pin (`up` = dy < 0, Bildschirm-System); Diagonalen ignoriert, keine Linie → `null`; kein IDB/AST/WASM-Vertrags-Change. (3) **Export-Fenster**: „Export…" öffnet `[data-export]`/`.export-overlay` (Task-28-Konventionen: `.dialog-header` + ✕ + Drag, Footer, Escape, Theme, Backdrop schließt nicht; `z-index:40` über Settings; Escape-Kette Simulation → Export → Bibliothek → Settings → Info → Menüs) — Zeilen pro **Kategorie** (Checkbox default angekreuzt + Label + Zähler `N Symbole · M Modelle`); Kategorie = **erste drei Buchstaben** des lowercased Symbolnamens (Ziffern/Sonderzeichen übersprungen, Anzeige groß, 0 Buchstaben → Fallback-Label „Sonstige", User-Entscheidung); **Modelle-Mapping** via `properties['SpiceModel']` (lowercase, bei Pfad nur Basisname; Match mit/ohne Endung; mehrere Kategorien → alphabetisch erste; unzugeordnet → eigene Gruppe „Modelle", User-Entscheidung); Footer „Exportieren" (deaktiviert ohne Auswahl) + „Schließen"; Export = `libraryToArchive` der ausgewählten Kategorien → `webspice-bibliothek-v2.json` (Archivformat **unverändert**); i18n de/en. Neue pure Module `pin-direction.ts`/`export.ts` (+ Specs); `schematic-viewer.css`: `.wizard-progress` + `.export-overlay`. Web only, keine Rust-Änderungen, keine neuen Dependencies, kein JSON/WASM-Vertrag, `render.ts` unverändert (pure). Tests: `pin-direction.spec.ts`, `export.spec.ts` (neu), `symbol-library.spec.ts` (`onProgress`), `schematic-viewer.spec.ts` (Wizard-aus-Settings, Export-Fenster, Escape-Kette, selektiver Export); s. „Required test cases" → „Ab Task 36". GUI-Evidenz: `task36-01-wizard-progress-bar.png`, `task36-02-settings-opens-wizard.png`, `task36-03-export-categories.png`, `task36-04-export-selected.png` (s. „Evidence (GUI-Abnahme)").
- 2026-12-03 - Task 35 (parameter-only SpiceLines im Netlist-Generator, User-Report: `Netlist-Fehler: SpiceLine has fewer node references than pins for instance "C41"` — der Plan (mit `capmeter`-Instanz) simuliert in LTspice, webspice lieferte einen Generator-Fehler; Root Cause: parameter-only SpiceLines (erstes Token = `key=value`-Parameter, kein Namenseintrag; alle 132 SpiceLine-Symbole des Korpus) wurden zerlegt, statt als Parameterliste behandelt): `web/src/sim/netlist.ts` — das erste Token der gewählten `SpiceLine` (Instanz-Attribut → `.asy`-Eigenschaft) klassifiziert den Pfad: `?` → Substitution (unverändert), `=` → **parameter-only**, sonst explizit-namhaft (unverändert, Fewer-Tokens-Fehler bleibt). Parameter-only: **Block-Symbol** (asy-`SpiceLine` nicht leer, erstes Token enthält `=`) → **X-Zeile** `X<InstName>` (Präfix immer `X`, auch ohne `Prefix`-Attribut) + Knoten in `pinOrder()`-Reihenfolge + (mit `Prefix X`: Subcircuit-Name = `Value` (Instanz-Attribut vor `.asy`-Eigenschaft, getrimmt; fehlt → kein Name-Token, SPICE-Fehler downstream), Tokens verbatim, kein `params:`; ohne `Prefix`: Subcircuit-Name = Symbolname + `params:`-Klausel mit `Value` zuerst, dann Tokens); **kein Block-Symbol** → **Append**: Synthese (`InstName` + Knoten + `Value`) + `SpiceLine`-Tokens verbatim angehängt (Value nicht dupliziert, z. B. `L4 OUT 0 1m Rser=100`). `InstName` ist in beiden neuen Pfaden Pflicht (gleiche Fehlermeldung wie `?`/Synthese; LTspice liefert ohne InstName ein leeres Netlist). webspice emittiert keinen `.subckt`-Block für Block-Symbole (Körper in LTspice kompiliert, nicht im `.asy`) → Simulation scheitert downstream (`simulation: …`, S1-Grenze), kein Generator-Fehler. Semantik per LTspice-`-netlist`-Batch-Probes gegen die offizielle Library verifiziert (X-Präfix auch ohne `Prefix`, `params:`-Klausel, `Value` zuerst, µ = Einzelbyte im Netlist). Web only, keine Rust-Änderungen, keine neuen Dependencies, kein JSON/WASM-Vertrag, `render.ts` unverändert (pure). Tests: `netlist.spec.ts` — neuer `SpiceLine parameter-only (Task 35)`-Block (T1–T8 s. „Required test cases"). GUI-Evidenz: Screenshot in `web/screenshots/` (Simulation eines pot-Plans → kein Netlist-Fehler, sauberes `simulation: …` aus rgspice, S1-Grenze; s. „Evidence (GUI-Abnahme)"). Doku: „Netlist-Generator" (Bauteil-Zeilen-Pfad-Klassifikation + neue „Parameter-only SpiceLines"-Regel), „Required test cases" (Ab Task 35).
- 2026-12-03 - Task 34 (SpiceLine-Synthese im Netlist-Generator für Symbole ohne `SpiceLine`, User-Request: Start einer Simulation eigener `.asc`-Pläne scheitert sofort mit `Netlist-Fehler: missing SpiceLine for instance "R68" (symbol "res")` — Standard-Symbole wie `res`/`cap`/`ind`/`diode`/`npn`/`current`/`voltage` tragen keine `SpiceLine`-SYMATTR, LTspice synthetisiert die Zeilen zur Simulationszeit; User-Entscheidung per Frage: synthetisieren wie LTspice): `web/src/sim/netlist.ts` — fehlt das `SpiceLine`-Ergebnis der Fallback-Kette (Instanz-Attribut → `.asy`-Eigenschaft) oder ist es leer, wird die Bauteil-Zeile **synthetisiert**: `InstName` (aus `attributes['InstName']`; fehlt/leer → Fehler `SpiceLine requires an InstName for instance (symbol "<name>")`, gleiche Meldung wie der `?`-Fall) + Knotenreferenzen in **stabiler `SpiceOrder`-Reihenfolge** (numerisches Pin-`properties['SpiceOrder']`; Fallback auf die Pin-Array-Ordnung, wenn ein Pin keinen gültigen numerischen Wert hat) + `Value` (erstes Nicht-Leere (getrimmt) von Instanz-`Value`-Attribut, `.asy`-`Value`-Eigenschaft, verbatim als letztes Token; in beiden Quellen leer/fehlend → Zeile ohne Wert-Token → SPICE-Fehler downstream statt Generator-Fehler). Entfernt: Generator-Fehler `missing SpiceLine for instance …`; explizite `SpiceLine`-Zeilen (Token-Mapping, `?`-Substitution, Fewer-Tokens-Fehler) unverändert. Web only, keine Rust-Änderungen, keine neuen Dependencies, kein JSON/WASM-Vertrag, `render.ts` unverändert (pure). Tests: `netlist.spec.ts` — neuer `SpiceLine-Synthese`-Block (InstName+Knoten+Value, Value-Attribut-Vorrang vor `.asy`-Value, `.asy`-Value-Fallback, ohne Value → parameterlos ohne Fehler, fehlendes `InstName` → Fehler, SpiceOrder-Sortierung + Fallback Pin-Array-Ordnung, leeres Attribut → Synthese); `schematic-viewer.spec.ts` — Generator-Fehler-Fixtures umgestellt (`res` ohne `SpiceLine` + Instanz ohne `InstName` → `SpiceLine requires an InstName …`, de- und en-Assertion) + neuer Synthese-Erfolgs-Test (Netlist `V1 1 0 5\nR1 1 0 2k\n.op` an `simulateOp`). GUI-Evidenz: `web/screenshots/task34-01-sim-synthesized.png` (s. „Evidence (GUI-Abnahme)").
- 2026-12-03 - Task 33 (`.op`-Simulation der geladenen Schaltung über `rgspice` im Browser, User-Request: „bitte task 33 implementieren"): (1) **Anbindung**: Cargo-**Path-Dependency** `rgspice-sim = { path = "D:/rust/rgspice/rgspice-sim" }` (expliziter Teil des User-Request; read-only, keine transitiven Dependencies, WASM-kompatibel); neue Kernfunktion `simulate_op(netlist: &str) -> Result<String, Error>` in `src/lib.rs` (`rgspice_sim::simulate` + `serde_json::to_string`) + neue `Error`-Variante `Simulation(String)` (Display = `simulation: <message>`); WASM-Export `simulate_op` in `src/wasm.rs` im bestehenden `parse`/`parse_asy`-Muster (`Err` → `JsValue::from_str(&e.to_string())`). (2) **Netlist-Generator** (neu, Web): `web/src/sim/netlist.ts` — pure `generateNetlist(ast, symbols)` → `NetlistResult`; Bauteil-Zeilen aus `SpiceLine` (Attribut → `.asy`-Fallback), `?` ↔ InstName, k-ter Pin ↔ k-tes Token nach dem Namenseintrag, Union-Find-Konnektivität über exakte Weltkoordinaten (Wire-Enden/FLAGs/BUSTAPs/Pins via `toWorld`, jetzt aus `render.ts` exportiert), Net-Namen aus FLAGs (`0` = Referenz, Sanitizing auf `[A-Za-z0-9_.]`, erster FLAG gewinnt Konflikt, unbeschriftete Nets auto-numeriert), `.op`-Synthese (fehlt sie, wird sie angehängt; `!`-TEXTs unverändert übernommen), unauflösbare Symbole → klarer Fehler, pinlose Symbole → übersprungen; stabile englische Fehlermeldungen (UI rahmt i18n ein). (3) **UI**: neues Top-Level-Menü **Simulation** (en **Simulate**) zwischen View und Help mit „`.op`-Analyse starten" / „Run .op analysis" (nur aktiv mit geladenem Schematic); Simulations-Ergebnisfenster nach Task-28-Konventionen (`.dialog-header` + Drag + ✕, Footer, Escape, Theme) mit Tabelle `v(…)`/`i(…)` (ein `.op`-Sample je Zeile, `toPrecision(6)`), `warnings`-Sektion und Fehler-Block (Generator-Fehler mit i18n-Rahmen, rgspice-Fehler verbatim `simulation: …`); Escape-Kette um oberstes Simulation-Fenster erweitert; i18n de/en; TS-Typen `SimulationResult`/`Waveform` in `web/src/types/sim.ts` (kein `any`), WASM-Loader + `simulateOp()`. Tests: `src/lib.rs`-Unit-Tests (Referenzwerte `v(1)=5`, `i(R1)=+5e-3`, `i(V1)=−5e-3`; Fehler-Durchreichung), `netlist.spec.ts`, `schematic-viewer.spec.ts` (Menü, `disabled`-Gating, Fenster, i18n, Fehler); neue Doku-Sektion „Simulation (Task 33)" + Updates „Purpose & Scope", „API", „Errors", „WASM / Web-Export", „Web-Frontend" (Struktur/Verhalten), „Grenzen". GUI-Evidenz: `task33-01-simulation-menu.png`, `task33-02-sim-results.png`, `task33-03-sim-error.png` (s. „Evidence (GUI-Abnahme)").
- 2026-12-02 - Task 32 (LTspice-Modelldateien: Modell-Import + Bibliotheks-Export v2, User-Request 2026-12-02): Die Nutzer-Symbolbibliothek hält zusätzlich LTspice-**Modelldateien** (verbatim, kein SPICE-Parsing; Orte/Endungen s. `docs/spec/ltspice_model_spcification.md`): `lib/cmp/` (`*.dio,*.bjt,*.jft,*.mos,*.res,*.cap,*.ind,*.bead`), `lib/sub/` (`*.sub,*.lib,*.mod,*.cir`), Top-Level (**Union** aus cmp- und sub-Endungen) — Verzeichnis- **und** Zip-Import (Zip per Entry-Pfad). IDB: DB `webspice-symbols` **v2** — neuer ObjectStore `models` (keyPath `name` = Basename **mit Endung**, lowercased; `StoredModel {name, raw, source, importedAt}`), `onupgradeneeded` migriert v1 → v2 (Symbole bleiben erhalten); `LibraryMeta` + `models`-Zähler (letzter Lauf); `loadLibrary()` → `{symbols, models, meta}`, `mergeLibrary(symbols, models, meta)`, `clearLibrary()` leert auch `models`. Archiv v2 (`archive.ts`): `ARCHIVE_VERSION = 2`, `libraryToArchive(symbols, models, exportedAt)` → `{format, version:2, exportedAt, symbols, models}`; `archiveToSymbols` → `archiveToLibrary(json)` → `{symbols, models, skipped}`; Import akzeptiert **v1 und v2** (v1 ohne `models` → leere Modellmenge), `version` ≠ 1/2 oder 0 gültige Einträge gesamt → `Error`, 0 Symbole + ≥ 1 gültiges Modell = **gültiger** Import; Round-trip (Symbole + Modelle). UI (i18n de/en): `pluralModel(lang, n)` (en `1 model`/`n models`, de immer `n Modelle`); Zähler ` · <m> Modelle` (nur bei m > 0) in Statuszeile, Settings-Status, Wizard-Erfolgszeile, `archiveSuccess`-Zeile, Bibliotheks-Fenster-Status und Export-Status `Bibliothek exportiert (N Symbole · M Modelle)`; Export-Dateiname `webspice-bibliothek-v2.json`, Export-Button **enabled** bei Symbolen **oder** Modellen; Hinweis-Zeile „Symbole **und Modelle** mit gleichem Namen werden überschrieben". Kollisionsregel: Walk `lib/cmp` → `lib/sub` → Top-Level (jeweils alphabetisch), späterer Eintrag gewinnt. Tests: `archive.spec.ts` (v2-Round-trip, v1-Import, ungültige Modell-Einträge, version 3 → Error, Modell-only gültig), `symbol-library.spec.ts` (Modell-Matching Verzeichnis/Zip, Kollision, Migration v1 → v2, `clearLibrary`), `schematic-viewer.spec.ts` (Zähler, Modell-only-Export, en/de-Plural). Web only, keine Rust-/WASM-Änderungen, keine neuen Dependencies, `render.ts`/`ast.ts` unverändert, `archive.ts` bleibt pure. GUI-Evidenz: Screenshots `task32-*.png` (s. „Evidence (GUI-Abnahme)").
- 2026-12-01 - Task 31 (i18n: Deutsch + Englisch, User-Request 2026-12-01: „Kannst du das frontend so umbauen, dass es sowohl deutsche als auch englische sprache unterstützt?"): Neue Datei `web/src/i18n.ts` — flache Übersetzungs-Tabelle (`translations: Record<Language, Translations>`, `de`/`en`), `resolveLanguage()` (localStorage `webspice.language` hat Vorrang, sonst `navigator.language`: `en*` → `en`, sonst `de`), `setLanguage()`, `localeOf()` (`de-DE`/`en-US`), `pluralSymbol(lang, n)` (en: `1 symbol`/`n symbols`; de: immer `n Symbole`), `format()` (`{key}`-Placeholder). `schematic-viewer.tsx`: Sprache als Feld-Initialisierer (`private language = resolveLanguage()`, vor dem ersten Render) + imperatives `applyLanguage()` (alle UI-Texte: Menü, Status, Splash, Wizard, Settings, Bibliotheks- & Info-Fenster, No-File, aria-labels), keine `@State` (Re-Render würde das imperativ gerenderte SVG entfernen); neue Settings-Sektion „Sprache" (`<select data-language-select>`, persistiert); zentrale `renderStatus()` + `lastFile`-Feld, damit der Parse-Status bei Sprachwechsel neu gebildet wird (identisch zum früheren German-Output); Datumsformat `toLocaleDateString(localeOf(lang))` in Settings-Status und Bibliotheks-Liste statt harter `de-DE`; alle statischen JSX-Strings über `this.tr(...)`/`this.fmt(...)`. Tests: `schematic-viewer.spec.ts` — „Ab Task 31"-Block (Auto-Detection en/de, Persistenz, Select-Toggle, beide Sprachen, SVG überlebt Sprachwechsel, Plural, Datumsformat); bestehende English-Assertions (Menü-Titel) auf Deutsch (Default) angepasst. GUI: Screenshots `task31-01-german.png`, `task31-02-english.png`, `task31-03-settings-language.png`. Web only, keine Rust-Änderungen, keine neuen Dependencies, kein JSON/WASM-Vertrag, `render.ts` unverändert (pure).
- 2026-11-30 - Task 30 (Hintergrund-Grid deckt die gesamte Canvas-Fläche, User-Request 2026-11-30: „bei Hochkant-Bildschirmen wird das Grid nur 4:3 gerendert"): Root Cause — `applyGridRect()` übergab das `viewBox`-Attribut an `gridRect(vb, t, k)`, das es als sichtbare Region behandelte; das SVG rendert aber mit `preserveAspectRatio="xMidYMid meet"`, und weicht das Element-Seitenverhältnis ab, zeigt das Element in der längeren Dimension mehr (Letterbox) — das Grid-Rechteck war dadurch immer exakt viewBox-Seitenverhältnis + je 25 % Rand (auf Hochkant-Displays eine mittige 4:3-Band, oben/unten nackter Canvas-Hintergrund). Fix: neue pure Funktion `visibleViewBox(vb, ew, eh)` in `viewport.ts` — sichtbare viewBox-Region aus Element-Client-Größe (Skala `s = min(ew/vw, eh/vh)`, sichtbare Ausdehnung `ew/s` bzw. `eh/s`, zentriert; Fallback = `vb` unverändert bei nicht-finiten/≤ 0 Größen, z. B. jsdom ohne Layout); `applyGridRect()` liest `svgEl.getBoundingClientRect()` und übergibt `visibleViewBox(…)` an die unveränderte `gridRect` — das Grid deckt damit die gesamte sichtbare Canvas-Fläche (inkl. Letterbox) plus je 25 % Rand in jedem Seitenverhältnis. Neuer `window`-`resize`-Listener (`onWindowResize` → `applyGridRect()`, in `componentDidLoad` an-, in `componentWillUnmount` abgehängt) — Grid-Bounds bei Fenster-Resize/Rotation neu gesetzt (kein Re-Render nötig). Web only, keine Rust-Änderungen; `render.ts` unverändert (pure), Grid bleibt Komponente-Theme-Wert (kein RenderConfig-Wert), kein `any`, keine neuen Dependencies. Tests: `viewport.spec.ts` — `visibleViewBox`-Block (gleiches Seitenverhältnis → unverändert; Hochkant 100×90 über vb 100×60 → `{0, −15, 100, 90}`; Quer 150×60 → `{−25, 0, 150, 60}`; 0×0/NaN → Fallback, kein NaN); `schematic-viewer.spec.ts` — „Ab Task 30"-Block (gestubbeltes `getBoundingClientRect()`: Hochkant 300×500, vb 100×100, k=1, t=0 → Grid-Höhe ≈ 250, y ≈ −75 statt 150/−25; jsdom-0×0 → 150×150 Fallback; `window`-resize nach Stub-Wechsel 500×300 → Breite ≈ 250, Höhe ≈ 150). GUI-Evidenz: `task30-01-grid-portrait.png` (Hochkant 750×1000, `resistor-bridge.asc`; Grid-Rect-BBox ⊇ Canvas-Element-BBox, programmatisch verifiziert; s. „Evidence (GUI-Abnahme)").
- 2026-11-30 - Task 29 (Settings „Bibliothek"-Sektion aufgeräumt, User-Request 2026-11-30): Settings-Aktionen sind **ausschließlich** „Datei importieren…", „Verzeichnis…" (nur `canPickDirectory`) und „Export…" (Umbenennung von „Bibliothek exportieren…", Handler/Disabled-Logik unverändert) — ein neues verstecktes `<input>` mit `accept=".zip,.json"` (`data-import-file-input`) ersetzt die separaten `.zip`-/`.json`-Inputs; `onImportFileChange` routet per Dateiendung: `.zip` → `importFromZip`, `.json` → `importFromArchive` (Merge, `archiveSuccess`-Zeile), andere Endungen → ignoriert (kein Import, kein Fehler). „Bibliothek entfernen" steht abgesetzt in eigener Row `.settings-actions-remove` (Flex-Row, `margin-top`/`padding-top` 12 px, `border-top: 1px solid #332E27`; Button-Selektor `.settings-actions button, .settings-actions-remove button`). Entfernt: „Zip…" (`zipInputEl`/`onZipChange`/`openZipPicker`), „Archiv importieren…" (`archiveInputEl`/`onArchiveChange`/`openArchivePicker`), „Bibliothek ansehen…" (`onSettingsOpenLibrary`) — Bibliotheks-Fenster bleibt über File → „Bibliothek…" erreichbar; Escape-Ketten-Code unverändert, Zustand „Bibliothek + Settings offen" per UI nicht mehr erreichbar. Wizard-Zip-Input und DropZone-Pfade unverändert. Web only, keine Rust-Änderungen; `render.ts` unverändert (pure), kein `any`, keine neuen Dependencies. Tests: `schematic-viewer.spec.ts` — Strukturtest (exakt 3 Buttons, Remove-Row, „Bibliothek ansehen…" abwesend), „Datei importieren…" klickt `input[data-import-file-input]`, neue Routing-Tests (`.zip` → Zip-Import inkl. Settings-Close/Status/IDB; `.txt` → ignoriert, Settings bleibt offen), „Export…"-Label; „Bibliothek ansehen…"-Test entfernt, Escape-Ketten-Test simuliert den Zustand per DOM. GUI-Evidenz: `task29-01-settings.png` (s. „Evidence (GUI-Abnahme)").
- 2026-11-30 - Task 28 (Draggable Dialog-Fenster + ✕, User-Request 2026-11-30): Alle Dialog-Fenster **außer Splash** (Settings, Bibliothek, Info, Wizard) bekommen eine gemeinsame Header-Row `.dialog-header` (Titel + ✕-Button `.dialog-close-x`, `aria-label="Schließen"`, oben rechts — schließt über denselben Pfad wie der Footer-„Schließen"-Button, der bleibt) und Drag über den Header: `pointerdown` (primärer Button, nicht auf ✕) → window-level `pointermove`/`pointerup`/`pointercancel` (kein `setPointerCapture`, jsdom-testbar) → `transform: translate3d(x, y, 0)` auf der Karte; Offset je Karte imperativ (`Map<Element, {x, y}>`, kein `@State`), an das Overlay geklemmt (`max(0, (overlay.clientWidth − card.clientWidth) / 2`, analog Höhe); während des Drags `.is-dragging` (Cursor `grabbing`, ✕ `pointer-events:none`); ein zweiter Drag setzt vom aktuellen Offset fort. Offset-Reset an **allen** Close-Pfaden (Footer-Button, ✕, Escape, Wizard „Fertig"/„Später") → nächste Öffnung zentriert. Splash bleibt fix zentriert (keine `.dialog-header`, kein ✕, kein Drag); Escape-Kette und Backdrop-Verhalten unverändert. CSS: `.dialog-header` (Flex-Row, `cursor:grab`, `touch-action:none`, 8 px Abstand — Titel-Margins neutralisiert), `.library-window .dialog-header { grid-column: 1 / -1 }` (Grid-Fenster). Web only, keine Rust-Änderungen; `render.ts` unverändert (pure), kein `any`, keine neuen Dependencies. Tests: `schematic-viewer.spec.ts` Task-28-Block (Header/✕ in allen 4 Dialogen, ✕ schließt jedes Fenster — Wizard-✕ lässt Splash offen —, Drag-Transform, Overlay-Clamp, ✕/Button-1 starten keinen Drag, `pointercancel` beendet, Offset-Fortsetzung, Reset beim Schließen, Splash ohne Header/✕). GUI-Evidenz: `task28-01-settings-dragged.png`, `task28-02-wizard-dragged.png`, `task28-03-library-dragged.png` (s. „Evidence (GUI-Abnahme)").
- 2026-11-29 - Task 27 (Bibliotheks-Browser + Merge-Import + Bibliotheks-Export, User-Request 2026-11-29): (1) **Merge-Semantik** (ersetzt „kompletter Ersatz" von Task 15): alle Bibliotheks-Importe (Verzeichnis, Zip, Archiv) **upserten nach Name** — gleiche Namen werden als Ganzes überschrieben (`symbol`/`raw`/`source`/`importedAt`), alle übrigen bleiben erhalten; `idb.ts` erhält `mergeLibrary()` (Upsert, kein `clear()`, eine `readwrite`-Transaction über beide Stores); `meta` = Statistik des letzten Import-Laufs; `<n> Symbole` in Statusleiste/Settings/Wizard = **Bibliotheks-Größe** (Union der gespeicherten Symbole — bei frischem Import in die leere Bibliothek = `meta.parsed`); „Bibliothek entfernen" bleibt einziger Full-Reset; Einzel-`.asy`-Session-Ersatz unverändert. Wortlaut: Wizard Schritt 1 + Settings „ergänzt die Bibliothek; Symbole mit gleichem Namen werden überschrieben". (2) **Bibliotheks-Fenster** (`[data-library]`/`.library-overlay`): Titel + Statuszeile, Suchfeld (case-insensitive Teilzeichenkette, live), Liste (`data-name`/`data-source`/`data-imported`, sortiert aufsteigend, „keine Symbole"-Platzhalter), Vorschau des ausgewählten Symbols (neue pure `renderSymbolPreview()` in `render.ts`: Geometrie wie Symbol-Rendering, **ohne Rotierung**, viewBox = BBox ±10 px / 100×100); öffnen per File → „Bibliothek…" und Settings-Button „Bibliothek ansehen…" (über geöffnetem Settings, `z-index` über `z-30`); Schließen per Escape + „Schließen", Backdrop schließt nicht. (3) **JSON-Bibliotheks-Archiv** (neues Format, Round-trip): `archive.ts` (pure) `libraryToArchive(symbols, exportedAt)` / `archiveToSymbols(json)` — Vertrag `{format:"webspice-library", version:1, exportedAt, symbols:[{name,raw,symbol,source,importedAt}]}`; ungültige Einträge übersprungen + gezählt, falsches `format`/`version` oder 0 gültige Einträge → abfängbarer `Error`. Settings: „Bibliothek exportieren…" (Blob + `a[download]`, `webspice-bibliothek-v1.json`, disabled bei leerer Bibliothek) + „Archiv importieren…" (verstecktes `.json`-`<input>` → Merge); DropZone: neuer `.json`-Zweig (Merge, nur die erste Datei). (4) **Tests**: `symbol-library.spec.ts` Volle-Ersatz → Merge-Erwartungen; neue `archive.spec.ts` (Round-trip, `skipped`-Einträge, Format/Version-Fehler, leeres `symbols`); `render.spec.ts` Vorschau-Tests; `schematic-viewer.spec.ts` Task-27-Block (Menü-Eintrag, Zeilen/Sortierung/Suche/Vorschau/leer, Export disabled/enabled, Archiv-Import-Merge, Drop `.json`, „Bibliothek ansehen…" über offenem Settings, Escape-Kette). (5) **GUI-Evidenz**: `task27-01…04` in „Evidence (GUI-Abnahme)". Doku: „Struktur", „Verhalten", „Start-Erfahrung" (Wizard-Wortlaut), „Nutzer-Symbolbibliothek (Web)" (Merge, Quelle 4, „Export (JSON-Bibliotheks-Archiv)"), „Grenzen", „Required test cases" — synchron.
- 2026-11-29 - User-Request (Symbol-Korpora / WL-SIRW): (1) **WINDOW-Toleranz**: `parse_asy_bytes` akzeptiert 4-feldrige `WINDOW`-Zeilen (ohne Size-Feld, einziges Vorkommnis im Korpus: `sym/…/WL-SIRW.asy`, Zeile 19); fehlendes Feld = LTspice-Textgröße → **Default `visible: 2`** (Korpus-Konvention 2; KiCad "Font Size Mapping": `.asy`-Größe 0 gilt als 2; Renderer ignoriert das Feld). `MissingField` bleibt bei 3 Feldern, `UnexpectedToken` bei 6+. Damit parse das gesamte `sym/`-Korpus (4806 `.asy`) fehlerfrei; zuvor war die Datei ein harter Parse-Fehler und im Web-Import `skipped`. (2) **Neue Doku-Abschnitte**: „Symbol-Korpora" (beide Korpora, Never-Bundle-Policy, Rendering-Scope fest auf Slots 0/3/39, Slot-Tabelle 4806/9509) + Zeiger in „Build / Run", „Nutzer-Symbolbibliothek (Web)", „Grenzen", „Out-of-Scope". (3) Falsche „Gruppendifferenzierer"-Aussage im Auflösung-&-Rendering-Abschnitt ersetzt (Fenster-Feld = LTspice-Textgröße; `Invisible` = einziger Sicht-Schalter). (4) **Tests**: `.asy`-Unit-Tests (4-feldrig → `visible: 2`; 3-feldrig → `MissingField`; 6+ → `UnexpectedToken`; vorheriger „4-feldrig → Err"-Test umgedreht), neuer Korpus-Integrationstest `tests/corpus_asy.rs` (4806 Dateien, 9509 Fenster, Slot-Verteilung; skip-safe), `render.spec.ts`-Synthetik: Metadaten-`SYMATTR`s + Fenster-Slots 0/3/38/39/40/123 → nur 0/3/39 als Text, keine Metadaten-Strings. (5) **UTF-16-Unterstützung**: Dekodier-Pfad in `lib.rs` erkennt zusätzlich zu UTF-8/cp1252 nun UTF-16LE/BE — BOM (`FF FE`/`FE FF`) direkt, BOM-frei per NUL-Signatur (≥ 75 % der Paare in der ersten Probe); Grund: `sym/` enthält 99 BOM-freie UTF-16LE-Dateien (z. B. `ADC/AD4130-8.asy`), die zuvor mit `MissingVersion` scheiterten und im Web-Import `skipped` waren; damit parse der gesamte Korpus (4806). (6) **GUI-Evidenz**: nach `npm run build-wasm` Einzel-`.asy`-Upload `sym/ADC/AD4695.asy` (Value+SpiceLine sichtbar; SpiceLine2/Description nicht) + `WL-SIRW.asy` (InstName `D`, SpiceModel nicht); Screenshot `web/screenshots/sym-corpora-ad4695-wlsirw.png`. Doku: „API" (Encodings), „Parsing", „Auflösung & Rendering", „Überblick", „Out-of-Scope", **neue** „Symbol-Korpora", „Required test cases", „Evidence (GUI-Abnahme)" — synchron.
- 2026-11-29 - User-Request (Menü-Text / No-File / Wizard-Optik / flache Buttons): (1) **Menü-Panel-Einträge**: `.menu-item`-Text jetzt **rein weiß** (`#FFFFFF`) — zuvor UA-Buttonfarbe `black` auf dunklem Panel. (2) **No-File-Wasserzeichen** „keine Datei geladen": deutlich **größer** (≈64 px statt 14 px) und **sehr viel matter** (`opacity: 0.1`, `#ECE5DA`). (3) **Wizard-Karte**: Format **3:2** (aspect-ratio; Breite `min(480px,100%)`, `min-height:320px`), Flex-Spalte — Footer am Kartenboden (`margin-top:auto`). (4) **Wizard-„Später"** (Schritt 1 **und** 3): kein Button mehr, **leiser Link** wie im Splash (`.wizard-skip`: unterstrichen, `#A29888`, keine Fläche); Schritt-3-„Später" verliert `data-wizard-cta` (bleibt bei laufendem Import klickbar, ist dort aber ohnehin hidden). (5) **Wizard-„Zurück"** (Schritt 2/3): bekommt `wizard-quiet` (dunkle Fläche `#1E1B17` + Rand; zuvor UA-Button-Weißfläche); Wizard-Footer sind **linksgruppiert** (`justify-content:flex-start`), Buttons direkt beieinander. (6) **Flache Buttons**: Splash-/Wizard-/Settings-/Info-Buttons bekommen 1 px „normal"-Rand (statt UA-outset) + `border-radius: 6px` — die Link-Regel hebt `.splash-skip`/`.wizard-skip` wieder auf. Doku: „Menüleiste (Task 22)", „Start-Erlebnis (Task 25)" (Wizard-Footer + No-File), „Evidence (GUI-Abnahme)" (neues Screenshot `wizard-flat-ui.png`) — synchron.
- 2026-11-29 - User-Request: Plan-Grid folgt dem Plan (User-Request: Grid
   soll weiter + beim Zoomen/Pannen mit dem Plan mitwandern): CSS-
   `background-image`-Raster an `.canvas` entfernt; stattdessen legt
   `schematic-viewer.tsx` nach jedem `renderSchematic()` ein SVG-
   `<pattern>` (50×50 Welt-Einheiten, 1-px `non-scaling-stroke`-
   Linie, `#38220E`) + ein Grid-`<rect>` als erste Kinder des
   Viewport-`<g>` an — gleiches Transform wie der Plan, unter
   allen Plan-Elementen, deckt sichtbare Weltregion + 25 % Rand; neue
   pure Funktion `gridRect` in `viewport.ts` + Unit-Tests in
   `viewport.spec.ts`; `render-config.json`/`render.spec.ts`
   unverändert (kein RenderConfig-Wert). Doku: „Render-
   Konfiguration“, „Hintergrund-Grid (2026-11-29)“,
   „Theme (Task 26)“, „Required test cases“,
   „Evidence (GUI-Abnahme)“ — synchron.
- 2026-11-29 - Plan-Farben deutlich heller (User-Request) + sehr
  dunkles Orange-Hintergrund-Grid auf der Canvas:
  `render-config.json` `wireColor`/`symbolColor`/`netlabelColor`/
  `pinColor` `#D56802` → `#FFA12E`, `gridPointColor` (Junction-
  Quadrate) `#FC881C` → `#FFBE5C`; `.canvas` (schematic-viewer.css)
  trägt zusätzlich zu `background: #12100D` eine `background-image`-
  Grid (1-px-Linien, senkrecht + waagerecht, 10-px-Raster) in
  gaaanz dunklem Orange `#38220E` — CSS-Theme (kein RenderConfig-
  Wert), Bildschirmraster (folgt nicht dem Pan/Zoom), unter dem
  SVG-Plan. `render.spec.ts`-Assertions synchron. Doku:
  „Render-Konfiguration", „Required test cases", „Theme (Task 26)",
  „Evidence (GUI-Abnahme)" — synchron.
- 2026-11-29 - Plan-Farben: blau `#0000C0` → Kupfer-Orange `#D56802`
  (User-Request): `render-config.json` `wireColor`, `symbolColor`,
  `netlabelColor`, `pinColor` → `#D56802`; Junction-Quadrate
  (`gridPointColor`) etwas heller → `#FC881C`; `unconnectedPinColor`
  `#C00000` unverändert. `render.spec.ts` synchron (Default-Config,
  Wire-/Netlabel-/BUSTAP-/Symbol-Assertions, Junction-Filter,
  Ad-hoc-`symbolColor` → `#333333`). Doku: „Render-Konfiguration",
  „Required test cases", „Evidence (GUI-Abnahme)" — synchron.
- 2026-11-29 - Menüleistentitel weiß (User-Request „Textfarbe
  File/Edit/View/Help auf weiß"): `.menu-title` in
  `schematic-viewer.css` mit `color: #FFFFFF` (zuvor geerbt vom
  `.menubar`-Text `#ECE5DA`); Panel-Items und übrige Texte unverändert.
  Doku: „Theme (Task 26)", „Evidence (GUI-Abnahme)"
  (`web/screenshots/menu-titles-white.png`) — synchron.
- 2026-11-29 - Task 26 (dunkles Theme + Wizard-UX): User-Request
  „Alles komplett dunkel" + drei Wizard-Mängel. (1) **Theme**
  (s. „Theme (Task 26)"): gesamtes Frontend dunkel — App-Background
  `#141210`, Karten `#1E1B17`, Text `#ECE5DA`/muted `#A29888`,
  Rahmen `#332E27`, **Kupfer-CTAs `#E18D1A`** (Text `#1A130B`),
  Hover `#2A251E`, Canvas `#12100D`, deaktiver CTA `#3A352C`,
  Fehler-Zeinen `#FF8A80` (Panel-Grund `#C62828` bleibt) — ersetzt die
  grüne Button-Palette; Palette aus `web/splash/splash.png`
  (Pixel-Histogramm); `render-config.json` `textColor` `#000000` →
  `#ECE5DA`; `web/index.html` Body-Styles dunkel. (2) **Splash-Breite**
  `min(720px, 100%)` (zuvor 480 px). (3) **Wizard-Quell-Anzeige**:
  neues display-only-Feld `wizardSourceLabel` (`dir.name`/
  `file.name`) → Zeile „Quelle: …" (`data-wizard-source`) in Schritt 2
  (vorher: keine sichtbare Auswahl) und als erste Zeile von Schritt 3;
  Reset in `openWizard`/`closeWizard`. (4) **Fortschritt**:
  `.wizard-throbber` (`data-wizard-throbber`, drei pulsierende Punkte,
  `.is-active`) aktiv genau bei `wizardStep === 3 && wizardResult ===
  null`. (5) **Erfolg**: `data-wizard-foot-ok` mit „Fertig"-Button
  (`data-wizard-cta`) — `onWizardDone` = `closeWizard()` **nur der
  Wizard**, das Splash bleibt offen, „Bibliothek einrichten"
  ausgeblendet (`libraryMeta !== null`); das Task-25-`setTimeout`
  `endStartExperience(1200 ms)` aus dem Wizard-Pfad ist **entfernt**
  (kein Auto-Close); Fehler-Footer `[Zurück | Später]` unverändert;
  Settings-Pfad schließt bei Erfolg weiterhin alle Overlays. Spec:
  Task-25-Block (d)/(e) + neu-Task-26-Tests (Quell-Anzeige,
  Throbber, „Fertig", kein Auto-Close) in `schematic-viewer.spec.ts`;
  `render.spec.ts` `textColor`-Assertions `#ECE5DA`. GUI: 6
  Screenshots `web/screenshots/task26-01…06-*.png` (s. „Evidence
  (GUI-Abnahme)").
- 2026-11-28 - Task 25 (Start-Erfahrung: Splash + Setup-Wizard +
  No-File-Hinweis): löst das Task-23-Splash ab — (1) **Trigger**: das
  Splash erscheint **immer** beim App-Start (zuvor nur bei leerer IDB);
  (2) **Darstellung**: Photoshop-artige Karte mit Hero-Bild
  `splash/splash.png` (Repo-Root; im Build nach `web/www/splash/`,
  1600×800, `object-fit:cover`, `onerror`-Fallback blendet den
  Strip aus) statt Inline-SVG-Glyph;
  App-Name + Claim; Buttons: „Schematic öffnen" (primäre CTA),
  „Bibliothek einrichten" (nur im DOM, wenn `libraryMeta === null`),
  „Später" (beendet Splash **und** Wizard, Session-only);
  `[data-splash-error]`-Zeile aus JSX + CSS entfernt; (3) **neuer
  Setup-Wizard** (`[data-wizard]`, `z-index:20`, imperativ, kein
  `@State`): Schritt 1 Begrüßung `[Später|Weiter]`; Schritt 2
  „Verzeichnis wählen…"/„Zip-Datei wählen…" (eigener
  `data-wizard-zip`-Input, separat vom Settings-Input) + „Import
  starten" (nur mit `wizardSource` aktiv); Schritt 3 „Import
  läuft…" → Erfolg „Erfolgreich: N Symbole aus source" mit
  Auto-Close nach ~1,2 s (`endStartExperience()`) bzw. Fehler
  (`String(err)`, rote Zeile + `[Zurück|Später]`); (4) **Fehler-
  Modell**: Haupt-Fehler-Panel (`setError`) wird bei **jedem**
  Fehlimport gesetzt, Wizard zeigt zusätzlich die Schritt-3-Zeile;
  `finalizeImport(p, {fromWizard})`; (5) **neuer No-File-Hinweis**:
  „keine Datei geladen" zentriert über `.canvas`
  (`pointer-events:none`), sichtbar genau wenn das Start-Erlebnis
  geschlossen ist und `ast === null`; `.asc`-Laden blendet aus,
  `.asy`-Laden nicht; (6) Ebenen: Splash `z-10`, Wizard `z-20`,
  Settings `z-30`; weder Splash noch Wizard in der Escape-Kette;
  A11y `role="dialog"`/`aria-modal`/`aria-labelledby`, Fokus auf
  primäre CTA bzw. „Weiter". Spec: Task-23-Block in
  `schematic-viewer.spec.ts` durch den Task-25-Block (a)–(i) ersetzt
  (s. „Required test cases"). GUI: 7 Screenshots
  `web/screenshots/task25-01…07-*.png` (GUI-Abnahme 2026-11-29;
  s. „Evidence (GUI-Abnahme)").
- 2026-11-28 - Task 23 (Splash-Screen): der Task-20-Start-Prompt
  (`.prompt-overlay`) wird durch einen vollflächigen Splash-Screen
  (`.splash-overlay`) ersetzt — Trigger- und Import-Semantik
  unverändert (nur App-Start, leere IDB). Neue Darstellung:
  getöntes Weiß über die gesamte `.viewer` (inkl. Menüleiste +
  Statuszeile) + weiche Karte mit App-Name „webspice", Claim und
  Inline-SVG-Logo. Aktionen: „Bibliothek einrichten" (primäre CTA →
  öffnet das Task-22-Settings-Fenster darüber, Splash bleibt offen),
  „Schematic öffnen" (`.asc`-Picker = File→Open-Pfad), leises „Später"
  (Session-only). Erfolgreicher Import schließt **Splash und
  Settings**; Fehlimport → rote `[data-splash-error]`-Zeile in der
  Splash-Fußzeile, beide bleiben offen; Picker-Abort bleibt still;
  kein Escape/Backdrop (Splash nicht Teil der Escape-Kette); A11y
  `role="dialog"` + `aria-modal` + `aria-labelledby` + Fokus auf die
  primäre CTA; imperativ per Refs, kein `@State`. Code: CSS
  `.prompt-*` → `.splash-*`; TSX `*Prompt*`-Identifizierer →
  `*Splash*` (`splashEl`/`splashErrorEl`/`splashCtaEl`, `onSplash*`);
  Spec-Helper `splashOf`/`splashErrorOf`. **Verhaltensänderung (per
  Task):** Task-22-Spezifikation „Verzeichnis…"/„Zip…"-Erfolg: zuvor
  „Settings bleibt offen (Erfolg)", jetzt „Splash **und** Settings
  geschlossen" (Assertion im Task-22-Test entsprechend umgedreht).
  GUI: drei neue Screenshots in `web/screenshots/` (leere IDB,
  s. „Evidence (GUI-Abnahme)").
- 2026-11-28 - Task 22 (Nachtrag, User-Request): drei optische/
  Layout-Anpassungen an der Menüleiste — (1) **Hover-Highlight** für
  Menütitel und -Einträge (CSS `:hover`), (2) **sichtbare
  Dropzone-Hinweiszeile removed** (`.hint-row` aus JSX + `.hint`/
  `.hint-row`-CSS entfernt; die Canvas bleibt Drop-Ziel, `onDragOver`/
  `onDrop` unverändert), (3) **Statuszeile nach ganz unten** — wie in
  Desktop-Anwendungen: im JSX/Shadow-DOM direkt **nach** `.canvas`
  (dort `.canvas` = `flex:1` füllt den Raum zwischen Menüleiste und
  Statusleiste; CSS: `.status` bekommt `border-top` statt
  `border-bottom`), zuvor lag sie direkt unter der Menüleiste. Spec:
  Test "alte Toolbar-Buttons …" prüft zusätzlich `.hint-row === null`
  und `.canvas`-`nextElementSibling` = `.status`. GUI: 4 Bestands-
  Screenshots neu erfasst.
- 2026-11-28 - Task 22: Menüleiste + Settings-Fenster — User-Request:
  die Toolbar-Zeile (`.asc laden`/`.asy laden` + Bibliothek-Buttons +
  Zoom-Gruppe) wird durch eine klassische Menüleiste
  `File · Edit · View · Help` (bestätigt 2026-11-28) ersetzt; die
  `.asy`-Lade- und Import-Logik wird dabei in ein Settings-Fenster
  verschoben. Umsetzung: `schematic-viewer.tsx` — statische
  `.menubar` (4 Top-Level-Punkte, imperativ umgeschaltet: Klick öffnet
  das eigene Menü, Klick außerhalb oder `Escape` schließt; nicht modal,
  kein Canvas-Block; kein `@State` nach der Task-20-Konvention).
  File-Menü: „Open…" → verstecktes `.asc`-`<input>` (bestehender
  `onFileChange`/`loadFile`-Pfad), „Open Symbol…" → verstecktes
  `.asy`-`<input>` (bestehender `loadAsyFile`-Pfad), Trennlinie,
  „Settings…". Edit = Platzhalter (leerer Menüinhalt). View-Menü:
  „Hinein zoomen"/„Heraus zoomen"/„1:1"/„An Fenster anpassen"
  (ersetzen die Zoom-Buttons). Help-Menü: „Info" → kleines
  Modal-Fenster. Settings-Fenster: `.settings-overlay` (modal, `hidden`
  + imperativ umgeschaltet) mit einer Sektion „Bibliothek" — Status
  (`Bibliothek: <source> · <n> Symbole` bzw. `keine Symbol-Bibliothek`,
  `importedAt`-Angabe), Aktionen „Verzeichnis…" (nur wenn
  `canPickDirectory`), „Zip…" (klickt das bestehende `.zip`-`<input>`),
  „Bibliothek entfernen" — exakt die bestehenden Handler
  `chooseDirectory`/`openZipPicker`/`removeLibrary`; Close-Button +
  `Escape` schließen, **Backdrop-Klick schließt nicht** (Task-20-
  Entscheidung). Toolbar-Markup + `.library`/`.zoom`-CSS weg,
  Dropzone-Hinweiszeile + Statuszeile bleiben. Spec: neuer
  self-contained `describe` in `schematic-viewer.spec.ts` (a–e:
  Menueffnen/-schließen, `input.click`-Spies für Open/Open Symbol,
  Settings-Overlay off/on/Escape/Button/Backdrop, Bibliotheks-Aktionen)
  — bestehende Suites (Pan/Pinch/Prompt/Import) grün; `npm run test` +
  `npm run build` grün. Keine Rust-Änderungen. GUI:
  `web/screenshots/task22-01-menubar.png`, `task22-02-file-menu.png`,
  `task22-03-settings.png`, `task22-04-view-menu.png` → „Evidence
  (GUI-Abnahme)". Doku: „Struktur", „Verhalten `<schematic-viewer>`"
  (Menüleiste + Settings-Fenster, Pan/Zoom), „Start-Prompt (Task 20)",
  „Required test cases" („Ab Task 22"), „Evidence", Changelog —
  synchron.
- 2026-11-28 - Task 21: Pinch-Zoom (Touch) — User-Request: „auf touch
  funktioniert pinch-zoom nicht. Das muss behoben werden." Root Cause:
  `schematic-viewer` trackte nur einen Pointer-Zustand
  (`panning` + `lastClient`), ein zweiter Finger löste einen zweiten,
  störenden Pan aus; `touch-action: none` stand bereits im CSS — fehlte
  also die Gestuserkennung, nicht der CSS-Block. Umsetzung: (1) neue
  pure Funktion `pinchStep(t, k0, prevMid, mid, k1)` in `viewport.ts`
  — `t' = mid − (k1/k0)·(prevMid − t)` (der Content-Punkt unter dem
  alten Mittelpunkt bleibt unter dem neuen; `k1` kommt bereits via
  `clampK` geklemmt, der Anker gilt für den tatsächlich geklemmten
  Verhältniswert); (2) Komponente: Pointer-Zustands-Map
  `pointerId → {x,y}` ersetzt `lastClient` (geteilt von Pan- und
  Pinch-Pfad), `setPointerCapture` pro Finger; 2 Finger = Zoom per
  Distanz-Verhältnis um den Mittelpunkt + Pan, 1 Finger = freies Pan
  (Bestand Tasks 17/19), 3+ Pointer ignoriert, `pointerup`/
  `pointercancel` beendet den Pinch, ein verbleibender Finger wird
  nahtloser neuer Pan-Ausgangspunkt. Spec: `pinchStep` (a–e) in
  `viewport.spec.ts`, gesteuerte Touch-Pointer-Sequenzen (a–f) in
  `schematic-viewer.spec.ts` (bestehende Tasks-17/19/20-Suiten bleiben
  grün). `npm run test` / `npm run build` grün; keine Rust-Änderungen.
  GUI: `web/screenshots/task21-pinch-zoom.png` → „Evidence (GUI-Abnahme)"
  (2-Finger-Pinch per dispatchte Pointer-Events, Transform-Check).
- 2026-11-28 - Publish/Deployment (User-Request): kompletter
  Haupt-Stand (Tasks 15–20, inkl. gh-pages-fähigem `web/www/`-Rebuild via
  `web/build.ps1`, `.nojekyll` durch Build) auf `main` gepusht (Commit
  `853b52a`) und per `git subtree push --prefix web/www origin gh-pages`
  neu veröffentlicht — dabei Force-Push nötig, da der alte gh-pages-Tip
  (`8fc9b5c`, nur „webspice-symbols entfernt"-Commits, dessen einziger
  Zusatzinhalt war ein root-`.gitignore` mit `webspice-symbols/`-Marker)
  nicht Vorfahre des neuen Split-Tips war; Baum-Vergleich zeigte
  Inhaltsäquivalenz, kein Content-Loss. Live-Abnahme auf
  https://simonbethke.github.io/webspice/ (neues Browser-Profil/leere
  IDB): Task-20-Prompt mit „Verzeichnis öffnen"/„Zip bereitstellen"/
  „Später", Status `keine Symbol-Bibliothek`, keine Konsolenfehler
  (Screenshot `web/screenshots/gh-pages-live-2026-11-28.png`, s.
  „Evidence (GUI-Abnahme)"). Kurz nach dem Push lief ein
  CDN-Cache-Altzustand (404 auf alten Chunk-Namen, gemischte
  Entry-/Chunk-Version), nach Cache-Propagation alles korrekt.
- 2026-11-27 - Task 20: Start-Prompt (Web) — User-Request: beim App-
  Start ohne Symbol-Bibliothek in IndexedDB ein zentriertes Dialog-
  Fenster mit den Optionen „Verzeichnis öffnen" / „Zip bereitstellen"
  zeigen; kleines „Später"-Link unten als Skip-Weg (session-only, kein
  IDB-Flag), danach normaler `.asc`-Flow. Umsetzung: statisches
  `.prompt-overlay` in der `.viewer` (absolute, `[hidden]`,
  `position:relative` an `.viewer`), imperativ per Refs aus
  `componentDidLoad` (kein `@State`); Trigger = `startLibrary()`-
  Erfolgs-Branch bei `libraryMeta === null`; Import-Erfolg = Prompt
  wird ausgeblendet, Defekt = Prompt bleibt offen + rote `data-prompt-
  error`-Zeile im Dialog (neben „Später"), AbortError = Prompt
  offen, ohne Fehler-Zeile. Spec: eigener
  self-contained `describe`-Block in `schematic-viewer.spec.ts` (Fake-
  IDB + `showDirectoryPicker`-Shim auf der MockWindow-Prototyp-Ebene — sonst würde Stencils `resetWindow()` ihn zu jedem `newSpecPage` entfernen — `File`/`FileHandle`-Doubles), 7 `it`s (6
  Fälle s. „Required test cases", erfolgreiche und defekte Zip als je eigene `it`). `npm run test` 98/98, `npm run build`
  sauber; keine Rust-Änderungen. GUI: `web/screenshots/task20-prompt-
  start.png` + `task20-prompt-skip.png`. Doku: „Struktur", neuer
  Abschnitt „Start-Prompt (Task 20)", „Nutzer-Symbolbibliothek (Web)"
  (Import-Semantik), „Required test cases", Evidence, Changelog.
- 2026-11-27 - Task 19: Space-Gating (Task 17) rückbaut — User-Request:
  Pannen soll ohne Leertaste gehen. Pann ist jetzt **freies Drag**
  (primäre Button, Maus/Stift/Touch, ohne Space). Entfernt: Space-
  keydown/keyup-Handler (inkl. `e.repeat`- und Textfeld-Guard),
  `spaceHeld`-State, `setSpaceHeld`, `isTextFieldTarget`, `onWindowBlur`
  und die `svg.space-held`-CSS-Regel; svg-Basis-Cursor ist jetzt `grab`
  (vorher `default`), `grabbing` beim Drag unverändert. Spec: Space-
  Tests durch freier-Drag-Tests ersetzt (Button 0 startest Pan, Buttons
  1/2 nicht, Touch ja, `pointerup` beendete ihn). `npm run test` /
  `npm run build` sauber; keine Rust-Änderungen. GUI:
  `web/screenshots/task19-pan-freidrag.png` (Cursor `grab` ohne Space,
  Drag im Browser bestätigt) → "Evidence (GUI-Abnahme)". Doku:
  "Struktur", "Verhalten <schematic-viewer>" (Pan/Zoom), "Required test
  cases", "Evidence", Changelog.
- 2026-11-27 - Task 18 Redo: `.asy`-ARC-Rendering wechselt auf das
  LTspice-BBox-Ellipsen-Modell (ersetzt das Umkreis-Modell des
  ursprünglichen Task 18): `(x1,y1)/(x2,y2)` = Ellipse-Bounding-Box
  (Mitte = Box-Mitte, `rx = |x2−x1|/2`, `ry = |y2−y1|/2`),
  `(x3,y3)/(x4,y4)` = Start-/End-Winkelvektoren (nur Richtung zählt),
  Bogenpunkte auf der Ellipse `(cx+rx·cosθ, cy+ry·sinθ)`; `sweep = 0`
  (CCW auf dem Screen), `large` = gezeichneter CCW-Winkelbereich > 180° —
  beide aus den Daten berechnet (`arcEllipse`/`arcFlags`); degenerierte
  Box (Null-Breite/-Höhe) → Sehne als Gerade; `graphicBBox` nutzt das
  wörtliche BBox-Rechteck. Alle 7 `ARC`-Primitiven von `sym/LED.asy`
  (4× minor) und `sym/ind.asy` (3× major) gegen die LTspice-
  Referenzimages `ref-led2.png`/`ref-ind.png` (Navy-Pixel-Maske)
  pixelgenau. Regression: `render.spec.ts` (7 fixe Pfade, radiale
  Skalierung P3/P4 → identisches `d`, degenerierte Sehne, Content-Box =
  BBox-Rechteck). `npm run test`/`npm run build` sauber. GUI: 2 neue
  Screenshots → „Evidence (GUI-Abnahme)". Doku: „Auflösung & Rendering
  (Web)" (ARC-Abschnitt), „AST → SVG-Mapping" (ARC-Zeile), „Required
  test cases", „Evidence", Changelog.
- 2026-11-27 - Task 18: `.asy`-ARC-Rendering-Treue (Web) — `ARC`-Primitiven
  wurden als Bogen mit dem falschen Startpunkt/Radius + hartkodierten
  Flags ausgegeben (Lichtpfeile/Spulenwölbungen krumm- und gerad-falsch).
  Fix in `web/src/render/render.ts`: Umkreis durch die Punkte 1, 3, 4
  (`arcCircle`, degeneriert → `M x3 y3 L x4 y4`), gezogene Seite =
  Sehnenseite von Punkt 2 (Chord-Side-Cross Produkt, `arcFlags`),
  Ausgabebogen `M x3 y3 A r r 0 <large> <sweep> x4 y4`; `graphicBBox` nutzt
  den eingepassten Vollkreis (kein Clipping). Alle 9 Korpus-Arcs (LED×4,
  ind×3, AmericanPolcap, FerriteBead) exakt, `large`=0 für jedes.
  Regression: `render.spec.ts` (LED/Spule mit echten `.asy`-Arcs, ind1
  exakt `M 4 68 A 20 20 0 0 0 4 44`, degeneriert Kollinear, Major-Arc,
  Content-Box = Vollkreis). `npm run test` 97/97 (inkl. 5 neuer
  Arc-Treue-Tests); `npm run build` OK. GUI-Acceptance: `jtk3.asc` + lokale Bibliothek im
  Browser gegen das LTspice-Referenzpaar (Diode `LED1`, Spule `L1`/`LED2`)
  abgeglichen; Screenshots → "Evidence (GUI-Abnahme)". Doku:
  "Symbol-Rendering" (ARC-Abschnitt), "AST → SVG-Mapping" (ARC-Zeile),
  "Required test cases", "Evidence (GUI-Abnahme)", Changelog.
- 2026-11-27 - Task 17: Pan 1:1 mit der Maus, gated auf Space (Maus/Stift;
  Touch ohne Space), Cursor-Feedback `default`/`grab`/`grabbing`; Wheel-
  Zoom-Anker exakt unter dem Cursor stabil. Root Cause: die Viewport-
  Transform saß auf dem SVG-Root → Root-CTM enthielt k → client→Δ wurde mit
  k multipliziert (Pan "nur im Plan", geschwindigkeits-verzerrt) + Wheel-
  Anker-Drift. Fix: `renderSchematic` (web/src/render/render.ts) hängte alle
  Lagen unter genau ein `<g class="viewport">`; Root-CTM ist jetzt reine
  viewBox-Skalierung S → Δvx = Δclient/S. Reines Viewport-Modul
  `web/src/components/core/schematic-viewer/viewport.ts` (panDelta,
  zoomTarget mit Invariant `(r−t)/k`, clampK 0.1 … 50, centerContent,
  fitZoom) + `schematic-viewer.tsx` (Space-Gating inkl. Textfeld-Guard und
  `e.repeat`, keyup/blur-Pan-Abort, Wheel mit `preventDefault` am Cursor,
  Buttons `1:1`/`Fit`/`+`/`−`). Browser-Acceptance: 1:1 bei k=0.8/1/1.5625
  (auch Start in weißem Rand), Wheel-Anker Drift ≤ 8,5·10⁻¹⁴ (zwei Cursors,
  rein/runt), Clamp 50/0.1; `npm run test` 92/92; Screenshot →
  "Evidence (GUI-Abnahme)". Doku: "Struktur", "Verhalten <schematic-viewer>"
  (Pan/Zoom), "Required test cases", Evidence, Changelog.
- 2026-11-27 - Task 16: `.asy`-Integrationstests hermetisch über
  Inline-Synthetische Daten (AGENTS.md §Testing) — die 9 Fixture-Dateien in
  `tests/asy-fixtures/` werden durch Inline-`.asy`-Strings in
  `tests/integration.rs` ersetzt (`parse_asy_bytes`); Verzeichnis aus dem
  Working Tree entfernt (`.gitignore`-Eintrag bleibt als Schutz).
  Code: `tests/integration.rs`; Doku „Projektstruktur" + „Required test
  cases"; AGENTS.md (Testing).
- 2026-11-27 - Task-15-Abschluss: Statuszeile trägt auch beim `.asc`-Laden
  und beim App-Start das Bibliotheks-Label (`Bibliothek: <source> · <n>
  Symbole` bzw. `keine Symbol-Bibliothek` bei leerer DB); lokale
  Import-Quelle `web/webspice-symbols/` um generische Versionen der in `sym/`
  fehlenden Symbole ergänzte (`fuse`, `L7809`, `triode`, `EuropeanPolcap`,
  `EuropeanResistor` — Version-4-Format, Parser-kompatibel). Code:
  `web/src/components/core/schematic-viewer/schematic-viewer.tsx`; Doku
  „Verhalten" + „Nutzer-Symbolbibliothek (Web)".
- 2026-11-26 - Nutzer-Symbolbibliothek (Task 15): Bibliothek über
  Verzeichnis-/Zip-Import in IndexedDB (`webspice-symbols` v1; Import = Volle-Ersatz;
  store + deflate-raw via `DecompressionStream`); statische Kurzbibliothek und
  die `web/www/`-Kopie entfernt; Priorität: Einzel-`.asy` > Bibliothek > Platzhalter
- 2026-11-14 — GitHub-Pages-Deployment (Task 12): **Relative-Path-Audit**
  (`web/index.html`: `src="/build/…"` → `src="./build/ascviewer.esm.js"`;
  Bundle/WASM/Symbol-Fetch waren bereits relativ); **Rebuild-Skripte**
  `web/build.ps1` / `web/build.sh` (idempotent, ein Aufruf:
  `npm run build` + erzeugt `www/.nojekyll`); **Guard-Test**
  `web/src/deploy.spec.ts` (keine absoluten Ressourcen-Referenzen in
  `index.html`); `web/.gitignore` ignoriert `www/` nicht mehr
  (Build-Output wird committed) + `www/`-Kommentar, Root-`.gitignore`
  (`target/`); lokaler Subpfad-Check: `jtk3.asc` rendert, alle 27
  Ressourcen 200, keine Konsolenfehler (siehe „Evidence").
  Publish (User): `git subtree push --prefix web/www origin gh-pages` +
  Pages-Settings, s. Sektion „Deployment“; **Live-Abnahme:** Seite live unter
  https://simonbethke.github.io/webspice/ — `jtk3.asc` gerendert
  (Symbole 188/192), alle 26 Requests mit 200, keine Konsolenfehler
  (siehe „Evidence“: `gh-pages-live.png`).
- 2026-11-13 — LTspice-Optik-Abgleich 2 (jtk3.asc, `image.png`-Referenz;
  Task 14): (1) **Window-Justification edge-Modell**: Plain-`Left` →
  `end` (rechte Textkante am Anker, Text wächst nach links), Plain-`Right`
  → `start` (linke Textkante am Anker); `VLeft`/`VRight`/`Center`/
  `VCenter` unverändert; `Top`/`VTop` und `Bottom`/`VBottom` → `middle`
  + Baselines umgedreht (`Top` → `text-after-edge` = Text über Anker,
  `Bottom` → `text-before-edge` = Text unter Anker); dadurch C30/D1
  right-aligned wie LTspice, D2/R24 korrekt positioniert; 90°/270°-
  Bauteile rendern Labels horizontal (nur Position/Justierung/Größe/
  Farbe, keine Textrichtung). (2) **Farben**: `textColor` `#000080` →
  `#000000` (InstName/Value/`.asc`-TEXT/`.asy`-TEXT); Netlabels/BUS/
  Pins/Wires/Symbols bleiben `#0000C0`-Familie. (3) **Schriftgröße**:
  `fontSize` `28` → `10` (Default; `.asc`-`TEXT`-Regel `fontSize·size/3`
  skaliert mit: 37.3→13.3, 18.7→6.7, 93.3→33.3). (4) **Grid-Punkt-
  Größe**: neu config-gesteuertes `gridPointSize` (Default `6`, vorher
  hardcoded `3`). (5) **Viewer**: `schematic-viewer.css` `user-select:
  none` (keine Textauswahl beim Pan/Zoom). Code:
  `web/src/render/render-config.json`, `web/src/render/render.ts`
  (`RenderConfig`-Interface + `gridPointSize`, `windowAnchor`,
  `windowBaseline`, `gridPointEls`), `web/src/render/render.spec.ts`
  (Assertions + neue Task-14-Teste),
  `web/src/components/core/schematic-viewer/schematic-viewer.css`;
  `web/screenshots/ltspice-fidelity2.png` neu; Rust unverändert.
- 2026-11-13 — Doku-Aufräumen: Spezifikationen nach `docs/spec/`, Sektion
  „Projektstruktur“ neu, „Required test cases“ ans Ende (vor Changelog),
  Stand auf Task 11, Tippfehler/Einrückungen; `AGENTS.md` neu
  (webspice-spezifisch, Template-Reste entfernt). Code unverändert.
- 2026-11-13 — LTspice-Abgleich (jtk3.asc, 3 Abweichungen):
  (1) **Window-Justification edge-Modell**: das Token benennt die
  Textkante am Ankerpunkt — `Top`/`VTop` → `middle` +
  `text-before-edge` (Text unter Anker), `Bottom`/`VBottom` →
  `middle` + `text-after-edge` (Text über Anker), `Left`/`VLeft` →
  `start`+`central`, `Center`/`VCenter` → `middle`+`central`,
  `Right`/`VRight` → `end`+`central`; dadurch sind
  `Top`/`Bottom`-Labels jetzt horizontal zentriert (vorher
  `start`); `Invisible` → Slot-Label wird nicht gerendert (kein
  Fallback), realer Fall jtk3 V3b (`WINDOW 3 31 47 Invisible 2`).
  (2) **Pins**: Pin-Dots (`<circle r=2>` in `pinColor`) entfernt,
  `pinColor` jetzt nur für `BUSTAP`; Pins fließen in Junction- und
  Unverdrahtet-Regel ein.
  (3) **Junction-Matrix**: Grid-Punkte nur bei > 2 Verbindungsenden
  am exakten Punkt (Wire-Enden + aufgelöste Pin-World-Enden);
  2-Draht-Ecke und Pin+Draht (2 Enden) → kein Punkt (Verhalten
  ändert sich gegenüber „≥ 2 Enden" + Nicht-Kollinearität);
  Flag/BUSTAP/Text werden nicht gezählt.
  (4) **Standard-Bibliothek**: `web/webspice-symbols/res.asy` →
  `sym/res.asy` (europäisches Rechteck, byte-identisch zu
  `EuropeanResistor.asy`; Local-Frame-BBox identisch),
  `current.asy` aus `sym/` ergänzt; `sym/` hat kein `gnd.asy` →
  FLAG `0` bleibt code-gezeichnet.
  Code: `web/src/render/render.ts`, `web/src/render/render.spec.ts`,
  `web/webspice-symbols/res.asy`,
  `web/webspice-symbols/current.asy`; Rust unverändert.
- 2026-11-13 — Task 11: LTspice-Referenz-Korrekturen im Web-Renderer.
  (1) **Labels via WINDOW-Slots**: `InstName` (Slot 0) / `Value` (Slot 3) /
  `SpiceLine` (Slot 39) werden an der Instanz-`WINDOW`-Position mit
  Window-Justification gerendert (horizontal `Left`/`Center`/`Right` →
  `start`/`middle`/`end`; vertikal `VTop`/`VBottom` →
  `text-before-edge`/`text-after-edge`, sonst `central`; keine Rotation);
  Fallback auf `.asy`-`WINDOW` + `SYMATTR Value`/`SpiceLine`;
  `Value`/`SpiceLine` ohne auffindbares Window (Instanz **und** `.asy`)
  → nicht gerendert; `InstName` ohne Window → Default (0,0), `start`.
  (2) **`.asc`-`TEXT`-Prefix-Strip**: führendes `;`/`!` wird bei der
  Anzeige gestrippt (AST/`is_command` unverändert).
  (3) **Gewichtung**: `SpiceLine` und `.asy`-`TEXT` → `font-weight: normal`;
  `InstName`/`Value`/`.asc`-`TEXT` bleiben bold (Config `fontBold`).
  (4) **Grid-Punkte → Junctions**: `showGridPoints` markiert nur noch echte
  Junctions (≥ 2 Wire-Endpunkte am selben Punkt); die 48-LE-Innenpunkt-Regel
  ist entfernt; `GRID_STEP`-Inner-Loop entfernt.
  (5) **Unverdrahtete Pins** → gefüllte Kreise (Radius 2) statt 3×3-Quadrate.
  (6) **`res.asy`** → US-Zickzack (Zickzack-Linien statt Rechteck).
  Code: `web/src/types/ast.ts` (`Symbol.windows: WindowSpec[]`),
  `web/src/render/render.ts`, `web/src/render/render.spec.ts`,
  `web/webspice-symbols/res.asy`; Rust unverändert.
- 2026-11-13 — Bugfix (Task 10): `COUNTER_ROT` für `M90`/`M270` war eine
  4-Argument-Matrix (`matrix(0 1 1 0)`), die Browser als ungültige
  `transform` verwerfen; jetzt vollständige 6-Argument-Form
  `matrix(0 1 1 0 0 0)` bzw. `matrix(0 -1 -1 0 0 0)` (Mathematik unverändert,
  `render.spec.ts` mitgeprüft)
- 2026-11-13 — Task 10: LTspice-Optik im Web-Renderer, komplett
  config-gesteuert (`web/src/render/render-config.json`, TS-Interface
  `RenderConfig` in `render.ts`; `renderSchematic(..., config?)` mit
  JSON-Default, `resolveJsonModule`): (1) **Upright-Text** in
  gedrehten/gespiegelten Symbolen — `.asy`-`TEXT`, `Value`, `InstName`,
  Fallback-Label werden pro Orientation gegenrotiert (Grafik+Pins
  bleiben im Orientation-Transform), vertikale Texte kombinieren mit
  `rotate(-90)`; (2) Theme/Typografie aus der Config (Tahoma bold,
  blau `#0000C0`, Strich `penThickness`, Bold = 2×); (3) `FLAG 0` →
  LTspice-Erd-Symbol, andere Flags → **Netlabels**; `BUSTAP`/Pin-Punkte
  in Config-Farben; `.asc`-`TEXT`-Größenregel `fontSize·size/3`;
  (4) Toggles: `showGridPoints` (Knoten + 48-LE-Interiores),
  `markUnconnectedPins` (Pin-Endpunkte ohne Wire ≤ 1 LE),
  `showTitleBlocks` (SHEET-Rahmen, außerhalb der viewBox);
  Tests in `render.spec.ts` aktualisiert/erweitert, neue
  Evidence `web/screenshots/ltspice-look.png`
- 2026-11-13 — Bugfix: `.asc`-Orientation `M0`/`M90`/`M180`/`M270` werden
  jetzt gespiegelt statt auf 0° gemappt (davor fielen gespiegelte Symbole,
  z. B. R11/R13 `M0` und C10 `M180` in `jtk3.asc`, zu weit rechts/unten auf);
  Mapping empirisch aus Pin↔Wire-Endpunkten abgeleitet, Docs („Geometrie",
  AST→SVG-Tabelle, Grenzen), Tests und Evidence
  `web/screenshots/symbols-asy-fixed.png` aktualisiert
- 2026-11-12 — Task 09: Symbol-Rendering via `.asy` (neue Sektion
  „Symbol-Rendering (.asy)"): `parse_asy_bytes`/`asy_to_json` + WASM
  `parse_asy`, AST `AsySymbol`/`AsyText`/`AsyPin`, `Wide` → `LineStyle::Bold`,
  neue Fehler `MissingVersion`/`OrphanedPinAttr`, Web: Kurzbibliothek
  `web/webspice-symbols/` + `.asy`-Replace via Filepicker/Drop, Tests in
  `tests/asy-fixtures/`, GUI-Evidence `web/screenshots/symbols-asy.png`
- 2026-11-12 — Bugfix: optionales numerisches Schluss-Flag auf
  `LINE`/`RECTANGLE`/`CIRCLE`/`ARC`-Zeilen wird toleriert und als
  `flag: Option<i32>` im `GraphicPrimitive` abgelegt (echte LTspice-Dateien
  schreiben z. B. `RECTANGLE Normal … 2`); `jtk3.asc` parst damit komplett
- 2026-11-12 — Bugfix: `WINDOW`-Zeilen und unbekannte Tokens (`IOPIN`,
  `DATAFLAG`, …) schließen nicht mehr das offene Symbol; `WINDOW` → typisiert in
  `Symbol.windows`, unbekannte Zeilen → roh in `Symbol.extras` /
  `Schematic.extras` (Roundtrip); echte Dateien mit
  `SYMBOL`/`WINDOW`/`SYMATTR`-Reihenfolge (z. B. `jtk3.asc`) parsen jetzt
- 2026-11-12 — Bugfix: Nicht-UTF-8-Eingabe wird verlustfrei als
  Windows-1252 (cp1252) dekodiert (z. B. `0xB5` = µ in `SYMATTR Value 10µ`);
  `Error::InvalidUtf8` entfällt
- 2026-11-12 — Task 08: Web-Frontend MVP (Stencil v4 + TS in `web/`):
  `schematic-viewer` (Filepicker/Drop, Statuszeile, Error-Panel, Pan/Zoom),
  pure `render.ts` (AST → SVG-DOM), normalisiertes WASM-Paket `web/wasm/`,
  GUI-Evidence in `web/screenshots/`
- 2026-11-11 — Task 07: WASM-Export `parse(bytes)→JSON`, `serde`/`serde_json`-Deps,
  `schematic_to_json`-Host-API, JSON- & Fehler-Vertrag für das Web-Frontend
- 2026-11-11 — Task 06: Robustheit (UTF-8-BOM wird ignoriert),
  Integrationstests mit Fixtures, finale Abnahme
- 2026-11-11 — Task 05: grafische Primitives `LINE`/`RECTANGLE`/`CIRCLE`/`ARC`
  (mit `LineStyle::from_token`, Argument-Validierung)
- 2026-11-11 — Task 04: Parsing von `TEXT` (verbatim-Inhalt inkl. `!`/`;`-Präfix,
  `is_command`, `align`-/`size`-Validierung)
- 2026-11-11 — Task 03: SYMBOL/SYMATTR-Statemachine (Flush, `OrphanedSymAttr`,
  verbatim-Werte, Duplikat-Regel "letzter gewinnt")
- 2026-11-11 — Task 02: Parsing von `VERSION`, `SHEET`, `WIRE`, `FLAG`, `BUSTAP`
  (inkl. Argument- und Wert-Validierung)
- 2026-11-11 — initial: Skeleton (API, Fehlermodell, AST, Parser-Schleife);
  Token-Logik folgt in Task 02–05

