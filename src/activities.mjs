// Ganze Zwift-Aktivitäten (eine Zwift-Fahrt = eine Aktivität) für die Gesamtzahlen der Datenseite:
// Anfahrt, Strecken zwischen Routen, Freeride und alte Fahrten vor der Mitschrift zählen mit.
// Quellen: Zwifts FIT-Dateien (<Zwift-Datenordner>/Activities) und die Mitschrift (fahrt.jsonl).
// Überlappen beide zeitlich, gilt die FIT-Datei (sie deckt die ganze Aktivität ab); Welt, FTP und
// Gewicht kommen dann aus der Mitschrift. Ergebnis in <Datenordner>/fahrten/aktivitaeten.json,
// FIT-Ergebnisse je Datei mit Änderungszeit zwischengespeichert. Nur lesen: Zwifts Dateien bleiben unberührt.
import fs from 'node:fs';
import path from 'node:path';
import {readFit, fitFiles} from './fit.mjs';
import {zoneOf, ascent} from './ridestats.mjs';

export const ACTIVITY_VERSION = 1;
// Zwifts courseId -> Nummer des Welt-Ordners (Welt einer Fahrt; im Server Ersatz, wenn das Log keine Welt nennt)
export const COURSE_TO_WORLD = {6: 1, 2: 2, 7: 3, 8: 4, 9: 5, 10: 6, 11: 7, 12: 8, 13: 9, 14: 10, 15: 11, 16: 12, 17: 13, 18: 14};
// Grobe Rechtecke der Zwift-Welten in Grad (Zwift legt jede Welt an einen festen realen Ort):
// [Welt, Breite von, bis, Länge von, bis]. Nur Lage der Welten, keine Kartendaten.
// Geprüft an FIT-Dateien, deren Welt die Mitschrift nennt (plaene/bericht-b.md).
export const WORLD_BOXES = [
    [1, -11.80, -11.55, 166.80, 167.10],    // Watopia (Südpazifik)
    [2, 37.45, 37.62, -77.55, -77.35],      // Richmond
    [3, 51.42, 51.58, -0.30, 0.02],         // London
    [4, 40.60, 40.88, -74.10, -73.88],      // New York
    [5, 47.18, 47.35, 11.25, 11.55],        // Innsbruck
    [6, 44.42, 44.56, 11.20, 11.42],        // Bologna
    [7, 53.90, 54.06, -1.72, -1.42],        // Yorkshire
    [9, -10.98, -10.55, 165.55, 166.05],    // Makuri Islands
    [10, -21.90, -21.55, 166.00, 166.35],   // France
    [11, 48.80, 48.93, 2.20, 2.42],         // Paris
    [12, 38.45, 38.80, -109.70, -109.25],   // Red Rock (Gravel Mountain)
    [13, 56.50, 56.75, -5.20, -4.70],       // Scotland
];

const FILE = 'aktivitaeten.json';
const SESSION_GAP = 10 * 60 * 1000;   // wie archive.mjs: längere Pause beendet die Sitzung
const MIN_TIME = 60, MIN_DIST = 100;  // kürzer: keine Fahrt (Menü, Fehlstart, kaputte Datei)
const OVERLAP = 0.5;                  // gleiche Fahrt, wenn sich die Zeiträume zu 50 % (der kürzeren) decken
const BACK = 50;                      // m: Zwifts Streckenzähler springt um mehr zurück: neue Aktivität
const HOLD = 5000;                    // Messwert gilt höchstens so lange bis zum nächsten (ms)
const IN_PROGRESS = /^inProgressActivity\.fit$/i;   // Zwifts Datei der laufenden Fahrt

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round = (v, d = 0) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const tick = () => new Promise(res => setImmediate(res));
const timeOf = row => row.state?.measuredAt ?? row.t;

// Welt zu einer Position (Grad); außerhalb aller Rechtecke null
export function worldAt(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    for (const [w, la0, la1, lo0, lo1] of WORLD_BOXES) if (lat >= la0 && lat <= la1 && lon >= lo0 && lon <= lo1) return w;
    return null;
}

// Überdeckung zweier Zeiträume, bezogen auf den kürzeren (0..1)
export function overlap(a, b) {
    const o = Math.min(a.end, b.end) - Math.max(a.start, b.start);
    return o <= 0 ? 0 : o / Math.max(1000, Math.min(a.end - a.start, b.end - b.start));
}

