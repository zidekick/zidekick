// Prüft die Anfahrt zu einer eigenen Route an einer echten Mitschrift (23.11.2026, „Lightning“ in Watopia):
// 1. ← / → per Tipp an einer Kreuzung, für die Zwifts Log kein Abbiegefenster meldet (an dem Tag schrieb
//    Zwift gar keins). Der Tipp wurde abgewiesen, obwohl Zwift die Taste annimmt; jetzt gilt das Fenster
//    aus Zwifts Kreuzungstabelle.
// 2. „Weg zur Route“ im Höhenprofil: Er war bis zu 470 m zu lang, weil Zwifts Straßenposition nicht
//    gleichmäßig mit der Strecke läuft. Verglichen wird mit dem, was Zwifts Distanzzähler bis zum
//    Einrasten am Start tatsächlich gezählt hat.
// Aufruf: node test/anfahrt.mjs
import path from 'node:path';
import {ROOT, ownIdOf, readRows, startReplay, checker} from './replay.mjs';

const FIXTURE = path.join(ROOT, 'test', 'daten', 'anfahrt-lightning.jsonl');
const rows = readRows(FIXTURE);
const {check, abort, report} = checker('Anfahrt');
const m = cm => (cm / 100).toFixed(0) + ' m';

let srv = null;
try {
    srv = await startReplay(FIXTURE, 8791);
    const {call, step} = srv;
    let pos = 0;
    const stepTo = async idx => { const r = await step(idx - pos); pos = r.pos; return r; };
    const winIdx = rows.findIndex(r => r.note === 'Tabelle: Fenster offen');
    const id = ownIdOf('Lightning');
    check(!!id, 'Testroute „Lightning“ vorhanden');
    const sel = await call('/api/select', {own: id});
    check(sel.ok, 'eigene Route wählbar', JSON.stringify(sel));

    // 1. Kreuzung Power Islands / Seafoam Circuit: vor dem Fenster abgewiesen, im Fenster angenommen
    // stepTo(i): Zeilen bis i-1 sind nachgespielt
    let r = await stepTo(winIdx);
    check(!(r.status.zwiftTurns || []).length, 'vor der Kreuzung kein Fenster', JSON.stringify(r.status.zwiftTurns));
    let t = await call('/api/steer', {dir: 'left'});
    check(t.ok === false && /noch nicht/.test(t.reason || ''), 'Tipp vor der Kreuzung abgewiesen (sonst blättert Zwift in der Aktionsleiste)', JSON.stringify(t));
    r = await stepTo(winIdx + 1);
    check((r.status.zwiftTurns || []).length === 2, 'Fenster aus der Kreuzungstabelle, obwohl Zwifts Log keins meldet', JSON.stringify(r.status.zwiftTurns));
    // Wie bei der zweiten Fahrt am 23.11.: Zwift schluckt die erste Taste ohne Zeile im Log
    await call('/api/nachspielen', {dropKeys: 1});
    t = await call('/api/steer', {dir: 'left'});
    check(t.ok === true && t.confirmed === true, 'Tipp ← an der Kreuzung angenommen, obwohl Zwift die erste Taste schluckt', JSON.stringify(t));
    const presses = srv.autoLog().filter(e => e.what === 'Tastendruck');
    check(presses.length === 2 && !presses[0].confirmed && presses[1].confirmed && presses[1].try === 2,
        'nach 1 s ohne Meldung von selbst ein zweites Mal gedrückt', JSON.stringify(presses.map(p => ({try: p.try, confirmed: p.confirmed}))));
    r = await stepTo(pos + 1);
    const last = (r.sent || []).at(-1);
    check(last?.dir === 'left' && last?.zwift === 'links', 'Ersatz-Steuerung: ← gesendet, Zwift merkt links vor', JSON.stringify(last));

    // 2. Weg zur Route bis zum Einrasten am Start, verglichen mit Zwifts Distanzzähler
    const seen = [];
    let lock = null;
    for (let i = pos; i < rows.length; i++) {
        r = await stepTo(i + 1);
        const tr = r.status.track;
        if (tr?.u != null && !tr.offRoute) { lock = {d: rows[i].state.distance, u: tr.u}; break; }
        // erst nach dem Wenden: davor führt der Weg über die verpasste Kreuzung
        if (r.status.ahead && rows[i].t >= Date.parse('2026-11-23T09:00:15Z')) seen.push({d: rows[i].state.distance, join: r.status.ahead.join, t: rows[i].t,
            line: r.status.guide?.line || null, x: rows[i].state.x, z: rows[i].state.z});
    }
    // Der ganze Weg zum Start steht gestrichelt auf der Karte, nicht erst die letzten 2 km (11.12.2026)
    const lined = seen.filter(s => s.line && s.line.length >= 4);
    check(lined.length === seen.length && seen.length > 0, 'ganzer Weg zur Route als Linie fürs Navi', `${lined.length} von ${seen.length}`);
    if (lined.length) {
        const lineLen = l => { let s = 0; for (let k = 2; k < l.length; k += 2) s += Math.hypot(l[k] - l[k - 2], l[k + 1] - l[k - 1]); return s; };
        const bad = lined.find(s => Math.hypot(s.line[0] - s.x, s.line[1] - s.z) > 5000
            || Math.abs(lineLen(s.line) - s.join) > Math.max(5000, s.join * 0.05));
        const ends = lined.map(s => s.line.slice(-2));
        const drift = Math.max(...ends.map(e => Math.hypot(e[0] - ends[0][0], e[1] - ends[0][1])));
        check(!bad && drift < 5000, 'Linie beginnt beim Fahrer, endet am Start und ist so lang wie der Weg',
            bad ? `Abstand ${m(Math.hypot(bad.line[0] - bad.x, bad.line[1] - bad.z))}, Linie ${m(lineLen(bad.line))}, Weg ${m(bad.join)}` : `Ende wandert ${m(drift)}`);
    }
    check(lock != null, 'am Start eingerastet');
    check(seen.length > 50, 'Weg zur Route während der Anfahrt angezeigt', String(seen.length));
    if (lock) {
        let worst = null;
        for (const s of seen) {
            const real = (lock.d - s.d) * 100 - lock.u; // Zwifts Distanz in m, Weg in cm
            const err = Math.abs(s.join - real);
            if (!worst || err > worst.err) worst = {...s, real, err};
        }
        check(worst.err < 4000, 'Weg zur Route stimmt auf 40 m mit der gefahrenen Strecke',
            `schlimmste Stelle ${new Date(worst.t + 3600e3).toISOString().slice(11, 19)}: angezeigt ${m(worst.join)}, gefahren ${m(worst.real)}`);
        const entryT = rows.find(x => x.note === 'Einfahrt Strasse 200')?.t ?? Infinity;
        const entry = seen.find(s => s.t >= entryT);
        if (entry) {
            const real = (lock.d - entry.d) * 100 - lock.u;
            check(Math.abs(entry.join - real) < 2500, 'auf Straße 200 (ungleichmäßige Straßenposition): Weg stimmt auf 25 m', `angezeigt ${m(entry.join)}, gefahren ${m(real)}`);
        }
    }
} catch (e) {
    abort(e);
} finally {
    srv?.stop();
}

