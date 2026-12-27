// Routenplaner: eigene Routen per Klick auf der Karte, wie in Komoot.
// Jeder Klick wird auf die nächste befahrbare Straße gezogen (Wegpunkt: Straße und Stelle darauf).
// Zwischen zwei Wegpunkten sucht der Planer den kürzesten Weg über das Straßennetz der Welt. Er
// nimmt dabei nur Übergänge, die Zwift an Kreuzungen wirklich anbietet (road.xml) oder die eine
// Zwift-Route fährt, und beachtet Einbahnstraßen. Wenden mitten auf der Strecke nur, wenn es nicht
// anders geht; die Stelle wird dann gemeldet (in Zwift: Taste ↓).
// Längen kommen aus Zwifts Straßenkurven selbst (Bogenlänge): Die Straßenposition 0…1 verteilt
// sich nicht gleichmäßig auf die Länge, "Anteil × Straßenlänge" läge bis zu 25 % daneben.
// Nur lesend: Die Route bleibt im Navi (data/eigene-routen.json); an Zwift geht nichts.
import fs from 'node:fs';
import path from 'node:path';
import {graphFor, roadPoint, roadHeight, startOf, mod1, markerTurn, roadArc, arcAt, rtAtArc} from './offers.mjs';
import {rideable, roadAt, sampleRoad, isRunning} from './worldroads.mjs';
import {forSport} from './routes.mjs';
import {pointAt} from './tracker.mjs';

const SNAP_MAX = 20000;     // Klick höchstens 200 m neben einer Straße
const UTURN_COST = 300000;  // Wenden zählt wie 3 km Umweg: nur, wenn es anders nicht geht
const SAMPLE = 1000;        // Ergebnis alle 10 m
const START_MAX = 1500000;  // Einstieg über eine Zwift-Route: höchstens 15 km Anfahrt

// Zwifts Weltnummern (Ordner worldN) mit Namen; Crit City hat nur Event-Routen und fehlt darum im Planer
export const WORLD_NAMES = {1: 'Watopia', 2: 'Richmond', 3: 'London', 4: 'New York', 5: 'Innsbruck', 6: 'Bologna',
    7: 'Yorkshire', 8: 'Crit City', 9: 'Makuri Islands', 10: 'France', 11: 'Paris', 12: 'Red Rock', 13: 'Scotland'};

// --- kleine Vorrangwarteschlange für die Wegsuche ---
class Heap {
    constructor() { this.a = []; }
    get size() { return this.a.length; }
    push(v) { const a = this.a; a.push(v); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p].cost <= a[i].cost) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
    pop() {
        const a = this.a, top = a[0], last = a.pop();
        if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i;
            if (l < a.length && a[l].cost < a[m].cost) m = l; if (r < a.length && a[r].cost < a[m].cost) m = r;
            if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
        return top;
    }
}

// --- Planungsgrundlage je Welt und Sportart ---
// g: Straßengraph aus offers.mjs; dazu Bogenlängen je Straße und die Straßen, die Zwift-Routen der
// eigenen Sportart benutzen (die gelten als befahrbar, auch wenn road.xml anderes sagt).
const ctxCache = new WeakMap();
function context(routes) {
    const g = graphFor(routes);
    let c = ctxCache.get(g);
    if (c) return c;
    const routeRoads = new Set(), routeDirs = new Map();
    for (const r of routes) for (const t of [r.lap, r.leadin]) if (t) for (let i = 0; i < t.road.length; i++) {
        if (forSport(r) && !r.eventOnly) routeRoads.add(t.road[i]);
        if (t.fwd) { let s = routeDirs.get(t.road[i]); if (!s) routeDirs.set(t.road[i], s = new Set()); s.add(!!t.fwd[i]); }
    }
    c = {g, routeRoads, routeDirs, snap: null};
    ctxCache.set(g, c);
    return c;
}
const wrRoad = (c, road) => c.g.wr?.byId.get(road) || null;
const usable = (c, road) => { const rd = wrRoad(c, road); return c.routeRoads.has(road) || (rd ? rideable(rd) : c.g.roadLen.has(road)); };
// Richtung erlaubt? road.xml markiert manche Straßen als Einbahn, Zwift-Routen fahren sie aber teils
// rückwärts (z. B. in Paris). Darum gilt auf solchen Straßen: erlaubt ist, was Zwift-Routen dort
// fahren; fährt keine Route darüber, beide Richtungen.
const allowed = (c, road, fwd) => { if (!wrRoad(c, road)?.oneWay) return true; const d = c.routeDirs.get(road); return !d || d.has(fwd); };
const looped = (c, road) => { const rd = wrRoad(c, road); return rd ? rd.looped : c.g.loopRoads.has(road); };

