// Baut aus allen Routen einer Welt das Straßennetz für die Karte.
// Jede Straße wird nur einmal gezeichnet: Alle Routenpunkte einer Straße (beide Fahrtrichtungen,
// alle Routen) werden entlang der Straße sortiert und zu einer Mittellinie zusammengefasst.
// Kreuzungen werden über die Abschnittswechsel der Routen verbunden.
// Dazu kommen Straßen aus Zwifts Straßennetz, über die keine Route führt (worldroads.mjs).
import {sampleRoad, roadAt, rideable} from './worldroads.mjs';

const CLUSTER = 800;    // Punkte innerhalb von 8 m zu einem Mittelpunkt zusammenfassen
const BREAK = 6000;     // mehr als 60 m ohne Punkte: Straße dort nicht befahren, Linie unterbrechen
const JOIN = 30000;     // Abschnittswechsel bis 300 m gelten als Kreuzungsverbindung

// Straßen aus Zwifts Straßennetz (road.xml), die keine Route befährt: ganz oder die nicht befahrenen
// Stücke. Nur Straßen, die über eine Abzweigung erreichbar sind. Bei teilweise befahrenen Straßen
// nur, wenn die berechnete Kurve dort zu den Routenpunkten passt (sonst wären es zwei Linien).
function addZwiftRoads(lines, used, wr) {
    const entered = new Set(), left = new Set();
    for (const j of wr.junctions) {
        const a = wr.byId.get(j.from), b = wr.byId.get(j.to);
        if (!a || !b || !rideable(a) || !rideable(b)) continue;
        left.add(j.from);
        // Abzweigungen ohne Namen sind Spurwechsel in Startbereichen
        if (j.label.trim()) entered.add(j.to);
    }
    for (const rd of wr.roads) {
        if (!rideable(rd)) continue;
        // Ohne Route nur Straßen, auf die man abbiegen und von denen man wieder abbiegen kann
        // (keine Startbereiche, Sackgassen oder Zufahrten zu Portalen)
        if (!(entered.has(rd.id) && (left.has(rd.id) || rd.looped))) continue;
        const {pts} = sampleRoad(rd, 1000);
        const have = used.get(rd.id);
        let free = pts.map(() => true);
        if (have && have.length) {
            // Passt die Kurve zu den Routenpunkten?
            const errs = [];
            for (let k = 0; k < have.length; k += Math.max(1, Math.floor(have.length / 50))) {
                const p = roadAt(rd, have[k].t); errs.push(Math.hypot(p.x - have[k].x, p.z - have[k].z));
            }
            errs.sort((a, b) => a - b);
            if (errs[errs.length >> 1] > 300) continue;
            // frei ist, was weiter als BREAK/2 von jedem Routenpunkt der Straße entfernt liegt
            const ts = have.map(p => p.t).sort((a, b) => a - b);
            const L = sampleRoad(rd, 5000).length || 1, near = BREAK / 2 / L;
            free = pts.map(p => {
                let lo = 0, hi = ts.length - 1;
                while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= p.t) lo = m; else hi = m; }
                let d = Math.min(Math.abs(ts[lo] - p.t), Math.abs(ts[hi] - p.t));
                if (rd.looped) d = Math.min(d, 1 - Math.abs(ts[lo] - p.t), 1 - Math.abs(ts[hi] - p.t));
                return d > near;
            });
        }
        let cur = [];
        const push = () => { if (cur.length >= 4) { cur.road = rd.id; lines.push(cur); } cur = []; };
        for (let k = 0; k < pts.length; k++) {
            // ein Punkt Überlappung an den Enden, damit die Stücke an die Routenlinie anschließen
            if (free[k] || free[k - 1] || free[k + 1]) cur.push(Math.round(pts[k].x), Math.round(pts[k].z));
            else push();
        }
        push();
    }
}

