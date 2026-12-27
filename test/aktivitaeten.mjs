// Prüft die ganzen Zwift-Aktivitäten (src/activities.mjs) aus FIT-Dateien und Mitschrift: Position und Welt,
// FIT schlägt Mitschrift, Mitschrift ohne FIT, Zähler-Rücksprung, Zwischenspeicher, Zonen, Wochen.
// Nur erfundene Testdaten. Aufruf: node test/aktivitaeten.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checker} from './replay.mjs';
import {encodeFit} from './fitencode.mjs';
import {readFit} from '../src/fit.mjs';
import vm from 'node:vm';
import {worldAt, overlap, listActivities, activityTotals, assignLaps, ACTIVITY_VERSION, fitSummary, VIDEO_WORLD} from '../src/activities.mjs';
import {updateArchive, listRecords} from '../src/archive.mjs';

const {check, abort, report} = checker('Aktivitäten');
const MIN = 60000, STEP = 2000;
const near = (a, b, tol) => a != null && Math.abs(a - b) <= tol;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zk-akt-'));
const jsonl = r => r.map(x => JSON.stringify(x) + '\n').join('');
const touch = (file, t) => fs.utimesSync(file, t / 1000, t / 1000);
const dirs = [];

// Zeilen einer Zwift-Aktivität ohne Route (Freeride): Zwifts Zähler ab d0/s0, 10 m/s, alle 2 s eine Zeile
function rideRows(t0, secs, {course = 6, power = 200, d0 = 0, s0 = 0, climbEvery = 20, ftp} = {}) {
    const out = [];
    for (let s = 0; s <= secs; s += 2) {
        const t = t0 + s * 1000;
        out.push({t: t + 500, route: null, state: {measuredAt: t, distance: d0 + s * 10, time: s0 + s, climbing: Math.floor(s / climbEvery), power, speed: 36, courseId: course},
            ...(ftp !== undefined ? {athlete: {ftp, kg: 72}} : {})});
    }
    return out;
}
// FIT-Sekunden ab t0: 10 m/s, Höhe steigt alle 10 s um 1 m, Position fest
const fitRecs = (t0, secs, {power = 200, lat = -11.65, lon = 166.95} = {}) =>
    Array.from({length: secs + 1}, (_, k) => ({t: t0 + k * 1000, power, speed: 36, dist: k * 10, alt: 10 + Math.floor(k / 10), lat, lon}));
const writeFit = (dir, name, t0, recs, mtime) => {
    const f = path.join(dir, 'Activities', name);
    fs.mkdirSync(path.dirname(f), {recursive: true});
    fs.writeFileSync(f, encodeFit({start: t0, records: recs}));
    touch(f, mtime ?? recs.at(-1).t + MIN);
    return f;
};

