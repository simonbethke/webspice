# LTspice Modelldateien – Funktionsweise und Aufbau

Dieses Dokument beschreibt ausschließlich, wie LTspice-Modelldateien funktionieren, wo sie liegen und wie ihre Inhalte aufgebaut sind.

---

## 1. Was ist eine Modelldatei in LTspice?

Eine Modelldatei enthält elektrische Beschreibungen von Bauteilen, die über einfache numerische Werte (wie `10k` bei einem Widerstand oder `100n` bei einem Kondensator) hinausgehen. Dazu gehören:

* **Halbleiter- und Bauteilparameter** (z. B. Dioden-, Transistor-, JFET-, MOSFET- oder Passiv-Parameter)
* **Teilschaltungen (Subcircuits)**, die ein komplexeres Bauteil (z. B. Operationsverstärker, Regler oder verhaltensbasierte Modelle) aus internen Elementen, Quellen und eigenen Modellen zusammensetzen

---

## 2. Typische Speicherorte und Dateiformate

LTspice verteilt Modelle auf Standard-Bibliotheken, einzelne Modell-/Subcircuit-Dateien und projektlokale Dateien:

* **`lib/cmp/`**: Standard-Bauteilbibliotheken für Grund- und Halbleitermodelle:
  * `standard.dio` (Dioden)
  * `standard.bjt` (Bipolartransistoren)
  * `standard.jft` (Sperrschicht-FETs)
  * `standard.mos` (MOSFETs, häufig inklusive `VDMOS`)
  * `standard.res`, `standard.cap`, `standard.ind`, `standard.bead` (passive Bauteile mit Parametern/Toleranzen)
* **`lib/sub/`**: Einzelne Modell- und Subcircuit-Dateien (oft `*.sub`, `*.lib`, `*.mod`, `*.cir`).
* **Projektverzeichnis (neben `.asc`)**: Projektspezifische Modell- oder Subcircuit-Dateien, die direkt mit dem Schaltplan mitgeliefert werden.
* **Benutzerdefinierte Suchpfade**: Zusätzliche Ordner für Bibliotheken, die in LTspice konfiguriert sind.

---

## 3. Wie Schaltplan (`.asc`) und Symbol (`.asy`) auf Modelle verweisen

Damit ein Bauteil im Schaltplan ein Modell nutzt, greifen Symbol und Schaltplan-Instanz ineinander:

* **`Prefix`**: Legt fest, wie das Element in SPICE behandelt wird:
  * Primitive wie `R`, `C`, `L`, `D`, `Q`, `J`, `M`, `V`, `I` verweisen typischerweise auf ein `.model` (oder einen direkten Wert).
  * `X` kennzeichnet eine Subcircuit-Instanz, die auf einen `.subckt`-Block verweist.
* **`Value` / `SpiceModel` / `Value2` / `SpiceLine` / `SpiceLine2`**: Enthalten den Modellnamen, Parameter oder zusätzliche SPICE-Zeilen/Argumente.
* **`ModelFile`**: Gibt im Symbol (`.asy`) an, in welcher externen Datei das Modell bzw. der Subcircuit zu finden ist.
* **Pin-Reihenfolge (`SpiceOrder`)**: Bei Subcircuits ordnet die Pin-Reihenfolge im Symbol die Anschlüsse der Instanz den Ports des `.subckt`-Headers zu.

---

## 4. Suchreihenfolge beim Auflösen eines Modells

Wird ein Modellname für ein Bauteil gesucht, wird er typischerweise in dieser Reihenfolge aufgelöst:

1. **Im Schaltplan (`.asc`) selbst** (direkt als SPICE-Direktive hinterlegte `.model`- oder `.subckt`-Definitionen)
2. **Über explizite Datei-Direktiven im Schaltplan** (wie `.lib <Datei>` oder `.inc <Datei>`, relativ zum Schaltplan oder über Suchpfade)
3. **Über das `ModelFile`-Attribut des Symbols (`.asy`)**
4. **In den Standard-Bibliotheken unter `lib/cmp/`** (bei passenden Modelltypen)
5. **In den Subcircuit-/Library-Verzeichnissen** (`lib/sub/` und konfigurierte Suchpfade)

Modellnamen in SPICE sind traditionell **nicht** case-sensitiv (`2n3904` und `2N3904` meinen denselben Namen).

---

## 5. Aufbau von SPICE-Modelldateien

Modelldateien sind reine Textdateien mit SPICE-Syntax.

### Grundregeln der Textstruktur

* **Kommentare**: Zeilen, die mit `*` beginnen (je nach Kontext auch `;` oder `$`), sind Kommentare.
* **Zeilenfortsetzung (`+`)**: Eine Zeile, die mit `+` beginnt, gehört logisch zur vorherigen Zeile. Lange Parameterlisten werden dadurch auf mehrere Zeilen aufgeteilt.
* **Direktiven**: Anweisungen beginnen mit einem Punkt `.` (z. B. `.model`, `.subckt`, `.ends`, `.param`, `.func`, `.lib`, `.inc`).
* **Zahlen und Einheiten-Suffixe**: Werte können wissenschaftliche Notation (`1e-9`) oder Suffixe nutzen (`10p`, `100n`, `4.7u`, `1k`, `1Meg`). Klassisch steht `m`/`M` für Milli (`1e-3`) und `Meg` für Mega (`1e6`).

### `.model` – Gerätemodell

Beschreibt ein einzelnes Bauteilmodell mit Typ und Parameterliste:

```spice
.model <ModellName> <ModellTyp> ( <Param1>=<Wert1> <Param2>=<Wert2> ... )
```

Beispiel:

```spice
.model 1N4148 D (IS=2.52E-9 RS=0.568 N=1.752 CJO=4E-12 M=0.4 TT=11.54E-9)
```

Typische Modelltypen sind z. B. `D` (Diode), `NPN` / `PNP` (Bipolar-Transistor), `NJF` / `PJF` (JFET), `NMOS` / `PMOS` / `VDMOS` (MOSFET).

### `.subckt ... .ends` – Teilschaltung

Beschreibt eine gekapselte Teilschaltung mit eigenen Anschlüssen (Ports), internen Bauteilen und oft eigenen lokalen `.model`- oder `.param`-Definitionen:

```spice
.subckt <Name> <Port1> <Port2> ...
  * Interne Elemente, Quellen, Ausdrücke und lokale .model-Blöcke
.ends [<Name>]
```

Eine Modelldatei kann mehrere `.model`- und `.subckt`-Blöcke enthalten, und `.subckt`-Blöcke können weitere `.subckt`-Definitionen einschließen.