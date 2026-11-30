// Lernt Wertungen nachträglich aus vorhandenen Zwift-Logs und der Mitschrift (data/fahrt.jsonl).
// Im laufenden Betrieb macht das der Server selbst; dieses Skript holt frühere Fahrten nach.
// Aufruf: node test/learn-from-logs.mjs
import fs from 'node:fs';
import path from 'node:path';
import {loadRoutes, defaultZwiftDataDir} from '../src/routes.mjs';
import {SegmentLearner, sampleFromState, TIMING} from '../src/learn.mjs';

const db = loadRoutes();
const learner = new SegmentLearner('data/wertungen.json');
const rows = fs.readFileSync('data/fahrt.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l));
const worldOf = new Map([...db.byHash.values()].map(r => [r.name, r]));
const history = [];
for (const r of rows) {
    const s = sampleFromState(r.state, r.t);
    const route = worldOf.get(r.route);
    if (s && route) history.push({...s, world: route.world, scale: route.heightScale});
}
history.sort((a, b) => a.t - b.t);
const logDir = path.join(defaultZwiftDataDir(), 'Logs');
let n = 0;
for (const f of fs.readdirSync(logDir).filter(f => /^Log.*\.txt$/.test(f))) {
    for (const line of fs.readFileSync(path.join(logDir, f), 'utf8').split(/\r?\n/)) {
        const m = line.match(TIMING);
        if (!m) continue;
        const endMs = +m[2] * 1000 + 1414016074400;
        const near = history.reduce((a, b) => Math.abs(b.t - endMs) < Math.abs(a.t - endMs) ? b : a, history[0]);
        if (!near || Math.abs(near.t - endMs) > 6000) continue;
        const e = learner.learn({hash: m[1], worldTime: +m[2], seconds: +m[3], history, world: near.world, heightScale: near.scale});
        n++;
        if (e) console.log(`gelernt: ${e.hash} (Welt ${e.world}), ${(e.len / 100).toFixed(0)} m, ${e.climb / 100} Hm`);
    }
}
console.log(`${n} Messungen ausgewertet, ${Object.keys(learner.entries).length} Wertungen bekannt.`);
