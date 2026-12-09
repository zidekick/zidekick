# Kartendaten der Climb-Portal-Anstiege

Die Dateien `<id>.json.gz` in diesem Ordner enthalten Kartendaten aus **OpenStreetMap**:
Straßen, Gewässer, Wald- und Wiesenflächen, Orte und Gipfel rund um die Anstiege, die Zwift im
Climb Portal anbietet.

© OpenStreetMap-Mitwirkende. Die Daten stehen unter der
[Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/), siehe
[openstreetmap.org/copyright](https://www.openstreetmap.org/copyright). Sie dürfen kopiert,
verändert und weitergegeben werden, solange OpenStreetMap als Quelle genannt wird und daraus
abgeleitete Datenbanken wieder unter der ODbL stehen. Diese Dateien sind eine solche abgeleitete
Datenbank und stehen deshalb ebenfalls unter der ODbL 1.0. Für den übrigen Code von ZIDEKICK gilt
weiterhin die MIT-Lizenz (siehe `LICENSE`).

Wie die Daten entstehen: `tools/make-portal-osm.mjs` lädt sie einmalig über die Overpass-API
(Stand siehe Feld `date` in jeder Datei). Die Dateien enthalten keine Daten von Zwift. ZIDEKICK
legt die Karte erst auf dem eigenen Rechner auf Zwifts Strecke und zeigt dabei immer den Hinweis
„© OpenStreetMap Mitwirkende“.

---

Map data for the Climb Portal climbs: © OpenStreetMap contributors, available under the Open
Database License (ODbL) 1.0. These files are a derived database and are therefore also licensed
under the ODbL 1.0. The rest of ZIDEKICK remains under the MIT licence.
