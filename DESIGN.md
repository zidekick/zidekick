# Gestaltungsregeln für ZIDEKICK

Stand 25.12.2026, alle Punkte entschieden. Gilt für die vier Seiten der App: Karte (`public/index.html`),
Steuerung (`steuerung.html`), Routenplaner (`planer.html`) und Datenseite (`daten.html`).
Die Landingpage unter `docs/` ist Werbung und darf freier gestaltet sein.

Umgesetzt in `public/basis.css`: Farben (hell/dunkel/auto), Schatten, Fokus, Gewählt-Stil und `.cap`.
Jede Seite bindet sie vor ihrem eigenen `<style>` ein und definiert dort nur, was es allein bei ihr gibt.
Die Karte (`<html class="karte">`) bleibt als Ganzes hell; dort werden nur Elemente mit `class="dunkel"` dunkel.

## Grundsätze

1. **Eine App, vier Seiten.** Wer von der Steuerung in den Planer wechselt, soll dieselben
   Farben, Knöpfe und Umschalter wiederfinden. Neue Bausteine erst hier beschreiben, dann bauen.
2. **Ruhig, weil nebenbei.** Die Seiten laufen neben Zwift oder während der Fahrt auf dem Handy.
   Wenig Farbe, klare Hierarchie, nichts blinkt ohne Grund.
3. **Orange heißt: das bist du / das ist gewählt.** Orange ist die einzige Akzentfarbe. Blau ist
   für Zwift-Inhalte und Links, Grün für „klappt“, Rot für Fehler und Bergwertungen.
4. **Finger zuerst.** Alles Bedienbare muss mit dem Finger auf dem Handy treffbar sein
   und mit der Tastatur erreichbar.
5. **Hell und dunkel gleichwertig.** Jede Farbe gibt es in beiden Modi; nichts wird nur in
   einem Modus geprüft.

## Farben

Namen sind Vorschlag; heute heißen sie je Seite anders (siehe Abweichungsliste).

| Rolle | Name | Hell | Dunkel |
|---|---|---|---|
| Hintergrund | `--bg` | `#f1f3f4` | `#1c2733` |
| Fläche (Karten, Kacheln) | `--panel` | `#ffffff` | `#263442` |
| Fläche, abgesetzt | `--panel2` | `#f1f3f4` | `#2c3c4d` |
| Linie, Rahmen | `--line` | `#dadce0` | `#3d4e5f` |
| Schatten für Karten | `--shadow` | siehe „Abstände und Formen“ | `none` |
| Text | `--text` | `#202124` | `#f1f3f4` |
| Text, leise | `--muted` | `#5f6368` | `#a9b4bf` |
| Akzent (gewählt, du, Hauptknopf) | `--acc` | `#f06418` | `#f06418` |
| Zwift, Links, Info | `--blue` | `#1a73e8` | `#6ea8fe` |
| Erfolg, Sprint | `--ok` | `#188038` | `#7fd17f` |
| Fehler, Bergwertung | `--bad` | `#d93025` | `#ff8a6b` |
| Warnung | `--warn` | `#b45309` | `#f0b36a` |

- Text auf Orange ist immer `#ffffff`.
- Kartenfarben (Straßen, Wasser, Fahrer) gehören der Karte und stehen nicht in dieser Tabelle.
- Neue Farben nur als Variable, nie als Hex-Wert mitten in einer Regel.

## Schrift

