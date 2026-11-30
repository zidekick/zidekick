// Gelernte Startpunkte der Zwift-Routen: Wo Zwift einen beim Start über die Routenauswahl wirklich
// absetzt. Aus Zwifts Routendaten (Free-Ride-Anfahrt) lässt sich das meist auf wenige Meter genau
// ableiten, bei manchen älteren Routen aber nicht. Darum merkt sich das Navi bei jedem Fahrtbeginn
// (Distanz 0) die Stelle und benutzt sie danach für die Fähnchen und Einstiegsvorschläge im Planer.
// Nur lesend aus der eigenen Fahrt; gespeichert in data/startpunkte.json.
import fs from 'node:fs';
import path from 'node:path';

// seed: mitgelieferte Startpunkte (vorgaben/startpunkte.json im Testpaket). Selbst gelernte gehen vor;
// gespeichert werden nur die selbst gelernten, damit ein neueres Paket seine Vorgaben ergänzen kann.
export class LearnedStarts {
    constructor(file, seed = null) {
        this.file = file;
        this.map = new Map();
        this.own = new Set();
        const read = f => { try { return Object.entries(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch { return []; } };
        if (seed) for (const [h, s] of read(seed)) this.map.set(+h, s);
        for (const [h, s] of read(file)) { this.map.set(+h, s); this.own.add(+h); }
    }
    get(hash) { return this.map.get(hash >>> 0) || null; }
    // Aktuelle Position bei Fahrtbeginn vormerken; true, wenn sich etwas geändert hat
    note(hash, state) {
        if (hash == null || state.roadId == null || state.roadTime == null || state.x == null) return false;
        if (!(state.distance <= 1) || state.speed > 5) return false;
        const h = hash >>> 0, old = this.map.get(h);
        if (old && Math.hypot(old.x - state.x, old.z - state.z) < 3000 && old.road === state.roadId) return false;
        this.map.set(h, {road: state.roadId, rt: +(((state.roadTime % 1) + 1) % 1).toFixed(6), fwd: !!state.forward,
            x: Math.round(state.x), z: Math.round(state.z), at: Date.now()});
        this.own.add(h);
        try {
            fs.mkdirSync(path.dirname(this.file), {recursive: true});
            fs.writeFileSync(this.file, JSON.stringify(Object.fromEntries([...this.own].map(k => [k, this.map.get(k)])), null, 1));
        } catch { /* nur Hilfe für den Planer */ }
        return true;
    }
}
