# LTspice UI & Syntax Spezifikation: "Edit Simulation Command"

## 1. Übersicht & Kontext
* **Software:** LTspice (Analog Devices / Linear Technology)
* **Dialog-Titel:** `Edit Simulation Command`
* **Zweck:** Grafische Benutzeroberfläche (GUI) zur Konfiguration und Generierung von SPICE-Simulationsdirektiven (`.tran`, `.ac`, `.dc`, `.noise`, `.tf`, `.op`), die anschließend als Text-Direktive im Schaltplan (Schematic) platziert werden.
* **Struktur des Fensters:**
  * **Oberer Bereich:** 6 Tabs für die verschiedenen Analyse-Modi (`Transient`, `AC Analysis`, `DC sweep`, `Noise`, `DC Transfer`, `DC op pnt`).
  * **Mittlerer Bereich:** Kontextabhängige Eingabefelder, Dropdown-Menüs und Checkboxen für den gewählten Analyse-Modus sowie eine kurze englischsprachige Funktionsbeschreibung.
  * **Unterer Bereich:** 
    * Statische Anzeige der allgemeinen SPICE-Syntax (`Syntax: ...`).
    * Editierbares Textfeld für den finalen, generierten SPICE-Befehl (Live-Vorschau / direkte Bearbeitung).
    * Aktionsbuttons: `Cancel` (Verwerfen) und `OK` (Übernehmen und im Schaltplan platzieren).
* **Hinweis zu den Screenshot-Werten:** In den vorliegenden Screenshots wurde zuvor der Befehl `.tran 0 5 4995m` eingegeben. Beim Wechseln der Tabs übernimmt LTspice die bestehenden Parameter-Tokens (`0`, `5`, `4995m`) automatisch in die Felder des jeweiligen neuen Tabs, was dort teils zu unsinnigen Platzhalterwerten führt (z. B. `0` als Quellenname oder `4995m` als Stoppfrequenz).

---

## 2. Detaillierte Tab-Spezifikationen

### 2.1 Tab: `Transient` (Transientenanalyse / Zeitbereich)
* **GUI-Beschreibung:** *"Perform a non-linear, time-domain simulation."*
* **Funktion:** Berechnet das nichtlineare Verhalten der Schaltung über einen definierten Zeitraum (ähnlich einem Oszilloskop).
* **SPICE-Syntax:** `.tran <Tprint> <Tstop> [<Tstart> [<Tmaxstep>]] [<option> [<option>] ...]`
  *(Hinweis: LTspice nutzt in der GUI-Generierung standardmäßig `0` als `<Tprint>`, gefolgt von `<Tstop>`, `<Tstart>`, `<Tmaxstep>`).*

#### Eingabefelder:
1. **`Stop time` (`<Tstop>`):** Gesamtdauer der Simulation in Sekunden (z. B. `5` für 5 Sekunden oder `10m` für 10 Millisekunden). Pflichtfeld.
2. **`Time to start saving data` (`<Tstart>`):** Zeitpunkt (in Sekunden), ab dem Simulationsdaten in die `.raw`-Datei geschrieben werden (im Screenshot: `4995m` = 4,995 Sekunden). Dient dazu, Einschwingvorgänge auszublenden und Speicherplatz zu sparen. Der Zeitachse wird dabei ein Offset abgezogen, sodass bei `Tstart` die Anzeige bei $t = 0$ beginnt.
3. **`Maximum Timestep` (`<Tmaxstep>`):** Maximale Schrittweite der numerischen Integration in Sekunden. Verhindert, dass der Solver bei schnellen Signalen oder Oszillatoren zu große Zeitschritte wählt und Details übersieht.

#### Checkboxen (Optionen):
1. **`Start external DC supply voltages at 0V` (SPICE-Flag: `startup`):**
   * *Funktion:* Alle unabhängigen Spannungs- und Stromquellen starten bei $0\,\text{V}$ bzw. $0\,\text{A}$ und fahren innerhalb der ersten $20\,\mu\text{s}$ linear auf ihren Nennwert hoch. Hilft bei Konvergenzproblemen (z. B. bei Schaltreglern oder Oszillatoren).
2. **`Stop simulating if steady state is detected` (SPICE-Flag: `steady`):**
   * *Funktion:* Beendet die Simulation automatisch, sobald ein stationärer Zustand (eingeschwungener Zustand) erkannt wird. Funktioniert primär mit proprietären Schaltregler-ICs (LTC/ADI) und erfordert eine entsprechende Last- oder Reglerkonfiguration.
