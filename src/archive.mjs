// Fahrtenarchiv: jede erkannte Runde (Versuch, src/attempts.mjs) als kompakte Datei in <Datenordner>/fahrten/.
// Werte aus Zwifts FIT-Datei derselben Fahrt (Sekundenwerte), sonst aus der Mitschrift (alle 2 s).
// Das Archiv ist abgeleitet und jederzeit aus fahrt.jsonl neu baubar (gehört nicht zu den persönlichen Daten).
// Regeln: plaene/2026-12-16-datenseite.md, Abschnitte „Was als Fahrt zählt“, „Werte“, „FTP und Gewicht“.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {readRows, findAttempts, routeShares} from './attempts.mjs';
import {readFit, fitFiles} from './fit.mjs';
import {stats, ascent} from './ridestats.mjs';
import {COURSE_TO_WORLD, logCollector, updateActivities, loadActivities} from './activities.mjs';

export const ARCHIVE_VERSION = 1;
export {COURSE_TO_WORLD};

const SESSION_GAP = 10 * 60 * 1000;   // wie in attempts.mjs: längere Pause beendet die Sitzung
const FIT_COVER = 0.8;                // FIT-Datei passt, wenn sie den Versuch zu 80 % mit Sekunden abdeckt
const HOLD = 5000;                    // Messwert gilt höchstens so lange bis zum nächsten (ms)
const FIT_LATE = 24 * 60 * 60 * 1000; // FIT-Datei entsteht am Ende der Fahrt: später geschriebene gehören nicht dazu
const STAND = 'stand.json';
const ID = /^[0-9a-f]{12}$/;

const timeOf = row => row.state?.measuredAt ?? row.t;
const idOf = key => crypto.createHash('sha1').update(key).digest('hex').slice(0, 12);
const tick = () => new Promise(res => setImmediate(res));
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round = (v, d = 0) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

function readJSON(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
// Schreiben über eine Zwischendatei, damit Leser nie eine halbe Datei sehen
function writeJSON(file, obj) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, file);
}

// Messpunkte [tMs, Wert] auf ein 1-s-Raster ab t0 (len Sekunden). Ein Wert gilt bis zum nächsten
// Messpunkt, höchstens HOLD; danach fill. Vor dem ersten Messpunkt gilt der erste.
function onGrid(samples, t0, len, fill = null) {
    const out = new Array(len).fill(fill);
    if (!samples.length) return out;
    let k = 0;
    for (let i = 0; i < len; i++) {
        const t = t0 + i * 1000;
        while (k + 1 < samples.length && samples[k + 1][0] <= t) k++;
        const [ts, v] = samples[k];
        if (t < ts) out[i] = k === 0 && ts - t <= HOLD ? v : fill;
        else out[i] = t - ts <= HOLD ? v : fill;
    }
    return out;
}

// Mittel der Werte in sec[from..to) (null zählt nicht); ohne Werte null
function mean(sec, from = 0, to = sec.length, skipZero = false) {
    let s = 0, n = 0;
    for (let i = from; i < to; i++) {
        const v = sec[i];
        if (v == null || (skipZero && v === 0)) continue;
        s += v; n++;
    }
    return n ? s / n : null;
}
// häufigster Wert (für den Gang)
function mode(sec, from, to) {
    const c = new Map();
    let best = null, bn = 0;
    for (let i = from; i < to; i++) {
        const v = sec[i];
        if (v == null) continue;
        const n = (c.get(v) || 0) + 1;
        c.set(v, n);
        if (n > bn) { bn = n; best = v; }
    }
    return best;
}
// Reihe ohne jeden Wert über 0 (kein Sensor) zählt als fehlend
const present = sec => sec.some(v => v != null && v > 0);

