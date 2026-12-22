// Liest Zwifts lokal gespeicherte Routendaten (nur lesend).
// Quelle: %LOCALAPPDATA%\Zwift\dlc\*.zip mit worldN.routes.xml + worldN.routes.bin.
// Die XML beschreibt je Route, wo in der BIN-Datei die Streckenpunkte liegen:
// je Abschnitt ein Startpunkt (x, Höhe, z in cm) und Deltas zu den Folgepunkten.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {roadMatches} from './tracker.mjs';
import {unpackWad, wadEntries} from './wad.mjs';
import {findDataDir, findInstallDir} from './zwiftpaths.mjs';
import {isRunning} from './worldroads.mjs';

const TIME_SCALE = 2 ** 31; // road time ist Festkomma: 2^31 entspricht 1.0

function openZip(file) {
    const b = fs.readFileSync(file);
    let e = b.length - 22;
    while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
    if (e < 0) throw new Error(`Kein ZIP: ${file}`);
    const count = b.readUInt16LE(e + 10);
    let p = b.readUInt32LE(e + 16);
    const entries = new Map();
    for (let i = 0; i < count; i++) {
        if (b.readUInt32LE(p) !== 0x02014b50) break;
        const method = b.readUInt16LE(p + 10);
        const csize = b.readUInt32LE(p + 20);
        const nlen = b.readUInt16LE(p + 28), elen = b.readUInt16LE(p + 30), clen = b.readUInt16LE(p + 32);
        const lho = b.readUInt32LE(p + 42);
        entries.set(b.toString('utf8', p + 46, p + 46 + nlen), {method, csize, lho});
        p += 46 + nlen + elen + clen;
    }
    return {
        names: [...entries.keys()],
        read(name) {
            const en = entries.get(name);
            if (!en) return null;
            const start = en.lho + 30 + b.readUInt16LE(en.lho + 26) + b.readUInt16LE(en.lho + 28);
            const raw = b.subarray(start, start + en.csize);
            return en.method === 0 ? raw : zlib.inflateRawSync(raw);
        },
    };
}

// XML-Entities in Attributen auflösen: Zwift schreibt z. B. "Peaky Pav&#233;" für "Peaky Pavé"
const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
function unescapeXml(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) =>
        e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITIES[e] ?? all);
}
function attrs(s) {
    return Object.fromEntries([...s.matchAll(/([\w:]+)="([^"]*)"/g)].map(m => [m[1], unescapeXml(m[2])]));
}

function readInt(buf, off, width) {
    return width === 4 ? buf.readInt32LE(off) : width === 2 ? buf.readInt16LE(off) : buf.readInt8(off);
}

function readUInt(buf, off, width) {
    return width === 4 ? buf.readUInt32LE(off) : width === 2 ? buf.readUInt16LE(off) : buf.readUInt8(off);
}

// Dekodiert einen <checkpoint>/<highrescheckpoint>-Deskriptor zu einer Punktliste.
function decodeTrack(desc, bin) {
    const a = attrs(desc);
    const segs = +a.segs;
    if (!segs) return null;
    const ow = k => a[k].split(',').map(Number);
    const [tOff, tW] = ow('times'), [pOff, pW] = ow('points'), [rOff, rW] = ow('roads');
    const [dOff, dW] = ow('dirs'), [sOff, sW] = ow('sizes');
    const dTimes = a.delta_times ? a.delta_times.trim().split(/\s+/).map(s => s.split(',').map(Number)) : [];
    const dPoints = a.delta_points ? a.delta_points.trim().split(/\s+/).map(s => s.split(',').map(Number)) : [];
    const x = [], y = [], z = [], road = [], t = [], seg = [], fwd = [];
    let di = 0;
    for (let s = 0; s < segs; s++) {
        const n = readUInt(bin, sOff + s * sW, sW);
        const rd = readUInt(bin, rOff + s * rW, rW);
        const dir = readUInt(bin, dOff + s * dW, dW);
        let ct = readInt(bin, tOff + s * tW, tW);
        let cx = readInt(bin, pOff + s * 3 * pW, pW);
        let cy = readInt(bin, pOff + s * 3 * pW + pW, pW);
        let cz = readInt(bin, pOff + s * 3 * pW + 2 * pW, pW);
        const push = () => { x.push(cx); y.push(cy); z.push(cz); road.push(rd); t.push(ct / TIME_SCALE); seg.push(s); fwd.push(dir); };
        push();
        if (n > 1) {
            const dt = dTimes[di], dp = dPoints[di];
            di++;
            if (!dt || !dp) throw new Error('Delta-Tabellen passen nicht zur Abschnittszahl');
            for (let i = 0; i < n - 1; i++) {
                ct += readInt(bin, dt[0] + i * dt[1], dt[1]);
                cx += readInt(bin, dp[0] + i * 3 * dp[1], dp[1]);
                cy += readInt(bin, dp[0] + i * 3 * dp[1] + dp[1], dp[1]);
                cz += readInt(bin, dp[0] + i * 3 * dp[1] + 2 * dp[1], dp[1]);
                push();
            }
        }
    }
    return measure({x, y, z, road, t, seg, fwd});
}

// Kumulierte Streckenlänge in cm (3D, wie Zwift sie misst).
function measure(track) {
    const {x, y, z} = track;
    const d = [0];
    for (let i = 1; i < x.length; i++) {
        d.push(d[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1], z[i] - z[i - 1]));
    }
    track.d = d;
    track.length = d[d.length - 1] || 0;
    return track;
}