// Bogenlänge einer Straße: s(t) als Tabelle (gemeinsam mit dem Navi, siehe roadArc in offers.mjs)
const arc = (c, road) => roadArc(c.g, road);
const sAt = (c, road, t) => arcAt(c.g, road, t);
const tAt = (c, road, s) => rtAtArc(c.g, road, s, looped(c, road));
// Weg (cm) auf einer Straße von t=a nach t=b in Fahrtrichtung, oder null (nicht über das Ende hinaus)
function ahead(c, road, a, b, fwd) {
    const sa = sAt(c, road, a), sb = sAt(c, road, b);
    let d = fwd ? sb - sa : sa - sb;
    if (d < -1) { if (!looped(c, road)) return null; d += arc(c, road).len; }
    return Math.max(0, d);
}
// Punkt auf der Straße: aus Zwifts Straßenkurve, wo vorhanden (überall genau), sonst aus den Routendaten
function pointOn(c, road, rt) {
    const rd = wrRoad(c, road);
    if (rd) { const p = roadAt(rd, rt); return {x: p.x, z: p.z}; }
    return roadPoint(c.g, road, rt) || {x: 0, z: 0};
}

// Stützpunkte aller befahrbaren Straßen einer Welt, zum Einrasten der Klicks
function snapPoints(c) {
    if (c.snap) return c.snap;
    const s = [], seen = new Set();
    for (const rd of c.g.wr?.roads || []) {
        if (!usable(c, rd.id) || !c.g.roadLen.has(rd.id)) continue;
        seen.add(rd.id);
        for (const p of sampleRoad(rd, 800).pts) s.push({road: rd.id, t: p.t, x: p.x, z: p.z});
    }
    for (const [road, P] of c.g.pts) if (!seen.has(road) && usable(c, road)) for (const p of P) s.push({road, t: p.t, x: p.x, z: p.z});
    return (c.snap = s);
}

// Klick (Weltkoordinaten, cm) -> nächste Stelle auf einer befahrbaren Straße, oder null
// Gibt es die Straße im Straßennetz der Welt (für den Import fremder Routen)
export const hasRoad = (routes, road) => context(routes).g.roadLen.has(road);

export function snap(routes, x, z) {
    const c = context(routes);
    let best = null, bd = Infinity;
    for (const p of snapPoints(c)) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = p; } }
    if (!best || Math.sqrt(bd) > SNAP_MAX) return null;
    // fein nachsuchen um den gefundenen Stützpunkt (±8 m in 0,8-m-Schritten)
    const s0 = sAt(c, best.road, best.t);
    let t = best.t;
    for (let k = -10; k <= 10; k++) {
        const tt = tAt(c, best.road, s0 + k * 80), p = pointOn(c, best.road, tt);
        const d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d < bd) { bd = d; t = tt; }
    }
    const p = pointOn(c, best.road, t);
    return {road: best.road, rt: +t.toFixed(6), x: Math.round(p.x), z: Math.round(p.z), dist: Math.round(Math.sqrt(bd))};
}

