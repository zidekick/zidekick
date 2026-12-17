// Prüft das Fahrtenarchiv (fahrten/ im Datenordner) aus Mitschrift und FIT-Dateien. Aufruf: node test/archiv.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checker} from './replay.mjs';
import {encodeFit} from './fitencode.mjs';
import {updateArchive, listRecords, readRecord, routeVersions, ARCHIVE_VERSION} from '../src/archive.mjs';

const {check, abort, report} = checker('Archiv');
const MIN = 60000, STEP = 2000;
const L = 200000;            // Runde 2 km (cm)
const N = 120;               // Zeilen je Runde: 240 s, also 30 km/h
const OWN = [{id: 'aa11', name: 'Quick', world: 1, sport: 'ride', loop: true, distance: 200000, waypoints: [{road: 1, rt: 0.1}]}];
const DEF = {ftp: 250, kg: 75};

// Erfundene Zeilen im Format von fahrt.jsonl; Uhr und Zähler laufen über alle Aufrufe weiter.
let clock = 0, odo = 0, climb = 0;
const startAt = t => { clock = t; odo = 0; climb = 0; };
function rows(route, laps, {gap = STEP, approach = 0, extra = () => ({}), noClimb = false} = {}) {
    const out = [];
    clock += gap - STEP;
    let prevPos = null;
    const add = (track, i) => {
        clock += STEP;
        if (track.phase === 'lap') { odo += prevPos == null ? 0 : (track.lapPos - prevPos + (track.lapPos < prevPos ? L : 0)) / 100; prevPos = track.lapPos; }
        else odo += 16;
        climb += i % 10 === 0 ? 1 : 0;
        const row = {t: clock, ms: 100, route, state: {measuredAt: clock - 500, distance: Math.round(odo), speed: 30, power: 200, heartrate: 140,
            cadence: 85, altitude: 1000 + (i % 20) * 50, climbing: noClimb ? null : climb, x: 0, z: 0, roadId: 1, routeId: 1, portal: false, forward: true},
            track, prog: null, offers: [], auto: null, zt: [], ...extra(clock - 500)};
        out.push(row);
    };
    for (let i = 0; i < approach; i++) add({onRoute: true, phase: 'approach', lap: 1, lapPos: L * 0.7 + i * 1600, L, L0: 0, finished: false}, i);
    const last = Math.round(laps * N);
    for (let i = 0; i <= last; i++) {
        const p = i / N;
        add({onRoute: true, phase: 'lap', lap: Math.floor(p) + 1, lapPos: (p % 1) * L, L, L0: 0, finished: false}, i);
    }
    return out;
}
const jsonl = r => r.map(x => JSON.stringify(x) + '\n').join('');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zk-archiv-'));
// Runden-Archivdateien (ohne stand.json und aktivitaeten.json)
const recFiles = dir => { try { return fs.readdirSync(path.join(dir, 'fahrten')).filter(f => /^[0-9a-f]{12}\.json$/.test(f) || (f.endsWith('.json') && !['stand.json', 'aktivitaeten.json'].includes(f))).sort(); } catch { return []; } };
const snapshot = dir => Object.fromEntries(recFiles(dir).map(f => [f, fs.readFileSync(path.join(dir, 'fahrten', f), 'utf8')]));
const near = (a, b, tol) => a != null && Math.abs(a - b) <= tol;
// Zwift schreibt die FIT-Datei am Ende der Fahrt: Änderungszeit wie dann (ms)
const touch = (file, t) => fs.utimesSync(file, t / 1000, t / 1000);
const dirs = [];

