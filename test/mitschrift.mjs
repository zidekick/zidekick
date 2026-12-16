// Prüft die ergänzte Mitschrift (fahrt.jsonl): Wertungen aus Zwifts Log ('segment'), Fingerabdruck
// eigener Routen (routeVersion) und die neuen Felder je Zeile (athlete, gear, ownId, ownVersion, seg, replay).
// Aufruf: node test/mitschrift.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ROOT, ownId, readRows, startReplay, checker} from './replay.mjs';
import {ZwiftLog} from '../src/zwiftlog.mjs';
import {routeVersion} from '../src/attempts.mjs';

const {check, abort, report} = checker('Mitschrift');

// 1. Wertungen aus Zwifts Log (erfundene Zeilen im Format der Spec)
const log = new ZwiftLog(os.tmpdir());
const events = [], timings = [];
log.on('segment', e => events.push({...e}));
log.on('timing', t => timings.push(t));
const lines = [
    '[17:30:01] TimingArch: crossed arch start line Aqueduc KOM',
    '[17:31:40] TimingArch: hit finish line for Aqueduc KOM',
    '[17:31:40] TIMING ARCH: Player 12345 passed finish line of segment -1234567 at time 123456.7 in 99.4 seconds (avg watts 251)',
    '[17:31:42] Got Notable Moment: NEW PR!',
    '[17:35:00] TimingArch: crossed arch start line Sprint Ost',
    '[17:35:20] TimingArch: hit finish line for Sprint Ost',
    '[17:35:20] TIMING ARCH: Player 12345 passed finish line of segment 42 at time 123700.1 in 20.5 s',
];
for (const l of lines) log._line(l);
const ph = events.map(e => `${e.name}:${e.phase}`).join(',');
check(ph === 'Aqueduc KOM:start,Aqueduc KOM:finish,Aqueduc KOM:finish,Sprint Ost:start,Sprint Ost:finish',
    'Ereignisfolge start/finish (Bestzeit meldet das Ziel nochmals)', ph);
const fin = events[1];
check(fin?.seconds === 99.4 && fin?.watts === 251 && !fin?.pr, 'Ziel mit Zeit und Watt', JSON.stringify(fin));
check(events[2]?.pr === true && events[2]?.seconds === 99.4, 'NEW PR! setzt pr am letzten Ziel', JSON.stringify(events[2]));
check(events[4]?.seconds === 20.5 && events[4]?.watts == null && !events[4]?.pr, 'Ziel ohne Watt', JSON.stringify(events[4]));
check(events[0] && !('seconds' in events[0]) && !('watts' in events[0]), 'Start ohne Zeit', JSON.stringify(events[0]));
check(timings.length === 2 && timings[0].name === 'Aqueduc KOM' && timings[0].hash === '-1234567' && timings[0].seconds === 99.4,
    "'timing' unverändert", JSON.stringify(timings));
// Bestzeit ohne vorheriges Ziel: kein Ereignis
const log2 = new ZwiftLog(os.tmpdir()), ev2 = [];
log2.on('segment', e => ev2.push(e));
log2._line('Got Notable Moment: NEW PR!');
check(ev2.length === 0, 'Bestzeit ohne Ziel ignoriert');

// Rundenbogen ohne Messung, danach eine Wertung ohne Namen (Folge aus einem echten Zwift-Log):
// der alte Name darf nicht an der namenlosen Messung hängen bleiben
const log3 = new ZwiftLog(os.tmpdir()), ev3 = [], tm3 = [];
log3.on('segment', e => ev3.push({...e}));
log3.on('timing', t => tm3.push(t));
for (const l of ['[11:01:00] TimingArch: hit finish line for Flatland Loop',
    '[11:01:00] TimingArch: crossed arch start line ',
    '[11:01:04] TimingArch: hit finish line for ',
    '[11:01:04] TIMING ARCH: Player (male) passed finish line of segment 1063651090 at time 383399182.84 in 4.00 seconds (avg watts 167.61).']) log3._line(l);
check(!ev3.some(e => e.name === 'Flatland Loop') && ev3.every(e => e.name), 'namenlose Wertung: kein alter Name in segment', JSON.stringify(ev3));
check(tm3.length === 1 && tm3[0].name == null && tm3[0].seconds === 4, 'namenlose Wertung: timing ohne Namen', JSON.stringify(tm3));