// Reine Laufroute? (Zwifts sportType 2; ältere Daten erkennt man nur am Namen "… Run").
// Läufer sind nicht an die Fahrspuren gebunden: Solche Routen passen für Räder nicht.
export const runOnly = r => r.sport === 2 || / Run$/.test(r.name);
// Route für die Sportart dieses Servers anbieten? Laufen: nur ausdrücklich als Lauf- oder gemischte
// Route geführte (sportType 2/3 oder Name "… Run"); Routen ohne Angabe sind fast alle Radrouten.
export const forSport = r => isRunning() ? (r.sport === 2 || r.sport === 3 || / Run$/.test(r.name)) : !runOnly(r);

// Bei vielen Rundkursen endet die gespeicherte Runde dort, wo sie wieder auf die Anfahrt trifft.
// Das letzte Stück bis zum Rundenstart ist dann das Ende der Anfahrt: hier anhängen.

function closeLap(lap, leadin) {
    const n = lap.x.length - 1;
    const gap = Math.hypot(lap.x[0] - lap.x[n], lap.z[0] - lap.z[n]);
    if (gap < 2000 || !leadin) return gap;
    let best = -1, bestErr = Infinity;
    for (let i = 0; i < leadin.x.length; i++) {
        const err = Math.hypot(leadin.x[i] - lap.x[n], leadin.z[i] - lap.z[n]);
        if (err < bestErr) { bestErr = err; best = i; }
    }
    if (bestErr > 5000) return gap;
    const segBase = lap.seg[n] + 1;
    for (let i = best + 1; i < leadin.x.length; i++) {
        for (const k of ['x', 'y', 'z', 'road', 't', 'fwd']) lap[k].push(leadin[k][i]);
        lap.seg.push(segBase + leadin.seg[i]);
    }
    measure(lap);
    const m = lap.x.length - 1;
    return Math.hypot(lap.x[0] - lap.x[m], lap.z[0] - lap.z[m]);
}