- Systemschrift: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`.
- Grundgröße 16 px, alle Größen in `rem`. Dichte Bereiche (Tabellen, Diagramme der Datenseite)
  dürfen kleiner setzen (.8–.875rem), aber nicht unter .75rem.
- Gewichte: normal 400, betont 650, Zahlen-Helden (große Werte) 700–800. Kein 600 neben 650.
- Gruppenüberschrift („EIGENE ROUTEN“, „DARSTELLUNG“): Großbuchstaben, klein, leise.
  `.75rem`, Gewicht 650, Sperrung `.1em`, Farbe `--muted`.
- Zahlen mit Einheit: Wert betont, Einheit leiser und kleiner, geschütztes Leerzeichen dazwischen.

## Abstände und Formen

- Raster in 4-px-Schritten: 4, 8, 12, 16, 20, 24.
- Rundungen: Karten und Kacheln 14 px · Knöpfe, Felder, Menüs 9 px · kleine Steuerknöpfe in
  dichten Ansichten 6 px · Pillen und Chips ganz rund (`999px`).
- Schatten (entschieden 25.12.): Karten und Kacheln haben im hellen Modus auf allen Seiten einen
  leichten Schatten, `--shadow: 0 1px 3px rgba(60,64,67,.16), 0 4px 12px rgba(60,64,67,.10)`.
  Im dunklen Modus keiner (`--shadow: none`), dort trennt der Rahmen. Schwebendes (Menüs, Popups,
  Hinweise über der Karte) hat einen eigenen, kräftigeren Schatten. Die Leisten über dem Kartenbild
  sind keine Kacheln und bleiben, wie sie sind.

## Bausteine

Jeder Baustein hat einen Namen, den alle Seiten verwenden.

| Baustein | Wofür | Aussehen |
|---|---|---|
| **Hauptknopf** (`.primary`) | die eine Hauptaktion eines Bereichs | Orange gefüllt, weißer Text, 650 |
| **Knopf** | weitere Aktionen | Fläche, Rahmen `--line`, Text `--text` |
| **Leiser Knopf** (`.ghost`) | Abbrechen, Zurück | transparent, Rahmen, Text `--muted` |
| **Gefahrknopf** (`.danger`) | Löschen, Beenden | wie Knopf, Text und Rahmen rot getönt |
| **Umschalter** (`.seg`) | 2–4 sich ausschließende Optionen, alle sichtbar (km \| mi, Hell \| Dunkel \| Auto) | verbundene Knöpfe, gewählter Teil **im Gewählt-Stil** |
| **Chips** | Filter oder Mehrfachwahl in einer Reihe (Weltfilter, Kacheln) | einzelne runde Knöpfe, gewählter **im Gewählt-Stil** |
| **Schalter** (`.sw`) | an/aus für eine einzelne Einstellung | Schiene mit Punkt, an = Orange |
| **Menüknopf** | Auswahl aus 5+ Optionen oder selten Gebrauchtes (Sprache, Seitenmenü) | Knopf mit Symbol, Kürzel, Pfeil; öffnet Liste mit ✓ beim Gewählten |
| **Karte / Kachel** | jeder abgegrenzte Bereich | `--panel`, Rahmen, Rundung 14 |
| **Aufklapper** (`details`) | Erweitertes, selten Gebrauchtes | Zusammenfassung als Zeile mit kurzer Inhaltsangabe |
| **Feld** | Eingabe | Rahmen, Rundung 9, Hintergrund `--bg` |
| **Hinweis** (`.hint`) | Erklärung unter einem Bedienelement | klein, `--muted` |
| **Meldung** | Ergebnis einer Aktion | grün = geklappt, rot = Fehler, direkt am auslösenden Element |
| **Info-Knopf** (ⓘ) | Erklärung auf Wunsch | öffnet Erklärung darunter, nicht als Tooltip |
| **Status-Pille** | Zustand auf einen Blick (verbunden, fährt) | ganz rund, klein, 650 |

### Gewählt-Stil

Gewählte Teile von Umschaltern und Chips: Hintergrund und Rahmen `--acc` (Orange), Text `#ffffff`,
Gewicht 650 — hell wie dunkel, auf allen Seiten. Nicht gewählt: Fläche `--panel`, Rahmen `--line`.
Orange getönt oder schwarz/weiß gefüllt wird nicht mehr verwendet.

### Wann welcher Baustein

- Zwei bis vier Optionen, die man sehen soll → **Umschalter**. Nie ein Dropdown.
- Viele Optionen oder selten geändert → **Menüknopf**.
- Ein einzelnes An/Aus → **Schalter**.
- Mehrere gleichzeitig wählbar oder ein Filter → **Chips**.
- `<select>` nur für lange, nicht sinnvoll sichtbare Listen (z. B. Zwift-Ordner, Fahrtauswahl).

## Bedienung

- **Trefferfläche** mindestens 44 × 44 px auf dem Handy, auf großen Bildschirmen mindestens 32 px
  hoch. Kleinere sichtbare Elemente bekommen eine größere unsichtbare Fläche.
- **Fokus**: jeder bedienbare Baustein zeigt `:focus-visible` als 2-px-Rahmen mit 2 px Abstand.
  Farbe `--blue`, auf allen Seiten (Orange wäre um gewählte, orange gefüllte Knöpfe unsichtbar).
- **Tastatur**: Menüs öffnen mit Enter/Leertaste/↓, Pfeile wandern, Esc schließt und gibt den
  Fokus an den Knopf zurück. Umschalter und Chips sind Knöpfe mit `aria-pressed`.
- **Bewegung**: Animationen kurz (≤ 200 ms) und mit `prefers-reduced-motion` abschaltbar.
- **Handy**: jede Seite bei 375 px Breite prüfen; nichts darf seitlich überstehen.

## Texte

- Du-Form, kurze Sätze, keine Technikwörter, wo ein Alltagswort reicht.
- Jeder sichtbare Text über `tx('Deutsch', 'English')` oder `data-t="Deutsch|English"`;
  Französisch, Spanisch, Italienisch in `src/lang/*.json`. `node tools/texte.mjs` muss 0/0/0 zeigen.
- Platz für längere Übersetzungen lassen (Französisch ist oft 30 % länger).
- Zahlen über die Einheiten-Hilfe (`public/einheiten.js`), nie selbst in km oder mi formatieren.

## Vor dem Bauen

1. Gibt es den Baustein schon? Dann genau diesen nehmen.
2. Neu? Erst hier eintragen (oder eine Musterseite in `plaene/` zum Abstimmen bauen).
3. Prüfen: hell und dunkel, 375 px Handy, Tastatur, eine lange Übersetzung.
