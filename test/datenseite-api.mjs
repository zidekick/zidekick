// Prüft die Schnittstellen der Datenseite (/api/daten…): Server im Demo-Modus mit eigenem Datenordner,
// darin eine erfundene Mitschrift; kein Zwift-Ordner, keine Anmeldung. Aufruf: node test/datenseite-api.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {spawn} from 'node:child_process';
import {ROOT, checker} from './replay.mjs';
import {archiveState} from '../src/archive.mjs';
import {routeVersion} from '../src/attempts.mjs';

const {check, abort, report} = checker('Datenseite-Schnittstellen');
const PORT = +(process.env.ZK_TEST_PORT || 8812); // anderer Port per ZK_TEST_PORT, falls 8812 belegt ist
const MIN = 60000, STEP = 2000;
const L = 200000;            // Runde 2 km (cm)
const N = 120;               // Zeilen je Runde: 240 s
const OWN = [{id: 'aa11', name: 'Quick', world: 1, sport: 'ride', loop: true, distance: 200000, waypoints: [{road: 1, rt: 0.1}]},
    {id: 'bb22', name: 'Lightning', world: 1, sport: 'ride', loop: true, distance: 200000, waypoints: [{road: 2, rt: 0.2}]}];

// Erfundene Zeilen im Format von fahrt.jsonl (ohne athlete: FTP/Gewicht kommen aus der Vorgabe)
let clock = 0, odo = 0;
function rows(route, laps) {
    const out = [];
    for (let i = 0; i <= Math.round(laps * N); i++) {
        const p = i / N;
        clock += STEP;
        odo += i ? L / N / 100 : 0;
        out.push({t: clock, ms: 100, route, state: {measuredAt: clock - 500, distance: Math.round(odo), speed: 30, power: 200 + (i % 7) * 20, heartrate: 140,
            cadence: 85, altitude: 1000, climbing: Math.floor(i / 10), x: 0, z: 0, roadId: 1, routeId: 1, portal: false, forward: true, courseId: 8},
            track: {onRoute: true, phase: 'lap', lap: Math.floor(p) + 1, lapPos: (p % 1) * L, L, L0: 0, finished: false}, prog: null, offers: [], auto: null, zt: []});
    }
    return out;
}
const jsonl = r => r.map(x => JSON.stringify(x) + '\n').join('');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-datenseite-'));
clock = Date.now() - 2 * 24 * 60 * MIN;
const s1 = rows('Quick', 2);
clock += 60 * MIN; odo = 0;
// Zwift-Route ab 25 % der Runde (Mitschrift begann mitten in der Runde): Teilrunde
const s2 = rows('Flat Route', 1).slice(N / 4);
clock += 60 * MIN; odo = 0;
const s3 = rows('Lightning', 1);   // alte Zeilen ohne ownId: Zuordnung nur über den Namen
clock += 60 * MIN; odo = 0;
// neue Zeilen derselben Route: mit athlete, Kennung und Fingerabdruck (Version) der Route
const s4 = rows('Lightning', 1).map(x => ({...x, athlete: {ftp: null, kg: null}, ownId: 'bb22', ownVersion: routeVersion(OWN[1].waypoints)}));
// Wertung „Sprint“ auf zwei Routen: Quick 30 s (Runde 1) und 28 s (Runde 2), Lightning (neue Fahrt) 25 s – die Bestzeit gilt routenübergreifend
const seg = (row, seconds) => { row.seg = [{name: 'Sprint', phase: 'finish', t: row.t, seconds, watts: 400}]; };
seg(s1[60], 30); seg(s1[N + 60], 28); seg(s4[60], 25);
fs.writeFileSync(path.join(dataDir, 'fahrt.jsonl'), jsonl([...s1, ...s2, ...s3, ...s4]));
fs.writeFileSync(path.join(dataDir, 'eigene-routen.json'), JSON.stringify(OWN));

// Port belegt (anderer ZIDEKICK läuft schon): abbrechen, statt dessen Archiv und Vorgaben zu verändern
if (await fetch(`http://localhost:${PORT}/api/status`).then(() => true, () => false)) {
    console.error(`Port ${PORT} ist belegt – anderen Server beenden oder ZK_TEST_PORT setzen.`);
    process.exit(1);
}