// Lesepuffer der FIT-Dateien für einen Lauf von updateArchive
function fitCache(zwiftDataDir) {
    const files = (zwiftDataDir && fitFiles(zwiftDataDir)) || [];
    const parsed = new Map();
    const load = f => {
        if (!parsed.has(f.file)) {
            let fit = null;
            try { fit = readFit(fs.readFileSync(f.file)); } catch { /* keine oder kaputte FIT-Datei */ }
            parsed.set(f.file, fit);
        }
        return parsed.get(f.file);
    };
    // Sekunden der passenden Datei im Zeitraum [start, end], sonst null
    return (start, end) => {
        const need = Math.max(1, (end - start) / 1000) * FIT_COVER;
        let best = null;
        for (const f of files) {
            if (f.mtime < start) continue;   // vor dem Versuch zuletzt geschrieben: kann ihn nicht enthalten
            if (f.mtime > end + FIT_LATE) continue;   // über 24 h danach geschrieben: andere Fahrt, nicht lesen
            const fit = load(f);
            if (!fit || !fit.records.length || fit.records[0].t > end || fit.records.at(-1).t < start) continue;
            const recs = fit.records.filter(r => r.t >= start && r.t <= end);
            if (recs.length >= need && (!best || recs.length > best.length)) best = recs;
        }
        return best;
    };
}

// Wertungen (row.seg) im Versuch: Start und Ziel nach Namen paaren; Lage in m ab Versuchsstart.
// Ein Ziel kann nochmals mit gleichem Zeitpunkt kommen (Nachtrag „NEW PR!“): dann nur pr übernehmen.
function segments(rows, start, end, posAt) {
    const seen = new Map(), open = new Map(), out = [];
    for (const row of rows) {
        for (const s of Array.isArray(row.seg) ? row.seg : []) {
            if (!s || !s.name || !Number.isFinite(s.t) || s.t < start || s.t > end) continue;
            const k = `${s.name}|${s.phase}|${s.t}`;
            if (seen.has(k)) { const o = seen.get(k); if (o && s.pr === true) o.pr = true; continue; }
            seen.set(k, null);
            if (s.phase === 'start') { open.set(s.name, s.t); continue; }
            if (s.phase !== 'finish') continue;
            const seconds = num(s.seconds);
            let from = open.get(s.name);
            open.delete(s.name);
            if (from == null && seconds != null && s.t - seconds * 1000 >= start) from = s.t - seconds * 1000;
            const at = from == null ? null : posAt(from), to = posAt(s.t);
            const o = {name: s.name, at: round(at), len: at == null ? null : round(to - at), seconds, watts: num(s.watts), pr: s.pr === true};
            seen.set(k, o);
            out.push(o);
        }
    }
    return out;
}

