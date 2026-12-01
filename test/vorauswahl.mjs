// Prüft die Automatik, wenn Zwifts Vorauswahl nicht in der Mitte steht, an einer echten Mitschrift
// (01.12.2026, Anfahrt zur eigenen Route „London 25“): An der Kreuzung Big Ben / Knightsbridge /
// Classique sollte es rechts nach Classique gehen. Zwift folgte dort wieder seiner eigenen Route und
// hatte links (Big Ben) vorgewählt; die erste Taste schluckte Zwift. Ein → schob die Auswahl nur auf
// „geradeaus“, die Automatik drückte nicht nach, und man landete in Knightsbridge.
// Aufruf: node test/vorauswahl.mjs
import path from 'node:path';
import {ROOT, ownIdOf, startReplay, checker} from './replay.mjs';

const FIXTURE = path.join(ROOT, 'test', 'daten', 'anfahrt-london.jsonl');
const {check, abort, report} = checker('Vorauswahl');

async function run(port, preselect) {
    const srv = await startReplay(FIXTURE, port);
    try {
        const id = ownIdOf('London 25');
        check(!!id, 'Testroute „London 25“ vorhanden');
        check((await srv.call('/api/select', {own: id})).ok, 'eigene Route wählbar');
        check((await srv.call('/api/steer', {auto: true})).on === true, 'Automatik an');
        await srv.call('/api/nachspielen', {preselect});
        await srv.call('/api/nachspielen', {dropKeys: 1}); // wie am 01.12.: erste Taste ohne Wirkung
        const r = await srv.step(1000);
        const presses = srv.autoLog().filter(e => e.what === 'Tastendruck');
        return {sent: r.sent || [], presses, notes: srv.autoLog().map(e => e.what)};
    } finally { srv.stop(); }
}

try {
    // Wie in echt: Zwift hat links vorgewählt
    let {sent, presses, notes} = await run(8793, 0);
    const last = sent.at(-1);
    check(last?.zwift === 'rechts', 'von links aus bis „rechts“ weitergedrückt', JSON.stringify(sent));
    check(sent.every(s => s.dir === 'right'), 'nur → gedrückt', JSON.stringify(sent.map(s => s.dir)));
    check(presses.filter(p => p.confirmed).length === 2, 'zwei von Zwift gemeldete Schritte (links → geradeaus → rechts)',
        JSON.stringify(presses.map(p => ({key: p.key, confirmed: p.confirmed, zwift: p.zwiftDir}))));
    check(notes.some(n => /vorgemerkt\./.test(n) && /rechts/.test(n)), 'Meldung „Zwift hat rechts vorgemerkt“', JSON.stringify(notes));
    check(!notes.some(n => /statt/.test(n)), 'keine Meldung „… statt …“', JSON.stringify(notes));

    // Vorauswahl in der Mitte (bisheriger Normalfall): ein Schritt genügt, kein Drücken darüber hinaus
    ({sent, presses} = await run(8795, null));
    check(sent.at(-1)?.zwift === 'rechts', 'aus der Mitte „rechts“ vorgemerkt', JSON.stringify(sent));
    check(presses.filter(p => p.confirmed).length === 1, 'aus der Mitte nur ein gemeldeter Schritt',
        JSON.stringify(presses.map(p => ({key: p.key, confirmed: p.confirmed, zwift: p.zwiftDir}))));
} catch (e) { abort(e); }
report();