// Kürzester Weg von einer Stelle (mit erlaubten Startrichtungen) zu einer anderen.
// Ergebnis: {pieces: [{road, a, fwd, len}], cost, startFwd, endFwd} oder null.
function leg(c, from, dirs, to, maxCost = Infinity) {
    const g = c.g, heap = new Heap(), best = new Map();
    for (const fwd of dirs) heap.push({road: from.road, rt: from.rt, fwd, cost: 0, prev: null, piece: null});
    let done = null;
    while (heap.size) {
        const q = heap.pop();
        if (done && q.cost >= done.cost) break;
        if (q.road === to.road && (to.fwd == null || q.fwd === to.fwd)) {
            const d = ahead(c, q.road, q.rt, to.rt, q.fwd);
            if (d != null && q.cost + d <= maxCost && (!done || q.cost + d < done.cost))
                done = {cost: q.cost + d, node: q, last: {road: q.road, a: q.rt, fwd: q.fwd, len: d}};
        }
        for (const tr of g.byFrom.get(`${q.road}|${q.fwd}`) || []) {
            if (!usable(c, tr.toRoad) || !allowed(c, tr.toRoad, tr.toFwd)) continue;
            const d = ahead(c, q.road, q.rt, tr.fromRt, q.fwd);
            if (d == null) continue;
            const cost = q.cost + d;
            if (cost > maxCost) continue;
            const key = `${tr.toRoad}|${tr.toFwd}|${Math.round(tr.toRt * 4000)}`;
            if (best.has(key) && best.get(key) <= cost) continue;
            best.set(key, cost);
            heap.push({road: tr.toRoad, rt: tr.toRt, fwd: tr.toFwd, cost, prev: q, piece: {road: q.road, a: q.rt, fwd: q.fwd, len: d}});
        }
    }
    if (!done) return null;
    const pieces = [done.last];
    for (let n = done.node; n && n.piece; n = n.prev) pieces.unshift(n.piece);
    return {pieces, cost: done.cost, endFwd: done.last.fwd, startFwd: pieces[0].fwd};
}

const dirsAt = (c, road) => [true, false].filter(f => allowed(c, road, f));

// Wie leg, aber von einer Stelle in einer Richtung zu mehreren Zielen auf einmal (dieselbe Stelle auf
// deckungsgleichen Straßen). Ergebnis: Map "Zielindex|Ankunftsrichtung" -> {pieces, cost}. Sucht nur
// bis „bester Treffer + Wenden“: was teurer ankommt, schlägt nie den besten Treffer mit Wende danach.
function legMulti(c, from, fwd, targets) {
    const g = c.g, heap = new Heap(), best = new Map(), found = new Map();
    let bound = Infinity;
    heap.push({road: from.road, rt: from.rt, fwd, cost: 0, prev: null, piece: null});
    while (heap.size) {
        const q = heap.pop();
        if (q.cost > bound) break;
        targets.forEach((to, m) => {
            if (q.road !== to.road) return;
            const d = ahead(c, q.road, q.rt, to.rt, q.fwd);
            if (d == null) return;
            const key = `${m}|${q.fwd}`, cost = q.cost + d;
            if (found.has(key) && found.get(key).cost <= cost) return;
            found.set(key, {cost, node: q, last: {road: q.road, a: q.rt, fwd: q.fwd, len: d}});
            bound = Math.min(bound, cost + UTURN_COST);
        });
        for (const tr of g.byFrom.get(`${q.road}|${q.fwd}`) || []) {
            if (!usable(c, tr.toRoad) || !allowed(c, tr.toRoad, tr.toFwd)) continue;
            const d = ahead(c, q.road, q.rt, tr.fromRt, q.fwd);
            if (d == null) continue;
            const cost = q.cost + d;
            if (cost > bound) continue;
            const key = `${tr.toRoad}|${tr.toFwd}|${Math.round(tr.toRt * 4000)}`;
            if (best.has(key) && best.get(key) <= cost) continue;
            best.set(key, cost);
            heap.push({road: tr.toRoad, rt: tr.toRt, fwd: tr.toFwd, cost, prev: q, piece: {road: q.road, a: q.rt, fwd: q.fwd, len: d}});
        }
    }
    const out = new Map();
    for (const [key, f] of found) {
        if (f.cost > bound) continue;
        const pieces = [f.last];
        for (let n = f.node; n && n.piece; n = n.prev) pieces.unshift(n.piece);
        out.set(key, {pieces, cost: f.cost});
    }
    return out;
}

