# Änderungen

Was sich von Version zu Version an ZIDEKICK (vorher „Zwift Routen-Navi“) geändert hat. Neue
Änderungen kommen unter „Unveröffentlicht“; beim Paketbau mit Versionsangabe
(`npm run paket -- 0.2.6`) wird daraus die neue Version mit Datum.

## Unveröffentlicht

## Unveröffentlicht

Vorschlag: 0.10.1

- Entwicklung: Der Mac-Test für einen zweiten Start der App wartet asynchron und leert dabei die Ausgabe des
  laufenden Servers, ohne die Testvorgabe `PORT=12345`; schlägt er fehl, zeigt er das Protokoll. Am Programm selbst ändert sich nichts.

## 0.10.0 – 2026-12-27

- macOS (Testversion, Beitrag von Sean/ssemone): ZIDEKICK läuft auf dem Mac als Menüleisten-App aus einem DMG
  (Apple Silicon und Intel). Die Navigation liest die Weltdaten aus der lokalen Zwift-Installation; Abbiegen und
  Automatik funktionieren, wenn ZIDEKICK in den Bedienungshilfen erlaubt ist und Zwift im Vordergrund läuft.
  Die App nutzt dieselbe Portwahl wie Windows: Ist 8787 belegt, startet sie auf dem nächsten freien Port und öffnet
  die Steuerung dort; läuft ZIDEKICK schon, öffnet ein zweiter Start nur dessen Steuerung.
- Einheiten: In der Steuerung oben neben der Sprache schaltet ein Umschalter „km | mi“ zwischen metrisch (km, m, km/h) und imperial
  (mi, ft, mph, Pace je Meile) um. Das gilt für Karte, Planer, Steuerung und Datenseite auf allen Geräten.
  Gespeichert und exportiert wird weiter metrisch; Watt, W/kg und FTP bleiben gleich. Die Tabelle der Datenseite
  bleibt in Kilometer-Abschnitten, weil die Fahrten so aufgezeichnet sind (Werte darin umgerechnet).
- Datenseite: Fahrten auf Zwift-Video-Routen erscheinen im Weltfilter unter „Zwift Video“. Zwift speichert für sie
  die echten Koordinaten der Strecke (etwa Arches National Park oder den Du-Toitskloof-Pass); die Welt „Red Rock“
  beruhte auf genau so einer Fahrt und ist entfernt. Climb-Portal-Anstiege stehen nur noch unter der Welt, von der
  aus sie gefahren wurden, statt bei jedem Weltfilter. Hat eine Welt nur Fahrten ohne erkannte Route, sagt die
  Liste, dass sie in der Übersicht stehen. Crit City wird jetzt als eigene Welt erkannt (bisher ohne Welt).
- Steuerung: Die Sprache wählt man oben über einen Knopf mit Globus und Kürzel („DE“). Er öffnet eine Liste aller
  Sprachen in ihrer eigenen Schreibweise, bedienbar auch mit den Pfeiltasten. Passt zum Umschalter „km | mi“ daneben.
- Port: Belegt ein anderes Programm Port 8787 (beim Laufen 8788), startet ZIDEKICK auf dem nächsten freien
  Port und merkt ihn sich, damit Lesezeichen und gekoppelte Geräte weiter passen. Läuft ZIDEKICK schon, öffnet
  ein weiterer Start nur dessen Steuerung, statt mit „Port belegt“ abzubrechen. Unter „Erweitert“ zeigt die
  Steuerung den Port und lässt einen anderen für den nächsten Start festlegen. Mit `--port` bleibt es beim
  angegebenen Port. Hinweis eines Mac-Testers.
- Eigene Routen: Der Einstieg mitten in wiederholte Straßenabschnitte rastet zuverlässiger ein.
- Aktivitäten: FIT-Dateien ohne Startzeit lassen sich anhand der Sitzungsdauer einlesen.
- Gestaltung: Karte, Steuerung, Routenplaner und Datenseite teilen sich jetzt Farben und Grundbausteine
  (`public/basis.css`). Ausgewähltes ist überall orange gefüllt, der Tastatur-Fokus überall blau, Kacheln haben im
  hellen Modus einen leichten Schatten. Die Datenseite hat größere Schrift und größere Knöpfe zum Antippen; die
  Kopfzeile des Routenplaners passt jetzt auch auf schmale Handys. Im Dunkelmodus der Karte haben Warnungen, Sprints
  und Bergwertungen in den Leisten jetzt passende dunkle Farben.
- Entwicklung: `DESIGN.md` beschreibt Farben, Schrift, Bausteine und Bedienregeln für alle Seiten.
- Entwicklung: Mac-Testversionen (DMG für Apple Silicon und Intel) werden von Hand auf Codemagic gebaut (`codemagic.yaml`).
  Der Bau auf GitHub ist wieder entfernt, weil GitHubs Mac-Rechner nie verfügbar waren.

## 0.9.0 – 2026-12-20