// Archivsatz zu einem Versuch a aus den Zeilen seiner Sitzung
function buildRecord(a, rows, fitFor, defaults) {
    const rs = rows.slice(a.firstRow, a.lastRow + 1).filter(r => r && !r.replay && Number.isFinite(timeOf(r)));
    const {start, end} = a;
    const len = Math.max(1, Math.round((end - start) / 1000));
    const fit = fitFor(start, end);
    const S = (list, get) => list.map(x => [x.t, get(x)]).filter(([, v]) => num(v) != null);
    // Mitschrift immer; FIT (Sekundenwerte) geht vor. Deckt die FIT-Datei nur 80–99 % ab, kommen die
    // Sekunden der Lücken aus der Mitschrift (keine Null-Delle bei Watt, Puls usw.).
    const log = rs.map(r => ({t: timeOf(r), power: r.state?.power, hr: r.state?.heartrate, cad: r.state?.cadence, speed: r.state?.speed,
        dist: r.state?.distance, alt: num(r.state?.altitude) == null ? null : r.state.altitude / 100}));
    const fsrc = fit ? fit.map(r => ({t: r.t, power: r.power ?? 0, hr: r.hr, cad: r.cad, speed: r.speed, dist: r.dist, alt: r.alt})) : [];
    const grid = get => {
        const l = onGrid(S(log, get), start, len);
        if (!fit) return {g: l, f: null, l};
        const f = onGrid(S(fsrc, get), start, len);
        return {g: f.map((v, i) => v ?? l[i]), f, l};
    };
    const power = grid(x => x.power).g.map(v => v ?? 0);
    const hr = grid(x => x.hr).g;
    const cad = grid(x => x.cad).g;
    const speed = grid(x => x.speed).g;
    // Höhe: FIT und Mitschrift haben verschiedene Nullpunkte, daher nicht mischen; Lücken halten den letzten Wert
    const alt = fit ? onGrid(S(fsrc, x => x.alt), start, len) : grid(x => x.alt).g;
    if (fit) for (let i = 1; i < len; i++) if (alt[i] == null) alt[i] = alt[i - 1];
    const gear = onGrid(rs.map(r => [timeOf(r), num(r.gear)]).filter(([, v]) => v != null), start, len);
    // gefahrene Strecke je Sekunde ab Start (m): Zuwachs aus dem FIT-Zähler, in Lücken aus Zwifts Zähler
    // der Mitschrift; springt ein Zähler zurück (neue Aktivität), zählt diese Sekunde nicht
    const D = grid(x => x.dist), odo = new Array(len).fill(0);
    const step = (s, i) => (s && s[i] != null && s[i - 1] != null && s[i] >= s[i - 1] ? s[i] - s[i - 1] : null);
    for (let i = 1; i < len; i++) odo[i] = odo[i - 1] + (step(D.f, i) ?? step(D.l, i) ?? 0);
    const odoTotal = odo[len - 1];
    // Rundenlänge aus der Mitschrift; volle Runde: Strecke = Rundenlänge, Position darauf skaliert.
    // Teilrunde: gefahren ab off (m, Lage beim Beginn der Mitschrift) bis zur Startlinie; pos ist immer
    // die Lage in der Runde, damit km und q zu vollen Runden passen (fehlende erste km bleiben leer).
    const lapLen = (rs[0]?.track?.L ?? 0) / 100;
    const off = a.partial && lapLen > 0 ? Math.min(lapLen, Math.max(0, (rs[0]?.track?.lapPos ?? 0) / 100)) : 0;
    const full = !a.nearly && lapLen > 0;
    const dist = full ? lapLen - off : odoTotal;
    const scale = full && odoTotal > 0 ? dist / odoTotal : 1;
    const pos = odoTotal > 0 ? odo.map(d => off + Math.min(dist, d * scale)) : odo.map((_, i) => off + dist * i / len);
    const posAt = t => pos[Math.max(0, Math.min(len - 1, Math.floor((t - start) / 1000)))];

    // FTP und Gewicht: aus der Fahrt (Zwift-Profil), sonst Vorgabe für ältere Fahrten
    const ath = rs.find(r => num(r.athlete?.ftp) > 0)?.athlete;
    const kgRow = rs.find(r => num(r.athlete?.kg) > 0)?.athlete?.kg;
    const ftp = num(ath?.ftp) ?? num(defaults?.ftp) ?? null;
    const kg = num(kgRow) ?? num(defaults?.kg) ?? null;

    // Höhenmeter: Zwifts Zähler (Summe der Zunahmen, falls er neu beginnt), sonst Anstiege der Höhe
    const climbs = rs.map(r => num(r.state?.climbing)).filter(v => v != null);
    let up = null;
    if (climbs.length >= 2) { up = 0; for (let i = 1; i < climbs.length; i++) if (climbs[i] > climbs[i - 1]) up += climbs[i] - climbs[i - 1]; }
    else if (present(alt.map(v => (v == null ? null : 1)))) up = ascent(alt.filter(v => v != null));

    const hasW = present(power), hasH = present(hr), hasC = present(cad), hasV = present(speed), hasG = gear.some(v => v != null);
    const st = stats({power: hasW ? power : [], hr: hr.map(v => v ?? 0), speed: speed.map(v => v ?? 0)}, ftp, kg);
    const zones = ftp > 0 && hasW ? st.zones : null;
    delete st.zones;
    for (const k of ['np', 'if', 'maxW', 'maxH', 'maxV']) st[k] = round(st[k], k === 'if' ? 3 : 1);
    for (const k of Object.keys(st.best)) st.best[k] = round(st.best[k], 1);

    // je Kilometer (laufende Zeit am Ende des km) und je 250 m (Watt fürs Zonenband)
    const bins = (size) => {
        const n = Math.max(1, Math.ceil((off + dist) / size - 1e-9)), from = new Array(n).fill(-1), to = new Array(n).fill(-1);
        for (let i = 0; i < len; i++) {
            const k = Math.min(n - 1, Math.floor(pos[i] / size));
            if (from[k] < 0) from[k] = i;
            to[k] = i + 1;
        }
        return {n, from, to};
    };
    const K = bins(1000), km = [];
    let lastT = off > 0 ? null : 0;   // vor dem Beginn einer Teilrunde: keine Zeit
    for (let k = 0; k < K.n; k++) {
        const f = K.from[k], t = K.to[k];
        if (f < 0) { km.push({t: lastT, v: null, w: null, h: null, c: null, a: null}); continue; }
        lastT = k === K.n - 1 ? len : t;
        const e = {t: lastT, v: hasV ? round(mean(speed, f, t), 1) : null, w: hasW ? round(mean(power, f, t)) : null,
            h: hasH ? round(mean(hr, f, t, true)) : null, c: hasC ? round(mean(cad, f, t)) : null, a: round(alt[t - 1], 1)};
        if (hasG) e.g = mode(gear, f, t);
        km.push(e);
    }
    const Q = bins(250), q = [];
    for (let k = 0; k < Q.n; k++) q.push({w: hasW && Q.from[k] >= 0 ? round(mean(power, Q.from[k], Q.to[k])) : null});

    // Welt aus Zwifts courseId der Zeilen (für den Weltfilter der Datenseite)
    const course = rs.find(r => num(r.state?.courseId) != null)?.state.courseId;
    const world = COURSE_TO_WORLD[course] ?? null;

    return {
        v: ARCHIVE_VERSION, key: a.key, group: a.group, name: a.name, ...(a.seenAs ? {seenAs: a.seenAs} : {}), routeKey: a.routeKey, version: a.version,
        start, end, lap: a.lap, laps: a.laps, nearly: a.nearly, ...(a.partial ? {partial: a.partial, from: round(off)} : {}), world,
        source: fit ? 'fit' : 'mitschrift',
        ftp, kg, ftpFrom: num(ath?.ftp) > 0 ? 'fahrt' : 'vorgabe',
        time: round((end - start) / 1000), dist: round(dist), ascent: round(up),
        avg: {v: hasV ? round(mean(speed), 1) : null, w: hasW ? round(mean(power), 1) : null,
            h: hasH ? round(mean(hr, 0, len, true)) : null, c: hasC ? round(mean(cad)) : null},
        stats: st, zones, km, q, segs: segments(rs, start, end, posAt),
    };
}