// Dieselbe Stelle auf anderen Straßen: Zwift legt an Überleitungen manchmal zwei Straßen auf längere
// Stücke genau übereinander (z. B. Watopia 93 und 77). Ein Klick dort rastet auf eine davon ein; liegt
// er hinter der Überleitung, ginge es auf dieser Straße nicht weiter und der Planer müsste wenden.
const OVERLAP = 200; // höchstens 2 m auseinander: dieselbe Fahrbahn
function sameSpot(c, w) {
    const p = pointOn(c, w.road, w.rt), out = [{road: w.road, rt: w.rt}], cand = new Map();
    for (const q of snapPoints(c)) {
        if (q.road === w.road) continue;
        const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
        if (d < 1000 ** 2 && !(cand.get(q.road)?.d <= d)) cand.set(q.road, {t: q.t, d});
    }
    for (const [road, {t}] of cand) {
        let bt = t, bd = Infinity;
        for (const step of [80, 8]) {
            const s0 = sAt(c, road, bt);
            for (let k = -10; k <= 10; k++) {
                const tt = tAt(c, road, s0 + k * step), q = pointOn(c, road, tt), d = Math.hypot(q.x - p.x, q.z - p.z);
                if (d < bd) { bd = d; bt = tt; }
            }
        }
        if (bd <= OVERLAP) out.push({road, rt: bt});
    }
    return out;
}

// Weg aus Straßenstücken als Funktion "Stelle nach s cm"
function trace(c, pieces) {
    let st = 0;
    for (const p of pieces) { p.start = st; p.s0 = sAt(c, p.road, p.a); st += p.len; }
    const locate = s => {
        s = Math.max(0, Math.min(st, s));
        let lo = 0, hi = pieces.length - 1;
        while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pieces[m].start <= s) lo = m; else hi = m - 1; }
        const p = pieces[lo], ds = s - p.start;
        return {road: p.road, rt: tAt(c, p.road, p.fwd ? p.s0 + ds : p.s0 - ds), fwd: p.fwd, i: lo};
    };
    return {total: st, locate, at: s => { const q = locate(s); return pointOn(c, q.road, q.rt); }};
}

// Abbiegeart an einer Stelle des Wegs aus der Richtungsänderung
function turnAt(path, s) {
    const p = path.at(s), a = path.at(s - 2000), b = path.at(s + 2000);
    const ax = p.x - a.x, az = p.z - a.z, bx = b.x - p.x, bz = b.z - p.z;
    const cross = (ax * bz - az * bx) / ((Math.hypot(ax, az) * Math.hypot(bx, bz)) || 1);
    return cross > 0.25 ? 'rechts' : cross < -0.25 ? 'links' : 'geradeaus';
}