- Kopplung: Abbiegen, Automatik, Routen ändern und Einstellungen gehen im Heimnetz nur noch von gekoppelten
  Geräten aus, nicht mehr von jedem Gerät im WLAN. Ansehen darf die Karte weiterhin jedes. Der QR-Code in der
  Steuerung koppelt beim Scannen gleich mit; ohne Kamera (z. B. App vom Home-Bildschirm) im Menü ☰ der Karte
  „Gerät koppeln“ wählen und den sechsstelligen Code aus der Steuerung eingeben. Der Code gilt zehn Minuten und
  nur einmal, nach fünf Fehlversuchen gibt es eine Minute Sperre. Die Steuerung listet die gekoppelten Geräte
  und kann sie entfernen. Am Zwift-PC selbst braucht es keine Kopplung. Bereits genutzte Handys müssen nach dem
  Update einmal neu koppeln.
- Paket: Neue Datei THIRD-PARTY-NOTICES.txt nennt alle fremden Bestandteile (Node.js, Kartendaten von
  OpenStreetMap) mit ihren Lizenzen. node/LICENSE.txt enthält jetzt den vollständigen Lizenztext von Node.js
  samt V8, OpenSSL, ICU und libuv statt nur eines Links; der Paketbau lädt ihn einmal je Node-Version.

## 0.8.2 – 2026-12-20

- Steuerung: Unter jeder eigenen Route steht der nächste Einstieg wie im Planer, also die Zwift-Route mit der kürzesten
  Anfahrt und die km bis zum Start (oder „direkt am Start“). Der Umweg über den Planer entfällt.
- Datenseite: Am selben Tag stehen die Runden in ihrer Reihenfolge (R1 vor R2 …), die Tage bleiben neueste zuerst.
- Datenseite: Fahrten auf einer früheren Version der Route lassen sich wieder anklicken; ein Klick zeigt sie allein (mit
  Fahrten derselben Version vergleichbar), ein Klick auf eine Fahrt der aktuellen Version wechselt zurück.
- Datenseite: „1 Fahrt“ statt „1 Fahrten“ im Tooltip der Routenliste.
- Datenseite: Die Wertungen zeigen in der letzten Spalte die Bestzeit aller Runden, auch von anderen Routen mit
  derselben Wertung (gleicher Name, gleiche Welt), dazu den Abstand der gewählten Fahrt und woher die Bestzeit stammt.
  Wertungen unter einer Minute (Sprints) in Sekunden mit Zehnteln.
- Datenseite: Die gewählten Fahrten einer Route stehen als Chips mit Farbe und Zeit unter dem Namen; × wählt ab.
  Weitere Fahrten kommen über „+ Fahrt (n) ▾“: ein Menü mit allen Fahrten (Datum/Runde, Zeit, Ø Tempo), sortierbar nach
  „Neueste zuerst“, „Schnellste zuerst“ und „Langsamste zuerst“ (Teilrunden und fast vollständige dabei hinten; die Wahl
  bleibt im Browser). Es bleibt beim Wählen offen und schließt mit „Fertig“, Esc oder Klick daneben. So bleibt die Auswahl
  auch bei vielen Fahrten übersichtlich.
- Datenseite: Die Felder „Für ältere Fahrten: FTP · Gewicht“ sind eingeklappt. Neben FTP und Gewicht der Fahrt steht
  „ändern“, wenn gezeigte Fahrten diese Vorgabe nutzen (Fahrten aus der Zeit vor der Mitschrift); ein Klick öffnet die
  Felder. Fehlt die Vorgabe ganz, stehen sie gleich offen.
- Routenplaner: Eigene Routen lassen sich als Datei weitergeben. Unter „Meine Routen“ speichert „Exportieren“ je Route
  eine kleine Datei (`Name.zidekick.json`), „Route importieren …“ oben in der Liste liest eine ein. Vor dem Speichern
  zeigt der Planer Name, Welt, km und Höhenmeter; nach „Übernehmen“ öffnet er die Route auf der Karte. Die Datei wird
  streng geprüft: Übernommen werden nur Name, Welt, Sportart, Rundkurs und Wegpunkte (höchstens 200, jede Straße muss es
  in der Welt geben, alle Werte im erlaubten Bereich), alles andere wird verworfen; Länge und Höhenmeter rechnet
  ZIDEKICK neu. Fehlerhafte Dateien werden mit Grund abgelehnt. Eine importierte Route überschreibt nichts; bei gleichem
  Namen kommt „(2)“ dazu.
- Eigene Routen: Beim Start rechnet ZIDEKICK Länge und Höhenmeter aller eigenen Routen mit dem aktuellen Planer neu
  und speichert sie, wenn sie abweichen. Routen aus älteren Versionen hatten noch die damals berechnete Länge (z. B.
  5,18 statt 5,00 km); Steuerung, Planer, Datenseite und Export zeigen jetzt dieselbe. Die Wegpunkte bleiben unverändert.

## 0.8.1 – 2026-12-17

- Steuerung und Routenplaner folgen jetzt auch der Darstellung hell/dunkel/wie Gerät. Die Kartenfläche im
  Planer bleibt unverändert; dunkel werden Leisten, Listen, Knöpfe und Höhenprofil. Die Einstellung in der
  Steuerung heißt deshalb „Darstellung (Karte, Steuerung, Planer, Daten)“ und schaltet die Steuerung sofort um.
