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

export const ACTIVITY_VERSION = 3;   // 2: Anteile auf zählbaren Routen (on); 3: Zwift-Video-Fahrten (VIDEO_WORLD) statt „Red Rock“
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
    [8, -10.45, -10.32, 165.74, 165.86],    // Crit City (Insel Tinakula; Grenzen laut zwift-data, nur Events)
    [9, -10.98, -10.55, 165.55, 166.05],    // Makuri Islands
    [10, -21.90, -21.55, 166.00, 166.35],   // France
    [11, 48.80, 48.93, 2.20, 2.42],         // Paris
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

// Zwift-Video-Routen (echte Strecken auf Video) speichern in der FIT-Datei die echten Koordinaten der Strecke,
// etwa Arches National Park in Utah oder den Du-Toitskloof-Pass in Südafrika. Eine Fahrt, deren Position
// außerhalb aller Welten liegt, gilt darum als Video-Fahrt (eigener Eintrag im Weltfilter der Datenseite).
// Ein früheres Rechteck „Red Rock“ bei Moab beruhte nur auf einer solchen Fahrt und ist entfernt.
export const VIDEO_WORLD = -1;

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
        if (world == null && r.lat != null) world = worldAt(r.lat, r.lon) ?? (Number.isFinite(r.lat) && Number.isFinite(r.lon) ? VIDEO_WORLD : null);
    }
    return {start: recs[0].t, end: recs.at(-1).t, time: Math.round(time), dist: round(dist), ascent: round(ascent(alts)), world};
}
const fitZones = (fit, ftp) => zonesOf((fit?.records || []).map(r => [r.t, r.power ?? 0]), ftp);

// Mitschrift-Sitzungen als Aktivitäten. add(row) in Dateireihenfolge, done(now) liefert die Liste.
// Eine neue Aktivität beginnt, wenn Zwifts Zähler (distance, time) zurückspringen. Eine Pause über 10 min
// allein trennt nicht (Zwift-Aktivität mit Pause, ZIDEKICK neu gestartet): nach der Pause nur, wenn die
// Zähler zurückspringen, die Welt (courseId) wechselt oder es keine Zähler gibt. Zeilen mit altem
// Messzeitpunkt (Zwift liefert manchmal einen früheren Stand erneut) zählen nicht. Die letzte Aktivität
// ist offen, solange ihre letzte Zeile keine 10 min alt ist.
// share (routeShares in attempts.mjs): Zuwachs dieser Zeile auf einer zählbaren Route; summiert je Gruppe in on.
export function logCollector() {
    const out = [];
    let cur = null, prevT = null, prevTime = null, gap = false;
    const close = () => { cur = null; };
    return {
        add(row, share) {
            if (!row || row.replay) return;
            const time = timeOf(row);
            if (!Number.isFinite(time)) return;
            const t = Number.isFinite(row.t) ? row.t : time;
            if (prevT != null && (t - prevT > SESSION_GAP || time - prevTime > SESSION_GAP)) gap = true;
            prevT = t; prevTime = time;
            const s = row.state;
            if (!s || (cur && time <= cur.last)) return;
            const d = num(s.distance), tm = num(s.time), course = num(s.courseId);
            if (cur && ((d != null && cur.d != null && d < cur.d - BACK) || (tm != null && cur.tm != null && tm < cur.tm - 5))) close();
            if (cur && gap && ((d == null && tm == null) || (course != null && cur.course != null && course !== cur.course))) close();
            gap = false;
            if (!cur) { cur = {first: time, last: time, t0: tm, d: null, tm: null, climb: null, power: [], ftp: null, kg: null, courses: new Map(), lastT: t, on: {}}; out.push(cur); }
            if (share?.g) { const o = cur.on[share.g] ||= {d: 0, t: 0, a: 0}; o.d += share.d || 0; o.t += share.t || 0; o.a += share.a || 0; }
            cur.last = time; cur.lastT = t;
            if (d != null) cur.d = d;
            if (tm != null) cur.tm = tm;
            const c = num(s.climbing);
            if (c != null && (cur.climb == null || c > cur.climb)) cur.climb = c;
            const p = num(s.power);
            if (p != null) cur.power.push([time, p]);
            if (num(row.athlete?.ftp) > 0) cur.ftp = row.athlete.ftp;
            if (num(row.athlete?.kg) > 0) cur.kg = row.athlete.kg;
            if (course != null) { cur.courses.set(course, (cur.courses.get(course) || 0) + 1); cur.course = course; }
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
                    ftp, kg: s.kg ?? num(defaults.kg) ?? null, ftpFrom: s.ftp ? 'fahrt' : ftp ? 'vorgabe' : null, on: roundOn(s.on)});
            }
            return acts.filter(a => a.time >= MIN_TIME && a.dist >= MIN_DIST);
        },
    };
}

