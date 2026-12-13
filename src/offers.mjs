// Sucht Routen, deren Start man von der aktuellen Stelle aus über das Straßennetz bald erreicht,
// und sagt, wo und in welche Richtung man dafür abbiegen muss.
//
// Aus den Strecken aller Routen einer Welt entsteht ein einfacher Straßengraph: Wo eine Route von
// einer Straße auf eine andere wechselt, gibt es einen Übergang (Kreuzung). Von der eigenen Lage
// aus (Straße, Stelle auf der Straße, Fahrtrichtung) folgt die Suche den Straßen und Übergängen bis
// zu 2 km weit, und nur wenn dort nichts liegt bis 5 km. Erreicht sie dabei den Rundenstart einer anderen Route, wird diese angeboten –
// sofern die nötige Abzweigung (oder bei gleichem Weg der Start selbst) höchstens 250 m voraus liegt.
import {roadMatches, pointAt} from './tracker.mjs';
import {worldRoads, sampleRoad, rideable, roadAt, isRunning} from './worldroads.mjs';
import {forSport} from './routes.mjs';

const NEAR_PATH = 200000;  // bevorzugt: Start höchstens 2 km entfernt (Weg über Straßen)
const MAX_PATH = 500000;   // nur wenn in 2 km nichts liegt: bis 5 km
const MAX_DECIDE = 45000;  // Abzweigung bzw. Start höchstens 450 m voraus (Zeit zum Orientieren)
const STEP = 2000;         // Wege in 20-m-Schritten vergleichen
const APART = 3000;        // ab 30 m Abstand trennen sich zwei Wege
const ARROW_LEN = 22000;   // Länge des Pfeils auf der Karte

export const mod1 = v => ((v % 1) + 1) % 1;

// Richtung eines Abschnitts aus dem Verlauf der Straßenposition
function segDir(t, i, j) {
    let d = t[j] - t[i];
    if (d > 0.5) d -= 1; else if (d < -0.5) d += 1;
    return d > 0;
}

