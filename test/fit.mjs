// Prüft den FIT-Leser: Rundreise mit dem Test-Encoder, ungültige Werte, kaputte Dateien und
// (wenn vorhanden) die neueste echte Zwift-Datei. Aufruf: node test/fit.mjs
import {checker} from './replay.mjs';
import {encodeFit} from './fitencode.mjs';
import {readFit, fitFiles} from '../src/fit.mjs';
import {findDataDir} from '../src/zwiftpaths.mjs';

const {check, abort, report} = checker('FIT-Leser');
const start = Date.UTC(2026, 11, 16, 8, 0, 0);
try {
    const recs = [
        {t: start, power: 180, hr: 120, cad: 85, speed: 28.8, dist: 0, alt: 12.4},
        {t: start + 1000, power: 200, hr: 121, cad: 86, speed: 30.2, dist: 8.4, alt: 12.8},
        {t: start + 2000, power: 0, hr: 122, cad: 0, speed: 0, dist: 8.4, alt: -3.2},
    ];
    const out = readFit(encodeFit({start, records: recs}));
    check(out.start === start, 'Startzeit', String(out.start));
    check(out.records.length === 3, 'Anzahl Records', String(out.records.length));
    recs.forEach((r, i) => {
        const o = out.records[i] || {};
        check(o.t === r.t, `Zeit ${i}`, String(o.t));
        for (const k of ['power', 'hr', 'cad']) check(o[k] === r[k], `${k} ${i}`, String(o[k]));
        check(Math.abs(o.speed - r.speed) < 0.1, `Tempo ${i}`, String(o.speed));
        check(Math.abs(o.dist - r.dist) < 0.01, `Strecke ${i}`, String(o.dist));
        check(Math.abs(o.alt - r.alt) < 0.2, `Höhe ${i}`, String(o.alt));
    });
    // FIT-Zeit zählt ab 1989-12-31T00:00:00Z
    const buf = encodeFit({start: Date.UTC(1989, 11, 31) + 5000, records: [{t: Date.UTC(1989, 11, 31) + 5000}]});
    const raw = buf.indexOf(Buffer.from([5, 0, 0, 0]), 14);
    check(raw > 0, 'FIT-Zeit in Sekunden seit 1989-12-31');
    check(readFit(buf).records[0].t === Date.UTC(1989, 11, 31) + 5000, 'FIT-Zeit zurückgerechnet');
    // ungültige Werte -> Feld fehlt
    const leer = readFit(encodeFit({start, records: [{t: start}]})).records[0];
    check(leer.t === start, 'Zeit bleibt');
    for (const k of ['power', 'hr', 'cad', 'speed', 'dist', 'alt']) check(!(k in leer), `ungültig: ${k} fehlt`, String(leer[k]));
    // kaputt
    for (const [name, b] of [['zu kurz', Buffer.alloc(5)], ['leer', Buffer.alloc(0)], ['keine FIT-Datei', Buffer.alloc(40, 7)], ['abgeschnitten', encodeFit({start, records: recs}).subarray(0, 30)]]) {
        let msg = null;
        try { readFit(b); } catch (e) { msg = e.message; }
        check(msg === 'FIT', `kaputt wirft Error('FIT'): ${name}`, String(msg));
    }
    // echte Datei, wenn vorhanden
    let real = null;
    try { const d = findDataDir().dir; if (d) real = fitFiles(d).sort((a, b) => b.mtime - a.mtime)[0]; } catch {}
    if (real) {
        const fs = await import('node:fs');
        const f = readFit(fs.readFileSync(real.file));
        check(f.records.length > 60, 'echte Datei hat > 60 Records', `${f.records.length} in ${real.file}`);
        check(f.start > Date.UTC(2015, 0, 1), 'echte Datei: Startzeit plausibel', String(f.start));
    } else console.log('Echte Zwift-Datei: übersprungen (keine gefunden).');
} catch (e) { abort(e); }
report();
