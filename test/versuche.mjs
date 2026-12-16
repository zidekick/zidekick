// Prüft das Erkennen der Versuche (volle Runden) aus der Mitschrift fahrt.jsonl. Aufruf: node test/versuche.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checker} from './replay.mjs';
import {readRows, findAttempts} from '../src/attempts.mjs';

const {check, abort, report} = checker('Versuche');
const MIN = 60000;
const OWN = [
    {id: 'aa11', name: 'Quick', world: 1, sport: 'ride', loop: true, distance: 1000000, waypoints: [{road: 1, rt: 0.1}]},
    {id: 'bb22', name: '40k Watopia', world: 1, sport: 'ride', loop: true, distance: 4000000, waypoints: [{road: 2, rt: 0.2}]},
    {id: 'cc33', name: 'Cruising', world: 1, sport: 'ride', loop: true, distance: 7500000, waypoints: [{road: 3, rt: 0.3}]},
    {id: 'dd44', name: 'Lightning', world: 1, sport: 'ride', loop: true, distance: 518286, waypoints: [{road: 4, rt: 0.4}]},
    {id: 'ee55', name: 'France one', world: 10, sport: 'ride', loop: true, distance: 5200000, waypoints: [{road: 5, rt: 0.5}]},
];

// Erfundene Zeilen im Format von fahrt.jsonl: alle 2 s eine Zeile, N Zeilen je Runde.
// laps darf gebrochen sein (0.92 = bis 92 % der ersten Runde). Die Uhr läuft über alle Aufrufe weiter;
// gap ist die Pause vor dem ersten Punkt.
const N = 1000, STEP = 2000;
let clock = 0, odo = 0;   // Uhr (ms) und Zwifts Streckenzähler state.distance (m)
const startAt = t => { clock = t; odo = 0; };
function rows(route, laps, {L = 1000000, gap = STEP, approach = 0, portal = null, forward = true, loop = true, ownVersion, ownId, replay} = {}) {
    const out = [];
    clock += gap - STEP;
    let prevPos = null;
    const add = (track) => {
        clock += STEP;
        if (track.phase === 'lap') { odo += prevPos == null ? 0 : (track.lapPos - prevPos + (track.lapPos < prevPos ? L : 0)) / 100; prevPos = track.lapPos; }
        else odo += 10;
        const row = {t: clock, ms: 100, route, state: {measuredAt: clock - 500, distance: Math.round(odo), speed: 30000000, power: 200, heartrate: 140,
            cadence: 85, altitude: 0, climbing: 0, x: 0, z: 0, roadId: portal ?? 1, routeId: 1, portal: portal != null, forward},
            track, prog: null, offers: [], auto: null, zt: []};
        if (ownVersion) row.ownVersion = ownVersion;
        if (ownId) row.ownId = ownId;
        if (replay) row.replay = true;
        out.push(row);
    };
    for (let i = 0; i < approach; i++)
        add({onRoute: true, phase: 'approach', lap: 1, lapPos: L * 0.7 + i * 100, L, L0: 0, finished: false});
    const last = Math.round(laps * N);
    for (let i = 0; i <= last; i++) {
        const p = i / N;
        const lap = loop ? Math.floor(p) + 1 : 1;
        const lapPos = loop ? (p % 1) * L : Math.min(p, 1) * L;
        add({onRoute: true, phase: 'lap', lap, lapPos, L, L0: 0, finished: !loop && p >= 1});
    }
    return out;
}
const T0 = new Date(2026, 10, 20, 9, 0, 0).getTime();
const find = r => findAttempts(r, {ownRoutes: OWN});
const brief = list => list.map(a => `${a.group}:${a.name}:${a.lap}/${a.laps}${a.nearly ? '~' : ''}`).join(', ');