// Eine Sitzung (Zeilen) auswerten und ihre Versuche schreiben; liefert die Kennungen
function storeSession(rows, ctx) {
    const ids = [];
    if (!rows.length) return ids;
    for (const a of findAttempts(rows, {ownRoutes: ctx.ownRoutes})) {
        const rec = buildRecord(a, rows, ctx.fitFor, ctx.defaults);
        const id = idOf(a.key), file = path.join(ctx.dir, id + '.json'), txt = JSON.stringify(rec);
        let old = null;
        try { old = fs.readFileSync(file, 'utf8'); } catch { /* neu */ }
        if (old == null) ctx.added++;
        if (old !== txt) writeJSON(file, rec);
        ids.push(id);
    }
    return ids;
}

const running = new Map();

// fahrt.jsonl ab dem Merker fahrten/stand.json lesen und neue Versuche archivieren.
// Der Merker zeigt auf den Beginn der letzten, womöglich noch laufenden Sitzung: sie wird beim
// nächsten Mal erneut ausgewertet (gleiche Dateinamen, Überzähliges entfernt). Eine Sitzung gilt als
// abgeschlossen, wenn die nächste Zeile über 10 min später kommt oder die letzte über 10 min alt ist.
// rebuild: alles ab Byte 0 neu (nach Änderung der Vorgaben für ältere Fahrten).
// Danach die ganzen Zwift-Aktivitäten (activities.mjs) aus denselben Zeilen und den FIT-Dateien.
// Ergebnis {added, activities: {count, fitRead}}.
export function updateArchive(opts) {
    const key = path.resolve(opts.dataDir);
    const prev = running.get(key) || Promise.resolve();
    const job = prev.catch(() => {}).then(() => update(opts));
    running.set(key, job);
    job.finally(() => { if (running.get(key) === job) running.delete(key); }).catch(() => {});
    return job;
}