// 2. Fingerabdruck der Wegpunkte
const wp = [{road: 5, rt: 0.1, x: 12310, z: -67890}, {road: 7, rt: 0.5, x: 99000, z: 1000}];
const v1 = routeVersion(wp);
check(typeof v1 === 'string' && /^[0-9a-f]{10}$/.test(v1), 'routeVersion: 10 Hex-Zeichen', v1);
check(routeVersion(JSON.parse(JSON.stringify(wp))) === v1, 'gleiche Wegpunkte, gleiche Version');
check(routeVersion([{...wp[0], x: 12340}, wp[1]]) === v1, 'unter 1 m verschoben: gleiche Version');
check(routeVersion([{...wp[0], x: 12310 + 500}, wp[1]]) !== v1, 'Punkt um 5 m verschoben: andere Version');

// 3. Zeilen der Mitschrift im Nachspielmodus (Server auf Testport 8812 (oder ZK_TEST_PORT), eigener Datenordner ohne token.json)
const FIXTURE = path.join(ROOT, 'test', 'daten', 'fahrt-cruising.jsonl');
let srv = null;
try {
    srv = await startReplay(FIXTURE, +(process.env.ZK_TEST_PORT || 8812));
    const {call, step} = srv;
    const file = path.join(srv.dataDir, 'fahrt.jsonl');
    check(!fs.existsSync(path.join(srv.dataDir, 'token.json')), 'Datenordner ohne token.json');
    await step(3);
    let rows = readRows(file);
    check(rows.length === 3, 'drei Zeilen geschrieben', rows.length);
    check(rows.every(r => r.replay === true), 'replay: true im Nachspielmodus');
    check(rows.every(r => r.athlete && 'ftp' in r.athlete && 'kg' in r.athlete && r.athlete.ftp === null && r.athlete.kg === null),
        'athlete {ftp, kg} ohne Profil null', JSON.stringify(rows[0].athlete));
    check(rows.every(r => r.gear === null), 'ohne Schaltung gear null');
    check(rows.every(r => !('seg' in r)), 'ohne Wertung kein seg');
    check(rows.every(r => !('ownVersion' in r)), 'ohne eigene Route kein ownVersion');
    check(rows.every(r => !('ownId' in r)), 'ohne eigene Route kein ownId');

    // eigene Route wählen, Gang und Wertung einspeisen
    const sel = await call('/api/select', {own: ownId});
    check(sel.ok, 'eigene Route wählbar', JSON.stringify(sel));
    await call('/api/nachspielen', {logLine: 'Gearing: Shift 0-(15 -> 16)'});
    await call('/api/nachspielen', {logLine: 'TimingArch: crossed arch start line Testberg'});
    await step(1);
    await call('/api/nachspielen', {logLine: 'TimingArch: hit finish line for Testberg'});
    await call('/api/nachspielen', {logLine: 'TIMING ARCH: Player 1 passed finish line of segment 77 at time 1.0 in 61.5 seconds (avg watts 300)'});
    await step(1);
    await call('/api/nachspielen', {logLine: 'Got Notable Moment: NEW PR!'});
    await step(2);
    rows = readRows(file);
    const [a, b, c, d] = rows.slice(3);
    const own = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'daten', 'eigene-routen.json'), 'utf8')).find(r => r.id === ownId);
    check(a?.ownVersion === routeVersion(own.waypoints), 'ownVersion bei eigener Route', a?.ownVersion);
    check(a?.ownId === ownId, 'ownId bei eigener Route', a?.ownId);
    check(a?.gear === 16, 'gear aus dem Log (hinten)', JSON.stringify(a?.gear));
    check(a?.seg?.length === 1 && a.seg[0].name === 'Testberg' && a.seg[0].phase === 'start' && Number.isFinite(a.seg[0].t), 'Start in seg', JSON.stringify(a?.seg));
    const f = b?.seg?.[0];
    check(b?.seg?.length === 1 && f.phase === 'finish' && f.seconds === 61.5 && f.watts === 300 && !f.pr, 'Ziel in seg', JSON.stringify(b?.seg));
    check(c?.seg?.length === 1 && c.seg[0].pr === true && c.seg[0].t === f.t, 'Bestzeit als Nachtrag zum Ziel', JSON.stringify(c?.seg));
    check(d && !('seg' in d), 'danach kein seg mehr');
} catch (e) { abort(e); } finally { srv?.stop(); }
report();
