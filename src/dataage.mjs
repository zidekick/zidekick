// Alter von Zwifts Positionsdaten, unabhängig von der Uhr dieses PCs.
//
// Zwift stempelt jede Messung mit seiner Uhrzeit (measuredAt). „Jetzt minus measuredAt“ enthält
// darum neben dem echten Alter auch den Versatz zwischen PC-Uhr und Zwifts Uhr. Am 25.11.2026 war
// die Windows-Uhr seit einem Tag nicht synchronisiert: Der Wert lag bei 4,5–6,2 s statt um 2 s,
// sprang dauernd über die frühere feste Grenze von 6 s, und der Pfeil auf der Karte ruckte um
// rund 50 m vor und zurück.
//
// Der Versatz ändert sich nur langsam, das echte Alter schwankt dagegen mit Zwifts Takt (etwa alle
// 1,6 s neue Daten). Darum: die kleinste Rohzahl der letzten zwei Minuten gilt als „frischeste
// Messung“ und bekommt ein festes Grundalter (BASE); alles darüber ist echtes Alter. Begrenzt wird
// auf MAX statt auf 0 zurückzufallen, damit die Anzeige nicht springt.
export const BASE = 1500, MAX = 5000, WINDOW = 120000, JUMP = 8000;

export class DataAge {
    constructor({base = BASE, max = MAX, window = WINDOW, jump = JUMP} = {}) {
        Object.assign(this, {base, max, window, jump});
        this.samples = []; // {at, raw}
    }

    // rawAge: Jetzt (PC-Uhr) minus Zwifts Zeitstempel in ms; now: PC-Zeit der Messung;
    // stamp: Zwifts Zeitstempel. Ergebnis: geschätztes Alter in ms (0 … max), 0 ohne Zeitstempel.
    age(rawAge, now = Date.now(), stamp = null) {
        if (rawAge == null || !Number.isFinite(rawAge)) return 0;
        // Derselbe Zeitstempel wie zuletzt: Zwift liefert gerade nichts Neues (z. B. am Fahrtende).
        // Die Daten altern einfach weiter; das ist kein Hinweis auf eine verstellte Uhr.
        if (stamp != null && stamp === this.lastStamp) return Math.min(this.max, this.lastAge + (now - this.lastAt));
        while (this.samples.length && now - this.samples[0].at > this.window) this.samples.shift();
        let min = Math.min(rawAge, ...this.samples.map(s => s.raw));
        // Uhr gestellt (PC oder Zwift): Der alte Versatz gilt nicht mehr, neu anfangen
        if (rawAge - min > this.jump) { this.samples = []; min = rawAge; }
        this.samples.push({at: now, raw: rawAge});
        const age = Math.max(0, Math.min(this.max, rawAge - min + this.base));
        Object.assign(this, {lastStamp: stamp, lastAge: age, lastAt: now});
        return age;
    }

    reset() { this.samples = []; this.lastStamp = null; }
}