- Datenseite: Bis zu 5 Fahrten lassen sich vergleichen. Kennzahlen zeigen unter dem großen Wert je weitere
  Fahrt eine kleine Zeile in ihrer Farbe, ohne Datum; je Fahrt ein Zonenring.
- Datenseite: Die Kilometertabelle zeigt die Werte, die über dem Profil gewählt sind (Tempo, Watt, Puls, Kadenz,
  Gang), mit einer Spalte je gewählter Fahrt. Auch Wertungen und Teilrunden-Hinweise gelten für alle gewählten Fahrten.
- Datenseite: Die Gesamtzahlen („Gesamt“ statt „Seit Beginn der Mitschrift“), „Diese Woche“, die Wochenbalken
  und die Zeit in Zonen zählen jetzt alle Zwift-Fahrten aus Zwifts FIT-Dateien, auch ältere ohne Mitschrift,
  samt Anfahrt, Strecken zwischen Routen und Freeride (grau: „ohne Route“). Bestwerte bleiben bei den Routenfahrten.
- Steuerung: Neben „Daten öffnen“ zeigen kleine Balken die km der letzten 8 Wochen, diese Woche orange.
- Datenseite: Über dem Profil lassen sich mehrere Werte zugleich wählen; die Kilometertabelle zeigt sie nebeneinander,
  das Profil den zuletzt gewählten. Bei einer Fahrt alle, bei zwei Fahrten zwei, ab drei Fahrten einer (mehr, wenn Platz ist).
- Datenseite: Das Profil zeichnet alle gewählten Werte, je Fahrt in ihrer Farbe; der zuletzt gewählte durchgezogen, die
  anderen gestrichelt, Gang als Treppe. Darunter eine Legende mit Linienart und Spanne je Wert, der Hinweis nennt alle Werte.
- Datenseite und Steuerung: Die Wochenbalken „Diese Woche“ zeigen Wochenbeginn, km je Woche und „Ø … km“ an der Linie.
- Datenseite: Abgebrochene Runden (auf einer Route gefahren, aber keine volle Runde) stehen in „Je Woche“ heller und schraffiert in der Farbe ihrer Routengruppe statt grau.
- Datenseite: Kein doppelter Punkt mehr im Hinweis unter dem Profil („Fahrt vom 15.12.“).

## 0.8.0 – 2026-12-16

- Neu: Datenseite unter `/daten` (Menü der Karte und Steuerung). Sie zeigt alle abgeschlossenen
  Fahrten seit Beginn der Mitschrift in drei Gruppen: eigene Routen, Zwift-Routen
  und Climb Portal. Jede volle Runde ist ein eigener Versuch; „fast vollständig“ heißt mindestens
  90 % und dann direkt auf eine andere eigene Route gewechselt. Zwift-Routen in derselben Sitzung
  wie eine eigene Route (davor oder danach, etwa um in die Welt zu kommen) zählen nicht mit.
  Bei geänderten eigenen Routen vergleicht sie nur dieselbe Version,
  ältere sind grau; gelöschte Routen behalten ihre Fahrten und sind als „gelöscht“ markiert.
- Datenseite: Je Fahrt Ø, NP, IF, Maximum und beste 5 s, 1 min, 5 min und 20 min mit W/kg,
  Leistungszonen als Ringe, Höhenprofil mit Tempo, Leistung, Puls, Kadenz und Gang, Zonenband und
  Kilometertabelle. Die Fahrten lassen sich umschalten. Die Werte stammen aus Zwifts FIT-Aktivitätsdatei,
  wenn sie zur Fahrt passt, sonst aus ZIDEKICKs eigener Mitschrift. Alles bleibt auf dem PC, nichts wird
  hochgeladen.
- Neu: ZIDEKICK schreibt ab jetzt auch FTP, Gewicht, Gang und Segmentergebnisse mit. Für ältere Fahrten
  lassen sich FTP und Gewicht auf der Datenseite unter „für ältere Fahrten“ eintragen; die Werte werden
  neu berechnet, bei laufender Fahrt erst danach.
- Datenseite: Begann die Mitschrift mitten in der Runde (höchstens bei 50 %), zählt die Runde bis ins
  Ziel als Teilrunde, etwa „ab 6 %“; sie ist wählbar, nie vorausgewählt, ihre Zeit ist nicht vergleichbar.
- Datenseite: Die Gruppen der Routenliste lassen sich zuklappen, darüber filtert ein Weltfilter eigene und
  Zwift-Routen; beides merkt sich der Browser.
- Datenseite: Startansicht ist eine Übersicht mit Gesamtzeit, Strecke, Höhenmetern, dieser Woche, Bestwerten
  (ein Klick öffnet die Fahrt), Kilometern, Stunden oder Höhenmetern je Woche, Zeit in Zonen sowie den
  zuletzt und meistgefahrenen Routen; der Weltfilter gilt auch hier. Teilrunden zählen überall mit, auch bei
  den Bestwerten. Hell und dunkel folgen der Einstellung der Karte.