// --- Straßengraph einer Welt (einmal je Welt berechnet) ---
const graphs = new WeakMap();
export function graphFor(routes) {
    let g = graphs.get(routes);
    if (g && g.run === isRunning()) return g; // Rad und Laufen haben verschiedene Straßen (umschaltbar)
    const lenSamples = new Map(), pts = new Map(), loopRoads = new Set();
    const transitions = [], seen = new Set();
    const tracks = [];
    // Auch Laufrouten liefern Straßen und Übergänge (sie fahren dieselben Straßen); angeboten werden sie nicht.
    for (const r of routes) for (const t of [r.lap, r.leadin]) if (t) tracks.push({t, r});
    for (const {t: tr, r} of tracks) {
        const n = tr.x.length;
        // Abschnitte (durchgehend auf einer Straße) bestimmen
        const segs = [];
        let s0 = 0;
        for (let i = 1; i <= n; i++) {
            if (i === n || tr.seg[i] !== tr.seg[i - 1] || tr.road[i] !== tr.road[i - 1]) { segs.push([s0, i - 1]); s0 = i; }
        }
        for (const [a, b] of segs) {
            const road = tr.road[a];
            if (b > a) {
                const fwd = segDir(tr.t, a, Math.min(b, a + 3));
                for (let i = a; i < b; i++) {
                    let dt = tr.t[i + 1] - tr.t[i];
                    if (Math.abs(dt) > 0.5) { loopRoads.add(road); dt -= Math.sign(dt); }
                    if (Math.abs(dt) > 1e-6) {
                        let L = lenSamples.get(road); if (!L) lenSamples.set(road, L = []);
                        if (L.length < 400) L.push((tr.d[i + 1] - tr.d[i]) / Math.abs(dt));
                    }
                }
                let P = pts.get(road); if (!P) pts.set(road, P = []);
                for (let i = a; i <= b; i += 2) P.push({t: mod1(tr.t[i]), x: tr.x[i], y: tr.y[i], z: tr.z[i]});
                segs[segs.indexOf(segs.find(s => s[0] === a))].fwd = fwd;
            }
        }
        // Übergänge zwischen aufeinanderfolgenden Abschnitten (und am Rundenende zurück zum Anfang)
        const pairs = [];
        for (let k = 1; k < segs.length; k++) pairs.push([segs[k - 1], segs[k]]);
        if (tr === r.lap && r.loop && segs.length > 1) pairs.push([segs[segs.length - 1], segs[0]]);
        for (const [A, B] of pairs) {
            if (A.fwd == null || B.fwd == null) continue;
            const i = A[1], j = B[0];
            if (Math.hypot(tr.x[i] - tr.x[j], tr.z[i] - tr.z[j]) > 15000) continue; // Datenlücke, keine Kreuzung
            const fromRoad = tr.road[i], toRoad = tr.road[j];
            if (fromRoad === toRoad && A.fwd === B.fwd) continue;
            const key = `${fromRoad}|${A.fwd}|${toRoad}|${B.fwd}|${Math.round(mod1(tr.t[i]) * 2000)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            transitions.push({fromRoad, fromRt: mod1(tr.t[i]), fromFwd: A.fwd, toRoad, toRt: mod1(tr.t[j]), toFwd: B.fwd});
        }
    }
    const roadLen = new Map();
    for (const [road, L] of lenSamples) { L.sort((a, b) => a - b); roadLen.set(road, L[Math.floor(L.length / 2)]); }
    // Zwifts eigenes Straßennetz (road.xml): Straßen und Abzweigungen, über die keine Route führt
    const wr = worldRoads(routes[0]?.world);
    if (wr) {
        for (const rd of wr.roads) {
            if (!rideable(rd)) continue;
            if (rd.looped) loopRoads.add(rd.id);
            if (pts.has(rd.id) && roadLen.has(rd.id)) continue;
            const s = sampleRoad(rd, 1000);
            if (!pts.has(rd.id)) pts.set(rd.id, s.pts.map(p => ({t: p.t, x: p.x, z: p.z})));
            if (!roadLen.has(rd.id)) roadLen.set(rd.id, s.length);
        }
        for (const j of wr.junctions) {
            const a = wr.byId.get(j.from), b = wr.byId.get(j.to);
            if (!a || !b || !rideable(a) || !rideable(b)) continue;
            const key = `${j.from}|${j.fwd}|${j.to}|${j.toFwd}|${Math.round(j.at * 2000)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            transitions.push({fromRoad: j.from, fromRt: j.at, fromFwd: j.fwd, toRoad: j.to, toRt: j.toAt, toFwd: j.toFwd, zwift: true});
        }
    }
    for (const P of pts.values()) P.sort((a, b) => a.t - b.t);
    const byFrom = new Map();
    for (const tr of transitions) {
        const k = `${tr.fromRoad}|${tr.fromFwd}`;
        let l = byFrom.get(k); if (!l) byFrom.set(k, l = []);
        l.push(tr);
    }
    // Höhe: aus Zwifts Straßennetz (stimmt mit den Routendaten auf Dezimeter überein, auch auf
    // Straßen ohne Route), im selben Maßstab wie die Routen (normalizeHeights in routes.mjs)
    g = {roadLen, pts, loopRoads, byFrom, wr, hs: routes[0]?.heightScale || 1, run: isRunning()};
    graphs.set(routes, g);
    return g;
}

// --- Weglänge auf einer Straße ---
// Zwifts Straßenposition (roadTime) läuft nicht gleichmäßig mit der Strecke: Auf Straße 200 in
// Watopia ist ein Hundertstel mal 45 m, mal 80 m lang (Anfahrt am 23.11.2026: Weg zur Route bis zu
// 200 m zu lang). Darum die Bogenlänge als Tabelle s(t) aus Zwifts Straßenkurve; nur für Straßen
// ohne Kurve gleichmäßig mit roadLen.
export function roadArc(g, road) {
    if (!g.arcs) g.arcs = new Map();
    let a = g.arcs.get(road);
    if (a) return a;
    const rd = g.wr?.byId.get(road);
    if (rd && rd.nodes.length >= 6) {
        const N = Math.min(4000, Math.max(64, (rd.nodes.length / 3) * 16));
        const s = new Float64Array(N + 1);
        let prev = roadAt(rd, 0);
        for (let k = 1; k <= N; k++) { const p = roadAt(rd, k / N); s[k] = s[k - 1] + Math.hypot(p.x - prev.x, p.z - prev.z); prev = p; }
        a = {N, s, len: s[N]};
    }
    if (!a || !(a.len > 0)) { const L = g.roadLen.get(road) || 0; a = {N: 1, s: new Float64Array([0, L]), len: L}; }
    g.arcs.set(road, a);
    return a;
}
// Strecke (cm) vom Straßenanfang bis rt
export function arcAt(g, road, t) {
    const a = roadArc(g, road), f = Math.max(0, Math.min(1, t)) * a.N, i = Math.min(a.N - 1, Math.floor(f));
    return a.s[i] + (f - i) * (a.s[i + 1] - a.s[i]);
}
// Stelle rt nach s cm vom Straßenanfang (Rundstraßen laufen herum)
export function rtAtArc(g, road, s, loop = g.loopRoads.has(road)) {
    const a = roadArc(g, road);
    if (!(a.len > 0)) return 0;
    s = loop ? ((s % a.len) + a.len) % a.len : Math.max(0, Math.min(a.len, s));
    let lo = 0, hi = a.N;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a.s[m] <= s) lo = m; else hi = m; }
    return (lo + (s - a.s[lo]) / ((a.s[hi] - a.s[lo]) || 1)) / a.N;
}
// Weg (cm) auf einer Straße von rt a nach rt b in Fahrtrichtung, oder null (nicht über das Ende hinaus)
export function aheadLen(g, road, a, b, fwd) {
    const f = aheadFrac(g, road, a, b, fwd);
    if (f == null) return null;
    const sa = arcAt(g, road, a), sb = arcAt(g, road, b), len = roadArc(g, road).len;
    let d = fwd ? sb - sa : sa - sb;
    if (d < -1) d += len; // über das Ende einer Rundstraße (aheadFrac hat das schon geprüft)
    return Math.max(0, d);
}
// Stelle nach len cm Weg ab rt a in Fahrtrichtung
export function rtAfter(g, road, a, len, fwd) {
    return mod1(rtAtArc(g, road, arcAt(g, road, a) + (fwd ? len : -len)));
}

// Weg auf einer Straße von rt a nach rt b in Fahrtrichtung (Anteil der Straße), oder null
export function aheadFrac(g, road, a, b, fwd) {
    let d = fwd ? b - a : a - b;
    if (d < -1e-6) {
        if (!g.loopRoads.has(road)) return null; // nicht über das Straßenende hinaus
        d += 1;
    }
    return Math.max(0, d);
}