async function update({dataDir, zwiftDataDir, ownRoutes = [], defaults = {}, yieldEvery = 2000, rebuild = false, now = Date.now()}) {
    const dir = path.join(dataDir, 'fahrten');
    fs.mkdirSync(dir, {recursive: true});
    const standFile = path.join(dir, STAND);
    const stand = readJSON(standFile);
    let size = 0;
    try { size = fs.statSync(path.join(dataDir, 'fahrt.jsonl')).size; } catch { /* noch keine Mitschrift */ }
    // Mitschrift kleiner als der Merker: ersetzt, gekürzt oder fehlt, also von vorn
    const shrunk = !rebuild && stand?.version === ARCHIVE_VERSION && Number.isFinite(stand.offset) && size < stand.offset;
    // ohne gültige Aktivitätenliste (erster Lauf dieser Version) ebenfalls von vorn: sie braucht alle Sitzungen
    const full = rebuild || !stand || stand.version !== ARCHIVE_VERSION || !Number.isFinite(stand.offset) || shrunk || !loadActivities(dataDir);
    const ctx = {dir, ownRoutes, defaults, fitFor: fitCache(zwiftDataDir), added: 0};
    const from = full ? 0 : stand.offset;
    const before = full ? listIds(dir) : new Set(stand.openIds || []);   // dürfen wegfallen, wenn nicht neu erzeugt
    const made = new Set();
    const acts = logCollector();
    // Zeilen einer Sitzung erst nach ihrem Ende an die Aktivitäten: Anteile auf Routen brauchen die ganze Sitzung
    const collect = rows => { const sh = routeShares(rows, {ownRoutes}); rows.forEach((r, i) => acts.add(r, sh[i])); };

    let session = [], sessionStart = from, lastEnd = from, prevT = null, prevTime = null, lastT = null, firstTime = null, n = 0;
    for await (const {row, end} of readRows(path.join(dataDir, 'fahrt.jsonl'), from)) {
        // Sitzungsgrenze genau wie in attempts.mjs (Nachspielzeilen und Zeilen ohne Zeit zählen nicht)
        const time = timeOf(row);
        if (!row.replay && Number.isFinite(time)) {
            const t = Number.isFinite(row.t) ? row.t : time;
            if (prevT != null && (t - prevT > SESSION_GAP || time - prevTime > SESSION_GAP)) {
                for (const id of storeSession(session, ctx)) made.add(id);
                collect(session);
                session = [];
                sessionStart = lastEnd;
            }
            prevT = t; prevTime = time; lastT = t;
            if (firstTime == null) firstTime = time;
        }
        session.push(row);
        lastEnd = end;
        if (++n % yieldEvery === 0) await tick();
    }
    const ids = storeSession(session, ctx);
    collect(session);
    for (const id of ids) made.add(id);
    const finished = lastT == null || now - lastT > SESSION_GAP;
    // Sätze, die beim erneuten Auswerten nicht mehr entstehen (z. B. Zwift-Route wird zur Einstiegsroute).
    // Gekürzte oder fehlende Mitschrift: ältere Fahrten bleiben (dafür ist das Archiv da), entfallen
    // dürfen nur Sätze ab der ersten gelesenen Zeile; ohne Zeilen keiner.
    const gone = id => {
        if (made.has(id)) return false;
        if (!shrunk) return true;
        const start = readJSON(path.join(dir, id + '.json'))?.start;
        return firstTime != null && Number.isFinite(start) && start >= firstTime;
    };
    for (const id of before) if (gone(id)) fs.rmSync(path.join(dir, id + '.json'), {force: true});
    // Aktivitäten vor dem Merker: ältere bleiben gespeichert, ab der ersten gelesenen Zeile neu (laufende Fahrt erst später)
    const activities = await updateActivities({dataDir, zwiftDataDir, logActs: acts.done(now, defaults), readFrom: firstTime,
        defaults, rebuild, now});
    writeJSON(standFile, {version: ARCHIVE_VERSION, offset: finished ? lastEnd : sessionStart, openIds: finished ? [] : ids});
    return {added: ctx.added, activities};
}

function listIds(dir) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { /* noch kein Archiv */ }
    return new Set(names.filter(f => ID.test(f.slice(0, -5)) && f.endsWith('.json')).map(f => f.slice(0, -5)));
}

