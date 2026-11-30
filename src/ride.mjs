// Der Zustand der laufenden Fahrt an einer Stelle: welche Route das Navi führt, wo man auf ihr ist
// (Spur), Automatik, Aussetzer, „Zurück zur Zwift-Route“ und Routenangebote.
//
// Wer etwas ändert, ruft einen der benannten Vorgänge auf (Route wählen, Aussetzer, neue Welt …).
// Jeder Vorgang setzt selbst alles zurück, was dazu gehört – nicht jede Stelle im Server für sich.
// Ablauf: keine Fahrt → fährt → kurz weg (Aussetzer, alles bleibt) → fährt, oder nach ABSENT_LIMIT
// Aussetzern in Folge: Fahrt beendet (Spur weg, gewählte Route bleibt).
import {Tracker} from './tracker.mjs';

// Zwift meldet mitten in der Fahrt gelegentlich für eine Abfrage „nicht in der Welt“ (beobachtet
// 22.11.2026, auch schon vorher einzeln). Erst ab so vielen Meldungen in Folge ist die Fahrt beendet.
export const ABSENT_LIMIT = 3;

export class Ride {
    constructor() {
        this.manualHash = null;   // im Navi gewählte Route (eigene oder Zwift-Route); null = Zwifts Route
        this.tracker = null;      // Spur: Lage auf der angezeigten Route
        this.absent = 0;          // „nicht in der Welt“ in Folge
        this.offers = [];         // wählbare Routen an der aktuellen Stelle
        this.offerTick = 0;       // Angebote nur jede dritte Messung neu suchen
        this.returnGone = false;  // „Zurück zur Zwift-Route“ nicht mehr anbieten (siehe navInfo im Server)
        this.returnMiss = 0;
        this.startDist = 0;       // Distanzzähler (m) beim Start der aktuellen Route
        this.startPending = null; // Routenwechsel in Zwift gemeldet (true = während des laufenden Betriebs)
        this.lastProg = null;     // letzter Fortschritt nach Zwifts Zählung
        this.demoU = 0;           // Demo: gefahrene Strecke auf der Route
        // Automatik (siehe autoSteer im Server): an/aus, für welche Route, Stand an den Kreuzungen
        this.auto = {on: false, hash: null, open: false, win: 0, done: -1, expect: null, note: null, noteAt: 0, jnKey: null, pass: 0};
    }

    // Spur verwerfen: Beim nächsten Messpunkt rastet das Navi neu ein.
    _newTrack() { this.tracker = null; this.demoU = 0; }
    // Neue Wahl: „Zurück zur Zwift-Route“ wieder anbieten, solange man auf Zwifts Route ist
    _newChoice() { this.returnGone = false; this.returnMiss = 0; }

    // --- Vorgänge ---

    // Route im Navi wählen (hash) oder abwählen (null). Ergebnis: false, wenn sie schon gewählt ist –
    // dann bleiben Fortschritt und Runden (z. B. nochmal „Im Navi fahren“ im Planer).
    // newTrack: Spur sofort verwerfen (eigene Route). Bei Zwift-Routen entscheidet useRoute: Ist es
    // die schon angezeigte Route, bleibt die Spur.
    select(hash, {newTrack = false} = {}) {
        if (newTrack && hash === this.manualHash) return false;
        this.manualHash = hash;
        if (newTrack) this._newTrack();
        this._newChoice();
        this.offerTick = 0;
        return true;
    }

    // Eigene Route im Planer gespeichert (neu berechnet) oder gelöscht bzw. nicht mehr fahrbar.
    // Betrifft nur die gewählte; Ergebnis: ob sie gewählt war.
    ownChanged(hash, {gone = false} = {}) {
        if (this.manualHash !== hash) return false;
        if (gone) this.manualHash = null;
        this._newTrack();
        this.lastProg = null;
        return true;
    }

    // Zwift meldet im Log eine neu gewählte Route. Eine eigene Route bleibt gewählt (man fährt für sie
    // ohnehin eine Zwift-Route an), eine im Navi gewählte Zwift-Route nicht.
    zwiftRoute({keepManual, live}) {
        if (!keepManual) this.manualHash = null;
        this._newChoice();
        this.startPending = live;
    }

    // Zwift lädt eine (neue) Welt: Distanz beginnt bei 0, Spur neu
    newWorld() {
        this.startPending = false;
        this.tracker = null;
    }

    // Sportart gewechselt: andere Routen und Straßen, alles beginnt neu. Ergebnis: ob die Automatik an war.
    newSport() {
        const wasOn = this.auto.on;
        this.manualHash = null;
        this._newChoice();
        this.offers = []; this.offerTick = 0;
        this.tracker = null; this.lastProg = null;
        Object.assign(this.auto, {on: false, hash: null, expect: null});
        return wasOn;
    }

    // Zwift meldet „nicht in der Welt“; riding = ob bisher eine Fahrt angezeigt wurde.
    // Ergebnis: 'bridged' (Aussetzer, alles bleibt), 'ended' (zu viele in Folge) oder 'idle'.
    away(riding) {
        if (riding && ++this.absent < ABSENT_LIMIT) return 'bridged';
        const ended = this.absent >= ABSENT_LIMIT;
        this.absent = 0;
        this.tracker = null;
        return ended ? 'ended' : 'idle';
    }

    // Zwift meldet wieder eine Position. Ergebnis: Zahl der überbrückten Aussetzer (0 = keine).
    present() {
        const n = this.absent;
        this.absent = 0;
        return n;
    }

    // Spur für die angezeigte Route bereitstellen. Ergebnis: true, wenn sie neu angelegt wurde.
    useRoute(route, joined = false) {
        if (!route) { this.tracker = null; return false; }
        if (this.tracker && this.tracker.route.hash === route.hash) return false;
        this.tracker = new Tracker(route, {joined});
        return true;
    }

    // Automatik gilt nur für die Route, für die sie eingeschaltet wurde. Ergebnis: true, wenn sie an war
    // und jetzt aus ist, weil die Navi-Route gewechselt hat.
    autoFollows(manual) {
        if (manual && this.auto.hash === manual.hash) return false;
        const wasOn = this.auto.on;
        this.auto.on = false;
        this.auto.hash = manual?.hash ?? null;
        return wasOn;
    }

    // Ein- oder ausschalten; gilt für die gerade gewählte Route (auch wenn sie noch nicht angezeigt wird)
    setAuto(on) {
        this.auto.on = on;
        if (on) this.auto.hash = this.manualHash;
        this.auto.done = -1; // ein schon offenes Fenster gleich mit nutzen
    }
}