// Punkt auf einer Straße an der Stelle rt
export function roadPoint(g, road, rt) {
    const P = g.pts.get(road);
    if (!P || !P.length) return null;
    let lo = 0, hi = P.length - 1;
    if (rt <= P[0].t) return P[0];
    if (rt >= P[hi].t) return P[hi];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].t <= rt) lo = m; else hi = m; }
    const f = (rt - P[lo].t) / ((P[hi].t - P[lo].t) || 1);
    return {x: P[lo].x + f * (P[hi].x - P[lo].x), z: P[lo].z + f * (P[hi].z - P[lo].z)};
}

// Höhe (cm) an einer Stelle einer Straße, oder null
export function roadHeight(g, road, rt) {
    const rd = g.wr && g.wr.byId.get(road);
    if (rd && rd.nodes.length >= 12) return roadAt(rd, rt).y / g.hs;
    const P = g.pts.get(road);
    if (!P || !P.length || P[0].y == null) return null;
    let lo = 0, hi = P.length - 1;
    if (rt <= P[0].t) return P[0].y;
    if (rt >= P[hi].t) return P[hi].y;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].t <= rt) lo = m; else hi = m; }
    const f = (rt - P[lo].t) / ((P[hi].t - P[lo].t) || 1);
    return P[lo].y + f * (P[hi].y - P[lo].y);
}

// Weg aus Straßenstücken als Funktion "Punkt nach s cm"
export function polyline(g, pieces) {
    let total = 0;
    for (const p of pieces) { p.start = total; total += p.len; }
    const locate = s => {
        s = Math.max(0, Math.min(total, s));
        const p = pieces.find(q => s <= q.start + q.len) || pieces[pieces.length - 1];
        return {road: p.road, rt: rtAfter(g, p.road, p.a, s - p.start, p.fwd)};
    };
    const at = s => { const q = locate(s); return roadPoint(g, q.road, q.rt) || {x: 0, z: 0}; };
    const height = s => { const q = locate(s); return roadHeight(g, q.road, q.rt); };
    return {at, height, total, joints: pieces.slice(1).map(p => p.start)};
}

// Rundenstart einer Route: Straße, Stelle, Richtung
export function startOf(r) {
    const t = r.lap;
    let j = 1;
    while (j < t.x.length - 1 && t.seg[j] === t.seg[0] && j < 4) j++;
    return {road: t.road[0], rt: mod1(t.t[0]), fwd: segDir(t.t, 0, j)};
}

export function findOffers(routes, state, current, currentLapPos, limit = 4, opts = {}) {
    // Erst nahe Starts suchen; liegt in 2 km keiner, weiter schauen (z. B. lange Runden in Makuri).
    if (opts.maxPath) return search(routes, state, current, currentLapPos, limit, opts);
    const near = search(routes, state, current, currentLapPos, limit, {...opts, maxPath: NEAR_PATH});
    return near.length ? near : search(routes, state, current, currentLapPos, limit, {...opts, maxPath: MAX_PATH});
}