- Steuerung: Die Datenseite hat unter „Meine Routen“ einen eigenen Bereich „Meine Fahrten“ mit Knopf.
- Windows-Paket: Beim Start legt ZIDEKICK im Programmordner die Verknüpfungen „ZIDEKICK“ und
  „ZIDEKICK Run“ mit dem ZIDEKICK-Symbol an. Die `.cmd`-Dateien selbst können kein eigenes Symbol tragen.
- Anmeldung: Das gespeicherte Erneuerungs-Token ist unter Windows jetzt verschlüsselt (DPAPI), nur das
  eigene Windows-Konto auf diesem PC kann es lesen. Eine vorhandene Anmeldung wird beim ersten Start
  umgestellt, neu anmelden muss man sich nicht. Unter macOS und Linux ist die Datei nur für den eigenen
  Benutzer lesbar.
- README und FAQ: Neue Strecken, Routen oder Karten in Zwift lädt ZIDEKICK, wenn man es einmal beendet
  und wieder startet.

## 0.7.1 – 2026-12-13

- Steuerung neu geordnet: Oben steht, was man zum Losfahren braucht (Anmeldung, QR-Code fürs Handy,
  Meine Routen), darunter die Einstellungen. Seltenes liegt zugeklappt unter „Erweitert“: Zwift-Konto,
  Speicherort, Zwift-Ordner und Protokoll. „ZIDEKICK BEENDEN“ bleibt immer sichtbar.
- Steuerung: Die Sprache wählt man jetzt ganz oben rechts. Auf dem Handy steht statt des QR-Codes nur
  der Knopf „Karte öffnen“.
- Französisch, Spanisch, Italienisch: Die Sortierauswahl bei „Meine Routen“ ist jetzt übersetzt, bisher
  stand sie auf Englisch.
- Meine Routen: Im Planer und in der Steuerung lässt sich die Liste jetzt nach Welt und Länge filtern.
  Zur Wahl steht nur, was es bei den eigenen Routen gibt, jeweils mit Anzahl.
- Karte: Die genaue Landkarte (Wasser, Wald, Wiesen …) entsteht jetzt auch, wenn Zwifts Daten nicht in
  `%LOCALAPPDATA%\Zwift` liegen, etwa unter „Dokumente“ oder in einem selbst angegebenen Ordner. Bisher
  blieb es dort beim einfacheren Gelände. Gibt man den Ordner erst in der Steuerung an, entsteht sie
  gleich danach, ohne Neustart.

## 0.7.0 – 2026-12-13

- Anfahrt zu einer eigenen Route: Der ganze Weg bis zum Start (bis zu 10 km) steht gestrichelt auf der
  Karte, sobald das Navi ihn berechnet hat. Bisher kam die gestrichelte Linie erst auf den letzten
  2–3 km, davor höchstens eine Luftlinie zum Start.
- Automatik: Geht das Abbiegefenster gleich nach einem Straßenwechsel auf, erkennt sie den Weg der Route
  jetzt auch dort. Bisher meldete sie „Weg der Route an dieser Kreuzung unklar“ und drückte nicht
  (gesehen in Watopia an zwei Kreuzungen vor dem Epic KOM).
- Neu: Updates behalten die eigenen Daten. Routen, Anmeldung, Einstellungen, Zertifikat und Gelerntes
  liegen jetzt an einem festen Ort je Benutzer (Windows: `%LOCALAPPDATA%\ZIDEKICK`, macOS:
  `~/Library/Application Support/ZIDEKICK`) statt im Programmordner. Beim ersten Start kopiert ZIDEKICK
  sie aus einer älteren Version, die daneben liegt; der alte Ordner bleibt unverändert.
- Neu in der Steuerung: „Deine Daten“ zeigt den Speicherort, öffnet den Ordner und übernimmt auf Wunsch
  Daten aus einer älteren Version, die woanders liegt.

## 0.6.1 – 2026-12-11

- Navi: Die Kopfzeile mit gefahrenen und offenen Kilometern bleibt auf dem Handy einzeilig. Reicht der
  Platz nicht (etwa im Climb Portal mit den Höhenmetern bis zum Ziel), fällt „Gesamt“ samt Kilometern weg.
- Automatik: An Abzweigungen auf reine Laufwege (in Watopia etwa „Run Path“ und „May Field“) drückt sie
  auf dem Rad keine Taste mehr. Zwift bietet dort beim Radfahren keine Wahl an; bisher kam dann
  „Zwift hat ← nicht angenommen – bitte selbst wählen“ (gesehen auf der Route „Quick“).
- Neu: HUD-Werte direkt im Navi tauschen. Ein langer Druck auf eine Kachel (am PC Rechtsklick) zeigt
  die Werte, die gerade nicht in der Leiste stehen; ein Tipp darauf ersetzt die Kachel an derselben
  Stelle. Gespeichert wie in der Steuerung, gilt also für alle Geräte. Ein kurzer Tipp bleibt wie
  bisher (z. B. Durchschnitt bei Tempo).
- Neu: Die Abbiegeautomatik gibt es jetzt auch beim Laufen. Sie arbeitet dort wie beim Rad; an
  Kreuzungen zählen nur Richtungen, die man laufen darf.

## 0.6.0 – 2026-12-09