// Ganze Route aus Wegpunkten [{road, rt}] berechnen. loop: zurück zum ersten Wegpunkt.
// exact: zusätzlich Punkte genau an jedem Straßenwechsel (fürs Navi: keine Lücke in der Zuordnung)
export function planRoute(routes, waypoints, {loop = false, exact = false} = {}) {
    const c = context(routes), g = c.g;
    const wps = waypoints.filter(w => w && g.roadLen.has(w.road));
    if (wps.length < 2) return {error: 'zu wenige Wegpunkte', distance: 0};
    const stops = loop ? [...wps, wps[0]] : wps;
    // Wegpunkt für Wegpunkt der kürzeste Weg. Wenden zählt wie 3 km Umweg, kommt also nur, wenn es
    // nicht anders geht oder viel kürzer ist (Wegpunkt knapp hinter einem). An Wegpunkten in keep
    // bleiben alle Ankünfte (Stelle, Richtung) im Rennen und der nächste Abschnitt entscheidet mit.
    const solve = (spots, keep = new Set()) => {
        let states = spots[0].map((_, j) => ({j, fwd: null, cost: 0, prev: null}));
        for (let i = 0; i + 1 < stops.length; i++) {
            const next = new Map();
            for (const st of states) {
                const from = spots[i][st.j];
                const departs = st.fwd == null ? dirsAt(c, from.road).map(f => [f, 0])
                    : [[st.fwd, 0], ...(allowed(c, from.road, !st.fwd) ? [[!st.fwd, UTURN_COST]] : [])];
                for (const [f, pen] of departs) for (const [key, l] of legMulti(c, from, f, spots[i + 1])) {
                    const [m, endFwd] = key.split('|'), cost = st.cost + pen + l.cost;
                    if (!(next.get(key)?.cost <= cost)) next.set(key, {j: +m, fwd: endFwd === 'true', cost, prev: st, l, uturn: pen > 0});
                }
            }
            if (!next.size) return {failedLeg: i};
            states = [...next.values()];
            if (!keep.has(i + 1)) states = [states.reduce((a, b) => b.cost < a.cost ? b : a)];
        }
        const chain = [];
        for (let st = states.reduce((a, b) => b.cost < a.cost ? b : a); st.prev; st = st.prev) chain.unshift(st);
        return {chain, uturns: chain.filter(st => st.uturn).length};
    };
    let spots = stops.map(w => [w]), sol = solve(spots);
    if (sol.failedLeg != null) return {error: `kein Weg zu Wegpunkt ${sol.failedLeg + 2}`, failedLeg: sol.failedLeg, distance: 0};
    // Muss an einem Wegpunkt gewendet werden: dort auch die andere Ankunftsrichtung und deckungsgleiche
    // Straßen (sameSpot) prüfen. Nur dort, damit sich gespeicherte Routen sonst nicht ändern; anderswo
    // könnte die zweite Straße zudem eine ungewollte Abkürzung öffnen.
    if (sol.uturns) {
        const at = new Set(sol.chain.flatMap((st, i) => st.uturn ? [i] : []));
        spots = spots.map((s, i) => at.has(i) ? sameSpot(c, stops[i]) : s);
        const alt = solve(spots, at);
        if (alt.chain && alt.uturns < sol.uturns) sol = alt;
    }
    const chain = sol.chain;
    const pieces = [], legs = [], uturns = [];
    const startFwd = chain[0].l.pieces[0].fwd;
    let at = 0;
    chain.forEach((st, i) => {
        if (st.uturn) { const w = spots[i][st.prev.j], p = pointOn(c, w.road, w.rt); uturns.push({wp: i, s: Math.round(at), x: Math.round(p.x), z: Math.round(p.z)}); }
        legs.push({len: Math.round(st.l.cost), uturn: st.uturn});
        pieces.push(...st.l.pieces);
        at += st.l.cost;
    });
    // Zusammenhängende Stücke derselben Straße und Richtung zusammenfassen
    const merged = [];
    for (const p of pieces) {
        if (!(p.len > 0.5)) continue;
        const m = merged[merged.length - 1];
        if (m && m.road === p.road && m.fwd === p.fwd && Math.abs(ahead(c, m.road, m.a, p.a, m.fwd) - m.len) < 50) m.len += p.len;
        else merged.push({road: p.road, a: p.a, fwd: p.fwd, len: p.len});
    }
    const path = trace(c, merged), total = path.total;
    // Geometrie und Höhe alle 10 m (Punkte aus Zwifts Straßenkurve)
    const x = [], z = [], y = [], d = [];
    const track = {road: [], t: [], fwd: [], seg: []}; // Straßenstellen je Punkt, für das Fahren im Navi
    let lastY = null;
    const extra = exact ? merged.slice(1).flatMap(m => [m.start - 1, m.start]).filter(s => s > 0 && s < total) : [];
    for (let s = 0, k = 0; ; ) {
        const q = path.locate(s), p = pointOn(c, q.road, q.rt);
        let h = roadHeight(g, q.road, q.rt);
        if (h == null) h = lastY ?? 0;
        lastY = h;
        x.push(Math.round(p.x)); z.push(Math.round(p.z)); y.push(Math.round(h)); d.push(Math.round(s));
        track.road.push(q.road); track.t.push(+q.rt.toFixed(6)); track.fwd.push(q.fwd); track.seg.push(q.i);
        if (s >= total) break;
        const next = Math.min(total, (Math.floor(s / SAMPLE) + 1) * SAMPLE);
        while (k < extra.length && extra[k] <= s) k++;
        s = k < extra.length && extra[k] < next ? extra[k] : next;
    }
    // Höhenmeter: über 50 m geglättet, damit kleine Wellen der Straßenkurve nicht mitzählen
    let ascent = 0;
    const sm = y.map((_, i) => { let a = 0, n = 0; for (let k = Math.max(0, i - 2); k <= Math.min(y.length - 1, i + 2); k++) { a += y[k]; n++; } return a / n; });
    for (let i = 1; i < sm.length; i++) if (sm[i] > sm[i - 1]) ascent += sm[i] - sm[i - 1];
    // Abzweigungen: jeder Wechsel auf eine andere Straße
    const turns = [];
    for (let i = 1; i < merged.length; i++) {
        if (merged[i].road === merged[i - 1].road && merged[i].fwd === merged[i - 1].fwd) continue;
        const s = merged[i].start, p = path.at(s);
        // dieselbe Straße zurück: wenden; sonst Zwifts Abbiegeart an der Kreuzung, ohne sie der Winkel
        let turn = 'wenden';
        if (merged[i].road !== merged[i - 1].road) {
            const q = path.locate(Math.max(0, s - 1));
            turn = markerTurn(g.wr, q.road, q.rt, q.fwd, merged[i].road, g.roadLen.get(q.road)) || turnAt(path, s);
        }
        turns.push({s: Math.round(s), road: merged[i].road, fwd: merged[i].fwd, turn, x: Math.round(p.x), z: Math.round(p.z)});
    }
    return {distance: Math.round(total), ascent: Math.round(ascent), x, z, y, d, track, legs, uturns, turns, startFwd, loop,
        pieces: merged.map(p => ({road: p.road, a: +p.a.toFixed(6), fwd: p.fwd, len: Math.round(p.len)}))};
}