// Kein Zwift-Ordner (nicht vorhandener Pfad): keine FIT-Dateien, keine Routendaten
const srv = spawn(process.execPath, ['src/server.mjs', '--demo', '--daten', dataDir, '--port', String(PORT), '--https-port', String(PORT + 1),
    '--zwift-daten', path.join(dataDir, 'kein-zwift'), '--ohne-fenster'], {cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe']});
let out = '';
srv.stdout.on('data', d => { out += d; });
srv.stderr.on('data', d => { out += d; });
const base = `http://localhost:${PORT}`;
const get = async p => { const r = await fetch(base + p); return {code: r.status, body: await r.json()}; };
const post = async (p, body) => { const r = await fetch(base + p, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    return {code: r.status, body: await r.json()}; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// /api/daten abfragen, bis keine Archivierung mehr läuft
async function settled() {
    for (let i = 0; i < 150; i++) {
        const r = await get('/api/daten');
        if (r.code === 200 && !r.body.running && !r.body.pending) return r;
        await sleep(200);
    }
    throw new Error('Archivierung endet nicht');
}

// Zustand für die Seite: während einer Fahrt kann ein Lauf nicht beginnen; ein ausstehender Neuaufbau
// (Vorgabe geändert) muss als pending gemeldet werden, sonst hält die Seite ihn für erledigt
{
    const ran = {running: false, again: false, rebuild: false, ran: true};
    check(JSON.stringify(archiveState(ran)) === '{"running":false,"pending":false}', 'Zustand: nichts zu tun', JSON.stringify(archiveState(ran)));
    check(JSON.stringify(archiveState({...ran, rebuild: true})) === '{"running":false,"pending":true}', 'Zustand: Neuaufbau wartet (Fahrt läuft) → pending', JSON.stringify(archiveState({...ran, rebuild: true})));
    check(archiveState({...ran, ran: false}).pending === true, 'Zustand: erster Lauf steht aus → pending');
    check(JSON.stringify(archiveState({...ran, running: true, rebuild: true})) === '{"running":true,"pending":false}', 'Zustand: Lauf im Gang → running, nicht pending');
    check(archiveState({...ran, again: true}).running === true, 'Zustand: Lauf folgt gleich → running');
    check(archiveState({...ran, rebuild: true, ran: false}, false).pending === false, 'Zustand: Archivierung aus → nie pending');
}

// Rechnungen der Übersicht (public/uebersicht.js, ohne Seite): Wochen ab Montag, Summen, Bestwerte ohne Teilrunden
const ctx = {};
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public', 'uebersicht.js'), 'utf8'), ctx);
const U = ctx.zkUebersicht;
{
    const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
    check(U.weekStart(at(2026, 12, 16, 10)) === at(2026, 12, 14, 0), 'Woche: Mittwoch → Montag 0:00');
    check(U.weekStart(at(2026, 12, 20, 23)) === at(2026, 12, 14, 0), 'Woche: Sonntag gehört zur Woche ab Montag davor');
    check(U.weekStart(at(2026, 12, 14, 0)) === at(2026, 12, 14, 0), 'Woche: Montag 0:00 bleibt');
    // Umstellung auf Sommerzeit (29.3.2026) dazwischen, leere Woche 30.3. zählt mit
    const ride = (start, o = {}) => ({id: 'x' + start, routeKey: o.key || 'own:a', group: o.group || 'own', name: o.name || 'A', world: 1, start,
        time: 3600, dist: 30000, ascent: 300, partial: null, nearly: false, avg: {w: 200}, stats: {maxW: 500, maxV: 50, maxH: 170, best: {'5s': 480, '1min': 350, '5min': 260, '20min': 230}},
        zones: [600, 1200, 900, 600, 200, 100], ftp: 250, kg: 75, ...o});
    const R = [ride(at(2026, 3, 24)), ride(at(2026, 4, 7), {group: 'zwift', key: 'zwift:B', name: 'B', ftp: 260}),
        ride(at(2026, 4, 8), {partial: 0.4, dist: 50000, time: 1800, ascent: 100, stats: {maxW: 900, maxV: 80, maxH: 190, best: {'5s': 880, '1min': 500, '5min': 300, '20min': 280}}})];
    const W = U.weeks(R, at(2026, 4, 9));
    check(W.length === 3 && W[0].start === at(2026, 3, 23, 0) && W[1].start === at(2026, 3, 30, 0) && W[2].start === at(2026, 4, 6, 0),
        'Wochen: lückenlos ab Montag, auch über die Zeitumstellung', JSON.stringify(W.map(w => new Date(w.start).toString().slice(0, 21))));
    check(W[1].own.d === 0 && W[2].zwift.d === 30000 && W[2].own.d === 50000 && W[2].own.t === 1800, 'Wochen: leere Woche, Gruppen, Teilrunde zählt mit');
    const tw = U.thisWeek(W);
    check(tw.d === 80000 && tw.t === 5400 && tw.avg === 15000, 'diese Woche und Schnitt der Wochen davor (leere mitgezählt)', JSON.stringify(tw));
    check(U.thisWeek(U.weeks([R[0]], at(2026, 3, 25))).avg === null, 'ohne Vorwoche: kein Schnitt');
    check(U.weeks(R, at(2026, 4, 30)).length === 6, 'Wochen bis zur aktuellen Woche, auch ohne Fahrt darin');
    const t = U.totals(R);
    check(t.time === 9000 && t.dist === 110000 && t.ascent === 700 && t.rides === 3 && t.routes === 2 && t.first === R[0].start, 'Summen mit Teilrunde', JSON.stringify(t));
    const B = U.bests(R);
    check(B.maxW?.value === 900 && B.b5s?.value === 880 && B.maxH?.value === 190 && B.maxV?.value === 80 && B.longest?.value === 50000 && B.b20min?.value === 280,
        'Bestwerte zählen Teilrunden mit', JSON.stringify(Object.fromEntries(Object.entries(B).map(([k, v]) => [k, v.value]))));
    check(B.b20min?.ride.partial === 0.4, 'Bestwert aus einer Teilrunde nennt diese Fahrt');
    const noHr = U.bests(R.map(r => ({...r, stats: {...r.stats, maxH: null}})));
    check(!('maxH' in noHr) && 'maxW' in noHr, 'Wert in keiner Fahrt: Bestwert fehlt');
    const Z = U.zones(R);
    check(Z.total === 3 * 3600 && Z.secs[1] === 3600 && Z.ftp === 250, 'Zonen summiert (Teilrunde mit), FTP der neuesten Fahrt mit FTP', JSON.stringify(Z));
    const top = U.top(R, 6);
    check(top.length === 2 && top[0].routeKey === 'own:a' && top[0].count === 2 && top[0].time === 5400, 'Meistgefahren nach Zeit je Route', JSON.stringify(top));
    check(U.recent(R, 2).map(r => r.start).join() === [R[2].start, R[1].start].join(), 'Zuletzt gefahren: neueste zuerst');
    // Werte gleichzeitig in der Routenansicht: 1 Fahrt alle, 2 Fahrten 2, ab 3 Fahrten 1, mehr nur bei Platz
    check(U.maxMetrics(1, 0) === 5 && U.maxMetrics(2, 0) === 2 && U.maxMetrics(3, 0) === 1 && U.maxMetrics(5, 4) === 1,
        'Werte: 1 Fahrt → 5, 2 → 2, ab 3 → 1', [1, 2, 3, 5].map(n => U.maxMetrics(n, 0)).join());
    check(U.maxMetrics(3, 6) === 2 && U.maxMetrics(2, 8) === 4 && U.maxMetrics(2, 3) === 2, 'Werte: mehr, wenn die Tabelle Platz hat, nie unter der Regel');
    check(U.maxMetrics(1, 40) === 5 && U.maxMetrics(2, 30) === 5 && U.maxMetrics(0, 0) === 5, 'Werte: nie mehr als 5');

    // Mit ganzen Zwift-Aktivitäten: Rest außerhalb der Runden als „ohne Route“, Summe je Woche = Aktivitäten
    const act = (start, o = {}) => ({id: 'fit:' + start, start, end: start + (o.time ?? 7200) * 1000, time: 7200, dist: 70000, ascent: 800, world: 1,
        zones: [1000, 2000, 2000, 1000, 800, 400], source: 'fit', ftp: 270, kg: 75, ...o});
    const A = [act(at(2026, 3, 24, 11)), act(at(2026, 4, 7, 11), {dist: 40000, time: 4000, ascent: 300, zones: null}),
        act(at(2026, 4, 8, 11), {dist: 60000, time: 3000, ascent: 150, world: 4, end: at(2026, 4, 8, 13)}), act(at(2026, 2, 10, 9), {dist: 25000, time: 3600, ascent: 200, world: null, zones: null})];
    const WA = U.weeks(R, at(2026, 4, 9), A);
    check(WA.length === 9 && WA[0].start === at(2026, 2, 9, 0), 'Wochen ab der ersten Aktivität (vor der Mitschrift), leere dazwischen', String(WA.length));
    const wsum = w => U.WGROUPS.reduce((x, g) => x + w[g].d, 0);
    check(U.WGROUPS.join() === 'own,zwift,portal,none' && WA.every(w => 'none' in w), 'Gruppe „none“ (ohne Route) in jeder Woche');
    check(WA[0].none.d === 25000 && WA[0].own.d === 0, 'alte Fahrt ohne Mitschrift: ganz „ohne Route“', JSON.stringify(WA[0]));
    check(WA[6].own.d === 30000 && WA[6].none.d === 40000 && wsum(WA[6]) === 70000, 'Woche mit Runde: Runde in ihrer Gruppe, Rest (Anfahrt usw.) ohne Route', JSON.stringify(WA[6]));
    check(wsum(WA[8]) === 100000 && WA[8].zwift.d === 30000 && WA[8].own.d === 50000 && WA[8].none.d === 20000, 'Summe je Woche = Summe der Aktivitäten', JSON.stringify(WA[8]));
    check(WA[8].none.t === 4000 - 3600 + 0 + Math.max(0, 3000 - 1800) && WA[8].none.a === 0 + 50, 'Zeit und Höhenmeter: Rest je Aktivität, nie negativ', JSON.stringify(WA[8].none));
    const orphan = ride(at(2026, 4, 9, 18), {key: 'own:c', name: 'C'});
    const WO = U.weeks([...R, orphan], at(2026, 4, 9), A);
    check(wsum(WO[8]) === 130000 && WO[8].own.d === 80000, 'Runde ohne Aktivität zählt zusätzlich', JSON.stringify(WO[8]));
    const TA = U.totals([...R, orphan], A);
    check(TA.rides === 5 && TA.onRoutes === 4 && TA.dist === 225000 && TA.time === 7200 + 4000 + 3000 + 3600 + 3600 && TA.first === A[3].start,
        'Summen aus Aktivitäten (plus Runde ohne Aktivität), davon auf erkannten Routen', JSON.stringify(TA));
    const ZA = U.zones(R, A);
    check(ZA.total === 2 * 7200 && ZA.missing === 2 && ZA.ftp === 250, 'Zonen aus Aktivitäten, ohne Zonen nicht mitgezählt (missing), FTP der neuesten Fahrt', JSON.stringify(ZA));
    check(U.thisWeek(WA).d === 100000, 'diese Woche aus den Aktivitäten');
    // Runde am Beginn einer Aktivität, die kurz (30 s) nach der vorigen beginnt: gehört zur neuen (größte Überdeckung)
    {
        const a1 = act(at(2026, 4, 7, 11), {end: at(2026, 4, 7, 11) + 600000}), a2 = act(at(2026, 4, 7, 11) + 630000, {end: at(2026, 4, 7, 13)});
        const lap = ride(at(2026, 4, 7, 11) + 630000, {time: 900});
        const {inside} = U.assign([lap], [a1, a2]);
        check(inside.get(a2).length === 1 && inside.get(a1).length === 0, 'Seite: Runde nach größter Überdeckung zugeordnet');
    }
    // Weltfilter: Climb-Portal-Runden fallen ganz heraus, auch ihr Anteil an der Aktivität (nicht grau „ohne Route“)
    {
        const pa = act(at(2026, 4, 7, 11), {dist: 50000, time: 6000, ascent: 1500, zones: [600, 600, 600, 600, 600, 600]});
        const pl = ride(at(2026, 4, 7, 12), {group: 'portal', key: 'portal:1', dist: 12000, time: 2400, ascent: 1000, zones: [0, 0, 600, 600, 600, 600]});
        const [rest] = U.without([pa], [pl]);
        check(rest && rest.dist === 38000 && rest.time === 3600 && rest.ascent === 500 && rest.zones.join() === '600,600,0,0,0,0' && pa.dist === 50000,
            'without: Portal-Anteil von der Aktivität abgezogen (Kopie, Zonen mit)', JSON.stringify(rest));
        check(U.without([act(at(2026, 4, 7, 11), {dist: 10000})], [ride(at(2026, 4, 7, 12), {group: 'portal', dist: 12000})]).length === 0, 'without: reine Portal-Fahrt fällt ganz heraus');
    }
    // Runden länger als ihre Aktivität (volle Rundenlänge, Zeit mit Stillstand): anteilig gekürzt, Woche = Aktivität
    const WL = U.weeks([ride(at(2026, 4, 7, 12), {dist: 30000, time: 5000}), ride(at(2026, 4, 7, 13), {dist: 30000, time: 1000})], at(2026, 4, 9),
        [act(at(2026, 4, 7, 11), {dist: 58000, time: 5400, ascent: 1000, end: at(2026, 4, 7, 14)})]);
    check(Math.abs(U.weekSum(WL[0], 'd') - 58000) < 1e-6 && WL[0].none.d === 0 && Math.abs(WL[0].own.d - 58000) < 1e-6, 'Runden länger als Aktivität: Strecke gekürzt, Summe = Aktivität', JSON.stringify(WL[0]));
    check(Math.abs(U.weekSum(WL[0], 't') - 5400) < 1e-6 && WL[0].none.a === 400, 'Zeit gekürzt, Höhenmeter-Rest ohne Route', JSON.stringify(WL[0]));
    // Abgebrochene Runden: Strecke auf zählbaren Routen (on) minus volle Runden derselben Gruppe, Rest grau
    {
        const a1 = act(at(2026, 4, 7, 11), {dist: 70000, time: 7200, ascent: 800, end: at(2026, 4, 7, 14),
            on: {own: {d: 45000, t: 4800, a: 500}, zwift: {d: 10000, t: 900, a: 50}, portal: {d: 3000, t: 600, a: 200}}});
        const laps = [ride(at(2026, 4, 7, 12)), ride(at(2026, 4, 7, 13), {group: 'zwift', key: 'zwift:B', dist: 12000, time: 1000, ascent: 80})];
        const [w] = U.weeks(laps, at(2026, 4, 9), [a1]);
        check(U.GROUPS.every(g => w.ab?.[g] && 'd' in w.ab[g]) && U.WGROUPS.join() === 'own,zwift,portal,none', 'Woche: abgebrochene Anteile je Gruppe (ab)', JSON.stringify(w));
        check(w.own.d === 30000 && w.ab.own.d === 15000 && w.ab.own.t === 1200 && w.ab.own.a === 200, 'abgebrochen = on minus volle Runden derselben Gruppe', JSON.stringify(w.ab));
        check(w.zwift.d === 12000 && w.ab.zwift.d === 0 && w.ab.portal.d === 3000, 'nie unter 0; Gruppe ohne volle Runde ganz abgebrochen', JSON.stringify(w.ab));
        check(w.none.d === 70000 - 30000 - 12000 - 15000 - 3000 && U.weekSum(w, 'd') === 70000 && U.weekSum(w, 't') === 7200 && U.weekSum(w, 'a') === 800,
            'grau = Rest; Summe voll + abgebrochen + grau = Aktivität', JSON.stringify(w));
        // on größer als die Aktivität (Rundung, Skalierung): abgebrochen höchstens bis zur Aktivität
        const [w2] = U.weeks([], at(2026, 4, 9), [act(at(2026, 4, 7, 11), {dist: 10000, time: 1000, ascent: 0, on: {own: {d: 12000, t: 1100, a: 5}}})]);
        check(w2.ab.own.d === 10000 && w2.none.d === 0 && w2.ab.own.t === 1000 && w2.ab.own.a === 0, 'abgebrochen nie mehr als die Aktivität', JSON.stringify(w2));
        const [w3] = U.weeks([], at(2026, 4, 9), [act(at(2026, 4, 7, 11), {dist: 10000})]);
        check(w3.none.d === 10000 && U.GROUPS.every(g => w3.ab[g].d === 0), 'ohne on (FIT ohne Mitschrift): alles grau', JSON.stringify(w3));
        // Weltfilter: Portal-Anteil (volle und abgebrochene Runden) fällt heraus, on.portal auch
        const pl = ride(at(2026, 4, 7, 12, 30), {group: 'portal', key: 'portal:1', dist: 2000, time: 300, ascent: 150, zones: null});
        const [rest] = U.without([a1], [pl]);
        check(rest && rest.dist === 67000 && rest.time === 6600 && rest.ascent === 600 && !rest.on.portal && rest.on.own.d === 45000 && a1.on.portal,
            'without: Portal-Anteil inkl. abgebrochener Strecke abgezogen, on.portal entfällt (Kopie)', JSON.stringify(rest));
    }
}

try {
    for (let i = 0; ; i++) {
        try { await fetch(base + '/api/status'); break; } catch {
            if (i > 150) throw new Error('Server startet nicht:\n' + out);
            await sleep(200);
        }
    }
    // Erster Abruf startet die Archivierung (sonst erst 60 s nach dem Start)
    const first = await get('/api/daten');
    check(first.code === 200 && first.body.running === true, 'erster Abruf: Archivierung läuft', JSON.stringify(first.body).slice(0, 200));
    let d = (await settled()).body;
    const quick = d.routes?.find(r => r.routeKey === 'own:aa11');
    const flat = d.routes?.find(r => r.routeKey === 'zwift:Flat Route');
    check(quick?.group === 'own' && quick?.name === 'Quick' && quick?.deleted === false, 'eigene Route Quick in der Liste', JSON.stringify(quick));
    check(quick?.attempts === 2 && quick?.laps === 2 && quick?.nearly === 0, 'Quick: 2 Versuche aus einer Fahrt mit 2 Runden', JSON.stringify(quick));
    check(flat?.group === 'zwift' && flat?.attempts === 1 && flat?.laps === 1, 'Zwift-Route Flat Route: 1 Versuch', JSON.stringify(flat));
    check(flat?.partial === 1 && flat?.partialFrom === 0.25 && quick?.partial === 0, 'Teilrunde gezählt (partial, partialFrom)', JSON.stringify({flat, q: quick?.partial}));
    check(quick?.world === 1 && flat?.world === 4, 'Welt je Route: eigene aus eigene-routen.json, Zwift-Route aus der Fahrt (courseId 8 → 4)', JSON.stringify({q: quick?.world, f: flat?.world}));
    check(d.routes?.every(r => 'world' in r), 'jede Route mit world', JSON.stringify(d.routes?.map(r => r.world)));
    check(d.worlds?.[1] === 'Watopia' && d.worlds?.[4] === 'New York' && Object.keys(d.worlds || {}).length === 2, 'Namen der vorkommenden Welten', JSON.stringify(d.worlds));
    check(d.routes?.length === 3, 'genau drei Routen', String(d.routes?.length));
    check(d.routes?.every(r => !('rides' in r) && !('km' in r)), 'Liste ohne Fahrtwerte');
    // Gesamtwerte aus den ganzen Fahrten (Zwifts Zähler): die Teilrunde zählt ab Zählerstand 0, also volle 2 km
    check(Math.abs(d.totals?.time - 4.75 * 240) <= 10 && Math.abs(d.totals?.dist - 10000) <= 1, 'Gesamtwerte aus den Aktivitäten (4 Sitzungen, Zwifts Zähler)', JSON.stringify(d.totals));
    check(Array.isArray(d.totals?.zones) && d.totals.zones.length === 6 && d.totals.zones.every(z => z === 0), 'ohne FTP: Zonen leer', JSON.stringify(d.totals?.zones));
    check(d.olderRides?.ftp === null && d.olderRides?.kg === null, 'Vorgabe ältere Fahrten ohne Profil: leer', JSON.stringify(d.olderRides));
    check(d.totals?.rides === 4 && d.totals?.first === s1[0].state.measuredAt, 'Gesamtwerte: Zahl der Aktivitäten und Beginn der ersten', JSON.stringify(d.totals));
    check(Array.isArray(d.weeks) && d.weeks.length === 8 && d.weeks.every(w => w.start > 0 && typeof w.km === 'number'), 'weeks: 8 Wochen mit km', JSON.stringify(d.weeks));
    check(Math.abs(d.weeks.reduce((a, w) => a + w.km, 0) - 10) < 0.05 && new Date(d.weeks.at(-1).start).getDay() === 1, 'weeks: alle km der letzten 8 Wochen, Wochen ab Montag', JSON.stringify(d.weeks));
    check(/Fahrtenarchiv: 5 neue Fahrten/.test(out), 'Protokoll: Fahrtenarchiv: 5 neue Fahrten', out.split('\n').filter(l => /archiv/i.test(l)).join(' | '));

    let r = await get('/api/daten/route?key=' + encodeURIComponent('own:aa11'));
    check(r.code === 200 && r.body.name === 'Quick' && r.body.group === 'own', 'Route Quick abrufbar', JSON.stringify(r.body).slice(0, 200));
    check(r.body.rides?.length === 2 && r.body.rides.every(x => Array.isArray(x.km) && x.km.length === 2 && Array.isArray(x.q)), 'Fahrten mit km und q', String(r.body.rides?.length));
    check(r.body.rides?.[0]?.start < r.body.rides?.[1]?.start && r.body.rides?.[0]?.lap === 1, 'Fahrten nach Start geordnet');
    check(Array.isArray(r.body.versions) && r.body.versions.length === 1 && r.body.current === r.body.versions[0], 'eine Version, die aktuelle', JSON.stringify({v: r.body.versions, c: r.body.current}));
    check(r.body.rides?.[0]?.ftp === null && r.body.rides?.[0]?.ftpFrom === 'vorgabe', 'vor der Vorgabe: FTP leer', String(r.body.rides?.[0]?.ftp));
    const sb = r.body.segBest?.Sprint;
    check(r.body.rides?.map(x => x.segs?.[0]?.seconds).join() === '30,28' && sb?.seconds === 25 && sb.routeKey === 'own:bb22' && sb.route === 'Lightning' && sb.watts === 400,
        'Wertung: Bestzeit über alle Routen (Lightning 25 s für Quick)', JSON.stringify({segs: r.body.rides?.map(x => x.segs), sb}));

    // Altfahrt (Version aus der Rundenlänge) und neue Fahrt (Fingerabdruck) derselben Länge: beide vergleichbar
    r = await get('/api/daten/route?key=' + encodeURIComponent('own:bb22'));
    check(r.code === 200 && r.body.rides?.length === 2 && r.body.current === routeVersion(OWN[1].waypoints), 'Lightning: 2 Fahrten, aktuelle Version = Fingerabdruck', JSON.stringify({c: r.body.current, v: r.body.versions}));
    check(r.body.segBest?.Sprint?.seconds === 25 && r.body.segBest.Sprint.id === r.body.rides?.[1]?.id, 'Wertung: Bestzeit auf der eigenen Route verweist auf die Fahrt', JSON.stringify(r.body.segBest));
    check(r.body.rides?.every(x => x.version === r.body.current) && r.body.versions?.length === 1, 'Altfahrt gleicher Länge zählt zur aktuellen Version', JSON.stringify({c: r.body.current, v: r.body.versions, r: r.body.rides?.map(x => x.version)}));

    r = await get('/api/daten/route?key=' + encodeURIComponent('zwift:Flat Route'));
    const fr = r.body.rides?.[0];
    check(r.body.segBest && !Object.keys(r.body.segBest).length, 'Route ohne Wertungen: segBest leer', JSON.stringify(r.body.segBest));
    check(fr?.partial === 0.25 && fr?.from === 500 && fr?.dist === 1500 && fr?.km?.length === 2 && fr.km[0].w != null && fr.q?.[0]?.w === null && fr.q?.[2]?.w != null, 'Teilrunde mit partial, from und km nach Lage in der Runde', JSON.stringify(fr && {p: fr.partial, f: fr.from, km: fr.km?.length}));

    // Übersicht: alle Fahrten kompakt, Teilrunde gekennzeichnet, id wie in der Routenansicht
    const ovAll = await get('/api/daten/uebersicht');
    const ov = {code: ovAll.code, body: ovAll.body?.rides};
    const KEYS = ['id', 'routeKey', 'group', 'name', 'world', 'start', 'time', 'dist', 'ascent', 'partial', 'nearly', 'avg', 'stats', 'zones', 'ftp', 'kg'];
    const AKEYS = ['id', 'start', 'end', 'time', 'dist', 'ascent', 'world', 'zones', 'source', 'ftp', 'kg', 'on'];
    check(ov.code === 200 && Array.isArray(ov.body) && ov.body.length === 5, 'Übersicht: rides mit allen 5 Fahrten', `${ov.code} ${JSON.stringify(ovAll.body).slice(0, 200)}`);
    const oa = ovAll.body?.activities;
    check(Array.isArray(oa) && oa.length === 4 && oa.every(a => AKEYS.every(k => k in a) && Object.keys(a).every(k => AKEYS.includes(k)) && a.source === 'log'),
        'Übersicht: activities (4 Mitschrift-Sitzungen, ohne FIT) mit genau den Feldern', JSON.stringify(oa?.[0]));
    check(oa?.every(a => a.world === 4) && Math.abs(oa.reduce((x, a) => x + a.dist, 0) - d.totals.dist) <= 1, 'Übersicht: Welt der Aktivitäten, Summe = totals', JSON.stringify(oa?.map(a => a.world)));
    const onOf = k => oa?.find(a => Math.abs(a.start - k) < 5000)?.on;
    check(Math.abs(onOf(s1[0].state.measuredAt)?.own?.d - 4000) <= 20 && !onOf(s1[0].state.measuredAt)?.zwift,
        'Übersicht: on je Aktivität (Quick: 2 Runden auf der eigenen Route)', JSON.stringify(oa?.map(a => a.on)));
    check(oa?.every(a => a.on && typeof a.on === 'object') && Math.abs(oa.reduce((x, a) => x + (a.on.zwift?.d || 0), 0) - 1500) <= 20,
        'Übersicht: Flat Route (Teilrunde ab 25 %) 1,5 km auf der Zwift-Route', JSON.stringify(oa?.map(a => a.on)));
    check(U.weeks(ov.body, Date.now(), oa).every(w => U.GROUPS.every(g => w.ab[g].d <= 20)), 'Übersicht: nur volle Runden gefahren → (fast) nichts abgebrochen');
    check(U.weeks(ov.body, Date.now(), oa).every(w => w.none.d >= 0) && Math.abs(U.totals(ov.body, oa).dist - d.totals.dist) <= 1, 'Seite und Server rechnen dieselbe Strecke');
    check(ov.body.every?.(x => KEYS.every(k => k in x) && Object.keys(x).every(k => KEYS.includes(k))), 'Übersicht: genau die Felder der Übersicht (ohne km, q, Wertungen)', JSON.stringify(ov.body?.[0]));
    check(ov.body.every?.(x => 'w' in x.avg && ['maxW', 'maxV', 'maxH', 'best'].every(k => k in x.stats)), 'Übersicht: avg.w und stats', JSON.stringify(ov.body?.[0]?.stats));
    const ovFlat = ov.body.filter?.(x => x.routeKey === 'zwift:Flat Route') || [];
    check(ovFlat.length === 1 && ovFlat[0].partial === 0.25 && ov.body.filter(x => x.partial).length === 1, 'Übersicht: Teilrunde gekennzeichnet', JSON.stringify(ovFlat));
    check(ovFlat[0]?.id === fr?.id && ovFlat[0]?.world === 4, 'Übersicht: id und Welt wie in der Routenansicht', JSON.stringify({ov: ovFlat[0]?.id, route: fr?.id}));
    const ovQuick = ov.body.filter?.(x => x.routeKey === 'own:aa11') || [];
    r = await get('/api/daten/route?key=' + encodeURIComponent('own:aa11'));
    check(ovQuick.map(x => x.id).sort().join() === r.body.rides?.map(x => x.id).sort().join() && ovQuick.every(x => x.world === 1 && x.name === 'Quick'), 'Übersicht: ids der eigenen Route passen zu /api/daten/route');
    check(ov.body.every?.(x => x.stats.maxH > 0 && x.stats.best['5s'] > 0), 'Übersicht: Puls und Bestleistungen vorhanden', JSON.stringify(ov.body?.map(x => x.stats)));
    const B = U.bests(ov.body);
    check(B.longest?.value === Math.max(...ov.body.map(x => x.dist)), 'Übersicht: längste Fahrt über alle Fahrten, Teilrunden eingeschlossen');

    r = await get('/api/daten/route?key=' + encodeURIComponent('own:gibtsnicht'));
    check(r.code === 404 && typeof r.body.error === 'string', 'unbekannte Route: 404', `${r.code} ${JSON.stringify(r.body)}`);
    r = await get('/api/daten/route');
    check(r.code === 404, 'ohne key: 404', String(r.code));

    r = await post('/api/daten/aeltere', {ftp: 'viel', kg: 82});
    check(r.code === 400 && typeof r.body.error === 'string', 'ungültige FTP: 400', `${r.code} ${JSON.stringify(r.body)}`);
    check(d.pending === false && d.running === false, 'nach dem Einlesen: weder running noch pending', JSON.stringify({running: d.running, pending: d.pending}));
    r = await post('/api/daten/aeltere', {ftp: 300, kg: 82});
    check(r.code === 200 && r.body.ok === true, 'Vorgabe gespeichert: {ok: true}', JSON.stringify(r.body));
    const after = (await get('/api/daten')).body;
    check(after.running === true || after.pending === true, 'direkt nach der Vorgabe: Neuaufbau läuft oder steht aus', JSON.stringify({running: after.running, pending: after.pending}));
    d = (await settled()).body;
    check(d.olderRides?.ftp === 300 && d.olderRides?.kg === 82, 'Vorgabe in /api/daten', JSON.stringify(d.olderRides));
    check(d.totals?.zones?.reduce((a, b) => a + b, 0) > 0, 'mit FTP: Zeit in Zonen', JSON.stringify(d.totals?.zones));
    r = await get('/api/daten/route?key=' + encodeURIComponent('own:aa11'));
    const r0 = r.body.rides?.[0];
    check(r0?.ftp === 300 && r0?.kg === 82 && r0?.ftpFrom === 'vorgabe', 'nach Neubau: FTP 300, Gewicht 82', JSON.stringify({ftp: r0?.ftp, kg: r0?.kg, from: r0?.ftpFrom}));
    check(r0?.stats?.if > 0, 'nach Neubau: IF berechnet', String(r0?.stats?.if));

    // Eigene Route gelöscht, andere umbenannt, dann Neubau (neue Vorgabe): Fahrten bleiben unter ihrer Kennung
    fs.writeFileSync(path.join(dataDir, 'eigene-routen.json'), JSON.stringify([{...OWN[1], name: 'Blitz'}]));
    d = (await get('/api/daten')).body;
    let gone = d.routes?.find(x => x.routeKey === 'own:aa11');
    check(gone?.deleted === true && gone?.name === 'Quick', 'gelöschte eigene Route: deleted', JSON.stringify(gone));
    r = await post('/api/daten/aeltere', {ftp: 310, kg: 82});
    check(r.code === 200 && r.body.ok === true, 'zweite Vorgabe gespeichert');
    d = (await settled()).body;
    gone = d.routes?.find(x => x.routeKey === 'own:aa11');
    const renamed = d.routes?.find(x => x.routeKey === 'own:bb22');
    check(gone?.deleted === true && gone?.name === 'Quick' && gone?.attempts === 2, 'nach Neubau: gelöschte Route bleibt own:aa11, deleted', JSON.stringify(gone));
    check(renamed?.deleted === false && renamed?.name === 'Blitz' && renamed?.attempts === 2, 'nach Neubau: umbenannte Route bleibt own:bb22 mit neuem Namen', JSON.stringify(renamed));
    check(!d.routes?.some(x => x.routeKey === 'zwift:Quick' || x.routeKey === 'zwift:Lightning') && d.routes?.length === 3, 'nach Neubau: keine Abspaltung als Zwift-Route', JSON.stringify(d.routes?.map(x => x.routeKey)));
    r = await get('/api/daten/route?key=' + encodeURIComponent('own:aa11'));
    check(r.code === 200 && r.body.rides?.length === 2 && r.body.rides[0].ftp === 310, 'nach Neubau: Fahrten der gelöschten Route mit neuer Vorgabe', `${r.code} ${r.body.rides?.[0]?.ftp}`);

    // Seite /daten (und /data): ausgeliefert, Skript fehlerfrei lesbar, verlinkt aus Anzeige und Steuerung
    for (const page of ['/daten', '/data']) {
        const res = await fetch(base + page);
        const html = await res.text();
        check(res.status === 200 && /text\/html/.test(res.headers.get('content-type') || ''), `${page}: Seite ausgeliefert`, String(res.status));
        check(html.includes('id="rides"') && html.includes('id="tabs"') && html.includes("'/api/daten'"), `${page}: Datenseite mit Fahrten, Reitern und Schnittstelle`);
        check(/<html lang="de" data-sport="ride" data-units="metric" data-theme="(light|dark|auto)">/.test(html), `${page}: Darstellung (data-theme) wie die Karte`, html.slice(0, 120));
    }
    {
        const html = await (await fetch(base + '/daten')).text();
        const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
        let syntax = null;
        try { for (const s of scripts) new Function(s); } catch (e) { syntax = e.message; }
        check(scripts.length > 0 && !syntax, 'Skript der Datenseite ohne Syntaxfehler', syntax || '');
        check(/class="grp"[^`]*aria-expanded/.test(html) && html.includes("'zk-daten-welt'") && html.includes('class="wbtn"') && html.includes('fromLabel(R.partial)'),
            'Datenseite: Gruppen zum Zuklappen, Weltfilter, Teilrunden-Knöpfe');
        check(html.includes('id="partNote"') && html.includes('aria-describedby="part-') && /cr\.world !== worldSel\) \{ worldSel = null/.test(html),
            'Datenseite: Teilrunden-Hinweis sichtbar und per aria-describedby, Weltfilter blendet ?route= nicht aus');
        // Übersicht als Startansicht: Eintrag in der Seitenleiste, Karten, eigene Schnittstelle, Rechnungen aus uebersicht.js
        check(html.includes('id="ovLink"') && html.includes('id="ov"') && html.includes("'/api/daten/uebersicht'") && html.includes('<script src="/uebersicht.js"></script>'),
            'Datenseite: Übersicht mit Eintrag, Bereich und Schnittstelle');
        for (const id of ['hTime', 'wKm', 'wDelta', 'wSpark', 'bests', 'weeks', 'wMode', 'zbar', 'zrows', 'zFtp', 'recent', 'topList'])
            check(html.includes(`id="${id}"`), `Datenseite: Element #${id}`);
        check(/data-m="d" aria-pressed="true"/.test(html) && html.includes('aria-pressed="false" data-t="Stunden|Hours"'), 'Datenseite: Umschalter km/Stunden/Höhenmeter mit aria-pressed');
        check(!html.includes('class="totring"') && !html.includes("tx('Gesamt', 'Total')"), 'Datenseite: alter Gesamt-Ring in der Seitenleiste entfällt');
        check(/function ovActList\(\)[\s\S]{0,400}U\.without\(/.test(html), 'Datenseite: Weltfilter zieht Climb-Portal-Runden von den Aktivitäten ab');
        check(html.includes('data-t="Gesamt|Total"') && !html.includes('Seit Beginn der Mitschrift'), 'Datenseite: Kachel „Gesamt“ statt „Seit Beginn der Mitschrift“');
        check(html.includes('#weeks .bar-none') && html.includes("none: tx('ohne Route', 'no route')") && html.includes('U.weeks(list, Date.now(), acts)') && html.includes('id="zMissing"'),
            'Datenseite: Wochen mit grauer Gruppe „ohne Route“ aus den Aktivitäten, Hinweis auf Fahrten ohne Zonen');
        check(html.includes('fill="url(#ab-${g})"') && html.includes('<pattern id="ab-${g}"') && html.includes("tx('abgebrochene Runden (heller)'") && html.includes('title="${esc(AB_HINT)}"')
            && /\[\.\.\.U\.GROUPS\.flatMap\(g => \[\[g, false\], \[g, true\]\]\), \['none', false\]\]/.test(html),
            'Datenseite: Wochenbalken je Gruppe voll, dann abgebrochen (schraffiert), dann grau; ein Legendeneintrag mit Erklärung');
        check(html.includes('html[data-theme="dark"]') && html.includes('prefers-color-scheme: dark') && html.includes('meta[name="theme-color"]'), 'Datenseite: Farbsätze hell/dunkel/auto');
        const js = await fetch(base + '/uebersicht.js');
        check(js.status === 200 && /javascript/.test(js.headers.get('content-type') || ''), '/uebersicht.js ausgeliefert', `${js.status} ${js.headers.get('content-type')}`);
        const index = await (await fetch(base + '/')).text(), ctl = await (await fetch(base + '/steuerung')).text();
        check(/<a href="\/daten"[^>]*>Daten<\/a>/.test(index), 'Menü der Anzeige verlinkt die Datenseite');
        const ownBox = ctl.slice(ctl.indexOf('<section id="ownBox">'), ctl.indexOf('</section>', ctl.indexOf('<section id="ownBox">')));
        const box = ctl.slice(ctl.indexOf('<section id="dataOpenBox">'), ctl.indexOf('</section>', ctl.indexOf('<section id="dataOpenBox">')));
        check(ownBox.length > 0 && !ownBox.includes('/daten') && !ctl.includes('Daten öffnen ›'), 'Steuerung: kein „Daten öffnen ›“ mehr in Meine Routen');
        check(box.includes('<h3 data-t="Meine Fahrten|My rides">') && /class="btn primary"[^>]*href="\/daten"[^>]*target="zidekick-daten"/.test(box) && box.includes('id="dataLine"'),
            'Steuerung: eigener Bereich „Meine Fahrten“ mit Knopf zur Datenseite', box.slice(0, 300));
        check(/let themeClickAt = 0/.test(ctl) && /Date\.now\(\) - themeClickAt/.test(ctl), 'Steuerung: Darstellung nach Klick nicht vom alten Status zurückgesetzt');
        check(box.includes('<svg id="dataWeeks"') && ctl.includes("drawDataWeeks(Array.isArray(d.weeks)") && ctl.includes("svg.setAttribute('aria-label'") && ctl.includes('#dataWeeks .b.cur { fill: var(--acc); }'),
            'Steuerung: Mini-Balken km je Woche neben „Daten öffnen“, aktuelle Woche orange, mit aria-label');
        check(ctl.indexOf('id="dataOpenBox"') > ctl.indexOf('id="ownBox"') && ctl.indexOf('id="dataOpenBox"') < ctl.indexOf('data-t="Einstellungen|Settings"'), 'Steuerung: Meine Fahrten direkt unter Meine Routen, noch in Losfahren');
        const ctlScripts = [...ctl.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
        let ctlSyntax = null;
        try { for (const s of ctlScripts) new Function(s); } catch (e) { ctlSyntax = e.message; }
        check(!ctlSyntax, 'Skript der Steuerung ohne Syntaxfehler', ctlSyntax || '');
        // Vergleich: höchstens 5 Fahrten, weitere Fahrten in Kennzahlen, Ringen und Tabelle
        check(html.includes('const MAX_SEL = 5;') && html.includes("tx('Höchstens 5 Fahrten im Vergleich.'") && html.includes('.slice(0, MAX_SEL)'),
            'Datenseite: Vergleich auf 5 Fahrten begrenzt (Klick, Vorauswahl, Adresse)');
        check(!html.includes('second()') && html.includes('statHtml(kpiMain)'), 'Datenseite: Kennzahlen, Zonen und Tabelle für alle gewählten Fahrten');
        // Werte über dem Profil: Mehrfachauswahl, Profilwert (lead) zuletzt gewählt, Grenze nach Fahrten und Platz
        check(html.includes('id="tabs" role="group"') && !html.includes('role="tab"') && html.includes('aria-pressed="${on}"') && html.includes("tx('durchgezogen im Profil', 'solid in profile')")
            && html.includes("tx('gestrichelt im Profil', 'dashed in profile')") && html.includes('${on ? dashSvg(k) : \'\'}'),
            'Datenseite: Werte-Knöpfe mit aria-pressed und Linienart, durchgezogener Wert markiert');
        // Profil: alle gewählten Werte als Linien, Linienart je Wert, Legende mit Spanne, Hinweis mit allen Linien
        check(html.includes("const DASHES = ['', '6 3', '2 3', '8 3 2 3', '1 2'];") && html.includes('for (const k of [...mets].reverse())')
            && html.includes('stroke-dasharray="${dash}"') && html.includes("k === 'g') d += 'H'"),
            'Datenseite: Profil zeichnet je Fahrt und Wert eine Linie, gestrichelt außer dem zuletzt gewählten, Gang als Treppe');
        check(html.includes('<div class="mlegend" id="mlegend"></div>') && html.includes('function drawLegend(items)') && html.includes("nf.format(lo) + '–' + nf.format(hi)"),
            'Datenseite: Legende unter dem Profil mit Linienart, Name und Spanne je Wert');
        check(html.includes('mets.filter(k => hasK(R, k)).map(k => val(R, k))'), 'Datenseite: Hinweis im Profil nennt die Werte aller gezeichneten Linien je Fahrt');
        // Diese Woche: Balken mit Wochenbeginn, km darüber, Ø an der Linie, title je Balken
        check(html.includes('function drawSpark(W, cur)') && html.includes('class="wl"') && html.includes('class="avg"') && html.includes("tx('Woche ab {d}: {km}'")
            && html.includes('<svg id="wSpark" width="100%" height="104" viewBox="0 0 360 104" role="img">') && !html.includes('preserveAspectRatio="none" aria-hidden="true"></svg>'),
            'Datenseite: Balken „Diese Woche“ beschriftet (Wochen, km, Ø), unverzerrt');
        check(ctl.includes('class="wl"') && ctl.includes("tx('Woche ab {d}: {km}'") && ctl.includes('<title>${t}</title>') && ctl.includes("tx('Schnitt {km}'"),
            'Steuerung: Mini-Balken mit Wochenbeginn, Ø-Beschriftung und title je Balken');
        check(html.includes("U.maxMetrics(shown().length, Math.floor(($('table').clientWidth - 48) / 56))") && html.includes("window.addEventListener('resize'"),
            'Datenseite: Grenze der Werte aus Fahrten und Tabellenbreite, neu bei Größenänderung');
        check(html.includes('mets = [k, ...mets];') && html.includes('mets = mets.slice(0, metLimit());') && html.includes("if (mets.length === 1) return;") && html.includes("tx('Bei {n} Fahrten höchstens {m} Werte gleichzeitig.'"),
            'Datenseite: über der Grenze fällt der älteste Wert weg (mit Hinweis), einer bleibt immer');
        check(html.includes("q.set('wert', mets.join(','))") && html.includes("parseMets(q.get('wert'))") && html.includes('const dashOf = k => DASHES[mets.indexOf(k)]'),
            'Datenseite: wert= als Liste (durchgezogener zuerst), Linienart nach Platz in der Liste');
        check(html.includes('scope="colgroup" colspan="${list.length}" class="grp"') && html.includes('#table thead { position:sticky;'),
            'Datenseite: Tabelle mit Gruppe je Wert und Spalte je Fahrt');
        // Darstellung hell/dunkel auch in Steuerung und Planer; die Steuerung schaltet sofort um
        const plan = await (await fetch(base + '/planer')).text();
        for (const [name, h] of [['Steuerung', ctl], ['Planer', plan]]) {
            check(h.includes('<link rel="stylesheet" href="/basis.css">') && h.includes('meta[name="theme-color"]') && h.includes('function applyTheme('),
                `${name}: gemeinsame Farben aus basis.css, Umschalten hell/dunkel`);
            check(/<html lang="de" data-sport="ride" data-units="metric" data-theme="(light|dark|auto)">/.test(h), `${name}: Darstellung (data-theme) vom Server`);
        }
        // Gemeinsame Gestaltung (DESIGN.md): basis.css mit Farbsätzen hell/dunkel/auto; die Karte bleibt hell (class="karte")
        const basis = await fetch(base + '/basis.css');
        const bcss = await basis.text();
        check(basis.status === 200 && /text\/css/.test(basis.headers.get('content-type') || ''), 'basis.css ausgeliefert');
        check(bcss.includes('html[data-theme="dark"]:not(.karte)') && bcss.includes('html[data-theme="auto"]:not(.karte)') && bcss.includes('prefers-color-scheme: dark')
            && bcss.includes('--bg: #1c2733') && bcss.includes('--acc: #f06418') && bcss.includes(':focus-visible'), 'basis.css: Farbsätze hell/dunkel/auto, Fokus');
        const karte = await (await fetch(base + '/')).text();
        check(/<html lang="de" data-sport="ride" data-units="metric" data-theme="(light|dark|auto)" class="karte">/.test(karte) && karte.includes('href="/basis.css"'),
            'Karte: data-theme vom Server, class="karte" bleibt erhalten', karte.slice(0, 140));
        const datenH = await (await fetch(base + '/daten')).text();
        check(datenH.includes('href="/basis.css"'), 'Datenseite bindet basis.css ein');
        check(ctl.includes('<h3 data-t="Darstellung (Karte, Steuerung, Planer, Daten)|Appearance (map, control panel, planner, data)">') && !ctl.includes('Kopf- und Fußleiste der Karte'),
            'Steuerung: Überschrift „Darstellung (Karte, Steuerung, Planer, Daten)“');
        check(/button\[data-theme\]'\)\) b\.addEventListener\('click', \(\) => \{\s*\/\/[^\n]*\n\s*applyTheme\(b\.dataset\.theme\)/.test(ctl), 'Steuerung: Klick auf Hell/Dunkel schaltet sofort um');
        const planScripts = [...plan.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
        let planSyntax = null;
        try { for (const s of planScripts) new Function(s); } catch (e) { planSyntax = e.message; }
        check(!planSyntax, 'Skript des Planers ohne Syntaxfehler', planSyntax || '');
    }
} catch (e) {
    abort(e);
} finally {
    srv.kill();
    await sleep(300);
    fs.rmSync(dataDir, {recursive: true, force: true});
}
report();