// 3. Automatik auf der Anfahrt: folgt dem angezeigten Weg zur Route und drückt an der Kreuzung
//    Power Islands / Seafoam Circuit selbst ← (damals verpasst, danach gewendet)
srv = null;
try {
    srv = await startReplay(FIXTURE, 8792);
    const {call, step} = srv;
    check((await call('/api/select', {own: ownIdOf('Lightning')})).ok, 'Automatik: eigene Route wählbar');
    let r = await step(5);
    check((await call('/api/steer', {auto: true})).on === true, 'Automatik auf der Anfahrt einschaltbar');
    r = await step(1);
    check(r.status.auto?.on === true && r.status.auto?.onWay === true && !r.status.auto?.armed,
        'Automatik auf der Anfahrt zuständig (folgt dem Weg zur Route)', JSON.stringify(r.status.auto));
    const winIdx = rows.findIndex(x => x.note === 'Tabelle: Fenster offen');
    r = await step(winIdx + 3 - r.pos);
    const sent = (r.sent || []).filter(s => s.source !== 'tap');
    check(sent.length >= 1 && sent[0].dir === 'left' && sent[0].zwift === 'links', 'an der Kreuzung selbst ← gedrückt, Zwift merkt links vor', JSON.stringify(sent));
    const note = srv.autoLog().find(e => /^Automatik: ←/.test(e.what));
    check(note?.onWay === true && /Seafoam|Power/i.test(note.decision?.label || ''), 'Entscheidung nach dem Weg zur Route', JSON.stringify(note));
} catch (e) {
    abort(e);
} finally {
    srv?.stop();
}
report();