// Unter macOS liegen die Checkpoints als XML im data_1.wad jeder Welt.
function decodeInlineTrack(xml, tag) {
    const body = xml.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`))?.[1];
    if (!body) return null;
    const track = {x: [], y: [], z: [], road: [], t: [], seg: [], fwd: []};
    let segment = -1, previous = null;
    for (const m of body.matchAll(/<entry\s+([^>]*?)\s*\/>/g)) {
        const a = attrs(m[1]);
        const keys = ['x', 'y', 'z', 'road', 'time', 'dir'];
        if (keys.some(k => a[k] == null || !Number.isFinite(Number(a[k])))) return null;
        const [x, y, z, road, t, dir] = keys.map(k => Number(a[k]));
        const identity = `${road}:${dir}`;
        if (identity !== previous) { segment++; previous = identity; }
        track.x.push(x); track.y.push(y); track.z.push(z); track.road.push(road);
        track.t.push(t); track.seg.push(segment); track.fwd.push(dir);
    }
    return track.x.length >= 2 ? measure(track) : null;
}

function parseRoute(worldId, blk, lap, leadin, low) {
    const head = blk.match(/<route\s+([^>]*nameHash="[^>]*?)\s*\/>/);
    if (!head || !lap || lap.x.length < 2) return null;
    const h = attrs(head[1]);
    if (!h.name || !Number.isFinite(Number(h.nameHash))) return null;
    const gap = closeLap(lap, leadin);
    return {
        hash: Number(h.nameHash), world: worldId, name: h.name.trim(),
        distance: +h.distanceInMeters, ascent: +h.ascentInMeters,
        leadinDistance: +h.leadinDistanceInMeters,
        // Anfahrt in freier Fahrt, oft kürzer als bei Events
        freeRideLeadin: h.freeRideLeadinDistanceInMeters != null ? +h.freeRideLeadinDistanceInMeters : null,
        // Die genaue Wählbarkeit liefert später Zwifts Spielkatalog.
        eventOnly: h.eventOnly === '1', selectable: h.eventOnly !== '1' && !WORKOUT_ROUTE.test(h.name),
        // Sportart: 1 Rad, 2 Laufen, 3 beides, 0 unbekannt
        // Ein Rundkurs schließt nahe am Start. Zwift kann ein Verbindungsstück auslassen.
        sport: +h.sportType || 0, loop: gap < 150000, gap, lap,
        leadin: leadin && leadin.x.length > 1 ? leadin : null, low: low || lap,
        // Wertungsabschnitte als Anteil der Runde
        segmentsRaw: [...blk.matchAll(/<entry hash="(-?\d+)" percentStart="([\d.eE+-]+)" percentEnd="([\d.eE+-]+)"/g)]
            .map(s => ({hash: s[1], start: +s[2], end: +s[3]})),
    };
}

function parseWorld(worldId, blocks, decode, learned) {
    const routes = [];
    for (const blk of blocks) {
        try {
            const [lap, leadin, low] = decode(blk);
            const route = parseRoute(worldId, blk, lap, leadin, low);
            if (route) routes.push(route);
        } catch (e) {
            console.warn(`Route "${blk.match(/<route\s+[^>]*name="([^"]*)"/)?.[1]?.trim() || "?"}" (Welt ${worldId}) übersprungen: ${e.message}`);
        }
    }
    normalizeHeights(routes);
    mapSegments(routes, learned);
    return routes;
}

function parseBinaryWorld(worldId, xml, bin, learned) {
    return parseWorld(worldId, xml.split('<route file=').slice(1), blk => {
        const tag = name => blk.match(new RegExp(`<${name} ([^>]*)/>`))?.[1];
        const lapHi = tag('highrescheckpoint'), lapLo = tag('checkpoint');
        const inHi = tag('leadinhighrescheckpoint'), inLo = tag('leadincheckpoint');
        const lap = decodeTrack(lapHi || lapLo || '', bin);
        return [lap, (inHi || inLo) ? decodeTrack(inHi || inLo, bin) : null, lapLo ? decodeTrack(lapLo, bin) : lap];
    }, learned);
}

function parseInlineWorld(worldId, xmlFiles, learned) {
    return parseWorld(worldId, xmlFiles, blk => {
        const track = tag => decodeInlineTrack(blk, tag);
        const low = track('checkpoint');
        return [track('highrescheckpoint') || low,
            track('leadinhighrescheckpoint') || track('leadincheckpoint'), low];
    }, learned);
}

// Lage auf einem Track: Straße, Straßenposition, Fahrtrichtung und Höhe an der Stelle d.
function probe(t, d) {
    let lo = 0, hi = t.d.length - 1;
    d = Math.max(0, Math.min(t.d[hi], d));
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t.d[m] <= d) lo = m; else hi = m; }
    if (t.seg[lo] !== t.seg[hi] && lo > 0) { hi = lo; lo--; }
    const a = t.t[lo];
    let b = t.t[hi];
    if (b - a > 0.5) b -= 1; else if (a - b > 0.5) b += 1;
    const f = Math.min(1, Math.max(0, (d - t.d[lo]) / ((t.d[hi] - t.d[lo]) || 1)));
    return {road: t.road[lo], rt: (((a + f * (b - a)) % 1) + 1) % 1, forward: b > a, y: t.y[lo] + f * (t.y[hi] - t.y[lo]),
        x: t.x[lo] + f * (t.x[hi] - t.x[lo]), z: t.z[lo] + f * (t.z[hi] - t.z[lo])};
}

