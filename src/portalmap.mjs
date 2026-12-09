// Karte zu einem Climb-Portal-Anstieg aus OpenStreetMap (© OpenStreetMap-Mitwirkende, ODbL 1.0):
// karten/portal/<id>.json.gz (erzeugt mit tools/make-portal-osm.mjs, Koordinaten in Metern Ost/Nord ab
// dem Start). Zwifts Portal-Kurve ist beliebig gedreht; die OSM-Strecke wird hier auf dem Rechner per
// Formvergleich auf sie gelegt (src/portalfit.mjs). Daraus: Straßenlinien und Landraster im Portal-Raum
// (cm, wie Zwifts Live-Koordinaten) und eine Drehung, mit der das Navi die Karte nach Norden ausrichtet.
// Passt die Strecke nicht sicher, gibt es keine Karte (lieber keine als eine falsche). Ausnahme: mit warp
// markierte Karten werden auf Zwifts Linie gezogen (siehe WARP_RMS).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {portalRoute} from './portal.mjs';
import {fitCurves, icp, lineRms, apply, polyIndex, procrustes, resample, lengthOf, matchLines, warpField, ZWIFT_MIRROR} from './portalfit.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let DIR = path.join(ROOT, 'karten', 'portal');
export function setPortalMapDir(dir) { DIR = dir; cache.clear(); } // für Tests
export const ATTRIBUTION = '© OpenStreetMap';
// cm; Maßstab OSM → Zwift. Zwift baut manche Anstiege nur ungefähr nach (Kehren vereinfacht): bis 60 m im
// Mittel ist die Umgebung noch brauchbar, den Anstieg selbst zeichnet das Navi ohnehin aus Zwifts Kurve.
export const MAX_RMS = 6000, SCALE = [0.9, 1.1];
// Karten mit warp (vom Werkzeug gesetzt, wenn die Straße belegt ist: Segment, Zwifts Form oder Höhenprofil):
// Zwift hat den Anstieg oft nur ungefähr nachgebaut. Die Karte wird dann wie ein Gummituch auf Zwifts Linie gezogen; erlaubt
// sind bis 500 m mittlere und 1,5 km größte Verschiebung, danach muss die Straße im Mittel auf 15 m an Zwifts
// Linie liegen. Karten, deren Straße nur übers Höhenprofil gefunden wurde (basis 'profil'), zeigen keine anderen
// Straßen; ein Rest von der Straße fiele dort nicht auf, nur die Landschaft läge etwas versetzt: bis 30 m.
export const WARP_RMS = 50000, WARP_MAX = 1500, WARP_LEFT = 1500, WARP_LEFT_PROFIL = 3000;
// die echte Strecke muss mindestens 75 % so lang wie Zwifts Anstieg sein und darf höchstens 15 % länger sein;
// zugeordnet muss sie mindestens 65 % von Zwifts Linie abdecken (Zwift beginnt und endet oft weiter draußen)
export const WARP_LEN = [0.75, 1.15], WARP_COVER = 0.65;
const CORRIDOR = 150000, MAX_CELLS = 4e6;   // Landraster: 1,5 km um die Strecke, höchstens 4 Mio. Zellen
// OSM-Straßen entlang Zwifts Linie ausblenden: näher als 35 m bzw. 2,5 × mittlere Abweichung (geprüft alle 15 m)
const ALONG = 3500, STEP = 1500;
// Reihenfolge beim Rastern: später gezeichnete Flächen liegen oben
const LAYER = ['g', 'm', 'd', 'h', 'u', 'r', 's', 'a'];

const cache = new Map();
const unflat = a => { const o = []; for (let i = 0; i + 1 < a.length; i += 2) o.push([a[i], a[i + 1]]); return o; };

export function loadOsm(id) {
    try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DIR, `${id}.json.gz`))).toString('utf8')); } catch { return null; }
}

