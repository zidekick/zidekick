// Baut eine Testfahrt für test/automatik.mjs aus den eigenen Mitschriften (data/fahrt.jsonl, data/automatik.log):
//   test/daten/auto-<name>.jsonl     Messungen samt Zwifts Abbiegefenster (zt)
//   test/daten/auto-<name>.json       Route, Einschaltzeit der Automatik und ihre damaligen Entscheidungen
//     mit Zwifts Ergebnis. Als Sollvorgabe taugen nur die, die Zwift genau so genommen hat und die zur
//     Route passen; falsche damalige Entscheidungen bekommen im Test eine eigene Sollvorgabe (soll).
// Aufruf: node tools/make-automatik-test.mjs <name> <Routenname> <von ISO-Zeit> <bis ISO-Zeit>
//   z. B. node tools/make-automatik-test.mjs cruising Cruising 2026-11-22T11:43:44Z 2026-11-22T12:28:00Z
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [name, routeName, fromIso, toIso] = process.argv.slice(2);
if (!toIso) { console.log('Aufruf: node tools/make-automatik-test.mjs <name> <Routenname> <von> <bis>'); process.exit(1); }
const from = Date.parse(fromIso), to = Date.parse(toIso);
const rows = [];
for (const l of fs.readFileSync(path.join(root, 'data', 'fahrt.jsonl'), 'utf8').split('\n')) {
    let o; try { o = JSON.parse(l); } catch { continue; }
    if (!(o.t >= from && o.t <= to)) continue;
    const {athleteId, measuredAt, ...state} = o.state || {};
    rows.push({t: o.t, state: o.state ? state : null, zt: o.zt ?? []});
}
const log = fs.readFileSync(path.join(root, 'data', 'automatik.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    .filter(e => { const t = Date.parse(e.t); return t >= from && t <= to + 15000; });
const decisions = [];
for (let i = 0; i < log.length; i++) {
    const e = log[i];
    if (!e.decision || !e.junction) continue;
    const next = log.slice(i + 1).find(x => /Zwift hat .* genommen/.test(x.what) || x.decision);
    const taken = next && !next.decision ? next.what.replace(/^Automatik: /, '') : null;
    decisions.push({t: Date.parse(e.t), junction: e.junction.replace(/#\d+$/, ''), zt: e.zt, key: e.decision.key, want: e.decision.want ?? null,
        label: e.decision.label ?? null, reason: e.decision.reason ?? null, zwift: taken,
        takenByZwift: !!taken && !taken.includes('statt') && !!e.decision.label && taken.includes(`(${e.decision.label})`)});
}
const autoOn = Date.parse(log.find(e => e.what.startsWith('Automatik an'))?.t ?? fromIso);
fs.writeFileSync(path.join(root, 'test', 'daten', `auto-${name}.jsonl`), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
fs.writeFileSync(path.join(root, 'test', 'daten', `auto-${name}.json`), JSON.stringify({route: routeName, autoOn, decisions}, null, 1) + '\n');
console.log(`${name}: ${rows.length} Zeilen, ${rows.filter(r => r.zt.length).length} mit Abbiegefenster, ${decisions.length} Entscheidungen, davon von Zwift so genommen: ${decisions.filter(d => d.takenByZwift).length}`);