// Lage der Gegenrichtung eines Sprints: gleiches Ziel, Start um die Sprintlänge hinter dem Ziel
// (in der gelernten Richtung gesehen). Gesucht wird eine Route, die nach dem Ziel auf derselben
// Straße weiterfährt. Ergebnis in der Gegenrichtung, also mit umgekehrter Fahrtrichtung.
function beyondFinish(routes, l) {
    for (const r of routes) {
        for (const t of [r.lap, r.leadin]) {
            if (!t) continue;
            for (const m of roadMatches(t, l.b.road, l.b.rt, l.b.forward)) {
                if (m + l.len > t.length) continue;
                const s = probe(t, m + l.len);
                if (s.road !== l.b.road || s.forward !== l.b.forward) continue; // nach dem Ziel abgebogen
                return {a: {road: s.road, rt: s.rt, forward: !s.forward}, b: {road: l.b.road, rt: l.b.rt, forward: !l.b.forward}};
            }
        }
    }
    return null;
}

// Wertungsabschnitte (Sprint, Bergwertung) für alle Routen einer Welt.
// Zwei Quellen, die zweite geht vor:
//  1. Zwifts Routendaten nennen Wertungen bei einem Teil der Routen, als Anteil der Runde. Diese
//     Angaben sind nicht überall verlässlich: Dieselbe Wertung liegt je nach Route teils an
//     verschiedenen Stellen. Verwendet wird deshalb die Lage, in der die meisten Routen
//     übereinstimmen.
//  2. "learned": Wertungen, deren Lage aus Zwifts eigener Zeitmessung gelernt wurde (learn.mjs).
// Daraus entsteht ein Verzeichnis je Welt (Straße + Stelle von Beginn und Ende). Jede Route bekommt
// alle Wertungen, an denen sie in derselben Richtung vorbeiführt.
export function mapSegments(routes, learned = []) {
    const candidates = new Map(); // Kennung -> mögliche Lagen aus den Routendaten
    for (const r of routes) {
        // Zwifts Anteile zählen über Zwifts Rundenlänge X. Sie ist oft etwas kürzer oder länger als
        // die Runde in den Daten (L); beide enden an derselben Stelle. Also vom Rundenende her
        // umrechnen: Lage = Anteil * X - (X - L). (An Zwifts Zeitmessung im Log geprüft.)
        const L = r.lap.length, X = r.distance * 100, off = X - L;
        for (const s of r.segmentsRaw) {
            if (!(s.end > s.start) || s.end - s.start > 0.8) continue; // ganze Runden sind keine Wertung
            const from = s.start * X - off, to = Math.min(L, s.end * X - off);
            if (from < 0 || to - from < 5000) continue;
            const a = probe(r.lap, from), b = probe(r.lap, to), len = to - from, climb = b.y - a.y;
            if (!candidates.has(s.hash)) candidates.set(s.hash, []);
            candidates.get(s.hash).push({route: r.hash, a, b, len, climb});
        }
    }
    const classify = (len, climb) => {
        const grade = len > 0 ? climb / len * 100 : 0;
        // Unterschieden wird nach dem Gelände: Ein Abschnitt, der spürbar ansteigt, ist eine Bergwertung.
        return {kind: climb > 1500 && grade >= 1.5 ? 'kom' : 'sprint', climb: Math.round(climb / 100), grade: Math.round(grade * 10) / 10};
    };
    const catalog = new Map();
    for (const [hash, list] of candidates) {
        // Lage mit den meisten übereinstimmenden Routen (Beginn höchstens 60 m auseinander)
        let best = null, bestVotes = 0;
        for (const c of list) {
            const votes = new Set(list.filter(o => Math.hypot(o.a.x - c.a.x, o.a.z - c.a.z) < 6000).map(o => o.route)).size;
            if (votes > bestVotes) { best = c; bestVotes = votes; }
        }
        const k = classify(best.len, best.climb);
        if (k.kind === 'sprint' && best.len > 800000) continue; // flache Abschnitte über 8 km sind Rundenzeiten, keine Sprints
        catalog.set(hash, {a: best.a, b: best.b, len: best.len, ...k, sources: bestVotes});
    }
    // Zwifts Name verrät die Art („… KOM“, „… Sprint“); nur ohne Namen entscheidet das Gelände.
    // (Aqueduc KOM in Frankreich steigt laut Höhendaten nur 1 %, ist aber eine Bergwertung.)
    const byName = name => /\bKOM\b|\bQOM\b/i.test(name || '') ? 'kom' : /sprint/i.test(name || '') ? 'sprint' : null;
    for (const l of learned) {
        const k = classify(l.len, l.climb);
        k.kind = byName(l.name) || k.kind;
        catalog.set(String(l.hash), {a: l.a, b: l.b, len: l.len, ...k, learned: true, prio: 3});
        // Kurze Sprints (bis 750 m) gibt es meist in beiden Richtungen mit gemeinsamem Zielbogen: Die
        // Gegenrichtung endet am selben Ziel und beginnt etwa gleich weit davor auf der anderen
        // Seite (an Fahrten in beiden Richtungen geprüft: Ziele 0–6 m auseinander, Längen fast
        // gleich). Das gilt, bis Zwifts Messung dort die genaue Lage liefert.
        if (k.kind === 'sprint' && l.len <= 75000) {
            const other = beyondFinish(routes, l);
            if (other) catalog.set(`${l.hash}~gegen`, {...other, len: l.len, ...classify(l.len, 0), learned: true, mirrored: true, prio: 2});
        }
    }
    const findOn = track => {
        const found = [];
        if (!track) return found;
        for (const c of catalog.values()) {
            const starts = roadMatches(track, c.a.road, c.a.rt, c.a.forward);
            if (!starts.length) continue;
            const ends = roadMatches(track, c.b.road, c.b.rt, c.b.forward);
            for (const s of starts) {
                let e = ends.find(e => e > s && Math.abs(e - s - c.len) < c.len * 0.25 + 5000);
                // Viele Wertungen enden genau am Start-/Zielbogen, also am Ende der Runde oder der
                // Anfahrt: Dann liegt das Ende knapp hinter den Daten und gilt als deren letzter Punkt.
                if (e == null && s + c.len > track.length - 5000 && s < track.length - 5000) e = track.length;
                if (e != null) {
                    found.push({from: Math.round(s), to: Math.round(e), kind: c.kind, climb: c.climb, grade: c.grade,
                        learned: !!c.learned, mirrored: !!c.mirrored, prio: c.prio || 1});
                }
            }
        }
        // Überlappen sich zwei Wertungen zu mehr als der Hälfte, ist es dieselbe: Es gilt die
        // verlässlichere Quelle (gemessen > gespiegelt > Routendaten).
        found.sort((x, y) => y.prio - x.prio || x.from - y.from);
        const kept = [];
        for (const f of found) {
            const clash = kept.some(k => Math.min(k.to, f.to) - Math.max(k.from, f.from) > 0.5 * Math.min(k.to - k.from, f.to - f.from)
                || Math.abs(k.from - f.from) < 5000);
            if (!clash) kept.push(f);
        }
        return kept.sort((x, y) => x.from - y.from).map(({prio, ...f}) => f);
    };
    for (const r of routes) {
        if (r.own) continue;
        r.segments = findOn(r.lap);
        r.leadinSegments = findOn(r.leadin); // Wertungen, die schon in der Anfahrt liegen
    }
    // Für eigene Routen aus dem Planer: Wertungen auf einer beliebigen Strecke finden
    Object.defineProperty(routes, 'findSegments', {value: findOn, configurable: true, writable: true});
}