// Wo Zwift einen beim Start einer Route über die Routenauswahl absetzt: auf der (Event-)Anfahrt so
// weit vor ihrem Ende, wie die Free-Ride-Anfahrt lang ist (freeRideLeadinDistanceInMeters). An
// echten Fahrten geprüft: meist 5–25 m genau; der Anfang der Event-Anfahrt lag oft km daneben.
// Ohne Anfahrt: Rundenstart. Ergebnis mit Punkt und Index auf der Strecke (für die Richtung).
// Bei Fahrten gelernte Startpunkte (spawns.mjs) gehen vor: (hash) => {road, rt, fwd, x, z} | null
let learned = () => null;
export function setLearnedStarts(fn) { learned = fn || (() => null); }

function spawnOf(r) {
    const L = learned(r.hash);
    if (L) return {...L, t: null};
    const t = r.leadin && r.leadin.x.length > 2 ? r.leadin : r.lap;
    let d = 0;
    if (t === r.leadin && r.freeRideLeadin != null) d = Math.max(0, t.length - r.freeRideLeadin * 100);
    if (t === r.lap) return {...startOf(r), t, i: 0, x: t.x[0], z: t.z[0]};
    const p = pointAt(t, d), i = Math.min(p.i, t.x.length - 2);
    // Richtung auf der Straße aus den nächsten Punkten derselben Straße
    let j = i + 1;
    while (j < t.x.length - 1 && t.road[j + 1] === t.road[i] && j < i + 4) j++;
    let dt = t.t[j] - t.t[i]; if (dt > 0.5) dt -= 1; else if (dt < -0.5) dt += 1;
    if (t.road[j] !== t.road[i] || !dt) { // zu kurzes Stück: Punkt davor nehmen
        dt = t.t[i] - t.t[Math.max(0, i - 1)]; if (dt > 0.5) dt -= 1; else if (dt < -0.5) dt += 1;
    }
    // Stelle auf der Straße zwischen den beiden Streckenpunkten
    let rt = t.t[i];
    if (t.road[i + 1] === t.road[i]) {
        let du = t.t[i + 1] - t.t[i]; if (du > 0.5) du -= 1; else if (du < -0.5) du += 1;
        rt += du * Math.max(0, Math.min(1, (d - t.d[i]) / ((t.d[i + 1] - t.d[i]) || 1)));
    }
    return {road: t.road[i], rt: mod1(rt), fwd: dt > 0, t, i, x: p.x, z: p.z};
}

