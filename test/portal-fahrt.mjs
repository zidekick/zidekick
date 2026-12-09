// Climb Portal im Navi, an der Testfahrt vom 07.12.2026 (Zufahrt „Climb Portal - Mont Saint-Michel“,
// dann durchs Portal auf den Col du Télégraphe, Straße 10054). Danach künstlich: umdrehen (Abfahrt)
// und zurück in die Welt. Ohne Zwift-Installation übersprungen.
// Aufruf: node test/portal-fahrt.mjs
import path from 'node:path';
import {ROOT, readRows, startReplay, checker} from './replay.mjs';
import {portalRoads, portalHash} from '../src/portal.mjs';
import {roadAt} from '../src/worldroads.mjs';

if (!portalRoads().size) { console.log('Climb Portal (Fahrt): Zwift-Installation nicht gefunden, übersprungen.'); process.exit(0); }
const FIXTURE = path.join(ROOT, 'test', 'daten', 'portal-telegraphe.jsonl');
const rows = readRows(FIXTURE);
const {check, abort, report} = checker('Climb Portal (Fahrt)');
const firstPortal = rows.findIndex(r => r.state?.portal);
const at = hms => rows.findIndex(r => new Date(r.t).toTimeString().startsWith(hms));
// Strecke entlang der Portal-Straße von 0 bis rt (cm)
const along = rt => {
    const rd = portalRoads().get(10054).rd;
    let s = 0, p = roadAt(rd, 0);
    for (let t = 1e-4; t <= rt + 1e-9; t += 1e-4) { const q = roadAt(rd, Math.min(t, rt)); s += Math.hypot(q.x - p.x, q.z - p.z); p = q; }
    return s;
};

let srv = null;
try {
    srv = await startReplay(FIXTURE, 8803);
    const {call, step} = srv;
    const status = () => call('/api/status', undefined, 'GET');
    let pos = 0;
    const stepTo = async idx => { const r = await step(idx - pos); pos = r.pos; return r; };

    // Zufahrt: Zwifts Route; auf den Straßen 119 und 34 bis ans Portal nicht abseits (Aufgabe 4)
    await stepTo(firstPortal - 1);
    let s = await status();
    check(s.route?.name === 'Climb Portal - Mont Saint-Michel', 'Zufahrt: Zwifts Route', s.route?.name);
    let off = 0;
    for (let i = at('12:22:03'); i < firstPortal; i++) { await stepTo(i + 1); if ((await status()).track?.offRoute) off++; }
    check(off === 0, 'Zufahrt bis ans Portal nicht abseits', `${off}× abseits`);

    // Im Portal: Auffahrt als Route, Welt = Portal-Straße, keine Automatik, keine Routenangebote
    await stepTo(firstPortal + 1);
    s = await status();
    check(s.route?.portal === true && s.world === 10054 && s.route?.hash === portalHash(10054), 'Portal: Auffahrt erkannt', JSON.stringify(s.route));
    await stepTo(rows.length);
    s = await status();
    const last = rows.at(-1).state, want = along(last.roadTime);
    check(s.track && !s.track.offRoute && Math.abs(s.track.u - want) <= 5000, 'Portal: Lage auf der Auffahrt',
        `u ${(s.track?.u / 100).toFixed(0)} m, erwartet ${(want / 100).toFixed(0)} m, offRoute ${s.track?.offRoute}`);
    check(!s.auto || !s.auto.on, 'Portal: Automatik aus');
    check(!(s.offers || []).length, 'Portal: keine Routenangebote', String(s.offers?.length));
    check(s.prog == null, 'Portal: kein Zwift-Fortschritt');
    const r = await call(`/api/route/${portalHash(10054)}`, undefined, 'GET');
    check(r.name === 'Col du Télégraphe' && r.lap?.x?.length > 100, '/api/route liefert die Auffahrt');
    const n = await call('/api/network/10054', undefined, 'GET');
    check(Array.isArray(n.lines), '/api/network für Portal-Straße', JSON.stringify(n).slice(0, 80));
    const t = await call('/api/terrain/10054', undefined, 'GET');
    check(t && !t.error, '/api/terrain für Portal-Straße');

    // Künstlich weiter: umdrehen und abfahren → Abfahrt-Route
    const base = {...last, speed: 40, power: 0};
    const extra = [];
    for (let k = 1; k <= 4; k++) extra.push({t: rows.at(-1).t + k * 2000, state: {...base, forward: false, roadTime: last.roadTime - k * 0.0005, distance: last.distance + k * 22}});
    // zurück in der Welt (Frankreich, Straße 26)
    const w = rows.find(r => r.state?.roadId === 26)?.state;
    extra.push({t: rows.at(-1).t + 12000, state: {...w, distance: last.distance + 120}});
    await call('/api/nachspielen', {rows: extra});
    await call('/api/nachspielen', {n: 4});
    s = await status();
    check(s.route?.hash === portalHash(10054, true), 'Abfahrt erkannt', s.route?.name);
    await call('/api/nachspielen', {n: 1});
    s = await status();
    check(!s.route?.portal && s.world === 10, 'zurück in der Welt: keine Portal-Route mehr', `${s.route?.name}, Welt ${s.world}`);

    // Portal-Straße, die ZIDEKICK nicht kennt (z. B. neu oder ohne Zwift-Installation): keine Route der
    // Welt mit Portal-Koordinaten (auch wenn Zwifts Route der Welt noch bekannt ist), keine Angebote, keine Automatik
    await call('/api/nachspielen', {rows: [{t: rows.at(-1).t + 14000, state: {...last, roadId: 10999, routeId: w.routeId, distance: last.distance + 140}}]});
    await call('/api/nachspielen', {n: 1});
    s = await status();
    check(!s.route && !(s.offers || []).length && (!s.auto || !s.auto.on), 'unbekannte Portal-Straße: keine Route, keine Automatik',
        `${s.route?.name}, ${s.offers?.length} Angebote`);
} catch (e) { abort(e); }
finally { srv?.stop(); }
report();
