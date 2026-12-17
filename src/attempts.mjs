// Versuche aus der Mitschrift (fahrt.jsonl): jede volle Runde einer Route ist ein Versuch.
// Regeln wie in der Spec „Was als Fahrt zählt“ (plaene/2026-12-16-datenseite.md):
// Sitzung = Zeilen ohne Pause über 10 min; Fahrt = zusammenhängender Abschnitt derselben Route in
// einer Sitzung; Versuch = Runde ab der Startlinie (lapPos ≈ 0, nie die Anfahrt) bis zum Beginn der
// nächsten Runde oder bis 99 % der Rundenlänge. Beginnt die Mitschrift mitten in der Runde (höchstens
// bei 50 %) und erreicht sie das Ziel, zählt sie als Teilrunde (partial). Nur lesen, nichts schreiben.
import fs from 'node:fs';
import crypto from 'node:crypto';
import {portalRoute} from './portal.mjs';

const SESSION_GAP = 10 * 60 * 1000;   // längere Pause beendet die Sitzung
const FLICKER = 60 * 1000;            // kürzere Einschübe anderer Routennamen gehören zur umgebenden Fahrt
const DONE = 0.99;                    // Anteil der Runde, ab dem sie als abgeschlossen gilt
const NEARLY = 0.90;                  // „fast vollständig“ bei direktem Wechsel auf eine andere eigene Route
const START_TOL = 30000;              // Rundenbeginn mitgeschrieben: lapPos höchstens 300 m (cm)
const PARTIAL_MAX = 0.5;              // Teilrunde: Mitschrift beginnt spätestens bei 50 % der Runde
const PARTIAL_ODO = 500;              // Teilrunde: Zwifts Streckenzähler beim Beginn höchstens Lage + 500 m
const BACK_TOL = 30000;               // kleine Rücksprünge der Positionsbestimmung (cm)
const SLACK = 30000;                  // Spielraum für Sprünge nach vorn über die gefahrene Strecke hinaus (cm)
const PORTAL_PREFIX = 'Climb Portal - ';

// Zeilen einer JSONL-Datei ab Byte fromByte, je Zeile mit dem Byte-Offset nach ihr (für den nächsten
// Lauf). Kaputte Zeilen werden übersprungen. Eine letzte Zeile ohne Zeilenende schreibt ZIDEKICK
// gerade noch: sie wird nicht geliefert und beim nächsten Mal ab demselben Offset neu gelesen.
export async function* readRows(file, fromByte = 0) {
    let stream;
    try {
        stream = fs.createReadStream(file, {start: fromByte});
        await new Promise((res, rej) => { stream.once('open', res); stream.once('error', rej); });
    } catch (e) {
        if (e.code === 'ENOENT') return;
        throw e;
    }
    let rest = Buffer.alloc(0), pos = fromByte;
    for await (const chunk of stream) {
        let buf = rest.length ? Buffer.concat([rest, chunk]) : chunk;
        let from = 0, nl;
        while ((nl = buf.indexOf(10, from)) !== -1) {
            const line = buf.toString('utf8', from, nl).trim();
            pos += nl + 1 - from;
            from = nl + 1;
            if (!line) continue;
            let row;
            try { row = JSON.parse(line); } catch { continue; }
            if (row && typeof row === 'object') yield {row, end: pos};
        }
        rest = buf.subarray(from);
    }
}

// Zeitpunkt einer Zeile: Zwifts Messzeit, sonst Schreibzeit
const timeOf = row => row.state?.measuredAt ?? row.t;
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const portalNames = new Map();
function portalName(id, row) {
    if (!portalNames.has(id)) {
        let name = null;
        try { name = portalRoute(id)?.name ?? null; } catch { /* Portaldaten fehlen */ }
        portalNames.set(id, name);
    }
    const r = row.route;
    return portalNames.get(id) || (r?.startsWith(PORTAL_PREFIX) ? r.slice(PORTAL_PREFIX.length) : r) || `Portal ${id}`;
}