// In manchen Welten speichert Zwift die Höhen überhöht (Watopia doppelt, New York 1,33-fach).
// Der Faktor ergibt sich aus Zwifts eigenen Höhenmeter-Angaben je Route; damit werden die Höhen
// auf echte Meter zurückgerechnet, sonst wären Steigungen entsprechend zu groß.
function normalizeHeights(routes) {
    const ratios = [];
    for (const r of routes) {
        if (r.ascent < 50) continue;
        let up = 0;
        const y = r.lap.y;
        for (let i = 1; i < y.length; i++) if (y[i] > y[i - 1]) up += y[i] - y[i - 1];
        ratios.push(up / 100 / r.ascent);
    }
    ratios.sort((a, b) => a - b);
    const scale = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 1;
    for (const r of routes) r.heightScale = scale;
    if (Math.abs(scale - 1) < 0.1) return;
    const done = new Set();
    for (const r of routes) {
        for (const t of [r.lap, r.leadin, r.low]) {
            if (!t || done.has(t)) continue;
            done.add(t);
            for (let i = 0; i < t.y.length; i++) t.y[i] /= scale;
            measure(t);
        }
    }
}

// Workout-Runden wie "4 x 4 Min Lightning Laps": in den Routendaten, aber nicht in Zwifts Routenauswahl
const WORKOUT_ROUTE = /Lightning Lap|^\s*\d+\s*x\s*\d+\s*Min\b/i;

