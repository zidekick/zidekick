// Kartendaten für die Climb-Portal-Anstiege aus OpenStreetMap (Entwicklerwerkzeug, braucht Internet und
// eine lokale Zwift-Installation). Ergebnis: karten/portal/<id>.json.gz, Lizenz ODbL 1.0
// („© OpenStreetMap-Mitwirkende“), siehe karten/portal/LIZENZ.md. Zwifts Daten landen nicht in der Datei;
// sie dienen hier nur dazu, auf OSM die richtige Straße zu finden.
//
// Ablauf je Anstieg (Gipfel und, wo bekannt, Start aus tools/portal-anstiege.json):
//   1. Straßennetz laden (Overpass): mit Start nur das Gebiet um Start und Gipfel, sonst ein Umkreis.
//   2. Vom Gipfel (mehrere Knoten im Umkreis von 1,5 km) kürzeste Wege bergab; Startkandidaten sind
//      Knoten bis 1,5 km um den Start (ohne Start: in Zwifts Anstiegslänge ±12 %). Der Weg, dessen Form
//      am besten zu Zwifts Kurve passt (Formvergleich, src/portalfit.mjs, falscher Maßstab zählt
//      schlechter), ist die Strecke; danach eng an Zwifts Kurve entlang verfeinert.
//      Mit segment (Strava-Segment-Nummer der echten Strecke, wie zwiftinsider.com sie je Anstieg
//      einbindet) folgt die Suche zusätzlich dieser Linie; sie wird von VeloViewers öffentlicher
//      Segmentseite gelesen, im Temp-Ordner zwischengespeichert und nicht in die Karte übernommen.
//      Weicht Zwifts Kurve stärker ab (Zwift hat den Anstieg nur ungefähr nachgebaut), folgt die Karte der
//      echten Strecke und bekommt warp: Das Navi zieht sie dann wie ein Gummituch auf Zwifts Linie.
//      Ohne brauchbares Segment entscheidet das Höhenprofil (Geländehöhen von Open-Meteo gegen Zwifts
//      Höhenverlauf); solche Karten (basis: 'profil') enthalten außer der Strecke keine Straßen.
//   3. Umgebung entlang der Strecke laden (Straßen, Wasser, Wald, Wiesen, Orte, Gipfel). Gespeichert
//      wird nur, was die Anpassung im Navi (src/portalmap.mjs) auch annimmt.
// Aufruf: node tools/make-portal-osm.mjs [id …]   (ohne ids: alle aus der Liste ohne fertige Datei)
//         --neu   vorhandene Dateien neu erzeugen
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {portalRoute} from '../src/portal.mjs';
import {fitCurves, resample, lengthOf, apply, polyIndex, lineRms, icp, procrustes, ZWIFT_MIRROR} from '../src/portalfit.mjs';
import {fitPortal} from '../src/portalmap.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, 'karten', 'portal');
const LIST = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'portal-anstiege.json'), 'utf8'));
// Hauptserver und öffentliche Spiegel (gleiche OSM-Daten), reihum bei Überlast
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const UA = 'ZIDEKICK-Kartenwerkzeug (github.com/zidekick/zidekick)';
const MAX_RMS = 90, CORRIDOR = 1500; // Vorprüfung (maßstabsgetreu); ob es passt, entscheidet fitPortal wie im Navi
// Ab dieser Abweichung (m) nimmt das Werkzeug die Straße der echten Strecke und markiert die Karte mit warp
// (das Navi zieht sie auf Zwifts Linie) – nur wenn diese Straße dem Segment nachweislich folgt.
// Jede Karte wird auf Zwifts Linie gezogen (im Portal zeigt Zwift nur ein buntes Band, es gibt keine Landschaft,
// mit der die Karte übereinstimmen müsste). Beleg für die Straße: das Segment, sonst Zwifts Form (bis 60 m starr),
// sonst das Höhenprofil (ab 60 m, dann ohne andere Straßen). Nimmt das Navi die gezogene Fassung nicht an,
// bleibt die Karte starr.
const WARP_FROM = 0, PROF_FROM = 60, FORM_OK = 60, GUIDE_COVER = 0.9, GUIDE_LEN = [0.75, 1.15], EXT_RMS = 120;
// Höhenprofil als Beleg: Formfehler (auf den Höhengewinn normiert) und Verhältnis der Höhenmeter
// (ungefähr: bis 15 %, nur wenn kein Weg eindeutig passt)
const PROF_FORM = 0.05, PROF_FORM_LOOSE = 0.15, PROF_GAIN = [0.8, 1.25];
const args = process.argv.slice(2), fresh = args.includes('--neu');
const ids = args.filter(a => /^\d+$/.test(a)).map(Number);
const sleep = ms => new Promise(r => setTimeout(r, ms));