3. **`Don't reset T=0 when steady state is detected` (SPICE-Flag: `nodiscard`):**
   * *Aktivierung:* Nur auswählbar, wenn `Stop simulating if steady state is detected` aktiviert ist (im Screenshot ausgegraut/deaktiviert).
   * *Funktion:* Standardmäßig verwirft LTspice die Daten vor Erreichen des Steady-States und setzt die Zeitachse zurück. Diese Option verhindert das Verwerfen und behält den gesamten Zeitverlauf bei.
4. **`Step the load current source` (SPICE-Flag: `step`):**
   * *Funktion:* Führt automatisch einen Lastsprung (Load Step) an einer im Schaltplan definierten Stromquelle aus (die mit dem Attribut `load` markiert ist), um das Einschwingverhalten (Transient Response) eines Reglers zu testen.
5. **`Skip initial operating point solution` (SPICE-Flag: `uic` - Use Initial Conditions):**
   * *Funktion:* Überspringt die Berechnung des DC-Arbeitspunktes (`.op`) vor Beginn der Transientenanalyse. Stattdessen werden alle Knoten auf $0\,\text{V}$ gesetzt, sofern nicht explizit Anfangsbedingungen via `.ic` oder `IC=` definiert wurden.

---

### 2.2 Tab: `AC Analysis` (Kleinsignal-Wechselstromanalyse / Frequenzbereich)
* **GUI-Beschreibung:** *"Compute the small signal AC behavior of the circuit linearized about its DC operating point."*
* **Funktion:** Linearisiert die Schaltung um ihren DC-Arbeitspunkt und berechnet den komplexen Frequenzgang (Amplitude und Phase, Bode-Diagramm) über einen definierten Frequenzbereich.
* **SPICE-Syntax:** `.ac <oct, dec, lin> <Npoints> <StartFreq> <EndFreq>`

#### Eingabefelder & Auswahl:
1. **`Type of sweep` (`<oct, dec, lin>`):** Dropdown-Menü zur Wahl der Frequenzskalierung *(im Screenshot ist das Dropdown-Feld durch den ungültigen Übernahmewert `0` leer/unselektiert)*:
   * `Octave` (`oct`): Logarithmische Teilung nach Oktaven (Verdopplung der Frequenz).
   * `Decade` (`dec`): Logarithmische Teilung nach Dekaden (Verzehnfachung der Frequenz) – Standard für Bode-Diagramme.
   * `Linear` (`lin`): Lineare Teilung der Frequenzschritte.
   * *(Hinweis: In der allgemeinen SPICE-Syntax existiert auch `list`, was in der GUI primär über den Befehl `.ac list <Freq1> <Freq2> ...` abgebildet wird).*
2. **`Number of points` (`<Npoints>`):** Anzahl der Simulationspunkte pro Oktave, pro Dekade oder insgesamt (bei `lin`), abhängig vom gewählten Sweep-Typ.
3. **`Start frequency` (`<StartFreq>`):** Startfrequenz des Sweeps in Hertz ($\text{Hz}$). Darf bei logarithmischen Sweeps (`oct`, `dec`) nicht `0` sein.
4. **`Stop frequency` (`<EndFreq>`):** Endfrequenz des Sweeps in Hertz ($\text{Hz}$).

---

### 2.3 Tab: `DC sweep` (Gleichstrom-Parameterdurchlauf)
* **GUI-Beschreibung:** *"Compute the DC operating point of a circuit while stepping independent sources and treating capacitances as open circuits and inductances as short circuits."*
* **Funktion:** Berechnet wiederholt den DC-Arbeitspunkt, während der Wert von bis zu drei unabhängigen Spannungs- oder Stromquellen (oder der Temperatur) schrittweise verändert wird (z. B. zur Aufnahme von Dioden- oder Transistor-Kennlinienfeldern).
* **SPICE-Syntax:** `.dc [<oct,dec,lin>] <Source1> <Start> <Stop> [<Incr>] [<source2> ...]`

#### Sub-Tabs (Quellen-Hierarchie):
* **`1st Source` / `2nd Source` / `3rd Source`:** Ermöglicht verschachtelte Sweeps (Nested Sweeps). `1st Source` ist die innere Schleife, `2nd Source` und `3rd Source` sind die äußeren Schleifen (z. B. $U_{CE}$ als 1. Quelle und $I_B$ als 2. Quelle für ein Ausgangskennlinienfeld).

#### Eingabefelder (identisch für alle 3 Sub-Tabs):
1. **`Name of 1st [2nd/3rd] source to sweep` (`<Source1>`):** Bauteilbezeichnung der unabhängigen Spannungs- oder Stromquelle im Schaltplan (z. B. `V1`, `I1`) oder das Schlüsselwort `temp` für einen Temperatur-Sweep.
2. **`Type of sweep`:** Dropdown-Menü (im Screenshot aufgeklappt sichtbar) mit 4 Optionen:
   * `Linear` (Syntax-Token: keins bzw. `lin`): Gleichmäßige Schrittweite.
   * `Octave` (Syntax-Token: `oct`): Logarithmisch in Oktaven.
   * `Decade` (Syntax-Token: `dec`): Logarithmisch in Dekaden.
   * `List` (Syntax-Token: `list`): Simulation exakt für eine manuell eingegebene Liste von Werten.