// Sekunden je Zone aus Messpunkten [tMs, Watt]: ein Wert gilt bis zum nächsten, höchstens HOLD
function zonesOf(samples, ftp) {
    if (!(ftp > 0) || !samples.some(([, w]) => w > 0)) return null;
    const z = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < samples.length; i++) {
        const dt = i + 1 < samples.length ? Math.min(HOLD, samples[i + 1][0] - samples[i][0]) : 1000;
        if (dt > 0) z[zoneOf(samples[i][1], ftp)] += dt / 1000;
    }
    return z.map(s => Math.round(s));
}

// Kennzahlen einer FIT-Datei (ohne Zonen): Zeit nur in Bewegung (Strecke oder Tempo nimmt zu, Abstand
// höchstens HOLD), Strecke = letzter Zählerstand, Höhenmeter wie ascent() in ridestats.mjs, Welt aus der Position
export function fitSummary(fit) {
    const recs = fit?.records || [];
    if (!recs.length) return null;
    let time = 0, dist = 0, lastD = null, world = null;
    const alts = [];
    for (let i = 0; i < recs.length; i++) {
        const r = recs[i];
        if (r.dist != null) { if (r.dist > dist) dist = r.dist; }
        if (i > 0) {
            const dt = r.t - recs[i - 1].t;
            const moved = (r.dist != null && lastD != null && r.dist > lastD) || r.speed > 0;
            if (dt > 0 && dt <= HOLD && moved) time += dt / 1000;
        }
        if (r.dist != null) lastD = r.dist;
        if (r.alt != null) alts.push(r.alt);
        if (world == null && r.lat != null) world = worldAt(r.lat, r.lon);
    }
    return {start: recs[0].t, end: recs.at(-1).t, time: Math.round(time), dist: round(dist), ascent: round(ascent(alts)), world};
}
const fitZones = (fit, ftp) => zonesOf((fit?.records || []).map(r => [r.t, r.power ?? 0]), ftp);

// Mitschrift-Sitzungen als Aktivitäten. add(row) in Dateireihenfolge, done(now) liefert die Liste.
// Eine Sitzung endet bei einer Pause über 10 min oder wenn Zwifts Zähler (distance, time) zurückspringt
// (neue Zwift-Aktivität). Zeilen mit altem Messzeitpunkt (Zwift liefert manchmal einen früheren Stand
// erneut) zählen nicht. Die letzte Sitzung ist offen, solange ihre letzte Zeile keine 10 min alt ist.
export function logCollector() {
    const out = [];
    let cur = null, prevT = null, prevTime = null;
    const close = () => { cur = null; };
    return {
        add(row) {
            if (!row || row.replay) return;
            const time = timeOf(row);
            if (!Number.isFinite(time)) return;
            const t = Number.isFinite(row.t) ? row.t : time;
            if (prevT != null && (t - prevT > SESSION_GAP || time - prevTime > SESSION_GAP)) close();
            prevT = t; prevTime = time;
            const s = row.state;
            if (!s || (cur && time <= cur.last)) return;
            const d = num(s.distance), tm = num(s.time);
            if (cur && ((d != null && cur.d != null && d < cur.d - BACK) || (tm != null && cur.tm != null && tm < cur.tm - 5))) close();
            if (!cur) { cur = {first: time, last: time, t0: tm, d: null, tm: null, climb: null, power: [], ftp: null, kg: null, courses: new Map(), lastT: t}; out.push(cur); }
            cur.last = time; cur.lastT = t;
            if (d != null) cur.d = d;
            if (tm != null) cur.tm = tm;
            const c = num(s.climbing);
            if (c != null && (cur.climb == null || c > cur.climb)) cur.climb = c;
            const p = num(s.power);
            if (p != null) cur.power.push([time, p]);
            if (num(row.athlete?.ftp) > 0) cur.ftp = row.athlete.ftp;
            if (num(row.athlete?.kg) > 0) cur.kg = row.athlete.kg;
            const course = num(s.courseId);
            if (course != null) cur.courses.set(course, (cur.courses.get(course) || 0) + 1);
        },
        // Aktivitäten (ohne zu kurze); open: die letzte Sitzung läuft womöglich noch
        done(now = Date.now(), defaults = {}) {
            const acts = [];
            for (const s of out) {
                if (s === out.at(-1) && now - s.lastT <= SESSION_GAP) continue;   // laufende Fahrt: beim nächsten Lauf
                const start = s.first - (s.t0 > 0 ? s.t0 * 1000 : 0);   // Zähler stand schon: Beginn davor
                const course = [...s.courses].sort((a, b) => b[1] - a[1])[0]?.[0];
                const ftp = s.ftp ?? num(defaults.ftp) ?? null;
                acts.push({id: 'log:' + s.first, start, end: s.last, from: s.first, time: Math.round(s.tm ?? (s.last - s.first) / 1000), dist: round(s.d ?? 0),
                    ascent: round(s.climb ?? 0), world: COURSE_TO_WORLD[course] ?? null, zones: zonesOf(s.power, ftp), source: 'log',
                    ftp, kg: s.kg ?? num(defaults.kg) ?? null, ftpFrom: s.ftp ? 'fahrt' : ftp ? 'vorgabe' : null});
            }
            return acts.filter(a => a.time >= MIN_TIME && a.dist >= MIN_DIST);
        },
    };
}