function search(routes, state, current, currentLapPos, limit, {maxPath = MAX_PATH, maxDecide = MAX_DECIDE} = {}) {
    if (!routes || state.roadId == null || state.roadTime == null) return [];
    const g = graphFor(routes);
    // Ziele: Rundenstarts der anderen Routen, nach Straße und Richtung geordnet
    const targets = new Map();
    for (const r of routes) {
        if (r === current || r.eventOnly || !forSport(r) || /Climb Portal/.test(r.name)) continue; // nur Routen der eigenen Sportart
        const s = startOf(r), k = `${s.road}|${s.fwd}`;
        let l = targets.get(k); if (!l) targets.set(k, l = []);
        l.push({r, ...s});
    }
    // Kürzeste Wege (Dijkstra über die Übergänge)
    const found = new Map(); // Routen-Kennung -> {r, cost, pieces}
    const queue = [{road: state.roadId, rt: mod1(state.roadTime), fwd: !!state.forward, cost: 0, pieces: []}];
    const best = new Map();
    while (queue.length) {
        queue.sort((a, b) => a.cost - b.cost);
        const q = queue.shift();
        if (!g.roadLen.get(q.road)) continue;
        const k = `${q.road}|${q.fwd}`;
        for (const tg of targets.get(k) || []) {
            const len = aheadLen(g, q.road, q.rt, tg.rt, q.fwd);
            if (len == null) continue;
            const c = q.cost + len;
            if (c > maxPath || (found.has(tg.r.hash) && found.get(tg.r.hash).cost <= c)) continue;
            found.set(tg.r.hash, {r: tg.r, cost: c, pieces: [...q.pieces, {road: q.road, a: q.rt, fwd: q.fwd, len}]});
        }
        for (const tr of g.byFrom.get(k) || []) {
            const len = aheadLen(g, q.road, q.rt, tr.fromRt, q.fwd);
            if (len == null) continue;
            const c = q.cost + len;
            if (c > maxPath) continue;
            const key = `${tr.toRoad}|${tr.toFwd}|${Math.round(tr.toRt * 2000)}`;
            if (best.has(key) && best.get(key) <= c) continue;
            best.set(key, c);
            queue.push({road: tr.toRoad, rt: tr.toRt, fwd: tr.toFwd, cost: c,
                pieces: [...q.pieces, {road: q.road, a: q.rt, fwd: q.fwd, len}]});
        }
    }
    // Eigener weiterer Weg (falls auf der Route), um die Abzweigung zu finden
    const onRoute = current && currentLapPos != null;
    const L0 = current ? current.lap.length : 0;
    const cur = s => pointAt(current.lap, current.loop ? (currentLapPos + s) % L0 : Math.min(L0, currentLapPos + s));
    const out = [];
    for (const {r, cost, pieces} of found.values()) {
        const path = polyline(g, pieces.filter(p => p.len > 0 || pieces.length === 1));
        let decide = null, turn = 'geradeaus';
        if (onRoute) {
            // Erste Stelle, an der sich der Weg zum Start vom eigenen Routenweg trennt
            for (let s = STEP; s <= path.total; s += STEP) {
                const a = cur(s), b = path.at(s);
                if (Math.hypot(a.x - b.x, a.z - b.z) < APART) continue;
                decide = s - STEP;
                const p = cur(decide), a2 = cur(s + STEP), b2 = path.at(s + STEP);
                const ax = a2.x - p.x, az = a2.z - p.z, bx = b2.x - p.x, bz = b2.z - p.z;
                const cross = (ax * bz - az * bx) / ((Math.hypot(ax, az) * Math.hypot(bx, bz)) || 1);
                turn = cross > 0.12 ? 'rechts' : cross < -0.12 ? 'links' : 'geradeaus';
                break;
            }
        } else if (path.joints.length) {
            // Ohne eigene Route: an der ersten Kreuzung des Wegs
            decide = path.joints[0];
            const p = path.at(decide), a = path.at(decide - STEP), b = path.at(decide + STEP);
            const ax = p.x - a.x, az = p.z - a.z, bx = b.x - p.x, bz = b.z - p.z;
            const cross = (ax * bz - az * bx) / ((Math.hypot(ax, az) * Math.hypot(bx, bz)) || 1);
            turn = cross > 0.12 ? 'rechts' : cross < -0.12 ? 'links' : 'geradeaus';
        }
        if ((decide ?? cost) > maxDecide) continue; // Abzweigung bzw. Start noch zu weit weg
        let arrow = null;
        if (decide != null) {
            arrow = [];
            for (let s = decide; s <= Math.min(path.total, decide + ARROW_LEN); s += STEP) { const q = path.at(s); arrow.push(Math.round(q.x), Math.round(q.z)); }
            if (arrow.length < 4) arrow = null;
        }
        out.push({hash: r.hash, name: r.name, km: Math.round(r.distance / 100) / 10, kind: 'start',
            startIn: Math.round(cost / 100), turn, turnIn: decide == null ? null : Math.round(decide / 100), path: arrow});
    }
    // Nächste Abzweigung zuerst; je Abzweigung höchstens zwei Routen, damit die Liste kurz bleibt
    out.sort((a, b) => (a.turnIn ?? a.startIn) - (b.turnIn ?? b.startIn) || a.startIn - b.startIn);
    const perTurn = new Map(), picked = [];
    for (const o of out) {
        const k = `${o.turn}|${Math.round((o.turnIn ?? -1) / 30)}`;
        const n = perTurn.get(k) || 0;
        if (n >= 2) continue;
        perTurn.set(k, n + 1);
        picked.push(o);
        if (picked.length >= limit) break;
    }
    // Feste Farbe je Route (aus der Kennung), damit Feld und Pfeil auf der Karte zusammenpassen
    // und die Farbe nicht springt, wenn sich die Reihenfolge ändert.
    return picked.map(o => ({...o, color: o.hash % 4}));
}

// --- Abbiegehinweise für die gewählte Route ---
// Auf der Route: die nächste echte Kreuzung (höchstens 400 m voraus), an der die Route die Straße
// wechselt, mit Richtung und einem kurzen Pfeil entlang der Route.
// Abseits der Route: kürzester Weg über das Straßennetz zurück auf die Route (in ihrer Richtung),
// mit der ersten nötigen Abzweigung.
const GUIDE_AHEAD = 60000;   // Hinweis ab 600 m vor der Kreuzung
const GUIDE_BACK = 300000;   // Rückweg zur Route höchstens 3 km
const GUIDE_START = 1000000; // Anfahrt zum Start einer eigenen Route höchstens 10 km (taugt als Aufwärmen)
const RESUME_BACK = 15000;   // eigene Route verlassen: ohne Angabe des Trackers zurück bis 150 m vor die Stelle …
const RESUME_AHEAD = 500000; // … oder bis 5 km dahinter; sonst so weit davor oder dahinter, wie man seither gefahren ist (track.resumeRange)
const UTURN_COST = 30000;    // Wenden zählt wie 300 m Umweg
const WAY_LINE_STEP = 3000;  // Weg zum Start fürs Navi: alle 30 m ein Punkt

function turnName(ax, az, bx, bz) {
    const cross = (ax * bz - az * bx) / ((Math.hypot(ax, az) * Math.hypot(bx, bz)) || 1);
    const dot = (ax * bx + az * bz) / ((Math.hypot(ax, az) * Math.hypot(bx, bz)) || 1);
    if (dot < -0.5) return 'wenden';
    return cross > 0.3 ? 'rechts' : cross < -0.3 ? 'links' : cross > 0.12 ? 'halbrechts' : cross < -0.12 ? 'halblinks' : 'geradeaus';
}