3. **`Start value` (`<Start>`):** Anfangswert der Quelle (in $\text{V}$, $\text{A}$ oder $^\circ\text{C}$). *(Bei Wahl von `List` ändern sich die Felder dynamisch zu einer Werteliste).*
4. **`Stop value` (`<Stop>`):** Endwert der Quelle.
5. **`Increment` (`<Incr>`):** Schrittweite (bei `Linear`) bzw. Anzahl der Punkte pro Oktave/Dekade (bei `Octave`/`Decade`).

---

### 2.4 Tab: `Noise` (Rauschanalyse)
*(Hinweis: Dieser Tab ist in den Screenshots nicht aktiv angeklickt, gehört aber fest zur Tab-Leiste des Fensters und wird der Vollständigkeit halber für die KI-Dokumentation aufgeführt).*
* **Funktion:** Berechnet die spektrale Rauschleistungsdichte (eingangs- und ausgangsbezogen) einer linearisierten Schaltung über einen Frequenzbereich.
* **SPICE-Syntax:** `.noise V(<out>[,<ref>]) <src> <oct, dec, lin> <Npoints> <StartFreq> <EndFreq>`
* **Typische GUI-Felder:** `Output` (Ausgangsknoten, z. B. `V(out)`), `Input` (Bezugsquelle für das äquivalente Eingangsrauschen, z. B. `V1`), `Type of sweep`, `Number of points`, `Start frequency`, `Stop frequency`.

---

### 2.5 Tab: `DC Transfer` (Kleinsignal-Gleichstrom-Übertragungsfunktion)
* **GUI-Beschreibung:** *"Find the DC small-signal transfer function."*
* **Funktion:** Berechnet im DC-Arbeitspunkt drei spezifische Kleinsignal-Kenngrößen:
  1. Das DC-Übertragungsverhältnis (Verstärkung: $\frac{V_{\text{out}}}{V_{\text{in}}}$, $\frac{V_{\text{out}}}{I_{\text{in}}}$, $\frac{I_{\text{out}}}{V_{\text{in}}}$ oder $\frac{I_{\text{out}}}{I_{\text{in}}}$).
  2. Den DC-Eingangswiderstand an der angegebenen Quelle.
  3. Den DC-Ausgangswiderstand am angegebenen Ausgangsknoten.
* **SPICE-Syntax:** `.tf V(<out>[,<ref>]) <src>` (bzw. `I(<Vsrc>)` als Ausgang).

#### Eingabefelder:
1. **`Output`:** Ausgangsgröße, für die die Übertragungsfunktion berechnet wird (z. B. Knotenspannung `V(out)` oder Strom durch eine Spannungsquelle `I(V2)`).
2. **`Source` (`<src>`):** Name der unabhängigen Eingangsquelle (z. B. `V1` oder `I1`).

---

### 2.6 Tab: `DC op pnt` (DC-Arbeitspunktanalyse)
* **GUI-Beschreibung:** *"Compute the DC operating point treating capacitances as open circuits and inductances as short circuits."*
* **Funktion:** Berechnet den stationären Gleichstrom-Arbeitspunkt der Schaltung. Kondensatoren werden dabei als Leerlauf (offene Klemmen) und Induktivitäten als Kurzschluss behandelt. Das Ergebnis wird nicht als Plot, sondern als Textliste aller Knotenspannungen und Bauteilströme in einem Pop-up-Fenster ausgegeben.
* **SPICE-Syntax:** `.op`
* **Eingabefelder:** Keine. Dieser Modus benötigt keine weiteren Parameter.

---

## 3. Zusammenfassung der SPICE-Einheiten-Suffixe (Kontext für die KI)
In allen numerischen Eingabefeldern (wie im Screenshot `4995m`) akzeptiert LTspice standardisierte SPICE-Multiplikatoren (Case-Insensitive):
* `f` = $10^{-15}$ (Femto)
* `p` = $10^{-12}$ (Piko)
* `n` = $10^{-9}$ (Nano)
* `u` = $10^{-6}$ (Mikro)
* `m` = $10^{-3}$ (Milli) – *Achtung: `M` steht in SPICE ebenfalls für Milli, nicht für Mega!*
* `k` = $10^{3}$ (Kilo)
* `meg` = $10^{6}$ (Mega)
* `g` = $10^{9}$ (Giga)
* `t` = $10^{12}$ (Tera)