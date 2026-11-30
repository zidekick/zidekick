// Lernt die genaue Lage von Sprint- und Bergwertungen aus Zwifts eigener Zeitmessung.
// Zwifts Log meldet beim Überfahren der Ziellinie: Kennung der Wertung, Zeitpunkt (Zwifts Weltzeit)
// und gefahrene Zeit. Zusammen mit den mitgeschriebenen Positionen ergibt das, an welcher Stelle
// welcher Straße die Wertung begann und endete. Das Ergebnis liegt in data/wertungen.json und
// geht den (teils ungenauen) Angaben aus Zwifts Routendaten vor.
import fs from 'node:fs';
import path from 'node:path';

export const WORLD_EPOCH_MS = 1414016074400; // Zwifts Weltzeit zählt ab dem 22.10.2014
export const TIMING = /TIMING ARCH: Player .* passed finish line of segment (-?\d+) at time ([\d.]+) in ([\d.]+) s/;

// Eine Messung aus dem Positionsverlauf: {t, road, rt, forward, dist, alt}
export function sampleFromState(state, receivedAt) {
    if (state.roadId == null || state.roadTime == null) return null;
    return {t: state.measuredAt || receivedAt - 1700, road: state.roadId, rt: state.roadTime, forward: !!state.forward,
        dist: state.distance, alt: state.altitude};
}

// Position zum Zeitpunkt t, zwischen zwei Messungen gemittelt.
function at(history, t) {
    let i = history.findIndex(s => s.t >= t);
    if (i < 0) i = history.length - 1;
    const b = history[i], a = history[Math.max(0, i - 1)];
    if (!a || !b) return null;
    const near = Math.abs(a.t - t) < Math.abs(b.t - t) ? a : b;
    if (Math.abs(near.t - t) > 6000) return null; // zu dieser Zeit gibt es keine Messung
    if (a === b || a.road !== b.road || a.forward !== b.forward || b.t <= a.t) return {...near};
    const f = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
    let d = b.rt - a.rt;
    if (d > 0.5) d -= 1; else if (d < -0.5) d += 1; // Straßenposition läuft bei Rundstraßen über 0/1
    return {t, road: a.road, forward: a.forward, rt: (((a.rt + f * d) % 1) + 1) % 1,
        dist: a.dist + f * (b.dist - a.dist), alt: a.alt + f * (b.alt - a.alt)};
}

// seed: mitgelieferte Lagen (vorgaben/wertungen.json im Testpaket). Selbst gelernte gehen vor, und neue
// Messungen werden mit der Vorgabe gemittelt. Gespeichert werden nur die selbst gemessenen, damit ein
// neueres Paket seine Vorgaben ergänzen kann.
export class SegmentLearner {
    constructor(file, seed = null) {
        this.file = file;
        this.entries = {};
        this.own = new Set();
        const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch { return {}; } };
        if (seed) Object.assign(this.entries, read(seed));
        const mine = read(file);
        Object.assign(this.entries, mine);
        for (const k of Object.keys(mine)) this.own.add(k);
    }

    byWorld() {
        const out = {};
        for (const e of Object.values(this.entries)) (out[e.world] ||= []).push(e);
        return out;
    }

    // Liefert den gelernten Eintrag, wenn er neu ist oder sich merklich geändert hat, sonst null.
    // Zwifts Name einer Wertung (z. B. „Aqueduc KOM“) merken. Liefert den Eintrag, wenn der Name neu ist. Gespeichert
    // wird er nur bei selbst gemessenen Wertungen; Vorgaben bekommen ihn bei jedem Start aus dem Log.
    setName(hash, name) {
        const e = this.entries[String(hash)];
        if (!e || !name || e.name === name) return null;
        e.name = name;
        if (this.own.has(e.hash)) this.save();
        return e;
    }

    save() {
        fs.mkdirSync(path.dirname(this.file), {recursive: true});
        fs.writeFileSync(this.file, JSON.stringify(Object.fromEntries([...this.own].map(k => [k, this.entries[k]])), null, 1));
    }

    learn({hash, worldTime, seconds, history, world, heightScale = 1, name = null}) {
        const endMs = worldTime * 1000 + WORLD_EPOCH_MS;
        const a = at(history, endMs - seconds * 1000), b = at(history, endMs);
        if (!a || !b) return null;
        const len = (b.dist - a.dist) * 100; // cm
        if (!(len > 5000 && len < 3000000)) return null; // unter 50 m oder über 30 km: unplausibel
        const entry = {
            hash: String(hash), world,
            a: {road: a.road, rt: a.rt, forward: a.forward},
            b: {road: b.road, rt: b.rt, forward: b.forward},
            len: Math.round(len), climb: Math.round((b.alt - a.alt) / heightScale),
            seen: 1, updated: new Date().toISOString().slice(0, 10),
        };
        const old = this.entries[entry.hash];
        if (name || old?.name) entry.name = name || old.name;
        let changed = !old;
        if (old && old.a.road === entry.a.road && old.b.road === entry.b.road && old.a.forward === entry.a.forward) {
            // Mehrere Messungen mitteln: Jede einzelne ist nur auf ein paar Meter genau.
            const n = Math.min(old.seen, 9);
            const mix = (o, v) => { let d = v - o; if (d > 0.5) d -= 1; else if (d < -0.5) d += 1; return (((o + d / (n + 1)) % 1) + 1) % 1; };
            entry.a.rt = mix(old.a.rt, entry.a.rt); entry.b.rt = mix(old.b.rt, entry.b.rt);
            entry.len = Math.round(old.len + (entry.len - old.len) / (n + 1));
            entry.climb = Math.round(old.climb + (entry.climb - old.climb) / (n + 1));
            entry.seen = old.seen + 1;
            changed = Math.abs(entry.len - old.len) > 1000;
        } else if (old) {
            changed = true;
        }
        this.entries[entry.hash] = entry;
        this.own.add(entry.hash);
        this.save();
        return changed ? entry : null;
    }
}