// OSM-Meter [Ost, Nord] → Portal-Raum [x, z] in cm. null, wenn die Strecke nicht sicher passt.
export function fitPortal(route, osm) {
    const zw = route.lap.x.map((x, i) => [x / 100, route.lap.z[i] / 100]);
    const os = unflat(osm.route || []);
    if (zw.length < 10 || os.length < 3) return null;
    // zwei Startlagen: gleiche Bogenlänge, und Start/Ende aufeinander (Zwifts Fassung ist oft länger)
    let f = null;
    for (const f0 of [fitCurves(zw, os, 200, ZWIFT_MIRROR), procrustes([zw[0], zw.at(-1)], [os[0], os.at(-1)], ZWIFT_MIRROR, true)]) {
        const g = icp(zw, os, f0, 8, !!osm.warp); // mit warp maßstabsgetreu (Zwifts Anstiege sind es)
        g.rms = lineRms(zw, os.map(p => apply(g, p))) * 100;
        if (!f || g.rms < f.rms) f = g;
    }
    if (f.scale < SCALE[0] || f.scale > SCALE[1]) return null;
    if (!osm.warp) return f.rms > MAX_RMS ? null : f;
    if (f.rms > WARP_RMS) return null;
    const placed = os.map(p => apply(f, p)), {src, dst} = matchLines(zw, placed), warp = warpField(src, dst);
    const lz = lengthOf(zw), lo = lengthOf(os);
    if (warp.max > WARP_MAX || lo < WARP_LEN[0] * lz || lo > WARP_LEN[1] * lz || lengthOf(dst) < WARP_COVER * lz) return null;
    // nur in eine Richtung gemessen: die echte Strecke ist oft kürzer als Zwifts Anstieg (der Rest bleibt Zwifts Linie)
    const near = polyIndex(zw), left = resample(placed.map(warp), 300).map(([x, y]) => near(x, y, 3000).d ** 2);
    const rms = Math.sqrt(left.reduce((a, b) => a + b) / left.length) * 100;
    if (rms > (osm.basis === 'profil' ? WARP_LEFT_PROFIL : WARP_LEFT)) return null;
    return {...f, warp, rmsRigid: f.rms, rms};
}

function portalMap(id) {
    if (cache.has(id)) return cache.get(id);
    let m = null;
    const osm = loadOsm(id), route = portalRoute(id);
    if (osm && route) {
        const f = fitPortal(route, osm);
        if (!f) console.warn(`Portal-Karte ${route.name}: passt nicht zu Zwifts Strecke, ohne Karte`);
        else {
            const T = ([e, n]) => { let q = apply(f, [e, n]); if (f.warp) q = f.warp(q); return [q[0] * 100, q[1] * 100]; };
            // Ausrichtung fürs Navi: Portal-Raum → [Ost, -Nord] (Bildschirm), Maßstab herausgerechnet
            const s = f.scale, c = f.c / s, d = f.d / s, sg = f.mirror ? -1 : 1;
            m = {id, osm, f, T, mapM: [c, d, sg * d, -sg * c].map(v => +v.toFixed(6))};
        }
    }
    cache.set(id, m);
    return m;
}

// Drehung fürs Navi (proj): [px, py] = [M0·x + M1·z, M2·x + M3·z] – Osten rechts, Norden oben
export const portalMapRot = id => portalMap(id)?.mapM ?? null;

// Straßenlinien wie buildNetwork: [x0, z0, x1, z1, …] in cm
export function portalNetwork(id) {
    const m = portalMap(id);
    if (!m) return null;
    if (!m.lines) {
        // Den Anstieg selbst zeichnet das Navi aus Zwifts Kurve. Die OSM-Fassung derselben Straße liegt nach der
        // Anpassung einige Meter versetzt daneben und wird deshalb ausgeblendet; abzweigende Straßen reichen bis an
        // Zwifts Linie heran.
        const along = Math.max(ALONG, 2.5 * m.f.rms);
        const route = portalRoute(m.id), near = polyIndex(route.lap.x.map((x, i) => [x, route.lap.z[i]]), 2 * along);
        const inside = ([x, z]) => near(x, z, 2 * along).d < along;
        m.lines = [];
        for (const w of m.osm.ways) {
            if (w.kind === 'path') continue;
            const pts = [];
            for (const p of unflat(w.pts).map(q => T2(m, q))) {
                const a = pts.at(-1);
                if (a) for (let k = 1, n = Math.ceil(Math.hypot(p[0] - a[0], p[1] - a[1]) / STEP); k < n; k++)
                    pts.push([Math.round(a[0] + (p[0] - a[0]) * k / n), Math.round(a[1] + (p[1] - a[1]) * k / n)]);
                pts.push(p);
            }
            const ins = pts.map(inside);
            let run = [];
            const flush = () => { if (run.length >= 2) m.lines.push(run.flat()); run = []; };
            for (let i = 0; i < pts.length; i++) {
                // Ein Abschnitt bleibt, wenn wenigstens ein Ende außerhalb liegt
                if (i && ins[i - 1] && ins[i]) { flush(); continue; }
                if (!run.length && i) run.push(pts[i - 1]);
                run.push(pts[i]);
            }
            flush();
        }
    }
    return {lines: m.lines, bridges: [], attribution: ATTRIBUTION, warped: !!m.f.warp};
}
const T2 = (m, p) => m.T(p).map(Math.round);

