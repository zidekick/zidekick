// Climb Portal: die Anstiege hinter Zwifts Portal (nur lesend aus assets\Worlds\roads.wad,
// Worlds/portal/road_<id>.xml). Jede Portal-Straße hat dasselbe Format wie die Straßen der Welten,
// dazu Name, Länge, Höhenmeter und die Stelle des Zielbogens (portalRoadEndGateRoadTime).
// Im Portal meldet Zwift portal=true, roadId = Portal-Straße und Koordinaten relativ zum ersten
// Stützpunkt der Straße (an einer echten Fahrt geprüft, ± Fahrspur). Daraus entstehen zwei Routen im
// Format der übrigen Routen: Auffahrt bis zum Zielbogen und Abfahrt zurück, beide in diesem
// „Portal-Raum“, damit Positionsbestimmung, Profil und Karte ohne Sonderwege funktionieren.
// Zwifts Daten werden nur hier auf dem Rechner gelesen, nicht gespeichert oder weitergegeben.
import fs from 'node:fs';
import path from 'node:path';
import {unpackWad, wadEntries} from './wad.mjs';
import {parseRoadXml, roadAt, zwiftInstallDir} from './worldroads.mjs';
import {planRoute} from './planner.mjs';

const HASH_BASE = 9e9;   // über allen Zwift-Routen (uint32), unter den eigenen Routen (OWN_BASE 1e10)
const STEP = 1000;       // Abtastung der Routen: alle 10 m

export const portalHash = (id, down = false) => HASH_BASE + id * 2 + (down ? 1 : 0);
export const isPortalHash = h => +h >= HASH_BASE && +h < 1e10;

let roads = null;
// Alle Portal-Straßen: id -> {id, name, length, ascent (cm), endGate, rd, origin [x, y, z]}.
// Ohne Zwift-Installation leer.
export function portalRoads() {
    if (roads) return roads;
    roads = new Map();
    const dir = zwiftInstallDir();
    const file = dir && path.join(dir, 'assets', 'Worlds', 'roads.wad');
    if (!file || !fs.existsSync(file)) return roads;
    try {
        for (const e of wadEntries(unpackWad(fs.readFileSync(file)))) {
            if (!/Worlds\/portal\/road_\d+\.xml$/i.test(e.name)) continue;
            const xml = e.data.toString('utf8');
            const meta = tag => (xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`)) || [])[1];
            const rd = parseRoadXml(xml).roads[0];
            if (!rd || rd.nodes.length < 12) continue;
            roads.set(rd.id, {
                id: rd.id, name: (meta('m_PortalRoadUserFacingName') || meta('m_PortalRoadInternalName') || `Portal ${rd.id}`).trim(),
                length: +meta('m_PortalRoadCourseLength') || 0, ascent: +meta('m_PortalRoadCourseAscentF') || 0,
                endGate: +meta('portalRoadEndGateRoadTime') || 1, rd, origin: rd.nodes.slice(0, 3),
            });
        }
    } catch (e) { console.warn('Portal-Straßen:', e.message); }
    return roads;
}
export function resetPortal() { roads = null; built.clear(); }

// Straße zwischen roadTime a und b (a > b: rückwärts) alle STEP cm abtasten, relativ zum Ursprung.
function sample(p, a, b) {
    const N = p.rd.nodes.length / 3, K = Math.max(400, Math.ceil(N * 60 * Math.abs(b - a)));
    const [ox, oy, oz] = p.origin, fine = [];
    let s = 0;
    for (let k = 0; k <= K; k++) {
        const t = a + (b - a) * k / K, q = roadAt(p.rd, t), pt = {t, x: q.x - ox, y: q.y - oy, z: q.z - oz};
        if (k) s += Math.hypot(pt.x - fine[k - 1].x, pt.z - fine[k - 1].z);
        pt.s = s; fine.push(pt);
    }
    const lap = {x: [], y: [], z: [], d: [], road: [], t: [], fwd: [], seg: [], length: s};
    const fwd = b > a;
    let j = 0;
    for (let d = 0; ; d = Math.min(d + STEP, s)) {
        while (j < K - 1 && fine[j + 1].s < d) j++;
        const A = fine[j], B = fine[j + 1], f = (d - A.s) / ((B.s - A.s) || 1);
        for (const k of ['x', 'y', 'z', 't']) lap[k].push(A[k] + f * (B[k] - A[k]));
        lap.d.push(d); lap.road.push(p.id); lap.fwd.push(fwd); lap.seg.push(0);
        if (d >= s) break;
    }
    return lap;
}

const built = new Map();
// Portal-Anstieg als Route: Auffahrt (Start bis Zielbogen) oder Abfahrt (zurück). null, wenn unbekannt.
export function portalRoute(id, down = false) {
    const key = id * 2 + (down ? 1 : 0);
    if (built.has(key)) return built.get(key);
    const p = portalRoads().get(id);
    if (!p) return null;
    const lap = down ? sample(p, p.endGate, 0) : sample(p, 0, p.endGate);
    let up = 0;
    for (let i = 1; i < lap.y.length; i++) up += Math.max(0, lap.y[i] - lap.y[i - 1]);
    const r = {
        hash: portalHash(id, down), portal: true, portalId: id, down, name: p.name, world: id, sport: 'ride',
        distance: lap.length / 100, ascent: up / 100, leadinDistance: 0, eventOnly: false,
        loop: false, gap: 0, lap, leadin: null, low: null, heightScale: 1, segments: [], leadinSegments: [],
    };
    built.set(key, r);
    return r;
}

// Zufahrten (Zwift-Routen „Climb Portal - …“): Zwifts Routendaten führen nicht bis ans Portal, in
// Frankreich laufen sie auf Straße 26 an der Abzweigung vorbei weiter (Testfahrt 07.12.2026: tatsächlich
// 26 → 119 → 34 bis ans Portal-Tor). Mit bekanntem Tor wird die Runde vom Start bis dorthin neu geplant.
// Watopia: Tor noch nicht gemessen, Zufahrt bleibt wie in Zwifts Daten.
export const PORTAL_GATES = {10: {road: 34, rt: 0.98}};
export function fixPortalLeadins(db) {
    for (const [world, gate] of Object.entries(PORTAL_GATES)) {
        const routes = db.byWorld.get(+world);
        for (const r of routes || []) {
            if (!/^Climb Portal/.test(r.name) || !r.lap?.t?.length) continue;
            let p;
            try { p = planRoute(routes, [{road: r.lap.road[0], rt: ((r.lap.t[0] % 1) + 1) % 1}, gate], {exact: true}); } catch (e) { p = {error: e.message}; }
            if (p.error || p.uturns?.length) { console.warn(`Zufahrt ${r.name}: Weg zum Portal nicht gefunden (${p.error || 'Wende'})`); continue; }
            r.lap = {x: p.x, y: p.y, z: p.z, d: p.d, road: p.track.road, t: p.track.t, fwd: p.track.fwd, seg: p.track.seg, length: p.distance};
            r.loop = false;
            r.distance = p.distance / 100;
        }
    }
}