// Alle Archivsätze ohne km/q, nach Start geordnet; id = Dateiname ohne .json
// Zustand des Archivs für die Datenseite: running = ein Lauf ist im Gang (oder folgt gleich);
// pending = ein Lauf steht aus, kann aber gerade nicht beginnen (während einer Fahrt): Neuaufbau nach
// geänderter Vorgabe oder erster Lauf noch nicht geschehen. on = Archivierung überhaupt erlaubt.
export function archiveState(a, on = true) {
    const running = !!(a.running || a.again);
    return {running, pending: !!on && !running && !!(a.rebuild || !a.ran)};
}

export function listRecords(dataDir) {
    const dir = path.join(dataDir, 'fahrten'), out = [];
    for (const id of listIds(dir)) {
        const rec = readJSON(path.join(dir, id + '.json'));
        if (!rec || rec.v !== ARCHIVE_VERSION) continue;
        const {km, q, ...rest} = rec;
        out.push({id, ...rest});
    }
    return out.sort((a, b) => a.start - b.start);
}

// Eigene Routen für updateArchive, ergänzt um Namen aus dem Archiv: gelöschte eigene Routen (Platzhalter
// {id, name} mit dem gespeicherten Namen) und frühere Namen umbenannter Routen. So bleiben alte Zeilen
// ohne ownId auch bei einem Neubau unter ihrer Kennung. Echte Routen stehen vorn und gehen vor.
export function ownRoutesWithArchive(dataDir, ownRoutes = []) {
    const list = [...(ownRoutes || [])], names = new Set(list.map(r => r?.name));
    for (const r of listRecords(dataDir)) {
        if (r.group !== 'own' || typeof r.routeKey !== 'string' || !r.routeKey.startsWith('own:')) continue;
        const id = r.routeKey.slice(4);
        for (const n of [r.seenAs, r.name]) if (n && !names.has(n)) { names.add(n); list.push({id, name: n}); }
    }
    return list;
}

// Versionen der Fahrten einer Route (nach Start geordnet) für die Datenseite; setzt r.version einheitlich,
// ohne das Archiv zu ändern. Altfahrten haben nur die Rundenlänge als Version (L…, auf 1 % gerundet):
// gleiche Länge ± 1 % ist eine Version, auch wenn das Raster sie verschieden rundet. Ist die aktuelle
// Version ein Fingerabdruck, gehören Altfahrten gleicher Rundenlänge (± 1 %) zu ihr (Spec „Version eigener
// Routen“). Aktuell: fingerprint (Version der eigenen Route heute), wenn schon gefahren, sonst die neueste Fahrt.
const LEN_TOL = 0.01;
const isLenVersion = v => typeof v === 'string' && /^L\d+$/.test(v);
export function routeVersions(rides, fingerprint = null) {
    // Rundenlänge in m: Strecke voller Runden (nicht fast vollständig, keine Teilrunde), sonst die Länge aus der Version
    const lenOf = r => (!r.nearly && !r.partial && r.dist > 0 ? r.dist : isLenVersion(r.version) ? +r.version.slice(1) : null);
    const same = (a, b) => a != null && b != null && Math.abs(a - b) <= LEN_TOL * Math.max(a, b);
    const groups = [];   // {len, version}: erste Altfahrt einer Länge gibt den Namen
    for (const r of rides) {
        if (!isLenVersion(r.version)) continue;
        const len = lenOf(r);
        let g = groups.find(x => same(x.len, len));
        if (!g) groups.push(g = {len, version: r.version});
        r.version = g.version;
    }
    const current = fingerprint && rides.some(r => r.version === fingerprint) ? fingerprint : rides.at(-1)?.version ?? null;
    if (current && !isLenVersion(current)) {
        const ref = rides.filter(r => r.version === current && !r.nearly && !r.partial && r.dist > 0).at(-1)?.dist;
        const join = new Set(groups.filter(g => same(g.len, ref)).map(g => g.version));
        for (const r of rides) if (join.has(r.version)) r.version = current;
    }
    return {versions: [...new Set(rides.map(r => r.version))], current};
}

// Ein Archivsatz mit allen Werten; ungültige oder fehlende Kennung: null
export function readRecord(dataDir, id) {
    if (typeof id !== 'string' || !ID.test(id)) return null;
    const rec = readJSON(path.join(dataDir, 'fahrten', id + '.json'));
    return rec && rec.v === ARCHIVE_VERSION ? {id, ...rec} : null;
}