// Zu welcher Route gehört eine Zeile? group null: zählt nie (Zufahrt zum Portal, Abfahrt, ohne Route).
// Eigene Route: Kennung aus der Zeile (ownId, seit der Datenseite mitgeschrieben) geht vor dem Namen,
// nach dem Namen nur bei alten Zeilen (ohne athlete, das jede neue Zeile trägt);
// Name immer der aktuelle aus eigene-routen.json, bei gelöschter Route der aus der Zeile.
// seenAs: Name zur Fahrtzeit (für spätere Neubauten nach Umbenennen, siehe ownRoutesWithArchive).
function classify(row, ownByName, ownById) {
    const s = row.state || {};
    if (s.portal && s.roadId >= 10000) {
        if (s.forward === false) return {seg: `portal-ab:${s.roadId}`, group: null};
        return {seg: `portal:${s.roadId}`, group: 'portal', routeKey: `portal:${s.roadId}`, portalId: s.roadId};
    }
    const name = row.route;
    if (row.ownId != null && row.ownId !== '') {
        const id = String(row.ownId);
        return {seg: `own:${id}`, group: 'own', routeKey: `own:${id}`, name: ownById.get(id)?.name ?? name ?? id, seenAs: name};
    }
    if (!name) return {seg: '', group: null};
    if (name.startsWith(PORTAL_PREFIX)) return {seg: `name:${name}`, group: null};
    // Name nur bei alten Zeilen (vor der Datenseite, ohne athlete): neue tragen ownId, wenn es eine eigene Route ist
    const own = 'athlete' in row ? null : ownByName.get(name);
    if (own) return {seg: `own:${own.id}`, group: 'own', routeKey: `own:${own.id}`, name: ownById.get(String(own.id))?.name ?? own.name, seenAs: name};
    return {seg: `zwift:${name}`, group: 'zwift', routeKey: `zwift:${name}`, name};
}

// Fingerabdruck einer eigenen Route (Version): sha1 der Wegpunkte (Straße, Lage x/z auf 1 m gerundet),
// 10 Zeichen. Gleiche Wegpunkte geben dieselbe Version; ein um mehr als etwa 1 m verschobener Punkt eine neue.
export function routeVersion(waypoints) {
    const key = (Array.isArray(waypoints) ? waypoints : [])
        .map(w => `${w?.road ?? ''}:${Math.round((+w?.x || 0) / 100)}:${Math.round((+w?.z || 0) / 100)}`).join(';');
    return crypto.createHash('sha1').update(key).digest('hex').slice(0, 10);
}

// Rundenlänge in m, logarithmisch auf 1 % gerundet (gleiche Länge ± 1 % = gleiche Version)
const lengthVersion = L => `L${Math.round(1.01 ** Math.round(Math.log(L / 100) / Math.log(1.01)))}`;

// Abschnitte (Sitzung, Route) aus den Zeilen; Zeilen mit replay (Nachspielmodus) zählen nicht.
// idx: Zeilen dieser Route; Einschübe anderer Routennamen unter FLICKER (Zwift meldet beim Fahren
// kurz Nachbarrouten) werden in die umgebende Fahrt übernommen, ihre Zeilen aber nicht ausgewertet.
function segments(rows, ownByName, ownById) {
    const raw = [];
    let session = 0, prevT = null, prevTime = null, cur = null;
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.replay) continue;
        const time = timeOf(row);
        if (!Number.isFinite(time)) continue;
        const t = Number.isFinite(row.t) ? row.t : time;
        if (prevT != null && (t - prevT > SESSION_GAP || time - prevTime > SESSION_GAP)) session++;
        prevT = t; prevTime = time;
        const c = classify(row, ownByName, ownById);
        if (!cur || cur.session !== session || cur.seg !== c.seg) {
            cur = {session, ...c, idx: [], from: t};
            raw.push(cur);
        }
        cur.idx.push(i);
    }
    // Dauer eines Abschnitts: bis zum nächsten Abschnitt derselben Sitzung
    raw.forEach((s, k) => { s.to = raw[k + 1]?.session === s.session ? raw[k + 1].from : s.from; });
    const segs = [];
    for (let k = 0; k < raw.length;) {
        const seg = {...raw[k], idx: [...raw[k].idx]};
        segs.push(seg);
        let j = k + 1;
        // kurze Einschübe überspringen, solange danach dieselbe Route wiederkommt
        for (;;) {
            let n = j, short = 0;
            while (n < raw.length && raw[n].session === seg.session && raw[n].seg !== seg.seg && short + raw[n].to - raw[n].from < FLICKER) {
                short += raw[n].to - raw[n].from;
                n++;
            }
            if (n === j || raw[n]?.session !== seg.session || raw[n].seg !== seg.seg) break;
            seg.idx.push(...raw[n].idx);
            seg.to = raw[n].to;
            j = n + 1;
        }
        k = j;
    }
    return segs;
}