let lastCall = 0;
// Antworten werden im Temp-Ordner zwischengespeichert (beim Nachschärfen nicht jedes Mal neu laden)
const CACHE = path.join(os.tmpdir(), 'zidekick-overpass');
async function overpass(q) {
    const file = path.join(CACHE, crypto.createHash('sha1').update(q).digest('hex') + '.json');
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* noch nicht geladen */ }
    const els = await overpassLoad(q);
    try { fs.mkdirSync(CACHE, {recursive: true}); fs.writeFileSync(file, JSON.stringify(els)); } catch { /* nur Zwischenspeicher */ }
    return els;
}
async function overpassLoad(q) {
    for (let attempt = 1; ; attempt++) {
        const wait = lastCall + 5000 - Date.now();
        if (wait > 0) await sleep(wait);
        lastCall = Date.now();
        const url = OVERPASS[(attempt - 1) % OVERPASS.length];
        const r = await fetch(url, {method: 'POST', headers: {'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded'}, body: 'data=' + encodeURIComponent(q)});
        const text = await r.text();
        let status = r.status;
        if (r.ok) { try { return JSON.parse(text).elements || []; } catch { status = 'keine JSON-Antwort'; } }
        if (attempt >= 6 || !(typeof status === 'string' || [429, 502, 503, 504].includes(status))) throw new Error(`Overpass ${status}: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
        console.log(`    Overpass ${status} (${new URL(url).host}): ${text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)}; warte ${attempt} min …`);
        await sleep(60000 * attempt);
    }
}

// Echte Strecke eines Anstiegs (Strava-Segment, über VeloViewers öffentliche Segmentseite) als [[lat, lon], …];
// nur Führung für die Wegsuche, landet nicht in der Kartendatei
async function segmentLine(seg) {
    const file = path.join(CACHE, 'segment-' + seg + '.json');
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* noch nicht geladen */ }
    const h = await (await fetch('https://veloviewer.com/segments/' + seg, {headers: {'User-Agent': UA}})).text();
    const m = h.match(/var segment = (\{.*?\});\s*\n/s);
    let enc; try { enc = JSON.parse(m[1]).latLngArr; } catch { enc = null; }
    if (!enc) { console.log(`    Segment ${seg}: keine Strecke gefunden`); return null; }
    const out = []; let i = 0, lat = 0, lon = 0;
    while (i < enc.length) for (const k of [0, 1]) {
        let r = 0, sh = 0, b;
        do { b = enc.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32);
        const d = r & 1 ? ~(r >> 1) : r >> 1;
        if (k) { lon += d; out.push([lat / 1e5, lon / 1e5]); } else lat += d;
    }
    try { fs.mkdirSync(CACHE, {recursive: true}); fs.writeFileSync(file, JSON.stringify(out)); } catch { /* nur Zwischenspeicher */ }
    return out;
}

// Geländehöhen (Open-Meteo, Copernicus-Höhenmodell 90 m; gesendet werden nur Koordinaten), je Punkt auf
// 3 Nachkommastellen (rund 100 m, so fein wie das Modell) gerundet und im Temp-Ordner zwischengespeichert;
// bei „zu viele Anfragen“ (Open-Meteo zählt je 10 Punkte als eine Anfrage) eine Minute warten
const HFILE = path.join(CACHE, 'hoehen.json');
let hcache = null, lastH = 0;
async function heights(lls) {
    if (!hcache) { try { hcache = JSON.parse(fs.readFileSync(HFILE, 'utf8')); } catch { hcache = {}; } }
    const key = ([la, lo]) => la.toFixed(3) + ',' + lo.toFixed(3);
    const miss = [...new Set(lls.map(key))].filter(k => !(k in hcache));
    for (let i = 0; i < miss.length; i += 100) {
        const part = miss.slice(i, i + 100), q = part.map(k => k.split(','));
        for (let attempt = 1; ; attempt++) {
            const wait = lastH + 1500 - Date.now();
            if (wait > 0) await sleep(wait);
            lastH = Date.now();
            const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${q.map(a => a[0]).join(',')}&longitude=${q.map(a => a[1]).join(',')}`, {headers: {'User-Agent': UA}});
            if (r.ok) { const e = (await r.json()).elevation; part.forEach((k, j) => { hcache[k] = e[j]; }); break; }
            if (attempt >= 6) throw new Error('Höhenabfrage: HTTP ' + r.status);
            if (r.status === 429) console.log('    Höhenabfrage: zu viele Anfragen, warte eine Minute');
            await sleep(r.status === 429 ? 65000 : 5000 * attempt);
        }
    }
    if (miss.length) try { fs.mkdirSync(CACHE, {recursive: true}); fs.writeFileSync(HFILE, JSON.stringify(hcache)); } catch { /* nur Zwischenspeicher */ }
    return lls.map(p => hcache[key(p)]);
}

// Meter Ost/Nord um einen Bezugspunkt (für die Größen hier genau genug)
const local = ([lat0, lon0]) => {
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574;
    return (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * ky];
};
const bboxAround = ([lat, lon], m) => {
    const dl = m / 110574, dn = m / (111320 * Math.cos(lat * Math.PI / 180));
    return `${(lat - dl).toFixed(5)},${(lon - dn).toFixed(5)},${(lat + dl).toFixed(5)},${(lon + dn).toFixed(5)}`;
};

// Kleinster Heap für Dijkstra
class Heap {
    constructor() { this.a = []; }
    push(k, v) { const a = this.a; a.push([k, v]); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
    pop() {
        const a = this.a, top = a[0], last = a.pop();
        if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
        return top;
    }
    get size() { return this.a.length; }
}

// Douglas-Peucker auf [[x, y], …]
function simplify(pts, tol) {
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
        const [a, b] = stack.pop(), [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1;
        let worst = -1, wi = -1;
        for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > worst) { worst = d; wi = i; } }
        if (worst > tol) { keep[wi] = 1; stack.push([a, wi], [wi, b]); }
    }
    return pts.filter((_, i) => keep[i]);
}
const flat = pts => pts.flatMap(([x, y]) => [Math.round(x), Math.round(y)]);
// Ring vereinfachen: offen vereinfachen (gleicher Anfangs- und Endpunkt verwirrt Douglas-Peucker), dann schließen
const ringOut = (r, tol) => { const o = simplify(r.slice(0, -1), tol); return o.length >= 3 ? flat([...o, o[0]]) : []; };

