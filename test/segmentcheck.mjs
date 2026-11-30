// Prüft die Lage der Wertungen gegen Zwifts eigene Zeitmessung.
// Zwifts Log meldet, wann man die Ziellinie einer Wertung überfährt und wie lange man gebraucht
// hat. Zusammen mit der Mitschrift (data/fahrt.jsonl) ergibt das, wo auf der Strecke die Wertung
// wirklich begann und endete. Aufruf: node test/segmentcheck.mjs
import fs from 'node:fs';
import path from 'node:path';
import {loadRoutes, defaultZwiftDataDir} from '../src/routes.mjs';
import {Tracker} from '../src/tracker.mjs';
import {SegmentLearner} from '../src/learn.mjs';

const db = loadRoutes(undefined, new SegmentLearner('data/wertungen.json').byWorld());
const rows = fs.readFileSync('data/fahrt.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l));
const logDir = path.join(defaultZwiftDataDir(), 'Logs');
let checked = 0, ok = 0;
for (const f of fs.readdirSync(logDir).filter(f => /^Log.*\.txt$/.test(f))) {
    const file = path.join(logDir, f);
    const day = new Date(fs.statSync(file).mtimeMs); // Logzeilen tragen nur die Uhrzeit: Datum der Datei nehmen
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\[(\d+):(\d+):(\d+)\] TIMING ARCH: Player .* passed finish line of segment (-?\d+) at time [\d.]+ in ([\d.]+) s/);
        if (!m) continue;
        const end = new Date(day); end.setHours(+m[1], +m[2], +m[3], 0);
        if (end > day) end.setDate(end.getDate() - 1);
        const tEnd = end.getTime(), tStart = tEnd - m[5] * 1000;
        const near = t => rows.reduce((a, b) => Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a);
        const rEnd = near(tEnd), rStart = near(tStart);
        if (Math.abs(rEnd.t - tEnd) > 5000) continue; // zu dieser Zeit lief keine Mitschrift
        const route = [...db.byHash.values()].find(r => r.name === rEnd.route);
        if (!route) continue;
        // Lage neu bestimmen (die Mitschrift kann aus einer älteren Programmversion stammen)
        const lage = row => {
            const s = new Tracker(route).update(row.state, row.t);
            if (s.u == null) return null;
            return s.u < s.L0 ? {track: 'Anfahrt', d: s.u} : {track: 'Runde', d: s.lapPos};
        };
        const a = lage(rStart), b = lage(rEnd);
        if (!a || !b) continue;
        const segs = b.track === 'Anfahrt' ? route.leadinSegments : route.segments;
        // Das Ende der Wertung kann genau auf dem Übergang Anfahrt -> Runde liegen
        const endD = b.track === 'Runde' && a.track === 'Anfahrt' ? route.leadin.length : b.d;
        const list = a.track === 'Anfahrt' ? route.leadinSegments : segs;
        const hit = list.find(g => Math.abs(g.to - endD) < 6000 || Math.abs(g.from - a.d) < 6000);
        checked++;
        if (hit) ok++;
        console.log(`${m[1]}:${m[2]}:${m[3]} ${route.name} [${m[4]}]: Zwift maß ${m[5]} s, laut Mitschrift von ${a.track} ${(a.d / 100).toFixed(0)} m bis ${b.track} ${(b.d / 100).toFixed(0)} m` +
            ` | App: ${hit ? `${hit.kind} ${(hit.from / 100).toFixed(0)}–${(hit.to / 100).toFixed(0)} m  OK` : 'keine passende Wertung  FEHLT'}`);
    }
}
console.log(`\n${ok} von ${checked} gemessenen Wertungen liegen in der App an der richtigen Stelle (±60 m).`);