// Runden eines Abschnitts: [{first, last, frac, closed, L, started, from, resumed}] mit Zeilenindizes;
// started: Beginn an der Startlinie mitgeschrieben, sonst from = Anteil der Runde bei der ersten Zeile
// (erste Runde eines Abschnitts); resumed: Runde nach Wechsel der Rundenlänge neu begonnen. Die Rundennummer der Positionsbestimmung taugt nicht
// (springt bei Routenwechseln und Neustarts zurück); entscheidend ist, dass lapPos stetig zur
// gefahrenen Strecke (state.distance) passt. Sprünge, die nicht dazu passen (Fehlortung für ein paar
// Zeilen), werden übergangen. closed: die nächste Runde hat an der Startlinie begonnen.
function lapsOf(rows, idx) {
    const laps = [];
    let cur = null, lastPos = 0, lastDist = null;
    const finish = () => { if (cur) laps.push({...cur, last: cur.closed ? cur.last : cur.peak}); cur = null; };
    for (const i of idx) {
        const tr = rows[i].track, d = rows[i].state?.distance;
        if (!tr || tr.phase !== 'lap' || tr.onRoute === false || !(tr.L > 0) || !Number.isFinite(tr.lapPos)) continue;
        const pos = Math.min(tr.lapPos, tr.L), atStart = pos <= START_TOL;
        const newLap = (resumed = false) => {
            cur = {started: atStart, resumed, from: pos / tr.L, first: i, peak: i, frac: pos / tr.L, L: tr.L, closed: false};
            lastPos = pos; lastDist = Number.isFinite(d) ? d : null;
        };
        if (!cur || Math.abs(tr.L - cur.L) > cur.L * 0.01) { const resumed = !!cur; finish(); newLap(resumed); continue; }
        // gefahrene Strecke seit der letzten passenden Zeile (cm); ohne Zwifts Zähler unbekannt.
        // Springt der Zähler zurück (neue Zwift-Aktivität), zählt er ab hier neu.
        if (Number.isFinite(d) && lastDist != null && d < lastDist) lastDist = d;
        const ridden = Number.isFinite(d) && lastDist != null ? (d - lastDist) * 100 : Infinity;
        const ahead = pos - lastPos, around = tr.L - lastPos + pos;
        if (ahead >= -BACK_TOL && ahead <= ridden * 1.2 + SLACK) {
            if (pos / tr.L > cur.frac) { cur.frac = pos / tr.L; cur.peak = i; }
            if (ahead > 0) lastPos = pos;
            if (Number.isFinite(d)) lastDist = d;
        } else if (atStart && Number.isFinite(ridden) && around <= ridden * 1.2 + SLACK) {
            cur.closed = true; cur.last = i;   // über die Startlinie in die nächste Runde
            finish(); newLap();
        }
        // sonst: Fehlortung, Zeile übergehen
    }
    finish();
    return laps;
}

// Nachschlagetabellen der eigenen Routen: nach Name (erster Eintrag) und Kennung (erster Eintrag je Kennung,
// die echte Route vor Platzhaltern aus dem Archiv)
function ownMaps(ownRoutes) {
    const ownByName = new Map(), ownById = new Map();
    for (const r of ownRoutes || []) {
        if (r?.name && !ownByName.has(r.name)) ownByName.set(r.name, r);
        if (r?.id != null && !ownById.has(String(r.id))) ownById.set(String(r.id), r);
    }
    return {ownByName, ownById};
}
// Zählt der Abschnitt s als Route? Zwift-Routen in einer Sitzung mit eigener Route sind Einstiegsroute (Anfahrt)
const counted = (s, withOwn) => !!s.group && !(s.group === 'zwift' && withOwn.has(s.session));
// Zeile auf der Route in einer Runde (nicht Anfahrt, Einrollen oder „Leaving Route“)
const onLap = row => { const tr = row?.track; return !!tr && tr.phase === 'lap' && tr.onRoute !== false && tr.offRoute !== true; };