const ROAD_KIND = h => /^(motorway|trunk|primary|secondary)(_link)?$/.test(h) ? 'major'
    : /^(tertiary|tertiary_link|unclassified|residential|living_street|road|service)$/.test(h) ? 'minor'
    : h === 'track' ? 'track' : /^(path|cycleway|bridleway)$/.test(h) ? 'path' : null;
function areaClass(t) {
    const n = t.natural, l = t.landuse;
    if (n === 'water' || l === 'reservoir' || l === 'basin' || t.waterway === 'riverbank') return 'a';
    if (n === 'glacier') return 's';
    if (n === 'bare_rock' || n === 'scree') return 'r';
    if (n === 'sand') return 'd';
    if (n === 'wood' || l === 'forest') return 'h';
    if (l === 'residential') return 'u';
    if (l === 'farmland' || l === 'orchard' || l === 'vineyard' || l === 'allotments' || n === 'heath') return 'm';
    if (n === 'grassland' || n === 'scrub' || n === 'fell' || l === 'meadow' || l === 'grass' || l === 'village_green') return 'g';
    return null;
}
// Offene Wegstücke einer Mehrfachfläche zu Ringen zusammensetzen
function rings(parts) {
    const done = [], open = parts.map(p => p.slice());
    while (open.length) {
        let r = open.shift();
        for (let grew = true; grew && !(r.length > 3 && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1]);) {
            grew = false;
            for (let i = 0; i < open.length; i++) {
                const o = open[i], e = r.at(-1);
                if (o[0][0] === e[0] && o[0][1] === e[1]) { r = r.concat(o.slice(1)); }
                else if (o.at(-1)[0] === e[0] && o.at(-1)[1] === e[1]) { r = r.concat(o.slice(0, -1).reverse()); }
                else continue;
                open.splice(i, 1); grew = true; break;
            }
        }
        if (r.length > 3) done.push(r);
    }
    return done;
}