// Anteile auf Routen gerundet (Strecke, Höhenmeter auf 1 m, Zeit auf 1 s); Gruppen ohne Strecke entfallen
function roundOn(on, f = {}) {
    const out = {};
    for (const [g, o] of Object.entries(on || {})) {
        const d = round((o.d || 0) * (f.d ?? 1));
        if (d > 0) out[g] = {d, t: round((o.t || 0) * (f.t ?? 1)), a: round((o.a || 0) * (f.a ?? 1))};
    }
    return out;
}
// Summe der Anteile zweier Teile derselben Aktivität
function addOn(x, y) {
    if (!x || !y) return x || y || null;
    const out = {};
    for (const g of new Set([...Object.keys(x), ...Object.keys(y)])) {
        const a = x[g] || {}, b = y[g] || {};
        out[g] = {d: (a.d || 0) + (b.d || 0), t: (a.t || 0) + (b.t || 0), a: (a.a || 0) + (b.a || 0)};
    }
    return out;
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
    const log = joinLog(readFrom == null ? old?.log || [] : [...keep, ...logActs]);
    // FTP, Gewicht und Welt einer FIT-Fahrt aus der überlappenden Mitschrift, sonst Vorgabe
    const logFor = a => log.find(l => overlap(a, l) >= OVERLAP) || null;
    const ftpFor = a => { const l = logFor(a); return l?.ftpFrom === 'fahrt' ? l.ftp : num(defaults.ftp) ?? null; };
    // FIT-Dateien: Ordner fehlt oder ist nicht lesbar: Zwischenspeicher unverändert (nichts geht verloren).
    // Sonst bleiben auch Fahrten gelöschter oder unlesbarer Dateien erhalten (Geschichte wie im Runden-Archiv);
    // rebuild rechnet nur die vorhandenen Dateien neu.
    const cache = old?.fit || {};
    const files = zwiftDataDir ? fitFiles(zwiftDataDir) : null;
    const fit = files ? {} : {...cache};
    let fitRead = 0, n = 0;
    for (const f of files || []) {
        const name = path.basename(f.file);
        const c = cache[name];
        if (IN_PROGRESS.test(name) && now - f.mtime <= SESSION_GAP) continue;   // Fahrt läuft noch
        let size = null;
        try { size = fs.statSync(f.file).size; } catch { continue; }
        if (!rebuild && c && c.mtime === f.mtime && c.size === size && (!c.a || c.ftp === ftpFor(c.a))) { fit[name] = c; continue; }
        let parsed = null;
        try { parsed = readFit(fs.readFileSync(f.file)); } catch { /* kaputte oder leere Datei */ }
        fitRead++;
        const a = fitSummary(parsed);
        const ok = a && a.time >= MIN_TIME && a.dist >= MIN_DIST;
        const ftp = ok ? ftpFor(a) : null;
        fit[name] = !parsed && c?.a ? c : {mtime: f.mtime, size, ftp, a: ok ? {...a, zones: fitZones(parsed, ftp)} : null};
        if (++n % yieldEvery === 0) await tick();
    }
    if (files) for (const [name, c] of Object.entries(cache)) if (!(name in fit) && c?.a) fit[name] = c;   // Datei weg: Fahrt bleibt
    const list = merge(fit, log, defaults);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const txt = JSON.stringify({v: ACTIVITY_VERSION, log, fit, list});
    let before = null;
    try { before = fs.readFileSync(file, 'utf8'); } catch { /* neu */ }
    if (before !== txt) { fs.writeFileSync(file + '.tmp', txt); fs.renameSync(file + '.tmp', file); }
    return {count: list.length, fitRead};
}