// Strecke auf zählbaren Routen (für die abgebrochenen Runden der Datenseite): je Zeile i der Zuwachs seit der
// vorigen Zeile desselben Abschnitts, wenn beide in einer Runde auf der Route liegen; Regeln wie findAttempts
// (Gruppen, Einstiegsroute, Flackern: Einschübe unter FLICKER zählen zur umgebenden Route). Liefert ein Feld
// gleicher Länge wie rows mit {g, d (m), t (s), a (m)} oder undefined. Strecke aus Zwifts Zähler state.distance,
// Zeit aus state.time (sonst Messzeit), Höhenmeter aus state.climbing; springt ein Zähler zurück, zählt die Zeile nicht.
export function routeShares(rows, {ownRoutes = []} = {}) {
    const {ownByName, ownById} = ownMaps(ownRoutes);
    const segs = segments(rows, ownByName, ownById);
    const withOwn = new Set(segs.filter(s => s.group === 'own').map(s => s.session));
    const out = new Array(rows.length);
    for (const s of segs) {
        if (!counted(s, withOwn)) continue;
        let prev = null;
        for (const i of s.idx) {
            const row = rows[i];
            if (!onLap(row)) { prev = null; continue; }
            if (prev != null) {
                const a = rows[prev].state || {}, b = row.state || {};
                const d = num(b.distance) != null && num(a.distance) != null ? b.distance - a.distance : null;
                if (d != null && d >= 0) {
                    const st = num(b.time) != null && num(a.time) != null ? b.time - a.time : (timeOf(row) - timeOf(rows[prev])) / 1000;
                    const up = num(b.climbing) != null && num(a.climbing) != null ? b.climbing - a.climbing : 0;
                    out[i] = {g: s.group, d, t: Math.max(0, st), a: Math.max(0, up)};
                }
            }
            prev = i;
        }
    }
    return out;
}

// Versuche aus allen Zeilen der Mitschrift (in Dateireihenfolge). ownRoutes: Inhalt von eigene-routen.json.
// Die Zeilen müssen an einer Sitzungsgrenze beginnen (und enden): Nummerierung der Runden, Ausschluss
// der Einstiegsroute und „fast vollständig“ hängen von den Nachbarzeilen derselben Sitzung ab.
// Wer nur einen Teil der Mitschrift auswertet (Archiv-Import), setzt daher an einer Sitzungsgrenze auf.
export function findAttempts(rows, {ownRoutes = []} = {}) {
    const {ownByName, ownById} = ownMaps(ownRoutes);
    const segs = segments(rows, ownByName, ownById);
    // Einstiegsroute: Zwift-Routen in einer Sitzung mit eigener Route zählen nicht
    const withOwn = new Set(segs.filter(s => s.group === 'own').map(s => s.session));
    const out = [];
    const seen = new Set();   // Sitzung|Route schon in einem früheren Abschnitt gefahren
    segs.forEach((s, k) => {
        if (!counted(s, withOwn)) return;
        // nächster Abschnitt nach kurzen Einschüben (Zwift meldet beim Wechsel kurz andere Routen)
        let m = k + 1;
        while (segs[m + 1]?.session === s.session && segs[m].to - segs[m].from < FLICKER) m++;
        const next = segs[m];
        const toOtherOwn = next && next.session === s.session && next.group === 'own' && next.seg !== s.seg;
        const laps = lapsOf(rows, s.idx), found = [];
        const firstSeg = !seen.has(`${s.session}|${s.routeKey}`);
        seen.add(`${s.session}|${s.routeKey}`);
        laps.forEach((l, j) => {
            const done = l.closed || l.frac >= DONE;
            // Teilrunde: ab höchstens 50 % bis ins Ziel; Anteil beim Beginn auf 2 Stellen (mindestens 0,01).
            // Nur, wenn die Fahrt dort wirklich begann: erste Runde des ersten Abschnitts dieser Route in der
            // Sitzung, nicht nach Wechsel der Rundenlänge, und Zwifts Streckenzähler passt zur Lage.
            if (!l.started) {
                const r0 = rows[l.first], odo = r0.state?.distance, at = r0.track.lapPos / 100;
                const real = firstSeg && j === 0 && !l.resumed && (!Number.isFinite(odo) || odo <= at + PARTIAL_ODO);
                if (real && done && l.from <= PARTIAL_MAX) found.push({...l, nearly: false, partial: Math.max(0.01, Math.round(l.from * 100) / 100)});
                return;
            }
            // „fast vollständig“ nur für die letzte Runde direkt vor dem Wechsel
            const nearly = !done && j === laps.length - 1 && s.group === 'own' && toOtherOwn && l.frac >= NEARLY;
            if (done || nearly) found.push({...l, nearly});
        });
        found.forEach((l, j) => {
            const first = rows[l.first], name = s.group === 'portal' ? portalName(s.portalId, first) : s.name;
            const version = s.group === 'own' && first.ownVersion ? String(first.ownVersion) : lengthVersion(l.L);
            const start = timeOf(first), end = timeOf(rows[l.last]);
            out.push({key: `${s.routeKey}|${start}`, group: s.group, name, routeKey: s.routeKey, version,
                start, end, lap: j + 1, laps: found.length, nearly: l.nearly, firstRow: l.first, lastRow: l.last,
                ...(l.partial ? {partial: l.partial} : {}),
                ...(s.group === 'own' && s.seenAs ? {seenAs: s.seenAs} : {})});
        });
    });
    return out;
}