// Welche Routen Zwifts Routenauswahl anbietet, aus Zwifts Spielkatalog (game_info): menu ist eine
// Map Routenkennung -> {eventsOnly}. Routen, die dort fehlen oder nur in Events laufen, sind
// nicht wählbar. Ohne Katalog bleibt die Schätzung aus parseWorld.
export function applyRouteMenu(db, menu) {
    if (!menu || !menu.size) return;
    for (const r of db.byHash.values()) {
        if (r.own) continue;
        const m = menu.get(r.hash);
        r.selectable = !r.eventOnly && !!m && !m.eventsOnly;
    }
}
// Spielkatalog -> Map Routenkennung -> {eventsOnly}
export function routeMenuFromGameInfo(gi) {
    const menu = new Map();
    for (const map of gi?.maps || []) for (const r of map.routes || []) menu.set(Number(r.id) >>> 0, {eventsOnly: !!r.publicEventsOnly});
    return menu;
}

export function defaultZwiftDataDir() {
    return findDataDir().dir || path.join(process.env.LOCALAPPDATA || '', 'Zwift');
}

// Zuerst das vorhandene DLC-Format lesen. Unter macOS liegen die XML-Dateien in den Welt-WADs.
export function loadRoutes(zwiftDataDir = defaultZwiftDataDir(), learned = {}, installDir = findInstallDir().dir) {
    const dlc = path.join(zwiftDataDir, 'dlc');
    let zips = [];
    try {
        zips = fs.readdirSync(dlc).filter(f => f.endsWith('.zip'))
            .map(f => ({file: path.join(dlc, f), mtime: fs.statSync(path.join(dlc, f)).mtimeMs}))
            .sort((a, b) => b.mtime - a.mtime);
    } catch { /* no DLC directory on macOS */ }
    const byHash = new Map(), byWorld = new Map();
    const add = (w, routes) => {
        if (!routes.length) return;
        byWorld.set(w, routes);
        for (const r of routes) byHash.set(r.hash, r);
    };
    for (const {file} of zips) {
        let zip;
        try { zip = openZip(file); } catch { continue; }
        const worlds = zip.names.map(n => n.match(/^world(\d+)\.routes\.xml$/)).filter(Boolean).map(m => +m[1]);
        if (!worlds.length) continue;
        for (const w of worlds.sort((a, b) => a - b)) {
            const xml = zip.read(`world${w}.routes.xml`), bin = zip.read(`world${w}.routes.bin`);
            if (xml && bin) add(w, parseBinaryWorld(w, xml.toString('utf8'), bin, learned[w] || []));
        }
        if (byHash.size) return {source: file, byHash, byWorld};
    }
    if (process.platform === 'darwin' && installDir) {
        const mac = loadMacRoutes(installDir, learned);
        if (mac) return mac;
    }
    throw new Error(`Keine Routendaten in ${dlc} oder im Zwift-Programmordner gefunden.`);
}

// Jedes Archiv einmal lesen. Eine beschädigte Welt verhindert das Laden der anderen nicht.
export function loadMacRoutes(installDir, learned = {}) {
    const worldsDir = path.join(installDir, 'assets', 'Worlds');
    let worlds = [];
    try { worlds = fs.readdirSync(worldsDir).map(n => n.match(/^world(\d+)$/i)).filter(Boolean).map(m => +m[1]); } catch {}
    const byHash = new Map(), byWorld = new Map();
    for (const w of worlds.sort((a, b) => a - b)) {
        const file = path.join(worldsDir, `world${w}`, 'data_1.wad');
        if (!fs.existsSync(file)) continue;
        try {
            const prefix = new RegExp(`^Worlds/world${w}/routes/routes\\d+\\.xml$`, 'i');
            const entries = wadEntries(unpackWad(fs.readFileSync(file))).filter(e => prefix.test(e.name));
            const routes = parseInlineWorld(w, entries.map(e => e.data.toString('utf8')), learned[w] || []);
            if (!routes.length) continue;
            byWorld.set(w, routes);
            for (const r of routes) byHash.set(r.hash, r);
        } catch (e) { console.warn(`Welt ${w}: ${e.message}`); }
    }
    return byHash.size ? {source: installDir, byHash, byWorld} : null;
}