// Landraster im Format des feinen Landrasters (ein Buchstabe je Zelle, Spalte = x, Zeile = z)
function raster(m) {
    if (m.ras) return m.ras;
    const route = m.osm.route ? unflat(m.osm.route).map(p => m.T(p)) : [];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of route) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    x0 -= CORRIDOR; x1 += CORRIDOR; z0 -= CORRIDOR; z1 += CORRIDOR;
    let cell = 800;
    while (Math.ceil((x1 - x0) / cell) * Math.ceil((z1 - z0) / cell) > MAX_CELLS) cell *= 1.25;
    cell = Math.round(cell);
    const nx = Math.ceil((x1 - x0) / cell), nz = Math.ceil((z1 - z0) / cell);
    const cls = new Uint8Array(nx * nz).fill('g'.charCodeAt(0));
    const toGrid = p => { const [x, z] = m.T(p); return [(x - x0) / cell, (z - z0) / cell]; };
    // Flächen: zeilenweise, gerade/ungerade-Regel über alle Ringe einer Fläche (Löcher inbegriffen)
    for (const k of LAYER) {
        const code = k.charCodeAt(0);
        for (const a of m.osm.areas) {
            if (a.cls !== k) continue;
            const rings = a.rings.map(r => unflat(r).map(toGrid));
            let jz0 = Infinity, jz1 = -Infinity;
            for (const r of rings) for (const [, j] of r) { jz0 = Math.min(jz0, j); jz1 = Math.max(jz1, j); }
            for (let j = Math.max(0, Math.ceil(jz0 - 0.5)); j <= Math.min(nz - 1, Math.floor(jz1 - 0.5)); j++) {
                const y = j + 0.5, xs = [];
                for (const r of rings) for (let q = 0; q + 1 < r.length; q++) {
                    const [ax, ay] = r[q], [bx, by] = r[q + 1];
                    if ((ay <= y) !== (by <= y)) xs.push(ax + (y - ay) / (by - ay) * (bx - ax));
                }
                xs.sort((u, v) => u - v);
                for (let q = 0; q + 1 < xs.length; q += 2)
                    for (let i = Math.max(0, Math.ceil(xs[q] - 0.5)); i <= Math.min(nx - 1, Math.floor(xs[q + 1] - 0.5)); i++) cls[j * nx + i] = code;
            }
        }
    }
    // Flüsse und Bäche als Wasserlinien (Fluss etwa 16 m, Bach eine Zelle breit)
    const a = 'a'.charCodeAt(0);
    for (const w of m.osm.water || []) {
        const pts = unflat(w.pts).map(toGrid), rad = w.kind === 'river' ? Math.max(0, 800 / cell) : 0;
        for (let q = 0; q + 1 < pts.length; q++) {
            const [ax, ay] = pts[q], [bx, by] = pts[q + 1], steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2) + 1;
            for (let s = 0; s <= steps; s++) {
                const cx = ax + (bx - ax) * s / steps, cy = ay + (by - ay) * s / steps;
                for (let i = Math.floor(cx - rad); i <= Math.floor(cx + rad); i++) for (let j = Math.floor(cy - rad); j <= Math.floor(cy + rad); j++)
                    if (i >= 0 && j >= 0 && i < nx && j < nz) cls[j * nx + i] = a;
            }
        }
    }
    const labels = (m.osm.places || []).map(p => { const [x, z] = m.T([p.x, p.y]); return {name: p.name, x: Math.round(x), z: Math.round(z), kind: p.kind === 'peak' || p.kind === 'pass' ? 'peak' : 'region'}; })
        .filter(l => l.x >= x0 && l.x <= x1 && l.z >= z0 && l.z <= z1);
    m.ras = {info: {x0: Math.round(x0), z0: Math.round(z0), cell, nx, nz, land: true, labels, attribution: ATTRIBUTION}, gz: zlib.gzipSync(Buffer.from(cls))};
    return m.ras;
}
export function portalTerrain(id) { const m = portalMap(id); return m ? raster(m).info : null; }
export function portalLand(id) { const m = portalMap(id); return m ? raster(m).gz : null; }