// Gibt es an dieser Stelle der Straße außer dem Weg der Route noch eine andere Möglichkeit?
function isJunction(g, road, rt, fwd, takenRoad) {
    const L = g.roadLen.get(road) || 1;
    const near = (g.byFrom.get(`${road}|${fwd}`) || []).filter(tr => Math.abs(mod1(tr.fromRt - rt + 0.5) - 0.5) * L < 4000);
    const others = new Set(near.filter(tr => tr.toRoad !== takenRoad).map(tr => tr.toRoad + '|' + tr.toFwd));
    if (others.size) return true;
    // Führt die Straße selbst weiter? Dann ist das Verlassen der Straße auch eine Abzweigung.
    const P = g.pts.get(road) || [];
    const beyond = fwd ? P.some(p => p.t > rt + 3000 / L) : P.some(p => p.t < rt - 3000 / L);
    return g.loopRoads.has(road) || beyond;
}

// Richtung an einer Kreuzung im Vergleich zu den anderen Möglichkeiten: Bei einer Gabelung ist
// "geradeaus" mehrdeutig, dann heißt es "links halten" oder "rechts halten".
// Zuerst aus Zwifts Kreuzungstabelle: Abbiegeart (263 links, 265 geradeaus, 262 rechts) und
// Reihenfolge der Möglichkeiten (links → rechts). Nur ohne passende Marke aus dem Winkel.
const KIND_WORD = {263: 'links', 265: 'geradeaus', 262: 'rechts'};
export function markerTurn(wr, road, rt, fwd, takenRoad, L) {
    if (!wr || !wr.markers) return null;
    const tol = 4000 / (L || 1);
    let best = null, bd = Infinity;
    for (const m of wr.markers) {
        if (m.road !== road || m.fwd !== fwd) continue;
        const o = m.opts.find(x => x.to === takenRoad && x.to !== road);
        if (!o) continue;
        const near = x => Math.abs(mod1(x - rt + 0.5) - 0.5);
        const d = Math.min(o.at != null ? near(o.at) : Infinity, near(m.win[0]), near(m.win[1]),
            rt >= m.win[0] && rt <= m.win[1] ? 0 : Infinity);
        if (d <= tol && d < bd) { bd = d; best = {m, o}; }
    }
    if (!best) return null;
    const {m, o} = best, i = m.opts.indexOf(o), n = m.opts.length;
    const w = KIND_WORD[o.kind];
    // Mehrere Möglichkeiten derselben Art (z. B. zwei "geradeaus" an einer Gabelung): nach Lage
    const same = m.opts.filter(x => x.kind === o.kind).length > 1;
    if (w && !same) return w;
    if (n >= 2 && i === 0) return 'links halten';
    if (n >= 2 && i === n - 1) return 'rechts halten';
    return w || 'geradeaus';
}

// Richtung, wenn die Route an einer Abzweigung auf ihrer Straße bleibt: Zwifts eigene Abbiegeart für das
// Weiterfahren, wenn die Kreuzungstabelle sie kennt; sonst nach dem Winkel (meist „geradeaus“).
function stayTurn(g, road, rt, fwd, p0, p1, p2) {
    const L = g.roadLen.get(road) || 1, tol = 4000 / L;
    for (const m of g.wr?.markers || []) {
        if (m.road !== road || m.fwd !== fwd) continue;
        const near = x => Math.abs(mod1(x - rt + 0.5) - 0.5) <= tol;
        if (!(near(m.win[0]) || near(m.win[1]) || (rt >= m.win[0] && rt <= m.win[1]))) continue;
        const o = m.opts.find(x => x.to === road);
        if (o && KIND_WORD[o.kind]) return KIND_WORD[o.kind];
    }
    const vin = [p1.x - p0.x, p1.z - p0.z], vout = [p2.x - p1.x, p2.z - p1.z];
    const deg = Math.atan2(vin[0] * vout[1] - vin[1] * vout[0], vin[0] * vout[0] + vin[1] * vout[1]) * 180 / Math.PI;
    return deg > 35 ? 'rechts' : deg < -35 ? 'links' : 'geradeaus';
}

function branchTurn(g, road, rt, fwd, takenRoad, vin, vout) {
    const ang = v => Math.atan2(vin[0] * v[1] - vin[1] * v[0], vin[0] * v[0] + vin[1] * v[1]); // > 0: rechts
    const a = ang(vout), deg = a * 180 / Math.PI;
    if (Math.abs(deg) > 150) return 'wenden';
    const mk = markerTurn(g.wr, road, rt, fwd, takenRoad, g.roadLen.get(road));
    if (mk) return mk;
    if (deg > 35) return 'rechts';
    if (deg < -35) return 'links';
    // Andere Möglichkeiten an dieser Stelle und ihre Richtung
    const L = g.roadLen.get(road) || 1, here = roadPoint(g, road, rt);
    const alts = [];
    for (const tr of g.byFrom.get(`${road}|${fwd}`) || []) {
        if (tr.toRoad === takenRoad || Math.abs(mod1(tr.fromRt - rt + 0.5) - 0.5) * L > 4000) continue;
        const Lt = g.roadLen.get(tr.toRoad) || 1, q = roadPoint(g, tr.toRoad, mod1(tr.toRt + (tr.toFwd ? 3000 : -3000) / Lt));
        if (q && here) alts.push(ang([q.x - here.x, q.z - here.z]));
    }
    const cont = roadPoint(g, road, mod1(rt + (fwd ? 3000 : -3000) / L)); // die Straße geht weiter
    if (cont && here && (g.loopRoads.has(road) || Math.hypot(cont.x - here.x, cont.z - here.z) > 1500)) alts.push(ang([cont.x - here.x, cont.z - here.z]));
    if (!alts.length) return deg > 12 ? 'halbrechts' : deg < -12 ? 'halblinks' : 'geradeaus';
    if (alts.every(x => x < a - 0.05)) return 'rechts halten';
    if (alts.every(x => x > a + 0.05)) return 'links halten';
    return 'geradeaus';
}

