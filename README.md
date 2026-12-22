# ZIDEKICK – Bike Computer for Zwift

**Deutsch** · [English](README.en.md)

Eine Navigationskarte, die neben Zwift und der Companion App läuft. Sie zeigt die gewählte Route,
den eigenen Standort, den gefahrenen Teil und die Reststrecke. Bei Rundkursen beginnt die Anzeige
mit jeder neuen Runde von vorn.

Die App sendet keine Fahrdaten an Zwift. Sie liest nur, mit einer Ausnahme: Auf Wunsch drückt sie
am Zwift-PC die Pfeiltasten zum Abbiegen und Wenden (siehe unten; abschaltbar).

## Alles bleibt bei dir

- ZIDEKICK läuft komplett lokal auf deinem Rechner und in deinem Heimnetz.
- Kein Server im Internet, keine Cloud, kein Tracking. Der kleine Server für die Karte auf dem Handy
  läuft nur in deinem Heimnetz.
- Die einzige Verbindung nach außen ist die zu deinem eigenen Zwift-Konto.
- Zwifts Dateien bleiben unberührt: ZIDEKICK liest sie nur.

**Plattformen:** Windows wird offiziell unterstützt. macOS-Unterstützung ist experimentell.
Bitte berichte nach einer echten Fahrt in einem [Issue](https://github.com/zidekick/zidekick/issues/new/choose), wie Navigation und Abbiegen funktionieren.

## Wofür die Automatik da ist

In Rennen und auf Routen, die du in Zwift auswählst, biegt Zwift selbst ab. Dort hat die
Automatik von ZIDEKICK nichts zu tun. Sie greift nur in drei Fällen:

- bei **eigenen Routen** aus dem Routenplaner von ZIDEKICK,
- **nach dem Verlassen** einer Zwift-Route,
- bei einer **Anschlussroute** nach der gewählten Strecke.

So läuft eine eigene Route ab: Du startest in Zwift eine beliebige Route und verlässt sie dann für
deine eigene. Die eigene Route gibt es nur auf der Karte von ZIDEKICK, und die Automatik folgt ihr.

- Die Automatik musst du selbst einschalten. Bei Fahrtbeginn ist sie nie aktiv.
- Sie reicht nur die Pfeiltasten (← und →) weiter, die du sonst selbst drücken würdest.
- In Zwifts Daten und Logs wird nichts verändert.

Wie sie im Einzelnen arbeitet, steht unter [Automatisch abbiegen](#automatisch-abbiegen-auto).

## Herunterladen

Die neueste Version liegt unter [Releases](https://github.com/zidekick/zidekick/releases/latest)
als `ZIDEKICK-<Version>.zip`. ZIDEKICK ist (noch) nicht digital signiert, deshalb warnt Windows:

- **Beim Herunterladen** meldet der Browser womöglich, die Datei werde „nicht häufig
  heruntergeladen“. In Edge: Datei in der Download-Liste → „…“ → „Behalten“ (ggf. „Mehr anzeigen“
  → „Trotzdem behalten“).
- **Vor dem Entpacken:** Rechtsklick auf die ZIP-Datei → „Eigenschaften“ → unten bei „Sicherheit“
  den Haken **„Zulassen“** setzen → „OK“. Erst dann entpacken (z. B. nach `Dokumente\ZIDEKICK`).
  So kommt beim Starten keine Meldung „Der Computer wurde durch Windows geschützt“ und keine
  Sicherheitswarnung bei jedem Start.

Schon ohne „Zulassen“ entpackt? Im ZIDEKICK-Ordner in die Adresszeile `powershell` tippen, Enter,
und dort `Get-ChildItem -Recurse | Unblock-File` eingeben. Das hebt die Markierung für alle Dateien
im Ordner auf.

## Starten

1. `ZIDEKICK starten.cmd` einmal doppelklicken. Mehr ist nicht nötig: Das kurz sichtbare Fenster
   schließt sich von selbst, ZIDEKICK läuft unsichtbar im Hintergrund weiter und der Browser öffnet
   automatisch die **Steuerung** (`http://localhost:8787/steuerung`). Klappt der Start nicht, bleibt
   das Fenster mit den letzten Protokollzeilen offen. (`npm start` startet wie bisher im Vordergrund
   mit Ausgabe im Fenster.) Danach liegen im Ordner die Verknüpfungen **„ZIDEKICK“** und
   **„ZIDEKICK Run“** mit dem ZIDEKICK-Symbol; über sie startet man ab dann. Eine `.cmd` kann kein
   eigenes Symbol tragen, darum legt ZIDEKICK sie bei jedem Start an (auch nach dem Verschieben des Ordners).
   Wer möchte, zieht sie mit gedrückter Alt-Taste auf den Desktop oder heftet sie an die Taskleiste.
2. In der Steuerung einmal mit dem Zwift-Konto anmelden. Die Sprache steht oben rechts, Rad oder
   Laufen unter „Einstellungen“. Beenden: in der Steuerung ganz unten „ZIDEKICK BEENDEN“. Steuerung versehentlich geschlossen?
   Ein erneuter Doppelklick öffnet sie wieder, ohne ZIDEKICK doppelt zu starten.
3. Aufs Handy oder Tablet im selben WLAN: In der Steuerung unter „Navi öffnen“ den
   QR-Code mit der Kamera scannen. Das koppelt das Gerät zugleich: Nur gekoppelte Geräte dürfen
   abbiegen, die Automatik schalten und Routen ändern, ansehen darf jedes. Ohne Kamera (z. B. in
   der App vom Home-Bildschirm): im Menü ☰ der Karte „Gerät koppeln“ wählen und den Code aus der
   Steuerung eingeben. Wer ein App-Symbol möchte, findet die Schritte dort unter
   „Als App einrichten, Zertifikat, Code klappt nicht“. Beim ersten Start fragt die Windows-Firewall nach einer Freigabe für
   Node.js im privaten Netz.

### Neue Version

1. Das laufende ZIDEKICK in der Steuerung mit „BEENDEN“ schließen. Sonst öffnet der Doppelklick nur
   die alte Version, die noch im Hintergrund läuft.
2. Das neue ZIP entpacken und dort `ZIDEKICK starten.cmd` doppelklicken.

Eigene Routen, Anmeldung, Einstellungen und Gelerntes sind gleich wieder da, denn sie liegen nicht im
Programmordner, sondern an einem festen Ort je Benutzer:

| System | Datenordner |
|---|---|
| Windows | `%LOCALAPPDATA%\ZIDEKICK` |
| macOS | `~/Library/Application Support/ZIDEKICK` (ungetestet) |
| Linux | `~/.local/share/ZIDEKICK` (ungetestet) |

Der Ordner ist versteckt. In der Steuerung zeigt unter „Erweitert“ **„Deine Daten“** den Pfad, **„Ordner öffnen“** öffnet ihn.

**Umstieg von 0.6.1 oder älter:** Dort lagen die Daten im Programmordner unter `data`. Beim ersten Start
sucht ZIDEKICK neben dem neuen Ordner nach älteren Versionen und kopiert die zuletzt benutzten Daten; der
alte Ordner bleibt unverändert. Liegt er woanders, in der Steuerung unter „Erweitert“ → „Deine Daten“ → **„Daten aus
einer älteren Version übernehmen“** angeben. Das ergänzt nur, was fehlt.

**Entfernen:** Programmordner und Datenordner löschen.

Im Git-Checkout (Ordner mit `.git`) bleibt es bei `data/` neben dem Programm, und `--daten <Ordner>` gibt
für einen Start einen anderen Ordner vor. Wo hier `data/…` steht, ist der jeweilige Datenordner gemeint.

### Neue Strecken in Zwift

Bringt Zwift neue Routen, Straßen oder Karten heraus, reicht ein Neustart von ZIDEKICK: Zwift einmal
starten, damit es sich aktualisiert, dann ZIDEKICK in der Steuerung mit „ZIDEKICK BEENDEN“ schließen
und wieder starten. ZIDEKICK liest Zwifts Daten bei jedem Start neu ein. Eine neue ZIDEKICK-Version ist
dafür nicht nötig; nur eine ganz neue Welt erscheint im Routenplaner erst nach einem ZIDEKICK-Update.

### Windows-Warnung beim ersten Start

ZIDEKICK ist nicht von Microsoft signiert. Wurde die ZIP-Datei vor dem Entpacken nicht
[zugelassen](#herunterladen), zeigt Windows beim ersten Doppelklick auf `ZIDEKICK starten.cmd`
„Der Computer wurde durch Windows geschützt“ (Microsoft Defender SmartScreen). Das ist bei
kleinen Open-Source-Projekten normal:

1. Auf **„Weitere Informationen“** klicken.
2. Auf **„Trotzdem ausführen“** klicken.

Danach fragt Windows nicht mehr. Wer vorher nachsehen möchte, was gestartet wird: Der komplette
Quellcode liegt in diesem Repository.

### macOS aus dem Quellcode starten oder bauen

Mit Node.js ab Version 22 startest du ZIDEKICK über `Start ZIDEKICK.command` oder mit
`npm start`. Die Steuerung liegt standardmäßig unter `http://localhost:8787/steuerung`.
Zum Abbiegen aus dem Quellcode und für die nativen Tests brauchst du Apples
Kommandozeilenwerkzeuge mit Swift. Ohne diese Werkzeuge bleibt die Karte verfügbar.
`npm start -- --nur-lesen` deaktiviert Eingaben.

Mit `tools/build-macos-installer.sh [Zielordner]` erstellst du ein DMG für die Architektur
des Macs (Apple Silicon oder Intel). Das Skript lädt eine festgelegte Node.js-Version und prüft
die SHA-256-Prüfsumme. Für einen Offline-Bau gib das passende Archiv mit
`ZIDEKICK_NODE_ARCHIVE` an. Baue aus einem sauberen Checkout. Ergänze neue Dateien für
den Betrieb in `packaging/macos/runtime-files.txt`.

Für die Nutzung auf macOS bitte vorerst aus dem Quellcode starten. Das DMG-Skript dient der lokalen Entwicklung. Für eine öffentliche Verteilung fehlen Developer-ID-Signatur und Notarisierung.

### Zwift woanders installiert?

ZIDEKICK sucht Zwift selbst: die Daten (Routen und `Log.txt`) in `%LOCALAPPDATA%\Zwift` oder
`Dokumente\Zwift`, das Programm dort, wo Windows es als installiert führt, sonst unter
`C:\Program Files (x86)\Zwift`. Unter macOS sind die Orte vermutet (`~/Documents/Zwift`,
`~/Library/Application Support/Zwift`, `/Applications/Zwift.app`).

Findet ZIDEKICK etwas nicht, steht in der Steuerung oben **„Zwift nicht gefunden“**. Dort den Ordner
eintragen oder unter Windows mit **„Ordner auswählen…“** wählen, dann **„Prüfen und speichern“**.
ZIDEKICK erkennt selbst, ob es der Daten- oder der Programmordner ist, merkt ihn sich und nutzt ihn
sofort, ohne Neustart. Es geht auch der Ordner darüber (z. B. `D:\Spiele` mit `Zwift` darin),
die Datei `Log.txt` oder die `ZwiftLauncher.exe`. Fehlt nur der Programmordner, läuft die
Navigation trotzdem, nur ohne Kreuzungen für die Automatik und ohne feine Landkarte. Was ZIDEKICK
gefunden hat, steht in der Steuerung unter „Erweitert“ → „Zwift-Ordner“; dort lässt es sich auch ändern.

Ohne Zwift ansehen: `npm run demo` zeigt eine simulierte Fahrt auf `http://localhost:8787`.
Eine andere Route wählt `node src/server.mjs --demo <Routen-ID>`.

### Paket für Tester

`npm run paket` baut `dist/ZIDEKICK-<Version>.zip` zum Weitergeben. Darin ist ein eigenes
Node.js (die `node.exe` dieses PCs), Tester müssen also nichts installieren: entpacken,
„ZIDEKICK starten.cmd“ doppelklicken. „Demo ohne Zwift.cmd“ startet die Demo, „Tipps für den Start.txt“
erklärt die Schritte (Firewall-Freigabe, Anmeldung, QR-Code, Tipp „Zulassen“ gegen die
Windows-Rückfrage bei jedem Start). Nicht im Paket: `data/` (Anmeldung, eigene Routen, Mitschriften; Gelerntes nur als Vorgaben, siehe unten), `test/`
und `tools/`. Kartendaten aus Zwift sind nicht dabei: Jeder Rechner erzeugt sie beim ersten Start
selbst aus seiner Zwift-Installation (siehe „Zählung und Routenauswahl“). Die Version im Dateinamen kommt aus
`package.json`.

Aus dem eigenen `data/` kommt in den Ordner `vorgaben/` des Pakets: die gelernten Lagen der
Wertungen (`wertungen.json`), die gelernten Startpunkte der Zwift-Routen (`startpunkte.json`) und
die eigene Route „Lightning“ als Beispiel für den Planer (Liste `SAMPLE_ROUTES` in
`tools/make-package.mjs`). Darin stehen nur Straßen und Stellen, keine persönlichen Angaben.
ZIDEKICK liest die Vorgaben zusätzlich zu seinem `data/`: Selbst Gelerntes geht vor, und gespeichert
wird nur selbst Gelerntes, sodass ein neueres Paket seine Vorgaben ergänzen kann. Die
Beispielroute kommt nur beim allerersten Start in den Planer; im Planer gelöscht, bleibt sie weg.

Mit `npm run paket -- patch` wird sie vorher um eins erhöht (0.1.0 → 0.1.1);
`minor` ergibt 0.2.0, `major` 1.0.0, und `npm run paket -- 0.3.0` setzt sie direkt.

Änderungen stehen in `CHANGELOG.md` (kommt mit ins Paket). Neue Einträge gehören unter
„Unveröffentlicht“, mit einer Zeile `Vorschlag: <Version>`. Beim Bauen mit Versionsangabe wird
daraus die neue Version mit Datum. Ohne Angabe weist der Paketbau auf offene Einträge und den
Vorschlag hin.

### Steuerung

Die Seite `/steuerung` am Zwift-PC hat drei Teile:

- **Losfahren:** Anmeldung (solange sie fehlt), „Navi öffnen“ mit QR-Code und „Meine Routen“.
- **Einstellungen:** Sportart, Darstellung und HUD. Die Sprache steht ganz oben rechts.
- **Erweitert** (zugeklappt, nur am Zwift-PC): Zwift-Konto mit „Abmelden“, Deine Daten, Zwift-Ordner
  und Protokoll. Darunter steht immer sichtbar „ZIDEKICK BEENDEN“.

Auf dem Handy zeigt die Seite statt des QR-Codes nur den Knopf „Karte öffnen“. Im Einzelnen:

- **Zwift-Konto:** anmelden und abmelden (nur direkt am Zwift-PC).
- **Sportart:** Rad oder Laufen. ZIDEKICK bietet dann die passenden Routen und Straßen an
  (siehe „Laufen“). Eine gewählte Route und die Automatik werden beim Wechsel zurückgesetzt.
- **Sprache:** Deutsch, English, Français, Español oder Italiano. Das gilt für Karte, Planer und
  Steuerung, auch für Meldungen der Automatik. Die Übersetzungen für Französisch, Spanisch und
  Italienisch liegen in `src/lang/` (deutscher Text → Übersetzung); Verbesserungen sind willkommen.
  Fehlt dort ein Text, erscheint er auf Englisch. `node tools/texte.mjs` zeigt fehlende Einträge.
- **Darstellung (Karte, Steuerung, Planer, Daten):** Hell, Dunkel oder Wie Gerät. Bei „Dunkel“ werden
  Kopfzeile, Höhenprofil und die Tasten auf der Karte schiefergrau wie die Werte-Leiste; die Karte
  selbst bleibt hell. Steuerung, Routenplaner (ohne die Kartenfläche) und Datenseite werden ganz dunkel.
  „Wie Gerät“ folgt dem hellen oder dunklen Modus von Handy oder PC. Gilt für alle Geräte; Karte,
  Steuerung und Planer wechseln sofort, die Datenseite beim nächsten Laden.
- **HUD (Werte oben auf der Karte):** einblenden oder ausblenden und bis zu 5 Werte wählen: Tempo,
  Leistung, W/kg, % FTP mit Leistungszone (farbig wie in Zwift: Z1 grau, Z2 blau, Z3 grün, Z4 gelb,
  Z5 orange, Z6 rot), Trittfrequenz, Puls, Gang, Steigung, Höhenmeter (gefahren in dieser Fahrt, derselbe Wert wie in Zwifts FIT-Datei). Die Reihenfolge legst du in der Vorschau
  darunter fest: Kachel mit Finger oder Maus nach links oder rechts ziehen. W/kg und % FTP rechnen mit Gewicht und
  FTP aus deinem Zwift-Profil (alle 10 Minuten neu gelesen). Tempo, Leistung, W/kg und Puls zeigen
  nach einem Tipp den Durchschnitt (Ø). Direkt im Navi geht es auch: Ein langer Druck auf eine Kachel
  (am PC Rechtsklick) zeigt die Werte, die gerade nicht in der Leiste stehen; ein Tipp darauf ersetzt
  die Kachel. Dazu wahlweise ein schmaler **Windschatten-Balken** unter der
  Leiste. Zwift liefert dafür die gesparte Leistung in Watt; der Balken rechnet das Tempo heraus, damit
  voller Windschatten auch in einer langsamen Gruppe voll angezeigt wird. Gilt für alle Geräte.
- **Meine Routen:** die im Planer gespeicherten Strecken, sortier- und filterbar wie im
  Planer (die Wahl gilt für beide). „▶ Fahren“ aktiviert eine Strecke direkt, ohne den Planer zu öffnen; dann die
  Karte öffnen und zum Start (Flagge) fahren. Die gewählte Strecke ist orange („▶ Aktiv“, auch im
  Planer); nochmal tippen deaktiviert sie, dann folgt ZIDEKICK wieder der Zwift-Route. Geht auch
  während der Fahrt (Strecke in derselben Welt; die Automatik schaltet sich beim Wechsel aus).
- **Protokoll** (unter „Erweitert“, nur am Zwift-PC): alles, was ZIDEKICK meldet, laufend aktualisiert.
  „Kopieren“ legt es für Fehlerberichte in die Zwischenablage. Es steht auch in
  `data/protokoll.log` (ZIDEKICK Run und andere Ports: `data/protokoll-<Port>.log`; ab 2 MB wird die
  Datei als `.alt.log` beiseitegelegt).

Die Wahl wird in `data/einstellungen.json` gespeichert und gilt beim nächsten Start wieder. Offene
Karten auf Handy oder PC laden sich nach einem Wechsel von Sportart oder Sprache von selbst neu. Diese
Einstellungen lassen sich auch vom Handy aus umstellen, die Anmeldung nicht. Beim Start öffnet sich die Steuerung
automatisch; `--ohne-fenster` verhindert das. Demo-Server speichern keine Einstellungen.

### Routenplaner

`http://localhost:8787/planer` (in der Steuerung bei „Meine Routen“ → „Routenplaner öffnen“, geht auch vom Tablet):
eigene Routen per Klick planen, ähnlich wie in Komoot.

- **Klick** auf eine Straße setzt einen Wegpunkt. Er rastet auf der nächsten befahrbaren Straße ein
  (höchstens 200 m daneben). Ein Klick auf die geplante Strecke fügt den Punkt dort ein, sonst kommt
  er ans Ende.
- **Ziehen** verschiebt einen Wegpunkt; Ziehen daneben bewegt die Karte. **Doppelklick** auf einen
  Wegpunkt löscht ihn. Dazu gibt es „Rückgängig“ und „Runde“ (zurück zum ersten Punkt).
- Zwischen den Punkten nimmt der Planer den kürzesten Weg über Zwifts Straßennetz. Er nutzt nur
  Abzweigungen, die Zwift an Kreuzungen anbietet oder die eine Zwift-Route fährt, und nur Straßen
  der gewählten Sportart. Muss man irgendwo wenden, steht das unter den Werten (in Zwift Taste ↓);
  ein zusätzlicher Wegpunkt umgeht es oft.
- Unten stehen Länge, Höhenmeter, Abzweigungen und das Höhenprofil nach Steigung eingefärbt. Fährt
  man mit der Maus darüber, zeigt die Karte die Stelle.
- **Wertungen:** Der Knopf „Wertungen“ unten rechts blendet Sprints (grün) und Bergwertungen (rot)
  auf der Karte ein und aus (Standard: aus; die Wahl bleibt gespeichert), mit Querstrich am
  Ziel und ab mittlerem Zoom mit Länge (und Steigung). Das betrifft nur die Karte: Die Route kennt
  ihre Wertungen immer. Sie hängen nur am Straßenabschnitt und der
  Richtung, nicht an der Zwift-Route. Liegen welche auf dem geplanten Weg, markiert ein farbiges
  Band unter dem Höhenprofil sie; auf der Karte erscheinen sie bei der eigenen Route wie gewohnt.
- **Einstieg:** Die Fähnchen sind die Startpunkte der Zwift-Routen. Unter dem Profil steht, mit
  welchen Zwift-Routen man am schnellsten zum Anfang der eigenen Route kommt, mit der Strecke bis
  dorthin (höchstens 15 km). Diese Route startet man in Zwift und fährt dann zur eigenen Route.
  „(+N)“ heißt: N weitere Zwift-Routen starten an derselben Stelle. Ein Tipp darauf zeigt sie.
- Vorgeschlagen werden nur Routen, die Zwifts Routenauswahl anbietet. Die Liste liest ZIDEKICK
  einmal am Tag aus Zwifts Spielkatalog, solange man angemeldet ist, und legt sie in
  `data/zwift-routenauswahl.json` ab. Bis dahin fallen nur Event-Routen und Workout-Runden wie
  „4 x 4 Min Lightning Laps“ heraus.
- **Speichern** legt die Route in `data/eigene-routen.json` ab; „Meine Routen“ öffnet oder löscht
  sie. Gezeigt werden die Routen der eingestellten Sportart, sortierbar nach zuletzt gespeichert,
  Name, Länge, Höhenmetern, Steilheit (Hm/km) oder Welt; der Pfeil daneben kehrt die Reihenfolge
  um. Darunter lässt sich nach Welt und Länge filtern (Rad: bis 25, 25–50, 50–100, über 100 km; Laufen:
  bis 5, 5–10, 10–20, über 20 km). Die Wahl merkt sich der Browser.
- Längen kommen aus Zwifts Straßenkurven selbst. Im Test plant der Planer die meisten Zwift-Rundkurse
  in Watopia und Paris auf 3 % genau nach (`npm test`).

#### Eigene Route fahren

- **Schalter „aktiv“** (neben dem Namen der Route, oder ▶ in „Meine Routen“) speichert die Route und wählt
  sie. Die Karte zeigt sie dann mit ✎ vor dem Namen. Zwift selbst kennt sie nicht, denn
  Zwift kann keine eigenen Routen laden. Schalter aus: ZIDEKICK folgt wieder der Zwift-Route.
- Der orange Knopf **„Karte“** daneben führt direkt zur Karte. Das ist vor allem in der App vom
  Home-Bildschirm wichtig, wo „Zurück“ die App schließt.
- In Zwift startet man eine der vorgeschlagenen Zwift-Routen für den Einstieg. Die eigene Route
  bleibt aktiviert, auch wenn Zwift eine Route meldet. Bis zum Start führt ZIDEKICK mit
  „Zum Start der Route“ (bis 10 km Weg, mit Höhenprofil der Anfahrt – gut als Aufwärmen), die
  Flagge auf der Karte markiert den Start.
- Die Fähnchen der Zwift-Routen im Planer stehen dort, wo Zwift einen beim Start über die
  Routenauswahl absetzt (aus der Free-Ride-Anfahrt der Routendaten). Bei jedem Fahrtbeginn merkt
  sich ZIDEKICK die echte Stelle in `data/startpunkte.json`; die geht danach vor.
- Abbiegewörter („links“, „rechts“, „links halten“ …) kommen aus Zwifts eigener Kreuzungstabelle
  (Abbiegeart und Reihenfolge der Möglichkeiten von links nach rechts), nicht aus der Karte.
- ZIDEKICK rastet erst in den ersten 500 m der Route ein. Fährt man etwa eine Minute lang mitten
  auf der Route, gilt das als bewusster Einstieg dort.
- Unterwegs gibt es an jeder Abzweigung den Abbiegehinweis wie bei einer aktivierten
  Zwift-Route, dazu Runden und Restkilometer. Geplante Wenden kündigt ZIDEKICK als „Wenden in …“
  an (in Zwift Taste ↓; die Automatik wendet nicht selbst).
- Die **Automatik** (Abzweigungs-Symbol unten rechts) wählt an den Kreuzungen ← / → wie gewohnt. Ohne sie tippt man die
  Richtung selbst oder drückt sie in Zwift.
- Aktiviert man eine andere Route (oder „Zurück zur Zwift-Route“), ist die eigene Route
  deaktiviert. Speichern im Planer aktualisiert sie sofort.
- Im Demo-Modus fährt ZIDEKICK die gewählte Route ab, auch eine eigene. Gedrückt wird dabei nichts.

### Laufen

Laufen wählt man in der Steuerung. Es ist derselbe Server, die Adresse bleibt gleich:

- Knopf „Laufrichtung“ / „Übersicht“, oben Pace (min/km) statt Tempo; Leistung und Gang
  entfallen.
- Angeboten werden nur Lauf- und gemischte Routen (Zwifts `sportType` 2 oder 3, oder Name „… Run“).
  Die Wege dorthin führen über alle Straßen, auf denen man laufen darf.
- Die Abbiegeautomatik arbeitet beim Laufen wie beim Rad; Abzweigungen auf reine Radstraßen zählen dort nicht.
- Die Mitschrift geht nach `data/lauf.jsonl` statt `data/fahrt.jsonl`.
- `ZIDEKICK Run starten.cmd` (oder `npm run laufen`) gibt es weiter: Es startet gleich im Laufmodus auf
  Port 8788 (im Heimnetz `https://…:9444`), etwa für eine eigene App-Verknüpfung am Handy. Nie zwei
  ZIDEKICKs gleichzeitig laufen lassen: Beide fragen Zwift nach der Position, zusammen würden sie
  Zwifts Abfragegrenze überschreiten.

Demo: `node src/server.mjs --laufen --demo 263936293` („That's Amore“ in Watopia).

## Bedienung der Karte

| Knopf oder Geste | Wirkung |
|---|---|
| „Fahrtrichtung“ / „Übersicht“ (unten) | Wechselt zwischen Mitfahren mit Fahrtrichtung oben und der ganzen Route. Der Knopf nennt die Ansicht, zu der er wechselt |
| „+“ / „−“, Mausrad, zwei Finger | Zoomen |
| Ziehen | Karte verschieben; beim Mitfahren kehrt sie nach 5 Sekunden zum Fahrer zurück |
| Doppelklick | Verschiebung zurücksetzen |
| ⟳ | Übersicht um 90° drehen (nur in der Übersicht sichtbar) |
| ⛶ | Vollbild ein/aus |
| ☰ (oben rechts in der weißen Leiste) | Menü: Steuerung und Routenplaner, je in einem neuen Tab. So kommt man vom Handy aus (QR-Code oder App-Symbol) ohne Adresse zur Steuerung |

Die Kartenknöpfe stehen unten links, die Automatik (Abzweigungs-Symbol) unten rechts, darüber die Routenangebote. Die
weiße Leiste oben zeigt Route, Fortschrittsbalken und „gefahren · Gesamt · offen“ (Runde und ganze
Fahrt). Tempo, Leistung, Puls, Gang und Steigung stehen in einer dunklen Leiste oben auf der Karte,
angelehnt an Zwifts HUD: große Zahlen, kleine Einheiten, ohne Beschriftung. Abbiegehinweis und
Wertungs-Einblendung rücken automatisch darunter. Ansicht und Zoomstufe merkt sich der Browser je
Gerät.

## Abbiegen und Wenden per Tipp

Am rechten Kartenrand stehen Tasten zum Abbiegen und Wenden. Ein Tipp löst am Zwift-PC die
Pfeiltaste aus, die Zwift dafür kennt (← und → wählen an der nächsten Kreuzung die Richtung, ↓
lange gedrückt wendet). Das ist die einzige Stelle, an der ZIDEKICK nicht nur liest.

- ← und → erscheinen nur, wenn eine Wahl ansteht: eine Routenauswahl unten oder ein
  Abbiegehinweis oben links. Danach bleiben sie noch 8 Sekunden stehen.
- Was Zwift sich gemerkt hat, liest ZIDEKICK aus Zwifts Log: Die vorgemerkte Richtung ist an der
  Taste markiert, darüber steht „Zwift hat „links“ für die nächste Abzweigung vorgemerkt“ und
  nach der Kreuzung, ob Zwift abgebogen oder auf der Route geblieben ist. Es zählt der letzte
  Tastendruck vor der Kreuzung.
- „Wenden“ erscheint nur, solange keine Wahl ansteht, also bei freier Fahrt, oder wenn der
  Hinweis selbst „Wenden“ sagt.

- Zwift nimmt ← und → nur kurz vor einer Kreuzung als Abbiegewahl an, auch während einer Route
  und ohne Mausklick. Außerhalb dieses Fensters blättern dieselben Tasten in Zwifts blauer
  Aktionsleiste. ZIDEKICK liest das Fenster aus Zwifts Log: Davor sind ← und → grau
  und lösen nichts aus. Bietet Zwift genau zwei Abzweigungen an, steht unter der Taste, wohin sie
  führt, wenn das nicht ihre Pfeilrichtung ist (z. B. „geradeaus“ unter ←).
- Es klappt nur, wenn Zwift am PC das aktive Fenster ist. Sonst löst ZIDEKICK nichts aus und
  zeigt einen Hinweis.
- Nur gekoppelte Geräte (QR-Code oder Code aus der Steuerung) und der Zwift-PC selbst können diese
  Tasten auslösen. Die Steuerung listet die gekoppelten Geräte und kann sie wieder entfernen.
- `--nur-lesen` schaltet die Funktion ab. Unter macOS braucht das Abbiegen die Freigabe für Bedienungshilfen.

### Automatisch abbiegen („Auto“)

Zwift biegt an Kreuzungen immer so ab, wie es seine eigene, in Zwift geladene Route verlangt.
Fährt man eine aktivierte andere Route, müsste man an jeder Kreuzung selbst ← oder →
drücken. Das übernimmt der Schalter mit dem Abzweigungs-Symbol unten rechts auf der Karte.

- Der Schalter erscheint, sobald eine Route aktiviert ist, die nicht Zwifts Route ist.
  Aus: graues Symbol. An: orange gefüllt. An, aber ZIDEKICK sucht gerade die Lage auf der Route
  (Einrasten nach dem Start oder nach einer Unterbrechung, ohne bekannten Weg dorthin): oranger
  Rand, der pulsiert; abgebogen wird erst wieder, wenn es eingerastet ist. Bei einer neuen
  gewählten Route ist er wieder aus.
- Auf dem Weg zur Route (Anfahrt zum Start einer eigenen Route, zurück nach dem Verlassen) folgt
  die Automatik dem Weg, den ZIDEKICK anzeigt: An jeder Kreuzung nimmt sie die Abzweigung, auf der
  dieser Weg weitergeht. Weil der Weg bei jeder Messung neu berechnet wird, drückt sie nur, wenn
  zwei Messungen nacheinander dieselbe Abzweigung ergeben. Wenden bleibt Sache des Fahrers, und
  solange man schon auf Straßen der Route fährt und ZIDEKICK nur noch nicht eingerastet ist,
  wartet sie wie bisher. Wer bewusst anders fahren will, schaltet sie aus.
- Sobald Zwift die Abbiegewahl annimmt, sucht ZIDEKICK die Kreuzung in Zwifts Kreuzungstabelle
  (road.xml). Am weiteren Verlauf der gewählten Route erkennt es, welche Abzweigung sie nimmt, und
  drückt einmal ← oder →. Danach prüft es in Zwifts Log, ob Zwift diese Richtung vorgemerkt hat,
  und zeigt das Ergebnis über der Karte.
- Meldet Zwifts Log kein Abbiegefenster (kam in Paris vor), nimmt die Automatik das Fenster aus
  der Kreuzungstabelle. An 97 aufgezeichneten Kreuzungen begann es immer, solange Zwift die Wahl
  noch annahm. Geprüft wird dann an Zwifts Entscheidung an der Kreuzung („Chosen Branch“).
  Dasselbe gilt für ← / → per Tipp, auch auf dem Weg zur Route: Manche Zwift-Sitzungen schreiben
  das Fenster gar nicht ins Log (so am 23.11.2026), nehmen die Taste aber an.
- Meldet Zwift eine Sekunde nach dem Tastendruck nichts und ist das Fenster noch offen, drückt
  ZIDEKICK dieselbe Taste noch einmal. Am 23.11.2026 hat Zwift einmal den ersten Druck ohne jede
  Spur im Log verschluckt und erst den zweiten angenommen.
- Bietet Zwift drei Richtungen an und die Route führt geradeaus, geht die Automatik schrittweise
  vor: Jede Taste verschiebt Zwifts Auswahl um eine Stelle. Sie drückt ←, liest in Zwifts Log,
  was vorgemerkt ist, und drückt dann so lange Richtung Mitte, bis Zwift „geradeaus“ meldet
  (höchstens drei Tastendrücke). Steht die Kreuzung nicht in der Tabelle, steht über der Karte,
  was von Hand zu wählen ist.
- Geprüft an aufgezeichneten Fahrten: 97 Kreuzungen wie Zwift, 4 anders (meist eigene
  Handwahl), 26 ohne Entscheidung (meist abseits der gewählten Route).
- In der Demo drückt „Auto“ nie eine Taste und zeigt nur, was es drücken würde.
- `--nur-lesen` schaltet auch die Automatik ab.

## Vollbild und Installation als App

- Der Knopf ⛶ unten links blendet Adresszeile und Systemleisten aus. Das geht in jedem
  Browser, ohne Installation.
- Die Seite bringt alles mit, um als App installiert zu werden (Name, Symbol, Vollbild-Start).
  Chrome auf Android bietet „App installieren“ nur an, wenn es dem Zertifikat der Seite vertraut,
  also nach dem Einrichten des Zertifikats (siehe unten). Auf iPhone/iPad: Teilen → „Zum
  Home-Bildschirm“; so gestartet gibt es auch kein X von Safaris Vollbild.
- Das App-Symbol erst nach dem Einrichten auf der https-Seite anlegen: Für das Gerät sind http-
  und https-Adresse zwei verschiedene Apps, und eine über https angelegte App ohne vertrautes
  Zertifikat vergisst bei jedem Start, dass die Warnung schon bestätigt war.

## Bildschirm wach halten

Der Bildschirm bleibt ohne Einrichtung an. Am liebsten nutzt die Karte dafür die Bildschirmsperre
des Browsers (Wake Lock). Die gibt es aber nur auf sicheren Seiten, also am Zwift-PC unter
`http://localhost:8787` oder über https. Sonst spielt die Karte ein winziges, stummes Video
(`public/wach.mp4`, schwarz, 10 s) unsichtbar in Endlosschleife ab. Solange ein Video läuft, lassen
Android, iPhone/iPad und Chromebook den Bildschirm an. Erlaubt der Browser das erst nach einer
Berührung, steht oben links kurz „Einmal tippen, damit der Bildschirm an bleibt“. Das kostet etwas
mehr Akku als der Wake Lock und muss am echten Gerät geprüft werden.

Das Zertifikat ist damit optional (Menü ☰ → „Zertifikat“). Es lohnt sich für die Installation als
App auf Android und iPad und für den sparsameren Wake Lock. Fürs Handy oder Tablet zeigt der
QR-Code die http-Adresse (öffnet ohne Warnung). Die Karte prüft dort im Hintergrund, ob das Gerät
dem Zertifikat von ZIDEKICK vertraut.
Geprüft wird an einem eigenen Port (9543) mit einem zweiten, vom ZIDEKICK-Zertifikat ausgestellten
Zertifikat: Eine früher im Browser weggeklickte Warnung gilt nur für das damals gezeigte Zertifikat
und zählt so nicht als „vertraut“.

- Ja: Sie wechselt von selbst zur https-Adresse (Port 9443).
- Nein: Sie bleibt bei http, ohne Hinweis. Die Seite `/zertifikat` (im Menü) bietet das
  Zertifikat zum Laden und die Schritte für iPhone/iPad, Android und Chromebook; danach prüft die
  Seite selbst und wechselt zur Karte. Blockiert Chrome den Download (weil die Seite über http
  läuft), in der Download-Anzeige „Behalten“ wählen.
- Über https mit nur weggeklickter Warnung: 20 s lang ein Hinweis, dass die Warnung wiederkommt.

Das Zertifikat erzeugt ZIDEKICK selbst (`data/https.json`, Schlüssel bleibt auf dem PC). Es ist als
eigene Stammstelle aufgebaut, weil iOS und Android nur solchen dauerhaft vertrauen, aber per
Namensbeschränkung auf `localhost` und die Adressen dieses PCs begrenzt: Ein damit ausgestelltes
Zertifikat für eine andere Seite erkennt kein Gerät an. Die Seiten selbst zeigen ein davon
ausgestelltes Zertifikat (ebenfalls in `data/https.json`); die Stammstelle direkt als Zertifikat
einer Seite nimmt Chrome auf Android auch installiert nicht an. Ändert sich die Adresse des PCs oder läuft
es nach etwa einem Jahr ab, erzeugt ZIDEKICK ein neues; die Karte bleibt dann bei http, bis es
neu eingerichtet ist.
Ohne Einrichtung geht es weiterhin: die https-Adresse öffnen und die Warnung des Browsers
bestätigen.

## Höhenprofil

- Ein Tipp auf das Höhenprofil zeigt die nächsten 1000 m (und 100 m dahinter) in der Nahansicht.
  Die Fläche ist nach Steigung gefärbt: blau bergab, grün bis 3 %, gelb bis 6 %, orange bis 9 %,
  rot darüber. Darüber steht die Steigung je 100 m, unten gibt es Marken alle 200 m. Die
  Höhenskala passt sich an, so werden auch kleine Wellen sichtbar. Die Nahansicht läuft über das
  Rundenende hinweg und gilt auch in der Anfahrt.
- Ein weiterer Tipp schaltet zurück zur Gesamtansicht. Die gewählte Ansicht bleibt gespeichert.
- Auf dem Weg zur Route zeigt das Profil statt der Route genau diesen Weg: abseits der Route, auf
  dem Verbindungsstück zwischen Rundenende und -start und auf dem Weg zum Start einer
  aktivierten Route. Das gilt bis 3 km Weg (zum Start einer eigenen Route bis 10 km); danach folgt 1 km der Route selbst, eine orange Linie
  markiert die Einmündung. Die Höhen stammen aus Zwifts Straßennetz und stimmen mit den
  Routendaten auf Dezimeter überein, auch auf Straßen, über die keine Route führt. Die Steigung
  unten rechnet dort ebenfalls mit diesem Weg.

## Climb Portal

Fährst du durch Zwifts Climb Portal, schaltet das Navi von selbst auf den Anstieg um. Oben steht
dann „Portal“ beim Namen, dazu die Kilometer und Höhenmeter bis zum Zielbogen, darunter das
Höhenprofil. Nach dem Umdrehen zeigt es die Abfahrt, zurück in der Welt wieder die Route.
Strecke und Höhen liest ZIDEKICK aus Zwifts Daten auf dem PC.

Für die Anstiege (alle 55, u. a. Col du Télégraphe, Tourmalet, Stelvio, Trollstigen, Galibier, Puy de Dôme, Madone, Couillole, Mt. Fuji, Mt. Hamilton, Croix de Fer, Madeleine, Sarenne, Hautacam, Aspin, Sa Calobra, Poggio, Old La Honda und die Klassiker-Hügel in Flandern und den Ardennen) gibt es eine Karte aus **OpenStreetMap** im Stil der übrigen Karten,
nach Norden ausgerichtet, mit Straßen, Wald, Wasser, Orten und Gipfeln. ZIDEKICK legt sie auf dem
eigenen Rechner auf Zwifts Strecke. Weil Zwift viele Anstiege nur ungefähr nachgebaut hat (etwa den
Tourmalet) und im Portal ohnehin nur ein buntes Band zeigt, wird jede Karte wie ein Gummituch auf Zwifts
Linie gezogen, damit Orte und Abzweigungen an der richtigen Stelle des Anstiegs liegen; der Hinweis unten rechts sagt dann „an Zwifts Strecke angepasst“. Wurde die Straße nur über das
Höhenprofil gefunden (etwa beim Stelvio), zeigt die Karte außer Zwifts Strecke keine weiteren Straßen.
Passt die Strecke nicht sicher, zeigt das Navi lieber nur den
Anstieg ohne Karte. Kartendaten: © OpenStreetMap-Mitwirkende, ODbL 1.0
([karten/portal/LIZENZ.md](karten/portal/LIZENZ.md)).

Die Zufahrt in Frankreich führt jetzt bis ans Portal. Für Watopia ist die Stelle des Portals noch
nicht vermessen.

## Datenseite

Unter `/daten` (Menü der Karte, in der Steuerung unter „Meine Fahrten“) zeigt ZIDEKICK die abgeschlossenen Fahrten seit Beginn
der Mitschrift in drei Gruppen: eigene Routen, Zwift-Routen und Climb Portal.
Jede volle Runde ist ein eigener Versuch; „fast vollständig“ heißt mindestens 90 % und dann direkt auf
eine andere eigene Route gewechselt. Zwift-Routen in derselben Sitzung wie eine eigene Route
(davor oder danach, etwa um in die Welt zu kommen) zählen nicht.
Bei geänderten eigenen Routen werden nur Fahrten derselben Version verglichen, ältere sind grau;
gelöschte Routen behalten ihre Fahrten und sind als „gelöscht“ markiert. Begann die Mitschrift mitten
in der Runde (höchstens bei 50 %), zählt die Runde bis ins Ziel als Teilrunde, etwa „ab 6 %“; ihre Zeit
ist mit vollen Runden nicht vergleichbar, daher ist sie nie vorausgewählt. Die Gruppen der Liste lassen
sich zuklappen, und ein Weltfilter darüber zeigt nur eigene und Zwift-Routen einer Welt.
Zuerst erscheint eine Übersicht: Gesamtzeit, Strecke und Höhenmeter, diese Woche, Bestwerte (ein Klick
öffnet die Fahrt), Wochenbalken, Zeit in Zonen sowie zuletzt und meistgefahrene Routen. Teilrunden
zählen überall mit, auch bei den Bestwerten. Hell oder dunkel folgt der Einstellung der Karte.
Gesamtzahlen, „Diese Woche“, Wochenbalken und Zeit in Zonen umfassen alle Zwift-Fahrten aus Zwifts
FIT-Dateien (Ordner `Activities`), auch die vor Beginn der Mitschrift, samt Anfahrt, Strecken zwischen
zwei Routen und Freeride; dieser Teil erscheint in den Wochenbalken grau als „ohne Route“. Wurde auf einer
Route gefahren, aber keine volle Runde (angefangene letzte Runde, Runde vor einem Wechsel), steht diese Strecke
heller und schraffiert in der Farbe der Routengruppe („abgebrochene Runden“). Bestwerte,
„Zuletzt gefahren“ und „Meistgefahren“ kommen aus den Routenfahrten. In der Steuerung zeigen kleine Balken
neben „Daten öffnen“ die km der letzten 8 Wochen.

Je Fahrt gibt es Ø, NP, IF, Maximum und die besten 5 s, 1 min, 5 min und 20 min (mit W/kg),
Leistungszonen als Ringe, ein Höhenprofil mit Tempo, Leistung, Puls, Kadenz und Gang, ein Zonenband und
eine Kilometertabelle. Die Fahrten lassen sich umschalten. Über dem Profil lassen sich mehrere Werte zugleich
wählen (eine Fahrt: alle, zwei Fahrten: zwei, ab drei: einer, mehr bei genug Platz); Tabelle und Profil zeigen alle, im Profil der zuletzt gewählte durchgezogen, die anderen gestrichelt (Legende mit Spanne darunter). Die Werte kommen aus Zwifts
FIT-Aktivitätsdatei, wenn sie zur Fahrt passt, sonst aus ZIDEKICKs eigener Mitschrift. Alles bleibt
auf deinem PC, nichts wird hochgeladen.

ZIDEKICK schreibt ab jetzt auch FTP, Gewicht, Gang und Segmentergebnisse mit. Für ältere Fahrten kannst
du FTP und Gewicht auf der Datenseite unter „für ältere Fahrten“ eintragen; die Werte werden neu
berechnet, bei laufender Fahrt erst danach.

## Fahrtzeit und Durchschnittswerte

- Oben rechts steht mit Stoppuhrsymbol die Zeit der ganzen Fahrt (h:mm:ss), aus Zwifts Zähler seit
  Fahrtbeginn, also über Routenwechsel hinweg. Zwischen zwei Meldungen zählt die Anzeige
  sekundengenau weiter. Der Nutzername wird dort nicht mehr gezeigt.

- Tempo, Leistung und Puls in der HUD-Leiste sind Tipp-Felder: Ein Tipp zeigt dort den
  Durchschnitt der Fahrt (grün mit „Ø“ vor der Zahl), ein weiterer wieder den aktuellen Wert. Die
  Wahl bleibt gespeichert.
- Ø-Tempo kommt direkt aus Zwifts Zählern (Strecke ÷ Zeit seit Fahrtbeginn) und gilt für die ganze
  Fahrt.
- Ø-Leistung und Ø-Puls liefert Zwift nicht. Die App mittelt die Messwerte selbst, gewichtet mit der
  Zeit (0 W beim Rollen zählt mit, Puls 0 = kein Sensor nicht). Sie zählen erst ab dem Start der App
  und ohne Lücken über 30 s.

## Wertungen und Gang

- Sprint- und Bergwertungen sind auf der Karte farbig eingefasst (grün = Sprint, rot =
  Bergwertung) und im Höhenprofil als Streifen markiert. Ab 1 km davor erscheint eine Einblendung
  mit Countdown in Metern, während der Wertung zählt sie bis zu deren Ende.
- Zwifts Routendaten nennen weder Namen noch Art der Wertung. Die Art leitet die App aus dem
  Gelände ab: Ein Abschnitt mit mindestens 15 Höhenmetern und 1,5 % Steigung gilt als Bergwertung.
- Die Lage der Wertungen in Zwifts Routendaten ist nicht überall verlässlich. Deshalb lernt die
  App dazu: Sobald Zwift eine Wertung gestoppt hat, merkt sie sich deren genaue Lage aus Zwifts
  Zeitmessung (`data/wertungen.json`) und zeigt sie von da an auf allen Routen richtig an.
  Kurze Sprints (bis 750 m) gibt es meist in beiden Richtungen mit gemeinsamem Zielbogen: Die
  Gegenrichtung endet am selben Ziel und beginnt etwa gleich weit davor auf der anderen Seite.
  Ist ein Sprint in einer Richtung gelernt, leitet die App daraus die Gegenrichtung ab, bis
  Zwifts Messung sie dort genau liefert. Für Bergwertungen und längere Abschnitte gilt das nicht.
  `node test/learn-from-logs.mjs` holt das für frühere Fahrten nach, `node test/segmentcheck.mjs`
  zeigt, welche gefahrenen Wertungen die App richtig kennt.
- Der Gang stammt aus Zwifts Log und wird nur bei virtueller Schaltung angezeigt.

## Zählung und Routenauswahl

- Gefahrene und offene Kilometer zählt die App wie Zwift nach der Lage auf der Strecke. Die erste
  Runde enthält die Anfahrt (Lead-in), jede weitere Runde nicht mehr. Die Längen und die Zahl der
  abgeschlossenen Runden stammen aus Zwifts Log der laufenden Sitzung.
- Die Anfahrt ist gestrichelt eingezeichnet. Liegt sie nicht in Zwifts Routendaten, zeigt eine
  gestrichelte Luftlinie zum Start der Route.
- Der eigene Standort wird immer gezeigt, auch abseits der gespeicherten Strecke.
- Abbiegehinweise: Auf einer aktivierten Route zeigt die App oben links die nächste
  Abzweigung ab 600 m davor („Links in 120 m“, an Gabelungen „Links halten“) und einen weißen Pfeil an der
  Kreuzung. Hat man eine Route verlassen, zeigt sie in Gelb den Weg zurück; fährt man sie in
  Gegenrichtung, steht dort „Wenden“. Auf der in Zwift gewählten Route kommt nur der Rückweg,
  weil Zwift ihr ohnehin selbst folgt.
- Straßennetz und Kreuzungen: Neben den Routen liest ZIDEKICK Zwifts eigene Straßentabelle
  (`road.xml` aus `C:\Program Files (x86)\Zwift\assets\Worlds\worldN\data_1.wad`). Darin steht
  jede Straße als Kurve und an jeder Kreuzung, welche Abzweigungen Zwift je Fahrtrichtung anbietet.
  So kennen Routenangebote, Abbiegehinweise und der Rückweg zur Route auch Abzweigungen und
  Verbindungsstraßen, über die keine Route führt, und die Karte zeigt diese Straßen mit.
  Startbereiche und Sackgassen ohne Ausfahrt bleiben weg. Die Daten werden beim ersten Bedarf
  entpackt und in `data/roads/` zwischengespeichert; nach einem Zwift-Update geschieht das neu.
  Fehlt die Zwift-Installation (anderer Ordner: `--zwift-install <Ordner>`), arbeitet ZIDEKICK
  wie bisher nur mit den Routen.
- Erreicht man über das Straßennetz bald den Start einer anderen Route (bevorzugt in 2 km, sonst
  bis 5 km) und liegt die nötige Abzweigung höchstens 450 m voraus, erscheint sie unten
  als Auswahl: ein kurzes Feld mit Richtungspfeil, Name und Länge. Auf der Karte erscheint dafür
  kein Pfeil. Ein Tipp auf das Feld aktiviert die Route; ab dann zeigt der weiße
  Abbiegehinweis den Weg. „Zurück zur Zwift-Route“ erscheint nur, solange man seit der Wahl
  die in Zwift gewählte Route nicht verlassen hat. Wer sie einmal verlässt (oder Zwift meldet
  „Leaving Route“), sieht den Knopf erst nach einer neuen Wahl wieder. Das ändert nur die Anzeige: In Zwift
  selbst muss man weiterhin abbiegen oder die Route wählen. Meldet Zwift eine neue Route, gilt
  wieder diese.
- Reine Laufrouten werden im Rad-Modus nicht angeboten (dafür gibt es das ZIDEKICK Run, siehe „Laufen“). ZIDEKICK erkennt sie an Zwifts Angabe zur Sportart
  (`sportType` 2), nicht nur am Namen „… Run“. Darunter sind z. B. „Rues in Rythme“ und „Paris
  Pacer“ in Paris oder „That's Amore“ und „5K Loop“ in Watopia. Ihre Daten passen fürs Rad oft
  nicht: Bei „Rues in Rythme“ fehlen 1,5 km zwischen Rundenende und -start.
- Karte und App sind hell gestaltet, im Stil von Google Maps: Wasser blau, Wiese und Wald grün,
  Strand und Wüste sandfarben, Fels und Schnee grau. Straßen sind weiße Bänder mit grauem Rand,
  Brücken haben einen dunkleren Rand. Die offene Strecke ist orange, die gefahrene blau, der
  Abbiegehinweis ein dunkler Pfeil.
- Alle Welten haben ein feines Landraster (4–6 m) mit Küsten, Flüssen, Seen, Wiese, Wald, Strand,
  Wüste, Fels, Schnee und Ortsflächen. Die Küste ist als kräftigere blaue Uferlinie gezeichnet,
  Straßen über Wasser als Brücken. Das Raster stammt aus Zwifts eigenen Übersichtskarten, die mit
  Zwift installiert werden (`C:\Program Files (x86)\Zwift\data\Noesis\Blend_Data\Resources\Worlds\worldN`).
  **Es ist nicht Teil des Projekts:** ZIDEKICK erzeugt es beim ersten Start im Hintergrund auf dem
  eigenen Rechner aus der eigenen Zwift-Installation und legt es in `data/land/` ab (alle Welten
  zusammen rund eine Minute, Protokoll in `data/land/erzeugen.log`). Bis es fertig ist, zeigt die Karte das aus den
  Straßenhöhen berechnete Gelände; nach dem Neuladen der Seite das feine Raster. Nach einem
  Zwift-Update mit neuen Karten geschieht das von selbst neu.
  Übernommen wird nur die Klasse je Zelle, gezeichnet wird in den Farben der App. Die Kacheln liegen
  ohne Lageangabe vor. `src/landbuild.mjs` richtet jede Kachel an Zwifts Straßen aus: Gesucht werden
  Drehung, Maßstab und Versatz, bei denen die Routenpunkte auf den eingezeichneten Straßen liegen
  (meist 95–100 %). Die gemessene Lage (nur diese Zahlen) liegt in `src/landfit.json`, damit nicht
  jeder Rechner neu suchen muss. Passen die Kacheln nicht mehr dazu, wird neu gesucht (rund 30 s je
  Welt). Von Hand: `node src/landbuild.mjs` (oder nur einzelne Welten, z. B. `… 10 11`); mit
  `--neu` wird die Lage neu gemessen und in `src/landfit.json` gespeichert.
- Ortsnamen gibt es nur in Watopia (rund zehn, aus der Lage der Routen berechnet). Crit City hat
  kein feines Raster (die Karte ließ sich nicht sicher ausrichten); dort ist das Gelände wie bisher
  aus den Höhen der Straßen berechnet.
- Demo mit Watopia (Two Bridges Loop): `node src/server.mjs --demo 3312037616 --port 8789`.

## Woher die Daten kommen

| Was | Quelle |
|---|---|
| Streckenverlauf und Höhenprofil aller Routen | Zwifts eigene Routendaten in `%LOCALAPPDATA%\Zwift\dlc` (Ordner siehe [Zwift woanders installiert?](#zwift-woanders-installiert)) |
| Gewählte Route | Zwifts `Log.txt` in `%LOCALAPPDATA%\Zwift\Logs` |
(Entpacken nach der Beschreibung im Projekt zwift-utils) |
| Land, Wasser, Wald usw. auf der Karte | Zwifts Übersichtskarten in `data\Noesis\…\Worlds\worldN`, auf dem eigenen Rechner umgerechnet |
| Live-Position, Tempo, Leistung, Puls | Zwift-API, alle 2 Sekunden, nur für das eigene Konto |

Die Zwift-API ist inoffiziell. Zwift kann sie jederzeit ändern oder sperren.

**Hinweis:** ZIDEKICK ist ein privates Projekt und steht in keiner Verbindung zu Zwift Inc. „Zwift“
ist eine Marke von Zwift Inc. ZIDEKICK enthält keine Daten oder Grafiken von Zwift; alles, was aus
Zwift stammt, liest es zur Laufzeit von der eigenen Zwift-Installation und dem eigenen Konto. Die
Nutzung der inoffiziellen API geschieht auf eigenes Risiko.

## Anmeldung und gespeicherte Daten

`data/` steht hier für den [Datenordner](#neue-version).

- Das Passwort wird nur für die Anmeldung an Zwift weitergereicht und nirgends gespeichert.
- In `data/token.json` liegt ein Erneuerungs-Token, damit man sich nicht bei jedem Start neu
  anmelden muss. Die Datei löschen meldet ab. Unter Windows ist das Token verschlüsselt (DPAPI): Nur dein
  Windows-Konto auf diesem PC kann es lesen, eine kopierte Datei nützt woanders nichts. Auf einem neuen
  PC meldest du dich deshalb einmal neu an. Vor Programmen, die unter deinem eigenen Windows-Konto laufen,
  schützt das nicht. Unter macOS und Linux ist das Token nicht verschlüsselt, aber nur für deinen Benutzer
  lesbar.
- Bis Version 0.7.1 lag das Token auch unter Windows unverschlüsselt. ZIDEKICK stellt die Datei beim
  ersten Start von selbst um. In alten Programmordnern (0.6.1 oder älter) und in Backups kann noch eine
  unverschlüsselte `token.json` liegen; alte Ordner am besten löschen.
- Anmelden und Abmelden geht nur direkt am Zwift-PC über http://localhost:8787/steuerung (oder die
  Karte unter http://localhost:8787), nicht von anderen Geräten im Netz.
- `data/einstellungen.json` hält Sportart, Sprache und Darstellung aus der Steuerung.
- `data/eigene-routen.json` hält die im Routenplaner gespeicherten Routen (Demo-Server:
  `data/eigene-routen-demo.json`).

## Optionen

| Option | Wirkung |
|---|---|
| `--port 8787` | Port des Servers (ZIDEKICK Run: 8788) |
| `--laufen` | gleich im Laufmodus starten, Standard-Port dann 8788 (siehe „Laufen“) |
| `--daten <Ordner>` | Datenordner für diesen Start (sonst der [feste Ort](#neue-version)) |
| `--ohne-fenster` | Steuerung beim Start nicht automatisch im Browser öffnen |
| `--poll 2000` | Abstand der Positionsabfragen in Millisekunden (mindestens 1000; unter 2000 sperrt Zwift zeitweise) |
| `--demo [Routen-ID]` | simulierte Fahrt, ohne Zwift und ohne Anmeldung |
| `--speedup 20` | Zeitraffer im Demo-Modus |
| `--zwift-install <Ordner>` | Zwift-Programmordner für diesen Start (geht dem in der Steuerung gespeicherten vor) |
| `--zwift-daten <Ordner>` | Zwift-Datenordner mit `Logs` und `dlc` für diesen Start |

## Bekannte Grenzen

- Für Zwift Video (Zwift+) liest ZIDEKICK auf dem Mac die lokalen Checkpoints aus Zwifts Mochi-Cache. Die Karte zeigt die aktive Videoroute. Planung und Abbiegen bleiben deaktiviert. Die Bewegung bei einer echten Videofahrt muss noch geprüft werden.

- Die Karte zeigt das Straßennetz als Linien, kein Landschaftsbild.
- Norden ist oben; das wurde für Richmond an einer echten Fahrt geprüft. Andere Welten können
  um 90° gedreht erscheinen. Der Knopf ⟳ korrigiert das und merkt es sich je Welt.
- Bei einigen Rundkursen fehlt in Zwifts Daten das kurze Verbindungsstück vom Rundenende zurück
  zum Rundenstart. Dort bleibt die Anzeige kurz stehen und springt mit der neuen Runde weiter.
- Zwifts Routenkategorie **„Videos“** (echte Strecken als Video, mit Zwift+) wird noch nicht
  unterstützt. Zwift legt für sie keine Routen- oder Kartendaten auf dem PC ab, deshalb kann
  ZIDEKICK dort keine Strecke zeigen.

## Prüfen

`npm test` prüft ohne Anmeldung, ob die Routendaten lesbar sind und die Rundenzählung stimmt.

## Lizenz

ZIDEKICK ist freie Software unter der [MIT-Lizenz](LICENSE): Nutzen, Ändern und Weitergeben ist
erlaubt, solange der Lizenzhinweis erhalten bleibt. Es gibt keine Gewähr.

Die Kartendaten der Climb-Portal-Anstiege in `karten/portal/` stammen von OpenStreetMap
(© OpenStreetMap-Mitwirkende) und stehen unter der
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), siehe
[karten/portal/LIZENZ.md](karten/portal/LIZENZ.md).
