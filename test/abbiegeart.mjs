// Prüft die Zuordnung Möglichkeit → Taste an Kreuzungen, deren Möglichkeiten in Zwifts Tabelle nicht
// von links nach rechts stehen. Fahrt vom 25.11.2026, eigene Route „France one“: Auf Straße 26 in
// Frankreich (Abzweigung Ventoux Summit / Balloon Field) ging die Route geradeaus weiter, Zwift bot
// ['left_turn', 'straight'] an, das Navi drückte aber ← und Zwift bog nach Balloon Field ab.
// Aufruf: node test/abbiegeart.mjs
import {worldRoads} from '../src/worldroads.mjs';
import {decideWay, byKind} from '../src/autosteer.mjs';
import {checker} from './replay.mjs';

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

report();