try {
    // --- Sitzung 1 (vor 2 Tagen): Anfahrt, dann 2 Runden Quick; FIT-Datei deckt alles ab ---
    const data = tmp(), zw = tmp(); dirs.push(data, zw);
    const T0 = Date.now() - 2 * 24 * 60 * MIN;
    startAt(T0);
    const s1 = rows('Quick', 2, {approach: 20});
    fs.writeFileSync(path.join(data, 'fahrt.jsonl'), jsonl(s1));
    // FIT: Sekundenwerte 210 W, einmal 900 W (Spitze, die die 2-s-Mitschrift nicht hat)
    const fitStart = s1[0].state.measuredAt - 5000, fitEnd = s1.at(-1).state.measuredAt + 5000, recs = [];
    for (let t = Math.ceil(fitStart / 1000) * 1000, k = 0; t <= fitEnd; t += 1000, k++)
        recs.push({t, power: k === 100 ? 900 : 210, hr: 150, cad: 90, speed: 30, dist: k * 30 / 3.6, alt: 100 + (k % 40) * 0.5});
    fs.mkdirSync(path.join(zw, 'Activities'));
    fs.writeFileSync(path.join(zw, 'Activities', 'eins.fit'), encodeFit({start: fitStart, records: recs}));
    touch(path.join(zw, 'Activities', 'eins.fit'), fitEnd + MIN);
    // FIT einer anderen Uhrzeit (keine Überlappung): darf nie gewählt werden
    fs.writeFileSync(path.join(zw, 'Activities', 'anders.fit'), encodeFit({start: T0 - 5 * 60 * MIN,
        records: Array.from({length: 600}, (_, k) => ({t: T0 - 5 * 60 * MIN + k * 1000, power: 999}))}));

    let res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: OWN, defaults: DEF});
    check(res.added === 2, 'zwei Runden: 2 neue Fahrten', JSON.stringify(res));
    check(recFiles(data).length === 2, 'zwei Archivdateien', recFiles(data).join());
    check(recFiles(data).every(f => /^[0-9a-f]{12}\.json$/.test(f)), 'Dateinamen aus sha1(key), 12 Zeichen', recFiles(data).join());
    let list = listRecords(data);
    const r1 = readRecord(data, list[0]?.id);
    check(list.length === 2 && list[0].start < list[1].start, 'listRecords: 2 Fahrten, nach Start geordnet');
    check(list.every(r => !('km' in r) && !('q' in r)), 'listRecords ohne km und q');
    check(r1?.v === ARCHIVE_VERSION && ARCHIVE_VERSION === 1, 'Version 1 in der Datei');
    check(r1?.source === 'fit', 'Quelle FIT', r1?.source);
    check(r1?.stats?.maxW === 900, 'Max. Watt aus den FIT-Sekunden', String(r1?.stats?.maxW));
    check(near(r1?.avg?.w, 210, 5), 'Ø Watt aus FIT', String(r1?.avg?.w));
    check(r1?.group === 'own' && r1?.routeKey === 'own:aa11' && r1?.name === 'Quick' && r1?.lap === 1 && r1?.laps === 2, 'Kopfdaten aus dem Versuch', JSON.stringify({g: r1?.group, k: r1?.routeKey, lap: r1?.lap, laps: r1?.laps}));
    check(r1?.ftp === 250 && r1?.kg === 75 && r1?.ftpFrom === 'vorgabe', 'ohne athlete: FTP/Gewicht aus der Vorgabe', JSON.stringify({ftp: r1?.ftp, kg: r1?.kg, from: r1?.ftpFrom}));
    check(near(r1?.time, 240, 2), 'Zeit 240 s ab Startlinie', String(r1?.time));
    check(r1?.dist === 2000, 'Strecke = Rundenlänge 2000 m', String(r1?.dist));
    check(r1?.km?.length === 2, 'km-Liste: 2 Einträge', String(r1?.km?.length));
    check(near(r1?.km?.[0]?.t, 120, 4), 'km[0].t ab Startlinie (ohne Anfahrt)', String(r1?.km?.[0]?.t));
    check(near(r1?.km?.[1]?.t, 240, 4), 'km[1].t = Zeit bis km 2 (laufend)', String(r1?.km?.[1]?.t));
    check(near(r1?.km?.[0]?.w, 210, 15) && near(r1?.km?.[0]?.v, 30, 1) && r1?.km?.[0]?.h === 150 && r1?.km?.[0]?.c === 90, 'km-Mittel aus FIT', JSON.stringify(r1?.km?.[0]));
    check(r1?.q?.length === 8, 'q: je 250 m (8 Einträge)', String(r1?.q?.length));
    check(Array.isArray(r1?.zones) && r1.zones.length === 6 && near(r1.zones.reduce((a, b) => a + b, 0), 240, 3), 'Zonen: 6 Werte, Summe = Zeit', JSON.stringify(r1?.zones));
    check(r1?.zones?.[2] > 200, 'Zonen nach FTP 250 (210 W = Z3)', JSON.stringify(r1?.zones));
    check(!('zones' in (r1?.stats || {})), 'stats ohne zones');
    check(near(r1?.ascent, 12, 1), 'Höhenmeter aus state.climbing (Ende − Start)', String(r1?.ascent));
    check(near(r1?.stats?.if, (r1?.stats?.np ?? 0) / 250, 0.001), 'IF = NP / FTP', String(r1?.stats?.if));
    check(Array.isArray(r1?.segs) && r1.segs.length === 0, 'ohne Wertungen: segs leer');
    const stand = JSON.parse(fs.readFileSync(path.join(data, 'fahrten', 'stand.json'), 'utf8'));
    check(stand.version === ARCHIVE_VERSION && stand.offset === fs.statSync(path.join(data, 'fahrt.jsonl')).size, 'stand.json: abgeschlossene Sitzung, Offset am Dateiende', JSON.stringify(stand));

    // --- zweiter Aufruf ohne neue Zeilen: nichts Neues, Dateien unverändert ---
    const before = snapshot(data);
    const mtimes = recFiles(data).map(f => fs.statSync(path.join(data, 'fahrten', f)).mtimeMs);
    res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: OWN, defaults: DEF});
    check(res.added === 0, 'zweiter Aufruf: 0 neu', JSON.stringify(res));
    check(JSON.stringify(snapshot(data)) === JSON.stringify(before), 'Dateien unverändert');
    check(recFiles(data).map(f => fs.statSync(path.join(data, 'fahrten', f)).mtimeMs).join() === mtimes.join(), 'Dateien nicht neu geschrieben');

    // --- neue Sitzung angehängt (1 h später): mit athlete, Gang und Wertung; FIT deckt sie nicht ab ---
    let segStart = null;
    const s2 = rows('Quick', 1, {gap: 60 * MIN, extra: t => {
        const x = {athlete: {ftp: 300, kg: 70}, gear: 11, ownId: 'aa11'};
        if (segStart == null) segStart = t;
        if (t === segStart + 60000) x.seg = [{t, name: 'Sprint', phase: 'start'}];
        if (t === segStart + 120000) x.seg = [{t, name: 'Sprint', phase: 'finish', seconds: 60, watts: 250}];
        // „NEW PR!“ kam erst nach dieser Zeile: Nachtrag desselben Ziels (gleicher Zeitpunkt) mit pr
        if (t === segStart + 122000) x.seg = [{t: t - 2000, name: 'Sprint', phase: 'finish', seconds: 60, watts: 250, pr: true}];
        return x;
    }});
    fs.appendFileSync(path.join(data, 'fahrt.jsonl'), jsonl(s2));
    res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: OWN, defaults: DEF});
    check(res.added === 1, 'angehängte Sitzung: nur 1 neue Fahrt', JSON.stringify(res));
    check(recFiles(data).length === 3, 'jetzt 3 Dateien', String(recFiles(data).length));
    for (const [f, txt] of Object.entries(before)) check(fs.readFileSync(path.join(data, 'fahrten', f), 'utf8') === txt, 'alte Fahrt unverändert: ' + f);
    list = listRecords(data);
    const r3 = readRecord(data, list[2]?.id);
    check(r3?.source === 'mitschrift', 'FIT einer anderen Zeit: Quelle Mitschrift', r3?.source);
    check(r3?.routeKey === 'own:aa11', 'neue Zeilen mit ownId: eigene Route', r3?.routeKey);
    check(r3?.stats?.maxW === 200 && near(r3?.avg?.w, 200, 1), 'Werte aus der Mitschrift', JSON.stringify({max: r3?.stats?.maxW, avg: r3?.avg}));
    check(r3?.avg?.h === 140 && r3?.avg?.c === 85 && near(r3?.avg?.v, 30, 0.5), 'Ø Puls, Kadenz, Tempo aus der Mitschrift', JSON.stringify(r3?.avg));
    check(r3?.ftp === 300 && r3?.kg === 70 && r3?.ftpFrom === 'fahrt', 'athlete der Fahrt: FTP 300, 70 kg, aus der Fahrt', JSON.stringify({ftp: r3?.ftp, kg: r3?.kg, from: r3?.ftpFrom}));
    check(r3?.km?.[0]?.g === 11, 'Gang je km', JSON.stringify(r3?.km?.[0]));
    const sg = r3?.segs?.[0];
    check(r3?.segs?.length === 1 && sg.name === 'Sprint' && sg.seconds === 60 && sg.watts === 250 && sg.pr === true, 'Wertung übernommen', JSON.stringify(r3?.segs));
    check(near(sg?.at, 500, 40) && near(sg?.len, 500, 40), 'Lage der Wertung ab Versuchsstart (m)', JSON.stringify(sg));

    // --- Neuaufbau mit anderer Vorgabe: gleiche Dateien, Vorgabe nur für Fahrten ohne eigene Werte ---
    res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: OWN, defaults: {ftp: 280, kg: 80}, rebuild: true});
    check(res.added === 0 && recFiles(data).length === 3, 'Neuaufbau: keine Doppelten', JSON.stringify(res) + ' ' + recFiles(data).length);
    list = listRecords(data);
    check(list[0]?.ftp === 280 && list[0]?.kg === 80 && list[0]?.ftpFrom === 'vorgabe', 'Neuaufbau: neue Vorgabe', JSON.stringify(list[0] && {ftp: list[0].ftp, kg: list[0].kg}));
    check(list[2]?.ftp === 300 && list[2]?.ftpFrom === 'fahrt', 'Neuaufbau: Werte der Fahrt bleiben');

    // --- andere ARCHIVE_VERSION im Stand: alles neu bauen ---
    fs.unlinkSync(path.join(data, 'fahrten', recFiles(data)[0]));
    fs.writeFileSync(path.join(data, 'fahrten', 'stand.json'), JSON.stringify({version: 0, offset: fs.statSync(path.join(data, 'fahrt.jsonl')).size}));
    res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: OWN, defaults: DEF});
    check(res.added === 1 && recFiles(data).length === 3, 'alte Archivversion: neu gebaut', JSON.stringify(res));

    // --- halb geschriebene letzte Zeile: kein Abbruch ---
    fs.appendFileSync(path.join(data, 'fahrt.jsonl'), '{"t":12,"route":"Qu');
    res = await updateArchive({dataDir: data, zwiftDataDir: zw, ownRoutes: OWN, defaults: DEF});
    check(res.added === 0, 'halbe Zeile am Ende: kein Abbruch', JSON.stringify(res));

    // --- ohne FIT-Ordner und ohne FTP: Mitschrift, keine Zonen ---
    const d2 = tmp(); dirs.push(d2);
    startAt(T0);
    fs.writeFileSync(path.join(d2, 'fahrt.jsonl'), jsonl(rows('Quick', 1, {noClimb: true})));
    res = await updateArchive({dataDir: d2, zwiftDataDir: path.join(d2, 'gibtsnicht'), ownRoutes: OWN, defaults: {}});
    const n1 = readRecord(d2, listRecords(d2)[0]?.id);
    check(res.added === 1 && n1?.source === 'mitschrift', 'ohne FIT-Datei: Quelle Mitschrift', JSON.stringify(res));
    check(n1?.stats?.maxW === 200 && near(n1?.time, 240, 2), 'Mitschrift-Werte', JSON.stringify({max: n1?.stats?.maxW, time: n1?.time}));
    check(n1?.ftp === null && n1?.zones === null && n1?.stats?.if === null, 'ohne FTP: zones und IF null', JSON.stringify({ftp: n1?.ftp, z: n1?.zones, if: n1?.stats?.if}));
    check(near(n1?.ascent, 57, 2), 'ohne climbing: Höhenmeter aus altitude', String(n1?.ascent));
    check(n1?.km?.[0]?.g === undefined, 'ohne Gang: kein g', JSON.stringify(n1?.km?.[0]));
    check(readRecord(d2, '../stand') === null && readRecord(d2, 'abcdefabcdef') === null, 'readRecord: ungültige/fehlende Kennung → null');

    // --- fahrt.jsonl ersetzt (kleiner als der Merker): neu einlesen statt für immer stehen zu bleiben ---
    startAt(T0 + 5 * 60 * MIN);
    fs.writeFileSync(path.join(d2, 'fahrt.jsonl'), jsonl(rows('Quick', 0.995)));   // 119 statt 121 Zeilen
    check(fs.statSync(path.join(d2, 'fahrt.jsonl')).size < JSON.parse(fs.readFileSync(path.join(d2, 'fahrten', 'stand.json'), 'utf8')).offset,
        'Testaufbau: neue Datei kleiner als Merker');
    res = await updateArchive({dataDir: d2, zwiftDataDir: path.join(d2, 'gibtsnicht'), ownRoutes: OWN, defaults: {}});
    check(res.added === 1, 'ersetzte fahrt.jsonl: neue Fahrt archiviert', JSON.stringify(res));

    // --- Teilrunde (Mitschrift beginnt bei 50 % der Runde): Werte nur über den gefahrenen Teil, km und q nach
    // Lage in der Runde (fehlender erster km leer), Welt aus Zwifts courseId ---
    {
        const d = tmp(); dirs.push(d);
        startAt(T0);
        const rr = rows('Quick', 1).slice(N / 2).map(x => ({...x, state: {...x.state, courseId: 6}}));
        fs.writeFileSync(path.join(d, 'fahrt.jsonl'), jsonl(rr));
        res = await updateArchive({dataDir: d, zwiftDataDir: path.join(d, 'gibtsnicht'), ownRoutes: OWN, defaults: DEF});
        const t = readRecord(d, listRecords(d)[0]?.id);
        check(res.added === 1 && t?.partial === 0.5 && t?.from === 1000, 'Teilrunde ab 50 %: partial 0.5, from 1000 m', JSON.stringify({res, p: t?.partial, f: t?.from}));
        check(t?.dist === 1000 && near(t?.time, 120, 2), 'Teilrunde: Strecke und Zeit nur des gefahrenen Teils', JSON.stringify({d: t?.dist, t: t?.time}));
        check(t?.km?.length === 2 && t.km[0].v === null && t.km[0].w === null && t.km[0].t === null, 'Teilrunde: km 1 fehlt (leer)', JSON.stringify(t?.km?.[0]));
        check(near(t?.km?.[1]?.w, 200, 1) && near(t?.km?.[1]?.t, 120, 2), 'Teilrunde: km 2 mit Werten', JSON.stringify(t?.km?.[1]));
        check(t?.q?.length === 8 && t.q.slice(0, 4).every(x => x.w === null) && t.q.slice(4).every(x => x.w === 200), 'Teilrunde: q je 250 m nach Lage in der Runde', JSON.stringify(t?.q));
        check(t?.world === 1, 'Welt aus courseId 6 → 1', String(t?.world));
        check(r1?.world === null && !('partial' in (r1 || {})) && !('from' in (r1 || {})), 'volle Runde ohne courseId: world null, ohne partial/from', JSON.stringify({w: r1?.world, p: r1?.partial}));
    }

    // --- FIT deckt nur einen Teil ab: 50 % → Mitschrift; 85 % → FIT, Lücke aus der Mitschrift ---
    const partial = async (share, garbage = false, late = MIN) => {
        const d = tmp(), z = tmp(); dirs.push(d, z);
        startAt(T0);
        const rr = rows('Quick', 1);
        fs.writeFileSync(path.join(d, 'fahrt.jsonl'), jsonl(rr));
        fs.mkdirSync(path.join(z, 'Activities'));
        const s = rr[0].state.measuredAt, e = rr.at(-1).state.measuredAt, recs = [];
        for (let t = Math.ceil(s / 1000) * 1000, k = 0; t <= s + (e - s) * share; t += 1000, k++)
            recs.push({t, power: 210, hr: 150, cad: 90, speed: 30, dist: 1000 + k * 30 / 3.6, alt: 100});
        fs.writeFileSync(path.join(z, 'Activities', 'teil.fit'), encodeFit({start: s, records: recs}));
        touch(path.join(z, 'Activities', 'teil.fit'), e + late);
        if (garbage) fs.writeFileSync(path.join(z, 'Activities', 'kaputt.fit'), Buffer.from('das ist keine FIT-Datei, nur Müll'));
        const out = await updateArchive({dataDir: d, zwiftDataDir: z, ownRoutes: OWN, defaults: DEF});
        return {out, rec: readRecord(d, listRecords(d)[0]?.id)};
    };
    let p = await partial(0.5);
    check(p.rec?.source === 'mitschrift', 'FIT deckt 50 %: Quelle Mitschrift', p.rec?.source);
    p = await partial(0.85);
    check(p.rec?.source === 'fit', 'FIT deckt 85 %: Quelle FIT', p.rec?.source);
    check(p.rec?.q?.every(x => x.w >= 199), 'keine Null-Delle in der Lücke (q)', JSON.stringify(p.rec?.q));
    check(p.rec?.q?.at(-1)?.w === 200, 'letzte 250 m: Watt aus der Mitschrift', JSON.stringify(p.rec?.q?.at(-1)));
    check(near(p.rec?.avg?.w, 0.85 * 210 + 0.15 * 200, 1.5), 'Ø Watt aus FIT und Mitschrift', String(p.rec?.avg?.w));
    check(p.rec?.km?.[1]?.h > 140 && p.rec?.km?.[1]?.h < 150 && p.rec?.km?.[1]?.c > 85 && near(p.rec?.km?.[1]?.v, 30, 0.5), 'km 2: Puls/Kadenz/Tempo in der Lücke aus der Mitschrift', JSON.stringify(p.rec?.km?.[1]));
    check(p.rec?.dist === 2000 && near(p.rec?.km?.[0]?.t, 120, 4) && near(p.rec?.km?.[1]?.t, 240, 2), 'Strecke läuft in der Lücke weiter', JSON.stringify(p.rec?.km));
    // FIT-Datei erst über 24 h nach dem Versuch geschrieben: gehört nicht dazu (wird nicht gelesen)
    p = await partial(1, false, 25 * 60 * MIN);
    check(p.rec?.source === 'mitschrift', 'FIT 25 h nach dem Versuch geschrieben: Quelle Mitschrift', p.rec?.source);
    p = await partial(1, false, 23 * 60 * MIN);
    check(p.rec?.source === 'fit', 'FIT 23 h nach dem Versuch geschrieben: Quelle FIT', p.rec?.source);
    // kaputte FIT-Datei im Ordner: kein Abbruch, die gute wird trotzdem genommen bzw. Mitschrift
    p = await partial(0.85, true);
    check(p.out?.added === 1 && p.rec?.source === 'fit', 'kaputte FIT-Datei daneben: kein Abbruch', JSON.stringify(p.out) + ' ' + p.rec?.source);
    p = await partial(0, true);
    check(p.out?.added === 1 && p.rec?.source === 'mitschrift', 'nur kaputte FIT-Datei: Quelle Mitschrift', JSON.stringify(p.out) + ' ' + p.rec?.source);

    // --- laufende Sitzung: Offset bleibt am Sitzungsbeginn, Neuverarbeitung überschreibt ---
    const d3 = tmp(); dirs.push(d3);
    const f3 = path.join(d3, 'fahrt.jsonl');
    startAt(Date.now() - 13 * MIN);
    const z = rows('Flat Route', 1);                     // Zwift-Route: zählt, solange keine eigene Route folgt
    const q = rows('Quick', 1.5, {gap: STEP});
    fs.writeFileSync(f3, jsonl([...z, ...q]));
    res = await updateArchive({dataDir: d3, zwiftDataDir: zw, ownRoutes: OWN, defaults: DEF});
    let names = listRecords(d3).map(r => `${r.name}:${r.lap}/${r.laps}`);
    check(res.added === 1 && names.join() === 'Quick:1/1', 'laufende Sitzung: Quick Runde 1 (Flat Route = Einstiegsroute)', JSON.stringify(res) + ' ' + names.join());
    let st = JSON.parse(fs.readFileSync(path.join(d3, 'fahrten', 'stand.json'), 'utf8'));
    check(st.offset === 0, 'laufende Sitzung: Offset am Sitzungsbeginn', JSON.stringify(st));
    // Rest der Runde 2 anhängen (Fortsetzung derselben Sitzung)
    const more = rows('Quick', 0.5).slice(1).map(x => ({...x, track: {...x.track, lapPos: x.track.lapPos + L / 2, lap: 2}}));
    more.at(-1).track.lapPos = 0;   // über die Startlinie
    more.at(-1).track.lap = 3;
    fs.appendFileSync(f3, jsonl(more));
    res = await updateArchive({dataDir: d3, zwiftDataDir: zw, ownRoutes: OWN, defaults: DEF});
    names = listRecords(d3).map(r => `${r.name}:${r.lap}/${r.laps}`);
    check(res.added === 1 && names.join() === 'Quick:1/2,Quick:2/2', 'Fortsetzung: Runde 2 neu, Runde 1 überschrieben (laps 2)', JSON.stringify(res) + ' ' + names.join());
    check(recFiles(d3).length === 2, 'keine Doppelten', recFiles(d3).join());

    // Zwift-Route in laufender Sitzung archiviert, dann folgt eine eigene Route: Zwift-Fahrt fällt weg
    const d4 = tmp(); dirs.push(d4);
    const f4 = path.join(d4, 'fahrt.jsonl');
    startAt(Date.now() - 9 * MIN);
    fs.writeFileSync(f4, jsonl(rows('Flat Route', 1)));
    res = await updateArchive({dataDir: d4, zwiftDataDir: zw, ownRoutes: OWN, defaults: DEF});
    check(res.added === 1 && listRecords(d4)[0]?.group === 'zwift', 'Zwift-Route allein: archiviert', JSON.stringify(res));
    fs.appendFileSync(f4, jsonl(rows('Quick', 1)));
    res = await updateArchive({dataDir: d4, zwiftDataDir: zw, ownRoutes: OWN, defaults: DEF});
    names = listRecords(d4).map(r => `${r.group}:${r.name}`);
    check(names.join() === 'own:Quick', 'eigene Route folgt: Zwift-Fahrt entfernt', names.join());

    // --- Mitschrift gekürzt oder fehlt: nur Sätze ab der ersten gelesenen Zeile dürfen wegfallen ---
    const d5 = tmp(); dirs.push(d5);
    const f5 = path.join(d5, 'fahrt.jsonl'), none = path.join(d5, 'gibtsnicht');
    startAt(T0);
    const a5 = rows('Quick', 1), b5 = rows('Quick', 1, {gap: 60 * MIN});
    fs.writeFileSync(f5, jsonl([...a5, ...b5]));
    res = await updateArchive({dataDir: d5, zwiftDataDir: none, ownRoutes: OWN, defaults: DEF});
    check(res.added === 2 && recFiles(d5).length === 2, 'gekürzt, Aufbau: 2 Fahrten', JSON.stringify(res));
    // vorn gekürzt (alte Sitzung weg), von der zweiten nur die halbe Runde: erste bleibt, zweite entfällt
    fs.writeFileSync(f5, jsonl(b5.slice(0, N / 2)));
    res = await updateArchive({dataDir: d5, zwiftDataDir: none, ownRoutes: OWN, defaults: DEF});
    list = listRecords(d5);
    check(list.length === 1 && list[0].start === a5[0].state.measuredAt, 'gekürzte Mitschrift: Fahrt vor der ersten Zeile bleibt, spätere entfällt', JSON.stringify(list.map(r => r.start)) + ' ' + a5[0].state.measuredAt);
    // Mitschrift fehlt ganz: nichts löschen
    fs.unlinkSync(f5);
    res = await updateArchive({dataDir: d5, zwiftDataDir: none, ownRoutes: OWN, defaults: DEF});
    check(recFiles(d5).length === 1, 'fehlende Mitschrift: Archiv bleibt', recFiles(d5).join());

    // --- Versionen einer eigenen Route: Altfahrten (L…) zählen zur aktuellen Version, wenn die Rundenlänge passt ---
    {
        const FP = 'abcdef1234';
        const ride = (version, dist, start, nearly = false) => ({id: 'x' + start, version, dist, start, nearly});
        // alte Runde (L52000) und neue Runde mit Fingerabdruck derselben Route: beide vergleichbar
        let rides = [ride('L52000', 52000, 1), ride(FP, 52010, 2)];
        let v = routeVersions(rides, FP);
        check(v.current === FP && rides.every(r => r.version === v.current), 'alte und neue Runde gleicher Länge: beide aktuelle Version', JSON.stringify({v, r: rides.map(r => r.version)}));
        check(v.versions.length === 1 && v.versions[0] === FP, 'alte und neue Runde: eine Version', JSON.stringify(v.versions));
        // France one 47 km (alt) gegen 52 km (neu): bleibt frühere Version
        rides = [ride('L47000', 47000, 1), ride('L52000', 52000, 2), ride(FP, 52000, 3)];
        v = routeVersions(rides, FP);
        check(rides[0].version !== v.current && rides[1].version === v.current && rides[2].version === v.current, '47 km alt bleibt frühere Version, 52 km alt zählt', rides.map(r => r.version).join(' '));
        check(v.versions.length === 2, '47 km und 52 km: zwei Versionen', JSON.stringify(v.versions));
        // zwei Altfahrten 0,3 % auseinander, die auf dem 1-%-Raster verschieden gerundet sind: eine Version
        const a = 'L' + Math.round(1.01 ** 1000), b = 'L' + Math.round(1.01 ** 1001);
        rides = [ride(a, 1.01 ** 1000.5 * 100 * 0.999, 1), ride(b, 1.01 ** 1000.5 * 100 * 1.002, 2)];
        v = routeVersions(rides, null);
        check(rides[0].version === rides[1].version && v.versions.length === 1 && v.current === rides[1].version, 'Altfahrten 0,3 % auseinander: eine Version', JSON.stringify({v, r: rides.map(r => r.version)}));
        // ohne Fingerabdruck der Route: aktuelle Version = die der neuesten Fahrt (wie bisher)
        rides = [ride('L47000', 47000, 1), ride('L52000', 52000, 2)];
        v = routeVersions(rides, null);
        check(v.current === 'L52000' && v.versions.length === 2, 'ohne Fingerabdruck: neueste Fahrt', JSON.stringify(v));
        // Teilrunde (Strecke nur ein Teil der Runde): Länge aus der Version, gehört zur aktuellen Version
        rides = [{...ride('L52000', 49000, 1), partial: 0.06}, ride(FP, 52000, 2)];
        v = routeVersions(rides, FP);
        check(rides[0].version === FP && v.versions.length === 1, 'Teilrunde einer Altfahrt: Länge aus der Version, aktuelle Version', JSON.stringify({v, r: rides.map(r => r.version)}));
        // Fingerabdruck der Route heute noch nicht gefahren: neueste Fahrt
        rides = [ride('L52000', 52000, 1), ride(FP, 52000, 2)];
        v = routeVersions(rides, 'ffffffffff');
        check(v.current === FP && rides[0].version === FP, 'Route seither geändert: neueste Fahrt, Altfahrt gleicher Länge dazu', JSON.stringify({v, r: rides.map(r => r.version)}));
    }
} catch (e) {
    abort(e);
} finally {
    for (const d of dirs) fs.rmSync(d, {recursive: true, force: true});
}
report();