try {
    // Sitzungen und Runden
    startAt(T0);
    let r = [...rows('Quick', 2), ...rows('Quick', 1, {gap: 11 * MIN})];
    let a = find(r);
    check(a.length === 3, 'zwei Sitzungen: 3 Versuche', brief(a));
    check(a[0]?.lap === 1 && a[1]?.lap === 2 && a[0]?.laps === 2 && a[1]?.laps === 2, 'Runden 1 und 2 von 2', brief(a));
    check(a[2]?.lap === 1 && a[2]?.laps === 1, 'neue Sitzung beginnt bei Runde 1', brief(a));
    check(a[0]?.group === 'own' && a[0]?.routeKey === 'own:aa11' && a[0]?.name === 'Quick', 'eigene Route mit Kennung', JSON.stringify(a[0]));
    check(a[0]?.key === `own:aa11|${a[0]?.start}` && a[1]?.key === `own:aa11|${a[1]?.start}`, 'key aus routeKey und start (ohne Rundennummer)', a[0]?.key);
    check(a[0]?.firstRow === 0 && a[0]?.lastRow === N && a[1]?.firstRow === N, 'Zeilenbereiche', `${a[0]?.firstRow}-${a[0]?.lastRow}, ${a[1]?.firstRow}`);
    check(a[0]?.end === a[1]?.start, 'Runde 2 beginnt, wo Runde 1 endet', `${a[0]?.end} / ${a[1]?.start}`);
    check(a[0]?.start === r[0].state.measuredAt, 'Zeit aus measuredAt', `${a[0]?.start} / ${r[0].state.measuredAt}`);
    check(a[2]?.start === r[2 * N + 1].state.measuredAt, 'Start der zweiten Sitzung', `${a[2]?.start}`);

    // Pause unter 10 min trennt nicht
    startAt(T0);
    r = [...rows('Quick', 0.5), ...rows('Quick', 0.5, {gap: 9 * MIN}).slice(1).map(x => ({...x, track: {...x.track, lapPos: x.track.lapPos + 500000}}))];
    a = find(r);
    check(a.length === 1, 'Pause 9 min: ein Versuch', brief(a));

    // Anfahrt zählt nicht
    startAt(T0);
    r = rows('Quick', 1, {approach: 50});
    a = find(r);
    check(a.length === 1 && a[0].firstRow === 50 && a[0].start === r[50].state.measuredAt, 'Start bei lapPos 0, nicht bei der Anfahrt', JSON.stringify(a[0]));

    // Runde begonnen, ohne dass der Start mitgeschrieben ist (ZIDEKICK mitten in der Runde gestartet):
    // ab höchstens 50 % der Runde bis ins Ziel zählt sie als Teilrunde (partial = Anteil beim Beginn)
    startAt(T0);
    r = rows('Quick', 2).slice(N * 0.6);
    a = find(r);
    check(a.length === 1 && a[0].lap === 1 && a[0].laps === 1 && !('partial' in a[0]), 'Beginn bei 60 %: erste Runde zählt nicht', brief(a));
    startAt(T0);
    r = rows('Quick', 2).slice(N * 0.06);
    a = find(r);
    check(a.length === 2 && a[0].partial === 0.06 && a[0].lap === 1 && a[0].laps === 2, 'Beginn bei 6 %: Teilrunde mit partial 0.06 als Runde 1', brief(a) + ' ' + a[0]?.partial);
    check(a[0]?.firstRow === 0 && a[0]?.lastRow === N - N * 0.06 && !a[0]?.nearly, 'Teilrunde: Zeilen ab dem Beginn bis zur Startlinie', `${a[0]?.firstRow}-${a[0]?.lastRow}`);
    check(a[1] && !('partial' in a[1]) && a[1].lap === 2, 'Runde danach: volle Runde ohne partial', JSON.stringify(a[1] && {lap: a[1].lap, partial: a[1].partial}));
    startAt(T0);
    a = find(rows('Quick', 1).slice(N / 2));
    check(a.length === 1 && a[0].partial === 0.5, 'Beginn bei 50 %: Teilrunde', brief(a) + ' ' + a[0]?.partial);
    startAt(T0);
    a = find(rows('Quick', 0.9).slice(N * 0.06));
    check(a.length === 0, 'Beginn bei 6 %, nicht bis ins Ziel: kein Versuch', brief(a));
    startAt(T0);
    a = find([...rows('40k Watopia', 0.92).slice(N * 0.06), ...rows('Quick', 1)]);
    check(a.length === 1 && a[0].name === 'Quick', 'Teilrunde bis 92 % vor eigener Route: kein Versuch (nie fast vollständig)', brief(a));
    startAt(T0);
    a = find(rows('Flat Route', 1).slice(N * 0.1));
    check(a.length === 1 && a[0].group === 'zwift' && a[0].partial === 0.1, 'Zwift-Route: Teilrunde ab 10 %', brief(a) + ' ' + a[0]?.partial);
    startAt(T0);
    a = find([...rows('The Classic', 1).slice(N * 0.1), ...rows('Cruising', 1)]);
    check(a.length === 1 && a[0].name === 'Cruising', 'Teilrunde einer Einstiegsroute zählt nicht', brief(a));
    // Keine Teilrunde mitten in der Fahrt: nach über 1 min anderer Route (Abschnitt beginnt bei 28 % von Runde 2),
    // nach Wechsel der Rundenlänge bei 30 %, oder wenn Zwifts Streckenzähler schon weiter ist als die Lage
    startAt(T0);
    r = rows('Quick', 2);
    for (let k = 1100; k < 1280; k++) r[k] = {...r[k], route: 'Kaze Kicker', track: {...r[k].track, lap: 1, lapPos: 980000, L: 1700000}};
    a = find(r);
    check(a.length === 1 && !a.some(x => x.partial), 'Routenmeldung 6 min falsch in Runde 2: keine Teilrunde ab 28 %', brief(a) + ' ' + a.map(x => x.partial));
    startAt(T0);
    r = rows('Quick', 2);
    for (let k = 1100; k < 1280; k++) r[k] = {...r[k], route: 'Kaze Kicker', track: {...r[k].track, lap: 1, lapPos: 980000, L: 1700000}};
    for (let k = 1280; k < r.length; k++) r[k] = {...r[k], state: {...r[k].state, distance: r[k].state.distance - r[1279].state.distance + Math.round(r[k].track.lapPos / 100)}};
    a = find(r);
    check(a.length === 1 && !a.some(x => x.partial), 'zweiter Abschnitt derselben Route in der Sitzung: keine Teilrunde, auch wenn der Zähler passt', brief(a));
    startAt(T0);
    r = rows('Quick', 1).map((x, k) => k >= N * 0.3 ? {...x, track: {...x.track, L: 1050000, lapPos: x.track.lapPos * 1.05}} : x);
    a = find(r);
    check(a.length === 0, 'Rundenlänge wechselt bei 30 %: keine Teilrunde', brief(a) + ' ' + a.map(x => x.partial));
    startAt(T0);
    a = find(rows('Quick', 1).slice(N * 0.2).map(x => ({...x, state: {...x.state, distance: x.state.distance + 5000}})));
    check(a.length === 0, 'Streckenzähler 5 km weiter als die Lage: keine Teilrunde', brief(a));

    startAt(T0);
    a = find(rows('Quick', 1).slice(N * 0.003));
    check(a.length === 1 && a[0].firstRow === 0 && !('partial' in a[0]), 'Beginn innerhalb 300 m nach der Startlinie: volle Runde', brief(a) + ' ' + a[0]?.partial);

    // Abgeschlossen ab 99 %
    startAt(T0);
    a = find(rows('Quick', 0.989));
    check(a.length === 0, '98,9 % ohne Fortsetzung: kein Versuch', brief(a));
    startAt(T0);
    a = find(rows('Quick', 0.99));
    check(a.length === 1 && !a[0].nearly, '99 %: Versuch', brief(a));

    // Fast vollständig
    startAt(T0);
    a = find([...rows('40k Watopia', 0.92), ...rows('Quick', 1)]);
    check(a.length === 2 && a[0].name === '40k Watopia' && a[0].nearly === true && a[1].nearly === false, '92 % und direkt andere eigene Route: fast vollständig', brief(a));
    startAt(T0);
    a = find([...rows('40k Watopia', 0.92), ...rows('Tick Tock', 0.002, {L: 1700000}), ...rows('Quick', 1)]);
    check(a.length === 2 && a[0].nearly === true, '92 %, 10 s Zwift-Route, dann eigene Route: fast vollständig', brief(a));
    startAt(T0);
    a = find([...rows('40k Watopia', 0.92), ...rows('Tick Tock', 0.1, {L: 1700000}), ...rows('Quick', 1)]);
    check(a.length === 1 && a[0].name === 'Quick', '92 %, über 1 min Zwift-Route, dann eigene Route: kein Versuch', brief(a));
    startAt(T0);
    a = find([...rows('40k Watopia', 0.92), ...rows('Quick', 1, {gap: 11 * MIN})]);
    check(a.length === 1 && a[0].name === 'Quick', '92 % und 11 min Pause: kein Versuch', brief(a));
    startAt(T0);
    a = find([...rows('40k Watopia', 0.89), ...rows('Quick', 1)]);
    check(a.length === 1 && a[0].name === 'Quick', '89 %: auch vor eigener Route kein Versuch', brief(a));

    // Einstiegsroute
    startAt(T0);
    a = find([...rows('The Classic', 1), ...rows('Cruising', 1), ...rows('Flat Route', 1)]);
    check(a.length === 1 && a[0].name === 'Cruising', 'Zwift-Route vor und nach eigener Route zählt nicht', brief(a));
    startAt(T0);
    a = find(rows('Flat Route', 1));
    check(a.length === 1 && a[0].group === 'zwift' && a[0].routeKey === 'zwift:Flat Route', 'Zwift-Route allein: Versuch', brief(a));

    // Climb Portal
    startAt(T0);
    const climb = (opts = {}) => rows(undefined, 1, {L: 300000, portal: 10054, loop: false, ...opts});
    a = find(climb());
    check(a.length === 1 && a[0].group === 'portal' && a[0].routeKey === 'portal:10054', 'Portal-Anstieg', brief(a));
    check(a[0]?.name && !/^Climb Portal/.test(a[0].name), 'Portal-Name ohne „Climb Portal“', a[0]?.name);
    startAt(T0);
    a = find(climb().map(x => ({...x, route: 'Climb Portal - Mont Saint-Michel'})));
    check(a.length === 1 && a[0].group === 'portal' && a[0].routeKey === 'portal:10054', 'Portal mit altem Routennamen', brief(a));
    startAt(T0);
    a = find(rows('Climb Portal - Volcano', 1));
    check(a.length === 0, 'Zufahrt „Climb Portal - Volcano“ ohne portal: kein Versuch', brief(a));
    startAt(T0);
    a = find(climb({forward: false}));
    check(a.length === 0, 'Abfahrt: kein Versuch', brief(a));
    startAt(T0);
    a = find(climb({portal: 9999}).map(x => ({...x, route: 'Tempus Fugit'})));
    check(a.length === 1 && a[0].group === 'zwift', 'portal mit Straße unter 10000: kein Portal-Versuch', brief(a));
    startAt(T0);
    a = find([...rows('Makuri IN&OUT', 1), ...rows('Cruising', 1), ...rows('Climb Portal - Volcano', 1), ...climb(), ...climb({forward: false, loop: false})]);
    check(a.length === 2 && a[0].group === 'own' && a[1].group === 'portal', 'Portal in Sitzung mit eigener Route zählt', brief(a));
    startAt(T0);
    a = find(rows(undefined, 0.6, {L: 300000, portal: 10054, loop: false}));
    check(a.length === 0, 'Portal-Anstieg nicht bis oben: kein Versuch', brief(a));
    startAt(T0);
    a = find(climb().slice(N * 0.2));
    check(a.length === 1 && a[0].group === 'portal' && a[0].partial === 0.2, 'Portal-Anstieg ab 20 %: Teilrunde', brief(a) + ' ' + a[0]?.partial);

    // Gleicher Name als eigene Route und Zwift-Route
    startAt(T0);
    a = find(rows('Lightning', 1, {L: 518286}));
    check(a.length === 1 && a[0].group === 'own' && a[0].routeKey === 'own:dd44', 'gleichnamige Zwift-Route: eigene Route geht vor', brief(a));

    // Neue Zeilen (mit athlete) ohne ownId: Zwift-Route, auch wenn eine eigene Route (oder ein Platzhalter
    // einer gelöschten) so heißt; nur alte Zeilen werden über den Namen zugeordnet
    startAt(T0);
    a = find(rows('Lightning', 1, {L: 518286}).map(x => ({...x, athlete: {ftp: null, kg: null}})));
    check(a.length === 1 && a[0].group === 'zwift' && a[0].routeKey === 'zwift:Lightning', 'neue Zeile ohne ownId, Name einer eigenen Route: Zwift-Route', brief(a) + ' ' + a[0]?.routeKey);
    startAt(T0);
    a = findAttempts(rows('Weg damit', 1).map(x => ({...x, athlete: {ftp: 250, kg: 75}})), {ownRoutes: [...OWN, {id: 'zz99', name: 'Weg damit'}]});
    check(a.length === 1 && a[0].group === 'zwift', 'neue Zeile, Name eines Platzhalters (gelöschte Route): Zwift-Route', brief(a));

    // Über Mitternacht
    startAt(new Date(2026, 10, 20, 23, 50, 0).getTime());
    a = find(rows('Quick', 1));
    check(a.length === 1 && new Date(a[0].start).getDate() === 20 && new Date(a[0].end).getDate() === 21, 'Versuch über Mitternacht bleibt einer', brief(a));

    // Fehlortung: ein paar Zeilen mitten in der Runde bei 99,9 % bzw. am Start führen nicht zu einem Versuch
    startAt(T0);
    r = rows('Quick', 0.6);
    for (const k of [300, 301, 302]) r[k] = {...r[k], track: {...r[k].track, lapPos: 999000}};
    for (const k of [400, 401]) r[k] = {...r[k], track: {...r[k].track, lapPos: 100, lap: 2}};
    a = find(r);
    check(a.length === 0, 'Fehlortung täuscht keine volle Runde vor', brief(a));
    startAt(T0);
    r = rows('Quick', 1);
    for (const k of [300, 301]) r[k] = {...r[k], track: {...r[k].track, lapPos: 100}};
    a = find(r);
    check(a.length === 1 && a[0].firstRow === 0, 'Fehlortung an den Start unterbricht die Runde nicht', brief(a));

    // Rundenzähler springt zurück (Neustart der Positionsbestimmung), Lage passt aber weiter
    startAt(T0);
    r = rows('Quick', 2).map((x, k) => k > 1200 ? {...x, track: {...x.track, lap: 1}} : x);
    a = find(r);
    check(a.length === 2 && a[1].lastRow === 2 * N, 'Rundenzähler zurückgesetzt: Lage entscheidet', brief(a));

    // Zwifts Streckenzähler beginnt neu (neue Aktivität) und die Lage springt an den Start: keine volle Runde
    startAt(T0);
    r = rows('Quick', 0.3);
    const base = odo;
    r.push(...rows('Quick', 0.01).map(x => ({...x, state: {...x.state, distance: x.state.distance - base}})));
    a = find(r);
    check(a.length === 0, 'Zähler-Neustart täuscht keine Runde vor', brief(a));

    // Kurzer Einschub einer Nachbarroute (Zwift meldet sie für ein paar Sekunden) trennt die Fahrt nicht
    startAt(T0);
    r = rows('Quick', 2);
    for (const k of [500, 501, 502]) r[k] = {...r[k], route: 'Kaze Kicker', track: {...r[k].track, lap: 1, lapPos: 980000, L: 1700000}};
    a = find(r);
    check(a.length === 2 && a[0].laps === 2, 'Einschub von 6 s: eine Fahrt mit 2 Runden', brief(a));
    startAt(T0);
    r = rows('Quick', 2);
    for (let k = 500; k < 540; k++) r[k] = {...r[k], route: 'Kaze Kicker', track: {...r[k].track, lap: 1, lapPos: 980000, L: 1700000}};
    a = find(r);
    check(a.length === 1 && a[0].lap === 1 && a[0].laps === 1, 'Wechsel für 80 s: Fahrt getrennt, nur Runde 2 vollständig', brief(a));

    // Version: Rundenlänge oder Fingerabdruck
    startAt(T0);
    a = find([...rows('France one', 1, {L: 4700000}), ...rows('France one', 1, {L: 5300000, gap: 60 * MIN}), ...rows('France one', 1, {L: 5310000, gap: 60 * MIN})]);
    check(a.length === 3 && a[0].version !== a[1].version, '47 km gegen 53 km: andere Version', a.map(x => x.version).join(' '));
    check(a[1]?.version === a[2]?.version, '53,0 km und 53,1 km: gleiche Version', a.map(x => x.version).join(' '));
    check(/^L\d+$/.test(a[0]?.version || ''), 'Version aus L', a[0]?.version);
    startAt(T0);
    a = find(rows('France one', 1, {ownVersion: 'abc123'}));
    check(a[0]?.version === 'abc123', 'Version aus ownVersion', a[0]?.version);

    // Kennung der eigenen Route in der Zeile (ownId) geht vor dem Namen
    startAt(T0);
    a = find(rows('Quick alt', 1, {ownId: 'aa11'}));
    check(a.length === 1 && a[0].routeKey === 'own:aa11' && a[0].group === 'own' && a[0].name === 'Quick', 'ownId: umbenannte Route unter ihrer Kennung, aktueller Name', brief(a) + ' ' + a[0]?.routeKey);
    startAt(T0);
    a = find(rows('Lightning', 1, {ownId: 'cc33'}));
    check(a.length === 1 && a[0].routeKey === 'own:cc33' && a[0].name === 'Cruising', 'ownId geht vor gleichnamiger anderer eigener Route', brief(a) + ' ' + a[0]?.routeKey);
    startAt(T0);
    a = find(rows('Weg damit', 1, {ownId: 'zz99'}));
    check(a.length === 1 && a[0].routeKey === 'own:zz99' && a[0].group === 'own' && a[0].name === 'Weg damit', 'ownId einer gelöschten Route: Name aus der Zeile', brief(a) + ' ' + a[0]?.routeKey);
    // frühere Namen (Platzhalter aus dem Archiv) führen zur selben Kennung, Name bleibt der aktuelle
    a = findAttempts(rows('Quick alt', 1, {gap: 60 * MIN}), {ownRoutes: [...OWN, {id: 'aa11', name: 'Quick alt'}]});
    check(a.length === 1 && a[0].routeKey === 'own:aa11' && a[0].name === 'Quick' && a[0].seenAs === 'Quick alt', 'früherer Name: dieselbe Kennung, seenAs', brief(a) + ' ' + a[0]?.seenAs);

    // Nachspielen
    startAt(T0);
    a = find(rows('Quick', 2, {replay: true}));
    check(a.length === 0, 'Zeilen mit replay: keine Versuche', brief(a));

    // readRows: kaputte Zeilen überspringen, Byte-Offsets
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'versuche-'));
    try {
        const file = path.join(dir, 'fahrt.jsonl');
        startAt(T0);
        const some = rows('Quick', 0.004);   // 5 Zeilen
        const lines = some.map(x => JSON.stringify(x));
        const text = lines[0] + '\n' + lines[1] + '\n{"t":kaputt\n' + lines[2] + '\r\n' + lines[3] + '\n' + lines[4] + '\n' + lines[4].slice(0, 40);
        fs.writeFileSync(file, text);
        const got = [];
        for await (const x of readRows(file)) got.push(x);
        check(got.length === 5 && got.every((x, i) => x.row.t === some[i].t), 'readRows: alle heilen Zeilen', got.map(x => x.row.t).join(','));
        const full = Buffer.byteLength(text) - 40;
        check(got[4]?.end === full, 'readRows: Ende vor der halben letzten Zeile', `${got[4]?.end} / ${full}`);
        const from = [];
        for await (const x of readRows(file, got[2].end)) from.push(x);
        check(from.length === 2 && from[0].row.t === some[3].t, 'readRows ab Byte-Offset', from.map(x => x.row.t).join(','));
        fs.appendFileSync(file, lines[4].slice(40) + '\n');
        const more = [];
        for await (const x of readRows(file, full)) more.push(x);
        check(more.length === 1 && more[0].end === full + Buffer.byteLength(lines[4]) + 1, 'readRows: fertig geschriebene Zeile beim nächsten Mal', JSON.stringify(more.map(x => x.end)));
        const none = [];
        for await (const x of readRows(path.join(dir, 'fehlt.jsonl'))) none.push(x);
        check(none.length === 0, 'readRows: fehlende Datei liefert nichts');
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
} catch (e) { abort(e); }
report();