// Höhenprofil des Wegs zurück zur Route (bzw. zum Rundenstart), danach weiter auf der Route.
// y: Höhe in cm alle PROF_STEP cm, beginnend PROF_BACK hinter dem Fahrer; join: Länge des Wegs
// bis zur Route (ab dem Fahrer).
const PROF_STEP = 1000, PROF_BACK = 10000, PROF_WAY = 1000000, PROF_ROUTE = 100000;
function connectionProfile(g, route, state, path, pieces) {
    const ys = [];
    const rt0 = mod1(state.roadTime);
    for (let s = -PROF_BACK; s < 0; s += PROF_STEP) {
        // dieselbe Straße hinter dem Fahrer (am Ende einer offenen Straße bleibt es dort stehen)
        ys.push(roadHeight(g, state.roadId, rtAfter(g, state.roadId, rt0, s, !!state.forward)));
    }
    const way = Math.min(path.total, PROF_WAY);
    for (let s = 0; s <= way; s += PROF_STEP) ys.push(path.height(s));
    // Ab der Einmündung auf der Route weiter (aus den Routendaten)
    if (path.total <= PROF_WAY) {
        const last = pieces[pieces.length - 1];
        const jrt = rtAfter(g, last.road, last.a, last.len, last.fwd);
        for (const tr of [route.leadin, route.lap]) {
            if (!tr) continue;
            const m = roadMatches(tr, last.road, jrt, last.fwd);
            if (!m.length) continue;
            // Raster fortsetzen: letzter Wegpunkt lag bei sLast, die Einmündung bei way
            const sLast = Math.floor(way / PROF_STEP) * PROF_STEP, d0 = m[0] + sLast - way;
            for (let k = PROF_STEP; k <= PROF_ROUTE; k += PROF_STEP) {
                let d = d0 + k, t = tr;
                if (t === route.leadin && d > t.length) { d -= t.length; t = route.lap; }
                if (t === route.lap) d = route.loop ? ((d % t.length) + t.length) % t.length : Math.min(d, t.length);
                ys.push(pointAt(t, d).y);
            }
            break;
        }
    }
    if (ys.some(y => y == null)) return null; // Höhe nicht überall bekannt: lieber kein Profil
    return {step: PROF_STEP, back: PROF_BACK, join: Math.round(path.total), y: ys.map(Math.round)};
}

export function guide(routes, route, state, track) {
    return guideFull(routes, route, state, track).hint;
}

// Abbiegehinweis (hint) und, abseits der Route, das Höhenprofil des Wegs dorthin (profile) sowie
// der Weg selbst (way: Straßenstücke {road, fwd, a, b, len} ab der eigenen Stelle, für die Automatik;
// nicht bei Wenden)
export function guideFull(routes, route, state, track) {
    let profile = null, way = null;
    const hint = guideHint(routes, route, state, track, p => { profile = p; }, w => { way = w; });
    return {hint, profile, way};
}

