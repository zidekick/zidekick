// Prüft die Zuordnung Möglichkeit → Taste an Kreuzungen, deren Möglichkeiten in Zwifts Tabelle nicht
// von links nach rechts stehen. Fahrt vom 25.11.2026, eigene Route „France one“: Auf Straße 26 in
// Frankreich (Abzweigung Ventoux Summit / Balloon Field) ging die Route geradeaus weiter, Zwift bot
// ['left_turn', 'straight'] an, das Navi drückte aber ← und Zwift bog nach Balloon Field ab.
// Aufruf: node test/abbiegeart.mjs
import fs from 'node:fs';
import path from 'node:path';
import {worldRoads, setRunning} from '../src/worldroads.mjs';
import {decideTurn, decideWay, byKind, junctionAt} from '../src/autosteer.mjs';
import {loadRoutes} from '../src/routes.mjs';
import {ownToRoute} from '../src/planner.mjs';
import {ROOT, checker} from './replay.mjs';

const {check, report} = checker('Abbiegeart');
const wr = worldRoads(10);
const state = {roadId: 26, roadTime: 0.4885, forward: true};
const zt = ['left_turn', 'straight'];

// Weg geradeaus weiter auf Straße 26 (Richtung Ventoux Summit)
const straight = decideWay(wr, state, {pieces: [{road: 26, fwd: true, b: 0.537}]}, zt);
check(straight.key === 'right' && straight.want === 'geradeaus', 'Frankreich, Straße 26: geradeaus = →', JSON.stringify(straight));
// Weg nach links auf Straße 1 (Balloon Field)
const left = decideWay(wr, state, {pieces: [{road: 26, fwd: true, b: 0.4905}, {road: 1, fwd: true, a: 0.2032, b: 0.5}]}, zt);
check(left.key === 'left' && left.want === 'links', 'Frankreich, Straße 26: Balloon Field = ←', JSON.stringify(left));

// In allen Welten: Reihenfolge nach Abbiegeart ist links → geradeaus → rechts
const RANK = {263: 0, 265: 1, 262: 2};
let bad = 0, n = 0;
for (let w = 1; w <= 17; w++) {
    let roads; try { roads = worldRoads(w); } catch { continue; }
    for (const m of roads?.markers || []) {
        n++;
        const r = byKind(m.opts).map(o => RANK[o.kind]);
        if (r.every(x => x != null) && new Set(r).size === r.length && r.some((x, i) => i && x < r[i - 1])) bad++;
    }
}
check(n > 1000 && bad === 0, 'alle Kreuzungen mit eindeutiger Abbiegeart von links nach rechts geordnet', `${n} Kreuzungen, ${bad} falsch`);

// Abzweigungen auf reine Laufwege (Watopia „Run Path“, „May Field“): Auf dem Rad bietet Zwift dort keine
// Wahl an. Die Tabelle darf dann kein Fenster melden, sonst drückte die Automatik ins Leere und meldete
// „nicht angenommen“ (Fahrt auf „Quick“ vom 11.12.2026). Beim Laufen bleiben sie Kreuzungen.
const RUNWAYS = [
    [{roadId: 0, roadTime: 0.378, forward: true}, 'Straße 0 → Run Path (52)'],
    [{roadId: 0, roadTime: 0.97, forward: true}, 'Straße 0 → Run Path (51)'],
    [{roadId: 1, roadTime: 0.025, forward: true}, 'Straße 1 → May Field (104)'],
    [{roadId: 1, roadTime: 0.07, forward: false}, 'Straße 1 → May Field (100)'],
];
const w1 = worldRoads(1);
for (const [st, name] of RUNWAYS) {
    const j = junctionAt(w1, st);
    check(!j || !j.zt.length, `Rad: kein Fenster an ${name}`, JSON.stringify(j));
}
setRunning(true);
for (const [st, name] of RUNWAYS) {
    const j = junctionAt(w1, st);
    check(j?.zt.length === 2, `Laufen: Fenster an ${name}`, JSON.stringify(j));
}
setRunning(false);
// Echte Rad-Abzweigung daneben bleibt (KOM / KOM Bypass)
check(junctionAt(w1, {roadId: 0, roadTime: 0.13, forward: true})?.zt.length === 2, 'Rad: Fenster an KOM / KOM Bypass');

// Gleich nach einem Straßenwechsel hängt die Lage auf der Route noch ein, zwei Messungen auf der alten
// Straße, Zwifts Fenster ist aber schon offen. Die Automatik meldete dann „Weg der Route unklar“ und
// drückte nicht (Fahrt auf „Cruising“ vom 13.12.2026, zwei Kreuzungen nacheinander vor dem Epic KOM).
const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'daten', 'strassenwechsel-cruising.json'), 'utf8'));
const cruising = ownToRoute(loadRoutes().byWorld.get(fx.route.world), fx.route);
for (const [road, key, want] of [[78, 'left', 'links'], [81, 'right', 'geradeaus']]) {
    const ds = fx.rows.filter(r => r.state.roadId === road).map(r => decideTurn(w1, cruising, r.state, r.track, r.zt));
    check(ds.length > 1 && ds.every(d => d.key === key && d.want === want),
        `nach dem Wechsel auf Straße ${road}: ${want}, schon ab der ersten Messung`, JSON.stringify(ds));
}

report();
