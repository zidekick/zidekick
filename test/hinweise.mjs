// Prüft die Abbiegehinweise einer eigenen Route an einer echten Fahrt (Makuri, 09.12.2026, Straße 6):
// An der Kreuzung Richtung Yumezi bleibt die Route auf ihrer Straße: Hinweis „geradeaus“ mit Pfeil
// (früher gar keiner). An der nächsten Kreuzung biegt sie rechts nach Farmland ab; Zwifts Kreuzungspunkt
// liegt dort 20 m vor dem Straßenwechsel der Route. Der Hinweis muss „rechts“ sein, nicht „geradeaus“.
// Aufruf: node test/hinweise.mjs
import path from 'node:path';
import {ROOT, ownIdOf, readRows, startReplay, checker} from './replay.mjs';

const FIXTURE = path.join(ROOT, 'test', 'daten', 'auto-makuri.jsonl');
const rows = readRows(FIXTURE);
const {check, abort, report} = checker('Abbiegehinweise');
let srv = null;
try {
    srv = await startReplay(FIXTURE, 8817);
    check((await srv.call('/api/select', {own: ownIdOf('Makuri IN&OUT')})).ok, 'eigene Route wählbar');
    const seen = [];
    let r;
    do {
        r = await srv.step(1);
        const g = r.status.guide, st = rows[r.pos - 1]?.state;
        if (g?.kind === 'turn' && st?.roadId === 6) seen.push({rt: st.roadTime, turn: g.turn, path: !!g.path});
    } while (r.pos < rows.length);
    const yumezi = seen.filter(x => x.rt > 0.76 && x.rt < 0.885), farm = seen.filter(x => x.rt > 0.92 && x.rt < 0.985);
    check(yumezi.length > 0 && yumezi.every(x => x.turn === 'geradeaus' && x.path), 'Straße 6, Kreuzung Yumezi: „geradeaus“ mit Pfeil',
        [...new Set(yumezi.map(x => x.turn))].join(', ') || 'kein Hinweis');
    check(farm.length > 0 && farm.every(x => x.turn === 'rechts' && x.path), 'Straße 6, Abzweigung Farmland: „rechts“ mit Pfeil',
        [...new Set(farm.map(x => x.turn))].join(', ') || 'kein Hinweis');
} catch (e) {
    abort(e);
} finally {
    srv?.stop();
}
report();