function readJSON(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
// Gespeicherter Stand (gültig) oder null
export function loadActivities(dataDir) {
    const s = readJSON(path.join(dataDir, 'fahrten', FILE));
    return s && s.v === ACTIVITY_VERSION && Array.isArray(s.log) && s.fit && typeof s.fit === 'object' && Array.isArray(s.list) ? s : null;
}
// Alle Aktivitäten, nach Start geordnet
export function listActivities(dataDir) {
    return loadActivities(dataDir)?.list || [];
}

// Aktivitäten aktualisieren (aus updateArchive). logActs: Aktivitäten der eben gelesenen Zeilen;
// readFrom: Zeitpunkt der ersten gelesenen Zeile (frühere gespeicherte Mitschrift-Aktivitäten bleiben,
// spätere werden ersetzt), null: keine Zeile gelesen. rebuild: FIT-Zwischenspeicher verwerfen.
// Liefert {count, fitRead} (fitRead: Zahl der neu gelesenen FIT-Dateien).
export async function updateActivities({dataDir, zwiftDataDir, logActs = [], readFrom = null, defaults = {}, rebuild = false, yieldEvery = 1, now = Date.now()}) {
    const file = path.join(dataDir, 'fahrten', FILE);
    const old = loadActivities(dataDir);
    const keep = (old?.log || []).filter(a => readFrom != null && a.end < readFrom);
    const log = (readFrom == null ? old?.log || [] : [...keep, ...logActs]).sort((a, b) => a.start - b.start);
    // FTP, Gewicht und Welt einer FIT-Fahrt aus der überlappenden Mitschrift, sonst Vorgabe
    const logFor = a => log.find(l => overlap(a, l) >= OVERLAP) || null;
    const ftpFor = a => { const l = logFor(a); return l?.ftpFrom === 'fahrt' ? l.ftp : num(defaults.ftp) ?? null; };
    const cache = rebuild ? {} : old?.fit || {};
    const fit = {};
    let fitRead = 0, n = 0;
    for (const f of zwiftDataDir ? fitFiles(zwiftDataDir) : []) {
        const name = path.basename(f.file);
        if (IN_PROGRESS.test(name) && now - f.mtime <= SESSION_GAP) continue;   // Fahrt läuft noch
        let size = null;
        try { size = fs.statSync(f.file).size; } catch { continue; }
        const c = cache[name];
        if (c && c.mtime === f.mtime && c.size === size && (!c.a || c.ftp === ftpFor(c.a))) { fit[name] = c; continue; }
        let parsed = null;
        try { parsed = readFit(fs.readFileSync(f.file)); } catch { /* kaputte oder leere Datei */ }
        fitRead++;
        const a = fitSummary(parsed);
        const ok = a && a.time >= MIN_TIME && a.dist >= MIN_DIST;
        const ftp = ok ? ftpFor(a) : null;
        fit[name] = {mtime: f.mtime, size, ftp, a: ok ? {...a, zones: fitZones(parsed, ftp)} : null};
        if (++n % yieldEvery === 0) await tick();
    }
    const list = merge(fit, log, defaults);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const txt = JSON.stringify({v: ACTIVITY_VERSION, log, fit, list});
    let before = null;
    try { before = fs.readFileSync(file, 'utf8'); } catch { /* neu */ }
    if (before !== txt) { fs.writeFileSync(file + '.tmp', txt); fs.renameSync(file + '.tmp', file); }
    return {count: list.length, fitRead};
}

// FIT-Fahrten und Mitschrift-Sitzungen zu einer Liste: zwei FIT-Dateien derselben Fahrt (Zwifts Kopie der
// laufenden Fahrt): die längere; Mitschrift nur ohne passende FIT-Datei
function merge(fit, log, defaults) {
    const fits = [];
    for (const [name, e] of Object.entries(fit).sort((a, b) => (a[1].a?.start ?? 0) - (b[1].a?.start ?? 0))) {
        if (!e.a) continue;
        const a = {id: 'fit:' + name, ...e.a};
        const twin = fits.find(x => overlap(x, a) >= OVERLAP);
        if (twin) { if (a.dist > twin.dist) Object.assign(twin, a); continue; }
        fits.push(a);
    }
    const out = [];
    for (const a of fits) {
        const l = log.find(x => overlap(a, x) >= OVERLAP);
        const ftp = l?.ftpFrom === 'fahrt' ? l.ftp : num(defaults.ftp) ?? null;
        out.push({id: a.id, start: a.start, end: a.end, time: a.time, dist: a.dist, ascent: a.ascent, world: l?.world ?? a.world ?? null,
            zones: a.zones, source: 'fit', ftp, kg: l?.kg ?? num(defaults.kg) ?? null});
    }
    for (const l of log) {
        if (fits.some(a => overlap(a, l) >= OVERLAP)) continue;
        out.push({id: l.id, start: l.start, end: l.end, time: l.time, dist: l.dist, ascent: l.ascent, world: l.world, zones: l.zones, source: 'log', ftp: l.ftp, kg: l.kg});
    }
    return out.sort((a, b) => a.start - b.start);
}

// Runden (Archivsätze) den Aktivitäten zuordnen: Runde beginnt in [start, end] der Aktivität (1 min Spielraum).
// Liefert {inside: Map(Aktivität -> Runden), orphans: Runden ohne Aktivität}
const TOL = 60 * 1000;
export function assignLaps(acts, laps) {
    const inside = new Map(acts.map(a => [a, []])), orphans = [];
    for (const r of laps) {
        const a = acts.find(x => r.start >= x.start - TOL && r.start <= x.end + TOL);
        if (a) inside.get(a).push(r); else orphans.push(r);
    }
    return {inside, orphans};
}

// Beginn der Woche (Montag 0:00 Ortszeit) und Montag der Folgewoche (über den Kalender, wegen der Zeitumstellung)
const weekStart = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime(); };
const nextWeek = ms => { const d = new Date(ms); d.setDate(d.getDate() + 7); return d.getTime(); };