// Video-Routen haben eigene Koordinaten außerhalb der Climb-Portal-Welten.
// Jede Videoroute erhält einen eigenen Bereich außerhalb der Climb-Portal-Welten.
export const VIDEO_WORLD_BASE = 5000000000;
export const isVideoWorld = world => world >= VIDEO_WORLD_BASE;

// Zwifts Mochi-Cache enthält auch Videos und Manifeste. Nur Routen-XML lesen.
export function loadVideoRoutes(cacheDir = process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library', 'Caches', 'Zwift', 'mochi') : null) {
    const byHash = new Map(), byWorld = new Map();
    if (!cacheDir) return {byHash, byWorld};
    let files;
    try {
        if (!fs.lstatSync(cacheDir).isDirectory()) return {byHash, byWorld};
        files = fs.readdirSync(cacheDir).filter(n => /^\d+$/.test(n));
    } catch { return {byHash, byWorld}; }
    for (const name of files) {
        let fd;
        try {
            const file = path.join(cacheDir, name);
            fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
            const stat = fs.fstatSync(fd);
            const size = stat.size;
            if (!stat.isFile() || size < 50 || size > 32 * 1024 * 1024) continue;
            const header = Buffer.alloc(Math.min(512, size));
            fs.readSync(fd, header, 0, header.length, 0);
            const start = header.toString('utf8');
            if (!/^\s*<VERSION>/.test(start)) continue;
            const match = start.match(/<route\s+[^>]*nameHash="(\d+)"/);
            if (!match) continue;
            const hash = Number(match[1]);
            if (!Number.isInteger(hash) || hash < 0 || hash > 0xffffffff || byHash.has(hash)) continue;
            const data = Buffer.alloc(size);
            if (fs.readSync(fd, data, 0, size, 0) !== size) continue;
            const xml = data.toString('utf8');
            const world = VIDEO_WORLD_BASE + hash;
            const route = parseInlineWorld(world, [xml], [])[0];
            if (!route) continue;
            route.video = true;
            route.selectable = false;
            route.videoRoads = new Set([...route.lap.road, ...(route.leadin?.road || [])]);
            byHash.set(route.hash, route);
            byWorld.set(world, [route]);
        } catch { /* a partially downloaded or unreadable cache entry */ }
        finally { if (fd != null) try { fs.closeSync(fd); } catch {} }
    }
    return {byHash, byWorld};
}

// Straße und Position müssen zur Videoroute passen. Ein alter Log-Eintrag reicht nicht.
export function videoRouteForState(db, state, logHash) {
    if (!db.byHash.size || state.roadId == null) return null;
    const matches = r => {
        if (!r?.video || !r.videoRoads.has(state.roadId)) return false;
        if (!Number.isFinite(state.x) || !Number.isFinite(state.z)) return true;
        for (const track of [r.leadin, r.lap]) {
            if (!track) continue;
            for (let i = 0; i < track.x.length; i++) {
                if (track.road[i] === state.roadId && Math.hypot(track.x[i] - state.x, track.z[i] - state.z) < 30000) return true;
            }
        }
        return false;
    };
    for (const hash of [logHash, state.routeId]) {
        const route = db.byHash.get(hash);
        if (matches(route)) return route;
    }
    const candidates = [...db.byHash.values()].filter(matches);
    return candidates.length === 1 ? candidates[0] : null;
}

// Beim Start kann Zwift eine Position kurz vor dem ersten Checkpoint melden.
export function videoStartState(route, state) {
    const t = route?.leadin || route?.lap;
    if (!route?.video || !t || state.roadId !== t.road[0] || state.roadTime == null ||
        !Number.isFinite(state.x) || !Number.isFinite(state.z)) return state;
    if (state.roadTime <= t.t[0] && Math.abs(state.roadTime - t.t[0]) < 0.01 &&
        Math.hypot(state.x - t.x[0], state.z - t.z[0]) < 2000) {
        return {...state, roadTime: t.t[0], forward: !!t.fwd[0]};
    }
    return state;
}