// Startpunkte der Zwift-Routen einer Welt (für die Karte des Planers), gleiche Stelle zusammengefasst
export function zwiftStarts(routes) {
    const out = new Map();
    for (const r of routes) {
        // nur Routen, die man in Zwifts Routenauswahl wirklich starten kann (siehe applyRouteMenu)
        if (r.eventOnly || r.selectable === false || !forSport(r) || /Climb Portal/.test(r.name)) continue;
        const s = spawnOf(r), t = s.t;
        const k = `${s.road}|${s.fwd}|${Math.round(s.rt * 200)}`;
        let e = out.get(k);
        if (!e) {
            // Fahrtrichtung am Start (für das Fähnchen): erster Punkt der Strecke mindestens 20 m weiter,
            // bei gelernten Startpunkten 20 m weiter auf der Straße
            let dx = 0, dz = 0;
            if (t) {
                let j = s.i + 1;
                while (j < t.x.length - 1 && Math.hypot(t.x[j] - s.x, t.z[j] - s.z) < 2000) j++;
                dx = t.x[j] - s.x; dz = t.z[j] - s.z;
            } else {
                const rd = graphFor(routes).wr?.byId.get(s.road);
                if (rd) { const Lr = sampleRoad(rd, 2000).length || 1, q = roadAt(rd, mod1(s.rt + (s.fwd ? 2000 : -2000) / Lr)); dx = q.x - s.x; dz = q.z - s.z; }
            }
            const n = Math.hypot(dx, dz) || 1;
            out.set(k, e = {x: Math.round(s.x), z: Math.round(s.z), road: s.road, rt: s.rt, fwd: s.fwd,
                dir: [+(dx / n).toFixed(3), +(dz / n).toFixed(3)], routes: []});
        }
        e.routes.push({hash: r.hash, name: r.name});
    }
    return [...out.values()];
}

// Mit welcher Zwift-Route kommt man am schnellsten zum Anfang der eigenen Route?
// Anfahrt = Weg über Straßen vom Startpunkt der Zwift-Route bis zum ersten Wegpunkt, ankommend in
// der Richtung, in der die eigene Route beginnt.
export function startSuggestions(routes, first, startFwd, limit = 3) {
    const c = context(routes);
    if (!first || !c.g.roadLen.has(first.road)) return [];
    const target = {road: first.road, rt: first.rt, fwd: startFwd ?? undefined}; // in Startrichtung ankommen
    const res = [];
    for (const st of zwiftStarts(routes)) {
        if (!c.g.roadLen.has(st.road)) continue;
        const l = leg(c, st, [st.fwd], target, START_MAX);
        if (!l) continue;
        res.push({routes: st.routes, approach: Math.round(l.cost), x: st.x, z: st.z});
    }
    res.sort((a, b) => a.approach - b.approach);
    return res.slice(0, limit);
}

// --- Gespeicherte eigene Routen (data/eigene-routen.json) ---
// seed: Beispielrouten fürs Testpaket (vorgaben/eigene-routen.json). Nur beim allerersten Start, solange
// es die eigene Datei noch nicht gibt; danach gehören sie dem Tester (auch löschen bleibt gelöscht).
export class OwnRoutes {
    constructor(file, seed = null) {
        this.file = file; this.list = [];
        try { this.list = JSON.parse(fs.readFileSync(file, 'utf8')); }
        catch { if (seed && !fs.existsSync(file)) try { this.list = JSON.parse(fs.readFileSync(seed, 'utf8')); } catch { /* keine Vorgaben */ } }
    }
    save() { fs.mkdirSync(path.dirname(this.file), {recursive: true}); fs.writeFileSync(this.file, JSON.stringify(this.list, null, 1)); }
    get(id) { return this.list.find(q => q.id === id) || null; }
    upsert(r) {
        const i = this.list.findIndex(q => q.id === r.id);
        if (i >= 0) this.list[i] = r; else this.list.push(r);
        this.save();
        return r;
    }
    // Länge und Höhenmeter mit dem aktuellen Planer neu: Ältere Planer rechneten anders, gespeichert blieb die
    // alte Zahl. plan(entry) liefert {distance, ascent} oder null (Welt fehlt, kein Weg). Wegpunkte bleiben,
    // also auch die Routenversion. Gibt die Zahl der geänderten Routen zurück; gespeichert wird nur bei Änderung.
    refreshLengths(plan) {
        let n = 0;
        for (const r of this.list) {
            const p = plan(r);
            if (!p || !(p.distance > 0) || (p.distance === r.distance && p.ascent === r.ascent)) continue;
            r.distance = p.distance; r.ascent = p.ascent; n++;
        }
        if (n) this.save();
        return n;
    }
    remove(id) { const n = this.list.length; this.list = this.list.filter(q => q.id !== id); if (this.list.length !== n) this.save(); return n !== this.list.length; }
}
export const sportNow = () => isRunning() ? 'run' : 'ride';