function guideHint(routes, route, state, track, setProfile, setWay = () => {}) {
    if (!routes || !route || state.roadId == null || state.roadTime == null) return null;
    const g = graphFor(routes);
    const onRoute = track && track.u != null && !track.offRoute && !track.transfer;
    if (onRoute) {
        // Lage auf Anfahrt oder Runde
        const L0 = route.leadin ? route.leadin.length : 0, L = route.lap.length;
        const onLead = track.u < L0 && route.leadin;
        const tr = onLead ? route.leadin : route.lap;
        const pos = onLead ? track.u : (track.lapPos ?? 0);
        const at = d => {
            // Punkt d cm voraus; auf der Anfahrt geht es danach auf der Runde weiter
            if (onLead && pos + d > tr.length) return {track: route.lap, d: Math.min(L, pos + d - tr.length)};
            if (!onLead && route.loop) return {track: tr, d: (pos + d) % L};
            return {track: tr, d: Math.min(tr.length, pos + d)};
        };
        const idx = (t, d) => { let lo = 0, hi = t.d.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t.d[m] <= d) lo = m; else hi = m; } return lo; };
        let prev = at(0), pi = idx(prev.track, prev.d);
        for (let s = 1000; s <= GUIDE_AHEAD; s += 1000) {
            const cur = at(s), ci = idx(cur.track, cur.d);
            const t0 = prev.track, t1 = cur.track;
            const r0 = t0.road[pi], r1 = t1.road[ci];
            // Geplante Wende auf derselben Straße (eigene Routen): in Zwift mit ↓
            if (route.own && r0 === r1 && t0 === t1 && ci > pi && t0.fwd[pi] !== t0.fwd[ci]) {
                let j = pi;
                while (j < ci && t0.fwd[j + 1] === t0.fwd[pi]) j++;
                const sJ = s - 1000 + Math.max(0, Math.min(1000, t0.d[j] - prev.d));
                return {kind: 'turn', turn: 'wenden', in: Math.round(sJ / 100), path: null};
            }
            // Die Route bleibt auf ihrer Straße, aber eine andere zweigt ab: Auch hier ein Hinweis (meist
            // „geradeaus“). Auf der Karte sah es sonst manchmal nach Abbiegen aus, obwohl es weitergeht.
            if (r0 === r1 && t0 === t1 && ci > pi) {
                const fw = segDir(t0.t, pi, ci);
                const br = (g.byFrom.get(`${r0}|${fw}`) || []).filter(tr => tr.toRoad !== r0);
                for (let j = pi; br.length && j < ci; j++) {
                    const a = mod1(t0.t[j]), b = mod1(t0.t[j + 1]);
                    const span = fw ? mod1(b - a) : mod1(a - b);
                    if (span <= 0 || span > 0.5) continue;
                    const hit = br.find(tr => (fw ? mod1(tr.fromRt - a) : mod1(a - tr.fromRt)) < span);
                    if (!hit) continue;
                    const f = (fw ? mod1(hit.fromRt - a) : mod1(a - hit.fromRt)) / span;
                    const dj = t0.d[j] + f * (t0.d[j + 1] - t0.d[j]);
                    const sJ = s - 1000 + Math.max(0, Math.min(1000, dj - prev.d));
                    // Verlässt die Route die Straße kurz danach doch, gehört die Abzweigung zu diesem Wechsel
                    // (Zwifts Kreuzungspunkt liegt oft einige Meter vor dem Straßenwechsel der Route; Makuri,
                    // Straße 6 nach Farmland: 20 m). Dann gilt der Hinweis des Wechsels, nicht „geradeaus“.
                    const q4 = at(sJ + 4000), i4 = idx(q4.track, q4.d);
                    if (q4.track.road[i4] !== r0 || q4.track.fwd[i4] !== t0.fwd[j]) break;
                    const P = k => { const q = at(k); return pointAt(q.track, q.d); };
                    const turn = stayTurn(g, r0, hit.fromRt, fw, P(sJ - 5000), P(sJ), P(sJ + 3000));
                    const path = [];
                    for (let k = sJ - 500; k <= sJ + 15000; k += 1000) { const p = P(k); path.push(Math.round(p.x), Math.round(p.z)); }
                    return {kind: 'turn', turn, in: Math.round(sJ / 100), path};
                }
            }
            if (r0 !== r1) {
                // Genaue Stelle des Straßenwechsels, damit Richtung und Entfernung nicht springen
                let j = pi;
                while (j < t0.road.length - 1 && t0.road[j + 1] === r0 && t0 === t1) j++;
                const sJ = s - 1000 + Math.max(0, Math.min(1000, (t0.d[j] - prev.d + (t0.d[j] < prev.d ? (route.loop && t0 === route.lap ? L : 0) : 0))));
                const fwd0 = segDir(t0.t, Math.max(0, j - 2), j), rt0 = mod1(t0.t[j]);
                if (isJunction(g, r0, rt0, fwd0, r1)) {
                    const P = k => { const q = at(k); return pointAt(q.track, q.d); };
                    const p0 = P(sJ - 5000), p1 = P(sJ), p2 = P(sJ + 3000);
                    const turn = branchTurn(g, r0, rt0, fwd0, r1, [p1.x - p0.x, p1.z - p0.z], [p2.x - p1.x, p2.z - p1.z]);
                    const path = [];
                    for (let k = sJ - 500; k <= sJ + 15000; k += 1000) { const p = P(k); path.push(Math.round(p.x), Math.round(p.z)); }
                    return {kind: 'turn', turn, in: Math.round(sJ / 100), path};
                }
            }
            prev = cur; pi = ci;
        }
        return null;
    }
    // Auf der Route, aber in Gegenrichtung: wenden
    if (track && track.wrongWay) return {kind: 'back', turn: 'wenden', in: 0, back: null, path: null};
    // Abseits: Weg zurück auf die Route (Punkte alle 30 m entlang Anfahrt und Runde als Ziele)
    const targets = new Map();
    // Eigene Route, noch nicht eingestiegen: zum Start führen, nicht zur nächsten Stelle der Route
    const startOnly = route.own && (!track || track.u == null);
    const maxBack = startOnly ? GUIDE_START : GUIDE_BACK;
    // Eigene Route schon unterwegs verlassen: zurück an die Stelle, wo man sie verlassen hat (oder
    // kurz dahinter), nicht zu einem beliebigen Stück der Route. Sonst führte das Navi am 25.11.2026
    // nach einer falschen Abzweigung bei km 33 zum daneben liegenden Start von „France one“.
    const resume = route.own && !startOnly && track.u != null ? (track.lapPos ?? track.u) : null;
    const inWindow = d => {
        if (resume == null) return true;
        let rel = d - resume;
        if (route.loop) { const L = route.lap.length; rel = ((rel % L) + L + L / 2) % L - L / 2; }
        return rel >= -(track.resumeRange ?? RESUME_BACK) && rel <= (track.resumeRange ?? RESUME_AHEAD);
    };
    for (const tr of [route.leadin, route.lap]) {
        if (!tr) continue;
        for (let i = 0; i < tr.x.length - 3; i += 3) {
            if (startOnly && tr.d[i] > 30000) break;
            if (tr === route.lap && !inWindow(tr.d[i])) continue;
            if (tr.seg[i] !== tr.seg[i + 3]) continue;
            const fwd = segDir(tr.t, i, i + 3), k = `${tr.road[i]}|${fwd}`;
            let l = targets.get(k); if (!l) targets.set(k, l = []);
            l.push(mod1(tr.t[i]));
        }
    }
    const queue = [{road: state.roadId, rt: mod1(state.roadTime), fwd: !!state.forward, cost: 0, pieces: []}];
    const best = new Map();
    let found = null;
    // Auch Wenden prüfen: Liegt die Route hinter einem, ist der Weg nach Wenden oft viel kürzer.
    // Wenden kostet etwas (Abbremsen, Zeit), damit es nur bei echtem Vorteil vorgeschlagen wird.
    // Nicht auf dem Verbindungsstück zwischen Rundenende und -start: Dort fährt man richtig.
    if (!(track && track.transfer)) queue.push({road: state.roadId, rt: mod1(state.roadTime), fwd: !state.forward, cost: UTURN_COST, pieces: [], uturn: true});
    while (queue.length) {
        queue.sort((a, b) => a.cost - b.cost);
        const q = queue.shift();
        if (found && q.cost >= found.cost) break;
        if (!g.roadLen.get(q.road)) continue;
        const k = `${q.road}|${q.fwd}`;
        for (const rt of targets.get(k) || []) {
            const len = aheadLen(g, q.road, q.rt, rt, q.fwd);
            if (len == null) continue;
            const c = q.cost + len;
            if (c <= maxBack && (!found || c < found.cost)) found = {cost: c, uturn: !!q.uturn, pieces: [...q.pieces, {road: q.road, a: q.rt, fwd: q.fwd, len}]};
        }
        for (const tr of g.byFrom.get(k) || []) {
            const len = aheadLen(g, q.road, q.rt, tr.fromRt, q.fwd);
            if (len == null) continue;
            const c = q.cost + len;
            if (c > maxBack) continue;
            const key = `${tr.toRoad}|${tr.toFwd}|${Math.round(tr.toRt * 2000)}`;
            if (best.has(key) && best.get(key) <= c) continue;
            best.set(key, c);
            queue.push({road: tr.toRoad, rt: tr.toRt, fwd: tr.toFwd, cost: c, uturn: q.uturn, pieces: [...q.pieces, {road: q.road, a: q.rt, fwd: q.fwd, len}]});
        }
    }
    if (!found) return track && track.wrongWay ? {kind: 'back', turn: 'wenden', in: 0, back: null, path: null} : null;
    if (found.uturn) return {kind: 'back', turn: 'wenden', in: 0, back: Math.round((found.cost - UTURN_COST) / 100), path: null};
    const usedPieces = found.pieces.filter(p => p.len > 0 || found.pieces.length === 1);
    setWay({pieces: usedPieces.map(p => ({road: p.road, fwd: p.fwd, a: p.a, b: rtAfter(g, p.road, p.a, p.len, p.fwd), len: p.len}))});
    const path = polyline(g, usedPieces);
    try { setProfile(connectionProfile(g, route, state, path, usedPieces)); } catch (e) { console.warn('Höhenprofil Verbindung:', e.message); }
    // Anfahrt zum Start einer eigenen Route: der ganze Weg als Linie (alle 30 m ein Punkt), damit das
    // Navi ihn gestrichelt zeigt, sobald er berechnet ist, nicht erst kurz vor dem Start
    let line = null;
    if (startOnly) {
        line = [];
        for (let k = 0; k < path.total; k += WAY_LINE_STEP) { const q = path.at(k); line.push(Math.round(q.x), Math.round(q.z)); }
        const e = path.at(path.total); line.push(Math.round(e.x), Math.round(e.z));
    }
    // Abzweigung noch weit weg: nur sagen, wie weit die Route entfernt ist
    if (!path.joints.length || path.joints[0] > GUIDE_AHEAD) {
        // Auf dem Verbindungsstück zum Rundenstart: kein "Zurück zur Route", die Anfahrt zählt schon herunter
        if (track && track.transfer) return null;
        return {kind: 'back', turn: null, in: null, back: Math.round(found.cost / 100), path: null, line};
    }
    const s = path.joints[0];
    const a = path.at(s - 2000), p = path.at(s), b = path.at(s + 2000);
    const arrow = [];
    for (let k = s; k <= Math.min(path.total, s + 15000); k += 1000) { const q = path.at(k); arrow.push(Math.round(q.x), Math.round(q.z)); }
    // Richtungswort an der ersten Abzweigung: wie auf der Route zuerst aus Zwifts Kreuzungstabelle
    let turn = null;
    const p0 = usedPieces[0], p1 = usedPieces[1];
    if (p0 && p1 && p1.road !== p0.road) {
        turn = markerTurn(g.wr, p0.road, rtAfter(g, p0.road, p0.a, p0.len, p0.fwd), p0.fwd, p1.road, roadArc(g, p0.road).len || 1);
    }
    return {kind: 'back', turn: turn || turnName(p.x - a.x, p.z - a.z, b.x - p.x, b.z - p.z), in: Math.round(s / 100),
        back: Math.round(found.cost / 100), path: arrow.length >= 4 ? arrow : null, line};
}

// Führt die Route an der aktuellen Stelle (in Fahrtrichtung) entlang?
export function passesHere(route, state) {
    if (!route || state.roadId == null || state.roadTime == null) return false;
    return roadMatches(route.lap, state.roadId, state.roadTime, state.forward).length > 0
        || (!!route.leadin && roadMatches(route.leadin, state.roadId, state.roadTime, state.forward).length > 0);
}