try {
    // --- FIT: Position (Vorzeichen), Welt aus Rechtecken ---
    {
        const t0 = Date.UTC(2026, 7, 21, 18);
        const fit = readFit(encodeFit({start: t0, records: [{t: t0, lat: -11.6512, lon: 166.9543}, {t: t0 + 1000, lat: 51.5012, lon: -0.1281}, {t: t0 + 2000}]}));
        const [a, b, c] = fit.records;
        check(near(a.lat, -11.6512, 1e-6) && near(a.lon, 166.9543, 1e-6), 'FIT-Position Südhalbkugel (negativ) gelesen', JSON.stringify(a));
        check(near(b.lat, 51.5012, 1e-6) && near(b.lon, -0.1281, 1e-6), 'FIT-Position westliche Länge (negativ) gelesen', JSON.stringify(b));
        check(!('lat' in c) && !('lon' in c), 'ungültige Position (0x7FFFFFFF) ignoriert', JSON.stringify(c));
        check(worldAt(a.lat, a.lon) === 1 && worldAt(b.lat, b.lon) === 3, 'Welt: Watopia 1, London 3');
        check(worldAt(-10.8, 165.82) === 9 && worldAt(-21.72, 166.17) === 10 && worldAt(48.87, 2.31) === 11 && worldAt(40.75, -73.98) === 4
            && worldAt(37.54, -77.44) === 2 && worldAt(53.98, -1.56) === 7 && worldAt(56.62, -4.93) === 13, 'Welt: Makuri, France, Paris, New York, Richmond, Yorkshire, Scotland');
        check(worldAt(-33.7, 19.08) === null && worldAt(0, 0) === null && worldAt(null, 5) === null, 'unbekannte Position: null');
        check(worldAt(38.68, -109.55) === null, 'Moab/Arches ist keine Welt mehr (war eine Zwift-Video-Route, kein „Red Rock“)');
        const rec = (lat, lon) => [0, 1, 2].map(i => ({t: 1e12 + i * 1000, dist: i * 10, speed: 30, lat, lon}));
        check(worldAt(-10.385, 165.80) === 8 && fitSummary({records: rec(-10.385, 165.80)}).world === 8, 'Crit City: eigene Welt 8, nicht Zwift Video');
        check(fitSummary({records: rec(38.68, -109.55)}).world === VIDEO_WORLD && fitSummary({records: rec(-33.7, 19.08)}).world === VIDEO_WORLD,
            'FIT außerhalb aller Welten: Zwift Video (Arches, Du Toitskloof)');
        check(fitSummary({records: rec(-11.64, 166.95)}).world === 1 && fitSummary({records: rec(null, null)}).world === null,
            'FIT in Watopia: 1; ohne Position: unbekannt');
        check(overlap({start: 0, end: 100000}, {start: 50000, end: 300000}) === 0.5 && overlap({start: 0, end: 10}, {start: 20, end: 30}) === 0, 'Überdeckung bezogen auf den kürzeren Zeitraum');
    }

    const data = tmp(), zw = tmp(); dirs.push(data, zw);
    const T = Date.now() - 3 * 24 * 60 * MIN;
    // A: FIT 40 min (Watopia-Position), die Mitschrift beginnt erst nach 10 min (Zähler stehen schon) und nennt Makuri (13 → 9) und FTP 250
    const fitA = writeFit(zw, 'a.fit', T, fitRecs(T, 2400, {power: 200}));
    const logA = rideRows(T + 600 * 1000, 1800, {course: 13, d0: 6000, s0: 600, ftp: 250});
    // B: nur Mitschrift (keine FIT-Datei), 2 h später; Zähler springt nach 15 min zurück: zwei Aktivitäten ohne Pause
    const B = T + 3 * 60 * MIN;
    const logB1 = rideRows(B, 900, {course: 8});
    const logB2 = rideRows(B + 902 * 1000, 600, {course: 8});
    // Zwift liefert einen alten Stand erneut (früherer Messzeitpunkt, kleinerer Zähler): kein Rücksprung
    logB1.splice(200, 0, {...logB1[100], t: logB1[199].t + 100});
    // C: FIT ohne Mitschrift, London, früher (vor der Mitschrift)
    const C = T - 2 * 24 * 60 * MIN;
    writeFit(zw, 'c.fit', C, fitRecs(C, 1200, {power: 180, lat: 51.50, lon: -0.12}));
    // zu kurz (30 s) und kaputt: übersprungen
    writeFit(zw, 'kurz.fit', C - 60 * MIN, fitRecs(C - 60 * MIN, 30));
    fs.writeFileSync(path.join(zw, 'Activities', 'kaputt.fit'), Buffer.from('kein fit'));
    // Zwifts Kopie der laufenden Fahrt, längst abgeschlossen: dieselbe Fahrt wie a.fit, kürzer → zählt nicht doppelt
    writeFit(zw, 'inProgressActivity.fit', T, fitRecs(T, 2000, {power: 200}), T + 2100 * 1000);
    fs.writeFileSync(path.join(data, 'fahrt.jsonl'), jsonl([...logA, ...logB1, ...logB2]));

    let res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: [], defaults: {ftp: 300, kg: 80}});
    let acts = listActivities(data);
    check(res.activities?.count === 4 && acts.length === 4, 'vier Aktivitäten: C (FIT), A (FIT), B1 und B2 (Mitschrift)', JSON.stringify(res) + ' ' + JSON.stringify(acts.map(a => a.id)));
    check(res.activities?.fitRead === 5, 'erster Lauf: alle 5 FIT-Dateien gelesen', JSON.stringify(res.activities));
    const a = acts.find(x => x.id === 'fit:a.fit'), c = acts.find(x => x.id === 'fit:c.fit');
    const logs = acts.filter(x => x.source === 'log');
    check(a?.source === 'fit' && near(a?.dist, 24000, 1) && near(a?.time, 2400, 2), 'FIT schlägt Mitschrift: ganze Fahrt aus der FIT-Datei (auch vor dem Start von ZIDEKICK)', JSON.stringify(a));
    check(a?.world === 9 && a?.ftp === 250 && a?.kg === 72, 'Welt, FTP und Gewicht aus der überlappenden Mitschrift', JSON.stringify(a && {w: a.world, ftp: a.ftp, kg: a.kg}));
    check(near(a?.ascent, 240, 1), 'Höhenmeter aus der FIT-Höhe (Summe der Anstiege)', String(a?.ascent));
    check(Array.isArray(a?.zones) && near(a.zones[2], 2400, 2) && a.zones.reduce((x, y) => x + y, 0) <= 2402, 'Zonen mit FTP der Mitschrift: 200 W bei 250 W = Z3', JSON.stringify(a?.zones));
    check(c?.world === 3 && c?.ftp === 300 && near(c?.zones?.[1], 1200, 2), 'FIT ohne Mitschrift: Welt aus der Position, Zonen mit Vorgabe-FTP (180/300 W = Z2)', JSON.stringify(c));
    check(!acts.some(x => /kurz|kaputt|inProgress/.test(x.id)), 'zu kurze, kaputte und doppelte FIT-Dateien übersprungen', acts.map(x => x.id).join());
    check(logs.length === 2 && logs.every(x => x.world === 4), 'Mitschrift-Sitzungen ohne FIT zählen (Welt aus courseId 8 → 4)', JSON.stringify(logs));
    check(near(logs[0]?.dist, 9000, 1) && logs[0]?.time === 900 && logs[0]?.ascent === 45, 'Mitschrift: Strecke, Zeit, Höhenmeter aus Zwifts Zählern', JSON.stringify(logs[0]));
    check(near(logs[1]?.dist, 6000, 1) && logs[1]?.time === 600 && logs[1]?.start > logs[0]?.end, 'Zähler-Rücksprung trennt Aktivitäten (alter Stand dazwischen nicht)', JSON.stringify(logs[1]));
    check(logs[0]?.ftp === 300 && near(logs[0]?.zones?.[1], 900, 3), 'Mitschrift ohne FTP der Fahrt: Zonen aus state.power mit Vorgabe-FTP', JSON.stringify(logs[0]?.zones));

    // --- Zwischenspeicher: unveränderte Dateien werden nicht neu gelesen ---
    const fileOf = path.join(data, 'fahrten', 'aktivitaeten.json'), m0 = fs.statSync(fileOf).mtimeMs;
    res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: [], defaults: {ftp: 300, kg: 80}});
    check(res.activities?.fitRead === 0 && res.activities?.count === 4, 'zweiter Lauf: keine FIT-Datei neu gelesen', JSON.stringify(res.activities));
    check(fs.statSync(fileOf).mtimeMs === m0, 'zweiter Lauf: aktivitaeten.json nicht neu geschrieben');
    touch(fitA, T + 2400 * 1000 + 2 * MIN);
    res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: [], defaults: {ftp: 300, kg: 80}});
    check(res.activities?.fitRead === 1, 'geänderte Datei (Änderungszeit): nur sie neu gelesen', JSON.stringify(res.activities));

    // --- Neuaufbau mit neuer Vorgabe: Zonen der Fahrten ohne eigene FTP ändern sich ---
    res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: [], defaults: {ftp: 225, kg: 80}, rebuild: true});
    acts = listActivities(data);
    const c2 = acts.find(x => x.id === 'fit:c.fit'), a2 = acts.find(x => x.id === 'fit:a.fit');
    check(res.activities?.fitRead === 5 && c2?.ftp === 225 && near(c2?.zones?.[2], 1200, 2), 'Neuaufbau: alles neu, FTP 225 → 180 W = Z3', JSON.stringify(c2));
    check(a2?.ftp === 250 && near(a2?.zones?.[2], 2400, 2), 'Neuaufbau: FTP der Fahrt bleibt', JSON.stringify(a2 && {ftp: a2.ftp, z: a2.zones}));
    res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: [], defaults: {}, rebuild: true});
    check(listActivities(data).find(x => x.id === 'fit:c.fit')?.zones === null, 'ohne FTP: keine Zonen');

    // --- laufende Fahrt: Sitzung erst nach Ende zählen, Zwifts Datei der laufenden Fahrt nicht lesen ---
    {
        const d = tmp(), z = tmp(); dirs.push(d, z);
        const now = Date.now(), t0 = now - 20 * MIN;
        fs.writeFileSync(path.join(d, 'fahrt.jsonl'), jsonl(rideRows(t0, 1140)));
        writeFit(z, 'inProgressActivity.fit', t0, fitRecs(t0, 1140), now - MIN);
        res = await updateArchive({dataDir: d, zwiftDataDir: z, ownRoutes: [], defaults: {}});
        check(res.activities?.count === 0 && res.activities?.fitRead === 0, 'laufende Fahrt: weder Sitzung noch laufende FIT-Datei', JSON.stringify(res.activities));
        // Fahrt beendet, Zwift hat die FIT-Datei gespeichert: eine Aktivität (FIT)
        const done = Date.now() + 15 * MIN;
        writeFit(z, 'fertig.fit', t0, fitRecs(t0, 1140), now);
        res = await updateArchive({dataDir: d, zwiftDataDir: z, ownRoutes: [], defaults: {}, now: done});
        const l = listActivities(d);
        check(l.length === 1 && l[0].source === 'fit' && l[0].world === 1, 'nach der Fahrt: genau eine Aktivität aus der FIT-Datei', JSON.stringify(l));
    }

    // --- Pause über 10 min in einer Zwift-Aktivität (nur Mitschrift): eine Fahrt, nicht doppelt ---
    {
        const d = tmp(); dirs.push(d);
        const t0 = Date.now() - 5 * 60 * MIN;
        // 36 km / 3600 s: 1800 s fahren, 20 min Pause (Zähler stehen), weiter ab 18 km / 1800 s
        const p1 = rideRows(t0, 1800), p2 = rideRows(t0 + 1800 * 1000 + 20 * MIN, 1800, {d0: 18000, s0: 1800});
        fs.writeFileSync(path.join(d, 'fahrt.jsonl'), jsonl([...p1, ...p2]));
        res = await updateArchive({dataDir: d, zwiftDataDir: null, ownRoutes: [], defaults: {}});
        let l = listActivities(d);
        check(l.length === 1 && near(l[0]?.dist, 36000, 1) && l[0]?.time === 3600, 'Pause über 10 min: eine Aktivität 36 km / 3600 s', JSON.stringify(l.map(a => [a.dist, a.time])));
        // ZIDEKICK mitten in der Fahrt neu gestartet: zweiter Teil kommt in einem späteren Lauf dazu
        const d2 = tmp(); dirs.push(d2);
        fs.writeFileSync(path.join(d2, 'fahrt.jsonl'), jsonl(p1));
        await updateArchive({dataDir: d2, zwiftDataDir: null, ownRoutes: [], defaults: {}, now: p1.at(-1).t + 15 * MIN});
        fs.appendFileSync(path.join(d2, 'fahrt.jsonl'), jsonl(p2));
        await updateArchive({dataDir: d2, zwiftDataDir: null, ownRoutes: [], defaults: {}});
        l = listActivities(d2);
        check(l.length === 1 && near(l[0]?.dist, 36000, 1) && l[0]?.time === 3600, 'Neustart mitten in der Fahrt (späterer Lauf): eine Aktivität 36 km', JSON.stringify(l.map(a => [a.dist, a.time])));
        // echte neue Aktivität nach der Pause (Zähler bei 0): zwei Fahrten
        const d3 = tmp(); dirs.push(d3);
        fs.writeFileSync(path.join(d3, 'fahrt.jsonl'), jsonl([...p1, ...rideRows(t0 + 1800 * 1000 + 20 * MIN, 600)]));
        await updateArchive({dataDir: d3, zwiftDataDir: null, ownRoutes: [], defaults: {}});
        check(listActivities(d3).length === 2, 'nach der Pause neue Zwift-Aktivität (Zähler 0): zwei Fahrten', JSON.stringify(listActivities(d3).map(a => a.dist)));
    }

    // --- Zwift-Ordner fehlt oder Activities nicht lesbar: FIT-Fahrten bleiben; gelöschte FIT-Dateien auch ---
    {
        const d = tmp(), z = tmp(); dirs.push(d, z);
        const t0 = Date.now() - 6 * 24 * 60 * MIN;
        writeFit(z, 'alt1.fit', t0, fitRecs(t0, 1200));
        writeFit(z, 'alt2.fit', t0 + 60 * MIN, fitRecs(t0 + 60 * MIN, 1200));
        await updateArchive({dataDir: d, zwiftDataDir: z, ownRoutes: [], defaults: {ftp: 250}});
        const ids = () => listActivities(d).map(a => a.id).join();
        check(ids() === 'fit:alt1.fit,fit:alt2.fit', 'Ausgang: zwei FIT-Fahrten', ids());
        await updateArchive({dataDir: d, zwiftDataDir: null, ownRoutes: [], defaults: {ftp: 250}});
        check(ids() === 'fit:alt1.fit,fit:alt2.fit', 'kein Zwift-Ordner: FIT-Fahrten bleiben', ids());
        await updateArchive({dataDir: d, zwiftDataDir: path.join(z, 'gibtsnicht'), ownRoutes: [], defaults: {ftp: 250}, rebuild: true});
        check(ids() === 'fit:alt1.fit,fit:alt2.fit', 'Ordner fehlt, Neuaufbau: FIT-Fahrten bleiben', ids());
        res = await updateArchive({dataDir: d, zwiftDataDir: z, ownRoutes: [], defaults: {ftp: 250}});
        check(res.activities?.fitRead === 0, 'Ordner wieder da: Zwischenspeicher erhalten, nichts neu gelesen', JSON.stringify(res.activities));
        fs.rmSync(path.join(z, 'Activities', 'alt1.fit'));
        await updateArchive({dataDir: d, zwiftDataDir: z, ownRoutes: [], defaults: {ftp: 250}});
        check(ids() === 'fit:alt1.fit,fit:alt2.fit', 'gelöschte FIT-Datei: ihre Fahrt bleibt', ids());
        await updateArchive({dataDir: d, zwiftDataDir: z, ownRoutes: [], defaults: {ftp: 200}, rebuild: true});
        check(ids() === 'fit:alt1.fit,fit:alt2.fit', 'gelöschte FIT-Datei, Neuaufbau: Fahrt bleibt', ids());
    }

    // --- Runde am Beginn einer Aktivität kurz nach der vorigen: gehört zur neuen ---
    {
        const A = [{start: 0, end: 600000, time: 600, dist: 5000}, {start: 630000, end: 2400000, time: 1700, dist: 15000}];
        const lap = {start: 630000, time: 900, dist: 8000};
        const {inside} = assignLaps(A, [lap]);
        check(inside.get(A[1]).length === 1 && inside.get(A[0]).length === 0, 'Runde nach größter Überdeckung zugeordnet');
    }

    // --- Anteile auf zählbaren Routen (on) und abgebrochene Runden ---
    // Eine Zwift-Aktivität (Zähler durchgehend, 10 m/s, alle 2 s eine Zeile): Zwift-Route vor der eigenen
    // Route (Einstiegsroute, grau), Anfahrt (grau), 2 volle Runden à 2 km plus halbe dritte (abgebrochen),
    // darin ein Flackern auf eine Nachbarroute, danach „Leaving Route“ (grau).
    {
        const OWNR = [{id: 'r1', name: 'Runde', world: 1, sport: 'ride', loop: true, distance: 200000, waypoints: [{road: 1, rt: 0.1}]}];
        const LAP = 200000;   // cm
        const build = t0 => {
            const out = [];
            let s = 0;
            const row = (route, track, extra = {}) => {
                const t = t0 + s * 1000;
                out.push({t: t + 300, route, state: {measuredAt: t, distance: s * 10, time: s, climbing: Math.floor(s / 10), power: 200, speed: 36, courseId: 6},
                    track, athlete: {ftp: 250, kg: 72}, ...extra});
                s += 2;
            };
            for (let k = 0; k < 60; k++) row('Volcano Flat', {onRoute: true, phase: 'lap', L: 1230000, lapPos: k * 2000});       // 120 s Zwift-Route
            for (let k = 0; k < 50; k++) row('Runde', {onRoute: true, phase: 'approach'}, {ownId: 'r1'});                        // 100 s Anfahrt
            for (let k = 0; k <= 250; k++) {                                                                                     // 2,5 Runden
                const pos = (k * 2000) % LAP;
                const flick = k >= 40 && k < 43;   // 6 s Nachbarroute mitten in Runde 1
                row(flick ? 'Nachbar' : 'Runde', {onRoute: true, phase: 'lap', L: LAP, lapPos: pos, lap: Math.floor(k * 2000 / LAP) + 1}, flick ? {} : {ownId: 'r1'});
            }
            for (let k = 0; k < 50; k++) row('Runde', {onRoute: false, offRoute: true, phase: 'lap', L: LAP, lapPos: 100000}, {ownId: 'r1'});   // 100 s Leaving Route
            return out;
        };
        const d = tmp(); dirs.push(d);
        const t0 = Date.now() - 2 * 24 * 60 * MIN;
        const rows = build(t0);
        fs.writeFileSync(path.join(d, 'fahrt.jsonl'), jsonl(rows));
        fs.writeFileSync(path.join(d, 'eigene-routen.json'), JSON.stringify(OWNR));
        await updateArchive({dataDir: d, zwiftDataDir: null, ownRoutes: OWNR, defaults: {}});
        const [act] = listActivities(d), recs = listRecords(d);
        const total = rows.at(-1).state.distance;
        check(recs.length === 2 && recs.every(r => r.group === 'own' && r.dist === 2000), 'Ausgang: zwei volle Runden der eigenen Route', JSON.stringify(recs.map(r => [r.group, r.dist])));
        check(act && near(act.dist, total, 1) && act.on && typeof act.on === 'object', 'Aktivität mit Anteilen auf Routen (on)', JSON.stringify(act));
        check(near(act?.on?.own?.d, 5000, 25) && near(act?.on?.own?.t, 500, 3), 'on.own: 2,5 Runden (Flackern zählt mit, Anfahrt und Leaving Route nicht)', JSON.stringify(act?.on));
        check(!act?.on?.zwift && !act?.on?.portal, 'Zwift-Route vor der eigenen Route in derselben Sitzung zählt nicht', JSON.stringify(act?.on));
        check(near(act?.on?.own?.a, 50, 2), 'on.own: Höhenmeter aus Zwifts Zähler', JSON.stringify(act?.on?.own));
        const ctx = {};
        vm.runInNewContext(fs.readFileSync(new URL('../public/uebersicht.js', import.meta.url), 'utf8'), ctx);
        const U = ctx.zkUebersicht;
        const [w] = U.weeks(recs, rows.at(-1).t, [act]);
        check(near(w.own.d, 4000, 1) && near(w.ab.own.d, 1000, 25) && near(w.none.d, total - 5000, 25), 'Woche: voll 4 km, abgebrochen ½ Runde, Rest grau', JSON.stringify(w));
        check(near(U.weekSum(w, 'd'), act.dist, 0.5) && near(U.weekSum(w, 't'), act.time, 0.5) && near(U.weekSum(w, 'a'), act.ascent, 0.5),
            'Summe voll + abgebrochen + grau = Aktivität (Strecke, Zeit, Höhenmeter)', JSON.stringify(w));
        // gleiche Fahrt mit FIT-Datei doppelter Strecke: Anteile anteilig auf die FIT-Strecke skaliert
        const d2 = tmp(), z2 = tmp(); dirs.push(d2, z2);
        fs.writeFileSync(path.join(d2, 'fahrt.jsonl'), jsonl(rows));
        writeFit(z2, 'runde.fit', t0, Array.from({length: total / 10 + 1}, (_, k) => ({t: t0 + k * 1000, power: 200, speed: 72, dist: k * 20, alt: 10, lat: -11.65, lon: 166.95})));
        await updateArchive({dataDir: d2, zwiftDataDir: z2, ownRoutes: OWNR, defaults: {}});
        const [f] = listActivities(d2);
        check(f?.source === 'fit' && near(f?.dist, 2 * total, 1) && near(f?.on?.own?.d, 10000, 50), 'FIT-Strecke hat Vorrang: on anteilig skaliert', JSON.stringify(f));
        // alter Zwischenspeicher (Version 1) wird verworfen und neu gebaut
        const file = path.join(d, 'fahrten', 'aktivitaeten.json'), old = JSON.parse(fs.readFileSync(file, 'utf8'));
        check(old.v === ACTIVITY_VERSION && ACTIVITY_VERSION >= 2, 'Version des Aktivitäten-Speichers erhöht', String(old.v));
        fs.writeFileSync(file, JSON.stringify({...old, v: 1, list: old.list.map(({on, ...a}) => a), log: old.log.map(({on, ...a}) => a)}));
        await updateArchive({dataDir: d, zwiftDataDir: null, ownRoutes: OWNR, defaults: {}});
        check(near(listActivities(d)[0]?.on?.own?.d, 5000, 25), 'Speicher der Version 1: neu berechnet, mit on');
    }

    // --- Summen und Wochen für /api/daten: Aktivitäten plus Runden ohne Aktivität ---
    {
        const at = (y, m, dd, h = 12) => new Date(y, m - 1, dd, h).getTime();
        const now = at(2026, 12, 17);
        const A = [{start: at(2026, 12, 15, 9), end: at(2026, 12, 15, 11), time: 7200, dist: 60000, ascent: 400, zones: [100, 200, 300, 0, 0, 0]},
            {start: at(2026, 10, 1), end: at(2026, 10, 1, 13), time: 3600, dist: 30000, ascent: 100, zones: null}];
        const laps = [{start: at(2026, 12, 15, 10), time: 1200, dist: 12000, ascent: 50, zones: [1, 1, 1, 1, 1, 1]},
            {start: at(2026, 12, 16, 18), time: 600, dist: 5000, ascent: 20, zones: [0, 600, 0, 0, 0, 0]}];
        const {inside, orphans} = assignLaps(A, laps);
        check(inside.get(A[0]).length === 1 && orphans.length === 1 && orphans[0] === laps[1], 'Runde in der Aktivität zugeordnet, andere ohne Aktivität');
        const {totals, weeks} = activityTotals(A, laps, now);
        check(totals.rides === 3 && totals.dist === 95000 && totals.time === 11400 && totals.ascent === 520 && totals.first === A[1].start, 'Summen: Aktivitäten plus Runde ohne Aktivität', JSON.stringify(totals));
        check(totals.zones.join() === '100,800,300,0,0,0', 'Zonen: Aktivitäten mit Zonen plus Runde ohne Aktivität', totals.zones.join());
        check(weeks.length === 8 && weeks.at(-1).start === at(2026, 12, 14, 0) && weeks[0].start === at(2026, 10, 26, 0), '8 Wochen ab Montag, aktuelle zuletzt', JSON.stringify(weeks.map(w => new Date(w.start).toDateString())));
        check(weeks.at(-1).km === 65 && weeks.slice(0, -1).every(w => w.km === 0), 'km je Woche (die Oktober-Fahrt liegt davor)', JSON.stringify(weeks));
    }
} catch (e) {
    abort(e);
} finally {
    for (const d of dirs) fs.rmSync(d, {recursive: true, force: true});
}
report();