// Mitschrift-Aktivitäten, die sich zeitlich überschneiden, sind dieselbe Zwift-Aktivität (in zwei Läufen
// gelesen, z. B. nach einem Neustart von ZIDEKICK mitten in der Fahrt): zusammenführen. Zeit, Strecke und
// Höhenmeter vom Teil mit den höheren Zählern (Zwift zählt ab Fahrtbeginn), Zonen und Anteile auf Routen beider Teile addiert.
function joinLog(list) {
    const out = [];
    for (const a of [...list].sort((x, y) => x.start - y.start)) {
        const p = out.at(-1);
        if (!p || a.start >= p.end) { out.push({...a}); continue; }
        const base = a.dist > p.dist ? a : p;
        const zones = p.zones && a.zones ? p.zones.map((z, i) => z + (a.zones[i] || 0)) : p.zones || a.zones;
        out[out.length - 1] = {...base, id: p.id, start: Math.min(p.start, a.start), end: Math.max(p.end, a.end), from: p.from, zones, on: addOn(p.on, a.on)};
    }
    return out;
}

// FIT-Fahrten und Mitschrift-Sitzungen zu einer Liste: zwei FIT-Dateien derselben Fahrt (Zwifts Kopie der
// laufenden Fahrt): die längere; Mitschrift nur ohne passende FIT-Datei.
// on (Anteile auf zählbaren Routen) kommt immer aus der Mitschrift; bei FIT-Fahrten je Wert im Verhältnis
// FIT zu Mitschrift skaliert (FIT-Strecke hat Vorrang), ohne Mitschrift null (alles „ohne Route“).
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
        const f = k => (l?.[k] > 0 ? (a[k] || 0) / l[k] : 1);
        out.push({id: a.id, start: a.start, end: a.end, time: a.time, dist: a.dist, ascent: a.ascent, world: a.world === VIDEO_WORLD ? VIDEO_WORLD : l?.world ?? a.world ?? null,   // Video: Zwifts courseId dazu ist unbekannt
            zones: a.zones, source: 'fit', ftp, kg: l?.kg ?? num(defaults.kg) ?? null, on: l?.on ? roundOn(l.on, {d: f('dist'), t: f('time'), a: f('ascent')}) : null});
    }
    for (const l of log) {
        if (fits.some(a => overlap(a, l) >= OVERLAP)) continue;
        out.push({id: l.id, start: l.start, end: l.end, time: l.time, dist: l.dist, ascent: l.ascent, world: l.world, zones: l.zones, source: 'log', ftp: l.ftp, kg: l.kg, on: l.on ? roundOn(l.on) : null});
    }
    return out.sort((a, b) => a.start - b.start);
}

// Runden (Archivsätze) den Aktivitäten zuordnen: die Aktivität mit der größten zeitlichen Überdeckung der
// Runde [start, start + time]; ohne Überdeckung eine, in der die Runde beginnt (1 min Spielraum).
// Gleiche Regel wie assign() in public/uebersicht.js. Liefert {inside: Map(Aktivität -> Runden), orphans}
const TOL = 60 * 1000;
export function lapActivity(acts, r) {
    const end = r.start + (r.time || 0) * 1000;
    let best = null, bo = 0;
    for (const x of acts) {
        const o = Math.min(end, x.end) - Math.max(r.start, x.start);
        if (o > bo) { bo = o; best = x; }
    }
    return best || acts.find(x => r.start >= x.start - TOL && r.start <= x.end + TOL) || null;
}
export function assignLaps(acts, laps) {
    const inside = new Map(acts.map(a => [a, []])), orphans = [];
    for (const r of laps) {
        const a = lapActivity(acts, r);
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