- Neu: Climb Portal. Fährst du durchs Portal, zeigt das Navi den Anstieg als eigene Strecke: Name
  mit „Portal“, Kilometer und Höhenmeter bis zum Zielbogen, Höhenprofil, deine Lage am Berg. Nach
  dem Umdrehen die Abfahrt, zurück in der Welt wieder die Route. Strecke und Höhen kommen aus Zwifts
  Daten auf dem PC (alle 57 Portal-Anstiege). Abbiegehinweise, Routenangebote und Automatik sind im
  Portal aus.
- Neu: Karten für Portal-Anstiege aus OpenStreetMap (alle 55 Anstiege, u. a. Col du Télégraphe, Tourmalet, Stelvio, Trollstigen, Galibier, Puy de Dôme, Madone, Couillole, Mt. Fuji, Mt. Hamilton, Croix de Fer, Madeleine, Sarenne, Hautacam, Aspin, Sa Calobra, Poggio, Old La Honda und die Klassiker-Hügel in Flandern und den Ardennen), im Stil der übrigen Karten und nach Norden
  ausgerichtet (Straßen, Wald, Wiesen, Wasser, Orte, Gipfel). ZIDEKICK legt sie auf dem eigenen
  Rechner auf Zwifts Strecke; passt sie nicht sicher, gibt es den Anstieg ohne Karte. Den Anstieg
  selbst zeichnet das Navi aus Zwifts Kurve; die OSM-Fassung derselben Straße, die oft einige Meter
  daneben liegt, ist ausgeblendet. Damit die Karte die richtige Straße zeigt, folgt das Werkzeug
  der echten Strecke des Anstiegs (öffentliches VeloViewer-Segment, nur beim Bauen gelesen) und
  nimmt nur Anpassungen mit Zwifts Händigkeit (gespiegelt), nie ein Spiegelbild einer anderen
  Straße. Zwift hat viele Anstiege nur ungefähr nachgebaut (z. B. Tourmalet: gleiche Länge und
  Höhenmeter, Kehren aber bis 1 km versetzt); im Portal zeigt Zwift ohnehin nur ein buntes Band ohne
  Landschaft. Deshalb zieht das Navi jede Karte wie ein Gummituch auf Zwifts Linie: Orte, Abzweigungen
  und Wald liegen dann an der richtigen Stelle des Anstiegs, Hinweis „an Zwifts Strecke angepasst“.
  Die Straße ist dabei immer belegt (Segment, Zwifts Form oder Höhenprofil); ist das
  Segment kürzer als Zwifts Anstieg (Cheddar Gorge, Col du Rosier), verlängert das Werkzeug es entlang der Straße.
  Gibt es kein passendes Segment (Stelvio, Trollstigen, Puy Mary, Hollywood Sign), wählt das Werkzeug die
  Straße über das Höhenprofil: Geländehöhen aus dem Copernicus-Höhenmodell (Open-Meteo, nur beim Bauen)
  werden mit Zwifts Höhenverlauf verglichen. Diese Karten zeigen außer Zwifts Strecke keine Straßen. Passt
  keine Straße eindeutig (La Turbie + Col d'Èze, Norton Summit), liegt die Karte nach dem ähnlichsten Profil
  ungefähr; Wald, Wasser und Orte können dann etwas versetzt sein.
  Werkzeug tools/make-portal-osm.mjs für weitere Anstiege. Kartendaten © OpenStreetMap-Mitwirkende, ODbL 1.0
  (karten/portal/LIZENZ.md).
- Zufahrt „Climb Portal - Mont Saint-Michel“ (Frankreich) führt jetzt bis ans Portal. Bisher lief
  sie in Zwifts Daten an der Abzweigung vorbei, und auf den letzten 300 m hieß es „abseits“. Für
  Watopia ist die Stelle des Portals noch nicht vermessen.
- Navi: Wechselt die Route schnell hintereinander, kann eine noch ladende ältere Karte die neue
  nicht mehr überdecken. Lädt eine Route länger als zwei Sekunden (langsames WLAN), beginnt das
  Laden nicht mehr bei jeder Meldung von vorn.

- Planer: keine unnötige Wende mehr an Stellen, wo Zwift zwei Straßen genau übereinanderlegt (an
  Überleitungen, in Watopia etwa zwischen den Straßen 93 und 77). Rastete ein Wegpunkt dort auf der
  Straße ein, die hinter der Überleitung endet, plante der Planer eine Wende und einen Umweg, obwohl
  die Straße weiterführt. Jetzt nimmt er an solchen Wegpunkten dieselbe Stelle auf der anderen
  Straße. Gespeicherte Routen ohne Wende bleiben unverändert.

- Automatik: Folgen zwei Kreuzungen dicht aufeinander, wird die zweite nicht mehr übersprungen. Zwift
  ließ das Abbiegefenster der ersten manchmal noch kurz offen. Die Automatik hielt es für das der
  zweiten, drückte zu früh und an der zweiten Kreuzung gar nicht mehr. So geschehen in Makuri
  (Straße 6, Abzweigung Richtung Farmland). Jetzt wartet sie auf das Fenster der zweiten Kreuzung.

- Navi: Abbiegehinweis und Pfeil auf der Karte jetzt auch, wenn die Route an einer Kreuzung auf ihrer
  Straße bleibt (meist „Geradeaus“). Bisher gab es dort keinen Hinweis. Auf der Karte sah es dann
  manchmal nach Abbiegen aus, obwohl es weitergeht.

- Steuerung: „Karte öffnen“ und „Routenplaner“ öffnen sich in einem eigenen Tab, die Steuerung
  bleibt offen. Ein zweiter Klick holt denselben Tab wieder nach vorn, statt einen weiteren zu öffnen.

## 0.5.1 – 2026-12-05

- Planer und Navi: Straßen, die Zwift als Bezier-Kurve hinterlegt (etwa Watopias Küstenstraße, viele
  Straßen in New York, Makuri, Frankreich, Paris, Red Rock und Schottland), rechnet ZIDEKICK jetzt
  auch so. Bisher lag die geplante Route dort bis zu 30 m neben der Straße, jetzt liegt sie darauf.
  Längen eigener Routen können sich dadurch leicht ändern (in der Liste nach erneutem Speichern).
- HUD: neuer Wert „Höhenmeter“, die in dieser Fahrt gefahrenen Höhenmeter (Zwifts eigener Zähler,
  derselbe Wert wie in der FIT-Datei). In der Steuerung unter HUD zuschaltbar, auch beim Laufen.
- Zwift woanders installiert: ZIDEKICK findet Zwifts Programmordner jetzt auch auf einer anderen
  Partition (über Windows' Liste der installierten Programme) und sucht die Daten auch im Ordner
  „Dokumente“ (auch in OneDrive). Für macOS sind die üblichen Orte eingetragen (noch ungetestet).
- Findet ZIDEKICK Zwift nicht, startet es trotzdem und die Steuerung zeigt oben „Zwift nicht
  gefunden“: Ordner eintragen oder unter Windows auswählen, „Prüfen und speichern“. ZIDEKICK erkennt
  Daten- und Programmordner selbst, merkt sich den Ordner und nutzt ihn sofort, ohne Neustart. Was
  gefunden wurde, steht unten in der Steuerung unter „Zwift-Ordner“ und lässt sich dort ändern.
- Neue Startoption `--zwift-daten <Ordner>`; `--zwift-install` gilt wie bisher für den einen Start.
- README: Unter „Bekannte Grenzen“ steht jetzt, dass Zwifts Video-Routen noch nicht unterstützt
  werden (Zwift legt für sie keine Routen- oder Kartendaten auf dem PC ab).

## 0.5.0 – 2026-12-02

- Neue Sprachen: **Französisch, Spanisch und Italienisch** neben Deutsch und Englisch. Umschalten
  in der Steuerung unter „Sprache“ (fünf Knöpfe, auf dem Handy in zwei Reihen). Übersetzt sind
  Karte, Routenplaner, Steuerung, Zertifikatsseite, die Meldungen der Automatik und die
  App-Beschreibung; Zahlen erscheinen im Format der Sprache. Die Übersetzungen stammen nicht von
  Muttersprachlern – Verbesserungen sind willkommen (Dateien `src/lang/fr.json`, `es.json`,
  `it.json`: deutscher Text → Übersetzung). Fehlt dort ein Text, erscheint er auf Englisch.
- Für Entwickler: `node tools/texte.mjs` zeigt, welche Texte in den Wörterbüchern fehlen; der
  Test `test/sprachen.mjs` prüft Vollständigkeit und Platzhalter.
- README: neuer Abschnitt „Herunterladen“ mit dem Weg an Windows' Warnungen vorbei (ZIP vor dem
  Entpacken über Eigenschaften „Zulassen“; nachträglich per `Unblock-File`).

## 0.4.2 – 2026-12-01

- Behoben: Die Automatik bog an Kreuzungen mit drei Möglichkeiten falsch ab, wenn Zwifts Vorauswahl
  nicht in der Mitte stand. Zwift wählt dort die Richtung seiner eigenen Route vor; jede Pfeiltaste
  verschiebt die Auswahl nur um eine Stelle. In London stand sie auf links (Big Ben), ZIDEKICK wollte
  rechts (Classique), ein → ergab nur „geradeaus“, und es ging nach Knightsbridge. Jetzt drückt die
  Automatik nach jeder Rückmeldung von Zwift weiter, bis die gewünschte Richtung vorgemerkt ist
  (höchstens drei Drücke), auch für links und rechts, nicht nur für geradeaus.

## 0.4.1 – 2026-11-30

- ZIDEKICK steht unter der MIT-Lizenz (Datei `LICENSE`, auch im Paket; Hinweis in der README).

## 0.4.0 – 2026-11-30

- Karte: Das feine Landraster (Küsten, Wasser, Wald, Fels usw.) ist nicht mehr im Paket. ZIDEKICK
  erzeugt es beim ersten Start im Hintergrund aus der eigenen Zwift-Installation und legt es in
  `data/land/` ab; nach einem Zwift-Update mit neuen Karten von selbst neu. Bis es fertig ist,
  zeigt die Karte das aus den Straßenhöhen berechnete Gelände (nach dem Neuladen das feine).
  Mitgeliefert wird nur die gemessene Lage der Kartenkacheln (`src/landfit.json`).
- Watopia: Die Karte von Zwift Insider ist nicht mehr Grundlage. Land und Wasser kommen wie in den
  anderen Welten aus Zwifts eigener Übersichtskarte; statt rund 50 Ortsnamen gibt es die rund zehn
  aus der Lage der Routen berechneten (Downtown, Alpe du Zwift, Epic KOM …).
- README: Hinweis, dass ZIDEKICK nicht mit Zwift verbunden ist und keine Daten von Zwift enthält.
- Testdaten ohne Zwift-Athleten-ID.

## 0.3.1 – 2026-11-29

- Behoben: „Aqueduc KOM“ in Frankreich wurde als Sprint gezeigt, weil ZIDEKICK Sprint und
  Bergwertung bisher nur am Gelände unterschied (laut Zwifts Höhendaten steigt sie kaum).
  ZIDEKICK liest jetzt Zwifts Namen der Wertung beim Zieldurchlauf aus dem Log mit; steht „KOM“
  oder „Sprint“ darin, gilt das. Nur ohne Namen entscheidet weiter das Gelände.

## 0.3.0 – 2026-11-28

- Neuer Name: **ZIDEKICK – Bike Computer for Zwift** (vorher „Zwift Routen-Navi“). Der Lauf-Modus
  heißt „ZIDEKICK Run“. Neu ist der Name in Titel, Kopfzeile, Steuerung, App-Symbol, Paket
  (`ZIDEKICK-<Version>.zip`, Vorschlag zum Entpacken: `Dokumente\ZIDEKICK`) und README.
- Startdateien heißen jetzt „ZIDEKICK starten.cmd“ und „ZIDEKICK Run starten.cmd“ (vorher
  „Start Navi.cmd“ und „Start Lauf-Navi.cmd“). Verknüpfungen auf die alten Dateien bitte neu anlegen.
- Steuerung: „ZIDEKICK öffnen“ statt „Navi öffnen“, Knopf „BEENDEN“ statt „Navi beenden“.
- Zertifikat heißt jetzt „ZIDEKICK …“ und wird beim ersten Start dieser Version einmal neu erzeugt.
  Wer das alte („Zwift Routen-Navi …“) installiert hat, richtet es über ☰ → „Zertifikat“ neu ein
  und kann das alte entfernen. Ohne Zertifikat läuft alles wie bisher.
- Texte in Karte, Planer, Steuerung, Zertifikatsseite, Meldungen und README: Statt „Navi“ heißt es
  jetzt „ZIDEKICK“, die Kartenseite heißt „Karte“ (Knopf „Karte“ im Planer, „Darstellung der
  Karte“ in der Steuerung). Routen werden „aktiviert“/„deaktiviert“ statt „im Navi gewählt/abgewählt“.
- Steuerung: neue Kachel **HUD**. Die Werte-Leiste oben auf der Karte lässt sich ein- und
  ausblenden; wählbar sind bis zu 5 Werte: Tempo, Leistung, **W/kg** (aktuell oder Ø), **% FTP mit
  Leistungszone** (farbig wie in Zwift), **Trittfrequenz**, Puls, Gang, Steigung. Die Reihenfolge
  lässt sich in einer Vorschau per Ziehen mit Finger oder Maus festlegen. Gewicht und FTP
  kommen aus dem Zwift-Profil. Die Trennstriche zwischen den Werten sind jetzt überall gerade
  (bei Tempo, Leistung, W/kg und Puls waren sie gebogen).
- Neu: **Windschatten-Balken** unter dem HUD (in der Steuerung zuschaltbar). Zwift liefert die
  gesparte Leistung in Watt, die mit dem Tempo hoch drei wächst. Der Balken rechnet das Tempo heraus:
  Voller Windschatten ist auch in einer langsamen Gruppe (z. B. hinter einem RoboPacer) voll.
  Hinweise auf der Karte (Abbiegen, Wach halten usw.) rutschen unter den Balken, statt ihn zu verdecken.
- Steuerung im Lauf-Modus: Die HUD-Kachel meldete „5 Werte gewählt“, obwohl dort nur 4 Werte
  wählbar sind. Jetzt zählen nur die Werte, die es beim Laufen gibt. Ein neu gewählter Wert kommt
  vor die reinen Rad-Werte; ist kein Platz mehr, fällt einer davon weg. Der Wert heißt beim Laufen
  „Schrittfrequenz“ statt „Trittfrequenz“.
- Zertifikatsseite, Chromebook: Die Anleitung zu „Download blockiert“ beschreibt jetzt den Weg, der
  tatsächlich nötig ist: Downloadverlauf mit Strg + J öffnen und den Download beim Eintrag über das
  Menü ⋮ erneut starten. Neu ist der Tipp, sich nach der Einrichtung einmal ab- und wieder
  anzumelden, falls Chrome weiter „Nicht sicher“ zeigt.

## 0.2.7 – 2026-11-25

- Behoben: Der Pfeil auf der Karte ruckte um rund 50 m vor und zurück, wenn die Uhr des PCs falsch
  ging (z. B. Windows-Zeit nicht synchronisiert). Das Navi schätzt das Alter von Zwifts Daten jetzt
  unabhängig von der PC-Uhr und begrenzt die Vorausrechnung, statt sie abzuschalten.
- Eigene Route: Beim Einstieg mitten in der Route rastet das Navi nach 1 Minute ein, nicht erst nach
  2 Minuten (die Wartezeit war in Messungen statt in Zeit bemessen).
- Behoben: Die Automatik bog an manchen Kreuzungen falsch ab, z. B. in Frankreich an der Abzweigung
  Ventoux Summit / Balloon Field links statt geradeaus. Dort stehen die Möglichkeiten in Zwifts
  Tabelle nicht von links nach rechts; das Navi ordnet sie jetzt nach Zwifts Abbiegeart (betraf
  11 Kreuzungen in Watopia und Frankreich).
- Eigene Route verlassen (z. B. falsch abgebogen): Das Navi führt zurück zu der Stelle, an der man
  die Route verlassen hat, und rastet dort wieder ein. Bisher konnte es auf ein anderes Stück der
  Route springen, das zufällig in der Nähe lag, etwa auf den Start oder das Ziel. Ein Sprung weit
  vor oder zurück gilt erst, wenn man eine Minute auf diesem Stück fährt.
- Automatik im Kreisel: Ausfahrt verpasst, dann bleibt das Navi im Kreis bis zur Ausfahrt der Route.
- Behoben: Vor dem Einstieg in eine eigene Route zeigte das Navi „wenden“, wenn man gegen ein
  späteres Stück der Route stand, obwohl der Weg zum Start geradeaus weiterging. Jetzt zählt vor dem
  Einstieg nur das Stück am Start.
- Karte: Am Start der Route zeigt ein Pfeil die Fahrtrichtung. Start und Ziel sind beschriftet
  („Start“, „Ziel“ mit Zielflagge; bei Runden „Start/Ziel“) statt nur als Kästchen markiert.

## 0.2.6 – 2026-11-24

- Karte: Durchschnittswerte (Tipp auf Tempo, Leistung oder Puls) nur noch mit Ø gekennzeichnet,
  ohne grüne Hinterlegung.
- Paket: enthält jetzt dieses Änderungsprotokoll.

## 0.2.5 – 2026-11-23

- Bildschirm bleibt auf Handy, Tablet und Chromebook auch ohne Zertifikat an (winziges, stummes
  Video im Hintergrund). Braucht der Browser dafür eine Berührung, steht oben links kurz
  „Einmal tippen, damit der Bildschirm an bleibt“.
- Zertifikat ist optional (Menü ☰ → „Zertifikat“): nötig für die Installation als App und den
  sparsameren Weg zum Wachhalten. Ist es eingerichtet, wechselt die Karte von selbst zur sicheren
  Adresse.
- Neue Seite `/zertifikat` mit Anleitungen für iPhone/iPad, Android und Chromebook. Sie prüft
  selbst, ob das Gerät dem Zertifikat vertraut. Für Chromebook gibt es Hinweise zu „Download
  blockiert“, zur Passwortabfrage und zum neuen Zertifikat-Manager sowie einen Knopf zum Kopieren
  der Einstellungsadresse.
- Behoben: Chrome auf Android zeigte trotz installiertem Zertifikat ein rotes X. Die Seiten nutzen
  jetzt ein vom Navi-Zertifikat ausgestelltes Zertifikat.
- Karte als App vom Home-Bildschirm (iPhone/iPad): Routenname und ☰ liegen nicht mehr unter der
  Statusleiste.
- Routenplaner: Kopf in drei Reihen (Welt und Meine Routen · Name, Schalter „aktiv“ und Knopf
  „Navi“ · Rückgängig, Runde, Neu und Speichern). Der Schalter wählt die Route im Navi an und ab,
  „Navi“ führt direkt zur Karte. Die Sportart steht als Etikett links oben in der Karte.
- Behoben: Vor der Fahrt zeigte die Karte die Route der letzten Zwift-Sitzung statt der im Planer
  aktivierten.

## 0.2.1 – 2026-11-23

- Automatik auch auf dem Weg zur eigenen Route (Anfahrt), nicht erst auf der Route selbst.
- Schluckt Zwift einen Tastendruck, drückt das Navi nach einer Sekunde ein zweites Mal.
- Anfahrt: Der Weg zur Route im Höhenprofil hat die echte Länge; Pfeile an Kreuzungen auch, wenn
  Zwifts Log kein Abbiegefenster meldet.
- Paket: Beispielroute „Lightning“ im Planer sowie gelernte Wertungen und Startpunkte als
  Vorgaben; Version beim Bauen erhöhen (`npm run paket -- patch`).
- Planer: Routennamen in „Meine Routen“ über die volle Breite.

## 0.1.0 – 0.2.0 – 2026-11-23

- Erste Testversionen: Karte mit Abbiegehinweisen und Höhenprofil, Routenplaner für eigene
  Routen, Steuerung am Zwift-PC, Abbiegeautomatik (auch im Kreisverkehr und bei drei
  Abzweigungen), Darstellung Hell/Dunkel/Wie Gerät, Lauf-Navi, Tester-Paket mit eigenem Node.js.