export function buildNetwork(routes, land = null, wr = null) {
    const roads = new Map(); // Straßennummer -> [{t, x, z}]
    const lines = [];
    for (const r of routes) {
        for (const tr of [r.leadin, r.lap]) {
            if (!tr) continue;
            for (let i = 0; i < tr.x.length; i++) {
                let pts = roads.get(tr.road[i]);
                if (!pts) roads.set(tr.road[i], pts = []);
                pts.push({t: ((tr.t[i] % 1) + 1) % 1, x: tr.x[i], z: tr.z[i]});
                // Verbindung über die Kreuzung zum nächsten Abschnitt
                if (i && tr.seg[i] !== tr.seg[i - 1]) {
                    const gap = Math.hypot(tr.x[i] - tr.x[i - 1], tr.z[i] - tr.z[i - 1]);
                    if (gap > 100 && gap < JOIN) lines.push([tr.x[i - 1], tr.z[i - 1], tr.x[i], tr.z[i]].map(Math.round));
                }
            }
        }
        // Übergang von der Anfahrt in die Runde
        if (r.leadin) {
            const a = r.leadin, n = a.x.length - 1;
            const gap = Math.hypot(a.x[n] - r.lap.x[0], a.z[n] - r.lap.z[0]);
            if (gap > 100 && gap < JOIN) lines.push([a.x[n], a.z[n], r.lap.x[0], r.lap.z[0]].map(Math.round));
        }
    }
    for (const pts of roads.values()) {
        pts.sort((a, b) => a.t - b.t);
        const centre = [];
        let c = null;
        const flush = () => { if (c) centre.push({x: c.sx / c.n, z: c.sz / c.n}); };
        for (const p of pts) {
            if (!c || Math.hypot(p.x - c.x0, p.z - c.z0) > CLUSTER) {
                flush();
                c = {x0: p.x, z0: p.z, sx: 0, sz: 0, n: 0};
            }
            c.sx += p.x; c.sz += p.z; c.n++;
        }
        flush();
        let cur = [];
        const push = () => { if (cur.length >= 4) lines.push(cur); cur = []; };
        for (let i = 0; i < centre.length; i++) {
            if (i && Math.hypot(centre[i].x - centre[i - 1].x, centre[i].z - centre[i - 1].z) > BREAK) push();
            cur.push(Math.round(centre[i].x), Math.round(centre[i].z));
        }
        // Rundstraße: Ende wieder an den Anfang anschließen
        if (centre.length > 2) {
            const a = centre[0], b = centre[centre.length - 1];
            if (Math.hypot(a.x - b.x, a.z - b.z) < BREAK && cur.length >= 2) cur.push(Math.round(a.x), Math.round(a.z));
        }
        push();
    }
    if (wr) addZwiftRoads(lines, roads, wr);
    if (!land) return {lines, bridges: []};
    // Mit Landraster: Straßenstücke über Wasser getrennt ausgeben (Brücken, Stege, Unterwassertunnel).
    const water = (x, z) => {
        const i = Math.floor((x - land.x0) / land.cell), j = Math.floor((z - land.z0) / land.cell);
        if (i < 0 || j < 0 || i >= land.nx || j >= land.nz) return false;
        const c = land.cls[j * land.nx + i];
        return c === 'a' || c === 'b'; // tiefes und mittleres Wasser; Flachwasser am Ufer zählt als Land
    };
    const onLand = [], bridges = [];
    for (const ln of lines) {
        let cur = [], curWater = null;
        for (let k = 0; k < ln.length; k += 2) {
            const wtr = water(ln[k], ln[k + 1]);
            if (curWater !== null && wtr !== curWater) {
                cur.push(ln[k], ln[k + 1]); // Übergangspunkt gehört zu beiden Stücken
                if (cur.length >= 4) (curWater ? bridges : onLand).push(cur);
                cur = [];
            }
            cur.push(ln[k], ln[k + 1]);
            curWater = wtr;
        }
        if (cur.length >= 4) (curWater ? bridges : onLand).push(cur);
    }
    return {lines: onLand, bridges};
}
