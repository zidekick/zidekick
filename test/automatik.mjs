// Prüft, ob die Automatik an jeder Kreuzung richtig abbiegt – an echten Fahrten. Je Fahrt liegen in
// test/daten die Messungen samt Zwifts Abbiegefenster (auto-<name>.jsonl, wie damals im Log) und die
// damaligen Entscheidungen der Automatik (auto-<name>.json, gebaut mit tools/make-automatik-test.mjs).
// Geprüft wird, was Zwift am Ende vorgemerkt hat (links / geradeaus / rechts). Sollvorgabe ist die
// damalige Wahl, wenn sie zur Route passte; wo die Automatik damals falsch lag oder nichts drückte,
// steht unten die richtige Wahl nach dem Verlauf der Route (soll: Richtung oder null = nicht drücken).
// Die Ersatz-Steuerung drückt keine Taste: Sie bildet Zwifts Auswahl nach (jede Taste eine Stelle
// weiter, am Rand bleibt sie stehen; bei drei Möglichkeiten Start in der Mitte) und schreibt mit.
// Aufruf: node test/automatik.mjs
import fs from 'node:fs';
import path from 'node:path';
import {ROOT, ownIdOf, readRows, startReplay, checker} from './replay.mjs';

const RIDES = [
    // 22.11.2026, „Cruising“, 44 Minuten, 14 Kreuzungen: alles so von Zwift genommen, Fahrt blieb auf der Route
    {name: 'cruising', port: 8797, fixes: []},
    // 20.11.2026, „Almost Flat“ (63 km gefahren), zweimal durch den Kreisverkehr bei Jungle Ruins (Straße 174).
    // Damals: an der Zufahrt ← statt → und im Kreisel „links (Radio Tower)“ = im Kreis bleiben statt raus,
    // deshalb mehrere Runden im Kreisel und abseits der Route.
    {name: 'kreisel', port: 8795, fixes: [
        ...['08:12:20', '08:14:21', '08:15:13'].map(at => ({at, junction: '149|false|1490003', soll: 'rechts',
            why: 'Zufahrt: Route biegt rechts ab Richtung Radio Tower (Straße 153)'})),
        ...['08:15:55', '08:16:26', '08:16:58'].map(at => ({at, junction: '174|false|1740001', soll: 'rechts',
            why: 'Kreisel, erster Durchgang: raus nach rechts Richtung Jungle Ruins (Straße 171)'})),
        // 08:48:36: nach einer Runde im Kreisel wieder an derselben Ausfahrt. Früher sprang das Navi dabei
        // auf den ersten Durchgang (15 km zurück) und wollte nach Jungle Ruins; richtig ist der zweite.
        ...['08:48:12', '08:48:36', '08:49:36'].map(at => ({at, junction: '174|false|1740001', soll: 'geradeaus',
            why: 'Kreisel, zweiter Durchgang: geradeaus Richtung Fuego Flats (Mitte von drei, schrittweise)'})),
        // Nach der verpassten Ausfahrt wieder im Kreisel: im Kreis bleiben (geradeaus, Jungle Ruins). Damals
        // erst „unklar“ und im selben Fenster 4 s später ←; jetzt gleich (eine Entscheidung je Fenster).
        {at: '08:48:44', junction: '174|false|1740000', soll: 'geradeaus', why: 'Kreisel: im Kreis bleiben bis zur Ausfahrt'},
        // Schon direkt nach der ersten verpassten Ausfahrt (damals nichts gedrückt): im Kreis bleiben
        {at: '08:48:20', junction: '174|false|1740000', soll: 'geradeaus', why: 'Kreisel: Ausfahrt Fuego Flats verpasst, im Kreis bleiben'},
        {at: '08:48:48', junction: '174|false|1740000', skip: true},
    ], way: [
        // Neu: Auf dem Weg zurück zur Route folgt die Automatik dem angezeigten Weg. Damals nach der verpassten
        // Abzweigung Richtung Radio Tower gewendet; in Gegenrichtung führt „links (Radio Tower)“ auf die Route.
        ...['08:13:53', '08:14:49'].map(at => ({at, junction: '149|true|1490002', soll: 'links',
            why: 'Weg zurück zur Route: links Richtung Radio Tower (Straße 153)'})),
    ]},
    // 09.12.2026, eigene Route „Makuri IN&OUT“. Zwifts Fenster der Kreuzung Richtung Yumezi (Straße 6) blieb
    // nach der Kreuzung eine Messung länger offen; die Automatik hielt es für das der nächsten Kreuzung
    // (Richtung Farmland), drückt dort ins Leere und an der echten Kreuzung 30 s später nichts mehr.
    {name: 'makuri', port: 8807, fixes: [
        {at: '07:30:35', junction: '6|true|60000', skip: true},
    ], way: [
        {at: '07:31:07', junction: '6|true|60000', soll: 'rechts',
            why: 'Kreuzung Richtung Farmland: erst in ihrem eigenen Fenster entscheiden'},
    ]},
    // Dieselbe Fahrt im Laufmodus: Die Automatik arbeitet beim Laufen genauso (Zwift nimmt ← / → gleich an)
    {name: 'makuri', run: true, route: 'Makuri IN&OUT Lauf', port: 8809, fixes: [
        {at: '07:30:35', junction: '6|true|60000', skip: true},
    ], way: [
        {at: '07:31:07', junction: '6|true|60000', soll: 'rechts',
            why: 'Kreuzung Richtung Farmland: erst in ihrem eigenen Fenster entscheiden'},
    ]},
];

