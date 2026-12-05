# Task 36: Import/Export UX (Fortschritt, Pin-Richtung, Export-Fenster)

Drei Verbesserungen um die Nutzer-Symbolbibliothek:

1. **Fortschrittsanzeige beim Import**
2. **Pin-Richtung just in time** (ohne Speicherung)
3. **Export-Fenster mit Kategorien** (wie LTspice, Checkboxen, Modelle-Mapping)

---

## 1. Fortschrittsanzeige beim Import

### Verhalten
- **Verzeichnis-Import** (Wizard, Schritt 3): Fortschritts**balken** mit `N/M` Zähler
  (abgearbeitete / gesamt `.asy`-Dateien) statt Throbber.
- **Datei-Import** (Zip, Wizard, Schritt 3): Throbber (bestehendes Verhalten bleibt).
- Die Anzeige existiert **nur im Wizard**.

### Einstellungen öffnen den Wizard (Entscheidung Nutzer)
- Der „Verzeichnis…"-Button in den Einstellungen importiert **nicht mehr direkt**,
  sondern öffnet den Import-Wizard auf Schritt 2 (Quellenauswahl, Verzeichnis vorausgewählt),
  **über** dem Einstellungen-Fenster.
- Der Wizard wird dadurch auf Abruf öffenbar, nicht nur beim ersten Start.
- `z-index` des Wizards erhöhen, damit er über dem Einstellungen-Fenster liegt.
- Abschlusspfade wenn der Wizard aus den Einstellungen geöffnet wurde:
  - „Fertig" (nach Import): Wizard schließt sich, **Einstellungen bleiben offen**,
    Statuszeile wird aktualisiert.
  - „Später": Wizard schließt sich; es wird **keine** Start-Erfahrung beendet
    (Flag, dass der Wizard aus den Einstellungen kam).
  - ✕: wie „Später" (nur Wizard schließen).
- Bestehender First-Run-Flow (Splash → Wizard) bleibt unverändert.

### Implementierung
- `importFromDirectory(dir, onProgress?)`: optionaler Callback `onProgress(done, total)`
  nach jeder geparsten `.asy`; `total` = Anzahl der gefundenen `.asy`-Dateien.
  Damit die UI rendern kann, regelmäßig in den Event Loop abgeben
  (z. B. `await` einer rAF/setTimeout-0) — alle `.asy`-Parsen bleiben synchron,
  aber der Balken muss sichtbar fortschreiten.
- Wizard-Schritt 3: `wizardProgress`-State; Balken zeigt `done/total` + Prozent,
  Füllung via `width: %`. Throbber nur bei Zip-Import.

## 2. Pin-Richtung just in time (ohne Speicherung)

### Verhalten
- Keine Speicherung in IDB/AST/WASM-Vertrag.
- Reine Funktion auf dem geparsten `AsySymbol`: liefert für jede Pin die
  geometrische Richtung, in die die Pin-Leitung vom Symbolkörper weggeht.

### Modul `web/src/symbol-library/pin-direction.ts` (neu, pur, kein DOM)
```ts
export type PinDirection = 'up' | 'right' | 'down' | 'left';
export function pinDirection(symbol: AsySymbol, pin: AsyPin): PinDirection | null;
export function pinDirections(symbol: AsySymbol): Array<PinDirection | null>;
```

### Algorithmus
- Für die Pin-Position (x, y) in `symbol.graphics` (Reihenfolge) nach `Line`-
  Primativen suchen, deren ein Endpunkt mit der Pin-Position übereinstimmt
  (Epsilon 1e-6, da beide Werte aus demselben Parser kommen).
- Richtung = Vektor vom **anderen** Endpunkt zur Pin-Position
  (Richtung, in die die Leitung vom Körper wegzeigt):
  - `dx ≠ 0`, `dy = 0` → `right` (dx > 0) bzw. `left`
  - `dy ≠ 0`, `dx = 0` → `up` (dy < 0) bzw. `down` (dy > 0) — y zeigt auf dem Bildschirm nach unten
- **Nur achsenparallele** Linien zählen; diagonale Linien werden ignoriert.
- Mehrere passende Linien: die erste in `graphics`-Reihenfolge gewinnt.
- Keine passende Linie → `null`.

## 3. Export-Fenster mit Kategorien

### Öffnung
- „Export…" in den Einstellungen öffnet statt des direkten Downloads ein
  **Export-Fenster** (Modal, Task-28-Konventionen: `.dialog-header` mit Titel + ✕
  + Drag, Footer, Escape schließt, z-index über dem Einstellungen-Fenster).