// Gesamtzahlen für /api/daten: aus den Aktivitäten, dazu Runden ohne Aktivität (Fahrt gerade erst beendet).
// weeks: km je Woche der letzten n Wochen (Montag, Ortszeit), älteste zuerst, die aktuelle zuletzt.
export function activityTotals(acts, laps, now = Date.now(), n = 8) {
    const {orphans} = assignLaps(acts, laps);
    const all = [...acts, ...orphans];
    const t = {time: 0, dist: 0, ascent: 0, zones: [0, 0, 0, 0, 0, 0], rides: all.length, first: null};
    for (const a of all) {
        t.time += a.time || 0; t.dist += a.dist || 0; t.ascent += a.ascent || 0;
        if (Array.isArray(a.zones)) a.zones.forEach((s, i) => { if (i < 6) t.zones[i] += s || 0; });
        if (t.first == null || a.start < t.first) t.first = a.start;
    }
    for (const k of ['time', 'dist', 'ascent']) t[k] = Math.round(t[k]);
    t.zones = t.zones.map(Math.round);
    const starts = [];
    let w = weekStart(now);
    for (let i = 0; i < n - 1; i++) { const d = new Date(w); d.setDate(d.getDate() - 7); w = d.getTime(); }
    for (let i = 0; i < n; i++, w = nextWeek(w)) starts.push(w);
    const km = starts.map(() => 0);
    for (const a of all) {
        const i = starts.indexOf(weekStart(a.start));
        if (i >= 0) km[i] += (a.dist || 0) / 1000;
    }
    return {totals: t, weeks: starts.map((start, i) => ({start, km: round(km[i], 1)}))};
}