// --- Eigene Route im Navi fahren ---
// Kennung im Navi: Zahl jenseits von Zwifts Routenkennungen (die passen in 32 Bit), aus der Kennung
// der gespeicherten Route abgeleitet und damit gleichbleibend.
export const OWN_BASE = 1e10;
export const ownHash = id => OWN_BASE + parseInt(String(id).replace(/[^0-9a-f]/gi, '').slice(0, 8) || '0', 16);
export const isOwnHash = h => +h >= OWN_BASE;

// Gespeicherte Route -> Routenobjekt wie die Zwift-Routen (Runde ohne Anfahrt), damit Positions-
// bestimmung, Abbiegehinweise und Automatik ohne Sonderwege funktionieren. Jedes Straßenstück des
// Wegs bekommt eine eigene Abschnittsnummer (seg): So verbindet die Zuordnung keine Punkte über einen
// Straßenwechsel oder eine Wende hinweg.
export function ownToRoute(routes, entry) {
    const plan = planRoute(routes, entry.waypoints, {loop: !!entry.loop, exact: true});
    if (plan.error) return {error: plan.error};
    const lap = {x: plan.x, y: plan.y, z: plan.z, d: plan.d, road: plan.track.road, t: plan.track.t, fwd: plan.track.fwd,
        seg: plan.track.seg, length: plan.distance};
    return {
        hash: ownHash(entry.id), own: true, ownId: entry.id, name: entry.name, world: entry.world, sport: entry.sport,
        distance: plan.distance / 100, ascent: plan.ascent / 100, leadinDistance: 0, eventOnly: false,
        loop: !!entry.loop, gap: 0, lap, leadin: null, low: null, heightScale: routes[0]?.heightScale || 1,
        // Wertungen hängen nur an der Straße, nicht an der Route: dieselben wie bei den Zwift-Routen
        segments: routes.findSegments ? routes.findSegments(lap) : [], leadinSegments: [],
        uturns: plan.uturns, turns: plan.turns, startFwd: plan.startFwd,
    };
}

// Sprint- und Bergwertungen einer Welt als Linien für die Karte des Planers. Sie hängen nur an der
// Straße (und Richtung), deshalb aus den Wertungen aller Zwift-Routen zusammengetragen, jede einmal.
export function worldSegments(routes) {
    const out = [];
    for (const r of routes) {
        if (r.own || !forSport(r)) continue;
        for (const [tr, list] of [[r.lap, r.segments], [r.leadin, r.leadinSegments]]) {
            if (!tr || !list) continue;
            for (const s of list) {
                const a = pointAt(tr, s.from), len = s.to - s.from;
                if (out.some(o => o.kind === s.kind && Math.hypot(o.x0 - a.x, o.z0 - a.z) < 3000 && Math.abs(o.len - len) < 5000)) continue;
                const pts = [];
                for (let d = s.from; d < s.to; d += 1000) { const p = pointAt(tr, d); pts.push(Math.round(p.x), Math.round(p.z)); }
                const b = pointAt(tr, s.to); pts.push(Math.round(b.x), Math.round(b.z));
                out.push({kind: s.kind, len: Math.round(len), climb: s.climb, grade: s.grade, x0: a.x, z0: a.z, pts});
            }
        }
    }
    return out.map(({x0, z0, ...o}) => o);
}