- Escape-Kette um das Export-Fenster erweitern (liegt über Einstellungen).

### Kategorien (Entscheidung Nutzer: „die ersten drei Buchstaben, Sonderzeichen
und Zahlen ausgenommen")
- Kategorie = die **ersten drei Buchstaben** (a–z) des **kleingeschriebenen**
  Symbolnamens; Ziffern und Sonderzeichen werden **übersprungen**, nicht gezählt.
  - `resistor` → `res`, `voltage` → `vol`, `1n4148` → `n`, `ad823` → `ad`,
    `my-sym` → `mys`, `x` → `x`, `123` → (leer → Fallback-Label „Sonstige")
- Anzeige großgeschrieben (`RES`, `VOL`, …).
- Modul `web/src/symbol-library/export.ts` (neu, pur):
  - `symbolCategory(name: string): string`
  - `groupLibraryForExport(symbols, models): ExportGroup[]`
    (eine Gruppe pro Kategorie + ggf. Gruppe für unzugeordnete Modelle)

### Modelle-Mapping (Entscheidung Nutzer)
- Ein Modell gehört in die Kategorie des Symbols, dessen `properties['SpiceModel']`
  (kleingeschrieben; bei Pfad nur Basisname) dem Modellnamen entspricht
  (Modell-Keys sind `name.toLowerCase()`, inkl. Endung; Match auf Key oder
  Key ohne Endung).
- Referenzieren mehrere Symbole aus **verschiedenen** Kategorien dasselbe Modell
  → alphabetisch erste Kategorie gewinnt.
- Unzugeordnete Modelle → eigene Gruppe „Modelle".

### Fenster-Inhalt
- Zeile pro Gruppe: **Checkbox** (default an) + Gruppenlabel + Zähler
  (`N Symbole · M Modelle`).
- Footer: „Exportieren" (deaktiviert, wenn keine Gruppe angekreuzt) + „Schließen".
- Export: `libraryToArchive` mit nur den ausgewählten Gruppen (Symbole + deren
  Modelle) → Download `webspice-bibliothek-v2.json` (Dateiname bleibt),
  Statusmeldung wie bisher (`Bibliothek exportiert (N Symbole · M Modelle)`).
- Das Archivformat selbst ändert sich **nicht** — Kategorien sind nur UI.

### i18n
- Neue Strings de/en: Fenster-Titel, Footer-Buttons, Fortschrittstext,
  Gruppen-Labels (inkl. „Modelle" / „Sonstige"), Statusmeldungen.

## Tests (Pflicht)
- `pin-direction.spec.ts`: 4 Richtungen (achsenparallel), Diagonale ignoriert → null,
  keine Linie → null, mehrere Linien → erste gewinnt, Epsilon.
- `export.spec.ts`: `symbolCategory` (Beispiele oben, inkl. leerem Ergebnis),
  `groupLibraryForExport` (Modell-Mapping via SpiceModel, kein Match → „Modelle",
  mehrere Kategorien → erste).
- `symbol-library.spec.ts`: `onProgress` wird mit korrekten done/total-Werten gerufen.
- `schematic-viewer.spec.ts`: „Verzeichnis…" öffnet Wizard über Einstellungen;
  „Export…" öffnet Export-Fenster; Escape schließt Export-Fenster zuerst;
  Export lädt nur ausgewählte Kategorien; Wizard-aus-Einstellungen schließt
  Einstellungen nicht.
- Docs „Required test cases": Block „Ab Task 36".

## GUI-Evidenz (Pflicht)
- `web/screenshots/task36-01-wizard-progress-bar.png`: Fortschrittsbalken mitten in
  einem Verzeichnis-Import (großes Verzeichnis, z. B. `sym/`).
- `web/screenshots/task36-02-settings-opens-wizard.png`: Einstellungen → „Verzeichnis…"
  → Wizard über dem Einstellungen-Fenster.
- `web/screenshots/task36-03-export-categories.png`: Export-Fenster mit Kategorien
  und Checkboxen.
- `web/screenshots/task36-04-export-selected.png`: Auswahl eingeschränkt (nur eine
  Kategorie).
- Alle Screenshots in Docs „Evidence (GUI-Abnahme)" auflisten.

## Abschluss
- `npm run test`, `npm run build` in `web/` grün; Rust: clippy/test/fmt (unverändert,
  nur Verifikation).
- Docs-Sektionen: „Nutzer-Symbolbibliothek (Web)" (Import/Export),
  „Start-Erfahrung (Task 25)" (Wizard aus Einstellungen, Fortschritt),
  „Struktur" (neue Dateien), „Required test cases", „Evidence", „Changelog".