async function build(id, entry) {
    const route = portalRoute(id);
    if (!route) return console.log(`${id}: nicht in Zwifts Daten`);
    const zw = route.lap.x.map((x, i) => [x / 100, route.lap.z[i] / 100]); // Meter
    const L = lengthOf(zw);
    console.log(`${id} ${entry.name}: Zwift ${(L / 1000).toFixed(2)} km${entry.start ? ', Start vorgegeben' : ''}`);
    // 1. Straßennetz
    const R = Math.min(L * 1.1 + 2000, 36000);
    let area = bboxAround(entry.top, R);
    if (entry.start) {
        const m = Math.max(2500, L * 0.2), a = entry.start, b = entry.top;
        const dl = m / 110574, dn = m / (111320 * Math.cos(b[0] * Math.PI / 180));
        area = [Math.min(a[0], b[0]) - dl, Math.min(a[1], b[1]) - dn, Math.max(a[0], b[0]) + dl, Math.max(a[1], b[1]) + dn].map(v => v.toFixed(5)).join(',');
    }
    const types = L > 15000 ? 'motorway|trunk|primary|secondary|tertiary|unclassified|road|track' + '|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link'
        : 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|road|service|track|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';
    const ways = await overpass(`[out:json][timeout:240];way["highway"~"^(${types})$"](${area});out body geom qt;`);
    const P = local(entry.top), node = new Map(), adj = new Map();
    for (const w of ways) {
        if (!w.nodes || !w.geometry) continue;
        // Wegsuche bevorzugt richtige Straßen: Feldwege und Zufahrten sind selten die Passstraße
        const hw = w.tags?.highway || '', cost = hw === 'track' ? 4 : /^(service|living_street)$/.test(hw) ? 2 : hw === 'residential' ? 1.2 : 1;
        for (let i = 0; i < w.nodes.length; i++) {
            const g = w.geometry[i]; if (!g) continue;
            node.set(w.nodes[i], {ll: [g.lat, g.lon], p: P(g.lat, g.lon)});
            if (i) {
                const a = w.nodes[i - 1], b = w.nodes[i], pa = node.get(a)?.p, pb = node.get(b).p;
                if (!pa) continue;
                const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) * cost;
                (adj.get(a) || adj.set(a, []).get(a)).push([b, d]);
                (adj.get(b) || adj.set(b, []).get(b)).push([a, d]);
            }
        }
    }
    // Gipfelknoten: bis zu 10 über den Umkreis von 1,5 km verteilt (der Gipfel in der Liste ist ungefähr)
    const near = [...adj.keys()].map(k => [k, Math.hypot(...node.get(k).p)]).filter(([, d]) => d < 1500).sort((a, b) => a[1] - b[1]);
    const tops = [];
    for (const [k] of near) { const p = node.get(k).p; if (tops.every(t => Math.hypot(node.get(t).p[0] - p[0], node.get(t).p[1] - p[1]) > 250)) tops.push(k); if (tops.length >= 10) break; }
    if (!tops.length) return console.log('    kein Straßenknoten am Gipfel – Gipfel prüfen');
    // 2. kürzeste Wege bergab, Startkandidaten in Zwifts Länge ±12 %, Formvergleich
    const zr = resample(zw, 120);
    let best = null;
    const pool = []; // alle Kandidaten, für den Höhenprofil-Vergleich
    for (const top of tops) {
        const dist = new Map([[top, 0]]), prev = new Map(), heap = new Heap();
        heap.push(0, top);
        while (heap.size) {
            const [d, u] = heap.pop();
            if (d > dist.get(u) || d > L * (entry.start ? 1.4 : 1.12)) continue;
            for (const [v, w] of adj.get(u) || []) { const nd = d + w; if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); heap.push(nd, v); } }
        }
        const S = entry.start && P(...entry.start);
        const cands = [...dist].filter(([k, d]) => S ? d >= L * 0.7 && Math.hypot(node.get(k).p[0] - S[0], node.get(k).p[1] - S[1]) < 1500 : d >= L * 0.88 && d <= L * 1.12);
        const stepC = Math.max(1, Math.floor(cands.length / 600));
        for (let c = 0; c < cands.length; c += stepC) {
            const pathIds = [];
            for (let k = cands[c][0]; k != null; k = prev.get(k)) pathIds.push(k); // Start → Gipfel
            const pts = pathIds.map(k => node.get(k).p);
            const f = fitCurves(zr, pts, 120, ZWIFT_MIRROR);
            f.score = f.rms * (1 + 4 * Math.abs(Math.log(f.scale))); // Zwifts Anstiege sind maßstabsgetreu
            pool.push({score: f.score, pathIds});
            if (!best || f.score < best.f.score) best = {f, pathIds};
        }
    }
    if (!best) return console.log('    kein Weg passender Länge – Gipfel prüfen');
    // Verfeinern: Zwifts Kurve auf die OSM-Karte legen und den Weg suchen, der ihr am engsten folgt
    // (Kantenkosten wachsen mit dem Abstand zur Kurve); danach Zwifts Kurve per Lageanpassung über nächste
    // Punkte (icp) neu auflegen und wiederholen. Ausgangslagen: der grobe Weg und, mit bekanntem Start,
    // Zwifts Anfang und Ende auf Start und Gipfel (normal und gespiegelt).
    const dbg = (what, ids, g) => process.env.PORTAL_DEBUG && console.log(`    [${what}] ${(lengthOf(ids.map(k => node.get(k).p)) / 1000).toFixed(2)} km, rms ${g.rms.toFixed(0)}, Maßstab ${g.scale.toFixed(3)}, Start ${node.get(ids[0]).ll.map(v => v.toFixed(4))}`);
    dbg('grob', best.pathIds, best.f);
    const keys = [...adj.keys()];
    const nearest = (x, y) => { let bk = null, bd = Infinity; for (const k of keys) { const p = node.get(k).p, d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < bd) { bd = d; bk = k; } } return bk; };
    const follow = (g, tol) => followLine(zw.map(p => apply(g, p)), tol);
    const followLine = (zo, tol, s0 = nearest(...zo[0]), s1 = nearest(...zo.at(-1))) => {
        const near = polyIndex(zo);
        const dist = new Map([[s0, 0]]), prev = new Map(), heap = new Heap();
        heap.push(0, s0);
        while (heap.size) {
            const [d, u] = heap.pop();
            if (u === s1) break;
            if (d > dist.get(u)) continue;
            const pu = node.get(u).p;
            for (const [v, w] of adj.get(u) || []) {
                const pv = node.get(v).p, dc = near((pu[0] + pv[0]) / 2, (pu[1] + pv[1]) / 2, 2000).d;
                const nd = d + w * (1 + (dc / tol) ** 2);
                if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); heap.push(nd, v); }
            }
        }
        if (!prev.has(s1)) return null;
        const ids = [];
        for (let k = s1; k != null; k = prev.get(k)) ids.unshift(k);
        return ids;
    };
    // Segment kürzer als Zwifts Anstieg: Weg an den Enden verlängern. Liegt das Segment starr gut auf Zwifts
    // Kurve (g: OSM → Zwift, Segment → Zwift höchstens EXT_RMS), wird Zwifts Kurve umgekehrt auf die Karte gelegt und ihr Stück
    // vor dem Segmentanfang und nach dem Segmentende entlang der Straßen nachgefahren. Sonst ist die Lage zu
    // ungenau für die Richtung; dann, falls vorgegeben, kürzester Straßenweg vom Start zum Segment und vom
    // Segment zum Gipfel.
    const extendGuide = (ids, pts, g) => {
        let out = ids;
        // einseitig gemessen (Segment → Zwift): Zwifts vom Segment nicht abgedeckte Enden zählen nicht mit
        const zi = polyIndex(zw), one = Math.sqrt(resample(pts.map(p => apply(g, p)), 200).reduce((t, [x, y]) => t + zi(x, y, 5000).d ** 2, 0) / 200);
        if (process.env.PORTAL_DEBUG) console.log(`    [verlängern] Segment → Zwift ${one.toFixed(0)} m`);
        if (one <= EXT_RMS) {
            const s2 = g.c * g.c + g.d * g.d;
            const inv = ([x, y]) => { x -= g.tx; y -= g.ty; const u = (g.c * x + g.d * y) / s2, v = (-g.d * x + g.c * y) / s2; return [u, g.mirror ? -v : v]; };
            const zo = resample(zw.map(inv), Math.ceil(L / 20) + 1);
            const at = p => { let b = 0, bd = Infinity; zo.forEach((q, i) => { const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2; if (d < bd) { bd = d; b = i; } }); return b; };
            const i0 = at(pts[0]), i1 = at(pts.at(-1));
            if (i1 <= i0) return null;
            if (i0 * 20 > 200) { const h = followLine(zo.slice(0, i0 + 1), 100, nearest(...zo[0]), ids[0]); if (h) out = h.concat(out.slice(1)); }
            if ((zo.length - 1 - i1) * 20 > 200) { const t = followLine(zo.slice(i1), 100, ids.at(-1), nearest(...zo.at(-1))); if (t) out = out.concat(t.slice(1)); }
        } else if (entry.start) {
            const S = P(...entry.start), road = (a, b) => followLine([node.get(a).p, node.get(b).p], 1e9, a, b);
            if (Math.hypot(pts[0][0] - S[0], pts[0][1] - S[1]) > 200) { const h = road(nearest(...S), ids[0]); if (h) out = h.concat(out.slice(1)); }
            if (Math.hypot(...pts.at(-1)) > 200) { const t = road(ids.at(-1), nearest(0, 0)); if (t) out = out.concat(t.slice(1)); }
        }
        return out === ids || new Set(out).size < out.length ? null : out;
    };
    // Lageanpassung Zwift → Weg (maßstabsgetreu), wie beim Segment
    const fitPath = pts => {
        let g = null;
        for (const f0 of [fitCurves(zw, pts, 200, ZWIFT_MIRROR), procrustes([zw[0], zw.at(-1)], [pts[0], pts.at(-1)], ZWIFT_MIRROR, true)]) {
            const h = icp(zw, pts, f0, 8, true);
            h.rms = lineRms(zw, pts.map(p => apply(h, p)));
            if (!g || h.rms < g.rms) g = h;
        }
        return g;
    };
    // Kandidaten aus der Wegsuche: die besten nach Form, mit Startpunkten mindestens 300 m auseinander
    const pickPool = (pool, n) => {
        const out = [];
        for (const c of pool.sort((a, b) => a.score - b.score)) {
            const p = node.get(c.pathIds[0]).p;
            if (out.every(o => Math.hypot(node.get(o[0]).p[0] - p[0], node.get(o[0]).p[1] - p[1]) > 300)) out.push(c.pathIds);
            if (out.length >= n) break;
        }
        return out;
    };
    // Zwifts Höhenverlauf (Meter ab Start) über die Strecke
    const zd = [0];
    for (let i = 1; i < zw.length; i++) zd.push(zd[i - 1] + Math.hypot(zw[i][0] - zw[i - 1][0], zw[i][1] - zw[i - 1][1]));
    const zh = route.lap.y.map(v => v / 100), zGain = Math.max(1, zh.at(-1) - zh[0]);
    const interp = (xs, ys, x) => { let lo = 0, hi = xs.length - 1; if (x <= xs[0]) return ys[0]; if (x >= xs[hi]) return ys[hi]; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; } return ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / ((xs[hi] - xs[lo]) || 1); };
    const PN = 60, zProf = Array.from({length: PN}, (_, i) => (interp(zd, zh, L * i / (PN - 1)) - zh[0]) / zGain);
    // Abschnitt eines Wegs (Länge 80–115 % von Zwift), dessen Höhenprofil am besten passt: Formfehler (Profil
    // auf den Höhengewinn normiert) plus Abweichung bei Höhenmetern und Länge
    const profileMatch = async paths => {
        const seen = new Set(), res = [];
        for (const ids of paths) {
            if (!ids || ids.length < 3 || seen.has(ids.join())) continue;
            seen.add(ids.join());
            const pts = ids.map(k => node.get(k).p), lls = ids.map(k => node.get(k).ll), cd = [0];
            for (let i = 1; i < pts.length; i++) cd.push(cd[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
            const Lo = cd.at(-1), ss = [];
            if (Lo < 0.8 * L) continue;
            for (let s = 0; s <= Lo; s += 100) ss.push(s);
            const H = await heights(ss.map(s => [interp(cd, lls.map(q => q[0]), s), interp(cd, lls.map(q => q[1]), s)]));
            const hAt = s => interp(ss, H, s);
            let b = null;
            for (let w = 0.8 * L; w <= Math.min(1.15 * L, Lo); w += 0.025 * L)
                for (let a = 0; a + w <= Lo + 1; a += 100) {
                    const h0 = hAt(a), gain = hAt(a + w) - h0, k = gain / zGain;
                    if (k < 0.6 || k > 1.6) continue;
                    let e = 0;
                    for (let i = 0; i < PN; i++) e += ((hAt(a + w * i / (PN - 1)) - h0) / gain - zProf[i]) ** 2;
                    e = Math.sqrt(e / PN);
                    const score = e + 0.15 * Math.abs(Math.log(k)) + 0.15 * Math.abs(Math.log(w / L));
                    if (!b || score < b.score) b = {score, e, k, a, w};
                }
            if (b) res.push({...b, ids, cd, start: lls[0]});
        }
        res.sort((x, y) => x.score - y.score);
        for (const r of res.slice(0, 5)) console.log(`    Profil: Form ${(r.e * 100).toFixed(1)} %, Höhenmeter ${(r.k * 100).toFixed(0)} %, Länge ${(r.w / L * 100).toFixed(0)} %, ab ${(r.a / 1000).toFixed(2)} km (Weg ab ${r.start.map(v => v.toFixed(4))})`);
        // der beste passende Abschnitt, den auch das Navi annimmt; passt keiner eindeutig, reicht ungefähr
        // (die Karte zeigt ohnehin nur Zwifts Strecke, keine anderen Straßen; nur Landschaft liegt ungefähr)
        for (const lim of [PROF_FORM, PROF_FORM_LOOSE]) {
            for (const r of res) {
                if (r.e > lim || r.k < PROF_GAIN[0] || r.k > PROF_GAIN[1]) continue;
                const ids = r.ids.filter((_, i) => r.cd[i] >= r.a - 25 && r.cd[i] <= r.a + r.w + 25);
                if (ids.length > 2 && navOk(ids, 'profil')) {
                    if (lim > PROF_FORM) console.log(`    Höhenprofil: kein Weg passt eindeutig, ungefähre Lage (Form ${(r.e * 100).toFixed(1)} %)`);
                    return {ids};
                }
            }
        }
        console.log('    Höhenprofil: kein Weg passt auch nur ungefähr');
        return null;
    };
    // nimmt das Navi den Weg als gezogene Karte an? (gleiche Prüfung wie am Ende, nur mit der Strecke)
    const navOk = (ids, basis) => {
        const Q = local(node.get(ids[0]).ll);
        const r = flat(simplify(ids.map(k => Q(...node.get(k).ll)), 1));
        if (process.env.PORTAL_WHY) fs.writeFileSync(process.env.PORTAL_WHY + '-' + ids.length + '.json', JSON.stringify({route: r}));
        return !!fitPortal(route, {warp: true, basis, route: r});
    };
    const zs = resample(zw, 200);
    const refine = (g, label) => {
        let res = null;
        for (let round = 0; round < 4; round++) {
            const ids = follow(g, round ? 25 : 100);
            if (!ids || ids.length < 3) break;
            const pts = ids.map(k => node.get(k).p);
            g = icp(pts, zw, g, 8, true); // Zwift → OSM, maßstabsgetreu
            // Umkehrung (OSM → Zwift) über Punktpaare, dann noch einmal fein angepasst
            const f = icp(zw, pts, procrustes(zs, zs.map(p => apply(g, p)), g.mirror, true), 8, true);
            f.rms = lineRms(zw, pts.map(p => apply(f, p)));
            dbg(`${label} ${round + 1}`, ids, f);
            if (!res || f.rms < res.f.rms) res = {pathIds: ids, f};
        }
        return res;
    };
    const starts = [['grob', fitCurves(best.pathIds.map(k => node.get(k).p), zw, 200, ZWIFT_MIRROR)]];
    starts[0][1] = procrustes(resample(best.pathIds.map(k => node.get(k).p), 120), resample(zw, 120), starts[0][1].mirror, true);
    if (entry.start) starts.push(['Start/Gipfel', procrustes([P(...entry.start), [0, 0]], [zw[0], zw.at(-1)], ZWIFT_MIRROR, true)]);
    // Führung: die echte Strecke (VeloViewer-Segment) – ihr folgen und Zwifts Kurve darauf legen
    // (ein Segment, das über das geladene Gebiet hinausreicht, wird auf das Gebiet gekürzt)
    let guide = entry.segment && await segmentLine(entry.segment);
    if (guide) {
        const [s0, w0, s1, w1] = area.split(',').map(Number), inside = ([la, lo]) => la >= s0 && la <= s1 && lo >= w0 && lo <= w1;
        let run = [], cur = [];
        for (const q of guide) { if (inside(q)) { cur.push(q); if (cur.length > run.length) run = cur; } else cur = []; }
        if (run.length < guide.length) console.log(`    Segment reicht über das Gebiet hinaus: ${(lengthOf(run.map(q => P(...q))) / 1000).toFixed(2)} von ${(lengthOf(guide.map(q => P(...q))) / 1000).toFixed(2)} km genutzt`);
        guide = run.length > 1 ? run : null;
    }
    let fin = null, guided = null, segPath = null;
    if (guide) {
        let ids = followLine(guide.map(([la, lo]) => P(la, lo)), 25);
        segPath = ids;
        if (ids && ids.length > 2) {
            const pts = ids.map(k => node.get(k).p);
            starts.push(['Führung', procrustes(resample(pts, 120), resample(zw, 120), ZWIFT_MIRROR, true)]);
            // der geführte Weg selbst (ohne Verfeinerung, die an Start oder Gipfel vorbeilaufen kann)
            let g = null;
            for (const f0 of [fitCurves(zw, pts, 200, ZWIFT_MIRROR), procrustes([zw[0], zw.at(-1)], [pts[0], pts.at(-1)], ZWIFT_MIRROR, true)]) {
                const h = icp(zw, pts, f0, 8, true);
                h.rms = lineRms(zw, pts.map(p => apply(h, p)));
                if (!g || h.rms < g.rms) g = h;
            }
            dbg('Führung direkt', ids, g);
            fin = {pathIds: ids, f: g};
            // folgt der Weg dem Segment wirklich (90 % der Segmentpunkte näher als 30 m) und ist er etwa so lang wie Zwifts Anstieg?
            const near = polyIndex(pts), gp = guide.map(([la, lo]) => P(la, lo));
            const cover = gp.filter(([x, y]) => near(x, y, 100).d < 30).length / gp.length;
            let ratio = lengthOf(pts) / L;
            // Segment kürzer als Zwifts Anstieg: Weg an den Enden entlang Zwifts (auf die Karte gelegter) Kurve
            // weiterführen, soweit Zwift über das Segment hinausreicht
            if (cover >= GUIDE_COVER && ratio < GUIDE_LEN[0]) {
                const ext = extendGuide(ids, pts, g);
                if (ext) {
                    const ep = ext.map(k => node.get(k).p), r2 = lengthOf(ep) / L;
                    console.log(`    echte Strecke: Segment ${(ratio * 100).toFixed(0)} % von Zwifts Anstieg, entlang der Straße auf ${(r2 * 100).toFixed(0)} % verlängert`);
                    if (r2 >= GUIDE_LEN[0] && r2 <= GUIDE_LEN[1]) {
                        let h = null;
                        for (const f0 of [fitCurves(zw, ep, 200, ZWIFT_MIRROR), procrustes([zw[0], zw.at(-1)], [ep[0], ep.at(-1)], ZWIFT_MIRROR, true)]) {
                            const k = icp(zw, ep, f0, 8, true);
                            k.rms = lineRms(zw, ep.map(p => apply(k, p)));
                            if (!h || k.rms < h.rms) h = k;
                        }
                        ids = ext; g = h; ratio = r2;
                    }
                }
            }
            if (cover >= GUIDE_COVER && ratio >= GUIDE_LEN[0] && ratio <= GUIDE_LEN[1]) guided = {pathIds: ids, f: g};
            else console.log(`    echte Strecke: Weg deckt ${(cover * 100).toFixed(0)} % des Segments, Länge ${(ratio * 100).toFixed(0)} % von Zwifts Anstieg – nicht als Führung`);
        }
    }
    for (const [label, g] of starts) { const r = refine(g, label); if (r && (!fin || r.f.rms < fin.f.rms)) fin = r; }
    // Ohne brauchbares Segment: Höhenprofil als Beleg. Kandidaten (Wegsuche, Verfeinerung, Segmentweg) bekommen
    // Geländehöhen; gesucht wird der Abschnitt, dessen Profil zu Zwifts Höhenverlauf passt.
    let profil = false;
    if (guided && fin.f.rms > WARP_FROM && !navOk(guided.pathIds)) { console.log('    echte Strecke: im Navi nicht anpassbar, versuche Höhenprofil'); guided = null; }
    if (!guided && (!fin || fin.f.rms > PROF_FROM)) {
        const pm = await profileMatch([segPath, fin?.pathIds, ...pickPool(pool, 30)]);
        if (pm) {
            guided = {pathIds: pm.ids, f: fitPath(pm.ids.map(k => node.get(k).p))};
            profil = true;
            if (!fin) fin = guided;
        }
    }
    if (!guided && fin && fin.f.rms <= FORM_OK && navOk(fin.pathIds)) guided = fin; // Form passt: diese Straße ziehen
    if (!fin) return console.log('    kein Weg entlang Zwifts Kurve – ohne Karte');
    let {pathIds, f} = fin;
    const osmPts = pathIds.map(k => node.get(k).p);
    f.rms = lineRms(zw, osmPts.map(p => apply(f, p)));
    if (process.env.PORTAL_DEBUG) fs.writeFileSync(process.env.PORTAL_DEBUG, JSON.stringify({zw, path: pathIds.map(k => node.get(k).p), f}));
    console.log(`    beste Strecke: ${(lengthOf(pathIds.map(k => node.get(k).p)) / 1000).toFixed(2)} km, Abweichung ${f.rms.toFixed(0)} m, Maßstab ${f.scale.toFixed(3)}${f.mirror ? ', gespiegelt' : ''}`);
    let warp = false;
    if ((f.rms > WARP_FROM || profil) && guided) {
        ({pathIds, f} = guided);
        warp = true;
        console.log(`    gezogen: Karte folgt der echten Strecke${profil ? ' (per Höhenprofil, ohne andere Straßen)' : ''} (${(lengthOf(pathIds.map(k => node.get(k).p)) / 1000).toFixed(2)} km, starr ${f.rms.toFixed(0)} m) und wird im Navi auf Zwifts Linie gezogen`);
    }
    if (!warp && f.rms > MAX_RMS) return console.log('    passt nicht – ohne Karte (Start/Gipfel prüfen)');
    // 3. Umgebung entlang der Strecke, Koordinaten in Metern ab dem Start
    const startLL = node.get(pathIds[0]).ll, Q = local(startLL);
    const routeLL = pathIds.map(k => node.get(k).ll);
    let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
    for (const [la, lo] of routeLL) { la0 = Math.min(la0, la); la1 = Math.max(la1, la); lo0 = Math.min(lo0, lo); lo1 = Math.max(lo1, lo); }
    const dl = CORRIDOR / 110574, dn = CORRIDOR / (111320 * Math.cos(startLL[0] * Math.PI / 180));
    const bb = `${(la0 - dl).toFixed(5)},${(lo0 - dn).toFixed(5)},${(la1 + dl).toFixed(5)},${(lo1 + dn).toFixed(5)}`;
    const NAT = 'water|wood|scrub|heath|grassland|bare_rock|scree|glacier|sand|fell', LU = 'forest|meadow|grass|farmland|orchard|vineyard|residential|village_green|allotments|reservoir|basin';
    // Straßen aus dem schon geladenen Netz (es umfasst das Gebiet), dazu zwei kleinere Abfragen
    const [s0, w0, s1, w1] = bb.split(',').map(Number);
    const inBox = g => g.some(q => q && q.lat >= s0 && q.lat <= s1 && q.lon >= w0 && q.lon <= w1);
    const els = ways.filter(w => w.geometry && inBox(w.geometry)).map(w => ({...w, type: 'way', geometry: w.geometry.filter(Boolean)}));
    for (const part of [`way["waterway"~"^(river|stream|canal|riverbank)$"](${bb});way["natural"~"^(${NAT})$"](${bb});relation["natural"~"^(${NAT})$"](${bb});way["landuse"~"^(${LU})$"](${bb});relation["landuse"~"^(${LU})$"](${bb});`,
        `node["place"~"^(city|town|village|hamlet)$"](${bb});node["natural"~"^(peak|saddle)$"]["name"](${bb});node["mountain_pass"="yes"]["name"](${bb});`])
        els.push(...await overpass(`[out:json][timeout:180];(${part});out geom qt;`));
    if (process.env.PORTAL_DEBUG) fs.writeFileSync(process.env.PORTAL_DEBUG + '.els.json', JSON.stringify(els.map(e => ({type: e.type, tags: e.tags, n: e.geometry?.length, m: e.members?.length, b: e.bounds}))));
    const geo = g => g.map(p => Q(p.lat, p.lon));
    const out = {id, name: entry.name, source: '© OpenStreetMap-Mitwirkende, ODbL 1.0 (openstreetmap.org/copyright)', date: new Date().toISOString().slice(0, 10),
        origin: startLL.map(v => +v.toFixed(6)), route: flat(simplify(routeLL.map(([a, b]) => Q(a, b)), 1)), ...(warp && {warp: true}), ...(profil && {basis: 'profil'}), ways: [], areas: [], water: [], places: []};
    for (const e of els) {
        const t = e.tags || {};
        if (e.type === 'node') {
            if (!t.name) continue;
            const [x, y] = Q(e.lat, e.lon);
            out.places.push({name: t.name, x: Math.round(x), y: Math.round(y), kind: t.place ? (/city|town/.test(t.place) ? 'town' : 'village') : t.natural === 'peak' ? 'peak' : 'pass'});
            continue;
        }
        const cls = areaClass(t);
        if (e.type === 'relation') {
            if (!cls) continue;
            const outer = (e.members || []).filter(m => m.type === 'way' && m.role !== 'inner' && m.geometry).map(m => geo(m.geometry));
            const inner = (e.members || []).filter(m => m.type === 'way' && m.role === 'inner' && m.geometry).map(m => geo(m.geometry));
            const rs = [...rings(outer), ...rings(inner)].map(r => ringOut(r, 4)).filter(r => r.length >= 8);
            if (rs.length) out.areas.push({cls, rings: rs});
            continue;
        }
        if (!e.geometry) continue;
        const pts = geo(e.geometry);
        const closed = e.geometry.length > 3 && e.geometry[0].lat === e.geometry.at(-1).lat && e.geometry[0].lon === e.geometry.at(-1).lon;
        if (cls && closed) { const r = ringOut(pts, 4); if (r.length >= 8) out.areas.push({cls, rings: [r]}); continue; }
        if (t.highway) { const kind = ROAD_KIND(t.highway); if (kind && !profil) out.ways.push({kind, pts: flat(simplify(pts, 3))}); continue; }
        if (/^(river|stream|canal)$/.test(t.waterway)) out.water.push({kind: t.waterway === 'stream' ? 'stream' : 'river', pts: flat(simplify(pts, 3))});
    }
    if (process.env.PORTAL_DEBUG) fs.writeFileSync(process.env.PORTAL_DEBUG + '.out.json', JSON.stringify(out));
    const check = fitPortal(route, out);
    if (!check) return console.log('    im Navi nicht sicher anpassbar – ohne Karte');
    console.log(`    im Navi: ${(check.rms / 100).toFixed(0)} m, Maßstab ${check.scale.toFixed(3)}${check.warp ? `, gezogen (starr ${(check.rmsRigid / 100).toFixed(0)} m, höchstens ${check.warp.max.toFixed(0)} m verschoben)` : ''}`);
    fs.mkdirSync(OUT, {recursive: true});
    const buf = zlib.gzipSync(JSON.stringify(out), {level: 9});
    fs.writeFileSync(path.join(OUT, `${id}.json.gz`), buf);
    console.log(`    gespeichert: ${out.ways.length} Wege, ${out.areas.length} Flächen, ${out.water.length} Gewässer, ${out.places.length} Namen, ${(buf.length / 1024).toFixed(0)} KB`);
    return true;
}

const todo = (ids.length ? ids : Object.keys(LIST).filter(k => /^\d+$/.test(k)).map(Number))
    .filter(id => LIST[id]?.top && (fresh || ids.length || !fs.existsSync(path.join(OUT, `${id}.json.gz`))));
let ok = 0;
const failed = [];
for (const id of todo) {
    try { if (await build(id, LIST[id])) ok++; else failed.push(id); } catch (e) { console.log(`${id}: Fehler ${e.message}`); failed.push(id); }
}
console.log(`\nFertig: ${ok} von ${todo.length} Anstiegen mit Karte${failed.length ? `; ohne: ${failed.join(', ')}` : ''}`);