const {check, abort, report} = checker('Automatik an Kreuzungen');
const arrow = k => k === 'left' ? '←' : k === 'right' ? '→' : 'keine Taste';
const said = w => w ? `„${w}“` : 'nichts';
const clock = t => new Date(t).toLocaleTimeString('de-DE');
const base = j => String(j ?? '').replace(/#\d+(~weg)?$/, '');

for (const ride of RIDES) {
    const fixture = path.join(ROOT, 'test', 'daten', `auto-${ride.name}.jsonl`);
    const {route: route0, autoOn, decisions} = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'daten', `auto-${ride.name}.json`), 'utf8'));
    const route = ride.route || route0;
    const rows = readRows(fixture);
    const T = `${route}${ride.run ? ' (Laufen)' : ''}: `;
    let srv = null;
    try {
        srv = await startReplay(fixture, ride.port, ride.run ? ['--laufen'] : []);
        const {call, step} = srv;
        check((await call('/api/select', {own: ownIdOf(route)})).ok, T + 'eigene Route wählbar');
        // Automatik zur selben Zeit einschalten wie damals (vorher z. B. Anfahrt und Wende ohne Automatik)
        let r = await step(rows.findIndex(row => row.t >= autoOn));
        for (let i = 0; i < 40 && !r.status.auto?.avail; i++) r = await step(1); // Spur rastet evtl. später ein (mitten in der Route bis ~1 min)
        check(r.status.auto?.avail === true, T + 'Automatik beim Einschalten zuständig (eingerastet)', JSON.stringify(r.status.auto));
        check((await call('/api/steer', {auto: true})).on === true, T + 'Automatik einschaltbar');
        let offRoute = 0;
        do {
            r = await step(20);
            if (r.status.track?.offRoute) offRoute++;
        } while (r.pos < rows.length);
        const sent = r.sent, used = new Set();
        for (const d of decisions) {
            const hm = new Date(d.t).toISOString().slice(11, 19);
            const fix = ride.fixes.find(f => f.at === hm && d.junction.startsWith(f.junction));
            if (fix?.skip) continue; // gleiches Fenster wie die Entscheidung davor
            const soll = fix ? fix.soll : d.key ? d.want : null;
            const what = `${clock(d.t)} ${fix ? fix.why : d.label || d.junction}`;
            // Tastendrücke an derselben Kreuzung, zeitlich passend (Abfrage alle 2 s); Zwifts Auswahl danach
            const mine = [];
            sent.forEach((s, k) => { if (!used.has(k) && base(s.junction) === d.junction && Math.abs(s.t - d.t) < 10000) { used.add(k); mine.push(s); } });
            const ist = mine.length ? mine.at(-1).zwift : null;
            check(ist === soll, T + what, `soll ${said(soll)}, Zwift hat ${said(ist)} vorgemerkt nach ${mine.map(s => arrow(s.dir)).join(' ') || 'keiner Taste'}`);
        }
        // Tastendrücke auf dem Weg zurück zur Route (damals ohne Automatik)
        for (const w of ride.way || []) {
            const t = Date.parse(new Date(rows[0].t).toISOString().slice(0, 11) + w.at + 'Z');
            const mine = [];
            sent.forEach((s, k) => { if (!used.has(k) && base(s.junction).startsWith(w.junction + '|') &&Math.abs(s.t - t) < 10000) { used.add(k); mine.push(s); } });
            const ist = mine.length ? mine.at(-1).zwift : null;
            check(ist === w.soll, T + `${clock(t)} ${w.why}`, `soll ${said(w.soll)}, Zwift hat ${said(ist)} vorgemerkt nach ${mine.map(s => arrow(s.dir)).join(' ') || 'keiner Taste'}`);
        }
        const extra = sent.filter((s, k) => !used.has(k));
        check(extra.length === 0, T + 'keine zusätzlichen Tastendrücke', extra.map(s => `${clock(s.t)} ${arrow(s.dir)} an ${base(s.junction)}`).join(', '));
        if (!ride.fixes.length) check(offRoute < 5, T + 'Fahrt bleibt auf der Route', `${offRoute}× abseits`);
    } catch (e) {
        abort(e);
    } finally {
        srv?.stop();
    }
}
report();
